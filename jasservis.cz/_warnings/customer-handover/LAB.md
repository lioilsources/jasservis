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

Lab-disclosure je pouze samostatná lokální zkouška nad testovací databází předávání. Zadané ID účtů a podkladů jsou smyšlené. Nelze touto cestou vydat PDF. Aplikace dosud nepoužívá laboratorní jednorázová povolení. Před nasazením by se musely ošetřit všechny cesty ke stažení i zobrazení, včetně starších odkazů, a sjednotit kontroly při samotném přenosu. Vyhodnocení klienta ani skryté tlačítko nenahrazuje serverovou kontrolu.

Zkouška ověřuje řidiče s podkladem k DSP a jiného zástupce s pověřením k faktuře. Rozhodnutí je vztažené na konkrétní přidělení dokumentu. Strukturované údaje obsahují druh, datum, nájezd a pouze u faktury částku. Chybí prověřený číselník provedených prací. Volný text se nepřebírá. Sporný převod skrývá i náhled. Hodnoty 24 hodin od registrace a 30 sekund na uplatnění jsou testovací parametry. Pravidla pro provoz musí vycházet ze skutečného způsobu předávání.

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
