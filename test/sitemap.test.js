import { test } from 'node:test';
import assert from 'node:assert/strict';
import { escapeXml, w3cDate, urlsetXml, buildSitemaps, partName, formatPriority } from '../src/sitemap.js';

test('escapeXml escapes the five XML entities', () => {
  assert.equal(escapeXml(`https://example.com/a?x=1&y='2'&z="<3>"`), 'https://example.com/a?x=1&amp;y=&apos;2&apos;&amp;z=&quot;&lt;3&gt;&quot;');
});

test('escapeXml removes characters XML 1.0 forbids', () => {
  assert.equal(escapeXml('a\u0000b\u0008c\td'), 'abc\td');
  assert.equal(escapeXml('caf\u{e9} \u{1F600}'), 'caf\u{e9} \u{1F600}');
});

test('w3cDate formats HTTP dates as W3C datetimes', () => {
  assert.equal(w3cDate('Tue, 15 Dec 2026 08:30:00 GMT'), '2026-12-15T08:30:00+00:00');
  assert.equal(w3cDate(new Date(Date.UTC(2026, 0, 2, 3, 4, 5))), '2026-01-02T03:04:05+00:00');
  assert.equal(w3cDate('not a date'), null);
  assert.equal(w3cDate(null), null);
});

test('formatPriority keeps one decimal and rejects out-of-range values', () => {
  assert.equal(formatPriority('0.8'), '0.8');
  assert.equal(formatPriority(1), '1.0');
  assert.throws(() => formatPriority('1.5'), /between 0.0 and 1.0/);
});

test('urlsetXml produces the protocol layout', () => {
  const xml = urlsetXml([
    { loc: 'https://example.com/', lastmod: '2026-12-15T08:30:00+00:00', changefreq: 'weekly', priority: 1 },
    { loc: 'https://example.com/search?q=a&page=2' },
  ]);
  assert.equal(
    xml,
    [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
      '  <url>',
      '    <loc>https://example.com/</loc>',
      '    <lastmod>2026-12-15T08:30:00+00:00</lastmod>',
      '    <changefreq>weekly</changefreq>',
      '    <priority>1.0</priority>',
      '  </url>',
      '  <url>',
      '    <loc>https://example.com/search?q=a&amp;page=2</loc>',
      '  </url>',
      '</urlset>',
      '',
    ].join('\n'),
  );
});

test('a small site fits in one file with no index', () => {
  const result = buildSitemaps([{ loc: 'https://example.com/' }], { filename: 'sitemap.xml' });
  assert.equal(result.index, null);
  assert.equal(result.files.length, 1);
  assert.equal(result.files[0].name, 'sitemap.xml');
  assert.equal(result.files[0].count, 1);
  assert.equal(result.files[0].bytes, Buffer.byteLength(result.files[0].xml));
});

test('splits by URL count and writes an index', () => {
  const entries = Array.from({ length: 7 }, (_, i) => ({ loc: `https://example.com/p/${i}` }));
  const result = buildSitemaps(entries, { baseUrl: 'https://example.com/', maxUrls: 3, lastmod: new Date('2026-12-16T00:00:00Z') });
  assert.deepEqual(result.files.map((f) => [f.name, f.count]), [['sitemap-1.xml', 3], ['sitemap-2.xml', 3], ['sitemap-3.xml', 1]]);
  assert.equal(result.index.name, 'sitemap.xml');
  assert.match(result.index.xml, /<sitemapindex xmlns="http:\/\/www.sitemaps.org\/schemas\/sitemap\/0.9">/);
  assert.match(result.index.xml, /<loc>https:\/\/example.com\/sitemap-3.xml<\/loc>\n    <lastmod>2026-12-16T00:00:00\+00:00<\/lastmod>/);
  assert.equal((result.index.xml.match(/<sitemap>/g) || []).length, 3);
});

test('splits by byte size, never exceeding the limit', () => {
  const entries = Array.from({ length: 50 }, (_, i) => ({ loc: `https://example.com/a-fairly-long-path/number-${i}` }));
  const maxBytes = 1000;
  const result = buildSitemaps(entries, { baseUrl: 'https://example.com/sitemaps/', maxBytes });
  assert.ok(result.files.length > 1);
  for (const file of result.files) assert.ok(Buffer.byteLength(file.xml) <= maxBytes, `${file.name} is ${file.bytes} bytes`);
  assert.equal(result.files.reduce((n, f) => n + f.count, 0), 50);
  assert.match(result.index.xml, /<loc>https:\/\/example.com\/sitemaps\/sitemap-1.xml<\/loc>/);
});

test('the default limits are the protocol maximums', () => {
  const entries = Array.from({ length: 50001 }, (_, i) => ({ loc: `https://example.com/${i}` }));
  const result = buildSitemaps(entries, { baseUrl: 'https://example.com/' });
  assert.deepEqual(result.files.map((f) => f.count), [50000, 1]);
  assert.throws(() => buildSitemaps(entries, { maxUrls: 60000 }), /protocol limit/);
});

test('an index needs a base URL', () => {
  const entries = [{ loc: 'https://example.com/a' }, { loc: 'https://example.com/b' }];
  assert.throws(() => buildSitemaps(entries, { maxUrls: 1 }), /baseUrl is required/);
});

test('partName numbers the parts', () => {
  assert.equal(partName('sitemap.xml', 2), 'sitemap-2.xml');
  assert.equal(partName('pages', 1), 'pages-1');
});
