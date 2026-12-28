// A lock between processes, for what must happen one at a time. A named pipe has one
// owner and goes away with its process, so unlike a lock file it can't go stale.

import crypto from 'node:crypto';
import net from 'node:net';
import { setTimeout as sleep } from 'node:timers/promises';
import { VIBES_DIR } from './paths.mjs';

// Waits for the lock and returns the function that lets go of it.
export async function lock(name, onWait = () => {}) {
  const id = crypto.createHash('sha256').update(VIBES_DIR.toLowerCase()).digest('hex').slice(0, 16);
  for (let waiting = false; ; waiting = true) {
    const server = net.createServer(socket => socket.destroy());
    const locked = await new Promise((resolve, reject) => {
      server.once('error', err => (err.code === 'EADDRINUSE' ? resolve(false) : reject(err)));
      server.listen(`\\\\.\\pipe\\game-vibes-${name}-${id}`, () => resolve(true));
    });
    if (locked) return () => new Promise(resolve => server.close(resolve));
    if (!waiting) onWait();
    await sleep(200);
  }
}
