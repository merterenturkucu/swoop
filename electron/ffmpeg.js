import { spawn } from 'child_process';
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg';

/** Bundled FFmpeg. Only used to put sound into exported files; recording has its own engine. */
export const ffmpegPath = ffmpegInstaller.path.replace('app.asar\\', 'app.asar.unpacked\\');

/** Runs FFmpeg to completion. Rejects with the tail of its error output. */
export function runFfmpeg(args) {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpegPath, ['-hide_banner', '-nostdin', '-v', 'error', '-y', ...args], {
      windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'],
    });
    let err = '';
    p.stderr.on('data', (d) => { err = (err + d).slice(-2000); });
    p.on('error', reject);
    p.on('close', (code) => (code === 0 ? resolve() : reject(new Error(err.trim() || `FFmpeg exited with ${code}`))));
  });
}
