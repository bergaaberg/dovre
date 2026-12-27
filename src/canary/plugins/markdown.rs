// Standalone Wasm plugin for Dovre 2.0 (MARKDOWN mode, #725).
#[path = "../wasm_abi.rs"]
mod wasm_abi;

// Pure Rust Markdown block & inline parser (MARKDOWN mode).
//
// Output protocol (newline-separated TSV):
//   BLK\t<idx>\t<h|p|quote|code|list>\t<meta>   (meta: level / lang / ul|ol)
//   CODE\t<idx>\t<raw_line>                     (preserves literal tabs)
//   ITEM\t<idx>\t<item_idx>\t<none|todo|done>
//   SPAN\t<idx>\t<item_idx_or_empty>\t<text|code|strong|em|link>\t<href>\t<text>
//
// FORMAT mode:
//   FORMAT\n<raw_markdown>
//     -> OK\n<formatted_markdown>
//     -> ERR\tempty\t<message>

const MAX_BLOCKS: usize = 400;

fn clean_tsv(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    for ch in s.chars() {
        match ch {
            '\t' | '\r' | '\n' => out.push(' '),
            c => out.push(c),
        }
    }
    out
}

fn sanitize_http_url(raw: &str) -> Option<String> {
    let trimmed = raw.trim_matches(|c: char| c.is_ascii_whitespace());
    if trimmed.is_empty() || trimmed.len() > 2048 {
        return None;
    }
    let lower = trimmed.to_ascii_lowercase();
    if !lower.starts_with("https://") && !lower.starts_with("http://") {
        return None;
    }
    if trimmed
        .bytes()
        .any(|b| b <= 0x20 || b == 0x7f || b == b'"' || b == b'\'' || b == b'<' || b == b'>')
    {
        return None;
    }
    Some(trimmed.to_string())
}

fn push_span(out: &mut Vec<String>, bidx: usize, item: &str, kind: &str, href: &str, text: &str) {
    if text.is_empty() {
        return;
    }
    out.push(format!(
        "SPAN\t{}\t{}\t{}\t{}\t{}",
        bidx,
        item,
        kind,
        clean_tsv(href),
        clean_tsv(text)
    ));
}

fn emit_inline(out: &mut Vec<String>, bidx: usize, item: &str, input: &str) {
    let mut i = 0usize;
    let mut plain_start = 0usize;

    while i < input.len() {
        let rest = &input[i..];
        if rest.starts_with('`') {
            if let Some(end) = rest[1..].find('`') {
                push_span(out, bidx, item, "text", "", &input[plain_start..i]);
                let content = &rest[1..1 + end];
                push_span(out, bidx, item, "code", "", content);
                i += end + 2;
                plain_start = i;
                continue;
            }
        } else if rest.starts_with("**") {
            if let Some(end) = rest[2..].find("**") {
                if end > 0 {
                    push_span(out, bidx, item, "text", "", &input[plain_start..i]);
                    push_span(out, bidx, item, "strong", "", &rest[2..2 + end]);
                    i += end + 4;
                    plain_start = i;
                    continue;
                }
            }
        } else if rest.starts_with('*') && !rest.starts_with("* ") {
            if let Some(end) = rest[1..].find('*') {
                if end > 0 {
                    push_span(out, bidx, item, "text", "", &input[plain_start..i]);
                    push_span(out, bidx, item, "em", "", &rest[1..1 + end]);
                    i += end + 2;
                    plain_start = i;
                    continue;
                }
            }
        } else if rest.starts_with('[') {
            if let Some(close_bracket) = rest[1..].find("](") {
                let label = &rest[1..1 + close_bracket];
                let url_start = 1 + close_bracket + 2;
                let mut depth = 1usize;
                let mut close_paren: Option<usize> = None;
                for (off, ch) in rest[url_start..].char_indices() {
                    if ch == '(' {
                        depth += 1;
                    } else if ch == ')' {
                        depth -= 1;
                        if depth == 0 {
                            close_paren = Some(off);
                            break;
                        }
                    }
                }
                if let Some(cp) = close_paren {
                    let raw_url = &rest[url_start..url_start + cp];
                    push_span(out, bidx, item, "text", "", &input[plain_start..i]);
                    if let Some(url) = sanitize_http_url(raw_url) {
                        push_span(out, bidx, item, "link", &url, label);
                    } else {
                        push_span(out, bidx, item, "text", "", label);
                    }
                    i += url_start + cp + 1;
                    plain_start = i;
                    continue;
                }
            }
        }
        let ch = rest.chars().next().unwrap();
        i += ch.len_utf8();
    }

    push_span(out, bidx, item, "text", "", &input[plain_start..]);
}

fn parse_heading(line: &str) -> Option<(u8, &str)> {
    let trimmed = line.trim_start();
    if let Some(rest) = trimmed.strip_prefix("### ") {
        return Some((3, rest.trim()));
    }
    if let Some(rest) = trimmed.strip_prefix("## ") {
        return Some((2, rest.trim()));
    }
    if let Some(rest) = trimmed.strip_prefix("# ") {
        return Some((1, rest.trim()));
    }
    None
}

fn parse_list_item(line: &str) -> Option<(bool, &'static str, &str)> {
    let trimmed = line.trim_start();
    if let Some(rest) = trimmed.strip_prefix("- ").or_else(|| trimmed.strip_prefix("* ")) {
        if let Some(t) = rest.strip_prefix("[x] ").or_else(|| rest.strip_prefix("[X] ")) {
            return Some((false, "done", t));
        }
        if let Some(t) = rest.strip_prefix("[ ] ") {
            return Some((false, "todo", t));
        }
        return Some((false, "none", rest));
    }
    let digit_end = trimmed.bytes().take_while(|b| b.is_ascii_digit()).count();
    if digit_end > 0 && trimmed[digit_end..].starts_with(". ") {
        return Some((true, "none", &trimmed[digit_end + 2..]));
    }
    None
}

fn parse_quote_line(line: &str) -> Option<&str> {
    let trimmed = line.trim_start();
    if let Some(rest) = trimmed.strip_prefix("> ") {
        Some(rest)
    } else if let Some(rest) = trimmed.strip_prefix('>') {
        Some(rest)
    } else {
        None
    }
}

fn is_fence(line: &str) -> Option<&str> {
    line.trim_start().strip_prefix("```").map(|s| s.trim())
}

pub(crate) fn do_markdown(input: &str) -> String {
    let lines: Vec<&str> = input
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .collect();
    let mut out: Vec<String> = Vec::new();
    let mut bidx = 0usize;
    let mut i = 0usize;

    while i < lines.len() && bidx < MAX_BLOCKS {
        let line = lines[i];
        if line.trim().is_empty() {
            i += 1;
            continue;
        }
        if let Some(lang) = is_fence(line) {
            out.push(format!("BLK\t{}\tcode\t{}", bidx, clean_tsv(lang)));
            i += 1;
            while i < lines.len() && is_fence(lines[i]).is_none() {
                out.push(format!("CODE\t{}\t{}", bidx, lines[i]));
                i += 1;
            }
            if i < lines.len() {
                i += 1;
            }
            bidx += 1;
            continue;
        }
        if let Some((level, text)) = parse_heading(line) {
            out.push(format!("BLK\t{}\th\t{}", bidx, level));
            emit_inline(&mut out, bidx, "", text);
            bidx += 1;
            i += 1;
            continue;
        }
        if parse_quote_line(line).is_some() {
            let mut parts = Vec::new();
            while i < lines.len() {
                if let Some(q) = parse_quote_line(lines[i]) {
                    if !q.trim().is_empty() {
                        parts.push(q.trim());
                    }
                    i += 1;
                } else {
                    break;
                }
            }
            out.push(format!("BLK\t{}\tquote\t", bidx));
            emit_inline(&mut out, bidx, "", &parts.join(" "));
            bidx += 1;
            continue;
        }
        if let Some((ordered, _, _)) = parse_list_item(line) {
            out.push(format!(
                "BLK\t{}\tlist\t{}",
                bidx,
                if ordered { "ol" } else { "ul" }
            ));
            let mut item_idx = 0usize;
            while i < lines.len() {
                if let Some((ord, checked, text)) = parse_list_item(lines[i]) {
                    if ord != ordered {
                        break;
                    }
                    out.push(format!("ITEM\t{}\t{}\t{}", bidx, item_idx, checked));
                    let item_s = item_idx.to_string();
                    emit_inline(&mut out, bidx, &item_s, text);
                    item_idx += 1;
                    i += 1;
                } else {
                    break;
                }
            }
            bidx += 1;
            continue;
        }
        let mut para = Vec::new();
        while i < lines.len() {
            let cur = lines[i];
            if cur.trim().is_empty()
                || is_fence(cur).is_some()
                || parse_heading(cur).is_some()
                || parse_quote_line(cur).is_some()
                || parse_list_item(cur).is_some()
            {
                break;
            }
            para.push(cur.trim());
            i += 1;
        }
        out.push(format!("BLK\t{}\tp\t", bidx));
        emit_inline(&mut out, bidx, "", &para.join(" "));
        bidx += 1;
    }

    out.join("\n")
}


fn format_markdown_heading(line: &str) -> Option<String> {
    let trimmed = line.trim_start();
    let hashes = trimmed.bytes().take_while(|&b| b == b'#').count();
    if !(1..=6).contains(&hashes) {
        return None;
    }
    let after = &trimmed[hashes..];
    if after.is_empty() {
        return None;
    }
    // `#123` and `#tag` are text; only `##` and up without a space is a heading someone mistyped.
    if hashes == 1 && !after.starts_with([' ', '\t']) {
        return None;
    }
    if after.starts_with('#') {
        return None;
    }
    let text = after.trim();
    if text.is_empty() {
        return None;
    }
    Some(format!("{} {text}", &trimmed[..hashes]))
}

/// `* * *` is a line across the page, not a list.
fn is_markdown_rule(line: &str) -> bool {
    let mut marks = line.chars().filter(|c| !c.is_whitespace());
    let Some(first) = marks.next() else { return false };
    matches!(first, '*' | '-' | '_') && {
        let rest: Vec<char> = marks.collect();
        rest.len() >= 2 && rest.iter().all(|&c| c == first)
    }
}

/// Columns of indentation; four or more outside a list is a code block.
fn markdown_indent(line: &str) -> usize {
    let mut width = 0;
    for b in line.bytes() {
        match b {
            b' ' => width += 1,
            b'\t' => width += 4 - width % 4,
            _ => break,
        }
    }
    width
}

fn is_markdown_item(line: &str) -> bool {
    let rest = line.trim_start();
    let digits = rest.bytes().take_while(|b| b.is_ascii_digit()).count();
    let numbered = digits > 0 && (rest[digits..].starts_with(". ") || rest[digits..].starts_with(") "));
    numbered || rest.starts_with("* ") || rest.starts_with("+ ") || rest.starts_with("- ")
}

fn format_markdown_list(line: &str) -> Option<String> {
    if is_markdown_rule(line) {
        return None;
    }
    let indent_len = line.bytes().take_while(|&b| b == b' ' || b == b'\t').count();
    let indent = &line[..indent_len];
    let rest = &line[indent_len..];
    let content = rest
        .strip_prefix("* ")
        .or_else(|| rest.strip_prefix("+ "))
        .or_else(|| rest.strip_prefix("- "))?;
    let norm = if let Some(t) = content.strip_prefix("[X] ") {
        format!("[x] {t}")
    } else if let Some(t) = content.strip_prefix("[] ") {
        format!("[ ] {t}")
    } else {
        content.to_string()
    };
    Some(format!("{indent}- {norm}"))
}

fn strip_trailing_ws_keep_break(line: &str) -> String {
    let trimmed = line.trim_end_matches([' ', '\t']);
    if trimmed.is_empty() {
        return String::new();
    }
    let trailing_spaces = line.bytes().rev().take_while(|&b| b == b' ').count();
    if trailing_spaces >= 2 {
        format!("{trimmed}  ")
    } else {
        trimmed.to_string()
    }
}

fn format_markdown(raw: &str) -> String {
    if raw.trim().is_empty() {
        return "ERR\tempty\tMarkdown input is empty.".to_string();
    }
    let normalized = raw.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = normalized.split('\n').collect();
    let mut out: Vec<String> = Vec::new();
    let mut in_fence: Option<(char, usize)> = None;
    let mut in_list = false;
    let mut in_code = false;
    let mut prev_was_heading = false;
    let mut just_closed_fence = false;

    let ensure_blank = |buf: &mut Vec<String>| {
        if let Some(last) = buf.last() {
            if !last.is_empty() {
                buf.push(String::new());
            }
        }
    };

    for line in lines {
        if let Some((ch, open)) = in_fence {
            out.push(line.to_string());
            let trimmed = line.trim_start();
            let count = trimmed.bytes().take_while(|&b| b == ch as u8).count();
            if count >= open && trimmed[count..].trim().is_empty() {
                in_fence = None;
                prev_was_heading = false;
                just_closed_fence = true;
            }
            continue;
        }

        // An indented code block is copied as written.
        if !line.trim().is_empty() {
            let deep = markdown_indent(line) >= 4;
            let after_blank = out.last().map_or(true, |l| l.is_empty());
            in_code = deep && !in_list && (in_code || after_blank);
            if in_code {
                out.push(line.to_string());
                prev_was_heading = false;
                just_closed_fence = false;
                continue;
            }
            if is_markdown_item(line) && !is_markdown_rule(line) {
                in_list = true;
            } else if markdown_indent(line) == 0 {
                in_list = false;
            }
        }

        let trimmed_start = line.trim_start();
        let ticks = trimmed_start.bytes().take_while(|&b| b == b'`').count();
        let tildes = trimmed_start.bytes().take_while(|&b| b == b'~').count();
        if let Some(fence_ch) = if ticks >= 3 && !trimmed_start[ticks..].contains('`') {
            Some(('`', ticks))
        } else if tildes >= 3 {
            Some(('~', tildes))
        } else {
            None
        } {
            ensure_blank(&mut out);
            out.push(strip_trailing_ws_keep_break(line));
            in_fence = Some(fence_ch);
            prev_was_heading = false;
            just_closed_fence = false;
            continue;
        }

        let cleaned = strip_trailing_ws_keep_break(line);
        if cleaned.is_empty() {
            if in_code {
                out.push(line.to_string());
                continue;
            }
            if out.last().is_some_and(|l| !l.is_empty()) {
                out.push(String::new());
            }
            prev_was_heading = false;
            just_closed_fence = false;
            continue;
        }

        // Blank line after closing fence or heading when adjacent to non-blank content.
        if (just_closed_fence || prev_was_heading) && out.last().is_some_and(|l| !l.is_empty()) {
            out.push(String::new());
        }
        just_closed_fence = false;

        if let Some(h) = format_markdown_heading(&cleaned) {
            ensure_blank(&mut out);
            out.push(h);
            prev_was_heading = true;
            continue;
        }

        prev_was_heading = false;
        if let Some(li) = format_markdown_list(&cleaned) {
            out.push(li);
        } else {
            out.push(cleaned);
        }
    }

    while out.first().is_some_and(|l| l.is_empty()) {
        out.remove(0);
    }
    while out.last().is_some_and(|l| l.is_empty()) {
        out.pop();
    }
    format!("OK\n{}", out.join("\n"))
}

pub(crate) fn exec(input: &str) -> String {
    let (m, rest) = match input.split_once('\n') {
        Some((m, r)) => (m, r),
        None => (input, ""),
    };
    if m == "FORMAT" {
        return format_markdown(rest);
    }
    if m != "MARKDOWN" {
        return "ERR\tunknown_command\tUnknown markdown engine mode.".to_string();
    }
    do_markdown(rest)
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
    fn parses_blocks_tabs_checklists_and_filters_unsafe_urls() {
        let raw = concat!(
            "MARKDOWN\n",
            "## Release notes\n\n",
            "> Quoted **bold** and *italic* note\n\n",
            "- [x] Ship `wasm` core\n",
            "- [ ] Check [docs](https://example.com/docs) and [xss](javascript:alert(1)) and [data](data:text/html,hi)\n\n",
            "```ts\n",
            "\tconst ok = true;\n",
            "```\n",
            "Final paragraph with <script>alert(1)</script>."
        );
        let out = exec(raw);
        let lines: Vec<&str> = out.lines().collect();
        assert!(lines.contains(&"BLK\t0\th\t2"), "{out}");
        assert!(lines.contains(&"BLK\t1\tquote\t"), "{out}");
        assert!(lines.iter().any(|l| *l == "SPAN\t1\t\tstrong\t\tbold"), "{out}");
        assert!(lines.iter().any(|l| *l == "SPAN\t1\t\tem\t\titalic"), "{out}");
        assert!(lines.contains(&"BLK\t2\tlist\tul"), "{out}");
        assert!(lines.contains(&"ITEM\t2\t0\tdone"), "{out}");
        assert!(lines.contains(&"ITEM\t2\t1\ttodo"), "{out}");
        assert!(lines.contains(&"SPAN\t2\t0\tcode\t\twasm"), "{out}");
        assert!(lines.contains(&"SPAN\t2\t1\tlink\thttps://example.com/docs\tdocs"), "{out}");
        assert!(!out.contains("javascript:"), "{out}");
        assert!(!out.contains("data:text/html"), "{out}");
        assert!(lines.contains(&"SPAN\t2\t1\ttext\t\txss"), "{out}");
        assert!(lines.contains(&"BLK\t3\tcode\tts"), "{out}");
        assert!(lines.contains(&"CODE\t3\t\tconst ok = true;"), "{out}");
        assert!(lines.contains(&"BLK\t4\tp\t"), "{out}");
    }

    #[test]
    fn formats_markdown_preserving_code_blocks_and_normalizing_structure() {
        let raw = concat!(
            "FORMAT\n",
            "\n\n",
            "##Title   \n",
            "Intro line   \n\n\n",
            "* item one\n",
            "  + nested\n",
            "* [X] done\n",
            "+ [] todo\n",
            "```rs\n",
            "  fn a() {}   \n\n",
            "  fn b() {}\n",
            "```\n",
            "After\n\n"
        );
        assert_eq!(
            exec(raw),
            concat!(
                "OK\n",
                "## Title\n",
                "\n",
                "Intro line  \n",
                "\n",
                "- item one\n",
                "  - nested\n",
                "- [x] done\n",
                "- [ ] todo\n",
                "\n",
                "```rs\n",
                "  fn a() {}   \n\n",
                "  fn b() {}\n",
                "```\n",
                "\n",
                "After"
            )
        );
        assert!(exec("FORMAT\n   \n").starts_with("ERR\tempty\t"));
    }
}
