(() => {
  'use strict';
  const w=Workshop, el=id=>document.getElementById(id);
  const token=location.hash.slice(1);
  let done=false;
  function show(title,description,allow=false,back=false){
    el('title').textContent=title;
    el('description').textContent=description;
    el('claim').hidden=!allow;
    el('back').hidden=!back;
  }
  function check(activate=false) {
    if(done)return;
    try {
      const db=w.load();
      const i=db && /^[A-HJ-NP-Z2-9]{16}$/.test(token) ? db.rows.findIndex(row=>row.code===token) : -1;
      if(i<0) {
        show('Zkušební kartička','Tento kód tu není k dispozici. Může být použitý nebo zrušený. Na jiném telefonu ho nelze ověřit. Ve stejném prohlížeči, kde jste kartičku vydali, zvolte „Vyzkoušet aktivaci“.',false,!!db);
        return;
      }
      const row=db.rows[i], now=w.clock(db), s=w.state(row,now);
      if(!s.pending) {
        show('Kód vypršel','V přehledu ukázky vystavte náhradní kartičku.',false,true);
        return;
      }
      if(!activate){
        show(w.cars[i].model,'Potvrzením vyzkoušíte aktivaci na jednom telefonu. Zpřístupní se servisní knížka a faktury za opravy. '+
          (s.left>=0?'Hlasový asistent bude platit do '+w.date(s.until)+'.':'Platnost hlasového asistenta již skončila.'),true,true);
        return;
      }
      w.apply(row,'claim',now,token);
      sessionStorage.setItem('js-workshop-choice',String(i));
      w.save(db);
      done=true;
      show('Aktivace vyzkoušena','U vozu '+w.cars[i].model+' je v ukázce připojen jeden telefon. Kód už nelze znovu použít. Stav zkontrolujte v přehledu ukázky.',false,true);
      history.replaceState(null,'',location.pathname);
    } catch {
      if(!done)show('Kód nelze ověřit','Zkontrolujte, že máte v prohlížeči povolené ukládání dat pro tuto ukázku.');
    }
  }
  el('claim').onclick=()=>check(true);
  window.addEventListener('storage',()=>check());
  window.addEventListener('pageshow',()=>check());
  window.addEventListener('hashchange',()=>location.reload());
  check();
})();
