# Changelog

All notable changes to this project are documented here. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## 1.0.4 - 2026-12-31

Published from GitHub Actions with npm provenance, so npm shows where and how this version was built.

## 1.0.3 - 2026-12-31

Published to npm as `@asimcreative/sitemap-generator-cli`.

### Fixed

- `validate` crashed with `RangeError: Invalid code point` on a character reference above U+10FFFF, such as `&#x110000;`, and accepted references to characters XML does not allow, such as `&#1;`. Both are now reported as errors with their line number.
- `validate` decoded some entities twice (`&#38;lt;` was read as `<` instead of `&lt;`), which could report two different URLs as duplicates.

## 1.0.2 - 2026-12-21

### Fixed

- Removing a tracking parameter (`utm_*`, `gclid`, ...) re-encoded the rest of the query string (`tag=a,b` became `tag=a%2Cb`, `%20` became `+`), so the same page linked with and without a tracking parameter ended up in the sitemap twice under two different URLs. The remaining parameters are now kept exactly as written.
- `--exclude` was not applied to the target of a redirect. With `--exclude /login`, a link to `/account` that redirects to `/login` still put the login page in the sitemap and crawled its links. Such targets are now left out, in a crawl and with `--verify`.
- Percent-encoded letters are compared without regard to upper and lower case, as RFC 3986 says. WordPress writes an Urdu or Arabic slug as `/%d8%a7...`, a link with raw letters becomes `/%D8%A7...`: the same page was fetched and listed twice. A robots.txt rule written as `Disallow: /caf%c3%a9` did not block `/caf%C3%A9`; now it does.

## 1.0.1 - 2026-12-16

### Changed

- The package is renamed to `@asimcreative/sitemap-generator-cli`. The name `sitemap-generator-cli` on npm belongs to an older, unrelated project, so this one could never be published under it. The command is still `sitemap-generator-cli`, and installing from GitHub works as before.
- README: explains the package name, says the project is unrelated to the older npm package, and shows the scoped name in the library example.
- README: the static "tests" badge is removed; `npm test` is documented under Development.

### Added

- `test/package.test.js`: checks the package and command names and that the README's library import resolves.

## 1.0.0 - 2026-12-16

First public release.

### Added

- CLI `sitemap-generator-cli <url>` that crawls a site (same origin, with `--max-depth` and `--max-pages`) and writes `sitemap.xml`. A start URL that redirects to another origin is followed.
- Only indexable pages are listed: 2xx HTML responses without `noindex` (meta robots or `X-Robots-Tag`) that are their own canonical URL (`<link rel="canonical">` or the HTTP `Link` header). Canonical targets are crawled, redirect targets replace redirecting URLs, and `nofollow` pages are listed without following their links.
- robots.txt support per RFC 9309 (user-agent groups, Allow/Disallow, `*` and `$` patterns, longest match, Allow on ties, full disallow when robots.txt fails with a 5xx or network error), `Crawl-delay`, and `--ignore-robots`.
- Query parameter rules: tracking parameters (`utm_*`, `gclid`, `fbclid`, ...) are removed by default; `--strip-param <glob>`, `--keep-tracking-params`, `--strip-all-params` and `--exclude <regex>`.
- `--lastmod` from the `Last-Modified` header as a W3C datetime, plus optional `--changefreq` and `--priority`.
- Sitemap index output when a file would exceed 50,000 URLs or 50 MB (52,428,800 bytes), with numbered parts and `--base-url` for their location; `--max-urls` lowers the split point.
- XML escaping of `&`, `<`, `>`, `"` and `'`, and removal of characters that XML 1.0 forbids.
- Validation of every written file, and a `validate <file|url>` command for existing sitemaps and sitemap indexes (also `.gz`), with line numbers.
- URL list mode (`--urls <file>`), as-is or with `--verify` to apply the crawl rules.
- `--robots-hint` to suggest the robots.txt `Sitemap:` line.
- Polite crawling: concurrency limit, `--delay`, retries with backoff and the User-Agent `sitemap-generator-cli/1.0 (+https://github.com/asimcreative/sitemap-generator-cli)`.
- Text and `--json` summaries, `-o -` for stdout.
- Exit codes: `0` success, `1` nothing to list or sitemap errors, `2` usage or file errors.
- Library API: `crawlSite`, `verifyUrls`, `listUrls`, `buildSitemaps`, `validateSitemap`, `robotsHint` and helpers.
