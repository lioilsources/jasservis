# Zkušební aktivace hlasu

Tato větev je pouze pro náhled. Vydávání kódů je vypnuté. Soukromá část se při sestavení webu vynechává. Lokální kontrola běží přes node --test worker.test.mjs s náhradou transakčního úložiště.

Pro ostrý provoz je třeba napojit /api/hlas/* na stejném původu přes zabezpečenou serverovou cestu, nastavit APP_ORIGIN, tajemství WORKSHOP_SECRET (alespoň 32 náhodných bajtů), omezit četnost požadavků a operace dílny chránit přístupem obsluhy. Na doméně pages.dev není samostatný Worker připojen automaticky. Před zapnutím serviceReady otestovat směrování, blokování neoprávněných požadavků, omezení provozu, revokaci a ukládání dat. Klíč dílny nikdy nepředávat do prohlížeče zákazníka. Změnit označení náhledu až po zprovoznění.

Všechny operace používají POST a application/json. Pouze dílna používá Authorization Bearer s tajemstvím pro issue (prázdný objekt) a revoke (id). Issue vrací id a kód. Po dobu sedmi dnů od vydání lze kód jednou uplatnit. QR obsahuje odkaz na /kontrolky-a-vystrazna-hlaseni/#aktivace=KOD. Pro zrušení uchovejte v dílně id. Při výměně telefonu zrušte starou aktivaci a vydejte nový kód.

Claim uloží veřejný klíč jednoho profilu prohlížeče. Soukromý klíč zůstává v IndexedDB. Challenge a verify prověří podpis jednorázové výzvy. Jedna registrace neprokazuje totožnost fyzického zařízení. Při odstranění dat prohlížeče může být nutná nová aktivace. Platnost již aktivovaného klíče končí odvoláním. Rozhraní ověřuje registraci při inicializaci. Samotné hlasové funkce prohlížeče ani veřejný kód tím nelze licenčně chránit. Jakékoli placené nebo neveřejné serverové služby musí vyžadovat samostatnou autorizaci při každém požadavku. Před provozem vyřešit retenční dobu záznamů, provozní logy a mazání.
