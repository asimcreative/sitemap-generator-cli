// Builds sitemap XML per the sitemaps.org protocol 0.9:
//   - UTF-8, entity-escaped values
//   - at most 50,000 URLs and 50 MB (52,428,800 bytes, uncompressed) per file
//   - a sitemap index pointing at the parts when either limit is exceeded

export const SITEMAP_NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';
export const MAX_URLS = 50000;
export const MAX_BYTES = 52428800;
export const MAX_LOC_LENGTH = 2048;
export const CHANGEFREQS = Object.freeze(['always', 'hourly', 'daily', 'weekly', 'monthly', 'yearly', 'never']);

const XML_DECL = '<?xml version="1.0" encoding="UTF-8"?>\n';

/** Escapes &, <, >, " and ' and drops characters XML 1.0 does not allow. */
export function escapeXml(value) {
  return String(value)
    .replace(/[^\x09\x0A\x0D\x20-\u{D7FF}\u{E000}-\u{FFFD}\u{10000}-\u{10FFFF}]/gu, '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/** Formats a Date (or date string) as a W3C datetime in UTC, or null. */
export function w3cDate(value) {
  if (value === null || value === undefined || value === '') return null;
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().replace(/\.\d{3}Z$/, '+00:00');
}

export function formatPriority(value) {
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || n > 1) throw new Error(`priority must be between 0.0 and 1.0, got "${value}"`);
  return n.toFixed(1);
}

export function urlEntry({ loc, lastmod, changefreq, priority }) {
  const lines = ['  <url>', `    <loc>${escapeXml(loc)}</loc>`];
  if (lastmod) lines.push(`    <lastmod>${escapeXml(lastmod)}</lastmod>`);
  if (changefreq) lines.push(`    <changefreq>${changefreq}</changefreq>`);
  if (priority !== undefined && priority !== null && priority !== '') lines.push(`    <priority>${formatPriority(priority)}</priority>`);
  lines.push('  </url>');
  return `${lines.join('\n')}\n`;
}

export function urlsetXml(entries) {
  return `${XML_DECL}<urlset xmlns="${SITEMAP_NS}">\n${entries.map(urlEntry).join('')}</urlset>\n`;
}

export function sitemapIndexXml(sitemaps) {
  const body = sitemaps
    .map(({ loc, lastmod }) => {
      const lines = ['  <sitemap>', `    <loc>${escapeXml(loc)}</loc>`];
      if (lastmod) lines.push(`    <lastmod>${escapeXml(lastmod)}</lastmod>`);
      lines.push('  </sitemap>');
      return `${lines.join('\n')}\n`;
    })
    .join('');
  return `${XML_DECL}<sitemapindex xmlns="${SITEMAP_NS}">\n${body}</sitemapindex>\n`;
}

/** "sitemap.xml" -> "sitemap-3.xml" */
export function partName(filename, n) {
  const dot = filename.lastIndexOf('.');
  return dot > 0 ? `${filename.slice(0, dot)}-${n}${filename.slice(dot)}` : `${filename}-${n}`;
}

/**
 * Splits entries into one or more urlset files and, when there is more than
 * one, a sitemap index.
 *
 * options:
 *   filename  name of the main file (default "sitemap.xml"); it becomes the
 *             index when the sitemap is split
 *   baseUrl   absolute URL of the folder the files are served from, used for
 *             the <loc> of each part in the index
 *   maxUrls / maxBytes  per-file limits (default: the protocol maximums)
 *   lastmod   <lastmod> for index entries (default: now)
 *
 * Returns { files: [{ name, xml, count, bytes }], index: { name, xml, bytes } | null }
 */
export function buildSitemaps(entries, { filename = 'sitemap.xml', baseUrl, maxUrls = MAX_URLS, maxBytes = MAX_BYTES, lastmod = new Date() } = {}) {
  if (maxUrls > MAX_URLS) throw new Error(`maxUrls cannot exceed the protocol limit of ${MAX_URLS}`);
  if (maxBytes > MAX_BYTES) throw new Error(`maxBytes cannot exceed the protocol limit of ${MAX_BYTES}`);

  const head = `${XML_DECL}<urlset xmlns="${SITEMAP_NS}">\n`;
  const foot = '</urlset>\n';
  const overhead = Buffer.byteLength(head) + Buffer.byteLength(foot);

  const parts = [];
  let current = [];
  let currentBytes = overhead;
  for (const entry of entries) {
    const xml = urlEntry(entry);
    const bytes = Buffer.byteLength(xml);
    if (overhead + bytes > maxBytes) throw new Error(`A single entry is larger than ${maxBytes} bytes: ${entry.loc}`);
    if (current.length > 0 && (current.length >= maxUrls || currentBytes + bytes > maxBytes)) {
      parts.push({ chunks: current, bytes: currentBytes });
      current = [];
      currentBytes = overhead;
    }
    current.push(xml);
    currentBytes += bytes;
  }
  if (current.length > 0 || parts.length === 0) parts.push({ chunks: current, bytes: currentBytes });

  const toFile = (name, part) => ({ name, xml: head + part.chunks.join('') + foot, count: part.chunks.length, bytes: part.bytes });

  if (parts.length === 1) return { files: [toFile(filename, parts[0])], index: null };

  if (!baseUrl) throw new Error('baseUrl is required to build a sitemap index');
  const folder = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const files = parts.map((part, i) => toFile(partName(filename, i + 1), part));
  const stamp = w3cDate(lastmod);
  const xml = sitemapIndexXml(files.map((f) => ({ loc: new URL(f.name, folder).href, lastmod: stamp })));
  return { files, index: { name: filename, xml, bytes: Buffer.byteLength(xml) } };
}
