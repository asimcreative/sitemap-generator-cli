// Reads what the sitemap needs from a page without a DOM: links to follow,
// the canonical URL and robots directives.

const NAMED_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: '\u00a0' };

export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#[0-9]+|[a-z]+);/gi, (match, entity) => {
    if (entity[0] === '#') {
      const code = entity[1] === 'x' || entity[1] === 'X' ? parseInt(entity.slice(2), 16) : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : match;
    }
    const named = NAMED_ENTITIES[entity.toLowerCase()];
    return named ?? match;
  });
}

/** Calls onTag(name, attrs) for every start tag in the document. */
export function scanTags(html, onTag) {
  const lower = html.toLowerCase();
  const n = html.length;
  let i = 0;
  while (i < n) {
    const lt = html.indexOf('<', i);
    if (lt === -1) break;
    if (html.startsWith('<!--', lt)) {
      const end = html.indexOf('-->', lt + 4);
      i = end === -1 ? n : end + 3;
      continue;
    }
    let j = lt + 1;
    if (!/[A-Za-z]/.test(html[j] || '')) {
      i = j;
      continue;
    }
    let nameEnd = j;
    while (nameEnd < n && !/[\s/>]/.test(html[nameEnd])) nameEnd++;
    const name = lower.slice(j, nameEnd);
    j = nameEnd;

    const attrs = {};
    while (j < n) {
      while (j < n && /[\s/]/.test(html[j])) j++;
      if (j >= n || html[j] === '>') break;
      const attrStart = j;
      while (j < n && !/[\s/>=]/.test(html[j])) j++;
      const attrName = lower.slice(attrStart, j);
      while (j < n && /\s/.test(html[j])) j++;
      let value = '';
      if (html[j] === '=') {
        j++;
        while (j < n && /\s/.test(html[j])) j++;
        const quote = html[j];
        if (quote === '"' || quote === "'") {
          const close = html.indexOf(quote, j + 1);
          const end = close === -1 ? n : close;
          value = html.slice(j + 1, end);
          j = end + 1;
        } else {
          const start = j;
          while (j < n && !/[\s>]/.test(html[j])) j++;
          value = html.slice(start, j);
        }
      }
      if (attrName && !(attrName in attrs)) attrs[attrName] = decodeEntities(value);
    }
    i = j + 1;
    onTag(name, attrs);

    if (name === 'script' || name === 'style' || name === 'textarea' || name === 'title') {
      const close = lower.indexOf(`</${name}`, i);
      i = close === -1 ? n : close;
    }
  }
}

const DIRECTIVES_WITH_VALUE = new Set(['max-snippet', 'max-image-preview', 'max-video-preview', 'unavailable_after']);

/**
 * Parses robots directives from a meta tag content or X-Robots-Tag header.
 * Directives prefixed with a user agent ("googlebot: noindex") only count
 * when the prefix is one of `agents`.
 */
export function parseRobotsDirectives(value, agents = []) {
  const result = { noindex: false, nofollow: false };
  if (!value) return result;
  const wanted = new Set(agents.map((a) => a.toLowerCase()));
  let applies = true;
  for (const rawPart of String(value).split(',')) {
    let part = rawPart.trim().toLowerCase();
    const prefixed = /^([a-z0-9_-]+)\s*:\s*(.*)$/.exec(part);
    if (prefixed && !DIRECTIVES_WITH_VALUE.has(prefixed[1])) {
      applies = wanted.has(prefixed[1]);
      part = prefixed[2].trim();
    }
    if (!applies) continue;
    if (part === 'noindex' || part === 'none') result.noindex = true;
    if (part === 'nofollow' || part === 'none') result.nofollow = true;
  }
  return result;
}

/** Finds rel="canonical" in an HTTP Link header. */
export function canonicalFromLinkHeader(header) {
  if (!header) return null;
  for (const part of String(header).split(/,(?=\s*<)/)) {
    const match = /<([^>]*)>(.*)/.exec(part.trim());
    if (match && /;\s*rel\s*=\s*"?(?:[^";]*\s)?canonical(?:\s[^";]*)?"?/i.test(match[2])) return match[1].trim();
  }
  return null;
}

/**
 * Returns { links, canonical, base, robots } for an HTML document.
 *   links      raw href values of <a> and <area>, in document order
 *   canonical  raw href of the first <link rel="canonical">, or null
 *   base       URL to resolve links against (honours <base href>)
 *   robots     { noindex, nofollow } from <meta name="robots"> and
 *              <meta name="<agent>">
 */
export function extractPageInfo(html, pageUrl, { agents = [] } = {}) {
  const links = [];
  let canonical = null;
  let base = pageUrl;
  let baseSeen = false;
  const robots = { noindex: false, nofollow: false };
  const metaNames = new Set(['robots', ...agents.map((a) => a.toLowerCase())]);

  scanTags(String(html || ''), (name, attrs) => {
    if (name === 'a' || name === 'area') {
      if (attrs.href !== undefined) links.push(attrs.href);
    } else if (name === 'link') {
      const rels = String(attrs.rel || '').toLowerCase().split(/\s+/);
      if (canonical === null && rels.includes('canonical') && attrs.href) canonical = attrs.href.trim();
    } else if (name === 'meta') {
      if (metaNames.has(String(attrs.name || '').toLowerCase())) {
        const found = parseRobotsDirectives(attrs.content);
        robots.noindex ||= found.noindex;
        robots.nofollow ||= found.nofollow;
      }
    } else if (name === 'base' && !baseSeen && attrs.href) {
      baseSeen = true;
      try {
        base = new URL(attrs.href, pageUrl).href;
      } catch {
        // Keep the page URL.
      }
    }
  });

  return { links, canonical, base, robots };
}
