import { app, dialog, ipcMain, BrowserWindow, shell } from 'electron';
import { promises as fs } from 'fs';
import path from 'path';
import { runFfmpeg } from './ffmpeg.js';

let job = null;

/** atempo accepts 0.5 to 2, so larger changes are chained. */
function tempo(speed) {
  const steps = [];
  while (speed > 2) { steps.push('atempo=2'); speed /= 2; }
  while (speed < 0.5) { steps.push('atempo=0.5'); speed /= 0.5; }
  if (Math.abs(speed - 1) > 1e-3) steps.push(`atempo=${speed.toFixed(4)}`);
  return steps;
}

/** Sound of the clips, cut and sped up like the picture. `input` is FFmpeg's number of the clip's file, null when it has no sound. Times are seconds of that file. */
export function audioFilter(clips, volume, out = 'out', name = 'a') {
  const parts = clips.map((c, i) => {
    const length = (c.end - c.start) / c.speed;
    // A still picture is silent.
    if (c.speed < 0.1 || c.input === null) return `aevalsrc=0|0:s=48000:d=${length.toFixed(4)}[${name}${i}]`;
    const chain = [`atrim=${c.start.toFixed(4)}:${c.end.toFixed(4)}`, 'asetpts=PTS-STARTPTS', ...tempo(c.speed), 'apad', `atrim=0:${length.toFixed(4)}`];
    // 8 ms fades hide the click a hard cut would make.
    chain.push('afade=t=in:d=0.008', `afade=t=out:st=${Math.max(0, length - 0.008).toFixed(4)}:d=0.008`);
    if (c.volume !== 1) chain.push(`volume=${c.volume.toFixed(3)}`);
    return `[${c.input}:a]${chain.join(',')},aformat=sample_rates=48000:channel_layouts=stereo[${name}${i}]`;
  });
  return `${parts.join(';')};${clips.map((_, i) => `[${name}${i}]`).join('')}concat=n=${clips.length}:v=0:a=1,volume=${volume.toFixed(3)}[${out}]`;
}

/** A layer's sound as one track that is as long as the video, silent wherever the layer is not heard. */
export function layerTrack({ runs, volume }, input, total) {
  const parts = [];
  let at = 0;
  const wait = (until) => { if (until - at > 0.001) parts.push({ start: 0, end: until - at, speed: 1, input: null, volume: 1 }); };
  for (const r of [...runs].sort((a, b) => a.from - b.from)) {
    wait(r.from);
    parts.push({ start: r.start, end: r.start + (r.to - r.from) * r.speed, speed: r.speed, input, volume });
    at = r.to;
  }
  wait(total);
  return parts;
}

/** The same curve as musicVolume() in src/project/music.ts. */
export function musicFilter({ volume, fadeIn, fadeOut, duck, ducked }, total, input, out) {
  const n = (v) => Number(v).toFixed(3);
  const steps = duck.map((s) => `clip((t-${n(s.from - 0.35)})/0.35,0,1)*clip((${n(s.to + 0.7)}-t)/0.7,0,1)`);
  const down = steps.length ? `*(1-${n(1 - ducked)}*clip(${steps.join('+')},0,1))` : '';
  const chain = [`atrim=0:${n(total)}`, 'asetpts=PTS-STARTPTS', 'aformat=sample_rates=48000:channel_layouts=stereo', `volume='${n(volume)}${down}':eval=frame`];
  if (fadeIn > 0) chain.push(`afade=t=in:d=${n(Math.min(fadeIn, total))}:curve=tri`);
  if (fadeOut > 0) chain.push(`afade=t=out:st=${n(Math.max(0, total - fadeOut))}:d=${n(Math.min(fadeOut, total))}:curve=tri`);
  return `[${input}:a]${chain.join(',')}[${out}]`;
}

async function cleanUp() {
  const j = job;
  job = null;
  if (!j) return;
  await j.file?.close().catch(() => {});
  await fs.rm(j.temp, { force: true }).catch(() => {});
  await fs.rm(`${j.temp}.txt`, { force: true }).catch(() => {});
}

export function registerExport() {
  ipcMain.handle('export:begin', async (e, { name }) => {
    const auto = process.env.SWOOP_EXPORT_TO; // used by the end-to-end check
    const res = auto ? { filePath: auto } : await dialog.showSaveDialog(BrowserWindow.fromWebContents(e.sender), {
      defaultPath: path.join(app.getPath('videos'), `${name}.mp4`),
      filters: [{ name: 'MP4', extensions: ['mp4'] }],
    });
    if (!res.filePath) return null;
    await cleanUp();
    const temp = path.join(app.getPath('temp'), `swoop-export-${Date.now()}.mp4`);
    job = { output: res.filePath, temp, file: await fs.open(temp, 'w') };
    return res.filePath;
  });

  ipcMain.handle('export:write', async (_e, { position, data }) => {
    if (!job) throw new Error('No export is running');
    await job.file.write(data, 0, data.byteLength, position);
  });

  ipcMain.handle('export:finish', async (_e, { sources, clips, layers = [], volume, music }) => {
    const { temp, output, file } = job;
    try {
      await file.close();
      job.file = null;
      const args = ['-i', temp];
      const filters = [];
      // Only files that are heard become inputs; the picture is input 0.
      const heard = volume > 0 ? sources.filter((s, i) => s.hasAudio && [...clips, ...layers].some((c) => c.source === i)) : [];
      const total = clips.reduce((sum, c) => sum + (c.end - c.start) / c.speed, 0);
      // Tracks that are played together. All are equally long, because amix would get louder when one ends.
      const tracks = [];
      if (heard.length) {
        for (const s of heard) args.push('-i', s.path);
        const input = (source) => (heard.includes(sources[source]) ? heard.indexOf(sources[source]) + 1 : null);
        filters.push(audioFilter(clips.map((c) => ({ ...c, input: input(c.source) })), volume, 'own'));
        tracks.push('own');
        layers.forEach((l, i) => {
          filters.push(audioFilter(layerTrack(l, input(l.source), total), volume, `layer${i}`, `l${i}x`));
          tracks.push(`layer${i}`);
        });
      }
      if (music) {
        args.push('-stream_loop', '-1', '-ss', String(music.offset), '-i', music.path);
        filters.push(musicFilter(music, total, heard.length + 1, 'song'));
        tracks.push('song');
      }
      // amix divides by the number of tracks, the volume takes that back; the limiter catches peaks.
      const n = tracks.length;
      if (n) filters.push(`${tracks.map((x) => `[${x}]`).join('')}${n > 1 ? `amix=inputs=${n}:duration=first:dropout_transition=0,volume=${n},alimiter=limit=0.95:level=false` : 'anull'}[out]`);
      if (filters.length) {
        await fs.writeFile(`${temp}.txt`, filters.join(';'));
        args.push('-filter_complex_script', `${temp}.txt`, '-map', '0:v', '-map', '[out]', '-c:a', 'aac', '-b:a', '192k');
      }
      const partial = `${output}.part.mp4`;
      try {
        await runFfmpeg([...args, '-c:v', 'copy', '-movflags', '+faststart', partial]);
        await fs.rename(partial, output);
      } finally {
        await fs.rm(partial, { force: true }).catch(() => {});
      }
      return output;
    } finally {
      await cleanUp();
    }
  });

  ipcMain.handle('export:cancel', cleanUp);
  ipcMain.handle('export:reveal', (_e, { path: p }) => shell.showItemInFolder(p));
}
