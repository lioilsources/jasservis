import test from 'node:test';
import assert from 'node:assert/strict';
import {setup} from './casework.test-kit.mjs';
import {blockLostDevice} from './session.mjs';
import {prepareTransfer} from './intake.mjs';
import {repairInterruptedStop} from './recovery.mjs';

const dispute=async f=>({...await f.form(f.staff,'dispute'),workOrder:'TEST-01'});

for (const download of [false,true]) test('blokace telefonu během čtení PDF · '+(download?'stažení':'otevření'),async t=>{
  const f=await setup(t);
  const doc=await f.add({recipientIds:['a','b']});
  const a=await f.take(doc),b=await f.take(doc,'b');
  const get=f.env.DOCUMENTS.get;
  let cancelled=0;
  f.env.DOCUMENTS.get=async key=>{
    const pdf=get(key);
    assert.ok(pdf);
    assert.equal(await blockLostDevice(f.DB,'a',f.env.STOP_JOURNAL),true);
    return {body:new ReadableStream({cancel(){cancelled++;}})};
  };
  const response=await f.call(f.a,null,'?doc='+a+(download?'&download=1':''));
  assert.equal(response.status,404);
  assert.equal((await response.arrayBuffer()).byteLength,0);
  assert.equal(cancelled,1);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM js_event WHERE target_id=? AND action LIKE 'pdf_%'").get(a).n,0);
  f.env.DOCUMENTS.get=get;
  assert.equal(await f.pdf(a),401);
  assert.equal(await f.pdf(b,'b'),200);
});

test('po opravě příjmu se kontroluje každý doklad zvlášť a nové předání vyžaduje souhlas',async t=>{
  const f=await setup(t);
  const a=await f.take(await f.add());
  const service=await f.add({kind:'service',sourceKey:'service',label:'DSP'});
  const b=f.sql.prepare("SELECT grant_id FROM js_grant WHERE document_id=?").get(service).grant_id;
  const offer={op:'offer',grant:b,visit:'v',recipient:'a',confirm:'yes'};
  assert.equal((await f.call(f.staff,await dispute(f))).status,303);
  await assert.rejects(prepareTransfer(f.DB,f.reviewer,f.order));
  const consent={...await f.form(f.lead,'confirm-intake'),workOrder:'TEST-01'};
  assert.equal((await f.call(f.lead,consent)).status,303);
  assert.equal((await f.call(f.lead,consent)).status,409);
  assert.equal(await f.pdf(a),404);
  async function restore(order) {
    await prepareTransfer(f.DB,f.reviewer,order);
    const propose=await f.form(f.staff,'propose');
    assert.ok(propose);
    assert.equal((await f.call(f.staff,propose)).status,303);
    assert.equal(await f.form(f.staff,'approve'),null);
    const approve=await f.form(f.lead,'approve');
    assert.ok(approve);
    assert.equal((await f.call(f.lead,approve)).status,303);
  }
  await restore(f.order);
  assert.equal(await f.pdf(a),200);
  assert.equal((await f.call(f.staff,offer)).status,409);
  assert.equal(await f.pdf(b),404);
  await restore({...f.order,sourceKey:'service',kind:'service'});
  assert.equal((await f.call(f.staff,offer)).status,303);
  assert.equal(await f.pdf(b),404);
  assert.equal((await f.call(f.a,{op:'accept',visit:'v',grant:b})).status,303);
  assert.equal(await f.pdf(b),200);
  assert.equal(await f.pdf(b,'b'),404);
});

test('přerušení hned po rezervaci před prvním zápisem vyžaduje ověřené dorovnání',async t=>{
  const f=await setup(t),grant=await f.take(await f.add()),lead=await f.actor('lead');
  const j=f.env.STOP_JOURNAL,reserve=j.reserve;
  j.reserve=(...args)=>{assert.ok(reserve(...args));throw Error('offline');};
  assert.equal((await f.call(f.staff,await f.form(f.staff,'close'))).status,503);
  assert.equal(j.head().mode,'pending');
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_file_stop').get().n,0);
  assert.equal(await f.pdf(grant),503);
  const proof={...j.interrupted(j.head().version),incident:'TEST-123',checked:true};
  await assert.rejects(repairInterruptedStop(f.DB,j,lead,{...proof,workshop_id:'w2'},()=>true));
  assert.equal(j.head().mode,'pending');
  const result=await repairInterruptedStop(f.DB,j,lead,proof,()=>true);
  assert.equal(result.restored,1);
  assert.equal(await f.pdf(grant),503);
  j.releaseAfterReview(result.version);
  assert.equal(await f.pdf(grant),401);
  f.a=await f.login('a');
  assert.equal(await f.pdf(grant),404);
});

test('po úspěšném zápisu do obou evidencí a ztrátě odpovědi se zákaz nezdvojí',async t=>{
  const f=await setup(t),grant=await f.take(await f.add());
  const j=f.env.STOP_JOURNAL,finish=j.finish,form=await f.form(f.staff,'close');
  j.finish=async(...args)=>{assert.ok(await finish(...args));throw Error('lost reply');};
  assert.equal((await f.call(f.staff,form)).status,503);
  assert.equal(j.head().mode,'open');
  assert.equal(await f.pdf(grant),404);
  assert.equal((await f.call(f.staff,form)).status,409);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_file_stop').get().n,1);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM js_event WHERE action='file_closed'").get().n,1);
});
