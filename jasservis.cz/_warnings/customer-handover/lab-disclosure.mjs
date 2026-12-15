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
  return (await begin(db,actor,grant))?.ticket??null;
}
// Explicit replacement is compare-and-swap, never cancel by account alone.
export async function begin(db,actor,grant,replace=null){
  if(replace!==null&&(typeof replace!=='string'||!/^[a-f0-9-]{36}$/.test(replace)))return null;
  if(actor?.role!=='customer')return null;
  const raw=randomKey(),hash=await digest(raw),now=Date.now();
  const transfer=crypto.randomUUID();
  const added=await db.prepare(`INSERT INTO demo_ticket(token_hash,session_hash,owner,grant_id,expected_hash,expires_at,transfer_id)
    SELECT ?,token_hash,account_id,grant_id,file_hash,min(expires_at,?),? FROM demo_eligible WHERE ${full}
      AND (? IS NULL OR EXISTS(SELECT 1 FROM demo_ticket t WHERE t.transfer_id=?
        AND t.owner=demo_eligible.account_id AND t.session_hash=demo_eligible.token_hash
        AND t.grant_id=demo_eligible.grant_id))
    ON CONFLICT(owner) DO UPDATE SET token_hash=excluded.token_hash,session_hash=excluded.session_hash,
      transfer_id=excluded.transfer_id,busy=0,lease_until=NULL,position=0,grant_id=excluded.grant_id,expected_hash=excluded.expected_hash,expires_at=excluded.expires_at
      WHERE (? IS NULL AND ((demo_ticket.busy=0 AND demo_ticket.expires_at<=?)
          OR (demo_ticket.busy=1 AND demo_ticket.lease_until<=? AND demo_ticket.grant_id<>excluded.grant_id)))
        OR (demo_ticket.transfer_id=? AND demo_ticket.session_hash=excluded.session_hash
          AND demo_ticket.grant_id=excluded.grant_id)
    RETURNING expires_at`).bind(hash,now+30000,transfer,...args(actor,grant,now),now-DAY,replace,replace,replace,now,now,replace).first();
  return added?{ticket:raw,transfer}:null;
}
export async function redeem(db,actor,grant,raw) {
  if(actor?.role!=='customer'||typeof raw!=='string'||!/^[a-f0-9]{64}$/.test(raw))return 403;
  const hash=await digest(raw),now=Date.now();
  const used=await db.prepare(`DELETE FROM demo_ticket WHERE token_hash=? AND session_hash=?
    AND busy=0 AND position=0 AND grant_id=? AND expires_at>? AND EXISTS (SELECT 1 FROM demo_eligible WHERE ${full} AND file_hash=demo_ticket.expected_hash)
    RETURNING grant_id`).bind(hash,actor.hash,grant,now,...args(actor,grant,now),now-DAY).first();
  return used?200:403;
}

// Isolated request handler. The storage key and expected bytes come from the
// trusted import. The caller must pass a freshly authenticated actor each time.
const cache={'Cache-Control':'private, no-store, no-transform'};
const deny=status=>new Response(null,{status,headers:cache});
const hex=bytes=>Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('');
export async function readPart(db,bucket,actor,grant,raw,range,transfer=null){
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
  let claimed;
  try {
    const hash=await digest(raw),now=Date.now();
    const row=await primary().prepare(`UPDATE demo_ticket SET busy=1,lease_until=min(expires_at,?) WHERE busy=0 AND (? IS NULL OR transfer_id=?) AND token_hash=? AND session_hash=?
      AND grant_id=? AND position=? AND expires_at>? AND EXISTS (${query} AND e.file_hash=demo_ticket.expected_hash)
      RETURNING expected_hash,transfer_id,lease_until`).bind(now+15000,transfer,transfer,hash,actor.hash,grant,offset,now,...params(now)).first();
    if(!row)return deny(403);
    claimed=hash;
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
    const finish=more?'UPDATE demo_ticket SET token_hash=?,position=?,expires_at=?,busy=0,lease_until=NULL':'DELETE FROM demo_ticket';
    const write=more?[key,end+1,time+30000]:[];
    const valid=await primary().prepare(finish+` WHERE token_hash=? AND busy=1 AND lease_until>? AND transfer_id=? AND position=? AND session_hash=? AND expires_at>?
      AND EXISTS (${same}) RETURNING grant_id`).bind(...write,hash,time,row.transfer_id,offset,actor.hash,time,...check).first();
    if(!valid)return deny(403);
    claimed=null;
    return new Response(bytes,{status:206,headers:{...cache,'Content-Type':'application/pdf',
      'X-Internal-Deadline':String(row.lease_until),'Content-Range':range.replace('=',' ')+'/'+part.total,'Content-Length':String(length),
      ...(more?{'X-Next-Ticket':next}:{})}});
  }catch{return deny(503);}
  finally{
    if(claimed){
      try{await primary().prepare('DELETE FROM demo_ticket WHERE token_hash=? AND busy=1').bind(claimed).run();}
      catch{/* Retain a stuck reservation until a verified reset. */}
    }
  }
}

export async function endMandate(db,actor,mandate){
  if(actor?.role!=='staff')return false;
  const now=Date.now();
  const result=await db.prepare(`INSERT INTO demo_mandate_end(mandate_id,at,actor)
    SELECT m.mandate_id,?,p.person_id FROM js_mandate m
    JOIN js_person p USING(workshop_id) JOIN js_session s USING(person_id)
    WHERE m.mandate_id=? AND m.ended_at IS NULL AND p.role='staff' AND p.disabled_at IS NULL
      AND p.person_id=? AND m.workshop_id=? AND s.token_hash=? AND s.expires_at>?
    RETURNING mandate_id`).bind(now,mandate,actor.staffId,actor.workshopId,actor.hash,now).first();
  return !!result;
}

// Independently approved successor for this invoice only. A new offer,
// acceptance, and proof are still required. No financial access by vehicle alone.
export async function successor(db,actor,previous,mandate,reference){
  if(actor?.role!=='staff'||!/^DEMO-[A-Z0-9-]{1,36}$/.test(reference))return null;
  const now=Date.now();
  const added=await db.prepare(`INSERT INTO js_grant
    (grant_id,document_id,account_id,role_id,approved_by,approved_at)
    SELECT ?,old.document_id,m.account_id,x.role_id,p.person_id,?
    FROM js_grant old JOIN demo_grant_mandate b ON b.grant_id=old.grant_id
    JOIN demo_mandate_end closed ON closed.mandate_id=b.mandate_id
    JOIN js_document d ON d.document_id=old.document_id AND d.kind='invoice'
    JOIN js_mandate m ON m.party_id=d.party_id AND m.account_id<>old.account_id AND m.ended_at IS NULL
    JOIN js_eligible e ON e.source_key=d.source_key AND e.visit_id=d.visit_id AND e.kind=d.kind
      AND e.party_id=d.party_id AND e.account_id=m.account_id AND e.workshop_id=m.workshop_id
      AND e.file_hash=d.file_hash AND e.completed_on=d.service_on AND e.issued_on=d.issued_on
      AND e.vehicle_id=d.vehicle_at_review
    JOIN demo_scope x ON x.role_id=e.role_id AND x.visit_id=d.visit_id AND x.purpose='finance'
      AND x.party=m.party_id AND x.evidence_ref=? AND x.valid_from<=? AND x.valid_until>?
    JOIN js_person p ON p.workshop_id=m.workshop_id JOIN js_session s ON s.person_id=p.person_id
    WHERE old.grant_id=? AND old.revoked_at=closed.at AND old.revoked_by=closed.actor
      AND NOT EXISTS(SELECT 1 FROM demo_pending_end x WHERE x.party_id=m.party_id AND x.workshop_id=m.workshop_id)
      AND d.withdrawn_at IS NULL AND m.mandate_id=? AND m.workshop_id=?
      AND p.role='staff' AND p.person_id=? AND p.disabled_at IS NULL AND s.token_hash=? AND s.expires_at>?
      AND NOT EXISTS(SELECT 1 FROM js_grant g WHERE g.document_id=d.document_id AND g.account_id=m.account_id)
    ON CONFLICT DO NOTHING RETURNING grant_id`).bind(crypto.randomUUID(),now,reference,now,now,previous,mandate,
      actor.workshopId,actor.staffId,actor.hash,now).first();
  return added?.grant_id??null;
}
export async function mandateEvents(db){
  const {results}=await db.prepare(`SELECT e.mandate_id,e.at,e.actor,m.workshop_id,m.party_id,m.account_id,m.ended_at,
    (SELECT json_group_array(json_array(z.grant_id,z.revoked_at,z.revoked_by))
      FROM (SELECT g.grant_id,g.revoked_at,g.revoked_by FROM demo_end_grant b
        JOIN js_grant g USING(grant_id) WHERE b.mandate_id=e.mandate_id ORDER BY g.grant_id) z) AS revoked
    FROM demo_mandate_end e JOIN js_mandate m USING(mandate_id) ORDER BY e.mandate_id`).all();
  return results.map(r=>['REVOKE_MANDATE',r.mandate_id,r.at,r.actor,r.workshop_id,r.party_id,r.account_id,r.ended_at,JSON.parse(r.revoked)]);
}
export async function mandateSeal(db){
  return digest(JSON.stringify(['mandate-v2',await mandateEvents(db)]));
}
