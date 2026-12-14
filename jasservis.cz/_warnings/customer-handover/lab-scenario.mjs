// Named run on two fresh disposable databases and a unique R2 prefix.
// No live bindings, secrets or customer data. Test only, keep A frozen during replay.
import {append,anchor,flush,recover,status,readLog} from './lab.mjs';

export const changes=[
  ['demo-loss','lost','demo-a','demo-original'],
  ['demo-phone','contact','demo-a','demo-new-contact'],
  ['demo-sale','transfer','demo-car','demo-new-owner'],
  ['demo-revoke','staff_off','demo-staff','demo-branch']
];
export async function exercise(a,b,bucket,scope,keys) {
  if((await readLog(a)).length||(await readLog(b)).length) throw Error('Vyžadovány dvě prázdné zkušební databáze.');
  const trust={publicKey:keys.publicKey,keyId:keys.keyId};
  const restore=apply=>recover(b,bucket,scope,()=>anchor(a,scope),trust,apply);
  await append(a,'demo-initial','contact','demo-a','demo-old-contact');
  await flush(a,bucket,scope,keys);
  if((await restore(true)).applied!==1) throw Error('Nelze připravit výchozí kopii.');
  // Four local restrictions go to the outbox. One drain still signs and
  // verifies all four individual objects, without rereading A after each.
  for(const event of changes) await append(a,...event);
  await flush(a,bucket,scope,keys);
  const offline=await restore(false),result=await restore(true),again=await restore(true);
  if(offline.status!==503||result.applied!==4||again.applied!==0||
    result.state.contact['demo-a']!=='demo-new-contact'||result.state.transfer['demo-car']!=='demo-new-owner'||
    await status(b,{account:'demo-a',registration:'demo-original'})!==401||
    await status(b,{staff:'demo-staff'})!==401) throw Error('Kontrola obnovy selhala.');
  return {before:offline.status,replayed:result.applied,after:result.status,repeated:again.applied};
}
