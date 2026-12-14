// Disposable demo. This in-memory witness is not durable, a real notification
// channel or a replacement for a separately administered audit service.
import {restrictionCandidate,inspectNext,recover} from './lab.mjs';
import {digest} from './session.mjs';
const utf=new TextEncoder();
const json=JSON.stringify;
const check=ok=>{if(!ok) throw Error('Neověřená změna. Obnova zůstává uzavřená.');};
const id=x=>typeof x==='string'&&/^demo-[a-z0-9-]{1,60}$/.test(x);
export async function issueNotice(scope,change,actor,privateKey,at=Date.now()) {
  const body=['emergency-v1',scope,change,actor,at];
  const signature=Array.from(new Uint8Array(await crypto.subtle.sign('Ed25519',privateKey,utf.encode(json(body)))));
  return {body,signature};
}
export function testWitness(initial,publicKey) {
  let tip=structuredClone(initial);
  const notices=new Map(),pending=new Set();
  return {
    async receive(input){
      const {body,signature}=structuredClone(input);
      const [version,scope,change,actor,at]=body;
      check(body.length===5&&version==='emergency-v1'&&scope===tip.scope&&id(actor)&&
        Number.isSafeInteger(at)&&at>0&&Array.isArray(change)&&change.length===4&&
        ['lost','intake','stop','staff_off'].includes(change[1])&&[change[0],change[2],change[3]].every(id));
      check(await crypto.subtle.verify('Ed25519',publicKey,new Uint8Array(signature),utf.encode(json(body))));
      const hash=await digest(json(body));
      const prior=notices.get(change[0]);
      if(prior) check(prior.hash===hash);
      else {
        notices.set(change[0],{body,signature,hash});
        pending.add(change[0]);
      }
      return hash;
    },
    current(){return structuredClone(tip);},
    ready(){check(!pending.size);return structuredClone(tip);},
    waiting(){return Array.from(pending,k=>structuredClone(notices.get(k).body[2]));},
    // Atomic in the single test isolate. A real authority must provide
    // transactional compare-and-swap and authenticated callers.
    advance(old,entry){
      if(json(old)!==json(tip)) return false;
      const {next,change}=entry;
      check(next.scope===tip.scope&&next.max_seq===tip.max_seq+1&&pending.has(change[0]));
      check(json(notices.get(change[0]).body[2])===json(change));
      pending.delete(change[0]);tip=structuredClone(next);
      return true;
    }
  };
}

// A lost response is ambiguous. Read and verify the actual winner, never
// advance on the basis of an HTTP status, ETag, key name or object listing.
export async function settle(bucket,witness,keys) {
  for(let n=0;n<20;n++){
    const head=witness.current(),waiting=witness.waiting();
    if(!waiting.length) return witness.ready();
    const candidate=
      await restrictionCandidate(bucket,head,keys,waiting[0]);
    check(!candidate.existing);
    const existing=await inspectNext(bucket,head,keys);
    if(!existing){
      try {await bucket.put(candidate.key,candidate.text,{onlyIf:new Headers({'If-None-Match':'*'})});}
      catch { /* a locked object or lost acknowledgement must be verified */ }
    }
    const winner=existing??await inspectNext(bucket,head,keys);
    check(winner);
    witness.advance(head,winner);
  }
  return witness.ready();
}
export async function restoreWithWitness(b,bucket,scope,witness,trust) {
  return recover(b,bucket,scope,async()=>{
    const head=await witness.ready();
    check(head.scope===scope);
    // Anything beyond the confirmed tip requires investigation. Walk cursors
    // forward, including pages shorter than the requested limit.
    const prefix='checkpoints/'+scope+'/';
    let cursor,count=0,pages=0;
    do{
      check(++pages<=25);
      const page=await bucket.list({prefix,limit:10,...(cursor?{cursor}:{})});
      for(const row of page.objects){
        check(row.key===prefix+String(++count).padStart(8,'0')+'/security_manifest.json');
      }
      check(typeof page.truncated==='boolean'&&(!page.truncated||!!page.cursor));
      cursor=page.truncated?page.cursor:null;
    }while(cursor);
    check(count===head.max_seq&&json(head)===json(await witness.ready()));
    return head;
  },trust,true);
}

// Both candidates start from the same five confirmed records. Neither reads A.
// Exercise the same conditional write in two async tasks. A bucket lock might
// surface an exception instead of a failed precondition. Report what happened.
export async function compete(bucket,witness,keys) {
  const head=witness.current(),changes=witness.waiting();
  check(changes.length===2);
  const batch=await Promise.all(changes.map(c=>restrictionCandidate(bucket,head,keys,c)));
  check(batch[0].key&&batch[0].key===batch[1].key);
  const outcomes=await Promise.all(batch.map(async c=>{
    try {
      const row=await bucket.put(c.key,c.text,{onlyIf:new Headers({'If-None-Match':'*'})});
      return row===null?'null':'created';
    } catch {return 'error';}
  }));
  check(outcomes.filter(x=>x==='created').length===1);
  const winner=await inspectNext(bucket,head,keys);
  check(winner&&json(winner.change)===json(changes[outcomes.indexOf('created')]));
  check(witness.advance(head,winner));
  const final=await settle(bucket,witness,keys);
  check(final.max_seq===head.max_seq+2);
  return {outcomes,seq:final.max_seq};
}

export async function raceAfterLoss(b,bucket,head,keys) {
  const signer=await crypto.subtle.generateKey('Ed25519',false,['sign','verify']);
  const witness=testWitness(head,signer.publicKey);
  const trust={keyId:keys.keyId,publicKey:keys.publicKey};
  for(const event of [['demo-dispute','intake','demo-visit','demo-office'],
    ['demo-closure','stop','demo-b','demo-invoice']]){
    await witness.receive(await issueNotice(head.scope,event,'demo-office',signer.privateKey));
  }
  const race=await compete(bucket,witness,keys);
  const restored=await restoreWithWitness(b,bucket,head.scope,witness,trust);
  check(restored.status===200&&restored.seq===7&&restored.state.intake.length===1&&restored.state.stop.length===1);
  return {...race,applied:restored.applied};
}
