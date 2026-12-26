# Grass seen from above and from the side. Usage: py -3.11 -I lawn.py <folder with the scans> <assets out> [preview folder]
# lawn.dds 5.6 m, 2 layers: 0 mown grass put together from scans (clover, weeds, dry spots), 1 long grass drawn blade by blade from above; alpha = height
# blades.dds: rows of upright blades 1, 4 and 16 m wide, first three mown, then three rough with stalks and seed heads; colour = tint around 0.5, alpha = cover
import sys,os,math,numpy as np; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import bctex
from PIL import Image,ImageDraw
from scipy import ndimage as nd
TX,OUT=sys.argv[1:3]; PV=sys.argv[3] if len(sys.argv)>3 else None; s2l,l2s=bctex.s2l,bctex.l2s; N=2048; TILE=5.6
f32=np.float32; W3=np.array([.3,.6,.1],f32)
def img(i,k,n,mode='RGB'):
    im=Image.open('%s/%s/%s.jpg'%(TX,i,k))
    if im.mode.startswith('I'): im=Image.fromarray((np.asarray(im,f32)/257).astype(np.uint8))
    return np.asarray(im.convert(mode).resize((n,n),Image.LANCZOS),f32)/255
def blur(a,s): return nd.gaussian_filter(a,(s,s)+(0,)*(a.ndim-2),mode='wrap')
def n01(h): a,b=np.percentile(h,1),np.percentile(h,99); return np.clip((h-a)/(b-a+1e-6),0,1)
def noise(s,seed,n=N): return n01(nd.gaussian_filter(np.random.default_rng(seed).random((n//4,n//4)).astype(f32),s/4,mode='wrap').repeat(4,0).repeat(4,1)) if s>=16 else n01(nd.gaussian_filter(np.random.default_rng(seed).random((n,n)).astype(f32),s,mode='wrap'))
def ss(a,b,x): t=np.clip((x-a)/(b-a),0,1); return t*t*(3-2*t)
def scan(i,size,mean,seed,sat=1.):
    """a scan laid out over the whole tile at its true size (metres), from pieces that are shifted and turned, so that it never repeats. linear colour with the wanted mean, height"""
    n=int(round(N*size/TILE)); c=s2l(img(i,'c',n)); h=n01(img(i,'h',n,'L')); m=c.mean((0,1)); c=c/np.maximum(blur(c,n/9),1e-3)*m; g=c@W3; c=g[...,None]+(c-g[...,None])*sat; c*=np.array(mean,f32)/c.mean((0,1)); r=np.random.default_rng(seed); C=H=None
    k=N//n+2
    for j in range(5):
        a,b=np.rot90(c,j),np.rot90(h,j)
        if j%2: a,b=a[:,::-1],b[:,::-1]
        o=r.integers(0,n,2); a=np.tile(np.roll(a,o,(0,1)),(k,k,1))[:N,:N]; b=np.tile(np.roll(b,o,(0,1)),(k,k))[:N,:N]
        if C is None: C,H=a,b
        else: w=ss(-.10,.10,noise(70,seed*10+j)-.56+(b-H)*.30); C=C+(a-C)*w[...,None]; H=H+(b-H)*w
    return C.astype(f32),H.astype(f32)
def octaves(c,h,want,cap=2.6,low=.35):
    """brings the contrast at every size up to what photographs of grass show (share of the mean, from 1 texel upwards)"""
    l=c@W3; m=l.mean(); g=[l]+[nd.gaussian_filter(l,.7*2**k,mode='wrap') for k in range(len(want))]; out=np.zeros_like(l); rep=[]
    for k,t in enumerate(want): d=g[k]-g[k+1]; s=d.std()/m; q=np.clip(t/max(s,1e-4),low,cap); out+=d*(q-1); rep.append('%.3f>%.3f'%(s,s*q))
    print('contrast by size',' '.join(rep),flush=True); return np.clip(c*np.clip(1+out/np.maximum(g[1],m*.35),.15,3)[...,None],0,1)
def mown():
    C,H=scan('Grass004',1.4,(.057,.076,.027),1,.85)
    def put(c,h,w): nonlocal C,H; w=np.clip(w+(h-H)*.9*(w>.01)*(w<.99),0,1); C=C+(c-C)*w[...,None]; H=H+(h-H)*w
    c,h=scan('Grass005',1.6,(.060,.084,.028),2,.75); put(c,h,ss(.50,.60,noise(60,31)*.7+noise(18,32)*.3))
    c,h=scan('Grass008',2.4,(.063,.078,.031),3,.7); put(c,h,ss(.56,.66,noise(48,33)*.7+noise(14,34)*.3))
    c,h=scan('withered_grass',2.0,(.150,.122,.070),4,.8); put(c,h*.6,ss(.60,.80,noise(40,35)*.6+noise(9,36)*.4)*.62)                # thatch and dry spots
    k=noise(46,37)*.68+noise(12,38)*.32; c,h=scan('Grass006',1.4,(.050,.071,.028),5,.55); put(c,h*.8+.15,ss(.63,.67,k))                 # clover and weeds in clumps with an edge of their own
    k=noise(30,39)*.7+noise(9,40)*.3; c,h=scan('Grass007',1.4,(.054,.073,.029),6,.55); put(c,h*.7+.1,ss(.70,.74,k))
    tu=noise(15,41)*.5+noise(7,42)*.3+noise(28,43)*.2; H=np.clip(H*.75+.55*(tu-.35),0,1); C*=(.70+.62*ss(.20,.85,tu))[...,None]; C*=np.array([1,1,1],f32)+(noise(34,44)[...,None]-.5)*np.array([.34,.06,.16],f32)
    l=np.maximum(C@W3,1e-4)[...,None]; q=C/l; m=C.mean((0,1))/l.mean(); C=l*(m+(q-m)*.55)   # photographs: nearly one colour, one tone, only the blades themselves differ
    C=octaves(C,H,[.20,.16,.105,.062,.050,.038,.030,.024,.018],2.6,.08); C*=np.array((.0545,.0745,.0305),f32)/C.mean((0,1)); return np.concatenate([C,H[...,None]],2)
def pal(i,n=512): c=img(i,'c',n).reshape(-1,3); return c
def meadow():
    S=2; M=N*S; px=M/TILE; r=np.random.default_rng(9); im=Image.new('RGB',(M,M),(46,44,26)); hm=Image.new('L',(M,M),0); d,e=ImageDraw.Draw(im),ImageDraw.Draw(hm); green,dry=pal('Grass004'),pal('withered_grass'); g5=pal('Grass005')
    lean=noise(260,61)*2*math.pi*1.4; amp=noise(150,62); dens=noise(110,63); lush=noise(170,64)
    def line(P,col,w,hv):
        xs=[p[0] for p in P]; ys=[p[1] for p in P]
        for ox in (-M,0,M):
            if max(xs)+ox<-8 or min(xs)+ox>M+8: continue
            for oy in (-M,0,M):
                if max(ys)+oy<-8 or min(ys)+oy>M+8: continue
                Q=[(x+ox,y+oy) for x,y in P]; d.line(Q,fill=col,width=w)
                for i in range(len(Q)-1): e.line(Q[i:i+2],fill=int(hv[i]),width=w)
    T=[]   # tussocks
    for _ in range(620): x,y=r.random(2)*N; T.append((x,y,r.uniform(.5,1.2)*(0.75+.6*dens[int(y),int(x)])))
    J=[]
    for k,(x,y,s) in enumerate(T):
        for _ in range(int(150*s)): a=r.random()*2*math.pi; q=abs(r.normal(0,.10*s)); J.append((r.random()*.75+.25*s,x*S+math.cos(a)*q*px,y*S+math.sin(a)*q*px,a,s))
    for _ in range(26000): J.append((r.random()*.55,r.random()*M,r.random()*M,r.random()*2*math.pi,.6))
    J.sort(key=lambda t:t[0]); n=len(J); print('blades from above',n,flush=True)
    for k,(z,x,y,a,s) in enumerate(J):
        t=k/n; iy,ix=int(y/S)%N,int(x/S)%N; la=lean[iy,ix]; am=.35+1.1*amp[iy,ix]; vx,vy=math.cos(a)+am*math.cos(la),math.sin(a)+am*math.sin(la); L=r.uniform(.07,.24)*(.6+.6*s)*px/math.sqrt(vx*vx+vy*vy)*(.5+.5*min(1.6,math.hypot(vx,vy))); cu=r.normal(0,.35)
        P=[]; 
        for i in range(4): u=i/3; P.append((x+(vx*u-vy*cu*u*u)*L,y+(vy*u+vx*cu*u*u)*L))
        dr=r.random()<.20+.30*(1-lush[iy,ix]); c=(dry[r.integers(len(dry))]*np.array([.92,.88,.70]) if dr else green[r.integers(len(green))]*.72+g5[r.integers(len(g5))]*.28); b=(.34+.80*t)*r.uniform(.75,1.22); c=np.clip(c*b,0,1); h0=40+110*t; line(P,tuple(int(v*255) for v in c),int(r.integers(2,5)),(h0,h0+30,h0+60))
    st=noise(90,65)
    for _ in range(9000):  # stalks with seed heads
        x,y=r.random(2)*M; iy,ix=int(y/S)%N,int(x/S)%N
        if r.random()>ss(.35,.75,st[iy,ix])*.9+.05: continue
        la=lean[iy,ix]+r.normal(0,.7); L=r.uniform(.10,.30)*px; X,Y=x+math.cos(la)*L,y+math.sin(la)*L; b=r.uniform(.7,1.1); c=np.array([.66,.58,.40])*b; line([(x,y),(X,Y)],tuple(int(v*255) for v in c*.8),2,(150,))
        for _ in range(7): u=r.uniform(-.02,.05)*px; w=r.normal(0,.006)*px; line([(X+math.cos(la)*u,Y+math.sin(la)*u),(X+math.cos(la)*(u+.012*px)-math.sin(la)*w,Y+math.sin(la)*(u+.012*px)+math.cos(la)*w)],tuple(int(v*255) for v in np.clip(c*r.uniform(.8,1.25),0,1)),3,(215,))
    a=np.asarray(im); lut=s2l(np.arange(256)/255).astype(f32); C=np.zeros((N,N,3),f32); C+=lut[a[0::2,0::2]]; C+=lut[a[1::2,0::2]]; C+=lut[a[0::2,1::2]]; C+=lut[a[1::2,1::2]]; C/=4; del a,im,d; a=np.asarray(hm); H=(a[0::2,0::2].astype(f32)+a[1::2,0::2]+a[0::2,1::2]+a[1::2,1::2])/1020
    C*=(.62+.55*ss(.15,.70,blur(H,5)))[...,None]; C=octaves(C,H,[.28,.24,.20,.155,.120,.095,.070,.050,.040],1.8,.15); C*=np.array((.074,.083,.036),f32)/C.mean((0,1)); return np.concatenate([C,n01(H)[...,None]],2)
def row(width,rough,seed):
    """a row of blades from the side. width in metres, the picture is 6 cm (mown) or 16 cm (rough) high"""
    w,h=1024,64; SX=max(2,int(2*width)) if width<8 else 16; SY=4; Wp,Hp=w*SX,h*SY; r=np.random.default_rng(seed); hm=.16 if rough else .06; px,py=Wp/width,Hp/hm; im=Image.new('RGBA',(Wp,Hp),(0,0,0,0)); d=ImageDraw.Draw(im); green=np.concatenate([pal('Grass004'),pal('Grass005')]); green=green/ (green@W3)[:,None].clip(.05); cnt=int(width*(300 if rough else 430)); K=[]
    q=np.random.default_rng(seed+1); f=lambda s: n01(nd.gaussian_filter1d(q.random(4096).astype(f32),4096*s/width,mode='wrap')); cl=f(.018)*.40+f(.06)*.35+f(.22)*.25; tone=f(.03)*.5+f(.15)*.5; hue=f(.10)
    for k in range(cnt):
        x=r.random(); j=int(x*4096)%4096; t=k/cnt; H=(.30+.62*r.random()**(2.4 if rough else 1.1))*(.45+.95*cl[j]); H=min(H,.98); b=r.normal(0,.35 if rough else .28)*H*hm*px*.8; wd=max(r.uniform(.0014,.0030)*px,.8); g=green[r.integers(len(green))]**.7; dr=r.random()<(.22 if rough else .10)+.20*(hue[j]>.72); c=(np.array([1.30,1.10,.74]) if dr else g*np.array([1,1,.98])); c=c*(.58+.34*t)*((.72+.52*tone[j]) if rough else (.90+.20*tone[j]))*r.uniform(.84,1.15); K.append((x*Wp,H,b,wd,c))
    for x,H,b,wd,c in K:
        for i in range(5):
            u,v=i/5,(i+1)/5; Y0,Y1=Hp-Hp*H*u,Hp-Hp*H*v; X0,X1=x+b*u*u,x+b*v*v; w0,w1=wd*(1-u*.75),wd*(1-v*.75); cc=c*(.42+.58*min(1,(H*v)*1.7))*.52; col=tuple(int(min(1,max(0,z))*255) for z in cc)+(255,)
            for ox in ((0,) if 200<x<Wp-200 else (-Wp,0,Wp)): d.polygon([(X0-w0+ox,Y0),(X0+w0+ox,Y0),(X1+w1+ox,Y1),(X1-w1+ox,Y1)],fill=col)
    if rough:
        for k in range(int(width*26)):
            x=r.random()*Wp; H=r.uniform(.55,.97); b=r.normal(0,.2)*H*hm*px; c=np.array([1.35,1.15,.78])*r.uniform(.75,1.1)*.52; col=lambda m: tuple(int(min(1,z*m)*255) for z in c)+(255,); d.line([(x,Hp),(x+b*.4,Hp*(1-H*.6)),(x+b,Hp*(1-H))],fill=col(.8),width=max(1,int(.0010*px)))
            for _ in range(9): u=r.random(); X,Y=x+b*(1-u*.25)+r.normal(0,.0022)*px,Hp*(1-H+u*.22); d.ellipse([X-.0018*px,Y-.0022*py,X+.0018*px,Y+.0022*py],fill=col(r.uniform(.8,1.2)))
    a=np.asarray(im.resize((w,h),Image.BOX),f32)/255; al=a[:,:,3]; c=a[:,:,:3]; m=(c*al[...,None]).sum((0,1))/al.sum(); c=np.where(al[...,None]>.02,c,m); 
    l=(c@W3); lm=(l*al).sum()/al.sum(); con=([1.0,1.10,1.25] if rough else [.9,.75,.6])[0 if width<2 else 1 if width<8 else 2]; c=np.clip(c*((l/lm).clip(.2,4)**(con-1))[...,None],0,1); m=(c*al[...,None]).sum((0,1))/al.sum(); c=np.clip(c/m*.5,0,1)
    print('row',width,'rough' if rough else 'mown','cover by height',' '.join('%.2f'%al[i].mean() for i in range(4,64,10)),'tint sd %.2f'%(((c@W3)[al>.5]).std()/.5),flush=True); return np.concatenate([c,al[...,None]],2).astype(f32)
B=[row(w,rg,70+i*3+int(rg)*20) for rg in (False,True) for i,w in enumerate((1.,4.,16.))]
pad=lambda b: np.concatenate([np.concatenate([np.repeat(b[:1,:,:3],32,0),np.zeros((32,1024,1),f32)],2),b,np.concatenate([np.repeat(b[-1:,:,:3],32,0),np.ones((32,1024,1),f32)],2)])
bctex.write(OUT+'/blades.dds',[pad(b) for b in B],'bc7srgb')   # the blades fill the middle half: empty above, closed below
A=[mown(),meadow()]
if PV:
    for n,a in zip(('mown','meadow'),A): Image.fromarray((l2s(a[:,:,:3]*2.2)*255).astype(np.uint8)).save(PV+'/tex_%s.png'%n)
    s=np.concatenate([b[:,:,:3]*b[:,:,3:]+.12*(1-b[:,:,3:]) for b in B]); Image.fromarray((s*255).clip(0,255).astype(np.uint8)).save(PV+'/tex_blades.png')
bctex.write(OUT+'/lawn.dds',A,'bc7srgb')
