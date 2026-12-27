// Pure Rust Tasks query, privacy, stage classification, and sorting engine (TASKS mode).
// Matches src/canary/tasks/model.ts 1:1.
//
// Input (after "TASKS\n"):
//   Line 1: <viewer_lower>\t<status>\t<kind>\t<stage>\t<sort>\t<limit_or_empty>\t<include_closed:0|1>
//   Lines 2+: T\t<idx>\t<id>\t<kind>\t<status>\t<priority>\t<due>\t<private:0|1>\t<created_by_lower>\t<updated_at>\t<run_status>\t<blocked:0|1>
// Output:
//   COUNTS\t<open>\t<review>\t<running>\t<ready>\t<blocked>\t<inbox>\t<done>\t<private>
//   ROW\t<idx>\t<stage>

fn is_open_status(status: &str) -> bool {
    status != "done" && status != "dropped"
}

fn stage_of(status: &str, run_status: &str, blocked: bool) -> &'static str {
    if !is_open_status(status) {
        return "done";
    }
    if run_status == "handed-off" {
        return "review";
    }
    if run_status == "running" || run_status == "starting" || status == "doing" {
        return "running";
    }
    if blocked || status == "waiting" {
        return "blocked";
    }
    if status == "inbox" {
        return "inbox";
    }
    "ready"
}

fn stage_rank(stage: &str) -> u8 {
    match stage {
        "review" => 0,
        "running" => 1,
        "ready" => 2,
        "blocked" => 3,
        "inbox" => 4,
        "done" => 5,
        _ => 6,
    }
}

fn priority_rank(priority: &str) -> u8 {
    match priority {
        "urgent" => 0,
        "high" => 1,
        "normal" => 2,
        "low" => 3,
        _ => 4,
    }
}

struct TaskEntry<'a> {
    idx: usize,
    id: i64,
    stage: &'static str,
    priority: &'a str,
    due: &'a str,
    updated_at: i64,
}

pub(crate) fn do_tasks(rest: &str) -> String {
    let mut lines = rest.split('\n');
    let header = lines.next().unwrap_or("");
    let mut hp = header.split('\t');
    let viewer = hp.next().unwrap_or("").trim().to_lowercase();
    let f_status = hp.next().unwrap_or("").trim();
    let f_kind = hp.next().unwrap_or("").trim();
    let f_stage = hp.next().unwrap_or("").trim();
    let sort = hp.next().unwrap_or("priority").trim();
    let limit_raw = hp.next().unwrap_or("").trim();
    let limit: Option<usize> = if limit_raw.is_empty() {
        None
    } else {
        limit_raw.parse::<usize>().ok()
    };
    let include_closed = hp.next().unwrap_or("0").trim() == "1";

    let show_closed =
        include_closed || f_status == "done" || f_status == "dropped" || f_stage == "done";

    let mut c_open = 0usize;
    let mut c_review = 0usize;
    let mut c_running = 0usize;
    let mut c_ready = 0usize;
    let mut c_blocked = 0usize;
    let mut c_inbox = 0usize;
    let mut c_done = 0usize;
    let mut c_private = 0usize;

    let mut matched: Vec<TaskEntry<'_>> = Vec::new();

    for line in lines {
        if !line.starts_with("T\t") {
            continue;
        }
        let parts: Vec<&str> = line.split('\t').collect();
        if parts.len() < 12 {
            continue;
        }
        let Ok(idx) = parts[1].parse::<usize>() else { continue };
        let id = parts[2].parse::<i64>().unwrap_or(0);
        let kind = parts[3];
        let status = parts[4];
        let priority = parts[5];
        let due = parts[6];
        let is_private = parts[7] == "1";
        let created_by = parts[8].trim();
        let updated_at = parts[9].parse::<i64>().unwrap_or(0);
        let run_status = parts[10];
        let blocked = parts[11] == "1";

        if is_private && !created_by.eq_ignore_ascii_case(&viewer) {
            continue;
        }

        let open = is_open_status(status);
        let stage = stage_of(status, run_status, blocked);
        if open {
            c_open += 1;
        }
        if is_private {
            c_private += 1;
        }
        match stage {
            "review" => c_review += 1,
            "running" => c_running += 1,
            "ready" => c_ready += 1,
            "blocked" => c_blocked += 1,
            "inbox" => c_inbox += 1,
            "done" => c_done += 1,
            _ => {}
        }

        if !show_closed && !open {
            continue;
        }
        if !f_status.is_empty() && status != f_status {
            continue;
        }
        if !f_kind.is_empty() && kind != f_kind {
            continue;
        }
        if !f_stage.is_empty() && stage != f_stage {
            continue;
        }

        matched.push(TaskEntry {
            idx,
            id,
            stage,
            priority,
            due,
            updated_at,
        });
    }

    matched.sort_by(|a, b| {
        let ord = match sort {
            "due" => {
                let da = if a.due.is_empty() { "9999-99-99" } else { a.due };
                let db = if b.due.is_empty() { "9999-99-99" } else { b.due };
                da.cmp(db)
            }
            "stage" => stage_rank(a.stage).cmp(&stage_rank(b.stage)),
            "updated" => b.updated_at.cmp(&a.updated_at),
            _ => priority_rank(a.priority).cmp(&priority_rank(b.priority)),
        };
        ord.then_with(|| b.updated_at.cmp(&a.updated_at))
            .then_with(|| a.id.cmp(&b.id))
    });

    if let Some(n) = limit {
        matched.truncate(n);
    }

    let mut out = Vec::with_capacity(1 + matched.len());
    out.push(format!(
        "COUNTS\t{}\t{}\t{}\t{}\t{}\t{}\t{}\t{}",
        c_open, c_review, c_running, c_ready, c_blocked, c_inbox, c_done, c_private
    ));
    for m in matched {
        out.push(format!("ROW\t{}\t{}", m.idx, m.stage));
    }
    out.join("\n")
}
