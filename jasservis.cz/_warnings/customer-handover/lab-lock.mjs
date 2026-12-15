// Test authority in separate SQLite storage. No unlock route on the Worker.
// The caller supplies independent keys, interval and evidence, never the customer.
const check=x=>{if(!x)throw Error('Obnova vyžaduje kontrolu.');};
const encode=x=>new TextEncoder().encode(JSON.stringify(x));
export function approval(window,review){
  const {epoch,from,to}=window;
  const {journal,orders,restrictions,seq,hash,mandates}=review;
  check(Number.isSafeInteger(from)&&Number.isSafeInteger(to)&&from>0&&from<to);
  check([journal,orders].every(x=>typeof x==='string'&&/^demo-[a-z0-9-]{1,60}$/.test(x)));
  check(/^[0-9a-f]{64}$/.test(restrictions));
  check(Number.isSafeInteger(seq)&&seq>0&&[hash,mandates].every(v=>/^[a-f0-9]{64}$/.test(v)));
  return encode(['release-v2',epoch,from,to,journal,orders,restrictions,seq,hash,mandates]);
}
export function lock(authority,people,verifyEvidence){
  authority.exec(`CREATE TABLE IF NOT EXISTS periods(
    n INTEGER PRIMARY KEY,epoch TEXT UNIQUE NOT NULL,start INTEGER NOT NULL,finish INTEGER NOT NULL,
    approval TEXT);
    CREATE TABLE IF NOT EXISTS tripped(n INTEGER PRIMARY KEY)`);
  const latest=()=>authority.prepare('SELECT epoch,start AS "from",finish AS "to",approval FROM periods ORDER BY n DESC LIMIT 1').get();
  return {
    trip(){
      // Repeated failed requests must not create new review periods.
      authority.prepare('INSERT OR IGNORE INTO tripped SELECT n FROM periods WHERE approval IS NOT NULL AND n=(SELECT max(n) FROM periods)').run();
    },
    close(from,to){
      const epoch=crypto.randomUUID();
      authority.prepare('INSERT INTO periods(epoch,start,finish) VALUES(?,?,?)').run(epoch,from,to);
      return {epoch,from,to};
    },
    async release(db,review,signatures){
      const w=latest();
      check(w&&!w.approval);
      const record=structuredClone(review),sigs=structuredClone(signatures);
      const msg=approval(w,record);
      const [admin,lead]=people;
      check(admin.id&&lead.id&&admin.id!==lead.id&&admin.role==='admin'&&lead.role==='lead');
      const raw=async k=>Array.from(new Uint8Array(await crypto.subtle.exportKey('raw',k))).join('.');
      check(await raw(admin.key)!==await raw(lead.key));
      for(const [i,p] of [admin,lead].entries())
        check(await crypto.subtle.verify('Ed25519',p.key,sigs[i],msg));
      check(await verifyEvidence(w,record)===true);
      check(latest().epoch===w.epoch);
      // A failure between these operations leaves the authority closed.
      await db.batch([
        db.prepare('INSERT INTO demo_epoch VALUES(1,?) ON CONFLICT(singleton) DO UPDATE SET epoch=excluded.epoch').bind(w.epoch),
        db.prepare('DELETE FROM demo_trip')
      ]);
      check(await verifyEvidence(w,record)===true);
      const evidence=JSON.stringify([Array.from(msg),[admin.id,lead.id],sigs.map(s=>Array.from(s))]);
      check(authority.prepare(`UPDATE periods SET approval=? WHERE epoch=? AND approval IS NULL
        AND n=(SELECT max(n) FROM periods)`).run(evidence,w.epoch).changes===1);
    },
    async current(){
      const w=latest();
      check(w?.approval&&!authority.prepare('SELECT 1 FROM tripped WHERE n=(SELECT max(n) FROM periods)').get());
      return w.epoch;
    }
  };
}

// Called by the synthetic identity service after successful verification.
// Capture the epoch before starting verification, and reject a race with reset.
export async function verifiedLogin(db,authority,person,verify){
  const epoch=await authority.current();
  const result=await verify(person);
  check(epoch===await authority.current());
  const row=await db.prepare(`INSERT INTO demo_login(token_hash,epoch)
    SELECT s.token_hash,e.epoch FROM js_session s JOIN demo_epoch e ON e.singleton=1
    WHERE s.person_id=? AND s.token_hash=? AND e.epoch=? AND s.expires_at>?
    RETURNING epoch`).bind(person,result.hash,epoch,Date.now()).first();
  check(row&&epoch===await authority.current());
  return result.cookie;
}
