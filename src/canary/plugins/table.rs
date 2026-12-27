// Standalone Wasm plugin for Dovre 2.0 (TABLE mode, #725).
#[path = "../wasm_abi.rs"]
mod wasm_abi;
#[path = "../resolve/fuzzy.rs"]
mod fuzzy;
// Pure Rust tabular filter, numeric-aware sorter, and formula-safe RFC 4180 CSV exporter (TABLE mode).
//
// Input (after "TABLE\n"):
//   Line 1: <sort_col>\t<dir:asc|desc>\t<filter_col>\t<filter_val>\t<query>\t<limit>\t<emit_csv:0|1>\t<safe_csv:0|1>
//   Line 2: HDR\t<col0>\t<col1>...
//   Lines 3+: ROW\t<idx>\t<cell0>\t<cell1>...
// Output:
//   META\t<total_rows>\t<matched_rows>
//   IDX\t<orig_idx>
//   CSV\t<rfc4180_line>

use fuzzy::term_match_score;

fn parse_num(raw: &str) -> Option<i128> {
    let mut s = raw.trim();
    if s.is_empty() {
        return None;
    }
    let mut neg = false;
    if let Some(rest) = s.strip_prefix('-') {
        neg = true;
        s = rest.trim_start();
    } else if let Some(rest) = s.strip_prefix('+') {
        s = rest.trim_start();
    }
    for prefix in ["NOK", "nok", "$", "€", "£"] {
        if let Some(rest) = s.strip_prefix(prefix) {
            s = rest.trim_start();
            break;
        }
    }
    if let Some(rest) = s.strip_prefix('-') {
        neg = true;
        s = rest.trim_start();
    } else if let Some(rest) = s.strip_prefix('+') {
        s = rest.trim_start();
    }
    let mut mult: i128 = 1;
    if let Some(rest) = s.strip_suffix('%') {
        s = rest.trim_end();
    } else if let Some(rest) = s.strip_suffix("ms") {
        s = rest.trim_end();
    } else if let Some(rest) = s.strip_suffix('s') {
        s = rest.trim_end();
    } else if let Some(rest) = s.strip_suffix('K').or_else(|| s.strip_suffix('k')) {
        s = rest.trim_end();
        mult = 1_000;
    } else if let Some(rest) = s.strip_suffix('M') {
        s = rest.trim_end();
        mult = 1_000_000;
    }
    if s.is_empty() {
        return None;
    }
    let mut int_part: i128 = 0;
    let mut frac_part: i128 = 0;
    let mut frac_digits: usize = 0;
    let mut in_frac = false;
    let mut saw_digit = false;
    for b in s.bytes() {
        if b == b',' {
            continue;
        }
        if b == b'.' {
            if in_frac {
                return None;
            }
            in_frac = true;
            continue;
        }
        if !b.is_ascii_digit() {
            return None;
        }
        saw_digit = true;
        let d = (b - b'0') as i128;
        if !in_frac {
            int_part = int_part.checked_mul(10)?.checked_add(d)?;
        } else if frac_digits < 6 {
            frac_part = frac_part.checked_mul(10)?.checked_add(d)?;
            frac_digits += 1;
        }
    }
    if !saw_digit {
        return None;
    }
    for _ in frac_digits..6 {
        frac_part *= 10;
    }
    let scaled = int_part.checked_mul(1_000_000)?.checked_add(frac_part)?;
    let val = scaled.checked_mul(mult)?;
    Some(if neg { -val } else { val })
}

fn is_plain_negative_number(s: &str) -> bool {
    let t = s.trim();
    let Some(rest) = t.strip_prefix('-') else {
        return false;
    };
    if rest.is_empty() {
        return false;
    }
    let mut dots = 0usize;
    for b in rest.bytes() {
        if b == b'.' {
            dots += 1;
            if dots > 1 {
                return false;
            }
        } else if !b.is_ascii_digit() {
            return false;
        }
    }
    true
}

fn csv_field(value: &str, safe: bool) -> String {
    let neutralized = if safe {
        let first = value.chars().next();
        let needs_prefix = matches!(first, Some('=' | '+' | '@' | '\t' | '\r'))
            || (matches!(first, Some('-')) && !is_plain_negative_number(value));
        if needs_prefix {
            format!("'{}", value)
        } else {
            value.to_string()
        }
    } else {
        value.to_string()
    };
    if neutralized.contains([',', '"', '\n', '\r']) {
        format!("\"{}\"", neutralized.replace('"', "\"\""))
    } else {
        neutralized
    }
}

fn format_csv_row(cells: &[&str], safe: bool) -> String {
    cells
        .iter()
        .map(|c| csv_field(c, safe))
        .collect::<Vec<_>>()
        .join(",")
}

pub(crate) fn do_table(rest: &str) -> String {
    let mut lines = rest.split('\n');
    let header = lines.next().unwrap_or("");
    let mut hp = header.split('\t');
    let sort_col = hp.next().unwrap_or("").trim();
    let desc = hp.next().unwrap_or("asc").trim().eq_ignore_ascii_case("desc");
    let filter_col = hp.next().unwrap_or("").trim();
    let filter_val = hp.next().unwrap_or("").trim();
    let query_lower = hp.next().unwrap_or("").trim().to_lowercase();
    let limit = hp
        .next()
        .and_then(|s| s.trim().parse::<usize>().ok())
        .unwrap_or(0);
    let emit_csv = hp.next().unwrap_or("0").trim() == "1";
    let safe_csv = hp.next().unwrap_or("1").trim() != "0";

    let terms: Vec<&str> = query_lower
        .split_whitespace()
        .filter(|s| !s.is_empty())
        .take(8)
        .collect();

    let mut headers: Vec<&str> = Vec::new();
    let mut rows: Vec<(usize, Vec<&str>)> = Vec::new();

    for line in lines {
        if let Some(h) = line.strip_prefix("HDR\t") {
            headers = h.split('\t').collect();
        } else if let Some(r) = line.strip_prefix("ROW\t") {
            let mut parts = r.split('\t');
            let Some(idx_s) = parts.next() else { continue };
            let Ok(idx) = idx_s.parse::<usize>() else { continue };
            rows.push((idx, parts.collect()));
        }
    }

    let total_rows = rows.len();
    let sort_idx = if sort_col.is_empty() {
        None
    } else {
        headers.iter().position(|h| h.eq_ignore_ascii_case(sort_col))
    };
    let filter_idx = if filter_col.is_empty() {
        None
    } else {
        headers.iter().position(|h| h.eq_ignore_ascii_case(filter_col))
    };

    let mut matched: Vec<(usize, Vec<&str>)> = rows
        .into_iter()
        .filter(|(_, cells)| {
            if let Some(fi) = filter_idx {
                if !filter_val.is_empty() {
                    let cell = cells.get(fi).copied().unwrap_or("");
                    if !cell.eq_ignore_ascii_case(filter_val) {
                        return false;
                    }
                }
            }
            if !terms.is_empty() {
                let joined = cells.join(" ").to_lowercase();
                if !terms.iter().all(|t| term_match_score(t, &joined) > 0) {
                    return false;
                }
            }
            true
        })
        .collect();

    if let Some(si) = sort_idx {
        matched.sort_by(|a, b| {
            let ca = a.1.get(si).copied().unwrap_or("");
            let cb = b.1.get(si).copied().unwrap_or("");
            // Numbers before text: comparing a number as text here and as a number there has no total
            // order (9 < 10 < 1a < 9), and sort_by panics on that.
            let ord = match (parse_num(ca), parse_num(cb)) {
                (Some(na), Some(nb)) => na.cmp(&nb),
                (Some(_), None) => std::cmp::Ordering::Less,
                (None, Some(_)) => std::cmp::Ordering::Greater,
                _ => ca.to_lowercase().cmp(&cb.to_lowercase()),
            };
            let directed = if desc { ord.reverse() } else { ord };
            directed.then_with(|| a.0.cmp(&b.0))
        });
    }

    if limit > 0 {
        matched.truncate(limit);
    }

    let mut out = Vec::with_capacity(1 + matched.len() + if emit_csv { matched.len() + 1 } else { 0 });
    out.push(format!("META\t{}\t{}", total_rows, matched.len()));
    for (idx, _) in &matched {
        out.push(format!("IDX\t{}", idx));
    }
    if emit_csv {
        out.push(format!("CSV\t{}", format_csv_row(&headers, safe_csv)));
        for (_, cells) in &matched {
            out.push(format!("CSV\t{}", format_csv_row(cells, safe_csv)));
        }
    }
    out.join("\n")
}


pub(crate) fn exec(input: &str) -> String {
    let (m, rest) = match input.split_once('\n') {
        Some((m, r)) => (m, r),
        None => (input, ""),
    };
    if m != "TABLE" {
        return "ERR\tunknown_command\tUnknown table engine mode.".to_string();
    }
    do_table(rest)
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
    fn filters_sorts_numerically_and_exports_safe_csv() {
        let raw = concat!(
            "TABLE\n",
            "amount\tdesc\t\t\t\t0\t1\t1\n",
            "HDR\tname\tamount\tshare\tnote\n",
            "ROW\t0\tAlpha\t$90\t2.1%\t=SUM(A1)\n",
            "ROW\t1\tBeta\t$1,200\t12.5%\t-42\n",
            "ROW\t2\tGamma\t$350\t5.0%\thello, \"world\"\n",
        );
        let out = exec(raw);
        let lines: Vec<&str> = out.lines().collect();
        assert_eq!(lines[0], "META\t3\t3", "{out}");
        assert_eq!(&lines[1..4], &["IDX\t1", "IDX\t2", "IDX\t0"], "{out}");
        assert_eq!(lines[5], "CSV\tBeta,\"$1,200\",12.5%,-42");
        assert_eq!(lines[6], "CSV\tGamma,$350,5.0%,\"hello, \"\"world\"\"\"");
        assert_eq!(lines[7], "CSV\tAlpha,$90,2.1%,'=SUM(A1)");
    }

    #[test]
    fn sorts_a_column_that_mixes_numbers_and_text() {
        let mut raw = String::from("TABLE\nv\tasc\t\t\t\t0\t0\t1\nHDR\tv\n");
        for i in 0..240usize {
            let n = (i * 97) % 211;
            let v = if i % 3 == 0 { format!("{n}{}", (b'a' + (i % 6) as u8) as char) } else { n.to_string() };
            raw.push_str(&format!("ROW\t{i}\t{v}\n"));
        }
        let out = exec(raw.trim_end());
        assert!(out.starts_with("META\t240\t240"), "{out}");
        let small = exec("TABLE\nv\tasc\t\t\t\t0\t0\t1\nHDR\tv\nROW\t0\t1a\nROW\t1\t10\nROW\t2\tNULL\nROW\t3\t9");
        assert_eq!(small, "META\t4\t4\nIDX\t3\nIDX\t1\nIDX\t0\nIDX\t2");
    }
}
