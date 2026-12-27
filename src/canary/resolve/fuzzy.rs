// Bounded Damerau-Levenshtein (OSA), subsequence check, and command typo suggestions.

pub(crate) fn damerau_levenshtein(a: &str, b: &str, max_dist: usize) -> Option<usize> {
    let ac: Vec<char> = a.chars().collect();
    let bc: Vec<char> = b.chars().collect();
    let m = ac.len();
    let n = bc.len();
    if m.abs_diff(n) > max_dist {
        return None;
    }
    if m == 0 {
        return Some(n);
    }
    if n == 0 {
        return Some(m);
    }

    let mut prev2 = vec![0usize; n + 1];
    let mut prev1: Vec<usize> = (0..=n).collect();
    let mut curr = vec![0usize; n + 1];

    for i in 1..=m {
        curr[0] = i;
        let mut row_min = curr[0];
        for j in 1..=n {
            let cost = usize::from(ac[i - 1] != bc[j - 1]);
            let mut best = (prev1[j] + 1)
                .min(curr[j - 1] + 1)
                .min(prev1[j - 1] + cost);
            if i > 1 && j > 1 && ac[i - 1] == bc[j - 2] && ac[i - 2] == bc[j - 1] {
                best = best.min(prev2[j - 2] + 1);
            }
            curr[j] = best;
            if best < row_min {
                row_min = best;
            }
        }
        if row_min > max_dist {
            return None;
        }
        std::mem::swap(&mut prev2, &mut prev1);
        std::mem::swap(&mut prev1, &mut curr);
    }

    let dist = prev1[n];
    (dist <= max_dist).then_some(dist)
}

#[allow(dead_code)]
pub(crate) fn is_subsequence(needle: &str, haystack: &str) -> bool {
    let mut hay = haystack.chars();
    for ch in needle.chars() {
        if !hay.any(|c| c == ch) {
            return false;
        }
    }
    true
}

pub(crate) fn term_match_score(term: &str, text_lower: &str) -> u32 {
    if term.is_empty() || text_lower.is_empty() {
        return 0;
    }
    let term_len = term.chars().count();
    let max_dist = if term_len >= 7 {
        2
    } else if term_len >= 4 {
        1
    } else {
        0
    };

    let mut best = 0u32;
    for word in text_lower.split(|c: char| !c.is_alphanumeric()) {
        if word.is_empty() {
            continue;
        }
        if word == term {
            return 100;
        }
        if word.starts_with(term) {
            best = best.max(75);
            continue;
        }
        if max_dist > 0 && word.chars().count() >= 3 {
            if let Some(d) = damerau_levenshtein(term, word, max_dist) {
                let s = if d == 1 { 35 } else { 20 };
                best = best.max(s);
            }
        }
    }
    if best < 55 && text_lower.contains(term) {
        return 55;
    }
    best
}

#[allow(dead_code)]
pub(crate) fn suggest_command<'a>(
    raw_words: &[&str],
    commands: impl Iterator<Item = &'a str>,
) -> Option<String> {
    if raw_words.is_empty() {
        return None;
    }
    let input_full = raw_words.join(" ").to_lowercase();
    let mut best: Option<(usize, usize, usize, String)> = None;

    for cmd in commands {
        let cmd_words = cmd.split_ascii_whitespace().count();
        let word_diff = raw_words.len().abs_diff(cmd_words);
        let mut candidate_dist: Option<(usize, usize, usize)> = None;

        if let Some(d) = damerau_levenshtein(&input_full, cmd, 2) {
            let max_len = input_full.chars().count().max(cmd.chars().count());
            if d > 0 && d * 3 <= max_len && (cmd.chars().count() >= 3 || d == 1) {
                candidate_dist = Some((d, word_diff, max_len));
            }
        }

        if raw_words.len() > cmd_words && cmd_words > 0 {
            let prefix = raw_words[..cmd_words].join(" ").to_lowercase();
            if let Some(d) = damerau_levenshtein(&prefix, cmd, 2) {
                let max_len = prefix.chars().count().max(cmd.chars().count());
                if d > 0 && d * 3 <= max_len && (cmd.chars().count() >= 3 || d == 1) {
                    let entry = (d, word_diff, max_len);
                    if candidate_dist.map_or(true, |prev| entry < prev) {
                        candidate_dist = Some(entry);
                    }
                }
            }
        }

        if let Some((d, wd, max_len)) = candidate_dist {
            let replace = match &best {
                None => true,
                Some((bd, bwd, bl, bc)) => (d, wd, max_len, cmd) < (*bd, *bwd, *bl, bc.as_str()),
            };
            if replace {
                best = Some((d, wd, max_len, cmd.to_string()));
            }
        }
    }

    best.map(|(_, _, _, cmd)| cmd)
}
