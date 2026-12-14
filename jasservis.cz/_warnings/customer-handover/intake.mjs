// Internal adapter for an independently reviewed document. NEVER expose this
// as an upload route. The trusted importer must check PDF content, original
// identifiers, the visit, and the subject entitled to this specific file.
import {id,calendarDate,Conflict} from './handover.mjs';

// Internal only. Supply the verified work order and its independent recipient
// decision, never values taken from the offer form. Cannot override js_candidate.
export async function prepareTransfer(db,staff,order) {
  if (staff?.role!=='staff'||!staff.hash||order.checked!==true) throw new Error('Chybí ověření zakázky.');
  const now=Date.now();
  const added=await db.prepare(`
    INSERT INTO js_transfer_case(case_id,basis,prepared_by,prepared_at)
    SELECT ?,c.basis,p.person_id,? FROM js_transfer_basis c
    JOIN js_person p ON p.workshop_id=c.workshop_id JOIN js_session s ON s.person_id=p.person_id
    WHERE p.role='staff' AND p.disabled_at IS NULL AND p.person_id=? AND p.workshop_id=?
      AND s.token_hash=? AND s.expires_at>? AND c.source_key=? AND c.visit_id=? AND c.visit_label=?
      AND c.vehicle_id=? AND c.account_id=? AND c.role_id=? AND c.represented_party=?
      AND c.completed_on=? AND c.file_hash=? AND c.issued_on=? AND c.kind=? AND c.original_source IS ?
      AND EXISTS(SELECT 1 FROM js_visit v WHERE v.visit_id=c.visit_id AND v.cancelled_at IS NULL)
    ON CONFLICT(basis) DO UPDATE SET basis=excluded.basis RETURNING case_id`)
    .bind(crypto.randomUUID(),now,staff.staffId,staff.workshopId,staff.hash,now,order.sourceKey,
      order.visitId,order.visitLabel,order.vehicleId,order.accountId,order.roleId,order.partyId,
      order.completedOn,order.fileHash,order.issuedOn,order.kind,order.originalSource??null).first();
  if (!added) throw new Error('Čeká na kontrolu. Ověřte údaje na zakázkovém listu.');
  return added.case_id;
}

// Internal adapter for an independently attested work order, never a form.
export async function attestTransfer(db,staff,order) {
  const key=await prepareTransfer(db,staff,order);
  const now=Date.now();
  const row=await db.prepare(`
    INSERT INTO js_transfer_review(case_id,reviewer,checked_at)
    SELECT k.case_id,p.person_id,? FROM js_transfer_case k JOIN js_transfer_basis b USING(basis)
    JOIN js_person p ON p.workshop_id=b.workshop_id JOIN js_session s ON s.person_id=p.person_id
    JOIN js_visit v ON v.visit_id=b.visit_id
    WHERE k.case_id=? AND v.cancelled_at IS NULL
      AND NOT EXISTS(SELECT 1 FROM js_document d WHERE d.source_key=b.source_key)
      AND p.role='staff' AND p.disabled_at IS NULL
      AND p.person_id=? AND p.workshop_id=? AND s.token_hash=? AND s.expires_at>?
    ON CONFLICT DO NOTHING RETURNING case_id`)
    .bind(now,key,staff.staffId,staff.workshopId,staff.hash,now).first();
  if(!row) throw new Conflict();
}

export async function transferCase(db,staff,key) {
  const row=await db.prepare(`SELECT * FROM js_review_queue
    WHERE case_id=? AND workshop_id=? AND checked_at IS NULL AND issued_on<=?`)
    .bind(key,staff.workshopId,calendarDate(Date.now())).first();
  if (!row) throw new Conflict();
  return row;
}

// Recheck the live case and session in the very statement that records the decision.
// This creates no grant and never offers, reopens or downloads a document.
export async function confirmTransfer(db,staff,row,until) {
  const now=Date.now();
  if (now>=until || staff.role!=='staff') throw new Conflict();
  const saved=await db.prepare(`
    INSERT INTO js_transfer_review(case_id,reviewer,checked_at)
    SELECT c.case_id,p.person_id,? FROM js_review_queue c
    JOIN js_person p ON p.workshop_id=c.workshop_id JOIN js_session s ON s.person_id=p.person_id
    WHERE c.case_id=? AND c.basis=? AND c.label=? AND c.held_at=? AND c.checked_at IS NULL
      AND c.recipient=? AND c.model=? AND c.vin_end=? AND c.issued_on<=? AND c.workshop_id=? AND p.role='staff' AND p.person_id=?
      AND p.disabled_at IS NULL AND s.token_hash=? AND s.expires_at>?
    ON CONFLICT DO NOTHING RETURNING case_id`)
    .bind(now,row.case_id,row.basis,row.label,row.held_at,row.recipient,row.model,row.vin_end,calendarDate(now),
      staff.workshopId,staff.staffId,staff.hash,now).first();
  if (!saved) throw new Conflict();
}

export async function registerVerified(db,bucket,staff,review) {
  if (staff?.role !== 'staff' || !staff.hash) throw new Error('Chybí schválení servisem.');
  const {kind,label,sourceKey,amountHeller=null,bytes,recipientIds} = review;
  const visit = id(review.visitId);
  const workshop = id(staff.workshopId);
  const reviewer = id(staff.staffId);
  if (!['invoice','credit','service'].includes(kind) ||
      typeof label !== 'string' || !label.trim() || label.length > 120 ||
      typeof sourceKey !== 'string' || !sourceKey.trim() || sourceKey.length > 256 ||
      (amountHeller !== null && (!Number.isSafeInteger(amountHeller) || kind==='service')) ||
      !(bytes instanceof Uint8Array) || bytes.length < 5 ||
      new TextDecoder().decode(bytes.subarray(0,5)) !== '%PDF-' ||
      !Array.isArray(recipientIds) || !recipientIds.length || recipientIds.length > 20 ||
      new Set(recipientIds).size !== recipientIds.length) {
    throw new Error('Neúplné podklady pro předání.');
  }
  const recipients = Array.from(recipientIds,id);
  const doc = crypto.randomUUID();
  const key = 'docs/'+crypto.randomUUID()+'.pdf';
  // Bind the upload to the independently reviewed bytes. Copy first so a
  // caller cannot swap the content while awaiting the database.
  const snapshot=new Uint8Array(bytes);
  const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',snapshot)),
    n=>n.toString(16).padStart(2,'0')).join('');
  const reserveTime = Date.now();
  const source=sourceKey.trim();
  const recipientsSql=recipients.map(()=>'?').join(',');
  const stopped=await db.prepare(`
    SELECT x.closed_at FROM js_stop_scope x JOIN js_person p USING(workshop_id)
    JOIN js_session s ON s.person_id=p.person_id
    WHERE x.workshop_id=? AND (x.file_hash=? OR x.source_key=?) AND x.account_id IN (${recipientsSql})
      AND p.person_id=? AND p.role='staff' AND p.disabled_at IS NULL AND s.token_hash=? AND s.expires_at>?
    LIMIT 1`).bind(workshop,hash,source,...recipients,reviewer,staff.hash,reserveTime).first();
  if (stopped) throw new Error('Předání tohoto dokladu příjemci bylo trvale uzavřeno dne '+
    calendarDate(stopped.closed_at).split('-').reverse().join('. ')+'.');
  const verified=await db.prepare(`
    SELECT e.vehicle_id,e.completed_on,e.issued_on,e.party_id,
      json_group_object(e.account_id,e.invoice_grant) AS original_grants FROM js_eligible e
    WHERE e.source_key=? AND e.visit_id=? AND e.kind=? AND e.workshop_id=? AND e.file_hash=? AND e.issued_on<=?
      AND e.account_id IN (${recipientsSql})
    GROUP BY e.vehicle_id,e.completed_on,e.issued_on,e.party_id
    HAVING count(DISTINCT e.account_id)=?`)
    .bind(source,visit,kind,workshop,hash,calendarDate(reserveTime),...recipients,recipients.length).first();
  if (!verified) {
    await db.prepare(`
      INSERT INTO js_import_hold(workshop_id,visit_id,source_key,label,held_at,file_hash,held_kind,intended)
      SELECT v.workshop_id,v.visit_id,?,?,?,?,?,? FROM js_visit v
      JOIN js_person p ON p.workshop_id=v.workshop_id JOIN js_session s USING(person_id)
      WHERE v.visit_id=? AND v.workshop_id=? AND v.cancelled_at IS NULL
        AND p.person_id=? AND p.role='staff' AND p.disabled_at IS NULL
        AND s.token_hash=? AND s.expires_at>?
        AND NOT EXISTS(SELECT 1 FROM js_document WHERE source_key=?)
      ON CONFLICT(workshop_id,visit_id,source_key) DO UPDATE SET
        label=excluded.label,held_at=excluded.held_at,file_hash=excluded.file_hash,
        held_kind=excluded.held_kind,intended=excluded.intended`)
      .bind(source,label.trim(),reserveTime,hash,kind,JSON.stringify(recipients),visit,workshop,reviewer,staff.hash,Date.now(),source).run();
    throw new Error('Čeká na kontrolu. Ověřte doklad, příjemce a vztah k vozidlu ke dni servisu.');
  }
  const eligible = await db.prepare(`
    INSERT INTO js_import_pending(source_key,object_key,started_at)
    SELECT ?,?,? FROM js_visit v JOIN js_person p ON p.workshop_id = v.workshop_id
    JOIN js_session s ON s.person_id = p.person_id
    WHERE v.visit_id = ? AND v.workshop_id = ? AND v.completed_on IS NOT NULL
      AND v.cancelled_at IS NULL AND p.person_id = ? AND p.role = 'staff'
      AND p.disabled_at IS NULL AND s.token_hash = ? AND s.expires_at > ?
      AND NOT EXISTS (SELECT 1 FROM js_document WHERE source_key = ?)
      AND (SELECT count(*) FROM js_person WHERE role = 'customer' AND disabled_at IS NULL
        AND person_id IN (${recipients.map(()=>'?').join(',')})) = ?
    ON CONFLICT(source_key) DO NOTHING RETURNING object_key`)
    .bind(sourceKey.trim(),key,reserveTime,visit,workshop,reviewer,staff.hash,reserveTime,sourceKey.trim(),
          ...recipients,recipients.length).first();
  if (!eligible) throw new Error('Zkontrolujte zakázku, příjemce a případnou duplicitu.');
  // Release only our own reservation on a definite non-write. On timeout or
  // database errors retain the key, so a retry cannot strand a second PDF.
  const release = db.prepare('DELETE FROM js_import_pending WHERE source_key=? AND object_key=?')
    .bind(sourceKey.trim(),key);
  const stored = await bucket.put(key,snapshot,{httpMetadata:{contentType:'application/pdf'}});
  if (!stored) {
    await release.run();
    throw new Error('Soubor se nepodařilo uložit.');
  }
  const now = Date.now();
  // Scalar lookups intentionally feed NOT NULL columns. Any missing or disabled
  // participant, wrong workshop, stale session or duplicate fails the batch.
  const insert = db.prepare(`
    INSERT INTO js_document
      (document_id,visit_id,kind,label,amount_heller,source_key,object_key,verified_at,
       vehicle_at_review,service_on,issued_on,party_id,file_hash)
    VALUES (?,(SELECT v.visit_id FROM js_visit v
      JOIN js_person p ON p.workshop_id = v.workshop_id
      JOIN js_session s ON s.person_id = p.person_id
      WHERE v.visit_id = ? AND v.workshop_id = ? AND v.completed_on IS NOT NULL
        AND v.cancelled_at IS NULL AND p.person_id = ? AND p.role = 'staff'
        AND p.disabled_at IS NULL AND s.token_hash = ? AND s.expires_at > ?
        AND EXISTS(SELECT 1 FROM js_import_pending WHERE source_key=? AND object_key=?)),
      ?,?,?,?,?,?,?,?,?,?,?)`).bind(doc,visit,workshop,reviewer,staff.hash,now,
                          sourceKey.trim(),key,kind,label.trim(),amountHeller,source,key,now,
                          verified.vehicle_id,verified.completed_on,verified.issued_on,verified.party_id,hash);
  const originals=JSON.parse(verified.original_grants);
  const grants = recipients.map(account=>db.prepare(`
    INSERT INTO js_grant (grant_id,document_id,account_id,role_id,invoice_grant,approved_by,approved_at)
      VALUES (?,?,?,(SELECT e.role_id FROM js_eligible e WHERE e.source_key=? AND e.visit_id=?
        AND e.workshop_id=? AND e.kind=? AND e.account_id=? AND e.vehicle_id=?
        AND e.completed_on=? AND e.issued_on=? AND e.party_id IS ? AND e.file_hash=? AND e.invoice_grant IS ?
        ORDER BY e.role_id LIMIT 1),?,?,?)`)
      .bind(crypto.randomUUID(),doc,account,source,visit,workshop,kind,account,
        verified.vehicle_id,verified.completed_on,verified.issued_on,verified.party_id,hash,originals[account],originals[account],reviewer,now));
  const resolve=db.prepare('DELETE FROM js_import_hold WHERE workshop_id=? AND visit_id=? AND source_key=?')
    .bind(workshop,visit,source);
  await db.batch([insert,...grants,release,resolve]);
  return doc;
}

// Correct a misdirected assignment without creating a second copy of the
// source. Only an independently checked back-office order may call this.
// The new grant still requires the separate offer and acceptance steps.
export async function correctRecipient(db,staff,order) {
  if (staff?.role!=='staff'||order.checked!==true) throw new Conflict();
  const now=Date.now(),grant=crypto.randomUUID();
  const row=await db.prepare(`
    INSERT INTO js_grant(grant_id,document_id,account_id,role_id,invoice_grant,approved_by,approved_at)
    SELECT ?,d.document_id,e.account_id,e.role_id,e.invoice_grant,p.person_id,?
    FROM js_document d JOIN js_eligible e ON e.source_key=d.source_key
      AND e.visit_id=d.visit_id AND e.kind=d.kind AND e.file_hash=d.file_hash
      AND e.party_id IS d.party_id AND e.vehicle_id=d.vehicle_at_review
      AND e.completed_on=d.service_on AND e.issued_on=d.issued_on
    JOIN js_visit v ON v.visit_id=d.visit_id
    JOIN js_person p ON p.workshop_id=e.workshop_id JOIN js_session s ON s.person_id=p.person_id
    WHERE d.withdrawn_at IS NULL AND v.cancelled_at IS NULL AND d.source_key=? AND d.file_hash=?
      AND e.account_id=? AND e.role_id=? AND e.represented_party=? AND e.visit_id=? AND e.vehicle_id=?
      AND e.kind=? AND v.visit_label=? AND e.issued_on<=? AND e.workshop_id=?
      AND p.role='staff' AND p.disabled_at IS NULL AND p.person_id=? AND s.token_hash=? AND s.expires_at>?
      AND EXISTS(SELECT 1 FROM js_file_stop x WHERE x.source_key=d.source_key AND x.file_hash=d.file_hash
        AND x.workshop_id=v.workshop_id AND x.account_id<>e.account_id AND x.reason='recipient')
      AND NOT EXISTS(SELECT 1 FROM js_grant old WHERE old.document_id=d.document_id
        AND old.account_id=e.account_id)
    ON CONFLICT DO NOTHING RETURNING grant_id`)
    .bind(grant,now,order.sourceKey,order.fileHash,order.accountId,order.roleId,order.partyId,
      order.visitId,order.vehicleId,order.kind,order.visitLabel,calendarDate(now),staff.workshopId,
      staff.staffId,staff.hash,now).first();
  if (!row) throw new Conflict();
  return row.grant_id;
}
