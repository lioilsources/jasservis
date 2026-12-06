# Ověření před vydáním

GitHub spouští kontrolu u návrhů změn a opakuje ji pro revizi určenou ke zveřejnění. Při chybě některé sady se nová verze do GitHub Pages neodešle. Zapojení je v `.github/workflows/deploy.yml`. Vyhledávací indexy se při testování nemění.

Sada `queries` zkouší dotazy, návazné odpovědi, pořadí výsledků, místní odkazy, ceny a kritická hlášení. Sady `chromium` a `webkit` zkoušejí psaní, výmaz, ovládání klávesnicí a dotykem, cílovou stránku po výběru a přechod od otázky k upřesnění. Porovnávají ceny i jednotky s publikovaným ceníkem. V každém jazyce kontrolují také všech 702 jedno- a dvoupísmenných kombinací písmen a–z a samostatně případy, kdy odpovídající návrh musí být vidět.

Nově zjištěnou chybu zapište jako konkrétní vstup nebo posloupnost kroků. Napřed ověřte, že případ na původní verzi selhal. Očekávaný výsledek odvoďte z ceníku, příslušného článku nebo z činnosti uživatele. Nepřebírejte ho automaticky ze současné odpovědi asistenta.

Při přidání nového tématu ověřte v Asistentovi běžný popis, variantu bez diakritiky a realistický překlep nebo slang. Pokud má článek víc postupů, přidejte test přímého odkazu na správný odstavec. U nejasného popisu otestujte krátkou upřesňující otázku i obě volby. Kombinujte také akutní stav s běžnou závadou nebo dotazem na cenu: závažnější stav má přednost a nemá vyvolat objednání ani požadavek na VIN.

Pro místní běh použijte z kořene repozitáře následující příkazy. Testy používají místní HTTP server. Prohlížeče dovolují také čtecí kontrolu vybraných scénářů na veřejné doméně prostřednictvím volby uvedené u jednotlivých skriptů.

```sh
python3 -m pip install -r jasservis.cz/_warnings/requirements-advisor.txt
python3 -m playwright install --with-deps chromium webkit
bash .github/scripts/build-public-site.sh jasservis.cz .assistant-dist
export ADVISOR_WEBROOT="$PWD/.assistant-dist"
for suite in queries chromium webkit; do
  bash jasservis.cz/_warnings/check-advisor-release.sh "$suite" || exit 1
done
```
