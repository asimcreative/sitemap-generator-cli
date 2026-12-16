import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createHttp, DEFAULT_USER_AGENT } from '../src/http.js';
import { startServer } from './helpers.js';

let server;
let attempts = 0;

before(async () => {
  server = await startServer((base) => ({
    '/page': { headers: { 'last-modified': 'Tue, 15 Dec 2026 08:30:00 GMT', 'x-robots-tag': 'noindex' }, body: '<a href="/x">x</a>' },
    '/old': { status: 301, headers: { location: '/mid' } },
    '/mid': { status: 302, headers: { location: `${base}/page` } },
    '/loop': { status: 302, headers: { location: '/loop' } },
    '/pdf': { headers: { 'content-type': 'application/pdf' }, body: '%PDF' },
    '/busy': (req, res) => {
      attempts++;
      res.writeHead(attempts < 2 ? 503 : 200, { 'content-type': 'text/html' });
      res.end('ok');
    },
    '/hang': () => {},
  }));
});

after(() => server.close());

test('fetchPage returns HTML, headers and the User-Agent is sent', async () => {
  const page = await createHttp({ retries: 0 }).fetchPage(`${server.base}/page`);
  assert.equal(page.status, 200);
  assert.equal(page.html, '<a href="/x">x</a>');
  assert.equal(page.lastModified, 'Tue, 15 Dec 2026 08:30:00 GMT');
  assert.equal(page.xRobotsTag, 'noindex');
  assert.equal(server.requests('/page').at(-1).headers['user-agent'], DEFAULT_USER_AGENT);
});

test('follows redirects and reports the final URL', async () => {
  const page = await createHttp({ retries: 0 }).fetchPage(`${server.base}/old`);
  assert.equal(page.finalUrl, `${server.base}/page`);
  assert.deepEqual(page.chain.map((h) => h.status), [301, 302]);
});

test('redirect loops, timeouts and 404s', async () => {
  const http = createHttp({ retries: 0, timeout: 150 });
  assert.equal((await http.fetchPage(`${server.base}/loop`)).error, 'Redirect loop');
  assert.equal((await http.fetchPage(`${server.base}/hang`)).error, 'Timeout after 150 ms');
  const missing = await http.fetchPage(`${server.base}/missing`);
  assert.equal(missing.status, 404);
  assert.equal(missing.html, undefined);
});

test('non-HTML bodies are not read', async () => {
  const page = await createHttp({ retries: 0 }).fetchPage(`${server.base}/pdf`);
  assert.equal(page.status, 200);
  assert.equal(page.html, undefined);
});

test('retries 5xx responses', async () => {
  const page = await createHttp({ retries: 1, retryDelay: 10 }).fetchPage(`${server.base}/busy`);
  assert.equal(page.status, 200);
  assert.equal(attempts, 2);
});

test('describeError gives short single-line messages', async () => {
  const { describeError } = await import('../src/http.js');
  const wrap = (cause) => Object.assign(new TypeError('fetch failed'), { cause });
  assert.equal(describeError(Object.assign(new Error('aborted'), { name: 'TimeoutError' }), 300), 'Timeout after 300 ms');
  assert.equal(describeError(wrap(new AggregateError([Object.assign(new Error('connect ECONNREFUSED'), { code: 'ECONNREFUSED' })]))), 'Connection refused');
  assert.equal(describeError(wrap(Object.assign(new Error('wrong version number\nmore'), { code: 'ERR_SSL_WRONG_VERSION_NUMBER' }))), 'TLS handshake failed (is the site served over plain http?)');
  assert.equal(describeError(wrap(Object.assign(new Error('x\ny'), { code: 'EPROTO' }))), 'EPROTO: x');
});
