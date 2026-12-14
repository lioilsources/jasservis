# Předání dokumentů a platnost hlasového asistenta

Pracovní zdrojový kód bez nasazení a bez provedených testů. Složka zůstává mimo statický web. Neobsahuje skutečné dokumenty, přihlašovací údaje ani konfiguraci provozního prostředí. Stávající náhledy importu a aplikace se tímto krokem nemění.

## Postup v připravených obrazovkách

1. Účetní má pro každou kombinaci zakázky a příjemce samostatnou kartu. Vybere předem schválené dokumenty a potvrdí kontrolu příjemce a vozu. Do převzetí může konkrétní nabídku odvolat. Opětovné předání vyžaduje nové oprávnění.
2. Zákazník uvidí po přihlášení a obnovení přehledu nové dokumenty nad dvěma dlaždicemi. Může přijmout jen některé. Tlačítko „Uložit do aplikace“ potvrdí převzetí na serveru. Nevytvoří místní kopii souboru.
3. DSP se zařadí do „Servisní knížky“, faktura nebo dobropis do „Faktur za opravy“. Na každé otevření i stažení PDF se vyžaduje platná relace a přijaté oprávnění k souboru. Stažené kopie nelze z aplikace na dálku odebrat.
4. Účetní po obnovení vidí čas převzetí. Ten nedokládá otevření PDF ani zaplacení. E-mail a SMS se neodesílají.
5. Samostatnou fakturu lze předat i bez DSP. Dodatečný záznam je další dokument stejné návštěvy. U služebního vozu může být příjemcem DSP jiný účet než u faktury.

## Rozhraní pro další vývoj

- schema.sql je určeno pro novou prázdnou databázi. Počítá s ověřenými účty, vozy, uzavřenými zakázkami a oprávněními. Identifikátory mají být neprůhledné řetězce o délce 1 až 128 znaků tvořené písmeny ASCII, číslicemi, pomlčkou či podtržítkem. Samotné VIN, číslo dokladu ani jméno oprávnění nezakládají.
- worker.mjs očekává izolovaný server s MODE nastaveným na private-preview, APP_ORIGIN s přesným HTTPS původem bez cesty, databází D1 pod DB a soukromým úložištěm R2 pod DOCUMENTS. Obsluhuje cestu /predani/ podle role z relace. Konfigurace ani tyto služby tu nejsou zřízené. Pro náhled je nutné samostatně omezit přístup k prostředí.
- session.mjs poskytuje interní funkci afterVerification pro vydání jedné aktivní relace po nezávislém ověření identity. Neexistuje veřejná cesta k vydání relace. Pevná platnost je 30 dní pro zákazníka a pracovně 8 hodin pro obsluhu. Nová relace nahradí předchozí. Jde o omezení souběžných přihlášení, bez identifikace fyzického telefonu. blockLostDevice zablokuje zákaznický účet a odstraní relaci. Obnova po ztrátě bude vyžadovat ověření obsluhou.
- intake.mjs přijímá pouze již nezávisle zkontrolované PDF a ověřené příjemce z důvěryhodného serverového importu. Kontrola hlavičky PDF je pouze kontrolou formátu. Výsledek ze statického náhledu nesmí jít přímo do registerVerified. Klíč sourceKey musí rozlišit vydavatele, řadu, období, typ a původní doklad. Zápis do R2 a zápis do D1 nejsou společnou transakcí. Při chybě je potřeba dohledat případné nepřiřazené soubory.
- handover.mjs mění stav vybraných oprávnění jedné návštěvy a účtu společně. voiceStatus počítá 24 měsíců od poslední dokončené nezrušené návštěvy přiznané účtu a vozu. Cena, převzetí dokumentu ani přihlášení datum neposouvají. Poslední den platí celý podle pražského času. U 29. února se použije poslední den února. Obrazovka zobrazuje pouze údaj o nároku a upozornění v posledních 30 dnech. Hlasové funkce zatím nejsou propojené.

## Před zapojením

Doplnit správu identit a organizací, aktivaci pomocí QR a SMS, obnovu po ztrátě, přiřazení a ukončování oprávnění při prodeji vozu, kontrolu originálů mPohoda a erWin na serveru a napojení importu. Doplnit oznámení, evidenci přístupů, stránkování větších seznamů, správu opravných dokladů, zálohování a dobu uchování. Poté připojit zákaznickou aplikaci a hlas, ověřit předání s fiktivními daty včetně souběžných požadavků, oprávnění a obnovení relace. Před nasazením provést bezpečnostní kontrolu a posoudit nakládání s osobními údaji. Do té doby nepoužívat se skutečnými doklady.
