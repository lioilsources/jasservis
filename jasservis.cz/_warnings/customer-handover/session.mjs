// Only the trusted identity service or an atomic OTP redemption may issue
// a session, and only immediately after an independent identity check.
const cookie = '__Host-jas-docs';
const hex = bytes => Array.from(bytes, b=>b.toString(16).padStart(2,'0')).join('');
const encode = new TextEncoder();
export const digest = async raw => hex(new Uint8Array(await crypto.subtle.digest('SHA-256',encode.encode(raw))));
const pattern = /^[0-9a-f]{64}$/;

export const randomKey = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export const sessionCookie = (raw,seconds) => cookie+'='+raw+'; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age='+seconds;

export async function afterVerification(db, personId) {
  const raw = randomKey();
  const now = Date.now();
  // One active registration. A replacement closes the old server session.
  const row = await db.prepare(`
    INSERT INTO js_session (person_id,token_hash,verified_at,expires_at)
      SELECT person_id, ?, ?, ? + CASE role WHEN 'customer' THEN 2592000000 ELSE 28800000 END
      FROM js_person WHERE person_id = ? AND disabled_at IS NULL
    ON CONFLICT(person_id) DO UPDATE SET token_hash = excluded.token_hash,
      verified_at = excluded.verified_at, expires_at = excluded.expires_at
    RETURNING expires_at`).bind(await digest(raw),now,now,personId).first();
  if (!row) throw new Error('Účet není aktivní.');
  return sessionCookie(raw,Math.floor((row.expires_at-now)/1000));
}

export async function authenticate(db, req) {
  const cookies = (req.headers.get('Cookie')||'').split(';').map(s=>s.trim())
    .filter(s=>s.startsWith(cookie+'='));
  if (cookies.length!==1) return null;
  const raw = cookies[0].slice(cookie.length+1);
  if (!pattern.test(raw)) return null;
  const hash = await digest(raw);
  const p = await db.prepare(`
    SELECT p.role,p.person_id,p.workshop_id FROM js_person p
    JOIN js_session s ON s.person_id = p.person_id
    WHERE s.token_hash = ? AND p.disabled_at IS NULL AND s.expires_at > ?
  `).bind(hash,Date.now()).first();
  if (!p) return null;
  if (p.role==='staff') return {role:p.role,staffId:p.person_id,workshopId:p.workshop_id,hash};
  if (p.role==='customer') return {role:p.role,accountId:p.person_id,hash};
  return null;
}

export async function signOut(db, actor) {
  await db.prepare('DELETE FROM js_session WHERE token_hash = ?').bind(actor.hash).run();
  return cookie+'=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0';
}

// After a reported loss, disable re-entry as well. Re-enabling requires a
// separate staff identity check. No browser route exposes this operation.
export async function blockLostDevice(db,personId,journal) {
  const {recordStop}=await import('./recovery.mjs');
  const stmt=db.prepare(`INSERT INTO js_safety_hold(stop_id,rule,target,workshop_id,staff_id,closed_at)
    SELECT ?,'lost',p.person_id,a.workshop_id,NULL,? FROM js_person p
    JOIN js_activation a ON a.account_id=p.person_id WHERE p.role='customer' AND p.person_id=?
    ON CONFLICT(rule,target) DO NOTHING RETURNING stop_id`).bind(crypto.randomUUID(),Date.now(),personId);
  try {
    return Boolean(await recordStop(db,journal,stmt));
  } catch (error) {
    // Even when the independent store fails, stop local use immediately.
    // The divergent state must then remain offline for investigation.
    await stmt.first();
    throw error;
  }
}
