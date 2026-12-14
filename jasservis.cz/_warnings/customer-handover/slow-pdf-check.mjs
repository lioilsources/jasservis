// Local loopback, a fake customer and a generated PDF only. No Cloudflare calls.
import {createServer} from 'node:http';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {fixture} from './fixture.test-kit.mjs';
import {registerVerified} from './intake.mjs';
import {blockLostDevice} from './session.mjs';

function example(size) {
  const text='BT /F1 14 Tf 50 700 Td (TEST ONLY - visible first page) Tj ET\n';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length '+text.length+' >>\nstream\n'+text+'endstream'];
  let data='%PDF-1.4\n',xref='xref\n0 6\n0000000000 65535 f \n';
  for(const [i,object] of objects.entries()){
    xref+=String(data.length).padStart(10,'0')+' 00000 n \n';
    data+=(i+1)+' 0 obj\n'+object+'\nendobj\n';
  }
  const end=xref+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n';
  const offset=size-end.length-'0000000\n%%EOF\n'.length;
  const pad=offset-data.length;
  const result=Buffer.from(data+('%'+'X'.repeat(78)+'\n').repeat(Math.floor(pad/80))+
    (pad%80?'%'.padEnd(pad%80-1,'X')+'\n':'')+end+offset+'\n%%EOF\n');
  // Mark the beginning of each 64 KiB region within a PDF comment.
  for(let n=0;n<32;n++){
    const start=result.indexOf('%XXX',n*65536+1024);
    assert.ok(start>=0&&start<n*65536+1120);
    result.write('BLOK_'+String(n+1).padStart(2,'0'),start+1,'ascii');
  }
  return result;
}

const blockAfter=Number(process.env.BLOCK_MS||10000);
assert.ok([1000,10000].includes(blockAfter));
const fast=process.env.FAST_SOURCE==='1';
const bytes=example(2*1024*1024),rate=50*1024;
assert.equal(bytes.length,2097152);
const markers=data=>Array.from(data.toString('latin1').matchAll(/BLOK_([0-9]{2})/g),m=>Number(m[1]));
assert.deepEqual(markers(bytes),Array.from({length:32},(_,i)=>i+1));
const f=await fixture(),staff=await f.actor('staff');
f.sql.prepare("UPDATE js_source_review SET file_hash=? WHERE source_key='invoice'").run(createHash('sha256').update(bytes).digest('hex'));
await registerVerified(f.DB,f.env.DOCUMENTS,staff,{kind:'invoice',label:'SAMPLE',visitId:'v',
  sourceKey:'invoice',recipientIds:['a'],bytes});
const grant=f.sql.prepare('SELECT grant_id FROM js_grant').get().grant_id;
const cookie=await f.login('a');
const actorCookie=await f.login('staff');
assert.equal((await f.call(actorCookie,{op:'offer',grant,visit:'v',recipient:'a',confirm:'yes'})).status,303);
assert.equal((await f.call(cookie,{op:'accept',visit:'v',grant})).status,303);
const path='?doc='+grant+'&download=1';
let cancelled=false,failed=false,offset=0,written=0,received=0;
const original=f.env.DOCUMENTS.get;
f.env.DOCUMENTS.get=key=>{
  const data=original(key).body;
  return {body:new ReadableStream({
    async pull(controller) {
      if(offset>=data.length) return controller.close();
      const chunk=data.slice(offset,offset+(fast?65536:rate/4));
      if(!fast) await delay(250);
      offset+=chunk.length;
      controller.enqueue(chunk);
    },
    cancel(){cancelled=true;}
  },{highWaterMark:0})};
};
const server=createServer(async(req,res)=>{
  if(req.url!=='/sample'||req.headers.cookie!==cookie) return res.writeHead(403).end();
  const reply=await f.call(cookie,null,path);
  res.writeHead(reply.status,Object.fromEntries(reply.headers));
  res.flushHeaders();
  try {
    for await(const part of reply.body) {
      written+=part.length;
      if(!res.write(part)) await once(res,'drain');
    }
    res.end();
  } catch(e) {failed=e.message.includes('přerušen');res.destroy();}
});
server.listen(0,'127.0.0.1');
await once(server,'listening');
try {
  const start=performance.now();
  const url='http://127.0.0.1:'+server.address().port+'/sample';
  const response=await fetch(url,{headers:{cookie}});
  assert.equal(response.status,200);
  const chunks=[];
  let blockedAt,atBlock;
  const loss=delay(Math.max(0,blockAfter-(performance.now()-start))).then(async()=>{
    assert.ok(await blockLostDevice(f.DB,'a',f.env.STOP_JOURNAL));
    blockedAt=performance.now()-start;
    atBlock={sourceRead:offset,serverWritten:written,clientRead:received};
  });
  let error;
  try {for await(const chunk of response.body) {
    chunks.push(chunk);received+=chunk.length;
    if(fast) await delay(80);
  }} catch(e){error=e.message;}
  const end=performance.now()-start;
  await loss;
  const fragment=Buffer.concat(chunks);
  const complete=fragment.length===bytes.length;
  assert.ok(fragment.length>0);
  if(!complete) assert.ok(error&&cancelled&&failed);
  else assert.ok(fast&&!error&&!failed);
  assert.deepEqual(fragment,bytes.subarray(0,fragment.length));
  assert.equal(fragment.includes('%%EOF'),complete);
  assert.ok(fragment.includes('visible first page'));
  const retry=await fetch(url,{headers:{cookie}});
  assert.equal(retry.status,401);
  if(process.argv[2]) {
    writeFileSync(join(process.argv[2],'sample.pdf'),bytes,{flag:'wx'});
    writeFileSync(join(process.argv[2],'fragment.pdf'),fragment,{flag:'wx'});
  }
  console.log({bytes:bytes.length,sourceRate:fast?'uncapped':rate,atBlock,complete,
    received:fragment.length,highestMarker:markers(fragment).at(-1),blockedMs:Math.round(blockedAt),
    endMs:Math.round(end),error,cancelled,retry:retry.status});
} finally {server.close();f.sql.close();}
