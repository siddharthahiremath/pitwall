# Sign atlas for stands, shops, garages, screens: 2048x2048 BC7. All names are invented.
# usage: bake_signs.py <font dir> <saira dir> <screen a png> <screen b png> <out dir>
import sys,os,numpy as np
from PIL import Image,ImageDraw,ImageFont,ImageFilter
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import bctex as B, boards as BD
fd,sd,s0,s1,out=sys.argv[1:6]
at=Image.new('RGB',(2048,2048),(60,60,64))
def F(n,s,w=None):
    p=fd+'/'+n+'.ttf'; f=ImageFont.truetype(p if os.path.exists(p) else sd+'/'+n+'.ttf',s)
    if w:
        try: f.set_variation_by_axes([w])
        except Exception: pass
    return f
bs=BD.boards(fd)
for k,a in enumerate(bs[:24]):
    im=a if isinstance(a,Image.Image) else Image.fromarray((np.clip(np.asarray(a)[...,:3],0,1)*255).astype(np.uint8))
    im=im.crop((3,3,im.width-3,im.height-3)).resize((512,84),Image.LANCZOS); at.paste(im,(k%4*512,k//4*84))
def screen(p,flag):
    a=Image.open(p).convert('RGB'); h=int(a.width*9/16); w=int(a.height*16/9); a=a.crop(((a.width-w)//2,0,(a.width+w)//2,a.height)) if w<a.width else a.crop((0,0,a.width,h)); a=a.resize((910,512),Image.LANCZOS); d=ImageDraw.Draw(a,'RGBA')
    d.rounded_rectangle((26,40,226,408),8,fill=(14,15,20,225)); d.rectangle((26,40,226,78),fill=(235,72,10,255)); d.text((40,44),'LAP 23 / 52',font=F('SairaCondensed-Bold',28),fill='white')
    n=['VEX','ORI','KAL','NOV','TAM','JUN','RIX','SOL','MIR','ADE']; col=[(40,180,190),(210,30,40),(250,150,0),(60,90,230),(30,170,90),(230,230,230),(240,90,160),(140,60,200),(120,200,60),(90,90,100)]
    for k in range(10):
        y=84+k*32; d.text((36,y),str(k+1),font=F('SairaCondensed-Bold',24),fill='white'); d.rectangle((62,y+5,67,y+27),fill=col[(k*3+flag)%10]); d.text((76,y),n[(k*7+flag*3)%10],font=F('SairaCondensed-Bold',24),fill='white'); d.text((140,y),'LEADER' if k==0 else '+%.3f'%(k*1.734+flag*.41),font=F('SairaCondensed-Medium',22),fill=(210,214,220))
    d.rounded_rectangle((640,440,884,490),6,fill=(14,15,20,225)); d.text((656,446),'TURN 7  LIVE',font=F('SairaCondensed-Bold',30),fill='white'); return a
at.paste(screen(s0,0),(0,512)); at.paste(screen(s1,1),(912,512))
d=ImageDraw.Draw(at)
def cen(x,y,w,h,t,f,c):
    b=d.textbbox((0,0),t,font=f); d.text((x+(w-b[2]-b[0])/2,y+(h-b[3]-b[1])/2),t,font=f,fill=c)
shops=[('CAFFE LUNA','PlayfairDisplay',800,(38,24,20),(240,220,180)),('PHARMACY','Montserrat',800,(255,255,255),(0,140,70)),('MARINA BISTRO','Raleway',700,(18,44,80),(255,255,255)),('SUPERMERCAT','Montserrat',900,(220,40,30),(255,240,120)),('LIBRERIA','PlayfairDisplay',600,(236,228,210),(70,40,30)),('Optica Vela','Rubik',600,(240,244,248),(20,80,160)),('BAKERY','Oswald',600,(120,70,30),(255,236,200)),('TABAC','Oswald',700,(170,20,30),(255,255,255)),('GELATERIA','Lobster-Regular',None,(250,190,200),(150,20,60)),('HOTEL COSTA','Cinzel',600,(28,28,32),(226,199,140)),('Studio Nove','Poppins-Medium',None,(30,32,36),(240,240,240)),('MODA','Michroma-Regular',None,(245,245,245),(20,20,22)),('PIZZA ROMA','Lobster-Regular',None,(20,90,50),(255,250,240)),('BIKE HUB','ArchivoBlack-Regular',None,(255,200,0),(20,20,22)),('Fiori','Lobster-Regular',None,(70,110,70),(255,255,255)),('IMMO PRIX','Montserrat',700,(0,60,110),(255,255,255))]
for k,(t,f,w,bg,fg) in enumerate(shops):
    x,y=k%4*512,1024+k//4*64; d.rectangle((x,y,x+511,y+63),fill=bg); cen(x,y,512,60,t,F(f,40,w),fg)
teams=[('APEX WORKS',(0,150,170)),('VANTAGE GP',(190,20,40)),('NORTHLINE',(20,60,160)),('SCARAB RACING',(250,150,0)),('HALCYON',(230,230,232)),('REDSHIFT',(150,10,30)),('BLUE HERON',(30,90,200)),('OBSIDIAN',(22,22,26)),('CITRINE',(240,200,20)),('EVERGREEN',(10,110,60)),('MISTRAL',(120,170,210)),('KITE MOTORSPORT',(220,80,160)),('AURORA',(110,50,170)),('IRONWOOD',(110,70,40)),('SUNDIAL',(250,110,30)),('POLAR',(200,220,235))]
for k,(t,c) in enumerate(teams):
    x,y=k%4*512,1280+k//4*64; L=.3*c[0]+.59*c[1]+.11*c[2]; fg=(20,20,24) if L>150 else (255,255,255); d.rectangle((x,y,x+511,y+63),fill=c); d.polygon([(x,y),(x+70,y),(x+40,y+64),(x,y+64)],fill=fg); d.text((x+90,y+4),t,font=F('RussoOne-Regular',44 if len(t)<14 else 36),fill=fg)
cells=['A','B','C','D','E','F','G','H','WC','+','P','i','EXIT','MEDICAL','RACE CONTROL','PITWALL']
for k,t in enumerate(cells):
    x,y=k%8*256,1536+k//8*256; bg=(20,30,60) if k<8 else [(0,80,170),(0,140,70),(0,80,170),(0,80,170),(0,120,60),(200,20,30),(24,26,32),(235,72,10)][k-8]; d.rectangle((x,y,x+255,y+255),fill=bg)
    s=200 if len(t)==1 else 130 if len(t)==2 else 100 if len(t)==4 else 44 if len(t)<9 else 40; 
    if ' ' in t:
        for q,w in enumerate(t.split()): cen(x,y+50+q*80,256,60,w,F('Montserrat',44,800),'white')
    else: cen(x,y,256,240,t,F('Montserrat',s,800),'white')
at.save(out+'/signs.jpg',quality=90)
a=B.s2l(np.asarray(at).astype(np.float32)/255); B.write(out+'/struct_s.dds',[np.dstack([a,np.ones(a.shape[:2],np.float32)])],'bc7srgb')
