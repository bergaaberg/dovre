// Dovre 2.0 lean command/search/rank microkernel (pure std Rust, native CLI + wasm32).
//
// Format parsers (markdown, diff, logs, table) and pack engines (tasks, db, parquet)
// live as standalone Wasm plugins under src/canary/plugins/ and src/canary/tasks/.
//
// Supported modes (Line 1):
//   RESOLVE   — command validation, typed args, typo hints, 1C write refusal
//   COMPLETE  — command / flag / enum tab completion
//   SEARCH    — cross-pack fuzzy search & snippet ranking
//   RANK      — viewer-scoped deduplication & priority ranking

#[path = "resolve/complete.rs"]
mod complete;
#[path = "resolve/dispatch.rs"]
mod dispatch;
#[path = "resolve/fuzzy.rs"]
mod fuzzy;
#[path = "resolve/rank.rs"]
mod rank;
#[path = "resolve/schema.rs"]
mod schema;
#[path = "resolve/search.rs"]
mod search;

#[cfg(test)]
#[path = "resolve/tests.rs"]
mod tests;

pub(crate) fn exec(input: &str) -> String {
    let (mode, rest) = match input.split_once('\n') {
        Some((m, r)) => (m, r),
        None => (input, ""),
    };
    match mode {
        "SEARCH" => search::do_search(rest),
        "RANK" => rank::do_rank(rest),
        "RESOLVE" | "COMPLETE" => {
            let mut lines = rest.split('\n');
            let raw = lines.next().unwrap_or("");
            let mut op_lines: Vec<&str> = Vec::new();
            let mut saw_op = false;
            for line in lines {
                if line.starts_with("OP\t") {
                    saw_op = true;
                    op_lines.push(line);
                } else if !saw_op {
                    return "ERR\tmultiline\tCommands must be a single line.".to_string();
                }
            }
            let ops = schema::parse_ops(op_lines.into_iter());
            if mode == "RESOLVE" {
                dispatch::do_resolve(raw, &ops)
            } else {
                complete::do_complete(raw, &ops)
            }
        }
        _ => "ERR\tunknown_command\tUnknown engine mode.".to_string(),
    }
}

#[cfg(not(target_arch = "wasm32"))]
fn main() {
    let input = std::io::read_to_string(std::io::stdin()).unwrap_or_default();
    let out = exec(&input);
    if !out.is_empty() {
        print!("{}", out);
    }
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use std::cell::RefCell;

    const LEGACY_CAP: usize = 32768;
    const MAX_BYTES: usize = 2 * 1024 * 1024;
    const SHRINK_THRESHOLD: usize = 65536;

    thread_local! {
        static BUF: RefCell<[u8; LEGACY_CAP]> = const { RefCell::new([0; LEGACY_CAP]) };
        static IN_BUF: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
        static OUT_BUF: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }

    fn truncate_utf8(s: &str, max_bytes: usize) -> &[u8] {
        if s.len() <= max_bytes {
            return s.as_bytes();
        }
        let mut end = max_bytes;
        while end > 0 && !s.is_char_boundary(end) {
            end -= 1;
        }
        &s.as_bytes()[..end]
    }

    #[no_mangle]
    pub extern "C" fn capacity() -> usize {
        LEGACY_CAP
    }

    #[no_mangle]
    pub extern "C" fn buffer() -> *mut u8 {
        BUF.with(|b| b.borrow_mut().as_mut_ptr())
    }

    #[no_mangle]
    pub extern "C" fn exec(len: usize) -> usize {
        BUF.with(|b| {
            let mut buf = b.borrow_mut();
            let out = match buf.get(..len).and_then(|s| std::str::from_utf8(s).ok()) {
                Some(input) => super::exec(input),
                None => "ERR\tinvalid_arg\tInput must be valid UTF-8.".to_string(),
            };
            let bytes = truncate_utf8(&out, LEGACY_CAP);
            let n = bytes.len();
            buf[..n].copy_from_slice(bytes);
            n
        })
    }

    #[no_mangle]
    pub extern "C" fn max_capacity() -> usize {
        MAX_BYTES
    }

    #[no_mangle]
    pub extern "C" fn input_buf(len: usize) -> *mut u8 {
        if len > MAX_BYTES {
            return core::ptr::null_mut();
        }
        IN_BUF.with(|b| {
            let mut buf = b.borrow_mut();
            buf.resize(len, 0);
            buf.as_mut_ptr()
        })
    }

    #[no_mangle]
    pub extern "C" fn run(len: usize) -> usize {
        let out = IN_BUF.with(|b| {
            let mut buf = b.borrow_mut();
            let res = match buf.get(..len).and_then(|s| std::str::from_utf8(s).ok()) {
                Some(input) => super::exec(input),
                None => "ERR\tinvalid_arg\tInput must be valid UTF-8.".to_string(),
            };
            if buf.capacity() > SHRINK_THRESHOLD {
                buf.clear();
                buf.shrink_to_fit();
            }
            res
        });
        OUT_BUF.with(|b| {
            let mut buf = b.borrow_mut();
            buf.clear();
            buf.extend_from_slice(truncate_utf8(&out, MAX_BYTES));
            let n = buf.len();
            if buf.capacity() > SHRINK_THRESHOLD && n < SHRINK_THRESHOLD / 2 {
                buf.shrink_to_fit();
            }
            n
        })
    }

    #[no_mangle]
    pub extern "C" fn output_ptr() -> *const u8 {
        OUT_BUF.with(|b| b.borrow().as_ptr())
    }
}
