import { app } from 'electron';
import { spawn, execFile } from 'child_process';
import { fileURLToPath } from 'url';
import { EventEmitter } from 'events';

const exe = app.isPackaged
  ? `${process.resourcesPath}\\swoop-engine.exe`
  : fileURLToPath(new URL('../engine/target/release/swoop-engine.exe', import.meta.url));

export function listMics() {
  return new Promise((resolve) => {
    execFile(exe, ['mics'], { windowsHide: true, encoding: 'utf8' }, (err, out) => {
      try { resolve(err ? [] : JSON.parse(out)); } catch { resolve([]); }
    });
  });
}

/**
 * One recording. Emits every event the engine prints ('ready', 'tick', 'done', 'discarded', 'error').
 * The engine finishes the file by itself if this process disappears, because its stdin closes.
 */
export class Recording extends EventEmitter {
  constructor(request) {
    super();
    this.proc = spawn(exe, ['record', JSON.stringify(request)], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    this.proc.stdin.on('error', () => {});
    let buffer = '';
    let ended = false;
    let log = '';
    const emit = (e) => {
      if (ended) return;
      ended = ['done', 'discarded', 'error'].includes(e.event);
      this.emit(e.event === 'error' ? 'failed' : e.event, e);
    };
    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (d) => {
      buffer += d;
      const lines = buffer.split('\n');
      buffer = lines.pop();
      for (const line of lines) if (line.trim()) emit(JSON.parse(line));
    });
    this.proc.stderr.on('data', (d) => { log = (log + d).slice(-2000); });
    this.proc.on('error', (e) => emit({ event: 'error', message: e.message }));
    this.proc.on('close', (code) => emit({ event: 'error', message: log.trim() || `engine exited with ${code}` }));
  }

  send(command) {
    if (this.proc.stdin.writable) this.proc.stdin.write(`${command}\n`);
  }
}
