import { HOME, VIBES, cleanup, commit, git, makeRepo } from './helpers.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';

const { checkGitUrl, copyGame, gameNameFromUrl, installGame, removeGame, updateGames } = await import('../lib/games.mjs');
after(cleanup);

const inVibes = (...parts) => path.join(VIBES, ...parts);
const read = (...parts) => fs.readFileSync(inVibes(...parts), 'utf8');
const leftovers = () => fs.readdirSync(VIBES).filter(name => name.startsWith('.install'));

test('names a game as omarchy-games-vibes-install does', () => {
  const names = {
    'https://github.com/lorismaz/omarchy-claim-game': 'claim',
    'https://github.com/lorismaz/omarchy-claim-game.git': 'claim',
    'https://github.com/lorismaz/omarchy-claim-game/': 'claim',
    'git@github.com:someone/omarchy-tilt-maze-game.git': 'tilt-maze',
    'host:omarchy-snake-game.git': 'snake',
    'https://example.com/My_Cool.Game': 'my-cool-game',
    'https://example.com/Omarchy-Snake-Game': 'omarchy-snake-game',   // the affixes are matched before lowercasing
    'https://example.com/game': 'game',
    'C:/repos/omarchy-snake-game': 'snake',
  };
  for (const [url, name] of Object.entries(names)) assert.equal(gameNameFromUrl(url), name, url);
  for (const url of ['https://example.com/..', 'https://example.com/omarchy--x', 'host:-s/.git', 'https://example.com/é', 'https://example.com/omarchy-con-game']) {
    assert.throws(() => gameNameFromUrl(url), /usable game name/, url);
  }
});

test('refuses URLs that name a git option or a transport helper', () => {
  for (const url of ['', '--upload-pack=calc', 'ext::sh -c calc', 'fd::17', 'ext://x/y', 'HTTPS://x/y', 'C://x/y']) {
    assert.throws(() => checkGitUrl(url), undefined, url);
  }
  for (const url of ['https://x/y', 'git@host:x/y.git', 'ssh://x/y', 'git+ssh://x/y', 'file:///C:/x', '../x', 'C:/x']) checkGitUrl(url);
});

test('installs a game byte for byte, without its symlinks', async () => {
  const html = '<title>Dodge</title>\nline\n';
  const repo = makeRepo('omarchy-dodge-game', { 'index.html': html, 'crlf.js': 'a\r\nb\r\n', 'real.txt': 'notes.txt', '.gitattributes': '* text=auto\n*.js -text\n' },
    { 'link.txt': '../../secret.txt', 'sub/deep.js': '/etc/passwd' });
  assert.equal(await installGame(repo.url), 'dodge');
  assert.equal(read('dodge', 'index.html'), html);
  assert.equal(read('dodge', 'crlf.js'), 'a\r\nb\r\n');
  assert.equal(read('dodge', 'real.txt'), 'notes.txt');
  assert.equal(fs.existsSync(inVibes('dodge', 'link.txt')), false);
  assert.equal(fs.existsSync(inVibes('dodge', 'sub', 'deep.js')), false);
  assert.deepEqual(leftovers(), []);
});

test('needs a real index.html at the root', async () => {
  const cases = [
    makeRepo('omarchy-nested-game', { 'src/index.html': 'x' }),
    makeRepo('omarchy-cased-game', { 'Index.html': 'x' }),
    makeRepo('omarchy-linked-game', { 'page.html': 'x' }, { 'index.html': 'page.html' }),
  ];
  for (const { url } of cases) await assert.rejects(installGame(url), /no index\.html at its root/, url);
  for (const name of ['nested', 'cased', 'linked']) assert.equal(fs.existsSync(inVibes(name)), false);
  assert.deepEqual(leftovers(), []);
});

test('reinstalls from the same repository, and keeps the game when that fails', async () => {
  const repo = makeRepo('omarchy-again-game', { 'index.html': 'one' });
  await installGame(repo.url);
  commit(repo.dir, { 'index.html': 'two' });
  await installGame(repo.url);
  assert.equal(read('again', 'index.html'), 'two');

  git(repo.dir, 'rm', '-q', 'index.html');
  commit(repo.dir, { 'other.txt': 'x' });
  await assert.rejects(installGame(repo.url), /no index\.html/);
  fs.renameSync(repo.dir, `${repo.dir}-gone`);
  await assert.rejects(installGame(repo.url), /Failed to clone/);
  assert.equal(read('again', 'index.html'), 'two');
  assert.deepEqual(leftovers(), []);
});

test('never overwrites a game from another source', async () => {
  const mine = makeRepo('omarchy-mine-game', { 'index.html': 'theirs' });
  fs.mkdirSync(inVibes('mine'), { recursive: true });
  fs.writeFileSync(inVibes('mine', 'index.html'), 'made here');
  await assert.rejects(installGame(mine.url), /already a game of yours/);

  // Neither a repository around the games, nor one of the game's own, is this one.
  git(HOME, 'init', '-q');
  git(HOME, 'remote', 'add', 'origin', mine.url);
  await assert.rejects(installGame(mine.url), /already a game of yours/);
  git(inVibes('mine'), 'init', '-q');
  git(inVibes('mine'), 'remote', 'add', 'origin', 'https://example.invalid/mine');
  await assert.rejects(installGame(mine.url), /already a game of yours/);
  assert.equal(read('mine', 'index.html'), 'made here');
  fs.rmSync(path.join(HOME, '.git'), { recursive: true, force: true });
});

test('two installs of one name at once leave one whole game', async () => {
  const a = makeRepo('a/omarchy-race-game', { 'index.html': 'a' });
  const b = makeRepo('b/omarchy-race-game', { 'index.html': 'b' });
  const results = await Promise.allSettled([installGame(a.url), installGame(b.url)]);
  assert.deepEqual(results.map(r => r.status).sort(), ['fulfilled', 'rejected']);
  assert.match(results.find(r => r.status === 'rejected').reason.message, /already a game of yours/);
});

test('updates clones only, dropping symlinks but not files of the user', async () => {
  const repo = makeRepo('omarchy-up-game', { 'index.html': 'one' }, { 'link.txt': 'target' });
  await installGame(repo.url);
  fs.writeFileSync(inVibes('up', 'link.txt'), 'my own notes');
  commit(repo.dir, { 'index.html': 'two\n' }, { 'late.js': '../x' });
  await updateGames();
  assert.equal(read('up', 'index.html'), 'two\n');
  assert.equal(fs.existsSync(inVibes('up', 'late.js')), false);
  assert.equal(read('up', 'link.txt'), 'my own notes');
});

test('copies a shipped game or one of the user, never over another', () => {
  assert.equal(copyGame('checkmate'), 'checkmate');
  assert.ok(fs.existsSync(inVibes('checkmate', 'scenes', 'candy.webp')));
  fs.appendFileSync(inVibes('checkmate', 'index.html'), '<!-- mine -->');
  copyGame('checkmate', 'checkmate-2');
  assert.match(read('checkmate-2', 'index.html'), /<!-- mine -->$/);
  assert.throws(() => copyGame('checkmate'), /already exists/);
  assert.throws(() => copyGame('nope'), /No game called/);
  assert.throws(() => copyGame('checkmate', '../x'), /Usage/);
});

test('removes a game, but nothing outside ~/Games/vibes', async () => {
  const outside = path.join(HOME, 'working-copy');
  fs.mkdirSync(outside);
  fs.writeFileSync(path.join(outside, 'index.html'), 'keep');
  fs.symlinkSync(outside, inVibes('junction'), 'junction');
  await removeGame('junction');
  assert.equal(fs.existsSync(inVibes('junction')), false);
  assert.equal(fs.readFileSync(path.join(outside, 'index.html'), 'utf8'), 'keep');

  await removeGame('dodge');   // a clone, with git's read-only files
  assert.equal(fs.existsSync(inVibes('dodge')), false);
  await assert.rejects(removeGame('neon-swarm'), /comes with Game Vibes/);
  await assert.rejects(removeGame('../../working-copy'), /not a game name/);
});
