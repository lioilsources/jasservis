import {workStatements} from './casework.mjs';
// Private overview only. A stamp can detect a stale screen, never authorize
// a document or change a permission. Every action still checks its own rights.
import {digest,randomKey} from './session.mjs';
import {calendarDate} from './handover.mjs';

export async function overviewStamp(db,actor) {
  const staff=actor.role==='staff', now=Date.now(), day=calendarDate(now);
  const scope=staff?actor.workshopId:actor.accountId;
  const docs=db.prepare(`
    SELECT grant_id, account_id, visit_id, vehicle_id, recipient, model, vin_end,
      visit_label, mileage, label, kind, amount_heller, completed_on, offered_at, accepted_at, invoice_grant, invoice_label ${staff?", sender, notice":""}
    FROM js_available
    WHERE ${staff?'workshop_id=? AND completed_on<=?':'account_id=? AND offered_at IS NOT NULL'}
      AND (cancelled_at IS NULL OR accepted_at IS NOT NULL)
    ORDER BY grant_id`).bind(...(staff?[scope,day]:[scope]));
  const statements=[docs];
  if(staff) statements.push(...workStatements(db,actor));
  if (staff) statements.push(db.prepare(`SELECT source_key,visit_id,visit_label,label,held_at,overlap,kind,recheck FROM js_office_checks
    WHERE workshop_id=? ORDER BY visit_id,held_at,source_key`).bind(scope));
  if (staff) statements.push(db.prepare(`SELECT case_id,basis,label,recipient,model,vin_end,held_at,checked_at FROM js_review_queue
    WHERE workshop_id=? AND issued_on<=? ORDER BY case_id`).bind(scope,day));
  if (!staff) statements.push(db.prepare(`
    SELECT v.vehicle_id, car.model, car.vin_end, MAX(v.completed_on) AS last_visit
    FROM js_voice_visit h JOIN js_visit v USING(visit_id) JOIN js_vehicle car USING(vehicle_id)
    WHERE h.account_id=? AND h.ended_at IS NULL AND v.cancelled_at IS NULL AND v.completed_on<=?
    GROUP BY v.vehicle_id,car.model,car.vin_end ORDER BY v.vehicle_id`).bind(scope,day));
  statements.push(db.prepare(`
    SELECT 1 FROM js_person p JOIN js_session s USING(person_id)
    WHERE p.person_id=? AND p.role=? AND p.workshop_id IS ? AND p.disabled_at IS NULL
      AND s.token_hash=? AND s.expires_at>?`).bind(staff?actor.staffId:actor.accountId,
        actor.role,staff?scope:null,actor.hash,now));
  const rows=await db.batch(statements);
  if (!rows.pop().results.length) return null;
  return digest(JSON.stringify([actor.hash,day,...rows.map(row=>row.results)]));
}

// Keep the original selection on an unchanged page. Never restore the old
// screen when a response arrives after the page was hidden or superseded.
const monitor=`(() => {
  const main=document.querySelector('main');
  const notice=document.createElement('main');
  notice.hidden=true;
  const message=document.createElement('p');
  message.setAttribute('role','status');
  const link=document.createElement('a');
  link.href='./';
  link.style.color='#ffb37c';
  link.textContent='Načíst aktuální přehled';
  notice.append(message,link);
  document.body.append(notice);
  let request=null, stopped=false;
  function hide() {
    if (stopped) return;
    if (request) request.abort();
    request=null;
    main.hidden=true;
    message.textContent='Ověřuji přístup k přehledu…';
    notice.hidden=false;
  }
  function clear(text) {
    hide();
    stopped=true;
    clearInterval(timer);
    main.remove();
    message.textContent=text;
    notice.hidden=false;
  }
  async function check() {
    if (document.hidden || stopped || request) return;
    const controller=new AbortController();
    request=controller;
    const timeout=setTimeout(()=>controller.abort(),6000);
    try {
      const result=await fetch('./',{method:'POST',credentials:'same-origin',mode:'same-origin',
        cache:'no-store',redirect:'error',signal:controller.signal,
        body:new URLSearchParams({op:'overview',stamp:document.body.dataset.stamp})});
      if (request!==controller || stopped || document.hidden) return;
      if (result.status===204) {notice.hidden=true;main.hidden=false;}
      else if (result.status===401) clear('Přihlášení skončilo. Přihlaste se znovu.');
      else if (result.status===409) clear('Přehled se změnil. Načtěte prosím aktuální údaje.');
      else throw new Error();
    } catch {
      if (request===controller && !stopped) clear('Přístup se nepodařilo ověřit. Zkontrolujte připojení.');
    } finally {
      clearTimeout(timeout);
      if (request===controller) request=null;
    }
  }
  const timer=setInterval(check,20000);
  addEventListener('pagehide',hide);
  addEventListener('pageshow',event=>{if(event.persisted){hide();check();}});
  document.addEventListener('visibilitychange',()=>{hide();if(!document.hidden)check();});
  addEventListener('offline',()=>{if(!stopped)clear('Jste offline. Po připojení načtěte přehled znovu.');});
  if(document.hidden)hide();

  // Remember only the opaque operation ID in this tab. Once a submission
  // is uncertain, poll its receipt; never replay the form automatically.
  if (!document.getElementById('office-inbox')) return;
  const slot='jas-offer-pending';
  let key='',checking=false;
  try {key=sessionStorage.getItem(slot)||'';} catch {}
  const waitMessage='Ověřuji výsledek předání. Doklady znovu neposílejte.';
  const send=async body=>{
    const ctrl=new AbortController();
    const timeout=setTimeout(()=>ctrl.abort(),8000);
    try {
      return await fetch('./',{method:'POST',credentials:'same-origin',mode:'same-origin',
        cache:'no-store',redirect:'error',headers:{Accept:'application/json'},body,signal:ctrl.signal});
    } finally {clearTimeout(timeout);}
  };
  function finish() {
    try {sessionStorage.removeItem(slot);} catch {}
    key='';
    location.replace('./');
  }
  async function recover() {
    if (!key || checking || document.hidden) return;
    checking=true;
    try {
      const result=await send(new URLSearchParams({op:'delivery',request:key}));
      if (result.status===200) { await result.json();finish();return; }
      if (result.status===401 || result.status===403 || result.status===404) {
        try {sessionStorage.removeItem(slot);} catch {}
        key='';
        message.textContent='Předání se nepodařilo potvrdit. Načtěte přehled a zkontrolujte stav dokladů.';
        link.hidden=false;
        return;
      }
    } catch {} finally {checking=false;}
    message.textContent='Čekám na připojení. Výsledek předání ověřím znovu.';
    setTimeout(recover,4000);
  }
  addEventListener('online',recover);
  document.addEventListener('visibilitychange',recover);
  addEventListener('pageshow',recover);
  if (key) {clear(waitMessage);link.hidden=true;recover();return;}
  main.addEventListener('submit',async e=>{
    const form=e.target;
    if (form.elements.namedItem('op')?.value!=='offer') return;
    e.preventDefault();
    if (key || stopped) return;
    const body=new URLSearchParams(new FormData(form));
    if (!body.has('grant')) {form.querySelector('button').textContent='Vyberte alespoň jeden doklad';return;}
    key=body.get('request');
    try {sessionStorage.setItem(slot,key);} catch {}
    checking=true;
    clear(waitMessage);
    link.hidden=true;
    try {
      const result=await send(body);
      if (result.status===204) {finish();return;}
    } catch {} finally {checking=false;}
    recover();
  });
})();`;

export function protectedOverview(body,stamp,headers) {
  const nonce=randomKey();
  const csp=headers['Content-Security-Policy']+"; connect-src 'self'; script-src 'nonce-"+nonce+"'";
  const html=body.replace('<body>','<body data-stamp="'+stamp+'">')
    .replace('</body>','<script nonce="'+nonce+'">'+monitor+'</script></body>');
  return new Response(html,{headers:{...headers,'Content-Security-Policy':csp}});
}
