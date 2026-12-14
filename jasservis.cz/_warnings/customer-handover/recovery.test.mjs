import {blockLostDevice} from './session.mjs';
import {repairInterruptedStop} from './recovery.mjs';
import {bindInvoiceExtract} from './fiscal.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fixture} from './fixture.test-kit.mjs';
import {setup} from './casework.test-kit.mjs';
import {digest} from './session.mjs';
import {bindFiscalIdentity,fiscalKey} from './fiscal.mjs';
import {reconcileStops} from './recovery.mjs';

const details={workshopId:'w',issuer:'DEMO',ledger:'TEST',period:'2026',series:'A',number:'invoice',kind:'invoice'};
const bytes=s=>new TextEncoder().encode('%PDF-'+s);
async function close(f) {
  const form=await f.form(f.staff,'close');
  assert.ok(form);
  return (await f.call(f.staff,form)).status;
}
function save(t,f) {
  const dir=mkdtempSync(join(tmpdir(),'js-test-'));
  const path=join(dir,'copy.sqlite');
  f.sql.prepare('VACUUM INTO ?').run(path);
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  return async()=>{
    const restored=await fixture({path,journal:f.env.STOP_JOURNAL,objects:new Map(f.objects)});
    t.after(()=>restored.sql.close());
    return restored;
  };
}

test('klíč dokladu zachová nuly a rozliší vydavatele, agendu, období, řadu i typ',async()=>{
  const base={...details,number:'001'};
  const key=await fiscalKey(base);
  assert.equal(await fiscalKey({...base,series:' a ',filename:'new.pdf'}),key);
  for(const part of [{issuer:'Y'},{ledger:'Z'},{period:'2027'},{series:'B'},{number:'1'},{kind:'credit'}])
    assert.notEqual(await fiscalKey({...base,...part}),key);
  for(const part of [{period:null},{series:' '},{issuer:42},{number:'\n\t'},{kind:'other'}])
    await assert.rejects(fiscalKey({...base,...part}));
});
test('jiný klíč zdroje nemůže přebrat stejné číslo dokladu ve stejné řadě',async t=>{
  const f=await setup(t);
  f.sql.exec(`INSERT INTO js_source_review SELECT 'alias',visit_id,kind,party_id,issued_on,verified,file_hash,NULL
    FROM js_source_review WHERE source_key='invoice'`);
  await assert.rejects(bindFiscalIdentity(f.DB,'alias',details),/Čeká na kontrolu/);
  await assert.rejects(bindFiscalIdentity(f.DB,'invoice',{...details,number:'2'}));
  await assert.rejects(bindFiscalIdentity(f.DB,'alias',{...details,workshopId:'w2'}));
  await assert.rejects(f.add({sourceKey:'alias'}),/Čeká na kontrolu/);
  assert.equal(f.objects.size,0);
  assert.throws(()=>f.sql.exec("DELETE FROM js_fiscal_identity"));
  assert.throws(()=>f.sql.exec("UPDATE js_fiscal_identity SET kind='credit'"));
});
test('nový export se změněnými bajty a názvem nepřekoná trvalé uzavření',async t=>{
  const f=await setup(t);
  f.sql.exec("UPDATE js_source_review SET verified=0 WHERE source_key='invoice'");
  await assert.rejects(f.add(),/Čeká na kontrolu/);
  assert.equal(await close(f),303);
  f.sql.prepare("UPDATE js_source_review SET verified=1,file_hash=? WHERE source_key='invoice'").run(await digest('%PDF-new'));
  await assert.rejects(f.add({label:'NEW',bytes:bytes('new')}),/trvale uzavřeno/);
  assert.equal(f.objects.size,0);
  const doc=await f.add({label:'NEW',bytes:bytes('new'),recipientIds:['b']});
  assert.equal(await f.pdf(await f.take(doc,'b'),'b'),200);
});
test('samostatný ověřený dobropis se stejným číslem v jiné kategorii lze převzít',async t=>{
  const f=await setup(t);
  await f.take(await f.add());
  f.sql.prepare(`INSERT INTO js_source_review VALUES('adjust','v','credit','test-party','2026-11-18',1,?,'invoice')`)
    .run(await digest('%PDF-adjust'));
  await bindFiscalIdentity(f.DB,'adjust',{...details,kind:'credit'});
  const doc=await f.add({label:'CREDIT',sourceKey:'adjust',kind:'credit',bytes:bytes('adjust')});
  assert.equal(await f.pdf(await f.take(doc)),200);
});
test('nedostupná kontrolní evidence zastaví přehled, PDF i aktivaci bez odeslání SMS',async t=>{
  const f=await setup(t),g=await f.take(await f.add());
  for(const archive of [undefined,{head(){throw Error('offline');}}]){
    f.env.STOP_JOURNAL=archive;
    assert.equal((await f.call(f.staff)).status,503);
    assert.equal(await f.pdf(g),503);
    assert.equal((await f.call('',null,'aktivace/')).status,503);
    assert.equal((await f.call('',{op:'card',card:'test'},'aktivace/')).status,503);
    assert.equal(f.sms.length,0);
  }
});
test('obnovená databáze nesmí vydat doklad ani před přihlášením přijmout aktivaci',async t=>{
  const f=await setup(t);
  const doc=await f.add({recipientIds:['a','b']}),ga=await f.take(doc),gb=await f.take(doc,'b');
  f.sql.exec("UPDATE js_activation SET card_hash='old',renew_hash='old',challenge_hash='old',otp_hash='otp' WHERE account_id='a'");
  const reopen=save(t,f);
  assert.equal(await close(f),303);
  const old=await reopen(),journal=old.env.STOP_JOURNAL;
  const get=(cookie,g)=>old.call(cookie,null,'?doc='+g);
  assert.equal((await get(f.a,ga)).status,503);
  assert.equal((await old.call('',null,'aktivace/')).status,503);
  assert.equal((await old.call(f.staff)).status,503);
  await assert.rejects(reconcileStops(old.DB,journal));
  journal.pause();
  assert.throws(()=>journal.releaseAfterReview(journal.head().version));
  const result=await reconcileStops(old.DB,journal);
  assert.equal(result.restored,1);
  assert.equal((await old.call(f.a)).status,503);
  assert.equal(old.sql.prepare('SELECT count(*) n FROM js_session').get().n,0);
  assert.equal(old.sql.prepare('SELECT count(*) n FROM js_activation WHERE card_hash IS NOT NULL OR renew_hash IS NOT NULL OR challenge_hash IS NOT NULL OR otp_hash IS NOT NULL').get().n,0);
  assert.equal((await reconcileStops(old.DB,journal)).restored,0);
  assert.equal(old.sql.prepare("SELECT count(*) n FROM js_event WHERE action='file_closed'").get().n,1);
  journal.releaseAfterReview(result.version);
  assert.equal((await get(f.a,ga)).status,401);
  assert.equal((await get(await old.login('a'),ga)).status,404);
  assert.equal((await get(await old.login('b'),gb)).status,200);
});
test('starší databáze s jiným místním ID a jiným PDF rozpozná účetní totožnost při obnově',async t=>{
  const f=await setup(t);
  await f.add();
  assert.equal(await close(f),303);
  const older=await fixture();
  older.env.STOP_JOURNAL=f.env.STOP_JOURNAL;
  // Simulate an earlier import with a different local source ID.
  older.sql.exec("DROP TRIGGER js_fiscal_kept; DELETE FROM js_fiscal_identity WHERE source_key='invoice'; UPDATE js_source_review SET source_key='earlier' WHERE source_key='invoice'");
  older.sql.prepare("UPDATE js_source_review SET file_hash=? WHERE source_key='earlier'").run(await digest('%PDF-early'));
  await bindFiscalIdentity(older.DB,'earlier',details);
  const archive=older.env.STOP_JOURNAL;
  archive.pause();
  const state=await reconcileStops(older.DB,archive);
  archive.releaseAfterReview(state.version);
  const {registerVerified}=await import('./intake.mjs');
  await assert.rejects(registerVerified(older.DB,older.env.DOCUMENTS,await older.actor('staff'),{
    visitId:'v',sourceKey:'earlier',kind:'invoice',label:'EARLY',bytes:bytes('early'),recipientIds:['a']
  }),/trvale uzavřeno/);
  assert.equal(older.sql.prepare("SELECT count(*) n FROM js_eligible WHERE account_id='a' AND source_key='earlier'").get().n,0);
});
test('neúplný, starý či pozměněný export se odmítne před opravou databáze',async t=>{
  const f=await setup(t);
  await f.add({recipientIds:['a','b']});
  const reopen=save(t,f);
  assert.equal(await close(f),303);
  assert.equal(await close(f),303);
  const old=await reopen(),j=old.env.STOP_JOURNAL;
  j.pause();
  const full=j.exportClosed(j.head().version);
  for (const bad of [[],full.slice(0,1),[full[0],full[0]],[full[0],{...full[1],reason:'vehicle'}]]) {
    await assert.rejects(reconcileStops(old.DB,{...j,exportClosed:()=>bad}));
    assert.equal(old.sql.prepare('SELECT count(*) n FROM js_file_stop').get().n,0);
  }
  assert.equal((await reconcileStops(old.DB,j)).restored,2);
});
test('změněný obsah při stejném počtu položek blokuje přístup i automatickou opravu',async t=>{
  const f=await setup(t);
  await f.add();
  assert.equal(await close(f),303);
  f.sql.exec("DROP TRIGGER js_stop_fixed; UPDATE js_file_stop SET note='odlišný obsah'");
  assert.equal((await f.call(f.a)).status,503);
  f.env.STOP_JOURNAL.pause();
  await assert.rejects(reconcileStops(f.DB,f.env.STOP_JOURNAL));
});
test('chyba při druhém zápisu zruší celou opravu a soukromá část zůstane zavřená',async t=>{
  const f=await setup(t);
  await f.add({recipientIds:['a','b']});
  const reopen=save(t,f);
  assert.equal(await close(f),303);
  assert.equal(await close(f),303);
  const old=await reopen(),j=old.env.STOP_JOURNAL;
  j.pause();
  old.sql.exec(`CREATE TRIGGER broken BEFORE INSERT ON js_file_stop WHEN EXISTS(SELECT 1 FROM js_file_stop)
    BEGIN SELECT RAISE(ABORT,'test'); END`);
  await assert.rejects(reconcileStops(old.DB,j));
  assert.equal(old.sql.prepare('SELECT count(*) n FROM js_file_stop').get().n,0);
  assert.equal((await old.call(f.a)).status,503);
});
test('ztráta potvrzení během uzavření neotevře starou zálohu',async t=>{
  const f=await setup(t);
  await f.add();
  const reopen=save(t,f);
  f.env.STOP_JOURNAL.finish=()=>{throw Error('offline');};
  assert.equal(await close(f),503);
  assert.equal(f.env.STOP_JOURNAL.head().mode,'pending');
  assert.equal((await f.call(f.a)).status,503);
  const old=await reopen();
  assert.equal((await old.call(f.staff)).status,503);
  assert.throws(()=>f.env.STOP_JOURNAL.pause());
});
test('přepnutí do údržby během čtení PDF zastaví i rozpracovanou odpověď',async t=>{
  const f=await setup(t),g=await f.take(await f.add());
  const get=f.env.DOCUMENTS.get;
  f.env.DOCUMENTS.get=k=>{f.env.STOP_JOURNAL.pause();return get(k);};
  assert.equal(await f.pdf(g),503);
});

test('obnova se shodným seznamem zákazů také zahodí původní přihlášení',async t=>{
  const f=await setup(t);
  const old=await save(t,f)(),j=old.env.STOP_JOURNAL;
  j.pause();
  const result=await reconcileStops(old.DB,j);
  assert.equal(result.restored,0);
  assert.throws(()=>j.releaseAfterReview(result.version-1));
  j.releaseAfterReview(result.version);
  assert.equal((await old.call(f.staff)).status,401);
  assert.equal((await old.call(await old.login('staff'))).status,200);
});
test('po skončení údržby se nedokončí starší rozpracované čtení',async t=>{
  const f=await setup(t),g=await f.take(await f.add());
  const get=f.env.DOCUMENTS.get,j=f.env.STOP_JOURNAL;
  f.env.DOCUMENTS.get=async k=>{
    const other=await fixture();
    j.pause();
    const result=await reconcileStops(other.DB,j);
    j.releaseAfterReview(result.version);
    return get(k);
  };
  assert.equal(await f.pdf(g),409);
});
test('dvojí odeslání uzavření nevytvoří druhý záznam ani neotevře přístup',async t=>{
  const f=await setup(t),g=await f.take(await f.add());
  const form=await f.form(f.staff,'close');
  const results=await Promise.all([f.call(f.staff,form),f.call(f.staff,form)]);
  assert.equal(results.filter(r=>r.status===303).length,1);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_file_stop').get().n,1);
  assert.equal(f.env.STOP_JOURNAL.head().mode,'open');
  assert.equal(await f.pdf(g),404);
});
test('ztráta kontroly ještě před zahájením zápisu nevytvoří zákaz jen v databázi',async t=>{
  const f=await setup(t);
  await f.add();
  f.env.STOP_JOURNAL.reserve=()=>null;
  assert.equal(await close(f),503);
  assert.equal(f.sql.prepare('SELECT count(*) n FROM js_file_stop').get().n,0);
});

test('obnova starší databáze zachová později nahlášenou ztrátu telefonu',async t=>{
  const f=await setup(t),reopen=save(t,f);
  const j=f.env.STOP_JOURNAL;
  assert.equal(await blockLostDevice(f.DB,'a',j),true);
  assert.equal((await f.call(f.a)).status,401);
  assert.equal((await f.call(f.b)).status,200);
  const old=await reopen();
  assert.equal((await old.call(f.a)).status,503);
  assert.equal((await old.call('',null,'aktivace/')).status,503);
  j.pause();
  const state=await reconcileStops(old.DB,j);
  assert.equal(state.restored,1);
  assert.equal((await old.call(f.a)).status,503);
  j.releaseAfterReview(state.version);
  assert.equal((await old.call(f.a)).status,401);
  await assert.rejects(old.login('a'));
  assert.equal((await old.call(await old.login('b'))).status,200);
});
test('při nedostupné evidenci ztráta zruší přihlášení i místně',async t=>{
  const f=await setup(t);
  f.env.STOP_JOURNAL.reserve=()=>null;
  await assert.rejects(blockLostDevice(f.DB,'a',f.env.STOP_JOURNAL));
  assert.equal(f.sql.prepare("SELECT count(*) n FROM js_session WHERE person_id='a'").get().n,0);
  assert.equal((await f.call(f.a)).status,503);
});
for (const rollback of [true,false]) test('dorovnání přerušeného uzavření · '+(rollback?'starší kopie':'zápis již v databázi'),async t=>{
  const f=await setup(t),g=await f.take(await f.add());
  const lead=await f.actor('lead'),reviewer=await f.actor('desk');
  const reopen=save(t,f),j=f.env.STOP_JOURNAL;
  j.finish=()=>{throw Error('offline');};
  assert.equal(await close(f),503);
  const old=rollback?await reopen():f;
  const evidence={...j.interrupted(j.head().version),checked:true,incident:'T-2026'};
  await assert.rejects(repairInterruptedStop(old.DB,j,reviewer,evidence,()=>true));
  await assert.rejects(repairInterruptedStop(old.DB,j,lead,evidence,()=>false));
  await assert.rejects(repairInterruptedStop(old.DB,j,lead,{...evidence,order:'WRONG'},()=>true));
  assert.equal(j.head().mode,'pending');
  const state=await repairInterruptedStop(old.DB,j,lead,evidence,()=>true);
  assert.equal(state.restored,rollback?1:0);
  assert.equal(j.repairLog().length,1);
  assert.equal(j.repairLog()[0].reviewer,'lead');
  assert.equal((await old.call(f.a)).status,503);
  j.releaseAfterReview(state.version);
  assert.equal((await old.call(await old.login('a'),null,'?doc='+g)).status,404);
});
test('zpochybnění prvního příjmu zastaví oba doklady a nemění původní rozhodnutí',async t=>{
  const f=await setup(t),g=await f.take(await f.add());
  const s=await f.take(await f.add({kind:'service',sourceKey:'service',label:'DSP'}));
  const read=()=>f.sql.prepare("SELECT * FROM js_arrival WHERE visit_id='v'").get();
  const before=read();
  const form={...await f.form(f.staff,'dispute'),workOrder:'TEST-01'};
  assert.equal((await f.call(f.staff,{...form,workOrder:'wrong'})).status,409);
  assert.equal((await f.call(f.staff,form)).status,303);
  assert.deepEqual(read(),before);
  assert.equal(await f.pdf(g),404);
  assert.equal(await f.pdf(s),404);
  assert.match(await f.html(f.staff),/Čeká na schválení vedoucím/);
  assert.equal(await f.form(f.staff,'confirm-intake'),null);
  const consent={...await f.form(f.lead,'confirm-intake'),workOrder:'TEST-01'};
  assert.equal((await f.call(f.staff,consent)).status,409);
  assert.equal((await f.call(f.lead,consent)).status,303);
  assert.deepEqual(read(),before);
  assert.equal(await f.pdf(g),404);
  assert.equal(await f.pdf(s),404);
});
test('obnova zopakuje pozastavení prvního příjmu bez převzetí pozdějšího souhlasu',async t=>{
  const f=await setup(t),g=await f.take(await f.add()),reopen=save(t,f);
  const form={...await f.form(f.staff,'dispute'),workOrder:'TEST-01'};
  assert.equal((await f.call(f.staff,form)).status,303);
  const old=await reopen(),j=old.env.STOP_JOURNAL;
  assert.equal((await old.call(f.a)).status,503);
  j.pause();
  const state=await reconcileStops(old.DB,j);
  j.releaseAfterReview(state.version);
  assert.equal((await old.call(await old.login('a'),null,'?doc='+g)).status,404);
});
test('přepis polí ISDOC musí souhlasit s ověřeným zdrojem a otiskem',async t=>{
  const f=await setup(t);
  const party=ID=>({Party:{PartyIdentification:{ID}}});
  const data={ID:'invoice',DocumentType:'1',IssueDate:'2026-10-12',
    AccountingSupplierParty:party('DEMO'),AccountingCustomerParty:party('client')};
  const checked={...details,customer:'client',partyId:'test-party',issuedOn:'2026-10-12',
    fileHash:await digest('%PDF-fixture')};
  assert.equal(await bindInvoiceExtract(f.DB,'invoice',data,checked),await fiscalKey(details));
  await assert.rejects(bindInvoiceExtract(f.DB,'invoice',data,{...checked,fileHash:await digest('different')}));
});
