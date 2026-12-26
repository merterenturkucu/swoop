use std::sync::OnceLock;
use windows::Win32::System::Performance::{QueryPerformanceCounter, QueryPerformanceFrequency};

/// QPC in 100 ns units. Screen frames, audio packets and input events all use this clock.
pub fn now() -> i64 {
    static FREQ: OnceLock<i64> = OnceLock::new();
    let freq = *FREQ.get_or_init(|| {
        let mut f = 0;
        unsafe { QueryPerformanceFrequency(&mut f).ok() };
        f.max(1)
    });
    let mut c = 0;
    unsafe { QueryPerformanceCounter(&mut c).ok() };
    ((c as i128 * 10_000_000) / freq as i128) as i64
}
