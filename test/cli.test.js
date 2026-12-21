import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { main, parseCli, reasonGroup } from '../src/cli.js';
import { startServer } from './helpers.js';

const BIN = fileURLToPath(new URL('../bin/sitemap-generator-cli.js', import.meta.url));
const page = (body, head = '') => `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;

let site;
let dir;

before(async () => {
  site = await startServer((base) => ({
    '/robots.txt': { headers: { 'content-type': 'text/plain' }, body: 'User-agent: *\nDisallow: /admin\n' },
    '/': { headers: { 'last-modified': 'Mon, 14 Dec 2026 09:00:00 GMT' }, body: page('<a href="/a">a</a><a href="/b">b</a><a href="/c?x=1&y=2">c</a><a href="/admin">admin</a><a href="/hidden">h</a>') },
    '/a': { body: page('a') },
    '/b': { body: page('b') },
    '/c?x=1&y=2': { body: page('c') },
    '/admin': { body: page('admin') },
    '/hidden': { body: page('h', '<meta name="robots" content="noindex">') },
    '/served-sitemap.xml': { headers: { 'content-type': 'application/xml' }, body: `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${base}/a</loc></url></urlset>` },
  }));
  dir = mkdtempSync(join(tmpdir(), 'sitemap-cli-'));
});

after(async () => {
  await site.close();
  rmSync(dir, { recursive: true, force: true });
});

function capture() {
  const io = { out: '', err: '' };
  io.stdout = { write: (s) => (io.out += s) };
  io.stderr = { write: (s) => (io.err += s) };
  return io;
}

test('crawls, writes a valid sitemap and prints a summary', async () => {
  const output = join(dir, 'crawl', 'sitemap.xml');
  const io = capture();
  const code = await main([site.base, '-r', '0', '-o', output, '--lastmod', '--changefreq', 'weekly', '--priority', '0.5'], io);
  assert.equal(code, 0, io.err);
  const xml = readFileSync(output, 'utf8');
  assert.equal((xml.match(/<url>/g) || []).length, 4);
  assert.match(xml, /<loc>http:\/\/127\.0\.0\.1:\d+\/c\?x=1&amp;y=2<\/loc>/);
  assert.match(xml, /<lastmod>2026-12-14T09:00:00\+00:00<\/lastmod>\n    <changefreq>weekly<\/changefreq>\n    <priority>0\.5<\/priority>/);
  assert.match(io.out, /^Crawled http:\/\/127\.0\.0\.1:\d+\/ in [\d.]+s: 5 pages fetched\nIncluded 4 URLs, excluded 2:\n {6}1 {2}(noindex|blocked by robots\.txt)\n/);
  assert.match(io.out, /Wrote .*sitemap\.xml \(4 URLs, [\d.]+ (B|KB)\)\nValidation passed\n$/);
});

test('--max-urls splits into parts and an index', async () => {
  const output = join(dir, 'split', 'sitemap.xml');
  const io = capture();
  const code = await main([site.base, '-r', '0', '-o', output, '--max-urls', '3', '--base-url', 'https://cdn.example.com/maps/'], io);
  assert.equal(code, 0, io.err);
  assert.deepEqual(readdirSync(join(dir, 'split')).sort(), ['sitemap-1.xml', 'sitemap-2.xml', 'sitemap.xml']);
  const index = readFileSync(output, 'utf8');
  assert.match(index, /<sitemapindex/);
  assert.match(index, /<loc>https:\/\/cdn\.example\.com\/maps\/sitemap-2\.xml<\/loc>/);
  assert.match(io.out, /Wrote .*sitemap\.xml \(sitemap index of 2 files/);
});

test('-o - prints the sitemap to stdout and the summary to stderr', async () => {
  const io = capture();
  const code = await main([site.base, '-r', '0', '-o', '-'], io);
  assert.equal(code, 0);
  assert.match(io.out, /^<\?xml version="1.0" encoding="UTF-8"\?>\n<urlset/);
  assert.match(io.err, /Built sitemap to stdout \(4 URLs/);
});

test('--json prints a machine-readable summary', async () => {
  const io = capture();
  const code = await main([site.base, '-r', '0', '-o', join(dir, 'json.xml'), '--json', '--robots-hint'], io);
  assert.equal(code, 0);
  const summary = JSON.parse(io.out);
  assert.equal(summary.ok, true);
  assert.equal(summary.stats.included, 4);
  assert.equal(summary.files[0].type, 'urlset');
  assert.deepEqual(summary.robotsHint, { robotsUrl: `${site.base}/robots.txt`, line: `Sitemap: ${site.base}/json.xml`, listed: false });
  assert.deepEqual(summary.excluded.map((e) => e.reason).sort(), ['blocked by robots.txt', 'noindex']);
});

test('builds from a URL list, with and without --verify', async () => {
  const list = join(dir, 'urls.txt');
  writeFileSync(list, `# pages\n${site.base}/\n${site.base}/a?utm_source=x\n${site.base}/admin\n${site.base}/hidden\nnot-a-url\n`);

  const plain = capture();
  assert.equal(await main(['--urls', list, '-o', join(dir, 'list.xml')], plain), 0, plain.err);
  assert.match(plain.err, /line 6: Not an absolute http\(s\) URL: not-a-url/);
  assert.match(plain.out, /^Read 4 URLs from .*urls\.txt\nIncluded 3 URLs, excluded 1:\n {6}1 {2}blocked by robots\.txt/);
  assert.equal(plain.out.includes('fetched'), false);

  const verified = capture();
  assert.equal(await main(['--urls', list, '--verify', '-r', '0', '-o', join(dir, 'verified.xml')], verified), 0);
  assert.match(verified.out, /Read 4 URLs from .*, fetched 3\nIncluded 2 URLs, excluded 2/);
});

test('--robots-hint suggests the Sitemap line', async () => {
  const io = capture();
  await main([site.base, '-r', '0', '-o', join(dir, 'hint', 'sitemap.xml'), '--robots-hint'], io);
  assert.match(io.out, new RegExp(`Add this line to ${site.base}/robots.txt:\\n  Sitemap: ${site.base}/sitemap.xml\\n$`));
});

test('exit code 1 when nothing can be listed', async () => {
  const io = capture();
  const code = await main([`${site.base}/hidden`, '-r', '0', '-o', join(dir, 'none.xml')], io);
  assert.equal(code, 1);
  assert.match(io.out, /No URLs to list, nothing written\./);
  assert.equal(existsSync(join(dir, 'none.xml')), false);
});

test('validate reports problems with line numbers and exit codes', async () => {
  const good = join(dir, 'good.xml');
  writeFileSync(good, '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n<url><loc>https://example.com/</loc></url>\n</urlset>\n');
  const ok = capture();
  assert.equal(await main(['validate', good], ok), 0);
  assert.match(ok.out, /good\.xml: urlset with 1 URL, \d+ B\nValid \(0 errors, 0 warnings\)\n$/);

  const bad = join(dir, 'bad.xml');
  writeFileSync(bad, '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n<url><loc>https://example.com/?a=1&b=2</loc></url>\n</urlset>\n');
  const io = capture();
  assert.equal(await main(['validate', bad], io), 1);
  assert.match(io.out, /  error   line 3: Unescaped "&" \(use &amp;\)\nInvalid \(1 error, 0 warnings\)/);

  const gz = join(dir, 'good.xml.gz');
  writeFileSync(gz, gzipSync(readFileSync(good)));
  assert.equal(await main(['validate', gz], capture()), 0);

  const json = capture();
  await main(['validate', bad, '--json'], json);
  assert.equal(JSON.parse(json.out).errors.length, 1);
});

test('validate can fetch a live sitemap', async () => {
  const io = capture();
  assert.equal(await main(['validate', `${site.base}/served-sitemap.xml`], io), 0);
  assert.match(io.out, /urlset with 1 URL/);
  const missing = capture();
  assert.equal(await main(['validate', `${site.base}/nope.xml`], missing), 2);
  assert.match(missing.err, /answered HTTP 404/);
});

test('usage errors exit with code 2', async () => {
  const cases = [
    [],
    ['a', 'b'],
    ['--urls', 'x.txt', 'https://example.com'],
    ['https://example.com', '--verify'],
    ['https://example.com', '--changefreq', 'often'],
    ['https://example.com', '--priority', '3'],
    ['https://example.com', '--max-urls', '60000'],
    ['https://example.com', '--base-url', 'not a url'],
    ['https://example.com', '-o', '-', '--json'],
    ['ftp://example.com'],
    ['validate'],
    ['--urls', join(dir, 'does-not-exist.txt')],
    ['--wat'],
  ];
  for (const args of cases) {
    const io = capture();
    assert.equal(await main(args, io), 2, args.join(' '));
    assert.match(io.err, /^error: /m);
  }
});

test('parseCli defaults and reasonGroup', () => {
  const o = parseCli(['example.com']);
  assert.equal(o.url, 'https://example.com/');
  assert.equal(o.output, 'sitemap.xml');
  assert.equal(o.maxUrls, 50000);
  assert.equal(o.respectRobots, true);
  assert.match(o.userAgent, /^sitemap-generator-cli\/1\.0 \(\+https:\/\/github\.com\/asimcreative\/sitemap-generator-cli\)$/);
  assert.equal(reasonGroup('canonical is https://x/'), 'canonical points elsewhere');
  assert.equal(reasonGroup('redirects to https://x/'), 'redirect');
  assert.equal(reasonGroup('HTTP 404'), 'HTTP 404');
});

test('help, version and the bin script', async () => {
  const io = capture();
  assert.equal(await main(['--help'], io), 0);
  assert.match(io.out, /sitemap-generator-cli validate <file\|url>/);
  const v = capture();
  await main(['-v'], v);
  assert.equal(v.out, '1.0.2\n');

  const result = await new Promise((resolve) => {
    execFile(process.execPath, [BIN, site.base, '-r', '0', '-o', '-'], (error, stdout) => resolve({ code: error ? error.code : 0, stdout }));
  });
  assert.equal(result.code, 0);
  assert.match(result.stdout, /<urlset xmlns=/);
});
