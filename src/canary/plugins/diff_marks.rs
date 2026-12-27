// Word-level inline diff mark computation with UTF-16 offsets for JS rendering.

pub(crate) struct RawDiffLine {
    pub(crate) file_idx: usize,
    pub(crate) kind: &'static str,
    pub(crate) old_line: Option<usize>,
    pub(crate) new_line: Option<usize>,
    pub(crate) text: String,
    pub(crate) mark: Option<(usize, usize)>,
}

fn is_word_char(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

fn utf16_offset(chars: &[char], char_idx: usize) -> usize {
    chars[..char_idx].iter().map(|c| c.len_utf16()).sum()
}

fn pair_marks(old_text: &str, new_text: &str) -> (Option<(usize, usize)>, Option<(usize, usize)>) {
    if old_text == new_text {
        return (None, None);
    }
    let a: Vec<char> = old_text.chars().collect();
    let b: Vec<char> = new_text.chars().collect();
    let min_len = a.len().min(b.len());

    let mut pref = 0usize;
    while pref < min_len && a[pref] == b[pref] {
        pref += 1;
    }

    let mut suff = 0usize;
    while suff < min_len - pref && a[a.len() - 1 - suff] == b[b.len() - 1 - suff] {
        suff += 1;
    }

    // Require some unchanged prefix or suffix before snapping to avoid highlighting whole replacements.
    if pref == 0 && suff == 0 {
        return (None, None);
    }

    // Snap common prefix back to word start when splitting inside an identifier/word.
    if pref > 0
        && ((pref < a.len() && is_word_char(a[pref]))
            || (pref < b.len() && is_word_char(b[pref])))
        && is_word_char(a[pref - 1])
    {
        while pref > 0 && is_word_char(a[pref - 1]) {
            pref -= 1;
        }
    }

    // Snap common suffix forward (shrink suff) when splitting inside an identifier/word.
    if suff > 0
        && pref + suff < a.len()
        && pref + suff < b.len()
        && is_word_char(a[a.len() - suff])
        && (is_word_char(a[a.len() - suff - 1]) || is_word_char(b[b.len() - suff - 1]))
    {
        while suff > 0 && is_word_char(a[a.len() - suff]) {
            suff -= 1;
        }
    }

    if pref == 0 && suff == 0 {
        return (None, None);
    }

    let a_end = a.len().saturating_sub(suff);
    let b_end = b.len().saturating_sub(suff);
    let a_mark = if a_end > pref {
        Some((utf16_offset(&a, pref), utf16_offset(&a, a_end)))
    } else {
        None
    };
    let b_mark = if b_end > pref {
        Some((utf16_offset(&b, pref), utf16_offset(&b, b_end)))
    } else {
        None
    };
    (a_mark, b_mark)
}

pub(crate) fn compute_word_marks(lines: &mut [RawDiffLine]) {
    let mut i = 0usize;
    while i < lines.len() {
        if lines[i].kind != "del" {
            i += 1;
            continue;
        }
        let file_idx = lines[i].file_idx;
        let del_start = i;
        while i < lines.len() && lines[i].file_idx == file_idx && lines[i].kind == "del" {
            i += 1;
        }
        let del_end = i;
        let add_start = i;
        while i < lines.len() && lines[i].file_idx == file_idx && lines[i].kind == "add" {
            i += 1;
        }
        let add_end = i;
        let del_len = del_end - del_start;
        let add_len = add_end - add_start;
        if del_len > 0 && add_len > 0 && del_len <= 20 && add_len <= 20 {
            let pairs = del_len.min(add_len);
            for k in 0..pairs {
                let (m_del, m_add) = pair_marks(&lines[del_start + k].text, &lines[add_start + k].text);
                lines[del_start + k].mark = m_del;
                lines[add_start + k].mark = m_add;
            }
        }
    }
}
