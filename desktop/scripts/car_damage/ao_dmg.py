# blender -b --factory-startup -noaudio -t 2 -P ao_dmg.py -- <work> <car.pwm> [pieces and @levels, with commas] : how much open sky every corner of the broken parts sees, rays against the car as it looks then
import sys,os,numpy as np
from mathutils.bvhtree import BVHTree
from mathutils import Vector
sys.path.insert(0,os.path.dirname(os.path.abspath(__file__))); import pwm
a=sys.argv[sys.argv.index("--")+1:]; W,car=a[:2]; want=[x for x in a[2].split(",") if x[0]!="@"] if len(a)>2 else None; LV=[int(x[1]) for x in a[2].split(",") if x[0]=="@"] if len(a)>2 else []; LV=LV or [0,1,2]; m=pwm.load(car); rng=np.random.default_rng(3); NR=[20,16,12]
KP={"stl":(1.55,.19,-.675),"str":(1.55,.19,.675)}
G={"nose":0,"fwl":0,"fwr":0,"fsl":0,"fsr":0,"ffl":0,"ffr":0,"sl":0,"sr":0,"re":0,"rsl":0,"rsr":0,"hubl":0,"hubr":0,"core":0}
def group(n): return "nose" if n[:4]=="nose" else "re" if n[:2]=="re" else n.rstrip("0123")
FRONT={"nose":"nose2","fwl":None,"fwr":None,"fsl":"fsl1","fsr":"fsr1","ffl":"ffl1","ffr":"ffr1"}; REAR={"re":"re3"}
def around(n):
    g=group(n); c={k:k+"0" for k in G}
    if n in("nose2","fsl1","fsr1","ffl1","ffr1","stl1","str1"): c.update(FRONT)
    if n in("re3","rsl1","rsr1"): c.update(REAR)
    if n[:3] in("sl2","sr2"): c["ff"+n[1]]="ff"+n[1]+"1"
    if g in c: c[g]=n
    return [v for v in c.values() if v]
for l in LV:
    F=lambda n:f"{W}/p/{l}_{n}.npz"; names=sorted(x[2:-4] for x in os.listdir(W+"/p") if x[:2]==f"{l}_" and not x.endswith("0.npz")); v,t=m[(l,"body")]; hv,ht=m.get((l,"hubs"),(None,None))
    def geom(n):
        if not os.path.exists(F(n)): return None
        d=np.load(F(n))
        if "src" in d.files: q,w=(hv,ht) if n.startswith("hub") else (v,t); return q["p"][w[d["src"]]].astype(float)
        return d["P"].astype(float)+KP.get(n[:3],(0,0,0))
    for n in names:
        if want and n not in want: continue
        T=[q for q in(geom(x) for x in around(n)+([n] if n[:2]=="st" else [])) if q is not None]; V=np.concatenate(T).reshape(-1,3); bv=BVHTree.FromPolygons(V.tolist(),np.arange(len(V)).reshape(-1,3).tolist(),all_triangles=True)
        d=dict(np.load(F(n))); P=geom(n).reshape(-1,3); N=d["N"].reshape(-1,3).astype(float); q=np.concatenate([np.round(P/8e-4),np.round(N*4)],1).astype(np.int32); _,fi,inv=np.unique(q,axis=0,return_index=True,return_inverse=True); inv=inv.ravel(); R=np.empty(len(fi),np.float32); k=NR[l]; u=(np.arange(k)+.5)/k; ph=np.arange(k)*2.399963; ct=np.sqrt(1-u*.98); st=np.sqrt(1-ct*ct); L=np.stack([st*np.cos(ph),st*np.sin(ph),ct],1); rc=bv.ray_cast
        for j,i in enumerate(fi):
            nn=N[i]; p=P[i]+nn*.0022; e=np.cross(nn,(0,1,0) if abs(nn[1])<.9 else (1,0,0)); e/=np.linalg.norm(e)+1e-9; b=np.cross(nn,e); r=rng.random()*6.283; c,s=np.cos(r),np.sin(r); D=L[:,:1]*(e*c+b*s)+L[:,1:2]*(b*c-e*s)+L[:,2:]*nn; o=0.; pv=Vector(p)
            for w in D.tolist():
                h=rc(pv,Vector(w),1.1)
                if h[0] is not None: o+=1-.35*min(1,h[3]/1.1)
            R[j]=1-o/k
        d["A"]=R[inv].reshape(-1,3); np.savez(F(n),**d); print("AO",l,n,len(fi),round(float(R.mean()),3),flush=True)
