import { HOME, VIBES, cleanup } from './helpers.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, before, test } from 'node:test';
import { spawn } from 'node:child_process';

let server, ready, cookie, boot;
const servedGame = path.join(VIBES, 'served');

// http.request, since fetch() tidies up the paths this wants to send as they are.
const get = (origin, target, headers = {}) => new Promise((resolve, reject) => {
  const { hostname, port } = new URL(origin);
  http.get({ hostname, port, path: target, headers, agent: false }, res => {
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

  const env = { ...process.env };
  delete env.HOME;   // as in PowerShell and Explorer
  server = spawn(process.execPath, [path.join(import.meta.dirname, '../default/games/vibes-server.mjs'), '--ready-file', '-', '--no-idle-exit'],
    { env, stdio: ['ignore', 'pipe', 'inherit'] });
  ready = JSON.parse(await new Promise(resolve => server.stdout.once('data', resolve)));
  const { pathname, search } = new URL(ready.bootUrl);
  const page = await get(ready.shellOrigin, pathname + search);
  cookie = page.headers['set-cookie'][0].split(';')[0];
  boot = JSON.parse(page.body.match(/\{"token":.*\}(?=;)/)[0]);
});
after(async () => {
  server.kill();
  await new Promise(resolve => server.once('close', resolve));
  cleanup();
});

test('lists shipped games and those of the user, but no links', () => {
  assert.deepEqual(boot.games.map(g => g.name), ['cards', 'checkmate', 'death-wish', 'neon-swarm', 'served']);
  assert.deepEqual(boot.agents, []);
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

test('refuses to vibe for now, leaving the game alone', async () => {
  const res = await api('POST', '/api/vibe', { game: 'checkmate', prompt: 'x', agent: 'claude' });
  assert.equal(res.status, 400);
  assert.equal(fs.existsSync(path.join(VIBES, 'checkmate')), false);
});
