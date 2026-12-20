// starlog-md-1 renderer for native: the same subset the PWA renders
// (pwa/src/lib/markdown) — paragraphs, headings, lists, quotes, rules,
// code blocks; inline emphasis, code, links, images.
import React from 'react';
import {Image, Linking, StyleSheet, Text as RNText, View} from 'react-native';
import {Divider, Heading, VStack, useAstryx} from '@astryxdesign/react-native';

function renderInline(src: string, keyPrefix: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  // ![alt](url) | [text](url) | **bold** | *italic* | `code` | bare url
  const pattern =
    /(!\[[^\]]*\]\([^)\s]+\))|(\[[^\]]+\]\([^)\s]+\))|(\*\*[^*]+\*\*)|(\*[^*\n]+\*)|(`[^`\n]+`)|(https?:\/\/[^\s)]+)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let i = 0;
  while ((m = pattern.exec(src)) !== null) {
    if (m.index > last) nodes.push(src.slice(last, m.index));
    const tok = m[0];
    const key = `${keyPrefix}-${i++}`;
    if (tok.startsWith('![')) {
      const url = /\(([^)\s]+)\)/.exec(tok)?.[1];
      if (url) {
        nodes.push(
          <Image
            key={key}
            source={{uri: url}}
            style={styles.inlineImage}
            resizeMode="contain"
          />,
        );
      }
    } else if (tok.startsWith('[')) {
      const label = /\[([^\]]+)\]/.exec(tok)?.[1] ?? tok;
      const url = /\(([^)\s]+)\)/.exec(tok)?.[1];
      nodes.push(
        <RNText
          key={key}
          style={styles.link}
          onPress={() => {
            if (url) void Linking.openURL(url);
          }}>
          {label}
        </RNText>,
      );
    } else if (tok.startsWith('**')) {
      nodes.push(
        <RNText key={key} style={styles.bold}>
          {tok.slice(2, -2)}
        </RNText>,
      );
    } else if (tok.startsWith('*')) {
      nodes.push(
        <RNText key={key} style={styles.italic}>
          {tok.slice(1, -1)}
        </RNText>,
      );
    } else if (tok.startsWith('`')) {
      nodes.push(
        <RNText key={key} style={styles.code}>
          {tok.slice(1, -1)}
        </RNText>,
      );
    } else {
      nodes.push(
        <RNText
          key={key}
          style={styles.link}
          onPress={() => void Linking.openURL(tok)}>
          {tok}
        </RNText>,
      );
    }
    last = m.index + tok.length;
  }
  if (last < src.length) nodes.push(src.slice(last));
  return nodes;
}

export function Markdown({source}: {source: string}) {
  const {tokens} = useAstryx();
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === '') {
      i++;
      continue;
    }
    if (line.startsWith('```')) {
      const buf: string[] = [];
      i++;
      while (i < lines.length && !lines[i].startsWith('```')) {
        buf.push(lines[i]);
        i++;
      }
      i++;
      blocks.push(
        <View
          key={key++}
          style={[
            styles.codeBlock,
            {backgroundColor: tokens.color.backgroundCard},
          ]}>
          <RNText style={styles.code}>{buf.join('\n')}</RNText>
        </View>,
      );
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      const level = heading[1].length === 1 ? 2 : 3;
      blocks.push(
        <Heading key={key++} level={level as 2 | 3}>
          {heading[2]}
        </Heading>,
      );
      i++;
      continue;
    }
    if (/^\s*(-{3,}|\*{3,})\s*$/.test(line)) {
      blocks.push(<Divider key={key++} />);
      i++;
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const buf: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        buf.push(lines[i].replace(/^\s*>\s?/, ''));
        i++;
      }
      blocks.push(
        <View
          key={key++}
          style={[styles.quote, {borderLeftColor: tokens.color.accent}]}>
          <RNText style={[styles.body, {color: tokens.color.textSecondary}]}>
            {renderInline(buf.join(' '), `q${key}`)}
          </RNText>
        </View>,
      );
      continue;
    }
    if (/^\s*([-*]|\d+\.)\s+/.test(line)) {
      const items: string[] = [];
      while (i < lines.length && /^\s*([-*]|\d+\.)\s+/.test(lines[i])) {
        items.push(lines[i].replace(/^\s*([-*]|\d+\.)\s+/, ''));
        i++;
      }
      blocks.push(
        <VStack key={key++} gap={1}>
          {items.map((item, j) => (
            <View key={j} style={styles.listRow}>
              <RNText style={[styles.body, {color: tokens.color.textSecondary}]}>
                •
              </RNText>
              <View style={styles.listBody}>
                <RNText style={[styles.body, {color: tokens.color.textPrimary}]}>
                  {renderInline(item, `li${key}-${j}`)}
                </RNText>
              </View>
            </View>
          ))}
        </VStack>,
      );
      continue;
    }
    const buf: string[] = [line];
    i++;
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !/^(#{1,3})\s+/.test(lines[i]) &&
      !/^\s*([-*]|\d+\.)\s+/.test(lines[i]) &&
      !/^\s*>\s?/.test(lines[i]) &&
      !lines[i].startsWith('```')
    ) {
      buf.push(lines[i]);
      i++;
    }
    blocks.push(
      <RNText
        key={key++}
        style={[styles.body, {color: tokens.color.textPrimary}]}>
        {renderInline(buf.join('\n'), `p${key}`)}
      </RNText>,
    );
  }
  return <VStack gap={2}>{blocks}</VStack>;
}

const styles = StyleSheet.create({
  body: {fontSize: 16, lineHeight: 24},
  bold: {fontWeight: '700'},
  italic: {fontStyle: 'italic'},
  code: {fontFamily: 'Menlo', fontSize: 13},
  link: {textDecorationLine: 'underline'},
  inlineImage: {width: 240, height: 180, borderRadius: 8},
  codeBlock: {borderRadius: 8, padding: 12},
  quote: {borderLeftWidth: 3, paddingLeft: 12},
  listRow: {flexDirection: 'row', gap: 8},
  listBody: {flex: 1},
});
