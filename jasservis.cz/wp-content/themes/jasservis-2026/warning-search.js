window.initJSAdvice = function initJSAdvice(source, hub) {
  const outsideHub = source !== document;
  const panel = source.getElementById('warning-search');
  if (!panel) return;

  const form = panel.querySelector('form');
  const input = panel.querySelector('input');
  const brand = panel.querySelector('select');
  const status = panel.querySelector('[role="status"]');
  const feedback = panel.querySelector('[data-warning-search-feedback]');
  const results = panel.querySelector('ul');
  const {
    ui, aliases, colours, guides,
    colour_prefixes: colourPrefixes = [], detail_terms: detailTerms = [], stop_terms: stopTerms = [],
    oil_symbols: oilSymbols = [], oil_context: oilContext = [],
    accident_search: accidentSearch = {},
    symptom_guides: symptomGuides = {},
  } = JSON.parse(panel.querySelector('script[type="application/json"]').textContent);
  const catalogueLinks = source.querySelectorAll('#najit-kontrolku nav[aria-labelledby="warning-catalogues-title"] a');
  const vinGuide = source.querySelector('#warning-lights a[href*="/identifikace-vozu-vin/"]');
  const stopHelp = source.querySelector('[data-warning-stop-help]');
  const oilPressure = source.querySelector('[data-warning-oil-pressure]');
  const czechAccidentGuide = source.querySelector('[data-warning-accident-czechia]');
  const foreignAccidentGuide = source.querySelector('[data-warning-accident-abroad]');
  const firstStepLinks = new Map(Array.from(source.querySelectorAll('[data-warning-first-step]'), link => {
    const href = link.getAttribute('href');
    return [href.split('#')[0], href];
  }));
  const brandLinks = new Map();
  const guidesByName = new Map();

  function fold(value) {
    return value.normalize('NFD').toLowerCase().replace(/\p{M}/gu, '').replace(/đ/g, 'd')
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
      // Keep model codes and voltages identical in queries, titles and aliases.
      .replace(/\b(dq|ea|mib) (\d{1,3})\b/g, '$1$2')
      .replace(/\b12 v\b/g, '12v');
  }

  for (const link of catalogueLinks) {
    const slug = new URL(link.getAttribute('href'), hub).searchParams.get('znacka');
    const name = link.textContent.trim();
    if (!slug) continue;
    brandLinks.set(slug, { name, href: link.getAttribute('href') });
    brand.add(new Option(name, slug));
  }
  for (const [name, selector] of Object.entries(guides)) {
    const link = source.querySelector(selector);
    if (link) guidesByName.set(fold(name), link);
  }

  const colourWords = new Map(Object.entries(colours).flatMap(([key, words]) => words.map(word => [fold(word), key])));
  const prefixes = new Set(colourPrefixes.map(fold));
  const vagueWords = new Set(['stop', ...detailTerms.map(fold)]);
  const stopContext = new Set([...vagueWords, ...stopTerms.map(fold)]);
  const oilSymbolNames = new Set(oilSymbols.map(fold));
  const oilContextWords = new Set(oilContext.map(fold));
  const pressureAliases = aliases.oil_pressure.map(fold);
  const levelAliases = aliases.oil_level.map(fold);
  const oilPressureNames = new Set(pressureAliases.filter(name => !levelAliases.includes(name)));
  const oilLevelNames = new Set(levelAliases.filter(name => !pressureAliases.includes(name)));
  const accidentTerms = (accidentSearch.incident ?? []).map(fold);
  const czechPlaces = (accidentSearch.czechia ?? []).map(fold);
  const foreignPlaces = (accidentSearch.countries ?? []).map(fold);
  const abroadTerms = (accidentSearch.abroad ?? []).map(fold);
  const phrases = Object.entries(aliases).flatMap(([family, entries]) =>
    entries.map(entry => ({ family, phrase: fold(entry) }))
  ).sort((a, b) => b.phrase.length - a.phrase.length);
  const symptomMatches = new Map(Object.entries(symptomGuides).map(([target, entries]) => {
    const [slug, anchor] = target.split('#');
    return [slug, { anchor, phrases: entries.map(fold) }];
  }));

  let catalogue;
  let timer;
  let revision = 0;

  function readColours(words) {
    return words.map(word => colourWords.get(word)).filter(Boolean);
  }

  function loadCatalogue() {
    if (!catalogue) {
      catalogue = fetch(new URL(panel.dataset.index, hub))
        .then(response => {
          if (!response.ok) throw new Error('Warning cards are unavailable');
          return response.json();
        })
        .then(({ cards, guides: articles = [] }) => {
          if (!Array.isArray(cards)) throw new Error('Warning cards are invalid');
          const warningCards = cards
            .filter(card => brandLinks.has(card.brand) && /^[a-z0-9-]+$/i.test(card.id))
            .map(card => {
              const statusColours = card.signal.split(' / ').map(status => fold(status.split(' · ', 1)[0]));
              return {
                ...card,
                name: fold(card.title),
                text: fold([card.title, card.signal, ...card.keywords].join(' ')),
                colours: new Set(readColours(statusColours)),
              };
            });
          const advice = articles
            .filter(article => /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(article.slug))
            .map(article => {
              const name = fold(article.title);
              const nameWords = name.split(' ');
              const summary = fold(article.summary);
              return {
                slug: article.slug,
                title: article.title,
                summary: article.summary,
                name,
                colours: readColours(nameWords),
                nameWords: new Set(nameWords),
                searchableWords: new Set(`${name} ${summary}`.split(' ')),
                sections: (article.sections ?? []).map(({id, terms}) => ({
                  id, label: terms[0], phrases: terms.map(fold),
                })),
                keywords: (article.keywords ?? []).map(fold),
              };
            });
          for (const item of advice) {
            remember(item.name);
            for (const section of item.sections) section.phrases.forEach(remember);
          }
          return { warningCards, advice };
        })
        .catch(error => {
          catalogue = undefined;
          throw error;
        });
    }
    return catalogue;
  }

  function setStatus(message, showFeedback = false) {
    status.textContent = message;
    if (feedback) feedback.hidden = !showFeedback;
  }

  function matchFamilies(query) {
    const padded = ' ' + query + ' ';
    const exact = phrases.filter(({ phrase }) => phrase === query);
    const embedded = exact.length ? exact : phrases.filter(({ phrase }) => phrase.includes(' ') && padded.includes(' ' + phrase + ' '));
    const longest = embedded[0]?.phrase.length;
    return new Set(embedded.filter(({ phrase }) => phrase.length === longest).map(({ family }) => family));
  }

  function rank(card, query, words, families, requestedColours) {
    if (requestedColours.length && !requestedColours.some(colour => card.colours.has(colour))) return 0;
    const named = words.every(word => card.name.includes(word));
    const described = words.every(word => card.text.includes(word));
    const recognised = card.family.some(family => families.has(family));
    if (!described && !recognised) return 0;

    let score = card.name === query ? 120 : named ? 90 : described ? 50 : 0;
    if (recognised) score += 65;
    if (requestedColours.length) score += 22;
    return score;
  }

  function containsPhrase(text, phrase) {
    return ` ${text} `.includes(` ${phrase} `);
  }

  function accidentGuidesFor(query) {
    const matches = terms => terms.some(term => containsPhrase(query, term));
    if (!matches(accidentTerms)) return [];

    const inCzechia = matches(czechPlaces);
    const abroad = matches(foreignPlaces) || (!inCzechia && matches(abroadTerms));
    return [
      inCzechia ? czechAccidentGuide : null,
      abroad ? foreignAccidentGuide : null,
    ].filter(Boolean);
  }

  // Keep the original query for titles, services, colour and warning matching.
  // Only reduce modifiers inside symptom phrases, never a general query.
  function symptomText(query) {
    const has = pattern => pattern.test(query);
    if (has(/\b(kabel\w*|konektor\w*|zastrck\w*)\b/) &&
        has(/\b(zasek\w*|zablok\w*|nejde|nelze|nemuzu|zamcen\w*|uviz\w*)\b/) &&
        has(/\b(nabij\w*|vyndat|odpojit|vytahnout|odjistit|wallbox\w*|stojan\w*)\b/)) return 'zaseknuty kabel';
    if (has(/\b(olej|oleje|oleji)\b/) && !has(/\b(tlak\w*|prevodov\w*|dsg|haldex)\b/)) {
      if (has(/\b(stoupa|pribyva|roste|redeni|naredeny|zredeny|prelity|nad max\w*)\b/) ||
          has(/\b(nafta|benzin|palivo) (v|do) (motoroveho |motorovem )?olej\w*/)) return 'redeni oleje';
    }
    if (has(/\b(phev|gte|ehybrid|plug in|hybrid\w*|tfsi e)\b/) &&
        has(/\b(netopi|topeni|predehrev\w*|chladno|zima)\b/)) return 'hybrid netopi';
    if (has(/\b(agm|efb|bateri\w*|baterk\w*|12v)\b/) &&
        has(/\b(vybij\w*|vybit\w*)\b/) && has(/\b(pres noc|po noci|do rana|pres vikend)\b/)) return 'baterie se vybiji';
    if (has(/\b(nabi[tj]\w*|dobij\w*|dobit)\b/) && has(/\b(agm|efb|autobater\w*|12v)\b/) &&
        !has(/\b(kontrolk\w*|porucha|zavada|jizdy|sviti|nenabiji)\b/)) return 'nabijeni 12v baterie';
    if (has(/\bkolo\b/) && has(/\b(horke|rozpalene|prehriva|prehrate)\b/)) return 'horke kolo';
    if (has(/\bbrzda\b/) && has(/\b(horka|rozpalena|prehrata)\b/)) return 'horka brzda';
    if (has(/\b(smrdi|zapacha|citim|citit|zapach)\b/) &&
        has(/\b(naft[auy]|benzinu?|paliv[oa])\b/)) return 'zapach paliva';
    if (has(/\b(nafta|nafty|palivo|paliva|benzin|benzinu)\b/) &&
        has(/\b(tece|kape|unika|unik|netesni|prosakuje)\b/)) return 'unik paliva';
    if (has(/\b(vodni pump[ayue]|vodni(?:ho)? cerpadl[oa])\b/) &&
        has(/\b(tece|kape|unika|unik|netesni|prosakuje)\b/)) return 'tece vodni pumpa';
    if (has(/\bstart ?stopu?\b/) && has(/\b(nechytne|nenaskoci|nenastartuje|nenastartoval|nenaskocil)\b/)) {
      return 'start stop nenaskoci';
    }
    if (has(/\b(tsi|tfsi|fsi)\b/) && has(/\bsani\b/) && !has(/\bklapk\w*\b/)) return 'sani tsi';
    if (has(/\bpri couvani\b/) && !has(/\b(ostrik\w*|spinava|znecistena)\b/)) {
      if (has(/\b(senzor\w*|cidl\w*)\b/)) return 'parkovaci senzory';
      if (has(/\bkamer[ayou]\b/)) return 'couvaci kamera';
    }
    return query
      .replace(/\b(?:chyba|zavada) (?:systemu )?startstop\b/g, 'zavada start stop')
      .replace(/\b(?:brzdy vzadu|zadni brzda)\b/g, 'zadni brzdy')
      .replace(/\bparkovacimi (?:cidly|senzory)\b/g, 'parkovaci senzory')
      .replace(/\bpark pilot\b/g, 'parkpilot');
  }

  // Prefer the most specific section. Standalone short words do not override
  // unrelated longer questions (for instance STK in a failed inspection).
  function matchSection(article, query, symptomQuery) {
    let best;
    for (const section of article.sections) {
      // Shared intake vocabulary must not switch the requested engine type.
      if (section.id === 'article-tdi-air-egr-dpf' && /\b(tf?si|fsi)\b/.test(query)) continue;
      if (article.slug === 'motor-po-startu-vynechava' && section.id === 'article-chapter-3' &&
          /\btdi\b/.test(query)) continue;
      for (const phrase of section.phrases) {
        if (query === phrase || symptomQuery === phrase) return {section, score: 295};
        if (/^(start stop|start stopp|stop start)$/.test(phrase)) continue;
        if (!(phrase.includes(' ') || /^(dcc|egr|agr|pdc|dmf|zms|readiness|afs|epc|parkpilot|p0401|p2015|bixenon|trommelbremsen|ruckfahrkamera|dq\d{3}|ea\d{3}|mib3|ptc|gvo|kulanc[ei]|kulanz|travelassist|emergencyassist|kolona|phev|ehybrid|mobilita)$/.test(phrase))) continue;
        if (!containsPhrase(query, phrase) && !containsPhrase(symptomQuery, phrase)) continue;
        // A code inside a symptom report identifies the car, not the fault.
        const model = /^(?:dq\d{3}|ea\d{3}(?: evo\d?)?|\d \d (?:tsi|tdi|tfsi)|phev|ehybrid|tfsi e|(?:octavia|superb) iv|(?:golf|passat) gte)$/.test(phrase);
        const score = model ? 85 : 220 + Math.min(28, phrase.length);
        if (!best || best.score < score) best = {section, score, model};
      }
    }
    return best;
  }

  function rankArticle(article, query, words, requestedColours) {
    const hasNamedColour = article.colours.length > 0;
    if (requestedColours.length && hasNamedColour && !article.colours.some(colour => requestedColours.includes(colour))) return 0;
    if (article.name === query) return 300;
    if (article.keywords.includes(query)) return 190;
    // Whole words only, so short names such as STK, DSG and DPF can match titles.
    if (query.length === 3 && article.nameWords.has(query)) return 175;
    const matchesKeyword = article.keywords.some(keyword => {
      if (!keyword.includes(' ') || !containsPhrase(query, keyword)) return false;
      if (!requestedColours.length || hasNamedColour) return true;
      const keywordColours = readColours(keyword.split(' '));
      return requestedColours.every(colour => keywordColours.includes(colour));
    });
    if (matchesKeyword) return 120;
    if (query.length >= 4 && containsPhrase(article.name, query)) return 75;
    if (words.length < 2) return 0;
    if (words.every(word => article.nameWords.has(word))) return 60;
    return words.every(word => article.searchableWords.has(word)) ? 25 : 0;
  }

  function findDirectGuide(query, text, requestedColours) {
    const exact = guidesByName.get(query);
    const guide = exact ?? guidesByName.get(text);
    if (!guide) return;

    const title = guide.getAttribute('aria-label') || guide.textContent.trim();
    const guideColours = readColours(fold(title).split(' '));
    if (!requestedColours.length || guideColours.some(colour => requestedColours.includes(colour)) || (exact && !guideColours.length)) {
      return { href: guide.getAttribute('href'), title };
    }
  }

  function findOilGuide(terms, requestedColours) {
    if (!oilPressure) return;

    const name = terms.filter(word => !oilContextWords.has(word)).join(' ');
    const namesOilSymbol = oilSymbolNames.has(name) || (requestedColours.length > 0 &&
      [...oilSymbolNames].some(symbol => containsPhrase(name, symbol)));
    const href = oilPressure.getAttribute('href');
    if (requestedColours.every(colour => colour === 'red') &&
        (oilPressureNames.has(name) || (requestedColours.length && namesOilSymbol))) {
      return { href, title: oilPressure.getAttribute('aria-label') || oilPressure.textContent.trim() };
    }
    if (requestedColours.every(colour => colour === 'amber') &&
        (oilLevelNames.has(name) || (requestedColours.length && namesOilSymbol))) {
      return { href: href.split('#')[0] + '#article-oil-differences', title: ui.oil_level_guide };
    }
  }

  function guideHref(href, selectedBrand) {
    const url = new URL(href, hub);
    // Search links may originate in a different (hidden) topic panel.
    url.searchParams.delete('tema');
    if (selectedBrand) url.searchParams.set('znacka', selectedBrand);
    return href.split(/[?#]/)[0] + url.search + url.hash;
  }

  // Only read a price from its actual row in this language's price list.
  // Leave the link usable when that page is offline or its markup changes.
  let priceList;
  async function addPrice(rowId, label) {
    try {
      const url = new URL('../cenik/', hub);
      if (!priceList) {
        priceList = location.pathname === url.pathname ? document : fetch(url, {cache:'no-cache',signal:AbortSignal.timeout?.(5000)}).then(async response => {
          if (!response.ok) throw new Error('Price list unavailable');
          const template = document.createElement('template');
          template.innerHTML = await response.text();
          return template.content;
        });
      }
      const list = await priceList;
      if (help.taxLabel && list.querySelector('.approved-price-vat')?.textContent.trim() !== help.taxLabel) return;
      const row = list.getElementById(rowId);
      const value = row?.querySelector('.approved-price-value')?.textContent.trim();
      const unit = row?.querySelector('.approved-price-unit')?.textContent.trim();
      if (!value || !unit || !local.vat) return;
      const price = document.createElement('span');
      price.className = 'advice-price';
      price.textContent = value + ' ' + local.vat + ' / ' + unit;
      label.append(price);
    } catch {
      priceList = undefined;
    }
  }

  function resultLink(href, title, description, image) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    const label = document.createElement('span');
    const name = document.createElement('strong');
    const meta = document.createElement('small');
    link.setAttribute('href', outsideHub ? new URL(href, hub).href : href);
    name.textContent = title;
    meta.textContent = description;
    if (image && /^wp-content\/uploads\/[a-z0-9/_-]+\.(?:svg|png|webp|jpe?g)$/i.test(image)) {
      const icon = new Image(48, 36);
      icon.src = new URL(panel.dataset.site + image, hub).href;
      icon.alt = '';
      icon.loading = 'lazy';
      link.append(icon);
    }
    label.append(name, meta);
    if (href.startsWith('../cenik/#polozka-')) addPrice(href.split('#')[1], label);
    link.append(label);
    item.append(link);
    return item;
  }

  // Shared by the regular search and the local assistant. Only the static
  // catalogue and price list are fetched. Queries never leave this page.
  const local = JSON.parse(source.getElementById('advisor-data')?.textContent || '{}');
  const help = local.help || {};
  const replies = local.answers || {};
  const topics = new Map(Object.entries(local.phrases || {}).map(([slug, text]) =>
    [slug, text.split('|').map(fold)]));
  const dictionary = new Set();
  function remember(text) {
    for (const word of text.split(' ')) if (word.length >= 5 && /^\p{L}+$/u.test(word)) dictionary.add(word);
  }
  for (const group of topics.values()) group.forEach(remember);
  for (const key of guidesByName.keys()) remember(key);
  for (const {phrases} of symptomMatches.values()) phrases.forEach(remember);
  for (const key of oilSymbolNames) remember(key);

  // Accept one insertion, omission, replacement or adjacent transposition.
  // Leave codes, short words, colours and ambiguous corrections alone.
  function nearby(a, b) {
    if (Math.abs(a.length - b.length) > 1) return false;
    if (a.length > b.length) return nearby(b, a);
    let i = 0;
    while (i < a.length && a[i] === b[i]) i++;
    if (a.length !== b.length) return a.slice(i) === b.slice(i + 1);
    return a.slice(i + 1) === b.slice(i + 1) ||
      (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  }

  function correct(word) {
    if (word.length < 5 || word.length > 32 || dictionary.has(word) || colourWords.has(word) ||
        !/^\p{L}+$/u.test(word)) return word;
    let suggestion;
    for (const entry of dictionary) {
      if (!nearby(word, entry)) continue;
      if (suggestion) return word;
      suggestion = entry;
    }
    return suggestion || word;
  }

  // Resolve service names against this language's own navigation. Never send
  // the question to a server. Keep the warning light and stop rules first.
  const catalogueServices = [];
  const serviceConfig = local.services;
  for (const field of ['otherCalibration', 'calibration', 'lights', 'adjust', 'camera', 'radar', 'glass', 'cost']) {
    (serviceConfig?.[field] || '').split('|').forEach(remember);
  }
  if (serviceConfig) {
    for (const [slug, words] of Object.entries(serviceConfig.terms)) {
      const href = '../' + slug + '/';
      const link = source.querySelector('header a[href="' + href + '"]');
      if (!link) continue;
      const title = link.textContent.trim();
      const names = [fold(title), ...words.split('|').filter(Boolean).map(fold)];
      names.forEach(remember);
      catalogueServices.push({href, title, names});
    }
  }
  const browse = new Map(Object.entries(local.browse || {}).flatMap(([words, targets]) =>
    words.split('|').map(word => [word, targets])));
  // Only curated, independently meaningful words can match part of a phrase.
  const standalone = new Set(local.standalone?.split(' '));
  const filler = new Set(local.filler?.split(' ') || []);
  const compact = query => query.split(' ').filter(word => !filler.has(word)).join(' ');
  const directions = (local.directions || []).map(([title, href, aliases]) =>
    ({title, href, names:aliases.split('|').map(fold)}));
  const booking = directions.find(item => item.href === '../kontakt/#kontakt-kancelar');
  const genericCalibration = new Set([help.generic, serviceConfig.cost, serviceConfig.calibration]
    .filter(Boolean).flatMap(text => text.split(/[ |]/)));
  function serviceMatches(query, articles, selectedBrand) {
    if (!serviceConfig) return [];
    const c = serviceConfig;
    const matches = field => c[field].split('|').some(x => containsPhrase(query, x));
    const other = c.otherCalibration && matches('otherCalibration');
    const lights = matches('lights');
    const glass = matches('glass');
    const cost = matches('cost');
    const camera = matches('camera');
    const radar = matches('radar');
    const calibration = !other && (matches('calibration') || ((radar || camera) && matches('adjust')));
    const generic = calibration && !lights && !radar && !camera && !glass && !cost;
    const result = [];
    if (help.generic && cost && matches('calibration') && (other || (!lights && !radar && !camera && !glass &&
        !query.split(' ').every(word => genericCalibration.has(word))))) {
      return [{...booking, score:320, quote:true}];
    }
    const chassis = cost && help.suspension?.split('|').some(term => containsPhrase(query, term));
    if (chassis) {
      result.push({score:310, href:'../cenik/#cenik-prace-kontroly', title:help.chassis, description:c.label, service:true});
    }
    // These sections contain several rates. Never quote the first as a flat fee.
    if (help.tyres && cost && !calibration && !matches('calibration')) {
      for (const [slug, section, label] of [
        ['prezuti-a-prodej-pneumatik-pro-vas-vuz', 'pneuservis', help.tyres],
        ['opravy-diagnostika-plneni-klimatizaci', 'klimatizace', help.ac],
      ]) {
        const page = catalogueServices.find(item => item.href === '../' + slug + '/');
        if (!page?.names.some(name => containsPhrase(query, name))) continue;
        result.push({score:305, href:'../cenik/#cenik-' + section, title:label, description:c.label, service:true});
        result.push({score:160, href:page.href, title:page.title, description:c.label, service:true});
      }
    }
    if (generic || (calibration && (glass || camera) && !radar && !lights && !cost)) {
      const guide = articles.find(a => a.slug === 'vymena-celniho-skla-a-kalibrace-kamery');
      if (guide) result.push({score:glass ? 285 : 200,
        title:guide.title,description:ui.guide,href:guideHref('../rady-pro-ridice/' + guide.slug + '/', selectedBrand)});
    }
    for (const {title, href, names} of directions) {
      const found = names.some(name => name === query ||
        ((name.includes(' ') || !/^(telefon|phone|mapa|map|karte|termin|kontakt|book|hours)$/.test(name)) &&
          containsPhrase(query, name)));
      if (found) result.push({score:290, title, href, service:true, description:c.label});
    }
    const priceRow = c.pricing?.filter(([terms, , , needsCost]) =>
      (!needsCost || cost) && terms.split('|').some(term => containsPhrase(query, term))).pop();
    if (priceRow && !calibration && !result.some(item => item.href.startsWith('../cenik/#'))) {
      result.push({score:cost ? 310 : 155, href:'../cenik/#polozka-' + priceRow[1],
        title:priceRow[2], description:c.label, service:true});
    }
    for (const {href, title, names} of catalogueServices) {
      if (result.some(item => item.href.split('#')[0] === href)) continue;
      const adas = href === '../serizeni-kalibrace-jizdnich-asistentu/';
      const headlamps = href === '../serizeni-svetlometu/';
      const price = href === '../cenik/';
      let score = 0;
      let label = title;
      let anchor = '';
      for (const name of names) {
        if (name === query) score = Math.max(score, 270);
        else if (name.includes(' ') && containsPhrase(query, name)) score = Math.max(score, 165 + Math.min(name.length,30));
      }
      if (adas && calibration) {
        score = lights ? 0 : (glass ? 170 : 278);
      }
      if (adas && score) label = c.assistance;
      if (headlamps && ((calibration && !radar && !camera && !glass) || (lights && (calibration || matches('adjust'))))) {
        score = lights ? 278 : 240;
        label = c.lighting;
      }
      if (price && calibration && !lights) {
        score = cost ? 320 : 125;
        anchor = '#polozka-kalibrace-asistent';
        label = c.price;
      }
      if (price && lights && cost && (calibration || matches('adjust'))) {
        score = 320;
        anchor = containsPhrase(query, 'matrix') ? '#polozka-svetlomety-matrix' : '#cena-serizeni-svetlometu';
        label = local.lightPrice;
      }
      if (price && priceRow && !calibration) continue;
      if (score) result.push({score,href:href + anchor,title:label,description:c.label,service:true});
    }
    return result;
  }

  function mappedScore(slug, query, colours, shortQuery) {
    if (colours.length) return 0;
    let best = 0;
    for (const phrase of topics.get(slug) || []) {
      if (!containsPhrase(query, phrase)) {
        if (!shortQuery || !phrase.includes(' ')) continue;
        // A different word order is useful for symptoms. Require all the
        // terms of a full phrase and keep exact wording ahead of this match.
        const parts = phrase.split(' ');
        if (containsPhrase(shortQuery, phrase) ||
            (parts.length >= 3 && parts.every(term => containsPhrase(shortQuery, term)))) {
          best = Math.max(best, 198 + Math.min(30, phrase.length));
        }
        continue;
      }
      best = Math.max(best, (phrase === query ? 290 : 200) + Math.min(30, phrase.length));
    }
    return best;
  }

  function fromAnchor(link, make) {
    return { href: guideHref(link.getAttribute('href'), make), title: link.textContent.trim(), description: ui.guide };
  }

  // Registration can mean an online account, a battery replacement or a
  // registration document. Resolve specific questions before broad matches.
  const registrationWords = local.registration;
  const appNames = {
    volkswagen: 'volkswagen id|myvolkswagen|my volkswagen|we connect|vw connect',
    audi: 'myaudi|my audi|audi id|audi connect',
    skoda: 'myskoda|my skoda|skoda id|skoda connect',
    seat: 'myseat|my seat|seat id|seat connect',
    cupra: 'mycupra|my cupra|cupra id|cupra connect'
  };
  if (registrationWords) {
    for (const key of ['general', 'account', 'papers']) registrationWords[key].split('|').forEach(remember);
    for (const names of Object.values(appNames)) names.split('|').forEach(remember);
  }

  function registrationResults(query, selectedBrand) {
    const r = registrationWords;
    if (!r || query === 'vin') return;
    const has = values => values.split('|').some(value => containsPhrase(query, value));
    const general = has(r.general);
    const battery = has(r.battery);
    const papers = has(r.papers);
    const app = Object.keys(appNames).find(key => has(appNames[key]));
    const named = general && Object.keys(appNames).find(key => containsPhrase(query, key) ||
      (key === 'volkswagen' && containsPhrase(query, 'vw')));
    const account = !!app || has(r.account);
    if (!general && !app && !r.account.split('|').includes(query) && !r.papers.split('|').includes(query)) return;
    const requested = app || named;
    const keepVan = selectedBrand === 'volkswagen-uzitkove-vozy' && requested === 'volkswagen';
    const brand = keepVan ? selectedBrand : requested || selectedBrand || '';
    const link = (index, slug, anchor = '') => ({
      title:r.labels[index], description:ui.guide,
      href:guideHref(`../rady-pro-ridice/${slug}/${anchor}`, brand)
    });
    const online = link(0, 'prihlaseni-online-sluzby', brand ? '#online-panel-' + brand : '');
    const replacement = link(1, 'slaba-12v-baterie', '#article-battery-technology');
    const documentLink = link(2, 'identifikace-vozu-vin');
    if (general && battery) return {items:[replacement], message:r.replacement};
    if (papers && !account) return {items:[documentLink], message:replies['identifikace-vozu-vin']};
    if (account || named) {
      if (brandLinks.has(brand)) online.title += ' – ' + brandLinks.get(brand).name;
      return {items:[online], message:brand ? r.chosen : r.intro};
    }
    return {items:has(r.car) ? [online, documentLink] : [online, replacement, documentLink], message:r.question};
  }

  // A bare lubrication warning does not identify the colour. Do not
  // infer oil pressure from a request to erase diagnostic codes.
  const lubrication = local.lubrication;
  const oilWords = new Set(lubrication?.terms.split(' '));
  const oilModifiers = new Set(lubrication?.context.split(' '));
  function lubricationResults(terms, colours, make) {
    if (!oilPressure || (!terms.some(word => oilWords.has(word)) && !oilSymbolNames.has(terms.join(' '))) ||
        !terms.every(word => oilWords.has(word) || oilModifiers.has(word) ||
          oilContextWords.has(word) || filler.has(word))) return;
    if (colours.some(c => c !== 'red' && c !== 'amber')) return;
    const pressure = fromAnchor(oilPressure, make);
    pressure.title = lubrication.red;
    const level = {href:pressure.href.split('#')[0] + '#article-oil-differences',
      title:lubrication.amber, description:ui.guide};
    if (colours.length && colours.every(c => c === 'amber')) return {items:[level]};
    if (colours.length ? colours.every(c => c === 'red') :
        terms.some(word => lubrication.pressure.split(' ').includes(word))) return {items:[pressure]};
    return {items:[pressure, level], message:lubrication.question};
  }

  // A model or gearbox code alone is useful for identification. With a fault
  // description, prefer the relevant guide in the language of the current page.
  function faultGuide(text, colours) {
    const has = pattern => pattern.test(text);
    const cs = document.documentElement.lang.startsWith('cs');
    const de = document.documentElement.lang.startsWith('de');
    const battery = cs ? /\b(bateri\w*|baterk\w*|akumulator\w*|dobijeni)\b/
      : de ? /\b(batterie|batterieleuchte|batterielampe|batteriewarn\w*|ladekontrollleuchte)\b/
        : /\b(battery|charging system)\b/;
    const lamp = cs ? /\b(kontrolk\w*|sviti|blika|vystrah\w*)\b/
      : de ? /\b(leuchtet|blinkt|warnung|batterieleuchte|batterielampe|batteriewarn\w*|ladekontrollleuchte)\b/
        : /\b(light|lamp|symbol|warning|icon)\b/;
    const lowVoltage = has(/\b12v\b/);
    const red = colours.length === 1 && colours[0] === 'red';
    if (((red && has(battery)) || ((red || !colours.length) && lowVoltage && has(lamp))) &&
        !has(/\b(trakc\w*|hochvolt\w*|traction|high voltage|hybridni|klic\w*|key|schlussel\w*|led|wallbox\w*|olej\w*|oil|olkanne|oldruck|olstand|ollampe)\b/)) {
      return 'kontrolka-dobijeni-za-jizdy';
    }
    if (colours.length) return;

    const electric = /\b(phev|gte|ehybrid|e hybrid|plug in|hybrid\w*|tfsi e|(?:octavia|superb) iv|ev|elektromobil\w*|elektroauto|enyaq|born|id [34567])\b/;
    const noCharge = cs ? /\b(nenabij\w*|nenabil[oa]? se|(?:nejde|nelze|nemuzu) (?:ho |se |auto )?nabi[jt]\w*|nefunguje nabijeni|nabijeni (?:nejde|nefunguje))\b/
      : de ? /\b(lae?dt nicht|nicht (?:mehr )?laden|laden (?:nicht moglich|geht nicht)|ladevorgang startet nicht)\b/
        : /\b(not charging|(?:not|won t|wont|doesn t|doesnt|can t|cant|cannot) charge|charging (?:fails|won t start|does not start))\b/;
    if ((lowVoltage || has(/\b(agm|efb)\b/)) && has(noCharge)) return 'slaba-12v-baterie';
    if (has(electric) && has(noCharge) && !has(/\b(telefon\w*|phone|handy|usb)\b/)) {
      return 'elektromobil-nenabiji';
    }

    if (!has(/\b(dq\d{3}|dsg|s tronic|stronic)\b/)) return;
    const fault = cs ? /\b(neradi|nezaradi|nejde (?:za)?radit|nelze (?:za)?radit|nejede|nouzov\w*|zavad\w*|poruch\w*|chyba|prokluz\w*|blika prnds|prnds blika)\b/
      : de ? /\b(schaltet nicht|kein\w* gang|notlauf\w*|getriebefehler|fehler|storung|rutscht|schlupf)\b/
        : /\b(not shift\w*|won t shift|wont shift|no (?:drive|reverse)|cannot (?:shift|select)|fault|malfunction|limp mode|slip\w*)\b/;
    const judder = cs ? /\b(cuk\w*|skub\w*|trha\w*|trhne\w*)\b/
      : de ? /\b(ruckel\w*|rupf\w*)\b/ : /\b(jerk\w*|judder\w*|shudder\w*)\b/;
    if (has(fault) || (cs && /^(?:(?:dq\d{3}|dsg|s tronic) blika|blika (?:dq\d{3}|dsg|s tronic))$/.test(text))) {
      return 'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu';
    }
    if (has(judder)) {
      return has(/\b(rozjez\w*|anfahren|pulling away|moving off|taking off|from a (?:stop|standstill))\b/)
        ? 'auto-pri-rozjezdu-cuka' : 'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu';
    }
  }

  // DTCs are identifiers. Only explicit entries can supply an explanation.
  const codeGuide = source.getElementById('chybove-kody');
  const diagnosticGuide = codeGuide?.querySelector('[data-code-guide]');
  const codeEntries = new Map();
  for (const entry of source.querySelectorAll('[data-dtc]')) {
    for (const code of entry.dataset.dtc.split(' ')) codeEntries.set(code, entry);
  }
  const diagnosticService = catalogueServices.find(item => item.href === '../kompletni-diagnostika-vaseho-vozu/');
  // Match whole identifiers, keeping any failure type. A matching shape
  // alone never proves the code exists. Do not guess missing digits.
  const dtcPattern = /\b[pbcu] ?\d[a-f0-9]{2,}(?: (?:[a-f0-9]{2}|\d)\b)?\b/g;
  function codeResults(query, selectedBrand) {
    if (!codeGuide || !diagnosticGuide) return;
    const codes = [...new Set((query.match(dtcPattern) || []).map(value => value.replaceAll(' ', '').toUpperCase()))];
    const topic = local.codeTerms.split('|').some(term => containsPhrase(query, term));
    if (!codes.length && !topic) return;
    if (stopHelp && containsPhrase(query, 'stop') && !/\bstart stop\b/.test(query)) {
      return {items:[fromAnchor(stopHelp, selectedBrand)], message:ui.stop_warning};
    }
    const guideInfo = fromAnchor(diagnosticGuide, selectedBrand);
    const info = {href:outsideHub && selectedBrand ? '?znacka=' + selectedBrand + '#chybove-kody' : '#chybove-kody', title:codeGuide.querySelector('h2').textContent, description:ui.guide};
    const contact = codeGuide.querySelector('[data-code-contact]');
    const next = {href:contact.getAttribute('href'), title:contact.textContent, description:serviceConfig.label};
    const service = {href:diagnosticService.href, title:help.diagnostics || diagnosticService.title, description:serviceConfig.label};
    if (!codes.length) return {items:[info, guideInfo, service], message:local.codeIntro};
    const items = [guideInfo, service, next];
    if (codes.length > 1) return {items, message:local.oneCode};
    const code = codes[0];
    if (!/^[PBCU][0-3][0-9A-F]{3}(?:[0-9A-F]{2})?$/.test(code)) {
      return {items, message:help.check || local.unknownCode};
    }
    const entry = codeEntries.get(code);
    if (!entry) {
      // This code is an exact search keyword for the DSG guide, without
      // a standalone definition. Keep the guide but do not infer a cause.
      if (code === 'B116229') {
        const selector = source.querySelector('a[href*="/prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/"]');
        if (selector) items[0] = fromAnchor(selector, selectedBrand);
      }
      return {items, message:code + ' – ' + local.unknownCode};
    }
    const guide = fromAnchor(entry.querySelector('a'), selectedBrand);
    return {items:[guide, service, next], message:code + ' – ' + entry.querySelector('p').textContent};
  }

  // Broaden ordinary questions only after a direct lookup and spelling check
  // both fail. Never use similarity to identify a warning or fault code.
  const ignore = new Set(('jsem dnes auto vozu auta moje prosim poradit potrebuji potrebuju chtel chtela bych mam ' +
    'problem potize potreba dela nejde nelze nefunguje nejdou neco nejaky nevite proc servis servisu opravu oprava ' +
    'kontrola kontrolu vymena vymenu kolik stoji cena ceny pomoc vycistit vycisteni cisteni nekdo jste mate zkusenost nekdy ' +
    'like want need please vehicle help does with have about should could would service repair check what where price cost ' +
    'bitte fahrzeug habe ' +
    'mein meine kann nicht ohne hilfe kosten brauche machen lassen').split(' '));
  function relatedResults(query, articles, selectedBrand) {
    const words = [...new Set(query.split(' '))];
    if (readColours(words).length || words.some(w => oilWords.has(w)) ||
        /\b(stop|kontrolk\w*|blika\w*|sviti|vystrah\w*|warn\w*|leucht\w*|blink\w*|flashing|tlak\w*|pressure|druck|olej\w*|oil|olstand|oldruck|[pbcu]\d\w*)\b/.test(query)) return [];
    const terms = words.filter(w => w.length >= 4 && /^\p{L}+$/u.test(w) && !ignore.has(w) && !filler.has(w));
    if (!terms.length) return [];
    const otherSystem = serviceConfig.otherCalibration?.split('|').some(term => containsPhrase(query, term));
    if (otherSystem && serviceConfig.calibration.split('|').some(term => containsPhrase(query, term))) {
      return catalogueServices.filter(item => item.href === '../cenik/' || item.href === '../kontakt/')
        .map(({title,href}) => ({title,href,description:serviceConfig.label}));
    }
    const matches = [];
    function consider(item, phrases) {
      const keys = new Set(phrases.join(' ').split(' '));
      let score = 0;
      for (const term of terms) {
        if (keys.has(term)) score += 4;
        else if (term.length >= 6 && [...keys].some(key => {
          const stem = Math.max(5, Math.max(term.length, key.length) - 3);
          return key.length >= stem && key.slice(0, stem) === term.slice(0, stem);
        })) score += 2;
      }
      if (score) matches.push({...item, score});
    }
    for (const {title, href, names} of catalogueServices) {
      consider({title, href, description:serviceConfig.label}, names);
    }
    for (const a of articles) {
      const href = guideHref('../rady-pro-ridice/' + a.slug + '/', selectedBrand);
      consider({title:a.title, href, description:ui.guide},
        [a.name, ...a.keywords, ...(topics.get(a.slug) || []), ...a.sections.flatMap(section => section.phrases)]);
    }
    return matches.sort((a,b) => b.score - a.score).slice(0, 3);
  }

  async function lookup(raw, selectedBrand) {
    const normalized = raw.replace(/\bad blue\b/g, 'adblue');
    const codes = codeResults(normalized, selectedBrand);
    if (codes) {
      // Keep explicit, urgent warning messages ahead of a code explanation.
      const warning = normalized.replace(dtcPattern, ' ').trim().replace(/ +/g, ' ');
      if (!containsPhrase(warning, 'stop') && (readColours(warning.split(' ')).length ||
          /\b(tlak oleje|mazani|olejnicka|oil pressure|oldruck|pozar|fire|brand|nehoda|accident|unfall)\b/.test(warning))) {
        const urgent = await match(warning, selectedBrand);
        if (urgent.items.length) return urgent;
      }
      return codes;
    }
    const result = await match(normalized, selectedBrand);
    if (result.items.length || result.message !== ui.zero) return result;
    const corrected = normalized.split(' ').map(word => (Object.hasOwn(local.reword || {}, word) ? local.reword[word] : correct(word))).join(' ');
    const retry = corrected === normalized ? result : await match(corrected, selectedBrand);
    if (retry.items.length || retry.message !== ui.zero) return retry;
    const items = relatedResults(normalized, (await loadCatalogue()).advice, selectedBrand);
    return items.length ? {items, message:local.related} : result;
  }

  async function match(query, selectedBrand) {
    const words = query.split(' ');
    if (query === 'vin' && vinGuide) return {items:[fromAnchor(vinGuide, selectedBrand)]};
    const requestedColours = readColours(words);
    const terms = words.filter(word => !colourWords.has(word) && (!requestedColours.length || !prefixes.has(word)));
    if (stopHelp && terms.includes('stop') && terms.every(word => stopContext.has(word))) {
      return {items:[fromAnchor(stopHelp, selectedBrand)], message:ui.stop_warning};
    }
    const accidents = accidentGuidesFor(query);
    if (accidents.length) return {items:accidents.map(link => fromAnchor(link, selectedBrand))};
    if (!browse.has(query) && terms.every(word => vagueWords.has(word))) return {items:[], message:ui.more_detail};

    // Reuse the localised oil warning vocabulary even with a prefixed engine code.
    const oilTerms = terms.join(' ').replace(/\b(?:ea\d{3}(?: evo\d?)?|\d \d (?:tsi|tdi|tfsi))\b/g, ' ')
      .trim().split(/\s+/);
    const oil = lubricationResults(oilTerms, requestedColours, selectedBrand);
    if (oil) return oil;
    const registration = !requestedColours.length && registrationResults(query, selectedBrand);
    if (registration) return registration;
    const shortQuery = filler.size ? compact(query) : '';
    const { warningCards, advice } = await loadCatalogue();
    const services = requestedColours.length ? [] : serviceMatches(query, advice, selectedBrand);
    const topicsForQuery = browse.get(query);
    if (topicsForQuery) {
      const items = [];
      for (const target of topicsForQuery) {
        if (target === '#najit-kontrolku') {
          items.push({title:local.warningLabel,href:brandLinks.get(selectedBrand)?.href || target,description:ui.guide});
          continue;
        }
        const article = advice.find(entry => entry.slug === target);
        if (article) {
          items.push({title:article.title,href:guideHref(`../rady-pro-ridice/${target}/`, selectedBrand),description:ui.guide});
        } else {
          const page = catalogueServices.find(entry => entry.href === '../' + target + '/');
          if (page) items.push({title:page.title,href:page.href,description:serviceConfig.label});
        }
      }
      items.push(...services.filter(service => !items.some(item => item.href === service.href)));
      if (items.length) return {items,message:items.length > 1 ? (local.browseLabel || local.choose) : ''};
    }
    const text = terms.join(' ');
    const families = matchFamilies(text);
    const symptomQuery = document.documentElement.lang.startsWith('cs') ? symptomText(query) : query;
    const flashingGlow = /\b(blik[a-z]*|flash[a-z]*|blink[a-z]*)\b/.test(text) &&
      /\b(spirala|zhaveni|glow plug|vorgluh[a-z]*)\b/.test(text);
    const epc = containsPhrase(text, 'epc');
    const preheating = !flashingGlow && containsPhrase(text, 'zhaveni pred startem');
    // A preheat card is not a substitute for a flashing diesel warning.
    const specificWarning = card => (flashingGlow && card.id.startsWith('kontrolka-glow-fault-')) ||
      (epc && card.family.includes('epc')) || (preheating && card.id.startsWith('kontrolka-glow-preheat-'));
    const ranked = warningCards
      .filter(card => !selectedBrand || selectedBrand === card.brand)
      .filter(card => !flashingGlow || !card.id.startsWith('kontrolka-glow-preheat-'))
      .map(card => ({ card, score: specificWarning(card) && !requestedColours.length
        ? (selectedBrand ? 298 : 180) : rank(card, text, terms, families, requestedColours) }))
      .filter(({ score }) => score > 0)
      .map(({ card, score }) => {
        const source = brandLinks.get(card.brand);
        return {
          score,
          href: source.href + '#' + encodeURIComponent(card.id),
          title: card.title,
          description: [source.name, card.signal].filter(Boolean).join(' · '),
          image: card.image,
        };
      });
    const cs = document.documentElement.lang.startsWith('cs');
    const reportedFault = faultGuide(text, requestedColours);
    const direct = findOilGuide(oilTerms, requestedColours) ?? findDirectGuide(query, text, requestedColours);
    const directPath = direct?.href.split(/[?#]/)[0];
    const articleWords = [...new Set(words)];
    const batteryQuery = /\b(12v|agm|efb)\b/.test(query);
    const gearbox = /\b(dq\d{3}|dsg|s tronic|stronic|prevodovce|prevodovky|prevodovku|automatu|gearbox|transmission|getriebe|getriebeol|getriebeolwechsel)\b/.test(query);
    for (const article of advice) {
      const href = `../rady-pro-ridice/${article.slug}/`;
      if (href === directPath) continue;
      if (article.slug === 'auto-netopi-ventilator-fouka' && symptomQuery === 'hybrid netopi') continue;
      if (gearbox && article.slug === 'kdy-menit-motorovy-olej' && article.name !== query) continue;
      const topic = !requestedColours.length && article.name !== query && matchSection(article, query, symptomQuery);
      // A hybrid model name on its own cannot establish a heating fault.
      if (article.slug === 'plug-in-hybrid-topeni-a-palivo' && topic?.model &&
          (reportedFault || /\b(12v|agm|efb|kabel\w*|cable|ladekabel|ladestecker|unplug|konektor\w*)\b/.test(query))) continue;
      const symptom = symptomMatches.get(article.slug);
      const symptomMatch = symptom?.phrases.some(phrase => containsPhrase(query, phrase));
      const generalHeating = cs && article.slug === 'auto-netopi-ventilator-fouka' &&
        /\b(octavia|superb) iv\b/.test(query) && /\b(netopi|topeni)\b/.test(query) && symptomQuery !== 'hybrid netopi';
      const batteryFallback = batteryQuery && !requestedColours.length && article.slug === 'slaba-12v-baterie';
      const score = Math.max(batteryFallback ? 90 : 0, generalHeating && !requestedColours.length ? 215 : 0, article.slug === reportedFault ? 297 : 0, topic?.score || 0, symptomMatch ? 250 : 0, mappedScore(article.slug, query, requestedColours, shortQuery),
        rankArticle(article, query, articleWords, requestedColours));
      if (score > 0) {
        const section = topic && (!symptomMatch || topic.score >= 250 || topic.section.id === symptom.anchor)
          ? topic.section : null;
        const anchor = section?.id || (symptomMatch && symptom.anchor);
        const target = anchor ? `${href}#${anchor}` : (firstStepLinks.get(href) ?? href);
        ranked.push({score, href:guideHref(target, selectedBrand), title:section?.label || article.title,
          description:section && section.label !== article.title ? article.title : ui.guide,
          section:!!anchor, summary:article.summary});
      }
    }
    // A single meaningful word can occur only inside a longer keyword or
    // summary. Use this fallback solely when the normal search found nothing.
    if (!direct && !ranked.length && !requestedColours.length && words.length === 1 &&
        query.length >= 4 && !fold(local.boilerplate || '').split(' ').includes(query)) {
      for (const article of advice) {
        const keyword = article.keywords.some(key => containsPhrase(key, query)) ||
          (standalone.has(query) && topics.get(article.slug)?.some(key => containsPhrase(key, query)));
        const summary = article.summary || '';
        if (!keyword && (summary.includes(local.boilerplate) || !article.searchableWords.has(query))) continue;
        const href = `../rady-pro-ridice/${article.slug}/`;
        ranked.push({score:keyword ? 15 : 10, href:guideHref(firstStepLinks.get(href) ?? href, selectedBrand),
          title:article.title, description:ui.guide});
      }
    }
    for (const service of services) {
      const existing = ranked.find(item => item.href === service.href);
      if (existing) existing.score = Math.max(existing.score, service.score);
      else ranked.push(service);
    }
    ranked.sort((a, b) => b.score - a.score);
    if (direct) ranked.unshift({href:guideHref(direct.href, selectedBrand), title:direct.title, description:ui.guide});
    const emptyStatus = requestedColours.length ? (ui.no_colour_match ?? ui.zero) : ui.zero;
    let message = ranked[0]?.service && ranked.length > 1 ? local.services.choose : '';
    if (ranked[0]?.section && ranked.length > 1) message = local.choose;
    if (ranked[0]?.quote) message = help.quote;
    if (ranked[0]?.href.startsWith('../cenik/#cenik-')) message = help.variants;
    if (ranked[0]?.href === '../cenik/#polozka-kalibrace-asistent' && help.scope) message = help.scope;
    return {items:ranked, message:ranked.length ? message : emptyStatus};
  }

  async function search(query, selectedBrand, requestedRevision) {
    setStatus(ui.loading);
    try {
      const {items,message} = await lookup(query, selectedBrand);
      if (revision !== requestedRevision) return;
      const shown = items.slice(0,10).map(item => resultLink(item.href, item.title, item.description, item.image));
      results.replaceChildren(...shown);
      results.hidden = !shown.length;
      setStatus(message || ui.count.replace('{shown}', String(shown.length)).replace('{total}', String(items.length)),
        !shown.length && message !== ui.more_detail);
    } catch {
      if (revision === requestedRevision) setStatus(ui.error);
    }
  }

  function setupAssistant() {
    const dialog = document.getElementById('advisor');
    const toggle = document.querySelector('.ask-js');
    if (!dialog?.showModal || !toggle) return;
    if (dialog.parentElement !== document.body) document.body.append(dialog);
    const ask = dialog.querySelector('form');
    const field = ask.querySelector('input');
    const feedback = dialog.querySelector('[role="status"]');
    const links = dialog.querySelector('ul');
    const suggestions = dialog.querySelector('.examples');
    const make = dialog.querySelector('.chosen-make');
    function selectBrand() {
      if (outsideHub) {
        const slug = new URLSearchParams(location.search).get('znacka') ||
          location.pathname.match(/\/(?:servis-|kontrolky-|kontrolky-a-vystrazna-hlaseni\/)([a-z-]+)\/(?:index[.]html)?$/)?.[1];
        brand.value = brandLinks.has(slug) ? slug : '';
      }
      make.textContent = brandLinks.get(brand.value)?.name || '';
    }
    selectBrand();
    let turn = 0;
    function reset() {
      turn++;
      feedback.textContent = '';
      links.replaceChildren();
      suggestions.hidden = false;
    }
    async function respond() {
      reset();
      const query = fold(field.value);
      if (query.length < 2) {
        feedback.textContent = ui.more_detail;
        return;
      }
      const current = turn;
      suggestions.hidden = true;
      feedback.textContent = ui.loading;
      try {
        let {items,message} = await lookup(query, brand.value);
        if (current !== turn) return;
        if (!items.length && message === ui.zero && help.miss) {
          message = help.miss;
          items = [diagnosticService, booking].filter(Boolean);
        }
        const best = items[0];
        const slug = best?.href.match(/\/rady-pro-ridice\/([a-z0-9-]+)\//)?.[1];
        // Never present a generic oil-pressure summary for a level warning.
        const summary = best?.summary && !best.href.includes('#') && !best.summary.includes(local.boilerplate)
          ? best.summary : '';
        const ambiguous = items.length > 1 && best.score !== undefined && best.score === items[1].score;
        feedback.textContent = message || (ambiguous ? local.choose : best?.section ? local.found : replies[slug] || summary || local.found);
        suggestions.hidden = !!items.length;
        const shown = items.slice(0, 3);
        function addResult(item) {
          const row = resultLink(item.href, item.title, item.description, item.image);
          if (!item.image) row.querySelector('small').remove();
          links.append(row);
        }
        shown.forEach(addResult);
        if (items.length > shown.length) {
          const row = document.createElement('li');
          const more = document.createElement('button');
          more.type = 'button';
          more.textContent = local.more + ' (' + items.length + ')';
          more.onclick = () => {
            if (outsideHub) {
              row.remove();
              items.slice(shown.length).forEach(addResult);
              links.children[shown.length].querySelector('a').focus();
            } else {
              dialog.close();
              input.value = field.value;
              input.dispatchEvent(new Event('input'));
              input.focus();
            }
          };
          row.append(more);
          links.append(row);
        }
      } catch {
        if (current === turn) feedback.textContent = ui.error;
      }
    }
    toggle.hidden = false;
    toggle.onclick = () => {
      reset();
      selectBrand();
      field.value = input.value;
      dialog.showModal();
      if (field.value.trim()) respond();
    };
    dialog.querySelector('.close-advisor').onclick = () => dialog.close();
    dialog.addEventListener('close', reset);
    dialog.addEventListener('click', event => {
      const target = event.target.closest('a[href]');
      if (!target) return;
      dialog.close();
      if (!outsideHub && target.hash === '#chybove-kody' && target.hash === location.hash) {
        input.value = '';
        input.dispatchEvent(new Event('input'));
        codeGuide.scrollIntoView();
      }
    });
    field.addEventListener('input', reset);
    ask.addEventListener('submit', event => {
      event.preventDefault();
      if (matchMedia('(pointer: coarse)').matches) field.blur();
      respond();
    });
    for (const button of suggestions.querySelectorAll('button')) {
      button.onclick = () => {
        field.value = button.textContent;
        respond();
      };
    }
  }

  function refresh(delay) {
    clearTimeout(timer);
    const requestedRevision = ++revision;
    const query = fold(input.value);
    results.replaceChildren();
    results.hidden = true;
    setStatus('');
    if (query.length < 2) return;

    timer = setTimeout(() => search(query, brand.value, requestedRevision), delay);
  }

  if (outsideHub) {
    setupAssistant();
    return;
  }
  input.addEventListener('input', () => refresh(180));
  brand.addEventListener('change', () => refresh(0));
  form.addEventListener('submit', event => {
    event.preventDefault();
    // Only an explicit submit opens the article. Keep typing and filtering in place.
    if (fold(input.value) === 'vin' && vinGuide) {
      clearTimeout(timer);
      location.assign(guideHref(vinGuide.getAttribute('href'), brand.value));
      return;
    }
    refresh(0);
  });
  panel.hidden = false;
  setupAssistant();
};
if (document.getElementById('warning-search')) window.initJSAdvice(document, location.href);
