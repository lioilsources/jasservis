// Synthetic policy exercise only. Caller supplies an authenticated actor.
// No ticket is carried in a URL. Only the range handler can release bytes.
import {digest,randomKey} from './session.mjs';
const DAY=86400000;
export async function recordProof(db,actor,grant,method,ref) {
  if(actor?.role!=='staff'||typeof ref!=='string'||!/^DEMO-[A-Z0-9-]{1,36}$/.test(ref))
    throw Error('Chybí ověření pracovníka nebo podklad.');
  const now=Date.now();
  const result=await db.prepare(`INSERT INTO demo_proof(grant_id,method,evidence_ref,checked_by,checked_at)
    SELECT a.grant_id,?,?,p.person_id,? FROM demo_authority a
    JOIN js_person p ON p.workshop_id=a.workshop_id
    JOIN js_session s USING(person_id)
    WHERE a.grant_id=? AND p.person_id=? AND p.workshop_id=? AND p.role='staff'
      AND p.disabled_at IS NULL AND s.token_hash=? AND s.expires_at>?
      AND a.valid_from<=? AND a.valid_until>? AND a.evidence_ref=?
      AND ((a.purpose='finance' AND ? IN ('contract','register_and_identity'))
        OR (a.purpose IN ('owner','operator') AND ?='contract')
        OR (a.purpose='driver' AND ?='work_order')) RETURNING grant_id`)
    .bind(method,ref,now,grant,actor.staffId,actor.workshopId,actor.hash,now,now,now,ref,method,method,method).first();
  if(!result) throw Error('Oprávnění nebylo doloženo.');
}
const valid='grant_id=? AND account_id=? AND token_hash=? AND valid_from<=? AND expires_at>?';
const full=valid+' AND hold=0 AND registered_at<=?';
const args=(actor,grant,now)=>[grant,actor.accountId,actor.hash,now,now];
export async function preview(db,actor,grant) {
  if(actor?.role!=='customer')return null;
  const now=Date.now();
  const r=await db.prepare('SELECT * FROM demo_eligible WHERE '+valid).bind(...args(actor,grant,now)).first();
  if(!r) return null;
  // No free text, document label, plate, contact details or vehicle identifiers.
  return {kind:r.kind,date:r.completed_on,km:r.mileage,
    ...(r.kind!=='service'?{amountHeller:r.amount_heller}:{}),
    canRequest:r.hold===0&&r.registered_at<=now-DAY};
}
export async function issue(db,actor,grant){
  if(actor?.role!=='customer')return null;
  const raw=randomKey(),hash=await digest(raw),now=Date.now();
  const added=await db.prepare(`INSERT INTO demo_ticket(token_hash,session_hash,grant_id,expected_hash,expires_at)
    SELECT ?,token_hash,grant_id,file_hash,min(expires_at,?) FROM demo_eligible WHERE ${full}
    RETURNING expires_at`).bind(hash,now+30000,...args(actor,grant,now),now-DAY).first();
  return added?raw:null;
}
export async function redeem(db,actor,grant,raw) {
  if(actor?.role!=='customer'||typeof raw!=='string'||!/^[a-f0-9]{64}$/.test(raw))return 403;
  const hash=await digest(raw),now=Date.now();
  const used=await db.prepare(`DELETE FROM demo_ticket WHERE token_hash=? AND session_hash=?
    AND position=0 AND grant_id=? AND expires_at>? AND EXISTS (SELECT 1 FROM demo_eligible WHERE ${full} AND file_hash=demo_ticket.expected_hash)
    RETURNING grant_id`).bind(hash,actor.hash,grant,now,...args(actor,grant,now),now-DAY).first();
  return used?200:403;
}

// Isolated request handler. The storage key and expected bytes come from the
// trusted import. The caller must pass a freshly authenticated actor each time.
const cache={'Cache-Control':'private, no-store, no-transform'};
const deny=status=>new Response(null,{status,headers:cache});
const hex=bytes=>Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
export async function readPart(db,bucket,actor,grant,raw,range){
  if(actor?.role!=='customer'||typeof raw!=='string'||!/^[a-f0-9]{64}$/.test(raw))return deny(403);
  const match=typeof range==='string'&&/^bytes=(0|[1-9]\d{0,14})-([0-9]{1,15})$/.exec(range);
  if(!match)return deny(416);
  const offset=Number(match[1]),end=Number(match[2]),length=end-offset+1;
  if(offset%65536||length<1||length>65536)return deny(416);
  const primary=()=>db.withSession?db.withSession('first-primary'):db;
  const query=`SELECT e.object_key,e.file_hash,p.total,p.part_hash FROM demo_eligible e
    JOIN demo_part p USING(file_hash) WHERE p.position=? AND min(p.total-1,p.position+65535)=?
    AND ${full}`;
  const params=now=>[offset,end,...args(actor,grant,now),now-DAY];
  try {
    const hash=await digest(raw),now=Date.now();
    const row=await primary().prepare(`DELETE FROM demo_ticket WHERE token_hash=? AND session_hash=?
      AND grant_id=? AND position=? AND expires_at>? AND EXISTS (${query} AND e.file_hash=demo_ticket.expected_hash)
      RETURNING expected_hash`).bind(hash,actor.hash,grant,offset,now,...params(now)).first();
    if(!row)return deny(403);
    const lookup=()=>primary().prepare(query).bind(...params(Date.now())).first();
    const part=await lookup();
    if(!part||row.expected_hash!==part.file_hash)return deny(403);
    const obj=await bucket.get(part.object_key,{range:{offset,length}});
    if(!obj||obj.size!==part.total||obj.range?.offset!==offset||obj.range?.length!==length){
      await obj?.body?.cancel();
      return deny(503);
    }
    const bytes=await obj.arrayBuffer();
    if(bytes.byteLength!==length||hex(await crypto.subtle.digest('SHA-256',bytes))!==part.part_hash)
      return deny(503);
    const more=end+1<part.total,next=more?randomKey():null,key=more?await digest(next):null;
    const time=Date.now();
    const same=query+' AND e.object_key=? AND e.file_hash=? AND p.total=? AND p.part_hash=?';
    const check=[...params(time),part.object_key,part.file_hash,part.total,part.part_hash];
    const valid=more?await primary().prepare(`INSERT INTO demo_ticket
      (token_hash,session_hash,grant_id,position,expected_hash,expires_at)
      SELECT ?,?,?,?,?,? WHERE EXISTS (${same}) RETURNING grant_id`)
      .bind(key,actor.hash,grant,end+1,part.file_hash,time+30000,...check).first()
      :await primary().prepare(same).bind(...check).first();
    if(!valid)return deny(403);
    return new Response(bytes,{status:206,headers:{...cache,'Content-Type':'application/pdf',
      'Content-Range':range.replace('=',' ')+'/'+part.total,'Content-Length':String(length),
      ...(more?{'X-Next-Ticket':next}:{})}});
  }catch{return deny(503);}
}
