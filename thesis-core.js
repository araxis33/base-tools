/* Thesis — the logic that decides money, kept apart from the page so it can be
   tested without a browser. thesis.html loads this file first; the tests in
   test/ require it directly. Nothing here touches the DOM or the network. */
(function (root) {
  "use strict";

  /* The Coinbase Tokenized Stocks this site offers: the ones with a real
     market on Base. Coinbase lists several hundred (base.org/stocks), most of
     them without anyone to trade against, so on 22.12.2026 every one was
     measured: buy $1,000 through KyberSwap, sell it straight back. The 42 here
     lost at most 1.5% in every run. These addresses are
     the whole point of the list: any other contract using these tickers on
     Base was not issued by Coinbase. All 42 carry 8 decimals, checked
     onchain. scripts/check-stock-list.js looks for these addresses in
     base.org's own /api/stocks every day. */
  var TOKENS = [
    {s:"NVDAc",  co:"NVIDIA",        a:"0xb20000000000000000000078ee7ce2fE4908108C", tags:["ai","chips","semis","nvidia","gpu","hardware","tech"]},
    {s:"METAc",  co:"Meta",          a:"0xb2000000000000000000008bC8786B856E61707C", tags:["ai","social","meta","facebook","ads","tech"]},
    {s:"AAPLc",  co:"Apple",         a:"0xb200000000000000000000C2e324d24d7eEcd1fb", tags:["apple","consumer","hardware","phones","tech"]},
    {s:"GOOGLc", co:"Alphabet",      a:"0xb2000000000000000000002D0BA3164cc74f58B7", tags:["ai","cloud","google","alphabet","search","ads","tech"]},
    {s:"AMZNc",  co:"Amazon",        a:"0xb200000000000000000000d9192b6B456483C2E8", tags:["cloud","amazon","retail","ecommerce","aws","tech"]},
    {s:"MSFTc",  co:"Microsoft",     a:"0xB200000000000000000000Ab99cFa739E253872B", tags:["ai","cloud","microsoft","software","azure","tech"]},
    {s:"MSTRc",  co:"Strategy",      a:"0xb2000000000000000000004884b426556b92883d", tags:["bitcoin","btc","crypto","strategy","microstrategy","treasury"]},
    {s:"SNDKc",  co:"SanDisk",       a:"0xb200000000000000000000397293Cb8cda9a10c5", tags:["memory","storage","chips","semis","sandisk","hardware"]},
    {s:"SPCXc",  co:"SpaceX",        a:"0xb2000000000000000000007b9fcbd005511aCBd5", tags:["space","spacex","rockets","satellites","defense","frontier"]},
    {s:"TSLAc",  co:"Tesla",         a:"0xb2000000000000000000001e800a7f5189430cD0", tags:["tesla","ev","cars","robots","energy","musk","frontier"]},
    {s:"AMDc",   co:"AMD",           a:"0xB2000000000000000000000d8ce462E99ee7A47B", tags:["ai","chips","semis","amd","gpu","hardware","tech"]},
    {s:"AVGOc",  co:"Broadcom",      a:"0xB200000000000000000000Fc737aeA6196aB5a4c", tags:["ai","chips","semis","broadcom","networking","tech"]},
    {s:"BEc",    co:"Bloom Energy",  a:"0xb20000000000000000000016f9dfe862feBA122b", tags:["energy","power","bloom","fuel cells","hydrogen","clean"]},
    {s:"HIMSc",  co:"Hims & Hers",   a:"0xB20000000000000000000043a599976181Bcf336", tags:["hims","health","healthcare","telehealth","consumer"]},
    {s:"LLYc",   co:"Eli Lilly",     a:"0xB200000000000000000000f1a0F91e34892E4718", tags:["lilly","pharma","drugs","health","healthcare","biotech","weight loss","glp-1"]},
    {s:"MRNAc",  co:"Moderna",       a:"0xB200000000000000000000e215e9B76ecBA02468", tags:["moderna","pharma","biotech","vaccines","health","healthcare"]},
    {s:"MRVLc",  co:"Marvell",       a:"0xB200000000000000000000eC3c4c7395Cc609813", tags:["ai","chips","semis","marvell","networking","tech"]},
    {s:"NFLXc",  co:"Netflix",       a:"0xb20000000000000000000058B8c947e44011dFE6", tags:["netflix","streaming","media","entertainment","tech"]},
    {s:"ORCLc",  co:"Oracle",        a:"0xb200000000000000000000347AFbA223D7B6b63C", tags:["ai","cloud","oracle","software","database","tech"]},
    {s:"TTWOc",  co:"Take-Two",      a:"0xB200000000000000000000f720C26062Bc3067Da", tags:["take-two","games","gaming","gta","entertainment"]},
    {s:"ANTc",   co:"Anthropic",    a:"0xb20000000000000000000016e38FD364d271Ba28", tags:["ai","anthropic","claude","llm","frontier","tech"]},
    {s:"GMEc",   co:"GameStop",      a:"0xb2000000000000000000007790ed6E48e06eD935", tags:["gamestop","games","gaming","retail","meme"]},
    /* added 22.12.2026 */
    {s:"IVVc",   co:"S&P 500 ETF",  a:"0xb200000000000000000000EdD89A22DAA6Fc7810", tags:["s&p","s&p 500","sp500","index","etf","market","ishares"]},
    {s:"IQQc",   co:"Nasdaq 100 ETF", a:"0xB20000000000000000000054E32549296d805CB2", tags:["nasdaq","nasdaq 100","index","etf","tech","ishares"]},
    {s:"SOXXc",  co:"Semiconductor ETF", a:"0xb200000000000000000000eFd976D1442314Ec82", tags:["semis","chips","semiconductor","semiconductors","etf","ishares"]},
    {s:"MUc",    co:"Micron",       a:"0xb200000000000000000000Fd2f87532B90095211", tags:["ai","memory","storage","chips","semis","micron","hardware","tech"]},
    {s:"MCDc",   co:"McDonald's",   a:"0xb200000000000000000000d2f4cf2f7DEBB244BB", tags:["mcdonalds","mcdonald","restaurants","food","fast food","consumer","dividends"]},
    {s:"BRK.Bc", co:"Berkshire Hathaway", a:"0xb20000000000000000000024170488e788CBbCb4", tags:["berkshire","hathaway","buffett","brk","insurance","finance"]},
    {s:"INTCc",  co:"Intel",        a:"0xB2000000000000000000004AFF16039bA04bdFBc", tags:["ai","chips","semis","intel","hardware","tech"]},
    {s:"PLTRc",  co:"Palantir",     a:"0xb2000000000000000000007d16372840dF4dAbbe", tags:["ai","palantir","software","data","defense","tech"]},
    {s:"CRWVc",  co:"CoreWeave",    a:"0xB200000000000000000000F111184A74720787E6", tags:["ai","coreweave","cloud","gpu","data centers","tech"]},
    {s:"SKHYc",  co:"SK hynix",     a:"0xb200000000000000000000187f7071D6E321a7d2", tags:["ai","hynix","memory","chips","semis","hardware","tech"]},
    {s:"CRCLc",  co:"Circle",       a:"0xB20000000000000000000019f6E7C675b73C2e4D", tags:["circle","stablecoin","stablecoins","crypto","payments","fintech","finance"]},
    {s:"HOODc",  co:"Robinhood",    a:"0xb2000000000000000000006F944897540579D3f2", tags:["robinhood","broker","crypto","fintech","finance"]},
    {s:"ADBEc",  co:"Adobe",        a:"0xB20000000000000000000034533Ed3961f222Cd4", tags:["adobe","software","design","cloud","tech"]},
    {s:"KOc",    co:"Coca-Cola",    a:"0xb200000000000000000000ffef181DB6dC5ed6A3", tags:["coca cola","cocacola","coke","drinks","beverages","consumer","dividends"]},
    {s:"AAOIc",  co:"Applied Optoelectronics", a:"0xb200000000000000000000cf36D05963A3E2205c", tags:["ai","optoelectronics","optics","optical","photonics","data centers","networking","hardware"]},
    {s:"LITEc",  co:"Lumentum",     a:"0xB200000000000000000000eDA6C2c6F11E0F838f", tags:["ai","lumentum","optics","optical","photonics","lasers","networking","hardware"]},
    {s:"SNOWc",  co:"Snowflake",    a:"0xB2000000000000000000004AcDC9A922FCfBCc7f", tags:["ai","snowflake","cloud","data","database","software","tech"]},
    {s:"NOWc",   co:"ServiceNow",   a:"0xB20000000000000000000082Cd2C7801305808Df", tags:["ai","servicenow","cloud","software","tech"]},
    {s:"UBERc",  co:"Uber",         a:"0xb200000000000000000000cAE20cb1446462e24c", tags:["uber","rides","taxi","delivery","travel","consumer"]},
    {s:"WDCc",   co:"Western Digital", a:"0xb2000000000000000000008fde21a1F5c69FeC0b", tags:["western digital","storage","memory","hardware","tech"]}
  ];

  /* Offered here until 22.12.2026 and taken off for want of a market: the same
     $1,000 there and back lost 2% on the best of them and most of the money on
     the worst. They are still Coinbase's own tokens, so they are never called
     fakes, and a wallet that holds one sees it in Thesis and can sell it. */
  var RETIRED = [
    {s:"ASTSc",  co:"AST SpaceMobile", a:"0xB200000000000000000000B1a29cF17A1819288a", tags:["ast","spacemobile"]},
    {s:"CAKEc",  co:"Cheesecake Factory", a:"0xb200000000000000000000f215e4c890cfb7176b", tags:["cheesecake"]},
    {s:"DJTc",   co:"Trump Media",  a:"0xb200000000000000000000428E3a3eebBb20692B", tags:["trump","truth social"]},
    {s:"DUOLc",  co:"Duolingo",     a:"0xb200000000000000000000a613d12deafbbb1db7", tags:[]},
    {s:"HTZc",   co:"Hertz",        a:"0xb2000000000000000000002601C5C94F435da168", tags:[]},
    {s:"NVAXc",  co:"Novavax",      a:"0xb200000000000000000000c597c476fcf9aed3a8", tags:[]},
    {s:"PFEc",   co:"Pfizer",       a:"0xb20000000000000000000018fe7ec7d6dfeeb528", tags:[]},
    {s:"PMc",    co:"Philip Morris", a:"0xb2000000000000000000008fc2a8c23cf5937b66", tags:["philip morris"]},
    {s:"PTONc",  co:"Peloton",      a:"0xb2000000000000000000009272a491812842aa84", tags:[]},
    {s:"PYPLc",  co:"PayPal",       a:"0xb200000000000000000000450ad3abe5d4846c6e", tags:[]},
    {s:"QUBTc",  co:"Quantum Computing", a:"0xb200000000000000000000CA425ab42e07C35bC3", tags:["quantum"]},
    {s:"RBLXc",  co:"Roblox",       a:"0xB2000000000000000000005bd7AE89b9E6189Bb5", tags:[]},
    {s:"RDDTc",  co:"Reddit",       a:"0xb20000000000000000000066242d4067724cB7A1", tags:[]},
    {s:"SOUNc",  co:"SoundHound",   a:"0xb2000000000000000000002137743d4a01fe4e88", tags:["soundhound"]},
    {s:"WENc",   co:"Wendy's",      a:"0xb20000000000000000000044e3cd7a0e1028e57a", tags:["wendys"]},
    {s:"ANETc",  co:"Arista",       a:"0xB200000000000000000000E71D4E45D1421251cb", tags:[]},
    {s:"APPc",   co:"AppLovin",     a:"0xb20000000000000000000006f910a0e7BBD3c168", tags:[]},
    {s:"BMNRc",  co:"BitMine",      a:"0xB200000000000000000000eA2df44A307CaB279C", tags:[]},
    {s:"CRMc",   co:"Salesforce",   a:"0xB2000000000000000000006432a3a7991e718DBB", tags:["salesforce"]},
    {s:"GTLBc",  co:"GitLab",       a:"0xb200000000000000000000df14B76C292A32982d", tags:[]},
    {s:"LRCXc",  co:"Lam Research", a:"0xB20000000000000000000034975347FF1848AAb9", tags:["lam"]},
    {s:"QCOMc",  co:"Qualcomm",     a:"0xB2000000000000000000005672D78eFF30D24665", tags:[]},
    {s:"AMCc",   co:"AMC",          a:"0xB200000000000000000000CD7e6b8042cb7c2BB5", tags:[]},
    {s:"CMGc",   co:"Chipotle",     a:"0xB200000000000000000000E4A60215E10D6D8c2b", tags:[]},
    {s:"CVNAc",  co:"Carvana",      a:"0xb200000000000000000000Ffb10718f880A48274", tags:[]},
    {s:"LULUc",  co:"Lululemon",    a:"0xB200000000000000000000989dc22D3656717734", tags:[]},
    {s:"RIVNc",  co:"Rivian",       a:"0xB2000000000000000000003e4249C65bd6c037d9", tags:[]},
    {s:"JNJc",   co:"Johnson & Johnson", a:"0xb20000000000000000000090658e3f9b29E2f5C2", tags:["johnson"]},
    {s:"MRKc",   co:"Merck",        a:"0xb200000000000000000000241fe94fe97FcBf034", tags:[]},
    {s:"UNHc",   co:"UnitedHealth", a:"0xb200000000000000000000c367d37d07150182A2", tags:[]},
    {s:"MNSTc",  co:"Monster",      a:"0xb2000000000000000000005BCdE0a6926919FEF9", tags:[]},
    {s:"BACc",   co:"Bank of America", a:"0xB200000000000000000000E3e784CDF88Df2959d", tags:["bofa"]},
    {s:"SOFIc",  co:"SoFi",         a:"0xB2000000000000000000003eF37a7c863DC1482A", tags:[]},
    {s:"LUVc",   co:"Southwest",    a:"0xb200000000000000000000d5c0393796E92FCAB0", tags:[]},
    {s:"RKLBc",  co:"Rocket Lab",   a:"0xb200000000000000000000e8E50CBbb9a3861a3C", tags:["rocketlab"]},
    {s:"VRTc",   co:"Vertiv",       a:"0xB200000000000000000000b2E8dBA585B1ffB158", tags:[]},
    {s:"MPc",    co:"MP Materials", a:"0xB2000000000000000000003958003d801724F9d3", tags:["mp materials"]},
    {s:"VSTc",   co:"Vistra",       a:"0xB20000000000000000000079DC24fe2FBD09110f", tags:[]}
  ];

  var MIN_POOL_LIQUIDITY = 500;

  /* Well-known US companies with no market on Base: Coinbase has no token for
     them, or it has one that nobody trades (measured 22.12.2026). Naming one of
     them must say so out loud, not quietly vanish from the basket. */
  var NOT_ON_BASE = {
    jpmorgan: "JPMorgan", visa: "Visa",
    mastercard: "Mastercard", walmart: "Walmart", costco: "Costco", 
    pepsi: "PepsiCo", pepsico: "PepsiCo", disney: "Disney", nike: "Nike", boeing: "Boeing",
    ibm: "IBM", airbnb: "Airbnb", shopify: "Shopify",
    coinbase: "Coinbase", exxon: "ExxonMobil", chevron: "Chevron", starbucks: "Starbucks",
    tsmc: "TSMC", asml: "ASML",
    crowdstrike: "CrowdStrike", cloudflare: "Cloudflare",
    lucid: "Lucid", alibaba: "Alibaba", baidu: "Baidu", spotify: "Spotify", ford: "Ford",
    goldman: "Goldman Sachs", blackrock: "BlackRock", amgen: "Amgen",
    caterpillar: "Caterpillar", lockheed: "Lockheed Martin", supermicro: "Supermicro",
    ionq: "IonQ",
    smci: "Supermicro"
  };

  /* Words that carry no theme: they are never reported as "nothing matched". */
  var FILLER = ("and or the for with but plus some my want like into stocks stock shares share companies company " +
    "each per max maximum cap capped most more less only all any also exposure basket buy invest investing bet bets " +
    "big small names name theme themes sector sectors heavy light mostly mainly little bit lot lots of to in on at " +
    "a an i me no not without except minus skip drop than up just over under kind sort type stuff things thing " +
    "long term short good best top new old play plays world future next one two three ten percent pct weight " +
    "please give get make build portfolio index now").split(" ");

  /* "max 25% each", "cap at 30%", "no more than 20% per stock", "25% max":
     the largest share any one company may hold. Null when none is set. */
  var CAP_RE = /\b(?:max(?:imum)?|cap(?:ped)?(?:\s+at)?|at\s+most|no\s+more\s+than|up\s+to)\s*(\d{1,2})\s*(?:%|percent|pct)|\b(\d{1,2})\s*(?:%|percent|pct)\s*(?:max(?:imum)?|cap|tops)\b/;
  function parseCap(text) {
    var m = CAP_RE.exec(String(text).toLowerCase());
    if (!m) return null;
    var n = parseInt(m[1] || m[2], 10);
    return n >= 1 && n <= 99 ? n : null;
  }

  /* Whole percents that add up to 100 with no company above the cap. Slices
     over the cap give their excess to the others in proportion to what those
     already hold, repeated until nothing is over. When the cap cannot be met
     (four stocks under a 20% cap) every stock sits at the cap and `short`
     says how much of the 100 is left unplaced. */
  function applyCap(weights, cap) {
    var syms = Object.keys(weights || {}).filter(function (s) { return weights[s] > 0; });
    var out = {};
    if (!syms.length || !(cap > 0)) { syms.forEach(function (s) { out[s] = weights[s]; }); return {weights: out, short: 0, trimmed: []}; }
    var total = syms.reduce(function (a, s) { return a + weights[s]; }, 0);
    if (cap * syms.length < 100) {
      syms.forEach(function (s) { out[s] = cap; });
      return {weights: out, short: 100 - cap * syms.length, trimmed: syms.filter(function (s) { return weights[s] / total * 100 > cap; })};
    }
    var share = {}, fixed = {};
    syms.forEach(function (s) { share[s] = weights[s] / total * 100; });
    var trimmed = syms.filter(function (s) { return share[s] > cap + 1e-9; });
    for (var guard = 0; guard < syms.length; guard++) {
      var over = syms.filter(function (s) { return !fixed[s] && share[s] > cap + 1e-9; });
      if (!over.length) break;
      over.forEach(function (s) { fixed[s] = true; share[s] = cap; });
      var left = 100 - syms.filter(function (s) { return fixed[s]; }).length * cap;
      var free = syms.filter(function (s) { return !fixed[s]; });
      var freeSum = free.reduce(function (a, s) { return a + share[s]; }, 0);
      free.forEach(function (s) { share[s] = freeSum > 0 ? share[s] / freeSum * left : left / free.length; });
    }
    /* whole percents: floor, then hand the crumbs to the largest remainders that still fit under the cap */
    var given = 0;
    syms.forEach(function (s) { out[s] = Math.floor(share[s] + 1e-9); given += out[s]; });
    var order = syms.slice().sort(function (a, b) { return (share[b] - out[b]) - (share[a] - out[a]); });
    for (var i = 0; given < 100 && i < order.length * 2; i++) {
      var s = order[i % order.length];
      if (out[s] < cap) { out[s] += 1; given += 1; }
    }
    return {weights: out, short: 0, trimmed: trimmed};
  }

  /* ---------- thesis parsing ---------- */
  /* Deliberately dumb and fully visible: words are matched against tickers,
     company names and tags. "no x" / "without x" removes. A company's weight
     is how many of your words it answers to, which the user then drags
     around. */
  function parseThesis(text, tokens) {
    tokens = tokens || TOKENS;
    var cap = parseCap(text);
    var t = " " + String(text).toLowerCase().replace(CAP_RE, " ").replace(/[^a-z0-9\s&-]/g, " ").replace(/\s+/g, " ") + " ";
    var score = {}, dropped = {}, why = [], seen = [];
    var wordsOf = function (tk) {
      /* The sentence lost its dots and apostrophes above, so the names lose
         them too: "BRK.Bc" is looked for as "brk bc", "McDonald's" as "mcdonald s".
         A ticker root of two letters is an ordinary word: "be" (Bloom Energy)
         and "mu" (Micron) would fire on "want to be in AI", and so would "now"
         (ServiceNow). Those stocks still answer to their full ticker, name and tags. */
      var plain = function (x) { return x.toLowerCase().replace(/[^a-z0-9\s&-]/g, " "); };
      var root = plain(tk.s).replace(/c$/, "");
      return [plain(tk.s), root.length >= 3 && !/^(now|app)$/.test(root) ? root : "", plain(tk.co)].concat(tk.tags);
    };
    var hitsOf = function (tk) {
      var hits = [];
      wordsOf(tk).forEach(function (w) {
        /* two letters is fine because matching is whole-word only: "ai" is a
           real tag, "ev" is a real tag, neither can fire inside another word */
        if (w.length < 2) return;
        if (hits.indexOf(w) > -1) return;
        if (t.indexOf(" " + w + " ") > -1 || t.indexOf(" " + w + "s ") > -1) hits.push(w);
      });
      /* one mention counts once: "brk b" is not also "brk", "coca cola" not also "cola" */
      return hits.filter(function (w) {
        return !hits.some(function (x) { return x !== w && (" " + x + " ").indexOf(" " + w + " ") > -1; });
      });
    };
    /* "no tesla", "without chips", "minus the ev stuff" all remove */
    var refused = function (hits) {
      return hits.some(function (w) {
        return new RegExp("(no|not|without|except|minus|skip|drop)\\s+(\\w+\\s+){0,2}" + w).test(t);
      });
    };

    /* "ai chips and cloud" counts twice for NVIDIA (ai, chips) and once for
       Amazon (cloud). Crude, but you can read it off your own sentence. */
    tokens.forEach(function (tk) {
      var hits = hitsOf(tk);
      if (!hits.length) return;
      hits.forEach(function (w) { seen.push(w); });
      if (refused(hits)) { dropped[tk.s] = true; return; }
      score[tk.s] = hits.length;
      hits.forEach(function (w) { if (why.indexOf(w) < 0) why.push(w); });
    });

    /* What the sentence asked for that this list cannot give: a company with
       no market on Base, or a word no stock answers to. Both are shown, never
       silently dropped. Words after "no"/"without" are wishes to leave out,
       so they are not reported. */
    var notOnBase = [], unmatched = [];
    RETIRED.forEach(function (tk) {
      var hits = hitsOf(tk);
      if (!hits.length) return;
      hits.forEach(function (w) { seen.push(w); });
      if (!refused(hits)) notOnBase.push(tk.co);
    });
    var covered = seen.join(" ").split(/[\s-]+/);
    t.trim().split(" ").forEach(function (w) {
      if (w.length < 3 || /^\d+$/.test(w) || FILLER.indexOf(w) > -1) return;
      var stem = w.replace(/s$/, "");
      if (covered.indexOf(w) > -1 || covered.indexOf(stem) > -1 || seen.indexOf(w) > -1) return;
      if (new RegExp("(no|not|without|except|minus|skip|drop)\\s+(\\w+\\s+){0,2}" + w + "\\b").test(t)) return;
      var name = NOT_ON_BASE[w] || NOT_ON_BASE[stem];
      if (name) { if (notOnBase.indexOf(name) < 0) notOnBase.push(name); }
      else if (unmatched.indexOf(w) < 0) unmatched.push(w);
    });

    var syms = Object.keys(score);
    if (!syms.length) return {weights: null, why: [], dropped: Object.keys(dropped), cap: cap, notOnBase: notOnBase, unmatched: unmatched};

    var sum = syms.reduce(function (a, s) { return a + score[s]; }, 0);
    var w = {}, given = 0;
    syms.forEach(function (s) { w[s] = Math.floor(score[s] / sum * 100); given += w[s]; });
    /* hand the rounding crumbs to the strongest match */
    var top = syms.reduce(function (a, b) { return score[b] > score[a] ? b : a; }, syms[0]);
    w[top] += 100 - given;
    var capped = cap ? applyCap(w, cap) : null;
    return {weights: capped ? capped.weights : w, why: why, dropped: Object.keys(dropped),
            cap: cap, capShort: capped ? capped.short : 0, notOnBase: notOnBase, unmatched: unmatched};
  }

  /* ---------- pools ---------- */
  /* Turns DexScreener's pairs for one token into what the page prices from:
     the deepest sane pool, the priciest sane pool, and the pools that are not
     venues at all.

     A pool far away from the others is not a venue, it is a trap: nobody is
     arbitraging it because nobody trades there. The reference cannot be the
     deepest pool, though — a pool quoting forty times the real price reports
     forty times the liquidity to match, so the trap can sit at the top. TSLAc
     did exactly that on 11.09: $14,460 in a pool holding $264k of paper,
     against two real pools at $364. The median price is immune to one
     outlier, so it decides who is sane; depth only ranks the survivors. */
  function summarisePools(pairs, token) {
    var mine = (pairs || []).filter(function (p) {
      return p.chainId === "base"
        && p.baseToken && p.baseToken.address
        && p.baseToken.address.toLowerCase() === token.a.toLowerCase()
        && p.priceUsd && parseFloat(p.priceUsd) > 0
        && p.liquidity && p.liquidity.usd >= MIN_POOL_LIQUIDITY;
    }).map(function (p) {
      return {
        dex: p.dexId,
        price: parseFloat(p.priceUsd),
        liq: p.liquidity.usd,
        vol: (p.volume && p.volume.h24) || 0,
        chg: (p.priceChange && p.priceChange.h24) || 0,
        quote: (p.quoteToken && p.quoteToken.symbol) || "",
        url: p.url
      };
    });
    if (!mine.length) return null;
    mine.sort(function (a, b) { return b.liq - a.liq; });

    var ordered = mine.map(function (p) { return p.price; }).sort(function (a, b) { return a - b; });
    var ref = ordered[Math.floor(ordered.length / 2)];
    var isSane = function (p) { return p.price > ref * 0.5 && p.price < ref * 1.5; };
    var sane = mine.filter(isSane);
    var traps = mine.filter(function (p) { return !isSane(p); });
    var deep = sane[0];
    var worst = sane.reduce(function (a, b) { return b.price > a.price ? b : a; }, sane[0]);
    return {
      deep: deep, worst: worst, sane: sane, traps: traps,
      pools: sane.length,
      gap: (worst.price - deep.price) / deep.price * 100,
      tvl: sane.reduce(function (s, p) { return s + p.liq; }, 0),
      vol: sane.reduce(function (s, p) { return s + p.vol; }, 0)
    };
  }

  /* ---------- look-alikes ---------- */
  /* Tokens on Base that borrow a Coinbase stock's identity without being it.
     Two ways to borrow it, both seen live on 16.09:
       - the ticker: several launchpad tokens call themselves NVDAc, METAc,
         GOOGLc or AAPLc at other addresses;
       - the address: Coinbase's stocks all start 0xb2 and twenty zeros, and
         dozens of unrelated tokens (BLUECHIP, a live project, among them) sit
         at addresses that start the same way, so the prefix proves nothing.
     Input is DexScreener search results (any tokens, any chain); output is one
     entry per impostor address, most real money first. */
  var COINBASE_PREFIX = /^0xb2000000000000/i;

  function tickerRoot(sym) {
    return sym.replace(/c$/, "").toLowerCase();
  }

  /* Real money in a pool is the side that is NOT the token under suspicion.
     DexScreener's liquidity.usd values both sides at the pool's own price, and
     a token that seeds 750M of itself against 0.0004 ETH prices itself: the
     16.09 "NVDAc — NVIDIA Curenncy" pool reported $609,283 while holding about
     $2 of ETH. So only the other side counts. When the suspect is the base
     token, priceUsd / priceNative is the USD price of the quote token. */
  function backingUsd(p, suspectIsBase) {
    var L = p.liquidity || {};
    var price = parseFloat(p.priceUsd), native = parseFloat(p.priceNative);
    if (suspectIsBase) {
      if (!(L.quote > 0) || !(price > 0) || !(native > 0)) return 0;
      return L.quote * (price / native);
    }
    if (!(L.base > 0) || !(price > 0)) return 0;
    return L.base * price;
  }

  function findLookalikes(pairs, tokens) {
    tokens = tokens || TOKENS;
    var official = {};
    TOKENS.concat(RETIRED, tokens).forEach(function (t) { official[t.a.toLowerCase()] = t; });

    var found = {};
    (pairs || []).forEach(function (p) {
      if (p.chainId !== "base") return;
      var reported = (p.liquidity && p.liquidity.usd) || 0;
      [p.baseToken, p.quoteToken].forEach(function (tk, i) {
        if (!tk || !tk.address) return;
        var addr = tk.address.toLowerCase();
        if (official[addr]) return;

        var sym = String(tk.symbol || "");
        var name = String(tk.name || "");
        var reasons = [];
        tokens.forEach(function (t) {
          var root = tickerRoot(t.s);
          var s = sym.toLowerCase();
          /* Other issuers' stock tokens (xStocks' TSLAx and the like) are not
             impersonating anyone, so only Coinbase's own ticker shapes count. */
          if (s === t.s.toLowerCase() || s === root || s === "$" + t.s.toLowerCase()) {
            reasons.push({kind: "ticker", mimics: t.s});
          } else if (new RegExp("(^|[^a-z0-9])" + t.s.toLowerCase().replace(".", "\\.") + "([^a-z0-9]|$)").test(name.toLowerCase()) ||
                     (s.indexOf(root) === 0 && /coinbase/i.test(name))) {
            /* As a whole word: "Litecoin" is not wearing LITEc.
               The name has to borrow Coinbase's own label ("… (NVDAc)", "Coinbase
               Tesla"), not just the company: "Tesla xStock" is someone else's
               product, not a disguise. */
            reasons.push({kind: "name", mimics: t.s});
          }
        });
        if (COINBASE_PREFIX.test(addr)) reasons.push({kind: "prefix", mimics: null});
        if (!reasons.length) return;

        var entry = found[addr] || (found[addr] = {address: tk.address, symbol: sym, name: name, backing: 0, reportedLiquidity: 0, reasons: []});
        entry.backing += backingUsd(p, i === 0);
        entry.reportedLiquidity += reported;
        reasons.forEach(function (r) {
          var dup = entry.reasons.some(function (x) { return x.kind === r.kind && x.mimics === r.mimics; });
          if (!dup) entry.reasons.push(r);
        });
      });
    });

    return Object.keys(found).map(function (k) { return found[k]; })
      .sort(function (a, b) { return b.backing - a.backing; });
  }

  /* ---------- what was paid ---------- */
  /* Average cost of one stock in one wallet, from the explorer's ERC-20
     transfer lists: the stock's own, and USDC's. A transaction that brought
     the stock in and sent USDC out is a purchase at that price; one that sent
     the stock out shrinks the position at its average cost, whatever the
     reason (a sale, an LP deposit, a gift). Shares that arrived without USDC
     leaving in the same transaction — paid in ETH, moved from another wallet,
     taken out of a pool — have no price anyone can prove, so they are counted
     apart as unknownQty and never guessed at. Transfers are netted per
     transaction first: one swap can move the same token more than once.
     Items are Blockscout v2 token-transfer objects. */
  function costBasis(stockTransfers, usdcTransfers, owner) {
    var me = String(owner).toLowerCase();
    var signed = function (it) {
      var dec = parseInt(it.total && it.total.decimals, 10);
      var v = Number(it.total && it.total.value) / Math.pow(10, isNaN(dec) ? 0 : dec);
      var from = String(it.from && it.from.hash).toLowerCase();
      var to = String(it.to && it.to.hash).toLowerCase();
      if (from === me && to === me) return 0;
      return from === me ? -v : to === me ? v : 0;
    };

    var usdc = {};
    (usdcTransfers || []).forEach(function (it) {
      usdc[it.transaction_hash] = (usdc[it.transaction_hash] || 0) + signed(it);
    });

    var byTx = {}, order = [];
    (stockTransfers || []).forEach(function (it) {
      var h = it.transaction_hash;
      if (!byTx[h]) { byTx[h] = {ts: it.timestamp, qty: 0}; order.push(h); }
      byTx[h].qty += signed(it);
    });
    order.sort(function (a, b) { return byTx[a].ts < byTx[b].ts ? -1 : byTx[a].ts > byTx[b].ts ? 1 : 0; });

    var known = 0, cost = 0, unknown = 0, buys = 0;
    order.forEach(function (h) {
      var q = byTx[h].qty;
      if (q > 0) {
        var u = usdc[h];
        if (u !== undefined && u < 0) { known += q; cost += -u; buys++; }
        else unknown += q;
      } else if (q < 0) {
        var held = known + unknown;
        if (held <= 0) return;
        var keep = Math.max(0, 1 - (-q) / held);
        known *= keep; cost *= keep; unknown *= keep;
      }
    });
    return {knownQty: known, cost: cost, unknownQty: unknown, buys: buys};
  }

  /* The explorer indexes behind the chain, so its history can disagree with
     the balance the node reports right now. The node wins: a shortfall is an
     outflow the history has not caught up with yet, and a surplus is shares
     whose purchase the history does not show. */
  function reconcileBasis(basis, chainQty) {
    var held = basis.knownQty + basis.unknownQty;
    if (!(chainQty > 0)) return {knownQty: 0, cost: 0, unknownQty: 0, buys: basis.buys};
    if (held > chainQty) {
      var keep = chainQty / held;
      return {knownQty: basis.knownQty * keep, cost: basis.cost * keep, unknownQty: basis.unknownQty * keep, buys: basis.buys};
    }
    return {knownQty: basis.knownQty, cost: basis.cost, unknownQty: basis.unknownQty + (chainQty - held), buys: basis.buys};
  }

  /* ---------- rebalance ---------- */
  /* Moves a wallet's stocks toward the basket's weights using only the money
     already in those stocks: the excess is sold for USDC, and that USDC (less
     `keep`, a margin for slippage and fees) buys what is short. No new money
     goes in, and nothing outside the stocks is touched.

     held:   [{s, qty, price}]   the wallet's Coinbase stocks
     target: {s: percent}        the basket, summing to about 100
     Returns {total, sells:[{s, qty, usd}], buys:[{s, usd}], rows:[...]} where
     a row says where each stock is and where it should be. Moves under
     `minUsd` are left alone: swapping a dollar costs more than it fixes. */
  function planRebalance(held, target, opts) {
    opts = opts || {};
    var minUsd = opts.minUsd != null ? opts.minUsd : 1;
    var keep = opts.keep != null ? opts.keep : 0.01;
    var price = {}, qty = {}, value = {};
    (held || []).forEach(function (h) {
      if (!(h.qty > 0) || !(h.price > 0)) return;
      price[h.s] = h.price; qty[h.s] = h.qty; value[h.s] = h.qty * h.price;
    });
    var total = Object.keys(value).reduce(function (a, s) { return a + value[s]; }, 0);
    var tsum = Object.keys(target || {}).reduce(function (a, s) { return a + (target[s] > 0 ? target[s] : 0); }, 0);
    var syms = Object.keys(value);
    Object.keys(target || {}).forEach(function (s) { if (target[s] > 0 && syms.indexOf(s) < 0) syms.push(s); });

    var rows = syms.map(function (s) {
      var want = tsum > 0 && target[s] > 0 ? total * target[s] / tsum : 0;
      var now = value[s] || 0;
      return { s: s, now: now, want: want, nowPct: total > 0 ? now / total * 100 : 0,
               wantPct: tsum > 0 && target[s] > 0 ? target[s] / tsum * 100 : 0, delta: want - now };
    });

    var sells = [], buys = [], proceeds = 0;
    rows.forEach(function (r) {
      if (r.delta < -minUsd && price[r.s]) {
        var q = Math.min(qty[r.s], -r.delta / price[r.s]);
        /* a stock that leaves the basket is sold whole, not to the last cent */
        if (!(target[r.s] > 0)) q = qty[r.s];
        sells.push({ s: r.s, qty: q, usd: q * price[r.s] });
        proceeds += q * price[r.s];
      }
    });
    var short = rows.filter(function (r) { return r.delta > minUsd; });
    var need = short.reduce(function (a, r) { return a + r.delta; }, 0);
    var budget = proceeds * (1 - keep);
    var scale = need > 0 ? Math.min(1, budget / need) : 0;
    short.forEach(function (r) {
      var usd = r.delta * scale;
      if (usd >= minUsd) buys.push({ s: r.s, usd: usd });
    });
    return { total: total, sells: sells, buys: buys, rows: rows, proceeds: proceeds };
  }

  /* The planned buys, cut down to the money the sale really brought: a stock left out of the
     sale, or sold for less, must not make step 2 reach into the wallet's other USDC. */
  function fitBuys(buys, proceeds, opts) {
    var min = (opts && opts.minUsd) || 0, budget = Math.max(0, proceeds || 0) * (1 - ((opts && opts.keep) || 0));
    var want = buys.reduce(function (a, b) { return a + b.usd; }, 0);
    var k = want > budget ? budget / want : 1;
    return buys.map(function (b) { return { s: b.s, usd: b.usd * k }; }).filter(function (b) { return b.usd >= min; });
  }

  var api = {
    fitBuys: fitBuys,
    planRebalance: planRebalance,
    TOKENS: TOKENS,
    RETIRED: RETIRED,
    MIN_POOL_LIQUIDITY: MIN_POOL_LIQUIDITY,
    parseThesis: parseThesis,
    parseCap: parseCap,
    applyCap: applyCap,
    NOT_ON_BASE: NOT_ON_BASE,
    summarisePools: summarisePools,
    findLookalikes: findLookalikes,
    costBasis: costBasis,
    reconcileBasis: reconcileBasis
  };

  if (typeof module !== "undefined" && module.exports) module.exports = api;
  else root.ThesisCore = api;
})(typeof window !== "undefined" ? window : globalThis);
