import test from 'node:test';
import assert from 'node:assert/strict';
import {setup} from './casework.test-kit.mjs';
import {blockLostDevice} from './session.mjs';
import {BLOCK} from './pdf-stream.mjs';

async function start(t,download,buffered=false) {
  const f=await setup(t),g=await f.take(await f.add());
  const sample=new Uint8Array(BLOCK*3+27).fill(42);
  let cancelled=0,primary=0;
  f.DB.withSession=which=>{assert.equal(which,'first-primary');primary++;return f.DB;};
  f.env.DOCUMENTS.get=()=>({body:buffered?sample:new ReadableStream({
    start(c){c.enqueue(sample);},cancel(){cancelled++;}
  })});
  const path='?doc='+g+(download?'&download=1':'');
  const response=await f.call(f.a,null,path);
  assert.equal(response.status,200);
  return {f,g,path,sample,reader:response.body.getReader(),cancelled:()=>cancelled,primary:()=>primary};
}
for(const download of [false,true]) test('blokace po prvním bloku · '+(download?'stažení':'zobrazení'),async t=>{
  const {f,reader,path,cancelled}=await start(t,download);
  assert.equal((await reader.read()).value.length,BLOCK);
  await blockLostDevice(f.DB,'a',f.env.STOP_JOURNAL);
  await assert.rejects(reader.read(),/přerušen/);
  assert.equal(cancelled(),1);
  assert.equal((await f.call(f.a,null,path)).status,401);
});
for (const [name,change] of [
  ['údržba',f=>f.env.STOP_JOURNAL.pause()],
  ['výpadek evidence',f=>{f.env.STOP_JOURNAL.head=()=>{throw Error('offline');};}],
  ['odhlášení',f=>f.sql.exec('DELETE FROM js_session')],
  ['stažení dokumentu z nabídky',f=>f.sql.exec('UPDATE js_document SET withdrawn_at=1')],
  ['nové přihlášení',f=>f.login('a')],
  ['ztráta kontaktu s databází',f=>{f.DB.withSession=()=>{throw Error();};}]
]) test('přerušení před dalším blokem · '+name,async t=>{
  const {f,reader,cancelled}=await start(t,true);
  await reader.read();
  await change(f);
  await assert.rejects(reader.read(),/přerušen/);
  assert.equal(cancelled(),1);
});
test('klient ukončí čtení bez dalšího dotazu',async t=>{
  const {reader,cancelled,primary}=await start(t,false);
  await reader.read();
  await reader.cancel();
  assert.equal(primary(),2);
  assert.equal(cancelled(),1);
});
test('úplný přenos po blocích do 64 KiB beze změny dat',async t=>{
  const {reader,primary,sample}=await start(t,true,true);
  const chunks=[];
  for(;;){
    const {value,done}=await reader.read();
    if(done) break;
    chunks.push(value);
  }
  assert.deepEqual(chunks.map(x=>x.length),[BLOCK,BLOCK,BLOCK,27]);
  assert.equal(primary(),5);
  assert.deepEqual(Buffer.concat(chunks),Buffer.from(sample));
});

test('při ztrátě nelze přes starou kartičku ani rozpracovanou SMS znovu získat PDF',async t=>{
  const {issueCard}=await import('./activation.mjs');
  const f=await setup(t);
  const grant=await f.take(await f.add());
  const issue=()=>issueCard(f.env,f.reviewer,'a');
  const code=(await issue()).match(/monospace">([A-Z2-9 ]+)</)[1].replaceAll(' ','');
  const challenge=await f.call('',{op:'start',card:code},'aktivace/');
  const cookie=challenge.headers.get('Set-Cookie').split(';')[0];
  const otp=f.sms[0].code;
  await blockLostDevice(f.DB,'a',f.env.STOP_JOURNAL);
  assert.equal(await f.pdf(grant),401);
  assert.equal((await f.call(cookie,{op:'verify',otp},'aktivace/')).status,400);
  t.mock.timers.tick(61000);
  const old=await f.call('',{op:'start',card:code},'aktivace/');
  assert.equal(old.headers.has('Set-Cookie'),false);
  assert.equal(f.sms.length,1);
  assert.equal(await issue(),null);
});
