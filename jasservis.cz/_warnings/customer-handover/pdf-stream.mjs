// Recheck AFTER each storage read, including the first. Do not speculatively
// enqueue the next bytes while the client is not pulling. Already sent bytes
// and intermediate network buffers cannot be recalled.
export const BLOCK=64*1024;
export function guardedPDF(body,allowed) {
  const reader=(body?.getReader ? body : new Response(body).body).getReader();
  let rest,stopped=false;
  async function stop() {
    if(stopped) return;
    stopped=true;
    rest=null;
    try {await reader.cancel();} catch {} finally {reader.releaseLock();}
  }
  return new ReadableStream({
    async pull(controller) {
      try {
        while(!rest?.byteLength) {
          const {done,value}=await reader.read();
          if(stopped) return;
          if(done){stopped=true;reader.releaseLock();controller.close();return;}
          if(!(value instanceof Uint8Array)) throw Error();
          rest=value;
        }
        if(!await allowed()) throw Error();
        if(stopped) return;
        const chunk=rest.slice(0,BLOCK);
        rest=rest.subarray(chunk.byteLength);
        controller.enqueue(chunk);
      } catch {
        if(!stopped) controller.error(new Error('Přenos dokumentu byl přerušen.'));
        await stop();
      }
    },
    cancel:stop
  },{highWaterMark:0});
}
