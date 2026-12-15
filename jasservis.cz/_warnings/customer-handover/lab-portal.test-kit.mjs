import {readFileSync} from 'node:fs';
import {setup} from './casework.test-kit.mjs';
import {recordProof,issue,mandateSeal} from './lab-disclosure.mjs';
import {authenticate} from './session.mjs';
import assert from 'node:assert/strict';
import worker,{proof} from './worker.mjs';
import {DatabaseSync} from 'node:sqlite';
import {lock,approval,verifiedLogin} from './lab-lock.mjs';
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
async function portal(t,open=true){
  const f=await download(t);
  const external=new DatabaseSync(':memory:');
  t.after(()=>external.close());
  const keys=await Promise.all([0,1].map(()=>crypto.subtle.generateKey('Ed25519',false,['sign','verify'])));
  const people=keys.map((k,i)=>({key:k.publicKey,role:i?'lead':'admin',id:'staff'+i}));
  const head={seq:10,hash:sha('demo-checkpoint-10')};
  f.sql.prepare('INSERT INTO demo_checkpoint VALUES(1,?,?)').run(head.seq,head.hash);
  const review={...head,mandates:await mandateSeal(f.DB),journal:'demo-book',orders:'demo-orders',restrictions:f.env.STOP_JOURNAL.head().hash};
  const guard=lock(external,people,async(w,r)=>{
    const verified=await proof(env);
    return w.from===100&&w.to===200&&r.journal==='demo-book'&&r.orders==='demo-orders'&&
      r.restrictions===f.env.STOP_JOURNAL.head().hash&&verified.seq===r.seq&&verified.hash===r.hash&&
      verified.mandates===r.mandates;
  });
  const sign=async window=>Promise.all(keys.map(async k=>new Uint8Array(
    await crypto.subtle.sign('Ed25519',k.privateKey,approval(window,review)))));
  const unlock=async w=>guard.release(f.DB,review,await sign(w));
  const env={...f.env,MODE:'synthetic-only',HISTORY:{current:()=>({...head})},RECOVERY:guard,DOCUMENTS:f.bucket};
  const seal=await mandateSeal(f.DB);
  env.MANDATES={current:async()=>seal};
  const path='/api/v2/document/';
  const call=(op,data={},cookie=f.b)=>{
    const url=op.startsWith('/')?op:path+op;
    const body=JSON.stringify({grant:f.inv,...data});
    return worker.fetch(new Request(env.APP_ORIGIN+url,{method:'POST',body,
      headers:{'Content-Type':'application/json','Content-Length':String(body.length),Cookie:cookie,Origin:env.APP_ORIGIN}}),env);
  };
  const login=who=>verifiedLogin(f.DB,guard,who,async person=>{
    const cookie=await f.login(person);
    const actor=await authenticate(f.DB,new Request(env.APP_ORIGIN,{headers:{Cookie:cookie}}));
    return {cookie,hash:actor.hash};
  });
  if(open){
    await unlock(guard.close(100,200));
    for(const who of ['a','b','staff','desk'])f[who]=await login(who);
  }
  const start=()=>call('start',{confirm:true});
  const chunk=(ticket,i=0,transfer=f.sql.prepare("SELECT transfer_id FROM demo_ticket WHERE owner='b'").get()?.transfer_id)=>
    call('chunk',{ticket,transfer,range:rangeOf(i)});
  return {f,env,call,guard,review,sign,unlock,start,chunk,login};
}

export {portal,sample,download,block,rangeOf};
