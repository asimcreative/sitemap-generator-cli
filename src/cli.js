import { parseArgs } from 'node:util';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, basename } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { crawlSite, verifyUrls, listUrls, DEFAULTS } from './crawler.js';
import { buildSitemaps, CHANGEFREQS, MAX_URLS, formatPriority } from './sitemap.js';
import { validateSitemap } from './validate.js';
import { robotsHint } from './hint.js';
import { createNormalizer, parseUrlList, normalizeStartUrl } from './urls.js';
import { createHttp } from './http.js';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

export const HELP = `sitemap-generator-cli ${pkg.version}

Crawl a website and build a valid sitemap.xml, or build one from a URL list.

Usage:
  sitemap-generator-cli <url> [options]          crawl a site
  sitemap-generator-cli --urls <file> [options]  use a list of URLs
  sitemap-generator-cli validate <file|url>      check an existing sitemap

Crawling:
  -d, --max-depth <n>        Clicks away from the start URL to follow (default ${DEFAULTS.maxDepth})
  -p, --max-pages <n>        Maximum pages to fetch (default ${DEFAULTS.maxPages})
  -c, --concurrency <n>      Parallel requests (default ${DEFAULTS.concurrency})
      --delay <ms>           Wait between the start of two requests (default ${DEFAULTS.delay})
  -t, --timeout <ms>         Timeout per request (default ${DEFAULTS.timeout})
  -r, --retries <n>          Retries on network errors, 429 and 5xx (default ${DEFAULTS.retries})
  -e, --exclude <regex>      Leave out and do not crawl matching URLs (repeatable)
      --strip-param <glob>   Remove a query parameter, e.g. "sort" or "filter_*" (repeatable)
      --keep-tracking-params Keep utm_*, gclid, fbclid and similar (removed by default)
      --strip-all-params     Remove every query string
      --ignore-robots        Do not read or obey robots.txt
  -H, --header <h>           Extra request header, "Name: value" (repeatable)
      --user-agent <ua>      User-Agent header

URL list:
  -u, --urls <file>          One absolute URL per line (# comments allowed)
      --verify               Fetch each listed URL and apply the crawl rules

Entries:
      --lastmod              Add <lastmod> from the Last-Modified header
      --changefreq <value>   Add <changefreq> to every URL (${CHANGEFREQS.join(', ')})
      --priority <0.0-1.0>   Add <priority> to every URL

Output:
  -o, --output <file>        Sitemap file, "-" for stdout (default sitemap.xml)
      --base-url <url>       URL of the folder the files are served from (default: site root)
      --max-urls <n>         URLs per file before splitting into an index (default ${MAX_URLS})
      --robots-hint          Suggest the robots.txt Sitemap line
      --json                 Print the summary as JSON
      --verbose              Log progress and every excluded URL to stderr
  -h, --help                 Show this help
  -v, --version              Show the version

Validate:
      --location <url>       URL the sitemap is served from (warns about URLs outside it)
      --json                 Print the result as JSON

Exit codes:
  0  sitemap written (or validated) without errors
  1  no URLs to list, or the sitemap has errors
  2  invalid arguments, unreadable input or a file could not be written
`;

const OPTIONS = {
  'max-depth': { type: 'string', short: 'd' },
  'max-pages': { type: 'string', short: 'p' },
  concurrency: { type: 'string', short: 'c' },
  delay: { type: 'string' },
  timeout: { type: 'string', short: 't' },
  retries: { type: 'string', short: 'r' },
  exclude: { type: 'string', short: 'e', multiple: true },
  'strip-param': { type: 'string', multiple: true },
  'keep-tracking-params': { type: 'boolean' },
  'strip-all-params': { type: 'boolean' },
  'ignore-robots': { type: 'boolean' },
  header: { type: 'string', short: 'H', multiple: true },
  'user-agent': { type: 'string' },
  urls: { type: 'string', short: 'u' },
  verify: { type: 'boolean' },
  lastmod: { type: 'boolean' },
  changefreq: { type: 'string' },
  priority: { type: 'string' },
  output: { type: 'string', short: 'o' },
  'base-url': { type: 'string' },
  'max-urls': { type: 'string' },
  'robots-hint': { type: 'boolean' },
  json: { type: 'boolean' },
  verbose: { type: 'boolean' },
  location: { type: 'string' },
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
};

export class UsageError extends Error {}

function integer(value, name, { min = 0, max = Infinity, fallback }) {
  if (value === undefined) return fallback;
  if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) {
    const range = max < Infinity ? ` between ${min} and ${max}` : min > 0 ? ` of at least ${min}` : '';
    throw new UsageError(`--${name} must be a whole number${range}, got "${value}"`);
  }
  return Number(value);
}

function parseHeaders(list = []) {
  const headers = {};
  for (const entry of list) {
    const colon = entry.indexOf(':');
    if (colon < 1) throw new UsageError(`--header must look like "Name: value", got "${entry}"`);
    headers[entry.slice(0, colon).trim().toLowerCase()] = entry.slice(colon + 1).trim();
  }
  return headers;
}

function parsePatterns(list = []) {
  return list.map((p) => {
    try {
      return new RegExp(p);
    } catch (err) {
      throw new UsageError(`--exclude is not a valid regular expression: ${err.message}`);
    }
  });
}

function absoluteUrl(value, name) {
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.href;
  } catch {
    // Fall through.
  }
  throw new UsageError(`--${name} must be an absolute http(s) URL, got "${value}"`);
}

export function parseCli(argv) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, options: OPTIONS, allowPositionals: true });
  } catch (err) {
    throw new UsageError(err.message);
  }
  const { values, positionals } = parsed;
  if (values.help || values.version) return { command: values.help ? 'help' : 'version' };

  if (positionals[0] === 'validate') {
    if (positionals.length !== 2) throw new UsageError('validate needs exactly one file or URL');
    return {
      command: 'validate',
      target: positionals[1],
      location: values.location ? absoluteUrl(values.location, 'location') : undefined,
      json: Boolean(values.json),
    };
  }

  if (values.urls && positionals.length) throw new UsageError('Give either a start URL or --urls, not both');
  if (!values.urls && positionals.length !== 1) throw new UsageError(positionals.length ? 'Give exactly one start URL' : 'Missing start URL (or --urls <file>)');
  if (values.verify && !values.urls) throw new UsageError('--verify only applies to --urls');

  if (values.changefreq !== undefined && !CHANGEFREQS.includes(values.changefreq)) {
    throw new UsageError(`--changefreq must be one of: ${CHANGEFREQS.join(', ')}`);
  }
  let priority;
  if (values.priority !== undefined) {
    try {
      priority = formatPriority(values.priority);
    } catch (err) {
      throw new UsageError(`--${err.message}`);
    }
  }
  const output = values.output ?? 'sitemap.xml';
  if (output === '-' && values.json) throw new UsageError('--json cannot be combined with --output -');

  let url;
  if (!values.urls) {
    try {
      url = normalizeStartUrl(positionals[0]);
    } catch (err) {
      throw new UsageError(err.message);
    }
  }

  return {
    command: 'build',
    url,
    urlsFile: values.urls,
    verify: Boolean(values.verify),
    maxDepth: integer(values['max-depth'], 'max-depth', { fallback: DEFAULTS.maxDepth }),
    maxPages: integer(values['max-pages'], 'max-pages', { min: 1, fallback: DEFAULTS.maxPages }),
    concurrency: integer(values.concurrency, 'concurrency', { min: 1, fallback: DEFAULTS.concurrency }),
    delay: integer(values.delay, 'delay', { fallback: DEFAULTS.delay }),
    timeout: integer(values.timeout, 'timeout', { min: 1, fallback: DEFAULTS.timeout }),
    retries: integer(values.retries, 'retries', { fallback: DEFAULTS.retries }),
    exclude: parsePatterns(values.exclude),
    stripParams: values['strip-param'] ?? [],
    keepDefaultParams: !values['keep-tracking-params'],
    stripAllParams: Boolean(values['strip-all-params']),
    respectRobots: !values['ignore-robots'],
    headers: parseHeaders(values.header),
    userAgent: values['user-agent'] || DEFAULTS.userAgent,
    lastmod: Boolean(values.lastmod),
    changefreq: values.changefreq,
    priority,
    output,
    baseUrl: values['base-url'] ? absoluteUrl(values['base-url'], 'base-url') : undefined,
    maxUrls: integer(values['max-urls'], 'max-urls', { min: 1, max: MAX_URLS, fallback: MAX_URLS }),
    robotsHint: Boolean(values['robots-hint']),
    json: Boolean(values.json),
    verbose: Boolean(values.verbose),
  };
}

/** Groups detailed exclusion reasons for the summary. */
export function reasonGroup(reason) {
  if (reason.startsWith('canonical points to another site')) return 'canonical on another site';
  if (reason.startsWith('canonical is')) return 'canonical points elsewhere';
  if (reason.startsWith('redirects to')) return 'redirect';
  if (reason.startsWith('error:')) return 'network error';
  if (reason.startsWith('not HTML')) return 'not HTML';
  return reason;
}

function size(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

function progressLogger(stderr) {
  return (event) => {
    if (event.type === 'fetched') stderr.write(`${String(event.status ?? 'ERR').padEnd(4)} ${event.url}${event.error ? `  ${event.error}` : ''}\n`);
    else if (event.type === 'origin-changed') stderr.write(`start URL redirects to ${event.to}, crawling that origin\n`);
    else if (event.type === 'crawl-delay') stderr.write(`robots.txt asks for a crawl delay, waiting ${event.ms} ms between requests\n`);
  };
}

async function readSource(target, http) {
  if (/^https?:\/\//i.test(target)) {
    const { status, text } = await http.fetchText(target);
    if (status !== 200) throw new Error(`${target} answered HTTP ${status}`);
    return text;
  }
  const buffer = readFileSync(target);
  return (buffer[0] === 0x1f && buffer[1] === 0x8b ? gunzipSync(buffer) : buffer).toString('utf8');
}

function issueLines(result) {
  return [
    ...result.errors.map((e) => `  error   ${e.line ? `line ${e.line}: ` : ''}${e.message}`),
    ...result.warnings.map((w) => `  warning ${w.line ? `line ${w.line}: ` : ''}${w.message}`),
  ];
}

async function runValidate(options, { stdout, stderr }) {
  let xml;
  try {
    xml = await readSource(options.target, createHttp({ retries: 1 }));
  } catch (err) {
    stderr.write(`error: could not read ${options.target}: ${err.message}\n`);
    return 2;
  }
  const location = options.location ?? (/^https?:\/\//i.test(options.target) ? options.target : undefined);
  const result = validateSitemap(xml, { location });
  if (options.json) {
    stdout.write(`${JSON.stringify({ target: options.target, ...result }, null, 2)}\n`);
  } else {
    const kind = result.type === 'sitemapindex' ? `sitemap index with ${plural(result.count, 'sitemap')}` : result.type ? `urlset with ${plural(result.count, 'URL')}` : 'not a sitemap';
    const lines = [`${options.target}: ${kind}, ${size(result.bytes)}`, ...issueLines(result)];
    const counts = `${plural(result.errors.length, 'error')}, ${plural(result.warnings.length, 'warning')}`;
    lines.push(result.valid ? `Valid (${counts})` : `Invalid (${counts})`);
    stdout.write(`${lines.join('\n')}\n`);
  }
  return result.valid ? 0 : 1;
}

async function collect(options, stderr) {
  const onEvent = options.verbose ? progressLogger(stderr) : undefined;
  if (!options.urlsFile) return { mode: 'crawl', ...(await crawlSite({ ...options, onEvent })) };

  let text;
  try {
    text = readFileSync(options.urlsFile, 'utf8');
  } catch (err) {
    throw new UsageError(`could not read ${options.urlsFile}: ${err.message}`);
  }
  const normalize = createNormalizer({ stripParams: options.stripParams, keepDefaults: options.keepDefaultParams, stripAllParams: options.stripAllParams });
  const { urls, errors } = parseUrlList(text, normalize);
  for (const e of errors) stderr.write(`warning: ${options.urlsFile} line ${e.line}: ${e.message}\n`);
  if (urls.length === 0) throw new UsageError(`${options.urlsFile} has no usable URLs`);
  const urlsOnly = urls.filter((u) => !options.exclude.some((re) => re.test(u)));
  const verify = options.verify || options.lastmod;
  const result = verify ? await verifyUrls(urlsOnly, { ...options, onEvent }) : await listUrls(urlsOnly, options);
  return { mode: verify ? 'verify' : 'list', listed: urls.length, ...result };
}

export async function main(argv, io = {}) {
  const stdout = io.stdout ?? process.stdout;
  const stderr = io.stderr ?? process.stderr;

  let options;
  try {
    options = parseCli(argv);
  } catch (err) {
    if (!(err instanceof UsageError)) throw err;
    stderr.write(`error: ${err.message}\nRun "sitemap-generator-cli --help" for usage.\n`);
    return 2;
  }
  if (options.command === 'help') {
    stdout.write(HELP);
    return 0;
  }
  if (options.command === 'version') {
    stdout.write(`${pkg.version}\n`);
    return 0;
  }
  if (options.command === 'validate') return runValidate(options, { stdout, stderr });

  let result;
  try {
    result = await collect(options, stderr);
  } catch (err) {
    stderr.write(`error: ${err.message}\n`);
    return 2;
  }

  const toStdout = options.output === '-';
  const say = toStdout || options.json ? (s) => stderr.write(s) : (s) => stdout.write(s);
  for (const w of result.warnings) stderr.write(`warning: ${w}\n`);

  const what =
    result.mode === 'crawl'
      ? `Crawled ${result.startUrl} in ${(result.durationMs / 1000).toFixed(1)}s: ${plural(result.stats.fetched, 'page')} fetched${result.stats.truncated ? ` (stopped at --max-pages ${options.maxPages})` : ''}`
      : `Read ${plural(result.listed, 'URL')} from ${options.urlsFile}${result.mode === 'verify' ? `, fetched ${result.stats.fetched}` : ''}`;
  const groups = new Map();
  for (const e of result.excluded) groups.set(reasonGroup(e.reason), (groups.get(reasonGroup(e.reason)) || 0) + 1);
  const summary = [what, `Included ${plural(result.entries.length, 'URL')}, excluded ${result.excluded.length}${groups.size ? ':' : ''}`];
  for (const [reason, n] of [...groups].sort((a, b) => b[1] - a[1])) summary.push(`  ${String(n).padStart(5)}  ${reason}`);

  if (options.verbose && result.excluded.length) {
    stderr.write(`Excluded URLs:\n${result.excluded.map((e) => `  ${e.url}  (${e.reason})`).join('\n')}\n`);
  }

  if (result.entries.length === 0) {
    say(`${summary.join('\n')}\nNo URLs to list, nothing written.\n`);
    if (options.json) stdout.write(`${JSON.stringify({ ok: false, files: [], ...summaryJson(result) }, null, 2)}\n`);
    return 1;
  }

  const entries = result.entries.map((e) => ({ ...e, changefreq: options.changefreq, priority: options.priority }));
  const baseUrl = options.baseUrl ?? `${result.origin}/`;
  const filename = toStdout ? 'sitemap.xml' : basename(options.output);
  let built;
  try {
    built = buildSitemaps(entries, { filename, baseUrl, maxUrls: options.maxUrls });
  } catch (err) {
    stderr.write(`error: ${err.message}\n`);
    return 2;
  }
  if (toStdout && built.index) {
    stderr.write(`error: ${entries.length} URLs need a sitemap index and several files; use --output <file> instead of "-"\n`);
    return 2;
  }

  const folder = baseUrl.endsWith('/') ? baseUrl : `${baseUrl}/`;
  const outputs = [...built.files, ...(built.index ? [{ ...built.index, isIndex: true }] : [])].map((file) => ({
    ...file,
    url: new URL(file.name, folder).href,
    // Keep the folder exactly as the user typed it, so messages match.
    path: toStdout ? '-' : options.output.slice(0, options.output.length - filename.length) + file.name,
  }));

  let valid = true;
  const report = [];
  for (const file of outputs) {
    const check = validateSitemap(file.xml, { location: file.isIndex ? undefined : file.url });
    file.validation = check;
    if (!check.valid) valid = false;
    report.push(...issueLines(check).map((l) => `${file.name}${l}`));
  }

  if (toStdout) {
    stdout.write(outputs[0].xml);
  } else {
    try {
      mkdirSync(dirname(options.output), { recursive: true });
      for (const file of outputs) writeFileSync(file.path, file.xml);
    } catch (err) {
      stderr.write(`error: could not write ${options.output}: ${err.message}\n`);
      return 2;
    }
  }

  for (const file of outputs) {
    const label = file.isIndex ? `sitemap index of ${plural(built.files.length, 'file')}` : plural(file.count, 'URL');
    summary.push(`${toStdout ? 'Built' : 'Wrote'} ${file.path === '-' ? 'sitemap to stdout' : file.path} (${label}, ${size(file.bytes)})`);
  }
  summary.push(valid ? 'Validation passed' : 'Validation FAILED', ...report);

  const sitemapUrl = outputs.at(-1).url;
  let hint;
  if (options.robotsHint) {
    hint = robotsHint(result.robots, sitemapUrl);
    summary.push('', hint.text);
  }

  if (options.json) {
    stdout.write(
      `${JSON.stringify(
        {
          ok: valid,
          sitemapUrl,
          files: outputs.map((f) => ({ path: f.path, url: f.url, type: f.isIndex ? 'sitemapindex' : 'urlset', count: f.isIndex ? built.files.length : f.count, bytes: f.bytes, errors: f.validation.errors, warnings: f.validation.warnings })),
          robotsHint: hint ? { robotsUrl: hint.robotsUrl, line: hint.line, listed: hint.listed } : undefined,
          ...summaryJson(result),
        },
        null,
        2,
      )}\n`,
    );
  } else {
    say(`${summary.join('\n')}\n`);
  }
  return valid ? 0 : 1;
}

function summaryJson(result) {
  return {
    mode: result.mode,
    startUrl: result.startUrl,
    stats: result.stats,
    urls: result.entries.map((e) => e.loc),
    excluded: result.excluded,
    warnings: result.warnings,
  };
}
