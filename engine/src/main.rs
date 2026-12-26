//! swoop-engine: records screen, sound and pointer on one clock.
//!
//!   swoop-engine mics              prints the microphones as JSON
//!   swoop-engine record <json>     prepares, prints {"event":"ready"}, then reads commands from stdin:
//!                                  go | stop | discard   (end of input counts as stop)
mod audio;
mod capture;
mod clock;
mod encoder;
mod input;

use capture::{fit, Capture, Rect, Target};
use encoder::{Encoder, AUDIO_RATE};
use serde::Deserialize;
use serde_json::{json, Value};
use std::io::{BufRead, Write};
use std::path::PathBuf;
use std::sync::atomic::{AtomicI64, Ordering};
use std::sync::mpsc::{channel, Receiver, TryRecvError};
use std::sync::Arc;
use std::time::Duration;
use windows::Win32::Foundation::{HWND, RECT};
use windows::Win32::Media::MediaFoundation::{MFStartup, MFSTARTUP_FULL, MF_VERSION};
use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
use windows::Win32::UI::HiDpi::{SetProcessDpiAwarenessContext, DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2};

type Res<T> = Result<T, Box<dyn std::error::Error>>;

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Request {
    dir: PathBuf,
    #[serde(default = "sixty")]
    fps: u32,
    /// Physical desktop pixels.
    area: Option<[i32; 4]>,
    window: Option<i64>,
    #[serde(default)]
    system_audio: bool,
    mic: Option<String>,
}

/// Starts and stops recording in the app (electron/main.js), so it is left out of the key log.
const RECORD_SHORTCUT: &str = "Ctrl + Shift + F9";

fn sixty() -> u32 {
    60
}

fn emit(v: Value) {
    let mut out = std::io::stdout().lock();
    let _ = writeln!(out, "{v}");
    let _ = out.flush();
}

fn main() {
    unsafe {
        let _ = SetProcessDpiAwarenessContext(DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2);
        let _ = RoInitialize(RO_INIT_MULTITHREADED);
    }
    let args: Vec<String> = std::env::args().collect();
    let result = match args.get(1).map(String::as_str) {
        Some("mics") => audio::list_mics().map(|m| emit(json!(m))).map_err(Into::into),
        Some("record") => args.get(2).ok_or("missing request".into()).and_then(|a| record(a)),
        _ => Err("usage: swoop-engine mics | record <json>".into()),
    };
    if let Err(e) = result {
        emit(json!({ "event": "error", "message": e.to_string() }));
        std::process::exit(1);
    }
}

fn commands() -> Receiver<String> {
    let (tx, rx) = channel();
    std::thread::spawn(move || {
        for line in std::io::stdin().lock().lines().map_while(Result::ok) {
            if tx.send(line.trim().to_string()).is_err() {
                return;
            }
        }
        // The app went away: keep what was recorded.
        let _ = tx.send("stop".into());
    });
    rx
}

fn record(request: &str) -> Res<()> {
    let req: Request = serde_json::from_str(request)?;
    let fps = req.fps.clamp(10, 240);
    unsafe { MFStartup(MF_VERSION, MFSTARTUP_FULL)? };
    let target = match (req.window, req.area) {
        (Some(h), _) => Target::Window(HWND(h as isize as *mut _)),
        (None, Some([x, y, w, h])) => Target::screen(Rect { x, y, w, h }).ok_or("area-unavailable")?,
        _ => return Err("no target".into()),
    };
    let start = target.bounds().ok_or("window-unavailable")?;
    let out = ((start.w & !1).max(16), (start.h & !1).max(16));

    std::fs::create_dir_all(&req.dir)?;
    let video_path = req.dir.join("swoop_recording.mp4");
    let (gpu, cfg) = encoder::choose(out.0 as u32, out.1 as u32, fps, &req.dir)?;
    let mut capture = Capture::new(&gpu, &target)?;

    let origin = Arc::new(AtomicI64::new(0));
    let request = audio::AudioRequest { system: req.system_audio, mic: req.mic.clone() };
    let (mut sound, failed) = audio::Audio::start(&request, origin.clone());
    let mut enc = Encoder::new(&gpu, &video_path, cfg, sound.active())?;
    let encoder_name = enc.encoder_name();

    let rx = commands();
    emit(json!({ "event": "ready", "gpu": gpu.name, "encoder": encoder_name, "hardware": cfg.hardware,
                 "width": out.0, "height": out.1, "audioFailed": failed }));
    match rx.recv().as_deref() {
        Ok("go") => {}
        _ => {
            sound.stop();
            drop(enc);
            let _ = std::fs::remove_dir_all(&req.dir);
            emit(json!({ "event": "discarded" }));
            return Ok(());
        }
    }

    let input = input::Input::start();
    capture.start()?;

    let slot = 10_000_000 / fps as i64;
    let mut held: Option<(windows::Win32::Graphics::Direct3D11::ID3D11Texture2D, (i32, i32), RECT, RECT)> = None;
    let mut last_time = -1i64; // of the last frame written
    let mut pending = false; // `held` is newer than the last frame written
    let mut pending_time = 0i64;
    let (mut frames, mut dropped) = (0u64, 0u64);
    let mut last_report = clock::now();
    let mut bounds_log: Vec<(i64, Rect, Rect)> = vec![(i64::MIN, start, fit((start.w, start.h), out))];
    let mut keep = true;
    let mut ended_by = "stop";
    let begun = clock::now();

    let stopped = loop {
        match rx.try_recv() {
            Ok(c) if c == "discard" => {
                keep = false;
                break clock::now();
            }
            Ok(c) if c == "stop" => break clock::now(),
            Err(TryRecvError::Disconnected) => break clock::now(),
            _ => {}
        }
        if capture.closed.try_recv().is_ok() {
            ended_by = "window-closed";
            break clock::now();
        }

        let t0 = origin.load(Ordering::Relaxed);
        if let Some(f) = capture.next(Duration::from_millis(4))? {
            if t0 == 0 {
                origin.store(f.time, Ordering::Release);
            }
            let time = f.time - origin.load(Ordering::Relaxed);
            let src = target.crop(f.size);
            let (w, h) = (src.right - src.left, src.bottom - src.top);
            if w > 0 && h > 0 {
                let mut desc = Default::default();
                unsafe { f.texture.GetDesc(&mut desc) };
                let size = (desc.Width as i32, desc.Height as i32);
                // Own copy: a frame may have to be written again when nothing on screen moves.
                if held.as_ref().is_none_or(|h| h.1 != size) {
                    held = Some((gpu.texture(desc.Width, desc.Height)?, size, src, src));
                }
                let slot_ref = held.as_mut().unwrap();
                unsafe { gpu.context.CopyResource(&slot_ref.0, &f.texture) };
                let d = fit((w, h), out);
                slot_ref.2 = src;
                slot_ref.3 = RECT { left: d.x, top: d.y, right: d.x + d.w, bottom: d.y + d.h };
                pending = true;
                pending_time = time;
            }
        } else if t0 == 0 && clock::now() - begun > 50_000_000 {
            return Err("no frames arrived from the screen".into());
        }

        let t0 = origin.load(Ordering::Relaxed);
        if t0 == 0 {
            continue;
        }
        let elapsed = clock::now() - t0;

        // At most one frame per output slot; a still screen gets four frames a second so seeking stays precise.
        let due = pending && (last_time < 0 || pending_time / slot > last_time / slot || elapsed - last_time >= slot);
        let stale = !pending && elapsed - last_time > 2_500_000;
        if due || stale {
            if let Some((tex, _, src, dst)) = &held {
                let time = if due { pending_time.max(last_time + 1) } else { elapsed };
                if enc.write_video(tex, *src, *dst, time)? {
                    frames += 1;
                } else {
                    dropped += 1;
                }
                last_time = time;
                pending = false;
            }
        }

        if let Target::Window(_) = target {
            if let Some(b) = target.bounds() {
                if bounds_log.last().is_none_or(|l| l.1 != b) {
                    bounds_log.push((clock::now(), b, fit((b.w, b.h), out)));
                }
            }
        }
        // Sources deliver with some delay, so the mix trails the picture slightly.
        if sound.active() {
            if let Some((at, pcm)) = sound.mix((elapsed - 2_000_000) * AUDIO_RATE as i64 / 10_000_000) {
                enc.write_audio(&pcm, at)?;
            }
        }
        if clock::now() - last_report > 1_000_000 {
            last_report = clock::now();
            emit(json!({ "event": "tick", "seconds": elapsed as f64 / 1e7, "level": sound.take_level() }));
        }
    };

    capture.stop();
    let log = input.finish();
    std::thread::sleep(Duration::from_millis(if sound.active() { 60 } else { 0 }));
    sound.stop();
    let t0 = origin.load(Ordering::Relaxed);
    if !keep || t0 == 0 {
        drop(enc);
        let _ = std::fs::remove_dir_all(&req.dir);
        emit(json!({ "event": "discarded" }));
        return Ok(());
    }

    // Hold the final picture until the moment of stopping.
    let duration = (stopped - t0).max(slot);
    if let Some((tex, _, src, dst)) = &held {
        let at = (duration - slot).max(last_time + 1);
        for _ in 0..50 {
            if enc.write_video(tex, *src, *dst, at)? {
                frames += 1;
                break;
            }
            std::thread::sleep(Duration::from_millis(10));
        }
    }
    if let Some((at, pcm)) = sound.mix(duration * AUDIO_RATE as i64 / 10_000_000).filter(|_| sound.active()) {
        enc.write_audio(&pcm, at)?;
    }
    let has_audio = sound.active();
    enc.finish()?;

    let kind = if matches!(target, Target::Window(_)) { "window" } else { "screen" };
    let meta = metadata(&log, &bounds_log, t0, duration, out, fps, has_audio, kind);
    std::fs::write(req.dir.join("swoop_metadata.json"), serde_json::to_vec(&meta)?)?;
    emit(json!({ "event": "done", "path": video_path, "duration": duration as f64 / 1e7, "frames": frames,
                 "dropped": dropped, "hasAudio": has_audio, "endedBy": ended_by }));
    Ok(())
}

#[allow(clippy::too_many_arguments)]
fn metadata(
    log: &input::Log, bounds: &[(i64, Rect, Rect)], t0: i64, duration: i64, out: (i32, i32), fps: u32, has_audio: bool, kind: &str,
) -> Value {
    let secs = |t: i64| ((t - t0) as f64 / 1000.0).round() / 10_000.0;
    // Desktop pixels -> video pixels, following the window if it moved or was resized.
    let map = |t: i64, x: i32, y: i32| {
        let i = bounds.partition_point(|b| b.0 <= t).max(1) - 1;
        let (_, b, d) = bounds[i];
        let k = d.w as f64 / b.w.max(1) as f64;
        let r = |v: f64| (v * 10.0).round() / 10.0;
        (r(d.x as f64 + (x - b.x) as f64 * k), r(d.y as f64 + (y - b.y) as f64 * k))
    };
    let entry = |s: &input::Sample, t: f64| {
        let (x, y) = map(s.t, s.x, s.y);
        json!({ "t": t, "cursor_x": x, "cursor_y": y, "cursor_state": s.state, "cursor_type": s.cursor,
                "is_typing": s.typing, "click": s.click.is_some(), "click_type": s.click })
    };
    let inside = |t: i64| t >= t0 && t <= t0 + duration;
    // The click that pressed "stop" is not part of the recording.
    let is_stop_click = |s: &input::Sample| s.click.is_some() && s.t > t0 + duration - 5_000_000;
    let mut entries = Vec::new();
    if let Some(s) = log.samples.iter().rev().find(|s| s.t < t0) {
        entries.push(entry(&input::Sample { click: None, ..s.clone() }, 0.0));
    }
    entries.extend(log.samples.iter().filter(|s| inside(s.t) && !is_stop_click(s)).map(|s| entry(s, secs(s.t))));
    json!({
        "version": 3,
        "kind": kind,
        "resolution": [out.0, out.1],
        "fps": fps,
        "duration": duration as f64 / 1e7,
        "has_audio": has_audio,
        "entries": entries,
        "scroll_events": log.wheel.iter().filter(|w| inside(w.t)).map(|w| {
            let (x, y) = map(w.t, w.x, w.y);
            json!({ "t": secs(w.t), "rotation": w.rotation, "x": x, "y": y })
        }).collect::<Vec<_>>(),
        "keystrokes": log.keys.iter().filter(|k| inside(k.0) && k.1 != RECORD_SHORTCUT).map(|k| json!({ "t": secs(k.0), "keys": k.1 })).collect::<Vec<_>>(),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn cursor_follows_a_moved_window() {
        let mut log = input::Log::default();
        for (t, x) in [(5, 110), (25, 210)] {
            log.samples.push(input::Sample { t, x, y: 50, state: "Normal", cursor: "arrow", typing: false, click: None });
        }
        let r = |x| Rect { x, y: 0, w: 100, h: 100 };
        let full = Rect { x: 0, y: 0, w: 100, h: 100 };
        let m = metadata(&log, &[(i64::MIN, r(100), full), (20, r(200), full)], 0, 100, (100, 100), 60, false, "window");
        assert_eq!(m["entries"][0]["cursor_x"], 10.0);
        assert_eq!(m["entries"][1]["cursor_x"], 10.0);
    }
}
