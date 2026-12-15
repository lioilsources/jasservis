# J&S SERVIS – oddělená zkouška obnovy D1 a R2

Tato složka patří mimo statický web. Vstup do laboratorní zkoušky je oddělený od aplikace pro předání dokladů. Žádné skutečné osoby, importy, SMS, zákaznická PDF ani oprávnění k produkci. Provoz na Cloudflare zatím nebyl ověřen.

## Co se spouští místně

- `node --test *.test.mjs` zahrnuje SQLite, místní náhradu objektového úložiště, podpisy Ed25519 a zkoušky přenosu. V `lab.test.mjs` se jedna obnova provádí ze skutečného souboru starší kopie SQLite.
- `node slow-pdf-check.mjs` vytvoří v paměti 2 MiB ukázkového PDF, použije místní HTTP na 127.0.0.1, zdroj omezený na 50 KiB/s a po deseti sekundách zablokuje účet. Volitelný první argument je nová prázdná složka pro uložení vzoru a nedokončené kopie. První stránka záměrně obsahuje čitelný testovací text. Neúplný soubor může čtečka opravit.
- `python browser-check.py` prochází samostatný místní pracovní náhled předání dokumentů. Simuluje SMS i hlas.

## Jak připravit zkoušku na Cloudflare

1. V odděleném testovacím prostředí vyhradit dvě nové prázdné D1 a nový soukromý R2 bucket bez r2.dev a veřejné domény. Ověřit identifikátory a oddělení od produkce. Na A a B použít pouze `lab.sql`. Číselný limit 20 událostí je záměrný pro malou zkoušku.
2. Vyhodnotit návrh `r2-lock.lab.example.json`. Sedm dní je příklad pro smyšlené údaje. Zámek před uplynutím doby brání přepsání a mazání chráněných objektů. Správce pravidel může konfiguraci změnit. Pracovní služba proto nesmí mít správu pravidel. Konfigurace sady pravidel může nahradit předchozí pravidla. Nepoužít na existujícím úložišti. Před zkouškou ověřit účinnost pravidla na samostatném zkušebním objektu s danou předponou.
3. Pro soukromý Worker vyjít z `wrangler.lab.example.toml`, doplnit dvě různá zkušební ID a název vyhrazeného bucketu. Po kontrole nastavit LAB_MODE na `synthetic-only`. Veřejné URL, náhledy, vlastní domény, časovače i běžná obsluha HTTP zůstávají vypnuté. Vystavit pouze interní vazbu na službu. Z oprávněného interního testovacího Workeru zavolat jednou `await env.RECOVERY_LAB.runSyntheticRecovery()`. Druhý pokus nad obsazenými databázemi se odmítne. Pro každý průchod vytvořit nový pár.
4. Výsledek scénáře má obsahovat `before=503`, `replayed=4`, `after=200`, `repeated=0` a jedinečné označení zkoušky. Jde o výsledky rozhodovací funkce. Nejde o HTTP odpovědi produkčního systému. Po pátém záznamu se již A nepoužívá. Následuje zkouška souběhu popsaná níže. V R2 očekávat sedm verzí. A má pět potvrzení, B má sedm. V reálném prostředí teprve prověřit také výpadky, odebrání oprávnění k R2, souběhy, limity, latence a obnovu pomocí D1 Time Travel.
5. Ověřit nepřístupnost z internetu a uchovat výsledek bez osobních údajů. Po skončení zkoušky odebrat vazby a po vypršení testovací ochrany uklidit vyhrazené prostředky podle rozhodnutí správce.

## Jak funguje obnova

Událost v `lab_event` současně tvoří místní omezení i položku fronty. Pohled `lab_pending` zobrazuje řádky bez potvrzení. Funkce `flush` postupně podepisuje stav a událost, ukládá je na novou cestu `checkpoints/<zkouška>/<pořadí>/security_manifest.json` a vždy ověřuje zpětně načtený obsah. Existující objekt se nepřepisuje. Potvrzení se doplní až po ověření. Po výpadku lze volání opakovat. Zatím chybí automatické plánování a obrazovka vedoucího.

Ukázka `security_manifest.example.json` obsahuje skutečný zkušební podpis nad UTF-8 výstupem JSON.stringify(manifest) v pořadí polí z lab.mjs. Ověřovací klíč je v `security_manifest.example.public.json`. Soukromý klíč se neukládá. Vazbu na předchozí objekt tvoří SHA-256 přes přesné bajty jeho kompaktního JSON včetně podpisu. První verze má 64 nul. Otisk stavu zahrnuje model blokací, kontaktů, převodů, zaměstnanců, registrací, námitek a uzavření. Jde o řetěz podepsaných záznamů, bez Merkleova stromu.

V první fázi je A jediný důvěryhodný zapisovatel. B před zápisem ověřuje poslední potvrzené pořadí a otisk přímo proti A, celý řetěz, podpisy, účel a společnou historii. Při chybě nebo nepotvrzených změnách se obnova zastaví. Chybějící události a potvrzení se doplní společnou transakcí. Před uvolněním je nutné zastavit další zápisy a odesílání, znovu ověřit zdroj, zneplatnit staré relace, zkontrolovat další oprávnění a ručně rozhodnout o přepnutí. Tento model neprovádí přepnutí aplikace. Při ztrátě A nelze prokázat aktuálnost bez další nezávislé evidence. Samotný platný starý podpis nestačí.

Výsledek `status` jen modeluje omezení nad zkušebními ID. Nesmí sloužit k přihlášení nebo jako důkaz totožnosti. Náhradní registrace vyžaduje v modelu samostatné potvrzení totožnosti a oprávnění pro konkrétní ztrátu a nové ID. Kontrolu osoby nahrazuje testovací funkce. Ověřování skutečných dokladů totožnosti, nový QR po ztrátě, vzdálená obnova, trvalá správa klíčů a propojení s databází předávání dosud nejsou zapojeny.

## Přenos PDF v pracovním náhledu

Oprávnění, relace a stav evidence se kontrolují před vydáním každé části o velikosti nejvýše 64 KiB, po načtení dat ze zdroje. Při změně verze evidence se konzervativně zastaví i jiný rozběhnutý přenos. Přímý dotaz na primární D1 zvyšuje náklady. I pro 2 MiB je zapotřebí nejméně 32 průběžných kontrol plus další dotazy. Menší části ze zdroje počet zvyšují. Prověřit limit konkrétního tarifu dříve, než se začne používat R2. Výsledek místního měření není záruka reakční doby v síti.

## Druhá fáze zkoušky na D1 a R2

Vstupní metoda runSyntheticRecovery po prvních pěti změnách připraví dva různé podepsané požadavky na číslo 6. Oba použijí stejnou cestu a podmínku `onlyIf: new Headers({'If-None-Match':'*'})`. Čtením a ověřením podpisu se určí skutečný obsah čísla 6. Druhý požadavek se znovu sestaví s aktuálním předchozím otiskem pro číslo 7. Původní databáze A se v této fázi nečte ani nemaže. Ověření souběhu probíhá dvěma asynchronními úlohami jednoho volání. Místní průchod s náhradou vazeb zaznamenal 47 databázových volání při započítání každé transakční dávky jako jednoho volání a 77 volání objektového úložiště. Čtyři připravené události se odesílají při jednom vyprázdnění fronty, každá do svého podepsaného objektu. Zbývá měření ze dvou nezávislých instancí, včetně ověření skutečné spotřeby a limitů konkrétního tarifu. Opakovaná kontrola celého řetězce je určena pro malou zkoušku.

- Očekávané hodnoty jsou race.seq 7, race.applied 2, jedna hodnota created a druhá null nebo error. U výjimky ještě samostatně ověřit příčinu v Cloudflare. Pokud se oba zápisy ohlásí jako úspěšné nebo obsah nesedí, scénář skončí chybou. Nezveřejňovat výsledky s identifikátory zákazníků.
- Při selhání podmínky vrací vazba Workeru hodnotu null. U rozhraní S3 má zámek objektu přednost před podmínkou a může vrátit 409. Přesné chování na živé vazbě pro zamčený objekt je součástí plánované zkoušky. Samostatně zkoušet nový pár databází a prázdný zkušební bucket bez zámku i druhou sadu se zámkem. Zámky existujících prostředků neměnit.
- Výpis R2 se čte dopředu podle kurzoru. Chybějící poslední verzi nelze odhalit jen pohledem na podpisy zbývajících objektů. Zkouška porovnává výpis s odděleně potvrzeným pořadím a otiskem. Bez potvrzení se kopie nepoužije.
- TestWitness je paměťová náhrada nezávislé služby, nikoli záloha. Ve zkoušce přijímá podepsané hlášení ještě před potvrzením celé operace. Při výpadku archivu zůstává žádost otevřená, i když se A uzavře. Pro ostrý provoz chybí trvalá nezávislá služba, vlastní ověřitelné potvrzení o uložení, trvalé klíče, bezpečná výměna klíčů a atomické přidělení práva zápisu. Není zřízen e-mail ani webhook. Nedostupnost třetí evidence nesmí odložit lokální blokaci. Bez dokladu o úplnosti se nesmí automaticky otevřít náhradní prostředí.

## Firemní doklady a měření fragmentů PDF

Laboratorní vstup používá jen smyšlené účty a vzorový dokument. Starší pracovní obrazovky zůstávají oddělené v místní regresní zkoušce. Před nasazením by se musely prověřit i skutečné trasy, pravidla cache, případné dříve vystavené odkazy a přístup k objektům mimo Worker.

Zkouška ověřuje řidiče s podkladem k DSP a jiného zástupce s pověřením k faktuře. Rozhodnutí je vztažené na konkrétní přidělení dokumentu. Strukturované údaje obsahují druh, datum, nájezd a pouze u finančních dokladů částku. Chybí prověřený číselník provedených prací. Volný text se nepřebírá. Sporný převod skrývá i náhled. Hodnoty 24 hodin od registrace a 30 sekund na uplatnění jsou testovací parametry. Pravidla pro provoz musí vycházet ze skutečného způsobu předávání.

Pro zkoušky vytvořit tři prázdné výstupní složky mimo repozitář a spustit:
- `BLOCK_MS=1000 node slow-pdf-check.mjs /tmp/js-slow`
- `BLOCK_MS=1000 FAST_SOURCE=1 node slow-pdf-check.mjs /tmp/js-fast`
- `BLOCK_MS=10000 node slow-pdf-check.mjs /tmp/js-ten`

V každém z 32 bloků je v komentáři krátce za začátkem značka BLOK_01 až BLOK_32. Poslední značka nedokládá převzetí celého bloku. Odděleně sledovat bajty načtené ze zdroje, předané místnímu HTTP serveru, přečtené klientským kódem při blokaci a skutečně přijaté do konce přenosu. Rychlá varianta zpomaluje klientské čtení, nikoli síť. Soubor fragment.pdf může být kompletní.

Pro budoucí měření na telefonech nepoužívat produkční data. Zaznamenat zvlášť zařízení, verzi prohlížeče, typ sítě, čas požadavku, čas potvrzené blokace podle serveru, množství dat vydaných Workerem a přečtených aplikací, nejvyšší značku, reakci čtečky a výsledek dalšího pokusu. Opakovat s pomalým i rychlým zdrojem. Nedostupný fragment při chybě stahování nelze vykázat jako nula přijatých bajtů.

Dokumentace
- https://developers.cloudflare.com/r2/api/workers/workers-api-reference/
- https://developers.cloudflare.com/r2/buckets/bucket-locks/
- https://developers.cloudflare.com/rules/configuration-rules/settings/
- https://developers.cloudflare.com/d1/platform/limits/

## Obnova přes koordinátor a havarijní záznam

Metodu `runCoordinatedRecovery()` spustit samostatně přes interní vazbu v nové zkušební sadě. Nepoužívat stejnou dvojici D1 jako pro `runSyntheticRecovery()`. Šablona přidává SQLite Durable Object LAB_SEQUENCE s vlastní migrací. Zachovat vypnuté HTTP i náhledy. Nasazení vyžaduje samostatné rozhodnutí a předchozí ověření zdrojů. Očekávaný výsledek má pending 503, numbers [6, 7], confirmed 7 a applied 2. Obě úlohy v tomto volání stále sdílejí jednu instanci. Zátěž ze dvou skutečných Workerů zbývá vyzkoušet.

Koordinátor dostane důvěryhodný výchozí stav 5, dokud je A dostupná. Další změny uloží do pořadníku v synchronní transakci. Před zápisem do R2 uloží i otisk podepsaného obsahu. Po externím čekání ověří, že potvrzuje správnou rezervaci, a porovná obsah načtený z archivu s očekávaným podpisem a otiskem. Jakákoliv čekající položka blokuje obnovu. Nedoplňovat chybějící stav koordinátoru odhadem z R2. Zkouška restartu lokální SQLite zachovává testovací podpisové klíče mimo databázi. Interní volání na Cloudflare vytváří jednorázové klíče a po pádu je neumí obnovit. Provozní klíče, ochrana před společným návratem více úložišť do minulosti a nezávislé potvrzení mimo účet zůstávají otevřené.

Při ztrátě A a neprokázané úplnosti vycházet z uzavřeného režimu. Při chybě ihned ponechat místní omezení, přerušit další vydávání dokladů v nejistém rozsahu, zapsat kód a věcný obsah hlášení do zabezpečeného deníku a informovat vedoucího. Při ztrátě odpovědi bez kódu založit nový incident mimo aplikaci. I prázdný seznam vyžaduje prošetření. Kód pomáhá hlášení najít, sám nedokládá jeho obsah ani uložení.

Pro scénář s doloženým výpadkem používá místní zkouška reviewLoss nezávislý zkušební soupis a dva odlišné klíče. Správce a vedoucí podepisují stejný interval, číslo incidentu, odkazy na deník a zakázky, seznam omezení a konkrétní kontrolní bod po jejich opětovném zaznamenání. Ověřit přítomnost každé události a před skutečným spuštěním i její aktuální účinek. Bez úplných podkladů neotevírat. Tabulka lab_review je pouze místní záznam. Zkouška nenahrazuje nezávislý archiv, ověřený adresář osob, schvalovací obrazovku ani skutečnou bránu pro obnovení provozu.

## Samostatné čtení částí PDF

Podklad pro roli v demo_scope musí odpovídat zakázce, subjektu, účelu a platnosti. Výslovné oprávnění vlastníka či provozovatele se týká jen schváleného DSP dané zakázky. Řidič potřebuje podklad o převzetí. Finanční doklad navíc vyžaduje aktuální zastoupení odběratele. Při zavedení je třeba všechna oprávnění spravovat i odvolávat současně v celé aplikaci.

Testovací import počítá SHA-256 celého vzoru i úseků po 65 536 bajtech. Funkce readPart kontroluje relaci, přidělení a jednorázový lístek před čtením. Po načtení kontroluje délku, otisk i aktuální oprávnění. Chybný rozsah se do úložiště nepředává.

### Zkušební rozhraní v2

Do worker.mjs vstupují tři požadavky POST na /api/v2/document/ s koncovkami preview, start a chunk. Klient posílá JSON, hlavičku Origin stejného původu a platnou relaci. Skutečná hlavička Range se odmítá. Staré testované odkazy na PDF dostanou při otevřeném provozu 410 bez těla. Při havarijním zámku má přednost 503.

- preview přijímá grant a vrací HTML. Vzorová lhůta 24 hodin platí od registrace. Při sporném převodu je skryt i náhled.
- start přijímá grant a confirm s hodnotou true. Vrací jednorázový ticket, identifikátor transfer a celkovou délku total v bajtech. Po novém náhledu lze s výslovným souhlasem poslat v replace identifikátor přerušeného stahování téže relace a přidělení. Potvrzení v rozhraní pouze vyjadřuje volbu zákazníka. Server ověřuje práva sám.
- chunk přijímá grant, transfer, ticket a range ve tvaru bytes=0-65535 pro první plnou část. Úspěšná odpověď 200 má tělo application/octet-stream. Hlavičky X-PDF-Bytes a X-Content-Range popisují pouze část PDF. Za jejími bajty následuje 64 znaků ASCII příštího lístku, u poslední části nic. Interní X-Next-Ticket funkce readPart se klientovi v hlavičkách nepředává. Hlavičky Fetch jsou dostupné před dočtením těla. Lístky nepatří do adres, protokolů ani mezipaměti.

Jeden řádek na účet omezuje souběh i přes různé doklady. Lístek platí nejvýše 30 sekund, rezervace jednoho čtení nejvýše 15 sekund a nejdéle do konce platnosti lístku. Samotné časové omezení nezruší čtení z úložiště. Po obnově náhledu lze výslovně nahradit stejné stahování. Výměna je podmíněna shodou starého ID, relace, účtu a přidělení. Nový přenos vždy začíná prvním blokem. Jiný doklad může převzít opuštěnou rezervaci až po vypršení rezervované doby. Prošlý nevyužitý lístek nahradí nové zahájení.

Před dokončením čtení se podmíněně aktualizuje jen příslušná rezervace. Těsně před vrácením odpovědi se znovu kontroluje aktuální přenos, oprávnění a lhůta. Při zamítnutí se dosud zadržené tělo nevydá. Po posledním rozhodnutí může nastat další změna. Odeslaná data nelze odvolat. Přípona za daty nepotvrzuje uložení ani přečtení uživatelem.

Spustit samostatně `python lab-browser.py chromium --headless --disable-gpu` s dostupným místním prohlížečem a izolovaným profilem. Skript připojí URL na 127.0.0.1 za argumenty spouštěče. Lze použít i spouštěč Qt WebEngine. Test simuluje volbu v dialogu a zachytí objekt Blob před uložením. Ověřuje úplný otisk a přerušení před čtvrtým požadavkem na data. Nepotvrzuje uložení do souborového systému telefonu.

### Samostatné modely důvěry

V lab-vault.mjs samostatná SQLite drží původní podepsané kopie. Výchozí záznamy 1 až 5 se ověří proti důvěryhodnému bodu, od 6 se při zapojené kopii čeká na potvrzení každé změny. Při návratu z 10 na 8 se obnoví přesný obsah 9 a 10 včetně podpisu K1. Ověřuje se rozsah, pořadí a otisk. Nový K2 platí od 11. Předem zadaný seznam veřejných klíčů nenahrazuje nezávislou správu klíčů a postup při kompromitaci. Tento model není zapojen do interní cloudové ukázky lab-entry.mjs.

V lab-lock.mjs zahájí důvěryhodná obsluha po havárii nový interval. Výchozí stav je zavřeno. Kontrola vyžaduje dvě různé osoby a dva různé klíče, shodné podklady za daný interval a úspěch simulované kontroly důkazů. Nová epocha zneplatní staré relace a lístky. Pracovník musí ohlásit i ztrátu odpovědi bez kódu. Zkouška nezjistí událost, která nezanechala stopu.

Ukončení firemního pověření v lab-disclosure.sql odvolá navázaná přidělení. Nová účetní potřebuje vlastní podklad a nové přidělení. Neshoda kontrolního otisku pověření zavírá vstup. Vnější potvrzení otisku je místní náhrada. Ještě chybí společné zapojení této kontroly, obnovy podepsaného řetězce a všech provozních cest.

Před pokusem v síti ověřit použitelnou testovací doménu a účinnost příslušných pravidel. Neměnit plošně kontrolu obsahu ani pravidla pro ostatní cesty. U Response Body Buffering ověřit dostupnost a rozsah volby None. Porovnat režimy Standard a None se stejnou simulací, bez skutečných dokladů. Samostatně měřit zdroj, Worker a příjem na telefon. Ověřit přímé a souběžné žádosti, opakování starých lístků a všechny historické odkazy.

- https://developers.cloudflare.com/durable-objects/api/sqlite-storage-api/
- https://developers.cloudflare.com/durable-objects/best-practices/rules-of-durable-objects/

### Čitelnost nedokončeného vzoru

Samostatně spustit `python lab-fragment.py` s PyMuPDF. Skript porovná text i SHA-256 vykreslených pixelů první stránky originálu a jeho prvních 65 536 a 196 608 bajtů. Vzor má jednu jednoduchou stranu a výplň v komentářích. Výsledek neudává univerzální hranici čitelnosti skutečných faktur. Zkouška není součástí počtu testů Node.js.

## Zkoušky z 15. 12. 2026

- lab-compromise.mjs ověřuje samostatný opravný záznam. Běžný řetězec se nemění. Model předpokládá nezávislé doložení bodu 8 a úplný rozbor 9 a 10. U každé položky kontroluje původní otisk a podklad. Do odvozeného stavu dovoluje v tomto okně převzít pouze omezení. Oprava 11 obsahuje otisk fyzického konce 10 i ověřeného bodu 8. Vyžaduje odlišné klíče správce, vedoucího a K2. Ani úspěch nespustí provoz. K přepnutí zapisovatele na opravenou historii dosud není provozní postup.
- lab-boot.test.mjs používá i kopie SQLite uložené na disk. Vstup ověřuje kontrolní bod proti modelu samostatné evidence, epochu relací, omezení a pověření. Při neshodě se pokusí uzavřít dvě evidence. Jakmile alespoň jedna zaznamená výpadek, samotné obnovení spojení nestačí. K otevření je třeba nová kontrola a dvojí podpis. Při ztrátě všech stop nebo shodném obsahu všech kontrolovaných polí nelze zpětně prokázat neohlášenou obnovu.
- lab-revocation.mjs simuluje nezávislé přijetí záměru a zvlášť potvrzení změny. Nový interní postup requestEnd ověřuje vedoucího. Samotná lokální operace endMandate a testovací adaptéry nesmějí být vystaveny klientovi. Jeden zápis s triggery odvolá finanční přidělení včetně dosud nepřevzatých, odstraní odpovídající lístky a vytvoří záznam k potvrzení. Do té doby se nevystaví nové finanční přidělení subjektu. Přístup přes společný vstup se při nepotvrzeném stavu zastaví plošně. Při souběhu se zápisem souboru se může uchovat soukromá kopie a rezervace importu k ručnímu dořešení. Nepředávat ani automaticky nemazat.
- lab-disclosure.test.mjs používá řízené hodiny a pozdržení čtení. Kontroluje i výměnu po otočení lístku, restart po pádu a sestavení výsledku znovu od první části. Viz [plán pilotních zkoušek](PILOT.md).
