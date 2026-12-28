// Screenshots a page and reports its console errors: the Node version of
// `omarchy agent look page`, for an agent to see and test what it built.
//
// The page plays in real time in a throwaway headless Chrome, so nothing shows on the
// desktop.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { setTimeout as sleep } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { connect, STDIO } from './devtools.mjs';
import { GameError } from './games.mjs';
import { THEMES } from './palette.mjs';
import { HOME } from './paths.mjs';
import { findChrome } from './window.mjs';

// key, code, keyCode
const KEYS = {
  Space: [' ', 'Space', 32], Enter: ['Enter', 'Enter', 13], Escape: ['Escape', 'Escape', 27],
  Tab: ['Tab', 'Tab', 9], Backspace: ['Backspace', 'Backspace', 8], Delete: ['Delete', 'Delete', 46],
  ArrowLeft: ['ArrowLeft', 'ArrowLeft', 37], ArrowUp: ['ArrowUp', 'ArrowUp', 38],
  ArrowRight: ['ArrowRight', 'ArrowRight', 39], ArrowDown: ['ArrowDown', 'ArrowDown', 40],
  Shift: ['Shift', 'ShiftLeft', 16], Control: ['Control', 'ControlLeft', 17], Alt: ['Alt', 'AltLeft', 18],
};

function keyEvent(token) {
  const name = token.replace(/^Key([A-Z])$/, (_, letter) => letter.toLowerCase()).replace(/^Digit([0-9])$/, '$1');
  if (KEYS[name]) {
    const [key, code, windowsVirtualKeyCode] = KEYS[name];
    return { key, code, windowsVirtualKeyCode, text: { Space: ' ', Enter: '\r' }[name] };
  }
  const upper = name.toUpperCase();
  const code = /^[A-Z]$/.test(upper) ? `Key${upper}` : /^[0-9]$/.test(name) ? `Digit${name}` : name;
  return { key: name, code, windowsVirtualKeyCode: upper.charCodeAt(0), text: name.length === 1 ? name : undefined };
}

// A file may carry a fragment, like game.html#seed=1. PowerShell passes ~ on as it is.
function pageUrl(target, theme) {
  const [file, ...rest] = target.replace(/^~(?=[\\/])/, () => HOME).split('#');
  let url = fs.existsSync(file) ? pathToFileURL(path.resolve(file)).href : file;
  let fragment = rest.join('#');
  if (theme) {
    if (!Object.hasOwn(THEMES, theme)) throw new GameError(`No theme ${theme}. There are: ${Object.keys(THEMES).join(', ')}`);
    // In place of a palette the address already has, which the page would read first.
    fragment = [...fragment.split('&').filter(part => part && !part.startsWith('palette=')),
      `palette=${encodeURIComponent(JSON.stringify(THEMES[theme]))}`].join('&');
  }
  if (!/^[a-z][a-z0-9+.-]*:/i.test(url)) throw new GameError(`No file ${file}`);
  return fragment ? `${url}#${fragment}` : url;
}

export async function look(target, { keys = '', after = '3000', theme = '', size = '1280x720', out = '' } = {}) {
  if (!target) throw new GameError('Usage: game-vibes look <file.html|url> [--keys "Space ArrowLeft"] [--after ms] [--theme name] [--size WxH] [--out file.png]');
  if (!/^\d+$/.test(after) || Number(after) > 60000) throw new GameError('--after takes milliseconds up to 60000, like 3000');
  const [, width, height] = (size.match(/^(\d+)x(\d+)$/) || []).map(Number);
  if (!width || !height) throw new GameError('--size takes a width and height, like 1280x720');
  const url = pageUrl(target, theme);
  const chrome = findChrome();
  if (!chrome) throw new GameError('Google Chrome is not installed');

  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'game-vibes-look-'));
  out = out ? path.resolve(out) : `${profile}.png`;
  // An image left from an earlier look must never pass for this one.
  fs.rmSync(out, { force: true });

  const errors = [];
  const report = text => errors.push(String(text).replace(/\s+/g, ' ').slice(0, 300));
  const proc = spawn(chrome, ['--headless=new', '--remote-debugging-pipe', `--user-data-dir=${profile}`, '--no-first-run',
    '--no-default-browser-check', '--hide-scrollbars', '--mute-audio', `--window-size=${width},${height}`, 'about:blank'], { stdio: STDIO });
  const exited = new Promise(resolve => {
    proc.once('exit', resolve);
    proc.once('error', resolve);
  });
  let awake;
  try {
    const { send, on } = connect(proc);
    const started = await Promise.race([send('Target.getTargets'), sleep(20000, null, { ref: false })]);
    if (!started) throw new GameError("Chrome didn't start within 20 seconds");
    const { targetInfos } = started;
    const { targetId } = targetInfos.find(t => t.type === 'page') || await send('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const page = (method, params) => send(method, params, sessionId);

    const requests = new Map();
    on('Network.requestWillBeSent', ({ requestId, request }) => requests.set(requestId, request.url));
    on('Network.loadingFailed', ({ requestId, errorText, canceled }) => {
      if (!canceled) report(`failed to load ${requests.get(requestId)}: ${errorText}`);
    });
    on('Runtime.consoleAPICalled', ({ type, args }) => {
      if (type === 'error') report(args.map(arg => arg.value ?? arg.description ?? '').join(' '));
    });
    on('Runtime.exceptionThrown', ({ exceptionDetails }) => {
      const message = exceptionDetails.exception?.description?.split('\n')[0] || exceptionDetails.text;
      report(message.startsWith('Uncaught') ? message : `Uncaught ${message}`);
    });
    // A 404 or 500 reaches only the browser's log.
    on('Log.entryAdded', ({ entry }) => {
      if (entry.level === 'error' && entry.source === 'network') report(entry.url ? `${entry.text} (${entry.url})` : entry.text);
    });

    await Promise.all(['Page', 'Runtime', 'Network', 'Log'].map(domain => page(`${domain}.enable`)));
    await page('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    const loaded = new Promise(resolve => on('Page.loadEventFired', () => resolve(true)));
    const { errorText } = await page('Page.navigate', { url });
    if (errorText) report(`page didn't load: ${errorText}`);
    else if (!await Promise.race([loaded, sleep(30000, false, { ref: false })])) report("page didn't load: no load event within 30s");

    // Headless Chrome hides a page about a second after it loads, and a hidden page gets
    // no animation frames. It is put in front once that has happened, and kept there.
    const wake = () => Promise.all([page('Page.bringToFront'), page('Emulation.setFocusEmulationEnabled', { enabled: true })]);
    await sleep(1200);
    await wake();
    awake = setInterval(() => wake().catch(() => {}), 1000);
    await sleep(300);

    // +600 waits before the next key, and ArrowLeft:800 holds the key that long.
    for (const token of keys.split(/\s+/).filter(Boolean)) {
      const wait = token.match(/^\+(\d+)$/);
      if (wait) {
        await sleep(Number(wait[1]));
        continue;
      }
      const [, name, hold] = token.match(/^(.+?)(?::(\d+))?$/);
      const key = keyEvent(name);
      await page('Input.dispatchKeyEvent', { type: key.text ? 'keyDown' : 'rawKeyDown', ...key });
      await sleep(Number(hold ?? 100));
      await page('Input.dispatchKeyEvent', { type: 'keyUp', ...key, text: undefined });
      await sleep(150);
    }
    await sleep(Number(after));

    const clip = { x: 0, y: 0, width, height, scale: Math.min(1, 1280 / width) };
    const { data } = await page('Page.captureScreenshot', { format: 'png', clip });
    fs.writeFileSync(out, Buffer.from(data, 'base64'));
    await send('Browser.close').catch(() => {});
  } finally {
    clearInterval(awake);
    await Promise.race([exited, sleep(2000, null, { ref: false })]);
    proc.kill();
    fs.rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  }
  return { out, errors: errors.slice(0, 20) };
}
