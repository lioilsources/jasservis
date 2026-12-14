// Local integration harness for the browser checks. Test-only in-memory data.
import {blockLostDevice} from './session.mjs';
import {fixture} from './fixture.test-kit.mjs';
import {prepareTransfer,registerVerified} from './intake.mjs';
import {grantVisitVoice,endVehicleVoice} from './handover.mjs';
import {createServer} from 'node:https';
import worker from './legacy-fixture.mjs';
import {readFileSync} from 'node:fs';
import {randomBytes,createHash} from 'node:crypto';
const f=await fixture(), staff=await f.actor('staff');
f.sql.prepare("UPDATE js_visit SET completed_on=date('now','-1 day') WHERE visit_id='v'").run();
f.sql.exec("UPDATE js_source_review SET issued_on=date('now','-1 day') WHERE visit_id='v'");
const auth=randomBytes(24).toString('hex');
for(const [kind,name] of [['invoice','faktura'],['service','servis']]){
  const bytes=readFileSync(new URL('../../sprava-ukazka/import/vzory/'+name+'.pdf',import.meta.url));
  f.sql.prepare("UPDATE js_source_review SET file_hash=? WHERE source_key=?").run(createHash("sha256").update(bytes).digest("hex"),kind);
  await registerVerified(f.DB,f.env.DOCUMENTS,staff,{kind,label:'TEST',visitId:'v',
    sourceKey:kind,bytes,recipientIds:['a']});
}
// Independently force a third, unverified source through the hold path.
try {
  await registerVerified(f.DB,f.env.DOCUMENTS,staff,{kind:'invoice',label:'TEST-HOLD',visitId:'v',
    sourceKey:'no-review',bytes:new TextEncoder().encode('%PDF-hold'),recipientIds:['a']});
  throw new Error('Unverified document was not held.');
} catch (e) {
  if (!e.message.includes('Čeká na kontrolu')) throw e;
}
// A separate synthetic work order with a recorded sale on the service date.
const sample=Buffer.from('%PDF-test-transfer');
const hash=createHash('sha256').update(sample).digest('hex');
const day=f.sql.prepare("SELECT completed_on FROM js_visit WHERE visit_id='v'").get().completed_on;
f.sql.prepare("INSERT INTO js_visit VALUES('transfer','w','car2','ORDER-77',32100,?,NULL)").run(day);
f.sql.prepare(`INSERT INTO js_source_review(source_key,visit_id,kind,issued_on,verified,file_hash)
  VALUES('case-dsp','transfer','service',?,1,?)`).run(day,hash);
try {
  await registerVerified(f.DB,f.env.DOCUMENTS,staff,{kind:'service',label:'DSP-77',visitId:'transfer',
    sourceKey:'case-dsp',bytes:sample,recipientIds:['a']});
  throw new Error('Transferred car was not held.');
} catch (e) {
  if (!e.message.includes('Čeká na kontrolu')) throw e;
}
const order77={checked:true,sourceKey:'case-dsp',visitId:'transfer',visitLabel:'ORDER-77',
  vehicleId:'car2',accountId:'a',partyId:'test-party',roleId:'a2',kind:'service',fileHash:hash,
  completedOn:day,issuedOn:day};
await grantVisitVoice(f.DB,staff,'a','car','v');
const staffCookie=await f.login('staff');
const server=createServer({key:readFileSync(process.argv[2]),cert:readFileSync(process.argv[3])},async(req,res)=>{
  if(req.headers.authorization!==auth && !(req.headers.cookie||'').split('; ').includes('__Host-fixture='+auth)){res.writeHead(403);res.end();return;}
  if(req.url.startsWith('/test-') && req.headers.authorization!==auth){res.writeHead(403);res.end();return;}
  if(req.url==='/test-intake'){
    const actor={...staff,hash:f.sql.prepare("SELECT token_hash FROM js_session WHERE person_id='staff'").get().token_hash};
    await prepareTransfer(f.DB,actor,order77);
    res.end('ok');return;
  }
  if(req.url==='/test-late'||req.url==='/test-recheck'){
    if(req.url==='/test-late'){
      f.sql.exec("INSERT INTO js_person(person_id,label,role,workshop_id) VALUES('lead','Vedoucí','staff','w'); INSERT INTO js_supervisor VALUES('lead','w')");
      f.sql.prepare("INSERT INTO js_transfer_day VALUES('w','car',?)").run(day);
    }
    const actor={...staff,hash:f.sql.prepare("SELECT token_hash FROM js_session WHERE person_id='staff'").get().token_hash};
    const fileHash=f.sql.prepare("SELECT file_hash FROM js_document WHERE kind='service'").get().file_hash;
    await prepareTransfer(f.DB,actor,{...order77,sourceKey:'service',visitId:'v',visitLabel:'TEST-01',
      vehicleId:'car',roleId:'a1',fileHash});
    if(req.url==='/test-recheck'){res.end('ok');return;}
    res.end(JSON.stringify({lead:await f.login('lead')}));return;
  }
  if(req.url==='/test-fresh-staff'){
    res.end(JSON.stringify({staffCookie:await f.login('staff')}));return;
  }
  if(req.url==='/test-fixture'){
    res.end(JSON.stringify({staffCookie,sms:f.sms}));return;
  }
  if(req.url==='/test-withdraw'){
    f.sql.prepare("UPDATE js_document SET withdrawn_at=? WHERE kind='invoice'").run(Date.now());
    res.end('ok');return;
  }
  if(req.url==='/test-loss'){
    await blockLostDevice(f.DB,'a',f.env.STOP_JOURNAL);res.end('ok');return;
  }
  if(req.url==='/test-disable'){
    const actor={...staff,hash:f.sql.prepare("SELECT token_hash FROM js_session WHERE person_id='staff'").get().token_hash};
    await endVehicleVoice(f.DB,actor,'a','car');res.end('ok');return;
  }
  const asset=new URL(req.url,f.env.APP_ORIGIN).pathname;
  if(/^\/(kontrolky-a-vystrazna-hlaseni|wp-content\/themes)\/[a-z\d./_-]*$/i.test(asset) && !asset.includes('..')){
    try{
      const path=asset.endsWith('/')?asset+'index.html':asset;
      const mime={html:'text/html',js:'application/javascript',css:'text/css',json:'application/json'}[path.split('.').pop()];
      if(!mime) throw new Error();
      const buf=readFileSync(process.argv[4]+path);
      res.setHeader('content-type',mime+'; charset=utf-8');res.end(buf);
    }catch{res.writeHead(404);res.end();}
    return;
  }
  let body='';for await(const part of req) body+=part;
  const r=await worker.fetch(new Request(f.env.APP_ORIGIN+req.url,{method:req.method,
    headers:req.headers,body:body||undefined}),f.env);
  for(const [k,v] of r.headers) if(k!=='set-cookie') res.setHeader(k,v);
  if(r.headers.has('set-cookie'))res.setHeader('Set-Cookie',r.headers.getSetCookie());
  res.writeHead(r.status);res.end(Buffer.from(await r.arrayBuffer()));
});
server.listen(0,'127.0.0.1',()=>{
  f.env.APP_ORIGIN='https://127.0.0.1:'+server.address().port;
  console.log(JSON.stringify({origin:f.env.APP_ORIGIN,auth}));
});
