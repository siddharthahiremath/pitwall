# Small mesh toolkit: lofts, lathes, plates, sweeps, corner normals.
import numpy as np
def nrm(v): v=np.asarray(v,float); return v/np.maximum(np.linalg.norm(v,axis=-1,keepdims=True),1e-12)
def grid(P,cu=False,cv=False):
    """P (m,n,3) -> vertices, triangles; cu/cv close the first/second direction"""
    P=np.asarray(P,float); m,n=P.shape[:2]; I=np.arange(m*n).reshape(m,n); I=np.concatenate([I,I[:1]],0) if cu else I; I=np.concatenate([I,I[:,:1]],1) if cv else I
    a,b,c,d=I[:-1,:-1],I[1:,:-1],I[1:,1:],I[:-1,1:]; T=np.concatenate([np.stack([a,b,c],-1).reshape(-1,3),np.stack([a,c,d],-1).reshape(-1,3)]); return P.reshape(-1,3),T
def earclip(P):
    P=np.asarray(P,float); idx=list(range(len(P))); A=np.sum(P[:,0]*np.roll(P[:,1],-1)-np.roll(P[:,0],-1)*P[:,1])
    if A<0: idx.reverse()
    T=[]; cr=lambda a,b,c:(b[0]-a[0])*(c[1]-a[1])-(b[1]-a[1])*(c[0]-a[0]); g=0
    while len(idx)>3 and g<20000:
        ok=False; best=None
        for k in range(len(idx)):
            i,j,l=idx[k-1],idx[k],idx[(k+1)%len(idx)]; a,b,c=P[i],P[j],P[l]; g+=1
            if cr(a,b,c)<=1e-14: continue
            O=[P[q] for q in idx if q not in(i,j,l)]
            if any(cr(a,b,p)>=-1e-14 and cr(b,c,p)>=-1e-14 and cr(c,a,p)>=-1e-14 for p in O): continue
            q=min(np.hypot(*(a-b)),np.hypot(*(b-c)),np.hypot(*(c-a)))/max(np.hypot(*(a-b)),np.hypot(*(b-c)),np.hypot(*(c-a)))
            if best is None or q>best[0]: best=(q,k,(i,j,l))
        if best is None: break
        T.append(best[2]); idx.pop(best[1])
    if len(idx)==3: T.append(tuple(idx))
    return np.array(T,int)
def rounded(poly,r,n=5):
    """polygon corners -> rounded outline; r one radius or one per corner"""
    P=np.asarray(poly,float); N=len(P); r=np.broadcast_to(np.asarray(r,float),(N,)); out=[]
    for i in range(N):
        a,b,c=P[i-1],P[i],P[(i+1)%N]; u,v=nrm(a-b),nrm(c-b); co=np.clip(u@v,-1,1); th=np.arccos(co); d=min(r[i]/max(np.tan(th/2),1e-3),.48*np.linalg.norm(a-b),.48*np.linalg.norm(c-b))
        if d<1e-5 or n<1: out.append(b); continue
        for t in np.linspace(0,1,n+1): out.append((1-t)**2*(b+u*d)+2*t*(1-t)*b+t*t*(b+v*d))
    return np.array(out)
def plate(outline,thick,fn,bev=.0015):
    """flat outline (u,v) turned into a thin solid by fn(u,v,h) -> xyz, h in -1..1 across the thickness; edges bevelled"""
    P=np.asarray(outline,float); A=np.sum(P[:,0]*np.roll(P[:,1],-1)-np.roll(P[:,0],-1)*P[:,1]); P=P if A>0 else P[::-1]; e=nrm(np.roll(P,-1,0)-np.roll(P,1,0)); inn=np.stack([-e[:,1],e[:,0]],1); Q=P+inn*bev; T=earclip(P); n=len(P); h=1-2*bev/thick if thick>2*bev else .2
    rings=[fn(Q[:,0],Q[:,1],np.ones(n)),fn(P[:,0],P[:,1],np.full(n,h)),fn(P[:,0],P[:,1],np.full(n,-h)),fn(Q[:,0],Q[:,1],-np.ones(n))]
    V=np.concatenate(rings); F=[T,T[:,::-1]+3*n]; i=np.arange(n); j=(i+1)%n
    for k in range(3): F+= [np.stack([i+k*n,i+(k+1)*n,j+(k+1)*n],1),np.stack([i+k*n,j+(k+1)*n,j+k*n],1)]
    return V,np.concatenate(F)
def loft(S,closed=True,cap=True):
    """list of equal length sections (m,n,3); caps are fans"""
    V,T=grid(S,cv=closed); S=np.asarray(S); m,n=S.shape[:2]
    if cap:
        c0,c1=S[0].mean(0),S[-1].mean(0); k=len(V); V=np.concatenate([V,[c0,c1]]); i=np.arange(n); j=(i+1)%n; T=np.concatenate([T,np.stack([np.full(n,k),i,j],1),np.stack([np.full(n,k+1),(m-1)*n+j,(m-1)*n+i],1)])
    return V,T
def frames(P,up=(0,0,1)):
    P=np.asarray(P,float); t=nrm(np.gradient(P,axis=0)); s=nrm(np.cross(t,up)); u=np.cross(s,t); return t,s,u
def sweep(P,sec,up=(0,0,1),scale=None,cap=True):
    """sec (n,2): side, up coordinates; may be (m,n,2)"""
    P=np.asarray(P,float); t,s,u=frames(P,up); sec=np.asarray(sec,float); sec=np.broadcast_to(sec,(len(P),)+sec.shape[-2:]); k=np.ones(len(P)) if scale is None else np.asarray(scale); S=P[:,None]+(s[:,None]*sec[...,0:1]+u[:,None]*sec[...,1:2])*k[:,None,None]; return loft(S[:,::-1],cap=cap)
def ell(a,b,n): t=np.arange(n)/n*2*np.pi; return np.stack([a*np.cos(t),b*np.sin(t)],1)
def rrect(a,b,r,n=3): return rounded([(-a,-b),(a,-b),(a,b),(-a,b)],r,n)
def aero(c,t,n):
    """streamlined section, chord c along side axis, thickness t"""
    x=(1-np.cos(np.linspace(0,np.pi,n)))/2; h=t*(1.4845*np.sqrt(x)-.63*x-1.758*x**2+1.4215*x**3-.518*x**4)*1.0+.0006*np.sin(np.pi*np.minimum(x*8,1)/2); U=np.stack([(.4-x)*c,h],1); L=np.stack([(.4-x)*c,-h],1)[::-1]; return np.concatenate([U,L[1:-1]])
def lathe(prof,seg,a0=0,a1=2*np.pi):
    """profile (r,a) -> around the a axis; returns V in (cos,sin,a) order and the angle/profile parameters"""
    prof=np.asarray(prof,float); full=abs(a1-a0-2*np.pi)<1e-6; th=np.linspace(a0,a1,seg,endpoint=False) if full else np.linspace(a0,a1,seg); P=np.stack([np.cos(th)[:,None]*prof[None,:,0],np.sin(th)[:,None]*prof[None,:,0],np.broadcast_to(prof[None,:,1],(seg,len(prof)))],-1); return grid(P,cu=full)
def catmull(P,n):
    from scipy.interpolate import make_interp_spline
    P=np.asarray(P,float); d=np.concatenate([[0],np.cumsum(np.linalg.norm(np.diff(P,axis=0),axis=1))]); return make_interp_spline(d,P,k=min(3,len(P)-1),bc_type="natural" if len(P)>3 else None)(np.linspace(0,d[-1],n))
def box(c,s,R=None,bev=.002,axes=None):
    """bevelled box: centre, full size, axes rows"""
    s=np.asarray(s,float)/2; b=min(bev,.45*s.min()); A=np.eye(3) if axes is None else np.asarray(axes,float); o=rrect(s[0],s[1],b,1); V,T=plate(o,2*s[2],lambda u,v,h:np.stack([u,v,h*s[2]],1),b); return np.asarray(c)+V@A,T
def cyl(p0,p1,r,n=16,bev=.0,r1=None):
    p0,p1=np.asarray(p0,float),np.asarray(p1,float); L=np.linalg.norm(p1-p0); d=(p1-p0)/L; up=np.array([0,0,1.]) if abs(d[2])<.9 else np.array([1.,0,0]); s=nrm(np.cross(d,up)); u=np.cross(s,d); r1=r if r1 is None else r1
    prof=[(0,1e-5),(0,r-bev),(bev,r),(L-bev,r1),(L,r1-bev),(L,1e-5)] if bev>0 else [(0,1e-5),(0,r),(L,r1),(L,1e-5)]; th=np.arange(n)/n*2*np.pi; P=np.array([[p0+d*a+(s*np.cos(t)+u*np.sin(t))*q for t in th] for a,q in prof]); return grid(P[:,::-1],cv=True)
def corner_normals(P,ang=40):
    """P (n,3,3) triangles -> smoothed normal for every corner, split where faces meet at more than ang degrees"""
    n=len(P); c=np.cross(P[:,1]-P[:,0],P[:,2]-P[:,0]); A=np.linalg.norm(c,axis=1); fn=c/np.maximum(A,1e-14)[:,None]; w=np.empty((n,3))
    for k in range(3): a=nrm(P[:,(k+1)%3]-P[:,k]); b=nrm(P[:,(k+2)%3]-P[:,k]); w[:,k]=np.arccos(np.clip((a*b).sum(1),-1,1))
    w*=np.sqrt(np.maximum(A,1e-12))[:,None]; w[A<1e-12]=0; key=np.round(P.reshape(-1,3)/2e-5).astype(np.int64); _,inv=np.unique(key,axis=0,return_inverse=True); inv=inv.ravel(); o=np.argsort(inv,kind="stable"); s=inv[o]; st=np.flatnonzero(np.r_[True,s[1:]!=s[:-1]]); cnt=np.diff(np.r_[st,len(s)]); out=np.zeros((n*3,3)); ca=np.cos(np.radians(ang)); f=o//3; ww=w.ravel()[o]
    for m in np.unique(cnt):
        g=st[cnt==m]; idx=g[:,None]+np.arange(m); fi=f[idx]; N=fn[fi]; W=ww[idx]; D=np.einsum("gid,gjd->gij",N,N)>=ca; r=np.einsum("gij,gj,gjd->gid",D.astype(float),W,N); out[o[idx].ravel()]=r.reshape(-1,3)
    l=np.linalg.norm(out,axis=1,keepdims=True); out=np.where(l>1e-9,out/np.maximum(l,1e-12),np.repeat(fn,3,0)); return out.reshape(n,3,3)
