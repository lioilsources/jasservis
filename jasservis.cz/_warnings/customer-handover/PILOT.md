# Můj vůz | Zkoušky na oddělené infrastruktuře

Stav k 15. 12. 2026 • Dosud neprovedeno na Cloudflare

## Příprava

1. Vyhradit testovací účet nebo jasně oddělené prostředky. Použít jen smyšlené osoby, testovací klíče, jeden vzor 2 MiB a žádné SMS. Zkontrolovat seznam všech vazeb a přístupů. Vyloučit produkční databáze, veřejnou doménu, veřejnou adresu bucketu a veřejné náhledy.
2. Pro každý pokus o obnovu použít nový pár D1 a samostatný prefix v soukromém R2. Oddělit právo zápisu objektů od správy zámku. Ověřit vytvoření objektu a odmítnutí jeho přepsání a smazání na jednorázovém vzorku, včetně ověření obsahu. Zaznamenat skutečný výsledek API.
3. Postup pro dvě stávající interní zkoušky je v [LAB.md](LAB.md). Šablona má záměrně vypnutý provoz. Pokrývá pouze základní obnovu a koordinaci. Pro další níže popsané zkoušky je nutné nejprve nahradit místní SQLite služby, dodat skutečnou nezávislou evidenci mimo účet, ověřenou správu klíčů a interní vstup pro telefony. Zkušební legacy-fixture nikdy nenasazovat.
4. Odlišit čas klienta, přijetí požadavku, zápis omezení, potvrzení nezávislým úložištěm a odeslání poslední části. Pro každou zkoušku uchovat verzi kódu, náhodné ID běhu, stav HTTP, počet čtení, objem dat pro každý měřený úsek a očekávaný i skutečný otisk. Nezapisovat lístky, relace, soukromé klíče ani obsah PDF.

## Přejímací případy

| ID | Zkouška | Podmínka úspěchu |
|---|---|---|
| C01 | Dva samostatné Workery požádají stejného koordinátora o další pořadí po 5. | Jediné 6 a 7 v pořadí. Každý podpis i předchozí otisk sedí. Opakování téhož ID nevytvoří 8. |
| C02 | Přerušit potvrzení po zápisu do R2 a restartovat koordinátor. | Čekající změna drží obnovu uzavřenou. Obnoví se pouze totožný potvrzený obsah. |
| C03 | Připravit oddělenou starou kopii archivu a starší stav koordinátora 8 proti nezávislé 10. | Odpověď 503. Doplní se původní podepsané kopie. Neodemykat na základě počtu nebo času nahrání. |
| C04 | Zpochybnit K1 bez průkazného mezníku. Pak dodat nezávislý bod 8 a posouzení 9 a 10. | Bez důkazů žádný přechod. Oprava 11 váže 10 i 8, chybějící schválení ji zablokuje. Stará historie je beze změny. |
| C05 | Vrátit jen testovací D1 k záložce před omezením. Vyzkoušet stejnou a jinou epochu, s výpadkem evidence i bez něj. | Při výpadku či rozporu první GET i POST mají 503, nula bajtů PDF a nula čtení. Obnovení konektivity nestačí. Po dvojí kontrole staré relace mají 401. |
| C06 | Vypnout službu potvrzení a odvolat účetní těsně před, během a po importu dobropisu. | Žádná platná finanční práva bývalé účetní. Bez potvrzení žádné nové finanční přidělení. Doložit osud případné uložené kopie. |
| C07 | Po nezávislém záměru ztratit frontu D1. Zvlášť zkusit výpadek všech zápisů. | Přeživší záměr musí blokovat obnovu. Pokud nic nepřežilo, nelze prohlásit automatickou detekci za úspěšnou. Ověřit samostatné uzavření při obnově a ruční kontrolu. |
| C08 | 50 souběžných pokusů o totéž zahájení, následně 50 náhrad stejného přenosu. | V každé skupině nejvýše jedno platné zahájení, při dostupnosti služeb právě jedno. Stará odpověď nesmí poškodit nový přenos. |
| C09 | Pozdržet pátý blok 20 s, v čase 5 s výslovně nahradit předchozí přenos. Zopakovat i bez restartu a s posledním blokem. | Pokud se změna projevila před závěrečnou kontrolou, původní požadavek nevydá data ani další lístek. Nový přenos začíná od nuly a má správný otisk. |
| C10 | iPhone Safari a Motorola Chrome, v prohlížeči a z plochy, pomalý i rychlý zdroj. Vyzkoušet návrat po uspání. | Odmítnutí dialogu nečte PDF. Úplná kopie souhlasí. Po blokaci další žádost selže. Rozlišit bajty již v síti a skutečně uložené v zařízení. |
| C11 | Projít původní odkazy, soukromé cesty, přímé adresy úložiště a lokální kopie po odhlášení. | Žádná nově získaná nepovolená data ani metadata. Dříve stažené kopie vyhodnotit odděleně. |

## Závěr běhu

Každému případu přiřadit výsledek prošel, neprošel nebo neověřeno a odkaz na důkaz. Chybějící měření nelze vykázat jako nulu. Při neoprávněném vydání dat nebo neprokázané obnově ukončit pokus a ponechat soukromý vstup uzavřený. Po kontrole odstranit testovací vazby a naplánovat úklid až po ověření retenčních pravidel. Zkoušky samy neopravňují k nasazení.
