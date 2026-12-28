import { HOME, cleanup, useRealHome } from './helpers.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';

const { look } = await import('../lib/look.mjs');
useRealHome();
after(cleanup);

const page = (name, script) => {
  const file = path.join(HOME, name);
  fs.writeFileSync(file, `<title>x</title><script>${script}</script>`);
  return file;
};
const isPng = file => fs.readFileSync(file).subarray(1, 4).toString() === 'PNG';

test('presses keys, passes the theme and the fragment, and takes the screenshot', async () => {
  const file = page('ok é.html', `
    const down = {}, log = [];
    onkeydown = e => { if (!e.repeat) down[e.code] = performance.now(); };
    onkeyup = e => { log.push(e.code + (performance.now() - down[e.code] > 350 ? ':long' : ''));
      if (e.code === 'KeyQ') console.error(log.join(), location.hash.includes('seed=1'), JSON.parse(new URLSearchParams(location.hash.slice(1)).get('palette')).mode); };`);
  const out = path.join(HOME, 'shot.png');
  const res = await look(`${file}#seed=1`, { keys: 'Space ArrowLeft:400 KeyQ', after: '0', theme: 'catppuccin-latte', out });
  assert.deepEqual(res, { out, errors: ['Space,ArrowLeft:long,KeyQ true light'] });
  assert.ok(isPng(out));
});

test('reports exceptions and files that are missing', async () => {
  const { out, errors } = await look(page('bad.html', "document.write('<img src=\"gone.png\">'); setTimeout(() => { nope(); })"), { after: '0', size: '64x64' });
  assert.ok(errors.some(e => /nope is not defined/.test(e)), errors.join());
  assert.ok(errors.some(e => /gone\.png/.test(e)), errors.join());
  fs.rmSync(out);
});

test('refuses what it cannot look at', async () => {
  await assert.rejects(look('no-such.html'), /No file/);
  await assert.rejects(look(page('a.html', ''), { theme: 'nope' }), /There are: tokyo-night/);
  await assert.rejects(look(page('a.html', ''), { after: 'soon' }), /--after/);
});
