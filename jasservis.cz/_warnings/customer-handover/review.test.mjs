import {seedFiscal} from './fixture.test-kit.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {digest} from './session.mjs';
import {fixture} from './fixture.test-kit.mjs';
import {queueNotice,dispatchNotice,checkNotice} from './notice.mjs';
import {attestTransfer,registerVerified} from './intake.mjs';

async function sale(t){
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-14T12:00Z')});
  const f=await fixture();
  f.staff=await f.actor('staff');
  f.sql.exec(`
    INSERT INTO js_vehicle VALUES('sold','Test sale','888888');
    INSERT INTO js_visit VALUES ('old','w','sold','TEST-OLD',40000,'2026-11-30',NULL),
      ('later','w','sold','TEST-LATER',41000,'2026-12-06',NULL);
    INSERT INTO js_vehicle_role(role_id,workshop_id,vehicle_id,account_id,party_id,role,valid_from,valid_to,billing,service)
      VALUES ('old-owner','w','sold','a','old-party','owner','2025-01-01','2026-11-30',1,1),
        ('new-owner','w','sold','b','new-party','owner','2026-12-01',NULL,1,1);
    INSERT INTO js_source_review(source_key,visit_id,kind,party_id,issued_on,verified)
      VALUES('old-invoice','old','invoice','old-party','2026-12-03',1),
        ('new-invoice','later','invoice','new-party','2026-12-06',1),
        ('old-dsp','old','service',NULL,'2026-12-04',1),
        ('old-credit','old','credit','old-party','2026-12-12',1);
  `);
  f.sql.exec("UPDATE js_arrival SET decision='known',recorded_by='staff',recorded_at=1 WHERE visit_id='old'");
  f.sql.prepare("UPDATE js_source_review SET file_hash=? WHERE visit_id IN ('old','later')").run(await digest('%PDF-sample'));
  await seedFiscal(f.sql,f.DB);
  f.add=(recipient='a',sourceKey='old-invoice',kind='invoice',visitId='old')=>
    registerVerified(f.DB,f.env.DOCUMENTS,f.staff,{kind,visitId,sourceKey,label:'DEMO-SALE',
      bytes:new TextEncoder().encode('%PDF-sample'),recipientIds:[recipient].flat()});
  f.offer=async (person='a')=>{
    const cookie=await f.login('staff');
    const grant=f.sql.prepare('SELECT grant_id FROM js_grant WHERE account_id=?').get(person).grant_id;
    const params={op:'offer',grant,recipient:person,visit:'old',confirm:'yes',request:crypto.randomUUID()};
    return {cookie,params};
  };
  return f;
}

test('faktura vydaná po prodeji čeká u kupujícího na kontrolu, původní příjemce ji může obdržet',async t=>{
  const f=await sale(t);
  await assert.rejects(f.add('b'),/Čeká na kontrolu/);
  assert.equal(f.objects.size,0);
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM js_grant').get().n,0);
  assert.doesNotMatch(await (await f.call(await f.login('b'))).text(),/DEMO-SALE|TEST-OLD/);
  assert.doesNotMatch(await (await f.call(await f.login('other'))).text(),/DEMO-SALE|TEST-OLD/);
  assert.match(await (await f.call(await f.login('staff'))).text(),/Čeká na kontrolu/);
  f.staff=await f.actor('staff');await f.add('a');
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM js_import_hold').get().n,0);
  assert.equal(f.objects.size,1);
});
test('při stejném datu a voze musí souhlasit i skutečný odběratel',async t=>{
  const f=await sale(t);
  f.sql.exec("UPDATE js_vehicle_role SET valid_from='2026-01-01' WHERE role_id='new-owner'");
  await assert.rejects(f.add('b'),/Čeká na kontrolu/);
  await assert.rejects(f.add('b','old-credit','credit'),/Čeká na kontrolu/);
  assert.equal(f.objects.size,0);
});
test('řidič se schválením DSP nedostane fakturu ani dobropis firmy',async t=>{
  const f=await sale(t);
  f.sql.exec("UPDATE js_vehicle_role SET role='driver',billing=0,party_id='old-party',valid_from='2026-01-01' WHERE role_id='new-owner'");
  await assert.rejects(f.add('b'),/Čeká na kontrolu/);
  await assert.rejects(f.add('b','old-credit','credit'),/Čeká na kontrolu/);
  await f.add('b','old-dsp','service');
  assert.equal(f.sql.prepare('SELECT kind FROM js_available').get().kind,'service');
});
test('provozovatel bez práva k DSP, zakázka před převodem a cizí dílna se zastaví',async t=>{
  const f=await sale(t);
  await assert.rejects(f.add('b','old-dsp','service'));
  f.sql.exec("UPDATE js_vehicle_role SET service=0 WHERE role_id='old-owner'");
  await assert.rejects(f.add('a','old-dsp','service'));
  f.sql.exec("UPDATE js_vehicle_role SET workshop_id='w2' WHERE role_id='old-owner'");
  await assert.rejects(f.add('a'));
  assert.equal(f.objects.size,0);
});
test('chybějící schválení, rozpor zdroje, chybná návštěva nebo typ nepovolí import',async t=>{
  const f=await sale(t);
  await assert.rejects(f.add('a','missing'));
  await assert.rejects(f.add('a','old-invoice','service'));
  await assert.rejects(f.add('a','old-invoice','invoice','later'));
  f.sql.exec("UPDATE js_source_review SET verified=0 WHERE source_key='old-invoice'");
  await assert.rejects(f.add('a'),/Čeká na kontrolu/);
  assert.equal(f.objects.size,0);
});
test('při nesprávném druhém příjemci nevznikne částečná nabídka',async t=>{
  const f=await sale(t);await assert.rejects(f.add(['a','b']));
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM js_grant').get().n,0);
  assert.equal(f.objects.size,0);
});
test('oprava platnosti během nahrávání znemožní zařazení do nabídky',async t=>{
  const f=await sale(t),put=f.env.DOCUMENTS.put;
  f.env.DOCUMENTS.put=(key,bytes)=>{
    f.sql.exec("UPDATE js_vehicle_role SET valid_to='2026-11-29' WHERE role_id='old-owner'");
    return put(key,bytes);
  };
  await assert.rejects(f.add());
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM js_grant').get().n,0);
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM js_import_pending').get().n,1);
});
test('novější zakázka kupujícího projde, zpětná oprava vztahu odebere přístup',async t=>{
  const f=await sale(t);
  await f.add('b','new-invoice','invoice','later');
  const {cookie,params}=await f.offer('b');params.visit='later';
  const user=await f.login('b');
  assert.equal((await f.call(cookie,params)).status,303);
  assert.equal((await f.call(user,{op:'accept',visit:'later',grant:params.grant})).status,303);
  const target='?doc='+params.grant;
  assert.equal((await f.call(user,null,target)).status,200);
  f.sql.exec("UPDATE js_vehicle_role SET valid_from='2026-12-07' WHERE role_id='new-owner'");
  assert.equal((await f.call(user,null,target)).status,404);
  assert.doesNotMatch(await (await f.call(user)).text(),/DEMO-SALE/);
});

async function delivery(t) {
  const f=await sale(t);
  await f.add();
  const {cookie,params}=await f.offer();
  return {f,cookie,params,status:{op:'delivery',request:params.request}};
}

test('před doručením požadavku chybí potvrzení, opakování po zápisu nevytvoří druhé předání',async t=>{
  const {f,cookie,params,status}=await delivery(t);
  assert.equal((await f.call(cookie,status)).status,404);
  assert.equal((await f.call(cookie,params)).status,303);
  const receipt=await f.call(cookie,status);
  assert.deepEqual(await receipt.json(),{total:1,accepted:0,unavailable:0,notice:'off'});
  assert.equal((await f.call(cookie,params)).status,303);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_delivery').get().n,1);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_notice').get().n,1);
  assert.equal(f.sms.length,0);
});

test('padesát souběžných předání téhož výběru se stejným klíčem vytvoří jediný záznam',async t=>{
  const {f,cookie,params}=await delivery(t);
  const results=await Promise.all(Array.from({length:50},()=>f.call(cookie,params)));
  assert.ok(results.every(r=>r.status===303));
  assert.deepEqual(f.sql.prepare('SELECT action FROM js_event ORDER BY event_id').all().map(r=>r.action),
    ['arrival_checked','arrival_checked','arrival_checked','offered']);
  for (const table of ['js_delivery','js_notice'])
    assert.equal(f.sql.prepare('SELECT count(*) n FROM '+table).get().n,1);
});

test('stejný klíč nesmí změnit příjemce ani výběr, cizí dílna a zákazník nevidí výsledek',async t=>{
  const {f,cookie,params,status}=await delivery(t);
  await f.call(cookie,params);
  for(const patch of [{recipient:'b'},{grant:'different'},{visit:'later'},{request:crypto.randomUUID()}])
    assert.equal((await f.call(cookie,{...params,...patch})).status,409);
  assert.equal((await f.call(await f.login('other'),status)).status,404);
  assert.equal((await f.call(await f.login('a'),status)).status,403);
});

test('soubor i DSP lze zahrnout do jednoho předání a postupně sledovat převzetí',async t=>{
  const f=await sale(t);
  await f.add();await f.add('a','old-dsp','service');
  const {params,cookie}=await f.offer();
  const grants=f.sql.prepare("SELECT grant_id FROM js_grant").all().map(row=>row.grant_id);
  const {grant,...rest}=params;
  const post=()=>f.call(cookie,[...Object.entries(rest),...grants.map(g=>['grant',g])]);
  assert.equal((await post()).status,303);
  grants.reverse();assert.equal((await post()).status,303);
  const customer=await f.login('a');
  await f.call(customer,{op:'accept',visit:'old',grant:grants[0]});
  const state=()=>f.call(cookie,{op:'delivery',request:params.request}).then(r=>r.json());
  assert.deepEqual(await state(),{total:2,accepted:1,unavailable:0,notice:'off'});
  await f.call(cookie,{op:'withdraw',recipient:'a',visit:'old',grant:grants[1]});
  assert.deepEqual(await state(),{total:2,accepted:1,unavailable:1,notice:'off'});
  assert.equal((await post()).status,303);
  assert.equal((await f.call(customer,{op:'accept',visit:'old',grant:grants[1]})).status,409);
});

test('neurčitý výsledek upozornění nemění nabídku, opakování nevytváří další zprávu',async t=>{
  const {f,cookie,params,status}=await delivery(t);
  await f.call(cookie,params);
  f.sql.exec("UPDATE js_notice SET state='unknown'");
  assert.equal((await f.call(cookie,params)).status,303);
  assert.deepEqual(await (await f.call(cookie,status)).json(),{total:1,accepted:0,unavailable:0,notice:'unknown'});
  assert.equal(f.sql.prepare("SELECT count(*) n FROM js_notice").get().n,1);
});

test('selhání evidence vrátí předání i upozornění společně zpět',async t=>{
  const {f,cookie,params,status}=await delivery(t);
  f.sql.exec("CREATE TRIGGER broken BEFORE INSERT ON js_event BEGIN SELECT RAISE(ABORT,'test'); END;");
  assert.equal((await f.call(cookie,params)).status,503);
  assert.equal((await f.call(cookie,status)).status,404);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_notice').get().n,0);
  assert.equal(f.sql.prepare("SELECT offered_at FROM js_grant").get().offered_at,null);
  f.sql.exec('DROP TRIGGER broken');
  assert.equal((await f.call(cookie,params)).status,303);
});

test('evidence rozliší vydání k zobrazení a ke stažení, zamítnuté PDF nezapíše jako vydané',async t=>{
  const {f,cookie,params}=await delivery(t);
  const a=await f.login('a'),b=await f.login('b'),url='?doc='+params.grant;
  await f.call(cookie,params);
  await f.call(a,{op:'accept',visit:'old',grant:params.grant});
  assert.equal((await f.call(b,null,url)).status,404);
  assert.equal((await f.call(a,null,url)).status,200);
  assert.equal((await f.call(a,null,url+'&download=1')).status,200);
  const log=f.sql.prepare('SELECT * FROM js_event ORDER BY event_id').all();
  assert.deepEqual(log.map(r=>r.action),['arrival_checked','arrival_checked','arrival_checked','offered','accepted','pdf_inline_authorized','pdf_download_authorized']);
  assert.ok(log.slice(3).every(r=>r.target_id===params.grant));
  assert.doesNotMatch(JSON.stringify(log),/TEST-OLD|DEMO-SALE|old-party|888888/);
});

test('jiné PDF pod správným číslem zůstane bez předání i bez zápisu do úložiště',async t=>{
  const f=await sale(t);
  await assert.rejects(registerVerified(f.DB,f.env.DOCUMENTS,f.staff,{kind:'invoice',label:'Záměna',
    sourceKey:'old-invoice',visitId:'old',recipientIds:['a'],bytes:new TextEncoder().encode('%PDF-changed')}),/Čeká na kontrolu/);
  assert.equal(f.objects.size,0);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_import_hold').get().n,1);
});
test('doklad datovaný před servisním úkonem nebo do budoucna vyžaduje kontrolu',async t=>{
  const f=await sale(t);
  for (const date of ['2026-11-29','2026-12-15']){
    f.sql.prepare("UPDATE js_source_review SET issued_on=? WHERE source_key='old-invoice'").run(date);
    await assert.rejects(f.add(),/Čeká na kontrolu/);
  }
  assert.equal(f.objects.size,0);
});

async function sameDay(t) {
  const f=await sale(t);
  f.sql.exec("UPDATE js_vehicle_role SET valid_from='2026-11-30' WHERE role_id='new-owner'");
  const order={checked:true,sourceKey:'old-invoice',kind:'invoice',fileHash:await digest('%PDF-sample'),
    vehicleId:'sold',visitId:'old',visitLabel:'TEST-OLD',partyId:'old-party',accountId:'a',
    roleId:'old-owner',completedOn:'2026-11-30',issuedOn:'2026-12-03'};
  return {f,order};
}

test('přepis v den opravy zastaví předání oběma vlastníkům až do ověření zakázky',async t=>{
  const {f,order}=await sameDay(t);
  for (const recipient of ['a','b']) await assert.rejects(f.add(recipient),/Čeká na kontrolu/);
  assert.equal(f.objects.size,0);
  assert.match(await (await f.call(await f.login('staff'))).text(),/více vlastníků/);
  f.staff=await f.actor('staff');
  await assert.rejects(attestTransfer(f.DB,f.staff,{...order,roleId:'new-owner',accountId:'b',partyId:'new-party'}));
  await attestTransfer(f.DB,f.staff,order);
  await assert.rejects(f.add('b'));
  await f.add();
  assert.equal(f.sql.prepare("SELECT account_id FROM js_available").get().account_id,'a');
  assert.equal(f.objects.size,1);
});

test('potvrzení zakázky neprojde pro jinou dílnu, starou relaci ani změněný dokument',async t=>{
  const {f,order}=await sameDay(t);
  await assert.rejects(attestTransfer(f.DB,await f.actor('other'),order));
  await f.login('staff');
  await assert.rejects(attestTransfer(f.DB,f.staff,order));
  const live=await f.actor('staff');
  for(const patch of [{checked:false},{fileHash:'x'},{visitLabel:'TEST-NEW'},{vehicleId:'car'},{partyId:'new-party'}])
    await assert.rejects(attestTransfer(f.DB,live,{...order,...patch}));
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM js_transfer_review').get().n,0);
});

test('schválení překryvu se nepřenáší na DSP ani na jiného příjemce',async t=>{
  const {f,order}=await sameDay(t);
  await attestTransfer(f.DB,f.staff,order);
  for(const recipient of ['a','b']) await assert.rejects(f.add(recipient,'old-dsp','service'));
  await attestTransfer(f.DB,f.staff,{...order,kind:'service',sourceKey:'old-dsp',issuedOn:'2026-12-04'});
  await assert.rejects(f.add('b','old-dsp','service'));
  await f.add('a','old-dsp','service');
  assert.equal(f.sql.prepare('SELECT account_id FROM js_available').get().account_id,'a');
});

test('později zjištěný překryv vlastníků zabrání dalšímu otevření PDF',async t=>{
  const {f,cookie,params}=await delivery(t);
  const a=await f.login('a');
  await f.call(cookie,params);
  await f.call(a,{op:'accept',visit:'old',grant:params.grant});
  assert.equal((await f.call(a,null,'?doc='+params.grant)).status,200);
  f.sql.exec("UPDATE js_vehicle_role SET valid_from='2026-11-30' WHERE role_id='new-owner'");
  assert.equal((await f.call(a,null,'?doc='+params.grant)).status,404);
  assert.match(await (await f.call(cookie)).text(),/Přístup dotčeného příjemce byl pozastaven/);
  assert.doesNotMatch(await (await f.call(await f.login('other'))).text(),/TEST-OLD|DEMO-SALE/);
});

async function correct(t){
  const {f,cookie,params}=await delivery(t);
  const a=await f.login('a'),b=await f.login('b');
  f.sql.exec("UPDATE js_source_review SET original_source='old-invoice' WHERE source_key='old-credit'");
  await f.call(cookie,params);
  f.staff=await f.actor('staff');
  const credit=(who='a')=>f.add(who,'old-credit','credit');
  const take=async()=>assert.equal((await f.call(a,{op:'accept',visit:'old',grant:params.grant})).status,303);
  return {f,params,a,b,credit,take};
}

test('dobropis po prodeji u původní faktury, kupující nemá přístup ani přes přímý odkaz',async t=>{
  const {f,params,a,b,credit,take}=await correct(t);
  await assert.rejects(credit());
  await take();
  await assert.rejects(credit('b'));
  const doc=await credit();
  const grant=f.sql.prepare("SELECT grant_id FROM js_grant WHERE document_id=?").get(doc).grant_id;
  assert.equal((await f.call(await f.login('staff'),{...params,grant,request:crypto.randomUUID()})).status,303);
  assert.equal((await f.call(a,{op:'accept',visit:'old',grant})).status,303);
  assert.match(await (await f.call(a)).text(),/Faktura · DEMO-SALE[\s\S]+Dobropis · DEMO-SALE[\s\S]+K faktuře DEMO-SALE/);
  assert.doesNotMatch(await (await f.call(b)).text(),/DEMO-SALE|TEST-OLD/);
  assert.equal((await f.call(b,null,'?doc='+grant)).status,404);
  assert.equal((await f.call(a,null,'?doc='+grant)).status,200);
  f.sql.prepare("UPDATE js_grant SET revoked_at=?,revoked_by='staff' WHERE grant_id=?").run(Date.now(),params.grant);
  assert.equal((await f.call(a,null,'?doc='+grant)).status,404);
  assert.doesNotMatch(await (await f.call(a)).text(),/DEMO-SALE/);
});

test('chybná vazba, odběratel, datum či pozastavená originální faktura blokují dobropis',async t=>{
  const {f,credit,take}=await correct(t);
  await take();
  for(const value of [null,'old-dsp','new-invoice']) {
    f.sql.prepare("UPDATE js_source_review SET original_source=? WHERE source_key='old-credit'").run(value);
    await assert.rejects(credit());
  }
  f.sql.exec("UPDATE js_source_review SET original_source='old-invoice',party_id='new-party' WHERE source_key='old-credit'");
  await assert.rejects(credit());
  f.sql.exec("UPDATE js_source_review SET party_id='old-party',issued_on='2026-12-02' WHERE source_key='old-credit'");
  await assert.rejects(credit());
  f.sql.exec("UPDATE js_source_review SET issued_on='2026-12-12' WHERE source_key='old-credit'; UPDATE js_source_review SET verified=0 WHERE source_key='old-invoice'");
  await assert.rejects(credit());
  assert.equal(f.objects.size,1);
  assert.match(await (await f.call(await f.login('staff'))).text(),/vazbu na původní fakturu/);
});

test('samotné zastupování stejné firmy nedává právo k dobropisu',async t=>{
  const {f,credit,take}=await correct(t);
  await take();
  f.sql.exec("UPDATE js_vehicle_role SET valid_from='2026-01-01',role='payer',party_id='old-party' WHERE role_id='new-owner'");
  await assert.rejects(credit('b'));
  await credit('a');
});

test('změna původní faktury během ukládání dobropisu zruší zápis oprávnění',async t=>{
  const {f,credit,take}=await correct(t);
  await take();
  const put=f.env.DOCUMENTS.put;
  f.env.DOCUMENTS.put=(key,bytes)=>{
    f.sql.exec("UPDATE js_source_review SET original_source=NULL WHERE source_key='old-credit'");
    return put(key,bytes);
  };
  await assert.rejects(credit());
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM js_grant').get().n,1);
});

test('nová relace bez paměti prvního PC vidí odesílatele a výsledek, nové ID nezopakuje předání',async t=>{
  const {f,cookie,params}=await delivery(t);
  await f.call(cookie,params); // discard response
  const pc2=await f.login('staff');
  const read=async()=> (await f.call(pc2)).text();
  const html=await read();
  assert.match(html,/Čeká na převzetí/);
  assert.match(html,/Předání · [^<]+13:00 · Dílna/);
  assert.doesNotMatch(html,/Předat vybrané dokumenty/);
  assert.equal((await f.call(pc2,{...params,request:crypto.randomUUID()})).status,409);
  t.mock.timers.tick(60000);
  const customer=await f.login('a');
  await f.call(customer,{op:'accept',visit:'old',grant:params.grant});
  assert.match(await read(),/Převzato[^<]+13:01[\s\S]*Předání · [^<]+13:00/);
  assert.doesNotMatch(await (await f.call(customer)).text(),/Předání ·|Dílna/);
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM js_delivery').get().n,1);
});

async function notice(t) {
  const {f,cookie,params,status}=await delivery(t);
  const key=params.request;
  await f.call(cookie,params);
  f.sql.prepare("UPDATE js_activation SET activated_at=? WHERE account_id='a'").run(Date.now());
  const state=async()=> (await (await f.call(cookie,status)).json()).notice;
  return {f,cookie,params,key,state};
}

test('bez aktivace a při vypnutých zprávách se upozornění neodesílá',async t=>{
  const {f,key,state}=await notice(t);
  let calls=0;
  const gateway={send(){calls++;}};
  await dispatchNotice(f.DB,key,gateway);
  f.sql.exec('UPDATE js_activation SET activated_at=NULL');
  assert.equal(await queueNotice(f.DB,key),null);
  assert.equal(await state(),'off');
  assert.equal(calls,0);
  assert.equal(f.sms.length,0);
});

test('504 po přijetí u brány, bez opakování i po pěti minutách, pozdější potvrzení',async t=>{
  const {f,cookie,params,key,state}=await notice(t);
  const sent=[];
  const gateway={async send(row){sent.push(row);throw new Error('HTTP 504');},
    async status(messageId){return {messageId,state:'confirmed'};}};
  const item=await queueNotice(f.DB,key);
  await dispatchNotice(f.DB,key,gateway);
  assert.equal(await state(),'unknown');
  assert.match(await (await f.call(cookie)).text(),/Stav SMS neověřen/);
  assert.doesNotMatch(await (await f.call(await f.login('a'))).text(),/Stav SMS neověřen/);
  t.mock.timers.tick(301000);
  await f.call(cookie,params);
  assert.equal(await queueNotice(f.DB,key),null);
  await dispatchNotice(f.DB,key,gateway);
  assert.equal(sent.length,1);
  assert.equal(sent[0].messageId,item.message_id);
  assert.equal(sent[0].contact,'test-a');
  assert.doesNotMatch(sent[0].text,/TEST-OLD|888888|http|Kč|DEMO-SALE/);
  assert.equal(await state(),'unknown');
  await checkNotice(f.DB,key,gateway);
  assert.equal(await state(),'confirmed');
  assert.match(await (await f.call(cookie)).text(),/potvrdila doručení SMS/);
  assert.equal(sent.length,1);
});

test('50 pokusů o zařazení a odeslání spustí simulátor jen jednou, přijetí není doručení',async t=>{
  const {f,key,state}=await notice(t);
  let count=0;
  const gateway={send({messageId}){count++;return {messageId,state:'submitted'};}};
  const attempts=await Promise.all(Array.from({length:50},()=>queueNotice(f.DB,key)));
  assert.equal(attempts.filter(Boolean).length,1);
  await Promise.all(Array.from({length:50},()=>dispatchNotice(f.DB,key,gateway)));
  assert.equal(count,1);
  assert.equal(await state(),'submitted');
  await checkNotice(f.DB,key,{status(){return {messageId:'other',state:'confirmed'};}});
  await checkNotice(f.DB,key,{status(){throw new Error('timeout');}});
  assert.equal(await state(),'submitted');
  await checkNotice(f.DB,key,{status(messageId){return {messageId,state:'failed'};}});
  assert.equal(await state(),'failed');
  await dispatchNotice(f.DB,key,gateway);
  assert.equal(count,1);
});

test('po změně kontaktu, převzetí, ztrátě oprávnění nebo odvolání neodejde čekající SMS',async t=>{
  const {f,key,state}=await notice(t);
  let count=0;
  for (const change of ["UPDATE js_activation SET contact_ref='changed'",
    "UPDATE js_grant SET accepted_at=offered_at","UPDATE js_vehicle_role SET billing=0",
    "UPDATE js_grant SET revoked_at=offered_at,revoked_by='staff'"]){
    f.sql.exec('SAVEPOINT beforeChange');
    await queueNotice(f.DB,key);
    f.sql.exec(change);
    await dispatchNotice(f.DB,key,{send(){count++;}});
    assert.equal(await state(),'cancelled');
    f.sql.exec('ROLLBACK TO beforeChange; RELEASE beforeChange');
  }
  assert.equal(count,0);
});

test('opožděná odpověď o přijetí nezruší potvrzené doručení',async t=>{
  const {f,key,state}=await notice(t);
  await queueNotice(f.DB,key);
  let finish;
  const pending=dispatchNotice(f.DB,key,{send({messageId}){
    return new Promise(resolve=>{finish=()=>resolve({messageId,state:'submitted'});});
  }});
  await Promise.resolve();
  await checkNotice(f.DB,key,{status(messageId){return {messageId,state:'confirmed'};}});
  finish();
  await pending;
  assert.equal(await state(),'confirmed');
});
