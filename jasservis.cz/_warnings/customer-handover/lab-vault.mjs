// A separate local SQLite file simulates a trusted, independently administered
// archive. No network service or production trust root is provisioned here.
import {checkedChain} from './lab.mjs';
import {restoreWithWitness} from './lab-witness.mjs';
import {digest} from './session.mjs';
const check=ok=>{if(!ok)throw Error('Neshoda nezávislé kopie.');};
const equal=(a,b)=>a.scope===b.scope&&a.max_seq===b.max_seq&&a.digest===b.digest;
const object=(scope,n)=>'checkpoints/'+scope+'/'+String(n).padStart(8,'0')+'/security_manifest.json';

// Never select the trusted verifier by reading an untrusted key_id.
export function keySchedule(rows){
  const list=rows.map(({from,keyId,publicKey})=>({from,keyId,publicKey}));
  check(list.length&&list[0].from===1&&new Set(list.map(r=>r.keyId)).size===list.length);
  for(const [i,r] of list.entries())check(Number.isSafeInteger(r.from)&&r.from<=20&&
    (!i||r.from>list[i-1].from)&&r.publicKey?.type==='public'&&r.publicKey.algorithm.name==='Ed25519');
  return n=>({...list.findLast(r=>r.from<=n)});
}
export function archive(sql,scope,trust){
  sql.exec(`CREATE TABLE IF NOT EXISTS copies(
    n INTEGER PRIMARY KEY, digest TEXT NOT NULL, content TEXT NOT NULL);
    CREATE TRIGGER IF NOT EXISTS keep BEFORE DELETE ON copies BEGIN SELECT RAISE(ABORT,'fixed'); END;
    CREATE TRIGGER IF NOT EXISTS fixed BEFORE UPDATE ON copies BEGIN SELECT RAISE(ABORT,'fixed'); END;
    CREATE TRIGGER IF NOT EXISTS continuous BEFORE INSERT ON copies
      WHEN NEW.n<>(SELECT coalesce(max(n),0)+1 FROM copies) BEGIN SELECT RAISE(ABORT,'gap'); END;`);
  const tip=()=>{
    const row=sql.prepare('SELECT n,digest FROM copies ORDER BY n DESC LIMIT 1').get();
    check(row);
    return {scope,max_seq:row.n,digest:row.digest};
  };
  const existing=n=>sql.prepare('SELECT digest,content FROM copies WHERE n=?').get(n);
  const write=sql.prepare('INSERT INTO copies VALUES(?,?,?)');
  const source=(extra=null)=>({async get(key){
    const n=Number(key.split('/')[2]);
    check(key===object(scope,n));
    const data=extra?.n===n?extra.content:existing(n)?.content;
    return data?{size:data.length,text:()=>data}:null;
  }});
  return {
    tip,
    async seed(bucket,head){
      check(!existing(1)&&head.max_seq===5);
      const records=await checkedChain(bucket,scope,head,trust);
      const copies=[];
      for(const {event:[n],receipt} of records){
        const text=await (await bucket.get(object(scope,n))).text();
        check(await digest(text)===receipt);
        copies.push([n,receipt,text]);
      }
      sql.exec('BEGIN IMMEDIATE');
      try{for(const r of copies)write.run(...r);sql.exec('COMMIT');}
      catch(e){sql.exec('ROLLBACK');throw e;}
    },
    canAppend(head,n){
      const last=tip();
      return equal(head,last)||(head.scope===scope&&last.max_seq===n&&n===head.max_seq+1&&
        existing(head.max_seq)?.digest===head.digest);
    },
    async confirm(head,next,content){
      const n=next.max_seq;
      check(n===head.max_seq+1&&this.canAppend(head,n));
      await checkedChain(source({n,content}),scope,next,trust);
      const current=tip();
      if(equal(current,next))return;
      check(equal(current,head));
      write.run(n,next.digest,content);
    },
    async repair(bucket,head,registry){
      const goal=tip();
      check(head.scope===scope&&head.max_seq<=goal.max_seq&&existing(head.max_seq)?.digest===head.digest);
      const records=await checkedChain(source(),scope,goal,trust);
      await checkedChain(bucket,scope,head,registry);
      const jobs=[];
      for(const {event,receipt} of records.slice(head.max_seq)){
        const n=event[0],key=object(scope,n),text=existing(n).content;
        check(await digest(text)===receipt);
        if(!await bucket.get(key)){
          try{await bucket.put(key,text,{onlyIf:new Headers({'If-None-Match':'*'})});}
          catch{/* verify the actual contents below */}
        }
        check(await (await bucket.get(key)).text()===text);
        jobs.push({change:event.slice(1),hash:receipt,seq:n});
      }
      await checkedChain(bucket,scope,goal,registry);
      check(equal(tip(),goal));
      return {head:goal,jobs};
    }
  };
}
export function restoreAnchored(db,bucket,sequence,vault,scope,trust){
  return restoreWithWitness(db,bucket,scope,{async ready(){
    const local=await sequence.ready(),outside=await vault.tip();
    check(equal(local,outside));
    return local;
  }},trust);
}
