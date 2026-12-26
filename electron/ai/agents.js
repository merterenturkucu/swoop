import { spawn } from 'child_process';
import { existsSync, promises as fs, readFileSync } from 'fs';
import os from 'os';
import path from 'path';
import { groupByEffort, known, withEffort } from './models.js';

/**
 * The AI programs the user has installed. Swoop starts them the way a terminal would: each uses its own
 * sign-in, and Swoop never sees, stores or asks for a password or key.
 */
const home = os.homedir();
const local = process.env.LOCALAPPDATA ?? path.join(home, 'AppData', 'Local');
const PLACES = [path.join(home, '.local', 'bin'), path.join(local, 'Programs', 'OpenAI', 'Codex', 'bin'), path.join(local, 'agy', 'bin'), path.join(process.env.APPDATA ?? '', 'npm')];

/** Finds a program as { file, before }: npm installs a .cmd that only starts something else, which we start directly. */
function find(name) {
  for (const dir of [...(process.env.PATH ?? '').split(path.delimiter), ...PLACES].filter(Boolean)) {
    const exe = path.join(dir, `${name}.exe`);
    if (existsSync(exe)) return { file: exe, before: [] };
    const cmd = path.join(dir, `${name}.cmd`);
    if (!existsSync(cmd)) continue;
    const target = /%~?dp0%?\\([^"]+\.(?:exe|[cm]?js))"/i.exec(readFileSync(cmd, 'utf8'))?.[1];
    if (!target) continue;
    const file = path.join(dir, target);
    return /\.exe$/i.test(file) ? { file, before: [] } : { file: 'node', before: [file] };
  }
  return null;
}

function environment(extra) {
  const env = { ...process.env, ...extra };
  // Left over when Swoop itself was started from an AI session; the program would think it is part of that one.
  if (env.CLAUDECODE) for (const key of ['CLAUDECODE', 'CLAUDE_CODE_CHILD_SESSION', 'CLAUDE_CODE_SESSION_ID', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_SIMPLE']) delete env[key];
  return env;
}

function start(program, args, options = {}) {
  return spawn(program.file, [...program.before, ...args], { windowsHide: true, cwd: options.cwd, env: environment(options.env) });
}

function killTree(child) {
  if (child.exitCode === null && child.pid) spawn('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true });
}

/** Runs a short command and returns what it printed. */
function ask(program, args, { input, until, timeout = 15000 } = {}) {
  return new Promise((resolve) => {
    const child = start(program, args);
    let out = '';
    let err = '';
    const finish = (code) => {
      clearTimeout(timer);
      resolve({ code, out, err });
    };
    const timer = setTimeout(() => { killTree(child); finish(-1); }, timeout);
    child.stdout.on('data', (d) => {
      out += d;
      if (until?.(out, child)) { killTree(child); finish(0); }
    });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', () => finish(-1));
    child.on('close', finish);
    child.stdin.on('error', () => {});
    if (input) child.stdin.write(input);
    else child.stdin.end();
  });
}

const parse = (line) => {
  try {
    return JSON.parse(line);
  } catch {
    return null;
  }
};

const toml = JSON.stringify; // a JSON string is a valid TOML string

const CLAUDE = [
  '-p', '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
  // The user's own settings stay, because their sign-in may live there. Everything else but our tools is off.
  '--setting-sources', 'user', '--settings', '{"disableAllHooks":true}', '--disable-slash-commands', '--strict-mcp-config', '--tools', '',
];

/**
 * Each program stays open between messages. `open` says how to start it for a conversation, and `talk` returns how
 * to speak with it once it runs: `begin` (before the first message), `say`, `interrupt` (null when it has none) and
 * `read` for every line it prints. `key` is what a running program cannot change: when it differs, the program is
 * started again and takes up the same conversation.
 */
const AGENTS = {
  claude: {
    name: 'Claude Code',
    page: 'https://code.claude.com/docs/en/setup',
    login: ['auth', 'login'],
    async status(program) {
      const s = parse((await ask(program, ['auth', 'status'])).out) ?? {};
      return { signedIn: s.loggedIn === true, account: s.authMethod === 'api_key' ? 'key' : 'plan' };
    },
    async models(program) {
      const { out } = await ask(program, CLAUDE, {
        input: `${JSON.stringify({ type: 'control_request', request_id: 'models', request: { subtype: 'initialize' } })}\n`,
        until: (sofar) => /"type":"control_response".*\n/.test(sofar),
      });
      const list = out.split('\n').map(parse).find((m) => m?.type === 'control_response')?.response?.response?.models ?? [];
      const models = list.filter((m) => !m.overflow).map((m) => ({ id: m.value === 'default' ? '' : m.value, name: m.displayName, about: m.description, efforts: known(m.supportedEffortLevels) }));
      return models.length > 0 ? models : [{ id: '', name: '' }];
    },
    key: ({ model, effort }) => `${model}|${effort}`,
    async open({ tools, dir, guide, model, effort, conversation }) {
      const config = path.join(dir, 'claude-tools.json');
      const manual = path.join(dir, 'guide.md');
      await fs.writeFile(config, JSON.stringify({ mcpServers: { swoop: { type: 'http', url: tools.url, headers: { Authorization: 'Bearer ${SWOOP_TOOLS_KEY}' } } } }));
      await fs.writeFile(manual, guide);
      return {
        args: [
          ...CLAUDE, '--include-partial-messages', '--mcp-config', config, '--allowedTools', 'mcp__swoop', '--permission-mode', 'dontAsk',
          '--system-prompt-file', manual, ...(model ? ['--model', model] : []), ...(effort ? ['--effort', effort] : []), ...(conversation ? ['--resume', conversation] : []),
        ],
        env: { CLAUDE_CODE_MAX_RETRIES: '4' },
      };
    },
    talk: ({ write, emit }) => ({
      say: ({ text }) => write({ type: 'user', message: { role: 'user', content: text } }),
      interrupt: () => write({ type: 'control_request', request_id: `stop-${Date.now()}`, request: { subtype: 'interrupt' } }),
      read(e) {
        if (e.type === 'system' && e.subtype === 'init') emit({ conversation: e.session_id });
        else if (e.type === 'system' && e.subtype === 'api_retry' && e.attempt >= 2) emit({ waiting: true });
        else if (e.type === 'stream_event' && e.event?.type === 'content_block_start' && e.event.content_block?.type === 'text') emit({ block: true });
        else if (e.type === 'stream_event' && e.event?.delta?.type === 'text_delta') emit({ text: e.event.delta.text });
        else if (e.type === 'result') emit(e.is_error || e.subtype !== 'success' ? { error: e.result || e.errors?.join('\n') || e.subtype } : { done: true });
      },
    }),
  },

  codex: {
    name: 'Codex',
    page: 'https://developers.openai.com/codex/cli',
    login: ['login'],
    async status(program) {
      const { code, out, err } = await ask(program, ['login', 'status']);
      return { signedIn: code === 0, account: /api key/i.test(out + err) ? 'key' : 'plan' };
    },
    async models(program) {
      const lines = (out) => out.split('\n').map(parse);
      const send = (o) => `${JSON.stringify(o)}\n`;
      let asked = false;
      const { out } = await ask(program, ['app-server'], {
        input: send({ id: 1, method: 'initialize', params: { clientInfo: { name: 'swoop', title: 'Swoop', version: '1.0.0' } } }),
        until: (sofar, child) => {
          const got = lines(sofar);
          if (!asked && got.some((m) => m?.id === 1)) {
            asked = true;
            child.stdin.write(send({ method: 'initialized' }) + send({ id: 2, method: 'model/list', params: {} }));
          }
          return got.some((m) => m?.id === 2);
        },
      });
      const list = lines(out).find((m) => m?.id === 2)?.result?.data ?? [];
      this.list = list.filter((m) => !m.hidden && m.inputModalities?.includes('image'))
        .map((m) => ({ id: m.id, name: m.displayName, about: m.description, efforts: known(m.supportedReasoningEfforts?.map((e) => e.reasoningEffort)), effort: m.defaultReasoningEffort, first: m.isDefault }));
      return [{ id: '', name: '' }, ...this.list.map(({ first, ...m }) => m)];
    },
    key: () => '', // takes the model and the effort with every message
    async open() {
      const set = (key, value) => ['-c', `${key}=${value}`];
      return {
        args: [
          'app-server', ...['shell_tool', 'apps', 'plugins', 'multi_agent', 'image_generation', 'goals', 'hooks'].flatMap((f) => ['--disable', f]),
          ...set('sandbox_mode', '"read-only"'), ...set('approval_policy', '"never"'), ...set('web_search', '"disabled"'), ...set('notify', '[]'),
        ],
      };
    },
    talk({ write, emit }) {
      const answers = new Map();
      let next = 0;
      let thread = null;
      let turn = null;
      let part = null;
      const call = (method, params) => new Promise((resolve, reject) => {
        const id = ++next;
        answers.set(id, { resolve, reject });
        write({ id, method, params });
      });
      const pick = (model, effort) => {
        const m = this.list?.find((x) => x.id === model) ?? this.list?.find((x) => x.first);
        return { model: m?.id ?? null, effort: effort || m?.effort || null };
      };
      return {
        async begin({ tools, dir, guide, model, conversation }) {
          await call('initialize', { clientInfo: { name: 'swoop', title: 'Swoop', version: '1.0.0' } });
          write({ method: 'initialized' });
          // This way of running it reads the user's own settings. Their other tool servers may do anything, so each is turned off by name.
          const { config } = await call('config/read', {});
          const servers = Object.fromEntries(Object.keys(config?.mcp_servers ?? {}).map((name) => [name, { enabled: false }]));
          servers.swoop = { url: tools.url, bearer_token_env_var: 'SWOOP_TOOLS_KEY', default_tools_approval_mode: 'approve', tool_timeout_sec: 600 };
          const options = { model: pick(model).model, cwd: dir, approvalPolicy: 'never', sandbox: 'read-only', developerInstructions: guide, config: { mcp_servers: servers } };
          const opened = await (conversation ? call('thread/resume', { threadId: conversation, excludeTurns: true, ...options }) : call('thread/start', options));
          const { data = [] } = await call('mcpServerStatus/list', { threadId: opened.thread.id });
          const other = data.find((s) => s.name !== 'swoop' && Object.keys(s.tools ?? {}).length > 0);
          if (other) throw new Error(`Codex could not be limited to Swoop's tools (${other.name}).`);
          thread = opened.thread.id;
          emit({ conversation: thread });
        },
        async say({ text, model, effort }) {
          part = null;
          await call('turn/start', { threadId: thread, input: [{ type: 'text', text, text_elements: [] }], ...pick(model, effort) });
        },
        interrupt() {
          if (!turn) return false;
          call('turn/interrupt', { threadId: thread, turnId: turn }).catch(() => {});
        },
        read(e) {
          if (e.id !== undefined && !e.method) {
            const waiting = answers.get(e.id);
            answers.delete(e.id);
            if (e.error) waiting?.reject(new Error(e.error.message));
            else waiting?.resolve(e.result);
          } else if (e.id !== undefined) write({ id: e.id, error: { code: -32601, message: 'Swoop does not offer this.' } }); // nobody is there to approve anything
          else if (e.method === 'turn/started') turn = e.params.turn.id;
          else if (e.method === 'item/agentMessage/delta') {
            emit({ block: e.params.itemId !== part, text: e.params.delta });
            part = e.params.itemId;
          } else if (e.method === 'error' && e.params.willRetry) emit({ waiting: true });
          else if (e.method === 'turn/completed') {
            turn = null;
            emit(e.params.turn.status === 'completed' ? { done: true } : { error: e.params.turn.error?.message ?? e.params.turn.status });
          }
        },
      };
    },
  },

  agy: {
    name: 'Antigravity',
    page: 'https://antigravity.google/docs/cli',
    login: ['login'],
    video: true,
    async status(program) {
      const { code, out } = await ask(program, ['models'], { timeout: 25000 });
      this.list = groupByEffort(out.split('\n').map((l) => /^(\S+)\t(.+?)\s*$/.exec(l)).filter(Boolean).map(([, id, name]) => ({ id, name })));
      return { signedIn: code === 0 && this.list.length > 0, account: 'plan' };
    },
    async models() {
      return [{ id: '', name: '' }, ...(this.list ?? [])];
    },
    key: ({ model, effort }) => `${model}|${effort}`,
    async open({ tools, dir, model, effort, conversation }) {
      await fs.mkdir(path.join(dir, '.agents'), { recursive: true });
      // Its other models, such as Claude, see only pictures.
      const watches = !model || model.startsWith('gemini');
      // It takes tool servers only from a file; this one lies in Swoop's own folder, not in the user's settings.
      await fs.writeFile(path.join(dir, '.agents', 'mcp_config.json'), JSON.stringify({ mcpServers: { swoop: { serverUrl: watches ? `${tools.url}?video` : tools.url, headers: { Authorization: `Bearer ${tools.token}` } } } }));
      const permissions = { allow: ['mcp(swoop/*)'], deny: ['command(*)', 'unsandboxed(*)', 'write_file(*)', 'read_url(*)', 'execute_url(*)', 'download_url(*)'] };
      return { args: ['--no-server', '--input-format', 'stream-json', '--output-format', 'stream-json', '--settings', JSON.stringify({ permissions }), ...(model ? ['--model', withEffort(this.list ?? [], model, effort)] : []), ...(conversation ? ['--conversation', conversation] : [])] };
    },
    talk({ write, emit }) {
      let step;
      return {
        // It has no option for instructions, so they open the conversation, and come again when they have changed.
        say: ({ text, guide, briefed }) => write({ event: 'user', message: { content: briefed ? text : `${guide}\n\n---\n\n${text}` } }),
        interrupt: null,
        read(e) {
          if (e.event === 'init') emit({ conversation: e.conversation_id });
          const now = e.event === 'step_update' ? e.step_update : null;
          if (now?.step_type === 'agent_response' && now.text_delta) {
            emit({ block: now.step_index !== step, text: now.text_delta });
            step = now.step_index;
          }
          if (e.event === 'result') {
            step = undefined;
            emit(e.result?.status === 'SUCCESS' ? { done: true } : { error: e.result?.error || e.result?.status });
          }
        },
      };
    },
  },
};

/** What is installed, whether it is signed in, and which models it has. */
export async function listAgents() {
  return Promise.all(Object.entries(AGENTS).map(async ([id, agent]) => {
    const program = find(id);
    const about = { id, name: agent.name, video: agent.video === true };
    if (!program) return { ...about, installed: false, signedIn: false, models: [] };
    const status = await agent.status(program);
    return { ...about, installed: true, ...status, models: status.signedIn ? await agent.models(program) : [] };
  }));
}

export const installPage = (id) => AGENTS[id]?.page;

/** Opens the program's own sign-in in a terminal window. */
export function signIn(id) {
  const program = find(id);
  if (!program) return;
  const line = [program.file, ...program.before, ...AGENTS[id].login].map((a) => `"${a}"`).join(' ');
  spawn('cmd.exe', ['/d', '/s', '/c', `start "Swoop" ${line}`], { windowsVerbatimArguments: true, env: environment(), detached: true, stdio: 'ignore' }).unref();
}

const IDLE = 30 * 60 * 1000;
const STOP = 4000;

/** One program that is running, with the conversation it is in. It answers one message at a time. */
class Live {
  conversation;
  turn = null;
  closed = false;

  constructor(id, program, job) {
    this.id = id;
    this.key = AGENTS[id].key(job);
    this.conversation = job.conversation;
    this.ready = this.start(program, job);
    this.ready.catch(() => {}); // told to whoever waits for it
  }

  async start(program, job) {
    const agent = AGENTS[this.id];
    const { args, env } = await agent.open(job);
    if (this.closed) throw new Error('closed');
    const child = start(program, args, { cwd: job.dir, env: { ...env, SWOOP_TOOLS_KEY: job.tools.token } });
    this.child = child;
    let rest = '';
    let complaint = '';
    this.talk = agent.talk({ write: (o) => { if (child.stdin.writable) child.stdin.write(`${JSON.stringify(o)}\n`); }, emit: (e) => this.hear(e) });
    const read = (line) => {
      const e = parse(line);
      if (e) this.talk.read(e);
    };
    child.stdout.setEncoding('utf8').on('data', (part) => {
      const lines = (rest + part).split('\n');
      rest = lines.pop();
      lines.forEach(read);
    });
    child.stderr.setEncoding('utf8').on('data', (part) => { complaint = (complaint + part).slice(-2000); });
    child.stdin.on('error', () => {});
    const gone = new Promise((_, reject) => {
      const end = (message) => {
        this.closed = true;
        this.hear({ error: message });
        reject(new Error(message));
      };
      child.on('error', (e) => end(e.message));
      child.on('close', (code) => {
        read(rest);
        end(complaint.trim() || `${agent.name} (${code})`);
      });
    });
    gone.catch(() => {});
    await Promise.race([this.talk.begin?.(job), gone]);
  }

  hear(e) {
    if (e.conversation) this.conversation = e.conversation;
    const { turn } = this;
    if (!turn) return;
    if (!turn.stopped) turn.emit(e);
    if (!e.done && !e.error) return;
    this.turn = null;
    turn.finish();
    if (!this.closed) this.rest = setTimeout(() => this.close(), IDLE);
  }

  /** Sends one message once the one before is over. Returns a function that stops it. */
  say(job, emit) {
    clearTimeout(this.rest);
    const turn = { emit, stopped: false };
    turn.over = new Promise((resolve) => { turn.finish = resolve; });
    this.turn = turn;
    this.ready.then(() => !turn.stopped && this.talk.say(job)).catch((e) => {
      if (this.turn === turn) this.hear({ error: e.message });
      this.close();
    });
    return () => {
      if (turn.stopped || this.turn !== turn) return;
      turn.stopped = true;
      // What it still says about this message is not passed on. If it cannot be interrupted, or does not listen, it is ended.
      if (!this.talk?.interrupt || this.talk.interrupt() === false) return this.close();
      const timer = setTimeout(() => this.close(), STOP);
      turn.over.then(() => clearTimeout(timer));
    };
  }

  close() {
    clearTimeout(this.rest);
    this.closed = true;
    if (this.child) killTree(this.child);
    this.turn?.finish();
    this.turn = null;
  }
}

/** The programs that are open, at most one of each kind. */
const open = new Map();

/**
 * Sends one message to a program, which is started only when it is not already in this conversation. `emit` gets
 * { conversation }, { text, block }, { waiting } and at the end exactly one { done } or { error }. Returns a
 * function that stops it.
 */
export function send({ agent: id, ...job }, emit) {
  let stop = null;
  let over = false;
  const report = (e) => {
    if (over) return;
    if (e.done || e.error) over = true;
    emit(e);
  };
  (async () => {
    // A message that was stopped a moment ago has to end first, or its end would be taken for the end of this one.
    await open.get(id)?.turn?.over;
    if (over) return;
    let live = open.get(id);
    if (!live || live.closed || live.key !== AGENTS[id].key(job) || live.conversation !== job.conversation) {
      live?.close();
      const program = AGENTS[id] && find(id);
      if (!program) return report({ error: 'not-installed' });
      live = new Live(id, program, job);
      open.set(id, live);
    }
    stop = live.say(job, report);
  })().catch((e) => report({ error: e.message }));
  return () => {
    over = true;
    stop?.();
  };
}

/** Ends every program. */
export function closeAll() {
  for (const live of open.values()) live.close();
  open.clear();
}
