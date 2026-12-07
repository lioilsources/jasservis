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
  css.href = new URL('advisor.css?v=5', assets);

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
  // Leave the reading area free on a phone. Return on upward scroll or at the footer.
  let previous = scrollY;
  let scrolling = false;
  function resetLauncher() {
    scrolling = false;
    button.classList.remove('reading');
  }
  function startScrolling() {
    if (slot || scrolling || document.querySelector('dialog[open]')) return;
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
    const module = new URL('warning-search.js?v=62', assets);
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
    });
  };
})();
