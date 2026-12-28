// The colours handed to every game. Omarchy reads them from the desktop theme;
// Windows has no such palette, so games get Tokyo Night, Omarchy's own fallback.
// The light theme is for looking at a game in the other mode (game-vibes look --theme).

export const PALETTE = {
  mode: 'dark', background: '#1a1b26', dark_background: '#13141c', darker_background: '#0e0e14',
  lighter_background: '#24283b', selection: '#292e42', foreground: '#a9b1d6',
  bright_foreground: '#c0caf5', dark_foreground: '#565f89', accent: '#7aa2f7',
  muted: '#414868', red: '#f7768e', green: '#9ece6a', yellow: '#e0af68',
  blue: '#7aa2f7', magenta: '#bb9af7', cyan: '#0db9d7', orange: '#ff9e64',
};

export const THEMES = {
  'tokyo-night': PALETTE,
  'catppuccin-latte': {
    mode: 'light', background: '#eff1f5', dark_background: '#e3e4e8', darker_background: '#d7d8dc',
    lighter_background: '#dce0e8', selection: '#ccd0da', foreground: '#4c4f69',
    bright_foreground: '#4c4f69', dark_foreground: '#9ca0b0', accent: '#1e66f5',
    muted: '#acb0be', red: '#d20f39', green: '#40a02b', yellow: '#df8e1d',
    blue: '#1e66f5', magenta: '#ea76cb', cyan: '#179299', orange: '#d84e2b',
  },
};
