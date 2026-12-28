// Chrome's DevTools protocol over a pipe of its own, fds 3 and 4, rather than a port,
// which every program and page on the machine could reach. Start Chrome with
// --remote-debugging-pipe and STDIO.

export const STDIO = ['ignore', 'ignore', 'ignore', 'pipe', 'pipe'];

// send() runs a command, on() hears events. A Chrome that goes away fails whatever was
// waiting on it, and anything asked of it later.
export function connect(proc) {
  const [, , , input, output] = proc.stdio;
  const pending = new Map();
  const listeners = new Map();
  let nextId = 0;
  let closed = false;
  const lost = () => {
    closed = true;
    for (const { reject } of pending.values()) reject(new Error('Chrome is not connected'));
    pending.clear();
  };
  proc.once('error', lost);
  proc.once('exit', lost);
  input.on('error', lost);
  output.on('error', lost);
  output.on('close', lost);

  // Messages are JSON, each ended by a NUL.
  let chunks = [];
  output.on('data', chunk => {
    let end;
    while ((end = chunk.indexOf(0)) !== -1) {
      const message = JSON.parse(Buffer.concat([...chunks, chunk.subarray(0, end)]).toString('utf8'));
      chunks = [];
      chunk = chunk.subarray(end + 1);
      if (message.method) {
        for (const listener of listeners.get(message.method) || []) listener(message.params);
        continue;
      }
      const call = pending.get(message.id);
      pending.delete(message.id);
      if (message.error) call?.reject(new Error(message.error.message));
      else call?.resolve(message.result);
    }
    if (chunk.length) chunks.push(chunk);
  });

  return {
    send: (method, params = {}, sessionId = undefined) => new Promise((resolve, reject) => {
      if (closed) return reject(new Error('Chrome is not connected'));
      const id = ++nextId;
      pending.set(id, { resolve, reject });
      input.write(`${JSON.stringify({ id, method, params, sessionId })}\0`);
    }),
    on: (method, listener) => listeners.set(method, [...(listeners.get(method) || []), listener]),
  };
}
