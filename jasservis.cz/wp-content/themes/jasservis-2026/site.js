// Localised guide landing pages. The static navigation still opens the complete catalogue without JavaScript.
const guidesDirectory = {en:'driver-guides',de:'ratgeber-fuer-fahrer'}[document.documentElement.lang.slice(0,2)];
if (guidesDirectory) document.querySelectorAll('.desktop-nav > a, .mobile-nav > a').forEach(link => {
  const url = new URL(link.href);
  if (url.pathname.endsWith('/kontrolky-a-vystrazna-hlaseni/')) link.href = new URL('../'+guidesDirectory+'/',url).href;
});
const toggle = document.querySelector('.menu-toggle');
const mobileNav = document.getElementById('mobile-nav');
if (toggle && mobileNav) {
  function closeMenu({restoreFocus=false}={}) {
    const wasOpen=toggle.getAttribute('aria-expanded')==='true';
    toggle.setAttribute('aria-expanded','false');
    mobileNav.hidden=true;
    mobileNav.querySelectorAll('details[open]').forEach(d=>d.open=false);
    if(restoreFocus&&wasOpen) toggle.focus();
  }
  toggle.addEventListener('click',()=>{
    if(toggle.getAttribute('aria-expanded')==='true'){
      closeMenu();
      return;
    }
    toggle.setAttribute('aria-expanded','true');
    mobileNav.hidden=false;
  });
  mobileNav.querySelectorAll('a').forEach(a=>a.addEventListener('click',()=>closeMenu()));
  document.querySelectorAll('.desktop-nav details a,.language-options a').forEach(a=>a.addEventListener('click',()=>a.closest('details').open=false));
  document.addEventListener('keydown',e=>{
    if(e.key!=='Escape'||document.querySelector('dialog[open]'))return;
    const active=document.activeElement;
    document.querySelectorAll('details[open]').forEach(d=>{
      if(d.contains(active))d.querySelector('summary').focus();
      d.open=false;
    });
    closeMenu({restoreFocus:true});
  });
  document.addEventListener('click',e=>{
    document.querySelectorAll('.desktop-nav details[open],.languages[open]').forEach(d=>{if(!d.contains(e.target))d.open=false;});
  });
  window.addEventListener('resize',()=>{
    if(toggle.getAttribute('aria-expanded')==='true'&&!toggle.getClientRects().length)closeMenu();
  });
}
const copyMessages={cs:'Číslo zkopírováno.',en:'Number copied.',de:'Nummer kopiert.'};
document.querySelectorAll('[data-copy-number]').forEach(button=>{
  if(!navigator.clipboard)return;
  button.hidden=false;
  button.addEventListener('click',async()=>{
    const status=button.closest('section')?.querySelector('[role="status"]');
    try{await navigator.clipboard.writeText(button.dataset.copyNumber);if(status)status.textContent=copyMessages[document.documentElement.lang]||copyMessages.cs;}
    catch{if(status)status.textContent=button.dataset.copyNumber;}
  });
});
function syncAdviceLanguageLinks(){
  const selected=new URLSearchParams(location.search).get('znacka');
  const valid=['volkswagen','audi','skoda','seat','cupra','volkswagen-uzitkove-vozy'].includes(selected);
  document.querySelectorAll('.language-options a').forEach(a=>{const path=a.getAttribute('href').split(/[?#]/)[0];const u=new URL(a.href);if(valid)u.searchParams.set('znacka',selected);else u.searchParams.delete('znacka');a.setAttribute('href',path+u.search+u.hash);});
}
syncAdviceLanguageLinks();
window.addEventListener('popstate',syncAdviceLanguageLinks);
document.addEventListener('click',event=>{if(event.target.closest('[data-guide-brand],.advice-brand-link'))queueMicrotask(syncAdviceLanguageLinks);});

// Share one launcher and the localised driver-advice search on every page.
(() => {
  if (typeof HTMLDialogElement === 'undefined' || !HTMLDialogElement.prototype.showModal) return;
  const assets = new URL('.', document.currentScript.src);
  const lang = document.documentElement.lang.split('-')[0];
  const strings = {
    cs: ['Asistent', 'Asistent J&S', 'Zavřít', 'Načítám asistenta…', 'Asistenta se nepodařilo načíst.', 'Rady pro řidiče'],
    en: ['Assistant', 'J&S assistant', 'Close', 'Loading assistant…', 'Unable to load the assistant.', 'Driver advice'],
    de: ['Assistent', 'J&S Assistent', 'Schließen', 'Assistent wird geladen…', 'Der Assistent konnte nicht geladen werden.', 'Fahrertipps']
  };
  const [label, title, close, loading, failure, advice] = strings[lang] || strings.cs;
  const hub = new URL('../../../' + (lang === 'en' || lang === 'de' ? lang + '/' : '') +
    'kontrolky-a-vystrazna-hlaseni/', assets);
  const css = document.createElement('link');
  css.rel = 'stylesheet';
  css.href = new URL('advisor.css?v=8', assets);

  if (document.querySelector('.quick-start') && matchMedia('(max-width:620px)').matches) {
    const mobile = document.createElement('div');
    mobile.className = 'mobile-advisor';
    mobile.dataset.assistantSlot = '';
    document.querySelector('#warning-search form').prepend(mobile);
  }
  const slot = document.querySelector('[data-assistant-slot]');
  const inline = document.querySelector('#warning-search .ask-js');
  const button = inline || document.createElement('button');
  button.style.visibility = 'hidden';
  css.onload = () => {
    button.style.removeProperty('visibility');
    if (slot) {
      button.hidden = false;
      const fallbackLink = slot.querySelector('[data-assistant-fallback]');
      if (fallbackLink) fallbackLink.hidden = true;
    }
  };
  document.head.append(css);
  button.type = 'button';
  button.className = 'ask-js js-assistant';
  button.setAttribute('aria-label', slot?.dataset.assistantLabel || title);
  button.setAttribute('aria-haspopup', 'dialog');
  button.setAttribute('aria-controls', 'advisor');
  button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z"/></svg>' +
    '<span>' + label + '</span> <strong>J&amp;S</strong>';
  // Move the original control out of the search row, preserving its keyboard behaviour.
  if (slot) {
    button.hidden = true;
    button.textContent = slot.dataset.assistantLabel || title;
    slot.append(button);
  } else document.body.append(button);
  const quietPage = /\/pomoc(?:\/index\.html)?\/?$/.test(location.pathname);
  if (quietPage) document.documentElement.dataset.assistantQuiet = '';
  let gesture;
  if (!slot && 'PointerEvent' in window) {
    button.classList.add('can-move');
    button.addEventListener('dragstart', e => e.preventDefault());
    const moveHint = {cs:'Přetažením ikonku přesunete. Klávesnice: Shift a šipky, Shift + Home vrátí výchozí polohu.',
      en:'Drag to move. Keyboard: Shift and arrow keys, Shift + Home resets the position.',
      de:'Ziehen zum Verschieben. Tastatur: Umschalt und Pfeiltasten, Umschalt + Pos1 setzt die Position zurück.'};
    button.setAttribute('aria-description', moveHint[lang] || moveHint.cs);
    button.title = ({cs:'Klepnutím otevřete, přetažením přesunete',en:'Click to open, drag to move',de:'Klicken zum Öffnen, ziehen zum Verschieben'})[lang] || 'Asistent J&S';
    const edge = 12;
    let suppressClickUntil = 0;
    const setPosition = (x,y,w,h) => {
      button.style.left = Math.max(edge,Math.min(x,document.documentElement.clientWidth-w-edge))+'px';
      button.style.top = Math.max(edge,Math.min(y,window.innerHeight-h-edge))+'px';
      button.style.right = 'auto';
      button.style.bottom = 'auto';
    };
    const resetPosition = () => ['left','top','right','bottom'].forEach(prop=>button.style.removeProperty(prop));
    const overlapsEmergencyCall = () => {
      if (!quietPage) return false;
      const b=button.getBoundingClientRect();
      return Array.from(document.querySelectorAll('main a[href="tel:112"],main a[href="tel:1224"],main a[href="tel:150"],main a[href="tel:155"],main a[href="tel:158"]')).some(a=>{
        const r=a.getBoundingClientRect();
        return r.width && r.height && b.left<r.right && b.right>r.left && b.top<r.bottom && b.bottom>r.top;
      });
    };
    const restore = g => g.hadPosition ? setPosition(g.left,g.top,g.width,g.height) : resetPosition();
    button.addEventListener('pointerdown', e => {
      if (!e.isPrimary || e.button !== 0 || gesture) return;
      if (e.pointerType === 'mouse') {
        e.preventDefault();
        button.focus({preventScroll:true});
      }
      suppressClickUntil = 0;
      const {left,top,width,height}=button.getBoundingClientRect();
      gesture={id:e.pointerId,x:e.clientX,y:e.clientY,left,top,width,height,hadPosition:!!button.style.left};
      if (e.pointerType === 'mouse') button.setPointerCapture(e.pointerId);
    });
    button.addEventListener('pointermove', e => {
      const g=gesture;
      if (!g || g.id!==e.pointerId) return;
      const x=e.clientX-g.x,y=e.clientY-g.y;
      if (!g.moved && Math.hypot(x,y) < 9) return;
      if (!g.moved) {
        g.moved=true;
        button.setPointerCapture(e.pointerId);
        button.classList.add('dragging');
      }
      setPosition(g.left+x,g.top+y,g.width,g.height);
    });
    const finish = (e,cancelled=false) => {
      const g=gesture;
      if (!g || g.id!==e.pointerId) return;
      gesture=null;
      button.classList.remove('dragging');
      if (g.moved) {
        suppressClickUntil=performance.now()+800;
        if (cancelled || overlapsEmergencyCall()) restore(g);
      } else if (!cancelled && e.pointerType === 'touch' && Math.hypot(e.clientX-g.x,e.clientY-g.y)<9) {
        // Some touch browsers don't synthesize a click after pointer capture.
        suppressClickUntil=performance.now()+800;
        button.click();
      }
    };
    window.addEventListener('pointerup',e=>finish(e));
    window.addEventListener('pointercancel',e=>finish(e,true));
    button.addEventListener('lostpointercapture',e=>{if(e.target===button)finish(e,true);});
    button.addEventListener('click',e=>{
      if (e.detail && performance.now()<suppressClickUntil) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
    },true);
    button.addEventListener('keydown',e=>{
      const delta={ArrowLeft:[-32,0],ArrowRight:[32,0],ArrowUp:[0,-32],ArrowDown:[0,32]}[e.key];
      if (!e.shiftKey || (!delta && e.key!=='Home')) return;
      e.preventDefault();
      if (!delta) { resetPosition(); return; }
      const g=button.getBoundingClientRect();
      const hadPosition=!!button.style.left;
      setPosition(g.left+delta[0],g.top+delta[1],g.width,g.height);
      if (overlapsEmergencyCall()) restore({left:g.left,top:g.top,width:g.width,height:g.height,hadPosition});
    });
    window.addEventListener('resize', resetPosition, {passive:true});
    // A scroll can bring an emergency number beneath the manually moved control.
    const keepEmergencyClear = () => {
      if (!gesture && button.style.left && overlapsEmergencyCall()) resetPosition();
    };
    window.addEventListener('scroll', keepEmergencyClear, {passive:true});
    if (quietPage) document.querySelector('main')?.addEventListener('toggle', keepEmergencyClear, true);
  }
  // Leave the reading area free on a phone. Return on upward scroll or at the footer.
  let previous = scrollY;
  let scrolling = false;
  function resetLauncher() {
    scrolling = false;
    button.classList.remove('reading');
  }
  function startScrolling(event) {
    if (slot || gesture || button.contains(event.target) || scrolling || document.querySelector('dialog[open]')) return;
    scrolling = true;
  }
  // An anchor jump or a browser restoring its scroll position is not a swipe.
  window.addEventListener('pageshow', resetLauncher);
  window.addEventListener('hashchange', resetLauncher);
  window.addEventListener('touchmove', startScrolling, {passive:true});
  window.addEventListener('wheel', startScrolling, {passive:true});
  window.addEventListener('scroll', () => {
    const y = scrollY;
    if (!scrolling) {
      previous = y;
      return;
    }
    const end = y + innerHeight >= document.documentElement.scrollHeight - 12;
    if (!end && y > 20 && Math.abs(y - previous) < 8) return;
    button.classList.toggle('reading', !end && y > 20 && y > previous);
    previous = y;
  }, {passive:true});
  if (inline) return;

  const dialog = document.createElement('dialog');
  dialog.id = 'advisor';
  dialog.setAttribute('aria-labelledby', 'advisor-heading');
  dialog.innerHTML = '<div class="advisor-title"><h2 id="advisor-heading"></h2><button type="button" class="close-advisor">×</button></div><p role="status"></p><a></a>';
  dialog.querySelector('h2').textContent = title;
  const heading = dialog.querySelector('.advisor-title');
  const dismiss = dialog.querySelector('button');
  dismiss.setAttribute('aria-label', close);
  dismiss.onclick = () => dialog.close();
  const status = dialog.querySelector('p');
  const fallback = dialog.querySelector('a');
  fallback.href = hub.href;
  fallback.textContent = advice;
  // The QR roadside page must not hide emergency calling while its
  // modal owns focus, including before the catalogue responds or on error.
  const emergencyLink = document.body.classList.contains('help-page') ? document.createElement('a') : null;
  if (emergencyLink) {
    emergencyLink.className = 'advisor-emergency-call';
    emergencyLink.href = 'tel:112';
    emergencyLink.textContent = 'Bezprostřední ohrožení? Volejte 112';
  }
  function keepEmergencyCall() {
    if (emergencyLink) dialog.querySelector('.advisor-title')?.after(emergencyLink);
  }
  keepEmergencyCall();
  document.body.append(dialog);

  // A template keeps the rest of the downloaded page inert. Only the dialog
  // is displayed. All data, links and translations come from the same hub.
  async function load() {
    // Revalidate the hub even in a tab where this launcher was loaded before
    // the latest release. Read the assistant version from the hub itself so
    // its data and the script stay together, without reloading the visitor's tab.
    const response = await fetch(hub, {
      cache: 'no-cache',
      signal: globalThis.AbortSignal?.timeout?.(15000)
    });
    if (!response.ok || new URL(response.url).origin !== location.origin) throw new Error('Advice unavailable');
    const template = document.createElement('template');
    template.innerHTML = await response.text();
    const source = template.content;
    const content = source.getElementById('advisor');
    if (!content || !source.getElementById('warning-search')) throw new Error('Invalid advice page');
    const module = new URL('warning-search.js?v=72', assets);
    const script = source.querySelector('script[src*="warning-search.js?v="]');
    if (script) {
      const published = new URL(script.getAttribute('src'), response.url);
      if (published.origin === module.origin && published.pathname === module.pathname && /^\?v=\d+$/.test(published.search)) {
        module.search = published.search;
      }
    }
    await import(module.href);
    for (const link of content.querySelectorAll('a[href]')) {
      link.href = new URL(link.getAttribute('href'), hub).href;
    }
    dialog.replaceChildren(...content.childNodes);
    keepEmergencyCall();
    window.initJSAdvice(source, hub);
    if (dialog.open) dialog.querySelector('input').focus({preventScroll:true});
  }
  let pending;
  button.onclick = () => {
    dialog.showModal();
    status.textContent = loading;
    if (!pending) pending = load().catch(() => {
      pending = null;
      status.textContent = failure;
      dialog.replaceChildren(heading, status, fallback);
      keepEmergencyCall();
    });
  };
})();

// Let readers jump to a symptom without moving the first instructions down.
(() => {
  const guide = document.querySelector('article.guide-article');
  if (!guide || guide.querySelector('#prehled-kontrolek')) return;
  const labels = {cs:'Přejít na část článku', en:'Jump to a section', de:'Zum Abschnitt springen'};
  const headings = [...guide.querySelectorAll('section > h2')].filter(h =>
    (h.id || h.parentElement.id) && !h.closest('details,[hidden],[data-advice-brands],[data-brand-only]'));
  if (headings.length < 3) return;
  const menu = document.createElement('details');
  menu.className = 'guide-contents';
  const summary = document.createElement('summary');
  summary.textContent = labels[document.documentElement.lang.slice(0,2)] || labels.cs;
  const list = document.createElement('ul');
  const used = new Set();
  for (const heading of headings.slice(1)) {
    const id = heading.parentElement.id || heading.id;
    if (used.has(id)) continue;
    used.add(id);
    const item = document.createElement('li');
    const link = document.createElement('a');
    link.href = '#' + encodeURIComponent(id);
    link.textContent = heading.textContent.trim();
    item.append(link);
    list.append(item);
  }
  if (list.children.length < 2) return;
  menu.append(summary, list);
  headings[0].parentElement.after(menu);
})();

// Preserve the original contacts if scripting is unavailable.
(() => {
  const directory = document.querySelector('.fault-index');
  const brand = new URLSearchParams(location.search).get('znacka');
  if (directory && ['audi','volkswagen','skoda','seat','cupra','volkswagen-uzitkove-vozy'].includes(brand)) {
    const omit = JSON.parse(directory.dataset.filter || '{}')[brand] || [];
    for (const link of directory.querySelectorAll('a')) {
      const slug = link.pathname.split('/rady-pro-ridice/')[1]?.split('/')[0];
      if (omit.includes(slug) || (slug?.startsWith('kontrolky-') && slug !== 'kontrolky-'+brand)) link.hidden = true;
      if (!link.search) {
        const [path, anchor] = link.getAttribute('href').split('#');
        link.setAttribute('href',path+'?znacka='+brand+(anchor ? '#'+anchor : ''));
      }
    }
  }
  if (directory && directory.querySelector('[hidden]')) {
    for (const nav of directory.querySelectorAll('nav')) {
      const h = nav.previousElementSibling;
      h.textContent = h.textContent.replace(/\(\d+\)$/, '('+nav.querySelectorAll('a:not([hidden])').length+')');
    }
    const reset = document.createElement('a');
    reset.href = './';
    reset.textContent = ({cs:'Všechny značky',en:'All makes',de:'Alle Marken'})[document.documentElement.lang] || 'All makes';
    directory.querySelector('h1').after(reset);
  }
  const article = document.querySelector('article.guide-article');
  if (!article || article.classList.contains('card-article')) return;
  const slug = location.pathname.split('/rady-pro-ridice/')[1]?.split('/')[0];
  if (!slug || /^(dopravni-nehoda|porucha-nehoda-pozar|odtah-nepojizdneho|karticka-rychle)/.test(slug)) return;
  const lang = document.documentElement.lang.slice(0,2);
  const t = (cs,en,de) => ({cs,en,de}[lang] || cs);
  const crisis = /^(auto-(nahodne-)?ztraci-vykon|motor-se-prehriva|cervena-vystraha-tlaku-oleje|kontrolka-dobijeni-za-jizdy|brzdovy-pedal-ztvrdl-nebo-se-propada|volant-za-jizdy-ztezkne|motor-za-jizdy-zhasl|elektromobil-omezil-vykon|prevodovka-dsg-nebo-s-tronic-hlasi-zavadu|unik-chladici-kapaliny-vodni-pumpa-termostat)$/.test(slug);
  // Match the guide itself. A safety message always takes precedence over booking.
  function serviceTopic() {
    if (/^(adblue-|cisteni-vyfukovych-plynu$)/.test(slug)) return [
      t('Svítí kontrolka filtru nebo se objevilo hlášení AdBlue?', 'Particulate filter light or AdBlue message?', 'Partikelfilterleuchte oder AdBlue-Meldung?'),
      t('Pošlete přesné hlášení a případný odpočet do zákazu startu. U DPF prověříme údaje o zanesení a rozdílu tlaků. U AdBlue se zaměříme na systém SCR a podle záznamů v ODIS zvolíme další měření.', 'Send the exact message and any countdown until restarting is disabled. For a DPF we check load and differential pressure readings. For AdBlue we focus on the SCR system and use ODIS records to select further tests.', 'Nennen Sie die genaue Meldung und gegebenenfalls die Reststrecke bis zur Startsperre. Beim DPF prüfen wir Beladungswerte und Differenzdruck. Bei AdBlue prüfen wir das SCR-System und wählen weitere Messungen anhand der ODIS-Einträge aus.'),
      t('Objednat diagnostiku DPF / AdBlue','Book DPF / AdBlue diagnostics','DPF- / AdBlue-Diagnose anfragen')];
    if (/^(dsg-|udrzba-dsg-|jizda-s-manualem-|shift-by-wire-|spojkovy-|dvouhmotovy-|auto-pri-rozjezdu-)/.test(slug)) return [
      t('Cuká auto při rozjezdu nebo řazení?', 'Does the car judder when pulling away or shifting?', 'Ruckelt das Auto beim Anfahren oder Schalten?'),
      t('Uveďte typ převodovky, zařazený stupeň a zda se potíže objevují za studena nebo po zahřátí. Podle provedení vozu zkontrolujeme spojku a u DSG také záznamy a provozní hodnoty převodovky v ODIS.', 'Tell us the gearbox type, gear and whether the problem occurs cold or warm. Depending on the vehicle we check the clutch and, for DSG, fault records and operating values in ODIS.', 'Nennen Sie Getriebetyp, Gang und ob das Problem kalt oder warm auftritt. Je nach Fahrzeug prüfen wir die Kupplung und beim DSG zusätzlich Fehlereinträge und Messwerte in ODIS.'),
      t('Objednat kontrolu převodovky a spojky','Book a gearbox and clutch check','Getriebe und Kupplung prüfen lassen')];
    if (/^(slaba-12v-|auto-nestartuje$|pomocny-start-|start-stop-)/.test(slug)) return [
      t('Slábne 12V baterie nebo nefunguje Start-Stop?', 'Weak 12 V battery or Start-Stop unavailable?', 'Schwache 12-V-Batterie oder Start-Stopp ohne Funktion?'),
      t('Napište, jak dlouho auto stálo a co se děje při startu. Prověříme stav baterie a dobíjení, podle potřeby i klidový odběr. Při výměně ověříme, zda vůz vyžaduje registraci nové baterie.', 'Tell us how long the car was parked and what happens at start-up. We check the battery and charging system and, if needed, the current draw while parked. For a replacement we check whether registration is required.', 'Wie lange stand das Fahrzeug und was passiert beim Starten? Wir prüfen Batterie und Ladesystem sowie bei Bedarf den Ruhestrom. Bei einem Austausch klären wir, ob die neue Batterie angemeldet werden muss.'),
      t('Objednat test baterie a dobíjení','Book a battery and charging test','Batterie und Ladesystem prüfen lassen')];
    if (/^(brzdy-|brzdeni-|brzdova-kapalina|parkovaci-brzda-|zadni-brzdove-|zadni-bubnove-|auto-se-houpe-|auto-tahne-|huceni-od-kola-|klepani-napravy-|vrzani-napravy-|dcc-klepani-|koroze-napravnice-|naraz-do-vymolu-|nerovnomerne-opotrebeni-)/.test(slug)) return [
      t('Pískají brzdy, klepe podvozek nebo vůz táhne ke straně?', 'Brake noise, suspension knocks or pulling to one side?', 'Bremsenquietschen, Poltern oder einseitiges Ziehen?'),
      t('Popište, kdy se problém objevuje. Podle projevu prověříme brzdy, kola nebo zavěšení náprav. Při zhoršeném brzdění bezpečně zastavte, nepokračujte v jízdě a volejte asistenční službu.', 'Tell us when it happens. Depending on the symptoms we inspect the brakes, wheels or suspension. If braking is impaired, stop safely, do not drive on and call roadside assistance.', 'Wann tritt das Problem auf? Je nach Symptom prüfen wir Bremsen, Räder oder Radaufhängung. Bei nachlassender Bremswirkung sicher anhalten, nicht weiterfahren und den Pannendienst rufen.'),
      t('Objednat kontrolu brzd a podvozku','Book a brake and suspension check','Bremsen und Fahrwerk prüfen lassen')];
    if (/^(co-znamena-chybovy-kod|sviti-nebo-blika-kontrolka-motoru|motor-|cng-|porucha-48v-|acc-front-|pohon-4x4-|voda-v-interieru-|elektromobil-nen|cervena-kontrolka-ecall|infotainment-nefunguje)/.test(slug)) return [
      t('Potřebujete zjistit příčinu závady?', 'Need to identify the cause of a fault?', 'Sie möchten die Fehlerursache klären?'),
      t('Připravte si přesné hlášení a popis situace, kdy se závada projevila. Záznamy z diagnostiky ODIS porovnáme s naměřenými hodnotami a navrhneme další postup.', 'Have the exact message and the circumstances ready. We compare fault records in ODIS with measured values and suggest the next step.', 'Halten Sie die genaue Meldung und die Umstände bereit. Wir vergleichen die ODIS-Fehlereinträge mit den Messwerten und besprechen die nächsten Schritte.'),
      t('Objednat diagnostiku ODIS','Book ODIS diagnostics','ODIS-Diagnose anfragen')];
    return null;
  }
  const topic = crisis ? null : serviceTopic();
  const service = article.querySelector('.guide-article__service');
  const localBooking = service?.hasAttribute('data-local-booking');
  const box = document.createElement('aside');
  box.className = 'guide-contact'+(crisis?' urgent-contact':'');
  const sheet = document.createElement('link');
  sheet.rel = 'stylesheet';
  sheet.href = new URL('guide-contact.css?v=2',document.currentScript.src);
  document.head.append(sheet);
  const head = document.createElement('strong');
  const info = document.createElement('p');
  const hours = document.createElement('small');
  const actions = document.createElement('div');
  const call = document.createElement('a');
  call.href = 'tel:+420608313437';
  call.textContent = t('Zavolat technikovi','Call the workshop','Werkstatt anrufen')+' · +420 608 313 437';
  const next = document.createElement('a');
  if (crisis) {
    head.textContent = t('Svítí výstraha nebo vůz ztrácí výkon?', 'Warning light or loss of power?', 'Warnleuchte oder Leistungsverlust?');
    info.textContent = t('Při pokynu STOP bezpečně zastavte a dál nejeďte. Volejte až z bezpečného místa. Pro odtah využijte svou asistenční službu.', 'If instructed to stop, pull over safely and do not drive on. Call from a safe place. Contact your roadside assistance provider for towing.', 'Bei STOP sicher anhalten und nicht weiterfahren. Nur von einem sicheren Ort aus anrufen. Für das Abschleppen den Pannendienst kontaktieren.');
    next.href = lang==='cs' ? '../../pomoc/' : '../../kontrolky-a-vystrazna-hlaseni/#rychla-pomoc';
    next.textContent = t('Otevřít Rady do auta','Roadside advice','Hinweise bei einer Panne');
    actions.append(next,call);
  } else {
    head.textContent = t('Potřebujete poradit nebo objednat servis?', 'Need advice or a service appointment?', 'Beratung oder Werkstatttermin?');
    const reason = service?.querySelector('.js-reason');
    if (reason) info.textContent = reason.textContent;
    else info.textContent = t('Připravte si model, rok výroby a popis potíží. Domluvíme s vámi další postup.', 'Have the model, year and symptoms ready so we can discuss the next step.', 'Halten Sie Modell, Baujahr und Symptome bereit. Wir besprechen das weitere Vorgehen.');
    next.href = '../../kontakt/#poptavka';
    next.textContent = t('Domluvit termín','Arrange an appointment','Termin vereinbaren');
    if (topic) [head.textContent, info.textContent, next.textContent] = topic;
    if (localBooking) {
      head.textContent = service.querySelector('h2').textContent;
      info.textContent = service.querySelector('.js-reason').textContent;
      const phone = service.querySelector('a[href^="tel:"]');
      call.href = phone.getAttribute('href');
      call.textContent = phone.textContent;
    }
    actions.append(next,call);
  }
  hours.textContent = 'J&S SERVIS · Statenice · '+t('Po–Pá','Mon–Fri','Mo–Fr')+' 9:00–18:00';
  box.append(head,info,actions,hours);
  if (!crisis) {
    // A draft only. No form values leave the page before the email app opens.
    const form = document.createElement('form');
    form.hidden = true;
    form.id = 'guide-booking';
    const prompt = document.createElement('p');
    prompt.textContent = t('Připravíte e-mail pro kancelář. Odešlete ho ve své poštovní aplikaci. Termín potvrdíme po domluvě.', 'This creates a draft for our office. Send it in your email app. We will confirm the appointment separately.', 'Sie erstellen einen Entwurf für unser Büro. Senden Sie ihn in Ihrer E-Mail-App. Wir bestätigen den Termin gesondert.');
    form.append(prompt);
    const fields = [t('Model vozu a rok výroby','Model and year','Modell und Baujahr'),t('Co potřebujete vyřešit?','What needs attention?','Was sollen wir prüfen?')].map((name,i)=>{
      const label = document.createElement('label');
      label.textContent = name;
      const field = document.createElement(i ? 'textarea' : 'input');
      field.required = true;
      field.maxLength = i ? 320 : 80;
      label.append(field);
      form.append(label);
      return field;
    });
    const create = document.createElement('button');
    create.type = 'submit';
    create.textContent = t('Připravit e-mail','Prepare email','E-Mail vorbereiten');
    const office = document.createElement('a');
    office.href = next.getAttribute('href');
    office.textContent = t('Kontakt na kancelář','Office contact','Kontakt zum Büro');
    form.append(create,office);
    const open = document.createElement('button');
    open.type = 'button';
    open.textContent = next.textContent;
    open.setAttribute('aria-controls',form.id);
    open.setAttribute('aria-expanded','false');
    open.onclick = () => {
      form.hidden = !form.hidden;
      open.setAttribute('aria-expanded',String(!form.hidden));
      if (!form.hidden) fields[0].focus();
    };
    next.replaceWith(open);
    form.onsubmit = event => {
      event.preventDefault();
      const subject = topic?.[2] || t('Žádost o termín','Appointment request','Terminanfrage');
      const body = fields.map(field=>field.parentElement.textContent+' '+field.value.trim()).join('\n');
      location.href = 'mailto:admin@jasservis.cz?subject='+encodeURIComponent(subject)+'&body='+encodeURIComponent(body);
    };
    actions.after(form);
  }

  if (service) {
    if (service.id) box.id = service.id;
    const title = service.querySelector('h2[id]');
    if (title) head.id = title.id;
    const email = service.querySelector('a[href^="mailto:"]');
    if (localBooking && crisis) {
      const booking = document.createElement('p');
      booking.textContent = service.querySelector('.js-reason').textContent;
      box.append(booking);
    }
    if (email) {email.removeAttribute('class');box.append(email);}
    service.replaceWith(box);
  } else {
    const end = article.querySelector(':scope > .advice-byline,:scope > .driver-notice,:scope > .advice-evidence');
    article.insertBefore(box,end);
  }
  if (topic && !localBooking && article.querySelectorAll('section.article-section').length >= 6) {
    const section = article.querySelector('#article-diagnosis') || article.querySelector('#article-workshop');
    if (section && !section.closest('details,[hidden],[data-advice-brands]')) {
      const strip = document.createElement('div');
      strip.className = 'guide-contact-mini';
      const jump = document.createElement('button');
      jump.type = 'button';
      jump.textContent = topic[2];
      jump.setAttribute('aria-controls','guide-booking');
      jump.onclick = () => {
        const form = box.querySelector('form');
        if (form.hidden) box.querySelector('[aria-controls="guide-booking"]').click();
        else form.querySelector('input').focus();
        box.scrollIntoView({block:'start'});
      };
      strip.append(jump,call.cloneNode(true));
      section.after(strip);
    }
  }
  if (crisis) {
    const section = article.querySelector('#article-diagnosis') || article.querySelector('#article-workshop') || article.querySelector('#article-action, #article-now');
    if (section) {
      const strip = actions.cloneNode(true);
      strip.className = 'guide-contact-mini';
      section.after(strip);
    }
  }
})();
