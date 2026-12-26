#!/usr/bin/env node
/**
 * The editing tools of the open Swoop window, for coding agents and scripts.
 * The tools themselves live in the editor (src/ai/tools.ts); this only passes calls on.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const HELP = `Usage: npm run agent -- <command>

  guide                       how to edit well; read this first
  tools                       every tool with its fields
  <tool> [json]               call a tool, for example:
      project
      watch
      look '{"start":3,"end":5,"count":6}'
      look '{"times":[4.2],"view":"result","grid":true}'
      edit '{"plan":true,"operations":[{"op":"cut","start":5,"end":9}]}'
      undo
  <tool> --file <args.json>   the same with the json in a file (easiest in PowerShell)

Pictures are saved and their paths printed; open them to see the video.
A recording has to be open in Swoop.`;

const [command, ...rest] = process.argv.slice(2);

function fail(message) {
  console.error(message);
  process.exit(1);
}

if (!command || command === '--help' || command === 'help') {
  console.log(HELP);
  process.exit(0);
}
if (command === 'guide') {
  console.log(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'electron', 'ai', 'director.md'), 'utf8'));
  process.exit(0);
}

const sessionFile = process.env.SWOOP_SESSION ?? path.join(process.env.APPDATA ?? '', 'swoop', 'active_session.json');
let session;
try {
  session = JSON.parse(fs.readFileSync(sessionFile, 'utf8'));
} catch {
  fail('No recording is open. Open one in Swoop first.');
}
if (!session.tools) fail('Restart Swoop: the open window is from an older version.');

async function request(method, params) {
  let res;
  try {
    res = await fetch(session.tools.url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${session.tools.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
    });
  } catch {
    fail('Swoop is not running. Open the recording in Swoop first.');
  }
  if (!res.ok) fail('Swoop was restarted. Open the recording again.');
  const { result, error } = await res.json();
  if (error) fail(error.message);
  return result;
}

if (command === 'tools') {
  const { tools } = await request('tools/list', {});
  for (const t of tools) console.log(`${t.name}\n${t.description}\n${JSON.stringify(t.inputSchema.properties)}\n`);
} else {
  const text = rest[0] === '--file' ? fs.readFileSync(rest[1], 'utf8') : rest.join(' ') || '{}';
  let args;
  try {
    args = JSON.parse(text);
  } catch (e) {
    fail(`The fields are not valid JSON (${e.message}). Quotes get lost in some shells; use --file.`);
  }
  const { content, isError } = await request('tools/call', { name: command, arguments: args });
  const dir = path.join(session.sessionDir, 'agent_frames');
  let n = 0;
  for (const part of content) {
    if (part.type === 'text') console.log(part.text);
    else {
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${Date.now()}-${command}-${++n}.jpg`);
      fs.writeFileSync(file, Buffer.from(part.data, 'base64'));
      console.log(`Picture: ${file}`);
    }
  }
  if (isError) process.exitCode = 1;
}
