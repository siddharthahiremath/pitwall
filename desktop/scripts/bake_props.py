# Bakes the ground and track-edge textures. Usage: py -3.11 bake_props.py <downloaded materials> <fonts> <assets out> <src out> [names...]
import sys,os,math,numpy as np; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import bctex,boards
from PIL import Image,ImageDraw,ImageFont,ImageFilter
from scipy import ndimage as nd
TX,FT,OUT,SRC=sys.argv[1:5]; only=sys.argv[5:]; want=lambda n:not only or n in only
s2l=bctex.s2l
def img(p,n=None,mode='RGB'):
    im=Image.open(p); 
    if im.mode.startswith('I'): im=Image.fromarray((np.asarray(im,np.float32)/257).astype(np.uint8))
    im=im.convert(mode)
    if n and im.size!=(n,n): im=im.resize((n,n),Image.LANCZOS)
    return np.asarray(im,np.float32)/255
def ph(i,k,n,mode='RGB'): return img('%s/%s/%s.jpg'%(TX,i,k),n,mode)
def ac(i,k,n,mode='RGB'):
    for r in ('2K','1K'):
        p='%s/%s/%s_%s-JPG_%s.jpg'%(TX,i,i,r,k)
        if os.path.exists(p): return img(p,n,mode)
def blur(a,s): return nd.gaussian_filter(a,(s,s)+(0,)*(a.ndim-2),mode='wrap')
def tone(rgb,mean,flat=0.7,sat=1.0,con=1.0,s=90):
    """linear colour with big blotches removed (they would show as tiling), given the wanted mean albedo"""
    c=s2l(rgb); m=c.mean((0,1)); c=c/np.maximum(blur(c,s),1e-3)*flat*m+c*(1-flat); g=c.mean(2,keepdims=True); c=g+(c-g)*sat; m=c.mean((0,1)); c=(c/m); c=np.maximum(1+(c-1)*con,0.03); return np.clip(c*np.array(mean),0,1)
def norm01(h): a,b=np.percentile(h,1),np.percentile(h,99); return np.clip((h-a)/(b-a+1e-6),0,1)
def cat(c,a): return np.concatenate([c,a[...,None] if a.ndim==2 else a],2).astype(np.float32)
def h2n(h,s):
    dx=(np.roll(h,-1,1)-np.roll(h,1,1))*s; dy=(np.roll(h,-1,0)-np.roll(h,1,0))*s; l=np.sqrt(dx*dx+dy*dy+1); return np.stack([-dx/l*.5+.5,-dy/l*.5+.5],2).astype(np.float32)
def fbm(n,o=6,seed=1,base=4,ax=(1,1)):
    r=np.random.default_rng(seed); t=np.zeros((n,n),np.float32); a=1;tot=0
    for k in range(o):
        cy,cx=min(n,base*ax[0]<<k),min(n,base*ax[1]<<k); g=r.random((cy,cx)).astype(np.float32); g=np.pad(g,2,mode='wrap'); z=nd.zoom(g,(n/cy,n/cx),order=1)
        oy,ox=int(2*n/cy),int(2*n/cx); t+=a*z[oy:oy+n,ox:ox+n]; tot+=a; a*=.55
    return t/tot
# ------------------------------------------------ ground: 0 track asphalt, 1 old asphalt, 2 mown grass, 3 bare earth with moss, 4 gravel. alpha = height
if want('ground'):
    N=2048; C=[];M=[]
    C.append(cat(tone(ac('Asphalt015','Color',N),(0.100,0.0995,0.098),0.8,0.35,0.85),norm01(ac('Asphalt015','Displacement',N,'L')))); M.append(ac('Asphalt015','NormalDX',N)[:,:,:2])
    C.append(cat(tone(ph('asphalt_04','Diffuse',N),(0.165,0.162,0.156),0.45,0.5,1.0,160),norm01(ph('asphalt_04','Displacement',N,'L')))); M.append(ph('asphalt_04','nor_dx',N)[:,:,:2])
    C.append(cat(tone(ac('Grass004','Color',N),(0.056,0.077,0.026),0.75,0.9,1.0),norm01(ac('Grass004','Displacement',N,'L')))); M.append(ac('Grass004','NormalDX',N)[:,:,:2])
    C.append(cat(tone(ac('Ground037','Color',N),(0.118,0.104,0.062),0.35,0.55,1.0),norm01(ac('Ground037','Displacement',N,'L')))); M.append(ac('Ground037','NormalDX',N)[:,:,:2])
    C.append(cat(tone(ac('Gravel041','Color',N),(0.36,0.325,0.265),0.7,0.7,0.9),norm01(ac('Gravel041','Displacement',N,'L')))); M.append(ac('Gravel041','NormalDX',N)[:,:,:2])
    bctex.write(OUT+'/ground_c.dds',C,'bc7srgb'); bctex.write(OUT+'/ground_n.dds',M,'bc5')
# ------------------------------------------------ hard surfaces, 1 m texel sets. alpha = roughness
def tyre_top(n):
    yy,xx=np.mgrid[0:n,0:n].astype(np.float32)/n; h=np.zeros((n,n),np.float32); tint=np.ones((n,n),np.float32); r=np.random.default_rng(3); K=3
    for a in range(K):
        for b in range(K):
            cx,cy=(a+.5+(r.random()-.5)*.05)/K,(b+.5+(r.random()-.5)*.05)/K; dx=(xx-cx+.5)%1-.5; dy=(yy-cy+.5)%1-.5; d=np.hypot(dx,dy)*K*2; e=np.clip(1-((d-.78)/.24)**2,0,1)**.5; hh=np.where((d>.54)&(d<1.02),.45+.55*e,0); hh+=np.where((d>.64)&(d<.86),.03*np.sin(d*120),0); k=hh>h; h=np.where(k,hh,h); tint=np.where(k,.75+.5*r.random(),tint)
    return h,tint
def tyre_side(n):
    yy,xx=np.mgrid[0:n,0:n].astype(np.float32)/n; K=3; R=5; h=np.zeros((n,n),np.float32); tint=np.ones((n,n),np.float32); r=np.random.default_rng(5)
    for a in range(K):
        for b in range(R):
            j=(r.random()-.5)*.03; u=((xx*K-a+j)%K); v=((yy*R-b)%R); m=(u<1)&(v<1); x=(u-.5)*2; y=(v-.5)*2; q=np.clip(1-x*x,0,1)**.5*np.clip(1-np.abs(y)**4,0,1)**.5; g=.05*(np.sin(u*np.pi*36)>0.55)*(np.abs(y)<.7)+.05*(np.abs(np.abs(y)-.28)<.05); h=np.where(m,np.maximum(q-g,0),h); tint=np.where(m,.7+.6*r.random(),tint)
    return h,tint
if want('hard'):
    N=1024; C=[];M=[]
    dirt=fbm(N,6,11); st=ac('Leaking003','Opacity',N,'L')
    c=tone(ac('Concrete034','Color',N),(0.40,0.392,0.375),0.4,1,1.5); d=norm01(ac('Concrete042A','Color',N,'L')); c*=(0.70+0.42*d)[...,None]; C.append(cat(c,np.clip(ac('Concrete034','Roughness',N,'L')*.4+.55,0,1))); M.append(ac('Concrete034','NormalDX',N)[:,:,:2])        # 0 pale concrete
    C.append(cat(tone(ac('Concrete044A','Color',N),(0.235,0.226,0.21),0.4,1,1.2),ac('Concrete044A','Roughness',N,'L')*.4+.55)); M.append(ac('Concrete044A','NormalDX',N)[:,:,:2])                                                                                                        # 1 grey stained concrete
    z=0.40*(0.82+0.36*fbm(N,5,7,8)); fl=nd.gaussian_filter(np.random.default_rng(2).random((N,N)),3,mode='wrap'); fl=norm01(fl); z=z*(0.9+0.2*fl); C.append(cat(np.stack([z*.985,z,z*1.01],2),0.34+0.22*fbm(N,5,9,6))); M.append(h2n(fbm(N,6,21,6),3.0))                               # 2 galvanised steel
    p=ac('PaintedMetal002','Opacity',N,'L'); base=np.full((N,N),.80,np.float32)*(0.9+0.2*fbm(N,6,13)); mt=ac('PaintedMetal002','Metalness',N,'L'); rs=np.stack([base*(1-mt)+mt*.26,base*(1-mt)+mt*.22,base*(1-mt)+mt*.18],2); C.append(cat(rs,ac('PaintedMetal002','Roughness',N,'L')*.7+.15)); M.append(ac('PaintedMetal002','NormalDX',N)[:,:,:2])  # 3 chipped paint
    C.append(cat(tone(ac('Rubber004','Color',N),(0.62,0.62,0.62),0.5,0.1,.7)*(0.86+0.28*dirt)[...,None],np.full((N,N),.62)+.2*dirt)); M.append(ac('Rubber004','NormalDX',N)[:,:,:2])                                                                                                      # 4 conveyor belt (tinted)
    for f in (tyre_top,tyre_side):                                                                                                                                                                                                                                                             # 5, 6 tyres
        h,t=f(N); g=0.045*t*(0.25+0.9*np.clip(h*1.4,0,1))*(0.8+0.5*dirt); dust=np.clip(h-.55,0,1)*.05*(0.4+dirt); C.append(cat(np.stack([g+dust,g+dust*.93,g+dust*.8],2),np.full((N,N),.82))); M.append(h2n(nd.gaussian_filter(h,1,mode='wrap'),26.))
    C.append(cat(tone(ph('corrugated_iron','Diffuse',N),(0.5,0.5,0.5),0.5,0.2,1.2),ph('corrugated_iron','Rough',N,'L')*.6+.25)); M.append(ph('corrugated_iron','nor_dx',N)[:,:,:2])                                                                                                          # 7 corrugated sheet (tinted)
    bctex.write(OUT+'/hard_c.dds',C,'bc7srgb'); bctex.write(OUT+'/hard_n.dds',M,'bc5')
# ------------------------------------------------ masks: r leaks running down, g chipped paint, b smudges, a scratches
if want('masks'):
    N=1024; r=ac('Leaking003','Opacity',N,'L'); g=np.clip(ac('PaintedMetal002','Opacity',N,'L')*1.5,0,1); b=norm01(ac('SurfaceImperfections008','Opacity',N,'L')); a=np.clip(ac('Scratches004','Opacity',N,'L')*3+ac('Scratches003','Opacity',N,'L')*3,0,1)
    bctex.write(OUT+'/masks.dds',[np.stack([r,g,b,a],2)],'rgba8')
# ------------------------------------------------ rubber. x across 8 m, y along 64 m. r fine laid-down streaks, g single braking marks, b curved slides, a clumps
if want('rubber'):
    N=1024; r=np.random.default_rng(17); s=nd.gaussian_filter(r.random((N,N)),(60,.8),mode='wrap'); s2=nd.gaussian_filter(r.random((N,N)),(170,5),mode='wrap'); R=np.clip(.55*norm01(s)+.45*norm01(s2),0,1)
    def marks(cnt,wid,lmin,lmax,curve,pair,seed):
        q=np.random.default_rng(seed); o=np.zeros((N,N),np.float32); y=np.arange(N); 
        for _ in range(cnt):
            x0=q.random()*N; y0=int(q.random()*N); L=int(q.uniform(lmin,lmax)/64*N); a=q.uniform(.25,1)*q.uniform(.5,1); dr=q.normal(0,1)*curve; w=wid*q.uniform(.75,1.25); t=np.arange(L)/max(L,1); cx=x0+(dr*t*t+q.normal(0,3)*t)*1.0; env=np.clip(t*6,0,1)*np.clip((1-t)*14,0,1)*a; both=q.random()<pair
            for off in ([0,1.62/8*N] if both else [0]):
                for k in range(L):
                    c=cx[k]+off; i0=int(c-w*.5-2); i=np.arange(i0,i0+int(w)+5); d=np.abs(i-c)/(w*.5); v=np.clip((1-d)*w*.35,0,1)*(.62+.38*np.clip((d-.45)*3,0,1))*(.8+.2*np.sin(i*1.9)); yy=(y0+k)%N; o[yy,i%N]=np.maximum(o[yy,i%N],v*env[k])
        return np.clip(o*(.72+.5*(s if False else norm01(nd.gaussian_filter(q.random((N,N)),(9,.7),mode='wrap')))),0,1)
    def slides(cnt,seed): # cars pushed outwards: pairs of long arcs that leave the line and run towards +x, of every age
        q=np.random.default_rng(seed); o=np.zeros((N,N),np.float32); rows=np.arange(N); tex=norm01(nd.gaussian_filter(q.random((N,N)),(14,.6),mode='wrap'))
        for _ in range(cnt):
            x0=q.random()*N; y0=int(q.random()*N); L=int(q.uniform(7,30)/64*N); out=q.uniform(1.2,6.4)/8*N*(1 if q.random()<.9 else -.4); a=q.uniform(.45,1); t=np.arange(L)/L; bow=q.uniform(1.5,3.0); cx=x0+out*t**bow; env=np.clip(t*q.uniform(2,7),0,1)*np.clip((1-t)*q.uniform(3,14),0,1)*a; w=q.choice([5,8,20,25,30],p=[.14,.16,.25,.27,.18])*q.uniform(.85,1.15)
            for off in ([0,1.62/8*N*q.uniform(.97,1.03)] if q.random()<.62 else [0]):
                w2=w*q.uniform(.7,1.1); s_=env*q.uniform(.55,1)
                for k in range(L):
                    c=cx[k]+off; i=np.arange(int(c-w2*.5-2),int(c+w2*.5+3)); d=np.abs(i-c)/(w2*.5); v=np.clip((1-d)*w2*.5,0,1)*(.50+.50*np.clip((d-.45)*4,0,1)); yy=(y0+k)%N; j=i%N; o[yy,j]=1-(1-o[yy,j])*(1-v*s_[k]*(.55+.45*tex[yy,j]))
        return np.clip(o,0,1)
    G=marks(46,34,8,46,40,.45,5); B=slides(84,8); A_=norm01(nd.gaussian_filter(r.random((N,N)),(14,6),mode='wrap')); bctex.write(OUT+'/rubber.dds',[np.stack([R,G,B,A_],2).astype(np.float32)],'rgba8')
if want('boards'): bctex.write(OUT+'/boards.dds',[cat(s2l(b)*.80+.012,np.full(b.shape[:2],.42,np.float32)) for b in boards.boards(FT)],'bc7srgb')
# ------------------------------------------------ small signs and panels in one 1024 picture; the places go into a header for world.cpp
if want('signs'):
    N=1024; im=Image.new('RGB',(N*2,N*2),(128,128,128)); d=ImageDraw.Draw(im); F=lambda n,s:ImageFont.truetype(FT+'/'+n+'.ttf',s*2); at={}
    def cell(n,x,y,w,h,bg): d.rectangle([x*2,y*2,(x+w)*2-1,(y+h)*2-1],fill=bg); at[n]=(x,y,w,h)
    def txt(s,x,y,f,c): d.text((x*2,y*2),s,font=f,fill=c,anchor='mm')
    for k,s in enumerate(('150','100','50')): cell('D'+s,k*200,0,192,128,(236,236,230)); d.rectangle([k*400+10,10,k*400+374,246],outline=(20,20,22),width=10); txt(s,k*200+96,66,F('BarlowCondensed-ExtraBold',112),(16,16,18))
    cell('LIGHT',608,0,192,128,(7,7,8)); [d.ellipse([1216+14+i*15,14+j*15,1216+22+i*15,22+j*15],fill=(26,27,28)) for i in range(24) for j in range(15)]
    cell('LGREEN',808,0,192,128,(4,14,8)); [d.ellipse([1616+12+i*15,12+j*15,1616+24+i*15,24+j*15],fill=(20,235,90)) for i in range(24) for j in range(15)]
    for k in range(20): x,y=(k%10)*100,136+(k//10)*100; cell('N%d'%(k+1),x,y,92,92,(244,120,20)); txt(str(k+1),x+46,y+48,F('BarlowCondensed-ExtraBold',72),(14,14,16))
    cell('HUT',0,340,256,256,(226,226,222)); d.rectangle([24,730,488,960],fill=(26,32,38)); d.rectangle([24,730,488,742],fill=(120,120,120)); [d.rectangle([24+k*154,730,30+k*154,960],fill=(150,150,150)) for k in range(4)]; d.rectangle([0,1000,511,1060],fill=(240,110,20)); [d.polygon([(k*64,1000),(k*64+32,1000),(k*64+2,1060),(k*64-30,1060)],fill=(245,245,240)) for k in range(9)]
    cell('DOOR',264,340,128,256,(150,154,158)); d.rectangle([528+16,680+20,528+240,680+500],fill=(196,198,200)); d.rectangle([528+60,680+70,528+196,680+200],fill=(36,44,52)); d.rectangle([528+200,680+270,528+222,680+300],fill=(40,40,42))
    cell('VENT',400,340,128,128,(120,124,126)); [d.rectangle([808,690+k*18,1046,698+k*18],fill=(44,46,48)) for k in range(13)]
    cell('WARN',400,476,128,120,(250,200,0)); d.polygon([(928,970),(866,1080),(990,1080)],fill=(16,16,16)); d.polygon([(928,996),(890,1066),(966,1066)],fill=(250,200,0)); txt('!',464,520,F('BarlowCondensed-ExtraBold',30),(16,16,16))
    cell('EXTING',536,340,64,128,(200,20,20)); cell('ORANGE',536,476,64,120,(240,100,16)); cell('CHEV',608,340,256,128,(246,246,240)); [d.polygon([(1216+k*128,680),(1216+k*128+64,680),(1216+k*128+128,808),(1216+k*128+64,936),(1216+k*128,936),(1216+k*128+64,808)],fill=(200,16,24)) for k in range(4)]
    a=np.asarray(im.resize((N,N),Image.LANCZOS),np.float32)/255; g=0.82+0.26*fbm(N,6,33,8); lk=ac('Leaking001','Opacity',N,'L'); a=s2l(a)*g[...,None]*(1-.18*lk[...,None]); bctex.write(OUT+'/signs.dds',[cat(a,np.full((N,N),.5))],'bc7srgb')
    with open(SRC+'/signs.inc','w') as f: f.write('// written by tools/bake_props.py: where each sign sits in signs.dds (u0, v0, u1, v1)\nstruct SignR { float u0, v0, u1, v1; };\n'); [f.write('static const SignR SG_%s = { %.5ff, %.5ff, %.5ff, %.5ff };\n'%(n,(x+1)/N,(y+1)/N,(x+w-1)/N,(y+h-1)/N)) for n,(x,y,w,h) in at.items()]
# ------------------------------------------------ see-through strips: 0 long grass, 1 distant woodland
if want('strips'):
    w,h=2048,256; r=np.random.default_rng(6); L=[]
    S=2; im=Image.new('RGBA',(w*S,h*S),(70,82,36,0)); d=ImageDraw.Draw(im); g0=ac('Grass004','Color',512); pal=g0.reshape(-1,3)[r.integers(0,512*512,6000)]
    for k in range(5200):
        x=r.random()*w*S; H=h*S*(.22+.75*r.random()**2.2)*(.75+.25*math.sin(x/w/S*math.pi*2*5)); b=r.normal(0,.22)*H; wd=r.uniform(2.0,5.0)*S*.6; t=k/5200; c=pal[k]*(.55+.6*t); dry=r.random()<.22; c=np.clip(np.array([.62,.56,.36])*(.6+.5*t) if dry else c,0,1); col=tuple(int(v*255) for v in c)+(255,); P=[]; Q=[]
        for i in range(7): u=i/6; X=x+b*u*u; Y=h*S-H*u; ww=wd*(1-u)**.7; P.append((X-ww,Y)); Q.append((X+ww,Y))
        for ox in (-w*S,0,w*S):
            if -300<x+ox<w*S+300: d.polygon([(a+ox,b_) for a,b_ in P+Q[::-1]],fill=col)
    a=np.asarray(im.resize((w,h),Image.BOX),np.float32)/255; al=a[:,:,3]; rgb=s2l(a[:,:,:3]); mean=np.array([.056,.077,.026]); rgb=rgb*(np.linspace(1.15,.45,h)[:,None,None]); m=(rgb*al[...,None]).sum((0,1))/al.sum(); rgb=rgb*(mean.mean()/m.mean()); L.append(cat(rgb,al))
    H=np.zeros((h,w),np.float32); T=np.zeros((h,w,3),np.float32); AL=np.zeros((h,w),np.float32); yy,xx=np.mgrid[0:h,0:w].astype(np.float32); leaf=norm01(nd.gaussian_filter(r.random((h,w)),1.1,mode='wrap')); leaf2=norm01(nd.gaussian_filter(r.random((h,w)),3.5,mode='wrap'))
    for k in range(420):
        t=k/420; cx=r.random()*w; R=r.uniform(16,46)*(1-.25*t); top=h-(r.uniform(.42,.92)-.30*t)*h; cy=top+R*r.uniform(.8,1.3); ry=R*r.uniform(.9,1.5); dx=(xx-cx+w/2)%w-w/2; e=1-(dx/R)**2-((yy-cy)/ry)**2+(leaf2-.5)*.9+(leaf-.5)*.5; m=(e>0); sh=np.clip(.42+.55*np.clip((cy-yy)/ry*.8+.35,0,1),0,1)*(.45+.75*leaf)*(.7+.5*leaf2); c=np.array([.040,.052,.018])*r.uniform(.6,1.35)*np.array([r.uniform(.85,1.35),1,r.uniform(.8,1.3)]); T=np.where(m[...,None],sh[...,None]*c,T); AL=np.where(m,1,AL)
    low=yy>h*.72; AL=np.where(low,1,AL); T=np.where((T.sum(2)==0)[...,None],np.array([.012,.015,.007])*(.6+.8*leaf[...,None]),T); AL=nd.gaussian_filter(AL,.6,mode='wrap'); L.append(cat(T*1.7,AL)); bctex.write(OUT+'/strips.dds',L,'bc7srgb',cover=.5)
