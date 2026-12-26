//! GPU colour conversion plus Media Foundation H.264/AAC encoding into one MP4.
use std::mem::ManuallyDrop;
use std::path::Path;
use windows::core::{Interface, Result, GUID, HSTRING};
use windows::Win32::Foundation::{HMODULE, RECT};
use windows::Win32::Graphics::Direct3D::*;
use windows::Win32::Graphics::Direct3D11::*;
use windows::Win32::Graphics::Dxgi::Common::*;
use windows::Win32::Graphics::Dxgi::*;
use windows::Win32::Media::MediaFoundation::*;

pub const AUDIO_RATE: u32 = 48_000;

#[derive(Clone)]
pub struct Gpu {
    pub device: ID3D11Device,
    pub context: ID3D11DeviceContext,
    pub name: String,
}

impl Gpu {
    fn new(adapter: &IDXGIAdapter1) -> Result<Self> {
        unsafe {
            let mut device = None;
            let mut context = None;
            D3D11CreateDevice(
                adapter,
                D3D_DRIVER_TYPE_UNKNOWN,
                HMODULE::default(),
                D3D11_CREATE_DEVICE_BGRA_SUPPORT | D3D11_CREATE_DEVICE_VIDEO_SUPPORT,
                None,
                D3D11_SDK_VERSION,
                Some(&mut device),
                None,
                Some(&mut context),
            )?;
            let device: ID3D11Device = device.unwrap();
            let _ = device.cast::<ID3D11Multithread>()?.SetMultithreadProtected(true);
            let desc = adapter.GetDesc1()?;
            let len = desc.Description.iter().position(|&c| c == 0).unwrap_or(desc.Description.len());
            Ok(Self { device, context: context.unwrap(), name: String::from_utf16_lossy(&desc.Description[..len]) })
        }
    }

    pub fn all() -> Vec<Self> {
        let mut out = Vec::new();
        unsafe {
            let Ok(factory) = CreateDXGIFactory1::<IDXGIFactory1>() else { return out };
            let mut i = 0;
            while let Ok(adapter) = factory.EnumAdapters1(i) {
                i += 1;
                if let Ok(gpu) = Self::new(&adapter) {
                    out.push(gpu);
                }
            }
        }
        out
    }

    pub fn texture(&self, width: u32, height: u32) -> Result<ID3D11Texture2D> {
        let desc = D3D11_TEXTURE2D_DESC {
            Width: width,
            Height: height,
            MipLevels: 1,
            ArraySize: 1,
            Format: DXGI_FORMAT_B8G8R8A8_UNORM,
            SampleDesc: DXGI_SAMPLE_DESC { Count: 1, Quality: 0 },
            Usage: D3D11_USAGE_DEFAULT,
            BindFlags: (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_SHADER_RESOURCE.0) as u32,
            ..Default::default()
        };
        let mut tex = None;
        unsafe { self.device.CreateTexture2D(&desc, None, Some(&mut tex))? };
        Ok(tex.unwrap())
    }
}

#[derive(Clone, Copy, Debug)]
pub struct VideoConfig {
    pub width: u32,
    pub height: u32,
    pub fps: u32,
    pub hardware: bool,
}

pub struct Encoder {
    writer: IMFSinkWriter,
    video_stream: u32,
    audio_stream: Option<u32>,
    allocator: IMFVideoSampleAllocatorEx,
    video_device: ID3D11VideoDevice,
    video_context: ID3D11VideoContext1,
    processor: Option<Processor>,
    cfg: VideoConfig,
    _manager: IMFDXGIDeviceManager,
}

struct Processor {
    enumerator: ID3D11VideoProcessorEnumerator,
    processor: ID3D11VideoProcessor,
    input: (u32, u32),
}

// All D3D and MF objects here are free-threaded; the context is multithread-protected.
unsafe impl Send for Encoder {}

fn ratio(a: u32, b: u32) -> u64 {
    ((a as u64) << 32) | b as u64
}

fn video_type(subtype: &GUID, cfg: &VideoConfig) -> Result<IMFMediaType> {
    unsafe {
        let t = MFCreateMediaType()?;
        t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Video)?;
        t.SetGUID(&MF_MT_SUBTYPE, subtype)?;
        t.SetUINT64(&MF_MT_FRAME_SIZE, ratio(cfg.width, cfg.height))?;
        t.SetUINT64(&MF_MT_FRAME_RATE, ratio(cfg.fps, 1))?;
        t.SetUINT64(&MF_MT_PIXEL_ASPECT_RATIO, ratio(1, 1))?;
        t.SetUINT32(&MF_MT_INTERLACE_MODE, MFVideoInterlace_Progressive.0 as u32)?;
        t.SetUINT32(&MF_MT_VIDEO_PRIMARIES, MFVideoPrimaries_BT709.0 as u32)?;
        t.SetUINT32(&MF_MT_TRANSFER_FUNCTION, MFVideoTransFunc_709.0 as u32)?;
        t.SetUINT32(&MF_MT_YUV_MATRIX, MFVideoTransferMatrix_BT709.0 as u32)?;
        t.SetUINT32(&MF_MT_VIDEO_NOMINAL_RANGE, MFNominalRange_16_235.0 as u32)?;
        Ok(t)
    }
}

fn audio_type(subtype: &GUID) -> Result<IMFMediaType> {
    unsafe {
        let t = MFCreateMediaType()?;
        t.SetGUID(&MF_MT_MAJOR_TYPE, &MFMediaType_Audio)?;
        t.SetGUID(&MF_MT_SUBTYPE, subtype)?;
        t.SetUINT32(&MF_MT_AUDIO_SAMPLES_PER_SECOND, AUDIO_RATE)?;
        t.SetUINT32(&MF_MT_AUDIO_NUM_CHANNELS, 2)?;
        t.SetUINT32(&MF_MT_AUDIO_BITS_PER_SAMPLE, 16)?;
        if *subtype == MFAudioFormat_PCM {
            t.SetUINT32(&MF_MT_AUDIO_BLOCK_ALIGNMENT, 4)?;
            t.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, AUDIO_RATE * 4)?;
        } else {
            t.SetUINT32(&MF_MT_AUDIO_AVG_BYTES_PER_SECOND, 24_000)?;
        }
        Ok(t)
    }
}

impl Encoder {
    pub fn new(gpu: &Gpu, path: &Path, cfg: VideoConfig, audio: bool) -> Result<Self> {
        unsafe {
            let mut token = 0;
            let mut manager = None;
            MFCreateDXGIDeviceManager(&mut token, &mut manager)?;
            let manager = manager.unwrap();
            manager.ResetDevice(&gpu.device, token)?;

            let mut attrs = None;
            MFCreateAttributes(&mut attrs, 5)?;
            let attrs = attrs.unwrap();
            attrs.SetUINT32(&MF_READWRITE_ENABLE_HARDWARE_TRANSFORMS, cfg.hardware as u32)?;
            attrs.SetUINT32(&MF_SINK_WRITER_DISABLE_THROTTLING, 1)?;
            attrs.SetGUID(&MF_TRANSCODE_CONTAINERTYPE, &MFTranscodeContainerType_MPEG4)?;
            attrs.SetUnknown(&MF_SINK_WRITER_D3D_MANAGER, &manager)?;
            let writer = MFCreateSinkWriterFromURL(&HSTRING::from(path), None, &attrs)?;

            // Screen content compresses well: about 0.2 bit per pixel at the full rate is visually lossless.
            let pixels = cfg.width as f64 * cfg.height as f64 * cfg.fps.min(60) as f64;
            let bitrate = (pixels * 0.2).clamp(12e6, 90e6) as u32;
            let out = video_type(&MFVideoFormat_H264, &cfg)?;
            out.SetUINT32(&MF_MT_AVG_BITRATE, bitrate)?;
            out.SetUINT32(&MF_MT_MPEG2_PROFILE, eAVEncH264VProfile_High.0 as u32)?;
            out.SetUINT32(&MF_MT_MAX_KEYFRAME_SPACING, cfg.fps)?;
            let video_stream = writer.AddStream(&out)?;

            let input = video_type(&MFVideoFormat_NV12, &cfg)?;
            let mut params = None;
            MFCreateAttributes(&mut params, 5)?;
            let params = params.unwrap();
            params.SetUINT32(&CODECAPI_AVEncCommonRateControlMode, eAVEncCommonRateControlMode_PeakConstrainedVBR.0 as u32)?;
            params.SetUINT32(&CODECAPI_AVEncCommonMeanBitRate, bitrate)?;
            params.SetUINT32(&CODECAPI_AVEncCommonMaxBitRate, bitrate.saturating_mul(2))?;
            params.SetUINT32(&CODECAPI_AVEncMPVGOPSize, cfg.fps)?;
            params.SetUINT32(&CODECAPI_AVEncMPVDefaultBPictureCount, 0)?;
            if writer.SetInputMediaType(video_stream, &input, &params).is_err() {
                // Some drivers reject individual tuning parameters; the bitrate in the type still applies.
                writer.SetInputMediaType(video_stream, &input, None)?;
            }

            let audio_stream = if audio {
                let s = writer.AddStream(&audio_type(&MFAudioFormat_AAC)?)?;
                writer.SetInputMediaType(s, &audio_type(&MFAudioFormat_PCM)?, None)?;
                Some(s)
            } else {
                None
            };
            writer.BeginWriting()?;

            // Recycles NV12 textures once the encoder has let go of them.
            let mut raw = std::ptr::null_mut();
            MFCreateVideoSampleAllocatorEx(&IMFVideoSampleAllocatorEx::IID, &mut raw)?;
            let allocator = IMFVideoSampleAllocatorEx::from_raw(raw);
            allocator.SetDirectXManager(&manager)?;
            let mut pool = None;
            MFCreateAttributes(&mut pool, 2)?;
            let pool = pool.unwrap();
            pool.SetUINT32(&MF_SA_D3D11_BINDFLAGS, (D3D11_BIND_RENDER_TARGET.0 | D3D11_BIND_VIDEO_ENCODER.0) as u32)?;
            pool.SetUINT32(&MF_SA_D3D11_USAGE, D3D11_USAGE_DEFAULT.0 as u32)?;
            allocator.InitializeSampleAllocatorEx(4, 24, &pool, &input)?;

            Ok(Self {
                video_device: gpu.device.cast()?,
                video_context: gpu.context.cast()?,
                writer,
                video_stream,
                audio_stream,
                allocator,
                processor: None,
                cfg,
                _manager: manager,
            })
        }
    }

    fn processor(&mut self, input: (u32, u32)) -> Result<()> {
        if self.processor.as_ref().is_some_and(|p| p.input == input) {
            return Ok(());
        }
        let rate = DXGI_RATIONAL { Numerator: self.cfg.fps, Denominator: 1 };
        let desc = D3D11_VIDEO_PROCESSOR_CONTENT_DESC {
            InputFrameFormat: D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE,
            InputFrameRate: rate,
            InputWidth: input.0,
            InputHeight: input.1,
            OutputFrameRate: rate,
            OutputWidth: self.cfg.width,
            OutputHeight: self.cfg.height,
            Usage: D3D11_VIDEO_USAGE_OPTIMAL_QUALITY,
        };
        unsafe {
            let enumerator = self.video_device.CreateVideoProcessorEnumerator(&desc)?;
            let processor = self.video_device.CreateVideoProcessor(&enumerator, 0)?;
            let vc = &self.video_context;
            vc.VideoProcessorSetStreamFrameFormat(&processor, 0, D3D11_VIDEO_FRAME_FORMAT_PROGRESSIVE);
            // Driver "enhancements" would alter recorded pixels.
            vc.VideoProcessorSetStreamAutoProcessingMode(&processor, 0, false);
            vc.VideoProcessorSetStreamColorSpace1(&processor, 0, DXGI_COLOR_SPACE_RGB_FULL_G22_NONE_P709);
            vc.VideoProcessorSetOutputColorSpace1(&processor, DXGI_COLOR_SPACE_YCBCR_STUDIO_G22_LEFT_P709);
            self.processor = Some(Processor { enumerator, processor, input });
        }
        Ok(())
    }

    /// Converts `src` of `tex` into `dst` of the output frame and queues it. Times are 100 ns from the start.
    /// Returns false when the encoder is saturated and the frame was dropped.
    pub fn write_video(&mut self, tex: &ID3D11Texture2D, src: RECT, dst: RECT, time: i64) -> Result<bool> {
        unsafe {
            let sample = match self.allocator.AllocateSample() {
                Ok(s) => s,
                Err(e) if e.code() == MF_E_SAMPLEALLOCATOR_EMPTY => return Ok(false),
                Err(e) => return Err(e),
            };
            let mut desc = D3D11_TEXTURE2D_DESC::default();
            tex.GetDesc(&mut desc);
            self.processor((desc.Width, desc.Height))?;
            let p = self.processor.as_ref().unwrap();

            let buffer = sample.GetBufferByIndex(0)?;
            let dxgi: IMFDXGIBuffer = buffer.cast()?;
            let mut raw = std::ptr::null_mut();
            dxgi.GetResource(&ID3D11Texture2D::IID, &mut raw)?;
            let nv12 = ID3D11Texture2D::from_raw(raw);
            let slice = dxgi.GetSubresourceIndex()?;

            let in_desc = D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC {
                FourCC: 0,
                ViewDimension: D3D11_VPIV_DIMENSION_TEXTURE2D,
                Anonymous: D3D11_VIDEO_PROCESSOR_INPUT_VIEW_DESC_0 { Texture2D: D3D11_TEX2D_VPIV { MipSlice: 0, ArraySlice: 0 } },
            };
            let mut in_view = None;
            self.video_device.CreateVideoProcessorInputView(tex, &p.enumerator, &in_desc, Some(&mut in_view))?;
            let out_desc = D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC {
                ViewDimension: D3D11_VPOV_DIMENSION_TEXTURE2DARRAY,
                Anonymous: D3D11_VIDEO_PROCESSOR_OUTPUT_VIEW_DESC_0 {
                    Texture2DArray: D3D11_TEX2D_ARRAY_VPOV { MipSlice: 0, FirstArraySlice: slice, ArraySize: 1 },
                },
            };
            let mut out_view = None;
            self.video_device.CreateVideoProcessorOutputView(&nv12, &p.enumerator, &out_desc, Some(&mut out_view))?;

            let vc = &self.video_context;
            vc.VideoProcessorSetStreamSourceRect(&p.processor, 0, true, Some(&src));
            vc.VideoProcessorSetStreamDestRect(&p.processor, 0, true, Some(&dst));
            let mut stream = D3D11_VIDEO_PROCESSOR_STREAM {
                Enable: true.into(),
                pInputSurface: ManuallyDrop::new(in_view),
                ..Default::default()
            };
            let blt = vc.VideoProcessorBlt(&p.processor, out_view.as_ref().unwrap(), 0, std::slice::from_ref(&stream));
            ManuallyDrop::drop(&mut stream.pInputSurface);
            blt?;

            buffer.SetCurrentLength(self.cfg.width * self.cfg.height * 3 / 2)?;
            sample.SetSampleTime(time)?;
            sample.SetSampleDuration(10_000_000 / self.cfg.fps as i64)?;
            self.writer.WriteSample(self.video_stream, &sample)?;
            Ok(true)
        }
    }

    /// Interleaved stereo 16-bit PCM starting at audio frame `position`.
    pub fn write_audio(&mut self, pcm: &[i16], position: i64) -> Result<()> {
        let Some(stream) = self.audio_stream else { return Ok(()) };
        unsafe {
            let bytes = std::mem::size_of_val(pcm) as u32;
            let buffer = MFCreateMemoryBuffer(bytes)?;
            let mut ptr = std::ptr::null_mut();
            buffer.Lock(&mut ptr, None, None)?;
            std::ptr::copy_nonoverlapping(pcm.as_ptr() as *const u8, ptr, bytes as usize);
            buffer.Unlock()?;
            buffer.SetCurrentLength(bytes)?;
            let sample = MFCreateSample()?;
            sample.AddBuffer(&buffer)?;
            sample.SetSampleTime(position * 10_000_000 / AUDIO_RATE as i64)?;
            sample.SetSampleDuration((pcm.len() / 2) as i64 * 10_000_000 / AUDIO_RATE as i64)?;
            self.writer.WriteSample(stream, &sample)
        }
    }

    pub fn finish(self) -> Result<()> {
        unsafe { self.writer.Finalize() }
    }

    /// Friendly name of the encoder Media Foundation picked.
    pub fn encoder_name(&self) -> String {
        unsafe {
            let Ok(ex) = self.writer.cast::<IMFSinkWriterEx>() else { return String::new() };
            let mut i = 0;
            loop {
                let mut category = GUID::zeroed();
                let mut transform = None;
                if ex.GetTransformForStream(self.video_stream, i, Some(&mut category), &mut transform).is_err() {
                    return "software".into();
                }
                if category == MFT_CATEGORY_VIDEO_ENCODER {
                    let name = transform
                        .and_then(|t| t.GetAttributes().ok())
                        .and_then(|a| {
                            let len = a.GetStringLength(&MFT_FRIENDLY_NAME_Attribute).ok()?;
                            let mut buf = vec![0u16; len as usize + 1];
                            a.GetString(&MFT_FRIENDLY_NAME_Attribute, &mut buf, None).ok()?;
                            Some(String::from_utf16_lossy(&buf[..len as usize]))
                        });
                    return name.unwrap_or_else(|| if self.cfg.hardware { "hardware".into() } else { "software".into() });
                }
                i += 1;
            }
        }
    }
}

/// Encodes a few blank frames. Driver problems only show up once real samples flow.
fn works(gpu: &Gpu, cfg: VideoConfig, dir: &Path) -> Result<()> {
    let path = dir.join("probe.mp4");
    let result = (|| {
        let mut enc = Encoder::new(gpu, &path, cfg, false)?;
        let tex = gpu.texture(cfg.width, cfg.height)?;
        let all = RECT { left: 0, top: 0, right: cfg.width as i32, bottom: cfg.height as i32 };
        for i in 0..4 {
            enc.write_video(&tex, all, all, i * 10_000_000 / cfg.fps as i64)?;
        }
        enc.finish()
    })();
    let _ = std::fs::remove_file(path);
    result
}

/// First GPU that can really encode this size, else the software encoder on the first GPU.
pub fn choose(width: u32, height: u32, fps: u32, dir: &Path) -> std::result::Result<(Gpu, VideoConfig), String> {
    let gpus = Gpu::all();
    let mut errors = Vec::new();
    for hardware in [true, false] {
        for gpu in &gpus {
            let cfg = VideoConfig { width, height, fps, hardware };
            match works(gpu, cfg, dir) {
                Ok(()) => return Ok((gpu.clone(), cfg)),
                Err(e) => errors.push(format!("{} (hw={hardware}): {}", gpu.name, e)),
            }
        }
    }
    Err(format!("no working encoder: {}", errors.join("; ")))
}

