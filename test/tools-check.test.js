import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PAGES, stockProblems } from '../scripts/tools-check.mjs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const home = 'https://deftools.xyz/';

// Read the two menu lists without running browser code. Base.org is an external resource.
const menu = [...read('theme.js').matchAll(/const (?:primary|more)\s*=\s*(\[[\s\S]*?\]);/g)];
const pages = menu.flatMap(([, list]) =>
  [...list.matchAll(/\[\s*['"]([^'"]*)['"]\s*,\s*['"]([^'"]+)['"]\s*\]/g)]
    .map(([, path, name]) => [name, new URL(path, home).href])
    .filter(([, url]) => url !== 'https://base.org/'));

test('daily checks cover the main menu and All tools', () => {
  assert.equal(menu.length, 2);
  assert.deepEqual(PAGES, pages);
});

test('README and llms.txt list the tools under their current names and URLs', () => {
  const tools = pages.filter(([, url]) => url !== home);
  const links = text => [...text.matchAll(/^(?:\||-) \[([^\]]+)\]\(([^)]+)\)/gm)]
    .map(([, name, url]) => [name, url]);
  assert.deepEqual(links(read('README.md')), tools);
  assert.deepEqual(links(read('llms.txt').split('## Data and source code')[0]), tools);
});

test('sitemap includes each main-domain page once and leaves out other hosts', () => {
  const urls = [...read('sitemap.xml').matchAll(/<loc>([^<]+)<\/loc>/g)].map(m => m[1]);
  assert.equal(new Set(urls).size, urls.length);
  for (const url of urls) assert.equal(new URL(url).origin, new URL(home).origin);
  for (const [, url] of pages) {
    if (url.startsWith(home)) assert.ok(urls.includes(url), 'Missing from sitemap: ' + url);
  }
});

test('Stock Check compares the header count with stock rows even without a cost claim', () => {
  const table = { count: 1, stocks: [{ symbol: 'NVDAc', cost: 0.12 }], description: '' };
  assert.deepEqual(stockProblems(table), []);
  assert.deepEqual(stockProblems({ ...table, count: 2 }), ['says 2 stocks, the table has 1']);
  assert.deepEqual(stockProblems({ ...table, count: 0 }), ['missing stock count']);
});

test('Stock Check flags missing quotes and costs above the published round-trip limit', () => {
  const description = read('stocks.html').match(/<meta name="description" content="([^"]+)"/)[1];
  const check = cost => stockProblems({ count: 1, description, stocks: [{ symbol: 'NVDAc', cost }] });
  assert.deepEqual(check(1.50), []);
  assert.match(check(1.51)[0], /1\.5%: NVDAc/);
  assert.deepEqual(check(NaN), ['no round-trip quotes loaded']);
});
