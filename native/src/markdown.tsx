// starlog-md-1 renderer for native, ported from the PWA plugin engine
// (pwa/src/lib/markdown/plugins.ts + index.tsx) so native parses the
// exact same language:
//
// Supported: ATX headings (#-###), paragraphs, hard breaks (two
// trailing spaces), fenced code blocks (``` with optional info
// string), single-level blockquotes, nested unordered/ordered lists,
// thematic breaks, inline emphasis (* ** _ __), inline code,
// https:// links and <https://> autolinks.
//
// Safety: raw HTML is never interpreted. External images `![](...)`
// render as literal text. Links allow https:// only; anything else
// renders literally. Excluded constructs (tables, strikethrough,
// task lists, footnotes, setext headings, indented code, reference
// links) get no special handling and render as plain text.
//
// Block/inline plugin order matches web: more specific first,
// paragraph fallback last. Styles mirror .sl-md in pwa/src/index.css.
import React from 'react';
import {Linking, StyleSheet, Text as RNText, View} from 'react-native';
import {useAstryx} from '@astryxdesign/react-native';

// ---------- shared regexes (identical to web) ----------

const BLANK_RE = /^\s*$/;
const HR_RE = /^\s{0,3}(---|\*\*\*|___)\s*$/;
const HEADING_RE = /^\s{0,3}(#{1,3})\s+(.*?)\s*#*\s*$/;
const FENCE_RE = /^\s{0,3}```(.*)$/;
const FENCE_CLOSE_RE = /^\s{0,3}```\s*$/;
const QUOTE_RE = /^\s{0,3}>\s?(.*)$/;
const LIST_RE = /^(\s*)([-*]|\d+[.)])\s+(.*)$/;
const HTTPS_RE = /^https:\/\/[^\s<>"')\]]+/;

function isHttpsUrl(u: string): boolean {
  return /^https:\/\/[^\s<>"']+$/.test(u);
}

/** Index of the `]` matching the `[` at i (no nesting), or -1. */
function matchBracketPair(s: string, i: number): number {
  let j = i + 1;
  while (j < s.length) {
    if (s[j] === '\\') {
      j += 2;
      continue;
    }
    if (s[j] === ']') return j;
    if (s[j] === '[' || s[j] === '\n') return -1;
    j++;
  }
  return -1;
}

// ---------- block parsing ----------

type Block =
  | {t: 'code'; info: string; text: string}
  | {t: 'hr'}
  | {t: 'heading'; level: number; text: string}
  | {t: 'quote'; inner: Block[]}
  | {t: 'list'; ordered: boolean; items: ListItemData[]}
  | {t: 'para'; lines: string[]};

interface ListItemData {
  lines: string[];
  children: Block[];
}

function parseList(
  lines: string[],
  start: number,
  baseIndent: number,
): {block: Block; next: number} {
  const items: ListItemData[] = [];
  let i = start;
  let ordered: boolean | null = null;

  while (i < lines.length) {
    const m = LIST_RE.exec(lines[i]);
    if (!m) break;
    const indent = m[1].length;
    if (indent < baseIndent) break;
    if (indent > baseIndent) break; // handled as child by the item loop

    const isOrdered = /\d/.test(m[2][0]);
    if (ordered === null) ordered = isOrdered;
    else if (ordered !== isOrdered) break;

    const itemLines: string[] = [m[3]];
    i++;
    const childLines: string[] = [];
    while (i < lines.length) {
      const cl = lines[i];
      if (BLANK_RE.test(cl)) break;
      const cm = LIST_RE.exec(cl);
      if (cm && cm[1].length > baseIndent) {
        childLines.push(cl);
        i++;
        continue;
      }
      if (cm) break;
      if (/^\s+/.test(cl) && cl.length > baseIndent) {
        itemLines.push(cl.trim());
        i++;
        continue;
      }
      break;
    }
    const children: Block[] = [];
    if (childLines.length > 0) {
      const childBase = Math.min(
        ...childLines.map(l => LIST_RE.exec(l)![1].length),
      );
      const dedented = childLines.map(l => l.slice(childBase));
      const {block} = parseList(dedented, 0, 0);
      children.push(block);
    }
    items.push({lines: itemLines, children});
  }

  return {block: {t: 'list', ordered: ordered ?? false, items}, next: i};
}

function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (BLANK_RE.test(line)) {
      i++;
      continue;
    }
    // fenced code
    const fence = FENCE_RE.exec(line);
    if (fence) {
      const info = fence[1].trim();
      const buf: string[] = [];
      let j = i + 1;
      while (j < lines.length && !FENCE_CLOSE_RE.test(lines[j])) {
        buf.push(lines[j]);
        j++;
      }
      j++;
      blocks.push({t: 'code', info, text: buf.join('\n')});
      i = j;
      continue;
    }
    // thematic break
    if (HR_RE.test(line)) {
      blocks.push({t: 'hr'});
      i++;
      continue;
    }
    // heading
    const h = HEADING_RE.exec(line);
    if (h) {
      blocks.push({t: 'heading', level: h[1].length, text: h[2]});
      i++;
      continue;
    }
    // blockquote (single-level: inner quotes stay text)
    if (QUOTE_RE.test(line)) {
      const buf: string[] = [];
      let j = i;
      while (j < lines.length) {
        const q = QUOTE_RE.exec(lines[j]);
        if (!q) break;
        buf.push(q[1]);
        j++;
      }
      const inner = parseBlocks(
        buf.map(l => (l.startsWith('>') ? l.slice(1) : l)),
      );
      blocks.push({t: 'quote', inner});
      i = j;
      continue;
    }
    // list
    const lm = LIST_RE.exec(line);
    if (lm) {
      const {block, next} = parseList(lines, i, lm[1].length);
      blocks.push(block);
      i = next;
      continue;
    }
    // paragraph fallback
    const buf: string[] = [];
    let j = i;
    while (
      j < lines.length &&
      !BLANK_RE.test(lines[j]) &&
      !FENCE_RE.test(lines[j]) &&
      !HR_RE.test(lines[j]) &&
      !HEADING_RE.test(lines[j]) &&
      !QUOTE_RE.test(lines[j]) &&
      !LIST_RE.test(lines[j])
    ) {
      buf.push(lines[j]);
      j++;
    }
    if (buf.length === 0) {
      i++; // safety net, mirrors web
      continue;
    }
    blocks.push({t: 'para', lines: buf});
    i = j;
  }
  return blocks;
}

// ---------- inline parsing ----------

type InlineToken =
  | {t: 'text'; s: string}
  | {t: 'code'; s: string}
  | {t: 'image'; s: string}
  | {t: 'link'; href: string; children: InlineToken[]}
  | {t: 'strong' | 'em'; children: InlineToken[]};

function isWordChar(c: string | undefined): boolean {
  return c !== undefined && /[\p{L}\p{N}_]/u.test(c);
}

function findCloser(s: string, i: number, marker: string): number {
  let j = i + marker.length;
  while (j <= s.length - marker.length) {
    const k = s.indexOf(marker[0], j);
    if (k === -1) return -1;
    if (marker.length === 2) {
      if (s[k + 1] === marker[0]) return k;
      j = k + 1;
    } else {
      if (s[k + 1] === marker[0]) {
        j = k + 2;
        continue;
      }
      return k;
    }
  }
  return -1;
}

function parseInline(src: string): InlineToken[] {
  const out: InlineToken[] = [];
  let i = 0;
  let buf = '';
  const flush = () => {
    if (buf) {
      out.push({t: 'text', s: buf});
      buf = '';
    }
  };

  while (i < src.length) {
    const c = src[i];
    // code span
    if (c === '`') {
      let n = 1;
      while (src[i + n] === '`') n++;
      const close = src.indexOf('`'.repeat(n), i + n);
      if (close !== -1) {
        flush();
        out.push({t: 'code', s: src.slice(i + n, close)});
        i = close + n;
        continue;
      }
    }
    // <https://> autolink
    if (c === '<') {
      const m = HTTPS_RE.exec(src.slice(i + 1));
      if (m && src[i + 1 + m[0].length] === '>') {
        flush();
        out.push({
          t: 'link',
          href: m[0],
          children: [{t: 'text', s: m[0]}],
        });
        i = i + 1 + m[0].length + 1;
        continue;
      }
    }
    // image: literal text, no external media ever. Web consumes only
    // through the `]`; the `(url)` part stays as following text.
    if (c === '!' && src[i + 1] === '[') {
      const end = matchBracketPair(src, i + 1);
      if (end !== -1) {
        flush();
        out.push({t: 'image', s: src.slice(i, end + 1)});
        i = end + 1;
        continue;
      }
    }
    // link (https only, else literal)
    if (c === '[') {
      const end = matchBracketPair(src, i);
      if (end !== -1 && src[end + 1] === '(') {
        const closeParen = src.indexOf(')', end + 2);
        if (closeParen !== -1) {
          const rawUrl = src.slice(end + 2, closeParen).trim();
          const url = rawUrl.replace(/^<|>$/g, '');
          const inner = src.slice(i + 1, end);
          flush();
          if (isHttpsUrl(url)) {
            out.push({t: 'link', href: url, children: parseInline(inner)});
          } else {
            out.push({t: 'text', s: src.slice(i, closeParen + 1)});
          }
          i = closeParen + 1;
          continue;
        }
      }
    }
    // emphasis
    if (c === '*' || c === '_') {
      const double = src[i + 1] === c;
      const marker = double ? c + c : c;
      const prev = src[i - 1];
      const nextCh = src[i + marker.length];
      const intraWord =
        c === '_' && !double && isWordChar(prev) && isWordChar(nextCh);
      if (!intraWord) {
        const k = findCloser(src, i, marker);
        if (k !== -1) {
          flush();
          out.push({
            t: double ? 'strong' : 'em',
            children: parseInline(src.slice(i + marker.length, k)),
          });
          i = k + marker.length;
          continue;
        }
      }
    }
    buf += c;
    i++;
  }
  flush();
  return out;
}

// ---------- rendering (.sl-md styles) ----------

type Tokens = ReturnType<typeof useAstryx>['tokens'];

function renderInline(
  tokens: InlineToken[],
  keyPrefix: string,
  tk: Tokens,
): React.ReactNode[] {
  return tokens.map((tok, i) => {
    const key = `${keyPrefix}-${i}`;
    switch (tok.t) {
      case 'text':
      case 'image':
        return tok.s;
      case 'code':
        return (
          <RNText
            key={key}
            style={[
              styles.inlineCode,
              {backgroundColor: tk.color.backgroundSurface},
            ]}>
            {tok.s}
          </RNText>
        );
      case 'link':
        return (
          <RNText
            key={key}
            style={[
              styles.link,
              {
                color: tk.color.textPrimary,
                textDecorationColor: tk.color.accent,
              },
            ]}
            onPress={() => void Linking.openURL(tok.href)}>
            {renderInline(tok.children, key, tk)}
          </RNText>
        );
      case 'strong':
        return (
          <RNText
            key={key}
            style={[styles.strong, {color: tk.color.textPrimary}]}>
            {renderInline(tok.children, key, tk)}
          </RNText>
        );
      case 'em':
        return (
          <RNText key={key} style={styles.em}>
            {renderInline(tok.children, key, tk)}
          </RNText>
        );
    }
  });
}

function renderBlocks(
  blocks: Block[],
  keyPrefix: string,
  tk: Tokens,
): React.ReactNode[] {
  return blocks.map((block, bi) => {
    const key = `${keyPrefix}-b${bi}`;
    const last = bi === blocks.length - 1;
    switch (block.t) {
      case 'code':
        return (
          <View
            key={key}
            style={[
              styles.pre,
              last && styles.last,
              {
                backgroundColor: tk.color.backgroundSurface,
                borderColor: tk.color.border,
              },
            ]}>
            <RNText style={[styles.preCode, {color: tk.color.textPrimary}]}>
              {block.text}
            </RNText>
          </View>
        );
      case 'hr':
        return (
          <View
            key={key}
            style={[
              styles.hr,
              {backgroundColor: tk.color.borderEmphasized},
            ]}
          />
        );
      case 'heading': {
        const size =
          block.level === 1 ? 24.75 : block.level === 2 ? 20.625 : 18.15;
        return (
          <RNText
            key={key}
            style={[
              styles.heading,
              bi === 0 && styles.first,
              last && styles.last,
              {
                fontSize: size,
                lineHeight: size * 1.35,
                color: tk.color.textPrimary,
              },
            ]}>
            {renderInline(parseInline(block.text), key, tk)}
          </RNText>
        );
      }
      case 'quote':
        return (
          <View
            key={key}
            style={[
              styles.quote,
              last && styles.last,
              {borderLeftColor: tk.color.accent},
            ]}>
            {renderBlocks(block.inner, key, tk)}
          </View>
        );
      case 'list':
        return (
          <View key={key} style={[styles.list, last && styles.last]}>
            {block.items.map((item, ii) => (
              <View key={`${key}-i${ii}`} style={styles.listItem}>
                <RNText style={[styles.body, styles.marker]}>
                  {block.ordered ? `${ii + 1}.` : '•'}
                </RNText>
                <View style={styles.listBody}>
                  <RNText
                    style={[styles.body, {color: tk.color.textSecondary}]}>
                    {renderInline(
                      parseInline(item.lines.join(' ')),
                      `${key}-i${ii}`,
                      tk,
                    )}
                  </RNText>
                  {renderBlocks(item.children, `${key}-i${ii}`, tk)}
                </View>
              </View>
            ))}
          </View>
        );
      case 'para': {
        const out: React.ReactNode[] = [];
        block.lines.forEach((ln, li) => {
          const hardBreak = / {2,}$/.test(ln);
          const text = hardBreak ? ln.replace(/ {2,}$/, '') : ln;
          if (li > 0) out.push(' ');
          out.push(
            ...renderInline(parseInline(text), `${key}-l${li}`, tk),
          );
          if (hardBreak) out.push('\n');
        });
        return (
          <RNText
            key={key}
            style={[
              styles.body,
              styles.para,
              last && styles.last,
              {color: tk.color.textSecondary},
            ]}>
            {out}
          </RNText>
        );
      }
    }
  });
}

/** Render starlog-md-1 source. Never throws on weird input. */
export function Markdown({source}: {source: string}) {
  const {tokens} = useAstryx();
  try {
    const blocks = parseBlocks(source.split('\n'));
    return <View>{renderBlocks(blocks, 'md', tokens)}</View>;
  } catch {
    return (
      <RNText style={[styles.body, {color: tokens.color.textSecondary}]}>
        {source}
      </RNText>
    );
  }
}

const styles = StyleSheet.create({
  body: {fontSize: 16.5, lineHeight: 16.5 * 1.75},
  para: {marginBottom: 16.5},
  heading: {fontWeight: '600', marginTop: 16.5 * 1.4, marginBottom: 16.5 * 0.6},
  first: {marginTop: 0},
  last: {marginBottom: 0},
  link: {textDecorationLine: 'underline'},
  strong: {fontWeight: '700'},
  em: {fontStyle: 'italic'},
  inlineCode: {fontFamily: 'Menlo', fontSize: 16.5 * 0.86},
  pre: {
    borderWidth: 1,
    borderRadius: 10,
    paddingVertical: 14,
    paddingHorizontal: 16,
    marginBottom: 16.5,
  },
  preCode: {fontFamily: 'Menlo', fontSize: 13.5, lineHeight: 13.5 * 1.65},
  quote: {
    borderLeftWidth: 2,
    paddingLeft: 18,
    paddingVertical: 2,
    marginBottom: 16.5 * 1.1,
  },
  list: {marginBottom: 16.5 * 1.1, paddingLeft: 8},
  listItem: {flexDirection: 'row', marginVertical: 16.5 * 0.3},
  marker: {width: 24},
  listBody: {flex: 1},
  hr: {
    height: 1,
    width: '38%',
    alignSelf: 'center',
    marginVertical: 16.5 * 1.8,
  },
});
