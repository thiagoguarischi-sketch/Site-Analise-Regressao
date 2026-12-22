import json, numpy as np
from scipy.optimize import fsolve, minimize
R=json.load(open('hmt_js.json')); worst=0
def rel(a,b):
    return abs(a-b)/max(1,abs(b))
def chk(name,a,b,tol=1e-6):
    global worst
    if a is None and b is None: return
    if a is None or b is None or (isinstance(a,float) and np.isnan(a)!=np.isnan(b)): print('DIFF',name,a,b); return
    if isinstance(a,float) and np.isnan(a): return
    d=rel(a,b); worst=max(worst,d)
    if d>tol: print('DIFF',name,a,b,d)
for ci,C in enumerate(R):
    cs=C['cs']; J=cs['J']; al=cs['alpha']; sg=cs['sigma']; a=np.array(cs['a']); p0=np.array(cs['p']); nest=np.array(cs['nest']); firms=np.array(cs['firms']); M=cs['M']
    def sh(p):
        e=np.exp((a-al*p)/(1-sg)); D=np.array([e[nest==g].sum() for g in (0,1)])
        den=1+(D**(1-sg)).sum(); return e*D[nest]**(-sg)/den
    def incl(p):
        e=np.exp((a-al*p)/(1-sg)); D=np.array([e[nest==g].sum() for g in (0,1)]); return np.log(1+(D**(1-sg)).sum())
    def jac(p):
        h=1e-6; Jm=np.zeros((J,J))
        for k in range(J):
            u=p.copy();d=p.copy();u[k]+=h;d[k]-=h; Jm[:,k]=(sh(u)-sh(d))/(2*h)
        return Jm
    def O(own): return (own[:,None]==own[None,:]).astype(float)
    def foc(p,c,own,free=None):
        s=sh(p); Jm=jac(p); Om=O(own)
        # FOC for product j: s_j + sum_k O_jk (p_k-c_k) ds_k/dp_j = 0
        g=s+ (Om*Jm.T)@(p-c)   # Jm.T[j,k]=ds_k/dp_j
        return g
    mk=lambda p,own: np.linalg.solve(-(O(own)*jac(p).T),sh(p))
    c=p0-mk(p0,firms)
    def nash(own,c,free=None,start=None,fixed=None):
        p=(start if start is not None else p0).copy(); idx=np.arange(J) if free is None else np.where(free)[0]
        def f(x):
            q=p.copy(); q[idx]=x; return foc(q,c,own)[idx]
        sol=fsolve(f,p[idx],xtol=1e-13); q=p.copy(); q[idx]=sol; return q
    prof=lambda p,c,idx: ((p-c)*sh(p))[idx].sum()
    # SSNIP
    for key,x,prods in (('ss',0.05,[0]),('ss2',0.10,[0,1])):
        r=C[key]['test']; idx=np.array(prods); s0=sh(p0); pn=p0.copy(); pn[idx]*=1+x; s1=sh(pn)
        q0,q1=s0[idx].sum(),s1[idx].sum(); pi0=prof(p0,c,idx); pi1=prof(pn,c,idx)
        m=((p0-c)*s0)[idx].sum()/(p0*s0)[idx].sum()
        chk(key+' actual',r['actual_loss_pct'],100*(1-q1/q0)); chk(key+' crit',r['critical_loss_pct'],100*x/(x+m)); chk(key+' margin',r['margin_pct'],100*m)
        chk(key+' dpi',r['profit_change_pct'],100*(pi1/pi0-1))
        # monopolist optimum, others fixed
        res=minimize(lambda z: -prof(np.where(np.isin(np.arange(J),idx),0,p0)+np.bincount(idx,weights=z,minlength=J),c,idx),p0[idx],method='Nelder-Mead',options={'xatol':1e-11,'fatol':1e-14,'maxiter':20000})
        po=p0.copy(); po[idx]=res.x
        chk(key+' opt',r['optimal_price_increase_pct'],100*((s0[idx]*po[idx]).sum()/(s0[idx]*p0[idx]).sum()-1),1e-5)
    # merger grid
    mf=C['mf']; own1=np.where(np.isin(firms,mf),mf[0],firms); mg=np.isin(firms,mf)
    s0=sh(p0)
    base=None
    for row in C['mg']['rows']:
        e=row['eff_pct']/100; c1=np.where(mg,c*(1-e),c); pn=nash(own1,c1)
        s1=sh(pn); idx=np.where(mg)[0]
        chk('mg price',row['price_change_merging_pct'],100*((s0[idx]*pn[idx]).sum()/(s0[idx]*p0[idx]).sum()-1),1e-6)
        chk('mg priceall',row['price_change_all_pct'],100*((s0*pn).sum()/(s0*p0).sum()-1),1e-6)
        dcs=(incl(pn)-incl(p0))/al*M; dps=(((pn-c1)*s1).sum()-((p0-c)*s0).sum())*M
        chk('mg dcs',row['delta_cs'],dcs,1e-6); chk('mg dps',row['delta_ps'],dps,1e-6)
        a1=(s0[idx]*pn[idx]).sum(); b1=(s0[idx]*c1[idx]).sum()
        if row['eff_pct']==0: base=(a1,b1)
        else:
            chk('mg pass',row['pass_through'],(a1-base[0])/(base[1]-b1)*-1*-1 if False else (a1-base[0])/(b1-(s0[idx]*c[idx]).sum()) ,1e-6)
    # eficiencia requerida
    ereq=C['mg']['eff_required_price_pct']
    if ereq is not None and ereq>0:
        e=ereq/100; c1=np.where(mg,c*(1-e),c); pn=nash(own1,c1); idx=np.where(mg)[0]
        chk('ereq→0',100*((s0[idx]*pn[idx]).sum()/(s0[idx]*p0[idx]).sum()-1),0.0,1e-5)
    ecs=C['mg']['eff_required_cs_pct']
    if ecs is not None and ecs>0:
        e=ecs/100; c1=np.where(mg,c*(1-e),c); pn=nash(own1,c1); print('ereq cs',ci,ecs,(incl(pn)-incl(p0))/al*M)
    # coordenação
    def regime(own,cc):
        pN=nash(own,cc); u=np.unique(own,return_index=True)[0]
        piN={f:prof(pN,cc,np.where(own==f)[0]) for f in u}; tot=sum(piN.values())
        allidx=np.arange(J)
        res=minimize(lambda z:-prof(z,cc,allidx),pN,method='Nelder-Mead',options={'xatol':1e-11,'fatol':1e-14,'maxiter':40000}); pc=res.x
        piCj=prof(pc,cc,allidx); rows={}
        for f in u:
            idx=np.where(own==f)[0]; piC=piCj*piN[f]/tot
            r2=minimize(lambda z:-prof(np.where(np.isin(allidx,idx),0,pc)+np.bincount(idx,weights=z,minlength=J),cc,idx),pc[idx],method='Nelder-Mead',options={'xatol':1e-11,'fatol':1e-14,'maxiter':20000})
            pdv=pc.copy(); pdv[idx]=r2.x; piD=prof(pdv,cc,idx)
            rows[f]=dict(N=piN[f],C=piC,D=piD,d=(piD-piC)/(piD-piN[f]) if piD>piN[f] else float('nan'))
        return rows
    def comp(js,own,cc,tag):
        rows=regime(own,cc)
        for r in js['rows']:
            q=rows[r['firm']]; chk(tag+' piN',r['profit_nash'],q['N'],1e-6); chk(tag+' piC',r['profit_collusive'],q['C'],1e-5); chk(tag+' piD',r['profit_deviation'],q['D'],1e-5); chk(tag+' d*',r['critical_delta'],q['d'],1e-4)
    comp(C['co']['pre'],firms,c,'pre')
    e=0.05; c1=np.where(mg,c*(1-e),c); comp(C['co']['post'],own1,c1,'post')
print('casos',len(R),'pior diferença relativa',worst)
