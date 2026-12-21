import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { crawlSite, verifyUrls, listUrls } from '../src/crawler.js';
import { startServer } from './helpers.js';

let site;
const page = (body, head = '') => `<!doctype html><html><head><title>t</title>${head}</head><body>${body}</body></html>`;

before(async () => {
  site = await startServer((base) => ({
    '/robots.txt': { headers: { 'content-type': 'text/plain' }, body: 'User-agent: *\nDisallow: /private\n\nSitemap: ' + base + '/sitemap.xml\n' },
    '/': {
      body: page(`
        <a href="/about">About</a>
        <a href="/about?utm_source=newsletter&utm_medium=email">About (tracked)</a>
        <a href="/about#team">About team</a>
        <a href="/blog/">Blog</a>
        <a href="/old">Old</a>
        <a href="/noindex">Hidden</a>
        <a href="/header-noindex">Hidden by header</a>
        <a href="/duplicate">Duplicate</a>
        <a href="/syndicated">Syndicated</a>
        <a href="/private/area">Private</a>
        <a href="/missing">Missing</a>
        <a href="/brochure.pdf">PDF</a>
        <a href="/nofollow">Nofollow</a>
        <a href="/products?sort=price&page=2">Sorted</a>
        <a href="/tag/news">Tag</a>
        <a href="https://other.example.com/">External</a>
        <a href="mailto:hello@example.com">Mail</a>`),
    },
    '/about': { headers: { 'last-modified': 'Mon, 14 Dec 2026 09:00:00 GMT' }, body: page('<a href="/">Home</a>', `<link rel="canonical" href="${base}/about">`) },
    '/blog/': { body: page('<a href="post-1">Post</a>') },
    '/blog/post-1': { headers: { 'last-modified': 'Tue, 15 Dec 2026 08:30:00 GMT' }, body: page('<p>post</p>') },
    '/old': { status: 301, headers: { location: '/new' } },
    '/new': { body: page('<p>new</p>') },
    '/noindex': { body: page('<a href="/found-via-noindex">x</a>', '<meta name="robots" content="noindex, follow">') },
    '/found-via-noindex': { body: page('<p>reachable</p>') },
    '/header-noindex': { headers: { 'x-robots-tag': 'noindex' }, body: page('<p>x</p>') },
    '/duplicate': { body: page('<p>dup</p>', '<link rel="canonical" href="/canonical-only">') },
    '/canonical-only': { body: page('<p>the real one</p>') },
    '/syndicated': { body: page('<p>copy</p>', '<link rel="canonical" href="https://original.example.com/article">') },
    '/private/area': { body: page('<p>secret</p>') },
    '/brochure.pdf': { headers: { 'content-type': 'application/pdf' }, body: '%PDF' },
    '/nofollow': { body: page('<a href="/only-from-nofollow">x</a>', '<meta name="robots" content="nofollow">') },
    '/only-from-nofollow': { body: page('<p>never reached</p>') },
    '/products?page=2': { body: page('<p>products page 2</p>') },
    '/tag/news': { body: page('<p>tag</p>') },
  }));
});

after(() => site.close());

const fast = { retries: 0, timeout: 3000 };
const paths = (list, key) => list.map((e) => e[key].replace(site.base, ''));

test('lists only indexable canonical HTML pages', async () => {
  const result = await crawlSite({ url: site.base, ...fast, stripParams: ['sort'], exclude: ['/tag/'] });
  assert.deepEqual(paths(result.entries, 'loc'), [
    '/',
    '/about',
    '/blog/',
    '/blog/post-1',
    '/canonical-only',
    '/found-via-noindex',
    '/new',
    '/nofollow',
    '/products?page=2',
  ]);
});

test('explains every excluded URL', async () => {
  const result = await crawlSite({ url: site.base, ...fast, stripParams: ['sort'], exclude: ['/tag/'] });
  const reasons = Object.fromEntries(result.excluded.map((e) => [e.url.replace(site.base, ''), e.reason.replace(site.base, '')]));
  assert.deepEqual(reasons, {
    '/brochure.pdf': 'not HTML (application/pdf)',
    '/duplicate': 'canonical is /canonical-only',
    '/header-noindex': 'noindex',
    '/missing': 'HTTP 404',
    '/noindex': 'noindex',
    '/old': 'redirects to /new',
    '/private/area': 'blocked by robots.txt',
    '/syndicated': 'canonical points to another site: https://original.example.com/article',
    '/tag/news': 'matches --exclude',
  });
  assert.equal(site.requests('/private/area').length, 0, 'robots.txt is obeyed');
  assert.equal(site.requests('/only-from-nofollow').length, 0, 'nofollow pages are not followed');
});

test('--exclude also applies to the target of a redirect', async () => {
  const shop = await startServer(() => ({
    '/robots.txt': { status: 404 },
    '/': { body: page('<a href="/account">My account</a><a href="/shop">Shop</a>') },
    '/account': { status: 302, headers: { location: '/login?next=/account' } },
    '/login': { body: page('<a href="/lost-password">Lost password</a>') },
    '/lost-password': { body: page('<p>reset</p>') },
    '/shop': { body: page('<p>shop</p>') },
  }));
  try {
    const crawled = await crawlSite({ url: shop.base, ...fast, exclude: ['/login'] });
    assert.deepEqual(crawled.entries.map((e) => e.loc), [`${shop.base}/`, `${shop.base}/shop`]);
    assert.deepEqual(crawled.excluded, [
      { url: `${shop.base}/account`, reason: `redirects to ${shop.base}/login?next=/account` },
      { url: `${shop.base}/login?next=/account`, reason: 'matches --exclude' },
    ]);

    const verified = await verifyUrls([`${shop.base}/account`, `${shop.base}/shop`], { ...fast, exclude: ['/login'] });
    assert.deepEqual(verified.entries.map((e) => e.loc), [`${shop.base}/shop`]);
  } finally {
    await shop.close();
  }
});

test('lastmod comes from Last-Modified when asked', async () => {
  const without = await crawlSite({ url: site.base, ...fast, maxDepth: 1 });
  assert.equal(without.entries.find((e) => e.loc.endsWith('/about')).lastmod, null);
  const result = await crawlSite({ url: site.base, ...fast, lastmod: true });
  const byPath = Object.fromEntries(result.entries.map((e) => [e.loc.replace(site.base, ''), e.lastmod]));
  assert.equal(byPath['/about'], '2026-12-14T09:00:00+00:00');
  assert.equal(byPath['/blog/post-1'], '2026-12-15T08:30:00+00:00');
  assert.equal(byPath['/'], null, 'no header, no lastmod');
});

test('maxDepth and maxPages limit the crawl', async () => {
  const shallow = await crawlSite({ url: site.base, ...fast, maxDepth: 1 });
  assert.equal(shallow.entries.some((e) => e.loc.endsWith('/blog/post-1')), false);
  const capped = await crawlSite({ url: site.base, ...fast, maxPages: 3 });
  assert.equal(capped.stats.truncated, true);
  assert.ok(capped.stats.fetched <= 3);
});

test('stripAllParams and ignoring robots.txt', async () => {
  const result = await crawlSite({ url: site.base, ...fast, stripAllParams: true, respectRobots: false, maxDepth: 1 });
  const locs = paths(result.entries, 'loc');
  assert.ok(locs.includes('/private/area'));
  assert.ok(!locs.some((l) => l.includes('?')));
  assert.equal(result.robots, null);
});

test('robots.txt that fails with 5xx blocks the crawl per RFC 9309', async () => {
  const down = await startServer(() => ({
    '/robots.txt': { status: 503 },
    '/': { body: page('<a href="/a">a</a>') },
  }));
  try {
    const result = await crawlSite({ url: down.base, ...fast });
    assert.equal(result.entries.length, 0);
    assert.match(result.warnings[0], /could not be fetched \(HTTP 503\)/);
    const forced = await crawlSite({ url: down.base, ...fast, respectRobots: false });
    assert.equal(forced.entries.length, 1, 'only / exists, /a is a 404');
  } finally {
    await down.close();
  }
});

test('a start URL that redirects to another origin is followed', async () => {
  const entry = await startServer(() => ({ '/': { status: 301, headers: { location: `${site.base}/blog/` } } }));
  try {
    const result = await crawlSite({ url: entry.base, ...fast });
    assert.equal(result.origin, site.base);
    assert.deepEqual(paths(result.entries, 'loc'), ['/blog/', '/blog/post-1']);
  } finally {
    await entry.close();
  }
});

test('verifyUrls checks a list without following links', async () => {
  const list = ['/', '/noindex', '/old', '/new', '/missing', '/duplicate'].map((p) => site.base + p);
  const result = await verifyUrls(list, { ...fast, lastmod: true });
  assert.deepEqual(paths(result.entries, 'loc'), ['/', '/new']);
  assert.equal(result.excluded.length, 4);
});

test('listUrls keeps the list and only drops robots.txt blocks', async () => {
  const list = ['/', '/private/area', '/missing'].map((p) => site.base + p);
  const before = site.log.length;
  const result = await listUrls(list, fast);
  assert.deepEqual(paths(result.entries, 'loc'), ['/', '/missing']);
  assert.deepEqual(result.excluded, [{ url: `${site.base}/private/area`, reason: 'blocked by robots.txt' }]);
  assert.deepEqual(site.log.slice(before).map((r) => r.url), ['/robots.txt'], 'only robots.txt is fetched');
});
