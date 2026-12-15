import test from 'node:test';
import assert from 'node:assert/strict';
import {portal,sample} from './lab-portal.test-kit.mjs';
import {witness,requestEnd,confirmEnds,importCredit} from './lab-revocation.mjs';
import {issue,preview,mandateSeal} from './lab-disclosure.mjs';
import {fixture} from './fixture.test-kit.mjs';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const count=(f,table)=>f.sql.prepare('SELECT count(*) n FROM '+table).get().n;
async function setup(t){
  const f=await sample(t),remote=await witness(t);
  const lead=await f.actor('lead');
  f.sql.exec("UPDATE js_source_review SET original_source='invoice' WHERE source_key='credit'");
  const revoke=()=>requestEnd(f.DB,lead,'finance',remote);
  const credit=()=>importCredit(f.DB,f.env.DOCUMENTS,f.reviewer,{
    visitId:'v',kind:'credit',label:'DEMO-D2',sourceKey:'credit',recipientIds:['b'],
    bytes:new TextEncoder().encode('%PDF-fixture')});
  return {f,remote,lead,revoke,credit};
}
function held(f){
  assert.deepEqual({...f.sql.prepare("SELECT label,intended FROM js_import_hold WHERE source_key='credit'").get()},
    {label:'Čeká na kontrolu pověření',intended:'[]'});
  assert.equal(f.sql.prepare("SELECT count(*) n FROM js_grant JOIN js_document USING(document_id) WHERE kind='credit'").get().n,0);
}
test('výpadek služby pro potvrzení · odvolání a dobropis ve stejném okamžiku',async t=>{
  const {f,remote,revoke,credit}=await setup(t);
  remote.down=true;
  assert.ok(await issue(f.DB,f.finance,f.inv));
  const [a,b]=await Promise.all([revoke(),credit()]);
  assert.deepEqual(a,{local:true,reserved:true,confirmed:false});
  assert.equal(b.status,'review');held(f);
  assert.equal(await preview(f.DB,f.finance,f.inv),null);
  assert.equal(count(f,'demo_ticket'),0);
  assert.equal(count(f,'demo_pending_end'),1);
  await assert.rejects(confirmEnds(f.DB,remote,remote.key));
  remote.down=false;
  await confirmEnds(f.DB,remote,remote.key);
  assert.equal(count(f,'demo_pending_end'),0);
  held(f);
});
test('odvolání ve chvíli ukládání dobropisu do úložiště · bez přidělení',async t=>{
  const {f,revoke,credit}=await setup(t);
  const put=f.env.DOCUMENTS.put;
  f.env.DOCUMENTS.put=async(...args)=>{await revoke();return put(...args);};
  assert.equal((await credit()).status,'review');
  held(f);
  assert.equal(count(f,'js_import_pending'),1);
});
test('dobropis těsně před odvoláním · i nepřevzaté přidělení skončí',async t=>{
  const {f,revoke,credit,remote}=await setup(t);
  assert.equal((await credit()).status,'assigned');
  await revoke();
  assert.equal(count(f,'demo_end_grant'),2);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM js_grant WHERE account_id='b' AND revoked_at IS NULL").get().n,0);
  await confirmEnds(f.DB,remote,remote.key);
});
test('chyba při ukládání lokální fronty · vrátí se celá změna, vnější záměr blokuje',async t=>{
  const {f,revoke,remote}=await setup(t);
  assert.ok(await issue(f.DB,f.finance,f.inv));
  f.sql.exec("CREATE TRIGGER fault AFTER DELETE ON demo_ticket BEGIN SELECT RAISE(ABORT,'demo failure');END");
  await assert.rejects(revoke(),/demo failure/);
  assert.equal(count(f,'demo_mandate_end'),0);
  assert.equal(count(f,'demo_ticket'),1);
  assert.ok(await preview(f.DB,f.finance,f.inv));
  await assert.rejects(remote.current());
});
test('odlišný podpisový klíč nepotvrdí frontu a opakování po ztrátě odpovědi nic neduplikuje',async t=>{
  const {f,revoke,remote}=await setup(t);
  await revoke();remote.lostReply=true;
  await assert.rejects(confirmEnds(f.DB,remote,remote.key));
  remote.lostReply=false;
  await assert.rejects(confirmEnds(f.DB,remote,(await witness(t)).key));
  assert.equal(count(f,'demo_pending_end'),1);
  for(let i=0;i<2;i++)assert.equal(await confirmEnds(f.DB,remote,remote.key),await mandateSeal(f.DB));
  assert.equal(count(f,'demo_ack'),1);
});
test('obnova staré kopie před odesláním fronty · oddělený záměr brání návratu staré účetní',async t=>{
  const {f,env,call,guard,unlock,review,login}=await portal(t);
  const remote=env.MANDATES=await witness(t);
  const lead=await f.actor('lead');
  const dir=mkdtempSync(join(tmpdir(),'js-mandate-')),path=join(dir,'copy.db');
  f.sql.prepare('VACUUM INTO ?').run(path);
  const copy=await fixture({path,journal:f.env.STOP_JOURNAL});
  t.after(()=>{copy.sql.close();rmSync(dir,{recursive:true,force:true});});
  remote.down=true;
  await requestEnd(f.DB,lead,'finance',remote);
  env.DB=copy.DB;
  assert.equal(count(copy,'demo_pending_end'),0);
  remote.down=false;
  await assert.rejects(remote.current());
  assert.equal((await call('preview')).status,503);
  await assert.rejects(unlock(guard.close(100,200)));
  await assert.rejects(confirmEnds(copy.DB,remote,remote.key));
  env.DB=f.DB;
  review.mandates=await confirmEnds(f.DB,remote,remote.key);
  assert.equal((await call('preview')).status,503);
  await unlock(guard.close(100,200));
  f.b=await login('b');
  assert.equal((await call('preview')).status,404);
  assert.equal(f.reads.length,0);
});
test('nepověřená obsluha nevytvoří vnější záměr ani ukončení',async t=>{
  const {f,remote}=await setup(t);
  assert.equal(await requestEnd(f.DB,f.reviewer,'finance',remote),false);
  assert.equal(await remote.current(),await mandateSeal(f.DB));
  assert.throws(()=>f.sql.exec("UPDATE js_mandate SET ended_at=10"),/fixed/);
});
