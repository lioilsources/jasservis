// Only simulated state. Never use this flag for customer data, API access or real registration.
(() => {
  const script = new URL(document.currentScript.src);
  const local = location.hostname === '127.0.0.1';
  const allowed = location.origin === 'https://codex-aplikace-js.jasservis-vibe.pages.dev' || local;
  const guide = new URL('./#vyhody-aktivace', script);
  const vehicle = new URL('../muj-vuz/', script);
  const key = 'js-preview-car-demo-v1';
  const isVehicle = location.pathname.startsWith(vehicle.pathname);
  function active() {
    try { return allowed && localStorage.getItem(key) === 'demo'; }
    catch { return false; }
  }

  if (isVehicle && !active()) {
    location.replace(guide.href);
    return;
  }
  if (!allowed) return;

  const enabled = active();
  window.jsCarPreview = {active};
  function render() {
    document.querySelectorAll('[data-car-link]').forEach(link => {
      link.href = enabled ? vehicle.href : guide.href;
    });
    const panel = document.getElementById('demo-access');
    if (panel) {
      panel.hidden = false;
      panel.querySelector('[data-start]').hidden = enabled;
      panel.querySelector('[data-open]').hidden = !enabled;
      const code = document.getElementById('demo-code');
      const status = document.getElementById('demo-status');
      const start = () => {
        if (code.value.trim().toUpperCase() !== 'JS-DEMO') {
          status.textContent = 'Pro ukázku zadejte pouze JS-DEMO.';
          code.focus();
          return;
        }
        try {
          localStorage.setItem(key, 'demo');
          if (active()) {
            location.assign(vehicle.href);
            return;
          }
        } catch { /* Leave public help accessible when storage is disabled. */ }
        status.textContent = 'Telefon nepovolil uložení ukázky. Otevřete náhled v běžném okně prohlížeče s povoleným ukládáním dat.';
      };
      panel.querySelector('button').addEventListener('click', start);
      code.addEventListener('keydown', e => {
        if (e.key === 'Enter') { e.preventDefault(); start(); }
      });
    }
    const exit = document.getElementById('demo-exit');
    if (exit) exit.addEventListener('click', () => {
      try { localStorage.removeItem(key); }
      catch { /* Re-check before claiming to have closed the demo. */ }
      if (active()) {
        document.getElementById('exit-status').textContent = 'Ukázku se nepodařilo ukončit. Zkuste to prosím znovu.';
        return;
      }
      location.replace(guide.href);
    });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', render);
  else render();

  // Refresh links and the optional voice controls when returning from history or a different tab.
  function sync() {
    if (active() === enabled) return;
    if (isVehicle) location.replace(guide.href);
    else location.reload();
  }
  window.addEventListener('pageshow', sync);
  window.addEventListener('storage', e => { if (!e.key || e.key === key) sync(); });
})();
