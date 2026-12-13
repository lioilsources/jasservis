// Without JavaScript the brand links still open the original brand pages.
(() => {
  const root = document.getElementById('warning-lights');
  if (!root) return;
  const get = id => document.getElementById(id);
  const brands = get('advice-brands-title');
  const topics = get('overview');
  const help = root.querySelector('.help-link');
  const change = get('change-brand');
  const all = get('all-topics');
  const maintenance = root.querySelector('.maintenance-links');
  const panels = [...root.querySelectorAll('.sub')];
  const input = get('warning-query');
  const placeholder = input.placeholder;
  const stk = get('overit-stk');
  const label = get('warning-search-label');
  const submit = input.form.querySelector('button[type="submit"]');
  const labelDefault = label.textContent;
  const submitDefault = submit.textContent;
  const enterKeyDefault = input.getAttribute('enterkeyhint');

  const codes = get('chybove-kody');
  const codeLink = root.querySelector('.dtc-shortcut');
  const filter = get('specific');
  const make = get('warning-brand');
  const reset = get('clear');
  const home = root.querySelector('h1 a');
  const feedback = get('zpetna-vazba');
  const current = () => get(location.hash.slice(1));
  const links = [...brands.querySelectorAll('[data-index-brand]')];
  const quick = root.querySelector('.quick-start');
  const emergency = root.querySelector('.road-help');
  const directory = root.querySelector('.full-index');
  const requested = new URLSearchParams(location.search).get('znacka');
  const selected = links.find(link => link.dataset.indexBrand === requested);
  const slug = selected?.dataset.indexBrand || '';

  // A real query string keeps the make when following, sharing or reloading a topic.
  for (const link of links) {
    link.setAttribute('href', '?znacka=' + link.dataset.indexBrand + '#temata');
  }
  if (selected) {
    home.textContent = selected.textContent;
    home.setAttribute('href', '#temata');
    make.value = slug;
    const omit = (selected.dataset.omit || '').split(' ').filter(Boolean);
    for (const link of root.querySelectorAll('.sub a[href*="rady-pro-ridice/"]')) {
      if (omit.includes(link.getAttribute('href').split('rady-pro-ridice/')[1].split('/')[0])) link.hidden = true;
    }
    const catalogue = get('najit-kontrolku').querySelector('nav a[href*="?znacka=' + slug + '"]');
    if (catalogue) {
      for (const section of [topics,quick,get("advice-problems-title")]) {
        section?.querySelector('a[href="#najit-kontrolku"]')?.setAttribute('href', catalogue.getAttribute('href'));
      }
    }
    if (directory) directory.href += '?znacka=' + slug;
    filter.querySelector('label').hidden = true;
    make.hidden = true;
  }

  // Carry only the topic ID and the make. Search text stays on this page.
  for (const link of root.querySelectorAll('#overview a, .sub a')) {
    const href = link.getAttribute('href');
    if (!href.startsWith('../rady-pro-ridice/') || href.includes('?')) continue;
    const url = new URL(href, location.href);
    const topic = link.closest('details[name="topic"], .sub');
    if (slug) url.searchParams.set('znacka', slug);
    if (topic?.id) url.searchParams.set('tema', topic.id);
    link.setAttribute('href', href.split(/[?#]/)[0] + url.search + url.hash);
  }

  const changeLabel = change.textContent;
  const backLabel = root.querySelector('.sectiontop a').textContent;
  const urgentBack = get('rychla-pomoc').querySelector('.sectiontop a');
  for (const back of root.querySelectorAll('.sectiontop a')) {
    back.setAttribute('href', back.closest('.fast-list') && !selected ? '#prehled' : '#temata');
  }

  function render(navigate = false) {
    const target = current();
    const panel = target?.closest('.sub');
    const stkMode = !!stk && target === stk;
    const searching = input.value.trim().length >= 2;
    const showTopics = !!selected || target === get('temata') || target === topics;
    const initial = !showTopics && !panel && !searching && !stkMode;
    codeLink.hidden = !!panel || searching || stkMode;
    if (stk) {
      stk.hidden = !stkMode;
      label.textContent = stkMode ? 'Zadejte VIN pro ověření STK' : labelDefault;
      if (!submit.hasAttribute('data-vin-registry-submit')) submit.textContent = stkMode ? 'Pokračovat' : submitDefault;
      if (stkMode) {
        input.setAttribute('enterkeyhint','go');
        input.setAttribute('autocapitalize','characters');
      } else {
        if (enterKeyDefault) input.setAttribute('enterkeyhint',enterKeyDefault);
        else input.removeAttribute('enterkeyhint');
        input.removeAttribute('autocapitalize');
      }
    }
    input.placeholder = stkMode ? 'VIN (17 znaků)' : panel === codes ? codes.dataset.placeholder : placeholder;
    const shortcuts = !panel && !searching && !stkMode && (!showTopics || selected);
    if (quick) quick.hidden = !shortcuts || showTopics;
    for (const element of [emergency,directory]) if (element) element.hidden = !shortcuts;
    brands.hidden = !initial;
    help.hidden = emergency ? true : !initial;
    all.hidden = !initial;
    if (maintenance) maintenance.hidden = !initial;
    topics.hidden = !showTopics || searching || !!panel || stkMode;
    change.hidden = !selected && !showTopics && !stkMode;
    change.textContent = stkMode ? 'Zpět na Rady pro řidiče' : selected ? changeLabel : backLabel;
    filter.hidden = stkMode || (!searching && (!make.value || !!selected));
    feedback.hidden = !panel;
    root.classList.toggle('in-panel', !!panel && !searching);
    root.classList.toggle('in-stk', stkMode);
    for (const item of panels) item.hidden = searching || item !== panel;
    urgentBack.setAttribute('href', selected || target === get('pomoc-temata') ? '#temata' : '#prehled');
    if (searching) return;
    if (stkMode && navigate) {
      stk.querySelector('h2').focus({preventScroll:true});
      window.scrollTo({top:0, behavior:'instant'});
    } else if (panel && target.matches('details')) {
      target.open = true;
      if (navigate) target.querySelector('summary').focus({preventScroll:true});
      if (!input.matches(':focus')) target.scrollIntoView({block:'start'});
    } else if (navigate) {
      (panel?.querySelector('h2') || (showTopics ? get('topic-heading') : home)).focus({preventScroll:true});
      window.scrollTo({top:0, behavior:'instant'});
    }
  }
  function clearSearch() {
    make.value = slug;
    input.value = '';
    input.dispatchEvent(new Event('input'));
  }
  reset.addEventListener('click', () => {clearSearch(); input.focus();});
  input.addEventListener('input', () => render());
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') {e.preventDefault(); clearSearch();}
  });
  function navigate() {
    if (input.value || make.value !== slug) clearSearch();
    render(true);
  }
  root.addEventListener('click', event => {
    const link = event.target.closest('a[href^="#"]');
    if (link && link.hash === location.hash) {
      event.preventDefault();
      navigate();
    }
  });
  window.addEventListener('hashchange', () => {
    if (!location.hash || current()?.closest('#warning-lights')) navigate();
  });
  window.addEventListener('pageshow', event => {
    if (selected) make.value = slug;
    if (input.value) input.dispatchEvent(new Event('input'));
    else render();
    // The code lookup field sits directly above the linked section.
    if (!event.persisted && current() === codes) window.scrollTo({top:0, behavior:'instant'});
  });
  root.classList.add('hub-ready');
  render();
})();
