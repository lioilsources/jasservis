import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.test-kit.mjs';
import {registerVerified} from './intake.mjs';
import {issueCard} from './activation.mjs';
import {grantVisitVoice} from './handover.mjs';

const path='aktivace/';
const cookies=res=>res.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
async function setup(t) {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-14T12:00Z')});
  const f=await fixture(),staff=await f.actor('staff');
  f.issue=async()=> (await issueCard(f.env,staff,'a')).match(/monospace">([A-Z2-9 ]+)</)[1].replaceAll(' ','');
  f.start=async card=>cookies(await f.call('',{op:'start',card},path));
  f.confirm=(key,otp=f.sms.at(-1).code)=>f.call(key,{op:'verify',otp},path);
  f.fail=key=>f.confirm(key,f.sms.at(-1).code==='111111'?'222222':'111111');
  f.staff=staff;
  return f;
}

test('pátá chyba zruší jen kartičku i po 65 sekundách, aktivní telefon funguje',async t=>{
  const f=await setup(t),a=await f.login('a'),card=await f.issue(),key=await f.start(card);
  await grantVisitVoice(f.DB,f.staff,'a','car','v');
  for(let i=0;i<4;i++)assert.equal((await f.fail(key)).status,400);
  const last=await f.fail(key);
  assert.equal(last.status,400);
  assert.equal((await f.confirm(key)).status,400);
  t.mock.timers.tick(65000);
  assert.equal(await f.start(card),'');
  assert.equal(f.sms.length,1);
  assert.match(await last.text(),/novou kartičku/);
  assert.equal((await f.call(a,{op:'voice',vehicle:'car'})).status,200);
  assert.equal((await f.call(a)).status,200);
  const fresh=await f.start(await f.issue());
  assert.equal((await f.confirm(fresh)).status,303);
});

test('nová SMS, jiné okno a konec půlhodinového okna nevynulují počet chyb kartičky',async t=>{
  const f=await setup(t),card=await f.issue(),first=await f.start(card);
  for(let i=0;i<3;i++)await f.fail(first);
  t.mock.timers.tick(1801000);
  const second=await f.start(card);
  await f.fail(second);await f.fail(second);
  assert.equal((await f.confirm(second)).status,400);
  t.mock.timers.tick(65000);
  await f.start(card);assert.equal(f.sms.length,2);
});

test('čtvrtá chyba nebrání správnému kódu ani po opakované žádosti',async t=>{
  const f=await setup(t),card=await f.issue(),first=await f.start(card);
  for(let i=0;i<4;i++)await f.fail(first);
  t.mock.timers.tick(65000);
  const second=await f.start(card);
  assert.equal((await f.fail(first)).status,400);
  assert.equal((await f.confirm(second)).status,303);
});

test('pět chyb při obnově telefonu nespotřebuje nově vystavenou kartičku',async t=>{
  const f=await setup(t),a=cookies(await f.confirm(await f.start(await f.issue())));
  const card=await f.issue();
  await f.call(a,{op:'logout'});t.mock.timers.tick(65000);
  const key=cookies(await f.call(a,{op:'renew'},path));
  assert.ok(key);
  for(let i=0;i<5;i++)await f.fail(key);
  t.mock.timers.tick(65000);
  assert.equal((await f.confirm(await f.start(card))).status,303);
});

test('zrušení kartičky ponechá původnímu telefonu ověření po skončení relace',async t=>{
  const f=await setup(t),a=cookies(await f.confirm(await f.start(await f.issue())));
  t.mock.timers.tick(65000);
  const key=await f.start(await f.issue());
  for(let i=0;i<5;i++)await f.fail(key);
  t.mock.timers.tick(30*86400000);
  const next=cookies(await f.call(a,{op:'renew'},path));
  assert.ok(next);assert.equal((await f.confirm(next)).status,303);
});

async function accepted(t) {
  const f=await setup(t);
  await registerVerified(f.DB,f.env.DOCUMENTS,f.staff,{kind:'invoice',label:'FA-MODEL',visitId:'v',
    sourceKey:'test-model',amountHeller:123450,bytes:new TextEncoder().encode('%PDF-sample'),recipientIds:['a','b']});
  await grantVisitVoice(f.DB,f.staff,'a','car','v');
  f.office=await f.login('staff');
  for(const person of ['a','b']){
    f[person]=await f.login(person);
    const grant=f.sql.prepare('SELECT grant_id FROM js_grant WHERE account_id=?').get(person).grant_id;
    assert.equal((await f.call(f.office,{op:'offer',grant,recipient:person,visit:'v',confirm:'yes'})).status,303);
    assert.equal((await f.call(f[person],{op:'accept',visit:'v',grant})).status,303);
    f[person+'grant']=grant;
  }
  f.review={op:'review-revoke',visit:'v',recipient:'a',grant:f.agrant,reason:'recipient'};
  f.prepare=async ()=>{
    const res=await f.call(f.office,f.review);
    assert.equal(res.status,200);
    const html=await res.text();
    assert.match(html,/Test A/);assert.match(html,/FA-MODEL/);assert.match(html,/Nesprávný příjemce/);
    const hidden=Object.fromEntries([...html.matchAll(/type="hidden" name="([^"]+)" value="([^"]+)"/g)].map(m=>[m[1],m[2]]));
    assert.equal(hidden.op,'revoke');
    return {...hidden,confirm:'yes'};
  };
  return f;
}
test('odebrání po převzetí vyžaduje potvrzení, zachová druhého příjemce, soubor a hlas',async t=>{
  const f=await accepted(t),action=await f.prepare(),url='?doc='+f.agrant;
  assert.equal((await f.call(f.a,null,url)).status,200);
  assert.equal((await f.call(f.office,{...action,confirm:'no'})).status,400);
  assert.equal((await f.call(f.office,action)).status,303);
  for(const suffix of ['','&download=1']){
    const denied=await f.call(f.a,null,url+suffix);
    assert.equal(denied.status,404);assert.equal((await denied.arrayBuffer()).byteLength,0);
    assert.equal((await f.call(f.b,null,'?doc='+f.bgrant+suffix)).status,200);
  }
  assert.doesNotMatch(await (await f.call(f.a)).text(),/FA-MODEL|234,50/);
  assert.equal((await f.call(f.a,{op:'voice',vehicle:'car'})).status,200);
  assert.equal(f.objects.size,1);
  const log=f.sql.prepare('SELECT * FROM js_revocation').all();
  assert.equal(log.length,1);
  assert.equal(log[0].reason,'recipient');assert.equal(log[0].grant_id,f.agrant);
  assert.equal(log[0].staff_id,'staff');assert.equal(log[0].account_id,'a');
  assert.equal(log[0].revoked_at,Date.now());
  assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM js_event WHERE action='revoked' AND target_id=?").get(f.agrant).n,1);
});

test('důvod, účet, doklad, sezení a čas jsou svázány s potvrzením',async t=>{
  const f=await accepted(t),action=await f.prepare();
  for(const patch of [{reason:'vehicle'},{proof:''},{recipient:'b',grant:f.bgrant},{visit:'v2'}])
    assert.notEqual((await f.call(f.office,{...action,...patch})).status,303);
  t.mock.timers.tick(300000);
  assert.equal((await f.call(f.office,action)).status,409);
  const current=await f.prepare();
  assert.equal((await f.call(await f.login('staff'),current)).status,409);
  assert.equal((await f.call(f.a,null,'?doc='+f.agrant)).status,200);
});

test('jiná dílna a zákazník nemohou odebírat přístup, důvod je povinný',async t=>{
  const f=await accepted(t);
  assert.equal((await f.call(f.a,f.review)).status,403);
  const other=await f.login('other');
  const denied=await f.call(other,f.review);
  assert.equal(denied.status,409);
  assert.doesNotMatch(await denied.text(),/FA-MODEL|Test A/);
  for(const reason of ['','invalid','toString','__proto__'])
    assert.equal((await f.call(f.office,{...f.review,reason})).status,400);
});

test('současné potvrzení odebrání vytvoří právě jeden záznam',async t=>{
  const f=await accepted(t),action=await f.prepare();
  const results=await Promise.all([f.call(f.office,action),f.call(f.office,action)]);
  assert.deepEqual(results.map(r=>r.status).sort(),[303,409]);
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM js_revocation').get().n,1);
});

test('selhání evidence odebrání vrátí celou změnu a dovolí nové potvrzení',async t=>{
  const f=await accepted(t),action=await f.prepare();
  f.sql.exec("CREATE TRIGGER broken BEFORE INSERT ON js_revocation BEGIN SELECT RAISE(ABORT,'test'); END;");
  assert.equal((await f.call(f.office,action)).status,503);
  assert.equal((await f.call(f.a,null,'?doc='+f.agrant)).status,200);
  f.sql.exec('DROP TRIGGER broken');
  assert.equal((await f.call(f.office,action)).status,303);
});

test('souběžné chyby nevyčerpají pokusy příští kartičky',async t=>{
  const f=await setup(t),card=await f.issue(),key=await f.start(card);
  const responses=await Promise.all(Array.from({length:10},()=>f.fail(key)));
  assert.ok(responses.every(r=>r.status===400));
  const state=f.sql.prepare("SELECT card_hash,card_attempts FROM js_activation WHERE account_id='a'").get();
  assert.equal(state.card_hash,null);
  assert.equal(state.card_attempts,5);
  assert.equal(f.sql.prepare("SELECT COUNT(*) n FROM js_event WHERE action='card_blocked'").get().n,1);
  const fresh=await f.issue();
  t.mock.timers.tick(65000);
  const current=await f.start(fresh);
  assert.equal((await f.fail(key)).status,400);
  assert.equal(f.sql.prepare("SELECT card_attempts n FROM js_activation WHERE account_id='a'").get().n,0);
  assert.equal((await f.confirm(current)).status,303);
});

test('zastaralé potvrzení po změně údajů příjemce se nepoužije',async t=>{
  const f=await accepted(t),action=await f.prepare();
  f.sql.exec("UPDATE js_person SET label='Test C' WHERE person_id='a'");
  assert.equal((await f.call(f.office,action)).status,409);
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM js_revocation').get().n,0);
});

test('odebrání během načítání PDF zastaví vydání jen dotčenému příjemci',async t=>{
  const f=await accepted(t),action=await f.prepare();
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  let cancelled=0;
  f.env.DOCUMENTS.get=async()=>{
    started.resolve();await release.promise;
    return {body:new ReadableStream({cancel(){cancelled++;}})};
  };
  const loading=f.call(f.a,null,'?doc='+f.agrant+'&download=1');
  await started.promise;
  assert.equal((await f.call(f.office,action)).status,303);
  release.resolve();
  const res=await loading;
  assert.equal(res.status,404);
  assert.equal((await res.arrayBuffer()).byteLength,0);
  assert.equal(cancelled,1);
  assert.match(await (await f.call(f.b)).text(),/FA-MODEL/);
});
