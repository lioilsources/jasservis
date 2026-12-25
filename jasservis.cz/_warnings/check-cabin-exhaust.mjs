// Exhaust fumes in the cabin: the real cabinExhaust() from warning-search.js run on fixed CS/EN/DE scenarios
// (Claude, 25. 12. 2026, revision 4 after the review of revision 3). The function is taken from the shipped script, so
// a change of the script is tested, not a copy. Each scenario says whether the emergency card is expected.
// Sources of the scenarios: the 30 scenarios of auditor A (web-cabin.cjs, 25. 12.), their Czech counterparts and the
// end, uncertainty and poisoning-symptom pairs added in revision 4.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
const src = await readFile(new URL('../wp-content/themes/jasservis-2026/warning-search.js', import.meta.url), 'utf8');
function block(name) {
  const start = src.indexOf(`  function ${name}(`); assert.ok(start >= 0, name);
  let depth = 0, i = src.indexOf('{', start);
  for (; i < src.length; i++) { if (src[i] === '{') depth++; else if (src[i] === '}' && --depth === 0) break; }
  return src.slice(start, i + 1);
}
const clauses = src.match(/  const symptomClauses = q => [^\n]+/)[0];
const context = vm.createContext({});
vm.runInContext(`
let language='cs', czech=true;
const shopText=(cs,en,de)=>language==='cs'?cs:language==='en'?en:de;
const guideHref=href=>href;
const ui={guide:''};
const answer=(message,guide)=>({message,guide});
${clauses}
${block('fold')}
${block('cabinExhaust')}
function probe(lang,raw){ language=lang; czech=lang==='cs'; return cabinExhaust(fold(raw),''); }
`, context, {timeout: 2000});
const cases = [
  // auditor A, English
  ['en', true, 'Exhaust fumes are coming from the vents'],
  ['en', true, 'Exhaust gas is seeping through the dashboard vents'],
  ['en', true, 'I smell exhaust from the heater'],
  ['en', true, 'Exhaust fumes coming through my air conditioning'],
  ['en', false, 'No exhaust smell from the vents, just a musty smell'],
  ['en', false, 'The heater fan smells damp'],
  ['en', false, 'The vents are not blowing exhaust fumes'],
  ['en', false, 'Exhaust fumes are not coming through the vents'],
  ['en', false, 'I cannot smell exhaust fumes in the car'],
  ['en', false, 'Exhaust fumes are outside the car, not inside the cabin'],
  ['en', false, 'Exhaust fumes in the cabin have stopped'],
  ['en', true, "I don't smell mold, I smell exhaust from the vents"],
  ['en', true, 'There is no smoke, exhaust fumes are getting into my car'],
  ['en', true, 'No exhaust smell outside but exhaust fumes are leaking from the vents'],
  ['en', true, 'Exhaust fumes are getting inside my van'],
  // auditor A, German
  ['de', true, 'Aus der Lüftung riecht es nach Abgasen'],
  ['de', true, 'Abgase kommen durch die Heizung ins Auto'],
  ['de', true, 'Abgasgeruch aus dem Gebläse'],
  ['de', true, 'Es riecht nach Abgasen aus den Lüftungsdüsen'],
  ['de', false, 'Kein Abgasgeruch aus den Düsen'],
  ['de', false, 'Die Klimaanlage riecht muffig'],
  ['de', false, 'Abgase kommen nicht durch die Heizung ins Auto'],
  ['de', false, 'Abgasgeruch im Innenraum ist nicht mehr da'],
  ['de', false, 'Die Lüftung riecht überhaupt nicht nach Abgasen'],
  ['de', false, 'Es riecht in der Kabine nicht nach Abgasen'],
  ['de', true, 'Kein Abgasgeruch draußen, aber Abgase kommen durch die Heizung ins Auto'],
  ['de', true, 'Kein Rauch, Abgase kommen durch die Heizung ins Auto'],
  ['de', true, 'Kein Schimmelgeruch, es riecht nach Abgasen aus den Düsen'],
  ['de', true, 'Die Luft aus der Heizung stinkt nach Abgasen'],
  ['de', true, 'Abgase strömen aus den Lüftungsdüsen'],
  // revision 4: end with and without poisoning symptoms, uncertainty, outside vs inside
  ['en', true, 'The exhaust fumes in the cabin have stopped but I feel dizzy'],
  ['en', true, 'Not sure if exhaust fumes are coming from the vents'],
  ['en', false, 'Exhaust fumes are outside the car'],
  ['en', true, 'Exhaust fumes are outside and inside the car too'],
  ['de', true, 'Abgasgeruch im Innenraum ist weg, aber ich habe Kopfschmerzen'],
  ['de', false, 'Abgase kommen nicht ins Auto'],
  // Czech counterparts
  ['cs', true, 'Z výdechů jdou spaliny'],
  ['cs', true, 'Není tam kouř, do auta jdou spaliny'],
  ['cs', true, 'Necítím plíseň, z výdechů jde smrad výfuku'],
  ['cs', true, 'Kouř nevidím, ale z topení cítím spaliny'],
  ['cs', false, 'Necítím spaliny v autě'],
  ['cs', false, 'Spaliny nejdou do auta'],
  ['cs', false, 'Spaliny v kabině už necítím'],
  ['cs', false, 'Spaliny v kabině už přestaly'],
  ['cs', true, 'Spaliny v kabině už přestaly, ale bolí mě hlava'],
  ['cs', false, 'Výfuk drnčí a topení netopí'],
];
let pass = 0; const fails = [];
for (const [lang, expected, raw] of cases) {
  const actual = !!vm.runInContext('probe(l,r)', Object.assign(context, {l: lang, r: raw}), {timeout: 1000})?.emergency;
  actual === expected ? pass++ : fails.push(`${lang} ${expected ? 'má' : 'nemá'} dát krizovou kartu: ${raw}`);
}
assert.deepEqual(fails, [], fails.join('\n'));
console.log(`cabin exhaust: ${pass}/${cases.length} scenarios (CS ${cases.filter(c => c[0] === 'cs').length}, EN ${cases.filter(c => c[0] === 'en').length}, DE ${cases.filter(c => c[0] === 'de').length})`);
