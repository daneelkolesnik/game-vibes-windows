// Opening Game Vibes: the Node version of bin/omarchy-games-vibes-launch.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { GameError } from './games.mjs';
import { lock } from './lock.mjs';
import { PALETTE } from './palette.mjs';
import { APP_DIR, LOG_FILE, RUNTIME_FILE, SHIPPED_DIR, SLUG_RE, STATE_DIR, VIBES_DIR } from './paths.mjs';
import { findChrome } from './window.mjs';

// Set for an agent working inside Studio, which must never open a second window.
const INSIDE_STUDIO = process.env.OMARCHY_GAME_VIBES_STUDIO === '1';

// Game name -> its folder. One made here replaces the shipped game of its name.
function findGames() {
  const games = new Map();
  for (const base of [SHIPPED_DIR, VIBES_DIR]) {
    for (const name of fs.readdirSync(base)) {
      if (SLUG_RE.test(name) && fs.existsSync(path.join(base, name, 'index.html'))) games.set(name, path.join(base, name));
    }
  }
  return games;
}

// The static file:// list, for looking at a game without the server.
function writeListPage(games, game) {
  const list = [...games].sort(([a], [b]) => (a < b ? -1 : 1)).map(([name, dir]) => {
    const html = fs.readFileSync(path.join(dir, 'index.html'), 'utf8');
    return {
      name,
      title: html.match(/<title>(.*)<\/title>/)?.[1] || name,
      blurb: html.match(/<meta name="description" content="([^"]*)"/)?.[1] || '',
      icon: fs.existsSync(path.join(dir, 'icon.svg')),
      url: pathToFileURL(dir).href,
    };
  });
  const json = JSON.stringify(list).replace(/</g, '\\u003c');
  const template = fs.readFileSync(path.join(APP_DIR, 'default', 'games', 'vibes.html'), 'utf8');
  const page = path.join(VIBES_DIR, 'index.html');
  fs.writeFileSync(page, template.replace('/*GAMES*/[]', () => json));
  return `${pathToFileURL(page).href}#palette=${encodeURIComponent(JSON.stringify(PALETTE))}${game ? `&open=${game}` : ''}`;
}

function isRunning(pid) {
  try { return process.kill(pid, 0); } catch { return false; }
}

// Hands the game to a Studio that is already open, instead of opening another.
async function handOff(request) {
  try {
    const { pid, shellPort, ipcToken } = JSON.parse(fs.readFileSync(RUNTIME_FILE, 'utf8'));
    if (!isRunning(pid)) return false;
    const res = await fetch(`http://127.0.0.1:${shellPort}/ipc/open`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Vibes-IPC': ipcToken },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(15000),   // a window that is still loading answers late
    });
    // 409: its window was closed and it is on its way out. Two Studios can't share the
    // Chrome profile, so the next one waits for it.
    for (let i = 0; res.status === 409 && isRunning(pid) && i < 100; i++) await sleep(100);
    return res.ok;
  } catch {
    return false;
  }
}

// Starts the server on its own, so it outlives this command and its terminal. The
// server opens the window, since it is the one that controls it.
async function startServer(args) {
  const chrome = findChrome();
  if (!chrome || !fs.existsSync(chrome)) {
    throw new GameError('Game Vibes needs Google Chrome: get it from https://www.google.com/chrome/, or set GAME_VIBES_CHROME to its chrome.exe');
  }
  fs.mkdirSync(STATE_DIR, { recursive: true });
  const log = fs.openSync(LOG_FILE, 'w');
  const server = spawn(process.execPath, [
    path.join(APP_DIR, 'default', 'games', 'vibes-server.mjs'), '--ready-file', '-', '--chrome', chrome, ...args,
  ], { cwd: APP_DIR, detached: true, windowsHide: true, stdio: ['ignore', 'pipe', log] });
  fs.closeSync(log);

  const ready = await new Promise(resolve => {
    const timer = setTimeout(() => resolve(false), 15000);
    const settle = ok => { clearTimeout(timer); resolve(ok); };
    server.stdout.once('data', () => settle(true));
    server.once('error', () => settle(false));
    server.once('exit', () => settle(false));
  });
  server.stdout.destroy();
  server.unref();
  if (!ready) throw new GameError(`Failed to start the Game Vibes server. See ${LOG_FILE}`);
}

export async function launch({ game = '', url = false, newGame = false, agent = '', model = '' } = {}) {
  fs.mkdirSync(VIBES_DIR, { recursive: true });
  // Every game loads three.js from ../three.min.js, so the games made here get the
  // copy the shipped ones sit beside.
  fs.copyFileSync(path.join(SHIPPED_DIR, 'three.min.js'), path.join(VIBES_DIR, 'three.min.js'));

  const games = findGames();
  if (game && !games.has(game)) throw new GameError(`No game called ${game} in Game Vibes`);

  if (url) {
    console.log(writeListPage(games, game));
    return;
  }
  // One launch at a time, so two at once end up in one window.
  const unlock = await lock('launch');
  try {
    if (await handOff({ game, newGame, agent, model, keepMode: INSIDE_STUDIO }) || INSIDE_STUDIO) return;
    const args = [];
    if (game) args.push('--open', game);
    if (newGame) args.push('--new');
    if (agent) args.push('--agent', agent);
    if (model) args.push('--model', model);
    await startServer(args);
  } finally {
    await unlock();
  }
}
