# Builds the broken versions of the car parts from the finished car model: py -3.11 -I dmg.py <car.pwm> <work folder> [piece names]   -> p/*.npz (then ao_dmg.py in Blender, then dmg_pack.py)
# Nothing here is tied to one version of the car: parts are found by their place, size and material.
import sys,os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np, geo, pwm
from geo import nrm
from dmglib import *
PIECES=["core0","nose0","nose1","nose2","fwl0","fwl1","fwl2","fwr0","fwr1","fwr2","fsl0","fsl1","fsr0","fsr1","ffl0","ffl1","ffr0","ffr1","sl0","sl1","sl2","sr0","sr1","sr2","re0","re1l","re1r","re2l","re2r","re3","rsl0","rsl1","rsr0","rsr1","stl1","str1","hubl0","hubr0"]
WH={"fl":(1.55,.36,-.8),"fr":(1.55,.36,.8),"rl":(-2.05,.36,-.78),"rr":(-2.05,.36,.78)}; KP={"stl":(1.55,.19,-.675),"str":(1.55,.19,.675)}
def xform(c,off,camber,toe): R=rotm((0,1,0),np.radians(toe))@rotm((1,0,0),np.radians(camber)); c=np.array(c); return R,c+np.array(off)-R@c   # p -> R p + t in the car frame
XF={"fl":xform(WH["fl"],(-.085,.016,.040),6,11),"fr":xform(WH["fr"],(-.060,.022,-.030),9,-8),"rl":xform(WH["rl"],(.040,.018,.025),7,-6),"rr":xform(WH["rr"],(.040,.018,-.025),-7,6)}
H=(.0120,.036,.06)
def load(f):
    m=pwm.load(f); out={}
    for (l,p),(v,t) in m.items():
        if p not in("body","hubs","steer_FL","steer_FR"): continue
        N=pwm.normals(v); P=v["p"].astype(float); R=P+(KP["stl"] if p=="steer_FL" else KP["str"] if p=="steer_FR" else (0,0,0)); out[(l,p)]=Soup(M=v["m"][t[:,0]],P=P[t],N=N[t],O=N[t],U=v["u"].astype(float)[t],C=v["c"].astype(float)[t]/255,D=np.zeros((len(t),3,4)),R=R[t])
    return out
def bx(S):
    """connected pieces of a soup and their boxes"""
    c=comps(S); n=c.max()+1; lo=np.full((n,3),9.); hi=np.full((n,3),-9.); np.minimum.at(lo,c,S.R.min(1)); np.maximum.at(hi,c,S.R.max(1)); return c,lo,hi
def sections(S,l):
    """name of the section for every triangle of the body"""
    c,lo,hi=bx(S); lo=lo[c]; hi=hi[c]; m=(lo+hi)/2; big=c==np.argmax(np.bincount(c)); g=S.R.mean(1); x,y,z=g.T; mat=S.M[:,0]; az=np.maximum(np.abs(lo[:,2]),np.abs(hi[:,2])); mz=np.where(lo[:,2]*hi[:,2]<0,0,np.minimum(np.abs(lo[:,2]),np.abs(hi[:,2]))); sd=np.where(z<0,"l","r"); s=np.full(len(S),"core",object); J=lambda a:np.array([a+q for q in sd],object)
    s[big]=np.where(x>1.2,"nose",np.where(x<-1.55,"re",J("s")))[big]; o=~big
    fw=o&(lo[:,0]>1.85)&(hi[:,1]<.45)&~np.isin(mat,(4,11)); s[fw]=J("fw")[fw]
    s[o&np.isin(mat,(4,11))&(m[:,0]>1.6)]="nose"
    fs=o&~fw&(m[:,0]>1.15)&(m[:,0]<1.9)&np.isin(mat,(3,14,15,2))&(m[:,1]<.56)&(az>.12); s[fs]=J("fs")[fs]
    fl=o&(hi[:,0]-lo[:,0]>2)&(hi[:,1]<.25)&(az>.6); s[fl]=np.where(x>.1,J("ff"),J("s"))[fl]
    st=o&~fl&(lo[:,0]>-.6)&(hi[:,0]<.9)&(hi[:,1]<.25)&(m[:,0]>-.1)&(mz>.2)&(mat==2); s[st]=J("ff")[st]
    ew=o&~fl&(mz>.75)&(hi[:,1]<.16)&(hi[:,0]<.4)&(lo[:,0]>-1.5); s[ew]=J("s")[ew]
    mi=o&(m[:,0]>0)&(m[:,0]<.35)&(mz>.25)&(m[:,1]>.5)&~((mat==1)&(hi[:,0]-lo[:,0]>.6)); s[mi]=J("s")[mi]
    re=o&(m[:,0]<-1.6)&(hi[:,0]-lo[:,0]<2.2); s[re]="re"
    rs=o&(m[:,0]<-1.7)&(m[:,0]>-2.52)&np.isin(mat,(3,14,15,2))&(m[:,1]>.17)&(m[:,1]<.56)&(hi[:,0]-lo[:,0]<.62)&(mz>.01)&(((az>.45)&(lo[:,1]>.17))|((mat==15)&(az<.62))); s[rs]=J("rs")[rs]
    return s.astype(str)
def near_h(f,l,w=.10,coarse=9.):
    a=H[l]
    def g(q): v=np.abs(f(q)); return np.where(v<w*.75,a+np.clip(v-.016,0,1)*.55,coarse)
    return g
WIRES=[(.55,.38,.02),(.03,.10,.42),(.45,.03,.025),(.50,.50,.48),(.02,.02,.022),(.03,.26,.08),(.02,.02,.022),(.42,.20,.02)]
def loom(p0,d,n,L,seed,r=.0021,ground=.03):
    """wires that hang out of a wound"""
    g=np.random.default_rng(seed); out=[]
    for i in range(n):
        a=np.array(p0)+g.normal(0,.010,3); q=[a]; v=nrm(np.array(d,float)+g.normal(0,.35,3)); ln=L*g.uniform(.45,1.1)
        for k in range(1,7): v=nrm(v+np.array([0,-.42,0])+g.normal(0,.28,3)); w=q[-1]+v*ln/6; w[1]=max(w[1],ground+.002*i); q.append(w)
        out.append(tube(q,r*g.choice([.8,1,1.5]),RUBB,WIRES[(i+seed)%8],6,20,rough=.5))
        if g.random()<.45: e=nrm(np.cross(v,[.1,1,.2])); out.append(obj(geo.box(q[-1],(.022,.012,.014),bev=.002,axes=np.stack([nrm(v),e,nrm(np.cross(v,e))])),RUBB,(.02,.02,.022) if i%2 else (.35,.34,.32)))
    return cat(out)
rad=lambda R,cy:(lambda y,z:(y,z,np.maximum(np.hypot(y,z),1e-3)))(R[...,1]-cy,R[...,2])
V3=lambda x,y,z:np.stack(np.broadcast_arrays(x,y,z),-1)
# ---------------------------------------------------------------- nose
def nose(S,l,heavy):
    c,lo,hi=bx(S); big=c==np.argmax(np.bincount(c)); rest=S.sel(~big); S=S.sel(big); tub=S.copy(); sd=11 if heavy else 23; cy=.30 if heavy else .20
    if heavy:
        n=11; g=np.random.default_rng(5); ed=g.uniform(-.055,.075,n); bn=g.uniform(-.055,.085,n); sl=g.uniform(.05,.15,n)
        def geom(R): i,d,u=petals(R,cy,n,3); up=np.clip((R[...,1]-.28)/.12,0,1); return i,d,u,up,1.915+.120*up**1.5+ed[i]*(1-.3*up)
        def f(R): i,d,u,up,xc=geom(R); a=np.clip((R[...,0]-xc+sl[i])/sl[i],0,1.6); return np.minimum(xc-R[...,0]+jag(R,.038,sd),d-.010*a**1.3+(a<=0)*1.)
        def mv(R):
            i,d,u,up,xc=geom(R); a=np.clip((R[...,0]-xc+.17)/.17,0,1.5); w=ss(1.55,1.80,R[...,0]); y,z,r=rad(R,cy); k=bn[i]*a**2+(u-.5)*(bn[(i+3)%n])*a**2*1.2+folds(R,8)*.012*a+folds(R,18,5,.03,.09)*.0045*np.minimum(a,1)
            return V3(-.045*a**2*(.4+.6*up)-.010*w,y/r*k-.060*a**2*up-.010*a*w,z/r*k+.004*w*folds(R,31))
        S=refine(S,near_h(lambda q:np.where(q[...,0]>1.62,np.minimum(np.abs(f(q)),np.abs(geom(q)[4]-q[...,0]-.05)*.7),9),l,.14)); S.D[...,1]=ss(1.25,1.80,S.R[...,0])*np.clip(.55+.6*vnoise(S.R,.16,4),0,1); S.D[...,2]=ss(1.55,1.9,S.R[...,0])*.8; bend(S,mv); out=[shell_tear(S,f,l,.009,.17,sd,(420,.007,.050),.035)]
        w,(rc,a,r)=wall(tub,1.815,.010,.012,CARS,(.03,.03,.032),.5); out.append(w)
        w2,_=wall(tub,1.70,.012,.004,INNER,(.03,.03,.032),.8); out.append(w2)
        if l<2:
            # the rest of the crash structure: a smaller tube, broken in several layers
            t=tub.sel((tub.R[:,:,0]>1.74).all(1)&(tub.R[:,:,0]<2.30).all(1)); k=.70; yc=cy-.10*(t.P[...,0]-1.9); t.P=V3(t.P[...,0],yc+(t.P[...,1]-yc)*k,t.P[...,2]*k); t.R=t.P.copy(); t.M[:]=(CARB,90,0,0); t.C[...,:3]=.3; t.U[:]=0
            e2=g.uniform(-.05,.06,7); b2=g.uniform(-.05,.05,7)
            def f2(R): q=petals(R,cy,7,9); return np.minimum(1.955+e2[q[0]]-R[...,0]+jag(R,.030,41),q[1]-.007*np.clip((R[...,0]-1.88)/.08,0,1.5)+(R[...,0]<1.87))
            def m2(R): i,d,u=petals(R,cy,7,9); a=np.clip((R[...,0]-1.85)/.14,0,1.4); y,z,r=rad(R,cy); q=b2[i]*a**2+folds(R,55,5,.03,.08)*.007*a; return V3(-.02*a,y/r*q,z/r*q)
            t=refine(t,near_h(f2,l,.09)); bend(t,m2); out.append(shell_tear(t,f2,l,.007,.12,43,(420,.006,.040),0.0))
            for sg in(-1,1):   # fittings on the bulkhead: brake cylinders, bent studs, pipes
                out+= [obj(geo.cyl((1.82,.345,.050*sg),(1.90,.342,.052*sg),.0165,14,.002),METAL,(.50,.50,.52),.35,1),obj(geo.cyl((1.90,.342,.052*sg),(1.925,.341,.053*sg),.0085,10,.001),METAL,(.55,.45,.20),.3,1)]
                for y in(.215,.385): b=np.array([1.82,y,.105*sg]); out.append(tube([b,b+[.022,0,0],b+[.040,-.004,.004*sg],b+[.056,-.014,.012*sg]],.0062,METAL,(.52,.52,.54),8,8,rough=.35,metal=1))
                out.append(tube([(1.92,.341,.053*sg),(1.955,.335,.058*sg),(1.965,.300,.075*sg),(1.93,.255,.095*sg),(1.86,.235,.110*sg),(1.80,.23,.115*sg)],.0036,RUBB,(.035,.035,.038),8,22,rough=.45))
            out.append(obj(geo.box((1.845,.262,0),(.055,.045,.185),bev=.006),METAL,(.22,.22,.23),.5,1)); out.append(loom((1.84,.305,-.02),(1,.25,-.25),6 if l==0 else 2,.30,3)); out.append(loom((1.83,.24,.07),(1,.1,.4),5 if l==0 else 1,.24,6))
        return cat(out)
    n=6; g=np.random.default_rng(8); ed=g.uniform(-.03,.035,n); bn=g.uniform(-.03,.03,n)
    def f(R): i,d,u=petals(R,cy,n,5); xc=2.375+ed[i]; a=np.clip((R[...,0]-xc+.08)/.08,0,1.4); return np.minimum(xc-R[...,0]+jag(R,.030,sd),d-.006*a+(a<=0)*1.)
    def mv(R): i,d,u=petals(R,cy,n,5); xc=2.375+ed[i]; a=np.clip((R[...,0]-xc+.11)/.11,0,1.4); y,z,r=rad(R,cy); q=bn[i]*a**2+folds(R,12,5,.03,.09)*.006*a; return V3(-.015*a,y/r*q-.012*a**2,z/r*q)
    S=refine(S,near_h(f,l,.12)); S.D[...,1]=ss(1.95,2.35,S.R[...,0])*np.clip(.4+.7*vnoise(S.R,.12,4),0,1); S.D[...,2]=ss(2.0,2.35,S.R[...,0])*.6; bend(S,mv); out=[shell_tear(S,f,l,.007,.12,sd,(400,.005,.032),.025),rest]
    w,_=wall(tub,2.25,.008,.02,CORE,(.12,.11,.09),.9); out.append(w)
    if l<2:
        for sg in(-1,1): out.append(obj(geo.cyl((2.25,.175,.030*sg),(2.325,.168,.030*sg),.010,10,.002),METAL,(.45,.45,.46),.4,1))
        out.append(loom((2.27,.19,.0),(1,0,.3),3,.10,4))
    return cat(out)
# ---------------------------------------------------------------- front wing, one side
def fwing(S,l,s,med):
    F0=lambda R:R*[1,1,s]; c,lo,hi=bx(S); out=[]; sd=60 if s>0 else 90; mid=(lo+hi)/2; Az=np.maximum(np.abs(lo[:,2]),np.abs(hi[:,2])); Mz=np.where(lo[:,2]*hi[:,2]<0,0,np.minimum(np.abs(lo[:,2]),np.abs(hi[:,2]))); paint=np.zeros(len(lo),bool); np.logical_or.at(paint,c,S.M[:,0]==1)
    el=[i for i in range(len(lo)) if paint[i] and Az[i]>.85 and Mz[i]<.3]; el.sort(key=lambda i:-mid[i][0]); xe=np.array([mid[i][0] for i in el])
    if med: L=[.43,.31,.245,.215]; A=[.075,.06,.05,.045]
    else: L=[.905,.86,.80,.60]; A=[.03,.045,.06,.075]
    def fld(k): return lambda R:(lambda q:L[k]-q[...,2]+jag(R,A[k],sd+k*3)+(.10*(q[...,0]-xe[k])/.15 if k else .04*np.sin(q[...,0]*31)))(F0(R))
    def mv(k):
        def g(R):
            z=np.abs(R[...,2]); o=np.zeros(R.shape)
            if med:
                a=np.clip(z-.13,0,1); o[...,1]=[-.75,.55,1.5,-.35][k]*a**2; o[...,0]=[-.10,-.05,-.12,.1][k]*a; o[...,1]+=(R[...,0]-xe[k])*[.5,-.9,1.6,2.][k]*a+folds(R,sd+k,5,.05,.15)*.006*ss(.0,.1,a)
            else:
                if k==0: a=np.clip(z-.58,0,1); o[...,1]=-.10*a**1.5-.03*a; o[...,0]=-.05*a
                if k==1: a=np.clip(z-.70,0,1); o[...,1]=.10*a
                if k==2: a=np.clip(z-.585,0,1); o[...,1]=.62*a+(R[...,0]-xe[2])*2.2*a; o[...,0]=-.25*a; o[...,2]=-.14*a*s
                if k==3: a=np.clip(z-.42,0,1); o[...,1]=-.10*a
                o[...,1]+=folds(R,sd+k,5,.05,.15)*.004*ss(.5,.7,z)
            return o
        return g
    for i in range(len(lo)):
        q=S.sel(c==i)
        if Mz[i]>.93:   # end plate, foot plate, dive plane
            if med: continue
            if paint[i]:
                f=lambda R:(lambda p:.155-p[...,1]-.55*np.clip(2.12-p[...,0],-.3,.3)+jag(R,.055,sd+20))(F0(R)); q=refine(q,near_h(f,l,.08)); q.D[...,1]=.8; q.D[...,2]=.7; m=lambda R:(lambda a:V3(-.04*a,-.03*a-.032*np.clip((2.35-R[...,0])/.4,0,1),(.05*a+2*a*a)*s))(np.clip(R[...,1]-.045,0,1)); bend(q,m); out.append(solid_tear(q,f,l,sd+21,(500,.004,.026),rag=.0015))
            elif mid[i][1]<.09: f=lambda R:R[...,0]-2.10+jag(R,.05,sd+23); q=refine(q,near_h(f,l,.06)); bend(q,lambda R:V3(0,-.028*np.clip((2.35-R[...,0])/.4,0,1),0*R[...,0])); out.append(solid_tear(q,f,l,sd+24,(300,.004,.02)))
            continue
        if not el: continue
        k=el.index(i) if i in el else int(np.argmin(np.abs(xe-mid[i][0])))
        if i not in el and hi[i][2]-lo[i][2]<.05:   # brackets and bolts: they stay where both elements are left
            m=mid[i][None,None]
            if min(fld(k)(m)[0,0],fld(max(k-1,0))(m)[0,0])<.012: continue
            q.P=q.P+mv(k)(m)[0,0]; out.append(q); continue
        f=fld(k); q=refine(q,near_h(f,l,.09,.05 if l==0 else 9.)); q.D[...,1]=np.clip(1-f(q.R)/.35,0,1)*.9; q.D[...,2]=np.clip(1-f(q.R)/.30,0,1)*(.8 if k==0 else .4); bend(q,mv(k)); out.append(solid_tear(q,f,l,sd+30+k,(520,.005,.034) if i in el else (0,1,1),rag=.003))
    if med and l==0: out.append(loom((2.02,.17,.115*s),(0,-.2,s),3,.13,sd))
    return cat(out)
# ---------------------------------------------------------------- suspension
def xmove(X,z0,z1,extra=None):
    Rm,t=X
    def g(R): w=ss(z0,z1,np.abs(R[...,2]))[...,None]; o=(R@Rm.T+t-R)*w; return o+(extra(R) if extra else 0)
    return g
def susp(S,l,s,front):
    X=XF[("f" if front else "r")+("r" if s>0 else "l")]; c,lo,hi=bx(S); out=[]; mid=(lo+hi)/2; sd=120+(s>0)*7+front*13; az=np.maximum(np.abs(lo[:,2]),np.abs(hi[:,2])); m3=np.zeros(len(lo),bool); np.logical_or.at(m3,c,S.M[:,0]==3)
    ln=[i for i in range(len(lo)) if m3[i] and az[i]>.55]; low=sorted([i for i in ln if mid[i][1]<.30],key=lambda i:mid[i][0]); br=low[0] if low else -1   # the rear one of the two lower arms is broken
    for i in range(len(lo)):
        q=S.sel(c==i); g=np.random.default_rng(sd+i); bu=g.normal(0,1,3)*[.016,.013,.004]; ps=g.uniform(.30,.46)
        if i==br: k=lambda R:V3(0,-np.where(np.abs(R[...,2])>.385,np.clip(.62-np.abs(R[...,2]),0,.3)*.42,np.clip(np.abs(R[...,2])-.15,0,.3)*-.14),0*R[...,0])
        elif i in ln: q=refine(q,(.02,.10,.25)[l]); k=lambda R:np.maximum(0,1-np.abs(np.abs(R[...,2])-ps)/.16)[...,None]*bu
        else: k=None
        if i==br: f=lambda R:np.abs(np.abs(R[...,2])-.385)-.020+jag(R,.055,sd+3,.6); q=refine(q,near_h(f,l,.06,(.03,.09,.25)[l])); bend(q,xmove(X,.15,.62,k)); out.append(solid_tear(q,f,l,sd+4,(1500,.006,.045),rag=.003))
        else: out.append(bend(q,xmove(X,.15,.62,k)))
    return cat(out)
def steer(S,l,s):
    """front brake ducts after a head-on crash: the small wing over the tyre broken off, the vanes bent"""
    sd=170+(s>0)*9; out=[]; pa=S.M[:,0]==4; f=lambda R:R[...,0]-1.60+jag(R,.055,sd)
    q=refine(S.sel(pa),near_h(f,l,.07,(.04,.10,.25)[l])); q.D[...,1]=.7; out.append(solid_tear(q,f,l,sd+1,(700,.004,.022)))
    r=S.sel(~pa); inn=(np.abs(r.R[...,2])<.60).any(1)&(r.M[:,0]==3); q=refine(r.sel(inn),(.03,.06,1)[l]); f2=lambda R:1.665-R[...,0]+jag(R,.05,sd+4)+.25*(np.abs(R[...,2])>.60)
    q=refine(q,near_h(f2,l,.05)); bend(q,lambda R:V3(0,folds(R,sd)*.008,s*folds(R,sd+1)*.016*ss(.62,.55,np.abs(R[...,2])))); out+= [solid_tear(q,f2,l,sd+5,(300,.004,.02)),r.sel(~inn)]
    return cat(out)
# ---------------------------------------------------------------- floor front
def ffront(S,l,s):
    c,lo,hi=bx(S); out=[]; sd=200+(s>0)*11; F0=lambda R:R*[1,1,s]
    f=lambda R:(lambda p:np.minimum(.565-.30*np.clip(p[...,2]-.30,-.2,.4)-p[...,0],.02+np.maximum(.66-p[...,2],.10-p[...,0]+.05))+jag(R,.060,sd)*ss(.12,.2,p[...,0]))(F0(R))
    mv=lambda R:(lambda a:V3(-.02*a,-.05*a**2+folds(R,sd,5,.06,.2)*.012*a,0*a))(ss(.22,.60,R[...,0]))
    for i in range(len(lo)):
        q=S.sel(c==i)
        if (q.M[:,0]==3).any(): q=refine(q,near_h(f,l,.09,.09 if l==0 else 9)); q.D[...,1]=.6; q.D[...,2]=.6; bend(q,mv); out.append(solid_tear(q,f,l,sd+1,(420,.005,.032),rag=.003))
        else: f2=lambda R:f(R)+.03*np.sin(i*2.1)-.02; q=refine(q,near_h(f2,l,.07,.05 if l==0 else 9)); q.D[...,1]=.5; bend(q,lambda R:mv(R)+V3(0,0,np.sin(i*3.7+s)*.06*ss(.25,.55,R[...,0]))); out.append(solid_tear(q,f2,l,sd+2+i%7,(500,.004,.022)))
    return cat(out)
# ---------------------------------------------------------------- side
def side(S,l,s,heavy):
    c,lo,hi=bx(S); big=np.argmax(np.bincount(c)); mid=(lo+hi)/2; sd=240+(s>0)*17; out=[]; F0=lambda R:R*[1,1,s]
    for i in range(len(lo)):
        q=S.sel(c==i); mt=set(q.M[:,0].tolist()); x0,x1=lo[i][0],hi[i][0]; zz=min(abs(lo[i][2]),abs(hi[i][2]))
        if i==big:
            if heavy: out+=pod(q,l,s,sd)
            else:
                q=refine(q,lambda R:np.where((np.abs(R[...,2])>.45)&(R[...,0]<.25)&(R[...,0]>-1.2),(.035,.07,.2)[l],9.)); R=F0(q.R); w=ss(.50,.62,R[...,2]); q.D[...,2]=w*ss(.10,.0,R[...,0]-.12)*ss(-1.35,-.6,R[...,0])*ss(.60,.45,R[...,1]); q.D[...,3]=w*np.exp(-((R[...,0]+.45)/.30)**2)*ss(.60,.42,R[...,1])*.95; q.D[...,1]=w*np.exp(-((R[...,0]-.02)/.16)**2-((R[...,1]-.42)/.13)**2)*.9
                bend(q,lambda R:V3(0,0,-s*(.014*np.exp(-((R[...,0]+.02)/.20)**2-((R[...,1]-.40)/.12)**2)*ss(.35,.6,np.abs(R[...,2]))*(1+.5*folds(R,sd))))); out.append(q)
        elif mid[i][1]>.5 and x0>0:   # mirror and its stays
            if 12 in mt or 1 in mt: continue
            f=(lambda R:.45-np.abs(R[...,2])+jag(R,.030,sd+9)) if zz<.4 else (lambda R:.635-R[...,1]+jag(R,.030,sd+9))
            q=refine(q,near_h(f,l,.05)); out.append(solid_tear(q,f,l,sd+3,(900,.004,.026)))
        elif 3 in mt:   # floor
            def f(R):
                p=F0(R); a=jag(R,.055 if heavy else .035,sd+12)
                if heavy: return .575+.28*ss(-.80,-1.12,p[...,0])-p[...,2]+a
                return .835-p[...,2]-.10*np.exp(-((p[...,0]+.36)/.13)**2)-.075*np.exp(-((p[...,0]+.98)/.07)**2)+np.where(np.exp(-((p[...,0]+.36)/.17)**2)+np.exp(-((p[...,0]+.98)/.10)**2)>.3,a,.02)
            q=refine(q,near_h(f,l,.08,.10 if l==0 else 9)); p=F0(q.R); q.D[...,1]=ss(.5,.75,p[...,2])*.6; q.D[...,2]=ss(.5,.75,p[...,2])*.8
            if heavy: bend(q,lambda R:(lambda a:V3(0,.045*a*(folds(R,sd+2,5,.1,.3)*.8+.15),0*a))(ss(.42,.62,np.abs(R[...,2]))*ss(.1,-.1,R[...,0])*ss(-1.15,-.8,R[...,0])))
            out.append(solid_tear(q,f,l,sd+13,(480,.005,.036),rag=.003))
        elif zz>.75:   # edge wing and its struts
            fw=(lambda R:-.92-R[...,0]+jag(R,.05,sd+15)) if heavy else (lambda R:np.abs(R[...,0]+.42)-.21+jag(R,.03,sd+15)*.6)
            if x1-x0<.05:
                if fw(mid[i][None,None])[0,0]>.02: out.append(q)
                continue
            q=refine(q,near_h(fw,l,.05)); out.append(solid_tear(q,fw,l,sd+16,(500,.004,.024)))
        else: out.append(q)
    return cat(out)
def pod(q,l,s,sd):
    F0=lambda R:R*[1,1,s]; cx,cyy=-.12,.36
    dent=lambda R:np.exp(-((R[...,0]-cx)/.40)**2-((R[...,1]-cyy)/.20)**2)*ss(.34,.60,np.abs(R[...,2]))*ss(1.1,.4,np.abs(R[...,0]-cx))
    def f(p): e=np.sqrt(((p[...,0]-cx+.03)/.255)**2+((p[...,1]-cyy+.02)/.095)**2+1e-9); return (e-1)*.10+jag(p,.062,sd)+9*(np.abs(p[...,2])<.42)
    def mv(R): d=dent(R); return V3(-.012*d,-.030*d+folds(R,sd+3,6,.08,.26)*.016*d,-s*(.105*d+folds(R,sd+1,7,.09,.30)*.030*np.sqrt(np.clip(d,0,1))*ss(.02,.2,d)))
    h=(.020,.040,.10)[l]; hh=near_h(f,l,.10); q=refine(q,lambda R:np.minimum(hh(R),np.where(dent(R)>.06,h,9.))); d=dent(q.R); R=F0(q.R); q.D[...,1]=np.clip(d*1.5,0,1); w=ss(.45,.60,R[...,2]); q.D[...,2]=np.clip(w*ss(.2,.05,R[...,0])*ss(-1.5,-.9,R[...,0])*ss(.62,.48,R[...,1]),0,1); q.D[...,3]=w*np.exp(-((R[...,0]+.75)/.28)**2)*ss(.60,.42,R[...,1])
    bend(q,mv); out=[shell_tear(q,f,l,.009,.13,sd+5,(480,.006,.045),.030)]
    zf=s*.505; out.append(obj(geo.box((-.335,.385,s*.345),(.65,.24,.006),bev=.002),INNER,(.03,.03,.032),.85))
    if l<2:
        zf=s*.415; ax=(rotm((1,0,0),-s*.30)@rotm((0,1,0),s*.25)).T; out.append(obj(geo.box((cx-.12,.385,zf),(.43,.21,.045),bev=.003,axes=ax),RADI,(.30,.30,.31),.45,1))
        for y in(-.115,.115): out.append(obj(geo.box(np.array([cx-.12,.385,zf])+ax[1]*y,(.45,.028,.058),bev=.006,axes=ax),METAL,(.40,.40,.42),.42,1))
        out.append(tube([(cx-.10,.485,s*.49),(cx-.20,.49,s*.53),(cx-.30,.45,s*.545),(cx-.40,.40,s*.50)],.016,RUBB,(.03,.03,.034),12,16,rough=.45)); out.append(loom((cx-.12,.44,s*.57),(-.3,-.3,s*.6),4 if l==0 else 1,.22,sd))
    return out
# ---------------------------------------------------------------- rear
def rear(S,l,kind,s):
    c,lo,hi=bx(S); big=np.argmax(np.bincount(c)); mid=(lo+hi)/2; sz=hi-lo; sd=300+kind*31+(s>0)*13; out=[]; heavy=kind==3
    Rm=rotm((0,1,0),np.radians(5*s))@rotm((1,0,0),np.radians(8.5*s))@rotm((0,0,1),np.radians(13)); pv=np.array([-2.86,.62,0])
    tilt=lambda R:((R-pv)@Rm.T+pv-R)*ss(.50,.74,R[...,1])[...,None]
    dc=lambda R:np.hypot(R[...,0]+2.83,R[...,2]*s-.57)   # distance to the rear corner of the diffuser on the damaged side
    n=9; g=np.random.default_rng(77); ed=g.uniform(-.10,.10,n)
    for i in range(len(lo)):
        q=S.sel(c==i); mt=set(q.M[:,0].tolist()); az=max(abs(lo[i][2]),abs(hi[i][2])); mz=0 if lo[i][2]*hi[i][2]<0 else min(abs(lo[i][2]),abs(hi[i][2])); X,Y=mid[i][0],mid[i][1]; sgn=np.sign(mid[i][2]); fold=lambda R,k,a,b:folds(R,sd+k,6,a,b)
        def cut(q,f,mv=None,w=.09,co=.12,fib=(460,.005,.034),crack=.6,rag=.003):
            q=refine(q,near_h(f,l,w,co if l==0 else 9)); q.D[...,1]=np.maximum(q.D[...,1],crack)
            if mv: bend(q,mv)
            return solid_tear(q,f,l,sd+i%29,fib,rag=rag)
        if i==big: out.append(tail(q,l,sd) if heavy else q); continue
        plate=1 in mt and mz>.45; upper=Y>.60 and X<-2.55
        if plate or (upper and mz>.45) or (8 in mt and mz>.45) or (3 in mt and mz>.45 and sz[i][0]<.05):   # end plates, flap tips, marker lights
            if heavy or (kind==2 and sgn==s): continue
            if kind==1:
                if plate and sgn==s: q.D[...,2]=.35; out.append(cut(q,lambda R:np.hypot(R[...,0]+3.31,(R[...,1]-.36)*.8)-.215+jag(R,.085,sd+2),lambda R:V3(0,0,s*.10*np.clip(.62-R[...,1],0,1)**2*(1+folds(R,sd))),fib=(650,.004,.028),rag=.0015)); continue
                if sgn==s and Y<.75: continue
                out.append(q); continue
            if plate: out.append(cut(q,lambda R:np.hypot(R[...,0]+3.30,(R[...,1]-.33)*.9)-.125+jag(R,.06,sd+2),tilt,rag=.0015)); continue
            out.append(bend(refine(q,(.05,.1,9)[l]),tilt)); continue
        if 1 in mt and az>.45:   # main plane of the wing
            if heavy: continue
            if kind==2: out.append(cut(q,lambda R:.40-R[...,2]*s+jag(R,.085,sd+4),lambda R:tilt(R)+V3(0,-.10*np.clip(R[...,2]*s-.08,0,1)**1.5+folds(R,sd,5,.06,.2)*.005,0*R[...,0]))); continue
            out.append(q); continue
        if 1 in mt and az<.03:   # fin
            out.append(cut(q,lambda R:R[...,0]+1.78+.25*(R[...,1]-.8)+jag(R,.07,sd+5),fib=(700,.005,.03),rag=.001) if heavy else q); continue
        if 2 in mt and az<.12 and sz[i][1]>.3:   # wing pillars
            if heavy: out.append(cut(q,lambda R:.665+.05*np.sign(R[...,2])-R[...,1]+jag(R,.055,sd+6),lambda R:(lambda a:V3(-1.6*a**2-.1*a,-.5*a**2,(.8+.9*np.sign(R[...,2]))*a**2))(np.clip(R[...,1]-.50,0,.4)),fib=(1100,.006,.05))); continue
            out.append(bend(refine(q,(.03,.06,9)[l]),tilt) if kind==2 else q); continue
        if 2 in mt and az>.45:   # beam wings
            top=Y>.49
            if heavy: a,b=((.17,.33) if top else (.38,.14)); out.append(cut(q,lambda R:np.where(R[...,2]>0,a,b)-np.abs(R[...,2])+jag(R,.06,sd+7),lambda R:V3(-.25*np.clip(np.abs(R[...,2])-.05,0,1)**2,-.5*np.clip(np.abs(R[...,2])-.05,0,1)**2*(1 if top else -1.2),0*R[...,0]))); continue
            if kind==2: out.append(cut(q,lambda R:(.22 if top else .34)-R[...,2]*s+jag(R,.06,sd+7),lambda R:V3(0,-.35*np.clip(R[...,2]*s,0,1)**2,0*R[...,0]))); continue
            out.append(q); continue
        if upper:   # flap motor and its box
            if heavy: continue
            out.append(bend(q,tilt) if kind==2 else q); continue
        if 3 in mt and (az>.4 or (sz[i][0]>.7 and sz[i][1]>.2 and mz>.12)):   # diffuser and its fences
            if heavy:
                def f(R): k=np.floor((R[...,2]+.6)/.135).astype(int)%n; return R[...,0]+2.26+ed[k]+jag(R,.075,sd+8)
                out.append(cut(q,f,lambda R:(lambda a:V3(.05*a,-.030*a+fold(R,1,.09,.3)*.030*a,0*a))(ss(-1.85,-2.30,R[...,0])),.10,.05,(520,.006,.045))); continue
            r0,am=(.17,.06) if kind==1 else (.40,.10); push=(0,0) if kind==1 else (.055,.085)
            out.append(cut(q,lambda R:dc(R)-r0+jag(R,am,sd+8),lambda R:(lambda a:V3(push[1]*a,push[0]*a+fold(R,1,.09,.28)*(.022 if kind==2 else .008)*np.sqrt(a),0*a))(ss(.95,.25,dc(R))),.09,.06 if kind==2 else .12)); continue
        if 8 in mt or (15 in mt and az<.06 and X<-2.85) or (3 in mt and az<.07 and X<-2.65 and Y<.45) or (14 in mt and X<-2.8) or 20 in mt or 0 in mt:   # crash box, rain light, exhaust, hook
            box=3 in mt; ex=20 in mt or 0 in mt
            if heavy:
                if 14 in mt or box: continue   # the crash box is gone, together with the end of the gearbox case below
                if 8 in mt or 15 in mt: Rq=rotm((.2,.3,1),1.2); p0=np.array([-2.90,.357,0]); q.P=(q.P-p0)@Rq.T+[-2.80,.185,.045]; q.N=q.N@Rq.T; out.append(q); continue
                q=refine(q,(.016,.035,9)[l]); k=.40 if box else .62; x0=-2.66 if box else -2.55
                mv=lambda R:(lambda a:V3((x0-R[...,0])*(1-k)*(a>0)+fold(R,2,.03,.09)*.010*ss(0,.05,a),(-.022 if box else -.05)*ss(0,.25,a)+fold(R,3,.03,.09)*.012*ss(0,.08,a),(.035 if box else -.03)*ss(0,.25,a)+fold(R,4,.03,.09)*.012*ss(0,.08,a)+(0 if box else R[...,2]*.25*ss(0,.2,a))))(np.clip(x0-R[...,0],0,1)); q.D[...,1]=.8; bend(q,mv); out.append(solid_tear(q,lambda R:R[...,0]+2.86+jag(R,.035,sd+9,.6),l,sd+9,(900,.005,.03)) if box else q); continue
            if kind==2:
                a=rotm((0,1,0),.22*s)@rotm((0,0,1),.16 if ex else -.10); p0=np.array([-2.55,.49,0]) if ex else np.array([-2.68,.37,0]); bend(refine(q,(.03,.08,9)[l]) if box or ex else q,lambda R:((R-p0)@a.T+p0-R)*ss(0,.06,p0[0]-R[...,0])[...,None]) if not(box or ex) else None
                if box or ex: q=refine(q,(.03,.08,9)[l]); bend(q,lambda R:((R-p0)@a.T+p0-R)*ss(0,.06,p0[0]-R[...,0])[...,None])
            if 8 in mt: f=lambda R:-R[...,2]*s+.004+jag(R,.03,sd+10,.4); q=refine(q,near_h(f,l,.05)); q,_=clip(q,f(q.R)); q.D[...,1]=1   # lens broken, a piece is missing
            out.append(q); continue
        if heavy and mt=={3} and sz[i][0]>.9 and mz==0 and az<.25 and Y<.35:   # end of the gearbox case: torn open, a bolted plate behind it
            pl,(c0,an,rd)=wall(q,-2.600,.004,.012,METAL,(.13,.13,.135),.55,36 if l else 72,metal=1); out.append(pl); f=lambda R:R[...,0]+2.690+.015*np.sin(np.arctan2(R[...,1]-c0[0],R[...,2])*3+1)+jag(R,.042,sd+40)
            if l<2:
                for b in range(0,len(an),len(an)//12): y,z=c0[0]+(rd[b]-.020)*np.sin(an[b]),(rd[b]-.020)*np.cos(an[b]); out.append(obj(geo.cyl((-2.604,y,z),(-2.622,y,z),.0070,6,.001),METAL,(.42,.42,.43),.35,1))
                out+= [obj(geo.cyl((-2.60,c0[0],0),(-2.640,c0[0],0),.040,24,.003),METAL,(.24,.24,.25),.40,1),obj(geo.cyl((-2.63,c0[0],0),(-2.644,c0[0],0),.024,18,.002),METAL,(.03,.03,.032),.6,1)]
            q=refine(q,near_h(f,l,.13,.06 if l==0 else .15)); g=(f(q.R)>0).any(1); a=q.sel(g); k=comps(a); q=cat([a.sel(k==np.argmax(np.bincount(k))),q.sel(~g)]); q.D[...,1]=.7*ss(-2.45,-2.62,q.R[...,0]); q.D[...,2]=.5*ss(-2.50,-2.66,q.R[...,0]); e=lambda R:np.clip((-2.58-R[...,0])/.10,0,1.4); bend(q,lambda R:V3(0,folds(R,sd+5,6,.05,.13)*.016*e(R),folds(R,sd+6,6,.05,.13)*.016*e(R))); out.append(shell_tear(q,f,l,.007,.11,sd+41,(700,.006,.042),.016)); continue
        out.append(q)
    if heavy and l<2:
        out.append(loom((-2.62,.36,.05),(-1,.1,.4),6 if l==0 else 2,.34,14)); out.append(loom((-2.45,.44,-.07),(-1,.2,-.5),5 if l==0 else 1,.28,17)); out.append(tube([(-2.70,.37,.0),(-2.76,.36,.03),(-2.80,.28,.05),(-2.80,.20,.045)],.004,RUBB,(.02,.02,.022),7,14,rough=.5))
        for sg in(-1,1):
            out.append(tube([(-1.95,.42,.10*sg),(-2.15,.455,.085*sg),(-2.38,.44,.06*sg),(-2.55,.40,.075*sg),(-2.62,.33,.09*sg)],.0085,METAL,(.45,.44,.42),9,20,rough=.35,metal=1))
            for x in(-2.08,-2.26,-2.45): out.append(obj(geo.cyl((x,.395,.045*sg),(x,.425,.045*sg),.009,8,.002),METAL,(.5,.5,.5),.35,1))
        out.append(obj(geo.box((-2.30,.415,0),(.46,.035,.13),bev=.010),METAL,(.26,.26,.27),.5,1))
    return cat(out)
def tail(q,l,sd):
    """engine cover after a hit from behind: split along the top, end torn off"""
    n=9; g=np.random.default_rng(sd); ed=g.uniform(-.09,.07,n); bn=g.uniform(-.03,.07,n); cy=.34; w=lambda R:.042*ss(-1.72,-2.45,R[...,0])*(1+.4*vnoise(R,.07,sd))
    def f(R): i,d,u=petals(R,cy,n,sd); xc=-2.46+ed[i]; a=np.clip((xc+.12-R[...,0])/.12,0,1.5); s=np.where((R[...,1]>.36)&(R[...,0]<-1.72),np.abs(R[...,2])-w(R)+jag(R,.012,sd+2,.5)*ss(-1.72,-1.95,R[...,0]),9); return np.minimum(np.minimum(R[...,0]-xc+jag(R,.055,sd+1),s),d-.008*a+(a<=0)*1.)
    def mv(R): i,d,u=petals(R,cy,n,sd); a=ss(-1.75,-2.5,R[...,0]); y,z,r=rad(R,cy); k=bn[i]*np.clip((-2.25-R[...,0])/.2,0,1.3)**2+folds(R,sd,7,.06,.22)*.016*a; return V3(.03*a,y/r*k-.02*a*ss(.3,.6,R[...,1]),z/r*k+np.sign(z)*.055*a*ss(.38,.52,R[...,1]))
    b=q.copy(); q=refine(q,near_h(f,l,.12,.05 if l==0 else 9)); q.D[...,1]=ss(-1.6,-2.2,q.R[...,0])*.9; q.D[...,2]=ss(-1.9,-2.4,q.R[...,0])*.8; bend(q,mv); out=[shell_tear(q,f,l,.006,.13,sd+3,(420,.006,.042),.030)]
    w1,_=wall(b,-1.66,.015,.006,INNER,(.03,.03,.032),.85); out.append(w1)
    if l<2: # what lies under the cover
        out.append(obj(geo.box((-1.95,.50,0),(.42,.09,.13),bev=.02),METAL,(.16,.16,.17),.5,1)); out.append(obj(geo.box((-1.93,.555,.03),(.26,.05,.09),bev=.015),FOIL,(.55,.44,.22),.35,1)); out.append(tube([(-1.75,.56,-.05),(-1.95,.565,-.055),(-2.15,.52,-.05),(-2.36,.47,-.02),(-2.55,.49,0)],.020,20,(.42,.36,.31),12,18,rough=.4,metal=1))
    return cat(out)
def base(n): return "nose" if n[:4]=="nose" else "re" if n[:2]=="re" else n[:-1]
def make(n,sec,l):
    S=sec[base(n)].copy(); s=-1 if base(n)[-1]=="l" or n[:2]=="re" and n[-1]=="l" else 1
    if n[:4]=="nose": return nose(S,l,n=="nose2")
    if n[:2]=="fw": return fwing(S,l,s,n[3]=="2")
    if n[:2] in("fs","rs"): return susp(S,l,s,n[0]=="f")
    if n[:2]=="ff": return ffront(S,l,s)
    if n[:2]=="re": return rear(S,l,int(n[2]),s)
    if n[:2]=="st": return steer(S,l,s)
    return side(S,l,s,n[2]=="2")
if __name__=="__main__":
    f,W=sys.argv[1:3]; want=[x for x in sys.argv[3:] if x[0]!="@"]; LV=[int(x[1]) for x in sys.argv[3:] if x[0]=="@"] or [0,1,2]; car=load(f); os.makedirs(W+"/p",exist_ok=True); np.savez(W+"/xf.npz",**{k+a:v for k,(R,t) in XF.items() for a,v in(("_R",R),("_t",t))}); import time; t0=time.time()
    for l in LV:   # one file for every piece: p/<level>_<piece>.npz with src = triangle numbers in car.pwm, or its own corners
        put=lambda n,**k:np.savez(f"{W}/p/{l}_{n}.npz",**k); B=car[(l,"body")]; sc=sections(B,l); sec={str(k):B.sel(sc==k) for k in np.unique(sc)}
        for k in sec: put(k+"0",src=np.flatnonzero(sc==k))
        if (l,"hubs") in car: z=car[(l,"hubs")].R[...,2].mean(1); put("hubl0",src=np.flatnonzero(z<0)); put("hubr0",src=np.flatnonzero(z>=0))
        for a,b in(("stl","steer_FL"),("str","steer_FR")):
            if (l,b) in car: sec[a]=car[(l,b)]
        if not want: print(l,{k:len(v) for k,v in sec.items()})
        for n in PIECES:
            if n.endswith("0") or (want and n not in want) or base(n) not in sec: continue
            q=make(n,sec,l); a=np.linalg.norm(np.cross(q.P[:,1]-q.P[:,0],q.P[:,2]-q.P[:,0]),axis=1); q=q.sel(a>1e-10); print(l,n,len(q),"%.0f s"%(time.time()-t0),flush=True)
            put(n,M=q.M,**{k:getattr(q,k).astype(np.float32) for k in ATT}); del q
