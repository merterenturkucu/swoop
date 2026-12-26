import { app, ipcMain, shell } from 'electron';
import { spawn } from 'child_process';
import { createHash } from 'crypto';
import { promises as fs, statSync } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { ffmpegPath } from '../ffmpeg.js';
import { closeAll, installPage, listAgents, send, signIn } from './agents.js';
import { startToolServer } from './server.js';

const guideFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'director.md');

/** Runs FFmpeg and resolves to what it reports. */
function ffmpeg(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath, ['-hide_banner', '-nostdin', ...args], { windowsHide: true });
    let log = '';
    child.stderr.on('data', (d) => { log += d; });
    child.on('error', reject);
    child.on('close', (code) => (code === 0 ? resolve(log) : reject(new Error(log.slice(-400)))));
  });
}

/** The stretches in which something can be heard, or null when the recording has no sound track. */
async function findSound({ videoPath, duration }) {
  const log = await ffmpeg(['-i', videoPath, '-vn', '-af', 'silencedetect=noise=-38dB:d=0.5', '-f', 'null', '-']).catch(() => '');
  if (!/Stream #.*Audio/.test(log)) return null;
  const edges = [...log.matchAll(/silence_(start|end): (-?[\d.]+)/g)];
  const sound = [];
  let from = 0;
  for (const [, kind, at] of edges) {
    const t = Math.max(0, Number(at));
    if (kind === 'end') from = t;
    else {
      if (t - from > 0.1) sound.push({ start: from, end: t });
      from = Infinity;
    }
  }
  if (duration - from > 0.1) sound.push({ start: from, end: duration });
  return sound;
}

/**
 * Everything between the editor and the AI programs. Tools run in the editor window, which has the project
 * and can draw it; this side only carries messages.
 */
export function registerAi(getEditor) {
  const dir = path.join(app.getPath('userData'), 'ai');
  const waiting = new Map();
  let next = 0;
  let stop = null;

  function callEditor(kind, payload) {
    return new Promise((resolve, reject) => {
      const editor = getEditor();
      if (!editor) return reject(new Error('No recording is open in the Swoop editor.'));
      const id = ++next;
      waiting.set(id, { resolve, reject });
      editor.webContents.send('ai:ask', { id, kind, ...payload });
    });
  }

  const tools = startToolServer(callEditor);
  const show = (event) => getEditor()?.webContents.send('ai:event', event);
  const halt = () => {
    stop?.();
    stop = null;
  };

  ipcMain.handle('ai:answer', (_e, { id, value }) => {
    waiting.get(id)?.resolve(value);
    waiting.delete(id);
  });
  ipcMain.handle('ai:agents', listAgents);
  ipcMain.handle('ai:sign-in', (_e, { agent }) => signIn(agent));
  ipcMain.handle('ai:install-page', (_e, { agent }) => { const page = installPage(agent); if (page) shell.openExternal(page); });
  ipcMain.handle('ai:stop', halt);
  ipcMain.handle('ai:sound', (_e, args) => findSound(args));
  ipcMain.handle('ai:video', async (_e, { videoPath, keep = [] }) => {
    await fs.mkdir(dir, { recursive: true });
    const nameOf = (p) => `video-${createHash('sha1').update(`${p}${statSync(p).mtimeMs}`).digest('hex').slice(0, 12)}.mp4`;
    const name = nameOf(videoPath);
    const kept = [name, ...keep.map(nameOf)];
    const file = path.join(dir, name);
    for (const old of await fs.readdir(dir)) if (old.startsWith('video-') && !kept.includes(old)) await fs.rm(path.join(dir, old), { force: true });
    if (!(await fs.stat(file).catch(() => null))) {
      const draft = `${file}.part.mp4`;
      await ffmpeg(['-y', '-i', videoPath, '-vf', 'fps=12,scale=1280:-2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '30', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '64k', '-ac', '1', '-movflags', '+faststart', draft]);
      await fs.rename(draft, file);
    }
    return file;
  });
  // A conversation knows the guide it was last given; "briefed" is the version of it.
  const versionOf = (guide) => createHash('sha1').update(guide).digest('hex').slice(0, 12);
  ipcMain.handle('ai:send', async (_e, { turn, briefed, ...job }) => {
    halt();
    await fs.mkdir(dir, { recursive: true });
    const [server, guide] = await Promise.all([tools, fs.readFile(guideFile, 'utf8')]);
    const version = versionOf(guide);
    stop = send({ ...job, tools: server, dir, guide, briefed: Boolean(job.conversation) && briefed === version }, (event) => show({ turn, ...event, ...(event.conversation && { guide: version }) }));
  });

  const chatFile = (videoPath) => path.join(path.dirname(videoPath), 'swoop_chat.json');
  ipcMain.handle('ai:load-chat', (_e, { videoPath }) => fs.readFile(chatFile(videoPath), 'utf8').then(JSON.parse).catch(() => null));
  // One after the other: two writes at once could leave half a file.
  let saving = Promise.resolve();
  ipcMain.handle('ai:save-chat', (_e, { videoPath, chat }) => {
    saving = saving.catch(() => {}).then(() => fs.writeFile(chatFile(videoPath), JSON.stringify(chat, null, 2)));
    return saving;
  });

  return {
    /** For the command line: how to reach the tools. */
    access: async () => {
      const { url, token } = await tools;
      return { url, token };
    },
    /** The editor is gone: nobody is left to answer, and nothing may keep running. */
    closed() {
      halt();
      closeAll();
      for (const { reject } of waiting.values()) reject(new Error('The editor was closed.'));
      waiting.clear();
    },
  };
}
