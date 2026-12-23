import {
  neutralTheme,
  tokenOverridesFromCssVariables,
  withTokenOverrides,
} from '@astryxdesign/react-native';
import type {ThemeDefinition} from '@astryxdesign/react-native';

// Starlog theme, ported from the PWA (pwa/src/studio/starlog-theme.ts):
// neutral extended with the lunar palette. Token values are the PWA's
// semantic tokens as light-dark() pairs, carried over with the library's
// web-theme bridge. Typography: PWA names Manrope / IBM Plex Mono, but
// the native app doesn't register those font files yet, so text draws
// the system face until fonts are bundled.
const starlogTokens = {
  '--color-background-body': 'light-dark(#f5f3ec, #141a17)',
  '--color-background-card': 'light-dark(#ece9dd, #1c2420)',
  '--color-background-surface': 'light-dark(#ece9dd, #1c2420)',
  '--color-border': 'light-dark(#ddd8c8, #2b342f)',
  '--color-border-emphasized': 'light-dark(#c4bda6, #3d473f)',
  '--color-text-primary': 'light-dark(#17231f, #ece9dd)',
  '--color-text-secondary': 'light-dark(#3d4a44, #c2cabd)',
  '--color-text-disabled': 'light-dark(#6e7a70, #7d877e)',
  '--color-accent': 'light-dark(#f16e56, #f0856d)',
  '--color-accent-muted': 'light-dark(#f9ddd6, #3d231e)',
  // Button fills over the cream/ink backgrounds. Neutral's defaults
  // (6% black secondary, #f1f1f1 disabled) are tuned for white/gray
  // and vanish on #f5f3ec (secondary fill-vs-bg was 1.14:1). Warm
  // sand/ink tints instead; every variant x state contrast-checked
  // over body+card, light+dark (2026-12-22).
  '--color-neutral': 'light-dark(#d8cbab, #333f38)',
  '--color-background-muted': 'light-dark(#e7e0cb, #252e29)',
  '--color-overlay-pressed': 'light-dark(#17231f1f, #ece9dd24)',
  // White on coral is 2.96:1; pin dark words on the accent.
  '--color-on-accent': 'light-dark(#241611, #241611)',
};

export const starlogTheme: ThemeDefinition = {
  ...withTokenOverrides(neutralTheme, {
    light: tokenOverridesFromCssVariables(starlogTokens, 'light'),
    dark: tokenOverridesFromCssVariables(starlogTokens, 'dark'),
  }),
  name: 'starlog',
};
