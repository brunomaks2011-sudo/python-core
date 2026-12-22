/**
 * Clean-up of SVG written by a model: only drawing elements survive, so an imported
 * graphic cannot run scripts, call home or load other files.
 */
const ALLOWED = new Set(
  ('svg g defs symbol use title desc path rect circle ellipse line polyline polygon text tspan textPath linearGradient radialGradient stop pattern clipPath mask marker ' +
    'filter feBlend feColorMatrix feComponentTransfer feComposite feConvolveMatrix feDiffuseLighting feDisplacementMap feDistantLight feDropShadow feFlood feFuncA feFuncB feFuncG feFuncR ' +
    'feGaussianBlur feMerge feMergeNode feMorphology feOffset fePointLight feSpecularLighting feSpotLight feTile feTurbulence style')
    .split(' ')
    .map((x) => x.toLowerCase()),
);

const MAX_SIZE = 4096;

const character = (hex: string) => {
  const n = parseInt(hex, 16);
  return n > 0 && n <= 0x10ffff && (n < 0xd800 || n > 0xdfff) ? String.fromCodePoint(n) : '\ufffd';
};

/**
 * CSS that loads nothing from outside the drawing. Escapes (\69mport) are resolved and
 * comments dropped first, so the rules see what a browser would see. Whatever is cut out
 * leaves a gap: the text around it can never grow together into something new.
 */
export function safeCss(css: string): string {
  return css
    .replace(/\\(?:([0-9a-f]{1,6})\s?|([\s\S]))/gi, (_, hex: string | undefined, other: string | undefined) => (hex ? character(hex) : (other ?? '')))
    .replace(/\\/g, ' ')
    .replace(/\/\*[\s\S]*?(?:\*\/|$)/g, ' ')
    .replace(/@import[^;]*;?/gi, ' ')
    .replace(/url\(([^)]*)(?:\)|$)/gi, (_, target: string) => {
      const inside = target.replace(/['"\s]/g, '');
      return /^#[^#(]+$/.test(inside) ? `url(${inside})` : 'none';
    })
    .replace(/(?:image-set|cross-fade|image|src|element|paint|expression)\s*\(/gi, 'none(');
}

export interface CleanSvg {
  svg: string;
  width: number;
  height: number;
}

type ParseXML = (s: string) => Document;

/** Throws when the text is not a usable SVG. `parse` defaults to the browser's DOMParser. */
export function sanitizeSvg(source: string, size: { width: number; height: number }, parse: ParseXML = (s) => new DOMParser().parseFromString(s, 'image/svg+xml')): CleanSvg {
  const start = source.search(/<svg[\s>]/i);
  const end = source.toLowerCase().lastIndexOf('</svg>');
  if (start < 0 || end < 0) throw new Error('The answer contains no complete <svg> element.');
  let markup = source.slice(start, end + 6);
  if (!/^<svg[^>]*\sxmlns\s*=/i.test(markup)) markup = markup.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  if (/\bxlink:/.test(markup) && !/xmlns:xlink/.test(markup)) markup = markup.replace(/^<svg/i, '<svg xmlns:xlink="http://www.w3.org/1999/xlink"');
  const doc = parse(markup);
  const problem = doc.getElementsByTagName('parsererror')[0];
  if (problem) throw new Error(`The SVG is not well formed: ${(problem.textContent ?? '').replace(/\s+/g, ' ').slice(0, 160)}`);
  const root = doc.documentElement;
  const walk = (el: Element) => {
    for (const child of [...el.children]) {
      if (!ALLOWED.has(child.localName.toLowerCase())) child.remove();
      else walk(child);
    }
    if (el.localName.toLowerCase() === 'style') el.textContent = safeCss(el.textContent ?? '');
    for (const a of [...el.attributes]) {
      // the prefix of a namespace is free to choose, so names count without it
      const name = a.localName.toLowerCase();
      if (name.startsWith('on') || name === 'base' || ((name === 'href' || name === 'src') && !a.value.trim().startsWith('#'))) el.removeAttributeNode(a);
      // most attributes are CSS as well: fill="url(#sky)"
      else if (/[\\(]/.test(a.value)) a.value = safeCss(a.value);
    }
  };
  walk(root);
  const box = (root.getAttribute('viewBox') ?? '').trim().split(/[\s,]+/).map(Number);
  const hasBox = box.length === 4 && box.every(Number.isFinite) && box[2] > 0 && box[3] > 0;
  const px = (v: string | null) => (v && /^\s*[\d.]+(px)?\s*$/i.test(v) ? parseFloat(v) : NaN);
  let width = px(root.getAttribute('width')) || (hasBox ? box[2] : size.width);
  let height = px(root.getAttribute('height')) || (hasBox ? box[3] : size.height);
  if (!hasBox) root.setAttribute('viewBox', `0 0 ${width} ${height}`);
  // drawings are rasterized at their natural size, which has to fit into a texture
  const k = Math.min(1, MAX_SIZE / Math.max(width, height));
  width *= k;
  height *= k;
  // explicit pixel size: images without one have no natural size
  root.setAttribute('width', String(width));
  root.setAttribute('height', String(height));
  if (!root.children.length) throw new Error('The SVG is empty.');
  return { svg: serialize(root), width, height };
}

const serialize = (el: Element): string => (typeof XMLSerializer !== 'undefined' ? new XMLSerializer().serializeToString(el) : el.outerHTML);
