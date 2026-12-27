// Standalone Wasm plugin for Dovre 2.0 (INSPECT / SAMPLE Parquet modes, #732).
#[path = "../wasm_abi.rs"]
mod wasm_abi;

// Pure std Rust Parquet footer metadata inspector & uncompressed PLAIN DATA_PAGE sampler.
//
// Modes (dispatched on first line):
//   INSPECT\n<base64_bytes>
//     -> META\t<version>\t<num_rows>\t<row_groups>\t<leaf_cols>\t<total_uncompressed>\t<total_compressed>\t<full_file:0|1>\t<created_by>
//        COL\t<depth>\t<name>\t<physical_type>\t<logical_type>\t<repetition>\t<codec>\t<compressed_bytes>\t<uncompressed_bytes>\t<null_count>
//        RG\t<index>\t<num_rows>\t<total_byte_size>\t<compressed_size>\t<num_columns>
//        KV\t<key>\t<value>
//   SAMPLE\n<max_rows>\n<base64_bytes>
//     -> HDR\t<col0>\t<col1>...
//        SKIP\t<col_name>\t<reason>
//        ROW\t<val0>\t<val1>...

const MAX_DEPTH: usize = 16;
const MAX_KV: usize = 32;

fn clean_field(s: &str) -> String {
    s.chars()
        .map(|c| {
            if c == '\r' || c == '\n' || c == '\t' || (c as u32) < 0x20 || c as u32 == 0x7f {
                ' '
            } else {
                c
            }
        })
        .collect()
}

fn b64_val(b: u8) -> Option<u8> {
    match b {
        b'A'..=b'Z' => Some(b - b'A'),
        b'a'..=b'z' => Some(b - b'a' + 26),
        b'0'..=b'9' => Some(b - b'0' + 52),
        b'+' => Some(62),
        b'/' => Some(63),
        _ => None,
    }
}

fn decode_base64(input: &str) -> Result<Vec<u8>, &'static str> {
    let mut clean = Vec::with_capacity(input.len());
    for &b in input.as_bytes() {
        if !b.is_ascii_whitespace() {
            clean.push(b);
        }
    }
    if clean.is_empty() {
        return Err("Base64 input is empty.");
    }
    if clean.len() % 4 != 0 {
        return Err("Invalid base64 length.");
    }
    let mut out = Vec::with_capacity(clean.len() / 4 * 3);
    for chunk in clean.chunks_exact(4) {
        let a = b64_val(chunk[0]).ok_or("Invalid base64 character.")?;
        let b = b64_val(chunk[1]).ok_or("Invalid base64 character.")?;
        let c = if chunk[2] == b'=' { None } else { Some(b64_val(chunk[2]).ok_or("Invalid base64 character.")?) };
        let d = if chunk[3] == b'=' { None } else { Some(b64_val(chunk[3]).ok_or("Invalid base64 character.")?) };
        if c.is_none() && d.is_some() {
            return Err("Invalid base64 padding.");
        }
        out.push((a << 2) | (b >> 4));
        if let Some(cv) = c {
            out.push((b << 4) | (cv >> 2));
            if let Some(dv) = d {
                out.push((cv << 6) | dv);
            }
        }
    }
    Ok(out)
}

struct Reader<'a> {
    data: &'a [u8],
    pos: usize,
}

impl<'a> Reader<'a> {
    fn new(data: &'a [u8], pos: usize) -> Self {
        Self { data, pos }
    }

    fn read_u8(&mut self) -> Result<u8, &'static str> {
        let b = *self.data.get(self.pos).ok_or("Unexpected EOF in Thrift.")?;
        self.pos += 1;
        Ok(b)
    }

    fn read_bytes(&mut self, n: usize) -> Result<&'a [u8], &'static str> {
        let end = self.pos.checked_add(n).ok_or("Thrift length overflow.")?;
        let slice = self.data.get(self.pos..end).ok_or("Unexpected EOF in Thrift.")?;
        self.pos = end;
        Ok(slice)
    }

    fn read_varint(&mut self) -> Result<u64, &'static str> {
        let mut res = 0u64;
        let mut shift = 0u32;
        loop {
            let b = self.read_u8()?;
            res |= ((b & 0x7f) as u64) << shift;
            if b & 0x80 == 0 {
                return Ok(res);
            }
            shift += 7;
            if shift >= 64 {
                return Err("Thrift varint overflow.");
            }
        }
    }

    fn read_zigzag_i64(&mut self) -> Result<i64, &'static str> {
        let n = self.read_varint()?;
        Ok(((n >> 1) as i64) ^ -((n & 1) as i64))
    }

    fn read_zigzag_i32(&mut self) -> Result<i32, &'static str> {
        Ok(self.read_zigzag_i64()? as i32)
    }

    fn read_zigzag_i16(&mut self) -> Result<i16, &'static str> {
        Ok(self.read_zigzag_i64()? as i16)
    }

    fn remaining(&self) -> usize {
        self.data.len().saturating_sub(self.pos)
    }

    fn read_usize(&mut self) -> Result<usize, &'static str> {
        let n = self.read_varint()?;
        usize::try_from(n).map_err(|_| "Thrift length overflow.")
    }

    fn read_string(&mut self) -> Result<String, &'static str> {
        let len = self.read_usize()?;
        let bytes = self.read_bytes(len)?;
        Ok(String::from_utf8_lossy(bytes).into_owned())
    }

    fn read_field_header(&mut self, last_id: &mut i16) -> Result<Option<(i16, u8)>, &'static str> {
        let byte = self.read_u8()?;
        if byte == 0 {
            return Ok(None);
        }
        let delta = ((byte >> 4) & 0x0f) as i16;
        let ftype = byte & 0x0f;
        let fid = if delta == 0 {
            self.read_zigzag_i16()?
        } else {
            last_id.checked_add(delta).ok_or("Thrift field id overflow.")?
        };
        *last_id = fid;
        Ok(Some((fid, ftype)))
    }

    fn read_list_header(&mut self) -> Result<(usize, u8), &'static str> {
        let byte = self.read_u8()?;
        let elem_type = byte & 0x0f;
        let mut size = ((byte >> 4) & 0x0f) as usize;
        if size == 15 {
            size = self.read_usize()?;
        }
        // Every Thrift element consumes at least 1 byte.
        if size > self.remaining() {
            return Err("Thrift list exceeds remaining bytes.");
        }
        Ok((size, elem_type))
    }

    fn skip_field(&mut self, ftype: u8, depth: usize) -> Result<(), &'static str> {
        if depth > MAX_DEPTH {
            return Err("Thrift nesting depth exceeded.");
        }
        match ftype {
            1 | 2 => Ok(()),
            3 => {
                self.read_u8()?;
                Ok(())
            }
            4 | 5 | 6 => {
                self.read_varint()?;
                Ok(())
            }
            7 => {
                self.read_bytes(8)?;
                Ok(())
            }
            8 => {
                let len = self.read_usize()?;
                self.read_bytes(len)?;
                Ok(())
            }
            9 | 10 => {
                let (size, elem_type) = self.read_list_header()?;
                if elem_type == 1 || elem_type == 2 {
                    self.read_bytes(size)?;
                } else {
                    for _ in 0..size {
                        self.skip_field(elem_type, depth + 1)?;
                    }
                }
                Ok(())
            }
            11 => {
                let size = self.read_usize()?;
                // Every Thrift map entry consumes at least 2 bytes (key + value).
                if size > self.remaining() / 2 {
                    return Err("Thrift map exceeds remaining bytes.");
                }
                if size > 0 {
                    let kv = self.read_u8()?;
                    let kt = (kv >> 4) & 0x0f;
                    let vt = kv & 0x0f;
                    for _ in 0..size {
                        if kt == 1 || kt == 2 {
                            self.read_u8()?;
                        } else {
                            self.skip_field(kt, depth + 1)?;
                        }
                        if vt == 1 || vt == 2 {
                            self.read_u8()?;
                        } else {
                            self.skip_field(vt, depth + 1)?;
                        }
                    }
                }
                Ok(())
            }
            12 => {
                let mut last = 0i16;
                while let Some((_, ft)) = self.read_field_header(&mut last)? {
                    self.skip_field(ft, depth + 1)?;
                }
                Ok(())
            }
            _ => Err("Unknown Thrift compact type."),
        }
    }
}

fn physical_type_name(t: i32) -> &'static str {
    match t {
        0 => "BOOLEAN",
        1 => "INT32",
        2 => "INT64",
        3 => "INT96",
        4 => "FLOAT",
        5 => "DOUBLE",
        6 => "BYTE_ARRAY",
        7 => "FIXED_LEN_BYTE_ARRAY",
        _ => "UNKNOWN",
    }
}

fn repetition_name(r: i32) -> &'static str {
    match r {
        0 => "REQUIRED",
        1 => "OPTIONAL",
        2 => "REPEATED",
        _ => "REQUIRED",
    }
}

fn codec_name(c: i32) -> &'static str {
    match c {
        0 => "UNCOMPRESSED",
        1 => "SNAPPY",
        2 => "GZIP",
        3 => "LZO",
        4 => "BROTLI",
        5 => "LZ4",
        6 => "ZSTD",
        7 => "LZ4_RAW",
        _ => "UNKNOWN",
    }
}

fn converted_type_name(c: i32) -> &'static str {
    match c {
        0 => "UTF8",
        1 => "MAP",
        2 => "MAP_KEY_VALUE",
        3 => "LIST",
        4 => "ENUM",
        5 => "DECIMAL",
        6 => "DATE",
        7 => "TIME_MILLIS",
        8 => "TIME_MICROS",
        9 => "TIMESTAMP_MILLIS",
        10 => "TIMESTAMP_MICROS",
        11 => "UINT_8",
        12 => "UINT_16",
        13 => "UINT_32",
        14 => "UINT_64",
        15 => "INT_8",
        16 => "INT_16",
        17 => "INT_32",
        18 => "INT_64",
        19 => "JSON",
        20 => "BSON",
        21 => "INTERVAL",
        _ => "",
    }
}

fn logical_type_union_name(fid: i16) -> &'static str {
    match fid {
        1 => "STRING",
        2 => "MAP",
        3 => "LIST",
        4 => "ENUM",
        5 => "DECIMAL",
        6 => "DATE",
        7 => "TIME",
        8 => "TIMESTAMP",
        10 => "INTEGER",
        11 => "UNKNOWN",
        12 => "JSON",
        13 => "BSON",
        14 => "UUID",
        _ => "",
    }
}

struct SchemaEl {
    name: String,
    phys_type: Option<i32>,
    repetition: Option<i32>,
    num_children: i32,
    logical: String,
}

struct ColMeta {
    path: Vec<String>,
    codec: i32,
    compressed_size: i64,
    uncompressed_size: i64,
    data_page_offset: i64,
    null_count: i64,
    has_null_count: bool,
}

struct RowGroup {
    columns: Vec<ColMeta>,
    total_byte_size: i64,
    num_rows: i64,
    total_compressed_size: i64,
}

struct FileMeta {
    version: i32,
    schema: Vec<SchemaEl>,
    num_rows: i64,
    row_groups: Vec<RowGroup>,
    kv: Vec<(String, String)>,
    created_by: String,
    full_file: bool,
}

fn parse_schema_el(r: &mut Reader<'_>, depth: usize) -> Result<SchemaEl, &'static str> {
    let mut el = SchemaEl {
        name: String::new(),
        phys_type: None,
        repetition: None,
        num_children: 0,
        logical: String::new(),
    };
    let mut last = 0i16;
    while let Some((fid, ft)) = r.read_field_header(&mut last)? {
        match (fid, ft) {
            (1, 5) => el.phys_type = Some(r.read_zigzag_i32()?),
            (3, 5) => el.repetition = Some(r.read_zigzag_i32()?),
            (4, 8) => el.name = r.read_string()?,
            (5, 5) => el.num_children = r.read_zigzag_i32()?,
            (6, 5) => {
                let c = r.read_zigzag_i32()?;
                if el.logical.is_empty() {
                    el.logical = converted_type_name(c).to_string();
                }
            }
            (10, 12) => {
                let mut ulast = 0i16;
                while let Some((ufid, uft)) = r.read_field_header(&mut ulast)? {
                    if el.logical.is_empty() {
                        el.logical = logical_type_union_name(ufid).to_string();
                    }
                    r.skip_field(uft, depth + 1)?;
                }
            }
            _ => r.skip_field(ft, depth + 1)?,
        }
    }
    Ok(el)
}

fn parse_col_meta(r: &mut Reader<'_>, depth: usize) -> Result<ColMeta, &'static str> {
    let mut cm = ColMeta {
        path: Vec::new(),
        codec: 0,
        compressed_size: 0,
        uncompressed_size: 0,
        data_page_offset: 0,
        null_count: 0,
        has_null_count: false,
    };
    let mut last = 0i16;
    while let Some((fid, ft)) = r.read_field_header(&mut last)? {
        match (fid, ft) {
            (3, 9) => {
                let (size, et) = r.read_list_header()?;
                if et == 8 {
                    for _ in 0..size {
                        cm.path.push(r.read_string()?);
                    }
                } else {
                    for _ in 0..size {
                        r.skip_field(et, depth + 1)?;
                    }
                }
            }
            (4, 5) => cm.codec = r.read_zigzag_i32()?,
            (6, 6) => cm.uncompressed_size = r.read_zigzag_i64()?,
            (7, 6) => cm.compressed_size = r.read_zigzag_i64()?,
            (9, 6) => cm.data_page_offset = r.read_zigzag_i64()?,
            (12, 12) => {
                let mut slast = 0i16;
                while let Some((sfid, sft)) = r.read_field_header(&mut slast)? {
                    if sfid == 3 && sft == 6 {
                        cm.null_count = r.read_zigzag_i64()?;
                        cm.has_null_count = true;
                    } else {
                        r.skip_field(sft, depth + 1)?;
                    }
                }
            }
            _ => r.skip_field(ft, depth + 1)?,
        }
    }
    Ok(cm)
}

fn parse_col_chunk(r: &mut Reader<'_>, depth: usize) -> Result<Option<ColMeta>, &'static str> {
    let mut meta = None;
    let mut last = 0i16;
    while let Some((fid, ft)) = r.read_field_header(&mut last)? {
        if fid == 3 && ft == 12 {
            meta = Some(parse_col_meta(r, depth + 1)?);
        } else {
            r.skip_field(ft, depth + 1)?;
        }
    }
    Ok(meta)
}

fn parse_row_group(r: &mut Reader<'_>, depth: usize) -> Result<RowGroup, &'static str> {
    let mut rg = RowGroup {
        columns: Vec::new(),
        total_byte_size: 0,
        num_rows: 0,
        total_compressed_size: 0,
    };
    let mut last = 0i16;
    while let Some((fid, ft)) = r.read_field_header(&mut last)? {
        match (fid, ft) {
            (1, 9) => {
                let (size, et) = r.read_list_header()?;
                if et == 12 {
                    for _ in 0..size {
                        if let Some(cm) = parse_col_chunk(r, depth + 1)? {
                            rg.columns.push(cm);
                        }
                    }
                } else {
                    for _ in 0..size {
                        r.skip_field(et, depth + 1)?;
                    }
                }
            }
            (2, 6) => rg.total_byte_size = r.read_zigzag_i64()?,
            (3, 6) => rg.num_rows = r.read_zigzag_i64()?,
            (6, 6) => rg.total_compressed_size = r.read_zigzag_i64()?,
            _ => r.skip_field(ft, depth + 1)?,
        }
    }
    if rg.total_compressed_size == 0 {
        rg.total_compressed_size = rg.columns.iter().map(|c| c.compressed_size).sum();
    }
    Ok(rg)
}

fn parse_kv(r: &mut Reader<'_>, depth: usize) -> Result<(String, String), &'static str> {
    let (mut k, mut v) = (String::new(), String::new());
    let mut last = 0i16;
    while let Some((fid, ft)) = r.read_field_header(&mut last)? {
        match (fid, ft) {
            (1, 8) => k = r.read_string()?,
            (2, 8) => v = r.read_string()?,
            _ => r.skip_field(ft, depth + 1)?,
        }
    }
    Ok((k, v))
}

fn parse_file_meta(bytes: &[u8]) -> Result<FileMeta, (&'static str, &'static str)> {
    let len = bytes.len();
    if len < 8 || &bytes[len - 4..] != b"PAR1" {
        return Err(("invalid_magic", "Missing trailing PAR1 magic bytes."));
    }
    let footer_len = u32::from_le_bytes([bytes[len - 8], bytes[len - 7], bytes[len - 6], bytes[len - 5]]) as usize;
    // Subtract, never add: a length from the file can overflow usize on wasm32.
    if footer_len == 0 || footer_len > len - 8 {
        return Err(("invalid_footer", "Parquet footer length is out of bounds."));
    }
    let full_file = len >= 12 && &bytes[..4] == b"PAR1";
    let footer_start = len - 8 - footer_len;
    let footer = &bytes[footer_start..len - 8];

    let mut r = Reader::new(footer, 0);
    let mut meta = FileMeta {
        version: 1,
        schema: Vec::new(),
        num_rows: 0,
        row_groups: Vec::new(),
        kv: Vec::new(),
        created_by: String::new(),
        full_file,
    };
    let mut last = 0i16;
    while let Some((fid, ft)) = r.read_field_header(&mut last).map_err(|m| ("corrupt_thrift", m))? {
        match (fid, ft) {
            (1, 5) => meta.version = r.read_zigzag_i32().map_err(|m| ("corrupt_thrift", m))?,
            (2, 9) => {
                let (size, et) = r.read_list_header().map_err(|m| ("corrupt_thrift", m))?;
                if et == 12 {
                    for _ in 0..size {
                        meta.schema.push(parse_schema_el(&mut r, 1).map_err(|m| ("corrupt_thrift", m))?);
                    }
                } else {
                    for _ in 0..size {
                        r.skip_field(et, 1).map_err(|m| ("corrupt_thrift", m))?;
                    }
                }
            }
            (3, 6) => meta.num_rows = r.read_zigzag_i64().map_err(|m| ("corrupt_thrift", m))?,
            (4, 9) => {
                let (size, et) = r.read_list_header().map_err(|m| ("corrupt_thrift", m))?;
                if et == 12 {
                    for _ in 0..size {
                        meta.row_groups.push(parse_row_group(&mut r, 1).map_err(|m| ("corrupt_thrift", m))?);
                    }
                } else {
                    for _ in 0..size {
                        r.skip_field(et, 1).map_err(|m| ("corrupt_thrift", m))?;
                    }
                }
            }
            (5, 9) => {
                let (size, et) = r.read_list_header().map_err(|m| ("corrupt_thrift", m))?;
                if et == 12 {
                    for _ in 0..size {
                        let kv = parse_kv(&mut r, 1).map_err(|m| ("corrupt_thrift", m))?;
                        if meta.kv.len() < MAX_KV {
                            meta.kv.push(kv);
                        }
                    }
                } else {
                    for _ in 0..size {
                        r.skip_field(et, 1).map_err(|m| ("corrupt_thrift", m))?;
                    }
                }
            }
            (6, 8) => meta.created_by = r.read_string().map_err(|m| ("corrupt_thrift", m))?,
            _ => r.skip_field(ft, 1).map_err(|m| ("corrupt_thrift", m))?,
        }
    }
    Ok(meta)
}

fn schema_depths(schema: &[SchemaEl]) -> Vec<usize> {
    let mut depths = Vec::with_capacity(schema.len());
    let mut stack: Vec<i32> = Vec::new();
    for el in schema {
        let depth = stack.len();
        depths.push(depth);
        if let Some(top) = stack.last_mut() {
            *top -= 1;
            if *top <= 0 {
                stack.pop();
            }
        }
        if el.num_children > 0 {
            stack.push(el.num_children);
        }
    }
    depths
}

fn inspect_parquet(b64: &str) -> String {
    let bytes = match decode_base64(b64) {
        Ok(b) => b,
        Err(msg) => return format!("ERR\tinvalid_base64\t{msg}"),
    };
    let meta = match parse_file_meta(&bytes) {
        Ok(m) => m,
        Err((code, msg)) => return format!("ERR\t{code}\t{msg}"),
    };

    let depths = schema_depths(&meta.schema);
    let leaf_cols = meta.schema.iter().filter(|e| e.phys_type.is_some()).count();
    let total_uncomp: i64 = meta.row_groups.iter().map(|rg| rg.total_byte_size).sum();
    let total_comp: i64 = meta.row_groups.iter().map(|rg| rg.total_compressed_size).sum();

    let mut out = vec![format!(
        "META\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}",
        meta.version,
        meta.num_rows,
        meta.row_groups.len(),
        leaf_cols,
        total_uncomp,
        total_comp,
        if meta.full_file { 1 } else { 0 },
        clean_field(&meta.created_by),
    )];

    for (el, depth) in meta.schema.iter().zip(depths.iter().copied()) {
        if let Some(pt) = el.phys_type {
            let mut codec = 0i32;
            let mut comp = 0i64;
            let mut uncomp = 0i64;
            let mut nulls = 0i64;
            let mut has_nulls = false;
            for rg in &meta.row_groups {
                if let Some(cm) = rg.columns.iter().find(|c| c.path.last().map(|s| s.as_str()) == Some(&el.name)) {
                    codec = cm.codec;
                    comp += cm.compressed_size;
                    uncomp += cm.uncompressed_size;
                    if cm.has_null_count {
                        nulls += cm.null_count;
                        has_nulls = true;
                    }
                }
            }
            out.push(format!(
                "COL\t{depth}\t{}\t{}\t{}\t{}\t{}\t{comp}\t{uncomp}\t{}",
                clean_field(&el.name),
                physical_type_name(pt),
                clean_field(&el.logical),
                repetition_name(el.repetition.unwrap_or(0)),
                codec_name(codec),
                if has_nulls { nulls.to_string() } else { String::new() },
            ));
        } else {
            out.push(format!(
                "COL\t{depth}\t{}\tGROUP\t{}\t{}\t\t0\t0\t",
                clean_field(&el.name),
                clean_field(&el.logical),
                repetition_name(el.repetition.unwrap_or(0)),
            ));
        }
    }

    for (i, rg) in meta.row_groups.iter().enumerate() {
        out.push(format!(
            "RG\t{i}\t{}\t{}\t{}\t{}",
            rg.num_rows,
            rg.total_byte_size,
            rg.total_compressed_size,
            rg.columns.len(),
        ));
    }

    for (k, v) in &meta.kv {
        out.push(format!("KV\t{}\t{}", clean_field(k), clean_field(v)));
    }

    out.join("\n")
}

fn decode_def_levels_bit1(data: &[u8], expected: usize) -> Result<Vec<bool>, &'static str> {
    let mut r = Reader::new(data, 0);
    let mut out = Vec::with_capacity(expected);
    while out.len() < expected && r.pos < data.len() {
        let header = r.read_usize()?;
        let need = expected - out.len();
        if header & 1 == 0 {
            let count = (header >> 1).min(need);
            let val = (r.read_u8()? & 1) == 1;
            out.extend(std::iter::repeat(val).take(count));
        } else {
            let need_bytes = (need + 7) / 8;
            let groups = (header >> 1).min(need_bytes);
            if groups > r.remaining() {
                return Err("Unexpected EOF in def levels.");
            }
            for _ in 0..groups {
                let byte = r.read_u8()?;
                for bit in 0..8 {
                    if out.len() == expected {
                        break;
                    }
                    out.push(((byte >> bit) & 1) == 1);
                }
            }
        }
    }
    Ok(out)
}

fn fmt_float(v: f64) -> String {
    if v.is_nan() {
        return "NaN".to_string();
    }
    if v.is_infinite() {
        return if v.is_sign_negative() { "-Inf" } else { "Inf" }.to_string();
    }
    let neg = v < 0.0;
    let abs = if neg { -v } else { v };
    if abs >= 9e15 {
        let sign = if neg { "-" } else { "" };
        return format!("{sign}{}", abs as u64);
    }
    const SCALE: f64 = 1_000_000.0;
    let scaled = (abs * SCALE + 0.5) as u128;
    let whole = scaled / 1_000_000;
    let mut frac = scaled % 1_000_000;
    let sign = if neg && scaled > 0 { "-" } else { "" };
    if frac == 0 {
        return format!("{sign}{whole}");
    }
    let mut digits = 6usize;
    while digits > 0 && frac % 10 == 0 {
        frac /= 10;
        digits -= 1;
    }
    format!("{sign}{whole}.{frac:0>digits$}")
}

fn decode_column_sample(
    bytes: &[u8],
    el: &SchemaEl,
    cm: &ColMeta,
    max_rows: usize,
) -> Result<Vec<String>, String> {
    if cm.codec != 0 {
        return Err(codec_name(cm.codec).to_string());
    }
    let pt = el.phys_type.unwrap_or(-1);
    let rep = el.repetition.unwrap_or(0);
    if rep == 2 {
        return Err("REPEATED".to_string());
    }
    let offset = usize::try_from(cm.data_page_offset).map_err(|_| "bad_offset".to_string())?;
    if offset >= bytes.len() {
        return Err("bad_offset".to_string());
    }
    let mut r = Reader::new(bytes, offset);
    let mut page_type = -1i32;
    let mut comp_size = 0usize;
    let mut num_values = 0usize;
    let mut encoding = -1i32;
    let mut last = 0i16;
    while let Some((fid, ft)) = r.read_field_header(&mut last).map_err(|e| e.to_string())? {
        match (fid, ft) {
            (1, 5) => page_type = r.read_zigzag_i32().map_err(|e| e.to_string())?,
            (3, 5) => {
                comp_size = usize::try_from(r.read_zigzag_i32().map_err(|e| e.to_string())?)
                    .map_err(|_| "bad_page_size".to_string())?
            }
            (5, 12) => {
                let mut dlast = 0i16;
                while let Some((dfid, dft)) = r.read_field_header(&mut dlast).map_err(|e| e.to_string())? {
                    match (dfid, dft) {
                        (1, 5) => {
                            num_values = usize::try_from(r.read_zigzag_i32().map_err(|e| e.to_string())?)
                                .unwrap_or(0)
                        }
                        (2, 5) => encoding = r.read_zigzag_i32().map_err(|e| e.to_string())?,
                        _ => r.skip_field(dft, 2).map_err(|e| e.to_string())?,
                    }
                }
            }
            _ => r.skip_field(ft, 1).map_err(|e| e.to_string())?,
        }
    }
    if page_type != 0 {
        return Err("NON_DATA_PAGE_V1".to_string());
    }
    if encoding != 0 {
        return Err(format!("ENCODING_{encoding}"));
    }
    let payload = r.read_bytes(comp_size).map_err(|e| e.to_string())?;
    let want = num_values.min(max_rows);

    let (present, mut vpos) = if rep == 1 {
        if payload.len() < 4 {
            return Err("truncated_def_levels".to_string());
        }
        let dl_len = u32::from_le_bytes([payload[0], payload[1], payload[2], payload[3]]) as usize;
        if dl_len > payload.len() - 4 {
            return Err("truncated_def_levels".to_string());
        }
        let defs = decode_def_levels_bit1(&payload[4..][..dl_len], want).map_err(|e| e.to_string())?;
        (defs, 4 + dl_len)
    } else {
        (vec![true; want], 0)
    };

    let mut bool_bit = 0usize;
    let mut vals = Vec::with_capacity(want);
    for is_present in present {
        if !is_present {
            vals.push("NULL".to_string());
            continue;
        }
        let v = match pt {
            0 => {
                let byte_idx = vpos.checked_add(bool_bit / 8).ok_or_else(|| "truncated_bool".to_string())?;
                let bit = bool_bit % 8;
                bool_bit += 1;
                let b = *payload.get(byte_idx).ok_or_else(|| "truncated_bool".to_string())?;
                if ((b >> bit) & 1) == 1 { "true" } else { "false" }.to_string()
            }
            1 => {
                let s = payload.get(vpos..).and_then(|rest| rest.get(..4)).ok_or_else(|| "truncated_i32".to_string())?;
                vpos = vpos.checked_add(4).ok_or_else(|| "truncated_i32".to_string())?;
                i32::from_le_bytes([s[0], s[1], s[2], s[3]]).to_string()
            }
            2 => {
                let s = payload.get(vpos..).and_then(|rest| rest.get(..8)).ok_or_else(|| "truncated_i64".to_string())?;
                vpos = vpos.checked_add(8).ok_or_else(|| "truncated_i64".to_string())?;
                i64::from_le_bytes([s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7]]).to_string()
            }
            4 => {
                let s = payload.get(vpos..).and_then(|rest| rest.get(..4)).ok_or_else(|| "truncated_f32".to_string())?;
                vpos = vpos.checked_add(4).ok_or_else(|| "truncated_f32".to_string())?;
                fmt_float(f32::from_le_bytes([s[0], s[1], s[2], s[3]]) as f64)
            }
            5 => {
                let s = payload.get(vpos..).and_then(|rest| rest.get(..8)).ok_or_else(|| "truncated_f64".to_string())?;
                vpos = vpos.checked_add(8).ok_or_else(|| "truncated_f64".to_string())?;
                fmt_float(f64::from_le_bytes([s[0], s[1], s[2], s[3], s[4], s[5], s[6], s[7]]))
            }
            6 => {
                let l = payload.get(vpos..).and_then(|rest| rest.get(..4)).ok_or_else(|| "truncated_len".to_string())?;
                vpos = vpos.checked_add(4).ok_or_else(|| "truncated_len".to_string())?;
                let blen = u32::from_le_bytes([l[0], l[1], l[2], l[3]]) as usize;
                let s = payload.get(vpos..).and_then(|rest| rest.get(..blen)).ok_or_else(|| "truncated_bytes".to_string())?;
                vpos = vpos.checked_add(blen).ok_or_else(|| "truncated_bytes".to_string())?;
                match std::str::from_utf8(s) {
                    Ok(txt) => clean_field(txt),
                    Err(_) => format!("<{blen} bytes>"),
                }
            }
            _ => format!("<{}>", physical_type_name(pt)),
        };
        vals.push(v);
    }
    Ok(vals)
}

fn sample_parquet(rest: &str) -> String {
    let (limit_line, b64) = match rest.split_once('\n') {
        Some((l, b)) => (l, b),
        None => return "ERR\tinvalid_arg\tMissing Parquet payload.".to_string(),
    };
    let max_rows = limit_line.trim().parse::<usize>().unwrap_or(25).clamp(1, 200);
    let bytes = match decode_base64(b64) {
        Ok(b) => b,
        Err(msg) => return format!("ERR\tinvalid_base64\t{msg}"),
    };
    let meta = match parse_file_meta(&bytes) {
        Ok(m) => m,
        Err((code, msg)) => return format!("ERR\t{code}\t{msg}"),
    };
    if !meta.full_file {
        return "ERR\tpartial_file\tFull Parquet file bytes are required to sample rows.".to_string();
    }
    let leaf_els: Vec<&SchemaEl> = meta.schema.iter().filter(|e| e.phys_type.is_some()).collect();
    let rg0 = match meta.row_groups.first() {
        Some(rg) => rg,
        None => return format!("HDR\t{}", leaf_els.iter().map(|e| clean_field(&e.name)).collect::<Vec<_>>().join("\t")),
    };

    let mut out = vec![format!(
        "HDR\t{}",
        leaf_els.iter().map(|e| clean_field(&e.name)).collect::<Vec<_>>().join("\t")
    )];
    let mut cols_data: Vec<Option<Vec<String>>> = Vec::with_capacity(leaf_els.len());
    let mut row_count = 0usize;
    for el in &leaf_els {
        match rg0.columns.iter().find(|c| c.path.last().map(|s| s.as_str()) == Some(&el.name)) {
            Some(cm) => match decode_column_sample(&bytes, el, cm, max_rows) {
                Ok(vals) => {
                    row_count = row_count.max(vals.len());
                    cols_data.push(Some(vals));
                }
                Err(reason) => {
                    out.push(format!("SKIP\t{}\t{}", clean_field(&el.name), clean_field(&reason)));
                    cols_data.push(None);
                }
            },
            None => {
                out.push(format!("SKIP\t{}\tmissing_chunk", clean_field(&el.name)));
                cols_data.push(None);
            }
        }
    }

    for r in 0..row_count {
        let row: Vec<&str> = cols_data
            .iter()
            .map(|c| c.as_ref().and_then(|v| v.get(r)).map(|s| s.as_str()).unwrap_or(""))
            .collect();
        out.push(format!("ROW\t{}", row.join("\t")));
    }
    out.join("\n")
}

pub fn exec(input: &str) -> String {
    if let Some(rest) = input.strip_prefix("INSPECT\n") {
        inspect_parquet(rest)
    } else if let Some(rest) = input.strip_prefix("SAMPLE\n") {
        sample_parquet(rest)
    } else {
        "ERR\tunknown_mode\tUnknown parquet engine mode.".to_string()
    }
}

wasm_abi::export_wasm_plugin!(exec);

#[cfg(not(target_arch = "wasm32"))]
fn main() {
    use std::io::Read;
    let mut input = String::new();
    let _ = std::io::stdin().read_to_string(&mut input);
    print!("{}", exec(&input));
}

#[cfg(test)]
mod tests {
    use super::exec;

    fn write_varint(buf: &mut Vec<u8>, mut n: u64) {
        while n >= 0x80 {
            buf.push(((n as u8) & 0x7f) | 0x80);
            n >>= 7;
        }
        buf.push(n as u8);
    }
    fn write_zz(buf: &mut Vec<u8>, n: i64) {
        write_varint(buf, ((n << 1) ^ (n >> 63)) as u64);
    }
    fn write_fh(buf: &mut Vec<u8>, last: &mut i16, fid: i16, ft: u8) {
        let d = fid - *last;
        if (1..=15).contains(&d) {
            buf.push(((d as u8) << 4) | ft);
        } else {
            buf.push(ft);
            write_zz(buf, fid as i64);
        }
        *last = fid;
    }
    fn write_str(buf: &mut Vec<u8>, s: &str) {
        write_varint(buf, s.len() as u64);
        buf.extend_from_slice(s.as_bytes());
    }
    fn write_lh(buf: &mut Vec<u8>, size: usize, et: u8) {
        if size < 15 {
            buf.push(((size as u8) << 4) | et);
        } else {
            buf.push(0xf0 | et);
            write_varint(buf, size as u64);
        }
    }
    fn encode_b64(bytes: &[u8]) -> String {
        const T: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        let mut s = String::new();
        for c in bytes.chunks(3) {
            let b0 = c[0] as usize;
            let b1 = if c.len() > 1 { c[1] as usize } else { 0 };
            let b2 = if c.len() > 2 { c[2] as usize } else { 0 };
            s.push(T[b0 >> 2] as char);
            s.push(T[((b0 & 3) << 4) | (b1 >> 4)] as char);
            s.push(if c.len() > 1 { T[((b1 & 0xf) << 2) | (b2 >> 6)] as char } else { '=' });
            s.push(if c.len() > 2 { T[b2 & 0x3f] as char } else { '=' });
        }
        s
    }

    fn data_page(num_values: i32, payload: &[u8]) -> Vec<u8> {
        let mut b = Vec::new();
        let mut last = 0i16;
        write_fh(&mut b, &mut last, 1, 5); write_zz(&mut b, 0);
        write_fh(&mut b, &mut last, 2, 5); write_zz(&mut b, payload.len() as i64);
        write_fh(&mut b, &mut last, 3, 5); write_zz(&mut b, payload.len() as i64);
        write_fh(&mut b, &mut last, 5, 12);
        let mut dl = 0i16;
        write_fh(&mut b, &mut dl, 1, 5); write_zz(&mut b, num_values as i64);
        write_fh(&mut b, &mut dl, 2, 5); write_zz(&mut b, 0);
        write_fh(&mut b, &mut dl, 3, 5); write_zz(&mut b, 3);
        write_fh(&mut b, &mut dl, 4, 5); write_zz(&mut b, 3);
        b.push(0);
        b.push(0);
        b.extend_from_slice(payload);
        b
    }

    fn build_test_parquet(compressed_flag: bool) -> Vec<u8> {
        let mut file = b"PAR1".to_vec();
        // Col 1: id (INT64, REQUIRED): [1, 2, 3]
        let mut id_data = Vec::new();
        for v in [1i64, 2, 3] { id_data.extend_from_slice(&v.to_le_bytes()); }
        let id_off = file.len() as i64;
        let id_page = data_page(3, &id_data);
        file.extend_from_slice(&id_page);

        // Col 2: name (BYTE_ARRAY, OPTIONAL, UTF8): ["alpha", NULL, "gamma"]
        // Bit-packed 1-bit def levels for [1, 0, 1] -> 0b101 = 5
        let mut nm_data = Vec::new();
        nm_data.extend_from_slice(&2u32.to_le_bytes());
        nm_data.push((1 << 1) | 1);
        nm_data.push(0b0000_0101);
        for s in ["alpha", "gamma"] {
            nm_data.extend_from_slice(&(s.len() as u32).to_le_bytes());
            nm_data.extend_from_slice(s.as_bytes());
        }
        let nm_off = file.len() as i64;
        let nm_page = data_page(3, &nm_data);
        file.extend_from_slice(&nm_page);

        // Col 3: ok (BOOLEAN, REQUIRED): [true, false, true] -> 0b101
        let fl_off = file.len() as i64;
        let fl_page = data_page(3, &[0b0000_0101]);
        file.extend_from_slice(&fl_page);

        let mut f = Vec::new();
        let mut last = 0i16;
        write_fh(&mut f, &mut last, 1, 5); write_zz(&mut f, 2);
        write_fh(&mut f, &mut last, 2, 9); write_lh(&mut f, 4, 12);
        // Root
        let mut l = 0; write_fh(&mut f, &mut l, 4, 8); write_str(&mut f, "root"); write_fh(&mut f, &mut l, 5, 5); write_zz(&mut f, 3); f.push(0);
        // id
        let mut l = 0; write_fh(&mut f, &mut l, 1, 5); write_zz(&mut f, 2); write_fh(&mut f, &mut l, 3, 5); write_zz(&mut f, 0); write_fh(&mut f, &mut l, 4, 8); write_str(&mut f, "id"); f.push(0);
        // name
        let mut l = 0; write_fh(&mut f, &mut l, 1, 5); write_zz(&mut f, 6); write_fh(&mut f, &mut l, 3, 5); write_zz(&mut f, 1); write_fh(&mut f, &mut l, 4, 8); write_str(&mut f, "name"); write_fh(&mut f, &mut l, 6, 5); write_zz(&mut f, 0); f.push(0);
        // ok
        let mut l = 0; write_fh(&mut f, &mut l, 1, 5); write_zz(&mut f, 0); write_fh(&mut f, &mut l, 3, 5); write_zz(&mut f, 0); write_fh(&mut f, &mut l, 4, 8); write_str(&mut f, "ok"); f.push(0);

        write_fh(&mut f, &mut last, 3, 6); write_zz(&mut f, 3);
        write_fh(&mut f, &mut last, 4, 9); write_lh(&mut f, 1, 12);
        let mut rgl = 0;
        write_fh(&mut f, &mut rgl, 1, 9); write_lh(&mut f, 3, 12);
        let cols = [
            ("id", 2i32, 0i32, id_page.len() as i64, id_off, Some(0i64)),
            ("name", 6, if compressed_flag { 1 } else { 0 }, nm_page.len() as i64, nm_off, Some(1)),
            ("ok", 0, 0, fl_page.len() as i64, fl_off, Some(0)),
        ];
        for (name, pt, codec, sz, off, nulls) in cols {
            let mut cl = 0;
            write_fh(&mut f, &mut cl, 2, 6); write_zz(&mut f, off);
            write_fh(&mut f, &mut cl, 3, 12);
            let mut ml = 0;
            write_fh(&mut f, &mut ml, 1, 5); write_zz(&mut f, pt as i64);
            write_fh(&mut f, &mut ml, 3, 9); write_lh(&mut f, 1, 8); write_str(&mut f, name);
            write_fh(&mut f, &mut ml, 4, 5); write_zz(&mut f, codec as i64);
            write_fh(&mut f, &mut ml, 5, 6); write_zz(&mut f, 3);
            write_fh(&mut f, &mut ml, 6, 6); write_zz(&mut f, sz);
            write_fh(&mut f, &mut ml, 7, 6); write_zz(&mut f, sz);
            write_fh(&mut f, &mut ml, 9, 6); write_zz(&mut f, off);
            if let Some(nc) = nulls {
                write_fh(&mut f, &mut ml, 12, 12);
                let mut sl = 0;
                write_fh(&mut f, &mut sl, 3, 6); write_zz(&mut f, nc);
                f.push(0);
            }
            f.push(0);
            f.push(0);
        }
        let total = (id_page.len() + nm_page.len() + fl_page.len()) as i64;
        write_fh(&mut f, &mut rgl, 2, 6); write_zz(&mut f, total);
        write_fh(&mut f, &mut rgl, 3, 6); write_zz(&mut f, 3);
        f.push(0);
        write_fh(&mut f, &mut last, 5, 9); write_lh(&mut f, 1, 12);
        let mut kl = 0; write_fh(&mut f, &mut kl, 1, 8); write_str(&mut f, "source"); write_fh(&mut f, &mut kl, 2, 8); write_str(&mut f, "unit"); f.push(0);
        write_fh(&mut f, &mut last, 6, 8); write_str(&mut f, "dovre-test");
        f.push(0);

        file.extend_from_slice(&f);
        file.extend_from_slice(&(f.len() as u32).to_le_bytes());
        file.extend_from_slice(b"PAR1");
        file
    }

    #[test]
    fn inspects_full_file_and_tail_footer_slice() {
        let pq = build_test_parquet(false);
        let full = exec(&format!("INSPECT\n{}", encode_b64(&pq)));
        assert!(full.starts_with("META\t2\t3\t1\t3\t"));
        assert!(full.contains("\t1\tdovre-test"));
        assert!(full.contains("COL\t1\tname\tBYTE_ARRAY\tUTF8\tOPTIONAL\tUNCOMPRESSED\t"));
        assert!(full.contains("KV\tsource\tunit"));

        let flen = u32::from_le_bytes([pq[pq.len() - 8], pq[pq.len() - 7], pq[pq.len() - 6], pq[pq.len() - 5]]) as usize;
        let tail = &pq[pq.len() - 8 - flen..];
        let partial = exec(&format!("INSPECT\n{}", encode_b64(tail)));
        assert!(partial.starts_with("META\t2\t3\t1\t3\t"));
        assert!(partial.contains("\t0\tdovre-test"));
    }

    #[test]
    fn samples_uncompressed_plain_rows_and_skips_compressed_cols() {
        let pq = build_test_parquet(false);
        let out = exec(&format!("SAMPLE\n10\n{}", encode_b64(&pq)));
        let lines: Vec<&str> = out.split('\n').collect();
        assert_eq!(lines[0], "HDR\tid\tname\tok");
        assert_eq!(lines[1], "ROW\t1\talpha\ttrue");
        assert_eq!(lines[2], "ROW\t2\tNULL\tfalse");
        assert_eq!(lines[3], "ROW\t3\tgamma\ttrue");

        let comp = build_test_parquet(true);
        let cout = exec(&format!("SAMPLE\n10\n{}", encode_b64(&comp)));
        assert!(cout.contains("SKIP\tname\tSNAPPY"));
        assert!(cout.contains("ROW\t1\t\ttrue"));
    }

    #[test]
    fn rejects_invalid_inputs() {
        assert!(exec("INSPECT\nnot!base64").starts_with("ERR\tinvalid_base64\t"));
        assert!(exec(&format!("INSPECT\n{}", encode_b64(b"NOPE1234"))).starts_with("ERR\tinvalid_magic\t"));
        let mut bad = b"PAR1".to_vec();
        bad.extend_from_slice(&999u32.to_le_bytes());
        bad.extend_from_slice(b"PAR1");
        assert!(exec(&format!("INSPECT\n{}", encode_b64(&bad))).starts_with("ERR\tinvalid_footer\t"));

        // Oversized footer length (would overflow usize on wasm32)
        let mut overflow_footer = b"PAR1".to_vec();
        overflow_footer.extend_from_slice(&u32::MAX.to_le_bytes());
        overflow_footer.extend_from_slice(b"PAR1");
        assert!(exec(&format!("INSPECT\n{}", encode_b64(&overflow_footer))).starts_with("ERR\tinvalid_footer\t"));

        // 64-bit varint string length (0x1_0000_0000) in created_by (field 6, binary=8)
        let mut bad_str = vec![0x68];
        write_varint(&mut bad_str, 0x1_0000_0000);
        bad_str.push(0);
        let mut f1 = b"PAR1".to_vec();
        f1.extend_from_slice(&bad_str);
        f1.extend_from_slice(&(bad_str.len() as u32).to_le_bytes());
        f1.extend_from_slice(b"PAR1");
        assert!(exec(&format!("INSPECT\n{}", encode_b64(&f1))).starts_with("ERR\tcorrupt_thrift\t"));

        // Huge Thrift LIST count in schema (field 2, list=9, len=15 + varint 0x7fff_ffff)
        let mut bad_list = vec![0x29, 0xfc];
        write_varint(&mut bad_list, 0x7fff_ffff);
        bad_list.push(0);
        let mut f2 = b"PAR1".to_vec();
        f2.extend_from_slice(&bad_list);
        f2.extend_from_slice(&(bad_list.len() as u32).to_le_bytes());
        f2.extend_from_slice(b"PAR1");
        assert!(exec(&format!("INSPECT\n{}", encode_b64(&f2))).starts_with("ERR\tcorrupt_thrift\t"));
    }
}
