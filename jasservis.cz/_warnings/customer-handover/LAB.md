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
4. Výsledek scénáře má obsahovat `before=503`, `replayed=4`, `after=200`, `repeated=0` a jedinečné označení zkoušky. Jde o výsledky rozhodovací funkce. Nejde o HTTP odpovědi produkčního systému. Dohledat pět verzí v R2, porovnat jejich obsah a potvrzení A i B. V reálném prostředí teprve prověřit také výpadky, odebrání oprávnění k R2, souběhy, limity, latence a obnovu pomocí D1 Time Travel.
5. Ověřit nepřístupnost z internetu a uchovat výsledek bez osobních údajů. Po skončení zkoušky odebrat vazby a po vypršení testovací ochrany uklidit vyhrazené prostředky podle rozhodnutí správce.

## Jak funguje obnova

Událost v `lab_event` současně tvoří místní omezení i položku fronty. Pohled `lab_pending` zobrazuje řádky bez potvrzení. Funkce `flush` postupně podepisuje stav a událost, ukládá je na novou cestu `checkpoints/<zkouška>/<pořadí>/security_manifest.json` a vždy ověřuje zpětně načtený obsah. Existující objekt se nepřepisuje. Potvrzení se doplní až po ověření. Po výpadku lze volání opakovat. Zatím chybí automatické plánování a obrazovka vedoucího.

Ukázka `security_manifest.example.json` obsahuje skutečný zkušební podpis nad UTF-8 výstupem JSON.stringify(manifest) v pořadí polí z lab.mjs. Ověřovací klíč je v `security_manifest.example.public.json`. Soukromý klíč se neukládá. Vazbu na předchozí objekt tvoří SHA-256 přes přesné bajty jeho kompaktního JSON včetně podpisu. První verze má 64 nul. Otisk stavu zahrnuje model blokací, kontaktů, převodů, zaměstnanců, registrací, námitek a uzavření. Jde o řetěz podepsaných záznamů, bez Merkleova stromu.

A je jediný důvěryhodný zapisovatel. B před zápisem ověřuje poslední potvrzené pořadí a otisk přímo proti A, celý řetěz, podpisy, účel a společnou historii. Při chybě nebo nepotvrzených změnách se obnova zastaví. Chybějící události a potvrzení se doplní společnou transakcí. Před uvolněním je nutné zastavit další zápisy a odesílání, znovu ověřit zdroj, zneplatnit staré relace, zkontrolovat další oprávnění a ručně rozhodnout o přepnutí. Tento model neprovádí přepnutí aplikace. Při ztrátě A nelze prokázat aktuálnost bez další nezávislé evidence. Samotný platný starý podpis nestačí.

Výsledek `status` jen modeluje omezení nad zkušebními ID. Nesmí sloužit k přihlášení nebo jako důkaz totožnosti. Náhradní registrace vyžaduje v modelu samostatné potvrzení totožnosti a oprávnění pro konkrétní ztrátu a nové ID. Kontrolu osoby nahrazuje testovací funkce. Ověřování skutečných dokladů totožnosti, nový QR po ztrátě, vzdálená obnova, trvalá správa klíčů a propojení s databází předávání dosud nejsou zapojeny.

## Přenos PDF v pracovním náhledu

Oprávnění, relace a stav evidence se kontrolují před vydáním každé části o velikosti nejvýše 64 KiB, po načtení dat ze zdroje. Při změně verze evidence se konzervativně zastaví i jiný rozběhnutý přenos. Přímý dotaz na primární D1 zvyšuje náklady. I pro 2 MiB je zapotřebí nejméně 32 průběžných kontrol plus další dotazy. Menší části ze zdroje počet zvyšují. Prověřit limit konkrétního tarifu dříve, než se začne používat R2. Výsledek místního měření není záruka reakční doby v síti.
