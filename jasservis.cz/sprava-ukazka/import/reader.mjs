// PDF.js is shipped locally. Documents are parsed from memory, never from a user URL.
import {getDocument, GlobalWorkerOptions} from './pdfjs/pdf.min.mjs';
GlobalWorkerOptions.workerSrc=new URL('./pdfjs/pdf.worker.min.mjs',import.meta.url).href;
const MAX_SIZE=8*1024*1024;
const MAX_XML=1024*1024;
function pageLines(items){
  const rows=[];
  const strings=items.filter(t=>t.str?.trim()).sort((a,b)=>b.transform[5]-a.transform[5]);
  for(const item of strings){
    const y=item.transform[5];
    if(!rows.length || rows[rows.length-1].y-y>2) rows.push({y,parts:[]});
    rows[rows.length-1].parts.push(item);
  }
  return rows.map(({parts})=>parts.sort((a,b)=>a.transform[4]-b.transform[4])
    .map(t=>t.str.trim()).join(' ').normalize('NFC').replace(/\s+/gu,' ').trim()).join('\n');
}
export async function readPDF(file,invoice){
  if(!file?.size || file.size>MAX_SIZE)throw Error('Zvolte neprázdné PDF do 8 MB.');
  const bytes=new Uint8Array(await file.arrayBuffer());
  if(String.fromCharCode(...bytes.slice(0,5))!=='%PDF-')throw Error('Soubor nemá formát PDF.');
  const task=getDocument({data:bytes,verbosity:0,stopAtErrors:true,disableFontFace:true,
    useSystemFonts:false,useWasm:false,isOffscreenCanvasSupported:false,isImageDecoderSupported:false,enableXfa:false,isEvalSupported:false});
  let timer;
  async function extract(){
    const doc=await task.promise;
    if(doc.numPages>10)throw Error('V ukázce lze ověřit nejvýše 10 stran na soubor.');
    const pages=[];
    for(let i=1;i<=doc.numPages;i++){
      const page=await doc.getPage(i);
      // Some WebKit releases expose getReader() but no async iterator for streams.
      const reader=page.streamTextContent().getReader();
      const items=[];
      try{
        while(true){
          const {value,done}=await reader.read();
          if(done)break;
          if(items.length+value.items.length>12000){
            await reader.cancel();
            throw Error('Stránka obsahuje příliš mnoho textových prvků.');
          }
          for(const item of value.items)items.push(item);
        }
      }finally{
        reader.releaseLock();
      }
      const text=pageLines(items);
      if(!text || text.length>120000)throw Error('Chybí použitelný text na straně '+i+'. Zvolte původní elektronické PDF.');
      pages.push(text);
      page.cleanup();
    }
    const attachments=Object.values(await doc.getAttachments()||{});
    let xml='';
    if(invoice){
      if(attachments.length!==1 || !/\.isdoc$/i.test(attachments[0].filename))
        throw Error('Očekávám jedinou přílohu ISDOC ve faktuře z mPohody.');
      const data=attachments[0].content;
      if(!data.length || data.length>MAX_XML)throw Error('Nepodporovaná velikost ISDOC.');
      xml=new TextDecoder('utf-8',{fatal:true}).decode(data);
    }else if(attachments.length)throw Error('Potvrzení DSP obsahuje neočekávanou přílohu.');
    return {text:pages.join('\n'),xml,pages:pages.length};
  }
  try{
    return await Promise.race([extract(),new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(Error('Čtení trvá příliš dlouho. Zkontrolujte PDF.')),20000);
    })]);
  }finally{
    clearTimeout(timer);
    await task.destroy();
  }
}
