# Block compression for the app's textures: BC7 (mode 6), BC5 and plain RGBA8, with mips, as DX10 DDS arrays.
import numpy as np, struct
W4=np.array([0,4,9,13,17,21,26,30,34,38,43,47,51,55,60,64],np.float32)
_LUT=np.array([int(np.argmin(np.abs(W4-i))) for i in range(65)],np.uint8)
def _blocks(a):
    h,w,c=a.shape; H,W=(h+3)//4*4,(w+3)//4*4
    if (H,W)!=(h,w): a=np.pad(a,((0,H-h),(0,W-w),(0,0)),mode='edge')
    return a.reshape(H//4,4,W//4,4,c).transpose(0,2,1,3,4).reshape(-1,16,c)
def _quant(e):
    best=None
    for p in (0,1):
        v=np.clip(np.round((e-p)/2),0,127); r=v*2+p; d=((r-e)**2).sum(1)
        if best is None: best=[v,np.zeros(len(e),np.int64),r,d]
        else:
            m=d<best[3]; best[0]=np.where(m[:,None],v,best[0]); best[1]=np.where(m,1,best[1]); best[2]=np.where(m[:,None],r,best[2]); best[3]=np.where(m,d,best[3])
    return best[0].astype(np.uint64),best[1].astype(np.uint64),best[2]
def _index(b,r0,r1):
    d=r1-r0; t=((b-r0[:,None])*d[:,None]).sum(2)/np.maximum((d*d).sum(1),1e-3)[:,None]; i=_LUT[np.clip(np.round(t*64),0,64).astype(np.int32)]
    w=(W4[i]/64)[:,:,None]; e=((b-(r0[:,None]*(1-w)+r1[:,None]*w))**2).sum((1,2)); return i,e
def bc7(a):
    B=_blocks(a.astype(np.float32)); out=[]
    for s in range(0,len(B),16384):
        b=B[s:s+16384]; m=b.mean(1); x=b-m[:,None]; C=np.einsum('nki,nkj->nij',x,x); v=np.abs(x).max(1)+1e-3
        k=C[np.arange(len(b)),np.argmax(np.einsum('nii->ni',C),1)]; v=np.where((np.abs(k).sum(1)>1e-3)[:,None],k,v)
        for _ in range(6): v=np.einsum('nij,nj->ni',C,v)+1e-6; v/=np.maximum(np.linalg.norm(v,axis=1),1e-9)[:,None]
        t=(x*v[:,None]).sum(2); lo,hi=t.min(1),t.max(1)
        c0=np.clip(m+v*lo[:,None],0,255); c1=np.clip(m+v*hi[:,None],0,255)
        q0,p0,r0=_quant(c0); q1,p1,r1=_quant(c1); i,e=_index(b,r0,r1)
        for _ in range(2):
            w=W4[i]/64; aa=((1-w)**2).sum(1); bb=(w*w).sum(1); ab=(w*(1-w)).sum(1); D=aa*bb-ab*ab; ok=D>1e-3; D=np.where(ok,D,1)
            X=((1-w)[:,:,None]*b).sum(1); Y=(w[:,:,None]*b).sum(1); d0=np.clip((X*bb[:,None]-Y*ab[:,None])/D[:,None],0,255); d1=np.clip((Y*aa[:,None]-X*ab[:,None])/D[:,None],0,255)
            Q0,P0,R0=_quant(d0); Q1,P1,R1=_quant(d1); I,E=_index(b,R0,R1); u=ok&(E<e); uu=u[:,None]
            q0=np.where(uu,Q0,q0); q1=np.where(uu,Q1,q1); p0=np.where(u,P0,p0); p1=np.where(u,P1,p1); r0=np.where(uu,R0,r0); r1=np.where(uu,R1,r1); i=np.where(uu,I,i); e=np.where(u,E,e)
        sw=i[:,0]>=8; q0,q1=np.where(sw[:,None],q1,q0),np.where(sw[:,None],q0,q1); p0,p1=np.where(sw,p1,p0),np.where(sw,p0,p1); i=np.where(sw[:,None],15-i,i).astype(np.uint64)
        lo=np.full(len(b),64,np.uint64); hi=np.zeros(len(b),np.uint64); pos=7
        def put(val,n):
            nonlocal lo,hi,pos
            if pos<64: lo=lo|(val<<np.uint64(pos)); 
            if pos<64 and pos+n>64: hi=hi|(val>>np.uint64(64-pos))
            if pos>=64: hi=hi|(val<<np.uint64(pos-64))
            pos+=n
        for c in range(4): put(q0[:,c],7); put(q1[:,c],7)
        put(p0,1); put(p1,1); put(i[:,0],3)
        for k in range(1,16): put(i[:,k],4)
        out.append(np.stack([lo,hi],1))
    return np.concatenate(out).tobytes()
def _bc4(b):
    hi=b.max(1); lo=b.min(1); e0=np.round(hi); e1=np.round(lo); fl=e0==e1; e0=np.where(fl&(e0<255),e0+1,e0); e1=np.where(fl&(e0==255)&(e1==255),254,e1)
    t=(e0[:,None]-b)/np.maximum(e0-e1,1)[:,None]; k=np.clip(np.round(t*7),0,7).astype(np.int64); M=np.array([0,2,3,4,5,6,7,1],np.uint64); ix=M[k]
    v=e0.astype(np.uint64)|(e1.astype(np.uint64)<<np.uint64(8))
    for i in range(16): v=v|(ix[:,i]<<np.uint64(16+3*i))
    return v
def bc5(a):
    B=_blocks(a[:,:,:2].astype(np.float32)); return np.stack([_bc4(B[:,:,0]),_bc4(B[:,:,1])],1).tobytes()
def s2l(a): return np.where(a<=0.04045,a/12.92,((a+0.055)/1.055)**2.4)
def l2s(a): a=np.clip(a,0,1); return np.where(a<=0.0031308,a*12.92,1.055*a**(1/2.4)-0.055)
def half(a):
    h,w=a.shape[:2]
    if h>1 and h&1: a=a[:h-1]
    if w>1 and w&1: a=a[:,:w-1]
    if h>1: a=(a[0::2]+a[1::2])/2
    if w>1: a=(a[:,0::2]+a[:,1::2])/2
    return a
FMT={'bc7srgb':99,'bc7':98,'bc5':83,'rgba8':28}
def write(path,layers,fmt,cover=None):
    """layers: float arrays 0..1, HxWx4 (colour linear for bc7srgb) or HxWx2/3 for bc5 (already 0..1). cover: keep this alpha coverage in the mips"""
    h,w=layers[0].shape[:2]; n=1
    while (max(h,w)>>n)>0: n+=1
    body=[]
    for a in layers:
        a=a.astype(np.float32); base=None
        if cover: base=(a[:,:,3]>cover).mean()
        m=a
        for k in range(n):
            q=m
            if cover and k:
                lo,hi=0.2,8.0
                for _ in range(14):
                    c=(lo+hi)/2
                    if (np.clip(m[:,:,3]*c,0,1)>cover).mean()<base: lo=c
                    else: hi=c
                q=m.copy(); q[:,:,3]=np.clip(m[:,:,3]*hi,0,1)
            if fmt=='bc7srgb': b=np.concatenate([l2s(q[:,:,:3]),np.clip(q[:,:,3:4],0,1)],2)*255; body.append(bc7(b))
            elif fmt=='bc7': body.append(bc7(np.clip(q,0,1)*255))
            elif fmt=='bc5': body.append(bc5(np.clip(q,0,1)*255))
            else: body.append((np.clip(q,0,1)*255+0.5).astype(np.uint8).tobytes())
            m=half(m)
    H=struct.pack('<7I44x',124,0x1|0x2|0x4|0x1000|0x20000,h,w,0,0,n)+struct.pack('<2I4s5I',32,4,b'DX10',0,0,0,0,0)+struct.pack('<5I',0x401008,0,0,0,0)
    with open(path,'wb') as f: f.write(b'DDS '+H+struct.pack('<5I',FMT[fmt],3,0,len(layers),0)); [f.write(b) for b in body]
    print(path.replace('\\','/').split('/')[-1],w,h,'layers',len(layers),'mips',n,'%.1f MB'%(sum(map(len,body))/1e6),flush=True)
