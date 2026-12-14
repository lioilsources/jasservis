// Isolated training data. No credentials, real customers, invoices or production API.
const Workshop = (() => {
  const KEY='js-workshop-sample-v1';
  const DAY=86400000, CODE_DAYS=7, MONTHS=24, NOTICE=30;
  const cars=[
    ['Škoda Octavia III','2.0 TDI · 110 kW · DSG','TMB','123456','Zákazník 01'],
    ['Volkswagen Golf','1.5 TSI · 110 kW','WVW','234567','Zákazník 02'],
    ['Audi A4 Avant','2.0 TDI · 140 kW','WAU','345678','Zákazník 03'],
    ['SEAT Leon','1.4 TSI · 92 kW','VSS','456789','Zákazník 04'],
    ['CUPRA Formentor','1.5 TSI · 110 kW','VSS','567890','Zákazník 05']
  ].map(([model,engine,prefix,end,client],i)=>({model,engine,vin:prefix+'••••••••'+end,client,order:'DEMO-0'+(51-i)}));
  const dayFormat=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Prague',year:'numeric',month:'2-digit',day:'2-digit'});
  const timeFormat=new Intl.DateTimeFormat('cs-CZ',{timeZone:'Europe/Prague',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  function dateAt(ms) {
    const parts=dayFormat.formatToParts(ms);
    return ['year','month','day'].map(k=>parts.find(p=>p.type===k).value).join('-');
  }
  const date=d=>d.split('-').reverse().map(Number).join('. ');
  const moment=t=>date(dateAt(t))+' · '+timeFormat.format(t);
  const shift=(d,n)=>new Date(Date.parse(d)+n*DAY).toISOString().slice(0,10);
  function months(d,n) {
    const [y,m,a]=d.split('-').map(Number);
    const last=new Date(Date.UTC(y,m+n,0)).getUTCDate();
    return new Date(Date.UTC(y,m-1+n,Math.min(last,a))).toISOString().slice(0,10);
  }
  function seed(now) {
    const today=dateAt(now);
    const dates=[shift(today,-2),shift(today,-125),months(shift(today,19),-MONTHS),
      months(shift(today,-26),-MONTHS),shift(today,-42)];
    const rows=cars.map((_,i)=>({service:dates[i],access:['new','active','active','active','blocked'][i],
      log:[{at:dates[i],event:'Dokončení zakázky'}]}));
    return {rows,offset:0};
  }
  function state(row,now) {
    const today=dateAt(now), until=months(row.service,MONTHS);
    const left=(Date.parse(until)-Date.parse(today))/DAY;
    const pending=row.access==='waiting' && row.expires>now;
    let status=row.access;
    if(row.access==='waiting' && !pending) status='expired';
    if(row.access==='active' && left<0) status='ended';
    if(row.access==='active' && left>=0 && left<=NOTICE) status='soon';
    const voice=row.access==='active' && left>=0;
    return {status,pending,until,left,voice,documents:row.access==='active'};
  }
  function token() {
    const chars='ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    return Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>chars[b%32]).join('');
  }
  const messages={issue:'Vydání kartičky',replace:'Vydání náhradního kódu',transfer:'Odpojení telefonu a vydání kódu',
    unblock:'Obnovení přístupu novým kódem',block:'Zablokování přístupu',claim:'Aktivace v ukázce',
    renew:'Dokončení další zakázky',sale:'Odpojení po prodeji vozu'};
  function allowed(row,now) {
    if(row.access==='sold')return [];
    const primary={new:'issue',waiting:'replace',blocked:'unblock',active:'transfer'}[row.access];
    const ops=[primary];
    if(row.access==='active'||row.access==='waiting')ops.push('block');
    if(row.service<dateAt(now))ops.push('renew');
    ops.push('sale');
    return ops;
  }
  function apply(row,op,now,code) {
    if(op==='claim'){
      if(!code||row.code!==code||!state(row,now).pending)throw Error('Kód je použitý, neplatný nebo již vypršel.');
    } else if(!allowed(row,now).includes(op))throw Error('Akce už není dostupná. Obnovte přehled.');
    if(op==='renew'){
      row.service=dateAt(now);
    } else {
      delete row.code;
      delete row.expires;
      row.access=({block:'blocked',claim:'active',sale:'sold'})[op]||'waiting';
      if(row.access==='waiting') {
        row.code=token();
        row.expires=now+CODE_DAYS*DAY;
      }
    }
    row.log.unshift({at:moment(now),event:messages[op]});
    row.log.length=Math.min(row.log.length,40);
  }
  function load() {
    const value=localStorage.getItem(KEY);
    if(!value) return null;
    const data=JSON.parse(value);
    if(!Number.isInteger(data.offset)||!Array.isArray(data.rows)||data.rows.length!==cars.length)
      throw Error('Ukázku se nepodařilo načíst.');
    return data;
  }
  const clock=data=>Date.now()+data.offset*DAY;
  function save(data) {localStorage.setItem(KEY,JSON.stringify(data));}
  return {KEY,DAY,CODE_DAYS,MONTHS,NOTICE,cars,dateAt,date,moment,months,seed,state,allowed,apply,clock,load,save};
})();
if(typeof module!=='undefined') module.exports=Workshop;
