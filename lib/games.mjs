// Installing, copying, removing and updating games: the Node version of
// bin/omarchy-games-vibes-{install,copy,remove,update}, with the same rules.

import fs from 'node:fs';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { lock } from './lock.mjs';
import { SHIPPED_DIR, SLUG_RE, VIBES_DIR } from './paths.mjs';

// A problem to tell the user about, as opposed to a bug.
export class GameError extends Error {}

// Names Windows keeps for devices, which can't be used as folders.
const DEVICE_NAME_RE = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/;

// The transports git connects itself. Any other scheme, and any `helper::address`,
// makes git run a remote helper, and `ext::` runs a command (omarchy-git-url-check).
const TRANSPORTS = new Set(['ssh', 'git', 'git+ssh', 'ssh+git', 'http', 'https', 'ftp', 'ftps', 'file']);

export function checkGitUrl(url) {
  if (!url) throw new GameError('A git URL is required.');
  if (url.startsWith('-') || /^[A-Za-z0-9][A-Za-z0-9+.-]*::/.test(url)) {
    throw new GameError(`'${url}' names a git option or transport helper, not a repository.`);
  }
  const scheme = url.match(/^([A-Za-z0-9][A-Za-z0-9+.-]*):\/\//)?.[1];
  if (scheme && !TRANSPORTS.has(scheme)) {
    throw new GameError(`'${url}' names the '${scheme}' transport, which Game Vibes does not clone from.`);
  }
}

// The repository's own name, without the scp-style host, an omarchy- prefix or a
// -game suffix. Must match omarchy-games-vibes-install, so a game has one name everywhere.
export function gameNameFromUrl(url) {
  let repo = url;
  const colon = repo.indexOf(':');
  if (!repo.includes('://') && colon !== -1 && !repo.slice(0, colon).includes('/')) repo = repo.slice(colon + 1);
  let base = repo.replace(/\/+$/, '').split('/').at(-1);
  if (base !== '.git') base = base.replace(/\.git$/, '');
  const name = base
    .replace(/^omarchy-/, '')
    .replace(/-game$/, '')
    .replace(/[A-Z]/g, c => c.toLowerCase())
    .replace(/[_.]/g, '-');
  if (!SLUG_RE.test(name) || DEVICE_NAME_RE.test(name)) {
    throw new GameError(`'${url}' does not give a usable game name.`);
  }
  return name;
}

function lstat(file) {
  try { return fs.lstatSync(file); } catch { return null; }
}

// An antivirus or the search indexer can hold a new file for a moment, and
// Windows then refuses to move or delete the folder around it.
async function retryWhileBusy(action) {
  for (let attempt = 1; ; attempt++) {
    try { return action(); } catch (err) {
      if (!['EPERM', 'EACCES', 'EBUSY', 'ENOTEMPTY'].includes(err.code)) throw err;
      if (attempt === 10) {
        throw new GameError(`${err.path || 'A game folder'} is in use. Close whatever has it open and try again. (${err.code})`);
      }
      await sleep(attempt * 50);
    }
  }
}

const move = (from, to) => retryWhileBusy(() => fs.renameSync(from, to));
const removeTree = dir => retryWhileBusy(() => fs.rmSync(dir, { recursive: true, force: true }));

function gitMissing(err) {
  return err.code === 'ENOENT' ? new GameError('Git is not installed: get it from https://git-scm.com/download/win') : err;
}

// Output of a local git command, or null when it fails.
function gitRead(args) {
  const { status, stdout, error } = spawnSync('git', args, { maxBuffer: 64 * 1024 * 1024, windowsHide: true });
  if (error) throw gitMissing(error);
  return status === 0 ? stdout : null;
}

// A git command that talks to a remote, with its output shown. Antivirus and
// company proxies re-sign HTTPS with a root that Windows trusts and git's own CA
// bundle doesn't know, so a refused certificate is checked once more against
// the Windows certificate store. Verification is never turned off.
async function gitRemote(args) {
  const run = options => new Promise((resolve, reject) => {
    const proc = spawn('git', [...options, ...args], { stdio: ['inherit', 'inherit', 'pipe'] });
    let stderr = '';
    proc.stderr.on('data', chunk => {
      stderr += chunk;
      process.stderr.write(chunk);
    });
    proc.on('error', err => reject(gitMissing(err)));
    proc.on('close', code => resolve({ ok: code === 0, stderr }));
  });
  const first = await run([]);
  if (first.ok || !/SSL certificate|certificate verif/i.test(first.stderr)) return first.ok;
  console.error('Checking the certificate against the Windows certificate store instead…');
  return (await run(['-c', 'http.sslBackend=schannel'])).ok;
}

const isClone = dir => Boolean(lstat(path.join(dir, '.git'))?.isDirectory());

// Read from the game's own config file, so a repository around ~/Games is never
// taken for the game's.
function originOf(dir) {
  if (!isClone(dir)) return null;
  const out = gitRead(['config', '--file', path.join(dir, '.git', 'config'), '--get', 'remote.origin.url']);
  return out === null ? null : out.toString('utf8').replace(/\r?\n$/, '');
}

// A repository holds whatever its author pushed, so its symlinks, which point
// wherever they chose, are left out. Git for Windows usually writes a symlink as a
// text file holding the target, so those are found by their mode in the index.
function dropSymlinks(dir) {
  const walk = folder => {
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      if (entry.isSymbolicLink()) fs.unlinkSync(file);
      else if (entry.isDirectory() && file !== path.join(dir, '.git')) walk(file);
    }
  };
  walk(dir);

  const index = gitRead(['-C', dir, 'ls-files', '--stage', '-z']);
  if (index === null) throw new GameError(`Could not list the files of ${dir}`);
  for (const line of index.toString('utf8').split('\0')) {
    const [, blob, name] = line.match(/^120000 ([0-9a-f]+) \d\t([^]+)$/) || [];
    if (!name) continue;
    const file = path.join(dir, name);
    if (!lstat(file)?.isFile()) continue;
    // A file put here since, in the place of a dropped symlink, is the user's.
    if (gitRead(['-C', dir, 'cat-file', 'blob', blob])?.equals(fs.readFileSync(file))) fs.unlinkSync(file);
  }
}

// Spelled exactly so: Windows would also open Index.html, and Omarchy wouldn't.
function hasIndexPage(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).some(entry => entry.name === 'index.html' && entry.isFile());
}

// Installing again replaces the copy that came from the same repository. A game
// made here, or one from somewhere else, is never written over.
function refuseAnotherGame(name, url) {
  const dir = path.join(VIBES_DIR, name);
  if (lstat(dir) && originOf(dir) !== url) {
    throw new GameError(`~/Games/vibes/${name} is already a game of yours. Rename or remove it first.`);
  }
}

export async function installGame(url) {
  checkGitUrl(url);
  const name = gameNameFromUrl(url);
  const dest = path.join(VIBES_DIR, name);

  fs.mkdirSync(VIBES_DIR, { recursive: true });
  // One install at a time, so two can't take the same name from each other.
  const unlock = await lock('install', () => console.log('Waiting for another install to finish…'));
  let fresh = '';
  try {
    refuseAnotherGame(name, url);

    // The clone is made and checked beside the games before it takes its place,
    // so a failed reinstall leaves the game that was there.
    fresh = fs.mkdtempSync(path.join(VIBES_DIR, '.install.'));
    const clone = path.join(fresh, 'game');
    // Kept in the clone's config, so updates follow them too: files stay byte for
    // byte what the author pushed, and symlinks are never created.
    const options = ['core.autocrlf=false', 'core.eol=lf', 'core.symlinks=false', 'core.longpaths=true'];
    if (!await gitRemote(['clone', ...options.flatMap(o => ['-c', o]), '--depth', '1', '--', url, clone])) {
      throw new GameError('Failed to clone game repo.');
    }
    dropSymlinks(clone);
    if (!hasIndexPage(clone)) {
      throw new GameError(`'${url}' has no index.html at its root, so it isn't a Game Vibes game.`);
    }

    // Asked again, for a game made or copied there while this one downloaded.
    refuseAnotherGame(name, url);
    const old = path.join(fresh, 'old');
    const replacing = Boolean(lstat(dest));
    if (replacing) await move(dest, old);
    try {
      await move(clone, dest);
    } catch (err) {
      if (replacing) await move(old, dest);
      throw err;
    }
  } finally {
    if (fresh) await removeTree(fresh).catch(err => console.error(`Could not clean up ${fresh}: ${err.message}`));
    await unlock();
  }
  return name;
}

// A shipped game copied under its own name takes its place in Game Vibes; under
// a new name it sits beside it.
export function copyGame(game, name = game) {
  if (!SLUG_RE.test(game || '') || !SLUG_RE.test(name) || DEVICE_NAME_RE.test(name)) {
    throw new GameError('Usage: game-vibes copy <game> [new-name], with names of lowercase letters, digits and dashes');
  }
  const source = [VIBES_DIR, SHIPPED_DIR].map(dir => path.join(dir, game))
    .find(dir => fs.existsSync(path.join(dir, 'index.html')));
  if (!source) throw new GameError(`No game called ${game} in Game Vibes`);

  const dest = path.join(VIBES_DIR, name);
  if (lstat(dest)) {
    throw new GameError(`~/Games/vibes/${name} already exists: give the copy another name, like game-vibes copy ${game} ${name}-2`);
  }
  fs.mkdirSync(VIBES_DIR, { recursive: true });
  fs.cpSync(fs.realpathSync(source), dest, { recursive: true, filter: file => !lstat(file)?.isSymbolicLink() });
  for (const entry of fs.readdirSync(dest, { recursive: true })) fs.chmodSync(path.join(dest, entry), 0o666);
  return name;
}

export function listOwnGames() {
  let names = [];
  try { names = fs.readdirSync(VIBES_DIR); } catch {}
  return names.filter(name => SLUG_RE.test(name) && fs.existsSync(path.join(VIBES_DIR, name, 'index.html')));
}

export async function removeGame(name) {
  // The name must not climb out of ~/Games/vibes on its way into the delete below.
  if (!SLUG_RE.test(name || '')) throw new GameError(`'${name}' is not a game name.`);
  const dir = path.join(VIBES_DIR, name);
  if (!fs.existsSync(dir)) {
    throw new GameError(fs.existsSync(path.join(SHIPPED_DIR, name))
      ? `${name} comes with Game Vibes and cannot be removed.`
      : `No game called ${name} in ~/Games/vibes.`);
  }
  await removeTree(dir);
}

// Only the games that came from a clone. A symlinked game is someone's working
// copy, and a game made here has no repository to pull from.
export async function updateGames() {
  let ok = true;
  let entries = [];
  try { entries = fs.readdirSync(VIBES_DIR, { withFileTypes: true }); } catch {}
  for (const entry of entries) {
    const dir = path.join(VIBES_DIR, entry.name);
    if (entry.name.startsWith('.') || !entry.isDirectory() || !isClone(dir)) continue;
    console.log(`Updating: ${entry.name}`);
    if (!await gitRemote(['-C', dir, 'pull'])) ok = false;
    // Even a pull that fails can bring in the repository's symlinks.
    try { dropSymlinks(dir); } catch (err) {
      console.error(err.message);
      ok = false;
    }
  }
  return ok;
}
