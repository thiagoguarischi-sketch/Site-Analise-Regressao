const {analyzeScreens}=require('../server/compute/screens.js');
let seed=7;const rnd=()=>{seed=(seed*16807)%2147483647;return seed/2147483647};const nrm=()=>Math.sqrt(-2*Math.log(rnd()+1e-12))*Math.cos(2*Math.PI*rnd());
const c={firma:[],mes:[],preco:[],share:[],mkt:[]};
for(let m=0;m<3;m++)for(let t=1;t<=36;t++)for(let f=0;f<4;f++){ if(rnd()<0.08) continue; const cart=t>18;const p=(100+10*m)*(cart?1.12:1)*Math.exp((cart?0.01:0.05)*nrm()+0.01*t/36);c.firma.push('F'+f);c.mes.push(t);c.preco.push(p);c.share.push(25+2*nrm()+m);c.mkt.push('M'+m);}
const r=analyzeScreens({columns:c},{firm:'firma',time:'mes',price:'preco',share:'share',market:'mkt',breakTime:19,scan:true});
require('fs').writeFileSync('scr_data.json',JSON.stringify(c));require('fs').writeFileSync('scr_js.json',JSON.stringify(r));
console.log(Object.keys(r.per_period[0]), Object.keys(r.scan[0]), r.test.variance, r.avg_corr_dlnp, r.n_pairs);
