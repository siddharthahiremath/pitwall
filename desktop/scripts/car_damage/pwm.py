# Reads and writes car model files. Frame of the app: x forward, y up, z right.
import numpy as np, struct
VT=np.dtype([("p","<f4",3),("n","<u4"),("u","<f4",2),("c","u1",4),("m","u1",4)])
PARTS=["body","drs","swheel","hubs","steer_FL","steer_FR","spin_FL","spin_FR","spin_RL","spin_RR"]
def load(f):
    b=open(f,"rb").read(); assert b[:4]==b"PWM2"; n=struct.unpack("<I",b[4:8])[0]; h=np.frombuffer(b,"<u4",4*n,8).reshape(n,4); o=8+16*n; out={}
    for l,p,nv,ni in h: v=np.frombuffer(b,VT,nv,o); o+=nv*32; i=np.frombuffer(b,"<u4",ni,o); o+=ni*4; out[(int(l),PARTS[p])]=(v,i.reshape(-1,3).astype(np.int64))
    return out
def normals(v): n=v["n"]; q=np.stack([n&1023,n>>10&1023,n>>20&1023],1)/1023*2-1; return q/np.maximum(np.linalg.norm(q,axis=1,keepdims=True),1e-9)
def packn(N): q=np.round((np.clip(N,-1,1)*.5+.5)*1023).astype(np.uint32); return q[:,0]|q[:,1]<<10|q[:,2]<<20|np.uint32(3)<<30
