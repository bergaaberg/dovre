use crate::fuzzy::suggest_command;
use crate::schema::{validate_value, OpSpec, ParamSpec};

pub(crate) fn do_resolve(raw: &str, ops: &[OpSpec]) -> String {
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
        let suggestion = suggest_command(
            &words,
            ops.iter().filter(|o| !o.mutates).map(|o| o.command.as_str()),
        );
        return match suggestion {
            Some(cmd) => format!(
                "ERR\tunknown_command\tUnknown command. Did you mean `{}`? Try dovre help.",
                cmd
            ),
            None => "ERR\tunknown_command\tUnknown command. Try dovre help.".to_string(),
        };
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
