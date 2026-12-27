// Shared pure-std growable Wasm attachment ABI for standalone canary pack engines (#723).
//
// Usage in any pack's `engine.rs`:
//   #[path = "../wasm_abi.rs"]
//   mod wasm_abi;
//   fn exec(input: &str) -> String { ... }
//   wasm_abi::export_wasm_attachment!(exec);

#[cfg(target_arch = "wasm32")]
pub mod abi {
    use std::cell::RefCell;

    pub const MAX_BYTES: usize = 2 * 1024 * 1024;
    pub const SHRINK_THRESHOLD: usize = 65536;

    thread_local! {
        static IN_BUF: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
        static OUT_BUF: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }

    pub fn truncate_utf8(s: &str, max_bytes: usize) -> &[u8] {
        if s.len() <= max_bytes {
            return s.as_bytes();
        }
        let mut end = max_bytes;
        while end > 0 && !s.is_char_boundary(end) {
            end -= 1;
        }
        &s.as_bytes()[..end]
    }

    pub fn input_buf(len: usize) -> *mut u8 {
        if len > MAX_BYTES {
            return core::ptr::null_mut();
        }
        IN_BUF.with(|b| {
            let mut buf = b.borrow_mut();
            buf.resize(len, 0);
            buf.as_mut_ptr()
        })
    }

    pub fn run(len: usize, handler: fn(&str) -> String) -> usize {
        let out = IN_BUF.with(|b| {
            let mut buf = b.borrow_mut();
            let res = match buf.get(..len).and_then(|s| std::str::from_utf8(s).ok()) {
                Some(input) => handler(input),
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

    pub fn output_ptr() -> *const u8 {
        OUT_BUF.with(|b| b.borrow().as_ptr())
    }
}

#[cfg(target_arch = "wasm32")]
macro_rules! export_wasm_attachment {
    ($handler:path) => {
        #[no_mangle]
        pub extern "C" fn max_capacity() -> usize {
            wasm_abi::abi::MAX_BYTES
        }
        #[no_mangle]
        pub extern "C" fn input_buf(len: usize) -> *mut u8 {
            wasm_abi::abi::input_buf(len)
        }
        #[no_mangle]
        pub extern "C" fn run(len: usize) -> usize {
            wasm_abi::abi::run(len, $handler)
        }
        #[no_mangle]
        pub extern "C" fn output_ptr() -> *const u8 {
            wasm_abi::abi::output_ptr()
        }
    };
}

#[cfg(not(target_arch = "wasm32"))]
#[allow(unused_macros)]
macro_rules! export_wasm_attachment {
    ($handler:path) => {};
}

#[allow(unused_imports)]
pub(crate) use export_wasm_attachment;
