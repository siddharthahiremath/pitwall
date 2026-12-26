# Tools for breaking car parts: triangle soups with attributes, refining, cutting along rough fields, layered broken skins, fibres.
# Frame of the app: x forward, y up, z right (metres). R, O = place and normal of a corner on the whole car, P, N = after bending.
import numpy as np
from scipy.sparse import coo_matrix
from scipy.sparse.csgraph import connected_components
from scipy.spatial import cKDTree
import geo
from geo import nrm, corner_normals
GEN,LIV,CARB,CARS,PAINT,METAL,RUBB=0,1,2,3,4,14,15
TORN,CORE,FIBRE,INNER,RADI,FOIL=24,25,26,27,28,29   # torn edge, honeycomb, loose fibres, raw inner side of a laminate, cooler fins, crushed metal
ATT=("P","N","U","C","D","R","O")
ss=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((x-a)/(b-a),0,1))
class Soup:
    def __init__(s,**k): s.__dict__.update(k)
    def __len__(s): return len(s.M)
    def sel(s,m): return Soup(M=s.M[m],**{a:getattr(s,a)[m] for a in ATT})
    def copy(s): return Soup(M=s.M.copy(),**{a:getattr(s,a).copy() for a in ATT})
    def flip(s): return Soup(M=s.M,**{a:getattr(s,a)[:,::-1] for a in ATT})
def empty(): return Soup(M=np.zeros((0,4),np.uint8),P=np.zeros((0,3,3)),N=np.zeros((0,3,3)),U=np.zeros((0,3,2)),C=np.zeros((0,3,4)),D=np.zeros((0,3,4)),R=np.zeros((0,3,3)),O=np.zeros((0,3,3)))
def cat(L):
    L=[l for l in L if l is not None and len(l)]
    return Soup(M=np.concatenate([l.M for l in L]),**{a:np.concatenate([getattr(l,a) for l in L]) for a in ATT}) if L else empty()
def weld(P,e=2e-5): return np.unique(np.round(P.reshape(-1,3)/e).astype(np.int64),axis=0,return_inverse=True)[1].ravel().reshape(-1,3)
def comps(S):
    T=weld(S.R); n=T.max()+1; return connected_components(coo_matrix((np.ones(len(T)*2),(np.r_[T[:,0],T[:,1]],np.r_[T[:,1],T[:,2]])),shape=(n,n)),directed=False)[1][T[:,0]]
# ---- noise
def _h(i,seed):
    i=np.asarray(i).astype(np.int64); h=((i[...,0]*73856093)^(i[...,1]*19349663)^(i[...,2]*83492791)^(int(seed)*2654435761))&0xffffffff; h=(h^(h>>13))*1274126177&0xffffffff; h=(h^(h>>16))*2246822519&0xffffffff; return ((h^(h>>13))&0xffffff)/16777216.
def vnoise(P,s,seed=0):
    q=np.asarray(P)/s+100.; i=np.floor(q); f=q-i; f=f*f*(3-2*f); r=0
    for a in(0,1):
        for b in(0,1):
            for c in(0,1): r=r+_h(i+[a,b,c],seed)*(f[...,0] if a else 1-f[...,0])*(f[...,1] if b else 1-f[...,1])*(f[...,2] if c else 1-f[...,2])
    return r*2-1
def plates(P,s,seed=0):
    """nearest random cell: (number 0..1, second number, offset from its middle, distance to its border)"""
    q=np.asarray(P)/s+50.; i=np.floor(q); b=np.full(q.shape[:-1],9.); b2=b.copy(); r=np.zeros_like(b); r2=np.zeros_like(b); o=np.zeros_like(q)
    for a in(-1,0,1):
        for c in(-1,0,1):
            for e in(-1,0,1):
                j=i+[a,c,e]; p=j+np.stack([_h(j,seed+1),_h(j,seed+2),_h(j,seed+3)],-1); v=q-p; d=np.sqrt((v*v).sum(-1)); k=d<b; b2=np.where(k,b,np.minimum(b2,d)); r=np.where(k,_h(j,seed+4),r); r2=np.where(k,_h(j,seed+5),r2); o=np.where(k[...,None],v,o); b=np.where(k,d,b)
    return r,r2,o*s,(b2-b)*s
def jag(P,A,seed=0,s=1.):
    """rough break line: straight sided shards of several sizes, amplitude about A"""
    r,r2,o,_=plates(P,.085*s,seed); a=r2*6.283; k=np.cos(a)*o[...,0]+np.sin(a)*(o[...,2]+.6*o[...,1]); r3,_,_,_=plates(P,.030*s,seed+20)
    return A*((r-.5)*1.1+k/(.085*s)*.9+(r3-.5)*.45+.35*vnoise(P,.016*s,seed+40)+.15*vnoise(P,.006*s,seed+41))
def folds(P,seed=0,n=6,l0=.08,l1=.24):
    """sharp folds with flat facets between them, -1..1"""
    g=np.random.default_rng(seed); r=0; w=0
    for _ in range(n): d=nrm(g.normal(size=3)); l=g.uniform(l0,l1); t=(P@d)/l+g.random()+.35*vnoise(P,.25,seed+int(l*1e4)); a=l/l1; r=r+a*(4*np.abs(t-np.floor(t)-.5)-1); w+=a
    return r/w*1.6
# ---- refining and cutting
def refine(S,h,n=9,hmin=.0118):
    """split edges longer than h(place of the middle), without gaps"""
    done=[]
    for _ in range(n):
        R=S.R; mid=(R+R[:,[1,2,0]])/2; L=np.linalg.norm(R-R[:,[1,2,0]],axis=2)
        if callable(h): f=L>hmin; f[f]=L[f]>h(mid[f])
        else: f=L>h
        c=f.sum(1); done.append(S.sel(c==0)); out=[]
        if not c.any(): S=empty(); break
        for k in(1,2,3):
            q=np.flatnonzero(c==k)
            if not len(q): continue
            r=np.zeros(len(q),int) if k==3 else (np.argmax(f[q],1) if k==1 else (np.argmin(f[q],1)+1)%3)   # turn the triangle: marked edge first, or unmarked edge last
            ix=(r[:,None]+np.arange(3))%3; A={a:np.take_along_axis(getattr(S,a)[q],ix[:,:,None],1) for a in ATT}; M=S.M[q]
            def tri(*w): return Soup(M=M,**{a:np.stack([A[a][:,x] if isinstance(x,int) else (A[a][:,x[0]]+A[a][:,x[1]])/2 for x in w],1) for a in ATT})
            m0,m1,m2=(0,1),(1,2),(0,2)
            out+= [tri(0,m0,2),tri(m0,1,2)] if k==1 else [tri(m0,1,m1),tri(0,m0,m1),tri(0,m1,2)] if k==2 else [tri(0,m0,m2),tri(m0,1,m1),tri(m2,m1,2),tri(m0,m1,m2)]
        S=cat(out)
    S=cat(done+[S]); S.N=nrm(S.N); S.O=nrm(S.O); return S
def clip(S,F):
    """keep the part where F > 0 (one value per corner); returns the rest and the new edges (pairs of corners)"""
    F=np.where(np.abs(F)<1e-9,1e-9,F); p=F>0; c=p.sum(1); out=[S.sel(c==3)]; E=[]
    for k in(1,2):
        q=np.flatnonzero(c==k)
        if not len(q): continue
        r=np.argmax(p[q],1) if k==1 else np.argmin(p[q],1); ix=(r[:,None]+np.arange(3))%3; f=np.take_along_axis(F[q],ix,1); A={a:np.take_along_axis(getattr(S,a)[q],ix[:,:,None],1) for a in ATT}; M=S.M[q]
        t1=(f[:,0]/(f[:,0]-f[:,1]))[:,None]; t2=(f[:,0]/(f[:,0]-f[:,2]))[:,None]; a1={a:A[a][:,0]*(1-t1)+A[a][:,1]*t1 for a in ATT}; a2={a:A[a][:,0]*(1-t2)+A[a][:,2]*t2 for a in ATT}
        g=lambda x:Soup(M=M,**{a:np.stack([y[a] if isinstance(y,dict) else A[a][:,y] for y in x],1) for a in ATT})
        if k==1: out.append(g((0,a1,a2))); e=(a1,a2); inn=A["P"][:,0]
        else: out+= [g((a1,1,2)),g((a1,2,a2))]; e=(a2,a1); inn=(A["P"][:,1]+A["P"][:,2])/2
        E.append(dict(M=M,inn=inn,**{a:np.stack([e[0][a],e[1][a]],1) for a in ATT}))
    E={k:np.concatenate([e[k] for e in E]) for k in E[0]} if E else None
    S=cat(out)
    if len(S): S.N=nrm(S.N); S.O=nrm(S.O)
    if E is not None: E["N"]=nrm(E["N"])
    return S,E
def bend(S,fn):
    """move the corners by a function of their place on the whole car and work out new normals where something moved"""
    O=S.P.copy(); S.P=S.P+fn(S.R); mv=np.linalg.norm(S.P-O,axis=2)>2e-4
    if mv.any(): N=corner_normals(S.P,42); S.N=np.where(mv[...,None],N,S.N)
    return S
def tris(P,N,mat,col=(.3,.3,.3),rough=.6,metal=0,aux=0,D=None,R=None):
    n=len(P); c=np.broadcast_to(np.r_[np.asarray(col,float)[:3],1.],(n,3,4)).copy(); return Soup(M=np.tile(np.array([mat,round(rough*255),round(metal*255),aux],np.uint8),(n,1)),P=P,N=N,O=N,U=np.zeros((n,3,2)),C=c,D=np.zeros((n,3,4)) if D is None else D,R=P.copy() if R is None else R)
def obj(VT,mat,col=(.3,.3,.3),rough=.5,metal=0,aux=0,ang=40,D=None):
    """a closed piece made by geo.py"""
    V,T=VT; V=np.asarray(V,float); P=V[T]; o=P-V.mean(0)
    if np.einsum("ij,ij->",o[:,0],np.cross(o[:,1],o[:,2]))<0: P=P[:,::-1]
    k=np.linalg.norm(np.cross(P[:,1]-P[:,0],P[:,2]-P[:,0]),axis=1)>1e-11; P=P[k]; return tris(P,corner_normals(P,ang),mat,col,rough,metal,aux)
def tube(P,r,mat,col,n=7,m=None,up=(0,1,0),**k): P=np.asarray(P,float); P=geo.catmull(P,m) if m else P; return obj(geo.sweep(P,geo.ell(r,r,n),up),mat,col,ang=70,**k)
def band(E,t0,t1,mat,rows=(0,1),rag=0.,seed=0,col=(.05,.05,.052),rough=.6):
    """wall along broken edges, from t0 to t1 below the skin; D.a runs 0..1 through the thickness"""
    if E is None: return None
    P,N,R=E["P"],E["N"],E["R"]; L=[]; out=outward(E); ring=[]
    for v in rows: j=(vnoise(R,.004,seed+int(v*9))*rag)[...,None] if rag else 0; ring.append(P-N*(t0+(t1-t0)*v)+(out[:,None]*j if rag else 0))
    for a in range(len(rows)-1):
        A,B=ring[a],ring[a+1]; d=np.zeros((len(P),4,4)); d[:,:2,3]=rows[a]; d[:,2:,3]=rows[a+1]; Q=np.stack([A[:,0],A[:,1],B[:,1],B[:,0]],1); RR=np.stack([R[:,0],R[:,1],R[:,1],R[:,0]],1)
        for w in((0,1,2),(0,2,3)):
            p=Q[:,w]; n=nrm(np.cross(p[:,1]-p[:,0],p[:,2]-p[:,0])); s=np.sign((n*out).sum(1)); s[s==0]=1; L.append(tris(p,np.repeat((n*s[:,None])[:,None],3,1),mat,col,rough,D=d[:,w],R=RR[:,w]))
    return cat(L)
def outward(E): o=nrm(np.cross(E["P"][:,1]-E["P"][:,0],E["N"].mean(1))); s=np.sign(((E["P"].mean(1)-E["inn"])*o).sum(1)); s[s==0]=1; return o*s[:,None]
def fibres(E,per_m,l0,l1,seed=0,wid=(.0007,.0024),drop=.25,spread=.6,col=(.055,.055,.058)):
    """loose tows and splinters that stick out of a broken edge"""
    if E is None or per_m<=0: return None
    g=np.random.default_rng(seed); P=E["P"]; L=np.linalg.norm(P[:,1]-P[:,0],axis=1); n=int(L.sum()*per_m*.38)
    if n<1: return None
    i=g.choice(len(P),n,p=L/L.sum()); t=g.random(n)[:,None]; p=P[i,0]*(1-t)+P[i,1]*t; o=outward(E)[i]; N=nrm(E["N"][i].mean(1)); e=nrm(P[i,1]-P[i,0]); R=E["R"][i,0]
    bun=vnoise(R,.03,seed+9); o=nrm(o+e*(g.normal(0,spread*.55,n)+bun*spread)[:,None]+N*g.normal(0,.22,n)[:,None]); ln=np.exp(g.uniform(np.log(l0),np.log(l1),n))*(1+.8*np.clip(bun,-.6,1)); w=g.uniform(*wid,n); s=nrm(np.cross(o,N)+N*g.normal(0,.5,n)[:,None]); cu=N*g.normal(0,.45,n)[:,None]+s*g.normal(0,.35,n)[:,None]+np.array([0,-1,0])*(drop*g.random(n))[:,None]
    out=[]; K=[0,.5,1.]; Wd=[1,.8,.08]; q=[p-o*.004+o*(ln*k)[:,None]+cu*(ln*k*k)[:,None] for k in K]; rn=g.random(n)
    for a in range(2):
        A,B=q[a],q[a+1]; wa,wb=(w*Wd[a]/2)[:,None]*s,(w*Wd[a+1]/2)[:,None]*s; Q=np.stack([A-wa,A+wa,B+wb,B-wb],1); d=np.zeros((n,4,4)); d[:,:,3]=rn[:,None]; nn=nrm(np.cross(s,B-A)); nv=np.stack([nrm(nn-s*.6),nrm(nn+s*.6),nrm(nn+s*.6),nrm(nn-s*.6)],1)
        for v in((0,1,2),(0,2,3)): out.append(tris(Q[:,v],nv[:,v],FIBRE,col,.45,D=d[:,v],R=np.repeat(R[:,None],3,1)))
    return cat(out)
def shell_tear(S,f,lod,t=.008,near=.15,seed=0,fib=(260,.006,.040),flake=.022,rec=.010):
    """S: skin already refined and bent, f(R) > 0 stays. Gives the outer skin with flaked paint edge, honeycomb and inner skin, all broken at different places"""
    F=f(S.R); S.D[...,0]=np.maximum(S.D[...,0],np.clip(1-F/.11,0,1)); zone=S.sel((F<near*(.7 if lod==0 else .4)).any(1)&(F>-.03).any(1)); Fz=f(zone.R)
    fl=flake*np.clip(vnoise(S.R,.045,seed+3)*.9+.5*vnoise(S.R,.013,seed+4),0,1); out,E=clip(S,F-fl); res=[out]
    if lod==2: return cat(res)
    k=.0012
    if lod==0: res.append(band(E,0,k,TORN))   # 1 mm of laminate, less than a pixel further away
    m=(Fz<(.045 if lod==0 else .02)).any(1); c=zone.sel(m); c.P=c.P-c.N*k; c.M[:]=(CORE,180,0,0); c.C[:]=(.42,.36,.24,1); c.D[...,3]=0; c.D[...,0]=0; c.D[...,1]=1; q,E2=clip(c,Fz[m]-rec*np.clip(vnoise(c.R,.022,seed+5)*.8+.3,0,1)); res.append(q); res.append(band(E2,0,t-2*k,CORE,rag=.002,seed=seed,col=(.40,.34,.23),rough=.75))
    i=zone.copy(); i.P=i.P-i.N*t; i.M[:]=(INNER,175,0,0); i.C[:]=(.05,.05,.052,1); i.N=-i.N; i.O=-i.O; i=i.flip(); ff=(Fz-.012*vnoise(zone.R,.05,seed+6)-.006*vnoise(zone.R,.014,seed+7)+.004)[:,::-1]; q,E3=clip(i,ff); res.append(q)
    if lod==0: res.append(band(E3,0,k,TORN))
    if lod==0: res+= [fibres(E,fib[0],fib[1],fib[2],seed+11),fibres(E3,fib[0]*.8,fib[1],fib[2]*1.2,seed+12)]
    return cat(res)
def solid_tear(S,F,lod,seed=0,fib=(300,.004,.022),prox=.07,rag=.0025,core=CORE):
    """closed thin piece (wing, plate): cut it and close the wound with a rough wall of plies and core. F: value per corner or function"""
    F=F(S.R) if callable(F) else F; S.D[...,0]=np.maximum(S.D[...,0],np.clip(1-F/prox,0,1)); out,E=clip(S,F)
    if E is None or lod==2: return out
    m=E["P"].mean(1); n=nrm(E["N"].mean(1)); k=min(24,len(m)); kd=cKDTree(m); j=kd.query(m,k)[1].reshape(len(m),-1); ok=(np.einsum("ij,ikj->ik",n,n[j])<-.35); has=ok.any(1); o=j[np.arange(len(m)),np.argmax(ok,1)]; d=np.linalg.norm(m-m[o],axis=1); has&=d<.05
    res=[out]
    if has.any():
        e={a:b[has] for a,b in E.items()}; mo=m[o[has]]; A=e["P"]; hl=(A[:,1]-A[:,0])/2; B=np.stack([mo-hl,mo+hl],1); ow=outward(e); M=(A+B)/2; rows=[A,A*.8+B*.2+ow[:,None]*(vnoise(e["R"],.004,seed)*rag)[...,None],M+ow[:,None]*(vnoise(e["R"],.005,seed+1)*rag*1.6-rag)[...,None]] if lod==0 else [A,M]; vs=[0,.2,.5] if lod==0 else [0,.5]; L=[]
        for a in range(len(rows)-1):
            Q=np.stack([rows[a][:,0],rows[a][:,1],rows[a+1][:,1],rows[a+1][:,0]],1); dd=np.zeros((len(Q),4,4)); dd[:,:2,3]=vs[a]; dd[:,2:,3]=vs[a+1]; RR=np.stack([e["R"][:,0],e["R"][:,1],e["R"][:,1],e["R"][:,0]],1)
            for w in((0,1,2),(0,2,3)):
                p=Q[:,w]; q=nrm(np.cross(p[:,1]-p[:,0],p[:,2]-p[:,0])); s=np.sign((q*ow).sum(1)); s[s==0]=1; L.append(tris(p,np.repeat((q*s[:,None])[:,None],3,1),TORN if a==0 and lod==0 else core,(.05,.05,.052) if a==0 and lod==0 else (.40,.34,.23),.7,D=dd[:,w],R=RR[:,w]))
        res+=L
    if lod==0: res.append(fibres(E,*fib,seed+5))
    return cat(res)
def petals(R,cy,n,seed):
    """divide a tube into random strips round its axis: strip number, distance to the next slit, place 0..1 across the strip"""
    g=np.random.default_rng(seed); th=np.arctan2(R[...,1]-cy,R[...,2]); r=np.hypot(R[...,1]-cy,R[...,2]); b=np.sort((np.arange(n)+g.uniform(-.34,.34,n))/n*2*np.pi-np.pi); i=np.searchsorted(b,th)%n; lo=b[(i-1)%n]; hi=b[i]; w=(hi-lo)%(2*np.pi); a=(th-lo)%(2*np.pi); return i,np.minimum(a,w-a)*r,a/np.maximum(w,1e-6)
def ring_at(S,x0,n=72):
    """outline of a shell at the plane x = x0: radius for every direction from its middle"""
    P=S.R; pts=[]
    for a,b in((0,1),(1,2),(2,0)): u,v=P[:,a],P[:,b]; k=(u[:,0]-x0)*(v[:,0]-x0)<0; t=((x0-u[k,0])/(v[k,0]-u[k,0]))[:,None]; pts.append((u[k]*(1-t)+v[k]*t)[:,1:])
    q=np.concatenate(pts); c=np.array([(q[:,0].max()+q[:,0].min())/2,0]); d=q-c; th=np.arctan2(d[:,0],d[:,1]); r=np.hypot(*d.T); a=np.arange(n)/n*2*np.pi-np.pi; b=((th+np.pi)/(2*np.pi)*n).astype(int)%n; rr=np.zeros(n); np.maximum.at(rr,b,r); g=rr>0; return c,a+np.pi/n,np.interp(a,a[g],rr[g],period=2*np.pi)
def wall(S,x0,inset,th,mat,col,rough=.5,n=72,**k):
    """plate that closes a shell at x0"""
    c,a,r=ring_at(S,x0,n); r=r-inset; P=np.stack([r*np.cos(a),c[0]+r*np.sin(a)],1); return obj(geo.plate(P,th,lambda z,y,h:np.stack([x0+h*th/2,y,z],1),.002),mat,col,rough,**k),(c,a,r)
def rotm(ax,a): ax=nrm(np.asarray(ax,float)); c,s=np.cos(a),np.sin(a); x,y,z=ax; return np.array([[c+x*x*(1-c),x*y*(1-c)-z*s,x*z*(1-c)+y*s],[y*x*(1-c)+z*s,c+y*y*(1-c),y*z*(1-c)-x*s],[z*x*(1-c)-y*s,z*y*(1-c)+x*s,c+z*z*(1-c)]])
