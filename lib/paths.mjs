// Where everything lives. Games stay in ~/Games/vibes, as on Omarchy; what the
// app keeps for itself goes in %LOCALAPPDATA%\game-vibes.

import os from 'node:os';
import path from 'node:path';

// os.homedir() reads USERPROFILE: HOME is unset on Windows, or an MSYS path in Git Bash.
export const HOME = os.homedir();
export const APP_DIR = path.resolve(import.meta.dirname, '..');
export const SHIPPED_DIR = path.join(APP_DIR, 'default', 'games', 'vibes');
export const VIBES_DIR = path.join(HOME, 'Games', 'vibes');

export const STATE_DIR = path.join(process.env.LOCALAPPDATA || path.join(HOME, 'AppData', 'Local'), 'game-vibes');
export const RUNTIME_FILE = path.join(STATE_DIR, 'runtime.json');
export const LOG_FILE = path.join(STATE_DIR, 'server.log');
export const CHROME_PROFILE_DIR = path.join(STATE_DIR, 'chrome');

export const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;
