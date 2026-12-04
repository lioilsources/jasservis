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
  const panels = [...root.querySelectorAll('.sub')];
  const input = get('warning-query');
  const filter = get('specific');
  const make = get('warning-brand');
  const reset = get('clear');
  const home = root.querySelector('h1 a');
  const feedback = get('zpetna-vazba');
  const current = () => get(location.hash.slice(1));
  const links = [...brands.querySelectorAll('[data-index-brand]')];
  const requested = new URLSearchParams(location.search).get('znacka');
  const selected = links.find(link => link.dataset.indexBrand === requested);
  const slug = selected?.dataset.indexBrand || '';

  // A real query string keeps the make when following, sharing or reloading a topic.
  for (const link of links) {
    link.setAttribute('href', '?znacka=' + link.dataset.indexBrand + '#temata');
  }
  if (selected) {
    home.textContent = selected.textContent;
    home.prepend(selected.querySelector('svg').cloneNode(true));
    home.setAttribute('href', '#temata');
    make.value = slug;
    const catalogue = get('najit-kontrolku').querySelector('nav a[href*="?znacka=' + slug + '"]');
    if (catalogue) topics.querySelector('a[href="#najit-kontrolku"]').setAttribute('href', catalogue.getAttribute('href'));
    for (const link of root.querySelectorAll('#overview a, .sub a')) {
      const href = link.getAttribute('href');
      if (!href.startsWith('../rady-pro-ridice/') || href.includes('?')) continue;
      const [path, anchor] = href.split('#');
      link.setAttribute('href', path + '?znacka=' + slug + (anchor ? '#' + anchor : ''));
    }
    filter.querySelector('label').hidden = true;
    make.hidden = true;
  }

  const changeLabel = change.textContent;
  const backLabel = root.querySelector('.sectiontop a').textContent;
  const urgentBack = get('rychla-pomoc').querySelector('.sectiontop a');
  for (const back of root.querySelectorAll('.sectiontop a')) back.setAttribute('href', '#temata');

  function render(navigate = false) {
    const target = current();
    const panel = target?.closest('.sub');
    const searching = input.value.trim().length >= 2;
    const showTopics = !!selected || target === get('temata') || target === topics;
    const initial = !showTopics && !panel && !searching;
    brands.hidden = !initial;
    help.hidden = !initial;
    all.hidden = !initial;
    topics.hidden = !showTopics || searching || !!panel;
    change.hidden = !selected && !showTopics;
    change.textContent = selected ? changeLabel : backLabel;
    filter.hidden = !searching && (!make.value || !!selected);
    feedback.hidden = !panel;
    root.classList.toggle('in-panel', !!panel && !searching);
    for (const item of panels) item.hidden = searching || item !== panel;
    urgentBack.setAttribute('href', selected || target === get('pomoc-temata') ? '#temata' : '#prehled');
    if (searching) return;
    if (panel && target.matches('details')) {
      target.open = true;
      if (navigate) target.querySelector('summary').focus({preventScroll:true});
      target.scrollIntoView({block:'start'});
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
  window.addEventListener('pageshow', () => {
    if (selected) make.value = slug;
    if (input.value) input.dispatchEvent(new Event('input'));
    else render();
  });
  root.classList.add('hub-ready');
  render();
})();

// The preview uses one editorial example and makes no AI requests.
(() => {
  const dialog = document.getElementById('advisor');
  const toggle = document.querySelector('.ask-js');
  if (!dialog?.showModal || !toggle) return;
  const local = document.getElementById('warning-query');
  const brand = document.getElementById('warning-brand');
  const sample = dialog.querySelector('.sample');
  const source = sample.querySelector('a');
  const article = source.getAttribute('href');
  const form = dialog.querySelector('form');
  const question = form.elements.question;
  const live = dialog.dataset.mode === 'live';
  const status = form.querySelector('[role=status]');
  const result = form.querySelector('a');
  const note = result.nextElementSibling;
  let pending;
  toggle.hidden = false;
  toggle.addEventListener('click', () => {
    source.setAttribute('href', article + (brand.value ? '?znacka=' + encodeURIComponent(brand.value) : ''));
    sample.hidden = live;
    form.hidden = !live;
    dialog.showModal();
    if (live) question.focus();
  });
  dialog.querySelector('.close-advisor').onclick = () => dialog.close();
  dialog.querySelector('.local-search').onclick = () => {
    dialog.close();
    local.focus();
  };
  dialog.addEventListener('close', () => {
    pending?.abort();
    pending = null;
    question.value = '';
    status.textContent = '';
    result.hidden = note.hidden = true;
    form.querySelector('button').disabled = false;
  });
  if (!live) return;
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (pending) return;
    const text = question.value.trim();
    result.hidden = note.hidden = true;
    if (text.length < 3 || /@|(?:\d[ .+-]*){7}|\b[a-z0-9]{17}\b|\b\d[a-z][a-z0-9] ?\d{4}\b/i.test(text)) {
      status.textContent = form.dataset.personal;
      return;
    }
    const controller = new AbortController();
    pending = controller;
    const timeout = setTimeout(() => controller.abort(), 16000);
    form.querySelector('button').disabled = true;
    status.textContent = form.dataset.busy;
    try {
      const response = await fetch(document.getElementById('warning-search').dataset.site + 'api/rady', {
        method:'POST', credentials:'omit', signal:controller.signal,
        headers:{'Content-Type':'application/json'},
        body:JSON.stringify({question:text, brand:brand.value, lang:document.getElementById('warning-lights').lang})
      });
      if (!response.ok) throw new Error();
      const {slug,answer} = await response.json();
      if (pending !== controller) return;
      const link = Array.from(document.querySelectorAll('#overview a, .sub a')).find(a =>
        a.getAttribute('href').split(/[?#]/)[0] === '../rady-pro-ridice/' + slug + '/');
      if (!link || typeof answer !== 'string' || !answer.trim()) throw new Error();
      status.textContent = answer;
      const url = new URL(link.href);
      if (brand.value) url.searchParams.set('znacka', brand.value);
      result.href = url.href;
      result.textContent = link.textContent.trim();
      result.hidden = note.hidden = false;
    } catch {
      if (pending === controller) status.textContent = form.dataset.error;
    } finally {
      clearTimeout(timeout);
      if (pending === controller) {
        pending = null;
        form.querySelector('button').disabled = false;
      }
    }
  });
})();
