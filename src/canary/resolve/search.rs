// Cross-pack ranked fuzzy search engine (SEARCH mode).
//
// Input (after "SEARCH\n"):
//   Line 1: <limit>\t<query>
//   Lines 2+: DOC\t<idx>\t<pack>\t<layout>\t<command>\t<title>\t<summary>\t<body_joined_by_\x1f>
// Output:
//   HIT\t<idx>\t<score>\t<snippet>

use crate::fuzzy::term_match_score;

fn sanitize_snippet(s: &str, max_chars: usize) -> String {
    let mut out = String::with_capacity(s.len().min(max_chars));
    let mut count = 0usize;
    let mut last_space = true;
    for ch in s.chars() {
        if count >= max_chars {
            break;
        }
        let mapped = match ch {
            '\t' | '\r' | '\n' | '\x1f' => ' ',
            c => c,
        };
        if mapped == ' ' {
            if !last_space {
                out.push(' ');
                count += 1;
                last_space = true;
            }
        } else {
            out.push(mapped);
            count += 1;
            last_space = false;
        }
    }
    out.trim_end().to_string()
}

pub(crate) fn do_search(rest: &str) -> String {
    let mut lines = rest.split('\n');
    let header = lines.next().unwrap_or("");
    let (limit_s, raw_query) = header.split_once('\t').unwrap_or(("20", ""));
    let limit = limit_s.trim().parse::<usize>().unwrap_or(20).clamp(1, 50);

    let query_lower = raw_query.to_lowercase();
    let terms: Vec<&str> = query_lower
        .split_whitespace()
        .filter(|s| !s.is_empty())
        .take(8)
        .collect();
    if terms.is_empty() {
        return String::new();
    }
    let phrase = terms.join(" ");
    let is_multi_term = terms.len() > 1;

    let mut hits: Vec<(u32, String, usize, String)> = Vec::new();
    for line in lines {
        if !line.starts_with("DOC\t") {
            continue;
        }
        let mut parts = line.splitn(8, '\t');
        let _tag = parts.next();
        let Some(idx_s) = parts.next() else { continue };
        let Ok(idx) = idx_s.parse::<usize>() else { continue };
        let _pack = parts.next().unwrap_or("");
        let layout = parts.next().unwrap_or("");
        let command = parts.next().unwrap_or("");
        let title = parts.next().unwrap_or("");
        let summary = parts.next().unwrap_or("");
        let body = parts.next().unwrap_or("");

        let title_lower = title.to_lowercase();
        let cmd_lower = command.to_lowercase();
        let summary_lower = summary.to_lowercase();
        let body_lower = body.to_lowercase();

        let mut score = 0u32;
        let mut all_matched = true;
        for term in &terms {
            let t_score = term_match_score(term, &title_lower);
            let c_score = term_match_score(term, &cmd_lower);
            let s_score = term_match_score(term, &summary_lower);
            let b_score = if t_score == 0 && c_score == 0 && s_score == 0 {
                term_match_score(term, &body_lower)
            } else if body_lower.contains(*term) {
                55
            } else {
                0
            };
            let best_field = t_score.max(c_score).max(s_score).max(b_score);
            if best_field == 0 {
                all_matched = false;
                break;
            }
            score += t_score * 10 + c_score * 6 + s_score * 4 + b_score * 2;
        }
        if !all_matched {
            continue;
        }

        if is_multi_term {
            if title_lower.contains(&phrase) {
                score += 150;
            }
            if summary_lower.contains(&phrase) {
                score += 60;
            }
        }
        if layout == "detail" {
            score += 20;
        }

        let mut best_line = summary;
        let mut best_count = 0usize;
        for candidate in std::iter::once(summary).chain(body.split('\x1f')) {
            if candidate.trim().is_empty() {
                continue;
            }
            let cand_lower = candidate.to_lowercase();
            let count = terms
                .iter()
                .filter(|term| term_match_score(term, &cand_lower) > 0)
                .count();
            if count > best_count {
                best_count = count;
                best_line = candidate;
                if best_count == terms.len() {
                    break;
                }
            }
        }

        hits.push((score, command.to_string(), idx, sanitize_snippet(best_line, 180)));
    }

    hits.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));
    hits.truncate(limit);

    hits.into_iter()
        .map(|(score, _cmd, idx, snippet)| format!("HIT\t{}\t{}\t{}", idx, score, snippet))
        .collect::<Vec<_>>()
        .join("\n")
}
