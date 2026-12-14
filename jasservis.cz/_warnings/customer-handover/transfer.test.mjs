import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.test-kit.mjs';
import {digest} from './session.mjs';
import {prepareTransfer,registerVerified} from './intake.mjs';

async function setup(t,end='2026-10-11'){
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-14T12:00Z')});
  const f=await fixture();
  f.sql.prepare("UPDATE js_vehicle_role SET valid_to=? WHERE role_id='a1'").run(end);
  f.sql.exec(`UPDATE js_vehicle_role SET role='owner',party_id='buyer',valid_from='2026-10-12' WHERE role_id='b1';
    UPDATE js_source_review SET party_id='buyer' WHERE source_key='invoice'`);
  const order={checked:true,sourceKey:'invoice',kind:'invoice',visitId:'v',visitLabel:'TEST-01',
    vehicleId:'car',accountId:'b',partyId:'buyer',roleId:'b1',completedOn:'2026-10-12',
    issuedOn:'2026-10-12',fileHash:await digest('%PDF-fixture')};
  const add=async(patch={})=>registerVerified(f.DB,f.env.DOCUMENTS,await f.actor('staff'),{
    kind:'invoice',sourceKey:'invoice',visitId:'v',label:'INV-TEST',recipientIds:['b'],
    bytes:new TextEncoder().encode('%PDF-fixture'),...patch});
  const prepare=async(patch={})=>prepareTransfer(f.DB,await f.actor('staff'),{...order,...patch});
  return {...f,order,add,prepare};
}

async function screen(t) {
  const f=await setup(t);
  await assert.rejects(f.add(),/Čeká na kontrolu/);
  const key=await f.prepare();
  const staff=await f.login('staff');
  const review={op:'review-transfer',case:key};
  const page=await (await f.call(staff,review)).text();
  const hidden=Object.fromEntries(Array.from(page.matchAll(/type="hidden" name="([^"]+)" value="([^"]+)"/g),m=>[m[1],m[2]]));
  assert.equal(hidden.op,'confirm-transfer');
  const form={...hidden,confirm:'yes',workOrder:'TEST-01'};
  return {...f,staff,review,form};
}

for (const end of ['2026-10-11','2026-10-01']) {
  test('první den nového vlastníka zastaví fakturu i DSP po skončení vztahu '+end,async t=>{
    const f=await setup(t,end);
    await assert.rejects(f.add(),/Čeká na kontrolu/);
    await assert.rejects(f.add({kind:'service',sourceKey:'service'}),/Čeká na kontrolu/);
    assert.equal(f.objects.size,0);
    const page=await (await f.call(await f.login('staff'))).text();
    assert.match(page,/první den nového vlastníka/);
    assert.doesNotMatch(page,/review-transfer|Předat vybrané dokumenty/);
    assert.equal(f.sql.prepare('SELECT count(*) n FROM js_grant').get().n,0);
  });
}

test('samostatné datum převodu zastaví i případ bez předchozího vlastníka ve stejné dílně',async t=>{
  const f=await setup(t);
  f.sql.exec("DELETE FROM js_vehicle_role WHERE role_id='a1'; INSERT INTO js_transfer_day VALUES('w','car','2026-10-12')");
  await assert.rejects(f.add(),/Čeká na kontrolu/);
  assert.match(await (await f.call(await f.login('staff'))).text(),/nahlášený převod vozu/);
});
test('jiná dílna, jiný vůz, stejný subjekt nebo pozdější zakázka nezastaví správnou fakturu',async t=>{
  const f=await setup(t);
  f.sql.exec(`UPDATE js_vehicle_role SET party_id='buyer' WHERE role_id='a1';
    INSERT INTO js_transfer_day VALUES('w2','car','2026-10-12'),('w','car2','2026-10-12'),('w','car','2026-10-11')`);
  await f.add();
  assert.equal(f.objects.size,1);
});

test('potvrzení se zapíše jednou, samostatný import a předání stále vyžadují kontrolu',async t=>{
  const f=await screen(t);
  const results=await Promise.all(Array.from({length:10},()=>f.call(f.staff,f.form)));
  assert.equal(results.filter(r=>r.status===303).length,1);
  assert.equal(results.filter(r=>r.status===409).length,9);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM js_event WHERE action='transfer_checked' AND actor_id='staff'").get().n,1);
  const html=await (await f.call(f.staff)).text();
  assert.match(html,/Kontrola potvrzena/);
  assert.doesNotMatch(html,/review-transfer|Předat vybrané dokumenty/);
  assert.equal(f.objects.size,0);
  const b=await f.login('b');
  assert.doesNotMatch(await (await f.call(b)).text(),/INV-TEST|TEST-01/);
  await f.add();
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_import_hold').get().n,0);
  assert.doesNotMatch(await (await f.call(b)).text(),/INV-TEST/);
  const grant=f.sql.prepare('SELECT grant_id FROM js_grant').get().grant_id;
  assert.equal((await f.call(await f.login('staff'),{op:'offer',grant,visit:'v',recipient:'b',confirm:'yes'})).status,303);
  assert.equal((await f.call(b,{op:'accept',visit:'v',grant})).status,303);
  assert.equal((await f.call(b,null,'?doc='+grant)).status,200);
  assert.equal((await f.call(await f.login('a'),null,'?doc='+grant)).status,404);
  f.sql.exec(`UPDATE js_vehicle_role SET valid_to='2026-12-01' WHERE role_id='b1';
    INSERT INTO js_vehicle_role(role_id,workshop_id,vehicle_id,account_id,party_id,role,valid_from,billing,service)
      VALUES('owner3','w','car','a','third','owner','2026-12-02',1,1)`);
  assert.equal((await f.call(b,null,'?doc='+grant)).status,200);
});
test('rozpracovanou kontrolu nemůže potvrdit zákazník ani jiná dílna',async t=>{
  const f=await screen(t);
  for (const [who,expected] of [['a',403],['b',403],['other',409]]) {
    const cookie=await f.login(who);
    assert.equal((await f.call(cookie,f.review)).status,expected);
    assert.equal((await f.call(cookie,f.form)).status,expected);
    assert.doesNotMatch(await (await f.call(cookie)).text(),/INV-TEST|TEST-01|review-transfer/);
  }
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_transfer_review').get().n,0);
});
test('neshodné číslo, změna výběru, chybějící potvrzení a pozdní souhlas nic neschválí',async t=>{
  const f=await screen(t);
  for (const patch of [{workOrder:'OTHER'},{confirm:''},{recipient:'a'},{proof:'f'.repeat(64)},{until:Date.now()+600000}])
    assert.ok([400,409].includes((await f.call(f.staff,{...f.form,...patch})).status));
  t.mock.timers.tick(300000);
  assert.equal((await f.call(f.staff,f.form)).status,409);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_transfer_review').get().n,0);
});
test('nové přihlášení účetní nemůže potvrdit formulář ze starého počítače',async t=>{
  const f=await screen(t);
  const fresh=await f.login('staff');
  assert.equal((await f.call(f.staff,f.form)).status,401);
  assert.equal((await f.call(fresh,f.form)).status,409);
});
test('změna údajů příjemce po otevření kontroly vyžaduje novou kontrolu',async t=>{
  const f=await screen(t);
  f.sql.exec("UPDATE js_person SET label='Nové označení' WHERE person_id='b'");
  assert.equal((await f.call(f.staff,f.form)).status,409);
  assert.match(await (await f.call(f.staff,f.review)).text(),/Nové označení/);
});
test('změna vlastníků před potvrzením znemožní použít starou kontrolu',async t=>{
  const f=await screen(t);
  f.sql.exec("UPDATE js_vehicle_role SET valid_to='2026-10-12' WHERE role_id='a1'");
  assert.equal((await f.call(f.staff,f.form)).status,409);
  assert.doesNotMatch(await (await f.call(f.staff)).text(),/review-transfer/);
});
test('odmítnutý cizí soubor nebo nesprávný účet nedostane tlačítko k potvrzení',async t=>{
  const f=await setup(t);
  await f.prepare();
  for (const patch of [{bytes:new TextEncoder().encode('%PDF-other')},{recipientIds:['a']},{kind:'service'}]){
    await assert.rejects(f.add(patch));
    assert.doesNotMatch(await (await f.call(await f.login('staff'))).text(),/review-transfer/);
  }
});
test('při chybě zápisu do evidence nevznikne potvrzení ani oprávnění',async t=>{
  const f=await screen(t);
  f.sql.exec("CREATE TRIGGER broken BEFORE INSERT ON js_event BEGIN SELECT RAISE(ABORT,'test'); END");
  assert.equal((await f.call(f.staff,f.form)).status,503);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_transfer_review').get().n,0);
  await assert.rejects(f.add(),/Čeká na kontrolu/);
  assert.equal(f.objects.size,0);
});
test('změna dokladu po potvrzení vyžaduje nové podklady a nové posouzení',async t=>{
  const f=await screen(t);
  assert.equal((await f.call(f.staff,f.form)).status,303);
  f.sql.prepare("UPDATE js_source_review SET file_hash=? WHERE source_key='invoice'").run(await digest('%PDF-new'));
  await assert.rejects(f.add({bytes:new TextEncoder().encode('%PDF-new')}),/Čeká na kontrolu/);
  assert.doesNotMatch(await (await f.call(await f.login('staff'))).text(),/Kontrola potvrzena|review-transfer/);
});

test('pozdě nahlášený převod skryje převzatý doklad a nedovolí jeho obnovení předimportním formulářem',async t=>{
  const f=await setup(t);
  f.sql.exec("DELETE FROM js_vehicle_role WHERE role_id='a1'");
  await f.add();
  const customer=await f.login('b'),staff=await f.login('staff');
  const grant=f.sql.prepare('SELECT grant_id FROM js_grant').get().grant_id;
  assert.equal((await f.call(staff,{op:'offer',grant,visit:'v',recipient:'b',confirm:'yes'})).status,303);
  assert.equal((await f.call(customer,{op:'accept',visit:'v',grant})).status,303);
  assert.equal((await f.call(customer,null,'?doc='+grant)).status,200);
  f.sql.exec("INSERT INTO js_transfer_day VALUES('w','car','2026-10-12')");
  const key=await f.prepare(),fresh=await f.login('staff');
  assert.equal((await f.call(customer,null,'?doc='+grant+'&download=1')).status,404);
  assert.doesNotMatch(await (await f.call(customer)).text(),/INV-TEST/);
  const office=await (await f.call(fresh)).text();
  assert.match(office,/Přístup dotčeného příjemce byl pozastaven/);
  assert.doesNotMatch(office,/review-transfer/);
  assert.equal((await f.call(fresh,{op:'review-transfer',case:key})).status,409);
});
