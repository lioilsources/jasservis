import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {webcrypto} from 'node:crypto';
import worker from '../_worker.js';
import {api,host,safeQuestion,topics} from '../pilot-ai/topics.mjs';
import {cases} from '../pilot-ai/verify.mjs';
let n=0;function ok(x){assert.ok(x);++n;}
for(const [,q] of cases)ok(safeQuestion(q));
for(const q of ['VIN TMBZZZAA0AA000001','volejte +420 777 123 000','jmeno@example.invalid','7A7 1234','Jmenuji se Testovací','x'.repeat(300),'Do you sell bread\n','do you sell Ьbread','olej P0302','blika cervena kontrolka','tel sedm sedm sedm'])ok(!safeQuestion(q));
for(const row of Object.values(topics))for(const lang of ['','de/','en/'])ok(existsSync(new URL('../'+lang+row[0]+'/index.html',import.meta.url)));
const now=Math.floor(Date.now()/1000),issuer='https://aged-limit-a814.cloudflareaccess.com',aud='055ba889af5619872db0ca9cac09212ed9245b2a7c1716e5686da61a054189b3';
const pair=await webcrypto.subtle.generateKey({name:'RSASSA-PKCS1-v1_5',modulusLength:2048,publicExponent:new Uint8Array([1,0,1]),hash:'SHA-256'},true,['sign','verify']);
const b64=x=>Buffer.from(x).toString('base64url');
async function token(mod={}){const data=b64(JSON.stringify({alg:'RS256',kid:'local'}))+'.'+b64(JSON.stringify({iss:issuer,aud:[aud],exp:now+60,...mod}));return data+'.'+b64(await webcrypto.subtle.sign('RSASSA-PKCS1-v1_5',pair.privateKey,new TextEncoder().encode(data)));}
const jwk=await webcrypto.subtle.exportKey('jwk',pair.publicKey);globalThis.fetch=async (url,options)=>{assert.equal(options.redirect,'manual');assert.equal(url,issuer+'/cdn-cgi/access/certs');return Response.json({keys:[{...jwk,kid:'local'}]});};
const jwt=await token();let count=0;let answer='tread';const env={AI:{async run(m,x){count++;assert.equal(m,'@cf/meta/llama-3.3-70b-instruct-fp8-fast');assert.equal(x.messages.length,2);if(answer instanceof Error)throw answer;assert.ok(!x.response_format);return {response:answer};}}};
const input={lang:'cs',q:'Gumy jsou na vnitrnim kraji uplne sjete'};
async function run({hostname=host,path=api,method='POST',origin='https://'+host,auth=jwt,cookie='',ct='application/json',body=input,binding=env}={}){const data=JSON.stringify(body);return worker.fetch(new Request('https://'+hostname+path,{method,headers:{origin,cookie,'Cf-Access-Jwt-Assertion':auth,'content-type':ct,'content-length':String(Buffer.byteLength(data))},...(method==='POST'?{body:data}:{})}),binding);}
for(const [x,s] of [[{hostname:'jasservis.cz'},404],[{hostname:'jasservis-vibe.pages.dev'},404],[{method:'GET'},405],[{origin:'https://example.invalid'},403],[{auth:''},403],[{auth:'fake'},403],[{auth:jwt.slice(0,-12)+'invalidtoken'},403],[{auth:await token({exp:now-5})},403],[{auth:await token({aud:['another-app']})},403],[{auth:await token({iss:'https://example.invalid'})},403],[{ct:'text/plain'},415],[{body:{lang:'de',q:'x@example.invalid'}},422],[{body:{...input,extra:'x'}},422],[{body:{...input,lang:'xx'}},422],[{body:{...input,q:'a'.repeat(1600)}},413],[{binding:{}},503]])ok((await run(x)).status===s);
ok(count===0);
ok((await run({auth:'',cookie:'CF_Authorization='+jwt})).status===200);
ok((await run({auth:'',cookie:'CF_Authorization=invalid'})).status===403);
for(const expected of Object.keys(topics)){
 const [lang,q]=cases.find(x=>x[2]===expected);answer=expected;const r=await run({body:{lang,q}});ok(r.status===200&&(await r.json()).id===expected);
}
answer='other';ok((await (await run()).json()).id==='other');
for(const a of ['**TREAD**.','The correct category is tread.']){answer=a;ok((await (await run()).json()).id==='tread');}
const last=count;ok((await (await run({body:{lang:'en',q:'Do you sell bread'}})).json()).source==='local'&&count===last);
for(const a of ['cooling','not tread','tread or tyres','<script>', 'tread link', 'constructor',null,new Error('quota'),new Error('unavailable')]){answer=a;const before=count;const r=await run();ok(r.status>=500&&(await r.json()).source==='local'&&count===before+1);}
console.log(n+' kontrol prošlo (místní náhrada modelu a zkušební ověřovací klíč).');
