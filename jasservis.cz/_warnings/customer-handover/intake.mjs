// Internal adapter for an independently reviewed document. NEVER expose this
// as an upload route. The trusted importer must check PDF content, original
// identifiers, the visit, and the subject entitled to this specific file.
import {id} from './handover.mjs';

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
  const reserveTime = Date.now();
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
  const stored = await bucket.put(key,bytes,{httpMetadata:{contentType:'application/pdf'}});
  if (!stored) {
    await release.run();
    throw new Error('Soubor se nepodařilo uložit.');
  }
  const now = Date.now();
  // Scalar lookups intentionally feed NOT NULL columns. Any missing or disabled
  // participant, wrong workshop, stale session or duplicate fails the batch.
  const insert = db.prepare(`
    INSERT INTO js_document
      (document_id,visit_id,kind,label,amount_heller,source_key,object_key,verified_at)
    VALUES (?,(SELECT v.visit_id FROM js_visit v
      JOIN js_person p ON p.workshop_id = v.workshop_id
      JOIN js_session s ON s.person_id = p.person_id
      WHERE v.visit_id = ? AND v.workshop_id = ? AND v.completed_on IS NOT NULL
        AND v.cancelled_at IS NULL AND p.person_id = ? AND p.role = 'staff'
        AND p.disabled_at IS NULL AND s.token_hash = ? AND s.expires_at > ?
        AND EXISTS(SELECT 1 FROM js_import_pending WHERE source_key=? AND object_key=?)),
      ?,?,?,?,?,?)`).bind(doc,visit,workshop,reviewer,staff.hash,now,
                          sourceKey.trim(),key,kind,label.trim(),amountHeller,sourceKey.trim(),key,now);
  const grants = recipients.map(account=>db.prepare(`
    INSERT INTO js_grant (grant_id,document_id,account_id,approved_by,approved_at)
      VALUES (?,?,(SELECT person_id FROM js_person
        WHERE person_id = ? AND role = 'customer' AND disabled_at IS NULL),?,?)`)
      .bind(crypto.randomUUID(),doc,account,reviewer,now));
  await db.batch([insert,...grants,release]);
  return doc;
}
