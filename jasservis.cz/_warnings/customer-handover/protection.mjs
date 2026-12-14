// Trusted internal records. Validation of the source XML/PDF and the accounting
// period is separate. Never infer the ledger, series or year from IssueDate.
const hold=()=>{throw new Error('Čeká na kontrolu podkladů.');};
const present=value=>typeof value==='string' && value.trim()!=='' && value===value.trim();
export function checkInvoice(invoice,verified) {
  const who=party=>party?.Party?.PartyIdentification?.ID;
  const kind=({'1':'invoice','2':'credit'})[invoice?.DocumentType];
  if(!['1','2'].includes(invoice?.DocumentType)||invoice.DocumentTypeCode!==undefined||
    !verified||kind!==verified.kind||invoice.ID!==verified.number||
    ![verified.number,verified.ledger,verified.series,verified.period,verified.issuer,verified.customer].every(present)||
    !/^\d{4}-\d{2}-\d{2}$/.test(invoice.IssueDate)||!Number.isFinite(Date.parse(invoice.IssueDate))||
    new Date(invoice.IssueDate).toISOString().slice(0,10)!==invoice.IssueDate||
    invoice.IssueDate!==verified.issuedOn||who(invoice.AccountingSupplierParty)!==verified.issuer||
    who(invoice.AccountingCustomerParty)!==verified.customer) hold();
  if(kind==='invoice') {
    if(invoice.OriginalDocumentReferences!=null||verified.original!=null) hold();
    return {kind,number:invoice.ID,original:null};
  }
  // The staged adapter supplies a list. Ambiguous/multi-invoice corrections
  // are for manual review, even when the file is allowed by the schema.
  const refs=invoice.OriginalDocumentReferences?.OriginalDocumentReference;
  const orig=verified.original;
  if(!Array.isArray(refs)||refs.length!==1||!present(refs[0]?.ID)||
    !orig||orig.kind!=='invoice'||!present(orig.sourceKey)||orig.number!==refs[0].ID||
    orig.customer!==verified.customer||orig.issuer!==verified.issuer||
    (refs[0].UUID!=null&&(!present(refs[0].UUID)||refs[0].UUID!==orig.uuid))||
    (refs[0].IssueDate!=null&&refs[0].IssueDate!==orig.issuedOn)) hold();
  return {kind,number:invoice.ID,original:orig.sourceKey};
}

// An older local set can be repaired only from the verified external head.
// Never silently drop a local restriction or overwrite a conflicting record.
export function missingRestrictions(archive,local,encode) {
  const index=new Map(archive.map(row=>[row.stop_id,row]));
  if(index.size!==archive.length) hold();
  for(const row of local) {
    const saved=index.get(row.stop_id);
    if(!saved||encode(saved)!==encode(row)) hold();
    index.delete(row.stop_id);
  }
  return [...index.values()];
}

// A repair concerns exactly one externally reserved operation. The reviewer
// comes from the authenticated service, never from a browser form.
export function checkRepair(saved,reviewer,evidence) {
  if(!saved||!reviewer||!evidence||reviewer.role!=='staff'||!present(reviewer.staffId)||
    reviewer.workshopId!==saved.workshop_id||reviewer.staffId===saved.staff_id||
    !present(evidence.incident)||!/^[A-Za-z0-9_-]{3,48}$/.test(evidence.incident)||evidence.checked!==true||
    !present(saved.order)||!present(saved.workshop_id)||!present(saved.note)||
    !['order','stop_id','workshop_id','account_id','source_key','file_hash','fiscal_key','staff_id','reason','note','closed_at']
      .every(k=>Object.hasOwn(saved,k)&&Object.hasOwn(evidence,k)&&saved[k]===evidence[k])) hold();
  return {incident:evidence.incident,reviewer:reviewer.staffId,target:saved.stop_id};
}
