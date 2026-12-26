# scanned tree (Poly Haven, CC0) -> 8 views around it: colour, surface direction, sky visibility
import bpy,sys,math,mathutils,os
src,out,name=sys.argv[sys.argv.index('--')+1:][:3]; R=512
bpy.ops.wm.read_factory_settings(use_empty=True); bpy.ops.import_scene.gltf(filepath=src); sc=bpy.context.scene
# files hold several variants or levels of detail side by side: keep the tallest one only
objs=[o for o in sc.objects if o.type=='MESH']
def bb(os_):
    p=[o.matrix_world@mathutils.Vector(c) for o in os_ for c in o.bound_box]; return [min(q[i] for q in p) for i in range(3)],[max(q[i] for q in p) for i in range(3)]
for o in objs: print('OBJ',o.name,[round(v,2) for v in o.location],[round(v,2) for v in o.dimensions],len(o.data.polygons))
top=max(objs,key=lambda o:(round(o.dimensions.z,1),len(o.data.polygons))); lo,hi=bb([top]); cx,cy=(lo[0]+hi[0])/2,(lo[1]+hi[1])/2
keep=[o for o in objs if o is top or (lambda a,b: (a[0]+b[0])/2>lo[0] and (a[0]+b[0])/2<hi[0] and (a[1]+b[1])/2>lo[1] and (a[1]+b[1])/2<hi[1] and o.dimensions.z>0.3)(*bb([o]))]
for o in objs:
    if o not in keep: bpy.data.objects.remove(o)
lo,hi=bb(keep); rad=max(math.hypot(x-cx,y-cy) for x in (lo[0],hi[0]) for y in (lo[1],hi[1]))*0.86; S=max(2*rad,hi[2]-lo[2])*1.03; print('KEEP',[o.name for o in keep],'S',S,'H',hi[2]-lo[2])
cam=bpy.data.objects.new('c',bpy.data.cameras.new('c')); sc.collection.objects.link(cam); sc.camera=cam; cam.data.type='ORTHO'; cam.data.ortho_scale=S; cam.data.clip_end=1000
sc.render.engine='CYCLES'; sc.cycles.device='CPU'; sc.cycles.use_denoising=False; sc.cycles.transparent_max_bounces=32; sc.render.film_transparent=True; sc.render.resolution_x=sc.render.resolution_y=R; sc.view_settings.view_transform='Raw'; sc.render.image_settings.file_format='PNG'; sc.render.image_settings.color_mode='RGBA'; sc.render.image_settings.color_depth='8'; sc.render.filter_size=1.0
w=bpy.data.worlds.new('w'); sc.world=w; w.use_nodes=True; w.node_tree.nodes['Background'].inputs[0].default_value=(1,1,1,1)
def setmode(mode):
    for m in {s.material for o in keep for s in o.material_slots if s.material}:
        t=m.node_tree; p=next(n for n in t.nodes if n.type=='BSDF_PRINCIPLED'); o=next(n for n in t.nodes if n.type=='OUTPUT_MATERIAL')
        for n in [n for n in t.nodes if n.name.startswith('bk')]: t.nodes.remove(n)
        N=lambda ty: (lambda n:(setattr(n,'name','bk'),n)[1])(t.nodes.new(ty))
        mix=N('ShaderNodeMixShader'); tr=N('ShaderNodeBsdfTransparent'); al=p.inputs['Alpha']
        if al.links: t.links.new(al.links[0].from_socket,mix.inputs[0])
        else: mix.inputs[0].default_value=al.default_value
        if mode=='ao': sh=N('ShaderNodeBsdfDiffuse'); sh.inputs[0].default_value=(.35,.35,.35,1)
        else:
            sh=N('ShaderNodeEmission')
            if mode=='col':
                b=p.inputs['Base Color']; g=N('ShaderNodeGamma'); g.inputs[1].default_value=1/2.2
                if b.links: t.links.new(b.links[0].from_socket,g.inputs[0])
                else: g.inputs[0].default_value=b.default_value
                t.links.new(g.outputs[0],sh.inputs[0])
            else:
                ge=N('ShaderNodeNewGeometry'); v=N('ShaderNodeVectorMath'); v.operation='MULTIPLY_ADD'; v.inputs[1].default_value=(.5,.5,.5); v.inputs[2].default_value=(.5,.5,.5); t.links.new(ge.outputs['Normal'],v.inputs[0]); t.links.new(v.outputs[0],sh.inputs[0])
        t.links.new(tr.outputs[0],mix.inputs[1]); t.links.new(sh.outputs[0],mix.inputs[2]); t.links.new(mix.outputs[0],o.inputs['Surface'])
for mode,spp in (('col',24),('nrm',24),('ao',48)):
    setmode(mode); sc.cycles.samples=spp; sc.cycles.max_bounces=0 if mode!='ao' else 2
    for k in range(8):
        a=k/8*2*math.pi; d=mathutils.Vector((math.cos(a),math.sin(a),0)); c=mathutils.Vector((cx,cy,lo[2]+S/2)); cam.location=c+d*S*2; cam.rotation_euler=(-d).to_track_quat('-Z','Y').to_euler(); sc.render.filepath=f'{out}/{name}_{mode}_{k}.png'; bpy.ops.render.render(write_still=True)
open(f'{out}/{name}.txt','w').write(f'{S} {hi[2]-lo[2]}')
