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
  return Buffer.from(data+('%'+'X'.repeat(78)+'\n').repeat(Math.floor(pad/80))+
    (pad%80?'%'.padEnd(pad%80-1,'X')+'\n':'')+end+offset+'\n%%EOF\n');
}

const bytes=example(2*1024*1024),rate=50*1024;
assert.equal(bytes.length,2097152);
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
let cancelled=false,failed=false,offset=0;
const original=f.env.DOCUMENTS.get;
f.env.DOCUMENTS.get=key=>{
  const data=original(key).body;
  return {body:new ReadableStream({
    async pull(controller) {
      if(offset>=data.length) return controller.close();
      const chunk=data.slice(offset,offset+rate/4);
      await delay(250);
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
    for await(const part of reply.body) if(!res.write(part)) await once(res,'drain');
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
  let blockedAt;
  const loss=delay(10000).then(async()=>{
    assert.ok(await blockLostDevice(f.DB,'a',f.env.STOP_JOURNAL));
    blockedAt=performance.now()-start;
  });
  let error;
  try {for await(const chunk of response.body) chunks.push(chunk);} catch(e){error=e.message;}
  const end=performance.now()-start;
  await loss;
  const fragment=Buffer.concat(chunks);
  assert.ok(error&&cancelled&&failed);
  assert.ok(fragment.length>0&&fragment.length<bytes.length);
  assert.deepEqual(fragment,bytes.subarray(0,fragment.length));
  assert.ok(!fragment.includes('%%EOF'));
  assert.ok(fragment.includes('visible first page'));
  const retry=await fetch(url,{headers:{cookie}});
  assert.equal(retry.status,401);
  if(process.argv[2]) {
    writeFileSync(join(process.argv[2],'sample.pdf'),bytes,{flag:'wx'});
    writeFileSync(join(process.argv[2],'fragment.pdf'),fragment,{flag:'wx'});
  }
  console.log({bytes:bytes.length,rate,received:fragment.length,blockedMs:Math.round(blockedAt),
    endMs:Math.round(end),error,cancelled,retry:retry.status});
} finally {server.close();f.sql.close();}
