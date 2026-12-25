// Exhaust fumes in the cabin: the real cabinExhaust() from warning-search.js run on fixed CS/EN/DE scenarios
// (Claude, 25. 12. 2026, revision 4 after the review of revision 3; revision 5 after the review of revision 4; revision 6 after the review of revision 5; revision 7 after the review of revision 6). The function is taken from the shipped script, so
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
var typedQuestion='';
const shopText=(cs,en,de)=>language==='cs'?cs:language==='en'?en:de;
const guideHref=href=>href;
const ui={guide:''};
const answer=(message,...items)=>({message,guide:items[0],items});
${clauses}
${block('fold')}
${block('cabinExhaust')}
${block('otherSmell')}
// revision 7: the typed text with its punctuation is the page's typedQuestion (sentence and clause breaks)
function probe(lang,raw){ language=lang; czech=lang==='cs'; typedQuestion=raw; return cabinExhaust(fold(raw),''); }
// and without it (spoken input or a field without punctuation): only the folded words
function probeBare(lang,raw){ language=lang; czech=lang==='cs'; typedQuestion=''; return cabinExhaust(fold(raw),''); }
function probeLate(lang,raw){ language=lang; czech=lang==='cs'; typedQuestion=raw; return cabinExhaust(fold(raw),'',true); }
function probeOther(lang,raw){ language=lang; czech=lang==='cs'; typedQuestion=raw; return otherSmell(fold(raw),''); }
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
  // revision 6: the independent set of the review of revision 5 (48 sentences; known to the author from now on)
  ['cs', true, "Spaliny mi jdou přímo do vozu, ale motor ještě běží."],
  ['cs', true, "V dodávce jsou cítit spaliny."],
  ['cs', true, "Z větráků jde dovnitř zápach spalin."],
  ['cs', true, "Do auta jde smrad z vejfuku, žádnej kouř."],
  ['cs', true, "Spaliny jsou v autě. Neomdlel jsem a nezvracím."],
  ['cs', true, "Spaliny v kabině zmizely, manželce se točí hlava."],
  ['cs', true, "Už to v autě po spalinách nesmrdí, ale malý je malátný."],
  ['cs', true, "Nedokážu říct, jestli do vozu nejdou spaliny."],
  ['cs', true, "Spaliny foukají přes otevřené okno dovnitř."],
  ['cs', true, "V autě není pára. Od ventilace sem táhnou spaliny."],
  ['cs', false, "Spaliny jdou ven z výfuku a ventilace normálně funguje."],
  ['cs', false, "Spaliny jsou venku. V kabině běží ventilace."],
  ['cs', false, "Spaliny v kabině už nejsou. Nezvracím."],
  ['cs', false, "Spaliny v kabině už nejsou a hlava se mi netočí."],
  ['cs', false, "Mám Škodu a spaliny vůbec do auta nejdou."],
  ['cs', false, "Do kabiny nejde zápach spalin, jen je tam vlhko."],
  ['en', true, "I can smell exhaust inside my vehicle and my passenger feels fine."],
  ['en', true, "I can smell exhaust inside; there is no smoke."],
  ['en', true, "Exhaust is getting into the passenger compartment through a cracked window."],
  ['en', true, "Exhaust fumes are inside the car, not coolant."],
  ['en', true, "Exhaust fumes were in the cabin but have cleared. My passenger passed out."],
  ['en', true, "The exhaust smell is gone from the van, but I'm having trouble staying awake."],
  ['en', true, "I'm not certain there aren't exhaust fumes in the cabin."],
  ['en', true, "Exhaust fumes are coming into the cabin, and my head isn't hurting."],
  ['en', true, "I smell exhaust fumes and I'm nauseous."],
  ['en', true, "No smell outside. In the car I can smell exhaust."],
  ['en', false, "Exhaust fumes are only outside and I turned the heater off."],
  ['en', false, "Exhaust fumes are outside the car. The vents work fine."],
  ['en', false, "Exhaust fumes aren't getting inside at all."],
  ['en', false, "There is no sign whatsoever of any exhaust fumes inside the cabin."],
  ['en', false, "Exhaust fumes in the van went away. My head doesn't hurt."],
  ['en', false, "No exhaust is coming through the vents, just cold air."],
  ['de', true, "Abgase gelangen durch die Lüftung in den Fahrzeuginnenraum."],
  ['de', true, "Im Wagen stinkt es nach Abgasen, aber ich sehe keinen Rauch."],
  ['de', true, "Abgasgeruch im Cockpit, obwohl der Motor schon aus ist."],
  ['de', true, "Abgase kommen durch das offene Fenster ins Fahrzeug."],
  ['de', true, "Der Abgasgeruch ist weg, aber meinem Sohn ist schlecht."],
  ['de', true, "Der Abgasgeruch im Wagen ist verflogen, meine Tochter ist ohnmächtig."],
  ['de', true, "Ich bin mir nicht sicher, ob wirklich keine Abgase im Auto sind."],
  ['de', true, "Keine Spuren von Rauch. Abgasgeruch im Innenraum."],
  ['de', true, "Mir ist schwindelig und ich rieche Abgase."],
  ['de', true, "Ich rieche Abgase im Auto, Kopfschmerzen habe ich nicht."],
  ['de', false, "Abgasgeruch nur draußen und die Lüftung ist an."],
  ['de', false, "Draußen sind Abgase zu riechen. Im Auto läuft nur die Heizung."],
  ['de', false, "Der Abgasgeruch im Auto ist weg und mir ist nicht mehr schwindlig."],
  ['de', false, "Der Abgasgeruch ist verflogen, Kopfschmerzen haben wir keine."],
  ['de', false, "Abgasgeruch dringt auf keinen Fall ins Auto."],
  ['de', false, "Abgasgeruch ist nicht feststellbar, im Wagen läuft die Lüftung."],
  // revision 6: held-out set A written and frozen before the new reading (SHA-256 7e585c27…), first run 58/60
  ['cs', true, "V obytňáku cítím výfukové plyny."],
  ['cs', true, "Přes větrání se do kabiny dostává smrad z výfuku."],
  ['cs', true, "Táta říká, že v autě smrdí spaliny, a je mu špatně."],
  ['cs', true, "Výfukové plyny jsou cítit i vevnitř, nejen venku."],
  ['cs', true, "Spaliny už vyvětraly, ale syn usíná a nejde ho probudit."],
  ['cs', true, "Asi do auta jdou spaliny, nejsem si jistý."],
  ['cs', true, "Po zapnutí topení je v kabině cítit výfuk a bolí nás hlavy."],
  ['cs', true, "Z klimatizace jde zápach výfukových plynů, žádná pára."],
  ['cs', true, "Jedeme v dodávce a dovnitř táhnou spaliny."],
  ['cs', true, "Spaliny v autě před chvílí přestaly, dcera je zmatená."],
  ['cs', false, "Spaliny jdou jen z výfuku ven, v autě nic necítíme."],
  ['cs', false, "Výfuk je hlasitý, ale spaliny do auta nejdou."],
  ['cs', false, "Spaliny venku u výfuku, uvnitř je vzduch čistý."],
  ['cs', false, "V kabině je cítit jen spálená spojka, spaliny ne."],
  ['cs', false, "Ventilace běží naplno a spaliny zůstávají venku."],
  ['cs', false, "Spaliny v autě vyvětraly a všichni jsou v pořádku."],
  ['cs', false, "Do kabiny spaliny nepronikají, jen je zamlžené okno."],
  ['cs', false, "Klimatizace fouká studený vzduch, bez zápachu spalin."],
  ['cs', false, "Spaliny jsou cítit jen při startu venku za autem."],
  ['cs', false, "Nikdo z nás necítí v autě spaliny."],
  ['en', true, "There's an exhaust smell inside the camper."],
  ['en', true, "Fumes from the exhaust are seeping in through the floor."],
  ['en', true, "The car fills with exhaust whenever I turn on the fan."],
  ['en', true, "Not smoke, it's exhaust in the cabin."],
  ['en', true, "The exhaust smell went away but my son keeps throwing up."],
  ['en', true, "I think exhaust fumes might be getting into the van."],
  ['en', true, "Exhaust is coming in through the vents and my daughter is drowsy."],
  ['en', true, "Exhaust odor in the cabin even with the windows closed."],
  ['en', true, "It smells like exhaust inside, and nobody feels sick yet."],
  ['en', true, "We had exhaust in the cabin, it cleared, and now my husband is confused."],
  ['en', false, "Exhaust fumes stay outside; the cabin air is clean."],
  ['en', false, "The exhaust pipe is loud but nothing smells inside."],
  ['en', false, "I smell burnt clutch in the cabin, not exhaust."],
  ['en', false, "The heater works and exhaust fumes stay outside the car."],
  ['en', false, "Exhaust fumes cleared from the cabin and everyone feels fine."],
  ['en', false, "No exhaust smell inside at all, only damp."],
  ['en', false, "The vents only blow cold air, no exhaust."],
  ['en', false, "Exhaust smell outside at the back of the car when starting."],
  ['en', false, "None of us smells exhaust in the car."],
  ['en', false, "The fan is on and the exhaust stays outside."],
  ['de', true, "Im Wohnmobil riecht es nach Abgasen."],
  ['de', true, "Durch den Boden dringt Abgasgeruch in den Innenraum."],
  ['de', true, "Mein Mann sagt, im Auto stinkt es nach Abgasen, und ihm ist übel."],
  ['de', true, "Abgase auch drinnen, nicht nur draußen."],
  ['de', true, "Der Abgasgeruch ist verschwunden, aber mein Sohn ist sehr müde und kaum wach."],
  ['de', true, "Ich glaube, es kommen Abgase ins Auto, bin mir aber nicht sicher."],
  ['de', true, "Seit ich die Heizung einschalte, riecht es im Wagen nach Abgas und wir haben Kopfweh."],
  ['de', true, "Aus der Klimaanlage kommt Abgasgeruch, kein Dampf."],
  ['de', true, "Wir fahren im Transporter und Abgase ziehen nach innen."],
  ['de', true, "Der Abgasgeruch im Auto hat aufgehört, meine Tochter ist verwirrt."],
  ['de', false, "Die Abgase gehen nur hinten aus dem Auspuff raus, im Auto riechen wir nichts."],
  ['de', false, "Der Auspuff ist laut, aber Abgase kommen nicht ins Auto."],
  ['de', false, "Abgase draußen am Auspuff, drinnen ist die Luft sauber."],
  ['de', false, "Im Innenraum riecht es nur nach verbrannter Kupplung, nicht nach Abgasen."],
  ['de', false, "Die Lüftung läuft voll und die Abgase bleiben draußen."],
  ['de', false, "Der Abgasgeruch im Auto ist verflogen und allen geht es gut."],
  ['de', false, "Keine Abgase im Innenraum, nur die Scheiben beschlagen."],
  ['de', false, "Die Klimaanlage bläst kalte Luft, ohne Abgasgeruch."],
  ['de', false, "Abgasgeruch nur beim Starten draußen hinter dem Auto."],
  ['de', false, "Keiner von uns riecht Abgase im Auto."],
  // revision 6: held-out set B written and frozen after set A (SHA-256 b623c485…), first run 41/45
  ['cs', true, "Kabina je plná spalin."],
  ['cs', true, "Smrdí nám tu výfukové plyny, jsme v karavanu."],
  ['cs', true, "Výfuk táhne dovnitř škvírou u dveří."],
  ['cs', true, "Spaliny jdou do auta zespodu, kouř nevidím."],
  ['cs', true, "Je mi zle a v autě to smrdí spalinama."],
  ['cs', true, "Spaliny zmizely, ale babička nereaguje a je zmatená."],
  ['cs', true, "Nevím jistě, ale možná jdou do kabiny spaliny."],
  ['cs', false, "Spaliny necítíme ani uvnitř, ani venku."],
  ['cs', false, "Jen venku za autem je cítit výfuk."],
  ['cs', false, "V autě voní osvěžovač, žádné spaliny."],
  ['cs', false, "Spaliny v kabině vyprchaly, nikoho nebolí hlava."],
  ['cs', false, "Okno je otevřené a spaliny nejsou cítit."],
  ['cs', false, "Topení topí a spaliny do kabiny nejdou."],
  ['cs', false, "Výfuk drnčí, ale uvnitř nic necítím."],
  ['cs', true, "Přes otevřené okno jde dovnitř smrad z výfuku."],
  ['en', true, "The van reeks of exhaust."],
  ['en', true, "Exhaust smell is coming up through the floor into the cabin."],
  ['en', true, "My wife has a headache and the cabin smells of exhaust."],
  ['en', true, "It's not burning oil, it's exhaust fumes inside."],
  ['en', true, "The exhaust smell has faded but my mother passed out."],
  ['en', true, "Maybe it's exhaust getting into the car."],
  ['en', true, "Exhaust is getting in through the open window."],
  ['en', false, "We smell nothing inside, the exhaust is only outside."],
  ['en', false, "There's no exhaust smell, only the air freshener."],
  ['en', false, "Exhaust fumes went away and nobody has a headache."],
  ['en', false, "The window is open and there is no exhaust smell."],
  ['en', false, "The heater is on and exhaust is not getting into the cabin."],
  ['en', false, "The exhaust rattles but I smell nothing inside."],
  ['en', false, "Only outside behind the car can you smell exhaust."],
  ['en', false, "Neither inside nor outside can we smell exhaust."],
  ['de', true, "Der Innenraum ist voll Abgas."],
  ['de', true, "Im Camper stinkt es nach Abgasen."],
  ['de', true, "Abgase ziehen durch den Türspalt herein."],
  ['de', true, "Mir ist übel und im Auto riecht es nach Abgas."],
  ['de', true, "Der Abgasgeruch ist vorbei, aber Oma ist kaum ansprechbar und verwirrt."],
  ['de', true, "Ich bin unsicher, vielleicht kommen Abgase ins Auto."],
  ['de', true, "Durch das offene Fenster dringt Abgasgeruch herein."],
  ['de', false, "Wir riechen weder drinnen noch draußen Abgase."],
  ['de', false, "Nur draußen hinter dem Auto riecht man Abgase."],
  ['de', false, "Im Auto riecht es nach Duftbaum, keine Abgase."],
  ['de', false, "Der Abgasgeruch ist weg und niemand hat Kopfschmerzen."],
  ['de', false, "Das Fenster ist offen und es riecht nicht nach Abgasen."],
  ['de', false, "Die Heizung läuft und Abgase kommen nicht in den Innenraum."],
  ['de', false, "Der Auspuff klappert, aber drinnen riecht man nichts."],
  ['de', true, "Abgasgeruch im Fahrzeug, und mein Kind ist schläfrig."],
  // revision 6: a regression the release query suite found during revision 6, its close variants and the false alarms checked with the fix
  ['cs', false, "Auto zapáchá po benzínu, výfuk je nový."],
  ['cs', false, "Smrdí mi to v autě po spálené spojce a výfuk drnčí."],
  ['cs', false, "Smrdí to po výfuku jen venku za autem."],
  ['de', false, "Es riecht nach Benzin, der Auspuff ist neu."],
  ['de', false, "Es riecht nur draußen nach Auspuff."],
  ['cs', true, "zapáchá mi to v autě po výfuku"],
  ['de', true, "es riecht im Auto nach Auspuff"],
  ['cs', true, "smrdí mi to v autě po výfuku"],
  // revision 6: the short "cabin fumes" of the browser hint check (a regression found by the release browser suite) and its variants
  ['en', true, "cabin fumes"],
  ['en', true, "Exhaust smell inside the car and headache"],
  ['en', true, "fumes in the cabin"],
  ['en', true, "fumes inside the car"],
  ['en', false, "fumes outside the car"],
  ['en', false, "fuel fumes in the cabin"],
  ['en', false, "paint fumes inside the car"],
  ['en', false, "no fumes in the cabin"],
  // revision 7: the independent set of the review of revision 6 (30 sentences, SHA-256 acc03876…; known to the author from now on)
  ['cs', true, "Na kruháči dovnitř znovu proniknou spaliny, na rovince je to lepší."],
  ['cs', false, "Spaliny občas cítím u zadního nárazníku. V kabině pouze slyším hučení od kol."],
  ['cs', true, "Vůz je zevnitř cítit spalinami, možná přes těsnění pátých dveří."],
  ['cs', false, "Po výfuku je to cítit až za autem, v zavřeném voze žádný zápach."],
  ['cs', true, "V garáži nic, v autě na dálnici ale táhne výfukem."],
  ['cs', true, "Včera to v kabině bylo cítit výfukem. Ustalo to, spolujezdci je pořád na zvracení."],
  ['cs', false, "Dovnitř spaliny nejdou, nevolnost měla spolujezdkyně už před cestou."],
  ['cs', true, "Nedokážu vyloučit, že jsou to spaliny. Cítíme to oba uvnitř vozu."],
  ['cs', true, "Z výdechů topení při rozjezdu vane pach spalin. Klimatizace je vypnutá."],
  ['cs', false, "Nemáme v kabině spaliny ani jejich zápach, jen slabší proud vzduchu."],
  ['en', true, "Every time I back up, exhaust gets drawn into the back of the minivan."],
  ['en', false, "There is exhaust behind the vehicle. Inside, the blower merely makes a clicking sound."],
  ['en', true, "The tailpipe smell seeps past the rear hatch into the passenger compartment."],
  ['en', false, "The exhaust odor is confined to the street, and there is no odor inside the car."],
  ['en', true, "It's not the air conditioner. We smell exhaust once we're seated with the doors shut."],
  ['en', true, "The cabin reeked of exhaust, then cleared. My passenger still feels sick to her stomach."],
  ['en', false, "There are no exhaust fumes in the car. I felt dizzy before I left the house."],
  ['en', true, "I'm unsure if that smell I've noticed inside the SUV is exhaust."],
  ['en', true, "I smell exhaust whenever air comes out of the windshield vents."],
  ['en', false, "No exhaust smell in the passenger compartment, only a blower that won't spin."],
  ['de', true, "Beim Rückwärtsfahren zieht Abgas durch die Heckklappe nach drinnen."],
  ['de', false, "Hinter dem Fahrzeug riecht es nach Auspuff. Im Fahrgastraum hören wir ein Rattern."],
  ['de', true, "Der Fahrgastraum riecht nach Abgasen, vermutlich wegen der Heckklappendichtung."],
  ['de', false, "Es riecht nur hinter dem Wagen nach Abgas, im Wagen riecht es überhaupt nicht."],
  ['de', true, "An der Ampel stinkt es im Bus nach Abgas, die Lüftung ist dabei aus."],
  ['de', true, "Der Abgasgeruch aus dem Innenraum ist weg, aber meinem Beifahrer ist immer noch übel."],
  ['de', false, "Es sind keine Abgase im Auto. Mir war schon vor der Fahrt schwindlig."],
  ['de', true, "Ich kann nicht ausschließen, dass es im Innenraum nach Abgas riecht."],
  ['de', true, "Aus den Düsen an der Windschutzscheibe kommt Abgasgeruch."],
  ['de', false, "Kein Abgasgeruch im Fahrgastraum, nur der Lüfter dreht zu langsam."],
  // revision 7: held-out set C written and frozen before the sentence reading (SHA-256 6063bb37…), first run 55/60
  ['cs', true, "Celý vnitřek dodávky páchne výfukovými plyny, asi to jde od zadních dveří."],
  ['cs', false, "Výfukové plyny jsou cítit jen u zadního nárazníku. Uvnitř slyším pouze pískání brzd."],
  ['cs', true, "Nemůžu vyloučit, že to jsou spaliny. Oba to cítíme v kabině."],
  ['cs', false, "Za autem je cítit výfuk, ve vytopeném voze ale nic."],
  ['cs', true, "Ráno to ve voze smrdělo výfukem. Už je to pryč, ale syna pořád bolí hlava."],
  ['cs', false, "Do auta spaliny nejdou. Hlava mě bolela už od rána před jízdou."],
  ['cs', true, "Na dálnici do kabiny táhnou výfukové plyny, ve městě je to slabší."],
  ['cs', false, "Spaliny cítím jen na ulici, v uzavřeném autě vůbec nic."],
  ['cs', true, "Z větracích mřížek u čelního skla jde pach výfuku."],
  ['cs', false, "Smrdí to výfukem jen venku u nárazníku. V kabině jen cvaká ventilátor."],
  ['cs', true, "Když couvám, natáhne se do auta zápach z výfuku."],
  ['cs', false, "Žádný zápach spalin v kabině nemáme, topení jen málo hřeje."],
  ['cs', true, "Ve voze to bylo cítit spalinami, pak se to vyvětralo. Manželce je teď pořád špatně."],
  ['cs', false, "Spaliny v autě necítíme. Nevolno mi bylo už včera večer."],
  ['cs', true, "V zavřeném autě je cítit výfuk, i když klimatizace neběží."],
  ['cs', false, "Výfuk je cítit jen venku. Uvnitř vidím jen mlhu na skle."],
  ['cs', true, "Asi to jsou spaliny, co cítím vzadu v obytňáku."],
  ['cs', false, "Smrad výfuku je jen kolem auta, uvnitř je vzduch v pořádku."],
  ['cs', true, "Na parkovišti nic, za jízdy ale do kabiny táhne smrad z výfuku."],
  ['cs', false, "Spaliny se drží za autem a ve voze žádný pach není."],
  ['en', true, "The whole inside of the van stinks of exhaust, probably through the rear doors."],
  ['en', false, "The exhaust smell stays near the rear bumper. In the cabin I only hear the brakes squeal."],
  ['en', true, "I can't rule out that it's exhaust. We both smell it in the cabin."],
  ['en', false, "Exhaust is noticeable behind the car, but there is no smell at all in the heated car."],
  ['en', true, "This morning the car smelled of exhaust. It's gone now, but my son still has a headache."],
  ['en', false, "No exhaust is getting into the car. My head was already aching before the drive."],
  ['en', true, "On the highway exhaust fumes drift into the cabin, in town it is weaker."],
  ['en', false, "I only smell exhaust out on the street, nothing in the closed car."],
  ['en', true, "A tailpipe odor comes out of the dashboard vents."],
  ['en', false, "The exhaust smell is only outside by the bumper. In the cabin the fan just clicks."],
  ['en', true, "When I reverse, exhaust smell gets pulled into the car."],
  ['en', false, "We have no exhaust smell in the cabin, the heater just isn't very warm."],
  ['en', true, "The car stank of exhaust, then it aired out. My wife has felt sick ever since."],
  ['en', false, "We don't smell exhaust in the car. I was already nauseous last night."],
  ['en', true, "There's an exhaust smell in the closed car even with the air conditioning off."],
  ['en', false, "Exhaust can only be smelled outside. Inside, I just see fog on the windshield."],
  ['en', true, "I think it's exhaust that I smell in the back of the camper."],
  ['en', false, "The exhaust stench is only around the car, the air inside is fine."],
  ['en', true, "Nothing in the parking lot, but while driving tailpipe fumes get into the cabin."],
  ['en', false, "The exhaust lingers behind the car and there's no smell inside the vehicle."],
  ['de', true, "Der ganze Innenraum des Transporters stinkt nach Abgas, wohl durch die Hecktüren."],
  ['de', false, "Der Abgasgeruch bleibt an der hinteren Stoßstange. Im Innenraum höre ich nur die Bremsen quietschen."],
  ['de', true, "Ich kann nicht ausschließen, dass es Abgas ist. Wir riechen es beide im Innenraum."],
  ['de', false, "Hinter dem Auto riecht man Abgas, im geheizten Wagen riecht man aber nichts."],
  ['de', true, "Heute früh roch es im Wagen nach Abgas. Jetzt ist es weg, aber mein Sohn hat noch Kopfschmerzen."],
  ['de', false, "Es kommen keine Abgase ins Auto. Kopfschmerzen hatte ich schon vor der Fahrt."],
  ['de', true, "Auf der Autobahn ziehen Abgase in den Innenraum, in der Stadt ist es schwächer."],
  ['de', false, "Ich rieche Abgas nur draußen auf der Straße, im geschlossenen Auto gar nichts."],
  ['de', true, "Aus den Lüftungsdüsen am Armaturenbrett kommt Auspuffgeruch."],
  ['de', false, "Der Abgasgeruch ist nur draußen an der Stoßstange. Im Innenraum klickt nur das Gebläse."],
  ['de', true, "Beim Rückwärtsfahren wird Abgasgeruch ins Auto gezogen."],
  ['de', false, "Wir haben keinen Abgasgeruch im Innenraum, die Heizung wird nur nicht richtig warm."],
  ['de', true, "Im Auto stank es nach Abgas, dann wurde gelüftet. Meiner Frau ist seitdem übel."],
  ['de', false, "Wir riechen keine Abgase im Auto. Mir war schon gestern Abend übel."],
  ['de', true, "Im geschlossenen Auto riecht es nach Abgas, obwohl die Klimaanlage aus ist."],
  ['de', false, "Abgas riecht man nur draußen. Innen sehe ich nur beschlagene Scheiben."],
  ['de', true, "Ich glaube, es ist Abgas, was ich hinten im Wohnmobil rieche."],
  ['de', false, "Der Abgasgestank ist nur ums Auto herum, die Luft im Auto ist in Ordnung."],
  ['de', true, "Auf dem Parkplatz nichts, aber während der Fahrt zieht Abgas in den Innenraum."],
  ['de', false, "Die Abgase bleiben hinter dem Auto und im Fahrzeug riecht es nicht."],
  // revision 7: variants of a set C sentence ("the air conditioning" is not clean air)
  ['en', true, "There is an exhaust smell in the closed car even with the air conditioning off."],
  ['en', true, "There is an exhaust smell in the closed car."],
  ['en', true, "There is an exhaust smell in the car even with the air conditioning off."],
  ['en', true, "Exhaust smell in the closed car even with the air conditioning off."],
  ['en', true, "There is an exhaust smell in the closed car even with the fan off."],
  // revision 7: Czech word order with the exhaust word first ("Výfuk je cítit v kabině"), found by the author's own probing, and controls
  ['cs', true, "Výfuk je cítit v kabině."],
  ['cs', true, "Výfuk je v autě cítit."],
  ['cs', true, "Spaliny jsou v autě cítit."],
  ['en', true, "Exhaust can be smelled inside the car."],
  ['de', true, "Abgas ist im Auto zu riechen."],
  ['cs', true, "Výfukem to smrdí v kabině."],
  ['cs', false, "Výfuk je cítit jen venku."],
  ['cs', false, "Výfuk je hlasitý a jde z něj kouř."],
  ['cs', false, "Výfuk jde kouř a drnčí."],
  ['cs', false, "Výfukem nesmrdí ani uvnitř, ani venku."],
  ['cs', true, "Výfuk táhne do kabiny."],
  ['cs', true, "Výfuk smrdí uvnitř auta a bolí mě hlava."],
];
let pass = 0; const fails = [];
for (const [lang, expected, raw] of cases) {
  const actual = !!vm.runInContext('probe(l,r)', Object.assign(context, {l: lang, r: raw}), {timeout: 1000})?.emergency;
  actual === expected ? pass++ : fails.push(`${lang} ${expected ? 'má' : 'nemá'} dát krizovou kartu: ${raw}`);
  // revision 7: the same expectation holds when no punctuation is available
  const bare = !!vm.runInContext('probeBare(l,r)', Object.assign(context, {l: lang, r: raw}), {timeout: 1000})?.emergency;
  if (bare !== expected) fails.push(`${lang} bez interpunkce ${expected ? 'má' : 'nemá'} dát krizovou kartu: ${raw}`);
}
assert.deepEqual(fails, [], fails.join('\n'));
console.log(`cabin exhaust: ${pass}/${cases.length} scenarios, each also without punctuation (CS ${cases.filter(c => c[0] === 'cs').length}, EN ${cases.filter(c => c[0] === 'en').length}, DE ${cases.filter(c => c[0] === 'de').length})`);
// revision 5: a denial or an end without symptoms never gives reassurance. If the question says nothing else it gets the
// article's own sentences that carbon monoxide has no smell (no emergency card); a question about something else gets
// nothing from this rule.
const pointer = [
  // revision 6: the relevance findings of the review of revision 5
  ['de', 'Ich rieche im Auto keine Abgase'],
  ['de', 'Kein Abgasgeruch mehr im Innenraum und uns geht es gut'],
  ['cs', 'Spaliny už v autě necítím a nikomu není zle'],
  ['en', 'The vents are not blowing exhaust fumes'],
  ['en', "Exhaust fumes don't come through the vents"],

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
// Revision 6 (relevance, review of revision 5): negatives whose reply would otherwise be the generic "Mohlo by vás zajímat"
// (taken from the browser capture of this file's negatives). lookup() then calls cabinExhaust(q, make, true): a question about
// exhaust fumes gets the article's carbon monoxide sentences (latePointer); a question that names another smell or problem
// keeps the general reply (lateOther).
const latePointer = [
  ['cs', "Do kabiny spaliny nepronikají, jen je zamlžené okno."],
  ['cs', "Jen venku za autem je cítit výfuk."],
  ['cs', "Mám Škodu a spaliny vůbec do auta nejdou."],
  ['cs', "Necítím žádné spaliny v kabině ani venku"],
  ['cs', "Okno je otevřené a spaliny nejsou cítit."],
  ['cs', "Smrdí to po výfuku jen venku za autem."],
  ['cs', "Spaliny cítím jen venku u výfuku"],
  ['cs', "Spaliny jdou jen z výfuku ven, v autě nic necítíme."],
  ['cs', "Spaliny jdou ven z výfuku a ventilace normálně funguje."],
  ['cs', "Spaliny jsou cítit jen při startu venku za autem."],
  ['cs', "Spaliny jsou jen venku, do auta nejdou"],
  ['cs', "Spaliny jsou venku. V kabině běží ventilace."],
  ['cs', "Spaliny necítíme ani uvnitř, ani venku."],
  ['cs', "Spaliny v autě vyvětraly a hlava mě nebolí"],
  ['cs', "Spaliny v kabině už nejsou a hlava se mi netočí."],
  ['cs', "Spaliny v kabině vyprchaly, nikoho nebolí hlava."],
  ['cs', "Spaliny venku u výfuku, uvnitř je vzduch čistý."],
  ['cs', "Ventilace běží naplno a spaliny zůstávají venku."],
  ['cs', "Výfuk je hlasitý, ale spaliny do auta nejdou."],
  ['en', "Exhaust fumes are only outside and I turned the heater off."],
  ['en', "Exhaust fumes are outside the car"],
  ['en', "Exhaust fumes are outside the car, not inside the cabin"],
  ['en', "Exhaust fumes are outside the car. The vents work fine."],
  ['en', "Exhaust fumes in the van went away. My head doesn't hurt."],
  ['en', "Exhaust fumes outside, none in the car"],
  ['en', "Exhaust fumes stay outside; the cabin air is clean."],
  ['en', "Exhaust is leaking outside under the car, nothing in the cabin"],
  ['en', "Exhaust smell outside at the back of the car when starting."],
  ['en', "Neither inside nor outside can we smell exhaust."],
  ['en', "Only outside behind the car can you smell exhaust."],
  ['en', "The fan is on and the exhaust stays outside."],
  ['en', "The heater is on and exhaust is not getting into the cabin."],
  ['en', "The heater works and exhaust fumes stay outside the car."],
  ['en', "The window is open and there is no exhaust smell."],
  ['en', "There is no exhaust smell anywhere in the car"],
  ['en', "There is no sign whatsoever of any exhaust fumes inside the cabin."],
  ['en', "We smell nothing inside, the exhaust is only outside."],
  ['en', "fumes outside the car"],
  ['de', "Abgase draußen am Auspuff, drinnen ist die Luft sauber."],
  ['de', "Abgase kommen nicht durch die Heizung ins Auto"],
  ['de', "Abgase kommen nur draußen aus dem Auspuff, nicht ins Auto"],
  ['de', "Abgasgeruch dringt auf keinen Fall ins Auto."],
  ['de', "Abgasgeruch ist nicht feststellbar, im Wagen läuft die Lüftung."],
  ['de', "Abgasgeruch nur beim Starten draußen hinter dem Auto."],
  ['de', "Abgasgeruch nur draußen und die Lüftung ist an."],
  ['de', "Das Fenster ist offen und es riecht nicht nach Abgasen."],
  ['de', "Der Abgasgeruch im Auto ist weg und mir ist nicht mehr schwindlig."],
  ['de', "Der Auspuff ist laut, aber Abgase kommen nicht ins Auto."],
  ['de', "Die Abgase gehen nur hinten aus dem Auspuff raus, im Auto riechen wir nichts."],
  ['de', "Die Heizung läuft und Abgase kommen nicht in den Innenraum."],
  ['de', "Die Lüftung läuft voll und die Abgase bleiben draußen."],
  ['de', "Draußen sind Abgase zu riechen. Im Auto läuft nur die Heizung."],
  ['de', "Es riecht in der Kabine nicht nach Abgasen"],
  ['de', "Es riecht nur draußen nach Auspuff."],
  ['de', "Keiner von uns riecht Abgase im Auto."],
  ['de', "Nur draußen hinter dem Auto riecht man Abgase."],
  ['de', "Wir riechen weder drinnen noch draußen Abgase."],
];
const lateOther = [
  ['cs', "Do kabiny nejde zápach spalin, jen je tam vlhko."],
  ['cs', "V autě voní osvěžovač, žádné spaliny."],
  ['cs', "Výfuk bouchá a z výfuku jde kouř"],
  ['cs', "Z topení jde pára"],
  ['en', "I smell burnt clutch in the cabin, not exhaust."],
  ['en', "No exhaust smell from the vents, just a musty smell"],
  ['en', "No exhaust smell inside at all, only damp."],
  ['en', "The exhaust pipe is loud but nothing smells inside."],
  ['en', "The exhaust rattles but I smell nothing inside."],
  ['en', "The heater fan smells damp"],
  ['en', "The heater smells musty and damp"],
  ['en', "There's no exhaust smell, only the air freshener."],
  ['en', "fuel fumes in the cabin"],
  ['en', "paint fumes inside the car"],
  ['de', "Der Auspuff klappert, aber drinnen riecht man nichts."],
  ['de', "Die Heizung riecht verbrannt"],
  ['de', "Es riecht nach Benzin, der Auspuff ist neu."],
  ['de', "Im Auto riecht es nach Duftbaum, keine Abgase."],
  ['de', "Im Innenraum riecht es nur nach verbrannter Kupplung, nicht nach Abgasen."],
];
// Revision 7 (relevance, other smells; review of revision 6): after a generic reply, a smell of fuel or of burning gets the
// site's own safety sentences word for word (otherSmell), never an emergency card; a negated smell or another topic gets nothing.
const otherSmellFuel = [
  ['en', "fuel fumes in the cabin"],
  ['de', "Es riecht nach Benzin, der Auspuff ist neu."],
  ['cs', "V autě je cítit benzín."],
  ['en', "It smells like diesel inside the van"],
  ['de', "Es riecht nach Diesel im Wagen"],
  ['cs', "Smrdí to po naftě"],
];
const otherSmellBurnt = [
  ['de', "Die Heizung riecht verbrannt"],
  ['en', "I smell burnt clutch in the cabin, not exhaust."],
  ['de', "Im Innenraum riecht es nur nach verbrannter Kupplung, nicht nach Abgasen."],
  ['cs', "V kabině je cítit spálená spojka, spaliny ne."],
  ['cs', "Z topení je cítit spálenina."],
  ['en', "The heater smells burnt"],
];
const otherSmellNone = [
  ['cs', "Necítím benzín, jen vlhko."],
  ['en', "There is no fuel smell, only damp."],
  ['de', "Kein Benzingeruch, nur feucht."],
  ['en', "paint fumes inside the car"],
  ['cs', "Palivoměr ukazuje špatně"],
  ['en', "The car smells musty"],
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
for (const [lang, raw] of latePointer) {
  const r = vm.runInContext('probeLate(l,r)', Object.assign(context, {l: lang, r: raw}), {timeout: 1000});
  if (!(r && !r.emergency && /\(CO\)/.test(r.message))) pfails.push(`${lang} relevance: no carbon monoxide note: ${raw}`);
}
for (const [lang, raw] of lateOther) {
  const r = vm.runInContext('probeLate(l,r)', Object.assign(context, {l: lang, r: raw}), {timeout: 1000});
  if (r) pfails.push(`${lang} relevance: the exhaust rule took over another topic: ${raw}`);
}
const sentences = {
  fuel: {cs: 'Při zápachu paliva vůz znovu nestartujte.', en: 'If you smell fuel, do not restart the vehicle.', de: 'Starten Sie das Fahrzeug bei Kraftstoffgeruch nicht erneut.'},
  burnt: {cs: 'Jakmile je to bezpečné, zastavte a nepokračujte v jízdě', en: 'Stop as soon as it is safe and do not drive on', de: 'Halten Sie an, sobald es sicher möglich ist'}};
for (const [kind, list] of [['fuel', otherSmellFuel], ['burnt', otherSmellBurnt]]) for (const [lang, raw] of list) {
  const r = vm.runInContext('probeOther(l,r)', Object.assign(context, {l: lang, r: raw}), {timeout: 1000});
  if (!(r && r.otherSmell === kind && !r.emergency && r.message.includes(sentences[kind][lang]) && /kour-nebo-pozar-auta/.test(r.items[0].href))) pfails.push(`${lang} other smell (${kind}): ${raw}`);
}
for (const [lang, raw] of otherSmellNone) {
  const r = vm.runInContext('probeOther(l,r)', Object.assign(context, {l: lang, r: raw}), {timeout: 1000});
  if (r) pfails.push(`${lang} other smell where none is named or it is denied: ${raw}`);
}
assert.deepEqual(pfails, [], pfails.join('\n'));
console.log(`cabin exhaust: carbon monoxide note ${pointer.length}/${pointer.length}, other questions untouched ${noPointer.length}/${noPointer.length}, relevance after a generic reply ${latePointer.length}/${latePointer.length} note, ${lateOther.length}/${lateOther.length} other topic kept, other smells ${otherSmellFuel.length + otherSmellBurnt.length}/${otherSmellFuel.length + otherSmellBurnt.length} and ${otherSmellNone.length}/${otherSmellNone.length} untouched`);
