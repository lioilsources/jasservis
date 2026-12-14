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
