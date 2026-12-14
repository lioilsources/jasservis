(() => {
  'use strict';
  const w=Workshop, el=id=>document.getElementById(id);
  const statuses={new:'K předání', waiting:'Čeká na aktivaci',expired:'Kód vypršel',active:'Aktivní',
    soon:'Hlas brzy končí',ended:'Hlas vypršel',blocked:'Blokováno',sold:'Vůz odpojen'};
  const names={issue:'Vydat QR kartičku',replace:'Vydat náhradní kód',transfer:'Převést na nový telefon',
    unblock:'Obnovit přístup',block:'Zablokovat přístup',renew:'Další servis',sale:'Prodej vozu',
    reset:'Obnovit výchozí ukázku',time:'Posunout datum'};
  const danger=['block','sale','reset'];
  let db, selected=0, timer;
  function notify(s,error=false) {
    const box=el('message');
    box.textContent=s;
    box.hidden=!s;
    box.classList.toggle('error',error);
    clearTimeout(timer);
    if(s&&!error)timer=setTimeout(()=>{box.hidden=true;},5000);
  }
  function guard(fn) {
    try {fn();} catch(err) {
      notify(err instanceof Error && !(err instanceof DOMException) && !(err instanceof SyntaxError)
        ?err.message:'Pro ukázku povolte ukládání dat prohlížeče nebo obnovte výchozí ukázku.',true);
      el('message').scrollIntoView({block:'nearest'});
    }
  }
  function node(tag,text,cls) {
    const n=document.createElement(tag); n.textContent=text;
    if(cls)n.className=cls;
    return n;
  }
  function tag(status) {return node('span',statuses[status],'badge '+status);}
  function fillList() {
    const query=el('filter').value.toLowerCase().trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
    const list=el('list'), menu=el('order');
    list.textContent=menu.textContent='';
    w.cars.forEach((car,i)=>{
      const status=w.state(db.rows[i],w.clock(db)).status;
      const option=node('option',car.model+' · '+statuses[status]);
      option.value=i; menu.append(option);
      const searchable=[car.order,car.model,car.vin,car.client].join(' ').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
      if(!searchable.includes(query))return;
      const button=node('button','');
      button.dataset.item=i;
      button.setAttribute('aria-pressed',String(i===selected));
      button.append(node('b',car.model),node('small',car.order+' · VIN …'+car.vin.slice(-6)),tag(status));
      button.onclick=()=>choose(i);
      list.append(button);
    });
    menu.value=String(selected);
    el('workbench').classList.toggle('outside',!list.querySelector('[aria-pressed=true]'));
    if(!list.children.length)list.append(node('p','Žádná ukázková zakázka neodpovídá.','fine'));
  }
  function choose(i) {
    selected=i; notify('');el('filter').value='';
    guard(()=>{sessionStorage.setItem('js-workshop-choice',String(i)); render();});
  }
  function render() {
    const now=w.clock(db),row=db.rows[selected],car=w.cars[selected],s=w.state(row,now);
    el('workbench').hidden=false;
    el('time').textContent=(db.offset?'Posunuté datum · ':'Datum ukázky · ')+w.date(w.dateAt(now))+'  ›';
    el('time').classList.toggle('changed',db.offset>0);
    fillList();
    el('order-id').textContent='Zakázka '+car.order;
    el('badge').textContent='';
    el('badge').append(tag(s.status));
    el('model').textContent=car.model;
    el('engine').textContent=car.engine;
    const dl=el('detail');
    dl.textContent='';
    for(const [label,value] of [['Zákazník',car.client],['VIN',car.vin],['Poslední servis',w.date(row.service)]]) {
      const pair=node('div','');
      pair.append(node('dt',label),node('dd',value));
      dl.append(pair);
    }
    const sold=row.access==='sold';
    el('voice-date').textContent=sold?'Odpojeno':w.date(s.until);
    el('voice-info').textContent=sold?'Původní přístup ukončen':s.left<0?'Platnost skončila':s.left===0?'Poslední den platnosti':
      s.left<=w.NOTICE?'Do konce platnosti '+s.left+(s.left===1?' den':s.left<=4?' dny':' dní'):'24 měsíců od poslední zakázky';
    el('voice-info').classList.toggle('warning',!sold&&s.left<=w.NOTICE);
    el('qr-date').textContent=row.expires?w.moment(row.expires):
      ({new:'Nevydán',active:'Použitý',blocked:'Zrušený',sold:'Zrušený'})[row.access];
    el('qr-info').textContent=s.pending?'Použít do uvedeného času':s.status==='expired'?'Čas na aktivaci vypršel':
      row.access==='new'?'7 dní od vydání':row.access==='active'?'1 připojený telefon':'Žádný připojený telefon';
    el('hint').textContent=({
      new:'Před vydáním zkontrolujte zákazníka a VIN. Aktivace je dobrovolná.',
      waiting:'Kartička je připravená. Opakovaný tisk platnost neprodlouží.',
      expired:'Kód už nelze použít. Vystavte zákazníkovi náhradní kartičku.',
      active:'Zákazník má přístup k dokladům i hlasovému asistentovi.',
      soon:'Hlas brzy skončí. Servisní knížka a faktury zůstanou dostupné.',
      ended:'Zákazník má dál přístup k dokladům. Hlas obnoví další dokončená zakázka.',
      blocked:'Přístup je zablokovaný. Po ověření zákazníka můžete vydat nový kód.',
      sold:'Vůz je odpojený. Původní doklady zůstávají původnímu zákazníkovi. Nový majitel potřebuje vlastní registraci.'
    })[s.status];
    if(!sold && s.left<0 && !s.documents)el('hint').textContent+=' Hlas už vypršel. Kód zpřístupní jen doklady.';
    el('card').hidden=!s.pending;
    el('manual').hidden=true;
    el('manual').value='';
    el('code').querySelector('path').removeAttribute('d');
    el('try').removeAttribute('href');
    if(s.pending){
      const link=new URL('karta/',location.href);
      link.hash=row.code;
      el('try').href=link.href;
      el('print-until').textContent='Platí do '+w.moment(row.expires);
      drawCode(el('code'),link.href);
    }
    const primary=el('primary'), actions=el('options');
    primary.hidden=true;
    actions.textContent='';
    const main=({new:'issue',expired:'replace',blocked:'unblock',ended:'renew'})[s.status];
    for(const op of w.allowed(row,now)){
      const btn=op===main?primary:node('button','');
      btn.textContent=names[op];
      btn.hidden=false;
      if(danger.includes(op)) btn.className='red';
      btn.dataset.action=op;
      btn.onclick=()=>confirmAction(op);
      if(op!==main)actions.append(btn);
    }
    el('manage').hidden=!actions.children.length;
    const events=el('events');
    events.textContent='';
    for(const entry of row.log) {
      const li=node('li',entry.event);
      li.append(node('small',entry.at)); events.append(li);
    }
  }
  function confirmAction(op) {
    const modal=el('confirm'), i=selected,car=w.cars[i], prior=JSON.stringify(db);
    const global=op==='time'||op==='reset';
    const date=w.dateAt(w.clock(db));
    el('context').textContent=global?'Všechny ukázkové zakázky':car.model+' · '+car.client+' · VIN …'+car.vin.slice(-6);
    el('question').textContent=names[op]+'?';
    el('explain').textContent=({
      issue:'Vznikne jednorázový zkušební kód platný 7 dní. Kartičku můžete vytisknout.',
      replace:'Původní kód okamžitě přestane platit. Nový kód bude platit 7 dní. Platnost hlasového asistenta se nemění.',
      transfer:'Odpojíte starý telefon a vydáte nový kód. Platnost hlasového asistenta se nemění.',
      unblock:'Vystavíte nový jednorázový kód. Starý telefon zůstane odpojený. Platnost hlasu se neprodlouží.',
      block:'Odpojíte telefon a zrušíte nevyužitý kód. Již stažené soubory tím nelze smazat.',
      renew:'Ukázková zakázka z '+w.date(date)+' prodlouží platnost hlasového asistenta do '+w.date(w.months(date,w.MONTHS))+'. Zbývající čas se nepřičítá. Stav telefonu se nezmění.',
      sale:'Zrušíte připojení telefonu i aktivaci hlasu pro tento vůz. Původní doklady se na kupujícího nepřenesou. Tento krok v ukázce vrátí jen úplný reset.',
      time:'Vyzkoušejte konec platnosti. Posun se týká jen této ukázky. Vrátíte ho obnovením výchozí ukázky.',
      reset:'Smažete místní zkušební kartičky, historii a posun času. Vrátíte se k pěti výchozím zakázkám.'
    })[op];
    el('jump-label').hidden=op!=='time';
    el('jump').selectedIndex=0;
    el('check-label').hidden=global;
    el('check').checked=false;
    el('check-text').textContent=op==='renew'?'Potvrzuji dokončení ukázkové zakázky.':'Zkontroloval/a jsem zákazníka a VIN.';
    const yes=el('yes');
    yes.textContent=names[op];yes.disabled=!global;
    yes.className=danger.includes(op)?'danger':'primary';
    el('check').onchange=()=>{yes.disabled=!el('check').checked;};
    modal.returnValue='';
    modal.onclose=()=>{
      if(modal.returnValue!=='yes'||(!global&&!el('check').checked))return;
      guard(()=>{
        let latest=w.load();
        if(op==='reset') {
          latest=w.seed(Date.now()); selected=0;el('filter').value='';sessionStorage.removeItem('js-workshop-choice');
        } else {
          if(!latest||JSON.stringify(latest)!==prior)throw Error('Stav se mezitím změnil. Obnovte stránku.');
          if(op==='time')latest.offset+=Number(el('jump').value);
          else w.apply(latest.rows[i],op,w.clock(latest));
        }
        w.save(latest);
        db=latest; render();
        notify(op==='time'?'Datum ukázky bylo posunuto.':op==='reset'?'Výchozí ukázka obnovena.':'Změna je uložená v ukázce.');
        if(!global && !el('card').hidden)el('card').scrollIntoView({block:'nearest'});
        else el('model').scrollIntoView({block:'nearest'});
      });
    };
    modal.showModal();
  }
  el('filter').oninput=()=>{fillList();notify('');};
  el('order').onchange=e=>choose(Number(e.target.value));
  el('reset').onclick=()=>confirmAction('reset');
  el('time').onclick=()=>confirmAction('time');
  function refresh() {
    guard(()=>{
      const latest=w.load();
      if(latest)db=latest;
      else {db=w.seed(Date.now()); w.save(db);}
      const n=Number(sessionStorage.getItem('js-workshop-choice'));
      selected=Number.isInteger(n)&&w.cars[n]?n:0;
      render();
    });
  }
  function currentCard(){
    const latest=w.load(), row=latest?.rows[selected];
    if(!row||row.code!==db.rows[selected].code||!w.state(row,w.clock(latest)).pending){
      refresh(); notify('Kód už nelze použít.',true);return false;
    }
    return true;
  }
  el('print').onclick=()=>guard(()=>{if(currentCard())window.print();});
  el('copy').onclick=async()=>{
    try {
      if(!currentCard())return;
      await navigator.clipboard.writeText(el('try').href);
      notify('Zkušební odkaz je ve schránce.');
    }catch{
      el('manual').value=el('try').href; el('manual').hidden=false;
      el('manual').select();
    }
  };
  window.addEventListener('storage',e=>{if(e.key===w.KEY||!e.key)refresh();});
  window.addEventListener('pageshow',refresh);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)refresh();});
  setInterval(()=>{if(!document.hidden&&!el('confirm').open)refresh();},60000);
  refresh();
})();
