import test from 'node:test';
import assert from 'node:assert/strict';
import {checkInvoice,checkRepair,missingRestrictions} from './protection.mjs';

const party=ID=>({Party:{PartyIdentification:{ID}}});
const invoice={DocumentType:'1',ID:'26FV00100',IssueDate:'2026-12-10',
  AccountingSupplierParty:party('DEMO'),AccountingCustomerParty:party('CUSTOMER')};
const verified={kind:'invoice',number:'26FV00100',issuedOn:'2026-12-10',issuer:'DEMO',
  ledger:'TEST',period:'2026',series:'26FV',customer:'CUSTOMER'};
const credit={...invoice,DocumentType:'2',ID:'26DD00015',
  OriginalDocumentReferences:{OriginalDocumentReference:[{ID:invoice.ID}]}};
const checkedCredit={...verified,kind:'credit',number:credit.ID,series:'26DD',
  original:{...verified,sourceKey:'original'}};

test('ověřená faktura má vlastní číslo',()=>{
  assert.equal(checkInvoice(invoice,verified).number,'26FV00100');
});
test('jiná řada v novém roce zůstane samostatnou fakturou',()=>{
  const number='27FV00100',issuedOn='2027-01-03';
  assert.equal(checkInvoice({...invoice,ID:number,IssueDate:issuedOn},
    {...verified,period:'2027',series:'27FV',number,issuedOn}).number,number);
});
test('přesná vazba dobropisu na původní fakturu',()=>{
  assert.equal(checkInvoice(credit,checkedCredit).original,'original');
});
for(const [name,patch] of [
  ['nesprávný název pole',{DocumentType:undefined,DocumentTypeCode:'1'}],
  ['zálohová faktura',{DocumentType:'4'}],
  ['nepodporovaný vrubopis',{DocumentType:'3'}],
  ['chybějící úvodní nula',{ID:'26FV0100'}],
  ['změněné datum',{IssueDate:'2027-01-01'}],
  ['jiný odběratel',{AccountingCustomerParty:party('OTHER')}],
  ['chybějící Party',{AccountingSupplierParty:{PartyIdentification:{ID:'DEMO'}}}]
]) test('ruční kontrola · '+name,()=>assert.throws(()=>checkInvoice({...invoice,...patch},verified)));
for(const [name,refs] of [
  ['prázdný odkaz',[]],['jiná faktura',[{ID:'25FV00100'}]],
  ['více odkazů',[{ID:invoice.ID},{ID:'other'}]],['neshoda UUID',[{ID:invoice.ID,UUID:'other'}]]
]) test('dobropis · '+name,()=>assert.throws(()=>checkInvoice({...credit,
  OriginalDocumentReferences:{OriginalDocumentReference:refs}},checkedCredit)));
test('datum vystavení nenahradí chybějící účetní období',()=>{
  assert.throws(()=>checkInvoice(invoice,{...verified,period:''}));
});
test('při stejném čísle nesmí dobropis změnit odběratele',()=>{
  assert.throws(()=>checkInvoice(credit,{...checkedCredit,original:{...checkedCredit.original,customer:'other'}}));
});
const block={stop_id:'b',rule:'lost',target:'a'};
const stop={stop_id:'s',order:'JOB-1',account_id:'a',source_key:'invoice',file_hash:'demo',fiscal_key:'test',
  workshop_id:'w',staff_id:'desk',reason:'recipient',note:'Ověřeno',closed_at:123};
const reviewer={role:'staff',staffId:'supervisor',workshopId:'w'};
const evidence={...stop,incident:'CASE-1',checked:true};
const encode=row=>JSON.stringify(row);
test('shodné zákazy faktur nezakryjí pozdější blokaci telefonu',()=>{
  assert.equal(missingRestrictions([stop,block],[stop],encode)[0].stop_id,'b');
});
test('stejný počet, jiný účastník',()=>{
  assert.throws(()=>missingRestrictions([block],[{...block,target:'b'}],encode));
});
test('žádné automatické odstranění místního zákazu',()=>{
  assert.throws(()=>missingRestrictions([block],[block,stop],encode));
});
test('duplicitní položka v archivu',()=>{
  assert.throws(()=>missingRestrictions([stop,stop],[],encode));
});
test('opakovaná obnova nic dalšího nedoplní',()=>{
  assert.equal(missingRestrictions([block,stop],[stop,block],encode).length,0);
});
test('jiný pracovník má odpovídající podklady pro dorovnání',()=>{
  assert.equal(checkRepair(stop,reviewer,evidence).target,stop.stop_id);
});
for(const [name,actor,proof] of [
  ['stejná účetní',{staffId:'desk'},{}],['zákazník',{role:'customer'},{}],
  ['jiná provozovna',{workshopId:'other'},{}],['jiný příjemce',{},{account_id:'b'}],
  ['jiný otisk',{},{file_hash:'other'}],['jiná zakázka',{},{order:'different'}],
  ['jiná provozovna v podkladu',{},{workshop_id:'other'}],['změněná poznámka',{},{note:'Jiný podklad'}],
  ['jiný čas',{},{closed_at:125}],['chybí potvrzení',{},{checked:false}],
  ['chybí číslo případu',{},{incident:''}]
]) test('zamítnuté dorovnání · '+name,()=>assert.throws(()=>checkRepair(stop,
  {...reviewer,...actor},{...evidence,...proof})));
