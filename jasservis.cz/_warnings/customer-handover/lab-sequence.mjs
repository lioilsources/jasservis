// Synthetic SQLite-backed coordinator. No route, secrets or production data.
// All state transitions are synchronous, never hold a transaction over R2 I/O.
import {anchor,restrictionCandidate,inspectNext,readLog} from './lab.mjs';
import {digest} from './session.mjs';
import {exercise} from './lab-scenario.mjs';
import {restoreWithWitness} from './lab-witness.mjs';
const json=JSON.stringify;
const check=ok=>{if(!ok)throw Error('Zkouška zastavena. Ponechte uzavřeno.');};
const id=x=>typeof x==='string'&&/^demo-[a-z0-9-]{1,60}$/.test(x);
const same=(a,b)=>json(a)===json(b);
const validate=c=>check(Array.isArray(c)&&c.length===4&&[c[0],c[2],c[3]].every(id)&&
  ['lost','intake','stop','staff_off'].includes(c[1]));

export function coordinator(storage,bucket,vault){
  const exec=(...args)=>storage.sql.exec(...args).toArray();
  exec('CREATE TABLE IF NOT EXISTS demo_coord (slot INTEGER PRIMARY KEY CHECK(slot=1), body TEXT NOT NULL)');
  const read=()=>{
    const [row]=exec('SELECT body FROM demo_coord WHERE slot=1');
    check(row);
    return JSON.parse(row.body);
  };
  const update=fn=>storage.transactionSync(()=>{
    const state=read(),result=fn(state);
    exec('UPDATE demo_coord SET body=? WHERE slot=1',json(state));
    return result;
  });
  return {
    // Bootstrap only under trusted control BEFORE losing A. Never on restart.
    init(head){
      check(id(head.scope)&&head.max_seq===5&&/^[a-f0-9]{64}$/.test(head.digest));
      exec('INSERT INTO demo_coord VALUES (1,?)',json({head,queue:[],done:[]}));
    },
    ready(){
      const state=read();
      check(!state.queue.length);
      return state.head;
    },
    // Offline repair only. No replacement of divergent or pending state.
    async repair(trust){
      const start=this.ready();
      const verified=await vault.repair(bucket,start,trust);
      return update(s=>{
        check(!s.queue.length&&same(s.head,start)&&same(vault.tip(),verified.head));
        s.done.push(...verified.jobs);
        s.head=verified.head;
        return s.head;
      });
    },
    enqueue(change){
      validate(change);
      return update(s=>{
        const old=[...s.queue,...s.done].find(e=>e.change[0]===change[0]);
        if(old){check(same(old.change,change));return old.seq;}
        const seq=s.head.max_seq+s.queue.length+1;
        check(seq<=20);
        s.queue.push({seq,change});
        return seq;
      });
    },
    async step(keys){
      const {head,queue:[job]}=read();
      if(!job)return head;
      check(job.seq===head.max_seq+1);
      if(vault)check(vault.canAppend(head,job.seq));
      const c=await restrictionCandidate(bucket,head,keys,job.change);
      check(c.seq===job.seq);
      const fingerprint=await digest(c.text);
      // A retry can only attempt the exact same signed bytes for this slot.
      const reserved=update(s=>{
        if(!same(s.head,head))return false;
        const current=s.queue[0];
        check(same(current.change,job.change)&&(!current.hash||current.hash===fingerprint));
        current.hash=fingerprint;
        return true;
      });
      if(!reserved)return read().head;
      try{await bucket.put(c.key,c.text,{onlyIf:new Headers({'If-None-Match':'*'})});}
      catch{/* timeout or locked object: only verified readback can commit */}
      const winner=await inspectNext(bucket,head,keys);
      check(winner&&winner.next.digest===fingerprint&&same(winner.change,job.change));
      if(vault)await vault.confirm(head,winner.next,c.text);
      return update(s=>{
        if(!same(s.head,head))return s.head;
        check(s.queue[0].hash===fingerprint&&s.queue[0].seq===winner.next.max_seq);
        s.done.push(s.queue.shift());
        s.head=winner.next;
        return s.head;
      });
    }
  };
}

// A paper reference can locate the incident. It is not proof of persistence.
export function unconfirmed(){
  return {saved:false,code:'JS-'+crypto.randomUUID(),
    message:'Uložení nepotvrzeno. Zapište kód a omezení do provozního deníku a ihned kontaktujte vedoucího.'};
}
const enc=new TextEncoder();
export function statement(head,report){
  const {code,from,to,log,orders,changes}=report;
  check(/^JS-[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(code)&&
    Number.isSafeInteger(from)&&Number.isSafeInteger(to)&&from>0&&from<to&&id(log)&&id(orders));
  check(Array.isArray(changes)&&changes.length>0&&changes.length<=20);
  changes.forEach(validate);
  check(new Set(changes.map(c=>c[0])).size===changes.length);
  return enc.encode(json(['demo-review-v1',head,code,from,to,log,orders,changes]));
}
// Simulation of an exceptional recovery. The caller supplies independent,
// pinned approver keys and the incident expected by the disaster runbook.
// Rehearsal only. No login or switch of production traffic.
export async function reviewLoss(db,bucket,sequence,trust,incident,report,approvers,signatures){
  try{
    const head=await sequence.ready(),snapshot=structuredClone(report);
    signatures=structuredClone(signatures);
    check(snapshot.code===incident.code&&snapshot.from===incident.from&&snapshot.to===incident.to&&
      same(snapshot.changes,incident.changes));
    const bytes=statement(head,snapshot);
    const [admin,lead]=approvers;
    check(admin.role==='admin'&&lead.role==='lead'&&id(admin.id)&&id(lead.id)&&admin.id!==lead.id);
    const raw=async k=>Array.from(new Uint8Array(await crypto.subtle.exportKey('raw',k)));
    check(!same(await raw(admin.key),await raw(lead.key)));
    for(const [i,p] of [admin,lead].entries())
      check(await crypto.subtle.verify('Ed25519',p.key,signatures[i],bytes));
    const fixed={async ready(){const h=await sequence.ready();check(same(head,h));return h;}};
    const result=await restoreWithWitness(db,bucket,head.scope,fixed,trust);
    check(result.status===200);
    const rows=await readLog(db);
    check(snapshot.changes.every(c=>rows.some(r=>same(r.event.slice(1),c))));
    const evidence=json([Array.from(bytes),[admin.id,lead.id],signatures.map(s=>Array.from(s))]);
    const proof=await db.prepare(`INSERT INTO lab_review(code,evidence) VALUES(?,?)
      ON CONFLICT(code) DO NOTHING RETURNING code`).bind(snapshot.code,evidence).first();
    check(proof);
    await fixed.ready();
    return result;
  }catch{return {status:503};}
}

// Independent of runSyntheticRecovery. Requires its own empty pair of D1s.
// Keys never cross RPC. An interrupted rehearsal requires investigation.
export async function runCoordinated(a,b,bucket,scope,sequence){
  const pair=await crypto.subtle.generateKey('Ed25519',false,['sign','verify']);
  const keys={...pair,keyId:'demo-ephemeral'};
  const initial=await exercise(a,b,bucket,scope,keys);
  sequence.init(await anchor(a,scope));
  // No further reads from A.
  const numbers=await Promise.all([
    ['demo-phone-b','lost','demo-b','demo-original'],
    ['demo-dispute','intake','demo-visit','demo-office']
  ].map(async c=>sequence.enqueue(c)));
  const restore=()=>restoreWithWitness(b,bucket,scope,sequence,{publicKey:pair.publicKey,keyId:keys.keyId});
  const pending=(await restore()).status;
  check(pending===503&&same(numbers,[6,7]));
  await Promise.all([sequence.step(keys),sequence.step(keys)]);
  await sequence.step(keys);
  const final=await restore();
  check(final.status===200&&final.applied===2&&final.seq===7);
  return {scope,initial,pending,numbers,confirmed:final.seq,applied:final.applied};
}
