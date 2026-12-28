#!/usr/bin/env node

// Game Vibes for Windows: one command in place of bin/omarchy-games-vibes-*.

import readline from 'node:readline/promises';
import { parseArgs } from 'node:util';
import { copyGame, GameError, installGame, listOwnGames, removeGame, updateGames } from '../lib/games.mjs';
import { launch } from '../lib/launch.mjs';
import { look } from '../lib/look.mjs';

const HELP = `Game Vibes: little games to play, and to keep making

  game-vibes [launch] [game]          Open Game Vibes, or go straight to a game
  game-vibes install [git-repo-url]   Install a game from a git repository and open it
  game-vibes copy <game> [new-name]   Copy a game into ~/Games/vibes to keep working on it
  game-vibes remove [game]            Remove a game from ~/Games/vibes
  game-vibes update                   Update the games installed from git repositories
  game-vibes look <file.html|url>     Screenshot a page and report its console errors, without a window

Options for launch:
  --url             Print a file:// address of the games list instead of opening it
  --new             Start on a new game
  --agent <id>      Agent to select in Vibe Studio
  --model <id>      Model to select in Vibe Studio

Options for look:
  --keys <keys>     Keys to press, like "Space +900 ArrowUp ArrowLeft:400": +ms waits, :ms holds
  --after <ms>      Wait before the screenshot (3000)
  --theme <name>    tokyo-night or catppuccin-latte, a light theme
  --size <WxH>      Window size (1280x720)
  --out <file.png>  Where to save the screenshot`;

async function ask(question) {
  if (!process.stdin.isTTY) return '';
  const prompt = readline.createInterface({ input: process.stdin, output: process.stdout });
  try { return (await prompt.question(question)).trim(); } finally { prompt.close(); }
}

const COMMANDS = {
  async launch(args) {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: { url: { type: 'boolean' }, new: { type: 'boolean' }, agent: { type: 'string' }, model: { type: 'string' } },
    });
    await launch({ game: positionals[0], url: values.url, newGame: values.new, agent: values.agent, model: values.model });
  },

  async install([url]) {
    url ||= await ask('Git repository of the game: ');
    const name = await installGame(url);
    console.log(`Installed ${name}`);
    await launch({ game: name });
  },

  copy([game, name]) {
    console.log(`Copied ${game} to ~/Games/vibes/${copyGame(game, name)}`);
  },

  async remove([game]) {
    if (!game) {
      const games = listOwnGames();
      if (!games.length) throw new GameError('No games of your own to remove.');
      console.log(`Your games: ${games.join(', ')}`);
      game = await ask('Game to remove: ');
      if (!game) throw new GameError('No game given.');
    }
    await removeGame(game);
    console.log(`Removed ${game}`);
  },

  async update() {
    if (!await updateGames()) process.exitCode = 1;
  },

  async look(args) {
    const { values, positionals } = parseArgs({
      args,
      allowPositionals: true,
      options: Object.fromEntries(['keys', 'after', 'theme', 'size', 'out'].map(name => [name, { type: 'string' }])),
    });
    const { out, errors } = await look(positionals[0], values);
    console.log(`screenshot: ${out}`);
    console.log(errors.length ? `console errors:\n${errors.join('\n')}` : 'console errors: none');
    if (errors.length) process.exitCode = 1;
  },
};

const [first, ...rest] = process.argv.slice(2);
try {
  if (first === 'help' || first === '--help' || first === '-h') console.log(HELP);
  else if (Object.hasOwn(COMMANDS, first ?? '')) await COMMANDS[first](rest);
  else await COMMANDS.launch(process.argv.slice(2));
} catch (err) {
  if (!(err instanceof GameError) && !String(err.code).startsWith('ERR_PARSE_ARGS')) throw err;
  console.error(`Error: ${err.message}`);
  process.exitCode = 1;
}
