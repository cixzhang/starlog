// DecoView: agent SVG decoration on a journal date, ported from the
// PWA's WeekdaySheet DecoView. Presentation comes from meta
// {width (px max), align (left|center|right), rotation (deg),
// color (palette name)}; SVGs draw with currentColor, resolved here
// to a theme token so decorations adapt to light/dark.
import React, {useMemo, useState} from 'react';
import {StyleSheet, View} from 'react-native';
import {SvgXml} from 'react-native-svg';
import {useAstryx} from '@astryxdesign/react-native';
import {sanitizeSvg} from './svg';
import type {JournalDecoration} from './supabase';

// Decoration color palette: names tied to theme tokens, mirroring the
// PWA's DECO_PALETTE CSS variables. coral/navy are --color-coral /
// --color-navy on web, which the Starlog theme never defines (they
// resolve to inherited color there); native maps them to the nearest
// semantic tokens so the hints work as intended.
function paletteColor(
  name: string | undefined,
  color: Record<string, string>,
): string {
  switch (name) {
    case 'muted':
      return color.textSecondary;
    case 'coral':
      return color.accent;
    case 'navy':
      return color.iconBlue;
    case 'red':
      return color.iconRed;
    case 'orange':
      return color.iconOrange;
    case 'yellow':
      return color.iconYellow;
    case 'green':
      return color.iconGreen;
    case 'teal':
      return color.iconTeal;
    case 'cyan':
      return color.iconCyan;
    case 'blue':
      return color.iconBlue;
    case 'purple':
      return color.iconPurple;
    case 'pink':
      return color.iconPink;
    case 'gray':
      return color.iconGray;
    case 'ink':
    default:
      return color.textPrimary;
  }
}

/** Aspect ratio (h/w) from the svg viewBox, defaulting to square. */
function aspectOf(svg: string): number {
  const m = /viewBox\s*=\s*["']\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)/.exec(
    svg,
  );
  if (!m) return 1;
  const w = parseFloat(m[1]);
  const h = parseFloat(m[2]);
  return w > 0 && h > 0 ? h / w : 1;
}

export function DecoView({d}: {d: JournalDecoration}) {
  const {tokens} = useAstryx();
  const [availW, setAvailW] = useState(0);
  const svg = useMemo(() => sanitizeSvg(d.svg), [d.svg]);
  if (!svg) return null;

  const meta = d.meta ?? {};
  const width =
    availW > 0 ? Math.min(meta.width ?? availW, availW) : (meta.width ?? 0);
  const alignSelf =
    meta.align === 'right'
      ? 'flex-end'
      : meta.align === 'center'
        ? 'center'
        : 'flex-start';

  return (
    <View
      style={styles.deco}
      onLayout={e => setAvailW(e.nativeEvent.layout.width)}>
      {width > 0 ? (
        <View
          style={{
            alignSelf,
            transform: meta.rotation
              ? [{rotate: `${meta.rotation}deg`}]
              : undefined,
          }}>
          <SvgXml
            xml={svg}
            width={width}
            height={Math.round(width * aspectOf(svg))}
            color={paletteColor(
              meta.color,
              tokens.color as unknown as Record<string, string>,
            )}
          />
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  deco: {marginTop: 14},
});
