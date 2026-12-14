// Field comparison only. No accounting, ownership or access decisions.
const ImportCheck=(()=>{
  'use strict';
  const ns='http://isdoc.cz/namespace/2013';
  const sample={id:'80000052',vin:'TMBTEST0000000001',km:'42350',date:'2026-10-12',
    model:'Fabia',recipient:'Testovací firma 52'};
  const tidy=s=>s.normalize('NFC').replace(/\s+/gu,' ').trim();
  const fold=s=>tidy(s).normalize('NFD').replace(/[\u0300-\u036f]/g,'').toUpperCase();
  function one(text,pattern,label){
    const hits=Array.from(text.matchAll(pattern));
    if(hits.length!==1)throw Error('Chybí nebo je nejednoznačný údaj „'+label+'“.');
    return tidy(hits[0][1]);
  }
  function stamp(s){
    const iso=s.includes('.')?s.split('.').map(a=>a.trim().padStart(2,'0')).reverse().join('-'):s;
    if(!/^\d{4}-\d\d-\d\d$/.test(iso)||!Number.isFinite(Date.parse(iso))||
       new Date(iso).toISOString().slice(0,10)!==iso)throw Error('Neplatné datum.');
    return iso;
  }
  function money(s){
    const n=s.replace(/\s/g,'').replace(',','.');
    if(!/^-?\d{1,12}(\.\d{1,4})?$/.test(n))throw Error('Nerozpoznaná částka.');
    return n.replace(/(\.\d*?)0+$/,'$1').replace(/\.$/,'');
  }
  function vehicle(s){
    const vin=one(s,/\bVIN\s*:?\s*([A-Z0-9]{17})\b/gi,'VIN').toUpperCase();
    if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(vin)||Array.from(s.matchAll(/\bVIN\b/gi)).length!==1||
       Array.from(s.matchAll(/\b[A-HJ-NPR-Z0-9]{17}\b/gi)).some(m=>m[0].toUpperCase()!==vin))
      throw Error('Neplatný VIN nebo více vozů v jednom souboru.');
    const km=one(s,/\b(\d{1,3}(?:[ \u00a0]\d{3}){1,2}|\d{1,7})\s*km\b/gi,'stav km').replace(/\s/g,'');
    return {vin,km:String(Number(km))};
  }
  function invoiceFields(s){
    const model=one(s,/za servis vozu\s+([^,\n]{1,60}),/gi,'model');
    const rz=one(s,/\bRZ\s*:?\s*([^,\n]{1,18}),/gi,'RZ');
    return {...vehicle(s),model,rz};
  }
  function fromXml(xml){
    if(/<!DOCTYPE|<!ENTITY|<\?xml-stylesheet/i.test(xml))throw Error('Nepodporovaný obsah ISDOC.');
    const doc=new DOMParser().parseFromString(xml,'application/xml');
    const root=doc.documentElement;
    if(root.localName!=='Invoice'||root.namespaceURI!==ns||root.getAttribute('version')!=='6.0.2'
      ||doc.getElementsByTagName('parsererror').length)throw Error('Očekávám fakturu ISDOC 6.0.2.');
    function get(path,optional=false){
      let current=root;
      for(const tag of path.split('/')){
        const kids=Array.from(current.children).filter(e=>e.localName===tag&&e.namespaceURI===ns);
        if(optional&&!kids.length)return '';
        if(kids.length!==1)throw Error('Nejednoznačné nebo chybějící pole ISDOC „'+tag+'“.');
        current=kids[0];
      }
      const val=tidy(current.textContent);
      if(current.children.length||(!val&&!optional))throw Error('Zkontrolujte ISDOC – '+path+'.');
      return val;
    }
    if(get('DocumentType')!=='1'||get('LocalCurrencyCode')!=='CZK'||get('ForeignCurrencyCode',true))
      throw Error('Ukázka podporuje jen běžnou fakturu v Kč. Opravné a zálohové doklady zkontrolujte zvlášť.');
    const party='AccountingCustomerParty/Party/';
    const company=get(party+'PartyName/Name',true);
    const recipient=company||get(party+'Contact/Name',true);
    const count=Array.from(root.getElementsByTagNameNS(ns,'InvoiceLine')).length;
    if(!count)throw Error('Chybí položky faktury.');
    return {...invoiceFields(get('Note')),id:get('ID'),date:stamp(get('IssueDate')),
      tax:stamp(get('TaxPointDate')),due:stamp(get('PaymentMeans/Payment/Details/PaymentDueDate')),
      amount:money(get('LegalMonetaryTotal/PayableAmount')),recipient,contactOnly:!company,count};
  }
  function fromInvoice(s){
    if(!/Odběratel\s*:/i.test(s)||!/Částky jsou uvedeny v Kč/i.test(s))throw Error('Očekávám českou fakturu z mPohody v Kč.');
    return {...invoiceFields(s),
      id:one(s,/FAKTURA\s*[-–]\s*DAŇOVÝ DOKLAD č\.\s*(\d+)\b/gi,'číslo faktury'),
      date:stamp(one(s,/Datum vystavení:\s*([\d. ]+\d)/gi,'vystavení')),
      due:stamp(one(s,/Datum splatnosti:\s*([\d. ]+\d)/gi,'splatnost')),
      tax:stamp(one(s,/Datum uskutečnění plnění:\s*([\d. ]+\d)/gi,'uskutečnění plnění')),
      amount:money(one(s,/CELKEM K ÚHRADĚ[^\n\d-]*(-?[\d ]+,\d{2})(?:\s*Kč)?[ \t]*$/gim,'celkem k úhradě'))};
  }
  function fromDSP(s){
    if(!/Potvrzení servisních úkonů/i.test(s)||!/Dílčí potvrzení/i.test(s))throw Error('Očekávám dílčí potvrzení servisních úkonů.');
    const model=one(s,/^Označení typu[ \t]+([^\n]+)/gim,'typ vozidla');
    const work=one(s,/^([^\n]+)\nDatum[ \t]+\d{4}-\d\d-\d\d/gim,'druh prohlídky');
    const more=s.match(/Provedené dodatečné práce\s*([\s\S]{1,600}?)\nProvedeno\b/i);
    const tasks=[work,...(more?more[1].split('\n'):[])].map(v=>v.replace(/^[✓✔\s]+/u,'')).filter(Boolean);
    return {...vehicle(s),model,tasks,id:one(s,/^Číslo zakázky[ \t]+(\d+)[ \t]*$/gim,'číslo zakázky'),
      date:stamp(one(s,/^Datum[ \t]+(\d{4}-\d\d-\d\d)[ \t]*$/gim,'datum servisu'))};
  }
  function field(source,parse){
    try{return parse();}catch(e){throw Error(source+' – '+e.message);}
  }
  function compare(invoice,service,without=false,order=null){
    if(!invoice||(!service&&!without)||(service&&without))throw Error('Vložte fakturu a potvrzení, nebo výslovně zvolte zakázku bez DSP.');
    const a=field('Faktura',()=>fromInvoice(invoice.text));
    const b=field('ISDOC',()=>fromXml(invoice.xml));
    const c=service?field('DSP',()=>fromDSP(service.text)):null;
    const issues=[];
    const fail=(key,why)=>issues.push({key,why});
    const names={id:'Číslo',vin:'VIN',km:'Stav km',date:'Datum',model:'Model',rz:'RZ',tax:'Datum plnění',due:'Splatnost',amount:'K úhradě'};
    for(const key of Object.keys(names)){
      if(fold(a[key])!==fold(b[key]))fail(key,'Údaj „'+names[key]+'“ ve faktuře a ISDOC nesouhlasí.');
      for(const [doc,label] of [[c,'DSP'],[order,'ukázkové zakázce']]){
        if(!doc||!(key in doc))continue;
        const same=key==='model'?fold(a.model).split(' ').includes(fold(doc.model).split(' ')[0]):a[key]===doc[key];
        if(!same)fail(key,'Údaj „'+names[key]+'“ na faktuře a v '+label+' nesouhlasí.');
      }
    }
    // A partial name (e.g. Firma 52 vs Firma 521) must never count as a match.
    const sections=invoice.text.split(/Odběratel\s*:/i);
    const buyer=sections[1]?.split(/Datum vystavení/i)||[];
    const sameName=s=>tidy(s).toLocaleUpperCase('cs')===tidy(b.recipient).toLocaleUpperCase('cs');
    if(sections.length!==2||buyer.length!==2||!b.recipient||
       buyer[0].split('\n').filter(sameName).length!==1||
       (order&&(b.contactOnly||!sameName(order.recipient))))
      fail('recipient','Jméno nebo název odběratele se nepodařilo spárovat. Zkontrolujte originály.');
    return {a,b,c,order,names,issues};
  }
  return {sample,compare};
})();
