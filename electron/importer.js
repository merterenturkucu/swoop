import { BrowserWindow, dialog, ipcMain } from 'electron';
import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import path from 'path';
import { ffmpegPath } from './ffmpeg.js';

const VIDEO = ['mp4', 'mov', 'm4v', 'mkv', 'webm', 'avi', 'wmv', 'mpg', 'mpeg', 'mts', 'm2ts', 'ts', '3gp', 'flv'];
const LONGEST = 3840;

const running = new Set();

function ffmpeg(args, onTime) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, ['-hide_banner', '-nostdin', '-y', ...args], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    running.add(child);
    let log = '';
    child.stderr.on('data', (d) => { log = (log + d).slice(-20000); });
    child.stdout.on('data', (d) => { const t = /out_time_ms=(\d+)/.exec(String(d)); if (t) onTime?.(Number(t[1]) / 1e6); });
    child.on('error', reject);
    child.on('close', (code) => {
      running.delete(child);
      if (child.stopped) reject(new Error('cancelled'));
      else resolve({ ok: code === 0, log });
    });
  });
}

/** What a file holds, read from FFmpeg's description of it. */
export async function probe(file) {
  const { log } = await ffmpeg(['-i', file]);
  const lines = log.split('\n').filter((l) => /^\s*Stream #/.test(l));
  // A cover picture in a music file is not a video.
  const video = lines.find((l) => /: Video: /.test(l) && !/attached pic/.test(l));
  const audio = lines.find((l) => /: Audio: /.test(l));
  const height = Number(/, \d{2,5}x(\d{2,5})/.exec(video ?? '')?.[1] ?? 0);
  const time = /Duration: (\d+):(\d+):([\d.]+)/.exec(log);
  return {
    video, audio, log,
    duration: time ? Number(time[1]) * 3600 + Number(time[2]) * 60 + Number(time[3]) : 0,
    // Without a name, large pictures are BT.709 and small ones BT.601.
    matrix: !video || /smpte|bt470|bt2020|bt709|gbr|rgb/.test(video) || height < 720 ? 'auto' : 'bt709',
    hdr: !!video && /smpte2084|arib-std-b67/.test(video),
    // The exporter reads H.264 in MP4 itself and knows no rotation and no stretched pixels. Small pictures that do not
    // name their colours are guessed differently by the two decoders of Chromium.
    plain: !!video && /Video: h264/.test(video) && /yuvj?420p[,( ]/.test(video) && (/bt709/.test(video) || height >= 720) && !/rotate\s*:\s*-?[1-9]|rotation of -?(?!0?\.?0+ )[\d.]+/.test(log) && !/\[?SAR (?!1:1\b|0:1\b)\d+:\d+/.test(video),
    plainAudio: !audio || /Audio: (aac|mp3)/.test(audio),
    mp4: /Input #0, mov,mp4/.test(log) && /\.(mp4|m4v)$/i.test(file),
    remux: /Input #0, (mov,mp4|matroska)/.test(log),
  };
}

async function freeName(dir, name) {
  const clean = name.replace(/[^\p{L}\p{N} ._()-]/gu, '_').slice(0, 80) || 'video';
  for (let i = 1; ; i++) {
    const file = path.join(dir, `${clean}${i > 1 ? ` ${i}` : ''}.mp4`);
    if (!(await fs.stat(file).catch(() => null))) return file;
  }
}

async function convert(from, to, info, onProgress) {
  const draft = `${to}.part.mp4`;
  const input = ['-i', from, '-map', '0:v:0', '-map', '0:a:0?', '-progress', 'pipe:1', '-nostats'];
  const sound = info.plainAudio && info.mp4 ? ['-c:a', 'copy'] : ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-af', 'aresample=async=1:first_pts=0'];
  const end = ['-map_metadata', '-1', '-movflags', '+faststart', draft];
  const size = `scale=w=trunc(iw*sar*min(1\\,${LONGEST}/max(iw*sar\\,ih))/2)*2:h=trunc(ih*min(1\\,${LONGEST}/max(iw*sar\\,ih))/2)*2:flags=lanczos:in_color_matrix=${info.hdr ? 'bt709' : info.matrix}:out_color_matrix=bt709:out_range=tv,setsar=1`;
  const color = info.hdr ? 'zscale=t=linear:npl=100,format=gbrpf32le,zscale=p=bt709,tonemap=hable:desat=0,zscale=t=bt709:m=bt709:r=tv,' : '';
  const picture = ['-vf', `${color}${size},format=yuv420p`, '-vsync', 'vfr', '-force_key_frames', 'expr:gte(t,n_forced)', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-color_range', 'tv'];
  const ways = info.plain && info.remux ? [['-c:v', 'copy']] : [];
  ways.push([...picture, '-c:v', 'h264_nvenc', '-preset', 'slow', '-rc', 'vbr_hq', '-cq', '18', '-b:v', '0', '-maxrate', '120M', '-bufsize', '240M']);
  ways.push([...picture, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '17']);
  let log = '';
  try {
    for (const way of ways) {
      const done = await ffmpeg([...input, ...way, ...sound, ...end], (t) => onProgress(info.duration ? Math.min(1, t / info.duration) : 0));
      if (done.ok) return await fs.rename(draft, to);
      log = done.log;
    }
    throw new Error(log.trim().split('\n').slice(-2).join(' '));
  } finally {
    await fs.rm(draft, { force: true }).catch(() => {});
  }
}

/** Puts videos next to the recording, in a form that preview and export both read. */
export function registerImport({ mediaUrl, readJson }) {
  ipcMain.handle('import:pick', async (e) => {
    const res = await dialog.showOpenDialog(BrowserWindow.fromWebContents(e.sender), { properties: ['openFile', 'multiSelections'], filters: [{ name: 'Video', extensions: VIDEO }] });
    return res.filePaths;
  });

  ipcMain.handle('import:add', async (e, { videoPath, file }) => {
    // FFmpeg would also take a picture for a very short video.
    if (!VIDEO.includes(path.extname(file).slice(1).toLowerCase())) throw new Error('no-video');
    const info = await probe(file);
    if (!info.video) throw new Error('no-video');
    const dir = path.dirname(videoPath);
    // Swoop's recordings are all called the same; their folder tells them apart.
    const own = /^swoop_recording\.\w+$/i.test(path.basename(file));
    const name = own ? path.basename(path.dirname(file)) : path.parse(file).name;
    const copy = await freeName(dir, name);
    if (info.plain && info.plainAudio && info.mp4) {
      // A link takes no space and no time, and the picture survives if the original is moved or deleted.
      await fs.link(file, copy).catch(() => fs.copyFile(file, copy));
    } else await convert(file, copy, info, (part) => { if (!e.sender.isDestroyed()) e.sender.send('import:progress', part); });
    // The cursor is not in the picture of a recording, so what it did has to come along.
    const metadata = own ? await readJson(path.join(path.dirname(file), 'swoop_metadata.json')) : null;
    if (metadata) await fs.writeFile(`${copy}.json`, JSON.stringify(metadata));
    return { path: copy, url: mediaUrl(copy), name, hasAudio: !!info.audio, metadata };
  });

  ipcMain.handle('import:cancel', stopImports);
  ipcMain.handle('import:has-audio', async (_e, { file }) => !!(await probe(file)).audio);
}

export function stopImports() {
  for (const child of running) {
    child.stopped = true;
    child.kill();
  }
}

/** The imported videos of a saved project, looked up next to the recording, wherever its folder is now. */
export async function findImports(dir, media, { mediaUrl, readJson }) {
  const found = [];
  const missing = [];
  for (const m of media ?? []) {
    const file = path.join(dir, path.basename(m.path));
    if (await fs.stat(file).catch(() => null)) found.push({ ...m, path: file, url: mediaUrl(file), metadata: await readJson(`${file}.json`) });
    else missing.push(m.name);
  }
  return { found, missing };
}
