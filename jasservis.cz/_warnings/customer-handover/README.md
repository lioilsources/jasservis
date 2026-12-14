# Předání dokumentů a platnost hlasového asistenta

Rozpracovaná serverová část bez nasazení a bez provedených testů. Složka je mimo výstup pro web. Neobsahuje skutečné dokumenty, přihlašovací údaje ani obsluhu veřejných požadavků.

## Hranice první verze

- Návrh databáze počítá s ověřenou zakázkou, samostatným záznamem pro každý dokument a výslovným oprávněním konkrétního účtu ke konkrétnímu dokumentu. Oprávnění musí přidělit důvěryhodná obsluha. Samotné VIN, číslo dokladu ani jméno oprávnění nezakládají.
- Před vložením musí server ověřit obsah dokumentů a jednoznačnost zdrojového dokladu. Klíč source_key má určit původní doklad v rámci vydavatele, řady a typu. Klíč do soukromého úložiště musí být samostatný, náhodný a neměnný.
- Volání offer označí předem schválené dokumenty jednoho účtu a jedné návštěvy jako čekající. Odeslání upozornění a jeho doručení se budou sledovat zvlášť. Zákazník přes accept potvrdí jen vybrané dokumenty. Převzetí neznamená zaplacení ani přečtení.
- myDocuments vrací čekající doklady, servisní knížku a faktury za opravy. Bez DSP vznikne pouze faktura. Později přidaný servisní záznam lze předat samostatně. U firemního vozu může být příjemcem faktury jiný účet než u DSP.
- openDocument při každém požadavku kontroluje oprávnění k souboru. Do aplikace se mají vracet jen data souboru. Identifikátor účtu i role musí vždy pocházet z ověřené serverové relace.
- voiceStatus počítá platnost z poslední dokončené nezrušené návštěvy přiznané danému účtu a vozu. Datum platí včetně posledního dne v Praze. U 29. února se použije poslední den února. Při prodeji vozu se musí ukončit všechna příslušná oprávnění k hlasu. Původní zákazník má mít nadále přístup ke svým dokladům podle pravidel uchování.

## Před zapojením

Doplnit správu účtů a organizací, ověřenou aktivaci, omezenou relaci a její odvolání. Připravit soukromé úložiště, ověřování importu na serveru, řízené změny oprávnění, evidenci přístupů, upozornění, zálohování a dobu uchování. Poté připojit správu dílny a zákaznickou aplikaci a prověřit celý postup s fiktivními daty. Do té doby nepoužívat se skutečnými doklady.
