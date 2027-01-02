# The driver as downloaded from Sketchfab (see CREDITS.md), made small: of its two figures the one with the helmet, without
# what nobody sees; 8 million triangles become 25 600 with their look baked into one set of textures. He gets a skeleton
# (src/car/driver.ts seats him with it) and hands that are closed around a steering wheel.
# pip install bpy scipy pillow && cd <empty folder> && python <repo>/tools/convert/driver.py VazhanGrid.glb
# leaves driver-raw.glb there, which tools/convert/driver.mjs packs.
import bpy
import bmesh
import math
import os
import re
import sys
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from PIL import Image
from scipy.spatial import cKDTree

# 1. the figure with the helmet, upright at the origin
bpy.ops.wm.read_factory_settings(use_empty=True)
bpy.ops.import_scene.gltf(filepath=sys.argv[1],import_shading='NORMALS')
def under(o,n):
  while o:
    if o.name==n:return True
    o=o.parent
  return False
SKIN=re.compile(r'skin|eye|teeth|tongue$|Tear|Groom|liner|Lining',re.I)
for o in list(bpy.data.objects):
  if o.type=='MESH' and (SKIN.search(o.name) or not under(o,'Zero | Race')):bpy.data.objects.remove(o)
R=bpy.data.objects['Zero | Race'];inv=R.matrix_world.inverted()
for o in [o for o in bpy.data.objects if o.type=='MESH']:
  m=inv@o.matrix_world;o.data=o.data.copy();o.parent=None;o.matrix_world=m
for o in [o for o in bpy.data.objects if o.type!='MESH']:bpy.data.objects.remove(o)
bpy.ops.wm.save_as_mainfile(filepath='s3.blend',compress=False)

# 2. the helmet as one skin: what is inside it goes
bpy.ops.wm.open_mainfile(filepath='s3.blend')
H=[o for o in bpy.data.objects if not re.match(r'Glove|Left GT|Right GT|Suit|Belt|Collar|Comfort|tongue',o.name)]
for o in H:o.data.transform(o.matrix_world);o.matrix_world.identity()
for o in bpy.data.objects:o.select_set(o in H)
bpy.context.view_layer.objects.active=H[0];bpy.ops.object.join();l=H[0];l.name='lo_helmet';l.data.materials.clear()
m=l.modifiers.new('r','REMESH');m.mode='VOXEL';m.voxel_size=.0024;bpy.ops.object.modifier_apply(modifier='r')
bm=bmesh.new();bm.from_mesh(l.data);bm.normal_update();tree=BVHTree.FromBMesh(bm)
lo=[min(v.co[i] for v in bm.verts) for i in range(3)];hi=[max(v.co[i] for v in bm.verts) for i in range(3)];c=Vector([(a+b)/2 for a,b in zip(lo,hi)])
kill=[]
for f in bm.faces:
  p=f.calc_center_median();d=(p-c).normalized()
  if f.normal.dot(d)<-.1 or tree.ray_cast(p+d*.004,d)[0] is not None:kill.append(f)
bmesh.ops.delete(bm,geom=kill,context='FACES')
seen=set();isl=[]
for f in bm.faces:
  if f in seen:continue
  st=[f];seen.add(f);i=[]
  while st:
    g=st.pop();i.append(g)
    for e in g.edges:
      for q in e.link_faces:
        if q not in seen:seen.add(q);st.append(q)
  isl.append(i)
bmesh.ops.delete(bm,geom=[f for i in isl if len(i)<400 for f in i],context='FACES')
bm.to_mesh(l.data);bm.free()
m=l.modifiers.new('d','DECIMATE');m.ratio=5600/len(l.data.polygons)/2;bpy.ops.object.modifier_apply(modifier='d')
m=l.modifiers.new('t','TRIANGULATE');bpy.ops.object.modifier_apply(modifier='t')
bpy.data.libraries.write('helmet.blend',{l},fake_user=True)

# 3. everything else: outer faces only, and a light copy of each part
bpy.ops.wm.open_mainfile(filepath='s3.blend')
INNER=re.compile(r'lining|fleece|cavity liner|Intake wall|Energy liner|Perforated|Pad piping|Tongue$|Rubber seal',re.I)
DROP=re.compile(r'Footbed|Under[AB]|Comfort liner|^tongue|HeelSeat',re.I)
G={'suit':[], 'gloveL':[], 'gloveR':[], 'bootL':[], 'bootR':[], 'helmet':[]}
for o in list(bpy.data.objects):
  if DROP.search(o.name):bpy.data.objects.remove(o);continue
  n=o.name
  k='gloveL' if n.startswith('Glove Left') else 'gloveR' if n.startswith('Glove Right') else 'bootL' if n.startswith('Left GT') else 'bootR' if n.startswith('Right GT') else 'suit' if re.match('Suit|Belt|Collar',n) else 'helmet'
  bad={i for i,m in enumerate(o.data.materials) if INNER.search(m.name)}
  if bad and len(bad)<len(o.data.materials):
    bm=bmesh.new();bm.from_mesh(o.data);bmesh.ops.delete(bm,geom=[f for f in bm.faces if f.material_index in bad],context='FACES');bm.to_mesh(o.data);bm.free()
  G[k].append(o)
sel=lambda parts:(bpy.ops.object.select_all(action='DESELECT'),[o.select_set(True) for o in parts],setattr(bpy.context.view_layer.objects,'active',parts[0]))
for k,parts in G.items():
  for o in parts:
    o.data.transform(o.matrix_world);o.matrix_world.identity()
  sel(parts);
  if len(parts)>1:bpy.ops.object.join()
  o=parts[0];o.name='hi_'+k
TARGET={'suit':11000,'gloveL':3200,'gloveR':3200,'bootL':1300,'bootR':1300,'helmet':5000}
for k,n in TARGET.items():
  h=bpy.data.objects['hi_'+k];l=h.copy();l.data=h.data.copy();l.name='lo_'+k;bpy.context.collection.objects.link(l)
  sel([l]);bpy.ops.object.mode_set(mode='EDIT');bpy.ops.mesh.select_all(action='SELECT');bpy.ops.mesh.remove_doubles(threshold=.0004 if k=='helmet' else .0001);bpy.ops.object.mode_set(mode='OBJECT')
  # loose crumbs
  bm=bmesh.new();bm.from_mesh(l.data);bm.faces.ensure_lookup_table();seen=set();kill=[]
  for f in bm.faces:
    if f.index in seen:continue
    st=[f];isl=[];seen.add(f.index)
    while st:
      g=st.pop();isl.append(g)
      for e in g.edges:
        for q in e.link_faces:
          if q.index not in seen:seen.add(q.index);st.append(q)
    a=sum(q.calc_area() for q in isl)
    if a<(.0006 if k=='helmet' else .0004 if 'boot' in k else .0002):kill+=isl
  bmesh.ops.delete(bm,geom=kill,context='FACES');bmesh.ops.triangulate(bm,faces=bm.faces);bm.to_mesh(l.data);bm.free();c=len(l.data.polygons)
  m=l.modifiers.new('d','DECIMATE');m.ratio=n/c;bpy.ops.object.modifier_apply(modifier='d')
bpy.data.objects.remove(bpy.data.objects['lo_helmet'])
with bpy.data.libraries.load('helmet.blend') as (a,b):b.objects=['lo_helmet']
bpy.context.collection.objects.link(b.objects[0])
for n in ('lo_bootR','lo_gloveR','hi_bootR','hi_gloveR'):bpy.data.objects.remove(bpy.data.objects[n])
bpy.ops.wm.save_as_mainfile(filepath='s5.blend',compress=False)

# 4. one unwrapping, and the look of the heavy parts baked onto the light ones
bpy.ops.wm.open_mainfile(filepath='s5.blend')
s=bpy.context.scene;s.render.engine='CYCLES';s.cycles.samples=1;s.cycles.use_denoising=False;s.render.threads_mode='FIXED';s.render.threads=3
K=['suit','gloveL','bootL','helmet'];lo={k:bpy.data.objects['lo_'+k] for k in K};hi={k:bpy.data.objects['hi_'+k] for k in K}
def sel(os_,act=None):
  bpy.ops.object.select_all(action='DESELECT');[o.select_set(True) for o in os_];bpy.context.view_layer.objects.active=act or os_[0]
# UVs: unwrap each, gloves and helmet get more of the picture
for k,o in lo.items():
  while o.data.uv_layers:o.data.uv_layers.remove(o.data.uv_layers[0])
  for c in list(o.data.color_attributes):o.data.color_attributes.remove(c)
  o.data.uv_layers.new(name='UV');sel([o]);bpy.ops.object.shade_smooth()
  bpy.ops.object.mode_set(mode='EDIT');bpy.ops.mesh.select_all(action='SELECT');bpy.ops.uv.smart_project(angle_limit=math.radians(66),island_margin=0);bpy.ops.object.mode_set(mode='OBJECT')
sel(list(lo.values()));bpy.ops.object.mode_set(mode='EDIT');bpy.ops.mesh.select_all(action='SELECT');bpy.ops.uv.select_all(action='SELECT');bpy.ops.uv.average_islands_scale();bpy.ops.object.mode_set(mode='OBJECT')
for k,f in {'gloveL':1.7,'helmet':1.25}.items():
  u=lo[k].data.uv_layers[0].data;a=np.empty(len(u)*2,np.float32);u.foreach_get('uv',a);u.foreach_set('uv',a*f)
sel(list(lo.values()));bpy.ops.object.mode_set(mode='EDIT');bpy.ops.mesh.select_all(action='SELECT');bpy.ops.uv.select_all(action='SELECT');bpy.ops.uv.pack_islands(rotate=True,scale=True,margin=.0025,margin_method='FRACTION');bpy.ops.object.mode_set(mode='OBJECT')
mat=bpy.data.materials.new('driver');nt=mat.node_tree;tex=nt.nodes.new('ShaderNodeTexImage');nt.nodes.active=tex
for o in lo.values():o.data.materials.clear();o.data.materials.append(mat)
img={n:bpy.data.images.new(n,2048,2048,alpha=False,float_buffer=False,is_data=n!='colour') for n in ['colour','normal','rough','metal']}
bpy.ops.wm.save_as_mainfile(filepath='s6.blend',compress=False)
def wire(sock):
  for m in bpy.data.materials:
    if m is mat or not m.node_tree:continue
    n=m.node_tree;b=next((x for x in n.nodes if x.type=='BSDF_PRINCIPLED'),None);out=next((x for x in n.nodes if x.type=='OUTPUT_MATERIAL'),None)
    if not b or not out:continue
    e=n.nodes.get('EM') or n.nodes.new('ShaderNodeEmission');e.name='EM';i=b.inputs[sock]
    for l in list(e.inputs['Color'].links):n.links.remove(l)
    if i.links:n.links.new(i.links[0].from_socket,e.inputs['Color'])
    else:
      v=i.default_value;e.inputs['Color'].default_value=tuple(v) if hasattr(v,'__len__') else (v,v,v,1)
    n.links.new(e.outputs[0],out.inputs['Surface'])
CAGE={'suit':(.012,.03),'gloveL':(.0035,.01),'gloveR':(.0035,.01),'bootL':(.006,.02),'bootR':(.006,.02),'helmet':(.008,.025)}
def bake(name,typ):
  tex.image=img[name]
  for k in K:
    for q in K:hi[q].hide_render=q!=k;lo[q].hide_render=q!=k
    sel([hi[k],lo[k]],lo[k]);e,r=CAGE[k]
    bpy.ops.object.bake(type=typ,use_selected_to_active=True,cage_extrusion=e,max_ray_distance=r,margin=5,use_clear=k=='suit',normal_space='TANGENT')
  img[name].filepath_raw=os.getcwd()+f'/b-{name}.png';img[name].file_format='PNG';img[name].save()
bake('normal','NORMAL')
for n,so in [('colour','Base Color'),('rough','Roughness'),('metal','Metallic')]:
  wire(so);bake(n,'EMIT')

# 5. hands around the rim, skeleton, weights, export
bpy.ops.wm.open_mainfile(filepath='s6.blend')
K=['suit','gloveL','gloveR','bootL','bootR','helmet']
for n in ('glove','boot'):
  o=bpy.data.objects[f'lo_{n}L'];r=o.copy();r.data=o.data.copy();r.name=f'lo_{n}R';bpy.context.collection.objects.link(r)
  for v in r.data.vertices:v.co.x*=-1
  r.data.flip_normals()
lo={k:bpy.data.objects['lo_'+k] for k in K}
for o in list(bpy.data.objects):
  if o.name.startswith('hi_'):bpy.data.objects.remove(o)
get=lambda o:(lambda a:(o.data.vertices.foreach_get('co',a),a.reshape(-1,3))[1])(np.empty(len(o.data.vertices)*3,np.float32)).astype(float)
def put(o,a):o.data.vertices.foreach_set('co',a.astype(np.float32).ravel());o.data.update()
unit=lambda v:np.array(v,float)/np.linalg.norm(v)
step=lambda a,b,x:(lambda t:t*t*(3-2*t))(np.clip((x-a)/(b-a),0,1))
def rot(pts,c,ax,ang):  # by a different angle for each point
  q=pts-c;cs=np.cos(ang)[:,None];sn=np.sin(ang)[:,None]
  return c+q*cs+np.cross(ax,q)*sn+ax*(q@ax)[:,None]*(1-cs)
F=unit([0,-.2,-.98]);I=np.array([-.23,-.97,0.]);I=unit(I-F*(I@F));P=np.cross(F,I)
J=[(np.array([.319,-.077,-.899]),45),(np.array([.307,-.088,-.940]),70),(np.array([.297,-.092,-.963]),42)]
ax=np.cross(F,P);ax=unit(ax)
def grip(o,side):
  a=get(o);a[:,0]*=side;r=a.copy()
  finger=np.maximum(step(.278,.290,r[:,0]),step(-.922,-.932,r[:,2]))
  keep=[j[0].copy() for j in J]+[np.array([.290,-.0935,-.981])]
  for n in (2,1,0):
    c,deg=J[n];d=(c-r)@-F  # >0 beyond the joint
    w=step(-.009,.009,d)*finger;a=rot(a,c,ax,np.radians(deg)*w)
    for m in range(n+1,4):keep[m]=rot(keep[m][None],c,ax,np.array([math.radians(deg)]))[0]
  # the circle through the joints is what the hand holds
  u=np.array([[(k-keep[0])@F,(k-keep[0])@P] for k in keep]);A=np.c_[2*u,np.ones(4)];s=np.linalg.lstsq(A,(u**2).sum(1),rcond=None)[0]
  R=math.sqrt(s[2]+s[0]**2+s[1]**2);G=keep[0]+F*s[0]+P*s[1]
  mid=(r[(r[:,2]<-.93)]@I);G=G+I*((mid.max()+mid.min())/2-G@I)
  a[:,0]*=side;put(o,a);G[0]*=side;return G
G={s:grip(lo['glove'+s],1 if s=='L' else -1) for s in 'LR'}
bpy.ops.object.select_all(action='DESELECT')
arm=bpy.data.armatures.new('rig');rig=bpy.data.objects.new('rig',arm);bpy.context.collection.objects.link(rig);bpy.context.view_layer.objects.active=rig;bpy.ops.object.mode_set(mode='EDIT')
def bone(n,a,b,par=None,z=None):
  e=arm.edit_bones.new(n);e.head=a;e.tail=b
  if par:e.parent=arm.edit_bones[par]
  if z is not None:e.align_roll(Vector(z))
back=(0,1,0)
bone('Hips',(0,.02,-.80),(0,.03,-.66),None,back);bone('Spine',(0,.03,-.66),(0,.04,-.44),'Hips',back);bone('Chest',(0,.04,-.44),(0,.05,-.17),'Spine',back);bone('Head',(0,.045,-.12),(0,.045,.1),'Chest',back)
for s,x in (('L',1),('R',-1)):
  v=lambda a,b,c:(a*x,b,c)
  bone('UpperArm'+s,v(.185,.05,-.245),v(.262,.055,-.52),'Chest',back);bone('ForeArm'+s,v(.262,.055,-.52),v(.32,-.052,-.785),'UpperArm'+s,back);bone('Hand'+s,v(.32,-.052,-.785),v(.319,-.077,-.899),'ForeArm'+s,back)
  g=G[s];i=I*[x,1,1];f=F*[x,1,1];bone('Grip'+s,tuple(g),tuple(g+i*.05),'Hand'+s,f)
  bone('Thigh'+s,v(.095,.02,-.77),v(.13,.005,-1.19),'Hips',back);bone('Shin'+s,v(.13,.005,-1.19),v(.15,.06,-1.68),'Thigh'+s,back);bone('Foot'+s,v(.15,.06,-1.68),v(.17,-.1,-1.75),'Shin'+s,(0,0,1))
bpy.ops.object.mode_set(mode='OBJECT')
def sel(os_,act):
  bpy.ops.object.select_all(action='DESELECT');[o.select_set(True) for o in os_];bpy.context.view_layer.objects.active=act
# the suit by heat; what it cannot reach by the nearest bone
skip=['Head','HandL','HandR','GripL','GripR','FootL','FootR']
for b in skip:arm.bones[b].use_deform=False
S=lo['suit'];sel([S,rig],rig);bpy.ops.object.parent_set(type='ARMATURE_AUTO')
names=[g.name for g in S.vertex_groups];W=np.zeros((len(S.data.vertices),len(names)))
for i,v in enumerate(S.data.vertices):
  for g in v.groups:W[i,g.group]=g.weight
a=get(S);bare=W.sum(1)<.05
W[bare]=W[~bare][cKDTree(a[~bare]).query(a[bare])[1]]
# smooth a little, over neighbours in space on the same mesh
ed=np.array([e.vertices[:] for e in S.data.edges])
for _ in range(4):
  N=W.copy();c=np.ones(len(W));np.add.at(N,ed[:,0],W[ed[:,1]]);np.add.at(N,ed[:,1],W[ed[:,0]]);np.add.at(c,ed[:,0],1);np.add.at(c,ed[:,1],1);W=N/c[:,None]
W/=W.sum(1)[:,None]
def groups(o,w):
  o.vertex_groups.clear()
  for n,c in w.items():
    g=o.vertex_groups.new(name=n)
    for i in np.where(c>.004)[0]:g.add([int(i)],float(c[i]),'REPLACE')
groups(S,{n:W[:,i] for i,n in enumerate(names)})
for s in 'LR':
  o=lo['glove'+s];groups(o,{'Hand'+s:np.ones(len(o.data.vertices))})
  o=lo['boot'+s];h=step(-1.66,-1.585,get(o)[:,2]);groups(o,{'Foot'+s:1-h,'Shin'+s:h})
groups(lo['helmet'],{'Head':np.ones(len(lo['helmet'].data.vertices))})
for b in skip:arm.bones[b].use_deform=True
body=[lo[k] for k in K[:-1]]
for o in body+[lo['helmet']]:
  for m in list(o.modifiers):o.modifiers.remove(m)
  o.parent=None
sel(body,S);bpy.ops.object.join();S.name='driver';lo['helmet'].name='helmet'
for o in (S,lo['helmet']):
  o.parent=rig;m=o.modifiers.new('a','ARMATURE');m.object=rig
# pictures
r=Image.open('b-rough.png').convert('L');me=Image.open('b-metal.png').convert('L');Image.merge('RGB',(Image.new('L',r.size,255),r,me)).save('b-orm.png')
mat=S.data.materials[0];nt=mat.node_tree
for n in list(nt.nodes):nt.nodes.remove(n)
b=nt.nodes.new('ShaderNodeBsdfPrincipled');out=nt.nodes.new('ShaderNodeOutputMaterial');nt.links.new(b.outputs[0],out.inputs[0])
def t(f,data):
  n=nt.nodes.new('ShaderNodeTexImage');n.image=bpy.data.images.load(os.getcwd()+'/'+f);
  if data:n.image.colorspace_settings.name='Non-Color'
  return n
nt.links.new(t('b-colour.png',0).outputs[0],b.inputs['Base Color']);sp=nt.nodes.new('ShaderNodeSeparateColor');nt.links.new(t('b-orm.png',1).outputs[0],sp.inputs[0]);nt.links.new(sp.outputs[1],b.inputs['Roughness']);nt.links.new(sp.outputs[2],b.inputs['Metallic'])
nm=nt.nodes.new('ShaderNodeNormalMap');nt.links.new(t('b-normal.png',1).outputs[0],nm.inputs['Color']);nt.links.new(nm.outputs[0],b.inputs['Normal'])
bpy.ops.wm.save_as_mainfile(filepath='s7.blend',compress=False)
bpy.ops.export_scene.gltf(filepath='driver-raw.glb',export_format='GLB',export_yup=True,export_skins=True,export_animations=False,export_tangents=False,export_image_format='AUTO')
