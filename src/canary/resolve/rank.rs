// Deterministic viewer-scoped deduplication and priority ranking (RANK mode).
//
// Input (after "RANK\n"):
//   Line 1: <kind_group>\t<viewer_lower_or_empty>\t<limit>\t<allowed_kinds_csv_or_star>
//   Lines 2+: ITEM\t<idx>\t<kind>\t<priority>\t<timestamp>\t<id>\t<dedupe_key>\t<item_viewer>
// Output:
//   OUT\t<idx>\t<dedupe_key>

use std::cmp::Ordering;
use std::collections::HashMap;

struct RankEntry<'a> {
    idx: usize,
    kind_rank: u8,
    priority: i64,
    timestamp: i64,
    id: &'a str,
    dedupe_key: &'a str,
}

fn attention_rank(kind: &str) -> u8 {
    match kind {
        "blocked_agent" => 0,
        "pending_decision" => 1,
        "failed_checks" => 2,
        "review_requested" => 3,
        "active_work" => 4,
        _ => 99,
    }
}

fn visible_to(item_viewer: &str, active_viewer: &str) -> bool {
    let owner = item_viewer.trim();
    if owner.is_empty() {
        return true;
    }
    !active_viewer.is_empty() && owner.eq_ignore_ascii_case(active_viewer)
}

fn cmp_entries(group: &str, a: &RankEntry<'_>, b: &RankEntry<'_>) -> Ordering {
    match group {
        "attention" => a
            .kind_rank
            .cmp(&b.kind_rank)
            .then_with(|| a.priority.cmp(&b.priority))
            .then_with(|| b.timestamp.cmp(&a.timestamp))
            .then_with(|| a.id.cmp(b.id)),
        "agenda" => a.timestamp.cmp(&b.timestamp).then_with(|| a.id.cmp(b.id)),
        _ => b.timestamp.cmp(&a.timestamp).then_with(|| a.id.cmp(b.id)),
    }
}

pub(crate) fn do_rank(rest: &str) -> String {
    let mut lines = rest.split('\n');
    let header = lines.next().unwrap_or("");
    let mut hparts = header.split('\t');
    let group = hparts.next().unwrap_or("attention");
    let viewer = hparts.next().unwrap_or("").trim().to_lowercase();
    let limit = hparts
        .next()
        .and_then(|s| s.trim().parse::<usize>().ok())
        .unwrap_or(0);
    let allowed_raw = hparts.next().unwrap_or("*").trim();
    let filter_kinds: Option<Vec<&str>> = if allowed_raw.is_empty() || allowed_raw == "*" {
        None
    } else {
        Some(allowed_raw.split(',').filter(|s| !s.is_empty()).collect())
    };

    let mut best: HashMap<&str, RankEntry<'_>> = HashMap::new();
    for line in lines {
        if !line.starts_with("ITEM\t") {
            continue;
        }
        let mut parts = line.splitn(8, '\t');
        let _tag = parts.next();
        let Some(idx_s) = parts.next() else { continue };
        let Ok(idx) = idx_s.parse::<usize>() else { continue };
        let kind = parts.next().unwrap_or("");
        let priority = parts
            .next()
            .and_then(|s| s.trim().parse::<i64>().ok())
            .unwrap_or(100);
        let timestamp = parts
            .next()
            .and_then(|s| s.trim().parse::<i64>().ok())
            .unwrap_or(0);
        let id = parts.next().unwrap_or("");
        let raw_key = parts.next().unwrap_or("");
        let item_viewer = parts.next().unwrap_or("");

        if !visible_to(item_viewer, &viewer) {
            continue;
        }
        if group == "attention" {
            if let Some(allowed) = &filter_kinds {
                if !allowed.iter().any(|k| *k == kind) {
                    continue;
                }
            }
        }

        let key = if raw_key.is_empty() { id } else { raw_key };
        let entry = RankEntry {
            idx,
            kind_rank: attention_rank(kind),
            priority,
            timestamp,
            id,
            dedupe_key: key,
        };
        match best.get(key) {
            None => {
                best.insert(key, entry);
            }
            Some(prev) => {
                if cmp_entries(group, &entry, prev) == Ordering::Less {
                    best.insert(key, entry);
                }
            }
        }
    }

    let mut winners: Vec<RankEntry<'_>> = best.into_values().collect();
    winners.sort_by(|a, b| cmp_entries(group, a, b));
    if limit > 0 {
        winners.truncate(limit);
    }

    winners
        .into_iter()
        .map(|e| format!("OUT\t{}\t{}", e.idx, e.dedupe_key))
        .collect::<Vec<_>>()
        .join("\n")
}
