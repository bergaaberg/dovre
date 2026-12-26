// Dovre 2.0 Canary command engine (pure std Rust, native CLI + wasm32-unknown-unknown).
//
// Input protocol (newline-separated UTF-8):
//   Line 1: mode ("RESOLVE" | "COMPLETE")
//   Line 2: raw user input (single line, max 256 bytes for RESOLVE)
//   Lines 3+: serialized operations:
//     OP\t<id>\t<command>\t<R|W>\t<param_specs>
//   where param_specs is comma-separated:
//     pos:<name>:<kind>[:<constraint>]
//     flag:<--flag>:<name>:<kind>[:<constraint>]:<opt|req>
//
// Output protocol (UTF-8):
//   RESOLVE ok:  OK\t<op_index>\t<canonical_command>[\t<name>=<value>...]
//   RESOLVE err: ERR\t<code>\t<message>
//   COMPLETE:    C\t<completion> (one per line, empty when none)

#[path = "resolve/complete.rs"]
mod complete;
#[path = "resolve/dispatch.rs"]
mod dispatch;
#[path = "resolve/schema.rs"]
mod schema;

fn exec(input: &str) -> String {
    let mut lines = input.split('\n');
    let mode = lines.next().unwrap_or("");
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
    match mode {
        "RESOLVE" => dispatch::do_resolve(raw, &ops),
        "COMPLETE" => complete::do_complete(raw, &ops),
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
    const CAP: usize = 32768;
    thread_local! {
        static BUF: RefCell<[u8; CAP]> = const { RefCell::new([0; CAP]) };
    }
    #[no_mangle]
    pub extern "C" fn capacity() -> usize {
        CAP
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
            let bytes = out.as_bytes();
            let n = bytes.len().min(CAP);
            buf[..n].copy_from_slice(&bytes[..n]);
            n
        })
    }
}
