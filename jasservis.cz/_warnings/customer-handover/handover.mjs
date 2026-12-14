import {guardedPDF} from './pdf-stream.mjs';
// Server-side domain functions for an isolated build. Only worker.mjs handles HTTP.
// Only a trusted server adapter may supply the actor AFTER checking staff rights
// or a current customer session. Never use a request body to construct the actor.
export class Conflict extends Error {}
const dayMs = 86400000;
const prague = new Intl.DateTimeFormat('en-CA', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Europe/Prague'
});

export function id(value) {
  if (typeof value !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(value)) {
    throw new Error('Neplatný identifikátor.');
  }
  return value;
}

export function calendarDate(ms) {
  const values = Object.fromEntries(prague.formatToParts(ms).map(p => [p.type, p.value]));
  return [values.year, values.month, values.day].join('-');
}

// Calendar anniversary, including a leap-day visit and the full final local day.
function voiceEnd(completed) {
  const [year, month, day] = completed.split('-').map(Number);
  const last = new Date(Date.UTC(year + 2, month, 0)).getUTCDate();
  return new Date(Date.UTC(year + 2, month - 1, Math.min(last, day))).toISOString().slice(0, 10);
}

function requireCustomer(actor) {
  if (actor?.role !== 'customer') throw new Error('Chybí ověřený zákazník.');
  return id(actor.accountId);
}

function requireStaff(actor) {
  if (actor?.role !== 'staff') throw new Error('Chybí oprávnění servisu.');
  return {staff: id(actor.staffId), workshop: id(actor.workshopId)};
}

function selection(grantIds) {
  if (!Array.isArray(grantIds) || grantIds.length < 1 || grantIds.length > 20 ||
      new Set(grantIds).size !== grantIds.length) throw new Error('Neplatný výběr dokladů.');
  return JSON.stringify(Array.from(grantIds,id).sort());
}

// Store the complete request only if every grant is still valid. The trigger
// offers all selected items together and creates a single inactive notice.
export async function offer(db,staff,visitId,recipientId,grantIds,requestKey) {
  const who=requireStaff(staff);
  const visit=id(visitId), account=id(recipientId), key=id(requestKey);
  const items=selection(grantIds), now=Date.now();
  const added=await db.prepare(`
    INSERT INTO js_delivery(request_key,workshop_id,staff_id,visit_id,account_id,selection,created_at)
    SELECT ?,?,?,?,?,?,? FROM js_session s JOIN js_person p USING(person_id)
    WHERE p.role='staff' AND p.workshop_id=? AND p.person_id=? AND p.disabled_at IS NULL
      AND s.token_hash=? AND s.expires_at>?
      AND (SELECT count(*) FROM js_available
        WHERE grant_id IN (SELECT value FROM json_each(?))
          AND workshop_id=? AND visit_id=? AND account_id=? AND completed_on<=?
          AND offered_at IS NULL AND cancelled_at IS NULL)=?
    ON CONFLICT(request_key) DO NOTHING RETURNING request_key`)
    .bind(key,who.workshop,who.staff,visit,account,items,now,
      who.workshop,who.staff,staff.hash,now,items,who.workshop,visit,account,calendarDate(now),grantIds.length).first();
  if (added) return;
  const old=await deliveryStatus(db,staff,key);
  if (!old || old.visit_id!==visit || old.account_id!==account || old.selection!==items) throw new Conflict();
}

export async function deliveryStatus(db,staff,requestKey) {
  const who=requireStaff(staff);
  return db.prepare(`
    SELECT d.selection,d.account_id,d.visit_id,n.state AS notice,
      count(*) AS total,
      SUM(CASE WHEN a.grant_id IS NULL OR (a.cancelled_at IS NOT NULL AND a.accepted_at IS NULL)
        THEN 1 ELSE 0 END) AS unavailable,
      SUM(CASE WHEN a.accepted_at IS NOT NULL THEN 1 ELSE 0 END) AS accepted
    FROM js_delivery d JOIN js_notice n USING(request_key)
    JOIN js_grant g ON g.delivery_key=d.request_key
    LEFT JOIN js_available a ON a.grant_id=g.grant_id
    JOIN js_person p ON p.person_id=d.staff_id AND p.workshop_id=d.workshop_id
    JOIN js_session s ON s.person_id=p.person_id
    WHERE d.request_key=? AND d.staff_id=? AND d.workshop_id=?
      AND p.role='staff' AND p.disabled_at IS NULL AND s.token_hash=? AND s.expires_at>?
    GROUP BY d.request_key`).bind(id(requestKey),who.staff,who.workshop,staff.hash,Date.now()).first();
}

export async function accept(db,customer,visitId,grantIds) {
  const account=requireCustomer(customer), now=Date.now();
  const {results}=await db.prepare(`
    UPDATE js_grant SET accepted_at=?
    WHERE grant_id IN (
      WITH chosen AS MATERIALIZED (
        SELECT grant_id FROM js_available
        WHERE grant_id IN (SELECT value FROM json_each(?)) AND account_id=? AND visit_id=?
          AND completed_on<=? AND offered_at IS NOT NULL AND accepted_at IS NULL AND cancelled_at IS NULL
          AND EXISTS (SELECT 1 FROM js_session s WHERE s.token_hash=? AND s.person_id=? AND s.expires_at>?)
      )
      SELECT grant_id FROM chosen WHERE (SELECT count(*) FROM chosen)=?
    ) RETURNING grant_id`)
    .bind(now,selection(grantIds),account,id(visitId),calendarDate(now),customer.hash,account,now,grantIds.length).all();
  if (results.length!==grantIds.length) throw new Conflict();
  return {count:results.length,state:'accepted',at:now};
}

// No notification is sent when an offer is prepared.
export async function workshopQueue(db, staff) {
  const {workshop} = requireStaff(staff);
  const {results} = await db.prepare(`
    SELECT grant_id, visit_id, account_id, recipient, model, vin_end, visit_label,
      completed_on, mileage, label, kind, amount_heller, offered_at, accepted_at, sender, notice, invoice_label
    FROM js_available
    WHERE workshop_id = ? AND completed_on <= ?
      AND (cancelled_at IS NULL OR accepted_at IS NOT NULL)
    ORDER BY completed_on DESC, visit_id, account_id, kind, grant_id`)
    .bind(workshop,calendarDate(Date.now())).all();
  return results;
}

export async function workshopStatus(db, staff, visitId, recipientId) {
  const {workshop} = requireStaff(staff);
  const {results} = await db.prepare(`
    SELECT grant_id, kind, offered_at, accepted_at,
      CASE WHEN accepted_at IS NOT NULL THEN 'accepted'
           WHEN offered_at IS NOT NULL THEN 'pending' ELSE 'ready' END AS state
    FROM js_available
    WHERE workshop_id = ? AND visit_id = ? AND account_id = ? AND (cancelled_at IS NULL OR accepted_at IS NOT NULL)
    ORDER BY kind, grant_id`).bind(workshop, id(visitId), id(recipientId)).all();
  return results;
}

export async function withdraw(db, staff, visitId, recipientId, grantId) {
  const who = requireStaff(staff);
  const now = Date.now();
  const changed = await db.prepare(`
    UPDATE js_grant SET revoked_at = ?, revoked_by = ?
    WHERE grant_id = ? AND offered_at IS NOT NULL
      AND accepted_at IS NULL AND revoked_at IS NULL
      AND grant_id IN (SELECT grant_id FROM js_available
        WHERE visit_id = ? AND workshop_id = ? AND account_id = ?)
      AND EXISTS (SELECT 1 FROM js_session s JOIN js_person p USING(person_id)
        WHERE s.token_hash = ? AND s.person_id = ? AND s.expires_at > ?
          AND p.disabled_at IS NULL)
    RETURNING grant_id`)
    .bind(now,who.staff,id(grantId),id(visitId),who.workshop,id(recipientId),
          staff.hash,who.staff,now).first();
  if (!changed) throw new Conflict('Doklad už nelze vzít zpět.');
}

// A staff preview names one already accepted grant. Re-evaluate the exact
// scope, the current workshop and the staff session on the final write.
const acceptedScope = `
  FROM js_available a JOIN js_person p ON p.workshop_id=a.workshop_id
  JOIN js_session s ON s.person_id=p.person_id
  WHERE a.grant_id=? AND a.account_id=? AND a.visit_id=? AND a.workshop_id=?
    AND a.accepted_at IS NOT NULL AND p.person_id=? AND p.role='staff'
    AND p.disabled_at IS NULL AND s.token_hash=? AND s.expires_at>?`;

export async function acceptedGrant(db,actor,visit,recipient,grant) {
  const who=requireStaff(actor);
  const row=await db.prepare(`SELECT a.grant_id,a.account_id,a.document_id,a.visit_id,
    a.visit_label,a.vehicle_id,a.model,a.vin_end,a.label,a.kind,a.amount_heller,
    a.completed_on,a.mileage,a.recipient,a.accepted_at ${acceptedScope}`)
    .bind(id(grant),id(recipient),id(visit),who.workshop,who.staff,actor.hash,Date.now()).first();
  if (!row) throw new Conflict();
  return row;
}

export async function revokeAccepted(db,actor,row,reason,until) {
  const who=requireStaff(actor);
  const now=Date.now();
  if (now>=until) throw new Conflict();
  // Inserting the event and closing the grant succeed or fail together.
  const changed=await db.prepare(`
    INSERT INTO js_revocation(grant_id,account_id,document_id,workshop_id,staff_id,reason,revoked_at)
    SELECT a.grant_id,a.account_id,a.document_id,a.workshop_id,p.person_id,?,?
    ${acceptedScope}
      AND a.document_id=? AND a.vehicle_id=? AND a.accepted_at=?
      AND a.label=? AND a.recipient=? AND a.amount_heller IS ? AND a.kind=?
      AND a.visit_label=? AND a.completed_on=? AND a.mileage IS ?
      AND a.model=? AND a.vin_end=?
    RETURNING grant_id`).bind(reason,now,row.grant_id,row.account_id,row.visit_id,who.workshop,
      who.staff,actor.hash,now,row.document_id,row.vehicle_id,row.accepted_at,
      row.label,row.recipient,row.amount_heller,row.kind,row.visit_label,row.completed_on,
      row.mileage,row.model,row.vin_end).first();
  if (!changed) throw new Conflict();
}

export async function vehicles(db, customer) {
  const account = requireCustomer(customer);
  const {results} = await db.prepare(`
    SELECT vehicle_id, model, vin_end FROM js_vehicle WHERE vehicle_id IN (
      SELECT vehicle_id FROM js_available WHERE account_id = ? AND offered_at IS NOT NULL
        AND (cancelled_at IS NULL OR accepted_at IS NOT NULL)
      UNION
      SELECT v.vehicle_id FROM js_voice_visit h JOIN js_visit v USING(visit_id)
        WHERE h.account_id = ? AND h.ended_at IS NULL
          AND v.cancelled_at IS NULL AND v.completed_on <= ?
    ) ORDER BY model, vehicle_id`).bind(account,account,calendarDate(Date.now())).all();
  return results;
}

export async function myDocuments(db, customer, vehicleId) {
  const account = requireCustomer(customer);
  const {results} = await db.prepare(`
    SELECT grant_id, visit_id, kind, label, amount_heller, mileage, invoice_grant, invoice_label,
           completed_on, offered_at, accepted_at
    FROM js_available
    WHERE account_id = ? AND vehicle_id = ? AND offered_at IS NOT NULL
      AND (cancelled_at IS NULL OR accepted_at IS NOT NULL)
    ORDER BY completed_on DESC, offered_at DESC, grant_id`).bind(account, id(vehicleId)).all();
  const groups = {pending: [], serviceBook: [], invoices: []};
  for (const row of results) {
    if (row.accepted_at === null) groups.pending.push(row);
    else if (row.kind === 'service') groups.serviceBook.push(row);
    else groups.invoices.push(row);
  }
  const corrections=new Map();
  for (const row of groups.invoices) if (row.invoice_grant) {
    if (!corrections.has(row.invoice_grant)) corrections.set(row.invoice_grant,[]);
    corrections.get(row.invoice_grant).push(row);
  }
  groups.invoices=groups.invoices.filter(r=>!r.invoice_grant)
    .flatMap(row=>[row,...(corrections.get(row.grant_id)??[])]);
  return groups;
}

// Call for every open and download. Never return storage keys to the browser.
export async function openDocument(db, bucket, customer, grantId, download, journal, initial) {
  const account = requireCustomer(customer);
  // Start a fresh primary read for every block, even with D1 read replicas.
  const lookup = () => (db.withSession ? db.withSession('first-primary') : db).prepare(`
    SELECT object_key FROM js_available
    WHERE grant_id = ? AND account_id = ?
      AND offered_at IS NOT NULL AND accepted_at IS NOT NULL
      AND EXISTS (SELECT 1 FROM js_session s WHERE s.person_id = account_id
        AND s.token_hash = ? AND s.expires_at > ?)`)
    .bind(id(grantId), account, customer.hash, Date.now()).first();
  const row = await lookup();
  const object = row ? await bucket.get(row.object_key) : null;
  const headers = {'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff'};
  if (!object) return new Response(null, {status: 404, headers});
  // Storage may have waited while access was revoked. Recheck before any
  // response bytes leave the worker. Never reuse the first lookup's time.
  let authorized = false;
  try {
    const now=Date.now();
    authorized=!!(await db.prepare(`
      INSERT INTO js_event(happened_at,actor_id,action,target_id)
      SELECT ?,a.account_id,?,a.grant_id FROM js_available a
      JOIN js_session s ON s.person_id=a.account_id
      WHERE a.grant_id=? AND a.account_id=? AND a.object_key=?
        AND a.offered_at IS NOT NULL AND a.accepted_at IS NOT NULL
        AND s.token_hash=? AND s.expires_at>? RETURNING event_id`)
      .bind(now,download?'pdf_download_authorized':'pdf_inline_authorized',
        id(grantId),account,row.object_key,customer.hash,now).first());
  } finally {
    if (!authorized && typeof object.body?.cancel === 'function') {
      try { await object.body.cancel(); } catch { /* No response will use it. */ }
    }
  }
  if (!authorized) return new Response(null,{status:404,headers});
  const stream=guardedPDF(object.body,async()=>{
    if((await lookup())?.object_key!==row.object_key) return false;
    const state=await journal.head();
    return state.mode==='open' && state.version===initial.version && state.hash===initial.hash;
  });
  return new Response(stream, {headers: {
    ...headers, 'Content-Type': 'application/pdf',
    'Content-Disposition': (download ? 'attachment' : 'inline')+'; filename="dokument.pdf"',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'; sandbox",
    'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow'
  }});
}

// No PDF, QR, pricing or session events change the voice entitlement.
export async function voiceStatus(db, customer, vehicleId) {
  const account = requireCustomer(customer);
  const now = Date.now();
  const today = calendarDate(now);
  const row = await db.prepare(`
    SELECT MAX(v.completed_on) AS completed
    FROM js_visit v JOIN js_voice_visit h ON h.visit_id = v.visit_id
    JOIN js_person p ON p.person_id = h.account_id
    JOIN js_session s ON s.person_id = p.person_id
    WHERE p.role = 'customer' AND p.disabled_at IS NULL
      AND s.token_hash = ? AND s.expires_at > ?
      AND h.account_id = ? AND v.vehicle_id = ? AND h.ended_at IS NULL
      AND v.cancelled_at IS NULL AND v.completed_on <= ?`)
    .bind(customer.hash, now, account, id(vehicleId), today).first();
  if (!row?.completed) return {active:false, until:null, remind:false};
  const until = voiceEnd(row.completed);
  const left = (Date.parse(until) - Date.parse(today)) / dayMs;
  return {active: left >= 0, until, remind: left >= 0 && left <= 30};
}

// Trusted workshop integration only. The caller must independently verify the
// customer/vehicle relationship at handover. Never infer it from an invoice,
// the VIN, a QR scan, or a browser request. No public route grants voice.
export async function grantVisitVoice(db,staff,customerId,vehicleId,visitId) {
  const who = requireStaff(staff);
  const now = Date.now();
  const day = calendarDate(now);
  const row = await db.prepare(`
    INSERT INTO js_voice_visit (account_id,visit_id,approved_at,approved_by)
      SELECT c.person_id,v.visit_id,?,p.person_id
      FROM js_visit v JOIN js_person p ON p.workshop_id = v.workshop_id
      JOIN js_session s ON s.person_id = p.person_id
      JOIN js_person c ON c.person_id = ?
      WHERE v.visit_id = ? AND v.vehicle_id = ? AND v.workshop_id = ?
        AND v.completed_on <= ? AND v.cancelled_at IS NULL
        AND p.person_id = ? AND p.role = 'staff' AND p.disabled_at IS NULL
        AND s.token_hash = ? AND s.expires_at > ?
        AND c.role = 'customer' AND c.disabled_at IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM js_voice_cutoff stop
          WHERE stop.account_id=c.person_id AND stop.vehicle_id=v.vehicle_id
            AND stop.workshop_id=v.workshop_id AND stop.ended_on>=v.completed_on
        )
        AND NOT EXISTS (
          SELECT 1 FROM js_voice_visit old JOIN js_visit prior USING(visit_id)
          WHERE old.account_id = c.person_id AND prior.vehicle_id = v.vehicle_id
            AND prior.workshop_id = v.workshop_id AND old.ended_at IS NOT NULL
            AND old.ended_on >= v.completed_on
        )
      ON CONFLICT(account_id,visit_id) DO NOTHING
      RETURNING visit_id`)
    .bind(now,id(customerId),id(visitId),id(vehicleId),who.workshop,day,
          who.staff,staff.hash,now).first();
  return {created:!!row};
}

// Close ALL visits of this workshop for the specified customer and vehicle.
// Otherwise cancelling only the latest visit could reveal an earlier entitlement.
// Does not grant access to the buyer or change invoice/document permissions.
export async function endVehicleVoice(db,staff,customerId,vehicleId) {
  const who = requireStaff(staff);
  const now = Date.now();
  const day = calendarDate(now);
  const account = id(customerId), vehicle = id(vehicleId);
  // Only for a verified relationship in this workshop. A document can establish
  // a prior link for ending voice, but can never confer a voice entitlement.
  const cutoff = db.prepare(`
    INSERT INTO js_voice_cutoff(account_id,vehicle_id,workshop_id,ended_on,ended_at,ended_by)
    SELECT ?,?,?,?, ?,p.person_id FROM js_person p JOIN js_session s USING(person_id)
    WHERE p.person_id=? AND p.workshop_id=? AND p.role='staff' AND p.disabled_at IS NULL
      AND s.token_hash=? AND s.expires_at>?
      AND EXISTS (
        SELECT 1 FROM js_visit v WHERE v.vehicle_id=? AND v.workshop_id=?
        AND (EXISTS (SELECT 1 FROM js_voice_visit h WHERE h.visit_id=v.visit_id AND h.account_id=?)
          OR EXISTS (SELECT 1 FROM js_document d JOIN js_grant g USING(document_id)
            WHERE d.visit_id=v.visit_id AND g.account_id=? AND g.revoked_at IS NULL
              AND d.withdrawn_at IS NULL))
      )
    ON CONFLICT(account_id,vehicle_id,workshop_id) DO UPDATE SET
      ended_on=excluded.ended_on,ended_at=excluded.ended_at,ended_by=excluded.ended_by
    WHERE excluded.ended_at>=js_voice_cutoff.ended_at
    RETURNING account_id`).bind(account,vehicle,who.workshop,day,now,who.staff,who.workshop,
      staff.hash,now,vehicle,who.workshop,account,account);
  const close = db.prepare(`
    UPDATE js_voice_visit SET ended_at = ?, ended_on = ?, ended_by = ?
    WHERE account_id = ? AND ended_at IS NULL AND visit_id IN (
      SELECT v.visit_id FROM js_visit v JOIN js_person p ON p.workshop_id = v.workshop_id
      JOIN js_session s ON s.person_id = p.person_id
      WHERE v.vehicle_id = ? AND v.workshop_id = ?
        AND p.person_id = ? AND p.role = 'staff' AND p.disabled_at IS NULL
        AND s.token_hash = ? AND s.expires_at > ?
    ) RETURNING visit_id`).bind(now,day,who.staff,account,vehicle,who.workshop,who.staff,staff.hash,now);
  const [saved,closed] = await db.batch([cutoff,close]);
  return {ended:closed.results.length, recorded:saved.results.length===1};
}
