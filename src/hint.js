// Suggests the robots.txt "Sitemap:" line so search engines can find the
// sitemap without a manual submission.

/**
 * @param robots      a RobotsTxt for the site, or null when it was not read
 * @param sitemapUrl  absolute URL the sitemap (or index) will be served from
 * Returns { robotsUrl, line, listed, others, text }.
 *   listed: true / false, or null when robots.txt was not read
 */
export function robotsHint(robots, sitemapUrl) {
  const robotsUrl = new URL('/robots.txt', sitemapUrl).href;
  const line = `Sitemap: ${sitemapUrl}`;
  if (!robots || robots.unreachable) {
    return { robotsUrl, line, listed: null, others: [], text: `Add this line to ${robotsUrl}:\n  ${line}` };
  }
  const listed = robots.sitemaps.includes(sitemapUrl);
  const others = robots.sitemaps.filter((s) => s !== sitemapUrl);
  let text;
  if (listed) {
    text = `${robotsUrl} already lists ${sitemapUrl}`;
  } else {
    text = `Add this line to ${robotsUrl}:\n  ${line}`;
    if (others.length) text += `\nIt currently lists: ${others.join(', ')}`;
  }
  return { robotsUrl, line, listed, others, text };
}
