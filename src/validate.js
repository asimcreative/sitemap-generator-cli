// Validates sitemap and sitemap index XML against the sitemaps.org protocol.
// The XML is checked with a small tokenizer (well-formedness, entities,
// nesting), then the structure and every value is checked.

import { SITEMAP_NS, MAX_URLS, MAX_BYTES, MAX_LOC_LENGTH, CHANGEFREQS } from './sitemap.js';

const W3C_DATETIME = /^\d{4}(-(0[1-9]|1[0-2])(-(0[1-9]|[12]\d|3[01])(T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d))?)?)?$/;
const ENTITY = /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/;

const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

// The characters XML 1.0 allows in a document, also as a character reference.
const isXmlChar = (c) => c === 0x9 || c === 0xa || c === 0xd || (c >= 0x20 && c <= 0xd7ff) || (c >= 0xe000 && c <= 0xfffd) || (c >= 0x10000 && c <= 0x10ffff);

const codePoint = (ref) => (ref[1] === 'x' ? parseInt(ref.slice(2), 16) : parseInt(ref.slice(1), 10));

// One pass, so "&#38;lt;" stays the text "&lt;". Invalid references are kept
// as written; parseXml reports them.
function decode(text) {
  return text.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (match, ref) => {
    if (ref[0] !== '#') return NAMED[ref];
    const code = codePoint(ref);
    return isXmlChar(code) ? String.fromCodePoint(code) : match;
  });
}

function lineAt(xml, index, cache) {
  // Line numbers are computed lazily from a sorted list of newline offsets.
  if (!cache.offsets) {
    cache.offsets = [];
    for (let i = xml.indexOf('\n'); i !== -1; i = xml.indexOf('\n', i + 1)) cache.offsets.push(i);
  }
  let lo = 0;
  let hi = cache.offsets.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (cache.offsets[mid] < index) lo = mid + 1;
    else hi = mid;
  }
  return lo + 1;
}

function parseAttrs(text) {
  const attrs = {};
  const re = /([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
  let m;
  while ((m = re.exec(text))) attrs[m[1]] = m[3] ?? m[4];
  return attrs;
}

/** Builds a light element tree. Returns { root, errors }. */
export function parseXml(xml) {
  const errors = [];
  const cache = {};
  const doc = { name: '#document', children: [] };
  const stack = [doc];
  const token = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[([\s\S]*?)\]\]>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)|(<)/g;
  let m;
  while ((m = token.exec(xml))) {
    const top = stack[stack.length - 1];
    const line = () => lineAt(xml, m.index, cache);
    if (m[1] !== undefined) {
      top.text = (top.text || '') + m[1];
    } else if (m[3]) {
      if (m[2] === '/') {
        if (top.name !== m[3]) {
          errors.push({ line: line(), message: `Closing tag </${m[3]}> does not match <${top.name}>` });
          const idx = stack.map((e) => e.name).lastIndexOf(m[3]);
          if (idx > 0) stack.length = idx;
        } else {
          stack.pop();
        }
      } else {
        const el = { name: m[3], attrs: parseAttrs(m[4] || ''), children: [], text: '', line: line() };
        top.children.push(el);
        if (!m[5]) stack.push(el);
      }
    } else if (m[6] !== undefined) {
      if (ENTITY.test(m[6])) errors.push({ line: line(), message: 'Unescaped "&" (use &amp;)' });
      for (const [reference, ref] of m[6].matchAll(/&(#x[0-9a-fA-F]+|#\d+);/g)) {
        if (!isXmlChar(codePoint(ref))) errors.push({ line: line(), message: `Invalid character reference: ${reference}` });
      }
      if (top !== doc) top.text = (top.text || '') + m[6];
      else if (m[6].trim()) errors.push({ line: line(), message: 'Text outside the root element' });
    } else if (m[7]) {
      errors.push({ line: line(), message: 'Unescaped "<" or malformed tag' });
    }
  }
  for (const open of stack.slice(1).reverse()) errors.push({ line: open.line, message: `<${open.name}> is never closed` });
  const roots = doc.children;
  if (roots.length > 1) errors.push({ line: roots[1].line, message: 'More than one root element' });
  return { root: roots[0] || null, errors };
}

function childText(el, name) {
  const found = el.children.filter((c) => c.name === name);
  return { count: found.length, text: found.length ? decode(found[0].text || '').trim() : null, el: found[0] };
}

function checkLoc(loc, line, issues, location) {
  if (!loc) {
    issues.errors.push({ line, message: 'Missing <loc>' });
    return;
  }
  let url;
  try {
    url = new URL(loc);
  } catch {
    issues.errors.push({ line, message: `<loc> is not an absolute URL: ${loc}` });
    return;
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') issues.errors.push({ line, message: `<loc> must use http or https: ${loc}` });
  if (loc.length >= MAX_LOC_LENGTH) issues.errors.push({ line, message: `<loc> must be shorter than ${MAX_LOC_LENGTH} characters` });
  if (/\s/.test(loc)) issues.errors.push({ line, message: `<loc> contains whitespace: ${loc}` });
  if (/[^\x00-\x7F]/.test(loc)) issues.warnings.push({ line, message: `<loc> has non-ASCII characters; percent-encode them: ${loc}` });
  if (location) {
    const folder = location.slice(0, location.lastIndexOf('/') + 1);
    if (!loc.startsWith(folder)) issues.warnings.push({ line, message: `<loc> is outside ${folder}, where the sitemap is served: ${loc}` });
  }
}

/**
 * Validates a sitemap or sitemap index.
 * options.location: the URL the file is served from; URLs outside its folder
 * get a warning, as search engines ignore them.
 * Returns { valid, type, count, bytes, errors, warnings }.
 */
export function validateSitemap(xml, { location } = {}) {
  const text = String(xml);
  const bytes = Buffer.byteLength(text);
  const issues = { errors: [], warnings: [] };
  const result = (type, count) => ({ valid: issues.errors.length === 0, type, count, bytes, errors: issues.errors, warnings: issues.warnings });

  if (bytes > MAX_BYTES) issues.errors.push({ line: null, message: `File is ${bytes} bytes; the limit is ${MAX_BYTES} bytes (50 MB) uncompressed` });
  const body = text.replace(/^\u{FEFF}/u, '');
  const decl = /^<\?xml\s[^?]*\?>/.exec(body);
  if (!decl) issues.warnings.push({ line: 1, message: 'Missing <?xml version="1.0" encoding="UTF-8"?> declaration' });
  else {
    const enc = /encoding\s*=\s*["']([^"']+)["']/i.exec(decl[0]);
    if (enc && enc[1].toUpperCase() !== 'UTF-8') issues.errors.push({ line: 1, message: `Encoding must be UTF-8, found ${enc[1]}` });
  }

  const { root, errors } = parseXml(body);
  issues.errors.push(...errors);
  if (!root) {
    issues.errors.push({ line: 1, message: 'No root element' });
    return result(null, 0);
  }
  if (root.name !== 'urlset' && root.name !== 'sitemapindex') {
    issues.errors.push({ line: root.line, message: `Root element must be <urlset> or <sitemapindex>, found <${root.name}>` });
    return result(null, 0);
  }
  if (root.attrs.xmlns !== SITEMAP_NS) {
    issues.errors.push({ line: root.line, message: `Root element must declare xmlns="${SITEMAP_NS}"` });
  }

  const isIndex = root.name === 'sitemapindex';
  const itemName = isIndex ? 'sitemap' : 'url';
  const allowed = isIndex ? ['loc', 'lastmod'] : ['loc', 'lastmod', 'changefreq', 'priority'];
  const seen = new Map();
  let count = 0;

  for (const child of root.children) {
    if (child.name !== itemName) {
      if (!child.name.includes(':')) issues.errors.push({ line: child.line, message: `Unexpected <${child.name}> inside <${root.name}>` });
      continue;
    }
    count++;
    for (const field of child.children) {
      if (!field.name.includes(':') && !allowed.includes(field.name)) {
        issues.errors.push({ line: field.line, message: `Unexpected <${field.name}> inside <${itemName}>` });
      }
    }
    for (const name of allowed) {
      const { count: n, el } = childText(child, name);
      if (n > 1) issues.errors.push({ line: el.line, message: `<${itemName}> has more than one <${name}>` });
    }

    const loc = childText(child, 'loc');
    checkLoc(loc.text, loc.el?.line ?? child.line, issues, isIndex ? null : location);
    if (loc.text) {
      if (seen.has(loc.text)) issues.warnings.push({ line: loc.el.line, message: `Duplicate <loc> (first on line ${seen.get(loc.text)}): ${loc.text}` });
      else seen.set(loc.text, loc.el.line);
    }

    const lastmod = childText(child, 'lastmod');
    if (lastmod.text !== null && !W3C_DATETIME.test(lastmod.text)) {
      issues.errors.push({ line: lastmod.el.line, message: `<lastmod> is not a W3C datetime: ${lastmod.text}` });
    }
    if (!isIndex) {
      const changefreq = childText(child, 'changefreq');
      if (changefreq.text !== null && !CHANGEFREQS.includes(changefreq.text)) {
        issues.errors.push({ line: changefreq.el.line, message: `<changefreq> must be one of ${CHANGEFREQS.join(', ')}: ${changefreq.text}` });
      }
      const priority = childText(child, 'priority');
      if (priority.text !== null && !(/^(0(\.\d+)?|1(\.0+)?)$/.test(priority.text))) {
        issues.errors.push({ line: priority.el.line, message: `<priority> must be between 0.0 and 1.0: ${priority.text}` });
      }
    }
  }

  if (count > MAX_URLS) issues.errors.push({ line: null, message: `${count} entries; the limit is ${MAX_URLS} per file` });
  if (count === 0) issues.warnings.push({ line: root.line, message: `<${root.name}> has no <${itemName}> entries` });

  return result(isIndex ? 'sitemapindex' : 'urlset', count);
}
