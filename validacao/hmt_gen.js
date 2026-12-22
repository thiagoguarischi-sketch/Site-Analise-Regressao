const H=require('../server/compute/hmt.js');
let seed=123;const rnd=()=>{seed=(seed*16807)%2147483647;return seed/2147483647};
const cases=[];const out=[];
for(let k=0;k<8;k++){
  const J=4+Math.floor(rnd()*3); const alpha=0.8+rnd()*1.2; const sigma=k%2?0:0.2+rnd()*0.5;
  const a=Array.from({length:J},()=>1+rnd()); const p=Array.from({length:J},()=>1+rnd());
  const nest=Array.from({length:J},(_,j)=>j%2); const firms=Array.from({length:J},(_,j)=>'F'+Math.floor(j/1.5));
  const M=1000+Math.floor(rnd()*9000);
  const sh=(pv)=>{const e=a.map((aj,j)=>Math.exp((aj-alpha*pv[j])/(1-sigma)));const D=[0,0];e.forEach((v,j)=>D[nest[j]]+=v);const den=1+Math.pow(D[0],1-sigma)+Math.pow(D[1],1-sigma);return Float64Array.from(e.map((v,j)=>v*Math.pow(D[nest[j]],-sigma)/den));};
  const incl=(pv)=>{const e=a.map((aj,j)=>Math.exp((aj-alpha*pv[j])/(1-sigma)));const D=[0,0];e.forEach((v,j)=>D[nest[j]]+=v);return Math.log(1+Math.pow(D[0],1-sigma)+Math.pow(D[1],1-sigma));};
  const ds=(pv)=>{const h=1e-6;return Array.from({length:J},(_,j)=>Array.from({length:J},(_,kk)=>{const u=Float64Array.from(pv),d=Float64Array.from(pv);u[kk]+=h;d[kk]-=h;return (sh(u)[j]-sh(d)[j])/(2*h);}));};
  const mod={J,p:Float64Array.from(p),names:Array.from({length:J},(_,j)=>'P'+j),firms,alpha,M,shares:sh,ds,incl};
  const cs={J,alpha,sigma,a,p,nest,firms,M};
  try{
    const mf=[firms[0],firms.find(f=>f!==firms[0])];
    const ss=H.runSSNIP(mod,{x:5,products:['P0']});
    const ss2=H.runSSNIP(mod,{x:10,products:['P0','P1']});
    const mg=H.runMergerGrid(mod,mf,{effGrid:[0,5,15]});
    const co=H.runCoord(mod,{firms:mf,efficiency:5});
    out.push({cs,mf,ss,ss2,mg,co}); 
  }catch(e){console.log('case',k,'err',e.message)}
}
require('fs').writeFileSync('hmt_js.json',JSON.stringify(out));console.log(out.length,'casos');
