# Paints what years leave on a road: 16 m across x 256 m along, 1024 x 8192. r: tone (0.5 = none, x0.5 to x1.5): lanes of the paver, new surface, patches, stains, leaks, dust, scrapes. g: dark lines: joints, sealed cracks, edges of patches. Usage: py -3.11 road.py <assets out> [preview.png]
import sys,os,numpy as np; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import bctex
from PIL import Image
from scipy import ndimage as nd
OUT=sys.argv[1]; Nx,Ny=1024,8192; px,py=16/Nx,256/Ny; r=np.random.default_rng(77); X=((np.arange(Nx)+.5)*px-8).astype(np.float32); Y=((np.arange(Ny)+.5)*py).astype(np.float32)
def noise(sy,sx,seed):   # smooth, wraps along the track, 0..1 with mean 0.5; sizes in metres
    q=np.random.default_rng(seed); fy,fx=max(1,int(sy/py/4)),max(1,int(sx/px/4)); a=q.random((max(4,round(Ny/fy)),Nx//fx+12)).astype(np.float32); a=nd.gaussian_filter(a,(sy/py/fy/2.2,sx/px/fx/2.2),mode=('wrap','nearest')); a=(a-a.mean())/(a.std()+1e-6)
    yy=(np.arange(Ny)+.5)/Ny*a.shape[0]-.5; xx=np.arange(Nx)/fx+6; t=nd.map_coordinates(a,np.meshgrid(yy,[0],indexing='ij'),order=1,mode='grid-wrap') if 0 else None
    y0=np.floor(yy).astype(int); u=(yy-y0)[:,None]; b=a[y0%a.shape[0]]*(1-u)+a[(y0+1)%a.shape[0]]*u; x0=np.floor(xx).astype(int); v=(xx-x0)[None]; return np.clip(.5+.2*(b[:,x0]*(1-v)+b[:,x0+1]*v),0,1).astype(np.float32)
def line1(n,s,q=r): a=nd.gaussian_filter1d(q.random(n+8*int(s)+8),s); a=a[4*int(s)+4:][:n]; return (a-a.mean())/(a.std()+1e-6)
def ss(a,b,x): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
T=np.zeros((Ny,Nx),np.float32); G=np.zeros((Ny,Nx),np.float32)   # T: log of the tone
hf=noise(.10,.05,1); mf=noise(.55,.30,2); lf=noise(6,1.6,3); st=noise(22,.28,4); st2=noise(9,.10,5)
T+=(mf-.5)*.16+(hf-.5)*.12+(lf-.5)*.20+(st-.5)*.22+(st2-.5)*.10
def dark(y0,x0,m,k):   # writes a small mask into G, wrapping along
    rows=(y0+np.arange(m.shape[0]))%Ny; G[rows[:,None],x0+np.arange(m.shape[1])]=np.maximum(G[rows[:,None],x0+np.arange(m.shape[1])],m*k)
# lanes of the paver, every one in runs of its own length, with ragged joints
for i in range(4):
    x0,x1=-7.5+i*3.75,-3.75+i*3.75; cut=np.sort(r.uniform(0,256,int(r.integers(1,3)))); tone=np.zeros(Ny,np.float32)
    for k in range(len(cut)): a,b=cut[k],cut[(k+1)%len(cut)]; tone[((Y-a)%256)<((b-a)%256 if len(cut)>1 else 256)]=r.normal(0,.055)
    e=line1(Ny,40)*.012+line1(Ny,6)*.006; in_=np.clip((X[None]-(x0+e[:,None]))/px+.5,0,1)*np.clip(((x1+e[:,None])-X[None])/px+.5,0,1); T+=in_*tone[:,None]
    for c in cut: j=int(c/py); w=int(.12/py); y=np.arange(-w*3,w*3)*py; jx=np.where((X>x0)&(X<x1))[0]; wob=line1(len(jx),14)*.018+line1(len(jx),3)*.006; m=np.clip((r.uniform(.016,.028)-abs(y[:,None]-wob[None]))/py+.5,0,1)*(.45+.55*(noise(.3,.3,int(900+c*7))[:len(y),jx]>.42)); dark(j-w*3,jx[0],m,.9)
    if i:
        wd=.007+.013*ss(.40,.68,noise(9,1,20+i)[:,0]); fill=.12+.88*ss(.36,.58,noise(3.5,1,30+i)[:,40]*.6+hf[:,300]*.4); d=abs(X[None]-(x0+e[:,None])); G=np.maximum(G,np.clip((wd[:,None]-d)/px+.5,0,1)*np.clip(wd/px*2,0,1)[:,None]*fill[:,None]*.85); T-=.07*np.exp(-(d/.16)**2)*(fill[:,None])
def region(x0,x1,y0,y1,tone,seal,rough=.012,grain=0,k=.62):   # a cut-out piece of road with a sealed edge
    n0=int((y0-.4)/py); n=int((y1-y0+.8)/py); yy=np.arange(n)*py+n0*py; e0=line1(n,9)*rough; e1=line1(n,9)*rough; f0=line1(Nx,9)*rough; f1=line1(Nx,9)*rough; d=np.minimum(np.minimum(X[None]-x0-e0[:,None],x1+e1[:,None]-X[None]),np.minimum(yy[:,None]-y0-f0[None],y1+f1[None]-yy[:,None])); rows=(n0+np.arange(n))%Ny
    in_=np.clip(d/px+.5,0,1); T[rows]=T[rows]*(1-in_*.45)+in_*(tone+(noise(.25,.25,int(r.integers(1e6)))[:n]-.5)*grain); m=np.clip((seal-abs(d))/px+.5,0,1)*(.35+.65*(mf[:n]>.40)); G[rows]=np.maximum(G[rows]*(1-in_*.8),m*k)
region(-7.6,7.6,61,112,-.17,.018,.006,.10); region(-7.6,7.6,171,186,.13,.020,.006,.10)   # resurfaced
for k in range(6): w,l=r.uniform(.5,2.6),r.choice([r.uniform(.8,3),r.uniform(4,15)]); x=r.uniform(-7,7-w); y=r.uniform(2,250-l); region(x,x+w,y,y+l,r.choice([-.24,-.15,.10,.14])*r.uniform(.6,1.1),r.uniform(.008,.022),.012,.16)
region(-2.9,-2.45,134,166,-.16,.014,.010,.12); region(-7.6,7.6,212.0,212.5,-.18,.020,.012,.12)   # trenches for cables
def path(xs,ys,w,k):   # a line drawn point by point
    n=max(2,int(np.hypot(np.diff(xs),np.diff(ys)).sum()/px)); s=np.r_[0,np.cumsum(np.hypot(np.diff(xs),np.diff(ys)))]; t=np.linspace(0,s[-1],n); x=np.interp(t,s,xs); y=np.interp(t,s,ys); w=np.broadcast_to(w,n) if np.ndim(w)==0 else np.interp(t,np.linspace(0,s[-1],len(w)),w); R=int(max(w.max()/px,1))+2
    for a,b,h in zip(x,y,w):
        i=int((a+8)/px); j=int(b/py); ii=np.arange(max(0,i-R),min(Nx,i+R+1)); jj=np.arange(j-max(1,R//2)-1,j+max(1,R//2)+2)
        if len(ii)==0: continue
        d=np.hypot(X[ii][None]-a,((jj+.5)*py-b)[:,None]); m=np.clip((h-d)/px+.5,0,1)*k; q=np.ix_(jj%Ny,ii); G[q]=np.maximum(G[q],m)
for k in range(11):   # cracks filled with tar, along and across; a few open hairline ones that branch
    al=r.random()<.55; n=60; wob=np.cumsum(r.normal(0,1,n)); wob=(wob-np.linspace(wob[0],wob[-1],n))
    if al: L=r.uniform(6,34); y=np.linspace(0,L,n)+r.uniform(0,220); x=r.uniform(-6.6,6.6)+nd.gaussian_filter1d(wob,1.2)*.045+r.normal(0,.5)*np.linspace(0,1,n)+r.normal(0,.008,n)
    else: x=np.linspace(-1,1,n)*r.uniform(1.5,6)+r.uniform(-2,2); y=r.uniform(5,250)+nd.gaussian_filter1d(wob,1.2)*.05+r.normal(0,.008,n)
    path(np.clip(x,-7.6,7.6),y,np.abs(r.uniform(.012,.024)*(1+.35*line1(14,1))),r.uniform(.6,1))
for k in range(16):
    n=30; L=r.uniform(1,6); a=r.uniform(0,6.28); x=r.uniform(-7,7)+np.linspace(0,L,n)*np.cos(a)*.5+np.cumsum(r.normal(0,.035,n)); y=r.uniform(5,245)+np.linspace(0,L,n)*np.sin(a)+np.cumsum(r.normal(0,.035,n)); path(np.clip(x,-7.6,7.6),y,.004,r.uniform(.35,.7))
def blob(x,y,sx,sy,k,seed,edge=.5,n1=None):   # stain with a ragged outline
    R=2.2; ii=np.where(abs(X-x)<sx*R)[0]; j=np.arange(int((y-sy*R)/py),int((y+sy*R)/py))
    if len(ii)<2 or len(j)<2: return
    d=np.hypot((X[ii]-x)[None]/sx,((j+.5)*py-y)[:,None]/sy); jj=j%Ny; m=ss(1+edge,1-edge,d+((mf if n1 is None else n1)[np.ix_((jj+seed)%Ny,ii)]-.5)*2.4+(hf[np.ix_((jj+seed)%Ny,ii)]-.5)*1.2); T[np.ix_(jj,ii)]+=m*k
for k in range(34): s=r.lognormal(-1.5,.6); blob(r.uniform(-7,7),r.uniform(0,256),s,s*r.uniform(1,5),-r.uniform(.08,.34),int(r.integers(Ny)),r.uniform(.15,.6))    # oil, fuel, water marks
for k in range(9): blob(r.uniform(-6.5,6.5),r.uniform(0,256),r.uniform(.25,.8),r.uniform(4,18),r.uniform(.06,.18),int(r.integers(Ny)),.9,st2)   # absorbent powder, dust dragged along
for k in range(7):   # a leaking car: drops in a line
    x=r.uniform(-4.5,4.5); y=r.uniform(0,256); n=int(r.uniform(25,120)); s=r.uniform(.25,1.1); dx=r.normal(0,.02)
    for q in range(n): x+=dx+r.normal(0,.02); y+=s*r.uniform(.5,1.6); blob(x+r.normal(0,.05),y,r.uniform(.018,.055),r.uniform(.03,.10),-r.uniform(.15,.55)*(1-q/n*.6),int(r.integers(Ny)),.4)
for k in range(520):   # pale scrapes of floors and skid blocks, in bunches along the track
    if k%13==0: cx,cy=r.uniform(-4.8,4.8),r.uniform(0,256)
    x=cx+r.normal(0,.45); y=cy+r.normal(0,5); L=r.lognormal(-.1,.7); i=int((x+8)/px); n=max(2,int(L/py)); j=(int(y/py)+np.arange(n))%Ny; w=1 if r.random()<.75 else 2
    if 1<i<Nx-4: T[j[:,None],np.clip(i+(np.linspace(0,r.normal(0,1.5),n)).astype(int)[:,None]+np.arange(w)[None],0,Nx-1)]+=r.uniform(.10,.42)*(.4+.6*r.random((n,1)))*np.sin(np.linspace(.15,3,n))[:,None]
tone=np.clip(np.exp(T)-.5,0,1); tone=np.clip(tone-np.median(tone)+.5,0,1).astype(np.float32); G=np.clip(G,0,1)
L=np.stack([tone,G],2); print('tone mean',tone.mean().round(3),'std',tone.std().round(3),'lines',G.mean().round(4)); bctex.write(OUT+'/road.dds',[L],'bc5')
if len(sys.argv)>2: im=(np.clip((.5+tone)*(1-.75*G)*.42,0,1)*255).astype(np.uint8); Image.fromarray(np.concatenate([im[:4096],np.full((4096,30),255,np.uint8),im[4096:]],1)).resize((1040,2048),Image.LANCZOS).save(sys.argv[2])
