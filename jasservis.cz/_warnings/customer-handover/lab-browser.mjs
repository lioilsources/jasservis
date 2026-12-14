// Test-only transport over stdin and stdout. No listener or real credentials.
import {mock} from 'node:test';
import {createInterface} from 'node:readline';
import {createHash} from 'node:crypto';
import {portal} from './lab-portal.test-kit.mjs';
import worker from './worker.mjs';
const cleanup=[];
const {f,env,guard}=await portal({mock,after:fn=>cleanup.push(fn)});
const send=object=>console.log(JSON.stringify(object));
send({origin:env.APP_ORIGIN,hash:createHash('sha256').update(f.pdf).digest('hex')});
for await(const line of createInterface({input:process.stdin})){
  const {path,data,stop}=JSON.parse(line);
  if(stop)guard.close(100,200);
  const body=data||JSON.stringify({grant:f.inv});
  const response=await worker.fetch(new Request(env.APP_ORIGIN+path,{method:'POST',body,
    headers:{Origin:env.APP_ORIGIN,Cookie:f.b,'Content-Type':'application/json','Content-Length':String(body.length)}}),env);
  send({status:response.status,headers:Object.fromEntries(response.headers),
    body:Buffer.from(await response.arrayBuffer()).toString('base64'),reads:f.reads.length});
}
for(const fn of cleanup.reverse())fn();
mock.reset();
