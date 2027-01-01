# Buildings and stands: one texture array of colour, one of normal + roughness, 1024 px layers, BC7.
# usage: bake_struct.py <facade dir> <props tex dir> <own tex dir> <out dir>
import sys,os,numpy as np
from PIL import Image
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import bctex as B
fa,pt,ow,out=sys.argv[1:5]
def rd(p,m='RGB'):
    a=Image.open(p).convert(m)
    if a.size!=(1024,1024):
        if a.size[0]==2*a.size[1]: a=Image.fromarray(np.concatenate([np.asarray(a)]*2,0))
        a=a.resize((1024,1024),Image.LANCZOS)
    return np.asarray(a).astype(np.float32)/255
def ac(d,n,k):
    p='%s/%s/%s_1K-JPG_%s.jpg'%(d,n,n,k); return p if os.path.exists(p) else None
class Out:  # compress each layer as it comes, so only one is in memory
    def __init__(s,fmt,small): s.fmt=fmt; s.small=small; s.body=[]; s.n=0
    def append(s,a):
        m=a.astype(np.float32); m=B.half(m) if s.small else m; s.size=m.shape[0]; s.n+=1
        while True:
            q=np.concatenate([B.l2s(m[:,:,:3]),np.clip(m[:,:,3:4],0,1)],2) if s.fmt==99 else np.clip(m,0,1); s.body.append(B.bc7(q*255))
            if m.shape[0]==1: break
            m=B.half(m)
    def save(s,path):
        import struct; h=s.size; k=len(s.body)//s.n; H=struct.pack('<7I44x',124,0x1|0x2|0x4|0x1000|0x20000,h,h,0,0,k)+struct.pack('<2I4s5I',32,4,b'DX10',0,0,0,0,0)+struct.pack('<5I',0x401008,0,0,0,0)
        with open(path,'wb') as f: f.write(b'DDS '+H+struct.pack('<5I',s.fmt,3,0,s.n,0)); [f.write(b) for b in s.body]
        print(path,h,'layers',s.n,'mips',k,'%.1f MB'%(sum(map(len,s.body))/1e6),flush=True)
C=Out(99,False);N=Out(98,True)
def lum(c): return (c*np.array([.3,.59,.11],np.float32)).sum(2)
for d,n,gain in [(fa,'Facade001',1.5),(fa,'Facade006',1.0),(fa,'Facade018A',1.15),(pt,'Facade019A',1.3),(fa,'Facade020A',1.2),(ow,'Facade021A',1.35),(ow,'Facade022A',1.5),(ow,'Facade023A',1.8),(pt,'Facade024A',2.3),(pt,'Facade025A',2.2)]:
    c=B.s2l(rd(ac(d,n,'Color')))*gain; r=rd(ac(d,n,'Roughness'),'L'); nm=rd(ac(d,n,'NormalDX')); ao=ac(d,n,'AmbientOcclusion'); ao=rd(ao,'L') if ao else np.ones_like(r)
    g=np.clip((0.30-r)/0.12,0,1); print(n,'glass',g.mean().round(3),'wall',(lum(c)*(1-g)).sum()/max((1-g).sum(),1),'pane',(lum(c)*g).sum()/max(g.sum(),1))
    C.append(np.dstack([np.clip(c,0,1),g])); N.append(np.dstack([nm[:,:,0],nm[:,:,1],r,ao]))
# surfaces are stored around 0.40 so the vertex colour sets the real shade
def surf(col,nor,rou,ao,sat=1.0,con=1.0,chroma=1.0):
    c=B.s2l(rd(col)); m=c.reshape(-1,3).mean(0); c=c/m if sat==0 else c/lum(m[None,None]).item()
    if sat==0: l=lum(c)[:,:,None]; c=l*0.75+c*0.25
    c=1+(c-1)*con if sat==0 else c; c=lum(c)[:,:,None]*(1-chroma)+c*chroma; a=rd(ao,'L') if ao else np.ones((1024,1024),np.float32); n=rd(nor); r=rd(rou,'L')
    C.append(np.dstack([np.clip(c*0.40,0,1),np.ones_like(a)])); N.append(np.dstack([n[:,:,0],n[:,:,1],r,a]))
P=lambda d,n:('%s/%s/Diffuse.jpg'%(d,n),'%s/%s/nor_dx.jpg'%(d,n),'%s/%s/Rough.jpg'%(d,n),'%s/%s/AO.jpg'%(d,n))
A=lambda d,n:(ac(d,n,'Color'),ac(d,n,'NormalDX'),ac(d,n,'Roughness'),ac(d,n,'AmbientOcclusion'))
surf(*A(pt,'Concrete042A'),sat=0,con=0.9); surf(*P(ow,'white_plaster_02'),sat=0,con=0.38); surf(*P(pt,'box_profile_metal_sheet'),sat=0); surf(*P(pt,'corrugated_iron'),sat=0); surf(*P(pt,'painted_metal_shutter'),sat=0)
surf(*P(ow,'brick_wall_006'),chroma=0.62); surf(*P(ow,'sandstone_blocks_08')); surf(*P(ow,'clay_roof_tiles_02'),chroma=0.60); surf(*P(ow,'bitumen'),sat=0,con=0.5); surf(*P(ow,'roof_slates_03'))
C.save(out+'/struct_c.dds'); N.save(out+'/struct_n.dds')
