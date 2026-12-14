import {digest} from './session.mjs';

// Private preview, deliberately small sets only. The trusted head, lock and
// current archive must live independently of the database being restored.
const fields=['stop_id','workshop_id','account_id','file_hash','source_key',
  'reason','note','staff_id','closed_at','fiscal_key'];
const columns=fields.join(',');
const fail=()=>{throw new Error('Nelze ověřit úplnost uzavřených předání.');};
const encode=row=>JSON.stringify(fields.map(k=>row[k]));
export async function seal(rows) {
  return digest(JSON.stringify(['closed-v1',rows.map(encode).sort()]));
}

async function snapshot(db) {
  const {results}=await db.prepare('SELECT '+columns+' FROM js_file_stop ORDER BY stop_id').all();
  return results;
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
export async function recordStop(db,journal,stmt) {
  const state=await checkStops(db,journal);
  const ticket=await journal.reserve(state.version);
  if(!ticket) fail();
  const result=await stmt.first();
  const rows=await snapshot(db);
  const added=rows.find(row=>row.stop_id===result?.stop_id);
  if((result&&!added)||await seal(rows.filter(r=>r!==added))!==state.hash) fail();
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
  const missing=new Map(rows.map(row=>[row.stop_id,row]));
  if(missing.size!==rows.length) fail();
  for(const row of existing) {
    const saved=missing.get(row.stop_id);
    if(!saved||encode(saved)!==encode(row)) fail();
    missing.delete(row.stop_id);
  }
  const insert='INSERT INTO js_file_stop('+columns+') VALUES ('+fields.map(()=>'?').join(',')+')';
  await db.batch([
    ...Array.from(missing.values(),row=>db.prepare(insert).bind(...fields.map(k=>row[k]))),
    db.prepare('DELETE FROM js_session'),
    db.prepare(`UPDATE js_activation SET card_hash=NULL,card_until=NULL,renew_hash=NULL,renew_until=NULL,
      challenge_hash=NULL,challenge_kind=NULL,otp_hash=NULL,otp_until=NULL`)
  ]);
  if(await seal(await snapshot(db))!==head.hash) fail();
  const current=await journal.head();
  if(current.mode!=='maintenance'||current.version!==head.version||current.hash!==head.hash) fail();
  if(!await journal.confirmReconciliation(head.version,head.hash)) fail();
  return {restored:missing.size,total:rows.length,version:head.version};
}
