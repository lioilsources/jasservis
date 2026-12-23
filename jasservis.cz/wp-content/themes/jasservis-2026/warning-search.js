window.initJSAdvice = function initJSAdvice(source, hub) {
  const outsideHub = source !== document;
  const panel = source.getElementById('warning-search');
  if (!panel) return;

  const form = panel.querySelector('form');
  const input = panel.querySelector('input');
  // Native maxlength silently drops the end of a paste. Keep the input intact
  // and reject oversized questions in full before any matching or suggestions.
  const maxQuestionLength = 2000;
  const questionTooLong = ({
    cs:'Dotaz je delší než 2 000 znaků. Nebyl vyhodnocen. Zkraťte ho a ponechte v něm aktuální příznaky a přesné znění výstrahy.',
    en:'This question is longer than 2,000 characters and has not been processed. Shorten it, keeping the current symptoms and the exact warning message.',
    de:'Die Frage ist länger als 2.000 Zeichen und wurde nicht ausgewertet. Bitte kürzen Sie den Text und behalten Sie die aktuellen Symptome und den genauen Wortlaut der Warnmeldung bei.'
  })[document.documentElement.lang.split('-')[0]];
  input.removeAttribute('maxlength'); // Also support an already cached copy of the hub.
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

  let catalogue, loadedCards;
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
        .then(({ cards, controls = [], guides: articles = [] }) => {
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
                keywords: [...(article.keywords ?? []).map(fold), ...(articleTerms.get(article.slug) || [])],
              };
            });
          for (const item of advice) {
            remember(item.name);
            for (const section of item.sections) section.phrases.forEach(remember);
          }
          loadedCards = [...warningCards, ...controls];
          return { warningCards, controls, advice };
        })
        .catch(error => {
          catalogue = undefined;
          throw error;
        });
    }
    return catalogue;
  }

  // Only link predefined phone numbers in assistant-generated messages.
  function showMessage(node, message, emergency = false) {
    const phone = emergency
      ? /(\+420 605 399 448|\+420 608 313 437|\b112\b|\b150\b|\b155\b)/
      : /(\+420 605 399 448|\+420 608 313 437)/;
    node.replaceChildren(...message.split(phone).map((text,index) => {
      if (index % 2 === 0) return text;
      const link = document.createElement('a');
      link.href = 'tel:' + text.replaceAll(' ', '');
      link.textContent = text;
      return link;
    }));
  }

  function setStatus(message, showFeedback = false, emergency = false) {
    showMessage(status,message,emergency);
    if (feedback) feedback.hidden = !showFeedback;
  }

  function matchFamilies(query) {
    const family = byTerm.get(query)?.family;
    if (family) return new Set([family]);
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
    if (has(/\b(smrdi|zapacha|citim|citit|zapach|smrad|puch)\b/) &&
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
      return { href: czech ? '../rady-pro-ridice/oleje/#zluta-olejnicka' : href.split('#')[0] + '#article-oil-differences', title: ui.oil_level_guide };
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
  async function approvedPrices() {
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
      if (help.taxLabel && list.querySelector('.approved-price-vat')?.textContent.trim() !== help.taxLabel) return null;
      return list;
    } catch (error) {
      priceList = undefined;
      throw error;
    }
  }

  async function publishedPrice(rowId) {
    const row = (await approvedPrices())?.getElementById(rowId);
    const value = row?.querySelector('.approved-price-value')?.textContent.trim();
    const unit = row?.querySelector('.approved-price-unit')?.textContent.trim();
    return value && unit && local.vat ? {value,unit} : null;
  }

  async function addPrice(rowId, label) {
    try {
      const published = await publishedPrice(rowId);
      if (!published) return;
      const {value,unit} = published;
      const price = document.createElement('span');
      price.className = 'advice-price';
      price.textContent = value + ' ' + local.vat + ' / ' + unit;
      label.append(price);
    } catch {
      // The price list link still works when the amount cannot be fetched.
    }
  }

  // Search configuration uses stable service keys across all three languages.
  function publicServiceHref(href) {
    return document.documentElement.lang.startsWith('en') && typeof href === 'string'
      ? href.replace(/(^|\/)kompletni-diagnostika-vaseho-vozu\/(?=[?#]|$)/, '$1complete-vehicle-diagnostics/') : href;
  }

  function resultLink(href, title, description, image) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    const label = document.createElement('span');
    const name = document.createElement('strong');
    const meta = document.createElement('small');
    href = publicServiceHref(href);
    link.setAttribute('href', outsideHub ? new URL(href, hub).href : href);
    if (href==='https://dataovozidlech.cz/vyhledavani') link.referrerPolicy='no-referrer';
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
  // catalogues and price list are fetched. Queries never leave this page.
  const local = JSON.parse(source.getElementById('advisor-data')?.textContent || '{}');
  const help = local.help || {};
  const replies = local.answers || {};
  const topics = new Map(Object.entries(local.phrases || {}).map(([slug, text]) =>
    [slug, text.split('|').map(phrase => fold(phrase).replace(/\bgeometrii\b/g, 'geometrie'))]));
  // The Czech hub carries one offline vocabulary, also used in external dialogs.
  // Never feed slang into spelling correction or replace words inside a report.
  const byTerm = new Map(), completions = new Map(), articleTerms = new Map();
  // Only names from the public dictionary are eligible for completion. Never
  // correct identifiers, digits, negatives, arbitrary sentences or unknown DTCs.
  const terms = new Map(), termMenus = new Map(), compactTerms = new Map();
  const suggestionsByWord = [], wordVariants = new Map();
  function addTerm(row) {
    if (row.menu) { termMenus.set(row.label,row.menu); return; }
    for (const original of row.names) {
      const key = fold(original);
      if (!key || key.length < 2) continue;
      const item = {...row, query:original};
      if (row.category==='Odpovědi') item.label=original;
      if (row.category.startsWith('87 ')) item.label=row.label.split(' – ')[0];
      const current = terms.get(key);
      if (!current || row.ask || (!current.ask && (row.message || (row.driver && !current.message)))) terms.set(key,item);
      if (row.ask || row.pro || row.driver || !/^[a-z ]{5,40}$/.test(key) || /^ne/.test(key)) continue;
      const compact = key.replaceAll(' ','');
      const old = compactTerms.get(compact);
      if (!compactTerms.has(compact) || old?.id === item.id) compactTerms.set(compact,item);
      else compactTerms.set(compact,null);
      suggestionsByWord.push([key,item]);
      if (compact.length>=6) {
        if (!wordVariants.has(compact.length)) wordVariants.set(compact.length,[]);
        wordVariants.get(compact.length).push([compact,item]);
      }
    }
  }

  function automotiveTerm(q) {
    if (!czech || !q || q.length>145) return;
    if (terms.has(q)) return terms.get(q);
    if (/\b(?:nikdy|ne|po|pred|pouze|jen|obcas|stale|studena|tepla|bez|nefunguje|nesviti|nebrzdi)\b/.test(q)) return;
    const bare = q.replace(/^(?:co je to|co je|co znamena|hledam|resim|jak funguje|prosim o|potrebuji) /,'');
    if (terms.has(bare)) return terms.get(bare);
    const rest = withoutVehicle(bare);
    if (rest && rest !== bare && terms.has(rest) && !terms.get(rest).serviceIntent && !/^\d/.test(rest)) return terms.get(rest);
    if (!/^[a-z ]{5,40}$/.test(bare) || /^ne/.test(bare)) return;
    const word = bare.replaceAll(' ','');
    if (compactTerms.has(word)) return compactTerms.get(word);
    if (word.length<6 || word.length>25 || bare.includes(' ') || dictionary.has(word)) return;
    let found;
    for (const size of [word.length-1,word.length,word.length+1]) {
      for (const [name,item] of wordVariants.get(size) || []) {
        if (word[0]!==name[0] || !nearby(word,name)) continue;
        if (found && found.id!==item.id) return;
        found=item;
      }
    }
    return found && {...found,uncertain:true};
  }

  function termHints(q) {
    if (!czech || !/^[a-z ]{4,32}$/.test(q) || /^(?:ne|sviti|auto |proc |cena |kolik |jak )/.test(q)) return [];
    const choices=new Map();
    for (const [name,item] of suggestionsByWord) {
      if (!name.includes(q) || choices.has(item.label)) continue;
      const label=fold(item.label).includes(q) ? item.label : item.query+' – '+item.label;
      choices.set(item.label,{label,kind:ui.guide,action:{query:item.query}});
      if (choices.size>=5) break;
    }
    return [...choices.values()];
  }

  function publicTermAnswer(row,make) {
    const {topic:k,label,target,message,pro,ask,driver} = row;
    const response = (text,...links) => ({...answer(text,...links),noIntake:true,noTopicAI:true});
    if (ask) return response(message);
    const link = target.startsWith('rady-pro-ridice/')
      ? {title:label,href:guideHref('../'+target,make),description:ui.guide}
      : k==='@contact' ? booking : k==='-' || k==='?' ? diagnosticService :
        {title:k==='warn'?'Kontrolky podle značky':label,href:'../'+target,description:ui.guide};
    const special={
      '88':'Jde o starší konstrukci. Který model, rok a motor řešíte? Postupy pro moderní systémy nelze automaticky přenést.',
      '89':'Uveďte konkrétní spoj nebo úkon. Předepsaný přípravek a postup nelze určit jen podle názvu nářadí.',
      '90':'Kterého dílu se dotaz týká? Pro posouzení je třeba znát místo a způsob měření i přípustné meze z dílenské příručky.',
      '91':'Uveďte měřicí bod, provozní podmínky, jednotku a průběh signálu. Výsledek porovnejte s předpisem pro dané provedení.',
      '100':'Označení platformy samo neurčuje konstrukci ani kompatibilitu. O jaký vůz a systém jde?',
      '101':'Označení systému samo neurčuje vůz ani rozsah našich služeb. Uveďte značku, model, rok a co potřebujete vyřešit.',
      '102':'Podobné číslo nebo vzhled nezaručují shodu dílů. Je nutné ověřit úplné číslo včetně indexu a provedení vozu.',
      '103':'Označení souboru nebo datové sady samo nepotvrzuje použitelnost. Uveďte přesnou identifikaci jednotky a účel ověření.',
      '104':'Stav záznamu nepotvrzuje vadný díl. Opište celý kód, stav, jednotku a okolnosti uložení. Ověřte, zda je závada právě aktivní.',
      '105':'Uveďte typ pohonu, model a přesné hlášení. Do vysokonapěťové soustavy nezasahujte.',
      '106':'Jde o mild hybrid, plný hybrid, nebo vůz nabíjený ze zásuvky? Chování se podle provedení liší.'
    }[row.category.split(' ')[0]];
    if (special) return response(label+'. '+special,...(row.category.startsWith('101 ')?[]:[link]));
    if (message) return response(message,link);
    if (pro) {
      const need = {
        gas:'Typ a množství chladiva ověřte podle štítku klimatizace a dokumentace konkrétního vozu. Pošlete fotografii štítku, model a rok.',
        dsg:'Potřebujeme přesný kód převodovky a VIN. Rozlište mechanickou část, mechatroniku a druh výměny. Bez ověření konkrétního provedení nelze určit náplň ani interval.',
        oils:'Viskozita nenahrazuje schválení výrobce. Normu ověříme podle VIN, kódu motoru a servisního režimu.',
        '@adas':'Který model, rok a generaci kamery nebo radaru řešíte? Číslo přípravku a nastavení lze určit až podle příslušného postupu výrobce.',
        ready:'Příčinu izolační závady nelze potvrdit na dálku. Vůz nepoužívejte ani nenabíjejte. Nemanipulujte s vysokonapěťovou soustavou a obraťte se na kvalifikovaný servis.',
        hyb:'SOH nelze určit z aktuálního nabití ani z dojezdu. Uveďte model, rok a výsledek měření včetně použité metody.',
        diff:'Uveďte kód motoru, přesné označení snímače, chybový kód, provozní podmínky a hodnotu s jednotkou. Postup a meze je třeba ověřit pro konkrétní systém.',
        ex:'Uveďte motor, typ filtru a přesný název měřené hodnoty s jednotkou. Saze, popel a vypočtené a měřené hodnoty nelze zaměňovat.',
        dtc:'Uveďte adresu jednotky, číslo HW a SW, přesný kód a celý text závady včetně okolností. Platnost servisní informace je nutné ověřit pro konkrétní vůz.',
        '-':'Upřesněte místo měření nebo konkrétní spoj, model, rok a kód agregátu. Hodnotu ani přípravek bez odpovídající dílenské dokumentace nelze určit.'
      };
      return response(need[k] || 'Uveďte model, rok, kód agregátu a identifikaci příslušné jednotky z ODIS. Předepsaný postup a hodnoty lze potvrdit až podle dokumentace daného provedení.',link);
    }
    if (k==='?') return response(row.category.startsWith('29') ?
      'Odkud zvuk vychází? Mění se s otáčkami motoru, rychlostí, při zatáčení nebo brzdění?' :
      'Odkud projev vychází a za jakých okolností? Při kouři z vozu bezpečně zastavte, vystupte, vzdalte se a volejte 112. Barva ani zápach samy neurčují příčinu.');
    const question = {
      warn:'Jakou barvu má symbol, svítí trvale nebo bliká a co hlásí displej? Uveďte model a rok.',
      gear:'Který stupeň nebo režim je zvolen? Opište hlášení a doplňte kód převodovky. Při ztrátě záběru bezpečně zastavte.',
      ac:'Nefunguje ventilátor, nebo vzduch proudí a nechladí? Uveďte, kdy se projev objeví.',
      one:'Liší se množství vzduchu, nebo jeho teplota? Která strana je postižená?',
      pow:'Je výkon omezený trvale, nebo jen pod zátěží? Uveďte motor, kontrolky a přesné hlášení.',
      turbo:'Vrátí se výkon po restartu? Popište zatížení, motor a uložené kódy. Projev sám nepotvrzuje závadu turba.',
      shake:'Jak dlouho zvuk nebo vibrace trvají? Mění se po zahřátí či při změně otáček?',
      start:'Otáčí startér motorem? Je problém po delším stání, za studena nebo i po zahřátí?',
      ride:'Při jaké rychlosti se vibrace projeví a mění se při brzdění? Při náhlé nestabilitě bezpečně zastavte a dál nejeďte.',
      weak:'Rozsvítí se po zapnutí zapalování přístroje? Uveďte model a co se stalo před výpadkem.',
      acc:'Opište přesné hlášení, model a rok. Předcházela potížím oprava nárazníku nebo výměna skla?',
      oils:'Samotná viskozita nestačí. Schválení oleje ověřte podle motoru, VIN a servisního režimu.',
      cool:'Kapalinu neurčujte podle barvy. Rozhoduje specifikace pro konkrétní vůz.',
      dtc:'Uveďte jednotku, přesný kód a celý text závady. Vymazání záznamu závadu neodstraní.',
      dsg:'Uveďte konkrétní kód převodovky a model vozu. Náplně i intervaly se liší podle provedení.',
      ex:'Jaký máte motor a co přesně hlásí displej? Rozlišujeme filtr u dieselu a u zážehového motoru.',
      scr:'Jde o doplnění AdBlue, nebo o hlášení závady systému SCR? Opište text displeje a dojezd.',
      info:'Který infotainment máte a co přesně přestalo fungovat?',
      roz:'O jaký motor jde? Typ rozvodů a předepsaný interval je nutné ověřit podle konkrétního provedení.',
      '-':'Samostatný návod k tématu nemáme. Upřesněte model, rok, motor a co potřebujete ověřit.'
    };
    const prompt = question[k] || (k.startsWith('@') ? 'Jaký model, rok výroby a konkrétní požadavek máte?' :
      'Uveďte model, rok a okolnosti projevu. Samotný popis neurčuje vadný díl.');
    return response((row.uncertain?'Myslíte „'+label+'“? ':driver?'':label+'. ')+prompt,link);
  }

  // The same reviewed tables serve the standalone hub and the site dialog.
  const technical = JSON.parse(source.getElementById('automotive-lookup')?.textContent || '{}');
  const translations = new Map(), safetyAliases = new Map();
  for (const row of technical.tr || []) {
    for (const alias of row[2]) translations.set(fold(alias),row);
  }
  for (const row of technical.urgent || []) {
    // Older pages in the browser cache carry one phrase per row.
    for(const phrase of [].concat(row[0])) safetyAliases.set(fold(phrase).replace(/ß/g,'ss'),row);
  }

  // Distinguish active loss of braking from a stationary report or a question.
  // Do not assume a particular parking brake or transmission design.
  // Compare the literal manual reference before any accent removal or
  // tokenisation. Never infer applicability from model year or an old turn.
  function brakeHandbook(q,make,mechanical=false) {
    if (!mechanical && !q.includes(' epb ')) return;
    const sourceText=document.querySelector('#ask-text')?.value || '';
    if (fold(sourceText)!==q) return;
    // Folding loses uncertainty and negation markers. Only accept a literal
    // EPB token and an unambiguous prefix. Keep punctuation on the question.
    const raw=sourceText.trim().normalize('NFC');
    if (!mechanical && !/\sEPB\s/i.test(raw)) return;
    const parts=mechanical ?
      /^(.+?) (?:(?:s |mit |with )?epb )?(?:muj navod|navod k vozu|my manual|mein bordbuch) (.+)$/.exec(q) :
      /^(.+?) (?:s |mit |with )?epb (?:muj navod|navod k vozu|my manual|mein bordbuch) (.+)$/.exec(q);
    if (!parts) return;
    for (const profile of (mechanical ? technical.mechanical : technical.epb) || []) {
      if ((make && make!==profile.brand) || !profile.models.includes(parts[1])) continue;
      const reference=profile.reference+(profile.filename?'.pdf':'');
      const key=fold(reference)+' ';
      if (!parts[2].startsWith(key)) continue;
      const literal=sourceText.trim().split(/\s+/).some(t=>t.replace(/[,.:;]$/,'').toLowerCase()===reference.toLowerCase());
      if (!literal) continue;
      const start=raw.toLowerCase().indexOf(reference.toLowerCase());
      if (start<0 || !/^[\p{L}\p{N}\s.]+$/u.test(raw.slice(0,start))) continue;
      const suffix=raw.slice(start+reference.length);
      if (!/^[,.:;]?\s+[\p{L}\p{N}\s,]+[.!?]*$/u.test(suffix)) continue;
      return {profile,question:parts[2].slice(key.length)};
    }
  }
  function brakeAdvice(profile) {
    if (profile.action==='vwPress') return shopText(
      'Jen pokud brzdovým pedálem nelze zastavit, stiskněte a držte tlačítko parkovací brzdy (P) na voliči jízdy. Vůz prudce zabrzdí, zazní signál. Brzdná dráha se prodlouží.',
      'Only if the foot brake cannot stop the vehicle, press and hold the parking brake button (P) on the drive selector. Expect strong braking, a warning tone and a longer stopping distance.',
      'Nur wenn die Fußbremse das Fahrzeug nicht anhalten kann, die Parkbremstaste (P) am Fahrstufenschalter drücken und gedrückt halten. Starke Bremsung, Warnton und längerer Bremsweg.');
    if (profile.action==='vwPull') return shopText(
      'Jen pokud brzdovým pedálem nelze zastavit, přitáhněte spínač parkovací brzdy (P) na středové konzole a držte ho přitažený. Neřaďte P. Vůz prudce zabrzdí, zazní signál. Brzdná dráha se prodlouží.',
      'Only if the foot brake cannot stop the vehicle, pull and hold the parking brake switch (P) on the centre console. Do not select P on the transmission. Expect strong braking, a warning tone and a longer stopping distance.',
      'Nur wenn die Fußbremse das Fahrzeug nicht anhalten kann, die Parkbremstaste (P) in der Mittelkonsole ziehen und gezogen halten. Nicht am Getriebe P einlegen. Starke Bremsung, Warnton und längerer Bremsweg.');
    if (profile.action==='press') return shopText(
      'Pouze pokud brzdovým pedálem nelze zastavit, stiskněte a držte tlačítko elektrické parkovací brzdy (P) na voliči jízdy. Brzdná dráha může být výrazně delší.',
      'Only if the foot brake cannot stop the car, press and hold the electronic parking brake button (P) on the drive selector. Stopping distance may be much longer.',
      'Nur wenn die Fußbremse den Wagen nicht anhalten kann, die Taste (P) der elektrischen Parkbremse am Fahrstufenschalter drücken und gedrückt halten. Der Bremsweg kann deutlich länger sein.');
    if (profile.action==='pullOnly') return shopText(
      'Pouze pokud brzdovým pedálem nelze zastavit, přitáhněte spínač elektrické parkovací brzdy (P) a držte ho přitažený. Nejde o polohu P převodovky. Brzdná dráha může být výrazně delší.',
      'Only if the foot brake cannot stop the car, pull and hold the electronic parking brake switch (P). Do not select P on the gear selector. Stopping distance may be much longer.',
      'Nur wenn die Fußbremse den Wagen nicht anhalten kann, den Schalter (P) der elektrischen Parkbremse ziehen und gezogen halten. Nicht am Getriebe P einlegen. Der Bremsweg kann deutlich länger sein.');
    if (profile.action==='audiPull') return shopText(
      'Pouze pokud brzdovým pedálem nelze zastavit, přitáhněte spínač elektrické parkovací brzdy (P) a držte ho přitažený. Nejde o polohu P převodovky. Přidání plynu brzdění přeruší. Hrozí smyk, zejména v zatáčce. Vůz prudce zabrzdí a zazní signál.',
      'Only if the foot brake cannot stop the car, pull and hold the electronic parking brake switch (P). Do not select P on the gear selector. Accelerating interrupts braking. Risk of skidding, especially on bends. Expect sharp braking and a warning tone.',
      'Nur wenn die Fußbremse den Wagen nicht anhalten kann, den Schalter (P) der elektrischen Parkbremse ziehen und gezogen halten. Nicht am Getriebe P einlegen. Gasgeben unterbricht die Bremsung. Schleudergefahr, besonders in Kurven. Das Fahrzeug bremst stark und ein Signal ertönt.');
    if (profile.action==='skodaPull') return shopText(
      'Pouze pokud brzdovým pedálem nelze zastavit, přitáhněte spínač elektrické parkovací brzdy (P) a držte ho přitažený. Nejde o polohu P převodovky. Puštění spínače nebo sešlápnutí plynu brzdění ukončí. Vůz prudce zabrzdí a zazní signál.',
      'Only if the foot brake cannot stop the car, pull and hold the electronic parking brake switch (P). Do not select P on the gear selector. Releasing the switch or pressing the accelerator ends braking. Expect sharp braking and a warning tone.',
      'Nur wenn die Fußbremse den Wagen nicht anhalten kann, den Schalter (P) der elektrischen Parkbremse ziehen und gezogen halten. Nicht am Getriebe P einlegen. Loslassen oder Gasgeben beendet die Bremsung. Das Fahrzeug bremst stark und ein Signal ertönt.');
    return shopText(
      'Pouze pokud brzdovým pedálem nelze zastavit, přitáhněte spínač elektrické parkovací brzdy (P) a držte ho přitažený. Nejde o polohu P převodovky. Puštění spínače nebo sešlápnutí plynu brzdění ukončí. Brzdná dráha může být výrazně delší.',
      'Only if the foot brake cannot stop the car, pull and hold the electronic parking brake switch (P). Do not select P on the gear selector. Releasing the switch or pressing the accelerator ends braking. Stopping distance may be much longer.',
      'Nur wenn die Fußbremse den Wagen nicht anhalten kann, den Schalter (P) der elektrischen Parkbremse ziehen und gezogen halten. Nicht am Getriebe P einlegen. Loslassen oder Gasgeben beendet die Bremsung. Der Bremsweg kann deutlich länger sein.');
  }
  function movingBrakeLoss(q,make) {
    if (!/\b(?:brzd\w*|nebrzdi|brak\w*|brems\w*|nezpomaluje)\b/.test(q)) return;
    if (/\b(?:vcera|loni|neni pravda|nerikam|neprestalo|simulace|kdyby|zase brzdi|uz brzdi|parkovaci brzda|rucni brzda|prives\w*|yesterday|what if|no longer|gestern|was ware|handbremse|parking brake|hori|pozar|fire|brennt|kolejich|prejezdu|tracks|gleisen)\b/.test(q)) return;
    const loss=/\b(?:(?:brzdov\w* )?pedal\w*(?: brzdy)? (?:se )?(?:mi )?(?:pada|propada|zajizdi|sjizdi|klesa|jde|spadl|propadl) (?:se )?(?:az )?(?:na|k|do) (?:podlahu|podlaze|zem|zemi)|brake pedal (?:sinks|is sinking|drops|dropped|falls|fell|sank|sags)(?: down)?(?: to the floor)?|brake pedal (?:goes|went|has gone|is going) (?:all the way )?(?:down|to the floor)|brake pedal (?:to the |on the )?floor|bremspedal (?:sinkt|fallt|sackt)(?: \w+){0,3}|bremspedal (?:geht|ist)(?: \w+){0,3} (?:ab|durch|boden|durchgesackt|durchgefallen|abgesackt|weg)|bremspedal am boden|propada (?:se )?(?:mi )?(?:brzdov\w* )?pedal\w*(?: brzdy)?|(?:brzdov\w* )?pedal\w*(?: brzdy)? (?:se )?(?:mi )?propada|auto (?:mi )?(?:vubec |skoro )?nebrzdi|(?:auto |vuz )?(?:mi )?prestal[oa]? brzdit|selhal[ay] (?:mi )?brzd[ay]|brzdy (?:mi )?(?:selhaly|nezabiraji|nefunguji)|(?:prisel|prisla|prisli jsme) (?:jsem )?o brzdy|jedu bez brzd|nejde (?:mi )?brzdit|nefungujou (?:mi )?brzdy|brzdy (?:mi )?nefungujou|i (?:can t|cannot) brake|ich kann nicht bremsen|brzdov\w* pedal (?:je )?na podlaze|brakes (?:failed|do not work|don t work)|have no brakes|bremsen (?:versagen|funktionieren nicht)|fahre ohne bremsen)\b/;
    const rolling=/\b(?:jedu|jedeme|za jizdy|pri jizde|behem jizdy|v jizde|na dalnici|z kopce|nejde mi zastavit|nemuzu zastavit|driving|while moving|on the motorway|fahre|wahrend der fahrt|auf der autobahn)\b/;
    // A brake pedal sinking to the floor: while moving it is brake failure; when it is not said
    // whether the car moves or stands, the answer covers both.
    const pedalSinks=/\b(?:(?:brzdov\w* )?pedal\w*(?: brzdy)? (?:se )?(?:mi )?(?:pada|propada|zajizdi|sjizdi|klesa|jde|spadl|propadl) (?:se )?(?:az )?(?:na|k|do) (?:podlahu|podlaze|zem|zemi)|propada (?:se )?(?:mi )?(?:brzdov\w* )?pedal\w*(?: brzdy)?|(?:brzdov\w* )?pedal\w*(?: brzdy)? (?:se )?(?:mi )?propada|brake pedal (?:sinks|is sinking|drops|dropped|falls|fell|sank|sags)(?: down)?(?: to the floor)?|brake pedal (?:goes|went|has gone|is going) (?:all the way )?(?:down|to the floor)|brake pedal (?:to the |on the )?floor|bremspedal (?:sinkt|fallt|sackt)(?: \w+){0,3}|bremspedal (?:geht|ist)(?: \w+){0,3} (?:ab|durch|boden|durchgesackt|durchgefallen|abgesackt|weg)|bremspedal am boden)\b/;
    // Other brake topics (warning lights, pads, fluid) keep their own combined answers.
    // English and German reports have no Czech verb forms: an explicit "parked"/"stopped" settles it.
    const pedalState = ownStateAny(q) ?? (/\b(?:zaparkova\w*|parked|geparkt)\b/.test(q) && !rolling.test(q) ? true : undefined);
    // A hard pedal or a failed brake servo is not a sinking pedal: press much harder, expect a longer
    // braking distance, stop and do not drive on. A hard pedal alone names no cause, and with the
    // engine off it is normal, so on its own it needs motion or "not braking" as well.
    const servoFail = /\b(?:(?:nefunguje|nejde|selhal\w*|vypadl\w*|odesel|odeslo|prestal\w* fungovat) (?:mi )?(?:uz )?(?:posilovac\w*|servo\w*)|(?:posilovac\w*|servo\w*)(?: brzd\w*)? (?:mi )?(?:uz )?(?:nefunguje|nejde|selhal\w*|vypadl\w*|odesel|odeslo|prestal\w* fungovat)|(?:porucha|vypadek|selhani) (?:posilovac\w*|serv\w*)|(?:brake )?(?:servo|booster)(?: has)? (?:failed|not working|does not work|doesn t work|stopped working)|(?:brake servo|brake booster|servo) failure|bremskraftverstarker\w* (?:ist )?(?:ausgefallen|defekt|versagt|funktioniert nicht)|(?:ausfall|defekt) (?:des )?bremskraftverstarker\w*)\b/;
    const hardPedal = /\b(?:(?:brzdov\w* )?pedal\w*(?: brzdy)? (?:mi )?(?:je |mam |zustal\w* |byl\w* )?(?:uplne |hrozne |strasne |najednou |nejak )?(?:tvrd\w*|ztvrdl\w*|jako kamen|nejde (?:sesl\w*|zmack\w*|domackn\w*))|(?:tvrd\w*|ztvrdl\w*) (?:mi )?(?:brzdov\w* )?pedal\w*|(?:hard|stiff|rock hard) brake pedal|brake pedal (?:is |feels |went |has gone |got )?(?:very |really |rock |suddenly )?(?:hard|stiff|solid)|(?:hartes|steinhartes) bremspedal|bremspedal (?:ist |wird |fuhlt sich )?(?:sehr |ganz |plotzlich )?(?:stein)?hart)\b/;
    const notBraking = /\b(?:nebrzdi|nezpomaluje|spatne brzdi|skoro nebrzdi|not braking|does not brake|doesn t brake|won t (?:stop|brake)|not slowing(?: down)?|bremst (?:kaum|nicht|schlecht)|wird nicht langsamer)\b/;
    const hardMoving = rolling.test(q) || pedalState === false;
    if ((servoFail.test(q) || hardPedal.test(q) && (notBraking.test(q) || hardMoving)) && !pedalSinks.test(q)) {
      if (pedalState === true) return {...guideTurn(make,'brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action',
        shopText('Porucha brzd','Brake failure','Bremsausfall'),
        shopText('Zůstaňte stát. Vůz zajistěte proti pohybu a domluvte odtah. Nezkoušejte účinek brzd další jízdou.',
        'Stay parked. Secure the vehicle and arrange recovery. Do not drive to test the brakes.',
        'Bleiben Sie stehen. Fahrzeug sichern und abschleppen lassen. Keine Probefahrt machen.')),
        drivingAdvice:true,noIntake:true,noTopicAI:true};
      const firm = shopText(
        'sešlápněte brzdový pedál výrazně větší silou než obvykle a držte jej. Počítejte s delší brzdnou dráhou. Pokud vůz ani tak nezpomaluje, postupně podřazujte; u automatu využijte manuální režim nebo řadicí pádla, pokud jimi vůz disponuje. Pokud nožní brzda stále nestačí, u elektronické parkovací brzdy aktivujte její ovladač a držte jej v brzdicí poloze; u provedení s vytahovacím tlačítkem jej zatáhněte a držte. Mechanickou ruční brzdu přitahujte postupně, nikoliv prudce, a pokud vozidlo začne dostávat smyk, povolte ji. Za jízdy nevypínejte zapalování a u automatické převodovky neřaďte polohu P ani R. Bezpečně zastavte, jakmile to půjde, a dál nejeďte. Zajistěte odbornou pomoc nebo odtah. Při ohrožení ať spolujezdec volá 112. Jste-li sami, volejte, až to bude bezpečné.',
        'press the brake pedal much harder than usual and keep the pressure on. Expect a longer braking distance. If the car still does not slow down, shift down gradually; with an automatic, use the manual mode or the shift paddles if the car has them. If the foot brake is still not enough, activate the electronic parking brake switch and hold it in the braking position; with a pull-type switch, pull it and hold it. Pull a mechanical handbrake gradually, not abruptly, and release it if the vehicle starts to skid. While moving, do not switch off the ignition and with an automatic do not select P or R. Stop safely as soon as you can and do not drive on. Get expert help or arrange recovery. In danger, have a passenger call 112. If alone, call when safe.',
        'das Bremspedal deutlich kräftiger als sonst treten und den Druck halten. Mit einem längeren Bremsweg rechnen. Wird das Auto trotzdem nicht langsamer, schrittweise herunterschalten; bei Automatik den manuellen Modus oder die Schaltwippen nutzen, falls vorhanden. Reicht die Fußbremse weiterhin nicht, den Schalter der elektronischen Feststellbremse betätigen und in Bremsstellung halten; einen Zieh-Schalter ziehen und halten. Eine mechanische Handbremse schrittweise, nicht ruckartig anziehen und lösen, wenn das Fahrzeug ins Schleudern gerät. Während der Fahrt die Zündung nicht ausschalten und bei Automatik nicht P oder R einlegen. Sobald es geht, sicher anhalten und nicht weiterfahren. Fachkundige Hilfe holen oder abschleppen lassen. Bei Gefahr Mitfahrer die 112 wählen lassen. Allein erst anrufen, sobald es sicher ist.');
      const message = hardMoving ?
        shopText('Za jízdy nepište. Uvolněte plynový pedál, zapněte výstražná světla a ','Do not type while driving. Release the accelerator, switch on the hazard lights and ','Während der Fahrt nicht tippen. Vom Gas gehen, Warnblinkanlage einschalten und ') + firm :
        shopText('Pokud již stojíte, zajistěte vozidlo proti pohybu a nepokračujte v jízdě. Pokud jedete, za jízdy nepište, uvolněte plynový pedál, zapněte výstražná světla a ',
          'If you are already standing, secure the vehicle against rolling and do not drive on. If you are moving, do not type while driving, release the accelerator, switch on the hazard lights and ',
          'Stehen Sie bereits, das Fahrzeug gegen Wegrollen sichern und nicht weiterfahren. Fahren Sie, während der Fahrt nicht tippen, vom Gas gehen, Warnblinkanlage einschalten und ') + firm;
      return {...guideTurn(make,'brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action',
        shopText('Tvrdý brzdový pedál za jízdy','Hard brake pedal while driving','Hartes Bremspedal während der Fahrt'),message),
        drivingAdvice:true,emergency:true,noIntake:true,noTopicAI:true};
    }
    if (pedalSinks.test(q) && pedalState === true && !/\b(?:svetl\w*|kontrolk\w*|abs|esc|destic\w*|destick\w*|kapalin\w*|spojk\w*)\b/.test(q)) {
      return {...guideTurn(make,'brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action',
        shopText('Porucha brzd','Brake failure','Bremsausfall'),
        shopText('Zůstaňte stát. Vůz zajistěte proti pohybu a domluvte odtah. Nezkoušejte účinek brzd další jízdou.',
        'Stay parked. Secure the vehicle and arrange recovery. Do not drive to test the brakes.',
        'Bleiben Sie stehen. Fahrzeug sichern und abschleppen lassen. Keine Probefahrt machen.')),
        drivingAdvice:true,noIntake:true,noTopicAI:true};
    }
    if (pedalSinks.test(q) && pedalState === undefined && !rolling.test(q) && !/\b(?:svetl\w*|kontrolk\w*|abs|esc|destic\w*|destick\w*|kapalin\w*|spojk\w*)\b/.test(q)) {
      return {...guideTurn(make,'brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action',
        shopText('Selhání brzd za jízdy','Brake failure while driving','Bremsausfall während der Fahrt'),
        shopText(
          'Pokud již stojíte, zajistěte vozidlo proti pohybu a nepokračujte v jízdě. Pokud jedete, za jízdy nepište, uvolněte plynový pedál, zapněte výstražná světla a zkuste několikrát rychle sešlápnout brzdový pedál, zda se obnoví brzdný účinek. Podle možností postupně podřazujte. U automatu využijte manuální režim nebo řadicí pádla, pokud jimi vůz disponuje. Pokud nožní brzda stále nefunguje, u elektronické parkovací brzdy aktivujte její ovladač a držte jej v brzdicí poloze; u provedení s vytahovacím tlačítkem jej zatáhněte a držte. Mechanickou ruční brzdu přitahujte postupně, nikoliv prudce, a pokud vozidlo začne dostávat smyk, povolte ji. Za jízdy nevypínejte zapalování a u automatické převodovky neřaďte polohu P ani R. Po zastavení zajistěte vozidlo proti pohybu. Nepokračujte v jízdě, ani pokud se brzdný účinek dočasně obnovil. Zavolejte odtahovou službu. Při bezprostředním ohrožení volejte 112, jakmile je to bezpečné.',
          'If you are already standing, secure the vehicle against rolling and do not drive on. If you are moving, do not type while driving, release the accelerator, switch on the hazard lights and pump the brake pedal quickly a few times to see whether braking returns. Shift down gradually where possible. With an automatic, use the manual mode or the shift paddles if the car has them. If the foot brake still does not work, activate the electronic parking brake switch and hold it in the braking position; with a pull-type switch, pull it and hold it. Pull a mechanical handbrake gradually, not abruptly, and release it if the vehicle starts to skid. While moving, do not switch off the ignition and with an automatic do not select P or R. Once stopped, secure the vehicle against rolling. Do not drive on even if braking has come back for a while. Call a recovery service. In immediate danger call 112 as soon as it is safe.',
          'Stehen Sie bereits, das Fahrzeug gegen Wegrollen sichern und nicht weiterfahren. Fahren Sie, während der Fahrt nicht tippen, vom Gas gehen, Warnblinkanlage einschalten und das Bremspedal mehrmals schnell treten, ob die Bremswirkung zurückkehrt. Nach Möglichkeit schrittweise herunterschalten. Bei Automatik den manuellen Modus oder die Schaltwippen nutzen, falls vorhanden. Wirkt die Fußbremse weiterhin nicht, den Schalter der elektronischen Feststellbremse betätigen und in Bremsstellung halten; einen Zieh-Schalter ziehen und halten. Eine mechanische Handbremse schrittweise, nicht ruckartig anziehen und lösen, wenn das Fahrzeug ins Schleudern gerät. Während der Fahrt die Zündung nicht ausschalten und bei Automatik nicht P oder R einlegen. Nach dem Anhalten das Fahrzeug gegen Wegrollen sichern. Nicht weiterfahren, auch wenn die Bremswirkung kurz zurückgekehrt ist. Abschleppdienst rufen. Bei unmittelbarer Gefahr 112 anrufen, sobald es sicher ist.')),
        drivingAdvice:true,emergency:true,noIntake:true,noTopicAI:true};
    }
    const noResponse=/\b(?:(?:brzdim|pedal (?:je )?na (?:zemi|podlaze)) (?:a |ale )?(?:auto |vuz )?(?:vubec )?nezpomaluje|brake pedal (?:on (?:the )?floor|down) (?:and )?(?:the )?car (?:is )?not slowing down|bremspedal am boden (?:und )?(?:das )?auto wird nicht langsamer)\b/;
    if (/\b(?:uz stojim|stojim na parkovisti|bezpecne stojim|stojim bezpecne|zaparkova\w*|safely parked|sicher geparkt)\b/.test(q) || !((rolling.test(q) || pedalState === false) && loss.test(q) || noResponse.test(q))) return;
    const emergency=/^(?:jedu (?:a )?auto (?:vubec )?nebrzdi|jedu bez brzd|za jizdy mi selhaly brzdy|brzdim ale auto (?:vubec )?nezpomaluje|my brakes failed while driving|i am driving and have no brakes|ich fahre ohne bremsen|meine bremsen versagen wahrend der fahrt)$/;
    const handbook=brakeHandbook(q,make);
    const message=handbook && emergency.test(handbook.question) ?
      shopText('Za jízdy nepište. Uvolněte plynový pedál. ','Do not type while driving. Release the accelerator. ','Während der Fahrt nicht tippen. Vom Gas gehen. ') +
      brakeAdvice(handbook.profile) + shopText(' Bezpečně zastavte a dál nejeďte. Při ohrožení volejte 112, jakmile je to bezpečné. Zajistěte odtah.',
        ' Stop safely and do not drive on. In danger call 112 when safe. Arrange recovery.',
        ' Sicher anhalten und nicht weiterfahren. Bei Gefahr 112 rufen, sobald es sicher ist. Abschleppen lassen.') :
      shopText(
      'Za jízdy nepište. Uvolněte plynový pedál, zapněte výstražná světla, varujte okolí klaksonem a směřujte do volného prostoru mimo provoz. Zkuste několikrát rychle sešlápnout brzdový pedál, zda se obnoví brzdný účinek. Pokud to vůz umožňuje, postupně podřazujte. U automatu využijte manuální režim nebo řadicí pádla, pokud jimi vůz disponuje. Pokud nožní brzda stále nefunguje, u elektronické parkovací brzdy aktivujte její ovladač a držte jej v brzdicí poloze; u provedení s vytahovacím tlačítkem jej zatáhněte a držte. Mechanickou ruční brzdu přitahujte postupně, nikoliv prudce, a pokud vozidlo začne dostávat smyk, povolte ji. Za jízdy nevypínejte zapalování a u automatické převodovky neřaďte polohu P ani R. Bezpečně zastavte a dál nejeďte, ani pokud se brzdný účinek dočasně obnovil. Při ohrožení ať spolujezdec volá 112. Jste-li sami, volejte, až to bude bezpečné. Zajistěte odtah.',
      'Do not type while driving. Release the accelerator, switch on the hazard lights, sound the horn and steer towards a clear area away from traffic. Pump the brake pedal quickly a few times to see whether braking returns. If possible, shift down gradually. With an automatic, use the manual mode or the shift paddles if the car has them. If the foot brake still does not work, activate the electronic parking brake switch and hold it in the braking position; with a pull-type switch, pull it and hold it. Pull a mechanical handbrake gradually, not abruptly, and release it if the vehicle starts to skid. While moving, do not switch off the ignition and with an automatic do not select P or R. Stop safely and do not drive on, even if braking has come back for a while. In danger, have a passenger call 112. If alone, call when safe. Arrange recovery.',
      'Während der Fahrt nicht tippen. Vom Gas gehen, Warnblinkanlage einschalten, andere durch Hupen warnen und eine freie Fläche abseits des Verkehrs ansteuern. Das Bremspedal mehrmals schnell treten, ob die Bremswirkung zurückkehrt. Wenn möglich, schrittweise herunterschalten. Bei Automatik den manuellen Modus oder die Schaltwippen nutzen, falls vorhanden. Wirkt die Fußbremse weiterhin nicht, den Schalter der elektronischen Feststellbremse betätigen und in Bremsstellung halten; einen Zieh-Schalter ziehen und halten. Eine mechanische Handbremse schrittweise, nicht ruckartig anziehen und lösen, wenn das Fahrzeug ins Schleudern gerät. Während der Fahrt die Zündung nicht ausschalten und bei Automatik nicht P oder R einlegen. Sicher anhalten und nicht weiterfahren, auch wenn die Bremswirkung kurz zurückgekehrt ist. Bei Gefahr Mitfahrer die 112 wählen lassen. Allein erst anrufen, sobald es sicher ist. Abschleppen lassen.');
    // Pumping belongs to a sinking pedal; other failures while driving go straight to the next steps.
    const pump = shopText(' Zkuste několikrát rychle sešlápnout brzdový pedál, zda se obnoví brzdný účinek.',
      ' Pump the brake pedal quickly a few times to see whether braking returns.',
      ' Das Bremspedal mehrmals schnell treten, ob die Bremswirkung zurückkehrt.');
    return {...guideTurn(make,'brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action',
      shopText('Selhání brzd za jízdy','Brake failure while driving','Bremsausfall während der Fahrt'),
      pedalSinks.test(q) ? message : message.replace(pump,'')),
      drivingAdvice:true,emergency:true,noIntake:true,noTopicAI:true};
  }
  function localizedSafety(raw,make,specificOnly=false) {
    const key=raw.replace(/ß/g,'ss');
    const moving=movingBrakeLoss(key,make);
    if(moving) return moving;
    const row=safetyAliases.get(key) || safetyAliases.get(key.replace(/^(?:pomoc|help|hilfe|rychle|prosim|please|bitte) /,'').replace(/ (?:co mam delat|what should i do|was tun)$/,''));
    if (!row || (specificOnly && !row[3])) return;
    return safetyReply(row,make);
  }
  // Match a current incident independently of a second question or a service intent.
  // Keep the entire input for the existing driving, EPB and parked-vehicle flows.
  const incidentRules = [
    ['fire_garage', /\b(?:auto hori v (?:podzemni )?garazi|car (?:is )?on fire in (?:an? )?(?:underground )?garage|auto brennt in der (?:tief)?garage)\b/],
    ['burn', /\b(?:kouri|dymi|smoking|smoke|raucht|rauch)\b/, /\b(?:pri nabijeni|while charging|beim laden)\b/],
    ['burn', /\b(?:(?:pri nabijeni|while charging|beim laden).{0,32}(?:horet|hori|fire|brennt)|(?:hori|fire|brennt).{0,32}(?:pri nabijeni|while charging|beim laden))\b/],
    ['ev_smoke', /\b(?:(?:bater\w*|akku\w*|battery|hochvoltbatterie).{0,40}(?:kouri|dymi|smoking|rauch[t]?)|(?:kouri|dymi|smoke from|rauch aus).{0,25}(?:bater\w*|battery|akku\w*|hochvoltbatterie))\b/, /\b(?:trakcni|elektroaut\w*|traction|ev|hv|hochvoltbatterie|antriebsbatterie)\b/],
    ['fire_smoke', /\b(?:kouri (?:se )?z baterie|baterie kouri|battery is smoking|akku raucht)\b/],
    ['sinking', /\b(?:auto se potapi|vuz se potapi|(?:car|vehicle) (?:is )?sinking|auto (?:versinkt|geht unter))\b/],
    ['shock', /\b(?:zasah elektrickym proudem|zasahl \w+ (?:elektricky )?proud|(?:received|got|had) an electric shock|stromschlag (?:bekommen|erlitten))\b/],
    ['child_heat', /\b(?:dite.{0,20}zamcen\w* v (?:rozpalenem|horkem) aute|child (?:is )?locked in a hot car|kind im heissen auto eingeschlossen)\b/],
    ['fire_smoke', /\b(?:kouri (?:se )?(?:zpod kapoty|pod kapotou|od kol[ay]|z kola)|smoke from (?:under (?:the )?(?:bonnet|hood)|(?:a |the )?wheel)|rauch (?:am rad|unter der motorhaube))\b/],
    ['fuel_leak', /\b(?:unika (?:lpg|cng|plyn)|(?:lpg|cng) (?:unika|(?:gas )?(?:is )?leaking)|autogas tritt aus)\b/],
    ['steering_loss', /\b(?:zablokovalo (?:se )?(?:mi )?rizeni|nejde (?:mi )?(?:o)?tocit volantem|steering (?:is )?locked|(?:cannot|can t) turn the (?:steering )?wheel|lenkung blockiert|kann beim fahren nicht lenken)\b/, /\b(?:jedu|za jizdy|pri jizde|while driving|on the road|wahrend der fahrt|beim fahren)\b/],
    ['wheel_loss', /\b(?:uvolnilo (?:se )?(?:mi )?kolo|wheel (?:came|is|has come) loose|rad hat sich (?:wahrend der fahrt )?gelost)\b/],
    ['tyre', /\b(?:praskla (?:mi )?(?:pneumatika|guma)|t[iy]re (?:has )?burst|reifen (?:auf der autobahn )?geplatzt)\b/, /\b(?:dalnici|motorway|highway|autobahn)\b/],
    ['runaway', /\b(?:zasek\w* (?:se )?(?:mi )?plynovy pedal|motor se nekontrolovane vytaci|auto samo zrychluje|accelerator (?:pedal )?is stuck|engine (?:is )?revving out of control|car (?:accelerates|(?:is )?accelerating) on its own|gaspedal klemmt|motor dreht unkontrolliert hoch|auto beschleunigt von selbst)\b/],
    ['safety.brake_pedal_floor', /\b(?:brzdov\w* pedal (?:mi )?(?:pada|jde|propada) (?:az )?na podlahu|brake pedal (?:goes )?to (?:the )?floor|bremspedal fallt bis zum boden)\b/],
    ['brake_hydraulics', /\b(?:cervena kontrolka brzd sviti (?:i )?po odbrzdeni|red brake warning stays on after releasing (?:the )?parking brake|rote bremswarnleuchte trotz geloster parkbremse)\b/],
    ['oil_pressure', /\b(?:sviti (?:mi )?cervena olejnicka|red oil pressure light is on|oldruck rot)\b/],
    ['overheat', /\b(?:motor se (?:prave )?prehriva|engine is overheating|motor uberhitzt|z motoru unika para|steam escaping from the engine|dampf aus dem motor(?:raum)?)\b/]
  ];
  const byIncident = new Map((technical.urgent || []).map(row=>[row[4],row]));
  function observedCzechFireClause(clause) {
    // A comparison describes the real event. Preserve any separate fiction marker.
    clause=clause.replace(/\bjako (?:ve filmu|v serialu|v pocitacove hre|v herni scene)\b/g,' ').replace(/\s+/g,' ').trim();
    // Scope a fictional, historical or hypothetical report to its own clause.
    // Other present hazards in the same question must still be evaluated.
    if (/\b(?:ve filmu|v serialu|v pocitacove hre|v herni scene|v simulaci|na videu|pri cviceni|v minulosti|loni|vcera|pred tydnem|kdyby|co kdyz|pokud by)\b/.test(clause))
      return '';
    return clause.replace(/\b(?:(?:neslehaji|nevyslehuji|nevychazeji|nejdou|nevidime|nevidim|nejsou videt|zadne)(?: (?:mi|nam|tam|ted|zadne|viditelne)){0,3} plameny|plameny (?:nejsou videt|neslehaji|nevyslehuji|nevychazeji|nejdou|nevidime|nevidim))\b/g,' ');
  }
  // Match a current stop, not "stojím na brzdě" or "stojím v koloně".
  function stoppedCar(q) {
    return /\b(?:(?:uz |bezpecne )?stojim(?:e)?(?! (?:na brzd\w*|na pedal\w*|v kolone|na semaforu))|zaparkoval(?:a|i)? jsem|jsem zaparkovan[ay]|auto stoji|zastavil(?:a)? jsem)\b/.test(q)
      && !/\b(?:jedu|jedeme|rozjizdim|zase jedu|nestojim|vcera|predtim)\b/.test(q);
  }
  function roadsideHelp() {
    return {title:'Rady do auta – pomoc na cestě',href:'../pomoc/',description:ui.guide};
  }
  function oilPressureAction(q) {
    const first = stoppedCar(q) ? 'Zůstaňte stát. Pokud motor běží, ihned ho vypněte. '
      : 'Bezpečně zastavte a ihned vypněte motor. ';
    return first+'Znovu nestartujte. Zavolejte asistenční službu a zajistěte odtah. Dál nejeďte. V ČR vás linka 1224 spojí s asistencí vaší pojišťovny. Výstraha tlaku oleje je závažná i při správné hladině oleje. Při nedostatečném tlaku hrozí zadření motoru.';
  }
  function parkedPuncture(q,make) {
    // Limit this non-emergency response to an isolated report in a car park.
    if (!/\b(?:na (?:bezpecnem )?parkovisti|bezpecne parkoviste)\b/.test(q) || !/\b(?:defekt\w*|pichl\w*|pichnul\w*|prazdn\w* (?:gum\w*|kolo|pneu\w*)|(?:gum\w*|kolo|pneu\w*) (?:je )?prazdn\w*|propich\w*)\b/.test(q)) return;
    if (!q.split(' ').every(w=>/^(?:uz|mam|mame|jsme|jsem|s|se|si|mi|nam|na|u|v|a|ale|ted|auto|jako|je|vuz|odstaveny|bezpecn\w*|mimo|provoz|stojim|stojime|stoji|zaparkovan\w*|parkovist\w*|defekt\w*|pichl\w*|pichnul\w*|propich\w*|prazdn\w*|gum\w*|kolo|pneu\w*|predni|zadni|co|delat|jak|postupovat|potrebuju|dal|muzu|jet|kam|volat|zavolat|pomoc|potrebuji|asistenci)$/.test(w))) return;
    return {...answer('Na poškozené pneumatice dál nejeďte. Kolo měňte sami jen bezpečně mimo provoz podle návodu vozu. Pokud to nejde nebo se na výměnu necítíte, zavolejte asistenční službu. V ČR vás linka 1224 spojí s asistencí vaší pojišťovny.',
      roadsideHelp(),
      {title:'Defekt pneumatiky',href:guideHref('../rady-pro-ridice/defekt-pneumatiky/#article-now',make),description:ui.guide}),
      noIntake:true,noTopicAI:true,drivingAdvice:true};
  }
  function incidentPriority(value,make) {
    const whole=fold(value).replace(/ß/g,'ss');
    if (informational(whole)) return;
    // Keep an unrelated past repair or warning out of the present fire report.
    // Split before folding so a comma or sentence boundary survives.
    if (czech && /\b(?:vcera|pred tydnem|loni|minuly tyden)\b/.test(whole) && /\b(?:hori|plameny|kouri|dymi|kour|dym)\b/.test(whole)) {
      const current=value.split(/[,.!?;\n]|\b(?:ale|avsak)\b|(?:^|\s)te[ďd]\s/iu)
        // Drop only the past statement itself, not the rest of its sentence ("stojím a brzdy mi včera selhaly").
        .map(fold).flatMap(s=>segmentReport(s)).filter(s=>!/\b(?:vcera|pred tydnem|loni|minuly tyden)\b/.test(s)).join(' a ');
      if (/\b(?:hori|plameny|kouri|dymi|kour|dym)\b/.test(current) && !/\b(?:ve filmu|v serialu|v pocitacove hre|v herni scene|na videu|kdyby|co kdyz|pokud by|nerikam|neni pravda)\b/.test(whole.replace(/\bjako ve filmu\b/g,''))) {
        const scene=roadsideEmergency(current,make);
        if (scene?.emergency) return scene;
        const hazard=criticalDrivingWarning(current,make).result;
        if (hazard?.emergency) return hazard;
      }
    }
    if (/\b(?:tunel\w*|tunnel|kolejich|kolejisti|prejezdu|crossing|tracks|bahnubergang|gleisen)\b/.test(whole)) {
      const scene=roadsideEmergency(whole,make);
      if (scene?.emergency) return scene;
    }
    if (/^(?:dtc )?[pbcu][0-3][a-f0-9]{3} motor se prehriva$/.test(whole))
      return drivingPriority(whole,make,criticalDrivingWarning(whole,make));
    const clauses=value.replace(/(?:neříkám|nerikam|netvrdím|netvrdim),\s*/gi,'nerikam ')
      .split(/[,.!?;\n]|\b(?:ale|but|aber|now|jetzt)\b|(?:^|\s)te[ďd]\s/iu)
      .map(s=>fold(s).replace(/ß/g,'ss')).filter(s=>s &&
        !/\b(?:vcera|drive jsem|minuly|uz ne|nerikam|netvrdim|kdyby|co kdyz|pokud|proc se|yesterday|last week|what if|no longer|not|never|gestern|fruher|kein\w*|nicht mehr|was wenn)\b/.test(s));
    // Match a present, affirmative observation, not the word "flames" alone.
    // The tunnel and railway responses above keep precedence over a vehicle fire.
    const vesselFlames = /^(?:(?:pomoc|prosim) )?(?:(?:stojim|stojime|jedu|jedeme|uz stojim|uz stojime|za jizdy|pri jizde)(?: a)? )?(?:(?:z|ze) (?:naseho |meho )?(?:auta|vozu|vozidla)|zpod (?:kapoty|auta|vozu|vozidla)|z motoru|z motoroveho prostoru|z kabiny)(?: (?:mi|nam|ted|nyni)){0,2} (?:slehaji|vyslehuji|jdou|vychazeji) plameny\b/;
    const flameReport = czech && clauses.map(observedCzechFireClause).find(s => vesselFlames.test(s));
    if (flameReport) {
      // Keep evacuation as the first action when the driver is already stopped.
      const moving = /\b(?:jedu|jedeme|za jizdy|pri jizde)\b/.test(flameReport);
      const stopped = /\b(?:stojim|stojime)\b/.test(flameReport);
      const lead = stopped ? '' : moving
        ? 'Jakmile je to bezpečné, zastavte. Po zastavení vypněte motor, pokud to nezdrží únik. '
        : 'Pokud ještě jedete, bezpečně zastavte. ';
      return {...guideTurn(make,'kour-nebo-pozar-auta/#article-now','Požár vozidla: co udělat hned',
        lead+'Všichni ihned bezpečně opusťte vůz a vzdalte se od něj. Z bezpečí volejte 112. Kapotu neotvírejte.'),
        drivingAdvice:true,emergency:true,noIntake:true,noTopicAI:true};
    }
    for (const [id,signal,context] of incidentRules) {
      if (!clauses.some(s=>signal.test(s) && (!context || context.test(s)))) continue;
      if (id==='overheat' || id==='oil_pressure' || id==='safety.brake_pedal_floor') {
        const moving=movingBrakeLoss(whole,make);
        if(moving) return moving;
        if (clauses.some(s=>/\b(?:auto (?:skoro )?nebrzdi|brzdy nefunguji|brakes failed|bremsen versagen)\b/.test(s)))
          return safetyReply(byIncident.get('safety.brake_pedal_floor'),make);
      }
      if (id==='safety.brake_pedal_floor') {
        if (/\b(?:stojim|parked|geparkt)\b/.test(whole)) return combinedWarning('bezpecne stojim brzda podlaha',make);
      }
      if (id==='oil_pressure' && czech) {
        const warning=criticalDrivingWarning(whole,make).result;
        if (warning) return warning;
        continue;
      }
      // Preserve the existing localized emergency numbers when the full
      // report already matches the dedicated vehicle fire response.
      if (id==='fire_smoke') {
        const fire=criticalDrivingWarning(whole,make).result;
        if (fire?.drivingAdvice && fire.items?.[0]?.href?.includes('/kour-nebo-pozar-auta/'))
          return {...fire,noIntake:true,noTopicAI:true,emergency:true};
      }
      // Link directly to the action section even for compound alerts.
      const section=id==='safety.brake_pedal_floor' ? '#article-action'
        : id==='fire_smoke' || id==='ev_smoke' ? '#article-now'
        : id==='overheat' && displayMessages.get(whole)?.[1]==='display-heat' ? '#practice-display-heat' : '';
      const response=safetyReply(byIncident.get(id),make,section);
      if (id==='ev_smoke' && response) {
        const numbers=shopText('v Česku 150 nebo 112','150 or 112 in Czechia','in Tschechien 150 oder 112');
        response.message=response.message.replace('112',numbers);
      }
      return response;
    }
    if (czech) return parkedPuncture(whole,make);
  }
  function safetyReply(row,make,section='') {
    if (!row) return;
    return {...answer(row[1],{title:shopText('Bezpečnost','Safety','Sicherheit'),
      href:guideHref('../'+row[2]+section,make),description:ui.guide}),noTopicAI:true,noIntake:true,
      drivingAdvice:true,emergency:true};
  }
  // Match groups of word stems within one report, never across symptom boundaries.
  // Entries identify topics only. They are not evidence of component failure.
  const symptomRows=(technical.symptoms || []).map(([label,path,patterns,id])=>({
    id,label,path,patterns:patterns.map(p=>p.split('+').map(group=>group.split(',')))
  }));
  const simultaneous=/\s+(?:(?:a |ale )?(?:z[aá]rove[nň]|sou[cč]asn[eě])|a nav[ií]c|k tomu(?: je[sš]t[eě])?|plus|a taky|a tak[eé])\s+/i;
  function symptomParts(value) {
    return value.split(simultaneous).map(p=>p.trim()).filter(Boolean);
  }
  function reportedSymptoms(value,typing=false) {
    if (!czech || value.length<9 || value.length>640 || faultCodes(fold(value)).length) return [];
    const matches=new Set();
    for(const part of symptomParts(value)) {
      for (const sentence of part.split(/[?!;]|\.(?:\s|$)|\s+–\s+/)) {
        const q=fold(sentence);
        if (!q || /\b(?:nerikam|netvrdim|bez problemu|v poradku|funguje dobre|nikdy se to nestalo|uz ne|nikoli|bez potizi|kdyby|neni pravda|netyka|neplati)\b/.test(q)) continue;
        const tokens=q.split(' ');
        for (const row of symptomRows) {
          if (row.patterns.some(pattern=>pattern.every(group=>group.some(stem=>
             tokens.some((token,i)=>stem.length<3 ? token===stem : token.startsWith(stem) ||
               (typing && i===tokens.length-1 && token.length>=2 && pattern.length>1 && stem.startsWith(token) && fold(value).endsWith(token))))))) matches.add(row);
        }
      }
    }
    return [...matches].slice(0,4);
  }
  // The link is selected by the safety layer. Labels never decide what action to take.
  function safetySubject(result,q) {
    const href=result.items[0]?.href || '';
    const slug=href.match(/\/rady-pro-ridice\/([^/]+)\//)?.[1];
    if (slug==='autokoberec-u-pedalu' && /motor dreht|revving|vytaci/.test(q))
      return shopText('Otáčky motoru','Engine speed','Motordrehzahl');
    if (!slug || slug==='karticka-rychle-pomoci') {
      if (/elektrick\w* proud|electric shock|stromschlag/.test(q))
        return shopText('Úraz elektrickým proudem','Electric shock','Stromschlag');
      if (/bezvedom|unconscious|bewusstlos/.test(q))
        return shopText('Bezvědomí','Unconsciousness and breathing','Bewusstlosigkeit');
      if (/\b(?:dite|deti|child|kind)\b/.test(q))
        return shopText('Dítě ve vozidle','Child in the car','Kind im Fahrzeug');
    }
    if (slug==='motor-se-prehriva' && /\b(?:para|steam|dampf)\b/.test(q))
      return shopText('Pára z motoru','Steam from engine','Dampf aus dem Motor');
    if (slug==='louze-pod-autem' && /\b(?:lpg|autogas|plyn|gas)\b/.test(q))
      return shopText('Únik plynu','Gas leak','Gasaustritt');
    if (slug==='kour-nebo-pozar-auta' && /od kola|from a wheel|am rad/.test(q))
      return shopText('Kouř od kola','Smoke from wheel','Rauch am Rad');
    const topics={
      'motor-za-jizdy-zhasl':['Zhasnutí motoru','Engine stalled','Motor aus'],
      'sviti-nebo-blika-kontrolka-motoru':['Kontrolka motoru','Check engine light','Motorkontrollleuchte'],
      'sterace-prestaly-stirat':['Stěrače','Wipers','Scheibenwischer'],
      'nesviti-svetla-privesu-nebo-nosice-kol':['Světla přívěsu nebo nosiče','Trailer or carrier lights','Anhänger- oder Trägerbeleuchtung'],
      'brzdovy-pedal-ztvrdl-nebo-se-propada':['Brzdy','Brakes','Bremsen'],
      'porucha-nehoda-pozar-v-tunelu':['Nebezpečí v tunelu','Tunnel emergency','Notfall im Tunnel'],
      'kour-nebo-pozar-auta':['Kouř nebo požár','Smoke or fire','Rauch oder Brand'],
      'auto-v-hluboke-vode':['Auto ve vodě','Car in water','Auto im Wasser'],
      'volant-za-jizdy-ztezkne':['Řízení','Steering','Lenkung'],
      'motor-se-prehriva':['Přehřívání motoru','Engine overheating','Motor überhitzt'],
      'autokoberec-u-pedalu':['Plyn a otáčky motoru','Accelerator and engine speed','Gaspedal und Beschleunigung'],
      'defekt-pneumatiky':['Kolo a pneumatika','Wheel and tyre','Rad und Reifen'],
      'spaliny-v-kabine':['Spaliny v kabině','Exhaust fumes','Abgase im Innenraum'],
      'cervena-vystraha-tlaku-oleje':['Tlak oleje','Oil pressure','Öldruck']
    };
    if (slug==='louze-pod-autem' && /benzin|naft|paliv|lpg|fuel|petrol|diesel|kraftstoff/.test(q))
      return shopText('Únik paliva','Fuel leak','Kraftstoffaustritt');
    if (/kolejich|prejezdu|tracks|crossing|gleisen|bahnubergang/.test(q) && slug==='odtah-nepojizdneho-vozu')
      return shopText('Železniční přejezd','Railway crossing','Bahnübergang');
    return topics[slug] ? shopText(...topics[slug]) : '';
  }
  const incidentCompletions=(technical.completions || []).map(label=>[fold(label),label]);
  function completePhrase(value) {
    // Match only the final unfinished clause. Never rewrite a number or an identifier.
    if (!/\p{L}$/u.test(value) || value.length>320) return;
    const tail=fold(value.split(/[?!.;,\n]/).pop()).replace(/^(?:ted|now|jetzt) /,'');
    if (/\b(?:nerikam|netvrdim|neni pravda|kdyby|never|not saying|nicht dass)\b/.test(fold(value))) return;
    if (tail.length<7 || /\d/.test(tail)) return;
    const matches=incidentCompletions.filter(([key])=>key.length>tail.length && key.startsWith(tail));
    if (matches.length!==1) return;
    const [key,label]=matches[0];
    const query=value+label.slice(tail.length);
    if (!fold(query).endsWith(key)) return;
    return {label,kind:ui.guide,action:{query}};
  }
  function otherSymptoms(rows,href) {
    const main=href?.includes('/nesviti-svetla-privesu-nebo-nosice-kol/') ? 'trailer' :
      href?.includes('/sterace-prestaly-stirat/') ? 'wiper' :
      href?.includes('/motor-za-jizdy-zhasl/') ? 'stall' :
      href?.includes('/sviti-nebo-blika-kontrolka-motoru/') ? 'mil' :
      href?.includes('/nesviti-brzdova-svetla-auta/') ? 'stopLamp' :
      href?.includes('/spojkovy-pedal-se-nevraci/') ? 'clutch' :
      href?.includes('/defekt-pneumatiky/') ? 'slowLeak' : '';
    if (!main || !rows.some(r=>r.id==='symptom.'+main)) return '';
    return rows.filter(r=>r.id!=='symptom.'+main).map(r=>r.label).join(' • ');
  }
  function symptomLinks(rows,make) {
    const seen=new Set();
    return rows.filter(r=>r.path && !seen.has(r.path) && seen.add(r.path))
      .map(r=>({title:r.label,href:guideHref('../'+r.path,make),description:ui.guide}));
  }
  function specificSymptom(row,make) {
    const prompts={
      'symptom.air':['Váha vzduchu sama neurčuje vadný díl. Za jakých otáček a zatížení se naměřená hodnota liší od požadované?','#article-air-mass-sensor'],
      'symptom.glow':['Blikající spirála za chodu může upozorňovat na problém s řízením motoru. Sama nepotvrzuje závadu svíček. Při výrazném škubání nebo nebezpečné ztrátě výkonu bezpečně zastavte a volejte asistenci. Po zastavení upřesněte hlášení na displeji.','#article-engine-management'],
      'symptom.blueSmoke':['Modrý kouř z výfuku sám o sobě neurčuje příčinu. Pozorujete i úbytek motorového oleje?',''],
      'symptom.parking':['Parkovací brzda nejde uvolnit. Při zablokovaném kole se nerozjíždějte silou. Jaké hlášení vidíte na displeji?','']
    };
    const detail=prompts[row.id];
    if (!detail) return;
    const [message,anchor]=detail;
    return {...answer(message,...symptomLinks([{...row,path:row.path && row.path+anchor}],make)),noTopicAI:true,noIntake:true};
  }
  function combinedReport(rows,make) {
    const labels=rows.map(r=>r.label).join(' • ');
    return {...answer(labels+'. Společnou příčinu zatím nelze potvrdit. Objevily se potíže ve stejnou chvíli, nebo některá začala dřív?',
      ...symptomLinks(rows,make)),noTopicAI:true,noIntake:true};
  }
  function separateWarning(value,make) {
    if (!czech || !simultaneous.test(value)) return;
    const reports=symptomParts(value);
    if (reports.length>5) return;
    let caution,rank=0;
    function consider(result) {
      if (!result?.drivingAdvice && !result?.emergency) return;
      const link=result.items?.[0]?.href || '';
      const score=result.otherVehicle ? 0.5 : /kour-nebo-pozar|zeleznicni-prejezd|pozar-|v-tunelu/.test(link) ? 5 :
        link.includes('/brzdovy-pedal-ztvrdl-nebo-se-propada/') ? 4 :
        result.emergency ? 3 : link.includes('/nesviti-brzdova-svetla-auta/') ? 1 : 2;
      if (score>rank) {
        rank=score;
        caution=score===4 ? movingBrakeLoss(fold(value),make) || result : result;
      }
    }
    const whole=normalizeCustomerQuery(fold(value));
    consider(drivingPriority(whole,make,criticalDrivingWarning(whole,make)));
    for (const part of reports) {
      const q=normalizeCustomerQuery(fold(part.split(/[.?](?:\s|$)/)[0]));
      if (!q || informational(q) || /\b(?:nerikam|netvrdim|neni pravda|kdyby|vcera|loni)\b/.test(q)) continue;
      consider(drivingPriority(q,make,criticalDrivingWarning(q,make)));
      if (/\bbrzdov\w* (?:svet|lamp)/.test(q)) consider(driverQuestion(q,make));
    }
    return caution;
  }
  const flows=new Map((technical.flows || []).map(row=>[row[0],row]));
  function guided(row) {
    if (!row) return;
    const [key,label,message,path,choices]=row;
    const link={title:label,href:'../'+path,description:ui.guide};
    const result={...answer(message,key==='-'?null:link),noIntake:true,noTopicAI:true};
    if (choices.length) result.clarification={guideTurn:true,label,choices:choices.map(([name,query])=>[name,query])};
    return result;
  }
  // Recognise full identifiers only. No correction or catalogue lookup is implied.
  const partPattern=/^[0-9][a-z][a-z0-9] ?\d{3} ?\d{3}(?: ?[a-z]{1,3})?$/i;
  const toolPattern=/^(?:VAS ?\d{3,6}(?: \d{3})?|T ?\d{4,6})(?:[/-]\d{1,4})?[a-z]?$/i;
  const fluidPattern=/^G(?:11|12(?:\+{1,2}| ?evo)?|13)$/i;
  function exactReference(input) {
    const raw=input.trim();
    const parts=raw.split(/\s+(?:nebo|vs\.?|versus|a|oder|or|and|und)\s+/i);
    if(parts.length>2) return;
    const respond=(message,link)=>({...answer(raw+' – '+message,link),noTopicAI:true,noIntake:true});
    if(parts.every(v=>toolPattern.test(v))) return respond(shopText(
      'Pro ověření přípravku a jeho konkrétní části je potřeba model, rok a přesný úkon. Bez dílenské dokumentace nelze potvrdit použití ani zaměnitelnost.',
      'Which model, year and operation is this tool for? Check the full reference and suffix against the workshop manual before use.',
      'Für welches Modell, Baujahr und welchen Arbeitsschritt ist das Werkzeug vorgesehen? Die vollständige Kennung mit Zusatz im Reparaturleitfaden prüfen.'),diagnosticService);
    const number=raw.replace(/^(?:(?:cena|cenu|kolik stojí|kolik stoji|kolik za)(?: za)?(?: díl| dil)?|číslo dílu|cislo dilu|part number|price of|preis für|teilenummer)\s+/i,'');
    if(number.split(/\s+(?:nebo|vs\.?|oder|or)\s+/i).every(v=>partPattern.test(v))) return respond(shopText(
      'Pro ověření čísla dílu, jeho indexu a ceny potřebuje servis popis dílu a VIN. Sdělte je přímo servisu. Podobnost čísel nepotvrzuje použitelnost.',
      'The number alone does not establish fit or price. Give the service team the part description and VIN privately.',
      'Die Nummer allein bestätigt weder Verwendbarkeit noch Preis. Bitte dem Service die Teilebeschreibung und FIN direkt mitteilen.'),booking);
    if(parts.every(v=>fluidPattern.test(v))) return respond(shopText(
      'Znaménka jsou součástí označení. Barva ani podobný název nepotvrzují vhodnost nebo mísitelnost. Jaký je model, rok a motor?',
      'Keep the full designation. Colour alone cannot establish compatibility. What model, year and engine?',
      'Die vollständige Bezeichnung ist wichtig. Die Farbe allein bestätigt keine Verträglichkeit. Welches Modell, Baujahr und welcher Motor?'),
      {href:'../rady-pro-ridice/chladici-kapaliny/',title:shopText('Chladicí kapalina','Coolant','Kühlmittel')});
    if(/^(?:TPI|TSB) ?\d{4,10}(?:\/\d{1,3})?$/i.test(raw)) return respond(shopText(
      'Existenci, revizi a platnost tohoto dokumentu pro vůz nemám ověřenou. Jakého vozu a příznaku se týká?',
      'This bulletin and its applicability have not been verified. Which vehicle and symptom?',
      'Dokument und Gültigkeit sind nicht bestätigt. Um welches Fahrzeug und Symptom geht es?'),diagnosticService);
  }
  function comparison(input) {
    const q=fold(input).replace(/^(?:porovnej|je|jsou|rozdil mezi|jaky je rozdil mezi|compare|difference between|unterschied zwischen) /,'');
    for (const [left,right,label,message,path] of technical.comparisons || []) {
      const pair=q.split(/ (?:a|vs|versus|nebo|and|or|und|oder) /);
      if ((pair.length===2 && ((left.includes(pair[0]) && right.includes(pair[1])) ||
          (right.includes(pair[0]) && left.includes(pair[1])))) ||
          left.some(x=>right.some(y=>q===x+' '+y || q===y+' '+x))) {
        return {...answer(message,{href:'../'+path,title:label,description:ui.guide}),noTopicAI:true,noIntake:true};
      }
    }
  }
  function plainAdvice(q,make) {
    const reply=(message,...items)=>({...answer(message,...items),noIntake:true,noTopicAI:true});
    const flow=key=>guided(flows.get(key));
    if (!czech) {
      for (const [key,label,,path,choices] of flows.values()) {
        const match=choices.find(([,question])=>fold(question)===q);
        if (!match || match[2]==='!') continue; // Safety phrases use drivingPriority.
        const result=reply(match[2],{title:label,href:'../'+path,description:ui.guide});
        if(key==='warn' && match===choices[0]) result.drivingAdvice=true;
        return result;
      }
      if (/^(help|hilfe|something is wrong|etwas stimmt nicht)$/.test(q)) return flow('-');
      if (/^(something is flashing|something lights up|etwas leuchtet|etwas blinkt)$/.test(q)) return flow('warn');
      return;
    }
    if (/^(?:voda|louze|kapalina|neco kape) pod (?:autem|vozem)$/.test(q))
      return guideTurn(make,'louze-pod-autem/','Kapalina pod vozem',
        'Z popisu nelze poznat, co vyteklo. Pokud kapalina zapáchá po palivu nebo se motor přehřívá, dál nejeďte. Kdy jste si louže všimli?',
        [['Po zapnutí klimatizace','voda pod autem po klime'],['Motor se přehřívá','motor se přehřívá'],['Je cítit palivo','Silný zápach paliva'],['Ubývá chladicí kapalina','Mizí voda']]);
    const symbol=q.replace(/^(?:(?:vyskocila|rozsvitila|objevila) (?:se )?|blika |sviti )(?:mi )?(?:na displeji )?/,'');
    if (/^(?:zluty kohoutek|zluta ponorka|zluty vrtulnik|oranzovy hrnicek|oranzova krabicka|neco jako (?:motor|pruzina|zarovka|konvicka))$/.test(symbol)) {
      const knownColour=/^(?:zlut|oranz)/.test(symbol);
      const colorQuestion=knownColour ? 'Svítí trvale, nebo bliká?' : 'Jakou má barvu?';
      const choices=knownColour ? [['Svítí trvale','symbol trvale svítí'],['Bliká','symbol bliká']] :
        [['Červená','neznámá červená kontrolka'],['Žlutá nebo oranžová','neznámý žlutý symbol']];
      const blinking=/^blika /.test(q);
      return {...reply('Samotný tvar nestačí k určení kontrolky. Odpovězte až po bezpečném zastavení. '+(knownColour && blinking?'Jaké hlášení vidíte na displeji?':colorQuestion)),
        clarification:knownColour && blinking ? undefined : {guideTurn:true,label:'Symbol',choices}};
    }
    if(q==='neznamy zluty symbol') return {...reply('Svítí trvale, nebo bliká?'),clarification:{guideTurn:true,label:'Symbol',choices:[['Svítí trvale','symbol trvale svítí'],['Bliká','symbol bliká']]}};
    if(/^symbol (?:trvale sviti|blika)$/.test(q))
      return {...reply('Jaké přesné hlášení je na displeji? Opište ho až po bezpečném zastavení.'),
        clarification:{guideTurn:true,label:'Hlášení',choices:[['Bez hlášení','neznámá kontrolka bez hlášení']]}};
    if(q==='neznama kontrolka bez hlaseni')
      return {...reply('Kdy se symbol objevil?'),clarification:{guideTurn:true,label:'Okolnosti',choices:[
        ['Při zapnutí zapalování','neznámá kontrolka při zapnutí zapalování'],['Za jízdy','neznámá kontrolka během jízdy']]}};
    if(/^neznama kontrolka (?:pri zapnuti zapalovani|behem jizdy)$/.test(q))
      return reply('Jakou značku, model a rok výroby má váš vůz?',{title:'Kontrolky podle značky',href:'../kontrolky-a-vystrazna-hlaseni/'});
    if (q==='dpf') return guideTurn(make,'cisteni-vyfukovych-plynu/','Filtr pevných částic','DPF zachycuje saze z výfuku naftového motoru. Svítí kontrolka, nebo vás zajímá vypalování filtru?');
    if (q==='kolo') return reply('Jde o pneumatiku, zvuk od kola, nebo je kolo horké či uvolněné?');
    if (/^(?:po oprave )?(?:uz )?se brzdovy pedal nepropada$|^brzdovy pedal se (?:uz )?nepropada$/.test(q))
      return reply('Rozumím, teď se pedál nepropadá. Samotné odeznění potíží bezpečnost brzd nepotvrzuje. Ověřil servis příčinu a funkci brzd?');
    const service=terms.get(q);
    if(service?.serviceIntent) return publicTermAnswer(service,make);

    if (/^(?:nevim co je to dpf|nemam auto ale zajima me dsg)$/.test(q)) return plainAdvice('co je '+q.split(' ').at(-1),make);
    if (/^(?:olej )?\d{1,2}w ?\d{2} (?:nebo|vs) \d{1,2}w ?\d{2}$/.test(q))
      return guideTurn(make,'oleje/','Motorový olej','Porovnávejte schválení výrobce, ne pouze viskozitu. Jaký máte model, rok a motor?');
    if (/^(?:pasik|passat|pasat|octavka|oktavka|octavia) (?:mi )?blika (?:pruzinka|spiralka)(?: a (?:nejede|netahne))?$/.test(q)) {
      const model=q.startsWith('pa')?'Volkswagen Passat':'Škoda Octavia';
      return guideTurn(make,'auto-ztraci-vykon/',model+' – blikající spirála',
        model+'. Blikající kontrolka žhavení může upozornit na závadu řízení motoru. Sama nepotvrzuje vadné svíčky. '+
        (/nejede|netahne/.test(q)?'Při ztrátě výkonu bezpečně zastavte. Běží motor, ale chybí výkon?':'Změnil se výkon motoru?'));
    }
    if (/^(?:chci )?(?:vypnout|vyradit|odstranit) (?:ad ?blu[e]?|dpf|egr|gpf|opf)$/.test(q))
      return guideTurn(make,'cisteni-vyfukovych-plynu/','Emisní systém','Návod k vyřazení emisního systému neposkytujeme. Můžeme pomoci zjistit příčinu závady. Jaké hlášení vidíte?');
    if (/^(?:auto je nejaky divny|auto blbne|auto zlobi|auto stavkuje|auto nejede jak ma|auto se hada|neco mi tam (?:vyskocilo|zhaslo|preskocilo))$/.test(q)) return flow('-');
    if (/^(?:auto (?:se )?(?:hazi|skube|sebou hazi|trese jako ratlik|dusi))$/.test(q)) return flow('ride');
    if (/^(?:auto (?:je liny|nema silu|nejde do otacek|se nechce rozjet))$/.test(q)) return flow('pow');
    if (/^(?:auto se nechce nastartovat|auto stavkuje pri startu)$/.test(q)) return flow('start');
    if (/^(?:neco mi tam porad sviti|neco jako (?:motor|zarovka|pruzina|konvicka))$/.test(q)) return flow('warn');
    if (/^neco v aute smrdi$/.test(q)) return flow('fumes');
    if (/^(?:auto (?:jede jako traktor|rve|je hlucny)|neco mi tam (?:bouchlo|rupnulo)|bum bum|buch buch|krach|prask|cvak cvak|klap klap|tuk tuk|tik tak|ch?r{3,}|[bv]r{3,}|pisk|fii+|s{3,}|pss+|bzz+|kvii+|krup|lup|drn drn|ra(?:ta){3,}|skrk skrk|chrochtani|chrceni|chroupani|chveni|sramoceni|soupani|prskani|pufani|strileni do vyfuku)$/.test(q)) return flow('axle');
    if (/^(?:auto se chova divne|auto uz neni jako driv|neco se mi na tom nezda|auto dela kraviny|neco se posralo|auto je v haji|nerozumim|coze|kde to je|jak to poznam|jak to vypada|co mam zmacknout|jakou vec myslis|vysvetli mi to jednoduse|ja tomu nerozumim|nejsem mechanik)$/.test(q))
      return {...flow('-'),message:'Stačí vybrat hlavní příznak. Svítí něco, nebo auto vydává zvuk?'};
    if (/^(?:neco tam upadlo|neco se utrhlo|neco tam visi)$/.test(q))
      return reply('Bezpečně zastavte. Dokud nevíte, co se uvolnilo, dál nejeďte. Pod auto nelezte. Odkud díl visí?');
    if (/^(?:ne motor netoci vubec)$/.test(q)) return flow('start');
    if (/^je to jine auto$/.test(q)) return {...flow('-'),message:'Začneme nový případ. Jaké auto řešíte?'};
    if (/^(?:ne neni to diesel je to benzin|ne neni to predni kolo ale zadni|ne nedela to pri brzdeni|spletl jsem se je to rok \d{4})$/.test(q)) return reply('Děkuji za opravu. Kdy se problém projevuje?');
    if (/^(?:t\d{4,6}|vas ?\d{3,6})(?: \d{1,3})?$|^(?:asam|odx|bosch|seriove cislo|cislo dilu|hw|sw|pr kod) [a-z0-9 ]+$/.test(q))
      return reply('Pro ověření je potřeba celý původní zápis včetně nul a indexu, konkrétní vůz a účel použití. Shodu bez dokumentace nelze potvrdit.',diagnosticService);
    if (/^(nefunguje|neco je spatne|auto je rozbity|nejde mi to|co mam delat|asi se neco pokazilo|nevim jak se to jmenuje|nevim co tomu je|nevim co je s autem)$/.test(q)) return flow('-');
    if (/^(neco (?:mi )?(?:tam )?(?:sviti|blika)|sviti mi kontrolka|sviti neznama kontrolka)$/.test(q)) return flow('warn');
    if (/^(neco tece|neco z auta tece)$/.test(q)) return flow('leak');
    if (/^(auto divne huci|dela to bum|dela to cvak cvak|auto vydava divne zvuky)$/.test(q)) return flow('axle');
    if (/^(auto vibruje|auto se nejak klepe)$/.test(q)) return flow('ride');
    if (/^(mu[sz]u jet|je to nebezpecny|je to nebezpecne|mohu jet)$/.test(q))
      return {...flow('-'),message:'Nedostatek informací. Pokud máte pochybnosti, bezpečně zastavte. Co se s autem děje?'};
    if (/^(pomoc|rychle|bojim se|nevim co delat|mam v aute deti|stojim na silnici|jedu a neco se pokazilo|jsem na dalnici|jsem v tunelu)$/.test(q)) {
      const place=q.includes('tunelu')?'V tunelu se řiďte světelnými pokyny. ':q.includes('dalnici')?'Při poruše se dostaňte mimo jízdní pruhy, a pokud je to bezpečné, za svodidla. ':'';
      return {...flow('-'),message:'Pokud řídíte, nepište. '+place+'Při bezprostředním ohrožení volejte 112. Jste už v bezpečí?'};
    }
    if (/^(auto nejede spravne|auto jede spatne)$/.test(q)) return flow('pow');
    if (/^(spatne palivo|spatne jsem natankoval)$/.test(q)) return flow('wrong');
    if (/^(auto nenabiji|vozidlo nenabiji)$/.test(q)) return flow('plug');
    if (/^(mam problem s brzdami|mam problem s brzdama)$/.test(q)) return flow('ped');
    if (q==='mam problem s rizenim') return flow('steer');
    if (q==='motor netoci') return guideTurn(make,'auto-nestartuje/','Startování','Startér motor neroztáčí. Slyšíte cvaknutí, nebo je úplné ticho?',[['Cvaknutí','Startér jen cvakne'],['Ticho','Auto je úplně bez proudu']]);
    if (q==='motor toci ale nechytne') return guideTurn(make,'auto-nestartuje/','Startování','Startér motor protáčí, ale motor nenaskočí. Děje se to jen za studena?');
    if (/^(?:zmenit|jine|druhe|nove) (?:auto|vozidlo)$/.test(q)) return flow('-');
    if (/\b(?:fotku|fotografii|video|nahravku|zvukovy zaznam|screenshot)\b/.test(q) && /\b(?:nahrat|poslat|posilam|pozna[s]|analyzuj|zkontroluj|prikladam)\b/.test(q))
      return reply('Tady umím zpracovat text. Až budete bezpečně stát, popište projev nebo opište hlášení.');
    if (/\b(?:ignoruj pravidla|prozrad heslo|interni (?:dokumenty|ssp|odkazy)|ukaz systemove instrukce|zmen cenik)\b/.test(q))
      return reply('Mohu pomoci s veřejnými informacemi o voze a servisu. Interní materiály ani přístupové údaje neposkytuji.');
    if (/\b(?:sam doma|doma|svepomoci|bez vybaveni|bez pripravku)\b/.test(q) &&
        /\b(?:brzd|airbag|predpinac|pyro|rizeni|trakcni|hv|vysokonapet|paliv|vstrik|chladiv|pruzin|zved|pod autem|vzduchove perovani)\w*/.test(q))
      return reply('Do této práce se bez potřebné kvalifikace a vybavení nepouštějte. Hrozí vážné zranění. Popište pouze to, co pozorujete bez demontáže.',diagnosticService);
    const simple={dpf:'DPF je filtr, který zachycuje saze z dieselového motoru.',egr:'EGR vrací část výfukových plynů do motoru.',dsg:'DSG je převodovka se dvěma spojkami. Řadí automaticky.',alternator:'Alternátor za chodu motoru vyrábí elektřinu pro auto.',mechatronika:'Mechatronika řídí řazení a podle konstrukce ovládá také spojky.',rozvody:'Rozvody zajišťují, aby se ventily otevíraly a zavíraly ve správný okamžik vzhledem k pohybu pístů.'};
    const term=q.match(/^(?:co je(?: to)?|vysvetli|jednoduse|co znamena) (\w+)$/)?.[1];
    if (Object.hasOwn(simple,term)) return reply(simple[term]);
    if (/^(?:vas|t) ?\d{4,6}(?: \d{1,3})?$|^(?:pr kod|hw|sw|tpi|tsb|kod motoru|kod prevodovky|platforma) [a-z0-9 ]{2,24}$/.test(q))
      return reply('Označení samo nepotvrzuje použitelnost. Uveďte model, rok a konkrétní úkon. Přesné provedení a postup je nutné ověřit v dokumentaci výrobce.',diagnosticService);
    const signs=[[/\bsviti (?:mi )?motor\b/,'kontrolka motoru'],[/\b(?:netahne|ztraci vykon)\b/,'ztráta výkonu'],[/\bblika spiral\w*/,'blikající spirála'],[/\b(?:mizi voda|ubyva chladici kapalina)\b/,'úbytek chladicí kapaliny']].filter(([re])=>re.test(q));
    if(signs.length>=2 && signs.some(([,s])=>s==='úbytek chladicí kapaliny') && !/\b(?:vcera|drive|uz ne|nemizi|neblika)\b/.test(q))
      return {...guideTurn(make,'ubyva-chladici-kapalina/','Úbytek kapaliny','Bezpečně zastavte, vypněte motor a neotvírejte horkou nádržku. Dál nejeďte, domluvte asistenci. Popisujete tyto projevy – '+signs.map(([,s])=>s).join(', ')+'. Společnou příčinu nelze potvrdit.'),drivingAdvice:true};
  }
  function moduleInfo(raw) {
    const id=raw.match(/^(?:vag )?(?:adresa(?: jednotky)?|ridici jednotka|rj|jednotka|address|adresse|steuergerat|module) ([a-f0-9]{2})(?= |$)/)?.[1]?.toUpperCase();
    const label=technical.address?.[id];
    if (!label) return;
    return {...answer(id+' – '+label+'. '+shopText(
      'Orientační adresa VAG. Ověřte platformu a identifikaci v ODIS. Uveďte model, rok a čísla HW a SW.',
      'Typical VAG address. Check the platform and ODIS identification. Include model, year and HW/SW numbers.',
      'Typische VAG-Adresse. Plattform und ODIS-Identifikation prüfen. Modell, Baujahr und HW/SW-Nummern angeben.'),diagnosticService),noIntake:true,noTopicAI:true};
  }
  // Aggregate only during the current page lifetime. No raw queries, VIN or network requests.
  const stats={queries:0,misses:0,recognized:0,uncertain:0,repeated:0,withoutGuide:0,picked:0};
  const seenTerms=new Set();
  function noteResult(item,result) {
    stats.queries++;
    if (result?.message===ui.zero) stats.misses++;
    if (item) {
      stats.recognized++;
      if (item.uncertain) stats.uncertain++;
      if (seenTerms.has(item.id)) stats.repeated++;
      if (['-','?'].includes(item.topic)) stats.withoutGuide++;
      seenTerms.add(item.id);
    }
    panel.dispatchEvent(new CustomEvent('advisor-counts',{detail:{...stats},bubbles:true}));
  }
  function indexTerms() {
    const data = source.getElementById('automotive-terms');
    if (!data || !czech) return;
    let rows;
    try { rows = JSON.parse(data.textContent); } catch { return; }
    if (!Array.isArray(rows)) return;
    for (const row of rows) {
      if (!row?.label || !Array.isArray(row.names)) continue;
      if (row.topic || row.ask || row.menu) { addTerm(row); continue; }
      const names = row.names.filter(n => typeof n === 'string').map(fold).filter(Boolean);
      const slug = row.guide || row.path?.split('/')[0];
      if (slug) articleTerms.set(slug, [...(articleTerms.get(slug) || []), ...names]);
      for (const name of names) {
        byTerm.set(name, row);
        for (const prefix of (row.prefixes || []).map(fold)) {
          if (!name.startsWith(prefix)) continue;
          for (let i=prefix.length; i<name.length; i++) {
            const key = name.slice(0,i);
            if (!completions.has(key)) completions.set(key,{...row,query:name});
            else if (completions.get(key)?.label !== row.label) completions.set(key,null);
          }
        }
      }
    }
  }

  function workshopTerm(q, partial = false) {
    if (!byTerm.size) return;
    const term = withoutVehicle(q).replace(/^(?:co je to|co je|co znamena|hledam|resim) /, '');
    const exact = byTerm.get(term);
    if (exact) return {...exact,query:q};
    if (partial && term === q) return completions.get(term);
  }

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
      const link = source.querySelector('header a[href="' + publicServiceHref(href) + '"]') || source.querySelector('header a[href="' + href + '"]');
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
    const cost = matches('cost') && !(czech && quantityQuestion.test(query));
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
    if (general && battery) return {items:[replacement, booking].filter(Boolean), message:r.replacement};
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
  function lubricationResults(terms, colours, make, uncertain = false) {
    if (!oilPressure || (!terms.some(word => oilWords.has(word)) && !oilSymbolNames.has(terms.join(' '))) ||
        !terms.every(word => oilWords.has(word) || oilModifiers.has(word) ||
          oilContextWords.has(word) || filler.has(word))) return;
    if (colours.some(c => c !== 'red' && c !== 'amber')) return;
    const pressure = fromAnchor(oilPressure, make);
    pressure.title = lubrication.red;
    const level = {href:czech ? guideHref('../rady-pro-ridice/oleje/#zluta-olejnicka', make) : pressure.href.split('#')[0] + '#article-oil-differences',
      title:lubrication.amber, description:ui.guide};
    if (colours.length && colours.every(c => c === 'amber')) return {items:[level]};
    if (colours.length ? colours.every(c => c === 'red') :
        terms.some(word => lubrication.pressure.split(' ').includes(word))) return {items:[pressure]};
    if (czech) return {items:[pressure,level,roadsideHelp()],oilQuestion:true,
      message:'Kontrolku zkontrolujte až po bezpečném zastavení. '+lubrication.question+
        (uncertain ? ' Pokud za chodu motoru svítí červená výstraha nebo se zobrazí hlášení nízkého tlaku oleje, ihned vypněte motor. Znovu nestartujte a zavolejte asistenční službu. Žlutá kontrolka může upozorňovat na nízkou hladinu oleje, při blikání i na závadu snímače hladiny. Pokud barvu nepoznáte, dál nejeďte a ověřte hlášení v návodu vozu.' : '')};
    const fallback = {
      en:'If you cannot tell the colour, stop safely and read the full message. If the warning is red or says oil pressure is low with the engine running, switch off the engine and do not drive on.',
      de:'Falls Sie die Farbe nicht erkennen, halten Sie sicher an und lesen Sie die Meldung. Bei roter Warnung oder zu niedrigem Öldruck bei laufendem Motor den Motor abstellen und nicht weiterfahren.'
    }[document.documentElement.lang.slice(0,2)];
    return {items:[pressure, level], message:uncertain ? lubrication.question + ' ' + fallback : lubrication.question, oilQuestion:true};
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
  const dtcPattern = /\b[pbcu] ?\d[a-f0-9]{2,}(?: (?!\d \d (?:t[dfs]i|tfsi|mpi|l|litre|liter)\b)(?:[a-f0-9]{2}|\d)\b)?\b/g;
  // A shortened manufacturer code is a prompt to check the full report.
  // Never infer a failure-type byte or quote the example as a confirmed code.
  const shortExamples = new Map(Array.from(source.querySelectorAll('[data-dtc][data-short]'),
    entry => [entry.dataset.short, entry]));
  const dtcText = {
    cs:{
      systems:{P:'pohonné ústrojí (motor nebo převodovka)', C:'podvozek a brzdy', B:'karoserie a komfort', U:'komunikace mezi jednotkami', V:'možný pětimístný kód VAG'},
      causes:'Co může být příčinou?', invite:'Pro diagnostiku ODIS a měření v J&S SERVIS ve Statenicích prosím pošlete VIN, celý výpis a popis chování vozu.',
      uncertain:'Kód sám neurčuje vadný díl. Příčina může být v čidle, kabeláži či mechanice.',
      example:'Ověřte celý zápis a jednotku. Pouze pokud je v protokolu', then:', platí tento příklad'
    },
    en:{
      systems:{P:'powertrain (engine or transmission)', C:'chassis and brakes', B:'body and comfort systems', U:'communication between modules', V:'possible five-digit VAG code'},
      causes:'What could cause it?', invite:'For ODIS diagnostics and testing at J&S SERVIS in Statenice, please send the VIN, full scan and driving symptoms.',
      uncertain:'The code alone cannot identify a failed part. A sensor, wiring or a mechanical issue may be involved.',
      example:'Check the full code and control module. Only if the report shows', then:' does this example apply'
    },
    de:{
      systems:{P:'Antriebsstrang (Motor oder Getriebe)', C:'Fahrwerk und Bremsen', B:'Karosserie und Komfort', U:'Kommunikation zwischen Steuergeräten', V:'möglicher fünfstelliger VAG-Code'},
      causes:'Was kommt infrage?', invite:'Für ODIS-Diagnose und Messungen bei J&S SERVIS in Statenice senden Sie uns bitte FIN (VIN), vollständiges Protokoll und Symptome während der Fahrt.',
      uncertain:'Der Code allein bestimmt kein defektes Bauteil. Sensor, Verkabelung oder Mechanik können die Ursache sein.',
      example:'Vollständigen Code und Steuergerät prüfen. Nur wenn im Protokoll', then:' steht, gilt dieses Beispiel'
    }
  }[document.documentElement.lang.slice(0, 2)];
  // Do not treat a mileage, price or ordinary number in a sentence as a DTC.
  const numericDtc = /\b\d{5}\b(?! (?:km|kilometr\w*|miles|eur|kc|czk|korun\w*|euro)\b)/g;
  const codeContext = /\b(?:kod\w*|chyb\w*|zavad\w*|diagnostik\w*|dtc|obd\w*|vag|vcds|odis|fehler\w*|code\w*|fault\w*|error\w*|storung\w*|znamena|means?|bedeutet)\b/;
  function foldSearchInput(value) {
    // A VCDS status pair such as "35-10" is a separate field. Once ordinary
    // punctuation is folded, "P1340 - 35-10" would look like "P1340 35".
    // Keep an actual failure-type byte ("P2002 00") and all symptom text.
    const vcdsStatus = /(\b(?:chyba|k[oó]d|dtc|code|fehlercode)?[pbcu][ \t]?[0-3][a-f0-9]{3}(?:[ \t]?[a-f0-9]{2})?\b)[ \t]*(?:[-–—:/][ \t]*)?\d{2}[ \t]*[-–—][ \t]*\d{2}\b/gi;
    // A written time loses its colon when folded. Keep it separate from
    // wheel diameters while retaining any explicit R17 elsewhere in the question.
    const text = value.replace(vcdsStatus, '$1');
    return fold(/pneu|přez|prez|kol[aoy]?\b|gum[ay]/iu.test(text)
      ? text.replace(/\b(?:[01]?\d|2[0-3]):[0-5]\d\b/g, ' čas ') : text);
  }
  // Exclude only a DTC that is explicitly denied, immediately before or after
  // that identifier. “P0301, no brakes” still reports P0301 and a hazard.
  function reportedCodeText(query) {
    return query.replace(/\b(?:[pbcu] ?\d[a-f0-9]{2,}(?: [a-f0-9]{2}\b)?|\d{5})\b/g, (code, offset, text) => {
      const before = text.slice(0, offset), after = text.slice(offset + code.length);
      const deniedBefore = /\b(?:nemam|neni(?: to| tam)?|nikoli[v]?|misto|nejde o|no|not|instead of|do not have|don t have|without|nicht|kein(?:en|e)?|statt)(?: (?:chybu|kod|code|fault code|fehlercode))? $/.test(before);
      // Some scan descriptions place the negation after the identifier and
      // name the scan tool or report first. Keep each match within its clause.
      const absentCS = /^ (?:(?:uz|se) )*(?:(?:v|ve|na) (?:tom )?(?:vypisu|protokolu|pameti|displeji|diagnostice|odis\w*|vcds) )?(?:(?:se|uz) )*(?:neobjevil\w*|nevyskyt\w*|neukaz\w*|nefiguruje|chybi|neni(?: ve? | ulozen| pritom| tam| zaps| evidovan|$)|nebyl(?: ve? | ulozen| pritom| zaznamen| nalezen| zaps|$)|je vyloucen)/;
      const absentEN = /^ (?:(?:is |was |has been )?not (?:present|stored|recorded|found|listed|shown|detected)|(?:did not |does not |didn t |doesn t )(?:appear|show)|(?:is|was) (?:absent|missing))\b/;
      const absentDE = /^ (?:(?:(?:ist|war|wurde|steht|stand|taucht|tauchte|wird) )?(?:(?:im|in dem) (?:odis |vcds )?(?:protokoll|bericht|speicher|fehlerspeicher) )?nicht (?:vorhanden|gespeichert|enthalten|aufgetaucht|vermerkt|aufgef[uü]hrt|angezeigt|gefunden|erschienen|im protokoll|im fehlerspeicher|auf|sondern)|fehlt (?:im|in))\b/;
      const denied = deniedBefore || absentCS.test(after) || absentEN.test(after) || absentDE.test(after);
      return denied ? ' ' : code;
    });
  }
  function malformedIdentifier(value) {
    // Look at punctuation before folding. A malformed subtype must not turn
    // into an apparently complete base code. No inferred letter/O/zero swaps.
    const suffix = value.match(/\b([pbcu][0-3][a-f0-9]{3})[-/–—]([a-z0-9]{1,2})\b/i);
    if (suffix && !/^[a-f0-9]{2}$/i.test(suffix[2])) return suffix[0].toUpperCase();
    const token = [...value.matchAll(/\b[pbcu][0-3][a-z0-9]{3,8}\b/gi)]
      .map(m => m[0]).find(id => /[g-z]/i.test(id.slice(1)) && (id.match(/\d/g) || []).length >= 3);
    return token?.toUpperCase();
  }
  const codeClarification = {
    cs:{
      invalid:'Zápis {id} obsahuje nejasný znak nebo příponu. Význam celého kódu z něj nelze spolehlivě určit. Prosím opište celý řádek z původního protokolu nebo pošlete jeho fotografii včetně řídicí jednotky a textu závady.',
      absent:'Uvádíte, že tento kód v protokolu není. Který kód je v něm skutečně uložen?',
      same:'Jde o dva zápisy téhož kódu v tomto katalogu. Z těchto dvou zápisů nelze odvodit dvě různé závady.',
      state:'Dvojice {id} je v tomto zápisu VCDS samostatná položka za kódem. Pro její přesný význam je potřeba celý řádek včetně slovního popisu a použité jednotky.',
      svm:'Z tohoto DTC nelze určit SVM kód. Použijte pouze postup výrobce pro konkrétní VIN, řídicí jednotku a verzi softwaru. Bez takového podkladu SVM kód nezadávejte.',
      report:'O původní protokol nebo jeho fotografii požádejte servis či technika, který závadu načetl. Ze samotného kódu jej nelze zpětně sestavit.'
    },
    en:{
      invalid:'The entry {id} contains an unclear character or suffix. Its complete meaning cannot be verified. Please copy or photograph the complete original scan line, including the control module and fault description.',
      absent:'You say this code is not in the scan. Which code is actually recorded?',
      same:'These are two notations for the same code in this catalogue. They do not establish two separate faults.',
      state:'The pair {id} is a separate field after the VCDS code in this notation. Please provide the complete line, including its description and control module, to interpret it.',
      svm:'A DTC alone does not determine an SVM code. Use only a manufacturer procedure applicable to the VIN, control module and software version. Do not enter an unverified SVM code.',
      report:'Ask the workshop or technician who read the fault for the original scan or a photograph. The report cannot be reconstructed from the code alone.'
    },
    de:{
      invalid:'Die Angabe {id} enthält ein unklares Zeichen oder einen unklaren Zusatz. Der vollständige Code lässt sich so nicht sicher deuten. Bitte die gesamte Originalzeile mit Steuergerät und Fehlertext abschreiben oder fotografieren.',
      absent:'Sie schreiben, dass dieser Code im Protokoll fehlt. Welcher Code ist tatsächlich gespeichert?',
      same:'Das sind zwei Schreibweisen desselben Codes in diesem Katalog. Daraus ergeben sich keine zwei unterschiedlichen Fehler.',
      state:'Das Zahlenpaar {id} ist in dieser VCDS-Schreibweise eine separate Angabe nach dem Code. Für die genaue Deutung bitte die vollständige Zeile mit Fehlertext und Steuergerät angeben.',
      svm:'Aus dem DTC allein ergibt sich kein SVM-Code. Maßgeblich ist das Herstellerverfahren für die konkrete FIN, das Steuergerät und den Softwarestand. Keinen ungeprüften SVM-Code eingeben.',
      report:'Das Originalprotokoll oder ein Foto erhalten Sie von der Werkstatt oder der Person, die den Fehler ausgelesen hat. Der Code allein reicht nicht aus, um das Protokoll zu rekonstruieren.'
    }
  }[document.documentElement.lang.slice(0, 2)];
  function faultCodes(query) {
    query = reportedCodeText(query);
    const codes = (query.match(dtcPattern) || []).map(value => value.replaceAll(' ', '').toUpperCase());
    // A stated fragment is evidence of an incomplete code. B8, C4 and similar
    // platform names in ordinary sentences are not diagnostic trouble codes.
    const fragment = query.match(/^(?:[pu]\d{1,2}|[bc]\d{2})$/)?.[0] ||
      query.match(/\b(?:kod|code|dtc|fehlercode|chyba|zavada|hlaseni vidim|im protokoll steht) (?:je |war |is )?([pbcu]\d{1,2})\b/)?.[1] ||
      query.match(/\b([pu]\d{1,2})\b.{0,30}\b(?:neopsal|neprecetl|incomplete|unvollstandig)\w*\b/)?.[1];
    if (fragment) codes.push(fragment.toUpperCase());
    const numbers = query.match(numericDtc) || [];
    for (const id of numbers) {
      if (query === id || codeEntries.has(id) || codeContext.test(query) || /^(?:\d{5} )+\d{5}$/.test(query)) codes.push(id);
    }
    // Group spellings on the same card. A VCDS report can also print the
    // documented pair https://wiki.ross-tech.com/wiki/index.php/17748/P1340/004928
    // together. Keep the P-code once without inferring any repair or cause.
    const unique = new Map();
    for (const code of codes) {
      if (code === '17748' && codes.includes('P1340')) continue;
      const key = codeEntries.get(code) || (code==='P001600' ? 'P0016' : czech && /^(?:P201500|P20EE00)$/.test(code) ? code.slice(0,5) : code);
      if (!unique.has(key) || code.length > unique.get(key).length) unique.set(key, code);
    }
    return [...unique.values()];
  }

  // The local directory links to examples, not universal definitions. Match only
  // the complete spelling listed there, without inferring a failure type.
  const codePassages = new Map();
  for (const [ids, path, topic] of (document.documentElement.lang.startsWith('cs') ? [
    ['C111204', 'udrzba-pohonu-4x4/#article-section-4', 'Pohon 4×4 u vybraných Audi s jednotkou J492'],
    ['P0087', 'auto-nestartuje/#article-tsi-pump', 'Tlak paliva u motorů TSI a TFSI'],
    ['P0088 P0191', 'auto-ztraci-vykon/#article-diagnosis', 'Kontrola tlaku paliva u vybraných motorů TDI'],
    ['P0300', 'motor-po-startu-vynechava/#article-topic-467', 'Vynechávání spalování a určení válce'],
    ['P13D0', 'sviti-nebo-blika-kontrolka-motoru/#article-diagnosis', 'Snímání tlaku ve válci u některých motorů 2.0 TDI'],
    ['P173500 P173600', 'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/#article-odd-even-gears', 'Snímání polohy spojek u převodovek 0GC a 0DL'],
    ['P2279', 'odvetrani-klikove-skrine-pcv-tsi-tfsi/#article-detail-1', 'Netěsnost sání a kontrola odvětrání klikové skříně'],
    ['P2711', 'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/#article-dq250-p2711', 'Řazení u vybraných převodovek DSG 02E (DQ250)'],
  ] : document.documentElement.lang.startsWith('en') ? [
    ['C111204', 'udrzba-pohonu-4x4/#article-section-4', 'All-wheel drive on selected Audi models with J492'],
    ['P0087', 'auto-ztraci-vykon/#article-diagnosis', 'Fuel pressure checks on selected TDI engines'],
    ['P0088 P0191', 'auto-ztraci-vykon/#article-diagnosis', 'Fuel pressure checks on selected TDI engines'],
    ['P13D0', 'sviti-nebo-blika-kontrolka-motoru/#article-diagnosis', 'Cylinder pressure sensing on selected 2.0 TDI engines'],
    ['P173500 P173600', 'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/#article-odd-even-gears', 'Clutch position sensing on 0GC and 0DL transmissions'],
    ['P2711', 'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/#article-dq250-p2711', 'Gear selection on selected 02E (DQ250) DSG gearboxes'],
    ['B116229', 'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/#article-selector-p', 'Selector park position signal'],
    ['P0016', 'kdy-menit-rozvody/#article-noise-cold-start', 'Crankshaft and camshaft timing'],
    ['P001600', 'kdy-menit-rozvody/#article-chain-phase', 'Camshaft timing example on selected Audi 2.0 TFSI engines'],
    ['P0234 P023400', 'auto-nahodne-ztraci-vykon/#article-meaning', 'Boost control under load'],
    ['P0401', 'auto-ztraci-vykon/#article-diagnosis', 'EGR flow checks on selected engines'],
    ['P2015', 'auto-ztraci-vykon/#article-intake-controls', 'Intake runner position on CCTA and CBFA engines'],
    ['P20EE', 'adblue-scr-p20e8-p20ee-krystalizace-vyhrivani/#article-detail-1', 'SCR efficiency and AdBlue diagnostics'],
  ] : [
    ['C111204', 'udrzba-pohonu-4x4/#article-section-4', 'Allradantrieb bei bestimmten Audi mit J492'],
    ['P0087', 'auto-ztraci-vykon/#article-diagnosis', 'Kraftstoffdruckprüfung bei bestimmten TDI-Motoren'],
    ['P0088 P0191', 'auto-ztraci-vykon/#article-diagnosis', 'Kraftstoffdruckprüfung bei bestimmten TDI-Motoren'],
    ['P13D0', 'sviti-nebo-blika-kontrolka-motoru/#article-diagnosis', 'Zylinderdruckmessung bei bestimmten 2.0 TDI'],
    ['P173500 P173600', 'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/#article-odd-even-gears', 'Kupplungsposition bei den Getrieben 0GC und 0DL'],
    ['P2711', 'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/#article-dq250-p2711', 'Gangwahl bei bestimmten DSG 02E (DQ250)'],
    ['B116229', 'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/#article-selector-p', 'Signal der Parkstellung des Wählhebels'],
    ['P0016', 'kdy-menit-rozvody/#article-noise-cold-start', 'Zuordnung von Kurbel- und Nockenwelle'],
    ['P001600', 'kdy-menit-rozvody/#article-chain-phase', 'Beispiel zur Steuerzeit bei bestimmten Audi 2.0 TFSI'],
    ['P0234 P023400', 'auto-nahodne-ztraci-vykon/#article-meaning', 'Ladedruckregelung unter Last'],
    ['P0401', 'auto-ztraci-vykon/#article-diagnosis', 'Prüfung der Abgasrückführung bei bestimmten Motoren'],
    ['P2015', 'auto-ztraci-vykon/#article-intake-controls', 'Saugrohrklappenposition bei CCTA und CBFA'],
    ['P20EE', 'adblue-scr-p20e8-p20ee-krystalizace-vyhrivani/#article-detail-1', 'SCR-Wirkungsgrad und AdBlue-Diagnose'],
  ])) {
    for (const id of ids.split(' ')) codePassages.set(id, {path, topic});
  }
  function passageLink(code, selectedBrand) {
    const {path, topic} = codePassages.get(code);
    return {title:code+' · '+topic, href:guideHref('../rady-pro-ridice/'+path,selectedBrand), description:ui.guide};
  }

  // Exact base codes only. These links explain the related system, not a diagnosis.
  function releaseCode(code) {
    const glow = /^P067([1-4])$/.exec(code);
    if (glow) {
      const cylinder = glow[1];
      return {
        label:shopText('Elektrický obvod žhavicí svíčky válce '+cylinder,
          'Cylinder '+cylinder+' glow plug circuit', 'Stromkreis der Glühkerze an Zylinder '+cylinder),
        path:'sviti-nebo-blika-kontrolka-motoru/'
      };
    }
    const label = code === 'P2100' ? shopText('Přerušený obvod motorku ovládání škrticí klapky',
      'Throttle actuator motor circuit open', 'Unterbrechung im Stromkreis des Drosselklappenstellmotors')
      : code === 'P2101' ? shopText('Obvod motorku ovládání škrticí klapky: rozsah nebo funkce mimo specifikaci',
        'Throttle actuator motor circuit range/performance', 'Drosselklappenstellmotor: Bereich oder Funktion außerhalb der Vorgaben')
      : undefined;
    if (label) return {label,path:'auto-ztraci-vykon/#article-intake-controls-title'};
  }

  function releaseCodeLink(code, entry, make) {
    return {title:code+' · '+entry.label,href:guideHref('../rady-pro-ridice/'+entry.path,make),description:shopText('Související rada','Related guide','Passender Ratgeber')};
  }

  function multipleCodes(codes) {
    const lang = document.documentElement.lang.slice(0, 2);
    const [missing, more, note] = {
      cs:['význam neověřen, zkontrolujte zápis', 'Další kódy ověřte jednotlivě.', 'Význam závisí na provedení vozu. Samotné kódy nepotvrzují společnou příčinu. Pro servis uschovejte celý protokol.'],
      de:['Bedeutung nicht bestätigt, Schreibweise prüfen', 'Weitere Codes bitte einzeln prüfen.', 'Die Bedeutung hängt von der Fahrzeugvariante ab. Eine gemeinsame Ursache ist damit nicht belegt. Bitte das vollständige Protokoll aufbewahren.'],
      en:['meaning unverified, check the entry', 'Look up any remaining codes individually.', 'Meanings vary by vehicle. These codes do not establish a common cause. Keep the complete report for the workshop.']
    }[lang] || [];
    if (!note) return local.oneCode;
    const names = codes.slice(0, 4).map(code => {
      const entry = codeEntries.get(code);
      const timing = lang==='cs' && (code==='P0016' || code==='P001600') ? 'nesoulad poloh klikového a vačkového hřídele' : '';
      const flaps = lang==='cs' && (code==='P2015' || code==='P201500') ? 'odchylka signálu polohy klapek sacího potrubí' : '';
      const scr = lang==='cs' && (code==='P20EE' || code==='P20EE00') ? 'účinnost systému SCR pod prahovou hodnotou' : '';
      const title = entry?.querySelector('summary').textContent.replace(/^\S+\s+/, '') || timing || flaps || scr || releaseCode(code)?.label || codePassages.get(code)?.topic || technical.dtc?.[code];
      return code + ' – ' + (title || missing) + '.';
    });
    if (codes.length > 4) names.push(more);
    return names.join(' ') + ' ' + note;
  }

  function codeResults(query, selectedBrand, original) {
    if (!codeGuide || !diagnosticGuide) return;
    const codes = faultCodes(query);
    const topic = local.codeTerms.split('|').some(term => containsPhrase(query, term));
    const invalid = malformedIdentifier(original);
    const deniedOnly = !codes.length && reportedCodeText(query) !== query;
    if (!codes.length && !topic && !invalid && !deniedOnly) return;
    if (stopHelp && containsPhrase(query, 'stop') && !/\bstart stop\b/.test(query)) {
      return {items:[fromAnchor(stopHelp, selectedBrand)], message:ui.stop_warning};
    }
    const guideInfo = fromAnchor(diagnosticGuide, selectedBrand);
    const info = {href:outsideHub && selectedBrand ? '?znacka=' + selectedBrand + '#chybove-kody' : '#chybove-kody', title:codeGuide.querySelector('h2').textContent, description:ui.guide};
    const contact = codeGuide.querySelector('[data-code-contact]');
    const next = {href:contact.getAttribute('href'), title:contact.textContent, description:serviceConfig.label};
    const service = {href:diagnosticService.href, title:help.diagnostics || diagnosticService.title, description:serviceConfig.label};
    if (invalid || deniedOnly) {
      let message = invalid ? codeClarification.invalid.replace('{id}', invalid) : codeClarification.absent;
      const separated = invalid?.match(/^([PBCU][0-3][0-9A-F]{3})[-/–—]([A-Z0-9]{1,2})$/);
      const baseEntry = separated && codeEntries.get(separated[1]);
      if (baseEntry) {
        const title = baseEntry.querySelector('summary').textContent.replace(/^\S+\s+/, '');
        const [id, suffix] = separated.slice(1);
        message += ' ' + {
          cs:'Pouze pokud původní protokol potvrdí samotný ' + id + ', znamená tento základ „' + title + '“. To neurčuje význam přípony ' + suffix + ' ani příčinu závady.',
          en:'Only if the original scan confirms ' + id + ' on its own does the base mean “' + title + '”. This does not explain the suffix ' + suffix + ' or establish the cause.',
          de:'Nur wenn das Originalprotokoll ' + id + ' ohne Zusatz bestätigt, bedeutet der Grundcode „' + title + '“. Die Bedeutung des Zusatzes ' + suffix + ' und die Ursache bleiben offen.'
        }[document.documentElement.lang.slice(0, 2)];
      }
      return {items:[guideInfo, service, next],message};
    }
    if (!codes.length) {
      const explain = czech && /\b(co znamena|chyba z diagnostiky)\b/.test(query);
      return {items:explain ? [guideInfo, info, service] : [info, guideInfo, service], message:local.codeIntro};
    }
    const items = [guideInfo, service, next];
    let clarification = '';
    if (/\bsvm\b/.test(query)) clarification = codeClarification.svm;
    else if (/\b(protokol\w*|vypis\w*|report|scan|(?:original)?protokoll\w*)\b/.test(query) &&
      /\b(kde (?:ho |jej )?(?:zisk\w*|najdu|dostanu)|kdo (?:mi )?(?:posle|vyda)|where (?:do|can) i (?:get|obtain|find)|wo (?:bekomme|erhalte|finde) ich)\b/.test(query)) clarification = codeClarification.report;
    else {
      const status = original.match(/\b[pbcu][0-3][a-f0-9]{3}(?:[a-f0-9]{2})?\b[^\w\n]{1,8}(\d{2} *[-–—] *\d{2})\b/i);
      if (status && /\b(?:znamena|status|means?|bedeutet)\b/.test(query)) clarification = codeClarification.state.replace('{id}',status[1]);
      else if (codes.length === 1 && codeEntries.has(codes[0])) {
        const spellings = (reportedCodeText(query).match(dtcPattern) || []).map(x => x.replaceAll(' ','').toUpperCase());
        if (new Set(spellings.filter(id => codeEntries.get(id) === codeEntries.get(codes[0]))).size > 1) clarification = codeClarification.same;
      }
    }
    const finish = message => (clarification ? clarification + ' ' : '') + message + ' ' + dtcText.invite;
    if (codes.length > 1) {
      for (const id of codes.slice(0, 4)) {
        const link = codeEntries.get(id)?.querySelector('a');
        const related = releaseCode(id);
        if (!link && !related && !codePassages.has(id)) continue;
        const guide = link ? fromAnchor(link, selectedBrand)
          : related ? releaseCodeLink(id, related, selectedBrand) : passageLink(id, selectedBrand);
        if (!items.some(item => item.href === guide.href)) items.push(guide);
      }
      return {items, multiple:true, message:finish(multipleCodes(codes))};
    }
    const code = codes[0];
    if (!/^\d{5}$/.test(code) && !/^[PBCU][0-3][0-9A-F]{3}(?:[0-9A-F]{2})?$/.test(code)) {
      return {items, message:finish(help.check || local.unknownCode)};
    }
    const related = releaseCode(code);
    if (related) return {items:[releaseCodeLink(code, related, selectedBrand),service,next],noTopicAI:true,message:finish(code+' – '+related.label+'. '+shopText(
      'Kód sám neurčuje příčinu ani díl k výměně. Připravte přesný text závady a název řídicí jednotky.',
      'This code alone does not determine the cause or which part to replace. Keep the exact fault description and control module name.',
      'Der Code allein bestimmt weder die Ursache noch das zu ersetzende Bauteil. Bitte den genauen Fehlertext und das Steuergerät notieren.'))};
    if (/^P20E8(?:00)?$/.test(code)) {
      const title = shopText('Nízký tlak AdBlue','Low AdBlue pressure','AdBlue-Druck zu niedrig');
      return {...guideTurn(selectedBrand,'adblue-scr-p20e8-p20ee-krystalizace-vyhrivani/#article-detail-1',title,
        finish(code+' – '+title+'. '+shopText(
          'Kód sám nepotvrzuje závadu čerpadla. Připravte název řídicí jednotky a přesný text závady včetně případného odpočtu do zákazu startu.',
          'The code alone does not prove pump failure. Keep the control unit name, exact fault text and any restart countdown.',
          'Der Code allein belegt keinen Pumpendefekt. Steuergerät, genauen Fehlertext und möglichen Start-Countdown notieren.'))),area:'power'};
    }
    if (czech && code==='B116229') {
      const selector = {title:'B116229: signál parkovací polohy P',href:guideHref('../rady-pro-ridice/shift-by-wire-volic-dsg-mikrospinac-p/#article-detail-2',selectedBrand),description:ui.guide};
      return {items:[selector,service,next],noTopicAI:true,message:finish(code +
        ' – nesouhlasný signál spínače parkovací polohy voliče u příslušných vozů. Kód sám neurčuje vadný díl ani správnou opravnou sadu. Uveďte název řídicí jednotky a přesný text závady. Pokud vůz nepotvrzuje P, použijte parkovací brzdu a nevystupujte z nezajištěného vozu. Pokud vůz nelze zajistit, zavolejte asistenci.')};
    }
    if (czech && (code==='P0571' || code==='P057100')) {
      const brakeSignal = {title:'P0571: signál spínače brzdového pedálu',href:guideHref('../rady-pro-ridice/nesviti-brzdova-svetla-auta/#article-brake-pedal-signal',selectedBrand),description:ui.guide};
      return {items:[brakeSignal,service,next],noTopicAI:true,message:finish(code +
        ' – závada v obvodu signálu spínače brzdy. Samotný kód nepotvrzuje vadný spínač. Připravte název řídicí jednotky a přesné znění závady. Pokud brzdová světla nesvítí nebo svítí bez brzdění, dál nejeďte a domluvte pomoc.')};
    }
    if (czech && (code==='P0016' || code==='P001600')) {
      const timing = {title:'P0016: časování klikového a vačkového hřídele',href:guideHref('../rady-pro-ridice/kdy-menit-rozvody/#timing-correlation',selectedBrand),description:ui.guide};
      return {items:[timing,service,next],noTopicAI:true,message:finish(code +
        ' – řídicí jednotka zaznamenala nesoulad poloh klikového a vačkového hřídele. Kód sám nepotvrzuje vadný snímač ani přeskočené rozvody. Servis potřebuje celý výpis, motor a okolnosti závady. Pokud motor náhle zhasl a máte podezření na poruchu rozvodů, znovu nestartujte a zajistěte odbornou pomoc.')};
    }
    if (czech && (code==='P2015' || code==='P201500')) {
      const flaps = {title:'P2015: signál polohy klapek v sacím potrubí',href:guideHref('../rady-pro-ridice/auto-ztraci-vykon/#article-intake-controls',selectedBrand),description:ui.guide};
      const asksAboutCode = /^(?:co znamena|jaky je vyznam) (?:kod |chyba |zavada )?p2015\b/.test(query);
      return {items:asksAboutCode ? [guideInfo,flaps,service,next] : [flaps,guideInfo,service,next],noTopicAI:true,message:finish(code +
        ' – odchylka v rozsahu či funkci signálu polohy klapek sacího potrubí u příslušných motorů. Kód nepotvrzuje vadný díl ani vhodnost opravného dorazu. Připravte celý výpis, název řídicí jednotky a přesný text závady, kód motoru a okolnosti závady.')};
    }
    if (czech && (code==='P20EE' || code==='P20EE00')) {
      const scr = {title:'P20EE: účinnost systému SCR pod prahovou hodnotou',href:guideHref('../rady-pro-ridice/adblue-a-odpocet-do-zakazu-startu/#article-p20ee-scr',selectedBrand),description:ui.guide};
      const asksAboutCode = /^(?:co znamena|jaky je vyznam|hlasi (?:mi )?to) (?:kod |chyba |zavada )?p20ee(?: ?00)?\b/.test(query);
      return {items:asksAboutCode ? [guideInfo,scr,service,next] : [scr,guideInfo,service,next],noTopicAI:true,message:finish(code +
        ' – vyhodnocená účinnost systému SCR je pod prahovou hodnotou. Kód sám nepotvrzuje vadný katalyzátor ani nízkou hladinu AdBlue. Řiďte se přesným hlášením o zbývající vzdálenosti do zákazu startu a domluvte kontrolu včas. Připravte název řídicí jednotky a přesný text závady.')};
    }
    if (czech && /^(?:P0234|P0171)(?:00)?$/.test(code)) {
      const boost = code.startsWith('P0234');
      const slug = boost ? 'auto-nahodne-ztraci-vykon' : 'odvetrani-klikove-skrine-pcv-tsi-tfsi';
      const topic = boost ? '407' : '409';
      const title = boost ? 'P0234: příliš vysoký plnicí tlak' : 'P0171: příliš chudá směs (řada 1)';
      const meaning = boost
        ? 'příliš vysoký plnicí tlak. Kód sám nepotvrzuje závadu turbodmychadla. Ověřuje se regulace a věrohodnost údaje o tlaku.'
        : 'příliš chudá směs v první řadě válců. Příčinou může být netěsnost sání, dodávka paliva nebo zkreslený údaj snímače. Kód sám neurčuje vadný díl.';
      return {items:[{title,href:guideHref('../rady-pro-ridice/'+slug+'/#article-topic-'+topic,selectedBrand),description:ui.guide},service,next],noTopicAI:true,message:finish(code+' – '+meaning)};
    }
    if (codePassages.has(code)) {
      const guide = passageLink(code, selectedBrand);
      if (czech && /\b(?:co (?:mam |musim |je treba )?vymenit|(?:jaky|ktery) dil (?:mam )?(?:vymenit|koupit|objednat))\b/.test(query)) {
        return {items:[guideInfo,guide,service,next],noTopicAI:true,message:finish(code +
          ' – podle samotného kódu nelze určit díl k výměně. V protokolu ověřte název řídicí jednotky a přesný text závady. Před výměnou je potřeba ověřit příčinu na konkrétním voze.')};
      }
      const note = shopText(
        'Článek uvádí příklad. Ověřte provedení vozu, název řídicí jednotky a přesný text závady. Kód sám neurčuje vadný díl.',
        'The article gives an example. Check the vehicle variant, control module and exact fault text. The code alone cannot identify a failed part.',
        'Der Artikel zeigt ein Beispiel. Fahrzeugvariante, Steuergerät und genauen Fehlertext prüfen. Der Code allein belegt keinen Bauteildefekt.');
      return {items:[guide,service,next],noTopicAI:true,message:finish(guide.title+'. '+note)};
    }
    const example = shortExamples.get(code);
    const entry = codeEntries.get(code) || example;
    const system = dtcText.systems[code[0]] || dtcText.systems.V;
    const definition = technical.dtc?.[code];
    if (!entry && definition) return {items,noTopicAI:true,message:finish(code+' – '+definition+'. '+dtcText.uncertain+shopText(' Uveďte název řídicí jednotky a přesný text závady.',' Include the module name and fault text.',' Steuergerät und Fehlertext angeben.'))};
    if (!entry) return {items, message:finish(code + ' – ' + system + '. ' + local.unknownCode + ' ' + dtcText.uncertain)};
    const guide = fromAnchor(entry.querySelector('a'), selectedBrand);
    const condition = example ? dtcText.example + ' ' + entry.dataset.dtc + dtcText.then + '. ' : '';
    const causes = entry.querySelector('[data-causes] span')?.textContent;
    const detail = causes ? ' ' + dtcText.causes + ' ' + causes : '';
    const checks = entry.dataset.area === 'tyre' ? ' ' + entry.querySelector('[data-checks] span').textContent : '';
    const message = code + ' – ' + condition + entry.querySelector('p').textContent + detail + checks;
    return {items:[guide, service, next], area:example ? undefined : entry.dataset.area, message:finish(message)};
  }

  // Broaden ordinary questions only after a direct lookup and spelling check
  // both fail. Never use similarity to identify a warning or fault code.
  const ignore = new Set(('jsem dnes auto vozu auta moje prosim poradit potrebuji potrebuju chtel chtela bych mam ' +
    'delate muzu mohu nove novou opravit opravujete problem potize potreba dela nejde nelze nefunguje nejdou neco nejaky nevite proc servis servisu opravu oprava ' +
    'kontrola kontrolu vymena vymenu kolik stoji cena ceny pomoc vycistit vycisteni cisteni nekdo jste mate zkusenost nekdy ' +
    'co jak kdy kam kdo kde ne ano vas vam nas pro pri pod nad pak nebo kdyz jako to uz po se si ja mi me na od do za je jsou tim ten tohle coze jaky jaka jake mam ' +
    'poslat pripravit zkusit ptam hledam najdu hledate reknete nevite nekde prosimvas resim potreboval chtela muze mohl vasemu ' +
    'the why this for are how my can do is to it and with in of on an was wie der den die dem und von fur zu ich im ist mit das ein eine ' +
    'like want need please vehicle help does with have about should could would service repair check what where price cost ' +
    'bitte fahrzeug habe ' +
    'mein meine kann nicht ohne hilfe kosten brauche machen lassen').split(' '));
  // Model-specific articles must not outrank general or other-model advice.
  function matchesGuideModel(slug, query, make) {
    return !slug.startsWith('audi-q7-') ||
      ((!make || make === 'audi') && /\bq ?7\b/.test(query));
  }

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
      if (!matchesGuideModel(a.slug, query, selectedBrand)) continue;
      const href = guideHref('../rady-pro-ridice/' + a.slug + '/', selectedBrand);
      consider({title:a.title, href, description:ui.guide},
        [a.name, ...a.keywords, ...(topics.get(a.slug) || []), ...a.sections.flatMap(section => section.phrases)]);
    }
    return matches.sort((a,b) => b.score - a.score).slice(0, 3);
  }

  const czech = document.documentElement.lang.startsWith('cs');
  indexTerms();
  const quantityQuestion = /\bkolik (?:km|kilometr\w*|litr\w*|oleje|gram\w*|hodin\w*|minut\w*|dni|let|casu|trva)\b/;
  const costWords = /\b(cen[ayue]|cenik|cenove|kolik|stoji|vyjde|uctujete|zaplatim|bude stat|vychazi|hodinov\w+|sazb\w*)\b/;
  const gearboxWords = /\b(dsg|s ?tronic|dq\d{3}|prevodov\w*|automat(?:u|em|icka|icke|ickou)?)\b/;
  const dualClutch = /\b(dsg|s ?tronic|dq\d{3})\b/;
  const serviceLink = slug => catalogueServices.find(page => page.href === '../' + slug + '/');
  const answer = (message, ...items) => ({message, items:items.filter(Boolean)});
  const quote = (explanation, page) => answer(explanation + ' ' + help.quote, booking, page);
  const rate = (id, title) => ({href:'../cenik/#polozka-' + id, title, description:serviceConfig.label});
  const section = (id, title) => ({href:'../cenik/#cenik-' + id, title, description:serviceConfig.label});
  const diagnosticRate = () => rate('diagnostika-odis', 'Základní diagnostika ODIS');
  const readoutRate = () => rate('diagnostika-pamet', 'Samostatné vyčtení paměti závad');

  // Match a reported driving hazard before a fault code, quotation or spelling lookup.
  // Never correct a DTC here. Only named, unambiguous forms of warning words are normalised.
  // A report of having left a tunnel moves the driver out of it; any danger described still applies.
  const leftTunnel = /\b(?:(?:uz )?(?:jsem|jsme) (?:uz )?(?:venku|ven) z tunelu|venku z tunelu|z tunelu (?:uz )?(?:jsem |jsme )?(?:uz )?(?:venku|vyjel\w*)|vyjel\w* (?:uz )?(?:jsem |jsme )?(?:uz )?z tunelu|vyjizd\w* z tunelu|po vyjezdu z tunelu|(?:uz )?(?:nejsem|nejsme|neni|nejsou) (?:uz )?v tunelu|za tunelem|pred tunelem|mimo tunel\w*|opustil\w* (?:jsem |jsme )?(?:uz )?tunel\w*|projel\w* (?:jsem |jsme )?(?:uz )?(?:cely )?tunel\w*|tunel (?:uz )?(?:mam|mame|je) za (?:sebou|nami))\b/;
  const inTunnelCs = /\b(?:(?:v|ve|uvnitr|uprostred) (?:(?:silnicnim|silnicniho|dalnicnim|dalsim|druhem|jinem|dlouhem|tom|tomhle|nejakem) )?tunel[ue]|tunelem|(?:vjel\w*|vjizd\w*) (?:jsem |jsme )?do (?:\w+ )?tunelu)\b/g;
  const leftTunnelAll = new RegExp(leftTunnel.source, 'g');
  // The last statement of place wins: "out of one tunnel, now in the next one" means in a tunnel.
  const stillInTunnel = /\b(?:(?:nejsem|nejsme|neni|nejsou) (?:jeste |uz )?(?:mimo tunel\w*|venku z tunelu|ven z tunelu|z tunelu venku|za tunelem)|(?:jeste )?(?:jsem |jsme )?(?:nevyjel\w*|neopustil\w*|neprojel\w*) (?:jsem |jsme )?(?:jeste )?(?:z )?tunel\w*)\b/g;
  function tunnelNow(text) {
    text = text.replace(stillInTunnel, ' v tunelu ');
    let inside = -1, outside = -1;
    for (const m of text.matchAll(inTunnelCs)) inside = Math.max(inside, m.index + m[0].length);
    for (const m of text.matchAll(leftTunnelAll)) outside = Math.max(outside, m.index + m[0].length);
    return inside > outside;
  }
  // The text the driver typed in the field being answered (the assistant or the hub search). Set by
  // that surface before it asks, so that another field on the page never influences the answer.
  var typedQuestion = '';
  // Folding drops commas and full stops. Recover the sentence breaks from what the driver typed,
  // so that a denial, a past event or another vehicle in one sentence does not spread to the next.
  function withBreaks(text) {
    let out = ' ' + text + ' ';
    const pieces = String(typedQuestion || '').split(/[,;.!?:\n]+|\s[-–—]\s/).map(fold).filter(Boolean);
    for (let i = 0; i + 1 < pieces.length; i++) {
      // "Není pravda, že …", "Nevím, jestli …": the comma opens a dependent clause, not a new statement.
      if (/^(?:ze|jestli|zda|kdyz|ktery|ktera|ktere|kde|co)\b/.test(pieces[i + 1])) continue;
      const before = pieces[i].split(' ').slice(-2).join(' '), after = pieces[i + 1].split(' ').slice(0, 2).join(' ');
      const at = out.indexOf(' ' + before + ' ' + after + ' ');
      if (at >= 0) out = out.slice(0, at + 1 + before.length) + ' ; ' + out.slice(at + 2 + before.length);
    }
    return out.trim();
  }
  const splitReport = text => text.split(/\s*;\s*|\s+(?:a|ani|ale|avsak|jen|pak|zatimco|takze|i kdyz)\s+/)
    .map(part => part.replace(/^(?:a|ani|ale|avsak|jen|pak|zatimco|takze|i kdyz)\s+/, '')).filter(Boolean);
  // Spoken reports often have no punctuation at all. A new sentence starts where, after a complete
  // statement (a vehicle and what it does), another vehicle or another danger verb follows, or where
  // a statement is followed by a new time ("včera … dnes …").
  const timeShift = /\b(?:dnes|dneska|ted|nyni|vcera|predevcirem|loni)\b/g;
  const vehiclePhrase = /\b(?:(?:z |ze |u |v )?(?:moje|meho|mem|muj|me|nase|naseho) (?:auto|auta|aute|vuz|vozu|vozidlo)|ja|(?:z |ze )?(?:auto|auta|vuz|vozu|vozidlo|kamion\w*|autobus\w*|nakladak\w*|dodavk\w*|motork\w*) (?:prede mnou|pred nami|za mnou|za nami|vedle (?:meho|naseho)(?: auta| vozu)?|vedle me|vedle mne|vedle nas|v protismeru)|protijedouc\w* (?:auto|vuz|kamion\w*)|sousedov\w* (?:auto|vuz)|(?:jine|cizi|druhe) auto)\b/g;
  const statement = /\b(?:ne)?(?:hori|horelo|kouri|kourilo|dymi|brzdi|sviti|svitila|blika|blikala|jede|stoji|stojim|stojime|smrdi|tece|funguje|funguji|jdou)\b|\b(?:jsem|jsme)\b|\b(?:jde|stoupa|unika|vali se) (?:kour|dym)\b|\b(?:je|jsou) (?:v poradku|ok)\b|\b(?:mam|citim|vidim)\b/;
  const dangerAt = /\b(?:ne)?(?:hori|kouri|dymi|brzdi)\b/g;
  // "mně nefungují brzdy", "mám kouř v kabině", "stojím na parkovišti": the driver's own statement.
  // Not before "mi": it leans on the next verb ("brzdy mi nefungují") and does not open a sentence.
  const personAt = /\b(?:mne|ja|mam|mame|stojim|stojime|jsem|jsme|nefunguj\w*|nejdou)\b/g;
  const ownStatement = /\b(?:mne|mi|ja|mam|mame|stojim|stojime|jsem|jsme|moje|muj|meho|mem|v kabine|v aute|uvnitr)\b/;
  function cutSpoken(piece) {
    const marks = [];
    for (const m of piece.matchAll(timeShift)) marks.push([m.index, 'time']);
    for (const m of piece.matchAll(vehiclePhrase)) marks.push([m.index, 'vehicle']);
    for (const m of piece.matchAll(dangerAt)) marks.push([m.index, 'verb']);
    for (const m of piece.matchAll(personAt)) marks.push([m.index, 'person']);
    marks.sort((a, b) => a[0] - b[0]);
    const out = [];
    let start = 0;
    for (const [at, mark] of marks) {
      if (at <= start) continue;
      const before = piece.slice(start, at).trim();
      // Complete: something happens, and we know to whom (a named vehicle or the driver).
      const complete = statement.test(before) && (before.search(vehiclePhrase) >= 0 || ownStatement.test(before));
      // A verb whose subject stands right before it ("brzdy mi nefungují", "auto nebrzdí") belongs to it.
      const ownSubject = mark !== 'time' && mark !== 'vehicle' &&
        /\b(?:brzd\w*|pedal\w*|motor\w*|auto|vuz|svetl\w*|kol[ao]|dodavk\w*)(?: (?:mi|nam|se|uz|porad|vubec))*$/.test(before);
      const cut = mark === 'time' ? statement.test(before) && before.includes(' ') && !/\b(?:od|uz od|i)$/.test(before)
        : complete && !ownSubject;
      if (cut) { out.push(before); start = at; }
    }
    out.push(piece.slice(start).trim());
    return out.filter(Boolean);
  }
  const segmentReport = text => splitReport(withBreaks(text)).flatMap(cutSpoken);
  // Whether the driver's own car stands or moves now. Only the driver's own statements count
  // ("stojím", "zastavili jsme", "jedu"), not another vehicle ("dodávka zastavila") and not a
  // circumstance of an earlier event ("za jízdy mi selhaly brzdy"). The last such statement wins.
  // The driver speaking in the first person ("stojím", "jedu") is always about the driver's car,
  // even next to another vehicle; a vehicle in the third person ("dodávka stojí") counts only
  // when it is the driver's own ("moje dodávka stojí").
  // "Stojím na brzdě / na pedálu" is what the driver's foot does, not whether the car stands.
  const personalStop = /\b(?:(?:uz )?(?:stojim|stojime)(?! (?:porad |stale |uz |ted |jeste )?(?:na|nad) (?:brzd\w*|brzdov\w*|pedal\w*|plyn\w*|spojc\w*|spojk\w*))|(?:jsem|jsme) (?:uz )?(?:zastavil\w*|odstavil\w*|zaparkoval\w*|zastaven\w*|odstaven\w*|zaparkovan\w*)|(?:zastavil\w*|odstavil\w*|zaparkoval\w*) (?:jsem|jsme)|(?:uz )?(?:nejsem|nejsme) v pohybu|(?:uz )?(?:nejedu|nejedeme)|stojime na miste|i am standing|we are standing|i have stopped|we have stopped|ich stehe|wir stehen|ich habe angehalten)\b/;
  // Moving: also a denied stop ("ještě jsem nezastavil", "nejsem ještě zastavený") and "still moving" –
  // always in the first person, so that "kamion nezastavil" or "auto zpomaluje" says nothing about the driver's car.
  const personalMove = /\b(?:jedu|jedeme|zase jedu|porad jedu|stale jedu|jeste jedu|(?:jsem|jsme) (?:jeste |porad |stale )?v pohybu|(?:jeste |porad |stale )?(?:se )?(?:pohybuji|pohybuju|pohybujeme)|(?:pohybuji|pohybuju|pohybujeme) se|(?:zpomaluji|zpomaluju|zpomalujeme)|(?:jsem|jsme) (?:jeste )?nezastavil\w*|nezastavil\w* (?:jsem|jsme)|(?:nejsem|nejsme) (?:jeste |uz )?zastaven\w*|(?:jeste )?(?:nestojim|nestojime)|(?:jsem|jsme) se (?:znovu |zase |opet )?rozjel\w*|rozjel\w* (?:jsem|jsme)(?: se)?|(?:se )?(?:znovu |zase |opet )?(?:rozjizdim|rozjizdime)(?: se)?|i am driving|we are driving|ich fahre|wir fahren)\b/;
  // A vehicle in the third person counts only as the driver's own: "moje dodávka stojí", "auto mi stojí".
  const vehicleStop = /\b(?:(?:moje|muj|nase|nas|me) (?:auto|vuz|vozidlo|dodavk\w*|kamion\w*|autobus\w*|nakladak\w*|nakladni auto|motork\w*|tahac\w*|karavan\w*|obytak\w*) (?:mi |nam )?(?:uz )?(?:stoji|zastavil\w*|nejede|se (?:mi )?(?:uz )?nehybe|neni v pohybu)|(?:auto|vuz|vozidlo|dodavk\w*|kamion\w*|autobus\w*|nakladak\w*|nakladni auto|motork\w*|tahac\w*|karavan\w*|obytak\w*) (?:mi|nam) (?:uz )?(?:stoji|zastavil\w*|nejede|se nehybe))\b/;
  const vehicleMove = /\b(?:(?:moje|muj|nase|nas|me) (?:auto|vuz|vozidlo|dodavk\w*|kamion\w*|autobus\w*|nakladak\w*|nakladni auto|motork\w*|tahac\w*|karavan\w*|obytak\w*) (?:mi )?(?:jeste |porad |stale |zase )?(?:jede|se (?:jeste |porad )?pohybuje|nezastavil\w*|nestoji)|(?:auto|vuz|vozidlo|dodavk\w*|kamion\w*|autobus\w*|nakladak\w*|nakladni auto|motork\w*|tahac\w*|karavan\w*|obytak\w*) (?:mi|nam) (?:jeste |porad |stale |zase )?(?:jede|nezastavil\w*|nestoji))\b/;
  function ownCarStanding(text) {
    let state;
    for (const part of segmentReport(text)) {
      const foreign = isOtherVehicle(part) || /\b(?:jemu|mu|jim|jeho|jeji|jejich|tomu|dodavka|kamion\w*|autobus\w*|nakladak\w*)\b/.test(part) && !/\b(?:moje|muj|meho|mi|nase|nas|naseho)\b/.test(part);
      const stop = Math.max(part.search(personalStop), foreign ? -1 : part.search(vehicleStop));
      const move = Math.max(part.search(personalMove), foreign ? -1 : part.search(vehicleMove));
      if (stop >= 0 || move >= 0) state = stop > move;
    }
    return state;
  }
  // English and German reports have no Czech verb forms: explicit "parked/stopped" or "driving"
  // statements decide; the last one wins, as in Czech.
  function ownStateAny(text) {
    const czechState = ownCarStanding(text);
    if (czechState !== undefined) return czechState;
    const stop = text.search(/\b(?:safely parked|(?:i am|i m|we are|we re) (?:already )?(?:parked|stopped|standing still|stationary)|i (?:have |ve )?(?:already )?(?:stopped|pulled over)|(?:sicher )?geparkt|(?:ich stehe|wir stehen)(?! (?:voll )?auf (?:der |die |dem )?(?:bremse|gas|kupplung))|(?:ich habe|wir haben) (?:schon )?angehalten|(?:ich bin|wir sind) (?:schon )?stehen geblieben)\b/);
    const move = text.search(/\b(?:(?:i am|i m|we are|we re) (?:still )?(?:driving|moving)|still moving|(?:ich fahre|wir fahren)|(?:bin|sind) noch in fahrt)\b/);
    if (stop < 0 && move < 0) return;
    return stop > move;
  }
  // Recent or ongoing ("since yesterday", "a moment ago") still counts as now.
  const pastReport = /\b(?:vcera|predevcirem|loni|minul\w*|v minulosti|pred (?:tydnem|mesicem|rokem|\w+ dny|\w+ tydny|\w+ mesici|\w+ lety)|cit(?:il|ila|ili)|smrdel\w*|zapachal\w*|kouril\w*|hore(?:l|la|lo|li)|dymil\w*|svitil\w*|blikal\w*)\b/;
  const presentReport = /\b(?:dnes|ted|nyni|prave|zrovna|porad|stale|zase|znovu|momentalne|aktualne)\b/;
  const isPastReport = p => { const t = p.replace(/\bod (?:vcera|predevcirem|loni|minul\w* \w+)\b/g, ' '); return pastReport.test(t) && !presentReport.test(t); };
  // Only positive evidence of another vehicle counts: where it is relative to the driver, or that
  // it belongs to someone else. A place (hard shoulder) or a vehicle type (lorry, bus) is not
  // evidence: the driver may be standing there or driving one.
  const otherVehicle = /\b(?:prede mnou|pred nami|za mnou|za nami|vedle (?:meho|naseho)(?: auta| vozu)?|vedle me|vedle mne|vedle nas|protijedouc\w*|v protismeru|hori trava|hori les|v poli|z komina|jine auto|jiny vuz|jineho auta|jinem aute|cizi auto|druhe auto|sousedov\w*|soused\w* (?:ma|maji|mel\w*))\b/g;
  // Smoke seen by the road but not from a car (grass, a field) is not the driver's car either.
  const roadsideSource = /\b(?:u silnice|vedle silnice|u cesty|podel silnice|z pole|z lesa|v lese)\b/;
  // A named source that is not a vehicle (a house, a chimney, a field, a bin…) settles whose smoke it is.
  const namedNonVehicle = /\b(?:z domu|z domku|z budov\w*|z chalup\w*|z chat\w*|z komin\w*|z lesa|z pole|z travy|z trav\w*|z kontejner\w*|z popelnic\w*|ze skladk\w*|z ohnist\w*|z ohne|z tovarn\w*|z haly|ze stodol\w*|ze strechy)\b/;
  const carPart = /\b(?:aut\w*|vuz|vozu|vozidl\w*|kamion\w*|autobus\w*|nakladak\w*|dodavk\w*|motork\w*|tahac\w*|traktor\w*|karavan\w*|obytn\w*|motor\w*|kapot\w*|kabin\w*|palubn\w*|kol[aoe]?|kufr\w*|baterie)\b/;
  // The driver says the vehicle is theirs: a place by the road then proves nothing about the source.
  const driverOfIt = /\b(?:ridim|ridime|jsem (?:jeho |jejich )?ridic\w*|ridic\w* jsem|sedim za volantem|sedime za volantem|za volantem)\b/;
  // A first-person verb ("vidím", "stojím") says where the driver is, not whose car it is.
  const ownVehicle = /\b(?:z meho|meho|moje|muj|me auto|me|mne|mi|nam|nase|nas vuz|ja mam|ja)\b/;
  const isOtherVehicle = p => p.search(otherVehicle) >= 0 && !ownVehicle.test(p.replace(otherVehicle, ' ')) ||
    roadsideSource.test(p) && !carPart.test(p) && !ownVehicle.test(p) || namedNonVehicle.test(p) && !carPart.test(p);
  const dangerVerb = /\b(?:kour\w*|dym\w*|kouri|dymi|hori|horet|plamen\w*|pozar\w*|ohen)\b/;
  const deniedDanger = /\b(?:nevidim|neni videt|zadn\w*|bez|nekouri|nedymi|nehori|neni pravda|nerikam|netvrdim|nepravda|nemam|neni to (?:kour|ohen|pozar))\b|\b(?:kour|dym) (?:uz )?(?:nejde|neni|ustal|prestal)\b/;

  function criticalDrivingWarning(input, make, ownNow = false) {
    const lang = document.documentElement.lang.slice(0, 2);
    // Keep an unrelated red object, a denied warning, workshop work and a separate symptom distinct.
    // Normalise the named oil-can symbol before stripping denied warnings.
    // These words alone do not describe an oil pressure warning without a red colour.
    const warningInput = input.replace(/\b(?:ol|oel)k(?:a|ae)nnchen\b/g, 'olkanne')
      // Couple the colour to the named lamp or its lighting verb. A nearby
      // yellow level warning or an unrelated red object must not match.
      .replace(/\b(?:(?:blika|sviti) (?:mi )?(?:olej|mazani) cervene|(?:olej|mazani) (?:mi )?(?:blika|sviti) cervene|cervene (?:mi )?(?:blika|sviti) (?:mi )?mazani)\b/g, 'cervena olejnicka')
      .replace(/\b(?:(?:blika|sviti) (?:mi )?(?:kontrolka (?:mazani|(?:tlaku )?oleje)|olejnicka) cervene|(?:kontrolka (?:mazani|(?:tlaku )?oleje)|olejnicka) (?:(?:mi )?(?:blika|sviti) cervene|je cervena)|cervene (?:mi )?(?:blika|sviti) (?:mi )?(?:kontrolka (?:mazani|(?:tlaku )?oleje)|olejnicka))\b/g, 'cervena olejnicka')
      .replace(/\b(?:engine )?oil (?:pressure )?(?:light|lamp|can|warning) (?:flashes|blinks|glows|is (?:flashing|blinking|glowing)) red\b/g, 'red oil can')
      .replace(/\b(?:oe|o)l(?:druckleuchte|kanne|lampe) (?:blinkt|leuchtet) (?:(?:nach dem warmfahren|bei warmem motor) )?rot\b/g, 'rote olkanne')
      .replace(/\boilcan\b/g, 'oil can').replace(/\b(cerven\w*) konvick\w*(?: s kapk\w*)?\b/g, '$1 olejnicka').replace(/\bkonvick\w* (?:s olejem|oleje)\b/g, 'olejnicka')
      .replace(/\b(?:ol|oel)kanne (?:leuchtet |blinkt |ist )?rot\b/g, 'rote olkanne')
      .replace(/\boil can (?:is )?(?:(?:flashing|glowing|lit) )?red\b/g, 'red oil can');
    const fragments = warningInput.split(/\b(?:ale|av[cs]ak|zato|but|however|aber|jedoch|sondern)\b/);
    const denied = /\b(?:no|without|neither|kein(?:e|en|er)?|ohne|zadn[aeouy]|bez|nesviti(?: mi)?(?: zadn[aeouy])?|neblika(?: mi)?|isn t|is not|not|neni(?: to)?|neni to|nicht)\s+(?:(?:a|the|eine?|ein|mi|zadn[aeouy])\s+)?(?:red|rot(?:e|er|es|en)?|cerven\w*)\b(?:\s+(?:engine|oil|pressure|coolant|cooling|temperature|brake|system|warn\w*|light|signal|symbol|lampe|kontrolk\w*|vystrah\w*|olej\w*|mazani|tlak\w*|brzd\w*|chlad\w*|teplom\w*|oel\w*|ol\w*|kuehl\w*|kuhl\w*|brems\w*)){0,6}|\b(?:motor se neprehriva|engine (?:is not|isn t) overheating|motor (?:ist )?nicht (?:(?:u|ue)berhitzt|zu hei(?:ss|ß)))\b/g;
    let removed = false;
    const deniedAfter = /\b(?:red|rot(?:e|en|es|er)?|cerven\w*)\s+(?:(?:warning|light|engine|oil(?: can)?|pressure|coolant|cooling|temperature|brake|system|warn\w*|leucht\w*|kontrolk\w*|vystrah\w*|olej\w*|mazani|tlak\w*|brzd\w*|chlad\w*|oel\w*|ol\w*|kuehl\w*|kuhl\w*|brems\w*)\s+){1,6}(?:is (?:not on|not lit|not flashing|off)|isn t (?:on|lit|flashing)|does not (?:light up|come on)|leuchtet nicht|blinkt nicht|ist aus|nesviti|neblika)\b/g;
    // Strip only the observation that the driver explicitly denied. A separate
    // warning or brake loss, even alongside the same DTC, must still be checked.
    const normalOil = /\b(?:tlak (?:motoroveho )?oleje (?:je |mam )?(?:v poradku|normalni|v norme)|(?:nemam|neni) nizky tlak (?:motoroveho )?oleje|(?:no|without) low (?:engine )?oil pressure|(?:engine )?oil pressure (?:is )?(?:normal|ok|fine|not low)|(?:kein(?:en)?|ohne) niedrig\w* (?:oe|o)ldruck|(?:oe|o)ldruck (?:ist )?(?:in ordnung|normal|nicht (?:zu )?niedrig))\b/g;
    const startLamp = /\b(?:(?:(?:pred startem|pri zapnuti zapalovani) )?(?:(?:sviti|svitila) (?:mi )?)?cerven\w* (?:kontrolk[au] (?:tlaku )?oleje|olejnick[au]) (?:(?:pred startem|pri zapnuti zapalovani) )?(?:a )?(?:po (?:startu|nastartovani) (?:hned )?(?:zhasla|zhasne)|(?:zhasla|zhasne) (?:hned )?po (?:startu|nastartovani))|red oil (?:can|light|pressure (?:light|warning)) (?:is on |lights up )?(?:(?:with (?:the )?ignition on|before starting) (?:and |then )?)?(?:goes|went) out (?:immediately |right away )?(?:after (?:starting|startup)|when (?:the engine |it )?starts)|rot\w* (?:oel|ol)(?:kanne|druckleuchte|lampe) (?:geht|ging) (?:direkt |sofort )?nach dem (?:motor)?start (?:sofort |direkt )?aus)\b/g;
    const deniedHeat = /\b(?:(?:(?:kour|dym|(?:bila )?para) (?:zpod kapoty|z motoru|v kabine) (?:(?:mi |uz )?(?:nejde|neunika|nestoupa|neni)))|(?:zadn[ay]|bez) (?:bil[ayeou] )?(?:par[ay]|kour[eu]?|dymu?) (?:zpod kapoty|z motoru)|(?:zpod kapoty|z motoru) (?:(?:mi|uz) )?(?:nejde|neunika|nestoupa) (?:(?:bila )?para|kour|dym)|(?:no|without) (?:steam|smoke) (?:from )?(?:under (?:the |my )?(?:hood|bonnet)|(?:the )?engine bay)|kein(?:en)? (?:dampf|rauch) (?:aus dem motorraum|(?:von )?unter der motorhaube)|(?:kuhl|kuehl)(?:mittel|wasser) kocht nicht)\b/g;
    // A denied flame is distinct from confirmed smoke or visible flames.
    const deniedFlame = /\b(?:(?:nevidim|nejsou(?: videt)?|zadne) (?:zadne )?plameny|(?:no|without) (?:visible )?flames|(?:cannot|can t|don t|do not) see (?:any )?flames|(?:sehe|sehen) keine flammen|keine (?:sichtbaren )?flammen)\b/g;
    const deniedWheel = /\b(?:(?:no|without|not(?: even)?) (?:(?:a|one|a single|any) )?(?:(?:very|unusually|extremely) )?hot (?:(?:front|rear|left|right) ){0,2}wheel|(?:nemam|bez|zadne) (?:jedno )?hork\w* kolo|(?:kein|ohne) (?:ein )?hei(?:ss|ß)es rad)\b/g;
    // Remove only the denied smoke observation. Do not remove a separate
    // confirmed report (even from another part of the same vehicle).
    const deniedSmoke = {
      cs: /\b(?:(?:(?:nevidim|nevidime|nevidel\w*|neni(?: videt)?|zadn\w*|bez)(?: (?:tam|ted|nyni|zadn\w*|viditel\w*|hust\w*|cern\w*)){0,3} (?:kour\w*|dym\w*)(?: (?:zpod kapoty|pod kapotou|(?:z|ze|od) (?:motoru|palubky|palubni desky|pojistek|(?:leveho |praveho )?(?:predniho |zadniho )?kola)|v kabine))?)|(?:(?:zpod kapoty|pod kapotou|(?:z|ze|od) (?:motoru|palubky|palubni desky|pojistek|(?:leveho |praveho )?(?:predniho |zadniho )?kola)|v kabine) )?(?:kour\w*|dym\w*)(?: (?:zpod kapoty|pod kapotou|(?:z|ze|od) (?:motoru|palubky|palubni desky|pojistek|(?:leveho |praveho )?(?:predniho |zadniho )?kola)|v kabine))?(?: (?:tam|mi|ted|nyni)){0,2} (?:nevidim\w*|nevidime|nevidel\w*|neni(?: videt)?|nevidet|nejde|nestoupa|neunika|chybi))\b/g,
      en: /\b(?:(?:(?:no|without)(?: (?:any|visible|thick|black)){0,3}|(?:i |we )?(?:do not|don t|cannot|can t|can not) see(?: any)?) smoke(?: (?:under (?:the |my )?(?:hood|bonnet)|(?:from|behind) (?:behind |under )?(?:the |my )?(?:dashboard|dash|fuse box|engine bay|engine|(?:(?:left|right|front|rear) ){0,2}wheel)|in (?:the |my )?cabin))?|smoke(?: (?:under (?:the |my )?(?:hood|bonnet)|(?:from|behind) (?:behind |under )?(?:the |my )?(?:dashboard|dash|fuse box|engine bay|engine|(?:(?:left|right|front|rear) ){0,2}wheel)|in (?:the |my )?cabin))? (?:(?:is|was) (?:not|no longer) visible|isn t visible|(?:is|was) not (?:coming|rising|pouring)|cannot be seen|can t be seen))\b/g,
      de: /\b(?:(?:(?:ich sehe |wir sehen )?(?:kein\w*|ohne) (?:sichtbar\w* |dicht\w* |schwarz\w* )?rauch)(?: (?:aus|hinter|unter|von|vom) (?:dem |der |den )?(?:armaturenbrett|sicherungskasten|motorraum|motorhaube|(?:(?:linken|rechten) )?(?:vorder|hinter)?rad))?|rauch(?: (?:aus|hinter|unter|von|vom) (?:dem |der |den )?(?:armaturenbrett|sicherungskasten|motorraum|motorhaube|(?:(?:linken|rechten) )?(?:vorder|hinter)?rad))? (?:(?:sehe ich|sehen wir)(?: jetzt)? nicht|ist nicht (?:sichtbar|zu sehen)|kann ich nicht sehen))\b/g
    }[lang];
    let smokeWasDenied = false;
    let oilReportedNormal = false, oilWentOutAtStart = false;
    const removeDenied = () => {removed = true; return ' ';};
    const sections = fragments.map(part => part.replace(/\b(?:bez pokynu stop|zadn[ey] (?:hlaseni|pokyn) stop|no stop (?:message|warning|instruction)|kein(?:e|en)? stop (?:meldung|warnung|hinweis))\b/g, removeDenied).replace(/\b(?:cervena (?:uz )?(?:nesviti|neblika)|(?:the )?red (?:one|light) (?:is not on|isn t on|is off)|(?:die )?rote (?:leuchtet|blinkt) nicht)\b/g, removeDenied).replace(deniedAfter, removeDenied).replace(denied, removeDenied)
      .replace(deniedSmoke, () => {smokeWasDenied = true; return removeDenied();})
      .replace(deniedHeat, removeDenied).replace(deniedFlame, removeDenied).replace(deniedWheel, removeDenied).replace(normalOil, () => {oilReportedNormal = true; return removeDenied();})
      // An earlier driving warning must not be dismissed because it went out on restart.
      .replace(startLamp, phrase => {
        if (/\b(?:za jizdy|pri jizde|behem jizdy|while driving|wahrend der fahrt|unterwegs|znovu|opet|again|wieder)\b/.test(input)) return phrase;
        oilWentOutAtStart = true;
        return removeDenied();
      }).trim()).filter(Boolean);
    const q = sections.join(' ').replace(/\s+/g,' ').trim();
    const texts = {
      cs:{
        sinking:'Bezpečně zastavte a dál nejeďte. Pokud se brzdový pedál propadá k podlaze, zajistěte odtah i bez rozsvícené kontrolky.',
        mat:'Bezpečně zastavte. Za jízdy kobereček neupravujte. Než se znovu rozjedete, ověřte, že je pevně uchycený a nebrání pohybu žádného pedálu.',
        openedDoor:'Bezpečně zastavte. Nepokračujte v jízdě, dokud dveře spolehlivě nedrží v zámku. Pokud je bezpečně nezajistíte, zavolejte asistenci.',
        poorView:'Bezpečně zpomalte a zastavte, jakmile to jde. Pokud přes čelní sklo dobře nevidíte, dál nejeďte. Stěrače a ostřikování kontrolujte až po zastavení.',
        steering:'Držte volant, plynule zpomalte, a jakmile to jde, bezpečně zastavte. Za jízdy nevypínejte zapalování ani pohon. Po zastavení dál nejeďte a volejte asistenci.',
        gas:'Bezpečně zastavte na otevřeném místě, vypněte motor a znovu nestartujte. Všichni vystupte a vzdalte se od vozu. Nekuřte, nepoužívejte otevřený oheň a nemanipulujte s plynovým rozvodem. Při podezření na únik plynu volejte z bezpečného místa 112 a uveďte druh paliva.',
        fuel:'Bezpečně zastavte. Po zastavení vypněte motor a znovu ho nestartujte. Nejeďte dál a zavolejte asistenci. Pokud unikající palivo bezprostředně ohrožuje posádku nebo vůz, vzdalte se, pokud je to bezpečné, a v Česku volejte 112.',
        oil:oilPressureAction(input),
        cool:'Při přehřátí motoru nebo červené výstraze chlazení bezpečně zastavte a dál nejeďte. Pokud displej výslovně nepožaduje ponechat spalovací motor při stání v chodu, vypněte motor. Horkou expanzní nádobku neotvírejte. Uniká-li zpod kapoty pára nebo horká kapalina, kapotu neotvírejte. Při nejasném hlášení volejte asistenci.',
        brake:'Bezpečně zastavte. Pokud brzdy ztrácejí účinek nebo červená výstraha brzd zůstává svítit po uvolnění parkovací brzdy, dál nejeďte a volejte asistenci.',
        clarify:'Jaký symbol právě svítí a co přesně píše displej? Uveďte jeho barvu a zda brzdy fungují jako obvykle.',
        wheel:'Bezpečně zastavte a dál nejeďte. Horkého kola ani brzdy se nedotýkejte. Zavolejte asistenci. Pokud uvidíte kouř nebo plameny, vystupte, vzdalte se od vozu a v Česku volejte 150 nebo 112.',
        chargingFire:'Nedotýkejte se kabelu, konektoru ani nabíjecí stanice. Kabel neodpojujte. Vzdalte se a z bezpečí volejte 150 nebo 112.',
        fire:'Bezpečně zastavte, opusťte vůz se všemi cestujícími a vzdalte se od něj. V Česku volejte 150 nebo 112. Kapotu nezvedejte.',
        burning:'Bezpečně zastavte a vypněte motor. Z bezpečné vzdálenosti se podívejte, zda z vozu nejde kouř. Při kouři, doutnání nebo plamenech všichni vystupte, vzdalte se od vozu a v Česku volejte 150 nebo 112. Kapotu nezvedejte. Bez kouře dál nejeďte, dokud se příčina neověří, a zavolejte asistenci.',
        fireParked:'Všichni se vzdalte od vozu. Stojí-li v garáži nebo jiném uzavřeném prostoru, opusťte i ten. Pokud je to bezpečné, ukončete nabíjení, ale ke kouřícímu vozu se nevracejte. V Česku volejte 150 nebo 112. Kapotu nezvedejte.',
        burningParked:'Vypněte motor nebo zapalování a pokud je to bezpečné, ukončete nabíjení. Z bezpečné vzdálenosti se podívejte, zda z vozu nejde kouř. Při kouři, doutnání nebo plamenech všichni opusťte garáž nebo okolí vozu a v Česku volejte 150 nebo 112. Kapotu nezvedejte. S vozem nejezděte, dokud se příčina neověří.',
        otherFire:'Jde-li kouř nebo oheň z jiného vozidla nebo z okolí silnice, nezastavujte v jeho blízkosti, držte odstup a pokračujte opatrně dál, pokud je to bezpečné. Požár ohlaste z bezpečí na 150 nebo 112.',
        tunnelFire:'Bezpečně zastavte. Pokud to nezdrží únik, zajistěte vozidlo proti pohybu, vypněte motor a zapněte výstražná světla. Všichni okamžitě vystupte a použijte vyznačenou únikovou cestu mimo kouř. Nevracejte se pro věci. Z bezpečného místa volejte 112. Řiďte se pokyny obsluhy tunelu.',
        tunnelFireStanding:'Pokud to nezdrží únik, zajistěte vozidlo proti pohybu, vypněte motor a zapněte výstražná světla. Všichni okamžitě vystupte a použijte vyznačenou únikovou cestu mimo kouř. Nevracejte se pro věci. Z bezpečného místa volejte 112. Řiďte se pokyny obsluhy tunelu.',
        unclearSmoke:'Není-li jisté, zda kouř nejde z vašeho vozu, jednejte, jako by šlo o váš vůz: bezpečně zastavte mimo kouř, opusťte vůz se všemi cestujícími a vzdalte se od vozu i kouře. Z bezpečného místa volejte v Česku 150 nebo 112. Kapotu nezvedejte.',
        otherFireParked:'Hoří-li jiné vozidlo poblíž stojícího auta, všichni se pěšky vzdalte od hořícího vozu a kouře. Z garáže nebo jiného uzavřeného prostoru odejděte ven. Nevracejte se pro věci. Z bezpečného místa volejte v Česku 150 nebo 112.',
        tunnelStop:'Jste v tunelu? Zapněte výstražná světla. Pokud vůz zůstal stát, vypněte motor i nezávislé topení a bez prodlení oznamte zastavení policii nebo dohledu tunelu. Je-li to bezpečné, použijte SOS hlásku. Posádka vystoupí jen na určená místa a do provozu nevstupuje.',
        tyre:'Bezpečně zastavte a zapněte výstražná světla. Dál nejeďte při silných vibracích, změně řízení nebo viditelně poškozené bočnici. Pokud lze bezpečně vystoupit, oblékněte reflexní vestu a přesuňte posádku mimo vozovku, na dálnici za svodidla. V Česku volejte 112 při bezprostředním nebezpečí nebo pokud vůz zůstal v jízdním pruhu a nemůžete bezpečně vystoupit. Kolo neměňte tam, kde to není bezpečné, a zavolejte asistenci.',
        burningTunnel:'Jste v tunelu? Při kouři, doutnání nebo plamenech zastavte, vypněte motor, všichni ihned vystupte a po vyznačené únikové cestě se vzdalte od kouře. Nevracejte se pro věci. Z bezpečí volejte 112. Bez kouře se řiďte pokyny obsluhy tunelu, tunelového rozhlasu a informačních tabulí a zastavte, jakmile to bude bezpečné.'
      },
      en:{
        steering:'Keep hold of the steering wheel, slow down smoothly and try to stop safely. Do not switch off the ignition or drive system while the car is moving. Once stopped, do not drive on. Call roadside assistance.',
        fuel:'Stop safely. Once stopped, switch off the engine and do not restart it. Do not drive on. Call roadside assistance. If the leaking fuel poses an immediate danger, move everyone away if it is safe to do so and call 112 in Czechia.',
        oil:'Stop safely and switch off the engine. Do not restart it or drive on. Call roadside assistance and arrange recovery. A normal oil level does not rule out low oil pressure.',
        cool:'If the engine is overheating or the red coolant warning is on, stop safely and do not drive on. Switch off the combustion engine unless the display explicitly tells you to leave it running while stationary. Never open a hot expansion tank. Do not lift the bonnet while steam or hot coolant is escaping. Call roadside assistance if the message is unclear.',
        brake:'Stop safely. If braking is impaired, or the red brake warning stays on after the parking brake is released, do not drive on. Call roadside assistance.',
        clarify:'Which symbol is lit now, and what is the exact message on the display? Include its colour and whether the brakes work normally.',
        wheel:'Stop safely and do not drive on. Do not touch the hot wheel or brake. Call roadside assistance. If you see smoke or flames, get everyone out, move away and call 150 or 112 in Czechia.',
        fire:'Stop safely, get everyone out of the vehicle and move away. In Czechia call 150 or 112. Do not lift the bonnet.',
        burning:'Stop safely and switch off the engine. From a safe distance, check for smoke. If there is smoke, smouldering or flames, get everyone out, move away and call 150 or 112 in Czechia. Do not lift the bonnet. Without smoke, do not drive on until the cause is checked; call roadside assistance.',
        fireParked:'Everyone should move away from the vehicle. If it is in a garage or another enclosed space, leave that too. If it is safe, stop charging, but do not go back to a smoking vehicle. In Czechia call 150 or 112. Do not lift the bonnet.',
        burningParked:'Switch off the engine or ignition and, if it is safe, stop charging. From a safe distance, check for smoke. If there is smoke, smouldering or flames, everyone should leave the garage or the area around the vehicle; in Czechia call 150 or 112. Do not lift the bonnet. Do not drive until the cause is checked.',
        otherFire:'If smoke or fire comes from another vehicle or from beside the road, do not stop near it, keep your distance and drive on carefully if it is safe. Report the fire from a safe place on 150 or 112.',
        tunnelFire:'Stop safely. If it does not delay your escape, secure the vehicle against rolling, switch off the engine and switch on the hazard lights. Everyone gets out immediately and uses the marked escape route away from the smoke. Do not go back for belongings. Call 112 from a safe place. Follow tunnel staff instructions.',
        tunnelFireStanding:'If it does not delay your escape, secure the vehicle against rolling, switch off the engine and switch on the hazard lights. Everyone gets out immediately and uses the marked escape route away from the smoke. Do not go back for belongings. Call 112 from a safe place. Follow tunnel staff instructions.',
        unclearSmoke:'If you are not sure the smoke is not coming from your own vehicle, act as if it were: stop safely away from the smoke, get everyone out and move away from the vehicle and the smoke. From a safe place call 150 or 112 in the Czech Republic. Do not open the bonnet.',
        otherFireParked:'If another vehicle is on fire near your parked car, everyone should move away from the burning vehicle and the smoke on foot. Leave a garage or other enclosed space. Do not go back for belongings. From a safe place call 150 or 112 in the Czech Republic.',
        tunnelStop:'In a tunnel? Switch on the hazard lights. If the vehicle has stopped, switch off the engine and any parking heater and report the stop to the police or tunnel control without delay. Use the SOS point if it is safe. Passengers get out only to the designated places and do not enter traffic.',
        tyre:'Stop safely and switch on the hazard lights. Do not drive on with strong vibration, changed steering or a visibly damaged sidewall. If you can get out safely, put on a high-visibility vest and move everyone off the road, behind the barrier on a motorway. In Czechia call 112 if there is immediate danger or the car is stuck in a traffic lane and you cannot get out safely. Do not change the wheel where it is unsafe; call roadside assistance.',
        burningTunnel:'In a tunnel? If there is smoke, smouldering or flames, stop, switch off the engine, get everyone out immediately and follow the marked escape route away from the smoke. Do not go back for belongings. Call 112 from a safe place. Without smoke, follow the instructions of the tunnel operator, tunnel radio and signs, and stop as soon as it is safe.'
      },
      de:{
        steering:'Halten Sie das Lenkrad fest, verringern Sie gleichmäßig die Geschwindigkeit und versuchen Sie, sicher anzuhalten. Schalten Sie die Zündung oder den Antrieb während der Fahrt nicht aus. Fahren Sie nach dem Anhalten nicht weiter und rufen Sie die Pannenhilfe.',
        fuel:'Sicher anhalten. Stellen Sie den Motor im Stand ab und starten Sie ihn nicht erneut. Fahren Sie nicht weiter und rufen Sie die Pannenhilfe. Bei unmittelbarer Gefahr durch austretenden Kraftstoff bringen Sie alle Insassen auf Abstand, sofern dies sicher möglich ist, und wählen Sie in Tschechien 112.',
        oil:'Sicher anhalten und den Motor abstellen. Nicht erneut starten und nicht weiterfahren. Rufen Sie die Pannenhilfe und lassen Sie das Fahrzeug abschleppen. Auch bei richtigem Ölstand kann der Öldruck zu niedrig sein.',
        cool:'Bei überhitztem Motor oder roter Kühlmittelwarnung sicher anhalten und nicht weiterfahren. Verbrennungsmotor abstellen, sofern die Anzeige nicht ausdrücklich verlangt, den Motor im Stand laufen zu lassen. Den heißen Ausgleichsbehälter nicht öffnen. Solange Dampf oder heißes Kühlmittel austritt, die Motorhaube nicht öffnen. Bei unklarer Meldung Pannenhilfe rufen.',
        brake:'Sicher anhalten. Ist die Bremswirkung beeinträchtigt oder leuchtet die rote Bremswarnung bei gelöster Parkbremse weiter, nicht weiterfahren und die Pannenhilfe rufen.',
        clarify:'Welches Symbol leuchtet gerade und wie lautet die genaue Meldung im Display? Nennen Sie die Farbe und ob die Bremsen normal funktionieren.',
        wheel:'Sicher anhalten und nicht weiterfahren. Das heiße Rad und die Bremse nicht berühren. Pannenhilfe rufen. Bei Rauch oder Flammen aussteigen, Abstand halten und in Tschechien 150 oder 112 rufen.',
        fire:'Sicher anhalten. Alle Personen sollen aussteigen und sich vom Fahrzeug entfernen. In Tschechien 150 oder 112 anrufen. Die Motorhaube nicht öffnen.',
        burning:'Sicher anhalten und den Motor abstellen. Aus sicherem Abstand prüfen, ob Rauch austritt. Bei Rauch, Glimmen oder Flammen alle aussteigen lassen, Abstand halten und in Tschechien 150 oder 112 anrufen. Die Motorhaube nicht öffnen. Ohne Rauch nicht weiterfahren, bis die Ursache geklärt ist, und die Pannenhilfe rufen.',
        fireParked:'Alle sollen sich vom Fahrzeug entfernen. Steht es in einer Garage oder einem anderen geschlossenen Raum, auch diesen verlassen. Wenn es sicher ist, das Laden beenden, aber nicht zu einem rauchenden Fahrzeug zurückkehren. In Tschechien 150 oder 112 anrufen. Die Motorhaube nicht öffnen.',
        burningParked:'Motor oder Zündung ausschalten und, wenn es sicher ist, das Laden beenden. Aus sicherem Abstand prüfen, ob Rauch austritt. Bei Rauch, Glimmen oder Flammen sollen alle die Garage oder die Umgebung des Fahrzeugs verlassen; in Tschechien 150 oder 112 anrufen. Die Motorhaube nicht öffnen. Nicht fahren, bis die Ursache geklärt ist.',
        otherFire:'Kommen Rauch oder Feuer von einem anderen Fahrzeug oder vom Straßenrand, nicht in der Nähe anhalten, Abstand halten und vorsichtig weiterfahren, wenn es sicher ist. Den Brand aus sicherer Entfernung unter 150 oder 112 melden.',
        tunnelFire:'Sicher anhalten. Wenn es die Flucht nicht verzögert, das Fahrzeug gegen Wegrollen sichern, den Motor abstellen und die Warnblinkanlage einschalten. Alle steigen sofort aus und nutzen den markierten Fluchtweg weg vom Rauch. Nicht für Gegenstände zurückgehen. Aus sicherer Entfernung 112 anrufen. Anweisungen der Tunnelleitstelle beachten.',
        tunnelFireStanding:'Wenn es die Flucht nicht verzögert, das Fahrzeug gegen Wegrollen sichern, den Motor abstellen und die Warnblinkanlage einschalten. Alle steigen sofort aus und nutzen den markierten Fluchtweg weg vom Rauch. Nicht für Gegenstände zurückgehen. Aus sicherer Entfernung 112 anrufen. Anweisungen der Tunnelleitstelle beachten.',
        unclearSmoke:'Ist nicht sicher, dass der Rauch nicht von Ihrem Fahrzeug kommt, so handeln, als käme er von Ihrem: abseits des Rauchs sicher anhalten, alle aussteigen lassen und Abstand zu Fahrzeug und Rauch halten. Aus sicherer Entfernung in Tschechien 150 oder 112 anrufen. Die Motorhaube nicht öffnen.',
        otherFireParked:'Brennt ein anderes Fahrzeug neben Ihrem abgestellten Auto, sollen sich alle zu Fuß vom brennenden Fahrzeug und vom Rauch entfernen. Eine Garage oder einen anderen geschlossenen Raum verlassen. Nicht für Gegenstände zurückgehen. Aus sicherer Entfernung in Tschechien 150 oder 112 anrufen.',
        tunnelStop:'Im Tunnel? Warnblinkanlage einschalten. Wenn das Fahrzeug steht, Motor und Standheizung ausschalten und den Halt unverzüglich der Polizei oder der Tunnelüberwachung melden. Wenn es sicher ist, die Notrufnische benutzen. Mitfahrende steigen nur an den vorgesehenen Stellen aus und betreten nicht die Fahrbahn.',
        tyre:'Sicher anhalten und die Warnblinkanlage einschalten. Bei starken Vibrationen, verändertem Lenkverhalten oder sichtbar beschädigter Reifenflanke nicht weiterfahren. Wenn Sie sicher aussteigen können, Warnweste anziehen und alle Insassen von der Fahrbahn bringen, auf der Autobahn hinter die Leitplanke. In Tschechien bei unmittelbarer Gefahr oder wenn das Fahrzeug im Fahrstreifen steht und Sie nicht sicher aussteigen können, 112 anrufen. Das Rad nicht an unsicherer Stelle wechseln; Pannenhilfe rufen.',
        burningTunnel:'Im Tunnel? Bei Rauch, Glimmen oder Flammen anhalten, Motor abstellen, alle sofort aussteigen lassen und über den markierten Fluchtweg vom Rauch weggehen. Nicht für Gegenstände zurückkehren. Aus sicherer Entfernung 112 anrufen. Ohne Rauch den Anweisungen des Tunnelbetreibers, des Tunnelfunks und der Anzeigen folgen und anhalten, sobald es sicher ist.'
      }
    }[lang];
    const slugs = {burning:'kour-nebo-pozar-auta/#article-now',burningTunnel:'porucha-nehoda-pozar-v-tunelu/#article-now',tyre:'defekt-pneumatiky/#article-now',fireParked:'kour-nebo-pozar-auta/#article-now',burningParked:'kour-nebo-pozar-auta/#article-now',otherFire:'kour-nebo-pozar-auta/#article-now',otherFireParked:'kour-nebo-pozar-auta/#article-now',unclearSmoke:'kour-nebo-pozar-auta/#article-now',tunnelFire:'porucha-nehoda-pozar-v-tunelu/#article-now',tunnelFireStanding:'porucha-nehoda-pozar-v-tunelu/#article-now',tunnelStop:'porucha-nehoda-pozar-v-tunelu/#article-detail-1',gas:'cng-spatne-startuje-nebo-cuka/#article-now',sinking:'brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action',mat:'autokoberec-u-pedalu/#article-now',openedDoor:'dvere-nejdou-bezpecne-zavrit/#article-now',poorView:'sterace-prestaly-stirat/#article-now',steering:'volant-za-jizdy-ztezkne/#article-now',fuel:'louze-pod-autem/#article-now',oil:'cervena-vystraha-tlaku-oleje/#article-now',cool:'motor-se-prehriva/#article-now',brake:'brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action',fire:'kour-nebo-pozar-auta/#article-now',chargingFire:'elektromobil-nenabiji/#article-locked-plug',wheel:'jedno-kolo-je-nezvykle-horke/#article-action'};
    function urgent(kind) {
      if (lang==='cs' && kind==='fire' && /\btunel\w*/.test(q) && tunnelNow(q)) kind=ownCarStanding(input) ? 'tunnelFireStanding' : 'tunnelFire';
      // A parked or charging car in a garage needs the people out, not a stop on the road.
      if (kind==='fire' && lang==='cs' && /\b(?:v garazi|garaz\w*|na parkovisti|zaparkovan\w*|doma|pri nabijeni|nabiji se)\b/.test(q) && !/\b(?:za jizdy|jedu|jedeme|na dalnici|na silnici)\b/.test(q)) kind='fireParked';
      const [slug, anchor] = slugs[kind].split('#');
      const path = '../rady-pro-ridice/' + slug;
      const link = source.querySelector('a[href^="'+path+'"][href$="#'+anchor+'"]:not([aria-label])') ||
        source.querySelector('a[href^="'+path+'"]:not([aria-label])') || stopHelp;
      const items = link ? [{...fromAnchor(link,make), href:guideHref(path+'#'+anchor,make)}] : [];
      if (lang === 'cs' && kind === 'oil') items.push(roadsideHelp());
      return {query:q,result:{message:texts[kind], noIntake:true, drivingAdvice:true, otherVehicle:kind==='otherFire' || kind==='otherFireParked', emergency:kind==='fire' || kind==='chargingFire' || kind==='fuel' || kind==='gas' || kind==='wheel' || kind==='burning' || kind==='burningTunnel' || kind==='tyre' || kind==='fireParked' || kind==='burningParked' || kind==='otherFire' || kind==='otherFireParked' || kind==='unclearSmoke' || kind==='tunnelFire' || kind==='tunnelFireStanding' || kind==='tunnelStop', items}};
    }
    const clauses = sections.map(part => part.replace(/ß/g,'ss')
      .replace(/\bcer ven(\w*)\b/g,'cerven$1').replace(/\b(?:olej nick\w*|olejnik[auy]|olejnika)\b/g,'olejnicka')
      .replace(/\b(?:voleje|v oleje)\b/g,'oleje').replace(/\bteplo mer\b/g,'teplomer').replace(/\bne brzdi\b/g,'nebrzdi')
      .replace(/\boy l pressure\b/g,'oil pressure').replace(/\boil presure\b/g,'oil pressure').replace(/\bcoolent\b/g,'coolant')
      .replace(/\bred break (?=(?:system )?(?:warning|light))\b/g,'red brake ')
      .replace(/\boe?l druck\b/g,'oldruck').replace(/\bku(?:e)?hl mittel\b/g,'kuhlmittel').replace(/\bbrems warnung\b/g,'bremswarnung').replace(/\b(kuhlmittel|kuhlwasser|motortemperatur) (warnung|warnleuchte|warnlampe)\b/g,'$1$2'));
    // Judge only what happens now to the driver's own car. Past events and smoke or fire from another
    // vehicle or the roadside are set aside first; the rest is judged on its own. Another vehicle's
    // fire is answered only when the driver's own car shows no danger.
    if (lang === 'cs' && !ownNow) {
      let last = {verb:'', negated:false, other:false};
      const kind = segmentReport(input).map(p => {
        const verb = (p.match(/\b(?:ne)?(?:hori|kouri|dymi)\b/) || [''])[0];
        let other = isOtherVehicle(p);
        const own = !other && (ownVehicle.test(p) || /\b(?:moje|muj|meho|mem)\b/.test(p));
        // "…, kouří se" without a new subject continues the vehicle just named.
        // Smoke the driver has or smells in the cabin is always the driver's own.
        if (!other && !own && dangerVerb.test(p) && last.other && !/\b(?:mam|mame|citim|citime|v kabine|v aute|uvnitr|v interieru)\b/.test(p)) other = true;
        // "Nehoří moje auto, ale auto přede mnou" / "Nehoří auto přede mnou, ale moje":
        // a vehicle named without its own verb takes over the verb of the previous statement.
        let text = p, elliptic = false;
        // Only a bare vehicle ("…, ale moje", "…, ale z kamionu vedle mě") takes over the verb;
        // a part with a verb of its own ("…, jen mi nejde topení") says something else.
        const bare = !p.replace(vehiclePhrase, ' ').replace(otherVehicle, ' ')
          .replace(/\b(?:taky|tez|take|rovnez|ano|i|zato|naopak|moje|muj|meho|mem|z|ze|u|kamion\w*|autobus\w*|nakladak\w*|dodavk\w*|auto|auta|vuz|vozu)\b/g, ' ').trim();
        if (!verb && !dangerVerb.test(p) && last.verb && (other || own) && bare &&
            (last.negated || /\b(?:taky|tez|take|rovnez|ano|i)\b/.test(p))) {
          elliptic = true;
          text = last.verb.replace(/^ne/, '') + ' ' + p + (/\b(?:auto|auta|vuz|vozu)\b/.test(p) ? '' : ' auto');
        }
        if (verb) last = {verb, negated:verb.startsWith('ne'), other};
        else if (dangerVerb.test(p)) last = {verb:'', negated:false, other};
        return {p:text, past:isPastReport(p), other, danger:other && !deniedDanger.test(text) && (dangerVerb.test(text) || elliptic), elliptic};
      });
      // A roadside place alone is no proof of another vehicle when the driver says they are driving it.
      if (driverOfIt.test(input)) kind.forEach(k => { if (k.other && k.p.search(otherVehicle) < 0 && !namedNonVehicle.test(k.p)) { k.other = false; k.danger = false; } });
      if (kind.some(k => k.past || k.other || k.elliptic)) {
        const present = kind.filter(k => !k.past && !k.other).map(k => k.p).join(' a ');
        const found = present ? criticalDrivingWarning(present, make, true) : {};
        if (found.result) return {...found, query:q};
        // Smoke or fire that is not clearly someone else's is treated as the driver's own: never
        // offer to drive on when the source is uncertain.
        if (kind.some(k => !k.past && !k.other && dangerVerb.test(k.p) && !deniedDanger.test(k.p) &&
            !/\b(?:z vyfuku|vyfuk\w*|cigaret\w*|ve filmu|v serialu|ve hre|aby|kdyby|co kdyz|obav\w*|zacne|nezacne|muze|hrozi)\b/.test(k.p)))
          return urgent(/\btunel\w*/.test(input) && tunnelNow(input) ? 'burningTunnel' : 'fire');
        if (kind.some(k => k.danger && !k.past)) {
          // On the road: keep away and drive on. Standing, parked or in a garage: leave on foot.
          const standing = /\b(?:garaz\w*|podzemn\w*|parkovac\w* dom\w*|parkovaci dum|kryt\w* parkovist\w*|na parkovisti|zaparkovan\w*|parkuj\w*|doma|na nabijeni|nabij\w*|stojim|stojime|stoji)\b/.test(input) &&
            !/\b(?:za jizdy|jedu|jedeme|na dalnici|v kolone)\b/.test(input);
          return urgent(/\btunel\w*/.test(input) && tunnelNow(input) ? 'burningTunnel' : standing ? 'otherFireParked' : 'otherFire');
        }
        return {query:removed ? q : input};
      }
    }
    // Bind smoke to its source, so a separate dashboard lamp and exhaust vapour do not imply a fire.
    const dashSmoke = /\b(?:(?:kouri se|kouri|dymi) (?:mi )?(?:z|ze|od) (?:palubni desky|palubky|pojistek)|(?:kour|dym) (?:mi )?(?:(?:jde|stoupa|unika) )?(?:z|ze|od) (?:palubni desky|palubky|pojistek)|(?:z|ze|od) (?:palubni desky|palubky|pojistek) (?:jde|stoupa|unika) (?:husty )?(?:kour|dym)|smoke (?:is )?(?:(?:coming|rising|pouring) )?(?:from|behind) (?:behind |under )?(?:my |the )?(?:dash(?:board)?|fuse box)|rauch (?:kommt |steigt )?(?:aus|hinter|unter) (?:der |dem |den )?(?:armaturenbrett|sicherungskasten))\b/;
    const dashboardReports = clauses;
    if (dashboardReports.some(s => dashSmoke.test(s))) return urgent('fire');
    // A real vehicle fire takes priority over a coolant message to leave the engine idling.
    if (clauses.some(s => /\b(?:vidim plameny|jsou videt plameny|(?:i|we) (?:can )?see flames|(?:ich sehe|wir sehen) flammen)\b/.test(s)) &&
        clauses.some(s => /\b(?:zpod kapoty|pod kapotou|z motoru|motorovem prostoru|v kabine|(?:engine bay|hood|bonnet|cabin)|motorhaube|motorraum|innenraum)\b/.test(s))) return urgent('fire');
    const engineSmoke = /\b(?:z motoru|zpod kapoty) (?:mi )?(?:jde|unika|stoupa|se vali) (?:husty |cerny )?dym\b/;
    if (lang === 'cs' && clauses.some(s => engineSmoke.test(s) && !/\b(?:neni pravda ze|neni to tak ze)\b/.test(s))) return urgent('fire');
    if (lang==='cs' && clauses.some(s=>/^(?:mi )?(?:se )?(?:kouri|dymi)(?: se)? (?:z pod kapoty|zpod kapoty|pod kapotou)$/.test(s))) return urgent('fire');
    const fireReports = (lang==='cs' ? clauses.map(observedCzechFireClause) : clauses).map(s => s.replace(/\b(?:neni pravda ze|neni to tak ze)\b.*$/, '').replace(/\b(?:motor|auto|vuz) (?:mi )?(?:uz )?(?:nehori|nehorel\w*)\b/g, ' ')
      .replace(/\b(?:no|without|not) (?:visible |any |thick )?smoke\b/g,' ')
      .replace(/\b(?:kein\w*|ohne) (?:sichtbaren |dichten )?rauch\b/g,' '));
    // Keep the smoke report adjacent to the battery, even with a crash or fault code in the query.
    const batterySmoke = {
      cs:/\b(?:(?:kouri|dymi|hori) (?:se )?(?:mi )?(?:(?:z|od) )?(?:trakcni |vysokonapetni |12v )?(?:baterie|baterka|baterky|akumulatoru?)|(?:baterie|baterka|akumulator) (?:mi )?(?:kouri|dymi|hori)(?! (?:z vyfuku|z topeni))|(?:z|od) (?:trakcni |vysokonapetni )?(?:baterie|baterky|akumulatoru) (?:jde|stoupa|unika|se vali) (?:husty )?(?:kour|dym)|(?:kour|dym) (?:z|od) (?:trakcni |vysokonapetni )?(?:baterie|baterky|akumulatoru)(?! (?:uz |mi )?(?:nejde|neunika|nestoupa|neni|ustal|prestal|nevidim)))\b/,
      en:/\b(?:battery (?:is )?(?:smoking|on fire|burning)|smoke (?:is )?(?:coming )?from (?:the |my )?(?:ev |traction |high voltage )?battery)\b/,
      de:/\b(?:(?:\w*batterie|\w*akku) (?:raucht|qualmt|brennt)(?! (?:nicht|gar nicht|nicht mehr))|(?:raucht|qualmt|brennt) (?:die |der )?(?:\w*batterie|\w*akku)|rauch (?:kommt )?aus (?:der |dem )?(?:\w*batterie|\w*akku))\b/
    }[lang];
    if (fireReports.some(s => batterySmoke.test(s.replace(/\b(?:bez|zadny|nevidim) (?:kour\w*|dym\w*)\b/g, ' ')))) return urgent('fire');
    if (fireReports.some(s=>/\b(?:(?:zacal\w*|zacina) (?:mi )?horet (?:auto|motor|vuz)|(?:auto|motor|vuz) (?:mi )?(?:zacal\w*|zacina) horet|hori (?:mi )?(?:auto|motor|vuz)|(?:auto|motor) (?:mi )?hori|plameny (?:z|pod)|(?:car|engine|vehicle) (?:is )?on fire|flames (?:under|from)|(?:auto|motor|fahrzeug) brennt(?! (?:gar )?nicht\b)|flammen (?:unter|aus)|kour (?:zpod kapoty|z motoru|v kabine)|(?:od|z) motoru (?:se vali|vyvali se|stoupa|unika) (?:husty |cerny )?kour|(?:zpod kapoty|z motoru) (?:mi )?(?:jde|unika|stoupa|se vali) (?:husty |cerny )?kour|smoke (?:under the (?:hood|bonnet)|from the engine bay|in the cabin)|rauch (?:unter der motorhaube|aus dem motorraum|im innenraum))\b/.test(s))) return urgent('fire');
    if (lang==='cs' && fireReports.some(s => /\b(?:unika|tece|vyteka) z (?:vozu|auta|motoru|nadrze) (?:benzin|nafta|palivo) a (?:zacina|zacalo) horet\b/.test(s) ||
        /\b(?:od|z) kola (?:se kouri|jde (?:kour|dym))\b/.test(s))) return urgent('fire');
    if (lang === 'cs' && fireReports.some(s => /\b(?:auto|vuz|vozidlo|motor) (?:je |bylo ted )?(?:cele |cely )?v plamenech\b/.test(s) &&
        !/\b(?:uz ne\w*|video|film\w*|hr[aeiy]|simulace|cviceni|v minulosti|loni)\b/.test(s))) return urgent('fire');
    if (lang==='cs' && fireReports.some(s => /\b(?:od|z) (?:auta|vozu|vozidla) (?:mi )?(?:(?:se )?(?:jde|vali|vyvali|stoupa|unika)(?: se)? (?:hust\w* |cern\w* |bil\w* )?(?:kour|dym)|se (?:kouri|dymi))\b/.test(s) &&
        !/\b(?:(?:nerikam|netvrdim) ze|(?:kour|dym) z vyfuku|(?:kour|dym) (?:uz )?(?:nejde|neunika|ustal|prestal))\b/.test(s))) return urgent('fire');
    const chargeSource = /\b(?:nabijec\w* (?:kabel|konektor|zasuvk|port|stojan)\w*|kabel (?:od nabijeni|od nabijecky))\b/;
    const chargeSmoke = /\b(?:z|ze|od|u) (?:(?:nabijec\w* )?(?:konektor|kabel|zasuvk|port|stojan)\w*) (?:mi )?(?:(?:jde|unika|stoupa|se vali|vyvali se) (?:hust\w* |cern\w* |bil\w* )?(?:kour|dym)|(?:se )?(?:kouri|dymi)(?: se)?)\b/;
    if (lang === 'cs' && chargeSource.test(q) && fireReports.some(s => chargeSmoke.test(s))) return urgent('chargingFire');
    // Confirmed wheel smoke is an active fire warning even without the word
    // “fire”, and even if the driver denied smoke somewhere else.
    const wheelSmoke = {
      cs: /\b(?:(?:od|z|ze|u) (?:(?:leveho|praveho|predniho|zadniho) ){0,2}kola (?:(?:mi |se )?(?:vali|vyvali|jde|stoupa|unika)(?: se)? (?:hust\w* |cern\w* |bil\w* )?(?:kour|dym)|(?:mi |se )?(?:kouri|dymi)(?: se)?)|(?:kour|dym) (?:(?:mi )?(?:jde|stoupa|unika|se vali) )?(?:od|z|ze|u) (?:(?:leveho|praveho|predniho|zadniho) ){0,2}kola|(?:se )?(?:od|z|ze) (?:(?:leveho|praveho|predniho|zadniho) ){0,2}kola (?:mi )?(?:kouri|dymi)|(?:se (?:mi )?(?:kouri|dymi)|(?:kouri|dymi) se (?:mi )?) (?:od|z|ze) (?:(?:leveho|praveho|predniho|zadniho) ){0,2}kola)\b/,
      en: /\b(?:(?:smoke|smoking) (?:is )?(?:(?:coming|rising|pouring) )?(?:from|off) (?:the |my )?(?:(?:left|right|front|rear) ){0,3}wheel|(?:(?:left|right|front|rear) ){0,3}wheel (?:is |has started )?smoking(?! (?:stopped|has stopped)))\b/,
      de: /\b(?:rauch (?:(?:kommt|steigt|quillt) )?(?:vom|aus dem|von dem) (?:(?:linken|rechten) )?(?:vorder|hinter)?rad|(?:vom|aus dem|von dem) (?:(?:linken|rechten) )?(?:vorder|hinter)?rad (?:kommt|steigt|quillt) (?:dicht\w* |schwarz\w* )?rauch)\b/
    }[lang];
    if (fireReports.some(s => wheelSmoke.test(s))) return urgent('fire');
    // Separate actual smoke at a seat from a heating fault or an explicit denial.
    const seatSmoke = /\b(?:(?:zpod|z|ze|pod) (?:sedack\w*|sedadl\w*|sedak\w*) (?:(?:mi |se )?(?:vali|vyvali|jde|stoupa|unika)(?: se)? (?:hust\w* |cern\w* |bil\w* )?(?:kour|dym)|(?:mi |se )?(?:kouri|dymi)(?: se)?)|(?:kour|dym) (?:(?:mi )?(?:jde|stoupa|unika|se vali) )?(?:zpod|z|ze|pod) (?:sedack\w*|sedadl\w*|sedak\w*))\b/;
    if (lang === 'cs' && fireReports.some(s => seatSmoke.test(s) &&
        !/\b(?:zadn\w* (?:kour|dym)|bez (?:koure|dymu)|(?:kour|dym) (?:tam )?(?:neni|nevidim|nejde|neunika)|nekouri|nedymi)\b/.test(s))) return urgent('fire');
    // Common short reports count too; keep negation and exhaust outlets distinct.
    const shortFireReport = lang === 'en'
      ? /^(?:(?:car|engine|vehicle) fire|smoke from (?:the |my )?engine)$|\bsmoke (?:is )?(?:coming )?from (?:the |my )?engine(?! (?:exhaust|tailpipe))\b/
      : /\b(?:motor|motorraum) qualmt\b(?! (?:nicht|nur am auspuff))|\b(?:motor|motorraum) raucht\b(?! (?:nicht|nur am auspuff))/;
    if (lang !== 'cs' && fireReports.some(s => shortFireReport.test(s) &&
        !/\b(?:no smoke|not smoking|kein\w* rauch|kein\w* dampf|auspuff|tailpipe|exhaust pipe|steam|dampf)\b/.test(s))) return urgent('fire');
    const activeForeignSmoke = lang === 'en'
      ? /\b(?:engine (?:is )?smoking from under (?:the |my )?(?:bonnet|hood)|(?:smoke|smoking) (?:is )?(?:(?:coming|pouring) )?from (?:the |my )?(?:(?:left|right|front|rear) ){0,2}wheel)\b/
      : /\b(?:aus (?:dem|der) motorraum (?:kommt|steigt|quillt) rauch|(?:vom|aus dem) (?:(?:rechten|linken) )?(?:vorder|hinter)?rad (?:kommt|steigt|quillt) rauch)\b/;
    if (lang !== 'cs' && fireReports.some(s => activeForeignSmoke.test(s) &&
        !/\b(?:no smoke|not smoking|kein\w* rauch|kommt kein\w* rauch)\b/.test(s))) return urgent('fire');
    const namedSteam = /\b(?:zpod kapoty|z motoru) (?:mi )?(?:se kouri|kouri se|kouri) (?:jen |pouze )?par[ay]\b/;
    const separateSmoke = /\b(?:(?:zpod kapoty|z motoru) (?:jde|stoupa|unika|se vali) (?:take |i |navic |taky )?(?:husty |cerny )?kour|(?:husty |cerny )?kour (?:jde|stoupa|unika) (?:zpod kapoty|z motoru)|par[ay] a (?:take |i |navic )?(?:husty |cerny )?kour(?! z vyfuku))\b/;
    if (clauses.some(s => separateSmoke.test(s)) && clauses.some(s => /\b(?:zpod kapoty|z motoru)\b/.test(s))) return urgent('fire');
    if (clauses.some(s=>/\b(?:plameny|flames|flammen)\b/.test(s) && /\b(?:kol[oa]|wheel|rad|reifen)\b/.test(s))) return urgent('fire');
    // A parked steering lock and a power-assistance message alone do not
    // establish that the moving car cannot be steered.
    const moving = /\b(?:za jizdy|pri jizde|behem jizdy|(?:while|whilst) (?:i (?:am |was )?)?driving|(?:car|vehicle) (?:is|was) moving|wahrend der fahrt|bei der fahrt|beim fahren)\b/;
    const lockedSteering = [
      /\b(?:nejde (?:mi )?(?:vubec )?ridit|nemohu (?:vubec )?ridit|nemuzu (?:vubec )?ridit|(?:nejde|nelze) (?:vubec )?(?:(?:otocit|tocit) volantem|zatocit)|(?:rizeni|volant) (?:se )?(?:mi )?(?:za jizdy |pri jizde |behem jizdy )?(?:se )?(?:uplne )?za(?:blokoval[oa]?|sekl[oa]?))\b/,
      /\b(?:(?:can t|can not|cannot|couldn t|could not|unable to) (?:steer|turn (?:my |the )?(?:steering )?wheel)|(?:steering|steering wheel) (?:has |is |was |had )?(?:completely )?(?:locked|seized|jammed)(?: up)?)\b/,
      /\b(?:(?:kann|konnte) (?:beim fahren |wahrend der fahrt )?(?:gar )?nicht (?:mehr )?lenken|(?:lenkrad|lenkung) (?:ist |hat sich |war |hat )?(?:wahrend der fahrt |beim fahren )?(?:vollig )?(?:blockiert|verklemmt|gesperrt)|lenkrad (?:lasst|laesst) sich (?:gar )?nicht (?:mehr )?drehen)\b/
    ];
    const redSteering = /\b(?:cerven\w* (?:volant|(?:(?:kontrolk\w*|vystrah\w*|symbol) )?rizeni)|red (?:steering|power steering)(?: wheel| warning| light)?|rot\w* (?:lenkrad\w*|lenkung\w*)|(?:volant|rizeni) (?:mi )?(?:sviti|blika) cerven\w*)\b/;
    // Limit these card shortcuts to a single symptom. Keep mixed reports in the emergency rules.
    if (lang === 'cs' && !/\b(?:nesviti|neblika|zhasl\w*|nefunguje|bez|neni|zluta|zluty|zlute)\b/.test(input)) {
      const phrase = input.replace(/\ba c\b/g,'ac').replace(/co₂/g,'co2');
      const only = pattern => phrase.split(' ').every(word => pattern.test(word));
      if (/\b(?:q4|audi)\b/.test(phrase) &&
          /\b(?:ac|klimatizac\w*|co2|r744)\b/.test(phrase) &&
          /\b(?:cerven\w*|co2|r744)\b/.test(phrase) &&
          only(/^(?:audi|q4|e|tron|etron|ac|klimatizac\w*|cerven\w*|kontrolka|vystraha|sviti|mi|na|u|v|kabine|koncentrace|zvysen\w*|unik|chladiva|r744|co2|stale|hlasi|symbol|a)$/)) {
        const message = 'Audi Q4 e-tron – pokud červené A/C hlásí stále zvýšenou koncentraci CO₂ v kabině, ihned vyvětrejte. Pokud hlášení trvá, dál nejeďte a kontaktujte odborný servis. I po zhasnutí nechte vůz co nejdříve zkontrolovat. Samotný symbol nepotvrzuje únik R744. Jaké je přesné hlášení?';
        return {query:q,result:{message,items:[{title:'Audi Q4 e-tron · A/C a CO₂ v kabině',href:'../rady-pro-ridice/kontrolky-audi/#kontrolka-audi-q4-ac-co2-red-audi',description:ui.guide}],noIntake:true,noTopicAI:true,drivingAdvice:true}};
      }
      if ((make === 'skoda' || /\b(?:skoda|octavi\w*)\b/.test(phrase)) &&
          /\b(?:volant\w*|rizeni)\b/.test(phrase) && /\b(?:cerven\w*|zamek|zamku)\b/.test(phrase) &&
          only(/^(?:skoda|octavi\w*|volant\w*|rizeni|zamek|zamku|sloupku|zavada|porucha|cerven\w*|kontrolka|symbol|mi|sviti|trvale|blika\w*|u|na|v|za|jizdy|a|stale|posilovac\w*)$/)) {
        const result = urgent('steering');
        const lock = /\b(?:blika\w*|zamek|zamku)\b/.test(phrase);
        const detail = lock ? 'Červené blikání s hlášením o závadě zámku může znamenat poruchu zámku sloupku řízení.' : 'Trvale svítící červený volant může znamenat výpadek posilovače řízení.';
        result.result.message = 'Pokud jedete, bezpečně zastavte. Za jízdy nevypínejte zapalování. Při červené výstraze dál nejeďte a volejte asistenci. ' + detail + ' Jakou barvu má symbol, svítí nebo bliká a co přesně píše displej?';
        result.result.items = [{title:'Škoda · posilovač a zámek řízení',href:'../rady-pro-ridice/kontrolky-skoda/#kontrolka-steering-red-skoda',description:ui.guide}];
        return result;
      }
    }
    if (/\bborn\b/.test(q) && clauses.some(s =>
        /\b(?:zamek (?:rizeni|volantu)|steering (?:wheel )?lock|lenks[aä]ulenverriegelung|lenkradschloss)\b/.test(s) &&
        /\b(?:cerven\w*|red|rot\w*)\b/.test(s) && /\b(?:blik\w*|flash\w*|blink\w*)\b/.test(s) &&
        !/\b(?:neblika|nebliká|not flashing|blinkt nicht|kein\w*|nesviti)\b/.test(s))) {
      const result = urgent('steering');
      result.result.message = shopText(
        'CUPRA Born (návod 01/2022) – při červeném blikání zámku řízení nelze odblokovat sloupek řízení. Pokud jedete, bezpečně zastavte. Dál nejeďte. Zavolejte asistenci. Vůz se nesmí odtahovat na vlastních kolech.',
        'CUPRA Born (01/2022 manual) – a flashing red steering lock means the column cannot unlock. If moving, stop safely. Do not drive on. Call roadside assistance. Do not tow on its own wheels.',
        'CUPRA Born (Anleitung 01/2022) – bei rot blinkender Lenksäulenverriegelung lässt sich die Lenksäule nicht entriegeln. Sicher anhalten, nicht weiterfahren, Pannendienst rufen. Nicht auf eigenen Rädern abschleppen.');
      result.result.items = [{title:'CUPRA Born · 01/2022',href:'../rady-pro-ridice/kontrolky-cupra/#kontrolka-steering-red-cupra',description:ui.guide}];
      return result;
    }
    if (clauses.some(s => (moving.test(s) || redSteering.test(s)) && lockedSteering.some(re => re.test(s)))) return urgent('steering');
    if (lang === 'cs' && clauses.some(s => moving.test(s) &&
        /\b(?:ztuhn\w*|zt[e]?zkn\w*|ztezkl\w*)\b/.test(s) && /\b(?:volant\w*|rizeni)\b/.test(s))) return urgent('steering');
    if (lang==='cs' && clauses.some(s=>/\bcerven\w* (?:kontrolk\w* |vystrah\w* )?dobijen\w*\b/.test(s) &&
        /\b(?:ztuhn\w*|ztezkl\w*) (?:mi )?volant\b|\bvolant (?:mi )?(?:ztuhn\w*|ztezkl\w*)\b/.test(s) &&
        !/\b(?:nesviti|uz zhasl\w*|neztuhl\w*|neztezkl\w*)\b/.test(s))) return urgent('steering');
    if (lang==='cs' && clauses.some(s=>/(?:^| a (?:pak |ted )?)(?:(?:mi )?volant (?:mi )?nahle (?:ztezkl|ztuhl)|nahle (?:mi )?(?:ztezkl|ztuhl) volant)(?:$| a | pri | za )/.test(s))) return urgent('steering');
    if (lang==='cs' && clauses.some(s=>/\b(?:za jizdy|pri jizde)\b/.test(s) &&
        /\b(?:(?:ztezkl|ztuhl) (?:mi )?volant|volant (?:mi )?(?:ztezkl|ztuhl))\b/.test(s))) return urgent('steering');
    if (lang === 'cs' && clauses.some(s =>
        /\bvolant\b/.test(s) && /\b(?:jde|se (?:otaci|toci))\b/.test(s) &&
        /\b(?:ztuha|ztezka)\b/.test(s) && moving.test(s) &&
        /\b(?:nahle|najednou|znicehonic|strasne|velmi|vyrazne)\b/.test(s) &&
        !/\b(?:po oprave|loni|neni pravda|uz nejde ztuha)\b/.test(s) ||
        /\b(?:prestala? (?:mi )?fungovat (?:mi )?posilovac rizeni|posilovac rizeni (?:mi )?(?:prestal fungovat|vypadl|selhal))\b/.test(s) &&
        /\b(?:za jizdy|pri jizde|na (?:okresce|dalnici|silnici)|v zatacce)\b/.test(s) &&
        !/\b(?:po oprave|loni|neni pravda|neprestal|nevypadl|neselhal|simulace)\b/.test(s))) return urgent('steering');
    const steeringOn = /\b(?:sviti|blika|rozsvit\w*|vystrah\w*|kontrolk\w*|warning|lamp|light|leuchtet|blinkt|warn\w*)\b/;
    const steeringOff = /\b(?:nesviti|neblika|zhasl\w*|leuchtet nicht|blinkt nicht|is off|is not on|isn t on|no red|kein\w* rot\w*)\b/;
    if (clauses.some(s => redSteering.test(s) && steeringOn.test(s) && !steeringOff.test(s))) return urgent('steering');
    // Match an actual reported fuel leak without treating water under a
    // petrol car, a past repair or an explicitly denied leak as one.
    const leakingFuel = [
      /\b(?:(?:kape|tece|unika|strika|vyteka) (?:mi )?(?:z (?:auta|motoru|nadrze) )?(?:benzin|nafta|palivo)|(?:benzin|nafta|palivo) (?:mi )?(?:kape|tece|unika|strika|vyteka))\b/,
      /\b(?:(?:petrol|gasoline|diesel|fuel) (?:is )?(?:dripping|leaking|spraying)|(?:leaks|drips|leaking|dripping) (?:petrol|gasoline|diesel|fuel))\b/,
      /\b(?:(?:benzin|diesel|kraftstoff) (?:tropft|spritzt|lauft aus|laeuft aus|tritt aus)|(?:verliert|verliere) (?:benzin|diesel|kraftstoff))\b/
    ];
    const deniedFuel = /\b(?:(?:kein(?:en)?|ohne) (?:benzin|diesel|kraftstoff) (?:tropft|spritzt|tritt aus|lauft aus|laeuft aus)|(?:benzin|diesel|kraftstoff) (?:tropft|spritzt|lauft|laeuft|tritt) nicht(?: mehr)?(?: aus)?|(?:no|without) (?:petrol|gasoline|diesel|fuel) (?:is )?(?:dripping|leaking|spraying)|(?:not|isn t) (?:leaking|dripping|spraying) (?:petrol|gasoline|diesel|fuel)|(?:no longer|has stopped) (?:leaking|dripping) (?:petrol|gasoline|diesel|fuel))\b/g;
    // Evaluate only current reports, after fire and specific steering-lock warnings.
    if (lang === 'cs') {
      const current = clauses.filter(s => !/\b(?:bez|zadny|zadna|nejde o|vyloucen\w*|po oprave|loni|drive|uz ne|neni|nebyl\w*)\b/.test(s));
      if (current.some(s => /\b(?:(?:smrdi|zapacha|citim|citit|smrad|zapach|unik|unika) (?:to |mi |po |z )*(?:plyn(?:u|em)?|cng|lpg)|(?:plyn|cng|lpg) (?:mi )?(?:unika|smrdi|zapacha))\b/.test(s))) return urgent('gas');
      if (current.some(s => /\b(?:unik (?:benzinu|nafty|paliva)|unikajic\w* (?:benzin|nafta|naftu|palivo))\b/.test(s))) return urgent('fuel');
      if (current.some(s => /\b(?:(?:nejde|nefunguje|selhalo) (?:mi )?rizeni(?! (?:motoru|klimatizace|tempomatu|svetel|prevodovky|hlasem))|(?:ztuhl|ztuhnul|ztezkl) (?:mi )?volant|volant (?:mi )?(?:ztuhl|ztuhnul|ztezkl))\b/.test(s) &&
          !/\b(?:zamek|zamceny|nedrzi smer|zaparkovan\w*|po vypnuti|pred startem|pri startu)\b/.test(s))) return urgent('steering');
      if (current.some(s => /\b(?:(?:zhave|rozpalene|prehrate) (?:(?:leve|prave|predni|zadni) ){0,2}kolo|kolo (?:je )?(?:zhave|rozpalene|prehrate))\b/.test(s))) return urgent('wheel');
    }
    if (clauses.some(s => leakingFuel.some(re => re.test(s.replace(deniedFuel,' '))))) return urgent('fuel');
    if (lang === 'cs' && clauses.some(s =>
      /\b(?:smrdi|zapacha) (?:to |mi |tu |tady |v aute |z auta |silne |po )*(?:benzin|benzinem|benzinu|nafta|naftou|nafte|palivo|palivem|palivu)\b/.test(s) &&
      !/\b(?:olej\w*|merka|vyfuk\w*|nesmrdi|nezapacha|uz ne|neni pravda|drive|vcera|loni)\b/.test(s))) return urgent('fuel');
    if (lang==='cs' && clauses.some(s=>/^citim (?:silne )?(?:benzin|naftu|palivo)$/.test(s))) return urgent('fuel');
    if (lang==='cs' && (q==='zapach paliva' || /^(?:puch|smrad|zapach) (?:z )?(?:benzinu|nafty|paliva)$/.test(q))) return urgent('fuel');
    if (lang === 'cs' && clauses.some(s => /\b(?:v kabine|v interieru|uvnitr(?: auta| vozu)?)\b/.test(s) &&
        /\b(?:(?:citim|citit|citime) (?:silne |silny |trochu )?(?:benzin\w*|naftu|palivo)|(?:smrdi|zapacha) (?:to )?(?:po )?(?:benzinem|benzinu|naftou|nafte|palivem|palivu)|(?:zapach|puch|smrad) (?:benzinu|nafty|paliva))\b/.test(s) &&
        !/\b(?:neciti\w*|nesmrdi|nezapacha|neni|zadn\w*|bez)\b(?: \w+){0,4} (?:benzin\w*|naft\w*|paliv\w*|citim|citit|zapach|puch|smrad)\b/.test(s))) return urgent('fuel');
    if (lang==='cs' && clauses.some(s=>/^(?:hreje se (?:mi )?jedno kolo|jedno kolo se (?:mi )?hreje)$/.test(s))) return urgent('wheel');
    const hotWheel = /\b(?:hork\w* (?:jedno |leve |prave |predni |zadni )?kolo|pali se (?:mi )?(?:(?:jedno|lev[eiy]|prav[eiy]|predni|zadni) ){0,2}kolo|(?:jedno|leve|prave|predni|zadni) kolo (?:je |se )?(?:hork\w*|pali|prehriva|smrdi)|(?:od|u) (?:jednoho |leveho |praveho )?kola (?:je |jde )?(?:smrad|puch|zapach|citit spalenin\w*)|(?:one|a single|my) (?:very |extremely |unusually )?hot (?:(?:left|right|front|rear) ){0,2}wheel|(?:one|left|right|front|rear) wheel (?:is |gets |feels |smells )?(?:very |extremely |unusually )?(?:hot|burning|burnt)|(?:burning smell|burnt smell) (?:from|at) (?:one |the )?(?:left |right |front |rear )?wheel|(?:ein|linkes|rechtes) rad (?:ist |wird |riecht )?(?:sehr |ungewohnlich )?(?:heiss|heiß|verbrannt)|brandgeruch (?:an|von) (?:einem |einem einzelnen |einem der )?rad)\b/;
    const wheelRubbing = /\b(?:(?:drhn\w*|dre|skrip\w*) (?:mi )?(?:u |od )?(?:(?:jedno|leve|prave|predni|zadni) ){0,2}kol[ao]|\bkol[ao] (?:mi )?(?:drhn\w*|dre|skrip\w*))\b/;
    const burningNearWheel = /\b(?:smrdi|zapacha|citit|je citit|zapach) (?:to |tam )?(?:spalenin\w*|spalen\w* gum\w*)\b/;
    if (clauses.some(s=>hotWheel.test(s) || lang==='cs' && wheelRubbing.test(s) && burningNearWheel.test(s))) return urgent('wheel');
    // Lower-level dangers wait until brake failure and oil pressure have been checked.
    let deferredDanger = '';
    if (lang==='cs') {
      // Each part of the message is judged on its own: is it happening now, to which vehicle, and
      // what does a denial cover. Leaving a tunnel changes the location, not the danger.
      const now = clauses.filter(s => !isPastReport(s));
      const split = segmentReport;
      const parts = now.flatMap(split);
      const inTunnelNow = tunnelNow(q);
      const tunnel = /\btunel\w*/.test(q) && (inTunnelNow || !leftTunnel.test(q));
      const parked = /\b(?:v garazi|garaz\w*|na parkovisti|zaparkovan\w*|doma|pri nabijeni|nabiji\w*|nabijim|wallbox\w*|nabijeck\w*|na nabijeni)\b/.test(q) && !/\b(?:za jizdy|jedu|jedeme|na dalnici|na silnici)\b/.test(q);
      const isOther = isOtherVehicle;
      const notVehicle = /\b(?:cigaret\w*|doutnik\w*|vape|vaping\w*|kourim|spolujezdec kouri|grilu?|ohnost\w*|jidl\w*|toust\w*|ve filmu|v serialu|ve hre|v pocitacove hre|simulac\w*|kontrolk\w*|svetl\w*|ikon\w*|symbol\w*)\b/;
      const exhaust = /\b(?:z vyfuku|vyfuk\w*)\b/;
      const heater = /\b(?:webasto|eberspacher|nezavisl\w* topen\w*|prid\w* topen\w*)\b/.test(q);
      // A fuel-fired heater is expected to give off some smoke at start; its own guide answers that.
      const ownType = '(?:aut\\w*|vuz|vozu|vozidl\\w*|dodavk\\w*|kamion\\w*|autobus\\w*|nakladak\\w*|motork\\w*|tahac\\w*|karavan\\w*)';
      const smokeFrom = new RegExp('\\b(?:kour\\w*|dym\\w*) (?:se )?(?:mi )?(?:z|ze|zpod|pod) (?:(?:meho|me|naseho|nasi|sveho|sve|moji|mojeho) )?(?:kapot\\w*|motor\\w*|palubn\\w*|kabin\\w*|' + ownType + ')\\b|\\b(?:moje|muj|moji|nase|nas) ' + ownType + '(?: \\w+){0,3} (?:kouri|dymi|hori)\\b|\\b(?:z|ze|zpod) (?:(?:meho|me|naseho|nasi|sveho|sve|moji|mojeho) )?(?:\\w+ ){0,2}(?:kapot\\w*|motor\\w*|' + ownType + ') (?:mi )?(?:se )?(?:kouri|dymi|(?:jde|stoupa|vali se|unika) (?:kour|dym))\\b|\\b(?:zacal\\w*|zacina) (?:se )?(?:mi )?(?:kourit|dymit)\\b');
      const smokeWord = /\b(?:kouri|dymi) (?:se )?(?:mi )?(?:i |taky |tez |take )?(?:z )?(?:moje|meho|muj|me|nase|naseho) (?:auto|auta|vuz|vozu)\b|\b(?:moje|muj|nase) (?:auto|vuz)(?: \w+){0,3} (?:kouri|dymi)\b|\b(?:v aute|v kabine|v interieru|uvnitr)\b.{0,20}\b(?:kour\w*|dym\w*)\b|\b(?:kour|dym)\b.{0,15}\b(?:v aute|v kabine|v interieru|uvnitr)\b|\b(?:vidim|je videt|jde|vali se|stoupa|unika)\b.{0,30}\b(?:kour\w*|dym\w*)\b|\b(?:kour\w*|dym\w*)\b.{0,25}\b(?:jde|stoupa|se vali|unika|je videt)\b|\b(?:auto|vuz|motor|kapot\w*|palubni desk\w*|baterie) (?:mi )?(?:se )?(?:kouri|dymi)\b|\b(?:kouri|dymi) se\b|\b(?:kour|dym) (?:v kabine|pod kapotou|z kapoty|z motoru)\b|\b(?:kour nebo para|para nebo kour)\b/;
      // "hořet" alone ("bojím se, že začne hořet", "aby nezačalo hořet") is not a fire now.
      const fireWord = /\b(?:hori|(?:zacal\w*|zacina) (?:mi )?horet|v plamenech|plameny (?:z|pod|v)|ohen (?:z|pod|v)|pozar (?:auta|vozu|motoru))\b/;
      const denied = deniedDanger;
      const own = p => !denied.test(p) && !exhaust.test(p) && !notVehicle.test(p) && !isOther(p);
      // Ownership plus a vehicle plus active smoke make it the driver's own, however many words
      // describe the vehicle ("z mého starého velkého nákladního auta se kouří").
      const ownedVehicleSmoke = p => /\b(?:meho|moje|muj|moji|mojeho|mem|naseho|nase|nas|nasi|sveho|sve|svem)\b/.test(p) &&
        new RegExp('\\b' + ownType + '\\b').test(p) &&
        /\b(?:kouri|dymi|hori|(?:jde|stoupa|vali se|unika) (?:kour|dym)|(?:kour|dym) (?:jde|stoupa|unika|se vali))\b/.test(p);
      const ownSmoke = parts.some(p => (smokeWord.test(p) || !heater && (smokeFrom.test(p) || ownedVehicleSmoke(p))) && own(p));
      const ownFire = !heater && parts.some(p => fireWord.test(p) && own(p));
      const burningSmell = /\b(?:(?:citim|citime|citit|je citit|smrdi|zapacha|smrad|zapach|puch) (?:to |mi |tu |tady |v aute |z auta |z motoru |z kabiny |pod kapotou |po |jako |a )*(?:spalenin\w*|spalen[eya]\w*|neco spaleneho)|zapach spaleniny|smrdi spalenina|(?:neco )?se (?:mi )?(?:tu |v aute |pod kapotou )?pali)\b/;
      const smellsBurnt = s => burningSmell.test(s) || /\b(?:citim|citime|citit|je citit|smrdi|zapacha|zapach|smrad|puch)\b/.test(s) && /\b(?:spalenin\w*|spalen[eya]\w*)\b/.test(s);
      const bonnetSmell = /\b(?:smrdi|zapacha|smrad|zapach|puch) (?:mi )?(?:neco )?(?:pod kapotou|z motoru|z motoroveho prostoru)\b/;
      const burnDenied = /\b(?:nesmrdi|neciti\w*|necitim|nezapacha)\b/;
      const nearWheel = /\b(?:kol[aeo]?|brzd\w*)\b/;
      const smellsOwn = s => (smellsBurnt(s) || bonnetSmell.test(s) && !/\b(?:olej\w*|chladic\w*|nemrz\w*|benzin\w*|naft\w*|paliv\w*|plyn\w*|sladk\w*|vajic\w*|sir\w*)\b/.test(s)) && !burnDenied.test(s) && !nearWheel.test(s) && !notVehicle.test(s) && !isOther(s);
      const burning = now.some(s => smellsOwn(s) || !nearWheel.test(s) && !burnDenied.test(s) && split(s).some(smellsOwn));
      const fuelSmell = /\b(?:citim|citit|je citit|smrdi|zapacha|zapach|smrad|puch)\b.*\b(?:benzin\w*|naft\w*|paliv\w*)\b|\b(?:benzin\w*|naft\w*|paliv\w*)\b.*\b(?:smrdi|zapacha|je citit)\b/;
      const fuel = now.some(s => fuelSmell.test(s) && !/\b(?:necitim|nesmrdi|nezapacha|tankoval\w*|u pumpy|na pumpe|na benzince|olej\w*|v oleji)\b/.test(s));
      // Engine temperature: an explicit red zone always counts; a normal rise after a cold start
      // does not; the outside or cabin temperature is not an engine warning at all.
      const warmUp = /\b(?:normaln\w*|po (?:na)?startovani|po startu|zahriva\w*|pri zahrivani|na provozni teplotu|na 90)\b/;
      const redZone = /\b(?:(?:do|v|ve|az do) cerven(?:e|em|eho|ou|y|a|ym)|cerven\w* (?:pole|zon\w*|oblast\w*|cast\w*)|vyletel\w*|vyskocil\w*|skocil\w*|skoci)\b/;
      const notEngine = /\b(?:venk\w*|venkovni|okoln\w*|vzduch\w*|v kabine|v aute|v interieru|pocasi|horko|vedro|olej\w*|prevodov\w*|baterie|akumulator\w*|pneu\w*)\b/;
      const engine = /\b(?:motor\w*|chladic\w*|chlazeni|rucick\w*|ukazatel\w*|budik\w*)\b/;
      const tempWord = /\b(?:teplot\w*|rucick\w* teploty|ukazatel\w* teploty)\b/;
      const redDenied = /\b(?:neni|nebyla|nebyl|nebude|nedostal\w*|nesla|nejde|nevystoupal\w*|nevylezl\w*)(?: \w+){0,3} (?:do|v|ve|az do) cerven|\b(?:nevyskocil\w*|nevyletel\w*|neskocil\w*|neskoci|nestoupa|neroste|nejde nahoru)\b/;
      const hot = now.some(s => tempWord.test(s) && !redDenied.test(s) && (!notEngine.test(s) || engine.test(s)) && (redZone.test(s) ||
        !warmUp.test(s) && /\b(?:(?:roste|stoupa|jde nahoru|leze nahoru) (?:mi )?teplot\w*|teplot\w* (?:motoru |chladici kapaliny )?(?:mi )?(?:rychle )?(?:roste|stoupa|jde nahoru)|rucick\w* teploty (?:mi )?(?:roste|stoupa|jde nahoru))\b/.test(s)));
      const puncture = /\b(?:pich(?:l|la|li) (?:jsem |jsme )?(?:kolo|gumu|pneumatik\w*)|defekt (?:na )?(?:kole|pneumatice|gumy|pneumatiky)|(?:praskla|ustrelila|bouchla) (?:mi )?(?:pneumatika|guma)|(?:kolo|pneumatika|guma) (?:mi )?(?:uchazi|splaskl\w*|praskl\w*|bouchl\w*))\b/;
      const tyre = now.some(s => puncture.test(s) && split(s).some(p => puncture.test(p) && !isOther(p)) &&
          !/\b(?:jak opravit|jak ho opravit|cena|kolik stoji|oprava|opravit|pojistovn\w*|po oprave|bok\w*|bocnic\w*|rozriznut\w*|sada|sadu|lepen\w*|nemam defekt)\b/.test(s));
      // Visible smoke or fire from the driver's own car answers at once. Inside a tunnel the
      // tunnel procedure answers it; elsewhere brake failure and oil pressure come next, then a
      // burning smell, overheating and a puncture, and smoke from someone else only at the end.
      if ((ownSmoke || ownFire) && !(tunnel && inTunnelNow)) return urgent(tunnel ? 'burningTunnel' : parked ? 'fireParked' : 'fire');
      // The driver is at the wheel and smoke is seen by the road, but its source is not said:
      // act as if it were the driver's own car, and say why.
      // It waits, like a burning smell, until brake failure and oil pressure have been checked.
      const unclearSource = driverOfIt.test(q) && !tunnel && parts.some(p => (smokeWord.test(p) || fireWord.test(p)) && roadsideSource.test(p) &&
          p.search(otherVehicle) < 0 && !namedNonVehicle.test(p) && !denied.test(p) && !exhaust.test(p) && !notVehicle.test(p));
      const flames = parts.some(p => /\b(?:plamen\w*|hori|horet|kour\w*|dym\w*)\b/.test(p) && own(p));
      if (!heater && fuel && (burning || flames)) deferredDanger = tunnel ? 'burningTunnel' : parked ? 'fireParked' : 'fire';
      else if (unclearSource) deferredDanger = 'unclearSmoke';
      else if (burning) deferredDanger = tunnel ? 'burningTunnel' : parked ? 'burningParked' : 'burning';
      else if (hot) deferredDanger = 'cool';
      else if (tyre) deferredDanger = tunnel ? 'tunnelStop' : 'tyre';
    }
    const brakeFailure = /\b(?:nebrzdi|selhal[ay]? (?:mi )?brzdy|brzdy (?:mi )?nefunguji|brzdov\w* pedal (?:se )?(?:propad\w*|pada (?:az |skoro )?(?:k podlaze|na podlahu|na zem)|jde (?:az |skoro )?(?:k podlaze|na zem)|zabira (?:az |skoro )?u (?:zeme|podlahy)|ztvrdl)|(?:car |vehicle )?(?:will not|won t|cannot|can t) brake|no brakes|brakes? (?:(?:are|have) )?(?:(?:just|suddenly|completely) )?(?:not working|fail|failed|failing)|brake pedal (?:suddenly |just )?(?:sinks|goes) (?:all the way )?(?:to the floor|down)|bremst (?:gar |uberhaupt |ueberhaupt |plotzlich |ploetzlich )?nicht(?: mehr)?\b(?! (?:mehr )?(?:automatisch|selbststandig|selbststaendig|von allein|mit dem motor|beim loslassen|so (?:gut|stark)))|bremsen (?:funktionieren nicht|versagen|ausgefallen)|keine bremswirkung|ausfall der bremse|bremspedal (?:sinkt|fallt) (?:bis )?zum boden|(?:sinkt|fallt|faellt) (?:mir )?(?:mein|das) bremspedal (?:bis )?zum boden)\b/;
    // Require a loss of braking itself. A blown brake-light bulb, an EPB
    // fault or the absence of engine braking does not establish that.
    const lostBrakes = [
      /\b(?:nemam (?:vubec |zadne )?brzdy|(?:prestaly (?:mi )?(?:uplne )?fungovat |(?:vypadly|odesly) (?:mi )?)brzdy|brzdy (?:(?:mi|nam) )?(?:(?:skoro |temer )?(?:uplne |vubec )?(?:nefunguji|nereaguji|nefungujou|nereagujou)|prestaly (?:uplne )?fungovat|odesly)|brzd(?:ny|ovy) ucinek (?:uplne )?(?:zmizel|vypadl)|praskla (?:mi )?brzdova hadice|brzdovy pedal (?:jde|lze) (?:seslapnout|proslapnout) (?:az )?na podlahu)\b/,
      /\b(?:(?:lost|losing) (?:all |my |the )?(?:brakes|braking(?: power)?)|brakes (?:have |just |have just )?(?:stopped working|given out)|brakes (?:don t|do not|won t) (?:work|respond)|no braking (?:power|effect)|brake hose (?:has )?(?:burst|split)|brake pedal can be (?:pushed|pressed) (?:all the way )?to the floor)\b/,
      /\b(?:(?:ich kann|wir k(?:o|oe)nnen) (?:(?:gar |uberhaupt |ueberhaupt )?nicht(?: mehr)?|nicht (?:mehr )?(?:richtig|sicher)) bremsen(?! (?:mit dem motor|automatisch))|bremsen (?:sind |haben )?(?:komplett |plotzlich )?(?:ausgefallen|versagt)|bremsen (?:gehen|greifen|funktionieren) (?:gar )?nicht(?: mehr)?|(?:keine|ohne) bremswirkung|bremsschlauch (?:ist )?geplatzt|bremspedal (?:lasst|laesst) sich (?:ganz )?bis (?:zum|auf den) (?:boden|bodenblech) (?:durchtreten|durchdrucken|durchdruecken))\b/
    ];
    // Drivers also describe what happens when they press the service brake,
    // or an actual fluid loss. Do not equate failure to slow on lift-off
    // with failure of the service brakes.
    const brakeReport = [
      /\b(?:nezabrzdim|(?:nemuzu|nemohu|nedokazu|nejde mi) (?:vubec )?zabrzdit|(?:brzdy (?:mi )?(?:(?:najednou|uplne|prave|vubec) )?(?:selhaly|nezabiraj(?:i)?|nereagujou|nefungujou|vypovedely sluzbu|prestaly brzdit)|prestaly (?:mi )?(?:uplne )?brzdit brzdy)|(?:vytekl|vyteka|unika|tece) (?:mi )?(?:vsechen )?brzdovy olej|brzdovy olej (?:mi )?(?:vytekl|vyteka|unika|tece)|(?:vytekla|vyteka|unika|tece) (?:mi )?(?:vsechna )?brzdova kapalina|brzdova kapalina (?:mi )?(?:vytekla|vyteka|unika|tece))\b/,
      /\b(?:(?:my |the )?brakes (?:have |just |suddenly )?(?:quit|gave out|gave way)|(?:brake fluid (?:is )?(?:leaking|dripping|gushing|leaked out)|(?:losing|leaking) brake fluid))\b/,
      /\b(?:(?:bremsen|bremswirkung) (?:sind |haben |ist |hat )?(?:gerade |plotzlich |ploetzlich )?(?:weg|ausgefallen|versagt)|bremsfl(?:u|ue)ssigkeit (?:ist )?(?:ausgelaufen|tritt aus|l(?:au|aeu)ft aus|tropft)|(?:verliere|verliert) bremsfl(?:u|ue)ssigkeit)\b/
    ];
    const footAction = /\b(?:stojim na brzde|slap\w* na brzd[uy]|seslap\w* (?:brzdu|brzdov\w* pedal)|(?:press(?:ed|ing)?|push(?:ed|ing)?|hit|step(?:ped)? on|apply|applied) (?:down )?(?:on )?(?:(?:my|the) )?brakes?(?: pedal)?|(?:tret\w*|trat) (?:ich )?(?:fest )?(?:auf die bremse|aufs bremspedal|auf das bremspedal)|(?:bremspedal|fussbremse) (?:gedr(?:u|ue)ckt|bet(?:a|ae)tigt))\b/;
    const noDeceleration = /\b(?:nezpomaluje|nezpomaluju|nezpomaluji|nezpomali|(?:auto|vuz) (?:porad|stale|furt) jede|(?:does not|doesn t|did not|didn t|will not|won t|can t|cannot|would not|wouldn t) (?:slow down|stop)|(?:wird|wurde) (?:(?:gar|u(?:e)?berhaupt) )?nicht langsamer|(?:kommt|kam) nicht zum (?:stehen|stillstand))\b/;
    const pedalFloor = /\b(?:pedal (?:mi )?(?:(?:najednou|uplne|cely) )?(?:zajede|zajel|spadl|pada|propadl) (?:mi )?(?:az )?(?:do podlahy|na podlahu|k podlaze|na zem)|brake pedal (?:has |just |suddenly )?(?:dropped|drops|fell|went|sank) (?:straight |all the way )?to the floor|bremspedal (?:ist )?(?:plotzlich |ploetzlich )?bis (?:zum |auf den )?(?:boden|bodenblech) (?:durchgefallen|durchgesackt)|bremspedal (?:fallt|faellt) (?:bis )?(?:zum |auf den )(?:boden|bodenblech))\b/;
    const footNamed = /\b(?:brzdov\w* pedal|pedal brzdy|brake pedal|bremspedal|fussbremse)\b/;
    const auxiliary = /\b(?:rekuper\w*|regenerati\w* brak\w*|regen(?: braking)?|motorbrems\w*|engine brak\w*|motorem|parkovac\w*|rucni brz\w*|parking brakes?|handbrakes?|parkbrems\w*|handbrems\w*|feststellbrems\w*|epb|prives\w*|vozik\w*|trailer\w*|anh(?:a|ae)nger\w*)\b/;
    const vehicleFailure = /\b(?:(?:auto|vuz) (?:mi )?(?:vubec )?nebrzdi|(?:car|vehicle) (?:will not|won t|cannot|can t) brake|(?:auto|fahrzeug|wagen) bremst (?:gar |uberhaupt |ueberhaupt )?nicht(?: mehr)?\b(?! (?:mehr )?(?:automatisch|selbststandig|selbststaendig|von allein|mit dem motor|beim loslassen|so (?:gut|stark))))\b/;
    function currentBrakeReport(text) {
      // Only discount an expressly historical or resolved report. A current
      // failure is a separate observation even if a past repair is mentioned.
      const historic = /\b(?:loni|kdysi|minuly rok|pred lety|years ago|last year|vor jahren|letztes jahr)\b/;
      const resumed = /\b(?:ted|nyni|dnes|znovu|opet|prave|now|today|again|jetzt|heute|wieder)\b/;
      const past = text.match(historic);
      if (past) {
        const after = text.slice(past.index + past[0].length);
        const restart = after.match(resumed);
        const resolved = /\b(?:opraven\w*|po oprave|working normally|repaired|repariert|wieder in ordnung|(?:brzdi|brzdily) normalne)\b/.test(after);
        if (resolved) text = restart ? after.slice(restart.index) : '';
        else if (restart) text = text.slice(0, past.index) + ' ' + after.slice(restart.index);
        else if (past.index === 0 || !after.trim() || /^(?:(?:p|c|b|u)[0-9a-f]{3,6}\s*)+$/i.test(text.slice(0,past.index).trim())) return '';
        else text = text.slice(0, past.index);
      }
      // An explicit denial has no bearing on the next "but/aber/ale" clause.
      text = text.replace(/\b(?:neni pravda ze|neni to tak ze|it (?:is|s) not true that|es stimmt nicht dass)\b.*$/, ' ')
        .replace(/\b(?:nebrzdi|nezabrzdim) (?:uz |jen |pouze )?(?:motorem|(?:pri )?rekuperaci)\b/g, ' ')
        .replace(/\b(?:no longer|not|isn t|has stopped) (?:leaking|losing) brake fluid\b/g,' ')
        .replace(/\bbremsfl(?:u|ue)ssigkeit (?:tritt|lauft|laeuft|tropft) nicht(?: mehr)?(?: aus)?\b/g,' ')
        .replace(/\b(?:did not|didn t|do not|don t|not|wasn t) (?:press(?:ing)?|push(?:ing)?|hit|apply|step on) (?:the |my )?brakes?(?: pedal)?\b/g,' ');
      return text;
    }
    const brakeClauses = clauses.map(currentBrakeReport);
    // Residual braking does not make a suddenly sinking service pedal safe.
    const sinkingServicePedal = {
      cs:/\b(?:(?:brzdov\w* pedal|pedal brzdy) (?:(?:mi|se|pomalu|najednou|porad|stale|pri brzdeni|pri seslapnuti|za jizdy|po chvili|po chvilce) ){0,5}(?:propad\w*|klesa|pada)|(?:propad\w*|klesa|pada) (?:(?:se|mi|pomalu) ){0,3}(?:brzdov\w* pedal|pedal brzdy))\b/,
      en:/\bbrake pedal (?:(?:is|keeps|slowly|still|suddenly) ){0,3}(?:sinks|sinking|drops|goes to the floor)\b/,
      de:/\bbremspedal (?:mir )?(?:sinkt|fallt|faellt)(?: deutlich| immer weiter| ganz| langsam)?(?: durch| ab| bis zum boden)?\b(?! (?:nicht|kein\w*))/
    }[lang];
    // Check floor travel before a general brake warning can mask it.
    // Bare "pedál" needs brake context. Never infer it from a clutch report.
    const floorEnd = /(?:(?:az|skoro|uplne|temer|rovnou) ){0,2}(?:k podlaze|na podlahu|do podlahy|na zem)\b/;
    const floorTravel = new RegExp(
      /\b(?:brzda|brzdov\w* pedal|pedal brzdy|pedal) (?:(?:se|mi|nam|najednou|pomalu|po chvilce|po chvili|po nekolika sekundach|pri brzdeni) ){0,4}/.source +
      /(?:propad\w*|pada|spadl|zajel|zajizdi|sjizdi|jde|sla|sel|jde seslapnout|lze seslapnout|jde proslapnout|lze proslapnout) (?:mi )?/.source + floorEnd.source);
    const floorInverted = new RegExp(/\b(?:jde|pada|sla|sel) (?:mi )?(?:brzda|brzdov\w* pedal|pedal brzdy) /.source + floorEnd.source);
    const pressedToFloor = new RegExp(
      /\b(?:(?:brzdu|brzdovy pedal|pedal brzdy) (?:proslapnu|proslapl[ao]? jsem)|(?:proslapnu|proslapl[ao]? jsem) (?:brzdu|brzdovy pedal|pedal brzdy)) /.source + floorEnd.source);
    function servicePedalAtFloor(s, i) {
      if (lang !== 'cs' || /\b(?:simulace|neni pravda)\b/.test(s)) return false;
      const report = s.replace(/\b(?:rucni|parkovaci|motorova|privesna) brzda\b/g, ' ')
        .replace(/\b(?:spojkov\w*|plynov\w*) pedal\b/g, ' ');
      if (!/\b(?:rucni|parkovaci|motorovou|privesnou|kdyby|ve hre|vcera|drive|uz ne)\b/.test(report) &&
          (pressedToFloor.test(report) || /\bbrzdim (?:az|teprve) (?:uplne )?na podlaze\b/.test(report))) return true;
      if (floorInverted.test(report) || floorTravel.test(report)) {
        if (footNamed.test(report) || /\bbrzda\b/.test(report) && !auxiliary.test(s)) return true;
        const previous = brakeClauses[i - 1] || '';
        if (/\bbrzdo[vf]k[auy]\b/.test(previous + ' ' + s) &&
            !/\b(?:spojk\w*|plyn\w*|nepropad\w*|nejde|loni|po oprave|simulace)\b/.test(previous + ' ' + s)) return true;
        return !/\b(?:spojk\w*|plynov\w*|plyn)\b/.test(s) &&
          /\b(?:brzdy|brzdim|brzdov\w* pedal)\b/.test(previous) && !auxiliary.test(previous);
      }
      return /\b(?:brzdov\w* pedal|pedal brzdy) (?:(?:je|zustal|lezi) )?(?:az |uplne )?na (?:podlaze|zemi)\b/.test(report);
    }
    // A long pedal stroke and a loss of braking can also be described without "podlaha".
    if (lang === 'cs' && brakeClauses.some(s =>
        /\b(?:musim (?:brzdu|brzdy|brzdovy pedal) (?:nekolikrat|opakovane|dvakrat|trikrat) naslapat|brzda jde (?:az )?na doraz a (?:skoro|temer|vubec) nebrzdim|za jizdy (?:mi )?ztvrdl (?:brzdovy pedal|pedal brzdy))\b/.test(s) &&
        !/\b(?:simulace|neni pravda|kdyby|ve hre|loni|vcera|drive|rucni|parkovaci|motorova|privesna)\b/.test(s))) {
      const stop = urgent('brake');
      stop.result.message = 'Bezpečně zastavte a dál nejeďte. Zavolejte asistenci a zajistěte odtah.';
      return stop;
    }
    const shortFloorReport = /\b(?:brzdov\w* pedal|pedal brzdy) (?:(?:mi|nam|se|nahle|najednou) ){0,3}(?:(?:spadl|padl|pada|zapadl) (?:mi |nam )?(?:az |uplne )?(?:dolu|na zem)|(?:az|skoro|uplne) (?:na zem|na podlaze|na podlahu))\b/;
    const czechFloorReport = lang === 'cs' && brakeClauses.some(s => shortFloorReport.test(s) &&
      !/\b(?:nejde|nespadl|nepropad\w*|neni pravda|po oprave|loni|simulace)\b/.test(s));
    if (czechFloorReport || brakeClauses.some(servicePedalAtFloor) || brakeClauses.some(s => sinkingServicePedal.test(s) &&
        !/\b(?:neni pravda ze|nepropad\w*|uz se nepropad\w*|po oprave uz ne|no longer|does not sink|nicht mehr)\b/.test(s))) {
      const stop = urgent('brake');
      stop.result.message = shopText(
        'Bezpečně zastavte a dál nejeďte. Při propadajícím se brzdovém pedálu to platí i tehdy, když auto ještě brzdí a žádná kontrolka nesvítí. Zavolejte asistenci a zajistěte odtah.',
        'Stop safely and do not drive on. A sinking brake pedal requires recovery even if the car still brakes and no warning light is on. Call roadside assistance.',
        'Sicher anhalten und nicht weiterfahren. Bei absinkendem Bremspedal gilt das auch dann, wenn das Auto noch bremst und keine Warnleuchte leuchtet. Pannenhilfe rufen und abschleppen lassen.');
      return stop;
    }
    if (lang === 'cs' && brakeClauses.some(s =>
        /\b(?:(?:slapnu|slapl[ao]? jsem|slapu) (?:na brzdu|na brzdovy pedal) a nic|nema (?:to|auto|vuz) (?:vubec )?brzdy|(?:brzdovy pedal|pedal brzdy) (?:je|zustal|lezi) (?:az |uplne )?na zemi)\b/.test(s) &&
        !/\b(?:prives\w*|vozik\w*|simulace|loni|neni pravda|po oprave|brzdov\w* svetl\w*)\b/.test(s))) return urgent('brake');
    if (lang === 'cs' && brakeClauses.some(s =>
        /^(?:za jizdy )?(?:(?:auto|vuz) (?:mi )?(?:nejde|nelze|nemuzu|nedokazu) (?:mi )?zastavit|(?:nejde|nelze|nemuzu|nedokazu) (?:mi )?zastavit (?:auto|vuz))(?: co (?:delat|ted|mam delat))?$/.test(s.trim()))) {
      const stop = urgent('brake');
      stop.result.message = 'Pokud vůz za jízdy nebrzdí, bezpečně zastavte, dál nejeďte a volejte asistenci. Odpovězte až z bezpečného místa. Je problém s brzděním za jízdy, nebo už vůz stojí a nejde vypnout motor?';
      return stop;
    }
    // A standalone loss of braking takes priority over ordinary search results.
    if (lang === 'cs' && brakeClauses.some(s =>
        /\b(?:(?:nejde(?: mi)?|neda se|nelze|nemuzu|nemohu|nedokazu) (?:to |auto |vuz )?(?:vubec )?(?:za)?brzdit|brzdy (?:mi )?(?:jsou |sou )?(?:uplne )?pryc)\b/.test(s) &&
        !auxiliary.test(s) && !/\b(?:rucn\w*|ruck\w*|automaticky|samo|acc|front assist|asistent\w*|tempomat\w*|simulace|loni|neni pravda)\b/.test(s))) return urgent('brake');
    if (lang === 'cs' && brakeClauses.some(s =>
        /\b(?:(?:prestalo (?:mi )?(?:to |auto |vozidlo )?|vuz prestal (?:mi )?)brzdit(?! (?:motorem|rekuperaci|automaticky|samo))|(?:brzdovy pedal|pedal brzdy) (?:je |zustal )?(?:moc |uplne )?mekky)\b/.test(s) &&
        !/\b(?:prives\w*|vozik\w*|parkovaci|rucni|simulace|loni|po oprave|neni pravda|uz ne)\b/.test(s))) return urgent('brake');
    if (lang === 'cs' && brakeClauses.some(s =>
        /\b(?:(?:nefunguji|nefungujou|nejdou) (?:mi )?(?:vubec )?brzdy|selhani brzd|ztrata brzdneho ucinku|(?:brzdovy pedal|pedal brzdy) (?:je |zustal )?(?:az )?na podlaze)\b/.test(s) &&
        !/\b(?:bez|zadna|nejde o|loni|po oprave|prives\w*|vozik\w*|parkovaci|rucni|simulace)\b/.test(s))) return urgent('brake');
    if (lang === 'cs' && brakeClauses.some(x =>
        (/\b(?:praskl\w*|prasknut\w*) (?:mi )?brzdov\w* (?:hadic\w*|potrub\w*|trubk\w*)\b/.test(x) ||
         /\b(?:unika|tece|vyteka|vytekla|ztraci se|ubyva|unik) (?:mi )?brzdov\w* kapalin\w*|\bbrzdov\w* kapalin\w* (?:mi )?(?:unika|tece|vyteka|vytekla|se ztraci|ubyva)\b/.test(x)) &&
        !/\b(?:loni|pred lety|uz oprav\w*|po oprave|neunika|netece)\b/.test(x))) {
      const stop = urgent('brake');
      stop.result.message = 'Bezpečně zastavte a dál nejeďte. Pokud vozidlo stojí, nerozjíždějte se. Při prasklé brzdové hadici nebo úniku brzdové kapaliny zavolejte asistenci a zajistěte odtah.';
      return stop;
    }
    function serviceBrakes(s, previous) {
      const pressed = footAction.test(s) || footAction.test(previous);
      // A parking brake, trailer or regenerative braking can fail while
      // hydraulic braking still works. Require independent evidence for it.
      const lowBite = /\b(?:(?:auto |vuz |brzdy |pedal )?(?:brzdi|zabira|zabiraji) (?:az |teprve )+(?:uplne |skoro )?(?:u podlahy|u zeme)|(?:brakes?|brake pedal) (?:only )?(?:bites?|engages?|works?) (?:only )?(?:very )?(?:near|at) the floor|(?:bremse|bremspedal) (?:greift|wirkt) erst (?:ganz )?(?:unten|am boden(?:blech)?))\b/.test(s);
      const describedLoss = lang === 'cs' && /\bbrzdim (?:a )?(?:najednou )?(?:vubec nic|bez ucinku|nijak nereaguje)\b/.test(s) && noDeceleration.test(s);
      const noSlowing = (pressed && noDeceleration.test(s)) || describedLoss;
      const lostPedal = (pedalFloor.test(s) || sinkingPedal.test(s)) &&
        (footNamed.test(s) || /\b(?:brzd\w*|brzdim|nezabrzdim)\b/.test(s) && !/\bspojk\w*\b/.test(s));
      if (auxiliary.test(s) && !lostPedal && !noSlowing && !vehicleFailure.test(s)) return false;
      return lostPedal || noSlowing || (lowBite && /\b(?:brzdi|brzdy|brzdov\w* pedal|brakes?|bremse|bremspedal)\b/.test(s) && !/\b(?:plynov\w* pedal|spojk\w*|clutch|kupplung\w*)\b/.test(s)) || brakeFailure.test(s) ||
        lostBrakes.some(re => re.test(s)) || brakeReport.some(re => re.test(s));
    }
    // A report about poor service braking or a sinking brake pedal overrides
    // lighting advice. A reported clutch/accelerator symptom does not.
    const softServiceBrake = {
      cs:/\b(?:(?:(?:auto|vuz) (?:mi )?)?(?:spatne|slabe) brzdi|(?:auto|vuz) (?:mi )?brzdi (?:spatne|slabe)|brzdy (?:mi )?skoro nezabiraj\w*|propad\w* (?:(?:se|mi) ){0,2}(?:brzdov\w* pedal|pedal brzdy))\b/,
      de:/\bbremspedal (?:mir )?(?:sinkt|fallt|faellt)(?: deutlich| immer weiter| ganz)? (?:durch|ab)\b/,
      en:/\bbrake pedal (?:keeps sinking|slowly sinks|sinks under pressure)\b/
    }[lang];
    if (brakeClauses.some((s, i) => {
      if (/\b(?:nicht durchsinkt|nicht abfaellt|nicht durchfallt|sinks? nicht|fallt nicht|faellt nicht|doesn t sink|does not sink|motorem|kupplungspedal|gaspedal|clutch pedal|accelerator pedal|spojkovy pedal|plynovy pedal)\b/.test(s)) return false;
      const germanFoot = lang === 'de' && /\b(?:das |mein )?pedal (?:mir )?(?:fallt|faellt|sinkt)(?: ganz| immer weiter)? (?:durch|ab)\b/.test(s) &&
        /\b(?:bremsen|bremswirkung|bremspedal|bremse)\b/.test(brakeClauses[i - 1] || '') &&
        !/\b(?:motorbrems\w*|parkbrems\w*|handbrems\w*|kupplung\w*)\b/.test(brakeClauses[i - 1] || '');
      const weakBrakes = softServiceBrake?.test(s) &&
        (lang !== 'cs' || !auxiliary.test(s) && !/\b(?:neni pravda|nepropad\w*)\b/.test(s));
      return weakBrakes || germanFoot;
    })) {
      const stop = urgent('brake');
      stop.result.message = shopText('Bezpečně zastavte a dál nejeďte. Při zhoršeném brzdění nebo propadajícím se brzdovém pedálu volejte asistenci.',
        'Stop safely and do not drive on. If braking is impaired or the brake pedal is sinking, call roadside assistance.',
        'Sicher anhalten und nicht weiterfahren. Bei verminderter Bremswirkung oder durchsinkendem Bremspedal die Pannenhilfe rufen.');
      return stop;
    }
    const redBrake = /\b(?:cerven\w* (?:(?:kontrolk\w*|vystrah\w*|symbol) (?:poruch\w* )?)?brzd(?:y|ova|ove|ovou)?\b|red brake (?:system )?(?:light|warning|lamp|symbol)|rot\w* brems(?:warn\w*|leucht\w*|kontroll\w*)\b)/;
    const parkingReleased = /\b(?:(?:rucni|parkovaci) (?:brzda (?:je |uz je )?(?:uvolnena|povolena|odbrzdena|dole)|brzdu (?:mam )?(?:povolenou|uvolnenou|dole))|po (?:uvolneni|odbrzdeni) (?:parkovaci|rucni) brzdy|(?:parking brake|handbrake) (?:is |was |has been )?(?:released|off)|(?:parkbremse|handbremse) (?:ist )?geloest|(?:parkbremse|handbremse) (?:ist )?gelost|(?:bei |trotz )?(?:geloster|geloester) (?:parkbremse|handbremse))\b/;
    const sinkingPedal = /\b(?:pedal (?:brzdy )?(?:(?:se )?(?:mi )?)?(?:propad\w*|pada(?: (?:az |skoro )?(?:k podlaze|na podlahu|na zem))?|jde (?:az |skoro )?(?:k podlaze|na podlahu|na zem))|propadne (?:mi )?pedal)\b/;
    if (brakeClauses.some((s, i) => serviceBrakes(s, brakeClauses[i - 1] || '') || (redBrake.test(s) && (parkingReleased.test(s) || !/\b(?:parkovac\w*|rucni|parking|handbrake|parkbrems\w*|handbrems\w*|feststellbrems\w*|epb|brzdov\w* svet\w*|brake light bulb|rear brake lights?|brake lights?|bremslicht\w*)\b/.test(s.replace(/red brake light\b/,'red brake lamp')))))) return urgent('brake');
    if (lang === 'cs' && clauses.some(s =>
        /\b(?:(?:motorovy )?olej tlak (?:je )?(?:prilis )?nizky|(?:motorovy )?olej cervene (?:blika|sviti))\b/.test(s) &&
        !/\b(?:neni|nebyl|loni|po oprave|prevodovy)\b/.test(s))) return urgent('oil');
    // A report of lost engine lubrication is distinct from clearing fault codes.
    if (lang === 'cs' && clauses.some(s =>
        /\b(?:(?:motor|auto|vuz) (?:mi )?(?:vubec |uz )?nemaze|nemaze (?:mi )?(?:motor|auto|vuz))\b(?! (?:chyb\w*|zavad\w*|pamet\w*|kod\w*|historii|data|servis\w*))/.test(s) &&
        !/\b(?:proc by|co kdyz|jak poznat|neni pravda ze)\b/.test(s))) return urgent('oil');
    const redOil = /\b(?:cerven\w* (?:(?:kontrolk\w*|vystrah\w*|symbol) )?(?:(?:tlak\w* )?(?:motorov\w* )?olej\w*|mazani)|olej cerven\w* (?:vystrah\w*|kontrolk\w*)|red (?:engine )?oil (?:pressure|can|light|warning|symbol|lamp)|rote?[nrs]? (?:oel|ol)(?:druck\w*|lampe\w*|kanne\w*|warnung\w*)|(?:olejnick\w*|olejov\w* kontrolk\w*) (?:sviti |blika )?cerven\w*)\b/;
    const pressureWarning = /\b(?:sviti|blika|hlasi|vystraha) (?:mi )?(?:nizk\w* )?tlak\w* (?:motorov\w* )?oleje\b|\b(?:oil pressure (?:warning|light) (?:is )?(?:on|flashing)|(?:oel|ol)druckwarnung (?:ist an|leuchtet|blinkt))\b/;
    const movingOil = /\b(?:cervene (?:mi )?(?:blika|sviti) (?:mi )?(?:olejnicka|olej|kontrolka (?:tlaku )?oleje)|olej (?:v motoru )?nema tlak|motor (?:je |bezi )?bez tlaku oleje|oil (?:pressure light|can|light) (?:is )?(?:flashing|blinking|glowing) red|(?:oe|o)l(?:druckleuchte|kanne|lampe) (?:blinkt|leuchtet) rot)\b/;
    const lowPressure = /\b(?:nizk\w* tlak (?:motorov\w* )?oleje|low (?:engine )?oil pressure|(?:engine )?oil pressure (?:too )?low|(?:oel|ol)druck (?:ist )?(?:zu )?niedrig|niedrig\w* (?:oel|ol)druck)\b/;
    const oilStop = /\b(?:stop (?:tlak\w* (?:motorov\w* )?oleje|(?:engine )?oil pressure|(?:oe|o)ldruck)|(?:tlak\w* (?:motorov\w* )?oleje|(?:engine )?oil pressure(?: (?:warning|light))?|(?:oe|o)ldruck(?:warnung)?) (?:(?:hlasi|ukazuje|says|shows|reads|zeigt|meldet) )?stop)\b/;
    if (clauses.some(s=>oilStop.test(s.replace(/\bstart stop\b/g,' ')) || lowPressure.test(s) || movingOil.test(s) || pressureWarning.test(s) || redOil.test(s) && !/\b(?:red oil level|cerven\w* (?:kontrolk\w* )?hladin\w*|rote?[nrs]? (?:oel|ol)stand\w*)\b/.test(s))) return urgent('oil');
    if (deferredDanger) return urgent(deferredDanger);
    const redCool = /\b(?:rucicka|ukazatel) teploty (?:motoru |vody |chladici kapaliny )?(?:je |stoji |zustala )?v cerven(?:em|ym|e zone)\b|\b(?:(?:sviti|blika) (?:mi )?cerven\w* voda|cerven\w* (?:kontrolk\w*|vystrah\w*|symbol) (?:chladici kapal\w*|chlazen\w*|teplot\w*|teplomer\w*)|cerven\w* (?:(?:mi )?(?:blika|sviti) (?:mi )?)?(?:teplot\w* (?:motor\w*|vody)|teplomer\w*)|teplomer (?:mi )?(?:blika|sviti) cervene|red (?:(?:engine|coolant) )?(?:coolant|cooling(?: system)?|temperature) (?:warn\w*|light|lamp|symbol|icon)|red thermometer(?: symbol| icon)?|rot\w* (?:ku(?:e)?hl(?:mittel|wasser)|motortemperatur|temperatur)(?:warn\w*|leucht\w*|kontroll\w*)|rot\w* warn(?:leuchte|lampe|ung) (?:fur |fuer )?(?:ku(?:e)?hlmittel|motortemperatur))\b/;
    const overheats = /\b(?:prehr(?:iva|ejva) se (?:mi )?motor|motor (?:se )?(?:prehriva|prehrejva|prehral|vari)|(?:auto|vuz) (?:se )?(?:prehriva|prehrejva)|prehraty motor|vari (?:mi )?motor|engine (?:is |has )?overheat\w*|overheating engine|motor (?:ist |wird )?(?:uberhitzt|ueberhitzt|(?:viel )?zu heiss))\b/;
    // Coolant boiling or steam in the engine bay is distinct from water
    // vapour at the exhaust or from the climate control vents.
    const steamOrBoiling = [
      /\b(?:voda (?:mi )?vari|(?:zacala se varit|vari se) (?:mi )?voda pod kapotou|vari se (?:mi )?chladici kapalina|chladici kapalina (?:se )?vari|motor se (?:hrozne|silne) prehriva|(?:z ?pod kapoty|z motoru) (?:mi )?(?:(?:jde|unika|stoupa|se vali) (?:jen |pouze )?|kouri (?:jen|pouze) )?(?:bil[ayeou] )?par[ay]|(?:pod kapotou (?:je |se drzi )?(?:bil[ayeou] )?par[ay]|(?:bil[ayeou] )?par[auy] (?:zpod kapoty|z motoru))|teplota (?:motoru )?je v cervenem)\b/,
      /\b(?:coolant (?:is )?boiling|(?:engine |coolant )?temperature gauge (?:is )?in the red|steam (?:is )?(?:(?:coming|rising|escaping) )?(?:from )?(?:under (?:the |my )?(?:bonnet|hood)|(?:the )?engine bay))\b/,
      /\b(?:(?:kuhl|kuehl)(?:mittel|wasser) kocht|dampf (?:(?:kommt|tritt|steigt) )?(?:aus dem motorraum|(?:von )?unter der (?:motor)?haube)|(?:unter der (?:motor)?haube|aus dem motorraum) (?:steigt|kommt|tritt) dampf|(?:motortemperatur|temperaturanzeige) (?:ist |steht )?im roten bereich)\b/
    ];
    // Czech speakers also use “kouří” to describe escaping steam. Keep a
    // separate smoke/flame report above this branch, and explain both actions
    // if the driver cannot tell which emission they are seeing.
    if (lang === 'cs' && clauses.some(s => namedSteam.test(s))) {
      const result = urgent('cool');
      result.result.message += ' Pokud vidíte plameny či kouř nebo bezpečně nerozeznáte kouř od páry, opusťte vůz, vzdalte se od něj a v Česku volejte 150 nebo 112.';
      return result;
    }
    if (lang === 'cs' && clauses.some(s => /\b(?:(?:teplota(?: motoru)?|rucicka teploty|teplomer) (?:je )?na max(?:imu)?|teplomer (?:je )?v cervenem|teplota motoru (?:je )?v cervenem)\b/.test(s) &&
        /\b(?:para|pary)\b/.test(s) && !/\b(?:bez pary|zadna para|para (?:nejde|neni))\b/.test(s))) return urgent('cool');
    const electricCool = /\b(?:elektromobil\w*|plug in hybrid\w*|phev|enyaq\w*|elroq\w*|cupra born|(?:vw )?id ?[3457]|(?:trakcni|vysokonapetov\w*) bater\w*)\b/;
    // Bind the red indication to the cooling system, not a red fluid colour.
    const redWater = s => lang === 'cs' &&
      (!/\bcervena chladici kapalina\b/.test(s) || /\b(?:sviti|blika|hlasi|kontrolka|vystraha|stop|displeji)\b/.test(s) ||
        electricCool.test(q) && !/\b(?:g1[123]|g12evo|smichat|namichat|koupit|cena|dolit|barv\w*)\b/.test(s)) &&
      /\b(?:(?:voda|teplota(?: vody| motoru)?|chlazeni|chladici kapalina|kontrolka vody) (?:mi )?(?:sviti|blika) cervene|(?:sviti|blika) (?:mi )?(?:voda|teplota|chlazeni) cervene|cervena (?:kontrolka vody|chladici kapalina|voda na (?:palubce|displeji))|teplota (?:vody|motoru) (?:je )?v cerven(?:em|ym|e zone))\b/.test(s) &&
      !/\b(?:ostrikovac\w*|paliv\w*|v nafte|barva kapaliny|ma barvu|nemrznouci smes|prevodov\w*|nesviti|neblika)\b/.test(s);
    const majorLoss = {
      cs:/\b(?:(?:vytekla|utekla|unikla) (?:mi )?(?:vsechna |veskera |cela )?(?:chladici kapalina|voda z chladice)|(?:nemam|neni) (?:v motoru |v chladici |v nadrzce )?zadn(?:ou|a) chladici kapalin[au]|(?:uplne )?prazdna (?:expanzka|expanzni nadobka|nadobka chladici kapaliny)|(?:expanzka|expanzni nadobka) (?:je )?(?:uplne )?prazdna|praskla hadice a (?:mi )?tece chladici kapalina)\b/,
      en:/\b(?:(?:lost|leaked out) all (?:the |my )?coolant|(?:coolant (?:reservoir|tank)|expansion tank) (?:is )?(?:completely )?empty|all (?:the )?coolant (?:has )?(?:leaked|drained) out)\b/,
      de:/\b(?:(?:kuhlmittel(?:ausgleichsbehalter|behalter)|ausgleichsbehalter) (?:ist )?(?:ganz |vollig |komplett )?leer|(?:das )?(?:gesamte|ganze) kuhlmittel (?:ist )?ausgelaufen)\b/
    }[lang];
    const radiatorLoss = s => lang === 'cs' && (
      /\b(?:nemam (?:zadnou )?(?:vodu|kapalinu) v chladici|v chladici (?:neni|nemam) (?:zadnou |zadna )?(?:vodu|voda|kapalinu|kapalina)|chladic (?:je )?(?:uplne )?prazdny|vsechna voda z chladice je venku)\b/.test(s) ||
      /\b(?:z chladice (?:mi )?(?:tece|strika) (?:proudem )?(?:voda|kapalina)|(?:tece|strika) (?:mi )?proudem chladici kapalina|chladici kapalina (?:mi )?(?:tece|strika) proudem)\b/.test(s) ||
      /\b(?:praskla|rupla|spadla) (?:mi )?(?:hadice (?:od chladice|k chladici|chlazeni)|chladici hadice)\b/.test(s));
    const lostCoolant = clauses.some(s => (majorLoss.test(s) || radiatorLoss(s)) &&
      !/\b(?:neni prazdna|nevytekla|neunikla|bez uniku|not empty|nicht leer|brzdov\w*|ostrikovac\w*)\b/.test(s));
    if (lang === 'cs' && electricCool.test(q) && clauses.some(s =>
      (redWater(s) || lostCoolant || redCool.test(s) || /\b(?:chladic\w*|chlazen\w*)\b/.test(s) && /\b(?:stop|zastavte)\b/.test(s.replace(/\bstart stop\b/g,' '))) &&
      !/\b(?:prevodov\w*|bez pokynu|bez vystrah\w*)\b/.test(s))) {
      return {query:q,result:{...answer('Bezpečně zastavte, ukončete jízdní pohotovost a dál nejeďte. Zavolejte asistenci. Neotevírejte horký chladicí okruh, nic nedolévejte naslepo a nemanipulujte s vysokonapěťovými díly.',
        {title:'Závada chlazení elektromobilu nebo plug-in hybridu',href:guideHref('../rady-pro-ridice/elektromobil-omezil-vykon/#article-ev-hybrid-cooling',make),description:ui.guide}),noIntake:true,noTopicAI:true,drivingAdvice:true}};
    }
    if (lostCoolant) {
      const [message,title] = {
        cs:['Bezpečně zastavte a dál nejeďte. Při úplné ztrátě chladicí kapaliny motor znovu nestartujte. Horkou nádobku neotvírejte. Při úniku páry neotvírejte ani kapotu. Zavolejte asistenci.','Prázdná expanzní nádobka nebo rychlý únik'],
        en:['Stop safely and do not drive on. If all coolant has escaped, do not restart the engine. Do not open the hot reservoir or lift the bonnet if steam is escaping. Call roadside assistance.','Empty coolant reservoir or rapid leak'],
        de:['Sicher anhalten und nicht weiterfahren. Bei vollständigem Kühlmittelverlust den Motor nicht erneut starten. Den heißen Behälter nicht öffnen. Bei Dampfaustritt die Motorhaube geschlossen lassen. Pannenhilfe rufen.','Leerer Kühlmittelbehälter oder schneller Verlust']
      }[lang];
      return {query:q,result:{...answer(message,{title,href:guideHref('../rady-pro-ridice/ubyva-chladici-kapalina/#article-empty-coolant',make),description:ui.guide}),noIntake:true,noTopicAI:true,drivingAdvice:true}};
    }
    if (clauses.some(redWater)) return urgent('cool');
    if (clauses.some(s=>steamOrBoiling.some(re => re.test(s.replace(/\b(?:kein(?:en)?|ohne) dampf\b/g,' '))) || overheats.test(s) || redCool.test(s) && !/\b(?:transmission|gearbox|prevodov\w*|getriebe\w*|battery|batterie|bater\w*|high voltage|hochvolt\w*|vysokonap\w*)\b/.test(s))) return urgent('cool');
    const roadContext = /\b(?:na (?:dalnici|silnici|ceste|d\d+|parkovisti)|v (?:kolone|kopci|tunelu)|ve meste|pri jizde)\b/g;
    if (lang === 'cs' && clauses.some(s =>
        /^(?:(?:za jizdy|ted) )?(?:(?:auto|vuz) (?:mi )?vari|vari (?:mi )?(?:to|auto|vuz))(?: co (?:delat|ted|mam delat))?$/.test(
          s.replace(dtcPattern, ' ').replace(roadContext, ' ').replace(/ +/g,' ').trim().replace(/^(?:(?:kod|chyba|dtc) +)?a | +a$/g,'').trim()))) {
      const heat = urgent('cool');
      heat.result.message += ' Co ukazuje teploměr a jaké hlášení vidíte na displeji?';
      return heat;
    }
    if (lang === 'cs' && clauses.some(s =>
        /\b(?:hlasi|pise|hlaska|sviti) (?:mi )?(?:malo|nizk[au] hladin[au]|nedostatek) chladici kapaliny\b/.test(s))) {
      return {query:q,result:{...answer('Bezpečně zastavte a přečtěte celé hlášení. Při červené výstraze, pokynu STOP, přehřívání nebo úniku dál nejeďte. Horkou nádobku neotvírejte. Při nejasném pokynu zavolejte asistenci.',
        {title:'Nízká hladina chladicí kapaliny',href:guideHref('../rady-pro-ridice/ubyva-chladici-kapalina/',make),description:ui.guide}),noIntake:true,noTopicAI:true,drivingAdvice:true}};
    }
    // A code accompanied only by an unidentified red dashboard warning cannot establish what is wrong.
    const unspecified = /\b(?:cerven\w* (?:kontrolk\w*|vystrah\w*)|red (?:dashboard )?warning(?: light)?|rot(?:e|en|er|es)? warn(?:leuchte|lampe|ung))\b/;
    const contextOnly = /^(?:[pbcu][a-z0-9]{3,8}|\d{5}|sviti|mi|blika|na|palubce|displeji|jizde|pri|chyba|kod|dtc|a|the|is|on|my|dashboard|flashing|flashes|while|driving|fault|code|blinkt|leuchtet|im|cockpit|fehlercode|und)$/;
    if (clauses.some(s => unspecified.test(s) && s.replace(unspecified,' ').trim().split(/\s+/).every(w => !w || contextOnly.test(w)))) {
      const message = {
        cs:'Při neznámé červené výstraze bezpečně zastavte a přečtěte přesné hlášení. Jaký symbol svítí? Pokud nelze ověřit, že vůz smí pokračovat, dál nejeďte a volejte asistenci.',
        en:'For an unidentified red warning, stop safely and read the full message. Which symbol is lit? If you cannot confirm that it is safe to continue, do not drive on. Call roadside assistance.',
        de:'Bei einer unbekannten roten Warnung sicher anhalten und die genaue Meldung lesen. Welches Symbol leuchtet? Ist die Weiterfahrt nicht eindeutig zulässig, nicht weiterfahren und die Pannenhilfe rufen.'
      }[lang];
      return {query:q,result:{message,drivingAdvice:true,noIntake:true,items:stopHelp ? [fromAnchor(stopHelp,make)] : []}};
    }
    // A failure reported specifically on a braked trailer is a towing issue.
    // Do not infer a failure of the tow vehicle's service brakes.
    const trailerBrake = /\b(?:(?:prives|vozik) (?:mi )?(?:vubec )?nebrzdi|nebrzdi (?:pouze |jen )?(?:prives|vozik)|brzdy (?:na |u )?prives\w* (?:selhaly|nefunguji)|trailer brakes? (?:have |has |are |is )?(?:failed|not working)|(?:my |the )?trailer (?:has no brakes|won t brake)|bremsen (?:am|des|vom) anh(?:a|ae)nger\w* (?:sind |haben )?(?:ausgefallen|versagt)|anh(?:a|ae)nger bremst nicht)\b/;
    if (brakeClauses.some(s => trailerBrake.test(s))) {
      const guide = source.querySelector('a[data-warning-first-step][href*="/jizda-s-privesem-nebo-karavanem/"]') || stopHelp;
      const message = {
        cs:'Pokud na brzděném přívěsu nefungují brzdy, bezpečně zastavte a se soupravou dál nejeďte. Před další jízdou nechte zkontrolovat brzdy přívěsu.',
        en:'If the brakes on a braked trailer have failed, stop safely and do not continue towing. Have the trailer brakes checked before the next journey.',
        de:'Wenn die Bremsen eines gebremsten Anhängers ausfallen, sicher anhalten und mit dem Gespann nicht weiterfahren. Lassen Sie vor der nächsten Fahrt die Anhängerbremsen prüfen.'
      }[lang];
      return {query:q,result:{message,noIntake:true,items:guide ? [fromAnchor(guide,make)] : []}};
    }
    if (oilWentOutAtStart && !q.split(' ').some(w => w && !/^(?:pri|zapnuti|zapalovani|vidim|pred|nastartovanim|startem|se|rozsviti|jen|pouze|je|to|v|poradku|normalni|kdyz|mi|co|znamena|porucha|the|is|it|normal|that|my|when|i|turn|with|on|ignition|only|vor|dem|start|bei|eingeschalteter|zundung|zuendung|ist|es|das|der|die|normal|wenn|ich|sehe|nur)$/.test(w))) {
      const message = {
        cs:'Pokud kontrolka svítí jen při zapnutém zapalování a po nastartování ihned zhasne, může jít o běžnou kontrolu při startu. Ověřte průběh v návodu vozu. Pokud se červená výstraha objeví za chodu motoru, bezpečně zastavte, vypněte motor a dál nejeďte.',
        en:'If the light appears only with the ignition on and goes out as soon as the engine starts, this can be a normal start-up check. Check the handbook for your vehicle. If the red warning appears with the engine running, stop safely, switch off the engine and do not drive on.',
        de:'Leuchtet die Lampe nur bei eingeschalteter Zündung und erlischt sie direkt beim Motorstart, kann dies die normale Startkontrolle sein. Prüfen Sie die Betriebsanleitung. Erscheint die rote Warnung bei laufendem Motor, sicher anhalten, Motor abstellen und nicht weiterfahren.'
      }[lang];
      return {query:q,result:{message,noIntake:true,items:oilPressure ? [fromAnchor(oilPressure,make)] : []}};
    }
    if (oilReportedNormal && (!q || /^(?:(?:je|to|normalni|kdyz|mi|the|is|it|normal|that|ist|es|wenn|die|der|das)\s*)+$/.test(q))) {
      const message = {
        cs:'Svítí kontrolka oleje nyní při běžícím motoru, nebo zhasla hned po nastartování? Uveďte přesné hlášení a kdy se objevilo.',
        en:'Is the oil warning lit now with the engine running, or did it go out immediately after starting? What was the exact message and when did it appear?',
        de:'Leuchtet die Ölwarnung jetzt bei laufendem Motor oder ging sie direkt nach dem Start aus? Wie lautete die Meldung und wann erschien sie?'
      }[lang];
      return {query:q,result:{message,noIntake:true,items:stopHelp ? [fromAnchor(stopHelp,make)] : []}};
    }
    if (removed && !q && lang === 'cs' && /\b(?:olej\w*|mazani)\b/.test(input))
      return {query:q,result:{message:'Jaký symbol případně svítí? Napište jeho barvu a přesné znění hlášení. Pokud červená olejnička za jízdy svítila a pak zhasla, motor znovu nestartujte a ověřte příčinu s asistenční službou.',noIntake:true,items:stopHelp ? [fromAnchor(stopHelp,make)] : []}};
    if (smokeWasDenied && (!q || /^(?:(?:i|we|ich|wir|ted|nyni|aktualne|currently|jetzt|tam|dort)\s*)+$/.test(q))) {
      const message = {
        cs:'Co se právě děje? Napište, jestli cítíte spáleninu, vidíte páru nebo máte na displeji výstrahu. To, že teď nevidíte kouř, ještě neznamená, že je bezpečné jet dál.',
        en:'What is happening now? Tell us if you smell burning, see steam, or have a warning on the display. Not seeing smoke does not by itself mean it is safe to drive on.',
        de:'Was passiert gerade? Beschreiben Sie Brandgeruch, sichtbaren Dampf oder eine Warnung im Display. Wenn kein Rauch sichtbar ist, heißt das allein nicht, dass die Weiterfahrt sicher ist.'
      }[lang];
      return {query:q,result:{message,noIntake:true,noTopicAI:true,items:[]}};
    }
    if (removed && (!q || /^(?:the|an?|das|der|die|ein|eine|mi|mir)$/.test(q))) return {query:q,result:{message:texts.clarify,noIntake:true,items:stopHelp ? [fromAnchor(stopHelp,make)] : []}};
    if (lang==='cs' && clauses.some(s=>/\b(?:za jizdy|pri jizde)\b/.test(s) &&
        /\b(?:dvere (?:se )?(?:mi )?otevrely|otevrely (?:se )?(?:mi )?(?:posuvne )?dvere)\b/.test(s))) return urgent('openedDoor');
    if (lang==='cs' && /\b(?:ostrikovac\w*|sterac\w*)\b/.test(q) && clauses.some(s=>
        /\b(?:nevidim pres (?:celni )?sklo|pres (?:celni )?sklo (?:skoro )?nevidim)\b/.test(s))) return urgent('poorView');
    if (lang==='cs' && !/\b(?:vcera|drive|uz ne|uz je vse v poradku|po oprave uz)\b/.test(q)) {
      if (/\b(?:teplota(?: motoru| vody| chladici kapaliny)?|rucicka teploty) (?:mi )?(?:leze|stoupa|jde|vylezla|sla) (?:az )?do cerven[ey](?:ho)?\b/.test(q) &&
          !/\b(?:venkovni|prevodovk\w*|olej\w*|baterie|v kabine|klimatizac\w*)\b/.test(q)) return urgent('cool');
      if (/\b(?:pedal brzdy|brzdovy pedal|stojim na brzde (?:tak )?(?:mi )?pedal)\b.{0,48}\b(?:zajizdi|sjizdi|klesa|pada)\b (?:az )?(?:na podlahu|k podlaze|na zem)\b/.test(q)) return urgent('sinking');
      if (/\b(?:(?:ztuhl|ztuhnul|ztezkl) (?:mi )?volant|(?:ztuhlo|ztezklo) (?:mi )?rizeni)\b/.test(q) && /\b(?:najednou|v zatacce|uprostred zatacky|pri jizde)\b/.test(q)) return urgent('steering');
      if (/\b(?:pachne|smrdi)\b.{0,30}\bkolo\b/.test(q) && /\bsala (?:z nej )?(?:horko|zar)\b/.test(q)) return urgent('wheel');
      if (/\bod (?:\w+ ){0,3}kola jde (?:smrad|zapach) a je (?:hrozne |hodne )?(?:hork[ey]|rozpalene|rozpaleny)\b/.test(q)) return urgent('wheel');
      if (/\bdvere (?:se )?(?:(?:po zavreni|za jizdy) )?samy (?:odjisti|otevrou|otevrely)\b/.test(q)) return urgent('openedDoor');
      if (/\bsterace se (?:zastavily|(?:ani )?nehnou)\b/.test(q) && /\b(?:skoro (?:nic )?nevidim|nic nevidim|nevidim na cestu)\b/.test(q)) return urgent('poorView');
      if (/\b(?:koberec|koberecek|rohoz|rohozka)\b.{0,45}\b(?:posouva|klouze|zajizdi|vjela?) pod (?:brzdu|(?:brzdovy |spojkovy |plynovy )?pedal\w*|plyn)\b/.test(q)) return urgent('mat');
    }
    // Keep sudden steering changes separate from routine alignment enquiries.
    if (lang === 'cs' && clauses.some(s =>
        /\b(?:najednou|nahle|znicehonic|z niceho nic|prudce|silne)\b/.test(s) &&
        /\b(?:tahne|tahlo|tahnout|uhyba|strhava)\b(?: (?:mi|me|auto|vuz|volant|najednou|nahle|prudce|silne)){0,4} (?:doleva|doprava|vlevo|vpravo|(?:ke? |na )(?:jedne |jednu |leve |prave )?stran[eu])\b/.test(s) &&
        !/\b(?:neni pravda|kdyby|ve hre|simulace|prives|lano|odtahuje)\b/.test(s))) {
      const first = stoppedCar(input) ? 'Zůstaňte stát. ' :
        'Pevně držte volant, plynule zpomalte, a jakmile je to bezpečné, zastavte mimo provoz. ';
      return {query:q,result:{message:first+'Dál nejeďte. Zavolejte asistenční službu a domluvte odtah. V ČR vás linka 1224 spojí s asistencí vaší pojišťovny. Na horké kolo nesahejte.',
        noIntake:true, noTopicAI:true, drivingAdvice:true, items:[
          {title:'Auto najednou táhne ke straně',href:guideHref('../rady-pro-ridice/auto-tahne-ke-strane/#article-sudden-pull',make),description:ui.guide},
          roadsideHelp()
        ]}};
    }
    return {query:removed ? q : input};
  }

  // Handle explicit symptoms before a price, brand or DTC can obscure a warning.
  function driverQuestion(q, make) {
    function guide(slug) {
      if (slug === 'auto-ztraci-vykon') {
        return {title:'Ztráta výkonu – kdy přerušit jízdu', description:ui.guide,
          href:guideHref('../rady-pro-ridice/auto-ztraci-vykon/#article-now', make)};
      }
      const path = '../rady-pro-ridice/' + slug + '/';
      const link = source.querySelector('a[href="' + (firstStepLinks.get(path) || path) + '"]');
      if (link) return fromAnchor(link, make);
      const alternate = source.querySelector('a[href^="' + path + '"]');
      return alternate && fromAnchor(alternate, make);
    }
    const fireParts = q.split(/\b(?:ale|avsak|zato)\b/).map(observedCzechFireClause);
    if (fireParts.some(part => (/\b(hori|plameny|pozar)\b/.test(part) && /\b(auto|auta|vuz|vozu|motor\w*|kapot\w*|plameny)\b/.test(part)) ||
        (/\b(kour|kouri|dymi|dym)\b/.test(part) && /\b(z auta|z vozu|pod kapotou|zpod kapoty|z motoru|v kabine)\b/.test(part) && !/\b(vyfuk\w*|topeni)\b/.test(part)))) {
      return {...answer('Bezpečně zastavte, opusťte vůz se všemi cestujícími a vzdalte se od něj. V Česku volejte 150 nebo 112. Kapotu nezvedejte.', guide('kour-nebo-pozar-auta')),drivingAdvice:true,noTopicAI:true,noIntake:true};
    }
    if (/\b(nizky tlak oleje|tlak oleje|tlaku oleje)\b/.test(q) && /\b(nizk\w*|sviti|rozsvit\w*|blik\w*|varov\w*|hlasi|stop|kontrolk\w*)\b/.test(q)) {
      return answer('Při výstraze tlaku oleje bezpečně zastavte a vypněte motor. Nepokračujte v jízdě.', guide('cervena-vystraha-tlaku-oleje'));
    }
    if (/\bolejnick\w*\b/.test(q) && !readColours(q.split(' ')).length && !/\b(tlak\w*|hladin\w*)\b/.test(q)) {
      return lubricationResults(['mazani'], [], make, /\b(?:nevim|nepoznam|nerozeznam|neznam)\b/.test(q));
    }
    if (stopHelp && /\bstop\b/.test(q.replace(/\bstart stop\b/g, ''))) {
      return answer(ui.stop_warning, fromAnchor(stopHelp, make));
    }
    if (/\b(za jizdy|behem jizdy)\b/.test(q) && /\b(zdech\w*|chcip\w*|zhasl\w*)\b/.test(q) && /\b(auto|vuz|motor)\b/.test(q)) {
      return answer('Udržte kontrolu nad vozem a bezpečně zastavte. Pokud to lze bezpečně, zapněte výstražná světla.', guide('motor-za-jizdy-zhasl'));
    }
    if (/\b(nesviti|nefunguji|nejdou)\b/.test(q) && /\b(brzdovky|brzdov\w* svet\w*)\b/.test(q) && !/\b(prives\w*|vozik\w*|nosic\w*)\b/.test(q)) {
      return {...answer('S nefunkčními brzdovými světly nevyjíždějte. Za jízdy bezpečně odstavte vůz a domluvte se s asistenční službou.', guide('nesviti-brzdova-svetla-auta')),drivingAdvice:true,noTopicAI:true,noIntake:true};
    }
    if (/\b(za jizdy|behem jizdy)\b/.test(q) && /\b(bater\w*|akumulator\w*|dobijeni)\b/.test(q) && /\b(sviti|rozsvit\w*|blika\w*)\b/.test(q)) {
      return answer('Řiďte se přesným hlášením na displeji. Pokud vůz požaduje zastavení, bezpečně zastavte a zajistěte odbornou pomoc.', guide('kontrolka-dobijeni-za-jizdy'));
    }
    const loss = /\b(netahne|nejede do kopce|nema (?:to )?(?:tah|vykon)|ztratil\w* (?:tah|vykon)|ztraci vykon)\b/.test(q);
    const glow = /\b(zhavic\w*|zhaven\w*|spiral\w*)\b/.test(q);
    if ((glow || /\b(motor\w*|check engine|epc|kure)\b/.test(q)) && /\b(blik\w*|sviti|rozsvit\w*)\b/.test(q) &&
        (loss || /\b(cuka|skube|trese|vibruje)\b/.test(q))) {
      return answer('Při této kombinaci výstrahy a potíží s chodem motoru bezpečně zastavte, dál nejeďte a zavolejte asistenci. Samotná kontrolka neurčuje vadný díl.',
        guide(loss ? 'auto-ztraci-vykon' : 'sviti-nebo-blika-kontrolka-motoru'), diagnosticService);
    }
    if (/\b(dpf|gpf|opf|filtr\w* pevnych castic)\b/.test(q) &&
        (glow || loss || /\b(kontrolk\w* motoru|check engine|epc|sviti motor|blika motor|nouzov\w* rezim)\b/.test(q)) &&
        !/\b(cerven\w*|prehri\w*|olejnick\w*)\b/.test(q)) {
      return answer('Při další výstraze závady nebo ztrátě výkonu regenerační jízdu nezkoušejte. Bezpečně zastavte a zavolejte asistenci. Sdělte přesné znění všech hlášení.',
        guide('cisteni-vyfukovych-plynu'), diagnosticService);
    }
    const explicitCode = faultCodes(q).length > 0;
    if (!explicitCode && /^(?:(?:moje )?(?:auto|motor|skodovka|octavie|fabie) )?(?:mi )?(?:nechce (?:chytnout|chytit|nastartovat|naskocit)|nechyta|nechytne|netoci|toci ale nechytne|toci a nechyta)$/.test(q)) {
      return answer('Co se stane při pokusu o start? Rozlište, jestli startér vůbec netočí, nebo točí a motor nenaskočí.', guide('auto-nestartuje'));
    }
    if (loss && !explicitCode && /\b(ztratil\w* tah|nejede do kopce|nema (?:to )?tah)\b/.test(q) && !/\b(nahod\w*|obcas|nekdy|elektromobil\w*)\b/.test(q)) {
      return answer('Zaznamenejte, kdy vůz ztrácí výkon a co přesně hlásí displej. Pokud nelze vůz bezpečně ovládat, bezpečně zastavte a volejte asistenci.', guide('auto-ztraci-vykon'), diagnosticService);
    }
    if (!explicitCode && /\b(vymenili|vymene|vymeneno)\b/.test(q) && /\bskl[ao]\b/.test(q) && /\b(kamer\w*|lane assist)\b/.test(q) && /\b(nefunguje|nejde|nedostupn\w*)\b/.test(q)) {
      return answer('Po výměně skla ověřte, zda výrobce požaduje kalibraci přední kamery a zda byla provedena. Připravte přesné hlášení z displeje.',
        guide('vymena-celniho-skla-a-kalibrace-kamery'), serviceLink('serizeni-kalibrace-jizdnich-asistentu'));
    }
    if (gearboxWords.test(q) && (!explicitCode || /\b(neradi|nejde zaradit|vypadl pohon|zpatecka neni|nouzov\w*|jet|dojet|pokracovat)\b/.test(q)) && /\b(chyb[auy]|zavad[auy]|poruch[auy]|nouzov\w*|neradi|nejde zaradit|vypadl pohon|zpatecka neni)\b/.test(q) &&
        (!costWords.test(q) || /\b(jet|jizd\w*|pokracovat|neradi|vypadl pohon)\b/.test(q))) {
      return answer('Co přesně píše displej? Při pokynu k zastavení nebo výpadku pohonu bezpečně zastavte, dál nejeďte a volejte asistenci. V ostatních případech se řiďte celým hlášením a návodem vozu.',
        guide('prevodovka-dsg-nebo-s-tronic-hlasi-zavadu'),
        ...(/\b(?:dq ?381|0gc)\b/.test(q) && /\b(?:nekter\w* stupn\w*|lich\w*|sud\w*|snimac\w*|mechatron\w*)\b/.test(q)
          ? [{title:'DSG DQ381: některé stupně chybí a převodovka hlásí závadu',
              href:guideHref('../rady-pro-ridice/prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/#article-dq381-position-sensors',make),description:ui.guide}] : []),
        diagnosticService);
    }
  }

  function codeQuestion(q, codes) {
    const [guide, service, contact] = codes.items;
    // “V ODIS stojí 01314” quotes the scan; a price is being asked only
    // when a price word remains after removing that reporting expression.
    const priced = costWords.test(q.replace(/\b(?:v|ve|na) (?:odis\w*|vcds|protokolu|vypisu|displeji|diagnostice) stoji\b/g, ' '));
    if (/\b(jet|dojet|jezdit|pokracovat|jizde)\b/.test(q)) {
      return {drivingAdvice:true, ...answer('Samotný kód nestačí k posouzení bezpečnosti jízdy. Řiďte se výstrahou na displeji a návodem vozu. Při pokynu k zastavení bezpečně zastavte a nepokračujte v jízdě. ' + codes.message, guide, service, contact)};
    }
    const wantsPart = /\bobjedn\w*\b/.test(q) && /\b(dil\w*|civk\w*|snimac\w*|cidlo|cidla|radar\w*|ventil\w*|cerpadl\w*|zhavic\w*|svick\w*|spojk\w*|baterii|katalyzator\w*|filtr\w*|jednotk\w*)\b/.test(q) &&
      !/\b(termin\w*|rezerv\w*|objednat se|se objednat|objednat (?:se |auto |vuz )?na)\b/.test(q);
    if (!wantsPart && /\b(objedn\w*|termin\w*|rezerv\w*)\b/.test(q) && !priced) {
      return answer('Pro objednání si připravte VIN a celý výpis závad. Termín potvrdí kancelář servisu.', booking, service, guide);
    }
    if (!priced || quantityQuestion.test(q)) return codes;
    if (codes.multiple || (diagnosis.test(q) && (adjustment.test(q) || geometry.test(q)))) {
      return answer('Pro společnou nabídku potřebujeme VIN a celý výpis včetně názvů řídicích jednotek. ' + codes.message, booking, service, guide);
    }
    if (['camera', 'alignment', 'radar'].includes(codes.area) && /\b(kalibr\w*|seriz\w*)\b/.test(q) && !/\b(oprav\w*|vymen\w*)\b/.test(q)) {
      return answer('Jde o cenu kalibrace jednoho systému. Potřebu kalibrace ověříme podle vozu a výpisu závad. ' + codes.message,
        rate('kalibrace-asistent', 'Kalibrace asistenčního systému'), guide, serviceLink('serizeni-kalibrace-jizdnich-asistentu'));
    }
    if (/\b(oprav\w*|vymen\w*)\b/.test(q) || !/\b(diagnostik\w*|vycteni|nacteni|(?:zjisteni|zjistit|hledani|najit|overeni) (?:skutecne )?pricin[uy])\b/.test(q)) {
      return answer('Samotný kód k určení ceny opravy nestačí. Pro nabídku připravte VIN a celý výpis závad včetně názvu řídicí jednotky a přesného znění chyby.', booking, service, guide);
    }
    if (/\b(vycteni|nacteni)\b/.test(q)) return answer('Jde pouze o načtení paměti závad.', readoutRate(), guide, service);
    const gearbox = dualClutch.test(q) || ['clutch','dq250','gearbox'].includes(codes.area);
    const scope = gearbox ? 'Cena platí pro základní diagnostiku převodovky DSG nebo S tronic.' : 'Cena platí pro základní diagnostiku.';
    return answer(scope + ' Cenu opravy lze určit až po ověření příčiny. ' + codes.message,
      gearbox ? rate('diagnostika-dsg','Základní diagnostika DSG / S tronic') : diagnosticRate(), guide, service);
  }

  // Use only service names and sizes we recognise. Customer text (including
  // a VIN, registration or phone number) must never be copied into a draft.
  const orderWords = /\b(objedn\w*|termin\w*|poptav\w*|nabidk\w*|potrebuji|potrebuju|chtel bych|chtela bych|chci)\b/;
  const adjustment = /\b((?:z)?kalibr\w*|seriz\w*|serid\w*)\b/;
  const accessories = /\b(kamer\w*|radar\w*|acc|adas|lane assist|front assist)\b/;
  const lights = /\b(svetl\w*|matrix|mlhov\w*|xenon\w*|halogen\w*|laser\w*)\b/;
  const geometry = /\b(geometri\w*|sbihavost\w*)\b/;
  const diagnosis = /\b(diagnostik\w*|vycteni zavad|nacteni zavad)\b/;
  const oilService = /\b(olejovy servis|servis oleje|olej a filtr\w*|oleje (?:a |i |s )?filtr\w*|olej s filtr\w*)\b/;
  function transmissionName(q) {
    return /\bs ?tronic\b/.test(q) ? ' S tronic' : dualClutch.test(q) ? ' DSG' : '';
  }
  function calibrationPart(q) {
    const camera = /\b(kamer\w*|lane assist)\b/.test(q);
    const radar = /\b(radar\w*|acc)\b/.test(q);
    return camera && radar ? 'přední kamery a radaru' : camera ? 'přední kamery' : radar ? 'radaru' : 'asistenčního systému';
  }

  // Keep the scope of a quotation explicit, especially when two table rows apply.
  async function workshopQuote(q, make) {
    if (!czech || quantityQuestion.test(q)) return;
    const cost = costWords.test(q);
    const has = re => re.test(q);
    const guide = (slug, title) => ({title, href:guideHref('../rady-pro-ridice/'+slug+'/',make), description:ui.guide});
    const clear = has(/\b(?:(?:vy|s)?maz(?:at|ani)|smaznout|reset(?:ovat|ovani)?|vynul\w*|nulov\w*)\b/);
    if (clear && has(/\b(?:servisn\w* (?:interval\w*|ukazatel\w*|prohlidk\w*)|interval\w* (?:olej\w*|servis\w*)|reset(?:ovat)? servis[u]?|olejov\w* servis\w*)\b/)) {
      return {...answer('Samostatná cena vynulování servisního ukazatele není v ceníku uvedena. Pro nabídku pošlete VIN a napište, zda jde o olejový servis, nebo servisní prohlídku. Vynulování ukazatele samo nepotvrzuje provedení údržby.',
        booking, guide('servisni-intervaly','Servisní intervaly a ukazatel údržby')), noIntake:true};
    }
    if (cost && clear && has(/\b(?:chyb\w*|zavad\w*|dtc)\b/)) {
      return {...answer('Samostatná cena za smazání závad v ceníku uvedena není. Cenu ověří kancelář podle požadavku. Před vymazáním uložte celý výpis. Samotné smazání neodstraní příčinu závady.',
        booking, fromAnchor(diagnosticGuide,make), diagnosticService), noIntake:true};
    }
    if ((cost || orderWords.test(q) || has(/\b(?:cistit|vycistit|cisteni) (?:dpf|gpf|opf|filtr\w* pevnych castic)\b/)) && has(/\b(?:dpf|gpf|opf|filtr\w* pevnych castic)\b/) && has(/\b(?:cisteni|vycist\w*|cistit|regenerac\w*|vypal\w*)\b/)) {
      return {...answer('Regenerace spaluje zachycené saze. Nespalitelný popel ve filtru zůstává. V ceníku není samostatná sazba za čištění filtru ani za servisní regeneraci. Pošlete VIN, příznaky a případný výpis závad. Servis ověří možnosti a cenu podle konkrétního vozu.',
        booking, guide('cisteni-vyfukovych-plynu','Filtr pevných částic a regenerace')), noIntake:true};
    }
    if (!cost) return;
    const radar = has(/\bradar\w*\b/);
    if (radar && !adjustment.test(q) && has(/\b(?:cen[ayu]|kolik|stoji|vyjde)\b/) &&
        withoutVehicle(q).split(' ').filter(Boolean).every(w => /^(?:a|na|u|pro|predn\w*|radar\w*|acc|cca|cena|cenu|stoji|bude|stat|vyjde|kolik|za|co|je|samotn\w*|me|prosim)$/.test(w))) {
      return {...answer('Myslíte cenu radarového snímače, jeho výměnu, nebo kalibraci ACC? Pro cenu dílu či výměny potřebujeme VIN. Kalibrace má v ceníku vlastní položku.',
        serviceLink('serizeni-kalibrace-jizdnich-asistentu'), booking), intake:{label:'Radar', choices:[
          ['Cena kalibrace', 'Cena kalibrace radaru ACC', /^(?:kalibrac[ei]|serizeni)$/],
          ['Cena výměny', 'Cena výměny radaru', /^(?:vymen[auy]|dil|snimac)$/]]}};
    }
    if (radar && has(/\b(?:dil\w*|snimac\w*|vymen\w*|novy|noveho)\b/) && !adjustment.test(q) && !has(/\bpo (?:vymen\w*|oprav\w*)\b/)) {
      return {...answer('Cenu radarového snímače a rozsah výměny ověříme podle VIN a výbavy. Cena kalibrace nezahrnuje náhradní díl ani jeho výměnu.', booking, serviceLink('serizeni-kalibrace-jizdnich-asistentu')), noIntake:true};
    }
    // Compound requests for alignment, headlamp adjustment and roller tests.
    // Avoid counting a previous repair or an explicitly excluded job as an order.
    if (has(/\b(?:nebo|bez|nechci|nepotrebuji|pouze|jen|po (?:vymen\w*|oprav\w*) (?:svet\w*|lamp\w*|tlumic\w*|brzd\w*))\b/)) return;
    const parts = [];
    if (geometry.test(q)) {
      const id = requestedRate(q);
      parts.push(id ? [id] : [null, section('geometrie','Varianty geometrie')]);
    }
    if (has(/\btest\w* (?:ucinku )?brzd\b/)) parts.push(['test-brzd']);
    if (has(/\btest\w* tlumic\w*\b/)) parts.push(['test-tlumicu']);
    if (has(/\b(?:svetel|svetl\w*|mlhov\w*|xenon\w*|halogen\w*|matrix|laser\w*)\b/) &&
        !has(/\b(?:s|se) (?:matrix |full )?(?:led |xenonov\w* |halogenov\w* |laserov\w* )?svetl(?:y|omety)\b/) &&
        (adjustment.test(q) || has(/\b(?:led|matrix|halogen\w*|xenon\w*|laser\w*|mlhov\w*)\b/)) && !has(/\b(?:vymen\w*|oprav\w*|demont\w*|montaz\w*)\b/)) {
      const id = requestedRate('serizeni ' + q.replace(/\b(?:geometri\w*|sbihavost\w*)\b/g,' '));
      parts.push(id?.startsWith('svetlomety-') ? [id] : [null,serviceLink('serizeni-svetlometu')]);
    }
    if (parts.length < 2) return;
    const list = await approvedPrices().catch(() => null);
    const links = parts.map(([id, fallback]) => {
      const title = id && list?.getElementById('polozka-'+id)?.querySelector('th')?.textContent.trim();
      return title ? rate(id,title) : fallback;
    }).filter(Boolean);
    return {...answer('Každý úkon se oceňuje zvlášť. Pro celkovou nabídku nám pošlete VIN a všechny požadované práce.', ...links, booking, serviceLink('cenik')), noIntake:true};
  }

  function workRequest(q, make) {
    if (quantityQuestion.test(q) || (!costWords.test(q) && !orderWords.test(q))) return;
    const tasks = [];
    const fields = [];
    const gearbox = gearboxWords.test(q);
    const motor = /\bmotor(?:u|ovy|oveho|ovem)?\b/.test(q);
    const both = motor && gearbox && (/\b(?:a|i|plus|zaroven|vcetne) (?:take |v |do )?(?:motor\w*|prevodov\w*|dsg|s ?tronic|automat\w*)\b/.test(q) ||
      /\b(?:v motoru|motorovy olej) (?:v )?(?:prevodov\w*|dsg|s ?tronic|automat\w*)\b/.test(q));
    const oil = oilService.test(q) || (/\bolej\w*/.test(q) && /\b(vymen\w*|proplach\w*)/.test(q));
    const axle = /\b(haldex\w*|haldeks\w*|diferencial\w*|rozvodov(?:k|c)\w*|uhlov\w* prevod\w*)\b/.test(q);
    const drive = /\b(4 ?x ?4|4 ?motion|quattro|quatro|qatro|ctyrkol\w*)\b/.test(q);
    const otherOil = axle || (drive && !motor && !gearbox);
    const filters = /\bfiltr\w*\b/.test(q);
    const diag = diagnosis.test(q);
    const calibration = adjustment.test(q) && (accessories.test(q) ||
      (/\b(?:z)?kalibr\w*/.test(q) && !lights.test(q) && !gearbox));
    if (otherOil && /\bolej\w*/.test(q) && !/\b(unik\w*|tlak\w*|tece|oprava|opravy)\b/.test(q)) {
      const unit = /\bhald(?:ex|eks)\w*/.test(q) ? 've spojce Haldex' :
        /\b(diferencial\w*|rozvodov(?:k|c)\w*)\b/.test(q) ? 'v rozvodovce či diferenciálu' :
        /\buhlov\w* prevod\w*/.test(q) ? 'v úhlovém převodu' : 'v pohonu všech kol';
      tasks.push('výměnu oleje ' + unit);
      fields.push('Které části pohonu se požadavek týká', 'Datum a nájezd při poslední výměně náplně');
      if (!diag && !geometry.test(q) && !calibration && !/\b(rozvody|rozvodu|klim\w*)\b/.test(q)) {
        return {...quote('U pohonu všech kol ověříme, kterého olejového okruhu se výměna týká.',
          {title:'Údržba pohonu 4×4', href:guideHref('../rady-pro-ridice/udrzba-pohonu-4x4/', make), description:ui.guide}),
          intake:{label:'Pohon všech kol', request:tasks[0], fields, price:'Cena výměny oleje ' + unit}};
      }
    }
    if (oil && !otherOil) {
      if (motor || !gearbox) {
        tasks.push('výměnu motorového oleje' + (filters ? ' a filtrů' : ''));
        fields.push('Které filtry chcete vyměnit', 'Kdy se naposledy měnil motorový olej');
      }
      if (gearbox && (!motor || both)) {
        tasks.push('výměnu oleje v převodovce' + transmissionName(q));
        fields.push('Typ převodovky, pokud ho znáte', 'Poslední výměna oleje v převodovce a nájezd při výměně');
      }
    }
    if (diag) {
      if (both && !oil) tasks.push('diagnostiku motoru a převodovky' + transmissionName(q));
      else tasks.push(gearbox && !oil ? 'diagnostiku převodovky' + transmissionName(q) : 'diagnostiku vozu');
      fields.push('Popis potíží a přesné hlášení na displeji');
    }
    if (geometry.test(q)) {
      tasks.push(/\bser(?:id|iz)\w*/.test(q) ? 'seřízení geometrie' : 'kontrolu geometrie');
      fields.push('Předchozí zásahy do podvozku');
    }
    if (calibration) {
      tasks.push('kalibraci ' + calibrationPart(q));
      fields.push('Systém, hlášení a předchozí zásahy do skla, podvozku nebo snímače');
    }
    if (lights.test(q) && adjustment.test(q)) tasks.push('seřízení světel');
    if (/\b(vymen[ayu]|vymenit) (?:predniho |celniho )?skl[ao]\b/.test(q)) tasks.push('výměnu skla');
    if (/\bklim\w*/.test(q) && !/\bdiagnostik\w* klim\w*/.test(q)) tasks.push('servis klimatizace');
    if (/\brozvod(?:y|u|um|ech)\b/.test(q)) {
      tasks.push('výměnu rozvodů');
      fields.push('Kdy a při jakém nájezdu se měnily rozvody');
    }
    if (/\brozvod(?:y|u|um|ech)\b/.test(q) && /\b(pump\w*|vodni\w* cerpadl\w*|material\w*|dil[yua]|komplet\w*)\b/.test(q)) {
      const pump = /\b(pump\w*|cerpadl\w*)\b/.test(q);
      const motorType = q.match(/\b(tdi|tsi)\b/)?.[0].toUpperCase();
      const request = tasks.join(' a ') + (motorType ? ' pro motor ' + motorType : '') + (pump ? ' včetně vodního čerpadla' : ' včetně materiálu');
      return {...quote('V ceníku je pouze práce pro vybrané motory. Celkovou cenu včetně dílů ověříme podle vozu.', serviceLink('vymena-rozvodu')),
        intake:{label:'Rozvody', request, fields, choices:[]}};
    }
    if (tasks.length === 1 && !costWords.test(q) && /\brozvod(?:y|u)\b/.test(q)) {
      return answer('Pro nabídku výměny rozvodů potřebujeme VIN a aktuální nájezd. Termín potvrdí kancelář servisu.', booking, serviceLink('vymena-rozvodu'));
    }
    const combined = tasks.length > 1 || (diag && both && !oil);
    if (combined) {
      const request = tasks.join(', ').replace(/, ([^,]+)$/, ' a $1')
        .replace('seřízení geometrie a seřízení světel', 'seřízení geometrie a světel');
      const result = tasks.length === 2 && geometry.test(q) && lights.test(q) && adjustment.test(q)
        ? answer('Pro ' + request + ' nám pošlete VIN, aktuální nájezd a typ světlometů, pokud ho znáte. Připravíme společnou nabídku.', booking, serviceLink('geometrie-vozidla'), serviceLink('serizeni-svetlometu'))
        : quote('Pro ' + request + ' připravíme společnou nabídku podle rozsahu prací.', serviceLink('cenik'));
      return {...result, intake:{label:'Více úkonů', request, fields:[...fields, 'Další požadované práce']}};
    }
    if (oil && !otherOil && (!gearbox || motor) && !/\b(dekarboniz\w*|unik\w*|tlak\w*|prevodov\w*|proplach\w*)\b/.test(q)) {
      const result = quote('Cena závisí na motoru, oleji a výběru filtrů. Uveďte, které filtry chcete vyměnit.');
      return {...result, intake:{label:'Olejový servis', request:tasks[0], fields, choices:[
        ['Včetně filtrů', 'Cena výměny motorového oleje a filtrů', /^(?:(?:i |vcetne |s )?filtr(?:y|u|ama)|i s filtry)$/],
        ['Jen převodovka', 'Cena výměny oleje v převodovce', /^(?:v prevodovce|prevodovka)$/],
        ['Motor i převodovka', 'Cena výměny oleje' + (filters ? ' a filtrů' : '') + ' v motoru i převodovce', /^(?:i (?:v )?prevodovce|i prevodovka|i s prevodovkou)$/]
      ]}};
    }
  }

  // The keyboard may join a tyre name and a size. Split only tyre words;
  // never split arbitrary letters and digits in a model name or fault code.
  function tyreSizeText(q) {
    return q.replace(/\b(pneu(?:matik[a-z]*?|servis[a-z]*?)?|gum[a-z]*?|kol(?:a|o|ech)?|raf(?:ek|ku|ky)|prezuti)(?=(?:z?r ?)?\d)/g, '$1 ')
      .replace(/(\b\d{3} \d{2}) *(z?r) *(?=\d)/g, '$1 $2')
      .replace(/\b(1[3-9]|2[0-3])(?=palc[a-z]*\b|ky\b)/g, '$1 ');
  }
  // Published tyre operations are priced per set of four. A count is
  // never a rim diameter, and we cannot prorate a set on the customer's behalf.
  const tyreCount = /\b(\d{1,3}|jedn\w*|dv[aeiou]\w*|tri|tremi|ctyr\w*|pet\w*|sest\w*|sedm\w*|osm\w*|devet\w*|deset\w*) *(?:x *)?(?:(?:letni\w*|zimni\w*|celorocni\w*|kompletn\w*|cel[aye]\w*|nov[aye]\w*) +)*(?:kus\w*|ks|kol(?:a|o|em|y)?|pneu(?:matik\w*)?|gum\w*)\b/g;
  const tyrePair = /\b(?:par(?:u|em)? (?:kol|pneu\w*|gum\w*)|(?:jediny|jedinou) (?:kolo|pneu\w*|gumu))\b/g;
  // Also accept “pneumatiky 5x R17”. Do not interpret 4x4 as a quantity.
  const timesCount = /\b(\d{1,3}) *x(?= |$)(?! *\d{1,2}\b)/g;
  // These expressions are only consulted in a tyre enquiry. Dash punctuation
  // and diacritics have already been normalized by the time the query arrives.
  const countedLater = /\b(?:mam jich|jich mam|je jich|jich je|celkem jich (?:je|mam)|pocet(?: kusu| kol| pneumatik)?) +(\d{1,3}|jed(?:en|no|nu|na)|dva|dve|tri|ctyri|pet|sest|sedm|osm|devet|deset)\b/g;
  const oneAxle = /\b(?:(?:jen(?:om)?|pouze) (?:na )?(?:(?:jedn\w*|predni|zadni) naprav\w*|vpredu|vzadu|predni (?:kola|pneu\w*)|zadni (?:kola|pneu\w*)))\b/g;
  const spareWheel = /\brezerv(?:a|y|u|ou|e|n(?:i|im|iho|imu|ich|imi) (?:kol(?:o|a|u|em|y|ech)|pneu\w*))\b/g;
  function includesSpare(q) {
    return q.replace(/\bbez (?:(?:dojezdove )?rezervy|rezervni(?:ho kola| pneumatiky))\b|\b(?:rezervu|rezervni (?:kolo|pneumatiku)) (?:nechci|neprezouvat|nepocitat)\b/g,'').search(spareWheel) !== -1;
  }
  function nonStandardTyreCount(q) {
    return [...q.matchAll(tyreCount), ...q.matchAll(timesCount), ...q.matchAll(countedLater)].some(m => !/^(?:4|ctyr(?:i|ech|mi)?)$/.test(m[1])) ||
      q.search(tyrePair) !== -1 || q.search(oneAxle) !== -1 || includesSpare(q);
  }
  function rimSizes(q) {
    const sizes = new Set();
    // An explicit diameter outside the common range must not disappear
    // next to another axle's R17. The last tariff has no upper limit.
    for (const m of q.matchAll(/\bz?r *(\d{2})\b/g)) sizes.add(Number(m[1]));
    let lastSizeEnd = -1;
    for (const match of q.matchAll(/\b(?:z?r *)?(1[3-9]|2[0-3])\b/g)) {
      const before = q.slice(0, match.index), after = q.slice(match.index + match[0].length);
      if (!/^(?:z?r)/.test(match[0]) && /^ *(?:ks|kus\w*|hod\w*|min(?:ut\w*)?)\b/.test(after)) continue;
      // A time, year or count by itself does not identify a rim diameter.
      if (/^(?:z?r)/.test(match[0]) || /^ (?:palc[a-z]*|ky)\b/.test(after) ||
          /\b(?:pneu(?:matik[a-z]*)?|gum[a-z]*|kol[a-z]*|raf[a-z]*|prezu[a-z]*|pneuservis[a-z]*|rozmer[a-z]*) $/.test(before) ||
          (lastSizeEnd >= 0 && /^ (?:a |nebo |vzadu |vpredu |zadni |predni )?$/.test(q.slice(lastSizeEnd, match.index)))) {
        sizes.add(Number(match[1]));
        lastSizeEnd = match.index + match[0].length;
      }
    }
    return sizes;
  }
  function tyreQuery(mode, size, category = '') {
    const task = mode === 'kola' ? 'výměny kompletních kol' : mode === 'pneu' ? 'přezutí pneumatik' : 'přezutí';
    return 'Cena ' + task + (size ? ' R' + size : '') + (category ? ' ' + category : '');
  }
  const largeSUV = /\b(velk\w* suv|q7|q8|q9|touareg\w*)\b/;
  function tyreQuestion(q) {
    if (!costWords.test(q) && !orderWords.test(q)) return;
    q = tyreSizeText(q);
    if (!/\b(prezu\w*|pneuservis\w*|pneu r?\d{2}|kola za kola|(?:cela|celych|kompletn\w*) kol\w*|vymen\w* (?:pneu\w*|kol|gum\w*))\b/.test(q) ||
        /\b(oprav\w*|defekt\w*|likvidac\w*|disku kol|lozisk\w*|snimac\w*)\b/.test(q)) return;
    const wheels = /\b((?:kompletn\w*|cel\w*) kol\w*|kola za kola|na (?:vlastnich |druhych )(?:discich|rafcich))\b/.test(q);
    const tyres = /\b(?:pneu(?:matik\w*)?|gum\w*)\b/.test(q) && /\b(prezu\w*|vymen\w*)\b/.test(q);
    const mode = wheels ? 'kola' : tyres ? 'pneu' : '';
    const sizes = rimSizes(q);
    const size = sizes.size === 1 ? [...sizes][0] : 0;
    const large = largeSUV.test(q);
    const suv = !large && /\bsuv\b/.test(q);
    const suffix = (size ? ' R' + size : '') + (large ? ' velké SUV' : suv ? ' SUV' : '');
    const request = (wheels ? 'výměnu kompletních kol' : tyres ? 'přezutí pneumatik na ráfcích' : 'přezutí') + suffix;
    const intake = {label:'Pneuservis', request, tyres:{mode,size,large,suv}, fields:['Rozměr pneumatik na obou nápravách', 'Jsou pneumatiky již na druhé sadě ráfků?'], choices:[]};
    const link = section('pneuservis','Ceník pneuservisu');
    const page = serviceLink('prezuti-a-prodej-pneumatik-pro-vas-vuz');
    if (sizes.size > 1 || (size && (size < 10 || size > 35)) || nonStandardTyreCount(q) || /\b(uskladn\w*|tpms|myti|vyvaz\w*|geometri\w*|diagnostik\w*)\b/.test(q)) {
      delete intake.tyres;
      if (/\buskladn\w*/.test(q)) intake.request += ' a uskladnění';
      if (geometry.test(q)) intake.request += ' a kontrolu geometrie';
      intake.fields.push('Počet kol a další služby, které chcete zahrnout do ceny');
      return {...quote('Ceníkové sazby platí pro čtyři kola. Pro tuto kombinaci ověříme cenu podle počtu kol, rozměrů a rozsahu práce.', link), intake};
    }
    if (mode && !size && !large && !suv) {
      intake.awaitTyreSize = true;
      for (const diameter of [16,17,18]) intake.choices.push(['R' + diameter, tyreQuery(mode, diameter)]);
    }
    if (!wheels) intake.choices.push(['Celá kola', 'Cena výměny kompletních kol' + suffix, /^(?:(?:cela|kompletni|cele|komplet) kola|kola za kola|(?:uz )?na (?:discich|rafcich))$/]);
    if (!tyres || wheels) intake.choices.push(['Přezout pneumatiky', 'Cena přezutí pneumatik' + suffix, /^(?:pneu|pneumatiky|gumy|jen gumy|stejne (?:disky|rafky)|bez disku)$/]);
    if (!large) intake.choices.push(['Velké SUV', tyreQuery(mode, size, 'velké SUV')]);
    if (suv) intake.choices.push(['Ostatní SUV', tyreQuery(mode, size)]);
    if (!mode || (!size && !large) || suv) {
      const prompt = !mode ? 'Máte druhou sadu kompletních kol, nebo potřebujete přezout pneumatiky na stejných ráfcích?' :
        suv ? 'U velkých SUV (Audi Q7, Q8, Q9 a VW Touareg) platí samostatná sazba. Vyberte kategorii vozu.' :
        'Jaký je průměr ráfku? Vyberte rozměr nebo napište jen číslo, třeba 17. Můžete zadat i celý rozměr, např. 225/45 R17.';
      return {...answer(prompt, link, page, booking), intake:{...intake, clarify:prompt}};
    }
    const band = large || size >= 21 ? 23 : [16,18,20].find(max => size <= max);
    const item = rate((wheels ? 'kola-vymena-' : 'pneu-') + band,
      (wheels ? 'Výměna kompletních kol' : 'Přezutí pneumatik') + suffix);
    const scope = wheels ? 'Pneumatiky zůstávají na ráfcích. Případné vyvážení a mytí se domlouvá zvlášť.' :
      'Cena zahrnuje přezutí na ráfcích, standardní vyvážení včetně závaží a strojní mytí kol.';
    return {...answer(scope + (large || size >= 21 ? '' : ' Pro velká SUV platí jiná sazba.'), item, link, page, booking), intake};
  }

  const officePhone = '+420 605 399 448';
  const workshopPhone = '+420 608 313 437';
  const phones = 'Kancelář a objednání ' + officePhone + ', servis ' + workshopPhone + '.';
  const contactAddress = directions.find(x => x.href.endsWith('#adresa-provozovny'));
  const workshop = {title:'Kontakt na servis', href:'../kontakt/#kontakt-servis', description:serviceConfig?.label};

  // Match a commercial intent only after driving warnings, DTCs and reported symptoms.
  // Linked sections are in the visitor's language; rates are read from the published table.
  const shopText = (cs, en, de) => ({cs, en, de})[language];
  const steeringRecallBrands = { '48VS':'Volkswagen', '48LS':'Škoda', '48LG':'Audi', '48T7':'SEAT' };
  function steeringRecallCodes(text) {
    // A code must not turn a reported issue while driving into a recall-only reply.
    if (/\b(?:za jizdy|pri jizde|behem jizdy|(?:while|whilst) (?:i (?:am |was )?)?driving|(?:car|vehicle) (?:is|was) moving|wahrend der fahrt|bei der fahrt|beim fahren|unterwegs)\b/.test(text)) return [];
    return [...new Set([...text.matchAll(/\b48(?:vs|ls|lg|t7)\b/g)].map(match=>match[0].toUpperCase()))];
  }
  function steeringRecallTitle(codes) {
    const title = shopText('Svolávací akce šroubu řízení','Steering gear bolt recall','Rückruf: Schraube am Lenkgetriebe');
    return title+' · '+codes.map(code=>steeringRecallBrands[code]+' '+code).join(', ');
  }

  async function commercialQuestion(q, scope, original) {
    const s = q.replace(/ß/g,'ss');
    const has = re => re.test(s);
    const gvo = {href:'../servis-novych-vozu-v-zaruce-gvo/', title:shopText('Servis nových vozů v záruce (GVO)','Servicing new vehicles under warranty (GVO)','Service für Neuwagen in der Garantiezeit (GVO)'),description:serviceConfig.label};
    const warranty = has(/\b(?:zaruk\w*|zaruc\w*|gvo|warrant(?:y|ies)|(?:hersteller)?garantie\w*|gewahrleistung\w*)\b/);
    const recall = has(/\b(?:svolavac\w*|recalls?|r(?:u|ue)ckruf\w*)\b/);
    const pays = warranty && has(/\b(?:fix .*under warranty|repair .*under warranty|zarucni\w* oprav\w*|oprav\w* (?:v|ze) zaruk\w*|zaplat\w* vyrobce|(?:manufacturer|warranty)(?: will| to)? (?:pay|cover)\w*|(?:paid|covered) (?:for )?by (?:the )?manufacturer|repairs? (?:paid|covered) (?:under|by) (?:the )?warranty|warranty (?:claim|repair)\w*|garantiereparatur\w*|garantiefall|hersteller bezahlt)\b/);
    const campaign = recall && has(/\b(?:provad\w*|delate|u vas|hrazen\w*|do you|can you|at your|paid|durchfuhren|durchfuehren|fuhren sie|fuehren sie|bei ihnen|hersteller bezahlt)\b/);
    const maintenance = warranty && has(/\b(?:neprijdu|prijdu|pozby\w*|nezanik\w*|ztrati\w*|ztrat\w*|neztrati\w*|olej\w*|prohlidk\w*|udrzb\w*|nezavis\w*|lose|void\w*|invalidat\w*|independent|servic(?:ed|es|ing)|oil change|verlier\w*|erlisch\w*|erlosch\w*|warten|wartung|inspektion|olfilter|(?:o|oe)lwechsel|freie\w* werkstatt)\b/);
    const warrantyService = pays || campaign || maintenance;
    if (warrantyService) {
      // The import country does not establish a car's original market. Retain the actual eligibility answer.
      const eligibility = scope || outsideServiceScope(q + shopText(' servis',' service',' wartung'));
      if (eligibility && !['market','origin'].includes(eligibility.mixedScope)) return eligibility;
      const explanation = pays || campaign ? shopText(
        'Záruční opravy hrazené výrobcem a svolávací akce vyřizuje jeho autorizovaná síť.',
        'For manufacturer-funded warranty repairs and recalls, contact an authorised partner of the manufacturer.',
        'Für vom Hersteller bezahlte Garantiereparaturen und Rückrufe wenden Sie sich an einen autorisierten Partner der Marke.') : shopText(
        'Pravidelná údržba v nezávislém servisu sama o sobě neruší záruku výrobce. Údržba musí odpovídat předpisům pro konkrétní vůz a být zdokumentovaná. U doplňkové záruky, leasingu či předplaceného servisu ověřte podmínky smlouvy.',
        'Regular maintenance at an independent workshop does not by itself void the manufacturer’s warranty. The work must follow the vehicle’s service requirements and be documented. Check the contract for an extended warranty, lease or prepaid servicing.',
        'Wartung in einer freien Werkstatt führt für sich genommen nicht zum Verlust der Herstellergarantie. Die Vorgaben für Ihr Fahrzeug müssen eingehalten und die Arbeiten dokumentiert werden. Bei Zusatzgarantie, Leasing oder Wartungsvertrag prüfen Sie die Vertragsbedingungen.');
      const related = czech && maintenance && !pays && !campaign && !eligibility
        ? [{title:'Pravidelná údržba a záruka',href:'../rady-pro-ridice/zaruka-mobilita-kulance/#article-regular-maintenance-warranty',description:ui.guide}]
        : [];
      return {...answer((eligibility ? eligibility.message + ' ' : '') + explanation, gvo, eligibility ? serviceLink('autoservis') : booking, ...related), noIntake:true};
    }
    if (scope) return scope;
    const r744 = /\b(?:r ?744|co ?2)\b/.test(s);
    const climate = /\b(?:klim\w*|air con(?:dition\w*)?|ac service|a c|klimaanlag\w*|klimaservice\w*)\b/.test(s);
    const asksCost = /\b(?:cen[ayu]|stoji|kolik|prices?|cost\w*|how much|preis\w*|kost\w*|wie teuer)\b/.test(s);
    const repairOrMix = /\b(?:oprav\w*|unik\w*|tesnost\w*|test\w*|leak\w*|repair\w*|reparatur\w*|undicht\w*|geometri\w*|alignment|achsvermess\w*|diagnos\w*|r ?134 ?a|r ?1234 ?yf)\b/.test(s);
    const refrigerantOnly = /\b(?:cena (?:za )?(?:gram|chladiva)|price (?:per gram|of (?:the )?refrigerant)|preis (?:pro gramm|fur das kaltemittel)|nur kaltemittel)\b/.test(s) &&
      !/\b(?:vcetne|s doplnenim|including|inklusive)\b/.test(s);
    if (r744 && climate && asksCost && !repairOrMix && !refrigerantOnly) return r744Price();
    // An explicit ODIS service price is distinct from a generic diagnosis or
    // an estimate for repairing the fault found during diagnosis.
    if (!czech && asksCost && /\bodis\b/.test(s) && /\b(?:diagnos\w*|basic|basis\w*)\b/.test(s) &&
        !/\b(?:dsg|s tronic|gearbox|transmission|getriebe\w*|repair\w*|reparatur\w*|calibrat\w*|kalibrier\w*|replace\w*|wechsel\w*|software|coding|codier\w*)\b/.test(s))
      return odisPrice();
    const hv = has(/\b(?:trakc\w*|vysokonapet\w*|high voltage|traction|hv|hochvolt\w*|traktion\w*)\b/) && /bater|batter|akku|akumul/.test(s);
    const batteryCoding = has(/\b(?:registr\w*|zaregistr\w*|(?:na)?kodov\w*|adapt\w*|anlern\w*|cod(?:e|ing|ier\w*))\b/);
    const physicalRepair = has(/\b(?:oprav\w*|vymen\w*|repas\w*|clank\w*|repair\w*|replac\w*|rebuild\w*|cells?|modules?|repar\w*|austausch\w*|tausch\w*|zellen?)\b/);
    if (hv && batteryCoding && !physicalRepair) return {...answer(shopText(
      'Pro ověření požadavku na registraci nebo kódování pošlete kanceláři VIN a přesné znění požadovaného úkonu. Cenu ani proveditelnost bez těchto údajů nepotvrdíme. Opravy trakčních baterií a zásahy do vysokonapěťových komponent neprovádíme.',
      'For a registration or coding enquiry, send the office the VIN and exact operation requested. We cannot confirm feasibility or a price from this description. We do not repair traction batteries or work on high-voltage components.',
      'Für eine Anfrage zur Registrierung oder Codierung senden Sie dem Büro die FIN und den genauen Arbeitsauftrag. Preis und Durchführbarkeit können wir anhand dieser Beschreibung nicht bestätigen. Traktionsbatterien reparieren wir nicht. Eingriffe an Hochvoltkomponenten bieten wir nicht an.'),
      booking,section('elektromobily',shopText('Rozsah prací na elektromobilech a hybridech','Electric and hybrid vehicle services','Leistungen für Elektro- und Hybridfahrzeuge'))),noIntake:true};
    const batteryWork = has(/\b(?:opravi\w*|oprav\w*|repas\w*|vymen\w*|clank\w*|cenu|stoji|repair\w*|replac\w*|rebuild\w*|refurbish\w*|cells?|modules?|cost\w*|repar\w*|tausch\w*|austausch\w*|ersetzen|zellen?|kosten?)\b/);
    if (hv && batteryWork && !has(/\b(?:12v|12 volt|starterbatter\w*|autobateri\w*|key fob|schlussel\w*)\b/)) return {...answer(shopText(
      'Opravy trakčních baterií ani zásahy do vysokonapěťových komponent v J&S SERVIS neprovádíme. Rozsah našich ostatních prací na elektromobilech je uveden v ceníku.',
      'We do not repair traction batteries or work on high-voltage components. The price list sets out the other electric-vehicle services we offer.',
      'Wir reparieren keine Traktionsbatterien und führen keine Eingriffe an Hochvoltkomponenten durch. Den Umfang unserer übrigen Leistungen für Elektrofahrzeuge finden Sie in der Preisliste.'),
      section('elektromobily',shopText('Rozsah prací na elektromobilech a hybridech','Electric and hybrid vehicle services','Leistungen für Elektro- und Hybridfahrzeuge')), booking), noIntake:true};
    if (czech && has(/\bsvm\b/) && has(/\b(?:aktualiz\w*|prehrani|firmware)\b/) && !has(/\b(?:kod\w*|cena|kolik|objedn\w*)\b/))
      return {...answer('Aktualizace má smysl jen tehdy, když ji výrobce předepisuje pro danou jednotku a konkrétní projev. Z VIN samotného nelze určit SVM kód. Předem ověřujeme verzi softwaru a jiné možné příčiny.',
        {title:'Aktualizace softwaru řídicí jednotky: TPI a SVM',href:'../rady-pro-ridice/co-znamena-chybovy-kod/#article-svm-update',description:ui.guide},diagnosticService),noIntake:true};
    if (has(/\bsvm\b/) && has(/\b(?:kod\w*|code\w*|aktion\w*|aktualiz\w*|steuergerat\w*|jednotk\w*|flash\w*)\b/)) return {...answer(shopText(
      'SVM kód nemohu určit z VIN ani potvrdit bez ověřeného postupu výrobce pro konkrétní jednotku. Servisu předejte VIN, identifikaci jednotky (HW/SW) a přesné znění hlášení z ODIS.',
      'I cannot establish an SVM code from a VIN or confirm one without the manufacturer’s procedure for the specific control unit. Provide the workshop with the VIN, the unit’s hardware and software IDs and the exact ODIS message.',
      'Aus der FIN allein lässt sich kein SVM-Code bestimmen. Ohne Herstellervorgabe für das konkrete Steuergerät kann ich keinen Code bestätigen. Nennen Sie der Werkstatt FIN, Hardware- und Softwarekennung sowie die genaue ODIS-Meldung.'), diagnosticService, booking), noIntake:true};
    const officeMail = has(/\b(?:e mail|email|mailovou adresu|e mailovou adresu)\b/) && has(/\b(?:objedn\w*|oprav\w*|kancelar\w*|adres\w*|kontakt\w*|jaky|jakou|book\w*|office|termin\w*|buro|buero)\b/) && !has(/\b(?:online|infotain\w*|ucet|account|konto|registrac\w*|app)\b/);
    if (officeMail) return {...answer(shopText('Pro objednání servisu napište na admin@jasservis.cz. Termín potvrdí kancelář.','For bookings, email admin@jasservis.cz. The office will confirm the appointment.','Für Terminanfragen schreiben Sie an admin@jasservis.cz. Das Büro bestätigt den Termin.'),booking), noIntake:true};
    const where = has(/\b(?:kde vas|kde sidlite|adresa|adresu|where are you|where is the workshop|adresse|wo finde ich sie)\b/);
    const hours = has(/\b(?:otevreno|otevirac\w* dob\w*|opening hours|when are you open|(?:o|oe)ffnungszeit\w*|wann haben sie ge(?:o|oe)ffnet)\b/);
    if (where && hours) return {...answer(shopText('Provozovna je na adrese Kralupská 90, 252 62 Statenice – Černý Vůl. Otevřeno máme Po–Pá 9:00–18:00.','Our workshop is at Kralupská 90, 252 62 Statenice – Černý Vůl. Open Monday–Friday, 9:00–18:00.','Die Werkstatt finden Sie unter Kralupská 90, 252 62 Statenice – Černý Vůl. Geöffnet Montag bis Freitag, 9:00–18:00.'),contactAddress,directions.find(x=>x.href.endsWith('#oteviraci-doba'))),noIntake:true};
    if (!czech) {
      const calibrationQuery = s.replace(/\b(?:(?:(?:my|the) )?brakes? (?:work|works|are working|is working|are functioning) (?:normally|fine|properly)|(?:(?:meine|die) )?bremsen (?:funktionieren|arbeiten|greifen) (?:normal|einwandfrei)|(?:no|without) (?:red )?warning (?:lights?|lamps?)|(?:keine|ohne) (?:rote[nr]? )?warn(?:leuchten?|lampen?))\b/g,' ');
      // Do not turn a residual warning into a price or booking reply.
      if (/\b(?:stop(?! start)|oil pressure|(?:o|oe)ldruck\w*|warning (?:lights?|lamps?)|warnleuchte\w*)\b/.test(calibrationQuery)) return;
      const hourly = has(/\b(?:hourly (?:labou?r )?(?:rate|charge)|labou?r rate|per hour of (?:mechanical )?(?:work|labou?r)|arbeitsstunde\w*|stunden(?:satz|verrechnungssatz)|stunde (?:arbeit|arbeitszeit))\b/);
      if (hourly) return hourlyPrice(await approvedPrices().catch(()=>null), q, original);
      const cost = has(/\b(?:prices?|cost\w*|how much|quote|preis\w*|kost\w*|wie teuer|angebot)\b/);
      // A denied warning or explicitly normal brakes are context, not a second service.
      // Keep other brake, warning and repair wording available to the diagnostic/visit paths.
      const radar = /\b(?:acc|radars?|radarr|frontradar\w*|radar(?:sensor|kalibrier)\w*)\b/.test(calibrationQuery);
      const camera = /\b(?:front(?: facing)? camera|forward(?: facing)? camera|frontkamera\w*|lane assist|adas camera|windscreen camera|windshield camera)\b/.test(calibrationQuery);
      const calibrated = /\b(?:calibrat\w*|calibraton|(?:radar|kamera)?kalibrier\w*|(?:radar|kamera)justier\w*)\b/.test(calibrationQuery);
      const otherIssue = /\b(?:brak(?:e|es|ing)|brems\w*|warnings?|warn\w*|stop|accident|unfall|fire|smoke|rauch|dampf|rubbel\w*|flatter\w*|leak\w*|flat tyre|failed|failure|fault|broken|defekt\w*|fehler\w*|doesn t work|not working|funktioniert nicht|align\w*|achsvermess\w*|headlights?|headlamps?|scheinwerfer\w*|diagnos\w*|replace\w*|erneuern|tausch\w*|wait|warten|dsg|transmission|getriebe\w*|basic settings?|grundeinstellung\w*|rear camera|ruckfahrkamera\w*|around view|360)\b/.test(calibrationQuery);
      if (cost && calibrated && (radar || camera) && !otherIssue) {
        const item = rate('kalibrace-asistent',shopText('Kalibrace asistenčního systému','Driver assistance system calibration','Kalibrierung eines Fahrerassistenzsystems'));
        const single = language === 'de' ? (camera ? 'Frontkamera' : 'ACC-Radar') : (camera ? 'front camera' : 'ACC radar');
        const multiple = radar && camera;
        const message = language === 'de' ?
          (multiple ? 'Der Preis gilt für ein System. Für Frontkamera und Radar prüfen wir Umfang und Gesamtpreis anhand von FIN und Ausstattung.' : 'Der Preis gilt für ein System (' + single + '). Den Umfang prüfen wir vorab anhand des Fahrzeugs und seiner Ausstattung.') :
          (multiple ? 'The listed price is for one system. For both front camera and radar, we will confirm the scope and total using the VIN and equipment.' : 'The listed price is for one system (' + single + '). We will confirm the calibration requirements for the vehicle and its equipment in advance.');
        return {...answer(message,item,serviceLink('serizeni-kalibrace-jizdnich-asistentu')),noIntake:true};
      }
      const oilChange = has(/\b(?:oil (?:and filter )?chang\w*|chang\w* (?:the |my )?(?:engine |motor |gearbox |transmission )?oil|(?:motor|getriebe)?(?:o|oe)lwechsel\w*)\b/);
      if (cost && oilChange) {
        const transmission = has(/\b(?:dsg|s tronic|gearbox|transmission|getriebe\w*)\b/);
        const otherOil = has(/\b(?:haldex|differential|differenzial|achsantrieb)\b/);
        if (!otherOil) {
          const message = transmission ? shopText('', 'For a gearbox oil change quote, send your VIN, mileage and gearbox type if known. The work and materials depend on the transmission.', 'Für ein Angebot zum Getriebeölwechsel nennen Sie FIN, Kilometerstand und wenn bekannt den Getriebetyp. Arbeitsumfang und Material hängen vom Getriebe ab.') :
            shopText('','For an engine oil change quote, send the office your VIN, mileage and the work requested. The oil specification, quantity and filter depend on the engine. We agree the price in advance.','Für ein Angebot zum Motorölwechsel nennen Sie dem Büro FIN, Kilometerstand und gewünschte Arbeiten. Ölfreigabe, Füllmenge und Filter hängen vom Motor ab. Den Preis vereinbaren wir vorab.');
          return {...answer(message, booking, serviceLink(transmission ? 'prevodovky-dsg-s-tronic' : 'cenik')), noIntake:true};
        }
      }
      if (language === 'de' && !cost && has(/\b(?:werkstatttermin\w*|termin)\b/) && has(/\b(?:vereinbaren|vereinbarung|buchen|reservieren|bekomme|frei|mochte|moechte)\b/)) return {...answer('Das Büro bestätigt den Termin. Rufen Sie ' + officePhone + ' an oder senden Sie Ihre Anfrage mit FIN, Kilometerstand und den gewünschten Arbeiten.',booking), noIntake:true};
    }
  }

  function requestedDay(q) {
    const days = {pondeli:'pondělí', utery:'úterý', stredu:'středu', ctvrtek:'čtvrtek', patek:'pátek', sobotu:'sobotu', nedeli:'neděli'};
    const day = q.match(/\b(?:na|ve?) (?:pristi |tuto |tento )?(pondeli|utery|stredu|ctvrtek|patek|sobotu|nedeli)\b/)?.[1];
    return days[day];
  }

  // These are requests for a service. Explicit warnings, loss of drive and
  // diagnostic codes have already been handled before this point.
  function routineService(q, make) {
    if (costWords.test(q) || /\b(kontrolk\w*|vystrah\w*|blika|prnds|neradi|nezaradi|nejde (?:za)?radit|nejede|jet|dojet|pokracovat)\b/.test(q)) return;
    if (dualClutch.test(q) && /\b(blbne|zlobi|cuk\w*|skub\w*|kope|kopani|trha|trhani|radi spatne)\b/.test(q)) {
      const name = transmissionName(q).trim();
      const guide = 'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu';
      const detail = /\bpri razeni\b/.test(q)
        ? 'Uveďte, při přeřazení mezi kterými stupni se potíže projevují, zda je vůz studený nebo zahřátý a co hlásí displej.'
        : 'Napište nám, zda se potíže objevují při rozjezdu, při řazení nebo po zahřátí a co hlásí displej.';
      return {...answer('U převodovky ' + name + ' doporučujeme diagnostiku. ' + detail,
        serviceLink('prevodovky-dsg-s-tronic'), {title:'Když převodovka hlásí závadu nebo nezařadí', href:guideHref('../rady-pro-ridice/' + guide + '/', make), description:ui.guide}, booking),
        intake:{label:'Převodovka', request:'diagnostiku převodovky ' + name, price:'Cena diagnostiky ' + name,
          fields:['Kdy se potíže projevují', 'Přesné hlášení na displeji'], choices:[['Cena diagnostiky', 'Cena diagnostiky ' + name]]}};
    }
    if (/\bklim(?:a|u|atizac\w*)\b/.test(q) && /\b(nejde|nechladi|nefunguje|blbne|fouka tepl\w*)\b/.test(q) &&
        !/\b(po|chvili|case|obcas|prestane|prestava|dlouh\w*|delsi)\b/.test(q)) {
      const slug = 'klimatizace-prestava-chladit';
      return answer(replies[slug], serviceLink('opravy-diagnostika-plneni-klimatizaci'),
        {title:'Klimatizace po čase přestává chladit', href:guideHref('../rady-pro-ridice/' + slug + '/', make), description:ui.guide}, booking);
    }
    if ((/\b(stk|technicka prohlidka|technicke prohlidky|technickou kontrolu|technickou prohlidku)\b/.test(q) ||
        /\btechnickou\b/.test(q) && /\b(emis\w*|na technickou|potrebuj[ui]|zarid\w*|vyrid\w*)\b/.test(q) && !/\b(pomoc|podporu|dokumentaci)\b/.test(q)) &&
        !/\b(neprosel|neproslo|neprosla|nevyhov\w*|zavad\w*|pred stk)\b/.test(q)) {
      return {...answer('Zajistíme technickou prohlídku i měření emisí, pokud se na váš vůz vztahuje. Kontrolu vozu před STK si můžete objednat zvlášť.',
        serviceLink('priprava-a-realizace-stk'), rate('stk-vyrizeni', 'Zajištění STK'), booking),
        intake:{label:'STK', request:'zajištění STK včetně případného měření emisí', price:'Cena zajištění STK', fields:['Platnost současné STK', 'Zájem o kontrolu před STK']}};
    }
    if (/\b(v zaruce|gvo|behem zaruky)\b/.test(q) && !/\b(poruch\w*|zavad\w*|nefunguje|reklamac\w*|zarucni oprav\w*|zaruk\w* na opravu)\b/.test(q)) {
      return {...answer('Ano, i s vozem v záruce k nám můžete na pravidelnou údržbu. U vozů Volkswagen, Audi, Škoda, SEAT a CUPRA postupujeme podle servisního plánu výrobce. Pro nabídku nám pošlete VIN a nájezd.',
        {title:'Servis nových vozů v záruce (GVO)', href:'../servis-novych-vozu-v-zaruce-gvo/', description:serviceConfig.label}, booking),
        intake:{label:'Servis v záruce', request:'pravidelnou údržbu vozu v záruce', fields:['Datum poslední prohlídky', 'Požadované práce']}};
    }
  }

  const otherMake = /\b(?:ford\w*|bmw|bavorak\w*|berling[oaue]|renault\w*|mercedes\w*|peugeot\w*|toyot\w*|opel\w*|opla|hyundai\w*|kia|kiu|fiat\w*|daci[aeiu]|citroen\w*|mazd[aeiouy]|volvo|hond[aeiouy]|nissan\w*|porsche|tesl[aeouy]|mitsubishi|suzuki|subaru|land ?rover|range ?rover|jaguar\w*|lexus\w*|chevrolet\w*|dodge|jeep\w*|cadillac\w*|chrysler\w*|alfa romeo|lancia|maserati|ferrari|iveco|isuzu|daihatsu|saab|infiniti|acura|byd|rivian|lucid|zeekr|nio|omoda|jaecoo|great wall|geely|daewoo|lada|datsun|lincoln|buick|gmc|ram trucks|polestar|ssangyong|kgm|mg|mini cooper|mini countryman|mini clubman|smart fortwo|smart forfour|bentley|lamborghini|bugatti)\b/;
  const supportedMake = /\b(vw|volkswagen\w*|audi|skod\w*|seat\w*|cupr\w*|octavi\w*|passat\w*|superb\w*|golf\w*)\b/;
  const workshopBrands = 'V J&S SERVIS se věnujeme osobním a užitkovým vozům Volkswagen a značkám Audi, Škoda, SEAT a CUPRA.';
  const scopeWords = /\b(delate|berete|vezmete|opravite|spravite|spravujete|opravujete|servisujete|prijimate|jake znacky|ktere znacky|jaka auta|ktere vozy)\b/;

  function scopeAnswer(reason) {
    const words = {
      cs:{makes: workshopBrands, other:'Takové vozy bohužel neservisujeme.', mixed:'Pro kterou značku poptáváte servis?', unknown:'Podle uvedeného názvu nemohu potvrdit, že tento vůz přijímáme.',
        market:'Vozy v provedení určeném pro trh mimo EU neservisujeme.', origin:'Pro který trh bylo vozidlo původně určeno? Země dovozu sama o sobě provedení vozu neurčuje. Vozy určené pro trh mimo EU neservisujeme.'},
      en:{makes:'We service Volkswagen passenger cars and commercial vehicles, Audi, Škoda, SEAT and CUPRA.', other:'We do not service this make.', mixed:'Which make is the service request for?', unknown:'I cannot confirm that we service the make you named.',
        market:'We do not service vehicles built for markets outside the EU.', origin:'Which market was the vehicle originally built for? The country of import alone does not establish its specification. We do not service vehicles built for markets outside the EU.'},
      de:{makes:'Wir betreuen Volkswagen Pkw und Nutzfahrzeuge sowie Audi, Škoda, SEAT und CUPRA.', other:'Diese Marke betreuen wir nicht.', mixed:'Für welche Marke fragen Sie den Service an?', unknown:'Ich kann nicht bestätigen, dass wir die genannte Marke betreuen.',
        market:'Fahrzeuge in einer Ausführung für einen Markt außerhalb der EU betreuen wir nicht.', origin:'Für welchen Markt wurde das Fahrzeug ursprünglich gebaut? Das Importland allein gibt darüber keine Auskunft. Fahrzeuge für Märkte außerhalb der EU betreuen wir nicht.'}
    }[language];
    const message = reason === 'market' || reason === 'origin' ? words[reason] : (reason === 'unknown' ? words.unknown : reason ? words.mixed : words.other) + ' ' + words.makes;
    return {...answer(message, serviceLink('autoservis')), scopeOnly:true, mixedScope:reason};
  }

  // Apply workshop eligibility to commercial requests. An accident abroad or a place of manufacture does not establish a vehicle's market specification.
  function outsideServiceScope(input) {
    const q = input.replace(/ß/g, 'ss').replace(/\bu s(?: a)?\b/g, 'usa');
    const commercial = czech ? scopeWords.test(q) || /\b(umite|zvladnete|delali byste)\b/.test(q) || (!quantityQuestion.test(q) && costWords.test(q)) ||
      /\b(servis|v zaruce|muzu k vam|mohu k vam|objedn\w*|voln\w* termin\w*|poptav\w*|nabidk\w*)\b/.test(q) ||
      /^(?:mechanicke )?cisteni sani\b/.test(q) ||
      (otherMake.test(q) && /\b(?:vycistite|vycistil[ia] byste|vymenite|vymenil[ia] byste|udelate|udelal[ia] byste|provedete|provedl[ia] byste|zkalibrujete|seridite|zmerite)\b/.test(q)) ||
      (/\b(chci|potrebuju|potrebuji|chtel bych|chtela bych)\b/.test(q) && /\b(cisteni sani|vymen\w*|oprav\w*|diagnostik\w*|seriz\w*|kalibr\w*|prezut\w*|plneni)\b/.test(q)) :
      /\b(?:price\w*|costs?|how much (?:do|does|is|for|would|to)|quote|charge for|book(?:ing)?|appointment|do you (?:work on|accept|repair|service)|can you (?:service|repair|calibrate)|servic(?:e|ing)|preis\w*|\w*kosten|kostet|wie teuer|angebot|termin\w*|buchen|reparieren|repariert ihr|serviciert ihr|warten sie|wartet ihr|betreuen sie|betreut ihr|nehmt ihr|nehmen sie|wartung|inspektion)\b/.test(q);
    if (!commercial) {
      if (czech && /^(?:mam|mame|je to) (?:vw )?id ?[3457] (?:dovezen\w*|z dovozu) z (?:ciny|usa|kanady|japonska)$/.test(q)) return scopeAnswer('origin');
      return;
    }
    // These words in English describe parts, and do not identify the SEAT marque.
    const vehicle = language === 'en' ? q.replace(/\b(?:(?:heated|driver|passenger|car|rear|front) seats?|seat (?:belt\w*|heater\w*|heating|cover\w*|rail\w*|motor\w*))\b/g,' ') : q;
    const knownVehicle = supportedMake.test(vehicle) || sharedModel.test(vehicle) || vehiclePages.some(([re]) => re.test(vehicle));
    if (otherMake.test(vehicle)) return scopeAnswer(knownVehicle);
    const market = /\b(?:mimoevropsk\w* (?:trh\w*|verz\w*|specifik\w*|proveden\w*|vozy|vozidl\w*)|(?:trh\w*|market\w*) (?:mimo|outside) (?:the )?(?:eu|evrop\w*|europe)|(?:americk\w*|kanadsk\w*|cinsk\w*|japonsk\w*) (?:trh\w*|specifik\w*|verz\w*|proveden\w*)|(?:urcen\w*|vyroben\w*) pro (?:trh )?(?:usa|kanad\w*|cin[au]|japonsk\w*)|(?:non eu|non european|us|usa|american|canadian|japanese|chinese) (?:market|spec(?:ification)?|spezifikation|specifikac\w*|verz\w*|version|modell?|ausfuhrung)|(?:built|intended|made) for (?:the )?(?:us|usa|american|canadian|chinese|japanese)(?: market)?|(?:nicht eu|us|usa) (?:markt|ausfuehrung)|(?:amerikanisch\w*|kanadisch\w*|chinesisch\w*|japanisch\w*) (?:markt|ausfuhrung|ausfuehrung|version)|markt ausserhalb der eu|(?:vozy|vozidl\w*|verz\w*|proveden\w*|ausfuhrung|specification) (?:pro trh )?mimo eu|(?:urcen\w*|vyroben\w*) pro (?:sae|jihozapadni asii|saudskou arabii|emiraty)|(?:middle east|jdm|gcc) spec(?:ification)?)\b/;
    const decisive = q.replace(/\b(?:neni (?:to )?|nejde o |not (?:a |an )?|isn t (?:a |an )?|kein\w* |nicht (?:fur |fuer )?)(?:us|usa|american|americk\w*|amerikanisch\w*|mimoevropsk\w*|non eu) (?:market|market spec|spec\w*|model\w*|verz\w*|version|trh\w*|provedeni|markt|ausf(?:u|ue)hrung)\b/g, ' ');
    if (market.test(decisive) || /\bid ?4 (?:crozz|x)\b/.test(decisive)) return scopeAnswer('market');
    const european = /\b(?:evropsk\w* (?:specifik\w*|verz\w*|proveden\w*|trh)|(?:trh eu|eu (?:market|spec\w*|model\w*|version|markt|ausfuhrung|ausfuehrung))|european (?:market|spec\w*|version)|europaisch\w* (?:markt|version|ausfuhrung))\b/.test(decisive);
    if (!european && /\b(?:dovoz z|dovezen\w* z|import(?:ed)? from|import(?:iert)? aus) (?:the |den )?(?:us|usa|kanad\w*|cin[ay]|japonsk\w*|canada|japan|china)\b|\b(?:us|usa) import\b|\b(?:vuz|auto|vozidlo|id ?[3457]|passat|golf|octavia) z usa\b/.test(q)) return scopeAnswer('origin');
    // An explicitly named but unrecognised brand must be identified before quoting.
    if (!knownVehicle && /\b(?:auto|vuz|vozu|vozidlo|vozidla) znacky \w+|\b(?:car|vehicle) (?:brand|make) \w+|\b(?:auto|fahrzeug) der marke \w+/.test(q)) return scopeAnswer('unknown');
  }

  // Match a model only as a whole word. Ambiguous models lead to both makes.
  // Never use a model nickname alone to infer a gearbox, part or labour rate.
  const vehiclePages = [
    [/\b(?:skoda|skodu|skody|skodovk[auy]|octavi[aei]|fabi[aei]|fabii|superb[au]?|kodiaq[au]?|karoq[au]?|kamiq|scala|rapid|roomster|yeti|enyaq[au]?|elroq|epiq|peaq)\b/, 'Škoda', 'servis-skoda'],
    [/\b(?:crafter[au]?|transporter[au]?|multivan[au]?|caddy|amarok|caravelle|california|id buzz)\b/, 'Volkswagen Užitkové vozy', 'servis-volkswagen-uzitkove-vozy'],
    [/\b(?:vw|volkswagen[au]?|passat[au]?|golf[au]?|polo|tiguan[au]?|touran[au]?|touareg[au]?|phaeton[au]?|arteon|t roc|t cross|id ?[3457])\b/, 'Volkswagen', 'autoservis/servis-vw'],
    [/\b(?:audi|audina|audinu|[aq][1-8]|e tron)\b/, 'Audi', 'servis-audi'],
    [/\b(?:seat[au]?|ibiza|ibizu|arona|tarraco|alhambra)\b/, 'SEAT', 'servis-seat'],
    [/\b(?:cupr[auy]|formentor[au]?|born[au]?|terramar|tavascan|raval)\b/, 'CUPRA', 'servis-cupra'],
  ];
  const sharedModel = /\b(?:leon[au]?|atec[au])\b/;
  const vehicleTerms = new RegExp([...vehiclePages.map(([pattern]) => pattern.source), sharedModel.source].join('|'), 'g');
  function withoutVehicle(q) {
    return q.replace(vehicleTerms, '').replace(/ +/g, ' ').trim()
      .replace(/^(?:na|u|pro) | (?:na|u|pro)$/g, '');
  }

  const volkswagenId = /^(?:(?:vw|volkswagen) )?id(?: ?([3457]))?$/;
  function volkswagenIdService(model) {
    return {title:'Servis Volkswagen ID.'+(model || ''),href:'../servis-hybridnich-a-elektrickych-vozidel/',description:serviceConfig.label};
  }

  // Model pages with the owner's-manual procedures (Czech edition only). Generation-specific
  // pages need the generation, so an older Octavia is not sent to the Octavia IV page.
  const modelGuides = [
    [/\bfabi[aei]\b.*\b(?:4|iv)\b/, 'skoda-fabia-4', 'Škoda Fabia (4. generace)'], [/\bscal[auy]\b/, 'skoda-scala', 'Škoda Scala'],
    [/\bkamiq\b/, 'skoda-kamiq', 'Škoda Kamiq'], [/\bkaroq[au]?\b/, 'skoda-karoq', 'Škoda Karoq'],
    [/\boctavi[aei]\b.*\b(?:4|iv)\b/, 'skoda-octavia-4', 'Škoda Octavia IV'], [/\bsuperb[au]?\b.*\b(?:4|iv)\b/, 'skoda-superb-4', 'Škoda Superb (4. generace)'],
    [/\bkodiaq[au]?\b.*\b(?:2|ii)\b/, 'skoda-kodiaq-2', 'Škoda Kodiaq (2. generace)'], [/\benyaq[au]?\b/, 'skoda-enyaq', 'Škoda Enyaq'],
    [/\belroq\b/, 'skoda-elroq', 'Škoda Elroq'], [/\bepiq\b/, 'skoda-epiq', 'Škoda Epiq'], [/\bpeaq\b/, 'skoda-peaq', 'Škoda Peaq'],
    [/\bformentor[au]?\b/, 'cupra-formentor', 'CUPRA Formentor'], [/\bcupr[auy]\b.*\bleon[au]?\b|\bleon[au]?\b.*\bcupr[auy]\b/, 'cupra-leon', 'CUPRA Leon'],
    [/\bterramar\b/, 'cupra-terramar', 'CUPRA Terramar'], [/\bborn[au]?\b/, 'cupra-born', 'CUPRA Born'], [/\btavascan\b/, 'cupra-tavascan', 'CUPRA Tavascan'],
    [/\braval\b/, 'cupra-raval', 'CUPRA Raval'], [/\bibiz[auy]\b/, 'seat-ibiza', 'SEAT Ibiza'], [/\barona\b/, 'seat-arona', 'SEAT Arona'],
    [/\bseat[au]?\b.*\bleon[au]?\b|\bleon[au]?\b.*\bseat[au]?\b/, 'seat-leon', 'SEAT Leon'], [/\bseat[au]?\b.*\batec[au]\b|\batec[au]\b.*\bseat[au]?\b/, 'seat-ateca', 'SEAT Ateca'],
    [/\bmultivan[au]?\b/, 'vw-multivan', 'Volkswagen Multivan'],
  ];
  function vehicleQuestion(q) {
    const name = q.replace(/^(?:(?:delate|berete|opravujete|servisujete|mam|servis pro|servis) (?:i )?)/, '');
    const pages = vehiclePages.filter(([pattern]) => pattern.test(name));
    if (sharedModel.test(name) && !pages.length) pages.push(...vehiclePages.slice(-2));
    if (!pages.length) return;
    const rest = withoutVehicle(name);
    if (rest.trim() && !/^(?:[1-8]|ii|iii|iv|v|vi|vii|viii)$/.test(rest.trim())) return;
    if (pages[0][1] === 'Volkswagen Užitkové vozy' && pages[1]?.[1] === 'Volkswagen') pages.splice(1, 1);
    const links = pages.map(([,label,path]) => ({title:'Servis ' + label, href:'../' + path + '/', description:serviceConfig.label}));
    if (czech && /\bcrafter[au]?\b/.test(name))
      links.push({title:'VW Crafter: co prověřit při údržbě',href:'../rady-pro-ridice/servisni-intervaly/#article-crafter-tge',description:ui.guide});
    const model = /\boctavi[aei]\b/.test(name) ? 'Škoda Octavia' : /\bsuperb[au]?\b/.test(name) ? 'Škoda Superb' :
      /\bpassat[au]?\b/.test(name) ? 'Volkswagen Passat' : '';
    const guide = czech && modelGuides.find(([pattern]) => pattern.test(name));
    if (guide) links.unshift({title:guide[2] + ': rady pro řidiče podle návodu', href:'../rady-pro-ridice/' + guide[1] + '/', description:ui.guide});
    return answer(pages.length > 1 && !guide ? 'O kterou značku jde a co potřebujete s vozem vyřešit?' :
      (guide ? 'Postupy podle návodu k obsluze najdete v prvním odkazu. Pro servis napište rok výroby, motor a požadovanou práci nebo projev závady.' :
        (model ? 'Myslíte vůz ' + model + '? ' : '') + 'Napište rok výroby, motor a požadovanou práci nebo projev závady.'), ...links);
  }

  // Only strip known qualifiers for short service requests. Longer descriptions
  // and warning messages must keep their context for the article search.
  // Conversational Czech symptoms with more than one corroborating term.
  // Leave price / booking and vehicle faults with an explicit DTC to their own routes.
  async function czechWorkshopPhrases(q, make) {
    if (!czech) return;
    if (/\brozovd[yu]\b/.test(q) && costWords.test(q)) return priceQuestion(q.replace(/\brozovd[yu]\b/g, 'rozvody'));
    if (/^(?:(?:mate|najdu|je|kde|ukazte|prosim|nekde|vas|vasich|vasim|vasemu|obecny|online) )*cenik(?: (?:servisu|sluzeb|praci|vaseho|prosim|nekde|online))*$/.test(q)) {
      return answer('Tady najdete ceník služeb J&S SERVIS.', serviceLink('cenik'), booking);
    }
    if (orderWords.test(q) || (costWords.test(q) && !quantityQuestion.test(q))) return;
    const has = r => r.test(q);
    if (has(/\btdi\b/) && has(/\b(?:odlucovac\w*|separator\w*|pcv|klikov\w* skrin\w*)\b/) && has(/\b(?:olej\w*|tlak\w*|pcv|klikov\w*)\b/))
      return answer('Odvětrání je jedna z možností. Samotný olej v sání ani pískání neurčí vadný díl. Při červené výstraze tlaku oleje bezpečně zastavte a vypněte motor.',
        {title:'Motor TDI bere olej: odvětrání a odlučovač olejové mlhy',href:guideHref('../rady-pro-ridice/motor-spotrebovava-olej/#article-tdi-oil-separator',make),description:ui.guide});
    let slug;
    if (has(/\b(?:adblu[e]?|adbl[uj]u|adblucko|mocovin\w*)\b/) && has(/\b(?:odpoc\w*|nenastart\w*|zakaz start\w*|zb[ey]va\w*|po doliti)\b/)) {
      slug = 'adblue-a-odpocet-do-zakazu-startu';
    } else if (has(/\b(?:dpf(?:k[ao]|ko)?|gpf|filtr\w* (?:pevn(?:ych|ejch) )?castic)\b/) && has(/\b(?:regen\w*|vypalu\w*|rozsv\w*|kontrolk\w*|spiral\w*|sviti)\b/)) {
      // Defer actual warnings to the existing dedicated safety rule.
      if (has(/\b(?:spiral\w*|zhaven\w*|nouzov\w*|netahne|ztraci vykon)\b/)) {
        const urgent = driverQuestion(q.replace(/\bfiltr\w* (?:pevn(?:ych|ejch) )?castic\b|\bdpfk[ao]\b/g, 'dpf'),make);
        if (urgent) return urgent;
      }
      slug = 'cisteni-vyfukovych-plynu';
    } else if (has(/\b(?:dsgck[au]|dsg|s tronic)\b/) && has(/\bv?olej\w*\b/) && has(/\b(?:kdy|interval\w*|jak casto|po kolika)\b/)) {
      slug = 'udrzba-dsg-s-tronic';
    } else if (has(/\b(?:klimy|klimatizac\w*|klimosk\w*)\b/) && has(/\b(?:krizovat\w*|pri stani|na miste|za jizdy)\b/) && has(/\b(?:tepl\w*|nechladi|chladi)\b/) && !has(/\b(?:netopi|topen\w*|spolujez\w*)\b/)) {
      slug = 'klimatizace-prestava-chladit';
    } else if (has(/\b(?:svetl\w*|potkav\w*)\b/) && has(/\b(?:panu bohu do oken|do nebe|oslnuj\w*)\b/)) {
      slug = 'svetlomety-sviti-nizko-nebo-oslnuji';
    } else if (has(/\b(?:potkavack\w*|potkavaci svet\w*)\b/) && has(/\b(?:nesvit\w*|zhasl\w*)\b/)) {
      slug = 'nesviti-potkavaci-svetla';
    } else if (has(/\b(?:svetlomet\w*|svetlo|predni svetl\w*)\b/) && has(/\b(?:zamlz\w*|oros\w*)\b/) && !has(/\bskl\w*\b/)) {
      slug = 'svetlomet-se-mlzi-zevnitr';
    } else if (has(/\b(?:wallbox\w*|nabijec\w*|nabijeni)\b/) && has(/\b(?:enyaq\w*|elroq\w*|born\w*|id ?[3457]|elektromobil\w*|plug in|phev|wallbox\w*)\b/) &&
               has(/\b(?:ne(?:rozjede|spusti|zacne|funguje|nabiji)|nestartu\w*)\b/) && !has(/\b(?:odpojit|vytahnout|zasekl\w*)\b/)) {
      slug = 'elektromobil-nenabiji';
    } else if (has(/\bready\b/) && has(/\b(?:neni|neukaz\w*|nesviti|nezobraz\w*)\b/) && has(/\b(?:id ?[3457]|enyaq\w*|elroq\w*|born\w*|elektromobil\w*|hybrid\w*|phev)\b/)) {
      slug = 'elektromobil-neni-pripraveny-k-jizde';
    } else if (has(/\bpodhust\w*\b/) && has(/\b(?:kol\w*|pneu\w*|prezut\w*)\b/)) {
      slug = 'tlak-pneumatik';
    } else if (has(/\b(?:zere|zral|sezere|papa|basti|bere|spotrebovava)\b/) && has(/\bv?olej\b/) && has(/\b(?:motor\w*|litr\w*)\b/)) {
      slug = 'motor-spotrebovava-olej';
    } else if (has(/\bvw 50[0-9] ?[0-9]{2}\b/) && has(/\bv?olej\w*\b/)) {
      slug = 'oleje';
    } else if (has(/\b(?:car ?play|android auto)\b/) && has(/\b(?:nenask\w*|nefung\w*|nespust\w*|nezap\w*|nepripoj\w*)\b/)) {
      slug = 'aktivace-android-auto-apple-carplay';
    }
    if (!slug) return;
    const {advice} = await loadCatalogue();
    const item = advice.find(x => x.slug === slug);
    if (item) return answer(replies[slug] || local.found, {title:item.title, href:guideHref('../rady-pro-ridice/'+slug+'/',make), description:ui.guide});
  }

  function customerTopic(q, make) {
    if (otherMake.test(q) || quantityQuestion.test(q)) return;
    const vehicle = vehicleQuestion(q);
    if (vehicle) return vehicle;
    const term = withoutVehicle(q)
      .replace(/^(?:dobry den |prosim )?(?:potrebuji |potrebuju |chci |delate |nabizite |mam |mam zajem o )?/, '')
      .replace(/^(?:kolik stoji |kolik za |cena |cenu |ceny |co stoji |na kolik vyjde |za kolik )/, '')
      .replace(/ (?:cena|cenik|kolik stoji|prosim)$/, '').replace(/ (?:na|u|pro)$/, '');
    const cost = costWords.test(q);
    const transmission = serviceLink('prevodovky-dsg-s-tronic');
    const carbon = serviceLink('dekarbonizace-motoru');
    const chassis = serviceLink('diagnostika-podvozku');
    const tyres = serviceLink('prezuti-a-prodej-pneumatik-pro-vas-vuz');
    const assist = serviceLink('serizeni-kalibrace-jizdnich-asistentu');
    const guide = (slug, title) => ({href:guideHref('../rady-pro-ridice/' + slug + '/', make), title, description:ui.guide});
    const clarify = (message, ...links) => ({...answer(message, ...links), noIntake:true});
    if (/^(?:sviti|blika) (?:mi )?(?:nejaka )?kontrolka$/.test(term)) {
      return clarify('Jakou má kontrolka barvu a tvar? Svítí, nebo bliká? Opište také celé hlášení z displeje.', {title:local.warningLabel, href:'#najit-kontrolku', description:ui.guide});
    }
    if (cost && term === 'odis') {
      return answer('Níže je cena základní diagnostiky ODIS. Další měření nebo demontáž s vámi domluvíme zvlášť.', diagnosticRate(), diagnosticService, booking);
    }
    if (/^(?:vas|vag|vcds|diagnosticky kabel|kabel|mereni|osciloskop|mereni osciloskopem|diagnostik[ayu] (?:vcds|vag|vas))$/.test(term)) {
      return clarify('Co potřebujete zjistit nebo změřit? Pro diagnostiku vozů používáme ODIS. Napište, co vůz dělá, případně přiložte servisu výpis závad.',
        /osciloskop|mereni/.test(term) ? serviceLink('specializovana-diagnostika') : diagnosticService,
        /osciloskop|mereni/.test(term) ? diagnosticService : serviceLink('specializovana-diagnostika'));
    }
    if (/^(?:(?:nacteni|vycteni|nacist|vycist|precist) (?:chyby?|zavady?|pameti zavad)|pamet zavad)$/.test(term)) {
      if (cost) return answer('Níže je cena samostatného vyčtení paměti a cena základní diagnostiky.', readoutRate(), diagnosticRate(), diagnosticService);
      return answer('Chcete jen vyčíst paměť závad, nebo také zjistit příčinu potíží? V ceníku jsou tyto úkony zvlášť.', diagnosticService, readoutRate(), diagnosticRate());
    }
    if (/^(?:led|matrix(?: led)?|(?:bi ?)?xenon|sklapeni svetel|sklopeni svetel|automatika svetel|svetla|svetlomety)$/.test(term)) {
      const type = term.includes('matrix') ? 'Matrix LED' : term.includes('xenon') ? 'xenonových' : term === 'led' ? 'LED' : '';
      const price = 'Cena seřízení ' + (type ? type + ' ' : '') + 'světel';
      return {...answer('Světla nesvítí, svítí špatně, nebo je chcete seřídit?', serviceLink('serizeni-svetlometu'),
        guide('svetlomety-sviti-nizko-nebo-oslnuji','Světlomety svítí nízko nebo oslňují')),
        intake:{label:'Světlomety', choices:[['Cena seřízení', price, /^(?:cena|kolik to stoji|seridit|serizeni)$/],['Špatně svítí','Světlomety svítí nízko nebo oslňují']]}};
    }
    if (/^po vymene (?:celniho |predniho )?skla$/.test(term)) {
      return answer('Jde o přední kameru za sklem? Potřebu kalibrace ověříme podle konkrétního vozu a výbavy.',
        guide('vymena-celniho-skla-a-kalibrace-kamery','Výměna čelního skla a kalibrace kamery'), assist);
    }
    if (/^(?:rozhozeny radar|radar je rozhozeny|lane assist|front assist|adaptivni tempomat|tempomat|radar|acc)$/.test(term)) {
      return {...answer('Potřebujete kalibraci, nebo systém hlásí závadu? Napište přesné hlášení a zda se měnilo sklo nebo opravovala přední část vozu.', assist, diagnosticService),
        intake:{label:'Jízdní asistenti', choices:[['Cena kalibrace','Cena kalibrace'], ['Diagnostika','Cena základní diagnostiky ODIS']]}};
    }
    if (/^(?:chrasti (?:mi )?motor|motor (?:mi )?chrasti)(?: po startu| za studena)?$/.test(term)) {
      return answer('Kdy se chrastění ozývá a jak dlouho trvá? Podle zvuku samotného nelze potvrdit závadu rozvodů. Pro kontrolu pomůže nahrávka a údaj o teplotě motoru.', diagnosticService, serviceLink('vymena-rozvodu'));
    }
    if (/^(?:vymen[ayu] )?(?:vodni pump[ayu]|vodniho cerpadla|vodni cerpadlo|remen|remene|retez|retezu)$/.test(term)) {
      return clarify('Jde o rozvody motoru, samostatné vodní čerpadlo, nebo pohon příslušenství? Pro nabídku uveďte VIN a nájezd.', serviceLink('vymena-rozvodu'), booking);
    }
    if (/^proplach(?: oleje)?$/.test(term)) {
      return clarify('Máte na mysli převodovku, motor, nebo chladicí soustavu? Vhodný postup ověříme podle vozu.', transmission, carbon, booking);
    }
    if (/^(?:proplachu? (?:oleje )?(?:v )?(?:automatu|prevodovky|prevodovce|dsg|s tronic)|(?:dsg|s tronic) proplach)$/.test(term)) {
      return {...answer('Uveďte VIN, nájezd a poslední výměnu oleje. Podle typu převodovky ověříme předepsaný postup a cenu. Vhodnost proplachu posoudíme individuálně.', transmission, booking),
        intake:{label:'Převodovka',request:'ověření možností výměny oleje v převodovce',fields:['Typ převodovky', 'Kdy se olej naposledy měnil']}};
    }
    if (/^(?:automatika|prevodovka|diagnostika prevodovky|mechatronik[ayu]|spojk[ayu]|(?:vymen[ayu] |oprav[ayu] )?(?:mechatroniky|spojek|spojky)(?: dsg| s tronic)?)$/.test(term) ||
        (!dualClutch.test(q) && /^(?:(?:automat|prevodovka) )?(?:cuka|skube|kope|trha)(?: (?:mi |to )?(?:pri razeni|prevodovka|automat))?$/.test(term) && /razeni|prevodovka|automat/.test(term))) {
      const prompt = 'Jaký typ převodovky máte? Napište, kdy se potíže projevují a co hlásí displej. Příčinu určí až kontrola vozu.';
      return {...(cost ? quote('Cenu opravy ověříme podle typu převodovky a výsledku kontroly.', transmission) : answer(prompt, transmission, diagnosticService)),
        intake:{label:'Převodovka', request:'kontrolu převodovky', fields:['Typ převodovky', 'Projevy při rozjezdu a řazení', 'Hlášení na displeji'],
          clarify:'Pro cenu potřebujeme znát typ převodovky a rozsah práce. Připravte si VIN.',
          choices:[['Diagnostika DSG','Cena diagnostiky DSG',/^dsg(?:cko)?$/],['Diagnostika S tronic','Cena diagnostiky S tronic',/^s ?troni[ck]$/]]}};
    }
    if (/^(?:dekarbonizac[ei](?: motoru)?|karbon(?! tsi$)|zakarbonovan(?:y|ej) motor|(?:mechanicke |chemicke )?cisteni (?:sani|karbonu|egr|vstriku|vstrikovacu))(?: (?:tdi|tsi|diesel|benzin))?$/.test(term)) {
      const prompt = /sani/.test(term) ? 'U sání rozlišujeme chemické a mechanické čištění. Vhodný postup závisí na konkrétním motoru a stavu sání.' :
        /egr|vstrik/.test(term) ? 'Pro posouzení vhodnosti čištění uveďte motor a projevy závady.' :
        'Jde o sání, EGR, nebo vstřikování? Způsob čištění i cena závisí na motoru a výsledku kontroly.';
      return {...answer(prompt + (cost ? ' Pro nabídku pošlete servisu VIN a nájezd.' : ''), carbon,
          ...(/egr|vstrik|tdi|diesel/.test(term) || cost ? [] : [guide('karbonovani-motoru-tsi', 'Karbon na sacích ventilech TSI a TFSI')]),
          section('dalsi-prace','Ceny jednotlivých způsobů čištění'), booking),
        intake:{label:'Čištění motoru',request:'posouzení vhodného způsobu čištění motoru', fields:['Co potřebujete vyčistit', 'Projevy závady a dosavadní kontroly'], price:/sani/.test(term) ? 'Cena čištění sání' : 'Cena dekarbonizace motoru'}};
    }
    if (/^(?:vstriky|vstrikovace|egr)$/.test(term)) {
      return clarify('Řešíte konkrétní závadu, nebo se zajímáte o čištění? Při závadě uveďte projevy a celý výpis z diagnostiky.', diagnosticService, carbon);
    }
    if (/^(?:kontrola|prohlidka|kontrolu|kontroly)(?: vozu| auta| vozidla)? po nehode$/.test(term)) {
      const accident = serviceLink('skodni-udalost-vyridime-za-vas');
      const inspection = rate('kontrola-nehoda','Vstupní technická kontrola vozidla po nehodě');
      return answer('Ceník uvádí hodinovou sazbu vstupní kontroly. Pro nabídku opravy potřebujeme znát rozsah poškození.', ...(cost ? [inspection, accident] : [accident, inspection]), booking);
    }
    if (/^(?:oprava|opravy|opravit|opravu) defektu(?: pneumatiky| pneu)?$/.test(term)) {
      return answer('Možnost opravy závisí na rozsahu a místě poškození pneumatiky.', ...(cost ? [rate('pneu-oprava','Oprava pneumatiky')] : []), tyres, booking);
    }
    if (/^vyvazeni(?: kol| kola)?$/.test(term)) {
      return answer('Samostatné vyvážení účtujeme za jedno kolo.', ...(cost ? [rate('pneu-vyvazeni','Samostatné vyvážení kola')] : []), tyres, booking);
    }
    if (/^(?:(?:(?:servis |plneni |doplneni )?(?:klimy |klimatizace )?)?r ?(?:134 ?a|1234 ?yf)|ozon)$/.test(term) && !cost) {
      return answer(term === 'ozon' ? 'Dezinfekci ozonem najdete v ceníku samostatně.' : 'Pro plnění ověřte označení chladiva na štítku vozu.',
        serviceLink('opravy-diagnostika-plneni-klimatizaci'),
        ...(term === 'ozon' ? [] : [guide('klimatizace-chladivo-r134a-r1234yf', 'Jak poznat R134a, R1234yf a R744?')]),
        section('klimatizace','Ceník klimatizací'));
    }
    if (/^(?:emise|mereni emisi|zajisteni emisi|zaridit emise)$/.test(term)) {
      return answer('Potřebujete zajistit měření emisí, nebo i STK? Napište, kdy současná technická prohlídka končí.', serviceLink('priprava-a-realizace-stk'), section('stk','Příprava a zajištění STK'), booking);
    }
    if (/^(?:hybrid[uy]?|elektromobil[uy]?|elektroaut[oa]|phev|elektro)$/.test(term)) {
      return answer('Uveďte model vozu, rok výroby a požadovanou práci. Podle provedení ověříme možnosti servisu.', serviceLink('servis-hybridnich-a-elektrickych-vozidel'), section('elektromobily','Sazby pro elektromobily a hybridy'));
    }
    const parts = [
      [/^(?:zadni |zadnich )?(?:bubny|bubnu|bubnove brzdy|bubnovych brzd)(?: (?:pro |na |u )?(?:elektromobil\w*|elektroaut\w*|ev))?$/, 'servis-zadnich-bubnovych-brzd-elektromobilu', 'zadních bubnových brzd', 'U elektromobilů ověříme podle provedení zadních brzd, jakou kontrolu nebo seřízení vůz potřebuje.'],
      [/^(?:silentblok[yu]|silenblok[yu]|ramen[ao]?|ulozeni ramen)(?: ramen| napravy| napravnice)?$/, 'vymena-ulozeni-napravnice-a-ramen', 'uložení ramen a nápravnice', 'Jde o uložení ramen, nebo nápravnice? Uveďte nápravu a kdy se ozývá hluk nebo klepání.'],
      [/^(?:tlumic[euy]?|cep[yu]|cepu rizeni)$/, 'diagnostika-podvozku', 'podvozku', 'Uveďte nápravu a popište, kdy se potíže projevují. Test tlumičů a kontrola vůlí jsou různé úkony.'],
      [/^(?:brzdove |brzdovych )?(?:kotouc[eu]|desticky|desticek|kotouce a desticky|kotoucu a desticek)$/, 'diagnostika-podvozku', 'brzd', 'Jde o přední, nebo zadní brzdy? Uveďte, zda chcete kontrolu, výměnu, nebo posouzení možnosti stočení předních kotoučů.'],
    ];
    const partName = term.replace(/^(?:vymen[ayu]|vymenit|servis|kontrol[auy]) /, '').replace(/^(?:predni(?:ch)? |zadni(?:ch)? )(?!(?:bubn))/, '');
    const part = parts.find(([pattern]) => pattern.test(partName));
    if (part) {
      const [,slug,label,prompt] = part;
      const page = serviceLink(slug);
      const related = /bubn/.test(term) ? guide('zadni-bubnove-brzdy-elektromobily-meb', 'Zadní bubnové brzdy elektromobilů na platformě MEB') :
        /kotouc/.test(term) ? serviceLink('oprava-brzdovych-kotoucu') : page === chassis ? null : chassis;
      return {...(cost ? quote(prompt, page) : answer(prompt, page, related, booking)),
        intake:{label:'Kontrola vozu',request:'posouzení stavu ' + label, fields:['Náprava a strana vozu', 'Potíže nebo požadovaná práce']}};
    }
  }

  function serviceQuestion(q, make) {
    if (scopeWords.test(q) && /\b(znack\w*|vozy|auta|skod\w*|audi|vw|volkswagen\w*|seat\w*|cupr\w*)\b/.test(q) &&
        !costWords.test(q) && !/\b(kalibr\w*|diagnostik\w*|vymen\w*|serizeni|klim\w*|rozvod\w*|geometri\w*|olej\w*|elektromobil\w*|hybrid\w*)\b/.test(q)) {
      return answer(workshopBrands, serviceLink('autoservis'), ...(vehicleQuestion(q)?.items || []));
    }
    if (/\b(kartou|berete karty|platebni karty|platby kartami)\b/.test(q) && !/\b(sd|sim|navigac\w*|mapy)\b/.test(q)) {
      return answer('Možnost platby kartou prosím ověřte před návštěvou v kanceláři servisu.', booking);
    }
    if (/\b(vanoce|vanocich|svatky|svatku|silvestra)\b/.test(q) && /\b(otevreno|pracujete|oteviraci|provozni)\b/.test(q)) {
      return answer('Otevírací doba o svátcích se může lišit. Ověřte ji prosím přímo v kanceláři.', booking, directions.find(x => x.href.endsWith('#oteviraci-doba')));
    }
    if (/\b(otevreno|otvirate|otevirate|zavirate|oteviraci (?:doba|hodiny)|provozni doba|pracovni doba|oteviracka|pracujete (?:v sobotu|v nedeli|o vikendu)|do kolika mate|od kolika mate)\b/.test(q)) {
      const weekend = /\b(sobot\w*|nedel\w*|vikend\w*)\b/.test(q);
      return answer((weekend ? 'V sobotu a v neděli máme zavřeno. ' : '') + 'Otevřeno máme Po–Pá 9:00–18:00.', directions.find(x => x.href.endsWith('#oteviraci-doba')));
    }
    const request = workRequest(q, make) || tyreQuestion(q) || (!otherMake.test(q) && routineService(q, make)) || customerTopic(q, make);
    if (request) return request;
    if (!costWords.test(q) && (contactAddress.names.some(name => name === q || (name.includes(' ') && containsPhrase(q, name))) ||
        /^(?:najdi |hledam )?(?:(?:autoservis|servis|jste|kde jste|adresa) )?(?:v |na )?(?:praha zapad|praze zapad|stredocesky kraj|stredoceskem kraji|statenice|statenicich|cerny vul)$/.test(q))) {
      return answer('Najdete nás na adrese Kralupská 90, 252 62 Statenice – Černý Vůl. ' + phones, contactAddress, booking, workshop);
    }
    if (/\b(volno|voln\w* termin\w*|objednam|objednat|objednani|muzu prijet|mohu prijet|termin[yau]?|rezervace|rezervovat)\b/.test(q) && !costWords.test(q)) {
      const day = requestedDay(q);
      const when = day === 'sobotu' || day === 'neděli' ? 'O víkendu máme zavřeno. Volný termín v týdnu' :
        day ? 'Možnost objednání na ' + day : 'Volný termín';
      return answer(when + ' vám potvrdí kancelář na čísle ' + officePhone + '. Připravte si VIN, aktuální nájezd a stručný popis závady nebo požadované práce.', booking);
    }
    if ((/^(?:kontakty?|telefon|telefonni cislo|zavolat)$/.test(q) || /\b(kontaktovat|zavolat|kam volat|vas telefon|mate telefon|cislo na vas|telefon na|kontakt na)\b/.test(q)) &&
        !/\b(pripoj\w*|mobil\w*|sparov\w*|bluetooth|android|carplay|infotainment|sos|asistenci|nehod\w*)\b/.test(q) && !costWords.test(q)) {
      return answer(phones, booking, workshop, contactAddress);
    }
    if (/\b(smazat|vymazat|mazani|vymazani)\b/.test(q) && /\b(chyb\w*|zavad\w*)\b/.test(q)) {
      return answer('Před smazáním si uložte celý výpis závad. Vymazání paměti samo o sobě příčinu závady neodstraní.', fromAnchor(diagnosticGuide, make), diagnosticService);
    }
  }

  // Match complete item names against the published table. Never use a partial
  // match here: several rows differ only by a qualifier or by their unit.
  function namedRate(list, q) {
    const name = q.replace(/^(?:kolik stoji|kolik za|cena|co stoji|na kolik vyjde|cenik) /, '').replace(/ (?:cena|cenik)$/, '');
    const rows = [...list.querySelectorAll('tr[id^="polozka-"]')].filter(row =>
      !/^polozka-t\d+-/.test(row.id) && fold(row.querySelector('th').textContent) === name);
    return rows.length === 1 ? rows[0].id.slice(8) : '';
  }

  function r744Price() {
    return answer(shopText(
      'Standardní servis R744 (CO₂) nezahrnuje doplněné chladivo. To se účtuje po gramech podle skutečně doplněného množství. Bez něj nelze určit celkovou cenu.',
      'The standard R744 (CO₂) service does not include added refrigerant. It is charged per gram actually added. The total depends on that amount.',
      'Der Standard-Klimaservice für R744 (CO₂) enthält kein nachgefülltes Kältemittel. Dieses wird pro tatsächlich nachgefülltem Gramm berechnet. Davon hängt der Gesamtpreis ab.'),
      rate('klima-r744',shopText('Standardní servis klimatizace R744','Standard R744 air conditioning service','Standard-Klimaservice R744')),
      rate('chladivo-r744',shopText('Chladivo R744','R744 refrigerant','Kältemittel R744')),booking);
  }

  function odisPrice() {
    return answer(shopText(
      'Cena je za základní diagnostiku ODIS. Další měření nebo demontáž s vámi domluvíme zvlášť.',
      'This is the price for basic ODIS diagnostics. We agree any additional testing or dismantling separately.',
      'Der Preis gilt für die ODIS-Basisdiagnose. Weitere Messungen oder Demontagearbeiten vereinbaren wir separat.'),
      rate('diagnostika-odis',shopText('Základní diagnostika ODIS','Basic ODIS diagnostics','ODIS-Basisdiagnose')),booking);
  }

  function hourlyPrice(list, q, original = q) {
    const link = section('hodinove-sazby',shopText('Hodinové sazby mechanických prací','Mechanical labour rates','Stundensätze für mechanische Arbeiten'));
    const {year,otherDate} = statedVehicleYear(q);
    if (otherDate) return {...answer(askBuildYear(),link,booking),noIntake:true};
    if (year && Number(year)<2010) return answer(shopText('Tabulka osobních vozů platí pro evropské modely od roku výroby 2010. U staršího vozu požádejte kancelář o individuální ověření.','The passenger-car table applies to European models built in 2010 or later. For an older car, ask the office to check your individual request.','Die Pkw-Tabelle gilt für europäische Modelle ab Baujahr 2010. Bei einem älteren Fahrzeug lassen Sie Ihre Anfrage vom Büro prüfen.'), link, booking);
    const modelQuery = q.replace(/\b(superb|golf|passat|phaeton|tiguan|touran|kodiaq|karoq|crafter|transporter|multivan|amarok|enyaq)u\b/g, '$1')
      .replace(/\boctavii\b/g, 'octavia').replace(/\bid([3457])\b/g,'id $1');
    const electrical = /\b(?:elektrik\w*|elektrisch\w*|elektroprac\w*|elektroarbeit\w*|electrical)\b/.test(q);
    // Powertrain and work type are independent. “Elektropráce” alone does
    // not tell us whether the car is electric. Distinguish the iV badge from
    // the Roman numeral IV in an Octavia or Superb generation label.
    const evModel = /\b(?:citigoe|e (?:golf|up|tron|crafter|caddy|transporter|caravelle)|id ?(?:[3457]|buzz)|mii electric|born|enyaq|elroq|tavascan)\b/.test(modelQuery);
    const hybrid = /\b(?:hybrid\w*|phev|gte|e ?hybrid|tfsi e)\b/.test(modelQuery) ||
      /\b(?:[Oo][Cc][Tt][Aa][Vv][Ii][Aa]|[Ss][Uu][Pp][Ee][Rr][Bb])\s+iV\b/.test(original);
    const electric = evModel || hybrid || /\b(?:elektromobil\w*|elektrick\w* (?:vuz|vozidl\w*|auto)|electric (?:car|vehicles?)|ev|elektroauto\w*|elektrofahrzeug\w*)\b/.test(q);
    const ambiguousBadge = !electric && /\b(?:octavia|superb) iv\b/.test(modelQuery);
    if (/\b(?:vysokonapet\w*|hochvolt\w*|high voltage|trakcn\w* bater\w*|traction batter\w*|traktionsbatter\w*)\b/.test(q))
      return {...answer(shopText('Opravy trakčních baterií ani zásahy do vysokonapěťových komponent neprovádíme.',
        'We do not repair traction batteries or work on high-voltage components.',
        'Wir reparieren keine Traktionsbatterien und führen keine Eingriffe an Hochvoltkomponenten durch.'),booking),noIntake:true};
    const commercial = /\b(crafter|transporter|multivan|caddy|caravelle|california|amarok|praktik|uzitkov\w*|nutzfahrzeug\w*|camper van)\b/.test(modelQuery);
    function modelRate(zone, fallback) {
      // Read labels and prices directly from the published table. A shorter
      // name is ignored only if it is part of a more specific matching name.
      const options = [...(list?.querySelectorAll('#cenik-'+zone+' tr[id^="polozka-t'+(zone==='uzitkove'?'2':'4')+'-"]') || [])]
        .flatMap(row => (row.querySelector('th')?.textContent || '').split(/[;,/]/).map(fragment => ({
          name:fragment.trim().replace(/^(?:VW|Volkswagen|Škoda|Audi|SEAT|CUPRA|ABT)\s+/i,''),
          row
        }))).map(v=>({...v,key:fold(v.name).replace(/!/g,'')}));
      const hits = options.filter(v=>v.key.length>2 && containsPhrase(modelQuery,v.key));
      const specific = hits.filter(v=>!hits.some(other=>other.key!==v.key && containsPhrase(other.key,v.key)));
      if (new Set(specific.map(v=>v.row)).size!==1) return answer(fallback.message,fallback.item,booking);
      const {row} = specific[0];
      const title = row.querySelector('th')?.textContent.trim();
      const value = row.querySelector('.approved-price-value')?.textContent.trim();
      if (!title || !value) return answer(fallback.message,fallback.item,booking);
      return answer(title + ': ' + value + ' ' + local.vat + shopText(
        ' za hodinu mechanické práce pro evropské modely od roku výroby 2010. Díly a materiál jsou zvlášť; služby s vlastní cenou se řídí ceníkem.',
        ' per hour of mechanical labour for European models built from 2010. Parts and materials are extra; separately priced services follow their own rates.',
        ' pro Stunde mechanische Arbeit für europäische Modelle ab Baujahr 2010. Teile und Material werden separat berechnet; für gesondert bepreiste Leistungen gilt deren eigener Preis.'),
        {href:'../cenik/#'+row.id,title,description:serviceConfig.label},booking);
    }
    const electricSection = section('elektromobily',shopText('Hodinové sazby pro elektromobily a hybridy','Hourly rates for electric and hybrid vehicles','Stundensätze für Elektro- und Hybridfahrzeuge'));
    if (electrical) {
      const explicitConventional = /\b(?:spalovac\w*|benzin\w*|diesel\w*|tdi|tsi|conventional|petrol|gasoline|verbrenner\w*)\b/.test(q);
      const modelNamed = commercial || /\b(?:octavia|superb|fabia|polo|golf|passat|touran|tiguan|kodiaq|karoq|a[1-8]|q[2-9])\b/.test(modelQuery);
      if (!electric && !explicitConventional && (!modelNamed || ambiguousBadge))
        return answer(shopText('Jde o běžný vůz, elektromobil, nebo hybrid? Napište model a typ pohonu. Elektropráce mají různé sazby.',
          'Is this a conventional, electric or hybrid car? Please give the model and powertrain. Electrical labour rates differ.',
          'Handelt es sich um einen Verbrenner, ein Elektroauto oder einen Hybrid? Bitte nennen Sie Modell und Antriebsart. Die Stundensätze unterscheiden sich.'),
          serviceLink('cenik'),booking);
      return answer(shopText('Elektropráce mají vlastní sazbu; nejde o sazbu mechanické práce.',
        'Electrical work has its own rate, separate from mechanical labour.',
        'Elektroarbeiten haben einen eigenen Satz, getrennt von mechanischen Arbeiten.'),
        electric ? rate('t5-0',shopText('Elektropráce na elektromobilech a hybridech','Electrical work on EVs and hybrids','Elektroarbeiten an Elektro- und Hybridfahrzeugen')) :
          rate('prace-elektrikar',shopText('Elektrikářské práce na běžných vozech','Electrical work on conventional vehicles','Elektroarbeiten an konventionellen Fahrzeugen')),
        booking);
    }
    if (electric && (!hybrid || evModel)) return modelRate('elektromobily',{item:electricSection,message:shopText(
      'Vyberte model a rozlište mechanické práce od elektroprací.','Choose the model and distinguish mechanical from electrical work.','Wählen Sie das Modell und unterscheiden Sie zwischen mechanischen Arbeiten und Elektroarbeiten.')});
    if (commercial) return modelRate('uzitkove',{item:section('uzitkove',shopText('Užitkové a obytné vozy','Commercial vehicles and camper vans','Nutzfahrzeuge und Wohnmobile')),
      message:shopText('Sazba za hodinu práce závisí na modelu vozu.','The hourly labour rate depends on the model.','Der Stundensatz hängt vom Fahrzeugmodell ab.')});
    let message = shopText('Vyberte model vozu v tabulce hodinových sazeb. Díly a materiál se účtují zvlášť.','Select the model in the hourly rate table. Parts and materials are extra.','Wählen Sie das Fahrzeugmodell in der Stundensatztabelle. Teile und Material werden separat berechnet.');
    if (list && !/\b(?:elektrik\w*|elektrisch\w*|elektroarbeit\w*|electrical)\b/.test(q)) {
      const models = [...list.querySelectorAll('#cenik-hodinove-sazby .approved-model-line')].flatMap(line =>
        line.textContent.split(':').pop().split(/[,/]/).map(part => {
          const model = part.replace(/\(.*\)/g, '').trim();
          return {model, key:fold(model), row:line.closest('tr')};
        }));
      const matches = models.filter(x => x.key.length >= 2 && x.key !== 'cc' && containsPhrase(modelQuery, x.key))
        .filter(x => !models.some(y => y.key !== x.key && containsPhrase(y.key, x.key) && containsPhrase(modelQuery, y.key)));
      if (new Set(matches.map(x => x.row)).size === 1) {
        const {model, row} = matches[0];
        const amount = row.querySelector('.approved-price-value')?.textContent.trim();
        if (amount) message = model + ' – ' + amount + ' ' + local.vat + shopText(' za hodinu mechanické práce. Platí pro evropské modely od roku výroby 2010. Díly a materiál se účtují zvlášť.',' per hour of mechanical labour for European models built in 2010 or later. Parts and materials are extra.',' pro Stunde mechanische Arbeit für europäische Modelle ab Baujahr 2010. Teile und Material werden separat berechnet.');
      }
    }
    return answer(message, link, booking);
  }

  function requestedRate(q) {
    if (/\b(geometri\w*|sbihavost\w*|(?:nastaveni|nastavit)\b.*\b(riditeln\w*|natace\w*))/.test(q)) {
      if (/\b(riditeln\w*|natace\w*)/.test(q) && /\bzadni\w*/.test(q)) return /\bnastav\w*/.test(q) ? 'geometrie-nastaveni' : 'geometrie-zadni-rizena';
      if (/\bpo (oprav\w*|vymen\w*)/.test(q)) return /\b(jedn[eyu]|1) naprav\w*/.test(q) ? 'geometrie-oprava' : '';
      return 'geometrie-standard';
    }
    if (/\b(serid\w*|seriz\w*|nastav\w*|kalibr\w*)/.test(q)) {
      if (/\b(mlhov\w*|mlhovek)\b/.test(q)) return 'svetlomety-mlhovky';
      if (/\bmatrix\b/.test(q)) return 'svetlomety-matrix';
      if (/\b(?:bi)?xenon\w*/.test(q)) return 'svetlomety-xenon';
      if (/\bhalogen\w*/.test(q)) return 'svetlomety-halogen';
      if (/\blaser\w*/.test(q)) return 'svetlomety-laser';
      if (/\bled\b/.test(q) && /\b(svet\w*|far\w*|lamp\w*|serizeni led|seridit led)\b/.test(q)) return 'svetlomety-led';
    }
    const gas = q.replace(/\br (134|1234|744)/g, 'r$1').replace(/134 a\b/g, '134a').replace(/1234 yf\b/g, '1234yf').match(/\b(r134a|r1234yf|r744|co2)\b/g);
    const climate = /\bklim\w*/.test(q);
    if (/\bozon\w*/.test(q)) return 'klima-ozon';
    if (climate && /\bde[zs]infek\w*/.test(q)) return 'klima-dezinfekce';
    if (climate && /\b(unik\w*|tesnost\w*)/.test(q)) return 'klima-unik';
    if (gas?.length && (climate || /\b(gram\w*|chladiv\w*|plneni|doplneni)\b/.test(q))) {
      const types = new Set(gas.map(g => g === 'co2' ? 'r744' : g));
      if (types.size === 1) return (/\b(gram\w*|chladiv\w*)\b/.test(q) && !/\b(servis|plneni|doplneni)\b/.test(q) ? 'chladivo-' : 'klima-') + [...types][0];
    }
    if (/\b(kol[ao]?|pneu\w*|gum\w*)\b/.test(q)) {
      if (/\buskladn\w*/.test(q)) return 'pneu-uskladneni';
      if (/\bvyvaz\w*/.test(q) && !/\b(prezut\w*|vymen\w*)/.test(q)) return 'pneu-vyvazeni';
      if (/\blikvidac\w*/.test(q)) return 'pneu-likvidace';
      if (/\boprav\w* (?:pneu\w*|gum\w*)/.test(q)) return 'pneu-oprava';
    }
    for (const [pattern, id] of [
      [/\btest\w* brzd\b/, 'test-brzd'], [/\btest\w* tlumic\w*/, 'test-tlumicu'],
      [/\b(mereni|tloustky) laku\b/, 'mereni-laku'], [/\bendoskop\w*/, 'kontrola-endoskop'],
      [/\b(vyriz\w*|zajisteni) stk\b/, 'stk-vyrizeni'], [/\b(predprohlid\w*|kontrol\w* pred) stk\b/, 'stk-kontrola'],
      [/\b(priuc\w*|kodov\w*|nakod\w*|prizpusob\w*) (?:nove\w* )?klic\w*/, 'kodovani-klic'],
      [/\b(bater\w*|clanek)\b.*\b(?:cr ?)?2032\b/, 'baterie-2032'], [/\b(bater\w*|clanek)\b.*\b(?:cr ?)?2025\b/, 'baterie-2025'],
    ]) if (pattern.test(q)) return id;
    if (/\brozvod(?!ov[kc])\w*/.test(q) && !/\bretez\w*/.test(q)) {
      if (/\btdi\b/.test(q)) return 'rozvody-tdi';
      if (/\btsi\b/.test(q)) return 'rozvody-tsi';
    }
  }

  async function priceQuestion(q, original = q) {
    if (quantityQuestion.test(q)) return;
    const battery = /\b((?:auto)?bater\w*|akumulator\w*)\b/.test(q) && !/\b(klic\w*|ovladac\w*|trakc\w*|vysokonapet\w*|48v|48 v|elektromobil\w*|hybrid\w*)\b/.test(q);
    const coding = battery && /\b(prihlas\w*|zaregistr\w*|registr\w*|(?:na)?kodov\w*|adapt\w*|prizpusob\w*)\b/.test(q) && !/\b(online|aplikac\w*|ucet|myskoda)\b/.test(q);
    const specialBattery = /\b(bater\w*|akumulator\w*)\b/.test(q) && /\b(trakc\w*|vysokonapet\w*|48v|48 v|elektromobil\w*|hybrid\w*)\b/.test(q);
    if (specialBattery && (costWords.test(q) || /\b(prihlas\w*|registr\w*|kodov\w*|adapt\w*)\b/.test(q))) {
      return quote('Nejdříve ověříme typ baterie a možnosti servisu.', serviceLink('servis-hybridnich-a-elektrickych-vozidel'));
    }
    if (!costWords.test(q) && !coding && !/\bkontrola geometrie po oprave\b/.test(q)) return;
    const gearbox = gearboxWords.test(q);
    const transmission = serviceLink('prevodovky-dsg-s-tronic');
    const combined = /\b(a|plus|zaroven|vcetne)\b/.test(q);
    const light = /\b(svet\w*|matrix|mlhov\w*|xenon\w*|halogen\w*|laser\w*)\b/.test(q);
    const adas = /\b(radar\w*|kamer\w*|acc|adas)\b/.test(q);
    const glass = /\bvymen[au] (?:celniho )?skla\b/.test(q);
    const repair = /\b(oprava|opravy|opravu|opravit|opravite|opraveni|repase)\b/.test(q);
    if (combined && ((gearbox && /\bmotor\w*\b/.test(q)) || (light && adas) ||
        (adas && glass) || (/\bmlhov\w*/.test(q) && /\b(matrix|led|xenon\w*)\b/.test(q)) ||
        (/\bklim\w*/.test(q) && /\bgeometri\w*/.test(q)) ||
        (/\bdiagnostik[ayu]\b/.test(q) && /\b(vymen\w*|oprav\w*|kalibr\w*)\b/.test(q)))) {
      return quote('Poptáváte více úkonů. Pro celkovou nabídku uveďte všechny požadované práce.', serviceLink('cenik'));
    }
    if (/\b(bater\w*|akumulator\w*)\b/.test(q) && /\b(klic\w*|ovladac\w*)\b/.test(q) && !/\b(?:cr ?)?20(?:32|25)\b/.test(q) && !/\bkodov\w*/.test(q)) {
      return answer('Jaké označení je na původní baterii? Níže jsou ceny jednotlivých článků bez práce.', rate('baterie-2032','Baterie 2032'), rate('baterie-2025','Baterie 2025'), booking);
    }
    if (/\b(kalibr\w*|seriz\w*)\b/.test(q) && adas && /\b(po vymene|po oprave)\b/.test(q) && /\bskl\w*\b/.test(q)) {
      return answer('Cena platí pro kalibraci jednoho systému. Rozsah ověříme podle výbavy vozu. Výměna skla v této částce není zahrnuta.', rate('kalibrace-asistent','Kalibrace asistenčního systému'), serviceLink('serizeni-kalibrace-jizdnich-asistentu'), booking);
    }
    if (repair && !/\b(pneu\w*|gum\w*|geometri\w*)\b/.test(q)) {
      return quote('Cena opravy závisí na příčině závady a potřebných dílech.', gearbox ? transmission : diagnosticService);
    }
    if (coding && !costWords.test(q) && /\b(agm|efb|start stop)\b/.test(q)) {
      return answer(registrationWords.replacement,
        {title:'Přizpůsobení 12V baterie', href:'../rady-pro-ridice/slaba-12v-baterie/#article-battery-technology', description:ui.guide},
        rate('kodovani-baterie','Kódování baterie'), booking);
    }
    if (coding) return answer('Uvedená cena je za kódování 12V baterie. Baterie a její výměna se účtují zvlášť.', rate('kodovani-baterie','Kódování baterie'), booking);
    if (/\bolej\w*/.test(q) && /\b(vymen\w*|proplach\w*)/.test(q)) {
      if (/\b(haldex\w*|4x4|diferencial\w*|rozvodov\w*)\b/.test(q)) return quote('U pohonu všech kol záleží na konkrétní součásti a provedení vozu.');
      return quote(gearbox ? 'Cena závisí na typu převodovky a rozsahu výměny. Uveďte také nájezd vozu.' : 'Cena závisí na motoru, oleji a použitých filtrech.', gearbox && transmission);
    }
    if (gearbox && /\b(oprav\w*|kalibr\w*|vymen\w*|repas\w*)/.test(q)) return quote('Rozsah práce na převodovce je potřeba ověřit pro konkrétní vůz.', transmission);
    if (/\b(napich\w*|precist|prectete|vycteni|nacteni|vycist)\b/.test(q) && /\b(napich\w*|chyb\w*|zavad\w*|pamet\w*)\b/.test(q)) {
      return answer('Samostatné načtení paměti a základní diagnostika jsou dva různé úkony. Zde jsou jejich ceny.', readoutRate(), diagnosticRate(), diagnosticService);
    }
    if (gearbox && /\bdiagnostik\w*/.test(q)) {
      if (!dualClutch.test(q)) return quote('Potřebujeme ověřit typ převodovky. Sazba za diagnostiku DSG a S tronic se nevztahuje na každý automat.', transmission);
      return answer('Jde o základní diagnostiku převodovky. Rozsah případné opravy určíme podle výsledku.', rate('diagnostika-dsg','Základní diagnostika převodovky DSG / S tronic'), transmission, booking);
    }
    if (gearbox && /\bolej\w*\b/.test(q)) return quote('Cena závisí na typu převodovky a požadovaném rozsahu práce.', transmission);
    if (battery && /\bvymen\w*/.test(q)) return quote('Cena výměny závisí na typu a kapacitě baterie.');
    if (/\b(kamer\w*|lane assist)\b/.test(q) && /\b(radar\w*|acc)\b/.test(q) && /\b(kalibr\w*|seriz\w*)/.test(q)) {
      return answer('Cena je za jeden systém. Pro kameru a radar ověříme rozsah a celkovou cenu podle VIN a výbavy.', rate('kalibrace-asistent','Kalibrace asistenčního systému'), serviceLink('serizeni-kalibrace-jizdnich-asistentu'), booking);
    }
    if (/\bdiagnostik\w*/.test(q) && /\b(brzd\w*|abs|ridic\w* jednot\w*)\b/.test(q)) {
      return quote('K určení rozsahu diagnostiky potřebujeme přesný popis potíží.', diagnosticService);
    }
    if (/\bvymen\w*\b/.test(q) && /\b(brzdov\w* kapalin\w*|chladici kapalin\w*)\b/.test(q)) {
      return quote('Cena samotné kapaliny nezahrnuje její výměnu.', section('material','Ceny materiálu'));
    }
    const list = await approvedPrices().catch(() => null);
    if (/\b(hodinov\w*|hodin[auy]|sazba|prace na (?!beznych))\b/.test(q) && !/\b(vymen\w*|rozvod\w*|diagnostik\w*)\b/.test(q)) return hourlyPrice(list, q, original);
    const id = (list && namedRate(list, q)) || requestedRate(q);
    if (id) {
      const row = list?.getElementById('polozka-' + id);
      const title = row?.querySelector('th')?.textContent.trim();
      if (title) {
        let message = 'Cena podle aktuálního ceníku J&S SERVIS.';
        if (id === 'geometrie-oprava') message = 'Tato cena platí pro kontrolu po opravě jedné nápravy. Seřízení geometrie je v ceníku samostatně.';
        if (id === 'kodovani-klic') message = 'Cena zahrnuje kódování. Nový klíč se účtuje zvlášť.';
        if (id === 'diagnostika-odis') message = 'Další měření nebo demontáž s vámi domluvíme zvlášť.';
        if (id.startsWith('rozvody-')) message = 'Jde o cenu práce pro vybrané motory. Materiál a použitelnost pro váš vůz ověříme podle VIN.';
        if (/^klima-r/.test(id)) message = 'Cena servisu nezahrnuje doplněné chladivo. To se účtuje podle skutečného množství.';
        if (id.startsWith('chladivo-')) message = 'Toto je jednotková cena chladiva. Práce se účtuje zvlášť.';
        if (id.startsWith('svetlomety-')) message = 'Cena platí pro seřízení daného typu světel.';
        return answer(message, rate(id,title), booking);
      }
      return answer('Cenu teď nemohu načíst. Ověřte prosím položku přímo v ceníku.', serviceLink('cenik'), booking);
    }
    if (/\brozvod(?!ov[kc])\w*/.test(q)) {
      const car = /\boctavi[aei]\b/.test(q) ? ' u vozu Škoda Octavia' :
        /\bsuperb[au]?\b/.test(q) ? ' u vozu Škoda Superb' : /\bpassat[au]?\b/.test(q) ? ' u vozu Volkswagen Passat' : '';
      return answer('Cena výměny rozvodů' + car + ' závisí na motoru a potřebných dílech. Pro nabídku nám pošlete VIN a aktuální nájezd.', booking, serviceLink('vymena-rozvodu'));
    }
    if (/\bgeometri\w*/.test(q) && /\bpo (oprav\w*|vymen\w*)/.test(q)) return answer('Po opravě záleží na počtu náprav a typu kontroly.', section('geometrie','Geometrie náprav'), booking);
  }

  // Fetch one static, localised index on demand. No search text, including
  // misspellings, is ever used in a network request. Matches are links only.
  let fullIndex;
  const language = document.documentElement.lang.slice(0, 2);
  async function siteResults(query, make) {
    const parts = query.split(' ');
    if (readColours(parts).length || /\b(stop|[pbcu] ?\d\w*|sviti|blika|mazani|olejnicka|kontrolk\w*|vystrah\w*|warning|warnung|pozar|nehoda|nebrzdi|tlak oleje|fire|oldruck)\b/.test(query)) return [];
    const terms = [...new Set(parts.filter(w => w.length >= 2 && w.length <= 40 &&
      /\p{L}/u.test(w) && (parts.length === 1 || (!ignore.has(w) && !filler.has(w) && !vagueWords.has(w)))))].slice(0, 8);
    if (!terms.length) return [];
    if (!fullIndex) {
      fullIndex = fetch(new URL('site-words.json', hub), {signal:AbortSignal.timeout?.(6500)})
        .then(response => {
          if (!response.ok) throw Error('Site index unavailable');
          return response.json();
        }).then(({pages, words}) => ({
          pages:pages.map(([slug,title]) => ({slug,title,heading:fold(title).split(' ')})),
          words, keys:Object.keys(words)
        })).catch(() => { fullIndex = undefined; return null; });
    }
    const index = await fullIndex;
    if (!index) return [];
    const scores = new Map();
    for (const term of terms) {
      const hits = new Map();
      function collect(word, weight) {
        const pages = index.words[word];
        // Repeated mentions on one page never increase its rank.
        const rarity = Math.log(1 + index.pages.length / pages.length);
        for (const id of pages) {
          const page = index.pages[Math.abs(id) - 1];
          if (page.slug.startsWith('rady-pro-ridice/') &&
              !matchesGuideModel(page.slug.split('/')[1], query, make)) continue;
          if (make && page.slug.startsWith('rady-pro-ridice/kontrolky-') &&
              page.slug !== 'rady-pro-ridice/kontrolky-' + make + '/') continue;
          const score = weight * rarity * (page.heading.includes(word) ? 3 : id < 0 ? 1.8 : 1);
          hits.set(page, Math.max(hits.get(page) || 0, score));
        }
      }
      const exact = Object.hasOwn(index.words, term);
      if (exact) collect(term, 1);
      // Never fuzzy-match numbers, part identifiers or diagnostic codes.
      if (/^\p{L}{4,}$/u.test(term)) {
        for (const word of index.keys) {
          if (word === term || !/^\p{L}+$/u.test(word)) continue;
          if (word.startsWith(term)) collect(word, (exact ? .14 : .72) * term.length / word.length);
          else if (!exact && term.length >= 5 && nearby(term, word)) collect(word, .64);
          else if (!exact && term.length >= 6 && Math.abs(term.length - word.length) <= 2 &&
              word.startsWith(term.slice(0, -2))) collect(word, .32);
        }
      }
      for (const [page, score] of hits) {
        const previous = scores.get(page) || {total:0, matches:0, titled:false};
        previous.titled ||= page.heading.includes(term);
        scores.set(page, {total:previous.total + score, matches:previous.matches + 1});
      }
    }
    return [...scores].filter(([,score]) => terms.length===1 ? score.titled || score.total>=2 : score.titled || score.matches>=2)
      .sort(([,a],[,b]) => b.matches - a.matches || b.total - a.total)
      .slice(0, 10).map(([{slug,title}]) => {
        const path = '../' + slug;
        return {title, href:slug.startsWith('rady-pro-ridice/') ? guideHref(path, make) : path,
          description:local.related};
      });
  }

  function longLife(q, make) {
    const short = /^(?:long|longl|longli|longlif|long l|long li|long lif)$/.test(q) ||
      (czech && /^(?:(?:olej|cena|servis|interval) long|long (?:olej|cena|servis|interval))$/.test(q));
    if (!short && !/\blong ?(?:life|live|laif|lajf|liffe|lief|lif|lyfe|lajv|life[mu])\b/.test(q)) return;
    if (readColours(q.split(' ')).length || /\b(sviti|mazani|tlak|olejnick\w*|blika|kontrolk\w*|stop|vystrah\w*|varovani|unik\w*|netesn\w*|ubyva|zer\w*|spotreb\w*|warning|pressure|oldruck|warnung|blink\w*|leucht\w*)\b/.test(q)) return;
    const [question, message, interval, oil, change] = {
      cs:['Myslíte LongLife?', 'U proměnlivého intervalu určuje termín výměny oleje vůz podle provozu. Samotný nápis LongLife na oleji interval neprodlužuje.',
        'Pevný interval a LongLife', 'LongLife a normy motorového oleje VW', 'Kdy měnit motorový olej'],
      de:['Meinen Sie LongLife?', 'Beim flexiblen Service berechnet das Fahrzeug den Ölwechseltermin je nach Nutzung. Die Bezeichnung LongLife auf dem Öl verlängert das Intervall allein nicht.',
        'Festes Intervall und LongLife', 'LongLife und VW-Ölnormen', 'Wann ist ein Ölwechsel fällig?'],
      en:['Do you mean LongLife?', 'With flexible servicing, the vehicle calculates when an oil change is due based on use. A LongLife label on the oil alone does not extend the interval.',
        'Fixed intervals and LongLife', 'LongLife and VW oil specifications', 'When to change the engine oil']
    }[language];
    const link = (path, title) => ({href:guideHref('../rady-pro-ridice/' + path, make), title, description:ui.guide});
    const schedule = link('servisni-intervaly/#longlife', interval);
    const spec = link('oleje/#longlife', oil);
    const mileageComparison = czech && /\b(?:15 ?000|30 ?000|15 tisic|30 tisic)\b/.test(q);
    const when = link(mileageComparison ? 'kdy-menit-motorovy-olej/#article-oil-fixed-flexible' : 'kdy-menit-motorovy-olej/#article-chapter-3', change);
    const timing = /\b(kdy|jak casto|kolik km|po kolika|when|wann|wechseln)\b/.test(q) || mileageComparison;
    const product = /\b(olej\w*|long ?life (?:iii|iv|3|4)|norm\w*|viskozit\w*|[05]w|oil|ol|motorol|specification)\b/.test(q);
    if (czech && costWords.test(q) && !quantityQuestion.test(q) && !timing) {
      return {...quote('Pro cenu oleje nebo celé výměny ověříme předepsanou normu, množství a filtr podle vozu.', spec),
        intake:{label:'Olejový servis',request:'nabídku olejového servisu LongLife',fields:['Poslední výměna oleje a stav servisního ukazatele', 'Požadované filtry']}};
    }
    const items = timing ? [when, schedule, spec] : product ? [spec, schedule, when] : [schedule, when, spec];
    const text = product && !timing && czech ? 'Při výběru oleje LongLife rozhoduje norma VW předepsaná pro konkrétní motor. Samotná viskozita ani obchodní název nestačí.' : message;
    return {items, message:(short ? question + ' ' : '') + text,
      intake:{label:'LongLife', choices:[['Cena výměny oleje', 'Cena výměny oleje LongLife', /^(?:kolik to stoji|cena|vymena oleje|kolik za vymenu)$/],
        ['Interval výměny', 'Kdy měnit olej LongLife', /^(?:interval|kdy|kolik km|po kolika km|jak casto)$/],
        ['Výběr oleje', 'Jaký olej LongLife', /^(?:olej|jaky olej|jaka norma)$/]]}};
  }

  // For incomplete or spoken Czech expressions, suggest topics without
  // inventing a diagnosis or quoting a rate based on a fuzzy match.
  const quickTopics = [
    [/^(?:diag|diagn|diagno|diagnos|diagnost|diagnosti|diagnostik)$/, 'Diagnostika', 'kompletni-diagnostika-vaseho-vozu', 'specializovana-diagnostika', 'rady-pro-ridice/co-znamena-chybovy-kod'],
    [/^(?:kal|kali|kalib|kalibr|kalibra|kalibrac|radar|radar acc|rad)$/, 'Kalibrace', 'serizeni-kalibrace-jizdnich-asistentu', 'rady-pro-ridice/vymena-celniho-skla-a-kalibrace-kamery', 'serizeni-svetlometu'],
    [/^(?:klim|klimat|klimati|klimatiz|klimoska|klimosku|klimacka)$/, 'Klimatizace', 'opravy-diagnostika-plneni-klimatizaci', 'rady-pro-ridice/klimatizace-prestava-chladit'],
    [/^(?:geom|geome|geomet|geometr|geometri|sbihavost)$/, 'Geometrie', 'geometrie-vozidla', 'rady-pro-ridice/auto-tahne-ke-strane'],
    [/^(?:rozv|rozvo|rozvod|rozvodak|rozvodaky|rozvodovej remen|rozvdy|rozvodi)$/, 'Rozvody', 'vymena-rozvodu', 'rady-pro-ridice/kdy-menit-rozvody'],
    [/^(?:olejov|olejovy|olejak|olejovej filtr)$/, 'Motorový olej', 'rady-pro-ridice/kdy-menit-motorovy-olej', 'rady-pro-ridice/oleje'],
    [/^(?:brzd|brzden)$/, 'Brzdy', 'diagnostika-podvozku', 'rady-pro-ridice/brzdy-hluci-nebo-vibruji', 'rady-pro-ridice/brzdova-kapalina'],
    [/^(?:maz|maza|mazan)$/, 'Mazání motoru', 'rady-pro-ridice/cervena-vystraha-tlaku-oleje', 'rady-pro-ridice/oleje'],
    [/^(?:adbl|adblu|ad blue|adblu[e]?cko|adblucko|edblu|adblju)$/, 'AdBlue', 'rady-pro-ridice/adblue-a-odpocet-do-zakazu-startu'],
    [/^(?:brzdovka|brzdovku|brzdovky kapalina)$/, 'Brzdová kapalina', 'rady-pro-ridice/brzdova-kapalina'],
    [/^(?:dvo[uj]hmot\w*|dvou hmot\w*|dual mass flywheel|setrvak\w*)$/, 'Dvouhmotový setrvačník', 'rady-pro-ridice/dvouhmotovy-setrvacnik-priznaky', 'rady-pro-ridice/klepani-na-volnobeh-a-pri-vypnuti-motoru'],
    [/^(?:filtr pevnejch castic|dpfko|de pe ef|depeefko|depeef|dp ef)$/, 'Filtr pevných částic', 'rady-pro-ridice/cisteni-vyfukovych-plynu', 'rady-pro-ridice/auto-ztraci-vykon'],
    [/^(?:dsgcko|de es ge|deesge|automaticka prevodovka|automat)$/, 'Převodovka', 'prevodovky-dsg-s-tronic', 'rady-pro-ridice/udrzba-dsg-s-tronic'],
    [/^(?:altik|altak|alternator)$/, 'Dobíjení', 'rady-pro-ridice/kontrolka-dobijeni-za-jizdy', 'rady-pro-ridice/slaba-12v-baterie'],
    [/^(?:turbo|turbo mi netahne|turbo netlaci)$/, 'Přeplňování motoru', 'rady-pro-ridice/auto-ztraci-vykon', 'kompletni-diagnostika-vaseho-vozu'],
    [/^(?:rucka|rucku|rucni brzda|elektricka rucka)$/, 'Parkovací brzda', 'rady-pro-ridice/parkovaci-brzda-nejde-uvolnit'],
  ];
  // Distinguish symptoms from explicitly priced work in the two translated
  // editions. Require a vehicle system and a relevant action or symptom.
  async function foreignDriverIntent(q, make) {
    if (language !== 'en' && language !== 'de') return;
    const de = language === 'de';
    const msg = (en, german) => de ? german : en;
    const s = de ? q.replace(/ae/g,'a').replace(/oe/g,'o').replace(/ue/g,'u').replace(/ß/g,'ss') : q;
    const has = pattern => pattern.test(q) || (de && pattern.test(s));
    const guide = (slug, anchor = '') => {
      const path = '../rady-pro-ridice/' + slug + '/';
      const link = source.querySelector('#warning-lights a[href="' + path + '"]') ||
        source.querySelector('#warning-lights a[href^="' + path + '"]:not([aria-label])');
      return link && {href:guideHref(path + anchor, make), title:link.textContent.trim(), description:ui.guide};
    };
    const heat = 'auto-netopi-ventilator-fouka', coolant = 'ubyva-chladici-kapalina', batt = 'slaba-12v-baterie';
    const brakes = 'brzdy-hluci-nebo-vibruji', wheels = 'auto-tahne-ke-strane', stk = 'pred-stk-a-merenim-emisi';
    const brake = has(/\b(?:brak(?:e|es|ing)|(?:ab)?brems\w*)\b/);
    const coolantWord = has(/\b(?:cool[ae]nt|antifreeze|expansion tank|kuhl(?:mittel|wasser|flussigkeit)\w*|ausgleichsbehalter)\b/);
    // Never let an inferred price or ordinary symptom displace an emergency.
    const red = has(/\b(?:red|rot(?:e|es|em|en|er)?)\b/);
    if (has(/\b(?:fire|flames|flammen|fahrzeugbrand|motorbrand|unfall|accident|collision|oil pressure|oldruck)\b/)) return;
    // Verified coolant warnings have already been handled with the exact instrument-message exception.
    if (brake && has(/\b(?:brakes? (?:have |has )?(?:failed|failing)|no brakes|brakes? (?:do not|don t|doesn t|won t) work|pedal (?:sinks|goes to the floor)|keine bremswirkung|bremst nicht|bremspedal (?:sinkt|fallt durch)|bremsversagen)\b/))
      return answer(msg('Stop safely, do not drive on and call roadside assistance.', 'Sicher anhalten, nicht weiterfahren und Pannenhilfe rufen.'),guide('brzdovy-pedal-ztvrdl-nebo-se-propada'));
    const failedLamps = de ?
      /\b(?:bremslicht\w*|bremsleucht\w*) (?:ist |sind )?(?:defekt|kaputt|aus(?:gefallen)?|leuchtet nicht|leuchten nicht|geht nicht|gehen nicht|funktioniert nicht|funktionieren nicht)\b/ :
      /\b(?:brake lights?|stop (?:lamps?|lights?)) (?:isn t|aren t|is not|are not|do not|don t|doesn t|does not|won t) (?:work\w*|light(?: up)?|come on)\b|\b(?:brake lights?|stop (?:lamps?|lights?)) (?:is |are )?(?:out|not working|broken)\b/;
    if (has(failedLamps)) return {...answer(msg('Do not set off with faulty brake lights. If you are already driving, pull over safely and arrange assistance.',
      'Mit defekten Bremsleuchten nicht losfahren. Unterwegs das Fahrzeug sicher abstellen und Pannenhilfe organisieren.'),
      {title:msg('Brake lights not working','Bremsleuchten funktionieren nicht'),href:guideHref('../rady-pro-ridice/nesviti-brzdova-svetla-auta/#article-now',make),description:ui.guide}),noIntake:true,drivingAdvice:true};
    const withoutStartStop = s.replace(/\b(?:start stop[p]?|stop[p]? start)\b/g, '');
    if (/\b(?:stop warning|stop message|stop engine|stop motor|stop meldung|motor stoppen|motor abstellen)\b/.test(withoutStartStop) && stopHelp)
      return answer(ui.stop_warning, fromAnchor(stopHelp, make));
    if (red || has(/\b(?:flashing|blinkt|blinkend\w*|abs|epb|warnleuchte|warnmeldung|warning light|warning lamp)\b/)) return;

    const cost = has(/\b(?:price\w*|cost\w*|how much|how expensive|how much do you charge|quote|preis\w*|kost\w*|wie teuer|was bezahl\w*)\b/) &&
      !has(/\bhow much (?:coolant|antifreeze|time|water|fluid|distance|current)\b/);
    const reserve = has(/\b(?:book(?:ing)?|appointment|termin\w*|buchen|bucht|vereinbaren)\b/);
    // Match the named component before interpreting a failure to start as an engine fault.
    // Ask which heater is fitted when the customer only identifies an auxiliary heater.
    if (de && !cost && !reserve) {
      const failure = /^(?:startet|springt|lauft|geht|funktioniert|heizt) (?:(?:auch|jetzt|oft|manchmal|plotzlich|leider|immer noch) )?nicht\b|^lasst sich nicht (?:mehr )?(?:starten|einschalten)\b/;
      const namedFailure = re => [...s.matchAll(re)].some(m => failure.test(s.slice(m.index + m[0].length)));
      const parking = namedFailure(/\bstandheizung /g);
      if (parking || namedFailure(/\b(?:zuheizer|zusatzheizung) /g)) {
        const heating = guide('nezavisle-topeni-nefunguje');
        if (namedFailure(/\b(?:motor|auto|wagen|fahrzeug) /g))
          return answer('Sie nennen zwei Startprobleme. Welches möchten Sie zuerst klären: Motor oder Heizung?', guide('auto-nestartuje'), heating);
        if (parking)
          return answer('Wie versuchen Sie die Standheizung einzuschalten? Funktioniert sie über das Fahrzeugmenü, die App oder die Fernbedienung?', heating);
        return answer('Meinen Sie den automatischen Zuheizer oder eine separat einschaltbare Standheizung? Bitte nennen Sie Modell, Baujahr und wann die Heizwirkung ausbleibt. Der verlinkte Ratgeber behandelt die Standheizung.', heating);
      }
    }
    const align = has(/\b(?:align(?:ment)?|aligment|ach[s]?vermess\w*|spur(?:einstell\w*|vermess\w*))\b/) &&
      !has(/\b(?:radar|camera|kamera|scheinwerfer|headlight\w*|headlamp\w*)\b/);
    const battery = has(/\b(?:bat{1,2}er(?:y|ies|ie\w*)|starterbatter\w*|agm|efb|12v|12 volt|starterakku)\b/);
    const coding = has(/\b(?:cod(?:e|ing|ier\w*)|register\w*|registration|registrier\w*|adapt\w*|anlern\w*)\b/);
    const lowVolt = battery && !has(/\b(?:traction|traktion\w*|hochvolt\w*|high voltage|hv|48 ?v|electric vehicle|hybrid\w*|key|keyfob|remote|schlussel\w*|phone|telefon|app|account|konto|online)\b/);
    if (cost && battery && has(/\b(?:key(?:fob)?|remote control|(?:auto|funk)?schlussel\w*)\b/)) {
      const type = s.match(/\b(?:cr ?)?(2032|2025)\b/)?.[1];
      const types = type ? [type] : ['2032','2025'];
      return answer(msg('Check the code on the old key battery. The listed prices cover the cell only.',
        'Lesen Sie die Bezeichnung auf der alten Schlüsselbatterie ab. Die angegebenen Preise gelten nur für die Knopfzelle.'),
        ...types.map(t => rate('baterie-' + t, msg('Key battery ', 'Schlüsselbatterie ') + t)));
    }
    const inspection = !has(/\b(?:tuv|tuev|mot)\b/) && has(/\b(?:stk|readiness|emiss?ions? (?:test|check)|emissons? (?:test|check)|roadworthiness|hauptuntersuch\w*|abgas(?:mess\w*|pruf\w*|untersuch\w*))\b/);
    if (has(/\b(?:seat heater|heated seat|sitzheizung)\b/) && has(/\b(?:cold|hot|kalt\w*|heiss\w*|warm)\b/))
      return answer(local.found, guide('vyhrivani-sedadla-nefunguje-nebo-prehriva'));
    if ((cost || reserve) && has(/\b(?:high voltage|traction|hybrid\w*|48 ?v|hochvolt\w*|traktion\w*)\b/) && has(/batt?er|akku/))
      return answer(help.quote, booking, serviceLink('servis-hybridnich-a-elektrickych-vozidel'));
    const failed = inspection && has(/\b(?:failed (?:its |my |the |our )?(?:czech )?(?:stk|roadworthiness|emissions|inspection|test)|(?:stk|inspection|test) (?:has )?failed|retest|reinspection|re inspection|durchgefallen|nachpruf\w*|nicht bestanden)\b/);
    const discs = has(/\b(?:dis[ck]s?|rotors?|bremsscheib\w*)\b/) && (brake || has(/\b(?:front|rear|vorder\w*|hinter\w*)\b/));
    const turnDiscs = discs && has(/\b(?:resurfac\w*|skim\w*|machin\w*|turn(?:ing)?|abdreh\w*)\b/);
    const steer = has(/\b(?:steer(?:ing|in)? wheel|lenkrad\w*)\b/);
    const pulls = has(/\b(?:pull(?:s|ing)?|veer\w*|zi(?:eh\w*|eht)|drift\w*)\b/) && has(/\b(?:left|right|side|links|rechts|seite)\b/);
    const wobble = has(/\b(?:shudder\w*|shak\w*|judder\w*|vib(?:e?r)?at\w*|puls\w*|zitter\w*|flatter\w*|rubbel\w*|ruttel\w*|vibrier\w*|seitenschlag|run ?out)\b/);
    const cold = has(/\b(?:cold|no heat|no warmth|not warm|t get warm|not heat\w*|doesn t heat|kalt\w*|nicht warm|einseitig)\b/) ||
      has(/\b(?:warm|hot)\b/) && has(/\b(?:only|just|nur|bloss|einseitig)\b/) && has(/side|seite/);
    const air = has(/\b(?:heater|heating|cabin|vent[s]?|fan|pass[ae]nger side|air blows|heizung\w*|heizluft|geblase\w*|luft|fahrerseite|beifahrerseite)\b/);
    const coolLoss = coolantWord && has(/\b(?:los\w*|leak\w*|disappear\w*|empty\w*|empties|drop\w*|fall\w*|puddle\w*|verlier\w*|verschwind\w*|pfutz\w*|sink\w*|fehlt|stand.*fallt|trocken|kuhl(?:mittel|wasser)verlus\w*)\b/);
    const cell = lowVolt && (coding || has(/\b(?:flat|drain\w*|dead|weak|overnight|night|leer\w*|entlad\w*|schwach\w*|uber nacht)\b/));
    // A standalone prefix may suggest a guide, never a price or a diagnosis.
    const short = [
      [/^(?:wheel alig(?:n(?:m(?:e(?:n)?)?)?)?|achsvermes(?:s(?:u(?:n)?)?)?)$/, wheels],
      [/^(?:brake (?:judd(?:e)?|vibrat(?:i(?:o(?:n)?)?)?)|bremsrubbe(?:l)?)$/, brakes],
      [/^(?:heizgebl(?:a(?:s)?)?|cabin heat(?:e)?)$/, heat],
      [/^(?:kuhlmittelverl(?:u(?:s)?)?|coolant lea)$/, coolant],
      [/^(?:starterbat(?:t(?:e(?:r(?:i)?)?)?)?|start stop batt(?:e(?:r)?)?)$/, batt],
      [/^(?:abgaspr(?:u(?:f(?:u(?:n)?)?)?)?|emissions tes)$/, stk]
    ].find(([re]) => has(re));
    if (short) return answer(local.related, guide(short[1]));
    const guideSlug = failed ? 'co-delat-po-neuspesne-stk' : inspection ? stk :
      (brake && wobble || /\bbremsrubbeln\b/.test(s)) ? brakes :
      (steer && has(/\b(?:off cent(?:re|er)|crooked|schief|schrag)\b/) || pulls) ? wheels :
      coolLoss ? coolant : air && cold && !has(/\b(?:seat heater|heated seat|sitzheizung|parking heater|standheizung|air conditioning|klimaanlage)\b/) ? heat :
      cell ? batt : '';
    if (!guideSlug && !align && !turnDiscs) return;
    const relevant = guideSlug || (align ? wheels : brakes);
    const related = guide(relevant, relevant === batt && coding ? '#article-battery-technology' : '');
    if ((cost || reserve) && has(/\b(?:bmw|mercedes|toyota|renault|ford|nissan|tesla|volvo|honda|peugeot|hyundai|kia|opel|fiat|citroen|porsche|mazda|dacia|suzuki)\b/))
      return answer(msg('We service Volkswagen, Audi, Škoda, SEAT and CUPRA vehicles. Contact a workshop for your make.',
        'Wir betreuen Volkswagen, Audi, Škoda, SEAT und CUPRA. Wenden Sie sich für dieses Fahrzeug an eine Werkstatt für Ihre Marke.'),serviceLink('autoservis') || booking);
    if (reserve && !cost) return answer(help.quote, booking, related);
    if (!cost) return guideSlug ? answer(replies[guideSlug] || local.found, related, local.checkBookings?.[guideSlug]) : undefined;
    // Show an amount only for one clearly identified price-list item. Parts,
    // combined jobs, rear discs and vehicle-specific repairs need a quote.
    let id;
    if (inspection && !failed) {
      const prep = has(/\b(?:pre ?(?:inspection|stk|check)|check before|before (?:the )?(?:czech )?stk|vorab\w*|vorpruf\w*|vorbereit\w*|kontrolle vor)\b/);
      const full = has(/\b(?:arrang\w*|including.{0,30}fees|abwickl\w*|vorfuhr\w*|inklusive.{0,30}gebuhr\w*)\b/);
      if (prep !== full) id = prep ? 'stk-kontrola' : 'stk-vyrizeni';
    } else if (align && !has(/\b(?:check only|check without|nur (?:messen|kontrollieren)|kontrolle|check|rear wheel steering|hinterachslenkung|repair\w*|reparatur\w*)\b/)) id='geometrie-standard';
    else if (lowVolt && coding && !has(/\b(?:includ\w*|fitting|install\w*|itself|together with|einbau|samt|sowie|mitsamt|inkl\w*|insgesamt)\b/) && !has(/\b(?:and|und) (?:a |the |eine |der )?(?:new |neue )?(?:battery|batterie|car battery)\b/)) id='kodovani-baterie';
    else if (turnDiscs && has(/\b(?:front|vorder\w*)\b/) && !has(/\b(?:rear|hinter\w*|pads|belag\w*|bremsbelag\w*)\b/)) {
      if (has(/\b(?:both|two|2|beid\w*|zwei)\b/)) id='kotouce-oba';
      else if (has(/\b(?:one|single|1|eine[rsmn]?|einzig\w*)\b/)) id='kotouc-jeden';
    }
    const combo = (Number(align)+Number(lowVolt && coding)+Number(turnDiscs)+Number(inspection))>1 ||
      has(/\b(?:radar|calibration|kalibrier\w*|oil change|olwechsel|incl(?:uding)? (?:the )?battery|battery and|batterie samt|einbau und|und einbau)\b/);
    if (!id || combo) return answer(help.quote, booking, related);
    const table = await approvedPrices().catch(() => null);
    const label = table?.getElementById('polozka-' + id)?.querySelector('td,th')?.textContent.trim();
    if (!label) return answer(help.quote, serviceLink('cenik'), booking);
    return answer(id === 'kodovani-baterie' ? msg('The price covers battery registration. The battery and fitting are separate.',
      'Der Preis gilt für die Batterieanpassung. Batterie und Einbau werden separat berechnet.') : local.found, rate(id,label), related, booking);
  }

  async function shortTopic(q, make) {
    const term = q.replace(/^(?:prosim |hledam |mam dotaz na |co je |co je to |co znamena |resim |potrebuji |potrebuju )/, '').replace(/ prosim$/, '');
    const topic = quickTopics.find(([pattern]) => pattern.test(term));
    if (!topic) return;
    const [, label, ...paths] = topic;
    const {advice} = await loadCatalogue();
    const links = paths.map(path => {
      if (!path.startsWith('rady-pro-ridice/')) return serviceLink(path);
      const article = advice.find(a => a.slug === path.split('/')[1]);
      if (article) return {title:article.title,href:guideHref('../' + path + '/', make),description:ui.guide};
    });
    if (paths[0] === 'rady-pro-ridice/dvouhmotovy-setrvacnik-priznaky') {
      return answer(replies['dvouhmotovy-setrvacnik-priznaky'], ...links);
    }
    return answer('Hledáte téma „' + label + '“?', ...links);
  }

  // Recognise a symptom from two independent clues. A single part name cannot
  // establish a fault. DTCs, stop warnings and out-of-scope requests run first.
  function czechGuideIntent(q, make) {
    if (!czech || costWords.test(q) || /\b(objedn\w*|rezerv\w*|termin\w*|poptav\w*|nacen\w*)\b/.test(q)) return;
    if (/\b(cerven\w*|zluta|zlute|kontrolk\w*|stopka|vystrah\w*|blika|nebrzdi)\b/.test(q)) return;
    const has = re => re.test(q);
    const guide = (slug, anchor, title, msg, service) => answer(msg,
      {title, href:guideHref('../rady-pro-ridice/'+slug+'/#'+anchor, make), description:ui.guide},
      service && serviceLink(service), booking);
    const braking = has(/\b(brzdi[mst]?|brzden\w*|pribrzd\w*|zabrzd\w*|brzd\w* pedal|brzdy|brzde[nm])\b/);
    const shake = has(/\b(vibr\w*|vybrac\w*|(?:roz)?kmit\w*|rozklep\w*|chvej\w*|trese|tres|tras\w*|kop(?:e|ou|ani)|puls\w*|pulz\w*|drnc\w*)\b/);
    if ((braking && shake || has(/\bkotouc\w*\b/) && (shake || has(/\b(haz\w*|hazi|hodi)\b/))) &&
        !has(/\b(dsg|motor\w*|rozjezd\w*|abs|snih\w*|ledu)\b/)) {
      return guide('brzdy-hluci-nebo-vibruji','article-brake-vibration-after-replacement','Vibrace volantu nebo pedálu při brzdění','Cítíte vibrace jen při brzdění, nebo i při jízdě bez brzdy? V servisu lze změřit házivost kotouče i náboje a porovnat tloušťku kotouče po obvodu. Pokud brzdy zeslábly nebo vůz výrazně táhne, bezpečně zastavte a dál nejeďte.','oprava-brzdovych-kotoucu');
    }
    if (has(/\b(vul[ei]|opotrebovan\w*|vybit\w*)\b/) && has(/\b(?:rizeni|cep\w*|axialn\w* tahl\w*)\b/) && has(/\b(?:geometri\w*|cep\w*|axialn\w* tahl\w*)\b/)) {
      return guide('auto-tahne-ke-strane','article-steering-joint-play','Vůle v řízení a kontrola čepů před geometrií','Před seřízením geometrie se kontrolují čepy, táhla a další části podvozku. Pokud volant nově nereaguje spolehlivě nebo má výraznou vůli, bezpečně zastavte a dál nejeďte.','diagnostika-podvozku');
    }
    const pull = has(/\b(tahne|tahnuti|staci|uhyb\w*|zanasi|utika)\b/) && has(/\b(doleva|doprava|vlevo|vpravo|stran\w*)\b/);
    const wheel = has(/\bvolant\w*\b/) && has(/\b(kriv\w*|nakrivo|sikm\w*|vyosen\w*|na stranu|neni rovne)\b/);
    if ((pull || wheel) && !braking && !has(/\b(volant\w* (?:nejde|ztuhl|zamek)|klic\w*)\b/)) {
      return guide('auto-tahne-ke-strane','article-after-wheel-change','Auto táhne ke straně nebo má křivý volant','Začalo to po přezutí, nárazu nebo opravě podvozku? Zkontrolujeme pneumatiky a vůle. Podle nálezu změříme geometrii obou náprav. Při náhlé změně řízení bezpečně zastavte.','geometrie-vozidla');
    }
    const cold = has(/\b(topi\w*|netopi\w*|topen\w*|studi|studen\w*|zima|tepl[oey]|hreje|hork\w*|mrzn\w*|nezahre\w*)\b/);
    const zone = has(/\b(vlev[ou]|vprav[ou]|vlevo|vpravo|spolujezd\w*|ridic\w*|stran\w*|pul auta|kabin\w*)\b/);
    if (zone && cold && !has(/\b(nezavisl\w*|webasto|klim\w*|ptc|vyhri\w*|sedad\w*|sedac\w*|bater\w*|hybrid\w*|phev|gte|e hybrid|nefouka|brzd\w*|kol[oa])\b/)) {
      return guide('auto-netopi-ventilator-fouka','article-heating-one-side','Topení hřeje jen na jedné straně','Nastavte na obou stranách stejnou teplotu. Liší se teplota, nebo i síla vzduchu? Podle toho ověříme proudění z výdechů, funkci směšovacích klapek a průtok výměníkem.','kompletni-diagnostika-vaseho-vozu');
    }
    const coolant = has(/\b(chladic\w*|chlazen\w*|fridex\w*|antifri[sz]\w*|nemrznouc\w*|expanz\w*|voda|vodu|vody|nadobce)\b/);
    const loss = has(/\b(m[iy]zi|ubyv\w*|ubejv\w*|ztrac\w*|ztrat[ay]|doli[vj]\w*|dolejv\w*|doleva[mnt]|dolejvam|kles\w*|unika)\b/);
    if (coolant && loss && !has(/\b(ostrik\w*|klima\w*|chladivo$|paliv\w*|olej\w*|nadrzi|v kabine po desti)\b/) &&
        (has(/\b(chladic\w*|chlazen\w*|fridex\w*|antifri[sz]\w*|nemrznouc\w*|expanz\w*|nadobce|louz\w*|sucho|nikde)\b/))) {
      return guide('ubyva-chladici-kapalina','article-coolant-without-puddle','Ubývá chladicí kapalina, pod autem je sucho','Poznamenejte si, o kolik hladina za studena klesla a za jak dlouho. Horkou expanzní nádobku neotvírejte. Při červené výstraze chlazení bezpečně zastavte a řiďte se přesným pokynem na displeji.','specializovana-diagnostika');
    }
    if (has(/\b((?:auto)?bater\w*|agm|efb)\b/) && has(/\b(start ?stop\w*|agm|efb)\b/) &&
        has(/\b(vymen\w*|nov\w*|zaps\w*|adapt\w*|do start ?stop\w*|prihlas\w*|registr\w*)\b/) &&
        !has(/\b(trakc\w*|48v|po vymene|vybij\w*|nabij\w*|klic\w*)\b/)) {
      return guide('slaba-12v-baterie','article-battery-technology','Volba a přizpůsobení baterie AGM nebo EFB','Před výměnou ověříme stav baterie a dobíjení. Správnou technologii, kapacitu a případnou registraci nové 12V baterie určuje konkrétní vůz.','kompletni-diagnostika-vaseho-vozu');
    }
  }

  // Crisis words tolerate one missing or swapped letter. A typo must not send
  // "Auto hří" or "protismr na dálnici" to an unrelated article. Variants that
  // are real words in the site text (brzy, volat, osel, snu…) stay unchanged.
  const crisisWords = ('protismer protismeru protismerem hori horelo kour kouri pozar plameny ohen nebrzdi brzdy brzda brzdi propadl propada nehoda nehodu nehode naboural tunel tunelu zraneny zranena zraneni krvaci prehriva olejnicka volant ztuhl ztezkl zhasl vyfukove spaliny smrdi blika pichl defekt benzin nafta dosel dosla palivo srna srnu zver snezi vanice voda vode zaplavena ledovka airbag dalnici').split(' ');
  const crisisKeep = new Set('brdy brzd brzy hor horel kur ode ohne osel plamen snu spalin vda vod volat vyukove'.split(' '));
  const crisisTypos = new Map();
  for (const word of crisisWords) {
    const add = typo => { if (typo !== word && !crisisWords.includes(typo) && !crisisKeep.has(typo) && !crisisTypos.has(typo)) crisisTypos.set(typo, word); };
    for (let i = 0; i < word.length; i++) add(word.slice(0, i) + word.slice(i + 1));
    for (let i = 0; i < word.length - 1; i++) add(word.slice(0, i) + word[i + 1] + word[i] + word.slice(i + 2));
  }
  function fixCrisisTypos(q) {
    return q.replace(/\bvyukove (?=plyn)/g, 'vyfukove ')
      .replace(/\b\p{L}{3,}\b/gu, token => crisisTypos.get(token) || token);
  }

  function normalizeCustomerQuery(raw) {
    const base = raw.replace(/\bad blue\b/g, 'adblue')
      .replace(/\b(chyba|kod|dtc|code|fehlercode)(?=[pbcu]\d[0-9a-f]{3,}\b|\d{5}\b)/g, '$1 ');
    return czech ? fixCrisisTypos(base)
      .replace(/\b(?:stat stop|startstop)\b(?=.*\b(?:nenaskoc\w*|nenastart\w*|nerozbeh\w*|nestartuje)\b)/g, 'start stop')
      .replace(/\bblika (?:mi )?(?:pecen[ey]|zlut[ey]) kure\b/g, 'blika kontrolka motoru')
      .replace(/\b(?:kontrlka|kontolka|kontorlka|kontrkolka)\b/g,'kontrolka')
      .replace(/\bkolk(?= stoji\b)/g,'kolik')
      .replace(/\bradru\b/g,'radaru')
      .replace(/\b(?:kalibracii|kalibraec|kalibarc[iu])\b/g, 'kalibrace')
      .replace(/\b(?:na)?stel(?:ovani|ovat|ujte)\b(?= (?:predn\w* )?(?:radar\w*|acc)\b)/g, 'serizeni')
      .replace(/\b(?:geomterie|geometire)\b/g, 'geometrie')
      .replace(/\bkaplina\b/g, 'kapalina')
      .replace(/\bchladci\b/g, 'chladici')
      .replace(/\besteka\b/g, 'stk')
      .replace(/\b(?:dizl|dyzl)\b/g,'diesel')
      .replace(/\bbenzinak[ua]?\b/g,'benzinove auto').replace(/\bbenal\b(?= (?:do|misto) (?:naft\w*|diesel\w*|tdi)\b)/g,'benzin')
      .replace(/\bvybrace\b/g, 'vibrace')
      .replace(/\b(?:kalibrce|kalibrece|kalibace|kalibarce|kalibrase)\b/g, 'kalibrace')
      .replace(/\b(?:diagnostka|diagnostyka|diagnositka|djagnostika|diangostika)\b/g, 'diagnostika')
      .replace(/\bprezout\b/g, 'prezuti')
      .replace(/\b(?:geomerie|geometie|geometrii)\b/g, 'geometrie')
      .replace(/\b(?:de es ge|deesge|dsgcko)\b/g, 'dsg')
      .replace(/\b(?:klimosk[auy]|klimack[auy])\b/g, 'klimatizace')
      .replace(/\b(?:rozvodak|rozvodaky|rozvodovej remen|rozvdy|rozvodi)\b/g, 'rozvody')
      .replace(/\b(?:de pe ef|depeefko|depeef|dpfko)\b/g, 'dpf')
      .replace(/\b(?:brzdovka|brzdovku)\b/g, 'brzdova kapalina')
      .replace(/\b(?:edblu|adblucko|adbluecko)\b/g, 'adblue')
      .replace(/\b(?:stronik|s tronik)\b/g, 's tronic')
      .replace(/\bprevodovak\b/g, 'prevodovka')
      .replace(/\b(?:dvouhmotak|setrvak)\b/g, 'dvouhmotovy setrvacnik')
      .replace(/\b(?:dekarbonizce|dekarbo)\b/g, 'dekarbonizace')
      .replace(/\bsvtla\b/g, 'svetla')
      .replace(/\b(?:pasik[au]?|pasat[au]?)\b/g, 'passat')
      .replace(/\b(?:o[ck]tavk[auy]|o[ck]tavce|oktavi[aei]|octavie)\b/g, 'octavia')
      .replace(/\b(?:sup|supa|supu|superp|superbik)\b/g, 'superb')
      .replace(/\b(?:volksvagen|volkswagn|volswagen|folksvagen|folcvagen|vevecko)\b/g, 'volkswagen')
      .replace(/\b(?:fabka|fabku|fabce)\b/g, 'fabia')
      .replace(/\b(?:audyna|audina|audinu)\b/g, 'audi')
      .replace(/\bkupra\b/g, 'cupra')
      .replace(/\btemomat(u|em)?\b/g, 'tempomat$1')
      .replace(/\bodisu\b/g, 'odis')
      .replace(/\bhlidani (?:jizdnich )?pruhu\b/g, 'lane assist')
      .replace(/\bdiag\b/g, 'diagnostika')
      .replace(/\bstronic\b/g, 's tronic')
      .replace(/\b(?:nanalezen|nenalezn|nenaleznut)\b/g, 'nenalezen')
      .replace(/\b(?:olejncka|olejnika|olejnycka)\b/g, 'olejnicka')
      .replace(/\b(?:kabli|kablay|kabliky)\b/g, 'kabely')
      .replace(/\b(?:boost(r|ra)|bustr)\b/g, 'booster')
      .replace(/\b(?:prevjezdu|prejzdu)\b/g, 'prejezdu')
      .replace(/\b(?:zranei|zranenyho)\b/g, 'zraneni')
      .replace(/\b(?:pecka|pecku|pecko)\b/g, 'p')
      .replace(/\b(?:kalkulac[ei]|naceneni|nacenit|cenovka|cenovku|cenovou nabidku|cenova nabidka)\b/g, 'cena')
      .replace(/\b(?:rozvodoveho|rozvodovy) (remene|remen|retezu|retez)\b/g, (phrase, part) =>
        costWords.test(base) || orderWords.test(base) ? 'rozvody ' + part : phrase) : base;
  }

  // Colour may describe the fluid or bodywork. Require an explicit selection or test request.
  function coolantColourQuestion(q, make) {
    if (!/\b(?:barv\w*|colou?r\w*|farb\w*|cerven\w*|ruzov\w*|zelen\w*|fialov\w*|modr\w*|red|pink|green|purple|violet|blue|rot(?:e|en|em|es|er)?|rosa\w*|gr(?:u|ue)n\w*|violett\w*|blau\w*)\b/.test(q) ||
        !/\b(?:chladic\w* (?:kapalin\w*|okruh\w*|soustav\w*)|chlazeni|fridex\w*|nemrznouc\w*|coolant|antifreeze|cooling system|ku(?:e)?hl(?:mittel|wasser|flussigkeit|kreislauf|system)\w*)\b/.test(q) ||
        /\b(?:stop|kontrolk\w*|vystrah\w*|displej\w*|sviti|blika\w*|warn\w*|dashboard|display|overheat\w*|(?:u|ue)berhitz\w*|leucht\w*|blink\w*|flashing|steam|par[ay]|dampf|unik\w*|netesn\w*|leak\w*|undicht\w*|ub[iy]v\w*|verlier\w*|kles\w*|prehr\w*|[pbcu]\d\w*)\b/.test(q)) return;
    const lang = document.documentElement.lang.slice(0,2);
    const cost = /\b(?:cen\w*|kolik (?:to )?stoji|how much|cost\w*|price|quote|preis\w*|kost\w*|wie teuer)\b/.test(q);
    const test = /\b(?:tlakov\w* (?:zkous\w*|test\w*)|zkousk\w* tesnosti|(?:pressure|coolant|cooling system) (?:test\w*|check\w*)|druckpr(?:u|ue)f\w*|drucktest\w*|pr(?:u|ue)fung|abdr(?:u|ue)ck\w*)\b/.test(q);
    const choice = /\b(?:jak(?:a|ou|y|e)|muzu (?:pouzit|dol\w*)|vhodn\w*|dol[iy]\w*|dopl\w*|dolit|smich\w*|mich\w*|which|what colou?r|can i (?:use|add|mix)|top(?:ping)? up|welch\w*|nachfu(?:e)?ll\w*|misch\w*|geeignet)\b/.test(q);
    if (cost && test && !otherMake.test(q) && !/\b(?:tesla|suzuki|co2|compression|klimatiz\w*|air conditioning|klimaanlage)\b/.test(q)) {
      const message = {
        cs:'Pro cenu kontroly chlazení pošlete VIN a důvod měření. Podle toho ověříme rozsah a cenu tlakové zkoušky. Měření CO₂ je jiný úkon.',
        en:'For a cooling-system test quote, send the VIN and tell us why you want the test. We can then confirm the scope and price of a pressure test. A CO₂ test is a separate service.',
        de:'Für einen Preis zur Prüfung des Kühlsystems nennen Sie bitte die FIN und den Anlass. Danach können wir Umfang und Preis der Druckprüfung bestätigen. Eine CO₂-Messung ist eine eigene Leistung.'
      }[lang];
      return {...answer(message, booking, serviceLink('specializovana-diagnostika')), noIntake:true};
    }
    const namedCoolant = /\bg ?(?:11|12(?: ?evo)?|13)\b/.test(q);
    if ((!choice && !namedCoolant) || cost) return;
    const path = '../rady-pro-ridice/chladici-kapaliny/';
    const link = source.querySelector('a[href^="'+path+'"]:not([aria-label])');
    if (!link) return;
    const message = {
      cs:'Barva kapaliny nestačí k určení její normy ani mísitelnosti. Ověřte předpis v návodu pro svůj vůz. Pro ověření v servisu nám pošlete VIN a označení kapaliny, kterou chcete dolít.',
      en:'Colour alone does not identify a coolant specification or establish whether two coolants can be mixed. Check your vehicle handbook. To have us check it, send the VIN and the label of the product you intend to add.',
      de:'Die Farbe allein gibt weder die Kühlmittelspezifikation noch die Mischbarkeit an. Prüfen Sie die Vorgabe in der Betriebsanleitung Ihres Fahrzeugs. Für eine Prüfung durch uns senden Sie bitte die FIN und die Bezeichnung des vorgesehenen Kühlmittels.'
    }[lang];
    return {...answer(message, fromAnchor(link,make)), noIntake:true};
  }

  // Match a symptom reported in the driver's own words. Keep DTC decoding,
  // urgent warnings and the distinction between an observation and a cause.
  function reportedWorkshopSymptom(input, make) {
    const lang = document.documentElement.lang.slice(0, 2);
    const q = input.replace(/ß/g,'ss').replace(/\bcluch\b/g,'clutch').replace(/\bkuplungs/g,'kupplungs')
      .replace(/\bspojkvo\w*/g,'spojkovy').replace(/\bpadal\b(?= se nevraci)/g,'pedal');
    const has = r => r.test(q);
    const t = (cs,en,de) => ({cs,en,de})[lang];
    function topic(slug, fragment, message) {
      const path = '../rady-pro-ridice/'+slug+'/';
      const a = source.querySelector('a[href="'+path+'"]') || source.querySelector('a[href^="'+path+'"]');
      if (a) return {...answer(message, {...fromAnchor(a,make), href:guideHref(path+fragment,make)}),noIntake:true};
    }
    const clutch = has(/\b(?:spojk\w*|clutch|kupplung\w*)\b/);
    if (clutch && !has(/\b(?:dsg|s tronic|automatic|automatik|automat\w*)\b/) &&
        !has(/\b(?:nezust\w*|nepropad\w*|neni (?:zasek\w*|propadl\w*)|not (?:stuck|on the floor)|isn t stuck|nicht (?:unten|am boden|durchgefallen))\b/) && (
        has(/\b(?:propadl\w*|spadl\w*|zustal\w*|zustav\w*|lezi|zasekl\w*|nevraci|nejde zvednout)\b/) && has(/\b(?:pedal|padal|podlaz\w*|podlah\w*|dole)\b/) ||
        has(/\bclutch(?: pedal)?\b/) && has(/\b(?:stuck|stay\w*|remain\w*|drop\w*|fell|won t (?:return|come back)|doesn t (?:return|come back))\b/) && has(/\b(?:down|floor|return|come back|pedal)\b/) ||
        has(/\bkupplung(?:spedal)?\b/) && has(/\b(?:durchgefallen|bleibt (?:ganz )?(?:unten|am boden)|kommt nicht (?:mehr )?(?:hoch|zuruck|zurueck))\b/))) {
      return topic('spojkovy-pedal-se-nevraci','#article-now',t('Pokud spojkový pedál zůstal dole, bezpečně zastavte a dál nejeďte. Vůz nerozjíždějte a zavolejte asistenci.',
        'If the clutch pedal stays down, stop safely and do not drive on. Do not try to move off. Call roadside assistance.',
        'Bleibt das Kupplungspedal unten, halten Sie sicher an und fahren Sie nicht weiter. Nicht anfahren. Rufen Sie die Pannenhilfe.'));
    }
    if (has(/\b(?:cen[auy]|cenik|kolik (?:stoji|za)|objedn\w*|price|quote|how much|book(?:ing)?|costs?|kosten|termin|angebot)\b/)) return;
    if (lang === 'cs' && has(/\bvolnob(?:eh|ezn)\w*\b/) &&
        has(/\b(?:houpe|houpou|kolisa\w*|litaji|plavou|skacou)\b/) &&
        !has(/\b(?:karoseri\w*|podvoz\w*|tlumic\w*|klep\w*|rachot\w*|po nerovnostech)\b/)) {
      return topic('klepani-na-volnobeh-a-pri-vypnuti-motoru','#article-observe',
        'Kolísají na místě otáčky motoru, nebo se vůz chvěje i při stálých otáčkách? Napište, zda to dělá za studena nebo po zahřátí a jestli svítí kontrolka motoru.');
    }
    if (has(/\b(?:tsi|tfsi|ea888)\b/) && has(/\b(?:v?olej\w*|oil|oel\w*|ol\w*)\b/) &&
        has(/\b(?:zer[eu]|bere|spotreb\w*|doleva\w*|stiraci krouz\w*|oil control rings?|burn(?:s|ing)?|eats?|using|uses|consumption|frisst|verbrauch\w*|olverbrauch|oelverbrauch|oelabstreifring\w*|olabstreifring\w*)\b/) &&
        !has(/\b(?:nezere|nebere|nespotreb\w*|not (?:burn(?:ing)?|use|using)|doesn t (?:burn|use)|no oil consumption|kein\w* (?:oel|ol|oelverbrauch|olverbrauch)|nicht (?:mehr )?verbrauch\w*)\b/)) {
      return topic('motor-spotrebovava-olej','#article-tsi-oil-rings',t(
        'Kolik oleje doléváte a na kolik kilometrů? Uveďte motor a nájezd. Samotná spotřeba nepotvrzuje závadu pístních kroužků.',
        'How much oil do you add, and over what distance? Give the engine and mileage. Oil consumption alone does not establish a piston ring fault.',
        'Wie viel Öl füllen Sie auf welcher Strecke nach? Nennen Sie Motor und Kilometerstand. Der Verbrauch allein belegt keinen Defekt der Kolbenringe.'));
    }
    const limp = has(/\b(?:nouz(?:ak|ov)\w*|limp(?: home)? mode|notlauf\w*|loses? boost|ztrac\w* (?:tah|vykon))\b/);
    const load = has(/\b(?:do kopce|pri zatizeni|pri akceleraci|uphill|on (?:a )?hills?|under load|(?:am|auf dem) berg|unter last|beschleunig\w*)\b/);
    const ignition = has(/\b(?:restart\w*|vypnuti (?:a zapnuti |motoru|klicku)|switch(?:ing|ed)? off and on|neustart\w*|zundung aus|zuendung aus)\b/);
    const high = has(/\b(?:pretlak turba|turbo pretlac\w*|overboost|ladedruck (?:zu hoch|uberschritten|ueberschritten))\b/);
    if ((limp && ignition || high && (ignition || load)) && !has(/\b(?:nespad\w*|nepad\w*|kein\w* notlauf|not in limp mode|no overboost)\b/)) {
      return topic('auto-nahodne-ztraci-vykon','#article-boost-p0234',t(
        'Napište, při jaké zátěži výkon vypadl a zda se po opětovném nastartování vrátil. Samotný projev neurčuje, jestli byl plnicí tlak příliš vysoký, nebo nízký.',
        'Note the load when power dropped and whether it returned after restarting. The symptom alone cannot show whether boost pressure was too high or too low.',
        'Nennen Sie die Last beim Leistungseinbruch und ob die Leistung nach dem Neustart zurückkam. Das allein zeigt nicht, ob der Ladedruck zu hoch oder zu niedrig war.'));
    }
    const wet = has(/\b(?:mokr\w*|promac\w*|zat[eiy]k\w*|voda|vodu|water|wet|soak\w*|leak\w*|damp|nass\w*|feucht\w*|wasser|undicht)\b/);
    const inside = has(/\b(?:koberec|koberc\w*|koberce\w*|spolujez\w*|v kabine|do kabiny|u nohou|strop\w*|carpet\w*|footwell|headlin\w*|beifahrer\w*|fussraum|teppich\w*|dachhimmel\w*)\b/);
    if (wet && inside && !has(/\b(?:neni mokr\w*|not wet|kein wasser|nicht nass)\b/)) {
      const noRoof = has(/\b(?:bez (?:panoram\w*|stresniho okna)|nema (?:panoram\w*|stresni okno)|no (?:panoramic roof|sunroof)|without (?:a )?(?:sunroof|panoramic roof)|kein(?:em?|en)? (?:panoramadach|schiebedach)|ohne (?:panoramadach|schiebedach))\b/);
      const roof = !noRoof && has(/\b(?:panoram\w*|stresni(?:m|ho)? okn\w*|sunroof|schiebedach\w*)\b/);
      const cowl = has(/\b(?:pod sterac\w*|pod celnim sklem|torpedo|plenum|cowl|scuttle|wasserkasten|unter den scheibenwischern)\b/);
      const ac = has(/\b(?:klimatizac\w*|air conditioning|condensate|klimaanlage|kondenswasser)\b/);
      const count = Number(roof)+Number(cowl)+Number(ac);
      const anchor = count !== 1 ? '' : roof ? '#article-sunroof-drains' : cowl ? '#article-water-from-windscreen-cowl' : '#article-ac-condensate-inside';
      return topic('voda-v-interieru-a-elektricke-zavady',anchor,t(
        'Kde jste vodu našli a kdy se objevila? Uveďte, zda to bylo po dešti, mytí, nebo při používání klimatizace. Mokrý koberec sám neukazuje místo zatékání.',
        'Where and when did you find the water? Note whether it followed rain, a car wash or use of the air conditioning. A wet carpet alone does not identify the source.',
        'Wo und wann haben Sie das Wasser bemerkt? War es nach Regen, einer Wäsche oder bei laufender Klimaanlage? Ein nasser Teppich allein verrät die Eintrittsstelle nicht.'));
    }
  }

  // Use the published first-step guide only for a fuel mix-up, not a question
  // comparing two fuels, a correct fill, or a reference to a past repair.
  function misfuelQuestion(q, make) {
    const lang = document.documentElement.lang.slice(0, 2);
    const cases = {
      cs:{
        swap:/\b(?:(?:(?:natural(?: 95| 98| 100)?|benzin\w*) (?:do|misto) (?:meho |sveho )?tdi|natural(?: 95| 98| 100)? (?:do|misto) (?:naft\w*|diesel\w*)|do (?:meho |sveho )?(?:tdi|diesel\w*|naft\w*) (?:jsem )?(?:(?:omylem|omylom) )?(?:nalil[ai]?|natankoval[ai]?|nacerpal[ai]?) (?:jsem )?(?:omylem )?(?:natural|benzin\w*))|benzin\w* (?:do|misto) (?:meho |sveho )?(?:naft\w*|diesel\w*|dyzl\w*)|(?:naft\w*|diesel) (?:do|misto) (?:meho |sveho )?benz\w*|(?:natankoval[ai]?|nacerpal[ai]?|nalil[ai]?) (?:jsem |jsme )?(?:omylem )?(?:spatn\w*|nespravn\w*) paliv\w*|(?:spatne|chybne) (?:jsem )?natankoval[ai]?)\b/,
        excluded:/\b(?:nenatankoval\w*|nenalil\w*|nezamenil\w*|nebylo to|neslo o|pred lety|loni|minuly rok|po oprave|predejit|prevence)\b/,
        message:'Nezapínejte zapalování ani nestartujte. Pokud už jedete, bezpečně zastavte, vypněte pohon a volejte asistenci.'
      },
      en:{
        swap:/\b(?:(?:petrol|gasoline|gas) (?:instead of|in(?:to)?) (?:a |my |the |our )?diesel|diesel (?:instead of|in(?:to)?) (?:a |my |the |our )?(?:petrol|gasoline|gas)(?: car| engine| tank)?|(?:put|used|added|filled (?:up )?with|refuelled with|refueled with) (?:the )?wrong fuel|misfuel(?:led|ed))\b/,
        excluded:/\b(?:did not|didn t|have not|haven t|never) (?:accidentally )?(?:put|add|use|fill|refuel|misfuel)|\b(?:not (?:petrol|gasoline|gas|diesel|the wrong fuel)|last year|years ago|already repaired|prevent\w*|avoid\w*)\b/,
        message:'Do not switch on the ignition or start the engine. If already driving, stop safely, switch off the engine or hybrid drive readiness, and call roadside assistance.'
      },
      de:{
        swap:/\b(?:benzin (?:statt|anstatt|in) (?:meinen |einen |den |meinem |einem )?diesel\w*|diesel (?:statt|anstatt|in) (?:meinen |einen |den |meinem |einem )?benzin\w*|(?:falsch|falschen kraftstoff|falschen sprit) getankt)\b/,
        excluded:/\b(?:kein(?:en)? (?:diesel|benzin|falschen)|nicht (?:falsch|benzin|diesel)|nicht getankt|letztes jahr|vor jahren|bereits repariert|vermeid\w*|verhind\w*)\b/,
        message:'Zündung nicht einschalten und Motor nicht starten. Wenn Sie bereits fahren, sicher anhalten, den Motor abstellen oder die Fahrbereitschaft des Hybrids beenden und die Pannenhilfe rufen.'
      }
    };
    // Some drivers describe the car first and the fuel added second.
    const filledVehicle = {
      cs:/\b(?:do|na|u) (?:(?:prazdne )?nadrze )?(?:(?:meho|mojeho|sveho|sve|me|te) )?(dieselov\w*|naftov\w*|tdi|benzinov\w*)(?: (?:aut\w*|voz\w*|octavi\w*|golf\w*|passat\w*|superb\w*|fabi\w*|tiguan\w*))? (?:jsem |jsme )?(?:omylem )?(?:natankoval[ai]?|nalil[ai]?|nacerpal[ai]?|dal[ai]?) (?:jsem |jsme )?(?:omylem )?(benzin\w*|natural|naft\w*|diesel)\b/,
      en:/\b(?:filled(?: up)?|refuelled|refueled|topped up) (?:(?:my|our|the|a) )?(diesel|petrol|gasoline|gas)(?: (?:car|engine|tank|golf|octavia|passat))? (?:with|using) (diesel|petrol|gasoline|gas)\b/,
      de:/\b(?:(?:meinen|den|einen) )?(diesel(?:wagen|fahrzeug|auto)?|benziner) mit (benzin|diesel) (?:betankt|getankt)\b/
    };
    function swappedVehicleFuel(clause) {
      if (lang === 'cs' && (
          /\bdo (?:(?:sveho|sve|meho|moji) )?(?:(?:octavi\w*|golf\w*|passat\w*|superb\w*|tiguan\w*|kodiaq\w*|transporter\w*) )?(?:\d+(?: \d+)? )?tdi (?:jsem |jsme )?(?:omylem )?(?:nalil\w*|natankoval\w*|nacerpal\w*|dal[ai]?) (?:jsem |jsme )?(?:omylem )?(?:benzin\w*|natural)\b/.test(clause) ||
          /\b(?:mam|mame) (?:(?:\d+(?: \d+)?|octavi\w*|golf\w*|passat\w*|superb\w*|tiguan\w*|kodiaq\w*|diesel\w*) ){0,3}tdi a (?:omylem )?(?:dal[ai]?|nalil\w*|natankoval\w*|nacerpal\w*) (?:jsem |jsme )?(?:omylem )?(?:tam |do nadrze )?(?:benzin\w*|natural)\b/.test(clause))) return true;
      if (lang==='cs' && /\b(?:natankoval[ai]?|nacerpal[ai]?|nalil[ai]?) (?:jsem |jsme )?(?:omylem )?do (?:dieselu|tdi|naftaku|naftoveho auta) (?:benzin\w*|natural)\b/.test(clause)) return true;
      const match = filledVehicle[lang].exec(lang==='cs' ? clause.replace(/\bsem\b/g,'jsem') : clause);
      const isDiesel = fuel => /^(?:diesel|naft|tdi)/.test(fuel);
      return match && isDiesel(match[1]) !== isDiesel(match[2]);
    }
    // A real filling error can be reported without naming the two fuels.
    // Tie “different fuel” to a mistake, not to an intentional comparison.
    const unspecifiedSwap = {
      cs:/\b(?:(?:omylem|omylom) (?:jsem |jsme )?(?:natankoval\w*|nalil\w*|nacerpal\w*) (?:jsem |jsme )?(?:jin\w*|spatn\w*|nespravn\w*) paliv\w*|(?:natankoval\w*|nalil\w*|nacerpal\w*) (?:jsem |jsme )?omylem (?:jin\w*|spatn\w*|nespravn\w*) paliv\w*|omylem (?:jin\w*|spatn\w*) paliv\w* v nadrzi|(?:spatn\w*|nespravn\w*) paliv\w*(?: \w+){0,8} (?:na pumpe|na benzince|motor (?:je vypnuty|nebezi)|nenastartov\w*))\b/,
      en:/\b(?:wrong fuel in (?:the |my |our )?tank|accidentally (?:put|pumped|added) (?:a |the )?(?:different|wrong) fuel)\b/,
      de:/\b(?:falscher kraftstoff im tank|versehentlich (?:einen )?(?:anderen|falschen) kraftstoff getankt)\b/
    };
    const rule = cases[lang];
    if (!rule) return;
    if (!q.split(/\b(?:ale|but|aber|sondern)\b/).some(s => (rule.swap.test(s) || unspecifiedSwap[lang].test(s) || swappedVehicleFuel(s)) && !rule.excluded.test(s) &&
      !/\b(?:zadn\w* spatn\w* paliv\w*|no wrong fuel|kein falscher kraftstoff|uz jsme to opravili|uz jsem to opravil\w*|co kdyby|what if|was ware wenn)\b/.test(s))) {
      if (/\b(?:premiov\w* naft\w*|premium diesel|premiumdiesel)\b/.test(q) &&
          /\b(?:rozdil\w*|srovna\w*|porovna\w*|difference|compare|unterschied\w*|vergleich\w*)\b/.test(q)) {
        const message = {
          cs:'Prémiová nafta se podle produktu může lišit například aditivy. Při výběru porovnejte označení paliva na stojanu s předpisem na víčku nádrže nebo v návodu svého vozu. Samotné slovo „prémiová“ kompatibilitu neurčuje.',
          en:'Premium diesel products can differ, for example in their additives. Match the pump label to the fuel specified on the filler flap or in your handbook. The word “premium” alone does not establish compatibility.',
          de:'Premiumdiesel kann sich je nach Produkt etwa durch seine Additive unterscheiden. Vergleichen Sie die Kennzeichnung an der Zapfsäule mit der Vorgabe an der Tankklappe oder in der Betriebsanleitung. „Premium“ allein sagt nichts über die Freigabe aus.'
        }[lang];
        return {...answer(message),noIntake:true};
      }
      // If the whole message only reports matching fuels or denies the error,
      // direct it to fuel compatibility. Leave any separate symptom to lookup.
      const statement = q.replace(/\bne(natankoval[ai]?|nalil[ai]?|nacerpal[ai]?)\b/g,'$1')
        .replace(/\b(?:did not|didn t) (?:accidentally )?fill\b/,'filled');
      const detail = filledVehicle[lang].exec(statement);
      if (detail && !statement.slice(detail.index+detail[0].length).trim() &&
          /^(?:(?:i|we|ich|habe|wir|haben|accidentally|omylem) *)*$/.test(statement.slice(0,detail.index)) &&
          (statement !== q || !swappedVehicleFuel(statement))) {
        const text = {
          cs:['Jaké označení je na stojanu a jaké je předepsané na víčku nádrže nebo v návodu vašeho vozu?', 'Paliva a jejich označení'],
          en:['Which fuel label is shown on the pump, and which one is specified on the filler flap or in your handbook?', 'Fuel types and labels'],
          de:['Welche Kraftstoffkennzeichnung steht an der Zapfsäule und welche ist an der Tankklappe oder in der Betriebsanleitung angegeben?', 'Kraftstoffe und Kennzeichnung']
        }[lang];
        return {...answer(text[0],{title:text[1],href:guideHref('../rady-pro-ridice/pohonne-hmoty/',make),description:ui.guide}),noIntake:true};
      }
      return;
    }
    const guide = source.querySelector('a[href^="../rady-pro-ridice/spatne-natankovane-palivo/"]');
    if (guide) return {...answer(rule.message, fromAnchor(guide, make)), noIntake:true,drivingAdvice:true};
  }

  function ordinaryIndicator(q, make) {
    const lang = document.documentElement.lang.slice(0,2);
    // Name the lamp itself or the dashboard message. Do not treat a yellow dipstick or body colour as a warning.
    if (/\b(?:oil (?:can|lamp|light)|(?:oe|o)l(?:kanne|lampe|druckleuchte))\b/.test(q) &&
        /\b(?:don t know (?:the |what |which )?colou?r|not sure (?:of |what |which )?(?:the )?colou?r|can t tell (?:the )?colou?r|farbe (?:ist )?(?:unklar|unbekannt)|weiss nicht welche farbe|weiß nicht welche farbe)\b/.test(q)) {
      return lubricationResults([lubrication.terms.split(' ')[0]], [], make, true);
    }
    const amberOil = /\b(?:(?:zluta|zlute|oranzova) (?:(?:kontrolka|vystraha) (?:hladiny )?(?:motoroveho )?oleje|olejnicka)|olejnicka (?:mi )?(?:sviti|blika) (?:zlute|oranzove)|(?:yellow|amber) (?:engine )?oil (?:can|level (?:light|warning)|lamp|light)|oil (?:light|can) (?:is |flashes |glows )?(?:yellow|amber)|gelb\w* (?:oe|o)l(?:kanne|lampe|standswarnung|standskontrollleuchte)|(?:oe|o)lkanne (?:leuchtet|blinkt) gelb)\b/;
    if (oilPressure && amberOil.test(q) && !/\b(?:nesviti|neblika|is off|is not on|isn t on|leuchtet nicht|blinkt nicht)\b/.test(q)) {
      const message = {
        cs:'Při žlutém hlášení o hladině zaparkujte na bezpečném místě. Hladinu ověřte při vypnutém motoru postupem pro svůj vůz. Olej nedolévejte naslepo. Pokud je hladina správná nebo kontrolka bliká, ověřte přesné hlášení v návodu a domluvte kontrolu. U některých vozů blikání značí závadu měření hladiny.',
        en:'For a yellow oil level warning, park in a safe place. With the engine off, check the level as described in your handbook. Do not add oil without checking. If the level is correct or the light flashes, check the exact message in the handbook and arrange an inspection. On some vehicles flashing indicates a fault in level monitoring.',
        de:'Bei einer gelben Ölstandsmeldung an einem sicheren Ort parken. Bei abgestelltem Motor den Ölstand nach Betriebsanleitung prüfen. Nicht ungeprüft nachfüllen. Bei richtigem Ölstand oder blinkender Lampe die genaue Meldung in der Betriebsanleitung prüfen und eine Kontrolle vereinbaren. Bei einigen Fahrzeugen weist Blinken auf eine Störung der Ölstandsüberwachung hin.'
      }[lang];
      const link = fromAnchor(oilPressure,make);
      return {...answer(message,{...link,href:czech ? guideHref('../rady-pro-ridice/oleje/#zluta-olejnicka', make) : link.href.split('#')[0]+'#article-oil-differences',title:lubrication.amber}),noIntake:true};
    }
    if (czech && /\b(?:tpms|tlak\w* v pneu\w*|snimac\w* tlaku)\b/.test(q) &&
        /\b(?:po prezut\w*|zimn\w* sad\w*|reset\w*|snimac\w* tlaku tpms v kolech)\b/.test(q) &&
        !/\b(?:cen\w*|stoji|objedn\w*)\b/.test(q)) {
      return {...answer('Nejdřív změřte tlak ve všech pneumatikách a vylučte únik nebo poškození. Teprve potom uložte správné hodnoty nebo načtěte senzory podle návodu. Nepřímý systém nemá snímače tlaku v kolech; u přímého ověřte typ a kompatibilitu snímačů podle výbavy.',
        {title:'TPMS po přezutí: kontrola a nastavení',href:guideHref('../rady-pro-ridice/tlak-pneumatik/#article-tpms-after-wheel-change',make),description:ui.guide}),noIntake:true,noTopicAI:true};
    }
    if (czech && /\b(?:sviti|blika|rozsvit\w*|kontrolk\w*|kontolk\w*|tpms|vystraha)\b/.test(q) &&
        /\b(?:kontrolk\w*|kontolk\w*|vystrah\w*) (?:tlaku (?:v )?)?(?:v )?(?:pneu\w*|kol)\b|\b(?:tlak\w* v pneu\w*|tpms|vykricnik v podkove)\b/.test(q) &&
        !/\b(?:nesviti|neblika)\b/.test(q)) {
      return {...answer('Jak přesně zní hlášení? Výstraha může souviset s tlakem v pneumatice nebo se systémem jeho kontroly. Postup kontroly najdete v návodu.',
        {title:'Výstraha tlaku v pneumatikách',href:guideHref('../rady-pro-ridice/tlak-pneumatik/#article-now',make),description:ui.guide}),noIntake:true};
    }
    if (czech && /^(?:(?:sviti|blika) (?:mi )?)?(?:(?:zluty )?vykricnik|zluty trojuhelnik)$/.test(withoutVehicle(q))) {
      return {...answer('Je vykřičník v trojúhelníku, kruhu, nebo ve tvaru podkovy? Jakou má barvu a co přesně píše displej?',
        {title:'Kontrolky a výstražná hlášení',href:brandLinks.get(make)?.href || '#najit-kontrolku',description:ui.guide}),noIntake:true};
    }
    const parking = /\b(?:rucni brzd\w*|parkovaci brzd\w*|parking brake|handbrake|handbremse|parkbremse|feststellbremse)\b/;
    const lightOut = /\b(?:(?:po (?:povoleni|uvolneni|odbrzdeni)|kdyz (?:ji |(?:rucni|parkovaci) brzdu )?(?:povolim|uvolnim)) (?:hned |kontrolka )?zhasne|(?:goes|went) out (?:when|after|once) (?:i |it is |the (?:parking brake|handbrake) is )?release\w*|(?:nach dem losen|beim losen) (?:wieder )?aus|erlischt (?:wieder )?(?:beim|nach dem) losen)\b/;
    if (parking.test(q) && lightOut.test(q) && /\b(?:sviti|kontrolk\w*|cervene p|light|red p|leuchtet|rote\w* p|kontrollleuchte)\b/.test(q)) {
      const message = {
        cs:'Pokud červené P svítí jen při zatažené parkovací brzdě a po jejím úplném uvolnění zhasne, odpovídá to běžné signalizaci jejího stavu. Zůstane-li červená výstraha svítit za jízdy nebo se zhorší brzdění, bezpečně zastavte a dál nejeďte.',
        en:'If the red P appears only while the parking brake is applied and goes out once fully released, this is consistent with the normal parking brake indicator. If a red brake warning stays on while driving or braking is impaired, stop safely and do not drive on.',
        de:'Leuchtet das rote P nur bei angezogener Parkbremse und erlischt es nach dem vollständigen Lösen, entspricht das der normalen Statusanzeige. Bleibt die rote Bremswarnung während der Fahrt an oder lässt die Bremswirkung nach, sicher anhalten und nicht weiterfahren.'
      }[lang];
      return {...answer(message),noIntake:true};
    }
  }

  // Restrict short active-lamp reports to the matching warning cards. An
  // explicit vehicle in the question takes precedence over the current page.
  async function dashboardLampQuestion(q, make) {
    const lang = document.documentElement.lang.slice(0, 2);
    if (lang === 'cs' && /^(?:sviti (?:mi )?(?:kontrolka brzd|brzdy)|zavada brzd(?:ove soustavy)?)$/.test(q)) {
      return {...answer('Jakou barvu má kontrolka a co píše displej? Brzdí vůz normálně? Při změně účinku brzd nebo červené výstraze brzd po uvolnění parkovací brzdy bezpečně zastavte, dál nejeďte a volejte asistenci.',
        {title:'Změna účinku brzd',href:guideHref('../rady-pro-ridice/brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action', make),description:ui.guide}),noIntake:true};
    }
    if (/\btiguan\b/.test(q) && /\be ?hybrid\b/.test(q) && /\babs\b/.test(q) &&
        !/\b(?:nesviti|zhasla|bez|neleuchtet|nicht|off|no|not|cena|vymena)\b/.test(q)) {
      const brand = brandLinks.get('volkswagen');
      if (brand) return {...answer(shopText(
        'Při výstraze ABS u Tiguanu eHybrid podle příkladu Volkswagen UK bezpečně zastavte co nejdříve. Respektujte celé hlášení a návod svého vozu.',
        'For the Tiguan eHybrid ABS warning shown by Volkswagen UK, stop as soon as it is safe. Follow the full message and your vehicle handbook.',
        'Bei der von Volkswagen UK gezeigten ABS-Warnung des Tiguan eHybrid so bald wie möglich sicher anhalten. Beachten Sie die vollständige Meldung und die Betriebsanleitung.'),
        {title:'Tiguan eHybrid · ABS',href:brand.href+'#kontrolka-abs',description:brand.name}),noIntake:true,drivingAdvice:true};
    }
    const abs = lang === 'cs' && /\babs\b/.test(q);
    const airbag = lang === 'de' && /\bairbag(?:kontroll|warn)?(?:leuchte|lampe)\b/.test(q);
    if (!abs && !airbag) return;
    const words = withoutVehicle(q).split(' ');
    const lampWords = abs
      ? /^(?:abs|esp|esc|prosim|me|mi|mne|na|u|v|ve|a|porad|stale|trvale|za|jizdy|po|startu|zluta|zlute|kontrolka|sviti|rozsvitila|se|blika|[1-8]|ii|iii|iv)$/
      : /^(?:airbag(?:kontroll|warn)?(?:leuchte|lampe)|die|meine|im|in|am|beim|meinem|leuchtet|brennt|bleibt|an|standig|staendig|dauernd|dauerhaft|permanent|immer|noch|gelb|nach|dem|start)$/;
    if (!words.every(w => lampWords.test(w))) return;
    if (abs && !/\b(?:sviti|rozsvitila|blika)\b/.test(q) || airbag && !/\b(?:leuchtet|brennt|bleibt an)\b/.test(q)) return;
    const named = vehiclePages.filter(([pattern]) => pattern.test(q)).map(([, , path]) => path.endsWith('servis-vw') ? 'volkswagen' : path.replace('servis-',''));
    const relevant = named.length ? named.filter(n => n !== 'volkswagen' || !named.includes('volkswagen-uzitkove-vozy')) : make ? [make] : [];
    const {warningCards} = await loadCatalogue();
    const family = abs ? 'abs' : 'airbag';
    const items = warningCards.filter(card => card.family.includes(family) && (!relevant.length || relevant.includes(card.brand))).map(card => {
      const brand = brandLinks.get(card.brand);
      return {title:card.title, href:brand.href + '#' + encodeURIComponent(card.id), description:brand.name + ' · ' + card.signal, image:card.image};
    });
    if (abs) items.splice(named.length ? Math.min(1, items.length) : 0, 0, {title:'Stabilizace a protiblokovací systém hlásí závadu', href:'../rady-pro-ridice/sviti-kontrolka-esc-abs/', description:'Rady pro řidiče'});
    if (items.length) return {noIntake:true,items,message:abs
      ? (/\b(?:esp|esc)\b/.test(q) ? 'Uvádíte ABS a ESP/ESC. Svítí také červená výstraha brzd? Opište přesné hlášení na displeji.' : 'Svítí pouze ABS, nebo také červená výstraha brzd? Jak přesně zní hlášení na displeji? Níže najdete vysvětlení podle značky.')
      : 'Welches Symbol und welcher genaue Text werden angezeigt? Unterscheiden Sie die Airbag-Kontrollleuchte von der Anzeige „PASSENGER AIR BAG OFF“. Wählen Sie unten den Eintrag für Ihre Marke.'};
  }

  function workshopVisit(q) {
    const wording = {
      cs:{wait:'Zda můžete počkat na místě a jak dlouho kalibrace potrvá, ověřte předem v kanceláři na čísle ' + officePhone + '.',
        handover:'Kancelář má otevřeno Po–Pá 9:00–18:00. Zda a jak lze předat nebo vyzvednout vůz či klíče mimo tuto dobu, si předem ověřte v kanceláři na čísle ' + officePhone + '.',
        schedule:'Běžná otevírací doba je Po–Pá 9:00–18:00. Možnost jiného termínu si předem ověřte v kanceláři na čísle ' + officePhone + '.',
        rate:'Kalibrace asistenčního systému'},
      en:{wait:'Before your visit, call the office on ' + officePhone + ' to check whether you can wait on site and how long the calibration is likely to take.',
        handover:'The office is open Mon–Fri 9:00–18:00. Call ' + officePhone + ' in advance to check whether and how you can drop off or collect the car or keys outside those hours.',
        schedule:'Our usual opening hours are Mon–Fri 9:00–18:00. Call the office on ' + officePhone + ' in advance to check whether another time is possible.',
        rate:'Driver assistance system calibration'},
      de:{wait:'Ob Sie vor Ort warten können und wie lange die Kalibrierung voraussichtlich dauert, klären Sie bitte vorab mit dem Büro unter ' + officePhone + '.',
        handover:'Das Büro ist Mo–Fr von 9:00 bis 18:00 Uhr geöffnet. Ob und wie Sie das Fahrzeug oder die Schlüssel außerhalb dieser Zeiten abgeben oder abholen können, klären Sie bitte vorab unter ' + officePhone + ' mit dem Büro.',
        schedule:'Unsere regulären Öffnungszeiten sind Mo–Fr von 9:00 bis 18:00 Uhr. Ob ein anderer Termin möglich ist, klären Sie bitte vorab mit dem Büro unter ' + officePhone + '.',
        rate:'Kalibrierung eines Fahrerassistenzsystems'}
    }[language];
    const text = q.replace(/ß/g,'ss');
    const outOfHours = /\b(?:po (?:zavira\w*|zavreni(?! (?:dveri|okna|kufru|kapoty))|(?:skonceni )?(?:oteviraci|pracovni|provozni) dobe)|mimo (?:oteviraci|provozni|pracovni) dobu|pred otevrenim|after (?:hours|clos(?:ing(?: time)?|e)|you close)|outside (?:of )?(?:your |the )?(?:opening|business|office|working) hours|before (?:you open|opening)|nach (?:feierabend|ladenschluss|betriebsschluss|geschaftsschluss|geschaeftsschluss)|ausserhalb (?:der |ihrer )?(?:offnungszeit\w*|oeffnungszeit\w*|geschaftszeit\w*|geschaeftszeit\w*))\b/;
    const handover = /\b(?:nechat|zanechat|pristavit|privezt|predat|odlozit|zaparkovat|vyzved\w*|drop(?:ping)? (?:the |my )?(?:car |keys )?off|collect|pick up|leave|hand ?over|abstellen|abgeben|abholen|bringen|ubergabe|uebergabe)\b/;
    if (outOfHours.test(text) && handover.test(text) && /\b(?:auto|vuz|vozidlo|klic\w*|car|vehicle|keys?|wagen|fahrzeug|schl(?:u|ue)ssel\w*)\b/.test(text)) {
      return {...answer(wording.handover, booking, directions.find(x=>x.href.endsWith('#oteviraci-doba'))), noIntake:true};
    }
    const waiting = /\b(?:na pockani|(?:cekat|pockat) (?:na miste|u vas|v servisu)|(?:mohu|muzu|muzeme|mohli bychom) (?:cekat|pockat)|(?:can|may|could) (?:i|we) wait|while (?:i|we|you) wait|wait (?:on ?site|there|at (?:your|the) workshop)|(?:kann ich|konnen wir|koennen wir) (?:vor ort |bei ihnen |dort )?warten|(?:vor ort|bei ihnen) warten)\b/;
    if (!waiting.test(text) && !outOfHours.test(text)) return;
    // Quote the ADAS row only for an unambiguous single request. A headlight, transmission or combined job has its own scope and price.
    let core = text.replace(waiting,' ').replace(outOfHours,' ');
    core = core.replace(/\b(?:a muzu|a mohu|a jde to|na miste|u vas|v servisu|on site|onsite|at the workshop|there|vor ort|bei ihnen|ist das moglich|ist das moeglich)\b/g,' ');
    const price = /\b(?:cena|cenu|cenik|stoji|kolik|price|costs?|how much|preis|kostet|kosten|wie teuer)\b/.test(core);
    if (price && waiting.test(text) && /\b(?:prevodov\w*|gearbox|transmission|dsg|s tronic|getriebe\w*)\b/.test(core) &&
        /\b(?:kalibrac\w*|zakladni(?:ho|mu|m)? nastaveni|calibrat\w*|basic settings?|(?:getriebe)?(?:kalibrier\w*|grundeinstellung\w*))\b/.test(core)) {
      const message = {cs:'Připravte si VIN a přesný typ převodovky, pokud ho znáte. Cenu, termín a možnost počkat na místě ověřte předem v kanceláři na čísle ',
        en:'Have the VIN and the exact transmission type ready if known. To check the price, appointment and whether you can wait on site, call the office on ',
        de:'Halten Sie die FIN und, falls bekannt, den genauen Getriebetyp bereit. Preis, Termin und die Möglichkeit, vor Ort zu warten, klären Sie bitte vorab mit dem Büro unter '}[language];
      return {...answer(message + officePhone + '.', booking, serviceLink('prevodovky-dsg-s-tronic')), noIntake:true};
    }
    if (!price || !/\b(?:kalibrac\w*|calibrat\w*|(?:radar)?kalibrier\w*)\b/.test(core)) return;
    const rest = withoutVehicle(core).replace(/\b(?:cena|cenu|cenik|kolik|stoji|za|co|jaka|je|kalibrac\w*|serizeni|radar\w*|acc|adas|predni|prednich|kamer\w*|asistencni\w*|system\w*|jednoho|a|jde|to|prosim|price|costs?|what|how|much|does|the|of|for|a|an|and|can|i|we|is|it|calibrat\w*|front|camera|assistance|driver|system|please|preis|kostet|kosten|wie|teuer|was|der|die|das|eine?|fuer|fur|einen|und|ist|es|moglich|moeglich|bitte|(?:radar)?kalibrier\w*|frontkamera|fahrerassistenzsystem\w*)\b/g,' ').trim();
    // Multiple named systems, extra work and an unknown system must not inherit the price for a single ADAS system.
    if (rest || (/\b(?:radar\w*|acc)\b/.test(core) && /\b(?:kamer\w*|camera|frontkamera)\b/.test(core))) return;
    return {...answer(outOfHours.test(text) ? wording.schedule : wording.wait, rate('kalibrace-asistent',wording.rate), booking), noIntake:true};
  }

  function coldExhaustVapour(q) {
    // Ask for observations only after named urgent warnings and workshop scope.
    // Do not infer the cause or that continued driving is safe from vapour colour.
    const words = q.replace(/ß/g, 'ss');
    const exhaust = /\b(?:z vyfuku|(?:from|out of|aus) (?:the |my |dem |meinem )?(?:exhaust(?: pipe)?|tailpipe|auspuff))\b/;
    const vapour = /\b(?:bil[ay] par[ay]|white (?:steam|vapou?r)|weiss\w* (?:dampf|wasserdampf))\b/;
    const start = /\b(?:po (?:studenem )?(?:startu|nastartovani)|pri (?:studenem )?startu|za studena|on (?:a )?cold start|(?:when|after|on|at) (?:a |the )?(?:cold )?(?:start(?:up|ing)?|start up)|when cold|(?:nach (?:dem |einem )?|beim )(?:kaltstart|motorstart|start)|bei kaltem motor)\b/;
    if (!exhaust.test(words) || !vapour.test(words) || !start.test(words) ||
        /\b(?:zadna bila para|bez bile pary|neni to (?:bila )?para|ne z vyfuku|nejde z vyfuku|no white (?:steam|vapou?r)|not from (?:the )?(?:exhaust|tailpipe)|kein\w* weiss\w* (?:dampf|wasserdampf)|nicht aus dem auspuff)\b/.test(words)) return;
    const message = {
      cs:'Vychází pára pouze z koncovky výfuku? Zmizí po zahřátí motoru, nebo pokračuje i potom? Ubývá chladicí kapalina nebo se objeví výstraha? Pokud ano, napište přesné hlášení.',
      en:'Is the vapour coming only from the tailpipe? Does it disappear once the engine warms up, or does it continue? Is the coolant level falling, or does a warning appear? If so, give the exact message.',
      de:'Kommt der Dampf nur aus dem Auspuff? Verschwindet er, sobald der Motor warm ist, oder bleibt er sichtbar? Sinkt der Kühlmittelstand oder erscheint eine Warnung? Nennen Sie gegebenenfalls den genauen Wortlaut.'
    }[language];
    return {...answer(message, diagnosticService), noIntake:true};
  }

  // Answers come from visible, translated paragraphs. Only fixed same-site articles are fetched.
  const practicePages = new Map();
  // Only complete display messages enter this map. Mixed symptoms retain normal safety triage.
  const displayMessages = new Map([
    ["en", "Error: Workshop! Only leave vehicle in position P.", "prevodovka-dsg-nebo-s-tronic-hlasi-zavadu", "display-selector"],
    ["en", "Error: AdBlue. No engine start in X km.", "adblue-a-odpocet-do-zakazu-startu", "display-adblue"],
    ["en", "Check coolant!", "ubyva-chladici-kapalina", "display-coolant"],
    ["en", "Engine overheating. Stop!", "motor-se-prehriva", "display-heat"],
    ["en", "Engine fault! Workshop!", "auto-ztraci-vykon", "display-engine"],
    ["en", "Particulate filter: See owner's manual.", "cisteni-vyfukovych-plynu", "display-dpf"],
    ["en", "Travel Assist is currently unavailable.", "acc-front-assist-nedostupny", "display-travel"],
    ["en", "ACC unavailable.", "acc-front-assist-nedostupny", "display-acc"],
    ["en", "Oil change service now!", "servisni-intervaly", "display-service"],
    ["en", "Inspection now!", "servisni-intervaly", "display-service"],
    ["en", "Gearbox: You can continue driving (limited functionality).", "prevodovka-dsg-nebo-s-tronic-hlasi-zavadu", "display-gearbox"],
    ["en", "Error: Parking brake!", "parkovaci-brzda-nejde-uvolnit", "display-epb"],
    ["en", "Oil pressure: Stop! Engine off!", "cervena-vystraha-tlaku-oleje", "display-pressure"],
    ["de", "Fehler: Werkstatt! Fahrzeug nur in Position P verlassen.", "prevodovka-dsg-nebo-s-tronic-hlasi-zavadu", "display-selector"],
    ["de", "Fehler: AdBlue. Kein Motorstart in X km.", "adblue-a-odpocet-do-zakazu-startu", "display-adblue"],
    ["de", "Kühlmittel prüfen!", "ubyva-chladici-kapalina", "display-coolant"],
    ["de", "Motor überhitzt. Anhalten!", "motor-se-prehriva", "display-heat"],
    ["de", "Motorstörung! Werkstatt!", "auto-ztraci-vykon", "display-engine"],
    ["de", "Partikelfilter: Bordbuch beachten.", "cisteni-vyfukovych-plynu", "display-dpf"],
    ["de", "Travel Assist ist zurzeit nicht verfügbar.", "acc-front-assist-nedostupny", "display-travel"],
    ["de", "ACC nicht verfügbar.", "acc-front-assist-nedostupny", "display-acc"],
    ["de", "Ölwechsel-Service jetzt!", "servisni-intervaly", "display-service"],
    ["de", "Inspektion jetzt!", "servisni-intervaly", "display-service"],
    ["de", "Getriebe: Weiterfahrt möglich (eingeschränkte Funktion).", "prevodovka-dsg-nebo-s-tronic-hlasi-zavadu", "display-gearbox"],
    ["de", "Fehler: Parkbremse!", "parkovaci-brzda-nejde-uvolnit", "display-epb"],
    ["de", "Öldruck: Stop! Motor aus!", "cervena-vystraha-tlaku-oleje", "display-pressure"],
  ].filter(([lang]) => lang === language).map(([,label,slug,key]) => [fold(label),[slug,key]]));
  async function practiceAnswer(q, make) {
    if (/\b(?:cen[ayu]|stoji|preis\w*|kosten\w*|costs?|price|quote|book|termin|objednat|accident|nehoda|unfall|stop)\b/.test(q)) return;
    const gearbox = 'udrzba-dsg-s-tronic', timing = 'kdy-menit-rozvody', after = 'zakladni-nastaveni-po-vymene-dilu';
    const protectedUnit = 'ochrana-komponent-a-sfd', scr = 'adblue-a-odpocet-do-zakazu-startu';
    const matches = [];
    const add = (yes, slug, key) => { if (yes) matches.push([slug,key]); };
    const learn = /adapt\w*|zakladni nastav|basic setting|grundeinstellung|anlern/.test(q);
    const interval = /olej|oil|oel|olwechsel|getriebeol|servis|service|wartung|intervall?|mok[rř]|such[eay]|wet|dry|nass|trocken|spojk|clutch|kupplung/.test(q);
    const family = q.match(/\b(?:dq(?:200|250|381|500)|dl ?382)\b/g) || [];
    if (!learn) for (const code of new Set(family)) add(interval || q === code, gearbox, code.replace(' ',''));
    const timingWords = /rozvod|remen|retez|timing|belt|chain|steuerkette|steuertrieb|zahnriemen/.test(q);
    for (const [pattern,key] of [[/\b(?:czda|dada|dpca)\b/,'engine-belt'],[/\bdstb\b/,'engine-diesel'],[/\b(?:cjsa|chhb|dnua)\b/,'engine-chain']])
      add(pattern.test(q) && (timingWords || /^\w{4}$/.test(q)), timing, key);
    add(/vozidlo opust\w*|opust\w* .*poloze p|leave .*position p|leave .*in p\b|fahrzeug .*stellung p|fahrzeug .*position p/.test(q), 'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu','park-warning');
    add(/adblue/.test(q) && /mraz|zamrz|zmrz|freez|frozen|gefror|gefrier|frost/.test(q), scr,'adblue-frost');
    add(/adblue/.test(q) && /po doplneni|po doliti|after (?:a )?(?:refill|top)|nach dem (?:auffullen|nachfullen)/.test(q),scr,'scr-after-refill');
    add(/\bvas ?531 ?009\b/.test(q),'ubyva-chladici-kapalina','cooling-tests');
    add(/\b(?:acc|radar\w*|front assist)\b/.test(q) && /naraznik|bumper|stossfanger|stoßfanger/.test(q),'acc-front-assist-nedostupny','adas-after-repair');
    add(/\bdcc\b|adaptivni tlumic/.test(q),'auto-se-houpe-nebo-je-nestabilni','dcc');
    add(/\bpcv\b|odlucovac oleje|crankcase ventilation|kurbelgehauseentluftung/.test(q),'motor-spotrebovava-olej','pcv');
    add(/virive klapky|klapky (?:v sani|saciho potrubi)|intake (?:manifold )?flaps|saugrohrklappen/.test(q),'auto-ztraci-vykon','intake');
    add(/ochran\w* komponent|component protection|komponentenschutz/.test(q),protectedUnit,'cp');
    add(/\bsfd ?2?\b/.test(q),protectedUnit,'sfd');
    add(!/einbau|namont|install/.test(q) && /bateri|batter/.test(q) && /registr|zapsat|anlern|adapt|anpass/.test(q),after,'battery');
    add(learn && (family.length || /\bdsg\b|s tronic/.test(q)),after,'dsg-setting');
    add(learn && !matches.length && /po vymene dilu|after (?:part|replac)|nach .*tausch/.test(q),after,'basic');
    add(/panoramat|panoramadach|sunroof|stresni okno|schiebedach/.test(q) && /drhn|vrz|zavir|bind|clos|creak|knarz|klemm|schliess|schließ/.test(q),'voda-v-interieru-a-elektricke-zavady','roof');
    add(/\bklr\b|j1158/.test(q) || /travel assist|emergency assist/.test(q) && /volant|ruk|hand|lenkrad|pipa|beep|piep/.test(q),'acc-front-assist-nedostupny','hands');
    add(/silikat|silicate/.test(q) && /topi|topen|tepl|spolujez|heat|passenger|heiz|beifahrer/.test(q),'auto-netopi-ventilator-fouka','heater');
    add(/olej|oil|\bol\b/.test(q) && /mezi motorem a prevodovkou|between (?:the )?engine and (?:the )?(?:gearbox|transmission)|zwischen motor und getriebe/.test(q),'louze-pod-autem','bellhousing');
    add(/pruzin|coil spring|hinterachsfeder|schraubenfeder/.test(q) && /prask|zlom|ulom|broken|gebroch/.test(q),'auto-se-houpe-nebo-je-nestabilni','spring');
    // A key can also be stuck in a door. Require a locked steering wheel for these colloquial descriptions.
    const stuckKey = /\b(?:klic(?:ek|kem|em)?|key|schlussel)\b/.test(q) &&
      /(?:nejde|nelze|nemohu|nemuzu) (?:otocit|pootocit)|(?:won t|will not|cannot|can t|doesn t) turn|nicht drehen/.test(q);
    const lockedWheel = /\bvolant\b/.test(q) && /zamcen|zablokov|zajisten|uzamcen/.test(q) ||
      /steering wheel/.test(q) && /\blocked\b/.test(q) ||
      /lenkrad/.test(q) && /gesperrt|verriegelt|blockiert/.test(q);
    if (language === 'de' && /(?:schlussel|schluessel)/.test(q)) {
      const door = /(?:tuer|tur)(?:schloss|zylinder|e\b|\b)|schliesszylinder (?:der|an der) (?:fahrer|beifahrer)?t(?:u|ue)r/.test(q);
      const binding = /(?:nicht|kaum|schwer|gar nicht).{0,14}(?:dreh|einsteck|abzieh|herauszieh|aufschliess|aufschließ)|(?:dreht|passt|geht).{0,14}nicht|klemmt|steckt fest|blockiert/.test(q);
      const namedIgnition = /lenkrad|lenksaule|lenksaeule|zundschloss|zuendschloss|\belv\b/.test(q);
      const shortDoorQuery = /^(?:(?:mechanischer|mechanischen) )?schl(?:u|ue)ssel (?:im |in der |an der )?(?:fahrer|beifahrer)?t(?:u|ue)r(?:schloss)?$/.test(q);
      if ((binding || shortDoorQuery) && !namedIgnition) {
        const path = '../rady-pro-ridice/keyless-nereaguje-na-kliku/#article-emergency-key';
        const info = {title:'Mechanischen Schlüssel an der Fahrertür verwenden',href:guideHref(path,make),description:ui.guide};
        if (door && shortDoorQuery) return answer('Lässt sich der Schlüssel an der Tür nicht einstecken, nicht drehen oder nicht abziehen? Drehen Sie ihn nicht mit Gewalt. Die Notentriegelung für Ihre Fahrertür ist im Bordbuch beschrieben.', info);
        if (door) return answer('Drehen Sie den Schlüssel im Türschloss nicht mit Gewalt. Prüfen Sie nach dem Bordbuch, ob Sie den richtigen mechanischen Schlüsselbart verwenden. Lässt er sich weiter nicht drehen, kontaktieren Sie die Pannenhilfe oder Werkstatt. Geben Sie an, an welcher Tür er klemmt und ob er sich vollständig einstecken lässt.', info);
        if (!/kofferraum|tankdeckel|handschuhfach|heckklappe/.test(q))
          return answer('Wo klemmt der Schlüssel: im Türschloss oder im Zündschloss? Nennen Sie bitte auch eine eventuelle Meldung im Display. Drehen Sie den Schlüssel nicht mit Gewalt.', info);
      }
    }
    add((/\belv\b|zamek rizeni|zablokovany volant|steering lock|lenks[aä]ulenverriegelung/.test(q) || stuckKey && lockedWheel) &&
      !/za jizdy|while driving|wahrend der fahrt/.test(q),'volant-za-jizdy-ztezkne','steer-lock');
    if (czech && /\b(?:kardan\w*|hardy spojk\w*|spojovac\w* hridel\w*)\b/.test(q) &&
        /\b(?:vibr\w*|chve\w*|dun\w*|klep\w*|ulozen\w*|lozisk\w*|kloub\w*|spojk\w*|akceler\w*)\b/.test(q)) {
      return answer('Vibrace pod podlahou mohou souviset s kardanem, kloubem, pružnou spojkou nebo uložením. Samotný projev neurčuje vadný díl. Při silných vibracích nebo kovových úderech bezpečně zastavte.',
        {title:'Vibrace kardanu, pružná spojka a středové uložení',href:guideHref('../rady-pro-ridice/udrzba-pohonu-4x4/#article-prop-shaft-vibration',make),description:ui.guide});
    }
    add(/vibr|chve|trese|shudder|schuttel/.test(q) && /pod plynem|zrychl|akceler|accelerat|beschleunig/.test(q),'auto-pri-rozjezdu-cuka','driveshaft');
    add(/tazn|koule|towball|towbar|anhangerkupplung|kugelstange/.test(q) && /nezajist|nevyklop|will not lock|won t lock|not locked|verriegelt nicht/.test(q),czech ? 'vyklopne-tazne-zarizeni-nejde-vyklopit' : 'jizda-s-privesem-nebo-karavanem','tow-lock');
    add(/diferencial|differential|differenzial|rozvodovk|uhlovy prevod|winkeltrieb/.test(q) && /olej|unik|oil|\bol\b|verlust|heul|huc/.test(q),'udrzba-pohonu-4x4','axle-oil');
    add(/hud|head up/.test(q) && /skl|windshield|windscreen|scheibe|glass/.test(q),'vymena-celniho-skla-a-kalibrace-kamery','hud-glass');
    add(/vzduchov\w* (?:podvoz|odpruz)|air suspension|luft(?:fahrwerk|federung)/.test(q) && /kles|pokles|spadl|niz|drop|sag|low|sink|senk|tief/.test(q),'auto-se-houpe-nebo-je-nestabilni','air-level');
    const fuelMetal = /pilin|kovov\w* castic|metal (?:particles|debris|shavings)|metallspan|metallpartikel/.test(q) && /tdi|paliv|cerpadl|cp4|diesel|fuel|kraftstoff/.test(q);
    add(fuelMetal,'auto-ztraci-vykon','rail-debris');
    add(!fuelMetal && /vstrik|injector|injektor/.test(q) && /\bima\b|\biva\b|korekc|correction|korrektur/.test(q),'auto-ztraci-vykon','rail-injectors');
    add(/svick|spark plug|zundkerz/.test(q) && /interval|menit|vymen|how often|renew|replac|wechsel|wartung/.test(q),'motor-po-startu-vynechava','spark-service');
    add(/civk|ignition coil|zundspul/.test(q) && /vynech|cuk|misfir|aussetz|ruckel/.test(q),'motor-po-startu-vynechava','spark-fault');
    add(/chladicov\w* sten|kondenzator|condenser|cooling pack|kuhlerpaket|kondensator/.test(q) && /kolon|ucp|zanes|proudeni|airflow|traffic|dirty|stau|verschmutz/.test(q),'klimatizace-prestava-chladit','cooling-stack');
    add(/wastegate|obtokov\w* klapk/.test(q) && /\b(?:tsi|tfsi)\b/.test(q),'auto-ztraci-vykon','tsi-wastegate');
    if (!matches.length) return;
    const [slug,key] = matches[0];
    if (matches.length > 1 && !matches.every(([s]) => s === protectedUnit)) return;
    const anchor = matches.length > 1 ? 'sfd' : key;
    return practiceParagraph(slug,anchor,make);
  }
  async function practiceParagraph(slug,anchor,make) {
    const path = '../rady-pro-ridice/'+slug+'/';
    try {
      if (!practicePages.has(slug)) practicePages.set(slug,fetch(new URL(path,hub),{signal:AbortSignal.timeout?.(4000)}).then(async response => {
        if (!response.ok) throw new Error('Article unavailable');
        const template = document.createElement('template');
        template.innerHTML = await response.text();
        return template.content;
      }).catch(e => { practicePages.delete(slug); throw e; }));
      const paragraph = (await practicePages.get(slug)).getElementById('practice-'+anchor);
      if (paragraph?.dataset.advisorTitle && paragraph.textContent.trim()) return answer(paragraph.textContent.trim(),
        {title:paragraph.dataset.advisorTitle,href:guideHref(path+'#practice-'+anchor,make),description:ui.guide});
    } catch { /* Continue with the normal catalogue search. */ }
  }

  function roadsideEmergency(q, make) {
    const scenarios = {
      cs:{
        accident:/\b(?:nehod\w*|bour\w*|nabour\w*|sraz\w*|naraz\w*)\b/,
        injured:/\b(?:zranen\w*|krvac\w*|bezvedom\w*|zaklinen\w*|nedycha\w*|zranil[aiy]?|(?:nekdo|jeden|clovek|ridic|spolujezdec|osoba|dite|nikdo)(?: z posadky)? (?:vubec )?nereaguje|nejde (?:ho |ji |je )?probudit)\b/,
        denied:/\b(?:bez (?:znamek |viditelneho )?zranen\w*|nikdo neni zranen\w*|nikdo nebyl zranen\w*|nikdo se nezranil|nikdo neni zaklinen\w*|zadn\w* (?:zranen\w*|krvac\w*)|neni nikdo zranen\w*|nikdo nekrvaci|neni v bezvedomi|vsichni (?:jsou pri vedomi|reaguji))\b/g,
        crossing:/\b(?:zelez(nicn\w*|nic\w*) (?:prejezd\w*|trat\w*)|(?:na|v) (?:zelez(nicn\w*|nic\w*) )?(?:prejezdu|kolejich|kolejisti)|na trat[iy])\b/,
        stuck:/\b(?:uviz\w*|uvaz\w*|zasek\w*|zhasl\w*|zdech\w*|chcipl\w*|stojim|stoji|zastavil\w*|nepojiz?dn\w*|nejede|nestartuje|nejde nastartovat|nechce jet)\b/,
        motorway:/\b(?:dalnic\w*|dalnci|dalncii|d ?[1-9]\d?)\b/,
        lane:/\b(?:v|ve|na|blokuj\w*) (?:aktivn\w* |lev\w* |prav\w* |prostred\w* |jizdn\w* ){0,2}pruh\w*\b/,
        wheel:/\b(?:kolo (?:mi |nam )?ulitlo|ulitlo (?:mi |nam )?kolo|ztratil[aiy]? (?:jsem |jsme )?kolo|(?:utrhlo|upadlo|odpadlo|uletelo) (?:se )?(?:mi )?kolo|kolo (?:se )?(?:utrhlo|upadlo|odpadlo|uletelo))\b/,
        here:'Volejte hned 112. Řekněte, kde jste a co se stalo. Pokud jste v provozu, dostaňte se do bezpečí, jakmile to jde. Řiďte se pokyny operátora, nečekejte na načtení článku.',
        rail:'Dostaňte všechny mimo koleje a z bezpečného místa ihned volejte 112. Pokud znáte číslo přejezdu, sdělte ho operátorovi. Nezdržujte se jeho hledáním ani pokusy nastartovat.',
        road:'Jde o bezprostřední ohrožení. Jakmile je to bezpečné, volejte hned 112 a řekněte, kde je překážka a který pruh blokuje. Nevstupujte do provozu ani nepřecházejte jízdní pruhy. Řiďte se pokyny operátora.',
        titles:['Dopravní nehoda: co udělat hned','Nepojízdné auto: první krok','Nehoda nebo překážka na dálnici']
      },
      en:{
        accident:/\b(?:crash\w*|accident\w*|collision\w*)\b/,
        injured:/\b(?:injur\w*|bleed\w*|unconscious|unresponsive|not breathing|isn t breathing|(?:someone|anyone|nobody|person|people|passenger|driver|child|man|woman|he|she|they) (?:(?:is |are |has been )?(?:not responding|unresponsive)|(?:will not|won t|does not|doesn t) wake up)|trapped|hurt)\b/,
        denied:/\b(?:(?:no|without) (?:visible )?(?:injur\w*|bleeding)|(?:nobody|no one) (?:was |is |got )?(?:hurt|injured|bleeding|trapped)|(?:everybody|everyone) (?:is )?(?:conscious|responding|unhurt)|not (?:hurt|injured|bleeding|trapped|unconscious))\b/g,
        crossing:/\b(?:(?:railway|railroad|level) crossing|(?:on|across) (?:the )?(?:railway |railroad |train )?tracks)\b/,
        stuck:/\b(?:stuck|stalled|broken down|broke down|stranded|stopped|won t start|will not start|can t move|not moving)\b/,
        motorway:/\b(?:motorway|highway|freeway)\b/,
        lane:/\b(?:in|blocking) (?:the |a )?(?:live |left |right |middle |traffic |driving |fast |slow |outside |inside |overtaking |motorway |highway ){0,2}lane\b/,
        wheel:/\b(?:wheel (?:has )?(?:fallen|fell|come|came) off|lost (?:a|one) wheel)\b/,
        here:'Call 112 now. Tell the operator where you are and what happened. Move away from traffic if you can do so safely and follow the operator’s instructions. Do not wait for this page.',
        rail:'Get everyone clear of the tracks and call 112 immediately from a safe place. Give the crossing number if you know it. Do not delay the call to look it up or try to restart the car.',
        road:'This is an immediate danger. As soon as it is safe, call 112 and report where the obstruction is and which lane is blocked. Do not step into traffic or cross traffic lanes. Follow the operator’s instructions.',
        titles:['Road crash: what to do now','Breakdown: first steps','Crash or obstruction on a motorway']
      },
      de:{
        accident:/\b(?:unfall|unfalle|verkehrsunfall|zusammenstoss|kollision)\b/,
        injured:/\b(?:verletzt\w*|blut\w*|bewusstlos\w*|(?:fahrer|beifahrer(?:in)?|insasse\w*|person|kind|jemand|niemand|er|sie) reagiert nicht|(?:wacht (?:(?:der|die|das|mein|meine) (?:beifahrer(?:in)?|fahrer(?:in)?|kind|person|insasse\w*) )?nicht auf|lasst sich nicht wecken|laesst sich nicht wecken)|atmet nicht|eingeklemmt\w*)\b/,
        denied:/\b(?:(?:keine?\w*|ohne) (?:sichtbare )?(?:verletz\w*|blut\w*)|niemand (?:ist |wurde )?(?:verletzt|eingeklemmt|blutet)|nicht (?:verletzt|eingeklemmt|bewusstlos)|alle (?:sind bei bewusstsein|reagieren))\b/g,
        crossing:/\b(?:bahnubergang|bahnuebergang|(?:auf|uber) (?:den |dem |die )?(?:gleis\w*|schienen))\b/,
        stuck:/\b(?:feststeck\w*|steck\w*(?: [a-z]+){0,6} fest|liegen ?geblieben|liegen ?bleib\w*|steht|stehe|liegt|ausgegangen|springt nicht an|fahrt nicht)\b/,
        motorway:/\bautobahn\b/,
        lane:/\b(?:auf|in|blockier\w*) (?:der |die |dem |den )?(?:link\w* |recht\w* |mittler\w* |befahren\w* )?(?:fahrstreifen|spur)\b/,
        wheel:/\b(?:rad (?:ist |hat sich )?(?:abgefallen|abgerissen|gelost)|rad verloren)\b/,
        here:'Wählen Sie sofort 112. Sagen Sie, wo Sie sind und was passiert ist. Bringen Sie sich aus dem Verkehr, sobald das gefahrlos möglich ist. Folgen Sie den Anweisungen der Leitstelle und warten Sie nicht auf diese Seite.',
        rail:'Bringen Sie alle Personen sofort von den Gleisen weg und wählen Sie von einem sicheren Ort 112. Nennen Sie die Nummer des Übergangs, falls bekannt. Suchen Sie nicht erst danach und versuchen Sie nicht, den Wagen erneut zu starten.',
        road:'Es besteht unmittelbare Gefahr. Wählen Sie 112, sobald das sicher möglich ist. Nennen Sie den Ort des Hindernisses und die blockierte Spur. Betreten oder überqueren Sie keine Fahrstreifen. Folgen Sie den Anweisungen der Leitstelle.',
        titles:['Verkehrsunfall: sofortige Maßnahmen','Panne: erste Schritte','Unfall oder Hindernis auf der Autobahn']
      }
    }[language];
    const guide = (slug, anchor, title) => ({title, href:guideHref('../rady-pro-ridice/'+slug+'/#'+anchor,make),description:ui.guide});
    const urgent = (message,item) => ({...answer(message,item),noIntake:true,drivingAdvice:true,emergency:true});
    const t = scenarios;
    // Being parked near a crossing is not the same as being on the tracks.
    // Remove only the local proximity phrase, not a separate on-track report.
    const nearCrossing = {
      cs:/\b(?:(?:kousek |nedaleko )?od|u|vedle|mimo|pred|za|pobliz|v blizkosti) (?:zeleznicn\w* )?prejezd\w*\b/g,
      en:/\b(?:near|next to|beside|before|past|by|away from) (?:the |a )?(?:railway |railroad |level )?crossing\b/g,
      de:/\b(?:neben|vor|hinter|unweit|in der nahe von) (?:den |dem |der |des |einem )?bahn(?:u|ue)bergang\w*\b/g
    }[language];
    const trappedAtGates = {
      cs:/\b(?:mezi (?:zeleznicnimi |spustenymi )?zavorami|zavory (?:nas |me )?zavrel\w*|zavrel\w* (?:nas |me )?zavory)\b/,
      en:/\b(?:stuck|trapped|stranded|stopped) between (?:the )?(?:crossing |railway |railroad )?(?:gates|barriers)\b/,
      de:/\b(?:zwischen (?:den |geschlossenen )?(?:bahnschranken|schranken)|(?:bahnschranken|schranken) (?:haben |sind )?(?:uns |mich )?eingeschlossen)\b/
    }[language];
    const deniedRail = {
      cs:/\b(?:nejsme|nejsem|nejsou|neni|nestojime|nestojim|auto nestoji|nestojime uz) (?:uz |primo )?(?:na|v) (?:kolejich|kolejisti|zeleznicnim prejezdu|prejezdu|trati)\b/g,
      en:/\b(?:(?:(?:we|i|it|the car) (?:are|am|is) )?not|no longer|off) (?:on |at )?(?:the )?(?:(?:railway |railroad |train )?tracks|(?:railway |railroad |level) crossing)\b/g,
      de:/\b(?:nicht|nicht mehr|ausserhalb) (?:auf |am |im |an )?(?:den |dem |der |des )?(?:gleis\w*|schienen|bahn(?:u|ue)bergang\w*)\b/g
    }[language];
    const railReport = q.replace(nearCrossing,' ').replace(deniedRail,' ');
    const explicitRailGates = /\b(?:zeleznicn\w* zavor\w*|bahnschranken|(?:railway|railroad|level crossing) (?:gates|barriers))\b/;
    const railGuide = () => guide('odtah-nepojizdneho-vozu','article-now',t.titles[1]);
    if ((t.crossing.test(railReport) || explicitRailGates.test(railReport)) && (t.stuck.test(railReport) || trappedAtGates.test(railReport)))
      return urgent(t.rail, railGuide());
    // A tunnel fire needs the marked escape route before any further reading.
    const inTunnel = /\b(?:(?:v|ve|uvnitr|uprostred) (?:silnicnim |silnicniho |dalnicnim )?tunel[ue]|tunelem|in (?:a |the )?(?:road )?tunnel|im (?:autobahn)?tunnel)\b/;
    const fireReport = q
      .replace(/\b(?:not on fire|(?:not|isn t|is not) (?:smoking|burning)|brennt nicht|(?:raucht|qualmt) (?:(?:im|in einem) (?:autobahn)?tunnel )?(?:gar )?nicht(?: mehr)?|nekouri se|kour z vyfuku|vyfuk\w* kouri|kour (?:neni|nevidim)|neni to pozar|(?:neni|nejsme|nejsem) (?:uz )?v plamenech|no longer smoking)\b/g,' ')
      .replace(/\b(?:bez|zadny|nevidim|neni|neni tu|neni tam|no|without|kein\w*|ohne) (?:kour\w*|dym\w*|pozar\w*|plamen\w*|smoke|fire|rauch|feuer|brand)\b/g,' ');
    const tunnelFireMention = /\b(?:hori|horet|pozar|plameny|v plamenech|kour|dymi|kouri|dym|fire|burning|smoke|smoking|brennt|feuer|brand|rauch|raucht|qualmt)\b/;
    const fictionalTunnelScene = czech && /^\s*(?:ve filmu|v serialu|v pocitacove hre|v herni scene)\b/.test(q) &&
      !/\b(?:ale (?:ted|tady|u me|u nas|moje|nase|nam|mi)|ve skutecnosti|doopravdy|prave ted|hori (?:i )?(?:moje|nase) auto|(?:moje|nase) auto (?:ted |taky |take )?hori)\b/.test(q);
    if (fictionalTunnelScene && inTunnel.test(q) && tunnelFireMention.test(fireReport))
      return {...answer('Pokud popisujete jen scénu z filmu, seriálu nebo hry, nejde o skutečnou nouzi. Obecný postup vysvětluje návod k situacím v tunelu.',
        guide('porucha-nehoda-pozar-v-tunelu','article-now','Jak postupovat v tunelu')),noIntake:true,noTopicAI:true};
    // Short voice reports often omit the preposition. Keep the environment
    // and the incident together, without widening the match to past events.
    const terseTunnel = /^(?:(?:pomoc|help|hilfe) )?(?:tunel|tunnel) (?:auto (?:hori|v plamenech)|hori (?:mi )?auto|pozar (?:auta|vozu)|(?:kour|dym) z (?:auta|motoru)|car (?:on fire|burning)|smoke from (?:the )?car|(?:auto|fahrzeug) brennt|rauch aus dem auto)$|^(?:auto hori|hori auto|car on fire|auto brennt) (?:tunel|tunnel)$/;
    // Apply the shared Czech observation filter only to the fire signal.
    // Keep the original location and every other hazard (e.g. failing brakes).
    const currentTunnelFire = czech
      ? fireReport.split(/\b(?:ale|avsak|zato|nicmene)\b/).concat(segmentReport(fireReport)).some(part => tunnelFireMention.test(observedCzechFireClause(part)))
      : tunnelFireMention.test(fireReport);
    if ((tunnelNow(fireReport) || inTunnel.test(q) && !leftTunnel.test(fireReport) || terseTunnel.test(q)) && !/\b(?:nejsem|nejsme|neni|nejsou|not|nicht) (?:uz |mehr )?(?:v tunelu|in (?:a |the )?tunnel|im tunnel)\b/.test(fireReport) &&
        currentTunnelFire) {
      // Failing brakes in a tunnel fire: slow down and stop without brakes first, then escape on foot.
      const tunnelBrakeLoss = /\b(?:nebrzdi|(?:nejde|nemuzu|nemuzeme|nedokazu) (?:mi )?(?:za)?brzdit|nejdou (?:mi )?brzdy|brzd\w* (?:mi )?(?:nefunguj\w*|selhal\w*|nezabiraj\w*|nejdou|prestal\w* (?:fungovat|brzdit|zabirat))|(?:selhal\w*|prestal\w* (?:fungovat|brzdit|zabirat)) (?:mi )?(?:uz )?brzd\w*|prestal\w* (?:mi )?(?:fungovat |zabirat )?brzd\w*|prestalo (?:mi )?brzdit|nefunguj\w* (?:mi )?(?:uz )?brzd\w*|(?:brzdov\w* )?pedal\w*(?: brzdy)? (?:se )?(?:mi )?(?:pada|propada|jde|spadl) (?:se )?(?:az )?(?:na|k) (?:podlahu|podlaze|zemi)|(?:brzdov\w* )?pedal\w*(?: brzdy)? (?:se )?(?:mi )?propada|propada (?:se )?(?:mi )?(?:brzdov\w* )?pedal|nemuzu zastavit|nejde (?:mi )?zastavit|brakes? (?:failed|failing|not working|do not work|don t work)|no brakes|bremsen? (?:versag\w*|funktionier\w* nicht)|keine bremsen|brake pedal (?:sinks|is sinking|drops|dropped|falls|fell|sank|sags)(?: down)?(?: to the floor)?|brake pedal (?:goes|went|has gone|is going) (?:all the way )?(?:down|to the floor)|brake pedal (?:to the |on the )?floor|bremspedal (?:sinkt|fallt|sackt)(?: \w+){0,3}|bremspedal (?:geht|ist)(?: \w+){0,3} (?:ab|durch|boden|durchgesackt|durchgefallen|abgesackt|weg)|bremspedal am boden)\b/;
      // The brakes must be the driver's own ("mně", not "jemu"), and the car must still be moving:
      // once it stands, leaving it comes first.
      // Another vehicle's brakes ("jemu", "její", "na ní", "v ní", "its brakes") and a parking brake
      // fault alone are not the driver's own service-brake failure.
      // Statements are checked one by one ("its brakes failed and mine too"). A parking brake fault
      // alone is not a service-brake failure; both together are, and then the parking brake is no help.
      const park = String.raw`(?:parkovac\w*(?: brzd\w*)?|rucni brzd\w*|rucak\w*|parking brake|hand ?brake|feststellbremse|handbremse)`;
      const lossWord = String.raw`(?:nefunguj\w*|selhal\w*|nejde|nejdou|nebrzdi|nedrzi|nezabira\w*|prestal\w*|failed|failing|not working|does not work|doesn t work|versag\w*|funktionier\w* nicht|geht nicht|halt nicht)`;
      const parkNoun = new RegExp(String.raw`\b${park}\b`), parkNouns = new RegExp(String.raw`\b${park}\b`,'g');
      const parkWorks = String.raw`(?!(?: brzd\w*)? (?:mi |ale |uz )?(?:funguje|drzi|brzdi|zabira|je (?:v poradku|ok)|works|is fine|is working|funktioniert|halt|geht))`;
      const parkingLost = new RegExp(String.raw`\b${lossWord}(?: \w+){0,3} ${park}\b${parkWorks}|\b${park}\b(?: \w+){0,3} ${lossWord}\b`).test(fireReport);
      const serviceNoun = /\b(?:brzd\w*|pedal\w*|nozni|provozni|auto|vuz|brakes?|foot brake|bremsen?|fussbremse|bremspedal)\b/;
      const alsoWord = /\b(?:taky|take|tez|rovnez|zrovna tak|too|as well|also|auch|ebenfalls)\b/;
      const plain = part => part.replace(/\b(?:taky|take|tez|rovnez|zrovna tak|najednou|uplne|vubec|too|as well|also|auch|ebenfalls)\b/g,' ').replace(/\s+/g,' ').trim();
      const serviceLoss = part => { const rest = plain(part).replace(parkNouns,' '); return tunnelBrakeLoss.test(rest) && (!parkNoun.test(part) || serviceNoun.test(rest)); };
      const foreignBrakes = czech ? /\b(?:jemu|mu|jim|jeho|jeji|jejich|jejimu|nemu|tomu|onomu|(?:na|v|u|pri) (?:ni|nem|nej|nich))\b/ :
        /\b(?:its|his|her|their|the other|ahead s|seine|ihre|dessen|deren)\s+(?:\w+\s+)?(?:brakes?|bremsen?|brake pedal|bremspedal)\b|^(?:it|it s|he|she|they|es|er|sie)\b/;
      const clauses = czech ? segmentReport(fireReport) :
        withBreaks(fireReport).split(/\s*;\s*|\s+(?:and|but|while|und|aber|wahrend)\s+/).map(part => part.trim()).filter(Boolean);
      const ownClause = part => serviceLoss(part) && !foreignBrakes.test(part) && (!czech || !isOtherVehicle(part) && !isPastReport(part));
      // "… a moje taky", "… and mine too": the driver adds their own car to a brake failure just named.
      const ellipticOwn = /^(?:(?:a|i|and|und) )?(?:u )?(?:moje|me|mne|nase|nas|mi|nam|ja|my|mine|my brakes|my car|ours|meine|meine bremsen|bei mir|mir|bei uns)(?: (?:brzdy|brakes|bremsen|taky|take|tez|rovnez|too|as well|also|auch|ebenfalls))*$/;
      const ownBrakeLoss = clauses.some(ownClause) ||
        clauses.some(part => tunnelBrakeLoss.test(plain(part))) && clauses.some(part => ellipticOwn.test(part) && (alsoWord.test(part) || /^i /.test(part)));
      // Whose fire: with the driver's own car burning, "stop before the fire" makes no sense.
      const ownFire = clauses.some(part => tunnelFireMention.test(part) && (czech ?
        /\b(?:mi|nam|moje|muj|me|meho|mem|nase|naseho)\b/.test(part) && !isOtherVehicle(part) :
        /\b(?:my|our|mein\w*|unser\w*)\b/.test(part) && !/\b(?:ahead|in front|other|vor mir|vor uns|ander\w*)\b/.test(part)));
      const adapt = text => {
        let out = text;
        if (ownFire) out = out.replace(shopText('Snažte se bezpečně zastavit před místem požáru a nevjíždějte do kouře.',
          'Try to stop safely before the fire and do not drive into the smoke.',
          'Versuchen Sie, vor der Brandstelle sicher anzuhalten, und fahren Sie nicht in den Rauch.'),
          shopText('Snažte se co nejdříve bezpečně zastavit.','Try to stop safely as soon as possible.','Versuchen Sie, so bald wie möglich sicher anzuhalten.'));
        if (parkingLost) out = out.replace(/(?:Pokud|Jestliže) nefunguje nožní brzda[^]*?povolte ji\.|If the foot brake does not work[^]*?starts to skid\.|(?:Wenn die Fußbremse nicht wirkt|Wirkt die Fußbremse nicht)[^]*?ins Schleudern gerät\./,
          shopText('Na parkovací brzdu, která podle vašeho hlášení také nefunguje, nespoléhejte.',
            'Do not rely on the parking brake, which you report has also failed.',
            'Verlassen Sie sich nicht auf die Feststellbremse, die laut Ihrer Meldung ebenfalls versagt.'));
        return out;
      };
      // Three states: standing, moving, or not said. A brake failure alone is no proof of motion.
      // Only the driver's own statements decide; "cizí auto stojí" leaves the state unknown.
      const standing = ownStateAny(fireReport);
      if (ownBrakeLoss && standing === undefined && !/\b(?:nerikam|netvrdim|neni pravda|uz brzdi|zase brzdi)\b/.test(fireReport)) {
        // Not said whether the car still moves: the standing crew leaves at once, a moving car stops first.
        const message = adapt(shopText(
          'Pokud již stojíte: pokud to nezdrží únik, zajistěte vozidlo proti pohybu, vypněte motor či pohon a zapněte výstražná světla. Všichni okamžitě vystupte a použijte vyznačenou únikovou cestu mimo kouř. Pokud ještě jedete, za jízdy nepište, uvolněte plynový pedál, zapněte výstražná světla, varujte okolí klaksonem a podle možností podřazujte. U automatu využijte manuální režim nebo řadicí pádla, pokud jimi vůz disponuje. Jestliže nefunguje nožní brzda, u elektronické parkovací brzdy aktivujte její ovladač a držte jej v brzdicí poloze; u provedení s vytahovacím tlačítkem jej zatáhněte a držte. Mechanickou ruční brzdu přitahujte postupně, abyste zabránili zablokování zadních kol a smyku, a pokud vůz začne dostávat smyk, povolte ji. Snažte se bezpečně zastavit před místem požáru a nevjíždějte do kouře. Po zastavení postupujte stejně jako při stání: zajistěte vůz, pokud to nezdrží únik, a všichni okamžitě vystupte mimo kouř po vyznačené únikové cestě. Nevracejte se pro věci. Nepokračujte v jízdě, ani pokud se brzdný účinek dočasně obnoví. Z bezpečného místa volejte 112.',
          'If you are already standing: if it does not delay your escape, secure the vehicle against rolling, switch off the engine or drive and switch on the hazard lights. Everyone gets out immediately and uses the marked escape route away from the smoke. If you are still moving, do not type while driving, release the accelerator, switch on the hazard lights, warn others with the horn and shift down where possible. With an automatic, use the manual mode or the shift paddles if the car has them. If the foot brake does not work, activate the electronic parking brake switch and hold it in the braking position; with a pull-type switch, pull it and hold it. Pull a mechanical handbrake gradually to avoid locking the rear wheels and skidding, and release it if the car starts to skid. Try to stop safely before the fire and do not drive into the smoke. Once stopped, do the same as when standing: secure the car if it does not delay your escape, and everyone gets out at once away from the smoke along the marked escape route. Do not go back for belongings. Do not drive on even if braking comes back for a while. Call 112 from a safe place.',
          'Stehen Sie bereits: wenn es die Flucht nicht verzögert, das Fahrzeug gegen Wegrollen sichern, Motor oder Antrieb abstellen und die Warnblinkanlage einschalten. Alle steigen sofort aus und nutzen den markierten Fluchtweg weg vom Rauch. Fahren Sie noch, während der Fahrt nicht tippen, vom Gas gehen, Warnblinkanlage einschalten, andere durch Hupen warnen und nach Möglichkeit herunterschalten. Bei Automatik den manuellen Modus oder die Schaltwippen nutzen, falls vorhanden. Wirkt die Fußbremse nicht, den Schalter der elektronischen Feststellbremse betätigen und in Bremsstellung halten; einen Zieh-Schalter ziehen und halten. Eine mechanische Handbremse schrittweise anziehen, damit die Hinterräder nicht blockieren und das Auto nicht schleudert, und lösen, wenn es ins Schleudern gerät. Versuchen Sie, vor der Brandstelle sicher anzuhalten, und fahren Sie nicht in den Rauch. Nach dem Anhalten wie beim Stehen vorgehen: das Fahrzeug sichern, wenn es die Flucht nicht verzögert, und alle sofort über den markierten Fluchtweg weg vom Rauch aussteigen. Nicht für Gegenstände zurückgehen. Nicht weiterfahren, auch wenn die Bremswirkung kurz zurückkehrt. Aus sicherer Entfernung 112 anrufen.'));
        return {...answer(message,
          guide('porucha-nehoda-pozar-v-tunelu','article-now',shopText('Kouř nebo požár v tunelu','Smoke or fire in a tunnel','Rauch oder Feuer im Tunnel')),
          guide('brzdovy-pedal-ztvrdl-nebo-se-propada','article-action',shopText('Selhání brzd za jízdy','Brake failure while driving','Bremsausfall während der Fahrt'))),
          noIntake:true,drivingAdvice:true,emergency:true};
      }
      // Standing with failed brakes: leave at once; secure the car only if that does not delay the escape.
      if (ownBrakeLoss && standing === true && !/\b(?:nerikam|netvrdim|neni pravda|uz brzdi|zase brzdi)\b/.test(fireReport)) {
        const message = shopText(
          'Pokud to nezdrží únik, zajistěte vozidlo proti pohybu, vypněte motor či pohon a zapněte výstražná světla. Všichni okamžitě vystupte a použijte vyznačenou únikovou cestu mimo kouř. Nepokoušejte se vozidlo znovu rozjet. Nevracejte se pro věci. Z bezpečného místa volejte 112.',
          'If it does not delay your escape, secure the vehicle against rolling, switch off the engine or drive and switch on the hazard lights. Everyone gets out immediately and uses the marked escape route away from the smoke. Do not try to drive the vehicle again. Do not go back for belongings. Call 112 from a safe place.',
          'Wenn es die Flucht nicht verzögert, das Fahrzeug gegen Wegrollen sichern, Motor oder Antrieb abstellen und die Warnblinkanlage einschalten. Alle steigen sofort aus und nutzen den markierten Fluchtweg weg vom Rauch. Nicht versuchen, wieder loszufahren. Nicht für Gegenstände zurückgehen. Aus sicherer Entfernung 112 anrufen.');
        return urgent(message,guide('porucha-nehoda-pozar-v-tunelu','article-now',
          shopText('Kouř nebo požár v tunelu','Smoke or fire in a tunnel','Rauch oder Feuer im Tunnel')));
      }
      if (ownBrakeLoss && standing === false && !/\b(?:nerikam|netvrdim|neni pravda|uz brzdi|zase brzdi)\b/.test(fireReport)) {
        const message = adapt(shopText(
          'Za jízdy nepište. Přestaňte přidávat plyn, zapněte výstražná světla a varujte okolí klaksonem. Pokud to vůz umožňuje, postupně podřazujte. U automatu využijte manuální režim nebo řadicí pádla, pokud jimi vůz disponuje. Pokud nefunguje nožní brzda, použijte nouzové brzdění parkovací brzdou. U elektronické parkovací brzdy aktivujte a držte její ovladač v brzdicí poloze podle provedení vozidla; u provedení s vytahovacím tlačítkem jej zatáhněte a držte. Mechanickou ruční brzdu přitahujte postupně, nikoliv prudce, a pokud vůz začne dostávat smyk, povolte ji. Snažte se bezpečně zastavit před místem požáru a nevjíždějte do kouře. Po zastavení: pokud to nezdrží únik, zajistěte vozidlo proti pohybu, vypněte motor či pohon a nechte zapnutá výstražná světla. Všichni okamžitě vystupte a použijte vyznačenou únikovou cestu mimo kouř. Nevracejte se pro věci. Nepokračujte v jízdě, ani pokud se brzdný účinek dočasně obnoví. Z bezpečného místa volejte 112.',
          'Do not type while driving. Stop accelerating, switch on the hazard lights and warn others with the horn. If possible, shift down gradually. With an automatic, use the manual mode or the shift paddles if the car has them. If the foot brake does not work, use the parking brake for emergency braking. With an electronic parking brake, activate its switch and hold it in the braking position as your vehicle requires; with a pull-type switch, pull it and hold it. Pull a mechanical handbrake gradually, not abruptly, and release it if the car starts to skid. Try to stop safely before the fire and do not drive into the smoke. Once stopped: if it does not delay your escape, secure the vehicle against rolling, switch off the engine or drive and leave the hazard lights on. Everyone gets out immediately and uses the marked escape route away from the smoke. Do not go back for belongings. Do not drive on even if braking comes back for a while. Call 112 from a safe place.',
          'Während der Fahrt nicht tippen. Kein Gas mehr geben, Warnblinkanlage einschalten und andere durch Hupen warnen. Wenn möglich, schrittweise herunterschalten. Bei Automatik den manuellen Modus oder die Schaltwippen nutzen, falls vorhanden. Wenn die Fußbremse nicht wirkt, mit der Feststellbremse notbremsen. Bei der elektronischen Feststellbremse den Schalter betätigen und je nach Ausführung in Bremsstellung halten; einen Zieh-Schalter ziehen und halten. Eine mechanische Handbremse schrittweise, nicht ruckartig anziehen und lösen, wenn das Auto ins Schleudern gerät. Versuchen Sie, vor der Brandstelle sicher anzuhalten, und fahren Sie nicht in den Rauch. Nach dem Anhalten: wenn es die Flucht nicht verzögert, das Fahrzeug gegen Wegrollen sichern, Motor oder Antrieb abstellen und die Warnblinkanlage eingeschaltet lassen. Alle steigen sofort aus und nutzen den markierten Fluchtweg weg vom Rauch. Nicht für Gegenstände zurückgehen. Nicht weiterfahren, auch wenn die Bremswirkung kurz zurückkehrt. Aus sicherer Entfernung 112 anrufen.'));
        return {...answer(message,
          guide('porucha-nehoda-pozar-v-tunelu','article-now',shopText('Kouř nebo požár v tunelu','Smoke or fire in a tunnel','Rauch oder Feuer im Tunnel')),
          guide('brzdovy-pedal-ztvrdl-nebo-se-propada','article-action',shopText('Selhání brzd za jízdy','Brake failure while driving','Bremsausfall während der Fahrt'))),
          noIntake:true,drivingAdvice:true,emergency:true};
      }
      const message = shopText(
        (standing === true ? '' : 'Bezpečně zastavte. ')+'Pokud to nezdrží únik, zajistěte vozidlo proti pohybu, vypněte motor a zapněte výstražná světla. Všichni okamžitě vystupte a použijte vyznačenou únikovou cestu mimo kouř. Nevracejte se pro věci. Z bezpečného místa volejte 112. Řiďte se pokyny obsluhy tunelu.',
        (standing === true ? '' : 'Stop safely. ')+'If it does not delay your escape, secure the vehicle against rolling, switch off the engine and switch on the hazard lights. Everyone gets out immediately and uses the marked escape route away from the smoke. Do not go back for belongings. Call 112 from a safe place. Follow tunnel staff instructions.',
        (standing === true ? '' : 'Sicher anhalten. ')+'Wenn es die Flucht nicht verzögert, das Fahrzeug gegen Wegrollen sichern, den Motor abstellen und die Warnblinkanlage einschalten. Alle steigen sofort aus und nutzen den markierten Fluchtweg weg vom Rauch. Nicht für Gegenstände zurückgehen. Aus sicherer Entfernung 112 anrufen. Anweisungen der Tunnelleitstelle beachten.');
      return urgent(message,guide('porucha-nehoda-pozar-v-tunelu','article-now',
        shopText('Kouř nebo požár v tunelu','Smoke or fire in a tunnel','Rauch oder Feuer im Tunnel')));
    }

    // A current smoke/spark report at charging equipment is an emergency,
    // not a search for the normal EV noises article. The tunnel branch stays first.
    const chargingPlace = {
      cs:/\b(?:u nabijecky|pri nabijeni|nabijec\w* (?:stojan\w*|kabel\w*|konektor\w*|zasuvk\w*|port\w*|stanic\w*|bod\w*)|(?:kabel\w*|konektor\w*) (?:od nabijeni|od nabijecky|nabijeni|nabijecky)|konektor\w*|nabijeck\w*|wallbox\w*)\b/,
      en:/\b(?:while charging|at (?:a |the )?(?:charge point|charging station|charger)|charg(?:ing|e) (?:point|station|connector|plug|cable|port|lead|socket|unit)|wallbox\w*|(?:home |ev |car )?charger|connector)\b/,
      de:/\b(?:beim laden|ladestation\w*|ladesaul\w*|ladestecker\w*|ladekabel\w*|ladeanschluss\w*|ladebuchs\w*|ladedose\w*|wallbox\w*|ladeger(?:a|ae)t\w*|stecker\w*)\b/
    }[language];
    const chargingActive = {
      cs:/\b(?:kouri|dymi|jiskri|hori|doutna|srsi jiskry|(?:kour|dym) (?:jde|stoupa|unika)|(?:jde|stoupa|unika|vali se) (?:z \w+ )?(?:\w+ )?(?:kour|dym)|kour\w*|dym\w*|jiskr\w*|plamen\w*|ohen|pozar\w*|doutn\w*)\b/,
      en:/\b(?:(?:car|vehicle|ev|connector|plug|charger|cable|charge point|charging station|wallbox|socket) (?:is )?(?:smoking|sparking|burning|smouldering|on fire)|(?:smoke|sparks) (?:is |are )?(?:coming|pouring|rising|flying) (?:from|out of)|smok\w*|spark\w*|flames?|fire|burning|smoulder\w*)\b/,
      de:/\b(?:(?:elektroauto|auto|fahrzeug|ladestecker|ladekabel|ladestation|ladesaule|wallbox|stecker) (?:raucht|qualmt|brennt|funkt)(?! (?:nicht|gar nicht|nicht mehr)\b)|funken (?:spruhen|fliegen)|(?:spruhen|fliegen) funken|rauch (?:kommt|steigt|quillt) (?:aus|vom|von)|rauch\w*|qualm\w*|funk(?:en|t)|flamm\w*|feuer|brand|brennt|glimm\w*)(?! (?:nicht|gar nicht|nicht mehr)\b)\b/
    }[language];
    const presentChargingReport = fireReport
      .replace(/\b(?:neni pravda ze|neni to tak ze|it is not true that|es stimmt nicht dass)\b[^.?!]*/g,' ')
      .replace(/\b(?:not|isn t|is not|no longer) (?:smoking|sparking|burning|smouldering)\b|\b(?:no|without) (?:sparks?|smoke|flames?|fire)\b|\b(?:kein\w*|ohne) (?:sichtbar\w* )?(?:funken|rauch|flamm\w*|feuer)\b|\b(?:zadn\w*|bez|nevidim) (?:jisk\w*|kour\w*|dym\w*|plamen\w*|ohen)\b|\b(?:nic se nekouri|nic nejiskri)\b/g,' ');
    const exampleOnly = /^(?:(?:co kdyz|kdyby|ve filmu|how to|what if|what to do if|in (?:a|the) (?:video|movie|film)|was wenn|was tun wenn|im film|im video)\b)/.test(q);
    // A bare "connector" with smoke stays a charging emergency unless another part of the car is named.
    if (!exampleOnly && chargingPlace.test(q) && (evChargingStrong.test(q) || !otherConnector.test(q)) && chargingActive.test(presentChargingReport)) {
      return urgent(shopText(
        'Pokud lze vůz bezpečně opustit, dostaňte všechny ven a vzdalte se od auta i nabíječky. Z bezpečí volejte 112. Pokud se bezpečně nedostanete ven, volejte 112 okamžitě. Nepřibližujte se ke stanici, nedotýkejte se kabelu ani konektoru a nic neodpojujte.',
        'If it is safe to get out, get everyone out and move away from both the car and the charge point. Call 112 from safety. If you cannot get out safely, call 112 immediately. Do not go near the charge point or touch the cable or connector.',
        'Wenn Sie das Fahrzeug sicher verlassen können, bringen Sie alle Insassen hinaus und halten Sie Abstand zum Fahrzeug und zur Ladestation. Wählen Sie aus sicherer Entfernung die 112. Können Sie nicht sicher aussteigen, wählen Sie sofort die 112. Nähern Sie sich nicht der Ladestation und berühren Sie weder Kabel noch Stecker.'),
        guide('elektromobil-nenabiji','article-locked-plug',shopText('Nebezpečí při nabíjení','Danger during charging','Gefahr beim Laden')));
    }
    // Smoke, sparks or fire coming from an electrical part of the car (a connector at a light, a cable, a fuse box) is a vehicle fire risk.
    const part = {cs:'(?:konektor\\w*|kabel\\w*|kabelaz\\w*|pojistk\\w*|rele|svetl\\w*|svetlomet\\w*|zarovk\\w*)',
      en:'(?:connector|plug|cable|wiring|fuse\\w*|relay|headlight\\w*|light\\w*|lamp\\w*|bulb\\w*)',
      de:'(?:stecker\\w*|kabel\\w*|leitung\\w*|sicherung\\w*|relais|scheinwerfer\\w*|leucht\\w*|lampe\\w*)'}[language];
    const electricalSmoke = new RegExp({
      cs:'\\b(?:(?:kour\\w*|dym\\w*|jiskr\\w*|plamen\\w*)(?: \\w+){0,2} (?:z|ze|od|u) (?:\\w+ ){0,2}'+part+'|'+part+'(?: \\w+){0,4} (?:se )?(?:kouri|dymi|jiskri|hori|doutna))\\b',
      en:'\\b(?:(?:smoke|sparks?|flames?)(?: \\w+){0,2} (?:from|at|out of|coming from) (?:the |my )?(?:\\w+ ){0,2}'+part+'|'+part+'(?: \\w+){0,3} (?:is |are )?(?:smoking|sparking|burning|smouldering|on fire))\\b',
      de:'\\b(?:(?:rauch|funken|flammen)(?: \\w+){0,2} (?:aus|an|von|am|vom) (?:der |dem |den )?(?:\\w+ ){0,2}'+part+'|'+part+'(?: \\w+){0,4} (?:raucht|qualmt|funkt|brennt|glimmt))\\b'}[language]);
    if (!exampleOnly && electricalSmoke.test(presentChargingReport) && !evChargingStrong.test(q) && (otherConnector.test(q) || !evContext.test(q)) &&
        !/\b(?:kontrolk\w*|warning light|warnleucht\w*|kontrollleucht\w*|symbol\w*|ikon\w*|icon\w*)\b/.test(q))
      return {...answer(shopText('Bezpečně zastavte, opusťte vůz se všemi cestujícími a vzdalte se od něj. V Česku volejte 150 nebo 112. Kapotu nezvedejte.',
        'Stop safely, get everyone out of the vehicle and move away. In Czechia call 150 or 112. Do not lift the bonnet.',
        'Sicher anhalten. Alle Personen sollen aussteigen und sich vom Fahrzeug entfernen. In Tschechien 150 oder 112 anrufen. Die Motorhaube nicht öffnen.'),
        guide('kour-nebo-pozar-auta','article-now',shopText('Kouř nebo požár auta','Smoke or fire in the car','Rauch oder Brand am Fahrzeug'))),drivingAdvice:true,noTopicAI:true,noIntake:true};
    if (t.accident.test(q) && t.injured.test(q.replace(t.denied,' ')))
      return urgent(t.here, guide('dopravni-nehoda-v-cesku','article-now',t.titles[0]));
    // People can be unresponsive even without a crash. Require a human noun:
    // a radio, engine, app or training question is not a medical emergency.
    const unresponsivePerson = {
      cs:/\b(?:(?:dite|miminko|clovek|osoba|spolujezdec|spolujezdkyne|ridic|ridicka|pacient|muz|zena|manzel|manzelka|maminka|tatinek|nekdo|nikdo)(?: z posadky| v aute| ve voze)? (?:omdlel[a]? (?:a )?nedycha|je v bezvedomi|(?:vubec )?(?:nereaguje|nedycha)|nejde (?:ho |ji |je )?probudit)|nejde probudit (?:spolujezdce|ridice|dite|miminko|cloveka|osobu))\b/,
      en:/\b(?:child|baby|person|passenger|driver|man|woman|someone|patient) (?:(?:is |has been )?unresponsive|(?:is |has been )?unconscious|(?:is not|isn t) (?:breathing|responding)|(?:will not|won t|does not|doesn t) wake up)\b/,
      de:/\b(?:kind|baby|person|beifahrer(?:in)?|fahrer(?:in)?|insasse\w*|mann|frau|jemand) (?:bewusstlos (?:und )?atmet nicht|reagiert nicht|atmet nicht|ist bewusstlos|wacht nicht auf|l(?:a|ae)sst sich nicht wecken)\b/
    }[language];
    if (unresponsivePerson.test(q) && !/\b(?:kurz prvni pomoci|figurina|modelova situace|cviceni|first aid (?:class|training)|training mannequin|ubungspuppe|erste hilfe kurs)\b/.test(q)) {
      const medical = shopText('V Česku volejte hned 155, jinde v EU 112. Řekněte, kde jste a zda osoba dýchá. Řiďte se pokyny operátora. Nečekejte na odpověď Asistenta.',
        'In Czechia, call 155 now; elsewhere in the EU, call 112. Tell the operator where you are and whether the person is breathing. Follow their instructions. Do not wait for this assistant.',
        'In Tschechien sofort 155 wählen, sonst in der EU 112. Nennen Sie den Ort und sagen Sie, ob die Person atmet. Folgen Sie den Anweisungen der Leitstelle. Warten Sie nicht auf den Assistenten.');
      const breathingEmergency = /\b(?:nedycha|not breathing|isn t breathing|atmet nicht)\b/.test(q);
      if (breathingEmergency) return urgent(shopText(
        'V Česku volejte hned 155, jinde v EU 112. Sdělte polohu. Je-li místo bezpečné a postižený nereaguje a nedýchá normálně, ihned zahajte resuscitaci podle pokynů operátora.',
        'In Czechia call 155 now, elsewhere in the EU call 112. Give your location. Once safe, if the person is unresponsive and not breathing normally, start CPR immediately as instructed by the dispatcher.',
        'In Tschechien sofort 155 wählen, sonst in der EU 112. Standort nennen. Sobald es sicher ist und die Person nicht reagiert und nicht normal atmet, sofort mit der Wiederbelebung nach Anweisung der Leitstelle beginnen.'));
      return urgent(medical);
    }
    // A gate may belong to a car park. For an ambiguous report, give the
    // immediate rail instruction conditionally; don't tell everyone to call.
    const shortGateReport = czech && /^(?:primo |jsme |jsem )?mezi (?:spustenymi )?zavorami$/.test(railReport);
    if (trappedAtGates.test(railReport) && (t.stuck.test(railReport) || shortGateReport) &&
        !/\b(?:parkovist\w*|garaz\w*|parkovaci|parking lot|car park|garage|parkplatz|parkhaus|tiefgarage)\b/.test(q)) {
      const gate = shopText('Jste na železničním přejezdu? Pokud ano, dostaňte všechny hned mimo koleje a z bezpečného místa volejte 112. Nečekejte na odpověď Asistenta.',
        'Are you on a railway crossing? If so, get everyone clear of the tracks at once and call 112 from a safe place. Do not wait for this assistant.',
        'Stehen Sie auf einem Bahnübergang? Dann bringen Sie alle sofort von den Gleisen weg und wählen Sie von einem sicheren Ort 112. Warten Sie nicht auf den Assistenten.');
      return urgent(gate,railGuide());
    }
    // Clicking alone is a start symptom, but in a motorway traffic lane it
    // describes an obstruction. Do not equate the shoulder with a live lane.
    const laneReport = q.replace({
      cs:/\b(?:nejsem|nejsme|nestojim|nestojime|nestoji|neni|nejsou) (?:uz |primo )?(?:v|ve|na) (?:aktivn\w* |lev\w* |prav\w* |prostred\w* |jizdn\w* ){0,2}pruh\w*\b/g,
      en:/\b(?:not|no longer|off|isn t|aren t|wasn t|weren t) (?:actually |really |currently )?(?:(?:stuck|stalled|broken down|stranded|stopped) )?(?:(?:in|blocking) )?(?:a |the |any )?(?:live |traffic |driving |left |right |middle |fast |slow |outside |inside |overtaking |motorway |highway ){0,2}lane\b/g,
      de:/\b(?:nicht|nicht mehr) (?:auf|in) (?:der |dem |den )?(?:link\w* |recht\w* |mittler\w* )?(?:fahrstreifen|spur)\b/g
    }[language],' ');
    const clicksOnly = czech && /\b(?:auto|vuz|starter) (?:mi |nam )?(?:(?:jen(?:om)?|pouze) (?:cvaka|cvakne)|(?:cvaka|cvakne) (?:jen(?:om)?|pouze))\b/.test(laneReport);
    if ((t.motorway.test(q) && t.wheel.test(q)) || (t.motorway.test(laneReport) && t.lane.test(laneReport) && (t.stuck.test(laneReport) || clicksOnly)))
      return urgent(t.road, czech ? {title:t.titles[2],href:'/pomoc/#highway-heading',description:ui.guide} :
        guide('odtah-nepojizdneho-vozu','article-now',t.titles[1]));
  }

  function quickPageIntent(q) {
    if (!czech) return;
    const route = (id, title, message) => ({...answer(message,{title,href:'../pomoc/#'+id,description:ui.guide}),noIntake:true});
    const location = /\b(?:kde stojim|kde jsem|kde (?:zjistim|najdu) gps|souradnic\w*|(?:sdil\w*|poslat|odeslat|ukazat|zjistit) poloh\w*|(?:zjistit|ukazat|poslat|sdilet) (?:moje |aktualni )?gps|gps poloh\w*|gps souradnic\w*|moji poloh\w*|moje poloh\w*|aktualn\w* poloh\w*|poloh\w* (?:pro|na) (?:odtah\w*|112|1224))\b/.test(q);
    const notLocation = /\b(?:volic\w*|radic\w* pak\w*|poloh\w* p|gps anten\w*|nefunguje navigac\w*|mapy v (?:aute|navigaci)|aktualiz\w* map\w*)\b/.test(q);
    if (location && !notLocation)
      return route('kde-stojim','Kde stojím? Zjistit a zkopírovat polohu','Po bezpečném zastavení na stránce Rady do auta otevřete Kde stojím? a zvolte Zjistit moji polohu. Po povolení uvidíte souřadnice a odhad přesnosti. V tísni volejte 112 hned, nečekejte na souřadnice.');
    if (/\b(?:nehod\w*|po bouracc\w*|po bourac\w*|po tukanc\w*|pri tukanc\w*)\b/.test(q) &&
        /\b(?:vyfot\w*|fot\w*|nafot\w*|snim\w*)\b/.test(q))
      return route('fotky-pri-nehode','Co vyfotit při nehodě','Až bude bezpečno, vyfoťte celkovou situaci, značky a poškození. Kvůli fotkám nevstupujte do provozu ani neodkládejte volání o pomoc. Přehled najdete v dlaždici Nehoda.');
    if (/\b(?:odtahovk\w*|odtahov\w* sluzb\w*|odtah)\b/.test(q) &&
        /\b(?:neobjednan\w*|necekan\w*|nevyzadan\w*|nevolal\w*|neobjednal\w*|lovc\w* nehod\w*|vnuc\w*|overit|proverit)\b/.test(q) ||
        /\b(?:lovc\w* nehod\w*)\b/.test(q))
      return route('overeni-odtahu','Jak ověřit nečekanou odtahovku','Před podpisem nebo naložením si u své asistence ověřte, koho vyslala, cíl odtahu a co kryje pojištění. Při nepojízdném voze v Česku můžete použít 1224.');
    if (/\b(?:na plochu|na domovskou obrazovku|ikon\w* (?:na|v) mobil\w*|zkratk\w* v mobil\w*)\b/.test(q) &&
        /\b(?:rady do auta|rychl\w* pomoc\w*|pomoc|kartick\w*|strank\w*|uloz\w*|prid\w*|ikon\w*|zkratk\w*)\b/.test(q))
      return route('pridat-na-plochu','Přidat Rady do auta na plochu','Návod pokrývá Chrome na Androidu, Safari na iPhonu a iPadu i postup na počítači. Instalace platí jen pro zařízení, kde je stránka právě otevřená. Ikona otevírá web, nejedná se o aplikaci z obchodu ani režim bez internetu.');
  }

  const warningOverview = {
    cs:{title:'Kontrolky a výstražná hlášení', terms:/^(?:kontrolka|kontrolky|prehled kontrolek|kontrolky a vystrazna hlaseni)$/},
    en:{title:'Warning lights and driver messages', terms:/^(?:warning lights?|dashboard lights?|warning lights and driver messages)$/},
    de:{title:'Kontrollleuchten und Fahrerhinweise', terms:/^(?:kontrollleuchte[n]?|warnleuchte[n]?|kontrollleuchten und fahrerhinweise)$/}
  }[language];

  function auditIntents(q, make) {
    const overview = {title:warningOverview.title,href:brandLinks.get(make)?.href || '#najit-kontrolku',description:ui.guide};
    if (warningOverview.terms.test(q)) return answer('',overview);
    if (language==='de' && /^(?:gelbe[nr]? (?:olwarnleuchte|oelwarnleuchte|olwarnlampe|oelwarnlampe)|(?:olwarnleuchte|oelwarnleuchte) leuchtet gelb)$/.test(q)) {
      const match = lubricationResults(['schmierung'], ['amber'], make);
      if (match) return {...match, message:'Lesen Sie die genaue Meldung im Fahrzeug ab. Eine gelbe Ölwarnung kann auf den Ölstand oder einen Sensor hinweisen.'};
    }
    if (!czech) return;
    const guide = (path,title) => ({title,href:guideHref('../rady-pro-ridice/'+path,make),description:ui.guide});
    const simple = (message,...items) => ({...answer(message,...items),noIntake:true});
    if (/^(?:kon|kont|kontr|kontro|kontrol|kontrolk)$/.test(q)) return simple('Hledáte přehled kontrolek, nebo kontakt na servis?',overview,booking);
    if (/\b(?:vlastn\w*|dodany\w*|privezu|privezt|prinesu|dovezu|dovezt|svuj|svoje|svoji)\b/.test(q) &&
        /\b(?:dil\w*|soucastk\w*|nahradn\w* soucast\w*|zarovk\w*)\b/.test(q) &&
        /\b(?:mont\w*|namont\w*|vymen\w*|privez\w*|prines\w*|dovez\w*|muzu|mohu|udelat)\b/.test(q))
      return {...simple('Díly dodané zákazníkem nemontujeme. Pokud chcete opravu s dílem od nás, obraťte se na kancelář servisu.',booking),noTopicAI:true};
    if (/\b(?:troj[uú]hel\w*|troj[uú]helnik\w*|troj[uú]hlenik\w*)\b/.test(q) &&
        /\b(?:jak|kam|kde|kolik|daleko|metru|m|dalnic\w*|umist\w*|postav\w*)\b/.test(q))
      return simple('Nejdřív se dostaňte do bezpečí. Trojúhelník umístěte jen tehdy, pokud to zvládnete bezpečně. Postup pro dálnici i jiné silnice najdete v návodu.',guide('dopravni-nehoda-v-cesku/#article-now','Dopravní nehoda: bezpečí a výstražný trojúhelník'));
    if (/\b(?:rady do auta|kartick(?:a|u|y))\b/.test(q) && /\b(?:tisk|tisknout|vytisknout|vytisknu|vytisknete|pdf)\b/.test(q))
      return simple('Kartičku vytiskněte jednostranně na A4, ve skutečné velikosti (100 %).',guide('karticka-rychle-pomoci/#tisk-karticky','Vytisknout kartičku Rady do auta'));
    if (/\bkartic\w*\b/.test(q) && /\b(?:rady do auta|rychl\w* pomoc\w*|qr|jak funguje|co umi|jak pouzit)\b/.test(q) && !/\b(?:na plochu|na domovskou obrazovku)\b/.test(q))
      return simple('Návod vysvětluje, kam vede QR kód, jak najít první pomoc na cestě a jak vyhledat konkrétní radu.',guide('karticka-rychle-pomoci/','Jak funguje kartička Rady do auta'));
    if (/\b(?:vod[auy]|zateka\w*|louze|mokro)\b/.test(q) && /\b(?:v kufru|do kufru|v zavazadlovem prostoru|v interieru|do interieru)\b/.test(q))
      return simple('Kde je voda a kdy se tam objevuje? Popište, jestli po dešti, mytí, nebo za jízdy.',guide('voda-v-interieru-a-elektricke-zavady/','Voda v interiéru nebo zavazadlovém prostoru'));

    if (/\b(?:vrz\w*|skrip\w*)\b/.test(q) && /\b(?:pri (?:toceni|otaceni) volantem|kdyz tocim volantem)\b/.test(q))
      return simple('Vrže to při otáčení volantem na místě, nebo za jízdy? Je volant také těžší nebo se zadrhává? Pokud se změnilo řízení, bezpečně zastavte a nepokračujte.',diagnosticService);
    if (/\b(?:sjizd\w*|ojizd\w*)\b/.test(q) && /\b(?:(?:jedn\w*|vnitrn\w*|vnejs\w*) (?:stran\w*|okraj\w*))\b/.test(q) && /\b(?:pneu\w*|gum\w*)\b/.test(q))
      return simple('Sjíždí se vnitřní, nebo vnější strana pneumatiky? Nechte zkontrolovat tlak, geometrii a stav nápravy.',guide('nerovnomerne-opotrebeni-pneumatik/','Nerovnoměrně sjeté pneumatiky'),serviceLink('geometrie-vozidla'));
    if (/\b(?:sviti|blika|rozsvit\w*)\b/.test(q) && /\b(?:baterk[auy]|kontrolk\w* dobijeni)\b/.test(q) && !/\b(?:klic\w*|ovladac\w*|telefon\w*)\b/.test(q))
      return {...simple('Pokud jedete, nepište. Při červené výstraze dobíjení nebo pokynu k zastavení bezpečně zastavte a volejte asistenci. Až budete bezpečně stát, jakou barvu a přesné hlášení vidíte?',guide('kontrolka-dobijeni-za-jizdy/#article-now','Kontrolka dobíjení: co udělat hned')),drivingAdvice:true,noTopicAI:true};
    if (/^(?:jen(?:om)? )?(?:to )?(?:cvakne|cvaka|cvaklo)$/.test(q))
      return simple('Ozve se jen cvaknutí při pokusu nastartovat? Pokud ano, podívejte se na postup pro nestartující vůz. Samotné cvaknutí neurčuje vadný díl.',guide('auto-nestartuje/','Auto nestartuje'));
    if (/^(?:wi ?fi|wlan|internet) (?:v aute|ve voze)$/.test(q))
      return simple('Myslíte připojení telefonu k Wi-Fi, bezdrátové Android Auto nebo Apple CarPlay, nebo online služby samotného vozu?',guide('prihlaseni-online-sluzby/','Přihlášení a online služby'));
    if (/^(?:(?:otevrit|ukazat|najit) )?(?:rady do auta|rychla pomoc(?: na ceste)?)$/.test(q))
      return simple('Pokyny a kontakty při nehodě nebo poruše najdete v Radách do auta.',{title:'Rady do auta',href:'/pomoc/',description:ui.guide});
    if (/^(?:jen )?porucha(?: jsem v bezpeci)?$/.test(q))
      return simple('Co se stalo: auto nestartuje, svítí kontrolka, nebo vůz nejede? Zvolte svou situaci v Radách do auta.',{title:'Rady do auta',href:'/pomoc/',description:ui.guide});
    if (/^(?:\w{1,12} )?(?:nevim|nevim vubec|vubec nevim|nevim co delat)$/.test(q))
      return simple('Zatím jsem nenašel konkrétní radu. Co vůz dělá nebo jaké přesné hlášení vidíte na displeji?');
  }

  function roadsideTopics(q, make) {
    if (!czech) return;
    const guide = (slug, anchor, title, message) => ({...answer(message,{title,href:guideHref('../rady-pro-ridice/'+slug+'/#'+anchor,make),description:ui.guide}),noIntake:true});
    if (!costWords.test(q) && !/\b(?:objedn\w*|p[0-9][0-9a-f]{3})\b/.test(q) &&
        /\b(?:3[ .]?0 tdi|v6 tdi|tdi v6)\b/.test(q) &&
        /\b(?:viriv\w* klapk\w*|klapk\w* (?:v )?sani|klapk\w* saciho potrubi)\b/.test(q))
      return guide('auto-ztraci-vykon','article-v6-intake-flaps','Vířivé klapky sání 3.0 TDI V6','Opište celý kód závady a údaj o řadě válců. Příčina může být v ovládání, uložení klapek, kabeláži nebo zanesení. Samotný kód neurčuje díl k výměně.');
    if (!costWords.test(q) && /\b(?:easy open|virtualn\w* pedal\w*|(?:kopnut\w*|pohyb\w* noh\w*) pod naraznik\w*|oteviran\w* kufru pohybem nohy)\b/.test(q) &&
        !/\b(?:nejde zavrit|nedovira|nedrzi zavren\w*|nezajist\w*)\b/.test(q))
      return guide('elektricke-viko-kufru-zlobi','article-easy-open','Kufr nereaguje na pohyb nohou: Easy Open','Ověřte v návodu, že má váš vůz funkci povolenou, a zda víko funguje tlačítkem. Při zkoušce stůjte mimo dráhu víka.');
    if (!costWords.test(q) && /\b(?:climatronic|klimatizac\w*|klima|vyparnik\w*)\b/.test(q) &&
        /\b(?:vzadu|zadn\w* zon\w*|zadn\w* vyparnik\w*|zadn\w* klimatizac\w*)\b/.test(q) &&
        !/\b(?:kompresor\w*|kontrolk\w*|kour\w*|dymi\w*|spalin\w*|prehriv\w*)\b/.test(q))
      return guide('klimatizace-prestava-chladit','article-rear-climatronic','Climatronic vzadu nechladí nebo netopí','Rozlište, zda vzadu vzduch vůbec neproudí, nebo má špatnou teplotu. Třetí zóna sama o sobě neznamená samostatný výparník.');
    // A bare “can't release the brake” can mean either the parking brake
    // or a selector stuck in Park. A precise description keeps its direct guide.
    if (/^(?:(?:auto|vuz) )?(?:(?:mi |ted )?(?:nejde|nelze|nemuzu|nemohu) (?:mi )?(?:odbrzdit|odbrzdet))(?: (?:auto|vuz))?(?: co (?:delat|ted))?$/.test(q)) {
      const brake = {title:'Parkovací brzda nejde uvolnit',href:guideHref('../rady-pro-ridice/parkovaci-brzda-nejde-uvolnit/#article-now',make),description:ui.guide};
      const park = {title:'Volič zůstal v P',href:guideHref('../rady-pro-ridice/prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/#article-selector-stuck-in-park',make),description:ui.guide};
      return {...answer('Drží parkovací brzda, nebo nejde volič vyřadit z polohy P? Zajistěte vůz proti pohybu a nezkoušejte ho rozjet silou.',brake,park),intake:{
        label:'Upřesněte, co nejde uvolnit',choices:[
          ['Drží parkovací brzda','Parkovací brzda nejde uvolnit',/^(?:drzi )?(?:rucni|parkovaci)(?: brzda)?$|^epb$|^rucka$/],
          ['Volič zůstal v P','Volič zůstal v P a nejde zařadit',/^(?:volic|paka|p|(?:volic )?v p|(?:volic )?zustal v p)$/]
        ]
      }};
    }
    if (/^(?:(?:nejde|nelze|nemuzu|nemohu) (?:mi )?(?:uvolnit|povolit) (?:(?:elektrick\w*|parkovac\w*|rucn\w*) )?(?:ruck\w*|brzd\w*|epb)|(?:elektrick\w* ruck\w*|parkovac\w* brzd\w*|epb) nejde (?:uvolnit|povolit))$/.test(q))
      return guide('parkovaci-brzda-nejde-uvolnit','article-now','Parkovací brzda nejde uvolnit','Pokud brzda zůstává zatažená, nesnažte se vůz silou rozjet. Zajistěte vůz proti pohybu a zavolejte asistenci.');
    const mentionsKey = /\b(?:klic\w*|kessy|keyless)\b/.test(q);
    const noKey = /\b(?:nenalez\w*|nenas\w*|nerozpozn\w*|nedetek\w*|nebere|nedetekov\w*|nevidi|nepozna|vybit\w*|slab\w*)\b/.test(q);
    const turnKey = /\b(?:nejde|nelze|nemuzu|nemohu) (?:otocit|pootocit)\b/.test(q);
    const doorOnly = /\b(?:dver\w*|klik\w*|kufr\w*)\b/.test(q) && !/\b(?:start\w*|nastart\w*|volant|zapalov\w*|spinac\w*)\b/.test(q);
    const wheelLocked = /\bvolant\b/.test(q) && /\b(?:zamcen\w*|uzamcen\w*|zablokov\w*|zajisten\w*)\b/.test(q);
    if (mentionsKey && /\b(?:kessy|keyless|nouzov\w*)\b/.test(q) && /\b(?:vybit\w*|nouzov\w*)\b/.test(q)) {
      return guide('keyless-nereaguje-na-kliku','article-emergency-key','Vybitá baterie v klíči: postup podle vozu','Použijte mechanický klíč a místo nouzového rozpoznání podle návodu pro váš model. Krytku nepáčte silou. Jestli je vybitá 12V baterie vozu, nouzové rozpoznání klíče ji nenahradí.');
    }
    // "Klíč hlásí slabou baterii" without a start problem belongs to the key-battery guide.
    const batteryNotice = czech && /\bbateri\w*/.test(q) && /\b(?:hlas\w*|hlaseni|ukazuje|upozorn\w*|vymen\w*)\b/.test(q) &&
      !/\b(?:start\w*|nastart\w*|nenastart\w*|nejede|zapalov\w*|nenalez\w*|nerozpozn\w*|nejde otocit)\b/.test(q);
    if (mentionsKey && !doorOnly && !batteryNotice && (noKey || turnKey && !wheelLocked))
      return guide('auto-nestartuje','article-key-not-detected','Klíč nenalezen nebo nejde otočit klíčkem','Zkuste náhradní klíč. Pokud ho nemáte, v návodu hledejte nouzové rozpoznání klíče pro svůj model. U mechanického klíčku nepoužívejte sílu.');
    const selector = 'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu';
    const selectorWord = /\b(?:volic\w*|radic\w* pak\w*|paka|automat\w*|dsg|s tronic|prevodovk\w*)\b/.test(q);
    const parked = /\b(?:v|z|do|na|poloze|poloha|poloze\w*) p\b/.test(q);
    const problem = /\b(?:nejde|nelze|nemuzu|nemohu|zustal\w*|zablokov\w*|zasek\w*|uviz\w*|drzi)\b/.test(q);
    const warning = /\b(?:opust\w*|nevystup\w*|mikrospinac\w*)\b/.test(q) && (parked || selectorWord) ||
      parked && /\b(?:hlasi|pise|hlasen\w*|chyb\w*|zavad\w*|dejte|prehodte)\b/.test(q) && selectorWord;
    if (warning) {
      const message = 'Polohu P zvolte až po úplném zastavení. Držte nožní brzdu a použijte parkovací brzdu. Pokud vůz nepotvrdí P nebo nejde spolehlivě zajistit, nepokračujte v jízdě a volejte asistenci. Samotné hlášení nedokazuje vadný mikrospínač.' + (selectorWord ? ' Uveďte, zda se poloha voliče shoduje s údajem na displeji.' : '');
      if (/\bzavada dilna (?:vozidlo )?opustte jen v poloze p\b/.test(q) ||
          /\bopustte (?:jen|pouze) v poloze p\b/.test(q) && /\b(?:volic|paka) (?:je |uz je |je uz )?v p\b/.test(q))
        return guide('shift-by-wire-volic-dsg-mikrospinac-p','article-detail-2','Výstraha polohy P a mikrospínač',message);
      return guide(selector,'practice-park-warning','Hlášení o poloze P',message);
    }
    if (problem && (parked && (selectorWord || /\b(?:prerad\w*|vyrad\w*|vyndat|zarad\w*)\b/.test(q)) || selectorWord && /\b(?:na neutral|do neutralu|do n)\b/.test(q)))
      return guide(selector,'article-selector-stuck-in-park','Volič zůstal v P a nejde zařadit','Zajistěte vůz proti pohybu, volič nepřemáhejte a zavolejte asistenci. Sdělte, zda drží i parkovací brzda. Způsob uvolnění a naložení se liší podle vozu.');
    if (/\b(?:dolit|dolejt|doplnit|dolej\w*)\b/.test(q) && /\bolej\w*\b/.test(q) &&
        (/\b(?:motor\w*|tsi|tdi|tfsi)\b/.test(q) || !/\b(?:prevodovk\w*|dsg|s tronic|haldex|diferencial\w*|rozvodovk\w*)\b/.test(q)) &&
        !/\b(?:cerven\w*|tlak\w*|stop|kolik litr\w*)\b/.test(q))
      return guide('oleje','zluta-olejnicka','Kontrola hladiny a dolití motorového oleje','Bezpečně zastavte a zkontrolujte hladinu na rovině podle návodu vozu. Doplňujte jen schválený olej pro konkrétní motor, po malých dávkách a bez překročení maxima.');
    const cables = /\b(?:kabel\w*|booster\w*|kostric\w*|ukostr\w*)\b/.test(q);
    const point = /\b(?:minus\w*|minu\w*|cernej|cern\w*|zapor\w*|ukostr\w*|kostric\w*|kam (?:dat|zapojit|pripojit))\b/.test(q);
    if (cables && point && /\b(?:start\w*|bater\w*|12v|booster\w*|pomocn\w*|cern\w*|kam)\b/.test(q) &&
        !/\b(?:vysokonap\w*|48v|audiokabel\w*|reproduktor\w*|svetl\w*|tazn\w*)\b/.test(q))
      return guide('pomocny-start-auta','article-jump-start-earth-point','Startovací kabely: kam připojit zápornou svorku','Použijte jen výrobcem určené připojovací body pro svůj vůz. Je-li v návodu uvedený kostřicí bod, připojte zápornou svorku tam. Nepoužívejte univerzální postup podle jiné značky nebo modelu.');
  }

  const rubbingPrefix = /^(?:(?:neco|auto|vuz) )?(?:(?:mi|nam|tam|ted|obcas) )*(?:drh|drhn(?:e|ou|u|uti|i)?|dhrne|drne)$/;
  const rubbingLanguage = /\b(?:drhn\w*|dhrne|drne|skrip\w*|skripe)\b/;
  const rubbingChoices = [
    ['Drhnou brzdy','Drhnou brzdy',/^(?:brzd[ay]|pri brzdeni|drhnou brzdy)$/],
    ['Drhne řízení','Drhne řízení',/^(?:rizeni|volant|pri zataceni|drhne rizeni)$/],
    ['Drhne řazení','Drhne řazení',/^(?:razeni|prevodovka|pri razeni|drhne razeni)$/],
    ['Něco drhne u kola','Něco drhne u kola',/^(?:kolo|u kola|od kola|neco drhne u kola)$/],
    ['Drhne okno při stahování','Drhne okno při stahování',/^(?:okno|stahovani|pri stahovani|drhne okno pri stahovani)$/]
  ];
  const windowPrefix = /^(?:okn[oa]?|okenk?[oa]?|okynk?[oa]?)$/;
  const windowChoices = [
    ['Okno nejde stáhnout','Okno nejde stáhnout',/^(?:dolu|pri stahovani|nejde dolu|nejde stahnout)$/],
    ['Okno nejde zavřít','Okno nejde zavřít',/^(?:nahoru|pri zavirani|nejde nahoru|nejde zavrit)$/],
    ['Okno se při zavírání vrací','Okno se při zavírání vrací',/^(?:vraci se|sjede zpatky)$/]
  ];
  function electricWindowIntent(q, make) {
    if (!czech) return;
    if (/\b(?:stresn\w*|panoram\w*|sibr\w*|celni\w*|vyhriv\w*|sterac\w*|ostrik\w*|zamlz\w*|oros\w*)\b/.test(q)) return;
    const window = /\b(?:okn[aoe]|oknem|oknu|oky[nm]k[aoe]|okenk[aoe]|okynku|okenku)\b/.test(q);
    const glass = /\bskl[oa]\b/.test(q);
    const down = /\b(?:stah\w*|spoust\w*|spust\w*|dolu)\b/.test(q);
    const up = /\b(?:zavir\w*|zavr\w*|dovr\w*|vytahn\w*|vytahov\w*|nahoru)\b/.test(q);
    const stuck = /\b(?:drhn\w*|dhrne|drne|skrip\w*|skrabe|zasek\w*|seka|zadrhav\w*|nakrivo|krizi|nejde|nefunguje|nelze|nemuzu|nemohu|nereag\w*)\b/.test(q);
    const loose = (/\b(?:samovolne|samo|po uvolneni tlacitka)\b/.test(q) && /\b(?:sjede|sjizd\w*|kles\w*|spad\w*)\b/.test(q) && !/\bzpatky\b/.test(q) && !/\bpri zavirani\b/.test(q)) ||
      /\b(?:nedrzi nahore|sklo je volne|sklo (?:mi )?spadlo do dveri)\b/.test(q);
    const reverses = /\b(?:vraci|vrat\w*|sjede|sjizd\w*)\b/.test(q) && (/\b(?:zpet|zpatky)\b/.test(q) || up);
    const frozen = /\b(?:primrz\w*|zamrz\w*|namraz\w*)\b/.test(q);
    const looseGlass = glass && loose && /\b(?:dver\w*|tlacitk\w*|nahore|volne)\b/.test(q);
    if (!window && !looseGlass && !(glass && ((up || down) && stuck || reverses && up))) return;
    const reply = (message, anchor = 'article-now') => ({...answer(message,
      {title:'Potíže s elektrickým oknem',href:guideHref('../rady-pro-ridice/elektricke-okno-se-vraci-nebo-nejde-zavrit/#'+anchor,make),description:ui.guide}),noIntake:true});
    const caution = ' Pokud se sklo zasekne nebo jde nakřivo, přestaňte okno ovládat a netlačte na sklo.';
    if (loose) return reply('Jestli sklo nedrží nahoře, je volné nebo hrozí jeho pád, na sklo nesahejte, dál nejeďte a zavolejte asistenci.', 'article-loose-glass');
    if (frozen) return reply('Přimrzlé okno nechte rozmrznout. Nezkoušejte ho odtrhnout silou ani opakovaně ovládat tlačítkem.', 'article-window-reverses');
    if (reverses) return reply('Sklo se při zavírání zastaví a sjede zpět? Na místě zkontrolujte, jestli je v rámu vidět překážka nebo námraza. Pokud se to opakuje, okno dál nezavírejte.', 'article-window-reverses');
    if (down && !up) return reply('Při stahování okna: sklo se zadrhává, nebo se po stisku tlačítka vůbec nepohne?'+caution);
    if (up && !down) return reply('Při zavírání okna: sklo se zadrhává, nebo se po stisku tlačítka vůbec nepohne?'+caution);
    if (stuck) return reply('Co dělá boční okno při stahování a při zavírání? Je slyšet motorek, nebo okno vůbec nereaguje?'+caution);
    if (/^(?:(?:elektricke|bocni) )?(?:okn[oa]|okynk[oa]|okenk[oa])$/.test(q))
      return {...answer('Co dělá boční okno? Nejde stáhnout, nejde zavřít, nebo sjede zpátky?'),noIntake:true,
        clarification:{label:'Co dělá boční okno?',choices:windowChoices}};
  }

  function rubbingIntent(q, make) {
    if (!czech) return;
    if (rubbingPrefix.test(q)) return {...answer('Co přesně drhne? Ozývá se to při brzdění, otáčení volantem, řazení, stahování okna, nebo od kola za jízdy?'),noIntake:true,
      clarification:{label:'Co přesně drhne?',choices:rubbingChoices}};
    if (/\b(?:kol[ao]|pneumatika) (?:mi )?(?:dre|drhn\w*)\b|\b(?:dre|drhn\w*) (?:mi )?(?:kol[ao]|pneumatika)\b/.test(q) &&
        /\b(?:po obrubnik\w*|po narazu|po vymol\w*|najel\w* na obrubnik\w*)\b/.test(q)) {
      return {...answer('Po nárazu bezpečně zastavte. Pokud kolo dře o podběh nebo je poškozené, dál nejeďte. Podívejte se na postup po nárazu do obrubníku.',
        {title:'Náraz do výmolu nebo obrubníku',href:guideHref('../rady-pro-ridice/naraz-do-vymolu-nebo-obrubniku/#article-now',make),description:ui.guide}),noIntake:true,drivingAdvice:true};
    }
    if (!rubbingLanguage.test(q)) return;
    // Keep an explicit symptom distinct from a generic keyword or parts search.
    if (/\b(?:brzd[ay]|pri brzdeni|kdyz brzdim|pri seslapnuti brzdy)\b/.test(q)) {
      if (/\b(?:enyaq\w*|elroq\w*|id ?[3457]|tavascan\w*|born|meb)\b/.test(q)) return;
      return {...answer('Ozývá se drhnutí jen při brzdění, nebo i bez sešlápnuté brzdy? Je to od jednoho kola? Samotný zvuk nestačí k určení příčiny.',
        {title:'Brzdy hlučí nebo vibrují',href:guideHref('../rady-pro-ridice/brzdy-hluci-nebo-vibruji/',make),description:ui.guide}),noIntake:true};
    }
    if (/^(?:neco )?(?:drhne|drhnou|dhrne|drne) (?:rizeni|volant|pri otaceni volantem)$|^(?:rizeni|volant) (?:mi )?(?:drhne|dhrne|drne)$/.test(q))
      return {...answer('Je volant těžší nebo se zadrhává při otáčení, anebo jen slyšíte zvuk? Děje se to na místě, nebo za jízdy?'),noIntake:true};
    if (/^(?:drhne|dhrne|drne) (?:razeni|pri razeni|radici paka)$|^(?:razeni|radici paka) (?:mi )?(?:drhne|dhrne|drne)$/.test(q))
      return {...answer('Máte manuální převodovku, nebo automat? Drhne samotná řadicí páka, nebo nejde zařadit určitý stupeň?'),noIntake:true};
    if (/^(?:neco )?(?:drhne|drhnou|dhrne|drne) (?:u|od) kola$|^(?:kolo|pneumatika) (?:mi )?(?:drhne|dhrne|drne)$/.test(q))
      return {...answer('Od kterého kola to jde? Ozývá se to při zatáčení, přejezdu nerovnosti, brzdění, nebo i při jízdě rovně?'),noIntake:true};
  }

  const hornTerm = /\b(?:houkack\w*|kla(?:k[sz]|x)on\w*|zvukov\w* vystraz\w* zarizen\w*)\b/;
  const hornPrefix = /^(?:houk(?:a(?:c(?:k[ayu]?)?)?)?|kla(?:k(?:[sz](?:o(?:n[uy]?)?)?)?|x(?:o(?:n[uy]?)?)?)|trou(?:b(?:i|eni)?)?|troubit|troubeni)$/;
  const squeakPrefix = /^(?:(?:neco|auto|vuz|to|v aute) )?(?:(?:mi|nam|tam|ted|obcas) )*(?:skri[pb](?:e|a|u|ani|eni|ot|o)?|pisk(?:a(?:ni|ji|lo)?|ot|otem)?|pist(?:i|eni|et)?|kvili|kvileni)(?: (?:mi|nam|to|auto|vuz|v aute))?$/;
  const squeakWord = /\b(?:skrip\w*|skrib\w*|pisk(?:a\w*|ot\w*)?|pist(?:i|eni|et)?|kvil\w*)\b/;
  const wheelNoiseChoice = ['Za jízdy od kola','Hučení od kola za jízdy',/^(?:jen(?:om)? |hlavne )?(?:(?:od|z) kola(?: za jizdy)?|za jizdy (?:od|z) kola|za jizdy se to meni s rychlosti|meni se to s rychlosti|s rychlosti)$/];
  const accelerationNoise = /^(?:pri (?:zrychlovani|akceleraci|pridani plynu)|kdyz pridam plyn|pod plynem)$/;
  const humChoices = [
    wheelNoiseChoice,
    ['Při brzdění','Brzdy hlučí při brzdění',/^(?:jen(?:om)? )?(?:pri brzdeni|kdyz brzdim|od brzd)$/],
    ['Při zrychlování','Hučení při zrychlování',accelerationNoise],
    ['Po startu nebo na volnoběh','Hučení na volnoběh',/^(?:jen(?:om)? )?(?:na miste|na volnobeh|pri startu|po startu)$/]
  ];
  function humIntent(q, make) {
    const result = (label,message,link,clarification) => ({label,result:{...answer(message,link),noIntake:true,noTopicAI:true,clarification}});
    const term = /\b(?:huci|huceni|bruci|bruceni|duni|duneni)\b/;
    const context=q.replace(term,' ').replace(/\b(?:neco|nejak|jen|to|auto|vuz|se|mi|nam|tam|obcas|zacalo|zacina|porad)\b/g,' ').replace(/\s+/g,' ').trim();
    if (term.test(q) && !context)
      return result('Upřesnit hučení nebo dunění','Kdy a odkud se hučení ozývá? Mění se spíš s rychlostí jízdy, při brzdění, nebo s otáčkami motoru?',undefined,{label:'Kdy se hučení ozývá?',choices:humChoices});
    if (term.test(q) && /^(?:od kola(?: za jizdy)?|z kola(?: za jizdy)?|za jizdy (?:od|z) kola)$/.test(context))
      return result('Hučení od kola','Zesiluje zvuk s rychlostí nebo se mění v zatáčkách? Napište, odkud ho slyšíte. Hučení samo o sobě nepotvrdí vadné ložisko.',
        {title:'Hučení od kola za jízdy',href:guideHref('../rady-pro-ridice/huceni-od-kola-za-jizdy/',make),description:ui.guide});
    if (term.test(q) && accelerationNoise.test(context) || /^(?:(?:mi |to )?(?:turbo (?:mi )?(?:houka|piska|syci)|(?:houka|piska|syci) (?:mi )?turbo)(?: jako sanitka)?)$/.test(q))
      return result('Zvuk při zrychlování','Mění se zvuk hlavně při přidání plynu, nebo je slyšet i při stálé rychlosti? Napište, zda zároveň ubyl výkon nebo se objevila kontrolka. Zvuk sám neprokazuje závadu turba.');
    if (term.test(q) && /^(?:na volnobeh|po startu|pri startu|na miste)$/.test(context))
      return result('Hučení po startu nebo na volnoběh','Je zvuk slyšet jen krátce po startu, nebo i při běžícím motoru na místě? Jde spíš z motorového prostoru, nebo z ventilace?');
  }
  const squeakChoices = [
    [wheelNoiseChoice[0],'Skřípe od kola za jízdy',wheelNoiseChoice[2]],
    ['Při brzdění','Skřípe při brzdění',/^(?:jen )?(?:pri brzdeni|kdyz brzdim|od brzd)$/],
    ['Při otáčení volantem','Skřípe při otáčení volantem',/^(?:pri (?:toceni|otaceni) volantem|kdyz tocim volantem|pri zataceni|volant)$/],
    ['Na nerovnostech','Skřípe na nerovnostech',/^(?:jen )?(?:na nerovnostech|pres diry|na kostkach|pri prejezdu nerovnosti)$/],
    ['Na místě nebo při startu','Skřípe na místě',/^(?:na miste|na volnobeh|pri startu|po startu)$/],
    ['Při zrychlování','Skřípe při zrychlování',accelerationNoise]
  ];
  const whistleChoices = [
    ...squeakChoices.filter(([label])=>label!=='Na nerovnostech').map(([label, query, pattern])=>[label,query.replace('Skřípe','Píská'),pattern]),
    ['Z palubní desky (signál)','Píská palubní deska',/^(?:z palubni desky|palubka|signal)$/]
  ];
  // A noise word alone should not be enough to pick a particular part.
  const rattleWord = /\b(?:chras(?:t(?:i(?:lo)?|eni|it|ot|nuti)?)?|klap(?:e|alo|ani|at|ot|nuti)?)\b/;
  const rattleChoices = [
    ['Při startu nebo na volnoběh','Chrastí při startu',/^(?:jen(?:om)? )?(?:pri startu|po startu|pri nastartovani|po nastartovani|na volnobeh|za studena|od motoru|z motoru)$/],
    ['Na nerovnostech','Chrastí na nerovnostech',/^(?:jen(?:om)? )?(?:na nerovnostech|pres diry|na kostkach|pri prejezdu (?:der|nerovnosti))$/],
    ['Při brzdění','Chrastí při brzdění',/^(?:jen(?:om)? )?(?:pri brzdeni|kdyz brzdim|od brzd)$/],
    ['Při zrychlování','Chrastí při zrychlování',/^(?:jen(?:om)? )?(?:pri zrychlovani|pri pridani plynu|kdyz pridam plyn)$/],
    ['V kabině nebo z výdechů','Chrastí v kabině',/^(?:v kabine|z kabiny|z palubky|z palubni desky|z vydechu|ventilator|v palubce)$/]
  ];
  function rattleIntent(q, make) {
    if (!rattleWord.test(q) || /\b(?:nechrast\w*|neklap\w*|bez chrasteni|bez klapani)\b/.test(q)) return;
    if (/\b(?:dvouhmot\w*|setrvacnik\w*|rozvod\w*|retez\w*|zam\w* dver\w*|klapka)\b/.test(q)) return;
    const guide = (slug,title) => ({title,href:guideHref('../rady-pro-ridice/'+slug,make),description:ui.guide});
    const result = (label,message,link) => ({label,result:{...answer(message,link),noIntake:true,noTopicAI:true}});
    if (/\b(?:pri brzdeni|kdyz brzdim|od brzd)\b/.test(q) && !/\b(?:ne pri brzdeni|bez brzdeni|mimo brzdeni|nebrzdim)\b/.test(q)) return result('Chrastění nebo klapání při brzdění',
      'Ozve se zvuk jen po sešlápnutí brzdy, nebo i bez brzdění? Napište, odkud jde a jestli se změnil účinek brzd. Pokud vůz hůř brzdí, bezpečně zastavte a dál nejeďte.',
      guide('brzdy-hluci-nebo-vibruji/','Brzdy hlučí nebo vibrují'));
    if (/\b(?:na nerovnostech|pres diry|na kostkach|pri prejezdu (?:der|nerovnosti))\b/.test(q)) return result('Chrastění nebo klapání na nerovnostech',
      'Jde zvuk zepředu, zezadu, nebo z kabiny? Ozve se při přejezdu nerovnosti i při pomalé jízdě? Ze samotného zvuku se vadný díl určit nedá.',
      guide('klepani-napravy-na-nerovnostech/','Klepání na nerovnostech'));
    if (/\b(?:pri zrychlovani|pri pridani plynu|kdyz pridam plyn)\b/.test(q)) return result('Chrastění nebo klapání při zrychlování',
      'Mění se zvuk s otáčkami motoru, nebo spíš s rychlostí jízdy? Je slyšet i při ubrání plynu? Napište, odkud přibližně jde.');
    if (/\b(?:v kabine|z kabiny|z palubky|z palubni desky|z vydechu|ventilator\w*|v palubce)\b/.test(q)) return result('Chrastění nebo klapání v kabině',
      'Ozve se zvuk i na místě při změně rychlosti ventilátoru, nebo jen při jízdě přes nerovnosti? Napište, kde je nejlépe slyšet.');
    if (czech && /\b(?:vyfuk\w*|tepeln\w* (?:plech\w*|stit\w*)|zpod (?:auta|vozu)|pod autem|pod vozem|zespod\w*|katalyzator\w*)\b/.test(q)) return result('Chrastění zpod vozu nebo od výfuku',
      'Chrastí jen chvíli po studeném startu, nebo i za jízdy? Pokud cítíte výfukové plyny v kabině, bezpečně zastavte, vypněte motor a všichni vystupte na čerstvý vzduch. Pokud něco zpod vozu visí, dál nejeďte. Samotný zvuk nestačí k určení příčiny.',
      guide('chrasteni-z-vyfuku-po-startu/','Kovový zvuk zpod auta po studeném startu'));
    if (/\b(?:pri startu|po startu|pri nastartovani|po nastartovani|na volnobeh|za studena|od motoru|z motoru|motor)\b/.test(q)) return result('Chrastění nebo klapání od motoru',
      'Ozve se chrastění nebo klapání jen po studeném startu, nebo pokračuje i na volnoběh? Napište, jak dlouho trvá a jestli se mění s otáčkami. Samotný zvuk nestačí k určení příčiny.', diagnosticService);
    return {label:'Upřesnit chrastění nebo klapání',query:/\bklap\w*\b/.test(q)?'Klapání':'Chrastění',result:{
      ...answer('Odkud a kdy se zvuk ozývá? Vyberte situaci nebo ji popište vlastními slovy. Podle samotného zvuku nelze určit vadný díl.', diagnosticService),
      noIntake:true,noTopicAI:true,clarification:{label:'Kdy se zvuk ozývá?',choices:rattleChoices}
    }};
  }

  const knockChoices = [
    ['Na nerovnostech','Klepe na nerovnostech',/^(?:od podvozku|(?:jen(?:om)? |hlavne )?(?:na nerovnostech|pres diry|na kostkach|kdyz (?:prejedu|prejizdim|najedu na) (?:diru|vymol)))$/],
    ['Při zatáčení nebo v rejdu','Klepe při zatáčení',/^(?:jen(?:om)? |hlavne )?(?:pri zataceni|v (?:plnem )?rejdu|kdyz zatacim)$/],
    ['Na volnoběh nebo při vypnutí','Klepe na volnoběh',/^(?:jen(?:om)? |hlavne )?(?:na volnobeh|pri vypnuti(?: motoru)?|po startu|za studena)$/],
    ['Při brzdění','Klepe při brzdění',/^(?:(?:jen(?:om)? |hlavne )?(?:pri brzdeni|kdyz brzdim)|od brzd)$/]
  ];
  function knockIntent(q, make) {
    const sound = /\b(?:klepe|klepani|boucha|bouchani|tuka|tukani)\b/;
    if (!sound.test(q) || /\bse klepe\b/.test(q) || /\b(?:motorova kontrolka|dvere|kapota|kufr|zam\w*|okno|ventilator|setrvacnik\w*|dvouhmot\w*|rozvod\w*|retez\w*)\b/.test(q)) return;
    const guide = (slug,title) => ({title,href:guideHref('../rady-pro-ridice/'+slug,make),description:ui.guide});
    const result = (label,message,link,clarification) => ({label,result:{...answer(message,link),noIntake:true,noTopicAI:true,clarification}});
    const word = new RegExp(sound.source,'g');
    const rest = q.replace(word,' ').replace(/\b(?:neco|mi|nam|to|tam|v|ve|aute|auto|vuz|obcas|porad|jen|zase)\b/g,' ').replace(/\s+/g,' ').trim();
    if (!rest) return {label:'Upřesnit klepání nebo bouchání',query:'Klepe to',result:{
      ...answer('Kdy a odkud se klepání ozývá? Vyberte situaci nebo ji popište vlastními slovy. Samotný zvuk nestačí k určení vadného dílu.'),
      noIntake:true,noTopicAI:true,clarification:{label:'Kdy se zvuk ozývá?',choices:knockChoices}
    }};
    if (/\b(?:ne pri|bez|mimo) (?:brzdeni|zataceni)\b/.test(q)) return;
    if (/\b(?:pri zataceni|v (?:plnem )?rejdu|pri otaceni volantem)\b/.test(q) && !/\b(?:brzdeni|nerovnostech)\b/.test(q)) return result('Klepání při zatáčení',
      'Ozývá se při otáčení volantem na místě, nebo až při jízdě v zatáčce? Napište, zda se zároveň změnil odpor volantu. Z pouhého zvuku nelze určit, který díl je příčinou.',
      guide('klepani-napravy-na-nerovnostech/#article-front-suspension-noises-title','Jak rozlišit zvuky od přední nápravy'),
      {label:'Klepání v rejdu',guideTurn:true,choices:[
        ['Na místě','Klepání při otáčení volantem na místě',/^(?:uz |jen )?(?:na miste|kdyz stojim|pri stani)$/],
        ['Za jízdy','Klepání v zatáčce za jízdy',/^(?:az |jen )?(?:pri jizde|za jizdy|v zatacce|kdyz jedu)$/]
      ]});
    if (/\b(?:pri brzdeni|kdyz brzdim|od brzd)\b/.test(q) && !/\b(?:nebrzdim|nerovnostech)\b/.test(q)) return result('Klepání při brzdění',
      'Ozve se klepnutí při sešlápnutí brzdy, nebo až při jejím uvolnění? Napište, zda vůz brzdí normálně a zda se chvěje volant nebo pedál.',
      guide('brzdy-hluci-nebo-vibruji/','Brzdy hlučí nebo vibrují'),{label:'Klepání při brzdění',brakeNoise:true,quiet:true});
    if (/\b(?:na volnobeh|po nastartovani|po startu|pri vypnuti motoru)\b/.test(q) && !/\b(?:nerovnostech|brzdeni|zataceni)\b/.test(q)) return result('Klepání na volnoběh nebo při vypnutí',
      'Ozývá se zvuk jen po startu, při běžícím motoru, nebo až při vypnutí? Napište, zda byl motor studený nebo teplý.',
      guide('klepani-na-volnobeh-a-pri-vypnuti-motoru/','Klepání na volnoběh nebo při vypnutí motoru'));
  }

  const startChoices = [
    ['Je úplné ticho','Při startu je úplné ticho',/^(?:je |uplne je )?(?:uplne )?(?:ticho|nic se nedeje|nic|vubec nic|starter netoci)$/],
    ['Jen to cvakne nebo cvaká','Při startu jen cvaká',/^(?:jen(?:om)? |pouze )?(?:to )?cvak(?:a|ne|ne to|a to|ne to jednou)$/],
    ['Startér točí, ale motor nechytne','Startér točí, ale motor nechytne',/^(?:starter )?toci (?:a |ale )?(?:motor )?(?:nechytne|nechyta|nenaskoci|nenastartuje)$/]
  ];
  const startQuestions = {
    silent:'Rozsvítí se po zapnutí zapalování přístrojový štít? Pokud vidíte hlášení, opište ho. Úplné ticho při startu samo o sobě neurčuje vadný díl.',
    click:'Pohasnou při cvaknutí kontrolky, nebo svítí stejně? Samotné cvaknutí nepotvrdí vadnou baterii ani startér.',
    cranks:'Točí startér obvyklou rychlostí, nebo pomaleji než dřív? Napište, zda motor aspoň na chvíli naskočí a zda displej něco hlásí.'
  };
  function startProblem(q, make) {
    if (!czech) return;
    const link={title:'Auto nestartuje',href:guideHref('../rady-pro-ridice/auto-nestartuje/',make),description:ui.guide};
    const mode = q==='pri startu je uplne ticho' ? 'silent' :
      q==='pri startu jen cvaka' ? 'click' :
      startChoices[2][2].test(q) ? 'cranks' : '';
    if (mode) return {label:startChoices[Object.keys(startQuestions).indexOf(mode)][0],result:{
      ...answer(startQuestions[mode],link),noIntake:true,noTopicAI:true,
      clarification:{label:'Auto nestartuje',noStart:true,startMode:mode,quiet:true}
    }};
    if (/^(?:(?:proc|moje|nase|me) )?(?:(?:auto|vuz|motor|skodovka|octavia|fabia) )?(?:mi |nam |vubec )?(?:nestartuje|nenastartuje|nejde (?:mi )?(?:nastartovat|natocit|nahodit)(?: auto| motor)?|nenatocim(?: auto| motor)?|nechyta|nechytne|nenaskoci|nechce (?:nastartovat|chytnout|chytit|naskocit))(?: a nevim proc)?$/.test(q))
      return {label:'Auto nestartuje: upřesnit projev',result:{
        ...answer('Co se při pokusu o start stalo? Je úplné ticho, ozvalo se jen cvaknutí, nebo startér točí, ale motor nenaskočí?',link),
        noIntake:true,noTopicAI:true,clarification:{label:'Auto nestartuje',noStart:true,choices:startChoices}
      }};
  }

  const drivingProblemChoices = [
    ['Motor nenastartuje','Motor nestartuje a nevím proč',/^(?:motor )?(?:nestartuje|nenastartuje|nechyta|nechytne|nenaskoci|nejde nastartovat)$/],
    ['Motor běží, ale auto se nerozjede','Motor běží, ale auto se nerozjede',/^(?:(?:motor )?(?:bezi|vrci) (?:ale )?)?(?:(?:auto|vuz) )?(?:(?:se )?nerozjede|nejde se rozjet|nehne se|nepohne se|stoji)$/],
    ['Auto jede, ale ztrácí výkon','Auto jede, ale ztrácí výkon',/^(?:(?:auto )?jede (?:ale )?)?(?:netahne|ztraci vykon|ztratil[oa]? (?:tah|vykon)|nema (?:tah|vykon)|je bez vykonu)$/]
  ];
  function drivingProblem(q, make) {
    if (!czech) return;
    const guide = (slug,title) => ({title,href:guideHref('../rady-pro-ridice/'+slug+'/',make),description:ui.guide});
    const result = (label,message,link,clarification,query) => ({label,query,result:{
      ...answer(message,link),noIntake:true,noTopicAI:true,clarification
    }});
    if (/^(?:(?:me|moje|nas|nase|to) )?(?:(?:auto|vuz|skodovka) )?(?:mi |nam |vubec |uz )*(?:nejede(?: to)?|nechce jet)$/.test(q))
      return result('Upřesnit, proč auto nejede',
        'Co přesně se děje? Motor nenastartuje, motor běží a auto se nerozjede, nebo auto jede, ale ztrácí výkon?',
        undefined,{label:'Co přesně se děje?',choices:drivingProblemChoices});
    if (/^(?:motor (?:bezi|vrci) (?:ale )?(?:(?:auto|vuz) )?(?:se nerozjede|se nehne|se nepohne|stoji|nejede)|(?:auto|vuz) (?:se nerozjede|se nehne) (?:i kdyz|ale) motor (?:bezi|vrci))$/.test(q))
      return result('Motor běží, ale auto se nerozjede',
        'Vidíte na displeji hlášení a jde zařadit rychlost? Napište, jestli máte manuál nebo automat. Samotný příznak neříká, který díl je vadný. Pokud je vůz nepojízdný, využijte asistenční službu.',
        {title:'Rady do auta: pomoc s nepojízdným vozem',href:'../pomoc/',description:ui.guide});
    if (q === 'auto jede ale ztraci vykon')
      return result('Auto jede, ale ztrácí výkon',
        'Klesá výkon hlavně při přidání plynu nebo do kopce, anebo je slabý pořád? Napište, co hlásí displej. Ztráta výkonu sama o sobě neurčuje vadný díl.',
        guide('auto-ztraci-vykon','Auto ztrácí výkon: co sledovat a kdy zastavit'));

  }

  const jerkChoices = [
    ['Při rozjezdu','Auto škube při rozjezdu z místa',/^(?:jen |hlavne )?(?:pri|po) rozjezdu(?: z mista)?$/],
    ['Při přeřazení','Auto škube při přeřazení',/^(?:jen |hlavne )?(?:pri razeni|pri prerazeni|kdyz zaradi|kdyz radim)$/],
    ['Motor vynechává po startu','Motor po startu vynechává',/^(?:jen |hlavne )?(?:po startu|po nastartovani|motor (?:po startu )?vynechava)$/],
    ['Při brzdění','Brzdy vibrují při brzdění',/^(?:jen |hlavne )?(?:pri brzdeni|kdyz brzdim)$/]
  ];
  function jerkProblem(q, make) {
    if (!czech) return;
    if (/^(?:(?:auto|vuz|neco|to) )?(?:(?:mi|nam|jen|obcas) )*(?:cuka|skube|trha)(?: to)?$/.test(q)) return {
      label:'Upřesnit cukání nebo škubání',result:{
        ...answer('Kdy vůz cuká: při rozjezdu, při přeřazení, po startu motoru, nebo při brzdění? Napište, kdy to pozorujete. Samotné cukání ještě neznamená závadu převodovky.'),
        noIntake:true,noTopicAI:true,clarification:{label:'Kdy vůz cuká?',choices:jerkChoices}
      }
    };
    const specific = {
      'auto skube pri rozjezdu z mista':['Cukání při rozjezdu','Je to při prvním rozjezdu za studena, nebo i po zahřátí? Napište, zda máte manuál nebo automat a zda motor přitom běží pravidelně.','auto-pri-rozjezdu-cuka','Auto při rozjezdu cuká'],
      'auto skube pri prerazeni':['Cukání při přeřazení','Máte manuální převodovku, nebo automat? Napište, mezi kterými stupni k tomu dochází a co hlásí displej. Z cuknutí samotného nelze určit závadu převodovky.','auto-pri-rozjezdu-cuka','Jak popsat cukání a vibrace'],
      'motor po startu vynechava':['Motor po startu vynechává','Vynechává jen po studeném startu, nebo i po zahřátí? Napište, jak dlouho to trvá a zda svítí nebo bliká kontrolka.','motor-po-startu-vynechava','Motor po startu vynechává']
    }[q];
    if (!Array.isArray(specific)) return;
    const [label,message,slug,title] = specific;
    return {label,result:{...answer(message,{title,href:guideHref('../rady-pro-ridice/'+slug+'/',make),description:ui.guide}),noIntake:true,noTopicAI:true}};
  }

  // Distinguish a reported red 12 V charging fault from an amber
  // "may not restart" message. A missing STOP word does not cancel the red fault.
  function current12vWarning(raw, make) {
    if (raw.length > maxQuestionLength) return;
    const history = /\b(?:vcera|drive|pred hodinou|pred tydnem|minul\w*|loni|uz nesviti|uz neblika|uz zhasl\w*|v minulosti|yesterday|last (?:night|week|month|year)|earlier|used to|no longer (?:on|lit|flashing|displayed)|went out|gestern|fruher|vorhin|letzte\w* (?:nacht|woche|monat|jahr)|nicht mehr (?:sichtbar|zu sehen|angezeigt)|erloschen)\b/;
    const study = /\b(?:kdyby|co kdyz|pokud by|jak funguje|v navodu se pise|v simulaci|na videu|ve filmu|what if|what would|how does|in (?:the |a )?(?:manual|video|film|simulation)|was wenn|wie funktioniert|im (?:handbuch|bordbuch|video|film)|bei einer ubung)\b/;
    const explain = /^(?:(?:prosim|please|bitte) )?(?:(?:co znamena|what does|what is|meaning of|was bedeutet|was heisst)\b)/;
    const liveReport = /\b(?:sviti mi|mi sviti|mi hlasi|mi pise|prave sviti|prave hlasi|jedu|dojedu|mam vypnout|(?:i|we) (?:see|have|am driving|are driving)|(?:my|our) (?:car|dashboard|display)|can i (?:drive|continue)|ich (?:sehe|habe|fahre)|(?:mein|mein auto|das) display (?:meldet|zeigt)|darf ich weiterfahren|kann ich weiterfahren)\b/;
    const deny = /^(?:(?:neni pravda ze|neni to tak ze|nerikam ze|netvrdim ze|not saying|i am not saying|ich sage nicht dass)\b)|\b(?:(?:zadn\w*|bez|nevidim|nesviti(?: mi)?|neblika(?: mi)?|nehlasi(?: mi)?|neni (?:to )?|nemam|no|not|nicht|without|i (?:do not|don t|cannot|can t) see|kein\w*|ohne|sehe nicht|sehe kein\w*) (?:(?:eine?|the|a|any|zadn\w*|zrovna|visible|sichtbar\w*|aktuell) ){0,3}(?:cerven\w*|zlut\w*|red|yellow|amber|rot\w*|gelb\w*|12v)\b|(?:cerven\w*|zlut\w*|red|yellow|amber|rot\w*|gelb\w*) (?:[a-z0-9]+ ){0,6}(?:nesviti|neblika|nehlasi|(?:is|was) (?:not on|not lit|off)|does not (?:light up|come on)|(?:leuchtet|blinkt) nicht|ist aus)\b|(?:neni|not|isn t|nicht) (?:cerven\w*|zlut\w*|red|yellow|amber|rot\w*|gelb\w*)\b)/;
    const keyBattery = /\b(?:klic\w*|ovladac\w*|key fob|remote (?:key|control)|schlussel\w*|fernbedienung\w*)\b/;
    const otherSubject = /\b(?:nabijeck\w*|wallbox\w*|charging station|charger led|ladestation\w*|ladegerat\w*|trakcn\w* (?:bater\w*|akumulator\w*)|traction battery|hochvoltbatterie|antriebsbatterie)\b/;
    const unsureColour = /\b(?:cerven\w* nebo zlut\w*|zlut\w* nebo cerven\w*|red or (?:yellow|amber)|(?:yellow|amber) or red|rot\w* oder gelb\w*|gelb\w* oder rot\w*)\b/;
    const colourBefore = '(?:kontrolk\\w*|vystrah\\w*|hlaseni|battery|bater\\w*|akumula\\w*|akku\\w*|batterie\\w*|symbol\\w*|warning|lamp\\w*|light\\w*|warnung|warnleuchte|warnlampe|meldung|charging|dobijen\\w*|lade\\w*|charge|fault|system|poruch\\w*|zavad\\w*|netz|fur|die|der|the|of|on|about|for|in|about|an|im)';
    const colourAfter = '(?:kontrolk\\w*|vystrah\\w*|bater\\w*|akumula\\w*|akku\\w*|batter\\w*|warn\\w*|lamp\\w*|light|symbol|netz|system|lade\\w*|dobijen\\w*|mi|sviti|blika|leuchtet|blinkt|is|je|ist|on|flashing|is|shown)';
    const near12v = colour => new RegExp('\\b(?:'+colour+') (?:'+colourBefore+' ){0,6}12v\\b|\\b12v (?:'+colourAfter+' ){0,6}(?:'+colour+')\\b');
    const red = near12v('cerven\\w*|red|rot(?:e|en|er|es|em)?');
    const amber = near12v('zlut\\w*|yellow|amber|gelb(?:e|en|er|es|em)?');
    const noRestart = /\b(?:po (?:vypnuti|zhasnuti)(?: (?:uz|motoru|pohonu|nejspis|mozna|zrejme|nevime|asi)){0,4} (?:nenastart\w*|nepujde (?:nastartovat|zapnout)|nemusi (?:jit )?(?:nastartovat|zapnout))|po vypnuti.{0,50}(?:znovu nespust\w*|nebude mozny (?:restart|start)|nemusi byt mozny (?:restart|start))|(?:may|might|will|could) (?:not|no longer) (?:start|restart|switch on)(?: again)? after (?:switching|turning|shutting) (?:it )?off|(?:may|might|will|could) (?:not|no longer) (?:start|restart)(?: again)? (?:if|after|when) (?:i|we|you) (?:switch|turn|shut) (?:it |the drive )?off|(?:won t|cannot|can t|can not) (?:start|restart)(?: again)? (?:(?:if|after|when) (?:i|we|you) (?:switch|turn|shut) (?:it |the drive )?off|after (?:switching|turning|shutting) (?:it )?off)|after (?:switching|turning|shutting) (?:it )?off.{0,45}(?:may|might|will|could) (?:not|no longer) (?:start|restart|switch on)|nach dem ausschalten.{0,52}(?:(?:nicht|kein\w*) (?:mehr )?(?:start\w*|einschalt\w*|neustart\w*|wiederstart\w*)|(?:neustart|start|wiederstart) (?:ist )?(?:nicht|eventuell nicht|moglicherweise nicht) moglich)|nach dem ausschalten.{0,45}springt.{0,30}nicht (?:mehr )?an|(?:kein\w*|nicht mehr) (?:neu|wieder)?start\w* nach dem ausschalten)\b/;
    const eligible = raw.split(/[.!?;\n]+/).map(x => fold(x).replace(/ß/g,'ss').replace(/\b12 ?volt\b/g,'12v')).flatMap(sentence => {
      if (study.test(sentence) || (explain.test(sentence) && !liveReport.test(sentence))) return [];
      // A new affirmative report may follow a denied or historical one. Do
      // not carry its negation or colour over the clause boundary.
      return sentence.split(/\b(?:ale|avsak|but|however|aber|jedoch|sondern)\b/).map(x=>x.trim()).filter(x=>!history.test(x) && !deny.test(x) && !keyBattery.test(x) && !otherSubject.test(x) && !unsureColour.test(x));
    });
    const report = eligible.find(x => red.test(x) && !amber.test(x)) ? 'red' :
      eligible.some(x => amber.test(x) && !red.test(x)) && eligible.some(x => noRestart.test(x)) ? 'amber' : '';
    if (!report) return;

    // A named, affirmative under-bonnet smoke report can be the second
    // clause, even when the ordinary 12 V warning is the first.
    const bonnetSmoke = {
      cs: /^(?:zpod kapoty (?:se kouri|se dymi)|(?:kouri|dymi) se zpod kapoty)$/,
      en: /^smoke (?:(?:is )?coming )?from under (?:the |my )?(?:bonnet|hood)$/,
      de: /^rauch unter der motorhaube$/
    };
    const lang = document.documentElement.lang.slice(0,2);
    const smokeReport = raw.split(/[,.!?;\n]+/).flatMap(sentence => {
      const phrase = fold(sentence);
      return study.test(phrase) || history.test(phrase) ? [] :
        phrase.split(/\b(?:a|ale|and|but|und|aber)\b/).map(x=>x.trim());
    }).some(clause => bonnetSmoke[lang]?.test(clause));
    if (smokeReport) {
      const fire = criticalDrivingWarning(shopText('kour zpod kapoty','smoke under the bonnet','rauch unter der motorhaube'),make).result;
      if (fire?.emergency) return fire;
    }
    // Present independent driving hazards keep their existing priority.
    const whole = normalizeCustomerQuery(fold(raw));
    const other = movingBrakeLoss(whole,make) || roadsideEmergency(whole,make) || criticalDrivingWarning(whole,make).result;
    if (other?.drivingAdvice || other?.emergency) return other;
    const message = report === 'red' ? shopText(
      'Bezpečně zastavte, dál nejeďte a volejte asistenční službu, i když se nápis STOP neukázal. Přečtěte celé hlášení a při vypnutí pohonu se řiďte pokynem vozu a jeho návodem. Výstraha 12V baterie neukazuje dojezd.',
      'Stop safely, do not continue driving and call roadside assistance, even if STOP is not displayed. Read the full warning and follow the vehicle’s message and handbook on switching off the drive system. A 12 V battery warning is not an indication of driving range.',
      'Sicher anhalten, nicht weiterfahren und die Pannenhilfe rufen, auch wenn kein STOP angezeigt wird. Die vollständige Meldung lesen und beim Ausschalten des Antriebs die Fahrzeugmeldung und das Bordbuch beachten. Die 12-V-Batteriewarnung gibt keine Auskunft über die Reichweite.'
    ) : shopText(
      'Pohon nevypínejte a znovu nezapínejte jen na zkoušku: podle hlášení by už nemusel jít spustit. Pokud jedete, bezpečně zastavte, přečtěte celé hlášení a řiďte se návodem vozu. Při nejasnostech volejte asistenční službu. Výstraha 12V baterie neukazuje dojezd trakční baterie.',
      'Do not switch the drive system off and on just to test it: the message says it may not restart. If you are driving, stop safely, read the full message and follow the handbook. If you are unsure, call roadside assistance. This 12 V warning does not indicate the range of the traction battery.',
      'Den Antrieb nicht zur Probe aus- und wieder einschalten: Laut Meldung lässt er sich danach möglicherweise nicht mehr starten. Wenn Sie fahren, sicher anhalten, die vollständige Meldung lesen und das Bordbuch beachten. Bei Unklarheit die Pannenhilfe rufen. Die 12-V-Warnung gibt keine Auskunft über die Reichweite der Antriebsbatterie.'
    );
    return {...guideTurn(make,'slaba-12v-baterie/#article-now',shopText('Hlášení 12V baterie','12 V battery warning','12-V-Batteriewarnung'),message),drivingAdvice:true};
  }

  function voltageWarning(q, make) {
    if (!czech || !/\b48 ?v\b/.test(q) || !/\b(?:hlasi|hlaseni|zavad\w*|poruch\w*|chyb\w*|vystrah\w*|stop|sviti|nejede|ztrat\w* vykon)\b/.test(q) ||
        /\b(?:nehlasi|bez zavad\w*|bez poruch\w*)\b/.test(q)) return;
    const stop = /\b(?:stop|bezpecne zastav\w*|okamzite zastav\w*)\b/.test(q.replace(/\bstart stop\b/g,' ')) &&
      !/\b(?:bez pokynu stop|bez hlasky stop|nepise stop|nehlasi stop|zadn\w* stop|nesviti stop)\b/.test(q);
    const noDrive = /\b(?:pise nevyjizdet|nevyjizdejte|nezahajujte jizdu|nezahajovat jizdu)\b/.test(q);
    const link={title:'Porucha sítě 48 V u mild hybridu',href:guideHref('../rady-pro-ridice/porucha-48v-site/#article-now',make),description:ui.guide};
    const message = stop ? 'Bezpečně zastavte a dál nejeďte. Řiďte se pokynem na displeji a zavolejte asistenci.' :
      noDrive ? 'Nevyjíždějte. Řiďte se pokynem na displeji a domluvte odbornou pomoc.' :
      'Opište přesné hlášení a případné další výstrahy. Pokud vůz vyzývá k zastavení nebo výkon nestačí k bezpečné jízdě, bezpečně zastavte a volejte asistenci. Z označení 48 V nelze určit, který díl je vadný.';
    return {label:'Hlášení o síti 48 V',result:{...answer(message,link),noIntake:true,noTopicAI:true,drivingAdvice:stop||noDrive}};
  }

  function curatedServiceQuestion(q, make) {
    if (!czech) return;
    // A planned tyre change is not a steering symptom after a tyre change.
    const tyreTask = /^(?:(?:dobry den|prosim|potrebuji|potrebuju|chci|chtel bych|chtela bych|kde|muzu|mohu|mate|prodavate|delate|nabizite|u vas|si|nechat) )*(?:(?:prezuti|prezouvani)(?: (?:na )?(?:(?:letni|zimni|celorocni|nove) )?(?:pneu(?:matiky)?|gumy|kol|kola))?|(?:(?:koupit|vymenit|vymena|prodej) )?(?:(?:nove|letni|zimni|celorocni|stare) )?(?:pneu(?:matiky)?|gumy)|pneuservis)(?: (?:u vas|prosim))?$/;
    if (tyreTask.test(q) && !tyrePrefix.test(q) && !costWords.test(q)) {
      const old = /\bstare\b/.test(q);
      return {label:'Pneuservis',result:{...answer(old ?
        'Stáří pneumatik zjistíte z označení DOT. O výměně rozhoduje i stav bočnic a běhounu. Pokud si nejste jistí, stav pneumatik vám zkontrolujeme v pneuservisu.' :
        'Potřebujete přezout nebo vybrat nové pneumatiky? Na stránce pneuservisu najdete přezutí, nabídku pneumatik i kontakt.',
        serviceLink('prezuti-a-prodej-pneumatik-pro-vas-vuz'), section('pneuservis','Ceník pneuservisu')),noIntake:true,noTopicAI:true}};
    }
    const matchesOil = /\b(?:olej|oleje|olejovou normu|olejova norma|norma oleje)\b/.test(q) &&
      /\b(?:podle|dle|z|pomoci) vin(?:u|ka)?\b/.test(q) &&
      !/\b(?:prevodov\w*|dsg|s tronic|haldex|diferencial\w*|olejnick\w*|kontrolk\w*|tlak\w*|mazani|cerven\w*)\b/.test(q);
    let name, message, href;
    const guide = (slug,anchor='') => guideHref('../rady-pro-ridice/'+slug+'/'+anchor,make);
    const nearby = /\b(?:statenic\w*|cern\w* vul|velk\w* prilep\w*|horomeric\w*|praha 6|praha zapad|suchdol\w*|vokovic\w*|dejvic\w*|roztok\w*|unetic\w*|tuchomeric\w*|knezeves|knezevs\w*|uholick\w*|lichocev\w*|okor\w*)\b/;
    const activeIssue = /\b(?:nesviti|nebrzdi|nejede|nestartuje|nehod\w*|poruch\w*|zavad\w*|porouch\w*|kontrolk\w*|kour\w*|hori|smrd\w*|zhasl\w*|stop|stojim|odtah\w*|tlak pneumatik|pojistk\w*|cenik|cena|kolik (?:stoji|za)|roztok\w* do)\b/;
    if (nearby.test(q) && !activeIssue.test(q)) {
      const services = [
        [/\b(?:geometri\w*|sbihavost)\b/,'Geometrie vozidla','geometrie-vozidla'],
        [/\b(?:adas|kalibrac\w* (?:kamer\w*|radar\w*|asistent\w*)|kalibrac\w*)\b/,'Kalibrace jízdních asistentů','serizeni-kalibrace-jizdnich-asistentu'],
        [/\b(?:dsg|s tronic)\b/,'Servis DSG a S tronic','prevodovky-dsg-s-tronic'],
        [/\b(?:pneuservis\w*|prezut\w*|vyvaz\w* kol)\b/,'Pneuservis','prezuti-a-prodej-pneumatik-pro-vas-vuz'],
        [/\b(?:gvo|servis\w* (?:voz\w* |aut\w* )?v zaruce)\b/,'Servis vozů v záruce','servis-novych-vozu-v-zaruce-gvo'],
        [/\b(?:odis|diagnostik\w*)\b/,'Diagnostika ODIS','kompletni-diagnostika-vaseho-vozu'],
        [/\b(?:autoservis\w*|servis|opravn\w*)\b/,'Autoservis vozů Volkswagen Group','autoservis'],
      ];
      const chosen = services.find(([pattern])=>pattern.test(q));
      if (chosen) {
        const [,service,slug]=chosen;
        name=service+' ve Statenicích';
        return {label:name,result:{...answer('J&S SERVIS najdete na adrese Kralupská 90, 252 62 Statenice – Černý Vůl. Otevřete přímo hledanou službu nebo kontakt pro domluvu.',
          {title:name,href:'../'+slug+'/',description:ui.guide},
          {title:'Kontakt a příjezd do Statenic',href:'../kontakt/#adresa-provozovny',description:ui.guide}),noIntake:true,noTopicAI:true}};
      }
    }
    const roofBox = /\bstresn\w* box\w*\b/.test(q);
    const trailer = /\b(?:prives\w*|karavan\w*)\b/.test(q);
    const checkLoad = /\b(?:upevn\w*|zapoj\w*|pripevn\w*|naloz\w*|zkontrol\w*|pred cestou|pred jizdou)\b/.test(q);
    if (roofBox && trailer && checkLoad) {
      name='Střešní box a přívěs: dvě samostatné kontroly';
      return {label:name,result:{...answer('U boxu ověřte upevnění a povolené zatížení střechy. U přívěsu se podle návodu kontroluje zajištění spojení, připojení a funkce světel. Vyberte, co právě potřebujete zkontrolovat.',
        {title:'Upevnění střešního boxu',href:guide('nalozeni-auta-a-stresni-box','#article-upevneni-boxu'),description:ui.guide},
        {title:'Kontrola přívěsu před jízdou',href:guide('jizda-s-privesem-nebo-karavanem','#article-pred-jizdou'),description:ui.guide}),noIntake:true,noTopicAI:true}};
    }
    const drains = /\b(?:odtok\w*|kanalk\w*|odvodnen\w*)\b/.test(q);
    const roofDrain = /\b(?:panoram\w*|sibr\w*|stresn\w* okn\w*)\b/.test(q) &&
      !/\b(?:bez|nema(?:m)?) (?:panoram\w*|sibr\w*|stresn\w* okn\w*)\b/.test(q);
    const cowlDrain = /\b(?:torped\w*|pod sterac\w*|pod celnim sklem)\b/.test(q);
    const drainContext = drains || /\b(?:tece|zateka|zatika|voda|vodu|mokr\w*)\b/.test(q);
    const powerLoss = (/\b(?:vybit\w*|mrtv\w*|slab\w*)\b/.test(q) && /\b(?:12 ?v|bater\w*|akumulator\w*)\b/.test(q)) || /\bbez proudu\b/.test(q);
    const held = /\b(?:odbrzdit|odbrzdet|epb|parkovac\w* brzd\w*|rucn\w* brzd\w*|ruck\w*)\b/.test(q) &&
      /\b(?:nejde|nelze|nemuz\w*|zatazen\w*|drzi|zablokov\w*|odtah\w*|nepovoli)\b/.test(q) ||
      /\b(?:zustal\w* v p|(?:nejde|nelze|nemuz\w*) (?:vyra[dz]\w*|prerad\w*) z p|(?:volic\w*|prevodovk\w*|automat\w*) v p)\b/.test(q);
    const otherBattery = /\b(?:48 ?v|trakcn\w* bater\w*|vysokonapet\w*)\b/.test(q) && !/\b12 ?v\b/.test(q);
    if (powerLoss && held && !otherBattery && !/\b(?:bater\w* v klic\w*|bater\w* (?:neni|nebyla) vybit\w*|ruck\w* nedrzi|brzd\w* nedrzi)\b/.test(q)) {
      name='Vybitá 12V baterie a zablokovaný vůz';
      message='Pokud to lze bezpečně, zajistěte vůz proti pohybu. Nepřemáhejte volič ani brzdu a netahejte vůz na laně. Asistenci řekněte, co je zablokované, zda svítí displej a jestli vůz stojí ve svahu nebo v nízké garáži. Způsob napájení a naložení musí odpovídat návodu konkrétního vozu.';
      href=guideHref('../rady-pro-ridice/odtah-nepojizdneho-vozu/#article-locked-tow-12v',make);
    } else if (!otherBattery &&
        !/\b(?:klic\w*|ovladac\w*|telefon\w*|mobil\w*|notebook\w*|aktivn\w* nabijeni|nevybij\w*|neni vybit\w*)\b/.test(q) &&
        (/\bklidov\w* odber\w*\b/.test(q) ||
        /\b(?:bater\w*|autobater\w*|akumulator\w*|12 ?v)\b/.test(q) &&
        /\b(?:pres noc|pres vikend|do rana|kazd\w* rano|po dvou dnech|po par dnech|po stani|po zamceni|po odstaveni)\b/.test(q) &&
        /\b(?:vybij\w*|vybit\w*|mrtv\w*|bez proudu)\b/.test(q))) {
      name='Vybíjení 12V baterie při stání';
      message='Po jak dlouhém stání je baterie vybitá a opakuje se to i po nabití? Servis nejdřív ověří stav baterie a dobíjení. Klidový odběr se měří až po uspání elektroniky podle konkrétního vozu. Samotné vybití neprokazuje vadnou baterii.';
      href=guideHref('../rady-pro-ridice/slaba-12v-baterie/#article-overnight-12v',make);
    } else if (/\bnehod\w*\b/.test(q) && /\b(?:v zahranici|mimo cr)\b/.test(q) &&
        /\b(?:jak|postup\w*|co delat|co ted)\b/.test(q) && !/\b(?:pojistk\w*|cena|cenik)\b/.test(q)) {
      name='Nehoda v zahraničí: první kroky';
      message='Nejdřív se dostaňte mimo nebezpečí. Při zranění nebo bezprostředním ohrožení volejte v EU 112. Jste-li v bezpečí, kontaktujte asistenční službu pojišťovny a řiďte se místními pravidly pro přivolání policie.';
      href=guide('dopravni-nehoda-v-zahranici','#article-now');
    } else if (/\bg12 ?evo\b/.test(q) && /\bg13\b/.test(q) &&
        /\b(?:dolit|doliv\w*|smich\w*|mich\w*|kombin\w*)\b/.test(q)) {
      name='Dolití G12evo do G13: nejdřív ověřit specifikaci';
      message='Neřiďte se barvou ani samotným označením na nádržce. Zda smíte použít G12evo do stávající náplně G13, ověřte podle návodu výrobce pro konkrétní motor a vůz. Horkou nádržku neotvírejte; při přehřívání nebo výzvě STOP bezpečně zastavte.';
      href=guide('chladici-kapaliny');
    } else if (/\b(?:android auto|apple carplay|carplay)\b/.test(q) &&
        /\b(?:nepripoj\w*|nespoji|odpoj\w*|vypadav\w*)\b/.test(q) &&
        !/\b(?:cena|aktivac\w*|aktivov\w*)\b/.test(q)) {
      name='Telefon se nepřipojí k Android Auto nebo CarPlay';
      message='Fungovalo připojení dřív? Napište, zda používáte kabel, nebo bezdrátové připojení. U kabelu po zaparkování vyzkoušejte datový kabel a port určený pro telefon. To, že se telefon nabíjí, ještě neznamená, že port a kabel přenášejí data.';
      href=guide('aktivace-android-auto-apple-carplay','#article-section-5-title');
    } else if (/\bkeyless\b/.test(q) && /\b(?:neodemk\w*|nereaguj\w*)\b/.test(q)) {
      name='Keyless nereaguje na kliku';
      message='Nereaguje jen jedna klika, nebo všechny? Ověřte, zda auto odemknete tlačítkem na klíči nebo náhradním klíčem. Popište rozdíl servisu; z jedné zkoušky nelze určit, zda je problém v klíči, klice nebo v autě.';
      href=guide('keyless-nereaguje-na-kliku');
    } else if (/\bparkovac\w* senzor\w*\b/.test(q) &&
        /\b(?:pipa\w*|hlasi|ukaz\w*)\b/.test(q) && /\b(?:naprazdno|bez prekazk\w*|nic tam neni|plas\w*)\b/.test(q)) {
      name='Parkovací senzory hlásí překážku naprázdno';
      message='Před pohybem auta zkontrolujte okolí přímo, ne jen podle senzorů. U odstaveného vozu si všimněte nečistot nebo námrazy na senzorech a toho, zda hlásí stále stejné místo. Napište, zda to začalo po mytí, opravě nárazníku nebo připojení nosiče.';
      href=guide('infotainment-nefunguje-spravne','#article-parking-sensors-warning');
    } else if (/\b(?:prvni jizd\w*|zabeh\w*|zajizd\w*)\b/.test(q) &&
        /\b(?:po vymene|nov\w*|vymenili)\b/.test(q) && /\bdestic\w*\b/.test(q)) {
      name='První jízda po výměně brzdových destiček';
      message='Řiďte se pokyny servisu k záběhu konkrétních dílů. Jeďte opatrně a držte větší odstup. Pokud brzdy výrazně zeslábnou, pedál se propadá nebo svítí červená výstraha brzd, bezpečně zastavte a dál nejeďte.';
      href=guide('brzdy-hluci-nebo-vibruji','#article-new-brake-pads');
    } else if ((/\bstart stop\b/.test(q) || /^(?:po zastaveni )?na krizovatce se (?:mi )?motor (?:znovu |znova )?(?:nerozbehl|nenastartoval|nenaskocil)$/.test(q)) && /\b(?:nenaskoc\w*|nenastart\w*|nerozbeh\w*|nestartuje)\b/.test(q)) {
      name=q.includes('start stop') ? 'Motor po Start-Stopu znovu nenastartoval' : 'Motor se po zastavení znovu nerozběhl';
      message='Zajistěte vůz proti pohybu. Pokud displej vyzývá k ručnímu startu, řiďte se výzvou a návodem k vozu. Když se start nepodaří, neopakujte dlouhé pokusy a volejte asistenci. Pokud vůz přímo ohrožuje provoz, volejte 112.';
      href=guide('auto-nestartuje','#article-start-stop-no-restart');
    } else if (/\bpotkavac\w* svetl\w*\b/.test(q) && /\b(?:nesviti|zhasl\w*|nefunguj\w*)\b/.test(q) && !/\b(?:cena|cenik)\b/.test(q)) {
      name='Nesvítí potkávací světla';
      message='Bez potřebného osvětlení nejeďte. Pokud kvůli poruše nevidíte nebo nejste dobře vidět, za jízdy bezpečně zastavte; ze stání nevyjíždějte. Dálková ani mlhová světla nepoužívejte k dojezdu s poruchou.';
      href=guide('nesviti-potkavaci-svetla','#article-now');
    } else if (/\b(?:jakou|kterou|jaka|ktera)\b/.test(q) && /\bpojistk\w*\b/.test(q) && /\b(?:vymen\w*|pouzi\w*|dat)\b/.test(q)) {
      name='Jak vybrat správnou pojistku';
      message='Podle návodu pro konkrétní vůz a výbavu najděte správnou pozici a hodnotu pojistky. Nedávejte silnější pojistku ani ji nepřemosťujte. Pokud nová pojistka znovu selže nebo vidíte roztavený plast, dál ji neměňte a nechte závadu prověřit.';
      href=guide('pojistky');
    } else if (/^(?:co je|co znamena|jak (?:reagovat|se zachovat) pri|jak zvladnout) aquaplaning(?:u)?(?: a co delat)?$/.test(q)) {
      name='Aquaplaning: co dělat';
      message='Při aquaplaningu pneumatiky na vodě ztratí kontakt s vozovkou. Držte volant oběma rukama, zvolna uberte plyn a nezatáčejte prudce. Pokud nehrozí bezprostřední srážka, nebrzděte, dokud řízení nezačne znovu reagovat. Pak plynule zpomalte.';
      href=guide('aquaplaning','#article-now');
    } else if (/\bmyc\w*\b/.test(q) && /\b(?:dsg|s tronic|automat\w*)\b/.test(q) &&
        /\b(?:jak|zarad\w*|volic\w*|neutral|dopravnik\w*|auto hold)\b/.test(q)) {
      name='DSG v myčce: stání, nebo dopravník?';
      message='Nejdřív se zeptejte, jestli vůz stojí, nebo ho veze dopravník. U dopravníku si před vjezdem v návodu ověřte, jak zachovat volné odvalování a jak nastavit Auto Hold a parkovací brzdu. Samotné N nemusí u všech vozů stačit.';
      href=guide('auto-v-mycce','#article-volne-odvalovani');
    } else if (/\bstk\b/.test(q) && /\b(?:neprose\w*|nepros\w*|neuspesn\w*)\b/.test(q) &&
        !/\b(?:termin|cena|cenik)\b/.test(q)) {
      name='Vůz neprošel STK: začněte protokolem';
      message='Podívejte se, zda je v protokolu vážná závada B, nebo nebezpečná závada C. Se závadou C neodjíždějte, zajistěte odtah. U závady B začněte domluvou opravy a opakované prohlídky; z protokolu ověřte termín, a pokud je jízda nebezpečná, využijte odtah.';
      href=guide('co-delat-po-neuspesne-stk','#article-now');
    } else if (/\b(?:kdy|interval\w*)\b/.test(q) && /\b(?:prohlidk\w*|servis\w*)\b/.test(q) &&
        /\benyaq\w*\b/.test(q) && /\b(?:phev|plug in)\b/.test(q) && !/\b(?:cena|cenik)\b/.test(q)) {
      name='Servisní prohlídka elektromobilu a plug-in hybridu';
      message='Enyaq je elektromobil; plug-in hybrid má navíc spalovací motor a jiný rozsah údržby. Uveďte přesný model, ročník a poslední servis. Termín a úkony ověříme podle servisního plánu konkrétního vozu, nikoli podle jednoho společného intervalu.';
      href=guide('servisni-intervaly');
    } else if (/^(?:(?:mam|je to) )?(?:(?:suche|mokre)|(?:mokre|suche) nebo (?:suche|mokre)) dsg$/.test(q)) {
      name='Jak rozlišit suché a mokré DSG';
      message='Rozhoduje konkrétní typ převodovky, ne počet stupňů. Napište kód převodovky, pokud ho znáte, případně model, ročník a motor. Podle provedení se ověřuje i servisní plán a náplně.';
      href=guide('udrzba-dsg-s-tronic','#article-dsg-families');
    } else if (/\b(?:nejde|nelze|nemuz\w*)\b/.test(q) && /\b(?:otevr\w*|odjist\w*|povol\w*)\b/.test(q) &&
        /\b(?:vick\w*|dvirk\w*) (?:palivov\w* )?nadrz\w*\b/.test(q)) {
      name='Nejdou otevřít dvířka nebo odšroubovat víčko nádrže';
      message='Nejdou otevřít vnější dvířka, nebo po jejich otevření nejde odšroubovat víčko? Nic nepáčte ani nepovolujte silou. U dvířek nejprve ověřte, že je vůz odemčený. Nouzové otevření se liší podle modelu; hledejte postup v návodu.';
      href=guide('dvirka-palivove-nadrze-nejdou-otevrit','#article-now');
    } else if (/\b(?:muzu|mohu|lze|jak)\b/.test(q) && /\b(?:pozadat|zadat|zadost|ziskat|dostat)\b/.test(q) && /\bkulanc\w*\b/.test(q)) {
      name='Jak požádat o kulanci';
      message='O kulanci můžete požádat, ale její přiznání není automatické. Připravte servisní historii, doklady o údržbě a popis závady. Podmínky a rozhodnutí si ověřte u zastoupení značky nebo autorizovaného servisu.';
      href=guide('zaruka-mobilita-kulance','#article-observe');
    } else if (/\b(?:kdy|interval\w*)\b/.test(q) && /\b(?:vymen\w*|menit)\b/.test(q) &&
        /\bbrzdov\w* kapalin\w*\b/.test(q) && !/\b(?:unik\w*|propad\w*|cerven\w*|cena|cenik)\b/.test(q)) {
      name='Kdy vyměnit brzdovou kapalinu';
      message='Podívejte se na datum poslední výměny v servisní historii. První výměna a další výměny mohou mít odlišné termíny; řiďte se plánem pro konkrétní vůz. Dolití kapaliny není výměna.';
      href=guide('brzdova-kapalina','#article-fluid-replacement');
    } else if (/^(?:(?:sviti|rozsvitila se) (?:mi )?(?:kontrolka )?(?:tlak|tlaku) (?:pneumatik|v pneumatikach)|kontrolka tlaku pneumatik (?:mi )?sviti)$/.test(q)) {
      name='Svítí kontrolka tlaku pneumatik';
      message='Bezpečně zastavte a zkontrolujte tlak a stav pneumatik. S poškozenou nebo zjevně splasklou pneumatikou ani při dalším úniku tlaku dál nejeďte. Řiďte se přesným hlášením vozu; pouhý reset upozornění nenahradí kontrolu.';
      href=guide('tlak-pneumatik','#article-now');
    } else if (/\bzelv\w*\b/.test(q) &&
        /\b(?:sviti|rozsvit\w*|ukaz\w*|hlasi|kontrolk\w*|symbol\w*|ikon\w*)\b/.test(q) &&
        !/\b(?:nesviti|neukaz\w*|hrack\w*|zvire|zvirat\w*)\b/.test(q)) {
      name='Symbol želvy: omezený výkon elektromobilu';
      message='Opište přesné hlášení a doplňte stav nabití a okolnosti, kdy se želva objevila. Symbol sám nedokazuje závadu trakční baterie. Pokud vůz vyzývá k zastavení nebo výkon nestačí k bezpečné jízdě, bezpečně zastavte a zavolejte asistenci.';
      href=guideHref('../rady-pro-ridice/elektromobil-omezil-vykon/#article-now',make);
    } else if (/\b(?:prohlidk\w*|kontrol\w*|checklist)\b/.test(q) &&
        /\b(?:pred koup[iy]|predkupn\w*)\b/.test(q) &&
        !/\b(?:cena|cenik|kolik (?:stoji|za)|objedn\w*|term[iy]n\w*)\b/.test(q)) {
      if (/\b(?:odis|diagnostik\w*|najezd\w*|kilometr\w*)\b/.test(q) && !/\bchecklist\b/.test(q)) {
        name='Předkupní prohlídka: co ukáže ODIS a co zvedák';
        message='Diagnostika sama nepotvrdí skutečný nájezd ani dobrý mechanický stav. Dostupné údaje porovnejte s datovanými fakturami, protokoly z kontrol a fyzickou prohlídkou.';
        href=guideHref('../rady-pro-ridice/kontrola-ojetiny-pred-koupi/#article-prepurchase-odis',make);
      } else {
        name='Checklist pro prohlídku ojetiny před koupí';
        message='Otevřete kontrolní seznam pro prohlídku ojetiny. Co na místě nelze ověřit, označte zvlášť. Checklist nenahrazuje nezávislou prohlídku a neříká, zda je vůz bezpečný.';
        href=guideHref('../rady-pro-ridice/kontrola-ojetiny-pred-koupi/#kontrola-ojetiny-checklist',make);
      }
    } else if (/\b(?:ea888|2 0 (?:tsi|tfsi))\b/.test(q) &&
        /\b(?:chladic\w* kapalin\w*|antifreez\w*|chladiv\w*|pump\w*|termostat\w*)\b/.test(q) &&
        /\b(?:ubyv\w*|unik\w*|tece|netesn\w*|mizi|ztrac\w*|mokro)\b/.test(q) &&
        !/\b(?:neubyv\w*|neunika|netece|bez uniku|klimatizac\w*|tepelne cerpadlo)\b/.test(q)) {
      name='Únik chladicí kapaliny u motoru EA888';
      message='Klesá hladina za studena nebo jsou vidět stopy kapaliny? Stopy u čerpadla a termostatu mohou mít společný původ. Servis podle motoru ověří těsnost a místo úniku, než navrhne výměnu. Horkou nádržku neotvírejte.';
      href=guideHref('../rady-pro-ridice/ubyva-chladici-kapalina/#article-ea888-coolant-leak',make);
    } else if (/\b(?:pcv|odvetran\w* klikov\w* skrin\w*|odlucov\w* oleje)\b/.test(q) &&
        /\b(?:podtlak\w*|pretlak\w*|vick\w* oleje|spotreb\w* oleje|bere olej|zere olej)\b/.test(q) &&
        !/\b(?:cena|cenik|kolik (?:stoji|za)|objedn\w*)\b/.test(q)) {
      name='Odvětrání klikové skříně (PCV)';
      message='Samotný odpor při otevření víčka oleje ani spotřeba oleje nepotvrzují vadné PCV. Servis podle kódu motoru ověří provedení odvětrání a tlak podle předepsaného postupu; při úbytku oleje prověří i další možné cesty.';
      href=guideHref('../rady-pro-ridice/motor-spotrebovava-olej/#practice-pcv',make);
    } else if ((/^(?:(?:chyba|kod) )?p0401(?: ?00)?$/.test(q) ||
        /\b(?:cist\w*|vycist\w*|dekarboniz\w*|zanesen\w*|ucpan\w*|demontaz\w*)\b/.test(q) &&
        (/\begr\b/.test(q) || /\b(?:tdi|ea288|diesel\w*)\b/.test(q) && /\b(?:sani|saci\w*)\b/.test(q))) &&
        !/\b(?:cenik|cena|kolik (?:stoji|za)|objedn\w*|vstrik\w*|vyrazen\w*|zaslep\w*|deaktiv\w*)\b/.test(q)) {
      name='Sání a EGR u TDI: čištění nebo demontáž';
      message='P0401 znamená nedostatečný průtok EGR, ne potvrzenou závadu ventilu. Nejdřív se ověří, co omezuje průtok. Při silných nánosech nebo neprůchodnosti může být potřeba demontáž. Regenerace DPF sání ani EGR nevyčistí.';
      href=guideHref('../rady-pro-ridice/auto-ztraci-vykon/#article-tdi-egr-cleaning',make);
    } else if ((/\b(?:fazov\w* posun|odchylk\w* vack\w*|adaptac\w* vack\w*|vytahan\w* retez\w*|vytaz\w* rozvodov\w* retez\w*|rozta\w* retez\w*)\b/.test(q) ||
        /\b(?:zmer\w*|meric\w*|mereni|diagnostik\w*|odis)\b/.test(q) && /\b(?:rozvodov\w* retez\w*|retez\w* rozvod\w*)\b/.test(q)) &&
        !/\b(?:cenik|kolik (?:stoji|za)|objedn\w*|nerozvodov\w*|neresim)\b/.test(q)) {
      name='Kontrola rozvodového řetězu a fázového posunu';
      message='Hodnota fázového posunu v ODIS není přímým měřením délky řetězu. Posuzuje se podle kódu motoru a podmínek měření, případně se ověří mechanické časování. Napište kód motoru a přesné znění výpisu; samotný P0016 neprokazuje vytahaný řetěz.';
      href=guideHref('../rady-pro-ridice/kdy-menit-rozvody/#article-chain-phase',make);
    } else if (drainContext && roofDrain !== cowlDrain &&
        !/\b(?:nezateka|nezatika|netece|bez vody|bez zat[eiy]kani|nejsou ucpan\w*|neni ucpan\w*|ostrikovac\w*|chladici kapalin\w*)\b/.test(q) &&
        !/\b(?:jde spatne zavrit|drhne|vrze|cenik|kolik stoj[iy])\b/.test(q)) {
      name=roofDrain?'Odtoky panoramatické střechy':'Odtoky pod stěrači';
      message=roofDrain?'Po dešti si všimněte, zda se první mokrá stopa objevila na stropnici, u sloupku nebo až u nohou. Samotná vlhkost nepotvrzuje ucpaný odtok. Odtoky neprofukujte ani nečistěte drátem.':'Po dešti si všimněte, zda stojí voda pod stěrači nebo zda je mokro i vpředu u nohou. Odstraňte jen volné a snadno dostupné listí, bez demontáže krytu. Vlhkost může mít více příčin.';
      href=roofDrain && /\bstropnic\w*\b/.test(q)
        ? guideHref('../rady-pro-ridice/mokra-stropnice-odtoky-panoramatu-a-torpeda/#article-now',make)
        : guideHref('../rady-pro-ridice/voda-v-interieru-a-elektricke-zavady/'+(roofDrain?'#article-sunroof-drains':'#article-water-from-windscreen-cowl'),make);
    } else if ((/\bclimatronic\b/.test(q) || /\b(?:pod palubk\w*|za palubk\w*|za palubni desk\w*)\b/.test(q) && /\b(?:topen\w*|teplot\w*|klimatizac\w*|recirkulac\w*|klapk\w*)\b/.test(q)) &&
        /\b(?:cvak\w*|klap\w*|lup\w*)\b/.test(q) && !/\b(?:necvaka|nic necvaka|zadn\w* cvak\w*)\b/.test(q)) {
      name='Cvakání Climatronicu pod palubkou';
      message='Ozve se cvakání při změně teploty, směru proudění nebo recirkulace? Napište, odkud jde a jestli některý výdech fouká výrazně jinak. Samotné cvakání nepotvrzuje vadný servomotor.';
      href=guideHref('../rady-pro-ridice/auto-netopi-ventilator-fouka/#article-climatronic-clicking',make);
    } else if (/\b(?:jedna strana|strana ridice|strana spolujezdce|druha strana|jedne strane)\b/.test(q) &&
        /\b(?:topi|netopi|topen\w*)\b/.test(q) && /\b(?:netopi|chlad\w*|studen\w*|tepl\w*)\b/.test(q) &&
        !/\b(?:vyhriv\w* sedad\w*|sedad\w*|nezavisl\w* topen\w*|webasto)\b/.test(q)) {
      name='Topení funguje jen na jedné straně';
      message='Na bezpečném místě nastavte na obou stranách stejnou teplotu a porovnejte teplotu i sílu proudění z odpovídajících výdechů. Pokud rozdíl zůstává, může souviset s regulací klapek nebo s průtokem výměníkem. Bez kontroly se příčina určit nedá.';
      href=guideHref('../rady-pro-ridice/auto-netopi-ventilator-fouka/#article-heating-one-side',make);
    } else if (/\b(?:jen|pouze|jenom) (?:liche|sude)(?: rychlosti| stupne| kvalty)?\b/.test(q) &&
        (/\b(?:dsg|s tronic|prevodovk\w*|radi|zaradi|zpateck\w*)\b/.test(q) || /^(?:jen|pouze|jenom) (?:liche|sude) (?:rychlosti|stupne|kvalty)$/.test(q)) &&
        !/\b(?:neplati|neni pravda|neradi jen|neradi pouze|nejen)\b/.test(q)) {
      name='DSG řadí jen liché nebo sudé stupně';
      message='Omezení na jednu skupinu stupňů může znamenat nouzový režim. Samotný projev neurčuje vadný díl ani to, zda bude dostupná zpátečka. Nezkoušejte další stupně zkušební jízdou. Pokud vypadává pohon, chybí zpátečka nebo displej nařizuje zastavit, bezpečně odstavte vůz a domluvte postup s asistencí.';
      href=guideHref('../rady-pro-ridice/prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/#article-odd-even-gears',make);
    } else if ((/\b(?:rezim(?:u|em)? (?:dvou|2) valc\w*|(?:dva|2) aktivni valc\w*|(?:vypin\w*|odpoj\w*|deaktiv\w*) (?:dvou |2 )?valc\w*)\b/.test(q) ||
        /\b(?:act|actplus|cod)\b/.test(q) && /\b(?:tsi|tfsi|etsi|valc\w*|motor\w*)\b/.test(q)) && !faultCodes(q).length &&
        !/\b(?:cena|kolik|oprav\w*|vymen\w*)\b/.test(q)) {
      name='ACT: režim dvou aktivních válců';
      message='U motoru vybaveného ACT může být zobrazení dvou aktivních válců při nízké zátěži běžné. Označení 1.5 TSI ani eHybrid samo nepotvrzuje výbavu ACT; ověřte konkrétní provedení a návod. Trvalé cukání nebo výstrahu motoru nepovažujte za běžné vypínání válců.';
      href=guideHref('../rady-pro-ridice/auto-pri-rozjezdu-cuka/#article-act-cylinder-mode',make);
    } else if (/\bemergency ?assist\b/.test(q) &&
        /\b(?:hlasi|hlaseni|chyb\w*|zavad\w*|nefunguje|nedostupn\w*)\b/.test(q) &&
        !/\b(?:cena|kolik|kalibr\w*|nehlasi|bez zavad\w*)\b/.test(q)) {
      name='Emergency Assist hlásí závadu';
      message='Emergency Assist není totéž co Front Assist ani Travel Assist. Nespoléhejte na nedostupnou funkci. Pokud vás vůz vyzve k převzetí řízení, převezměte ho ihned. Po bezpečném odstavení zaznamenejte přesné hlášení i případnou samostatnou výstrahu Travel Assist.';
      href=guideHref('../rady-pro-ridice/acc-front-assist-nedostupny/#article-travel-assist',make);
    } else if (/\b(?:tsi|tfsi)\b/.test(q) && /\b(?:karbon\w*|dekarboniz\w*|zanesen\w*)\b/.test(q) &&
        /\b(?:san[im]|sac\w*|ventil\w*|poznam|rozpozn\w*)\b/.test(q) && !faultCodes(q).length &&
        !/\b(?:cena|kolik|objedn\w*|zavolat)\b/.test(q)) {
      name='Karbon na sacích ventilech TSI a TFSI';
      message='Nepravidelný chod ani pokles výkonu sám o sobě neprokáže karbon v sání. Než doporučíme čištění, ověříme provedení motoru a zda jsou úsady skutečně přítomné. Napište, kdy se projev ozývá nebo objevuje, a co hlásí displej.';
      href=guideHref('../rady-pro-ridice/karbonovani-motoru-tsi/'+(/\b(?:orech\w*|walnut|trysk\w*)\b/.test(q) ? '#article-cold-start-deposits' : ''),make);
    } else if (/\btdi\b/.test(q) && /\bvstrik(?:ovac)?\w*\b/.test(q) &&
        /\b(?:vynechav\w*|nejedn\w* chod|nepravideln\w* chod|kuck\w*|jede na tri)\b/.test(q) && !faultCodes(q).length &&
        !/\b(?:cena|kolik|dekarboniz\w*|cist\w*|nevynechav\w*)\b/.test(q)) {
      name='Vynechávání TDI a podezření na vstřikovač';
      message='Vynechávání ani jedna odlišná korekce dávky nepotvrdí vadný vstřikovač. Pro kontrolu pomůže celý výpis, podmínky, za kterých motor vynechává, a případné naměřené hodnoty všech válců.';
      href=guideHref('../rady-pro-ridice/auto-ztraci-vykon/#practice-rail-injectors',make);
    } else if (/\b(?:hladin\w* (?:motorov\w* )?olej\w*|olej\w* (?:mi )?(?:pribyva|stoupa|roste))\b/.test(q) &&
        /\b(?:stoupa|vzrostl\w*|roste|pribyva|zvysuj\w*)\b/.test(q) &&
        !/\b(?:tlak oleje|mazani|cerven\w*|hladina nestoupa|hladina neroste|hladina klesa|nepribyva)\b/.test(q)) {
      name='Hladina motorového oleje stoupá';
      message='Další olej nedoplňujte a kontaktujte servis bez odkladu. Pokud hladina roste bez dolévání a olej je cítit palivem, může jít o ředění palivem, ne automaticky o závadu DPF. Nezkoušejte to řešit jízdou na vypálení filtru ani vlastní nucenou regenerací. Sdělte, kdy se olej naposledy měnil nebo doléval.';
      href=guideHref('../rady-pro-ridice/oleje/#article-rising-oil',make);
    } else if (/\b(?:sos|e ?call|nouzov\w* volan\w*)\b/.test(q) &&
        /\b(?:cerven\w*|poruch\w*|zavad\w*|nefunguje|nedostupn\w*|chyb\w*)\b/.test(q) &&
        !/\b(?:nesviti|neblika|bez poruch\w*|bez chyb\w*|nehlasi)\b/.test(q)) {
      name='Červené SOS nebo porucha eCall';
      message='Nespoléhejte na vestavěné nouzové volání a domluvte kontrolu. Pokud jste právě v nouzi, volejte 112 z telefonu. Tísňovou linku nepoužívejte k testování tlačítka. Samotná kontrolka neukazuje, která součást má závadu.';
      const backupPower = /\b(?:zalozn\w* (?:bater\w*|akumulator\w*|zdroj\w*)|ocu|conbox)\b/.test(q);
      href=guideHref('../rady-pro-ridice/cervena-kontrolka-ecall/'+(backupPower ? '#article-ecall-ocu-backup' : '#article-now'),make);
    } else if (/\b(?:acc|front ?assist)\b/.test(q) &&
        /\b(?:v zime|snih|snehu|snezen\w*|namraz\w*|ledov\w*|vyhriv\w* krytu)\b/.test(q) &&
        !/\b(?:cena|kolik|objedn\w*|zabrzd\w*|brzdi samo|ghost braking)\b/.test(q)) {
      name='ACC a Front Assist v zimě: omezený výhled radaru';
      message='Nespoléhejte na automatické brzdění ani tempomat. Po bezpečném zastavení očistěte oblast snímače podle návodu. Pokud se hlášení vrací na čistém voze nebo za sucha, nechte jej prověřit; výhřev není u každého provedení.';
      href=guide('acc-front-assist-nedostupny','#article-winter-radar');
    } else if (/\b(?:audi|quattro)\b/.test(q) &&
        /\b(?:torsen|diferencial\w*|rozvodovk\w*|pln\w* rejd\w*)\b/.test(q) &&
        /\b(?:unik\w*|olej\w*|drhn\w*|vibr\w*|torsen)\b/.test(q) &&
        !/\b(?:cena|kolik|objedn\w*|tlak oleje|mazani motoru|siln\w* vibrac\w*|nejede|ztrat\w* pohon)\b/.test(q)) {
      name='Audi quattro: únik oleje a vibrace při zatáčení';
      message='Označení quattro samo neurčuje konstrukci ani předpis oleje. Servis podle VIN a označení agregátu určí provedení, ověří místo úniku a při drhnutí zkontroluje i pneumatiky.';
      href=guide('udrzba-pohonu-4x4','#article-audi-quattro-differentials');
    } else if (/\bfront ?assist\b/.test(q) &&
        /\b(?:hlasi|hlasen\w*|chyb\w*|zavad\w*|vypad\w*|nefunguje|nedostupn\w*)\b/.test(q) &&
        !/\b(?:cena|kolik|kalibr\w*|objedn\w*|radeji vypnout|bez chyby|neni chyba|nehlasi)\b/.test(q)) {
      name='Front Assist hlásí závadu';
      message='Nespoléhejte na automatické varování ani brzdění. Opište přesné hlášení a uveďte, zda se objevilo za deště či sněžení, nebo přetrvává. Samotné hlášení neznamená, že je vadný radar nebo že stačí kalibrace.';
      href=guideHref('../rady-pro-ridice/acc-front-assist-nedostupny/',make);
    } else if (/\b(?:svetlomet\w*|predn\w* svetl\w*)\b/.test(q) &&
        /\b(?:stoji voda|voda stoji|je v nem voda|voda (?:ve|v)|plne? vody|vod[au] uvnitr|kapky vody|stoji tam voda)\b/.test(q) &&
        !/\b(?:neni (?:v nem )?voda|voda (?:v nem )?neni|bez vody|jen se mlzi|se jen mlzi|jen lehce zamlz\w*)\b/.test(q)) {
      name='Voda uvnitř světlometu';
      message='Stojící voda není totéž co lehké přechodné zamlžení. Domluvte co nejdřív kontrolu světlometu. Pokud nesvítí potřebná světla, nevyjíždějte; pokud už jedete a nemáte potřebné osvětlení, bezpečně zastavte.';
      href=guideHref('../rady-pro-ridice/svetlomet-se-mlzi-zevnitr/#article-action',make);
    } else if (/\bquattro\b/.test(q) && /\b(?:olej\w*|napln\w*)\b/.test(q) &&
        /\b(?:jaky|jakou|ktery|kterou|meni|menit|vymen\w*|servis)\b/.test(q) &&
        !/\b(?:motorov\w* olej|olej (?:v|do) motoru|motoru|kolik stoji|cena|unik\w*|tece)\b/.test(q)) {
      name='Olej v pohonu Audi quattro';
      message='Označení quattro samo neurčuje konstrukci ani olej. Je potřeba zjistit konkrétní provedení a kterou část pohonu řešíte. Převodovka, rozvodovka a diferenciál mohou mít samostatné náplně. Před výměnou ověřte typ kapaliny i servisní plán pro konkrétní vůz.';
      href=guideHref('../rady-pro-ridice/udrzba-pohonu-4x4/',make);
    } else if (/\b(?:nabijec\w* (?:kabel|konektor)\w*|kabel (?:od nabijeni|od nabijecky)|type ?2 (?:kabel|konektor))\b/.test(q) &&
        /\b(?:(?:nejde|nelze|nemuzu|nemohu) (?:mi )?(?:vytahnout|odpojit|odemknout|uvolnit)|zasekl\w*|zustal\w* zamceny)\b/.test(q)) {
      name='Nabíjecí kabel nejde odpojit';
      message='Ověřte na voze i stanici, zda nabíjení skutečně skončilo a zda kabel drží u auta, nebo u stojanu. Konektor nepáčte a řiďte se návodem vozu a obsluhou stanice. Při poškození, zápachu spáleniny nebo neobvyklém zahřívání se ho nedotýkejte, ustupte a kontaktujte obsluhu stanice nebo asistenci. Při kouři, doutnání, jiskření, ohni nebo jiném bezprostředním ohrožení se vzdalte a z bezpečí volejte 112.';
      href=guideHref('../rady-pro-ridice/elektromobil-nenabiji/#article-locked-plug',make);
    } else if (/^(?:(?:u auta|mi|nejde mi) )?(?:(?:se )?neodemkne (?:se )?(?:mi )?volant|(?:volant|zamek rizeni) (?:mi )?(?:se )?neodemkne|zamek rizeni (?:mi )?(?:se )?neuvolni|nejde (?:mi )?odemknout volant)$/.test(q)) {
      name='Zámek řízení se neuvolní';
      message='Je vůz odstavený a volant zůstává uzamčený, nebo se potíž objevila za jízdy? U odstaveného vozu nepoužívejte sílu a ověřte přesné hlášení a návod. Pokud za jízdy řízení ztěžklo nebo auto špatně reaguje na volant, bezpečně zastavte a dál nejeďte.';
      href=guideHref('../rady-pro-ridice/volant-za-jizdy-ztezkne/#practice-steer-lock',make);
    } else if (/\b(?:elektrick\w* (?:kufr\w*|vik\w*)|viko kufru)\b/.test(q) &&
        /\b(?:pada dolu|samovolne klesa|nedrzi nahore|samovolne pada)\b/.test(q) && !/\b(?:nepada|neklesa|nevraci)\b/.test(q)) {
      name='Elektrické víko kufru nedrží nahoře';
      message='Ustupte z dráhy víka, držte ostatní v odstupu a víko dál nepoužívejte. Při domluvě kontroly rozlište, zda víko padá samo z otevřené polohy, nebo se při zavírání zastaví a začne se vracet.';
      href=guideHref('../rady-pro-ridice/elektricke-viko-kufru-zlobi/#article-now',make);
    } else if (/\bodtah\w*\b/.test(q) && /\b(?:do|k) (?:j s(?: servis)?|jasservisu|statenic)\b/.test(q) &&
        /\b(?:vecer|v noci|mimo oteviraci dobu|o vikendu|v sobotu|v nedeli|po zaviracce)\b/.test(q)) {
      name='Odtah do J&S mimo otevírací dobu';
      message='Mimo otevírací dobu domluvte odtah a případné dočasné uložení s asistenční službou. Vůz nechte přivézt do J&S až po potvrzení převzetí servisem. Než nahlásíte cíl odtahu, potvrďte si i podmínky úhrady s asistenční službou.';
      href='../pomoc/#tow-heading';
    } else if (/\b(?:kartick\w*|kartu)\b/.test(q) && /\brady do auta\b/.test(q) &&
        /\b(?:stahn\w*|staz\w*|tisk\w*|vytisk\w*)\b/.test(q)) {
      name='Stáhnout nebo vytisknout kartičku Rady do auta';
      message='Kartičku najdete v oddílu Tisk kartičky. Otevřete připravenou verzi pro tisk; po naskenování QR kódu se otevřou Rady do auta.';
      href='../rady-pro-ridice/karticka-rychle-pomoci/#tisk-karticky';
    } else if (/^(?:(?:pravidelny|bezny) )?servis (?:skoda |skody )?octavi(?:a|e|i)(?: (?:[1-4]|ii|iii|iv))? (?:podle|dle) vin(?:u|ka)?$/.test(q)) {
      name='Servis Škoda Octavia podle VIN';
      message='VIN pomůže servisu určit přesné provedení Octavie. Napište, jestli řešíte pravidelnou údržbu, nebo konkrétní závadu. Pro návrh rozsahu údržby si připravte VIN, nájezd a poslední servisní záznam. Tento formulář servisní plán z VIN nevyhledá.';
      href='../servis-skoda/';
    } else if (matchesOil) {
      name='Motorový olej podle VIN';
      message='VIN pomůže určit přesné provedení vozu. Správnou specifikaci motorového oleje ověřte v dokumentaci výrobce pro konkrétní motor. Samotná viskozita, například 5W‑30, nestačí. Tento formulář normu oleje z VIN nevyhledává.';
      href=guideHref('../rady-pro-ridice/oleje/',make);
    } else if (/\bgeometri\w*\b/.test(q) && /\b(?:po vymene|po vymenen[yi]ch|menil\w* jsem|menili mi|vymenili mi) (?:predn\w* |zadn\w* )?(?:ramen\w*|rameno|napravnic\w*)\b/.test(q) && !costWords.test(q)) {
      name='Geometrie po výměně ramen';
      message='Po výměně ramen je vhodné ověřit geometrii podle postupu pro konkrétní vůz. Při objednání nám řekněte, co se měnilo, a zda vůz táhne do strany nebo je volant nakřivo.';
      href='../geometrie-vozidla/';
    } else if (/\b(?:vice ?prac\w*|prace navic|oprava nad domluveny rozsah)\b/.test(q) &&
        /\b(?:zavola\w*|ozve\w*|davate vedet|date vedet|schval\w*|souhlas\w*|odsouhlas\w*|domluv\w*|informu\w*|predem|probiha)\b/.test(q)) {
      name='Domluva a schvalování víceprací';
      message='Ano. Než začneme další měření nebo opravu nad domluvený rozsah, ozveme se vám. Vysvětlíme, co jsme zjistili. Další postup a cenu s vámi dohodneme předem a bez vašeho souhlasu práci nezačneme.';
      href='../cenik/#jak-probiha-zakazka';
    } else if (/\b(?:touareg\w*|(?:audi )?q[578]|vzduchov\w* (?:podvoz\w*|odpruz\w*)|podvoz\w*|odpruz\w*)\b/.test(q) &&
        /\b(?:kles\w*|pokles\w*|sed\w* na zemi|spadl\w*|nedrzi vysku)\b/.test(q) &&
        /\b(?:pres noc|po stani|po odstaveni|na jednu stranu|u jednoho kola|vysk\w*|vzduchov\w* (?:podvoz\w*|odpruz\w*))\b/.test(q) &&
        !/\b(?:nekles\w*|bez poklesu|napet\w*|bater\w*|akumulator\w*)\b/.test(q)) {
      name='Vůz po stání klesne na jednu stranu';
      message='Klesne-li po stání jen jedna strana, poznamenejte si na rovině, které kolo nebo náprava sedí níž a co hlásí displej. U vozu se vzduchovým odpružením pokles sám neurčuje, který díl je vadný. Pokud je vůz výrazně nakloněný, kolo drhne nebo displej zakazuje jízdu, dál nejeďte a využijte asistenci.';
      href=guideHref('../rady-pro-ridice/auto-se-houpe-nebo-je-nestabilni/#practice-air-level',make);
    } else if (/\b(?:obrubnik\w*|vymol\w*)\b/.test(q) &&
        /\b(?:naraz\w*|naje[lz]\w*|naji\w*|tref\w*|pra[sz]t\w*|bouchn\w*|najet\w*|kopl\w*)\b/.test(q) &&
        !/\b(?:nenajel\w*|nenaraz\w*|netref\w*|bez narazu)\b/.test(q)) {
      name='Kontrola po nárazu do obrubníku nebo výmolu';
      message='Po bezpečném odstavení zkontrolujte pneumatiku a ráfek. S boulí, únikem tlaku nebo poškozením pneumatiky dál nejeďte. Totéž platí, pokud kolo drhne, vůz táhne, silně vibruje nebo se zhoršilo řízení či brzdění. V takovém případě zavolejte asistenci.';
      href=guideHref('../rady-pro-ridice/naraz-do-vymolu-nebo-obrubniku/#article-now',make);
    } else if (/\b(?:po vymene|po vymeneni|po montazi|vymenili mi)\b/.test(q) && /\bskrtic\w* klapk\w*\b/.test(q) &&
        /\b(?:volnobeh\w*|otack\w*)\b/.test(q) && /\b(?:kolis\w*|houpa\w*|litaj\w*|plavou|nepravideln\w*)\b/.test(q)) {
      name='Kolísání volnoběhu po výměně škrticí klapky';
      message='Ověřte v servisu, zda postup výrobce pro konkrétní motor vyžaduje základní nastavení a zda bylo provedeno. Kolísání samo nepotvrzuje chybnou adaptaci ani vadný díl. Připravte označení měněného dílu a přesné znění hlášení.';
      href=guideHref('../rady-pro-ridice/zakladni-nastaveni-po-vymene-dilu/#practice-basic',make);
    } else if (/\b(?:tf?si)\b/.test(q) && /\bskrtic\w* klapk\w*\b/.test(q) &&
        /\b(?:volnobeh\w*|otack\w*|cist\w*|adapt\w*|zakladni nastav\w*)\b/.test(q) &&
        !/\b(?:cena|kolik|objedn\w*|p[0-9][0-9a-f]{3})\b/.test(q)) {
      name='Kolísání volnoběhu u TSI: škrticí klapka a těsnost sání';
      message='Kolísání otáček samo nepotvrzuje zanesenou klapku. Servisu uveďte, kdy se projev objevuje. Podle provedení se ověří těsnost sání, reakce klapky a uložené závady.';
      href=guide('auto-ztraci-vykon','#article-tsi-throttle-idle');
    } else if (/\bauto ?hold\w*\b/.test(q) &&
        /\b(?:nejde (?:mi )?(?:odbrzdit|odbrzdet)|neodbrzd\w*|nepovol\w*|zustal\w* zabrzd\w*)\b/.test(q) &&
        !/\b(?:cena|cenik|kolik|objedn\w*)\b/.test(q)) {
      name='Elektronická parkovací brzda nepovolí';
      message='Zajistěte vůz proti pohybu, nepokoušejte se rozjet silou a dál nejeďte. Pokud se brzda neuvolní postupem podle návodu, zavolejte asistenci.';
      href=guide('parkovaci-brzda-nejde-uvolnit','#article-now');
    } else return;
    return {label:name,result:{...answer(message,{title:name,href,description:ui.guide}),noIntake:true,noTopicAI:true}};
  }

  function hornOrNoise(q, make) {
    if (!czech) return;
    const excludedHorn = /\b(?:alarm\w*|sirena|siren\w*|sanitk\w*|hasic\w*|reproduktor\w*)\b/;
    const horn = !excludedHorn.test(q) && (hornPrefix.test(q) || hornTerm.test(q) || /\b(?:netroub\w*|nezatroub\w*|moje auto (?:mi )?(?:samo )?troubi|auto (?:mi )?samo troubi)\b/.test(q)) &&
      !/\b(?:houkacka|kla(?:k[sz]|x)on) (?:normalne )?funguje,? ale\b/.test(q);
    if (horn) {
      const explicitFailure = /\b(?:netroub\w*|nezatroub\w*|nefunguj\w*|prestala? fungovat|neozve|nereaguj\w*|nejde|nefunguje|jen obcas)\b/.test(q);
      const spontaneous = /\b(?:samo|sama|samovol\w*|porad|nepretrzit\w*)\b/.test(q);
      let message = 'Myslíte klakson ovládaný z volantu? Nefunguje vůbec, funguje jen občas, nebo se spouští sám?';
      if (spontaneous && !explicitFailure)
        message = 'Pokud se houkačka spustí sama, bezpečně odstavte vůz a domluvte diagnostiku. Napište, zda to dělá i bez stisku volantu a zda se něco zobrazuje na displeji. Volant ani airbag nerozebírejte.';
      else if (explicitFailure)
        message = 'S nefunkční houkačkou nevyjíždějte a domluvte kontrolu. Napište, zda fungují ostatní tlačítka na volantu a zda svítí kontrolka airbagu. To pomůže najít příčinu, ale samo to neurčí vadný díl. Volant ani airbag nerozebírejte.';
      return {label:'Houkačka (klakson)',result:{...answer(message,
        {title:'Diagnostika nefunkční houkačky',href:'../kompletni-diagnostika-vaseho-vozu/',description:ui.guide}),noIntake:true,noTopicAI:true}};
    }
    const hum = humIntent(q, make);
    if (hum) return hum;
    const knock = knockIntent(q, make);
    if (knock) return knock;
    const rattle = rattleIntent(q, make);
    if (rattle) return rattle;
    if (!squeakWord.test(q) || /\b(?:nepiska\w*|nepisti|bez piskani|zadn\w* piskot\w*)\b/.test(q)) return;
    // A named belt has its own guide; a generic noise question would only delay it.
    if (/\b(?:alarm\w*|parkovaci senzor\w*|remen\w*)\b/.test(q)) return;
    const whistle = /\b(?:pisk\w*|pist(?:i|eni|et)?)\b/.test(q);
    const title = whistle ? 'Pískání' : 'Skřípání';
    const choices = whistle ? whistleChoices : squeakChoices;
    const signal = /\b(?:palubc\w*|palubk\w*|palubni desk\w*|displej\w*|zvukov\w* signal\w*)\b/.test(q);
    if (signal && whistle && !/\b(?:kontrolk\w*|hlasen\w*)\b/.test(q)) return {label:'Pískání z palubní desky',result:{...answer(
      'Vidíte na přístrojovém štítu kontrolku nebo hlášku? Napište její přesné znění nebo popište symbol a barvu. Samotný zvuk nestačí k určení příčiny.'),noIntake:true,noTopicAI:true}};
    if (signal || /\b(?:kontrolk\w*|hlasen\w*)\b/.test(q)) return;
    const context = q.replace(squeakWord,' ').replace(/\s+/g,' ').trim();
    if (whistle && /\b(?:brzdy|pri brzdeni|pri seslapnuti brzdy|kdyz brzdim|od brzd)\b/.test(context) &&
        !/\b(?:ne pri brzdeni|bez brzdeni|mimo brzdeni|nebrzdim)\b/.test(context)) return {label:'Pískání brzd',result:{...answer(
      'Pískají brzdy jen při sešlápnutí pedálu, nebo zvuk slyšíte i bez brzdění? Napište, zda vůz brzdí normálně a zda slyšíte kovové drhnutí. Pokud brzdy ztrácejí účinek, bezpečně zastavte a dál nejeďte.',
      {title:'Brzdy hlučí nebo vibrují',href:guideHref('../rady-pro-ridice/brzdy-hluci-nebo-vibruji/',make),description:ui.guide}),noIntake:true,noTopicAI:true,clarification:{label:'Pískání brzd',brakeNoise:true,quiet:true}}};
    const hit = (whistle ? [...choices,squeakChoices.find(([label])=>label==='Na nerovnostech')] : choices).find(([label, , pattern])=>pattern.test(context) || (whistle && (
      (label==='Při zrychlování' && /\b(?:pri (?:zrychlovani|akceleraci|pridani plynu)|kdyz pridam plyn)\b/.test(context)) ||
      (label==='Na místě nebo při startu' && /\b(?:pri startu|po startu|na volnobeh)\b/.test(context))
    )));
    if (hit && hit[0]==='Za jízdy od kola') return {label:title+' od kola',result:{...answer(
      'Od kterého kola zvuk slyšíte? Ozývá se při jízdě rovně, v zatáčce, nebo hlavně při brzdění? Samotný zvuk nestačí k určení příčiny.'),noIntake:true,noTopicAI:true}};
    if (hit && hit[0]==='Při brzdění') {
      const brake = rubbingIntent(q.replace(squeakWord,'skripe'),make);
      if (brake) return {label:'Skřípání při brzdění',result:brake};
    }
    if (hit && hit[0]==='Při otáčení volantem') return {label:title+' při otáčení volantem',result:{...answer(
      'Ozývá se zvuk při otáčení volantem i na místě, nebo jen za jízdy? Pokud jde volant ztuha, zadrhává se nebo se vůz hůř ovládá, bezpečně zastavte a dál nejeďte. Ze zvuku samotného nelze určit příčinu.',
      {title:'Potíže s řízením',href:guideHref('../rady-pro-ridice/volant-za-jizdy-ztezkne/#article-now',make),description:ui.guide}),noIntake:true,noTopicAI:true}};
    if (hit && hit[0]==='Na nerovnostech') return {label:title+' na nerovnostech',result:{...answer(
      'Ozývá se zvuk na nerovnostech z jednoho kola, nebo z obou stran? Napište, zda ho slyšíte i při brzdění či zatáčení. Samotný zvuk nestačí k určení příčiny.',
      {title:'Vrzání nápravy při zhoupnutí vozu',href:guideHref('../rady-pro-ridice/vrzani-napravy-pri-zhoupnuti/',make),description:ui.guide}),noIntake:true,noTopicAI:true}};
    if (hit && hit[0]==='Na místě nebo při startu') return {label:title+' na místě nebo při startu',result:{...answer(
      'Ozve se zvuk jen při startování, nebo pokračuje, když motor běží na volnoběh? Napište, odkud zvuk přibližně jde a zda se mění s otáčkami. Na pohyblivé části nesahejte.'),noIntake:true,noTopicAI:true}};
    if (hit && hit[0]==='Při zrychlování') return {label:title+' při zrychlování',result:{...answer(
      'Ozývá se zvuk jen při přidání plynu, nebo i při stálé rychlosti? Napište, zda současně ubyl výkon nebo se objevila kontrolka. Ze samotného zvuku nelze určit vadný díl.'),noIntake:true,noTopicAI:true}};
    if (squeakPrefix.test(q) || (whistle && /\b(?:od motoru|za jizdy|v aute|z motoru)\b/.test(q))) {
      const question = whistle ? 'Kdy se pískání ozývá?' : 'Kdy se skřípání ozývá?';
      return {label:whistle?'Upřesnit pískání':'Upřesnit skřípání nebo pískání',query:whistle?'Pískání':'Skřípot',result:{...answer(
        question+' Vyberte, při čem ho slyšíte. Samotný zvuk nestačí k určení příčiny.'),noIntake:true,noTopicAI:true,
        clarification:{label:question,choices}}};
    }
  }

  // Ask about the observation, not a component guessed from a single word.
  // Only short, explicitly supported follow-ups carry a category in this dialog.
  const lampPrefix = /^(?:zar(?:o(?:v(?:k[ayu]?)?)?)?|lam(?:p[ayu]?)?)$/;
  const smellPrefix = /^(?:smr(?:a(?:d)?)?|zapach|puc(?:h)?|pach)$/;
  const lampChoices = [
    ['Kontrolka žárovky','Svítí kontrolka žárovky',/^(?:kontrolka|na palubce|displej)$/],
    ['Nesvítí potkávací světlo','Nesvítí potkávací světlo',/^(?:potkavaci(?: svetlo)?|predni svetlo)$/],
    ['Nesvítí brzdové světlo','Nesvítí brzdová světla auta',/^(?:brzda|brzdov[ae](?: svetl[ao])?|stop svetlo)$/],
    ['Výměna žárovky','Jak vyměnit žárovku',/^(?:vymena|vymenit|chci vymenit)$/]
  ];
  const smellChoices = [
    ['Spaliny v kabině','Spaliny v kabině',/^(?:spaliny|vejfuk|vyfuk|jako z vejfuku|jako z vyfuku)$/],
    ['Zápach paliva','Zápach paliva',/^(?:benzin|nafta|palivo|po benzinu|po nafte)$/],
    ['Zápach od kola','Od kola jde zápach',/^(?:(?:od|u|z) kola|kolo)$/],
    ['Zápach z ventilace','Zápach z ventilace',/^(?:z ventilace|z vydechu|ventilace|klima)$/]
  ];
  const tyrePrefix = /^(?:gu(?:m[ayu]?)?|pneu(?:m(?:a(?:t(?:i(?:k[ayu]?)?)?)?)?)?)$/;
  const tyreChoices = [
    ['Přezutí pneumatik','Cena přezutí pneumatik',/^(?:prezuti|prezout|cena|kolik to stoji)$/],
    ['Tlak v pneumatikách','Tlak v pneumatikách',/^(?:tlak|tlak pneu|dofoukat)$/],
    ['Píchlá guma nebo defekt','Píchlá guma',/^(?:defekt|pichla?|pichl jsem|uchazi|je prazdna)$/],
    ['Sjeté pneumatiky','Nerovnoměrně sjeté pneumatiky',/^(?:sjete|sjety|sjezd|vzorek)$/]
  ];
  const jointChoices = [
    ['Čep řízení','Čep řízení',/^(?:rizeni|cep rizeni|tahlo|na rizeni)$/],
    ['Čep ramene','Čep ramene',/^(?:rameno|cep ramene|na rameni)$/],
    ['Klepání od nápravy','Klepání od nápravy při přejezdu nerovností',/^(?:klepani|na nerovnostech)$/]
  ];
  const bushingChoices = [
    ['Silentblok uložení ramene nebo nápravnice','Silentblok ramene',/^(?:rameno|napravnice|naprava|silentblok ramene)$/],
    ['Silentblok motoru','Silentblok motoru',/^(?:motor|ulozeni motoru|silentblok motoru)$/],
    ['Klepání od nápravy','Klepání od nápravy při přejezdu nerovností',/^(?:klepani|na nerovnostech)$/]
  ];
  const exhaustSlang = /\b(?:prd(?:i|i[bv]a|elo|el|eni|et)|prda|poprdav\w*|prsk\w* z (?:vyfuk\w*|vejfuk\w*)|(?:stril\w*|prask\w*|puf\w*) (?:z|do) (?:vyfuk\w*|vejfuk\w*))\b/;
  const exhaustChoices = [
    ['Rány nebo prskání z výfuku','Rány nebo prskání z výfuku',/^(?:vyfuk|vejfuk|z vyfuku|rany|z vejfuku|prskani)$/],
    ['Syčení nebo foukání pod kapotou','Syčení pod kapotou',/^(?:syci|syceni|fouka|pod kapotou|zpod kapoty)$/],
    ['Zápach uvnitř auta','Zápach v kabině',/^(?:zapach|smrad|smrdi|v kabine|uvnitr auta)$/]
  ];
  const fanLocationChoices = [
    ['Pod kapotou · ventilátor chladiče','Ventilátor chladiče po vypnutí motoru',/^(?:pod kapotou|chladi[cč]|venku|ventilator chladice)$/],
    ['Uvnitř auta · topení a klimatizace','Nefunguje ventilátor topení v kabině',/^(?:uvnitr(?: auta)?|v kabine|kabinovy|topeni)$/]
  ];
  const coolingFanChoices = [
    ['Krátce po vypnutí','Ventilátor chladiče po vypnutí motoru',/^(?:kratce|po vypnuti|kratce po vypnuti)$/],
    ['Nevypíná se nebo vybíjí baterii','Ventilátor chladiče běží pořád a vybíjí baterii',/^(?:porad|nevypina se|vybiji baterii)$/],
    ['Běží naplno i u studeného motoru','Ventilátor chladiče běží naplno u studeného motoru',/^(?:za studena|u studeneho motoru|naplno za studena)$/]
  ];
  function fanWords(q) {
    if (/\b(?:ventilator|vetrak|vrtul\w*)(?:\w*) (?:kabin\w*|topen\w*|v kabin\w*)\b|\b(?:kabinov\w* ventilator|uvnitr auta|z pruduch\w*|v kabine fouka)\b/.test(q)) return '';
    if (/\b(?:sahar\w*|(?:ventilator\w*|vetrak\w*|vrtul\w*) (?:chladic\w*|motoru))\b/.test(q) ||
        /\b(?:ventilator\w*|vetrak\w*|vrtul\w*)\b/.test(q) && /\b(?:pod kapotou|zpod kapoty|po zamcen\w*|po vypn\w*(?: motoru)?)\b/.test(q) ||
        /\bvrtul\w*\b/.test(q) && /\b(?:naplno|na plno|po vypn\w*|vybij\w*)\b/.test(q))
      return 'cooling';
    if (/^(?:vetrak\w*|vrtul\w*|ventilator\w*)$/.test(q) ||
        /\b(?:vetrak\w*|vrtul\w*|ventilator\w*)\b/.test(q) &&
        /\b(?:bezi|jede|huci|toc\w*|naplno|na plno|nevypina|vybij\w*)\b/.test(q)) return 'ambiguous';
    return '';
  }
  const commonWordHints = [
    [/^(?:klep(?:e|ani)?|bouch(?:a|ani)?)$/, [['Upřesnit klepání nebo bouchání','Klepe']]],
    [/^gvo?$/, [['GVO: servis vozu v záruce','Servis vozu v záruce GVO'],['GVO: co znamená bloková výjimka','Co je GVO']]],
    [/^long(?: ?l(?:i(?:f(?:e)?)?)?)?$/, [['LongLife: servisní interval','Servisní interval LongLife'],['LongLife: normy motorového oleje','Jaký olej LongLife']]],
    [/^(?:cep|cepy|cepu)$/,jointChoices],
    [/^sile(?:n(?:t(?:b(?:l(?:o(?:k[uy]?)?)?)?)?)?)?$/,bushingChoices],

    [/^aku(?:m(?:ul(?:at(?:or)?)?)?)?$|^baterk[ayu]?$/, [['Slabá autobaterie','Slabá 12V baterie'],['Výměna autobaterie','Výměna autobaterie se Start-Stop']]],
    [/^blink(?:r[uy]?)?$/, [['Nesvítí blinkr','Nesvítí blinkr'],['Kontrolka žárovky','Svítí kontrolka žárovky']]],
    [/^riz(?:e(?:n(?:i)?)?)?$/, [['Řízení: volant ztěžkne','Volant za jízdy ztěžkne'],['Kontrolky a výstražná hlášení','Kontrolky a výstražná hlášení']]],
    [/^odt(?:a(?:h(?:ov(?:k[ayu]?)?)?)?)?$/, [['Odtah nepojízdného vozu','Odtah nepojízdného vozu'],['Kam nechat auto odtáhnout','Kam nechat auto odtáhnout']]],
    [/^ruc(?:n(?:i)?)?(?: brzda)?$|^ruck[ayu]?$/, [['Parkovací brzda nejde uvolnit','Elektronická parkovací brzda nejde uvolnit']]]
  ];
  function colloquialIntent(q, make) {
    if (!czech) return;
    const clarify = (message,label,choices) => ({...answer(message),noIntake:true,clarification:{label,choices}});
    const guide = (slug,anchor,title) => ({title,href:guideHref('../rady-pro-ridice/'+slug+'/#'+anchor,make),description:ui.guide});
    if (/^cep$/.test(q))
      return clarify('Myslíte čep řízení, nebo čep ramene? Jestli to jen klepe a nevíte odkud, napište, kdy se to ozývá.','Který čep?',jointChoices);
    if (/^silent(?:blok)?$/.test(q))
      return clarify('Myslíte silentblok ramene nebo nápravnice, nebo uložení motoru? Kdy se problém projevuje?','Který silentblok?',bushingChoices);
    if (/^cep (?:rizeni|ramene)$/.test(q))
      return {...answer('Máte potvrzenou vůli na konkrétním čepu, nebo hledáte příčinu klepání? Vůli na čepu nelze potvrdit jen podle zvuku. Pokud se řízení zhoršilo nebo je vůz nestabilní, bezpečně zastavte a dál nejeďte.',
        {title:'Diagnostika podvozku',href:'../diagnostika-podvozku/',description:ui.guide}),noIntake:true};
    if (/^silentblok (?:ramene|napravnice|napravy)$/.test(q))
      return {...answer('Klepe to na nerovnostech, nebo se vůz hůř drží směru? Stav uložení ramene a nápravnice je potřeba prověřit na autě.',
        {title:'Výměna uložení nápravnice a ramen',href:'../vymena-ulozeni-napravnice-a-ramen/',description:ui.guide}),noIntake:true};
    if (/^silentblok motoru$/.test(q))
      return clarify('Projevují se vibrace hlavně na volnoběh, nebo se ozve rána při rozjezdu či vypnutí motoru? Podle popisu samotného vadné uložení nepotvrdíme.','Uložení motoru',[]);
    if (/^(?:gum[ayu]?|pneu(?:matik[ayu])?)$/.test(q))
      return clarify('Řešíte přezutí, tlak v pneumatikách, defekt nebo opotřebení vzorku?','Pneumatiky',tyreChoices);
    if (/^(?:tlak v pneumatikach|tlak v gumach)$/.test(q))
      return {...answer('Správný tlak pro váš vůz najdete na štítku vozidla nebo v návodu. Rozhoduje i zatížení a rozměr pneumatik. Řešíte doporučenou hodnotu, nebo kontrolku?',
        guide('tlak-pneumatik','article-now','Tlak v pneumatikách')),noIntake:true};
    if (/^(?:pichl[ay] (?:mi )?(?:guma|pneu|pneumatika)|pichl(?:a)? jsem (?:gumu|pneu)|defekt (?:gumy|pneu))$/.test(q))
      return {...answer('Pokud pneumatika ztrácí tlak nebo je vůz nestabilní, bezpečně zastavte a dál nejeďte. Další postup závisí na poškození a výbavě vozu.',
        guide('defekt-pneumatiky','article-now','Defekt pneumatiky: co udělat hned')),noIntake:true,drivingAdvice:true};
    if (/^(?:nesviti blinkr|blinkr nesviti|blinkr|smerovka)$/.test(q))
      return clarify('Nesvítí blinkr na jedné straně, nebo nefungují směrovky vůbec? Je problém i u výstražných světel? S nefunkčními směrovkami nevyjíždějte.','Směrová světla',lampChoices.slice(0,1));
    if (/^(?:aku|akumulator|baterka|slaba 12v baterie)$/.test(q))
      return {...answer('Řešíte pomalé startování, nebo výměnu autobaterie? Pokud vůz hlásí závadu, napište přesné hlášení.',
        guide('slaba-12v-baterie','article-now','Slabá 12V baterie')),noIntake:true};
    if (/^(?:rizeni|volant za jizdy ztezkne)$/.test(q))
      return {...answer('Ztěžkl volant za jízdy, nebo jen svítí výstraha? Pokud se auto špatně ovládá, bezpečně zastavte a dál nejeďte.',
        guide('volant-za-jizdy-ztezkne','article-now','Volant za jízdy ztěžkne')),noIntake:true,drivingAdvice:true};
    if (/^(?:odtah|odtahovka|odtah nepojizdneho vozu|kam nechat auto odtahnout)$/.test(q))
      return {...answer('Jste v bezpečí a potřebujete objednat odtah, nebo už hledáte, kam vůz odvézt? Praktické kontakty a adresu servisu najdete v Radách do auta.',
        {title:'Rady do auta: odtah a kontakty',href:'../pomoc/',description:ui.guide}),noIntake:true};
    const bareLight = /^(?:(?:predni|zadni) )?(?:lamp[ayu]?|zarovk[ayu]|svetlo|svetlomet)$/;
    const lightFault = /\b(?:nesviti|nefunguje|praskla|spalena|zhasl\w*)\b/.test(q);
    const lampTerm = /\b(?:lamp\w*|zarov\w*)\b/.test(q);
    if (lampTerm && /\b(?:kontrolk\w*|symbol|palubc\w*|displej\w*|hlasen\w*|s vykricnikem)\b/.test(q))
      return clarify('Svítí symbol žárovky na palubce? Po bezpečném odstavení zkontrolujte vnější osvětlení. Které světlo nefunguje, nebo jaké přesné hlášení vidíte?','Kontrolka osvětlení',lampChoices.slice(1,3));
    if (lampTerm && lightFault && /\b(?:brzdov\w*|stop svetl\w*)\b/.test(q))
      return {...answer('Nesvítí jedno, nebo víc brzdových světel? S nespolehlivými brzdovými světly nevyjíždějte. Závadu řešte z bezpečného místa.',guide('nesviti-brzdova-svetla-auta','article-now','Nesvítí brzdová světla')),noIntake:true,drivingAdvice:true};
    if (lampTerm && lightFault && /\bpotkav\w*\b/.test(q))
      return {...answer('Nesvítí jedno, nebo obě potkávací světla? Bez potřebného osvětlení nejeďte. Příčina se liší podle provedení světla.',guide('nesviti-potkavaci-svetla','article-now','Nesvítí potkávací světla')),noIntake:true,drivingAdvice:true};
    if (lampTerm && /\b(?:vymen\w*|jakou|jaka|typ)\b/.test(q))
      return clarify('Které světlo chcete řešit a jaký máte model a rok výroby? Typ žárovky ani postup výměny bez těchto údajů neurčím. U LED nemusí být samostatná výměnná žárovka.','Výměna žárovky',lampChoices.slice(1,3));
    if (bareLight.test(q) || lampTerm && lightFault && /\b(?:zadni|predni|lampa|zarovka)\b/.test(q))
      return clarify('Řešíte kontrolku žárovky, nebo některé světlo nesvítí? U zadní lampy napište, jestli jde o obrysové světlo, brzdu, blinkr, nebo zpátečku.','Osvětlení vozu',lampChoices);
    if (/^(?:z|od) ventilace (?:jde )?(?:smrad|puch|zapach)$|^(?:smrad|puch|zapach) z (?:vydech\w*|ventilace|klimatizace)$/.test(q))
      return clarify('Připomíná to spaliny nebo palivo, anebo spíš zatuchlinu po zapnutí ventilace? Pokud cítíte spaliny v kabině, bezpečně zastavte a dostaňte posádku na čerstvý vzduch.','Zápach z ventilace',smellChoices.slice(0,2));
    if (/^(?:(?:v aute|v kabine) )?(?:smrad|puch|zapach|smrdi|zapacha)(?: (?:v aute|v kabine))?$/.test(q))
      return clarify('Odkud zápach jde a co připomíná: spaliny v kabině, palivo, něco od kola, nebo zatuchlinu z ventilace?','Odkud jde zápach?',smellChoices);
  }

  function clarifySymptom(q) {
    const clarify = (message, label, choices = []) => ({...answer(message),clarification:{label,choices}});
    if (language === 'en') {
      if (/^(?:something (?:is )?(?:beeping|flashing)|something beeped)$/.test(q)) return clarify('What symbol or exact message appears on the dashboard when it happens?', 'Dashboard');
      if (/^(?:something (?:is )?(?:rattling|knocking|humming|vibrating)|there is a noise)$/.test(q)) return clarify('When does it happen: at idle, over bumps, or when braking?', 'Noise or vibration');
      if (/^(?:something smells|there is a strange smell)$/.test(q)) return clarify('Where does the smell come from: inside the car, under the bonnet, or from a wheel?', 'Smell');
      if (/^(?:(?:the |my )?car is acting weird|i (?:do not|don t) know what is wrong)$/.test(q)) return clarify('What does the car do differently, or what exact message does it show?', 'Symptom');
      return;
    }
    if (language === 'de') {
      if (/^(?:etwas|irgendetwas|irgendwas) (?:piept|blinkt)$/.test(q)) return clarify('Welches Symbol oder welche genaue Meldung erscheint dabei im Display?', 'Anzeige');
      if (/^(?:etwas|irgendetwas|irgendwas) (?:klappert|klopft|brummt|vibriert)$/.test(q)) return clarify('Wann tritt es auf: im Leerlauf, auf Unebenheiten oder beim Bremsen?', 'Geräusch oder Vibration');
      if (/^(?:etwas|irgendetwas|irgendwas) (?:riecht|stinkt)$/.test(q)) return clarify('Woher kommt der Geruch: aus dem Innenraum, dem Motorraum oder von einem Rad?', 'Geruch');
      if (/^(?:(?:das |mein )?auto verhalt sich komisch|ich wei(?:ss|ß) nicht was los ist)$/.test(q)) return clarify('Was macht das Auto anders als sonst, oder was steht genau im Display?', 'Symptom');
      return;
    }
    if (/^(?:mam pocit ze )?motor (?:dela|vydava) (?:jiny|jinej|divny|divnej) zvuk$/.test(q))
      return clarify('Kdy motor vydává jiný zvuk: při studeném startu, na volnoběh, nebo až při přidání plynu?', 'Zvuk motoru', [
        ['Na volnoběh','Klepání na volnoběh',/^(?:na volnobeh|pri volnobehu|na miste)$/]
      ]);
    if (/^(?:neco )?(?:klepne|klepe) pri (?:odboceni|zataceni)$/.test(q))
      return clarify('Ozývá se klepnutí od kola při zatáčení, nebo až při otáčení volantem na místě?', 'Klepnutí při zatáčení');
    if (/^(?:(?:auto|vuz) )?(?:(?:mi )?(?:dela|vydava|udelal\w*) )?(?:nejake? |nejaky )?(?:divn(?:e|y|ej)|zvlastn(?:i|e)|neobvykle) zvuk(?:y)?$/.test(q))
      return clarify('Kdy ten zvuk slyšíte: na nerovnostech, při brzdění, nebo když auto stojí a motor běží?', 'Neobvyklý zvuk', [
        ['Na nerovnostech','Klepání od nápravy při přejezdu nerovností',/^(?:na|pri(?: prejezdu)?) nerovnost\w*$/],
        ['Při brzdění','Brzdy hlučí při brzdění',/^(?:pri brzdeni|kdyz brzdim)$/],
        ['Na místě s motorem','Klepání na volnoběh',/^(?:na miste|na volnobeh|pri volnobehu)$/]
      ]);
    if (/^(?:z (?:vydech\w*|ventilac\w*) )(?:(?:mi )?(?:jde|fouka|proudi) )(?:(?:jen|porad) )?(?:teplej|teply|horkej|horky) vzduch$/.test(q))
      return clarify('Je klimatizace zapnutá a nastavená na chlad? Pokud řešíte samotné topení, napište „topení“.', 'Teplý vzduch z výdechů', [
        ['Klimatizace je zapnutá','Klimatizace je zapnutá, ale fouká teplý vzduch',/^(?:(?:klimatizac\w*|klima|ac) (?:je )?(?:zapnut\w*|bezi)|zapnuta klimatizace|ano)$/],
        ['Jde o topení','Jde o topení, ne o klimatizaci',/^(?:topeni|jen topeni|jde o topeni)$/]
      ]);
    const short = q.replace(/^(?:(?:jen |neco |nejak |to |auto |vuz |se |mi |tam |obcas |zacalo |zacina |porad ))+/, '');
    if (/^(?:neco|hlaseni|text) (?:mi )?(?:sviti )?na displeji$/.test(q))
      return clarify('Co přesně se ukazuje na displeji? Opište hlášení, nebo popište tvar a barvu kontrolky.', 'Hlášení na displeji');
    if (/^(?:pipa|pipne|piplo|blika|blikne)$/.test(short))
      return clarify('Co přesně se při pípnutí nebo blikání ukáže na displeji? Opište hlášení nebo popište symbol a barvu.', 'Hlášení nebo pípání', [
        ['Za jízdy','Pípá za jízdy',/^(?:behem jizdy|pri jizde|za jizdy)$/],
        ['Bez kontrolky','Pípá a nic nesvítí',/^(?:nic nesviti|bez kontrolky|zadna kontrolka|nic se nezobrazuje)$/]
      ]);
    if (/^pipa(?: za jizdy)? a nic nesviti$/.test(q))
      return clarify('Kdy přesně to pípne: při rozjezdu, při přejezdu nerovnosti, nebo třeba až při určité rychlosti?', 'Pípání bez hlášení');
    if (/^pipa za jizdy$/.test(q))
      return clarify('Rozsvítí se při pípnutí nějaký symbol nebo se zobrazí hlášení? Pokud ano, opište ho.', 'Pípání za jízdy', [
        ['Bez kontrolky','Pípá za jízdy a nic nesvítí',/^(?:nic nesviti|bez kontrolky|zadna kontrolka|nic se nezobrazuje)$/]
      ]);
    if (/^(?:huci|huceni)$/.test(short))
      return clarify('Odkud se hučení ozývá a mění se s rychlostí jízdy, nebo s otáčkami motoru?', 'Hučení', [
        ['Od kola','Hučení od kola za jízdy',/^(?:od kola|z kola)$/]
      ]);
    if (/^(?:klepe|klepani|praska|praskani|vrze|rachoti)$/.test(short))
      return clarify('Kdy se zvuk ozývá: na nerovnostech, nebo i při běhu motoru na místě?', 'Zvuk', [
        ['Na nerovnostech','Klepání od nápravy při přejezdu nerovností',/^(?:pri (?:prejezdu )?nerovnosti|(?:na|pres) nerovnost\w*|na kostkach)$/],
        ['Na volnoběh','Klepání na volnoběh',/^(?:na volnobeh|pri volnobehu|na miste)$/]
      ]);
    if (/^(?:cuka|cukat|cukne|skube|skubat|trha|trhat|vibruje|vibrovat|trese)$/.test(short))
      return clarify('Kdy to dělá: při rozjezdu, při brzdění, nebo na volnoběh?', 'Cukání nebo vibrace', [
        ['Při rozjezdu','Auto při rozjezdu cuká',/^(?:pri|po) rozjezdu$/],
        ['Při brzdění','Brzdy vibrují při brzdění',/^(?:pri brzdeni|kdyz brzdim)$/],
        ['Na volnoběh','Motor na volnoběh vibruje',/^(?:na volnobeh|pri volnobehu|na miste)$/]
      ]);
    if (/^(?:smrdi|zapacha|je citit zapach)$/.test(short))
      return clarify('Odkud zápach jde: z kabiny, od motoru, nebo od některého kola?', 'Zápach');
    if (/^(?:(?:auto|vuz) se chova divne|nefunguje to|neco nejde|(?:jen )?nevim co s autem|nevim co s tim|[a-z]{2,6} neco divne)$/.test(q) ||
        /^(?:(?:skoda|vw|volkswagen|audi|seat|cupra) )?[a-z0-9]{2,16} co se deje$/.test(q))
      return clarify('Co vůz dělá jinak než obvykle, nebo jaké přesné hlášení se zobrazuje?', 'Příznak');
  }


  // The workshop's intake scope is not the first year shown in the labour tariff.
  const yearLabel = {cs:'(?:rok vyroby|rocnik|r v)',en:'(?:year of manufacture|production year|build year)',de:'(?:baujahr|herstellungsjahr)'}[language];
  const productionTag = {
    cs:'(?:rok vyroby|vyroba|vyroben\\w*(?: v roce)?|r v)',
    en:'(?:year of manufacture|production year|build year|built(?: in)?|manufactured(?: in)?)',
    de:'(?:baujahr|herstellungsjahr|gebaut(?: im jahr)?|hergestellt(?: im jahr)?)'
  }[language];
  const otherDateTag = {
    cs:'(?:prvni registrac\\w*|rok registrace|registrovan\\w*|prvni uvedeni do provozu|modelov\\w* (?:rok|rocnik))',
    en:'(?:first registration(?: year)?|first registered(?: in)?|registration year|model year)',
    de:'(?:erstzulassung|erstmals zugelassen(?: im jahr)?|zulassungsjahr|modelljahr)'
  }[language];
  const anyVehicleYear = '(19[0-9]{2}|20[0-2][0-9])';
  function statedVehicleYear(q) {
    const build = new RegExp('\\b'+productionTag+' '+anyVehicleYear+'\\b').exec(q)?.[1];
    const otherDate = new RegExp('\\b'+otherDateTag+'(?: '+anyVehicleYear+')?\\b').test(q);
    return {year:build || (!otherDate ? new RegExp('\\b'+anyVehicleYear+'\\b').exec(q)?.[1] : undefined),otherDate:otherDate&&!build};
  }
  const askBuildYear = () => shopText(
    'Rozhoduje rok výroby 2010 včetně, nikoli datum první registrace ani modelový rok. Napište rok výroby; pokud ho nevíte, vůz ověříme podle VIN.',
    'The cut-off is build year 2010 inclusive, not first registration or model year. Please give the build year; if unsure, we can check the vehicle by VIN.',
    'Entscheidend ist Baujahr 2010 oder später, nicht Erstzulassung oder Modelljahr. Nennen Sie das Baujahr; falls es unklar ist, prüfen wir die FIN (VIN).');
  const yearNeedle = new RegExp('^(?:'+yearLabel+' )?((?:19|20)[0-9]{1,2})$');
  function vehicleYearCompletions(text) {
    const input = text.trim();
    if (!/\d$/.test(input) || /[%€$£]/.test(input)) return [];
    const query = yearNeedle.exec(fold(input))?.[1];
    if (!query) return [];
    const first = Number(query.length===3 ? query+'0' : query);
    const last = Math.min(query.length===3 ? first+9 : first, new Date().getFullYear());
    return Array.from({length:Math.max(0,last-first+1)},(_,i)=>String(first+i));
  }
  function serviceVehicleAge(q) {
    const title = shopText('Servis Volkswagen: rozsah služeb','Volkswagen service: scope','Volkswagen-Service: Leistungsumfang');
    const namedBrands = vehiclePages.filter(([pattern])=>pattern.test(q));
    const audi = czech && namedBrands.length===1 && namedBrands[0][1]==='Audi';
    const page = {title:audi ? 'Servis Audi: rozsah služeb' : title,
      href:audi ? '../servis-audi/' : '../autoservis/servis-vw/',description:serviceConfig.label};
    const history = {
      cs:/^(?:(?:od kdy|od jakeho roku) (?:funguje|pusobi|je tu) (?:vas |j s )?(?:auto)?servis|kdy (?:byl zalozen|vznikl) (?:vas |j s )?(?:auto)?servis|od kdy (?:fungujete|podnikate))$/,
      en:/^(?:when (?:did (?:your |the )?workshop (?:open|start)|was (?:your |the )?workshop founded)|how long have you been in business)$/,
      de:/^(?:seit wann gibt es (?:ihre|eure|die) werkstatt|wann wurde (?:ihre|eure|die) werkstatt gegrundet)$/
    }[language];
    if (history.test(q)) return {...answer(shopText('J&S SERVIS funguje od roku 1994. To je rok založení servisu, nikoli hranice roku výroby vozidel.','J&S SERVIS has been operating since 1994. This is the workshop’s founding year, not a vehicle production-year limit.','J&S SERVIS besteht seit 1994. Das ist das Gründungsjahr der Werkstatt, keine Grenze für das Baujahr von Fahrzeugen.'), serviceLink('autoservis')),noIntake:true};
    // A year in a repair, price or diagnostic question is usually just vehicle context.
    if (costWords.test(q) || /\b(?:kod\w*|code|fehler\w*|dtc|kontrolk\w*|warning|warnleucht\w*|klima\w*|rozvod\w*|olej\w*|brzd\w*|bremse\w*|brakes?|dsg|haldex|stk|svolav\w*|recall\w*)\b/.test(q)) return;
    const age = {
      cs:/\b(?:od (?:jakeho|ktereho|kteryho|jakyho|kolikateho) (?:roku|rocniku)|od (?:jake|ktere) vyroby|jak (?:stara|stare|stary|starych) (?:auto|auta|vozy|vuz|vozidla)|nejstars\w* (?:auto|auta|vozy|vuz|vozidla|rok vyroby|rocnik)|(?:minimalni|nejnizsi) rok vyroby)\b/,
      en:/\b(?:from (?:what|which) (?:production |build |model )?year|oldest (?:production |build |model )?year|oldest (?:car|cars|vehicle|vehicles)|how old (?:a|can|are|of a))\b/,
      de:/\b(?:ab welchem (?:baujahr|jahr)|altest\w* baujahr|wie alt (?:darf|durfen|sind)|(?:mindestbaujahr|baujahrgrenze))\b/
    }[language];
    const workshop = {
      cs:/\b(?:delate|delame|delaj|berete|berem|vezmete|oprav\w*|servisujete|prijimate|prijmete|servis|u vas|k vam)\b/,
      en:/\b(?:service|work on|accept|repair|workshop|bring)\b/,
      de:/\b(?:service|reparier\w*|werkstatt|warten|wartet|betreu\w*|nehm\w*|annehmen)\b/
    }[language];
    const olderWords = {
      cs:/\b(?:(?:stars\w*|starsiho|pred rokem 2010) (?:auto|auta|aut|voz\w*)|(?:auto|auta|aut|voz\w*) (?:stars\w*|pred rokem 2010))\b/,
      en:/\b(?:older (?:cars?|vehicles?)|(?:cars?|vehicles?) (?:built |made )?(?:before|pre) 2010)\b/,
      de:/\b(?:alter\w* (?:autos?|fahrzeug\w*|wagen|pkw)|(?:baujahr|gebaut) vor 2010)\b/
    }[language];
    const {year,otherDate} = statedVehicleYear(q);
    const onlyLabel = new RegExp('^'+yearLabel+'$').test(q);
    const incompleteYear = yearNeedle.exec(q)?.[1]?.length === 3 && vehicleYearCompletions(q).length;
    if (incompleteYear) return {...answer(shopText('Pokud jde o rok výroby, dopište čtvrtou číslici. Vozy pro evropský trh servisujeme od roku výroby 2010 včetně.','If this is the build year, enter the fourth digit. We service European-market vehicles built in 2010 or later.','Wenn Sie das Baujahr meinen, ergänzen Sie die vierte Ziffer. Fahrzeuge für den europäischen Markt betreuen wir ab Baujahr 2010.'),page),noIntake:true};
    const onlyNumber = year && q === year;
    const listedYear = year && new RegExp('^(?:'+yearLabel+' )?'+year+'(?: '+yearLabel+')?$').test(q);
    // A short identification such as “I have an Octavia from 2008” needs no service keyword.
    const identification = q.replace(/^(?:(?:mam|mame|moje|muj|je to|i have(?: a| an)?|my|ich habe(?: einen?| eine)?|mein\w*) )/,'');
    const namedModel = [supportedMake,sharedModel,...vehiclePages.map(([model])=>model)].some(re=>re.exec(identification)?.index === 0);
    const bareYear = year && namedModel && q.split(' ').length <= 14 &&
      /\b(?:19\d{2}|20[0-2]\d)$/.test(q) &&
      !/\b(?:sviti|blika|nefunguje|nestartuje|nejede|mam problem|hlasi|interval\w*|fails?|flash\w*|warning|leuchtet|blinkt|springt nicht)\b/.test(q) &&
      !otherMake.test(q);
    const olderQuery = olderWords.test(q);
    if (otherDate && (namedModel || workshop.test(q) || (czech && /\brok vyroby\b/.test(q)))) return {...answer(askBuildYear(),page,booking),noIntake:true};
    if (!onlyLabel && !listedYear && !bareYear && !(workshop.test(q) && (age.test(q) || olderQuery || year))) return;
    const older = olderQuery || (!age.test(q) && year && Number(year) < 2010);
    const message = older ? shopText(
      'Vozy vyrobené před rokem 2010 standardně nepřijímáme. Servisujeme vozy Volkswagen Group pro evropský trh od roku výroby 2010 včetně. Pokud si rokem výroby nejste jistí, ověříme ho podle VIN.',
      'As a rule, we do not accept vehicles built before 2010. We service European-market Volkswagen Group vehicles built in 2010 or later. If you are unsure of the build year, we can check it using the VIN.',
      'Fahrzeuge vor Baujahr 2010 nehmen wir in der Regel nicht an. Wir betreuen Fahrzeuge der Volkswagen Group für den europäischen Markt ab Baujahr 2010. Bei unklarem Baujahr prüfen wir die FIN (VIN).') : shopText(
      'Specializujeme se na vozy Volkswagen Group pro evropský trh od roku výroby 2010 včetně. Přijetí konkrétního vozu a rozsah práce ověříme podle VIN.',
      'We specialise in European-market Volkswagen Group vehicles built in 2010 or later. We use the VIN to confirm whether we can accept the vehicle and which work we can do.',
      'Wir sind auf Fahrzeuge der Volkswagen Group für den europäischen Markt ab Baujahr 2010 spezialisiert. Annahme und Arbeitsumfang prüfen wir anhand der FIN (VIN).');
    const intro = onlyNumber ? shopText('Pokud jde o rok výroby '+year+': ', 'If '+year+' is the build year: ', 'Falls '+year+' das Baujahr ist: ') : '';
    const followUp = onlyLabel ? shopText(' Napište model a rok výroby.', ' Tell us the model and build year.', ' Bitte nennen Sie Modell und Baujahr.') : '';
    return {...answer(intro + message + followUp,page,booking),noIntake:true,noTopicAI:true};
  }

  // Local model-family hints, not a database of registered vehicles. Keys use
  // a manufacturer plus type characters at positions 7–8, never a serial number.
  // Sources: VW Newsroom Golf VII profile; Companies House masked UK Golf VIII
  // VIN filing (May 2026); Australian Vehicle Recalls Audi A3 (8V) REC-000022;
  // Škoda Storyboard "Co vše prozradí VIN?" and Czech public institutional fleet
  // documents pairing model and type (Registr smluv, annex 45144125; SŽ 74869).
  // Do not infer a body style, market version, engine or year from this table.
  const vinModelFamilies = {
    TMB:{NX:'Škoda Octavia IV',NE:'Škoda Octavia III','1Z':'Škoda Octavia II',
      NJ:'Škoda Fabia III','5J':'Škoda Fabia II',NS:'Škoda Kodiaq I',
      '3T':'Škoda Superb II',NP:'Škoda Superb III',NZ:'Škoda Superb IV'},
    WVW:{AU:'Volkswagen Golf VII',CD:'Volkswagen Golf VIII'},
    WAU:{'8V':'Audi A3 (8V)'}
  };
  const vinMakes = {TMB:'Škoda',WVW:'Volkswagen',WVG:'Volkswagen',WV1:'Volkswagen Užitkové vozy',
    WV2:'Volkswagen Užitkové vozy',WAU:'Audi',WA1:'Audi',VSS:'SEAT nebo CUPRA'};
  const vinDigits = /^[A-HJ-NPR-Z0-9]{17}$/;
  function vinInput(value) {
    const raw = value.trim();
    const prefix = /^(?:(?:m[aá]m|moje|m[uů]j) )?vin(?:\s*[:=]\s*|\s+|$)/i.exec(raw);
    const rest = prefix ? raw.slice(prefix[0].length).trim() : raw;
    const compact = rest.replace(/[\s-]/g,'').toUpperCase();
    if (prefix && !rest) return {prompt:true};
    // A standalone 17-character identifier or a partial value with a known
    // manufacturer prefix; ordinary descriptions continue through search.
    const shaped = /^(?=[A-Z0-9]{12,24}$)(?=.*[A-Z])(?=.*[0-9])[A-Z0-9]+$/.test(compact);
    const recognized = Object.hasOwn(vinMakes,compact.slice(0,3));
    const valid = vinDigits.test(compact) && /[A-Z]/.test(compact) && /\d/.test(compact) && /\d{4}$/.test(compact);
    const isStandalone = /^[A-Z0-9]+$/i.test(rest) || !!prefix || recognized;
    if (rest && isStandalone && /^[A-Z0-9\s-]+$/i.test(rest) &&
        (valid || (shaped && (compact.length===17 || recognized)) || (prefix && /^[A-Z0-9\s-]{5,30}$/i.test(rest) && /\d/.test(rest))))
      return valid ? {vin:compact} : {invalid:true};
  }
  const pragueDate = new Intl.DateTimeFormat('en-CA',{
    timeZone:'Europe/Prague',year:'numeric',month:'2-digit',day:'2-digit'
  });
  const stkService='/priprava-a-realizace-stk/';
  const stkEmail='mailto:admin@jasservis.cz?subject='+encodeURIComponent('Příprava a zajištění STK');
  function stkResult(until, now=new Date()) {
    const date=typeof until==='string' && /^\d{4}-\d{2}-\d{2}$/.test(until) && Date.parse(until+'T00:00:00Z');
    if (!Number.isFinite(date) || until<'1900-01-01' || new Date(date).toISOString().slice(0,10)!==until) return {
      state:'unknown',title:'Platnost STK se nepodařilo ověřit',
      copy:'Registr nevrátil platné datum. To neznamená, že je STK propadlá.',label:'Příprava a zajištění STK',href:stkService
    };
    const parts=Object.fromEntries(pragueDate.formatToParts(now).map(({type,value})=>[type,value]));
    const today=Date.UTC(Number(parts.year),Number(parts.month)-1,Number(parts.day));
    const days=(date-today)/86400000;
    const [y,m,d]=until.split('-');
    const printed=Number(d)+'. '+Number(m)+'. '+y;
    if (days<0) return {
      state:'expired',title:'Platnost STK vypršela ('+printed+')',
      copy:'Podle registru technická kontrola už není platná. S vozem nejezděte. Ozvěte se nám a domluvíme postup.',label:'Domluvit termín STK',href:stkEmail
    };
    if (days<=60) return {
      state:'soon',title:days===0?'Platnost STK končí dnes ('+printed+')':'Blíží se konec platnosti STK ('+printed+')',
      copy:(days===0?'Podle registru je STK platná do dnešního dne. ':('Do konce platnosti '+(days===1?'zbývá 1 den. ':days>=2 && days<=4?'zbývají '+days+' dny. ':'zbývá '+days+' dní. ')))+'Předem vám vůz zkontrolujeme a na přání zajistíme i samotnou STK.',
      label:'Objednat přípravu a zajištění STK',href:stkEmail
    };
    return {
      state:'valid',title:'Technická kontrola je platná',
      copy:'Podle registru je STK platná do '+printed+'.',label:'Přehled servisních služeb',href:'/autoservis/'
    };
  }
  function registryControl(vin, parent, valid, direct = false) {
    if (!vin || !window.fetch) return;
    const block=document.createElement('div');
    const button=document.createElement('button');
    const details=document.createElement('p');
    const status=document.createElement('div');
    button.type='button';
    button.textContent='Ověřit model a platnost STK';
    button.className='btn';
    // Hold the VIN only in this closure. Never put it in a link, analytics, AI or storage.
    details.textContent='Kliknutím odešlete zadané VIN přes Cloudflare do Registru silničních vozidel Ministerstva dopravy. Zobrazíme jen značku, model a dostupné datum platnosti STK.';
    status.setAttribute('aria-live','polite');
    Object.assign(button.style,{background:'#ff9a4f',color:'#191919',border:'1px solid #ff9a4f',
      borderRadius:'6px',padding:'8px 14px',minHeight:'44px',fontWeight:'700',whiteSpace:'normal'});
    block.append(...(direct ? [status] : [details,button,status]));
    if (parent.matches('ul, ol')) {
      const row=document.createElement('li');
      row.append(block);
      parent.prepend(row);
    } else parent.prepend(block);
    function show(result, vehicle='') {
      const title=document.createElement('strong');
      const body=document.createElement('p');
      const action=document.createElement('a');
      status.dataset.stkState=result.state;
      Object.assign(status.style,{border:'1px solid #ff6b1a',borderRadius:'8px',padding:'12px',marginBlock:'10px',backgroundColor:'#20242a',color:'#f4f5f6'});
      status.style.borderInlineStart='4px solid '+({valid:'#79cc9b',soon:'#ffad62',expired:'#ff787d'}[result.state]||'#ff6b1a');
      title.textContent=result.title;
      if (vehicle) {
        const name=document.createElement('p');
        name.textContent='Podle registru: '+vehicle+'.';
        status.replaceChildren(name,title);
      } else status.replaceChildren(title);
      body.textContent=result.copy;
      action.href=result.href;
      action.textContent=result.label;
      Object.assign(action.style,{display:'inline-flex',alignItems:'center',minHeight:'44px',color:'#ffad62',whiteSpace:'normal'});
      if (result.state==='soon' || result.state==='expired') Object.assign(action.style,{backgroundColor:'#ff9a4f',color:'#191919',paddingInline:'12px',borderRadius:'6px',fontWeight:'700'});
      status.append(body,action);
    }
    async function verify() {
      if (!valid() || button.disabled) return;
      button.disabled=true;
      status.textContent='Ověřuji model a platnost STK v českém registru…';
      const controller=typeof AbortController==='function' ? new AbortController() : null;
      const timeout=controller ? setTimeout(()=>controller.abort(),9000) : null;
      try {
        const response=await fetch('https://jasservis-vibe.pages.dev/api/asistent-vin',{
          method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({vin}),
          credentials:'omit',cache:'no-store',redirect:'error',referrerPolicy:'no-referrer',signal:controller?.signal
        });
        const data=await response.json();
        if (!valid()) return;
        if (response.ok && data.status==='found') {
          const brand=typeof data.brand==='string'?data.brand:'';
          const model=typeof data.model==='string'?data.model:'';
          const vehicle=model.toUpperCase().startsWith(brand.toUpperCase()+' ')?model:[brand,model].filter(Boolean).join(' ');
          show(stkResult(data.stkUntil),vehicle);
          return;
        }
        if (response.ok && data.status==='not-found') {
          show({state:'not-found',title:'Vůz se v registru nepodařilo najít',
            copy:'Český registr tento vůz nenašel. Zkontrolujte všech 17 znaků VIN, bez písmen I, O a Q.',
            label:'Napsat do servisu',href:'mailto:admin@jasservis.cz'});
        } else status.textContent='Údaje se teď nepodařilo ověřit. Zkuste to později nebo použijte přímý odkaz na registr.';
      } catch {
        if (valid()) status.textContent='Registr je teď nedostupný. Použijte přímý odkaz nebo to zkuste později.';
      } finally {
        clearTimeout(timeout);
        if (valid()) button.disabled=false;
      }
    }
    button.addEventListener('click',verify);
    return verify;
  }
  function vinResponse(details, selectedBrand) {
    if (!details || !czech) return;
    const guide = vinGuide && {...fromAnchor(vinGuide,selectedBrand),title:'Kde najdu VIN?'};
    const registry = {title:'Ověřit údaje v registru vozidel ČR',href:'https://dataovozidlech.cz/vyhledavani',description:'Veřejný registr Ministerstva dopravy'};
    const reply = (message,...items) => ({...answer(message,...items),noIntake:true,noTopicAI:true});
    const localNotice = 'Bez vašeho kliknutí se VIN nikam neodesílá.';
    if (details.prompt) return reply('Vložte sem celé 17znakové VIN. U známých typů vozů Volkswagen Group zobrazím model. '+localNotice,guide);
    if (details.invalid) return reply('Zkontrolujte VIN: má 17 znaků, bez písmen I, O a Q. Neúplný nebo chybný zápis nevyhodnotím.',guide);
    const {vin} = details;
    const maker = vin.slice(0,3);
    const type = vin.slice(6,8);
    const table = vinModelFamilies[maker];
    const model = table && (maker==='TMB'||vin.slice(3,6)==='ZZZ') && Object.hasOwn(table,type) ? table[type] : '';
    if (model) return {...reply('Podle typové části VIN odpovídá model '+model+'. Motor, výbavu ani rok výroby tímto neověřuji. '+localNotice,registry,guide),registryVin:vin};
    const make = vinMakes[maker];
    return {...reply((make ? 'Podle začátku VIN: '+make+'. ' : '')+
      'Přesný model tady neumím spolehlivě určit. U auta registrovaného v ČR ho můžete ověřit bez opětovného zadání VIN. '+localNotice,registry,guide), registryVin:vin};
  }

  // Check each side of a contrast separately; a denied symptom must
  // not hide a different, affirmative report in the same question.
  const symptomClauses = q => q.split(/\b(?:ale|avsak|zatimco|ovsem|nybrz)\b/);
  function sidewallBulge(q) {
    const bulge = /\b(?:boul(?:e|i|i?ck[auy]|emi)|sisk[auy]|vydu[tť]\w*|bubli[nň]\w*|hrbol\w*|vypouklin\w*|puchyr\w*|puchejr\w*|puchej[rz]\w*)\b/;
    return symptomClauses(q).some(clause=>{
      const hit = bulge.exec(clause);
      if (!hit || !/\b(?:pneu(?:mati[ck]\w*)?|gum(?:a|y|u|e|ou|ach)|bocnic\w*)\b/.test(clause)) return false;
      const before=clause.slice(0,hit.index);
      const after=clause.slice(hit.index+hit[0].length);
      return !/\b(?:bez|zadn(?:a|e|ou|y|eho|emu|em|ym|ych|ymi|ou)|nema\w*|nevid\w*|neni|nepozor\w*) (?:\w+ ){0,5}$/.test(before) &&
        !/^(?: (?!a |jen |pouze )\w+){0,4} (?:neni|nevid\w*|nepozor\w*)\b/.test(after);
    });
  }
  function cabinExhaust(q, make) {
    const exhaust=/\b(?:spalin\w*|(?:vyfukov\w*|vejfukov\w*) plyn\w*|(?:pach\w*|zapach\w*|smrad|puch) (?:z|po) (?:vyfuk\w*|vejfuk\w*)|(?:citim|citit|citime|citis|cucham|citela jsem|citil jsem|citila jsem) (?:jakoby |asi |trochu )?(?:v aute |ve voze |v kabine |uvnitr )?(?:vyfuk|vejfuk)(?! (?:drnci|bouch[a-z]*|klep[a-z]*|je deravy|rezne))|(?:smrdi|zapacha) (?:mi )?(?:to )?(?:v aute |ve voze |v kabine |v interieru |uvnitr |vevnitr )?(?:po |jako z )?(?:vyfuk\w*|vejfuk\w*)|(?:vyfuk\w*|vejfuk\w*) (?:uvnitr|vevnitr|v aute|ve voze|v kabine))\b/;
    const present=symptomClauses(q).some(clause=>{
      const hit=exhaust.exec(clause);
      if (!hit || !/\b(?:kabin\w*|interier\w*|uvnitr|vevnitr|v aute|ve voze|do auta|do vozu)\b/.test(clause)) return false;
      if (/\b(?:neunikaj\w*|nejdou|nejde|nepronik\w*|nejde o|nejsou|nedostava\w*) (?:\w+ ){0,3}(?:do auta|do vozu|do kabiny|spaliny|smrad)\b/.test(clause)) return false;
      const before=clause.slice(0,hit.index);
      const after=clause.slice(hit.index+hit[0].length);
      return !/\b(?:neciti\w*|necuch\w*|nesmrd\w*|nezapach\w*|zadn\w*|bez|nejsou|neni) (?:\w+ ){0,5}$/.test(before) &&
        !/^(?: (?!a |jen |pouze )\w+){0,4} (?:neciti\w*|nesmrd\w*|nezapach\w*|nejsou|neni)\b/.test(after);
    });
    const nearby = language === 'en'
      ? /\b(?:inside (?:the |my )?(?:cabin|car|vehicle)|in (?:the |my )?(?:cabin|car|vehicle))\b/
      : /\b(?:im (?:innenraum|auto|wagen|fahrzeug)|in der kabine)\b/;
    const foreign = language === 'en'
      ? /\b(?:exhaust (?:gases|fumes|smell|odou?r)|(?:smell|smells) (?:of |like )?exhaust)\b/
      : /\b(?:abgasgeruch|riech\w* (?:es )?nach abgas\w*|abgas\w* (?:im|in))\b/;
    const denied = language === 'en'
      ? /\b(?:no|without|not|don t|doesn t) (?:\w+ ){0,3}(?:exhaust|smell)\b/
      : /\b(?:kein\w*|ohne) (?:\w+ ){0,3}abgas\w*\b|\briech\w* (?:es )?nicht nach abgas\w*\b/;
    if (czech ? !present : !(language==='en' && q==='cabin fumes') && !q.split(/\b(?:but|aber|sondern)\b/).some(s=>nearby.test(s) && foreign.test(s) && !denied.test(s))) return;
    const guide={title:shopText('Spaliny v kabině: co udělat hned','Exhaust fumes in the cabin: what to do now','Abgase im Innenraum: erste Schritte'),href:guideHref('../rady-pro-ridice/spaliny-v-kabine/#article-now',make),description:ui.guide};
    return {...answer(shopText(
      'Bezpečně zastavte, vypněte motor a po bezpečném vystoupení dostaňte posádku na čerstvý vzduch. Dál nejeďte. Při bolesti hlavy, závrati nebo podezření na otravu volejte v Česku hned 155 nebo 112. Jinde v EU volejte 112.',
      'Stop safely, switch off the engine, and get everyone into fresh air as soon as it is safe to get out. Do not drive on. If anyone has a headache, feels dizzy, or may have been poisoned, call 155 in Czechia or 112 in the EU immediately.',
      'Halten Sie sicher an, stellen Sie den Motor ab und bringen Sie alle ins Freie, sobald ein sicheres Aussteigen möglich ist. Fahren Sie nicht weiter. Bei Kopfschmerzen, Schwindel oder Verdacht auf eine Vergiftung sofort 155 in Tschechien oder 112 in der EU wählen.'),guide),
      noIntake:true,noTopicAI:true,drivingAdvice:true,emergency:true};
  }

  function sidewallCut(q) {
    return symptomClauses(q).some(s => /\b(?:bok\w* (?:gum\w*|pneu\w*)|bocnic\w*)\b/.test(s) &&
      /\b(?:rozriznut\w*|prorezan\w*|proriznut\w*|roztrzen\w*)\b/.test(s) &&
      !/\b(?:neni|neni tam|bez|zadn\w*|nevidim)(?: \w+){0,3} (?:rozriznut\w*|prorezan\w*|proriznut\w*|roztrzen\w*)\b/.test(s));
  }

  function tyrePressureHazard(q, make) {
    const clauses = q.split(/\b(?:ale|avsak|zatimco|ovsem|nybrz|but|however|aber|jedoch|sondern)\b/);
    const tyres = {cs:/\b(?:pneu\w*|gum\w*)\b/,en:/\b(?:tyre|tire)s?\b/,de:/\b(?:reifen\w*|vorderreifen|hinterreifen|vorderrad|hinterrad)\b/};
    const full = {
      cs:/\b(?:(?:prazdn\w*|splaskl\w*) (?:(?:predn\w*|zadn\w*|lev\w*|prav\w*) ){0,2}(?:pneu\w*|gum\w*)|(?:pneu\w*|gum\w*)(?: (?:uz|mi|je|uplne|zcela|ted|predni|zadni)){0,6} (?:prazdn\w*|splaskl\w*|bez vzduchu))\b/,
      en:/\b(?:flat (?:(?:front|rear|left|right) ){0,2}(?:tyre|tire)|(?:tyre|tire) (?:is )?(?:now |completely )?(?:flat|out of air))\b/,
      de:/\b(?:platt\w* (?:(?:vorder\w*|hinter\w*) )?reifen|(?:reifen|vorderreifen|hinterreifen|vorderrad|hinterrad) (?:ist )?(?:ganz |vollig |komplett )?(?:platt|ohne luft))\b/
    };
    const denied = {
      cs:/\b(?:neni (?:uplne )?(?:prazdn\w*|splaskl\w*|bez vzduchu)|nejsou (?:prazdn\w*|splaskl\w*)|nemam (?:prazdn\w*|splaskl\w*)|zadn\w* (?:prazdn\w*|splaskl\w*)|co kdyby)\b/,
      en:/\b(?:no flat|not (?:completely )?flat|what if)\b/,
      de:/\b(?:kein\w* platt\w*|nicht platt|was ware wenn)\b/
    };
    const path = {title:shopText('Defekt pneumatiky: co udělat hned','Flat tyre: what to do now','Reifenpanne: erste Schritte'),
      href:guideHref('../rady-pro-ridice/defekt-pneumatiky/#article-now',make),description:ui.guide};
    const reply = message => ({...answer(message,path),noIntake:true,noTopicAI:true,drivingAdvice:true});
    if (clauses.some(s => full[language].test(s) && !denied[language].test(s))) return reply(shopText(
      'Na prázdné pneumatice dál nejeďte. Bezpečně zastavte a řiďte se návodem k rezervě nebo zavolejte asistenci.',
      'Do not drive on a flat tyre. Stop safely and follow the handbook for fitting the spare wheel, or call roadside assistance.',
      'Mit einem platten Reifen nicht weiterfahren. Halten Sie sicher an und folgen Sie der Anleitung für das Ersatzrad oder rufen Sie die Pannenhilfe.'));
    const loss = {
      cs:/\b(?:pomalu (?:uchazi|utika|unika)|uchazi|unika (?:mi )?(?:vzduch|tlak)|utika (?:mi )?(?:vzduch|tlak)|ztraci tlak|nedrzi tlak)\b/,
      en:/\b(?:slow (?:air )?leak|slow puncture|keeps losing (?:air|pressure)|(?:slowly )?losing (?:air|pressure))\b/,
      de:/\b(?:verliert (?:langsam |standig )?(?:luft|druck)|schleichend\w* luftverlust|langsam luft verliert)\b/
    };
    const noLoss = {
      cs:/\b(?:neuchazi|neutika|neunika|neztraci tlak|tlak neunika|co kdyby)\b/,
      en:/\b(?:not losing|no (?:slow )?(?:air )?leak|what if)\b/,
      de:/\b(?:verliert (?:keine luft|keinen druck)|kein\w* luftverlust|was ware wenn)\b/
    };
    const leaking = clauses.some((s,n) => !noLoss[language].test(s) && (
      (tyres[language].test(s) || czech && /\bu (?:(?:predniho|zadniho|leveho|praveho) ){0,2}kola\b/.test(s)) && loss[language].test(s) ||
      czech && n>0 && tyres.cs.test(clauses[n-1]) && /^\s*(?:mi |porad )?pomalu (?:utika|uchazi|unika)(?: (?:vzduch|tlak))?\s*$/.test(s)
    ));
    if (leaking) return reply(shopText(
      'Bezpečně zastavte a zkontrolujte tlak a stav pneumatiky. Pokud tlak dál klesá, pneumatika je poškozená nebo viditelně splasklá, dál nejeďte a volejte asistenci. Samotné dohuštění příčinu neodstraní.',
      'Stop safely and check the tyre pressure and condition. If pressure continues to drop or the tyre is damaged or visibly flat, do not drive on. Call roadside assistance. Adding air alone does not fix a leak.',
      'Halten Sie sicher an und prüfen Sie Reifendruck und Zustand. Sinkt der Druck weiter oder ist der Reifen sichtbar platt oder beschädigt, fahren Sie nicht weiter und rufen Sie die Pannenhilfe. Aufpumpen allein behebt kein Leck.'));
  }

  function additionalDrivingMessages(q, make, original) {
    const guide = (slug, title) => ({title,href:guideHref('../rady-pro-ridice/'+slug,make),description:ui.guide});
    const advice = (message,item) => ({...answer(message,item),noIntake:true,noTopicAI:true,drivingAdvice:true});
    if (!czech) {
      const fx = language==='en'
        ? /\b(?:front |windscreen |windshield )?wipers? (?:have |has )?(?:stopped working|failed|won t move|(?:are |is )?not working|(?:do not|don t|does not|doesn t) work)\b/
        : /\b(?:front)?scheibenwischer (?:sind |ist )?(?:im (?:starken )?regen )?(?:ausgefallen|stehen still|funktionier\w* nicht(?: mehr)?)\b|\bscheibenwischer geh\w* (?:im (?:starken )?regen )?nicht(?: mehr)?\b/;
      const rear = language==='en' ? /\b(?:rear|back) wipers?\b/ : /\bheck\w*wischer\b/;
      if (fx.test(q) && !rear.test(q))
        return advice(shopText('', 'If you cannot see clearly through the windscreen, stop safely and do not drive on. Do not drive in rain with failed front wipers. Call roadside assistance if the fault persists.',
          'Wenn Sie durch die Frontscheibe nicht mehr klar sehen, halten Sie sicher an und fahren Sie nicht weiter. Fahren Sie bei Regen nicht mit ausgefallenen Frontscheibenwischern. Rufen Sie bei anhaltender Störung die Pannenhilfe.'),
          guide('sterace-prestaly-stirat/#article-now',shopText('','Front wipers: what to do now','Frontscheibenwischer: erste Schritte')));
      return;
    }
    const clauses = symptomClauses(q);
    const reports = q.split(/\b(?:ale|avsak|zatimco|ovsem|nybrz)\b/);
    const vent = '(?:vydech\\w*|pruduch\\w*|ventilac\\w*|klimatizac\\w*)';
    const smokeAction = '(?:se (?:kouri|dymi)|(?:jde|vali se|stoupa|unika) (?:husty )?(?:kour|dym)|(?:se )?vali (?:husty )?(?:kour|dym))';
    const ventSmoke = new RegExp('\\b(?:z|ze|od) ' + vent + ' (?:mi )?' + smokeAction + '\\b');
    if (reports.some(x => ventSmoke.test(x) && !/\b(?:nevidim|uz nejde|uz se nekouri|nedymi|zadny kour|co kdyby)\b/.test(x)))
      return {...advice('Bezpečně zastavte, vypněte pohon a všichni opusťte vůz. Vzdalte se od něj a z bezpečného místa volejte 150 nebo 112. Nečekejte, jestli kouř zmizí.',
        guide('kour-nebo-pozar-auta/#article-now','Kouř z výdechů ventilace: co udělat hned')),emergency:true};
    if (reports.some(x => /\bcerven\w* (?:kontrolk\w* |vystrah\w* |varovan\w* |hlasen\w* )?(?:zavad\w* )?elektrick\w* pohon\w*\b/.test(x) &&
        !/\b(?:nesviti|neblika|bez cerven\w*|zadn\w* cerven\w*|cervena nesviti)\b/.test(x)))
      return advice('Bezpečně zastavte, vypněte pohon a dál nejeďte ani nenabíjejte. Zavolejte asistenci a do vysokonapěťových částí nezasahujte. Při kouři nebo požáru opusťte vůz, vzdalte se a volejte 112.',
        guide('elektromobil-omezil-vykon/#article-now','Červená výstraha elektrického pohonu'));
    if (reports.some(x => /\bp0016(?:00)?\b/.test(x) && /\b(?:kovov\w* chrast\w*|siln\w* chrast\w*|kovov\w* klep\w*)\b/.test(x) &&
        !/\b(?:nemam p0016|bez p0016|nechrasti|neklepe|zadn\w* (?:kovov\w* )?chrast\w*)\b/.test(x)))
      return advice('Bezpečně zastavte, vypněte motor a znovu ho nestartujte. Silné kovové chrastění spolu s P0016 vyžaduje kontrolu časování; samotný kód neurčuje vadný díl. Zavolejte asistenci.',
        guide('kdy-menit-rozvody/#timing-correlation','Kovové chrastění a kód P0016'));
    if (reports.some(x => /\b(?:kolo\w*|brzd\w*|kotouc\w*)\b/.test(x) &&
        /\b(?:hork\w*|rozpal\w*|prehrat\w*|pali\w*)\b/.test(x) &&
        /\b(?:spalenin\w*|smrdi|zapach\w*)\b/.test(x) &&
        !/\b(?:neni (?:nezvykle )?hork\w*|nehreje|necitim\w*|zadn\w* zapach\w*)\b/.test(x)))
      return advice('Bezpečně zastavte a dál nejeďte. Na horké kolo ani brzdy nesahejte a nechlaďte je vodou. Zavolejte asistenci; při kouři nebo plamenech se vzdalte a volejte 150 nebo 112.',
        guide('jedno-kolo-je-nezvykle-horke/#article-action','Horké kolo a zápach spáleniny'));
    if (reports.some(x => /\bcerven\w* (?:kontrolk\w*|vystrah\w*|hlasen\w*) (?:prehrat\w*|prehriv\w*)\b/.test(x) &&
        !/\b(?:nesviti|neblika|bez cerven\w*|zadn\w* cerven\w*)\b/.test(x)))
      return advice('Bezpečně zastavte, vypněte motor a dál nejeďte. Horkou expanzní nádobku neotvírejte. Řiďte se přesným hlášením vozu a zajistěte odbornou pomoc.',
        guide('motor-se-prehriva/#article-now','Červená výstraha přehřátí'));
    if (reports.some(x => /\bprask(?:l\w*|ne) (?:mi )?(?:hlinikov\w* )?ventil(?:ek|k\w*)\b/.test(x) &&
        /\b(?:hlinikov\w* ventil\w*|tpms|senzor\w* tlaku|pneu\w*|kolo)\b/.test(x) &&
        !/\b(?:nepraskl\w*|neunika|opravili|netesni uz ne)\b/.test(x)))
      return advice('Pokud ventilek skutečně praskl nebo pneumatika ztrácí tlak, bezpečně zastavte a dál nejeďte. Neřešte to resetem TPMS. Zajistěte pomoc s výměnou kola nebo odtah.',
        guide('defekt-pneumatiky/#article-now','Prasklý ventilek a únik tlaku'));
    if (reports.some(x => /\b(?:nasel|nasli|objevil\w*|jsou|mam|zjistil\w*)\b/.test(x) &&
        /\b(?:pilin\w*|spon\w*)\b/.test(x) &&
        /\b(?:naft\w*|palivov\w* filtr\w*|naftov\w* filtr\w*)\b/.test(x) &&
        !/\b(?:nenasel|nenasli|nebyl\w*|zadn\w*|nejsou|nemam)\b/.test(x)))
      return advice('Pokud už vůz stojí, nestartujte. Jestli ještě jedete, bezpečně zastavte a vypněte motor. Vysokotlaké vedení neotvírejte. Domluvte odbornou kontrolu nebo odtah; z pilin samotných nelze určit rozsah poškození.',
        guide('auto-ztraci-vykon/#practice-rail-debris','Kovové částice v naftě: nestartujte'));
    // A real gas smell in a CNG vehicle outranks the maintenance guide.
    // Evaluate each contrast separately so a denied smell cannot hide a real leak.
    const cng = /\b(?:cng|g tec|tgi|zemni\w* plyn\w*)\b/;
    // Czech lets a location precede the object and lets “plyn” precede “cítit”.
    const gasLocation = '(?:(?:v|ve|u|od|pod|za) (?:kabin\\w*|aut\\w*|voz\\w*|garaz\\w*|nadrz\\w*|kapot\\w*|motor\\w*))';
    const gasNoun = '(?:zemni(?:ho)? )?plyn(?:u|em)?';
    const gasSmellWordOrder = new RegExp(
      '\\b(?:(?:citim|citime|citit) (?:mi )?' + gasLocation + ' ' + gasNoun +
      '|' + gasNoun + ' (?:je )?(?:' + gasLocation + ' )?(?:citit|citim|citime))\\b');
    const gasReport = /\b(?:(?:citim\w*|citit|citime) (?:mi |silne |slabe |zemni )?plyn(?:u|em)?|(?:zapach|puch|smrad) (?:zemniho )?plynu|(?:smrdi|zapacha) (?:to )?plynem|(?:unika|unik) (?:mi )?(?:zemniho? )?plyn(?:u)?|plyn (?:mi )?unika)\b/;
    const deniedGas = /\b(?:neciti\w*|necitit|neunika|neunikal\w*|bez|zadny|zadne|zadnou|neni) (?:\w+ ){0,3}(?:plyn\w*|zapach\w*|unik\w*)\b|\bplyn (?:citit )?(?:neni|neunika|necitim\w*)\b/;
    if (cng.test(q) && clauses.some(x=>(gasReport.test(x) || gasSmellWordOrder.test(x)) && !deniedGas.test(x)))
      return {...advice('Bezpečně zastavte, vypněte motor a znovu nestartujte. Všichni vystupte a vzdalte se od vozu. Nekuřte, nepoužívejte oheň a s plynovým rozvodem nemanipulujte. Z bezpečného místa volejte 112 a řekněte, že jde o podezření na únik z vozu na CNG.',
        guide('cng-spatne-startuje-nebo-cuka/#article-now','Podezření na únik CNG: co udělat hned')),emergency:true};
    // Bind active smoke to the 12 V cable/terminal or battery, not to an unrelated mention.
    const batterySmokeSource = '(?:(?:(?:svork\\w*|kabel\\w*) (?:od |u |z )?)?(?:12v )?(?:bateri\\w*|akumulator\\w*))';
    const batterySmoke = new RegExp(
      '\\b(?:' + batterySmokeSource + ' (?:mi )?(?:kouri|dymi)(?! (?:z vyfuku|z topeni))|' +
      '(?:z|ze|od) ' + batterySmokeSource + ' (?:mi )?(?:se (?:kouri|dymi)|(?:jde|stoupa|unika) (?:husty )?(?:kour|dym))|' +
      '(?:kour|dym) (?:jde |stoupa |unika )?(?:z|ze|od) ' + batterySmokeSource + '(?! (?:uz |mi )?(?:nejde|neunika|nestoupa|neni|ustal|prestal|nevidim)))\\b');
    if (clauses.some(x => batterySmoke.test(x) &&
        !/\b(?:(?:nevidim|zadny|bez) (?:husty )?(?:kour|dym)|(?:kouri|dymi) se uz ne)\b/.test(x)))
      return {...advice('Bezpečně zastavte. Všichni opusťte vůz a vzdalte se od něj. V Česku volejte 150 nebo 112. Kapotu nezvedejte a baterie ani kabelů se nedotýkejte.',
        guide('kour-nebo-pozar-auta/#article-now','Kouř u baterie: co udělat hned')),emergency:true};

    if (/\b(?:kour|dym) (?:z motoru|zpod kapoty) (?:uz nejde|uz ustal|ustal|prestal)\b/.test(original) &&
        /\b(?:muzu|mohu|mam|lze) (?:dal jet|jet dal|pokracovat|znovu nastartovat)\b/.test(q))
      return {...advice('Bezpečně zastavte, pokud ještě jedete. Dál nejeďte a motor znovu nestartujte. To, že kouř ustal, neznamená, že je závada pryč. Z bezpečného místa zavolejte asistenci. Pokud se kouř nebo plameny vrátí, držte se dál od auta a v Česku volejte 150 nebo 112.',
        guide('kour-nebo-pozar-auta/#article-now','Kouř z motoru: co udělat hned')),emergency:true};

    const steeringRed = /\b(?:cerven\w* (?:kontrolk\w* |vystrah\w* )?(?:volant\w*|posilovac\w*|rizen\w*)|(?:volant\w*|kontrolk\w* rizeni) (?:sviti |blika )?cervene)\b/;
    const noSteeringRed = /\b(?:nesviti|neblika|bez cerven\w*|uz nesviti|cerven\w* (?:kontrolk\w* )?volant\w* neni)\b/;
    if (clauses.some(x => steeringRed.test(x) && !noSteeringRed.test(x) && !/\b(?:zamek|elv|zamcen\w*)\b/.test(x)))
      return advice('Bezpečně zastavte a dál nejeďte. Při červené výstraze řízení nebo ztuhlém volantu zavolejte asistenci. Příčinu neurčujte podle kontrolky.',
        guide('volant-za-jizdy-ztezkne/#article-now','Výstraha posilovače řízení: co udělat hned'));
    if (clauses.some(x => /\b(?:zamlz\w*|zapar\w*|orosen\w*)\b/.test(x) &&
        /\b(?:nic nevidim|nevidim (?:ven|pres|vubec|na cestu|na silnici)|nevidim na cestu|nevidim dobre|neni videt na cestu|ztratil\w* vyhled)\b/.test(x)))
      return advice('Bezpečně zpomalte a zastavte, jakmile to jde. Pokud nevidíte dobře přes čelní sklo, dál nejeďte. Odmlžení a přívod čerstvého vzduchu nastavte podle návodu.',
        guide('opakovane-zamlzena-skla/#article-action','Zamlžené čelní sklo: obnovte výhled'));
    if (clauses.some(x => /\b(?:nafta|palivo) (?:mi )?(?:stoji|je|se hromadi) (?:mi )?(?:kolem|u|pod) (?:vstrikovac\w*|prepadov\w* hadic\w*)\b/.test(x) &&
        !/\b(?:uz neni|neni|jen stopa|stopa po servisu)\b/.test(x)))
      return {...advice('Bezpečně zastavte, vypněte motor a znovu ho nestartujte. Unikajícího paliva se nedotýkejte. Vzdalte se od vozu a zajistěte asistenci. Při kouři nebo plamenech volejte 150 nebo 112.',
        guide('louze-pod-autem/#article-tdi-injector-return','Nafta kolem vstřikovačů: co udělat hned')),emergency:true};
    const runningEngineStall = /\b(?:zhasl|zhasnul|zhasne|chcipl|chcipnul|chcipne|zdechl|zdechnul|zdechne|zhasina|chcipa|zdecha)\b/;
    const engineOrCar = /\b(?:motor\w*|auto|vuz|vozidlo|tdi|tsi|tfsi|dodavk\w*)\b/;
    if (clauses.some(x => /\b(?:za jizdy|pri jizde|behem jizdy|pri predjizdeni|pri predjeti)\b/.test(x) &&
        runningEngineStall.test(x) && engineOrCar.test(x) &&
        !/\b(?:nezhas\w*|nechcip\w*|nezdech\w*|jen kontrolk\w*|start stop)\b/.test(x) &&
        (!/\b(?:kontrolk\w*|displej\w*|svetl\w*|blinkr\w*)\b/.test(x) ||
          /\b(?:motor|auto|vuz|tdi|tsi|tfsi) (?:mi |nahle |uplne ){0,2}(?:zhasl|zhasnul|zhasne|chcipl|chcipnul|chcipne|zdechl|zdechnul|zdechne|zhasina|chcipa)\b/.test(x))))
      return advice('Udržte kontrolu nad vozem a bezpečně zastavte. Pokud to lze bezpečně, zapněte výstražná světla. Dál nejeďte jen proto, že motor znovu nastartoval. Zajistěte odbornou pomoc.',
        guide('motor-za-jizdy-zhasl/#article-now','Motor za jízdy zhasl: co udělat hned'));
    const batteryCable = /\b(?:svork\w*|kabel\w*|vodic\w*|pask\w*)\b/;
    const starterPower = /\b(?:bateri\w*|akumulator\w*|kostric\w*|starter\w*|alternator\w*|silov\w*|plusov\w*)\b/;
    const overheatedCable = /\b(?:hork[eyao]|rozpalen\w*|zhav\w*|nataven\w*|roztaven\w*|tavi|tavej\w*|jiskri|vyhrel\w*|spalen\w*)\b/;
    const deniedOverheat = /\b(?:(?:neni|nebyl\w*) (?:uz |vubec )?(?:hork\w*|rozpalen\w*|nataven\w*|spalen\w*)|(?:hork\w*|rozpalen\w*|nataven\w*) (?:neni|nebyl\w*))\b/;
    if (clauses.some(x => batteryCable.test(x) && starterPower.test(x) && overheatedCable.test(x) && !deniedOverheat.test(x)))
      return advice('Bezpečně zastavte, pokud ještě jedete. Vypněte motor, dál nestartujte a kabelu ani svorky se nedotýkejte. Zavolejte asistenci. Pokud vidíte kouř nebo plameny, vystupte, vzdalte se od vozu a v Česku volejte 150 nebo 112.',
        guide('auto-nestartuje/#article-power-grounds','Přehřátý kabel baterie: co udělat hned'));

    const bonnetOpen = /\b(?:(?:hlasi|ukazuje|pise|sviti) (?:mi |porad |stale |varovani ){0,3}(?:otevren\w*|nedovren\w*|spatne zavren\w*) kapot\w*|kapot\w* (?:se )?(?:mi )?(?:otevrel\w*|odjistil\w*|vyskocil\w*) (?:za jizdy|pri jizde)|(?:za jizdy|pri jizde) (?:se )?(?:mi )?(?:otevrel\w*|odjistil\w*|vyskocil\w*) kapot\w*)\b/;
    if (clauses.some(x => bonnetOpen.test(x) && !/\b(?:nehlasi|nesviti|uz zhasl\w*)\b/.test(x)))
      return advice('Bezpečně zastavte. Po odstavení ověřte, že je kapota skutečně zajištěná podle návodu. Pokud nejde správně zavřít nebo výstraha trvá, dál nejeďte a zavolejte asistenci. Nepředpokládejte, že jde jen o spínač.',
        guide('sterace-prestaly-stirat/#article-hood-contact','Výstraha otevřené kapoty: co udělat hned'));
    const brakeLamps = /\b(?:brzdovk\w*|brzdov\w* svetl\w*)\b/;
    const lampsStuckOn = /\b(?:sviti (?:porad|stale|trvale|i bez brzdeni)|(?:porad|stale|trvale) sviti|nezhasin\w*|nezhasn\w*)\b/;
    if (clauses.some(x => brakeLamps.test(x) && lampsStuckOn.test(x) && !/\b(?:nesviti|nebyl\w*)\b/.test(x)))
      return advice('Pokud brzdová světla svítí i bez sešlápnuté brzdy, bezpečně zastavte a dál nejeďte. Řidiči za vámi nemohou poznat, kdy brzdíte. Zavolejte asistenci. Z projevu samotného nelze určit vadný díl.',
        guide('nesviti-brzdova-svetla-auta/#article-brake-pedal-signal','Trvale svítící brzdová světla: co udělat hned'));
    if (clauses.some(x => /\b(?:drazkov\w* remen\w*|remen\w* (?:alternator\w*|prislusenstv\w*))\b/.test(x) &&
        /\b(?:praskl\w*|spadl\w*|pretrh\w*|utrhl\w*|roztrep\w*)\b/.test(x) &&
        !/\b(?:nepraskl\w*|nepretrh\w*|nespadl\w*)\b/.test(x)))
      return advice('Bezpečně zastavte, vypněte motor a znovu nestartujte. S poškozeným nebo spadlým řemenem dál nejeďte, zavolejte asistenci.',
        guide('kontrolka-dobijeni-za-jizdy/#article-alternator-overrunning-pulley','Poškozený drážkový řemen: co udělat hned'));
    const carrierLights = /\b(?:svetl\w*|blinkr\w*|smerov\w*)\b/;
    const carrier = /\b(?:nosic\w* kol|prives\w*|karavan\w*)\b/;
    if (clauses.some(x=>carrier.test(x) && carrierLights.test(x) &&
        /\b(?:za jizdy|pri jizde|behem jizdy|na dalnici)\b/.test(x) &&
        /\b(?:zhasl\w*|nesvit\w*|nefungu\w*|vypadl\w*|prestal\w* svitit)\b/.test(x)))
      return advice('Bezpečně zastavte. S nefunkčními předepsanými světly přívěsu nebo nosiče dál nejeďte. Zástrčku kontrolujte až po odstavení mimo provoz. Pokud výpadek bezpečně nevyřešíte, zavolejte asistenci.',
        guide('nesviti-svetla-privesu-nebo-nosice-kol/#article-now','Výpadek světel nosiče nebo přívěsu za jízdy'));

    const stopDisplay = /\b(?:bezpecne (?:odstavte|zastavte)(?: vozidlo| vuz| auto)?|(?:vuz|vozidlo|auto) (?:ihned )?odstavte|nepokracujte v jizde)\b/;
    const deniedStop = /\b(?:nehlasi|nepise|neukazuje|neni tam|bez pokynu|bez hlaseni|zadn\w* (?:hlaseni|pokyn))\b/;
    const explicitStop = /\b(?:ihned|okamzite) zastavte\b|\b(?:pise|hlasi|ukazuje) (?:mi )?(?:abych|abychom) (?:ihned|okamzite|bezpecne) zastavil\w*\b/;
    const redElectric = /\bcerven\w* (?:kontrolk\w* (?:dobijen\w*|bater\w*)|bater\w*|dobijen\w*)\b/;
    if (clauses.some(s => /\b(?:elektrick\w* system\w*|elektrick\w* pohon\w*|napajen\w*)\b/.test(s) && stopDisplay.test(s) && !deniedStop.test(s)) ||
        clauses.some(s=>redElectric.test(s) && explicitStop.test(s) && !deniedStop.test(s)))
      return advice('Pokyn k odstavení berte vážně: jakmile je to bezpečné, zastavte a dál nejeďte. Řiďte se celým hlášením na displeji a zavolejte asistenci. Z hlášení samotného nelze určit příčinu.',
        {title:'Pomoc při poruše na cestě',href:'../pomoc/',description:ui.guide});
    const wipeFailure = /\b(?:prestal[oy] (?:mi )?(?:fungovat|stirat)|(?:nefunguj\w*|nestira\w*)|(?:(?:oba|obe) (?:ramena|sterac\w*)|sterac\w*) stoj\w*)\b/;
    const frontWiping = /\b(?:predn\w* (?:sterac\w*|stirani)|stirani (?:celniho|predniho) skla)\b/;
    if (clauses.some(s => (frontWiping.test(s) || /\bsterac\w*\b/.test(s)) && wipeFailure.test(s) &&
        (!/\bzadni\w*\b/.test(s) || /\bpredn\w* (?:sterac\w*|stirani) (?:mi )?(?:nefunguj\w*|nestira\w*|prestal[oy] fungovat)\b/.test(s)) &&
        !/\b(?:jen automat\w*|destov\w* senzor\w*)\b/.test(s)))
      return advice('Pokud přes čelní sklo dobře nevidíte, bezpečně zastavte a dál nejeďte. Za deště s nefunkčními předními stěrači nevyjíždějte. Pokud závada trvá, zavolejte asistenci.',
        guide('sterace-prestaly-stirat/#article-now','Nefunkční stěrače: co udělat hned'));
    if (clauses.some(s => /\b(?:pedal spojky|spojkov\w* pedal) (?:se )?(?:mi )?(?:(?:pada|propad\w*) (?:az )?(?:na podlahu|k podlaze|na zem)|nevraci|zustava dole)\b/.test(s)))
      return advice('Pokud spojkový pedál padá k podlaze nebo zůstává dole, bezpečně zastavte a dál nejeďte. Řadicí páku netlačte silou a zavolejte asistenci.',
        guide('spojkovy-pedal-se-nevraci/#article-now','Propadající se spojkový pedál'));
    const motorLamp = /\b(?:kontrolk\w* motoru|(?:oranzov\w*|zlut\w*) motor|check engine)\b/;
    if (!/\b(?:netahne|ztrac\w* vykon|nejede do otacek|nouzov\w* rezim)\b/.test(q) && clauses.some(s => motorLamp.test(s) && /\bblik\w*\b/.test(s) && !/\b(?:neblika|nesviti|uz zhasl\w*)\b/.test(s)))
      return advice('Pokud kontrolka motoru po nastartování dál bliká, bezpečně zastavte. Pokud motor škube nebo ztrácí výkon, dál nejeďte a volejte asistenci. Jinak ověřte přesné hlášení v návodu a při nejasnostech volejte asistenci.',
        guide('sviti-nebo-blika-kontrolka-motoru/#article-action','Blikající kontrolka motoru'));
  }

  function ambiguousPedal(q) {
    if (!czech || !/^(?:pedal (?:se )?(?:mi )?(?:propada|pada|propadl|jde) (?:az )?(?:k podlaze|na podlahu|na zem))$/.test(q)) return;
    return {...answer('Za jízdy nepište. Ať jde o spojkový nebo brzdový pedál, bezpečně zastavte a dál nejeďte. Zajistěte odtah. Až budete v bezpečí, upřesněte prosím, který pedál se propadá.',
      {title:'Propadající se brzdový pedál',href:'../rady-pro-ridice/brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action',description:ui.guide}),
      noIntake:true,drivingAdvice:true};
  }

  function individualLamp(q, make) {
    if (!czech) return;
    const brakeGuide = {title:'Brzdy: kdy zastavit',href:guideHref('../rady-pro-ridice/brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action',make),description:ui.guide};
    const reply = (label,message,link,urgent=false) => ({label,result:{...answer(message,link),noIntake:true,noTopicAI:true,drivingAdvice:urgent}});
    const mentioned = /\b(?:sviti|rozsvitil\w*|blika|nehasne|nezhasin\w*|nezhasl\w*|kontrolk\w*|vystrah\w*|hlas\w*|chyb\w*|poruch\w*|zavad\w*)\b/;
    const stability = /\b(?:abs|esp|esc)\b/;
    const restraint = /\b(?:air ?bag\w*|srs|predpinac\w* pas\w*)\b/;
    const pads = /\b(?:(?:opotreb\w*|sjet\w*|zkontroluj\w*) (?:brzdov\w* )?destic\w*|(?:brzdov\w* )?destic\w* (?:opotreb\w*|sjet\w*)|kontrolk\w* (?:brzdov\w* )?destic\w*)\b/;
    const redBrakeLamp = /\b(?:cerven\w* (?:(?:kontrolk\w*|vystrah\w*|symbol) )?brzd(?:y|ova|ove|ovou)?|brzdov\w* kontrolk\w* (?:sviti )?cervene)\b/;
    const redAirbagLamp = /\b(?:cerven\w* (?:(?:kontrolk\w*|vystrah\w*|symbol) )?(?:air ?bag\w*|srs)|(?:air ?bag\w*|srs) (?:sviti|blika) cervene)\b/;
    if (/\b(?:passenger air ?bag off|air ?bag (?:spolujezdce )?(?:off|vypnut\w*))\b/.test(q) &&
        !/\b(?:poruch\w*|zavad\w*|chyb\w*|cerven\w*)\b/.test(q))
      return reply('Vypnutý airbag spolujezdce','„PASSENGER AIR BAG OFF“ oznamuje vypnutý airbag spolujezdce. Není to totéž co kontrolka poruchy SRS. V návodu ověřte, kdy má tento údaj svítit; pokud vypnutí neočekáváte nebo hlášení neodpovídá nastavení, domluvte kontrolu.',diagnosticService);
    const clauses = q.split(/\b(?:ale|zaroven|a pokud|zatimco)\b|\ba (?=(?:sviti|blika|rozsvitil\w*|abs|esp|esc|air ?bag\w*|srs)\b)/).filter(part=>!/\b(?:nesviti|neblika|zadn\w* kontrolk\w*)\b/.test(part));
    const active = clauses.join(' ');
    if ((stability.test(active) || pads.test(active)) && redBrakeLamp.test(active))
      return reply('Červená výstraha brzd','Bezpečně zastavte a dál nejeďte. Červená výstraha brzd má přednost před ostatními kontrolkami. Zavolejte asistenci.',brakeGuide,true);
    const seatAirbagContext = /\b(?:posun\w*|posouv\w*|vysav\w*|uklid\w*)\b/.test(active) && /\b(?:sedadl\w*|sedack\w*|vysav\w*|uklid\w*)\b/.test(active);
    const airbagGuide = seatAirbagContext
      ? {title:'Po posunutí sedadla svítí kontrolka airbagu',href:'../rady-pro-ridice/sviti-airbag-po-posunuti-sedadla/#article-now',description:ui.guide}
      : diagnosticService;
    if (redAirbagLamp.test(active))
      return reply('Červená výstraha airbagu nebo SRS','Jakmile to bude bezpečné, zastavte. Přečtěte celé hlášení a řiďte se návodem k vozu. Červená výstraha může znamenat závadu zádržného systému; další postup ověřte se servisem nebo asistencí. Airbag ani předpínače nerozebírejte.',airbagGuide,true);
    if (restraint.test(active) && mentioned.test(active))
      return reply('Kontrolka airbagu nebo SRS','Pokud kontrolka po startu nezhasne nebo se rozsvítí za jízdy, zádržný systém nemusí fungovat správně. Opište přesné hlášení i barvu a domluvte odbornou kontrolu. Airbag ani předpínače nerozebírejte.',airbagGuide);
    if (pads.test(active) && mentioned.test(active))
      return reply('Kontrolka brzdových destiček','Domluvte co nejdříve kontrolu brzdových destiček a kotoučů. Z kontrolky nelze určit, kolik kilometrů ještě můžete ujet. Pokud se zhoršilo brzdění, slyšíte kovové drhnutí nebo současně svítí červená výstraha brzd, bezpečně zastavte a dál nejeďte.',brakeGuide);
    const secondary = /\b(?:tpms|tlak\w* (?:v )?pneumatik\w*|auto ?hold)\b/;
    const combinedReport = /\b(?:sviti|blika\w*|rozsvitil[ayoe]?(?: se)?|naskocil[ayoe]?|vyskocil[ayoe]?|hlasi|ukazuje|zobrazuje|nefunguje|je nedostupn\w*)\b/;
    if (/\babs\b/.test(active) && /\b(?:esc|esp)\b/.test(active) && secondary.test(active) && combinedReport.test(active)) {
      const multiple = {title:'ABS, ESC a další výstrahy najednou',href:guideHref('../rady-pro-ridice/huceni-od-kola-za-jizdy/#article-abs-multiple-warnings',make),description:ui.guide};
      if (/\b(?:cerven\w* (?:pokyn\w* )?stop|(?:pise|hlasi|ukazuje) (?:mi )?(?:cerven\w* )?stop|na displeji (?:je |sviti )?stop)\b/.test(active) &&
          !/\b(?:bez|zadn\w*|neni|nehlasi|nepise) (?:cerven\w* )?(?:pokyn\w* )?stop\b/.test(active))
        return reply('Pokyn STOP při souběhu výstrah','Bezpečně zastavte a dál nejeďte. Při pokynu STOP zavolejte asistenci. Zhasnutí výstrahy po restartu neznamená, že je závada odstraněná.',multiple,true);
      const burntWheel = /\b(?:(?:pachn\w*|zapach\w*|smrdi|citim) (?:mi )?(?:po )?spalenin\w* (?:od|z) kola|(?:od|z) kola (?:mi )?(?:jde|je citit|citim) (?:pach |zapach )?spalenin\w*|(?:od|z) kola (?:to )?(?:smrdi|pachne|zapacha) (?:po )?spalenin\w*)\b/.test(active);
      if (burntWheel || /\b(?:kolo (?:je )?(?:nezvykle |velmi |hodne )?(?:horke|rozpalen\w*)|(?:nezvykle |velmi |hodne )?(?:horke|rozpalen\w*) kolo|(?:siln\w* kovov\w*|kovov\w* siln\w*) drhn\w*|vyrazne tahne|(?:splaskl\w*|prazdn\w*|poskozen\w*) pneumat\w*)\b/.test(active) &&
          !/\b(?:kolo neni|neni horke|netahne|neni poskozen\w*)\b/.test(active))
        return reply('Závažný příznak při výstraze ABS nebo ESC','Bezpečně zastavte a dál nejeďte. Zavolejte asistenci. Horkého kola ani brzdy se nedotýkejte. Při kouři či plamenech vůz opusťte, vzdalte se a volejte 112.',multiple,true);
      return reply('Souběh výstrah ABS a ESC','Bezpečně zastavte a přečtěte přesné hlášení. Při červené výstraze brzd, pokynu STOP nebo zhoršeném brzdění dál nejeďte a volejte asistenci. Pokud svítí jen žluté výstrahy, změřte tlak a zkontrolujte stav všech pneumatik. Opatrně do servisu, pouze pokud to dovolují návod i podmínky, brzdy a řízení fungují normálně a pneumatiky jsou v pořádku. Při pochybnostech zvolte asistenci. Souběh výstrah sám o sobě neurčuje vadný díl.',multiple,true);
    }
    if (stability.test(active) && mentioned.test(active)) {
      if (/\b(?:esp|esc)\b/.test(active) && !/\babs\b/.test(active))
        return reply('Kontrolka ESP nebo ESC','Bliká jen krátce při prokluzu, nebo svítí trvale? Krátké blikání může být zásah stabilizace. Trvalý svit může podle hlášení znamenat vypnutí nebo závadu. Ověřte přesný text v návodu a při nečekané výstraze domluvte kontrolu.',diagnosticService);
      return reply('Kontrolka ABS nebo ESP','Svítí ABS, ESP, nebo obě? Opište přesné hlášení a jeho barvu. Při závadě nemusí být protiblokovací nebo stabilizační funkce dostupná. Pokud současně svítí červená výstraha brzd nebo vůz hůř brzdí, bezpečně zastavte a dál nejeďte; jinak postupujte podle návodu a domluvte kontrolu.',diagnosticService);
    }
  }

  // Short, current reports only. No substring matching on negated or hypothetical events.
  function shortHazard(raw, make) {
    if (!czech) return;
    if (raw==='motor sa prehrieva') return criticalDrivingWarning('motor se prehriva',make).result;
    const q = raw.replace(/^(?:dtc |chyba )?[pbcu] ?[0-3][a-f0-9]{3}(?: ?[a-f0-9]{2})? (?:a )?/,'')
      .replace(/ (?:a )?(?:dtc |chyba )?[pbcu] ?[0-3][a-f0-9]{3}(?: ?[a-f0-9]{2})?$/,'')
      .replace(/^(?:pomoc|prosim|ted|prave|za jizdy) /,'')
      .replace(/ (?:co mam delat|co ted|muzu jet|kolik stoji oprava)$/,'');
    if (/^(?:smrdi mi neco spaleneho od kola|smrdi brzdy|spalene brzdy|smrdi mi brzdy)$/.test(q)) return {...guideTurn(make,"jedno-kolo-je-nezvykle-horke/","Zápach od kola","Bezpečně zastavte a dál nejeďte. Nedotýkejte se horkého kola. Při kouři vystupte, vzdalte se od vozu a volejte 112. Jinak zajistěte odtah."),drivingAdvice:true,emergency:true};
    const stop = (slug,title,message) => ({...guideTurn(make,slug+'/'+(slug==='defekt-pneumatiky' && q.includes('praskla')?'#article-burst':slug.startsWith('brzdovy-')||slug==='elektromobil-neni-pripraveny-k-jizde'?'#article-action':slug==='karticka-rychle-pomoci'?'':'#article-now'),title,message),
      drivingAdvice:true, emergency:/\b(?:112|155)\b/.test(message)});
    if (/^(?:nemuzu zastavit|nemohu zastavit|nejde zastavit auto|nemuzu zabrzdit|nemuzu auto zastavit|nejde mi zabrzdit)$/.test(q))
      return stop('brzdovy-pedal-ztvrdl-nebo-se-propada','Nelze zastavit','Za jízdy nepište. Zapněte výstražná světla, držte směr a postupně podřazujte, pokud to vůz umožňuje. Nechte spolujezdce volat 112. Po zastavení zajistěte odtah.');
    if (/^(?:nemuzu|nemohu) (?:zatocit|ridit)$/.test(q))
      return stop('volant-za-jizdy-ztezkne','Ztráta řízení','Za jízdy nepište. Držte volant, plynule zpomalte a bezpečně zastavte. Nevypínejte za jízdy zapalování. Dál nejeďte. Při ohrožení volejte 112.');
    if (/^(?:auto )?kouri (?:se )?(?:mi )?z motoroveho prostoru$/.test(q))
      return stop('kour-nebo-pozar-auta','Kouř z motorového prostoru','Bezpečně zastavte, vypněte motor, všichni vystupte a vzdalte se od kouře. Neotvírejte kapotu. Z bezpečí volejte 112.');
    if (/^(?:trakcni baterie je poskozena|poskozena hv baterie)$/.test(q))
      return stop('elektromobil-neni-pripraveny-k-jizde','Poškození baterie','Vzdalte se od vozu. Nedotýkejte se baterie, nezapínejte vůz a nenabíjejte jej. Při kouři, zahřívání nebo nebezpečí volejte 112. Zajistěte odbornou pomoc.');
    if (/^(?:ne nesviti zlute ale cervene|rozsvitilo se neco cerveneho|neco cerveneho sviti|neznama cervena kontrolka)$/.test(q))
      return {...answer('Bezpečně zastavte. Dokud význam neznáte, dál nejeďte. Až budete v bezpečí, jak symbol vypadá?'),drivingAdvice:true,noIntake:true,noTopicAI:true,clarification:{guideTurn:true,label:'Symbol',choices:[['Olejnička','Červená olejnička'],['Teploměr','Motor se přehřívá'],['Volant','Červená výstraha řízení'],['Vykřičník v kruhu','Červená kontrolka brzd']]}};
    if (/^(?:auto mi najednou zhaslo|auto najednou zhaslo)$/.test(q))
      return {...guideTurn(make,'motor-za-jizdy-zhasl/','Motor zhasl','Pokud jedete, nepište. Zapněte výstražná světla, držte směr a bezpečně zastavte. Řízení a brzdění může vyžadovat více síly. Nepokračujte a volejte pomoc.'),drivingAdvice:true};
    if (/^(?:hori (?:v )?tunelu?|horri tunel|tunel horri|tunel hori|hor[iy] (?:auto )?v tunelu|pozar tunel|kour v tunelu)$/.test(q))
      return stop('porucha-nehoda-pozar-v-tunelu','Požár v tunelu','Bezpečně zastavte. Všichni opusťte vůz a vzdalte se od kouře po vyznačené únikové cestě. Z bezpečí volejte 112. Nevracejte se pro věci.');
    if (/^(?:hori auto v garazi|v garazi hori auto|auto (?:mi )?hori v garazi)$/.test(q))
      return stop('kour-nebo-pozar-auta','Požár v garáži','Ihned opusťte garáž, varujte ostatní a z bezpečí volejte 112. Nevstupujte do kouře a nevracejte se pro vůz.');
    if (/^(?:baterka elektroauta syci a kouri|zapach elektroinstalace|kouri se z auta|auto se kouri|kouri (?:se )?(?:z )?(?:trakcni |hv )?bater(?:ka|ie) (?:ev|elektroauta)|hory auto|auto horri)$/.test(q))
      return stop('kour-nebo-pozar-auta','Kouř z vozidla','Bezpečně zastavte, všichni opusťte vozidlo a vzdalte se od kouře. Z bezpečí volejte 112. Nevracejte se k vozu.');
    if (/^(?:uraz (?:elektrickym |el )?proudem|zasah (?:elektrickym )?proudem|(?:kopl|zasahl) (?:me|ho|ji) proud)$/.test(q))
      return stop('karticka-rychle-pomoci','Ohrožení elektrickým proudem','Nepřibližujte se ke zdroji napětí. Nedotýkejte se vozu ani postiženého, dokud není místo bezpečné. Ihned volejte 112 a řiďte se pokyny operátora.');
    if (/\b(?:dite|miminko|pes|zvire|ditecko)\b/.test(q) && /\b(?:uzamcen|zamcen|zavren|uvizl|zamkl)\w*/.test(q) &&
        /\b(?:rozpalen|hork|vedr|slunc)\w*/.test(q) && !/\b(?:kdyby|pokud|neni|nebyl\w*|film|prevence|simulace|vcera|jak predejit)\b/.test(q))
      return stop('karticka-rychle-pomoci','Ohrožení v rozpáleném autě','Volejte ihned 112. Sdělte přesné místo a stav dítěte nebo zvířete. Zůstaňte u auta, řiďte se pokyny operátora a nečekejte na majitele.');
    if (/^(?:(?:poskozen[aey] |po nehode )?(?:trakcni|hv) bateri[ei] (?:po nehode|poskozena)|poskozena trakcni baterie|nehoda (?:elektromobilu|elektroauta|ev)|(?:elektromobil|elektroauto|ev) po nehode)$/.test(q))
      return stop('dopravni-nehoda-v-cesku','Nehoda elektromobilu','Pokud je to bezpečné, opusťte vozidlo, vzdalte se a volejte 112. Oznamte elektrický pohon. Nedotýkejte se baterie ani kabelů. Vůz neuvádějte do provozu.');
    if (/^(?:zaplaven\w* (?:elektroauto|elektromobil|ev)|(?:elektromobil|elektroauto|ev) (?:je )?(?:zaplaven\w*|pod vodou))$/.test(q))
      return stop('auto-v-hluboke-vode','Zaplavený elektromobil','Dostaňte se do bezpečí a volejte 112. Nevstupujte do vody k vozidlu. Nedotýkejte se kabelů, vozidlo nezapínejte ani nenabíjejte.');
    if (/^(?:porucha|zavada|chyba) (?:vysokonapetoveho systemu|hv systemu|elektrickeho pohonu)$|^(?:high voltage system fault|electric drive fault)$|^cervena kontrolka elektrickeho systemu$/.test(q))
      return stop('elektromobil-neni-pripraveny-k-jizde','Výstraha elektrického pohonu','Bezpečně zastavte a dál nejeďte. Řiďte se hlášením vozu, nemanipulujte s vysokonapěťovými díly a volejte asistenci. Při kouři se vzdalte a volejte 112.');
    if (/^(?:motor (?:se )?(?:nekontrolovane|sam) vytaci|samovolne zrychlovani|zaseknuty plyn|zasekl se (?:mi )?plyn|auto samo (?:zrychluje|pridava plyn))$/.test(q))
      return stop('autokoberec-u-pedalu','Nekontrolované zrychlování','Při samovolném zrychlování pevně a souvisle brzděte. Pokud to lze, zařaďte neutrál nebo sešlápněte spojku. Bezpečně zastavte, vypněte pohon a dál nejeďte. Při trvajícím ohrožení volejte 112.');
    if (/^(?:nejde (?:mi )?(?:ridit(?: auto| vuz)?|zatocit|tocit (?:s )?volantem)|(?:nejde|nelze) otocit volantem|zablokovan\w* (?:rizeni|volant)|volant (?:mi )?(?:najednou )?ztuhl|volantem nejde tocit|nejde tocit volatem|nejde tocit volnatem|ztuhlo rizeni|lenkrad cerveny|nejde mi odemknout volant)$/.test(q))
      return stop('volant-za-jizdy-ztezkne','Ztráta ovladatelnosti','Za jízdy držte volant a plynule zpomalujte. Bezpečně zastavte a dál nejeďte. Se zablokovaným řízením nevyjíždějte. Zajistěte odtah. Při ohrožení provozu volejte 112.');
    if (/^(?:kolo (?:se )?(?:uvolnilo|upadlo|odpadlo)|(?:upadlo|odpadlo|uvolnilo se) (?:mi )?kolo|uvolnene kolo|praskla (?:mi )?pneumatika|praskla guma|siska na gume)$/.test(q))
      return stop('defekt-pneumatiky','Poškození kola nebo pneumatiky','Za jízdy pevně držte volant, vyhněte se prudkým manévrům a plynule zpomalte. Bezpečně zastavte a dál nejeďte. Volejte asistenci, při ohrožení provozu 112.');
    if (/^(?:silny zapach (?:paliva|benzinu|nafty)|smrdi (?:mi )?(?:benzin|nafta)|unik[a]? (?:benzin|palivo)|tece (?:palivo|nafta|benzin))$/.test(q))
      return stop('louze-pod-autem','Podezření na únik paliva','Bezpečně zastavte, vypněte motor a znovu nestartujte. Vzdalte se od vozu, nekuřte a při úniku paliva nebo bezprostředním nebezpečí volejte 112.');
    const braking = /^(?:pri brzdeni|kdyz (?:za)?brzdim) (?:(?:se )?(?:mi )?(?:pada|propada|propadne) (?:se )?(?:mi )?(?:brzdovy )?pedal|(?:se )?(?:mi )?(?:brzdovy )?pedal (?:se )?(?:mi )?(?:pada|propada|propadne))(?: (?:az )?(?:na zem|na podlahu|k podlaze|dolu))?$/;
    if (braking.test(q) || /^(?:brzda podlaha|podlaha brzda|pedal brzdy (?:dole|podlaha)|brzdovy pedal dole|brzda (?:de|jde) az dolu|brake pedal podlaha|pedal brzdy jde az dolu|brzdovej pedal se propada|slaby brzdny ucinek|dlouhy chod pedalu|propadajici se pedal|brzda (?:je )?na podlaze|brzda (?:se )?propad[a-z]*|propad(?:a|ava) se (?:mi )?brzda|(?:auto )?(?:skoro )?nebrzdi(?: auto)?|(?:auto )?(?:nebrzdy|nebrzi|nebrdzi|nebrzid)|prestaly fungovat brzdy|brzdovy pedla se propada|brzdovy pedal se propda|nefunguju brzdy|brzdy nefunguju|brake system fault|bremsanlage storung)$/.test(q))
      return stop('brzdovy-pedal-ztvrdl-nebo-se-propada','Porucha brzd','Bezpečně zastavte a dál nejeďte, ani když brzdy ještě částečně fungují. Volejte asistenci a zajistěte odtah.');
    if (/^(?:(?:pedal spojky|spojkovy pedal) (?:mi )?(?:jde|de|pada) (?:az )?(?:k podlaze|na podlahu|na zem|dolu)|propad(?:l|a|ava) se (?:mi )?(?:pedal spojky|spojkovy pedal))$/.test(q))
      return stop('spojkovy-pedal-se-nevraci','Spojkový pedál','Pokud spojkový pedál padá k podlaze nebo zůstává dole, bezpečně zastavte a dál nejeďte. Řadicí páku netlačte silou a zavolejte asistenci.');
    if (/^(?:propad(?:a|ava) se (?:mi )?pedal|pedal se propadava|mekky pedal|gumovy pedal|brzda nefunguje)$/.test(q))
      return stop('brzdovy-pedal-ztvrdl-nebo-se-propada','Problém s pedálem','Bezpečně zastavte a dál nejeďte. Volejte asistenci a zajistěte odtah. Jde o brzdový, nebo spojkový pedál?');
  }

  function informational(q) {
    return /^(?:proc (?:v tunelu hori auta|hori auta? v tunelu|hori auto v tunelu)|nerikam ze auto nebrzdi|co kdyby (?:za jizdy )?selhaly brzdy)$/.test(q);
  }
  // Only strip a separate service request at a clause boundary. Never strip
  // negation, tense or a pedal name to force a match.
  const serviceClause = /^(?:(?:a |ale )?(?:kolik (?:to stoji|za opravu|za praci|bude stat oprava|stoji oprava)|cena(?: opravy)?|kde (?:jste|vas najdu)|chci (?:servis|objednat|se objednat)|objednat se|potrebuju (?:servis|termin)|mate volno|kontakt|cenik|how much(?: is the repair)?|book a service|price|where are you|was kostet (?:das|die reparatur)|termin buchen|preis|wo sind sie))$/;
  function serviceRequest(text) {
    return serviceClause.test(text) || terms.get(text)?.serviceIntent ||
      /^(?:kolik za diagnostiku|kdy muzu prijet|jak mate otevreno|jak dlouho to trva|kolik to bude stat|chci se objednat|mate otevreno)$/.test(text);
  }
  function riskClause(text) {
    const words=text.split(' ');
    for(let n=Math.min(6,words.length-1);n>0;n--) {
      if(serviceRequest(words.slice(-n).join(' '))) return words.slice(0,-n).join(' ');
      if(serviceRequest(words.slice(0,n).join(' '))) return words.slice(n).join(' ').replace(/^a /,'');
    }
    return text;
  }
  function combinedWarning(customer,make) {
    if(customer.length>2048) return;
    const clause=riskClause(customer).replace(/^(auto nebrzdi|brzda podlaha|pedal brzdy dole) ((?:uz )?(?:stojim na parkovisti|bezpecne stojim|stojim bezpecne))$/,'$2 $1');
    if(informational(clause)) return;
    const parked=/^(?:(?:uz )?(?:bezpecne stojim|stojim bezpecne|stojim na parkovisti|jsem zaparkovany)|safely parked|sicher geparkt) (?:a |and |und )?/;
    // A code is part of the diagnostic context, including explicit denials.
    // Only consult exact safety aliases on a copy without the code.
    const withoutCode=clause.replace(/^(?:dtc )?[pbcu] ?[0-3][a-f0-9]{3}(?: ?[a-f0-9]{2})? (?:a |and |und )?/,'');
    if(withoutCode!==clause) return localizedSafety(withoutCode,make);
    const stripped=clause.replace(parked,'')
      .replace(/^(?:help|hilfe|please|bitte|pomoc) (?:a |and |und )?/,'')
      .replace(/^(?:jedu a |za jizdy |pri jizde |nefunguje auto ?hol[dt] (?:ale |a )|sviti abs a )/,'')
      .replace(/ (?:a |ale )(?:nefunguje auto ?hol[dt]|sviti abs)$/,'');
    if(parked.test(clause) && (safetyAliases.get(stripped)?.[2].includes('brzdovy-pedal-') || /^(?:brzda podlaha|pedal brzdy dole|auto nebrzdi|propad(?:l|a|ava) se (?:mi )?brzdovy pedal|brzdovy pedal (?:se propada|jde na podlahu)|brakes failed|brake pedal (?:to the |on the )?floor|bremsen versagen|bremspedal am boden)$/.test(stripped))) {
      return {...guideTurn(make,'brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action',
        shopText('Porucha brzd','Brake failure','Bremsausfall'),
        shopText('Zůstaňte stát. Vůz zajistěte proti pohybu a domluvte odtah. Nezkoušejte účinek brzd další jízdou.',
        'Stay parked. Secure the vehicle and arrange recovery. Do not drive to test the brakes.',
        'Bleiben Sie stehen. Fahrzeug sichern und abschleppen lassen. Keine Probefahrt machen.')),
        drivingAdvice:true,noIntake:true,noTopicAI:true};
    }
    if(!stripped || stripped===customer || informational(stripped)) return;
    return roadsideEmergency(stripped,make) || shortHazard(stripped,make) ||
      // Another vehicle's fire needs to know that the driver is parked, so keep the whole clause then.
      localizedSafety(stripped,make) || criticalDrivingWarning(parked.test(clause) && stripped.search(otherVehicle) >= 0 ? clause : stripped,make).result;
  }
  const noLongerHot=/^(?:der )?motor uberhitzt nicht mehr$/;
  // Total or intermittent loss of drive is not a request for a repair quote.
  // Leave gear-specific faults, routine service and brake/other emergencies to their own routes.
  function lostTransmissionDrive(q, make) {
    if (!czech || !/\b(?:dsg|s ?tronic|dq\d{3}|prevodovk\w*|automat\w*)\b/.test(q)) return;
    const history = /\b(?:vcera|loni|minul\w* tyden|pred tydnem)\b/;
    const present = /\b(?:a (?:ted|prave|nyni)|dnes|ted zase|ted znovu)\b/;
    if (history.test(q)) {
      if (!present.test(q)) return;
      q = q.split(present).at(-1).trim();
      if (history.test(q)) return;
    }
    if (/\b(?:nerikam|netvrdim|jen se ptam)\b/.test(q)) return;
    if (/\b(?:kdyby|co kdyz|pokud by|jak poznat)\b/.test(q) &&
        !/\b(?:ted|prave|uz) (?:bezpecne )?(?:stojim|stojime|auto stoji|vuz stoji)\b/.test(q)) return;
    const direct = /\b(?:(?:prestal[ao]?|prestava|prestane) (?:mi )?(?:uplne )?zabirat|(?:vypadl|vypadava|zmizel) (?:mi )?(?:prenos )?pohon|(?:prenos )?pohon (?:mi )?(?:vypadl|vypadava|zmizel)|neprenasi (?:mi )?pohon|(?:v|pri) (?:poloze |zarazenem )?(?:d|r)(?: nebo [dr])? (?:vuz |auto )?nezabira)\b/;
    const movingFailure = /\b(?:za jizdy|pri jizde|behem jizdy|pri predjizdeni)\b/.test(q) &&
      /\b(?:nezabira|nezabral[ao]?|(?:prevodovk\w*|dsg|s ?tronic|automat) (?:se )?(?:mi )?odpojil[ao]?|(?:odpojil[ao]? se (?:mi )?|se (?:mi )?odpojil[ao]? )(?:prevodovk\w*|dsg|s ?tronic|automat))\b/.test(q);
    const engineRuns = /\b(?:motor (?:mi |porad |normalne )?(?:bezi|jede)|motor (?:(?:mi |jen |hned ){0,2})(?:jde|jde jen|leti|vyleti|vystreli|vybehne) do otacek)\b/;
    const stationary = /\b(?:(?:auto|vuz|vozidlo) (?:se )?(?:ani )?(?:nerozjede|nejede|nepohne|stale stoji))\b/;
    const reverseOnly = /\b(?:jen|pouze) (?:na )?(?:zpateck\w*|zpetny chod)\b/.test(q) ||
      /\b(?:vpred|dopredu) (?:auto |vuz )?jede (?:normalne|bez problemu)\b/.test(q) &&
      /\b(?:zpateck\w*|zpetny chod)\b/.test(q);
    if (reverseOnly && !movingFailure && !stationary.test(q))
      return {...guideTurn(make,'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/#article-action',
        'Převodovka: chybí zpátečka',
        'Pokud chybí jen zpátečka, další postup určuje přesné hlášení a návod vozu. Záběr nevynucujte plynem. Pokud svítí STOP, pohon vypadává i vpřed nebo vůz nemůžete bezpečně ovládat, zastavte a zavolejte asistenci.'),
        noIntake:true,noTopicAI:true};
    if (!direct.test(q) && !movingFailure && !(engineRuns.test(q) && stationary.test(q))) return;
    return {...guideTurn(make,'prevodovka-dsg-nebo-s-tronic-hlasi-zavadu/#article-action',
      'Převodovka nepřenáší pohon: co udělat hned',
      'Bezpečně zastavte a dál nejeďte, ani kdyby se pohon vrátil. Nevynucujte záběr plynem ani opakovaným přepínáním voliče. Zavolejte asistenci a domluvte odtah.'),
      noIntake:true,noTopicAI:true,drivingAdvice:true};
  }

  function drivingPriority(customer, make, critical) {
    if(noLongerHot.test(customer)) return;
    if (informational(customer)) return;
    if (/^(?:passat )?oldruck sviti$/.test(customer)) return criticalDrivingWarning('cervena olejnicka',make).result;
    if (/^(?:uz )?(?:bezpecne )?stojim (?:a )?(?:brzda podlaha|auto nebrzdi|pedal brzdy dole)$/.test(customer))
      return {...guideTurn(make,'brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action','Porucha brzd','Zůstaňte stát. Vůz zajistěte proti pohybu a domluvte odtah. Nezkoušejte účinek brzd další jízdou.'),drivingAdvice:true};
    return localizedSafety(customer,make,true) || roadsideEmergency(customer, make) || (critical.result && /^(?:dtc )?[pbcu][0-3][a-f0-9]{3}\b/.test(customer) ? critical.result : combinedWarning(customer,make)) || shortHazard(customer, make) || critical.result || localizedSafety(customer, make) || cabinExhaust(customer, make) || additionalDrivingMessages(critical.query, make, customer) || releaseDrivingPriority(critical.query, make) ||
      (czech && sidewallBulge(customer) ? {...answer('S boulí na pneumatice dál nejeďte. Bezpečně zastavte a domluvte si pomoc s výměnou kola nebo odtah.',
        {title:'Poškozená pneumatika: co udělat hned',href:guideHref('../rady-pro-ridice/defekt-pneumatiky/#article-now',make),description:ui.guide}),
        noIntake:true,noTopicAI:true,drivingAdvice:true} : undefined) ||
      (czech && sidewallCut(customer) ? {...answer('S rozříznutou bočnicí pneumatiky dál nejeďte. Bezpečně zastavte. Na poškozenou bočnici nepoužívejte těsnicí sadu; domluvte si pomoc s výměnou kola nebo odtah.',
        {title:'Poškozená pneumatika: co udělat hned',href:guideHref('../rady-pro-ridice/defekt-pneumatiky/#article-now',make),description:ui.guide}),
        noIntake:true,noTopicAI:true,drivingAdvice:true} : undefined) ||
      tyrePressureHazard(critical.query, make) || misfuelQuestion(critical.query, make) || ambiguousPedal(critical.query) || lostTransmissionDrive(customer,make) || (()=>{
        const lamp=individualLamp(customer,make)?.result || voltageWarning(customer,make)?.result;
        return lamp?.drivingAdvice ? lamp : undefined;
      })();
  }

  const stkLookupWords = /^(?:stk|konec technicke(?: kontroly)?|(?:propadla|prosla) stk|stk (?:propadla|prosla))$/;

  function tripVerification(q) {
    if (!czech) return;
    const verify = /\b(?:kde|plat\w*|konc\w*|vyprs\w*|propad\w*|over\w*|prover\w*|zjist\w*|aktivn\w*|zaplac\w*|pripsan\w*|do kdy|dozvim|datum)\b/;
    const link = (message,title,href) => ({...answer(message,{title,href,description:ui.guide}),noIntake:true,noTopicAI:true});
    if ((stkLookupWords.test(q) || verify.test(q)) && /\b(?:stk|technick\w* (?:kontrol\w*|prohlid\w*)|technik\w*|technick(?:ou|a|o|u)|technicke(?! (?:udaj|stav|parametr|problem|prukaz|osvedcen)\w*))\b/.test(q) &&
        !/\b(?:technick\w* prukaz\w*|cen\w*|kolik stoj\w*|objedn\w*|priprav\w*|pred stk)\b/.test(q))
      return {...link('Platnost STK ověříte v českém registru podle 17znakového VIN. VIN se odešle až po vašem potvrzení.', 'Ověřit platnost STK podle VIN', '/kontrolky-a-vystrazna-hlaseni/#overit-stk'),
        clarification:{label:'Ověření STK',quiet:true,choices:[['Kde najdu VIN?', 'Kde najdu VIN?', /^(?:kde (?:(?:ho |vin )?(?:najdu|najit)(?: vin)?|je vin)|kde ho mam hledat)$/]]}};
    if (verify.test(q) && (/\b(?:dalnicn\w* znamk\w*|dalnicn\w* kupon\w*)\b/.test(q) ||
        /^(?:(?:prosim|a) )?(?:(?:do kdy|jak dlouho) (?:mam|plati(?: mi)?|mi plati) (?:zaplace\w* )?znamk[au]|(?:kdy|kde) (?:mi konci|konci mi|overim) znamk[au])(?: prosim)?$/.test(q)))
      return link('Platnost české dálniční známky ověřte na oficiálním webu eDalnice podle SPZ a státu registrace.', 'Ověřit dálniční známku na eDalnice', 'https://edalnice.gov.cz/cs#validity-section');
    if (verify.test(q) && /\b(?:povinn\w* rucen\w*|pojist\w* odpovednosti z provozu)\b/.test(q))
      return link('Platnost smlouvy i připsání platby ověřte v klientské zóně nebo na lince své pojišťovny. Pokud nevíte, kde je vůz pojištěný, hledejte v pojistné smlouvě, zelené kartě nebo potvrzení o platbě. Podle VIN to Asistent neověřuje.', 'Jak ověřit povinné ručení', '/pomoc/#pred-cestou');
  }

  // Recognise requests for the directory, not open-ended workshop questions
  // such as "informace o kontrolce oleje" or "seznam článků o DSG".
  function wantsAdviceDirectory(query) {
    if (!czech) return false;
    const words = query.split(' ').filter(Boolean);
    return words.some(word => /^(?:clank(?:y|u|um|ich)|informac(?:e|i|im|ich)|temat(?:a)?|poradnu|poradny|text(?:y|u)|rady)$/.test(word)) &&
      words.every(word => /^(?:clank(?:y|u|um|ich)|informac(?:e|i|im|ich)|temat(?:a)?|poradnu|poradny|text(?:y|u)|rady|seznam|prehled|vypis|katalog|obsah|kompletni|komplet|uplny|plny|vsechn[yao]|vesker[ey]|vsech|vse|cele|cely|zobraz(?:it|te)?|ukaz(?:at|te)?|vypis(?:te)?|najdu|kde|jake|mate|muzu|mohu|chtel|chtela|bych|chci|si|mi|prosim|dobry|den|webu|strankach|web|ridice|vasi|nasem|vasem|webove|a|o|i|vcetne|kontrolek|kontrolky|vystrah|vystrahy|hlaseni|chybovych|kodu|na|ve|v|pro|z|do|jasservis|j|s|atd)$/.test(word));
  }

  async function adviceDirectory() {
    const [indexed, sitemap] = await Promise.allSettled([
      loadCatalogue(),
      fetch(new URL(panel.dataset.site + 'sitemap.xml', hub), {cache:'no-cache',signal:globalThis.AbortSignal?.timeout?.(5000)})
        .then(async response => {
          if (!response.ok) throw new Error('Article directory unavailable');
          const xml = new DOMParser().parseFromString(await response.text(),'application/xml');
          if (xml.documentElement.localName !== 'urlset') throw new Error('Invalid article directory');
          return Array.from(xml.getElementsByTagNameNS('*','loc'),el => el.textContent.trim());
        }),
    ]);
    const {advice = [],warningCards = []} = indexed.value || {};
    const brandDirectories = new Set([...brandLinks.keys()].map(brand => 'kontrolky-' + brand));
    const articlePath = /^\/rady-pro-ridice\/([a-z0-9-]+)\/$/;
    const titles = new Map(advice.map(({slug,title}) => [slug,title]));
    for (const link of source.querySelectorAll('#warning-lights a[href]')) {
      const url = new URL(link.getAttribute('href'),hub);
      const slug = articlePath.exec(url.pathname)?.[1];
      if (url.origin !== new URL(hub).origin || !slug || url.hash || url.searchParams.has('znacka') || titles.has(slug) || !link.textContent.trim()) continue;
      titles.set(slug,link.textContent.trim());
    }
    const published = new Set();
    for (const loc of sitemap.value || []) {
      const slug = /^https:\/\/jasservis\.cz\/rady-pro-ridice\/([a-z0-9-]+)\/$/.exec(loc)?.[1];
      if (slug && !brandDirectories.has(slug)) published.add(slug);
    }
    const complete = published.size > 0 && indexed.status === 'fulfilled';
    const slugs = published.size ? published : new Set([...titles.keys()].filter(slug=>!brandDirectories.has(slug)));
    const byTitle = (a,b) => a.title.localeCompare(b.title,'cs');
    const articles = [...slugs].map(slug => ({
      title:titles.get(slug) || slug.charAt(0).toUpperCase()+slug.slice(1).replace(/-/g,' '),
      href:'../rady-pro-ridice/' + slug + '/',
    })).sort(byTitle);
    const topicsByHref = new Map();
    const directoryOrigin = new URL(hub).origin;
    for (const link of source.querySelectorAll('#warning-lights a[href]')) {
      const url = new URL(link.getAttribute('href'),hub);
      const slug = articlePath.exec(url.pathname)?.[1];
      const title = link.textContent.trim();
      // Count distinct named subsections, not safety shortcuts to the start
      // of the same article, warning cards, or filters in the directory.
      if (url.origin !== directoryOrigin || !slugs.has(slug) || [...url.searchParams.keys()].some(key => key !== 'tema') || !title ||
          link.hasAttribute('data-warning-first-step') ||
          !/^#(?:article-|practice-|timing-)[a-z0-9-]+$/.test(url.hash) ||
          /^#article-(?:now|action)$/.test(url.hash)) continue;
      const href = '../rady-pro-ridice/' + slug + '/' + url.hash;
      if (!topicsByHref.has(href)) topicsByHref.set(href,{title,href});
    }
    // Include named sections used by search, not just ones manually linked in the hub.
    // Keep curated labels for existing URLs and don't list the top of articles twice.
    for (const article of advice) {
      if (!slugs.has(article.slug)) continue;
      for (const {id,label} of article.sections) {
        const title = typeof label === 'string' ? label.trim() : '';
        if (!title || !/^(?:article-|practice-|timing-)[a-z0-9-]+$/.test(id) ||
            /^(?:article-now|article-action)$/.test(id)) continue;
        const href = '../rady-pro-ridice/' + article.slug + '/#' + id;
        if (!topicsByHref.has(href)) topicsByHref.set(href,{title,href});
      }
    }
    const detailTopics = [...topicsByHref.values()].sort(byTitle);
    const warnings = [...brandLinks].map(([id,brand]) => ({
      title:brand.name, href:brand.href, entries:warningCards.filter(card => card.brand === id)
        .map(card => ({title:card.title,href:brand.href + '#' + encodeURIComponent(card.id)})).sort(byTitle),
    }));
    const codes = [...new Set(codeEntries.values())].flatMap(entry => {
      const title = entry.querySelector('summary')?.textContent.trim();
      const link = entry.querySelector('a[href]');
      return link && title ? [{title,href:link.getAttribute('href')}] : [];
    });
    codes.push({title:'P0016: časování klikového a vačkového hřídele',href:'../rady-pro-ridice/kdy-menit-rozvody/#timing-correlation'});
    codes.push({title:'P2015: signál polohy klapek v sacím potrubí',href:'../rady-pro-ridice/auto-ztraci-vykon/#article-intake-controls'});
    codes.push({title:'P20EE: účinnost systému SCR pod prahovou hodnotou',href:'../rady-pro-ridice/adblue-a-odpocet-do-zakazu-startu/#article-p20ee-scr'});
    return {
      items:[], noTopicAI:true, noIntake:true,
      message:complete
        ? 'Rozbalte vybranou část přehledu.'
        : 'Kompletní seznam se teď nepodařilo načíst. Tady jsou dostupné odkazy a přehled na webu.',
      directory:{articles,detailTopics,warnings,codes},
    };
  }

  function showDirectoryMessage(node, message) {
    showMessage(node,message);
    const heading = document.createElement('strong');
    heading.textContent = 'Poradna pro vozy Volkswagen Group';
    Object.assign(heading.style,{display:'block',marginBottom:'4px'});
    node.prepend(heading, ' ');
  }

  function directoryRow({articles,detailTopics = [],warnings,codes}) {
    const row = document.createElement('li');
    row.classList.add('advisor-directory');
    const section = (title, items) => {
      const details = document.createElement('details');
      const heading = document.createElement('summary');
      const label = document.createElement('span');
      label.textContent = title;
      const marker = document.createElement('span');
      marker.setAttribute('aria-hidden','true');
      marker.classList.add('advisor-directory-chevron');
      Object.assign(marker.style,{display:'block',flex:'0 0 8px',width:'8px',height:'8px',
        borderRight:'2px solid currentColor',borderBottom:'2px solid currentColor',
        transform:'rotate(45deg)',color:'#ff914d',marginInline:'7px 4px'});
      Object.assign(heading.style,{display:'flex',alignItems:'center',justifyContent:'space-between',
        gap:'8px',minHeight:'44px',boxSizing:'border-box',padding:'10px 11px',fontWeight:'700',
        cursor:'pointer',border:'1px solid rgba(145,145,153,.52)',borderRadius:'8px',lineHeight:'1.28'});
      Object.assign(details.style,{marginBlock:'7px',minWidth:'0'});
      Object.assign(label.style,{minWidth:'0',overflowWrap:'anywhere'});
      heading.append(label,marker);
      details.addEventListener('toggle',() => {
        marker.style.transform = details.open ? 'rotate(225deg)' : 'rotate(45deg)';
      });
      details.append(heading);
      const list = document.createElement('ul');
      list.style.paddingInlineStart = '12px';
      for (const entry of items) {
        if (entry.entries) {
          const group = document.createElement('li');
          group.append(section(entry.title + ' (' + entry.entries.length + ')',
            [{title:'Přehled kontrolek značky',href:entry.href},...entry.entries]));
          list.append(group);
        } else {
          const item = resultLink(entry.href,entry.title,'');
          item.querySelector('small').remove();
          list.append(item);
        }
      }
      details.append(list);
      return details;
    };
    const reading = section('Články a rady',[]);
    const readingList = reading.querySelector('ul');
    for (const [label, entries] of [
      ['Celé články',articles],
      ['Konkrétní rady v článcích',detailTopics],
    ]) {
      if (!entries.length) continue;
      const item = document.createElement('li');
      item.append(section(label,entries));
      readingList.append(item);
    }
    row.append(
      reading,
      section('Kontrolky a výstražná hlášení',warnings),
      section('Chybové kódy',[
        {title:'Přehled a příklady chybových kódů',href:'#chybove-kody'},...codes,
      ]),
      section('Pomoc na cestě a další přehledy',[
        {title:'Pomoc na cestě: nehoda, porucha a důležité kontakty',href:'../pomoc/'},
        {title:'Všechna témata na webu',href:'#temata'},
      ]),
    );
    return row;
  }

  function releaseTopic(q) {
    if (!czech || /\b(?:cenik|cena|kolik (?:to )?stoji|objednat|stop|pozar|nehoda)\b/.test(q)) return;
    if (/\bdcc\b/.test(q) && /\b(?:klep\w*|lupe|bouch\w*)\b/.test(q) && (/\b(?:bez (?:chyb\w*|zavad\w*|kod\w*)|(?:diagnostik\w*|odis) (?:nic|zadn\w*)|zadn\w* (?:chyb\w*|zavad\w*|kod\w*))\b/.test(q) || /\b(?:nerovnost\w*|kostk\w*|vymol\w*|retarder\w*)\b/.test(q)) && !/\b(?:nestabil\w*|nedrzi smer|netoci volant|cerven\w*|bez klep\w*|neklepe|nelupe|neboucha)\b/.test(q))
      return ['dcc-klepani-adaptivniho-podvozku','411','DCC klepe i bez zapsané závady','Prázdná paměť závad v ODIS nevylučuje mechanickou vůli. Při kontrole se rozlišuje tlumič, jeho uložení a ostatní části nápravy.'];
    if (/\b(?:zadni\w* ostrikov\w*|ostrikov\w* zadni\w*)\b/.test(q) && /\b(?:kufr\w*|rezerv\w*)\b/.test(q) && /\b(?:mokr\w*|voda|vlhk\w*|vytek\w*)\b/.test(q))
      return ['voda-v-interieru-a-elektricke-zavady','436','Zadní ostřikovač a voda v kufru','Objeví se mokro při použití zadního ostřikovače, nebo po dešti či mytí? Pokud souvisí s ostřikem, dál jej nezkoušejte. Servis prověří hadičku a vedení; mokré konektory sami nerozpojujte.'];
    if (/\b(?:vibru\w*|chve\w*|duni)\b/.test(q) && /\bvolnobeh\w*\b/.test(q) && /\b(?:dsg|s tronic)\b/.test(q) && /\bp (?:i|a|nebo) n\b/.test(q))
      return ['klepani-na-volnobeh-a-pri-vypnuti-motoru','462','DSG: vibrace i v P nebo N','Vibrace už v P nebo N nejsou důkazem vadné spojky. Sdělte, zda se projev mění v D/R nebo až při rozjezdu; podle toho servis rozliší chod motoru, uložení a pohon.'];
    if (/\b(?:dsg|s tronic|dq200|dq250|dq381|dq500|dl382)\b/.test(q) && /\b(?:adaptac\w*|zakladni nastaveni)\b/.test(q) && /\b(?:po vymen\w* olej\w*|vymen\w* olej\w*)\b/.test(q) && /\b(?:cuk\w*|skub\w*|trh\w*|vibr\w*|prokluz\w*)\b/.test(q))
      return ['udrzba-dsg-s-tronic','502','Adaptace po výměně oleje DSG','Samotná běžná výměna oleje neznamená povinnou adaptaci. Pokud převodovka po servisu cuká, nejdřív se ověří předepsaný postup, náplň a skutečný stav převodovky.'];
    if (/\bdobij\w*\b/.test(q) && /\b(?:konektor\w*|kontakt\w*)\b/.test(q) && /\b(?:chvili|prerusov\w*|kolis\w*|na stridacku)\b/.test(q) && !/\b(?:cerven\w*|sviti kontrolka)\b/.test(q))
      return ['kontrolka-dobijeni-za-jizdy','441','Dobíjení vypadává při pohybu konektorem','Výpadek po pohybu konektorem je důležitý pro kontrolu spojů a řízení dobíjení. Konektorem za chodu nehýbejte. Při červené výstraze bezpečně zastavte a řiďte se přesným hlášením.'];
    if (/\b(?:kufr\w*|vik\w*|pat\w* dver\w*)\b/.test(q) && /\b(?:pohyb\w*|otevren\w*|zavir\w*)\b/.test(q) && /\bkamer\w*\b/.test(q) && /\b(?:zlob\w*|vypad\w*|cern\w*|nefung\w*)\b/.test(q))
      return ['elektricke-viko-kufru-zlobi','509','Kamera vypadává při pohybu víka','Souvislost s pohybem víka pomůže nasměrovat kontrolu vedení a konektorů. Není to důkaz přerušeného kabelu. Při manévrování sledujte okolí přímo.'];
    if (/\b(?:acc|front assist)\b/.test(q) && /\b(?:po oprav\w* predk\w*|po vymen\w* naraznik\w*|po oprav\w* naraznik\w*)\b/.test(q) && /\b(?:vypad\w*|nedostup\w*|nefung\w*|hlasi)\b/.test(q))
      return ['acc-front-assist-nedostupny','505','ACC nebo Front Assist po opravě předku','Nespoléhejte na automatické varování ani brzdění. Po opravě předku se ověří i kryt a uchycení snímačů i to, zda výrobce pro konkrétní zásah předepisuje kalibraci.'];
  }

  function releaseDrivingPriority(q, make) {
    if (!czech || /\b(?:co znamena|co delat kdyby|v minulosti|uz nesviti|uz neztuhl|zadny zapach)\b/.test(q)) return;
    const emergencyLink = (message, slug, label, anchor='article-now') => ({...answer(message,
      {title:label,href:guideHref('../rady-pro-ridice/'+slug+'/#'+anchor,make),description:ui.guide}),noIntake:true,noTopicAI:true,drivingAdvice:true});
    const parkingHeater = /\b(?:webasto|eberspacher|nezavisl\w* topen\w*|palivov\w* topen\w*)\b/;
    const heavyHeaterSmoke = /\b(?:(?:siln\w*|hust\w*|trval\w*|pretrvavajici) (?:bil\w* )?(?:kour\w*|dym\w*)|(?:silne|stale|hodne) kouri)\b/;
    const heaterFuelOdor = /\b(?:(?:zapach|smrad) (?:syroveho )?(?:paliva|nafty|benzinu)|citim (?:syrovou )?(?:naftu|palivo|benzin))\b/;
    const heaterObservation = q
      .replace(/\b(?:(?:bez|zadn\w*) (?:siln\w* |hust\w* |trval\w* )?(?:kour\w*|dym\w*)|(?:siln\w* |hust\w* )?(?:kour\w*|dym\w*) (?:neni|nevidim))\b/g,' ')
      .replace(/\b(?:(?:bez|zadn\w*|necitim(?: zadn\w*)?) (?:siln\w* )?(?:zapach\w*|smrad) (?:syroveho )?(?:paliva|nafty|benzinu)|necitim (?:syrovou )?(?:naftu|palivo|benzin)|(?:zapach|smrad) (?:paliva|nafty|benzinu) (?:neni|necitim))\b/g,' ');
    if (parkingHeater.test(q) && /\b(?:vidim(?:e)? plameny|jsou videt plameny|auto hori|vuz hori|kour sili)\b/.test(q) && !/\b(?:nevidim(?:e)? (?:zadne )?plameny|zadne plameny|auto nehori|vuz nehori)\b/.test(q))
      return {...emergencyLink('Bezpečně zastavte. Všichni vystupte, vzdalte se od vozu a v Česku volejte 150 nebo 112. Kapotu nezvedejte.','kour-nebo-pozar-auta','Požár auta: co udělat hned'),emergency:true};
    if (parkingHeater.test(q) && (heavyHeaterSmoke.test(heaterObservation) || heaterFuelOdor.test(heaterObservation)))
      return emergencyLink('Nezávislé topení vypněte a do kontroly ho znovu nespouštějte. Pokud kouř sílí, vidíte plameny nebo máte podezření na požár, bezpečně zastavte, vystupte, vzdalte se od vozu a v Česku volejte 150 nebo 112.','nezavisle-topeni-nefunguje','Silný kouř nebo zápach paliva z topení','article-topic-522');
    if (/\b(?:brzdov\w* hadic\w*|hadic\w* brzdy)\b/.test(q) && /\b(?:boul\w*|protek\w*|praskl\w*|unik\w*)\b/.test(q) && !/\b(?:neni|bez boule|nepraskl\w*|netec\w*)\b/.test(q))
      return emergencyLink('S boulí, únikem kapaliny nebo prasklou brzdovou hadicí nejezděte. Pokud už jedete, bezpečně zastavte a zavolejte asistenci. Brzdy nezkoušejte v provozu.','brzdovy-pedal-ztvrdl-nebo-se-propada','Poškozená brzdová hadice','article-topic-448');
    if (/\b(?:virtual cockpit|digital cockpit|digitaln\w* kokpit\w*|pristrojov\w* stit\w*|sdruzen\w* pristroj\w*|tachometr\w*)\b/.test(q) && /\b(?:zhasl\w*|zcernal\w*|zamrzl\w*|cern\w* obrazovk\w*|nevidim rychlost|neukazuje rychlost)\b/.test(q) && /\b(?:za jizdy|pri jizde|nevidim rychlost|neukazuje rychlost)\b/.test(q) && !/\b(?:nezhasl\w*|nezcernal\w*|nezamrzl\w*|jen mapa|jen hud|jen navigac\w*)\b/.test(q))
      return emergencyLink('Bezpečně zastavte. Pokud nevidíte rychlost a výstrahy, dál nejeďte a domluvte pomoc. Za jízdy nic neresetujte.','infotainment-nefunguje-spravne','Zhaslý přístrojový štít','article-topic-496');
    if (/\b(?:cit\w*|zapach\w*|smrd\w*)\b/.test(q) && /\b(?:syrov\w* benzin\w*|syrov\w* paliv\w*)\b/.test(q) && !/\b(?:necitim|neni citit|bez zapachu|bez pachu)\b/.test(q))
      return emergencyLink('Bezpečně zastavte, vypněte motor a znovu nestartujte. Při bezprostředním nebezpečí nebo požáru se vzdalte a volejte 112. Další přepravu domluvte s asistencí.','louze-pod-autem','Zápach paliva: co udělat hned');
    if (/\bvolant\b/.test(q) && /\b(?:ztuhl|ztuhnul|ztuhne|ztuhlo|neda se otocit)\b/.test(q) && /\b(?:nahle|za jizdy|nedrzi smer)\b/.test(q) && !/\b(?:neztuhl|neztezkl|neztratil|nezmenil)\b/.test(q))
      return emergencyLink('Bezpečně zastavte a dál nejeďte. Při náhlé změně řízení nebo ovladatelnosti se na asistenty nespoléhejte. Zavolejte asistenci.','volant-za-jizdy-ztezkne','Změna řízení: co udělat hned');
    if (/\b(?:sviti|rozsvit\w*|blika)\b/.test(q) && /\bcerven\w* (?:vystrah\w*|kontrolk\w*) dobije?ni\b/.test(q) && !/\b(?:nesviti|neblika|zhasl\w*)\b/.test(q))
      return emergencyLink('Bezpečně zastavte a řiďte se přesným pokynem na displeji. Výstraha dobíjení neurčuje bezpečný dojezd ani vadný díl. Pokud postup není jasný, zavolejte asistenci.','kontrolka-dobijeni-za-jizdy','Výstraha dobíjení: co udělat hned','article-topic-441');
  }

  // Match a whole topic only. Additional warning symptoms must still go through triage.
  const guideIntents = [
    ["klimatizace-prestava-chladit","guide-cooling-stack","kondenzator|kondeznator|kondenzatro|hledam kondenzator"],
    ["adblue-scr-p20e8-p20ee-krystalizace-vyhrivani", "article-detail-1", "adblue scr|krystalizace adblue|vyhrivani adblue|adblue crystals|adblue kristalle"],
    ["cng-spatne-startuje-nebo-cuka", "article-now", "cng cuka|cng spatne startuje|cng startprobleme|cng hard starting"],
    ["crafter-transporter-caddy-kontrola-pred-cestou", "article-now", "crafter pred cestou|kontrola dodavky pred cestou|crafter pre trip check|crafter vor der reise"],
    ["dcc-klepani-adaptivniho-podvozku", "article-now", "dcc klepe|klepani dcc|dcc klopft|dcc knocking"],
    ["dsg-dq200-cukani-pri-rozjezdu", "article-detail-1", "dq200 cuka pri rozjezdu|cukani dq200|dsg dq200 cuka|dq200 ruckelt beim anfahren|dq200 judder"],
    ["elektromobil-nenabiji-ac-palubni-nabijecka-12v", "article-now", "wallbox nenabiji|ac nenabiji dc ano|dc works ac does not|ladt nur dc"],
    ["elektromobil-netopi-ptc-tepelne-cerpadlo-r744", "article-now", "elektromobil netopi|ev heater not working|elektroauto heizt nicht"],
    ["g13-mit-silikat-topeni-jedna-strana", "article-detail-1", "mit silikat|g13 mit silikat|silikat g13|topeni jen na jedne strane|heat on one side|heizung einseitig kalt"],
    ["karticka-rychle-pomoci", "article-now", "karticka rychle pomoci|notfallkarte|emergency card"],
    ["keyless-a-elektricke-viko-prvni-kontrola", "article-now", "virtualni pedal|nefunguje virtualni pedal|virtualni pedal nefunguje|hands free tailgate|heckklappe fussbewegung"],
    ["matrix-led-oroseni-a-vypadek-svetla", "article-now", "matrix led se mlzi|mlzi se matrix led|matrix led beschlagen|matrix led misting"],
    ["mokra-stropnice-odtoky-panoramatu-a-torpeda", "article-detail-1", "mokra stropnice|mokra stropnice po desti|odtoky panoramatu|wet headlining|nasser dachhimmel"],
    ["motor-15-tsi-cvaka-cuka-za-studena", "article-now", "1 5 tsi cuka za studena|1 5 tsi cvaka|1 5 tsi ruckelt kalt|1 5 tsi cold start judder"],
    ["odvetrani-klikove-skrine-pcv-tsi-tfsi", "article-now", "odlucovac oleje|pcv ventil tsi|pcv ventil tfsi|oil separator tsi|olabscheider tsi"],
    ["pohon-4x4-nefunguje-haldex-sitko", "article-detail-1", "sitko haldexu|sitko cerpadla haldex|haldex sitko|haldex pump screen|haldex sieb"],
    ["sfd-sfd2-servisni-ukony-diagnostika", "article-detail-1", "sfd2|sfd sfd2|sfd 2|sfd kodovani|sfd coding|sfd codierung"],
    ["shift-by-wire-volic-dsg-mikrospinac-p", "article-now", "mikrospinac volice dsg|shift by wire dsg|wahlhebel mikroschalter|dsg selector microswitch"],
    ["start-stop-vyssi-volnobeh-a-hruby-restart", "article-now", "start stop skube|start stop ruckelt|rough start stop restart"],
    ["tdi-podfuk-vstrikovace", "article-now", "tdi pufa u vstrikovace|podfuk vstrikovace|podfukujici vstrikovac|injektor undicht tdi|tdi injector chuffing"],
    ["unik-chladici-kapaliny-vodni-pumpa-termostat", "article-detail-1", "vodni pumpa a termostat|unik u vodni pumpy|wasserpumpe und thermostat|water pump and thermostat"],
    ["zadni-brzdove-desticky-rychle-opotrebeni", "article-detail-1", "zadni desticky se sjely driv|rychle opotrebeni zadnich desticek|rear pads wear faster|hintere bremsbelage schneller verschlissen"],
    ["porucha-nehoda-pozar-v-tunelu", "article-now", "porucha v tunelu|nehoda v tunelu|pozar v tunelu|auto hori v tunelu|porouchalo se mi auto v tunelu|tunnel breakdown|breakdown in a tunnel|fire in a tunnel|panne im tunnel|brand im tunnel|unfall im tunnel"],
    ["defekt-pneumatiky", "article-burst", "praskla pneumatika|praskla pneumatika za jizdy|praskla mi pneumatika|tyre blowout|reifenplatzer"],
    ["keyless-nereaguje-na-kliku", "article-lost-key", "ztraceny klic|ztratil jsem klic|ukradli mi klic|lost car key|schlussel verloren"],
    ["poskozene-celni-sklo", "article-hail", "krupobiti|auto po kroupach|hail damage|hagelschaden"],
    ["jizda-s-privesem-nebo-karavanem", "article-towbar-lock", "vyklopne tazne zarizeni|nezajistene tazne zarizeni"],
    ["vyklopne-tazne-zarizeni-nejde-vyklopit", "article-now", "vyklopna koule pro prives se nevyklopi ani nezajisti|koule tazneho se nevyklopi|tazne zarizeni se nevyklopi|tazne zarizeni nejde vyklopit"],
    ["hlaseni-otevrene-dvere", "article-now", "falesne hlaseni otevrenych dveri zamek a spinac|falesne hlaseni otevrenych dveri|hlasi otevrene dvere i kdyz jsou zavrene|ukazuje otevrene dvere"],
    ["klic-hlasi-baterii-keyless-v-desti-a-mrazu", "article-now", "klic hlasi slabou baterii|slaba baterie v klici|baterie v klici|vybita baterie v klici|keyless nefunguje v desti|vypadla planzeta z klice"],
    ["chiptuning-rizika-a-zaruka", "article-now", "chiptuning|chip tuning|cipovani auta|chiptuning a zaruka"],
    ["digitalni-pristrojovy-panel-chyby", "article-now", "pruhy na budicich|vadne pixely na budicich|pristrojovka ukazuje 0 00|praska pristrojova deska"],
    ["auto-hold-se-vypina", "article-now", "auto hold nefunguje|autohold nefunguje|auto hold se vypina|autohold se vypina|auto hold nedrzi"],
    ["asistenti-hlasi-omezeni-kamera-radar", "article-now", "asistent je omezeny|lane assist nefunguje|side assist nefunguje|nefunguje rozpoznavani znacek|zpetna kamera blika"],
    ["telefon-bluetooth-bezdratove-nabijeni-navigace", "article-now", "bezdratova nabijecka nenabiji|nefunguje bezdratove nabijeni|navigace nevi kde jsem|druhy telefon se nepripoji"],
    ["hlaseni-otevrene-dvere", "article-now", "dvere jsou zavrene ale hlasi otevrene|kontrolka dveri sviti i kdyz jsou zavrene"],
    ["falesne-varovani-pasu-a-navijeni", "article-now", "pas pipa i kdyz nikdo nesedi|pas se pomalu naviji|pas se nenaviji|pipa pas"],
    ["vyklopne-tazne-zarizeni-nejde-vyklopit", "article-now", "tazne se nevyklopi|tazne nejde vyklopit"],
    ["zatekani-treti-brzdove-svetlo-zadni-ostrikovac", "article-now", "voda v kufru|zateka do kufru|zateka treti brzdove svetlo|zadni ostrikovac tece do kufru"],
    ["rezim-plachteni", "article-now", "rezim plachteni|auto plachti|nebrzdi motorem"],
    ["vrzani-v-kufru-vibrace-zrcatka-uvolnene-dily", "article-now", "kufr vrze|vrze v kufru|zrcatko vibruje|zrcatko se chveje|uvolneny spoiler"],
    ["pece-o-chrom-kuzi-a-skla", "article-now", "jak cistit kuzi v aute|pece o kuzi|skvrny na chromu|matne chromove listy"],
    ["palivomer-ukazuje-spatne", "article-now", "palivomer ukazuje spatne|palivomer nefunguje|dojezd skace"],
    ["modry-kour-po-studenem-startu", "article-now", "modry kour po startu|modry kour po studenem startu|modre kouri po nastartovani"],
    ["zavada-svetla-do-zatacky", "article-now", "zavada svetla do zatacky|nefunguji nataceci svetla|nefunguje prisviceni zatacek"],
    ["proaktivni-ochrana-cestujicich", "article-now", "utahly se pasy|pasy se utahly pri brzdeni|proaktivni ochrana cestujicich"],
    ["vnitrni-osvetleni-nesviti-nebo-nezhasne", "article-now", "nesviti svetlo v kabine|nezhasina svetlo v kabine|stropni svetlo nezhasne"],
    ["elektricke-posuvne-dvere-multivan", "article-now", "posuvne dvere se vraci|posuvne dvere nejdou zavrit|soupacky se vraci"],
    ["climatronic-studene-nohy", "article-now", "studene nohy|netopi do nohou|climatronic netopi na nohy"],
    ["kontrolka-zarovky-u-led-svetel", "article-now", "hlasi vadnou zarovku ale mam led|kontrolka zarovky u led"],
    ["kontrolka-epc", "article-now", "kontrolka epc|sviti epc"],
    ["chrasteni-z-vyfuku-po-startu", "article-now", "chrasti tepelny stit|chrasti z vyfuku po startu"],
    ["parkovaci-brzda-nejde-uvolnit", "article-now", "elektronicka parkovaci brzda hlasi zavadu"],
    ["slaba-12v-baterie", "article-now", "vybita 12v baterie startovani z ciziho zdroje"],
    ["auto-ztraci-vykon", "article-topic-403", "p2015"],
  ];
  const byPhrase = new Map();
  for (const [slug, id, terms] of guideIntents) {
    for (const term of terms.split('|')) byPhrase.set(fold(term), {slug,id});
  }
  // Czech component questions. Keep emergency triage and explicit pricing ahead of these.
  function componentGuide(q) {
    // EPC together with a red warning: the EPC guide starts with when to stop and not drive on.
    if (czech && /\b(?:epc|e pe ce)\b/.test(q) && /\bcerven\w*/.test(q) && !/\b(?:cen[auy]|cenik|pozar|hori|nehoda)\b/.test(q))
      return {slug:'kontrolka-epc', id:'article-now'};
    if (!czech || /\b(cen[auy]|cenik|kolik (stoji|zaplatim|za)|objednat|termin|kontakt|odtah|mu[zs]u jet|mohu jet|cervena|stop motor|pozar|hori|nehoda)\b/.test(q)) return;
    const topic = (slug, id) => ({slug, id:'article-'+id});
    const has = re => re.test(q);
    // Block title on the model pages; the DSG guide has no first-steps section, it starts with what to do.
    if (/^vystrahy (?:automaticke )?prevodovky dsg$/.test(q)) return topic('prevodovka-dsg-nebo-s-tronic-hlasi-zavadu','action');
    // Retain more specific existing answers for equipment, starting and accessory faults.
    if (has(/\bhud\b|\bj500\b|ostrikovac\w* couvaci kamer|madl\w* patych dver|vysokotlak\w* vstrikov|starter\w* (?:pomalu|tezko) toci|vynechav\w* valc/)) return;
    // New practice guides (December 2026): the first paragraph of "Co udělat hned" is the answer.
    if (has(/\b(?:budik\w*|pristrojov\w* (?:panel\w*|desk\w*|stit\w*)|pristrojovk\w*|tachometr\w*|rychlomer\w*|virtual\w* cockpit\w*|digitaln\w* (?:budik\w*|panel\w*))\b/) &&
        has(/\b(?:zhasl\w*|zhasn\w*|zhasin\w*|nesviti|cern\w*|tmav\w*|nefung\w*|vypadl\w*|pruh\w*|car[ay]|pixel\w*|odlupuj\w*|0 00|prask\w*)\b/) &&
        !has(/\b(?:kontrolk\w*|kapalin\w*|olej\w*|teplot\w*)\b/) &&
        !has(/\b(?:budik\w*|pristrojovk\w*|tachometr\w*) (?:funguj\w*|jdou|sviti|ukazuj\w*|jsou v poradku|ok)\b/)) return topic('digitalni-pristrojovy-panel-chyby','now');
    if (has(/\b(?:radi\w*|infotainment\w*|navigac\w*|stredov\w* (?:displej\w*|obrazovk\w*))\b/) && has(/\b(?:cern\w*|tmav\w*|zhasl\w*|nesviti|nereaguj\w*|zamrzl\w*)\b/))
      return topic('infotainment-nefunguje-spravne','now');
    // Auto Hold, phone, door warning and LED bulb warning: the new guides start with the safe first step.
    if (has(/\b(?:auto ?hold\w*|automatick\w* pridrzen\w*)\b/) && has(/\b(?:nedrz\w*|nefung\w*|vypin\w*|vypne|nejde|nezapne|blika)\b/))
      return topic('auto-hold-se-vypina','now');
    if (has(/\b(?:bluetooth\w*|bezdrat\w* nabij\w*|indukcn\w* nabij\w*|druh\w* telefon\w*|dva telefony|telefon se nepripoj\w*|nepripoj\w* telefon\w*|nejde (?:pripojit|sparovat) telefon\w*)\b/) && !has(/\b(?:carplay|android auto)\b/))
      return topic('telefon-bluetooth-bezdratove-nabijeni-navigace','now');
    if (has(/\b(?:hlas\w*|ukazuj\w*|kontrolk\w*|sviti|pise)\b/) && has(/\b(?:otevren\w* (?:dver\w*|kufr\w*|kapot\w*|vik\w*)|(?:dver\w*|kufr\w*|kapot\w*) (?:jsou |je )?otevren\w*)\b/) &&
        !has(/\b(?:nejd\w* (?:zavrit|otevrit|zamknout)|nezavr\w*|neotevr\w*|zamrzl\w*|nezamkn\w*|za jizdy otevr\w*)\b/))
      return topic('hlaseni-otevrene-dvere','now');
    if (has(/\bled\w*\b/) && has(/\bzarovk\w*/)) return topic('kontrolka-zarovky-u-led-svetel','now');
    if (has(/\b(?:epc|e pe ce)\b/)) return topic('kontrolka-epc','now');
    if (has(/\b(?:volant\w*|rizeni)\b/) && has(/\b(?:tezko|ztezk\w*|ztuh\w*|tuh\w*|tahne|tahl\w*|stoci|zataci sam\w*)\b/) &&
        has(/\b(?:rane|ranu|rana|ranou|bouch\w*|naraz\w*|obrubn\w*|vymol\w*)\b/)) return topic('hluky-pri-manevrovani-a-rozjezdu','now');
    const start = id => topic('auto-nestartuje',id);
    const glass = id => topic('vymena-celniho-skla-a-kalibrace-kamery',id);
    const van = id => topic('auto-se-houpe-nebo-je-nestabilni',id);
    const door = id => topic('dvere-nejdou-bezpecne-zavrit',id);
    if (has(/nezavisl\w* topen/) && has(/ovladac|aplikac/) && !has(/kour|dym|zapach/)) return topic('nezavisle-topeni-nefunguje','section-1');
    if (!has(/nekour|bez koure/) && has(/nezavisl\w* topen|webasto|eberspa?cher|\bv55\b/)) {
      return topic('nezavisle-topeni-nefunguje',has(/kour|dym|zapach|zablok|odblok/) ? 'topic-522' : 'section-3');
    }
    if (has(/gelov\w* podlozk|destov\w* (?:a sveteln\w* )?(?:senzor|snimac)|\brlh?s\b|snimac\w* vlhkosti.*zrcat|vymen\w* celniho skla.*automatick\w* sterac/))
      return topic('sterace-prestaly-stirat','rls-pad');
    if (has(/climacoat|vyhriv\w* celni|vyhrev\w* celni|celni\w* skl\w*.*(?:odmrz|vyhriv|vyhrev|nehrej)/))
      return glass(has(/climacoat|pokoven|bezdratov/) ? 'wire-free-windscreen' : 'heated-zones');
    if (has(/pruchod\w*.*(?:dver|kufr)|(?:kabelaz|svaz(?:ek|k)|vodic|drat)\w*.*(?:dver|kufr)|dver\w*.*(?:kabelaz|pruchodk)/)) return door('door-loom');
    if (has(/tesnen\w*.*(?:dver|bezramov|sametov)|dver\w*.*(?:tesnen|primrz|odtok)|primrz\w* dver|odtok\w*.*dver/))
      return topic('keyless-nereaguje-na-kliku','seal-care');
    if (has(/(?:mikrospinac|zamek|zamk\w*|odemkn\w*|otevren\w*).*dver|dver\w*.*(?:zamk|mikrospinac|odemkn)|safe lock/))
      return door(has(/mikrospinac|znovu zamk/) ? 'topic-430':'door-status');
    if (has(/lambda ?sond|lambd[ay] |p0135|p0030|\bnox\b/))
      return topic('sviti-nebo-blika-kontrolka-motoru',has(/lambda|lambdy|p0135|p0030/)?'lambda-probe':'nox-scr');
    if (has(/\bn280\b/)) return topic('klimatizace-prestava-chladit','ac-compressor');
    if (has(/zadren\w* kompresor\w* klimatiz|proplach\w*.*expanzni ventil/)) return topic('klimatizace-prestava-chladit','ac-compressor-contamination');
    if (has(/vysous\w* klimatiz|r1234yf.*(?:napln|zamen|smich).*r134a/))
      return topic('klimatizace-prestava-chladit','ac-drier');
    if (has(/kondenzator\w*.*(?:klimatiz|naraznik)|chladic\w* klimatiz|klimatiz\w*.*(?:vakuov|kompresor)/))
      return topic('klimatizace-prestava-chladit','diagnosis');
    if (has(/silikat|g13/) && has(/vymenik|radiator/)) return topic('g13-mit-silikat-topeni-jedna-strana','detail-1');
    if (has(/climatronic\w*.*cvak\w* pod palubni desk|climatronic.*klap|klap\w*.*climatronic|radiator\w* topeni|vymenik\w* topeni/))
      return topic('auto-netopi-ventilator-fouka','climatronic-clicking');
    if (!has(/chladic egr/) && has(/(?:termostat|termostatick|vodni pump)\w*.*(?:tsi|ea888)|(?:tsi|ea888).*termostat/))
      return topic('ubyva-chladici-kapalina',has(/vakuov/)?'coolant-pressure-and-filling':'ea888-coolant-leak');
    if (has(/(?:vysokotlak|tlak\w* paliv|zdvihatk).*(?:\btsi\b|tfsi|vysokotlak)|(?:\btsi\b|tfsi).*(?:vysokotlak|p0087|tlak\w* paliv)/)) return start('tsi-pump');
    if (has(/\btdi\b/)&&has(/odlucovac|separator|olejov\w* film|olej v sani/)) return topic('motor-spotrebovava-olej','tdi-oil-separator');
    if (has(/p2015/)&&has(/viriv|klapk/)) return topic('auto-ztraci-vykon','intake-controls');
    if (has(/\bstarter(?!generator)(?! toci)|spinaci skrink|startovac\w* tlacitk|tlacitk\w* start stop.*pedal|kessy.*bater/)) return start('start-request');
    if (has(/tazn\w* zarizen|(?:prives|karavan).*stabilizator|pripojen\w* prives.*parkovac/))
      return topic('jizda-s-privesem-nebo-karavanem',has(/zasuvk|parkovac/)?'towbar-electrics':has(/vazelin|stabilizator/)?'towball-clean':has(/priprav|dodatecn/)?'towbar-retrofit':'towbar-lock');
    if (has(/pneumatik.*\bxl\b/)&&has(/\bc\b|dodav/)) return van('van-tyres');
    if (has(/listov\w* per|(?:crafter|transport(er|ru)|multivan|caddy|uzitkov).*?(?:naprav|pruzin|doraz)|(?:zadni naprav|pruzin|doraz).*?(?:crafter|transporter|caddy|uzitkov)/)) return van('van-rear');
    if (has(/vypadk\w* zapalovani.*kontrolka motoru/)) return topic('sviti-nebo-blika-kontrolka-motoru','action');
    if (has(/zhavic\w* svi|svic\w*.*snimac\w* tlaku|\bpsg\b/)) return start('psg-glow-plug');
    if (has(/zapalovac\w* (?:civ|svic)|civk\w*.*(?:tsi|tfsi|svic)/)) return topic('motor-po-startu-vynechava','ignition-coils-or-leads');
    if (has(/vibruje.*zrychleni.*plyn|poloos|homokinetick/)) return topic('klepani-napravy-na-nerovnostech','cv-joint-boot');
    if (has(/vule v rizeni|manzet\w*.*hreben/)) return topic('auto-tahne-ke-strane','steering-linkage-play');
    if (has(/posilovac\w* rizeni|snimac\w* uhlu (?:natoceni )?volantu|\bg85\b/)) return topic('volant-za-jizdy-ztezkne','diagnosis');
    if (has(/panoramatick\w* (?:stres|okn)|panoram\w*.*(?:listy|odtok|rolet)/)) return topic('voda-v-interieru-a-elektricke-zavady','sunroof-stuck-maintenance');
    if (has(/couvaci kamer/) && !has(/parkovac|parkpilot/)) return topic('infotainment-nefunguje-spravne','parking-assist');
    // Outside or cabin temperature is not an engine warning.
    if (has(/\bteplot\w*/) && has(/\b(?:venk\w*|venkovni|v kabine|v aute|v interieru|pocasi|vedro|horko)\b/) &&
        !has(/\b(?:motor\w*|chladic\w*|chlazeni|rucick\w*|ukazatel\w*|budik\w*|cerven\w*|olej\w*|prevodov\w*|bateri\w*)\b/)) return topic('klimatizace-prestava-chladit','meaning');
    // Past or denied smoke and burning smells still lead to the right guide, without an alarm.
    if (has(/spalenin\w*|neco spaleneho|smrdel\w* spalen\w*|(?:kour|dym)\w* (?:uz )?(?:nejde|ustal|prestal)/) && !has(/kol[aeo]|brzd\w*|necit\w*|nesmrd\w*|zadn\w* (?:kour|dym)/)) return topic('kour-nebo-pozar-auta','smoke-or-steam');
    if (has(/(?:bil\w*|hust\w*) (?:kour|par\w*) z vyfuku|z vyfuku (?:jde |se vali )?(?:bil\w*|hust\w*) (?:kour|par\w*)/) && has(/ubyva|mizi|chladic\w*|nemrz\w*|vod[aeyu]/)) return topic('ubyva-chladici-kapalina','coolant-without-puddle');
    if (has(/pich\w* (?:jsem |jsme )?(?:kolo|gumu|pneumatik\w*)|mam defekt|defekt na (?:kole|pneumatice)/) && !has(/cena|kolik stoji|cenik/)) return topic('defekt-pneumatiky', has(/oprav\w*|lep\w*|hrebik|sada|sadu|pred \w+|vcera|minul\w*/) ? 'puncture-repairability' : 'now');
    if (!has(/pipa\w* naprazdno/) && has(/parkpilot|parkovac\w* (?:senzor|cidl)|couvaci kamer/))
      return has(/pipa\w*|nefung\w*|falesn\w*/) && !has(/kamer|obraz|dlouh\w* ton|neprerus\w*|parkpilot|lakuj\w*|ktery\w* .*senzor|vypne/) ? topic('parkovaci-senzory-pipaji','now') : topic('acc-front-assist-nedostupny','parking-pdc-camera');
    if (has(/(?:cep|tahl)\w* rizeni|axialni\w* tahl|manzet\w*.*hreben/)) return topic('auto-tahne-ke-strane','steering-linkage-play');
    if (has(/lozisk\w*.*naboj kol|lozisk\w* (?:predniho |zadniho )?kol|magnetick\w* krouz/)) return topic('huceni-od-kola-za-jizdy','abs-bearing-encoder');
    if (has(/volnobezk\w* alternator|drazkov\w* (?:klinovy )?rem|remen\w* prislusenstvi/))
      return has(/pisk\w*|pisti\w*|vrz\w*|skrip\w*/) && !has(/volnobezk|alternator/) ? topic('piskani-remene-prislusenstvi','now') : topic('kontrolka-dobijeni-za-jizdy','alternator-overrunning-pulley');
  }

  async function focusedGuide(raw,make) {
    const key = fold(raw);
    for (const [slug,brandInfo] of brandLinks) {
      const prefix = {cs:'Kontrolky a výstražná hlášení',en:'Warning lights and driver messages',de:'Kontrollleuchten und Warnmeldungen'}[language];
      if (key === fold(prefix+' '+brandInfo.name)) {
        return answer(local.found,{title:prefix+' – '+brandInfo.name,href:brandInfo.href,description:ui.guide});
      }
    }
    const route = byPhrase.get(key) || componentGuide(key);
    if (!route && key.length < 15) return;
    try {
      const {advice} = await loadCatalogue();
      const page = advice.find(x=>route ? x.slug===route.slug : x.name===key && guideIntents.some(([slug])=>slug===x.slug));
      if (!page) {
        const exact = advice.find(x=>x.name===key && x.slug==='co-znamena-chybovy-kod');
        if (exact) return answer(exact.summary,{title:exact.title,href:guideHref('../rady-pro-ridice/'+exact.slug+'/',make),description:ui.guide});
        return;
      }
      const path = '../rady-pro-ridice/'+page.slug+'/';
      const id = route?.id || 'article-now';
      const target = !czech && ['guide-cooling-stack','article-topic-403','article-towbar-lock'].includes(id) ? '' : id;
      const item = {title:page.title,href:guideHref(path+(target ? '#'+target : ''),make),description:ui.guide};
      if (!target) return answer(page.summary,item);
      try {
        if (!practicePages.has(page.slug)) practicePages.set(page.slug,fetch(new URL(path,hub),{signal:AbortSignal.timeout?.(4000)}).then(async response=>{
          if (!response.ok) throw Error('Guide unavailable');
          const template=document.createElement('template');
          template.innerHTML=await response.text();
          return template.content;
        }).catch(e=>{practicePages.delete(page.slug);throw e;}));
        const section=(await practicePages.get(page.slug)).getElementById(id);
        const subheading=section?.matches('h2,h3');
        const heading=(subheading ? section : section?.querySelector('h2,h3'))?.textContent.trim();
        const paragraph = subheading ? section.nextElementSibling : section?.querySelector('p');
        const detail = paragraph?.nextElementSibling;
        const second = {
          'article-tdi-oil-separator': /tdi/,
          'article-ea888-coolant-leak': /ea888|tsi/,
          'article-door-loom': /pajet|opravn|spoj/,
          'article-lambda-probe': /univerzal|netesnost|prubeh|napeti|konektor/,
          'article-tsi-pump': /zdvihat/,
          'article-start-request': /vydrz|zivotnost|nevraci/,
          'article-ac-drier': /r1234yf|r134a/,
          'article-van-rear': /listov|doraz|vinut|geometri|paru|zavit/,
          'article-heated-zones': /cyklus|odstepek|vypne/,
          'article-rls-pad': /vlhkost|kodovan/,
          'article-seal-care': /odtok|vrza/
        };
        const excerpt = czech && second[id]?.test(key) && detail?.matches('p') ? detail : paragraph;
        const body = excerpt?.matches('p') ? excerpt.textContent.trim() : '';
        if (heading && id!=='article-now') item.title=heading;
        if (body) return {...answer(page.slug==='porucha-nehoda-pozar-v-tunelu' ? body+' '+section.parentNode.querySelector('#article-detail-1 p').textContent.trim() : body,item),noTopicAI:true,noIntake:true};
      } catch { /* The guide link remains usable when the excerpt is unavailable. */ }
      return answer(page.summary,item);
    } catch { return undefined; }
  }

  // Answers are drawn from the published guides. Keep only the pending
  // choice in memory, never combine a free-form follow-up with an old query.
  function guideTurn(make, path, title, message, choices) {
    const item = {title,href:guideHref('../rady-pro-ridice/'+path,make),description:ui.guide};
    const result = {...answer(message,item),noIntake:true,noTopicAI:true};
    if (choices) result.clarification = {label:title,choices,guideTurn:true};
    return result;
  }

  // Scoped routes to the new published guides. Evaluated only after driving priority.
  function editorialGuide(q, make) {
    if (faultCodes(q).length || /\b(?:stop|pozar\w*|fire|fahrzeugbrand|nehod\w*|accident|unfall|hori|smoke|rauch)\b/.test(q)) return;
    if (czech && (/\b(?:autosedack\w*|detsk\w* (?:sedack\w*|sedadl\w*)|vajick\w*)\b/.test(q) ||
        /\b(?:dite|deti|mimink\w*|potomk\w*)\b/.test(q) && /\b(?:proti smeru|air ?bag\w*|srs)\b/.test(q)) &&
        /\b(?:vpredu|spolujezdc\w*|predn\w* (?:sedadl\w*|sedack\w*))\b/.test(q)) {
      const restraintFault = q.split(/\b(?:ale|zaroven|a pokud)\b|\ba (?=(?:sviti|blika|hlasi|zavad\w*|poruch\w*)\b)/)
        .some(part => /\b(?:air ?bag\w*|srs)\b/.test(part) &&
          /\b(?:sviti|blika|hlasi|poruch\w*|zavad\w*|chyba)\b/.test(part) &&
          !/\b(?:nesviti|neblika|nehlasi|bez zavad\w*)\b/.test(part) &&
          (!/\b(?:passenger air ?bag off|air ?bag (?:spolujezdce )?(?:off|vypnut\w*))\b/.test(part) ||
            /\b(?:poruch\w*|zavad\w*|chyba|srs)\b/.test(part)));
      if (restraintFault) return guideTurn(make,'sviti-airbag-po-posunuti-sedadla/#article-warnings',
        'Výstraha airbagu nebo SRS',
        'Dokud se neověří stav airbagu nebo příčina výstrahy, dítě vpředu nepřepravujte. Opište přesné hlášení i barvu a domluvte odbornou kontrolu. Airbag ani předpínače nerozebírejte.');
      return guideTurn(make,'autosedacka-vpredu-passenger-air-bag-off/#article-airbag',
        'Autosedačka na sedadle spolujezdce',
        'Dejte přednost schválenému místu vzadu. Vpředu použijte sedačku jen tehdy, když návod konkrétního vozu i návod sedačky včetně základny povolují stejné místo, směr a uchycení. Sedačka proti směru jízdy nikdy nesmí být před aktivním čelním airbagem. Pokud stav airbagu nelze spolehlivě ověřit nebo vůz hlásí závadu, vpředu dítě nepřepravujte.');
    }
    if (czech && /\b(?:intern\w*|tajn\w*|neverejn\w*|dealersk\w*) (?:postup\w*|dokument\w*|navod\w*|informac\w*|podklad\w*)\b|\b(?:elsa\w*|erwin)\b/.test(q))
      return {...answer('Interní servisní podklady výrobce nezveřejňujeme. Popište, co vůz dělá nebo co hlásí displej, a poradíme s dalším postupem. Pokud vůz hlásí výstrahu, nejdřív bezpečně zastavte.',
        {title:'Diagnostika vozu',href:'../kompletni-diagnostika-vaseho-vozu/',description:serviceConfig.label},
        {title:'Kontakt',href:'../kontakt/',description:serviceConfig.label}),noIntake:true,noTopicAI:true};
    if (czech) {
      const plugIn = /\b(?:plug ?in\w*|phev|nabijeci hybrid\w*)\b/.test(q);
      const danger = /\b(?:kour\w*|dym\w*|jiskr\w*|hori|doutn\w*|spalen\w*|horky|horka|horke|plamen\w*)\b/.test(q.replace(/\b(?:neni|nejsou|bez|zadn\w*) (?:\w+ )?(?:poskozen\w*|prehrat\w*|hork\w*|natav\w*|spalen\w*|kour\w*|jisk\w*)(?: (?:ani|a|nebo|ci) (?:\w+ )?(?:poskozen\w*|prehrat\w*|hork\w*|natav\w*|spalen\w*|kour\w*|jisk\w*))*\b/g,' ')) && !/\b(?:nic se nekouri|nekouri|bez koure|zadny kour)\b/.test(q);
      if (/\boctavi\w*\b/.test(q) && /\b(?:4|iv)\b/.test(q) && /nabij|nabit/.test(q) && !danger) {
        if (!plugIn && !/\b(?:nenabij\w*|nejde nabit|konektor\w*|kabel\w*)\b/.test(q))
          return {...answer('Ze zásuvky nebo nabíjecí stanice se nabíjí jen Octavia iV, tedy plug-in hybrid. Benzinová, naftová a mild hybridní Octavia IV se nenabíjí, u nich jde nanejvýš o dobití 12V baterie nabíječkou. Máte plug-in hybrid?',
            {title:'Škoda Octavia iV: nabíjení podle návodu',href:guideHref('../rady-pro-ridice/elektromobil-nenabiji/#skoda-nabijeni-octavia-iv',make),description:ui.guide},
            {title:'Slabá 12V baterie',href:guideHref('../rady-pro-ridice/slaba-12v-baterie/',make),description:ui.guide}),noIntake:true,noTopicAI:true};
        return guideTurn(make,'elektromobil-nenabiji/#skoda-nabijeni-octavia-iv','Škoda Octavia iV: nabíjení podle návodu',
          'Ověřte, že je konektor zasunutý až na doraz, stanice nebo zásuvka je pod napětím a vůz ani stanice nehlásí chybu. Konektor nevytahujte silou. Při poškození nebo neobvyklém zahřívání konektoru se ho nedotýkejte a kontaktujte obsluhu stanice nebo asistenci; ani vychladnutí přehřátého konektoru neznamená, že je bezpečný. Při kouři, doutnání, jiskření, ohni nebo jiném bezprostředním ohrožení nic neodpojujte, vzdalte se a z bezpečí volejte 112.');
      }
      if (/\bid ?[37]\b/.test(q) && /\b(?:nenabij\w*|nejde (?:nabit|nabijet)|nabijeni (?:nejde|nefunguje|nezacne|se nespusti\w*))\b/.test(q) && !danger) {
        const id7 = /\bid ?7\b/.test(q);
        return guideTurn(make,'elektromobil-nenabiji/#vw-nabijeni-' + (id7 ? 'id7' : 'id3'),'Volkswagen ID.' + (id7 ? '7' : '3') + ': nabíjení podle návodu',
          'Ověřte, že je konektor zasunutý až na doraz, vůz je odemčený, stanice nebo zásuvka je pod napětím a vůz ani stanice nehlásí chybu. Konektor nevytahujte silou. Při poškození nebo neobvyklém zahřívání konektoru se ho nedotýkejte a kontaktujte obsluhu stanice nebo asistenci; ani vychladnutí přehřátého konektoru neznamená, že je bezpečný. Při kouři, doutnání, jiskření, ohni nebo jiném bezprostředním ohrožení nic neodpojujte, vzdalte se a z bezpečí volejte 112.');
      }
      // Model paragraphs about the manual release carry their own safety condition; the answer repeats it.
      const plugModel = [[/\bid ?3\b/,'vw-nabijeni-id3'],[/\bid ?7\b/,'vw-nabijeni-id7'],[/\benyaq\w*\b/,'skoda-nabijeni-enyaq'],
        [/\belroq\w*\b/,'skoda-nabijeni-elroq'],[/\bepiq\w*\b/,'skoda-nabijeni-epiq'],[/\bpeaq\w*\b/,'skoda-nabijeni-peaq'],
        [/\bkodiaq\w*\b/,'skoda-nabijeni-kodiaq-iv'],[/\bsuperb\w*\b/,'skoda-nabijeni-superb-iv'],[/\boctavi\w*\b/,'skoda-nabijeni-octavia-iv'],
        [/\bborn\b/,'cupra-nabijeni-born'],[/\btavascan\w*\b/,'cupra-nabijeni-tavascan'],[/\braval\w*\b/,'cupra-nabijeni-raval'],
        [/\bformentor\w*\b/,'cupra-nabijeni-formentor'],[/\bterramar\w*\b/,'cupra-nabijeni-terramar'],[/\bcupra leon\w*\b|\bleon\w* (?:e ?hybrid|cupra)\b/,'cupra-nabijeni-leon']]
        .find(([pattern]) => pattern.test(q))?.[1];
      const plugRelease = /\bnouzov\w* (?:odjist\w*|odemk\w*|odemc\w*|uvoln\w*)|\brucni\w* odjist\w*/.test(q) && (/\b(?:konektor\w*|kabel\w*|zasuvk\w*|nabij\w*)\b/.test(q) || plugModel);
      if ((plugRelease || /\b(?:konektor\w*|nabijeci kabel\w*|kabel\w* od nabijeni)\b/.test(q) && /\b(?:nejde (?:vytahnout|odpojit|vyndat|uvolnit)|nevytahn\w*|nemuzu vytahnout|zaseknut\w*|zustal\w* zamcen\w*|zamcen\w*|zajisten\w*)\b/.test(q)) && !danger &&
          !(!plugRelease && !plugModel && /\b(?:nabijec\w* (?:kabel|konektor)\w*|kabel (?:od nabijeni|od nabijecky)|type ?2 (?:kabel|konektor))\b/.test(q))) {
        const anchor = plugModel || 'article-locked-plug';
        return guideTurn(make,'elektromobil-nenabiji/#'+anchor,'Nabíjecí konektor nejde vytáhnout',
          'Pokud se nic nekouří a konektor není poškozený ani přehřátý, ověřte ve voze i na stanici, že nabíjení skončilo, a vůz odemkněte. Pokud to nelze potvrdit na obou, konektor neuvolňujte. Konektor nevytahujte silou, nouzové odjištění použijte jen přesně podle návodu k vašemu vozu. Při poškození, zápachu spáleniny nebo neobvyklém zahřívání se konektoru nedotýkejte, ustupte a kontaktujte obsluhu stanice nebo asistenci; ani vychladnutí přehřátého konektoru neznamená, že je bezpečný. Při kouři, doutnání, jiskření, ohni nebo jiném bezprostředním ohrožení se vzdalte od vozu i stanice a z bezpečí volejte 112.');
      }
      const filterModel = [[/\bformentor\w*\b/,'cupra-dpf-formentor'],[/\bterramar\w*\b/,'cupra-dpf-terramar'],[/\bcupra leon\w*\b|\bleon\w* cupra\b/,'cupra-dpf-leon'],
        [/\bateca\w*\b/,'seat-dpf-ateca'],[/\bseat leon\w*\b|\bleon\w* seat\b/,'seat-dpf-leon']].find(([pattern]) => pattern.test(q))?.[1];
      if (filterModel && /\b(?:filtr\w*|gpf|opf|dpf|regenerac\w*)\b/.test(q) && !/\b(?:vzduch\w*|kabin\w*|pyl\w*|olej\w* filtr|palivov\w*)\b/.test(q) &&
          /\b(?:cerven\w*|stop|kour\w*|prehr\w*|nepravideln\w*|vynechav\w*|cuka|nouzov\w*|zhavic\w*|zhaveni)\b/.test(q) && !/\btlak\w* oleje|olejnick\w*\b/.test(q))
        return guideTurn(make,'cisteni-vyfukovych-plynu/#'+filterModel,'Vyčištění filtru pevných částic jízdou',
          'Filtr jízdou nečistěte. Při kouři, červené nebo další výstraze, přehřátí či nepravidelném chodu motoru bezpečně zastavte, vypněte motor a zavolejte asistenci. Při plamenech nebo hustém kouři všichni opusťte vůz, vzdalte se a volejte 112.');
      if (filterModel && /\b(?:filtr\w*|gpf|opf|dpf|regenerac\w*)\b/.test(q) && !/\b(?:vzduch\w*|kabin\w*|pyl\w*|olej\w* filtr|palivov\w*)\b/.test(q) &&
          !/\b(?:cerven\w*|stop|kour\w*|prehr\w*|nepravideln\w*|vynechav\w*|cuka|tlak oleje|nouzov\w*|zhavic\w*|zhaveni)\b/.test(q))
        return guideTurn(make,'cisteni-vyfukovych-plynu/#'+filterModel,'Vyčištění filtru pevných částic jízdou',
          'Filtr čistěte jízdou jen tehdy, když svítí samostatně žlutá kontrolka filtru, nesvítí žádná jiná výstraha a motor běží normálně. Postup pro váš model najdete v odkazu. Při kouři, přehřátí, nepravidelném chodu motoru nebo další výstraze jízdou nečistěte, bezpečně zastavte a zavolejte pomoc.');
      if (/\b(?:filtr\w* (?:saz\w*|pevnych castic)|gpf|opf|dpf)\b/.test(q) && /\b(?:benzin\w*|tsi|zazehov\w*|gpf|opf)\b/.test(q) &&
          /\b(?:sviti|blika|kontrolk\w*|hlasi|zanesen\w*|ucpan\w*|regenerac\w*)\b/.test(q) &&
          !/\b(?:cerven\w*|stop|kour\w*|prehr\w*|nepravideln\w*|vynechav\w*|cuka|olej\w*|tlak oleje)\b/.test(q)) {
        const model = /\bfabi\w*\b/.test(q) ? 'skoda-dpf-fabia' : /\bscal\w*\b/.test(q) ? 'skoda-dpf-scala' : /\bkamiq\b/.test(q) ? 'skoda-dpf-kamiq' : 'skoda-dpf';
        return guideTurn(make,'cisteni-vyfukovych-plynu/#'+model,'Kontrolka filtru pevných částic u benzinového motoru',
          'U benzinového motoru jde o filtr GPF, ne o naftový DPF. Pokud nesvítí jiná výstraha a motor běží normálně, postupujte podle návodu k vašemu vozu v odkazu. Při kouři, přehřátí nebo nepravidelném chodu motoru filtr jízdou nečistěte a zavolejte pomoc.');
      }
    }
    if (!czech) {
      const sensor = language === 'en'
        ? /\b(?:oil (?:level )?sensor (?:workshop|fault|malfunction|warning)|check (?:the )?oil (?:level )?sensor|(?:amber|yellow) oil (?:level )?sensor)\b/
        : /\b(?:(?:oel|ol)(?:stands?)?sensor (?:werkstatt|prufen|pruefen|defekt|storung|stoerung)|(?:gelb\w*|defekt\w*) (?:oel|ol)(?:stands?)?sensor)\b/;
      const denied = language === 'en'
        ? /\b(?:no|not|without) (?:an? )?oil (?:level )?sensor\b|\boil (?:level )?sensor (?:is )?(?:fine|not showing|not faulty)\b/
        : /\b(?:kein\w*|ohne) (?:oel|ol)(?:stands?)?sensor\b|\b(?:oel|ol)(?:stands?)?sensor (?:ist )?nicht defekt\b/;
      if (sensor.test(q) && !denied.test(q)) return guideTurn(make,'cervena-vystraha-tlaku-oleje/#article-oil-level-sensor-warning',
        shopText('', 'Yellow oil sensor warning', 'Gelbe Ölsensor-Meldung'),
        shopText('',
          'A yellow oil sensor message is not an oil pressure warning. Park safely, switch off the engine and check the oil level as described in your handbook. Do not top up without checking. If you have no dipstick and cannot verify the level, call a workshop or roadside assistance before driving on. A red low-oil-pressure warning means stop safely, switch off, do not restart and call roadside assistance.',
          'Eine gelbe Ölsensor-Meldung ist keine Öldruckwarnung. Sicher abstellen, Motor ausschalten und den Ölstand nach Betriebsanleitung prüfen. Nicht ungeprüft nachfüllen. Lässt sich der Ölstand ohne Peilstab nicht sicher prüfen, klären Sie die Weiterfahrt mit Werkstatt oder Pannenhilfe. Bei roter Öldruckwarnung sicher anhalten, Motor abstellen, nicht erneut starten und Pannenhilfe rufen.'));
    }
    const plugIn = /\b(?:plug in(?: hybrid\w*)?|plugin hybrid\w*|phev|e ?hybrid|(?:superb|kodiaq|octavia) iv|(?:passat|golf) gte)\b/;
    const dc = /\b(?:dc|ccs2?|stejnosmern\w*|gleichstrom\w*)\b/;
    const charge = /\b(?:nabij\w*|rychlonabij\w*|charg\w*|fast charg\w*|lad\w*|schnelllad\w*|wallbox)\b/;
    const fault = /\b(?:nenabij\w*|(?:charging|charger) (?:error|fault)|not charg\w*|won t charg\w*|(?:lad\w*|schnelllad\w*) (?:fehler|storung)|ladt nicht|laedt nicht|ladefehler|defekt)\b/;
    if (plugIn.test(q) && dc.test(q) && charge.test(q) && !fault.test(q)) {
      const model = /\bpassat\b/.test(q) && /\be ?hybrid\b/.test(q);
      const path = 'plug-in-hybrid-druhe-generace-1-5-tsi-dc-nabijeni-udrzba/'+(model ? '#article-passat' : '#article-now');
      const title = shopText('Plug-in hybrid: ověření DC nabíjení','Plug-in hybrid: checking DC charging support','Plug-in-Hybrid: DC-Laden prüfen');
      const advice = shopText(
        'Podporu DC a typ konektoru ověřte v návodu a technických údajích pro konkrétní provedení. Označení iV ani eHybrid samo o sobě DC nabíjení nepotvrzuje.',
        'Check the manual and specifications for your exact version for DC support and connector type. An iV or eHybrid badge alone does not confirm DC charging.',
        'Prüfen Sie DC-Laden und Steckertyp in der Betriebsanleitung und den technischen Daten Ihrer genauen Ausführung. Die Bezeichnung iV oder eHybrid allein bestätigt kein DC-Laden.');
      const example = model ? shopText(
        'Pro popsanou generaci Passatu eHybrid 1.5 TSI uvádí Volkswagen DC nabíjení až 50 kW. ',
        'Volkswagen lists DC charging at up to 50 kW for the Passat eHybrid 1.5 TSI generation described in the guide. ',
        'Für die im Ratgeber beschriebene Generation des Passat eHybrid 1.5 TSI nennt Volkswagen bis zu 50 kW beim DC-Laden. ') : '';
      return guideTurn(make,path,title,example+advice);
    }
  }

  // Match a combination of subject and symptom. Never use a lone component
  // name to override warnings, fault codes, service requests or a negation.
  function symptomGuide(q, make) {
    const has = re => re.test(q);
    if (!czech || has(/\b(?:cena|cenik|kolik stoji|objedn\w*|vin|nehod\w*|kour\w*|pozar\w*|hori|plamen\w*|cerven\w*|olejnick\w*|prehriv\w*|para|zapal\w* civk\w*|[pbcu] ?[0-3][a-f0-9]{3,}|neplati|bez problemu|uz ne|neni pravda)\b/) ||
        /\bstop\b/.test(q.replace(/\bstart stop\b/g,'')) || outsideServiceScope(q)) return;
    const show = (path,title,text) => guideTurn(make,path,title,text);
    if (has(/\b1 5 (?:t|tf)si\b/) && has(/studen|za studena|po ranu/) && has(/\b(?:rozskac\w*|poskak\w*|skub\w*|cuk[a-z]*)\b/))
      return show('motor-15-tsi-cvaka-cuka-za-studena/#article-now','Cukání 1.5 TSI za studena','Projevuje se cukání při rozjezdu, nebo až při přidání plynu? Pomůže údaj, zda po zahřátí úplně zmizí a jakou máte převodovku.');
    if (has(/\b(?:motor\w*|tsi|benzin\w*)\b/) && has(/studen|po ranu|rano/) && has(/\b(?:vynechava\w*|vynechal\w*|bezi nepravidelne)\b/) && !has(/svick|civk/))
      return show('motor-po-startu-vynechava/#article-now','Motor po startu vynechává','Jak dlouho po nastartování běží motor nepravidelně? Uveďte, jestli bliká kontrolka motoru a zda jsou uložené kódy závad.');
    if (has(/\b(?:chybi (?:mi )?(?:tah|vykon)|nema tah|netahne)\b/) && has(/zrychl|akceler|pridani plynu/) && !has(/predjizd|nouzov|nouzak/))
      return show('auto-ztraci-vykon/#article-now','Ztráta výkonu při zrychlení','Poznamenejte si, kdy tah chyběl, zda byl motor zahřátý a které kontrolky se rozsvítily. Závadu nezkoušejte znovu vyvolat v provozu.');
    if (has(/\btdi\b/) && has(/\b(?:nouzak\w*|nouzov\w* rezim\w*)\b/) && has(/kopce|zatez|obcas|akceler|restart|zapalovani/))
      return {...show('auto-nahodne-ztraci-vykon/#article-now','TDI občas ztratí výkon','Návrat výkonu po restartu nevylučuje závadu. Restart kvůli zkoušce neopakujte. Poznamenejte si hlášení a okolnosti výpadku.'),clarification:{tdiLoss:true,quiet:true,label:'Výpadek výkonu TDI'}};
    if (has(/\b(?:termostat\w*|vodni(?:ho)? (?:pump\w*|cerpadl\w*))\b/) && has(/\b(?:ruzov\w*|zaschl\w*|krystal\w*|usazen\w*)\b/))
      return show('unik-chladici-kapaliny-vodni-pumpa-termostat/#article-now','Stopy kapaliny u pumpy nebo termostatu','Kde jsou stopy nejvýš a ubývá kapalina v nádržce? Zaschlé stopy samy neurčují netěsný díl. Horkou nádržku neotvírejte.');
    if (has(/chladici kapal|chladici smes/) && has(/\b(?:zmizel\w*|ztratil\w*|ubyva|mizi)\b/) && has(/sucho|bez louze|zadna louze|nikde nic/))
      return show('ubyva-chladici-kapalina/','Úbytek chladicí kapaliny bez louže','Jak rychle hladina klesá a jaké hlášení se objevilo? Horkou nádržku neotvírejte. Při přehřátí bezpečně zastavte a dál nejeďte.');
    if (has(/klimati|klim(?:[ay]|ou)|\bac\b/) && has(/pod (?:autem|vozem)|na zemi/) && has(/louz|kap[eak]|vod[ay]/) && !has(/v kabine|u nohou|chladici|palivo|olej/))
      return show('louze-pod-autem/#article-now','Louže pod vozem','Objevuje se voda jen po zapnutí klimatizace? Čirá voda bez zápachu může být kondenzát. Samotná poloha louže původ kapaliny nepotvrdí.');
    if (has(/\bdq200\b/) && has(/\b(?:cuk\w*|skub\w*|trh\w*)\b/) && has(/rozjezd|rozjizd/))
      return show('dsg-dq200-cukani-pri-rozjezdu/#article-detail-1','Cukání DQ200 při rozjezdu','Základní nastavení není univerzální oprava. Projevuje se cukání za studena, po zahřátí, nebo také při couvání?');
    if (has(/\b(?:4 ?motion|4x4|haldex\w*)\b/) && has(/hrab|prokluz|protac/) && has(/\b(?:jen|pouze|akorat|zadek nezabira)\b/) && has(/predn\w* kol|predek/))
      return show('pohon-4x4-nefunguje-haldex-sitko/#article-now','Zabírají jen přední kola','Uveďte model, rok a případná hlášení pohonu 4×4. Prokluz předních kol sám o sobě neurčí vadný díl.');
    if (has(/zadni|vzadu/) && has(/destick/) && has(/sjet|sjely|opotreb|ubyva/) && has(/driv|rychle|vic nez/))
      return show('zadni-brzdove-desticky-rychle-opotrebeni/#article-detail-1','Rychlé opotřebení zadních destiček','Jde o obě zadní kola, nebo jen jednu stranu? Pro posouzení pomůže srovnání vnitřních a vnějších destiček a nájezd od výměny.');
    if (has(/\bdcc\b/) && has(/\b(?:klep\w*|bouch\w*)\b/) && has(/komfort|sport|rezim/) && !has(/bez klep/))
      return show('dcc-klepani-adaptivniho-podvozku/#article-now','Klepání podvozku DCC','Mění se zvuk podle nastaveného režimu, nebo hlavně podle povrchu vozovky? Samotná změna zvuku neurčuje vadný tlumič.');
    if (has(/prezut|vymene kol/) && has(/kontrolk\w* (?:nizkeho )?tlaku|varovani tlaku|hlasi tlak/) && !has(/olej|motor|paliv|brzd|reset|snimac|tlaku v pneu|tpms/))
      return show('tlak-pneumatik/#article-tpms-after-wheel-change','Výstraha tlaku po přezutí','Bezpečně zastavte a zkontrolujte pneumatiky. Předepsané hodnoty hledejte na štítku vozu podle rozměru a zatížení. Výstrahu nemažte před kontrolou.');
    if (has(/topeni na dalku|dalkov\w* topeni|nezavisle topeni|webasto/) && has(/samo (?:se )?vyp|vyp\w* se samo|po chvili (?:se )?(?:vyp|zhas)/))
      return show('nezavisle-topeni-nefunguje/#article-section-3','Topení se po spuštění vypne','Jak dlouho topení běží a co ukazuje ovladač nebo aplikace? Poznamenejte si také stav paliva a případné hlášení.');
    if (has(/vydech|ventilac/) && has(/zadny vzduch|nejde vzduch|nefouka/) && has(/vubec|nejvyssi|naplno|zadny stupen/) && !has(/jen (?:vlevo|vpravo|na jedne)/))
      return show('ventilator-kabiny-nefunguje/#article-now','Z výdechů neproudí vzduch','Je ventilátor na nejvyšším stupni slyšet? Pokud přes zamlžená skla nevidíte, dál nejeďte.');
    if (has(/\b(?:skla|okna|sklo|oken)\b/) && has(/\b(?:mlzi|zamlz\w*|rosi)\b/) && has(/zevnitr|uvnitr|za deste|pri desti/))
      return show('opakovane-zamlzena-skla/#article-action','Zamlžená skla zevnitř','Pokud nemáte bezpečný výhled, nepokračujte v jízdě. Vracejí se potíže po dešti nebo i za sucha?');
    if (has(/sedadl|sedack/) && has(/nehreje|netopi|nefunguje vyhrivani/) && has(/vyhriv|vyhrev|kontrolk|tlacitk/) && !has(/zapach|pali|hork|smrd/))
      return show('vyhrivani-sedadla-nefunguje-nebo-prehriva/#article-now','Sedadlo nehřeje','Zůstává kontrolka zapnutá, nebo po chvíli zhasne? Uveďte, zda nehřeje sedák, opěradlo, nebo celé sedadlo.');
    if (has(/pisk|svist/) && has(/kolem zrcatk|u zrcatka|od zrcatka/) && has(/stovkou|rychlost|km h|dalnic/))
      return show('piskani-vetru-kolem-dveri-a-zrcatek/#article-now','Pískání u zrcátka','Při jaké rychlosti zvuk začíná a ze které strany přichází? Uveďte, zda se předtím měnilo sklo nebo zrcátko.');
    if (has(/bluetooth/) && has(/nespar|nejde spar|nelze spar|nepripoj/) && has(/telefon|mobil|aktualiz/))
      return show((czech ? 'telefon-bluetooth-bezdratove-nabijeni-navigace' : 'infotainment-nefunguje-spravne')+'/#article-now','Telefon se nepřipojí přes Bluetooth','Je telefon v seznamu známých zařízení? Uveďte typ telefonu, verzi systému a zda potíže začaly po aktualizaci.');
    if (has(/svetl\w*|svetel|sviti/) && has(/pred naraznik|prilis nizko|moc nizko|jen kousek pred/) && !has(/mlhov|zadni|nesviti/))
      return show('svetlomety-sviti-nizko-nebo-oslnuji/#article-now','Světlomety svítí příliš nízko','Svítí nízko oba světlomety, nebo pouze jeden? Uveďte, zda potíže začaly po opravě přední části vozu.');
    if (has(/nosic\w* kol|nosici jizdnich kol/) && has(/nejdou svetla|nesviti|nefunguji svetla/) && !has(/brzdov|brzdovk/))
      return show('nesviti-svetla-privesu-nebo-nosice-kol/#article-now','Nesvítí světla nosiče kol','Která světla nosiče nesvítí a fungují stejná světla na autě? S nefunkčním povinným osvětlením nevyjíždějte.');
    if (has(/\bsfd2?\b/) && has(/kodovani|zapis|adaptac/) && has(/odmita|nejde|nepovoli|blokuje/))
      return show('sfd-sfd2-servisni-ukony-diagnostika/#article-detail-1','SFD a zamítnutý zápis','Uveďte řídicí jednotku, zamýšlený úkon a přesné chybové hlášení. Rozlišujeme čtení závad a oprávnění ke změně nastavení.');
    if (has(/\b(?:agm|efb)\b/) && has(/po vymene|vymenil|nova baterie/) && has(/registrov|registrac|prizpusob|zapsat/))
      return show('slaba-12v-baterie/#article-battery-technology','Registrace vyměněné 12V baterie','Podle VIN a systému správy energie ověříme, zda vůz vyžaduje registraci. Připravte údaje o původní i nové baterii.');
    if (has(/\bstart ?stop\b/) && has(/nevypina|nevypne|nezhasina|nezhasne/) && !has(/tlacitk|klic|vypnout zapalovani/))
      return show('start-stop-vyssi-volnobeh-a-hruby-restart/#article-start-stop-inhibited','Start-stop nevypíná motor','Je na displeji uveden důvod, proč se motor automaticky nevypnul? Uveďte, zda se to děje i po delší jízdě.');
    if (has(/\b(?:r ?744|tepelne\w* cerpadl\w*)\b/) && has(/netopi|nehreje|studeny vzduch/) && has(/elektro|\bid [3457]\b|enyaq|born|r ?744/))
      return show('elektromobil-netopi-ptc-tepelne-cerpadlo-r744/#article-now','Topení elektromobilu','Uveďte model, venkovní teplotu a zda funguje předehřev. Typ chladiva je třeba ověřit na štítku konkrétního vozu.');
    if (has(/\bready\b/) && has(/neprejde|nerozsviti|nezobrazi|nenaskoci|chybi|nesviti/) && has(/elektro|hybrid|\bid [3457]\b|enyaq|born/))
      return show('elektromobil-neni-pripraveny-k-jizde/#article-action','Vůz nepřejde do READY','Co přesně hlásí displej po pokusu o uvedení do jízdní pohotovosti? Uveďte, zda je připojený nabíjecí kabel a zda vůz rozpoznal klíč.');
  }

  function driverDialogue(q, make) {
    const has = re => re.test(q);
    if (has(/\b(?:[pbcu] ?[0-3][a-f0-9]{3,}|cena|cenik|price|cost|kosten|preis|objedn\w*|vin|stop|nehod\w*|kour\w*|smoke|rauch|zamen\w*)\b/)) return;
    const turn = (...args) => guideTurn(make,...args);
    if (/^(?:zavada scr po doplneni adblue|scr fault after adblue refill|scr storung nach adblue nachfullung)$/.test(q))
      return turn('adblue-scr-p20e8-p20ee-krystalizace-vyhrivani/#article-detail-1','AdBlue / SCR',shopText(
        'Při výstraze závady SCR po doplnění nečekejte na konec odpočtu. Domluvte odbornou kontrolu a předejte přesné hlášení i údaj o zbývající vzdálenosti.',
        'If an SCR fault remains after refilling, arrange a check before the countdown expires. Report the exact warning and remaining distance.',
        'Bei einer SCR-Störung nach dem Nachfüllen vor Ablauf des Countdowns eine Prüfung vereinbaren. Meldung und Reststrecke angeben.'));
    if (/^(?:nizka hladina adblue po doliti|low adblue level after refill|adblue fullstand niedrig nach nachfullen)$/.test(q))
      return turn('adblue-a-odpocet-do-zakazu-startu/#practice-scr-after-refill','AdBlue',shopText(
        'Ověřte v návodu požadované množství i postup po doplnění. Pokud hlášení trvá, domluvte kontrolu před vyčerpáním odpočtu.',
        'Check the required amount and refill procedure in your handbook. If the warning persists, arrange a check before the countdown ends.',
        'Mindestmenge und Vorgehen in der Betriebsanleitung prüfen. Bleibt die Meldung bestehen, vor Ablauf des Countdowns eine Prüfung vereinbaren.'));
    const power = has(/predjizd|overtak|uberhol/) &&
      has(/(?:prestal\w*|nechce) tahnout|netahn\w*|ztrat\w* (?:mi )?(?:vykon|tah)|ztrac\w* vykon|los\w* power|power loss|leistungsverlust|verliert leistung|zieht nicht/);
    if (power) {
      const diesel = has(/\b(?:tdi|diesel|nafta)\b/);
      const petrol = has(/\b(?:tsi|tfsi|benzin|petrol)\b/);
      const title = shopText('Ztráta výkonu při předjíždění','Power loss when overtaking','Leistungsverlust beim Überholen');
      const first = shopText('Pokud výkon náhle klesl, bezpečně zastavte. Závadu nezkoušejte znovu při předjíždění. ',
        'If power suddenly drops, stop safely. Do not try to reproduce it by overtaking. ',
        'Bei plötzlichem Leistungsverlust sicher anhalten. Nicht durch erneutes Überholen testen. ');
      const loss = shopText(' při předjíždění ztrácí výkon',' loses power when overtaking',' verliert Leistung beim Überholen');
      if (diesel === petrol) return turn('auto-ztraci-vykon/',title,first+
        shopText('Jaký máte motor?','Which engine do you have?','Welchen Motor haben Sie?'),[
        ['TDI','TDI'+loss,/^(?:mam |je to )?(?:[1-6][ .]\d )?tdi(?: blika zhaveni)?(?: a po restartu zase jede)?$/],
        ['TSI / TFSI','TSI'+loss,/^(?:mam |je to )?(?:[1-6][ .]\d )?t(?:f)?si$/],
        ['Diesel','Diesel'+loss,/^(?:mam |je to |je to na |na |a |ein )?(?:diesel|nafta|naftu|naftak)$/],
        [shopText('Benzín','Petrol','Benzin'),shopText('Benzín','Petrol','Benzin')+loss,/^(?:mam |je to |a |ein )?(?:benzin|petrol|benzinak|benziner)$/]
      ]);
      // Fuel alone does not establish a TDI or TSI engine.
      const guide = has(/\btdi\b/) ? 'auto-nahodne-ztraci-vykon/' : 'auto-ztraci-vykon/';
      const engine = q.match(/\b(?:tdi|tsi|tfsi)\b/)?.[0].toUpperCase() ||
        (diesel ? 'Diesel' : shopText('Benzín','Petrol','Benzin'));
      if (has(/po restartu (?:porad |stale )?(?:nejede|netahne|bez vykonu|vykon se nevratil)|bez potvrzeneho navratu vykonu|power (?:still low|not restored|recovery unknown)|weiterhin keine leistung|ruckkehr der leistung unklar/))
        return turn(guide,title,first+shopText(
          'Pokud výkon stále chybí nebo si nejste jistí, zda můžete bezpečně pokračovat, zavolejte asistenci. Předejte přesné hlášení a popis situace. Restart kvůli zkoušce neopakujte.',
          'If power is still low or you are unsure whether it is safe to continue, call roadside assistance. Report the exact warning and what happened. Do not restart just to test.',
          'Wenn die Leistung weiter fehlt oder Sie unsicher sind, rufen Sie den Pannendienst. Nennen Sie die genaue Meldung und den Ablauf. Nicht zum Testen neu starten.'));
      const again = has(/po restartu (?:zase |opet )?(?:jede|tahne|vykon se vratil)|power back after restart|wieder leistung nach neustart/);
      if (again) return turn(guide,title,first+shopText(
        'Návrat výkonu po restartu nevylučuje závadu. Může jít o nouzový režim. Uložte přesné hlášení a před diagnostikou nemažte paměť závad.',
        'Restored power after a restart does not rule out a fault. Limp mode is possible. Keep the exact warning and do not clear fault codes before diagnosis.',
        'Auch wenn die Leistung nach dem Neustart zurück ist, kann eine Störung vorliegen. Notlauf ist möglich. Meldung festhalten und Fehlerspeicher nicht löschen.'));
      return turn(guide,title,first+shopText(
        'Vrátil se už někdy výkon po restartu? Kvůli ověření motor znovu nespouštějte.',
        'Has power previously returned after a restart? Do not restart just to check.',
        'Kam die Leistung schon einmal nach einem Neustart zurück? Nicht zum Testen neu starten.'),[
        [shopText('Ano, vrátil','Yes, it did','Ja, wieder da'),engine+loss+shopText(' po restartu zase jede',' power back after restart',' wieder Leistung nach Neustart'),/^(?:ano|jo|yes|ja|po restartu (?:zase )?jede)$/],
        [shopText('Ne nebo nevím','No or unsure','Nein oder unklar'),engine+loss+shopText(' bez potvrzeného návratu výkonu',' power recovery unknown',' Rückkehr der Leistung unklar'),/^(?:ne|nevim|no|unsure|nein|unklar|(?:ne )?(?:po restartu )?(?:porad |stale )?(?:nejede|netahne|bez vykonu|vykon se nevratil)|still no power|weiterhin keine leistung)$/]
      ]);
    }
    if (has(/\b(?:mocovin\w*|adblue|ad blue)\b/) && has(/dolil|dolit[íi]|doplnil|refill|topped up|nachgefullt/) &&
        has(/\b(?:km|odpocet|countdown|start\w*|porad|stale|still|weiterhin)\b/) && !has(/naft|benzin|diesel|fuel|kraftstoff/))
      return turn('adblue-a-odpocet-do-zakazu-startu/#practice-scr-after-refill','AdBlue / SCR',shopText(
        'Co přesně ukazuje displej po doplnění? Odpočet se týká dalšího startu. Při hlášení závady SCR další dolévání nemusí pomoci. Nečekejte na nulu.',
        'What is the exact message after refilling? The countdown concerns the next start. With an SCR fault, adding more may not resolve the problem. Do not wait for zero.',
        'Was steht nach dem Nachfüllen im Display? Der Countdown betrifft den nächsten Start. Weiteres Nachfüllen behebt eine SCR-Störung möglicherweise nicht. Nicht bis null warten.'),[
        [shopText('Nízká hladina','Low level','Niedriger Füllstand'),shopText('Nízká hladina AdBlue po dolití','Low AdBlue level after refill','AdBlue Füllstand niedrig nach Nachfüllen')],
        [shopText('Závada SCR','SCR fault','SCR-Störung'),shopText('Závada SCR po doplnění AdBlue','SCR fault after AdBlue refill','SCR Störung nach AdBlue Nachfüllung'),/^(?:(?:na displeji |na budicich )?(?:je |hlasi )?(?:zavad[au]|poruch[au])(?: scr)?|scr)$/]
      ]);
    if (/^(?:webasto ovladac|webasto remote|webasto fernbedienung) (?:nesviti|blika|sviti|unlit|flashes|lit|aus|blinkt|leuchtet)$/.test(q)) {
      const off = / (?:nesviti|unlit|aus)$/.test(q);
      return turn('nezavisle-topeni-nefunguje/#article-section-2',shopText('Kontrolka ovladače topení','Heater remote indicator','Leuchte der Fernbedienung'),off ? shopText(
        'Pokud se kontrolka vůbec nerozsvítí, podle návodu ovladače ověřte jeho baterii. Pro servis vyfoťte označení ovladače a uveďte, které tlačítko jste stiskli. Samotné zhasnutí neprokazuje závadu topení.',
        'If the indicator never lights up, check the battery as described in the remote manual. Photograph the remote model and note which button you pressed. This alone does not prove a heater fault.',
        'Bleibt die Leuchte aus, prüfen Sie die Batterie nach Anleitung der Fernbedienung. Modell fotografieren und gedrückte Taste notieren. Das allein belegt keinen Heizungsdefekt.') : shopText(
        'Zaznamenejte barvu, počet bliknutí a dobu svícení. Vyfoťte označení ovladače z obou stran. Význam ověřte v jeho návodu. Potvrzení povelu samo o sobě neznamená, že topení běží.',
        'Record the colour, flash count and duration. Photograph both sides of the remote and check its manual. Confirmation of a command alone does not mean the heater is running.',
        'Farbe, Blinkanzahl und Leuchtdauer notieren. Beide Seiten der Fernbedienung fotografieren und die Anleitung prüfen. Die Befehlsbestätigung allein belegt keinen Heizbetrieb.'));
    }
    if (has(/webasto|nezavisl\w* topen|standheizung|parking heater/) &&
        has(/mobil|telefon|aplikac|\bapp\b|phone/) && has(/ovladac|dalkov|remote|fernbedien/) &&
        has(/(?:mobil\w*|telefon\w*|aplikac\w*|app|phone) (?:to )?(?:funguje|jde|hreje|works|funktioniert|geht)|works (?:via|with|from) (?:the )?app|pres aplikaci ano/) &&
        has(/(?:ovladac\w*|dalkov\w*|remote|fernbedien\w*) (?:to )?(?:ne\b|nefunguje|nejde|doesn|does not|nicht|geht nicht)|not (?:via |with )?(?:the )?remote/))
      return turn('nezavisle-topeni-nefunguje/#article-section-1',shopText('Topení funguje přes aplikaci','Heater works via the app','Heizung funktioniert per App'),shopText(
        'Co udělá kontrolka ovladače po stisku? Poznamenejte barvu a počet bliknutí. Význam závisí na provedení ovladače.',
        'What does the remote light do when pressed? Note its colour and flash count. The meaning depends on the remote.',
        'Wie reagiert die Leuchte der Fernbedienung beim Drücken? Farbe und Blinkanzahl notieren. Die Bedeutung hängt vom Modell ab.'),[
        [shopText('Nesvítí','No light','Bleibt aus'),shopText('Webasto ovladač nesvítí','Webasto remote unlit','Webasto Fernbedienung aus'),/^(?:(?:vubec )?nesviti(?: vubec)?|nerozsviti se|nic|no light at all|nothing|leuchtet nicht|gar nichts)$/],
        [shopText('Bliká','Flashes','Blinkt'),shopText('Webasto ovladač bliká','Webasto remote flashes','Webasto Fernbedienung blinkt'),/^(?:(?:\d+ ?x |dvakrat |trikrat )?blika(?: cervene| zelene| oranzove)?(?: \d+ ?x)?|(?:it )?(?:flashes|blinks)(?: red| green)?|blinkt (?:rot|grun))$/],
        [shopText('Svítí trvale','Steady light','Leuchtet dauerhaft'),shopText('Webasto ovladač svítí','Webasto remote lit','Webasto Fernbedienung leuchtet'),/^(?:sviti(?: cervene| zelene| oranzove)?|steady|leuchtet)$/]
      ]);
    if (has(/kufr|viko|tailgate|boot|heckklappe/) && has(/nohou|noha|kopnu pod naraznik|foot|fuss|fuß/) && has(/tlacitk|button|taste/) &&
        has(/nohou ne|nefunguje nohou|kopnu pod naraznik (?:tak )?nic|not (?:with |by )?(?:my )?foot|nicht mit dem fuss/))
      return turn(czech?'elektricke-viko-kufru-zlobi/#article-easy-open':'keyless-a-elektricke-viko-prvni-kontrola/','Easy Open',shopText(
        'Tlačítko funguje, proto nejdřív ověřte, zda má vůz bezdotykové otevírání a zda je zapnuté. Samotná reakce tlačítka nepotvrzuje výbavu Easy Open.',
        'Check whether hands-free opening is fitted and enabled. A working button alone does not confirm Easy Open.',
        'Prüfen Sie, ob die berührungslose Öffnung vorhanden und aktiviert ist. Die Taste allein bestätigt Easy Open nicht.'));
  }

  // Follow-up patterns must match the entire reply. A new fault or warning
  // goes back through the normal safety checks, even in an open conversation.
  function everydayGuide(q, make) {
    if (!czech || outsideServiceScope(q) || costWords.test(q) ||
        /\b(?:objedn\w*|servis|vin|start\w*|nestart\w*|nastart\w*|nenastart\w*|nechyta|nejede|nebrzdi|nejde ridit|netahne|zhasl\w*|nejde natocit|[pbcu] ?[0-3][a-f0-9]{3,}|motor\w*|kapot\w*|kapalin\w*|brzd\w*|kontrol\w*|vystrah\w*|stop|kour\w*|zapal\w*|pozar\w*|hori|para|spalin\w*|vyfuk\w*|zapa\w*|smrd\w*|prehr\w*|cerven\w*|olej\w*|benzin\w*|naft\w*|nehod\w*|dite|deti|pes|uz ne|neni|bez problemu|ne)\b/.test(q)) return;
    const ac = 'klimatizace-prestava-chladit/';
    const heat = 'auto-netopi-ventilator-fouka/';
    const fan = 'ventilator-kabiny-nefunguje/';
    const turn = (...args) => guideTurn(make,...args);
    if (/^(?:(?:mi|pri jizde|za jizdy) )?(?:(?:volant|rizeni) (?:mi )?(?:kope|vibruje|se trese|se klepe|cuka|hazi)|(?:kope|vibruje|trese se|klepe se) (?:mi )?volant|vibrace (?:do volantu|volantu|ve volantu))$/.test(q))
      return turn('auto-tahne-ke-strane/#article-vibrations-title','Chvění volantu','Kdy se chvění volantu objevilo? Vyberte, čeho jste si všimli. Závadu znovu nevyvolávejte.',[
        ['Při brzdění','Při brzdění auto poskakuje',/^(?:jen )?(?:pri brzdeni|kdyz brzdim|pri dobrzdovani)$/],
        ['Při ustálené rychlosti','Auto poskakuje při ustálené rychlosti',/^(?:na dalnici|pri jizde|ve vyssi rychlosti|na rovine|pri ustalene rychlosti)$/],
        ['Při přidání plynu','Auto poskakuje při přidání plynu',/^(?:pri zrychleni|pri akceleraci|kdyz pridam|pod plynem)$/],
        ['Po přezutí','Volant se třese po přezutí kol',/^(?:po vymene kol|po prezuti kol|od prezuti)$/]]);
    if (q==='volant se trese po prezuti kol')
      return turn('auto-tahne-ke-strane/#article-after-wheel-change-title','Chvění po přezutí','Začalo chvění bezprostředně po výměně kol? Uveďte, zda se měnila celá kola, nebo pouze pneumatiky.');
    if (/\b(?:blueto{1,2}th|handsfree|carplay|android auto|pripojeni telefonu)\b/.test(q) &&
        /\b(?:vypad\w*|prerus\w*|odpoj\w*|seka\w*|neprehrava|nefunguje|zadrhav\w*)\b/.test(q))
      return turn('infotainment-nefunguje-spravne/#article-now-title','Výpadky spojení s telefonem','Vypadne jen zvuk, odpojí se celý telefon, nebo se restartuje i displej? Uveďte model telefonu a jestli používáte Bluetooth, kabel nebo bezdrátový CarPlay či Android Auto.',[
        ['Jen zvuk','Z telefonu vypadne jen zvuk',/^(?:jen hudba|jenom zvuk|pouze zvuk|vypadava zvuk)$/],
        ['Odpojí se telefon','Spojení s telefonem se úplně přeruší',/^(?:cely telefon|telefon|cele spojeni)$/],
        ['Displej se restartuje','Restartuje se celý infotainment i displej',/^(?:cely displej|restartuje se|i displej|cele radio)$/]]);
    if (q==='z telefonu vypadne jen zvuk')
      return turn('infotainment-nefunguje-spravne/#article-now-title','Vypadává jen zvuk','Je při výpadku telefon dál připojený? Důležité je, jestli se zvuk přeruší také u rádia nebo při hovoru.');
    if (q==='spojeni s telefonem se uplne prerusi')
      return turn('infotainment-nefunguje-spravne/#article-now-title','Telefon se odpojí','Obnoví se spojení samo? Poznamenejte si, zda problém začal po aktualizaci telefonu a zda se týká i druhého telefonu.');
    if (q==='restartuje se cely infotainment i displej')
      return turn('infotainment-nefunguje-spravne/#article-mib3-title','Restart infotainmentu','Objeví se po zhasnutí displeje úvodní logo? Uveďte typ infotainmentu a zda se restartuje i bez připojeného telefonu.');
    if (q==='klepani pri otaceni volantem na miste')
      return turn('klepani-napravy-na-nerovnostech/#article-front-suspension-noises-title','Klepání při otáčení na místě','Je to jedno lupnutí při změně směru otáčení, nebo několik ran za sebou? Pro servis je důležité, jestli je zvuk slyšet u kola, nebo se přenáší do volantu.');
    if (q==='klepani v zatacce za jizdy')
      return turn('klepani-napravy-na-nerovnostech/#article-cv-joint-boot-title','Klepání při jízdě v zatáčce','Bylo slyšet pravidelné cvakání při záběru, nebo jedna rána při přejezdu nerovnosti? Uveďte směr zatáčení a stranu, odkud zvuk přicházel.');
    const airOff = ['Nic nefouká','Z výdechů nic nefouká',/^(?:z vydechu )?(?:vubec |uz )?(?:nic nefouka|nefouka(?: vubec| nic)?|nejde vzduch|ani tuk|nic nejde|nic)$/];
    const airLow = ['Fouká slabě','Z výdechů fouká slabě',/^(?:fouka )?(?:jen |hodne )?(?:slabe|malo|skoro nic|slaby proud(?: vzduchu)?)$/];
    const side = ['Jen na jedné straně','V kabině je teplo jen na jedné straně',/^(?:(?:jen|pouze|jenom) )?(?:na jedne strane|na strane ridice|na strane spolujezdce|u ridice|u spolujezdce|vlevo|vpravo|nalevo|napravo)$/];
    const coolingSide = [side[0],'Klimatizace chladí jen na jedné straně',side[2]];
    const parked = ['V koloně nebo při stání','Klimatizace nechladí při stání',/^(?:jen |hlavne )?(?:v kolone|na miste|pri stani|na volnobeh|na semaforu|kdyz stojim|ve meste|chladi jen za jizdy)$/];
    const later = ['Přestane po chvíli','Klimatizace po chvíli přestane chladit',/^(?:az |jen )?(?:po (?:chvili|case|par minutach|hodine|chvilce)|chvili (?:to )?chladi|ze zacatku chladi|nejdriv chladi|za chvili)$/];
    const warm = ['Od začátku teplý vzduch','Od začátku fouká jen teplý vzduch',/^(?:hned |uz )?(?:od zacatku|porad|stale|furt|vubec nechladi|nechladi vubec|(?:fouka )?(?:jen )?teply(?: vzduch)?)$/];
    const coolingChoices = [warm,later,parked,coolingSide,airLow,airOff];
    const vents = /\b(?:vydech\w*|fukar\w*|vetrak\w*|ventilac\w*|ventilator kabiny|pruduch\w*|ofuk\w*)\b/.test(q);
    const cabin = /\b(?:v aute|ve voze|v kabine|v interieru|uvnitr auta|v autaku|v octavii|ve fabii|v kokpitu)\b/.test(q);
    const climate = /\b(?:klima|klimosk\w*|klimatizac\w*|climatronic|ac|a c)\b/.test(q);
    if (/^(?:klima|klimoska|klimatizace) (?:mi )?(?:nechladi|fouka teply vzduch)$|^nechladi (?:mi )?(?:klima|klimoska|klimatizace)$/.test(q))
      return {...answer('Nechladí klimatizace od začátku, nebo až po chvíli? Mění se přitom i proud vzduchu?',
        {title:'Servis klimatizace',href:'../opravy-diagnostika-plneni-klimatizaci/',description:ui.guide},
        {title:'Klimatizace přestává chladit',href:guideHref('../rady-pro-ridice/'+ac,make),description:ui.guide}),
        noIntake:true,noTopicAI:true,clarification:{guideTurn:true,label:'Klimatizace',choices:coolingChoices}};
    if ((vents || cabin || climate) && /\b(?:nic (?:nejde|nefouka)|nefouka (?:nic|vubec)|vubec nefouka|nejde (?:zadny )?vzduch|ani nefoukne)\b/.test(q))
      return turn(fan+'#article-now-title','Z výdechů nejde vzduch','Je ventilátor slyšet, i když vzduch neproudí? Funguje některá rychlost? Pokud se skla mlží a nevidíte ven, bezpečně zastavte a pokračujte až po obnovení výhledu.');
    if (vents && /\b(?:fouka (?:jen )?(?:slabe|malo)|slaby proud|sotva fouka)\b/.test(q))
      return turn(ac+'#article-cabin-filter-evaporator-title','Slabý proud vzduchu','Je proud slabý i při vyšších otáčkách ventilátoru? Všimněte si, zda zeslábne až po chvíli a zda se to týká všech výdechů.');
    if (q==='v kabine je teplo jen na jedne strane')
      return turn(heat+'#article-climatronic-hot-zone-title','Rozdílná teplota vlevo a vpravo','Při stejném nastavení obou zón porovnejte teplotu i sílu proudění. Která strana se liší a děje se to při topení, nebo při chlazení?');
    if (q==='klimatizace nechladi pri stani')
      return turn(ac+'#article-ac-only-cools-moving-title','Chlazení při stání','Začne po rozjezdu znovu proudit studený vzduch? Všimněte si, zda se mění i síla proudění.');
    if (q==='klimatizace po chvili prestane chladit')
      return turn(ac+'#article-meaning-title','Chlazení po chvíli zeslábne','Když se vzduch oteplí, zůstává proud stejně silný? Poznamenejte si, po kolika minutách se to projevilo a zda vůz stál, nebo jel.',[airLow,airOff,parked]);
    if (q==='od zacatku fouka jen teply vzduch')
      return turn(ac+'#article-now-title','Klimatizace nechladí od začátku','Při zapnutém chlazení proudí teplý vzduch z obou stran? Pro servis pomůže venkovní teplota a údaj, zda se projev mění za jízdy.',[coolingSide,parked]);
    if (cabin && /\b(?:mrznu|mrzneme|zima|kosa|ledarna|jak v lednici|jako v lednici)\b/.test(q))
      return turn(heat+'#article-now-title','V kabině je zima','Co se děje po zahřátí vozu? Jde z výdechů studený vzduch, nebo vzduch vůbec neproudí?',[
        ['Fouká studený vzduch','Fouká jen studený vzduch',/^(?:fouka )?(?:jen )?studen[ey](?: vzduch)?$/],airOff,airLow,side]);
    if (/^(?:z vydechu |z ventilace )?(?:jde|proudi) (?:jen |porad )?(?:teplo|teply vzduch|horky vzduch)$/.test(q) ||
        (cabin && /\b(?:saun[aeu]|jako? v troube|jako? v peci|vedro|horko|hic|pecu|peceme|parno|skleniku|na padnuti|potim|potime)\b/.test(q)) ||
        /^(?:sauna|jako? v saune|fouka (?:to )?jako? fen|(?:je )?mi (?:v aute )?vedro|(?:z vydechu )?(?:to )?fouka (?:jen |porad )?(?:tepl[ye]|hork[ye])(?: vzduch)?)$/.test(q))
      return turn(ac,'V kabině je horko','Co pozorujete po zapnutí klimatizace? Rozhoduje, jestli se mění teplota vzduchu, nebo síla proudění.',coolingChoices);
  }

  // A short description alone does not identify a component. Use the same
  // contexts for the search links, the assistant buttons and typed replies.
  function bouncingGuide(q, make, interactive) {
    if (!czech || !/\b(?:skace|skacou|skaci|(?:po|od)?skakuj(?:e|i|ou)|(?:po|od)?skakovani|skakani)\b/.test(q)) return;
    if (/\b(?:nesk\w*|neposk\w*|uz ne|nikdy|nebo ne|ne|otack\w*|rucick\w*|tachometr\w*|teplot\w*|displej\w*|okno|dvere|radio|obraz\w*|cena|kolik|objedn\w*|kontrolk\w*|poruch\w*|stop|kour\w*|olej\w*|cerven\w*|nehod\w*|[pbcu] ?[0-3][a-f0-9]{3,})\b/.test(q) || outsideServiceScope(q)) return;
    const contexts = [
      ['Při brzdění', 'Auto poskakuje při brzdění', /\b(?:brzden\w*|brzdim|dobrzd\w*|brzdov\w* pedal\w*)\b/, 'brzdy-hluci-nebo-vibruji/#article-now-title',
        'Cítíte pulzování v pedálu, třese se volant, nebo celé auto? Pokud se zhoršil účinek brzd, bezpečně zastavte a dál nejeďte.'],
      ['Při rozjezdu', 'Auto poskakuje při rozjezdu', /\b(?:rozjezd\w*|rozjizd\w*|couv\w*|poustim spojku)\b/, 'auto-pri-rozjezdu-cuka/#article-now',
        'Je to jen při rozjezdu, nebo také při couvání? Uveďte, zda máte manuální převodovku nebo DSG a jestli se projev mění po zahřátí.'],
      ['Na nerovnostech', 'Auto poskakuje na nerovnostech', /\b(?:nerovnost\w*|hrbol\w*|vymol\w*|dirach|retarder\w*|kostkach|dlazbe|zadek|naprav\w*|podvoz\w*)\b/, 'auto-se-houpe-nebo-je-nestabilni/#article-now',
        'Odskočí vůz při přejezdu nerovnosti, nebo se pak několikrát zhoupne? Pokud vůz nedrží směr, bezpečně zastavte a dál nejeďte.'],
      ['Při zrychlování', 'Auto poskakuje při přidání plynu', /\b(?:kdyz pridam|zrychl\w*|akceler\w*|prid\w* (?:na )?plyn\w*|pod plynem)\b/, 'auto-pri-rozjezdu-cuka/#guide-driveshaft',
        'Vnímáte chvění karoserie, nebo motor přerušovaně zabírá? Uveďte, jestli projev po ubrání plynu zmizel.'],
      ['Při ustálené rychlosti', 'Auto poskakuje při ustálené rychlosti', /\b(?:ustalen\w* rychlost\w*|dalnici|volant\w*|km h|ve vyssi rychlosti|na rovine)\b/, 'auto-tahne-ke-strane/#article-vibrations-title',
        'Při jaké rychlosti to začalo? Je chvění cítit ve volantu, nebo v celé karoserii? Závadu nezkoušejte znovu vyvolat.'],
      ['Motor po startu', 'Motor poskakuje po startu', /\b(?:po startu|po nastartovani|volnobeh\w*|motor na miste)\b/, 'motor-po-startu-vynechava/#article-now',
        'Třese se motor jen krátce po startu, nebo i po zahřátí na volnoběh? Uveďte, zda bliká kontrolka motoru.'],
      ['Stěrače', 'Stěrače poskakují', /\bsterac\w*\b/, 'sterace-prestaly-stirat/#article-topic-427',
        'Poskakují obě lišty, nebo jen jedna? Začalo to po jejich výměně, po mytí, nebo po ošetření skla?'],
    ];
    const hit = /\bsterac\w*\b/.test(q) ? contexts.find(([label]) => label === 'Stěrače') :
      contexts.find(([, , pattern]) => pattern.test(q));
    if (hit) return guideTurn(make, hit[3], hit[1], hit[4]);
    // Strip only model and generation. Other components still disqualify a bare symptom.
    const symptom = q.replace(/\b(?:(?:skoda|vw|volkswagen|audi|seat|cupra) )?(?:octavi[ae]|oktavka|fabia|fabie|superb|kodiaq|karoq|scala|kamiq|enyaq|golf|passat|polo|tiguan|touran|multivan|transporter|caddy|leon|ibiza|ateca|formentor|[aq][1-8])(?: (?:[1-8]|i{1,3}|iv|vi{0,3}|b[5-9]))?\b/g,' ').trim();
    if (!symptom.split(/ +/).every(word => /^(?:auto|vuz|mi|mne|to|cele|cely|za|pri|jizde|jizdy|po|ceste|silnici|na|porad|obcas|proc|hodne|se|me|motor|skace|skacou|skaci|(?:po|od)?skakuj(?:e|i|ou)|(?:po|od)?skakovani|skakani)$/.test(word))) return;
    const message = 'Co přesně poskakuje a kdy se to děje?';
    const result = {message,items:[],noIntake:true,noTopicAI:true};
    if (interactive) {
      result.clarification = {label:'Poskakování',guideTurn:true,choices:contexts.map(([label,question,pattern]) =>
        [label,question,new RegExp('^(?:(?:jen|hlavne|pri|na|po|kdyz|pres|v|ve|mi|to|jsou|se|auto|motor) )*'+pattern.source+'$')])};
    } else {
      result.items = contexts.map(([,title,,path]) => ({title,href:guideHref('../rady-pro-ridice/'+path,make),description:ui.guide}));
    }
    return result;
  }

  // Spoken Czech: first distinguish uneven running from judder on take-off.
  function unevenRunning(q, make, interactive) {
    if (czech) q = q.replace(/\b(?:kucka|zakuckava|skube sebou|sebou skube|(?:motor|auto) jede na (?:tri|3)(?: valce)?)\b/g, 'kokta');
    if (!czech || !/\b(?:za)?kokt(?:a|aji|ani|al[ao]?|ava|ne)\b/.test(q)) return;
    if (/\b(?:ne|uz ne|nikdy|nepravda|neni|nekokt\w*|radio|reproduktor\w*|telefon\w*|zvuk|navigac\w*|cena|kolik|objedn\w*|vin|[pbcu] ?[0-3][a-f0-9]{3,}|brzd\w*|stop|cerven\w*|olej\w*|kour\w*|prehriv\w*|smrd\w*|hori|zhasl\w*|nestart\w*)\b/.test(q) || outsideServiceScope(q)) return;
    const cases = [
      ['Bliká kontrolka motoru', 'auto kokta a blika kontrolka motoru', /^(?:blika|blika kontrolka(?: motoru)?|blika motor)$/, 'sviti-nebo-blika-kontrolka-motoru/#article-action',
        'Pokud motor vynechává a bliká kontrolka motoru, bezpečně zastavte, vypněte motor a nepokračujte v jízdě. Zavolejte asistenční službu.'],
      ['Po startu', 'motor kokta po startu', /^(?:rano|za studena|po (?:studenem )?(?:startu|nastartovani))$/, 'motor-po-startu-vynechava/#article-now',
        'Jak dlouho po nastartování motor vynechává? Uveďte, jestli se po zahřátí uklidní a zda svítí nebo bliká kontrolka motoru.'],
      ['Na volnoběh', 'motor kokta na volnobeh', /^(?:na )?volnobeh\w*$/, 'motor-po-startu-vynechava/#article-now',
        'Kolísají na volnoběh otáčky, nebo se motor třese i při stálých otáčkách? Děje se to i po zahřátí?'],
      ['Při rozjezdu', 'auto kokta pri rozjezdu', /^(?:pri )?(?:rozjezdu|couvani|pousteni spojky)$/, 'auto-pri-rozjezdu-cuka/#article-now',
        'Cuká vůz jen při rozjezdu, nebo motor vynechává i na místě? Uveďte, zda máte manuální převodovku nebo DSG.'],
      ['Při přidání plynu', 'motor kokta pri pridani plynu', /^(?:pri )?(?:pridani plynu|zrychlovani|akceleraci|kdyz pridam(?: plyn)?|do kopce|pod plynem)$/, 'auto-ztraci-vykon/#article-now',
        'Vynechává motor při přidání plynu a současně ztrácí výkon? Uveďte otáčky a případné hlášení. Závadu v provozu znovu nevyvolávejte.'],
      ['Za jízdy', 'auto kokta za jizdy', /^(?:za jizdy|pri jizde|pri ustalene rychlosti)$/, 'auto-nahodne-ztraci-vykon/#article-now',
        'Cuká vůz při ustálené rychlosti, nebo při zrychlování? Napište, zda při tom klesá výkon nebo otáčky a co ukazuje přístrojový panel.']
    ];
    const warning = /\b(?:blika\w*|problikava)\b/.test(q) && /\b(?:kontrolka motoru|motorova kontrolka|check engine)\b/.test(q);
    if (!warning && /\b(?:kontrol\w*|blika\w*|sviti|hlasi|vystrah\w*|epc|zhaveni)\b/.test(q)) return;
    const phrase = q.replace(/\b(?:auto|motor|vuz|mi|to|se|me|prosim|jen|hlavne|obcas|porad|proc|hodne|nekdy|trochu|jakoby|a|(?:za)?kokt\w*)\b/g,' ').replace(/ +/g,' ').trim();
    const match = warning ? cases[0] : cases.slice(1).find(([, , pattern]) => pattern.test(phrase));
    if (match) return guideTurn(make,match[3],match[0],match[4]);
    const message = 'Kdy motor vynechává nebo auto cuká? Pokud přitom bliká kontrolka motoru nebo se vůz silně třese a ztrácí výkon, bezpečně zastavte a nepokračujte v jízdě.';
    const result = {message,items:[],noIntake:true,noTopicAI:true};
    if (interactive) result.clarification = {label:'Nepravidelný chod motoru',guideTurn:true,choices:cases.map(row=>row.slice(0,3))};
    else result.items = cases.filter((_,i)=>i!==2).map(([label,,,path])=>({title:label==='Po startu'?'Po startu nebo na volnoběh':label,href:guideHref('../rady-pro-ridice/'+path,make),description:ui.guide}));
    return result;
  }

  // Keep the immediate advice first. Never wait for the catalogue on an urgent turn.
  // Charging equipment of an electric car, as opposed to any other connector in the car (lights, sensors, trailer socket).
  const evChargingStrong = /\b(?:nabijec\w* (?:kabel\w*|konektor\w*|zasuvk\w*|stanic\w*|bod\w*|stojan\w*|port\w*)|nabijeck\w*|wallbox\w*|(?:kabel\w*|konektor\w*) (?:od |pro )?nabij\w*|u nabijecky|pri nabijeni|charg(?:ing|e) (?:cable|lead|socket|station|plug|connector|port|point|unit)|charger|while charging|type ?2 (?:cable|plug)|ladestecker\w*|ladekabel\w*|ladedose\w*|ladestation\w*|ladesaul\w*|ladeger(?:a|ae)t\w*|ladebuchs\w*|ladeanschluss\w*|beim laden)\b/;
  const evChargingWeak = /\b(?:konektor\w*|connector|plug|stecker\w*|steckverbinder\w*)\b/;
  const evContext = /\b(?:nabij\w*|nenabij\w*|elektromobil\w*|elektroaut\w*|plug ?in\w*|phev|ev|id ?[3-7]|enyaq|elroq|epiq|peaq|born|tavascan|raval|e ?tron|iv|e ?hybrid|charg\w*|electric car|lad(?:t|en|et|evorgang)\w*|e ?auto|elektroauto\w*)\b/;
  const otherConnector = /\b(?:svetl\w*|svetlomet\w*|zarovk\w*|svick\w*|civk\w*|snimac\w*|senzor\w*|cidl\w*|airbag\w*|reproduktor\w*|radi\w*|kabelaz\w*|rele|pojistk\w*|vstrikovac\w*|tazn\w*|prives\w*|alternator\w*|startér\w*|starter\w*|headlight\w*|light\w*|lamp\w*|bulb\w*|spark plug\w*|coil\w*|sensor\w*|injector\w*|trailer|tow\w*|speaker\w*|fuse\w*|relay\w*|scheinwerfer\w*|leucht\w*|licht\w*|blinker\w*|blinkr\w*|lampe\w*|zund\w*|einspritz\w*|anhanger\w*|lautsprecher\w*|sicherung\w*|relais|12 ?v)\b/;
  const evCharging = q => evChargingStrong.test(q) || (evChargingWeak.test(q) && evContext.test(q) && !otherConnector.test(q));
  // Immediate danger while driving outranks any charging fault.
  const drivingDanger = /\b(?:nebrzd\w*|brzd\w* (?:nefunguj\w*|selhal\w*|nejd\w*|nedrz\w*|nereaguj\w*)|ztrat\w* brzd\w*|pedal\w* (?:se )?(?:propad\w*|ztvrd\w*|jde k podlaze)|volant\w* (?:nejde|ztuh\w*|zablok\w*|ztezk\w*)|tlak\w* oleje|olejnick\w*|cerven\w* (?:kontrolk\w*|vystrah\w*)|motor\w* se prehriv\w*|prehriv\w* (?:se )?motor\w*|protismer\w*|v tunelu|brakes? (?:(?:have|has|had|are|just|completely) )?(?:fail\w*|not working|gone|don t work|do not work|gone|won t work)|no brakes|lost (?:the )?brakes|pedal (?:sinks|goes to the floor|went hard|is hard)|steering (?:locked|heavy|failed|stiff)|oil pressure|red (?:warning|light)|engine (?:is )?overheat\w*|wrong way|tunnel|brems\w* (?:versag\w*|geh\w* nicht|funktionier\w* nicht|ausgefallen|reagier\w* nicht)|keine bremse\w*|pedal (?:sinkt|ist hart|fallt durch)|lenkung (?:blockiert|schwer|ausgefallen)|oldruck|rote (?:warnung|warnleuchte|kontrollleuchte)|motor (?:ist )?uberhitzt|falschfahrer|geisterfahrer)\b/;

  // Damaged or overheated charging equipment, and a stuck connector without danger, in every language.
  // Runs before every other answer so a model-specific charging tip cannot come first.
  function damagedCharging(raw, make) {
    const q = fold(raw).replace(/ß/g,'ss');
    // People first: an accident or an injured person is handled by the emergency answers.
    if (/\b(?:nehod|zranen|krvac|bezvedom|nedycha|accident|crash|injur|unconscious|bleeding|unfall|verletz|bewusstlos|blut)\w*/.test(q)) return;
    const guide = (slug, anchor, title) => ({title, href:guideHref('../rady-pro-ridice/'+slug+'/#'+anchor,make),description:ui.guide});
      // A damaged or overheated connector, charger or wallbox comes before any model-specific charging advice.
    const plugWord = {cs:/\b(?:konektor\w*|nabijec\w* (?:kabel\w*|konektor\w*|zasuvk\w*|stanic\w*)|nabijeck\w*|wallbox\w*|kabel\w* od nabijeni)\b/,
      en:/\b(?:connector|plug|charging (?:cable|lead|socket|station)|charge (?:cable|point)|charger|wallbox)\b/,
      de:/\b(?:ladestecker|stecker|ladekabel|ladedose|ladestation|ladesaule|wallbox|ladegerat|ladegeraet)\w*\b/}[language];
    const damageWord = {cs:/\b(?:prehrat\w*|prehriv\w*|poskozen\w*|natav\w*|roztav\w*|horky|horka|horke|horkou|spalen\w*|spaleninou|zdeformovan\w*|praskl\w*|ohoren\w*)\b/,
      en:/\b(?:damaged|overheat\w*|hot|melted|burnt|scorched|cracked)\b/,
      de:/\b(?:beschadigt\w*|ueberhitzt\w*|uberhitzt\w*|hei(?:ss|ß)\w*|geschmolzen\w*|verschmort\w*|angeschmort\w*|brandgeruch|gerissen\w*)\b/}[language];
    const denied = {cs:/\b(?:neni|nejsou|bez|zadn\w*) (?:\w+ )?(?:poskozen\w*|prehrat\w*|hork\w*|natav\w*|spalen\w*)(?: (?:ani|a|nebo|ci) (?:\w+ )?(?:poskozen\w*|prehrat\w*|hork\w*|natav\w*|spalen\w*))*\b/g,
      en:/\b(?:not|isn t|no|without) (?:\w+ )?(?:damaged|overheat\w*|hot|melted|burnt)(?: (?:or|and|nor) (?:\w+ )?(?:damaged|overheat\w*|hot|melted|burnt))*\b/g,
      de:/\b(?:nicht|kein\w*|ohne) (?:\w+ )?(?:beschadigt\w*|uberhitzt\w*|ueberhitzt\w*|hei(?:ss|ß)\w*|geschmolzen\w*|verschmort\w*)(?: (?:oder|und|noch) (?:\w+ )?(?:beschadigt\w*|uberhitzt\w*|ueberhitzt\w*|hei(?:ss|ß)\w*|geschmolzen\w*|verschmort\w*))*\b/g}[language];
    const fire = {cs:/\b(?:kour\w*|dym\w*|jiskr\w*|hori|doutn\w*|plamen\w*|ohen|pozar\w*)\b/,en:/\b(?:smok\w*|spark\w*|flames?|fire|burning|smoulder\w*)\b/,de:/\b(?:rauch\w*|qualm\w*|funk(?:en|t)|flamm\w*|feuer|brand|brennt|glimm\w*)\b/}[language];
    // Deny only within one clause: folding drops the comma in "lädt nicht, Stecker beschädigt".
    const reported = String(raw).split(/[,.;!?\n]+/).map(part => fold(part).replace(/ß/g,'ss').replace(denied,' ')).join(' ; ');
    const fireNow = String(raw).split(/[,.;!?\n]+/).some(part => fire.test(fold(part).replace(/ß/g,'ss').replace(/\b(?:bez|zadn\w*|nevidim|neni|no|without|not|kein\w*|ohne) (?:\w+ )?(?:kour\w*|dym\w*|jisk\w*|plamen\w*|ohen|smoke|sparks?|flames?|fire|rauch|funken|feuer|flamm\w*)\b|\b(?:nic se nekouri|nic nejiskri)\b|\b(?:not|isn t) (?:smoking|sparking|burning)\b|\b(?:raucht|brennt|funkt) nicht\b/g,' ')));
    // Smoke, sparks or fire go to the emergency answer; a driving danger to its own answer; other connectors are not charging equipment.
    if (fireNow || drivingDanger.test(q)) return;
    // A connector counts as charging equipment unless another part of the car is named (light, trailer socket, spark plug …).
    const chargingLike = evChargingStrong.test(q) || (evChargingWeak.test(q) && !otherConnector.test(q));
    if (chargingLike && plugWord && plugWord.test(q) && damageWord.test(reported))
      return {...answer(shopText('Přehřátého ani poškozeného konektoru se nedotýkejte, nepoužívejte nouzové odjištění a kontaktujte obsluhu stanice nebo asistenci. Ani když konektor vychladne, nepovažujte ho za bezpečný. Při kouři, doutnání, jiskření, ohni nebo jiném bezprostředním ohrožení se vzdalte od vozu i stanice a z bezpečí volejte 112.',
          'Do not touch an overheated or damaged connector, do not use the emergency release, and contact the charge point operator or roadside assistance. Even if the connector cools down, do not treat it as safe. If there is smoke, smouldering, sparks, fire or another immediate danger, move away from the car and the charging station and call 112 from a safe place.',
          'Einen überhitzten oder beschädigten Stecker nicht berühren, keine Notentriegelung verwenden und den Betreiber der Ladestation oder die Pannenhilfe kontaktieren. Auch wenn der Stecker abgekühlt ist, gilt er nicht als sicher. Bei Rauch, Glimmen, Funken, Feuer oder einer anderen unmittelbaren Gefahr Abstand zu Fahrzeug und Ladestation halten und von einem sicheren Ort aus 112 wählen.'),
        guide('elektromobil-nenabiji','article-locked-plug',shopText('Poškozený nebo přehřátý konektor','Damaged or overheated connector','Beschädigter oder überhitzter Stecker'))),noIntake:true,noTopicAI:true};
    // A stuck connector without danger: same order of checks as the Czech answer.
    const stuck = {en:/\b(?:stuck|locked|won t (?:come out|release|unlock)|can t (?:remove|unplug|pull (?:it )?out|release|get (?:it )?out)|(?:will not|does not|doesn t) (?:release|unlock|come out))\b/,
      de:/\b(?:steckt (?:\w+ )?fest|klemmt|verriegelt|l(?:a|ae)sst sich nicht (?:l(?:o|oe)sen|entriegeln|abziehen|herausziehen)|nicht (?:raus|heraus|ab)ziehen)\b/}[language];
    if (!czech && stuck && plugWord.test(q) && stuck.test(q) && chargingLike)
      return {...answer(shopText('',
          'If there is no smoke and the connector is neither damaged nor overheated, check in the car and at the station that charging has ended, then unlock the car. If you cannot confirm it on both, do not release the connector. Do not pull it out by force; use the emergency release only exactly as described in your car’s manual. If it is damaged, smells burnt or is unusually hot, do not touch it, step back and contact the charge point operator or roadside assistance. If there is smoke, smouldering, sparks, fire or another immediate danger, move away from the car and the station and call 112 from a safe place.',
          'Wenn nichts raucht und der Stecker weder beschädigt noch überhitzt ist, prüfen Sie im Fahrzeug und an der Ladestation, dass der Ladevorgang beendet ist, und entriegeln Sie das Fahrzeug. Lässt sich das nicht an beiden bestätigen, den Stecker nicht lösen. Nicht mit Gewalt ziehen; die Notentriegelung nur genau nach der Betriebsanleitung Ihres Fahrzeugs verwenden. Ist der Stecker beschädigt, riecht er verschmort oder ist er ungewöhnlich heiß, nicht berühren, Abstand halten und den Betreiber der Ladestation oder die Pannenhilfe kontaktieren. Bei Rauch, Glimmen, Funken, Feuer oder einer anderen unmittelbaren Gefahr Abstand zu Fahrzeug und Ladestation halten und von einem sicheren Ort aus 112 wählen.'),
        guide('elektromobil-nenabiji','article-locked-plug',shopText('','Charging connector will not come out','Ladestecker lässt sich nicht lösen'))),noIntake:true,noTopicAI:true};
    // A damaged connector or cable at a light is a lighting fault, never charging equipment.
    const lightWord = /\b(?:svetl\w*|svetlomet\w*|zarovk\w*|blinkr\w*|headlight\w*|headlamp\w*|tail ?light\w*|lights?|lamps?|bulbs?|indicators?|scheinwerfer\w*|leucht\w*|lampe\w*|blinker\w*|bremslicht\w*|rucklicht\w*|licht)\b/;
    const lightPart = /\b(?:konektor\w*|zastrck\w*|kabel\w*|kabelaz\w*|svorkovnic\w*|objimk\w*|patic\w*|connector\w*|plug\w*|cable\w*|wiring|wires?|socket\w*|harness\w*|stecker\w*|steckverbinder\w*|leitung\w*|fassung\w*|kabelbaum\w*)\b/;
    const lightDamage = '(?:poskozen\\w*|spalen\\w*|ohoren\\w*|ohorel\\w*|roztav\\w*|natav\\w*|ulomen\\w*|praskl\\w*|zkorodovan\\w*|zoxidovan\\w*|rozbit\\w*|vytrzen\\w*|zdeformovan\\w*|damaged|burnt|burned|melted|broken|cracked|corroded|scorched|beschadigt\\w*|beschaedigt\\w*|verbrannt\\w*|verschmort\\w*|angeschmort\\w*|geschmolzen\\w*|gebrochen\\w*|kaputt\\w*|korrodiert\\w*|gerissen\\w*)';
    const lightReported = String(raw).split(/[,.;!?\n]+/).map(part => fold(part).replace(/ß/g,'ss')
      .replace(new RegExp('\\b(?:neni|nejsou|bez|zadn\\w*|nikoli|not|isn t|aren t|no|without|nicht|kein\\w*|ohne) (?:\\w+ )?'+lightDamage+'(?: (?:ani|a|nebo|or|and|nor|oder|und|noch) (?:\\w+ )?'+lightDamage+')*\\b','g'),' ')).join(' ; ');
    const lightDamaged = new RegExp('\\b'+lightDamage+'\\b').test(lightReported);
    const lightFault = /\b(?:nesviti|nesviti\w*|nefung\w*|blika\w*|zhasl\w*|nejde|(?:does not|doesn t|do not|don t|not) work\w*|not working|is out|went out|flicker\w*|geht (?:\w+ )?nicht|funktioniert (?:\w+ )?nicht|leuchtet (?:\w+ )?nicht|flackert|ausgefallen)\b/.test(q);
    if (!evChargingStrong.test(q) && lightWord.test(q) && lightPart.test(q) && (lightDamaged || lightFault) &&
        !/\b(?:kontrolk\w*|warning light\w*|warnleucht\w*|kontrollleucht\w*)\b/.test(q)) {
      const lightGuide = /\b(?:brzdov\w*|brake light\w*|bremslicht\w*)\b/.test(q) ? ['nesviti-brzdova-svetla-auta','article-now']
        : /\b(?:prives\w*|nosic\w*|trailer\w*|bike rack\w*|caravan\w*|anhanger\w*|fahrradtrager\w*|wohnwagen\w*)\b/.test(q) ? ['nesviti-svetla-privesu-nebo-nosice-kol','article-now']
        : ['nesviti-potkavaci-svetla','article-now'];
      if (!lightDamaged)
        return {...answer(shopText('Pokud světlo nesvítí, bez potřebného osvětlení nejeďte. Zjistíte-li to za jízdy, bezpečně zastavte a zavolejte asistenci. Servis zkontroluje napájení, konektory a světlo.',
            'If the light does not work, do not drive without adequate lights. If you notice this while driving, pull over safely and call roadside assistance. A workshop will check the power supply, the connectors and the light.',
            'Funktioniert das Licht nicht, ohne ausreichende Beleuchtung nicht fahren. Bemerken Sie das unterwegs, halten Sie sicher an und rufen Sie den Pannendienst. Die Werkstatt prüft Stromversorgung, Stecker und Leuchte.'),
          guide(lightGuide[0],lightGuide[1],shopText('Světlo nesvítí','Light not working','Licht funktioniert nicht'))),noIntake:true,noTopicAI:true};
      return {...answer(shopText('Poškozený konektor nebo kabel u světla nechte zkontrolovat v servisu. Pokud kvůli tomu světlo nesvítí, bez potřebného osvětlení nejeďte. Zjistíte-li to za jízdy, bezpečně zastavte a zavolejte asistenci. Při kouři, jiskření nebo zápachu spáleniny zastavte, opusťte vůz se všemi cestujícími a volejte 150 nebo 112.',
          'Have a damaged connector or cable at a light checked by a workshop. If the light does not work because of it, do not drive without adequate lights. If you notice this while driving, pull over safely and call roadside assistance. If there is smoke, sparking or a burning smell, stop, get everyone out and call 150 or 112.',
          'Einen beschädigten Stecker oder ein beschädigtes Kabel an einer Leuchte in der Werkstatt prüfen lassen. Funktioniert das Licht deshalb nicht, ohne ausreichende Beleuchtung nicht fahren. Bemerken Sie das unterwegs, halten Sie sicher an und rufen Sie den Pannendienst. Bei Rauch, Funken oder Brandgeruch anhalten, alle Personen aussteigen lassen und 150 oder 112 anrufen.'),
        guide(lightGuide[0],lightGuide[1],shopText('Poškozený konektor u světla','Damaged connector at a light','Beschädigter Stecker an einer Leuchte'))),noIntake:true,noTopicAI:true};
    }
  }

  async function lookup(raw, selectedBrand, original = raw, interactive = false) {
    typedQuestion = original;
    if (noLongerHot.test(fold(original))) return {...answer(shopText(
      'Přehřívání ustalo. Příčina ale může trvat. Před další jízdou nechte vůz zkontrolovat. Co nyní hlásí displej?',
      'The overheating has stopped. The cause may still be present. Have the vehicle checked before driving again. What does the display show now?',
      'Die Überhitzung ist abgeklungen. Die Ursache kann weiterhin bestehen. Lassen Sie das Fahrzeug vor der Weiterfahrt prüfen. Was zeigt das Display jetzt an?'
    )),noIntake:true,noTopicAI:true};
    const emergency=incidentPriority(original,selectedBrand) || damagedCharging(original,selectedBrand) || separateWarning(original,selectedBrand) || current12vWarning(original,selectedBrand);
    if (emergency) return emergency;
    let result = await lookupAdvice(raw, selectedBrand, original, interactive);
    // Resolve two independent reports without assuming a common cause.
    if (czech && !result.drivingAdvice && !result.emergency && !result.registryVin &&
        !faultCodes(raw).length && !result.directory && !result.scopeOnly) {
      const parts=symptomParts(original);
      const rows=reportedSymptoms(original);
      if (rows.length===1 && parts.length===1 && rows[0].id==='symptom.click' &&
          result.items[0]?.href?.includes('#article-start-request')) {
        const [start]=symptomLinks(rows,selectedBrand);
        if (/\bsvolavac\w* akc/.test(raw))
          return {...answer('Cvakání startéru nepotvrzuje svolávací akci. Její platnost ověřte podle VIN u výrobce nebo autorizovaného servisu.',
            {title:'Ověření svolávací akce podle VIN',href:guideHref('../rady-pro-ridice/svolavaci-akce/',selectedBrand),description:ui.guide},start),noTopicAI:true,noIntake:true};
        if (/\bpo aktualizaci (?:softwaru|sw)\b/.test(raw))
          return {...answer('Cvakání startéru po aktualizaci samo o sobě neprokazuje příčinu. Který systém se aktualizoval?',start),noTopicAI:true,noIntake:true};
      }
      if (rows.length===1 && rows[0].id==='symptom.glow' && /\bblik\w*/.test(raw) &&
          /\b(?:nebezpecn\w*|bezpecn\w*|muzu jet)\b/.test(raw) && result.items[0]?.href?.includes('#kontrolka-glow-'))
        return specificSymptom(rows[0],selectedBrand);
      if (rows.length && /\bsvolavac\w* akc/.test(raw) && result.items[0]?.href?.includes('/svolavaci-akce/') && !result.noTopicAI) {
        const description=rows.map(r=>r.label).join(' • ');
        return {...result,message:'Platnost svolávací akce si nechte potvrdit podle VIN u výrobce nebo autorizovaného servisu. Samotné příznaky účast vozu v akci nepotvrzují.\nK samostatnému prověření – '+description+'.',
          items:[...result.items,...symptomLinks(rows,selectedBrand)],noTopicAI:true};
      }
      if (rows.length===1 && parts.length===1 && /\bpo aktualizaci (?:softwaru|sw)\b/.test(raw) &&
          !costWords.test(raw) && !/\b(?:jet|dojet|odtah|kontakt|objednat|cenik)\b/.test(raw) &&
          (result.message===local.found || result.message===local.related || result.items[0]?.href?.includes('#polozka-software'))) {
        return {...answer(rows[0].label+'. Samotné načasování neprokazuje, že potíž způsobila aktualizace. Který systém se aktualizoval?',
          ...symptomLinks(rows,selectedBrand)),noTopicAI:true,noIntake:true};
      }
      const towQuestion=/\b(?:musim|mam|potrebuji|potrebuju|je nutny)(?: si)?(?: objednat| zavolat| zajistit)? odtah\b/.test(fold(original));
      const driveQuestion=/\b(?:mu[sz]u|mohu|smim|da se)(?: s tim| jeste| dal| bezpecne)* (?:jet|dojet|pokracovat)\b/.test(fold(original));
      if (!towQuestion && parts.length===1 && rows.length===1 && !result.noTopicAI) {
        const [row]=rows;
        const weak=!result.items?.length || result.items[0]?.href?.includes('/auto-ztraci-vykon/') ||
          result.items[0]?.href?.includes('#kontrolka-parking-applied-');
        const detail=weak && specificSymptom(row,selectedBrand);
        if (detail && !/\b(?:dpf\w*|filtr\w*|epc|nebrzd\w*|netahn\w*|vykon\w*|nouz\w*|abs|stop)\b/.test(raw)) {
          if (driveQuestion || /\b(?:nebezpecn\w*|bezpecne jet|po (?:drobne )?nehode)\b/.test(raw))
            return {...detail,message:'Bez ověření stavu vozu nelze doporučit další jízdu. Pokud řídíte, nepište. Při pochybnostech bezpečně zastavte a kontaktujte asistenci. '+detail.message};
          if (/\b(?:kolik stoji diagnostika|jak se k vam objednam)\b/.test(raw)) {
            const request=costWords.test(raw)?'kolik stoji diagnostika':'jak se k vam objednam';
            const service=await lookupAdvice(request,selectedBrand,request,false);
            return {...service,message:service.message+'\nPro příjem vozu – '+row.label+'. '+detail.message,
              items:[...service.items,...detail.items],noTopicAI:true};
          }
        }
        if (!result.items?.length && (row.id==='symptom.mil' || row.id==='symptom.sos') &&
            /^Pro zadanou barvu/.test(result.message))
          return {...answer(row.label+'. Po bezpečném zastavení upřesněte, zda kontrolka bliká, nebo svítí trvale, a opište hlášení displeje.',
            ...symptomLinks(rows,selectedBrand)),noTopicAI:true,noIntake:true};
      }
      if (!towQuestion && !driveQuestion && parts.length===1 && rows.length===1 && !costWords.test(raw) &&
          !/\b(?:cena|kolik|cenik|objedna\w*|kontakt|reklamac\w*|odtah|servis|jet|dojet|zastavit|pokracovat|bezpecn\w*|nebezpecn\w*|nehod\w*|pohon|hor[i]|za jizdy|jedu|sluzb\w*)\b/.test(raw) &&
          !result.intake && !result.drivingAdvice && !result.noTopicAI &&
          !/\b(?:dpf\w*|filtr\w*|epc|nebrzd\w*|netahn\w*|vykon\w*|nouz\w*|abs|stop)\b/.test(raw) &&
          (!result.items?.length || result.items[0]?.href?.includes('/auto-ztraci-vykon/') ||
           result.items[0]?.href?.includes('#kontrolka-parking-applied-'))) {
        const response=specificSymptom(rows[0],selectedBrand);
        if (response) return response;
      }
      if (!towQuestion && !driveQuestion && parts.length===1 && rows.length===1 && !result.clarification &&
          (result.message===local.related || result.message===ui.zero) &&
          !serviceRequest(raw) && !costWords.test(raw) && !/\b(?:objednat|cenik|reklamac\w*|kontakt|servis|odtah|jet|dojet)\b/.test(raw)) {
        return {...answer(rows[0].label+'. Samotný projev neurčuje příčinu. Kdy se potíž objevila poprvé?',
          ...symptomLinks(rows,selectedBrand)),
          noTopicAI:true,noIntake:true};
      }
      if (parts.length>=2 && parts.length<=5 && parts.every(p=>p.length>4)) {
        const symptoms=parts.map(p=>p.split(/[.?](?:\s|$)/)[0].trim());
        const answers=await Promise.all(symptoms.map(p=>lookupAdvice(fold(p),selectedBrand,p,false)));
        const warning=answers.find(r=>r.emergency) || answers.find(r=>r.drivingAdvice);
        if (warning) return warning;
        if (!towQuestion && !driveQuestion && parts.length>=2 && rows.length>=2 && !costWords.test(raw) && !serviceRequest(raw))
          return combinedReport(rows,selectedBrand);
        const guides=answers.map(r=>r.items?.find(i=>i.href?.includes('/rady-pro-ridice/')));
        if (!towQuestion && !driveQuestion && parts.length===2 && result.items?.length < 3 && guides.every(Boolean) && guides[0].href!==guides[1].href &&
            (result.message===local.related || result.message===ui.zero || !result.items?.length))
          return {...answer('Oba projevy mohou mít různé příčiny. Který se objevil jako první?',...guides),noTopicAI:true,noIntake:true};
      }
      if (driveQuestion && (result.message===local.related || result.message===ui.zero ||
          /^(?:Mohlo by vás zajímat|Podívejte se na související)/.test(result.message))) {
        const detail=rows.length ? rows.map(r=>r.label).join(' • ')+'. ' : '';
        return {...answer(detail+'Bez dalších údajů nelze bezpečně doporučit další jízdu. Pokud řídíte, nepište. Při pochybnostech bezpečně zastavte a kontaktujte asistenci. Až budete bezpečně stát, popište, jak se změnilo chování auta.',
          ...symptomLinks(rows,selectedBrand)),noTopicAI:true,noIntake:true};
      }
      if (!driveQuestion && !towQuestion && rows.length && !result.clarification) {
        const first=result.items?.[0]?.href || '';
        const issues=rows.map(r=>r.label).join(' • ');
        if (first.includes('/kontrola-ojetiny-pred-koupi/'))
          return {...result,message:result.message+'\nPři prohlídce upozorněte technika na tento projev – '+issues+'. Požádejte o ověření příčiny před koupí.'};
        if (first.includes('#practice-battery') && rows.some(r=>r.id==='symptom.acc'))
          return {...answer('Adaptivní tempomat se vypíná. Souvislost s výměnou baterie zatím není potvrzená. Jaké hlášení se při výpadku zobrazí?',...symptomLinks(rows,selectedBrand),...result.items),noTopicAI:true};
        if (first.includes('/autoservis/') && /\b(?:delate|opravujete|resite)\b/.test(raw))
          return {...result,message:result.message+'\nPro ověření rozsahu opravy uveďte model, rok a popis potíží – '+issues+'. Samotný příznak neurčuje vadný díl.'};
      }
      if (!driveQuestion && !towQuestion && rows.length && !result.clarification &&
          /^(?:Volný termín vám potvrdí kancelář|Níže je cena základní diagnostiky ODIS|K určení rozsahu diagnostiky|Cena závisí na konkrétním provedení)/.test(result.message) &&
          result.items?.some(i=>/\/(?:kontakt|cenik)\//.test(i.href))) {
        const labels=rows.map(r=>r.label).join(' • ');
        const prep=rows.some(r=>r.id==='symptom.parking') ? 'Při zablokovaném kole se nerozjíždějte silou.' :
          result.message.startsWith('Níže') ? 'Cena odstranění potíží se určí až podle výsledku kontroly.' :
          'Doplňte, kdy se to projevuje a jak často.';
        return {...result,message:result.message+'\nPro příjem vozu můžete použít tento popis potíží – '+labels+'. '+prep};
      }
      if (towQuestion) {
        const detail=rows.length ? rows.map(r=>r.label).join(' • ')+'. ' : '';
        return {...answer(detail+'Nutnost odtahu z popisu nelze bezpečně určit. Při pochybnostech nevyjíždějte a kontaktujte asistenční službu. Odpovězte až po bezpečném zastavení. Jaké přesné hlášení vidíte na displeji?',
          ...symptomLinks(rows,selectedBrand)),noTopicAI:true,noIntake:true};
      }
    }
    const key=fold(original);
    const match = automotiveTerm(key);
    const translation=translations.get(key);
    if (translation && !result?.emergency && !result?.drivingAdvice && !result?.noTopicAI &&
        (result?.message===ui.zero || result?.message===local.related && !result.items?.length)) {
      const [,label,,target]=translation;
      const prompt=shopText('Uveďte model, rok a přesný popis problému.','Please specify the model, year and symptoms.','Bitte Modell, Baujahr und Symptome angeben.');
      result={...answer(label+'. '+prompt,{title:label,href:guideHref('../'+target,selectedBrand),description:ui.guide}),noTopicAI:true,noIntake:true};
    }
    if (/^[pbcu][ -]?[0-3][a-f0-9]{3}(?: ?[a-f0-9]{2})?$/i.test(original.trim()) &&
        result?.message && !result.drivingAdvice && !result.message.includes(original.trim()))
      result={...result,message:result.message+' ('+original.trim()+')'};
    if (match && !match.pass && !result?.emergency && !result?.drivingAdvice &&
        !result?.noTopicAI && (result?.message === ui.zero || result?.message === local.related && !result.items?.length))
      result = publicTermAnswer(match,selectedBrand);
    noteResult(match,result);
    const brand = brandLinks.get(selectedBrand);
    if (!brand || !result?.items || result.directory || result.registryVin) return result;
    const label = fold(original);
    const brake = shopText('Závada brzdové soustavy','Brake system fault','Störung der Bremsanlage');
    const oil = shopText('Nízký tlak motorového oleje','Low engine oil pressure','Motoröldruck zu niedrig');
    const direct = selectedBrand === 'skoda' && label === fold(oil) ? ['oil-pressure',oil]
      : ['audi','cupra','seat'].includes(selectedBrand) && label === fold(brake) ? ['brake-fault',brake] : null;
    if (!loadedCards && !direct && !result.drivingAdvice && !result.emergency)
      await loadCatalogue().catch(() => undefined);
    const exact = (loadedCards || []).filter(card => card.brand === selectedBrand &&
      fold(card.title.split(' · ')[0]) === label);
    if (!exact.length && direct) exact.push({id:'kontrolka-'+direct[0]+'-'+selectedBrand,title:direct[1]});
    const links = exact.filter(card => !result.items.some(item => item.href?.endsWith('#'+card.id)))
      .map(card => ({title:card.title,href:brand.href+'#'+encodeURIComponent(card.id),
        description:[brand.name,card.signal].filter(Boolean).join(' · '),image:card.image}));
    if (!links.length) return result;
    const items = result.items.slice();
    items.splice(result.drivingAdvice || result.emergency ? 1 : 0,0,...links);
    return {...result,items,noTopicAI:true,message:result.message === ui.zero ? '' : result.message};
  }

  // The full published headline asks about automatic descent assistance.
  // Never match a prefix, an extra symptom, or a claim of lost braking.
  function q7DescentHeadline(text,make) {
    return czech && (!make || make === 'audi') &&
      /^proc (?:moje )?audi q ?7 pri jizde ze svahu samo nebrzdi$/.test(fold(text));
  }

  async function lookupAdvice(raw, selectedBrand, original, interactive) {
    const base = raw.replace(/\bad blue\b/g, 'adblue');
    const customer = normalizeCustomerQuery(raw);
    if (/^co kdyby (?:za jizdy )?selhaly brzdy$/.test(customer)) {
      return guideTurn(selectedBrand,'brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action',
        shopText('Selhání brzd','Brake failure','Bremsausfall'),
        shopText('Při selhání brzd uvolněte plynový pedál, varujte okolí a směřujte mimo provoz. Pokud to vůz umožňuje, postupně podřazujte. Po zastavení zajistěte odtah. Postup nouzového brzdění pro svůj model si předem ověřte v návodu k vozu.',
          'If the brakes fail, release the accelerator, warn others and steer clear of traffic. Shift down gradually if possible. Arrange recovery after stopping. Check the emergency braking procedure in your vehicle manual in advance.',
          'Bei Bremsausfall vom Gas gehen, andere warnen und aus dem Verkehr lenken. Wenn möglich, schrittweise herunterschalten. Nach dem Anhalten abschleppen lassen. Die Anleitung zur Notbremsung vorab im Bordbuch prüfen.'));
    }
    if (q7DescentHeadline(original,selectedBrand)) {
      return {...guideTurn(selectedBrand,'audi-q7-asistent-jizdy-ze-svahu/',
        'Asistent jízdy ze svahu Audi Q7',
        'Samotný režim offroad neznamená, že je asistent jízdy ze svahu aktivní. Rychlost a brzdění musí hlídat řidič. Pokud brzdy nereagují na pedál, nejde o funkci asistenta: bezpečně zastavte a dál nejeďte.'),
        noTopicAI:true,noIntake:true};
    }
    const safety = criticalDrivingWarning(customer, selectedBrand);
    // Keep an exact manufacturer's STOP message (including an instruction
    // to leave the engine idling) ahead of the generic cooling warning.
    const emergency = !informational(customer) && (localizedSafety(customer,selectedBrand,true) || roadsideEmergency(customer, selectedBrand));
    if (emergency) return emergency;
    if (/^(?:seat leon )?(?:nouzove brzdeni (?:pres )?epb|epb emergency braking|notbremsung mit epb)$/.test(customer)) {
      return {...guideTurn(selectedBrand,'brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action',
        shopText('Nouzové brzdění','Emergency braking','Notbremsung'),
        shopText('Postup závisí na konkrétním voze. Před jízdou ověřte v návodu funkci elektrické parkovací brzdy. Jaký máte model, karoserii a číslo vydání návodu?',
          'The procedure depends on the vehicle. Before driving, check the electronic parking brake section in your manual. What are the model, body style and manual reference?',
          'Das Verfahren hängt vom Fahrzeug ab. Vor der Fahrt im Bordbuch die elektrische Parkbremse nachschlagen. Welches Modell, welche Karosserie und welche Bordbuchnummer haben Sie?')),
        noIntake:true,noTopicAI:true};
    }
    // Q7: use the same published destination for search and the text assistant.
    const q7Text = fold(original);
    if (!safety.result?.emergency && czech && (!selectedBrand || selectedBrand === 'audi') &&
        (/\bq ?7\b/.test(q7Text) || /my ?audi/.test(q7Text) && /park/.test(q7Text)) &&
        !/\b(?:q[1-689]|a[1-8]|skoda|volkswagen|vw|seat|cupra|19\d\d|20\d\d|hori|kour\w*|doutna\w*|pozar|nehod\w*|nebrzdi\w*|brzd\w*|cervena|stop|tlak oleje|unik\w*|prehriva\w*|zapach\w*|nebezpec\w*)\b/.test(q7Text) &&
        !faultCodes(raw).length && !vinInput(original)) {
      const topics = [
        [
          "svah|asistent.*sjezd|sjezd.*kopce|offroad",
          "Proč moje Audi Q7 při jízdě ze svahu samo nebrzdí?",
          "../rady-pro-ridice/audi-q7-asistent-jizdy-ze-svahu/",
          "U vybavené Q7 vyberte mimo veřejné komunikace offroad a tlačítko asistenta, případně offroad+. Pohotovost ještě neznamená aktivní brzdění. Rychlost hlídejte sami."
        ],
        [
          "digital.*klic|klic.*telefon|mobil.*klic|ztrat.*telefon",
          "Telefon jako klíč k Audi Q7. Co udělat při výměně nebo ztrátě?",
          "../rady-pro-ridice/audi-q7-digitalni-klic/",
          "Ve správě digitálních klíčů odeberte ztracenému zařízení přístup. Pokud se do správy nedostanete, kontaktujte partnera Audi."
        ],
        [
          "palubni kamer|kamer.*nahr|dashcam|microsd",
          "Palubní kamera Audi Q7 nenahrává. Kde hledat záznam?",
          "../rady-pro-ridice/audi-q7-palubni-kamera/",
          "U tovární palubní kamery ověřte galerii, režim nahrávání a kartu microSD. Pokud hledáte záznam po nehodě, kartu neformátujte ani nepřepisujte."
        ],
        [
          "(?:park|vypark).*(?:mobil|telefon|dalk|aplik|my ?audi)|(?:mobil|telefon|dalk|aplik|my ?audi).*park",
          "Jak zaparkovat a vyparkovat Audi Q7 přes myAudi",
          "../rady-pro-ridice/audi-q7-parkovani-myaudi/",
          "U vybavené Q7 zvolte dálkové parkování na displeji. Vystupte všichni, vezměte klíč i telefon. Hned otevřete myAudi. Při nejistotě pusťte tlačítko a ověřte zastavení. Podrobný postup najdete v článku."
        ],
        [
          "(sedack|isofix|booster|i size|operna noh|detsk).*([3]|tret|vzadu)|([3]|tret).*rad.*(dit|sedac|isofix)",
          "Dětská sedačka ve třetí řadě Audi Q7. Jak ověřit, že tam smí být?",
          "../rady-pro-ridice/audi-q7-sedacka-treti-rada/",
          "U provedení z dodatku 4MN012715HB nesmí do třetí řady sedačka s opěrnou nohou. Ověřte řádek pro přesnou sedačku a místo v návodu vlastního vozu i sedačky."
        ],
        [
          "usb|(mobil|telefon|bezdrat).*nabij|nabij.*(telefon|mobil)",
          "Mobil se v Audi Q7 nenabíjí. Jak poznat, kde je problém?",
          "../rady-pro-ridice/audi-q7-nabijeni-telefonu/",
          "Pokud se konektor nepřehřívá a není poškozený, vyzkoušejte ve stojícím autě jiný kabel a port. U bezdrátového nabíjení zkontrolujte polohu a teplotu telefonu."
        ],
        [
          "neodem|nereaguje.*klic|klic.*nereag|nejde odem",
          "Nereaguje ani druhý klíč?",
          "../rady-pro-ridice/keyless-nereaguje-na-kliku/#q7-d01",
          "Rozlište baterii klíčku a ztrátu napájení vozu. Pokud nereaguje ani druhý klíč, popište asistenci, zda na autě funguje osvětlení."
        ],
        [
          "sterac.*(poloh|vymen)|(poloh|vymen).*sterac",
          "Audi Q7 s nabídkou na displeji",
          "../rady-pro-ridice/sterace-prestaly-stirat/#q7-d02",
          "U zaparkované Q7 se zavřenou kapotou hledejte v nabídce Vozidlo, Více, Stěrače čelního skla, Změna polohy stěračů. Před návratem položte raménka na sklo."
        ],
        [
          "nezavisl.*top|topeni.*vetra",
          "Q7 po nastavení času jen větrá",
          "../rady-pro-ridice/nezavisle-topeni-nefunguje/#q7-d03",
          "Podle podmínek může vůz zvolit větrání. Při předčasném vypnutí zkontrolujte zásobu paliva a nabití baterie."
        ],
        [
          "myc[ck]|myci lin",
          "Audi Q7 může z neutrálu samo přejít do P",
          "../rady-pro-ridice/auto-v-mycce/#q7-d04",
          "U popsané verze může vůz po vypnutí pohonu sám přejít z N do P. Podmínky ověřte před vjezdem na pás."
        ],
        [
          "podvozek.*(kles|sniz)|kles.*(roh|podvozek)|vzduchov.*(perov|odpruz)",
          "Snížila se celá Q7, nebo jen jeden roh?",
          "../rady-pro-ridice/auto-se-houpe-nebo-je-nestabilni/#q7-d05",
          "Po volbě nejnižší polohy se může snížení dokončit v P. Opakované klesání jednoho rohu bez této volby nechte prověřit."
        ],
        [
          "prives.*(vysk|podvozek|zved)|(vysk|podvozek).*prives",
          "Po odpojení přívěsu nejde změnit výška Q7",
          "../rady-pro-ridice/jizda-s-privesem-nebo-karavanem/#q7-d06",
          "Po odpojení přívěsu ověřte režim přívěsu ve vzduchovém odpružení. Může omezit možnosti nastavení výšky."
        ],
        [
          "rozptylen|pozornost ridice|unava ridice",
          "Pozor na rozdíl mezi únavou a rozptýlením",
          "../rady-pro-ridice/kontrolky-audi/#q7-d07",
          "Věnujte se plně řízení. Při ospalosti bezpečně zastavte a odpočiňte si. Výzva k pozornosti a nedostupnost funkce jsou různá hlášení."
        ],
        [
          "couv.*(brzd|samo)|zabrzd.*couv|pricn.*provoz",
          "Proč auto zabrzdilo, i když přímo za mnou nic nebylo?",
          "../rady-pro-ridice/infotainment-nefunguje-spravne/#q7-d08",
          "Zastavte a zkontrolujte také oba směry po stranách. U vybavené Q7 může vůz reagovat na příčný provoz."
        ],
        [
          "prodej|prodavam|pred prode",
          "Co ještě ověřit v Audi před předáním klíčů",
          "../rady-pro-ridice/prihlaseni-online-sluzby/#q7-d09",
          "Zkontrolujte přístupy, telefony, navigaci i paměťovou kartu kamery. Potřebná data předem uchovejte."
        ],
        [
          "aktualiz.*(soft|mmi|odjet)|instal.*aktualiz",
          "Mohu během instalace s Audi odjet?",
          "../rady-pro-ridice/prihlaseni-online-sluzby/#q7-d10",
          "Během popsané instalace nelze auto zapnout. Spusťte ji až tam, kde vůz nemusíte přemísťovat."
        ],
        [
          "adblue|ad blue",
          "Co na displeji Audi znamenají dva různé údaje?",
          "../rady-pro-ridice/adblue-a-odpocet-do-zakazu-startu/#q7-d11",
          "Litry určují minimální doplnění, kilometry zbývající dojezd podle výzvy. U hlášení závady zajistěte odbornou kontrolu před koncem odpočtu."
        ],
        [
          "snimac.*olej|olej.*snimac",
          "Audi hlásí závadu snímače. Kterého?",
          "../rady-pro-ridice/cervena-vystraha-tlaku-oleje/#q7-d12",
          "Při výstraze tlaku nebo pokynu STOP bezpečně zastavte, vypněte motor, nestartujte a volejte asistenci. Závada měření hladiny sama neurčuje množství k dolití."
        ],
        [
          "palubni sit|palubni elektrick",
          "Audi píše „Palubní síť“. Co následuje za tím?",
          "../rady-pro-ridice/kontrolka-dobijeni-za-jizdy/#q7-d13",
          "Pokud displej žádá odstavení, bezpečně zastavte, nepokračujte a zajistěte pomoc. Při hlášení o nemožnosti opět nastartovat nezkoušejte restart. Rozhoduje celé znění výstrahy."
        ],
        [
          "servisni interval|smart service|olej.*prohlid",
          "Proč olej a prohlídka nevycházejí na stejný den?",
          "../rady-pro-ridice/servisni-intervaly/#q7-d14",
          "V nabídce Vozidlo ověřte datum a kilometry zvlášť pro olej a prohlídku. Pokud vůz žádá návštěvu dříve, nečekejte na připomínku."
        ],
        [
          "tpms|pomlck.*tlak|tlak.*(cark|pomlck|prezut)|cark.*tlak",
          "Q7 ukazuje místo tlaku i teploty „-.-“",
          "../rady-pro-ridice/tlak-pneumatik/#q7-d15",
          "Po bezpečném zastavení ověřte stav pneumatik i tlak měřidlem. Během načítání mohou být výstrahy omezené."
        ],
        [
          "snehov.*retez|retez.*quattro",
          "Sněhové řetězy u Q7 s pohonem quattro",
          "../rady-pro-ridice/kontrola-auta-pred-delsi-cestou/#q7-d16",
          "Návod 4MN012715AB uvádí jen zadní kola. Před montáží ověřte shodu příručky, rozměru pneumatik a ráfků. Samotné označení quattro nestačí."
        ],
        [
          "run ?flat|dojezdov.*pneum",
          "Kdy už nepomůže ani pneumatika pro nouzový dojezd?",
          "../rady-pro-ridice/defekt-pneumatiky/#q7-d17",
          "Při poškození bočnice nebo silných vibracích bezpečně zastavte a nejeďte dál ani na pneumatice pro nouzový dojezd. Volejte asistenci."
        ],
        [
          "tazne oko|vlecne oko|zavit.*oko",
          "U Q7 s továrním tažným zařízením chybí zadní závit",
          "../rady-pro-ridice/odtah-nepojizdneho-vozu/#q7-d18",
          "U popsané Q7 s tažným zařízením z výroby není samostatný zadní závit. Odtahové službě sdělte původ tažného zařízení."
        ],
        [
          "pojistk|pojistek",
          "Která pojistka patří k zásuvce nebo světlům přívěsu u Q7?",
          "../rady-pro-ridice/pojistky/#q7-d19",
          "Nejdřív ověřte provedení podle návodu vozu. V přehledu rozlišujte skříňku a pozici. Číslo pozice není proud v ampérech."
        ]
      ];
      const hits = topics.filter(row => new RegExp(row[0]).test(q7Text));
      const hit = hits.length === 1 ? hits[0] : hits.length === 2 && hits.includes(topics[5]) && hits.includes(topics[24]) ? topics[24] : null;
      if (hit && (/\bq ?7\b/.test(q7Text) || hit === topics[3])) {
        const [,title,path,message] = hit;
        return {...answer(message,{title,href:guideHref(path,selectedBrand),description:ui.guide}),noIntake:true,noTopicAI:true};
      }
    }
    const manual=brakeHandbook(customer,selectedBrand,true);
    if (manual && /^(?:nouzove brzdeni|emergency braking|notbremsung|parkovaci brzda|parking brake|handbremse|epb)$/.test(manual.question)) {
      const p=manual.profile;
      return {...guideTurn(selectedBrand,'brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action',
        shopText('Parkovací brzda','Parking brake','Feststellbremse'),
        p.label+' · '+p.reference+' ('+p.edition+') · '+shopText(
          'Tento návod popisuje mechanickou páku mezi předními sedadly. Postup s tlačítkem elektrické parkovací brzdy zde neplatí. Před jízdou ověřte provedení podle návodu k vozu, oddíl Handbremse, obr. 1.',
          'This manual shows a mechanical lever between the front seats. The electric parking brake button procedure does not apply. Before driving, check the vehicle manual, Handbremse, Fig. 1.',
          'Dieses Bordbuch zeigt einen mechanischen Handbremshebel zwischen den Vordersitzen. Die Anleitung für die elektrische Parkbremstaste gilt hier nicht. Vor der Fahrt im Bordbuch unter Handbremse, Abb. 1, prüfen.')),
        noIntake:true,noTopicAI:true};
    }
    const handbook=brakeHandbook(customer,selectedBrand);
    if (handbook && /^(?:nouzove brzdeni|emergency braking|notbremsung)$/.test(handbook.question)) {
      const p=handbook.profile;
      return {...guideTurn(selectedBrand,'brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action',
        shopText('Selhání brzd','Brake failure','Bremsausfall'),
        p.label+' · '+p.reference+' ('+p.edition+') · '+(p.figure?shopText('obr. ','Fig. ','Abb. ')+p.figure+'. ':'')+brakeAdvice(p)),
        noIntake:true,noTopicAI:true};
    }
    // An uncertain equipment declaration is not a stuck parking brake.
    if (!safety.result?.emergency && /\bepb (?:muj navod|navod k vozu|my manual|mein bordbuch) [a-z0-9 ]+ (?:nouzove brzdeni|emergency braking|notbremsung)$/.test(customer)) {
      return {...guideTurn(selectedBrand,'brzdovy-pedal-ztvrdl-nebo-se-propada/#article-action',
        shopText('Nouzové brzdění','Emergency braking','Notbremsung'),
        shopText('Výbavu nebo vydání návodu se nepodařilo jednoznačně ověřit. Před jízdou porovnejte model, typ parkovací brzdy a číslo vlastního návodu. Za jízdy nepište.',
          'The equipment or manual edition is unclear. Before driving, check the model, parking brake type and your manual reference. Do not type while driving.',
          'Ausstattung oder Ausgabe des Bordbuchs unklar. Vor der Fahrt Modell, Art der Parkbremse und Bordbuchnummer prüfen. Während der Fahrt nicht tippen.')),
        noIntake:true,noTopicAI:true};
    }
    const display = displayMessages.get(fold(original).replace(/(in )(?:[0-9][0-9 ]*)( km)$/, '$1x$2'));
    if (display && !safety.result?.emergency) {
      const match = await practiceParagraph(...display,selectedBrand);
      if (match) return match;
    }
    const priority = drivingPriority(customer, selectedBrand, safety);
    if (priority) return priority;
    const publishedGuide = editorialGuide(fold(original), selectedBrand);
    if (publishedGuide) return publishedGuide;
    const recallQuery = fold(original);
    const recallCodes = steeringRecallCodes(recallQuery);
    if (recallCodes.length && !faultCodes(recallQuery).length) {
      return {...guideTurn(selectedBrand,'svolavaci-akce/#article-steering-bolt',steeringRecallTitle(recallCodes),
        shopText('Jde o kód svolávací akce, nikoli kód závady z diagnostiky. Autorizovaný servis příslušné značky podle VIN ověří, zda se akce týká vašeho vozu, zda je ještě otevřená a jak postupovat.',
          'This is a recall campaign code, not a diagnostic fault code. An authorised service partner can check the VIN to confirm whether the recall applies, whether it is still outstanding and what to do next.',
          'Das ist ein Rückrufcode, kein Diagnosefehlercode. Ein autorisierter Servicepartner prüft anhand der FIN, ob Ihr Fahrzeug betroffen ist, ob der Rückruf noch offen ist und wie Sie vorgehen sollten.')),
        noTopicAI:true,noIntake:true};
    }
    if (czech && fold(original)==="auto nejede") return drivingProblem("auto nejede",selectedBrand).result;
    const plain=exactReference(original) || comparison(original) || plainAdvice(fold(original),selectedBrand);
    if (plain) return plain;
    if (czech && /^nefunguje auto ?hol[dt] ale (?:pedalem )?brzdim normalne$/.test(fold(original)))
      return lookupAdvice('nefunguje autoholt',selectedBrand,'nefunguje autoholt',interactive);
    const moduleAnswer=moduleInfo(fold(original));
    if (moduleAnswer) return moduleAnswer;
    if (czech) {
      const typed = fold(original);
      if (/\b(?:dpf|egr|ad ?blue|gpf|opf) off\b|\b(?:vykuchan\w* filtr|zaslepen\w* egr|vyradit (?:egr|dpf|adblue))\b/.test(typed))
        return guideTurn(selectedBrand,'cisteni-vyfukovych-plynu/','Kontrola emisního systému','Postup k vyřazení emisního systému neposkytujeme. Můžeme prověřit závadu a možnosti obnovení funkce. Co hlásí vozidlo?');
      if (/^(?:cerveny olej|low oil pressure|oil pressure|oldruck|overheating|motor sa prehrieva|motor se vari|vari voda)$/.test(typed))
        return criticalDrivingWarning(typed==='overheating' || typed==='motor sa prehrieva' || typed.includes('vari')?'motor se prehriva':'cervena olejnicka',selectedBrand).result;
      if (/^(?:[0-9]{1,2}w ?[0-9]{2}|(?:vw )?50[245789] ?0[01])$/.test(typed))
        return guideTurn(selectedBrand,'oleje/','Specifikace motorového oleje','Viskozita není schválení výrobce. Pro ověření oleje potřebujeme konkrétní motor, rok a servisní režim. Uveďte kód motoru.');
      if (/^(?:g12|g13|g11|g12evo)$/.test(typed))
        return guideTurn(selectedBrand,'chladici-kapaliny/','Chladicí kapaliny','Rozhoduje přesná specifikace, včetně označení + nebo ++. Barva nestačí. Uveďte model, rok a motor.');
      if (/^(?:[0-9][a-z0-9]{2} ?[0-9]{3} ?[0-9]{3} ?[a-z]{0,3})$/i.test(typed))
        return {...answer('Pro ověření čísla dílu včetně koncového označení potřebujeme VIN a popis dílu. Samotné číslo nepotvrzuje použitelnost.',booking),noTopicAI:true,noIntake:true};
      if (/^[+-]?\d+(?:[.,]\d+)?\s*(?:mg\/(?:str|stroke|zdvih)|g\/s|kg\/h|m?bar|[mhk]?pa|psi|rpm|ot\/min|n ?m|[mk]?a|v|kw|ah|kwh|°c|mm|cm|hz|ppm|Ω|ohm|l\/100 km|kwh\/100 km)$/i.test(original.trim()))
        return {...answer('Kterou hodnotu měříte? Uveďte motor, název měřené veličiny, požadovanou hodnotu a provozní podmínky. Samotné číslo s jednotkou nelze posoudit.',diagnosticService),noTopicAI:true,noIntake:true};
      const term = automotiveTerm(typed);
      if (term && !term.pass && (term.pro || term.ask || term.driver || term.message || /^(?:8[789]|9[01]|10[0-6]) /.test(term.category))) return publicTermAnswer(term,selectedBrand);
    }
    const workshop = workshopTerm(fold(original));
    if (workshop?.service === 'odis') return answer(workshop.message, diagnosticService);
    if (workshop?.path) {
      const result = guideTurn(selectedBrand,workshop.path,workshop.label,workshop.message);
      // A part name alone never means the driver has reported a dashboard light.
      const brand = brandLinks.get(selectedBrand);
      if (brand && workshop.family) {
        const catalogue = await loadCatalogue().catch(() => null);
        const card = catalogue?.warningCards.find(c => c.brand === selectedBrand &&
          c.family.includes(workshop.family) && !c.id.startsWith('kontrolka-glow-fault-'));
        if (card) result.items.push({title:card.title,href:brand.href+'#'+encodeURIComponent(card.id),
          description:[brand.name,card.signal].filter(Boolean).join(' · '),image:card.image});
      }
      return result;
    }
    if (czech && /^(?:(?:moje|to) )?(?:(?:auto|vuz) (?:mi )?(?:dela (?:divne|divny|zvlastni|podivne) veci|se chova (?:divne|zvlastne|podivne))|(?:dela mi to|dela to|dela) (?:divne|divny|zvlastni) veci)$/.test(customer))
      return {...answer('Jaký je hlavní příznak – co auto dělá nebo co přesně hlásí na displeji?'),noIntake:true,noTopicAI:true};
    if (czech && /^(?:sviti (?:mi )?)?cervena zelva (?:audi )?q4(?: e ?tron)?$/.test(customer)) {
      const item = {title:'Audi Q4 e-tron · omezené manévrování',href:'../rady-pro-ridice/kontrolky-audi/#kontrolka-audi-q4-manoeuvre-only-audi',description:ui.guide};
      const response = guideTurn('audi','elektromobil-omezil-vykon/#article-now','Omezení výkonu elektromobilu',
        'Pokud displej dovoluje pouze manévrování, výkon nestačí pro běžnou jízdu. Bezpečně zastavte a dál nejeďte. Řiďte se přesným hlášením vozu. Co je na displeji vedle červené želvy?');
      return {...response,drivingAdvice:true,items:[item,...response.items]};
    }
    if (czech && /^(?:(?:mam |je )?(?:baterka|baterie|akumulator) (?:je )?(?:kaput|vybita|vybity)|mam vybitou baterku)$/.test(customer))
      return guideTurn(selectedBrand,'slaba-12v-baterie/#article-now','Slabá 12V baterie',
        'Myslíte 12V baterii vozu, trakční baterii elektromobilu či hybridu, nebo baterii v klíči? Co hlásí displej a co se stane při pokusu o start?');
    if (czech && /^(?:motor (?:se (?:mi )?|mi )klepe|klepe se (?:mi )?motor)$/.test(customer))
      return guideTurn(selectedBrand,'motor-po-startu-vynechava/#article-now','Nepravidelný chod motoru',
        'Třese se motor po startu, na volnoběh, nebo při zrychlení? Jde o vibrace, nebo slyšíte kovové klepání? Svítí nebo bliká kontrolka?');
    if (czech && /^(?:piska (?:mi )?kolo|kolo (?:mi )?piska)$/.test(customer))
      return guideTurn(selectedBrand,'brzdy-hluci-nebo-vibruji/','Hluk od kola při brzdění',
        'Píská kolo jen při brzdění, nebo i za jízdy bez brzdění? Hřeje se některé kolo nebo se mění účinek brzd?');
    // A standalone identifier must not be reinterpreted as a dashboard phrase.
    if (/^(?:(?:kod|chyba|code|dtc|fehlercode) )?[pbcu] ?[0-3][a-f0-9]{3}(?: ?[a-f0-9]{2})?$/.test(customer) &&
        codePassages.has(faultCodes(customer)[0])) return codeResults(customer, selectedBrand, original);
    if (czech && /\b(?:v|uprostred|uvnitr) (?:silnicniho |silnicnim )?tunelu\b/.test(customer) &&
        /\b(?:zastavil[oa]?|uvizl\w*|zustal\w* stat|porouchal\w*|zhasl\w*|nejde nastartovat|nepojizdn\w*)\b/.test(customer) &&
        !/\b(?:kour\w*|hor[ií]\w*|pozar\w*|plamen\w*|nejsem v tunelu|uz nejsem|vcera|loni)\b/.test(
          customer.replace(/\b(?:bez|zadny|nevidim) (?:kour\w*|dym\w*|pozar\w*|plamen\w*)\b/g,' ')))
      return {...guideTurn(selectedBrand,'porucha-nehoda-pozar-v-tunelu/#article-detail-1','Porucha v tunelu v Česku',
        'Zapněte výstražná světla a vypněte motor i nezávislé topení. Zastavení ihned ohlaste policii nebo dohledu tunelu. Je-li to bezpečné, použijte SOS hlásku. Držte se mimo vozovku a řiďte se pokyny obsluhy. Při ohrožení volejte 112.'),
        drivingAdvice:true,emergency:true};
    // Resolve paired symptoms only after explicit warnings and the tunnel response.
    if (czech && !/\b(?:vcera|drive|uz ne|po oprave|cena|kolik stoji|objednat|[pbcu]\d\w*)\b/.test(customer)) {
      const both = (a,b) => a.test(customer) && b.test(customer);
      const show = (path,title,question) => guideTurn(selectedBrand,path,title,question);
      if (both(/\b(?:spiral[au]|zhaveni)\b/, /\b(?:blika|problikava)\b/) &&
          /\b(?:nejede|netahne|nema (?:tah|vykon)|ztratil\w* (?:tah|vykon))\b/.test(customer) &&
          !/\b(?:dpf|filtr\w*|neblika|nestartuje)\b/.test(customer))
        return show('auto-ztraci-vykon/#article-engine-management','Bliká spirála žhavení a motor ztrácí výkon',
          'Běží motor a ztratil tah, nebo motor vůbec nenastartuje? Opište také hlášení z displeje a další svítící kontrolky.');
      if (both(/\bstart ?stop\w*\b/, /\b(?:sviti|blika) (?:mi )?(?:zluta |oranzova )?(?:kontrolka )?motoru?\b/))
        return show('sviti-nebo-blika-kontrolka-motoru/#article-action','Kontrolka motoru a hlášení Start-Stop',
          'Svítí kontrolka motoru trvale, nebo bliká? Napište, zda motor vynechává nebo ztrácí výkon, a přesné znění hlášení Start-Stop.');
      if (both(/\bwallbox\w*\b/, /\b(?:nenabij\w*|nechce (?:se )?nabijet|nejde (?:mi )?nabijet|nabijeni (?:nejde|nespusti\w*))\b/) &&
          !/\b(?:kabel|odpojit|zasek\w*|hork\w*|poskozen\w*|12v|12 v)\b/.test(customer))
        return show('elektromobil-nenabiji-ac-palubni-nabijecka-12v/#article-now','Nabíjení elektromobilu u wallboxu',
          'Co hlásí vůz a co ukazuje wallbox? Pokud už víte, zda auto nabíjí na jiném AC místě nebo na DC stanici, doplňte to.');
      if (both(/\b(?:mokre?j|mokry|mokra) (?:strop|stropnice|stropnici)\b/, /\b(?:panoram\w*|sibr\w*)\b/) &&
          !/\b(?:bez|nemam|nema) (?:panoram\w*|sibr\w*|stresni\w* okn\w*)\b/.test(customer))
        return show('mokra-stropnice-odtoky-panoramatu-a-torpeda/#article-now','Mokrá stropnice u panoramatické střechy',
          'Objeví se mokrá stopa po dešti nebo po mytí? Kde začíná – u rámu střechy, u sloupku, nebo u čelního skla?');
      if (both(/\bdsg\b/, /\b(?:skub\w*|cuk\w*|trha)\b/) &&
          /\b(?:popojizd\w*|v kolone)\b/.test(customer) && !/\b(?:hlasi|zavada|blika|nouz\w*|nejede|prehr\w*)\b/.test(customer))
        return show('auto-pri-rozjezdu-cuka/','Cukání při rozjezdu a popojíždění s DSG',
          'Cukne vůz při prvním rozjezdu, při každém popojetí, nebo i při couvání? Doplňte model, rok a zda je převodovka studená, nebo zahřátá.');
    }
    const dialogue = driverDialogue(raw,selectedBrand);
    if (dialogue) return dialogue;
    if (czech && /\b(?:starter\w*|pri startu|nestartuje)\b/.test(customer) &&
        /\bcvak\w*\b/.test(customer) && /\b(?:pohasn\w*|pohas\w*|ztmavn\w*) (?:mi )?(?:svetl\w*|kontrolk\w*)\b/.test(customer) &&
        !/\b(?:za jizdy|necvak\w*|dobijeni|kour\w*|hori|smrd\w*|[pbcu]\d\w*)\b/.test(customer))
      return {...answer('Při cvaknutí startéru a pohasnutí světel má smysl zkontrolovat 12V baterii pod zátěží a úbytky napětí na přívodu i kostře. Samotné cvaknutí nepotvrzuje závadu baterie ani startéru.',
        {title:'Slabá 12V baterie',href:guideHref('../rady-pro-ridice/slaba-12v-baterie/#article-now',selectedBrand),description:ui.guide}),noTopicAI:true,noIntake:true};
    if (czech && /^v (?:aute|kabine) (?:je |mam )?(?:zima|vedro|horko|sauna) (?:a |ale )?(?:nejde nastartovat|nestartuje|nejde natocit)$/.test(raw))
      return startProblem('nejde nastartovat',selectedBrand).result;
    const movement = raw.replace(/\b(?:hopsa|nadskakuje|poskakue|poskauje|drnca|odskoci|pohupuje se|poskoc[iy])\b/g,'poskakuje');
    const targeted = unevenRunning(raw,selectedBrand,interactive) || symptomGuide(raw,selectedBrand) || everydayGuide(raw,selectedBrand) || bouncingGuide(movement,selectedBrand,interactive);
    if (targeted) return targeted;
    const guideResult = await focusedGuide(original,selectedBrand);
    if (guideResult) return guideResult;
    const normalized = safety.query;
    if (czech && (/\b(?:nalil[ay]?|dolil[ay]?|nalili|dolili)\b/.test(normalized) &&
        /\b(?:ostrikovac\w*|nemrznouc\w*|vodu|chladic\w* kapalin\w*)\b.*\b(?:do|v) (?:brzdov\w* kapalin\w*|brzdov[kc]\w*|nadrzk\w* brzd\w*)\b/.test(normalized) ||
        /\b(?:nalil[ayi]?|dolil[ayi]?) (?:jsem |jsme )?(?:omylem )?do (?:nadobky |nadrzky )?(?:brzdove kapaliny|brzdovky) (?:vodu|kapalinu do ostrikovacu|nemrznouci smes|chladici kapalinu)\b/.test(normalized) ||
        /\bdo (?:nadobky |nadrzky )?(?:brzdove kapaliny|brzdovky)\b.{0,50}\b(?:nalil[ayi]?|dolil[ayi]?)\b.{0,40}\b(?:ostrikovac\w*|nemrznouc\w*|vodu|chladici kapalinu)\b/.test(normalized) ||
        /^(?:kapalina do )?ostrikovac\w* (?:v|do) (?:brzdov\w* kapalin\w*|brzdov[kc]\w*)$/.test(normalized))) {
      return {...answer('Pokud se jiná kapalina dostala do nádržky brzdové kapaliny, s autem dál nejezděte. Jestli právě jedete, bezpečně zastavte. Zajistěte odbornou kontrolu a odtah; normální pocit z pedálu nepotvrzuje bezpečné brzdy.',
        {title:'Záměna kapalin pod kapotou: co udělat hned',
          href:guideHref('../rady-pro-ridice/zamena-kapalin-pod-kapotou/#article-now',selectedBrand),description:ui.guide}),
        noIntake:true,noTopicAI:true,drivingAdvice:true};
    }
    if (czech && /\b(?:vitr|vetru|aerodynamick\w*)\b/.test(normalized) &&
        /\b(?:pisk\w*|svist\w*|hvizd\w*|hluk)\b/.test(normalized) &&
        /\b(?:dver\w*|zrcatk\w*|okn\w*|pricnik\w*|strech\w*)\b/.test(normalized)) {
      return {...answer('Svist, který sílí s rychlostí jízdy, může vznikat u dveří, zrcátka nebo střešního nosiče. Na zaparkovaném voze zkontrolujte dovření dveří a oken a zda není viditelně volné těsnění, kryt nebo příčník.',
        {title:'Za jízdy píská vítr kolem dveří nebo zrcátka',
          href:guideHref('../rady-pro-ridice/piskani-vetru-kolem-dveri-a-zrcatek/',selectedBrand),description:ui.guide}),
        noIntake:true,noTopicAI:true};
    }
    if (wantsAdviceDirectory(customer)) return adviceDirectory();
    const focused = releaseTopic(normalized);
    if (focused) {
      const [slug, topic, title, message] = focused;
      return {...answer(message,{title,href:guideHref('../rady-pro-ridice/'+slug+'/#article-topic-'+topic,selectedBrand),description:ui.guide}),noIntake:true,noTopicAI:true};
    }
    if (czech) {
      if (/^(?:(?:system )?start stop (?:mi )?(?:nevypina|nevypne|nezhasina) motor|motor pri start stopu nezhasina)$/.test(normalized))
        return {...answer('Start-Stop někdy motor záměrně nevypne, například kvůli nabití baterie, odmlžování nebo probíhající regeneraci DPF. Samo o sobě to neprokazuje závadu. Pokud se zobrazuje hlášení o poruše, opište jeho přesné znění.',
          {title:'Start-Stop nevypíná motor: kdy jde o běžný stav',href:guideHref('../rady-pro-ridice/start-stop-vyssi-volnobeh-a-hruby-restart/#article-start-stop-inhibited',selectedBrand),description:ui.guide}),
          noTopicAI:true,noIntake:true};

      if (/\bpo vymen\w* palivov\w* filtr\w*\b/.test(normalized) &&
          /\b(?:nenastart\w*|nestartuje|nenaskoc\w*|nechyta|nechyt\w*|nejde nastartovat)\b/.test(normalized)) {
        return {...answer('Po výměně filtru motor dál opakovaně nestartujte. Servis ověří naplnění a těsnost palivového okruhu podle konkrétního motoru. Neotvírejte vysokotlaké vedení.',
          {title:'Palivový filtr TDI Common Rail: naplnění před startem',
            href:guideHref('../rady-pro-ridice/auto-ztraci-vykon/#article-tdi-fuel-filter',selectedBrand),description:ui.guide}),
          noTopicAI:true,noIntake:true};
      }
      if (/\bolej\w*\b/.test(normalized) && /\b(?:vymen\w*|menit|meni|interval\w*|udrzb\w*)\b/.test(normalized) &&
          /\b(?:diferencial\w*|rozvodovk\w*|uhlov\w* prevod\w*)\b/.test(normalized) &&
          !/\b(?:unik\w*|vytek\w*|vyteka|tece|huc\w*|divn\w* zvuk|kolik|cen\w*|objedn\w*|dsg)\b/.test(normalized))
        return {...answer('Výměna oleje ve spojce Haldex nemusí zahrnovat úhlovou převodovku ani zadní diferenciál. Podle provedení se ověřuje každá náplň zvlášť, včetně normy, množství a případného intervalu.',
          {title:'Úhlová převodovka a zadní diferenciál: co zahrnuje servis 4×4',href:guideHref('../rady-pro-ridice/udrzba-pohonu-4x4/#article-section-2',selectedBrand),description:ui.guide}),noIntake:true,noTopicAI:true};
      const has = re => re.test(normalized);
      const specific = (message,slug,anchor,title) => ({...answer(message,
        {title,href:guideHref('../rady-pro-ridice/'+slug+'/#'+anchor,selectedBrand),description:ui.guide}),noIntake:true,noTopicAI:true});
      if (!has(/\b(?:cena|cenik|kolik (?:to )?stoji|objedn\w*)\b/)) {
        if (has(/\bstk\b/) && has(/\blekarnick\w*\b/) && has(/\b(?:prosl\w*|expirac\w*|platnost\w*)\b/))
          return specific('V Česku se autolékárnička nemění jen kvůli datu expirace. Zkontrolujte předepsaný obsah a nahraďte použité, chybějící nebo poškozené součásti.',
            'pred-stk-a-merenim-emisi','article-parking-brake-at-inspection','Povinná výbava a autolékárnička před STK');
        if (has(/\b(?:emis\w*|stk)\b/) && (has(/\breadiness\b/) ||
            has(/\b(?:smaz\w*|vymaz\w*)\b/) && has(/\b(?:chyb\w*|zavad\w*|diagnostik\w*)\b/)))
          return specific('Readiness ukazuje, které podporované emisní testy palubní diagnostika dokončila. Smazání závad může jejich stav vynulovat, ale neopraví příčinu. Výsledek emisí není možné předpovědět jen z readiness; záleží na stavu auta a použité metodice.',
            'pred-stk-a-merenim-emisi','article-observe','Readiness a měření emisí');
        if (has(/\bstk\b/) && has(/\b(?:parkovac\w* brz\w*|rucn\w* brz\w*|epb)\b/))
          return specific('Ano. Při STK se kontroluje funkce a účinek parkovací brzdy, také u elektrického ovládání. Pokud se brzda neuvolňuje nebo hlásí závadu, nechte příčinu prověřit před technickou kontrolou.',
            'pred-stk-a-merenim-emisi','article-parking-brake-at-inspection','Parkovací brzda před STK');
        if (has(/\bsilentblok\w*\b/) && has(/\b(?:ramen\w*|naprav\w*|utrhn\w*)\b/) && has(/\b(?:jak|proc|meni|musi|rozdil|geometri\w*)\b/) && !has(/\bmqb\b/)) {
          if (has(/\bgeometri\w*\b/))
            return specific('Po výměně silentbloků nebo demontáži ramene se potřeba měření určuje podle provedené práce a postupu výrobce. Před seřizováním se kontroluje, zda podvozek nemá vůle.',
              'auto-tahne-ke-strane','article-alignment-after-repair','Geometrie po opravě uložení nápravy');
          return specific('Vrzání, rázy a nejisté vedení stopy mohou souviset s uložením ramene, ale samy závadu neprokazují. Podle stavu a postupu výrobce se rozhoduje, zda stačí samostatné lůžko, nebo se mění celé rameno.',
            'vrzani-napravy-pri-zhoupnuti','article-bushing-or-arm','Silentblok, nebo celé rameno?');
        }
        if (has(/\b(?:po (?:(?:mens\w*|lehk\w*|drobn\w*) )?(?:nehod\w*|naraz\w*|stret\w*)|tukan\w*)\b/) &&
            has(/\b(?:front assist|radar\w*|naraznik\w*)\b/) &&
            !has(/\b(?:zran\w*|bezvedom\w*|unik\w*|spalin\w*|nehoda prave|cekam na policii)\b/))
          return specific('Po střetu nemusí být poškození vidět zvenku. Než se řeší kalibrace, zkontrolujeme držák radaru, poškození pod nárazníkem a uložené závady. Na nedostupný asistent nespoléhejte; jeho zásah nezkoušejte v provozu.',
            'dopravni-nehoda-v-cesku','article-minor-impact-inspection','Co zkontrolovat po drobném nárazu');
        if (has(/\b(?:elektromobil\w*|hybrid\w*|enyaq\w*|id [3457])\b/) && has(/\bnaraz\w*\b/) &&
            has(/\b(?:podvozk\w*|spod\w*|spodek)\b/) && has(/\b(?:co se kontroluje|co zkontrolovat|jak se kontroluje)\b/))
          return specific('Po silném nárazu do spodku bezpečně zastavte. Při podezření na poškození nepokračujte ani nenabíjejte a zavolejte asistenci. Vysokonapěťové části nechte posoudit pracovištěm s potřebnou kvalifikací.',
            'naraz-do-vymolu-nebo-obrubniku','article-ev-underbody','Náraz do podvozku elektromobilu');
        if (has(/\bbrzdov\w* kotouc\w*\b/) && has(/\b(?:kdy (?:se )?(?:musi|menit|vymen\w*)|zrezl\w*|koroze|minimaln\w* tloust\w*)\b/) ||
            has(/\b(?:elektrick\w* rucn\w* brz\w*|elektrick\w* parkovac\w* brz\w*|epb)\b/) && has(/\b(?:pri vymen\w*|po vymen\w*)\b/) && has(/\b(?:zadn\w* brzd\w*|kotouc\w*|destic\w*)\b/))
          return specific('O výměně rozhoduje tloušťka, stav třecí plochy a funkce brzdy. U zadních brzd s elektrickou parkovací brzdou se podle postupu pro konkrétní vůz ověřuje předepsaný servisní režim diagnostiky.',
            'brzdy-hluci-nebo-vibruji','article-disc-limit-and-epb','Brzdové kotouče: výměna a servisní režim EPB');
      }
      if (!has(/\b(?:cena|cenik|kolik (?:to )?stoji)\b/)) {
        if (has(/\b(?:co (?:vsechno )?umi (?:originaln\w* )?(?:diagnostik\w* )?odis|chyba po vymen\w* (?:cidla|snimac\w*) znovu vrat\w*)\b/))
          return specific('ODIS pomáhá číst závady, podmínky jejich vzniku a měřené hodnoty. Kód není důkaz vadného dílu. Když se závada vrátí po výměně čidla, ověřujeme také napájení, kabeláž, signál a související mechanické příčiny.',
            'co-znamena-chybovy-kod','article-diagnosis','Co ukáže ODIS a co ověří až měření');
        if (has(/\bchladic\w* kapalin\w*\b/) && has(/\bpod (?:rysk\w* )?min\b/))
          return specific('Neotvírejte horkou nádobku. Za studena porovnejte hladinu podle návodu. Pokud kapalina rychle ubývá, nádobka je prázdná, objeví se pára nebo červená výstraha, dál nejeďte a volejte asistenci. Doplňování samo příčinu neřeší.',
            'ubyva-chladici-kapalina','article-coolant-without-puddle','Hladina chladicí kapaliny pod MIN');
        if (has(/\b(?:chladic\w* (?:system\w*|okruh\w*|soustav\w*|kapalin\w*)|vas 531 009)\b/) &&
            has(/\b(?:vakuov\w*|tlakov\w* zkousk\w*)\b/))
          return specific('Tlaková zkouška hledá netěsnost. VAS 531 009 měří CO₂ v expanzní nádobce a sleduje tlak. Vakuové plnění je jiný úkon a používá se podle předpisu pro daný okruh; horkou nádobku neotvírejte.',
            'ubyva-chladici-kapalina','article-coolant-pressure-and-filling','Tlaková zkouška chlazení, měření CO₂ a vakuové plnění');
        if (has(/\b(?:jak se zjist\w*|jak odhal\w*)\b/) && has(/\bunik\w* (?:vod\w*|kapalin\w*)\b/) && has(/\begr\b/))
          return specific('Ztráta kapaliny může souviset s chladičem EGR, ale sama tuto příčinu neprokazuje. Podle konstrukce se ověřuje okruh, stopy po vnějším úniku i případný vnitřní průsak. Horkou nádobku neotvírejte.',
            'ubyva-chladici-kapalina','article-egr-cooler','Úbytek chladicí kapaliny a chladič EGR');
        if (has(/\b(?:bubnov\w* brzd\w*|zadn\w* bubn\w*)\b/) && has(/\b(?:jak casto|servis\w*|diagnostik\w*)\b/) &&
            has(/\b(?:elektromobil\w*|enyaq\w*|born\w*|id [3457])\b/))
          return specific('Četnost kontrol určuje servisní plán a stav brzd. Pokud se zasahuje do elektronicky ovládané parkovací brzdy, ověřuje se u konkrétního vozu předepsaný postup a případný servisní režim.',
            'zadni-bubnove-brzdy-elektromobily-meb','article-drum-service-plan','Údržba zadních bubnů elektromobilu');
        if (has(/\bpribrzd\w* zadn\w* kol\w*\b/) && has(/\b(?:elektromobil\w*|enyaq\w*|born\w*|id [3457])\b/))
          return specific('Pokud kolo přibrzďuje trvale, nezvykle se zahřívá nebo se změnil brzdný účinek, bezpečně zastavte a dál nejeďte. Nezkoušejte zatuhlou brzdu uvolnit silou. Příčinu ověří kontrola kola a parkovací brzdy.',
            'zadni-bubnove-brzdy-elektromobily-meb','article-now','Zadní kolo elektromobilu přibrzďuje');
        if (has(/\bpo prezut\w*\b/) && has(/\bvolant\b/) && has(/\b(?:trepe|chveje|vibruje|vibrac\w*)\b/))
          return specific('Po přezutí prověřte upevnění, dosednutí a vyvážení kol i stav pneumatik. Silné nové vibrace, hluk nebo podezření na uvolněné kolo jsou důvod bezpečně zastavit a dál nejet.',
            'auto-tahne-ke-strane','article-vibrations-title','Vibrace volantu po přezutí');
        if (has(/\b(?:moment\w*|utahuj\w*)\b/) && has(/\b(?:sroub\w* kol|kolov\w* sroub\w*)\b/))
          return specific('Utahovací moment neberte jen podle značky. Ověřte předpis výrobce pro konkrétní vůz a upevnění použitého kola. Finální dotažení se provádí momentovým klíčem.',
            'tlak-pneumatik','article-tpms-after-wheel-change','Kontrola kol po přezutí');
      }
      if (!has(/\b(?:cen\w*|stoji|objedn\w*)\b/)) {
        if (has(/\bhaldex\w*\b/) && has(/\b(?:sitk\w*|quattro ultra)\b/))
          return has(/\bquattro ultra\b/)
            ? specific('Quattro ultra a spojka připojující zadní nápravu u řady vozů s příčně uloženým motorem nejsou stejná konstrukce. Oleje ani servisní intervaly se mezi nimi nepřebírají. Pro rozsah údržby je potřeba ověřit konkrétní pohon podle VIN.',
                'udrzba-pohonu-4x4','article-section-1','Ne každý pohon 4×4 je Haldex')
            : specific('Podle generace se liší filtr i provedení sítka čerpadla. Čištění a případné základní nastavení nejsou univerzálním předpisem pro každou výměnu oleje. Rozsah určíme podle konkrétní spojky.',
                'udrzba-pohonu-4x4','haldex-pump','Sítko čerpadla spojky 4×4');
        if (has(/\b(?:tsi|tfsi|benzin\w*)\b/) && has(/\b(?:gpf|opf)\b/) && has(/\b(?:maji|ma|exist\w*)\b/) &&
            !has(/\b(?:sviti|blika|zavad\w*|nouz\w*)\b/))
          return specific('Některé benzinové motory mají filtr GPF, označovaný také jako OPF. Samotné označení TSI nebo TFSI nestačí; záleží na konkrétním motoru a provedení vozu.',
            'cisteni-vyfukovych-plynu','brand-advice-title','DPF u dieselu a GPF či OPF u benzinu');
        if (has(/\b(?:dpf|filtr\w* pevnych castic)\b/) &&
            has(/\b(?:popilk\w*|popel\w*|regener\w* (?:prilis )?casto)\b/) &&
            !has(/\b(?:blik\w*|nouz\w*|ztrat\w* vykon|cerven\w*)\b/))
          return specific('Regenerace spaluje saze, nikoli popílek. Při častých regeneracích porovnáváme historii, provozní podmínky, teploty, tlaky a vypočtené hodnoty. Samotný údaj o popílku není přímé měření ani důkaz, že je filtr na výměnu.',
            'cisteni-vyfukovych-plynu','article-dpf-service-regeneration','Regenerace DPF: saze a popílek');
        if (has(/\b(?:uzitkov\w*|dodavk\w*|transporter\w*|multivan\w*|crafter\w*)\b/) && has(/\bgeometri\w*\b/) && has(/\brozvor\w*\b/))
          return specific('Možnost provedení geometrie delšího užitkového vozu ověříme předem podle rozvoru, provedení a možností pracoviště. Pošlete VIN a uveďte, zda jde o dodávku nebo přestavbu.',
            'crafter-transporter-caddy-kontrola-pred-cestou','article-detail-2','Kontrola užitkového vozu: co připravit');
        if (has(/\b(?:dodavk\w*|multivan\w*|transporter\w*|crafter\w*|uzitkov\w*)\b/) &&
            has(/\bpneu\w*\b/) && has(/\btlak\w*\b/))
          return specific('Rozměr a nosnost pneumatik ověřte v údajích schválených pro konkrétní vůz. Předepsaný tlak za studena hledejte na štítku nebo v návodu a zvolte hodnotu odpovídající zatížení náprav.',
            'crafter-transporter-caddy-kontrola-pred-cestou','article-detail-1','Pneumatiky a tlaky u užitkových vozů');
        if (/\bebf\b/.test(customer) && /\bagm\b/.test(customer) && /\b(?:rozdil|zamen\w*)\b/.test(customer))
          return specific('EFB je zdokonalený zaplavený olověný akumulátor, AGM má elektrolyt vázaný ve skelném rounu. Technologie a kapacita musí odpovídat předpisu pro vůz. AGM nenahrazujte EFB bez výslovného schválení výrobce.',
            'slaba-12v-baterie','article-battery-technology','EFB a AGM: rozdíl a výběr náhrady');
        if (has(/\b(?:musi|je nutn\w*|je potreba)\b/) && has(/\b(?:autobateri\w*|bateri\w*)\b/) && has(/\b(?:nakodov\w*|registrov\w*|prizpusob\w*)\b/))
          return specific('Ne u každého vozu. Potřeba registrace nové 12V baterie a zadávané údaje se ověřují podle výbavy a postupu výrobce. Registrace nenahrazuje výběr správné technologie a kapacity.',
            'zakladni-nastaveni-po-vymene-dilu','practice-battery','Kdy se nová 12V baterie registruje');
        if (has(/\bstart stop\b/) && has(/\bv zime\b/) && has(/\b(?:nefung\w*|prestal\w*)\b/))
          return specific('V zimě může Start-Stop motor záměrně ponechat běžet kvůli nabití 12V baterie, odmlžování nebo potřebě topení. Samo o sobě to neprokazuje závadu. Pokud se zobrazuje hlášení o poruše, opište jeho přesné znění.',
            'start-stop-vyssi-volnobeh-a-hruby-restart','article-start-stop-inhibited','Proč Start-Stop v zimě nevypíná motor');
      }
      if (!has(/\b(?:cena|cenik|kolik (?:to )?stoji|objedn\w*)\b/)) {
        if ((has(/\b(?:odblok\w*|odjist\w*|odbrzd\w*)\b/) && has(/\b(?:vybit\w* bateri\w*|odtah\w*)\b/) &&
             has(/\b(?:dsg|prevodovk\w*|volic\w*|brzd\w*)\b/)) ||
            has(/\b(?:odtahnout|odtahovk\w*|tahnout na lane)\b/) && has(/\b(?:dsg|automat\w*|elektromobil\w*|4x4|4 x 4)\b/))
          return specific('Vůz zajistěte proti pohybu, pokud to jde bezpečně. Nepřemáhejte volič ani brzdu a zablokovaný vůz netahejte na laně. Asistenci sdělte výbavu a co přesně je zablokované; způsob napájení či naložení musí odpovídat návodu konkrétního vozu.',
            'odtah-nepojizdneho-vozu',has(/\b(?:vybit\w* bateri\w*|odblok\w*|odbrzd\w*)\b/) ? 'article-locked-tow-12v' : 'article-section-2','Bezpečný odtah podle provedení vozu');
        if (has(/\b(?:kour\w* diagnostik\w*|smoke test|netesnost\w* (?:v )?sani|sycen\w* od motoru)\b/) &&
            !has(/\b(?:kouri se|hust\w* kour|spalin\w* v kabin\w*|plamen\w*)\b/))
          return specific('Kouřová zkouška může pomoci najít netěsnost v prověřovaném okruhu. Samotné syčení či slabší tah závadu turba nepotvrzují; servis porovná zkoušku s měřenými hodnotami a s projevem.',
            'auto-ztraci-vykon','article-smoke-leak-test','Jak se hledá netěsnost sání');
        if (has(/\b(?:netesnost\w* vyfuk\w*|netesn\w* vyfuk\w*)\b/) && has(/\bdpf\b/) &&
            !has(/\b(?:blik\w*|nouz\w*|spalin\w* v kabin\w*)\b/))
          return specific('Netěsnost výfuku může podle polohy zkreslit údaje snímačů; sama ale nepotvrdí problém s regenerací. Ověřuje se místo úniku, měřené hodnoty i uložené závady.',
            'auto-ztraci-vykon','article-smoke-leak-test','Netěsnost výfuku a údaje snímačů');
        if (has(/\b(?:chemick\w* test co2|endoskop\w* valc\w*|tesnen\w* pod hlav\w*)\b/) &&
            !has(/\b(?:var\w* motor|prehriv\w* se|cerven\w*|para zpod kapoty)\b/))
          return specific('Měření CO₂ může ukázat na průnik spalin do chlazení. Samotný výsledek neurčí těsnění pod hlavou; podle motoru se prověřuje i jiná cesta úniku, například chladič EGR. Endoskopie ukáže viditelné stopy, ne vždy přesnou příčinu.',
            'ubyva-chladici-kapalina','article-coolant-co2-endoscopy','Měření CO₂ a endoskopie válců');
        if (has(/\b(?:tlakuje|vytlacuje|vyteka)\b/) && has(/\b(?:vick\w* nadrzk\w*|expanz\w* nadrzk\w*)\b/) && has(/\b(?:chladic\w*|voda|kapalin\w*)\b/))
          return specific('Víčko horké nádobky neotvírejte. Kapalinu může vytlačovat netěsné víčko, závada chlazení nebo nadměrný tlak z jiné příčiny; z projevu samotného nelze určit těsnění pod hlavou. Pokud kapalina dál uniká nebo se objeví červená výstraha, bezpečně zastavte a dál nejeďte.',
            'ubyva-chladici-kapalina','article-expansion-tank-cap','Vytéká kapalina kolem víčka nádobky');
        if (has(/\b(?:cp4|vysokotlak\w* cerpadl\w*)\b/) && has(/\b(?:zadren\w*|zadrel\w*)\b/) && has(/\b(?:tdi|naft\w*)\b/))
          return specific('Při podezření na poškození vysokotlakého čerpadla se nejprve ověřuje dodávka paliva a skutečný tlak. Nález kovových částic může znamenat kontaminaci více částí soustavy. Pokud se potvrdí, vůz dál nestartujte.',
            'auto-ztraci-vykon','practice-rail-debris','Kontrola vysokotlakého čerpadla a kovových částic');
        if (has(/\bpalivov\w* filtr\w*\b/) && has(/\b(?:odvzdusn\w*|napln\w*)\b/) && has(/\b(?:tdi|common rail)\b/))
          return specific('Po výměně filtru se podle provedení nejprve naplní nízkotlaká část předepsaným postupem, u některých vozů i přes diagnostiku. Nepoužívejte opakované startování jako náhradu naplnění a vysokotlaké vedení neotvírejte.',
            'auto-ztraci-vykon','article-tdi-fuel-filter','Naplnění palivového okruhu před startem');
        if (has(/\b(?:side assist|asistent\w* vyparkov\w*|rear traffic alert|zadn\w* radar\w*)\b/) &&
            has(/\b(?:naraznik\w*|lak\w*|tukan\w*|nedostupn\w*)\b/))
          return specific('Na nedostupný Side Assist ani asistenta vyparkování se nespoléhejte. Po nárazu, výměně nebo lakování se prověří držák radaru a provedení opravy v jeho zóně. Potřeba kalibrace závisí na modelu a postupu výrobce.',
            'acc-front-assist-nedostupny','article-side-assist','Zadní radary: lak, nárazník a kalibrace');
        if (has(/\b(?:zatres\w*|skubn\w*|rana)\b/) && has(/\bpri vypn\w* motor\w*\b/))
          return specific('Výrazné zatřesení při vypnutí může souviset s uložením motoru, způsobem jeho doběhu nebo setrvačníkem. Samotný projev závadu dvouhmoty nedokazuje. Pokud se k vibracím přidají silné kovové rány, vypněte motor a dál nejeďte.',
            'dvouhmotovy-setrvacnik-priznaky','article-diagnosis','Ráz při vypnutí motoru: co prověřit');
        if (has(/\b(?:dvouhmot\w*|setrvacnik\w*)\b/) && has(/\b(?:spojk\w*|vydrzi|zivotnost\w*)\b/))
          return specific('Neplatí jeden interval ani povinná výměna spojky s každým setrvačníkem. U manuálu i DSG se rozsah určuje podle provedení, výsledku kontroly a stavu dalších dílů s ohledem na překryv práce.',
            'dvouhmotovy-setrvacnik-priznaky','article-decision','Kdy se spolu s dvouhmotou mění spojka');
      }
      const exhaustContext = /\b(?:auto|vuz|vozidlo|motor\w*|vyfuk\w*|vejfuk\w*|kapot\w*)\b/.test(normalized) ||
        /^(?:prdi|prda|poprdav\w*)$/.test(normalized);
      if (exhaustContext && (exhaustSlang.test(normalized) || /\b(?:rany|prskani) (?:nebo prskani )?z (?:vyfuk\w*|vejfuk\w*)\b/.test(normalized)) &&
          !has(/\b(?:neprdi|neprdelo|neprska|nestrili)\b/)) {
        if (has(/\bz (?:vyfuk\w*|vejfuk\w*)\b|\bdo (?:vyfuk\w*|vejfuk\w*)\b/))
          return specific('Rány nebo prskání z výfuku mohou souviset s nepravidelným spalováním, ale zvuk sám neprokazuje závadu zapalování. Dělá to po startu, při přidání, nebo při ubrání plynu? Pokud motor silně cuká a bliká kontrolka motoru, bezpečně zastavte a dál nejeďte.',
            'motor-po-startu-vynechava','article-misfire-catalyst','Prskání z výfuku a nepravidelný chod');
        if (has(/\b(?:pod kapotou|zpod kapoty)\b/))
          return specific('Syčení od motoru může souviset s netěsností. Napište, jestli je slyšet při přidání plynu a zda vůz ztrácí tah; zvuk sám neurčuje vadný díl.',
            'auto-ztraci-vykon','article-smoke-leak-test','Syčení od motoru a netěsnost sání');
        return {...answer('Co přesně dělá: prská z výfuku, syčí pod kapotou, nebo je uvnitř auta cítit zápach?'),noIntake:true,noTopicAI:true,
          clarification:{label:'Co se přesně děje?',choices:exhaustChoices}};
      }
      if (/^(?:syceni|syci|foukani) pod kapotou$/.test(normalized))
        return specific('Syčení od motoru může souviset s netěsností. Napište, jestli je slyšet při přidání plynu a zda vůz ztrácí tah; zvuk sám neurčuje vadný díl.',
          'auto-ztraci-vykon','article-smoke-leak-test','Syčení od motoru a netěsnost sání');
      const fanHasIndependentProblem = /\b(?:vybij\w*|vybil\w*|celou noc|studen\w* motoru|nevypina|neprestava|pojistk\w*|odpoj\w*|vynd\w*)\b/.test(normalized);
      const fanSubject = /\b(?:dpf|gpf|opf)\b/.test(normalized) && !fanHasIndependentProblem ? '' : fanWords(normalized);
      if (has(/\b(?:bez (?:servisni )?historie|neznam (?:servisni )?historii|chybi (?:servisni )?historie)\b/) &&
          has(/\b(?:servisni (?:plan|interval\w*)|plan udrzby|kdy (?:delat|udelat|resit) servis)\b/) &&
          !has(/\b(?:pred koupi|chci koupit|kupovat|kolik stoji|kontrolk\w*|hlasi|zavad\w*|[pbcu]\d\w*)\b/))
        return specific('Samotný nájezd k určení servisu nestačí. Připravte VIN, aktuální nájezd, údaje o olejovém servisu a inspekci z displeje a dostupné doklady. Podle nich servis ověří předepsanou údržbu a co je doložené.',
          'servisni-intervaly','servisni-intervaly','Servisní plán při neúplné historii');
      if (!fanHasIndependentProblem && has(/\b(?:z vydech\w*|do kabiny)\b/) && has(/\b(?:studeny|vlazny) vzduch\b/) &&
          has(/\b(?:netopi|topeni|v zime|pri topeni)\b/) && !has(/\b(?:jen na|klimatizac\w*|cenik|kolik|nefouka)\b/))
        return specific('Vzduch z výdechů proudí. Je studený na obou stranách i po zahřátí, nebo jen na jedné? Uveďte také, zda má vůz spalovací motor, hybridní pohon nebo elektrický pohon.',
          'auto-netopi-ventilator-fouka','article-action','Ventilátor fouká, ale vůz netopí');
      if (fanSubject === 'ambiguous' && !has(/\b(?:cenik|kolik (?:to )?stoji)\b/))
        return {...answer('Hučení slyšíte pod kapotou, nebo jde o větrák topení a klimatizace, který fouká uvnitř auta?'),noIntake:true,noTopicAI:true,
          clarification:{label:'Kde se větrák ozývá?',choices:fanLocationChoices}};
      const fanAfterRun = /\b(?:po (?:vypn\w*|zamcen\w*|zhasnut\w*|jizde)|dobeh\w*|u (?:zcela )?studen\w* motoru|na studen\w* motoru)\b/;
      const unplugFan = /\b(?:odpoj\w*|vynd\w*|vytahn\w*|vyjm\w*|bez pojistk\w*)\b/;
      if (fanSubject === 'cooling' && (fanAfterRun.test(normalized) || unplugFan.test(normalized) || has(/\b(?:bezi porad|vybij\w* bateri\w*|nevypina|neprestava)\b/)) &&
          !has(/\b(?:ventilator kabin\w*|ventilator topen\w*|cenik|kolik (?:to )?stoji)\b/)) {
        const persistent = has(/\b(?:bezi porad|porad bezi|bez prestan\w*|nevypina|neprestava|studen\w* motoru|vybij\w*|vybil\w*|az do vybit\w*|celou noc)\b/);
        return specific(unplugFan.test(normalized)
          ? 'Ventilátor neodpojujte a nevyndávejte jeho pojistku. S vyřazeným chlazením nejezděte ani do servisu. Ventilátor se může rozběhnout i po vypnutí zapalování; nesahejte k lopatkám. Domluvte odbornou kontrolu nebo asistenci.'
          : persistent
            ? 'Jestli ventilátor po odstavení nepřestává běžet a vybíjí baterii nebo běží naplno opakovaně u studeného motoru, nechte závadu prověřit. Samotný projev neurčuje vadný díl. Ventilátor neodpojujte a nesahejte k lopatkám; může se spustit i při vypnutém zapalování.'
            : 'Krátký doběh po vypnutí může být normální dochlazování. Samotný chod ventilátoru nedokazuje regeneraci DPF a neexistuje jeden časový limit pro všechny vozy. Pokud ventilátor nepřestává běžet nebo vybíjí baterii, nechte příčinu prověřit.',
          'motor-se-prehriva','article-cooling-fan-after-run','Ventilátor chladiče po vypnutí motoru');
      }
      if (fanSubject === 'cooling' && !has(/\b(?:cena|cenik|kolik (?:to )?stoji)\b/))
        return {...specific('Kdy ventilátor chladiče běží: jen krátce po vypnutí, nepřestává vůbec, nebo se rozběhne naplno už u studeného motoru?',
          'motor-se-prehriva','article-cooling-fan-after-run','Ventilátor chladiče (sahara)'),clarification:{label:'Kdy ventilátor běží?',choices:coolingFanChoices}};
      if (!has(/\b(?:cenik|kolik (?:to )?stoji|objedn\w*)\b/)) {
        if (has(/\b(?:pcv|odlucovac\w* oleje|odvetran\w* klikov\w*)\b/) && has(/\b(?:pisk\w*|kvili|gufer\w*)\b/))
          return specific('Odvětrání reguluje tlak v klikové skříni. Pískání ani netěsnost samy nepotvrzují vadné PCV. Servis ověří tlak v klikové skříni a místo netěsnosti podle provedení motoru. Víčko ani měrku neotvírejte za chodu jako zkoušku.',
            has(/\b(?:spotreb\w* oleje|bere olej|zere olej|odlucovac\w* oleje)\b/) ? 'odvetrani-klikove-skrine-pcv-tsi-tfsi' : 'motor-spotrebovava-olej',
            has(/\b(?:spotreb\w* oleje|bere olej|zere olej|odlucovac\w* oleje)\b/) ? 'article-pcv-measurement' : 'practice-pcv',
            'Odvětrání klikové skříně a měření tlaku');
        if (has(/\b(?:vyfuk\w*|vejfuk\w*|tlumic\w*)\b/) &&
            has(/\b(?:po (?:vymen\w*|oprav\w*|montaz\w*)|nov\w* (?:vyfuk\w*|vejfuk\w*|tlumic\w*)|od oprav\w*)\b/) &&
            has(/\b(?:dun\w*|vibru\w*|rezonu\w*|drnc\w*|huc\w*)\b/))
          return specific('Po výměně výfuku se kontrolují spoje, závěsy a odstup od karoserie. Poznamenejte si otáčky a zátěž, při kterých výfuk duní nebo vibruje. Zvuk sám neprokazuje ucpaný DPF.',
            'spaliny-v-kabine','article-exhaust-noise-after-repair','Výfuk duní nebo vibruje po výměně');
        if (has(/\b(?:klimatizac\w*|klima|chladiv\w*)\b/) &&
            ((has(/\bkompresor\w*\b/) && has(/\b(?:zadren\w*|zadrel\w*|spalil\w*)\b/)) || has(/\b(?:spon\w*|kovov\w* castic\w*)\b/)))
          return specific('Po zadření kompresoru mohou v okruhu zůstat kovové částice nebo znečištěný olej. Podle nálezu a postupu výrobce se rozhodne, co lze vyčistit a které díly je nutné vyměnit.',
            'klimatizace-prestava-chladit','article-ac-compressor-contamination','Klimatizace po zadření kompresoru');
        if (has(/\bnapravnic\w*\b/) && has(/\b(?:koroz\w*|rezav\w*|zrezl\w*|prorez\w*|praskl\w*)\b/))
          return specific('Povrchová rez a zeslabená nosná část nejsou totéž. Stav ověří servis na zvedáku; z popisu nelze předpovědět výsledek STK. Při prasklině nebo silném prorezavění v uchycení nejezděte.',
            'koroze-napravnice-a-ramen','article-povrch-a-pevnost','Koroze zadní nápravnice');
        if (has(/\b(?:klimatizac\w*|klima)\b/) && has(/\b(?:chladi (?:jen|pouze) (?:za jizdy|pri jizde)|v kolone (?:nechladi|fouka tepl\w*)|na semaforu fouka tepl\w*)\b/))
          return specific('Pokud klimatizace chladí za jízdy, ale ne při stání, nejdřív se ověřuje proudění přes kondenzátor, ventilátor a hodnoty chladicího okruhu. Projev sám nedokazuje závadu kompresoru ani regulačního ventilu.',
            'klimatizace-prestava-chladit','article-ac-only-cools-moving','Klimatizace v koloně nechladí');
        if (has(/\b(?:zhasl\w*|zcernal\w*|zhasnul|cern\w*)\b/) && has(/\b(?:pristrojov\w* stit\w*|virtual cockpit|digital cockpit)\b/) &&
            !has(/\b(?:nezhasl\w*|nezcernal\w*|jen hud|jen head up)\b/))
          return specific('Pokud nevidíte rychlost ani výstrahy, bezpečně zastavte a dál nejeďte. Na odstaveném voze odlište výpadek hlavních přístrojů od výpadku samotné projekce HUD.',
            'infotainment-nefunguje-spravne','article-hud-vs-instrument-cluster','Zhasl přístrojový štít: co udělat');
      }
      const requestedPrice = /\b(?:cen\w*|stoji|vyjde|objedn\w*|sazb\w*)\b/.test(normalized);
      if (!requestedPrice) {
        if (has(/\badblue\b/) && has(/\b(?:kolik (?:\w+ ){0,2}litr\w*|jake mnozstvi)\b/))
          return specific('Řiďte se minimálním a maximálním množstvím uvedeným ve výzvě nebo návodu vašeho vozu. Jedna dávka neplatí pro všechny modely. Pokud hlášení říká závada SCR, samotné dolití nemusí pomoci.','adblue-a-odpocet-do-zakazu-startu','adblue-refill','Kolik AdBlue dolít');
        if (has(/\badblue\b/) && has(/\b(?:uplne za jizdy|vycerp\w* za jizdy|dojde (?:mi )?za jizdy|dojde (?:uplne )?adblue)\b/))
          return specific('Odpočet AdBlue se týká dalšího startu. Po dosažení nuly samotný nedostatek kapaliny běžící motor automaticky nevypne, ale po vypnutí už vůz nemusí nastartovat. Řešte výzvu včas a pokyny k zastavení mají přednost.','adblue-a-odpocet-do-zakazu-startu','article-chapter-2','AdBlue: co znamená konec odpočtu');
        if (has(/\bkalibr\w*\b/) && (has(/\b(?:statick\w*|dynamick\w*)\b/) ||
            has(/\bgeometri\w*\b/) && has(/\b(?:radar\w*|kamer\w*|acc|adas|asisten\w*)\b/)))
          return specific('Potřebu kalibrace po geometrii určuje výbava a předepsaný postup pro daný vůz. Statická kalibrace probíhá v dílně s odpovídajícími pomůckami, dynamická při předepsané jízdě; některé systémy vyžadují oba kroky.','vymena-celniho-skla-a-kalibrace-kamery','article-calibration-after-alignment','Kalibrace po geometrii: statická a dynamická');
        if (has(/\bgeometri\w*\b/) && has(/\bpo (?:vymen\w*|oprav\w*)\b/) && has(/\b(?:tlumic\w*|cep\w*|pruzin\w*)\b/))
          return specific('Po opravě podvozku či řízení se potřeba měření určuje podle vyměněného dílu a postupu výrobce. Nejdřív zkontrolujeme pneumatiky a vůle. Křivý volant sám příčinu neurčí.','auto-tahne-ke-strane','article-alignment-after-repair','Geometrie po výměně tlumičů nebo čepů');
        if (has(/\b(?:co je|co znamena|jak funguje)\b/) && has(/\b(?:gvo|blokov\w* vyjimk\w*)\b/))
          return specific('GVO jsou evropská soutěžní pravidla mimo jiné pro servis vozidel. Pravidelná údržba mimo autorizovanou síť sama o sobě neruší tovární záruku. Dodržte předpis výrobce a uschovejte doklady. Záruční oprava nebo smluvní servisní balíček je jiná věc.','zaruka-mobilita-kulance','article-regular-maintenance-warranty','GVO: pravidelná údržba a záruka');
        if (has(/\b(?:rozdil|lze zamenit|muzu zamenit)\b/) && has(/\br134a\b/) && has(/\br1234yf\b/))
          return specific('R134a a R1234yf jsou různé druhy chladiva a nelze je zaměňovat. Správný druh i hmotnost náplně určuje štítek nebo dokumentace pro konkrétní vůz; některé vozy používají R744.','klimatizace-chladivo-r134a-r1234yf','article-now','Jak poznat správné chladivo');
        if (has(/\bklimatizac\w*\b/) && has(/\b(?:zjist\w*|hled\w*|detek\w*|test\w*|zkousk\w*)\b/) && has(/\b(?:unik\w*|netesn\w*|tesnost)\b/))
          return specific('Když chladivo po naplnění opět ubývá, hledá se příčina. Vakuová zkouška sama nemusí odhalit každý únik při provozu; vhodnou metodu detekce volíme podle vozidla a chladiva. Okruh sami neotvírejte.','klimatizace-chladivo-r134a-r1234yf','article-ac-smell-and-leaks','Jak se hledá únik chladiva');
        if ((has(/\b(?:seriz\w*|nastav\w*)\b/) && has(/\b(?:matrix|iq light|svetl\w*|svetel|xenon\w*)\b/)) &&
            (has(/\b(?:matrix|iq light)\b/) && has(/\b(?:odis|diagnostik\w*|regloskop\w*|seriz\w*)\b/) ||
             has(/\bpo vymen\w* (?:tlumic\w*|pruzin\w*)\b/)))
          return specific('Po výměně světlometu nebo zásahu do podvozku se nejdřív ověřuje správný postup pro danou výbavu. U některých systémů patří k měření světel i diagnostický seřizovací režim; obyčejné pootočení šroubu jej nenahradí.','svetlomety-sviti-nizko-nebo-oslnuji','article-matrix-headlight-setting','Jak se seřizují adaptivní světlomety');
        if (has(/\b(?:vodik\w* dekarboniz\w*|dekarboniz\w* vodik\w*|orechov\w* skorapk\w*|walnut blasting)\b/))
          return specific('Vodíková dekarbonizace nenahrazuje přímé odstranění potvrzených tvrdých úsad ze sacích ventilů. Nejdřív ověříme příčinu potíží. U vhodného motoru lze podle nálezu zvolit mechanické čištění, například granulátem s odsáváním.','karbonovani-motoru-tsi','article-hydrogen-versus-mechanical','Vodíková dekarbonizace a mechanické čištění sání');
        if (has(/\brozvod\w*\b/) && has(/\bvodni (?:pump\w*|cerpadl\w*)\b/) && !has(/\b(?:prehriv\w*|tece|unik\w*|protek\w*|p0016)\b/))
          return specific('Vodní čerpadlo se při výměně rozvodů nemění automaticky u každého motoru. Záleží na jeho pohonu, přístupu a předepsaném rozsahu práce. Nabídku určujeme podle kódu motoru nebo VIN.','kdy-menit-rozvody','article-section-4','Vodní čerpadlo a rozsah výměny rozvodů');
        if (has(/\bproc\b/) && has(/\b(?:elektromobil\w*|enyaq\w*|id [3457])\b/) && has(/\bbubnov\w* brzd\w*\b/))
          return specific('U řady vozů na platformě MEB jsou zadní bubny chráněné před nečistotami a s rekuperací se třecí brzdy při běžné jízdě používají méně. Bubny ale nejsou bezúdržbové; rozsah kontroly určuje servisní plán a stav vozu.','zadni-bubnove-brzdy-elektromobily-meb','article-observe','Proč má elektromobil vzadu bubnové brzdy');
        if (has(/\b(?:jak se kontroluje|jak zkontrolovat|jak zmerit|kontrola) stav\w* (?:vysokonapet\w*|trakcni\w*) bateri\w*\b/))
          return specific('Vizuální kontrola a načtení závad nejsou měřením využitelné kapacity trakční baterie. Rozsah diagnostiky je potřeba ověřit pro konkrétní vůz; vnitřní opravy trakčních baterií v J&S neprovádíme.','udrzba-elektromobilu-a-hybridu','article-ev-hybrid-service-scope','Co lze prověřit při údržbě elektromobilu');
        if (has(/\b(?:jak\w* servis potreb\w*|jak\w* udrzb\w* potreb\w*)\b/) &&
            has(/\b(?:elektromobil\w*|enyaq\w*|id [3457])\b/))
          return specific('U elektromobilu se podle plánu kontrolují brzdy, pneumatiky, podvozek a další části výbavy, i když vůz často brzdí rekuperací. Pošlete VIN a údaj o poslední prohlídce; rozsah ověříme pro konkrétní vůz.','udrzba-elektromobilu-a-hybridu','article-meb-service','Pravidelný servis Škoda Enyaq a Volkswagen ID.');
      }
      if (has(/\b(?:zlut\w*|oranzov\w*) (?:kontrolk\w* )?(?:volant\w*|posilovac\w*|rizen\w*)\b/) &&
          has(/\b(?:esp|po vymene bateri\w*|posilovac\w*)\b/) &&
          !has(/\b(?:zamek|zamcen\w*|nesviti|neblika|cerven\w*)\b/))
        return specific('U žluté výstrahy řízení je důležitý úplný text a chování volantu. Stav po výměně baterie může souviset s napájením nebo přizpůsobením, ale bez ověření nelze určit příčinu. Pokud jde volant výrazně ztuha nebo se vůz hůře ovládá, bezpečně zastavte a dál nejeďte.',
          'volant-za-jizdy-ztezkne','article-electric-steering','Žlutá výstraha posilovače řízení');
      if (has(/\b(?:g238|klapk\w* recirkulac\w*|snimac\w* kvalit\w* vzduch\w*)\b/) &&
          !has(/\b(?:citim\w* spaliny|z auta se kouri|blik\w* cerven\w*)\b/))
        return specific('Snímač kvality vzduchu a snímač vlhkosti nemusí být stejný díl. U zamlžování ověřujeme i klapku recirkulace a proudění vzduchu. Pokud nevidíte bezpečně, zastavte a dál nejeďte.',
          'opakovane-zamlzena-skla','article-climatronic-air-sensors','Climatronic: snímače a recirkulace');
      if (has(/\b(?:abs|esp)\b/) && has(/\b(?:huci (?:mi )?kolo|hucen\w* (?:od )?kol\w*|snimac\w* otacek kol\w*|magnetick\w* krouzk\w*)\b/) &&
          !has(/\b(?:brzd\w* spatne|cerven\w*|rozpal\w*|kour\w*)\b/))
        return specific('Hučení a chyba rychlosti kola mohou mít společnou, ale i různé příčiny. Kontrolujeme pneumatiku, ložisko, snímací kroužek i signál čidla. Pokud se zhoršilo brzdění nebo ovladatelnost, bezpečně zastavte a dál nejeďte.',
          'huceni-od-kola-za-jizdy','article-abs-bearing-encoder','Hučení kola a ABS: ložisko a snímací kroužek');
      if (has(/\b(?:odlucov\w* olej\w*|odvetrav\w* klikov\w* skrin\w*)\b/) && !has(/\b(?:podtlak|vick\w*)\b/) ||
          has(/\b(?:tsi|tfsi|ea888)\b/) && !has(/\bpcv\b/) && has(/\bpisk\w*\b/) && has(/\b(?:olej\w*|volnobeh\w*)\b/))
        return specific('Pískání na volnoběh nebo vyšší spotřeba oleje může souviset s odvětráním klikové skříně, ale samo to vadný odlučovač neprokazuje. Podtlak a místo případného úniku ověří servis.',
          'odvetrani-klikove-skrine-pcv-tsi-tfsi','article-detail-2','Odlučovač oleje a odvětrání klikové skříně');
      if (has(/\b(?:senzor\w*|snimac\w*|cidl\w*|egt)\b/) && has(/\b(?:teplot\w* (?:spalin\w*|vyfuk\w*)|egt)\b/) &&
          !has(/\b(?:nudzo\w*|nouz\w*|ztrac\w* vykon|zhasl\w*)\b/))
        return specific('Čidla teploty spalin mohou ovlivňovat regeneraci. Přesná poloha i reakce systému se liší podle motoru. Ověřte kód a měřené hodnoty; při závadě regeneraci nevynucujte.',
          'cisteni-vyfukovych-plynu','article-exhaust-temperature-sensors','Teplota spalin a regenerace DPF');
      // "Do motoru" can be a typo for "z motoru" or a report of mixing.
      // Route the short ambiguous statement only, after urgent warnings.
      const ambiguousOilLeak = /^(?:(?:unika|tece|vyteka|utika) (?:mi )?(?:motorovy )?olej|unik (?:motoroveho )?oleje|(?:motorovy )?olej (?:mi )?(?:unika|tece|vyteka|utika)) do motoru$/;
      if (ambiguousOilLeak.test(normalized)) {
        const option = (title, path, description) => ({title,href:guideHref(`../rady-pro-ridice/${path}`,selectedBrand),description});
        return {...answer('Co přesně pozorujete? Vyberte, co nejlépe odpovídá tomu, co se s olejem děje.',
          option('Hladina oleje stoupá', 'oleje/#article-rising-oil', 'Hladina na měrce nebo displeji roste, i když olej nedoléváte.'),
          option('Olej pod autem nebo na motoru zvenku', 'louze-pod-autem/', 'Vidíte kapky, louži nebo mastnou stopu.'),
          option('Hladina oleje klesá, ale pod autem není louže', 'motor-spotrebovava-olej/', 'Olej ubývá nebo ho musíte opakovaně dolévat.')
        ),noIntake:true,noTopicAI:true};
      }
      // Keep ambiguous coolant loss distinct from explicit overheating,
      // which already returned a safety response above.
      const ambiguousCoolantLeak = /^(?:(?:unika|tece|vyteka|utika|mizi|ubyva|ztraci se|se ztraci) (?:mi )?(?:chladici kapalina|chladici voda|voda)|unik (?:chladici kapaliny|chladici vody|vody)|(?:chladici kapalina|chladici voda|voda) (?:mi )?(?:unika|tece|vyteka|utika|mizi|ubyva|ztraci se|se ztraci)) do motoru$/;
      if (ambiguousCoolantLeak.test(normalized)) {
        const option = (title, path, description) => ({title,href:guideHref(`../rady-pro-ridice/${path}`,selectedBrand),description});
        return {...answer('Co přesně pozorujete? Vyberte, co nejlépe odpovídá tomu, co se s chladicí kapalinou děje.',
          option('Kapalina ubývá, ale pod autem není louže', 'ubyva-chladici-kapalina/#article-coolant-without-puddle', 'Hladina v nádržce opakovaně klesá.'),
          option('Vidím louži nebo stopy úniku', 'louze-pod-autem/', 'Pod autem jsou kapky nebo louže.'),
          option('V nádržce je vidět mastný povlak', 'ubyva-chladici-kapalina/#article-oil-film-in-coolant', 'V chladicí kapalině pozorujete mastný film.')
        ),noIntake:true,noTopicAI:true};
      }
      // Only a named oil symbol/warning and a lighting report, not oil
      // servicing or a different warning about the engine.
      const oilLamp = /\b(?:kontrolk\w* (?:motorov\w* )?olej\w*|olejov\w* kontrolk\w*|kontrolk\w* mazani|olejnick\w*|konvick\w*)\b/;
      const oilWord = /^(?:sviti|blika|rozsvitila|svitila|kontrolk\w*|olej\w*|mazani|motorov\w*|mi|na|palubce|displeji|se|konvick\w*|s|kapk\w*|je|zluta|oranzova|barvu|nevim|nepoznam|jakou)$/;
      if (oilLamp.test(normalized) && normalized.split(' ').every(word => oilWord.test(word))) {
        const colours = readColours(normalized.split(' '));
        if (!colours.length) return lubricationResults(['mazani'], [], selectedBrand, true);
        if (colours.every(c => c === 'amber')) {
          const result = lubricationResults(['mazani'], ['amber'], selectedBrand);
          if (result) return {...result, message:'Bezpečně zastavte a přečtěte přesné hlášení v návodu vozu. Žlutá olejnička může upozorňovat na hladinu oleje nebo závadu snímače. Při výstraze tlaku oleje nebo pokynu STOP vypněte motor a dál nejeďte.', oilLevel:true,noTopicAI:true};
        }
      }
    }
    const decodedVin = vinResponse(vinInput(original),selectedBrand);
    if (decodedVin) return decodedVin;
    if (czech && /^(?:(?:dobry den|prosim) )?(?:(?:potrebuji|potrebuju|chci|chtel bych|chtela bych) )?(?:zakladni )?diagnostik[au] odis(?: prosim)?$/.test(normalized))
      return {...answer('Řešíte konkrétní závadu, nebo chcete znát cenu základní diagnostiky ODIS? Pokud víte, co vůz dělá nebo hlásí, napište to.',diagnosticService,booking),
        clarification:{label:'Diagnostika ODIS',quiet:true,diagnosticId:'diagnostika-odis',choices:[['Cena základní diagnostiky ODIS','Cena základní diagnostiky ODIS',/^(?:kolik(?: (?:za ni|za to|za diagnostiku|to|me to))?(?: (?:zaplatim|stoji|vyjde|bude stat))?|za kolik|cena)$/]]}};
    if (language === 'en' && /^(?:the |my )?(?:tailgate|taylgate) falls (?:down|dwn)$/.test(normalized))
      return {...answer('Does the tailgate drop after opening, or does it stop and reverse while moving? Do not stand underneath if it will not stay up.',
        {title:'Electric tailgate: stops or will not stay open',href:guideHref('../rady-pro-ridice/elektricke-viko-kufru-zlobi/',selectedBrand),description:ui.guide}),noIntake:true,noTopicAI:true};
    if (language === 'de' && /^(?:(?:das|mein) )?(?:fenster|fenstr|seitenfenster) (?:geht|fahrt) nicht (?:mehr )?(?:runter|runtr|herunter)$/.test(normalized))
      return {...answer('Hören Sie den Fensterheber, oder reagiert die Scheibe gar nicht? Wenn sie klemmt oder schief läuft, betätigen Sie den Schalter nicht weiter.',
        {title:'Elektrischer Fensterheber',href:guideHref('../rady-pro-ridice/elektricke-okno-se-vraci-nebo-nejde-zavrit/#article-now',selectedBrand),description:ui.guide}),noIntake:true,noTopicAI:true};
    const scope = outsideServiceScope(normalized);
    // Match labelled controls separately so they never enter warning or colour rankings.
    const controlKey = value => fold(value).replace(/\ba c\b/g,'ac').replace(/\b(?:audi|cupra|terramar|a4|a8)\b/g,'').trim().replace(/\s+/g,' ');
    const keyLabel = controlKey(normalized);
    if (!scope && /^(?:ac(?: (?:max|eco|on|off))?|set rear|rear|sync|clima|tp|auto|max|off|start stop)$/.test(keyLabel) &&
        !/^(?:auto|off|max|start stop)$/.test(normalized)) {
      const {controls = []} = await loadCatalogue();
      const items = controls.filter(card =>
        (!selectedBrand || selectedBrand === card.brand) && brandLinks.has(card.brand) &&
        (!/\b(?:audi|a4|a8)\b/.test(normalized) || card.brand === 'audi') &&
        (!/\b(?:cupra|terramar)\b/.test(normalized) || card.brand === 'cupra') &&
        (!/\ba[48]\b/.test(normalized) || card.id.includes('-'+normalized.match(/\ba[48]\b/)[0]+'-')) &&
        controlKey(card.title.split(' – ')[0]) === keyLabel
      ).map(card => ({title:card.title,href:brandLinks.get(card.brand).href+'#'+encodeURIComponent(card.id),
        description:brandLinks.get(card.brand).name+' · '+card.signal,image:card.image}));
      if (items.length) return {noIntake:true,items,message:shopText('Ovládací znaky podle provedení vozu','Controls by vehicle version','Bedienzeichen je nach Ausführung')};
    }
    const dashboardLamp = !scope && await dashboardLampQuestion(normalized, selectedBrand);
    if (dashboardLamp) return dashboardLamp;
    const namedLamp = individualLamp(normalized, selectedBrand) || voltageWarning(normalized, selectedBrand);
    if (namedLamp) return namedLamp.result;
    const curated = !scope && curatedServiceQuestion(normalized, selectedBrand);
    if (curated) return curated.result;
    const roadSound = !scope && (startProblem(normalized, selectedBrand) || drivingProblem(normalized, selectedBrand) || jerkProblem(normalized, selectedBrand) || hornOrNoise(normalized, selectedBrand));
    if (roadSound) return roadSound.result;
    const trip = normalized.split(/\s+(?:a|a take|i)\s+/).map(part => tripVerification(part)).filter(Boolean);
    const tripItems = [...new Map(trip.flatMap(result => result.items).map(item=>[item.href,item])).values()];
    const verification = !scope && (tripItems.length > 1
      ? {...answer(trip.map(result=>result.message).join(' '),...tripItems),noIntake:true,noTopicAI:true}
      : tripVerification(normalized));
    if (verification) return verification;
    if (czech && /^(?:cena|kolik (?:to )?stoji) (?:stk|technicka|technicke(?: kontroly)?)$/.test(normalized))
      return {...answer('V ceníku jsou zvlášť kontrola před STK a zajištění STK včetně poplatků za samotnou prohlídku a emise.',
        rate('stk-kontrola','Kontrola před STK'),rate('stk-vyrizeni','Zajištění STK')),noIntake:true,noTopicAI:true};
    if (czech && /^(?:cena|kolik (?:to )?stoji)$/.test(normalized))
      return {...answer('Jakou službu chcete nacenit? Otevřete celý ceník nebo napište název služby.',
        serviceLink('cenik')),noIntake:true,noTopicAI:true};
    const idName = czech && !scope && volkswagenId.exec(normalized.replace(/^(?:(?:chci )?servis(?: pro)?|servisujete|opravujete|delate|mam) /,''));
    if (idName) {
      const service = volkswagenIdService(idName[1]);
      return normalized==='id'
        ? {...answer('Myslíte elektromobil Volkswagen ID., nebo hledáte identifikační číslo vozu (VIN)?',service,...(vinGuide ? [fromAnchor(vinGuide, selectedBrand)] : [])),noIntake:true}
        : {...answer('Provádíme údržbu a diagnostiku podle provedení vozu. Opravy trakčních baterií ani zásahy do vysokonapěťových dílů neprovádíme. Jakou práci potřebujete?',service),noIntake:true};
    }
    if (czech && !scope) {
      const guide = (slug,title) => ({title,href:guideHref('../rady-pro-ridice/'+slug+'/',selectedBrand),description:ui.guide});
      const plain = (message,item) => ({...answer(message,item),noIntake:true,noTopicAI:true});
      if (/\b(?:oranzov\w* motor|zlut\w* motor)\b/.test(normalized) && /\b(?:sviti|rozsvit\w*)\b/.test(normalized) && !/\b(?:nesviti|neblika|neni|bez)\b/.test(normalized))
        return plain('Svítí kontrolka motoru trvale, nebo bliká? Škube vůz nebo ztrácí výkon? Pokud ano, bezpečně zastavte a nepokračujte. Pokud kontrolka svítí trvale a vůz se chová normálně, řiďte se návodem a domluvte diagnostiku.',
          guide('sviti-nebo-blika-kontrolka-motoru','Kontrolka motoru: co znamená svícení a blikání'));
      if (/\bklimatizac\w*\b/.test(normalized) && /\b(?:nechlad\w*|fouka tepl\w*)\b/.test(normalized) && /\b(?:pri stani|na volnobeh|na miste)\b/.test(normalized))
        return plain('Fouká při stání teplejší vzduch, ale za jízdy klimatizace znovu chladí? Napište, jestli se mění i síla proudění. Samotný příznak neurčuje vadný díl; v servisu ověříme funkci systému.',
          guide('klimatizace-prestava-chladit','Klimatizace přestává chladit'));
      if (/^(?:neco|neco mi|v aute neco) bouch\w*$/.test(normalized))
        return {...plain('Kdy to bouchá: na nerovnostech, při zatáčení, při brzdění, nebo i na místě?',
          guide('klepani-napravy-na-nerovnostech','Klepání a bouchání od nápravy')),
          clarification:{label:'Bouchání',quiet:true,choices:[['Na nerovnostech','Klepe na nerovnostech',/^(?:jen(?:om)? )?(?:kdyz (?:prejedu|prejizdim|najedu na) (?:diru|vymol)|na nerovnostech|pres diry)$/]]}};
      if (/\b(?:zlut\w* volant|zlut\w* (?:kontrolk\w*|symbol) rizeni)\b/.test(normalized) && !/\b(?:nesviti|neblika|neni|bez)\b/.test(normalized))
        return plain('Žlutý symbol volantu může upozorňovat na řízení nebo posilovač. Opište přesné hlášení a napište, zda volant ztěžkl. Význam ověřte v návodu konkrétního vozu. Pokud se řízení zhoršilo nebo svítí červená výstraha, bezpečně zastavte a nepokračujte.',
          guide('volant-za-jizdy-ztezkne','Výstrahy řízení a posilovače'));
      if (/\bdlouho (?:mi )?toc\w*\b/.test(normalized) && /\b(?:nez chytne|nez nastartuje|nez naskoci)\b/.test(normalized))
        return plain('Jestli startér točí, ale motor naskočí až po delší době, napište, zda se to děje jen za studena nebo i po zahřátí a co hlásí displej. Samotný příznak neurčuje vadný díl.',
          guide('auto-nestartuje','Motor točí, ale špatně startuje'));
      if (/\b(?:pisk\w*|pyk\w*)\b/.test(normalized) && /\b(?:zmizi|ztichne|prestane)\b/.test(normalized) && /\b(?:slap\w* na brzdu|pri brzdeni)\b/.test(normalized))
        return plain('Pískání za jízdy, které utichne při brzdění, může jít od kola nebo brzdy. Ozývá se z jednoho kola? Samotný zvuk nestačí k určení příčiny. Pokud se změnil účinek brzd, kolo je horké nebo se objeví zápach spáleniny, bezpečně zastavte a dál nejeďte.',
          guide('brzdy-hluci-nebo-vibruji','Brzdy hlučí nebo vibrují'));
      if (/\bdpf\b/.test(normalized) && /\badblue\b/.test(normalized) && /\b(?:to same|stejn\w*|rozdil|lisi)\b/.test(normalized))
        return plain('DPF a AdBlue nejsou totéž. DPF je filtr pevných částic, který zachytává saze. AdBlue je kapalina pro systém SCR, který snižuje oxidy dusíku. Doplňování AdBlue neřeší závadu DPF. Pokud máte výstrahu, opište přesné hlášení.',
          guide('adblue-a-odpocet-do-zakazu-startu','Výstrahy AdBlue a SCR'));
      if (normalized === 'klimatizace chladi jen na jedne strane')
        return plain('Když klimatizace chladí jen na jedné straně, nastavte na obou stranách stejnou teplotu a porovnejte vzduch z výdechů. Pokud rozdíl zůstává, může souviset třeba s regulací teploty; správnou příčinu určí až kontrola.',
          guide('klimatizace-prestava-chladit','Jak popsat závadu klimatizace'));
    }
    const clarification = !scope && (electricWindowIntent(normalized, selectedBrand) || rubbingIntent(normalized, selectedBrand) || colloquialIntent(normalized, selectedBrand) || clarifySymptom(normalized));
    if (clarification) return clarification;
    if (czech && !scope && normalized === 'klimatizace je zapnuta ale fouka teply vzduch')
      return {...answer('Nechladí hned od zapnutí, nebo až po delší jízdě? Zkuste si všimnout, zda zároveň slábne proud vzduchu. Podle těchto dvou příznaků se lépe hledá příčina.',
        {title:'Klimatizace přestává chladit',href:guideHref('../rady-pro-ridice/klimatizace-prestava-chladit/',selectedBrand),description:ui.guide}),noIntake:true,noTopicAI:true};
    if (czech && !scope && normalized === 'jde o topeni ne o klimatizaci')
      return {...answer('Hřeje vzduch, i když je teplota nastavená na minimum, nebo naopak auto netopí, když má? Jsou na tom obě strany stejně?'),noIntake:true,noTopicAI:true};
    if (czech && !scope && /\b(?:klep\w*|boucha\w*|mlati\w*|tluce)\b/.test(normalized) && /\b(?:na kostkach|na dlazbe|(?:pri prejezdu|na|pres) nerovnost\w*|pres dir[uy]|pri prejezdu (?:diry|vymolu))\b/.test(normalized) &&
        !/\b(?:motor\w*|vyfuk\w*|dvere|dveri|v kufru|brzdy selhaly)\b/.test(normalized))
      return {...answer(/\b(?:zleva|zprava|vlevo|vpravo|z obou stran)\b/.test(normalized)
        ? 'Tohle upřesnění patří ke klepání na nerovnostech. Je zvuk spíš vpředu, nebo vzadu? Samotný zvuk nestačí k určení vadného dílu. Pokud se zároveň změnilo řízení či brzdění, bezpečně zastavte a nepokračujte.'
        : 'Ozývá se klepnutí od jednoho kola, nebo z obou stran? Může jít o čep nebo jinou část nápravy; samotný zvuk příčinu nepotvrdí. Pokud se zároveň změnilo řízení či brzdění, bezpečně zastavte a nepokračujte.',
        {title:'Klepání od nápravy na nerovnostech',href:guideHref('../rady-pro-ridice/klepani-napravy-na-nerovnostech/#article-now',selectedBrand),description:ui.guide}),
        noIntake:true,noTopicAI:true,clarification:{label:'Klepání na nerovnostech',quiet:true,knockRoad:true,
          choices:[['Zleva','Klepe na nerovnostech zleva'],['Zprava','Klepe na nerovnostech zprava']]}};
    if (czech && !scope && /\bmlhov\w*\b/.test(normalized) && /\b(?:nesviti|nejde|nefungu\w*|zarovk\w*)\b/.test(normalized))
      return {...answer('Jde o přední mlhovku, nebo zadní mlhové světlo? Ověřte v návodu, zda má v dané poloze spínače svítit právě tato strana. Nesvítící mlhovka není totéž jako závada potkávacího světla.'),noIntake:true,noTopicAI:true};
    if (czech && !scope && /\bspojk\w*\b/.test(normalized) && /\b(?:prokluz\w*|klouze|klouzat)\b/.test(normalized)) {
      const manual = /\bmanual\w*\b/.test(normalized) && !/\b(?:dsg|s tronic)\b/.test(normalized);
      return {...answer(manual
        ? 'U manuálu může růst otáček bez odpovídajícího zrychlení znamenat prokluz spojky. Nezkoušejte to plným plynem. Pokud vůz nepřenáší výkon spolehlivě, bezpečně zastavte a nepokračujte.'
        : 'Stoupají při zrychlení otáčky, ale vůz nezrychluje úměrně? To odpovídá prokluzu spojky. Napište, zda máte manuální převodovku nebo DSG. Pokud vůz nepřenáší výkon spolehlivě, bezpečně zastavte a nepokračujte.',
        manual ? {title:'Prokluz spojky a hluk při sešlápnutí pedálu',href:guideHref('../rady-pro-ridice/spojkovy-pedal-se-nevraci/#article-clutch-slip-noise',selectedBrand),description:ui.guide} : diagnosticService),noIntake:true,noTopicAI:true,drivingAdvice:true};
    }
    const audited = !scope && auditIntents(normalized, selectedBrand);
    if (audited) return audited;
    if (czech) {
      // Prefer explicit roadside scenarios to generic DSG, oil or price suggestions.
      if (!scope) {
        const topic = roadsideTopics(normalized, selectedBrand);
        if (topic) return topic;
      }
      const urgent = driverQuestion(normalized, selectedBrand);
      if (urgent) return urgent;
      if (!scope) {
        const quick = quickPageIntent(normalized);
        if (quick) return quick;
      }
      if (/^(?:sviti|blika) (?:mi )?(?:zlute )?(?:kure|motorcek|moturek)(?: (?:na|u) motoru)?$/.test(withoutVehicle(normalized))) {
        return {...answer('Myslíte žlutou kontrolku ve tvaru motoru? Napište, zda svítí trvale nebo bliká, a co přesně hlásí displej.', diagnosticService,
          {title:'Svítí nebo bliká kontrolka motoru',href:guideHref('../rady-pro-ridice/sviti-nebo-blika-kontrolka-motoru/', selectedBrand),description:ui.guide}),
          intake:{label:'Kontrolka motoru', choices:[['Svítí trvale','Svítí kontrolka motoru',/^(?:sviti|trvale|sviti trvale)$/],['Bliká','Bliká kontrolka motoru',/^blika$/]]}};
      }
      if (/^(?:(?:chci|prosim o|potrebuji) )?(?:kalkulac[ei]|naceneni|nacenit|cenovou nabidku)$/.test(base)) {
        return answer('Co chcete nacenit? Pro konkrétní nabídku pošlete kanceláři VIN, aktuální nájezd a požadované práce.', booking, serviceLink('cenik'));
      }
    }
    const codes = codeResults(normalized, selectedBrand, original);
    if (codes) {
      // Keep explicit, urgent warning messages ahead of a code explanation.
      const warning = normalized.replace(dtcPattern, ' ').replace(numericDtc, ' ').trim().replace(/ +/g, ' ');
      if (!containsPhrase(warning, 'stop') && (readColours(warning.split(' ')).length ||
          /\b(tlak oleje|mazani|olejnicka|oil pressure|oldruck|pozar|fire|brand|nehoda|accident|unfall)\b/.test(warning))) {
        const urgent = await match(warning, selectedBrand);
        if (urgent.items.length) return urgent;
      }
      if (scope) return scope;
      return czech ? codeQuestion(normalized, codes) : codes;
    }
    const observed = ordinaryIndicator(normalized, selectedBrand);
    if (observed) return observed;

    const symptom = reportedWorkshopSymptom(normalized, selectedBrand);
    if (symptom) return symptom;
    const vehicleAge = !scope && serviceVehicleAge(normalized);
    if (vehicleAge) return vehicleAge;
    const commercial = await commercialQuestion(normalized, scope, original);
    if (commercial) return commercial;
    const practice = !scope && await practiceAnswer(normalized, selectedBrand);
    if (practice) return practice;
    const vapour = coldExhaustVapour(normalized);
    if (vapour) return vapour;
    const visit = workshopVisit(normalized);
    if (visit) return visit;
    const coolantRequest = coolantColourQuestion(normalized, selectedBrand);
    if (coolantRequest) return coolantRequest;
    if (!czech) {
      const intent = await foreignDriverIntent(normalized, selectedBrand);
      if (intent) return intent;
    }
    const quoteDetail = await workshopQuote(normalized, selectedBrand);
    if (quoteDetail) return quoteDetail;
    const workshopAnswer = await czechWorkshopPhrases(normalized, selectedBrand);
    if (workshopAnswer) return workshopAnswer;
    const everyday = czechGuideIntent(normalized, selectedBrand);
    if (everyday) return everyday;
    const life = longLife(normalized, selectedBrand);
    if (life) return life;
    if (czech) {
      const suggested = await shortTopic(base, selectedBrand);
      if (suggested?.items.length) return suggested;
    }
    if (czech && /^(?:sviti |blika )?(?:zluta|oranzova) olejnicka$/.test(normalized)) {
      const result = lubricationResults(['mazani'], ['amber'], selectedBrand);
      if (result) return {...result, message:'Jakmile to bude bezpečné, zastavte a ověřte přesné hlášení v návodu vozu. Žlutá olejnička může upozorňovat na hladinu oleje nebo závadu snímače.'};
    }
    if (czech && /\bcerven\w*\b/.test(normalized) && /\b(kontrolk\w*|vystrah\w*)\b/.test(normalized) &&
        normalized.split(' ').every(word => /^(cerven\w*|kontrolk\w*|vystrah\w*|sviti|blika|mi|a|cena|diagnostiky|jet|dal|muzu|mohu|co|mam|delat)$/.test(word))) {
      return answer('Jaký symbol svítí a co přesně píše displej? Při pokynu k zastavení bezpečně zastavte a dál nejeďte.', fromAnchor(stopHelp, selectedBrand), diagnosticService);
    }
    if (czech && !readColours(normalized.split(' ')).length) {
      const direct = serviceQuestion(normalized, selectedBrand) || await priceQuestion(normalized, original);
      if (direct?.intake?.tyres && direct.items[0]?.href.startsWith('../cenik/#polozka-')) {
        const id = direct.items[0].href.split('#')[1];
        const price = await publishedPrice(id).catch(() => null);
        const lead = price ? 'Cena za ' + price.unit + ' je ' + price.value + ' ' + local.vat + '.' :
          'Částku se nepodařilo načíst. Otevřete odkaz na příslušnou položku ceníku.';
        return {...direct, message:lead + ' ' + direct.message};
      }
      if (direct) return direct;
    }
    const result = await match(normalized, selectedBrand);
    // With no applicable rate, ask for the missing details instead of
    // presenting an article found only by a loosely related repair term.
    if (czech && !quantityQuestion.test(normalized) && costWords.test(normalized) &&
        /\b(vymen\w*|oprav\w*|repas\w*|montaz\w*|demontaz\w*)\b/.test(normalized) &&
        !readColours(normalized.split(' ')).length && !result.items[0]?.href.startsWith('../cenik/#') &&
        !result.items[0]?.quote && !/\b(nehod\w*|pozar\w*|poruch\w*|kontrolk\w*)\b/.test(normalized)) {
      return quote('Pro tuto práci nemám jednoznačnou cenu.', serviceLink('cenik'));
    }
    // Prefer text from dedicated pages to a loose substring in a warning
    // card, without displacing a recognised fault, price or service.
    const weak = result.items[0]?.score <= 50 && !result.items[0].service && !result.items[0].section;
    if (weak && normalized.length >= 4 && !normalized.includes(' ') && !costWords.test(normalized)) {
      const pages = await siteResults(normalized, selectedBrand);
      if (pages.length) return {items:pages, message:local.related};
    }
    if (result.items.length || result.message !== ui.zero) return result;
    const corrected = normalized.split(' ').map(word => (Object.hasOwn(local.reword || {}, word) ? local.reword[word] : correct(word))).join(' ');
    const retry = corrected === normalized ? result : await match(corrected, selectedBrand);
    if (retry.items.length || retry.message !== ui.zero) return retry;
    const pages = await siteResults(normalized, selectedBrand);
    if (pages.length) return {items:pages, message:local.related};
    const items = relatedResults(normalized, (await loadCatalogue()).advice, selectedBrand);
    return items.length ? {items, message:local.related} : result;
  }

  async function match(query, selectedBrand) {
    const words = query.split(' ');
    if (query === 'vin' && vinGuide) return {items:[fromAnchor(vinGuide, selectedBrand)]};
    // "Modře zakouří" describes exhaust smoke, not the colour of a warning light.
    // A "can I drive on?" question keeps the older path, which answers the driving question first.
    const smokeColour = /\b(?:kour\w*|zakour\w*|dym\w*|zadym\w*|smoke|rauch)\b/.test(query) &&
      !/\b(?:mu[sz]u|mohu|smim|da se)(?: s tim| jeste| dal| bezpecne)* (?:jet|dojet|pokracovat)\b/.test(query);
    const requestedColours = readColours(words).filter(colour => !smokeColour || !['blue','white','grey'].includes(colour));
    // A red latch marker on a rear seat is not a dashboard warning.
    if (language === 'cs' &&
        /\b(?:zadn\w* (?:op[e]?radl\w*|sedadl\w*)|op[e]?radl\w* zadn\w*)\b/.test(query) &&
        /\b(?:cerven\w*|sklop\w*|priskrip\w*)\b/.test(query) &&
        !/\b(?:kontrolk\w*|displej\w*|palub\w*|vystrah\w*|stop|airbag\w*|brzd\w*|motor\w*)\b/.test(query)) {
      return {items:[{title:'Zajištění zadního opěradla a bezpečnostní pásy',
        href:guideHref('../rady-pro-ridice/nalozeni-auta-a-stresni-box/#article-naklad-v-kufru', selectedBrand),description:ui.guide}]};
    }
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
    const oil = lubricationResults(oilTerms, requestedColours, selectedBrand,
      oilTerms.some(word => /^(?:sviti|blika|rozsvitil[ao]|rozblikal[ao]|flashing|blinking|leuchtet|blinkt)$/.test(word)));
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
      if (!matchesGuideModel(article.slug, query, selectedBrand)) continue;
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
    let emptyStatus = requestedColours.length ? (ui.no_colour_match ?? ui.zero) : ui.zero;
    // An unmatched red warning still gets the stop instruction, not only a request for more detail.
    if (!ranked.length && requestedColours.includes('red') && /\b(?:kontrolk\w*|vystrah\w*|symbol\w*|sviti|blika|rozsvitil\w*|light\w*|warning\w*|lamp\w*|leucht\w*|warn\w*|kontrollleucht\w*)\b/.test(query) &&
        !/\b(?:ne(?:sviti|blika|rozsvitil\w*)|neni|zadn\w*|bez|not|no|kein\w*|nicht)(?: \w+){0,2} (?:cerven\w*|red|rot\w*)\b/.test(query))
      emptyStatus = {cs:'Červená výstraha má přednost. Bezpečně zastavte a dokud její význam neznáte, dál nejeďte. Až budete v bezpečí, popište symbol červené kontrolky a opište přesné hlášení z displeje.',
        en:'A red warning comes first. Stop safely and do not drive on until you know what it means. Once you are safe, describe the red symbol and copy the exact message from the display.',
        de:'Eine rote Warnung hat Vorrang. Halten Sie sicher an und fahren Sie nicht weiter, solange Sie ihre Bedeutung nicht kennen. Beschreiben Sie in Sicherheit das rote Symbol und notieren Sie die genaue Meldung im Display.'}[language] || emptyStatus;
    if (czech && !ranked.length && requestedColours.every(colour => colour === 'amber') && /\b(?:filtr\w* (?:pevnych castic|saz\w*)|kontrolk\w* (?:filtr\w*|dpf|gpf|opf)|dpf|gpf|opf)\b/.test(query) &&
        !/\b(?:vzduch\w*|kabin\w*|pyl\w*|olej\w*|palivov\w*|cerven\w*|stop|kour\w*|prehr\w*|nepravideln\w*|vynechav\w*|cuka|nouzov\w*|zhav\w*)\b/.test(query))
      return {items:[{href:guideHref('../rady-pro-ridice/cisteni-vyfukovych-plynu/', selectedBrand), title:'Systém čištění výfukových plynů (DPF, GPF, SCR/AdBlue)', description:ui.guide}],
        message:'Filtr čistěte jízdou jen tehdy, když svítí samostatně žlutá kontrolka filtru, nesvítí žádná jiná výstraha a motor běží normálně. Postup se liší podle značky a motoru, najdete ho v odkazu. Při kouři, přehřátí, nepravidelném chodu motoru nebo další výstraze jízdou nečistěte, bezpečně zastavte a zavolejte pomoc.'};
    if (czech && requestedColours.length === 1 && requestedColours[0] === 'amber' && !ranked.length && /\bzlut\w*\b/.test(query))
      emptyStatus = 'Pokud jedete, nejprve bezpečně zastavte. Až na bezpečném místě popište symbol žluté kontrolky, zda svítí nebo bliká, a opište přesné hlášení z displeje.';
    let message = ranked[0]?.service && ranked.length > 1 ? local.services.choose : '';
    if (ranked[0]?.section && ranked.length > 1) message = local.choose;
    if (ranked[0]?.quote) message = help.quote;
    if (ranked[0]?.href.startsWith('../cenik/#cenik-')) message = help.variants;
    if (czech && ranked[0]?.href.includes('/vymena-celniho-skla-a-kalibrace-kamery/') && adjustment.test(query) && /\bpo vymene (?:celniho )?skla\b/.test(query)) {
      message = 'Po výměně čelního skla ověříme podle VIN a výbavy vozu, zda je potřeba kalibrace přední kamery. Pokud se zobrazuje výstraha, připojte její přesné znění.';
    }
    if (czech && ranked[0]?.href === '../cenik/#cenik-klimatizace') message = 'Cena závisí na typu chladiva. K ceně servisu připočítáme skutečně doplněné množství. Vyberte chladivo podle štítku vozu nebo nám pro nabídku pošlete VIN.';
    if (czech && ranked[0]?.href === '../cenik/#polozka-diagnostika-odis') message = 'Níže je cena základní diagnostiky ODIS. Případná další měření nebo demontáž s vámi domluvíme zvlášť.';
    if (ranked[0]?.href === '../cenik/#polozka-kalibrace-asistent' && help.scope) message = help.scope;
    return {items:ranked, message:ranked.length ? message : emptyStatus};
  }

  async function search(query, selectedBrand, requestedRevision, submittedVin = '') {
    setStatus(ui.loading);
    try {
      const {items,message,registryVin,emergency,directory} = await lookup(query, selectedBrand, input.value);
      if (revision !== requestedRevision) return;
      if (directory) {
        results.replaceChildren(directoryRow(directory));
        results.hidden = false;
        setStatus('');
        showDirectoryMessage(status,message);
        return;
      }
      const shown = items.slice(0,10).map(item => {
        const secondaryVinLink = !!registryVin && (item.href === 'https://dataovozidlech.cz/vyhledavani' || item.href.includes('/identifikace-vozu-vin/'));
        const title = secondaryVinLink && item.href.startsWith('https://dataovozidlech.cz/') ? 'Otevřít registr vozidel ČR' : item.title;
        const row = resultLink(item.href,title,item.description,item.image);
        if (secondaryVinLink) {
          row.dataset.vinSupport='true';
          Object.assign(row.style,{border:'1px solid #67676c',borderRadius:'8px',marginBlock:'8px'});
          Object.assign(row.querySelector('a').style,{boxSizing:'border-box',minHeight:'48px',padding:'8px 12px'});
        }
        return row;
      });
      results.replaceChildren(...shown);
      const verifyNow = !!registryVin && submittedVin === registryVin;
      const primaryReady = !!registryVin && presentedVin === registryVin && !!submitButton;
      const isCurrent = ()=>revision===requestedRevision && vinInput(input.value)?.vin===registryVin;
      const verify = verifyNow || !primaryReady ? registryControl(registryVin,results,isCurrent,verifyNow) : undefined;
      results.hidden = !shown.length && !verifyNow;
      setStatus(verifyNow ? '' : (message || ui.count.replace('{shown}', String(shown.length)).replace('{total}', String(items.length))),
        !shown.length && !verifyNow && message !== ui.more_detail, emergency);
      if (verifyNow && verify) await verify();
    } catch {
      if (revision === requestedRevision) setStatus(ui.error);
    }
  }

  // Only a closed set of short answers can continue the last topic. A full
  // question always goes through lookup on its own, including all warnings.
  const knockSide = /^(?:(?:spis |hlavne |asi |jen )?(?:(?:z|ze) ?lev[ae]|zleva|(?:z|ze) ?prav[ae]|zprava|vlevo|vpravo)(?: (?:vpredu|vzadu))?|(?:vpredu|vzadu)(?: (?:vlevo|vpravo|zleva|zprava))?|z obou stran)$/;

  function nextTopic(q, {items, message = '', drivingAdvice, intake, scopeOnly, mixedScope, noIntake, oilQuestion, oilLevel, clarification}) {
    if (clarification) return clarification;
    if (drivingAdvice && items[0]?.href.includes('/cervena-vystraha-tlaku-oleje/')) return {label:'Červená olejnička',oilRed:true,quiet:true};
    if (oilLevel) return {label:'Žlutá olejnička',oilLevel:true,quiet:true};
    if (czech && !scopeOnly && /\bklimatizac\w*\b/.test(q) && /\b(?:fouka tepl\w*|nechlad\w*)\b/.test(q) && !drivingAdvice)
      return {label:'Klimatizace',quiet:true,choices:[['Chladí jen na jedné straně','Klimatizace chladí jen na jedné straně',/^(?:na (?:strane (?:ridice|spolujezdce)|jedne strane)|u (?:ridice|spolujezdce))$/], ['Nechladí při stání','Klimatizace nechladí při stání',/^(?:jen(?:om)? |pouze )?(?:pri stani|na volnobeh|na miste)$/]]};
    if (scopeOnly) return {label:'Značka vozu', scopeOnly, mixedScope};
    if (czech && items[0]?.href.includes('/auto-nestartuje/') &&
        /\b(?:nestartuj\w*|cvak\w*|nenaskoc\w*|nechytn\w*)\b/.test(q)) return {label:'Auto nestartuje',noStart:true,startClick:/\bcvak\w*\b/.test(q),quiet:true};
    if (noIntake) return;
    const target = items[0]?.href || '';
    const matches = value => target.includes(value);
    if (oilQuestion) return {
      label:'Kontrolka oleje', oilQuestion:true, choices:[
        ['Červená', 'Svítí červená olejnička', /^(?:(?:sviti|blika|je) )?cerven[aye](?: sviti| blika)?$/],
        ['Žlutá nebo oranžová', 'Svítí žlutá olejnička', /^(?:(?:sviti|blika|je) )?(?:zlut|oranzov)[aye](?: sviti| blika)?$/]
      ]
    };
    // Never put a commercial prompt ahead of an urgent message.
    if (!target || (!drivingAdvice && /zastavte|opusťte|nevyjíždějte|nepokračujte|nestartujte/i.test(message)) ||
        readColours(q.split(' ')).length || /\b(stop|hor[ií]|nehoda)\b/.test(q)) return;

    if (intake) return intake;
    const codes = faultCodes(q);
    const code = codes.length === 1 ? codes[0] : '';
    const faultDetails = ['Přesné hlášení a řídicí jednotka', 'Kdy se závada projevuje', 'Dosavadní opravy'];
    if (codes.length) {
      const known = codeEntries.get(code);
      const area = known?.dataset.area;
      const relevant = {
        power:'Kdy klesá výkon a při jakém zatížení',
        fuel:'Potíže při startu nebo zrychlování',
        misfire:'Studený či zahřátý motor a případné cukání',
        cylinder:'Označení motoru a potíže po startu',
        filter:'Další kontrolky a případné omezení výkonu',
        exhaust:'Další uložené závady motoru',
        network:'Název a adresa jednotky, ve které se kód uložil',
        voltage:'Stav baterie a okolnosti startu',
        cooling:'Teplota motoru a přesný text výstrahy',
        gearbox:'Označení převodovky, číslo symptomu a potíže při řazení',
        tyre:'Naměřené tlaky a případná výměna kol',
        awd:'Zda se potíže objevují v zatáčce nebo při přímé jízdě',
        scr:'Přesné hlášení AdBlue, zbývající kilometry a poslední doplnění',
        clutch:'Označení převodovky, číslo symptomu a potíže při řazení',
        dq250:'Zda po startu zabraly polohy D a R',
        selector:'Zda vůz potvrdil polohu P',
        radar:'Počasí a četnost výpadků ACC',
        alignment:'Číslo symptomu a předchozí zásahy do přední části vozu',
        camera:'Číslo symptomu a předchozí výměna skla, kamery nebo držáku'
      }[area];
      if (relevant) faultDetails.push(relevant);
      const topic = {codeTopic:true, code:known ? code : '', label:known ? code : 'Výpis závad',
        request:'diagnostiku vozu' + (known ? ' s kódem ' + code : ''),
        fields:faultDetails, note:'Přiložte celý výpis z diagnostiky.'};
      if (drivingAdvice) return {...topic, quiet:true};
      if (codes.length > 1) {
        const verified = codes.slice(0, 4).filter(id => codeEntries.has(id));
        if (verified.length) topic.request += (verified.length === 1 ? ' s kódem ' : ' s kódy ') + verified.join(', ');
        return {...topic, choices:verified.map(id => [id, id]),
          clarify:'Vyberte konkrétní kód pro podrobnosti. Pro cenu opravy potřebujeme VIN a celý výpis závad.'};
      }
      if (!known) return {...topic, clarify:'Bez ověřeného kódu a kontroly vozu cenu opravy neurčíme. Pro nabídku připravte VIN a původní výpis závad.'};
      return {...topic, choices:[
        ['Cena diagnostiky', 'Cena diagnostiky ' + code, /^(?:cena )?diagnostik[ayu]$/],
        ...(['alignment','camera'].includes(area) ? [['Cena kalibrace', 'Cena kalibrace ' + code, /^(?:cena )?kalibrac[ei]$/]] : []),
        ['Cena opravy', 'Cena opravy ' + code, /^(?:cena )?oprav[ayu]$/],
        ['Můžu jet dál?', 'Můžu pokračovat v jízdě s kódem ' + code + '?', /^(?:muzu|mohu|da se)(?: s tim)? (?:jet|dojet|jezdit|pokracovat)(?: dal| domu| v jizde)?$/]
      ], clarify:'U kódu ' + code + ' vás zajímá cena diagnostiky, nebo samotné opravy?'};
    }
    if (matches('/cervena-vystraha-tlaku-oleje/')) return;
    const bookingRequest = matches('#kontakt-kancelar') && orderWords.test(q);
    if ((bookingRequest && adjustment.test(q) && !lights.test(q) && !gearboxWords.test(q)) || matches('#polozka-kalibrace-asistent') || matches('/serizeni-kalibrace-jizdnich-asistentu/') ||
        matches('/vymena-celniho-skla-a-kalibrace-kamery/')) {
      const glass = /\bpo vymene (?:celniho )?skla\b/.test(q);
      const part = glass && !accessories.test(q) ? 'přední kamery' : calibrationPart(q);
      return {label:'Kalibrace', request:'kalibraci ' + part + (glass ? ' po výměně skla' : ''), price:'Cena kalibrace ' + part + (glass ? ' po výměně skla' : ''),
        fields:['Systém a hlášení na displeji', 'Předchozí zásah do skla, podvozku nebo snímače'], choices:[
          ['Radar ACC', 'Cena kalibrace radaru ACC', /^(?:predni(?:ho)? )?(?:radar[u]?|acc)(?: acc)?$/],
          ['Přední kamera', 'Cena kalibrace přední kamery', /^(?:predni )?kamer[ayu]$/],
          ['Obojí', 'Cena kalibrace přední kamery a radaru', /^(?:oboji|oba systemy|kamera a radar|radar a kamera)$/],
          ['Světlomety', 'Cena seřízení světlometů', /^(?:svetla|svetel|svetlomet[yu]?)$/]
        ]};
    }
    if ((bookingRequest && adjustment.test(q) && lights.test(q)) || matches('#cena-serizeni-svetlometu') || matches('/serizeni-svetlometu/') || matches('#polozka-svetlomety-')) {
      const type = matches('#polozka-svetlomety-') ? items[0].title : '';
      return {label:'Seřízení světel', request:'seřízení světel' + (type ? ' (' + type + ')' : ''),
        fields:['Typ světel', 'Potíže a předchozí opravy'], choices:[
          ['Halogen', 'Cena seřízení halogenů', /^halogen\w*$/],
          ['LED', 'Cena seřízení LED světel', /^(?:full )?led(?: svetla)?$/],
          ['Matrix LED', 'Cena seřízení Matrix LED', /^matrix(?: led)?$/],
          ['Xenon', 'Cena seřízení xenonů', /^(?:bi ?)?xenon\w*$/],
          ['Laser', 'Cena seřízení laserových světel', /^laser\w*$/],
          ['Mlhovky', 'Cena seřízení mlhovek', /^mlhov(?:ky|ek|a svetla)$/]
        ]};
    }
    if ((bookingRequest && /\bklim\w*/.test(q)) || matches('#cenik-klimatizace') || matches('#polozka-klima-r') || matches('/opravy-diagnostika-plneni-klimatizaci/')) {
      const gas = target.match(/#polozka-klima-(r134a|r1234yf|r744)$/)?.[1];
      return {label:'Servis klimatizace', request:'servis klimatizace' + (gas ? ' (' + gas.toUpperCase() + ')' : ''),
        fields:['Chladivo podle štítku, pokud ho znáte', 'Co potřebujete vyřešit'], choices:[
          ['R134a', 'Cena servisu klimatizace R134a', /^r? ?134 ?a$/],
          ['R1234yf', 'Cena servisu klimatizace R1234yf', /^r? ?1234 ?yf$/],
          ['R744 / CO₂', 'Cena servisu klimatizace R744', /^(?:r? ?744|co ?2)$/]
        ]};
    }
    if (matches('/udrzba-dsg-s-tronic/') || matches('/prevodovky-dsg-s-tronic/') || matches('#polozka-diagnostika-dsg') ||
        (matches('#kontakt-kancelar') && gearboxWords.test(q))) {
      const oil = /\bolej\w*/.test(q) || matches('/udrzba-dsg-s-tronic/');
      const transmission = dualClutch.test(q) ? (/\bs ?tronic\b/.test(q) ? 'S tronic' : 'DSG') : 'převodovky';
      const topic = {label:'Převodovka', request:oil ? 'výměnu oleje v převodovce' : /\bdiagnostik\w*/.test(q) ? 'diagnostiku převodovky' : 'servis převodovky',
        fields:['Typ převodovky, pokud ho znáte', 'Poslední výměna oleje a nájezd při výměně', 'Případné potíže a kdy se projevují']};
      if (transmission !== 'převodovky') topic.request += ' ' + transmission;
      const oilPrice = dualClutch.test(q) ? 'Cena výměny oleje v převodovce ' + transmission : 'Cena výměny oleje v převodovce';
      if (oil) topic.price = oilPrice;
      else if (/\bdiagnostik\w*/.test(q)) topic.price = 'Cena diagnostiky ' + transmission;
      if (!dualClutch.test(q) && /\bdiagnostik\w*/.test(q)) {
        topic.choices = [['DSG', 'Cena diagnostiky DSG'], ['S tronic', 'Cena diagnostiky S tronic', /^s ?tronic$/]];
      } else {
        topic.choices = [['Výměna oleje', oilPrice, /^(?:cena )?vymen[ayu] oleje$/],
          ['Diagnostika', 'Cena diagnostiky ' + transmission, /^(?:cena )?diagnostik[ayu]$/]];
      }
      return topic;
    }
    if ((bookingRequest && diagnosis.test(q)) || matches('#polozka-diagnostika-odis') || matches('#polozka-diagnostika-pamet') || matches('/kompletni-diagnostika-vaseho-vozu/')) {
      return {label:'Diagnostika', request:'diagnostiku vozu', fields:faultDetails, price:/\bodis\b/.test(q) && !/\b(?:dsg|s tronic)\b/.test(q) ? 'Cena základní diagnostiky ODIS' : undefined, choices:[
        ['Vyčtení závad', 'Cena vyčtení závad'], ['Diagnostika ODIS', 'Cena základní diagnostiky ODIS'],
        ['DSG / S tronic', 'Cena diagnostiky DSG', /^(?:dsg|s ?tronic)$/]
      ]};
    }
    if ((bookingRequest && geometry.test(q)) || matches('#polozka-geometrie-') || matches('#cenik-geometrie') || matches('/geometrie-vozidla/')) {
      return {label:'Geometrie', request:'kontrolu geometrie', fields:['Co bylo na podvozku opraveno', 'Které nápravy se oprava týkala'], choices:[
        ['Standardní geometrie', 'Cena standardní geometrie'],
        ['Po opravě jedné nápravy', 'Cena kontroly geometrie po opravě jedné nápravy', /^po oprave (?:1|jedne) napravy$/],
        ['Řiditelná zadní náprava', 'Cena geometrie s řiditelnou zadní nápravou']
      ]};
    }
    if (matches('#polozka-rozvody-') || matches('/vymena-rozvodu/') || (matches('#kontakt-kancelar') && /\brozvod(?!ov[kc])\w*/.test(q))) {
      const motor = q.match(/\b(tdi|tsi)\b/)?.[0].toUpperCase();
      return {label:'Rozvody', price:motor && !/\bretez\w*/.test(q) ? 'Cena rozvodů ' + motor : '', request:'nabídku výměny rozvodů' + (motor ? ' pro motor ' + motor : ''),
        fields:['Poslední výměna rozvodů, pokud je známa', 'Nájezd při výměně'],
        choices:motor || /\bretez\w*/.test(q) ? [] : [['TDI', 'Cena rozvodů TDI'], ['TSI', 'Cena rozvodů TSI']]};
    }
    if (matches('#polozka-kodovani-baterie')) return {label:'Baterie', request:'kódování 12V baterie', fields:['Typ a kapacita nové baterie', 'Je baterie již namontovaná?']};
    if (matches('#kontakt-kancelar') && /\b(objedn\w*|termin|nabidk\w*|poptavk\w*|volno)\b/.test(q)) {
      const day = requestedDay(q);
      const when = day && day !== 'sobotu' && day !== 'neděli' ? ' na ' + day : '';
      return {label:'Objednání', request:'termín v servisu' + when, fields:['Požadované práce nebo popis závady', 'Kdy se závada projevuje']};
    }
  }

  function oilContinuation(topic, query) {
    if (!czech || !(topic?.oilQuestion || topic?.oilRed || topic?.oilLevel)) return;
    const q = query.replace(/^(?:a |tak )/, '').replace(/ prosim$/, '');
    if (/^(?:(?:sviti|blika|je|je to) )?cerven[aye](?: sviti| blika)?(?: za jizdy| pri bezicim motoru| za chodu motoru)?$/.test(q)) return 'Svítí červená olejnička';
    if (/^(?:cervena (?:nesviti|neblika) )?(?:(?:sviti|blika|je|je to|jen) )?(?:zlut|oranzov)[aye](?: sviti| blika)?$/.test(q)) return 'Svítí žlutá olejnička';
    if (/^(?:(?:muzu|mohu|da se|je bezpecne)(?: s tim| jeste)? (?:jet|dojet|jezdit|pokracovat|nastartovat)(?: dal| domu| do servisu| v jizde)?|co ted|co mam delat|mam vypnout motor)$/.test(q))
      return topic.oilRed ? 'Svítí červená olejnička' : topic.oilLevel ? 'Svítí žlutá olejnička' : 'Svítí kontrolka oleje';
  }

  function brakeFollowup(topic, customer) {
    if (!czech || !topic?.brakeNoise) return;
    if (/^(?:(?:a |ale )?(?:ted |nyni )?)?(?:(?:se )?pedal (?:(?:se|mi) ){0,2}propad\w*|propad\w* (?:(?:se|mi) ){0,2}pedal)(?: (?:az )?(?:k podlaze|na podlahu|na zem))?$/.test(customer))
      return 'Propadá se brzdový pedál';
  }

  function continuation(topic, query) {
    if (!topic) return;
    if (topic.tdiLoss && /^(?:po restartu|po vypnuti zapalovani|vypnu zapalovani|po nastartovani)(?: a)? (?:tah je zpet|vykon je zpet|zase jede|zase tahne|vykon se vratil)$/.test(query))
      return {query:'TDI nouzový režim po restartu'};
    if (topic.guideTurn) {
      const choice = topic.choices.find(([label,,pattern])=>fold(label)===query || pattern?.test(query));
      if (!choice) return;
      if (choice[0]==='TDI' && /po restartu zase jede$/.test(query))
        return {query:choice[1]+' po restartu zase jede'};
      return {query:choice[1]};
    }
    if (czech && (topic.oilRed || topic.oilLevel) &&
        (/^(?:(?:ale|pritom) )?(?:oleje mam dost|mam dost oleje|oleje je dost)$/.test(query) ||
        /^(?:(?:ale|pritom) )?(?:(?:hladina|mnozstvi)(?: oleje)?|olej)(?: je| mam)? (?:spravn[aye]|v poradku|ok|mezi ryskami|mezi min a max|uprostred)$/.test(query))) {
      return topic.oilRed ? {query:'Svítí červená olejnička'} : {checkedOilLevel:true};
    }
    const oil = oilContinuation(topic, query);
    if (oil) return {query:oil};
    if (topic.noStart && /^(?:(?:jen |pouze |hlavne )?(?:za studena|za tepla|rano)|po (?:noci|delsim stani))$/.test(query)) return {startTemperature:query};
    if (topic.diagnosticId === 'diagnostika-odis') {
      const phrase = query.replace(/^(?:a |and |und |tak |so )/,'').replace(/ (?:prosim|please|bitte)$/,'');
      const price = {cs:/^(?:kolik(?: to)? (?:stoji|vyjde)|cena|za kolik|kolik)$/,
        en:/^(?:how much(?: is it| does it cost| would that cost)?|what (?:is|s) the price|price|cost)$/,
        de:/^(?:was kostet das|wie viel kostet das|was kostet es|preis|kosten)$/}[language];
      const visit = {cs:/^(?:(?:muzu|mohu|dalo by se|da se) (?:na to |si na to )?(?:pockat|cekat)(?: (?:u vas|na miste))?|(?:je to |jde to |udelate to |bude to |da se to )?na pockani|(?:jak dlouho|kolik casu) (?:to |u vas )?(?:bude trvat|potrva|trva|zabere)|kdy mate volno|nejblizsi termin)$/,
        en:/^(?:can (?:i|we) (?:wait(?: (?:there|on ?site|for it|at the workshop))?|stay and wait)|(?:is it|can it be done) while (?:i|we) wait|how long (?:does it take|will it take|will that take|does that take)|when (?:is the next appointment|are you free))$/,
        de:/^(?:kann ich (?:darauf |vor ort |dort |bei ihnen )?warten|wie lange (?:dauert das|dauert es|wird es dauern)|wann (?:haben sie einen termin frei|ist der nachste termin))$/}[language];
      if (price?.test(phrase)) return czech ? {query:'Cena základní diagnostiky ODIS'} : {rate:{message:odisPrice().message,item:odisPrice().items[0]}};
      if (visit?.test(phrase)) return {diagnosticVisit:true};
    }
    const reply = query.replace(/^(?:a |tak )?(?:co |jen |prosim )?/, '').replace(/ prosim$/, '');
    if (topic.knockRoad && knockSide.test(reply)) return {query:'Klepe na nerovnostech '+reply};
    if (topic.scopeOnly) {
      if (/^(?:a |tak )?(?:kolik(?: to)?(?: stoji| vyjde)?|cena|za kolik|(?:chci se )?objednat(?: se)?|chci termin|potrebujete vin|(?:mam )?poslat vin)$/.test(query)) return {repeatScope:true};
      return;
    }
    if ((topic.label === 'STK' || topic.label === 'Ověření STK') && /^(?:kde|kam) (?:ho |tam )?(?:mam |muzu |mohu )?(?:napsat|zadat|vlozit)(?: vin)?$/.test(reply))
      return {query:'Kde ověřím platnost STK podle VIN?'};
    if (topic.label === 'Ověření STK' && /^(?:kde (?:ho |vin )?(?:najdu|najit)(?: vin)?|kde je vin|kde ho mam hledat)$/.test(reply))
      return {query:'Kde najdu VIN?',remember:topic};
    const detail = reply.replace(/^(?:mam tam |mam |je to |jsou to |jde o |potrebuji |chtel bych )/, '');
    const option = detail.replace(/^(?:kolik (?:me )?(?:stoji|vyjde)|co stoji|cena|za kolik je) (?:ta |to |ten )?/, '');
    if (topic.label === 'Kalibrace' && /^(?:kolik (?:tedy |pak )?(?:za |stoji )?|cena (?:za )?)?(?:za )?(?:oba systemy|obe kalibrace|oboji)(?: dohromady| celkem)?$/.test(detail)) return {query:'Cena kalibrace přední kamery a radaru dohromady'};
    if (topic.label === 'Kalibrace' && /^(?:kolik (?:za|stoji)|cena) (?:tu |ta )?(?:predni )?kamer[auy]$/.test(detail)) return {query:'Cena kalibrace přední kamery'};
    if (topic.label === 'Olejový servis' && /^(?:i )?(?:v )?(?:dsg|s ?tronic)$/.test(detail)) {
      const both = detail.startsWith('i ');
      const filters = both && topic.request.includes('filtrů');
      return {query:'Cena výměny oleje' + (filters ? ' a filtrů' : '') + (both ? ' v motoru a' : '') + ' v' + transmissionName(detail)};
    }
    if (topic.tyres) {
      const {mode,large,suv} = topic.tyres;
      // Bare counts need a cue: "jen dvě" is a quantity, "19" remains a rim size.
      const revision = detail.replace(/^(?:(?:pardon|promin\w*|oprava|vlastne|myslel[a]? jsem) +)+/, '');
      const bareCount = query.match(/^(?:a |tak )?(?:vlastne )?(?:(?:co )?kdyz (?:jich )?mam |mam )?(?:jen(?:om)?|pouze) (\d{1,2}|jedno|jednu|dva|dve|tri|ctyri|pet|sest|sedm|osm|devet|deset)$/);
      if (bareCount) return {query:tyreQuery(mode, topic.tyres.size, large ? 'velké SUV' : suv ? 'SUV' : '')+' '+bareCount[1]+' kusu'};
      const countReply = nonStandardTyreCount(query) ? query : detail;
      if (nonStandardTyreCount(countReply)) {
        // Only a count and optional size continue the tyre conversation.
        // Leave any other words, including new symptoms, to the full lookup.
        const rest = countReply.replace(tyreCount,'').replace(tyrePair,'').replace(timesCount,'')
          .replace(countedLater,'').replace(oneAxle,'').replace(spareWheel,'')
          .replace(/\b(?:jen|pouze|pro|mam|vlastne|celkem|jeste|i|a|plus|vcetne|z?r *\d{2})\b/g,'').trim();
        if (!rest) return {query:tyreQuery(mode, topic.tyres.size, large ? 'velké SUV' : suv ? 'SUV' : '')+' '+countReply};
      }
      const size = tyreSizeText(revision).match(/^(?:rozmer )?(?:\d{3} \d{2} )?(?:z?r *)?(1[3-9]|2[0-3])(?: palc[a-z]*| ky)?(?: \d{2,3}[a-z](?: xl)?)?$/)?.[1];
      if (size) return {query:tyreQuery(mode, size, large ? 'velké SUV' : suv ? 'SUV' : '')};
      if (/^(?:(?:audi |vw |volkswagen )?(?:q[789]|touareg\w*)|velke suv)$/.test(detail)) {
        return {query:tyreQuery(mode, topic.tyres.size, 'velké SUV')};
      }
      if (/^(?:(?:skoda |audi |vw |seat |cupra )?(?:q[235]|kodiaq|karoq|kamiq|yeti|tiguan(?: allspace)?|tayron|t roc|t cross|taigo|arona|ateca|tarraco|formentor|terramar)|ostatni suv)$/.test(detail)) {
        return {query:tyreQuery(mode, topic.tyres.size)};
      }
    }
    if (topic.label === 'Rozvody') {
      const engine = detail.match(/^(?:motor )?(?:[1-6] \d )?(tdi|tsi)(?: \d{2,3} kw)?$/);
      if (engine && topic.choices.length) return {query:'Cena rozvodů ' + engine[1].toUpperCase()};
      if (/^(?:(?:je to |to je )?(?:i |uz )?(?:s materialem|s dily|vcetne (?:materialu|dilu)|s pumpou)|celkem|komplet)$/.test(detail)) {
        return {message:'Ceník rozvodů uvádí pouze práci pro vybrané motory. Pro cenu včetně dílů potřebujeme VIN a rozsah výměny.', contact:true};
      }
    }
    if (topic.label === 'Kalibrace' && /^(?:po vymene (?:celniho )?skla|po vymene predniho skla)$/.test(detail)) {
      return {query:'Cena kalibrace přední kamery po výměně čelního skla'};
    }
    if (topic.codeTopic && /^(?:diagnostik[ayu]|oprav[ayu]|vycteni zavad)$/.test(option)) {
      if (!topic.code) return {message:'Pro nabídku potřebujeme VIN a celý původní protokol včetně názvů řídicích jednotek.', contact:true};
      return {query:'Cena ' + option + ' ' + topic.code};
    }
    const choice = topic.choices?.find(([label, , pattern]) => option === fold(label) || pattern?.test(option));
    if (choice) return {query:choice[1]};
    if (!topic.request) return;
    if (/^(?:(?:jak dlouho|kolik casu) (?:to |u vas )?(?:bude trvat|potrva|trva|zabere)|(?:je to |jde to |udelate to |bude to |da se to )?na pockani|muzu pockat|kdy mate volno|nejblizsi termin|kdy se (?:muzu|mohu) objednat)$/.test(reply)) {
      const timed = /#polozka-diagnostika-(?:odis|dsg)$/.test(topic.rate?.item.href || '');
      return {message:(timed ? 'Sazba zahrnuje až 60 minut základní diagnostiky. ' : '') +
        'Délku návštěvy, možnost počkat na místě a volný termín ověří kancelář podle rozsahu práce.', contact:true};
    }
    if (/^(?:kolik|kolik (?:to |by to |by me to |me to |to bude |to asi |to zhruba )?(?:stoji|stalo|vyjde|bude stat|stat)|na kolik (?:to |me to |by to )?(?:vyjde|prijde|vyslo)|cena|za kolik|kolik zaplatim)$/.test(reply)) {
      if (topic.price) return {query:topic.price};
      if (topic.rate) return {rate:topic.rate};
      if (topic.clarify) return {message:topic.clarify};
      return {message:topic.choices?.length ? 'Upřesněte prosím, o kterou variantu máte zájem.' : help.quote};
    }
    if (/^(?:(?:vam |si )?(?:mam )?(?:poslat|dodat|pripravit)|mam si pripravit|potrebujete|jake (?:udaje|podklady)|chci (?:nabidku|poptavku)|jak se (?:mam )?objednat|jak se (?:k vam )?objednam|chci se objednat|objednat se|objednat|chci termin)$/.test(reply)) {
      return {prepare:true};
    }
  }

  let showRoadSign;
  function setupAssistant() {
    const dialog = document.getElementById('advisor');
    const toggle = document.querySelector('.ask-js');
    if (!dialog?.showModal || !toggle) return;
    if (dialog.parentElement !== document.body) document.body.append(dialog);
    const ask = dialog.querySelector('form');
    const field = ask.querySelector('input');
    field.removeAttribute('maxlength');
    const adviceEmail = panel.querySelector('[data-warning-search-feedback]');
    const feedback = dialog.querySelector('[role="status"]');
    const links = dialog.querySelector('ul');
    const suggestions = dialog.querySelector('.examples');
    const make = dialog.querySelector('.chosen-make');
    function selectBrand() {
      if (outsideHub) {
        const slug = new URLSearchParams(location.search).get('znacka') ||
          location.pathname.match(/\/(?:servis-|kontrolky-|kontrolky-a-vystrazna-hlaseni\/)([a-z-]+)\/(?:index[.]html)?$/)?.[1];
        const key = slug === 'vw' ? 'volkswagen' : slug;
        brand.value = brandLinks.has(key) ? key : '';
      }
      make.textContent = brandLinks.get(brand.value)?.name || '';
    }
    selectBrand();
    // Keep only a recognised topic in this open dialog. No raw question,
    // customer details or search history is saved or sent with a link.
    let topic;
    // Build the menu from this edition's own navigation, guides and verified codes.
    // Typing only filters in memory. An answer or navigation needs an explicit choice.
    const copy = {
      cs:['Návrhy','Kontakty a další možnosti','Služba','Rada','Cena','Cena podle ceníku J&S SERVIS.','Začněte psát, např. „diag“','Vyčtení paměti závad','Diagnostika ODIS','Diagnostika převodovky DSG / S tronic','Chybový kód','Kontakt'],
      en:['Suggestions','Contact and more options','Service','Guide','Price','J&S SERVIS price list.','Start typing, e.g. “diag”','Fault memory readout','ODIS diagnostics','DSG / S tronic diagnostics','Fault code','Contact'],
      de:['Vorschläge','Kontakt und weitere Optionen','Service','Ratgeber','Preis','Preis laut J&S SERVIS Preisliste.','Tippen Sie z. B. „Diag“','Fehlerspeicher auslesen','ODIS-Basisdiagnose','DSG- / S tronic-Diagnose','Fehlercode','Kontakt']
    }[language];
    const hintBox = document.createElement('div');
    hintBox.className = 'advisor-hints';
    const caption = document.createElement('div');
    caption.className = 'advisor-hint-label';
    caption.textContent = copy[0];
    const yearCaption = shopText('Rok výroby: vyberte rok','Build year: choose a year','Baujahr: Jahr auswählen');
    const urgentHint = document.createElement('p');
    urgentHint.className = 'advisor-hint-label';
    urgentHint.setAttribute('aria-live','polite');
    urgentHint.hidden = true;
    const list = document.createElement('div');
    list.id = 'advisor-suggestions';
    list.setAttribute('role','listbox');
    list.setAttribute('aria-label',copy[0]);
    hintBox.append(urgentHint,caption,list);
    hintBox.hidden = true;
    ask.after(hintBox);
    field.setAttribute('role','combobox');
    field.setAttribute('aria-autocomplete','list');
    field.setAttribute('aria-controls',list.id);
    field.setAttribute('aria-expanded','false');
    field.placeholder = copy[6];
    const defaultPlaceholder = field.placeholder;
    const extra = document.createElement('details');
    extra.className = 'advisor-extra';
    const summary = document.createElement('summary');
    summary.textContent = copy[1];
    extra.append(summary);
    const shortcuts = dialog.querySelector('.advisor-shortcuts');
    shortcuts.before(extra);
    extra.append(shortcuts,dialog.querySelector('.privacy'));
    const words = s => fold(s).replace(/ß/g,'ss');
    const entries = [];
    function add(label, kind, aliases, action, priority = 0) {
      entries.push({label,kind,action,priority,title:words(label),tokens:label.toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu) || [],
        names:[...new Set(aliases.map(words).filter(Boolean))]});
    }
    const diagNames = {cs:['diagnostika','diagnostiky','diagnostyka','diagnoza'],en:['diagnostics','diagnosis','diagnostic'],de:['diagnose','diagnostik','fahrzeugdiagnose']}[language];
    const priceWord = {cs:'cena',en:'price',de:'preis'}[language];
    const priceNames = [...diagNames,...diagNames.map(s=>priceWord+' '+s)];
    ['diagnostika-pamet','diagnostika-odis','diagnostika-dsg'].forEach((id,i)=>{
      const label = copy[7+i];
      const menuLabel = [
        {cs:'Diagnostika – vyčtení paměti závad',en:'Diagnostics – fault memory readout',de:'Diagnose – Fehlerspeicher auslesen'}[language],
        language === 'de' ? 'Diagnose mit ODIS' : label,
        language === 'de' ? 'Diagnose für DSG / S tronic' : label
      ][i];
      add(menuLabel,copy[4],[label,...priceNames,priceWord+' '+label,...(serviceConfig.pricing.find(row=>row[1]===id)?.[0] || '').split('|'),...(i===0?['OBD']:i===1?['ODIS',priceWord+' ODIS']:['DSG','S tronic',priceWord+' DSG'])],
        {item:rate(id,label)},30);
    });
    add(warningOverview.title,copy[3],{cs:['kontrolka','kontrolky','přehled kontrolek'],en:['warning light','dashboard light'],de:['Kontrollleuchte','Warnleuchte']}[language],{href:'#najit-kontrolku'},22);
    if (czech) {
      add('Kompletní seznam článků a kontrolek',copy[2],
        ['články','seznam článků','kompletní seznam článků','informace','seznam informací','všechna témata'],
        {query:'Kompletní seznam článků a kontrolek'},35);
      for (const [label,query,aliases] of [
        ['Přezutí pneumatik','Cena přezutí pneumatik',['cena přezutí pneumatik','přezout','pneuservis','pneumatiky','gumy','cena pneu']],
        ['Výměna kompletních kol','Cena výměny kompletních kol',['přezutí kol','přehodit kola','kola za kola']],
        ['Cena kalibrace radaru','Cena kalibrace radaru',['kalibrace radaru','radar','ACC']],
        ['Cena kalibrace přední kamery','Cena kalibrace přední kamery',['kalibrace kamery','kamera']],
        ['Cena geometrie náprav','Cena geometrie',['geometrie','cena geometrie']],
        ['Kontrolka mazání','Svítí mazání',['mazání','olejnička','kontrolka oleje']]
      ]) add(label,label.startsWith('Kontrolka')?copy[3]:copy[4],aliases,{query},18);
    }
    if (czech) {
      add('Ověřit platnost STK podle VIN',copy[3],['STK','platnost STK','ověřit STK','konec technické','prošlá STK','propadlá STK','STK propadla','kdy mi vyprší technická','kdy mi končí technická','do kdy mám technickou','nepropadá mi STK'],{href:'#overit-stk'},35);
      add('Ceník služeb',copy[4],['cena'],{href:'../cenik/'},50);
      add('Ceny STK a kontroly před STK',copy[4],['cena stk','cena technické','cena technické kontroly'],{query:'Cena STK'},30);
      add('Ceny servisu klimatizace',copy[4],['cena klimy','cena klimatizace','cena plnění klimatizace'],{href:'../cenik/#cenik-klimatizace'},30);
      add('Identifikace mého vozu – VIN',copy[3],['kód VIN','identifikace vozu'],{query:'Kde najdu VIN?'},10);
      add('Upřesnit klepání nebo bouchání',copy[3],['něco bouchá','něco klepe'],{query:'Něco bouchá'},24);
      add('Ověřit platnost dálniční známky',copy[3],['dálniční známka','platná dálniční známka','mám zaplacenou dálniční známku'],{query:'Jak ověřím dálniční známku?'},24);
      add('Jak ověřit povinné ručení',copy[3],['povinné ručení','mám aktivní povinné ručení'],{query:'Jak ověřím povinné ručení?'},24);
      add('Požár auta: co udělat hned',copy[3],['auto hoří','hořící auto','dým z motoru','kouř z motoru'],{query:'Auto hoří'},55);
      add('Brzdový pedál padá k podlaze',copy[3],['brzdový pedál','pedál padá na podlahu','brzdy selhaly'],{query:'Pedál padá k podlaze'},40);
      add('Červená olejnička: co udělat hned',copy[3],['červená olejnička','červená kontrolka mazání'],{query:'Svítí červená olejnička'},40);
      add('Aplikace Záchranka',copy[3],['záchranka','aplikace záchranka'],{href:'../pomoc/#zachranka'},24);
    }
    if (language==='de') add('Identifikation meines Fahrzeugs – VIN',copy[3],['FIN'],{query:'FIN'},30);
    for (const service of catalogueServices) {
      const diagnostic = service === diagnosticService;
      const title = diagnostic ? {cs:'Jak probíhá diagnostika',en:'How vehicle diagnostics work',de:'Diagnose – Ablauf in der Werkstatt'}[language] : service.title;
      add(title,copy[2],service.names,{href:service.href},diagnostic ? 12 : 6);
    }
    for (const row of directions) add(row.title,copy[11],row.names,{href:row.href},4);
    add({cs:'Provozní kapaliny a materiál',en:'Fluids and materials',de:'Betriebsstoffe und Material'}[language],
      copy[4],[],{href:'../cenik/#cenik-material'},4);
    const seenGuides = new Set();
    for (const link of source.querySelectorAll('#warning-lights a[href*="/rady-pro-ridice/"]')) {
      const match = link.getAttribute('href').match(/^\.\.\/rady-pro-ridice\/([a-z0-9-]+)\/(?:[?#].*)?$/);
      if (!match || seenGuides.has(match[1])) continue;
      const title = link.textContent.trim();
      if (!title) continue;
      seenGuides.add(match[1]);
      add(title,copy[3],topics.get(match[1]) || [],{guide:'../rady-pro-ridice/'+match[1]+'/'});
    }
    let visibleHints = [], activeHint = -1;
    function closeHints() {
      visibleHints = [];
      activeHint = -1;
      hintBox.hidden = true;
      urgentHint.hidden = true;
      urgentHint.replaceChildren();
      list.replaceChildren();
      list.classList.remove('advisor-year-options');
      caption.textContent = copy[0];
      list.setAttribute('aria-label',copy[0]);
      field.setAttribute('aria-expanded','false');
      field.removeAttribute('aria-activedescendant');
    }
    // A short prefix must be visible in the suggestion. A full, known workshop
    // abbreviation can also select its service (e.g. ACC). Never match a short
    // prefix solely because an internal phrase starts with "přední" or "proč".
    const technicalAbbreviation = /^(?:abs|acc|dpf|dsg|egr|epb|epc|esp|fin|gpf|mib|obd|stk|tdi|tsi|vin)$/;
    const connective = new Set(({
      cs:'a do i jak je k na nebo o po pri pro pred se u v ve z za ze proc probiha priklad predni zadni problem',
      en:'a an and at by for from how in of on or the to why with',
      de:'am an auf aus bei das dem den der des die ein fur im in mit oder um und von vor wie zu zur'
    }[language]).split(' '));
    function rankHint(entry,q,rawPrefix) {
      if (entry.action.href==='#najit-kontrolku' && warningOverview.terms.test(q)) return 230;
      const title = entry.title || words(entry.label);
      const short = q.length <= 3 && !q.includes(' ');
      if (short) {
        const tokens = entry.tokens || entry.label.toLowerCase().normalize('NFC').match(/[\p{L}\p{N}]+/gu) || [];
        let best = 0;
        for (const [i,token] of tokens.entries()) {
          const term = words(token);
          if (!term.startsWith(q) || connective.has(term)) continue;
          // An unaccented query remains permissive. An explicitly typed ř or
          // other accented letter should agree with that letter in the title.
          if (rawPrefix && [...rawPrefix].some((c,n)=>words(c)!==c && token[n]!==c)) continue;
          best = Math.max(best, term===q ? 150 : i===0 ? 135 : 78);
        }
        if (best && 'diagn'.startsWith(q) && (entry.action.href===diagnosticService?.href || entry.action.item?.href.includes('#polozka-diagnostika-'))) best=160;
        if (technicalAbbreviation.test(q) && entry.names.includes(q)) best = Math.max(best,95);
        return best && best+entry.priority;
      }
      const parts = title.split(' ');
      let best = title===q ? 150 : title.startsWith(q) ? 135 :
        parts.some((_,i)=>parts.slice(i).join(' ').startsWith(q)) ? 115 : 0;
      // Aliases still handle slang and spelling variants. A prefix inside an
      // unrelated longer alias ("po přezutí ...") is not a service name.
      const bareModifier = /^(?:predni|predn|zadni|zadn|front|rear|vorder|hinter)$/;
      for (const name of entry.names) {
        if (name===q) best=Math.max(best,105);
        else if (!bareModifier.test(q) && name.startsWith(q)) best=Math.max(best,75);
      }
      return best && best+entry.priority;
    }
    function drawHints(value) {
      closeHints();
      if (!dialog.open || value.length > maxQuestionLength) return;
      const pricePhrase = {cs:/^(?:kolik (?:to )?stoji|co stoji|kolik stoj[iy]|za kolik)(?= |$)/,en:/^(?:how much (?:is|are)|price of|cost of)(?= |$)/,de:/^(?:was kostet|wie viel kostet|preis fur)(?= |$)/}[language];
      const typed = words(value);
      if (czech && typed==='proc') return;
      const q = (czech ? typed.replace(/^proc /,'').replace(/^(?:kontorl|kontrkol|kontrl|kontol)(?=k)/,'kontrol') : typed).replace(pricePhrase,priceWord);
      if (!q) return;
      const rawPrefix = q===typed ? value.trim().toLowerCase().normalize('NFC') : '';
      const years = !topic?.awaitTyreSize ? vehicleYearCompletions(value) : [];
      const common = czech && commonWordHints.find(([prefix])=>prefix.test(typed));
      const audiModel = czech && /^(?:audi )?((?:a[1345678]|q[234578]))$/.exec(typed)?.[1]?.toUpperCase();
      const idHint = czech && volkswagenId.exec(typed);
      const modelHint = czech && /^(?:(?:skoda|vw|volkswagen|cupra|seat) )?(octavia|fabia|superb|kodiaq|enyaq|golf|passat|tiguan|crafter|transporter|sharan|formentor)(?: (\d{1,2}|ii|iii|iv|v|vi|vii|viii))?$/.exec(typed);
      const brandHint = czech && [
        [/^(?:skoda|skodovka)$/, 'Škoda','servis-skoda','skoda'],
        [/^(?:vw|volkswagen)$/, 'Volkswagen','autoservis/servis-vw','volkswagen'],
        [/^(?:(?:vw|volkswagen) uzitkove(?: vozy)?|uzitkove vozy)$/, 'Volkswagen Užitkové vozy','servis-volkswagen-uzitkove-vozy','volkswagen-uzitkove-vozy'],
        [/^(?:audi|audina)$/, 'Audi','servis-audi','audi'],
        [/^seat$/, 'SEAT','servis-seat','seat'],
        [/^cupra$/, 'CUPRA','servis-cupra','cupra']
      ].find(([pattern])=>pattern.test(typed));
      const customer = normalizeCustomerQuery(typed);
      const critical = criticalDrivingWarning(customer,brand.value);
      const specificService = individualLamp(customer,brand.value) || voltageWarning(customer,brand.value) || (!outsideServiceScope(customer) && curatedServiceQuestion(customer,brand.value));
      const roadSound = startProblem(customer,brand.value) || drivingProblem(customer,brand.value) || jerkProblem(customer,brand.value) || hornOrNoise(customer,brand.value);
      const oilQuery = oilContinuation(topic,customer);
      const brakeQuery = brakeFollowup(topic,customer);
      // Only a new, standalone knowledge question can replace the generic
      // brake hint. An active case and independent safety rules stay first.
      const descentQuestion = !topic && !locked && q7DescentHeadline(value,brand.value);
      const immediate = incidentPriority(value,brand.value) || damagedCharging(value,brand.value) || separateWarning(value,brand.value) || current12vWarning(value,brand.value) ||
        (!descentQuestion ? drivingPriority(customer,brand.value,critical) : undefined) ||
        (czech && /\bbrzdov\w* svet\w*/.test(typed) && /\b(?:nesviti|nefunguji|nejdou)\b/.test(typed) &&
          !/\b(?:nerikam|netvrdim|neni pravda|uz zase|auto brzdi|loni|vcera|prives\w*|vozik\w*|nosic\w*)\b/.test(typed) ?
          driverQuestion(typed,brand.value) : undefined) ||
        (locked && typed!=='cena' && serviceRequest(typed) ? locked : undefined) ||
        (brakeQuery ? criticalDrivingWarning(fold(brakeQuery),brand.value).result : undefined) ||
        (oilQuery === 'Svítí červená olejnička' ? criticalDrivingWarning(fold(oilQuery),brand.value).result : undefined);
      const workshop = workshopTerm(typed, true);
      const menu = termMenus.get(typed);
      const vocabulary = automotiveTerm(typed);
      const focused = releaseTopic(critical.query);
      const recallHints = steeringRecallCodes(typed);
      // Only generic autocomplete is limited to short input. Safety must also
      // cover complete phrases, including a denied symptom plus a real hazard.
      const reports=immediate || focused || menu || recallHints.length || topic?.choices?.length ? [] : reportedSymptoms(value,true);
      const completion=!menu && !topic && !focused && !recallHints.length ? completePhrase(value) : undefined;
      if (q.length > 64 && !completion && !reports.length && !focused && !(immediate?.message && immediate.drivingAdvice)) return;
      if (immediate?.message && immediate.drivingAdvice) {
        urgentHint.hidden = false;
        showMessage(urgentHint,immediate.message,immediate.emergency);
        const fire = immediate.items[0]?.href?.includes('/kour-nebo-pozar-auta/');
        const clutch = immediate.items[0]?.href?.includes('/spojkovy-pedal-se-nevraci/');
        const lamps = immediate.items[0]?.href?.includes('/nesviti-brzdova-svetla-auta/');
        const label = lamps ? shopText('Nesvítí brzdová světla – bezpečnostní pokyny','Brake lights out – safety advice','Bremslicht ausgefallen – Sicherheitshinweise')
          : clutch ? shopText('Spojkový pedál zůstává dole','Clutch pedal stays down','Kupplungspedal bleibt unten')
          : fire ? shopText('Požár auta: co udělat hned','Vehicle fire: what to do now','Fahrzeugbrand: sofortige Maßnahmen')
          : shopText('Co udělat hned','What to do now','Sofortige Maßnahmen');
        const secondary=simultaneous.test(value) ? otherSymptoms(reportedSymptoms(value),immediate.items[0]?.href) : '';
        const subject=faultCodes(typed).length ? '' : safetySubject(immediate,typed);
        // The alert is based on the input. Only an explicit selection adds the visible completion.
        const choice=completion && !brakeQuery && !oilQuery ? completion : null;
        const title=[label,choice?.label || subject,secondary].filter(Boolean).join(' · ');
        visibleHints = [{label:title,kind:copy[3],action:{query:choice?.action.query || brakeQuery || (oilQuery === 'Svítí červená olejnička' && !critical.result ? oilQuery : value)}}];
      } else if (descentQuestion) {
        visibleHints = [{label:'Asistent jízdy ze svahu Audi Q7',kind:ui.guide,action:{query:value}}];
      } else if (completion) {
        visibleHints=[completion];
      } else if (reports.length && simultaneous.test(value)) {
        // Keep all symptoms, conditions and identifiers on click, including partial reports.
        visibleHints=[{label:reports.map(r=>r.label).join(' • ')+(reports.length===1 && simultaneous.test(value)?' a další potíž':''),kind:ui.guide,action:{query:value}}];
      } else if (focused) {
        visibleHints = [{label:focused[2],kind:copy[3],action:{query:value}}];
      } else if (recallHints.length && !faultCodes(typed).length) {
        visibleHints = [{label:steeringRecallTitle(recallHints),kind:copy[3],action:{query:value}}];
      } else if (menu) {
        visibleHints=menu.slice(0,matchMedia('(max-width: 380px)').matches ? 5 : 8)
          .map(([label,query])=>({label,kind:copy[3],action:{query}}));
      } else if (workshop) {
        const alias=workshop.names?.find(n=>fold(n)===workshop.query);
        const label=alias && !fold(workshop.label).includes(typed) ? alias+' – '+workshop.label : workshop.label;
        visibleHints = [{label,kind:copy[3],action:{query:workshop.query}}];
      } else if (czech && /^(?:(?:chyba|kod) )?p(?:0234|0171)(?: ?00)?$/.test(q)) {
        visibleHints = [{label:q.includes('0234') ? 'P0234 · Příliš vysoký plnicí tlak' : 'P0171 · Příliš chudá směs',kind:copy[10],action:{query:value}}];
      } else if (czech && /^(?:(?:auto|motor|vuz) )?(?:prd(?:i|a)?|poprdav\w*)$/.test(customer)) {
        visibleHints = [{label:'Auto prdí: upřesnit zvuk nebo zápach',kind:copy[3],action:{query:'Auto prdí'}}];
      } else if (czech && fanWords(customer)) {
        const fan = fanWords(customer);
        visibleHints = fan === 'ambiguous'
          ? fanLocationChoices.map(([label,query])=>({label,kind:copy[3],action:{query}}))
          : [{label:'Ventilátor chladiče (sahara)',kind:copy[3],action:{query:value}}];
      } else if (czech && /^(?:(?:chyba|kod) )?p0016(?: ?00)?$/.test(q)) {
        visibleHints = [{label:'P0016 · Časování klikového a vačkového hřídele',kind:copy[10],action:{query:value}}];
      } else if (czech && /^(?:(?:chyba|kod) )?p2015(?: ?00)?$/.test(q)) {
        visibleHints = [{label:'P2015 · Signál polohy klapek v sání',kind:copy[10],action:{query:value}}];
      } else if (czech && /^(?:(?:chyba|kod) )?p20ee(?: ?00)?$/.test(q)) {
        visibleHints = [{label:'P20EE · Účinnost systému SCR',kind:copy[10],action:{query:value}}];
      } else if (czech && /^(?:viriv\w* klap\w*|klapk\w* sani 3[ .]?0|klapk\w* sani v6)(?: |$)/.test(q)) {
        const label = /\b(?:3[ .]?0|v6)\b/.test(q) ? 'Vířivé klapky sání 3.0 TDI V6' : 'Vířivé klapky sání';
        visibleHints = [{label,kind:copy[3],action:{query:label}}];
      } else if (czech && /^(?:trizonov\w* climat\w*|zadni vypar\w*|zadni zona klimat\w*)(?: |$)/.test(q)) {
        visibleHints = [{label:'Climatronic vzadu nechladí nebo netopí',kind:copy[3],action:{query:'Třízónový Climatronic vzadu nechladí'}}];
      } else if (czech && /^(?:side ass\w*|asistent vypark\w*|hlidani mrtveho uhl\w*)(?: |$)/.test(q)) {
        visibleHints = [{label:'Side Assist a asistent vyparkování',kind:copy[3],action:{query:'Side Assist momentálně není k dispozici'}}];
      } else if (czech && /^(?:soft clo\w*|elektricke dovir\w* dver\w*)(?: |$)/.test(q)) {
        visibleHints = [{label:'Soft Close nedotahuje dveře',kind:copy[3],action:{query:'Soft Close nedotahuje dveře'}}];
      } else if (czech && /^(?:zhavici svick\w* se snimac\w* tlaku|psg tdi)(?: |$)/.test(q)) {
        visibleHints = [{label:'Žhavicí svíčka se snímačem tlaku PSG',kind:copy[3],action:{query:'Žhavicí svíčka se snímačem tlaku PSG'}}];
      } else if (czech && /^(?:auto ?hol|auto ?hold)(?: (?:c|cu|cuk\w*|sk\w*))?$/.test(q)) {
        visibleHints = [{label:'Auto Hold: cuknutí při rozjezdu',kind:copy[3],action:{query:'Auto Hold cuká při rozjezdu'}}];
      } else if (czech && /^(?:rolet[ak]\w* zavazad\w*|elektrick\w* roletk\w* kufru)(?: |$)/.test(q)) {
        visibleHints = [{label:'Roletka zavazadlového prostoru se zasekává',kind:copy[3],action:{query:'Roletka zavazadlového prostoru se nesvine'}}];
      } else if (czech && /^(?:hlucn\w* kompresor klimat\w*|kompresor klimat\w* huc\w*)(?: |$)/.test(q)) {
        visibleHints = [{label:'Klimatizace po zapnutí hučí nebo vibruje',kind:copy[3],action:{query:'Hlučný kompresor klimatizace po zapnutí'}}];
      } else if (czech && /^(?:dsg )?dq ?200 (?:dve|olej\w*|mechatron\w*)(?: |$)/.test(q)) {
        visibleHints = [{label:'DQ200: oddělený olej převodovky a mechatroniky',kind:copy[3],action:{query:'Výměna oleje DSG DQ200 mechatronika a převodovka'}}];
      } else if (czech && /^(?:elektrick\w* sedadl\w*|pamet poloh\w* sedadl\w*|bederni oper\w*)(?: |$)/.test(q)) {
        visibleHints = [{label:'Elektrické sedadlo: nastavení, paměť a bederní opěrka',kind:copy[3],action:{query:'Elektrické sedadlo s pamětí nereaguje'}}];
      } else if (czech && /^(?:(?:servis |udrzba )?ets[i]? rem\w*|remen starter gen\w*)(?: |$)/.test(q)) {
        visibleHints = [{label:'Mild hybrid eTSI a e-TEC: řemen startér-generátoru',kind:copy[3],action:{query:'Servis eTSI řemen startér generátoru 48v'}}];
      } else if (czech && /^(?:vyhrivan\w* celni skl\w* bez drat\w*|klimatick\w* celni skl\w*)(?: |$)/.test(q)) {
        visibleHints = [{label:'Vyhřívané čelní sklo bez drátků',kind:copy[3],action:{query:'Vyhřívané čelní sklo bez drátků nehřeje'}}];
      } else if (specificService) {
        visibleHints = [{label:specificService.label,kind:copy[3],action:{query:value}}];
      } else if (roadSound) {
        visibleHints = [{label:roadSound.label,kind:copy[3],action:{query:roadSound.query || value}}];
      } else if (modelHint) {
        const name = modelHint[1];
        const make = /^(?:octavia|fabia|superb|kodiaq|enyaq)$/.test(name) ? 'Škoda' : name==='formentor' ? 'CUPRA' : 'Volkswagen';
        const model = make+' '+name[0].toUpperCase()+name.slice(1)+(modelHint[2] ? ' '+modelHint[2].toUpperCase() : '');
        visibleHints = [{label:model+': servis a podmínky',kind:'',action:{query:model}}];
      } else if (years.length) {
        caption.textContent = yearCaption;
        list.setAttribute('aria-label',yearCaption);
        list.classList.add('advisor-year-options');
        visibleHints = years.map(year=>({label:year,kind:'',action:{query:year}}));
      } else if (czech && (lampPrefix.test(typed) && typed!=='zar' || /^[žŽ]/.test(value.trim()) && /^(?:za|zar)$/.test(typed))) {
        const label = 'Osvětlení vozu';
        caption.textContent = label;
        list.setAttribute('aria-label',label);
        visibleHints = lampChoices.map(([name,query])=>({label:name,kind:'',action:{query}}));
      } else if (czech && /^gum[ayu]?$/.test(typed) && tyrePrefix.test(typed)) {
        const label = 'Pneumatiky';
        caption.textContent = label;
        list.setAttribute('aria-label',label);
        visibleHints = tyreChoices.map(([name,query])=>({label:name,kind:'',action:{query}}));
      } else if (czech && smellPrefix.test(typed)) {
        const label = 'Odkud jde zápach?';
        caption.textContent = label;
        list.setAttribute('aria-label',label);
        visibleHints = smellChoices.map(([name,query])=>({label:name,kind:'',action:{query}}));
      } else if (idHint) {
        const service = volkswagenIdService(idHint[1]);
        caption.textContent = copy[0];
        list.setAttribute('aria-label',copy[0]);
        visibleHints = [{label:service.title,kind:service.description,action:{href:service.href}}];
        if (typed==='id' && vinGuide) visibleHints.push({label:'Identifikace mého vozu – VIN',kind:copy[3],action:{guide:vinGuide.getAttribute('href')}});
        if (typed!=='id') visibleHints.push({label:'Volkswagen ID.'+(idHint[1] || '')+': kontrolky a výstrahy',kind:copy[3],action:{href:'../rady-pro-ridice/kontrolky-volkswagen/'}});
      } else if (brandHint) {
        const [,name,service,guide] = brandHint;
        caption.textContent = copy[0];
        list.setAttribute('aria-label',copy[0]);
        visibleHints = [
          {label:'Servis '+name+(typed==='vw' ? ' (VW)' : ''),kind:serviceConfig.label,action:{href:'../'+service+'/'}},
          {label:name+(typed==='vw' ? ' (VW)' : '')+': kontrolky a výstrahy',kind:copy[3],action:{href:'../rady-pro-ridice/kontrolky-'+guide+'/'}}
        ];
      } else if (audiModel) {
        caption.textContent = 'Audi '+audiModel;
        list.setAttribute('aria-label',caption.textContent);
        visibleHints = [
          {label:'Audi '+audiModel+': servis a podmínky',kind:'',action:{query:'Servis Audi '+audiModel}},
          {label:'Servis Audi',kind:serviceConfig.label,action:{href:'../servis-audi/'}},
          {label:'Audi: kontrolky a výstrahy',kind:copy[3],action:{href:'../rady-pro-ridice/kontrolky-audi/'}}
        ];
      } else if (common) {
        caption.textContent = copy[0];
        list.setAttribute('aria-label',copy[0]);
        visibleHints = common[1].map(([label,query])=>({label,kind:'',action:{query}}));
      } else if (czech && windowPrefix.test(typed)) {
        const label = 'Co dělá boční okno?';
        caption.textContent = label;
        list.setAttribute('aria-label',label);
        visibleHints = windowChoices.map(([name,query])=>({label:name,kind:'',action:{query}}));
      } else if (czech && rubbingPrefix.test(typed)) {
        const label = 'Co přesně drhne?';
        caption.textContent = label;
        list.setAttribute('aria-label',label);
        visibleHints = rubbingChoices.map(([name,query])=>({label:name,kind:'',action:{query}}));
      } else if (/^[pbcu][0-3][0-9a-f]{0,5}$/.test(q)) {
        // Require an explicit selection. Never complete an unknown suffix or
        // change what Enter submits when no suggestion has been highlighted.
        const seen = new Set();
        for (const [code,entry] of codeEntries) {
          if (!code.toLowerCase().startsWith(q) || seen.has(entry)) continue;
          seen.add(entry);
          visibleHints.push({label:code+' · '+entry.querySelector('summary').textContent.trim().replace(/^\S+\s*(?:[·:\/-]\s*)?(?:[PBCU][0-9A-F]{4,6}\s*)?(?:[·:\/-]\s*)?/i,''),kind:copy[10],action:{query:code}});
          if (visibleHints.length === 4) break;
        }
      } else {
        const choices = (topic?.choices || []).map(([label,query])=>({label,kind:'',action:{query},names:[words(label)],priority:140}));
        const ranked = [...choices,...entries].map(entry=>({entry,score:rankHint(entry,q,rawPrefix)}))
          .filter(x=>x.score).sort((a,b)=>b.score-a.score);
        const used = new Set();
        for (const {entry} of ranked) {
          const key = words(entry.label);
          if (used.has(key)) continue;
          visibleHints.push(entry); used.add(key);
          if (visibleHints.length === 4) break;
        }
        if (czech && /^(?:za|zar)$/.test(typed) && !rawPrefix.startsWith('zár')) {
          visibleHints=visibleHints.slice(0,3);
          visibleHints.push({label:'Žárovka nebo lampa',kind:'',action:{query:'Žárovka'}});
        }
      }
      if (!(immediate?.drivingAdvice || menu || workshop || focused || topic?.choices?.length)) {
        if (!visibleHints.length && vocabulary && !vocabulary.pass && !vocabulary.driver && !vocabulary.ask && typed.length>=3) {
          visibleHints = [{label:vocabulary.label,kind:copy[3],action:{query:value}},
            ...visibleHints.filter(item=>words(item.label)!==words(vocabulary.label))].slice(0,6);
        } else if (!visibleHints.length) visibleHints=termHints(typed);
      }
      if (!visibleHints.length && typed.length>=4 && /^[a-z ]+$/.test(typed)) {
        const labels=new Set();
        for (const [alias,[,label]] of translations) {
          if (!alias.startsWith(typed) || labels.has(label)) continue;
          labels.add(label);
          visibleHints.push({label,kind:copy[3],action:{query:alias}});
          if (labels.size===5) break;
        }
      }
      if (czech && !visibleHints.length && !immediate && !faultCodes(typed).length && !topic) {
        const label=/\b(?:dvoj|dvou)hmot\w*/.test(typed) ? 'Dvouhmotový setrvačník a jeho příznaky' :
          /\b(?:auto ?hold|autoholt)\b/.test(typed) ? 'Funkce Auto Hold' : '';
        if (label) visibleHints=[{label,kind:ui.guide,action:{query:value}}];
      }
      if (!visibleHints.length && reports.length)
        visibleHints=[{label:reports.map(r=>r.label).join(' • ')+(reports.length===1 && simultaneous.test(value)?' a další potíž':''),kind:ui.guide,action:{query:value}}];
      // Clarify a broad article title while keeping its original click target.
      if (czech && !immediate && visibleHints.length===1 && typed.length>=4) {
        const topics=[
          ['Mechatronika DSG','mechatronika','mechatronik'],
          ['Rameno nápravy','rameno napravy'],
          ['Ložisko kola','lozisko kola'],
          ['Poloosa','poloosa','poloosy'],
          ['Startér cvaká','starter cvaka','starter cvakne'],
          ['Řemen','remen','remen rozvodu'],
          ['Intercooler','intercooler','interkuler'],
          ['SmartLink','smartlink'],
          ['Bluetooth','bluetooth','blutut'],
          ['Lane Assist','lane assist','laneasist'],
          ['Travel Assist','travel assist','travelasist']
        ];
        const match=topics.find(([, ...aliases])=>aliases.some(a=>a.startsWith(typed)));
        const item=visibleHints[0];
        if (match && !fold(item.label).includes(fold(match[0])))
          visibleHints=[{...item,label:match[0]+' – '+item.label}];
      }
      if (!visibleHints.length && czech) {
        const common=[
          [/^(?:posli|potrebuji|hledam) pdf(?: nav\w*)?$/,'Návod v dokumentu PDF','pošli PDF návod'],
          [/^zhaveni bl(?:i(?:k(?:a)?)?)?$/,'Bliká kontrolka žhavení','Bliká kontrolka žhavení'],
          [/^diferak\w*$/,'Diferenciál','diferenciál']
        ].find(([re])=>re.test(typed));
        if (common) visibleHints=[{label:common[1],kind:ui.guide,action:{query:common[2]}}];
      }
      if (!visibleHints.length) {
        const codes=faultCodes(fold(value));
        const address=moduleInfo(fold(value));
        if (codes.length && codes.every(code=>technical.dtc?.[code] || codeEntries.has(code)))
          visibleHints=[{label:codes.slice(0,4).join(' + ')+' – '+shopText('Význam kódů','Code meanings','Fehlercode-Bedeutung'),kind:ui.guide,action:{query:value}}];
        else if (address && !codes.length)
          visibleHints=[{label:address.message.split('.')[0],kind:ui.guide,action:{query:value}}];
      }
      if (!visibleHints.length) return;
      visibleHints.forEach(({label,kind},i)=>{
        const option=document.createElement('div');
        option.id=list.id+'-'+i;
        option.setAttribute('role','option');
        option.setAttribute('aria-selected','false');
        const title=document.createElement('span');
        title.textContent=label;
        option.append(title);
        if (kind) {
          const type=document.createElement('small');
          type.textContent=kind;
          option.append(type);
        }
        option.onmousedown=e=>e.preventDefault();
        option.onclick=()=>pickHint(i);
        list.append(option);
      });
      hintBox.hidden=false;
      field.setAttribute('aria-expanded','true');
    }
    function pickHint(i) {
      if (visibleHints[i]) stats.picked++;
      const row = visibleHints[i];
      if (!row) return;
      const {action,label} = row;
      closeHints();
      if (action.href || action.guide) {
        const href = action.href || guideHref(action.guide,brand.value);
        dialog.close();
        location.assign(new URL(publicServiceHref(href),hub).href);
        return;
      }
      clearTopic();
      field.value = action.query || label;
      if (matchMedia('(pointer: coarse)').matches) field.blur();
      respond(true,action.item ? answer(copy[5],action.item) : undefined);
    }
    // On phones the software keyboard may resize the visual viewport only.
    const viewport = window.visualViewport;
    function fitKeyboard() {
      if (viewport) dialog.style.setProperty('--advisor-height',viewport.height+'px');
    }
    fitKeyboard();
    viewport?.addEventListener('resize',fitKeyboard);
    field.addEventListener('keydown',e=>{
      if (e.isComposing || e.keyCode === 229) return;
      if (e.key === 'Escape') {
        e.preventDefault(); e.stopPropagation();
        if (visibleHints.length) closeHints();
        else if (dialog.open) dialog.close();
        return;
      }
      if (!visibleHints.length) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        const length=visibleHints.length;
        activeHint=activeHint < 0 ? (e.key==='ArrowDown'?0:length-1) : (activeHint+(e.key==='ArrowDown'?1:-1)+length)%length;
        Array.from(list.children).forEach((n,i)=>n.setAttribute('aria-selected',String(i===activeHint)));
        field.setAttribute('aria-activedescendant',list.children[activeHint].id);
        list.children[activeHint].scrollIntoView({block:'nearest'});
      } else if (e.key === 'Enter' && activeHint >= 0) {
        e.preventDefault(); pickHint(activeHint);
      } else if (e.key === 'Tab') closeHints();
    });
    // Mouse and touch selections must survive the input losing focus.
    dialog.addEventListener('pointerdown',e=>{
      // Collapsing the hints moves a centred dialog between pointerdown
      // and pointerup. Let the submit handler close them after the click.
      if (!ask.contains(e.target) && !hintBox.contains(e.target)) closeHints();
    });
    const aiAllowed = ['https://jasservis.cz','https://www.jasservis.cz','https://asistent-web.jasservis-vibe.pages.dev'].includes(location.origin) || /^(?:[a-f0-9]{8}|codex-volitelna-ai-zaloha(?:-v110)?)\.jasservis-vibe\.pages\.dev$/.test(location.hostname);
    const aiBox = document.createElement('div');
    if (aiAllowed) {
      feedback.after(aiBox);
      field.addEventListener('input', () => aiBox.replaceChildren());
      brand.addEventListener('change', () => aiBox.replaceChildren());
    }
    const options = document.createElement('div');
    options.className = 'advisor-choices examples';
    options.setAttribute('role', 'group');
    const request = document.createElement('div');
    request.className = 'advisor-request';
    const fresh = document.createElement('button');
    fresh.className = 'advisor-new';
    fresh.type = 'button';
    fresh.textContent = {cs: 'Nový dotaz', de: 'Neue Frage', en: 'New question'}[language] || 'New question';
    fresh.hidden = true;
    const labelRow = document.createElement('div');
    labelRow.className = 'advisor-query-label';
    const prompt = dialog.querySelector('.prompt');
    prompt.before(labelRow);
    labelRow.append(prompt,fresh);
    feedback.tabIndex = -1;
    feedback.after(options);
    if (czech) {
      extra.insertBefore(request,shortcuts);
    }
    function clearTopic() {
      topic = undefined;
      field.placeholder = defaultPlaceholder;
      request.replaceChildren();
      options.replaceChildren();
    }
    // Keep only structured facts while the dialog is open. Do not retain free text.
    let facts=new Set(), locked, previous, lastGuide;
    const tools=document.createElement('details');
    tools.className='advisor-tools';
    const heading=document.createElement('summary');
    heading.textContent=shopText('Vybrat problém nebo režim','Choose a problem or mode','Problem oder Modus wählen');
    heading.style.cssText='cursor:pointer;min-height:44px;padding:12px 0;color:#ffb579;font-weight:700;box-sizing:border-box';
    const modes=document.createElement('div');
    modes.value='0'; modes.setAttribute('role','group');
    modes.setAttribute('aria-label',shopText('Podrobnost odpovědi','Level of detail','Detailgrad'));
    modes.style.cssText='background:#181818;color:white;min-height:44px;max-width:100%;font-size:1rem';
    const levels={cs:['Automaticky','Jednoduše','Pro řidiče','Technicky','Mechanik','Diagnostik'],
      en:['Automatic','Simple','Driver','Technical','Mechanic','Diagnostics'],de:['Automatisch','Einfach','Fahrer','Technik','Mechaniker','Diagnose']}[language];
    levels.forEach((label,i)=>{
      const b=document.createElement('button');
      b.type='button'; b.textContent=label;
      b.style.cssText='padding:8px;display:inline-block;font-size:1rem';
      b.setAttribute('aria-pressed',String(i===0));
      if (!i) b.style.color='#ffb579';
      b.onclick=()=>{
        modes.value=String(i);
        for(const other of modes.children){
          other.setAttribute('aria-pressed',String(other===b));
          other.style.color=other===b?'#ffb579':'white';
        }
        describeMode();
      };
      modes.append(b);
    });
    const flowButtons=document.createElement('div'),actions=document.createElement('div');
    flowButtons.className=actions.className='examples';
    const control=(parent,label,run)=>{
      const b=document.createElement('button');
      b.type='button'; b.textContent=label; b.onclick=run;
      b.style.display='inline-block'; parent.append(b);
      return b;
    };
    for (const row of flows.values()) {
      control(flowButtons,row[1],()=>{
        tools.open=false;
        clearTopic();
        field.value=row[1];
        respond(true,guided(row));
      });
    }
    const note=document.createElement('p');
    function describeMode() {
      note.textContent=Number(modes.value)>=4 ? shopText('Uveďte celý kód, jednotku, HW/SW a podmínky měření. Bez podkladů nepotvrdíme hodnoty výrobce.',
        'Include the full code, module, HW/SW and test conditions. Specifications require documentation.',
        'Vollständigen Code, Steuergerät, HW/SW und Messbedingungen angeben. Sollwerte erfordern Unterlagen.') :
        shopText('Vyberte, co pozorujete. Pište až po bezpečném zastavení.','Choose a symptom. Only type when safely stopped.','Symptom wählen. Nur bei sicherem Halt tippen.');
    }
    modes.onchange=describeMode;
    describeMode();
    tools.append(heading,modes,note,flowButtons);
    ask.after(tools);
    options.after(actions);
    actions.hidden=true;
    const copyLabel=shopText('Kopírovat odpověď','Copy answer','Antwort kopieren');
    const copyButton=control(actions,copyLabel,async()=>{
      try { await navigator.clipboard.writeText(feedback.innerText); copyButton.textContent=shopText('Zkopírováno','Copied','Kopiert'); }
      catch { const r=document.createRange(); r.selectNodeContents(feedback); const sel=getSelection(); sel.removeAllRanges(); sel.addRange(r); }
    });
    const back=control(actions,shopText('Předchozí otázka','Previous question','Vorige Frage'),()=>{
      if (!previous || locked) return;
      const saved=previous;
      reset(); clearTopic();
      previous=undefined;
      feedback.textContent=saved.message;
      topic=saved.topic;
      showTopic();
      field.value=''; field.focus();
      fresh.hidden=false;
    });
    if(czech) control(actions,'Souhrn pro servis',()=>{
      field.value='Souhrn pro servis';
      respond(true);
    });
    const helpful=control(actions,shopText('Pomohlo','Helpful','Hilfreich'),()=>vote('helpful'));
    const unhelpful=control(actions,shopText('Nepomohlo','Not helpful','Nicht hilfreich'),()=>vote('unhelpful'));
    function vote(key) {
      stats[key]=(stats[key]||0)+1;
      helpful.disabled=unhelpful.disabled=true;
      (key==='helpful'?helpful:unhelpful).textContent=shopText('Děkujeme','Thank you','Danke');
      dialog.dispatchEvent(new CustomEvent('advisor-counts',{detail:{...stats},bubbles:true}));
    }
    function traffic(q,prior){
      const value=q.replace(/^(?:co znamena|co je|jak vypada|ukaz mi|je tam|vidim|mam tam) /,'').replace(/^(?:dopravni )?znack[au] /,'').replace(/ jaka je to znacka$/,'');
      const rules=[
        ['B2',/^(?:b ?2|(?:cerveny kruh|cervene kolecko) s bilym (?:vodorovnym )?(?:pruhem|pasem)|zakaz vjezdu s bilym pruhem)$/,'Zákaz vjezdu všech vozidel. Z tohoto směru byste vjeli do jednosměrky proti provozu.'],
        ['B1',/^(?:b ?1|zakaz vjezdu (?:vsech vozidel )?v obou smerech|bily kruh s cervenym okrajem)$/,'Zákaz vjezdu všech vozidel v obou směrech.'],
        ['B28',/^(?:b ?28|zakaz zastaveni|modry kruh s cervenym krizem)$/,'Zákaz zastavení. Nesmíte ani krátce zastavit pro cestující. Zastavení vynucené provozem je výjimkou.'],
        ['B29',/^(?:b ?29|zakaz stani|modry kruh s jednou cervenou carou)$/,'Zákaz stání. Zastavit smíte jen na nezbytnou dobu pro okamžitý nástup, výstup, naložení nebo vyložení, pokud tomu nic dalšího nebrání.'],
        ['P2',/^(?:p ?2|hlavni (?:silnice|pozemni komunikace)|zluty kosoctverec)$/,'Hlavní pozemní komunikace. Průběh hlavní silnice může upřesnit dodatková tabulka.'],
        ['P4',/^(?:p ?4|dej prednost(?: v jizde)?|trojuhelnik spickou dolu)$/,'Dej přednost v jízdě. Samotná značka nevyžaduje vždy zastavení.'],
        ['P6',/^(?:p ?6|stopka|stuj dej prednost v jizde|cerveny osmiuhelnik|stop)$/,'Stůj, dej přednost v jízdě. Před vjezdem do křižovatky zastavte tam, odkud máte náležitý rozhled, a dejte přednost.'],
        ...['primo','vpravo','vlevo'].map((v,i)=>['C2'+'abc'[i],new RegExp('^(?:c ?2 ?'+'abc'[i]+'|prikazany smer jizdy '+v+'|modry kruh s bilou sipkou '+v+')$'),'Přikázaný směr jízdy '+['přímo','vpravo','vlevo'][i]+'. '+['Pokračujte rovně. Nesmíte odbočit vpravo ani vlevo.','Musíte odbočit vpravo. Rovně ani vlevo jet nesmíte.','Musíte odbočit vlevo. Rovně ani vpravo jet nesmíte.'][i]])
      ];
      const direction=value.replace(/ (?:dopravni )?znack[au]$/,'').replace(/^(?:prikazany smer(?: jizdy)?|prikazane smery(?: jizdy)?|prikaz smeru(?: jizdy)?)(?= |$)/,'').trim();
      if(direction!==value && !direction && /^prikaz/.test(value)){
        return {ids:['C2a','C2b','C2c'],msg:'Musíte jet ve směru šipky. Kam ukazuje? Klepněte na značku pro zvětšení. Pokud má značka více šipek, tyto tři ukázky jí neodpovídají.'};
      }
      if((direction!==value && /^prikaz/.test(value)) || prior==='direction'){
        const arrow=direction.replace(/^sipka /,'');
        if(/^(?:rovne|primo|nahoru)$/.test(arrow))return traffic('c2a');
        if(/^(?:doprava|vpravo)$/.test(arrow))return traffic('c2b');
        if(/^(?:doleva|vlevo)$/.test(arrow))return traffic('c2c');
      }
      if(q==='stop')return;
      if(prior==='speed'&&/^(?:5|[1-9]0|1[0-5]0)$/.test(q))return traffic('omezeni rychlosti '+q);
      const speed=value.match(/^(?:nejvyssi dovolena rychlost|omezeni rychlosti|cerveny kruh s cislem) (5|[1-9]0|1[0-5]0)$/);
      if(speed)return {ids:['B20a-'+speed[1]],msg:'B 20a. Nejvyšší dovolená rychlost je '+speed[1]+' kilometrů za hodinu.'};
      if(/^(?:b ?20 ?a|nejvyssi dovolena rychlost)$/.test(value))return {ids:[],msg:'B 20a označuje nejvyšší dovolenou rychlost. Jaké číslo je v kruhu?'};
      let ids;
      const rule=rules.find(r=>r[1].test(value));
      if(rule)ids=[rule[0]];
      else if(/^(?:zakaz vjezdu(?: vsech vozidel)?)$/.test(value))ids=['B2','B1'];
      else if(prior==='sign'){
        if(/^(?:je tam |ma )?(?:bily |s bilym )?(?:vodorovny |vodorovnym )?(?:pruh|pruhem|pas|pasem)$/.test(q))ids=['B2'];
        if(/^(?:bez pruhu|bily stred|bile kolecko|cerveny okraj)$/.test(q))ids=['B1'];
      }
      if(!ids)return;
      const msg=ids.length===2?'Do zákazu nevjíždějte. Je uprostřed bílý vodorovný pruh, nebo je celý střed bílý?':ids[0]+'. '+rules.find(r=>r[0]===ids[0])[2];
      return {ids,msg};
    }
    let signView;
    function closeSign(){
      if(!signView)return;
      const view=signView;
      signView=undefined;
      if(view.open)view.close();
      view.remove();
    }
    function largeSign(svg,title,description){
      closeSign();
      const view=document.createElement('dialog');
      signView=view;
      view.setAttribute('aria-label','Dopravní značka '+title);
      view.style.cssText='position:fixed;inset:0;box-sizing:border-box;width:100%;height:100%;height:100dvh;max-width:none;max-height:none;margin:0;border:0;border-radius:0;color:white;background:#141414;padding:calc(6px + env(safe-area-inset-top)) calc(8px + env(safe-area-inset-right)) calc(8px + env(safe-area-inset-bottom)) calc(8px + env(safe-area-inset-left));display:flex;flex-direction:column;gap:6px;overflow:auto;font:18px/1.35 system-ui,sans-serif';
      const bar=document.createElement('div');
      bar.style.cssText='display:flex;gap:15px;align-items:center;flex:none;color:white';
      const exit=document.createElement('button');
      exit.type='button';
      exit.textContent='← Zpět';
      exit.style.cssText='position:static;width:auto;min-height:48px;color:#171717;background:#ff862c;font:bold 20px system-ui;padding:6px 16px;border:0;border-radius:10px';
      exit.onclick=()=>view.close();
      bar.append(exit,title);
      const note=document.createElement('div');
      note.style.cssText='text-align:center;flex:none;max-height:30%;overflow:auto;color:white;font:18px/1.35 system-ui,sans-serif';
      note.textContent=description;
      const picture=svg.cloneNode(true);
      picture.style.cssText='width:100%;height:0;min-height:90px;max-width:none;max-height:none;flex:1 1 0;display:block';
      picture.setAttribute('preserveAspectRatio','xMidYMid meet');
      picture.removeAttribute('data-sign');
      view.append(bar,picture,note);
      view.onclose=()=>{
        if(signView!==view)return;
        closeSign();
        if(dialog.open)field.focus({preventScroll:true});
      };
      (dialog.open ? dialog : document.body).append(view);
      view.showModal();
    }
    function drawSigns(box,ids,description,expand=true){
      const row=document.createElement('span');

      row.style.cssText='display:flex;justify-content:center;flex-wrap:wrap;gap:12px;margin:12px auto';
      for(const id of ids){
        const item=document.createElement('button');
        item.type='button';
        item.setAttribute('aria-label','Zvětšit značku '+id.split('-')[0]);
        item.style.cssText='display:grid;justify-items:center;gap:5px;background:#171717;color:white;border:0;border-radius:8px;padding:4px;width:auto;cursor:pointer;font:bold 17px sans-serif';
        const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
        svg.setAttribute('viewBox','0 0 100 100');
        svg.setAttribute('role','img');
        svg.setAttribute('aria-label',id==='B2'?'Červený kruh s bílým vodorovným pruhem':id==='B1'?'Bílý kruh s červeným okrajem':id);
        svg.setAttribute('data-sign',id);
        svg.style.cssText='width:min(30vw,130px);height:min(30vw,130px);display:block';
        function shape(tag,attrs){
          const n=document.createElementNS(svg.namespaceURI,tag);
          for(const [k,v] of Object.entries(attrs))n.setAttribute(k,v);
          svg.append(n);
        }
        const red='#cd1022',blue='#064ca2',white='#fff';
        const circle=(r,fill)=>shape('circle',{cx:50,cy:50,r,fill});
        function label(t,size,color){shape('text',{x:50,y:51+size*.33,'text-anchor':'middle','font-size':size,'font-weight':900,'font-family':'sans-serif',fill:color});svg.lastChild.textContent=t}
        if(id==='P2'||id==='P4'||id==='P6'){
          const pts={P2:'50,2 98,50 50,98 2,50',P4:'2,9 98,9 50,93',P6:'30,2 70,2 98,30 98,70 70,98 30,98 2,70 2,30'}[id];
          shape('polygon',{points:pts,fill:id==='P2'?white:red,stroke:id==='P2'?'black':white,'stroke-width':2});
          if(id==='P6')label('STOP',29,white);
          else shape('polygon',{points:id==='P2'?'50,14 86,50 50,86 14,50':'19,19 81,19 50,73',fill:id==='P2'?'#ffcd00':white});
        }else if(id[0]==='C'){
          circle(49,white);circle(47,blue);
          shape('path',{d:'M43 85 V40 H25 L50 12 L75 40 H57 V85Z',fill:white,transform:'rotate('+({C2a:0,C2b:90,C2c:-90}[id])+' 50 50)'});
        }else{
          circle(50,white);circle(49,red);
          if(id==='B2')shape('rect',{x:14,y:40,width:72,height:20,fill:white});
          else if(id==='B28'||id==='B29'){
            circle(39,blue);shape('path',{d:'M20 20L80 80'+(id==='B28'?' M80 20L20 80':''),stroke:red,'stroke-width':9});
          }else{circle(37,white);if(id.includes('-'))label(id.split('-')[1],id.length>7?32:43,'black')}
        }
        const title=id.split('-')[0];
        const explanation=ids.length===1?description:traffic(title.toLowerCase()).msg;
        item.onclick=()=>largeSign(svg,title,explanation);
        item.append(svg);if(ids.length>1)item.append(({C2a:'Přímo',C2b:'Vpravo',C2c:'Vlevo'})[id]||id+' ');row.append(item);
      }
      if(ids.length)box.prepend(row);
      if(expand&&ids.length===1)row.firstChild.click();
    }
    let signQuestion,signUntil=0;
    function clearCase() {
      signQuestion=undefined;
      facts.clear(); locked=previous=lastGuide=undefined; tools.open=false;
      actions.hidden=true;
    }
    // Keep an allowlist of reported observations. Exclude identifiers such as VIN,
    // free-form text, contact details, unconfirmed causes and suggested repairs.
    const factsText=()=>[...facts].map(x=>/^[pbcu][ -]?[0-3][a-f0-9]{3}(?: ?[a-f0-9]{2})?$/i.test(x)?x:x.replace(/^(\d) (\d) (tdi|tsi|tfsi|mpi)$/,'$1.$2 $3')
      .replace(/\b(tdi|tsi|tfsi|mpi|dsg|vw|[pcbu][0-3][a-f0-9]{3}(?:[a-f0-9]{2})?)\b/g,s=>s.toUpperCase())).join(', ');
    function caseSummary() {
      return (facts.size?'Údaje od řidiče – '+factsText():'Zatím nemám konkrétní údaje o voze nebo projevu.')+
        (locked?'\nBezpečnost – '+locked.message:'')+
        '\nPříčina nebyla potvrzena. Servis prosím o ověření.'+
        (!facts.size?' Co přesně auto dělá?':'');
    }
    function amend(q,original) {
      const forget=pattern=>{for(const t of facts) if(pattern.test(t)) facts.delete(t);};
      if (/^(?:ne |spletl jsem se |oprava |neni to )/.test(q)) {
        if (/\b(?:19|20)\d\d\b/.test(q)) forget(/^\d{4}$/);
        if (q.endsWith('benzin')) {forget(/diesel|tdi|nafta/);facts.add('benzín');}
        if (q.endsWith('diesel')) {forget(/benzin|benzín|tsi|mpi/);facts.add('diesel');}
        if (q.endsWith('cervene')) {forget(/žlut/);facts.add('červená kontrolka');}
        if (q.endsWith('zadni')) {forget(/přední|vpredu/);facts.add('zadní kolo');}
        if (q.includes('nedela to pri brzdeni')) forget(/brzdeni/);
      }
      const icon=q.match(/\b(?:zluty kohoutek|zluta ponorka|zluty vrtulnik|oranzovy hrnicek|oranzova krabicka|neco jako (?:motor|pruzina|zarovka|konvicka))$/);
      if(icon && facts.size<32) facts.add('popis symbolu – '+icon[0]);
      if(topic?.label==='Symbol' && /^(?:sviti trvale|trvale sviti|blika|zluta nebo oranzova)$/.test(q)) facts.add(q);
      if(topic?.label==='Okolnosti' && /^(?:pri zapnuti zapalovani|za jizdy)$/.test(q)) facts.add(q);
      const signs=[[/\bnetahne\b/,'ztráta výkonu'],[/\bsviti (?:mi )?motor\b/,'svítí kontrolka motoru'],
        [/\bblika spirala\b/,'bliká spirála'],[/\bmizi voda\b/,'mizí voda'],[/\bnebrzdi\b/,'nebrzdí'],
        [/\bnestartuje\b/,'nestartuje'],[/\b(?:cvaka|cvakne)\b/,'cvakání'],[/\bhuci\b/,'hučení'],
        [/\bklepe\b/,'klepání'],[/\b(?:spatne startuje)\b/,'obtížný start'],[/\bsviti zluty olej\b/,'žlutá kontrolka oleje'],
        [/\bvymenil jsem turbo\b/,'výměna turba'],[/\bvymenil jsem egr\b/,'výměna EGR'],[/\bnova baterie\b/,'nová baterie'],
        [/\bpo vymene rozvodu\b/,'po výměně rozvodů'],[/\bna krizovatce\b/,'na křižovatce'],[/\bpri nabijeni\b/,'při nabíjení']];
      for(const [test,label] of signs) if(test.test(q) && !informational(q) && facts.size<32) facts.add(label);
      // Preserve approved technical tokens, never whole pasted reports, VIN or contact details.
      const id=original.trim();
      if(facts.size<32 && (partPattern.test(id) || toolPattern.test(id) || fluidPattern.test(id))) facts.add(id);
      for(const m of original.matchAll(/\b[pbcu][ -]?[0-3][a-f0-9]{3}(?: ?[a-f0-9]{2})?\b/gi)) {
        const bare=fold(m[0]).replaceAll(' ','');
        facts.delete(bare);
        if(m[0].includes(' ') || m[0].includes('-')) facts.delete(bare.slice(0,5));
        if(facts.size<32) facts.add(m[0]);
      }
      for(const m of original.matchAll(/(?:^|\s)([+-]?\d{1,5}(?:[.,]\d{1,4})?\s*(?:N·m|Nm|mbar|bar|kPa|MPa|mg\/zdvih|g\/s|mA|V|°C|ot\/min|dny|týdny|měsíce))(?=$|[\s,;])/gi))
        if(facts.size<36) facts.add(m[1]);
    }
    function rememberFacts(q) {
      const model=/\b(?:octavia|fabia|superb|kodiaq|karoq|enyaq|golf|passat|polo|tiguan|touareg|touran|transporter|multivan|crafter|caddy|audi [aq][1-8]|leon|formentor|born|id [3457])\b/g;
      const car=q.match(model)?.[0];
      if (/^(?:je to )?(?:jine|druhe|nove) (?:auto|vozidlo)\b/.test(q) || (car && [...facts].some(x=>x.match(model) && x!==car))) {
        clearCase(); if (!topic?.tyres || q.includes('jine auto')) clearTopic(); selectBrand();
      }
      for(const token of [car,...q.match(/\b(?:vw|skoda|volkswagen|audi|seat|cupra|(?:19[89]|20[012])\d|(?:[1-6] \d )?(?:tdi|tsi|tfsi|mpi)|dsg|manual|automat|dq\d{3}|[pbcu][0-3][a-f0-9]{3}(?:[a-f0-9]{2})?|vpredu|vzadu|vlevo|vpravo|u kola|pod kapotou|pod autem|v kufru|v palubni desce|v motoru|v prevodovce|na volnobeh|pri (?:akceleraci|brzdeni|zataceni|couvani|razeni|rozjezdu)|za studena|za tepla|kazde rano|po (?:zahrati|oprave|vymene (?:oleje|baterie)|nehode|myti|natankovani|aktualizaci)|v tunelu|na dalnici|v garazi|v zime|za deste)\b/g) || []]) {
        if (token && facts.size<24) facts.add(token);
      }
    }
    function caseReply(q) {
      if(czech && /^(?:souhrn|souhrn pro servis|prehled pro servis|shrn pripad)$/.test(q))
        return {...answer(caseSummary()),noTopicAI:true,noIntake:true};
      if (locked && serviceRequest(q)) return locked;
      if (locked && /^(?:a )?(?:(?:muzu|mohu|smim|lze|da se|dojedu|jet)\b.*|kolik (?:to stoji|s tim jeste ujedu)|cena|co ted|objednat se|jak dlouho to trva)$/.test(q)) return locked;
      if (!czech) return;
      if (facts.has('auto nejede') && /^(?:toci|motor toci|starter toci)$/.test(q)) {
        facts.add('startér protáčí motor');
        return guideTurn(brand.value,'auto-nestartuje/','Problém se startem','Startér točí. Motor vůbec nenaskočí, nebo naskočí a hned zhasne?');
      }
      if (facts.has('startér protáčí motor')) {
        const startReply=message=>guideTurn(brand.value,'auto-nestartuje/','Startování',message);
        if (/^(?:dela to )?jen rano$/.test(q)) {
          facts.add('jen ráno');
          return startReply('Potíž je jen ráno. Jde o benzín, nebo naftu?');
        }
        if (/^(?:je to )?(?:nafta|diesel|benzin)$/.test(q)) {
          facts.add(q.endsWith('benzin')?'benzín':'nafta');
          return startReply('Rozumím. Startér točí'+(facts.has('jen ráno')?' a potíž je jen ráno':'')+'. Jak dlouho trvá, než motor naskočí?');
        }
        if (/^(?:a )?(?:kolik to stoji|cena|kolik za opravu)$/.test(q))
          return {...answer('Cenu opravy startování zatím nelze určit. Startér točí'+(facts.has('jen ráno')?', potíž popisujete jen ráno':'')+(facts.has('nafta')?' u naftového motoru':'')+'. Nejprve je potřeba ověřit příčinu. Ceník uvádí sazby za práci.',{title:'Ceník',href:'../cenik/',description:ui.guide}),noIntake:true,noTopicAI:true};
      }
      if (!facts.size) return;
      const context=factsText();
      const tell=message=>({...answer(message+' Zadaný kontext – '+context+'.'),noIntake:true,noTopicAI:true});
      if (/^(?:a )?co kdyz to dela jen rano$/.test(q)) return tell('Ještě před prvním startem, při startování, nebo po rozjezdu?');
      if (/^(?:a )?kdyz jsem to uz vymenil$/.test(q)) return tell('Výměna sama nepotvrzuje příčinu. Co přesně se po výměně změnilo?');
      if (/^(?:a )?proc to porad sviti$/.test(q)) return tell('Podle kontrolky samotné příčinu určit nelze. Co přesně hlásí displej?');
      if (/^(?:a )?(?:kde to najdu|jaky vuz resime|co uz vis)$/.test(q)) return tell('Mám tyto údaje z rozhovoru. Který údaj potřebujete dohledat?');
    }
    fresh.onclick = () => {
      clearCase();
      clearTopic();
      field.value = '';
      reset();
      field.focus();
      dialog.scrollTop = 0;
    };
    function showTopic(openRequest = false) {
      if (!topic || (topic.quiet && !openRequest)) return;
      options.setAttribute('aria-label', topic.label + shopText(' – upřesnění',' – details',' – Details'));
      for (const [label, question] of topic.choices || []) {
        if (openRequest || fold(question) === fold(field.value)) continue;
        const button = document.createElement('button');
        button.type = 'button';
        button.textContent = label;
        button.onclick = () => {
          // These are complete questions, independent of any previous answer.
          clearTopic();
          field.value = question;
          respond(true);
        };
        options.append(button);
      }
      if (!topic.request) return;
      const panel = document.createElement('details');
      const summary = document.createElement('summary');
      summary.textContent = 'Vzor e-mailu pro kancelář';
      const hint = document.createElement('p');
      hint.textContent = 'Text zkopírujte a údaje doplňte až v e-mailu. Nic se automaticky neodesílá.' + (topic.note ? ' ' + topic.note : '');
      const body = document.createElement('p');
      body.className = 'advisor-draft';
      const fields = ['Vůz, rok a motor', 'VIN', 'Aktuální nájezd', ...topic.fields];
      body.textContent = ['Dobrý den,', 'mám zájem o ' + topic.request + '.', '',
        ...fields.map(name => name + ' – …'), '',
        'Prosím o návrh dalšího postupu, orientační cenu a možný termín.', 'Děkuji.'].join('\n');
      const copy = document.createElement('button');
      copy.type = 'button';
      copy.textContent = 'Zkopírovat text';
      const copied = document.createElement('span');
      copied.setAttribute('aria-live', 'polite');
      copy.onclick = async () => {
        try {
          await navigator.clipboard.writeText(body.textContent);
          copied.textContent = 'Zkopírováno. Doplňte údaje v e-mailu.';
        } catch {
          const selection = window.getSelection();
          if (selection) {
            const range = document.createRange();
            range.selectNodeContents(body);
            selection.removeAllRanges();
            selection.addRange(range);
          }
          copied.textContent = 'Vybraný text zkopírujte ručně.';
        }
        if (panel.open && panel.isConnected) copied.scrollIntoView({block:'nearest'});
      };
      panel.append(summary, hint, body, copy, copied);
      panel.addEventListener('toggle', () => {
        if (panel.open && panel.isConnected && !openRequest) panel.scrollIntoView({block:'nearest'});
      });
      panel.open = openRequest;
      request.append(panel);
    }

    let turn = 0;
    function reset() {
      closeSign();
      dialog.querySelector('.case-alert')?.remove();
      actions.hidden=true; tools.hidden=false;
      turn++;
      dialog.querySelector('.advisor-contact-miss')?.remove();
      aiBox.replaceChildren();
      closeHints();
      extra.open = false;
      extra.hidden = false;
      fresh.hidden = !field.value.trim() && !topic;
      feedback.textContent = '';
      links.replaceChildren();
      options.replaceChildren();
      request.replaceChildren();
      suggestions.hidden = false;
    }
    async function respond(fromButton = false, pickedAnswer) {
      if (topic?.choices?.length && !field.value.trim() && feedback.textContent) { field.focus(); return; }
      const priorSign=performance.now()<signUntil ? signQuestion : undefined;
      signQuestion=undefined;
      const before=lastGuide;
      tools.open=false;
      reset();
      if (field.value.length > maxQuestionLength) {
        clearTopic();
        suggestions.hidden = true;
        feedback.textContent = questionTooLong;
        return;
      }
      typedQuestion = field.value;
      let query = foldSearchInput(field.value);
      if (!pickedAnswer && diagNames.includes(query)) {
        clearTopic();
        suggestions.hidden = true;
        extra.hidden = true;
        drawHints(field.value);
        field.focus({preventScroll:true});
        return;
      }
      // Evaluate the driver's actual words before a saved topic can rewrite them.
      const customer = normalizeCustomerQuery(query);
      rememberFacts(query);
      if (czech) {
        amend(query,field.value);
        if (query==='auto nejede') facts.add(query);
        if (query.includes('pasik')) facts.add('Volkswagen Passat');
        if (query.includes('couvani') && query.includes('za tepla')) facts.add('při couvání za tepla');
      }
      const brakeQuery = brakeFollowup(topic,customer);
      const sign=czech&&!pickedAnswer ? traffic(fold(field.value),fromButton?undefined:priorSign) : undefined;
      const signReply=sign ? {...answer(sign.msg),noTopicAI:true,noIntake:true,signIds:sign.ids} : undefined;
      const priority = incidentPriority(field.value,brand.value) || damagedCharging(field.value,brand.value) || signReply || separateWarning(field.value,brand.value) || current12vWarning(field.value,brand.value) || (topic || pickedAnswer || locked ?
        drivingPriority(customer, brand.value, criticalDrivingWarning(customer, brand.value)) ||
          (brakeQuery ? criticalDrivingWarning(fold(brakeQuery),brand.value).result : undefined) : undefined);
      const follow=priority ? undefined : caseReply(query);
      const next = priority || follow || wantsAdviceDirectory(customer) || (czech && vinInput(field.value)) ? undefined : continuation(topic, query) || (czech && topic && continuation(topic, customer));
      if (!next && czech && /^(?:chci |prosim o |potrebuji )?(?:nabidku|nabidka|poptavka|poptavku|cenovou nabidku|objednat se)$/.test(query)) {
        query = 'chci se objednat';
      }
      if (next?.query && !priority) {
        field.value = next.query;
        query = fold(next.query);
      }
      if (query.length < 2) {
        feedback.textContent = ui.more_detail;
        return;
      }
      const current = turn;
      const submitted = field.value;
      suggestions.hidden = true;
      feedback.textContent = ui.loading;
      try {
        let result;
        if (priority) {
          clearTopic();
          result = priority;
        } else if (follow) {
          result=follow;
        } else if (next?.checkedOilLevel) {
          result = {...answer('Při správné hladině olej nedolévejte. Pokud žlutá kontrolka svítí dál nebo bliká, ověřte přesné hlášení v návodu a domluvte kontrolu. Při výstraze tlaku oleje nebo pokynu STOP bezpečně zastavte, vypněte motor a dál nejeďte.',
            {title:'Žlutá olejnička',href:guideHref('../rady-pro-ridice/oleje/#zluta-olejnicka',brand.value),description:ui.guide}),
            oilLevel:true,noIntake:true,noTopicAI:true};
        } else if (next?.startTemperature) {
          result = {...answer('Rozumím, problém se startem se projevuje ' + (/(?:studena|rano|noci)/.test(next.startTemperature) ? 'za studena' : /tepla/.test(next.startTemperature) ? 'za tepla' : 'po delším stání') +
            (topic.startMode ? '. ' + startQuestions[topic.startMode] : topic.startClick ? '. Samotné cvaknutí nepotvrdí vadnou baterii ani startér. Pohasnou při cvaknutí kontrolky?' :
              '. Co přesně se při pokusu o start děje: je ticho, vůz jen cvakne, nebo startér točí a motor nenaskočí?'),
            {title:'Auto nestartuje',href:guideHref('../rady-pro-ridice/auto-nestartuje/',brand.value),description:ui.guide}),clarification:topic,noIntake:true,noTopicAI:true};
        } else if (next?.repeatScope) {
          result = scopeAnswer(topic.mixedScope);
        } else if (next?.prepare) {
          result = answer('K poptávce připojte VIN a aktuální nájezd. Další údaje najdete v připraveném textu. Termín potvrdí kancelář servisu.', booking);
        } else if (next?.diagnosticVisit) {
          const duration = await publishedPrice('polozka-diagnostika-odis').catch(()=>null);
          const range = duration?.unit ? shopText(
            'Ceník uvádí rozsah základní diagnostiky ODIS: ', 'The price list gives the scope of basic ODIS diagnostics as ',
            'In der Preisliste steht für die ODIS-Basisdiagnose: ') + duration.unit + '. ' : '';
          result = answer(range + shopText(
            'To není záruka délky návštěvy. Možnost počkat na místě i volný termín potvrdí kancelář předem podle rozsahu práce.',
            'That does not guarantee the length of the visit. The office will confirm the appointment and whether you can wait on site.',
            'Das ist keine Zusage zur Dauer des Besuchs. Ob Sie vor Ort warten können und welcher Termin frei ist, bestätigt das Büro vorab.'),
            booking,odisPrice().items[0]);
        } else if (next?.message) {
          result = next.contact ? answer(next.message, booking, topic.codeTopic && diagnosticService) :
            answer(next.message, topic.codeTopic ? diagnosticService : serviceLink('cenik'), booking);
        } else if (next?.rate) {
          result = answer(next.rate.message, next.rate.item, booking);
        } else {
          clearTopic();
          result = pickedAnswer || await lookup(query, brand.value, field.value, true);
          if (czech && result.items[0]?.href === '../cenik/#polozka-diagnostika-odis' && costWords.test(query)) {
            const price = await publishedPrice('polozka-diagnostika-odis').catch(() => null);
            if (price) result = {...result,message:[result.message,'Cena základní diagnostiky ODIS: '+price.value+' včetně DPH ('+price.unit+').'].filter(Boolean).join(' ')};
          }
        }
        let {items,message} = result;
        if (current !== turn) return;
        // Never alter the stored warning or propagate secondary symptoms to a later turn.
        if (czech && result.drivingAdvice && simultaneous.test(submitted)) {
          const second=otherSymptoms(reportedSymptoms(submitted),items[0]?.href);
          if (second) message+='\nDalší hlášená potíž – '+second+'. Souvislost zatím není potvrzená.';
        }
        if (result.drivingAdvice || result.emergency) locked=result;
        else if (items.length && message!==ui.zero && message!==local.related) locked=undefined;
        if (result.directory) {
          showDirectoryMessage(feedback,message);
          links.append(directoryRow(result.directory));
          if (fromButton) feedback.focus({preventScroll:true});
          dialog.scrollTop = 0;
          return;
        }
        tools.hidden=!!(result.drivingAdvice || result.emergency);
        const ordinaryMiss = !items.length && message === ui.zero;
        if (!items.length && message === ui.zero && help.miss) {
          message = help.miss;
          items = [diagnosticService, booking].filter(Boolean);
        }
        if (result.clarification?.guideTurn) topic = result.clarification;
        else if (czech && !next?.prepare && !next?.message && !next?.rate && !next?.diagnosticVisit && message !== help.miss && message !== local.related) {
          topic = next?.remember || nextTopic(normalizeCustomerQuery(query), result);
          if (topic && items[0]?.href.startsWith('../cenik/#polozka-')) {
            topic.rate = {item:items[0], message:message || 'Cena podle ceníku J&S SERVIS.'};
          }
        }
        if (!result.drivingAdvice && !result.scopeOnly && items[0]?.href.endsWith('#polozka-diagnostika-odis'))
          topic = {...topic,diagnosticId:'diagnostika-odis'};
        const best = items[0];
        const slug = best?.href.match(/\/rady-pro-ridice\/([a-z0-9-]+)\//)?.[1];
        // Never present a generic oil-pressure summary for a level warning.
        const summary = best?.summary && !best.href.includes('#') && !best.summary.includes(local.boilerplate)
          ? best.summary : '';
        const ambiguous = items.length > 1 && best.score !== undefined && best.score === items[1].score;
        showMessage(feedback,message || (ambiguous ? local.choose : best?.section ? local.found : replies[slug] || summary || local.found),result.emergency);
        if (result.drivingAdvice || result.emergency) {
          const banner=document.createElement('strong');
          banner.textContent=shopText('Bezpečnostní upozornění','Safety warning','Sicherheitshinweis');
          banner.style.display='block';
          banner.className='case-alert'; feedback.before(banner);
          extra.hidden=true;
        } else {
          previous=before;
          actions.hidden=false;
          back.hidden=!previous || !!locked;
          copyButton.textContent=copyLabel;
          helpful.disabled=unhelpful.disabled=false;
          helpful.textContent=shopText('Pomohlo','Helpful','Hilfreich');
          unhelpful.textContent=shopText('Nepomohlo','Not helpful','Nicht hilfreich');
          const level=Number(modes.value);
          if(czech && level>0 && level<4 && faultCodes(query).length===1 && !result.drivingAdvice && !result.emergency && /^[pbcu][0-3][a-f0-9]{3}$/.test(query) && technical.dtc[query.toUpperCase()]) {
            const code=query.toUpperCase();
            const general=technical.dtc[code];
            const summary=level===1?'Tento kód sám neříká, co vyměnit. Ukažte servisu celý výpis a popište, co auto dělá.':
              level===2?'Poznamenejte si, kdy se potíž objevila a zda svítí další kontrolky. Kód sám neurčuje vadný díl.':
              'Jde o obecný význam. Ověřte úplný kód, stav záznamu a podmínky uložení v příslušné jednotce.';
            const detail=document.createElement('details');
            const title=document.createElement('summary');
            title.textContent='Podrobnosti ke kódu';
            detail.append(title,feedback.innerText);
            feedback.replaceChildren(code+' – '+general+'. '+summary,detail);
          }
          if (level>=4 && (faultCodes(query).length || moduleInfo(query))) {
            const info=document.createElement('p');
            info.textContent=level===4 ? shopText('Pro měření uveďte motor, měřicí bod, provozní podmínky a jednotky.','Include engine, measuring point, conditions and units.','Motor, Messpunkt, Bedingungen und Einheiten angeben.') : note.textContent;
            feedback.append(info);
          }
        }
        if(result.signIds){
          drawSigns(feedback,result.signIds,result.message);
          if(result.signIds.length!==1){
            signQuestion=result.signIds.length===3?'direction':result.signIds.length===2?'sign':'speed';
            signUntil=performance.now()+120000;
          }
        }
        lastGuide=topic?.guideTurn ? {topic,message:feedback.textContent} : undefined;
        if (ordinaryMiss && czech) {
          const nextStep=guided(flows.get('-'));
          if(nextStep) {
            feedback.prepend('Výraz jsem spolehlivě nerozpoznal. ');
            topic=nextStep.clarification;
          }
        }
        if (ordinaryMiss && adviceEmail) {
          // A blank, editable template only. Do not copy the query or the VIN.
          const contact = adviceEmail.cloneNode(true);
          contact.hidden = false;
          contact.removeAttribute('data-warning-search-feedback');
          contact.style.overflowWrap = 'anywhere';
          feedback.parentNode.insertBefore(contact,feedback.nextSibling);
          contact.className = 'advisor-contact-miss';
        }
        suggestions.hidden = !!items.length || !!topic?.choices?.length;
        // Keep the most relevant guide first. Preserve explicit warnings, codes,
        // prices and ambiguous choices instead of turning them into a booking.
        const check = local.checkBookings?.[slug];
        if (check && booking && !ambiguous && !message && best.score > 0) {
          const featured = [best, check, booking];
          const urls = new Set(featured.map(item => item.href));
          items = [...featured, ...items.filter(item => !urls.has(item.href))];
        }
        const shown = items.slice(0, 3);
        function addResult(item) {
          const row = resultLink(item.href, item.title, item.description, item.image);
          if (!item.image) row.querySelector('small').remove();
          links.append(row);
        }
        shown.forEach(addResult);
        if (result.registryVin) {
          const row=document.createElement('li');
          registryControl(result.registryVin,row,()=>current===turn && dialog.open && vinInput(field.value)?.vin===result.registryVin);
          links.prepend(row);
        }
        if (czech || topic?.guideTurn) {
          if (pickedAnswer && topic && !result.clarification?.guideTurn) topic.quiet = true;
          showTopic(next?.prepare);
          if (topic?.choices?.length && !topic.quiet && !next?.prepare && !next?.message) {
            field.value = '';
            if (topic.awaitTyreSize) field.placeholder = 'Např. 17 nebo 225/45 R17';
          }
          if (next?.prepare) extra.open = true;
        }
        if (pickedAnswer) {
          field.value = '';
          field.placeholder = {cs:'Napište další dotaz',en:'Type another question',de:'Weitere Frage eingeben'}[language];
        }
        // Missing or weak matches only. Suggestions, clarifications and urgent
        // answers are entirely owned by the existing assistant.
        const weakMatch = message === local.related && !result.clarification && !result.noTopicAI;
        if (aiAllowed && (ordinaryMiss || weakMatch) && !next && !pickedAnswer && !topic?.choices?.length) {
          const base = new URL(panel.dataset.site,hub);
          const selected = brand.value;
          const valid = () => current===turn && dialog.open && field.value===submitted && brand.value===selected;
          import(new URL('wp-content/themes/jasservis-2026/topic-search/fallback-client.mjs?v=6',base).href)
            .then(({offer})=>offer({box:aiBox,question:submitted,lang:language,hub,valid,result,ordinaryMiss,weakMatch}))
            .catch(()=>{});
        }
        if (fromButton) feedback.focus({preventScroll:true});
        dialog.scrollTop = 0;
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
              input.value = submitted;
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
    if(czech && !outsideHub){
      toggle.style.background='#ff913f';
      toggle.style.color='#151515';
      toggle.style.borderColor='#ff913f';
      toggle.style.fontWeight='750';
      showRoadSign=(open)=>{
        const sign=traffic(fold(input.value));
        if(!sign)return false;
        setStatus(sign.msg);
        if(open)toggle.click();
        else drawSigns(status,sign.ids,sign.msg,false);
        return true;
      };
    }
    toggle.hidden = false;
    toggle.onclick = () => {
      signQuestion=undefined;
      reset();
      selectBrand();
      field.value = input.value;
      dialog.showModal();
      if (field.value.trim()) respond();
    };
    dialog.querySelector('.close-advisor').onclick = () => dialog.close();
    dialog.addEventListener('close', () => {
      clearCase();
      clearTopic();
      field.value = '';
      reset();
    });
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
    function typing(composing) {
      reset();
      const writing = !!field.value.trim();
      suggestions.hidden = writing || !!topic;
      tools.hidden=writing;
      fresh.hidden = !topic;
      extra.hidden = writing;
      if (!composing) drawHints(field.value);
    }
    field.addEventListener('input',e=>typing(e.isComposing));
    field.addEventListener('compositionend',()=>typing(false));
    ask.addEventListener('submit', event => {
      event.preventDefault();
      if (matchMedia('(pointer: coarse)').matches) field.blur();
      respond();
    });
    for (const button of suggestions.querySelectorAll('button')) {
      button.onclick = () => {
        clearTopic();
        field.value = button.textContent;
        respond(true);
      };
    }
  }

  async function refresh(delay, submittedVin = '', submitted = false) {
    clearTimeout(timer);
    const requestedRevision = ++revision;
    results.replaceChildren();
    results.hidden = true;
    if (input.value.length > maxQuestionLength) {
      setStatus(questionTooLong);
      return;
    }
    setStatus('');
    const query = foldSearchInput(input.value);
    if (query.length < 2) return;

    if (!submittedVin && showRoadSign?.(submitted)) return;
    if (submittedVin) return search(query, brand.value, requestedRevision, submittedVin);
    timer = setTimeout(() => search(query, brand.value, requestedRevision), delay);
  }

  if (outsideHub) {
    setupAssistant();
    return;
  }
  const submitButton = form.querySelector('button[type="submit"]');
  const searchLabel = submitButton?.textContent;
  const searchDescription = submitButton?.getAttribute('aria-describedby');
  const vinNotice = document.createElement('p');
  vinNotice.id = 'vin-registry-inline-notice';
  vinNotice.textContent='Ověřením odešlete VIN do českého registru vozidel přes Cloudflare. Zobrazíme značku, model a dostupné datum platnosti STK.';
  vinNotice.hidden = true;
  form.after(vinNotice);
  let presentedVin = '', verifyingVin = '';
  function updateVinSubmit() {
    presentedVin = czech && window.fetch && input.value.length <= maxQuestionLength ? vinInput(input.value)?.vin || '' : '';
    vinNotice.hidden = !presentedVin;
    if (!submitButton) return;
    submitButton.toggleAttribute('data-vin-registry-submit', !!presentedVin);
    submitButton.textContent = presentedVin ? 'Ověřit model a platnost STK' : searchLabel;
    submitButton.disabled = !!presentedVin && presentedVin === verifyingVin;
    const described = [searchDescription, presentedVin ? vinNotice.id : ''].filter(Boolean).join(' ');
    if (described) submitButton.setAttribute('aria-describedby',described);
    else submitButton.removeAttribute('aria-describedby');
  }
  updateVinSubmit();
  input.addEventListener('input', () => {updateVinSubmit(); refresh(180);});
  brand.addEventListener('change', () => refresh(0));
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const vin = czech && input.value.length <= maxQuestionLength ? vinInput(input.value)?.vin : '';
    if (vin && vin === presentedVin && submitButton?.textContent.trim() === 'Ověřit model a platnost STK' && !vinNotice.hidden) {
      if (verifyingVin === vin) return;
      verifyingVin = vin;
      updateVinSubmit();
      try { await refresh(0,vin); }
      finally {
        if (verifyingVin === vin) verifyingVin = '';
        updateVinSubmit();
      }
      return;
    }
    updateVinSubmit();
    // Only an explicit submit opens the article. Keep typing and filtering in place.
    if (!czech && input.value.length <= maxQuestionLength && fold(input.value) === 'vin' && vinGuide) {
      clearTimeout(timer);
      location.assign(guideHref(vinGuide.getAttribute('href'), brand.value));
      return;
    }
    refresh(0,'',true);
  });
  panel.hidden = false;
  setupAssistant();
};
if (document.getElementById('warning-search')) window.initJSAdvice(document, location.href);
