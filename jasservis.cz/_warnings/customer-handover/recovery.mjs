import {checkRepair,missingRestrictions} from './protection.mjs';
import {digest} from './session.mjs';

// Private preview, deliberately small sets only. The trusted head, lock and
// current archive must live independently of the database being restored.
const fields=['stop_id','workshop_id','account_id','file_hash','source_key',
  'reason','note','staff_id','closed_at','fiscal_key'];
const columns=fields.join(',');
const limits=['stop_id','rule','target','workshop_id','staff_id','closed_at'];
const fail=()=>{throw new Error('Nelze ověřit úplnost uzavřených předání.');};
const encode=row=>JSON.stringify(row.rule?['hold',...limits.map(k=>row[k])]:['file',...fields.map(k=>row[k])]);
export async function seal(rows) {
  return digest(JSON.stringify(['restrictions-v2',rows.map(encode).sort()]));
}

async function snapshot(db) {
  const {results}=await db.prepare('SELECT '+columns+' FROM js_file_stop ORDER BY stop_id').all();
  const safety=await db.prepare(`SELECT ${limits.join(',')} FROM js_safety_hold h
    WHERE h.rule='intake' OR EXISTS(SELECT 1 FROM js_person p
      WHERE p.person_id=h.target AND p.role='customer' AND p.disabled_at IS NOT NULL)`).all();
  return [...results,...safety.results];
}

export async function checkStops(db,journal) {
  const state=await journal.head();
  if(state.mode!=='open'||state.hash!==await seal(await snapshot(db))) fail();
  const after=await journal.head();
  if(after.mode!=='open'||after.version!==state.version||after.hash!==state.hash) fail();
  return state;
}

// Reserve before writing. If the result is uncertain, leave the reservation
// locked for reconciliation. Never publish an older snapshot as a new head.
export async function recordStop(db,journal,stmt,intent=null) {
  const state=await checkStops(db,journal);
  const ticket=await journal.reserve(state.version,intent);
  if(!ticket) fail();
  const result=await stmt.first();
  const rows=await snapshot(db);
  const added=rows.find(row=>row.stop_id===result?.stop_id);
  if((result&&!added)||(added&&intent&&encode(added)!==encode(intent))||await seal(rows.filter(r=>r!==added))!==state.hash) fail();
  if(!await journal.finish(ticket,added??null,await seal(rows))) fail();
  return result;
}

// Offline maintenance only. Stop all writers and dispatchers first. Repair
// only a strict subset or an exact match. An operator must separately verify
// the remaining security state before releasing the maintenance lock.
export async function reconcileStops(db,journal) {
  const head=await journal.head();
  if(head.mode!=='maintenance') fail();
  const rows=await journal.exportClosed(head.version);
  if(await seal(rows)!==head.hash) fail();
  const existing=await snapshot(db);
  const missing=missingRestrictions(rows,existing,encode);
  const insert='INSERT INTO js_file_stop('+columns+') VALUES ('+fields.map(()=>'?').join(',')+')';
  await db.batch([
    ...missing.map(row=>row.rule
      ?db.prepare('INSERT INTO js_safety_hold('+limits.join(',')+') VALUES (?,?,?,?,?,?)')
        .bind(...limits.map(k=>row[k]))
      :db.prepare(insert).bind(...fields.map(k=>row[k]))),
    db.prepare('DELETE FROM js_session'),
    db.prepare(`UPDATE js_activation SET card_hash=NULL,card_until=NULL,renew_hash=NULL,renew_until=NULL,
      challenge_hash=NULL,challenge_kind=NULL,otp_hash=NULL,otp_until=NULL`)
  ]);
  if(await seal(await snapshot(db))!==head.hash) fail();
  const current=await journal.head();
  if(current.mode!=='maintenance'||current.version!==head.version||current.hash!==head.hash) fail();
  if(!await journal.confirmReconciliation(head.version,head.hash)) fail();
  return {restored:missing.length,total:rows.length,version:head.version};
}

// Offline only. The reserved intent is the independent evidence. Do not copy
// arbitrary extra database rows into the trusted archive. No HTTP endpoint.
export async function repairInterruptedStop(db,journal,actor,evidence,verifyOperator) {
  const head=await journal.head();
  if(head.mode!=='pending') fail();
  const intent=await journal.interrupted(head.version);
  const audit=checkRepair(intent,actor,evidence);
  if(typeof verifyOperator!=='function'||await verifyOperator(actor.staffId,actor.workshopId,audit.target,audit.incident)!==true) fail();
  const now=Date.now();
  const valid=await db.prepare(`SELECT 1 FROM js_person p JOIN js_session s ON s.person_id=p.person_id
    JOIN js_supervisor sp ON sp.person_id=p.person_id AND sp.workshop_id=p.workshop_id
    WHERE p.person_id=? AND p.workshop_id=? AND p.role='staff' AND p.disabled_at IS NULL
      AND s.token_hash=? AND s.expires_at>?`).bind(actor.staffId,actor.workshopId,actor.hash,now).first();
  if(!valid) fail();
  const all=await snapshot(db);
  const prior=all.filter(row=>row.stop_id!==intent.stop_id);
  if(await seal(prior)!==head.hash||all.some(row=>row.stop_id===intent.stop_id&&encode(row)!==encode(intent))) fail();
  if(!await journal.repair(head.version,{...audit,at:now})) fail();
  return reconcileStops(db,journal);
}
