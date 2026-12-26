//! Windows.Graphics.Capture source for a monitor, a region of it, or a window.
use crate::encoder::Gpu;
use std::sync::mpsc::{sync_channel, Receiver};
use windows::core::{Interface, Result};
use windows::Foundation::TypedEventHandler;
use windows::Graphics::Capture::*;
use windows::Graphics::DirectX::Direct3D11::IDirect3DDevice;
use windows::Graphics::DirectX::DirectXPixelFormat;
use windows::Graphics::SizeInt32;
use windows::Win32::Foundation::{HWND, POINT, RECT};
use windows::Win32::Graphics::Direct3D11::ID3D11Texture2D;
use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_EXTENDED_FRAME_BOUNDS};
use windows::Win32::Graphics::Dxgi::IDXGIDevice;
use windows::Win32::Graphics::Gdi::*;
use windows::Win32::System::WinRT::Direct3D11::{CreateDirect3D11DeviceFromDXGIDevice, IDirect3DDxgiInterfaceAccess};
use windows::Win32::System::WinRT::Graphics::Capture::IGraphicsCaptureItemInterop;

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Rect {
    pub x: i32,
    pub y: i32,
    pub w: i32,
    pub h: i32,
}

impl Rect {
    fn from(r: RECT) -> Self {
        Self { x: r.left, y: r.top, w: r.right - r.left, h: r.bottom - r.top }
    }
}

pub enum Target {
    /// Physical desktop coordinates of the recorded region, and the monitor it lies on.
    Screen { monitor: HMONITOR, full: Rect, area: Rect },
    Window(HWND),
}

pub fn window_rect(hwnd: HWND) -> Option<Rect> {
    let mut r = RECT::default();
    unsafe { DwmGetWindowAttribute(hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, &mut r as *mut _ as _, size_of::<RECT>() as u32).ok()? };
    let r = Rect::from(r);
    (r.w > 0 && r.h > 0).then_some(r)
}

impl Target {
    /// The monitor under the area's top-left corner is recorded; the area is clipped to it.
    pub fn screen(area: Rect) -> Option<Self> {
        unsafe {
            let monitor = MonitorFromPoint(POINT { x: area.x, y: area.y }, MONITOR_DEFAULTTONEAREST);
            let mut mi = MONITORINFO { cbSize: size_of::<MONITORINFO>() as u32, ..Default::default() };
            if !GetMonitorInfoW(monitor, &mut mi).as_bool() {
                return None;
            }
            let full = Rect::from(mi.rcMonitor);
            let x = area.x.max(full.x);
            let y = area.y.max(full.y);
            let w = (area.x + area.w).min(full.x + full.w) - x;
            let h = (area.y + area.h).min(full.y + full.h) - y;
            (w >= 16 && h >= 16).then_some(Self::Screen { monitor, full, area: Rect { x, y, w, h } })
        }
    }

    /// Where the recorded picture currently sits on the desktop.
    pub fn bounds(&self) -> Option<Rect> {
        match self {
            Self::Screen { area, .. } => Some(*area),
            Self::Window(h) => window_rect(*h),
        }
    }

    fn item(&self) -> Result<GraphicsCaptureItem> {
        let interop = windows::core::factory::<GraphicsCaptureItem, IGraphicsCaptureItemInterop>()?;
        unsafe {
            match self {
                Self::Screen { monitor, .. } => interop.CreateForMonitor(*monitor),
                Self::Window(h) => interop.CreateForWindow(*h),
            }
        }
    }

    /// Part of a captured frame that belongs in the video.
    pub fn crop(&self, content: SizeInt32) -> RECT {
        match self {
            Self::Screen { full, area, .. } => {
                let (l, t) = (area.x - full.x, area.y - full.y);
                RECT { left: l, top: t, right: (l + area.w).min(content.Width), bottom: (t + area.h).min(content.Height) }
            }
            Self::Window(_) => RECT { left: 0, top: 0, right: content.Width, bottom: content.Height },
        }
    }
}

pub struct Frame {
    pub texture: ID3D11Texture2D,
    pub size: SizeInt32,
    pub time: i64,
    _frame: Direct3D11CaptureFrame,
}

pub struct Capture {
    pool: Direct3D11CaptureFramePool,
    session: GraphicsCaptureSession,
    device: IDirect3DDevice,
    size: SizeInt32,
    arrived: Receiver<()>,
    pub closed: Receiver<()>,
    _item: GraphicsCaptureItem,
}

impl Capture {
    pub fn new(gpu: &Gpu, target: &Target) -> Result<Self> {
        let item = target.item()?;
        let size = item.Size()?;
        let dxgi: IDXGIDevice = gpu.device.cast()?;
        let device: IDirect3DDevice = unsafe { CreateDirect3D11DeviceFromDXGIDevice(&dxgi)? }.cast()?;
        let pool = Direct3D11CaptureFramePool::CreateFreeThreaded(&device, DirectXPixelFormat::B8G8R8A8UIntNormalized, 3, size)?;
        let (tx, arrived) = sync_channel(1);
        pool.FrameArrived(&TypedEventHandler::new(move |_, _| {
            let _ = tx.try_send(());
            Ok(())
        }))?;
        let (ctx, closed) = sync_channel(1);
        item.Closed(&TypedEventHandler::new(move |_, _| {
            let _ = ctx.try_send(());
            Ok(())
        }))?;
        let session = pool.CreateCaptureSession(&item)?;
        session.SetIsCursorCaptureEnabled(false)?;
        // Missing on older Windows builds, which show a capture border or cap at 60 Hz instead.
        let _ = session.SetIsBorderRequired(false);
        let _ = session.SetMinUpdateInterval(windows::Foundation::TimeSpan { Duration: 10_000 });
        Ok(Self { pool, session, device, size, arrived, closed, _item: item })
    }

    pub fn start(&self) -> Result<()> {
        self.session.StartCapture()
    }

    /// Newest frame, or None if nothing on screen changed within `wait`.
    pub fn next(&mut self, wait: std::time::Duration) -> Result<Option<Frame>> {
        if self.arrived.recv_timeout(wait).is_err() {
            return Ok(None);
        }
        let mut latest = None;
        while let Ok(f) = self.pool.TryGetNextFrame() {
            latest = Some(f);
        }
        let Some(frame) = latest else { return Ok(None) };
        let size = frame.ContentSize()?;
        let time = frame.SystemRelativeTime()?.Duration;
        let access: IDirect3DDxgiInterfaceAccess = frame.Surface()?.cast()?;
        let texture = unsafe { access.GetInterface::<ID3D11Texture2D>()? };
        let out = Frame { texture, size, time, _frame: frame };
        if size != self.size && size.Width > 0 && size.Height > 0 {
            self.size = size;
            self.pool.Recreate(&self.device, DirectXPixelFormat::B8G8R8A8UIntNormalized, 3, size)?;
        }
        Ok(Some(out))
    }

    pub fn stop(&self) {
        let _ = self.session.Close();
        let _ = self.pool.Close();
    }
}

/// Largest centred rectangle with the source's shape, so a resized window is letterboxed, not stretched.
pub fn fit(src: (i32, i32), out: (i32, i32)) -> Rect {
    let k = (out.0 as f64 / src.0.max(1) as f64).min(out.1 as f64 / src.1.max(1) as f64);
    let w = ((src.0 as f64 * k).round() as i32).min(out.0);
    let h = ((src.1 as f64 * k).round() as i32).min(out.1);
    Rect { x: (out.0 - w) / 2, y: (out.1 - h) / 2, w, h }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fit_keeps_shape() {
        assert_eq!(fit((800, 600), (800, 600)), Rect { x: 0, y: 0, w: 800, h: 600 });
        assert_eq!(fit((400, 600), (800, 600)), Rect { x: 200, y: 0, w: 400, h: 600 });
        assert_eq!(fit((1600, 600), (800, 600)), Rect { x: 0, y: 150, w: 800, h: 300 });
    }
}
