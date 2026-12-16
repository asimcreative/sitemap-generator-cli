// HTTP layer on top of the global fetch: manual redirects (so the final URL
// is known), a timeout per request and retries for flaky servers.

export const DEFAULT_USER_AGENT =
  'sitemap-generator-cli/1.0 (+https://github.com/asimcreative/sitemap-generator-cli)';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const FATAL_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH']);

export function describeError(err, timeout) {
  if (err?.name === 'TimeoutError' || err?.name === 'AbortError') return `Timeout after ${timeout} ms`;
  const cause = err?.cause;
  if (cause?.code === 'ENOTFOUND') return `DNS lookup failed (${cause.hostname || 'host not found'})`;
  if (cause?.code === 'ECONNREFUSED') return 'Connection refused';
  if (cause?.code) return `${cause.code}${cause.message ? `: ${cause.message}` : ''}`;
  return err?.message || String(err);
}

async function discard(res) {
  try {
    await res.body?.cancel();
  } catch {
    // Not needed.
  }
}

async function readText(res, maxBytes) {
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    size += value.byteLength;
    if (size >= maxBytes) {
      await reader.cancel().catch(() => {});
      break;
    }
  }
  return Buffer.concat(chunks).toString('utf8');
}

export function isHtml(contentType) {
  return /\b(text\/html|application\/xhtml\+xml)\b/i.test(contentType || '');
}

export function createHttp({
  userAgent = DEFAULT_USER_AGENT,
  timeout = 15000,
  retries = 1,
  retryDelay = 500,
  maxRedirects = 10,
  headers = {},
  maxBodyBytes = 10 * 1024 * 1024,
} = {}) {
  const baseHeaders = { 'user-agent': userAgent, ...headers };

  async function send(url, method, accept) {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch(url, {
          method,
          redirect: 'manual',
          headers: { accept, ...baseHeaders },
          signal: AbortSignal.timeout(timeout),
        });
        if ((res.status === 429 || res.status >= 500) && attempt < retries) {
          const hinted = Number(res.headers.get('retry-after'));
          await discard(res);
          await sleep(Math.min(Number.isFinite(hinted) && hinted > 0 ? hinted * 1000 : retryDelay * (attempt + 1), 30000));
          continue;
        }
        return res;
      } catch (err) {
        if (attempt < retries && !FATAL_CODES.has(err?.cause?.code)) {
          await sleep(retryDelay * (attempt + 1));
          continue;
        }
        throw err;
      }
    }
  }

  async function follow(url, method, accept) {
    const chain = [];
    let current = url;
    for (;;) {
      const res = await send(current, method, accept);
      const location = res.headers.get('location');
      if (res.status >= 300 && res.status < 400 && location) {
        await discard(res);
        const next = new URL(location, current);
        next.hash = '';
        chain.push({ url: current, status: res.status });
        if (next.href === url || chain.some((hop) => hop.url === next.href)) throw new Error('Redirect loop');
        if (chain.length >= maxRedirects) throw new Error(`More than ${maxRedirects} redirects`);
        current = next.href;
        continue;
      }
      return { res, finalUrl: current, chain };
    }
  }

  /**
   * GETs a page. Resolves to
   *   { url, status, finalUrl, chain, contentType, lastModified, xRobotsTag, link, html? }
   * or { url, status: null, error } when no response arrived.
   */
  async function fetchPage(url) {
    try {
      const { res, finalUrl, chain } = await follow(url, 'GET', 'text/html,application/xhtml+xml;q=0.9,*/*;q=0.5');
      const page = {
        url,
        status: res.status,
        finalUrl,
        chain,
        contentType: res.headers.get('content-type') || '',
        lastModified: res.headers.get('last-modified'),
        xRobotsTag: res.headers.get('x-robots-tag'),
        link: res.headers.get('link'),
      };
      if (res.status >= 200 && res.status < 300 && isHtml(page.contentType)) {
        page.html = await readText(res, maxBodyBytes);
      } else {
        await discard(res);
      }
      return page;
    } catch (err) {
      return { url, status: null, finalUrl: url, chain: [], error: describeError(err, timeout) };
    }
  }

  async function fetchText(url) {
    const { res } = await follow(url, 'GET', 'text/plain,application/xml;q=0.9,*/*;q=0.5');
    if (res.status >= 300) {
      await discard(res);
      return { status: res.status, text: '' };
    }
    return { status: res.status, text: await readText(res, maxBodyBytes * 6) };
  }

  return { fetchPage, fetchText };
}
