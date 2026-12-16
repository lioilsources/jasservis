(()=>{
 const dialog=document.querySelector('#camera-info'), file=dialog.querySelector('input'), photo=dialog.querySelector('img'), status=dialog.querySelector('[role=status]');
 const note=status.textContent;
 function clear(){photo.hidden=true;if(photo.hasAttribute('src'))URL.revokeObjectURL(photo.src);photo.removeAttribute('src');status.textContent=note;}
 document.querySelector('#camera-open').onclick=()=>dialog.showModal();
 dialog.onclose=()=>{clear();file.value='';};
 file.onchange=()=>{
   clear();
   const f=file.files[0];if(!f)return;
   if(!/^image\/(?:jpeg|png|webp|heic|heif)$/i.test(f.type)||f.size>20*1024*1024){status.textContent='Vyberte fotku JPG, PNG, WebP nebo HEIC do 20 MB.';return;}
   photo.onerror=()=>{clear();status.textContent='Fotku se nepodařilo zobrazit. Zkuste JPG.';};
   photo.src=URL.createObjectURL(f);photo.hidden=false;
 };
})();