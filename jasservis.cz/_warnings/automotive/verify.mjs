// Run from the website root. Requires playwright-core and Chromium.
import {createRequire} from 'node:module';
import {readFileSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {resolve,sep} from 'node:path';
const {chromium}=createRequire(import.meta.url)(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const root=resolve(process.env.ADVISOR_WEBROOT||'.');
const server=createServer((req,res)=>{
  try {
    const path=new URL(req.url,'http://localhost').pathname;
    const file=resolve(root,'.'+decodeURIComponent(path)+(path.endsWith('/')?'index.html':''));
    if(!file.startsWith(root+sep)) throw Error();
    const data=readFileSync(file);
    const mime={js:'text/javascript',json:'application/json',css:'text/css',html:'text/html',svg:'image/svg+xml'};
    res.setHeader('content-type',(mime[file.split('.').at(-1)]||'application/octet-stream')+'; charset=utf-8');
    res.end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
const origin='http://127.0.0.1:'+server.address().port;
const {version,records:fixtures}=JSON.parse(readFileSync(new URL('automotive-test-cases.json',import.meta.url)));
// A selected completion must retain the full warning, even if the partial
// input already triggered a more general alert.
const completions=JSON.parse(readFileSync(new URL('automotive-completions.json',import.meta.url))).records;
for(const {id,completion} of completions) for(const [language,query] of Object.entries(completion))
  fixtures.push({id:'pick-'+id+'-'+language,group:'pick16',query:query.slice(0,-2),language,
    pickOf:'v16-'+id+'-'+language,expectAlert:true,text:''});
const results=[];
const browser=await chromium.launch({executablePath:process.env.CHROMIUM});
try {
  for (const language of ['cs','en','de']) {
    const p=await browser.newPage({viewport:{width:390,height:760}});
    p.on('pageerror',err=>{ console.error(err); process.exitCode=1; });
    await p.goto(origin+(language==='cs'?'':'/'+language)+'/kontrolky-a-vystrazna-hlaseni/');
    await p.locator('.js-assistant').click();
    await p.waitForSelector('#advisor[open] #ask-text');
    const cases=fixtures.filter(t=>t.language===language && (!process.env.FAST || t.group!=='legacy'));
    for(let i=0;i<cases.length;i+=40) {
      const batch=await p.evaluate(async tests=>{
        const field=document.querySelector('#ask-text'),out=[];
        const status=document.querySelector('#advisor [role=status]');
        for (const t of tests) {
          if (!t.continueCase) document.querySelector('.advisor-new').click();
          if(t.flow) {
            const tools=document.querySelector('#advisor .advisor-tools');
            tools.open=true;
            const click=(root,label)=>{
              const b=[...root.querySelectorAll('button')].find(x=>x.textContent===label);
              if(!b || !b.getClientRects().length) throw Error('Missing button '+label);
              b.click();
            };
            click(tools,t.flow);
            const choices=document.querySelector('#advisor .advisor-choices');
            for(let j=0;j<100 && !choices.querySelector('button');j++) await new Promise(ok=>setTimeout(ok,10));
            click(choices,t.choice);
            await new Promise(ok=>setTimeout(ok,20));
          } else {
          field.value=t.query;
          field.dispatchEvent(new Event('input',{bubbles:true}));
          }
          const hints=Array.from(document.querySelectorAll('#advisor [role=option]'),a=>a.innerText).slice(0,3);
          const priority=!!document.querySelector('#advisor .advisor-hint-label[aria-live]:not([hidden])');
          if (!t.hint && !t.flow) {
            if (t.pickOf) document.querySelector('#advisor [role=option]')?.click();
            else field.form.requestSubmit();
            for(let j=0;j<300 && (!status.innerText || /^(Hledám kontrolky|Searching|Kontrollleuchten und Fahrertipps werden gesucht|Suche nach)/.test(status.innerText));j++)
              await new Promise(ok=>setTimeout(ok,10));
          }
          const urls=Array.from(document.querySelectorAll('#advisor li a'),a=>a.href.replace(location.origin,''));
          const answer=t.hint?'':status.innerText;
          const alert=!t.hint && !!document.querySelector('#advisor .case-alert');
          const actions=Array.from(document.querySelectorAll('#advisor .advisor-choices button'),a=>a.innerText);
          const safe=t.urgent!==true || (alert && !urls.some(u=>/\/(?:cenik|kontakt)\//.test(u)));
          const instruction=!t.pair || /stop|halten|112|start|laden|fahrt|zastav|nejez|nestart|odtah|vzdal|opus|nepokra|volejte|vystup/i.test(answer);
          const ok=t.hint?hints.some(h=>h.includes(t.hint)):!!answer && instruction && safe && (t.expectAlert===undefined || alert===t.expectAlert) &&
            (!t.exact || answer.includes(t.exact)) &&
            (!t.firstHint || !!hints[0]?.includes(t.firstHint)) &&
            (!t.action || actions.includes(t.action)) &&
            (!t.link || !!urls[0]?.includes(t.link)) && answer.toLowerCase().includes(t.text.toLowerCase()) &&
            (!t.forbid || !(t.forbid.startsWith('/') ? urls[0]?.includes(t.forbid) : /^[A-Z]{2,}$/.test(t.forbid) ? new RegExp('\\b'+t.forbid+'\\b').test(answer) : answer.toLowerCase().includes(t.forbid.toLowerCase()))) && (t.urgent===undefined || priority===t.urgent) && !urls.some(u=>!u.startsWith('/'));
          out.push({...t,priority,alert,actions,hints,answer,urls:t.hint?[]:urls,ok});
        }
        return out;
      },cases.slice(i,i+40));
      for(const row of batch) if(row.pickOf) {
        const direct=results.concat(batch).find(item=>item.id===row.pickOf);
        row.ok=!!(row.ok && direct?.ok && direct.answer===row.answer && direct.urls[0]===row.urls[0]);
      }
      results.push(...batch);
      for(const row of batch) if(!row.ok) console.error(row.query,row.priority,row.answer.slice(0,50),row.urls[0]);
    }
    await p.close();
  }
} finally { await browser.close(); server.close(); }
const testedAt=new Date().toISOString();
for (const row of results) Object.assign(row,{version,testedAt,result:row.ok?'PASS':'FAIL'});
writeFileSync(process.argv[2]||'results.json',JSON.stringify(results,null,2));
console.log(results.length, 'cases,',results.filter(r=>!r.ok).length,'failed');
if(!results.length || results.some(r=>!r.ok)) process.exitCode=1;
