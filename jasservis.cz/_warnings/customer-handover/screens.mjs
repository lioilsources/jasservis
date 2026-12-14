import {officeActions,restoreReasons,closeReasons} from './casework.mjs';
import {calendarDate,workshopQueue, vehicles, myDocuments, voiceStatus} from './handover.mjs';

const escape = value => String(value ?? '').replace(/[&<>"']/g,
  ch => ({'&':'&amp;', '<':'&lt;', '>':'&gt;', '"':'&quot;', "'":'&#39;'})[ch]);
const fmt = new Intl.DateTimeFormat('cs-CZ', {
  dateStyle:'medium', timeStyle:'short', timeZone:'Europe/Prague'
});
const czk = new Intl.NumberFormat('cs-CZ',{style:'currency',currency:'CZK'});
const date = value => escape(value.split('-').reverse().join('. '));
const car = row => `${escape(row.model)} · VIN ••••••${escape(row.vin_end)}`;
const tag = (name,value) => `<input type="hidden" name="${name}" value="${escape(value)}">`;
const op = name => tag('op',name);

function group(rows, key) {
  const groups = new Map();
  for (const row of rows) {
    const k = key(row);
    if (!groups.has(k)) groups.set(k,[]);
    groups.get(k).push(row);
  }
  return [...groups.values()];
}

const style = `
*{box-sizing:border-box}
body{margin:0;background:#191b1d;color:#fafafa;font:1rem/1.5 system-ui,sans-serif}
main{width:min(94%,44rem);margin:0 auto;padding:1rem .25rem 3rem;overflow-wrap:anywhere}
header,nav,.links{display:flex;align-items:center;justify-content:space-between;gap:.65rem;flex-wrap:wrap}
header{border-bottom:1px solid #494d51;padding-bottom:.9rem}
header b{font-style:italic;letter-spacing:.07em;color:#ff893d}
h1{font-size:clamp(1.65rem,6vw,2.1rem);letter-spacing:-.03em}
h2,h3,p{margin:.5rem 0}h2{font-size:1.28rem}h3{font-size:1.05rem}
nav a,.voice a{color:#ffb37c}
.voice{margin:.65rem 0 1rem}
.voice .start{background:#ff923f;color:#201910;border-radius:.7rem;padding:.7rem 1rem;text-decoration:none}
.voice p{font-size:.95rem;color:#ddd}
section{margin:1rem 0 2rem}article,details{color:#1c2429;background:white;border-radius:1rem;
padding:1rem;margin:.75rem 0}
details{border-left:.45rem solid #33bcaa}details+details{border-color:#68aafa}
fieldset{min-width:0;margin-bottom:.75rem;border:1px solid #bbc1c6} .revoke summary{font-size:1rem} .revoke{border-color:#a72125} summary{cursor:pointer;font-size:1.15rem;font-weight:750;padding:.4rem 0}
small{display:block;color:#4b5359;font-size:.92rem}
button,a{font:inherit;font-weight:650;cursor:pointer;min-height:44px;
display:inline-flex;align-items:center;justify-content:center}
button{color:#201910;background:#ff923f;border:0;border-radius:.7rem;padding:.7rem 1rem}
a{color:#0e548e;text-underline-offset:.2em}
button.quiet{background:transparent;color:inherit;border:1px solid currentColor;font-size:.94rem}
label{display:flex;align-items:center;gap:.7rem;min-height:48px;padding:.5rem 0;cursor:pointer}
input[type=text],input#card{display:block;width:100%;height:48px;margin:0 0 .8rem;font:inherit;padding:.45rem;border:1px solid #687077;border-radius:.5rem}input[type=checkbox]{width:1.3rem;height:1.3rem;flex:none;accent-color:#176456}
details[class^=action-] label:has(input[type=text]){display:block}
details[class^=action-] input[type=text]{min-width:0}
.closure,.action-close{border-color:#a72125}
.record,.check{border-top:1px solid #dce1e5;padding:.75rem 0;margin-top:.5rem}
.wait{color:#8f4300}.ok{color:#096450}
:focus-visible{outline:3px solid #599aff;outline-offset:3px}
@media(max-width:26rem){article button{width:100%}article,details{padding:.8rem}}
`;

export function page(title,body,loggedIn=false) {
  return `<!doctype html><html lang="cs"><head><meta charset="utf-8">
  <meta name="viewport" content="width=device-width,initial-scale=1">
  <title>${escape(title)} | J&amp;S SERVIS</title><style>${style}</style></head>
  <body><main><header><b>J&amp;S SERVIS</b>Pracovní náhled</header>
  <h1>${escape(title)}</h1>
  ${loggedIn ? `<nav><a href="./">Obnovit přehled</a>
    <form method="post" action="./">${op('logout')}<button class="quiet">Odhlásit se</button></form></nav>` : ''}
  ${body}</main></body></html>`;
}

function description(row) {
  const type = {invoice:'Faktura',service:'Záznam DSP',credit:'Dobropis'}[row.kind];
  const km = row.mileage == null ? '' : ' · '+Number(row.mileage).toLocaleString('cs-CZ')+' km';
  const price = row.kind==='service' || row.amount_heller == null ? '' : ' · '+czk.format(row.amount_heller/100);
  return `<span><strong>${type} · ${escape(row.label)}</strong>
    ${row.invoice_label?`<small>K faktuře ${escape(row.invoice_label)}</small>`:""}
    <small>${date(row.completed_on)}${km}${price}</small></span>`;
}

function selection(rows,staff) {
  if (!rows.length) return '';
  if (rows.length > 20) return selection(rows.slice(0,20),staff)+selection(rows.slice(20),staff);
  const row = rows[0];
  return `<form action="./" method="post">
    ${op(staff?'offer':'accept')}${tag('visit',row.visit_id)}
    ${staff?tag('recipient',row.account_id)+tag('request',crypto.randomUUID()):''}
    ${rows.map(r=>`<label><input name="grant" value="${escape(r.grant_id)}"
       type="checkbox" checked>${description(r)}</label>`).join('')}
    ${staff ? `<label class="check"><input name="confirm" type="checkbox" value="yes" required>
       Ověřil/a jsem příjemce, vůz a vybrané dokumenty.</label>` : ''}
    <button>${staff?'Předat vybrané dokumenty':'Uložit do aplikace'}</button>
  </form>`;
}

export const reasons=new Map([
  ['recipient','Nesprávný příjemce'],['document','Nesprávný dokument'],['vehicle','Nesprávný vůz']
]);

const scope = r => tag('recipient',r.account_id)+tag('visit',r.visit_id)+tag('grant',r.grant_id);

function revokeForm(row) {
  return `<details class="revoke"><summary>Odebrat přístup příjemci</summary>
    <form method="post" action="./">${op('review-revoke')}${scope(row)}
    <fieldset><legend>Vyberte důvod</legend>
      ${Array.from(reasons,([key,title])=>`<label><input type="radio" name="reason" value="${key}" required>${title}</label>`).join('')}
    </fieldset><button class="quiet">Zkontrolovat před odebráním</button></form></details>`;
}

export function revokeConfirmation(row,reason,until,proof) {
  return page('Potvrdit odebrání přístupu',`<article>
    <h2>${escape(row.recipient)}</h2><p>Účet ${escape(row.account_id)} · zakázka ${escape(row.visit_label)}</p>
    <p>${car(row)}</p>${description(row)}
    <p>Důvod odebrání • <strong>${escape(reasons.get(reason))}</strong></p>
    <p>Doklad zmizí tomuto příjemci z aplikace. Další otevření a stažení zablokujeme.
    Dříve stažené kopie mohou zůstat v telefonu. Původní doklad zůstane beze změny.</p>
    <form method="post" action="./">${op('revoke')}${scope(row)}${tag('reason',reason)}
      ${tag('until',until)}${tag('proof',proof)}
      <label class="check"><input type="checkbox" name="confirm" value="yes" required>
        Zkontroloval/a jsem příjemce, vůz a doklad.</label>
      <div class="links"><a href="./">Zpět bez odebrání</a>
      <button style="background:#a72125;color:white">Potvrdit odebrání přístupu</button></div>
    </form></article>`);
}

const noticeTitles = {
  queued:'SMS čeká na odeslání', submitted:'Brána SMS přijala. Doručení zatím nepotvrdila.',
  unknown:'Stav SMS neověřen. Čekáme na potvrzení brány. Zprávu znovu neposílejte.',
  confirmed:'Brána potvrdila doručení SMS.', failed:'Brána potvrdila neúspěch SMS.',
  cancelled:'Upozornění zrušeno.'
};

function status(row) {
  const taken = row.accepted_at != null;
  return `<div class="record">${description(row)}
    <p class="${taken?'ok':'wait'}">${taken?'Převzato · '+fmt.format(row.accepted_at):'Čeká na převzetí'}</p>
    <small>Předání · ${fmt.format(row.offered_at)} · ${escape(row.sender)}</small>
    ${noticeTitles[row.notice]?'<small>'+noticeTitles[row.notice]+'</small>':''}
    ${taken?revokeForm(row):`<form method="post" action="./">${op('withdraw')}
      ${tag('recipient',row.account_id)}${tag('visit',row.visit_id)}${tag('grant',row.grant_id)}
      <details><summary>Odvolat předání</summary>
      <p>Doklad zmizí z nabídky příjemce. Další předání vyžaduje nové schválení.</p>
      <button class="quiet">Potvrdit odvolání</button></details></form>`}</div>`;
}

function batch(rows) {
  const r = rows[0];
  const ready = rows.filter(x=>x.offered_at == null);
  return `<article><h2>Zakázka ${escape(r.visit_label)}</h2><p>${car(r)}</p>
    <p>Příjemce <strong>${escape(r.recipient)}</strong>
    <small>Účet ${escape(r.account_id)}</small></p>
    ${ready.length?'<h3>Připraveno k předání</h3>':''}
    <details><summary>Aktivační kartička</summary><form action="./" method="post">
      ${op('card')}${tag('recipient',r.account_id)}
      <label><input type="checkbox" name="confirm" value="yes" required>
      Ověřil/a jsem příjemce a jeho telefon. Nová kartička zruší předchozí nepoužitý kód.</label>
      <button>Vystavit kartičku s QR kódem</button></form></details>
    ${selection(ready,true)}
    ${rows.filter(x=>x.offered_at != null).map(status).join('')}</article>`;
}

const transferWarnings={
  intake:'Při prvním příjmu byl nahlášen převod nebo chybějí jisté údaje o vlastnictví.',
  overlap:'V den servisu evidujeme více vlastníků.',
  first_day:'Servis připadá na první den nového vlastníka. Pořadí událostí neznáme.',
  reported:'Na den servisu připadá nahlášený převod vozu.'
};

export function transferConfirmation(row,until,proof) {
  const title={invoice:'Faktura',service:'Záznam DSP',credit:'Dobropis'}[row.kind];
  return page('Kontrola při změně vlastníka',`<article>
    <p class="wait">${transferWarnings[row.reason]}</p>
    <h2>${escape(title)} · ${escape(row.label)}</h2>
    <p>${car(row)}</p>
    <p>Dokončení servisu · ${date(row.completed_on)}<br>Vystavení dokladu · ${date(row.issued_on)}</p>
    <p>Příjemce · <strong>${escape(row.recipient)}</strong><small>Účet ${escape(row.account_id)}</small></p>
    <p>Podle původního zakázkového listu ověřte, komu doklad patří. Při neshodě se vraťte bez potvrzení a předejte případ k opravě.</p>
    <form method="post" action="./">${op('confirm-transfer')}${tag('case',row.case_id)}
      ${tag('until',until)}${tag('proof',proof)}
      <label for="workOrder">Opište číslo ze zakázkového listu</label>
      <input id="workOrder" name="workOrder" type="text" required autocomplete="off">
      <label class="check"><input type="checkbox" required name="confirm" value="yes">
      Ověřil/a jsem vůz, doklad a oprávnění uvedeného příjemce.</label>
      <p>Potvrzením se dokument zákazníkovi nepředá. Následuje nová kontrola při importu.</p>
      <div class="links"><a href="./">Zpět bez potvrzení</a><button>Potvrdit kontrolu</button></div>
    </form></article>`,true);
}

function checkActions(rows) {
  return rows.map(row=>`<p>Příjemce · <strong>${escape(row.recipient)}</strong> · účet ${escape(row.account_id)}</p>
    ${row.checked_at!=null ? '<p class="ok">Kontrola potvrzena. Zopakujte import původního souboru.</p>'
      : `<form method="post" action="./">${op('review-transfer')}${tag('case',row.case_id)}
        <button class="quiet">Ověřit podle zakázkového listu</button></form>`}`).join('');
}

function staffAction({row:r,op:action,until,proof}) {
  const hidden=op(action)+tag('until',until)+tag('proof',proof);
  const title=`Zakázka ${escape(r.visit_label)} · ${car(r)}`;
  if(action==='waiting') return `<article><h2>Čeká na schválení vedoucím</h2><p>${title}</p>
    <p>Předání je pozastavené. Původní záznam příjmu zůstává zachovaný.</p></article>`;
  if(action==='dispute'||action==='confirm-intake'){
    const initial=action==='dispute';
    const label=initial?'Zpochybnit první příjem':'Potvrdit nejasný převod';
    return `<details class="action-${action}"><summary>${label} · ${title}</summary>
      <p>Původní příjem bez hlášeného převodu eviduje účet ${escape(r.recorded_by)}.</p>
      <p>${initial?'Všechny doklady této zakázky budou ihned pozastaveny. Změnu musí zkontrolovat jiný vedoucí pracovník.':
        'Příjem zpochybnil účet '+escape(r.staff_id)+'. Potvrzením se doklady nezpřístupní. Každý příjemce vyžaduje samostatnou kontrolu.'}</p>
      <form method="post" action="./">${hidden}
        <label>Opište číslo zakázkového listu <input type="text" name="workOrder" required></label>
        <label><input type="checkbox" name="confirm" value="yes" required>Ověřil/a jsem zakázku a vůz.</label>
        <button>${label}</button></form></details>`;
  }
  if(action==='arrival') return `<article><h2>První příjem vozu</h2><p>${title}</p>
    <form method="post" action="./">${hidden}
    <fieldset><legend>Změnil vůz majitele?</legend>
      <label><input type="radio" name="decision" value="known" required>Podle ověřených podkladů bez čerstvého převodu</label>
      <label><input type="radio" name="decision" value="recent" required>Čerstvý převod nebo nový majitel</label>
      <label><input type="radio" name="decision" value="uncertain" required>Nelze ověřit</label>
    </fieldset>
    <label>Datum převodu, jen pokud je doložené <input type="date" name="acquired"></label>
    <small>U čerstvého nebo nejasného převodu účetní prověří první doklady i při pozdějším dokončení opravy.</small>
    <label><input type="checkbox" name="confirm" value="yes" required>Zkontroloval/a jsem údaje příjmu.</label>
    <button>Uložit příjem</button></form></article>`;
  const stop=action==='close',lead=action==='approve';
  const label=stop?'Trvale uzavřít pro příjemce':lead?'Schválit obnovení':'Navrhnout obnovení';
  const summary=escape(r.label)+' · '+escape(r.recipient)+' · '+escape(r.visit_label);
  return `<details class="action-${action}"><summary>${label} · ${summary}</summary>
    <p>${title}</p><p>Příjemce · ${escape(r.recipient)} · účet ${escape(r.account_id)}</p>
    <p>${r.accepted_at!=null?'Převzato do aplikace':r.offered_at!=null?'Předáno k převzetí':'Bez předání'}
      ${r.issued?' · Server v minulosti povolil vydání PDF.':''}</p>
    ${r.request_id?`<p>Čeká na schválení druhým pracovníkem. Návrh podal účet ${escape(r.proposed_by)}.
      ${escape(restoreReasons.get(r.reason))}</p>`:''}
    ${stop?`<p class="wait">U tohoto příjemce zablokujeme stejný soubor i další verze pod stejným označením v systému.${r.kind==='service'?'':r.fiscal_key?' Zákaz platí i pro nový export téhož účetního dokladu.':' Účetní totožnost dokladu není ověřená. Při změně souboru i označení bude nutná další kontrola.'} Účetní doklad zůstane beze změny. Stažené kopie mohou zůstat v telefonu.</p>`:
      lead?'<p>Nezávisle zkontrolujte původní zakázku i oprávnění příjemce. Po schválení se může jeho přístup obnovit ihned.</p>':
        '<p>Přístup zůstane pozastavený do schválení jiným vedoucím pracovníkem.</p>'}
    <form method="post" action="./">${hidden}
      ${lead?'':`<fieldset><legend>Důvod</legend>${Array.from(stop?closeReasons:restoreReasons,([key,text])=>
        `<label><input type="radio" name="reason" value="${key}" required>${text}</label>`).join('')}</fieldset>`}
      ${stop?'<label>Stručná poznámka bez osobních údajů <input type="text" name="note" minlength="3" maxlength="240" required></label>':''}
      <label>Číslo zakázkového listu <input type="text" name="workOrder" required autocomplete="off"></label>
      <label><input type="checkbox" name="confirm" value="yes" required>${stop?'Potvrzuji nevratné uzavření pro tohoto příjemce.':'Zkontroloval/a jsem zakázku a příjemce.'}</label>
      <button ${stop?'style="background:#a72125;color:white"':''}>${label}</button></form></details>`;
}

export async function office(db,actor) {
  const {actions,history}=await officeActions(db,actor);
  const show=key=>actions.filter(item=>item.op===key).map(staffAction).join('');
  const groups = group(await workshopQueue(db,actor),r=>JSON.stringify([r.visit_id,r.account_id]));
  const {results:held}=await db.prepare(`SELECT source_key,visit_id,label,visit_label,overlap,kind,recheck FROM js_office_checks
    WHERE workshop_id=? ORDER BY held_at DESC,source_key`).bind(actor.workshopId).all();
  const {results:cases}=await db.prepare(`SELECT source_key,visit_id,case_id,recipient,account_id,checked_at
    FROM js_review_queue WHERE workshop_id=? AND issued_on<=? ORDER BY case_id`)
    .bind(actor.workshopId,calendarDate(Date.now())).all();
  const checks=held.map(r=>`<article><h2 class="wait">Čeká na kontrolu</h2>
    <p>Zakázka ${escape(r.visit_label)} · ${escape(r.label)}</p>
    ${r.overlap?'<p>'+transferWarnings[r.overlap]+' Ověřte zakázkový list a odběratele.</p>':''}
    ${r.kind==='credit'?'<p>Ověřte vazbu na původní fakturu a její převzetí stejným příjemcem.</p>':''}
    <p>Ověřte původní doklad, odběratele a oprávnění příjemce ke dni servisu.
    ${r.recheck?'Přístup dotčeného příjemce byl pozastaven. Zkontrolujte i dřívější předání.':'Doklad dosud nebyl předán.'}</p>
    ${r.recheck?'':checkActions(cases.filter(c=>c.visit_id===r.visit_id && c.source_key===r.source_key)) ||
      '<p>Chybí ověřené podklady pro potvrzení. Zkontrolujte zdroj a opakujte import.</p>'}</article>`).join('');
  return page('Předání dokumentů',`<p id="office-inbox">Každý příjemce má vlastní seznam. Dokumenty se mu objeví v aplikaci.
    E-mail ani SMS se v náhledu neposílají.</p>
    ${show('arrival')}${show('waiting')}${show('confirm-intake')}
    ${checks}
    ${actions.some(a=>a.op==='close'&&a.row.request_id)?'<p>Čeká na schválení druhým pracovníkem. Přístup zůstává pozastavený.</p>':''}
    ${show('propose')}${show('approve')}
    ${groups.map(batch).join('') || '<p>Zatím tu nejsou žádné schválené dokumenty.</p>'}
    ${actions.some(a=>a.op==='close')?'<details class="closure"><summary>Chybné dokumenty a trvalé uzavření</summary>'+show('close')+'</details>':''}
    ${actions.some(a=>a.op==='dispute')?'<details><summary>Oprava prvního příjmu</summary>'+show('dispute')+'</details>':''}
    ${history.length?`<details class="closed"><summary>Trvale uzavřená předání · posledních ${history.length}</summary>
    ${history.map(r=>`<p><b>Uzavřeno bez možnosti obnovení</b><br>${fmt.format(r.closed_at)} · účet ${escape(r.account_id)}
    <small>${escape(closeReasons.get(r.reason))} · uzavřel účet ${escape(r.staff_id)} · záznam ${escape(r.stop_id)}</small></p>`).join('')}</details>`:''}
    <p>Převzetí potvrzuje uložení do aplikace. Neprokazuje otevření PDF ani úhradu.</p>`,true);
}

function tile(title,rows) {
  return `<details><summary>${title} (${rows.length})</summary>
    ${rows.map(r=>{
      const href = './?doc='+encodeURIComponent(r.grant_id);
      return `<div class="record">${description(r)}<div class="links">
       <a href="${href}" rel="noopener noreferrer" target="_blank">Zobrazit PDF</a>
       <a href="${href}&amp;download=1">Stáhnout PDF</a></div></div>`;
    }).join('') || '<p>Zatím tu nemáte žádné převzaté dokumenty.</p>'}
  </details>`;
}

async function vehicleCard(db,actor,v) {
  const docs = await myDocuments(db,actor,v.vehicle_id);
  const voice = await voiceStatus(db,actor,v.vehicle_id);
  return `<section><h2>${car(v)}</h2>
    <div class="voice">
      ${voice.active ? `<a class="start" href="../kontrolky-a-vystrazna-hlaseni/#hlas=${encodeURIComponent(v.vehicle_id)}">Hlasový asistent J&amp;S</a>
        <p>Platí do ${date(voice.until)} včetně.${voice.remind?' Platnost brzy končí.':''}</p>` :
        `<p>${voice.until ? 'Platnost hlasového asistenta skončila '+date(voice.until)+'.' :
        'Hlasový asistent zatím není aktivní.'} Své dokumenty máte dál k dispozici.</p>
        <a href="../kontrolky-a-vystrazna-hlaseni/">Rady pro řidiče a textové hledání</a>`}
    </div>
    ${docs.pending.length ? `<article><h3>Nové dokumenty k převzetí</h3>
      <p>Vybrané dokumenty se zařadí k tomuto vozu. PDF si pak můžete stáhnout zvlášť.</p>
      ${group(docs.pending,r=>r.visit_id).map(rows=>selection(rows,false)).join('')}</article>`:''}
    ${tile('Servisní knížka',docs.serviceBook)}
    ${tile('Faktury za opravy',docs.invoices)}</section>`;
}

export async function garage(db,actor) {
  const cards = [];
  for (const v of await vehicles(db,actor)) cards.push(await vehicleCard(db,actor,v));
  return page('Můj vůz',`<p>Telefon používejte až po bezpečném zastavení.</p>
    ${cards.join('') || '<p>Zatím tu nemáte přidělený vůz ani dokumenty.</p>'}`,true);
}
