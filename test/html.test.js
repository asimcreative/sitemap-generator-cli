import { test } from 'node:test';
import assert from 'node:assert/strict';
import { extractPageInfo, parseRobotsDirectives, canonicalFromLinkHeader } from '../src/html.js';

const page = 'https://example.com/blog/post';

test('collects a and area links, ignoring comments and script text', () => {
  const html = `
    <a href="/one">1</a><AREA HREF="/map">
    <!-- <a href="/hidden"> -->
    <script>var s = '<a href="/js">';</script>
    <a title="x > y" href='two'>2</a><a name="anchor">no href</a>`;
  assert.deepEqual(extractPageInfo(html, page).links, ['/one', '/map', 'two']);
});

test('finds the canonical URL and base href', () => {
  const info = extractPageInfo(
    '<head><base href="https://example.com/en/"><link rel="alternate" href="/x"><link rel="canonical" href=" /blog/post?a=1&amp;b=2 "><link rel="canonical" href="/second"></head>',
    page,
  );
  assert.equal(info.canonical, '/blog/post?a=1&b=2');
  assert.equal(info.base, 'https://example.com/en/');
});

test('reads meta robots for robots and our own agent only', () => {
  const agents = ['sitemap-generator-cli'];
  assert.deepEqual(extractPageInfo('<meta name="robots" content="noindex, follow">', page, { agents }).robots, { noindex: true, nofollow: false });
  assert.deepEqual(extractPageInfo('<meta name="ROBOTS" content="NONE">', page, { agents }).robots, { noindex: true, nofollow: true });
  assert.deepEqual(extractPageInfo('<meta name="googlebot" content="noindex">', page, { agents }).robots, { noindex: false, nofollow: false });
  assert.deepEqual(extractPageInfo('<meta name="sitemap-generator-cli" content="nofollow">', page, { agents }).robots, { noindex: false, nofollow: true });
});

test('parses X-Robots-Tag values with user agent prefixes', () => {
  const agents = ['sitemap-generator-cli'];
  assert.deepEqual(parseRobotsDirectives('noindex', agents), { noindex: true, nofollow: false });
  assert.deepEqual(parseRobotsDirectives('googlebot: noindex', agents), { noindex: false, nofollow: false });
  assert.deepEqual(parseRobotsDirectives('googlebot: noindex, sitemap-generator-cli: nofollow', agents), { noindex: false, nofollow: true });
  assert.deepEqual(parseRobotsDirectives('max-snippet: 20, noindex', agents), { noindex: true, nofollow: false });
  assert.deepEqual(parseRobotsDirectives('', agents), { noindex: false, nofollow: false });
});

test('reads rel=canonical from a Link header', () => {
  assert.equal(canonicalFromLinkHeader('<https://example.com/doc.pdf>; rel="canonical"'), 'https://example.com/doc.pdf');
  assert.equal(canonicalFromLinkHeader('<https://cdn.example.com/a.css>; rel=preload, <https://example.com/a>; rel=canonical'), 'https://example.com/a');
  assert.equal(canonicalFromLinkHeader('<https://example.com/next>; rel="next"'), null);
  assert.equal(canonicalFromLinkHeader(null), null);
});
