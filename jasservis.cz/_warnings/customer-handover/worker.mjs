// Standalone entry point for an isolated preview. No route or binding is deployed.
import {authenticate, signOut} from './session.mjs';
import {accept, offer, withdraw, openDocument, voiceStatus, Conflict, id} from './handover.mjs';
import {page, office, garage} from './screens.mjs';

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

async function submit(req, db, actor, origin) {
  if (req.headers.get('Origin') !== origin) return denied();
  const type = req.headers.get('Content-Type')?.split(';')[0].trim();
  const length = Number(req.headers.get('Content-Length'));
  if (type !== 'application/x-www-form-urlencoded' ||
      !Number.isInteger(length) || length < 1 || length > 8192) return invalid();
  const form = new URLSearchParams(await req.text());
  const single = key => form.getAll(key).length===1 ? form.get(key) : null;
  const op = single('op');
  // This action accepts only an opaque vehicle reference. It never needs a
  // question, speech recording, VIN, document, account id or local demo flag.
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
  if (actor.role === 'staff' && op === 'offer') {
    if (single('confirm') !== 'yes') return invalid();
    await offer(db,actor,visit,recipient,grants);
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
    if (env.MODE !== 'private-preview' || url.protocol !== 'https:' ||
        env.APP_ORIGIN !== url.origin || url.pathname !== '/predani/' ||
        !env.DB || !env.DOCUMENTS) return new Response(null,{status:404,headers});
    try {
      const actor = await authenticate(env.DB,req);
      if (!actor) return html(page('Ověřte prosím svou totožnost',
        '<p>Pro zobrazení dokumentů je potřeba platné přihlášení. V této pracovní verzi ještě není přihlašování zapojené.</p>'),401);
      if (req.method === 'POST') return await submit(req,env.DB,actor,url.origin);
      if (req.method !== 'GET') return new Response(null,{status:405,headers:{...headers,Allow:'GET, POST'}});
      if (url.searchParams.has('doc')) {
        if (actor.role !== 'customer') return denied();
        let grant;
        try { grant = id(url.searchParams.get('doc')); }
        catch { return errorPage(404,'Dokument není dostupný.'); }
        return await openDocument(env.DB,env.DOCUMENTS,actor,grant,url.searchParams.get('download')==='1');
      }
      const render = actor.role === 'staff' ? office : garage;
      return html(await render(env.DB,actor));
    } catch (e) {
      if (e instanceof Conflict) return errorPage(409,'Stav dokumentů se změnil. Obnovte přehled.');
      return errorPage(503,'Dokumenty teď nejsou dostupné. Zkuste to prosím později.');
    }
  }
};
