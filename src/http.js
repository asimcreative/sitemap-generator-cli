// HTTP layer on top of the global fetch: manual redirects (so the final URL
// is known), a timeout per request and retries for flaky servers.

export const DEFAULT_USER_AGENT =
  'sitemap-generator-cli/1.0 (+https://github.com/asimcreative/sitemap-generator-cli)';

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const FATAL_CODES = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH']);

const TLS_MESSAGES = {
  CERT_HAS_EXPIRED: 'TLS certificate has expired',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'Self-signed TLS certificate',
  SELF_SIGNED_CERT_IN_CHAIN: 'Self-signed certificate in the TLS chain',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'Incomplete TLS certificate chain',
  UNABLE_TO_GET_ISSUER_CERT_LOCALLY: 'Incomplete TLS certificate chain',
  ERR_TLS_CERT_ALTNAME_INVALID: 'TLS certificate does not match the host name',
  ERR_SSL_WRONG_VERSION_NUMBER: 'TLS handshake failed (is the site served over plain http?)',
};

/** Short, single-line description of a fetch failure. */
export function describeError(err, timeout) {
  if (!err) return 'Unknown error';
  if (err.name === 'TimeoutError' || err.name === 'AbortError') return `Timeout after ${timeout} ms`;
  let cause = err.cause;
  // Happy-eyeballs connections fail with an AggregateError (IPv6 + IPv4).
  if (cause && Array.isArray(cause.errors) && cause.errors.length > 0) cause = cause.errors[0];
  const firstLine = (text) => String(text || '').split('\n')[0].trim();
  if (!cause) return firstLine(err.message) || String(err);
  switch (cause.code) {
    case 'ENOTFOUND':
    case 'EAI_AGAIN':
      return `DNS lookup failed (${cause.hostname || 'host not found'})`;
    case 'ECONNREFUSED':
      return 'Connection refused';
    case 'ECONNRESET':
      return 'Connection reset';
    case 'ETIMEDOUT':
    case 'UND_ERR_CONNECT_TIMEOUT':
      return 'Connection timed out';
    case 'EHOSTUNREACH':
    case 'ENETUNREACH':
      return 'Host unreachable';
    default:
      if (TLS_MESSAGES[cause.code]) return TLS_MESSAGES[cause.code];
      if (cause.code) return `${cause.code}: ${firstLine(cause.message)}`.replace(/: $/, '');
      return firstLine(cause.message) || firstLine(err.message);
  }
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
