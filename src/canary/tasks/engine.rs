// Standalone Wasm attachment for the Canary Tasks pack (#723).
// Compiled independently from core `resolve.wasm` -> `dist/canary/tasks.wasm`.
// Matches `src/canary/tasks/model.ts` 1:1.
//
// Input:
//   Line 1: TASKS
//   Line 2: <viewer_lower>\t<status>\t<kind>\t<stage>\t<sort>\t<limit_or_empty>\t<include_closed:0|1>
//   Lines 3+: T\t<idx>\t<id>\t<kind>\t<status>\t<priority>\t<due>\t<private:0|1>\t<created_by_lower>\t<updated_at>\t<run_status>\t<blocked:0|1>\t<rank_in_own_order>
// Output:
//   COUNTS\t<open>\t<review>\t<running>\t<ready>\t<blocked>\t<inbox>\t<done>\t<private>
//   ROW\t<idx>\t<stage>

#[path = "../wasm_abi.rs"]
mod wasm_abi;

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
    rank: i64,
}

pub(crate) fn exec(input: &str) -> String {
    let (mode, rest) = match input.split_once('\n') {
        Some((m, r)) => (m, r),
        None => (input, ""),
    };
    if mode != "TASKS" {
        return "ERR\tunknown_command\tUnknown tasks engine mode.".to_string();
    }
    do_tasks(rest)
}

fn do_tasks(rest: &str) -> String {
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
        let rank = parts.get(12).and_then(|p| p.parse::<i64>().ok()).unwrap_or(0);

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
            rank,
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
            "own" => a.rank.cmp(&b.rank),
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
    fn tasks_query_enforces_privacy_stages_filters_sorts_and_counts() {
        let payload = concat!(
            "TASKS\n",
            "alice@example.com\t\t\t\tpriority\t\t0\n",
            "T\t0\t1\ttask\tnext\tnormal\t2027-01-10\t0\talice@example.com\t100\t\t0\n",
            "T\t1\t2\tbug\tdoing\tlow\t2027-01-05\t0\talice@example.com\t200\t\t0\n",
            "T\t2\t3\ttask\tnext\turgent\t\t1\tbob@example.com\t300\t\t0\n",
            "T\t3\t4\ttask\tnext\thigh\t\t1\talice@example.com\t150\thanded-off\t0\n",
            "T\t4\t5\ttask\tdone\turgent\t\t0\talice@example.com\t500\t\t0\n",
        );
        let out = exec(payload);
        let lines: Vec<&str> = out.lines().collect();
        assert_eq!(lines[0], "COUNTS\t3\t1\t1\t1\t0\t0\t1\t1");
        assert_eq!(&lines[1..], &["ROW\t3\treview", "ROW\t0\tready", "ROW\t1\trunning"]);

        let due_out = exec(&payload.replace("\tpriority\t\t0\n", "\tdue\t2\n"));
        assert_eq!(&due_out.lines().collect::<Vec<_>>()[1..], &["ROW\t1\trunning", "ROW\t0\tready"]);

        let own = payload
            .replace("\tpriority\t\t0\n", "\town\t\t0\n")
            .replace("\t100\t\t0\n", "\t100\t\t0\t2\n")
            .replace("\t150\thanded-off\t0\n", "\t150\thanded-off\t0\t1\n");
        assert_eq!(&exec(&own).lines().collect::<Vec<_>>()[1..], &["ROW\t1\trunning", "ROW\t3\treview", "ROW\t0\tready"]);

        let closed_out = exec(&payload.replace("\tpriority\t\t0\n", "\tupdated\t\t1\n"));
        assert_eq!(closed_out.lines().nth(1), Some("ROW\t4\tdone"));
    }

    #[test]
    fn rejects_unknown_mode() {
        assert!(exec("OTHER\n").starts_with("ERR\tunknown_command\t"));
    }
}
