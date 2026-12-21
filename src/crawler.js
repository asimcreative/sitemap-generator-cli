// Finds the URLs that belong in a sitemap.
//
// A page is listed when it answers 2xx with HTML, is allowed by robots.txt,
// has no noindex (meta robots or X-Robots-Tag) and is its own canonical URL.
// A page whose canonical points elsewhere on the site is left out, and the
// canonical URL is crawled instead. Redirecting URLs are replaced by their
// target.

import { createHttp, DEFAULT_USER_AGENT, isHtml, describeError } from './http.js';
import { createLimiter } from './limiter.js';
import { RobotsCache, productToken } from './robots.js';
import { extractPageInfo, parseRobotsDirectives, canonicalFromLinkHeader } from './html.js';
import { createNormalizer, normalizeStartUrl, originOf } from './urls.js';
import { w3cDate } from './sitemap.js';

export const DEFAULTS = Object.freeze({
  maxDepth: 10,
  maxPages: 10000,
  concurrency: 4,
  delay: 0,
  timeout: 15000,
  retries: 1,
  retryDelay: 500,
  exclude: [],
  stripParams: [],
  keepDefaultParams: true,
  stripAllParams: false,
  respectRobots: true,
  userAgent: DEFAULT_USER_AGENT,
  headers: {},
  lastmod: false,
  maxCrawlDelay: 10000,
});

const toRegExp = (p) => (p instanceof RegExp ? p : new RegExp(p));

function setup(options) {
  const o = { ...DEFAULTS, ...options };
  const normalize = createNormalizer({ stripParams: o.stripParams, keepDefaults: o.keepDefaultParams, stripAllParams: o.stripAllParams });
  const http = createHttp({ userAgent: o.userAgent, timeout: o.timeout, retries: o.retries, retryDelay: o.retryDelay, headers: o.headers });
  const limit = createLimiter({ concurrency: o.concurrency, delay: o.delay });
  const robots = new RobotsCache({
    fetchText: (url) =>
      limit(() => http.fetchText(url)).catch((err) => {
        throw new Error(describeError(err, o.timeout));
      }),
    userAgent: o.userAgent,
    // RFC 9309: if robots.txt cannot be fetched because of a server or
    // network error, assume everything is disallowed.
    onUnreachable: 'disallow',
  });
  return { o, normalize, http, limit, robots };
}

async function run({ seeds, followLinks, options }) {
  const { o, normalize, http, limit, robots } = setup(options);
  const emit = typeof o.onEvent === 'function' ? o.onEvent : () => {};
  const exclude = (o.exclude || []).map(toRegExp);
  const agents = [productToken(o.userAgent)];
  const startedAt = new Date();
  const warnings = [];

  const origins = new Set(seeds.map(originOf));
  const included = new Map();
  const excluded = new Map();
  const seen = new Set();
  const tasks = [];
  let fetched = 0;
  let truncated = false;

  const skip = (url, reason) => {
    if (!excluded.has(url) && !included.has(url)) {
      excluded.set(url, reason);
      emit({ type: 'excluded', url, reason });
    }
  };
  const allowed = async (url) => !o.respectRobots || robots.isAllowed(url);

  if (o.respectRobots) {
    for (const origin of origins) {
      const file = await robots.get(origin);
      if (file.unreachable) {
        warnings.push(`robots.txt for ${origin} could not be fetched (${file.unreachable}); RFC 9309 says to treat the site as disallowed. Use --ignore-robots for a site you own.`);
      }
      const delay = file.crawlDelay(o.userAgent);
      if (delay && origins.size === 1) {
        const ms = Math.min(delay * 1000, o.maxCrawlDelay);
        if (ms > o.delay) {
          limit.setDelay(ms);
          emit({ type: 'crawl-delay', ms });
        }
      }
    }
  }

  function schedule(url, depth) {
    if (seen.has(url)) return;
    if (seen.size >= o.maxPages) {
      truncated = true;
      return;
    }
    seen.add(url);
    tasks.push(
      visit(url, depth).catch((err) => skip(url, `error: ${err.message}`)),
    );
  }

  async function visit(url, depth) {
    if (!(await allowed(url))) return skip(url, 'blocked by robots.txt');
    const page = await limit(() => http.fetchPage(url));
    fetched++;
    emit({ type: 'fetched', url, status: page.status, error: page.error });
    if (page.error) return skip(url, `error: ${page.error}`);

    const finalUrl = normalize(page.finalUrl) || page.finalUrl;
    if (page.chain.length > 0 && finalUrl !== url) {
      if (followLinks && depth === 0 && seeds.length === 1 && !origins.has(originOf(finalUrl))) {
        // The start URL moved to another origin (http -> https, or www).
        emit({ type: 'origin-changed', from: [...origins][0], to: originOf(finalUrl) });
        origins.clear();
        origins.add(originOf(finalUrl));
      }
      skip(url, `redirects to ${finalUrl}`);
      if (!origins.has(originOf(finalUrl))) return undefined;
      if (seen.has(finalUrl)) return undefined;
      // The start URL itself is crawled whatever --exclude says, so its target is too.
      if (!(followLinks && depth === 0) && exclude.some((re) => re.test(finalUrl))) return skip(finalUrl, 'matches --exclude');
      seen.add(finalUrl);
      if (!(await allowed(finalUrl))) return skip(finalUrl, 'blocked by robots.txt');
    }

    if (page.status < 200 || page.status >= 300) return skip(finalUrl, `HTTP ${page.status}`);
    if (page.html === undefined) {
      return skip(finalUrl, isHtml(page.contentType) ? 'empty body' : `not HTML (${page.contentType.split(';')[0] || 'no content-type'})`);
    }

    const info = extractPageInfo(page.html, finalUrl, { agents });
    const headerRobots = parseRobotsDirectives(page.xRobotsTag, agents);
    const noindex = info.robots.noindex || headerRobots.noindex;
    const nofollow = info.robots.nofollow || headerRobots.nofollow;
    const canonicalRaw = info.canonical ?? canonicalFromLinkHeader(page.link);
    const canonical = canonicalRaw ? normalize(canonicalRaw, info.base) : null;

    if (noindex) {
      skip(finalUrl, 'noindex');
    } else if (canonical && canonical !== finalUrl) {
      if (!origins.has(originOf(canonical))) {
        skip(finalUrl, `canonical points to another site: ${canonical}`);
      } else {
        skip(finalUrl, `canonical is ${canonical}`);
        if (followLinks && !exclude.some((re) => re.test(canonical))) schedule(canonical, depth);
      }
    } else {
      excluded.delete(finalUrl);
      included.set(finalUrl, { loc: finalUrl, lastmod: o.lastmod ? w3cDate(page.lastModified) : null });
      emit({ type: 'included', url: finalUrl });
    }

    if (!followLinks || nofollow || depth >= o.maxDepth) return undefined;
    for (const raw of info.links) {
      const link = normalize(raw, info.base);
      if (!link || !origins.has(originOf(link))) continue;
      if (exclude.some((re) => re.test(link))) {
        skip(link, 'matches --exclude');
        continue;
      }
      schedule(link, depth + 1);
    }
    return undefined;
  }

  for (const seed of seeds) schedule(seed, 0);
  for (let i = 0; i < tasks.length; i++) await tasks[i];

  const entries = [...included.values()].sort((a, b) => (a.loc < b.loc ? -1 : a.loc > b.loc ? 1 : 0));
  const excludedList = [...excluded].map(([url, reason]) => ({ url, reason })).sort((a, b) => (a.url < b.url ? -1 : 1));
  const finishedAt = new Date();
  return {
    origin: [...origins][0],
    startedAt: startedAt.toISOString(),
    durationMs: finishedAt - startedAt,
    entries,
    excluded: excludedList,
    warnings,
    robots: o.respectRobots ? await robots.get([...origins][0]) : null,
    stats: { fetched, included: entries.length, excluded: excludedList.length, truncated },
  };
}

/** Crawls a site from its start URL. */
export async function crawlSite(options = {}) {
  const { normalize } = setup(options);
  const start = normalize(normalizeStartUrl(options.url));
  const result = await run({ seeds: [start], followLinks: true, options });
  return { startUrl: start, ...result };
}

/**
 * Fetches every URL from a list and keeps the ones that qualify (2xx HTML,
 * robots.txt, noindex, canonical). Links are not followed.
 */
export async function verifyUrls(urls, options = {}) {
  return run({ seeds: urls, followLinks: false, options });
}

/**
 * Uses a URL list as-is, only dropping URLs blocked by robots.txt (unless
 * respectRobots is false). No page is fetched.
 */
export async function listUrls(urls, options = {}) {
  const { o, robots } = setup(options);
  const startedAt = new Date();
  const entries = [];
  const excluded = [];
  const warnings = [];
  for (const origin of new Set(urls.map(originOf))) {
    if (!o.respectRobots) break;
    const file = await robots.get(origin);
    if (file.unreachable) warnings.push(`robots.txt for ${origin} could not be fetched (${file.unreachable}); its URLs are treated as disallowed.`);
  }
  for (const loc of urls) {
    if (o.respectRobots && !(await robots.isAllowed(loc))) excluded.push({ url: loc, reason: 'blocked by robots.txt' });
    else entries.push({ loc, lastmod: null });
  }
  const origin = originOf(urls[0]);
  return {
    origin,
    startedAt: startedAt.toISOString(),
    durationMs: Date.now() - startedAt,
    entries,
    excluded,
    warnings,
    robots: o.respectRobots && origin ? await robots.get(origin) : null,
    stats: { fetched: 0, included: entries.length, excluded: excluded.length, truncated: false },
  };
}
