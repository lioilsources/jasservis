// Enhance plain fragment links. With scripts disabled, every topic remains on the page.
(() => {
  const root = document.getElementById('warning-lights');
  if (!root) return;
  const overview = root.querySelector('#overview');
  const brands = root.querySelector('#advice-brands-title');
  const panels = [...root.querySelectorAll('.sub')];
  const input = root.querySelector('#warning-query');
  const filter = root.querySelector('#specific');
  const make = root.querySelector('#warning-brand');
  const reset = root.querySelector('#clear');
  const home = root.querySelector('h1 a');
  const current = () => document.getElementById(location.hash.slice(1));
  function render(navigate = false) {
    const target = current();
    const panel = target?.closest('.sub');
    const searching = input.value.trim().length >= 2;
    filter.hidden = !searching && !make.value;
    brands.hidden = searching || !!panel;
    overview.hidden = searching || !!panel;
    for (const item of panels) item.hidden = searching || item !== panel;
    if (searching) return;
    if (panel && target.matches('details')) {
      target.open = true;
      if (navigate) target.querySelector('summary').focus({preventScroll:true});
      target.scrollIntoView({block:'start'});
    } else if (navigate && (panel || target?.id === 'prehled' || !location.hash)) {
      (panel?.querySelector('h2') || home).focus({preventScroll:true});
      window.scrollTo({top:0, behavior:'instant'});
    }
  }
  function clearSearch() {
    make.selectedIndex = 0;
    input.value = '';
    input.dispatchEvent(new Event('input'));
  }
  reset.addEventListener('click', () => {clearSearch(); input.focus();});
  input.addEventListener('input', () => render());
  input.addEventListener('keydown', e => {
    if (e.key === 'Escape') {e.preventDefault(); clearSearch();}
  });
  function navigate() {
    if (input.value || make.value) clearSearch();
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
    if (!location.hash || current()?.closest('.sub, .brand-start, #overview') || location.hash === '#prehled') navigate();
  });
  window.addEventListener('pageshow', event => {
    if (event.persisted) render();
    else if (input.value) input.dispatchEvent(new Event('input'));
  });
  root.classList.add('hub-ready');
  render();
})();
