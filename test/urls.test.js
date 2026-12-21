import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNormalizer, paramMatcher, parseUrlList, normalizeStartUrl } from '../src/urls.js';

test('strips tracking parameters by default and keeps the rest', () => {
  const normalize = createNormalizer();
  assert.equal(
    normalize('/shop?utm_source=fb&utm_medium=cpc&page=2&fbclid=abc#reviews', 'https://example.com/'),
    'https://example.com/shop?page=2',
  );
  assert.equal(normalize('https://example.com/?gclid=1'), 'https://example.com/');
});

test('custom parameter globs are added to the defaults', () => {
  const normalize = createNormalizer({ stripParams: ['sort', 'filter_*'] });
  assert.equal(
    normalize('https://example.com/c?sort=price&filter_color=red&filter_size=m&utm_id=1&page=3'),
    'https://example.com/c?page=3',
  );
});

test('keepDefaults=false keeps tracking parameters', () => {
  const normalize = createNormalizer({ keepDefaults: false, stripParams: ['sid'] });
  assert.equal(normalize('https://example.com/?utm_source=x&sid=9'), 'https://example.com/?utm_source=x');
});

test('stripping a parameter leaves the encoding of the others alone', () => {
  const normalize = createNormalizer();
  const clean = 'https://example.com/s?tag=a,b&q=hello%20world&x=1+2';
  assert.equal(normalize(clean), clean);
  assert.equal(normalize('https://example.com/s?utm_source=fb&tag=a,b&q=hello%20world&x=1+2&gclid=z'), clean);
  assert.equal(normalize('https://example.com/s?utm%5Fsource=fb&page=2'), 'https://example.com/s?page=2', 'encoded names are matched too');
  assert.equal(normalize('https://example.com/s?utm_source=fb'), 'https://example.com/s');
});

test('percent-encoded bytes are upper-cased, so one page gives one URL', () => {
  const n = createNormalizer();
  const expected = 'https://example.com/%D8%A7%D8%B1%D8%AF%D9%88/?q=%C3%A9';
  assert.equal(n('https://example.com/\u0627\u0631\u062f\u0648/?q=\u00e9'), expected);
  assert.equal(n('https://example.com/%d8%a7%d8%b1%d8%af%d9%88/?q=%c3%a9'), expected);
});

test('stripAllParams drops the query string', () => {
  const normalize = createNormalizer({ stripAllParams: true });
  assert.equal(normalize('https://example.com/a?page=2&x=1'), 'https://example.com/a');
});

test('ignores non-web links and fragments', () => {
  const normalize = createNormalizer();
  for (const raw of ['', '#top', 'mailto:a@example.com', 'tel:123', 'javascript:void(0)', 'ftp://example.com/', 'http://exa mple.com']) {
    assert.equal(normalize(raw, 'https://example.com/'), null, raw);
  }
});

test('paramMatcher is case-insensitive and anchored', () => {
  assert.equal(paramMatcher('utm_*').test('UTM_Source'), true);
  assert.equal(paramMatcher('ref').test('referrer'), false);
  assert.equal(paramMatcher('a.b').test('axb'), false);
});

test('parseUrlList skips comments, reports bad lines and dedupes', () => {
  const text = '\uFEFF# client site\nhttps://example.com/\n\nhttps://example.com/about?utm_source=x\nhttps://example.com/about\n/relative\nhttps://exa mple.com/\n';
  const { urls, errors } = parseUrlList(text);
  assert.deepEqual(urls, ['https://example.com/', 'https://example.com/about']);
  assert.deepEqual(errors.map((e) => e.line), [6, 7]);
});

test('normalizeStartUrl adds https', () => {
  assert.equal(normalizeStartUrl('example.com'), 'https://example.com/');
  assert.throws(() => normalizeStartUrl('ftp://x'), /Only http and https/);
});
