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
//   COMPLETE\n<cursor_utf16>\nTBL\t<name>\t<table|view>...\nCOL\t<table>\t<col>\t<type>...\n---\n<raw_sql>
//     -> SPAN\t<start_utf16>\t<end_utf16>\t<context>
//        SUG\t<kind>\t<label>\t<insert>\t<detail>
//   FORMAT\n<raw_sql>
//     -> OK\n<formatted_sql>
//     -> ERR\t<code>\t<message>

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

const NON_ALIAS_KEYWORDS: &[&str] = &[
    "WHERE", "JOIN", "LEFT", "RIGHT", "INNER", "OUTER", "CROSS", "NATURAL", "FULL", "ON", "USING",
    "GROUP", "ORDER", "HAVING", "LIMIT", "OFFSET", "UNION", "EXCEPT", "INTERSECT", "SET", "VALUES",
    "SELECT", "FROM", "WINDOW", "AS", "AND", "OR", "WHEN", "THEN", "ELSE", "END", "WITH",
];

/// Words SQLite won't take as a bare name, or reads as something else (`current_date`),
/// that aren't highlighted as keywords.
const RESERVED_NAMES: &[&str] = &[
    "ADD", "COLLATE", "COMMIT", "CONSTRAINT", "CURRENT_DATE", "CURRENT_TIME", "CURRENT_TIMESTAMP",
    "DEFERRABLE", "ESCAPE", "ISNULL", "NOTHING", "NOTNULL", "RAISE", "RETURNING", "TO",
    "TRANSACTION", "USING",
];

const SCHEMA_PRAGMAS: &[&str] = &[
    "TABLE_INFO", "TABLE_XINFO", "INDEX_LIST", "FOREIGN_KEY_LIST",
];

const EXTRA_FORMAT_KEYWORDS: &[&str] = &[
    "CROSS", "NATURAL", "FULL", "USING", "WINDOW", "NULLS", "FIRST", "LAST", "OVER", "PARTITION",
    "FILTER", "RETURNING", "COLLATE", "ESCAPE",
];

const SPACE_BEFORE_LPAREN_KEYWORDS: &[&str] = &[
    "IN", "AND", "OR", "NOT", "WHERE", "ON", "AS", "EXISTS", "VALUES", "SELECT", "FROM", "JOIN",
    "HAVING", "CASE", "WHEN", "THEN", "ELSE", "FILTER", "OVER", "USING", "BY", "WITH", "SET",
    "LIKE", "GLOB",
];

/// Whether a word is a keyword where it stands. An alias keeps the case it was given, since the
/// result's column is named after it, and words SQLite also takes as plain names (`key`, `text`,
/// `count`) are keywords only where they can't be a name.
fn is_format_keyword(tok: &Tok<'_>, prev: Option<&Tok<'_>>, next: Option<&Tok<'_>>) -> bool {
    let text = tok.text;
    if tok.kind != TokKind::Word
        || !(is_keyword_in(text, HIGHLIGHT_KEYWORDS) || is_keyword_in(text, EXTRA_FORMAT_KEYWORDS))
    {
        return false;
    }
    let after = |u: &str| prev.is_some_and(|p| p.kind == TokKind::Word && eq_upper(p.text, u));
    if prev.is_some_and(|p| p.kind == TokKind::Dot) || (after("AS") && !eq_upper(text, "NOT")) {
        return false;
    }
    if is_keyword_in(text, &["KEY", "TEXT", "REAL", "INTEGER", "BLOB", "NUMERIC", "VIEW"]) {
        return false;
    }
    if is_keyword_in(text, &["COUNT", "SUM", "AVG", "MIN", "MAX", "COALESCE", "IFNULL", "FILTER", "OVER"]) {
        return next.is_some_and(|n| n.kind == TokKind::LParen);
    }
    for (word, before) in [("FIRST", "NULLS"), ("LAST", "NULLS"), ("QUERY", "EXPLAIN"), ("PLAN", "QUERY"), ("RECURSIVE", "WITH")] {
        if eq_upper(text, word) {
            return after(before);
        }
    }
    if eq_upper(text, "PARTITION") {
        return next.is_some_and(|n| eq_upper(n.text, "BY"));
    }
    true
}

/// Two tokens that mean something else with a space between them: `x'41'`, `0x1F`, `->`, `<<`, `:id`.
fn must_touch(prev: &Tok<'_>, tok: &Tok<'_>) -> bool {
    let value = |t: &Tok<'_>| matches!(t.kind, TokKind::Word | TokKind::Num | TokKind::Str | TokKind::QuotedIdent);
    let op = |t: &Tok<'_>| matches!(t.kind, TokKind::Op | TokKind::Eq);
    prev.end == tok.start
        && ((value(prev) && value(tok))
            || (prev.kind == TokKind::Op && prev.text.starts_with(['?', ':', '@', '$', '#']) && value(tok))
            || (op(prev) && op(tok) && !matches!(tok.text, "-" | "+" | "~")))
}

fn is_blank(tok: &Tok<'_>) -> bool {
    matches!(tok.kind, TokKind::Ws | TokKind::Nl)
}

/// The formatted query must read as the same tokens as the written one.
fn same_sql(before: &[&Tok<'_>], formatted: &str) -> bool {
    let Ok(tokens) = lex_sql(formatted, true) else { return false };
    let after: Vec<&Tok<'_>> = tokens.iter().filter(|t| !is_blank(t)).collect();
    before.len() == after.len()
        && before.iter().zip(&after).all(|(a, b)| {
            a.kind == b.kind
                && match a.kind {
                    TokKind::Word => a.text.eq_ignore_ascii_case(b.text),
                    TokKind::LineComment => a.text.trim_end() == b.text.trim_end(),
                    _ => a.text == b.text,
                }
        })
        && before.windows(2).zip(after.windows(2)).all(|(a, b)| !must_touch(a[0], a[1]) || b[0].end == b[1].start)
}

fn is_major_select_end(tok: &Tok<'_>) -> bool {
    match tok.kind {
        TokKind::Semi | TokKind::RParen => true,
        TokKind::Word => {
            eq_upper(tok.text, "FROM")
                || eq_upper(tok.text, "WHERE")
                || eq_upper(tok.text, "GROUP")
                || eq_upper(tok.text, "HAVING")
                || eq_upper(tok.text, "ORDER")
                || eq_upper(tok.text, "LIMIT")
                || eq_upper(tok.text, "OFFSET")
                || eq_upper(tok.text, "UNION")
                || eq_upper(tok.text, "EXCEPT")
                || eq_upper(tok.text, "INTERSECT")
        }
        _ => false,
    }
}

fn has_top_level_comma(sig: &[&Tok<'_>], start: usize) -> bool {
    let mut depth = 0usize;
    for tok in &sig[start..] {
        match tok.kind {
            TokKind::LParen => depth += 1,
            TokKind::RParen => {
                if depth == 0 {
                    return false;
                }
                depth -= 1;
            }
            TokKind::Comma if depth == 0 => return true,
            _ if depth == 0 && is_major_select_end(tok) => return false,
            _ => {}
        }
    }
    false
}

fn is_join_prefix(tok: &Tok<'_>) -> bool {
    tok.kind == TokKind::Word
        && (eq_upper(tok.text, "LEFT")
            || eq_upper(tok.text, "RIGHT")
            || eq_upper(tok.text, "FULL")
            || eq_upper(tok.text, "INNER")
            || eq_upper(tok.text, "CROSS")
            || eq_upper(tok.text, "NATURAL"))
}

struct FormatFrame {
    is_subquery: bool,
    in_select_list: bool,
    in_cond: bool,
    in_between: bool,
}

fn format_sql(raw: &str) -> String {
    let tokens = match lex_sql(raw, true) {
        Ok(t) => t,
        Err((code, msg)) => return format!("ERR\t{code}\t{msg}"),
    };
    let sig: Vec<&Tok<'_>> = tokens
        .iter()
        .filter(|t| !is_blank(t))
        .collect();
    if sig.is_empty() {
        return "ERR\tempty\tSQL query is empty.".to_string();
    }

    let mut out = String::new();
    let mut frames: Vec<FormatFrame> = vec![FormatFrame {
        is_subquery: false,
        in_select_list: false,
        in_cond: false,
        in_between: false,
    }];
    let mut indent = 0usize;
    let mut at_line_start = true;
    let mut prev_tok: Option<&Tok<'_>> = None;
    let mut prev_was_unary_sign = false;
    let mut prev_was_dot = false;
    let mut prev_is_kw = false;
    let same_line = |a: &Tok<'_>, b: &Tok<'_>| !raw[a.end..b.start].contains(['\n', '\r']);
    // A `-- note` on the line of the token before it stays there.
    let note_follows = |i: usize| {
        sig.get(i + 1).is_some_and(|n| n.kind == TokKind::LineComment && same_line(sig[i], n))
    };
    let next_non_comment = |from: usize| -> Option<&Tok<'_>> {
        sig[from..].iter().copied().find(|t| !matches!(t.kind, TokKind::Comment | TokKind::LineComment))
    };

    let push_newline = |out: &mut String, depth: usize, at_start: &mut bool| {
        while out.ends_with(' ') {
            out.pop();
        }
        if !out.is_empty() && !out.ends_with('\n') {
            out.push('\n');
        }
        for _ in 0..depth {
            out.push_str("  ");
        }
        *at_start = true;
    };

    let mut i = 0usize;
    while i < sig.len() {
        let tok = sig[i];
        let next_nc = if i + 1 < sig.len() { next_non_comment(i + 1) } else { None };
        let after_kw = std::mem::take(&mut prev_is_kw);
        // Clauses start a line in a query, not inside `OVER (…)` or a function's parentheses.
        let in_query = frames.len() == 1 || frames.last().is_some_and(|f| f.is_subquery);
        let prev_upper = |u: &str| prev_tok.is_some_and(|p| p.kind == TokKind::Word && eq_upper(p.text, u));

        match tok.kind {
            TokKind::LineComment => {
                let depth = indent + usize::from(frames.last().is_some_and(|f| f.in_select_list));
                if !at_line_start && prev_tok.is_some_and(|p| !same_line(p, tok)) {
                    push_newline(&mut out, depth, &mut at_line_start);
                }
                if !at_line_start && !out.ends_with(' ') && !out.ends_with('\n') {
                    out.push(' ');
                }
                out.push_str(tok.text);
                push_newline(&mut out, depth, &mut at_line_start);
                prev_tok = Some(tok);
                prev_was_unary_sign = false;
                prev_was_dot = false;
                i += 1;
                continue;
            }
            TokKind::Comment => {
                if !at_line_start && !out.ends_with(' ') && !out.ends_with('\n') && !out.ends_with('(') {
                    out.push(' ');
                }
                out.push_str(tok.text);
                at_line_start = false;
                prev_tok = Some(tok);
                prev_was_unary_sign = false;
                prev_was_dot = false;
                i += 1;
                continue;
            }
            TokKind::Semi => {
                while out.ends_with(' ') {
                    out.pop();
                }
                out.push(';');
                at_line_start = false;
                if let Some(f) = frames.last_mut() {
                    f.in_select_list = false;
                    f.in_cond = false;
                    f.in_between = false;
                }
                if i + 1 < sig.len() {
                    indent = 0;
                    frames.truncate(1);
                    if !note_follows(i) {
                        out.push_str("\n\n");
                        at_line_start = true;
                    }
                }
                prev_tok = Some(tok);
                prev_was_unary_sign = false;
                prev_was_dot = false;
                i += 1;
                continue;
            }
            TokKind::Dot => {
                // `.5` is a number of its own; any other dot joins two names.
                let number = sig.get(i + 1).is_some_and(|n| n.kind == TokKind::Num && n.start == tok.end)
                    && prev_tok.is_some_and(|p| after_kw || !matches!(p.kind, TokKind::Word | TokKind::QuotedIdent));
                if !number {
                    while out.ends_with(' ') {
                        out.pop();
                    }
                } else if !at_line_start && !prev_was_unary_sign && !out.ends_with([' ', '\n', '(']) {
                    out.push(' ');
                }
                out.push('.');
                at_line_start = false;
                prev_tok = Some(tok);
                prev_was_unary_sign = false;
                prev_was_dot = true;
                i += 1;
                continue;
            }
            TokKind::Comma => {
                while out.ends_with(' ') {
                    out.pop();
                }
                out.push(',');
                let break_sel = frames.last().is_some_and(|f| f.in_select_list);
                if break_sel && !note_follows(i) {
                    push_newline(&mut out, indent + 1, &mut at_line_start);
                } else {
                    at_line_start = false;
                }
                prev_tok = Some(tok);
                prev_was_unary_sign = false;
                prev_was_dot = false;
                i += 1;
                continue;
            }
            TokKind::LParen => {
                let need_space = !at_line_start
                    && !prev_was_dot
                    && prev_tok.is_some_and(|p| match p.kind {
                        TokKind::Eq | TokKind::Op | TokKind::Comma => true,
                        TokKind::Word => is_keyword_in(p.text, SPACE_BEFORE_LPAREN_KEYWORDS),
                        _ => false,
                    });
                if need_space && !out.ends_with(' ') && !out.ends_with('\n') {
                    out.push(' ');
                }
                out.push('(');
                let is_sub = next_nc.is_some_and(|n| {
                    n.kind == TokKind::Word && (eq_upper(n.text, "SELECT") || eq_upper(n.text, "WITH"))
                });
                frames.push(FormatFrame {
                    is_subquery: is_sub,
                    in_select_list: false,
                    in_cond: false,
                    in_between: false,
                });
                if is_sub {
                    indent += 1;
                    push_newline(&mut out, indent, &mut at_line_start);
                } else {
                    at_line_start = false;
                }
                prev_tok = Some(tok);
                prev_was_unary_sign = false;
                prev_was_dot = false;
                i += 1;
                continue;
            }
            TokKind::RParen => {
                let popped = if frames.len() > 1 { frames.pop() } else { None };
                if popped.is_some_and(|f| f.is_subquery) {
                    indent = indent.saturating_sub(1);
                    push_newline(&mut out, indent, &mut at_line_start);
                } else {
                    while out.ends_with(' ') {
                        out.pop();
                    }
                }
                out.push(')');
                at_line_start = false;
                prev_tok = Some(tok);
                prev_was_unary_sign = false;
                prev_was_dot = false;
                i += 1;
                continue;
            }
            _ => {}
        }

        // Words, QuotedIdent, Str, Num, Eq, Op.
        let is_word_kw = is_format_keyword(tok, prev_tok, sig.get(i + 1).copied());
        let touches = prev_tok.is_some_and(|p| must_touch(p, tok));

        // Determine if this starts a new line (clause / join / WHERE AND|OR).
        let mut break_line = false;
        let mut extra_indent = 0usize;

        if is_word_kw {
            let u = tok.text;
            let in_cond_flag = frames.last().is_some_and(|f| f.in_cond);
            let in_between_flag = frames.last().is_some_and(|f| f.in_between);
            let after_explain = prev_upper("EXPLAIN") || prev_upper("PLAN");
            let after_join_mod = prev_upper("LEFT")
                || prev_upper("RIGHT")
                || prev_upper("FULL")
                || prev_upper("INNER")
                || prev_upper("CROSS")
                || prev_upper("NATURAL")
                || prev_upper("OUTER");

            if eq_upper(u, "SELECT") {
                if !after_explain && !out.is_empty() && !prev_tok.is_some_and(|p| p.kind == TokKind::LParen) {
                    break_line = true;
                }
                if let Some(f) = frames.last_mut() {
                    f.in_cond = false;
                    f.in_between = false;
                    f.in_select_list = has_top_level_comma(&sig, i + 1);
                }
            } else if !in_query
                || (eq_upper(u, "FROM") && prev_upper("DISTINCT"))
            {
                // `OVER (… ORDER BY …)` and `IS DISTINCT FROM` stay on their line.
            } else if eq_upper(u, "FROM")
                || eq_upper(u, "WHERE")
                || eq_upper(u, "HAVING")
                || eq_upper(u, "LIMIT")
                || eq_upper(u, "OFFSET")
                || eq_upper(u, "EXCEPT")
                || eq_upper(u, "INTERSECT")
                || eq_upper(u, "GROUP")
                || eq_upper(u, "ORDER")
                || eq_upper(u, "UNION")
                || eq_upper(u, "VALUES")
                || eq_upper(u, "SET")
                || eq_upper(u, "PRAGMA")
            {
                break_line = !out.is_empty();
                if let Some(f) = frames.last_mut() {
                    f.in_select_list = false;
                    f.in_between = false;
                    f.in_cond = eq_upper(u, "WHERE") || eq_upper(u, "HAVING");
                }
            } else if eq_upper(u, "JOIN") {
                if !after_join_mod && !out.is_empty() {
                    break_line = true;
                }
                if let Some(f) = frames.last_mut() {
                    f.in_select_list = false;
                    f.in_cond = false;
                    f.in_between = false;
                }
            } else if is_join_prefix(tok) && !after_join_mod && !out.is_empty() {
                // Only break if JOIN follows within 1-2 tokens (LEFT JOIN, LEFT OUTER JOIN, NATURAL LEFT JOIN).
                let look = |k: usize| sig.get(i + k).copied();
                let is_join_start = look(1).is_some_and(|t| t.kind == TokKind::Word && eq_upper(t.text, "JOIN"))
                    || (look(1).is_some_and(|t| t.kind == TokKind::Word && (eq_upper(t.text, "OUTER") || eq_upper(t.text, "LEFT") || eq_upper(t.text, "INNER")))
                        && look(2).is_some_and(|t| t.kind == TokKind::Word && eq_upper(t.text, "JOIN")));
                if is_join_start {
                    break_line = true;
                    if let Some(f) = frames.last_mut() {
                        f.in_select_list = false;
                        f.in_cond = false;
                        f.in_between = false;
                    }
                }
            } else if in_cond_flag && (eq_upper(u, "AND") || eq_upper(u, "OR")) {
                if eq_upper(u, "AND") && in_between_flag {
                    if let Some(f) = frames.last_mut() {
                        f.in_between = false;
                    }
                } else {
                    break_line = true;
                    extra_indent = 1;
                }
            } else if in_cond_flag && eq_upper(u, "BETWEEN") {
                if let Some(f) = frames.last_mut() {
                    f.in_between = true;
                }
            }
        }

        if break_line {
            push_newline(&mut out, indent + extra_indent, &mut at_line_start);
        } else if !at_line_start
            && !prev_was_dot
            && !touches
            && (!prev_was_unary_sign || matches!(tok.text, "-" | "+"))
            && !out.ends_with(' ')
            && !out.ends_with('\n')
            && !out.ends_with('(')
        {
            out.push(' ');
        }

        let is_unary_sign = matches!(tok.text, "-" | "+")
            && tok.kind == TokKind::Op
            && (at_line_start
                || after_kw
                || prev_tok.is_some_and(|p| matches!(p.kind, TokKind::LParen | TokKind::Comma | TokKind::Eq | TokKind::Op)));

        if is_word_kw {
            out.push_str(&tok.text.to_ascii_uppercase());
        } else {
            out.push_str(tok.text);
        }
        at_line_start = false;

        // Multi-column SELECT: break after SELECT (if next isn't DISTINCT/ALL) or after SELECT DISTINCT/ALL.
        if is_word_kw && frames.last().is_some_and(|f| f.in_select_list) {
            let break_after_sel = (eq_upper(tok.text, "SELECT")
                && !next_nc.is_some_and(|n| n.kind == TokKind::Word && (eq_upper(n.text, "DISTINCT") || eq_upper(n.text, "ALL"))))
                || ((eq_upper(tok.text, "DISTINCT") || eq_upper(tok.text, "ALL")) && prev_upper("SELECT"));
            if break_after_sel {
                push_newline(&mut out, indent + 1, &mut at_line_start);
            }
        }

        prev_tok = Some(tok);
        prev_is_kw = is_word_kw;
        prev_was_unary_sign = is_unary_sign;
        prev_was_dot = false;
        i += 1;
    }

    while out.ends_with([' ', '\n']) {
        out.pop();
    }
    if !same_sql(&sig, &out) {
        return "ERR\tunsafe\tThis query can't be formatted without changing it.".to_string();
    }
    format!("OK\n{out}")
}

const SQL_FUNCTIONS: &[(&str, &str)] = &[
    ("COUNT(", "rows"),
    ("SUM(", "total"),
    ("AVG(", "average"),
    ("MIN(", "minimum"),
    ("MAX(", "maximum"),
    ("COALESCE(", "first non-null"),
    ("LOWER(", "lowercase"),
    ("UPPER(", "uppercase"),
    ("LENGTH(", "length"),
    ("DATE(", "date"),
    ("DATETIME(", "datetime"),
    ("TYPEOF(", "storage type"),
];

const MAX_SUGGESTIONS: usize = 16;

struct SchemaTable<'a> {
    name: &'a str,
    kind: &'a str,
}

struct SchemaCol<'a> {
    table: &'a str,
    name: &'a str,
    col_type: &'a str,
}

struct Suggestion {
    kind: &'static str,
    label: String,
    insert: String,
    detail: String,
    priority: u8,
    order: usize,
}

fn clean_tab(s: &str) -> String {
    s.replace(['\t', '\r', '\n'], " ")
}

fn utf16_to_byte(s: &str, target_u16: usize) -> (usize, usize) {
    let mut u16_pos = 0usize;
    for (byte_idx, ch) in s.char_indices() {
        if u16_pos >= target_u16 {
            return (byte_idx, u16_pos);
        }
        let step = ch.len_utf16();
        if u16_pos.saturating_add(step) > target_u16 {
            return (byte_idx, u16_pos);
        }
        u16_pos = u16_pos.saturating_add(step);
    }
    (s.len(), u16_pos)
}

fn byte_to_utf16(s: &str, byte_offset: usize) -> usize {
    let cut = byte_offset.min(s.len());
    let mut end = cut;
    while end > 0 && !s.is_char_boundary(end) {
        end -= 1;
    }
    s[..end].chars().map(|c| c.len_utf16()).sum()
}

fn unquote_ident(text: &str) -> String {
    let bytes = text.as_bytes();
    if bytes.len() >= 2 {
        let first = bytes[0];
        let last = bytes[bytes.len() - 1];
        if (first == b'"' && last == b'"') || (first == b'`' && last == b'`') {
            let inner = &text[1..text.len() - 1];
            let q = first as char;
            return inner.replace(&format!("{q}{q}"), &q.to_string());
        }
        if first == b'[' && last == b']' {
            return text[1..text.len() - 1].to_string();
        }
    }
    text.to_string()
}

fn format_ident_insert(name: &str) -> String {
    let bytes = name.as_bytes();
    let simple = !bytes.is_empty()
        && is_ident_start(bytes[0])
        && bytes.iter().all(|&b| is_ident_cont(b))
        && !is_keyword_in(name, HIGHLIGHT_KEYWORDS)
        && !is_keyword_in(name, RESERVED_NAMES);
    if simple {
        name.to_string()
    } else {
        format!("\"{}\"", name.replace('"', "\"\""))
    }
}

fn is_unclosed_block_comment(text: &str) -> bool {
    text.len() < 4 || !text.ends_with("*/")
}

fn is_ident_tok(tok: &Tok<'_>) -> bool {
    matches!(tok.kind, TokKind::Word | TokKind::QuotedIdent)
}

fn extract_table_refs(tokens: &[Tok<'_>]) -> Vec<(String, String)> {
    let sig: Vec<&Tok<'_>> = tokens
        .iter()
        .filter(|t| !matches!(t.kind, TokKind::Ws | TokKind::Nl | TokKind::Comment | TokKind::LineComment))
        .collect();
    let mut refs: Vec<(String, String)> = Vec::new();
    let mut i = 0usize;
    // Where a table reference ended: a comma there starts the next one (`FROM a, b`).
    let mut ref_end = usize::MAX;
    while i < sig.len() {
        let is_src = (sig[i].kind == TokKind::Word
            && (eq_upper(sig[i].text, "FROM") || eq_upper(sig[i].text, "JOIN")))
            || (i == ref_end && sig[i].kind == TokKind::Comma);
        if !is_src {
            i += 1;
            continue;
        }
        let mut idx = i + 1;
        if idx >= sig.len() {
            break;
        }
        if !is_ident_tok(sig[idx]) {
            i += 1;
            continue;
        }
        // Handle optional schema prefix like main.tasks.
        if idx + 2 < sig.len() && sig[idx + 1].kind == TokKind::Dot && is_ident_tok(sig[idx + 2]) {
            idx += 2;
        }
        let real = unquote_ident(sig[idx].text);
        if !real.is_empty() {
            refs.push((real.clone(), real.clone()));
            let mut next = idx + 1;
            if next < sig.len() && sig[next].kind == TokKind::Word && eq_upper(sig[next].text, "AS") {
                next += 1;
                if next < sig.len() && is_ident_tok(sig[next]) {
                    let alias = unquote_ident(sig[next].text);
                    if !alias.is_empty() {
                        refs.push((alias, real.clone()));
                    }
                    i = next + 1;
                    ref_end = i;
                    continue;
                }
            } else if next < sig.len() && is_ident_tok(sig[next]) {
                let candidate = unquote_ident(sig[next].text);
                if !candidate.is_empty()
                    && !(sig[next].kind == TokKind::Word && is_keyword_in(&candidate, NON_ALIAS_KEYWORDS))
                {
                    refs.push((candidate, real.clone()));
                    i = next + 1;
                    ref_end = i;
                    continue;
                }
            }
        }
        i = idx + 1;
        ref_end = i;
    }
    refs
}

fn match_score(label: &str, partial_lower: &str) -> Option<u8> {
    if partial_lower.is_empty() {
        return Some(0);
    }
    let lower = label.to_ascii_lowercase();
    if lower == partial_lower {
        return Some(1);
    }
    if lower.starts_with(partial_lower) {
        return Some(2);
    }
    // Segment prefix after _, ., or space.
    let bytes = lower.as_bytes();
    for i in 1..bytes.len() {
        if matches!(bytes[i - 1], b'_' | b'.' | b' ' | b'-') && lower[i..].starts_with(partial_lower) {
            return Some(3);
        }
    }
    if lower.contains(partial_lower) {
        return Some(4);
    }
    None
}

fn push_sug(
    out: &mut Vec<Suggestion>,
    kind: &'static str,
    label: impl Into<String>,
    insert: impl Into<String>,
    detail: impl Into<String>,
    priority: u8,
) {
    let order = out.len();
    out.push(Suggestion {
        kind,
        label: label.into(),
        insert: insert.into(),
        detail: detail.into(),
        priority,
        order,
    });
}

fn push_schema_tables(out: &mut Vec<Suggestion>, tables: &[SchemaTable<'_>], priority: u8) {
    for t in tables {
        let kind = if eq_upper(t.kind, "VIEW") { "view" } else { "table" };
        let detail = if kind == "view" { "view" } else { "table" };
        push_sug(out, kind, t.name, format_ident_insert(t.name), detail, priority);
    }
}

fn push_table_cols(out: &mut Vec<Suggestion>, cols: &[SchemaCol<'_>], table_name: &str, priority: u8) {
    for c in cols {
        if c.table.eq_ignore_ascii_case(table_name) {
            let detail = if c.col_type.is_empty() {
                c.table.to_string()
            } else {
                format!("{} · {}", c.col_type, c.table)
            };
            push_sug(out, "col", c.name, format_ident_insert(c.name), detail, priority);
        }
    }
}

fn complete_sql(rest: &str) -> String {
    let (header, raw_sql) = match rest.split_once("\n---\n") {
        Some((h, s)) => (h, s),
        None => return "SPAN\t0\t0\tstart".to_string(),
    };
    let mut header_lines = header.split('\n');
    let req_u16 = header_lines
        .next()
        .and_then(|l| l.trim().parse::<usize>().ok())
        .unwrap_or(0);

    let mut tables: Vec<SchemaTable<'_>> = Vec::new();
    let mut cols: Vec<SchemaCol<'_>> = Vec::new();
    for line in header_lines {
        if let Some(body) = line.strip_prefix("TBL\t") {
            let mut p = body.splitn(2, '\t');
            let name = p.next().unwrap_or("");
            let kind = p.next().unwrap_or("table");
            if !name.is_empty() {
                tables.push(SchemaTable { name, kind });
            }
        } else if let Some(body) = line.strip_prefix("COL\t") {
            let mut p = body.splitn(3, '\t');
            let table = p.next().unwrap_or("");
            let name = p.next().unwrap_or("");
            let col_type = p.next().unwrap_or("");
            if !table.is_empty() && !name.is_empty() {
                cols.push(SchemaCol { table, name, col_type });
            }
        }
    }

    let (cursor_byte, cursor_u16) = utf16_to_byte(raw_sql, req_u16);
    let before = &raw_sql[..cursor_byte];
    let before_tokens = lex_sql(before, false).unwrap_or_default();

    let rest_of_word = raw_sql[cursor_byte..]
        .bytes()
        .take_while(|&b| is_ident_cont(b) || !b.is_ascii())
        .count();

    // Suppress completions inside string literals or comments, and where an insert would run
    // into what is already written: right after a value, a quoted name, `)` or `;`, or right
    // before a word.
    if let Some(last) = before_tokens.last() {
        if last.end == cursor_byte {
            let inside = match last.kind {
                TokKind::LineComment => true,
                TokKind::Str => true,
                TokKind::Comment => is_unclosed_block_comment(last.text),
                TokKind::Word => false,
                TokKind::Num | TokKind::QuotedIdent | TokKind::RParen | TokKind::Semi => true,
                _ => rest_of_word > 0,
            };
            if inside {
                return format!("SPAN\t{cursor_u16}\t{cursor_u16}\tliteral");
            }
        }
    }

    let (partial, replace_start_byte, trimmed_tokens) = match before_tokens.last() {
        Some(last) if last.kind == TokKind::Word && last.end == cursor_byte => {
            (last.text, last.start, &before_tokens[..before_tokens.len() - 1])
        }
        _ => ("", cursor_byte, &before_tokens[..]),
    };
    let replace_start_u16 = byte_to_utf16(raw_sql, replace_start_byte);
    // In the middle of a word, the whole word is replaced.
    let replace_end_u16 = if partial.is_empty() {
        cursor_u16
    } else {
        byte_to_utf16(raw_sql, cursor_byte + rest_of_word)
    };

    let sig_before: Vec<&Tok<'_>> = trimmed_tokens
        .iter()
        .filter(|t| !matches!(t.kind, TokKind::Ws | TokKind::Nl | TokKind::Comment | TokKind::LineComment))
        .collect();

    let full_tokens = lex_sql(raw_sql, false).unwrap_or_default();
    let table_refs = extract_table_refs(&full_tokens);

    let resolve_table = |qualifier: &str| -> Option<String> {
        // Alias match first (prefer non-identity aliases when present).
        for (alias, real) in &table_refs {
            if alias.eq_ignore_ascii_case(qualifier) && !alias.eq_ignore_ascii_case(real) {
                return Some(real.clone());
            }
        }
        for (alias, real) in &table_refs {
            if alias.eq_ignore_ascii_case(qualifier) {
                return Some(real.clone());
            }
        }
        for t in &tables {
            if t.name.eq_ignore_ascii_case(qualifier) {
                return Some(t.name.to_string());
            }
        }
        None
    };

    let active_clause = || -> &'static str {
        for tok in sig_before.iter().rev() {
            if tok.kind == TokKind::Word {
                if eq_upper(tok.text, "LIMIT") {
                    return "LIMIT";
                }
                if eq_upper(tok.text, "ORDER") {
                    return "ORDER";
                }
                if eq_upper(tok.text, "GROUP") {
                    return "GROUP";
                }
                if eq_upper(tok.text, "HAVING") {
                    return "HAVING";
                }
                if eq_upper(tok.text, "WHERE") {
                    return "WHERE";
                }
                if eq_upper(tok.text, "JOIN") {
                    return "JOIN";
                }
                if eq_upper(tok.text, "FROM") {
                    return "FROM";
                }
                if eq_upper(tok.text, "SELECT") {
                    return "SELECT";
                }
            }
        }
        ""
    };

    let after_limit = sig_before
        .last()
        .is_some_and(|t| t.kind == TokKind::Word && eq_upper(t.text, "LIMIT"));

    let mut cands: Vec<Suggestion> = Vec::new();
    let context: &'static str;

    let last_sig = sig_before.last().copied();
    let prev_sig = if sig_before.len() >= 2 {
        Some(sig_before[sig_before.len() - 2])
    } else {
        None
    };

    let is_schema_pragma = matches!((prev_sig, last_sig), (Some(p), Some(l)) if p.kind == TokKind::Word && is_keyword_in(p.text, SCHEMA_PRAGMAS) && l.kind == TokKind::LParen);

    if sig_before.is_empty() {
        context = "start";
        for (label, insert, detail) in [
            ("SELECT * FROM ", "SELECT * FROM ", "query rows"),
            ("SELECT COUNT(*) FROM ", "SELECT COUNT(*) FROM ", "count rows"),
            ("SELECT ", "SELECT ", "projection"),
            ("WITH ", "WITH ", "CTE"),
            ("EXPLAIN QUERY PLAN SELECT ", "EXPLAIN QUERY PLAN SELECT ", "query plan"),
            ("PRAGMA table_info(", "PRAGMA table_info(", "inspect columns"),
        ] {
            push_sug(&mut cands, "snippet", label, insert, detail, 10);
        }
        for t in tables.iter().take(4) {
            let safe = format_ident_insert(t.name);
            let q = format!("SELECT * FROM {safe} LIMIT 25");
            push_sug(&mut cands, "snippet", &q, &q, format!("quick query · {}", t.name), 20);
        }
    } else if last_sig.is_some_and(|t| t.kind == TokKind::Dot) && prev_sig.is_some_and(|t| is_ident_tok(t)) {
        context = "qualified";
        let qualifier = unquote_ident(prev_sig.unwrap().text);
        if let Some(real) = resolve_table(&qualifier) {
            push_table_cols(&mut cands, &cols, &real, 10);
        }
    } else if is_schema_pragma
        || last_sig.is_some_and(|t| t.kind == TokKind::Word && (eq_upper(t.text, "FROM") || eq_upper(t.text, "JOIN")))
        || (last_sig.is_some_and(|t| t.kind == TokKind::Comma) && active_clause() == "FROM")
    {
        context = "table";
        push_schema_tables(&mut cands, &tables, 10);
    } else if last_sig.is_some_and(|t| match t.kind {
        TokKind::Comma | TokKind::LParen | TokKind::Eq | TokKind::Op => true,
        TokKind::Word => {
            eq_upper(t.text, "SELECT")
                || eq_upper(t.text, "WHERE")
                || eq_upper(t.text, "AND")
                || eq_upper(t.text, "OR")
                || eq_upper(t.text, "ON")
                || eq_upper(t.text, "HAVING")
                || eq_upper(t.text, "DISTINCT")
                || eq_upper(t.text, "LIKE")
                || eq_upper(t.text, "GLOB")
                || eq_upper(t.text, "IN")
                || eq_upper(t.text, "BETWEEN")
                || eq_upper(t.text, "CASE")
                || eq_upper(t.text, "WHEN")
                || eq_upper(t.text, "THEN")
                || eq_upper(t.text, "ELSE")
                || eq_upper(t.text, "NOT")
                || eq_upper(t.text, "BY")
        }
        _ => false,
    }) {
        context = "column";
        let clause = active_clause();
        if clause == "SELECT" {
            for (label, insert, detail) in [
                ("* ", "* ", "all columns"),
                ("COUNT(*) ", "COUNT(*) ", "row count"),
                ("DISTINCT ", "DISTINCT ", "unique values"),
            ] {
                push_sug(&mut cands, "kw", label, insert, detail, 10);
            }
        }
        // Referenced tables' columns first (deduped by real table name).
        let mut seen_tables: Vec<String> = Vec::new();
        for (_, real) in &table_refs {
            if !seen_tables.iter().any(|s| s.eq_ignore_ascii_case(real)) {
                seen_tables.push(real.clone());
                push_table_cols(&mut cands, &cols, real, 20);
            }
        }
        if seen_tables.is_empty() {
            if clause == "SELECT" && last_sig.is_some_and(|t| t.kind == TokKind::Comma) {
                push_sug(&mut cands, "kw", "FROM ", "FROM ", "clause", 25);
            } else {
                push_sug(&mut cands, "kw", "FROM ", "FROM ", "clause", 35);
            }
            for c in &cols {
                let detail = if c.col_type.is_empty() {
                    c.table.to_string()
                } else {
                    format!("{} · {}", c.col_type, c.table)
                };
                push_sug(&mut cands, "col", c.name, format_ident_insert(c.name), detail, 30);
            }
        }
        for &(fn_name, detail) in SQL_FUNCTIONS {
            push_sug(&mut cands, "fn", fn_name, fn_name, detail, 50);
        }
    } else {
        context = "clause";
        let clause = active_clause();
        let kw_list: &[(&str, &str)] = match clause {
            "FROM" => &[
                ("WHERE ", "filter rows"),
                ("ORDER BY ", "sort rows"),
                ("GROUP BY ", "aggregate"),
                ("JOIN ", "inner join"),
                ("LEFT JOIN ", "left join"),
                ("LIMIT 25", "cap rows"),
                ("LIMIT 50", "cap rows"),
                ("AS ", "alias"),
            ],
            "JOIN" => &[
                ("ON ", "join predicate"),
                ("USING (", "join column"),
                ("WHERE ", "filter rows"),
                ("ORDER BY ", "sort rows"),
                ("LIMIT 25", "cap rows"),
                ("AS ", "alias"),
            ],
            "WHERE" | "HAVING" => &[
                ("AND ", "logical and"),
                ("OR ", "logical or"),
                ("= ", "equals"),
                ("!= ", "not equals"),
                ("LIKE ", "pattern"),
                ("IN (", "set match"),
                ("IS NULL", "null check"),
                ("IS NOT NULL", "non-null check"),
                ("ORDER BY ", "sort rows"),
                ("GROUP BY ", "aggregate"),
                ("LIMIT 25", "cap rows"),
            ],
            "ORDER" => &[
                ("DESC", "descending"),
                ("ASC", "ascending"),
                ("LIMIT 25", "cap rows"),
                (", ", "next column"),
            ],
            "GROUP" => &[
                ("HAVING ", "filter groups"),
                ("ORDER BY ", "sort rows"),
                ("LIMIT 25", "cap rows"),
                (", ", "next column"),
            ],
            "LIMIT" if after_limit => &[("25", "rows"), ("50", "rows"), ("100", "rows")],
            "LIMIT" => &[("OFFSET ", "skip rows")],
            "SELECT" => &[
                ("FROM ", "source table"),
                ("AS ", "column alias"),
                (", ", "next column"),
                ("DISTINCT ", "unique values"),
            ],
            _ => &[
                ("FROM ", "source table"),
                ("WHERE ", "filter rows"),
                ("ORDER BY ", "sort rows"),
                ("GROUP BY ", "aggregate"),
                ("LIMIT 25", "cap rows"),
            ],
        };
        for &(kw, detail) in kw_list {
            push_sug(&mut cands, "kw", kw, kw, detail, 15);
        }
    }

    let partial_lower = partial.to_ascii_lowercase();
    let mut scored: Vec<(u8, u8, usize, Suggestion)> = Vec::new();
    for s in cands {
        if let Some(score) = match_score(&s.label, &partial_lower) {
            scored.push((score, s.priority, s.order, s));
        }
    }
    scored.sort_by_key(|&(score, pri, order, _)| (score, pri, order));

    let mut seen: Vec<(&'static str, String)> = Vec::new();
    let mut out = format!("SPAN\t{replace_start_u16}\t{replace_end_u16}\t{context}");
    let mut emitted = 0usize;
    for (_, _, _, s) in scored {
        if emitted >= MAX_SUGGESTIONS {
            break;
        }
        let key = (s.kind, s.label.to_ascii_lowercase());
        if seen.iter().any(|k| k.0 == key.0 && k.1 == key.1) {
            continue;
        }
        seen.push(key);
        out.push('\n');
        out.push_str("SUG\t");
        out.push_str(s.kind);
        out.push('\t');
        out.push_str(&clean_tab(&s.label));
        out.push('\t');
        out.push_str(&clean_tab(&s.insert));
        out.push('\t');
        out.push_str(&clean_tab(&s.detail));
        emitted += 1;
    }
    out
}

fn is_ident_start(b: u8) -> bool {
    b.is_ascii_alphabetic() || b == b'_' || !b.is_ascii()
}

fn is_ident_cont(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_' || b == b'$' || !b.is_ascii()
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
    } else if let Some(rest) = input.strip_prefix("COMPLETE\n") {
        complete_sql(rest)
    } else if let Some(rest) = input.strip_prefix("FORMAT\n") {
        format_sql(rest)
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

    #[test]
    fn complete_covers_start_table_column_qualified_clause_utf16_and_literal() {
        let schema = "TBL\ttasks\ttable\nTBL\tevents\ttable\nTBL\tactive_tasks\tview\nCOL\ttasks\tid\tINTEGER\nCOL\ttasks\ttitle\tTEXT\nCOL\ttasks\tstatus\tTEXT\nCOL\tevents\titem_id\tINTEGER\nCOL\tevents\tkind\tTEXT\n---\n";
        let start = exec(&format!("COMPLETE\n0\n{schema}"));
        assert!(start.starts_with("SPAN\t0\t0\tstart\n"));
        assert!(start.contains("SUG\tsnippet\tSELECT * FROM \t"));
        assert!(start.contains("SUG\tsnippet\tSELECT * FROM tasks LIMIT 25\t"));

        let tbl_sql = "SELECT * FROM ta";
        let tbl = exec(&format!("COMPLETE\n{}\n{schema}{tbl_sql}", tbl_sql.len()));
        assert!(tbl.starts_with("SPAN\t14\t16\ttable\n"));
        assert!(tbl.contains("SUG\ttable\ttasks\ttasks\ttable"));
        assert!(!tbl.contains("SUG\ttable\tevents\t"));

        let qual_sql = "SELECT t.ti FROM tasks AS t";
        let qual = exec(&format!("COMPLETE\n11\n{schema}{qual_sql}"));
        assert!(qual.starts_with("SPAN\t9\t11\tqualified\n"));
        assert!(qual.contains("SUG\tcol\ttitle\ttitle\tTEXT · tasks"));
        assert!(!qual.contains("SUG\tcol\tkind\t"));

        let col_sql = "SELECT * FROM tasks WHERE s";
        let col = exec(&format!("COMPLETE\n{}\n{schema}{col_sql}", col_sql.len()));
        assert!(col.starts_with("SPAN\t26\t27\tcolumn\n"));
        assert!(col.contains("SUG\tcol\tstatus\tstatus\tTEXT · tasks"));
        assert!(!col.contains("SUG\tcol\tkind\t"));

        let clause_sql = "SELECT * FROM tasks ";
        let clause = exec(&format!("COMPLETE\n{}\n{schema}{clause_sql}", clause_sql.len()));
        assert!(clause.starts_with("SPAN\t20\t20\tclause\n"));
        assert!(clause.contains("SUG\tkw\tWHERE \t"));
        assert!(clause.contains("SUG\tkw\tLIMIT 25\t"));

        // Emoji before cursor occupies 2 UTF-16 code units (4 UTF-8 bytes).
        let emoji_sql = "SELECT '🚀' AS e, t.id FROM tasks t";
        let cur_u16: usize = emoji_sql[..emoji_sql.find(".id").unwrap() + 3].encode_utf16().count();
        let emoji = exec(&format!("COMPLETE\n{cur_u16}\n{schema}{emoji_sql}"));
        assert!(emoji.starts_with(&format!("SPAN\t{}\t{cur_u16}\tqualified\n", cur_u16 - 2)));
        assert!(emoji.contains("SUG\tcol\tid\tid\tINTEGER · tasks"));

        // Inside unclosed string literal: suppress completions.
        let lit_sql = "SELECT * FROM tasks WHERE title = '";
        let lit = exec(&format!("COMPLETE\n{}\n{schema}{lit_sql}", lit_sql.len()));
        assert_eq!(lit, format!("SPAN\t{}\t{}\tliteral", lit_sql.len(), lit_sql.len()));
    }

    #[test]
    fn complete_never_runs_into_what_is_written() {
        let schema = "TBL\ttasks\ttable\nTBL\tevents\ttable\nCOL\ttasks\tstatus\tTEXT\nCOL\tevents\tto\tTEXT\n---\n";
        let at = |sql: &str| {
            let cursor = sql.find('|').unwrap();
            exec(&format!("COMPLETE\n{cursor}\n{schema}{}", sql.replace('|', "")))
        };
        for sql in [
            "SELECT * FROM tasks WHERE id = 1|",
            "SELECT * FROM tasks LIMIT 25|",
            "SELECT * FROM tasks LIMIT 25;|",
            "SELECT * FROM tasks WHERE status = 'a'|",
            "SELECT * FROM \"tasks\"|",
            "SELECT |status FROM tasks",
        ] {
            assert!(!at(sql).contains("SUG"), "{sql}");
        }
        // The whole word is replaced from the middle of it.
        assert!(at("SELECT st|atus FROM tasks").starts_with("SPAN\t7\t13\tcolumn\nSUG\tcol\tstatus\t"));
        // Comma joins, and a name SQLite reserves.
        assert!(at("SELECT * FROM tasks a, events b WHERE b.|").contains("SUG\tcol\tto\t\"to\"\t"));
        assert!(at("SELECT * FROM tasks a, |").contains("SUG\ttable\tevents\t"));
        assert!(!at("SELECT * FROM tasks LIMIT |").contains("OFFSET"));
        assert!(at("SELECT * FROM tasks LIMIT 25 |").contains("OFFSET"));
    }

    #[test]
    fn format_sql_handles_clauses_subqueries_between_comments_and_dotted_keywords() {
        let multi = exec("FORMAT\nselect t.id, t.order, count(*) as n from tasks t left join events e on e.task_id = t.id where t.status = 'open' and t.age between 1 and 10 and (t.flag = -1 or t.kind = 'a') group by t.id having count(*) > 0 order by n desc limit 25;");
        assert_eq!(
            multi,
            concat!(
                "OK\n",
                "SELECT\n",
                "  t.id,\n",
                "  t.order,\n",
                "  COUNT(*) AS n\n",
                "FROM tasks t\n",
                "LEFT JOIN events e ON e.task_id = t.id\n",
                "WHERE t.status = 'open'\n",
                "  AND t.age BETWEEN 1 AND 10\n",
                "  AND (t.flag = -1 OR t.kind = 'a')\n",
                "GROUP BY t.id\n",
                "HAVING COUNT(*) > 0\n",
                "ORDER BY n DESC\n",
                "LIMIT 25;"
            )
        );
        // Single-item SELECT stays on one line.
        assert_eq!(
            exec("FORMAT\nselect count(*) from tasks limit 10"),
            "OK\nSELECT COUNT(*)\nFROM tasks\nLIMIT 10"
        );
        // Subquery indents cleanly.
        assert_eq!(
            exec("FORMAT\nselect id from tasks where id in (select task_id from events where ok = 1)"),
            "OK\nSELECT id\nFROM tasks\nWHERE id IN (\n  SELECT task_id\n  FROM events\n  WHERE ok = 1\n)"
        );
        // Line comment stays on its line with following clause on next line.
        assert_eq!(
            exec("FORMAT\nselect * from tasks -- note\nwhere id = 1"),
            "OK\nSELECT *\nFROM tasks -- note\nWHERE id = 1"
        );
        assert!(exec("FORMAT\n   \n").starts_with("ERR\tempty\t"));
    }
}
