// Standalone Wasm plugin for Dovre 2.0 (LOGS mode, #725).
#[path = "../wasm_abi.rs"]
mod wasm_abi;

// Pure Rust log & terminal output analyzer (LOGS mode).
//
// Input (after "LOGS\n"):
//   Line 1: <max_entries>
//   Lines 2+: raw log lines
// Output:
//   SUMMARY\t<total_lines>\t<errors>\t<warns>\t<infos>\t<unique_errors>
//   TOP\t<count>\t<first_line>\t<signature>
//   ENTRY\t<line_num>\t<level:error|warn|info|debug>\t<frames>\t<location>\t<text>

use std::collections::HashMap;

struct LogEntry {
    line_num: usize,
    level: &'static str,
    frames: usize,
    location: String,
    text: String,
}

fn is_stack_frame(raw: &str, after_error: bool) -> bool {
    let trimmed = raw.trim_start();
    if trimmed.is_empty() {
        return false;
    }
    if trimmed.starts_with("at ")
        || trimmed.starts_with("File \"")
        || trimmed.starts_with("Caused by:")
    {
        return true;
    }
    after_error && (raw.starts_with("  ") || raw.starts_with('\t'))
}

fn contains_http_5xx(lower: &str) -> bool {
    for needle in ["http 5", "status 5", "status=5", "status:5", "status: 5"] {
        if let Some(pos) = lower.find(needle) {
            let after = &lower.as_bytes()[pos + needle.len()..];
            if after.len() >= 2 && after[0].is_ascii_digit() && after[1].is_ascii_digit() {
                return true;
            }
        }
    }
    false
}

fn classify_level(raw: &str, lower: &str) -> &'static str {
    if lower.contains("error")
        || lower.contains("fatal")
        || lower.contains("panic")
        || lower.contains("exception")
        || lower.contains("traceback")
        || lower.contains("assertionerror")
        || lower.contains("err_")
        || lower.contains("fail:")
        || lower.contains("failed")
        || raw.contains('✖')
        || contains_http_5xx(lower)
    {
        return "error";
    }
    if lower.contains("warn")
        || lower.contains("deprecated")
        || lower.contains("timeout")
        || lower.contains("retry")
        || lower.contains("429")
        || lower.contains("stale")
    {
        return "warn";
    }
    let trimmed = lower.trim_start();
    if trimmed.starts_with("debug") || trimmed.starts_with("trace") {
        return "debug";
    }
    "info"
}

fn extract_location(line: &str) -> String {
    const EXTS: &[&str] = &[".ts:", ".tsx:", ".js:", ".mjs:", ".jsx:", ".rs:", ".go:", ".py:"];
    for tok in line.split(|c: char| c.is_whitespace() || matches!(c, '(' | ')' | '[' | ']' | '"' | '\'' | ',')) {
        if tok.is_empty() {
            continue;
        }
        for ext in EXTS {
            if let Some(idx) = tok.find(ext) {
                let after = &tok[idx + ext.len()..];
                let digits = after.bytes().take_while(|b| b.is_ascii_digit()).count();
                if digits > 0 {
                    let end = idx + ext.len() + digits;
                    return tok[..end].to_string();
                }
            }
        }
    }
    String::new()
}

fn normalize_signature(line: &str) -> String {
    let mut out = String::with_capacity(line.len().min(120));
    let mut prev_hash = false;
    let mut prev_space = true;
    for tok in line.split_ascii_whitespace() {
        if out.len() >= 120 {
            break;
        }
        let is_hex_or_num = tok.len() >= 6
            && tok
                .bytes()
                .all(|b| b.is_ascii_hexdigit() || b == b'-' || b == b':' || b == b'T' || b == b'Z' || b == b'.');
        let is_pure_num = !tok.is_empty() && tok.bytes().all(|b| b.is_ascii_digit());
        if is_hex_or_num || is_pure_num {
            if !prev_hash {
                if !prev_space {
                    out.push(' ');
                }
                out.push('#');
                prev_hash = true;
                prev_space = false;
            }
            continue;
        }
        if !prev_space {
            out.push(' ');
        }
        prev_hash = false;
        prev_space = false;
        for ch in tok.chars() {
            if ch == '\t' || ch == '\r' || ch == '\n' {
                continue;
            }
            if ch.is_ascii_digit() {
                if !out.ends_with('#') {
                    out.push('#');
                }
            } else {
                out.push(ch);
            }
            if out.len() >= 120 {
                break;
            }
        }
    }
    out.trim().to_string()
}

pub(crate) fn do_logs(rest: &str) -> String {
    let (header, body) = rest.split_once('\n').unwrap_or((rest, ""));
    let max_entries = header.trim().parse::<usize>().unwrap_or(200).clamp(1, 500);

    let mut total_lines = 0usize;
    let mut errors = 0usize;
    let mut warns = 0usize;
    let mut infos = 0usize;
    let mut entries: Vec<LogEntry> = Vec::new();
    let mut last_error_idx: Option<usize> = None;
    let mut in_error_trace = false;
    let mut clusters: HashMap<String, (usize, usize)> = HashMap::new();

    for raw_line in body.split('\n') {
        let line = raw_line.strip_suffix('\r').unwrap_or(raw_line);
        if line.trim().is_empty() {
            in_error_trace = false;
            continue;
        }
        total_lines += 1;
        let line_num = total_lines;

        if is_stack_frame(line, in_error_trace) {
            if let Some(ei) = last_error_idx {
                entries[ei].frames += 1;
            }
            if entries.len() < max_entries {
                entries.push(LogEntry {
                    line_num,
                    level: "debug",
                    frames: 0,
                    location: extract_location(line),
                    text: line.to_string(),
                });
            }
            continue;
        }

        let lower = line.to_lowercase();
        let level = classify_level(line, &lower);
        match level {
            "error" => {
                errors += 1;
                in_error_trace = true;
                let sig = normalize_signature(line);
                let ent = clusters.entry(sig).or_insert((0, line_num));
                ent.0 += 1;
            }
            "warn" => {
                warns += 1;
                in_error_trace = false;
            }
            "info" => {
                infos += 1;
                in_error_trace = false;
            }
            _ => {
                in_error_trace = false;
            }
        }

        if entries.len() < max_entries {
            if level == "error" {
                last_error_idx = Some(entries.len());
            } else {
                last_error_idx = None;
            }
            entries.push(LogEntry {
                line_num,
                level,
                frames: 0,
                location: extract_location(line),
                text: line.to_string(),
            });
        } else if level == "error" {
            last_error_idx = None;
        }
    }

    let unique_errors = clusters.len();
    let mut top: Vec<(String, usize, usize)> = clusters
        .into_iter()
        .map(|(sig, (count, first_line))| (sig, count, first_line))
        .collect();
    top.sort_by(|a, b| b.1.cmp(&a.1).then_with(|| a.2.cmp(&b.2)));
    top.truncate(10);

    let mut out = Vec::with_capacity(1 + top.len() + entries.len());
    out.push(format!(
        "SUMMARY\t{}\t{}\t{}\t{}\t{}",
        total_lines, errors, warns, infos, unique_errors
    ));
    for (sig, count, first_line) in top {
        out.push(format!("TOP\t{}\t{}\t{}", count, first_line, sig));
    }
    for e in entries {
        out.push(format!(
            "ENTRY\t{}\t{}\t{}\t{}\t{}",
            e.line_num, e.level, e.frames, e.location, e.text
        ));
    }
    out.join("\n")
}


pub(crate) fn exec(input: &str) -> String {
    let (m, rest) = match input.split_once('\n') {
        Some((m, r)) => (m, r),
        None => (input, ""),
    };
    if m != "LOGS" {
        return "ERR\tunknown_command\tUnknown logs engine mode.".to_string();
    }
    do_logs(rest)
}

wasm_abi::export_wasm_plugin!(exec);

#[cfg(not(target_arch = "wasm32"))]
fn main() {
    let input = std::io::read_to_string(std::io::stdin()).unwrap_or_default();
    let out = exec(&input);
    if !out.is_empty() {
        print!("{}", out);
    }
}

#[cfg(test)]
mod tests {
    use super::exec;
    #[test]
    fn classifies_folds_stacks_and_clusters_errors() {
        let raw = concat!(
            "LOGS\n20\n",
            "INFO server started on port 4849\n",
            "WARN cache stale for key foo\n",
            "ERROR request 12345 failed at src/api.ts:42\n",
            "    at handleRequest (src/server.ts:91)\n",
            "    at dispatch (src/router.ts:12)\n",
            "ERROR request 99999 failed at src/api.ts:42\n",
            "INFO ok\twith\ttabs\n",
        );
        let out = exec(raw);
        let lines: Vec<&str> = out.lines().collect();
        assert_eq!(lines[0], "SUMMARY\t7\t2\t1\t2\t1", "{out}");
        assert!(lines[1].starts_with("TOP\t2\t3\tERROR request # failed at src/api.ts:#"), "{out}");
        assert!(lines.iter().any(|l| l.starts_with("ENTRY\t3\terror\t2\tsrc/api.ts:42\t")), "{out}");
        assert!(lines.iter().any(|l| l.ends_with("\tINFO ok\twith\ttabs")), "{out}");
    }
}
