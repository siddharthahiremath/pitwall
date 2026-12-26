# p/*.npz -> car_dmg.pwm. Run: py -3.11 -I dmg_pack.py <work> <car.pwm> <out>
# "PWD2", u32 check number of the car.pwm it belongs to (stamp below), u32 pieces, u32 bytes of data, u32 0, u32 0; four 3 x 4 matrices for bent wheels (FL FR RL RR, car frame); pieces: u32 level, piece, own vertices 0/1, attached part, vertices (whole parts: first vertex in car.pwm), offset of the vertices, offset of the indices, indices; data of every piece on its own: vertices of 40 bytes (none for whole parts), then indices. The app loads a piece to the graphics card when a car first needs it.
# Whole parts use the vertices of car.pwm itself (own = 0). Vertex: float3 position, R10G10B10A2 normal, snorm16x2 uv, u8x4 colour, u8x4 material as in PWM2, u8x4 (near a tear, cracked, scraped, rubber or place across the edge), int16x3 position on the whole car (32767 = 4 m), int16 its normal (octahedron, 2 x 8 bits).
import sys,os; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
import numpy as np,struct,pwm
from dmg import PIECES,KP
def stamp(f): b=open(f,"rb").read(); w=np.frombuffer(b[:len(b)//8*8],"<u8"); s=int((w*(2*np.arange(len(w),dtype="u8")+1)).sum(dtype="u8")); return (s>>32^s)&0xffffffff   # number that belongs to exactly this car.pwm
W,car,out=sys.argv[1:4]; m=pwm.load(car); xf=np.load(W+"/xf.npz"); H=[]; DATA=bytearray()
DT=np.dtype([("p","<f4",3),("n","<u4"),("u","<i2",2),("c","u1",4),("m","u1",4),("d","u1",4),("r","<i2",4)]); base={}; o=0; tot={}
for k,(v,t) in m.items(): base[k]=o; o+=len(v)   # the app puts all parts of car.pwm into one buffer in the order of the file
for l in(0,1,2):
    for pi,n in enumerate(PIECES):
        att=4 if n[:3]=="stl" else 5 if n[:3]=="str" else 3 if n[:3]=="hub" else 0
        if not os.path.exists(f"{W}/p/{l}_{n}.npz"): continue
        d=np.load(f"{W}/p/{l}_{n}.npz")
        if "src" in d.files:
            p="hubs" if att==3 else "body"; i=m[(l,p)][1][d["src"]].ravel().astype("<u4"); H.append([l,pi,0,att,base[(l,p)],0,len(DATA),len(i)]); DATA+=i.tobytes(); continue
        g=lambda a:d[a]; P=g("P").reshape(-1,3); N=g("N").reshape(-1,3); O=g("O").reshape(-1,3); R=g("R").reshape(-1,3)-(KP.get(n[:3],(0,0,0))); C=g("C").reshape(-1,4); A=g("A").reshape(-1) if "A" in d.files else np.ones(len(P)); M=np.repeat(g("M"),3,0); D=g("D").reshape(-1,4); U=g("U").reshape(-1,2)
        same=np.linalg.norm(g("P").reshape(-1,3)-R,axis=1)<1e-6   # corners that did not move keep the light they had
        a=np.where(same&(M[:,0]<24),np.where(D[:,0]>.02,np.minimum(A,C[:,3]),C[:,3]),A)
        v=np.zeros(len(P),DT); v["p"]=np.where(same[:,None],P,np.round(P,5)); v["n"]=pwm.packn(N); assert abs(U).max()<=1,(n,U.min(),U.max()); v["u"]=np.round(U*32767); own=np.isin(M[:,0],(24,25,26,27,28,29)); c=np.clip(C[:,:3],0,1); new=np.all(U==0,axis=1)&(own|np.isin(M[:,0],(2,3,14,15,20)))&(C[:,3]>=.9999); v["c"][:,:3]=np.round(np.where(new[:,None],c**(1/2.2),c)*255); v["c"][:,3]=np.round(np.clip(a,0,1)*63)*255//63; v["m"]=M; v["d"]=np.round(np.clip(D,0,1)*63)*255//63; v["r"][:,:3]=np.round(np.clip(R/4,-1,1)*32767); o=O/np.maximum(np.abs(O).sum(1,keepdims=True),1e-9); q=np.where(o[:,2:3]<0,(1-np.abs(o[:,1::-1]))*np.where(o[:,:2]<0,-1,1),o[:,:2]); q=np.round(q*127).astype(int)+128; v["r"][:,3]=(q[:,0]+q[:,1]*256-32768).astype('<i2')
        u,inv=np.unique(v.view("V40"),return_inverse=True); inv=inv.ravel(); first=np.full(len(u),len(inv)); np.minimum.at(first,inv,np.arange(len(inv))); od=np.argsort(first); rank=np.empty_like(od); rank[od]=np.arange(len(od)); a0=len(DATA); DATA+=u[od].tobytes(); H.append([l,pi,1,att,len(u),a0,len(DATA),len(inv)]); DATA+=rank[inv].astype("<u4").tobytes(); tot[n]=tot.get(n,[])+["%dk %.1fMB"%(len(inv)//3000,(len(DATA)-a0)/1048576)]
with open(out,"wb") as f:
    f.write(struct.pack("<4s5I",b"PWD2",stamp(car),len(H),len(DATA),0,0))
    for k in("fl","fr","rl","rr"): f.write(np.concatenate([xf[k+"_R"],xf[k+"_t"][:,None]],1).astype("<f4").tobytes())
    for h in H: f.write(struct.pack("<8I",*h))
    f.write(DATA)
print("WROTE",out,"%.1f MB"%(os.path.getsize(out)/1048576),tot)
