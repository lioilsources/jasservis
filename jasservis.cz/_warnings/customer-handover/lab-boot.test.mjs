import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {portal} from './lab-portal.test-kit.mjs';
import {fixture} from './fixture.test-kit.mjs';
import worker from './worker.mjs';

async function shut(response){
  assert.equal(response.status,503);
  assert.equal((await response.arrayBuffer()).byteLength,0);
}
async function snapshot(t,f){
  const dir=mkdtempSync(join(tmpdir(),'js-boot-')),path=join(dir,'copy.db');
  f.sql.prepare('VACUUM INTO ?').run(path);
  const store=await fixture({path,journal:f.env.STOP_JOURNAL});
  t.after(()=>{store.sql.close();rmSync(dir,{recursive:true,force:true});});
  return store;
}
for(const differentEpoch of [true,false]){
  test('obnova souboru bez ohlášení · první GET · '+(differentEpoch?'odlišná':'shodná')+' epocha, nedostupná historie',async t=>{
    const {env,f,guard,unlock,call,login}=await portal(t);
    const copy=await snapshot(t,f);
    if(differentEpoch)await unlock(guard.close(100,200));
    const live=env.HISTORY;
    env.HISTORY={current(){throw Error('offline');}};
    env.DB=copy.DB;
    const get=()=>worker.fetch(new Request(env.APP_ORIGIN+'/api/v2/document/preview',{headers:{cookie:f.b}}),env);
    await shut(await get());
    assert.equal(copy.sql.prepare('SELECT count(*) n FROM demo_trip').get().n,1);
    // Even switching back to a clean copy must not release the external latch.
    env.DB=f.DB;
    await assert.rejects(unlock(guard.close(100,200)));
    env.HISTORY=live;
    await shut(await call('preview'));
    await unlock(guard.close(100,200));
    assert.equal((await call('preview')).status,401);
    f.b=await login('b');
    assert.equal((await call('preview')).status,200);
    assert.equal(f.reads.length,0);
  });
}
for(const change of ["seq=9","seq=11","hash=lower(hex(randomblob(32)))"]){
  test('stejná epocha bez ručního zámku · '+change,async t=>{
    const {f,env,call,guard,unlock}=await portal(t);
    f.sql.exec('UPDATE demo_checkpoint SET '+change);
    await shut(await call('preview'));
    await assert.rejects(unlock(guard.close(100,200)));
    const tip=env.HISTORY.current();
    f.sql.prepare('UPDATE demo_checkpoint SET seq=?,hash=?').run(tip.seq,tip.hash);
    await shut(await call('preview'));
    assert.equal(f.reads.length,0);
  });
}
test('výpadek obou vnějších služeb · místní zámek přežije jejich návrat',async t=>{
  const {f,env,call,guard,unlock,sign,review}=await portal(t);
  const history=env.HISTORY;
  delete env.RECOVERY;delete env.HISTORY;
  await shut(await call('preview'));
  env.RECOVERY=guard;env.HISTORY=history;
  await shut(await call('preview'));
  const w=guard.close(100,200);
  await assert.rejects(guard.release(f.DB,review,(await sign(w)).slice(0,1)));
  await shut(await call('preview'));
  await unlock(w);
  assert.equal((await call('preview')).status,401);
});
test('výpadek historie v průběhu přenosu · žádné vydání ani samočinné otevření',async t=>{
  const {env,f,start,chunk,call}=await portal(t);
  const {ticket}=await (await start()).json();
  const history=env.HISTORY;
  f.bucket.hook=()=>{delete env.HISTORY;};
  await shut(await chunk(ticket));
  env.HISTORY=history;
  await shut(await call('preview'));
  assert.equal(f.reads.length,1);
});
