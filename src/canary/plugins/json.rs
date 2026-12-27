// Standalone Wasm plugin for Dovre 2.0 (HIGHLIGHT / SCHEMA / QUERY JSON & NDJSON modes, #745).
#[path = "../wasm_abi.rs"]
mod wasm_abi;

// Pure std Rust JSON/NDJSON syntax highlighter, schema drift inferrer, and JSONPath-subset query engine.
// Zero Cargo crates, zero f64::parse / core::fmt::float, max nesting depth 64.
//
// Modes (dispatched on first line):
//   HIGHLIGHT\n<raw_json>
//     -> NL | TOK\t<key|str|num|bool|null|punct|ws>\t<text>
//   SCHEMA\n<raw_json_or_ndjson>
//     -> SUMMARY\t<json|ndjson>\t<records>\t<fields>\t<max_depth>\t<mixed_fields>\t<parse_errors>\t<more_records:0|1>\t<more_fields:0|1>
//        FIELD\t<path>\t<types>\t<mixed:0|1>\t<seen>\t<nulls>\t<sample>
//   QUERY\n<path>\n<raw_json_or_ndjson>
//     -> MATCHES\t<count>\t<truncated:0|1>
//        VAL\t<record_idx>\t<type>\t<value>
//   FORMAT\n<pretty|compact>\n<raw_json_or_ndjson>
//     -> OK\t<json|ndjson>\n<formatted>
//     -> ERR\t<code>\t<message>

const MAX_DEPTH: usize = 64;
const MAX_RECORDS: usize = 500;
const MAX_PATHS: usize = 200;
const MAX_MATCHES: usize = 200;

const T_ARRAY: u8 = 1 << 0;
const T_BOOL: u8 = 1 << 1;
const T_NULL: u8 = 1 << 2;
const T_NUM: u8 = 1 << 3;
const T_OBJ: u8 = 1 << 4;
const T_STR: u8 = 1 << 5;

enum JsonVal {
    Null,
    Bool(bool),
    Num(String),
    Str(String),
    Arr(Vec<JsonVal>),
    Obj(Vec<(String, JsonVal)>),
}

impl JsonVal {
    fn type_bit(&self) -> u8 {
        match self {
            JsonVal::Arr(_) => T_ARRAY,
            JsonVal::Bool(_) => T_BOOL,
            JsonVal::Null => T_NULL,
            JsonVal::Num(_) => T_NUM,
            JsonVal::Obj(_) => T_OBJ,
            JsonVal::Str(_) => T_STR,
        }
    }

    fn type_name(&self) -> &'static str {
        match self {
            JsonVal::Arr(_) => "array",
            JsonVal::Bool(_) => "boolean",
            JsonVal::Null => "null",
            JsonVal::Num(_) => "number",
            JsonVal::Obj(_) => "object",
            JsonVal::Str(_) => "string",
        }
    }
}

fn clean_single_line(s: &str, max_chars: usize) -> String {
    let mut out = String::new();
    for (count, ch) in s.chars().enumerate() {
        if count >= max_chars {
            out.push('\u{2026}');
            break;
        }
        if ch == '\r' || ch == '\n' || ch == '\t' || (ch as u32) < 0x20 || ch as u32 == 0x7f {
            out.push(' ');
        } else {
            out.push(ch);
        }
    }
    out
}

fn format_type_mask(mask: u8) -> String {
    let mut parts = Vec::new();
    for (bit, name) in [
        (T_ARRAY, "array"),
        (T_BOOL, "boolean"),
        (T_NULL, "null"),
        (T_NUM, "number"),
        (T_OBJ, "object"),
        (T_STR, "string"),
    ] {
        if mask & bit != 0 {
            parts.push(name);
        }
    }
    parts.join("|")
}

struct Parser<'a> {
    src: &'a str,
    bytes: &'a [u8],
    pos: usize,
}

impl<'a> Parser<'a> {
    fn new(src: &'a str) -> Self {
        Self { src, bytes: src.as_bytes(), pos: 0 }
    }

    fn skip_ws(&mut self) {
        while let Some(&b) = self.bytes.get(self.pos) {
            if matches!(b, b' ' | b'\t' | b'\r' | b'\n') {
                self.pos += 1;
            } else {
                break;
            }
        }
    }

    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.pos).copied()
    }

    fn parse_hex4(&mut self) -> Result<u16, (&'static str, &'static str)> {
        let slice = self
            .bytes
            .get(self.pos..)
            .and_then(|r| r.get(..4))
            .ok_or(("invalid_json", "Incomplete unicode escape."))?;
        let mut val = 0u16;
        for &b in slice {
            let d = match b {
                b'0'..=b'9' => (b - b'0') as u16,
                b'a'..=b'f' => (b - b'a' + 10) as u16,
                b'A'..=b'F' => (b - b'A' + 10) as u16,
                _ => return Err(("invalid_json", "Invalid hex digit in unicode escape.")),
            };
            val = (val << 4) | d;
        }
        self.pos += 4;
        Ok(val)
    }

    fn parse_string(&mut self) -> Result<String, (&'static str, &'static str)> {
        if self.peek() != Some(b'"') {
            return Err(("invalid_json", "Expected '\"'."));
        }
        self.pos += 1;
        let mut out = String::new();
        while let Some(&b) = self.bytes.get(self.pos) {
            if b == b'"' {
                self.pos += 1;
                return Ok(out);
            }
            if b < 0x20 {
                return Err(("invalid_json", "Unescaped control character in string."));
            }
            if b == b'\\' {
                self.pos += 1;
                let esc = *self.bytes.get(self.pos).ok_or(("invalid_json", "Unterminated escape."))?;
                self.pos += 1;
                match esc {
                    b'"' => out.push('"'),
                    b'\\' => out.push('\\'),
                    b'/' => out.push('/'),
                    b'b' => out.push('\u{0008}'),
                    b'f' => out.push('\u{000c}'),
                    b'n' => out.push('\n'),
                    b'r' => out.push('\r'),
                    b't' => out.push('\t'),
                    b'u' => {
                        let hi = self.parse_hex4()?;
                        if (0xD800..=0xDBFF).contains(&hi) {
                            if self.bytes.get(self.pos..).and_then(|r| r.get(..2)) == Some(b"\\u") {
                                self.pos += 2;
                                let lo = self.parse_hex4()?;
                                if (0xDC00..=0xDFFF).contains(&lo) {
                                    let cp = 0x10000 + (((hi as u32 - 0xD800) << 10) | (lo as u32 - 0xDC00));
                                    out.push(char::from_u32(cp).unwrap_or('\u{FFFD}'));
                                } else {
                                    out.push('\u{FFFD}');
                                }
                            } else {
                                out.push('\u{FFFD}');
                            }
                        } else {
                            out.push(char::from_u32(hi as u32).unwrap_or('\u{FFFD}'));
                        }
                    }
                    _ => return Err(("invalid_json", "Invalid escape sequence.")),
                }
                continue;
            }
            let ch = self.src.get(self.pos..).and_then(|s| s.chars().next()).ok_or(("invalid_json", "Invalid UTF-8."))?;
            self.pos += ch.len_utf8();
            out.push(ch);
        }
        Err(("invalid_json", "Unterminated string literal."))
    }

    fn parse_number(&mut self) -> Result<String, (&'static str, &'static str)> {
        let start = self.pos;
        if self.peek() == Some(b'-') {
            self.pos += 1;
        }
        match self.peek() {
            Some(b'0') => self.pos += 1,
            Some(b'1'..=b'9') => {
                self.pos += 1;
                while self.peek().is_some_and(|b| b.is_ascii_digit()) {
                    self.pos += 1;
                }
            }
            _ => return Err(("invalid_json", "Invalid number.")),
        }
        if self.peek() == Some(b'.') {
            self.pos += 1;
            if !self.peek().is_some_and(|b| b.is_ascii_digit()) {
                return Err(("invalid_json", "Invalid fractional number."));
            }
            while self.peek().is_some_and(|b| b.is_ascii_digit()) {
                self.pos += 1;
            }
        }
        if self.peek().is_some_and(|b| b == b'e' || b == b'E') {
            self.pos += 1;
            if self.peek().is_some_and(|b| b == b'+' || b == b'-') {
                self.pos += 1;
            }
            if !self.peek().is_some_and(|b| b.is_ascii_digit()) {
                return Err(("invalid_json", "Invalid exponent."));
            }
            while self.peek().is_some_and(|b| b.is_ascii_digit()) {
                self.pos += 1;
            }
        }
        Ok(self.src[start..self.pos].to_string())
    }

    fn parse_value(&mut self, depth: usize) -> Result<JsonVal, (&'static str, &'static str)> {
        if depth > MAX_DEPTH {
            return Err(("max_depth", "Maximum JSON nesting depth (64) exceeded."));
        }
        self.skip_ws();
        match self.peek() {
            Some(b'"') => Ok(JsonVal::Str(self.parse_string()?)),
            Some(b'-' | b'0'..=b'9') => Ok(JsonVal::Num(self.parse_number()?)),
            Some(b't') => {
                if self.bytes.get(self.pos..).and_then(|r| r.get(..4)) == Some(b"true") {
                    self.pos += 4;
                    Ok(JsonVal::Bool(true))
                } else {
                    Err(("invalid_json", "Invalid literal."))
                }
            }
            Some(b'f') => {
                if self.bytes.get(self.pos..).and_then(|r| r.get(..5)) == Some(b"false") {
                    self.pos += 5;
                    Ok(JsonVal::Bool(false))
                } else {
                    Err(("invalid_json", "Invalid literal."))
                }
            }
            Some(b'n') => {
                if self.bytes.get(self.pos..).and_then(|r| r.get(..4)) == Some(b"null") {
                    self.pos += 4;
                    Ok(JsonVal::Null)
                } else {
                    Err(("invalid_json", "Invalid literal."))
                }
            }
            Some(b'[') => {
                self.pos += 1;
                let mut items = Vec::new();
                self.skip_ws();
                if self.peek() == Some(b']') {
                    self.pos += 1;
                    return Ok(JsonVal::Arr(items));
                }
                loop {
                    items.push(self.parse_value(depth + 1)?);
                    self.skip_ws();
                    match self.peek() {
                        Some(b',') => self.pos += 1,
                        Some(b']') => {
                            self.pos += 1;
                            return Ok(JsonVal::Arr(items));
                        }
                        _ => return Err(("invalid_json", "Expected ',' or ']' in array.")),
                    }
                }
            }
            Some(b'{') => {
                self.pos += 1;
                let mut entries = Vec::new();
                self.skip_ws();
                if self.peek() == Some(b'}') {
                    self.pos += 1;
                    return Ok(JsonVal::Obj(entries));
                }
                loop {
                    self.skip_ws();
                    let k = self.parse_string()?;
                    self.skip_ws();
                    if self.peek() != Some(b':') {
                        return Err(("invalid_json", "Expected ':' after object key."));
                    }
                    self.pos += 1;
                    let v = self.parse_value(depth + 1)?;
                    entries.push((k, v));
                    self.skip_ws();
                    match self.peek() {
                        Some(b',') => self.pos += 1,
                        Some(b'}') => {
                            self.pos += 1;
                            return Ok(JsonVal::Obj(entries));
                        }
                        _ => return Err(("invalid_json", "Expected ',' or '}' in object.")),
                    }
                }
            }
            None => Err(("empty", "JSON input is empty.")),
            Some(_) => Err(("invalid_json", "Unexpected character in JSON.")),
        }
    }
}

struct Parsed {
    format: &'static str,
    records: Vec<JsonVal>,
    parse_errors: usize,
    /// The document holds lines past MAX_RECORDS, which were not read.
    more: bool,
}

fn parse_doc_or_ndjson(raw: &str) -> Result<Parsed, (&'static str, &'static str)> {
    if raw.trim().is_empty() {
        return Err(("empty", "JSON input is empty."));
    }
    let mut p = Parser::new(raw);
    let single_err = match p.parse_value(0) {
        Ok(val) => {
            p.skip_ws();
            if p.pos == p.bytes.len() {
                return Ok(Parsed { format: "json", records: vec![val], parse_errors: 0, more: false });
            }
            ("invalid_json", "Unexpected trailing content in JSON.")
        }
        Err((code, msg)) => {
            if code == "max_depth" || !raw.contains('\n') {
                return Err((code, msg));
            }
            (code, msg)
        }
    };

    let mut records = Vec::new();
    let mut parse_errors = 0usize;
    let mut more = false;
    for line in raw.split('\n') {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }
        if records.len() >= MAX_RECORDS {
            more = true;
            break;
        }
        let mut lp = Parser::new(trimmed);
        match lp.parse_value(0) {
            Ok(v) => {
                lp.skip_ws();
                if lp.pos == lp.bytes.len() {
                    records.push(v);
                } else {
                    parse_errors += 1;
                }
            }
            Err(("max_depth", msg)) => return Err(("max_depth", msg)),
            Err(_) => parse_errors += 1,
        }
    }
    // A broken pretty-printed document can still have a line or two that parse alone, such as `1`.
    if records.is_empty() || parse_errors > records.len() {
        return Err(single_err);
    }
    Ok(Parsed { format: "ndjson", records, parse_errors, more })
}

fn emit_multiline_tok(out: &mut Vec<String>, cls: &str, text: &str) {
    let normalized = text.replace("\r\n", "\n").replace('\r', "\n");
    for (i, part) in normalized.split('\n').enumerate() {
        if i > 0 {
            out.push("NL".to_string());
        }
        if !part.is_empty() {
            out.push(format!("TOK\t{cls}\t{part}"));
        }
    }
}

fn highlight_json(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let len = bytes.len();
    let mut i = 0usize;
    let mut out = Vec::new();

    while i < len {
        let b = bytes[i];
        let start = i;

        if b == b'\n' {
            i += 1;
            out.push("NL".to_string());
            continue;
        }
        if b == b'\r' {
            i += 1;
            if bytes.get(i) == Some(&b'\n') {
                i += 1;
            }
            out.push("NL".to_string());
            continue;
        }
        if b == b' ' || b == b'\t' {
            while i < len && matches!(bytes[i], b' ' | b'\t') {
                i += 1;
            }
            out.push(format!("TOK\tws\t{}", &raw[start..i]));
            continue;
        }
        if b == b'"' {
            i += 1;
            while i < len {
                if bytes[i] == b'\\' {
                    i = (i + 2).min(len);
                    continue;
                }
                if bytes[i] == b'"' {
                    i += 1;
                    break;
                }
                let step = raw.get(i..).and_then(|s| s.chars().next()).map_or(1, |c| c.len_utf8());
                i += step;
            }
            let mut j = i;
            while j < len && matches!(bytes[j], b' ' | b'\t' | b'\r' | b'\n') {
                j += 1;
            }
            let cls = if bytes.get(j) == Some(&b':') { "key" } else { "str" };
            emit_multiline_tok(&mut out, cls, &raw[start..i]);
            continue;
        }
        if b == b'-' || b.is_ascii_digit() {
            i += 1;
            while i < len && (bytes[i].is_ascii_digit() || matches!(bytes[i], b'.' | b'e' | b'E' | b'+' | b'-')) {
                i += 1;
            }
            out.push(format!("TOK\tnum\t{}", &raw[start..i]));
            continue;
        }
        if matches!(b, b'{' | b'}' | b'[' | b']' | b':' | b',') {
            i += 1;
            out.push(format!("TOK\tpunct\t{}", &raw[start..i]));
            continue;
        }
        if b.is_ascii_alphabetic() {
            while i < len && bytes[i].is_ascii_alphabetic() {
                i += 1;
            }
            let word = &raw[start..i];
            let cls = match word {
                "true" | "false" => "bool",
                "null" => "null",
                _ => "str",
            };
            out.push(format!("TOK\t{cls}\t{word}"));
            continue;
        }
        let step = raw.get(i..).and_then(|s| s.chars().next()).map_or(1, |c| c.len_utf8());
        i += step;
        out.push(format!("TOK\tpunct\t{}", &raw[start..i]));
    }
    out.join("\n")
}

struct FieldStat {
    path: String,
    types: u8,
    seen: usize,
    nulls: usize,
    sample: String,
}

fn compact_sample(val: &JsonVal) -> String {
    match val {
        JsonVal::Null => String::new(),
        JsonVal::Bool(b) => if *b { "true" } else { "false" }.to_string(),
        JsonVal::Num(n) => clean_single_line(n, 80),
        JsonVal::Str(s) => clean_single_line(s, 80),
        JsonVal::Arr(a) => format!("[{} items]", a.len()),
        JsonVal::Obj(o) => format!("{{{} keys}}", o.len()),
    }
}

fn infer_walk(
    val: &JsonVal,
    path: &str,
    depth: usize,
    stats: &mut Vec<FieldStat>,
    seen_this_rec: &mut Vec<usize>,
    max_depth: &mut usize,
    more_fields: &mut bool,
) {
    if depth > *max_depth {
        *max_depth = depth;
    }
    let idx = if let Some(pos) = stats.iter().position(|f| f.path == path) {
        pos
    } else if stats.len() < MAX_PATHS {
        stats.push(FieldStat {
            path: path.to_string(),
            types: 0,
            seen: 0,
            nulls: 0,
            sample: String::new(),
        });
        stats.len() - 1
    } else {
        *more_fields = true;
        return;
    };
    let stat = &mut stats[idx];
    stat.types |= val.type_bit();
    if !seen_this_rec.contains(&idx) {
        seen_this_rec.push(idx);
        stat.seen += 1;
    }
    if matches!(val, JsonVal::Null) {
        stat.nulls += 1;
    } else if stat.sample.is_empty() && !matches!(val, JsonVal::Arr(_) | JsonVal::Obj(_)) {
        stat.sample = compact_sample(val);
    }

    match val {
        JsonVal::Obj(entries) => {
            for (k, v) in entries {
                let simple = !k.is_empty() && k.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-');
                let child = if simple {
                    format!("{path}.{k}")
                } else {
                    format!("{path}[\"{}\"]", clean_single_line(k, 40))
                };
                infer_walk(v, &child, depth + 1, stats, seen_this_rec, max_depth, more_fields);
            }
        }
        JsonVal::Arr(items) => {
            let child = format!("{path}[]");
            for item in items {
                infer_walk(item, &child, depth + 1, stats, seen_this_rec, max_depth, more_fields);
            }
        }
        _ => {}
    }
}

fn schema_json(raw: &str) -> String {
    let Parsed { format: fmt, records, parse_errors, more } = match parse_doc_or_ndjson(raw) {
        Ok(r) => r,
        Err((code, msg)) => return format!("ERR\t{code}\t{msg}"),
    };
    let mut stats = Vec::new();
    let mut max_depth = 0usize;
    let mut more_fields = false;
    for rec in &records {
        let mut seen_this_rec = Vec::new();
        infer_walk(rec, "$", 0, &mut stats, &mut seen_this_rec, &mut max_depth, &mut more_fields);
    }
    let mixed_count = stats.iter().filter(|f| (f.types & !T_NULL).count_ones() > 1).count();
    let mut out = vec![format!(
        "SUMMARY\t{fmt}\t{}\t{}\t{max_depth}\t{mixed_count}\t{parse_errors}\t{}\t{}",
        records.len(),
        stats.len(),
        u8::from(more),
        u8::from(more_fields),
    )];
    for f in &stats {
        let mixed = if (f.types & !T_NULL).count_ones() > 1 { 1 } else { 0 };
        out.push(format!(
            "FIELD\t{}\t{}\t{mixed}\t{}\t{}\t{}",
            clean_single_line(&f.path, 120),
            format_type_mask(f.types),
            f.seen,
            f.nulls,
            f.sample,
        ));
    }
    out.join("\n")
}

enum PathSeg {
    Key(String),
    Index(usize),
    Wildcard,
}

fn parse_path(raw: &str) -> Result<Vec<PathSeg>, &'static str> {
    let s = raw.trim();
    if s.is_empty() {
        return Err("Query path is empty.");
    }
    let bytes = s.as_bytes();
    let mut i = if bytes.first() == Some(&b'$') { 1 } else { 0 };
    let mut segs = Vec::new();
    while i < bytes.len() {
        match bytes[i] {
            b'.' => {
                i += 1;
                let start = i;
                while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_' || bytes[i] == b'-') {
                    i += 1;
                }
                if i == start {
                    return Err("Expected field name after '.'.");
                }
                segs.push(PathSeg::Key(s[start..i].to_string()));
            }
            b'[' => {
                i += 1;
                if bytes.get(i) == Some(&b']') {
                    i += 1;
                    segs.push(PathSeg::Wildcard);
                    continue;
                }
                if matches!(bytes.get(i), Some(b'"' | b'\'')) {
                    let q = bytes[i];
                    i += 1;
                    let mut key = String::new();
                    let mut closed = false;
                    while i < bytes.len() {
                        if bytes[i] == b'\\' && i + 1 < bytes.len() {
                            key.push(bytes[i + 1] as char);
                            i += 2;
                            continue;
                        }
                        if bytes[i] == q {
                            i += 1;
                            closed = true;
                            break;
                        }
                        let ch = s.get(i..).and_then(|r| r.chars().next()).ok_or("Invalid UTF-8 in path.")?;
                        key.push(ch);
                        i += ch.len_utf8();
                    }
                    if !closed || bytes.get(i) != Some(&b']') {
                        return Err("Unclosed quoted bracket key.");
                    }
                    i += 1;
                    segs.push(PathSeg::Key(key));
                    continue;
                }
                let start = i;
                while i < bytes.len() && bytes[i].is_ascii_digit() {
                    i += 1;
                }
                if i == start || bytes.get(i) != Some(&b']') {
                    return Err("Invalid array index in path.");
                }
                let idx = s[start..i].parse::<usize>().map_err(|_| "Array index overflow.")?;
                i += 1;
                segs.push(PathSeg::Index(idx));
            }
            _ => {
                if segs.is_empty() {
                    let start = i;
                    while i < bytes.len() && (bytes[i].is_ascii_alphanumeric() || bytes[i] == b'_' || bytes[i] == b'-') {
                        i += 1;
                    }
                    if i == start {
                        return Err("Invalid path syntax.");
                    }
                    segs.push(PathSeg::Key(s[start..i].to_string()));
                } else {
                    return Err("Invalid character in query path.");
                }
            }
        }
    }
    Ok(segs)
}

fn serialize_compact(val: &JsonVal, out: &mut String, max_chars: usize, depth: usize) {
    if out.len() >= max_chars || depth > MAX_DEPTH {
        return;
    }
    match val {
        JsonVal::Null => out.push_str("null"),
        JsonVal::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        JsonVal::Num(n) => out.push_str(n),
        JsonVal::Str(s) => {
            out.push('"');
            out.push_str(&clean_single_line(s, 100));
            out.push('"');
        }
        JsonVal::Arr(items) => {
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                serialize_compact(item, out, max_chars, depth + 1);
                if out.len() >= max_chars {
                    break;
                }
            }
            out.push(']');
        }
        JsonVal::Obj(entries) => {
            out.push('{');
            for (i, (k, v)) in entries.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                out.push('"');
                out.push_str(&clean_single_line(k, 40));
                out.push_str("\":");
                serialize_compact(v, out, max_chars, depth + 1);
                if out.len() >= max_chars {
                    break;
                }
            }
            out.push('}');
        }
    }
}

fn format_match_val(val: &JsonVal) -> String {
    match val {
        JsonVal::Null => "null".to_string(),
        JsonVal::Bool(b) => if *b { "true" } else { "false" }.to_string(),
        JsonVal::Num(n) => clean_single_line(n, 240),
        JsonVal::Str(s) => clean_single_line(s, 240),
        JsonVal::Arr(_) | JsonVal::Obj(_) => {
            let mut s = String::new();
            serialize_compact(val, &mut s, 240, 0);
            clean_single_line(&s, 240)
        }
    }
}

fn eval_path(
    val: &JsonVal,
    segs: &[PathSeg],
    rec_idx: usize,
    out: &mut Vec<(usize, &'static str, String)>,
    truncated: &mut bool,
) {
    if out.len() >= MAX_MATCHES {
        *truncated = true;
        return;
    }
    let Some((head, tail)) = segs.split_first() else {
        out.push((rec_idx, val.type_name(), format_match_val(val)));
        return;
    };
    match (head, val) {
        (PathSeg::Key(k), JsonVal::Obj(entries)) => {
            if let Some((_, v)) = entries.iter().rev().find(|(ek, _)| ek == k) {
                eval_path(v, tail, rec_idx, out, truncated);
            }
        }
        (PathSeg::Index(idx), JsonVal::Arr(items)) => {
            if let Some(v) = items.get(*idx) {
                eval_path(v, tail, rec_idx, out, truncated);
            }
        }
        (PathSeg::Wildcard, JsonVal::Arr(items)) => {
            for item in items {
                if out.len() >= MAX_MATCHES {
                    *truncated = true;
                    break;
                }
                eval_path(item, tail, rec_idx, out, truncated);
            }
        }
        _ => {}
    }
}

fn query_json(rest: &str) -> String {
    let (path_line, raw) = match rest.split_once('\n') {
        Some((p, r)) => (p, r),
        None => return "ERR\tinvalid_path\tMissing JSON payload.".to_string(),
    };
    let segs = match parse_path(path_line) {
        Ok(s) => s,
        Err(msg) => return format!("ERR\tinvalid_path\t{msg}"),
    };
    let Parsed { records, more, .. } = match parse_doc_or_ndjson(raw) {
        Ok(r) => r,
        Err((code, msg)) => return format!("ERR\t{code}\t{msg}"),
    };
    let mut matches = Vec::new();
    let mut truncated = false;
    for (i, rec) in records.iter().enumerate() {
        eval_path(rec, &segs, i, &mut matches, &mut truncated);
        if truncated {
            break;
        }
    }
    truncated |= more;
    let mut out = vec![format!("MATCHES\t{}\t{}", matches.len(), if truncated { 1 } else { 0 })];
    for (rec_idx, typ, val) in matches {
        out.push(format!("VAL\t{rec_idx}\t{typ}\t{val}"));
    }
    out.join("\n")
}

fn write_json_string(s: &str, out: &mut String) {
    const HEX: &[u8; 16] = b"0123456789abcdef";
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\u{0008}' => out.push_str("\\b"),
            '\u{000c}' => out.push_str("\\f"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => {
                let b = c as u8;
                out.push_str("\\u00");
                out.push(HEX[(b >> 4) as usize] as char);
                out.push(HEX[(b & 0x0f) as usize] as char);
            }
            c => out.push(c),
        }
    }
    out.push('"');
}

fn push_indent(out: &mut String, depth: usize) {
    for _ in 0..depth {
        out.push_str("  ");
    }
}

fn write_json_val(val: &JsonVal, out: &mut String, pretty: bool, depth: usize) {
    match val {
        JsonVal::Null => out.push_str("null"),
        JsonVal::Bool(b) => out.push_str(if *b { "true" } else { "false" }),
        JsonVal::Num(n) => out.push_str(n),
        JsonVal::Str(s) => write_json_string(s, out),
        JsonVal::Arr(items) => {
            if items.is_empty() {
                out.push_str("[]");
                return;
            }
            out.push('[');
            for (i, item) in items.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                if pretty {
                    out.push('\n');
                    push_indent(out, depth + 1);
                }
                write_json_val(item, out, pretty, depth + 1);
            }
            if pretty {
                out.push('\n');
                push_indent(out, depth);
            }
            out.push(']');
        }
        JsonVal::Obj(entries) => {
            if entries.is_empty() {
                out.push_str("{}");
                return;
            }
            out.push('{');
            for (i, (k, v)) in entries.iter().enumerate() {
                if i > 0 {
                    out.push(',');
                }
                if pretty {
                    out.push('\n');
                    push_indent(out, depth + 1);
                }
                write_json_string(k, out);
                out.push_str(if pretty { ": " } else { ":" });
                write_json_val(v, out, pretty, depth + 1);
            }
            if pretty {
                out.push('\n');
                push_indent(out, depth);
            }
            out.push('}');
        }
    }
}

fn format_json(rest: &str) -> String {
    let (style_line, raw) = match rest.split_once('\n') {
        Some((s, r)) => (s.trim(), r),
        None => return "ERR\tempty\tJSON input is empty.".to_string(),
    };
    let pretty = style_line != "compact";
    let parsed = match parse_doc_or_ndjson(raw) {
        Ok(p) => p,
        Err((code, msg)) => return format!("ERR\t{code}\t{msg}"),
    };
    if parsed.parse_errors > 0 {
        return "ERR\tinvalid_json\tCannot format NDJSON containing invalid lines.".to_string();
    }
    if parsed.more {
        return "ERR\ttoo_large\tDocument exceeds 500 records.".to_string();
    }
    let sep = if parsed.format == "ndjson" {
        if pretty { "\n\n" } else { "\n" }
    } else {
        ""
    };
    let mut out = format!("OK\t{}\n", parsed.format);
    for (i, rec) in parsed.records.iter().enumerate() {
        if i > 0 {
            out.push_str(sep);
        }
        write_json_val(rec, &mut out, pretty, 0);
    }
    out
}

pub fn exec(input: &str) -> String {
    if let Some(rest) = input.strip_prefix("HIGHLIGHT\n") {
        highlight_json(rest)
    } else if let Some(rest) = input.strip_prefix("SCHEMA\n") {
        schema_json(rest)
    } else if let Some(rest) = input.strip_prefix("QUERY\n") {
        query_json(rest)
    } else if let Some(rest) = input.strip_prefix("FORMAT\n") {
        format_json(rest)
    } else {
        "ERR\tunknown_mode\tUnknown json engine mode.".to_string()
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

    #[test]
    fn highlights_keys_strings_numbers_bools_null_and_partial_json() {
        let out = exec("HIGHLIGHT\n{\n  \"name\": \"dovre\",\n  \"n\": 42,\n  \"ok\": true,\n  \"err\": null\n}");
        assert!(out.contains("TOK\tkey\t\"name\""));
        assert!(out.contains("TOK\tstr\t\"dovre\""));
        assert!(out.contains("TOK\tnum\t42"));
        assert!(out.contains("TOK\tbool\ttrue"));
        assert!(out.contains("TOK\tnull\tnull"));
        assert!(out.contains("\nNL\n"));
        // Partial JSON never errors.
        let partial = exec("HIGHLIGHT\n{\"open\": \"unterminated");
        assert!(partial.contains("TOK\tkey\t\"open\""));
        assert!(partial.contains("TOK\tstr\t\"unterminated"));
    }

    #[test]
    fn infers_schema_and_detects_ndjson_type_drift() {
        let ndjson = "{\"user\":{\"email\":\"a@b.co\"},\"price\":10}\n{\"user\":{\"email\":null},\"price\":\"free\"}\nbad-line";
        let out = exec(&format!("SCHEMA\n{ndjson}"));
        assert!(out.starts_with("SUMMARY\tndjson\t2\t"));
        assert!(out.contains("\t1\t1\t0\t0\n"));
        assert!(out.contains("FIELD\t$.price\tnumber|string\t1\t2\t0\t10"));
        assert!(out.contains("FIELD\t$.user.email\tnull|string\t0\t2\t1\ta@b.co"));
    }

    #[test]
    fn queries_nested_wildcard_index_and_quoted_keys() {
        let doc = "{\"a.b\":7,\"items\":[{\"name\":\"one\",\"price\":10},{\"name\":\"two\",\"price\":20}]}";
        assert_eq!(
            exec(&format!("QUERY\n$.items[].name\n{doc}")),
            "MATCHES\t2\t0\nVAL\t0\tstring\tone\nVAL\t0\tstring\ttwo"
        );
        assert_eq!(
            exec(&format!("QUERY\n$.items[1].price\n{doc}")),
            "MATCHES\t1\t0\nVAL\t0\tnumber\t20"
        );
        assert_eq!(
            exec(&format!("QUERY\n$[\"a.b\"]\n{doc}")),
            "MATCHES\t1\t0\nVAL\t0\tnumber\t7"
        );
        assert!(exec(&format!("QUERY\n$.[\n{doc}")).starts_with("ERR\tinvalid_path\t"));
    }

    #[test]
    fn rejects_empty_truncated_and_overly_deep_json() {
        assert!(exec("SCHEMA\n   ").starts_with("ERR\tempty\t"));
        assert!(exec("SCHEMA\n{\"a\": [1, 2").starts_with("ERR\tinvalid_json\t"));
        let deep = format!("{}{}", "[".repeat(70), "]".repeat(70));
        assert!(exec(&format!("SCHEMA\n{deep}")).starts_with("ERR\tmax_depth\t"));
        // One line of a broken pretty-printed document parses alone. That doesn't make it NDJSON.
        assert!(exec("SCHEMA\n[\n  1,\n  2\n  oops\n]").starts_with("ERR\tinvalid_json\t"));
    }

    #[test]
    fn says_when_records_or_fields_were_left_out() {
        let lines = |n: usize| vec!["{\"a\":1}"; n].join("\n");
        assert!(exec(&format!("SCHEMA\n{}", lines(500))).starts_with("SUMMARY\tndjson\t500\t2\t1\t0\t0\t0\t0\n"));
        assert!(exec(&format!("SCHEMA\n{}", lines(501))).starts_with("SUMMARY\tndjson\t500\t2\t1\t0\t0\t1\t0\n"));
        assert!(exec(&format!("QUERY\n$.b\n{}", lines(501))).starts_with("MATCHES\t0\t1"));
        let wide = (0..250).map(|i| format!("\"k{i}\":1")).collect::<Vec<_>>().join(",");
        assert!(exec(&format!("SCHEMA\n{{{wide}}}")).starts_with("SUMMARY\tjson\t1\t200\t1\t0\t0\t0\t1\n"));
    }

    #[test]
    fn a_repeated_key_means_its_last_value() {
        assert_eq!(exec("QUERY\n$.a\n{\"a\":1,\"a\":2}"), "MATCHES\t1\t0\nVAL\t0\tnumber\t2");
    }

    #[test]
    fn formats_json_and_ndjson_pretty_and_compact() {
        let raw = r#"{"a":123456789012345678901234567890,"s":"hi\n\"q\"\u0007","empty":[],"obj":{}}"#;
        let pretty = exec(&format!("FORMAT\npretty\n{raw}"));
        assert_eq!(
            pretty,
            concat!(
                "OK\tjson\n",
                "{\n",
                "  \"a\": 123456789012345678901234567890,\n",
                "  \"s\": \"hi\\n\\\"q\\\"\\u0007\",\n",
                "  \"empty\": [],\n",
                "  \"obj\": {}\n",
                "}"
            )
        );
        let compact = exec(&format!("FORMAT\ncompact\n{raw}"));
        assert_eq!(compact, format!("OK\tjson\n{raw}").replace("\\u0007", "\\u0007"));

        let nd = "{\"a\":1}\n{\"a\":2}";
        assert_eq!(
            exec(&format!("FORMAT\npretty\n{nd}")),
            "OK\tndjson\n{\n  \"a\": 1\n}\n\n{\n  \"a\": 2\n}"
        );
        assert_eq!(
            exec(&format!("FORMAT\ncompact\n{nd}")),
            "OK\tndjson\n{\"a\":1}\n{\"a\":2}"
        );
        assert!(exec("FORMAT\npretty\n{\"a\":1}\n{\"a\":2}\nbad").starts_with("ERR\tinvalid_json\t"));
        assert!(exec("FORMAT\npretty\n{broken").starts_with("ERR\tinvalid_json\t"));
        let over = vec!["{\"a\":1}"; 501].join("\n");
        assert!(exec(&format!("FORMAT\ncompact\n{over}")).starts_with("ERR\ttoo_large\t"));
    }
}
