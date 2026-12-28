import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';

// A home of its own, with a space and non-ASCII letters in its path. Import this
// before anything from lib/, which reads these variables as it loads.
export const HOME = fs.mkdtempSync(path.join(os.tmpdir(), 'game vibes тест é '));
const { USERPROFILE, LOCALAPPDATA } = process.env;
process.env.USERPROFILE = HOME;
process.env.LOCALAPPDATA = path.join(HOME, 'AppData', 'Local');
process.env.GIT_CONFIG_GLOBAL = path.join(HOME, 'gitconfig');
// The settings most likely to alter a game on its way in.
fs.writeFileSync(process.env.GIT_CONFIG_GLOBAL, '[core]\n\tautocrlf = true\n[user]\n\tname = Test\n\temail = test@example.invalid\n');

export const VIBES = path.join(HOME, 'Games', 'vibes');
// Chrome takes half a minute to start in a home without the folders Windows makes.
export const useRealHome = () => Object.assign(process.env, { USERPROFILE, LOCALAPPDATA });
export const cleanup = () => fs.rmSync(HOME, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });

export const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();

// A repository to install from. `links` are committed as symlinks, whatever this
// machine's rights to create them.
export function makeRepo(name, files, links = {}) {
  const dir = path.join(HOME, 'repos', name);
  fs.mkdirSync(dir, { recursive: true });
  git(dir, 'init', '-q');
  git(dir, 'config', 'core.autocrlf', 'false');
  commit(dir, files, links);
  return { dir, url: pathToFileURL(dir).href };
}

export function commit(dir, files, links = {}) {
  for (const [file, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), text);
    git(dir, 'add', '--', file);
  }
  for (const [file, target] of Object.entries(links)) {
    const blob = execFileSync('git', ['-C', dir, 'hash-object', '-w', '--stdin'], { input: target, encoding: 'utf8' }).trim();
    git(dir, 'update-index', '--add', '--cacheinfo', `120000,${blob},${file}`);
  }
  git(dir, 'commit', '-q', '-m', 'Change');
}
