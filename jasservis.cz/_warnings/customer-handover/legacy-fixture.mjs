import {checkStops} from './recovery.mjs';
import {caseOps,resolveAction} from './casework.mjs';
import {transferCase,confirmTransfer} from './intake.mjs';
import {overviewStamp,protectedOverview} from './overview.mjs';
import {activation,issueCard} from './activation.mjs';
// Regression tests only. Never bind this old handler as an entry point.
import {authenticate, signOut, digest} from './session.mjs';
import {acceptedGrant, revokeAccepted, accept, offer, deliveryStatus, withdraw, openDocument, voiceStatus, Conflict, id} from './handover.mjs';
import {transferConfirmation,reasons, revokeConfirmation, page, office, garage} from './screens.mjs';

const headers = {
  'Content-Type':'text/html; charset=utf-8',
  'Cache-Control':'private, no-store',
  'Referrer-Policy':'same-origin',
  'X-Robots-Tag':'noindex, nofollow, noarchive',
  'X-Content-Type-Options':'nosniff',
  'Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'"
};
const html = (body,status=200) => new Response(body,{status,headers});
const errorPage = (code,title) => html(page(title,'<a href="./" style="color:#ffb37c">Zpět na přehled</a>'),code);
const denied = () => errorPage(403,'Tato akce není dostupná.');
const invalid = () => errorPage(400,'Zkontrolujte výběr dokladů a potvrzení příjemce.');
const redirect = () => new Response(null,{status:303,headers:{...headers,Location:'./'}});

async function submit(req, env, actor, origin, activating) {
  const db=env.DB;
  if (req.headers.get('Origin') !== origin) return denied();
  const type = req.headers.get('Content-Type')?.split(';')[0].trim();
  const length = Number(req.headers.get('Content-Length'));
  if (type !== 'application/x-www-form-urlencoded' ||
      !Number.isInteger(length) || length < 1 || length > 8192) return invalid();
  const form = new URLSearchParams(await req.text());
  if (activating) return activation(req,env,form);
  if (!actor) return new Response(null,{status:401,headers});
  const single = key => form.getAll(key).length===1 ? form.get(key) : null;
  const op = single('op');
  if(caseOps.includes(op)) {
    if(actor.role!=='staff') return denied();
    try { await resolveAction(db,actor,op,form,env.STOP_JOURNAL); }
    catch(e){if(e instanceof Conflict)return errorPage(409,'Zkontrolujte údaje a znovu otevřete aktuální přehled.');throw e;}
    return redirect();
  }
  if (op === 'delivery') {
    if(actor.role!=='staff' || !/^[a-f0-9-]{36}$/.test(single('request')||'')) return denied();
    const row=await deliveryStatus(db,actor,single('request'));
    if(!row) return new Response(null,{status:404,headers});
    const {total,accepted,unavailable,notice}=row;
    return Response.json({total,accepted,unavailable,notice},{headers:{'Cache-Control':'private, no-store'}});
  }
  if (op === 'overview') {
    const stamp=single('stamp');
    if (!stamp || !/^[a-f0-9]{64}$/.test(stamp) || Array.from(form.keys()).length!==2) return denied();
    const current=await overviewStamp(db,actor);
    return new Response(null,{status:!current?401:current===stamp?204:409,headers});
  }
  if (op==='review-transfer' || op==='confirm-transfer') {
    if(actor.role!=='staff') return denied();
    const review=op==='review-transfer', key=single('case');
    if (!/^[a-f0-9-]{36}$/.test(key||'') || form.size!==(review?2:6)) return invalid();
    const before=review && await overviewStamp(db,actor);
    const row=await transferCase(db,actor,key);
    const until=review ? Date.now()+300000 : Number(single('until'));
    if(!Number.isSafeInteger(until)||until<=Date.now()) throw new Conflict();
    const proof=await digest(JSON.stringify(['transfer',actor.hash,actor.workshopId,row,until]));
    if (review) {
      if(!before || await overviewStamp(db,actor)!==before) throw new Conflict();
      return protectedOverview(transferConfirmation(row,until,proof),before,headers);
    }
    if(single('proof')!==proof) throw new Conflict();
    if(single('confirm')!=='yes'||single('workOrder')?.trim()!==row.visit_label.trim())
      return errorPage(400,'Ověřte číslo zakázkového listu a potvrďte příjemce.');
    await confirmTransfer(db,actor,row,until);
    return redirect();
  }
  if (op === 'card') {
    if (actor.role!=='staff' || single('confirm')!=='yes' || !single('recipient')) return denied();
    const card=await issueCard(env,actor,single('recipient'));
    if (!card) return errorPage(409,'Zkontrolujte ověřený kontakt zákazníka.');
    return html(card);
  }
  // This action needs only an opaque vehicle reference, never a transcript.
  if (op === 'voice') {
    if (actor.role !== 'customer' || Array.from(form.keys()).length !== 2) return denied();
    let vehicle;
    try { vehicle = id(single('vehicle')); } catch { return denied(); }
    const status = await voiceStatus(db,actor,vehicle);
    if (!status.active) return denied();
    return Response.json({active:true,until:status.until},{
      headers:{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff',
               'X-Robots-Tag':'noindex, nofollow'}
    });
  }
  if (op === 'logout') {
    const cookie = await signOut(db,actor);
    return new Response(null,{status:303,headers:{...headers,Location:'./','Set-Cookie':cookie}});
  }
  let visit, grants, recipient;
  try {
    visit = id(single('visit'));
    grants = form.getAll('grant').map(id);
    if (!grants.length || grants.length > 20 || new Set(grants).size !== grants.length) return invalid();
    if (actor.role === 'staff') recipient = id(single('recipient'));
  } catch { return invalid(); }
  if (actor.role==='staff' && (op==='review-revoke' || op==='revoke')) {
    const reason=single('reason');
    const review=op==='review-revoke';
    if (grants.length!==1 || !reasons.has(reason) || (!review && single('confirm')!=='yes')) return invalid();
    const before=review && await overviewStamp(db,actor);
    const row=await acceptedGrant(db,actor,visit,recipient,grants[0]);
    const until=review ? Date.now()+300000 : Number(single('until'));
    if (!Number.isSafeInteger(until) || until<=Date.now()) throw new Conflict();
    // Bind this short-lived confirmation to the session, displayed values and reason.
    const proof=await digest(JSON.stringify(['revoke',actor.hash,actor.workshopId,row,reason,until]));
    if (review) {
      if (!before || await overviewStamp(db,actor)!==before) throw new Conflict();
      return protectedOverview(revokeConfirmation(row,reason,until,proof),before,headers);
    }
    if (single('proof')!==proof) throw new Conflict();
    await revokeAccepted(db,actor,row,reason,until);
    return redirect();
  }
  if (actor.role === 'staff' && op === 'offer') {
    if (single('confirm') !== 'yes') return invalid();
    const key=form.has('request')?single('request'):crypto.randomUUID();
    if (!/^[a-f0-9-]{36}$/.test(key||'')) return invalid();
    await offer(db,actor,visit,recipient,grants,key);
    if(req.headers.get('Accept')==='application/json') return new Response(null,{status:204,headers});
  } else if (actor.role === 'staff' && op === 'withdraw' && grants.length===1) {
    await withdraw(db,actor,visit,recipient,grants[0]);
  } else if (actor.role === 'customer' && op === 'accept' && !form.has('recipient')) {
    await accept(db,actor,visit,grants);
  } else return denied();
  return redirect();
}

export default {
  async fetch(req,env) {
    const url = new URL(req.url);
    const activating = url.pathname === '/predani/aktivace/';
    if (!['test.invalid','127.0.0.1','localhost'].includes(url.hostname) || env.MODE !== 'private-preview' || url.protocol !== 'https:' ||
        env.APP_ORIGIN !== url.origin || (!activating && url.pathname !== '/predani/') ||
        !env.DB || !env.DOCUMENTS) return new Response(null,{status:404,headers});
    let response;
    try {
      const before=await checkStops(env.DB,env.STOP_JOURNAL);
      response=await handle(req,env,url,activating,before);
      const after=await checkStops(env.DB,env.STOP_JOURNAL);
      // A completed closure or maintenance cycle can fit into a slow read.
      // Discard any content built under the earlier version.
      if(before.version!==after.version && response.ok) throw new Conflict();
      return response;
    } catch (e) {
      if(response?.body) try {await response.body.cancel();} catch {}
      if (e instanceof Conflict) return errorPage(409,'Stav dokumentů se změnil. Obnovte přehled.');
      return errorPage(503,'Dokumenty teď nejsou dostupné. Zkuste to prosím později.');
    }
  }
};

async function handle(req,env,url,activating,initial) {
  const actor = await authenticate(env.DB,req);
  if (activating && actor) return new Response(null,{status:303,headers:{...headers,Location:'../'}});
  if (req.method === 'POST') return await submit(req,env,actor,url.origin,activating);
  if (activating && req.method==='GET') return await activation(req,env);
  if (!actor) return html(page('Ověřte prosím svou totožnost',
    '<article><p>Pro zobrazení dokumentů je potřeba platné přihlášení.</p><a href="./aktivace/">Přihlásit se přes SMS nebo aktivovat kartičku</a></article>'),401);
  if (req.method !== 'GET') return new Response(null,{status:405,headers:{...headers,Allow:'GET, POST'}});
  if (url.searchParams.has('doc')) {
    if (actor.role !== 'customer') return denied();
    let grant;
    try { grant = id(url.searchParams.get('doc')); }
    catch { return errorPage(404,'Dokument není dostupný.'); }
    return await openDocument(env.DB,env.DOCUMENTS,actor,grant,url.searchParams.get('download')==='1',env.STOP_JOURNAL,initial);
  }
  const render = actor.role === 'staff' ? office : garage;
  const before=await overviewStamp(env.DB,actor);
  if (!before) return errorPage(401,'Přihlášení skončilo.');
  const body=await render(env.DB,actor);
  const after=await overviewStamp(env.DB,actor);
  if (!after) return errorPage(401,'Přihlášení skončilo.');
  if (after!==before) throw new Conflict();
  return protectedOverview(body,after,headers);
}
