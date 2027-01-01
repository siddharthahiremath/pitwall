# Paints the tyre marks of a used track, one by one: 16 m across x 128 m along, 1024 x 4096. r: long marks along the track, g: arcs of sliding cars that drift towards +x. Usage: py -3.11 skids.py <assets out> [preview.png]
import sys,os,numpy as np; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import bctex
from PIL import Image
from scipy import ndimage as nd
OUT=sys.argv[1]; S=2; Nx,Ny=1024*S,4096; px,py=16/Nx,128/Ny; r=np.random.default_rng(29)
def noise1(n,s): a=nd.gaussian_filter1d(r.random(n+64),s)[32:32+n]; return (a-a.min())/(np.ptp(a)+1e-6)
g=nd.gaussian_filter(r.random((Ny//4,Nx//2)).astype(np.float32),(5,1.1),mode='wrap'); g=(g-g.min())/np.ptp(g); grain=np.repeat(np.repeat(g,4,0),2,1)
def mark(o,x,y0,w,a,kind):   # x: middle in metres for every row, w: width in metres (number or one per row), a: darkness per row
    n=len(x); rows=(y0+np.arange(n))%Ny; w=np.broadcast_to(w,(n,)); W=int(w.max()/px)+8; c=x/px; i0=np.floor(c-W/2).astype(int); j=i0[:,None]+np.arange(W); d=np.abs(j-c[:,None])*px/(w[:,None]*.5); soft=np.clip((1-d)*w[:,None]/px*.22,0,1)
    if kind==1: soft=soft*(.30+.70*np.clip((d-.52)*5,0,1))            # only the shoulders of the tyre
    elif kind==2: soft=soft*(.45+.55*(np.sin(d*w[:,None]*330+c[:,None]*0)>-.2))   # grooves
    v=soft*a[:,None]*(.50+.62*grain[rows[:,None],j%Nx]); jj=j%Nx; o[rows[:,None],jj]=1-(1-o[rows[:,None],jj])*(1-np.clip(v,0,1))
def env(n,fi,fo): t=np.linspace(0,1,n); return np.clip(t/fi,0,1)**.8*np.clip((1-t)/fo,0,1)**.7
A=np.zeros((Ny,Nx),np.float32); B=np.zeros((Ny,Nx),np.float32)
for k in range(620):   # fine lines laid down lap after lap
    n=int(r.uniform(5,70)/py); t=np.linspace(0,1,n); x=r.uniform(0,16)+r.normal(0,.35)*t+.05*np.cumsum(r.normal(0,1,n))*py; mark(A,x,int(r.integers(Ny)),r.uniform(.012,.040),r.uniform(.10,.42)*env(n,.3,.3)*(.4+.6*noise1(n,60)),0)
for k in range(150):   # single marks: braking, traction, a wheel out of line
    n=int(min(120,r.lognormal(3.1,.65))/py); t=np.linspace(0,1,n); x0=r.uniform(0,16); x=x0+r.normal(0,1.5)*t+r.normal(0,1.1)*t*t; w=r.choice([.07,.13,.20,.28,.33],p=[.22,.24,.24,.20,.10])*r.uniform(.85,1.15); a=(.10+.85*r.random()**2.0)*env(n,r.uniform(.1,.6),r.uniform(.02,.3))*(.55+.45*noise1(n,r.uniform(8,80)))
    if r.random()<.035: a=a*np.clip(.55+1.1*np.sin(np.arange(n)*py*2*np.pi/r.uniform(.5,1.3)+3*noise1(n,40)),.05,1)   # hopping wheel
    kd=int(r.choice([0,1,2],p=[.55,.30,.15])); y0=int(r.integers(Ny)); mark(A,x,y0,w,a,kd)
    if r.random()<.42: mark(A,x+r.choice([-1,1])*r.uniform(1.55,1.68),y0+int(r.normal(0,8)),w*r.uniform(.8,1.1),a*r.uniform(.35,1),kd)
for k in range(235):   # sliding cars: long arcs of every age, crossing each other
    n=int(r.uniform(13,72)/py); t=np.linspace(0,1,n); q=r.random(); x0=r.uniform(-1,14)
    Lm=n*py
    if q<.62: x=x0+min(r.uniform(1.0,9.5),.20*Lm)*t**r.uniform(1.2,2.6)            # leaves the line and runs out
    elif q<.86: m=r.uniform(.35,.65); x=x0+min(r.uniform(3,16),.22*Lm)*(t-m)**2+r.uniform(-1,2)*t   # in to the apex and out again
    else: x=x0-min(r.uniform(1,5),.12*Lm)*t**r.uniform(.8,1.4)                     # turns in
    w=r.choice([.05,.10,.17,.25,.34],p=[.17,.25,.25,.21,.12])*r.uniform(.85,1.15)*(1+.35*np.sin(t*np.pi)); a=(.10+.90*r.random()**1.9)*env(n,r.uniform(.25,.7),r.uniform(.15,.6))*(.35+.65*noise1(n,r.uniform(15,120))); kd=int(r.choice([0,1,2],p=[.62,.22,.16])); y0=int(r.integers(Ny)); mark(B,x,y0,w,a,kd)
    if r.random()<.45: mark(B,x+r.uniform(1.2,1.7),y0+int(r.normal(0,20)),w*r.uniform(.6,1.1),a*r.uniform(.3,1),kd)
def down(a): return a.reshape(Ny,Nx//S,S).mean(2)
L=np.stack([down(A),down(B)],2).astype(np.float32); print('mean',L.mean((0,1)).round(3),'p95',np.percentile(L,95,axis=(0,1)).round(2)); bctex.write(OUT+'/skids.dds',[L],'bc5')
if len(sys.argv)>2: Image.fromarray(np.concatenate([(np.stack([1-.8*L[:2048,:,k]]*3,2)*150).astype(np.uint8) for k in (0,1)],1)).resize((1400,1400),Image.LANCZOS).save(sys.argv[2])
