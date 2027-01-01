import sys,glob,os,numpy as np
from PIL import Image
def rd(p):
    f=open(p,'rb'); 
    while True:
        l=f.readline()
        if l.strip()==b'': break
    s=f.readline().split(); h,w=int(s[1]),int(s[3]); d=np.frombuffer(f.read(),np.uint8); o=np.zeros((h,w,4),np.uint8); i=0
    for y in range(h):
        i+=4
        for c in range(4):
            x=0
            while x<w:
                n=int(d[i]); i+=1
                if n>128: n-=128; o[y,x:x+n,c]=d[i]; i+=1
                else: o[y,x:x+n,c]=d[i:i+n]; i+=n
                x+=n
    e=o[...,3:4].astype(np.int32); return o[...,:3].astype(np.float32)*np.where(e>0,np.ldexp(1.0,e-136),0)
if __name__=='__main__':
    ims=[]
    for p in sorted(glob.glob(sys.argv[1]+'/*_1k.hdr')):
        a=rd(p); h,w=a.shape[:2]; lum=a@[.2126,.7152,.0722]; el=(0.5-(np.arange(h)+.5)/h)*np.pi; dw=(np.cos(el)*np.pi/h*2*np.pi/w)[:,None]; up=(np.sin(el).clip(0))[:,None]
        y,x=np.unravel_index(lum.argmax(),lum.shape); yy,xx=np.mgrid[0:h,0:w]; e0=el[y]; dx=(xx-x)/w*2*np.pi; cosang=np.sin(el)[:,None]*np.sin(e0)+np.cos(el)[:,None]*np.cos(e0)*np.cos(dx); m=cosang>np.cos(np.radians(4))
        amb=np.median(a[(cosang<np.cos(np.radians(4)))&(cosang>np.cos(np.radians(9)))],0); ex=(a-amb).clip(0)*m[...,None]; sun=(ex*dw[...,None]).sum((0,1)); sk=((a-ex)*(dw*up)[...,None]).sum((0,1)); hor=a[int(h*.47):h//2].mean((0,1))
        print(os.path.basename(p)[:-7],'sun el %.1f az %.1f'%(np.degrees(e0),x/w*360),'Esun',sun.round(3),'Esky',sk.round(3),'max %.0f'%lum.max(),'hor',hor.round(3),'below',a[int(h*.6):].mean((0,1)).round(3))
        k=2.2/(sk.mean()+sun.mean()*np.sin(max(e0,0))); t=1-np.exp(-a*k*0.9); ims.append((t.clip(0,1)**(1/2.2)*255).astype(np.uint8)[:h*6//10])
    Image.fromarray(np.concatenate(ims)).save(sys.argv[2])
