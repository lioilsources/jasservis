// Optional, offline packaging step for a fresh PRIVATE staging directory only.
// Does not run as part of the static site build. Never point it at the repo.
import {realpath,readFile,writeFile,rename,copyFile,constants} from 'node:fs/promises';
import {dirname,join,relative,isAbsolute,sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const repo = await realpath(join(here,'../../..'));
if (process.argv.length!==3) throw new Error('Zadejte samostatnou složku pro neveřejný náhled.');
const stage = await realpath(process.argv[2]);
const hub = await realpath(join(stage,'kontrolky-a-vystrazna-hlaseni'));
const filename = join(hub,'index.html');
const path = relative(repo,hub);
if (!path.startsWith('..'+sep) && !isAbsolute(path)) throw new Error('Složka leží v repozitáři.');
if (dirname(hub)!==stage || await realpath(filename)!==filename) throw new Error('Nepovolený odkaz na jinou složku.');
const html = await readFile(filename,'utf8');
if (!html.includes('id="advisor"') || !html.includes('/warning-search.js?') ||
    html.includes('hlas-zakaznika.js') || html.split('</body>').length!==2) {
  throw new Error('Vyžaduje se čistá kopie české poradny.');
}
const script = '<script defer src="./hlas-zakaznika.js"></script>\n';
await copyFile(join(here,'voice-client.js'),join(hub,'hlas-zakaznika.js'),constants.COPYFILE_EXCL);
const temp = filename+'.voice-'+process.pid;
await writeFile(temp,html.replace('</body>',script+'</body>'),{flag:'wx'});
await rename(temp,filename);

// The isolated build also runs on Chromium 83 (Qt). Keep the original site
// untouched and preserve the search logic in the staged Czech engine.
const engine = join(stage,'wp-content/themes/jasservis-2026/warning-search.js');
if (await realpath(engine)!==engine) throw new Error('Neplatná cesta k poradně.');
const js = await readFile(engine,'utf8');
const compat = "if (!Element.prototype.replaceChildren) Element.prototype.replaceChildren=function(...items){this.textContent='';this.append(...items);};\n";
// Isolate this addition from the shared site until the separate advice changes
// are reconciled. Use the same priority chain for typed and spoken reports.
const anchor='if (czech) return parkedPuncture(whole,make);';
if(js.split(anchor).length!==2) throw new Error('Změnila se pravidla poradny. Zkontrolujte zařazení defektu.');
const highway = String.raw`if (czech && /\bna dalnici\b/.test(whole) &&
        /\b(?:defekt|pichl(?:a|i)?|pichnul|prazdn(?:ou|a|e))\b/.test(whole) &&
        whole.split(' ').every(w=>/^(?:na|dalnici|mam|mame|je|mi|nam|jsem|jsme|ted|uz|a|jedu|jedeme|stojim|stojime|krajnici|u|svodidel|defekt|pichl|pichla|pichli|pichnul|prazdnou|prazdna|prazdne|gumu|guma|kolo|pneu|pneumatiku|pneumatika|pneumatiky|pomoc|prosim|co|delat|jak|postupovat)$/.test(w))) {
      const first=/\b(?:stojim|stojime)\b/.test(whole)?'':'Plynule zpomalte a bezpečně zastavte co nejvíce vpravo mimo jízdní pruhy. ';
      return {...answer(first+'Zapněte výstražná světla. Před vystoupením si oblékněte reflexní vestu. Pokud je to bezpečné, vystupte stranou od provozu a všichni se přesuňte za svodidla. Při bezprostředním ohrožení volejte 112. Na krajnici kolo neměňte. Z bezpečí volejte asistenci.',
        roadsideHelp(),{title:'Defekt pneumatiky',href:guideHref('../rady-pro-ridice/defekt-pneumatiky/#article-now',make),description:ui.guide}),
        noIntake:true,noTopicAI:true,drivingAdvice:true};
    }
    `;
const compatible = compat + js.replace(anchor,()=>highway+anchor).replace('previous.titled ||= page.heading.includes(term);',
    'if (!previous.titled) previous.titled = page.heading.includes(term);')
  .replace(/\.replaceAll\(' ',\s*''\)/g,".replace(/ /g,'')")
  .replace("dialog.addEventListener('close', () => {\n      clearCase();",
    "dialog.addEventListener('close', () => {\n      if (dialog.open) return;\n      clearCase();")
  .replaceAll("Object.hasOwn(","Object.prototype.hasOwnProperty.call(")
  .replace(".split(' ').at(-1)",".split(' ').slice(-1)[0]");
if (js!==compatible) {
  const tempJs = engine+'.voice-'+process.pid;
  await writeFile(tempJs,compatible,{flag:'wx'});
  await rename(tempJs,engine);
}
