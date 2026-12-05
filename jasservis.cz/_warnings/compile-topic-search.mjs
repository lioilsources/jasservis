import {readFileSync as read, writeFileSync as write} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {gzipSync,gunzipSync} from 'node:zlib';
import {createHash} from 'node:crypto';
import {build,termsFor} from '../wp-content/themes/jasservis-2026/topic-search/catalog.mjs';
for(const lang of ['','en/','de/']){
 const hub=new URL('../'+lang+'kontrolky-a-vystrazna-hlaseni/',import.meta.url);
 const extras=JSON.parse(execFileSync('python3',[fileURLToPath(new URL('./generate-topic-links.py',import.meta.url)),lang.replace('/','')]));
 const cat=build(...['site-words.json','warning-search.json'].map(f=>JSON.parse(read(new URL(f,hub)))),extras);
 const {records,words}=cat;
 const hits=words.map(w=>{const p=cat.table.get(w),idf=Math.log(1+cat.max/p.size);
 return [...p].map(([r,n])=>[r,Math.round(n*idf*100)]).filter(x=>x[1]>=70).flat();});
 const exact=Object.create(null);records.forEach((r,i)=>{const a=termsFor(r.title,cat).sort((a,b)=>a-b);if(a.length)(exact[a.join(',')]??=[]).push(i);});
 const version=createHash('sha256').update(JSON.stringify([records,words,hits,exact])).digest('hex').slice(0,16);
 const s=JSON.stringify({version,records,words,hits,exact});const file=new URL('tema-v1.bin',hub);
 if(process.argv.includes('--check')){if(gunzipSync(read(file)).toString()!==s)throw Error('Stale '+file);}
 else write(file,gzipSync(s,{level:9}));
 console.log(lang||'cs',cat.max,'pages',records.length,'targets',words.length,'words',read(file).length,'bytes');
}
