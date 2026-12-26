// Daily check of the tools: every page on desktop and phone, how fresh the data is, and GitHub. Read only: no wallet, no AI.
// Run by .github/workflows/tools-check.yml. Prints the problems and exits 1, or prints OK.
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { createRequire } from 'node:module';
const { chromium } = createRequire(process.env.PLAYWRIGHT_DIR || import.meta.url)('playwright-core');

const bad = [], sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const D = 'https://deftools.xyz/';
const PAGES = [['Home', D], ['Radar', 'https://aero.deftools.xyz/'], ['Stock Check', D + 'stocks.html'], ['Thesis', D + 'thesis.html'],
  ['Token Check', D + 'check.html'], ['Arc', D + 'arc.html'], ['Navigator', D + 'navigator.html'], ['Directory', D + 'directory.html'],
  ['Shield', D + 'shield.html'], ['Pool Guard', D + 'guard.html'], ['Kit', D + 'kit/'], ['Night Shift', 'https://night.deftools.xyz/']];
const ERR = /[^\n]*(\bNaN\b|\bundefined\b|could not (load|read|check)|did not answer|not available right now|failed to load|is unavailable)[^\n]*/i;
const OLD_AERO = '940181a94a35a4569e4529a3cdfb74e38fd98631';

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
      pick: document.getElementById('arAnswerText')?.innerText || '', pace: document.getElementById('arPace47')?.innerText || '',
      stocks: [...document.querySelectorAll('#tbl tbody tr')].map((t) => t.innerText) }), OLD_AERO);
    if (!i.h1 || i.text.length < 300) out.push('the page is almost empty');
    const m = i.text.match(ERR); if (m) out.push('on screen: "' + m[0].trim().slice(0, 140) + '"');
    if (i.over > 2) out.push('wider than the screen by ' + i.over + ' px');
    if (js.length) out.push('script error: ' + js[0]);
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
    if (url.includes('stocks.html')) {
      const said = i.text.match(/The (\d+) you can buy and sell without losing more than about ([\d.]+)%/);
      if (!said) out.push('the sentence with the number of stocks is gone, update this check');
      else {
        if (+said[1] !== i.stocks.length) out.push(`says ${said[1]} stocks, the table has ${i.stocks.length}`);
        // Round trip is the only percentage without a sign; borrowing reads "up to 65% · 3.7%".
        const over = i.stocks.filter((s) => { const m = s.replace(/up to.*/s, '').match(/[+−-]?[\d.]+%/g)?.filter((x) => /^\d/.test(x)) || []; return m.length && parseFloat(m[m.length - 1]) > +said[2]; });
        if (over.length) out.push(`a $1,000 round trip now costs more than the promised ${said[2]}%: ${over.map((s) => s.trim().split(/\s/)[0]).join(', ')}`);
      }
    }
  } catch (e) { out.push('did not open: ' + e.message.split('\n')[0].slice(0, 120)); }
  await c.close();
  return out;
}

async function pages() {
  let b; try { b = await chromium.launch({ channel: 'chrome' }); } catch { b = await chromium.launch(); }
  const jobs = PAGES.flatMap(([n, u]) => [[n, u, false], [n, u, true]]);
  const worker = async () => { for (let j; (j = jobs.shift());) {
    let r = await look(b, j[1], j[2]);
    if (r.length) { await sleep(8000); const again = await look(b, j[1], j[2]); r = r.filter((x) => again.some((y) => y.slice(0, 12) === x.slice(0, 12))); } // seen twice = real
    r.forEach((x) => bad.push(`${j[0]}${j[2] ? ' (phone)' : ''}: ${x}\n${j[1]}`));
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

await Promise.all([pages(),
  age('Radar', 4, async () => Date.parse(JSON.parse(await get('https://aero.deftools.xyz/data/v3.json')).checkedAt)),
  age('Sale depth of stocks (Stock Check)', 100, async () => JSON.parse(await get('https://raw.githubusercontent.com/araxis33/base-tools/stocks-data/exit-depth.json')).ts),
  age('Home boards', 3, branch('boards-data')), age('Navigator', 14, branch('nav-data')), age('Stock memes', 6, branch('memes-data')), age('Arc', 50, branch('arc-data')),
  github().catch((e) => bad.push('GitHub was not checked: ' + e.message.split('\n')[0].slice(0, 120)))]);
console.log(bad.length ? bad.map((x) => '- ' + x.replace('\n', ' ')).join('\n') : `OK: ${PAGES.length} pages on desktop and phone, data and GitHub`);
process.exitCode = bad.length ? 1 : 0;
