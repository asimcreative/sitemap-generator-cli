import { test } from 'node:test';
import assert from 'node:assert/strict';
import { robotsHint } from '../src/hint.js';
import { RobotsTxt } from '../src/robots.js';

test('suggests the Sitemap line when robots.txt does not list it', () => {
  const hint = robotsHint(new RobotsTxt('User-agent: *\nDisallow: /admin\n'), 'https://example.com/sitemap.xml');
  assert.equal(hint.listed, false);
  assert.equal(hint.text, 'Add this line to https://example.com/robots.txt:\n  Sitemap: https://example.com/sitemap.xml');
});

test('says so when the sitemap is already listed', () => {
  const hint = robotsHint(new RobotsTxt('Sitemap: https://example.com/sitemap.xml\n'), 'https://example.com/sitemap.xml');
  assert.equal(hint.listed, true);
  assert.equal(hint.text, 'https://example.com/robots.txt already lists https://example.com/sitemap.xml');
});

test('mentions other sitemaps that are listed', () => {
  const hint = robotsHint(new RobotsTxt('Sitemap: https://example.com/wp-sitemap.xml\n'), 'https://example.com/sitemap.xml');
  assert.deepEqual(hint.others, ['https://example.com/wp-sitemap.xml']);
  assert.match(hint.text, /It currently lists: https:\/\/example.com\/wp-sitemap.xml$/);
});

test('works without robots.txt', () => {
  const hint = robotsHint(null, 'https://example.com/maps/sitemap.xml');
  assert.equal(hint.listed, null);
  assert.equal(hint.robotsUrl, 'https://example.com/robots.txt');
});
