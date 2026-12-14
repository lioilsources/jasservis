import {recordStop} from './recovery.mjs';
import {digest} from './session.mjs';
import {Conflict,calendarDate} from './handover.mjs';

export const closeReasons=new Map([['recipient','Nesprávný příjemce'],['vehicle','Nesprávný vůz'],
  ['document','Nesprávný soubor'],['incomplete','Neúplné podklady']]);
export const restoreReasons=new Map([['order','Ověřeno podle původní zakázky'],
  ['mandate','Ověřeno oprávnění zástupce']]);

export const workQueries=[
  'SELECT * FROM js_intake_queue WHERE workshop_id=? ORDER BY visit_id',
  'SELECT * FROM js_office_file WHERE workshop_id=? ORDER BY visit_id,source_key,account_id,grant_id',
  'SELECT person_id FROM js_supervisor WHERE workshop_id=? AND person_id=?',
  'SELECT stop_id,closed_at,account_id,reason,staff_id FROM js_file_stop WHERE workshop_id=? ORDER BY closed_at DESC,stop_id LIMIT 10',
  'SELECT * FROM js_intake_history WHERE workshop_id=? AND reviewer IS NULL ORDER BY visit_id'
];

export function workStatements(db,actor) {
  return workQueries.map((query,i)=>db.prepare(query).bind(actor.workshopId,...(i===2?[actor.staffId]:[])));
}

const signature=(actor,row,op,until)=>digest(JSON.stringify(['office',actor.hash,actor.workshopId,row,op,until]));

export async function officeActions(db,actor) {
  const [intake,files,lead,history,arrivals]=await db.batch(workStatements(db,actor));
  const until=Date.now()+300000;
  const actions=[];
  const add=async(row,op)=>actions.push({row,op,until,proof:await signature(actor,row,op,until)});
  for(const row of intake.results) await add(row,'arrival');
  for(const row of arrivals.results) {
    if(!row.stop_id) await add(row,'dispute');
    else if(lead.results.length&&actor.staffId!==row.staff_id) await add(row,'confirm-intake');
    else await add(row,'waiting');
  }
  for(const row of files.results) {
    if(row.freeze_id && row.case_id) {
      if(!row.request_id) await add(row,'propose');
      else if(lead.results.length && row.proposed_by!==actor.staffId) await add(row,'approve');
    }
    await add(row,'close');
  }
  return {actions,history:history.results};
}

export const caseOps=['arrival','propose','approve','close','dispute','confirm-intake'];
// One signed, short-lived action for the exact displayed data. All columns in
// the SQL predicate come from a server-owned view, never from form fields.
export async function resolveAction(db,actor,op,form,journal) {
  if(actor.role!=='staff'||!caseOps.includes(op)) throw new Conflict();
  const field=k=>form.getAll(k).length===1?form.get(k):null;
  const until=Number(field('until')),proof=field('proof');
  if(!Number.isSafeInteger(until)||until<=Date.now()||field('confirm')!=='yes') throw new Conflict();
  const intake=op==='arrival',correction=op==='dispute'||op==='confirm-intake';
  const columns=['op','until','proof','confirm',...(intake?['decision','acquired']:
    ['workOrder',...(op==='approve'||correction?[]:['reason']),...(op==='close'?['note']:[])])];
  if([...form.keys()].some(k=>!columns.includes(k)) || columns.some(k=>field(k)==null)) throw new Conflict();
  const rows=(await db.prepare(workQueries[correction?4:intake?0:1]).bind(actor.workshopId).all()).results;
  let row;
  for(const item of rows) if(await signature(actor,item,op,until)===proof){row=item;break;}
  if(!row||(!intake && (!row.visit_label.trim()||field('workOrder').trim()!==row.visit_label.trim()))) throw new Conflict();
  const now=Date.now();
  if (now>=until) throw new Conflict();
  const source=correction?'js_intake_history':intake?'js_intake_queue':'js_office_file';
  const match=Object.keys(row).map(name=>'c.'+name+' IS ?').join(' AND ');
  const predicate=`FROM ${source} c JOIN js_person p ON p.workshop_id=c.workshop_id
    JOIN js_session s ON s.person_id=p.person_id
    WHERE ${match} AND p.person_id=? AND p.role='staff' AND p.disabled_at IS NULL
      AND s.token_hash=? AND s.expires_at>?`;
  const args=[...Object.values(row),actor.staffId,actor.hash,now];
  let stmt,intent=null;
  if(op==='dispute') {
    if(row.stop_id) throw new Conflict();
    stmt=db.prepare(`INSERT INTO js_safety_hold(stop_id,rule,target,workshop_id,staff_id,closed_at)
      SELECT ?,'intake',c.visit_id,c.workshop_id,p.person_id,? ${predicate}
      ON CONFLICT DO NOTHING RETURNING stop_id`).bind(crypto.randomUUID(),now,...args);
  } else if(op==='confirm-intake'){
    if(!row.stop_id||actor.staffId===row.staff_id) throw new Conflict();
    stmt=db.prepare(`INSERT INTO js_intake_confirmation(stop_id,reviewer,reviewed_at)
      SELECT c.stop_id,p.person_id,? ${predicate} AND c.staff_id<>p.person_id
      AND EXISTS(SELECT 1 FROM js_supervisor sp WHERE sp.workshop_id=p.workshop_id AND sp.person_id=p.person_id)
      ON CONFLICT DO NOTHING RETURNING stop_id`).bind(now,...args);
  } else if (intake) {
    const decision=field('decision'),date=field('acquired')||null;
    if(!['known','recent','uncertain'].includes(decision)||
      (date && (decision!=='recent'||!/^\d{4}-\d{2}-\d{2}$/.test(date)||
      !Number.isFinite(Date.parse(date))||new Date(date).toISOString().slice(0,10)!==date||
      date>calendarDate(now)||(row.completed_on&&date>row.completed_on)))) throw new Conflict();
    stmt=db.prepare(`UPDATE js_arrival SET decision=?,acquired_on=?,recorded_by=?,recorded_at=?
      WHERE decision IS NULL AND visit_id IN (SELECT c.visit_id ${predicate}) RETURNING visit_id`)
      .bind(decision,date,actor.staffId,now,...args);
  } else if (op==='close') {
    const note=field('note').trim();
    if(!closeReasons.has(field('reason'))||note.length<3||note.length>240) throw new Conflict();
    intent={order:row.visit_label,stop_id:crypto.randomUUID(),workshop_id:row.workshop_id,account_id:row.account_id,
      file_hash:row.file_hash,source_key:row.source_key,fiscal_key:row.fiscal_key,reason:field('reason'),
      note,staff_id:actor.staffId,closed_at:now};
    stmt=db.prepare(`INSERT INTO js_file_stop(stop_id,workshop_id,account_id,file_hash,source_key,fiscal_key,reason,note,staff_id,closed_at)
      SELECT ?,c.workshop_id,c.account_id,c.file_hash,c.source_key,c.fiscal_key,?,?,p.person_id,? ${predicate}
      ON CONFLICT DO NOTHING RETURNING stop_id`).bind(intent.stop_id,field('reason'),note,now,...args);
  } else if (op==='propose') {
    if(!row.freeze_id||!row.case_id||row.request_id||!restoreReasons.has(field('reason'))) throw new Conflict();
    stmt=db.prepare(`INSERT INTO js_restore_request(request_id,freeze_id,case_id,proposed_by,proposed_at,reason)
      SELECT ?,c.freeze_id,c.case_id,p.person_id,?,? ${predicate}
      ON CONFLICT DO NOTHING RETURNING request_id`).bind(crypto.randomUUID(),now,field('reason'),...args);
  } else {
    if(!row.request_id||row.proposed_by===actor.staffId) throw new Conflict();
    stmt=db.prepare(`UPDATE js_restore_request SET confirmed_by=?,confirmed_at=?
      WHERE confirmed_by IS NULL AND request_id IN (SELECT c.request_id ${predicate}
        AND c.proposed_by<>p.person_id AND EXISTS(SELECT 1 FROM js_supervisor h
          WHERE h.person_id=p.person_id AND h.workshop_id=c.workshop_id)
        AND EXISTS(SELECT 1 FROM js_person a WHERE a.person_id=c.proposed_by AND a.role='staff'
          AND a.workshop_id=c.workshop_id AND a.disabled_at IS NULL))
      RETURNING request_id`).bind(actor.staffId,now,...args);
  }
  const result=op==='close'||op==='dispute'?await recordStop(db,journal,stmt,intent):await stmt.first();
  if(!result) throw new Conflict();
}
