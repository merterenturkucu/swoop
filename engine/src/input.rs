//! Cursor path, clicks, wheel and shortcuts. Typed characters are never stored, only "is typing".
use crate::clock;
use serde::Serialize;
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::thread::JoinHandle;
use windows::Win32::Foundation::*;
use windows::Win32::Graphics::Gdi::DeleteObject;
use windows::Win32::Media::{timeBeginPeriod, timeEndPeriod};
use windows::Win32::System::LibraryLoader::GetModuleHandleW;
use windows::Win32::System::Threading::GetCurrentThreadId;
use windows::Win32::UI::Input::KeyboardAndMouse::*;
use windows::Win32::UI::WindowsAndMessaging::*;

#[derive(Clone, Debug, PartialEq)]
pub struct Sample {
    pub t: i64,
    pub x: i32,
    pub y: i32,
    pub state: &'static str,
    pub cursor: &'static str,
    pub typing: bool,
    pub click: Option<&'static str>,
}

#[derive(Clone, Serialize)]
pub struct Wheel {
    pub t: i64,
    pub rotation: i32,
    pub x: i32,
    pub y: i32,
}

#[derive(Default)]
pub struct Log {
    pub samples: Vec<Sample>,
    pub wheel: Vec<Wheel>,
    pub keys: Vec<(i64, String)>,
    held: Option<Sample>,
    typing_until: i64,
    cursor: Option<&'static str>,
    left: bool,
    right: bool,
}

impl Log {
    fn push(&mut self, s: Sample) {
        if let Some(last) = self.samples.last() {
            if s.click.is_none() && (Sample { t: last.t, click: last.click, ..s.clone() }) == *last {
                self.held = Some(s);
                return;
            }
        }
        // Close the still period, otherwise playback would drift slowly across it.
        if let Some(h) = self.held.take() {
            self.samples.push(Sample { click: None, ..h });
        }
        self.samples.push(s);
    }

    fn sample(&self, t: i64, x: i32, y: i32, click: Option<&'static str>) -> Sample {
        Sample {
            t,
            x,
            y,
            state: if self.left { "Clicked" } else if self.right { "RightClicked" } else { "Normal" },
            cursor: self.cursor.unwrap_or("arrow"),
            typing: t < self.typing_until,
            click,
        }
    }
}

static LOG: OnceLock<Mutex<Log>> = OnceLock::new();
fn log() -> std::sync::MutexGuard<'static, Log> {
    LOG.get_or_init(Default::default).lock().unwrap()
}

unsafe extern "system" fn mouse_hook(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    if code >= 0 {
        let m = &*(lp.0 as *const MSLLHOOKSTRUCT);
        let t = clock::now();
        let msg = wp.0 as u32;
        match msg {
            WM_LBUTTONDOWN | WM_LBUTTONUP | WM_RBUTTONDOWN | WM_RBUTTONUP => {
                let mut l = log();
                match msg {
                    WM_LBUTTONDOWN => l.left = true,
                    WM_LBUTTONUP => l.left = false,
                    WM_RBUTTONDOWN => l.right = true,
                    _ => l.right = false,
                }
                let click = match msg {
                    WM_LBUTTONDOWN => Some("left"),
                    WM_RBUTTONDOWN => Some("right"),
                    _ => None,
                };
                let s = l.sample(t, m.pt.x, m.pt.y, click);
                l.push(s);
            }
            WM_MOUSEWHEEL => {
                let delta = (m.mouseData >> 16) as i16 as i32;
                // Positive rotation means scrolling down.
                log().wheel.push(Wheel { t, rotation: -delta.signum() * (delta.abs() / 120).max(1), x: m.pt.x, y: m.pt.y });
            }
            _ => {}
        }
    }
    CallNextHookEx(None, code, wp, lp)
}

fn key_label(vk: u32) -> Option<String> {
    let named = match VIRTUAL_KEY(vk as u16) {
        VK_ESCAPE => "Esc",
        VK_TAB => "Tab",
        VK_RETURN => "Enter",
        VK_BACK => "Backspace",
        VK_SPACE => "Space",
        VK_HOME => "Home",
        VK_END => "End",
        VK_PRIOR => "PgUp",
        VK_NEXT => "PgDn",
        VK_INSERT => "Ins",
        VK_DELETE => "Del",
        VK_UP => "↑",
        VK_DOWN => "↓",
        VK_LEFT => "←",
        VK_RIGHT => "→",
        _ => "",
    };
    if !named.is_empty() {
        return Some(named.into());
    }
    if (0x70..=0x87).contains(&vk) {
        return Some(format!("F{}", vk - 0x6F));
    }
    // Follows the active keyboard layout, so Ç or Ş read correctly on a Turkish keyboard.
    let c = unsafe { MapVirtualKeyW(vk, MAPVK_VK_TO_CHAR) } & 0x7FFF_FFFF;
    char::from_u32(c).filter(|c| !c.is_control()).map(|c| c.to_uppercase().collect())
}

fn is_nav(vk: u32) -> bool {
    matches!(
        VIRTUAL_KEY(vk as u16),
        VK_ESCAPE | VK_TAB | VK_RETURN | VK_PRIOR | VK_NEXT | VK_DELETE
    ) || (0x70..=0x87).contains(&vk)
}

unsafe extern "system" fn key_hook(code: i32, wp: WPARAM, lp: LPARAM) -> LRESULT {
    if code >= 0 && (wp.0 as u32 == WM_KEYDOWN || wp.0 as u32 == WM_SYSKEYDOWN) {
        let vk = (*(lp.0 as *const KBDLLHOOKSTRUCT)).vkCode;
        let modifier = matches!(vk, 0x10..=0x12 | 0x5B | 0x5C | 0xA0..=0xA5);
        if !modifier {
            let down = |k: VIRTUAL_KEY| (GetAsyncKeyState(k.0 as i32) as u16 & 0x8000) != 0;
            let (ctrl, alt, shift, win) = (down(VK_CONTROL), down(VK_MENU), down(VK_SHIFT), down(VK_LWIN) || down(VK_RWIN));
            // AltGr arrives as Ctrl+Alt and types a character (@, €), so it is not a shortcut.
            let alt_gr = down(VK_RMENU) && ctrl;
            let shortcut = (ctrl || alt || win) && !alt_gr;
            let t = clock::now();
            let mut l = log();
            if shortcut || is_nav(vk) {
                if let Some(label) = key_label(vk) {
                    let mut parts = Vec::new();
                    if ctrl { parts.push("Ctrl".to_string()) }
                    if alt { parts.push("Alt".to_string()) }
                    if shift { parts.push("Shift".to_string()) }
                    if win { parts.push("Win".to_string()) }
                    parts.push(label);
                    let keys = parts.join(" + ");
                    if !l.keys.last().is_some_and(|(at, k)| *k == keys && t - at < 2_500_000) {
                        l.keys.push((t, keys));
                    }
                }
            } else {
                l.typing_until = t + 8_000_000;
            }
        }
    }
    CallNextHookEx(None, code, wp, lp)
}

/// Maps cursor handles to the shapes the editor can draw.
struct Shapes {
    known: HashMap<isize, &'static str>,
}

impl Shapes {
    fn new() -> Self {
        let mut known = HashMap::new();
        for (id, name) in [
            (IDC_ARROW, "arrow"), (IDC_IBEAM, "text"), (IDC_HAND, "pointer"), (IDC_WAIT, "wait"), (IDC_CROSS, "crosshair"),
            (IDC_SIZEWE, "ew-resize"), (IDC_SIZENS, "ns-resize"), (IDC_SIZEALL, "move"), (IDC_SIZENWSE, "move"), (IDC_SIZENESW, "move"),
        ] {
            if let Ok(h) = unsafe { LoadCursorW(None, id) } {
                known.insert(h.0 as isize, name);
            }
        }
        Self { known }
    }

    fn of(&mut self, h: HCURSOR) -> &'static str {
        *self.known.entry(h.0 as isize).or_insert_with(|| unsafe {
            // Apps such as browsers ship their own cursors; the hotspot tells the shape.
            let mut info = ICONINFO::default();
            if GetIconInfo(h.into(), &mut info).is_err() {
                return "arrow";
            }
            let _ = DeleteObject(info.hbmMask.into());
            let _ = DeleteObject(info.hbmColor.into());
            let (x, y) = (info.xHotspot as i32, info.yHotspot as i32);
            if y >= 8 && (x - y).abs() <= 6 { "text" } else if y <= 4 && x >= 4 { "pointer" } else { "arrow" }
        })
    }
}

pub struct Input {
    stop: Arc<AtomicBool>,
    hook_thread: Arc<AtomicU32>,
    threads: Vec<JoinHandle<()>>,
}

impl Input {
    pub fn start() -> Self {
        let stop = Arc::new(AtomicBool::new(false));
        let hook_thread = Arc::new(AtomicU32::new(0));
        let id = hook_thread.clone();
        let hooks = std::thread::spawn(move || unsafe {
            let module = GetModuleHandleW(None).unwrap_or_default();
            let mouse = SetWindowsHookExW(WH_MOUSE_LL, Some(mouse_hook), Some(module.into()), 0);
            let keys = SetWindowsHookExW(WH_KEYBOARD_LL, Some(key_hook), Some(module.into()), 0);
            id.store(GetCurrentThreadId(), Ordering::Release);
            let mut msg = MSG::default();
            while GetMessageW(&mut msg, None, 0, 0).as_bool() {}
            for h in [mouse, keys].into_iter().flatten() {
                let _ = UnhookWindowsHookEx(h);
            }
        });
        let s = stop.clone();
        let poll = std::thread::spawn(move || unsafe {
            timeBeginPeriod(1);
            let mut shapes = Shapes::new();
            while !s.load(Ordering::Relaxed) {
                let mut ci = CURSORINFO { cbSize: std::mem::size_of::<CURSORINFO>() as u32, ..Default::default() };
                if GetCursorInfo(&mut ci).is_ok() {
                    let t = clock::now();
                    let mut l = log();
                    if ci.flags == CURSOR_SHOWING {
                        l.cursor = Some(shapes.of(ci.hCursor));
                    } else if t < l.typing_until {
                        l.cursor = Some("text"); // Windows hides the pointer while typing
                    }
                    let sample = l.sample(t, ci.ptScreenPos.x, ci.ptScreenPos.y, None);
                    l.push(sample);
                }
                std::thread::sleep(std::time::Duration::from_millis(4));
            }
            timeEndPeriod(1);
        });
        Self { stop, hook_thread, threads: vec![hooks, poll] }
    }

    pub fn finish(self) -> Log {
        self.stop.store(true, Ordering::Relaxed);
        while self.hook_thread.load(Ordering::Acquire) == 0 {
            std::thread::yield_now();
        }
        unsafe {
            let _ = PostThreadMessageW(self.hook_thread.load(Ordering::Acquire), WM_QUIT, WPARAM(0), LPARAM(0));
        }
        for t in self.threads {
            let _ = t.join();
        }
        let mut l = std::mem::take(&mut *log());
        if let Some(h) = l.held.take() {
            l.samples.push(Sample { click: None, ..h });
        }
        l
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn still_periods_collapse_to_their_two_ends() {
        let mut l = Log::default();
        for t in 0..100 {
            let s = l.sample(t, 5, 5, None);
            l.push(s);
        }
        let s = l.sample(100, 9, 9, None);
        l.push(s);
        let got: Vec<_> = l.samples.iter().map(|s| (s.t, s.x)).collect();
        assert_eq!(got, [(0, 5), (99, 5), (100, 9)]);
    }

    #[test]
    fn a_click_is_kept_even_without_movement() {
        let mut l = Log::default();
        let a = l.sample(0, 1, 1, None);
        l.push(a);
        l.left = true;
        let b = l.sample(1, 1, 1, Some("left"));
        l.push(b);
        assert_eq!(l.samples.len(), 2);
    }
}
