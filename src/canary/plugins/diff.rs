// Standalone Wasm plugin for Dovre 2.0 (DIFF mode, #725).
#[path = "../wasm_abi.rs"]
mod wasm_abi;
#[path = "diff_marks.rs"]
mod diff_marks;
// Pure Rust unified diff analyzer with word-level inline marks (DIFF mode).
//
// Input (after "DIFF\n"):
//   Line 1: <max_lines>
//   Lines 2+: raw unified diff text
// Output:
//   SUMMARY\t<file_count>\t<total_added>\t<total_removed>\t<truncated:0|1>
//   FILE\t<file_idx>\t<path>\t<added>\t<removed>\t<hunks>\t<binary:0|1>
//   LINE\t<file_idx>\t<kind:hunk|add|del|ctx>\t<old>\t<new>\t<mark_start>\t<mark_end>\t<text>

use diff_marks::{compute_word_marks, RawDiffLine};

struct FileStat {
    path: String,
    added: usize,
    removed: usize,
    hunks: usize,
    binary: bool,
}

fn parse_hunk_start(segment: &str) -> usize {
    let digits = segment
        .split(',')
        .next()
        .unwrap_or("0")
        .trim_start_matches(['-', '+']);
    digits.parse::<usize>().unwrap_or(0)
}

fn parse_hunk_header(line: &str) -> Option<(usize, usize)> {
    let rest = line.strip_prefix("@@ ")?;
    let (range_part, _) = rest.split_once(" @@")?;
    let mut toks = range_part.split_ascii_whitespace();
    let old_s = toks.next()?;
    let new_s = toks.next()?;
    Some((parse_hunk_start(old_s), parse_hunk_start(new_s)))
}

fn clean_diff_path(raw: &str) -> String {
    let s = raw.trim().split('\t').next().unwrap_or("").trim();
    if let Some(stripped) = s.strip_prefix("b/") {
        stripped.to_string()
    } else if let Some(stripped) = s.strip_prefix("a/") {
        stripped.to_string()
    } else {
        s.to_string()
    }
}

fn path_from_git_header(line: &str) -> String {
    if let Some((_, b_part)) = line.rsplit_once(" b/") {
        return b_part.trim().to_string();
    }
    line.split_ascii_whitespace()
        .last()
        .map(clean_diff_path)
        .unwrap_or_else(|| "unknown".to_string())
}

fn ensure_file(files: &mut Vec<FileStat>, fallback_path: &str) -> usize {
    if files.is_empty() {
        files.push(FileStat {
            path: fallback_path.to_string(),
            added: 0,
            removed: 0,
            hunks: 0,
            binary: false,
        });
    }
    files.len() - 1
}

fn push_line(
    out_lines: &mut Vec<RawDiffLine>,
    max_lines: usize,
    truncated: &mut bool,
    file_idx: usize,
    kind: &'static str,
    old_line: Option<usize>,
    new_line: Option<usize>,
    text: &str,
) {
    if out_lines.len() < max_lines {
        out_lines.push(RawDiffLine {
            file_idx,
            kind,
            old_line,
            new_line,
            text: text.to_string(),
            mark: None,
        });
    } else {
        *truncated = true;
    }
}

pub(crate) fn do_diff(rest: &str) -> String {
    let (header, body) = rest.split_once('\n').unwrap_or((rest, ""));
    let max_lines = header.trim().parse::<usize>().unwrap_or(200).clamp(1, 2000);

    let mut files: Vec<FileStat> = Vec::new();
    let mut out_lines: Vec<RawDiffLine> = Vec::new();
    let mut total_added = 0usize;
    let mut total_removed = 0usize;
    let mut truncated = false;
    let mut in_hunk = false;
    let mut old_line = 0usize;
    let mut new_line = 0usize;

    for raw in body.split('\n') {
        let line = raw.strip_suffix('\r').unwrap_or(raw);
        if line.starts_with("diff --git ") {
            in_hunk = false;
            files.push(FileStat {
                path: path_from_git_header(line),
                added: 0,
                removed: 0,
                hunks: 0,
                binary: false,
            });
            continue;
        }
        if line.starts_with("Binary files ") || line == "GIT binary patch" {
            let idx = ensure_file(&mut files, "binary");
            files[idx].binary = true;
            in_hunk = false;
            continue;
        }
        if let Some(rest_old) = line.strip_prefix("--- ") {
            if !in_hunk && files.is_empty() {
                let p = clean_diff_path(rest_old);
                files.push(FileStat {
                    path: if p == "/dev/null" { "new-file".to_string() } else { p },
                    added: 0,
                    removed: 0,
                    hunks: 0,
                    binary: false,
                });
            }
            continue;
        }
        if let Some(rest_new) = line.strip_prefix("+++ ") {
            if !in_hunk {
                let p = clean_diff_path(rest_new);
                if p != "/dev/null" && !p.is_empty() {
                    let idx = ensure_file(&mut files, &p);
                    files[idx].path = p;
                }
            }
            continue;
        }
        if let Some((os, ns)) = parse_hunk_header(line) {
            let idx = ensure_file(&mut files, "patch");
            files[idx].hunks += 1;
            old_line = os;
            new_line = ns;
            in_hunk = true;
            push_line(&mut out_lines, max_lines, &mut truncated, idx, "hunk", None, None, line);
            continue;
        }
        if !in_hunk {
            continue;
        }
        let idx = ensure_file(&mut files, "patch");
        if let Some(text) = line.strip_prefix('+') {
            files[idx].added += 1;
            total_added += 1;
            let nl = new_line;
            new_line += 1;
            push_line(&mut out_lines, max_lines, &mut truncated, idx, "add", None, Some(nl), text);
        } else if let Some(text) = line.strip_prefix('-') {
            files[idx].removed += 1;
            total_removed += 1;
            let ol = old_line;
            old_line += 1;
            push_line(&mut out_lines, max_lines, &mut truncated, idx, "del", Some(ol), None, text);
        } else if let Some(text) = line.strip_prefix(' ') {
            let ol = old_line;
            let nl = new_line;
            old_line += 1;
            new_line += 1;
            push_line(&mut out_lines, max_lines, &mut truncated, idx, "ctx", Some(ol), Some(nl), text);
        }
    }

    compute_word_marks(&mut out_lines);

    let mut out: Vec<String> = Vec::with_capacity(1 + files.len() + out_lines.len());
    out.push(format!(
        "SUMMARY\t{}\t{}\t{}\t{}",
        files.len(),
        total_added,
        total_removed,
        usize::from(truncated)
    ));
    for (i, f) in files.iter().enumerate() {
        out.push(format!(
            "FILE\t{}\t{}\t{}\t{}\t{}\t{}",
            i,
            f.path,
            f.added,
            f.removed,
            f.hunks,
            usize::from(f.binary)
        ));
    }
    for l in out_lines {
        let old_s = l.old_line.map(|n| n.to_string()).unwrap_or_default();
        let new_s = l.new_line.map(|n| n.to_string()).unwrap_or_default();
        let (ms, me) = match l.mark {
            Some((s, e)) => (s.to_string(), e.to_string()),
            None => (String::new(), String::new()),
        };
        out.push(format!(
            "LINE\t{}\t{}\t{}\t{}\t{}\t{}\t{}",
            l.file_idx, l.kind, old_s, new_s, ms, me, l.text
        ));
    }
    out.join("\n")
}


pub(crate) fn exec(input: &str) -> String {
    let (m, rest) = match input.split_once('\n') {
        Some((m, r)) => (m, r),
        None => (input, ""),
    };
    if m != "DIFF" {
        return "ERR\tunknown_command\tUnknown diff engine mode.".to_string();
    }
    do_diff(rest)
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
    fn parses_multifile_binary_tabs_and_word_marks() {
        let raw = concat!(
            "DIFF\n20\n",
            "diff --git a/src/a.ts b/src/a.ts\n",
            "--- a/src/a.ts\n+++ b/src/a.ts\n",
            "@@ -1,2 +1,2 @@\n",
            "-const label = \"🚀 foo_old\";\n",
            "+const label = \"🚀 foo_new\";\n",
            "-totally different\n+xyz\n",
            "diff --git a/assets/logo.png b/assets/logo.png\n",
            "Binary files a/assets/logo.png and b/assets/logo.png differ\n",
        );
        let out = exec(raw);
        let lines: Vec<&str> = out.lines().collect();
        assert_eq!(lines[0], "SUMMARY\t2\t2\t2\t0");
        assert_eq!(lines[2], "FILE\t1\tassets/logo.png\t0\t0\t0\t1");
        assert!(lines.iter().any(|l| l.starts_with("LINE\t0\tdel\t1\t") && l.contains("\t18\t25\t")), "{out}");
        assert!(lines.iter().any(|l| l.starts_with("LINE\t0\tdel\t2\t") && l.contains("\t\t\ttotally different")), "{out}");
    }
}
