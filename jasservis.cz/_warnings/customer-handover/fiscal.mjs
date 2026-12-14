import {digest} from './session.mjs';

// Trusted import only. Never accept these fields from a recipient or infer
// them from an uploaded filename. Preserve leading zeros and punctuation.
export async function fiscalKey({issuer,ledger,period,series,number,kind}) {
  if(!['invoice','credit'].includes(kind)) throw new Error('Druh účetního dokladu chybí.');
  const parts=[issuer,ledger,period,series,number].map(value=>{
    if(typeof value!=='string'||!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,79}$/.test(value.trim()))
      throw new Error('Čeká na kontrolu údajů účetního dokladu.');
    return value.trim().toUpperCase();
  });
  return digest(JSON.stringify(['fiscal-v1',kind,...parts]));
}

export async function bindFiscalIdentity(db,source,details) {
  const key=await fiscalKey(details);
  const added=await db.prepare(`INSERT INTO js_fiscal_identity(source_key,workshop_id,kind,fiscal_key)
    SELECT s.source_key,v.workshop_id,s.kind,? FROM js_source_review s JOIN js_visit v USING(visit_id)
    WHERE s.source_key=? AND s.kind=? AND v.workshop_id=?
    ON CONFLICT DO NOTHING RETURNING fiscal_key`)
    .bind(key,source,details.kind,details.workshopId).first();
  if(!added && !await db.prepare(`SELECT 1 FROM js_fiscal_identity
    WHERE source_key=? AND workshop_id=? AND kind=? AND fiscal_key=?`)
    .bind(source,details.workshopId,details.kind,key).first())
    throw new Error('Čeká na kontrolu. Ověřte původní doklad, jeho číslo a účetní řadu.');
  return key;
}
