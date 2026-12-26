# Packs the NOVA car (3 detail levels, rigged parts) into one file the engine can put straight on the GPU.
# Car frame: x forward, y up, z right, metres. Run: blender -b --factory-startup -P bake_car.py -- <l0> <l1> <l2> <out>
import bpy, sys, struct, numpy as np
a=sys.argv[sys.argv.index("--")+1:]; out=a[3]
X0=-0.25
b2g=lambda x,y,z:np.array([x+X0,z,-y],np.float32)
W={"FL":b2g(1.8,.8,.36),"FR":b2g(1.8,-.8,.36),"RL":b2g(-1.8,.78,.36),"RR":b2g(-1.8,-.78,.36)}
K={"FL":b2g(1.8,.675,.19),"FR":b2g(1.8,-.675,.19)}
PIV={"drs":b2g(-2.839,0,1.018),"swheel":b2g(.66,0,.585),**{"spin_"+k:v for k,v in W.items()},**{"steer_"+k:v for k,v in K.items()}}
PARTS=["body","drs","swheel","hubs","steer_FL","steer_FR","spin_FL","spin_FR","spin_RL","spin_RR"]
ID={"F1_Livery":1,"F1_Paint":2,"F1_Accent":3,"F1_White":4,"F1_TyreStripe":5,"F1_BrakeDiscMat":6,"F1_RainLight":7,"DRV_Suit":8,"HLM_Livery":9,
    "F1_LED_Red":10,"F1_LED_Blue":10,"F1_LED_Green":10,"F1_Screen":10,"F1_Rubber":11,"F1_Carbon":12,"HLM_Visor":13,"F1_MirrorGlass":13}
FIX={"F1_Rim":(.55,.0),"F1_Titanium":(.38,1.0),"F1_Rubber":(.82,0.0)}
srgb=lambda c:np.where(c<=.0031308,c*12.92,1.055*np.power(np.maximum(c,0),1/2.4)-.055)
meshes=[]
for lod in range(3):
    bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=a[lod])
    parts={}
    for o in bpy.data.objects:
        if o.type!="MESH": continue
        n=o.name.split("_",1)[1].split(".")[0]
        p="body" if lod==2 or n=="tub" or (lod==1 and n=="swheel") else "hubs" if n.startswith("hub_") else n
        m=o.data; m.calc_loop_triangles(); nl=len(m.loops)
        co=np.empty(len(m.vertices)*3,np.float32); m.vertices.foreach_get("co",co); co=co.reshape(-1,3)
        M=np.array(o.matrix_world,np.float32); co=co@M[:3,:3].T+M[:3,3]
        vi=np.empty(nl,np.int32); m.loops.foreach_get("vertex_index",vi)
        nr=np.empty(nl*3,np.float32); m.corner_normals.foreach_get("vector",nr); nr=nr.reshape(-1,3)@np.linalg.inv(M[:3,:3])
        nr/=np.maximum(np.linalg.norm(nr,axis=1,keepdims=True),1e-6)
        uv=np.zeros((nl,2),np.float32)
        if m.uv_layers: t=np.empty(nl*2,np.float32); m.uv_layers[0].uv.foreach_get("vector",t); uv=t.reshape(-1,2).copy(); uv[:,1]=1-uv[:,1]
        tri=np.empty(len(m.loop_triangles)*3,np.int32); m.loop_triangles.foreach_get("loops",tri)
        tm=np.empty(len(m.loop_triangles),np.int32); m.loop_triangles.foreach_get("material_index",tm)
        pos=np.stack([co[:,0],co[:,2],-co[:,1]],1)[vi]; nor=np.stack([nr[:,0],nr[:,2],-nr[:,1]],1)
        if p in PIV: pos=pos-PIV[p]
        lm=np.repeat(tm,3)
        col=np.zeros((len(tri),4),np.uint8); mat=np.zeros((len(tri),4),np.uint8)
        for i,s in enumerate(o.material_slots):
            nm=s.material.name.split(".")[0].replace("LIVW_",""); b=next(x for x in s.material.node_tree.nodes if x.type=="BSDF_PRINCIPLED")
            c=np.array(b.inputs["Base Color"].default_value[:3]); r=b.inputs["Roughness"].default_value; me=b.inputs["Metallic"].default_value
            if nm in FIX: r,me=FIX[nm]
            q=lm==i; col[q]=[*(np.clip(srgb(c),0,1)*255).astype(np.uint8),255]; mat[q]=[ID.get(nm,0),int(r*255),int(me*255),0]
        v=np.zeros(len(tri),dtype=[("p","<f4",3),("n","i1",4),("u","<f2",2),("c","u1",4),("m","u1",4)])
        v["p"]=pos[tri]; v["n"][:,:3]=np.round(nor[tri]*127); v["u"]=uv[tri]; v["c"]=col; v["m"]=mat
        parts.setdefault(p,[]).append(v)
    for p,l in parts.items():
        v=np.concatenate(l); u,inv=np.unique(v.view("V28"),return_inverse=True)
        first=np.full(len(u),len(inv)); np.minimum.at(first,inv,np.arange(len(inv)))   # keep the source order: friendlier to the vertex cache
        order=np.argsort(first); rank=np.empty_like(order); rank[order]=np.arange(len(order))
        meshes.append((lod,PARTS.index(p),u[order],rank[inv.ravel()].astype(np.uint32)))
        print("PART",lod,p,"verts",len(u),"tris",len(inv)//3)
with open(out,"wb") as f:
    f.write(struct.pack("<4sI",b"PWM1",len(meshes)))
    for l,p,v,i in meshes: f.write(struct.pack("<4I",l,p,len(v),len(i)))
    for l,p,v,i in meshes: f.write(v.tobytes()); f.write(i.tobytes())
print("WROTE",out)
