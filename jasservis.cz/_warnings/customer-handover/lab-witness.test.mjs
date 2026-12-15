import {readFileSync} from 'node:fs';
import {fixture} from './fixture.test-kit.mjs';
import {append,flush,readLog,restrictionCandidate,status} from './lab.mjs';
import {changes} from './lab-scenario.mjs';
import {compete,issueNotice,raceAfterLoss,restoreWithWitness,settle,testWitness} from './lab-witness.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
const schema=readFileSync(new URL('./lab.sql',import.meta.url),'utf8');
const scope='demo-race';
const loss=['demo-phone-b','lost','demo-b','demo-original'];
const dispute=['demo-dispute','intake','demo-visit','demo-office'];
async function setup(t,keep=false) {
  const a=await fixture(),b=await fixture();
  for(const f of [a,b])f.sql.exec(schema);
  t.after(()=>b.sql.close());
  const pair=()=>crypto.subtle.generateKey('Ed25519',false,['sign','verify']);
  const keys={...await pair(),keyId:'demo-signer'},audit=await pair();
  const files=new Map();
  const bucket={
    async get(k){
      if(this.down)throw Error('offline');
      const text=files.get(k);
      return text?{size:text.length,text:async()=>text}:null;
    },
    async put(k,text,options){
      if(this.down)throw Error('offline');
      assert.equal(options.onlyIf.get('If-None-Match'),'*');
      if(files.has(k)){
        if(this.locked) throw Error('locked');
        return null;
      }
      files.set(k,text);
      if(this.lostReply)throw Error('timeout');
      return {key:k};
    },
    async list({prefix,cursor}){
      if(this.down)throw Error('offline');
      const items=[...files.keys()].filter(k=>k.startsWith(prefix)).sort();
      const start=Number(cursor||0),end=start+2;
      return {objects:items.slice(start,end).map(key=>({key})),truncated:end<items.length,cursor:String(end)};
    }
  };
  await append(a.DB,'demo-first','contact','demo-a','demo-old');
  for(const change of changes)await append(a.DB,...change);
  const head=await flush(a.DB,bucket,scope,keys);
  const witness=testWitness(head,audit.publicKey);
  if(!keep)a.sql.close();
  const notice=(change=loss)=>issueNotice(scope,change,'demo-office',audit.privateKey,100);
  const restore=()=>restoreWithWitness(b.DB,bucket,scope,witness,{keyId:keys.keyId,publicKey:keys.publicKey});
  return {a,b,head,bucket,keys,audit,files,witness,notice,restore};
}
test('A uzavřena · čistá B, čtení po dvou klíčích, souběh na 6, další číslo 7',async t=>{
  const {b,head,bucket,keys,files}=await setup(t);
  const result=await raceAfterLoss(b.DB,bucket,head,keys);
  assert.deepEqual(result.outcomes.sort(),['created','null']);
  assert.equal(result.applied,7);
  assert.equal(files.size,7);
  assert.deepEqual((await readLog(b.DB)).map(r=>r.event[0]),[1,2,3,4,5,6,7]);
});
test('chyba zámku u druhého zápisu vyžaduje ověření skutečného vítěze',async t=>{
  const {b,head,bucket,keys}=await setup(t);bucket.locked=true;
  const r=await raceAfterLoss(b.DB,bucket,head,keys);
  assert.deepEqual(r.outcomes.sort(),['created','error']);assert.equal(r.seq,7);
});
test('nedostupné R2 a následná ztráta A · podepsané hlášení uchová blokaci',async t=>{
  const {a,b,notice,restore,bucket,witness,keys}=await setup(t,true);
  bucket.down=true;
  const n=await notice();
  const proof=await witness.receive(n);
  await append(a.DB,...loss);
  await assert.rejects(flush(a.DB,bucket,scope,keys));
  a.sql.close();
  assert.equal((await restore()).status,503);
  bucket.down=false;
  assert.equal((await restore()).status,503);
  assert.deepEqual(await readLog(b.DB),[]);
  assert.equal(await witness.receive(n),proof);
  await settle(bucket,witness,keys);
  assert.equal((await restore()).applied,6);
  assert.equal(await status(b.DB,{account:'demo-b',registration:'demo-original'}),401);
  assert.equal(await witness.receive(n),proof);
  assert.equal(witness.waiting().length,0);
  assert.equal((await restore()).applied,0);
});
for(const issue of ['chybějící poslední verze','mezera','poškozený podpis','přebytečný objekt','chybějící kurzor','výpadek svědka']){
  test('obnova zůstane zavřená · '+issue,async t=>{
    const {files,b,restore,bucket,witness}=await setup(t);
    const names=[...files.keys()];
    if(issue==='chybějící poslední verze')files.delete(names[4]);
    if(issue==='mezera')files.delete(names[2]);
    if(issue==='poškozený podpis')files.set(names[4],files.get(names[4]).replace('"signature":"','"signature":"00'));
    if(issue==='přebytečný objekt')files.set(names[4]+'-copy',files.get(names[4]));
    if(issue==='chybějící kurzor')bucket.list=async()=>({truncated:true,objects:[]});
    if(issue==='výpadek svědka')witness.ready=()=>{throw Error('offline');};
    assert.equal((await restore()).status,503);
    assert.deepEqual(await readLog(b.DB),[]);
  });
}
test('opakované ID s jiným obsahem, jiný pracovník, jiná zkouška a cizí klíč',async t=>{
  const {witness,notice,audit}=await setup(t);
  const valid=await notice();await witness.receive(valid);
  await assert.rejects(witness.receive(await notice([loss[0],...dispute.slice(1)])));
  const altered=structuredClone(valid);altered.body[3]='demo-other';
  await assert.rejects(witness.receive(altered));
  await assert.rejects(witness.receive(await issueNotice('demo-other',loss,'demo-office',audit.privateKey)));
  const other=await crypto.subtle.generateKey('Ed25519',false,['sign','verify']);
  await assert.rejects(witness.receive(await issueNotice(scope,dispute,'demo-office',other.privateKey)));
  assert.deepEqual(witness.waiting(),[loss]);
});
test('výpadek mezi vytvořením objektu a potvrzením nezpůsobí duplicitní zápis',async t=>{
  const {files,witness,notice,bucket,keys,restore}=await setup(t);
  await witness.receive(await notice());bucket.lostReply=true;
  await settle(bucket,witness,keys);await settle(bucket,witness,keys);
  assert.equal(files.size,6);assert.equal((await restore()).applied,6);
});
test('nepřihlášená událost nesmí nahradit odsouhlasený záznam',async t=>{
  const {head,witness,notice,bucket,keys,restore,files}=await setup(t);
  await witness.receive(await notice());
  const c=await restrictionCandidate(bucket,head,keys,dispute);
  files.set(c.key,c.text);
  await assert.rejects(settle(bucket,witness,keys));
  assert.equal((await restore()).status,503);
});
test('při nefunkční podmínce zápisu se nesmí potvrdit dva vítězové',async t=>{
  const {witness,notice,bucket,keys,restore,files}=await setup(t);
  for(const e of [loss,dispute]) await witness.receive(await notice(e));
  bucket.put=async(k,text)=>{files.set(k,text);return {key:k};};
  await assert.rejects(compete(bucket,witness,keys));
  assert.equal((await restore()).status,503);
});

import {DatabaseSync} from 'node:sqlite';
import {mkdtempSync,rmSync,copyFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {runCoordinated,coordinator,reviewLoss,statement,unconfirmed} from './lab-sequence.mjs';

// Minimal adapter for the SQL and synchronous transaction calls used by the DO.
function disk(t,bucket,vault){
  const dir=mkdtempSync(join(tmpdir(),'js-coord-'));
  let db;
  t.after(()=>{db.close();rmSync(dir,{recursive:true,force:true});});
  const path=join(dir,'sequence.sqlite'),backup=join(dir,'backup.sqlite');
  return (mode,authority=vault)=>{
    db?.close();
    if(mode==='save')copyFileSync(path,backup);
    if(mode==='restore')copyFileSync(backup,path);
    db=new DatabaseSync(path);
    return coordinator({
      sql:{exec:(sql,...args)=>({toArray:()=>db.prepare(sql).all(...args)})},
      transactionSync(fn){
        db.exec('BEGIN IMMEDIATE');
        try{const r=fn();db.exec('COMMIT');return r;}
        catch(e){db.exec('ROLLBACK');throw e;}
      }
    },bucket,authority);
  };
}
async function sequenceLab(t,keep=false){
  const f=await setup(t,keep);
  const reopen=disk(t,f.bucket);
  const seq=reopen();
  seq.init(f.head);
  const trust={keyId:f.keys.keyId,publicKey:f.keys.publicKey};
  return {...f,reopen,seq,trust,
    restore:(service=seq)=>restoreWithWitness(f.b.DB,f.bucket,scope,service,trust)};
}
test('dvě úlohy, ztracená A · pořadí 6, 7 přežije restart a souběh při zápisu',async t=>{
  const f=await sequenceLab(t);
  const change=async c=>f.seq.enqueue(c);
  assert.deepEqual(await Promise.all([change(loss),change(dispute)]),[6,7]);
  const seq=f.reopen();
  assert.equal((await f.restore(seq)).status,503);
  await Promise.all([seq.step(f.keys),seq.step(f.keys)]);
  assert.equal((await f.restore(seq)).status,503);
  await seq.step(f.keys);
  assert.equal(seq.ready().max_seq,7);
  const restored=await f.restore(f.reopen());
  assert.equal(restored.status,200);
  assert.equal(restored.applied,7);
  assert.deepEqual((await readLog(f.b.DB)).slice(-2).map(r=>r.event.slice(1)),[loss,dispute]);
});
test('výpadek R2 po rezervaci · B zavřená, při návratu pokračuje stejná změna',async t=>{
  const f=await sequenceLab(t);
  f.bucket.down=true;
  f.seq.enqueue(loss);
  await assert.rejects(f.seq.step(f.keys));
  const seq=f.reopen();
  f.bucket.down=false;
  assert.equal((await f.restore(seq)).status,503);
  assert.throws(()=>seq.init(f.head));
  assert.equal(seq.enqueue(loss),6);
  await seq.step(f.keys);
  assert.equal((await f.restore(seq)).seq,6);
});
test('po uložení do R2 vypadne čtení · čekající číslo přetrvá, zámek nepřepíše obsah',async t=>{
  const f=await sequenceLab(t);
  f.seq.enqueue(loss);
  const put=f.bucket.put.bind(f.bucket);
  f.bucket.put=async(...args)=>{await put(...args);f.bucket.down=true;};
  await assert.rejects(f.seq.step(f.keys));
  assert.equal(f.files.size,6);
  f.bucket.put=put;f.bucket.down=false;f.bucket.locked=true;
  const seq=f.reopen();
  assert.throws(()=>seq.ready());
  await seq.step(f.keys);
  assert.equal(seq.ready().max_seq,6);
  assert.equal(f.files.size,6);
});
test('platně podepsaná jiná událost na rezervovaném místě neodemkne obnovu',async t=>{
  const f=await sequenceLab(t);
  f.seq.enqueue(loss);
  const other=await restrictionCandidate(f.bucket,f.head,f.keys,dispute);
  f.files.set(other.key,other.text);
  await assert.rejects(f.seq.step(f.keys));
  assert.equal((await f.restore()).status,503);
});
test('opětovný pokus se stejným ID a změněným obsahem je odmítnut',async t=>{
  const f=await sequenceLab(t);
  f.seq.enqueue(loss);
  f.bucket.lostReply=true;
  await f.seq.step(f.keys);
  assert.equal(f.seq.enqueue(loss),6);
  assert.throws(()=>f.seq.enqueue([loss[0],...dispute.slice(1)]));
  assert.equal(f.seq.ready().max_seq,6);
});
test('chybějící koordinátor ani starší řetěz se nesmí odvodit z posledního názvu souboru',async t=>{
  const f=await sequenceLab(t);
  assert.equal((await f.restore(disk(t,f.bucket)())).status,503);
  f.files.delete([...f.files.keys()].at(-1));
  assert.equal((await f.restore()).status,503);
});

async function disaster(t,reenter=true){
  const f=await sequenceLab(t,true);
  f.bucket.down=true;
  await append(f.a.DB,...loss);
  const auditOffline={async receive(){throw Error('offline');}};
  await assert.rejects(auditOffline.receive(await f.notice()));
  const reply=unconfirmed();
  f.a.sql.close();
  f.bucket.down=false;
  if(reenter){f.seq.enqueue(loss);await f.seq.step(f.keys);}
  const report={code:reply.code,from:100,to:200,log:'demo-book',orders:'demo-orders',changes:[loss]};
  const pair=()=>crypto.subtle.generateKey('Ed25519',false,['sign','verify']);
  const people=await Promise.all([pair(),pair()]);
  const approvers=people.map((p,i)=>({key:p.publicKey,role:i?'lead':'admin',id:'demo-p'+i}));
  const signatures=await Promise.all(people.map(async p=>new Uint8Array(
    await crypto.subtle.sign('Ed25519',p.privateKey,statement(f.seq.ready(),report)))));
  const incident=structuredClone(report);
  const review=()=>reviewLoss(f.b.DB,f.bucket,f.seq,f.trust,incident,report,approvers,signatures);
  return {...f,reply,report,approvers,signatures,review,incident};
}
test('bez potvrzení se hlásí incident bez identity zákazníka, dvě kontroly a opakované zadání obnoví zákaz',async t=>{
  const f=await disaster(t);
  assert.equal(f.reply.saved,false);
  assert.ok(!JSON.stringify(f.reply).includes('demo-b'));
  assert.equal((await f.review()).status,200);
  assert.equal(await status(f.b.DB,{account:'demo-b',registration:'demo-original'}),401);
  assert.equal(f.b.sql.prepare('SELECT count(*) n FROM lab_review').get().n,1);
  assert.equal((await f.review()).status,503);
});
test('ani dva podpisy nenahrazují chybějící blokaci',async t=>{
  const f=await disaster(t,false);
  assert.equal((await f.review()).status,503);
});
for(const [reason,alter] of [
  ['bez kódu',f=>delete f.report.code],
  ['chybějící podpis',f=>f.signatures.pop()],
  ['stejná osoba',f=>f.approvers[1].id=f.approvers[0].id],
  ['stejný klíč pod jiným účtem',f=>{f.approvers[1].key=f.approvers[0].key;f.signatures[1]=f.signatures[0];}],
  ['chybné oprávnění',f=>f.approvers[1].role='staff'],
  ['změněné časové okno',f=>f.report.to++],
  ['novější pořadí po schválení',async f=>{f.seq.enqueue(dispute);await f.seq.step(f.keys);}]
])test('po havárii zůstává uzavřeno · '+reason,async t=>{
  const f=await disaster(t);await alter(f);
  assert.equal((await f.review()).status,503);
  assert.equal(f.b.sql.prepare('SELECT count(*) n FROM lab_review').get().n,0);
});
test('nezávislý deník uvádí další omezení · dva platné podpisy nestačí',async t=>{
  const f=await disaster(t);
  f.incident.changes.push(dispute);
  assert.equal((await f.review()).status,503);
});
test('samostatná zkouška pro vazbu Durable Object · čerstvá dvojice A a B',async t=>{
  const {bucket,files}=await setup(t);
  files.clear();
  const a=await fixture(),b=await fixture();
  for(const f of [a,b]){f.sql.exec(schema);t.after(()=>f.sql.close());}
  const out=await runCoordinated(a.DB,b.DB,bucket,scope,disk(t,bucket)());
  assert.deepEqual(out,{scope,initial:{before:503,replayed:4,after:200,repeated:0},
    pending:503,numbers:[6,7],confirmed:7,applied:2});
});

import {archive,keySchedule,restoreAnchored} from './lab-vault.mjs';
async function rollback(t){
  const f=await setup(t);
  const dir=mkdtempSync(join(tmpdir(),'js-copy-'));
  let sql=new DatabaseSync(join(dir,'archive.sqlite'));
  t.after(()=>{sql.close();rmSync(dir,{recursive:true,force:true});});
  const first=f.keys;
  const second={...await crypto.subtle.generateKey('Ed25519',false,['sign','verify']),keyId:'demo-rotated'};
  const keyAt=keySchedule([{from:1,...first},{from:11,...second}]);
  const trust={keyAt};
  const vault=archive(sql,scope,trust);
  await vault.seed(f.bucket,f.head);
  const reopen=disk(t,f.bucket,vault);
  let seq=reopen(),snapshot;
  seq.init(f.head);
  const c=n=>['demo-event-'+n,'intake','demo-visit-'+n,'demo-desk'];
  for(let n=6;n<=10;n++){
    seq.enqueue(c(n));await seq.step({...first,keyAt});
    if(n===8){snapshot=new Map(f.files);seq=reopen('save');}
  }
  const exact=seq.ready();
  sql.close();sql=new DatabaseSync(join(dir,'archive.sqlite'));
  const live=archive(sql,scope,trust);
  const restored=reopen('restore',live);
  f.files.clear();
  for(const [key,value] of snapshot)f.files.set(key,value);
  assert.equal(restored.ready().max_seq,8);
  assert.deepEqual(live.tip(),exact);
  const restore=(source=live,registry=trust)=>restoreAnchored(f.b.DB,f.bucket,restored,source,scope,registry);
  return {...f,seq:restored,vault:live,exact,first:{...first,keyAt},second:{...second,keyAt},restore,trust,c,sql};
}
test('společný návrat 10 na 8 · původní podpisy 9 a 10 se obnoví bez soukromého klíče, K2 začíná na 11',async t=>{
  const f=await rollback(t);
  assert.equal((await f.restore()).status,503);
  assert.equal((await readLog(f.b.DB)).length,0);
  assert.deepEqual(await f.seq.repair(f.trust),f.exact);
  assert.equal((await f.restore()).status,200);
  f.seq.enqueue(f.c(11));
  await assert.rejects(f.seq.step(f.first));
  assert.equal(f.files.size,10);
  await f.seq.step(f.second);
  const r=await f.restore();
  assert.equal(r.seq,11);assert.equal(r.applied,1);
});
test('přepodepsání stejné změny 9 jiným klíčem změní otisk a nepovolí opravu',async t=>{
  const f=await rollback(t);
  const keyAt=keySchedule([{from:1,...f.first},{from:9,...f.second}]);
  const candidate=await restrictionCandidate(f.bucket,f.seq.ready(),{...f.second,keyAt},f.c(9));
  assert.notEqual(candidate.text,f.sql.prepare('SELECT content FROM copies WHERE n=9').get().content);
  f.files.set(candidate.key,candidate.text);
  await assert.rejects(f.seq.repair(f.trust));
  assert.equal((await f.restore()).status,503);
});
test('shodné pořadí s jiným otiskem nebo nedostupná vnější evidence neotevřou B',async t=>{
  const f=await rollback(t);await f.seq.repair(f.trust);
  for(const source of [{tip:()=>({...f.exact,digest:'a'.repeat(64)})},{tip:()=>{throw Error('offline');}}])
    assert.equal((await f.restore(source)).status,503);
});
test('ztracený historický veřejný klíč a posunutá hranice změny klíče',async t=>{
  const f=await rollback(t);
  await f.seq.repair(f.trust);
  for(const keys of [[{from:1,...f.second}],[{from:1,...f.first},{from:10,...f.second}]])
    assert.equal((await f.restore(f.vault,{keyAt:keySchedule(keys)})).status,503);
});
test('při nedostupném potvrzení nezávislé kopie nesmí koordinátor hlásit úspěch',async t=>{
  const f=await setup(t);
  const memory=new DatabaseSync(':memory:');t.after(()=>memory.close());
  const vault=archive(memory,scope,{publicKey:f.keys.publicKey,keyId:f.keys.keyId});
  await vault.seed(f.bucket,f.head);
  const seq=disk(t,f.bucket,vault)();seq.init(f.head);
  const confirm=vault.confirm.bind(vault);
  vault.confirm=async(...args)=>{await confirm(...args);throw Error('timeout');};
  seq.enqueue(loss);
  await assert.rejects(seq.step(f.keys));
  assert.throws(()=>seq.ready());
  assert.equal(vault.tip().max_seq,6);
  vault.confirm=confirm;
  await seq.step(f.keys);
  assert.deepEqual(seq.ready(),vault.tip());
  assert.equal(f.files.size,6);
});

import {propose,signReview,certify} from './lab-compromise.mjs';
async function incident(t){
  const f=await rollback(t);
  const base=f.seq.ready();
  await f.seq.repair(f.trust);
  const pair=()=>crypto.subtle.generateKey('Ed25519',false,['sign','verify']);
  const admin={...await pair(),role:'admin',id:'demo-admin'};
  const lead={...await pair(),role:'lead',id:'demo-lead'};
  const decisions=[9,10].map(n=>({at:n,hash:f.sql.prepare('SELECT digest FROM copies WHERE n=?').get(n).digest,
    source:'demo-order-'+n,status:n===9?'confirmed':'replaced',event:n===9?[n,...f.c(n)]:[n,...loss]}));
  const evidence={base,head:f.exact,scope,decisions,incident:'demo-case',reviewed:true};
  let pinned;
  const authority={first:f.first,second:f.second,admin,lead,evidence:()=>evidence,
    reserve(m,h){assert.ok(!pinned||pinned===h);pinned=h;},
    confirm(m,h){return h===pinned;}};
  const sign=async m=>Promise.all([admin,lead,f.second].map(k=>signReview(m,k.privateKey)));
  const proposal=await propose(f.bucket,authority);
  const signatures=await sign(proposal);
  const save=()=>certify(f.bucket,authority,proposal,signatures);
  return {...f,save,evidence,authority,proposal,signatures,sign};
}
test('neznámý čas úniku · původní historie je zachována, oprava 11 váže fyzický bod 10 i ověřený 8',async t=>{
  const f=await incident(t),old=new Map(f.files);
  const r=await f.save();
  assert.equal(r.seq,11);assert.equal(r.locked,true);
  assert.equal(f.proposal.previous_sha256,f.exact.digest);
  assert.equal(f.proposal.trusted_through,8);
  assert.ok(r.state.lost.some(x=>x[0]==='demo-b'));
  assert.ok(r.state.intake.some(x=>x[0]==='demo-visit-9'));
  assert.ok(!r.state.intake.some(x=>x[0]==='demo-visit-10'));
  assert.equal((await f.save()).hash,r.hash);
  assert.equal(f.files.size,11);
  for(const [k,v] of old)assert.equal(f.files.get(k),v);
});
test('přeskočení z 8 na 11 neprojde ani se třemi podpisy',async t=>{
  const f=await incident(t);
  f.proposal.previous_sha256=f.evidence.base.digest;
  await assert.rejects(certify(f.bucket,f.authority,f.proposal,await f.sign(f.proposal)));
  assert.equal(f.files.size,10);
});
test('čas nahrání sám neurčí důvěryhodný bod ani úplnost deníku',async t=>{
  const f=await incident(t);
  const get=f.bucket.get;
  f.bucket.get=async k=>({...await get.call(f.bucket,k),uploaded:new Date(1)});
  f.evidence.reviewed=false;
  await assert.rejects(f.save());
  f.evidence.reviewed=true;f.evidence.base.digest='0'.repeat(64);
  await assert.rejects(f.save());
});
test('chybějící podklad, záměna omezení nebo uvolnění práv v opravě neprojdou',async t=>{
  const f=await incident(t);
  const last=f.evidence.decisions.pop();
  await assert.rejects(f.save());
  f.evidence.decisions.push(last);
  last.event[3]='demo-other';
  await assert.rejects(f.save());
  last.event[2]='contact';
  await assert.rejects(propose(f.bucket,f.authority));
});
test('K1 místo K2, jediný schvalovatel nebo záměna klíče po podpisu se odmítne',async t=>{
  const f=await incident(t);
  const good=f.signatures[2];
  f.signatures[2]=await signReview(f.proposal,f.first.privateKey);
  await assert.rejects(f.save());
  f.signatures[2]=good;
  f.authority.lead.publicKey=f.authority.admin.publicKey;
  await assert.rejects(f.save());
  assert.equal(f.files.size,10);
});
test('chybějící potvrzení nebo odlišný uložený certifikát neumožní převzetí opravy',async t=>{
  const f=await incident(t);
  f.authority.confirm=()=>false;
  await assert.rejects(f.save());
  const key='recovery/'+scope+'/11.json';
  assert.ok(f.files.has(key));
  f.files.set(key,'{}');f.authority.confirm=()=>true;
  await assert.rejects(f.save());
  assert.equal(f.files.get(key),'{}');
});
