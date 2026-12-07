const upstream = 'https://api.dataovozidlech.cz/api/vehicletechnicaldata/v2';
export const route = '/api/asistent-vin';
const sites = ['https://jasservis.cz','https://www.jasservis.cz'];

// Isolate-local budget; the provider also enforces 27/min across the key.
const budget=new Map();
let windowStart=0, total=0;
function canRequest(ip) {
  const now=Date.now();
  if (now-windowStart>=60000) {windowStart=now; total=0; budget.clear();}
  const n=budget.get(ip)||0;
  if (n>=3 || total>=12) return false;
  budget.set(ip,n+1);
  total++;
  return true;
}

async function readVin(request) {
  const rd = request.body?.getReader();
  if (!rd) throw Error();
  let n=0, s='';
  const dec = new TextDecoder('utf-8',{fatal:true});
  for (;;) {
    const {value,done}=await rd.read();
    if (done) break;
    n += value.length;
    if (n>96) { await rd.cancel(); throw Error(); }
    s += dec.decode(value,{stream:true});
  }
  const b = JSON.parse(s+dec.decode());
  if (!b || Object.keys(b).join()!=='vin' || typeof b.vin!=='string' || b.vin.length!==17 || !/^[A-HJ-NPR-Z0-9]+$/.test(b.vin) || !/[A-Z]/.test(b.vin) || !/[0-9]/.test(b.vin)) throw Error();
  return b.vin;
}
const field = v => typeof v==='string' && !/[\x00-\x1f\x7f]/.test(v) && v.trim().length <= 100 && !/^[.\s-]*$/.test(v) ? v.trim() : null;
// The registry describes a calendar date, not a local-time or UTC deadline.
function dateOnly(value) {
  const match=typeof value==='string' && /^(\d{4}-\d{2}-\d{2})(?:T00:00:00(?:\.0{1,7})?(?:Z|[+-]\d{2}:\d{2})?)?$/.exec(value);
  if (!match || match[1]<'1900-01-01') return null;
  const stamp=Date.parse(match[1]+'T00:00:00Z');
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0,10)===match[1] ? match[1] : null;
}
export async function vehicle(request, env, allowOrigin, registryFetch=fetch, permit=canRequest) {
  const u=new URL(request.url);
  const origin=request.headers.get('origin');
  const headers={'cache-control':'private, no-store','vary':'Origin','x-content-type-options':'nosniff'};
  if (allowOrigin && sites.includes(origin)) {
    headers['access-control-allow-origin']=origin;
    headers['access-control-allow-methods']='POST, OPTIONS';
    headers['access-control-allow-headers']='Content-Type';
  }
  const out=(status, code, info={})=>Response.json({status:code,...info},{headers,status});
  // Categorical service health only; never send or log VINs, credentials,
  // upstream response bodies, IPs, or raw exception messages.
  function unavailable(reason) {
    headers['x-registry-availability']=reason;
    return out(503,'unavailable');
  }
  if (u.pathname!==route || u.search) return out(404,'unavailable');
  if (!headers['access-control-allow-origin']) return out(403,'unavailable');
  if (request.method==='OPTIONS') return new Response(null,{status:204,headers});
  if (request.method!=='POST') return out(405,'unavailable');
  if (request.headers.get('content-type')!=='application/json') return out(415,'invalid');
  let vin; try {vin=await readVin(request);} catch {return out(400,'invalid');}
  const ip=request.headers.get('CF-Connecting-IP');
  const key=typeof env.RSV_API_KEY==='string' ? env.RSV_API_KEY.trim() : '';
  if (!key) return unavailable('configuration');
  if (!ip) return unavailable('network-context');
  try {
    if (!permit(ip)) return out(429,'busy');
    const target=new URL(upstream);
    target.searchParams.set('vin',vin);
    // Older Workers compatibility dates reject redirect:'error' before fetch.
    // Never follow a redirect with the registry key or the customer's VIN.
    const r=await registryFetch(target,{headers:{'API_KEY':key,'Accept':'application/json'},redirect:'manual',signal:AbortSignal.timeout(4500)});
    if (r.status>=300 && r.status<400) return unavailable('upstream-redirect');
    if (r.status===429) return out(429,'busy');
    if (!r.ok) return unavailable(r.status===401 || r.status===403 ? 'upstream-authorization' : 'upstream-status');
    const b=await r.json();
    if (b?.Status===3 && b.Data===null) return out(200,'not-found');
    if (!(b?.Status===1 || b?.Success===true)) return unavailable('upstream-format');
    if (b.Data==null) return out(200,'not-found');
    if (Array.isArray(b.Data)) {
      if (!b.Data.length) return out(200,'not-found');
      return unavailable('upstream-format');
    }
    const d=b.Data;
    const brand=field(d.TovarniZnacka), model=field(d.ObchodniOznaceni);
    if (d.VIN!==vin) return out(200,'unconfirmed');
    const stkUntil=dateOnly(d.PravidelnaTechnickaProhlidkaDo);
    if ((!brand || !model) && !stkUntil) return out(200,'unconfirmed');
    return out(200,'found',{brand,model,...(stkUntil?{stkUntil}:{})});
  } catch {return unavailable('upstream-connectivity');}
}
