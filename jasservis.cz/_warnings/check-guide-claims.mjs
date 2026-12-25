// Published guide claims that must keep their scope (Claude, 25. 12. 2026, review of #694/#695).
// 1. Filter regeneration: the condition comes before the instruction, and speeds, engine speeds and durations without a
//    publicly verifiable source (Škoda manuals by VIN, Volkswagen digital manuals by VIN) are not published (HOLD).
// 2. Steering after the 12 V battery was disconnected: a short turn to full lock only when the vehicle's own manual says
//    so, and holding the wheel at full lock are kept apart.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
const root=new URL('../',import.meta.url);
const page=async p=>readFile(new URL(p,root),'utf8');
const text=h=>h.replace(/<[^>]+>/g,' ').replace(/\s+/g,' ');
const values=/\b\d+(?:\s*[–-]\s*\d+)?\s*(?:km\/h|ot\.\/min)|\bdo\s+\d+\s*minut|\b\d+\s*(?:až|–|-)\s*\d+\s*minut|\bpo\s+(?:více\s+než\s+|zhruba\s+)?\d+\s*minut/;
function block(h,id,end){
  const i=h.indexOf(`id="${id}"`); assert.ok(i>=0,id);
  const j=end?h.indexOf(end,i):h.indexOf('</section>',i); assert.ok(j>i,id+' end');
  return text(h.slice(i,j));
}
const skoda=['skoda-fabia-4','skoda-kamiq','skoda-karoq','skoda-kodiaq-2','skoda-octavia-4','skoda-scala','skoda-superb-4'];
for(const slug of skoda){
  const b=block(await page(`rady-pro-ridice/${slug}/index.html`),'hub-dpf','<section class="article-section" id="skoda-dpf-');
  assert.ok(!values.test(b),slug+': neověřená rychlost, otáčky nebo doba: '+(b.match(values)||[''])[0]);
  assert.ok(b.indexOf('Nejdřív podmínka')>=0 && b.indexOf('Nejdřív podmínka')<b.indexOf('Filtr se čistí jízdou'),slug+': podmínka až za pokynem');
  assert.match(b,/návodu k obsluze svého vozu/,slug);
}
const general=await page('rady-pro-ridice/cisteni-vyfukovych-plynu/index.html');
for(const [id,end] of [['skoda-dpf','<h3>Rozdíly podle modelu</h3>'],['vw-dpf','<h3>Rozdíly podle modelu</h3>'],['vwuv-dpf','<h3>Rozdíly podle modelu</h3>']]){
  const b=block(general,id,end);
  assert.ok(!values.test(b),id+': neověřená rychlost, otáčky nebo doba: '+(b.match(values)||[''])[0]);
  const c=b.search(/[Nn]ejdřív podmínka/); assert.ok(c>=0,id+': chybí podmínka');
  const s=b.search(/Filtr se čistí jízdou|jeďte|Rychlost a dobu jízdy/); assert.ok(s<0||c<s,id+': podmínka až za pokynem');
}
const multivan=block(await page('rady-pro-ridice/vw-multivan/index.html'),'hub-dpf');
assert.ok(!/50–120 km\/h|30 minut/.test(multivan),'vw-multivan: neověřené hodnoty');
// Revision 4: every practical step comes after the condition, the condition does not contradict an expected symptom,
// diesel DPF is named before diesel-only steps, smell is not called normal, and the fuel-reserve claim stays in HOLD.
const steps=/\b(?:jeďte|nevypínejte|čistěte|natankujte|řaďte|vyhněte se|Rychlost a dobu jízdy|Rychlost, otáčky a dobu jízdy)\b/g;
const firstStep=b=>{let m,first=Infinity; steps.lastIndex=0; while((m=steps.exec(b))) first=Math.min(first,m.index); return first;};
const vwuvBlocks=[['vw-multivan',multivan],['cisteni-vyfukovych-plynu#vwuv-dpf',block(general,'vwuv-dpf','<h3>Rozdíly podle modelu</h3>')]];
for(const [name,b] of vwuvBlocks){
  const c=b.search(/[Nn]ejdřív podmínka/); assert.ok(c>=0,name+': chybí podmínka');
  assert.ok(c<firstStep(b),name+': praktický pokyn před podmínkou');
  const d=b.indexOf('naftových motorů s filtrem pevných částic (DPF)'); assert.ok(d>c && d<firstStep(b)+400,name+': DPF až po pokynech');
  assert.ok(!/zápach[^.]*normální/.test(b),name+': zápach označen za normální');
  assert.ok(!/rezerv[^.]*automaticky přeruší/.test(b),name+': tvrzení o rezervě je v HOLD');
}
for(const slug of skoda){
  const b=block(await page(`rady-pro-ridice/${slug}/index.html`),'hub-dpf','<section class="article-section" id="skoda-dpf-');
  assert.ok(!/ztrát\w* výkonu/.test(b),slug+': ztráta výkonu jako podmínka odporuje „počítejte s nižším výkonem“');
  assert.ok(b.search(/[Nn]ejdřív podmínka/)<firstStep(b),slug+': praktický pokyn před podmínkou');
  assert.match(b,/naftový filtr DPF a benzinový filtr GPF/,slug+': DPF a GPF nerozlišeny');
  // revision 5: one instruction for one trigger – another warning means do not clean by driving, stop safely and call
  // for help, everywhere in the block (no second, different instruction for the same warning)
  assert.ok(!/přidá-li se[^.]*kontrolk[^.]*řiďte se/.test(b),slug+': další kontrolka má dva různé pokyny');
  assert.match(b,/další rozsvícené výstraze nebo pokynu STOP jízdou nečistěte, bezpečně zastavte a zavolejte pomoc/,slug+': chybí jednotný pokyn při další výstraze');
  assert.match(b,/Pokud se přidá jiná výstraha[^.]*bezpečně zastavte, dál nejeďte a zavolejte pomoc/,slug+': závěr se liší od podmínky');
}
{ // the general article, Škoda section: the same single instruction
  const b=block(await page('rady-pro-ridice/cisteni-vyfukovych-plynu/index.html'),'skoda-dpf','<h3>Rozdíly podle modelu</h3>');
  assert.ok(!/přidá-li se[^.]*kontrolk[^.]*řiďte se/.test(b),'obecný článek Škoda: další kontrolka má dva různé pokyny');
  assert.match(b,/Pokud se přidá jiná výstraha[^.]*bezpečně zastavte, dál nejeďte a zavolejte pomoc/,'obecný článek Škoda: závěr se liší od podmínky');
}
const steer=text(await page('rady-pro-ridice/volant-za-jizdy-ztezkne/index.html'));
assert.match(steer,/krátké otočení volantem do krajních poloh proveďte jen tehdy, když ho návod vašeho vozu po odpojení baterie výslovně uvádí/);
assert.match(steer,/Delší držení volantu na dorazu to není a bez pokynu návodu ho nezkoušejte/);
assert.ok(!/Nezkoušejte univerzální držení volantu v dorazu/.test(steer));
// 3. Passages without an independent public source stay in HOLD (not published): the Audi 4.0 V8 example for running the
//    engine at a standstill and the balance-shaft hexagon detail of some 2.0 TDI.
for(const lang of ['','en/','de/']){
  const h=text(await page(lang+'rady-pro-ridice/motor-se-prehriva/index.html'));
  assert.ok(!/4\.0 V8/.test(h),lang+'motor-se-prehriva: příklad 4.0 V8 je v HOLD');
}
assert.ok(!/Šestihranný unašeč/.test(text(await page('rady-pro-ridice/cervena-vystraha-tlaku-oleje/index.html'))),'cervena-vystraha-tlaku-oleje: detail v HOLD');
console.log('guide claims: 7 Škoda pages, 3 brand sections, Multivan, one instruction per DPF trigger, steering after battery disconnection, 2 HOLD passages');
