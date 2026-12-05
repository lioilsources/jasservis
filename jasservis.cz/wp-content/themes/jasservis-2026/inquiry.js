/* Compose in the visitor's browser. No submission endpoint or persistent storage. */
(() => {
  const panel = document.getElementById('poptavka');
  if (!panel) return;
  const get = id => document.getElementById('js-' + id);
  const form = get('inquiry');
  form.hidden = false;
  const service = get('service');
  const vin = get('vin');
  const note = get('note');
  const preview = get('preview');
  const status = get('result');
  const requested = new URLSearchParams(location.search).get('sluzba');
  if (requested && Array.from(service.options).some(o => o.value === requested)) {
    service.value = requested;
    panel.open = true;
  }
  if (location.hash === '#poptavka') panel.open = true;
  function update() {
    const lines = [form.dataset.hello, '', form.dataset.request + service.selectedOptions[0].textContent];
    if (vin.value) lines.push('VIN ' + vin.value);
    if (note.value.trim()) lines.push('', note.value.trim());
    lines.push('', form.dataset.thanks);
    preview.value = lines.join('\n');
    status.textContent = '';
  }
  vin.addEventListener('input', () => {
    const pos = vin.selectionStart;
    vin.value = vin.value.replace(/[a-z]/g, c => c.toUpperCase());
    vin.setSelectionRange(pos, pos);
    vin.setCustomValidity(vin.validity.patternMismatch ? vin.dataset.error : '');
  });
  form.addEventListener('input', update);
  form.addEventListener('change', update);
  form.addEventListener('submit', e => {
    e.preventDefault();
    update();
    const subject = encodeURIComponent(form.dataset.subject + ' – ' + service.selectedOptions[0].textContent);
    const body = encodeURIComponent(preview.value.replace(/\n/g, '\r\n'));
    location.href = 'mailto:admin@jasservis.cz?subject=' + subject + '&body=' + body;
    status.textContent = form.dataset.fallback;
  });
  get('copy').addEventListener('click', async () => {
    if (!form.reportValidity()) return;
    update();
    const draft = preview.value;
    try {
      await navigator.clipboard.writeText(draft);
      if (draft === preview.value) status.textContent = form.dataset.copied;
    } catch {
      preview.focus();
      preview.select();
      status.textContent = form.dataset.manual;
    }
  });
  window.addEventListener('pageshow', update);
  update();
})();
