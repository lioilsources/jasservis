(() => {
  'use strict';
  const byId=id=>document.getElementById(id);
  const invoice=byId('invoice'),service=byId('service'),without=byId('without');
  const status=byId('status'),result=byId('result'),preview=byId('preview');
  const demos=Array.from(document.querySelectorAll('[data-demo]'));
  const check=byId('check-files'),recipient=byId('recipient'),prepare=byId('prepare');
  const number=new Intl.NumberFormat('cs-CZ');
  const currency=new Intl.NumberFormat('cs-CZ',{style:'currency',currency:'CZK',minimumFractionDigits:2});
  const date=d=>d.split('-').reverse().map(Number).join('. ');
  let version=0,proposed=null,busy=false;
  function refresh(){
    check.disabled=busy||!invoice.files.length||(!service.files.length&&!without.checked);
    service.disabled=without.checked;
    for(const button of demos)button.disabled=busy;
  }
  function clear(all=false){
    version++;
    if(all){invoice.value='';service.value='';without.checked=false;}
    proposed=null;
    status.hidden=result.hidden=preview.hidden=byId('handover').hidden=true;
    byId('comparison').textContent=byId('errors').textContent=byId('work').textContent='';
    byId('subtitle').textContent=byId('book').textContent=byId('bill').textContent=status.textContent='';
    recipient.checked=false;
    prepare.disabled=true;
    demos.forEach(b=>b.setAttribute('aria-pressed','false'));
    refresh();
  }
  function message(text,kind){
    status.className=kind;
    status.hidden=false;
    status.textContent=text;
    if(kind){
      status.focus({preventScroll:true});
      status.scrollIntoView({block:'start'});
    }
  }
  function make(tag,text,cls=''){
    const el=document.createElement(tag);
    el.className=cls;el.textContent=text;
    return el;
  }
  function display(key,val){
    if(val===undefined)return '–';
    if(key==='vin')return val.slice(0,3)+'••••••••'+val.slice(-6);
    if(key==='rz')return '•••'+val.slice(-2);
    if(key==='amount')return currency.format(Number(val));
    if(key==='km')return number.format(Number(val))+' km';
    if(['date','due','tax'].includes(key))return date(val);
    return val;
  }
  function report(data){
    const {a,b,c,issues,order,names}=data;
    result.hidden=false;
    const valid=issues.length===0;
    byId('buyer-note').hidden=!b.contactOnly;
    byId('errors').hidden=valid;
    for(const issue of issues)byId('errors').append(make('li',issue.why));
    byId('source').textContent=order?'Vzory dílny':'Vlastní soubory · bez ověření proti zakázce';
    byId('subtitle').textContent='Počet položek ISDOC: '+b.count+(c?' · Faktura a DSP':' · Zakázka bez DSP')+
      ' · VIN porovnán v celé délce';
    const cols=['Údaj','Faktura','ISDOC','DSP','Zakázka'];
    const grid=byId('comparison');
    const head=make('div','','field');
    cols.forEach(t=>head.append(make('b',t)));
    grid.append(head);
    for(const [key,name] of Object.entries(names)){
      const mismatch=issues.some(v=>v.key===key);
      const row=make('div','','field'+(mismatch?' mismatch':''));
      row.append(make('b',name+(mismatch?' · neshoda':'')));
      [a,b,c,order].forEach((item,index)=>{
        const value=item?.[key];
        const cell=make('div','','cell'+(value===undefined?' na':''));
        cell.append(make('small',cols[index+1]),make('span',display(key,value)));
        row.append(cell);
      });
      grid.append(row);
    }
    byId('work').textContent=c?'Podle DSP – '+c.tasks.join(' · '):'Bez DSP se připraví pouze faktura.';
    if(valid&&order){
      proposed=data;
      byId('handover').hidden=false;
    }
    message(!valid?'Kontrola zastavena. Zkontrolujte rozdíly v dokladech.':
      order?'Kontrolované údaje souhlasí. Zkontrolujte příjemce.':
      b.contactOnly?'Údaje o voze a dokladu souhlasí. Odběratele ověřte ručně.':
      'Kontrolované údaje v souborech souhlasí. Příjemce a zakázka vyžadují samostatné ověření.',valid?(b.contactOnly?'review':'ok'):'bad');
  }
  async function sampleFile(name){
    const response=await fetch('vzory/'+name+'.pdf',{cache:'no-store',redirect:'error'});
    if(!response.ok)throw Error('Zkušební PDF se nepodařilo načíst. Obnovte náhled.');
    return new Blob([await response.arrayBuffer()],{type:'application/pdf'});
  }
  async function run(demo){
    if(busy)return;
    clear(!!demo);
    const current=version;
    busy=true;refresh();
    if(demo)demos.find(b=>b.dataset.demo===demo).setAttribute('aria-pressed','true');
    const single=demo?demo==='single':without.checked;
    message('Načítám dokumenty v prohlížeči…','');
    let stage='Čtečka PDF';
    try{
      const {readPDF}=await import('./reader.mjs');
      if(current!==version)return;
      stage='Faktura';
      const first=await readPDF(demo?await sampleFile(demo==='amount'?'rozpor':'faktura'):invoice.files[0],true);
      if(current!==version)return;
      stage='DSP';
      const second=single?null:await readPDF(demo?await sampleFile(demo==='vin'?'jiny-vuz':'servis'):service.files[0],false);
      if(current!==version)return;
      stage='Kontrola';
      report(ImportCheck.compare(first,second,single,demo?ImportCheck.sample:null));
    }catch(error){
      if(current!==version)return;
      const hint=stage==='Čtečka PDF'?'Obnovte přihlášení do náhledu a otevřete stránku v aktuálním prohlížeči.':
        error.name==='Error'?error.message:'Soubor se nepodařilo přečíst. Použijte původní PDF bez hesla.';
      message(stage+' – '+hint,'bad');
    }finally{
      busy=false;refresh();
    }
  }
  invoice.onchange=service.onchange=()=>clear();
  without.onchange=()=>{service.value='';clear();};
  byId('clear').onclick=()=>{clear(true);window.scrollTo(0,0);};
  demos.forEach(b=>b.onclick=()=>run(b.dataset.demo));
  check.onclick=()=>run(null);
  recipient.onchange=()=>{prepare.disabled=!recipient.checked;preview.hidden=true;};
  prepare.onclick=()=>{
    if(!proposed||!recipient.checked||!proposed.order||proposed.issues.length)return;
    const {a,c}=proposed;
    byId('book').textContent=c?date(c.date)+' · '+display('km',c.km)+' · '+c.tasks.join(', '):'Bez nového záznamu';
    byId('open-book').hidden=!c;
    byId('bill').textContent='Č. '+a.id+' · '+date(a.date)+' · '+display('amount',a.amount);
    preview.hidden=false;
    preview.focus({preventScroll:true});
    preview.scrollIntoView({block:'start'});
  };
  window.addEventListener('pagehide',()=>clear(true));
  clear(true);
})();
