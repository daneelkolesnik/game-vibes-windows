// The Game Vibes window: Chrome --app, driven over a DevTools pipe. This stands in
// for the hyprctl calls on Omarchy. The pipe is private to this process, where a
// --remote-debugging-port would be open to every program and page on the machine.

import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { CHROME_PROFILE_DIR } from './paths.mjs';

export function findChrome() {
  if (process.env.GAME_VIBES_CHROME) return process.env.GAME_VIBES_CHROME;
  return [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA]
    .filter(Boolean)
    .map(dir => path.join(dir, 'Google', 'Chrome', 'Application', 'chrome.exe'))
    .find(file => fs.existsSync(file)) || '';
}

// Chrome gets a profile of its own. In the user's, a running Chrome would take the
// URL over and leave nothing to control, and games would share its browsing data.
export function openWindow(chrome, url) {
  const origin = new URL(url).origin;
  const proc = spawn(chrome, [
    `--app=${url}`,
    `--user-data-dir=${CHROME_PROFILE_DIR}`,
    '--start-fullscreen',             // like a console, as Omarchy's window rule does
    '--remote-debugging-pipe',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-mode',
  ], { stdio: ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'] });
  const [, , , input, output] = proc.stdio;
  const exited = new Promise(resolve => {
    proc.once('exit', resolve);
    proc.once('error', resolve);
  });

  const pending = new Map();
  let nextId = 0;
  let closed = false;
  const disconnected = () => {
    closed = true;
    for (const { reject } of pending.values()) reject(new Error('Chrome is not connected'));
    pending.clear();
  };
  proc.on('error', err => {
    console.error(`Failed to start Chrome: ${err.message}`);
    disconnected();
  });
  input.on('error', disconnected);
  output.on('error', disconnected);
  output.on('close', disconnected);

  let chunks = [];
  output.on('data', chunk => {
    let end;
    while ((end = chunk.indexOf(0)) !== -1) {
      const message = JSON.parse(Buffer.concat([...chunks, chunk.subarray(0, end)]).toString('utf8'));
      chunks = [];
      chunk = chunk.subarray(end + 1);
      const call = pending.get(message.id);
      if (!call) continue;
      pending.delete(message.id);
      if (message.error) call.reject(new Error(message.error.message));
      else call.resolve(message.result);
    }
    if (chunk.length) chunks.push(chunk);
  });

  const send = (method, params = {}) => new Promise((resolve, reject) => {
    if (closed) return reject(new Error('Chrome is not connected'));
    const id = ++nextId;
    pending.set(id, { resolve, reject });
    input.write(`${JSON.stringify({ id, method, params })}\0`);
  });

  const studio = async () => {
    const { targetInfos } = await send('Target.getTargets');
    const target = targetInfos.find(t => t.type === 'page' && t.url.startsWith(`${origin}/`));
    if (!target) throw new Error('The Game Vibes window is gone');
    const { windowId, bounds } = await send('Browser.getWindowForTarget', { targetId: target.targetId });
    return { windowId, state: bounds.windowState };
  };
  const setState = (windowId, windowState) => send('Browser.setWindowBounds', { windowId, bounds: { windowState } });

  let stateBefore = 'normal';
  return {
    async toggleFullscreen() {
      const { windowId, state } = await studio();
      if (state !== 'fullscreen') {
        stateBefore = state;
        return setState(windowId, 'fullscreen');
      }
      await setState(windowId, 'normal');
      if (stateBefore === 'maximized') await setState(windowId, 'maximized');
    },
    // Windows ignores a program in the background that asks for the front, but it does
    // activate a window that is restored from the taskbar.
    async focus() {
      const { windowId, state } = await studio();
      if (state === 'fullscreen' || state === 'maximized') await setState(windowId, 'normal');
      if (state !== 'minimized') await setState(windowId, 'minimized');
      await setState(windowId, 'normal');
      if (state === 'fullscreen' || state === 'maximized') await setState(windowId, state);
    },
    // Done once Chrome is gone, and its profile free for the next window.
    async close() {
      send('Browser.close').catch(() => {});
      await exited;
    },
  };
}
