// Read-only subset of aero-vote-radar/docs/index.html. Keep split math in sync with Radar.
(function(){
const usd = (n) => {
  if (n === 0) return "$0";
  const sign = n < 0 ? "-" : "";
  const abs = Math.abs(n);
  return sign + (abs >= 1000 ? "$" + Math.round(abs).toLocaleString("en-US")
    : abs >= 1 ? "$" + abs.toFixed(2)
    : "$" + abs.toFixed(4));
};

const arMoveCost = (chain) => chain === "base" ? 0 : (arData.moveCostUsd && arData.moveCostUsd[chain] ? arData.moveCostUsd[chain].usd : null);

function dilutedPerDay(usdPerDay, votes, amount) {
  return amount > 0 ? usdPerDay * amount / (votes + amount) : 0;
}

const AR_MIN_WEIGHT = 100000;
const AR_MAX_POOLS = 3;
const AR_STEPS = 20;

const AR_CHAIN_NAMES = { base: "Base", ethereum: "Ethereum", optimism: "OP Mainnet", arbitrum: "Arbitrum", ink: "Ink", robinhood: "Robinhood Chain", arc: "Arc" };



let arChain = "all";

const arPerDay = (g) => g.feesUsdPerDay + g.incentivesUsdPerDay;
const arChainOf = (g) => g.chain || "base";
// sAERO the looked-up wallet already has in each pool, by "chain:gauge". The
// suggested split moves the whole stake, so it is left out of the pool's weight
// before diluting; otherwise it would count twice.
let arOwn = new Map();
const arW = (g) => Math.max(0, g.weight - (arOwn.get(arChainOf(g) + ":" + g.gauge.toLowerCase()) || 0));
// Pools worth ranking on the chosen network, best for `amount` first.
const arPools = (amount) =>
  arData.gauges
    .filter((g) => arW(g) >= AR_MIN_WEIGHT && arPerDay(g) > 0 && (arChain === "all" || arChainOf(g) === arChain))
    .map((g) => ({ g, mine: dilutedPerDay(arPerDay(g), arW(g), amount) }))
    .sort((a, b) => b.mine - a.mine);
// The suggested split since 3.11.2026: steady pools only, the ones whose weakest hour
// of the week paid most (src/v3History.ts steadyPick), split evenly. The hot top pick paid less
// than a typical pool in 2 of 3 windows before; hot pools stay in the table below.
// Since 17.11.2026 the move-in fee counts too: a stake stays put 47 h, so a pool on a new
// network outside Base only joins if its share earns that network's fee (arMoveCost) back
// within those 47 h. Small stakes stay on Base instead of paying more to move than the pool
// pays back; big stakes get the same steady pick as before. Unknown fee = left out.
const AR_HOLD_DAYS = 47 / 24;
const arEvenPct = (n) => Array.from({ length: n }, (_, i) => Math.floor(100 / n) + (i < 100 % n ? 1 : 0));
const arEvenSplit = (pools, amount) => {
  const pct = arEvenPct(pools.length);
  return pools.map((g, i) => ({ g, share: pct[i] / 100, perDay: dilutedPerDay(arPerDay(g), arW(g), amount * pct[i] / 100) }));
};
const arSteadySplit = (amount) => {
  const steady = arPools(amount).map((x) => x.g)
    .filter((g) => g.steady && g.steady.avgPer10k > 0 && g.steady.held >= AR_STEADY_SHARE * g.steady.of && arMoveCost(arChainOf(g)) !== null)
    .sort((a, b) => b.steady.minPer10k - a.steady.minPer10k);
  const picked = [];
  if (amount > 0) {
    // In steadiness order; a pool on a network not yet in the split must pay its fee back.
    // The smallest share an even split gives (33% of three), so the check never overstates.
    const share = amount * Math.min(...arEvenPct(AR_MAX_POOLS)) / 100;
    for (const g of steady) {
      if (picked.length === AR_MAX_POOLS) break;
      const c = arChainOf(g);
      const fee = picked.some((p) => arChainOf(p) === c) ? 0 : arMoveCost(c);
      if (dilutedPerDay(arPerDay(g), arW(g), share) * AR_HOLD_DAYS > fee) picked.push(g);
    }
  }
  if (!picked.length) {
    // No steady pool pays back its fee: the plain best split, over pools whose network has a
    // fee figure at all (an unknown fee is left out, not assumed free — same as arMoveCost's own
    // null). Profitability itself is left entirely to the loop below: filtering here by whether a
    // pool earns back its fee alone (at the full amount) used to exclude a network outright
    // whenever every one of its pools failed that solo test, even though splitting the amount
    // across two or more of that network's pools can out-earn any single one of them alone — the
    // same concavity splitAllocation's own greedy 5% steps relies on. That solo pre-filter could
    // reject a network the loop below would otherwise have kept, since the loop checks what the
    // split actually earns per network, combined across every pool of its that the split uses.
    let pools = arPools(amount).filter((x) => arMoveCost(arChainOf(x.g)) !== null).map((x) => x.g);
    let split = arSplit(pools, amount);
    // Checked again on the shares the split actually gives: drop a network whose pools
    // together don't pay its fee back, and split again without it.
    for (;;) {
      const earned = {};
      for (const s of split) earned[arChainOf(s.g)] = (earned[arChainOf(s.g)] || 0) + s.perDay * AR_HOLD_DAYS;
      const losing = Object.keys(earned).filter((c) => !(earned[c] > arMoveCost(c)));
      if (!losing.length) break;
      pools = pools.filter((g) => !losing.includes(arChainOf(g)));
      split = arSplit(pools, amount);
    }
    return { split, steady: false };
  }
  // Spread evenly (34/33/33): in the backtest the three together beat the single best.
  return { split: arEvenSplit(picked, amount), steady: true };
};

const arShortPool = (g) => g.pool.slice(0, 6) + "…" + g.pool.slice(-4);
const arSamePair = (g) => arData.gauges.filter((p) =>
  p.weight >= AR_MIN_WEIGHT && arChainOf(p) === arChainOf(g) &&
  p.gauge.toLowerCase() !== g.gauge.toLowerCase() &&
  ((p.symbol0 === g.symbol0 && p.symbol1 === g.symbol1) ||
   (p.symbol0 === g.symbol1 && p.symbol1 === g.symbol0)));
const arName = (g, inCell = false) => {
  if (!g.symbol0 || !g.symbol1) return arShortPool(g);
  const name = g.symbol0 + "/" + g.symbol1;
  const same = arSamePair(g);
  if (!same.length) return name;
  return name + (inCell ? "" : " (" + (g.kind || "?") + ")") +
    (same.some((p) => p.kind === g.kind) ? " " + arShortPool(g) : "");
};

// Greedy in 5% steps: each step goes where it adds the most after dilution,
// then the split is redone over the top AR_MAX_POOLS so it stays short enough to enter by hand.
function arSplit(pools, amount) {
  const run = (cands) => {
    const alloc = new Map(cands.map((g) => [g, 0]));
    const step = amount / AR_STEPS;
    for (let i = 0; i < AR_STEPS; i++) {
      let best = null, gain = -1;
      for (const g of cands) {
        const a = alloc.get(g);
        const d = dilutedPerDay(arPerDay(g), arW(g), a + step) - dilutedPerDay(arPerDay(g), arW(g), a);
        if (d > gain) { gain = d; best = g; }
      }
      alloc.set(best, alloc.get(best) + step);
    }
    return [...alloc].filter(([, a]) => a > 0).sort((x, y) => y[1] - x[1]);
  };
  if (!(amount > 0) || pools.length === 0) return [];
  let out = run(pools.slice(0, 15));
  if (out.length > AR_MAX_POOLS) out = run(out.slice(0, AR_MAX_POOLS).map(([g]) => g));
  return out.map(([g, a]) => ({ g, share: a / amount, perDay: dilutedPerDay(arPerDay(g), arW(g), a) }));
}

const AR_STEADY_SHARE = 0.75;
const $=id=>document.getElementById(id);
const stake=$('stake');
function line(parent,cls,pieces){
  const el=document.createElement('div');el.className=cls;
  pieces.forEach(([tag,value])=>{const x=document.createElement(tag);x.textContent=value;el.append(x)});
  parent.append(el);return el;
}
const rawAmount=()=>{
 const v=stake.value.trim().replace(/\s+/g,'');
 const cleaned=/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(v)?v.replaceAll(',',''):v.replace(',','.');
 if (!/^(?:\d+\.?\d*|\.\d+)$/.test(cleaned))return 0;
 const n=Number(cleaned);return n>0&&Number.isFinite(n)&&n<=Number.MAX_SAFE_INTEGER?n:0;
};
const format=n=>n.toLocaleString('en-US',{maximumFractionDigits:12});
function arRender(){
 const amount=rawAmount();
 const pools=arPools(amount);
 const {split,steady}=arSteadySplit(amount);
 const day=split.reduce((v,s)=>v+s.perDay,0);
 const nets=[...new Set(split.map(s=>arChainOf(s.g)))];
 const fees=nets.map(arMoveCost);
 const fee=fees.every(f=>f!==null)?fees.reduce((v,x)=>v+x,0):null;
 const net=fee===null?'—':usd(day*AR_HOLD_DAYS-fee);
 $('daily').textContent=split.length?usd(day):'—';
 $('net').textContent=split.length?net:'—';
 $('splitName').textContent=steady?'Steady split':'Pool split';
 $('chain').textContent=nets.length===1?AR_CHAIN_NAMES[nets[0]]:nets.length?nets.length+' networks':'All networks';
 $('fee').textContent=split.length?(fee===null?'Move-in fee unavailable':fee>0?'Est. move-in fee · $'+fee.toFixed(2):'Move-in · gas only'):'Estimate unavailable';
 $('spoken').textContent=split.length?'Estimated '+usd(day)+' per day, '+net+' over 47 hours after moving fees.':'No estimate';
 $('picks').replaceChildren();$('shares').replaceChildren();
 if(!split.length)line($('picks'),'none',[['span',amount?'No eligible pool in this scan.':'Enter a positive sAERO amount.']]);
 for(const [i,s] of split.entries()){
   const bar=document.createElement('b');bar.style.flex=String(s.share);$('shares').append(bar);
   const part=arName(s.g)+(nets.length>1?' · '+AR_CHAIN_NAMES[arChainOf(s.g)]:'');
   line($('picks'),'pick',[['i',''],['span',part],['b',Math.round(100*s.share)+'%']]);
 }
 const longest=Math.max($('daily').textContent.length,$('net').textContent.length);
 document.querySelector('.numbers').classList.toggle('long',longest>=7);stake.classList.toggle('price-small',stake.value.length>7);
}

function recentHistory(h) {
  const AR_RECORD_FROM = Date.parse("2026-10-28T22:47:15.785Z");

  const at = h.at.map((t) => Date.parse(t)), H = 3600000;
  const near = (t) => {
    let best = -1;
    at.forEach((x, i) => { if (Math.abs(x - t) <= 2 * H && (best < 0 || Math.abs(x - t) < Math.abs(at[best] - t))) best = i; });
    return best < 0 ? null : best;
  };
  const paid = (k, a, b) => { const p = h.pools[k]; return p && p[a] != null && p[b] != null ? p[a] + p[b] * 23 / 24 : null; };
  const names = new Map(arData.gauges.map((g) => [arChainOf(g) + ":" + g.gauge.toLowerCase(), arName(g) + (arChainOf(g) === "base" ? "" : " (" + (AR_CHAIN_NAMES[arChainOf(g)] || arChainOf(g)) + ")")]));
  let rebuilt = false, rows = 0, sumGot = 0, sumTyp = 0, wins = 0, first = null;
  let previous = null, omitted = 0;
  const windows = [];
  const done = Math.floor((at[at.length - 1] - AR_RECORD_FROM) / (47 * H));
  for (let n = 0; n < done; n++) {
    const t0 = AR_RECORD_FROM + 47 * n * H;
    const i0 = near(t0), i24 = near(t0 + 24 * H), i47 = near(t0 + 47 * H);
    if (i0 === null) continue;
    let pick = h.picks && h.picks[i0];
    if (!pick) {
      const back = [0, 1, 2, 3].map((d) => near(t0 - 24 * d * H)).filter((i) => i !== null);
      for (const [k, col] of Object.entries(h.pools)) {
        if (col[i0] == null || back.some((i) => col[i] == null)) continue;
        const avg = back.reduce((a, i) => a + col[i], 0) / back.length;
        if (!pick || avg > pick.per10k) pick = { pool: k, per10k: avg, rebuilt: true };
      }
    }
    if (!pick) continue;
    const chain = pick.pool.split(":")[0];
    const fee = chain === "base" || pick.pool === previous ? 0 : arMoveCost(chain);
    if (i24 === null || i47 === null) {
      if (windows.length) previous = pick.pool;
      continue;
    }
    const gross = paid(pick.pool, i24, i47);
    if (gross == null) {
      if (windows.length) previous = pick.pool;
      continue;
    }
    previous = pick.pool;
    const all = Object.keys(h.pools).filter((k) => h.pools[k][i0] != null).map((k) => paid(k, i24, i47)).filter((x) => x != null).sort((a, b) => a - b);
    const typical = all[Math.floor(all.length / 2)];
    const got = Number.isFinite(fee) ? gross - fee : null;
    if (got === null) omitted++;
    rebuilt = rebuilt || !!pick.rebuilt;
    windows.push({ i0, pick, got, typical });
  }

  const recent=$('recent');
  recent.replaceChildren();
  for(const {i0,pick,got} of windows.reverse().slice(0,3)){
    const name=names.get(pick.pool)||pick.pool.split(':')[1].slice(0,8)+'…';
    const row=line(recent,'pastrow',[['b',name],['span',usd(pick.per10k*47/24)],['strong',got==null?'—':usd(got)]]);
    const date=document.createElement('small');
    date.textContent=new Date(at[i0]).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'UTC'})+' UTC'+(pick.rebuilt?' · reconstructed':'');
    row.firstChild.append(date);
  }
  if(!windows.length)recent.textContent='No complete windows yet.';
}
function change(blur=false){
  const valid=rawAmount()>0;
  $('open').disabled=!valid;
  $('stakeError').textContent=!valid&&(blur||stake.value.trim())?'Enter an sAERO amount greater than zero.':'';
  stake.setAttribute('aria-invalid',String(!valid));
  if(arData)arRender();
}
stake.addEventListener('input',()=>change());
stake.addEventListener('blur',()=>change(true));
$('calc').onsubmit=e=>{
  e.preventDefault();
  if(!rawAmount()){change(true);stake.focus();return}
  const url=new URL(e.currentTarget.action);
  url.searchParams.set('amount',rawAmount());
  location.assign(url);
};
const scan=async file=>{
  const res=await fetch('https://aero.deftools.xyz/data/'+file+'.json',{cache:'no-cache',signal:AbortSignal.timeout(15000)});
  if(!res.ok)throw Error('Scan unavailable');
  return res.json();
};
$('recent').textContent='Loading history…';
scan('v3').then(data=>{
  if(data.status!=='live'||!data.gauges?.length)throw Error('No scan');
  arData=data;
  $('nNetworks').textContent=new Set(data.gauges.map(arChainOf)).size+' networks';
  const time=new Date(data.checkedAt);
  $('stampText').textContent='Scan · '+time.toLocaleString('en-GB',{day:'numeric',month:'short',year:'numeric',hour:'2-digit',minute:'2-digit',timeZone:'UTC'})+' UTC';
  change();
  scan('v3-history').then(recentHistory).catch(()=>{$('recent').textContent='History unavailable. Try the full radar.'});
}).catch(()=>{
  arData=null;
  $('splitName').textContent='Scan unavailable';
  $('fee').textContent='Open Radar to retry';
  $('recent').textContent='History unavailable. Try the full radar.';
});

})();
