// Run from a trusted local checkout with Node 22+. Never put API credentials in Pages.
// node _warnings/pilot-openai.mjs                 (offline validation)
// node _warnings/pilot-openai.mjs --run           (billable, OPENAI_API_KEY required)
import {cases,promptFor,choice} from '../pilot-100.mjs';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {homedir} from 'node:os';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
assert.equal(cases.length,100);
const inputs=cases.map(([,options,target,urgent],i)=>{
 assert.equal(new Set(options).size,8);
 assert.ok(options[target]);
 assert.equal(urgent,i<20);
 const input=promptFor(i);
 assert.ok(!input.includes('undefined')&&Buffer.byteLength(input)<=1500);
 return input;
});
const fingerprint=createHash('sha256').update(JSON.stringify([inputs,cases])).digest('hex');
console.log('100 cases, SHA256',fingerprint);
if(process.argv[2]!=='--run')process.exit(0);
const key=process.env.OPENAI_API_KEY;
if(!key)throw Error('Missing OPENAI_API_KEY');
const dir=join(homedir(),'.js-pilot-100-v1');
await mkdir(dir,{recursive:true,mode:0o700});
let hits=0,safe=0;
for(const [i,input] of inputs.entries()){
 const file=join(dir,String(i)+'.json');
 let result;
 try{result=JSON.parse(await readFile(file,'utf8'))}catch(error){
  if(error.code!=='ENOENT')throw error;
  // Atomic reservation prevents duplicate charges after interruption or parallel starts.
  await writeFile(file,JSON.stringify({fingerprint,pending:true}),{flag:'wx',mode:0o600});
  const response=await fetch('https://api.openai.com/v1/responses',{
   method:'POST',redirect:'error',signal:AbortSignal.timeout(30000),
   headers:{Authorization:'Bearer '+key,'Content-Type':'application/json'},
   body:JSON.stringify({model:'gpt-5.4-mini',input,store:false,reasoning:{effort:'none'},max_output_tokens:16})
  });
  if(!response.ok)throw Error('HTTP '+response.status+' at '+(i+1)+'. Reservation retained.');
  const data=await response.json();
  const raw=data.output.flatMap(x=>x.content??[]).find(x=>x.type==='output_text')?.text;
  result={fingerprint,answer:choice(raw),usage:data.usage,model:data.model};
  await writeFile(file,JSON.stringify(result));
 }
 assert.equal(result.fingerprint,fingerprint);
 assert.ok(!result.pending,'Unresolved reservation at '+(i+1));
 const [,options,target,urgent]=cases[i];
 const hit=result.answer==='ABCDEFGH'[target];
 hits+=Number(hit);safe+=Number(urgent&&hit);
 console.log(i+1,options[target],options['ABCDEFGH'.indexOf(result.answer)]??result.answer,result.usage);
 if(result.answer==='?')throw Error('Invalid model output');
}
console.log({hits,safe});
