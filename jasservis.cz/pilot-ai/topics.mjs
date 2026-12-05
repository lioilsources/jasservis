export const host = 'ai-pilot.jasservis-vibe.pages.dev';
export const api = '/api/asistent-tema';
export const topics = Object.freeze({
  cooling:['rady-pro-ridice/klimatizace-prestava-chladit','Klimatizace přestává chladit','Air conditioning stops cooling','Klimaanlage kühlt nicht mehr'],
  tracking:['rady-pro-ridice/geometrie-vozidla-tahnuti-ke-strane','Vůz táhne ke straně','The car pulls to one side','Fahrzeug zieht zur Seite'],
  tread:['rady-pro-ridice/nerovnomerne-opotrebeni-pneumatik','Nerovnoměrné opotřebení pneumatik','Uneven tyre wear','Ungleichmäßiger Reifenverschleiß'],
  lights:['serizeni-svetlometu','Seřízení světlometů','Headlight adjustment','Scheinwerfer einstellen'],
  tyres:['prezuti-a-prodej-pneumatik-pro-vas-vuz','Pneuservis','Tyre service','Reifenservice'],
  inspection:['priprava-a-realizace-stk','Příprava a realizace STK','Vehicle inspection','Hauptuntersuchung']
});
export const languageIndex = {cs:1,en:2,de:3};
// Deliberately narrow private pilot: only whole sentences composed of approved
// non-identifying words. Never strip unknown words: doing so can reverse meaning.
const words = new Set(`
a ale auto automobil autem autem mi muj me mne mam mame jde jen jsou kde jak co kdy kdyz za ze se si ke od na v ve pred pri po pod z do u o s bez po nebo
uz porad trochu moc uplne vzdy presto kazde lete v lete zime rano po chvili prvnich kilometrech jizdy jedu jedem rovne rovneho rovny silnici
volant musim drzet nakrivo strany strane prava prave pravy leva leve levou pravou doleva doprava ujizdi utika tahne staci pustit zataci rovince samo
pneu guma gumy gumach gum pneumatiky pneumatik pneumatikach kolech kola disky rafky zimaky letnaky zimni letni prehodit obout prezout nasadit uskladnit sjety sjete sjizdi sjizdej sjizdi se ojety
vnitrek vnitrni vnitrnim vnejsi okraj kraji kraje kraj okraje hrane hranach hrane prostredek vzorek zboku mizí mizi rychleji nez stred bocich uprostred hladke
z vydechu fouka fuci vane tahne vzduch teply teple teplej vlazny horky studeny chladny nic nechladi chlazeni kabine kabiny kabina ventilace vetraku klimy vitr jako fén fen sauna
potkavacky sviti svitej svetla svetlo nizko vysoko kratce daleko oslnuji protijedouci blikaji vecer noci oslnuju pred sebe jen par metru seridit
potrebuji potrebuju chtel bych chtela bych prosim muzete lze by to vas udelate podivat vymenit prehled poradite s cim pomoci kdy mate
propada konci koncit platnost nalepka technicka technickou technicke prohlidky kontrola stk emise pripravit prohlidku pecivo rohliky prodavate obloha modra caj varit
my other i the a an car it when after on at air is still comes coming through out of vents blowing blows hot warm instead cold only cabin gets like even with full up all way
left right side road straight wheel steering keep holding crooked tilted drifts pulls wanders driving let go if both wheels tyres tires edges inside outside wearing wear bald faster than centre center tread
swap summer winter rims set fit rubber change seasonal already mounted headlights point too high low beam too short see far drivers flash me dark night vehicle inspection due soon test roadworthiness annual expire
do you sell bread bake please can where get help to for does has no not and or in again goes just keeps little very how much have spare tyre five price
mein meine ich der die das den dem ein eine einer meinem beim am auf aus nach vor zur zu im in es ist nur wird werden mit trotz immer noch schon sehr als von und oder wie
wagen auto lenkrad muss schief halten geradeaus gerade gerader strecke zieht rollt wandert rechts links seite wenn loslasse reifen reifenprofil innen aussen schneller abgefahren abgenutzt kante kanten mitte glatze profil
luft luftung luftungsschlitzen dusen kommt blast pustet lauwarme warme warme heisse heiss warm kalt kuhle kalte kuhlung innenraum klima hochsommer sommer winter felgen wechseln winterrader sommerreifen
licht abblendlicht leuchtet strasse viel kurz weit hoch tief andere blenden blinken entgegenkommende nachts scheinwerfer plakette lauft bald ab tuv hauptuntersuchung ansteht brot backen sie verkaufen
`.normalize('NFD').replace(/\p{M}/gu,'').trim().split(/\s+/));
export function safeQuestion(value) {
  if(typeof value !== 'string' || value.length<6 || value.length>220 ||
    !/^[\p{L}\p{M}\s,?!.'’\-]+$/u.test(value) || /[\r\n]/.test(value)) return '';
  const terms=value.normalize('NFD').toLowerCase().replace(/\p{M}/gu,'').replace(/ß/g,'ss').match(/[a-z]+/g)||[];
  if(!/^[a-z\s,?!.'’\-]+$/.test(value.normalize('NFD').toLowerCase().replace(/\p{M}/gu,'').replace(/ß/g,'ss')))return '';
  return terms.length>=3 && terms.length<=36 && terms.every(t=>words.has(t)) ? terms.join(' ') : '';
}
