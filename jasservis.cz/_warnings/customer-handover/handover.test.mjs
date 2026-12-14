import {seedFiscal} from './fixture.test-kit.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture} from './fixture.test-kit.mjs';
import {grantVisitVoice,voiceStatus,endVehicleVoice} from './handover.mjs';
import {registerVerified} from './intake.mjs';
import {blockLostDevice,digest} from './session.mjs';
import {issueCard} from './activation.mjs';

const path='aktivace/';
const cookies=res=>res.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');
async function setup(t) {
  t.mock.timers.enable({apis:['Date'],now:Date.parse('2026-12-14T12:00Z')});
  const f=await fixture();
  f.staff=await f.actor('staff');
  f.issue=async()=>{
    const page=await issueCard(f.env,f.staff,'a');
    return page.match(/monospace">([A-Z2-9 ]+)</)[1].replaceAll(' ','');
  };
  f.start=async card=>cookies(await f.call('',{op:'start',card},path));
  f.confirm=(key,otp=f.sms.at(-1).code)=>f.call(key,{op:'verify',otp},path);
  f.create=(kind='invoice',recipient='a',sourceKey=kind)=>registerVerified(f.DB,f.env.DOCUMENTS,f.staff,{
    label:kind,sourceKey,kind,visitId:'v',recipientIds:[recipient],bytes:new TextEncoder().encode('%PDF-fixture')
  });
  f.grant=kind=>f.sql.prepare('SELECT grant_id FROM js_grant JOIN js_document USING(document_id) WHERE kind=?').get(kind).grant_id;
  return f;
}
test('QR bez SMS ani bez původního prohlížeče nezpřístupní údaje',async t=>{
  const f=await setup(t),key=await f.start(await f.issue());
  assert.equal(f.sms[0].contact,'test-a');
  assert.match(f.sms[0].code,/^[0-9]{6}$/);
  assert.equal((await f.confirm('')).status,400);
  const res=await f.call(key);assert.equal(res.status,401);
  assert.doesNotMatch(await res.text(),/Fabia|Test A|000001/);
});
test('souběžné ověření uspěje jen jednou a QR nelze použít znovu',async t=>{
  const f=await setup(t),card=await f.issue(),key=await f.start(card);
  const pair=await Promise.all([f.confirm(key),f.confirm(key)]);
  assert.deepEqual(pair.map(r=>r.status).sort(),[303,400]);
  const res=pair.find(x=>x.status===303);
  assert.equal((await f.call(cookies(res))).status,200);
  assert.ok(res.headers.getSetCookie().every(c=>/Secure/.test(c)&&/HttpOnly/.test(c)&&/SameSite=Strict/.test(c)));
  t.mock.timers.tick(61000);await f.start(card);assert.equal(f.sms.length,1);
});
test('pět chybných pokusů vyřadí i správný kód',async t=>{
  const f=await setup(t),key=await f.start(await f.issue());
  const wrong=f.sms[0].code==='000000'?'111111':'000000';
  for(let i=0;i<5;i++) assert.equal((await f.confirm(key,wrong)).status,400);
  assert.equal((await f.confirm(key)).status,400);
});
test('SMS platí nejvýše pět minut',async t=>{
  const f=await setup(t),key=await f.start(await f.issue());
  t.mock.timers.tick(300000);assert.equal((await f.confirm(key)).status,400);
});
test('sedmidenní hranice platí i u již odeslané SMS',async t=>{
  const f=await setup(t),card=await f.issue();t.mock.timers.tick(7*86400000-1000);
  const key=await f.start(card);t.mock.timers.tick(1000);
  assert.equal((await f.confirm(key)).status,400);t.mock.timers.tick(60000);
  await f.start(card);assert.equal(f.sms.length,1);
});
test('nová kartička zruší předchozí QR i probíhající ověření',async t=>{
  const f=await setup(t),card=await f.issue(),key=await f.start(card);
  const fresh=await f.issue();assert.equal((await f.confirm(key)).status,400);
  t.mock.timers.tick(61000);await f.start(card);await f.start(fresh);assert.equal(f.sms.length,2);
});
test('ochranná prodleva a nejvýše čtyři SMS za půl hodiny',async t=>{
  const f=await setup(t),card=await f.issue();await Promise.all([f.start(card),f.start(card)]);
  assert.equal(f.sms.length,1);
  for(let i=0;i<5;i++){t.mock.timers.tick(60000);await f.start(card);}
  assert.equal(f.sms.length,4);t.mock.timers.tick(1800000);await f.start(card);assert.equal(f.sms.length,5);
});
test('bez dostupné SMS služby nelze získat relaci',async t=>{
  const f=await setup(t),card=await f.issue();
  f.env.SMS.send=()=>false;
  assert.equal((await f.call('',{op:'start',card},path)).status,400);
  delete f.env.SMS;assert.equal((await f.call('',{op:'start',card},path)).status,400);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM js_session WHERE person_id='a'").get().n,0);
});
test('po 30 dnech nová SMS bez kartičky, původní obnova se zneplatní',async t=>{
  const f=await setup(t),a=cookies(await f.confirm(await f.start(await f.issue())));
  t.mock.timers.tick(30*86400000-1);assert.equal((await f.call(a)).status,200);
  t.mock.timers.tick(1);assert.equal((await f.call(a)).status,401);
  const key=cookies(await f.call(a,{op:'renew'},path));
  const b=cookies(await f.confirm(key));assert.equal((await f.call(b)).status,200);
  t.mock.timers.tick(61000);await f.call(a,{op:'renew'},path);assert.equal(f.sms.length,2);
});
test('nový telefon ukončí původní přihlášení včetně hlasu',async t=>{
  const f=await setup(t),a=await f.login('a');
  await grantVisitVoice(f.DB,f.staff,'a','car','v');
  assert.equal((await f.call(a,{op:'voice',vehicle:'car'})).status,200);
  const b=cookies(await f.confirm(await f.start(await f.issue())));
  assert.equal((await f.call(a,{op:'voice',vehicle:'car'})).status,401);
  assert.equal((await f.call(b,{op:'voice',vehicle:'car'})).status,200);
});
test('ztráta telefonu ukončí relaci, čekající SMS i platnost kartičky',async t=>{
  const f=await setup(t),a=await f.login('a'),card=await f.issue(),key=await f.start(card);
  await blockLostDevice(f.DB,'a',f.env.STOP_JOURNAL);assert.equal((await f.call(a)).status,401);
  assert.equal((await f.confirm(key)).status,400);
  f.sql.exec("UPDATE js_person SET disabled_at=NULL WHERE person_id='a'");
  t.mock.timers.tick(61000);await f.start(card);assert.equal(f.sms.length,1);
});
test('změna kontaktu zruší staré ověřování i relaci',async t=>{
  const f=await setup(t),a=await f.login('a'),key=await f.start(await f.issue());
  f.sql.exec("UPDATE js_activation SET contact_ref='replacement' WHERE account_id='a'");
  assert.equal((await f.confirm(key)).status,400);assert.equal((await f.call(a)).status,401);
});
test('účty a provozovny jsou oddělené, požadavek mimo aplikaci se zamítne',async t=>{
  const f=await setup(t),a=await f.login('a');
  assert.equal(await issueCard(f.env,await f.actor('other'),'a'),null);
  assert.equal((await f.call(a,{op:'card',recipient:'a',confirm:'yes'})).status,403);
  assert.equal((await f.call('',{op:'start',card:await f.issue()},path,{Origin:'https://else.invalid'})).status,403);
  assert.equal(f.sms.length,0);
  f.env.MODE='other';assert.equal((await f.call(a)).status,404);
});
test('převzetí PDF, oddělený řidič, pozdější DSP a stažení jen příjemcem',async t=>{
  const f=await setup(t);await f.create();
  const a=await f.login('a'),b=await f.login('b'),staff=await f.login('staff');
  const grant=f.grant('invoice'),url='?doc='+grant;
  const offer={op:'offer',grant,visit:'v',recipient:'a',confirm:'yes'};
  assert.equal((await f.call(staff,offer)).status,303);
  assert.equal((await f.call(a,null,url)).status,404);
  assert.equal((await f.call(b,{op:'accept',visit:'v',grant})).status,409);
  assert.equal((await f.call(a,{op:'accept',visit:'v',grant})).status,303);
  assert.equal((await f.call(b,null,url)).status,404);
  assert.equal((await f.call(a,null,url)).status,200);
  assert.match((await f.call(a,null,url+'&download=1')).headers.get('Content-Disposition'),/attachment/);
  assert.equal((await f.call(staff,{...offer,op:'withdraw'})).status,409);
  f.staff=await f.actor('staff');await f.create('service','b');
  const key=await f.login('staff'),dsp=f.grant('service');
  assert.equal((await f.call(key,{...offer,grant:dsp,recipient:'b'})).status,303);
  assert.equal((await f.call(b,{op:'accept',visit:'v',grant:dsp})).status,303);
  const page=await (await f.call(b)).text();
  assert.match(page,/Servisní knížka \(1\)/);assert.match(page,/Faktury za opravy \(0\)/);
  assert.equal((await f.call(a,null,'?doc='+dsp)).status,404);
});
test('duplicita se odmítne a staženou nabídku nelze převzít',async t=>{
  const f=await setup(t);await f.create();await assert.rejects(f.create());
  assert.equal(f.objects.size,1);
  const staff=await f.login('staff'),a=await f.login('a'),grant=f.grant('invoice');
  const offer={op:'offer',grant,visit:'v',recipient:'a',confirm:'yes'};
  assert.equal((await f.call(staff,offer)).status,303);
  assert.equal((await f.call(staff,{...offer,op:'withdraw'})).status,303);
  assert.equal((await f.call(a,{op:'accept',visit:'v',grant})).status,409);
});
test('neplatný výběr nezmění ani jeden doklad',async t=>{
  const f=await setup(t);await f.create();await f.create('service','b');
  const staff=await f.login('staff');
  const params=Object.entries({op:'offer',visit:'v',recipient:'a',confirm:'yes'});
  params.push(['grant',f.grant('invoice')],['grant',f.grant('service')]);
  assert.equal((await f.call(staff,params)).status,409);
  assert.equal(f.sql.prepare('SELECT COUNT(*) n FROM js_grant WHERE offered_at IS NOT NULL').get().n,0);
});
test('nárok patří jen přidělenému účtu a vozu, doklady jej neprodlužují',async t=>{
  const f=await setup(t),a=await f.login('a'),b=await f.login('b');
  await grantVisitVoice(f.DB,f.staff,'a','car','v');await f.create();
  f.sql.exec("UPDATE js_source_review SET original_source='invoice' WHERE source_key='credit'");
  const grant=f.grant('invoice');
  f.sql.prepare("UPDATE js_grant SET offered_at=?,accepted_at=?,offered_by='staff' WHERE grant_id=?").run(Date.now(),Date.now(),grant);
  await f.create('credit');
  for(const [cookie,vehicle,status] of [[a,'car',200],[a,'car2',403],[b,'car',403]]){
    assert.equal((await f.call(cookie,{op:'voice',vehicle})).status,status);
  }
  assert.equal((await f.call(a,{op:'voice',vehicle:'car',text:'neposílat'})).status,403);
  assert.equal((await voiceStatus(f.DB,await f.actor('a'),'car')).until,'2028-10-12');
});
test('ukončení při prodeji zabrání návratu staršího nároku',async t=>{
  const f=await setup(t),a=await f.actor('a');
  for (const v of ['v','v2']) await grantVisitVoice(f.DB,f.staff,'a','car',v);
  assert.equal((await voiceStatus(f.DB,a,'car')).until,'2028-11-12');
  assert.equal((await endVehicleVoice(f.DB,f.staff,'a','car')).ended,2);
  assert.equal((await grantVisitVoice(f.DB,f.staff,'a','car','v')).created,false);
  assert.equal((await voiceStatus(f.DB,a,'car')).active,false);
});
test('přestupný rok a poslední den platnosti podle Prahy',async t=>{
  const f=await setup(t);
  f.sql.exec("UPDATE js_visit SET completed_on='2028-02-29' WHERE visit_id='v'");
  t.mock.timers.setTime(Date.parse('2028-02-29T11:00Z'));
  await grantVisitVoice(f.DB,await f.actor('staff'),'a','car','v');
  t.mock.timers.setTime(Date.parse('2030-02-28T22:59:59Z'));
  const a=await f.actor('a');
  assert.deepEqual(await voiceStatus(f.DB,a,'car'),{active:true,until:'2030-02-28',remind:true});
  t.mock.timers.tick(1000);assert.equal((await voiceStatus(f.DB,a,'car')).active,false);
});

test('dvojí klepnutí nezahodí původní čekající SMS',async t=>{
  const f=await setup(t),card=await f.issue(),key=await f.start(card);
  const retry=await f.call(key,{op:'start',card},path);
  assert.equal(retry.headers.has('Set-Cookie'),false);
  assert.equal((await f.confirm(key)).status,303);
});
test('novější SMS zruší dřívější výzvu v jiném prohlížeči',async t=>{
  const f=await setup(t),card=await f.issue(),first=await f.start(card);
  t.mock.timers.tick(60001);
  const last=await f.start(card);
  assert.equal((await f.confirm(first,f.sms[0].code)).status,400);
  assert.equal((await f.confirm(last)).status,303);
});
test('selhání zápisu přihlášení vrátí celou transakci zpět',async t=>{
  const f=await setup(t),key=await f.start(await f.issue());
  f.sql.exec("CREATE TRIGGER broken BEFORE INSERT ON js_session BEGIN SELECT RAISE(ABORT,'test'); END;");
  assert.equal((await f.confirm(key)).status,503);
  f.sql.exec('DROP TRIGGER broken');
  assert.equal((await f.confirm(key)).status,303);
});
test('obnova po 180 dnech vyžaduje novou kartičku',async t=>{
  const f=await setup(t),a=cookies(await f.confirm(await f.start(await f.issue())));
  t.mock.timers.tick(180*86400000);
  await f.call(a,{op:'renew'},path);
  assert.equal(f.sms.length,1);assert.equal((await f.call(a)).status,401);
});
test('platnost hlasu nesmaže převzaté faktury ani po prodeji',async t=>{
  const f=await setup(t),a=await f.login('a');
  await f.create();await grantVisitVoice(f.DB,f.staff,'a','car','v');
  const staff=await f.login('staff'),grant=f.grant('invoice');
  await f.call(staff,{op:'offer',grant,visit:'v',recipient:'a',confirm:'yes'});
  await f.call(a,{op:'accept',visit:'v',grant});
  await endVehicleVoice(f.DB,await f.actor('staff'),'a','car');
  assert.equal((await f.call(a,{op:'voice',vehicle:'car'})).status,403);
  assert.equal((await f.call(a,null,'?doc='+grant)).status,200);
  assert.equal((await f.call(await f.login('b'),null,'?doc='+grant)).status,404);
});
test('upozornění se zobrazí až v posledních třiceti dnech',async t=>{
  const f=await setup(t);await grantVisitVoice(f.DB,f.staff,'a','car','v');
  t.mock.timers.setTime(Date.parse('2028-09-11T21:59:59Z'));
  const a=await f.actor('a');
  assert.equal((await voiceStatus(f.DB,a,'car')).remind,false);
  t.mock.timers.tick(1000);
  assert.equal((await voiceStatus(f.DB,a,'car')).remind,true);
});

test('obnovení přihlášení SMS na stávajícím telefonu nespotřebuje novou kartičku',async t=>{
  const f=await setup(t);
  const old=cookies(await f.confirm(await f.start(await f.issue())));
  t.mock.timers.tick(30*86400000);
  f.staff=await f.actor('staff');
  const card=await f.issue();
  const renewal=cookies(await f.call(old,{op:'renew'},path));
  const active=cookies(await f.confirm(renewal));
  assert.equal((await f.call(active)).status,200);
  t.mock.timers.tick(61000);
  const newPhone=await f.start(card);
  assert.equal(f.sms.length,3);
  assert.equal((await f.confirm(newPhone)).status,303);
  assert.equal((await f.call(active)).status,401);
});

test('souběžné převzetí a odvolání dokladu ponechá jediný konečný stav',async t=>{
  const f=await setup(t);await f.create();
  const grant=f.grant('invoice'),a=await f.login('a'),staff=await f.login('staff');
  const offer={op:'offer',grant,visit:'v',recipient:'a',confirm:'yes'};
  assert.equal((await f.call(staff,offer)).status,303);
  const [accepted,revoked]=await Promise.all([
    f.call(a,{op:'accept',visit:'v',grant}),f.call(staff,{...offer,op:'withdraw'})
  ]);
  assert.deepEqual([accepted.status,revoked.status].sort(),[303,409]);
  assert.equal((await f.call(a,null,'?doc='+grant)).status,accepted.status===303?200:404);
});

test('jedna nabídka se dvěma doklady dovolí převzít druhý až později',async t=>{
  const f=await setup(t);await f.create();await f.create('service');
  const staff=await f.login('staff'),a=await f.login('a');
  const grants=[f.grant('invoice'),f.grant('service')];
  const params=Object.entries({op:'offer',visit:'v',recipient:'a',confirm:'yes'});
  assert.equal((await f.call(staff,params.concat(grants.map(g=>['grant',g])))).status,303);
  const take=g=>f.call(a,{op:'accept',visit:'v',grant:g});
  assert.equal((await take(grants[1])).status,303);
  assert.equal((await f.call(a,null,'?doc='+grants[0])).status,404);
  assert.equal((await take(grants[1])).status,409);
  assert.equal((await take(grants[0])).status,303);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_grant WHERE accepted_at IS NOT NULL').get().n,2);
});

test('dva vozy jednoho zákazníka mají oddělené doklady i platnost hlasu',async t=>{
  const f=await setup(t);
  f.sql.exec("UPDATE js_visit SET vehicle_id='car2' WHERE visit_id='v2'");
  await f.create();
  await registerVerified(f.DB,f.env.DOCUMENTS,f.staff,{kind:'service',label:'DSP druhého auta',sourceKey:'second',
    visitId:'v2',recipientIds:['a'],bytes:new TextEncoder().encode('%PDF-second')});
  await grantVisitVoice(f.DB,f.staff,'a','car2','v2');
  const a=await f.login('a'),staff=await f.login('staff');
  for(const [kind,visit] of [['invoice','v'],['service','v2']]){
    const grant=f.grant(kind);
    assert.equal((await f.call(staff,{op:'offer',visit,grant,recipient:'a',confirm:'yes'})).status,303);
    assert.equal((await f.call(a,{op:'accept',visit:visit==='v'?'v2':'v',grant})).status,409);
    assert.equal((await f.call(a,{op:'accept',visit,grant})).status,303);
  }
  const cards=(await (await f.call(a)).text()).match(/<section>.*?<\/section>/gs);
  assert.equal(cards.length,2);
  const first=cards.find(x=>x.includes('000001')),second=cards.find(x=>x.includes('000002'));
  assert.ok(first.includes('Faktury za opravy (1)')&&!first.includes('#hlas=')&&!first.includes('DSP druhého'));
  assert.ok(second.includes('Faktury za opravy (0)')&&second.includes('#hlas=car2')&&second.includes('DSP druhého'));
});

test('výpadek úložiště nezmění převzetí, po obnově lze opět stáhnout',async t=>{
  const f=await setup(t);await f.create();
  const a=await f.login('a'),staff=await f.login('staff'),grant=f.grant('invoice');
  await f.call(staff,{op:'offer',grant,visit:'v',recipient:'a',confirm:'yes'});
  await f.call(a,{op:'accept',visit:'v',grant});
  const get=f.env.DOCUMENTS.get;
  f.env.DOCUMENTS.get=()=>{throw new Error('test storage failure');};
  const res=await f.call(a,null,'?doc='+grant);
  assert.equal(res.status,503);assert.doesNotMatch(await res.text(),/storage failure/);
  f.env.DOCUMENTS.get=get;
  assert.equal((await f.call(a,null,'?doc='+grant)).status,200);
});

test('storno nabídky před převzetím zablokuje převzetí a zpětně odebere nárok na hlas',async t=>{
  const f=await setup(t);await f.create();
  await grantVisitVoice(f.DB,f.staff,'a','car','v');
  const a=await f.login('a'),staff=await f.login('staff'),grant=f.grant('invoice');
  await f.call(staff,{op:'offer',grant,visit:'v',recipient:'a',confirm:'yes'});
  f.sql.prepare("UPDATE js_visit SET cancelled_at=? WHERE visit_id='v'").run(Date.now());
  assert.equal((await f.call(a,{op:'accept',visit:'v',grant})).status,409);
  assert.equal((await f.call(a,{op:'voice',vehicle:'car'})).status,403);
  assert.doesNotMatch(await (await f.call(a)).text(),/Škoda Fabia/);
});

test('storno poslední návštěvy vrátí platnost hlasu k předešlé návštěvě',async t=>{
  const f=await setup(t),a=await f.actor('a');
  for(const v of ['v','v2'])await grantVisitVoice(f.DB,f.staff,'a','car',v);
  f.sql.prepare("UPDATE js_visit SET cancelled_at=? WHERE visit_id='v2'").run(Date.now());
  assert.equal((await voiceStatus(f.DB,a,'car')).until,'2028-10-12');
});

test('po odhlášení nelze znovu načíst PDF ani přehled',async t=>{
  const f=await setup(t);await f.create();
  const a=await f.login('a'),staff=await f.login('staff'),grant=f.grant('invoice');
  await f.call(staff,{op:'offer',grant,visit:'v',recipient:'a',confirm:'yes'});
  await f.call(a,{op:'accept',visit:'v',grant});
  for (const url of ['','?doc='+grant,'?doc='+grant+'&download=1']){
    const res=await f.call(a,null,url);assert.equal(res.status,200);
    assert.match(res.headers.get('Cache-Control'),/no-store/);
  }
  assert.equal((await f.call(a,{op:'logout'})).status,303);
  assert.equal((await f.call(a)).status,401);
  assert.equal((await f.call(a,null,'?doc='+grant)).status,401);
});

test('po osmi hodinách je potřeba nově ověřit účetní',async t=>{
  const f=await setup(t),staff=await f.login('staff');
  t.mock.timers.tick(8*3600000-1);assert.equal((await f.call(staff)).status,200);
  t.mock.timers.tick(1);
  assert.equal((await f.call(staff,{op:'card',confirm:'yes',recipient:'a'})).status,401);
});

test('neúspěšné uložení PDF nevytvoří nabídku bez souboru',async t=>{
  const f=await setup(t);
  f.env.DOCUMENTS.put=async()=>null;
  await assert.rejects(f.create());
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_document').get().n,0);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_grant').get().n,0);
});

test('návrat do aplikace během ověřování nabídne zadání už doručené SMS',async t=>{
  const f=await setup(t),key=await f.start(await f.issue());
  t.mock.timers.tick(150000);
  const html=await (await f.call(key,null,path)).text();
  assert.ok(html.includes('id="otp"'),'Chybí pole pro doručenou SMS.');
  assert.doesNotMatch(html,/Test A|Fabia|test-a/);
  assert.equal(f.sms.length,1);
  assert.equal((await f.confirm(key)).status,303);
});

test('při návratu po pěti minutách už pole staré SMS není dostupné',async t=>{
  const f=await setup(t),key=await f.start(await f.issue());
  t.mock.timers.tick(300000);
  const page=await (await f.call(key,null,path)).text();
  assert.doesNotMatch(page,/id="otp"/);assert.match(page,/id="card"/);
  assert.equal(f.sms.length,1);
});

test('opožděné potvrzení odeslání předchozí SMS nenahradí nové ověření',async t=>{
  const f=await setup(t),card=await f.issue(),sent=Promise.withResolvers(),release=Promise.withResolvers();
  f.env.SMS.send=async msg=>{
    f.sms.push(msg);
    if(f.sms.length===1){sent.resolve();await release.promise;}
    return true;
  };
  const earlier=f.start(card);await sent.promise;
  t.mock.timers.tick(61000);
  const latest=await f.start(card);
  release.resolve();
  assert.ok(!(await earlier),'Stará odpověď by přepsala údaj o novém ověřování.');
  assert.equal((await f.confirm(latest)).status,303);
});

test('po pěti chybách se po návratu vyžaduje nová žádost',async t=>{
  const f=await setup(t),key=await f.start(await f.issue());
  const bad=f.sms[0].code==='222222'?'333333':'222222';
  for(let n=0;n<5;n++)await f.confirm(key,bad);
  const page=await (await f.call(key,null,path)).text();
  assert.ok(!page.includes('id="otp"') && page.includes('id="card"'));
});

test('dvojí souběžné vložení faktury nezanechá druhý soubor',async t=>{
  const f=await setup(t);
  const calls=await Promise.allSettled([f.create(),f.create()]);
  assert.equal(calls.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_document').get().n,1);
  assert.equal(f.objects.size,1);
});

async function pendingPdf(t){
  const f=await setup(t);await f.create();
  const a=await f.login('a'),staff=await f.login('staff'),grant=f.grant('invoice');
  await f.call(staff,{op:'offer',grant,visit:'v',recipient:'a',confirm:'yes'});
  await f.call(a,{op:'accept',visit:'v',grant});
  const started=Promise.withResolvers(),release=Promise.withResolvers();
  const get=f.env.DOCUMENTS.get;
  f.env.DOCUMENTS.get=async k=>{started.resolve();await release.promise;return get(k);};
  const loading=f.call(a,null,'?doc='+grant+'&download=1');
  await started.promise;
  return {f,a,loading,release,grant};
}

for (const reason of ['odhlášení','ztráta telefonu','vypršení přihlášení','stažení dokladu servisem','výměna telefonu']){
  test('před vydáním pomalu načítaného PDF se zkontroluje změna oprávnění – '+reason,async t=>{
    const {f,a,loading,release}=await pendingPdf(t);
    if(reason==='odhlášení') await f.call(a,{op:'logout'});
    if(reason==='ztráta telefonu') await blockLostDevice(f.DB,'a',f.env.STOP_JOURNAL);
    if(reason==='vypršení přihlášení') t.mock.timers.tick(30*86400000);
    if(reason==='stažení dokladu servisem') f.sql.prepare('UPDATE js_document SET withdrawn_at=?').run(Date.now());
    if(reason==='výměna telefonu') await f.login('a');
    release.resolve();
    const res=await loading;
    assert.equal(res.status,404);
    assert.equal((await res.arrayBuffer()).byteLength,0);
  });
}

test('pomalé úložiště bez změny oprávnění vydá původní PDF',async t=>{
  const {loading,release}=await pendingPdf(t);
  t.mock.timers.tick(9000);release.resolve();
  const res=await loading;
  assert.equal(res.status,200);assert.equal(await res.text(),'%PDF-fixture');
});

test('po potvrzeném neuložení lze bez duplicit opakovat import',async t=>{
  const f=await setup(t),put=f.env.DOCUMENTS.put;
  f.env.DOCUMENTS.put=()=>null;
  await assert.rejects(f.create());
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_import_pending').get().n,0);
  f.env.DOCUMENTS.put=put;
  await f.create();
  assert.equal(f.objects.size,1);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_import_pending').get().n,0);
});

test('výpadek po zápisu do úložiště ponechá dohledatelný soubor bez zveřejnění',async t=>{
  const f=await setup(t),put=f.env.DOCUMENTS.put;
  f.env.DOCUMENTS.put=(key,bytes)=>{put(key,bytes);throw Error('lost acknowledgement');};
  await assert.rejects(f.create(),/lost acknowledgement/);
  f.env.DOCUMENTS.put=put;
  await assert.rejects(f.create());
  const pending=f.sql.prepare("SELECT object_key FROM js_import_pending WHERE source_key='invoice'").get();
  assert.ok(f.objects.has(pending.object_key));
  assert.equal(f.objects.size,1);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_available').get().n,0);
  assert.doesNotMatch(await (await f.call(await f.login('a'))).text(),/Fabia|invoice/);
});

test('selhání registrace oprávnění po uložení PDF nevytvoří poloviční nabídku',async t=>{
  const f=await setup(t);
  f.sql.exec("CREATE TRIGGER broken_grant BEFORE INSERT ON js_grant BEGIN SELECT RAISE(ABORT,'test grant'); END;");
  await assert.rejects(f.create(),/test grant/);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_document').get().n,0);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_grant').get().n,0);
  assert.ok(f.objects.has(f.sql.prepare('SELECT object_key FROM js_import_pending').get().object_key));
  f.sql.exec('DROP TRIGGER broken_grant');
  await assert.rejects(f.create());
  assert.equal(f.objects.size,1);
  await f.create('service');
  assert.equal(f.sql.prepare('SELECT kind FROM js_available').get().kind,'service');
});

test('při ztrátě potvrzení již dokončené transakce zůstane právě jeden doklad',async t=>{
  const f=await setup(t),batch=f.DB.batch;
  f.DB.batch=stmts=>{batch(stmts);throw Error('already committed');};
  await assert.rejects(f.create(),/already committed/);
  f.DB.batch=batch;
  await assert.rejects(f.create());
  assert.equal(f.objects.size,1);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_import_pending').get().n,0);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_available').get().n,1);
});

test('při 50 souběžných požadavcích na jednu fakturu nastane jen jeden zápis',async t=>{
  const f=await setup(t),put=f.env.DOCUMENTS.put;
  let writes=0;
  f.env.DOCUMENTS.put=async(k,bytes)=>{
    writes++;await new Promise(resolve=>setImmediate(resolve));return put(k,bytes);
  };
  const results=await Promise.allSettled(Array.from({length:50},()=>f.create()));
  assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
  assert.equal(writes,1);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_available').get().n,1);
});

test('přepnutí přihlášení účetní během přenosu nevydá neověřenou nabídku',async t=>{
  const f=await setup(t),put=f.env.DOCUMENTS.put;
  f.env.DOCUMENTS.put=async(k,bytes)=>{await f.login('staff');return put(k,bytes);};
  await assert.rejects(f.create());
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_available').get().n,0);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_import_pending').get().n,1);
});

test('zablokování telefonu během odesílání SMS ukončí probíhající ověřování',async t=>{
  const f=await setup(t),card=await f.issue();
  f.env.SMS.send=async msg=>{f.sms.push(msg);await blockLostDevice(f.DB,'a',f.env.STOP_JOURNAL);return true;};
  const key=await f.start(card);
  assert.ok(!key,'Po zablokování se nesmí uložit probíhající ověření.');
  assert.equal((await f.confirm(key)).status,400);
  assert.equal(f.sql.prepare("SELECT count(*) n FROM js_session WHERE person_id='a'").get().n,0);
});

test('ruční přepis kartičky malými písmeny a s mezerami funguje jednou',async t=>{
  const f=await setup(t);
  const card=(await f.issue()).toLowerCase().match(/.{4}/g).join(' ');
  const key=await f.start(card);
  assert.equal((await f.confirm(key)).status,303);
  t.mock.timers.tick(61000);
  assert.ok(!(await f.start(card)));
  assert.equal(f.sms.length,1);
});

test('po prodeji nelze dodatečně aktivovat hlas za starou zakázku bez dřívějšího hlasu',async t=>{
  const f=await setup(t);
  await f.create();
  await endVehicleVoice(f.DB,f.staff,'a','car');
  assert.equal((await grantVisitVoice(f.DB,f.staff,'a','car','v2')).created,false);
  assert.equal((await voiceStatus(f.DB,await f.actor('a'),'car')).active,false);
});

test('nová návštěva kupujícího neotevře staré doklady a prodávající vidí jen své',async t=>{
  const f=await setup(t);
  await f.create();await f.create('service');
  const a=await f.login('a'),b=await f.login('b'),staff=await f.login('staff');
  const old=[f.grant('invoice'),f.grant('service')];
  for (const grant of old) {
    assert.equal((await f.call(staff,{op:'offer',grant,visit:'v',recipient:'a',confirm:'yes'})).status,303);
    assert.equal((await f.call(a,{op:'accept',visit:'v',grant})).status,303);
  }
  f.staff=await f.actor('staff');
  await grantVisitVoice(f.DB,f.staff,'a','car','v');
  await endVehicleVoice(f.DB,f.staff,'a','car');
  t.mock.timers.tick(86400000);
  f.staff=await f.actor('staff');
  f.sql.exec("INSERT INTO js_visit VALUES ('new','w','car','TEST-NEW',45999,'2026-12-15',NULL)");
  f.sql.prepare("INSERT INTO js_source_review VALUES ('third','new','invoice','test-party','2026-12-15',1,?,NULL)").run(await digest('%PDF-new'));
  await seedFiscal(f.sql,f.DB);
  await registerVerified(f.DB,f.env.DOCUMENTS,f.staff,{kind:'invoice',label:'nová faktura',
    sourceKey:'third',visitId:'new',recipientIds:['b'],bytes:new TextEncoder().encode('%PDF-new')});
  assert.equal((await grantVisitVoice(f.DB,f.staff,'b','car','new')).created,true);
  const grant=f.sql.prepare("SELECT grant_id FROM js_grant WHERE account_id='b'").get().grant_id;
  assert.equal((await f.call(await f.login('staff'),{op:'offer',grant,visit:'new',recipient:'b',confirm:'yes'})).status,303);
  assert.equal((await f.call(b,{op:'accept',visit:'new',grant})).status,303);
  for (const id of old) {
    assert.equal((await f.call(a,null,'?doc='+id)).status,200);
    assert.equal((await f.call(b,null,'?doc='+id)).status,404);
  }
  assert.equal((await f.call(a,null,'?doc='+grant)).status,404);
  assert.equal(await (await f.call(b,null,'?doc='+grant)).text(),'%PDF-new');
  assert.doesNotMatch(await (await f.call(a)).text(),/nová faktura|#hlas=/);
  assert.match(await (await f.call(b)).text(),/Servisní knížka \(0\)/);
});

test('změna provozovny účetní ukončí původní přihlášení',async t=>{
  const f=await setup(t);await f.create();
  const staff=await f.login('staff');
  f.sql.exec("UPDATE js_person SET workshop_id='w2' WHERE person_id='staff'");
  assert.equal((await f.call(staff)).status,401);
});

test('opětovné povolení účtu neobnoví starou relaci ani SMS',async t=>{
  const f=await setup(t),a=await f.login('a'),key=await f.start(await f.issue());
  f.sql.exec("UPDATE js_person SET disabled_at=1 WHERE person_id='a';UPDATE js_person SET disabled_at=NULL WHERE person_id='a'");
  assert.equal((await f.call(a)).status,401);
  assert.equal((await f.confirm(key)).status,400);
});

for (const who of ['a','staff']) {
  test('odhlášení při sestavování přehledu skryje rozpracovanou stránku účtu '+who,async t=>{
    const f=await setup(t);await f.create();
    const staff=await f.login('staff');
    await f.call(staff,{op:'offer',visit:'v',recipient:'a',grant:f.grant('invoice'),confirm:'yes'});
    const cookie=who==='a'?await f.login('a'):staff;
    const prepare=f.DB.prepare;
    let interrupted=false;
    f.DB.prepare=query=>{
      const stmt=prepare(query);
      if(!interrupted && /FROM js_available/.test(query) && /ORDER BY completed_on DESC/.test(query)){
        const read=stmt.all;
        stmt.all=()=>{const result=read();interrupted=true;
          f.sql.prepare('DELETE FROM js_session WHERE person_id=?').run(who);return result;};
      }
      return stmt;
    };
    const res=await f.call(cookie);
    assert.ok(interrupted);assert.equal(res.status,401);
    assert.doesNotMatch(await res.text(),/Fabia|000001|Test A|invoice/);
  });
}

test('prodej jednoho vozu neukončí hlas u druhého vozu ani u dalšího účtu',async t=>{
  const f=await setup(t);
  f.sql.exec("UPDATE js_visit SET vehicle_id='car2' WHERE visit_id='v2'");
  for(const args of [['a','car','v'],['a','car2','v2'],['b','car','v']]){
    assert.equal((await grantVisitVoice(f.DB,f.staff,...args)).created,true);
  }
  assert.deepEqual(await endVehicleVoice(f.DB,f.staff,'a','car'),{ended:1,recorded:true});
  assert.equal((await endVehicleVoice(f.DB,f.staff,'a','car')).ended,0);
  const a=await f.actor('a'),b=await f.actor('b');
  assert.equal((await voiceStatus(f.DB,a,'car')).active,false);
  assert.equal((await voiceStatus(f.DB,a,'car2')).active,true);
  assert.equal((await voiceStatus(f.DB,b,'car')).active,true);
});

test('ukončení nepříslušnou dílnou, po odhlášení nebo bez vazby nemění práva',async t=>{
  const f=await setup(t);
  await grantVisitVoice(f.DB,f.staff,'a','car','v');
  assert.equal((await endVehicleVoice(f.DB,await f.actor('other'),'a','car')).recorded,false);
  assert.equal((await endVehicleVoice(f.DB,f.staff,'a','car2')).recorded,false);
  await f.login('staff');
  assert.equal((await endVehicleVoice(f.DB,f.staff,'a','car')).recorded,false);
  assert.equal((await voiceStatus(f.DB,await f.actor('a'),'car')).active,true);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_voice_cutoff').get().n,0);
});

test('chyba ukončení hlasu vrátí i zápis o ukončení vztahu k vozu',async t=>{
  const f=await setup(t);
  await grantVisitVoice(f.DB,f.staff,'a','car','v');
  f.sql.exec("CREATE TRIGGER broken BEFORE UPDATE ON js_voice_visit BEGIN SELECT RAISE(ABORT,'test'); END;");
  await assert.rejects(endVehicleVoice(f.DB,f.staff,'a','car'));
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_voice_cutoff').get().n,0);
  assert.equal((await voiceStatus(f.DB,await f.actor('a'),'car')).active,true);
});

test('po ukončení lze hlas znovu schválit až za novější zakázku',async t=>{
  const f=await setup(t);await f.create();
  await endVehicleVoice(f.DB,f.staff,'a','car');
  f.sql.exec("UPDATE js_visit SET completed_on='2026-12-14' WHERE visit_id='v2'");
  assert.equal((await grantVisitVoice(f.DB,f.staff,'a','car','v2')).created,false);
  t.mock.timers.tick(86400000);
  f.sql.exec("INSERT INTO js_visit VALUES ('later','w','car','NEXT',50000,'2026-12-15',NULL)");
  assert.equal((await grantVisitVoice(f.DB,await f.actor('staff'),'a','car','later')).created,true);
});

async function currentOverview(f,cookie) {
  const view=await f.call(cookie);
  assert.equal(view.status,200);
  const html=await view.text();
  const stamp=html.match(/data-stamp="([a-f0-9]{64})"/)?.[1];
  assert.ok(stamp);
  assert.ok(view.headers.get('Content-Security-Policy').includes("nonce-"+html.match(/<script nonce="([^"]+)"/)[1]));
  return {op:'overview',stamp};
}

test('ověření přehledu nevrací údaje a původní stav neplatí při výměně přihlášení',async t=>{
  const f=await setup(t),a=await f.login('a'),b=await f.login('b');
  const op=await currentOverview(f,a);
  for (const [cookie,code] of [[a,204],[b,409],['',401]]){
    const res=await f.call(cookie,op);
    assert.equal(res.status,code);
    assert.equal(await res.text(),'');
    assert.match(res.headers.get('Cache-Control'),/no-store/);
  }
  assert.equal((await f.call(a,{...op,other:'x'})).status,403);
  const replacement=await f.login('a');
  assert.equal((await f.call(replacement,op)).status,409);
  assert.equal((await f.call(a,op)).status,401);
});

test('přehled reaguje na předání, převzetí, zrušení PDF a ukončení hlasu jen u dotčeného účtu',async t=>{
  const f=await setup(t);await f.create();
  await grantVisitVoice(f.DB,f.staff,'a','car','v');
  const a=await f.login('a'),b=await f.login('b'),staff=await f.login('staff');
  const first=await currentOverview(f,a),other=await currentOverview(f,b);
  const grant=f.grant('invoice');
  await f.call(staff,{op:'offer',grant,visit:'v',recipient:'a',confirm:'yes'});
  assert.equal((await f.call(a,first)).status,409);
  const second=await currentOverview(f,a),office=await currentOverview(f,staff);
  await f.call(a,{op:'accept',visit:'v',grant});
  assert.equal((await f.call(a,second)).status,409);
  assert.equal((await f.call(staff,office)).status,409);
  const third=await currentOverview(f,a);
  f.sql.prepare('UPDATE js_document SET withdrawn_at=?').run(Date.now());
  assert.equal((await f.call(a,third)).status,409);
  const fourth=await currentOverview(f,a);
  await endVehicleVoice(f.DB,await f.actor('staff'),'a','car');
  assert.equal((await f.call(a,fourth)).status,409);
  assert.equal((await f.call(b,other)).status,204);
});

test('odvolání dokladu při sestavování přehledu nepředá starou stránku',async t=>{
  const f=await setup(t);await f.create();
  const a=await f.login('a'),staff=await f.login('staff');
  const grant=f.grant('invoice');
  await f.call(staff,{op:'offer',grant,visit:'v',recipient:'a',confirm:'yes'});
  const prepare=f.DB.prepare;
  f.DB.prepare=query=>{
    const stmt=prepare(query);
    if(query.includes('ORDER BY completed_on DESC, offered_at DESC')){
      const read=stmt.all;
      stmt.all=()=>{const result=read();
        f.sql.prepare('UPDATE js_document SET withdrawn_at=?').run(Date.now());return result;};
    }
    return stmt;
  };
  const res=await f.call(a);
  assert.equal(res.status,409);
  assert.doesNotMatch(await res.text(),/Fabia|000001|invoice/);
});
