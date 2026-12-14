// Synthetic policy exercise only. Caller supplies an authenticated actor.
// No ticket is carried in a URL. Never return the raw source or PDF from here.
import {digest,randomKey} from './session.mjs';
const DAY=86400000;
export async function recordProof(db,actor,grant,method,ref) {
  if(actor?.role!=='staff'||typeof ref!=='string'||!/^DEMO-[A-Z0-9-]{1,36}$/.test(ref))
    throw Error('Chybí ověření pracovníka nebo podklad.');
  const now=Date.now();
  const result=await db.prepare(`INSERT INTO demo_proof(grant_id,method,evidence_ref,checked_by,checked_at)
    SELECT a.grant_id,?,?,p.person_id,? FROM js_available a
    JOIN js_person p ON p.workshop_id=a.workshop_id
    JOIN js_session s USING(person_id)
    WHERE a.grant_id=? AND p.person_id=? AND p.workshop_id=? AND p.role='staff'
      AND p.disabled_at IS NULL AND s.token_hash=? AND s.expires_at>?
      AND ((a.kind='invoice' AND ? IN ('contract','register_and_identity'))
        OR (a.kind='service' AND ?='work_order')) RETURNING grant_id`)
    .bind(method,ref,now,grant,actor.staffId,actor.workshopId,actor.hash,now,method,method).first();
  if(!result) throw Error('Oprávnění nebylo doloženo.');
}
const valid='grant_id=? AND account_id=? AND token_hash=? AND expires_at>?';
const full=valid+' AND hold=0 AND registered_at<=?';
const args=(actor,grant,now)=>[grant,actor.accountId,actor.hash,now];
export async function preview(db,actor,grant) {
  if(actor?.role!=='customer')return null;
  const now=Date.now();
  const r=await db.prepare('SELECT * FROM demo_eligible WHERE '+valid).bind(...args(actor,grant,now)).first();
  if(!r) return null;
  // No free text, document label, plate, contact details or vehicle identifiers.
  return {kind:r.kind,date:r.completed_on,km:r.mileage,
    ...(r.kind==='invoice'?{amountHeller:r.amount_heller}:{}),
    canRequest:r.hold===0&&r.registered_at<=now-DAY};
}
export async function issue(db,actor,grant){
  if(actor?.role!=='customer')return null;
  const raw=randomKey(),hash=await digest(raw),now=Date.now();
  const added=await db.prepare(`INSERT INTO demo_ticket(token_hash,session_hash,grant_id,expires_at)
    SELECT ?,token_hash,grant_id,min(expires_at,?) FROM demo_eligible WHERE ${full}
    RETURNING expires_at`).bind(hash,now+30000,...args(actor,grant,now),now-DAY).first();
  return added?raw:null;
}
export async function redeem(db,actor,grant,raw) {
  if(actor?.role!=='customer'||typeof raw!=='string'||!/^[a-f0-9]{64}$/.test(raw))return 403;
  const hash=await digest(raw),now=Date.now();
  const used=await db.prepare(`DELETE FROM demo_ticket WHERE token_hash=? AND session_hash=?
    AND grant_id=? AND expires_at>? AND EXISTS (SELECT 1 FROM demo_eligible WHERE ${full})
    RETURNING grant_id`).bind(hash,actor.hash,grant,now,...args(actor,grant,now),now-DAY).first();
  return used?200:403;
}
