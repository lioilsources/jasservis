// node --test jasservis.cz/_warnings/check-workshop.cjs (Node 22+)
const {test}=require('node:test');
const assert=require('node:assert/strict');
const w=require('../sprava-ukazka/model.js');
const qr=require('../sprava-ukazka/qr.js');
const now=Date.parse('2026-12-14T09:00:00Z');
const fresh=()=>w.seed(now).rows;
test('Vydání a náhrada kódu, přesně sedm dní',()=>{
  const [row]=fresh();
  w.apply(row,'issue',now);
  const old=row.code;
  assert.match(old,/^[A-HJ-NP-Z2-9]{16}$/);
  assert.equal(row.expires,now+7*w.DAY);
  assert.equal(w.state(row,row.expires-1).pending,true);
  assert.equal(w.state(row,row.expires).status,'expired');
  assert.throws(()=>w.apply(row,'claim',row.expires,old));
  w.apply(row,'replace',row.expires);
  assert.throws(()=>w.apply(row,'claim',now+8*w.DAY,old));
  assert.equal(w.state(row,now+8*w.DAY).until,'2028-12-12');
});
test('Aktivovat lze pouze jednou, převod odpojí telefon bez prodloužení',()=>{
  const [row]=fresh();
  w.apply(row,'issue',now);
  const code=row.code;
  assert.throws(()=>w.apply(row,'claim',now,''));
  w.apply(row,'claim',now,code);
  assert.throws(()=>w.apply(row,'claim',now,code));
  assert.equal(w.state(row,now).voice,true);
  w.apply(row,'transfer',now+w.DAY);
  assert.equal(w.state(row,now+w.DAY).documents,false);
  assert.throws(()=>w.apply(row,'claim',now+w.DAY,code));
  w.apply(row,'claim',now+w.DAY,row.code);
  assert.equal(w.state(row,now+w.DAY).until,'2028-12-12');
});
test('Blokaci nezruší další servis, obnova vyžaduje nový kód',()=>{
  const [,row]=fresh();
  w.apply(row,'transfer',now);
  const code=row.code;
  w.apply(row,'block',now);
  w.apply(row,'renew',now);
  assert.equal(row.access,'blocked');
  assert.equal(w.state(row,now).voice,false);
  w.apply(row,'unblock',now);
  assert.throws(()=>w.apply(row,'claim',now,code));
  w.apply(row,'claim',now,row.code);
  assert.equal(w.state(row,now).voice,true);
});
test('Prodej zneplatní rozpracovanou aktivaci',()=>{
  const [row]=fresh();
  w.apply(row,'issue',now);
  const code=row.code;
  w.apply(row,'sale',now);
  assert.deepEqual(w.allowed(row,now),[]);
  assert.throws(()=>w.apply(row,'claim',now,code));
  assert.throws(()=>w.apply(row,'renew',now+w.DAY));
});
test('Kalendářní měsíce, pražská půlnoc a upozornění',()=>{
  assert.equal(w.months('2024-02-29',24),'2026-02-28');
  const row={service:'2024-12-14',access:'active'};
  assert.equal(w.state(row,now-31*w.DAY).status,'active');
  assert.equal(w.state(row,now-30*w.DAY).status,'soon');
  const cutoff=Date.parse('2026-12-14T23:00:00Z');
  assert.equal(w.state(row,cutoff-1).voice,true);
  assert.equal(w.state(row,cutoff).voice,false);
  assert.equal(w.state(row,cutoff).documents,true);
});
test('Po skončení hlasu je možné obnovit doklady, další servis lhůty nesčítá',()=>{
  const rows=fresh(), row=rows[3];
  assert.equal(w.state(row,now).status,'ended');
  w.apply(row,'transfer',now);
  w.apply(row,'claim',now,row.code);
  assert.equal(w.state(row,now).voice,false);
  assert.equal(w.state(row,now).documents,true);
  for(const item of [row,rows[1]]) {
    w.apply(item,'renew',now);
    assert.equal(w.state(item,now).until,'2028-12-14');
    assert.equal(w.state(item,now).voice,true);
    assert.throws(()=>w.apply(item,'renew',now));
  }
});
test('Rozměry QR a omezení délky odkazu',()=>{
  const m=qr('A'.repeat(106));
  assert.equal(m.length,37);
  assert.ok(m.every(row=>row.length===37 && row.every(bit=>typeof bit==='boolean')));
  assert.throws(()=>qr('A'.repeat(107)));
});
