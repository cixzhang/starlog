// SVG sanitizer for decorations, ported from the PWA (pwa/src/lib/svg.ts).
// Decorations arrive as raw text from the database, so they are scrubbed
// before render:
//
// - whole document must be a single <svg> root, else rejected
// - denylisted elements removed: script, foreignObject, iframe, object,
//   embed, link, meta, style, audio, video, image, frameset, form,
//   input, button, a (external <image> refs are tracking pixels)
// - event-handler attributes (on*) removed
// - href / xlink:href kept only for same-document fragment refs (#...),
//   which gradients, masks and <use> need
// - style attributes dropped when they smuggle url()/import/javascript
// - src/data/action/formaction kept only for fragment refs
//
// The web version walks a DOMParser tree; native has no DOM, so this is
// the same policy applied textually. SMIL animation elements (animate,
// set, ...) are kept, matching web — decoration animation is content.

const DENY_ELEMENTS = [
  'script',
  'foreignobject',
  'iframe',
  'object',
  'embed',
  'link',
  'meta',
  'style',
  'audio',
  'video',
  'image',
  'frameset',
  'form',
  'input',
  'button',
  'a', // links inside a doodle are out of scope; drop the element
];

const DANGEROUS_STYLE_RE =
  /url\s*\(\s*['"]?(?!#)|@import|expression\s*\(|javascript:/i;

const ATTR_RE =
  /\s([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/g;

function scrubTag(tag: string): string {
  // Closing tags and declarations carry no attributes to scrub.
  if (tag.startsWith('</') || tag.startsWith('<!') || tag.startsWith('<?')) {
    return tag;
  }
  return tag.replace(ATTR_RE, (whole, name: string, rawValue: string) => {
    const lower = name.toLowerCase();
    const value = rawValue.replace(/^['"]|['"]$/g, '');
    if (lower.startsWith('on')) return '';
    if (lower === 'href' || lower === 'xlink:href') {
      return value.startsWith('#') ? whole : '';
    }
    if (lower === 'style' && DANGEROUS_STYLE_RE.test(value)) return '';
    if (
      (lower === 'src' ||
        lower === 'data' ||
        lower === 'action' ||
        lower === 'formaction') &&
      !value.startsWith('#')
    ) {
      return '';
    }
    return whole;
  });
}

export function sanitizeSvg(raw: string): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > 65536) return null;
  // Root must be a single <svg> element (web: DOMParser root check).
  if (!/^<svg[\s>]/i.test(trimmed) || !/<\/svg\s*>$/i.test(trimmed)) {
    return null;
  }

  let out = trimmed
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '')
    .replace(/<\?[\s\S]*?\?>/g, '');

  for (const name of DENY_ELEMENTS) {
    // Paired elements (repeat for nesting), then self-closing/void.
    const paired = new RegExp(
      `<${name}\\b[^>]*>[\\s\\S]*?</${name}\\s*>`,
      'gi',
    );
    let prev: string;
    do {
      prev = out;
      out = out.replace(paired, '');
    } while (out !== prev);
    out = out.replace(new RegExp(`<${name}\\b[^>]*/>`, 'gi'), '');
    out = out.replace(new RegExp(`<${name}\\b[^>]*>`, 'gi'), '');
    out = out.replace(new RegExp(`</${name}\\s*>`, 'gi'), '');
  }

  out = out.replace(/<[^>]+>/g, scrubTag);
  return out;
}
