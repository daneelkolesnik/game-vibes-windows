// Finding, starting and stopping coding agents on Windows.

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { spawn, spawnSync } from 'node:child_process';
import { HOME } from './paths.mjs';

// Where installers put agents, for a PATH that hasn't caught up.
const INSTALL_DIRS = [path.join(HOME, '.local', 'bin'), path.join(process.env.APPDATA || path.join(HOME, 'AppData', 'Roaming'), 'npm')];

// npm installs a command as a .cmd file, which can only be run through cmd.exe, and
// that mangles a prompt. What it wraps, a program or a script for Node, is run instead.
function readShim(file) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return null; }
  const targets = [...text.matchAll(/"%(?:~dp0|dp0%)\\?([^"%]+\.(?:exe|[cm]?js))"/gi)]
    .map(match => path.join(path.dirname(file), match[1]))
    .filter(target => path.basename(target).toLowerCase() !== 'node.exe' && fs.existsSync(target));
  if (!targets.length) return null;
  return /\.exe$/i.test(targets[0]) ? { cmd: targets[0], args: [] } : { cmd: process.execPath, args: [targets[0]] };
}

// The program behind an agent's command and the arguments it starts with, or null.
export function findAgent(bin) {
  for (const dir of [...String(process.env.PATH || '').split(path.delimiter), ...INSTALL_DIRS]) {
    if (!dir) continue;
    const exe = path.join(dir, `${bin}.exe`);
    if (fs.existsSync(exe)) return { cmd: exe, args: [] };
    const shim = readShim(path.join(dir, `${bin}.cmd`));
    if (shim) return shim;
  }
  return null;
}

// The helper that holds agents in job objects, started with the first of them.
let jobs = null;
function startJobs() {
  const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const proc = spawn(powershell, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', path.join(import.meta.dirname, 'job.ps1')],
    { stdio: ['pipe', 'pipe', 'inherit'], windowsHide: true });
  const waiting = [];
  let up = true;
  const down = () => {
    up = false;
    jobs = null;
    for (const resolve of waiting.splice(0)) resolve('');
  };
  proc.once('error', down);
  proc.once('exit', down);
  proc.stdin.on('error', () => {});
  readline.createInterface({ input: proc.stdout }).on('line', line => waiting.shift()?.(line));
  // Answers come in the order of the questions. No answer means no job.
  const answer = () => new Promise(resolve => {
    if (!up) return resolve('');
    const timer = setTimeout(resolve, 10000, '');
    waiting.push(line => { clearTimeout(timer); resolve(line); });
  });
  const ready = answer();
  for (const handle of [proc, proc.stdin, proc.stdout]) handle.unref();   // it never keeps this process alive
  return {
    ready,
    async ask(verb, pid) {
      if (!up) return false;
      const line = answer();
      proc.stdin.write(`${verb} ${pid}\n`);
      const reply = await line;
      if (reply !== `${verb} ${pid} ok`) console.error(`Job helper: ${reply || `no answer to ${verb} ${pid}`}`);
      return reply === `${verb} ${pid} ok`;
    },
  };
}

// Starts an agent in a job of its own. `input` goes to its stdin.
export async function startAgent({ cmd, args, input = null }, { cwd, env }) {
  jobs ??= startJobs();
  await jobs.ready;   // so the agent is in its job before it can start anything
  const proc = spawn(cmd, args, { cwd, env, windowsHide: true, stdio: [input === null ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
  proc.stdin?.on('error', () => {});
  proc.stdin?.end(input);
  proc.inJob = proc.pid && jobs ? jobs.ask('add', proc.pid) : Promise.resolve(false);
  // What it leaves running would hold on to the game's folder, and to its output.
  proc.once('exit', () => stopAgent(proc));
  return proc;
}

// Stops an agent with everything it started.
export async function stopAgent(proc) {
  if (!proc?.pid) return;
  if (await proc.inJob && await jobs?.ask('kill', proc.pid)) return;
  if (proc.exitCode !== null || proc.signalCode !== null) return;
  spawnSync('taskkill', ['/PID', String(proc.pid), '/T', '/F'], { windowsHide: true });
}
