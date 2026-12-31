import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateSitemap, parseXml } from '../src/validate.js';
import { buildSitemaps, urlsetXml } from '../src/sitemap.js';

const NS = 'http://www.sitemaps.org/schemas/sitemap/0.9';
const wrap = (body, root = 'urlset') => `<?xml version="1.0" encoding="UTF-8"?>\n<${root} xmlns="${NS}">\n${body}\n</${root}>\n`;
const messages = (r) => r.errors.map((e) => e.message);

test('accepts what the builder writes, including an index', () => {
  const entries = Array.from({ length: 5 }, (_, i) => ({ loc: `https://example.com/p?id=${i}&x=<y>`, lastmod: '2026-12-15T08:30:00+00:00', changefreq: 'daily', priority: 0.5 }));
  const { files, index } = buildSitemaps(entries, { baseUrl: 'https://example.com/', maxUrls: 2 });
  for (const file of files) {
    const r = validateSitemap(file.xml, { location: `https://example.com/${file.name}` });
    assert.deepEqual(r.errors, [], file.name);
    assert.deepEqual(r.warnings, [], file.name);
    assert.equal(r.type, 'urlset');
  }
  const r = validateSitemap(index.xml);
  assert.equal(r.valid, true);
  assert.equal(r.type, 'sitemapindex');
  assert.equal(r.count, 3);
});

test('reports unescaped ampersands and broken nesting with line numbers', () => {
  const r = validateSitemap(wrap('  <url>\n    <loc>https://example.com/?a=1&b=2</loc>\n  </url>\n  <url><loc>https://example.com/x</url>'));
  assert.equal(r.valid, false);
  assert.deepEqual(r.errors[0], { line: 4, message: 'Unescaped "&" (use &amp;)' });
  assert.ok(messages(r).some((m) => m.includes('Closing tag </url> does not match <loc>')));
});

test('reports character references that XML does not allow instead of crashing', () => {
  const r = validateSitemap(wrap('<url><loc>https://example.com/&#x110000;</loc></url>\n<url><loc>https://example.com/&#1;</loc></url>'));
  assert.equal(r.valid, false);
  assert.deepEqual(r.errors, [
    { line: 3, message: 'Invalid character reference: &#x110000;' },
    { line: 4, message: 'Invalid character reference: &#1;' },
  ]);
});

test('decodes each entity once', () => {
  const r = validateSitemap(wrap('<url><loc>https://example.com/?q=&#38;lt;</loc></url>\n<url><loc>https://example.com/?q=&#x3C;</loc></url>'));
  assert.deepEqual(r.warnings, []);
});

test('checks namespace, root element and encoding', () => {
  assert.match(messages(validateSitemap('<?xml version="1.0"?><urlset><url><loc>https://e.com/</loc></url></urlset>'))[0], /xmlns=/);
  assert.match(messages(validateSitemap(`<?xml version="1.0"?><feed xmlns="${NS}"/>`))[0], /Root element must be <urlset> or <sitemapindex>/);
  assert.match(messages(validateSitemap(`<?xml version="1.0" encoding="ISO-8859-1"?><urlset xmlns="${NS}"></urlset>`))[0], /Encoding must be UTF-8/);
  const noDecl = validateSitemap(`<urlset xmlns="${NS}"><url><loc>https://e.com/</loc></url></urlset>`);
  assert.equal(noDecl.valid, true);
  assert.match(noDecl.warnings[0].message, /Missing <\?xml/);
});

test('checks loc, lastmod, changefreq and priority values', () => {
  const r = validateSitemap(
    wrap(`
  <url><loc>/relative</loc></url>
  <url><loc>ftp://example.com/file</loc></url>
  <url><loc>https://example.com/has space</loc></url>
  <url><loc>https://example.com/${'a'.repeat(2050)}</loc></url>
  <url><loc>https://example.com/ok</loc><lastmod>15/12/2026</lastmod><changefreq>sometimes</changefreq><priority>1.2</priority></url>
  <url><loc>https://example.com/ok2</loc><lastmod>2026-12-15</lastmod><priority>0.25</priority></url>
  <url><lastmod>2026-12</lastmod></url>`),
  );
  assert.deepEqual(messages(r), [
    '<loc> is not an absolute URL: /relative',
    '<loc> must use http or https: ftp://example.com/file',
    '<loc> contains whitespace: https://example.com/has space',
    '<loc> must be shorter than 2048 characters',
    '<lastmod> is not a W3C datetime: 15/12/2026',
    '<changefreq> must be one of always, hourly, daily, weekly, monthly, yearly, never: sometimes',
    '<priority> must be between 0.0 and 1.0: 1.2',
    'Missing <loc>',
  ]);
});

test('warns about duplicates and URLs outside the sitemap folder', () => {
  const r = validateSitemap(wrap('<url><loc>https://example.com/blog/a</loc></url><url><loc>https://example.com/blog/a</loc></url><url><loc>https://example.com/shop/b</loc></url>'), {
    location: 'https://example.com/blog/sitemap.xml',
  });
  assert.equal(r.valid, true);
  assert.deepEqual(
    r.warnings.map((w) => w.message.split(':')[0]),
    ['Duplicate <loc> (first on line 3)', '<loc> is outside https'],
  );
});

test('allows extension elements with a prefix but not unknown plain ones', () => {
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="${NS}" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">
  <url><loc>https://example.com/</loc><image:image><image:loc>https://example.com/a.jpg</image:loc></image:image><title>x</title></url>
</urlset>`;
  assert.deepEqual(messages(validateSitemap(xml)), ['Unexpected <title> inside <url>']);
});

test('enforces the 50,000 entry and 50 MB limits', () => {
  const big = urlsetXml(Array.from({ length: 50001 }, (_, i) => ({ loc: `https://example.com/${i}` })));
  assert.ok(messages(validateSitemap(big)).includes('50001 entries; the limit is 50000 per file'));
  const huge = wrap(`<url><loc>https://example.com/</loc></url><!-- ${'x'.repeat(52428800)} -->`);
  assert.match(messages(validateSitemap(huge))[0], /limit is 52428800 bytes/);
});

test('parseXml handles comments, CDATA, self-closing tags and stray text', () => {
  const { root, errors } = parseXml('<?xml version="1.0"?><!-- c --><a x="1"><b/><c><![CDATA[1 < 2 & 3]]></c></a>junk');
  assert.equal(root.name, 'a');
  assert.equal(root.attrs.x, '1');
  assert.equal(root.children[1].text, '1 < 2 & 3');
  assert.deepEqual(errors.map((e) => e.message), ['Text outside the root element']);
});
