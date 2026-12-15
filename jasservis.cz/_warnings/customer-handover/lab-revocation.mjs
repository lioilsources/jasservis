// Local fault-injection model. The isolated intent register remains available
// when the simulated receipt service is down. Neither service is a live binding.
import {DatabaseSync} from 'node:sqlite';
import {digest} from './session.mjs';
import {endMandate,mandateEvents,mandateSeal} from './lab-disclosure.mjs';
import {registerVerified} from './intake.mjs';
const check=ok=>{if(!ok)throw Error('Chybí nezávislé potvrzení.');};
const json=JSON.stringify;
const bytes=seal=>new TextEncoder().encode(json(['demo-ack-v1',seal]));
export async function witness(t){
  const store=new DatabaseSync(':memory:');
  t.after(()=>store.close());
  store.exec('CREATE TABLE requests(id TEXT PRIMARY KEY,identity TEXT NOT NULL,body TEXT)');
  const keys=await crypto.subtle.generateKey('Ed25519',false,['sign','verify']);
  const list=()=>store.prepare('SELECT * FROM requests ORDER BY id').all();
  const head=async()=>{
    const rows=list();
    check(rows.every(r=>r.body));
    return digest(json(['mandate-v2',rows.map(r=>JSON.parse(r.body))]));
  };
  return {
    key:keys.publicKey,
    reserve(id,identity){
      const old=store.prepare('SELECT identity FROM requests WHERE id=?').get(id);
      if(old)check(old.identity===json(identity));
      else store.prepare('INSERT INTO requests VALUES(?,?,NULL)').run(id,json(identity));
    },
    async current(){check(!this.down);return head();},
    async commit(events){
      check(!this.down);
      for(const row of events){
        const [type,id,at,actor,site,party,account,ended,grants]=row;
        check(type==='REVOKE_MANDATE'&&ended===at&&grants.every(([,time,by])=>time===at&&by===actor));
        this.reserve(id,[actor,site,party,account]);
        const found=store.prepare('SELECT body FROM requests WHERE id=?').get(id);
        if(found.body)check(found.body===json(row));
        else store.prepare('UPDATE requests SET body=? WHERE id=?').run(json(row),id);
      }
      const seal=await head();
      check(!this.lostReply);
      return {seal,signature:Array.from(new Uint8Array(await crypto.subtle.sign('Ed25519',keys.privateKey,bytes(seal))))};
    }
  };
}
// Internal, authenticated supervisor flow. A failed reservation never prevents
// the local restriction. An unresolved intent must not be silently discarded.
export async function requestEnd(db,actor,id,remote){
  if(actor?.role!=='staff')return false;
  const row=await db.prepare(`SELECT m.* FROM js_mandate m JOIN js_person p USING(workshop_id)
    JOIN js_session s USING(person_id) WHERE m.mandate_id=? AND m.workshop_id=? AND m.ended_at IS NULL
      AND p.role='staff' AND p.disabled_at IS NULL AND p.person_id=? AND s.token_hash=? AND s.expires_at>?
      AND EXISTS(SELECT 1 FROM js_supervisor z WHERE z.person_id=p.person_id AND z.workshop_id=m.workshop_id)`)
    .bind(id,actor.workshopId,actor.staffId,actor.hash,Date.now()).first();
  if(!row)return false;
  let reserved=true;
  try{remote.reserve(id,[actor.staffId,row.workshop_id,row.party_id,row.account_id]);}
  catch{reserved=false;}
  check(await endMandate(db,actor,id));
  return {local:true,reserved,confirmed:false};
}
export async function confirmEnds(db,remote,pinned){
  const events=await mandateEvents(db);
  const {seal,signature}=await remote.commit(events);
  check(await crypto.subtle.verify('Ed25519',pinned,Uint8Array.from(signature),bytes(seal)));
  check(await remote.current()===seal&&await mandateSeal(db)===seal);
  if(events.length)await db.batch(events.map(([,id,at])=>db.prepare(`INSERT INTO demo_ack
    SELECT mandate_id,?,? FROM demo_mandate_end WHERE mandate_id=? AND at=?
    ON CONFLICT(mandate_id) DO NOTHING`).bind(seal,json(signature),id,at)));
  check(!await db.prepare('SELECT 1 FROM demo_pending_end LIMIT 1').first());
  check(await remote.current()===seal&&await mandateSeal(db)===seal);
  return seal;
}

// Only the test adapter writes the review marker. Never infer a recipient.
// The database trigger checks again if a revocation lands during object I/O.
export async function importCredit(db,bucket,staff,review){
  check(review.kind==='credit'&&staff?.role==='staff');
  const hold=async()=>db.prepare(`INSERT INTO js_import_hold
    (workshop_id,visit_id,source_key,label,held_at,file_hash,held_kind,intended)
    SELECT v.workshop_id,v.visit_id,r.source_key,'Čeká na kontrolu pověření',?,r.file_hash,'credit','[]'
    FROM js_source_review r JOIN js_visit v USING(visit_id)
    JOIN js_person p ON p.workshop_id=v.workshop_id JOIN js_session s USING(person_id)
    WHERE p.role='staff' AND p.disabled_at IS NULL AND s.token_hash=? AND s.expires_at>?
      AND p.person_id=? AND v.workshop_id=? AND v.visit_id=? AND r.source_key=? AND r.kind='credit'
      AND NOT EXISTS(SELECT 1 FROM js_document d WHERE d.source_key=r.source_key)
      AND EXISTS(SELECT 1 FROM demo_pending_end x WHERE x.party_id=r.party_id AND x.workshop_id=v.workshop_id)
    ON CONFLICT(workshop_id,visit_id,source_key) DO UPDATE SET label=excluded.label,intended='[]'
    RETURNING source_key`).bind(Date.now(),staff.hash,Date.now(),staff.staffId,staff.workshopId,
      review.visitId,review.sourceKey).first();
  if(await hold())return {status:'review'};
  try{return {status:'assigned',doc:await registerVerified(db,bucket,staff,review)};}
  catch(e){if(await hold())return {status:'review'};throw e;}
}
