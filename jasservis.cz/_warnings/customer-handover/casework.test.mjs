import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.test-kit.mjs';
import {digest} from './session.mjs';
import {registerVerified,prepareTransfer,attestTransfer,correctRecipient} from './intake.mjs';

async function setup(t) {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-14T12:00Z')});
  const f=await fixture();
  f.sql.exec(`INSERT INTO js_person(person_id,label,role,workshop_id) VALUES
    ('lead','Vedoucí','staff','w'),('desk','Příjem','staff','w');
    INSERT INTO js_supervisor VALUES ('lead','w'),('staff','w')`);
  for (const who of ['staff','lead','desk','a','b','other']) f[who]=await f.login(who);
  f.reviewer=await f.actor('desk');
  f.html=async cookie=>(await f.call(cookie)).text();
  f.form=async(cookie,op)=>{
    const html=await f.html(cookie);
    const form=[...html.matchAll(/<form[^>]*>([\s\S]*?)<\/form>/g)].map(m=>m[1]).find(s=>s.includes('name="op" value="'+op+'"'));
    if(!form) return null;
    const tokens=Object.fromEntries([...form.matchAll(/type="hidden" name="([^"]+)" value="([^"]+)"/g)].map(m=>[m[1],m[2]]));
    const args={arrival:{decision:'recent',acquired:''},propose:{workOrder:'TEST-01',reason:'order'},
      approve:{workOrder:'TEST-01'},close:{workOrder:'TEST-01',reason:'recipient',note:'Ověřeno v dílně'}};
    return {...tokens,confirm:'yes',...args[op]};
  };
  f.add=(patch={})=>registerVerified(f.DB,f.env.DOCUMENTS,f.reviewer,{visitId:'v',kind:'invoice',
    label:'INVOICE-F1',sourceKey:'invoice',recipientIds:['a'],bytes:new TextEncoder().encode('%PDF-fixture'),...patch});
  f.order={checked:true,sourceKey:'invoice',kind:'invoice',fileHash:await digest('%PDF-fixture'),
    accountId:'a',partyId:'test-party',visitId:'v',vehicleId:'car',visitLabel:'TEST-01',roleId:'a1',
    issuedOn:'2026-10-12',completedOn:'2026-10-12'};
  f.take=async (doc,who='a')=>{
    const grant=f.sql.prepare("SELECT grant_id FROM js_grant WHERE account_id=? AND document_id=?").get(who,doc).grant_id;
    assert.equal((await f.call(f.staff,{op:'offer',grant,visit:'v',recipient:who,confirm:'yes'})).status,303);
    assert.equal((await f.call(f[who],{op:'accept',visit:'v',grant})).status,303);
    return grant;
  };
  f.pdf=async(grant,who='a')=>(await f.call(f[who],null,'?doc='+grant+'&download=1')).status;
  return f;
}

async function intake(t) {
  const f=await setup(t);
  f.sql.exec(`INSERT INTO js_visit VALUES('first','w','car2','NEW',200,'2026-12-14',NULL);
    INSERT INTO js_source_review(source_key,visit_id,kind,party_id,issued_on,verified,file_hash)
      SELECT 'new-'||kind,'first',kind,party_id,'2026-12-14',1,file_hash FROM js_source_review
      WHERE source_key IN ('invoice','service');`);
  f.first=kind=>f.add({kind,visitId:'first',sourceKey:'new-'+kind});
  return f;
}

test('při první návštěvě bez historie se výběr nesmí přeskočit',async t=>{
  const f=await intake(t);
  const form=await f.form(f.staff,'arrival');
  assert.ok(form);
  for (const patch of [{decision:''},{decision:'known',acquired:'2026-10-01'},{acquired:'2026-02-30'},{acquired:'2027-01-01'}])
    assert.equal((await f.call(f.staff,{...form,...patch})).status,409);
  assert.equal((await f.call(f.other,form)).status,409);
  assert.equal((await f.call(f.a,form)).status,403);
  await assert.rejects(f.first('service'));
  assert.equal(f.objects.size,0);
  assert.equal((await f.call(f.staff,{...form,decision:'known'})).status,303);
  await f.first('service');
  assert.equal((await f.call(f.staff,form)).status,409);
});
for (const [decision,acquired] of [['recent','2026-12-14'],['recent','2026-12-12'],['recent',''],['uncertain','']]) {
  test('první příjem zadrží fakturu i DSP · '+decision+' '+acquired,async t=>{
    const f=await intake(t);
    const form=await f.form(f.staff,'arrival');
    assert.equal((await f.call(f.staff,{...form,decision,acquired})).status,303);
    assert.equal(f.sql.prepare("SELECT transfer_on FROM js_transfer_day").get()?.transfer_on,acquired||undefined);
    for(const kind of ['invoice','service']) await assert.rejects(f.first(kind),/Čeká na kontrolu/);
    assert.equal(f.objects.size,0);
    assert.equal(f.sql.prepare("SELECT count(*) n FROM js_import_hold").get().n,2);
    assert.doesNotMatch(await f.html(f.a),/INVOICE-F1|NEW/);
  });
}

async function freeze(t) {
  const f=await setup(t);
  f.grant=await f.take(await f.add());
  assert.equal(await f.pdf(f.grant),200);
  f.sql.exec("INSERT INTO js_transfer_day VALUES('w','car','2026-10-12')");
  assert.equal(await f.pdf(f.grant),404);
  await prepareTransfer(f.DB,f.reviewer,f.order);
  return f;
}

test('po vydání faktury návrh nestačí, obnoví ji jen jiný oprávněný vedoucí',async t=>{
  const f=await freeze(t);
  await assert.rejects(attestTransfer(f.DB,f.reviewer,f.order));
  const form=await f.form(f.staff,'propose');
  assert.ok(form);
  assert.equal((await f.call(f.staff,{...form,reason:'xxx'})).status,409);
  assert.equal((await f.call(f.staff,form)).status,303);
  assert.equal(await f.pdf(f.grant),404);
  assert.match(await f.html(f.staff),/Čeká na schválení druhým/);
  for(const cookie of [f.staff,f.other,f.a]) assert.equal(await f.form(cookie,'approve'),null);
  const second=await f.form(f.lead,'approve');
  assert.ok(second);
  assert.equal((await f.call(f.staff,second)).status,409);
  assert.equal((await f.call(f.other,second)).status,409);
  assert.equal(await f.pdf(f.grant),404);
  const replies=await Promise.all(Array.from({length:5},()=>f.call(f.lead,second)));
  assert.equal(replies.filter(r=>r.status===303).length,1);
  assert.equal(replies.filter(r=>r.status===409).length,4);
  assert.equal(await f.pdf(f.grant),200);
  assert.equal(await f.pdf(f.grant,'b'),404);
  assert.deepEqual(f.sql.prepare("SELECT actor_id FROM js_event WHERE action IN ('restore_requested','restored') ORDER BY event_id").all().map(r=>r.actor_id),['staff','lead']);
});
test('pozastavení přežije i pozdější smazání data převodu',async t=>{
  const f=await freeze(t);
  f.sql.exec('DELETE FROM js_transfer_day');
  assert.equal(await f.pdf(f.grant),404);
  assert.doesNotMatch(await f.html(f.a),/INVOICE-F1/);
});
for (const [why,sql] of [['odebraná role vedoucího',"DELETE FROM js_supervisor WHERE person_id='lead'"],
  ['neplatný navrhovatel',"UPDATE js_person SET disabled_at=1 WHERE person_id='staff'"],
  ['jiný obsah PDF',"UPDATE js_source_review SET file_hash=lower(hex(randomblob(32))) WHERE source_key='invoice'"]]){
  test('před schválením se kontroluje aktuální stav · '+why,async t=>{
    const f=await freeze(t);
    assert.equal((await f.call(f.staff,await f.form(f.staff,'propose'))).status,303);
    const form=await f.form(f.lead,'approve');
    f.sql.exec(sql);
    assert.equal((await f.call(f.lead,form)).status,409);
    assert.equal(await f.pdf(f.grant),404);
  });
}

test('uzavření rozpracované obnovy zruší možnost schválit a nepovolí opakovaný import',async t=>{
  const f=await freeze(t);
  await f.call(f.staff,await f.form(f.staff,'propose'));
  const approval=await f.form(f.lead,'approve');
  const stop=await f.form(f.staff,'close');
  for(const patch of [{reason:''},{note:'  '},{workOrder:'other'},{confirm:''}])
    assert.equal((await f.call(f.staff,{...stop,...patch})).status,409);
  assert.equal((await f.call(f.staff,stop)).status,303);
  assert.equal((await f.call(f.lead,approval)).status,409);
  assert.equal((await f.call(f.staff,stop)).status,409);
  await assert.rejects(f.add(),/trvale uzavřeno/);
  await assert.rejects(f.add({sourceKey:'renamed'}),/trvale uzavřeno/);
  assert.equal(f.objects.size,1);
  assert.equal(await f.pdf(f.grant),404);
  assert.throws(()=>f.sql.exec("DELETE FROM js_file_stop"));
  assert.throws(()=>f.sql.exec("UPDATE js_file_stop SET account_id='b'"));
});

test('stejný soubor lze po nápravě nabídnout správnému účtu bez nového PDF',async t=>{
  const f=await setup(t);
  const doc=await f.add(),g=await f.take(doc);
  assert.equal((await f.call(f.staff,await f.form(f.staff,'close'))).status,303);
  assert.equal(await f.pdf(g),404);
  await assert.rejects(f.add(),/trvale uzavřeno/);
  const order={...f.order,accountId:'b',roleId:'b1'};
  for(const patch of [{checked:false},{partyId:'wrong'},{fileHash:'other'},{roleId:'a1'}])
    await assert.rejects(correctRecipient(f.DB,f.reviewer,{...order,...patch}));
  await correctRecipient(f.DB,f.reviewer,order);
  await assert.rejects(correctRecipient(f.DB,f.reviewer,order));
  assert.doesNotMatch(await f.html(f.b),/INVOICE-F1/);
  const other=await f.take(doc,'b');
  assert.equal(await f.pdf(other,'b'),200);
  assert.equal(await f.pdf(g),404);
  assert.equal(f.objects.size,1);
});

test('uzavření neúplné položky vyřadí jen dotčený účet',async t=>{
  const f=await setup(t);
  await assert.rejects(f.add({sourceKey:'missing',recipientIds:['a','b']}));
  const stop=await f.form(f.staff,'close');
  assert.equal((await f.call(f.staff,{...stop,reason:'incomplete'})).status,303);
  assert.deepEqual(JSON.parse(f.sql.prepare("SELECT intended FROM js_import_hold").get().intended),['b']);
  await assert.rejects(f.add(),/trvale uzavřeno/);
  await f.add({recipientIds:['b']});
  assert.equal(f.objects.size,1);
});

async function company(t){
  const f=await setup(t);
  f.sql.exec(`INSERT INTO js_company VALUES('w','test-party');
    INSERT INTO js_mandate VALUES('jan','w','test-party','a',NULL);
    UPDATE js_vehicle_role SET valid_from='2026-12-01' WHERE role_id='b1';`);
  const original=await f.take(await f.add());
  f.sql.exec(`UPDATE js_mandate SET ended_at=1 WHERE mandate_id='jan';
    INSERT INTO js_mandate VALUES('petra','w','test-party','b',NULL);
    UPDATE js_source_review SET issued_on='2026-12-10',original_source='invoice' WHERE source_key='credit'`);
  f.authorize=()=>f.sql.prepare("INSERT INTO js_credit_delegate VALUES('credit',?,?, 'b1','petra')").run(f.order.fileHash,original);
  f.credit=(account='b')=>f.add({kind:'credit',label:'CREDIT-D1',sourceKey:'credit',recipientIds:[account]});
  return {...f,original};
}
test('nová zástupkyně smí převzít výhradně schválený dobropis téže firmy',async t=>{
  const f=await company(t);
  await assert.rejects(f.credit());
  f.authorize();
  await assert.rejects(f.credit('a'));
  assert.equal(await f.pdf(f.original),404);
  const doc=await f.credit();
  const g=await f.take(doc,'b');
  assert.equal(await f.pdf(g,'b'),200);
  assert.equal(await f.pdf(f.original,'b'),404);
  assert.match(await f.html(f.b),/CREDIT-D1/);
  assert.doesNotMatch(await f.html(f.b),/INVOICE-F1/);
  f.sql.exec("UPDATE js_mandate SET ended_at=2 WHERE mandate_id='petra'");
  assert.equal(await f.pdf(g,'b'),404);
});
test('odlišný odběratel, neplatný mandát nebo jiná původní faktura neprojdou',async t=>{
  const f=await company(t);f.authorize();
  for(const sql of ["UPDATE js_source_review SET party_id='other-party' WHERE source_key='credit'",
    "UPDATE js_mandate SET ended_at=1 WHERE mandate_id='petra'",
    "UPDATE js_source_review SET original_source='service' WHERE source_key='credit'",
    "UPDATE js_document SET withdrawn_at=1","UPDATE js_credit_delegate SET credit_hash='mismatch'"]){
    f.sql.exec('SAVEPOINT beforeChange;'+sql);
    await assert.rejects(f.credit());
    f.sql.exec('ROLLBACK TO beforeChange; RELEASE beforeChange');
  }
});

test('samotná nabídka před převodem stačí k pozastavení, příjemce ji nemůže převzít',async t=>{
  const f=await setup(t);
  await f.add();
  const grant=f.sql.prepare('SELECT grant_id FROM js_grant').get().grant_id;
  assert.equal((await f.call(f.staff,{op:'offer',grant,visit:'v',recipient:'a',confirm:'yes'})).status,303);
  assert.match(await f.html(f.a),/INVOICE-F1/);
  f.sql.exec("INSERT INTO js_transfer_day VALUES('w','car','2026-10-12')");
  await prepareTransfer(f.DB,f.reviewer,f.order);
  assert.equal((await f.call(f.staff,await f.form(f.staff,'propose'))).status,303);
  assert.doesNotMatch(await f.html(f.a),/INVOICE-F1/);
  assert.equal((await f.call(f.a,{op:'accept',visit:'v',grant})).status,409);
  assert.equal((await f.call(f.lead,await f.form(f.lead,'approve'))).status,303);
  assert.equal(await f.pdf(grant),404);
  assert.equal((await f.call(f.a,{op:'accept',visit:'v',grant})).status,303);
});
test('při poruše zápisu události zůstává žádost o obnovu pozastavená',async t=>{
  const f=await freeze(t);
  await f.call(f.staff,await f.form(f.staff,'propose'));
  f.sql.exec("CREATE TRIGGER broken BEFORE INSERT ON js_event WHEN NEW.action='restored' BEGIN SELECT RAISE(ABORT,'test'); END");
  assert.equal((await f.call(f.lead,await f.form(f.lead,'approve'))).status,503);
  assert.equal(await f.pdf(f.grant),404);
  assert.equal(f.sql.prepare('SELECT confirmed_by FROM js_restore_request').get().confirmed_by,null);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_transfer_review').get().n,0);
});
test('uzavření je jen pro zvolený účet, poznámku neuvidí zákazník ani jiná dílna',async t=>{
  const f=await setup(t);
  const doc=await f.add({recipientIds:['a','b']});
  const first=await f.take(doc),second=await f.take(doc,'b');
  const stop=await f.form(f.staff,'close');
  assert.equal((await f.call(f.other,stop)).status,409);
  assert.equal((await f.call(f.staff,stop)).status,303);
  assert.equal(await f.pdf(first),404);
  assert.equal(await f.pdf(second,'b'),200);
  assert.match(await f.html(f.staff),/Uzavřeno bez možnosti obnovení/);
  for(const cookie of [f.a,f.b,f.other]) assert.doesNotMatch(await f.html(cookie),/Uzavřeno bez možnosti obnovení|Ověřeno v dílně/);
});

test('neověřený import nesmí vypsat jméno cizího zákazníka obsluze jiné provozovny',async t=>{
  const f=await setup(t);
  f.sql.exec("INSERT INTO js_person(person_id,label,role) VALUES ('external','Cizí zákazník','customer')");
  await assert.rejects(f.add({sourceKey:'unknown',recipientIds:['external']}));
  assert.doesNotMatch(await f.html(f.staff),/Cizí zákazník|external/);
  assert.equal(await f.form(f.staff,'close'),null);
});
