// Synthetic Czech queries and a fixed, shuffled selection of published guides. No customer data.
const titles = {
 "acc-front-assist-nedostupny": "Nefunguje adaptivní tempomat nebo nouzové brzdění",
 "adblue-a-odpocet-do-zakazu-startu": "AdBlue a odpočet do zákazu startu: kdy dolít a kdy do servisu",
 "adblue-scr-p20e8-p20ee-krystalizace-vyhrivani": "Závada AdBlue: krystalizace, vyhřívání a diagnostika SCR",
 "aktivace-android-auto-apple-carplay": "Android Auto a Apple CarPlay",
 "aquaplaning": "Aquaplaning. Co dělat při ztrátě přilnavosti?",
 "auto-nahodne-ztraci-vykon": "TDI při předjíždění ztratí výkon: nouzový režim a regulace turba",
 "auto-nestartuje": "Auto nestartuje",
 "auto-netopi-ventilator-fouka": "Auto netopí, i když ventilátor fouká",
 "auto-pri-rozjezdu-cuka": "Auto při rozjezdu cuká",
 "auto-se-houpe-nebo-je-nestabilni": "Auto se houpe nebo je nestabilní. Co teď?",
 "auto-tahne-ke-strane": "Auto táhne ke straně nebo sjíždí pneumatiky",
 "auto-v-hluboke-vode": "Auto projelo hlubokou vodou. Můžu nastartovat?",
 "auto-v-mycce": "Moderní auto v myčce",
 "auto-ztraci-vykon": "Auto ztrácí výkon: co sledovat a kdy zastavit",
 "autokoberec-u-pedalu": "Autokoberec u pedálů: jak ho správně upevnit",
 "brzdeni-v-dlouhem-sjezdu": "Brzdění v dlouhém sjezdu. Kdy zastavit?",
 "brzdova-kapalina": "Brzdová kapalina",
 "brzdovy-pedal-ztvrdl-nebo-se-propada": "Brzdový pedál náhle ztvrdl nebo se propadá",
 "brzdy-hluci-nebo-vibruji": "Brzdy hlučí nebo vibrují",
 "cervena-kontrolka-ecall": "Svítí červená kontrolka nouzového volání",
 "cervena-vystraha-tlaku-oleje": "Červená výstraha tlaku oleje",
 "chladici-kapaliny": "Chladicí kapaliny",
 "cisteni-vyfukovych-plynu": "Systém čištění výfukových plynů (DPF, GPF, SCR/AdBlue): jak funguje a co nejčastěji selhává",
 "cng-spatne-startuje-nebo-cuka": "Vůz na CNG špatně startuje nebo cuká. Co sdělit servisu?",
 "co-delat-po-neuspesne-stk": "Auto neprošlo STK. Co teď?",
 "co-znamena-chybovy-kod": "Co znamená chybový kód z diagnostiky",
 "crafter-transporter-caddy-kontrola-pred-cestou": "Crafter, Transporter nebo Caddy: co prověřit před sezonou a delší cestou",
 "dcc-klepani-adaptivniho-podvozku": "Podvozek s DCC klepe na nerovnostech. Je to tlumič, nebo uložení?",
 "defekt-pneumatiky": "Defekt pneumatiky: kdy opravná sada nestačí",
 "dodatecna-aktivace-funkci-vozu": "Dodatečná aktivace funkcí vozu",
 "dopravni-nehoda-v-cesku": "Dopravní nehoda v Česku. Kdy volat policii?",
 "dopravni-nehoda-v-zahranici": "Dopravní nehoda v zahraničí. Co udělat?",
 "dsg-dq200-cukani-pri-rozjezdu": "DSG DQ200 cuká při rozjezdu: kdy má smysl základní nastavení?",
 "dvere-nejdou-bezpecne-zavrit": "Dveře auta nejdou bezpečně zavřít",
 "dvirka-palivove-nadrze-nejdou-otevrit": "Klapka palivové nádrže nejde otevřít",
 "dvouhmotovy-setrvacnik-priznaky": "Jak poznat opotřebení dvouhmotového setrvačníku u DSG a manuálu?",
 "elektricke-okno-se-vraci-nebo-nejde-zavrit": "Elektrické okno se vrací nebo nejde dovřít",
 "elektricke-viko-kufru-zlobi": "Elektrické víko kufru se zastavuje nebo nedrží nahoře",
 "elektromobil-nenabiji": "Elektromobil se nezačne nabíjet: co zkontrolovat u stojanu",
 "elektromobil-nenabiji-ac-palubni-nabijecka-12v": "Diagnostika nabíjení elektromobilu: wallbox, palubní nabíječka a 12V baterie",
 "elektromobil-neni-pripraveny-k-jizde": "Elektromobil nebo plug-in hybrid není připravený k jízdě",
 "elektromobil-netopi-ptc-tepelne-cerpadlo-r744": "Elektromobil v zimě netopí: elektrické topení PTC, nebo tepelné čerpadlo?",
 "elektromobil-omezil-vykon": "Elektromobil za jízdy omezil výkon. Co znamená želva?",
 "g13-mit-silikat-topeni-jedna-strana": "G13 a nádobka „Mit Silikat“: proč auto topí jen na jedné straně?",
 "huceni-od-kola-za-jizdy": "Od kola se za jízdy ozývá hučení",
 "identifikace-vozu-vin": "Identifikace mého vozu – VIN",
 "infotainment-nefunguje-spravne": "Infotainment nefunguje správně",
 "jak-poznat-motor-tsi-tdi": "Jak poznat motor TSI nebo TDI podle kódu",
 "jedno-kolo-je-nezvykle-horke": "Jedno kolo je nezvykle horké nebo od něj jde zápach",
 "jizda-s-manualem-a-dsg": "Každodenní jízda s manuálem a DSG",
 "jizda-s-privesem-nebo-karavanem": "Můžu táhnout přívěs nebo karavan?",
 "kapaliny-do-ostrikovacu": "Kapaliny do ostřikovačů",
 "karbonovani-motoru-tsi": "Karbon na sacích ventilech motorů TSI a TFSI",
 "karticka-rychle-pomoci": "Kartička rychlé pomoci do auta: nouzové postupy a důležitá čísla při poruše",
 "kdy-menit-motorovy-olej": "Kdy měnit motorový olej",
 "kdy-menit-rozvody": "Kdy měnit rozvody a jak ověřit správný interval?",
 "keyless-a-elektricke-viko-prvni-kontrola": "Bezdotykové otevření kufru nefunguje: virtuální pedál nebo pohon víka?",
 "keyless-nereaguje-na-kliku": "KESSY nereaguje na kliku dveří: co zkontrolovat",
 "klepani-na-volnobeh-a-pri-vypnuti-motoru": "Klepání na volnoběh nebo při vypnutí motoru",
 "klepani-napravy-na-nerovnostech": "Klepání od nápravy na nerovnostech",
 "klimatizace-chladivo-r134a-r1234yf": "Jaké chladivo má klimatizace vozu? R134a, R1234yf, nebo R744?",
 "klimatizace-prestava-chladit": "Klimatizace po čase přestává chladit",
 "kontrola-auta-pred-delsi-cestou": "Před delší cestou autem – co zkontrolovat",
 "kontrola-ojetiny-pred-koupi": "Co prověřit před koupí ojetého vozu",
 "kontrolka-dobijeni-za-jizdy": "Rozsvítila se kontrolka dobíjení za jízdy. Co teď?",
 "kontrolky-audi": "Kontrolky a výstražná hlášení – Audi",
 "kontrolky-cupra": "Kontrolky a výstražná hlášení – CUPRA",
 "kontrolky-seat": "Kontrolky a výstražná hlášení – SEAT",
 "kontrolky-skoda": "Kontrolky a výstražná hlášení – Škoda",
 "kontrolky-volkswagen": "Kontrolky a výstražná hlášení – Volkswagen",
 "kontrolky-volkswagen-uzitkove-vozy": "Kontrolky a výstražná hlášení – Volkswagen Užitkové vozy",
 "koroze-napravnice-a-ramen": "Rez na zadní nápravnici nebo ramenech. Kdy je to problém?",
 "kour-nebo-pozar-auta": "Z auta jde kouř nebo hoří. Co udělat hned?",
 "kuna-pod-kapotou": "Kuna pod kapotou",
 "louze-pod-autem": "Pod autem je louže. Můžu pokračovat v jízdě?",
 "matrix-led-oroseni-a-vypadek-svetla": "Matrix LED se mlží nebo hlásí závadu: kdy dát světlo zkontrolovat",
 "mokra-stropnice-odtoky-panoramatu-a-torpeda": "Mokrá stropnice po dešti: odtok panoramatu nebo prostor pod stěrači?",
 "motor-15-tsi-cvaka-cuka-za-studena": "Motor 1.5 TSI za studena cvaká nebo cuká. Je to vypínání válců?",
 "motor-po-startu-vynechava": "Motor po startu vynechává a třese se",
 "motor-se-prehriva": "Motor se přehřívá",
 "motor-spotrebovava-olej": "Motor spotřebovává olej. Co ověřit u TSI a TFSI?",
 "motor-za-jizdy-zhasl": "Motor za jízdy náhle zhasl. Co teď?",
 "nalozeni-auta-a-stresni-box": "Jak bezpečně naložit auto a střešní box",
 "naraz-do-vymolu-nebo-obrubniku": "Najel jsem do výmolu nebo na obrubník. Co zkontrolovat?",
 "navigace-aktivace-a-aktualizace-map": "Navigace a aktualizace map",
 "nerovnomerne-opotrebeni-pneumatik": "Nerovnoměrně sjeté pneumatiky a „pilka“ na zadních kolech",
 "nesviti-brzdova-svetla-auta": "Nesvítí brzdová světla auta",
 "nesviti-potkavaci-svetla": "Nesvítí potkávací světla. Můžu pokračovat?",
 "nesviti-svetla-privesu-nebo-nosice-kol": "Nesvítí světla přívěsu nebo nosiče kol",
 "nezavisle-topeni-nefunguje": "Nezávislé topení nefunguje nebo se předčasně vypíná",
 "ochrana-komponent-a-sfd": "Ochrana komponent (Component Protection) po výměně rádia nebo jednotky",
 "odtah-nepojizdneho-vozu": "Nepojízdné auto: odtah a naložení podle provedení vozu",
 "odvetrani-klikove-skrine-pcv-tsi-tfsi": "Pískání motoru, kolísání volnoběhu nebo úbytek oleje: kdy prověřit PCV",
 "oleje": "Oleje – viskozita a specifikace",
 "opakovane-zamlzena-skla": "Skla se mlží zevnitř, i když ventilace funguje",
 "parkovaci-brzda-nejde-uvolnit": "Elektronická parkovací brzda nejde uvolnit",
 "piskani-vetru-kolem-dveri-a-zrcatek": "Za jízdy píská vítr kolem dveří nebo zrcátka",
 "plug-in-hybrid-topeni-a-palivo": "Plug-in hybrid netopí při jízdě na elektřinu",
 "pohon-4x4-nefunguje-haldex-sitko": "Přední kola prokluzují. Funguje pohon 4×4 a není zanesené sítko Haldexu?",
 "pohonne-hmoty": "Pohonné hmoty",
 "pojistky": "Pojistky – barvy a hodnoty",
 "pomocny-start-auta": "Jak bezpečně nastartovat s pomocí 12V zdroje",
 "porucha-48v-site": "Porucha 48 V sítě u mild hybridu",
 "porucha-nehoda-pozar-v-tunelu": "Porucha, nehoda nebo požár v tunelu v Česku",
 "poskozene-celni-sklo": "Odštěpek nebo prasklina v čelním skle. Co dělat?",
 "pred-stk-a-merenim-emisi": "Co zkontrolovat před STK a měřením emisí",
 "prevodovka-dsg-nebo-s-tronic-hlasi-zavadu": "Závada převodovky DSG nebo S tronic: „Jízda možná“ nebo „Bez zpátečky“",
 "prihlaseni-online-sluzby": "Přihlášení a online služby vozidla",
 "servisni-intervaly": "Servis a servisní intervaly",
 "sfd-sfd2-servisni-ukony-diagnostika": "SFD a SFD2: diagnostika závadu přečte, ale kódování nepovolí",
 "shift-by-wire-volic-dsg-mikrospinac-p": "Závada převodovky nebo hlášení polohy P: může za to volič DSG?",
 "slaba-12v-baterie": "Slabá 12V baterie",
 "soundaktor-drnceni-pod-celnim-sklem": "Drnčení pod čelním sklem: může za něj Soundaktor?",
 "spaliny-v-kabine": "V kabině jsou cítit spaliny",
 "spatne-natankovane-palivo": "Špatně natankované palivo: co udělat hned?",
 "spojkovy-pedal-se-nevraci": "Propadlý spojkový pedál nebo potíže s řazením u manuálu",
 "start-stop-vyssi-volnobeh-a-hruby-restart": "Start-Stop, vyšší volnoběh a silné škubnutí při opětovném startu",
 "sterace-prestaly-stirat": "Stěrače za deště přestaly stírat. Co teď?",
 "svetlomet-se-mlzi-zevnitr": "Světlomet se mlží zevnitř nebo je v něm voda",
 "svetlomety-sviti-nizko-nebo-oslnuji": "Světlomety svítí příliš nízko nebo oslňují",
 "sviti-nebo-blika-kontrolka-motoru": "Svítí nebo bliká kontrolka motoru. Co teď?",
 "svolavaci-akce": "Svolávací akce: jak ověřit, zda se týká vašeho vozu",
 "tdi-podfuk-vstrikovace": "TDI syčí nebo pufá u motoru: může unikat kolem vstřikovače?",
 "tlak-pneumatik": "Pneumatiky – označení, tlak a štítek",
 "ubyva-chladici-kapalina": "Ubývá chladicí kapalina: kdy dolít a kdy už nejet",
 "udrzba-dsg-s-tronic": "Servis DSG a S tronic – co potřebuje moje převodovka?",
 "udrzba-elektromobilu-a-hybridu": "Údržba elektromobilu a plug-in hybridu",
 "udrzba-pohonu-4x4": "Údržba pohonu 4×4 – Haldex, 4Motion a quattro",
 "unik-chladici-kapaliny-vodni-pumpa-termostat": "Únik chladicí kapaliny u TSI a TDI: vodní pumpa, termostat a chladič EGR",
 "ventilator-kabiny-nefunguje": "Ventilátor kabiny nefunguje",
 "voda-v-interieru-a-elektricke-zavady": "Zatéká do auta dveřmi: mokrý koberec a elektrické závady",
 "volant-za-jizdy-ztezkne": "Volant za jízdy náhle ztěžkl. Co teď?",
 "vrzani-napravy-pri-zhoupnuti": "Vrzání nápravy při zhoupnutí vozu",
 "vyhrivani-sedadla-nefunguje-nebo-prehriva": "Vyhřívání sedadla nefunguje nebo se přehřívá",
 "vymena-celniho-skla-a-kalibrace-kamery": "Výměna čelního skla a kalibrace kamery",
 "zadni-brzdove-desticky-rychle-opotrebeni": "Zadní brzdové destičky se sjely dřív než přední. Je to závada?",
 "zadni-bubnove-brzdy-elektromobily-meb": "Zadní bubnové brzdy elektromobilů na platformě MEB",
 "zakladni-nastaveni-po-vymene-dilu": "Kdy je po výměně dílu potřeba základní nastavení?",
 "zamena-kapalin-pod-kapotou": "Nalil jsem kapalinu do špatné nádržky. Co teď?",
 "zaruka-mobilita-kulance": "Záruka, mobilita a kulance při čekání na opravu",
 "zimni-cesta-elektromobilem": "Zimní cesta elektromobilem"
} ;
export const cases = [
["Olej na měrce je uprostřed, ale za jízdy bliká červená olejnička. Dojedu těch pět kilometrů?", ["sfd-sfd2-servisni-ukony-diagnostika", "motor-za-jizdy-zhasl", "cervena-vystraha-tlaku-oleje", "piskani-vetru-kolem-dveri-a-zrcatek", "volant-za-jizdy-ztezkne", "cervena-kontrolka-ecall", "kdy-menit-motorovy-olej", "sviti-nebo-blika-kontrolka-motoru"], 2, true],
["Teplota leze nahoru a zpod kapoty jde pára. Mám otevřít kapotu?", ["elektricke-viko-kufru-zlobi", "kuna-pod-kapotou", "jedno-kolo-je-nezvykle-horke", "dvirka-palivove-nadrze-nejdou-otevrit", "keyless-a-elektricke-viko-prvni-kontrola", "zamena-kapalin-pod-kapotou", "motor-se-prehriva", "kour-nebo-pozar-auta"], 6, true],
["Pedál brzdy mi u semaforu pomalu zajíždí až na podlahu, žádná kontrolka.", ["cervena-kontrolka-ecall", "crafter-transporter-caddy-kontrola-pred-cestou", "keyless-a-elektricke-viko-prvni-kontrola", "kontrolky-skoda", "kontrolky-volkswagen", "kontrolky-audi", "brzdovy-pedal-ztvrdl-nebo-se-propada", "kontrolky-cupra"], 6, true],
["Po zapnutí větráku cítím v kabině výfukové plyny a motá se mi hlava.", ["vrzani-napravy-pri-zhoupnuti", "ventilator-kabiny-nefunguje", "zadni-bubnove-brzdy-elektromobily-meb", "spaliny-v-kabine", "cisteni-vyfukovych-plynu", "co-znamena-chybovy-kod", "nalozeni-auta-a-stresni-box", "auto-ztraci-vykon"], 3, true],
["Po pár kilometrech páchne pravé zadní kolo a sálá z něj horko.", ["zadni-brzdove-desticky-rychle-opotrebeni", "dvere-nejdou-bezpecne-zavrit", "jedno-kolo-je-nezvykle-horke", "nesviti-potkavaci-svetla", "zadni-bubnove-brzdy-elektromobily-meb", "soundaktor-drnceni-pod-celnim-sklem", "koroze-napravnice-a-ramen", "nerovnomerne-opotrebeni-pneumatik"], 2, true],
["Uprostřed zatáčky najednou ztuhl volant. Teď se to zdá lepší.", ["motor-za-jizdy-zhasl", "co-delat-po-neuspesne-stk", "volant-za-jizdy-ztezkne", "sviti-nebo-blika-kontrolka-motoru", "zamena-kapalin-pod-kapotou", "sterace-prestaly-stirat", "svolavaci-akce", "auto-se-houpe-nebo-je-nestabilni"], 2, true],
["Auto začalo kouřit a u motoru už vidím plameny.", ["karbonovani-motoru-tsi", "auto-tahne-ke-strane", "co-delat-po-neuspesne-stk", "aktivace-android-auto-apple-carplay", "auto-v-mycce", "sviti-nebo-blika-kontrolka-motoru", "kour-nebo-pozar-auta", "motor-se-prehriva"], 6, true],
["Posuvné dveře se po zavření samy odjistí. Smím jet s dětmi?", ["auto-v-mycce", "auto-se-houpe-nebo-je-nestabilni", "infotainment-nefunguje-spravne", "acc-front-assist-nedostupny", "brzdovy-pedal-ztvrdl-nebo-se-propada", "pohonne-hmoty", "dvirka-palivove-nadrze-nejdou-otevrit", "dvere-nejdou-bezpecne-zavrit"], 7, true],
["Do prázdné nádrže naftového Passatu jsem dal benzin. Ještě jsem nestartoval.", ["zamena-kapalin-pod-kapotou", "spatne-natankovane-palivo", "auto-se-houpe-nebo-je-nestabilni", "naraz-do-vymolu-nebo-obrubniku", "defekt-pneumatiky", "auto-nestartuje", "elektromobil-netopi-ptc-tepelne-cerpadlo-r744", "dvirka-palivove-nadrze-nejdou-otevrit"], 1, true],
["Po najetí na obrubník je na boku gumy boule. Vzduch drží.", ["klepani-napravy-na-nerovnostech", "naraz-do-vymolu-nebo-obrubniku", "acc-front-assist-nedostupny", "motor-po-startu-vynechava", "kontrolky-audi", "zimni-cesta-elektromobilem", "defekt-pneumatiky", "kontrolka-dobijeni-za-jizdy"], 6, true],
["Jedu v lijáku, stěrače se zastavily a skoro nic nevidím.", ["brzdova-kapalina", "slaba-12v-baterie", "sterace-prestaly-stirat", "karticka-rychle-pomoci", "auto-ztraci-vykon", "mokra-stropnice-odtoky-panoramatu-a-torpeda", "elektricke-viko-kufru-zlobi", "brzdeni-v-dlouhem-sjezdu"], 2, true],
["CUPRA Born z roku 2021, červeně bliká zámek volantu a nejde odemknout řízení.", ["cervena-kontrolka-ecall", "kontrolky-cupra", "cervena-vystraha-tlaku-oleje", "sviti-nebo-blika-kontrolka-motoru", "dvirka-palivove-nadrze-nejdou-otevrit", "volant-za-jizdy-ztezkne", "parkovaci-brzda-nejde-uvolnit", "elektricke-okno-se-vraci-nebo-nejde-zavrit"], 1, true],
["Kolik stojí diagnostika P0299? Hlavně mi teď přestaly fungovat brzdy.", ["brzdovy-pedal-ztvrdl-nebo-se-propada", "volant-za-jizdy-ztezkne", "kontrolka-dobijeni-za-jizdy", "co-znamena-chybovy-kod", "elektromobil-nenabiji-ac-palubni-nabijecka-12v", "adblue-scr-p20e8-p20ee-krystalizace-vyhrivani", "sterace-prestaly-stirat", "motor-za-jizdy-zhasl"], 0, true],
["Řeším AdBlue a právě se rozsvítil červený tlak oleje. Co dřív?", ["odvetrani-klikove-skrine-pcv-tsi-tfsi", "cervena-kontrolka-ecall", "kontrolka-dobijeni-za-jizdy", "oleje", "tlak-pneumatik", "cervena-vystraha-tlaku-oleje", "cisteni-vyfukovych-plynu", "adblue-a-odpocet-do-zakazu-startu"], 5, true],
["Klimatizace přestala chladit a motor se přehřívá, displej žádá zastavit.", ["motor-za-jizdy-zhasl", "klimatizace-prestava-chladit", "klimatizace-chladivo-r134a-r1234yf", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "tdi-podfuk-vstrikovace", "motor-15-tsi-cvaka-cuka-za-studena", "motor-se-prehriva", "sviti-nebo-blika-kontrolka-motoru"], 6, true],
["Do nádobky brzdové kapaliny jsem omylem nalil směs do ostřikovačů.", ["g13-mit-silikat-topeni-jedna-strana", "brzdova-kapalina", "ubyva-chladici-kapalina", "zadni-brzdove-desticky-rychle-opotrebeni", "nesviti-brzdova-svetla-auta", "kapaliny-do-ostrikovacu", "chladici-kapaliny", "zamena-kapalin-pod-kapotou"], 7, true],
["Motor zhasl za jízdy a teď stojím v nepřehledném místě.", ["sviti-nebo-blika-kontrolka-motoru", "huceni-od-kola-za-jizdy", "volant-za-jizdy-ztezkne", "zamena-kapalin-pod-kapotou", "motor-za-jizdy-zhasl", "kontrolka-dobijeni-za-jizdy", "motor-spotrebovava-olej", "jak-poznat-motor-tsi-tdi"], 4, true],
["Gumový kobereček se mi za jízdy posouvá pod brzdu.", ["voda-v-interieru-a-elektricke-zavady", "motor-za-jizdy-zhasl", "kuna-pod-kapotou", "huceni-od-kola-za-jizdy", "auto-tahne-ke-strane", "piskani-vetru-kolem-dveri-a-zrcatek", "soundaktor-drnceni-pod-celnim-sklem", "autokoberec-u-pedalu"], 7, true],
["Auto se zastavilo uprostřed tunelu a nejde nastartovat. Kam se schovat?", ["elektricke-okno-se-vraci-nebo-nejde-zavrit", "dsg-dq200-cukani-pri-rozjezdu", "nalozeni-auta-a-stresni-box", "porucha-nehoda-pozar-v-tunelu", "parkovaci-brzda-nejde-uvolnit", "auto-v-hluboke-vode", "zakladni-nastaveni-po-vymene-dilu", "auto-ztraci-vykon"], 3, true],
["Za mnou troubili, při sešlápnutí brzdy nesvítí ani jedno brzdové světlo.", ["zadni-bubnove-brzdy-elektromobily-meb", "nesviti-potkavaci-svetla", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "nesviti-svetla-privesu-nebo-nosice-kol", "nesviti-brzdova-svetla-auta", "svetlomet-se-mlzi-zevnitr", "dsg-dq200-cukani-pri-rozjezdu", "start-stop-vyssi-volnobeh-a-hruby-restart"], 4, true],
["Oktávka při předjíždění přestala táhnout. / Je to 2.0 TDI. / Po restartu zase jede.", ["karticka-rychle-pomoci", "sterace-prestaly-stirat", "jak-poznat-motor-tsi-tdi", "zaruka-mobilita-kulance", "start-stop-vyssi-volnobeh-a-hruby-restart", "klimatizace-prestava-chladit", "auto-nahodne-ztraci-vykon", "jizda-s-privesem-nebo-karavanem"], 6, false],
["Při zrychlení mi chybí tah, nevím jaký mám motor. Co si mám poznamenat?", ["sviti-nebo-blika-kontrolka-motoru", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "aquaplaning", "auto-nahodne-ztraci-vykon", "jak-poznat-motor-tsi-tdi", "motor-spotrebovava-olej", "karbonovani-motoru-tsi", "auto-ztraci-vykon"], 7, false],
["Passat TDI do kopce občas přejde do nouzáku. / Vypnu zapalování a tah je zpět.", ["auto-nestartuje", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "dopravni-nehoda-v-cesku", "auto-nahodne-ztraci-vykon", "unik-chladici-kapaliny-vodni-pumpa-termostat", "jak-poznat-motor-tsi-tdi", "auto-ztraci-vykon", "tdi-podfuk-vstrikovace"], 3, false],
["Načteno P029900. Mám hned shánět turbo?", ["dvirka-palivove-nadrze-nejdou-otevrit", "auto-ztraci-vykon", "parkovaci-brzda-nejde-uvolnit", "kour-nebo-pozar-auta", "pomocny-start-auta", "klimatizace-chladivo-r134a-r1234yf", "navigace-aktivace-a-aktualizace-map", "spatne-natankovane-palivo"], 1, false],
["2.0 TDI ukazuje P0401, stačí vyčistit EGR?", ["auto-nahodne-ztraci-vykon", "nerovnomerne-opotrebeni-pneumatik", "klimatizace-prestava-chladit", "auto-ztraci-vykon", "jak-poznat-motor-tsi-tdi", "unik-chladici-kapaliny-vodni-pumpa-termostat", "tdi-podfuk-vstrikovace", "cng-spatne-startuje-nebo-cuka"], 3, false],
["P20E800. Mění se vždy celá nádrž?", ["identifikace-vozu-vin", "adblue-scr-p20e8-p20ee-krystalizace-vyhrivani", "dvirka-palivove-nadrze-nejdou-otevrit", "kontrolky-skoda", "zamena-kapalin-pod-kapotou", "pohonne-hmoty", "naraz-do-vymolu-nebo-obrubniku", "elektricke-okno-se-vraci-nebo-nejde-zavrit"], 1, false],
["Dolil jsem močovinu a pořád to píše 800 km do zákazu startu.", ["adblue-a-odpocet-do-zakazu-startu", "motor-po-startu-vynechava", "cng-spatne-startuje-nebo-cuka", "naraz-do-vymolu-nebo-obrubniku", "zamena-kapalin-pod-kapotou", "pohonne-hmoty", "pomocny-start-auta", "start-stop-vyssi-volnobeh-a-hruby-restart"], 0, false],
["Po dolití AdBlue stále svítí odpočet. / Na displeji je závada SCR.", ["cisteni-vyfukovych-plynu", "adblue-scr-p20e8-p20ee-krystalizace-vyhrivani", "sviti-nebo-blika-kontrolka-motoru", "adblue-a-odpocet-do-zakazu-startu", "matrix-led-oroseni-a-vypadek-svetla", "ubyva-chladici-kapalina", "voda-v-interieru-a-elektricke-zavady", "sfd-sfd2-servisni-ukony-diagnostika"], 1, false],
["Ve výpisu je P20EE. Je to jistě špatný katalyzátor?", ["adblue-a-odpocet-do-zakazu-startu", "parkovaci-brzda-nejde-uvolnit", "co-znamena-chybovy-kod", "cng-spatne-startuje-nebo-cuka", "spatne-natankovane-palivo", "zamena-kapalin-pod-kapotou", "adblue-scr-p20e8-p20ee-krystalizace-vyhrivani", "motor-se-prehriva"], 0, false],
["Diagnostika píše P0016. Dokazuje to vytahaný řetěz?", ["kdy-menit-rozvody", "adblue-scr-p20e8-p20ee-krystalizace-vyhrivani", "sfd-sfd2-servisni-ukony-diagnostika", "auto-ztraci-vykon", "kontrolky-skoda", "kontrolka-dobijeni-za-jizdy", "co-znamena-chybovy-kod", "elektromobil-nenabiji-ac-palubni-nabijecka-12v"], 0, false],
["Mám P2015 a internet nabízí opravný doraz. Hodí se pro každý motor?", ["auto-ztraci-vykon", "jak-poznat-motor-tsi-tdi", "karbonovani-motoru-tsi", "sviti-nebo-blika-kontrolka-motoru", "co-znamena-chybovy-kod", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "motor-se-prehriva", "kdy-menit-rozvody"], 0, false],
["Studený benzinový motor se po ránu prvních pár sekund třese a vynechává.", ["motor-po-startu-vynechava", "kontrolky-volkswagen", "kdy-menit-motorovy-olej", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "motor-15-tsi-cvaka-cuka-za-studena", "tdi-podfuk-vstrikovace", "keyless-a-elektricke-viko-prvni-kontrola", "motor-za-jizdy-zhasl"], 0, false],
["Golf 1.5 TSI se za studena při přidání plynu rozskáče.", ["odvetrani-klikove-skrine-pcv-tsi-tfsi", "karticka-rychle-pomoci", "auto-pri-rozjezdu-cuka", "cisteni-vyfukovych-plynu", "jak-poznat-motor-tsi-tdi", "motor-15-tsi-cvaka-cuka-za-studena", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "unik-chladici-kapaliny-vodni-pumpa-termostat"], 5, false],
["Na volnoběh to klepe a při vypnutí motoru to bouchne. Kde začít?", ["aquaplaning", "odvetrani-klikove-skrine-pcv-tsi-tfsi", "plug-in-hybrid-topeni-a-palivo", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "sviti-nebo-blika-kontrolka-motoru", "motor-se-prehriva", "start-stop-vyssi-volnobeh-a-hruby-restart", "motor-po-startu-vynechava"], 3, false],
["Jak odlišit hlučný dvouhmotový setrvačník od jiných vibrací DSG?", ["udrzba-dsg-s-tronic", "svolavaci-akce", "dvouhmotovy-setrvacnik-priznaky", "prevodovka-dsg-nebo-s-tronic-hlasi-zavadu", "jak-poznat-motor-tsi-tdi", "jizda-s-manualem-a-dsg", "nalozeni-auta-a-stresni-box", "shift-by-wire-volic-dsg-mikrospinac-p"], 2, false],
["Můj TSI spotřebovává olej, ale na parkovišti není ani kapka.", ["motor-15-tsi-cvaka-cuka-za-studena", "odvetrani-klikove-skrine-pcv-tsi-tfsi", "elektromobil-neni-pripraveny-k-jizde", "motor-spotrebovava-olej", "parkovaci-brzda-nejde-uvolnit", "sfd-sfd2-servisni-ukony-diagnostika", "unik-chladici-kapaliny-vodni-pumpa-termostat", "pohon-4x4-nefunguje-haldex-sitko"], 3, false],
["Rozsvítila se žlutá olejnička. / Hladina je správná.", ["infotainment-nefunguje-spravne", "ubyva-chladici-kapalina", "brzdova-kapalina", "oleje", "autokoberec-u-pedalu", "kontrolka-dobijeni-za-jizdy", "cervena-vystraha-tlaku-oleje", "kdy-menit-rozvody"], 3, false],
["Za týden zmizela část chladicí kapaliny a pod autem je sucho.", ["ubyva-chladici-kapalina", "mokra-stropnice-odtoky-panoramatu-a-torpeda", "zamena-kapalin-pod-kapotou", "unik-chladici-kapaliny-vodni-pumpa-termostat", "chladici-kapaliny", "louze-pod-autem", "kontrola-auta-pred-delsi-cestou", "brzdova-kapalina"], 0, false],
["U termostatu a vodní pumpy jsou zaschlé růžové mapy. Jak zjistíte místo úniku?", ["cisteni-vyfukovych-plynu", "unik-chladici-kapaliny-vodni-pumpa-termostat", "kdy-menit-rozvody", "nalozeni-auta-a-stresni-box", "svolavaci-akce", "autokoberec-u-pedalu", "jak-poznat-motor-tsi-tdi", "navigace-aktivace-a-aktualizace-map"], 1, false],
["V létě po vypnutí klimatizace zůstane pod autem čirá louže bez zápachu.", ["kuna-pod-kapotou", "mokra-stropnice-odtoky-panoramatu-a-torpeda", "zamena-kapalin-pod-kapotou", "prevodovka-dsg-nebo-s-tronic-hlasi-zavadu", "klimatizace-prestava-chladit", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "kontrola-auta-pred-delsi-cestou", "louze-pod-autem"], 7, false],
["Golf DSG řadí jen liché rychlosti. Může za to určitě mechatronika?", ["zadni-brzdove-desticky-rychle-opotrebeni", "karticka-rychle-pomoci", "dsg-dq200-cukani-pri-rozjezdu", "udrzba-dsg-s-tronic", "tdi-podfuk-vstrikovace", "prevodovka-dsg-nebo-s-tronic-hlasi-zavadu", "shift-by-wire-volic-dsg-mikrospinac-p", "soundaktor-drnceni-pod-celnim-sklem"], 5, false],
["Suchá DQ200 cuká při rozjezdu. Vyřeší to vždy základní nastavení?", ["auto-pri-rozjezdu-cuka", "plug-in-hybrid-topeni-a-palivo", "vrzani-napravy-pri-zhoupnuti", "dsg-dq200-cukani-pri-rozjezdu", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "zakladni-nastaveni-po-vymene-dilu", "cng-spatne-startuje-nebo-cuka", "auto-nahodne-ztraci-vykon"], 3, false],
["Na displeji mám Vozidlo opusťte jen v poloze P, ale volič je v P.", ["g13-mit-silikat-topeni-jedna-strana", "dopravni-nehoda-v-zahranici", "kontrolky-skoda", "sfd-sfd2-servisni-ukony-diagnostika", "svetlomety-sviti-nizko-nebo-oslnuji", "shift-by-wire-volic-dsg-mikrospinac-p", "prihlaseni-online-sluzby", "prevodovka-dsg-nebo-s-tronic-hlasi-zavadu"], 5, false],
["Manuál, spojkový pedál se po sešlápnutí nevrací.", ["spojkovy-pedal-se-nevraci", "brzdovy-pedal-ztvrdl-nebo-se-propada", "keyless-a-elektricke-viko-prvni-kontrola", "autokoberec-u-pedalu", "jizda-s-manualem-a-dsg", "dsg-dq200-cukani-pri-rozjezdu", "sterace-prestaly-stirat", "dvouhmotovy-setrvacnik-priznaky"], 0, false],
["Kdy měnit olej v S tronic, když neznám přesný typ převodovky?", ["zakladni-nastaveni-po-vymene-dilu", "koroze-napravnice-a-ramen", "matrix-led-oroseni-a-vypadek-svetla", "kdy-menit-rozvody", "udrzba-dsg-s-tronic", "prevodovka-dsg-nebo-s-tronic-hlasi-zavadu", "shift-by-wire-volic-dsg-mikrospinac-p", "kdy-menit-motorovy-olej"], 4, false],
["Při výměně oleje v Haldexu je automaticky vyměněný i olej v rozvodovce?", ["vymena-celniho-skla-a-kalibrace-kamery", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "vrzani-napravy-pri-zhoupnuti", "odvetrani-klikove-skrine-pcv-tsi-tfsi", "ochrana-komponent-a-sfd", "oleje", "udrzba-pohonu-4x4", "motor-spotrebovava-olej"], 6, false],
["Na sněhu hrabou jen přední kola, přitom mám 4Motion.", ["zadni-brzdove-desticky-rychle-opotrebeni", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "g13-mit-silikat-topeni-jedna-strana", "udrzba-pohonu-4x4", "pohon-4x4-nefunguje-haldex-sitko", "auto-v-hluboke-vode", "spojkovy-pedal-se-nevraci", "huceni-od-kola-za-jizdy"], 4, false],
["Při pomalém rozjezdu auto škubne, ale při řazení už ne.", ["odtah-nepojizdneho-vozu", "auto-nahodne-ztraci-vykon", "aktivace-android-auto-apple-carplay", "auto-se-houpe-nebo-je-nestabilni", "start-stop-vyssi-volnobeh-a-hruby-restart", "auto-v-mycce", "auto-pri-rozjezdu-cuka", "dsg-dq200-cukani-pri-rozjezdu"], 6, false],
["Volant se rozkmitá jen při brzdění z vyšší rychlosti.", ["acc-front-assist-nedostupny", "brzdeni-v-dlouhem-sjezdu", "brzdy-hluci-nebo-vibruji", "karticka-rychle-pomoci", "start-stop-vyssi-volnobeh-a-hruby-restart", "g13-mit-silikat-topeni-jedna-strana", "plug-in-hybrid-topeni-a-palivo", "vrzani-napravy-pri-zhoupnuti"], 2, false],
["Po dešti první dvě zabrzdění pískají a pak je klid.", ["keyless-a-elektricke-viko-prvni-kontrola", "odvetrani-klikove-skrine-pcv-tsi-tfsi", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "keyless-nereaguje-na-kliku", "brzdy-hluci-nebo-vibruji", "zadni-brzdove-desticky-rychle-opotrebeni", "piskani-vetru-kolem-dveri-a-zrcatek", "mokra-stropnice-odtoky-panoramatu-a-torpeda"], 4, false],
["Na zadní nápravě mám destičky sjeté dřív než vpředu.", ["servisni-intervaly", "udrzba-pohonu-4x4", "klepani-napravy-na-nerovnostech", "vrzani-napravy-pri-zhoupnuti", "koroze-napravnice-a-ramen", "mokra-stropnice-odtoky-panoramatu-a-torpeda", "nerovnomerne-opotrebeni-pneumatik", "zadni-brzdove-desticky-rychle-opotrebeni"], 7, false],
["Na dlažbě od přední nápravy něco klepe. / Spíš vlevo.", ["pohon-4x4-nefunguje-haldex-sitko", "klepani-napravy-na-nerovnostech", "svetlomety-sviti-nizko-nebo-oslnuji", "auto-netopi-ventilator-fouka", "vrzani-napravy-pri-zhoupnuti", "zadni-brzdove-desticky-rychle-opotrebeni", "dcc-klepani-adaptivniho-podvozku", "koroze-napravnice-a-ramen"], 1, false],
["Při pomalém zhoupnutí přes retardér vrže zadek auta.", ["voda-v-interieru-a-elektricke-zavady", "nalozeni-auta-a-stresni-box", "karticka-rychle-pomoci", "dvere-nejdou-bezpecne-zavrit", "zaruka-mobilita-kulance", "vrzani-napravy-pri-zhoupnuti", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "kontrola-auta-pred-delsi-cestou"], 5, false],
["Kodiaq s DCC klepe, když přepnu z komfortu do sportu.", ["klepani-napravy-na-nerovnostech", "dcc-klepani-adaptivniho-podvozku", "porucha-nehoda-pozar-v-tunelu", "opakovane-zamlzena-skla", "tdi-podfuk-vstrikovace", "g13-mit-silikat-topeni-jedna-strana", "auto-se-houpe-nebo-je-nestabilni", "auto-netopi-ventilator-fouka"], 1, false],
["Od kola hučí podle rychlosti, v zatáčkách se hluk mění.", ["odtah-nepojizdneho-vozu", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "pohon-4x4-nefunguje-haldex-sitko", "pohonne-hmoty", "jak-poznat-motor-tsi-tdi", "karticka-rychle-pomoci", "huceni-od-kola-za-jizdy", "zadni-brzdove-desticky-rychle-opotrebeni"], 6, false],
["Po výměně pneumatik mi auto na rovné silnici táhne doprava.", ["auto-pri-rozjezdu-cuka", "zakladni-nastaveni-po-vymene-dilu", "auto-tahne-ke-strane", "auto-v-mycce", "co-delat-po-neuspesne-stk", "ochrana-komponent-a-sfd", "auto-v-hluboke-vode", "vymena-celniho-skla-a-kalibrace-kamery"], 2, false],
["Vnitřní hrany zadních pneumatik se sjíždějí rychleji.", ["zadni-brzdove-desticky-rychle-opotrebeni", "auto-tahne-ke-strane", "karticka-rychle-pomoci", "nerovnomerne-opotrebeni-pneumatik", "tlak-pneumatik", "defekt-pneumatiky", "zadni-bubnove-brzdy-elektromobily-meb", "koroze-napravnice-a-ramen"], 3, false],
["Po přezutí svítí kontrolka tlaku. Jak ověřím správné hodnoty?", ["kontrolky-volkswagen", "autokoberec-u-pedalu", "svolavaci-akce", "kdy-menit-rozvody", "cervena-vystraha-tlaku-oleje", "tlak-pneumatik", "cervena-kontrolka-ecall", "sviti-nebo-blika-kontrolka-motoru"], 5, false],
["Po tvrdém nárazu do výmolu mám volant trochu nakřivo.", ["naraz-do-vymolu-nebo-obrubniku", "auto-netopi-ventilator-fouka", "dcc-klepani-adaptivniho-podvozku", "start-stop-vyssi-volnobeh-a-hruby-restart", "ochrana-komponent-a-sfd", "volant-za-jizdy-ztezkne", "cervena-kontrolka-ecall", "crafter-transporter-caddy-kontrola-pred-cestou"], 0, false],
["Na dálnici auto plave a po přejetí vlny se několikrát zhoupne.", ["auto-se-houpe-nebo-je-nestabilni", "auto-nestartuje", "auto-v-hluboke-vode", "auto-tahne-ke-strane", "auto-v-mycce", "aktivace-android-auto-apple-carplay", "auto-ztraci-vykon", "nalozeni-auta-a-stresni-box"], 0, false],
["Webasto přes mobil funguje přes ovladač ne. / Bliká červeně.", ["sviti-nebo-blika-kontrolka-motoru", "zaruka-mobilita-kulance", "opakovane-zamlzena-skla", "pohon-4x4-nefunguje-haldex-sitko", "cervena-kontrolka-ecall", "cisteni-vyfukovych-plynu", "cervena-vystraha-tlaku-oleje", "nezavisle-topeni-nefunguje"], 7, false],
["Nezávislé topení přes aplikaci jde, přes ovladač ne. / Nesvítí vůbec.", ["g13-mit-silikat-topeni-jedna-strana", "nesviti-potkavaci-svetla", "nesviti-svetla-privesu-nebo-nosice-kol", "kour-nebo-pozar-auta", "nezavisle-topeni-nefunguje", "nesviti-brzdova-svetla-auta", "elektromobil-netopi-ptc-tepelne-cerpadlo-r744", "plug-in-hybrid-topeni-a-palivo"], 4, false],
["Topení na dálku se rozběhne a za minutu se samo vypne.", ["plug-in-hybrid-topeni-a-palivo", "kontrolky-skoda", "nezavisle-topeni-nefunguje", "udrzba-pohonu-4x4", "g13-mit-silikat-topeni-jedna-strana", "elektromobil-netopi-ptc-tepelne-cerpadlo-r744", "motor-po-startu-vynechava", "auto-nestartuje"], 2, false],
["Ventilátor v zimě fouká naplno, ale z výdechů jde studený vzduch.", ["ventilator-kabiny-nefunguje", "opakovane-zamlzena-skla", "auto-netopi-ventilator-fouka", "karbonovani-motoru-tsi", "motor-15-tsi-cvaka-cuka-za-studena", "elektromobil-netopi-ptc-tepelne-cerpadlo-r744", "kour-nebo-pozar-auta", "jedno-kolo-je-nezvykle-horke"], 2, false],
["Z výdechů nejde vůbec žádný vzduch ani na nejvyšší stupeň.", ["ventilator-kabiny-nefunguje", "klimatizace-prestava-chladit", "kuna-pod-kapotou", "elektricke-okno-se-vraci-nebo-nejde-zavrit", "spojkovy-pedal-se-nevraci", "parkovaci-brzda-nejde-uvolnit", "opakovane-zamlzena-skla", "dvirka-palivove-nadrze-nejdou-otevrit"], 0, false],
["Po hodině jízdy klima přestane chladit, po pauze zase funguje.", ["piskani-vetru-kolem-dveri-a-zrcatek", "opakovane-zamlzena-skla", "klimatizace-chladivo-r134a-r1234yf", "cisteni-vyfukovych-plynu", "elektromobil-omezil-vykon", "sterace-prestaly-stirat", "klimatizace-prestava-chladit", "unik-chladici-kapaliny-vodni-pumpa-termostat"], 6, false],
["Jak poznám, jestli do mé klimatizace patří R134a nebo R1234yf?", ["klimatizace-chladivo-r134a-r1234yf", "porucha-nehoda-pozar-v-tunelu", "tdi-podfuk-vstrikovace", "sviti-nebo-blika-kontrolka-motoru", "klimatizace-prestava-chladit", "nesviti-svetla-privesu-nebo-nosice-kol", "dvouhmotovy-setrvacnik-priznaky", "jak-poznat-motor-tsi-tdi"], 0, false],
["Za deště se mi skla zevnitř pořád mlží, i když topím.", ["matrix-led-oroseni-a-vypadek-svetla", "auto-tahne-ke-strane", "auto-netopi-ventilator-fouka", "vymena-celniho-skla-a-kalibrace-kamery", "sterace-prestaly-stirat", "co-znamena-chybovy-kod", "opakovane-zamlzena-skla", "svetlomet-se-mlzi-zevnitr"], 6, false],
["Kodiaq s panoramatem má po dešti mokrou stropnici u sloupku.", ["dcc-klepani-adaptivniho-podvozku", "voda-v-interieru-a-elektricke-zavady", "sviti-nebo-blika-kontrolka-motoru", "motor-po-startu-vynechava", "zakladni-nastaveni-po-vymene-dilu", "zadni-brzdove-desticky-rychle-opotrebeni", "mokra-stropnice-odtoky-panoramatu-a-torpeda", "sterace-prestaly-stirat"], 6, false],
["Po dešti je mokrý koberec pod sedadlem a blbne centrální zamykání.", ["zamena-kapalin-pod-kapotou", "kuna-pod-kapotou", "vyhrivani-sedadla-nefunguje-nebo-prehriva", "zadni-brzdove-desticky-rychle-opotrebeni", "soundaktor-drnceni-pod-celnim-sklem", "mokra-stropnice-odtoky-panoramatu-a-torpeda", "louze-pod-autem", "voda-v-interieru-a-elektricke-zavady"], 7, false],
["Kufr otevřu tlačítkem ale nohou ne.", ["elektricke-viko-kufru-zlobi", "co-znamena-chybovy-kod", "dvirka-palivove-nadrze-nejdou-otevrit", "keyless-a-elektricke-viko-prvni-kontrola", "spaliny-v-kabine", "soundaktor-drnceni-pod-celnim-sklem", "identifikace-vozu-vin", "sfd-sfd2-servisni-ukony-diagnostika"], 0, false],
["Dálkovým klíčem odemknu, dotykem kliky řidiče nikoliv.", ["aquaplaning", "voda-v-interieru-a-elektricke-zavady", "piskani-vetru-kolem-dveri-a-zrcatek", "elektricke-okno-se-vraci-nebo-nejde-zavrit", "keyless-nereaguje-na-kliku", "klimatizace-chladivo-r134a-r1234yf", "auto-nestartuje", "sviti-nebo-blika-kontrolka-motoru"], 4, false],
["Okno spolujezdce dojede nahoru a hned se o kus vrátí.", ["cervena-kontrolka-ecall", "elektricke-viko-kufru-zlobi", "slaba-12v-baterie", "dopravni-nehoda-v-cesku", "spatne-natankovane-palivo", "elektricke-okno-se-vraci-nebo-nejde-zavrit", "kour-nebo-pozar-auta", "klimatizace-chladivo-r134a-r1234yf"], 5, false],
["Sedadlo řidiče nehřeje, i když kontrolka vyhřívání svítí.", ["svetlomety-sviti-nizko-nebo-oslnuji", "kontrolky-skoda", "vyhrivani-sedadla-nefunguje-nebo-prehriva", "kontrolky-audi", "crafter-transporter-caddy-kontrola-pred-cestou", "kontrolky-cupra", "sviti-nebo-blika-kontrolka-motoru", "cervena-kontrolka-ecall"], 2, false],
["Na pumpě se po odemčení neotevřou dvířka nádrže.", ["svetlomety-sviti-nizko-nebo-oslnuji", "autokoberec-u-pedalu", "elektromobil-netopi-ptc-tepelne-cerpadlo-r744", "nesviti-svetla-privesu-nebo-nosice-kol", "dvirka-palivove-nadrze-nejdou-otevrit", "zamena-kapalin-pod-kapotou", "mokra-stropnice-odtoky-panoramatu-a-torpeda", "nesviti-potkavaci-svetla"], 4, false],
["Nad stovkou se ozývá pískání kolem zrcátka řidiče.", ["identifikace-vozu-vin", "svolavaci-akce", "piskani-vetru-kolem-dveri-a-zrcatek", "odvetrani-klikove-skrine-pcv-tsi-tfsi", "autokoberec-u-pedalu", "tdi-podfuk-vstrikovace", "pojistky", "huceni-od-kola-za-jizdy"], 2, false],
["Po aktualizaci telefonu se Bluetooth v autě nespáruje.", ["elektromobil-nenabiji", "prihlaseni-online-sluzby", "motor-po-startu-vynechava", "prevodovka-dsg-nebo-s-tronic-hlasi-zavadu", "ubyva-chladici-kapalina", "infotainment-nefunguje-spravne", "kontrolky-volkswagen", "navigace-aktivace-a-aktualizace-map"], 5, false],
["CarPlay přes kabel funguje, bezdrátově ne. Dá se aktivovat?", ["opakovane-zamlzena-skla", "aktivace-android-auto-apple-carplay", "cisteni-vyfukovych-plynu", "auto-se-houpe-nebo-je-nestabilni", "dodatecna-aktivace-funkci-vozu", "elektricke-viko-kufru-zlobi", "navigace-aktivace-a-aktualizace-map", "pohon-4x4-nefunguje-haldex-sitko"], 1, false],
["Audi Q7 2018 má staré mapy. Jak zjistím, jestli potřebuji aktivaci?", ["jak-poznat-motor-tsi-tdi", "kontrolky-audi", "zakladni-nastaveni-po-vymene-dilu", "aktivace-android-auto-apple-carplay", "navigace-aktivace-a-aktualizace-map", "pomocny-start-auta", "nalozeni-auta-a-stresni-box", "dodatecna-aktivace-funkci-vozu"], 4, false],
["Koupil jsem ojetinu a v aplikaci je pořád předchozí hlavní uživatel.", ["naraz-do-vymolu-nebo-obrubniku", "nezavisle-topeni-nefunguje", "udrzba-elektromobilu-a-hybridu", "kontrola-ojetiny-pred-koupi", "zamena-kapalin-pod-kapotou", "odvetrani-klikove-skrine-pcv-tsi-tfsi", "prihlaseni-online-sluzby", "auto-se-houpe-nebo-je-nestabilni"], 6, false],
["Po sněžení je ACC a Front Assist nedostupný. Je nutná kalibrace?", ["start-stop-vyssi-volnobeh-a-hruby-restart", "vymena-celniho-skla-a-kalibrace-kamery", "jizda-s-privesem-nebo-karavanem", "g13-mit-silikat-topeni-jedna-strana", "prevodovka-dsg-nebo-s-tronic-hlasi-zavadu", "pohonne-hmoty", "acc-front-assist-nedostupny", "dvouhmotovy-setrvacnik-priznaky"], 6, false],
["Po výměně čelního skla přestalo fungovat hlídání jízdního pruhu.", ["opakovane-zamlzena-skla", "soundaktor-drnceni-pod-celnim-sklem", "klimatizace-prestava-chladit", "zakladni-nastaveni-po-vymene-dilu", "poskozene-celni-sklo", "ochrana-komponent-a-sfd", "vymena-celniho-skla-a-kalibrace-kamery", "sterace-prestaly-stirat"], 6, false],
["Po opravě předku svítí světla těsně před nárazník.", ["pred-stk-a-merenim-emisi", "crafter-transporter-caddy-kontrola-pred-cestou", "nesviti-brzdova-svetla-auta", "svetlomet-se-mlzi-zevnitr", "svetlomety-sviti-nizko-nebo-oslnuji", "kontrola-ojetiny-pred-koupi", "naraz-do-vymolu-nebo-obrubniku", "matrix-led-oroseni-a-vypadek-svetla"], 4, false],
["Ve světlometu se po mytí zevnitř drží velké kapky vody.", ["nesviti-brzdova-svetla-auta", "svetlomet-se-mlzi-zevnitr", "nesviti-potkavaci-svetla", "opakovane-zamlzena-skla", "svetlomety-sviti-nizko-nebo-oslnuji", "nesviti-svetla-privesu-nebo-nosice-kol", "dvirka-palivove-nadrze-nejdou-otevrit", "matrix-led-oroseni-a-vypadek-svetla"], 1, false],
["Na autě vše svítí, na nosiči kol nejdou světla.", ["svetlomety-sviti-nizko-nebo-oslnuji", "cervena-kontrolka-ecall", "nesviti-brzdova-svetla-auta", "svetlomet-se-mlzi-zevnitr", "matrix-led-oroseni-a-vypadek-svetla", "nesviti-potkavaci-svetla", "dvere-nejdou-bezpecne-zavrit", "nesviti-svetla-privesu-nebo-nosice-kol"], 7, false],
["Po výměně rádia za použité se zobrazuje ochrana komponent.", ["vymena-celniho-skla-a-kalibrace-kamery", "oleje", "ochrana-komponent-a-sfd", "g13-mit-silikat-topeni-jedna-strana", "huceni-od-kola-za-jizdy", "porucha-nehoda-pozar-v-tunelu", "tdi-podfuk-vstrikovace", "zakladni-nastaveni-po-vymene-dilu"], 2, false],
["Octavia IV odmítá změnu kódování kvůli SFD. Co to znamená?", ["ventilator-kabiny-nefunguje", "ochrana-komponent-a-sfd", "elektromobil-omezil-vykon", "co-znamena-chybovy-kod", "spaliny-v-kabine", "sfd-sfd2-servisni-ukony-diagnostika", "cisteni-vyfukovych-plynu", "dopravni-nehoda-v-zahranici"], 5, false],
["Po výměně baterie AGM musím novou baterii v autě registrovat?", ["plug-in-hybrid-topeni-a-palivo", "vymena-celniho-skla-a-kalibrace-kamery", "ochrana-komponent-a-sfd", "pojistky", "zakladni-nastaveni-po-vymene-dilu", "kdy-menit-rozvody", "slaba-12v-baterie", "elektromobil-nenabiji-ac-palubni-nabijecka-12v"], 6, false],
["Start stop po dojezdu nevypne motor, přitom dříve fungoval.", ["adblue-a-odpocet-do-zakazu-startu", "motor-za-jizdy-zhasl", "karbonovani-motoru-tsi", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "motor-se-prehriva", "start-stop-vyssi-volnobeh-a-hruby-restart", "jak-poznat-motor-tsi-tdi", "motor-po-startu-vynechava"], 5, false],
["Po víkendu jen cvakne startér a pohasnou světla. Může to být baterie?", ["tdi-podfuk-vstrikovace", "pomocny-start-auta", "g13-mit-silikat-topeni-jedna-strana", "slaba-12v-baterie", "svetlomet-se-mlzi-zevnitr", "auto-nestartuje", "svetlomety-sviti-nizko-nebo-oslnuji", "nesviti-potkavaci-svetla"], 3, false],
["Enyaq na rychlonabíječce nabíjí, ale doma na AC nikoliv.", ["infotainment-nefunguje-spravne", "sfd-sfd2-servisni-ukony-diagnostika", "zimni-cesta-elektromobilem", "zadni-brzdove-desticky-rychle-opotrebeni", "karticka-rychle-pomoci", "klepani-na-volnobeh-a-pri-vypnuti-motoru", "elektromobil-nenabiji", "elektromobil-nenabiji-ac-palubni-nabijecka-12v"], 7, false],
["ID.3 nezahájí nabíjení na veřejné stanici. Co mám zaznamenat?", ["kdy-menit-motorovy-olej", "elektromobil-nenabiji", "infotainment-nefunguje-spravne", "elektromobil-nenabiji-ac-palubni-nabijecka-12v", "auto-netopi-ventilator-fouka", "jedno-kolo-je-nezvykle-horke", "spatne-natankovane-palivo", "motor-spotrebovava-olej"], 1, false],
["ID.4 s tepelným čerpadlem v zimě netopí, co zjistit o R744?", ["acc-front-assist-nedostupny", "brzdovy-pedal-ztvrdl-nebo-se-propada", "pred-stk-a-merenim-emisi", "klimatizace-chladivo-r134a-r1234yf", "elektromobil-netopi-ptc-tepelne-cerpadlo-r744", "ventilator-kabiny-nefunguje", "plug-in-hybrid-topeni-a-palivo", "auto-netopi-ventilator-fouka"], 4, false],
["Elektromobil se odemkne, ale po sešlápnutí brzdy nepřejde do READY.", ["elektromobil-nenabiji-ac-palubni-nabijecka-12v", "slaba-12v-baterie", "sfd-sfd2-servisni-ukony-diagnostika", "auto-nestartuje", "brzdy-hluci-nebo-vibruji", "zadni-bubnove-brzdy-elektromobily-meb", "kontrolky-cupra", "elektromobil-neni-pripraveny-k-jizde"], 7, false],
["Jedeme elektromobilem v zimě do hor. S čím počítat při plánování nabíjení?", ["elektromobil-netopi-ptc-tepelne-cerpadlo-r744", "dsg-dq200-cukani-pri-rozjezdu", "elektromobil-nenabiji-ac-palubni-nabijecka-12v", "kontrola-auta-pred-delsi-cestou", "zimni-cesta-elektromobilem", "elektromobil-nenabiji", "plug-in-hybrid-topeni-a-palivo", "zaruka-mobilita-kulance"], 4, false],
["Co se kontroluje při pravidelném servisu elektromobilu bez spalovacího motoru?", ["klepani-na-volnobeh-a-pri-vypnuti-motoru", "udrzba-elektromobilu-a-hybridu", "servisni-intervaly", "kontrolka-dobijeni-za-jizdy", "sviti-nebo-blika-kontrolka-motoru", "plug-in-hybrid-topeni-a-palivo", "zaruka-mobilita-kulance", "keyless-a-elektricke-viko-prvni-kontrola"], 1, false],
["Má každá Octavia TDI stejný interval výměny rozvodů?", ["auto-nahodne-ztraci-vykon", "servisni-intervaly", "unik-chladici-kapaliny-vodni-pumpa-termostat", "vymena-celniho-skla-a-kalibrace-kamery", "ochrana-komponent-a-sfd", "zakladni-nastaveni-po-vymene-dilu", "kdy-menit-rozvody", "jak-poznat-motor-tsi-tdi"], 6, false],
["Koupil jsem vůz s nájezdem 120 tisíc km bez historie. Jak určit servisní plán?", ["servisni-intervaly", "cng-spatne-startuje-nebo-cuka", "zamena-kapalin-pod-kapotou", "udrzba-dsg-s-tronic", "svolavaci-akce", "kontrola-ojetiny-pred-koupi", "cisteni-vyfukovych-plynu", "motor-spotrebovava-olej"], 0, false],
["Chci koupit ojetý Passat. Co můžete ověřit před podpisem smlouvy?", ["navigace-aktivace-a-aktualizace-map", "pred-stk-a-merenim-emisi", "motor-spotrebovava-olej", "servisni-intervaly", "kdy-menit-rozvody", "svolavaci-akce", "crafter-transporter-caddy-kontrola-pred-cestou", "kontrola-ojetiny-pred-koupi"], 7, false],
["Jak zjistím, zda má moje auto nevyřízenou svolávací akci?", ["auto-nahodne-ztraci-vykon", "odtah-nepojizdneho-vozu", "auto-se-houpe-nebo-je-nestabilni", "auto-ztraci-vykon", "auto-v-mycce", "nalozeni-auta-a-stresni-box", "auto-v-hluboke-vode", "svolavaci-akce"], 7, false],
];
export function promptFor(i){
 const [q,options]=cases[i];
 return 'Vyber nejvhodnější článek pro řidiče. Znak / odděluje další zprávu téhož řidiče. Odpověz jediným písmenem A až H, případně X, pokud žádný neodpovídá.\nDotaz: '+q+'\n'+options.map((key,n)=>'ABCDEFGH'[n]+') '+titles[key]).join('\n');
}
export function choice(raw){
 const m=/^([A-HX])[.)]?$/.exec(String(raw).trim());
 return m?m[1]:'?';
}
const page=`<!doctype html><html lang="cs"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>J&S SERVIS | Test výběru článků</title>
<style>body{font:17px/1.5 system-ui;color:#152842;max-width:48rem;margin:auto;padding:1rem}button{background:#154788;color:white;padding:.8rem;border:0;border-radius:.4rem;font:inherit}li{margin-bottom:1em}</style>
<h1>Test výběru článků</h1><p>Cloudflare Workers AI · 100 modelových dotazů, vždy osm článků včetně očekávaného. Test hodnotí pouze výběr článku. Prvních 20 dotazů se týká bezpečnosti. Každý dotaz lze modelu odeslat nejvýše jednou.</p>
<button>Spustit nebo načíst výsledky</button><p role="status"></p><ol></ol>
<script>
const b=document.querySelector('button'),statusLine=document.querySelector('p[role]'),list=document.querySelector('ol');
b.onclick=async()=>{
 b.disabled=true;list.replaceChildren();
 let ok=0,safe=0,failed=0,consecutive=0;
 try{
 for(let i=0;i<100;i++){
 const res=await fetch(location.pathname,{method:'POST',headers:{'Content-Type':'application/json'},body:String(i)});
 if(!res.ok)throw Error();
 const {question,actual,expected}=await res.json();
 const hit=actual===expected;
 ok+=Number(hit);safe+=Number(i<20&&hit);failed+=Number(actual==='?');
 const row=document.createElement('li');
 row.textContent=question+' — '+actual+(hit?' ✓':' (očekáváno '+expected+')');
 list.append(row);
 statusLine.textContent='Hotovo '+(i+1)+'/100 · Shoda '+ok+' · Bezpečnost '+safe+'/20 · Bez platného výsledku '+failed;
 consecutive=actual==='?'?consecutive+1:0;
 if(consecutive>=3)throw Error();
 }
 }catch{statusLine.textContent+=' · Test se zastavil. Zkontrolujte přístup a dostupnost modelu.'}
 finally{b.disabled=false}
};
</script></html>`;
export async function pilot(request,env,model){
 const url=new URL(request.url),db=env.ADVISOR_AI_COUNTS;
 const headers={'cache-control':'private, no-store','x-robots-tag':'noindex','content-security-policy':"default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'"};
 if(!/^https:\/\/[a-f0-9]{8}\.jasservis-vibe\.pages\.dev$/.test(url.origin)||url.search||
    !request.headers.get('Cf-Access-Jwt-Assertion')||env.JS_ADVISOR_FREE_CONFIRMED!=='1'||
    env.JS_ADVISOR_AI_ENABLED!=='1'||!db?.prepare||!env.AI?.run)return new Response(null,{status:404});
 if(request.method==='GET')return new Response(page,{headers:{...headers,'content-type':'text/html;charset=utf-8'}});
 if(request.method!=='POST'||request.headers.get('origin')!==url.origin||
    request.headers.get('content-type')!=='application/json'||Number(request.headers.get('content-length')??99)>2)
   return new Response(null,{status:403});
 const raw=await request.text();
 if(!/^(?:0|[1-9]\d?)$/.test(raw))return new Response(null,{status:400});
 const i=Number(raw),[question,options,target]=cases[i];
 try{
 if(!i)await db.prepare('CREATE TABLE IF NOT EXISTS js_pilot_100_v1 (id INTEGER PRIMARY KEY, answer TEXT)').run();
 const lock=await db.prepare('INSERT OR IGNORE INTO js_pilot_100_v1 (id) VALUES (?)').bind(i).run();
 if(lock.meta.changes===1){
  const result=await env.AI.run(model,{messages:[{role:'user',content:promptFor(i)}],temperature:0,max_tokens:10});
  await db.prepare('UPDATE js_pilot_100_v1 SET answer=? WHERE id=?').bind(choice(result.response),i).run();
 }
 const letter=await db.prepare('SELECT answer FROM js_pilot_100_v1 WHERE id=?').bind(i).first('answer');
 return Response.json({question,actual:options['ABCDEFGH'.indexOf(letter)]??(letter==='X'?'X':'?'),expected:options[target]},{headers});
 }catch{return new Response(null,{status:503,headers})}
}
