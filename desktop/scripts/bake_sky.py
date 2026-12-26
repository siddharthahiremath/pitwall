# photographed skies (Poly Haven, CC0) -> upper half as RGBE png + light data
import sys,numpy as np
from PIL import Image
from skyinfo import rd
src,out=sys.argv[1:3]
S=[('day','kloofendal_48d_partly_cloudy_puresky',1.1),('golden','evening_road_01_puresky',0.7),('dusk','belfast_sunset_puresky',0.7),('rain','mud_road_puresky',0.0)]
txt=[]
for name,id,az in S:
    a=rd(f'{src}/{id}_4k.hdr'); H,W=a.shape[:2]; a=a[:H//2].copy(); h=H//2; L=a@np.float32([.2126,.7152,.0722]); el=(1-(np.arange(h)+.5)/h)*np.pi/2; ph=(np.arange(W)+.5)/W*2*np.pi; dw=(np.cos(el)*(np.pi/2/h)*(2*np.pi/W))[:,None]
    y,x=np.unravel_index(L.argmax(),L.shape); e0=el[y]; dx=ph-ph[x]; ca=np.sin(el)[:,None]*np.sin(e0)+np.cos(el)[:,None]*np.cos(e0)*np.cos(dx)[None]
    m=ca>np.cos(np.radians(4)); amb=np.median(a[(~m)&(ca>np.cos(np.radians(9)))],0); sun=((a-amb).clip(0)*m[...,None]*dw[...,None]).sum((0,1))
    cap=np.maximum(L.mean()*45,1e-6); lum=np.maximum(L,1e-9); a*=np.minimum(1,cap/lum)[...,None]
    a=np.roll(a,int(round(az/(2*np.pi)*W))-x,1)
    soft=a*np.minimum(1,(L.mean()*14)/np.maximum(a@np.float32([.2126,.7152,.0722]),1e-9))[...,None]
    X=np.cos(el)[:,None]*np.cos(ph); Z=np.cos(el)[:,None]*np.sin(ph); Y=np.repeat(np.sin(el)[:,None],W,1)
    P=np.pi; k0,k1,k2,k3,k4=.282095,.488603,1.092548,.315392,.546274; A0,A1,A2=P,2*P/3,P/4
    B=[(1+0*X,k0*k0*A0),(Y,k1*k1*A1),(Z,k1*k1*A1),(X,k1*k1*A1),(X*Y,k2*k2*A2),(Y*Z,k2*k2*A2),(3*Z*Z-1,k3*k3*A2),(X*Z,k2*k2*A2),(X*X-Y*Y,k4*k4*A2)]
    sh=[(soft*(b*dw)[...,None]).sum((0,1))*k for b,k in B]; E=(soft*(Y*dw)[...,None]).sum((0,1)); hor=a[int(h*.93):].mean((0,1)); top=a[:h//3].mean((0,1))
    row=[name,np.degrees(e0),az,*sun,*E,*hor,*top]+[c for s in sh for c in s]; txt.append(' '.join(v if isinstance(v,str) else '%.6g'%v for v in row)); print(txt[-1][:150])
    mx=a.max(-1); e=np.where(mx>1e-9,np.floor(np.log2(np.maximum(mx,1e-9)))+1,-100); o=np.zeros((h,W,4),np.uint8); o[...,:3]=(a*np.exp2(8-e)[...,None]).clip(0,255); o[...,3]=(e+128).clip(1,255); o[...,3][mx<=1e-9]=1
    Image.fromarray(o).save(f'{out}/sky_{name}.png',compress_level=9)
open(out+'/sky.txt','w').write('\n'.join(txt)+'\n')
