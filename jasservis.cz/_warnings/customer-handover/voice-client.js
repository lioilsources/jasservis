// Loaded after the original Czech advice engine in an isolated copy only.
// All advice still comes from its existing form. No separate voice answers.
(() => {
  'use strict';
  const vehicle = location.hash.match(/^#hlas=([A-Za-z0-9_-]{1,128})$/)?.[1];
  if (!vehicle || window.top !== window || !isSecureContext) return;
  history.replaceState(history.state,'',location.pathname+location.search);
  const dialog = document.getElementById('advisor');
  const toggle = document.querySelector('.ask-js');
  const field = dialog?.querySelector('#ask-text');
  const form = field?.form;
  const answer = dialog?.querySelector('[role="status"]');
  if (!form || !answer || !toggle || toggle.hidden || !dialog.showModal ||
      dialog.querySelector('.js-voice,#voice-activation-box')) return;

  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const synth = window.SpeechSynthesisUtterance && window.speechSynthesis;
  const bar = document.createElement('div');
  bar.className = 'js-voice';
  bar.style.cssText = 'font-size:14px;line-height:1.45;margin:6px 0';
  const note = document.createElement('p');
  note.textContent = 'Telefon používejte až po bezpečném zastavení. Prohlížeč může zpracovat řeč mimo telefon. Nediktujte VIN ani osobní údaje.';
  const info = document.createElement('div');
  info.setAttribute('aria-live','polite');
  const back = document.createElement('a');
  back.href = '../predani/';
  back.textContent = 'Zpět na Můj vůz';
  bar.append(note,info);
  function button(label,primary=false) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.hidden = true;
    b.style.cssText = 'min-height:44px;max-width:100%;margin:4px 8px 4px 0;padding:8px 14px;border:0;border-radius:10px;font:inherit;font-weight:700;cursor:pointer;color:white;background:'+
      (primary?'#124a77':'#414951');
    bar.append(b);
    return b;
  }
  const mic = button('Diktovat',true);
  const stop = button('Zastavit');
  const cancel = button('Zrušit');
  const retry = button('Ověřit znovu');
  const read = button('Přečíst nahlas',true);
  bar.append(back);
  form.before(bar);
  answer.after(read);
  dialog.querySelector('#advisor-heading').textContent = 'Hlasový asistent J&S';
  toggle.setAttribute('aria-label','Hlasový asistent J&S');
  const submit = form.querySelector('[type=submit]');
  const endpoint = new URL('../predani/',location.href);
  let current = null, pending = null, allowed = false;
  let heartbeat, generation = 0;
  const visible = () => dialog.open && !document.hidden;
  function responseText() {
    const value = answer.innerText.trim();
    if (answer.hidden || value === 'Hledám kontrolky a rady…' || !value) return '';
    return value.replace(/\b(112|150|155|1224)\b/g,n=>n.split('').join(' '));
  }
  function display() {
    const recording = current?.type === 'listen';
    const speaking = current?.type === 'speak';
    field.readOnly = recording;
    if (submit) submit.disabled = recording;
    mic.hidden = !allowed || !Recognition || !!current;
    mic.disabled = !!pending;
    stop.hidden = !recording;
    cancel.hidden = !recording && !pending;
    retry.hidden = allowed || !!pending || !(Recognition || synth);
    read.hidden = !allowed || !synth || recording || !responseText();
    read.disabled = !!pending;
    read.textContent = speaking ? 'Zastavit čtení' : 'Přečíst nahlas';
    read.setAttribute('aria-pressed',String(speaking));
  }

  // This is a fresh server decision at open, on each action and during use.
  // Never send the text field, answer or microphone data to this endpoint.
  async function check(signal) {
    const res = await fetch(endpoint,{
      method:'POST',credentials:'same-origin',mode:'same-origin',cache:'no-store',
      redirect:'error',signal,body:new URLSearchParams({op:'voice',vehicle})
    });
    if (res.status===401) throw new Error('login');
    if (res.status===403) throw new Error('inactive');
    if (!res.ok || (await res.json()).active !== true) throw new Error('unavailable');
  }

  function end(message='',keep=false) {
    generation++;
    const old = current;
    current = null;
    clearTimeout(heartbeat);
    pending?.abort();
    pending = null;
    if (old) {
      clearTimeout(old.timeout);
      if (old.type === 'listen') {
        try {old.engine.abort();} catch {}
        field.value = dialog.open ? (keep ? old.transcript : old.original) : '';
        if (dialog.open && keep && field.value !== old.original) {
          field.dispatchEvent(new Event('input',{bubbles:true}));
        }
      } else {
        try {synth.cancel();} catch {}
      }
    }
    info.textContent = message;
    display();
  }
  function reject(e) {
    allowed = false;
    const message = e.message === 'login' ? 'Přihlášení skončilo. Ověřte se znovu.' :
      e.message === 'inactive' ? 'Hlasový asistent není pro tento vůz aktivní.' :
      'Platnost hlasu teď nelze ověřit.';
    const keep = e.message!=='login' && e.message!=='inactive' && current?.type==='listen';
    end(message+(keep ? ' Diktování skončilo. Zkontrolujte přepis a dotaz případně dopište.' :
      ' Dotaz můžete napsat.'),keep);
  }
  function monitor(task) {
    heartbeat = setTimeout(async()=>{
      if (current !== task) return;
      try {
        const controller = new AbortController();
        const timer = setTimeout(()=>controller.abort(),6000);
        try { await check(controller.signal); } finally { clearTimeout(timer); }
        if (current === task) monitor(task);
      } catch (e) { if (current === task) reject(e); }
    },15000);
  }
  async function request(action) {
    if (pending || current || !visible()) return;
    if (!Recognition && !synth) {
      info.textContent = 'Tento prohlížeč nepodporuje hlasové funkce. Použijte textový dotaz.';
      return;
    }
    const version = ++generation;
    pending = new AbortController();
    const timer = setTimeout(()=>{if (version===generation) pending?.abort();},7000);
    info.textContent = 'Ověřuji platnost hlasového asistenta…';
    display();
    try {
      await check(pending.signal);
    } catch (e) {
      if (version===generation) reject(e);
      return;
    } finally {clearTimeout(timer);}
    if (version!==generation) return;
    pending = null;
    if (!visible()) return end();
    allowed = true;
    info.textContent = !Recognition ? 'Diktování není dostupné. Dotaz napište a odpověď si můžete poslechnout.' :
      !synth ? 'Odpověď se zobrazí jako text. Předčítání není dostupné.' : '';
    display();
    if (action) action();
  }
  function listen() {
    let engine;
    try {engine = new Recognition();} catch {return end('Mikrofon není dostupný. Dotaz můžete napsat.');}
    const task = current = {type:'listen',engine,original:field.value,transcript:field.value};
    engine.lang = 'cs-CZ';
    engine.interimResults = true;
    engine.continuous = true;
    display();
    info.textContent = 'Čekám na mikrofon…';
    engine.onstart = ()=>{if (current===task) info.textContent = 'Poslouchám…';};
    engine.onresult = e=>{
      if (current!==task || !visible()) return;
      const words = Array.from(e.results,x=>x[0].transcript.trim()).filter(Boolean).join(' ');
      if (!words) return;
      task.transcript = task.original+(task.original && !/\s$/.test(task.original)?' ':'')+words;
      field.value = task.transcript;
    };
    engine.onerror = event=>{
      if (current!==task) return;
      const denied = ['not-allowed','service-not-allowed'].includes(event.error);
      end(denied?'Mikrofon není povolen. Dotaz můžete napsat.':
        'Diktování se přerušilo. Zkontrolujte přepis nebo dotaz dopište.',true);
    };
    engine.onend = ()=>{
      if (current!==task) return;
      end(task.original===task.transcript?'Nerozuměl jsem. Zkuste to znovu.':
        'Zkontrolujte přepis, případně ho opravte a stiskněte Poradit.',true);
    };
    task.timeout = setTimeout(()=>{
      if (current===task) end('Čas diktování uplynul. Zkontrolujte přepis.',true);
    },60000);
    monitor(task);
    try {engine.start();} catch {end('Diktování se nepodařilo spustit. Dotaz můžete napsat.');}
  }
  function speak(text) {
    if (!text || responseText()!==text) return;
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'cs-CZ';
    const task = current = {type:'speak',utterance};
    display();
    utterance.onend = ()=>{if (current===task) end();};
    utterance.onerror = ()=>{if (current===task) end('Odpověď se nepodařilo přečíst. Text zůstává na obrazovce.');};
    task.timeout = setTimeout(()=>{
      if (current===task) end('Čtení bylo ukončeno. Odpověď zůstává na obrazovce.');
    },180000);
    monitor(task);
    try {synth.speak(utterance);} catch {utterance.onerror();}
  }
  mic.onclick = ()=>request(listen);
  retry.onclick = ()=>request();
  cancel.onclick = ()=>end();
  stop.onclick = ()=>{
    const task = current;
    if (task?.type!=='listen' || task.stopping) return;
    task.stopping = true;
    clearTimeout(task.timeout);
    task.timeout = setTimeout(()=>{if (current===task) end('Zkontrolujte přepis.',true);},2500);
    try {task.engine.stop();} catch {end('Zkontrolujte přepis.',true);}
  };
  read.onclick = ()=>{
    if (current?.type==='speak') return end();
    const text = responseText();
    if (text) request(()=>speak(text));
  };

  // Never submit a transcript from a speech event. Stop outdated work before
  // a new question, a tab change, loss of access or leaving the dialog.
  function protect(event) {
    if (event.target.closest('a[href]')) {
      if (current || pending) end();
      return;
    }
    if (bar.contains(event.target) || event.target===read) return;
    if (current?.type==='listen' && !event.target.closest('.close-advisor,.advisor-new')) {
      event.preventDefault();
      event.stopImmediatePropagation();
      info.textContent = 'Nejdřív diktování zastavte nebo zrušte.';
    } else if (pending || current) end();
  }
  dialog.addEventListener('click',protect,true);
  form.addEventListener('submit',protect,true);
  field.addEventListener('input',()=>{
    if (pending || current?.type==='speak') end();
  });
  new MutationObserver(()=>{
    if (current?.type==='speak') end();
    else display();
  }).observe(answer,{subtree:true,childList:true,characterData:true});
  function reset() {allowed=false; end();}
  // A queued close event can arrive after an immediate reopen. Drop old work
  // on the actual close, never clear a newer verification on the next frame.
  new MutationObserver(()=>{if (!dialog.open) reset();})
    .observe(dialog,{attributes:true,attributeFilter:['open']});
  dialog.addEventListener('close',()=>{if (!dialog.open) reset();});
  window.addEventListener('pagehide',reset);
  window.addEventListener('pageshow',event=>{if (event.persisted && visible()) request();});
  window.addEventListener('offline',()=>reject(new Error('offline')));
  document.addEventListener('visibilitychange',()=>{if (document.hidden) reset();else if (visible()) request();});
  toggle.addEventListener('click',()=>request());
  display();
  if (dialog.open) request(); else toggle.click();
})();
