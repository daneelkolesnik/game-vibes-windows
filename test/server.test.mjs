import { HOME, VIBES, cleanup } from './helpers.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { spawn } from 'node:child_process';

let server, ready, cookie, boot;
const servedGame = path.join(VIBES, 'served');

// http.request, since fetch() tidies up the paths this wants to send as they are. The
// connection is kept open, as Chrome does: on a PC with Avast, about one reply in 30 on a
// connection that closes right away never arrived, whatever the server.
const agent = new http.Agent({ keepAlive: true });
const get = (origin, target, headers = {}) => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(origin);
  http.get({ hostname, port, path: target, headers, agent }, res => {
    let body = '';
    res.setEncoding('utf8').on('data', chunk => { body += chunk; }).on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
  }).on('error', reject);
});
const api = (method, route, body) => fetch(ready.shellOrigin + route, {
  method,
  headers: { Cookie: cookie, 'X-Vibes-Token': boot.token, Origin: ready.shellOrigin, 'Content-Type': 'application/json' },
  body: body && JSON.stringify(body),
}).then(async res => ({ status: res.status, body: await res.json() }));

before(async () => {
  fs.mkdirSync(servedGame, { recursive: true });
  fs.writeFileSync(path.join(servedGame, 'index.html'), '<head><title>Served</title></head>');
  fs.writeFileSync(path.join(servedGame, 'data.json'), '{}');
  fs.writeFileSync(path.join(VIBES, 'outside.json'), '"secret"');
  const outside = path.join(HOME, 'outside');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'index.html'), 'secret');
  fs.symlinkSync(outside, path.join(servedGame, 'junction'), 'junction');
  fs.symlinkSync(outside, path.join(VIBES, 'linked'), 'junction');

  // A stand-in for Claude Code, installed the way npm installs it.
  const bin = path.join(HOME, 'npm bin');
  fs.mkdirSync(path.join(bin, 'node_modules', 'claude'), { recursive: true });
  fs.writeFileSync(path.join(bin, 'claude'), '#!/bin/sh\n');
  fs.writeFileSync(path.join(bin, 'claude.cmd'), '@ECHO off\r\nSETLOCAL\r\nIF EXIST "%dp0%\\node.exe" (\r\n  SET "_prog=%dp0%\\node.exe"\r\n)\r\n"%_prog%"  "%dp0%\\node_modules\\claude\\cli.js" %*\r\n');
  fs.copyFileSync(path.join(import.meta.dirname, 'fake-claude.js'), path.join(bin, 'node_modules', 'claude', 'cli.js'));

  const env = { ...process.env, APPDATA: path.join(HOME, 'AppData', 'Roaming') };
  delete env.HOME;   // as in PowerShell and Explorer
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') delete env[key];
  env.Path = `${bin};${process.env.SystemRoot}\\System32`;
  server = spawn(process.execPath, [path.join(import.meta.dirname, '../default/games/vibes-server.mjs'), '--ready-file', '-', '--no-idle-exit'],
    { env, stdio: ['ignore', 'pipe', 'inherit'] });
  ready = JSON.parse(await new Promise(resolve => server.stdout.once('data', resolve)));
  const { pathname, search } = new URL(ready.bootUrl);
  const page = await get(ready.shellOrigin, pathname + search);
  cookie = page.headers['set-cookie'][0].split(';')[0];
  boot = JSON.parse(page.body.match(/\{"token":.*\}(?=;)/)[0]);
});
after(async () => {
  agent.destroy();
  server.kill();
  await new Promise(resolve => server.once('close', resolve));
  cleanup();
});

test('lists shipped games and those of the user, but no links', () => {
  assert.deepEqual(boot.games.map(g => g.name), ['cards', 'checkmate', 'death-wish', 'neon-swarm', 'served']);
});

test('serves games and three.js, and nothing outside a game', async () => {
  for (const file of ['/three.min.js', '/served/index.html', '/served/data.json', '/checkmate/scenes/candy.webp']) {
    assert.equal((await get(ready.gamesOrigin, file)).status, 200, file);
  }
  for (const file of ['/served/../outside.json', '/served/%2e%2e/outside.json', '/served/..%5Coutside.json', '/served/..%2Foutside.json',
    '/served/x%5C..%5C..%5Coutside.json', '/served/junction/index.html', '/linked/index.html', '/served/data.json::$DATA', '/served/C:%5CWindows%5Cwin.ini']) {
    const res = await get(ready.gamesOrigin, file);
    assert.ok([403, 404].includes(res.status), `${file}: ${res.status}`);
    assert.doesNotMatch(res.body, /secret/);
  }
});

test('duplicates and deletes games', async () => {
  assert.equal((await api('POST', '/api/game/duplicate', { game: 'cards', name: 'cards-2' })).status, 200);
  assert.match(fs.readFileSync(path.join(VIBES, 'cards-2', 'index.html'), 'utf8'), /NAME = 'cards-2'/);
  assert.equal((await api('POST', '/api/game/delete', { game: 'cards-2' })).status, 200);
  assert.equal(fs.existsSync(path.join(VIBES, 'cards-2')), false);
});

// The next Studio event that `wanted` accepts, after `action`.
async function eventAfter(action, wanted) {
  const stream = new AbortController();
  const res = await fetch(`${ready.shellOrigin}/api/events`, { headers: { Cookie: cookie, 'X-Vibes-Token': boot.token }, signal: stream.signal });
  const seen = [];
  const found = (async () => {
    let text = '';
    for await (const chunk of res.body.pipeThrough(new TextDecoderStream())) {
      text += chunk;
      const blocks = text.split('\n\n');
      text = blocks.pop();
      for (const block of blocks.filter(b => b.startsWith('data: '))) {
        const event = JSON.parse(block.slice(6));
        seen.push(event);
        if (wanted(event, seen)) return { event, seen };
      }
    }
  })();
  await action();
  try { return await found; } finally { stream.abort(); }
}
const isRunning = pid => { try { return process.kill(pid, 0); } catch { return false; } };

test('finds an agent behind its npm shim, and no local models', async () => {
  assert.deepEqual(boot.agents, [{ id: 'claude', label: 'Claude Code' }]);
  assert.equal(boot.agent, 'claude');
  assert.equal((await api('GET', '/api/models?agent=local')).body.models.length, 0);
});

test('hands the agent its prompt as it is, on a copy of a shipped game, and undoes', async () => {
  const prompt = 'edit "quotes" %PATH% & ^caret\nsecond line é 日本 ' + 'long '.repeat(8000) + 'end';
  const { seen } = await eventAfter(async () => {
    assert.equal((await api('POST', '/api/vibe', { game: 'cards', prompt, agent: 'claude', model: 'haiku' })).status, 200);
  }, e => e.type === 'agent:done' || e.type === 'agent:error');
  const said = JSON.parse(seen.filter(e => e.type === 'agent:delta').map(e => e.text).join(''));
  assert.ok(said.prompt.endsWith(`Requested change: ${prompt}`));
  assert.equal(said.cwd, path.join(VIBES, 'cards'));
  assert.deepEqual(said.args.slice(-2), ['--model', 'haiku']);
  assert.equal(said.studio, '1');
  assert.match(said.path, /^[^;]*game-vibes-windows\\bin;/);
  assert.equal(seen.at(-1).canUndo, true);
  assert.equal(fs.readFileSync(path.join(VIBES, 'cards', 'index.html'), 'utf8'), 'changed');
  assert.equal((await api('POST', '/api/vibe/undo', { game: 'cards' })).status, 200);
  assert.match(fs.readFileSync(path.join(VIBES, 'cards', 'index.html'), 'utf8'), /<title>/);
});

test('resumes the session on the next turn', async () => {
  const { seen } = await eventAfter(() => api('POST', '/api/vibe', { game: 'cards', prompt: 'again', agent: 'claude' }), e => e.type === 'agent:done');
  const said = JSON.parse(seen.filter(e => e.type === 'agent:delta').map(e => e.text).join(''));
  assert.deepEqual(said.args.slice(-2), ['--resume', 'session-1']);
  assert.equal(said.prompt, 'again');
});

test('opens a new game once the agent has made it', async () => {
  const { seen } = await eventAfter(() => api('POST', '/api/vibe', { newGame: true, prompt: 'make-new', agent: 'claude' }), e => e.type === 'agent:done');
  assert.equal(seen.at(-1).game, 'fresh');
  assert.equal(seen.at(-1).from, '__new__');
});

test('stops an agent with everything it started', async () => {
  let pids;
  const { event } = await eventAfter(async () => {
    await api('POST', '/api/vibe', { game: 'served', prompt: 'hang', agent: 'claude' });
    const file = path.join(servedGame, 'pids.json');
    while (!fs.existsSync(file)) await new Promise(resolve => setTimeout(resolve, 50));
    await new Promise(resolve => setTimeout(resolve, 200));
    pids = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(pids.every(isRunning));
    await api('POST', '/api/vibe/stop', { game: 'served' });
  }, e => e.type === 'agent:done');
  assert.equal(event.stopped, true);
  assert.deepEqual(pids.filter(isRunning), []);
  assert.equal((await api('POST', '/api/game/delete', { game: 'served' })).status, 200);
});
