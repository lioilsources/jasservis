// Isolated D1/R2 rehearsal. Only opaque demo IDs; never accept an HTTP payload.
// One trusted writer A. B is read-only except for offline replay. To promote
// without A, a separate non-rollbackable authority is required (not simulated
// by trusting the newest-looking R2 file).
import {digest} from './session.mjs';
const utf=new TextEncoder();
const json=JSON.stringify;
const requireOK=ok=>{if(!ok) throw Error('Kontrolní bod nelze ověřit.');};
const id=x=>typeof x==='string' && /^demo-[a-z0-9-]{1,60}$/.test(x);
const hex=bytes=>Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
const primary=db=>db.withSession?db.withSession('first-primary'):db;
const insert=(db,event)=>db.prepare('INSERT INTO lab_event(seq,ref,action,subject,value) VALUES(?,?,?,?,?)').bind(...event);
const ack=(db,n,hash)=>db.prepare('INSERT INTO lab_receipt(seq,digest) VALUES(?,?) ON CONFLICT(seq) DO NOTHING').bind(n,hash);
const empty='0'.repeat(64);

export async function readLog(db) {
  const {results}=await primary(db).prepare('SELECT e.*,r.digest FROM lab_event e LEFT JOIN lab_receipt r USING(seq) ORDER BY e.seq').all();
  return results.map(r=>({event:[r.seq,r.ref,r.action,r.subject,r.value],receipt:r.digest}));
}
export function project(events) {
  const state={lost:[],contact:{},transfer:{},staff_off:[],intake:[],stop:[],registration:{}};
  const seen=new Set(),used=new Set();
  for(const [index,event] of events.entries()){
    const [seq,ref,action,subject,value]=event;
    requireOK(event.length===5&&index<20&&seq===index+1&&[ref,subject,value].every(id)&&!seen.has(ref));
    seen.add(ref);
    switch(action) {
      case 'lost':
        requireOK(value===(state.registration[subject]??'demo-original'));
        state.lost.push([subject,value]);used.add(value);break;
      case 'contact':case 'transfer':
        state[action][subject]=value;break;
      case 'staff_off':case 'intake':case 'stop':
        state[action].push([subject,value]);break;
      case 'replace':
        requireOK(state.lost.some(([s,r])=>s===subject&&r===(state.registration[s]??'demo-original')));
        requireOK(!used.has(value)&&value!=='demo-original');
        used.add(value);state.registration[subject]=value;break;
      default:requireOK(false);
    }
  }
  return state;
}
export async function append(db,ref,action,subject,value) {
  requireOK(action!=='replace');
  return record(db,ref,action,subject,value);
}
// Stand-in for a trusted in-person attestation. No identity numbers, scans or
// telephone-based reset. Approval is bound to the exact loss and new ID.
export async function replacement(db,ref,subject,value,attest) {
  const rows=await readLog(db);
  const state=project(rows.map(r=>r.event));
  const lost=state.registration[subject]??'demo-original';
  const event=rows.findLast(r=>r.event[2]==='lost'&&r.event[3]===subject&&r.event[4]===lost);
  requireOK(event&&rows.every(r=>r.receipt)&&typeof attest==='function');
  const approval=await attest({ref,account:subject,registration:value,loss:event.event[1]});
  requireOK(approval?.channel==='in_person'&&approval.identity===true&&approval.entitlement===true&&
    approval.ref===ref&&approval.account===subject&&approval.registration===value&&approval.loss===event.event[1]);
  return record(db,ref,'replace',subject,value,rows.length);
}
async function record(db,ref,action,subject,value,expected) {
  const rows=await readLog(db);
  requireOK(expected===undefined||expected===rows.length);
  const event=[rows.length+1,ref,action,subject,value];
  const prior=rows.find(r=>r.event[1]===ref);
  if(prior) {
    requireOK(json(prior.event.slice(1))===json(event.slice(1)));
    return prior.event[0];
  }
  requireOK(action!=='replace'||rows.every(r=>r.receipt));
  project([...rows.map(r=>r.event),event]);
  await insert(db,event).run();
  return event[0];
}
// Read-only projection for a simulated decision. Pending restrictions apply
// locally, pending replacements never authorize a device.
export async function status(db,{account,registration,visit,document,staff}) {
  const rows=await readLog(db);
  const state=project(rows.map(r=>r.event));
  if(staff&&state.staff_off.some(([s])=>s===staff)) return 401;
  if(account&&(registration!==(state.registration[account]??'demo-original')||
    state.lost.some(([s,v])=>s===account&&v===registration))) return 401;
  if(state.intake.some(([s])=>s===visit)||state.stop.some(([s,v])=>s===account&&v===document)) return 404;
  return rows.length&&rows.every(r=>r.receipt)?200:503;
}

function objectKey(scope,seq) {
  requireOK(id(scope));
  return 'checkpoints/'+scope+'/'+String(seq).padStart(8,'0')+'/security_manifest.json';
}
async function payload(scope,events,previous,keyId) {
  requireOK(id(scope)&&id(keyId));
  return {version:1,scope,key_id:keyId,algorithm:'Ed25519',max_seq:events.length,
    previous_sha256:previous,state_sha256:await digest(json(project(events))),event:events.at(-1)};
}
async function readObject(bucket,key) {
  const file=await bucket.get(key);
  if(!file) return null;
  requireOK(file.size>0&&file.size<=4096);
  return file.text();
}
async function verify(text,expected,publicKey) {
  requireOK(!!text);
  const {manifest,signature}=JSON.parse(text);
  requireOK(json({manifest,signature})===text&&json(manifest)===json(expected));
  requireOK(typeof signature==='string'&&/^[a-f0-9]{128}$/.test(signature));
  const sig=Uint8Array.from(signature.match(/../g),b=>parseInt(b,16));
  requireOK(await crypto.subtle.verify('Ed25519',publicKey,sig,utf.encode(json(expected))));
  return digest(text);
}
// Idempotent after a lost reply. Never overwrite an existing checkpoint.
// This signer must only run on the trusted writer, never on a restored B.
export async function flush(db,bucket,scope,{privateKey,publicKey,keyId}) {
  const rows=await readLog(db),events=[];
  let previous=empty;
  for(const {event,receipt} of rows){
    events.push(event);
    const key=objectKey(scope,event[0]);
    const manifest=await payload(scope,events,previous,keyId);
    let text=await readObject(bucket,key);
    if(text===null) {
      requireOK(!receipt);
      const signature=hex(await crypto.subtle.sign('Ed25519',privateKey,utf.encode(json(manifest))));
      await bucket.put(key,json({manifest,signature}),{onlyIf:new Headers({'If-None-Match':'*'})});
      text=await readObject(bucket,key);
    }
    const hash=await verify(text,manifest,publicKey);
    if(receipt) requireOK(receipt===hash);
    else await ack(db,event[0],hash).run();
    previous=hash;
  }
  return anchor(db,scope);
}
// Called via an independently trusted, fresh source, never the restore target.
export async function anchor(source,scope) {
  const rows=await readLog(source);
  requireOK(id(scope)&&rows.length>0&&rows.every(r=>r.receipt));
  return {scope,max_seq:rows.length,digest:rows.at(-1).receipt};
}
export async function checkedChain(bucket,scope,head,trust) {
  requireOK(head.scope===scope&&Number.isInteger(head.max_seq)&&head.max_seq>=1&&head.max_seq<=20);
  let previous=empty;
  const events=[],result=[];
  for(let n=1;n<=head.max_seq;n++){
    const {publicKey,keyId}=trust.keyAt?trust.keyAt(n):trust;
    const text=await readObject(bucket,objectKey(scope,n));
    const event=JSON.parse(text)?.manifest?.event;
    requireOK(Array.isArray(event));
    events.push(event);
    const receipt=await verify(text,await payload(scope,events,previous,keyId),publicKey);
    result.push({event,receipt});
    previous=receipt;
  }
  requireOK(previous===head.digest);
  return result;
}
// Validate the entire chain and local prefix before writing. No merge of
// diverging histories. Stop both writers during recovery. No auto-promotion.
export async function recover(target,bucket,scope,readAnchor,trust,apply=false) {
  try {
    const head=await readAnchor();
    const records=await checkedChain(bucket,scope,head,trust);
    const local=await readLog(target);
    requireOK(local.length<=records.length&&local.every((r,i)=>json(r)===json(records[i])));
    requireOK(json(await readAnchor())===json(head));
    if(local.length<records.length) {
      requireOK(apply);
      await target.batch(records.slice(local.length).flatMap(({event,receipt})=>[
        insert(target,event),ack(target,event[0],receipt)]));
    }
    const readback=await readLog(target);
    requireOK(json(readback)===json(records)&&json(await readAnchor())===json(head));
    return {status:200,applied:records.length-local.length,seq:head.max_seq,state:project(readback.map(r=>r.event))};
  } catch {return {status:503};}
}

// Test-only helpers for a second, isolated scenario. The latest sequence comes
// from a trusted source independent of the database being restored.
export async function restrictionCandidate(bucket,head,keys,change) {
  requireOK(['lost','stop','intake','staff_off'].includes(change[1]));
  const chain=await checkedChain(bucket,head.scope,head,keys);
  const old=chain.find(r=>r.event[1]===change[0]);
  if(old) {
    requireOK(json(old.event.slice(1))===json(change));
    return {existing:old.event[0]};
  }
  const seq=head.max_seq+1;
  if(keys.keyAt)requireOK(keys.keyAt(seq).keyId===keys.keyId);
  const events=[...chain.map(r=>r.event),[seq,...change]];
  const manifest=await payload(head.scope,events,head.digest,keys.keyId);
  const signature=hex(await crypto.subtle.sign('Ed25519',keys.privateKey,utf.encode(json(manifest))));
  return {key:objectKey(head.scope,seq),text:json({manifest,signature}),seq};
}

export async function inspectNext(bucket,head,trust) {
  const key=objectKey(head.scope,head.max_seq+1);
  const text=await readObject(bucket,key);
  if(text===null) return null;
  const next={scope:head.scope,max_seq:head.max_seq+1,digest:await digest(text)};
  const records=await checkedChain(bucket,head.scope,next,trust);
  requireOK(records.at(-2)?.receipt===head.digest);
  return {next,change:records.at(-1).event.slice(1)};
}
