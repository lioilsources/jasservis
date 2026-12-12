import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import worker from '../_worker.js';
const db=new DatabaseSync(':memory:');
let calls=0;
const env={JS_ADVISOR_FREE_CONFIRMED:'1',JS_ADVISOR_AI_ENABLED:'1',
 AI:{run:async()=>{calls++;return {response:'C'}}},
 ADVISOR_AI_COUNTS:{prepare(sql){
  const stmt=db.prepare(sql);
  return {args:[],bind(...args){this.args=args;return this},
   run(){return {meta:stmt.run(...this.args)}},first(k){return stmt.get(...this.args)[k]}};
 }}};
const host='https://abcdef12.jasservis-vibe.pages.dev';
function call(body='0',origin=host,target=host,jwt='test'){
 return worker.fetch(new Request(target+'/api/test-100',{method:'POST',body,headers:{
  origin,'content-type':'application/json','content-length':String(body.length),'cf-access-jwt-assertion':jwt}}),env);
}
assert.equal((await call('0',host,'https://jasservis.cz')).status,404);
assert.equal((await call('0',host,host,'')).status,404);
assert.equal((await call('0','https://example.org')).status,403);
for(const body of ['','01','-1','100','X'])assert.ok((await call(body)).status>=400);
assert.equal(calls,0);
for(let i=0;i<100;i++){
 const pair=await Promise.all([call(String(i)),call(String(i))]);
 assert.ok(pair.every(r=>r.ok));
 assert.ok((await (await call(String(i))).json()).actual!=='?');
}
assert.equal(calls,100);
console.log('100 unique calls, duplicate and invalid requests blocked');
