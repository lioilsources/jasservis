(() => {
  'use strict';
  // This flag selects a fictional demonstration. Never use it to authorize access to documents.
  const key = 'js-preview-car-demo-v2';
  const byId = id => document.getElementById(id);
  const start = byId('start');
  const activate = byId('activate');
  function active() {
    try { return localStorage.getItem(key) === 'demo'; }
    catch { return false; }
  }

  function displayState() {
    const unlocked = active();
    if (start) {
      byId('access').textContent = unlocked ? 'Ukázka aktivní' : 'Po aktivaci';
      byId('summary').textContent = unlocked ? 'Škoda Octavia III · doklady a údržba' : 'Servisní knížka a faktury za opravy';
      start.querySelector('.vehicle').classList.toggle('active', unlocked);
      const frame = byId('app-reader');
      if (frame && frame.dataset.demo !== String(unlocked)) route();
    } else if (activate) {
      byId('intro').hidden = unlocked;
      byId('vehicle').hidden = !unlocked;
    } else if (!unlocked) {
      location.replace('./');
    } else {
      document.querySelector('main').hidden = false;
    }
  }

  function changeDemo(enable) {
    try {
      if (enable) localStorage.setItem(key, 'demo');
      else localStorage.removeItem(key);
      if (active() !== enable) throw new Error();
    } catch {
      byId(enable ? 'status' : 'exit-status').textContent =
        'Změnu se nepodařilo uložit. Zkontrolujte povolení ukládat data v prohlížeči.';
      return;
    }
    if (!enable) {
      location.replace('../');
      return;
    }
    displayState();
    byId('car').focus();
    window.scrollTo(0, 0);
  }

  // Reuse the current advice and emergency instructions. The presentation is local to the app.
  const help = '../pomoc/';
  const advice = '../kontrolky-a-vystrazna-hlaseni/';
  const roots = [help, advice, '../rady-pro-ridice/'].map(root => new URL(root, location.href).href);
  const allowed = href => roots.some(root => href.startsWith(root));
  let timeout;
  function route() {
    const emergency = location.hash === '#pomoc';
    const show = emergency || location.hash === '#rady';
    clearTimeout(timeout);
    byId('app-reader')?.remove();
    start.hidden = show;
    byId('reader').hidden = !show;
    if (!show) return;

    const frame = document.createElement('iframe');
    const pending = byId('pending');
    const title = byId('section-title');
    const retry = byId('retry');
    title.textContent = emergency ? 'Rychlá pomoc' : 'Rady pro řidiče';
    frame.title = title.textContent;
    frame.id = 'app-reader';
    frame.dataset.demo = String(active());
    frame.allow = "geolocation 'self'; microphone 'self'";
    function loading() {
      clearTimeout(timeout);
      frame.style.visibility = 'hidden';
      pending.hidden = false;
      pending.querySelector('p').textContent = 'Načítám…';
      byId('calls').hidden = !emergency;
      retry.hidden = true;
      timeout = setTimeout(failed, 12000);
    }
    function failed() {
      clearTimeout(timeout);
      pending.querySelector('p').textContent = 'Obsah se nepodařilo načíst. Ověřte připojení a přihlášení do náhledu.';
      retry.hidden = false;
    }
    retry.onclick = e => { e.preventDefault(); route(); };
    frame.addEventListener('load', () => {
      if (!frame.isConnected) return;
      const doc = frame.contentDocument;
      if (doc?.URL === 'about:blank') return;
      if (!doc || !allowed(doc.URL) || !doc.querySelector('main')) return failed();
      clearTimeout(timeout);
      const isHelp = doc.URL.startsWith(roots[0]);
      title.textContent = isHelp ? 'Rychlá pomoc' : 'Rady pro řidiče';
      frame.title = title.textContent;
      const style = doc.createElement('style');
      style.textContent = `
        body > header, body > footer, .skip, #nahoru, .site-footer,
        .help-page .driver-guides, .card-note, .home-add, #vyhody-aktivace,
        .help-page .trip-checks, .help-page > .js-assistant, .help-page .tow,
        .advice-promise, .advisor-shortcuts, .guide-contact-mini, .hub-actions .help-link,
        #zpetna-vazba, .start-heading h1, .guide-contact, .guide-services {
          display:none !important;
        }
        html, body { padding-top:0 !important; scroll-padding-top:12px !important }
        body > main, #warning-lights { margin-top:0 !important; padding-top:.7rem !important }
      `;
      doc.head.append(style);
      const label = doc.querySelector('.road-help b');
      if (label) label.textContent = 'Rychlá pomoc →';
      doc.addEventListener('click', event => {
        const link = event.target.closest('a[href]');
        if (!link || !/^https?:/.test(link.protocol) || allowed(link.href)) return;
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
      }, true);
      frame.contentWindow.addEventListener('pagehide', () => {
        if (frame.isConnected) loading();
      }, {once:true});
      pending.hidden = true;
      frame.style.visibility = 'visible';
    });
    frame.src = emergency ? help : advice;
    loading();
    byId('reader').append(frame);
  }

  if (activate) {
    activate.addEventListener('click', () => changeDemo(true));
    byId('demo-exit').addEventListener('click', () => changeDemo(false));
  }
  displayState();
  window.addEventListener('pageshow', displayState);
  window.addEventListener('storage', e => {
    if (e.key === key || e.key === null) displayState();
  });
  if (start) {
    window.addEventListener('hashchange', route);
    route();
  }
})();
