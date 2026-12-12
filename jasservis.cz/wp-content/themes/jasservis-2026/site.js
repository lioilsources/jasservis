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
  css.href = new URL('advisor.css?v=7', assets);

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
  button.innerHTML = '<svg aria-hidden="true" viewBox="0 0 28 24"><path d="M8 2h12a6 6 0 0 1 6 6v5a6 6 0 0 1-6 6h-6l-6 4v-4a6 6 0 0 1-6-6V8a6 6 0 0 1 6-6Z"/><path d="M9 10.5h.01M14 10.5h.01M19 10.5h.01" stroke-width="3"/></svg>' +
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
