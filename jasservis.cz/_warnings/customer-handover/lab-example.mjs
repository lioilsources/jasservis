import assert from 'node:assert/strict';
export function example(size) {
  const text='BT /F1 14 Tf 50 700 Td (TEST ONLY - visible first page) Tj ET\n';
  const objects=['<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>',
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Length '+text.length+' >>\nstream\n'+text+'endstream'];
  let data='%PDF-1.4\n',xref='xref\n0 6\n0000000000 65535 f \n';
  for(const [i,object] of objects.entries()){
    xref+=String(data.length).padStart(10,'0')+' 00000 n \n';
    data+=(i+1)+' 0 obj\n'+object+'\nendobj\n';
  }
  const end=xref+'trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n';
  const offset=size-end.length-'0000000\n%%EOF\n'.length;
  const pad=offset-data.length;
  const result=Buffer.from(data+('%'+'X'.repeat(78)+'\n').repeat(Math.floor(pad/80))+
    (pad%80?'%'.padEnd(pad%80-1,'X')+'\n':'')+end+offset+'\n%%EOF\n');
  // Mark the beginning of each 64 KiB region within a PDF comment.
  for(let n=0;n<32;n++){
    const start=result.indexOf('%XXX',n*65536+1024);
    assert.ok(start>=0&&start<n*65536+1120);
    result.write('BLOK_'+String(n+1).padStart(2,'0'),start+1,'ascii');
  }
  return result;
}
