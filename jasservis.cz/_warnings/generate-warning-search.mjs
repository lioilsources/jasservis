import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { guideTopics } from './guide-topics.mjs';

// Run with node jasservis.cz/_warnings/generate-warning-search.mjs.
// Add --check to verify that all public indexes match their source pages.

const site = fileURLToPath(new URL('../', import.meta.url));
const locales = ['', 'de', 'en'];
const brands = ['volkswagen', 'audi', 'skoda', 'seat', 'cupra', 'volkswagen-uzitkove-vozy'];
const check = process.argv.includes('--check');
const entities = { amp: '&', apos: "'", gt: '>', lt: '<', nbsp: ' ', quot: '"', shy: '\u00ad' };

function textContent(html) {
  return html.replace(/<[^>]*>/g, '').replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (entity, name) => {
    if (name.startsWith('#x')) return String.fromCodePoint(Number.parseInt(name.slice(2), 16));
    if (name.startsWith('#')) return String.fromCodePoint(Number.parseInt(name.slice(1), 10));
    if (!Object.hasOwn(entities, name)) throw new Error(`Unsupported HTML entity ${entity}`);
    return entities[name];
  }).replace(/\s+/g, ' ').trim();
}

function attributes(tag) {
  return Object.fromEntries(
    Array.from(tag.matchAll(/\s+([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g),
      ([, name, doubleQuoted, singleQuoted]) => [name.toLowerCase(), doubleQuoted ?? singleQuoted]),
  );
}

function imagePath(markup, file) {
  const image = markup.match(/<img\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/i);
  if (!image) return undefined;

  const src = attributes(image[0]).src;
  if (!src || !/^(?:\.\.\/)+wp-content\/uploads\/kontrolky\/[\w./-]+\.(?:svg|png|jpe?g|webp|avif)$/i.test(src)) {
    throw new Error(`Unexpected warning image in ${file}: ${src}`);
  }
  const asset = resolve(dirname(file), src);
  const path = relative(site, asset).split(sep).join('/');
  if (!path.startsWith('wp-content/uploads/kontrolky/') || !statSync(asset).isFile()) {
    throw new Error(`Missing warning image in ${file}: ${path}`);
  }
  return path;
}

function readCard(markup, brand, id, file) {
  const fields = { 'wl-name': [], 'wl-variant-name': [], 'wl-status': [] };
  const labelTags = /<(h3|h4|p)\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>([\s\S]*?)<\/\1>/gi;
  for (const [, , tag, html] of markup.matchAll(labelTags)) {
    const className = attributes(tag).class;
    if (Object.hasOwn(fields, className)) fields[className].push(textContent(html));
  }
  const [title] = fields['wl-name'];
  const statuses = [...new Set(fields['wl-status'])];
  if (fields['wl-name'].length !== 1 || !title || !statuses.length || statuses.includes('')) {
    throw new Error(`Incomplete warning card ${id} in ${file}`);
  }
  return {
    brand,
    id,
    title,
    statuses,
    keywords: [...new Set(fields['wl-variant-name'])].filter(keyword => keyword && keyword !== title),
    image: imagePath(markup, file),
  };
}

function readCatalogue(locale, brand) {
  const file = resolve(site, locale, 'rady-pro-ridice', `kontrolky-${brand}`, 'index.html');
  const html = readFileSync(file, 'utf8');
  const tags = /<(\/?)\s*(section|article)\b((?:[^"'<>]|"[^"]*"|'[^']*')*)>/gi;
  const cards = [];
  const ids = new Set();
  let warningsDepth = 0;
  let openCard;
  for (const tag of html.matchAll(tags)) {
    const [markup, closing, rawName, source] = tag;
    const name = rawName.toLowerCase();
    if (name === 'section' && closing) {
      if (warningsDepth) warningsDepth--;
      continue;
    }
    if (name === 'section') {
      if (warningsDepth || attributes(source).id === 'prehled-kontrolek') warningsDepth++;
      continue;
    }
    if (!warningsDepth) continue;
    if (closing) {
      if (openCard) {
        cards.push(readCard(html.slice(openCard.start, tag.index), brand, openCard.id, file));
        openCard = undefined;
      }
      continue;
    }
    const { class: className, id, 'data-brand': cardBrand } = attributes(source);
    const classes = (className ?? '').split(/\s+/);
    if (!classes.includes('wl-card') || classes.includes('wl-infotainment-card')) continue;
    if (cardBrand !== brand || !/^kontrolka-[a-z\d-]+$/.test(id) || ids.has(id) || openCard) {
      throw new Error(`Unexpected warning card ${id} in ${file}`);
    }
    ids.add(id);
    openCard = { id, start: tag.index + markup.length };
  }
  if (openCard || warningsDepth || !cards.length) throw new Error(`Incomplete warning catalogue ${file}`);
  return cards;
}

// Identify aliases from the displayed warning and its known Czech fragment.
// Dashboard markings with a different meaning keep their own search family.
const familyRules = [
  ['oil_pressure', /^(?:a|oil-pressure|vwcv-oil-pressure-flashing)$/, /tlak motorového oleje/i],
  ['oil_level', /^(?:toledo-oil-level|leon-oil-level)$/, /hladina (?:motorového )?oleje/i],
  ['battery', /^(?:j|audi-12v-system-red|ev-12v-red|ev-12v-yellow-connection|ev-12v-yellow-replace|enyaq-12v-charge-fault|vwcv-battery-charge-fault)$/, /akumulátor|dobíjení|elektrická soustava|12v/i],
  ['coolant', /^(?:c|coolant|vw-c|enyaq-coolant|toledo-coolant-cold|toledo-coolant-red|ev-coolant)$/, /chlad|chlaz|motor ještě není zahřátý/i],
  ['brakes', /^(?:d|e|brake-fault|brake-fluid|pads-worn|parking-applied|brake-servo|caddy-brake-servo-yellow-restricted|mii-foot-brake)$/, /brzd/i],
  ['parking_brake', /^parking-applied$/, /parkovací brzda/i],
  ['engine', /^(?:f|mil-steady)$/, /emisní systém|řízení motoru/i],
  ['tyre', /^(?:i|tpms-low|audi-tpms-fault)$/, /pneumatik|tpms/i],
  ['abs', /^(?:abs|abs-fault)$/, /\bABS\b/i],
  ['airbag', /^(?:airbag|airbag-fault|airbag-diagnostic-off)$/, /airbag/i],
  ['steering', /^(?:steering-red|steering-yellow|vwcv-steering-red|vwcv-steering-yellow)$/, /řízení/i],
  ['epc', /^epc$/, /\bEPC\b/i],
  ['dpf', /^(?:h|vw-h)$/, /filtr pevných částic|\bDPF\b/i],
  ['adblue', /^adblue(?:-|$)/, /\bAdBlue\b/i],
  ['glow', /^(?:glow|glow-preheat|glow-fault)$/, /žhavení|spirála/i],
];

function families(card) {
  const key = card.id.slice('kontrolka-'.length);
  const suffix = `-${card.brand}`;
  const symbol = key.endsWith(suffix) ? key.slice(0, -suffix.length) : key;
  const result = familyRules.filter(([, id]) => id.test(symbol)).map(([family, , title]) => {
    if (!title.test(card.title)) throw new Error(`Verify ${family} classification for ${card.id}`);
    return family;
  });
  if (result.includes('brakes') && /\/brake-(?:cervena|zluta)\.svg$/.test(card.image ?? '')) {
    result.push('circle_exclamation');
  }
  return result;
}

// Shared with check-guide-coverage.py. Only real translations belong in search.
const czechOnlyGuides = new Set(JSON.parse(readFileSync(new URL('./czech-only-guides.json', import.meta.url), 'utf8')));
const catalogueSlugs = new Set(brands.map(brand => `kontrolky-${brand}`));
const supplements = JSON.parse(readFileSync(new URL('./guide-supplements.json', import.meta.url), 'utf8'));
const guideKeywords = {
  'skoda-fabia-4': {
    cs: ['Škoda Fabia rady pro řidiče', 'Škoda Fabia (4. generace) návod k obsluze', 'Škoda Fabia nejčastější problémy', 'fabia 4 rady', 'rady pro fabia 4', 'rady fabia 4', 'fabia 4 návod', 'návod fabia 4', 'fabia 4 problémy', 'fabia 4 poradna', 'fabia iv rady', 'rady pro fabia iv', 'rady fabia iv', 'fabia iv návod', 'návod fabia iv', 'fabia iv problémy', 'fabia iv poradna', 'fabia čtvrté generace rady', 'rady pro fabia čtvrté generace', 'rady fabia čtvrté generace', 'fabia čtvrté generace návod', 'návod fabia čtvrté generace', 'fabia čtvrté generace problémy', 'fabia čtvrté generace poradna'],
  },
  'skoda-scala': {
    cs: ['Škoda Scala rady pro řidiče', 'Škoda Scala návod k obsluze', 'Škoda Scala nejčastější problémy', 'scala rady', 'rady pro scala', 'rady scala', 'scala návod', 'návod scala', 'scala problémy', 'scala poradna'],
  },
  'skoda-kamiq': {
    cs: ['Škoda Kamiq rady pro řidiče', 'Škoda Kamiq návod k obsluze', 'Škoda Kamiq nejčastější problémy', 'kamiq rady', 'rady pro kamiq', 'rady kamiq', 'kamiq návod', 'návod kamiq', 'kamiq problémy', 'kamiq poradna'],
  },
  'skoda-karoq': {
    cs: ['Škoda Karoq rady pro řidiče', 'Škoda Karoq návod k obsluze', 'Škoda Karoq nejčastější problémy', 'karoq rady', 'rady pro karoq', 'rady karoq', 'karoq návod', 'návod karoq', 'karoq problémy', 'karoq poradna'],
  },
  'skoda-octavia-4': {
    cs: ['Škoda Octavia IV rady pro řidiče', 'Škoda Octavia IV návod k obsluze', 'Škoda Octavia IV nejčastější problémy', 'octavia 4 rady', 'rady pro octavia 4', 'rady octavia 4', 'octavia 4 návod', 'návod octavia 4', 'octavia 4 problémy', 'octavia 4 poradna', 'octavia iv rady', 'rady pro octavia iv', 'rady octavia iv', 'octavia iv návod', 'návod octavia iv', 'octavia iv problémy', 'octavia iv poradna', 'octavia čtvrté generace rady', 'rady pro octavia čtvrté generace', 'rady octavia čtvrté generace', 'octavia čtvrté generace návod', 'návod octavia čtvrté generace', 'octavia čtvrté generace problémy', 'octavia čtvrté generace poradna'],
  },
  'skoda-superb-4': {
    cs: ['Škoda Superb rady pro řidiče', 'Škoda Superb (4. generace) návod k obsluze', 'Škoda Superb nejčastější problémy', 'superb 4 rady', 'rady pro superb 4', 'rady superb 4', 'superb 4 návod', 'návod superb 4', 'superb 4 problémy', 'superb 4 poradna', 'superb iv rady', 'rady pro superb iv', 'rady superb iv', 'superb iv návod', 'návod superb iv', 'superb iv problémy', 'superb iv poradna', 'superb čtvrté generace rady', 'rady pro superb čtvrté generace', 'rady superb čtvrté generace', 'superb čtvrté generace návod', 'návod superb čtvrté generace', 'superb čtvrté generace problémy', 'superb čtvrté generace poradna'],
  },
  'skoda-kodiaq-2': {
    cs: ['Škoda Kodiaq rady pro řidiče', 'Škoda Kodiaq (2. generace) návod k obsluze', 'Škoda Kodiaq nejčastější problémy', 'kodiaq 2 rady', 'rady pro kodiaq 2', 'rady kodiaq 2', 'kodiaq 2 návod', 'návod kodiaq 2', 'kodiaq 2 problémy', 'kodiaq 2 poradna', 'kodiaq druhé generace rady', 'rady pro kodiaq druhé generace', 'rady kodiaq druhé generace', 'kodiaq druhé generace návod', 'návod kodiaq druhé generace', 'kodiaq druhé generace problémy', 'kodiaq druhé generace poradna'],
  },
  'skoda-enyaq': {
    cs: ['Škoda Enyaq rady pro řidiče', 'Škoda Enyaq návod k obsluze', 'Škoda Enyaq nejčastější problémy', 'enyaq rady', 'rady pro enyaq', 'rady enyaq', 'enyaq návod', 'návod enyaq', 'enyaq problémy', 'enyaq poradna'],
  },
  'skoda-elroq': {
    cs: ['Škoda Elroq rady pro řidiče', 'Škoda Elroq návod k obsluze', 'Škoda Elroq nejčastější problémy', 'elroq rady', 'rady pro elroq', 'rady elroq', 'elroq návod', 'návod elroq', 'elroq problémy', 'elroq poradna'],
  },
  'skoda-epiq': {
    cs: ['Škoda Epiq rady pro řidiče', 'Škoda Epiq návod k obsluze', 'Škoda Epiq nejčastější problémy', 'epiq rady', 'rady pro epiq', 'rady epiq', 'epiq návod', 'návod epiq', 'epiq problémy', 'epiq poradna'],
  },
  'skoda-peaq': {
    cs: ['Škoda Peaq rady pro řidiče', 'Škoda Peaq návod k obsluze', 'Škoda Peaq nejčastější problémy', 'peaq rady', 'rady pro peaq', 'rady peaq', 'peaq návod', 'návod peaq', 'peaq problémy', 'peaq poradna'],
  },
  'seat-ibiza': {
    cs: ['SEAT Ibiza rady pro řidiče', 'SEAT Ibiza návod k obsluze', 'SEAT Ibiza nejčastější problémy', 'ibiza rady', 'rady pro ibiza', 'rady ibiza', 'ibiza návod', 'návod ibiza', 'ibiza problémy', 'ibiza poradna'],
  },
  'seat-arona': {
    cs: ['SEAT Arona rady pro řidiče', 'SEAT Arona návod k obsluze', 'SEAT Arona nejčastější problémy', 'arona rady', 'rady pro arona', 'rady arona', 'arona návod', 'návod arona', 'arona problémy', 'arona poradna'],
  },
  'seat-leon': {
    cs: ['SEAT Leon rady pro řidiče', 'SEAT Leon (4. generace) návod k obsluze', 'SEAT Leon nejčastější problémy', 'seat leon rady', 'rady pro seat leon', 'rady seat leon', 'seat leon návod', 'návod seat leon', 'seat leon problémy', 'seat leon poradna'],
  },
  'seat-ateca': {
    cs: ['SEAT Ateca rady pro řidiče', 'SEAT Ateca návod k obsluze', 'SEAT Ateca nejčastější problémy', 'ateca rady', 'rady pro ateca', 'rady ateca', 'ateca návod', 'návod ateca', 'ateca problémy', 'ateca poradna'],
  },
  'cupra-formentor': {
    cs: ['CUPRA Formentor rady pro řidiče', 'CUPRA Formentor návod k obsluze', 'CUPRA Formentor nejčastější problémy', 'formentor rady', 'rady pro formentor', 'rady formentor', 'formentor návod', 'návod formentor', 'formentor problémy', 'formentor poradna'],
  },
  'cupra-leon': {
    cs: ['CUPRA Leon rady pro řidiče', 'CUPRA Leon návod k obsluze', 'CUPRA Leon nejčastější problémy', 'cupra leon rady', 'rady pro cupra leon', 'rady cupra leon', 'cupra leon návod', 'návod cupra leon', 'cupra leon problémy', 'cupra leon poradna'],
  },
  'cupra-terramar': {
    cs: ['CUPRA Terramar rady pro řidiče', 'CUPRA Terramar návod k obsluze', 'CUPRA Terramar nejčastější problémy', 'terramar rady', 'rady pro terramar', 'rady terramar', 'terramar návod', 'návod terramar', 'terramar problémy', 'terramar poradna'],
  },
  'cupra-born': {
    cs: ['CUPRA Born rady pro řidiče', 'CUPRA Born návod k obsluze', 'CUPRA Born nejčastější problémy', 'cupra born rady', 'rady pro cupra born', 'rady cupra born', 'cupra born návod', 'návod cupra born', 'cupra born problémy', 'cupra born poradna'],
  },
  'cupra-tavascan': {
    cs: ['CUPRA Tavascan rady pro řidiče', 'CUPRA Tavascan návod k obsluze', 'CUPRA Tavascan nejčastější problémy', 'tavascan rady', 'rady pro tavascan', 'rady tavascan', 'tavascan návod', 'návod tavascan', 'tavascan problémy', 'tavascan poradna'],
  },
  'cupra-raval': {
    cs: ['CUPRA Raval rady pro řidiče', 'CUPRA Raval návod k obsluze', 'CUPRA Raval nejčastější problémy', 'raval rady', 'rady pro raval', 'rady raval', 'raval návod', 'návod raval', 'raval problémy', 'raval poradna'],
  },
  'vw-multivan': {
    cs: ['Volkswagen Multivan rady pro řidiče', 'Volkswagen Multivan (T7) návod k obsluze', 'Volkswagen Multivan nejčastější problémy', 'multivan rady', 'rady pro multivan', 'rady multivan', 'multivan návod', 'návod multivan', 'multivan problémy', 'multivan poradna'],
  },
  'audi-q7-asistent-jizdy-ze-svahu': {
    cs: ['Audi Q7 asistent jízdy ze svahu', 'Audi Q7 asistent sjíždění svahu', 'Audi Q7 offroad sjezd z kopce'],
  },
  'audi-q7-digitalni-klic': {
    cs: ['Audi Q7 digitální klíč', 'Audi Q7 telefon jako klíč', 'Audi Q7 výměna telefonu digitální klíč'],
  },
  'audi-q7-nabijeni-telefonu': {
    cs: ['Audi Q7 nabíjení telefonu', 'Audi Q7 mobil se nenabíjí', 'Audi Q7 bezdrátové nabíjení mobilu'],
  },
  'audi-q7-palubni-kamera': {
    cs: ['Audi Q7 palubní kamera', 'Audi Q7 palubní kamera nenahrává', 'Audi Q7 záznam z autokamery'],
  },
  'audi-q7-parkovani-myaudi': {
    cs: ['Audi Q7 parkování přes myAudi', 'Audi Q7 dálkové parkování telefonem', 'Audi Q7 vyparkování přes aplikaci'],
  },
  'audi-q7-sedacka-treti-rada': {
    cs: ['Audi Q7 dětská sedačka ve třetí řadě', 'Audi Q7 autosedačka třetí řada', 'Audi Q7 opěrná noha třetí řada'],
  },
  'nerovnomerne-opotrebeni-pneumatik': {
    cs: ['pilka na zadní nápravě', 'zubaté pneumatiky', 'oskákané gumy', 'nerovnoměrné opotřebení pneumatik', 'sjetý okraj'],
    en: ['heel and toe wear', 'tyre cupping', 'uneven tire wear', 'rear tyre noise'],
    de: ['Sägezahnbildung', 'ungleichmäßig abgefahrene Reifen', 'Auswaschungen', 'Hinterreifen brummen'],
  },
  'kapaliny-do-ostrikovacu': {
    cs: ['ostřikovače', 'kapalina do ostřikovačů', 'směs do ostřikovačů'],
    en: ['washer fluid', 'screenwash'],
    de: ['Wischwasser', 'Scheibenreiniger'],
  },
  'acc-front-assist-nedostupny': {
    cs: ['Travel Assist není dostupný', 'Travel Assist pořád žádá držet volant'],
    en: ['Travel Assist unavailable', 'Travel Assist keeps asking to hold the steering wheel'],
    de: ['Travel Assist nicht verfügbar', 'Travel Assist fordert ständig Hände ans Lenkrad'],
  },
  aquaplaning: {
    cs: ['aquaplaning', 'akvaplaning', 'auto plave na vodě', 'auto klouže po vodě', 'auto nereaguje na řízení na mokru'],
    en: ['aquaplaning', 'hydroplaning', 'car loses grip on a wet road', 'car skids on standing water', 'steering feels light in the rain'],
    de: ['Aquaplaning', 'Wasserglätte', 'Auto schwimmt auf Wasser auf', 'Lenkung reagiert bei Starkregen nicht'],
  },
  'adblue-a-odpocet-do-zakazu-startu': {
    cs: ['plná nádrž AdBlue odpočet', 'odpočet AdBlue po dolití', 'dolil jsem AdBlue a hláška nezmizela',
      'nízká hladina AdBlue', 'doplnit AdBlue', 'odpočet AdBlue běží po doplnění', 'AdBlue plná nádrž',
      'porucha SCR'],
    en: ['AdBlue countdown with a full tank', 'AdBlue countdown after topping up', 'AdBlue warning after refill',
      'low AdBlue level', 'top up AdBlue', 'AdBlue full tank', 'SCR fault'],
    de: ['AdBlue Countdown trotz vollem Tank', 'AdBlue Restreichweite trotz vollem Tank',
      'AdBlue Warnung nach dem Nachfüllen', 'AdBlue Füllstand niedrig', 'AdBlue nachfüllen', 'AdBlue Tank voll',
      'SCR Störung'],
  },
  'auto-nestartuje': {
    cs: ['start stop motor znovu nenastartuje', 'start stop vypnul motor a nenaskočí'],
    en: ['start stop will not restart the engine', 'engine will not restart after start stop'],
    de: ['Start Stopp startet den Motor nicht mehr', 'Motor springt nach Start Stopp nicht an'],
  },
  'auto-netopi-ventilator-fouka': {
    cs: ['auto topí jen na jedné straně', 'topení netopí na straně spolujezdce', 'u spolujezdce fouká studený vzduch'],
    en: ['car heater only works on one side', 'one side of the car heater blows cold',
      'passenger side heater blows cold'],
    de: ['Heizung heizt nur auf einer Seite', 'Auto heizt nur auf einer Seite', 'Heizung auf der Beifahrerseite kalt'],
  },
  'auto-se-houpe-nebo-je-nestabilni': {
    cs: ['tlumiče', 'opotřebované tlumiče', 'auto se houpe', 'auto plave', 'nestabilní auto',
      'DCC tvrdý podvozek', 'DCC hlásí závadu', 'adaptivní tlumiče DCC'],
    en: ['shock absorbers', 'worn shock absorbers', 'car keeps bouncing', 'car feels unstable',
      'DCC suspension feels stiff', 'DCC suspension fault', 'DCC adaptive dampers'],
    de: ['Stoßdämpfer', 'verschlissene Stoßdämpfer', 'Auto schaukelt', 'Auto schwimmt', 'instabiles Fahrverhalten',
      'DCC Fahrwerk zu hart', 'DCC Fahrwerk Störung', 'adaptive DCC Dämpfer'],
  },
  'auto-tahne-ke-strane': {
    cs: ['vibrace volantu', 'volant se třese', 'vibrace volantu při určité rychlosti'],
    en: ['steering wheel vibration', 'steering wheel shakes', 'steering wheel shakes at certain speeds'],
    de: ['Lenkrad vibriert', 'Lenkrad flattert', 'Lenkrad vibriert bei bestimmter Geschwindigkeit'],
  },
  'auto-v-hluboke-vode': {
    cs: ['auto v hluboké vodě', 'průjezd hlubokou vodou', 'auto po průjezdu hlubokou vodou', 'auto zhaslo ve vodě', 'zatopené auto'],
    en: ['car in deep water', 'drove through deep water', 'car stalled in water', 'flooded car'],
    de: ['Auto im tiefen Wasser', 'durch tiefes Wasser gefahren', 'Auto im Wasser ausgegangen', 'Auto im Hochwasser', 'Auto nach Wasserdurchfahrt'],
  },
  'auto-v-mycce': {
    cs: ['myčka', 'automyčka', 'pásová myčka', 'portálová myčka', 'myčka s dopravníkem', 'auto hold v myčce', 'neutrál v myčce'],
    en: ['conveyor car wash', 'car wash conveyor', 'automatic car wash', 'rollover car wash', 'car wash neutral', 'auto hold in a car wash'],
    de: ['Waschstraße', 'Portalwaschanlage', 'Waschanlage mit Förderband', 'Auto Hold in der Waschanlage', 'Leerlauf in der Waschstraße'],
  },
  'auto-ztraci-vykon': {
    cs: ['vířivé klapky sání', 'závada klapek v sání TDI', 'EGR nebo DPF', 'zanesené sání TDI',
      'ztráta výkonu TDI EGR DPF', 'klapky sání 2.0 TSI', 'závada klapek v sání TFSI'],
    en: ['intake swirl flaps', 'TDI intake flap fault', 'EGR or DPF', 'blocked TDI intake', 'TDI power loss EGR DPF',
      '2.0 TSI intake manifold flaps', 'TFSI intake flap fault'],
    de: ['Drallklappen im Ansaugtrakt', 'TDI Saugrohrklappen Fehler', 'AGR oder DPF', 'TDI Ansaugtrakt zugesetzt',
      'TDI Leistungsverlust AGR DPF', '2.0 TSI Saugrohrklappen', 'TFSI Saugrohrklappen Fehler'],
  },
  'brzdova-kapalina': {
    cs: ['výměna brzdové kapaliny', 'odvzdušnění ABS po výměně brzdové kapaliny'],
    en: ['brake fluid replacement', 'ABS bleeding after brake fluid replacement'],
    de: ['Bremsflüssigkeit wechseln', 'ABS entlüften nach Bremsflüssigkeitswechsel'],
  },
  'brzdeni-v-dlouhem-sjezdu': {
    cs: ['dlouhý sjezd', 'jak brzdit v dlouhém sjezdu', 'brzdění z kopce', 'brzdění motorem z kopce',
      'přehřáté brzdy z kopce', 'přehřátí brzd při sjezdu'],
    en: ['braking downhill', 'engine braking downhill', 'braking on a long descent', 'brakes overheating downhill', 'brake fade on a descent'],
    de: ['Bremsen bei langem Gefälle', 'Bremsen bei langer Bergabfahrt', 'bergab bremsen', 'Motorbremse bergab',
      'überhitzte Bremsen bei der Bergabfahrt'],
  },
  'brzdovy-pedal-ztvrdl-nebo-se-propada': {
    cs: ['brzdový pedál jde až na podlahu', 'auto vůbec nebrzdí', 'pedál jde až na zem',
      'pedál brzdy se propadl', 'měkká brzda', 'tvrdý pedál brzdy', 'pedál je tvrdý auto nebrzdí', 'nejde brzdit'],
    en: ['brake pedal goes to the floor', 'car has no brakes', 'brake pedal sinks to the floor',
      'hard brake pedal', 'soft brake pedal', 'brakes failed', 'brakes not working', 'I cannot brake'],
    de: ['Bremspedal geht bis zum Boden', 'Auto bremst gar nicht', 'Bremspedal fällt durch',
      'Bremspedal ist hart', 'Bremspedal ist weich', 'Bremsen funktionieren nicht', 'ich kann nicht bremsen'],
  },
  'brzdy-hluci-nebo-vibruji': {
    cs: ['první jízda po výměně destiček', 'záběh nových brzdových destiček'],
    en: ['first drive after brake pad replacement', 'running in new brake pads'],
    de: ['erste Fahrt nach Wechsel der Bremsbeläge', 'neue Bremsbeläge einfahren'],
  },
  'cervena-kontrolka-ecall': {
    cs: ['eCall', 'závada tísňového volání', 'závada nouzového volání', 'chyba SOS', 'porucha SOS',
      'SOS svítí červeně', 'červená kontrolka SOS',
      'chyba OCU a SOS', 'OCU a SOS', 'OCU SOS', 'OCU eCall', 'OCU a eCall', 'OCU a závada tísňového volání',
      'OCU chyba SOS', 'SOS porucha', 'SOS chyba'],
    en: ['eCall', 'emergency call system fault', 'emergency call warning', 'SOS malfunction', 'SOS error',
      'SOS light is red', 'red SOS warning light',
      'OCU SOS fault', 'OCU and SOS', 'OCU SOS', 'OCU eCall', 'OCU and eCall', 'OCU emergency call fault',
      'OCU eCall warning', 'SOS fault'],
    de: ['eCall', 'Notruffunktion gestört', 'Notrufsystem Störung', 'SOS Störung', 'SOS Fehler', 'SOS leuchtet rot',
      'rote SOS Warnleuchte',
      'OCU SOS Störung', 'OCU und SOS', 'OCU SOS', 'OCU eCall', 'OCU und eCall', 'OCU und Notruf',
      'OCU Notruf Störung'],
  },
  'chladici-kapaliny': {
    cs: ['G13', 'G12evo', 'G12 evo', 'G13 nebo G12evo', 'mohu smíchat G13 a G12evo',
      'dolil jsem jinou chladicí kapalinu', 'špatná chladicí kapalina po dolití'],
    en: ['G13', 'G12evo', 'G12 evo', 'G13 or G12evo', 'can I mix G13 and G12evo', 'topped up with the wrong coolant'],
    de: ['G13', 'G12evo', 'G12 evo', 'G13 oder G12evo', 'G13 und G12evo mischen', 'falsches Kühlmittel nachgefüllt'],
  },
  'cisteni-vyfukovych-plynu': {
    cs: ['DPF', 'GPF', 'OPF', 'filtr pevných částic', 'kontrolka filtru pevných částic', 'kontrolka DPF', 'regenerace DPF'],
    en: ['DPF', 'GPF', 'OPF', 'particulate filter', 'diesel particulate filter', 'petrol particulate filter', 'DPF warning', 'DPF regeneration'],
    de: ['DPF', 'GPF', 'OPF', 'Partikelfilter', 'Dieselpartikelfilter', 'Ottopartikelfilter', 'DPF-Warnleuchte', 'DPF-Regeneration'],
  },
  'co-delat-po-neuspesne-stk': {
    cs: ['neúspěšná STK', 'auto neprošlo STK', 'vážná závada na STK', 'nebezpečná závada na STK', 'opakovaná STK', 'STK B', 'STK C'],
    en: ['failed Czech vehicle inspection', 'failed Czech STK', 'major defect at Czech STK', 'dangerous defect at Czech STK', 'Czech STK retest'],
    de: ['tschechische STK nicht bestanden', 'STK nicht bestanden', 'gefährlicher Mangel bei der STK', 'erheblicher Mangel bei der STK', 'STK Nachprüfung'],
  },
  'co-znamena-chybovy-kod': {
    cs: ['OBD', 'čtečka OBD', 'ODIS', 'SVM', 'TPI', 'jaký je rozdíl mezi OBD a ODIS', 'diagnostika ODIS',
      'ODIS vs OBD', 'technické produktové informace', 'správa verzí softwaru', 'SFD', 'SFD2', 'ochrana diagnostiky SFD'],
    en: ['OBD', 'OBD reader', 'ODIS', 'SVM', 'TPI', 'OBD reader versus ODIS', 'ODIS diagnostics', 'ODIS vs OBD',
      'technical product information', 'software version management', 'SFD', 'SFD2', 'SFD diagnostic protection'],
    de: ['OBD', 'OBD Lesegerät', 'ODIS', 'SVM', 'TPI', 'Unterschied zwischen OBD und ODIS', 'ODIS Diagnose',
      'ODIS oder OBD', 'technische Produktinformationen', 'Software Versionsmanagement', 'SFD', 'SFD2', 'Fahrzeugdiagnose Schutz SFD'],
  },
  'kontrola-auta-po-nehode': {
    cs: ['skryté škody po nehodě', 'skryté poškození po nehodě', 'co zkontrolovat po nehodě', 'kontrola auta po bouračce', 'radar po nárazu'],
    en: ['hidden damage after a crash', 'post accident inspection', 'radar after a collision'],
    de: ['versteckte Unfallschäden', 'Kontrolle nach einem Unfall', 'Radar nach Aufprall'],
  },
  'dopravni-nehoda-v-cesku': {
    cs: ['dopravní nehoda', 'autonehoda', 'bouračka', 'naboural jsem', 'kdy volat policii', 'střet se zvěří', 'potvrzení po střetu se zvěří'],
    en: ['road accident in Czechia', 'car accident in the Czech Republic', 'road traffic collision', 'when to call the police',
      'collision with a wild animal', 'wildlife collision confirmation'],
    de: ['Verkehrsunfall in Tschechien', 'Autounfall in Tschechien', 'Unfall in Tschechien', 'wann die Polizei rufen', 'Wildunfall', 'Bestätigung nach einem Wildunfall'],
  },
  'dopravni-nehoda-v-zahranici': {
    cs: ['ťukanec v zahraničí', 'dopravní nehoda v zahraničí', 'nehoda v zahraničí', 'bouračka v zahraničí', 'dopravní nehoda v Německu', 'nehoda v Rakousku', 'evropský záznam o nehodě v zahraničí'],
    en: ['road accident abroad', 'car accident abroad', 'road traffic collision abroad', 'car accident in Germany', 'road accident in Austria', 'European accident statement abroad'],
    de: ['Unfall im Ausland', 'Verkehrsunfall im Ausland', 'Autounfall im Ausland', 'Verkehrsunfall in Österreich', 'Autounfall in Deutschland', 'Europäischer Unfallbericht im Ausland'],
  },
  'dvere-nejdou-bezpecne-zavrit': {
    cs: ['dveře nejdou zavřít', 'dveře auta nejdou zavřít', 'dveře nezaklapnou',
      'dveře nedrží zavřené', 'dveře nedovírají', 'dveře se odrážejí při zavírání',
      'dveře se za jízdy otevřely', 'zámek dveří nezaklapne', 'dveře co nedrží zavřené'],
    en: ['car door won\'t close', 'car door will not close', 'door won\'t latch',
      'door will not latch', 'car door bounces back when closing', 'car door won\'t stay shut',
      'door opens while driving', 'soft close door not closing'],
    de: ['Autotür geht nicht zu', 'Autotür schließt nicht', 'Tür rastet nicht ein',
      'Tür springt beim Schließen wieder auf', 'Autotür bleibt nicht zu', 'Autotür fällt nicht ins Schloss',
      'Tür geht während der Fahrt auf'],
  },
  'dvirka-palivove-nadrze-nejdou-otevrit': {
    cs: ['zaseknutá dvířka nádrže', 'zaseknuté dvířka nádrže', 'nejdou otevřít dvířka nádrže',
      'nejde otevřít víčko nádrže', 'zamrzlá dvířka palivové nádrže',
      'zamrzlá klapka nádrže', 'zamrzlé víčko nádrže', 'přimrzlá klapka palivové nádrže',
      'klapka nádrže je zamrzlá', 'přimrzlá dvířka nádrže', 'nouzové odemčení víčka paliva'],
    en: ['fuel filler flap stuck', 'fuel flap won\'t open', 'can\'t open fuel door', 'fuel filler door won\'t open',
      'frozen fuel flap',
      'frozen fuel filler flap', 'fuel flap frozen shut', 'fuel door frozen shut', 'frozen fuel filler door',
      'fuel flap emergency release'],
    de: ['Tankklappe klemmt', 'Tankklappe geht nicht auf', 'Tankklappe öffnet nicht',
      'Tankklappe lässt sich nicht öffnen', 'Tankklappe eingefroren',
      'Tankklappe festgefroren', 'festgefrorene Tankklappe', 'Tankklappe ist vereist', 'Tankdeckel eingefroren',
      'Tankklappe Notentriegelung'],
  },
  'elektricke-okno-se-vraci-nebo-nejde-zavrit': {
    cs: ['elektrické okno se vrací', 'okno nejde zavřít', 'okno nejde dovřít',
      'okno se při zavírání vrací', 'sklo spadlo do dveří', 'přimrzlé okno auta',
      'nefunguje stahování okna', 'nefunguje zavírání okna jedním dotykem', 'okno po vybité baterii'],
    en: ['electric window will not close', 'car window won\'t close', 'window goes back down when closing',
      'power window goes back down', 'power window not working', 'car window dropped into door',
      'car window frozen shut', 'one-touch window closing not working',
      'car window after flat battery'],
    de: ['elektrisches Fenster schließt nicht', 'Autofenster geht nicht zu', 'Fenster fährt wieder runter',
      'Fenster fährt beim Schließen zurück', 'Fensterheber funktioniert nicht',
      'Fensterscheibe in die Tür gefallen', 'Autofenster festgefroren', 'Schließautomatik am Fenster funktioniert nicht',
      'Fensterheber nach leerer Batterie'],
  },
  'elektricke-viko-kufru-zlobi': {
    cs: ['elektrické víko kufru', 'elektrické víko kufru nedrží nahoře', 'víko kufru padá',
      'elektrické víko se zastavuje', 'elektrický kufr se neotevře celý', 'kufr nedrží otevřený',
      'elektrické páté dveře se zastaví', 'víko kufru se samo zavírá', 'páté dveře nedrží nahoře'],
    en: ['electric tailgate', 'power liftgate', 'electric tailgate stops opening',
      'electric boot lid won\'t stay open', 'boot lid keeps dropping', 'tailgate won\'t stay up',
      'power liftgate stops halfway', 'tailgate drops after opening', 'tailgate closes by itself'],
    de: ['elektrische Heckklappe', 'elektrische Heckklappe stoppt', 'Heckklappe bleibt nicht oben',
      'elektrische Heckklappe geht nicht ganz auf', 'Heckklappe fällt herunter', 'Heckklappe bleibt nicht offen',
      'Heckklappe geht von selbst zu', 'Kofferraumklappe hält nicht oben'],
  },
  'elektromobil-omezil-vykon': {
    cs: ['elektromobil omezil výkon', 'omezený výkon elektromobilu', 'elektromobil ztrácí výkon', 'želva a omezený výkon elektromobilu',
      'želva', 'žlutá želva', 'žlutá kontrolka želvy', 'oranžová želva',
      'svítí červená želva', 'svítí mi červená želva', 'červená kontrolka želvy'],
    en: ['electric car reduced power', 'EV power limited', 'EV loses power while driving', 'EV turtle light and reduced power',
      'turtle', 'yellow turtle', 'amber turtle', 'orange turtle', 'red turtle light', 'red turtle warning light'],
    de: ['Elektroauto hat weniger Leistung', 'Elektroauto Leistung reduziert', 'Elektroauto verliert Leistung während der Fahrt', 'Schildkröte und reduzierte Fahrleistung beim Elektroauto',
      'Schildkröte', 'gelbe Schildkröte', 'gelbes Schildkrötensymbol',
      'rote Schildkröte leuchtet', 'leuchtet die rote Schildkröte', 'rotes Schildkrötensymbol'],
  },
  'infotainment-nefunguje-spravne': {
    cs: ['MIB3', 'MIB3 zamrzá', 'infotainment se restartuje', 'restart infotainmentu', 'MIB 3', 'MIB3 se restartuje',
      'OCU', 'komunikační jednotka OCU', 'chyba komunikační jednotky', 'restartuje se infotainment',
      'infotainment se pořád restartuje', 'infotainment MIB3 restart', 'co je OCU ve voze',
      'nefunguje online komunikační jednotka',
      'parkovací senzory hlásí překážku', 'kamera funguje ale parkovací senzory ne'],
    en: ['MIB3', 'MIB3 keeps rebooting', 'infotainment keeps restarting', 'infotainment system restart', 'MIB 3',
      'MIB3 freezing',
      'OCU', 'online communication unit', 'online connectivity unit', 'OCU connectivity fault',
      'restarting infotainment', 'infotainment reboots', 'MIB3 reboot', 'what is the OCU', 'OCU not responding',
      'parking sensors warn with no obstacle', 'camera works but parking sensors do not'],
    de: ['MIB3', 'MIB3 friert ein', 'Infotainment startet immer wieder neu', 'Infotainment Neustart', 'MIB 3',
      'MIB3 startet neu',
      'OCU', 'Kommunikationssteuergerät OCU', 'Online-Kommunikationseinheit', 'OCU Verbindungsfehler',
      'Infotainment startet neu', 'Infotainment hängt sich auf', 'Infotainment startet ständig neu', 'was ist OCU',
      'was ist die OCU', 'Online Connectivity Unit',
      'Parksensoren melden Hindernis', 'Kamera funktioniert aber Parksensoren nicht'],
  },
  'jizda-s-manualem-a-dsg': {
    cs: ['jízda s DSG', 'popojíždění s DSG', 'jak jezdit s DSG v koloně', 'DSG na semaforu', 'rozjezd do kopce s manuálem', 'parkování s automatem',
      'plachtění DSG', 'volnoběžka DSG'],
    en: ['driving with DSG', 'how to drive DSG in traffic', 'DSG at traffic lights', 'hill start with a manual gearbox', 'parking with an automatic gearbox',
      'DSG coasting', 'DSG freewheeling'],
    de: ['mit DSG fahren', 'DSG im Stau', 'DSG an der Ampel', 'Anfahren am Berg mit Schaltgetriebe', 'Parken mit Automatik',
      'DSG Freilauf', 'Segeln mit DSG'],
  },
  'jizda-s-privesem-nebo-karavanem': {
    cs: ['jízda s přívěsem', 'jaký řidičák na přívěs', 'přívěs a karavan', 'řidičák na karavan', 'B96', 'svislé zatížení koule'],
    en: ['towing a trailer', 'towing a caravan', 'Czech trailer driving licence', 'B96', 'towball noseweight'],
    de: ['Anhänger ziehen', 'Wohnwagen ziehen', 'tschechischer Führerschein für Anhänger', 'B96', 'Stützlast'],
  },
  'kdy-menit-rozvody': {
    cs: ['řemen olejového čerpadla', 'řemínek olejového čerpadla v oleji'],
    en: ['oil pump drive belt', 'TDI oil pump belt in oil'],
    de: ['Ölpumpenriemen', 'Zahnriemen der Ölpumpe im Ölbad'],
  },
  'keyless-nereaguje-na-kliku': {
    cs: ['vybitá baterie v klíči', 'nouzové odemčení auta', 'zamrzlý zámek auta', 'přimrzlé dveře auta'],
    en: ['flat key fob battery', 'emergency car unlocking', 'frozen car lock', 'frozen car door'],
    de: ['Schlüsselbatterie leer', 'Notentriegelung der Autotür', 'Autoschloss vereist', 'Autotür festgefroren'],
  },
  'klimatizace-prestava-chladit': {
    cs: ['klimatizace nechladí', 'klima nechladí', 'klimatizace přestala chladit', 'zápach z ventilace', 'smrdí klimatizace'],
    en: ['air conditioning not cooling', 'car air conditioning stopped cooling', 'AC not cooling', 'musty smell from vents', 'car air conditioning smells'],
    de: ['Klimaanlage kühlt nicht', 'Klimaanlage kühlt nicht mehr', 'Klima kühlt nicht', 'Klimaanlage riecht muffig', 'muffiger Geruch aus der Lüftung'],
  },
  'kontrola-auta-pred-delsi-cestou': {
    cs: ['delší odstavení auta', 'auto stálo několik týdnů'],
    en: ['car parked for weeks', 'checks after long term car storage'],
    de: ['Auto stand mehrere Wochen', 'Auto nach langer Standzeit prüfen'],
  },
  'koroze-napravnice-a-ramen': {
    cs: ['koroze nápravnice', 'koroze zadní nápravnice', 'rez na nápravnici', 'prorezlé rameno',
      'rez na rameni nápravy', 'rez zadní nápravy', 'povrchová rez na podvozku', 'rez na podvozku po zimě'],
    en: ['subframe rust', 'rear subframe corrosion', 'rusty rear subframe', 'suspension arm corrosion',
      'corroded control arm', 'surface rust on suspension', 'rust underneath the car after winter'],
    de: ['Korrosion am Achsträger', 'Rost am Hinterachsträger', 'Hinterachsträger rostet', 'Querlenker korrodiert',
      'Rost am Querlenker', 'Hinterachse rostet', 'oberflächlicher Rost am Fahrwerk',
      'Rost am Unterboden nach dem Winter'],
  },
  'kour-nebo-pozar-auta': {
    cs: ['kouř zpod kapoty', 'kouř z motoru', 'kouří se zpod kapoty', 'hoří auto', 'hoří mi auto',
      'auto je v plamenech', 'auto v plamenech', 'auto začalo hořet', 'požár vozidla',
      'auto mi kouří z kapoty', 'kouř z motorového prostoru', 'kouří z kapoty', 'zpod kapoty se kouří',
      'dým zpod kapoty', 'kouř zpod auta', 'kouř od motoru'],
    en: ['smoke from under the bonnet', 'smoke from under the hood', 'smoke from the engine bay', 'car on fire',
      'car is on fire', 'car in flames', 'vehicle is on fire', 'vehicle fire',
      'smoke coming from under the bonnet', 'smoke coming from under the hood', 'smoking from under the hood',
      'smoke coming from the engine compartment', 'smoke coming from under the car'],
    de: ['Rauch unter der Motorhaube', 'Rauch aus dem Motorraum', 'Auto brennt', 'Auto in Flammen',
      'Auto steht in Flammen', 'Fahrzeug steht in Flammen', 'Fahrzeugbrand',
      'es raucht unter der Motorhaube', 'es qualmt unter der Motorhaube', 'Qualm aus dem Motorraum',
      'Rauch kommt unter der Motorhaube hervor', 'Rauch unter dem Auto'],
  },
  'kuna-pod-kapotou': {
    cs: ['kuna v autě', 'kuna v motoru', 'kuna překousala kabel', 'okousané kabely', 'ochrana auta proti kuně'],
    en: ['marten in the engine bay', 'marten under the hood', 'marten damage to car', 'marten chewed the cable', 'animal chewed car wiring', 'protect car from martens'],
    de: ['Marderbiss', 'Marderschaden', 'Marder im Motorraum', 'Marder hat Kabel angefressen', 'Marderschutz fürs Auto'],
  },
  'motor-po-startu-vynechava': {
    cs: ['2.0 TSI vynechává po studeném startu', 'nepravidelný volnoběh TFSI za studena', 'karbon v sání 2.0 TSI'],
    en: ['2.0 TFSI cold start misfire', '2.0 TSI rough idle when cold', 'intake valve carbon buildup'],
    de: ['2.0 TSI Kaltstart Aussetzer', 'TFSI unruhiger Leerlauf nach Kaltstart', 'Verkokung an Einlassventilen'],
  },
  'motor-za-jizdy-zhasl': {
    cs: ['motor zhasl za jízdy', 'auto chcíplo za jízdy', 'motor se vypnul za jízdy'],
    en: ['engine stalled while driving', 'car stopped running while driving', 'engine cut out while driving'],
    de: ['Motor geht während der Fahrt aus', 'Motor ist während der Fahrt ausgegangen', 'Motor bleibt während der Fahrt stehen'],
  },
  'nalozeni-auta-a-stresni-box': {
    cs: ['střešní box', 'autobox', 'zatížení střechy', 'nosnost příčníků', 'jak naložit auto', 'naložení auta', 'upevnění zavazadel'],
    en: ['roof box', 'roof load limit', 'roof bar capacity', 'roof rack load limit', 'how to load a car', 'secure luggage in the boot'],
    de: ['Dachbox', 'Dachbox beladen', 'Dachlast', 'Dachträger Traglast', 'Auto richtig beladen', 'Gepäck im Kofferraum sichern'],
  },
  'nesviti-potkavaci-svetla': {
    cs: ['nesvítí potkávací světla', 'nesvítí potkávací světlo', 'nesvítí oba potkávací světlomety', 'výpadek potkávacích světel'],
    en: ['dipped beam not working', 'dipped headlights not working', 'low beam not working', 'low beam headlights not working', 'both low beams stopped working'],
    de: ['Abblendlicht geht nicht', 'Abblendlicht ausgefallen', 'Abblendlicht auf einer Seite ausgefallen', 'beide Abblendlichter ausgefallen'],
  },
  'odtah-nepojizdneho-vozu': {
    cs: ['porucha auta na dálnici', 'pomoc při poruše na cestě'],
    en: ['roadside breakdown', 'motorway breakdown', 'broken down on the motorway', 'breakdown on the road'],
    de: ['Panne auf der Autobahn', 'Autopanne', 'Pannenhilfe unterwegs'],
  },
  'parkovaci-brzda-nejde-uvolnit': {
    cs: ['přimrzlá ruční brzda', 'zamrzlé lanko ruční brzdy'],
    en: ['frozen handbrake', 'frozen parking brake cable'],
    de: ['Handbremse festgefroren', 'Handbremsseil eingefroren'],
  },
  'kontrola-ojetiny-pred-koupi': {
    cs: ['úprava softwaru motoru', 'chiptuning u ojetiny', 'upravená řídicí jednotka ojetiny'],
    en: ['engine software modifications', 'used car remap', 'tuned used car'],
    de: ['Änderungen an der Motorsoftware', 'Chiptuning beim Gebrauchtwagen', 'Gebrauchtwagen mit geänderter Software'],
  },
  'pohonne-hmoty': {
    cs: ['E10', 'zimní nafta', 'parafín v naftě', 'filtrovatelnost nafty',
      'zápach plynu CNG', 'únik plynu CNG'],
    en: ['E10', 'winter diesel', 'diesel wax crystals', 'cold filter plugging point',
      'CNG gas smell', 'CNG gas leak'],
    de: ['E10', 'Winterdiesel', 'Paraffinkristalle im Diesel', 'Filtrierbarkeit von Diesel',
      'Gasgeruch CNG', 'CNG Gasleck'],
  },
  'pomocny-start-auta': {
    cs: ['co po pomocném startu', 'dobití baterie po startu přes kabely', 'kostřicí bod', 'černý startovací kabel'],
    en: ['after a jump start', 'charging the battery after a jump start', 'jump start ground point', 'black jump lead'],
    de: ['nach der Starthilfe', 'Batterie nach Starthilfe laden', 'Massepunkt für Starthilfe', 'schwarzes Starthilfekabel'],
  },
  'porucha-48v-site': {
    en: ['48V system fault'],
    de: ['48-V-Bordnetz'],
  },
  'poskozene-celni-sklo': {
    cs: ['ťukanec', 'ťukanec do skla', 'ťukanec od kamínku', 'kamínek v čelním skle', 'kamínek do čelního skla', 'odštěpek v čelním skle', 'prasklé čelní sklo'],
    en: ['stone chip in my windscreen', 'stone chip in windscreen', 'cracked windscreen', 'cracked windshield'],
    de: ['Stein in der Frontscheibe', 'Steinschlag in der Windschutzscheibe', 'Riss in der Frontscheibe'],
  },
  'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu': {
    cs: ['opusťte vozidlo pouze v poloze P', 'vozidlo opusťte pouze v poloze P', 'mikrospínač voliče DSG',
      'volič nepotvrdí polohu P', 'B116229'],
    en: ['only leave vehicle in position P', 'leave vehicle only in P', 'shift to P before leaving vehicle',
      'DSG selector microswitch', 'B116229'],
    de: ['Fahrzeug nur in Stellung P verlassen', 'Fahrzeug nur in Wählhebelstellung P verlassen',
      'Wählhebelstellung P nicht erkannt', 'DSG Wählhebel Mikroschalter', 'B116229'],
  },
  'servisni-intervaly': {
    cs: ['digitální servisní knížka', 'digitální servisní historie', 'elektronická servisní knížka',
      'elektronická servisní historie', 'servisní historie podle VIN', 'jak ověřit digitální servisní historii',
      'digitální servisní knize', 'DSP servisní knížka'],
    en: ['digital service history', 'digital service book', 'digital service schedule', 'electronic service record',
      'digital service record', 'service history by VIN', 'how to check digital service history'],
    de: ['digitales Serviceheft', 'digitale Servicehistorie', 'digitaler Serviceplan', 'elektronisches Serviceheft',
      'Servicehistorie nach FIN', 'digitale Servicehistorie prüfen', 'digitaler Servicenachweis',
      'Eintrag im digitalen Serviceheft'],
  },
  'slaba-12v-baterie': {
    cs: ['AGM', 'EFB', 'registrace 12V baterie', 'nakódování 12V baterie', 'registrace AGM baterie',
      'kódování autobaterie', 'potíže po výměně 12V baterie'],
    en: ['AGM', 'EFB', '12V battery registration', 'coding a new 12V battery', 'AGM battery registration',
      'battery warning after 12V battery replacement'],
    de: ['AGM', 'EFB', '12V Batterie anlernen', 'Batterieregistrierung', 'AGM Batterie anlernen',
      'Batteriewarnung nach 12V Batteriewechsel'],
  },
  'spaliny-v-kabine': {
    en: ['exhaust fumes in the cabin'],
  },
  'svetlomet-se-mlzi-zevnitr': {
    cs: ['kapky ve světlometu', 'kapky vody ve světlometu', 'voda ve světlometu',
      'mlží se LED světlomet', 'zamlžený Matrix světlomet', 'kapky v LED světlometu',
      'Matrix LED kondenzace', 'kondenzace v Matrix LED', 'LED světlomet se mlží', 'rosení Matrix světlometu',
      'LED světlo se mlží'],
    en: ['water droplets inside the headlight', 'water in the headlamp', 'water inside the headlight',
      'LED headlight fogging inside', 'Matrix LED headlight condensation', 'water droplets in LED headlight',
      'Matrix LED condensation', 'Matrix headlight fogging', 'LED headlamp condensation',
      'mist inside LED headlights', 'LED headlamp fogging'],
    de: ['Wassertropfen im Scheinwerfer', 'Wasser im Scheinwerfer',
      'LED Scheinwerfer beschlägt innen', 'Matrix LED Scheinwerfer beschlagen',
      'Wassertropfen im LED Scheinwerfer',
      'Matrix LED Kondenswasser', 'Matrix Scheinwerfer beschlägt', 'Feuchtigkeit im Matrix LED Scheinwerfer',
      'LED Scheinwerfer beschlagen innen', 'LED Scheinwerfer beschlägt'],
  },
  'udrzba-pohonu-4x4': {
    cs: ['Golf R Torque Vectoring', 'XDS+ Golf GTI'],
    en: ['Golf R torque vectoring', 'XDS+ Golf GTI'],
    de: ['Golf R Torque Vectoring', 'XDS+ Golf GTI'],
  },
  'voda-v-interieru-a-elektricke-zavady': {
    cs: ['voda v kabině', 'mokrý koberec v autě', 'zatéká do auta'],
    en: ['water inside car', 'wet carpet in car', 'water in footwell'],
    de: ['Wasser im Innenraum', 'nasser Teppich im Auto', 'Wasser im Fußraum'],
  },
  'volant-za-jizdy-ztezkne': {
    cs: ['volant náhle ztěžkl', 'ztuhl volant', 'výpadek posilovače řízení'],
    en: ['steering wheel suddenly hard to turn', 'steering wheel suddenly hard', 'steering wheel suddenly stiff',
      'loss of power steering', 'steering suddenly heavy'],
    de: ['Lenkrad plötzlich schwergängig', 'Lenkung plötzlich schwergängig', 'Servolenkung ausgefallen'],
  },
  'vyhrivani-sedadla-nefunguje-nebo-prehriva': {
    cs: ['vyhřívání sedadla nefunguje', 'nefunguje vyhřívání sedačky', 'sedačka nehřeje',
      'vyhřívané sedadlo nehřeje', 'vyhřívání sedadla moc hřeje', 'sedadlo se přehřívá',
      'vyhřívání sedadla smrdí spáleninou', 'vyhřívání sedadla', 'vyhřívání sedaček'],
    en: ['seat heater not working', 'heated seat not working', 'seat heating not working',
      'heated seat stays cold', 'seat heater too hot', 'heated seat overheating',
      'seat heater smells burnt', 'seat heater burning smell', 'seat heating'],
    de: ['Sitzheizung geht nicht', 'Sitzheizung funktioniert nicht', 'Sitzheizung bleibt kalt',
      'Sitzheizung wird zu heiß', 'Sitzheizung überhitzt', 'Sitzheizung riecht verbrannt',
      'Sitzheizung', 'Sitzheizung kalt'],
  },
  'zimni-cesta-elektromobilem': {
    cs: ['rekuperace na kluzku', 'rekuperace na ledu', 'elektromobil na sněhu', 'zimní cesta elektromobilem',
      'pomalé DC nabíjení', 'nabíjení 800 V na 400 V'],
    en: ['regenerative braking on ice', 'regeneration on slippery roads', 'electric car on snow', 'winter EV trip',
      'slow DC charging', '800 V car at a 400 V charger'],
    de: ['Rekuperation bei Glätte', 'Rekuperation auf Eis', 'Elektroauto auf Schnee', 'Winterfahrt mit dem Elektroauto',
      'DC Laden zu langsam', '800 Volt Auto an 400 Volt Ladesäule'],
  },
};

function readGuide(file, slug, locale) {
  if (!lstatSync(file).isFile() || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(slug)) {
    throw new Error(`Unexpected driver guide path: ${file}`);
  }
  const html = readFileSync(file, 'utf8');
  const language = locale || 'cs';
  const localePath = locale ? `${locale}/` : '';
  const expectedCanonical = `https://jasservis.cz/${localePath}rady-pro-ridice/${slug}/`;
  const htmlTag = html.match(/<html\b[^>]*>/i)?.[0] ?? '';
  const head = html.match(/<head\b[^>]*>([\s\S]*?)<\/head>/i)?.[1] ?? '';
  const main = html.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1] ?? '';
  const titles = [...main.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1>/gi)];
  const meta = Array.from(head.matchAll(/<meta\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi), ([tag]) => attributes(tag));
  const descriptions = meta.filter(tag => tag.name === 'description');
  const canonicals = Array.from(head.matchAll(/<link\b(?:[^"'<>]|"[^"]*"|'[^']*')*>/gi), ([tag]) => attributes(tag))
    .filter(tag => tag.rel === 'canonical');
  const refresh = meta.find(tag => tag['http-equiv']?.toLowerCase() === 'refresh');
  if (refresh) {
    // The static host serves a tiny redirect page. Only real guides belong in search.
    const match = /^0;\s*url=\.\.\/([a-z0-9-]+)\/(?:#([a-z0-9-]+))?$/i.exec(refresh.content || '');
    const dest = match?.[1], anchor = match?.[2];
    const destFile = dest && resolve(dirname(dirname(file)), dest, 'index.html');
    if (!dest || dest === slug || !existsSync(destFile) ||
        (anchor && !readFileSync(destFile, 'utf8').includes(`id="${anchor}"`)) ||
        attributes(htmlTag).lang !== language || canonicals.length !== 1 ||
        canonicals[0].href !== `https://jasservis.cz/${localePath}rady-pro-ridice/${dest}/`) {
      throw new Error(`Invalid guide redirect: ${file}`);
    }
    return null;
  }
  const indexable = !meta.some(tag => tag.name === 'robots' && /\bnoindex\b/i.test(tag.content ?? ''));
  if (attributes(htmlTag).lang !== language || canonicals.length !== 1 || canonicals[0].href !== expectedCanonical || !indexable) {
    throw new Error(`Unexpected language, canonical or indexing settings in ${file}`);
  }
  const title = textContent(titles[0]?.[1] ?? '').replace(/\u00ad/g, '');
  const summary = textContent(descriptions[0]?.content ?? '').replace(/\u00ad/g, '');
  if (titles.length !== 1 || descriptions.length !== 1 || !title || !summary) {
    throw new Error(`Incomplete driver guide title or description in ${file}`);
  }
  const guide = { slug, title, summary, keywords: guideKeywords[slug]?.[language] ?? [] };
  if (guideTopics[slug]) {
    guide.sections = Object.entries(guideTopics[slug]).map(([id, labels]) => {
      const terms = labels[['cs', 'en', 'de'].indexOf(language)]?.split('|');
      if (!terms?.length || terms.some(term => !term.trim()) || !main.includes(`id="${id}"`)) {
        throw new Error(`Missing section or search terms: ${file}#${id}`);
      }
      return { id, terms };
    });
  }
  const extra = supplements[language]?.[slug];
  if (extra) {
    guide.keywords = [...new Set([...guide.keywords, ...(extra.keywords || [])])];
    for (const {id, terms} of extra.sections || []) {
      if (!main.includes(`id="${id}"`) || !terms?.length) throw Error('Invalid topic: '+slug+'#'+id);
      const sections = guide.sections ??= [];
      const existing = sections.find(section => section.id === id);
      if (existing) existing.terms = [...new Set([...existing.terms, ...terms])];
      else sections.push({id, terms});
    }
  }
  return guide;
}

function readGuides(locale) {
  const directory = resolve(site, locale, 'rady-pro-ridice');
  return readdirSync(directory, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !catalogueSlugs.has(entry.name))
    .map(entry => entry.name)
    .sort()
    .flatMap(slug => {
      const file = resolve(directory, slug, 'index.html');
      const guide = existsSync(file) && readGuide(file, slug, locale);
      return guide ? [guide] : [];
    });
}

const key = ({ brand, id }) => `${brand}#${id}`;
const czech = brands.flatMap(brand => readCatalogue('', brand));
const czechGuides = readGuides('');
if (!czechGuides.length) throw new Error('No public driver guides found');
for (const slug of [...Object.keys(guideTopics), ...czechOnlyGuides]) {
  if (!czechGuides.some(guide => guide.slug === slug)) throw new Error(`Unknown guide: ${slug}`);
}
const catalogueKeys = new Set(czech.map(key));
const controlLabel = 'Ovládací znak (nikoli výstraha)';
const searchableCzech = czech.filter(({ statuses }) =>
  !statuses.every(status => status.split(' · ').at(-1) === controlLabel),
);
const czechFamilies = new Map(searchableCzech.map(card => [key(card), families(card)]));
const csAliases = {
  "kontrolka-audi-q4-ac-co2-red-audi": [
    "červené A/C Audi Q4",
    "červené AC Q4 e-tron",
    "únik CO2 klimatizace Audi",
    "R744 Audi Q4"
  ],
  "kontrolka-steering-red-skoda": [
    "bliká červený zámek volantu Octavia",
    "blikající červený volant Škoda",
    "závada zámku řízení Škoda",
    "červený volant svítí Škoda"
  ]
};
const outputs = locales.map(locale => {
  const cards = locale ? brands.flatMap(brand => readCatalogue(locale, brand)) : czech;
  const guides = locale ? readGuides(locale) : czechGuides;
  if (cards.length !== catalogueKeys.size || cards.some(card => !catalogueKeys.has(key(card)))) {
    throw new Error(`Catalogue fragments disagree in ${locale || 'cs'}`);
  }
  const expectedGuides = locale ? czechGuides.filter(guide => !czechOnlyGuides.has(guide.slug)) : czechGuides;
  if (guides.length !== expectedGuides.length || guides.some((guide, index) => guide.slug !== expectedGuides[index].slug)) {
    throw new Error(`Driver guide paths disagree in ${locale || 'cs'}`);
  }
  const indexed = cards.filter(card => czechFamilies.has(key(card))).map(card => {
    const { brand, id, title, statuses, keywords, image } = card;
    return { brand, id, title, signal: statuses.join(' / '), keywords: locale ? keywords : [...keywords, ...(csAliases[id] || [])], image, family: czechFamilies.get(key(card)) };
  });
  const controls = cards.filter(card => !czechFamilies.has(key(card))).map(({brand,id,title,statuses,image}) =>
    ({brand,id,title,signal:statuses.join(' / '),image}));
  const json = `{"controls":${JSON.stringify(controls)},"cards":[\n${indexed.map(card => `  ${JSON.stringify(card)}`).join(',\n')}\n],"guides":[\n${guides.map(guide => `  ${JSON.stringify(guide)}`).join(',\n')}\n]}\n`;
  return [resolve(site, locale, 'kontrolky-a-vystrazna-hlaseni', 'warning-search.json'), json];
});

for (const [file, json] of outputs) {
  if (check) {
    if (readFileSync(file, 'utf8') !== json) throw new Error(`Outdated warning search index: ${file}`);
  } else {
    writeFileSync(file, json);
  }
}
console.log(`${czechFamilies.size} warning cards and ${czechGuides.length} Czech guides; ${czechGuides.length - czechOnlyGuides.size} guides in each translation`);

// Refresh the full-site vocabulary at the same time as the existing catalogue.
execFileSync('python3', [resolve(site, '_warnings/generate-site-search.py'), ...(check ? ['--check'] : [])],
  {stdio:'inherit'});
execFileSync(process.execPath, [resolve(site, '_warnings/compile-topic-search.mjs'), ...(check ? ['--check'] : [])],
  {stdio:'inherit'});
