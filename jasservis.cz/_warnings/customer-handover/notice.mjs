// Private prototype. No HTTP entry point, scheduler or production gateway.
// The provider adapter must authenticate results and correlate by messageId.
// Only a definitive negative result may be mapped to 'failed'.
import {id} from './handover.mjs';

const eligible=`
  SELECT a.contact_ref FROM js_delivery d JOIN js_activation a
    ON a.account_id=d.account_id AND a.workshop_id=d.workshop_id
  WHERE d.request_key=js_notice.request_key AND a.activated_at IS NOT NULL
    AND EXISTS(SELECT 1 FROM js_grant g JOIN js_available v USING(grant_id)
      WHERE g.delivery_key=d.request_key AND v.account_id=d.account_id
        AND v.visit_id=d.visit_id AND v.workshop_id=d.workshop_id
        AND v.cancelled_at IS NULL AND v.accepted_at IS NULL)`;

// Opt-in by trusted server only. An opaque contact reference is versioned
// whenever the verified channel changes. No actual phone numbers in this row.
export async function queueNotice(db,key) {
  return db.prepare(`UPDATE js_notice SET state='queued',message_id=?,contact_ref=(${eligible})
    WHERE request_key=? AND state='off' AND EXISTS(${eligible}) RETURNING message_id`)
    .bind(crypto.randomUUID(),id(key)).first();
}

async function applyResult(db,messageId,result) {
  if (result?.messageId!==messageId || !['submitted','confirmed','failed'].includes(result.state)) return;
  await db.prepare(`UPDATE js_notice SET state=?
    WHERE message_id=? AND state IN ('unknown','submitted')`).bind(result.state,messageId).run();
}

export async function dispatchNotice(db,key,gateway) {
  // Reserve before I/O. A crash or lost response leaves an uncertain outcome.
  // Time alone cannot convert an uncertain attempt into a failed one.
  const row=await db.prepare(`UPDATE js_notice SET state=CASE
    WHEN contact_ref=(${eligible}) THEN 'unknown' ELSE 'cancelled' END
    WHERE request_key=? AND state='queued' RETURNING state,message_id,contact_ref`)
    .bind(id(key)).first();
  if (row?.state!=='unknown') return;
  let result;
  try {
    result=await gateway.send({messageId:row.message_id,contact:row.contact_ref,
      text:'J&S SERVIS – V aplikaci máte nové dokumenty k převzetí.'});
  } catch { return; }
  await applyResult(db,row.message_id,result);
}

export async function checkNotice(db,key,gateway) {
  const row=await db.prepare(`SELECT message_id FROM js_notice WHERE request_key=?
    AND state IN ('unknown','submitted') AND message_id IS NOT NULL`).bind(id(key)).first();
  if (!row) return;
  let result;
  try { result=await gateway.status(row.message_id); } catch { return; }
  await applyResult(db,row.message_id,result);
}
