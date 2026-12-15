// Isolated recovery certificate, separate from ordinary checkpoint parsing.
// The trusted prefix, original archive head, reviewer keys and reconstructed
// restrictions must come from independently verified evidence, never from K1.
import {checkedChain,project} from './lab.mjs';
import {digest} from './session.mjs';
const check=ok=>{if(!ok)throw Error('Neprokázaný stav po ztrátě důvěry.');};
const json=JSON.stringify;
const encode=x=>new TextEncoder().encode(json(x));
const keyBytes=async key=>{
  check(key.type==='public'&&key.algorithm.name==='Ed25519');
  return Array.from(new Uint8Array(await crypto.subtle.exportKey('raw',key)));
};
const documentKey=m=>'recovery/'+m.scope+'/'+m.seq+'.json';
async function assessment(bucket,authority){
  const {head,base,incident,decisions,reviewed,scope}=structuredClone(await authority.evidence());
  const {first,second,admin,lead}=authority;
  check(reviewed===true&&/^demo-[a-z0-9-]+$/.test(incident)&&head.scope===scope&&base.scope===scope);
  check(Number.isSafeInteger(base.max_seq)&&base.max_seq>0&&base.max_seq<head.max_seq);
  check(admin.id&&lead.id&&admin.id!==lead.id&&admin.role==='admin'&&lead.role==='lead');
  check(first.keyId!==second.keyId&&/^demo-[a-z0-9-]+$/.test(second.keyId));
  const keys=await Promise.all([first,second,admin,lead].map(async p=>keyBytes(p.publicKey)));
  check(new Set(keys.map(json)).size===4);
  // A correct K1 signature proves only internal consistency of disputed bytes.
  const rows=await checkedChain(bucket,scope,head,{publicKey:first.publicKey,keyId:first.keyId});
  check(rows[base.max_seq-1].receipt===base.digest);
  const events=rows.slice(0,base.max_seq).map(r=>r.event);
  check(decisions.length===rows.length-events.length);
  for(const d of decisions){
    const row=rows[events.length];
    check(d.at===row.event[0]&&d.hash===row.receipt&&/^demo-[a-z0-9-]+$/.test(d.source));
    check(d.status==='confirmed'||d.status==='replaced');
    check((json(d.event)===json(row.event))===(d.status==='confirmed'));
    // No grants, contact replacements or permissions to relax a restriction.
    check(['lost','stop','staff_off','intake'].includes(d.event[2]));
    events.push(d.event);
  }
  const state=project(events);
  const manifest={kind:'recovery-v1',scope,incident,seq:head.max_seq+1,
    previous_sha256:head.digest,trusted_through:base.max_seq,trusted_sha256:base.digest,
    retired:first.keyId,signer:second.keyId,public_key:keys[1],admin:admin.id,lead:lead.id,
    decisions,state_sha256:await digest(json(state))};
  return {state,manifest};
}
export async function propose(bucket,authority){
  return (await assessment(bucket,authority)).manifest;
}
export async function signReview(manifest,privateKey){
  return Array.from(new Uint8Array(await crypto.subtle.sign('Ed25519',privateKey,encode(manifest))));
}
export async function certify(bucket,authority,proposal,signatures){
  const copy=structuredClone({manifest:proposal,signatures});
  const {manifest,state}=await assessment(bucket,authority);
  check(json(copy.manifest)===json(manifest)&&copy.signatures.length===3);
  for(const [i,p] of [authority.admin,authority.lead,authority.second].entries()){
    const sig=copy.signatures[i];
    check(Array.isArray(sig)&&sig.length===64&&sig.every(n=>Number.isInteger(n)&&n>=0&&n<=255));
    check(await crypto.subtle.verify('Ed25519',p.publicKey,Uint8Array.from(sig),encode(manifest)));
  }
  const key=documentKey(manifest),text=json(copy),hash=await digest(text);
  // The trusted witness pins the full signed certificate and rejects forks.
  await authority.reserve(manifest,hash);
  if(!await bucket.get(key)){
    try{await bucket.put(key,text,{onlyIf:new Headers({'If-None-Match':'*'})});}
    catch{/* Lost response: require the exact copy below. */}
  }
  check(await (await bucket.get(key))?.text()===text);
  check(json((await assessment(bucket,authority)).manifest)===json(manifest));
  check(await authority.confirm(manifest,hash)===true);
  // No unlock here. A separate verified recovery review remains mandatory.
  return {seq:manifest.seq,hash,state,locked:true};
}
