// Dovre 2.0 Canary command engine (pure std Rust, native CLI + wasm32-unknown-unknown).
//
// Input protocol (newline-separated UTF-8):
//   Line 1: mode ("RESOLVE" | "COMPLETE")
//   Line 2: raw user input (single line, max 256 bytes for RESOLVE)
//   Lines 3+: serialized operations:
//     OP\t<id>\t<command>\t<R|W>\t<param_specs>
//   where param_specs is comma-separated:
//     pos:<name>:<kind>[:<constraint>]
//     flag:<--flag>:<name>:<kind>[:<constraint>]:<opt|req>
//
// Output protocol (UTF-8):
//   RESOLVE ok:  OK\t<op_index>\t<canonical_command>[\t<name>=<value>...]
//   RESOLVE err: ERR\t<code>\t<message>
//   COMPLETE:    C\t<completion> (one per line, empty when none)

#[derive(Clone, Debug)]
struct ParamSpec {
    name: String,
    flag: Option<String>,
    kind: String,
    constraint: String,
    optional: bool,
}

#[derive(Clone, Debug)]
struct OpSpec {
    command: String,
    cmd_words: Vec<String>,
    mutates: bool,
    params: Vec<ParamSpec>,
}

fn parse_ops<'a>(lines: impl Iterator<Item = &'a str>) -> Vec<OpSpec> {
    let mut ops = Vec::new();
    for line in lines {
        if !line.starts_with("OP\t") {
            continue;
        }
        let parts: Vec<&str> = line.split('\t').collect();
        if parts.len() < 4 {
            continue;
        }
        let command = parts[2].to_string();
        let cmd_words: Vec<String> = command
            .split_ascii_whitespace()
            .map(|s| s.to_string())
            .collect();
        let mutates = parts[3] == "W";
        let mut params = Vec::new();
        let raw_params = parts.get(4).copied().unwrap_or("");
        if !raw_params.is_empty() {
            for spec in raw_params.split(',') {
                let segs: Vec<&str> = spec.split(':').collect();
                if segs.first() == Some(&"pos") && segs.len() >= 3 {
                    params.push(ParamSpec {
                        name: segs[1].to_string(),
                        flag: None,
                        kind: segs[2].to_string(),
                        constraint: segs.get(3).copied().unwrap_or("").to_string(),
                        optional: false,
                    });
                } else if segs.first() == Some(&"flag") && segs.len() >= 6 {
                    params.push(ParamSpec {
                        flag: Some(segs[1].to_string()),
                        name: segs[2].to_string(),
                        kind: segs[3].to_string(),
                        constraint: segs[4].to_string(),
                        optional: segs[5] == "opt",
                    });
                }
            }
        }
        ops.push(OpSpec {
            command,
            cmd_words,
            mutates,
            params,
        });
    }
    ops
}

fn validate_value(param: &ParamSpec, value: &str) -> Result<(), String> {
    match param.kind.as_str() {
        "id" => {
            if value.is_empty()
                || value.len() > 64
                || !value.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
            {
                return Err(format!("Invalid {}: use letters, numbers or '-'", param.name));
            }
            Ok(())
        }
        "token" => {
            if value.is_empty()
                || value.len() > 64
                || !value
                    .bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_' || b == b'.')
            {
                return Err(format!("Invalid value for {}", param.name));
            }
            Ok(())
        }
        "int" => {
            if value.is_empty()
                || !value.bytes().all(|b| b.is_ascii_digit())
                || (value.len() > 1 && value.starts_with('0'))
            {
                let range = if param.constraint.is_empty() {
                    "a whole number".to_string()
                } else {
                    format!("a whole number ({})", param.constraint.replace("..", "-"))
                };
                return Err(format!("{} must be {}", param.name, range));
            }
            let n: u64 = value
                .parse()
                .map_err(|_| format!("{} is out of range", param.name))?;
            if let Some((min_s, max_s)) = param.constraint.split_once("..") {
                let min: u64 = min_s.parse().unwrap_or(0);
                let max: u64 = max_s.parse().unwrap_or(u64::MAX);
                if n < min || n > max {
                    return Err(format!("{} must be between {} and {}", param.name, min, max));
                }
            }
            Ok(())
        }
        "enum" => {
            let allowed: Vec<&str> = param.constraint.split('|').filter(|s| !s.is_empty()).collect();
            if !allowed.iter().any(|a| *a == value) {
                return Err(format!(
                    "{} must be one of: {}",
                    param.name,
                    allowed.join(", ")
                ));
            }
            Ok(())
        }
        _ => Err(format!("Unsupported parameter type for {}", param.name)),
    }
}

fn do_resolve(raw: &str, ops: &[OpSpec]) -> String {
    if raw.len() > 256 {
        return "ERR\ttoo_long\tCommand is too long (max 256 bytes).".to_string();
    }
    if raw.contains('\r') || raw.contains('\n') {
        return "ERR\tmultiline\tCommands must be a single line.".to_string();
    }
    let mut words: Vec<&str> = raw.split_ascii_whitespace().collect();
    if words.first() == Some(&"dovre") {
        words.remove(0);
    }
    if words.is_empty() {
        return "ERR\tempty\tEnter a command. Try dovre help.".to_string();
    }

    // Match the longest operation command prefix.
    let mut best: Option<(usize, usize)> = None;
    for (idx, op) in ops.iter().enumerate() {
        let len = op.cmd_words.len();
        if len > words.len() {
            continue;
        }
        if op.cmd_words.iter().zip(words.iter()).all(|(a, b)| a.as_str() == *b) {
            if best.map_or(true, |(_, prev_len)| len > prev_len) {
                best = Some((idx, len));
            }
        }
    }

    let Some((op_idx, prefix_len)) = best else {
        return "ERR\tunknown_command\tUnknown command. Try dovre help.".to_string();
    };
    let op = &ops[op_idx];
    let rest = &words[prefix_len..];

    let pos_params: Vec<&ParamSpec> = op.params.iter().filter(|p| p.flag.is_none()).collect();
    let flag_params: Vec<&ParamSpec> = op.params.iter().filter(|p| p.flag.is_some()).collect();

    let mut parsed: Vec<(String, String)> = Vec::new();
    let mut seen_flags: Vec<String> = Vec::new();
    let mut pos_idx = 0usize;
    let mut i = 0usize;
    while i < rest.len() {
        let tok = rest[i];
        if tok.starts_with("--") {
            let Some(fp) = flag_params.iter().find(|p| p.flag.as_deref() == Some(tok)) else {
                return format!("ERR\tinvalid_arg\tUnknown option {}.", tok);
            };
            if seen_flags.iter().any(|f| f == tok) {
                return format!("ERR\tinvalid_arg\tDuplicate option {}.", tok);
            }
            let Some(val) = rest.get(i + 1) else {
                return format!("ERR\tinvalid_arg\tMissing value for {}.", tok);
            };
            if let Err(msg) = validate_value(fp, val) {
                return format!("ERR\tinvalid_arg\t{}", msg);
            }
            seen_flags.push(tok.to_string());
            parsed.push((fp.name.clone(), (*val).to_string()));
            i += 2;
        } else {
            let Some(pp) = pos_params.get(pos_idx) else {
                return format!("ERR\tinvalid_arg\tUnexpected argument {}.", tok);
            };
            if let Err(msg) = validate_value(pp, tok) {
                return format!("ERR\tinvalid_arg\t{}", msg);
            }
            parsed.push((pp.name.clone(), tok.to_string()));
            pos_idx += 1;
            i += 1;
        }
    }

    for pp in &pos_params {
        if !pp.optional && !parsed.iter().any(|(k, _)| k == &pp.name) {
            return format!("ERR\tinvalid_arg\tMissing <{}> for {}.", pp.name, op.command);
        }
    }
    for fp in &flag_params {
        if !fp.optional && !parsed.iter().any(|(k, _)| k == &fp.name) {
            return format!(
                "ERR\tinvalid_arg\tMissing required option {} for {}.",
                fp.flag.as_deref().unwrap_or(""),
                op.command
            );
        }
    }

    if op.mutates {
        return "ERR\twrite_requires_confirm\tWrite commands require confirmation in the browser.".to_string();
    }

    // Build canonical command in schema parameter order.
    let mut canonical = op.command.clone();
    for pp in &pos_params {
        if let Some((_, v)) = parsed.iter().find(|(k, _)| k == &pp.name) {
            canonical.push(' ');
            canonical.push_str(v);
        }
    }
    for fp in &flag_params {
        if let Some((_, v)) = parsed.iter().find(|(k, _)| k == &fp.name) {
            if let Some(flag) = &fp.flag {
                canonical.push(' ');
                canonical.push_str(flag);
                canonical.push(' ');
                canonical.push_str(v);
            }
        }
    }

    let mut out = format!("OK\t{}\t{}", op_idx, canonical);
    for (k, v) in parsed {
        out.push('\t');
        out.push_str(&k);
        out.push('=');
        out.push_str(&v);
    }
    out
}

fn do_complete(raw: &str, ops: &[OpSpec]) -> String {
    let trailing_space = raw.ends_with(|c: char| c == ' ' || c == '\t');
    let trimmed = raw.trim_start();
    let without_prefix = if trimmed == "dovre" {
        ""
    } else if let Some(rest) = trimmed.strip_prefix("dovre ") {
        rest.trim_start()
    } else if let Some(rest) = trimmed.strip_prefix("dovre\t") {
        rest.trim_start()
    } else {
        trimmed
    };
    let words: Vec<&str> = without_prefix.split_ascii_whitespace().collect();
    let normalized = if trailing_space && !words.is_empty() {
        format!("{} ", words.join(" "))
    } else {
        words.join(" ")
    };

    let mut hits: Vec<String> = Vec::new();
    let mut push_unique = |s: String| {
        if !hits.iter().any(|h| h == &s) {
            hits.push(s);
        }
    };

    for op in ops {
        if op.mutates {
            continue;
        }
        let has_required_pos = op.params.iter().any(|p| p.flag.is_none() && !p.optional);
        if op.command.starts_with(&normalized) && op.command != normalized {
            if !has_required_pos {
                push_unique(op.command.clone());
            } else {
                push_unique(format!("{} ", op.command));
            }
        }
        // When prefix matches an op's command + flags, suggest remaining flags or enum values.
        if words.len() >= op.cmd_words.len()
            && op
                .cmd_words
                .iter()
                .zip(words.iter())
                .all(|(a, b)| a.as_str() == *b)
        {
            let rest = &words[op.cmd_words.len()..];
            let mut used_flags: Vec<&str> = Vec::new();
            let mut expect_flag_val: Option<&ParamSpec> = None;
            for (idx, tok) in rest.iter().enumerate() {
                let is_last = idx + 1 == rest.len();
                if let Some(fp) = expect_flag_val.take() {
                    if is_last && !trailing_space && fp.kind == "enum" {
                        for val in fp.constraint.split('|').filter(|s| !s.is_empty()) {
                            if val.starts_with(*tok) && val != *tok {
                                let base = words[..words.len() - 1].join(" ");
                                push_unique(format!("{} {}", base, val));
                            }
                        }
                    }
                    continue;
                }
                if tok.starts_with("--") {
                    if is_last && !trailing_space {
                        for fp in op.params.iter().filter(|p| p.flag.is_some()) {
                            let flag = fp.flag.as_deref().unwrap_or("");
                            if flag.starts_with(*tok) && !used_flags.contains(&flag) {
                                let base = words[..words.len() - 1].join(" ");
                                push_unique(format!("{} {} ", base, flag));
                            }
                        }
                    } else if let Some(fp) = op.params.iter().find(|p| p.flag.as_deref() == Some(*tok)) {
                        used_flags.push(tok);
                        expect_flag_val = Some(fp);
                    }
                }
            }
            if trailing_space {
                if let Some(fp) = expect_flag_val {
                    if fp.kind == "enum" {
                        let base = words.join(" ");
                        for val in fp.constraint.split('|').filter(|s| !s.is_empty()) {
                            push_unique(format!("{} {}", base, val));
                        }
                    }
                } else {
                    let base = words.join(" ");
                    for fp in op.params.iter().filter(|p| p.flag.is_some()) {
                        let flag = fp.flag.as_deref().unwrap_or("");
                        if !used_flags.contains(&flag) {
                            push_unique(format!("{} {} ", base, flag));
                        }
                    }
                }
            } else if rest.is_empty() {
                for fp in op.params.iter().filter(|p| p.flag.is_some()) {
                    let flag = fp.flag.as_deref().unwrap_or("");
                    push_unique(format!("{} {} ", op.command, flag));
                }
            }
        }
    }

    hits.truncate(30);
    hits.into_iter()
        .map(|h| format!("C\t{}", h))
        .collect::<Vec<_>>()
        .join("\n")
}

fn exec(input: &str) -> String {
    let mut lines = input.split('\n');
    let mode = lines.next().unwrap_or("");
    let raw = lines.next().unwrap_or("");
    let mut op_lines: Vec<&str> = Vec::new();
    let mut saw_op = false;
    for line in lines {
        if line.starts_with("OP\t") {
            saw_op = true;
            op_lines.push(line);
        } else if !saw_op {
            return "ERR\tmultiline\tCommands must be a single line.".to_string();
        }
    }
    let ops = parse_ops(op_lines.into_iter());
    match mode {
        "RESOLVE" => do_resolve(raw, &ops),
        "COMPLETE" => do_complete(raw, &ops),
        _ => "ERR\tunknown_command\tUnknown engine mode.".to_string(),
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn main() {
    let input = std::io::read_to_string(std::io::stdin()).unwrap_or_default();
    let out = exec(&input);
    if !out.is_empty() {
        print!("{}", out);
    }
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use std::cell::RefCell;
    const CAP: usize = 32768;
    thread_local! {
        static BUF: RefCell<[u8; CAP]> = const { RefCell::new([0; CAP]) };
    }
    #[no_mangle]
    pub extern "C" fn capacity() -> usize {
        CAP
    }
    #[no_mangle]
    pub extern "C" fn buffer() -> *mut u8 {
        BUF.with(|b| b.borrow_mut().as_mut_ptr())
    }
    #[no_mangle]
    pub extern "C" fn exec(len: usize) -> usize {
        BUF.with(|b| {
            let mut buf = b.borrow_mut();
            let out = match buf.get(..len).and_then(|s| std::str::from_utf8(s).ok()) {
                Some(input) => super::exec(input),
                None => "ERR\tinvalid_arg\tInput must be valid UTF-8.".to_string(),
            };
            let bytes = out.as_bytes();
            let n = bytes.len().min(CAP);
            buf[..n].copy_from_slice(&bytes[..n]);
            n
        })
    }
}
