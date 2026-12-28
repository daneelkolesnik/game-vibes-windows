# game-vibes-windows

[Omarchy](https://github.com/omacom/omarchy)'s Game Vibes as a standalone Node app for Windows.
Games are the same as on Omarchy, in both directions.

**Status:** playing and importing games works. Building them with an agent (Vibe Studio) doesn't yet:
Studio opens, but says it has no models.

## Use

Needs Node 22 or later, Git and Google Chrome. There is nothing to `npm install`.

```powershell
node bin/game-vibes.mjs                 # open Game Vibes
node bin/game-vibes.mjs install https://github.com/lorismaz/omarchy-claim-game
node bin/game-vibes.mjs claim           # go straight to a game
node bin/game-vibes.mjs copy checkmate  # your own copy of a shipped game
node bin/game-vibes.mjs update          # update the games installed from git
node bin/game-vibes.mjs remove claim
```

Run `npm link` once to have it as `game-vibes` everywhere.

Your games are in `%USERPROFILE%\Games\vibes`. Settings, the server log and the Chrome profile, which holds
the saved scores, are in `%LOCALAPPDATA%\game-vibes`.

## Differences from Omarchy

- Games always get the Tokyo Night colours, since Windows has no desktop theme to take them from.
- The window is a Chrome with a profile of its own, controlled over a private DevTools pipe instead of `hyprctl`.
- Symlinks in a game's repository are found through the git index, as Git for Windows checks them out as text files.
- Games are cloned with their line endings as they are, whatever `core.autocrlf` says.
- When git refuses a certificate, which happens when an antivirus inspects HTTPS, it is checked once more against
  the Windows certificate store. Verification is never turned off.

## Layout

- `default/`, `bin/omarchy-games-vibes-*` and `LICENSE` come from Omarchy v4.6.1. They were committed unmodified
  first, so `git log -p -- default` shows what was changed. The bash scripts are kept for reference and aren't run.
- `bin/game-vibes.mjs` and `lib/` are the Windows version of those scripts.
- `npm test` runs the tests, in a temporary home folder.

## License

MIT, see [LICENSE](LICENSE). Game Vibes is part of Omarchy, copyright (c) David Heinemeier Hansson.
