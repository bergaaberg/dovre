use crate::schema::{OpSpec, ParamSpec};

pub(crate) fn do_complete(raw: &str, ops: &[OpSpec]) -> String {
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
