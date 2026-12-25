// Exhaust fumes in the cabin: the real cabinExhaust() from warning-search.js run on fixed CS/EN/DE scenarios
// (Claude, 25. 12. 2026, revision 4 after the review of revision 3; revision 5 after the review of revision 4). The function is taken from the shipped script, so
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
  // revision 5: the review of revision 4 (9 listed examples), contractions, several mentions, end with and without
  // symptoms, symptoms with an unknown place, doubt, other topics

  // review of revision 4 (9 listed examples)
  ['en', true, 'Exhaust fumes are entering the cabin, not smoke'],
  ['en', false, "I don't smell exhaust fumes in the car"],
  ['en', false, "Exhaust fumes aren't coming through the vents"],
  ['en', true, 'Exhaust fumes are outside the car, not inside the cabin, and exhaust fumes are coming through the vents'],
  ['cs', true, 'Necítím spaliny venku, v autě cítím spaliny'],
  ['cs', true, 'Spaliny v kabině už nejsou, ale motá se mi hlava'],
  ['cs', true, 'Spaliny v kabině už necítím, ale bolí mě hlava'],
  ['de', true, 'Abgasgeruch im Innenraum ist nicht mehr da, mir ist schwindlig'],
  ['de', false, 'Abgasgeruch im Innenraum ist weg und ich habe keine Kopfschmerzen'],
  // contractions and verb negation
  ['en', false, "Exhaust fumes don't come through the vents"],
  ['en', false, "There aren't any exhaust fumes in the cabin"],
  ['en', false, "I can't smell exhaust in the car"],
  ['en', true, "I can't see smoke but I smell exhaust from the vents"],
  ['en', true, "It isn't smoke, exhaust fumes are getting into the car"],
  ['de', false, 'Es kommen keine Abgase durch die Lüftung'],
  ['de', false, 'Ich rieche im Auto keine Abgase'],
  ['de', true, 'Kein Rauch zu sehen, aber es riecht im Auto nach Abgasen'],
  ['cs', false, 'Do auta žádné spaliny nejdou'],
  ['cs', false, 'V autě spaliny necítím'],
  ['cs', true, 'Kouř to není, z ventilace jdou spaliny'],
  // several mentions: the first does not suppress the next
  ['en', true, 'No exhaust smell outside, but exhaust fumes are in the cabin'],
  ['en', false, 'Exhaust fumes outside, none in the car'],
  ['de', true, 'Draußen keine Abgase, aber im Innenraum riecht es nach Abgasen'],
  ['cs', true, 'Venku spaliny necítím, ale v kabině jo, jdou tam spaliny'],
  ['cs', false, 'Spaliny jsou jen venku, do auta nejdou'],
  // end of the smell and symptoms (the danger is not over when the smell is)
  ['en', true, 'The exhaust smell in the car is gone but my head hurts'],
  ['en', true, "I don't smell exhaust fumes in the car anymore, I feel sick"],
  ['en', false, "The exhaust fumes in the cabin have stopped and nobody has a headache"],
  ['de', true, 'Die Abgase im Auto sind verschwunden, aber mir ist übel'],
  ['de', false, 'Die Abgase im Auto sind verschwunden, niemand hat Kopfschmerzen'],
  ['cs', true, 'Spaliny v autě vyvětraly, ale je mi zle'],
  ['cs', false, 'Spaliny v autě vyvětraly a hlava mě nebolí'],
  ['cs', true, 'Spaliny v kabině přestaly, ale točí se mi hlava'],
  // symptoms with a report of an unknown place
  ['en', true, 'I smell exhaust fumes and I am dizzy'],
  ['cs', true, 'Cítím spaliny a bolí mě hlava'],
  ['de', true, 'Ich rieche Abgase und habe Kopfschmerzen'],
  // uncertainty is a report
  ['en', true, 'Not sure whether exhaust fumes are getting into the cabin'],
  ['de', true, 'Ich bin nicht sicher, ob Abgase durch die Heizung kommen'],
  ['cs', true, 'Nevím, jestli do auta nejdou spaliny z výfuku'],
  // other vehicles and other topics
  ['en', false, 'The heater smells musty and damp'],
  ['de', false, 'Die Heizung riecht verbrannt'],
  ['cs', false, 'Z topení jde pára'],
  ['cs', false, 'Výfuk bouchá a z výfuku jde kouř'],
  // revision 5: held-out variations written before the first run of the new reading (not tuned case by case)

  ['en',true,'The cabin smells of exhaust'],
  ['en',true,'Exhaust fumes keep coming in through the air vents while driving'],
  ['en',false,'There is no exhaust smell anywhere in the car'],
  ['en',false,'Exhaust fumes are no longer coming through the vents'],
  ['en',true,'Exhaust fumes are no longer coming through the vents but my wife feels dizzy'],
  ['en',true,'Smoke? No. Exhaust fumes inside the car? Yes'],
  ['en',false,'Exhaust is leaking outside under the car, nothing in the cabin'],
  ['en',true,'My kids complain of a headache and the car smells like exhaust inside'],
  ['en',false,"We don't have headaches and there are no exhaust fumes in the van"],
  ['en',true,'Maybe exhaust fumes are getting into the van'],
  ['de',true,'Im Auto riecht es stark nach Abgasen'],
  ['de',false,'Im Auto riecht es nicht nach Abgasen'],
  ['de',true,'Es riecht nicht verbrannt, aber Abgase kommen ins Auto'],
  ['de',false,'Abgase kommen nur draußen aus dem Auspuff, nicht ins Auto'],
  ['de',true,'Der Abgasgeruch im Auto ist weg, aber meine Tochter ist benommen'],
  ['de',true,'Vielleicht kommen Abgase durch die Lüftung'],
  ['de',false,'Kein Abgasgeruch mehr im Innenraum und uns geht es gut'],
  ['cs',true,'V autě smrdí výfukové plyny'],
  ['cs',true,'Z klimatizace táhne výfuk'],
  ['cs',false,'Výfukové plyny do kabiny nejdou'],
  ['cs',true,'Do kabiny jdou spaliny a dcera má závrať'],
  ['cs',true,'Spaliny už v autě necítím, ale manželka zvrací'],
  ['cs',false,'Spaliny už v autě necítím a nikomu není zle'],
  ['cs',true,'Není to plíseň ani pára, v autě jsou cítit spaliny'],
  ['cs',false,'Spaliny cítím jen venku u výfuku'],
  ['cs',true,'Možná jdou do auta spaliny'],
  ['cs',true,'Venku nic, ale uvnitř cítím výfuk'],
  ['cs',false,'Necítím žádné spaliny v kabině ani venku'],
];
let pass = 0; const fails = [];
for (const [lang, expected, raw] of cases) {
  const actual = !!vm.runInContext('probe(l,r)', Object.assign(context, {l: lang, r: raw}), {timeout: 1000})?.emergency;
  actual === expected ? pass++ : fails.push(`${lang} ${expected ? 'má' : 'nemá'} dát krizovou kartu: ${raw}`);
}
assert.deepEqual(fails, [], fails.join('\n'));
console.log(`cabin exhaust: ${pass}/${cases.length} scenarios (CS ${cases.filter(c => c[0] === 'cs').length}, EN ${cases.filter(c => c[0] === 'en').length}, DE ${cases.filter(c => c[0] === 'de').length})`);
// revision 5: a denial or an end without symptoms never gives reassurance. If the question says nothing else it gets the
// article's own sentences that carbon monoxide has no smell (no emergency card); a question about something else gets
// nothing from this rule.
const pointer = [

  ['cs', 'Spaliny v kabině už přestaly'],
  ['de', 'Kein Abgasgeruch aus den Düsen'],
  ['en', "I don't smell exhaust fumes in the car"],
  ['de', 'Abgasgeruch im Innenraum ist weg und ich habe keine Kopfschmerzen'],
];
const noPointer = [

  ['cs', 'Píská topení a výfuk v kabině nesmrdí'],
  ['cs', 'V kabině necítím výfuk, motor jen cvakne'],
  ['en', 'No exhaust smell from the vents, just a musty smell'],
];
const pfails = [];
for (const [lang, raw] of pointer) {
  const r = vm.runInContext('probe(l,r)', Object.assign(context, {l: lang, r: raw}), {timeout: 1000});
  if (!(r && !r.emergency && /\(CO\)/.test(r.message) && !/bezpečn\w* návrat|safe to return|sicher zurück/i.test(r.message))) pfails.push(`${lang} bez sdělení o CO: ${raw}`);
}
for (const [lang, raw] of noPointer) {
  const r = vm.runInContext('probe(l,r)', Object.assign(context, {l: lang, r: raw}), {timeout: 1000});
  if (r) pfails.push(`${lang} pravidlo spalin převzalo jinou otázku: ${raw}`);
}
assert.deepEqual(pfails, [], pfails.join('\n'));
console.log(`cabin exhaust: carbon monoxide note ${pointer.length}/${pointer.length}, other questions untouched ${noPointer.length}/${noPointer.length}`);
