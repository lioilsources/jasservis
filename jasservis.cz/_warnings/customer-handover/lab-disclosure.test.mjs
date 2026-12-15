import {readFileSync} from 'node:fs';
import {setup} from './casework.test-kit.mjs';
import {recordProof,preview,issue,redeem} from './lab-disclosure.mjs';
import {authenticate,blockLostDevice} from './session.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {portal,sample,download,block,rangeOf} from './lab-portal.test-kit.mjs';
test('řidič pouze DSP, účetní pouze fakturu, údaje náhledu podle výslovného seznamu',async t=>{
  const {DB,sql,dsp,inv,driver,finance}=await sample(t);
  assert.equal(await preview(DB,driver,inv),null);
  assert.equal(await preview(DB,finance,dsp),null);
  assert.equal(await issue(DB,driver,inv),null);
  assert.equal(await issue(DB,finance,dsp),null);
  assert.deepEqual(await preview(DB,driver,dsp),{kind:'service',km:42350,date:'2026-10-12',canRequest:true});
  assert.deepEqual(await preview(DB,finance,inv),{kind:'invoice',km:42350,date:'2026-10-12',amountHeller:540000,canRequest:true});
  const proof=sql.prepare('SELECT * FROM demo_proof WHERE grant_id=?').get(inv);
  assert.deepEqual({...proof},{grant_id:inv,method:'contract',evidence_ref:'DEMO-SML-2026',checked_at:Date.now(),checked_by:'desk',revoked_at:null});
});
test('samotný ARES, firemní e-mail ani zakázka řidiče nedoloží převzetí faktury',async t=>{
  const {DB,reviewer,inv,finance,actor}=await sample(t,false);
  for(const method of ['ares','email','work_order'])
    await assert.rejects(recordProof(DB,reviewer,inv,method,'DEMO-TEST'));
  await assert.rejects(recordProof(DB,await actor('other'),inv,'contract','DEMO-TEST'));
  assert.equal(await preview(DB,finance,inv),null);
});
test('nové zařízení má omezený náhled, hranice 24 hodin platí pro registraci',async t=>{
  const {DB,sql,finance,inv}=await sample(t);
  sql.prepare("UPDATE demo_device SET registered_at=? WHERE account_id='b'").run(Date.now()-86400000+1);
  assert.equal((await preview(DB,finance,inv)).canRequest,false);
  assert.equal(await issue(DB,finance,inv),null);
  assert.equal(await redeem(DB,finance,inv,null),403);
  t.mock.timers.tick(1);
  assert.ok(await issue(DB,finance,inv));
});
test('povolení nelze přenést na jiné přihlášení či doklad, 10 souběžných pokusů má jediný úspěch',async t=>{
  const {DB,finance,inv,dsp,driver}=await sample(t);
  const ticket=await issue(DB,finance,inv);
  assert.equal(await redeem(DB,driver,inv,ticket),403);
  assert.equal(await redeem(DB,finance,dsp,ticket),403);
  const replies=await Promise.all(Array.from({length:10},()=>redeem(DB,finance,inv,ticket)));
  assert.equal(replies.filter(x=>x===200).length,1);
  assert.equal(replies.filter(x=>x===403).length,9);
});
for(const [reason,change] of [
  ['konec 30 sekund',(_,t)=>t.mock.timers.tick(30000)],
  ['odebrání pověření',f=>endMandate(f.DB,f.reviewer,'finance')],
  ['odvolání podkladu',f=>f.sql.exec('UPDATE demo_proof SET revoked_at=1')],
  ['rizikové zařízení',f=>f.sql.exec('UPDATE demo_device SET hold=1')],
  ['ztráta telefonu',f=>blockLostDevice(f.DB,'b',f.env.STOP_JOURNAL)],
  ['nové přihlášení',f=>f.login('b')],
  ['sporný převod',f=>f.sql.exec("INSERT INTO js_transfer_day VALUES('w','car','2026-10-12')")]
])test('zastavení před použitím jednorázového povolení · '+reason,async t=>{
  const f=await sample(t),key=await issue(f.DB,f.finance,f.inv);
  assert.ok(key);
  await change(f,t);
  assert.equal(await redeem(f.DB,f.finance,f.inv,key),403);
  if(reason==='sporný převod')assert.equal(await preview(f.DB,f.finance,f.inv),null);
});
test('ani po skončení dočasné blokace nelze použít starší povolení',async t=>{
  const f=await sample(t),key=await issue(f.DB,f.finance,f.inv);
  assert.ok(key);
  f.sql.exec("UPDATE demo_device SET hold=1 WHERE account_id='b'; UPDATE demo_device SET hold=0 WHERE account_id='b'");
  assert.equal(await redeem(f.DB,f.finance,f.inv,key),403);
  const next=await issue(f.DB,f.finance,f.inv);
  assert.equal(await redeem(f.DB,f.finance,f.inv,next),200);
});

async function rejected(reply,status=403){
  assert.equal(reply.status,status);
  assert.equal((await reply.arrayBuffer()).byteLength,0);
  assert.equal(reply.headers.get('X-Next-Ticket'),null);
  assert.match(reply.headers.get('Cache-Control'),/no-store/);
}
test('neplatný, cizí nebo prošlý lístek · žádné čtení ani tělo',async t=>{
  const f=await download(t);
  await rejected(await f.request('f'.repeat(64)));
  await rejected(await f.request(f.ticket,rangeOf(0),f.driver));
  t.mock.timers.tick(30000);
  await rejected(await f.request(f.ticket));
  assert.deepEqual(f.reads,[]);
});
test('více rozsahů, chybějící, neúplný, přeskakující nebo příliš velký rozsah · bez čtení',async t=>{
  const f=await download(t);
  for(const range of [null,'','bytes=-1','bytes=0-','bytes=0-65536','bytes=0-1,4-5','bytes=1-2'])
    await rejected(await f.request(f.ticket,range),416);
  for(const range of [rangeOf(1),'bytes=0-100'])await rejected(await f.request(f.ticket,range));
  assert.deepEqual(f.reads,[]);
});
test('souběžné použití jediného lístku · právě jeden blok',async t=>{
  const f=await download(t);
  const replies=await Promise.all(Array.from({length:10},()=>f.request(f.ticket)));
  assert.equal(replies.filter(x=>x.status===206).length,1);
  assert.equal(replies.filter(x=>x.status===403).length,9);
  await rejected(await f.request(f.ticket));
  assert.equal(f.reads.length,1);
});
test('blokace po třetím bloku · 196608 bajtů a čtvrtý dotaz bez čtení',async t=>{
  const f=await download(t),parts=[];
  let key=f.ticket;
  for(let i=0;i<3;i++){
    const r=await f.request(key,rangeOf(i));
    assert.equal(r.status,206);
    assert.equal(r.headers.get('Content-Range'),rangeOf(i).replace('=',' ')+'/2097152');
    parts.push(Buffer.from(await r.arrayBuffer()));
    key=r.headers.get('X-Next-Ticket');
    assert.match(key,/^[0-9a-f]{64}$/);
  }
  await blockLostDevice(f.DB,'b',f.env.STOP_JOURNAL);
  await rejected(await f.request(key,rangeOf(3)));
  const partial=Buffer.concat(parts);
  assert.equal(partial.length,196608);
  assert.deepEqual(partial.toString().match(/BLOK_\d\d/g),['BLOK_01','BLOK_02','BLOK_03']);
  assert.deepEqual(f.reads,[0,1,2].map(n=>({offset:n*block,length:block})));
});
test('pověření zanikne během čtení · jeden blok přečten, žádný vydán',async t=>{
  const f=await download(t);
  f.bucket.hook=()=>endMandate(f.DB,f.reviewer,'finance');
  await rejected(await f.request(f.ticket));
  assert.equal(f.reads.length,1);
});
test('jiné bajty téhož rozsahu · bez vydání a bez obnovení lístku',async t=>{
  const f=await download(t);
  f.pdf[77]^=1;
  await rejected(await f.request(f.ticket),503);
  await rejected(await f.request(f.ticket));
  assert.equal(f.reads.length,1);
});
test('poslední kratší část nedá další lístek',async t=>{
  const f=await download(t,block+17);
  const first=await f.request(f.ticket);
  const last=await f.request(first.headers.get('X-Next-Ticket'),'bytes=65536-65552');
  assert.equal(last.status,206);
  assert.equal(last.headers.get('X-Next-Ticket'),null);
  assert.equal((await last.arrayBuffer()).byteLength,17);
});
test('úplný přenos přes 32 navazujících lístků souhlasí bajt po bajtu',async t=>{
  const f=await download(t),parts=[];
  let key=f.ticket;
  for(let i=0;i<32;i++){
    const r=await f.request(key,rangeOf(i));
    assert.equal(r.status,206);
    parts.push(Buffer.from(await r.arrayBuffer()));
    key=r.headers.get('X-Next-Ticket');
  }
  assert.equal(key,null);
  assert.deepEqual(Buffer.concat(parts),f.pdf);
});

test('leasing a provozovatel mají samostatný podklad pouze k DSP této návštěvy',async t=>{
  const f=await setup(t);
  t.after(()=>f.sql.close());
  f.sql.exec(readFileSync(new URL('./lab-disclosure.sql',import.meta.url),'utf8'));
  f.sql.exec(`UPDATE js_vehicle_role SET billing=0,party_id='leasing' WHERE role_id='a1';
    UPDATE js_vehicle_role SET billing=0 WHERE role_id='b1';
    INSERT INTO demo_device VALUES('a',1,0),('b',1,0);
    INSERT INTO demo_scope VALUES
      ('a1','v','leasing','owner','DEMO-L',1,2000000000000),
      ('b1','v','test-party','operator','DEMO-P',1,2000000000000);`);
  const doc=await f.add({kind:'service',sourceKey:'service',recipientIds:['a','b']});
  for(const [who,ref] of [['a','DEMO-L'],['b','DEMO-P']]){
    const grant=await f.take(doc,who);
    await assert.rejects(recordProof(f.DB,f.reviewer,grant,'contract','DEMO-OTHER'));
    await recordProof(f.DB,f.reviewer,grant,'contract',ref);
    assert.equal((await preview(f.DB,await f.actor(who),grant)).kind,'service');
    await assert.rejects(f.add({recipientIds:[who]}));
  }
});
test('pověření řidiče platí jen na konkrétní zakázku i při shodě auta',async t=>{
  const f=await sample(t);
  f.sql.exec("UPDATE demo_scope SET visit_id='v2' WHERE purpose='driver'");
  assert.equal(await preview(f.DB,f.driver,f.dsp),null);
  assert.equal(await issue(f.DB,f.driver,f.dsp),null);
});
test('oprávnění k faktuře musí být právě platné a na stejného odběratele',async t=>{
  const f=await sample(t);
  for(const change of ["valid_from="+(Date.now()+1),"valid_from=1,valid_until="+Date.now(),
    "valid_until=2000000000000,party='other'"]){
    f.sql.exec("UPDATE demo_scope SET "+change+" WHERE purpose='finance'");
    assert.equal(await preview(f.DB,f.finance,f.inv),null);
  }
});
test('dobropis navázaný na fakturu jen pověřené účetní, po odvolání nikomu z dvojice',async t=>{
  const f=await sample(t);
  f.sql.exec("UPDATE js_source_review SET original_source='invoice' WHERE source_key='credit'");
  const grant=await f.take(await f.add({kind:'credit',sourceKey:'credit',recipientIds:['b']}),'b');
  await recordProof(f.DB,f.reviewer,grant,'contract','DEMO-SML-2026');
  assert.equal((await preview(f.DB,f.finance,grant)).kind,'credit');
  assert.equal(await preview(f.DB,f.driver,grant),null);
  await endMandate(f.DB,f.reviewer,'finance');
  assert.equal(await preview(f.DB,f.finance,grant),null);
});
test('neshoda otisku v povolení zastaví čtení před úložištěm',async t=>{
  const f=await download(t);
  f.sql.prepare('UPDATE demo_ticket SET expected_hash=?').run('f'.repeat(64));
  await rejected(await f.request(f.ticket));
  assert.equal(f.reads.length,0);
});

import worker from './worker.mjs';
import {endMandate,successor,mandateSeal} from './lab-disclosure.mjs';
import {witness,confirmEnds} from './lab-revocation.mjs';
import {runInNewContext} from 'node:vm';
test('bez nezávislého stavu nebo při výpadku služby zůstane vstup zavřený',async t=>{
  const {env,call}=await portal(t,false);
  await rejected(await call('preview'),503);
  delete env.RECOVERY;
  await rejected(await call('preview'),503);
});
test('havárie bez kódu · 3 účty, soukromé cesty a staré relace po otevření',async t=>{
  const {f,call,guard,unlock,start,login}=await portal(t);
  const {ticket}=await (await start()).json();
  const window=guard.close(100,200);
  const accounts=[f.a,f.b,f.staff];
  for(const cookie of accounts){
    for(const op of ['/predani/','/predani/aktivace/','/session/renew','/predani/?doc=old','preview','start','chunk'])
      await rejected(await call(op,{ticket,confirm:true,range:rangeOf(0)},cookie),503);
  }
  await unlock(window);
  for(const cookie of accounts)await rejected(await call('preview',{},cookie),401);
  f.b=await login('b');
  assert.equal((await call('preview')).status,200);
  await rejected(await call('chunk',{ticket,range:rangeOf(0)}));
  assert.equal(f.reads.length,0);
});
test('rozdílná epocha zálohy i opakované staré schválení uzavřou vydání',async t=>{
  const {f,call,guard,unlock}=await portal(t);
  f.sql.exec("UPDATE demo_epoch SET epoch='stale'");
  await rejected(await call('preview'),503);
  const old=guard.close(100,200);
  guard.close(100,200);
  await assert.rejects(unlock(old));
  await rejected(await call('preview'),503);
});
test('jeden podpis ani neúplné časové okno neodemknou soukromý vstup',async t=>{
  const {f,call,guard,sign,review,unlock}=await portal(t);
  const window=guard.close(100,200);
  await assert.rejects(guard.release(f.DB,review,(await sign(window)).slice(0,1)));
  await assert.rejects(unlock(guard.close(101,200)));
  await rejected(await call('preview'),503);
});
test('staré odkazy GET i POST vracejí 410 s prázdným tělem bez čtení',async t=>{
  const {f,env,call}=await portal(t);
  for(const url of ['/predani/?doc='+f.inv,'/predani/?download=1&doc='+f.inv,'/api/v1/document','/old.pdf']){
    await rejected(await call(url),410);
    await rejected(await worker.fetch(new Request(env.APP_ORIGIN+url,{headers:{Cookie:f.b}}),env),410);
  }
  assert.equal(f.reads.length,0);
});
test('pět současných zahájení · jediný lístek a žádné přeskočení na druhou část',async t=>{
  const {f,start,chunk}=await portal(t);
  const replies=await Promise.all(Array.from({length:5},start));
  assert.deepEqual(replies.map(r=>r.status).sort(),[200,403,403,403,403]);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM demo_ticket').get().n,1);
  const {ticket}=await replies.find(r=>r.ok).json();
  await rejected(await chunk(ticket,1));
  assert.equal(f.reads.length,0);
  const first=await chunk(ticket);
  assert.equal(first.status,200);
  assert.equal(first.headers.get('X-Next-Ticket'),null);
  const data=Buffer.from(await first.arrayBuffer());
  assert.deepEqual(data.subarray(0,block),f.pdf.subarray(0,block));
  assert.equal(data.length,block+64);
  await rejected(await chunk(ticket,1));
  assert.equal((await chunk(data.subarray(block).toString(),1)).status,200);
});
test('při pomalém čtení nelze vystavit nový lístek ani po uplynutí 30 sekund',async t=>{
  const {f,start,chunk}=await portal(t);
  const {ticket}=await (await start()).json();
  let nested;
  f.bucket.hook=async()=>{t.mock.timers.tick(30001);nested=await start();};
  await rejected(await chunk(ticket));
  await rejected(nested);
  assert.equal(f.reads.length,1);
  assert.equal((await start()).status,200);
});
test('zámek vyhlášený během přenosu potlačí vydání i již načtené části',async t=>{
  const {f,start,guard,chunk}=await portal(t);
  const {ticket}=await (await start()).json();
  f.bucket.hook=()=>guard.close(100,200);
  await rejected(await chunk(ticket),503);
  assert.equal(f.reads.length,1);
});
test('nové zařízení má jen náhled, sporný převod skryje i ten',async t=>{
  const {f,call,start,chunk}=await portal(t);
  const {ticket}=await (await start()).json();
  f.sql.prepare('UPDATE demo_device SET registered_at=?').run(Date.now());
  const html=await (await call('preview')).text();
  assert.match(html,/Faktura/);
  assert.doesNotMatch(html,/Stáhnout|<script|INVOICE-F1|test-party|000001/);
  await rejected(await start());
  await rejected(await chunk(ticket));
  f.sql.exec("INSERT INTO js_transfer_day VALUES('w','car','2026-10-12')");
  await rejected(await call('preview'),404);
  await rejected(await start());
  assert.equal(f.reads.length,0);
});
test('obsluha tlačítka nic nečte před potvrzením, poté správně složí 32 částí',async t=>{
  const {f,call}=await portal(t);
  const html=await (await call('preview')).text();
  const script=html.match(/<script nonce="[^"]+">([\s\S]+?)<\/script>/)[1];
  let accepted=false,blob,clicks=0;
  const button={},output={};
  runInNewContext(script,{TextDecoder,Blob,confirm:()=>accepted,
    document:{querySelector:q=>q==='button'?button:output,createElement:()=>({click(){clicks++;}})},
    fetch:(path,r)=>call(path,JSON.parse(r.body)),setTimeout:()=>{},
    URL:{createObjectURL:b=>{blob=b;return 'blob:test';}}});
  await rejected(await call('start'));
  await button.onclick();
  assert.equal(f.reads.length,0);
  accepted=true;await button.onclick();
  assert.equal(f.reads.length,32);
  assert.equal(clicks,1);
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()),f.pdf);
});

async function fleet(t){
  const f=await setup(t);
  t.after(()=>f.sql.close());
  f.sql.exec(readFileSync(new URL('./lab-disclosure.sql',import.meta.url),'utf8'));
  f.sql.exec(`INSERT INTO js_company VALUES('w','test-party');
    INSERT INTO js_mandate VALUES('first','w','test-party','b',NULL);
    UPDATE js_vehicle_role SET role='driver',billing=0 WHERE role_id='a1';
    UPDATE js_vehicle_role SET service=0 WHERE role_id='b1';
    INSERT INTO js_person(person_id,label,role) VALUES
      ('lease','L','customer'),('op','P','customer'),('next','F2','customer');
    INSERT INTO js_vehicle_role(role_id,workshop_id,vehicle_id,account_id,party_id,role,valid_from,billing,service)
      VALUES ('l1','w','car','lease','leasing','owner','2020-01-01',0,1),
      ('p1','w','car','op','test-party','payer','2020-01-01',0,1),
      ('n1','w','car','next','test-party','payer','2020-01-01',1,0);
    INSERT INTO demo_scope VALUES
      ('a1','v','test-party','driver','DEMO-ZL',1,2000000000000),
      ('l1','v','leasing','owner','DEMO-LEASE',1,2000000000000),
      ('p1','v','test-party','operator','DEMO-OP',1,2000000000000),
      ('b1','v','test-party','finance','DEMO-FIRST',1,2000000000000);
    INSERT INTO demo_device VALUES('a',1,0),('b',1,0),('op',1,0),('lease',1,0),('next',1,0);
    UPDATE js_source_review SET original_source='invoice' WHERE source_key='credit';`);
  for(const who of ['lease','op','next'])f[who]=await f.login(who);
  const technical=['a','lease','op'];
  const doc=await f.add({kind:'service',sourceKey:'service',recipientIds:technical});
  const grants={};
  for(const [who,ref] of [['a','DEMO-ZL'],['lease','DEMO-LEASE'],['op','DEMO-OP']]){
    grants[who]=await f.take(doc,who);
    await recordProof(f.DB,f.reviewer,grants[who],who==='a'?'work_order':'contract',ref);
  }
  const inv=await f.add({recipientIds:['b']});
  grants.b=await f.take(inv,'b');
  grants.credit=await f.take(await f.add({kind:'credit',sourceKey:'credit',recipientIds:['b']}),'b');
  for(const key of ['b','credit'])await recordProof(f.DB,f.reviewer,grants[key],'register_and_identity','DEMO-FIRST');
  const actors={};
  for(const who of [...technical,'b','next'])
    actors[who]=await authenticate(f.DB,new Request(f.env.APP_ORIGIN,{headers:{Cookie:f[who]}}));
  const view=(who,g)=>preview(f.DB,actors[who],grants[g]);
  return {f,view,technical,actors,grants,inv};
}
test('čtyři účty v jedné zakázce · úplná matice pěti přidělení',async t=>{
  const {view,technical,grants}=await fleet(t);
  for(const who of [...technical,'b'])for(const kind of Object.keys(grants)){
    const allowed=who===kind||(who==='b'&&kind==='credit');
    assert.equal(!!await view(who,kind),allowed,who+' / '+kind);
  }
});
test('nová účetní má nový souhlas a jiné ID, návrat původní osoby staré granty neoživí',async t=>{
  const {f,view,grants,actors,inv}=await fleet(t);
  const ticket=await issue(f.DB,actors.b,grants.b);
  const old=await mandateSeal(f.DB);
  assert.equal(await endMandate(f.DB,f.reviewer,'first'),true);
  assert.notEqual(await mandateSeal(f.DB),old);
  assert.equal(await redeem(f.DB,actors.b,grants.b,ticket),403);
  f.sql.exec(`INSERT INTO js_mandate VALUES ('second','w','test-party','next',NULL),
        ('new-first','w','test-party','b',NULL);
    INSERT INTO demo_scope VALUES('n1','v','test-party','finance','DEMO-NEXT',1,2000000000000);`);
  assert.equal(await successor(f.DB,f.reviewer,grants.b,'second','DEMO-WRONG'),null);
  assert.equal(await successor(f.DB,f.reviewer,grants.b,'second','DEMO-NEXT'),null);
  const remote=await witness(t);
  await confirmEnds(f.DB,remote,remote.key);
  const fresh=await successor(f.DB,f.reviewer,grants.b,'second','DEMO-NEXT');
  assert.ok(fresh&&fresh!==grants.b);
  assert.equal(await f.take(inv,'next'),fresh);
  assert.equal(await preview(f.DB,actors.next,fresh),null);
  await recordProof(f.DB,f.reviewer,fresh,'register_and_identity','DEMO-NEXT');
  assert.equal((await preview(f.DB,actors.next,fresh)).kind,'invoice');
  for(const k of ['b','credit'])assert.equal(await view('b',k),null);
  assert.equal(await view('next','b'),null);
  assert.equal(await view('next','credit'),null);
  assert.equal((await view('op','op')).kind,'service');
  assert.equal(f.sql.prepare("SELECT count(*) n FROM js_event WHERE action='revoked'").get().n,2);
});
test('ukončené pověření a přidělení nelze přepsat ani znovu vložit pod starým ID',async t=>{
  const {f}=await fleet(t);
  assert.equal(await endMandate(f.DB,await f.actor('other'),'first'),false);
  assert.equal(await endMandate(f.DB,f.reviewer,'first'),true);
  for(const sql of ["UPDATE js_mandate SET ended_at=NULL","DELETE FROM js_mandate",
    "INSERT OR REPLACE INTO js_mandate VALUES('first','w','test-party','b',NULL)",
    "UPDATE js_grant SET revoked_by=NULL,revoked_at=NULL WHERE account_id='b'",
    "INSERT OR REPLACE INTO js_grant SELECT * FROM js_grant WHERE account_id='b'"])
    assert.throws(()=>f.sql.exec(sql),/fixed/);
});
test('rozpor místní kopie a vnějšího otisku pověření vyžaduje uzavření',async t=>{
  const {f,call,env,guard,unlock,login,review}=await portal(t);
  const staff=await f.actor('desk');
  assert.equal(await endMandate(f.DB,staff,'finance'),true);
  await rejected(await call('preview'),503);
  const seal=await mandateSeal(f.DB);
  env.MANDATES=await witness(t);
  await confirmEnds(f.DB,env.MANDATES,env.MANDATES.key);
  await rejected(await call('preview'),503);
  review.mandates=seal;
  await unlock(guard.close(100,200));
  f.b=await login('b');
  await rejected(await call('preview'),404);
});

test('přehrání staré relace včetně původní epochy po otevření nestačí',async t=>{
  const {f,guard,unlock,call,login}=await portal(t);
  const old=f.sql.prepare("SELECT * FROM js_session WHERE person_id='b'").get();
  const epoch=f.sql.prepare('SELECT epoch FROM demo_login WHERE token_hash=?').get(old.token_hash).epoch;
  await unlock(guard.close(100,200));
  f.sql.prepare('INSERT INTO js_session VALUES(?,?,?,?)').run(old.person_id,old.token_hash,old.verified_at,old.expires_at);
  f.sql.prepare('INSERT INTO demo_login VALUES(?,?)').run(old.token_hash,epoch);
  await rejected(await call('preview'),401);
  f.b=await login('b');
  assert.equal((await call('preview')).status,200);
});
test('pět souběžných žádostí o různé doklady jednoho účtu sdílí stejné omezení',async t=>{
  const {f,grants,actors}=await fleet(t);
  const requests=await Promise.all(['credit','b','b','credit','b'].map(g=>issue(f.DB,actors.b,grants[g])));
  assert.equal(requests.filter(Boolean).length,1);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM demo_ticket').get().n,1);
  assert.ok(await issue(f.DB,actors.a,grants.a));
});
test('při nedořešeném přenosu pozdější pokus začíná od nuly, starý lístek zůstane odmítnut',async t=>{
  const {f,start,chunk}=await portal(t);
  const {ticket}=await (await start()).json();
  const first=await chunk(ticket);
  const old=Buffer.from(await first.arrayBuffer()).subarray(block).toString();
  await rejected(await start());
  t.mock.timers.tick(30001);
  const fresh=await (await start()).json();
  await rejected(await chunk(old,1));
  await rejected(await chunk(fresh.ticket,1));
  assert.equal((await chunk(fresh.ticket,0)).status,200);
  assert.deepEqual(f.reads.map(r=>r.offset),[0,0]);
});

test('pátý blok pozdržen 20 s · po 5 s nahrazen, žádná data ani lístek ze staré žádosti',async t=>{
  const {f,call,start,chunk}=await portal(t);
  const old=await (await start()).json();
  let ticket=old.ticket;
  for(let i=0;i<4;i++){
    const response=await chunk(ticket,i,old.transfer);
    assert.equal(response.status,200);
    ticket=Buffer.from(await response.arrayBuffer()).subarray(block).toString();
  }
  let resume,entered;
  const waiting=new Promise(r=>entered=r);
  f.bucket.hook=()=>new Promise(r=>{resume=r;entered();});
  const delayed=chunk(ticket,4,old.transfer);
  await waiting;
  t.mock.timers.tick(5000);
  assert.ok((await (await call('preview')).text()).includes(old.transfer));
  const attempts=await Promise.all(Array.from({length:5},()=>call('start',{confirm:true,replace:old.transfer})));
  assert.deepEqual(attempts.map(x=>x.status).sort(),[200,403,403,403,403]);
  const fresh=await attempts.find(x=>x.ok).json();
  assert.notEqual(fresh.transfer,old.transfer);
  delete f.bucket.hook;
  const first=await chunk(fresh.ticket,0,fresh.transfer);
  assert.equal(first.status,200);
  const next=Buffer.from(await first.arrayBuffer()).subarray(block).toString();
  t.mock.timers.tick(15000);
  resume();
  await rejected(await delayed);
  await rejected(await chunk(ticket,4,old.transfer));
  await rejected(await chunk(next,1,old.transfer));
  assert.equal((await chunk(next,1,fresh.transfer)).status,200);
  assert.deepEqual(f.reads.map(r=>r.offset/block),[0,1,2,3,4,0,1]);
});
test('už vydaný následující lístek po restartu nelze použít',async t=>{
  const {start,call,chunk,f}=await portal(t);
  const old=await (await start()).json();
  const ticket=Buffer.from(await (await chunk(old.ticket)).arrayBuffer()).subarray(block).toString();
  const fresh=await (await call('start',{confirm:true,replace:old.transfer})).json();
  for(const id of [old.transfer,fresh.transfer])await rejected(await chunk(ticket,1,id));
  assert.equal(f.reads.length,1);
});
test('při dosažení lhůty 15 s nelze vydat přečtená data',async t=>{
  const {start,chunk,f}=await portal(t);
  const old=await (await start()).json();
  f.bucket.hook=()=>t.mock.timers.tick(15000);
  await rejected(await chunk(old.ticket));
  assert.equal((await start()).status,200);
});
test('bez správného ID přenosu nelze získat část ani nahradit cizí přenos',async t=>{
  const {start,call,chunk,f}=await portal(t);
  const old=await (await start()).json();
  await rejected(await call('chunk',{ticket:old.ticket,range:rangeOf(0)}));
  await rejected(await call('start',{confirm:true,replace:crypto.randomUUID()}));
  await rejected(await call('start',{confirm:true,replace:old.transfer,grant:f.dsp},f.a));
  assert.equal(f.reads.length,0);
  assert.equal((await chunk(old.ticket)).status,200);
});
test('opuštěný zámek po pádu procesu lze nahradit z nového náhledu',async t=>{
  const {start,call,chunk,f}=await portal(t);
  const old=await (await start()).json();
  f.sql.prepare('UPDATE demo_ticket SET busy=1,lease_until=?').run(Date.now()+15000);
  t.mock.timers.tick(60000);
  assert.ok((await (await call('preview')).text()).includes(old.transfer));
  const fresh=await (await call('start',{confirm:true,replace:old.transfer})).json();
  await rejected(await chunk(old.ticket,0,old.transfer));
  assert.equal((await chunk(fresh.ticket)).status,200);
});
test('nahrazení během poslední kontroly po výměně lístku potlačí starou odpověď',async t=>{
  const {start,call,chunk,f,env}=await portal(t);
  const old=await (await start()).json();
  const live=env.HISTORY;
  let fresh;
  env.HISTORY={async current(){
    if(f.reads.length){
      env.HISTORY=live;
      fresh=await (await call('start',{confirm:true,replace:old.transfer})).json();
    }
    return live.current();
  }};
  await rejected(await chunk(old.ticket));
  assert.equal((await chunk(fresh.ticket,0,fresh.transfer)).status,200);
});
test('prošlý opuštěný zámek jiného dokumentu nepřekáží novému přenosu',async t=>{
  const {f,actors,grants}=await fleet(t);
  assert.ok(await issue(f.DB,actors.b,grants.credit));
  f.sql.prepare('UPDATE demo_ticket SET busy=1,lease_until=?').run(Date.now()+15000);
  assert.equal(await issue(f.DB,actors.b,grants.b),null);
  t.mock.timers.tick(15000);
  assert.ok(await issue(f.DB,actors.b,grants.b));
  assert.equal(f.sql.prepare('SELECT grant_id FROM demo_ticket').get().grant_id,grants.b);
});
test('po pádu v páté části obsluha v obnoveném náhledu dokončí nový přenos od nuly',async t=>{
  const {f,call,start,chunk}=await portal(t);
  const old=await (await start()).json();
  let ticket=old.ticket;
  for(let i=0;i<4;i++)ticket=Buffer.from(await (await chunk(ticket,i)).arrayBuffer()).subarray(block).toString();
  f.sql.prepare("UPDATE demo_ticket SET busy=1,lease_until=?").run(Date.now()+15000);
  t.mock.timers.tick(5000);
  const html=await (await call('preview')).text();
  const script=html.match(/<script nonce="[^"]+">([\s\S]+?)<\/script>/)[1];
  let msg,blob;
  const button={},output={};
  runInNewContext(script,{TextDecoder,Blob,confirm:q=>{msg=q;return true;},
    document:{querySelector:q=>q==='button'?button:output,createElement:()=>({click(){}})},
    fetch:(path,r)=>call(path,JSON.parse(r.body)),setTimeout:()=>{},
    URL:{createObjectURL:b=>{blob=b;return 'blob:test';}}});
  await button.onclick();
  assert.match(msg,/začít znovu/);
  assert.equal(f.reads[4].offset,0);
  assert.equal(f.reads.length,36);
  assert.deepEqual(Buffer.from(await blob.arrayBuffer()),f.pdf);
  await rejected(await chunk(ticket,4,old.transfer));
});
