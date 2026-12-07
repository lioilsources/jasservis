import {test} from 'node:test';
import assert from 'node:assert/strict';
import {route,vehicle} from '../wp-content/themes/jasservis-2026/topic-search/vehicle-registry.mjs';
const vin='WVWZZZAUZJ0000000';
const origin='https://jasservis.cz';
const testKey='synthetic-key-not-for-deploy';
const env={RSV_API_KEY:testKey};
const call=(req,env,active,f,permit=()=>true)=>vehicle(req,env,active,f,permit);
function req({origin:o=origin,url=route,body={vin}}={}) {
  return new Request('https://api.example.test'+url,{method:'POST',headers:{origin:o,'content-type':'application/json','CF-Connecting-IP':'192.0.2.1'},body:JSON.stringify(body)});
}
const blocked=()=>assert.fail('unexpected registry request');
test('Only brand and model are returned; key is server-only and VIN is not echoed',async()=>{
 const expected={status:'found',brand:'VOLKSWAGEN',model:'GOLF'};
 const r=await call(req(),env,true,(url,opts)=>{
   assert.equal(url.origin,'https://api.dataovozidlech.cz'); assert.equal(url.searchParams.get('vin'),vin);
   assert.equal(opts.headers.API_KEY,testKey); assert.equal(opts.redirect,'manual');
   return Response.json({Status:1,Data:{VIN:vin,TovarniZnacka:'VOLKSWAGEN',ObchodniOznaceni:'GOLF',CisloOrv:'not-for-browser'}});
 });
 assert.deepEqual(await r.json(),expected); assert.match(r.headers.get('cache-control'),/no-store/);
});
test('Reject origin, extra fields, malformed VIN and VIN in URL before registry',async()=>{
 for(const [args,status] of [[{origin:'https://example.test'},403],[{body:{vin,question:'x'}},400],[{body:{vin:vin+'\n'}},400],[{body:{vin:'11111111111111111'}},400],[{url:route+'?vin='+vin},404]]) assert.equal((await call(req(args),env,true,blocked)).status,status);
});
test('Missing secret, quota and off switch prevent upstream calls',async()=>{
 for(const [e,on,status,permit] of [[{},true,503],[env,true,429,()=>false],[env,false,403]]) assert.equal((await call(req(),e,on,blocked,permit)).status,status);
});
test('Missing and mismatched records never receive a fabricated model',async()=>{
 for(const [b,s] of [[{Status:3,Data:null},'not-found'],[{Status:1,Data:{VIN:'other',TovarniZnacka:'VW',ObchodniOznaceni:'GOLF'}},'unconfirmed']]) assert.equal((await (await call(req(),env,true,()=>Response.json(b))).json()).status,s);
});
test('Failed API response is not a no-match',async()=>{
 const r=await call(req(),env,true,()=>Response.json({Success:false,Message:'not for client'},{status:401}));
 assert.equal(r.status,503); assert.equal(r.headers.get('x-registry-availability'),'upstream-authorization'); assert.deepEqual(await r.json(),{status:'unavailable'});
});

test('Missing or whitespace-only secret is distinguishable without disclosure',async()=>{
 const result=await call(req(),{RSV_API_KEY:'   '},true,blocked);
 assert.equal(result.headers.get('x-registry-availability'),'configuration');
 assert.deepEqual(await result.json(),{status:'unavailable'});
});

test('Forwarding stops at redirect even on Workers without redirect:error',async()=>{
 let requests=0;
 const r=await call(req(),env,true,(url,opts)=>{
   requests++;
   if(opts.redirect==='error') throw new TypeError('unsupported redirect policy');
   assert.equal(opts.redirect,'manual');
   return new Response(null,{status:302,headers:{location:'https://example.test/other'}});
 });
 assert.equal(requests,1);
 assert.equal(r.status,503);
 assert.equal(r.headers.get('x-registry-availability'),'upstream-redirect');
 assert.deepEqual(await r.json(),{status:'unavailable'});
});

test('Return only the documented STK calendar date, and only for the exact VIN',async()=>{
 for(const [date,expected] of [
   ['2028-02-29T00:00:00','2028-02-29'],
   ['2027-01-03T00:00:00+01:00','2027-01-03'],
   ['2027-02-29T00:00:00',undefined],['2027-04-31',undefined],['0001-01-01',undefined],
   [null,undefined],['15.01.2027',undefined],['2027-01-03T00:00:00<script>',undefined]
 ]) {
   const r=await call(req(),env,true,()=>Response.json({Status:1,Data:{VIN:vin,TovarniZnacka:'VW',ObchodniOznaceni:'GOLF',PravidelnaTechnickaProhlidkaDo:date,RegistracniZnacka:'not-for-browser'}}));
   assert.deepEqual(await r.json(),{status:'found',brand:'VW',model:'GOLF',...(expected?{stkUntil:expected}:{})});
 }
 const matching=await call(req(),env,true,()=>Response.json({Status:1,Data:{VIN:vin,PravidelnaTechnickaProhlidkaDo:'2027-01-03'}}));
 assert.deepEqual(await matching.json(),{status:'found',brand:null,model:null,stkUntil:'2027-01-03'});
 const other=await call(req(),env,true,()=>Response.json({Status:1,Data:{VIN:'other',PravidelnaTechnickaProhlidkaDo:'2027-01-03'}}));
 assert.deepEqual(await other.json(),{status:'unconfirmed'});
});
