// Embedded only in the synthetic HTML preview. No request on page load.
export function attach(grant,replace){
  const button=document.querySelector('button'),status=document.querySelector('output');
  async function post(action,fields){
    const r=await fetch('/api/v2/document/'+action,{method:'POST',cache:'no-store',redirect:'error',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({grant,...fields})});
    if(r.status!==200)throw Error();
    return r;
  }
  button.onclick=async()=>{
    if(button.disabled||!confirm(replace?'Ukončit předchozí stahování a začít znovu?':'Chcete uložit originál PDF do tohoto zařízení?'))return;
    button.disabled=true;
    status.textContent='Připravuji doklad…';
    try{
      let {ticket,total,transfer}=await (await post('start',{confirm:true,replace})).json();
      replace=transfer;
      if(!Number.isSafeInteger(total)||total<1)throw Error();
      const parts=[];
      for(let offset=0;offset<total;offset+=65536){
        if(!/^[a-f0-9]{64}$/.test(ticket))throw Error();
        const end=Math.min(offset+65536,total)-1;
        const r=await post('chunk',{ticket,transfer,range:'bytes='+offset+'-'+end});
        const data=new Uint8Array(await r.arrayBuffer()),n=end-offset+1;
        if(Number(r.headers.get('X-PDF-Bytes'))!==n||data.length!==n+(end+1<total?64:0)||
          r.headers.get('X-Content-Range')!=='bytes '+offset+'-'+end+'/'+total)throw Error();
        parts.push(data.slice(0,n));
        ticket=new TextDecoder().decode(data.subarray(n));
      }
      const a=document.createElement('a');
      a.href=URL.createObjectURL(new Blob(parts,{type:'application/pdf'}));
      a.download='doklad.pdf';a.click();
      setTimeout(()=>URL.revokeObjectURL(a.href),60000);
      replace=null;
      status.textContent='Soubor byl předán prohlížeči.';
    }catch{status.textContent='Stažení se nezdařilo. Ověřte přihlášení a otevřete náhled znovu.';}
    finally{button.disabled=false;}
  };
}
