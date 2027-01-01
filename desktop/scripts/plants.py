# Paints the cut-out plants for the long grass: 9 pictures of 512x512, each 1 m x 1 m, foot at the lower edge. Usage: py -3.11 plants.py <assets out> [preview.png]
# The last one is short turf, 0.5 m x 0.125 m.
# 0 meadow grass with loose seed heads, 1 grass with dense heads and plantain, 2 green grass with buttercups and daisies, 3 dry grass, 4 thistle, 5 nettles, 6 fern, 7 bramble
import sys,os,math,numpy as np; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import bctex
from PIL import Image,ImageDraw
from scipy import ndimage as nd
OUT=sys.argv[1]; N=512; S=3; M=N*S; l2s=bctex.l2s
def col(c): return tuple(int(v*255+.5) for v in l2s(np.clip(np.array(c,float),0,1)))+(255,)
G=[np.array(c) for c in ((.048,.078,.027),(.062,.094,.034),(.076,.106,.043),(.040,.066,.028),(.088,.106,.048))]; STRAW=[np.array(c) for c in ((.235,.190,.105),(.190,.150,.080),(.270,.225,.135))]
class P:
    def __init__(s,seed): s.r=np.random.default_rng(seed); s.im=Image.new('RGBA',(M,M),(0,0,0,0)); s.d=ImageDraw.Draw(s.im)
    def curve(s,x,H,b,k=9,y0=0.,droop=0.):  # points from the root up; x, H, b in metres
        u=np.linspace(0,1,k); X=x+b*u**1.9; Y=y0+H*(u-droop*u**4); return np.stack([X,Y],1)
    def ribbon(s,pts,w,c0,c1,taper=.75,fl=1.):
        t=np.gradient(pts,axis=0); n=np.stack([-t[:,1],t[:,0]],1); n/=np.maximum(np.linalg.norm(n,axis=1),1e-6)[:,None]; k=len(pts); u=np.linspace(0,1,k); ww=(w*.5*(1-u)**taper*(.75+.25*np.minimum(u*6,1))+.0004)[:,None]*n; A=(pts+ww)*M; B=(pts-ww)*M; A[:,1]=M-A[:,1]; B[:,1]=M-B[:,1]
        for i in range(k-1):
            q=(u[i]+u[i+1])*.5; c=c0*(1-q)+c1*q; s.d.polygon([tuple(A[i]),tuple(A[i+1]),tuple(B[i+1]),tuple(B[i])],fill=col(c*fl))
    def leaf(s,x,y,a,L,w,c,saw=0,fold=.25):  # pointed leaf from (x, y) towards angle a, lighter half and darker half
        k=13 if saw else 7; u=np.linspace(0,1,k); half=w*.5*np.sin(np.pi*u**.75)*(1-.35*u); ca,sa=math.cos(a),math.sin(a)
        for sd,f in ((1,1+fold),(-1,1-fold)):
            e=half*(1+(saw*((np.arange(k)&1)*2-1) if saw else 0)); q=[(x+ca*L*t-sa*sd*h,y+sa*L*t+ca*sd*h) for t,h in zip(u,e)]+[(x+ca*L,y+sa*L),(x,y)]; s.d.polygon([(p*M,M-r*M) for p,r in q],fill=col(c*f))
    def dot(s,x,y,r,c,q=1.): s.d.ellipse([(x-r)*M,M-(y+r*q)*M,(x+r)*M,M-(y-r*q)*M],fill=col(c))
    def foot(s,sig=.21): return float(np.clip(s.r.normal(.5,sig),.10,.90))
    def grass(s,n,h0,h1,dry=.12,w=(.0032,.0065),lean=.32):
        for k in range(n):
            t=k/n; x=s.foot(); e=1-abs(x-.5)*1.05; H=(h0+(h1-h0)*s.r.random()**1.3)*e*(1.04-.20*t); b=(x-.5)*.55*H+s.r.normal(0,lean)*H; b=float(np.clip(x+b,.03,.97))-x; d=s.r.random()<dry; c=(STRAW if d else G)[s.r.integers(3 if d else 5)]; f=(.42+.72*t)*s.r.uniform(.82,1.18); tip=c*np.array([1.32,1.26,1.12]) if not d else c*1.15; s.ribbon(s.curve(x,H,b,droop=s.r.uniform(0,.30) if s.r.random()<.55 else 0),s.r.uniform(*w),c*.62,tip,fl=f)
    def stalk(s,h0,h1,head,f=1.):
        x=s.foot(.19); H=s.r.uniform(h0,h1); b=float(np.clip(x+s.r.normal(0,.10)*H+(x-.5)*.25,.06,.94))-x; p=s.curve(x,H,b,12); st=np.array([.150,.138,.060])*s.r.uniform(.8,1.2); s.ribbon(p,.0030,st*.55,st,taper=.35,fl=f); d=p[-1]-p[-4]; a=math.atan2(d[1],d[0]); tx,ty=p[-1]
        if head=='loose':   # open panicle
            c=np.array([[.215,.150,.105],[.250,.205,.120],[.170,.125,.095]][s.r.integers(3)])
            for i in range(11):
                u=i/10; bx=tx-math.cos(a)*.15*(1-u); by=ty-math.sin(a)*.15*(1-u)
                for sd in (1,-1):
                    L=.040*(1-u*.75)*s.r.uniform(.6,1.2); q=a+sd*s.r.uniform(.35,.95); ex,ey=bx+math.cos(q)*L,by+math.sin(q)*L-.004; s.d.line([(bx*M,M-by*M),(ex*M,M-ey*M)],fill=col(c*.8*f),width=2)
                    for j in range(4): g=s.r.random(); s.dot(bx+(ex-bx)*g+s.r.normal(0,.0016),by+(ey-by)*g+s.r.normal(0,.0016),.0022,c*f*s.r.uniform(.7,1.35),1.6)
        elif head=='dense':
            L=s.r.uniform(.045,.10); c=np.array([[.230,.205,.125],[.165,.165,.085],[.260,.215,.140]][s.r.integers(3)])
            for i in range(70): u=s.r.random(); r=.0046*(1-.5*abs(u*2-1)**3); s.dot(tx-math.cos(a)*L*u+s.r.normal(0,r*.55),ty-math.sin(a)*L*u,.0019,c*f*s.r.uniform(.65,1.35),1.5)
        elif head=='plantain': c=np.array([.085,.060,.036]); [s.dot(tx-math.cos(a)*.024*u,ty-math.sin(a)*.024*u,.0044*(1-.4*u),c*f*(.8+.5*u)) for u in np.linspace(1,0,9)]; [s.dot(tx-math.cos(a)*.017+math.cos(q)*.0075,ty-math.sin(a)*.017+math.sin(q)*.0035,.0011,np.array([.55,.52,.40])*f) for q in np.linspace(0,6.28,12)]
        elif head=='butter': [s.dot(tx+math.cos(q)*.0052,ty+math.sin(q)*.0030,.0050,np.array([.74,.50,.010])*f*s.r.uniform(.8,1.1),.7) for q in np.linspace(0,5.03,5)]; s.dot(tx,ty+.001,.0032,np.array([.52,.36,.02])*f)
        elif head=='daisy': [s.d.line([(tx*M,M-ty*M),((tx+math.cos(q)*.0165)*M,M-(ty+math.sin(q)*.0090)*M)],fill=col(np.array([.72,.72,.68])*f*s.r.uniform(.85,1)),width=9) for q in np.linspace(0,6.0,15)]; s.dot(tx,ty,.0052,np.array([.62,.40,.02])*f,.7)
    def done(s,mean=None,low=.40):
        a=np.asarray(s.im.resize((N,N),Image.BOX),np.float32)/255; al=a[:,:,3]; rgb=bctex.s2l(a[:,:,:3]); # box over the clear part mixes in black: undo
        rgb=rgb/np.maximum(al,.02)[...,None]*(al>.02)[...,None] if False else rgb; big=np.asarray(s.im,np.float32)/255; lin=bctex.s2l(big[:,:,:3])*big[:,:,3:]; lin=lin.reshape(N,S,N,S,3).mean((1,3)); rgb=lin/np.maximum(al,1e-3)[...,None]; y=(1-np.arange(N)/N)[:,None,None]
        rgb=rgb*(low+(1-low)*np.clip(y/.34,0,1)**.8)                       # little light gets down between the stalks
        w=(al>.05).astype(np.float32); f=rgb*w[...,None]; g=w
        for sg in (2,6,18,60): fb=np.stack([nd.gaussian_filter(rgb[...,i]*w,sg) for i in range(3)],2); gb=nd.gaussian_filter(w,sg); m=g<.05; f=np.where(m[...,None],fb/np.maximum(gb,1e-4)[...,None],f); g=np.where(m,np.where(gb>1e-3,1,0),g)
        return np.concatenate([np.clip(f,0,1),al[...,None]],2).astype(np.float32)
L=[]
p=P(1); p.grass(250,.30,.74); [p.stalk(.62,.90,'loose',.75) for _ in range(9)]; p.grass(190,.18,.62); [p.stalk(.66,.95,'loose') for _ in range(13)]; p.grass(110,.10,.36); L.append(p.done())
p=P(2); p.grass(240,.26,.66,.16); [p.stalk(.55,.86,'dense',.75) for _ in range(9)]; p.grass(180,.16,.56,.14); [p.stalk(.58,.93,'dense') for _ in range(12)]; [p.stalk(.40,.66,'plantain') for _ in range(5)]; p.grass(110,.10,.34,.1); L.append(p.done())
p=P(3); p.grass(270,.22,.54,.05); [p.stalk(.40,.66,'butter',.8) for _ in range(7)]; p.grass(200,.14,.46,.04); [p.stalk(.40,.72,'butter') for _ in range(9)]; [p.stalk(.42,.66,'daisy') for _ in range(4)]; p.grass(120,.08,.30,.03); L.append(p.done())
p=P(4); p.grass(230,.28,.70,.75,lean=.42); [p.stalk(.55,.88,'loose',.9) for _ in range(12)]; p.grass(200,.14,.55,.62,lean=.45); [p.stalk(.55,.90,'dense') for _ in range(7)]; p.grass(110,.08,.30,.4); L.append(p.done())
p=P(5); p.grass(120,.20,.42,.1)   # thistle
for k in range(5):
    x=.5+(k-2)*.13+p.r.normal(0,.02); H=p.r.uniform(.62,.93); b=(x-.5)*.35; c=np.array([.070,.092,.058])*p.r.uniform(.85,1.15); q=p.curve(x,H,b,14); p.ribbon(q,.011,c*.6,c,taper=.3)
    for i in range(1,13):
        for sd in (1,-1):
            a=math.pi/2-sd*p.r.uniform(.75,1.35); L_=.17*(1-i/15)*p.r.uniform(.7,1.2); u=np.linspace(0,1,6); [p.leaf(q[i][0]+math.cos(a)*L_*v,q[i][1]+math.sin(a)*L_*v-.03*v*v,a+e*.8,L_*.34,L_*.12,c*p.r.uniform(.75,1.35)) for v in u[1:] for e in (1,-1,0)]
    for j in range(4): a=math.pi/2+(j-1.5)*.55; hx,hy=q[-1][0]+math.cos(a)*.05,q[-1][1]+math.sin(a)*.045; p.d.line([(q[-1][0]*M,M-q[-1][1]*M),(hx*M,M-hy*M)],fill=col(c),width=5); p.dot(hx,hy,.0085,c*.85); hr=p.r.uniform(.6,1.1); [p.d.line([(hx*M,M-(hy+.005)*M),((hx+math.cos(z)*.0105*hr)*M,M-(hy+.005+math.sin(z)*.013*hr)*M)],fill=col(np.array([.165,.080,.165])*p.r.uniform(.6,1.3)),width=3) for z in np.linspace(.7,2.45,9)]
p.grass(110,.10,.34,.1); L.append(p.done())
p=P(6)   # nettles
for k in range(34):
    t=k/34; x=float(np.clip(p.r.normal(.5,.2),.1,.9)); H=p.r.uniform(.50,.92)*(1-.7*abs(x-.5))*(1.05-.25*t); b=(x-.5)*.3+p.r.normal(0,.03); q=p.curve(x,H,b,13); c=np.array([.042,.078,.026])*p.r.uniform(.8,1.3); f=.45+.65*t; p.ribbon(q,.006,c*.6*f,c*f,taper=.3)
    for i in range(3,13):
        for sd in (1,-1): a=math.pi/2-sd*p.r.uniform(1.15,1.95)*(1-.05*i); z=.105*(1-abs(i-7)/11)*p.r.uniform(.75,1.15); p.leaf(q[i][0],q[i][1],a,z,z*.50,c*f*p.r.uniform(.75,1.35)*(1+.35*i/12),saw=.10)
p.grass(110,.08,.30,.05); L.append(p.done())
p=P(7)   # fern
for k in range(15):
    t=k/15; a0=math.pi/2+p.r.uniform(-1.12,1.12); H=p.r.uniform(.55,.90)*(1-.22*abs(a0-math.pi/2)); u=np.linspace(0,1,26); X=.5+p.r.normal(0,.03)+math.cos(a0)*H*.62*u+math.cos(a0)*.16*u**2.5; Y=math.sin(a0)*H*u-.20*u**2.6*(.4+abs(math.cos(a0))); q=np.stack([np.clip(X,.02,.98),np.maximum(Y,.004)],1); c=np.array([.050,.092,.024])*p.r.uniform(.75,1.25)*(np.array([1.9,1.15,.9]) if p.r.random()<.13 else 1); f=.48+.62*t; p.ribbon(q,.006,np.array([.09,.065,.03])*f,c*f,taper=.5); T=np.gradient(q,axis=0)
    for i in range(3,26):
        z=.150*math.sin(math.pi*min(1,(i/25)**.62))**.9*(1.0-.55*i/25)+.004; aa=math.atan2(T[i][1],T[i][0])
        for sd in (1,-1): a=aa+sd*1.18; [p.leaf(q[i][0]+math.cos(a)*z*v,q[i][1]+math.sin(a)*z*v-.012*v*v,a+sd2*.95,z*.20*(1.1-v),z*.095,c*f*p.r.uniform(.8,1.25)) for v in np.linspace(.08,.92,7) for sd2 in (1,-1)]
p.grass(60,.06,.24,.1); L.append(p.done())
p=P(8)   # bramble
for k in range(38):
    t=k/38; x=float(np.clip(p.r.normal(.5,.20),.08,.92)); sd0=1 if p.r.random()<.5 else -1; H=p.r.uniform(.40,.92); u=np.linspace(0,1,15); X=np.clip(x+sd0*p.r.uniform(.08,.34)*u**1.5,.03,.97); Y=H*np.sin(u*p.r.uniform(1.4,2.5)); q=np.stack([X,np.maximum(Y,.01)],1); f=.40+.68*t; p.ribbon(q,.0065,np.array([.075,.040,.030])*f,np.array([.095,.075,.040])*f,taper=.4)
    for i in range(1,15):
        if p.r.random()<.12: continue
        a=p.r.uniform(-.5,3.6); st=.036; bx,by=q[i][0]+math.cos(a)*st,max(q[i][1]+math.sin(a)*st,.02); c=np.array([.036,.062,.020])*p.r.uniform(.7,1.5)*(np.array([1.55,.95,.75]) if p.r.random()<.018 else 1); p.d.line([(q[i][0]*M,M-q[i][1]*M),(bx*M,M-by*M)],fill=col(np.array([.07,.06,.03])*f),width=3); [p.leaf(bx,by,a+e,z_*1.1,z_*.72,c*f*p.r.uniform(.8,1.3),saw=.07) for e,z_ in ((1.15,.044),(-1.15,.044),(0,.056))]
    if p.r.random()<.30: hx,hy=q[-1]; [p.dot(hx+p.r.normal(0,.016),hy+p.r.normal(0,.012),.0072,(np.array([.020,.010,.018]) if p.r.random()<.6 else np.array([.20,.020,.018]))*f) for _ in range(6)]
p.grass(70,.08,.34,.2); L.append(p.done())
p=P(9)   # turf: a loose tuft of single short blades that lets the ground show through, clover between them
for k in range(330):
    t=k/330; x=float(np.clip(p.r.normal(.5,.20),.03,.97)); e=max(0,1-(abs(x-.5)/.5)**2.2); H=(.22+.68*p.r.random()**1.6)*(.30+.70*e)*(1.08-.25*t); b=p.r.normal(0,.075); d=p.r.random()<.10; c=(STRAW if d else G)[p.r.integers(3 if d else 5)]; f=(.72+.40*t)*p.r.uniform(.85,1.15); p.ribbon(p.curve(x,H,float(np.clip(x+b,.01,.99))-x,6),p.r.uniform(.0070,.0120),c*.80,c*np.array([1.22,1.18,1.08]) if not d else c,taper=.5,fl=f)
L.append(p.done(low=.80)); a=L[8]; m=(a[:,:,:3]*a[:,:,3:]).sum((0,1))/a[:,:,3].sum(); a[:,:,:3]*=1.12*np.array([.056,.077,.026]).mean()/m.mean(); print(8,'mean',m.round(3),'cover',round(float((a[:,:,3]>.5).mean()),2))
g=np.array([.056,.077,.026]).mean()
for k in range(4): a=L[k]; m=(a[:,:,:3]*a[:,:,3:]).sum((0,1))/a[:,:,3].sum(); print(k,'mean',m.round(3),'cover',round(float((a[:,:,3]>.5).mean()),2)); a[:,:,:3]*=1.12*g/m.mean() if k!=3 else 1.55*g/m.mean()
bctex.write(OUT+'/plants.dds',L,'bc7srgb',cover=.42)
if len(sys.argv)>2:
    W_=Image.new('RGB',(N*3,N*3),(96,112,60)); [W_.paste(Image.fromarray((np.concatenate([l2s(np.clip(a[:,:,:3]*2.2,0,1)),a[:,:,3:]],2)*255).astype(np.uint8),'RGBA'),((k%3)*N,(k//3)*N),Image.fromarray((np.clip(a[:,:,3],0,1)*255).astype(np.uint8))) for k,a in enumerate(L)]; W_.save(sys.argv[2])
