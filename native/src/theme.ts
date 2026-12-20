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
  '--color-text-disabled': 'light-dark(#8a938c, #7d877e)',
  '--color-accent': 'light-dark(#f16e56, #f0856d)',
  '--color-accent-muted': 'light-dark(#f9ddd6, #3d231e)',
};

export const starlogTheme: ThemeDefinition = {
  ...withTokenOverrides(neutralTheme, {
    light: tokenOverridesFromCssVariables(starlogTokens, 'light'),
    dark: tokenOverridesFromCssVariables(starlogTokens, 'dark'),
  }),
  name: 'starlog',
};
