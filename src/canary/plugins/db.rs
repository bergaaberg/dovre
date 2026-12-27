// Standalone Wasm plugin for Dovre 2.0 (GUARD / HIGHLIGHT / PLAN modes, #729).
#[path = "../wasm_abi.rs"]
mod wasm_abi;

// Pure std Rust SQLite/D1 guard, syntax highlighter, and EXPLAIN QUERY PLAN analyzer.
//
// Modes (dispatched on first line):
//   GUARD\n<max_rows>\n<raw_sql>
//     -> OK\t<select|explain|pragma>\n<safe_sql>
//     -> ERR\t<code>\t<message>
//   HIGHLIGHT\n<raw_sql>
//     -> NL | TOK\t<kw|ident|str|num|op|comment|ws>\t<text>
//   PLAN\nSTEP\t<id>\t<parent>\t<detail>...
//     -> SUMMARY\t<steps>\t<scans>\t<indexes>\t<temps>
//        NODE\t<depth>\t<tone>\t<kind>\t<detail>

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum TokKind {
    Word,
    QuotedIdent,
    Str,
    Num,
    Semi,
    LParen,
    RParen,
    Eq,
    Dot,
    Comma,
    Op,
    Comment,
    LineComment,
    Ws,
    Nl,
}

#[derive(Clone, Debug)]
struct Tok<'a> {
    kind: TokKind,
    text: &'a str,
    start: usize,
    end: usize,
}

const FORBIDDEN_KEYWORDS: &[&str] = &[
    "INSERT",
    "UPDATE",
    "DELETE",
    "DROP",
    "ALTER",
    "CREATE",
    "REPLACE",
    "ATTACH",
    "DETACH",
    "VACUUM",
    "REINDEX",
    "BEGIN",
    "COMMIT",
    "ROLLBACK",
    "SAVEPOINT",
    "RELEASE",
    "TRIGGER",
    "LOAD_EXTENSION",
    "ANALYZE",
    "UPSERT",
];

const READONLY_PRAGMAS: &[&str] = &[
    "TABLE_INFO",
    "TABLE_XINFO",
    "INDEX_LIST",
    "INDEX_INFO",
    "INDEX_XINFO",
    "FOREIGN_KEY_LIST",
    "TABLE_LIST",
    "DATABASE_LIST",
    "COMPILE_OPTIONS",
    "PAGE_COUNT",
    "PAGE_SIZE",
];

const HIGHLIGHT_KEYWORDS: &[&str] = &[
    "SELECT", "FROM", "WHERE", "JOIN", "LEFT", "RIGHT", "INNER", "OUTER", "CROSS", "ON", "AS",
    "AND", "OR", "NOT", "IN", "IS", "NULL", "TRUE", "FALSE", "GROUP", "BY", "ORDER", "ASC",
    "DESC", "LIMIT", "OFFSET", "HAVING", "DISTINCT", "UNION", "ALL", "EXCEPT", "INTERSECT",
    "WITH", "RECURSIVE", "CASE", "WHEN", "THEN", "ELSE", "END", "EXISTS", "BETWEEN", "LIKE",
    "GLOB", "CAST", "EXPLAIN", "QUERY", "PLAN", "PRAGMA", "CREATE", "TABLE", "INDEX", "VIEW",
    "PRIMARY", "KEY", "FOREIGN", "REFERENCES", "UNIQUE", "CHECK", "DEFAULT", "AUTOINCREMENT",
    "INTEGER", "TEXT", "REAL", "BLOB", "NUMERIC", "COUNT", "SUM", "AVG", "MIN", "MAX",
    "COALESCE", "IFNULL", "VALUES", "INTO", "SET", "INSERT", "UPDATE", "DELETE", "DROP", "ALTER",
];

fn is_ident_start(b: u8) -> bool {
    b.is_ascii_alphabetic() || b == b'_'
}

fn is_ident_cont(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'$'
}

fn lex_sql(sql: &str, strict: bool) -> Result<Vec<Tok<'_>>, (&'static str, &'static str)> {
    let bytes = sql.as_bytes();
    let len = bytes.len();
    let mut i = 0;
    let mut out = Vec::new();

    while i < len {
        let b = bytes[i];
        let start = i;

        if b == b'\n' {
            i += 1;
            out.push(Tok { kind: TokKind::Nl, text: &sql[start..i], start, end: i });
            continue;
        }
        if b == b'\r' {
            i += 1;
            if i < len && bytes[i] == b'\n' {
                i += 1;
            }
            out.push(Tok { kind: TokKind::Nl, text: &sql[start..i], start, end: i });
            continue;
        }
        if b == b' ' || b == b'\t' || b == 0x0b || b == 0x0c {
            while i < len && matches!(bytes[i], b' ' | b'\t' | 0x0b | 0x0c) {
                i += 1;
            }
            out.push(Tok { kind: TokKind::Ws, text: &sql[start..i], start, end: i });
            continue;
        }
        if b == b'-' && i + 1 < len && bytes[i + 1] == b'-' {
            i += 2;
            while i < len && bytes[i] != b'\n' && bytes[i] != b'\r' {
                i += 1;
            }
            out.push(Tok { kind: TokKind::LineComment, text: &sql[start..i], start, end: i });
            continue;
        }
        if b == b'/' && i + 1 < len && bytes[i + 1] == b'*' {
            i += 2;
            let mut closed = false;
            while i + 1 < len {
                if bytes[i] == b'*' && bytes[i + 1] == b'/' {
                    i += 2;
                    closed = true;
                    break;
                }
                i += 1;
            }
            if !closed {
                if strict {
                    return Err(("unclosed_comment", "Unclosed block comment."));
                }
                i = len;
            }
            out.push(Tok { kind: TokKind::Comment, text: &sql[start..i], start, end: i });
            continue;
        }
        if b == b'\'' {
            i += 1;
            let mut closed = false;
            while i < len {
                if bytes[i] == b'\'' {
                    i += 1;
                    if i < len && bytes[i] == b'\'' {
                        i += 1;
                    } else {
                        closed = true;
                        break;
                    }
                } else {
                    i += 1;
                }
            }
            if !closed && strict {
                return Err(("unclosed_string", "Unclosed string literal."));
            }
            out.push(Tok { kind: TokKind::Str, text: &sql[start..i], start, end: i });
            continue;
        }
        if b == b'"' || b == b'`' {
            let quote = b;
            i += 1;
            let mut closed = false;
            while i < len {
                if bytes[i] == quote {
                    i += 1;
                    if i < len && bytes[i] == quote {
                        i += 1;
                    } else {
                        closed = true;
                        break;
                    }
                } else {
                    i += 1;
                }
            }
            if !closed && strict {
                return Err(("unclosed_ident", "Unclosed quoted identifier."));
            }
            out.push(Tok { kind: TokKind::QuotedIdent, text: &sql[start..i], start, end: i });
            continue;
        }
        if b == b'[' {
            i += 1;
            let mut closed = false;
            while i < len {
                if bytes[i] == b']' {
                    i += 1;
                    closed = true;
                    break;
                }
                i += 1;
            }
            if !closed && strict {
                return Err(("unclosed_ident", "Unclosed quoted identifier."));
            }
            out.push(Tok { kind: TokKind::QuotedIdent, text: &sql[start..i], start, end: i });
            continue;
        }
        if b.is_ascii_digit() {
            i += 1;
            while i < len && (bytes[i].is_ascii_digit() || bytes[i] == b'.') {
                i += 1;
            }
            if i < len && (bytes[i] == b'e' || bytes[i] == b'E') {
                i += 1;
                if i < len && (bytes[i] == b'+' || bytes[i] == b'-') {
                    i += 1;
                }
                while i < len && bytes[i].is_ascii_digit() {
                    i += 1;
                }
            }
            out.push(Tok { kind: TokKind::Num, text: &sql[start..i], start, end: i });
            continue;
        }
        if is_ident_start(b) {
            i += 1;
            while i < len && is_ident_cont(bytes[i]) {
                i += 1;
            }
            out.push(Tok { kind: TokKind::Word, text: &sql[start..i], start, end: i });
            continue;
        }
        // Single-char and simple 2-char operators/punctuation (UTF-8 safe).
        let (kind, adv) = match b {
            b';' => (TokKind::Semi, 1),
            b'(' => (TokKind::LParen, 1),
            b')' => (TokKind::RParen, 1),
            b'.' => (TokKind::Dot, 1),
            b',' => (TokKind::Comma, 1),
            b'=' => {
                if i + 1 < len && bytes[i + 1] == b'=' {
                    (TokKind::Eq, 2)
                } else {
                    (TokKind::Eq, 1)
                }
            }
            b'<' | b'>' | b'!' => {
                if i + 1 < len && matches!(bytes[i + 1], b'=' | b'>') {
                    (TokKind::Op, 2)
                } else {
                    (TokKind::Op, 1)
                }
            }
            b'|' => {
                if i + 1 < len && bytes[i + 1] == b'|' {
                    (TokKind::Op, 2)
                } else {
                    (TokKind::Op, 1)
                }
            }
            _ => {
                let ch_len = sql[i..].chars().next().map_or(1, |c| c.len_utf8());
                let k = if b.is_ascii() { TokKind::Op } else { TokKind::Word };
                (k, ch_len)
            }
        };
        i += adv;
        out.push(Tok { kind, text: &sql[start..i], start, end: i });
    }
    Ok(out)
}

fn eq_upper(text: &str, upper: &str) -> bool {
    text.eq_ignore_ascii_case(upper)
}

fn is_keyword_in(text: &str, list: &[&str]) -> bool {
    list.iter().any(|kw| text.eq_ignore_ascii_case(kw))
}

fn guard_sql(rest: &str) -> String {
    let (limit_line, raw_sql) = match rest.split_once('\n') {
        Some((l, s)) => (l, s),
        None => return "ERR\tinvalid_arg\tMissing SQL payload.".to_string(),
    };
    let max_rows = limit_line
        .trim()
        .parse::<usize>()
        .unwrap_or(100)
        .clamp(1, 500);

    let tokens = match lex_sql(raw_sql, true) {
        Ok(t) => t,
        Err((code, msg)) => return format!("ERR\t{code}\t{msg}"),
    };

    let sig: Vec<&Tok<'_>> = tokens
        .iter()
        .filter(|t| !matches!(t.kind, TokKind::Ws | TokKind::Nl | TokKind::Comment | TokKind::LineComment))
        .collect();

    if sig.is_empty() {
        return "ERR\tempty\tSQL query is empty.".to_string();
    }

    // Single statement only (allow one optional trailing semicolon).
    let mut stmt_end = sig.len();
    for (idx, tok) in sig.iter().enumerate() {
        if tok.kind == TokKind::Semi {
            if idx + 1 < sig.len() {
                return "ERR\tmulti_statement\tMultiple SQL statements are not allowed.".to_string();
            }
            stmt_end = idx;
        }
    }
    let stmt = &sig[..stmt_end];
    if stmt.is_empty() {
        return "ERR\tempty\tSQL query is empty.".to_string();
    }

    // Reject forbidden write/DDL/transaction/extension keywords anywhere outside strings/comments.
    for tok in stmt {
        if tok.kind == TokKind::Word && is_keyword_in(tok.text, FORBIDDEN_KEYWORDS) {
            return format!(
                "ERR\tforbidden_keyword\tRead-only guard rejected keyword: {}",
                tok.text.to_ascii_uppercase()
            );
        }
    }

    if stmt[0].kind != TokKind::Word {
        return "ERR\tread_only\tOnly SELECT, WITH, EXPLAIN, and read-only PRAGMA queries are allowed.".to_string();
    }

    let kind = if eq_upper(stmt[0].text, "SELECT") || eq_upper(stmt[0].text, "WITH") {
        "select"
    } else if eq_upper(stmt[0].text, "EXPLAIN") {
        let mut idx = 1;
        if idx + 1 < stmt.len()
            && stmt[idx].kind == TokKind::Word
            && stmt[idx + 1].kind == TokKind::Word
            && eq_upper(stmt[idx].text, "QUERY")
            && eq_upper(stmt[idx + 1].text, "PLAN")
        {
            idx += 2;
        }
        let ok = stmt.get(idx).is_some_and(|t| {
            t.kind == TokKind::Word && (eq_upper(t.text, "SELECT") || eq_upper(t.text, "WITH"))
        });
        if !ok {
            return "ERR\tread_only\tEXPLAIN only permits SELECT or WITH queries.".to_string();
        }
        "explain"
    } else if eq_upper(stmt[0].text, "PRAGMA") {
        if stmt.iter().any(|t| t.kind == TokKind::Eq) {
            return "ERR\tunsafe_pragma\tPRAGMA assignments are not allowed.".to_string();
        }
        let mut idx = 1;
        if idx + 2 < stmt.len() && stmt[idx + 1].kind == TokKind::Dot {
            idx += 2;
        }
        let allowed = stmt
            .get(idx)
            .is_some_and(|t| t.kind == TokKind::Word && is_keyword_in(t.text, READONLY_PRAGMAS));
        if !allowed {
            return "ERR\tunsafe_pragma\tPRAGMA is not on the read-only allowlist.".to_string();
        }
        "pragma"
    } else {
        return "ERR\tread_only\tOnly SELECT, WITH, EXPLAIN, and read-only PRAGMA queries are allowed.".to_string();
    };

    // Strip trailing semicolon and surrounding whitespace for safe_sql.
    let safe_base = {
        let cut = if stmt_end < sig.len() {
            sig[stmt_end].start
        } else {
            raw_sql.len()
        };
        raw_sql[..cut].trim()
    };

    if kind == "select" {
        let mut depth: isize = 0;
        let mut limit_idx: Option<usize> = None;
        for (idx, tok) in stmt.iter().enumerate() {
            match tok.kind {
                TokKind::LParen => depth += 1,
                TokKind::RParen => depth = (depth - 1).max(0),
                TokKind::Word if depth == 0 && eq_upper(tok.text, "LIMIT") => {
                    limit_idx = Some(idx);
                }
                _ => {}
            }
        }
        if let Some(li) = limit_idx {
            let val_tok = match stmt.get(li + 1) {
                Some(t) => t,
                None => {
                    return format!(
                        "ERR\tlimit_exceeded\tLIMIT must be an integer between 1 and {max_rows}."
                    );
                }
            };
            if val_tok.kind != TokKind::Num
                || val_tok.text.is_empty()
                || !val_tok.text.bytes().all(|b| b.is_ascii_digit())
            {
                return format!(
                    "ERR\tlimit_exceeded\tLIMIT must be an integer between 1 and {max_rows}."
                );
            }
            let n = match val_tok.text.parse::<usize>() {
                Ok(v) => v,
                Err(_) => {
                    return format!("ERR\tlimit_exceeded\tLIMIT must be between 1 and {max_rows}.");
                }
            };
            if n == 0 || n > max_rows {
                return format!("ERR\tlimit_exceeded\tLIMIT must be between 1 and {max_rows}.");
            }
            if let Some(after) = stmt.get(li + 2) {
                if !(after.kind == TokKind::Word && eq_upper(after.text, "OFFSET")) {
                    return format!(
                        "ERR\tlimit_exceeded\tLIMIT must be a plain integer between 1 and {max_rows}."
                    );
                }
            }
            return format!("OK\t{kind}\n{safe_base}");
        }
        // Check if safe_base ends inside a line comment without newline.
        let ends_in_line_comment = tokens
            .iter()
            .rev()
            .find(|t| t.end <= safe_base.len() && t.kind != TokKind::Ws)
            .is_some_and(|t| t.kind == TokKind::LineComment);
        let sep = if ends_in_line_comment { "\n" } else { " " };
        return format!("OK\t{kind}\n{safe_base}{sep}LIMIT {max_rows}");
    }

    format!("OK\t{kind}\n{safe_base}")
}

fn highlight_sql(raw_sql: &str) -> String {
    let tokens = match lex_sql(raw_sql, false) {
        Ok(t) => t,
        Err(_) => return String::new(),
    };
    let mut lines = Vec::new();
    for tok in tokens {
        match tok.kind {
            TokKind::Nl => lines.push("NL".to_string()),
            TokKind::Comment | TokKind::LineComment => {
                // Multi-line block comments split on newlines so line numbers stay accurate.
                let normalized = tok.text.replace("\r\n", "\n").replace('\r', "\n");
                for (idx, part) in normalized.split('\n').enumerate() {
                    if idx > 0 {
                        lines.push("NL".to_string());
                    }
                    if !part.is_empty() {
                        lines.push(format!("TOK\tcomment\t{part}"));
                    }
                }
            }
            TokKind::Str => {
                let normalized = tok.text.replace("\r\n", "\n").replace('\r', "\n");
                for (idx, part) in normalized.split('\n').enumerate() {
                    if idx > 0 {
                        lines.push("NL".to_string());
                    }
                    if !part.is_empty() {
                        lines.push(format!("TOK\tstr\t{part}"));
                    }
                }
            }
            TokKind::Num => lines.push(format!("TOK\tnum\t{}", tok.text)),
            TokKind::Ws => lines.push(format!("TOK\tws\t{}", tok.text)),
            TokKind::Word => {
                let cls = if is_keyword_in(tok.text, HIGHLIGHT_KEYWORDS) {
                    "kw"
                } else {
                    "ident"
                };
                lines.push(format!("TOK\t{cls}\t{}", tok.text));
            }
            TokKind::QuotedIdent => lines.push(format!("TOK\tident\t{}", tok.text)),
            TokKind::Semi
            | TokKind::LParen
            | TokKind::RParen
            | TokKind::Eq
            | TokKind::Dot
            | TokKind::Comma
            | TokKind::Op => lines.push(format!("TOK\top\t{}", tok.text)),
        }
    }
    lines.join("\n")
}

fn analyze_plan(rest: &str) -> String {
    let mut steps: Vec<(i64, i64, &str)> = Vec::new();
    for line in rest.split('\n') {
        if let Some(body) = line.strip_prefix("STEP\t") {
            let mut parts = body.splitn(3, '\t');
            let id = parts.next().and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
            let parent = parts.next().and_then(|s| s.parse::<i64>().ok()).unwrap_or(0);
            let detail = parts.next().unwrap_or("");
            steps.push((id, parent, detail));
        }
    }

    let depth_of = |start_parent: i64| -> usize {
        let mut depth = 0usize;
        let mut cur = start_parent;
        while cur != 0 && depth < 16 {
            match steps.iter().find(|(id, _, _)| *id == cur) {
                Some((_, p, _)) => {
                    depth += 1;
                    cur = *p;
                }
                None => break,
            }
        }
        depth
    };

    let mut scans = 0usize;
    let mut indexes = 0usize;
    let mut temps = 0usize;
    let mut node_lines = Vec::with_capacity(steps.len());

    for &(_, parent, detail) in &steps {
        let depth = depth_of(parent);
        let upper = detail.to_ascii_uppercase();
        let (tone, kind) = if upper.contains("USE TEMP B-TREE")
            || upper.contains("TEMP B-TREE")
            || upper.contains("CO-ROUTINE")
            || upper.contains("MATERIALIZE")
        {
            temps += 1;
            ("warn", "temp")
        } else if upper.contains("SEARCH")
            || upper.contains("USING INDEX")
            || upper.contains("USING COVERING INDEX")
            || upper.contains("USING INTEGER PRIMARY KEY")
            || upper.contains("USING PRIMARY KEY")
        {
            indexes += 1;
            ("ok", "index")
        } else if upper.contains("SCAN")
            && !upper.contains("CONSTANT ROW")
            && !upper.contains("SUBQUERY")
            && !upper.contains("COVERING INDEX")
            && !upper.contains("USING INDEX")
        {
            scans += 1;
            ("bad", "scan")
        } else {
            ("neutral", "other")
        };
        let clean_detail = detail.replace(['\r', '\n', '\t'], " ");
        node_lines.push(format!("NODE\t{depth}\t{tone}\t{kind}\t{clean_detail}"));
    }

    let mut out = format!("SUMMARY\t{}\t{scans}\t{indexes}\t{temps}", steps.len());
    for line in node_lines {
        out.push('\n');
        out.push_str(&line);
    }
    out
}

pub fn exec(input: &str) -> String {
    if let Some(rest) = input.strip_prefix("GUARD\n") {
        guard_sql(rest)
    } else if let Some(rest) = input.strip_prefix("HIGHLIGHT\n") {
        highlight_sql(rest)
    } else if let Some(rest) = input.strip_prefix("PLAN\n") {
        analyze_plan(rest)
    } else {
        "ERR\tunknown_mode\tUnknown db engine mode.".to_string()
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
    fn guard_allows_safe_queries_and_injects_limit() {
        assert_eq!(
            exec("GUARD\n100\nSELECT * FROM tasks;"),
            "OK\tselect\nSELECT * FROM tasks LIMIT 100"
        );
        assert_eq!(
            exec("GUARD\n50\nSELECT id FROM tasks LIMIT 10"),
            "OK\tselect\nSELECT id FROM tasks LIMIT 10"
        );
        assert_eq!(
            exec("GUARD\n25\nWITH c AS (SELECT 1 AS x) SELECT * FROM c"),
            "OK\tselect\nWITH c AS (SELECT 1 AS x) SELECT * FROM c LIMIT 25"
        );
        assert_eq!(
            exec("GUARD\n20\nSELECT 'DELETE FROM x' AS note -- DROP TABLE x"),
            "OK\tselect\nSELECT 'DELETE FROM x' AS note -- DROP TABLE x\nLIMIT 20"
        );
        assert_eq!(
            exec("GUARD\n10\nPRAGMA table_info(tasks)"),
            "OK\tpragma\nPRAGMA table_info(tasks)"
        );
        assert_eq!(
            exec("GUARD\n10\nEXPLAIN QUERY PLAN SELECT * FROM tasks"),
            "OK\texplain\nEXPLAIN QUERY PLAN SELECT * FROM tasks"
        );
    }

    #[test]
    fn guard_rejects_unsafe_or_invalid_queries() {
        assert!(exec("GUARD\n10\n   ").starts_with("ERR\tempty\t"));
        assert!(exec("GUARD\n10\nSELECT 1; DROP TABLE tasks").starts_with("ERR\tmulti_statement\t"));
        assert!(exec("GUARD\n10\nSELECT/*ok*/1;DELETE FROM x").starts_with("ERR\tmulti_statement\t"));
        assert!(exec("GUARD\n10\nDELETE FROM tasks").starts_with("ERR\tforbidden_keyword\t"));
        assert!(exec("GUARD\n10\nWITH d AS (DELETE FROM tasks) SELECT * FROM d").starts_with("ERR\tforbidden_keyword\t"));
        assert!(exec("GUARD\n10\nPRAGMA writable_schema = 1").starts_with("ERR\tunsafe_pragma\t"));
        assert!(exec("GUARD\n10\nPRAGMA foreign_keys").starts_with("ERR\tunsafe_pragma\t"));
        assert!(exec("GUARD\n10\nEXPLAIN DELETE FROM tasks").starts_with("ERR\tforbidden_keyword\t"));
        assert!(exec("GUARD\n10\nEXPLAIN ANALYZE").starts_with("ERR\tforbidden_keyword\t"));
        assert!(exec("GUARD\n10\nSELECT * FROM tasks LIMIT 99").starts_with("ERR\tlimit_exceeded\t"));
        assert!(exec("GUARD\n10\nSELECT * FROM tasks LIMIT 0").starts_with("ERR\tlimit_exceeded\t"));
        assert!(exec("GUARD\n10\nSELECT * FROM tasks LIMIT -1").starts_with("ERR\tlimit_exceeded\t"));
        assert!(exec("GUARD\n10\nSELECT * FROM tasks LIMIT 1, 50").starts_with("ERR\tlimit_exceeded\t"));
        assert!(exec("GUARD\n10\nSELECT 'unterminated").starts_with("ERR\tunclosed_string\t"));
        assert!(exec("GUARD\n10\nSELECT /* unterminated").starts_with("ERR\tunclosed_comment\t"));
        assert!(exec("GUARD\n10\nSELECT \"unterminated").starts_with("ERR\tunclosed_ident\t"));
    }

    #[test]
    fn highlight_tokenizes_keywords_strings_numbers_and_comments() {
        let out = exec("HIGHLIGHT\nSELECT id, 'ok' FROM tasks -- note\nWHERE n = 42");
        assert!(out.contains("TOK\tkw\tSELECT"));
        assert!(out.contains("TOK\tident\tid"));
        assert!(out.contains("TOK\tstr\t'ok'"));
        assert!(out.contains("TOK\tcomment\t-- note"));
        assert!(out.contains("\nNL\n"));
        assert!(out.contains("TOK\tnum\t42"));
        // Partial SQL does not error.
        let partial = exec("HIGHLIGHT\nSELECT 'open");
        assert!(partial.contains("TOK\tstr\t'open"));
    }

    #[test]
    fn plan_computes_depths_and_tones() {
        let out = exec(
            "PLAN\nSTEP\t2\t0\tSCAN items\nSTEP\t5\t2\tSEARCH events USING INDEX idx_item (item_id=?)\nSTEP\t9\t0\tUSE TEMP B-TREE FOR ORDER BY",
        );
        let lines: Vec<&str> = out.split('\n').collect();
        assert_eq!(lines[0], "SUMMARY\t3\t1\t1\t1");
        assert_eq!(lines[1], "NODE\t0\tbad\tscan\tSCAN items");
        assert_eq!(lines[2], "NODE\t1\tok\tindex\tSEARCH events USING INDEX idx_item (item_id=?)");
        assert_eq!(lines[3], "NODE\t0\twarn\ttemp\tUSE TEMP B-TREE FOR ORDER BY");
    }
}
