import {randomKey,digest,sessionCookie} from './session.mjs';
import cardMatrix from '../../sprava-ukazka/qr.js';
import {page} from './screens.mjs';

const day = 86400000;
const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const challengeName = '__Host-jas-challenge';
const renewName = '__Host-jas-renew';
const cookie = (key,value,seconds)=>key+'='+value+'; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age='+seconds;
const getKey = (req,name)=>{
  const found = (req.headers.get('Cookie')||'').split(';').map(v=>v.trim()).filter(v=>v.startsWith(name+'='));
  const value = found.length===1 ? found[0].slice(name.length+1) : '';
  return /^[a-f0-9]{64}$/.test(value) ? value : null;
};
function pin() {
  let n;
  do { n=crypto.getRandomValues(new Uint32Array(1))[0]; } while(n>=4294000000);
  return String(n%1000000).padStart(6,'0');
}
async function mac(secret,key,code) {
  const enc = new TextEncoder();
  const signing = await crypto.subtle.importKey('raw',enc.encode(secret),{name:'HMAC',hash:'SHA-256'},false,['sign']);
  const bytes = await crypto.subtle.sign('HMAC',signing,enc.encode('js-activate:'+key+':'+code));
  return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
}
const enabled = `EXISTS (SELECT 1 FROM js_person p WHERE p.person_id=js_activation.account_id
                AND p.role='customer' AND p.disabled_at IS NULL)`;

export async function issueCard(env,staff,account) {
  if (staff?.role!=='staff') return null;
  const code = Array.from(crypto.getRandomValues(new Uint8Array(20)),b=>alphabet[b&31]).join('');
  const url = env.APP_ORIGIN+'/predani/aktivace/#'+code;
  const matrix = cardMatrix(url);
  const until = Date.now()+7*day;
  const row = await env.DB.prepare(`
    UPDATE js_activation SET card_hash=?, card_until=?, issued_by=?, card_attempts=0, card_blocked_at=NULL,
      challenge_hash=NULL, challenge_kind=NULL, otp_hash=NULL
    WHERE account_id=? AND workshop_id=? AND ${enabled}
      AND EXISTS (SELECT 1 FROM js_person p JOIN js_session s USING(person_id)
        WHERE p.person_id=? AND p.workshop_id=? AND p.role='staff'
        AND p.disabled_at IS NULL AND s.token_hash=? AND s.expires_at>?)
    RETURNING card_until`).bind(await digest(code),until,staff.staffId,account,staff.workshopId,
      staff.staffId,staff.workshopId,staff.hash,Date.now()).first();
  if (!row) return null;
  let path='';
  matrix.forEach((line,y)=>line.forEach((v,x)=>{if(v) path+='M'+(x+4)+' '+(y+4)+'h1v1h-1z';}));
  const date = new Intl.DateTimeFormat('cs-CZ',{timeZone:'Europe/Prague',dateStyle:'medium',timeStyle:'short'});
  return page('Aktivace v telefonu',`<article style="text-align:center">
    <h2>J&amp;S SERVIS · Můj vůz</h2>
    <svg role="img" aria-label="Aktivační QR kód" viewBox="0 0 45 45" width="270" style="max-width:100%;background:white" shape-rendering="crispEdges"><path fill="black" d="${path}"/></svg>
    <p><strong style="font-family:monospace">${code.match(/.{4}/g).join(' ')}</strong></p>
    <p>Načtěte kód a vyžádejte si ověřovací SMS. Aktivace je dobrovolná.</p>
    <p>Kartička platí do ${date.format(until)}. Ponechte si ji v soukromí.</p>
    <a href="./">Zpět na předání</a></article>`);
}

const script = `const m=location.hash.match(/^#([A-HJ-NP-Z2-9]{20})$/i);
const field=document.getElementById('card');
if (m && !field) {
  // A freshly scanned card takes precedence over a pending text message.
  location.replace('./?nova=1'+location.hash);
} else {
  if(location.hash) history.replaceState(null,'',location.pathname);
  if(m) {
    // When scanning a new card, never lead with a previous phone registration.
    document.getElementById('renew')?.remove();
    field.value=m[1];
  }
}`;

function screen(req,step,error='') {
  const nonce=randomKey();
  const prompt = step ? `<form action="./" method="post"><input type="hidden" name="op" value="verify">
    <p>Pokud je žádost platná, na ověřený telefon ze servisu přijde šestimístný kód. Platí 5 minut.</p>
    <label for="otp">Kód ze SMS</label><input id="otp" name="otp" type="text" inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" required>
    <button>Potvrdit přihlášení</button></form>
    <p><a href="./?nova=1">Zpět k žádosti o SMS</a></p>` :
    `<p>Kartičku ze servisu můžete použít jednou během 7 dní. Po pěti chybných zadáních kódu ze SMS kartička přestane platit. Novým přihlášením odhlásíte předchozí telefon.</p>
    ${getKey(req,renewName)?'<form id="renew" action="./" method="post"><button name="op" value="renew">Znovu ověřit tento telefon přes SMS</button></form>':''}
    <form action="./" method="post"><input type="hidden" name="op" value="start">
    <label for="card">Kód z kartičky</label><input id="card" name="card" maxlength="24" autocomplete="off" autocapitalize="characters" spellcheck="false" required>
    <button>Vyžádat SMS</button></form>
    `;
  const body = page(step?'Ověření přes SMS':'Aktivace aplikace',`<article>
    ${error?`<p role="alert">${error}</p>`:''}${prompt}
    <p>Po 30 dnech se na stejném telefonu znovu ověříte přes SMS. Po 180 dnech bez ověření nebo při smazání dat prohlížeče požádejte servis o novou kartičku. Při ztrátě telefonu požádejte servis o zablokování přístupu.</p>
    <a href="../../pomoc/">Rychlá pomoc bez aktivace</a></article>
    <script nonce="${nonce}">${script}</script>`);
  return new Response(body,{status:error?400:200,headers:{
    'Content-Type':'text/html; charset=utf-8','Cache-Control':'private, no-store',
    'Referrer-Policy':'same-origin','X-Robots-Tag':'noindex, nofollow',
    'Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"
  }});
}

async function pending(db,challenge) {
  return db.prepare(`SELECT otp_until FROM js_activation WHERE challenge_hash=?
    AND otp_until>? AND attempts<5 AND otp_hash IS NOT NULL AND ${enabled}`)
    .bind(challenge,Date.now()).first();
}

async function begin(req,env,form,renew) {
  const raw=renew ? getKey(req,renewName) : (form.get('card')||'').toUpperCase().replace(/[\s-]/g,'');
  const valid=renew ? !!raw : /^[A-HJ-NP-Z2-9]{20}$/.test(raw);
  const key=randomKey(), code=pin(), now=Date.now();
  const filter=renew?'renew_hash=? AND renew_until>?':'card_hash=? AND card_until>? AND card_attempts<5';
  const challenge=await digest(key);
  const row=valid && await env.DB.prepare(`
    UPDATE js_activation SET challenge_hash=?,challenge_kind=?,otp_hash=?,otp_until=min(?,${renew?"renew_until":"card_until"}),attempts=0,
      next_sms=?, sends=CASE WHEN window_until<=? THEN 1 ELSE sends+1 END,
      window_until=CASE WHEN window_until<=? THEN ? ELSE window_until END
    WHERE ${filter} AND ${enabled} AND next_sms<=? AND (window_until<=? OR sends<4)
    RETURNING contact_ref`).bind(challenge,renew?'renew':'card',await mac(env.OTP_SECRET,key,code),now+300000,
      now+60000,now,now,now+1800000,await digest(raw),now,now,now).first();
  if (row) {
    try {
      // Only a trusted delivery adapter may resolve this pre-verified reference.
      if (await env.SMS.send({contact:row.contact_ref,code})!==true) throw new Error();
    } catch {
      await env.DB.prepare('UPDATE js_activation SET challenge_hash=NULL,challenge_kind=NULL,otp_hash=NULL WHERE challenge_hash=?').bind(challenge).run();
      return screen(req,false,'SMS se nepodařilo odeslat. Zkuste to za minutu.');
    }
  }
  const res=screen(req,true);
  // A double tap during the cooldown must not overwrite the valid challenge.
  if (row) {
    // The SMS provider can finish out of order. An earlier delivery must
    // never replace the cookie issued for a newer attempt.
    const active=await pending(env.DB,challenge);
    if (active) {
      const remaining=Math.ceil((active.otp_until-Date.now())/1000);
      if (remaining>0) res.headers.append('Set-Cookie',cookie(challengeName,key,remaining));
    }
  }
  return res;
}

async function verify(req,env,form) {
  const key=getKey(req,challengeName);
  const code=form.get('otp')||'';
  const fail=()=>screen(req,true,'Kód nelze potvrdit. Zkontrolujte jej nebo si po minutě vyžádejte nový.');
  if (!key || !/^[0-9]{6}$/.test(code)) return fail();
  const now=Date.now(), raw=randomKey(), renewal=randomKey();
  const hash=await digest(key), proof=await mac(env.OTP_SECRET,key,code);
  const renewalHash=await digest(renewal);
  // One transaction. Only the successful request can select its newly rotated
  // random renewal hash. A duplicate request cannot create or replace a login.
  const result=await env.DB.batch([
    env.DB.prepare(`UPDATE js_activation SET
        attempts=attempts+1,
        card_attempts=card_attempts+CASE WHEN challenge_kind='card' THEN 1 ELSE 0 END,
        card_blocked_at=CASE WHEN challenge_kind='card' AND card_attempts=4 THEN ? ELSE card_blocked_at END,
        card_hash=CASE WHEN challenge_kind='card' AND card_attempts=4 THEN NULL ELSE card_hash END,
        otp_hash=CASE WHEN challenge_kind='card' AND card_attempts=4 THEN NULL ELSE otp_hash END
      WHERE challenge_hash=? AND otp_hash<>? AND otp_until>? AND attempts<5
      RETURNING challenge_kind,card_attempts`).bind(now,hash,proof,now),
    env.DB.prepare(`UPDATE js_activation SET activated_at=?, renew_hash=?, renew_until=?,
      card_hash=CASE WHEN challenge_kind='card' THEN NULL ELSE card_hash END,
      challenge_hash=NULL,challenge_kind=NULL,otp_hash=NULL
      WHERE challenge_kind IN ('card','renew') AND challenge_hash=? AND otp_hash=? AND otp_until>? AND attempts<5 AND ${enabled}`)
      .bind(now,renewalHash,now+180*day,hash,proof,now),
    env.DB.prepare(`INSERT INTO js_session (person_id,token_hash,verified_at,expires_at)
      SELECT account_id,?,?,? FROM js_activation WHERE renew_hash=?
      ON CONFLICT(person_id) DO UPDATE SET token_hash=excluded.token_hash,
        verified_at=excluded.verified_at,expires_at=excluded.expires_at RETURNING person_id`)
      .bind(await digest(raw),now,now+30*day,renewalHash)
  ]);
  const failed=result[0].results[0];
  if (failed?.challenge_kind==='card' && failed.card_attempts===5) {
    const locked=screen(req,false,'Po pěti chybných pokusech už tato kartička neplatí. Požádejte servis o novou kartičku.');
    locked.headers.append('Set-Cookie',cookie(challengeName,'',0));
    return locked;
  }
  if (!result[2].results.length) return fail();
  const res=new Response(null,{status:303,headers:{Location:'../','Cache-Control':'private, no-store'}});
  res.headers.append('Set-Cookie',sessionCookie(raw,30*86400));
  res.headers.append('Set-Cookie',cookie(renewName,renewal,180*86400));
  res.headers.append('Set-Cookie',cookie(challengeName,'',0));
  return res;
}

export async function activation(req,env,form) {
  if (req.method==='GET') {
    const key=getKey(req,challengeName);
    const fresh=new URL(req.url).searchParams.get('nova')==='1';
    const resume=key && !fresh && await pending(env.DB,await digest(key));
    return screen(req,!!resume);
  }
  if (!form || form.getAll('op').length!==1 || form.getAll('card').length>1 || form.getAll('otp').length>1) return new Response(null,{status:403});
  if (typeof env.OTP_SECRET!=='string' || env.OTP_SECRET.length<32 || !env.SMS?.send)
    return screen(req,false,'Ověřování přes SMS zatím není zapojené.');
  switch(form.get('op')) {
    case 'start': return begin(req,env,form,false);
    case 'renew': return begin(req,env,form,true);
    case 'verify': return verify(req,env,form);
    default: return new Response(null,{status:400});
  }
}
