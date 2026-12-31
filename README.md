# sitemap-generator-cli: free sitemap.xml generator and validator for any website

sitemap-generator-cli is a free, open-source command-line sitemap generator for developers and site owners that crawls a website and writes a clean, valid `sitemap.xml` listing only the pages search engines should index: canonical, indexable, allowed by robots.txt and without tracking parameters. It is built by [Muhammad Asim Saleem](https://www.asimsaleem.dev).

```bash
npx @asimcreative/sitemap-generator-cli https://example.com
```

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
![Node.js 20+](https://img.shields.io/badge/node-%3E%3D20-339933?logo=node.js&logoColor=white)
![Dependencies: 0](https://img.shields.io/badge/dependencies-0-brightgreen)
[![CI](https://github.com/asimcreative/sitemap-generator-cli/actions/workflows/ci.yml/badge.svg)](https://github.com/asimcreative/sitemap-generator-cli/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/@asimcreative/sitemap-generator-cli.svg)](https://www.npmjs.com/package/@asimcreative/sitemap-generator-cli)

It splits the output into a sitemap index past 50,000 URLs or 50 MB, and validates every file it writes. It can also check an existing sitemap.

## Sample output

A crawl of a small test site served on localhost, with a redirect, a canonical duplicate, two `noindex` pages, a PDF and a path blocked by robots.txt:

```text
$ sitemap-generator-cli http://localhost:8980/ --lastmod --robots-hint -o public/sitemap.xml
Crawled http://localhost:8980/ in 0.5s: 13 pages fetched
Included 8 URLs, excluded 6:
      2  noindex
      1  canonical points elsewhere
      1  blocked by robots.txt
      1  not HTML
      1  redirect
Wrote public/sitemap.xml (8 URLs, 1014 B)
Validation passed

Add this line to http://localhost:8980/robots.txt:
  Sitemap: http://localhost:8980/sitemap.xml
```

The start of the `public/sitemap.xml` it wrote (the other six URLs are cut here):

```xml
<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <url>
    <loc>http://localhost:8980/</loc>
    <lastmod>2026-12-14T09:00:00+00:00</lastmod>
  </url>
  <url>
    <loc>http://localhost:8980/about/</loc>
    <lastmod>2026-12-14T09:00:00+00:00</lastmod>
  </url>
  ...
</urlset>
```

## Why

Plenty of sites have no sitemap at all: hand-built HTML sites, older PHP projects, static exports, custom Laravel apps, landing pages. Others have a plugin sitemap that lists the wrong things: tag archives marked `noindex`, paginated duplicates, redirected URLs, `?utm_source=` copies or pages blocked by robots.txt. Search consoles then report "Submitted URL marked noindex" or "Duplicate without user-selected canonical" for pages you never meant to submit.

This tool crawls the site like a search engine would and only lists what a search engine should index. One command, no dependencies, the same output on your laptop, a cron job or a deploy pipeline.

## Features

- **Crawls one site** from a start URL, same origin only, with `--max-depth` and `--max-pages`. If the start URL redirects (http to https, bare domain to `www`), the crawl follows.
- **Lists only indexable pages**: 2xx responses with HTML content.
  - `<meta name="robots" content="noindex">` and `X-Robots-Tag: noindex` pages are left out (directives for other bots, such as `googlebot:`, are ignored). `nofollow` pages are listed, but their links are not followed.
  - **Canonical tags**: a page whose `<link rel="canonical">` (or HTTP `Link: <...>; rel="canonical"`) points to another URL is left out and the canonical URL is crawled instead. A canonical on another site leaves the page out.
  - **Redirects**: the redirecting URL is left out, the target is listed.
  - **robots.txt** is obeyed by default ([RFC 9309](https://www.rfc-editor.org/rfc/rfc9309): user-agent groups, Allow/Disallow, `*` and `$`, longest match wins), and `Crawl-delay` is honoured.
- **Query parameters**: `utm_*`, `gclid`, `fbclid`, `msclkid` and other tracking parameters are removed by default. Remove more with `--strip-param 'sort'` or `--strip-param 'filter_*'`, or drop all query strings with `--strip-all-params`. `--exclude <regex>` leaves URLs out entirely.
- **`<lastmod>`** from the `Last-Modified` header with `--lastmod`, written as a W3C datetime. Optional `--changefreq` and `--priority`.
- **Protocol limits**: more than 50,000 URLs or 50 MB (uncompressed) and the output becomes a sitemap index plus `sitemap-1.xml`, `sitemap-2.xml`, ... `--max-urls` lowers the split point.
- **Correct XML**: UTF-8, `&`, `<`, `>`, `"` and `'` escaped, characters that XML 1.0 forbids removed.
- **Validates its own output** and any existing sitemap (`sitemap-generator-cli validate sitemap.xml`, a `.gz` file or a URL), with line numbers.
- **URL list mode**: build from a text file of URLs, as-is or with `--verify` to apply the same rules.
- **robots.txt hint**: `--robots-hint` prints the `Sitemap:` line to add, or confirms it is already there.
- **Polite**: concurrency limit, `--delay`, retries with backoff and the User-Agent `sitemap-generator-cli/1.0 (+https://github.com/asimcreative/sitemap-generator-cli)`.
- **Zero dependencies**: Node.js 20+ built-ins only.

## Install

The package name is `@asimcreative/sitemap-generator-cli`; the command it installs is `sitemap-generator-cli`. This project is unrelated to the older `sitemap-generator-cli` package on npm: `npm install sitemap-generator-cli` gets that other project, not this one.

Run it once without installing:

```bash
npx @asimcreative/sitemap-generator-cli https://example.com
```

Install the command globally:

```bash
npm install -g @asimcreative/sitemap-generator-cli
sitemap-generator-cli https://example.com
```

Or clone it:

```bash
git clone https://github.com/asimcreative/sitemap-generator-cli.git
cd sitemap-generator-cli
node bin/sitemap-generator-cli.js https://example.com
```

Requires Node.js 20 or newer.

## Usage

```bash
sitemap-generator-cli <url> [options]          # crawl a site
sitemap-generator-cli --urls <file> [options]  # use a list of URLs
sitemap-generator-cli validate <file|url>      # check an existing sitemap
```

```bash
# Crawl and write ./sitemap.xml
sitemap-generator-cli https://example.com

# Straight into the web root, with lastmod, and tell me what to add to robots.txt
sitemap-generator-cli https://example.com -o public_html/sitemap.xml --lastmod --robots-hint

# Shop: drop sort/filter parameters and leave out cart, account and search pages
sitemap-generator-cli https://shop.example.com \
  --strip-param sort --strip-param 'filter_*' \
  -e '/cart' -e '/my-account' -e '[?&]s='

# Gentle crawl of a big site on shared hosting
sitemap-generator-cli https://example.com -c 2 --delay 300 -p 50000 -d 20

# Print the sitemap instead of writing a file
sitemap-generator-cli https://example.com -o - > sitemap.xml
```

Use `--verbose` to see every request and the reason each URL was left out:

```text
Excluded URLs:
  http://localhost:8090/blog/launch?ref=home  (canonical is http://localhost:8090/blog/launch)
  http://localhost:8090/blog/page/2/  (noindex)
  http://localhost:8090/blog/tag/news/  (noindex)
  http://localhost:8090/cart  (blocked by robots.txt)
  http://localhost:8090/files/brochure.pdf  (not HTML (application/pdf))
  http://localhost:8090/old-page  (redirects to http://localhost:8090/about/)
```

### Large sites: sitemap index

When the URLs do not fit in one file (50,000 URLs or 50 MB), the file named by `--output` becomes a sitemap index and the URLs go into numbered parts next to it. With `--max-urls 4` on the demo site:

```text
$ sitemap-generator-cli http://localhost:8090 --max-urls 4 -o out/sitemap.xml
Crawled http://localhost:8090/ in 0.8s: 14 pages fetched
Included 9 URLs, excluded 6:
      2  noindex
      1  canonical points elsewhere
      1  blocked by robots.txt
      1  not HTML
      1  redirect
Wrote out/sitemap-1.xml (4 URLs, 352 B)
Wrote out/sitemap-2.xml (4 URLs, 379 B)
Wrote out/sitemap-3.xml (1 URL, 170 B)
Wrote out/sitemap.xml (sitemap index of 3 files, 497 B)
Validation passed
```

```xml
<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>http://localhost:8090/sitemap-1.xml</loc>
    <lastmod>2026-12-16T07:00:25+00:00</lastmod>
  </sitemap>
  ...
</sitemapindex>
```

The `<loc>` of each part assumes the files are served from the site root. If they live elsewhere, say where with `--base-url https://example.com/sitemaps/`.

### From a URL list

```text
# urls.txt: one absolute URL per line, # starts a comment
https://example.com/
https://example.com/about/
https://example.com/services/?utm_source=newsletter
```

```bash
# As-is: only robots.txt is fetched, to drop disallowed URLs
sitemap-generator-cli --urls urls.txt -o sitemap.xml

# Fetch each URL and apply the crawl rules (status, HTML, noindex, canonical, lastmod)
sitemap-generator-cli --urls urls.txt --verify --lastmod
```

Tracking parameters are stripped and duplicates removed in both cases. `--lastmod` turns on `--verify`, because the header has to be fetched.

### Validate an existing sitemap

```text
$ sitemap-generator-cli validate bad.xml
bad.xml: urlset with 2 URLs, 284 B
  error   line 4: Unescaped "&" (use &amp;)
  error   line 5: <lastmod> is not a W3C datetime: 16-12-2026
  error   line 7: <priority> must be between 0.0 and 1.0: 2
  warning line 7: Duplicate <loc> (first on line 4): https://example.com/?a=1&b=2
Invalid (3 errors, 1 warning)
```

Checks: well-formed XML, UTF-8, the sitemaps.org namespace, `<urlset>` or `<sitemapindex>` root, one `<loc>` per entry, absolute http(s) URLs shorter than 2,048 characters, W3C datetimes, `changefreq` and `priority` values, 50,000 entries and 50 MB per file, duplicates, and (with `--location` or a URL target) URLs outside the folder the sitemap is served from. Extension elements with a prefix (`image:image`, `xhtml:link`, `news:news`) are allowed. `.gz` files are read directly.

## Options

| Option | Default | Description |
| --- | --- | --- |
| `-d, --max-depth <n>` | `10` | Clicks away from the start URL to follow. |
| `-p, --max-pages <n>` | `10000` | Maximum pages to fetch. The summary says when the crawl stopped at this limit. |
| `-c, --concurrency <n>` | `4` | Requests in flight at the same time. |
| `--delay <ms>` | `0` | Minimum time between the start of two requests. A larger robots.txt `Crawl-delay` wins (capped at 10 s). |
| `-t, --timeout <ms>` | `15000` | Timeout per request. |
| `-r, --retries <n>` | `1` | Retries for network errors, `429` and `5xx`, with backoff. |
| `-e, --exclude <regex>` | none | Leave out and do not crawl URLs matching this JavaScript regular expression. Repeatable. |
| `--strip-param <glob>` | none | Remove a query parameter before listing, `*` wildcards allowed. Repeatable. |
| `--keep-tracking-params` | off | Keep `utm_*`, `gclid`, `gbraid`, `wbraid`, `fbclid`, `msclkid`, `dclid`, `mc_cid`, `mc_eid`, `_ga`, `_gl`, `yclid` and `igshid`. |
| `--strip-all-params` | off | Remove every query string. |
| `--ignore-robots` | off | Do not fetch or obey robots.txt. Only use this on sites you own. |
| `-H, --header <h>` | none | Extra request header, `"Name: value"`. Repeatable. |
| `--user-agent <ua>` | `sitemap-generator-cli/1.0 (+https://github.com/asimcreative/sitemap-generator-cli)` | User-Agent header. robots.txt and meta robots rules are matched on the name before the `/`. |
| `-u, --urls <file>` | | Build from a URL list instead of crawling. |
| `--verify` | off | With `--urls`: fetch each URL and apply the crawl rules. |
| `--lastmod` | off | Add `<lastmod>` from `Last-Modified`. Pages without the header get no `<lastmod>`. |
| `--changefreq <value>` | none | Add `<changefreq>` to every URL: `always`, `hourly`, `daily`, `weekly`, `monthly`, `yearly` or `never`. |
| `--priority <0.0-1.0>` | none | Add `<priority>` to every URL. |
| `-o, --output <file>` | `sitemap.xml` | Output file. Folders are created. `-` prints to stdout (single file only). |
| `--base-url <url>` | site root | Folder URL the sitemap files are served from, used for index entries, validation and the robots hint. |
| `--max-urls <n>` | `50000` | URLs per file before splitting (cannot exceed 50,000). |
| `--robots-hint` | off | Print the `Sitemap:` line for robots.txt, or confirm it is already listed. |
| `--json` | off | Print the summary as JSON (files, counts, included URLs, excluded URLs with reasons). |
| `--verbose` | off | Log requests and every excluded URL to stderr. |
| `--location <url>` | | `validate` only: URL the file is served from. |
| `-h, --help` / `-v, --version` | | Help and version. |

Google ignores `<changefreq>` and `<priority>`, and only trusts `<lastmod>` when it is accurate, which is why `--lastmod` reads the server's own header instead of using today's date.

## Recipes

### Nightly sitemap from cron (cPanel or any Linux server)

```cron
# Every night at 02:30, rebuild the sitemap in the web root. Errors are mailed by cron.
30 2 * * *  cd /home/user && npx -y @asimcreative/sitemap-generator-cli https://example.com --lastmod -o public_html/sitemap.xml > /dev/null
```

Writing to a temporary file first and moving it into place avoids serving a half-written file if the crawl is interrupted:

```bash
sitemap-generator-cli https://example.com --lastmod -o /tmp/sm/sitemap.xml && mv /tmp/sm/sitemap*.xml public_html/
```

### After a deploy in CI

GitHub Actions step:

```yaml
- name: Rebuild sitemap
  run: npx -y @asimcreative/sitemap-generator-cli https://example.com --lastmod -o public/sitemap.xml --json > sitemap-report.json
```

GitLab CI job that also checks the live sitemap:

```yaml
sitemap:
  image: node:22-alpine
  script:
    - npx -y @asimcreative/sitemap-generator-cli "$SITE_URL" -o public/sitemap.xml
    - npx -y @asimcreative/sitemap-generator-cli validate "$SITE_URL/sitemap.xml"
  artifacts:
    paths: [public/sitemap.xml]
```

The job fails (exit `1`) when no URL could be listed or a sitemap has errors.

### Check every client sitemap each week

```bash
while read -r site; do
  sitemap-generator-cli validate "$site/sitemap.xml" > /dev/null || echo "Problem with $site/sitemap.xml"
done < sites.txt
```

### Staging site behind basic auth

```bash
sitemap-generator-cli https://staging.example.com --ignore-robots \
  -H "Authorization: Basic $(printf 'user:password' | base64)"
```

Staging sites often block everything in robots.txt, so `--ignore-robots` is needed there. Note that the `<loc>` values still point at the staging host: crawl production for the real sitemap.

### Use it as a library

Install it into your project with `npm install @asimcreative/sitemap-generator-cli`, then:

```js
import { crawlSite, buildSitemaps, validateSitemap } from '@asimcreative/sitemap-generator-cli';

const result = await crawlSite({ url: 'https://example.com', lastmod: true, stripParams: ['sort'] });
const { files, index } = buildSitemaps(result.entries, { baseUrl: 'https://example.com/' });
console.log(result.excluded, validateSitemap(files[0].xml));
```

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Sitemap written and valid, or `validate` found no errors (warnings are allowed). |
| `1` | No URL qualified for the sitemap (nothing is written), or the sitemap has errors. |
| `2` | Invalid arguments, an unreadable URL list or sitemap, or a file could not be written. |

## Troubleshooting

**"robots.txt could not be fetched (HTTP 503)" and nothing is listed.** RFC 9309 tells crawlers to treat a site whose robots.txt fails with a server or network error as fully disallowed. Fix robots.txt, or use `--ignore-robots` on your own site.

**Pages are missing.** Run with `--verbose` and look for the URL in the excluded list. Common reasons: `noindex` from an SEO plugin setting, a canonical pointing to another URL, robots.txt rules, or the page is only linked from JavaScript (pages are not rendered, so links must be in the HTML). Raise `--max-depth` or `--max-pages` for deep sites.

**Paginated or filtered duplicates are listed.** Strip the parameters (`--strip-param page` only if those pages really are duplicates) or exclude them (`-e '[?&]orderby='`). Better still, add canonical tags on the site.

**URLs from another host show a warning in validation.** Search engines only accept URLs on the same host as the sitemap, unless the other host's robots.txt points to it. Build one sitemap per host.

**The crawl is slow.** robots.txt may set a `Crawl-delay` (shown with `--verbose`). Otherwise raise `-c` on servers that can take it.

## Limits

- HTML is read as text and not rendered, so JavaScript-only navigation is not discovered. Use `--urls` with a list from your CMS or router for those sites.
- Only HTML pages are listed. PDFs and other files are reported as excluded.
- Image, video, news and hreflang extensions are not written (they are accepted by the validator).

## FAQ

### Is sitemap-generator-cli free?

Yes. It is open source under the MIT licence, and it has no paid tier, account or API key.

### Which pages does it leave out of the sitemap?

Pages marked `noindex` (meta tag or `X-Robots-Tag`), pages whose canonical URL points elsewhere, redirecting URLs, URLs blocked by robots.txt, non-HTML files and error responses. Run with `--verbose` to see each excluded URL and the reason.

### Can it handle sites with more than 50,000 URLs?

Yes. Past 50,000 URLs or 50 MB the output becomes a sitemap index with numbered `sitemap-1.xml`, `sitemap-2.xml` files, and `--max-urls` lowers the split point.

### Does it work with JavaScript-rendered sites?

Only partly. It reads the HTML without running JavaScript, so links added by JavaScript are not found; for those sites build the sitemap from a URL list with `--urls`.

### Can I check an existing sitemap without crawling?

Yes. `sitemap-generator-cli validate sitemap.xml` checks a local file, a `.gz` file or a URL and reports errors and warnings with line numbers.

### What do I need to run it?

Node.js 20 or newer and nothing else: it has no npm dependencies, so it also runs from a cron job on shared hosting or a CI pipeline.

## License

[MIT](LICENSE) © 2026 Muhammad Asim Saleem. Made in Karachi by [asimsaleem.dev](https://www.asimsaleem.dev).
