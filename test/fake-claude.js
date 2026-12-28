// Speaks Claude Code's stream-json, for server.test.mjs.
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const say = event => console.log(JSON.stringify({ session_id: 'session-1', ...event }));
const prompt = fs.readFileSync(0, 'utf8');
say({ type: 'system' });

if (prompt.endsWith('hang')) {
  // A child, and a grandchild whose parent is gone, which taskkill /T would miss.
  const forever = 'setInterval(() => {}, 1000)';
  const child = spawn(process.execPath, ['-e', forever], { stdio: 'inherit' });
  const between = spawn(process.execPath, ['-e', `const c = require('child_process').spawn(process.execPath, ['-e', '${forever}'], { stdio: ['ignore', 'inherit', 'inherit'], detached: true, windowsHide: true }); process.send(c.pid); process.exit()`],
    { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
  between.once('message', orphan => fs.writeFileSync('pids.json', JSON.stringify([process.pid, child.pid, orphan])));
  setInterval(() => {}, 1000);
} else {
  if (prompt.includes('make-new')) {
    fs.mkdirSync('fresh');
    fs.writeFileSync('fresh/index.html', '<title>Fresh</title>');
  } else if (prompt.includes('edit "quotes"')) {
    fs.writeFileSync('index.html', 'changed');
  }
  const text = JSON.stringify({ prompt, args: process.argv.slice(2), cwd: process.cwd(), studio: process.env.OMARCHY_GAME_VIBES_STUDIO, path: process.env.PATH });
  say({ type: 'assistant', message: { content: [{ type: 'text', text }] } });
  say({ type: 'result', result: text });
}
