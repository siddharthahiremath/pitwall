# Trackside advertising: invented companies only. Returns 24 pictures of 1024x168 (6.1 m x 1.0 m each).
import math, numpy as np
from PIL import Image, ImageDraw, ImageFont, ImageFilter
S=2; BW,BH=1024*S,168*S
def boards(fonts):
    fc={}
    def F(n,s,w=None):
        k=(n,s,w)
        if k not in fc:
            f=ImageFont.truetype(fonts+'/'+n+'.ttf',int(s*S))
            if w:
                try: f.set_variation_by_axes([w])
                except Exception: pass
            fc[k]=f
        return fc[k]
    def size(t,f,tr): return sum(f.getlength(c) for c in t)+tr*S*(len(t)-1) if tr else f.getlength(t)
    def T(d,t,f,x,y,fill,tr=0,al='m'):   # x,y in board pixels; y is the middle of the capitals
        w=size(t,f,tr); b=f.getbbox('H'); h=(b[1]+b[3])/2; X=x*S-(w/2 if al=='m' else w if al=='r' else 0); Y=y*S-h
        if tr:
            for c in t: d.text((X,Y),c,font=f,fill=fill); X+=f.getlength(c)+tr*S
        else: d.text((X,Y),t,font=f,fill=fill)
        return w/S
    def P(d,pts,fill): d.polygon([(x*S,y*S) for x,y in pts],fill=fill)
    def E(d,x,y,r,fill=None,outline=None,width=0,ry=None): ry=ry or r; d.ellipse([(x-r)*S,(y-ry)*S,(x+r)*S,(y+ry)*S],fill=fill,outline=outline,width=int(width*S))
    def R(d,x0,y0,x1,y1,fill): d.rectangle([x0*S,y0*S,x1*S,y1*S],fill=fill)
    def grad(a,b,vert=False):
        a,b=np.array(a,float),np.array(b,float); t=np.linspace(0,1,BH if vert else BW); g=a+(b-a)*t[:,None]; g=np.broadcast_to(g[:,None] if vert else g[None],(BH,BW,3)); return Image.fromarray(g.astype(np.uint8))
    def new(c): return Image.new('RGB',(BW,BH),c)
    W=(255,255,255); K=(12,13,16); out=[]
    def add(im): out.append(im)
    # 0 tyres
    im=new((250,205,0)); d=ImageDraw.Draw(im); P(d,[(0,0),(150,0),(95,168),(0,168)],K); P(d,[(1024,0),(874,0),(929,168),(1024,168)],K); T(d,'VELTRANE',F('Kanit-BoldItalic',150),512,80,K,2); add(im)
    # 1 engine oil
    im=new((196,16,30)); d=ImageDraw.Draw(im); E(d,130,84,56,W); P(d,[(130,40),(163,92),(97,92)],(196,16,30)); E(d,130,98,34,(196,16,30)); E(d,139,102,16,W); T(d,'KORVANE',F('Montserrat',108,900),590,68,W,3); T(d,'SYNTHETIC ENGINE OILS',F('Montserrat',27,600),590,138,W,6); add(im)
    # 2 watches
    im=new((14,38,32)); d=ImageDraw.Draw(im); T(d,'HALVIK',F('PlayfairDisplay',112,700),512,72,(226,199,140),20); T(d,'CHRONOMETRE',F('PlayfairDisplay',28,500),512,140,(226,199,140),14); [P(d,[(x,84-20),(x+9,84),(x,84+20),(x-9,84)],(226,199,140)) for x in (110,914)]; add(im)
    # 3 airline
    im=new(W); d=ImageDraw.Draw(im)
    for k,c in enumerate([(0,72,150),(0,132,200),(228,0,60)]): P(d,[(70+k*46,140),(190+k*46,26),(222+k*46,26),(102+k*46,140)],c)
    T(d,'zephira',F('Rubik',128,600),640,72,(0,52,120)); T(d,'AIRWAYS',F('Rubik',30,500),884,140,(0,52,120),10,'r'); add(im)
    # 4 cloud
    im=grad((36,10,96),(130,20,150)); d=ImageDraw.Draw(im)
    for a in range(3):
        for b in range(3): E(d,170+a*36,48+b*36,12 if (a+b)%2 else 15,W if (a+b)%2==0 else (255,140,220))
    T(d,'quandra',F('Poppins-SemiBold',124),620,76,W); add(im)
    # 5 logistics
    im=new((255,102,0)); d=ImageDraw.Draw(im); [P(d,[(60+k*50,30),(110+k*50,84),(60+k*50,138),(34+k*50,138),(84+k*50,84),(34+k*50,30)],W) for k in range(3)]; T(d,'MERIDIQ',F('Archivo',10) if False else F('ArchivoBlack-Regular',104),610,66,W,2); T(d,'WORLDWIDE LOGISTICS',F('Montserrat',29,700),610,137,W,5); add(im)
    # 6 energy drink
    im=new(K); d=ImageDraw.Draw(im); P(d,[(90,12),(150,12),(112,70),(146,70),(52,158),(86,88),(50,88)],(170,255,0)); q=T(d,'VOLT',F('Teko',150,700),176,86,W,0,'l'); T(d,'ERIS',F('Teko',150,700),178+q,86,(170,255,0),0,'l'); T(d,'ZERO SUGAR',F('Teko',50,500),985,60,W,3,'r'); T(d,'FULL CHARGE',F('Teko',50,500),985,112,(170,255,0),3,'r'); add(im)
    # 7 soda, script
    im=grad((250,120,10),(236,60,20)); d=ImageDraw.Draw(im); [E(d,x,y,r,None,(255,190,90),3) for x,y,r in ((90,110,30),(140,50,18),(60,40,12),(900,60,28),(960,120,18),(860,130,12))]; T(d,'Tangero',F('Lobster-Regular',132),512,72,W); add(im)
    # 8 mobile network
    im=new((0,150,140)); d=ImageDraw.Draw(im); [d.arc([(150-r)*S,(84-r)*S,(150+r)*S,(84+r)*S],-60,60,fill=W,width=int(11*S)) for r in (26,48,70)]; E(d,150,84,10,W); T(d,'orbello',F('Comfortaa',122,700),560,72,W); T(d,'mobile',F('Comfortaa',44,500),900,118,(190,245,235)); add(im)
    # 9 semiconductors
    im=new((8,20,52)); d=ImageDraw.Draw(im)
    for k in range(9): R(d,40,14+k*17,40+(k*37%110)+30,19+k*17,(0,170,255)); R(d,1024-40-(k*53%110)-30,14+k*17,984,19+k*17,(0,170,255))
    T(d,'NEXOLUM',F('Michroma-Regular',88),512,82,W,2); add(im)
    # 10, 11 the series itself
    im=new((235,72,10)); d=ImageDraw.Draw(im); [P(d,[(40+k*30,30),(56+k*30,30),(36+k*30,138),(20+k*30,138)],W) for k in range(4)]; [P(d,[(884+k*30,30),(900+k*30,30),(880+k*30,138),(864+k*30,138)],W) for k in range(4)]; T(d,'PITWALL',F('RussoOne-Regular',134),512,84,W,6); add(im)
    im=new((240,240,238)); d=ImageDraw.Draw(im); P(d,[(0,0),(300,0),(244,168),(0,168)],K); T(d,'PITWALL',F('RussoOne-Regular',44),128,84,(255,110,40),1); T(d,'GRAND PRIX',F('Oswald',106,600),640,84,K,5); add(im)
    # 12 private bank
    im=new((20,28,46)); d=ImageDraw.Draw(im); R(d,96,36,176,132,None or (190,196,206)); T(d,'A',F('Cinzel',84,700),136,84,(20,28,46)); T(d,'ALDERMONT',F('Cinzel',86,600),590,66,(226,230,236),4); T(d,'PRIVATE BANK',F('Raleway',30,500),590,134,(170,180,196),12); add(im)
    # 13 mineral water
    im=grad((222,242,252),(120,196,236),True); d=ImageDraw.Draw(im)
    for k in range(3): d.line([((x)*S,(120+k*17+9*math.sin(x/70+k))*S) for x in range(0,1025,8)],fill=(0,100,180),width=int(6*S))
    T(d,'Rivante',F('PlayfairDisplay',100,800),512,62,(0,60,130)); add(im)
    # 14 trading
    im=new(K); d=ImageDraw.Draw(im); [R(d,70+k*26,y,84+k*26,y+h,c) for k,(y,h,c) in enumerate([(96,36,(230,50,60)),(80,40,(20,200,120)),(60,44,(20,200,120)),(70,30,(230,50,60)),(40,48,(20,200,120)),(24,40,(20,200,120))])]; T(d,'trivecta',F('SpaceGrotesk',128,700),610,78,W); add(im)
    # 15 data centres
    im=new((228,232,236)); d=ImageDraw.Draw(im); hx=lambda x,y,r:[(x+r*math.cos(a*math.pi/3+math.pi/6),y+r*math.sin(a*math.pi/3+math.pi/6)) for a in range(6)]; P(d,hx(150,84,62),(0,92,230)); P(d,hx(150,84,34),(228,232,236)); P(d,hx(150,84,18),(0,92,230)); T(d,'HEXAPORT',F('Exo2',108,800),620,72,(20,30,48),2); T(d,'DATA CENTRES',F('Exo2',32,600),620,138,(0,92,230),14); add(im)
    # 16 paint
    im=new(W); d=ImageDraw.Draw(im); [P(d,[(k*36-20,0),(k*36+16,0),(k*36-24,168),(k*36-60,168)],c) for k,c in enumerate([(230,0,60),(250,120,0),(255,205,0),(60,180,60),(0,150,220),(90,50,160)])]; T(d,'lumiqa',F('Unbounded',104,700),600,76,(30,30,36)); T(d,'paints & coatings',F('Poppins-Medium',30),600,142,(90,90,96),1); add(im)
    # 17 tools
    im=new((255,200,0)); d=ImageDraw.Draw(im); R(d,0,0,1024,20,K); R(d,0,148,1024,168,K); T(d,'GRIPTA',F('BarlowCondensed-ExtraBold',156),330,84,K,4); T(d,'POWER TOOLS',F('BarlowCondensed-BoldItalic',76),770,84,K,2); add(im)
    # 18 fuels
    im=new((0,110,60)); d=ImageDraw.Draw(im); E(d,170,84,58,W); P(d,[(130,108),(150,48),(212,48),(192,108)],(0,110,60)); P(d,[(130,120),(196,120),(200,112),(132,112)],(255,196,0)); T(d,'PETRAVEX',F('TitilliumWeb-BoldItalic',128),610,82,W,1); add(im)
    # 19 hotels
    im=new((244,240,232)); d=ImageDraw.Draw(im); T(d,'ARCTURA',F('Cinzel',100,500),512,64,(110,72,30),16); T(d,'HOTELS  &  RESORTS',F('Raleway',30,600),512,136,(110,72,30),12); R(d,60,82,150,85,(110,72,30)); R(d,874,82,964,85,(110,72,30)); add(im)
    # 20 electronics
    im=new((0,60,170)); d=ImageDraw.Draw(im); T(d,'DAIKORA',F('ArchivoBlack-Regular',136),512,84,W,10); add(im)
    # 21 cruise line
    im=grad((0,60,110),(0,130,170)); d=ImageDraw.Draw(im); P(d,[(90,110),(250,110),(226,140),(120,140)],W); P(d,[(170,24),(170,100),(108,100)],W); P(d,[(178,40),(178,100),(228,100)],(255,200,120)); T(d,'Heliomar',F('Raleway',116,700),620,72,W); T(d,'CRUISES',F('Raleway',32,600),620,140,(255,200,120),16); add(im)
    # 22 insurance
    im=new((108,18,60)); d=ImageDraw.Draw(im); P(d,[(130,28),(196,48),(196,96),(130,144),(64,96),(64,48)],W); P(d,[(130,48),(178,62),(178,90),(130,124)],(108,18,60)); T(d,'Brayholt',F('Montserrat',112,700),560,68,W); T(d,'insurance since day one',F('Montserrat',30,500),560,138,(240,190,210)); add(im)
    # 23 building materials
    im=new((86,92,98)); d=ImageDraw.Draw(im); P(d,[(0,0),(220,0),(160,168),(0,168)],(222,30,38)); P(d,[(56,120),(96,48),(136,120)],W); T(d,'FERROLITH',F('Oswald',116,700),620,82,W,6); add(im)
    rng=np.random.default_rng(4); res=[]
    for k,im in enumerate(out):
        a=np.asarray(im.resize((1024,168),Image.LANCZOS),np.float32)/255; g=np.asarray(Image.fromarray((rng.random((6,64))*255).astype(np.uint8)).resize((1024,168),Image.BICUBIC),np.float32)/255
        a=a*(0.965+0.035*g[:,:,None]); e=np.ones((168,1024),np.float32); e[:2]*=0.7; e[-2:]*=0.6; e[:,:2]*=0.35; e[:,-1:]*=0.5
        yy,xx=np.mgrid[0:168,0:1024]
        for x in range(12,1024,100):
            for y in (7,160): r=np.hypot(xx-x,yy-y); e*=np.where(r<1.6,0.25,np.where(r<3.2,1.15,1))
        res.append(np.clip(a*e[:,:,None],0,1))
    return res
