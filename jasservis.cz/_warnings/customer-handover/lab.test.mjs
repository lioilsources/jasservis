import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fixture} from './fixture.test-kit.mjs';
import {changes,exercise} from './lab-scenario.mjs';
import {append,anchor,flush,recover,status,readLog,replacement} from './lab.mjs';

const schema=readFileSync(new URL('./lab.sql',import.meta.url),'utf8');
const scope='demo-run';
const first=['demo-initial','contact','demo-a','demo-old-contact'];
const customer={account:'demo-a',registration:'demo-original'};
const attest=async p=>({...p,identity:true,entitlement:true,channel:'in_person'});
async function setup(t) {
  const a=await fixture(),b=await fixture();
  for(const f of [a,b]){f.sql.exec(schema);t.after(()=>f.sql.close());}
  const keys={...await crypto.subtle.generateKey('Ed25519',false,['sign','verify']),keyId:'demo-key'};
  const trust={keyId:keys.keyId,publicKey:keys.publicKey};
  const files=new Map();
  const bucket={
    async get(k){
      if(this.offline)throw Error('offline');
      const text=files.get(k);
      return text?{size:Buffer.byteLength(text),text:async()=>text}:null;
    },
    async put(k,v,options){
      assert.equal(options.onlyIf.get('If-None-Match'),'*');
      if(files.has(k))return null;
      files.set(k,v);
      if(this.lostReply)throw Error('lost');
      return {key:k};
    }
  };
  const writer=()=>flush(a.DB,bucket,scope,keys);
  const head=()=>anchor(a.DB,scope);
  const replay=(target=b.DB,get=head)=>recover(target,bucket,scope,get,trust,true);
  return {a,b,keys,trust,files,bucket,writer,head,replay};
}
test('Cloudflare D1 a R2 · izolovaný scénář s místní náhradou vazeb',async t=>{
  const {a,b,bucket,keys}=await setup(t);
  assert.deepEqual(await exercise(a.DB,b.DB,bucket,scope,keys),{before:503,replayed:4,after:200,repeated:0});
  await assert.rejects(exercise(a.DB,b.DB,bucket,scope,keys));
});
test('čtyři změny od skutečné starší zálohy SQLite, přezkoušení účtů a kontaktu',async t=>{
  const {a,writer,head,replay,bucket,trust}=await setup(t);
  await append(a.DB,...first);await writer();
  const tmp=mkdtempSync(join(tmpdir(),'js-lab-')),path=join(tmp,'before.sqlite');
  t.after(()=>rmSync(tmp,{recursive:true,force:true}));
  a.sql.prepare('VACUUM INTO ?').run(path);
  for(const change of changes){await append(a.DB,...change);await writer();}
  const b=await fixture({path});t.after(()=>b.sql.close());
  assert.equal((await recover(b.DB,bucket,scope,head,trust)).status,503);
  const result=await replay(b.DB);
  assert.equal(result.applied,4);
  assert.equal(result.state.contact['demo-a'],'demo-new-contact');
  assert.equal(result.state.transfer['demo-car'],'demo-new-owner');
  assert.equal(await status(b.DB,customer),401);
  assert.equal(await status(b.DB,{staff:'demo-staff'}),401);
  assert.deepEqual(await readLog(b.DB),await readLog(a.DB));
});
test('výpadek R2 · okamžité místní omezení, trvalá fronta a opakovaný zápis',async t=>{
  const {a,bucket,writer,files,replay}=await setup(t);
  await append(a.DB,...first);await writer();await replay();
  bucket.offline=true;
  const events=[changes[0],['demo-dispute','intake','demo-visit','demo-office'],['demo-end','stop','demo-b','demo-file']];
  for(const event of events){await append(a.DB,...event);await assert.rejects(writer());}
  assert.equal(await status(a.DB,customer),401);
  assert.equal(await status(a.DB,{visit:'demo-visit'}),404);
  assert.equal(await status(a.DB,{account:'demo-b',registration:'demo-original',document:'demo-file'}),404);
  const pending=()=>a.sql.prepare('SELECT * FROM lab_pending ORDER BY seq').all();
  assert.equal(pending().length,3);
  assert.match(pending()[0].warning,/Čeká na potvrzení/);
  await assert.rejects(replacement(a.DB,'demo-new','demo-a','demo-second',attest));
  bucket.offline=false;
  assert.equal((await replay()).status,503);
  await writer();await writer();
  assert.equal(files.size,4);assert.deepEqual(pending(),[]);
  assert.equal((await replay()).applied,3);
  assert.equal(await status(a.DB,customer),401);
});
test('ztracená odpověď R2 po uložení · kontrola obsahu místo přepisu',async t=>{
  const {a,writer,files,bucket}=await setup(t);
  bucket.lostReply=true;
  await append(a.DB,...first);await assert.rejects(writer());
  assert.equal(files.size,1);
  assert.equal(await status(a.DB,customer),503);
  await writer();
  assert.equal(files.size,1);
  assert.equal(await status(a.DB,customer),200);
});
for(const issue of ['missing','replace','signature','wrong-key','old-tip','missing-authority','changed-tip','foreign-scope','extra-local','transaction']) {
  test('obnova se zastaví bez částečného zápisu · '+issue,async t=>{
    const {a,b,writer,files,head,replay,trust}=await setup(t);
    await append(a.DB,...first);await writer();
    await append(a.DB,...changes[0]);await writer();
    const [one,two]=files.keys();
    let get=head;
    if(issue==='missing')files.delete(one);
    if(issue==='replace')files.set(one,files.get(one).replace('demo-old-contact','demo-alt-contact'));
    if(issue==='signature')files.set(two,files.get(two).replace(/"signature":"[0-9a-f]{128}/,'"signature":"'+'0'.repeat(128)));
    if(issue==='wrong-key')trust.publicKey=(await crypto.subtle.generateKey('Ed25519',false,['sign','verify'])).publicKey;
    if(issue==='old-tip')files.set(two,files.get(one));
    if(issue==='missing-authority')get=async()=>{throw Error('offline');};
    if(issue==='changed-tip'){let i=0;get=async()=>({...await head(),max_seq:++i===1?2:3});}
    if(issue==='foreign-scope')get=async()=>({...await head(),scope:'demo-other'});
    if(issue==='extra-local')await append(b.DB,...changes[1]);
    if(issue==='transaction')b.sql.exec("CREATE TRIGGER broken BEFORE INSERT ON lab_receipt WHEN NEW.seq=2 BEGIN SELECT RAISE(ABORT,'test'); END");
    const before=await readLog(b.DB);
    assert.equal((await replay(b.DB,get)).status,503);
    assert.deepEqual(await readLog(b.DB),before);
  });
}
test('nová registrace · osobní ověření, jiné ID a trvalé odmítnutí starého ID',async t=>{
  const {a,b,writer,replay}=await setup(t);
  await append(a.DB,...changes[0]);await writer();
  const next={...customer,registration:'demo-second'};
  const renew=fn=>replacement(a.DB,'demo-case','demo-a',next.registration,fn);
  await assert.rejects(renew(async p=>({...await attest(p),channel:'sms'})));
  await assert.rejects(renew(async p=>({...await attest(p),account:'demo-b'})));
  await assert.rejects(renew(async p=>({...await attest(p),entitlement:false})));
  await assert.rejects(append(a.DB,'demo-case','replace','demo-a','demo-second'));
  await renew(attest);
  assert.equal(await status(a.DB,next),503);
  await writer();await replay();
  assert.equal(await status(b.DB,next),200);
  assert.equal(await status(b.DB,customer),401);
  await append(a.DB,'demo-loss2','lost','demo-a','demo-second');await writer();
  await assert.rejects(replacement(a.DB,'demo-other','demo-a','demo-original',attest));
  await replay();
  assert.equal(await status(b.DB,next),401);
});
test('opakovaný identifikátor smí patřit jen stejné události',async t=>{
  const {a}=await setup(t);
  await append(a.DB,...first);await append(a.DB,...first);
  await assert.rejects(append(a.DB,first[0],...changes[0].slice(1)));
  assert.equal((await readLog(a.DB)).length,1);
  assert.throws(()=>a.sql.exec('DELETE FROM lab_event'));
  assert.throws(()=>a.sql.exec("UPDATE lab_event SET subject='demo-other'"));
});
test('při uložení se změněný obsah nepotvrdí a fronta se nevyprázdní',async t=>{
  const {a,bucket,files,writer}=await setup(t);
  await append(a.DB,...first);
  const put=bucket.put;
  bucket.put=async function(k,v,opt){return put.call(this,k,v.replace('demo-old-contact','demo-changed'),opt);};
  await assert.rejects(writer());
  assert.equal(files.size,1);
  assert.equal(a.sql.prepare('SELECT count(*) n FROM lab_pending').get().n,1);
  await assert.rejects(writer());
});
test('původní potvrzená verze se při výpadku archivu nevytváří znovu',async t=>{
  const {a,writer,files}=await setup(t);
  await append(a.DB,...first);await writer();
  files.clear();
  await assert.rejects(writer());
  assert.equal(files.size,0);
});
test('osobní potvrzení nelze použít po souběžné změně kontaktu',async t=>{
  const {a,writer}=await setup(t);
  await append(a.DB,...changes[0]);await writer();
  await assert.rejects(replacement(a.DB,'demo-case','demo-a','demo-second',async data=>{
    await append(a.DB,...changes[1]);await writer();
    return attest(data);
  }));
  assert.equal(await status(a.DB,customer),401);
});
