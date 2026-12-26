import { app, BrowserWindow, desktopCapturer, dialog, globalShortcut, ipcMain, nativeTheme, protocol, screen, shell } from 'electron';
import { createReadStream, promises as fs, watch } from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { registerAi } from './ai/index.js';
import { Recording, listMics } from './engine.js';
import { registerExport } from './exporter.js';
import { findImports, registerImport, stopImports } from './importer.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const useDevServer = !app.isPackaged && !process.argv.includes('--dist');
const icon = path.join(root, 'public', 'icon.ico');

// The engine ignores this combination, so it never shows up as a key press in the video.
const RECORD_SHORTCUT = 'Control+Shift+F9';
const BAR = { width: 640, height: 76 };

protocol.registerSchemesAsPrivileged([
  { scheme: 'swoop', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } },
]);
app.commandLine.appendSwitch('disable-renderer-backgrounding');

let recorder = null;
let editor = null;
let pickers = [];
let ai = null;

function load(win, hash) {
  if (useDevServer) win.loadURL(`http://localhost:1420/#${hash}`);
  else win.loadFile(path.join(root, 'dist', 'index.html'), { hash });
}

/** Shows a window once it has something to show. For see-through windows "ready-to-show" sometimes never comes, so a loaded page is enough. */
function showWhenReady(win) {
  const show = () => { if (!win.isDestroyed() && !win.isVisible()) win.show(); };
  win.once('ready-to-show', show);
  win.webContents.once('did-finish-load', () => setTimeout(show, 400));
}

function harden(win) {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
}

const webPreferences = { preload: path.join(root, 'electron', 'preload.cjs'), contextIsolation: true, sandbox: true };

// ---------------------------------------------------------------- windows

function openRecorder() {
  if (recorder) return recorder.show();
  const { workArea } = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  recorder = new BrowserWindow({
    ...BAR,
    x: Math.round(workArea.x + (workArea.width - BAR.width) / 2),
    y: workArea.y + 24,
    frame: false, transparent: true, resizable: false, maximizable: false, alwaysOnTop: true, show: false, hasShadow: false,
    title: 'Swoop', icon, webPreferences,
  });
  recorder.setAlwaysOnTop(true, 'screen-saver');
  // Keeps the bar out of every screen capture, including ours.
  recorder.setContentProtection(true);
  harden(recorder);
  showWhenReady(recorder);
  recorder.on('closed', () => { recorder = null; });
  load(recorder, 'recorder');
}

// The ground of the editor, as in src/ui/base.css.
const base = () => (nativeTheme.shouldUseDarkColors ? '#1f2125' : '#dfe2e7');
const overlay = () => ({ color: '#00000000', symbolColor: nativeTheme.shouldUseDarkColors ? '#ffffff' : '#1b1b1f', height: 47 });

function openEditor(videoPath) {
  editor?.destroy();
  ai.closed();
  editor = new BrowserWindow({
    width: 1360, height: 860, minWidth: 1040, minHeight: 660, show: false, title: 'Swoop', icon,
    titleBarStyle: 'hidden', titleBarOverlay: overlay(),
    backgroundColor: base(),
    webPreferences,
  });
  harden(editor);
  const win = editor;
  showWhenReady(win);
  win.on('closed', () => {
    if (editor !== win) return;
    editor = null;
    stopWatching();
    ai.closed();
    if (!recorder) app.quit();
  });
  load(win, `editor?path=${encodeURIComponent(videoPath)}`);
  recorder?.destroy();
}

// Light or dark, if the user chose one that differs from Windows.
const themeFile = () => path.join(app.getPath('userData'), 'theme.txt');

/** Switches the editor to the other theme. Choosing what Windows uses anyway means following Windows again. */
ipcMain.handle('app:toggle-theme', async () => {
  const dark = !nativeTheme.shouldUseDarkColors;
  nativeTheme.themeSource = 'system';
  if (nativeTheme.shouldUseDarkColors !== dark) nativeTheme.themeSource = dark ? 'dark' : 'light';
  await fs.writeFile(themeFile(), nativeTheme.themeSource);
});

nativeTheme.on('updated', () => {
  editor?.setTitleBarOverlay(overlay());
  editor?.setBackgroundColor(base());
});

/** Opens a selection layer on every display. Resolves to { displayId, rect } in DIP, or null. */
function pickArea() {
  return new Promise((resolve) => {
    recorder?.hide();
    const finish = (result) => {
      if (pickers.length === 0) return;
      const open = pickers;
      pickers = [];
      ipcMain.removeHandler('picker:done');
      for (const p of open) p.destroy();
      recorder?.show();
      resolve(result);
    };
    pickers = screen.getAllDisplays().map((d) => {
      const win = new BrowserWindow({
        ...d.bounds, frame: false, transparent: true, resizable: false, movable: false, skipTaskbar: true, hasShadow: false,
        enableLargerThanScreen: true, webPreferences,
      });
      win.setAlwaysOnTop(true, 'screen-saver');
      harden(win);
      win.on('closed', () => finish(null)); // for example with Alt+F4
      load(win, `picker?display=${d.id}`);
      return win;
    });
    ipcMain.handle('picker:done', (_e, result) => finish(result));
  });
}

// ---------------------------------------------------------------- recording

let recording = null;
let status = { state: 'idle' };

function setStatus(next) {
  status = next;
  recorder?.webContents.send('recording', status);
}

function toRequest({ source, systemAudio, mic, fps }) {
  const dir = path.join(app.getPath('downloads'), 'swoop_recordings', `session_${Date.now()}`);
  const base = { dir, fps, systemAudio, mic: mic || null };
  if (source.type === 'window') return { ...base, window: source.hwnd };
  const display = screen.getAllDisplays().find((d) => d.id === source.displayId) || screen.getPrimaryDisplay();
  const full = screen.dipToScreenRect(null, display.bounds);
  if (source.type !== 'area') return { ...base, area: [full.x, full.y, full.width, full.height] };
  // The selection is measured from the display's own corner in DIP; the engine wants physical desktop pixels.
  const k = display.scaleFactor;
  const { x, y, width, height } = source.rect;
  return { ...base, area: [full.x + x * k, full.y + y * k, width * k, height * k].map(Math.round) };
}

let lastOptions = null;

function startRecording(options) {
  if (recording) return;
  lastOptions = options;
  const run = new Recording(toRequest(options));
  recording = run;
  const seconds = options.countdown ?? 3;
  const goAt = Date.now() + seconds * 1000;
  setStatus({ state: 'countdown', goAt });

  const release = (next) => {
    clearTimeout(run.timer);
    recording = null;
    setStatus(next);
  };
  run.on('ready', (e) => {
    console.log(`Recording with ${e.encoder} on ${e.gpu}, ${e.width}x${e.height}`);
    run.timer = setTimeout(() => {
      run.send('go');
      setStatus({ state: 'recording', seconds: 0, level: 0, audioFailed: e.audioFailed });
    }, Math.max(0, goAt - Date.now()));
  });
  run.on('tick', (e) => { if (status.state === 'recording') setStatus({ ...status, seconds: e.seconds, level: e.level }); });
  run.on('done', (e) => { release({ state: 'idle' }); openEditor(e.path); });
  run.on('discarded', () => release({ state: 'idle' }));
  run.on('failed', (e) => {
    console.error('Recording failed:', e.message);
    release({ state: 'idle', error: e.message });
  });
}

function stopRecording() {
  if (status.state === 'countdown') return discardRecording();
  if (status.state !== 'recording') return;
  setStatus({ state: 'saving' });
  recording.send('stop');
}

function discardRecording() {
  if (!recording) return;
  clearTimeout(recording.timer);
  recording.send('discard');
}

ipcMain.handle('recorder:status', () => status);
ipcMain.handle('recorder:start', (_e, options) => startRecording(options));
ipcMain.handle('recorder:stop', stopRecording);
ipcMain.handle('recorder:discard', discardRecording);
ipcMain.handle('recorder:pick-area', pickArea);
ipcMain.handle('recorder:resize', (_e, { width, height }) => {
  if (!recorder) return;
  const b = recorder.getBounds();
  recorder.setBounds({ x: Math.round(b.x + (b.width - width) / 2), y: b.y, width, height });
});
ipcMain.handle('recorder:devices', async () => ({
  mics: await listMics(),
  displays: screen.getAllDisplays().map((d) => ({ id: d.id, label: d.label, width: Math.round(d.size.width * d.scaleFactor), height: Math.round(d.size.height * d.scaleFactor), hz: d.displayFrequency })),
}));
ipcMain.handle('recorder:windows', async () => {
  const own = BrowserWindow.getAllWindows().map((w) => Number(w.getNativeWindowHandle().readBigInt64LE()));
  const sources = await desktopCapturer.getSources({ types: ['window'], thumbnailSize: { width: 280, height: 176 }, fetchWindowIcons: true });
  return sources
    .map((s) => ({ hwnd: Number(s.id.split(':')[1]), title: s.name, thumbnail: s.thumbnail.isEmpty() ? null : s.thumbnail.toDataURL(), icon: s.appIcon && !s.appIcon.isEmpty() ? s.appIcon.toDataURL() : null }))
    .filter((w) => !own.includes(w.hwnd));
});
ipcMain.handle('recorder:open-file', async () => {
  const res = await dialog.showOpenDialog(recorder, {
    defaultPath: path.join(app.getPath('downloads'), 'swoop_recordings'), properties: ['openFile'],
    filters: [{ name: 'Video', extensions: ['mp4', 'webm', 'mov'] }],
  });
  if (res.filePaths[0]) openEditor(res.filePaths[0]);
});
ipcMain.handle('app:minimize', (e) => BrowserWindow.fromWebContents(e.sender)?.minimize());
ipcMain.handle('app:quit', () => app.quit());

// ---------------------------------------------------------------- editor

const mediaUrl = (p) => `swoop://media/${path.resolve(p).split(path.sep).map(encodeURIComponent).join('/')}`;
const readJson = (p) => fs.readFile(p, 'utf8').then(JSON.parse).catch(() => null);

let watcher = null;
let watchTimer = null;

function stopWatching() {
  clearTimeout(watchTimer);
  watcher?.close();
  watcher = null;
}

ipcMain.handle('editor:load', async (_e, { path: videoPath }) => {
  const dir = path.dirname(videoPath);
  const projectPath = path.join(dir, 'swoop_project.json');
  const metaPath = path.join(dir, 'swoop_metadata.json');
  await fs.access(videoPath);

  // Lets tools/swoop-agent.mjs find what is open and reach the editing tools.
  await fs.writeFile(path.join(app.getPath('userData'), 'active_session.json'), JSON.stringify({
    videoPath, sessionDir: dir, metaPath, projectPath, openedAt: Date.now(), tools: await ai.access(),
  }, null, 2));

  stopWatching();
  watcher = watch(dir, (_type, file) => {
    if (file !== 'swoop_project.json') return;
    clearTimeout(watchTimer);
    watchTimer = setTimeout(async () => {
      const project = await readJson(projectPath);
      if (project?.updatedBy === 'agent') editor?.webContents.send('project-external-update', project);
    }, 120);
  });
  const project = await readJson(projectPath);
  return { videoPath, videoUrl: mediaUrl(videoPath), name: path.basename(dir), metadata: await readJson(metaPath), project, imports: await findImports(dir, project?.media, { mediaUrl, readJson }) };
});

ipcMain.handle('editor:save', async (_e, { videoPath, project }) => {
  const file = path.join(path.dirname(videoPath), 'swoop_project.json');
  await fs.writeFile(`${file}.tmp`, JSON.stringify(project, null, 2));
  await fs.rename(`${file}.tmp`, file);
});

const FILES = {
  image: { name: 'Image', extensions: ['png', 'jpg', 'jpeg', 'webp'] },
  music: { name: 'Audio', extensions: ['mp3', 'm4a', 'wav', 'ogg', 'flac', 'aac'] },
};

/** Asks for a picture or a piece of music. Copied next to the video so the project keeps working if the original moves. */
ipcMain.handle('editor:pick-file', async (_e, { videoPath, kind }) => {
  const res = await dialog.showOpenDialog(editor, { properties: ['openFile'], filters: [FILES[kind]] });
  const picked = res.filePaths[0];
  if (!picked) return null;
  const dir = path.dirname(videoPath);
  const { name, ext } = path.parse(picked);
  let copy = path.join(dir, `${name}${ext}`);
  if (path.resolve(copy) !== path.resolve(picked)) {
    for (let i = 2; await fs.access(copy).then(() => true, () => false); i++) copy = path.join(dir, `${name} ${i}${ext}`);
    await fs.copyFile(picked, copy);
  }
  return { url: mediaUrl(copy), path: copy, name: path.basename(copy) };
});

/** Pictures and music that lie next to the recording, so an AI can use what the user brought. */
ipcMain.handle('editor:files', async (_e, { videoPath }) => {
  const dir = path.dirname(videoPath);
  const names = await fs.readdir(dir).catch(() => []);
  return names.flatMap((name) => {
    const ext = path.extname(name).slice(1).toLowerCase();
    const kind = Object.keys(FILES).find((k) => FILES[k].extensions.includes(ext));
    return kind ? [{ kind, name, path: path.join(dir, name), url: mediaUrl(path.join(dir, name)) }] : [];
  });
});

ipcMain.handle('editor:reveal', (_e, { videoPath }) => shell.showItemInFolder(videoPath));
ipcMain.handle('editor:new-recording', () => { openRecorder(); editor?.close(); });

const MIME = { '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp3': 'audio/mpeg', '.m4a': 'audio/mp4', '.aac': 'audio/aac', '.wav': 'audio/wav', '.ogg': 'audio/ogg', '.flac': 'audio/flac' };

/**
 * Bytes `start` to `end` of a file. Not Readable.toWeb: that of this Node throws where nothing can catch it when the page
 * stops reading at the wrong moment, and videos are left half read all the time.
 */
function readPart(file, start, end) {
  const stream = createReadStream(file, { start, end });
  let over = false;
  const finish = (last) => { if (!over) { over = true; last(); } };
  stream.pause();
  return new ReadableStream({
    start(controller) {
      stream.on('data', (chunk) => {
        if (over) return;
        controller.enqueue(new Uint8Array(chunk));
        if (controller.desiredSize <= 0) stream.pause();
      });
      stream.on('end', () => finish(() => controller.close()));
      stream.on('error', (e) => finish(() => controller.error(e)));
    },
    pull() { stream.resume(); },
    cancel() { finish(() => stream.destroy()); },
  }, { highWaterMark: 4 });
}

/** Serves local media with byte ranges, which seeking and the exporter depend on. */
async function serveMedia(request) {
  const file = decodeURIComponent(new URL(request.url).pathname).slice(1);
  const type = MIME[path.extname(file).toLowerCase()];
  const stat = type && (await fs.stat(file).catch(() => null));
  if (!stat) return new Response('Not found', { status: 404 });
  const headers = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Range' };
  const range = /bytes=(\d+)-(\d*)/.exec(request.headers.get('range') || '');
  const start = range ? Number(range[1]) : 0;
  const end = range?.[2] ? Math.min(Number(range[2]), stat.size - 1) : stat.size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${stat.size}` } });
  headers['Content-Length'] = String(end - start + 1);
  if (range) headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`;
  return new Response(readPart(file, start, end), { status: range ? 206 : 200, headers });
}

// ---------------------------------------------------------------- lifecycle

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => (editor ?? recorder)?.focus());
  app.setAppUserModelId('com.swoop.app');
  registerExport();
  registerImport({ mediaUrl, readJson });
  ai = registerAi(() => editor);
  app.whenReady().then(async () => {
    const theme = await fs.readFile(themeFile(), 'utf8').catch(() => '');
    if (theme === 'dark' || theme === 'light') nativeTheme.themeSource = theme;
    protocol.handle('swoop', serveMedia);
    const open = process.argv.find((a) => a.startsWith('--open='));
    if (open) openEditor(open.slice(7));
    else openRecorder();
    globalShortcut.register(RECORD_SHORTCUT, () => {
      if (recording) stopRecording();
      else if (recorder && lastOptions) startRecording(lastOptions);
    });
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { ai.closed(); stopImports(); });
}
