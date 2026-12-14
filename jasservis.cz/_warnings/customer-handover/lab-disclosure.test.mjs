import {readFileSync} from 'node:fs';
import {setup} from './casework.test-kit.mjs';
import {recordProof,preview,issue,redeem} from './lab-disclosure.mjs';
import {blockLostDevice} from './session.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
async function sample(t,proof=true){
  const f=await setup(t);
  t.after(()=>f.sql.close());
  f.sql.exec(readFileSync(new URL('./lab-disclosure.sql',import.meta.url),'utf8'));
  f.sql.exec(`INSERT INTO js_company VALUES('w','test-party');
    INSERT INTO js_mandate VALUES('finance','w','test-party','b',NULL);
    UPDATE js_vehicle_role SET role='driver',billing=0 WHERE role_id='a1';
    UPDATE js_vehicle_role SET service=0 WHERE role_id='b1';
    INSERT INTO demo_device VALUES('a',1,0),('b',1,0);`);
  const dsp=await f.take(await f.add({kind:'service',sourceKey:'service',label:'DSP-PRIVATE'}));
  const inv=await f.take(await f.add({recipientIds:['b'],amountHeller:540000}),'b');
  if(proof) {
    await recordProof(f.DB,f.reviewer,dsp,'work_order','DEMO-ZL-100');
    await recordProof(f.DB,f.reviewer,inv,'contract','DEMO-SML-2026');
  }
  return {...f,dsp,inv,driver:await f.actor('a'),finance:await f.actor('b')};
}
test('řidič pouze DSP, účetní pouze fakturu, údaje náhledu podle výslovného seznamu',async t=>{
  const {DB,sql,dsp,inv,driver,finance}=await sample(t);
  assert.equal(await preview(DB,driver,inv),null);
  assert.equal(await preview(DB,finance,dsp),null);
  assert.equal(await issue(DB,driver,inv),null);
  assert.equal(await issue(DB,finance,dsp),null);
  assert.deepEqual(await preview(DB,driver,dsp),{kind:'service',km:42350,date:'2026-10-12',canRequest:true});
  assert.deepEqual(await preview(DB,finance,inv),{kind:'invoice',km:42350,date:'2026-10-12',amountHeller:540000,canRequest:true});
  const proof=sql.prepare('SELECT * FROM demo_proof WHERE grant_id=?').get(inv);
  assert.deepEqual({...proof},{grant_id:inv,method:'contract',evidence_ref:'DEMO-SML-2026',checked_at:Date.now(),checked_by:'desk',revoked_at:null});
});
test('samotný ARES, firemní e-mail ani zakázka řidiče nedoloží převzetí faktury',async t=>{
  const {DB,reviewer,inv,finance,actor}=await sample(t,false);
  for(const method of ['ares','email','work_order'])
    await assert.rejects(recordProof(DB,reviewer,inv,method,'DEMO-TEST'));
  await assert.rejects(recordProof(DB,await actor('other'),inv,'contract','DEMO-TEST'));
  assert.equal(await preview(DB,finance,inv),null);
});
test('nové zařízení má omezený náhled, hranice 24 hodin platí pro registraci',async t=>{
  const {DB,sql,finance,inv}=await sample(t);
  sql.prepare("UPDATE demo_device SET registered_at=? WHERE account_id='b'").run(Date.now()-86400000+1);
  assert.equal((await preview(DB,finance,inv)).canRequest,false);
  assert.equal(await issue(DB,finance,inv),null);
  assert.equal(await redeem(DB,finance,inv,null),403);
  t.mock.timers.tick(1);
  assert.ok(await issue(DB,finance,inv));
});
test('povolení nelze přenést na jiné přihlášení či doklad, 10 souběžných pokusů má jediný úspěch',async t=>{
  const {DB,finance,inv,dsp,driver}=await sample(t);
  const ticket=await issue(DB,finance,inv);
  assert.equal(await redeem(DB,driver,inv,ticket),403);
  assert.equal(await redeem(DB,finance,dsp,ticket),403);
  const replies=await Promise.all(Array.from({length:10},()=>redeem(DB,finance,inv,ticket)));
  assert.equal(replies.filter(x=>x===200).length,1);
  assert.equal(replies.filter(x=>x===403).length,9);
});
for(const [reason,change] of [
  ['konec 30 sekund',(_,t)=>t.mock.timers.tick(30000)],
  ['odebrání pověření',f=>f.sql.exec('UPDATE js_mandate SET ended_at=1')],
  ['odvolání podkladu',f=>f.sql.exec('UPDATE demo_proof SET revoked_at=1')],
  ['rizikové zařízení',f=>f.sql.exec('UPDATE demo_device SET hold=1')],
  ['ztráta telefonu',f=>blockLostDevice(f.DB,'b',f.env.STOP_JOURNAL)],
  ['nové přihlášení',f=>f.login('b')],
  ['sporný převod',f=>f.sql.exec("INSERT INTO js_transfer_day VALUES('w','car','2026-10-12')")]
])test('zastavení před použitím jednorázového povolení · '+reason,async t=>{
  const f=await sample(t),key=await issue(f.DB,f.finance,f.inv);
  assert.ok(key);
  await change(f,t);
  assert.equal(await redeem(f.DB,f.finance,f.inv,key),403);
  if(reason==='sporný převod')assert.equal(await preview(f.DB,f.finance,f.inv),null);
});
test('ani po skončení dočasné blokace nelze použít starší povolení',async t=>{
  const f=await sample(t),key=await issue(f.DB,f.finance,f.inv);
  assert.ok(key);
  f.sql.exec("UPDATE demo_device SET hold=1 WHERE account_id='b'; UPDATE demo_device SET hold=0 WHERE account_id='b'");
  assert.equal(await redeem(f.DB,f.finance,f.inv,key),403);
  const next=await issue(f.DB,f.finance,f.inv);
  assert.equal(await redeem(f.DB,f.finance,f.inv,next),200);
});
