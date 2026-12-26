// First line is the command. Remaining lines are the caller's available routes.
fn resolve(input: &str) -> usize {
    let mut lines = input.lines();
    let Some(first) = lines.next() else { return 0 };
    let mut words = first.split_ascii_whitespace();
    if words.clone().next() == Some("dovre") { words.next(); }
    if words.clone().next().is_none() { return 0; }
    lines.position(|route| {
        let mut args = words.clone();
        for token in route.split_ascii_whitespace() {
            let Some(arg) = args.next() else { return false };
            let matches = match token {
                "<id>" => arg.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'),
                "<limit>" => !arg.starts_with('0') && arg.bytes().all(|b| b.is_ascii_digit())
                    && matches!(arg.parse::<u8>(), Ok(1..=100)),
                _ => token == arg,
            };
            if !matches { return false; }
        }
        args.next().is_none()
    }).map_or(0, |n| n+1)
}

#[cfg(not(target_arch="wasm32"))]
fn main() {
    let input = std::io::read_to_string(std::io::stdin()).unwrap();
    println!("{}", resolve(&input));
}

#[cfg(target_arch="wasm32")]
mod wasm {
    use std::cell::RefCell;
    thread_local! { static BUF: RefCell<[u8;8192]> = const { RefCell::new([0;8192]) }; }
    #[no_mangle]
    pub extern "C" fn buffer() -> *mut u8 {
        BUF.with(|b| b.borrow_mut().as_mut_ptr())
    }
    #[no_mangle]
    pub extern "C" fn lookup(len: usize) -> usize {
        BUF.with(|b| b.borrow().get(..len).and_then(|s| std::str::from_utf8(s).ok())
            .map_or(0, super::resolve))
    }
}
