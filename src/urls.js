// URL normalisation for sitemap entries. Two URLs that differ only in a
// tracking parameter or a #fragment are the same page, and only one of them
// belongs in the sitemap.

export const DEFAULT_STRIP_PARAMS = Object.freeze([
  'utm_*',
  'gclid',
  'gbraid',
  'wbraid',
  'fbclid',
  'msclkid',
  'dclid',
  'mc_cid',
  'mc_eid',
  '_ga',
  '_gl',
  'yclid',
  'igshid',
]);

const NON_HTTP_SCHEME = /^(mailto|tel|sms|callto|javascript|data|blob|about|file|ftp):/i;

/** Turns a parameter glob such as "utm_*" or "ref" into a RegExp. */
export function paramMatcher(glob) {
  const body = String(glob)
    .split('*')
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, '\\$&'))
    .join('.*');
  return new RegExp(`^${body}$`, 'i');
}

/**
 * Upper-cases the hex digits of percent-encoded bytes. "%d8%a7" and "%D8%A7"
 * are the same URL (RFC 3986, section 6.2.2.1): WordPress writes the first,
 * and new URL() writes the second for a link with raw letters.
 */
export function upperCaseEscapes(url) {
  return url.replace(/%[0-9a-f]{2}/gi, (escape) => escape.toUpperCase());
}

/** Decoded name of a raw "name=value" query pair. */
function paramName(pair) {
  const name = pair.split('=')[0].replace(/\+/g, ' ');
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/**
 * Builds a normaliser. Options:
 *   stripParams     globs of query parameters to remove (added to the defaults)
 *   keepDefaults    set to false to drop DEFAULT_STRIP_PARAMS
 *   stripAllParams  remove the whole query string
 */
export function createNormalizer({ stripParams = [], keepDefaults = true, stripAllParams = false } = {}) {
  const globs = keepDefaults ? [...DEFAULT_STRIP_PARAMS, ...stripParams] : [...stripParams];
  const matchers = globs.map(paramMatcher);

  return function normalize(raw, base) {
    const value = String(raw ?? '').trim();
    if (!value || value.startsWith('#') || NON_HTTP_SCHEME.test(value)) return null;
    let url;
    try {
      url = new URL(value, base);
    } catch {
      return null;
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    url.hash = '';
    if (stripAllParams) {
      url.search = '';
    } else if (url.search) {
      // Filter the raw "name=value" pairs. URLSearchParams would re-encode
      // the ones that stay ("a,b" -> "a%2Cb", "%20" -> "+"), so the same page
      // with and without a tracking parameter would give two different URLs.
      const pairs = url.search.slice(1).split('&');
      const kept = pairs.filter((pair) => !matchers.some((m) => m.test(paramName(pair))));
      if (kept.length !== pairs.length) url.search = kept.filter(Boolean).join('&');
      if (url.search === '?') url.search = '';
    }
    return upperCaseEscapes(url.href);
  };
}

export function normalizeStartUrl(input) {
  let value = String(input ?? '').trim();
  if (!value) throw new Error('A start URL is required');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(value)) value = `https://${value}`;
  let url;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`Not a valid URL: ${input}`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`Only http and https sites can be crawled: ${input}`);
  }
  url.hash = '';
  return url.href;
}

export function originOf(url) {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/**
 * Parses a URL list: one absolute URL per line, blank lines and lines
 * starting with # are ignored. Returns { urls, errors }.
 */
export function parseUrlList(text, normalize = createNormalizer()) {
  const urls = [];
  const errors = [];
  const seen = new Set();
  String(text ?? '')
    .replace(/^\uFEFF/, '')
    .split(/\r\n|\r|\n/)
    .forEach((rawLine, index) => {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) return;
      if (!/^https?:\/\//i.test(line)) {
        errors.push({ line: index + 1, message: `Not an absolute http(s) URL: ${line}` });
        return;
      }
      const url = normalize(line);
      if (!url) {
        errors.push({ line: index + 1, message: `Not a valid URL: ${line}` });
        return;
      }
      if (!seen.has(url)) {
        seen.add(url);
        urls.push(url);
      }
    });
  return { urls, errors };
}
