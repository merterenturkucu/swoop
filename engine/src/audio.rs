//! System sound (loopback) and microphone, mixed on the shared clock.
use crate::{clock, encoder::AUDIO_RATE};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::thread::JoinHandle;
use std::time::Duration;
use windows::core::{Result, HSTRING};
use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
use windows::Win32::Media::Audio::*;
use windows::Win32::System::Com::*;

#[derive(Serialize)]
pub struct Mic {
    id: String,
    name: String,
    default: bool,
}

pub fn list_mics() -> Result<Vec<Mic>> {
    unsafe {
        let e: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
        let id_of = |d: &IMMDevice| -> Result<String> {
            let p = d.GetId()?;
            let s = p.to_string().unwrap_or_default();
            CoTaskMemFree(Some(p.0 as _));
            Ok(s)
        };
        let default = e.GetDefaultAudioEndpoint(eCapture, eConsole).ok().and_then(|d| id_of(&d).ok());
        let list = e.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE)?;
        let mut out = Vec::new();
        for i in 0..list.GetCount()? {
            let d = list.Item(i)?;
            let id = id_of(&d)?;
            let name = d.OpenPropertyStore(STGM_READ)?.GetValue(&PKEY_Device_FriendlyName)?.to_string();
            out.push(Mic { default: Some(&id) == default.as_ref(), id, name });
        }
        Ok(out)
    }
}

/// Samples of one source, addressed by absolute frame index on the recording clock.
#[derive(Default)]
struct Track {
    start: i64,
    data: std::collections::VecDeque<f32>,
    next: Option<i64>,
}

impl Track {
    /// Packets are laid end to end. A packet more than 30 ms away from where the clock says it
    /// belongs (a gap in playback, or accumulated drift) is re-anchored to the clock.
    fn push(&mut self, mut at: i64, samples: &[f32]) {
        if let Some(next) = self.next {
            if (at - next).abs() < (AUDIO_RATE as i64) * 3 / 100 {
                at = next;
            }
        }
        self.next = Some(at + samples.len() as i64 / 2);
        let skip = ((self.start - at).max(0) * 2) as usize;
        if skip >= samples.len() {
            return;
        }
        let offset = ((at - self.start).max(0) * 2) as usize;
        let samples = &samples[skip..];
        if self.data.len() < offset + samples.len() {
            self.data.resize(offset + samples.len(), 0.0);
        }
        for (i, s) in samples.iter().enumerate() {
            self.data[offset + i] = *s;
        }
    }

    fn mix_into(&mut self, out: &mut [f32]) {
        for (o, s) in out.iter_mut().zip(self.data.iter()) {
            *o += s;
        }
        let n = out.len().min(self.data.len());
        self.data.drain(..n);
        self.start += out.len() as i64 / 2;
    }
}

struct Source {
    track: Arc<Mutex<Track>>,
    thread: JoinHandle<()>,
}

pub struct Audio {
    sources: Vec<Source>,
    stop: Arc<AtomicBool>,
    level: Arc<AtomicU32>,
    position: i64,
}

pub struct AudioRequest {
    pub system: bool,
    pub mic: Option<String>,
}

impl Audio {
    /// `origin` is set to the time of the first video frame before any packet is kept.
    pub fn start(req: &AudioRequest, origin: Arc<std::sync::atomic::AtomicI64>) -> (Self, Vec<String>) {
        let stop = Arc::new(AtomicBool::new(false));
        let level = Arc::new(AtomicU32::new(0));
        let mut sources = Vec::new();
        let mut failed = Vec::new();
        let wanted = [(req.system, true, None), (req.mic.is_some(), false, req.mic.clone())];
        for (on, loopback, id) in wanted {
            if !on {
                continue;
            }
            let track = Arc::new(Mutex::new(Track::default()));
            let (tx, rx) = std::sync::mpsc::channel();
            let (t, s, o, l) = (track.clone(), stop.clone(), origin.clone(), level.clone());
            let thread = std::thread::spawn(move || unsafe {
                let _ = CoInitializeEx(None, COINIT_MULTITHREADED);
                match open(loopback, id.as_deref()) {
                    Ok((client, capture)) => {
                        let _ = tx.send(Ok(()));
                        if let Err(e) = pump(&client, &capture, &t, &s, &o, &l) {
                            eprintln!("audio source ended: {e}");
                        }
                        let _ = client.Stop();
                    }
                    Err(e) => {
                        let _ = tx.send(Err(e.to_string()));
                    }
                }
            });
            match rx.recv() {
                Ok(Ok(())) => sources.push(Source { track, thread }),
                _ => failed.push(if loopback { "system".to_string() } else { "mic".to_string() }),
            }
        }
        (Self { sources, stop, level, position: 0 }, failed)
    }

    pub fn active(&self) -> bool {
        !self.sources.is_empty()
    }

    /// Peak since the last call, 0..1.
    pub fn take_level(&self) -> f32 {
        f32::from_bits(self.level.swap(0, Ordering::Relaxed))
    }

    /// Mixed audio from the last call up to `until` (frames). Silence where no source delivered.
    pub fn mix(&mut self, until: i64) -> Option<(i64, Vec<i16>)> {
        let frames = until - self.position;
        if frames <= 0 {
            return None;
        }
        let mut sum = vec![0f32; frames as usize * 2];
        for s in &self.sources {
            s.track.lock().unwrap().mix_into(&mut sum);
        }
        let at = self.position;
        self.position = until;
        Some((at, sum.iter().map(|s| (soft_clip(*s) * 32767.0) as i16).collect()))
    }

    pub fn stop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
        for s in self.sources.iter_mut() {
            let t = std::mem::replace(&mut s.thread, std::thread::spawn(|| {}));
            let _ = t.join();
        }
    }
}

/// Transparent below 0.8, then eases into the ceiling when two loud sources add up.
fn soft_clip(x: f32) -> f32 {
    let a = x.abs();
    if a <= 0.8 { x } else { x.signum() * (0.8 + 0.2 * ((a - 0.8) / 0.2).tanh()) }
}

unsafe fn open(loopback: bool, id: Option<&str>) -> Result<(IAudioClient, IAudioCaptureClient)> {
    let e: IMMDeviceEnumerator = CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL)?;
    let device = match id {
        Some(id) if !id.is_empty() && id != "default" => e.GetDevice(&HSTRING::from(id))?,
        _ => e.GetDefaultAudioEndpoint(if loopback { eRender } else { eCapture }, eConsole)?,
    };
    let client: IAudioClient = device.Activate(CLSCTX_ALL, None)?;
    let format = WAVEFORMATEX {
        wFormatTag: 3, // IEEE float
        nChannels: 2,
        nSamplesPerSec: AUDIO_RATE,
        nAvgBytesPerSec: AUDIO_RATE * 8,
        nBlockAlign: 8,
        wBitsPerSample: 32,
        cbSize: 0,
    };
    let mut flags = AUDCLNT_STREAMFLAGS_AUTOCONVERTPCM | AUDCLNT_STREAMFLAGS_SRC_DEFAULT_QUALITY;
    if loopback {
        flags |= AUDCLNT_STREAMFLAGS_LOOPBACK;
    }
    client.Initialize(AUDCLNT_SHAREMODE_SHARED, flags, 2_000_000, 0, &format, None)?;
    let capture = client.GetService()?;
    client.Start()?;
    Ok((client, capture))
}

unsafe fn pump(
    _client: &IAudioClient,
    capture: &IAudioCaptureClient,
    track: &Mutex<Track>,
    stop: &AtomicBool,
    origin: &std::sync::atomic::AtomicI64,
    level: &AtomicU32,
) -> Result<()> {
    while !stop.load(Ordering::Relaxed) {
        std::thread::sleep(Duration::from_millis(8));
        while capture.GetNextPacketSize()? > 0 {
            let (mut data, mut frames, mut flags, mut qpc) = (std::ptr::null_mut(), 0, 0, 0u64);
            capture.GetBuffer(&mut data, &mut frames, &mut flags, None, Some(&mut qpc))?;
            let start = origin.load(Ordering::Acquire);
            if start > 0 && frames > 0 {
                let time = if flags & AUDCLNT_BUFFERFLAGS_TIMESTAMP_ERROR.0 as u32 != 0 {
                    clock::now() - frames as i64 * 10_000_000 / AUDIO_RATE as i64
                } else {
                    qpc as i64
                };
                let at = (time - start) * AUDIO_RATE as i64 / 10_000_000;
                if flags & AUDCLNT_BUFFERFLAGS_SILENT.0 as u32 == 0 {
                    let samples = std::slice::from_raw_parts(data as *const f32, frames as usize * 2);
                    let peak = samples.iter().fold(0f32, |m, s| m.max(s.abs()));
                    level.fetch_max(peak.to_bits(), Ordering::Relaxed);
                    track.lock().unwrap().push(at, samples);
                }
            }
            capture.ReleaseBuffer(frames)?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn packets_with_clock_jitter_stay_contiguous() {
        let mut t = Track::default();
        t.push(0, &[1.0; 960]);
        t.push(485, &[2.0; 960]); // 5 frames late
        assert_eq!(t.data.len(), 1920);
        assert_eq!((t.data[959], t.data[960]), (1.0, 2.0));
    }

    #[test]
    fn a_playback_gap_becomes_silence() {
        let mut t = Track::default();
        t.push(0, &[1.0; 2]);
        t.push(48_000, &[1.0; 2]);
        let mut out = vec![0.0; 96_002];
        t.mix_into(&mut out);
        assert_eq!((out[0], out[2], out[95_999], out[96_000]), (1.0, 0.0, 0.0, 1.0));
    }

    #[test]
    fn audio_before_the_first_frame_is_trimmed() {
        let mut t = Track::default();
        t.push(-2, &[1.0, 1.0, 1.0, 1.0, 3.0, 3.0]);
        assert_eq!(t.data, [3.0, 3.0]);
    }
}
