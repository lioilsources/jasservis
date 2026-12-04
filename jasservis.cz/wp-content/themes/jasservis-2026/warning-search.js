(() => {
  const panel = document.getElementById('warning-search');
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
  const catalogueLinks = document.querySelectorAll('#najit-kontrolku nav[aria-labelledby="warning-catalogues-title"] a');
  const vinGuide = document.querySelector('#warning-lights a[href*="/identifikace-vozu-vin/"]');
  const stopHelp = document.querySelector('[data-warning-stop-help]');
  const oilPressure = document.querySelector('[data-warning-oil-pressure]');
  const czechAccidentGuide = document.querySelector('[data-warning-accident-czechia]');
  const foreignAccidentGuide = document.querySelector('[data-warning-accident-abroad]');
  const firstStepLinks = new Map(Array.from(document.querySelectorAll('[data-warning-first-step]'), link => {
    const href = link.getAttribute('href');
    return [href.split('#')[0], href];
  }));
  const brandLinks = new Map();
  const guidesByName = new Map();

  function fold(value) {
    return value.normalize('NFD').toLowerCase().replace(/\p{M}/gu, '').replace(/đ/g, 'd')
      .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  }

  for (const link of catalogueLinks) {
    const slug = new URL(link.href).searchParams.get('znacka');
    const name = link.textContent.trim();
    if (!slug) continue;
    brandLinks.set(slug, { name, href: link.getAttribute('href') });
    brand.add(new Option(name, slug));
  }
  for (const [name, selector] of Object.entries(guides)) {
    const link = document.querySelector(selector);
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
      catalogue = fetch(panel.dataset.index)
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
                name,
                colours: readColours(nameWords),
                nameWords: new Set(nameWords),
                searchableWords: new Set(`${name} ${summary}`.split(' ')),
                keywords: (article.keywords ?? []).map(fold),
              };
            });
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
    if (requestedColours.length && requestedColours.every(colour => colour === 'red') &&
        (namesOilSymbol || oilPressureNames.has(name))) {
      return { href, title: oilPressure.getAttribute('aria-label') || oilPressure.textContent.trim() };
    }
    if (requestedColours.every(colour => colour === 'amber') &&
        (oilLevelNames.has(name) || (requestedColours.length && namesOilSymbol))) {
      return { href: href.split('#')[0] + '#article-oil-differences', title: ui.oil_level_guide };
    }
  }

  function guideHref(href, selectedBrand) {
    if (!selectedBrand) return href;
    const url = new URL(href, location.href);
    url.searchParams.set('znacka', selectedBrand);
    return href.split(/[?#]/)[0] + url.search + url.hash;
  }

  function resultLink(href, title, description, image) {
    const item = document.createElement('li');
    const link = document.createElement('a');
    const label = document.createElement('span');
    const name = document.createElement('strong');
    const meta = document.createElement('small');
    link.setAttribute('href', href);
    name.textContent = title;
    meta.textContent = description;
    if (image && /^wp-content\/uploads\/[a-z0-9/_-]+\.(?:svg|png|webp|jpe?g)$/i.test(image)) {
      const icon = new Image(48, 36);
      icon.src = panel.dataset.site + image;
      icon.alt = '';
      icon.loading = 'lazy';
      link.append(icon);
    }
    label.append(name, meta);
    link.append(label);
    item.append(link);
    return item;
  }

  async function search(query, selectedBrand, requestedRevision) {
    if (query === 'vin' && vinGuide) {
      const href = guideHref(vinGuide.getAttribute('href'), selectedBrand);
      results.replaceChildren(resultLink(href, vinGuide.textContent.trim(), ui.guide));
      results.hidden = false;
      setStatus(ui.count.replace('{shown}', '1').replace('{total}', '1'));
      return;
    }
    const words = query.split(' ');
    const requestedColours = readColours(words);
    const terms = words.filter(word => !colourWords.has(word) && (!requestedColours.length || !prefixes.has(word)));
    if (stopHelp && terms.includes('stop') && terms.every(word => stopContext.has(word))) {
      const href = guideHref(stopHelp.getAttribute('href'), selectedBrand);
      results.replaceChildren(resultLink(href, stopHelp.textContent.trim(), ui.guide));
      results.hidden = false;
      setStatus(ui.stop_warning);
      return;
    }
    const accidentGuides = accidentGuidesFor(query);
    if (accidentGuides.length) {
      const links = accidentGuides.map(link =>
        resultLink(guideHref(link.getAttribute('href'), selectedBrand), link.textContent.trim(), ui.guide),
      );
      results.replaceChildren(...links);
      results.hidden = false;
      setStatus(ui.count.replace('{shown}', String(links.length)).replace('{total}', String(links.length)));
      return;
    }
    if (terms.every(word => vagueWords.has(word))) {
      setStatus(ui.more_detail);
      return;
    }

    setStatus(ui.loading);
    try {
      const { warningCards, advice } = await loadCatalogue();
      if (revision !== requestedRevision) return;

      const text = terms.join(' ');
      const families = matchFamilies(text);
      const ranked = warningCards
        .filter(card => !selectedBrand || selectedBrand === card.brand)
        .map(card => ({ card, score: rank(card, text, terms, families, requestedColours) }))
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

      const direct = findOilGuide(terms, requestedColours) ?? findDirectGuide(query, text, requestedColours);
      const directPath = direct?.href.split(/[?#]/)[0];
      const articleWords = [...new Set(words)];
      for (const article of advice) {
        const href = `../rady-pro-ridice/${article.slug}/`;
        if (href === directPath) continue;
        const symptom = symptomMatches.get(article.slug);
        const symptomMatch = symptom?.phrases.some(phrase => containsPhrase(query, phrase));
        const score = symptomMatch ? 250 : rankArticle(article, query, articleWords, requestedColours);
        if (score > 0) {
          const target = symptomMatch && symptom.anchor ? `${href}#${symptom.anchor}` : (firstStepLinks.get(href) ?? href);
          ranked.push({ score, href: guideHref(target, selectedBrand), title: article.title, description: ui.guide });
        }
      }
      ranked.sort((a, b) => b.score - a.score);

      const total = ranked.length + Number(Boolean(direct));
      const limit = 10;
      const displayed = [];
      if (direct) displayed.push(resultLink(guideHref(direct.href, selectedBrand), direct.title, ui.guide));
      for (const { href, title, description, image } of ranked.slice(0, limit - displayed.length)) {
        displayed.push(resultLink(href, title, description, image));
      }
      results.replaceChildren(...displayed);
      results.hidden = !displayed.length;
      const emptyStatus = requestedColours.length ? (ui.no_colour_match ?? ui.zero) : ui.zero;
      setStatus(total ? ui.count.replace('{shown}', String(displayed.length)).replace('{total}', String(total)) : emptyStatus, total === 0);
    } catch {
      if (revision === requestedRevision) setStatus(ui.error);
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
})();
