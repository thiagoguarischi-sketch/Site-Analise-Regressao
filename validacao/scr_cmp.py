import json, numpy as np, pandas as pd
from scipy import stats
c=json.load(open('scr_data.json')); R=json.load(open('scr_js.json'))
df=pd.DataFrame(c); df['lp']=np.log(df.preco)
cell=df.groupby(['mkt','firma','mes']).agg(p=('preco','mean'),s=('share','mean')).reset_index()
T=sorted(cell.mes.unique())
mx=0
def chk(a,b,name):
    global mx
    if a is None or b is None or (isinstance(a,float) and np.isnan(a) and np.isnan(b)): return
    d=abs(a-b)/max(1,abs(b)); mx=max(mx,d)
    if d>1e-9: print('DIFF',name,a,b)
# perT
cell['lnp']=np.log(cell.p)
cell=cell.sort_values(['mkt','firma','mes'])
cell['dln']=cell.groupby(['mkt','firma']).lnp.diff()
# consecutive periods only (T index), all T consecutive ints
cell['prev_ok']=cell.groupby(['mkt','firma']).mes.diff()==1
cell.loc[~cell.prev_ok,'dln']=np.nan
cell['ds']=cell.groupby(['mkt','firma']).s.diff().abs(); cell.loc[~cell.prev_ok,'ds']=np.nan
pp={r['t']:r for r in R['per_period']}
for t in T:
    g=cell[cell.mes==t]
    r=pp[t]
    chk(r['price'],g.p.mean(),'price')
    cvs=[];rg=[]
    for m,gm in g.groupby('mkt'):
        if len(gm)>=2: cvs.append(gm.p.std(ddof=1)/gm.p.mean()); rg.append(gm.p.max()/gm.p.min())
    chk(r['cv'],np.mean(cvs),'cv'); chk(r['range_ratio'],np.mean(rg),'rr')
    d=g.dln.dropna()
    if t!=T[0]:
        chk(r['vol'],d.std(ddof=1),'vol'); chk(r['avg_dln'],d.mean(),'avg'); chk(r['share_change'],g.ds.dropna().mean(),'shch')
# correlation
piv={}
for (m,f),gg in cell.groupby(['mkt','firma']): piv[(m,f)]=gg.set_index('mes').dln.dropna()
cs=[];keys=list(piv)
for i in range(len(keys)):
    for j in range(i+1,len(keys)):
        if keys[i][0]!=keys[j][0]: continue
        a,b=piv[keys[i]],piv[keys[j]]; idx=a.index.intersection(b.index)
        if len(idx)>=4:
            x,y=a[idx].values,b[idx].values
            if x.std()>0 and y.std()>0: cs.append(np.corrcoef(x,y)[0,1])
chk(R['avg_corr_dlnp'],np.mean(cs),'corr'); assert R['n_pairs']==len(cs),(R['n_pairs'],len(cs))
# compare at break
perT=pd.DataFrame(R['per_period'])
def welch(a,b):
    r=stats.ttest_ind(b,a,equal_var=False); return b.mean()-a.mean(), r.statistic, r.pvalue
def varr(a,b):
    F=b.var(ddof=1)/a.var(ddof=1); p=stats.f.sf(F,len(b)-1,len(a)-1); return F,min(1,2*min(p,1-p))
def cmp(idx):
    pre=perT.iloc[:idx]; post=perT.iloc[idx:]
    dp=welch(np.log(pre.price).values,np.log(post.price).values)
    dc=welch(pre.cv.dropna().values,post.cv.dropna().values)
    dl=lambda ts: cell[cell.mes.isin(ts)].dln.dropna().values
    F,p=varr(dl(pre.t),dl(post.t))
    return dp,dc,F,p
idx=T.index(19); dp,dc,F,p=cmp(idx); t=R['test']
chk(t['price_ln']['diff'],dp[0],'dp'); chk(t['price_ln']['t'],dp[1],'tp'); chk(t['price_ln']['p'],dp[2],'pp')
chk(t['cv']['diff'],dc[0],'dc'); chk(t['cv']['p'],dc[2],'pc')
chk(t['variance']['ratio'],F,'F'); chk(t['variance']['p'],p,'pF')
# vol levels
pre=perT.iloc[1:idx].vol.dropna().values; post=perT.iloc[idx:].vol.dropna().values
w=welch(pre,post); chk(t['vol_levels']['diff'],w[0],'dvol'); chk(t['vol_levels']['p'],w[2],'pvol')
for s in R['scan']:
    i=T.index(s['t']); dp,dc,F,p=cmp(i)
    chk(s['dp'],dp[0],'sdp'); chk(s['p_price'],dp[2],'spp'); chk(s['dcv'],dc[0],'sdc'); chk(s['p_cv'],dc[2],'spc'); chk(s['var_ratio'],F,'sF'); chk(s['p_var'],p,'spF')
print('max rel diff',mx, 'scan n',len(R['scan']))
