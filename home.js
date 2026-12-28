(function(){
  'use strict';
  const $=id=>document.getElementById(id);
  const openStock=t=>location.assign('/stocks.html#'+encodeURIComponent(t.s));
  $('findStock').onsubmit=e=>{
    e.preventDefault();
    const q=$('ticker').value.trim().toLowerCase().replace(/^\$/,'');
    const token=ThesisCore.TOKENS.find(t=>[t.s,t.s.replace(/c$/,''),t.co].some(n=>n.toLowerCase()===q));
    const matches=ThesisCore.TOKENS.filter(t=>q&&t.co.toLowerCase().includes(q));
    if(token||matches.length===1)openStock(token||matches[0]);
    else $('stockError').textContent=matches.length?'More than one company matches. Use its ticker.':'Enter a ticker from Stock Check.';
  };
  for(const b of document.querySelectorAll('[data-pick]'))b.onclick=()=>openStock({s:b.dataset.pick});
  $('sampleView').onclick=()=>$('sample-report').showModal();
  $('findToken').onsubmit=e=>{
    e.preventDefault();
    const a=$('address').value.trim();
    if(!/^0x[0-9A-Fa-f]{40}$/.test(a)){$('tokenError').textContent='Enter a full 0x token address.';return}
    // Preserve the original explicit submit. Ordinary navigation never runs a check.
    location.assign('/check.html?a='+a+'&go=1');
  };
  function price(n){
    if(!Number.isFinite(n))return '—';
    return '$'+(n>=1?n.toLocaleString('en-US',{maximumFractionDigits:2,minimumFractionDigits:2}):n>=.01?n.toFixed(4):n.toPrecision(3));
  }
  const boards=[...document.querySelectorAll('.ticks')];
  const stamp=$('boardTime');
  function fill(data){
    const timestamps=[];
    ['gainers','losers','stocks'].forEach((key,i)=>{
      const host=boards[i], source=data[key], items=source?.items?.slice(0,10);
      host.replaceChildren();
      if(!items?.length){host.textContent='No rows available';return}
      if(source.ts)timestamps.push(source.ts);
      const largest=Math.max(.001,...items.map(t=>Math.abs(t.change24h)||0));
      for(const [rank,t] of items.entries()){
        const row=document.createElement('div'), ch=t.change24h, name=String(t.symbol||'?');
        row.className='tick '+(ch>=0?'gain':'loss');
        row.setAttribute('role','listitem');
        row.innerHTML='<i aria-hidden="true"></i><b><a></a></b><em aria-hidden="true"></em><span></span><strong></strong>';
        const [mark,symbol,bar,value,pct]=row.children;
        mark.style.setProperty('--hue',[224,266,26,164,337,210,270,197,319,303][(rank+i*3)%10]);
        mark.textContent=name[0];symbol.firstChild.textContent=name;
        symbol.firstChild.href=i===2?'/stocks.html#'+encodeURIComponent(name):/^0x[0-9a-f]{40}$/i.test(t.contract)?'/check.html?a='+t.contract:'/markets.html';
        bar.style.setProperty('--bar',(Math.abs(ch)||0)/largest*100+'%');
        value.textContent=price(t.price);
        pct.textContent=Number.isFinite(ch)?(ch>0?'+':'')+ch.toFixed(1)+'%':'—';
        host.append(row);
      }
    });
    const time=Math.min(...timestamps);
    stamp.textContent=timestamps.length?(Date.now()-time>3600000?'Delayed · ':'As of ')+new Date(time).toLocaleString('en-GB',{day:'numeric',month:'short',hour:'2-digit',minute:'2-digit',timeZone:'UTC'})+' UTC':'Market data unavailable';
    $('expand').hidden=!boards.some(b=>b.childElementCount>5);
  }
  $('expand').hidden=true;
  $('expand').onclick=()=>{
    const open=$('markets').classList.toggle('full');
    $('expand').textContent=open?'Show fewer':'Show top 10';
    $('expand').setAttribute('aria-expanded',String(open));
  };
  fetch('https://deftools-check.araxis67.workers.dev/boards',{signal:AbortSignal.timeout(12000)})
    .then(r=>r.ok?r.json():{}).then(fill).catch(()=>fill({}));
})();
