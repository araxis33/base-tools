// Daily check of the tools: every page on desktop and phone, how fresh the data is, and GitHub. Read only: no wallet, no AI.
// Run by .github/workflows/tools-check.yml. Prints the problems and exits 1, or prints OK.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';

const bad = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const D = 'https://deftools.xyz/';
export const PAGES = [
  ['Home', D], ['Aero Radar', 'https://aero.deftools.xyz/'], ['Markets', D + 'markets.html'],
  ['Stock Check', D + 'stocks.html'], ['Thesis', D + 'thesis.html'], ['Token Check', D + 'check.html'],
  ['Night Shift', 'https://night.deftools.xyz/'], ['Pool Guard', D + 'guard.html'], ['Shield', D + 'shield.html'],
  ['Arc fees & pools', D + 'arc.html'], ['Arc Contract Check', 'https://check.deftools.xyz/'],
  ['Niche Navigator', D + 'navigator.html'], ['App directory', D + 'directory.html'], ['Free kit', D + 'kit/']
];
const ERR = /[^\n]*(\bNaN\b|\bundefined\b|could not (load|read|check)|did not answer|not available right now|failed to load|is unavailable)[^\n]*/i;
const OLD_AERO = '940181a94a35a4569e4529a3cdfb74e38fd98631';

// Stock Check shows the count in the header. Only the page description still quotes a cost limit.
export function stockProblems({ count, description, stocks }) {
  const issues = [];
  if (!count) issues.push('missing stock count');
  else if (count !== stocks.length) issues.push(`says ${count} stocks, the table has ${stocks.length}`);
  const limit = description.match(/([\d.]+)% on \$1,000/)?.[1];
  const quoted = stocks.filter(s => Number.isFinite(s.cost));
  if (stocks.length && !quoted.length) issues.push('no round-trip quotes loaded');
  else if (quoted.length < stocks.length) {
    // Both a pending cell (…) and an unavailable route (—) lack a usable quote.
    const missing = stocks.filter(s => !Number.isFinite(s.cost)).map(s => s.symbol);
    issues.push(`no round-trip quotes for ${missing.length} of ${stocks.length} stocks: ${missing.join(', ')}`);
  }
  if (limit) {
    const over = quoted.filter(s => s.cost > Number(limit));
    if (over.length) issues.push(`a $1,000 round trip now costs more than the promised ${limit}%: ${over.map(s => s.symbol).join(', ')}`);
  }
  return issues;
}

async function look(b, url, phone) {
  const c = await b.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 800 } });
  const out = [];
  try {
    const p = await c.newPage(), js = [];
    p.on('pageerror', (e) => js.push(e.message.slice(0, 120)));
    const r = await p.goto(url, { waitUntil: 'load', timeout: 30000 });
    await p.waitForTimeout(6000);
    if (!r || r.status() !== 200) out.push('answered ' + (r && r.status()));
    const i = await p.evaluate((old) => ({ text: document.body.innerText, h1: !!document.querySelector('h1'), over: document.documentElement.scrollWidth - innerWidth,
      old: [...document.querySelectorAll('a')].filter((a) => a.href.toLowerCase().includes(old)).length,
      pick: document.getElementById('arAnswerText')?.innerText || '', pace: document.getElementById('arPace47')?.innerText || '' }), OLD_AERO);
    if (!i.h1 || i.text.length < 300) out.push('the page is almost empty');
    const m = i.text.match(ERR); if (m) out.push('on screen: "' + m[0].trim().slice(0, 140) + '"');
    if (i.over > 2) out.push('wider than the screen by ' + i.over + ' px');
    if (js.length) out.push('script error: ' + js[0]);
    // Measure the open menu, where local page styles can change the layout.
    const menu = await p.evaluate(async () => {
      const details = document.querySelector('.dt-menu');
      if (!details) return null;
      details.open = true;
      await new Promise(requestAnimationFrame);
      const panel = details.querySelector('.dt-pop');
      const links = [...panel.querySelectorAll(':scope > a, .dt-small a')].filter(a => a.offsetWidth);
      const result = {
        width: panel.offsetWidth, height: panel.offsetHeight,
        urls: links.map(a => a.href),
        uneven: links.some(a => a.offsetHeight !== 44 || getComputedStyle(a).fontSize !== '15px')
      };
      details.open = false;
      return result;
    });
    const expected = [...PAGES.slice(phone ? 0 : 6).map(([, href]) => href), 'https://base.org/'];
    if (!menu || menu.urls.length !== expected.length || expected.some((href, i) => href !== menu.urls[i])) {
      out.push('All tools links differ from the shared menu');
    } else if (menu.uneven || menu.width !== (phone ? 290 : 260) || menu.height !== expected.length * 44 + 18) {
      out.push('All tools sizing differs from the shared menu');
    }
    if (i.old) out.push('links to the old AERO token');
    if (url.includes('aero.')) {
      const names = i.pick.split(/\s+on\s+\w+/)[0].split(/\d+% in /).slice(1).map((s) => s.replace(/(,| and)\s*$/, '').trim());
      if (!names.length) out.push('no suggestion in the headline');
      if (new Set(names).size < names.length) out.push('two pools with the same name in the suggestion');
    }
    // What a page claims must match what it shows: a page can open fine and still say something that stopped being true.
    if (url.includes('aero.')) {
      const live = JSON.parse(await get('https://aero.deftools.xyz/data/v3.json')).pace?.vsWeekly?.['47'];
      if (!live) out.push('the scan has no figure for how often moving pays');
      else if (Math.abs(parseFloat(i.pace) - live) > 0.03) out.push(`says moving every 47 h earns "${i.pace}", the scan counts ${live}`);
    }
    if (url === D + 'stocks.html') {
      const table = await p.evaluate(() => ({
        count: Number(document.getElementById('dtCount')?.textContent),
        description: document.querySelector('meta[name="description"]')?.content || '',
        // Read the $1,000 cost cell only. Exclude expanded details, price gaps and borrowing rates.
        stocks: [...document.querySelectorAll('#rows tr.row[data-s]')].map(row => ({
          symbol: row.dataset.s, cost: parseFloat(row.cells[4]?.textContent)
        }))
      }));
      out.push(...stockProblems(table));
    }
    if (url === D + 'markets.html') {
      const failed = await p.evaluate(() => ['gainers', 'losers', 'stocks'].filter(name => {
        const column = document.getElementById('col-' + name);
        return !column || column.querySelector('[data-retry]') || !column.querySelector('.trend-row, .trend-empty > div');
      }));
      if (failed.length) out.push('market lists did not load: ' + failed.join(', '));
    }
    if (url === 'https://check.deftools.xyz/' && !(await p.locator('#form #addr').isVisible() && await p.locator('#form #check').isVisible())) {
      out.push('contract address form is missing');
    }
  } catch (e) { out.push('did not open: ' + e.message.split('\n')[0].slice(0, 120)); }
  await c.close();
  return out;
}

async function pages() {
  const { chromium } = createRequire(process.env.PLAYWRIGHT_DIR || import.meta.url)('playwright-core');
  let b; try { b = await chromium.launch({ channel: 'chrome' }); } catch { b = await chromium.launch(); }
  const jobs = PAGES.flatMap(([n, u]) => [[n, u, false], [n, u, true]]);
  const worker = async () => { for (let j; (j = jobs.shift());) {
    const first = await look(b, j[1], j[2]);
    if (!first.length) continue;
    await sleep(8000);
    const again = await look(b, j[1], j[2]);
    // Confirm the same problem twice, but report the latest list of missing symbols.
    const confirmed = again.filter((x) => first.some((y) => y.slice(0, 12) === x.slice(0, 12)));
    confirmed.forEach((x) => bad.push(`${j[0]}${j[2] ? ' (phone)' : ''}: ${x}\n${j[1]}`));
  } };
  await Promise.all([worker(), worker(), worker()]);
  await b.close();
}

const get = async (u) => { for (let n = 0; ; n++) { try { const r = await fetch(u, { signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error('answered ' + r.status); return await r.text(); } catch (e) { if (n) throw e; await sleep(4000); } } };
async function age(name, maxH, read) {
  try { const h = (Date.now() - await read()) / 36e5; if (!(h <= maxH)) bad.push(`${name}: data is ${Math.round(h)} h old, the limit is ${maxH} h`); }
  catch (e) { bad.push(`${name}: could not read the age of the data (${e.message.slice(0, 80)})`); }
}
const run = promisify(execFile);
const gh = async (...a) => { for (let n = 0; ; n++) { try { return (await run('gh', a, { encoding: 'utf8', timeout: 25000, windowsHide: true, maxBuffer: 2e7 })).stdout; } catch (e) { if (n) throw e; await sleep(4000); } } };
const branch = (b) => async () => Date.parse(JSON.parse(await gh('api', `repos/araxis33/base-tools/branches/${b}`)).commit.commit.committer.date);

async function github() {
  const repos = JSON.parse(await gh('repo', 'list', 'araxis33', '-L', '50', '--no-archived', '--source', '--json', 'name,isPrivate')).filter((r) => !r.isPrivate).map((r) => r.name);
  await Promise.all(repos.map(async (r) => {
    for (const i of JSON.parse(await gh('api', `repos/araxis33/${r}/issues?state=open&per_page=50`))) {
      // New from other people in the last two days. Our own bots and pull requests are not news.
      if (i.user.login === 'araxis33' || i.user.type === 'Bot' || Date.now() - Date.parse(i.created_at) > 48 * 36e5) continue;
      bad.push(`GitHub, new in ${r}: ${i.title.slice(0, 100)}
${i.html_url}`);
    }
    const last = {};
    for (const w of JSON.parse(await gh('api', `repos/araxis33/${r}/actions/runs?branch=main&status=completed&per_page=40`)).workflow_runs) last[w.name] ??= w;
    for (const w of Object.values(last)) if (w.conclusion === 'failure') bad.push(`GitHub ${r}: the "${w.name}" job failed\n${w.html_url}`);
  }));
}

// Importing the checks in unit tests must not start a browser or contact GitHub.
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  await Promise.all([pages(),
    age('Radar', 4, async () => Date.parse(JSON.parse(await get('https://aero.deftools.xyz/data/v3.json')).checkedAt)),
    age('Sale depth of stocks (Stock Check)', 100, async () => JSON.parse(await get('https://raw.githubusercontent.com/araxis33/base-tools/stocks-data/exit-depth.json')).ts),
    age('Home boards', 3, branch('boards-data')), age('Navigator', 14, branch('nav-data')), age('Stock memes', 6, branch('memes-data')), age('Arc', 50, branch('arc-data')),
    github().catch((e) => bad.push('GitHub was not checked: ' + e.message.split('\n')[0].slice(0, 120)))]);
  console.log(bad.length ? bad.map((x) => '- ' + x.replace('\n', ' ')).join('\n') : `OK: ${PAGES.length} pages on desktop and phone, data and GitHub`);
  process.exitCode = bad.length ? 1 : 0;
}
