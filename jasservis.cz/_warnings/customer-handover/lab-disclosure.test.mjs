import {readFileSync} from 'node:fs';
import {setup} from './casework.test-kit.mjs';
import {recordProof,preview,issue,redeem} from './lab-disclosure.mjs';
import {authenticate,blockLostDevice} from './session.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
async function sample(t,proof=true,bytes){
  const f=await setup(t);
  t.after(()=>f.sql.close());
  f.sql.exec(readFileSync(new URL('./lab-disclosure.sql',import.meta.url),'utf8'));
  f.sql.exec(`INSERT INTO js_company VALUES('w','test-party');
    INSERT INTO js_mandate VALUES('finance','w','test-party','b',NULL);
    UPDATE js_vehicle_role SET role='driver',billing=0 WHERE role_id='a1';
    UPDATE js_vehicle_role SET service=0 WHERE role_id='b1';
    INSERT INTO demo_scope VALUES
      ('a1','v','test-party','driver','DEMO-ZL-100',1,2000000000000),
      ('b1','v','test-party','finance','DEMO-SML-2026',1,2000000000000);
    INSERT INTO demo_device VALUES('a',1,0),('b',1,0);`);
  const dsp=await f.take(await f.add({kind:'service',sourceKey:'service',label:'DSP-PRIVATE'}));
  if(bytes) f.sql.prepare("UPDATE js_source_review SET file_hash=? WHERE source_key='invoice'").run(sha(bytes));
  const inv=await f.take(await f.add({recipientIds:['b'],amountHeller:540000,...(bytes?{bytes}:{})}),'b');
  if(proof) {
    await recordProof(f.DB,f.reviewer,dsp,'work_order','DEMO-ZL-100');
    await recordProof(f.DB,f.reviewer,inv,'contract','DEMO-SML-2026');
  }
  const active=who=>authenticate(f.DB,new Request(f.env.APP_ORIGIN,{headers:{Cookie:f[who]}}));
  return {...f,dsp,inv,driver:await active('a'),finance:await active('b')};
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

import {readPart} from './lab-disclosure.mjs';
import {example} from './lab-example.mjs';
import {createHash} from 'node:crypto';
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const block=65536;
const rangeOf=i=>'bytes='+i*block+'-'+((i+1)*block-1);
async function download(t,size=32*block){
  const pdf=example(32*block).subarray(0,size);
  const f=await sample(t,true,pdf),hash=sha(pdf),reads=[];
  for(let i=0;i<size;i+=block)f.sql.prepare('INSERT INTO demo_part VALUES (?,?,?,?)')
    .run(hash,i,size,sha(pdf.subarray(i,i+block)));
  const bucket={async get(key,{range}){
    assert.equal(key,f.sql.prepare("SELECT object_key FROM js_document WHERE kind='invoice'").get().object_key);
    const {offset,length}=range;
    const piece=pdf.slice(offset,offset+length);
    reads.push({offset,length:piece.length});
    await this.hook?.();
    return {size,range,arrayBuffer:async()=>Uint8Array.from(piece).buffer};
  }};
  const request=(token,range=rangeOf(0),who=f.finance)=>readPart(f.DB,bucket,who,f.inv,token,range);
  return {...f,bucket,request,reads,pdf,ticket:await issue(f.DB,f.finance,f.inv)};
}
async function rejected(reply,status=403){
  assert.equal(reply.status,status);
  assert.equal((await reply.arrayBuffer()).byteLength,0);
  assert.equal(reply.headers.get('X-Next-Ticket'),null);
  assert.match(reply.headers.get('Cache-Control'),/no-store/);
}
test('neplatný, cizí nebo prošlý lístek · žádné čtení ani tělo',async t=>{
  const f=await download(t);
  await rejected(await f.request('f'.repeat(64)));
  await rejected(await f.request(f.ticket,rangeOf(0),f.driver));
  t.mock.timers.tick(30000);
  await rejected(await f.request(f.ticket));
  assert.deepEqual(f.reads,[]);
});
test('více rozsahů, chybějící, neúplný, přeskakující nebo příliš velký rozsah · bez čtení',async t=>{
  const f=await download(t);
  for(const range of [null,'','bytes=-1','bytes=0-','bytes=0-65536','bytes=0-1,4-5','bytes=1-2'])
    await rejected(await f.request(f.ticket,range),416);
  for(const range of [rangeOf(1),'bytes=0-100'])await rejected(await f.request(f.ticket,range));
  assert.deepEqual(f.reads,[]);
});
test('souběžné použití jediného lístku · právě jeden blok',async t=>{
  const f=await download(t);
  const replies=await Promise.all(Array.from({length:10},()=>f.request(f.ticket)));
  assert.equal(replies.filter(x=>x.status===206).length,1);
  assert.equal(replies.filter(x=>x.status===403).length,9);
  await rejected(await f.request(f.ticket));
  assert.equal(f.reads.length,1);
});
test('blokace po třetím bloku · 196608 bajtů a čtvrtý dotaz bez čtení',async t=>{
  const f=await download(t),parts=[];
  let key=f.ticket;
  for(let i=0;i<3;i++){
    const r=await f.request(key,rangeOf(i));
    assert.equal(r.status,206);
    assert.equal(r.headers.get('Content-Range'),rangeOf(i).replace('=',' ')+'/2097152');
    parts.push(Buffer.from(await r.arrayBuffer()));
    key=r.headers.get('X-Next-Ticket');
    assert.match(key,/^[0-9a-f]{64}$/);
  }
  await blockLostDevice(f.DB,'b',f.env.STOP_JOURNAL);
  await rejected(await f.request(key,rangeOf(3)));
  const partial=Buffer.concat(parts);
  assert.equal(partial.length,196608);
  assert.deepEqual(partial.toString().match(/BLOK_\d\d/g),['BLOK_01','BLOK_02','BLOK_03']);
  assert.deepEqual(f.reads,[0,1,2].map(n=>({offset:n*block,length:block})));
});
test('pověření zanikne během čtení · jeden blok přečten, žádný vydán',async t=>{
  const f=await download(t);
  f.bucket.hook=()=>f.sql.exec('UPDATE js_mandate SET ended_at=1');
  await rejected(await f.request(f.ticket));
  assert.equal(f.reads.length,1);
});
test('jiné bajty téhož rozsahu · bez vydání a bez obnovení lístku',async t=>{
  const f=await download(t);
  f.pdf[77]^=1;
  await rejected(await f.request(f.ticket),503);
  await rejected(await f.request(f.ticket));
  assert.equal(f.reads.length,1);
});
test('poslední kratší část nedá další lístek',async t=>{
  const f=await download(t,block+17);
  const first=await f.request(f.ticket);
  const last=await f.request(first.headers.get('X-Next-Ticket'),'bytes=65536-65552');
  assert.equal(last.status,206);
  assert.equal(last.headers.get('X-Next-Ticket'),null);
  assert.equal((await last.arrayBuffer()).byteLength,17);
});
test('úplný přenos přes 32 navazujících lístků souhlasí bajt po bajtu',async t=>{
  const f=await download(t),parts=[];
  let key=f.ticket;
  for(let i=0;i<32;i++){
    const r=await f.request(key,rangeOf(i));
    assert.equal(r.status,206);
    parts.push(Buffer.from(await r.arrayBuffer()));
    key=r.headers.get('X-Next-Ticket');
  }
  assert.equal(key,null);
  assert.deepEqual(Buffer.concat(parts),f.pdf);
});

test('leasing a provozovatel mají samostatný podklad pouze k DSP této návštěvy',async t=>{
  const f=await setup(t);
  t.after(()=>f.sql.close());
  f.sql.exec(readFileSync(new URL('./lab-disclosure.sql',import.meta.url),'utf8'));
  f.sql.exec(`UPDATE js_vehicle_role SET billing=0,party_id='leasing' WHERE role_id='a1';
    UPDATE js_vehicle_role SET billing=0 WHERE role_id='b1';
    INSERT INTO demo_device VALUES('a',1,0),('b',1,0);
    INSERT INTO demo_scope VALUES
      ('a1','v','leasing','owner','DEMO-L',1,2000000000000),
      ('b1','v','test-party','operator','DEMO-P',1,2000000000000);`);
  const doc=await f.add({kind:'service',sourceKey:'service',recipientIds:['a','b']});
  for(const [who,ref] of [['a','DEMO-L'],['b','DEMO-P']]){
    const grant=await f.take(doc,who);
    await assert.rejects(recordProof(f.DB,f.reviewer,grant,'contract','DEMO-OTHER'));
    await recordProof(f.DB,f.reviewer,grant,'contract',ref);
    assert.equal((await preview(f.DB,await f.actor(who),grant)).kind,'service');
    await assert.rejects(f.add({recipientIds:[who]}));
  }
});
test('pověření řidiče platí jen na konkrétní zakázku i při shodě auta',async t=>{
  const f=await sample(t);
  f.sql.exec("UPDATE demo_scope SET visit_id='v2' WHERE purpose='driver'");
  assert.equal(await preview(f.DB,f.driver,f.dsp),null);
  assert.equal(await issue(f.DB,f.driver,f.dsp),null);
});
test('oprávnění k faktuře musí být právě platné a na stejného odběratele',async t=>{
  const f=await sample(t);
  for(const change of ["valid_from="+(Date.now()+1),"valid_from=1,valid_until="+Date.now(),
    "valid_until=2000000000000,party='other'"]){
    f.sql.exec("UPDATE demo_scope SET "+change+" WHERE purpose='finance'");
    assert.equal(await preview(f.DB,f.finance,f.inv),null);
  }
});
test('dobropis navázaný na fakturu jen pověřené účetní, po odvolání nikomu z dvojice',async t=>{
  const f=await sample(t);
  f.sql.exec("UPDATE js_source_review SET original_source='invoice' WHERE source_key='credit'");
  const grant=await f.take(await f.add({kind:'credit',sourceKey:'credit',recipientIds:['b']}),'b');
  await recordProof(f.DB,f.reviewer,grant,'contract','DEMO-SML-2026');
  assert.equal((await preview(f.DB,f.finance,grant)).kind,'credit');
  assert.equal(await preview(f.DB,f.driver,grant),null);
  f.sql.exec('UPDATE js_mandate SET ended_at=1');
  assert.equal(await preview(f.DB,f.finance,grant),null);
});
test('neshoda otisku v povolení zastaví čtení před úložištěm',async t=>{
  const f=await download(t);
  f.sql.prepare('UPDATE demo_ticket SET expected_hash=?').run('f'.repeat(64));
  await rejected(await f.request(f.ticket));
  assert.equal(f.reads.length,0);
});
