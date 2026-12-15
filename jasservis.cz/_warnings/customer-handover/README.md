# Předání dokumentů a platnost hlasového asistenta

Pracovní zdrojový kód s místními zkouškami, bez nasazení. Složka zůstává mimo statický web. Neobsahuje skutečné dokumenty, přihlašovací údaje ani konfiguraci provozního prostředí. Stávající náhledy importu a aplikace se tímto krokem nemění.

## Rozšířená zkouška v odděleném prostředí

[Zkoušky obnovy a přenosu](LAB.md) zahrnují 340 místních případů včetně starších regresních zkoušek. Samostatně se ověřuje skládání částí PDF v prohlížeči. Nový zkušební vstup dovoluje pouze omezený náhled, zahájení a čtení po částech. Obnova z původních podepsaných kopií, potvrzování podkladů a ochrana pověření využívají místní náhrady služeb. Skutečné služby Cloudflare ani telefony nebyly při místním ověření použity. Postup a podmínky budoucí zkoušky na skutečné infrastruktuře jsou v [plánu zkoušek](PILOT.md).

## Starší zkouška obnovy a přerušení přenosu PDF 14. 12. 2026

[Postup samostatné zkoušky D1 a R2](LAB.md) popisuje oddělené prostředí se smyšlenými údaji. Jeho evidence změn není připojená k aplikaci. V původní regresní zkoušce předání je zapojena průběžná kontrola přenosu PDF. Z 235 místních testů tvoří 19 samostatný model obnovy a 216 se týká aplikace a souvisejících kontrol. Všech 235 prošlo v každém z deseti běhů. Při místním přerušení po 473 600 bajtech bylo možné ze zbytku souboru získat obsah první stránky. Skutečné D1, R2 ani telefony se tím neověřily.

## Původní obrazovky v místním regresním testu

1. Účetní má pro každou kombinaci zakázky a příjemce samostatnou kartu. Vybere předem schválené dokumenty a potvrdí kontrolu příjemce a vozu. Do převzetí může konkrétní nabídku odvolat. Po převzetí může vybrat důvod a na samostatné obrazovce odebrat přístup konkrétnímu příjemci. Opětovné předání vyžaduje nové oprávnění.
2. Zákazník uvidí po přihlášení a obnovení přehledu nové dokumenty nad dvěma dlaždicemi. Může přijmout jen některé. Tlačítko „Uložit do aplikace“ potvrdí převzetí na serveru. Nevytvoří místní kopii souboru.
3. DSP se zařadí do „Servisní knížky“, faktura nebo dobropis do „Faktur za opravy“. Na každé otevření i stažení PDF se vyžaduje platná relace a přijaté oprávnění k souboru. Stažené kopie nelze z aplikace na dálku odebrat.
4. Účetní po obnovení vidí čas převzetí. Ten nedokládá otevření PDF ani zaplacení. E-mail a SMS se neodesílají.
5. Samostatnou fakturu lze předat i bez DSP. Dodatečný záznam je další dokument stejné návštěvy. U služebního vozu může být příjemcem DSP jiný účet než u faktury.

## Rozhraní pro další vývoj

- schema.sql je určeno pro novou prázdnou databázi. Počítá s ověřenými účty, vozy, uzavřenými zakázkami a oprávněními. Identifikátory mají být neprůhledné řetězce o délce 1 až 128 znaků tvořené písmeny ASCII, číslicemi, pomlčkou či podtržítkem. Samotné VIN, číslo dokladu ani jméno oprávnění nezakládají.
- worker.mjs vyžaduje MODE synthetic-only, přesný původ APP_ORIGIN s HTTPS, DB, DOCUMENTS, RECOVERY, MANDATES a STOP_JOURNAL. Testovací sestavu poskytuje lab-portal.test-kit.mjs. Tento vstup neumí aktivovat účty ani obsluhovat účetní. Původní obsluha zůstala v legacy-fixture.mjs pro místní regresní testy s omezením hostitele. Nenasazovat ji jako alternativní vstup. Obě části používají pouze smyšlené údaje.
- session.mjs poskytuje interní funkci afterVerification pro vydání jedné aktivní relace po nezávislém ověření identity. Přihlášení zákazníka přes SMS provádí vlastní společnou transakci v activation.mjs. Obsluha stále potřebuje samostatné ověření. Pevná platnost je 30 dní pro zákazníka a pracovně 8 hodin pro obsluhu. Nová relace nahradí předchozí. Jde o omezení souběžných přihlášení, bez identifikace fyzického telefonu. blockLostDevice zablokuje zákaznický účet a odstraní relaci. Obnova po ztrátě bude vyžadovat ověření obsluhou.
- intake.mjs přijímá pouze již nezávisle zkontrolované PDF a ověřené příjemce z důvěryhodného serverového importu. Kontrola hlavičky PDF je pouze kontrolou formátu. Výsledek ze statického náhledu nesmí jít přímo do registerVerified. Klíč sourceKey musí rozlišit vydavatele, řadu, období, typ a původní doklad. Zápis do R2 a zápis do D1 nejsou společnou transakcí. Při chybě je potřeba dohledat případné nepřiřazené soubory.
- handover.mjs mění stav vybraných oprávnění jedné návštěvy a účtu společně. voiceStatus počítá 24 měsíců od poslední dokončené nezrušené návštěvy přiznané účtu a vozu. Cena, převzetí dokumentu ani přihlášení datum neposouvají. Poslední den platí celý podle pražského času. U 29. února se použije poslední den února. Karta zobrazuje datum a upozornění v posledních 30 dnech. Při platném nároku vede na hlasové ovládání české poradny.

## Hlasový asistent v samostatném náhledu

- grantVisitVoice je určeno pro interní předání dokončené zakázky po nezávislém ověření vztahu účtu k vozu. Ověřená obsluha zavolá tuto funkci samostatně, i při opravě bez DSP a bez ohledu na cenu. endVehicleVoice ukončí nároky daného účtu a auta v rámci provozovny. Starší zakázka ani zakázka ze dne ukončení je zpětně neobnoví. Oprávnění k dokladům se tím nemění. Obě operace zatím čekají na propojení se správou dílny.
- Pro izolovaný náhled připravit mimo repozitář čistou kopii statického výstupu bez interních podkladů. Příkaz `node prepare-voice.mjs <složka-kopie>` z této složky doplní klientský skript na konec české poradny v kopii. Běžné sestavení ani stávající náhledy skript nespouštějí. Použít vlastní chráněný původ mimo demo adresy. Na stejné HTTPS adrese musí obě cesty /predani/ a /predani/aktivace/ obsluhovat výhradně Worker a ostatní stránky statický výstup. Soukromé odpovědi nesmí přebírat statická mezipaměť. Do statické části nepatří žádná osobní data.
- Tlačítko na kartě předává dočasně ve fragmentu odkazu neprůhledné ID vozu. voice-client.js fragment odstraní a otevře stávající český dialog. Kontrola POST op=voice posílá pouze ID vozu a typ operace s aktuální relací. Server ověřuje nárok při otevření, před diktováním a čtením a během delší akce přibližně po 15 sekundách. Při ztrátě oprávnění nebo spojení se po zjištění změny hlas zastaví. Odepření hlasu neblokuje běžný textový formulář. Kontrola omezuje funkce rozhraní J&S. Nemůže omezit vlastní diktování telefonu ani jeho čtečku.
- Diktování má limit 60 sekund. Řidič může přepis zrušit, upravit a ručně potvrdit. Čtení viditelné odpovědi je na vyžádání, lze je zastavit. Hlasové API může využít zpracování mimo zařízení. Přístup k mikrofonu, češtinu, přehrávání i chování po změně telefonu a skončení platnosti je nutné ověřit na skutečných zařízeních.

## Aktivace a obnovení

Účetní vystaví kartičku u zakázky po kontrole příjemce a ověřeného telefonu. Je zapotřebí předem založený účet s řádkem js_activation v příslušné provozovně. contact_ref je interní odkaz na ověřený kontakt. Zákaznický formulář telefonní číslo nepřijímá. Kartička je pro účet, sama žádná práva k dokumentům ani hlasu nepřiděluje.

Náhodný kód má 20 znaků, platí 7 dní a lze ho opsat. QR odkaz používá fragment, který formulář po načtení odstraní. Až po žádosti zákazníka volá server neveřejný adaptér SMS.send({contact,code}), který musí potvrdit úspěch hodnotou true. V repozitáři je pouze místní náhrada pro testy. Do izolovaného prostředí bude nutné nastavit samostatné náhodné tajemství OTP_SECRET o délce alespoň 32 znaků mimo zdrojové soubory. Bez adaptéru a tajemství nelze aktivaci dokončit.

Šestimístný kód platí nejvýše 5 minut a nejdéle do konce platnosti kartičky nebo možnosti obnovy. Pro jednu kartičku se sčítají chybná zadání platných výzev i po žádosti o další SMS. Pátá chyba zneplatní kartičku. Při obnově na stávajícím zařízení se počítá pět pokusů pro konkrétní výzvu. Další žádost lze podat po minutě, nejvýše čtyři odeslání za půlhodinové okno na účet. Výzva patří prohlížeči, který si ji vyžádal. Při správném kódu společná transakce spotřebuje výzvu a kartičku a nahradí předchozí přihlášení. Po 30 dnech je třeba nové SMS ověření. Samostatný údaj pro opětovné vyžádání SMS platí pracovně 180 dní od potvrzení. Sám nepovolí čtení dokladů. Po jeho ztrátě je třeba ověřit identitu v servisu a získat novou kartičku. Změna kontaktu nebo nahlášená ztráta telefonu ruší i rozpracovanou aktivaci.

## Místní zkoušky 14. 12. 2026

- `node --test handover.test.mjs` s Node 24 a paměťovou SQLite. Po rozšíření prošlo všech 67 případů v deseti po sobě jdoucích bězích. Adaptér simuluje rozhraní D1 a úložiště v paměti. Souběh se zkoušel v jednom procesu. Provoz ve více lokalitách Cloudflare zbývá ověřit.
- `python browser-check.py` pro izolované místní Chromium s Pythonem, websockets, numpy, libzbar, OpenSSL a Node 24. Volitelný argument je cesta ke statické kopii webu. Zkouška proběhla přes místní Qt WebEngine s Chromium 83. Používá čtyři výslovně fiktivní vzory ze sprava-ukazka/import/vzory. Testovací server preview-fixture.mjs ani žádnou část testovacího prostředí nenasazovat.
- Prošel výběr dokladů, dekódování kresby QR, přihlášení přes simulovanou SMS, převzetí, kontrola totožnosti obsahu obou PDF prostřednictvím odkazů a přihlášené relace, zobrazení stavu účetní a kontrola šířky karty při 320, 360, 414 a 1280 bodech.
- Ve stejné poradně prošlo 11 vybraných dotazů včetně požáru v tunelu, filmu, olejničky, dvou míst defektu a táhnutí vozu. Ověřeny také tři další formulace defektu. Hlasové rozhraní dostalo simulovaný český přepis, test kontroluje mimo jiné úpravu, zrušení, zamítnutý mikrofon, ruční odeslání, zahájení a zastavení čtení, zrušení oprávnění během diktování a další použití textu.
- Zkouška zachytila obecnou odpověď na hlášení defektu na dálnici. V přípravě oddělené kopie se doplňuje samostatné pravidlo pro tuto situaci a kompatibilita se starším prohlížečem. Změna zatím není v běžném webu. Podklady pro postup jsou [BESIP](https://besip.gov.cz/getattachment/Tematicke-stranky/Dopravni-vychova-deti/Mladez/Dopravni-vychova-pro-stredni-skoly/Vyukovy_material.pdf?lang=cs-CZ) a [Policie ČR](https://policie.gov.cz/stredocesky-kraj/ledovka-pokryla-silnice-jak-minimalizovat-rizika-a-kdy-pripadne-volat-policii).
- Zbývá skutečné doručování SMS, fyzické načtení vytištěné kartičky, mikrofon a poslech na Motorole a iPhonu, cloudové služby a prověrka zabezpečení v cílovém prostředí.

## Rozšířené zkoušky 14. 12. 2026

Poslední dva průchody celým scénářem v místním prohlížeči prošly. Během vývoje se jeden předchozí běh přerušil při komunikaci s testovacím prohlížečem. Opakování proběhla po úpravě udržování testovacího spojení.

- Při výpadku spojení během diktování se dříve ztratila rozepsaná věta. Rozhraní teď zachová přepis v otevřeném políčku bez automatického odeslání. Tlačítko Zrušit nadále vrací původní text. Ověřeno i odmítnutí opožděného přepisu a opožděného povolení mikrofonu.
- Rychlé zavření a otevření poradny někdy zrušilo nové ověření hlasu. Zpožděná událost zavření již nemaže stav nově otevřeného okna. Přidány zkoušky změny dotazu při čtení, režimu jen s diktováním, jen s předčítáním i bez obou funkcí.
- Obnova přihlášení na původním telefonu dříve zneplatnila čerstvě vystavenou kartičku pro nový telefon. Databáze nyní rozlišuje druh výzvy (challenge_kind). Obnova přes SMS zachová novou kartičku. Úspěšná aktivace přes kartičku odhlásí předchozí relaci. Zkoušky používají novou prázdnou databázi, případný starší náhled by potřeboval doplnění sloupce a zrušení rozpracovaných výzev.
- Další zkoušky pokrývají oddělení dokladů a hlasu dvou vozů, postupné převzetí faktury a DSP, současný pokus o převzetí a odvolání, storno zakázky, výpadek úložiště, odhlášení a konec přihlášení účetní.
- Samostatná kontrola importu ověřila 17 kombinací údajů včetně chybného VIN, příjemce, data, částky a stavu km a 4 záměny druhů souboru. Čtení čtyř ukázkových PDF proběhlo v Node, porovnání polí a XML v prohlížeči. Některé odchylky se simulovaly v paměti až po načtení. Ověření předání stále začíná již schválenou zakázkou. Propojení s účetnictvím a originály ostatních značek zůstává k ověření.

## Přerušení přihlášení a předání dokumentů

V tomto kole přibylo 19 případů. V místním prohlížeči prošly i tři opakované průchody s návratem k SMS.

- Ve stejném prohlížeči lze po návratu zadat dosud platný SMS kód. Opětovné načtení kartičky samo další zprávu neobjedná. Testy pokrývají také vyčerpání pokusů, vypršení kódu a opožděné potvrzení odeslání při zablokování telefonu nebo novější žádosti.
- Při pomalém načítání PDF proběhne před vydáním odpovědi druhá kontrola oprávnění. Přístup zastavilo odhlášení, nahlášení ztráty telefonu, konec relace, odvolání dokladu i aktivace jiného telefonu. Již vydané kopie tím nelze odvolat.
- Při 50 souběžných pokusech o stejný doklad proběhl jediný zápis do úložiště. Před spuštěním na existující databázi je třeba přidat tabulku `js_import_pending` podle `schema.sql`. Každý zdrojový doklad musí mít stabilní jedinečný klíč i při opakovaném importu.
- Po potvrzeném neuložení lze pokus zopakovat. Při výpadku ověřte, zda se zápis dokončil. Dokončená transakce už obsahuje jeden doklad a přidělená oprávnění. Dokud je rezervace otevřená, další import téhož dokladu je blokován. Před ručním uvolněním rezervace ověřte ukončení původní operace, stav dokladu, jeho oprávnění a přesný soubor v úložišti. Pro tuto kontrolu zatím chybí obslužná obrazovka.

## Prodej vozu a kontrola otevřeného přehledu 14. 12. 2026

Přibylo 13 případů. V prvním průchodu nových testů se projevilo pět chyb. Po opravách prošlo všech 67 případů desetkrát za sebou.

- Funkce endVehicleVoice ukládá datum ukončení pro danou kombinaci účtu, vozu a dílny, i pokud ještě nebyl přidělen hlas a existuje pouze vazba z dokladu. Obsluha musí po ověření vztahu zvlášť zkontrolovat výsledek recorded. Za zakázku ze dne ukončení nebo starší nelze hlas zpětně povolit. Jiný účet a jiné auto nejsou dotčeny. Při prodeji se původní dokumenty nepředávají automaticky kupujícímu.
- Stávající databáze by před přechodem potřebovala tabulku js_voice_cutoff a trigger js_reset_person. Změna role či provozovny a zablokování účtu ruší i rozpracované ověření. Starší ukončení uložená v js_voice_visit zůstávají platná.
- Přehled ověřuje stav účtu a dokladů před sestavením i po něm. Na klientovi se při skrytí stránky přehled zakryje a při návratu se ověří jeho aktuálnost. Během zobrazení se kontrola vyžádá každých 20 sekund. Při neúspěchu je nutné načíst přehled znovu. Kontrola nemá vliv na již stažená PDF. Vyžaduje funkční JavaScript a běžící prohlížeč. Před nasazením ověřit náklady a odezvu s větší frontou účetní.
- Při souběhu staré registrace s načtením QR původní zkouška mohla stisknout obnovu namísto aktivace. Reprodukováno třikrát. Po načtení platně formátovaného QR už obnova nekonkuruje nové kartičce. Test kontroluje také skutečně odeslaný typ žádosti.
- Po úpravě prošly dva celé průchody místním prohlížečem a samostatná série 35 načtení QR se starou registrací až po žádost o simulovanou SMS. Série používala dočasný testovací přípravek se samostatně resetovanými limity. V celé zkoušce byly události skrytí a návratu stránky i výpadek spojení simulované. Odvolání faktury ověřil skutečný časovač v místním prohlížeči.

## Kartička a odebrání přístupu po převzetí 14. 12. 2026

- Nová sada se spouští příkazem `node --test *.test.mjs`. Vedle 67 původních zkoušek přibylo 13 zkoušek v access.test.mjs. V deseti závěrečných bězích prošlo všech 80 případů, bez vynechaných testů.
- Pátá chyba kartičky ruší možnost vyžádat další SMS s danou kartičkou. Nefunkční kartička nezablokuje účet, původní přihlášení ani obnovu telefonu. Počítadlo se obnoví až při vydání nové kartičky. Při opětovné žádosti se zneplatněnou kartičkou se zobrazuje stejná obecná odpověď jako u neznámého kódu. Zvláštní SMS po třetí chybě zatím není zavedena.
- Po převzetí dokumentu vybere obsluha důvod odebrání. Server vystaví potvrzení na pět minut vázané na přihlášení obsluhy, příjemce, důvod, vůz a konkrétní doklad. Zpět bez odebrání nemění žádná práva. Po potvrzení vznikne v js_revocation jeden záznam s časem, obsluhou, provozovnou, dokladem, příjemcem, oprávněním a důvodem. Trigger odebere toto jedno oprávnění ve stejném zápisu. Chyba zápisu znamená, že přístup zůstává aktivní a obsluha musí výsledek ověřit. Evidence otevření souborů a postup řešení incidentů zůstávají samostatným úkolem.
- Zrušení přístupu nemění fakturu, nepřiděluje doklad novému účtu a nemaže již stažené soubory. Kontrola proběhla i se dvěma příjemci stejného PDF, souběžným potvrzením, přerušením načítání a simulovaným selháním evidence.
- Všechny testy používají novou prázdnou databázi. Při přechodu ze staršího náhledu doplnit sloupec js_activation.card_attempts, tabulku js_revocation a trigger js_apply_revocation podle schema.sql. U starých rozpracovaných aktivací nelze z údajů poslední SMS zjistit celkový počet chyb. Před případným přechodem je nutné rozhodnout o jejich ukončení a opětovném vydání.

## Příjemce, předání a evidence událostí 14. 12. 2026

Pracovní schéma pro novou prázdnou databázi. Místní sada `node --test *.test.mjs` v této etapě obsahovala 97 případů. Všech 97 prošlo v každém z deseti běhů. Předchozí počty v textu jsou výsledky dřívějších etap.

### Kdo smí převzít doklad

- `js_vehicle_role` eviduje provozovnu, vozidlo, účet, zastupovaný subjekt, roli a začátek i případný konec vztahu včetně krajních dnů. Pro každou roli se zvlášť potvrzuje oprávnění k fakturám a servisním záznamům. Samotnému řidiči nelze povolit faktury. Skončení vztahu k vozu po dni servisu samo o sobě neodebere historickou fakturu. Odebrání konkrétního oprávnění zůstává samostatnou operací.
- `js_source_review` vyžaduje údaje od důvěryhodné kontroly zdroje, včetně data vystavení, správné návštěvy, typu, schválení, otisku SHA-256 originálu a u finančních dokladů interního identifikátoru odběratele. Nezískávat tyto hodnoty z volby příjemce ve formuláři. Fiktivní přípravek je dodává předem. Napojení na mPohodu a erWin včetně ověření vztahu mezi subjektem a účtem zatím chybí.
- `js_eligible` porovnává datum dokončení návštěvy s rozsahem vztahu a odběratele s oprávněním. Při pozdějším vystavení faktury nerozhoduje aktuální majitel. Datum vystavení před návštěvou nebo po dnešním dni vyvolá kontrolu. U záloh, časově překrývajících se vztahů, přepisu ve stejný den a dobropisů je nutné upřesnit provozní postup.
- Při neshodě před uložením souboru se v `js_import_hold` eviduje jen položka pro účetní. Původní PDF zůstává u zdroje. Opravený import se stejným klíčem a zakázkou odstraní položku po úspěšném zápisu. Chybí editor podkladů a uzavření nepoužitých položek. Při změně podmínek až během nahrávání zůstává nejasný zápis v `js_import_pending` k samostatnému dořešení.

### Výsledek předání

- Každý formulář předání má vlastní náhodný identifikátor. Jedna položka `js_delivery` představuje jednu zakázku, jednoho příjemce a přesný výběr oprávnění. Opakování téhož požadavku se stejným klíčem dřívější předání neobnoví ani nerozšíří. Odlišný výběr se stejným klíčem je konflikt. Stav se dotazuje přes POST s operací delivery a identifikátorem request, pod přihlášením téže obsluhy a provozovny.
- V kartě prohlížeče účetní se při odesílání dočasně ukládá jen identifikátor pokusu. Ztracenou odpověď řeší kontrola výsledku a načtení aktuálního seznamu. Pokud výsledek nelze dohledat, obsluha znovu načte přehled a zkontroluje stav. Automatické opakování předání se neprovádí. V místním prohlížeči se simulovala ztráta odpovědi po zápisu a deset sekund nedostupnosti kontroly stavu.
- `js_notice` má vlastní stav. Zprávy jsou vypnuté. Přijetí dokumentu se tím nemění. Stav unknown je rezerva pro nejistý výsledek budoucí brány. Zkouška nastavuje tento stav přímo, bez odesílání zpráv.
- `js_event` zachycuje předání, přijetí, odvolání nabídky, odebrání přístupu, blokaci kartičky a povolení vydat PDF k zobrazení nebo stažení. U PDF není prokázáno dokončení přenosu, přečtení ani úhrada. Evidence v téže databázi není nezávislým neměnným archivem. Chybí pravidla uchování, oddělená kontrola a ochrana před zásahy správců.
- Při případném převodu starších dat je potřeba připravit a ověřit samostatnou migraci. Staré vztahy ani oprávnění nelze doplnit z VIN nebo zvoleného příjemce. Ověřit i dostupnost použitých funkcí SQL, transakce, výkonnost a zotavení v oddělené D1 a R2.

## Převod, opravný doklad a obnova přehledu 14. 12. 2026

Následující změny doplňují předchozí etapu. Celkem 111 místních testů včetně 14 nových, deset běhů bez chyby. Zkoušky používají fiktivní účty, místní SQLite a simulátory. Schéma je stále jen pro prázdnou databázi.

- Dva různé subjekty s rolí vlastníka ve stejné provozovně u téhož vozu v den dokončení služby zastaví automatické přiřazení. Při dodatečném zjištění překryvu se dotčené oprávnění skryje a účetní uvidí upozornění. Při příjmu údajů o prodeji v den servisu je nutné evidovat oba vlastníky včetně dne převodu. Bez tohoto údaje překryv nezjistíme. Časy servisu a přepisu ze samotného data nelze odvodit.
- Interní funkce `attestTransfer` vyžaduje ověření proti zakázkovému listu, konkrétní roli, subjekt, účet a údaje souboru včetně otisku. Zaznamená pracovníka a čas potvrzení. Nemůže obejít pravidla role ani nesoulad odběratele na faktuře. Následuje opakování importu u dosud nezařazeného dokumentu. U dříve převzatého dokumentu může potvrzení obnovit dostupnost již existujícího oprávnění. Potvrzovat výhradně z důvěryhodného zdroje, po vyjasnění všech vztahů. Chybí napojení příjmu a samostatná obrazovka potvrzení.
- U dobropisu požadujeme ověřený odkaz `original_source` na jednu původní fakturu stejné návštěvy a stejného odběratele. Datum opravy dokladu nesmí předcházet vystavení faktury. Konzervativně vyžadujeme, aby tentýž účet fakturu už převzal. Vazba vede na konkrétní oprávnění. Při jeho odebrání zmizí i navázaný dobropis. Změna majitele sama o sobě staré oprávnění neruší. Načtení odkazu ze zdroje, doklady k více fakturám a výjimky pro změny zastoupení firmy nejsou hotové.
- Po novém přihlášení účetní se údaje o předaných dokladech včetně času a jména obsluhy získají z databáze. Jméno pochází z aktuálního profilu pracovníka. Nový požadavek nemůže zopakovat nabídku stejného oprávnění. Formulář či výběr, který se nikdy nedostal na server, se na druhém zařízení neobnovuje.
- `notice.mjs` je interní prototyp pro samostatné zkoušky. Zprávy jsou ve výchozím stavu vypnuté. Fronta používá jeden náhodný identifikátor zprávy pro celé předání. Před odesláním znovu prověří příjemce, verzi kontaktu a čekající doklady. Při převzetí práce zapíše stav unknown ještě před voláním brány, proto ani pád těsně před voláním nepovolí opakované odeslání. V takovém případě může zpráva chybět. Zjištění výsledku probíhá jen dotazem na stav podle stejného identifikátoru. Stav submitted znamená přijetí bránou, confirmed potvrzené doručení, failed jednoznačný neúspěch. Neexistuje automatické opakování ani tlačítko pro ruční odeslání. Před zapojením vyřešit ověřování odpovědí, dohledání nejasných pokusů, pravidla pro nové odeslání a smlouvu s konkrétní bránou.
- Pro audit připravit nezávislé úložiště s oddělenými oprávněními, kontrolou úplnosti exportu po pořadových číslech událostí a zkouškou obnovy. Určit dobu uchování a schválit rozsah záznamů. Export ani ochrana proti změně správcem nejsou v této verzi zavedené.

## Kontrola změny vlastníka v den servisu 14. 12. 2026

Tato etapa doplňuje předchozí kontrolu překryvu. V předchozím stavu mohl projít DSP pro kupujícího, pokud pracovník ukončil vztah prodávajícího již předchozí den a nový vztah začal dnem servisu. Pořadí událostí přitom neznáme.

- V rámci provozovny a vozu se posuzuje překryv různých vlastníků, první den vztahu nového vlastníka s dřívějším odlišným vlastníkem i po mezeře v datech a samostatný záznam o převodu v `js_transfer_day`. Záznam musí dodat ověřený zdroj. Bez historie i bez hlášení nelze z jediného záznamu vyvodit, že vůz změnil majitele.
- Serverový import při nesouladu uloží k položce k dořešení také otisk, druh souboru a zamýšlené účty. Funkce `prepareTransfer` má dostat nezávislé ověřené údaje zakázky. V testu je dodává simulátor. Nemá veřejné rozhraní. Vytvoří samostatný případ pro konkrétní kombinaci dokladu, zakázky, vozu, role, účtu a subjektu. Obsahuje i údaje vlastníků rozhodné pro den servisu. Převod v pozdějším období nemá zrušit historický přístup.
- V přehledu „Čeká na kontrolu“ se dostupná kontrola otevře tlačítkem „Ověřit podle zakázkového listu“. Účetní porovná údaje s originálem, opíše číslo a zaškrtne potvrzení. Opis je pomůcka proti omylu. Oprávnění musí plynout z nezávislých podkladů. Při neshodě se vrátí bez potvrzení a předá podklady k opravě. Úprava příjemce přímo ve formuláři není povolena.
- Formulář platí pět minut od otevření ve stejné relaci. Při zápisu se opět ověřuje případ, aktivní přihlášení a provozovna. Rozhodnutí a událost `transfer_checked` se zapíší společně pouze jednou. Při chybě evidence se potvrzení neuloží. Po potvrzení je třeba v důvěryhodném importu znovu prověřit celý soubor a všechny příjemce. Až po úspěšném importu lze samostatně stisknout „Předat vybrané dokumenty“.
- Již vydaný doklad s dodatečně zjištěným převodem zobrazí varování a zůstane bez tlačítka pro předimportní kontrolu. V této starší etapě ještě mohla interní funkce `attestTransfer` obnovit historické oprávnění. Následující změna tuto cestu uzavřela. Zákaznickému ani účetnímu formuláři tuto funkci nevystavovat. Před pilotem vyřešit samostatné posouzení dřívějšího předání a skutečnou správu oprávnění.
- Soubor `transfer.test.mjs` přidává 14 případů. V prohlížeči se navíc zkouší návrat bez potvrzení, opětovné otevření a potvrzení při šířce 320 bodů. Vše probíhá lokálně se zkušebními daty. Počet testů v celé sadě je 125. Vyžaduje se nově vytvořená testovací databáze. Pro starší data není připraven migrační postup.

## První příjem, obnova přístupu a uzavření případu 14. 12. 2026

Pracovní schéma pro prázdnou databázi, bez konfigurace služeb. K historické sadě přibylo 19 testů v `casework.test.mjs`, celkem 144. Předchozí sady s již evidovanými návštěvami používají ve zkušební přípravě zadaný stav příjmu. Samostatně zkoušíme nově vytvořenou návštěvu bez vyplněného stavu.

### Jak postupuje příjem a účetní

1. První nezrušená návštěva v rámci vozidla a provozovny vytvoří povinnou položku příjmu. Pracovník zvolí stav podle podkladů. Čerstvý převod i nejistota vyžadují kontrolu první zakázky, i když se dokončí později. Doložený den převodu je volitelný jen u čerstvého převodu. Přesný čas se nedopočítává. Při chybě v příjmu je nutná oprava u zdroje, formulář již uloženou odpověď nepřepisuje.
2. Pokud převod zpochybní oprávnění k již zařazenému souboru, uložení blokace v `js_frozen` chrání přístup i po prostém odstranění data převodu. Předimportní potvrzení nelze použít na uložený dokument. Ke konkrétní blokaci musí být připravené ověřené podklady `prepareTransfer`. Při nesouladu odběratele nebo chybějících podkladech obnova není dostupná.
3. Pracovník navrhne obnovení s důvodem. Rozhodnout může jiný přihlášený účet ze stejné dílny s výslovným oprávněním `js_supervisor`. Úkon vyžaduje kontrolu čísla zakázky a příjemce. Aplikace znovu ověří oprávnění i při zápisu. V testu vyžadujeme druhou osobu i pro pouhou nabídku. Dříve nepřevzaté dokumenty po schválení dále čekají na převzetí. Kontrola odlišných účtů vyžaduje v provozu skutečně osobní přihlášení každého pracovníka.
4. V části „Chybné dokumenty a trvalé uzavření“ obsluha zvolí soubor a příjemce, vybere důvod, doplní stručnou poznámku bez osobních údajů, opíše číslo zakázky a potvrdí. Tato akce je odlišná od běžného odvolání nabídky a odebrání přístupu. Záznam `js_file_stop` je vázaný na provozovnu, účet a SHA-256 přesných bajtů. Zablokuje shodné kopie i pod jiným klíčem. Jiný otisk nevytváří automatické oprávnění. Původní účetní doklad zůstává u zdroje. Přehled obsluhy zobrazuje deset posledních uzavření.
5. Oprávněného jiného příjemce lze po opravě chybného přiřazení doplnit k již uloženému souboru prostřednictvím interní funkce `correctRecipient` s novým ověřením podkladů. Následuje samostatná nabídka. Bez opětovné kontroly nelze soubor přeposlat. Dříve stažené kopie tím nejsou dotčeny.

### Zástupci odběratele

- Ověřená firma `js_company` má samostatná oprávnění `js_mandate`. U oprávnění k finančním dokladům se při každém čtení kontroluje aktivní pověření. Jeho ukončení musí zaznamenat důvěryhodný zdroj. Samotné ukončení vlastnictví auta nemá efekt ukončení zastupování.
- Nový zástupce potřebuje navíc samostatné schválení `js_credit_delegate` konkrétního dobropisu včetně otisku a odkazu na dříve převzatou fakturu. Sporný převod, neplatná původní faktura nebo jiný odběratel tuto cestu zastaví. Zástupci se automaticky nezobrazí faktura jeho předchůdce. Napojení skutečných mandátů a zdrojových identifikátorů na účetní evidenci chybí.
- Ověření proběhlo jen se simulovanými účty a soubory. Před pilotem otestovat oddělení účtů pracovníků, životní cyklus rolí, opravy nejasných případů a obnovu všech evidencí včetně blokací. Zkouška běžných databázových zákazů nechrání před návratem celé databáze do staršího stavu. Nezávislé uchování uzavření a kontrola při obnově zůstávají otevřené.

## Nový export a návrat ke starší záloze 14. 12. 2026

### Rozpoznání dokladu

- Pro faktury a dobropisy musí interní import přiřadit ověřený účetní klíč přes `bindFiscalIdentity`. V náhledu ho tvoří vydavatel, účetní agenda, účetní období, účetní řada, číslo a druh dokladu. Vstupy mají stabilní zápis podle zdroje, okrajové mezery se odstraní a písmena ASCII převedou na velká. Nuly a oddělovače zůstávají. Pravidla je nutné ověřit na skutečném exportu a při přechodu mezi účetními roky. Při chybě zastavit předání a předat práci účetní ke kontrole.
- Jeden účetní klíč v provozovně odpovídá jedinému místnímu zdroji. Jiný druh dokladu má vlastní klíč. Shoda klíče neopravňuje ke stažení. Nadále se kontroluje přesný otisk PDF, příjemce, role, zakázka a u dobropisu také původní faktura. Nový export se nesmí automaticky zapsat přes již ověřené PDF. Změnu verze je nutné posoudit samostatně.
- Trvalé uzavření teď pro danou provozovnu a účet chrání shodný soubor, stejný místní zdroj a existuje-li ověřená účetní vazba, také nové exporty stejného dokladu i po změně místního ID při obnově. U nepřiřazené položky a DSP bez účetního klíče je jistá pouze shoda souboru nebo zdroje. Při současné změně obou údajů nelze totožnost odvodit. Všechny testovací klíče jsou umělé.

### Obnova v izolaci

1. Zastavit všechny přístupy včetně interních importů, úloh na pozadí a odesílání zpráv. Mimo obnovovanou databázi přepnout kontrolní evidenci do údržby ještě před výměnou dat. Chybějící evidenci nikdy nevytvářet podle vrácené zálohy.
2. Pracovní server ověřuje obsah trvalých zákazů proti nezávislé poslední verzi před vyřízením požadavku a znovu před odpovědí. Nové uzavření rezervuje verzi před změnou v SQL. Výpadek při nepotvrzeném zápisu ponechá provoz pozastavený. Neúplný zápis vyžaduje samostatné doložení výsledku. Zámek neuvolňovat pouhým čekáním.
3. Pouze při údržbě spustit interní `reconcileStops`. Doplní chybějící zákazy z kontrolované kopie, spustí související blokace příjemců a zároveň zneplatní přihlášení, kartičky, probíhající ověření a klíče obnovy. Při rozporu v obsahu záznamů se oprava zastaví. Chyba zápisu celé dávky vyžaduje dořešení mimo provoz. Žádné tlačítko zákazníka ani účetní tento režim neovládá.
4. Výsledek opravy sám službu neotevře. Nezávisle zkontrolovat další změny od pořízení zálohy, zejména blokace účtů a telefonů, běžná odvolání oprávnění, převody, kontakty, role, soubory a frontu upozornění. Pak teprve povolit nová přihlášení.

### Co zůstává otevřené

Simulace v `fixture.test-kit.mjs` drží poslední verzi a kopii zákazů jen v paměti mimo testovací SQLite. Ověřuje postup při návratu databáze, neposkytuje trvalou zálohu po vypnutí procesu. Záloha se shodným seznamem trvalých zákazů nemusí mít aktuální ostatní oprávnění, proto je při každé plánované obnově nutný režim údržby. Ochrana neřeší současný návrat obou evidencí, zásah správce ani již vydané kopie. Porovnání celého seznamu na každý požadavek je jen pro malý test. Před pilotem doplnit trvalé oddělené úložiště se správou přístupů, identifikaci konkrétní databáze i po obnově, řízení zápisů, ochranu poznámek, řešení přerušeného zápisu, kontrolu všech oprávnění, testy souběhu a bezpečný postup přechodu ze staršího schématu.

## Oddělený návrh k ověření po verzi se 160 testy

Tato větev není určena k nasazení. Platí pro novou prázdnou testovací databázi. Otisk omezení má nový formát. Starou evidenci nelze zahodit a vyrobit novou podle obsahu obnovené databáze. Pro přechod bude nutné bezpečně převést a ověřit nezávislou evidenci mimo aplikaci.

- Ztrátu telefonu zpracovává interní volání `blockLostDevice(db,personId,journal)` s oddělenou evidencí. Záznam se vztahuje na registraci a blokuje celý účet. Nejde o identifikaci konkrétního hardwaru. Ověření identity při nahlášení ztráty i pozdější vydání nové registrace po ověření servisem zůstávají samostatným úkolem. Nulování disabled_at mimo ověřený proces není podporované. Pokud se nepodaří zapsat omezení do obou evidencí, vyžaduje případ ruční kontrolu.
- Pro původní příjem bez uvedeného převodu lze zapsat jednu doplňující námitku. Původní rozhodnutí zůstane v historii. Předání celé zakázky se pozastaví. Jiný oprávněný vedoucí potvrdí, že údaje o převodu nejsou jisté. Tato akce sama nevydá žádný doklad. Je nutné samostatně ověřit podklady a oprávnění každého příjemce dosavadním postupem. Bez vedoucího zůstává žádost pozastavená.
- Při údržbě lze doplnit chybějící trvalé zákazy, pozastavení prvního příjmu i blokace telefonu. Kontrolují se konkrétní záznamy. V tomto návrhu se automaticky nedoplňují všechna odvolání práv, převody, kontakty ani role. Zastavit ostatní zápisy i odesílání a zkontrolovat změny mimo obnovenou databázi.
- Pro přerušené trvalé uzavření dokladu existuje interní `repairInterruptedStop`. Vyžaduje už předem uložený záměr uzavření, číslo incidentu a shodu údajů včetně čísla zakázky, příjemce, původního pracovníka, času, důvodu, klíče a otisku. Identitu jiného vedoucího musí kromě ověření aktuální role a relace potvrdit nezávislá služba pro daný případ. V testu je nahrazená funkcí. Načíst pouze předem ověřené podklady mimo zákaznický formulář. Neznámý přebytečný záznam v databázi ani rozporný údaj se automaticky nepřejímá a nemaže. Simulátor zaznamená zásah. Po doplnění zůstane údržba aktivní. Není zavedeno dorovnání přerušeného zápisu ztráty telefonu nebo námitky k příjmu.
- `bindInvoiceExtract` kontroluje strukturovaná pole již nezávisle ověřené faktury nebo dobropisu a vazbu na zdroj. Data předává důvěryhodný importér. Jde o výběr polí z ISDOC 6.0.2 podle https://isdoc.cz/6.0.2/doc-cs/isdoc-invoice-6_0_2_xsd.html . Chybí čtení originálů, validace XML, kontrola podpisu a nezávislé propojení účtu s odběratelem. U jiných typů nebo více odkazů na opravované faktury následuje ruční kontrola. Účetní období ani řada se neodvozují pouze z data vystavení. Při změně agendy je třeba dohledat také dřívější identitu dokladu.

### Ověření oddělené verze 14. 12. 2026

Na výchozí verzi e3c8dbc prošlo místně 198 zkoušek. Při dorovnání přerušeného uzavření chybělo porovnání provozovny v podkladu a poznámky se samostatně uloženým záměrem. Po opravě musí obě hodnoty přesně souhlasit. Původní kontrola totožnosti a oprávnění vedoucího zůstala zachována.

Po doplnění sedmi případů prošlo všech 205 testů v každém z deseti běhů příkazu `node --test *.test.mjs` v Node 24 se SQLite. Zahrnují také výpadek po rezervaci před prvním zápisem, ztrátu odpovědi po uzavření, obnovu ze souboru SQLite, oddělené obnovení faktury a předání DSP po námitce k příjmu. Při blokaci účtu během získávání PDF, před vydáním odpovědi, se v obou režimech čtení ukončilo bez předání dat. Zastavení již zahájeného přenosu se tím neprokazuje.

Průchod `browser-check.py` v Qt WebEngine (Chromium 83) s fiktivními daty zahrnuje i zpochybnění prvního příjmu po dřívějším schválení přístupu. Potvrzení vedoucím samo nestačí. K obnovení došlo teprve po nové kontrole dokladu a druhém schválení. SMS a hlas jsou simulované. Místní zkoušky nenahrazují kontrolu na telefonech ani v D1 a R2. Oddělená evidence je stále v paměti. Ponechat mimo produkci a bez skutečných údajů.

## Před zapojením

Doplnit správu identit a organizací, propojení s poskytovatelem SMS, omezení provozu na vstupu, audit vystavení kartiček, obnovu po ztrátě, přiřazení a ukončování oprávnění při prodeji vozu, kontrolu originálů mPohoda a erWin na serveru a napojení importu. Doplnit odesílání oznámení, správu evidence přístupů, stránkování větších seznamů, správu opravných dokladů, zálohování a dobu uchování. Poté sestavit společný chráněný náhled, ověřit předání s fiktivními daty včetně souběžných požadavků, oprávnění a obnovení relace. Před nasazením provést bezpečnostní kontrolu a posoudit nakládání s osobními údaji. Do té doby nepoužívat se skutečnými doklady.
