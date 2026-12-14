// Internal adapter for an independently reviewed document. NEVER expose this
// as an upload route. The trusted importer must check PDF content, original
// identifiers, the visit, and the subject entitled to this specific file.
import {id,calendarDate} from './handover.mjs';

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
  const verified=await db.prepare(`
    SELECT e.vehicle_id,e.completed_on,e.issued_on,e.party_id FROM js_eligible e
    WHERE e.source_key=? AND e.visit_id=? AND e.kind=? AND e.workshop_id=? AND e.file_hash=? AND e.issued_on<=?
      AND e.account_id IN (${recipientsSql})
    GROUP BY e.vehicle_id,e.completed_on,e.issued_on,e.party_id
    HAVING count(DISTINCT e.account_id)=?`)
    .bind(source,visit,kind,workshop,hash,calendarDate(reserveTime),...recipients,recipients.length).first();
  if (!verified) {
    await db.prepare(`
      INSERT INTO js_import_hold(workshop_id,visit_id,source_key,label,held_at)
      SELECT v.workshop_id,v.visit_id,?,?,? FROM js_visit v
      JOIN js_person p ON p.workshop_id=v.workshop_id JOIN js_session s USING(person_id)
      WHERE v.visit_id=? AND v.workshop_id=? AND v.cancelled_at IS NULL
        AND p.person_id=? AND p.role='staff' AND p.disabled_at IS NULL
        AND s.token_hash=? AND s.expires_at>?
        AND NOT EXISTS(SELECT 1 FROM js_document WHERE source_key=?)
      ON CONFLICT(workshop_id,visit_id,source_key) DO NOTHING`)
      .bind(source,label.trim(),reserveTime,visit,workshop,reviewer,staff.hash,Date.now(),source).run();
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
  const grants = recipients.map(account=>db.prepare(`
    INSERT INTO js_grant (grant_id,document_id,account_id,role_id,approved_by,approved_at)
      VALUES (?,?,?,(SELECT e.role_id FROM js_eligible e WHERE e.source_key=? AND e.visit_id=?
        AND e.workshop_id=? AND e.kind=? AND e.account_id=? AND e.vehicle_id=?
        AND e.completed_on=? AND e.issued_on=? AND e.party_id IS ? AND e.file_hash=?
        ORDER BY e.role_id LIMIT 1),?,?)`)
      .bind(crypto.randomUUID(),doc,account,source,visit,workshop,kind,account,
        verified.vehicle_id,verified.completed_on,verified.issued_on,verified.party_id,hash,reviewer,now));
  const resolve=db.prepare('DELETE FROM js_import_hold WHERE workshop_id=? AND visit_id=? AND source_key=?')
    .bind(workshop,visit,source);
  await db.batch([insert,...grants,release,resolve]);
  return doc;
}
