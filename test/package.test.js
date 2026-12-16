import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('package name is scoped, the command keeps its name', () => {
  // The unscoped name belongs to an unrelated, older package on npm.
  assert.equal(pkg.name, '@asimcreative/sitemap-generator-cli');
  assert.deepEqual(Object.keys(pkg.bin), ['sitemap-generator-cli']);
});

test('the library import shown in the README resolves by package name', async () => {
  const lib = await import('@asimcreative/sitemap-generator-cli');
  for (const name of ['crawlSite', 'buildSitemaps', 'validateSitemap']) {
    assert.equal(typeof lib[name], 'function', name);
  }
});
