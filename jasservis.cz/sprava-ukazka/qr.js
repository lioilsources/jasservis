// QR Model 2, version 5-L, one Reed–Solomon block. Only short ASCII preview URLs.
function cardMatrix(url) {
  if (!/^[!-~]{1,106}$/.test(url)) throw Error('Odkaz se nevejde na kartičku.');
  const bits = [];
  function put(n, len) {
    for (let b=len-1; b>=0; --b) bits.push(n >>> b & 1);
  }
  put(4,4);
  put(url.length,8);
  for (const char of url) put(char.charCodeAt(0),8);
  put(0,4);
  for (let pad=0; bits.length<108*8; ++pad) put(pad%2 ? 17 : 236,8);
  function mul(a,b) {
    let n=0;
    for (;b;b>>=1) {
      if (b&1) n ^= a;
      a=(a<<1) ^ (a&128 ? 0x11d : 0);
    }
    return n;
  }
  let polynomial=[1];
  for (let k=0, root=1;k<26;++k,root=mul(root,2)) {
    polynomial.push(0);
    for(let i=k+1;i>0;--i) polynomial[i]^=mul(root,polynomial[i-1]);
  }
  const ecc=Array(26).fill(0);
  for(let i=0;i<108;i++) {
    let factor=ecc.shift() ^ parseInt(bits.slice(i*8,i*8+8).join(''),2);
    ecc.push(0);
    for(let j=0;j<26;j++) ecc[j]^=mul(factor,polynomial[j+1]);
  }
  for(const n of ecc) put(n,8);
  const size=37;
  const pattern=Array.from({length:size},()=>Array(size).fill(null));
  for(let i=0;i<size;i++) pattern[i][6]=pattern[6][i]=i%2===0;
  for(const [x,y,r] of [[3,3,4],[33,3,4],[3,33,4],[30,30,2]]) {
    for(let dy=-r;dy<=r;dy++) for(let dx=-r;dx<=r;dx++) {
      const row=pattern[y+dy];
      if(row && x+dx>=0 && x+dx<size) {
        const d=Math.max(Math.abs(dx),Math.abs(dy));
        row[x+dx]=r===2 ? d!==1 : d!==2 && d!==4;
      }
    }
  }
  function draw(mask) {
    const m=pattern.map(row=>row.slice());
    const f=8|mask;
    let rem=f;
    for(let i=0;i<10;i++) rem=(rem<<1)^((rem>>>9)*0x537);
    const format=((f<<10)|rem)^0x5412;
    for(let i=0;i<15;i++) {
      const bit=!!(format >>> i & 1);
      if(i<8) m[i<6?i:i+1][8]=m[8][size-1-i]=bit;
      else m[8][i===8?7:14-i]=m[size-15+i][8]=bit;
    }
    m[size-8][8]=true;
    let cursor=0, upwards=true;
    for(let col=size-1;col>0;col-=2) {
      if(col===6) col--;
      for(let pos=0;pos<size;pos++) {
        const y=upwards?size-1-pos:pos;
        for(let x=col;x>=col-1;--x) {
          if(m[y][x]!==null) continue;
          const p=x*y;
          const inv=[(x+y)%2,y%2,x%3,(x+y)%3,((y>>1)+Math.floor(x/3))%2,
            p%2+p%3,(p%2+p%3)%2,((x+y)%2+p%3)%2][mask]===0;
          m[y][x]=!!bits[cursor++]!==inv;
        }
      }
      upwards=!upwards;
    }
    return m;
  }
  function penalty(m) {
    let score=0, dark=0;
    for(let i=0;i<size;i++) {
      for(const row of [m[i],m.map(r=>r[i])]) {
        const s=row.map(Number).join('');
        for(const run of s.match(/0{5,}|1{5,}/g)||[]) score+=run.length-2;
        score+=40*(s.match(/(?=00001011101|10111010000)/g)||[]).length;
      }
      for(let j=0;j<size;j++) {
        const c=m[i][j];
        dark+=Number(c);
        if(i && j && c===m[i-1][j] && c===m[i][j-1] && c===m[i-1][j-1]) score+=3;
      }
    }
    return score+10*Math.floor(Math.abs(20*dark/(size*size)-10));
  }
  return Array.from({length:8},(_,id)=>draw(id)).reduce((a,b)=>penalty(a)<=penalty(b)?a:b);
}
function drawCode(svg,url) {
  const m=cardMatrix(url);
  let d='';
  m.forEach((row,y)=>row.forEach((dark,x)=>{if(dark)d+='M'+(x+4)+' '+(y+4)+'h1v1h-1z';}));
  svg.querySelector('path').setAttribute('d',d);
}
if(typeof module!=='undefined') module.exports=cardMatrix;
