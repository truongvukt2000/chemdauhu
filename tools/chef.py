"""Sculpts, rigs, bakes and exports the chef. Everything is computed here; no outside assets.

  blender -b -P tools/chef.py -- --work DIR [--out public/chef.glb] [--blend art/Chef.blend] [--fast] [--fresh]

Slow steps (sculpt to low poly, cloth) are kept in DIR as .npz files; --fresh or deleting them redoes them.
--fast bakes small pictures with few samples.

Space: the chef's own, in units of 10 cm. Origin on the body axis at board height, +y up, +z towards
the player, so his right hand is at -x. Blender is z-up, so (x, y, z) here is (x, -z, y) there.
"""
import bpy, openvdb, json, math, os, struct, sys, tempfile
import numpy as np

ARGS = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
HERE = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def arg(name, default=None):
    return ARGS[ARGS.index(name) + 1] if name in ARGS else default


WORK = arg('--work', os.path.join(tempfile.gettempdir(), 'chef'))
OUT = arg('--out', os.path.join(HERE, 'public/chef.glb'))
os.makedirs(WORK, exist_ok=True)


def V(*a):
    return np.array(a, np.float32)


def unit(v):
    v = np.asarray(v, np.float64)
    return v / np.linalg.norm(v)


# ---------------------------------------------------------------- skeleton

UPPER, FORE = 2.85, 2.6
SHOULDER = np.array([-1.5, 3.74, -0.05])
UP_DIR = unit([-0.68, -0.70, 0.20])
FORE_DIR = unit([-0.50, -0.62, 0.60])
ELBOW = SHOULDER + UPPER * UP_DIR
WRIST = ELBOW + FORE * FORE_DIR
# The right hand's own axes: F along the forearm, T to the thumb side (where the blade goes), P out of
# the palm.
F = FORE_DIR
T = unit(np.array([0.10, 0.42, 0.90]) - np.dot([0.10, 0.42, 0.90], F) * F)
P = np.cross(T, F)
GRIP = WRIST + 0.72 * F + 0.20 * P
# A slim yanagiba. Its edge starts at NECK along the handle; WIDE is half its height at the heel.
HANDLE, NECK, BLADE, WIDE = 1.26, 0.64, 2.2, 0.14
HEEL = GRIP + NECK * T + WIDE * F
TIP = GRIP + (NECK + BLADE) * T - WIDE * F
EYE = np.array([-0.31, 5.52, 0.50])
EYE_R = 0.125


def mirror(p):
    return np.array([-p[0], p[1], p[2]])


def skeleton():
    j = {
        'Root': (None, [0, 0, 0]),
        'Hips': ('Root', [0, -0.6, 0]),
        'Spine': ('Hips', [0, 0.7, 0]),
        'Chest': ('Spine', [0, 2.2, 0]),
        'Neck': ('Chest', [0, 4.2, -0.1]),
        'Head': ('Neck', [0, 4.85, 0.05]),
    }
    for s, m in (('R', lambda p: np.asarray(p)), ('L', mirror)):
        j['Eye' + s] = ('Head', m(EYE))
        j['Clavicle' + s] = ('Chest', m(np.array([-0.32, 3.95, 0])))
        j['UpperArm' + s] = ('Clavicle' + s, m(SHOULDER))
        j['Sleeve' + s] = ('UpperArm' + s, m(SHOULDER + 2.05 * UP_DIR))
        j['ForeArm' + s] = ('UpperArm' + s, m(ELBOW))
        j['Hand' + s] = ('ForeArm' + s, m(WRIST))
        j['Knife' + s] = ('Hand' + s, m(GRIP))
        j['Heel' + s] = ('Knife' + s, m(HEEL))
        j['Tip' + s] = ('Knife' + s, m(TIP))
    return {k: (p, np.array(v, np.float64)) for k, (p, v) in j.items()}


BONES = skeleton()
BONE = {k: i for i, k in enumerate(BONES)}


def step(a, b, x):
    t = np.clip((x - a) / (b - a), 0, 1)
    return t * t * (3 - 2 * t)


def rig_weights(n, **parts):
    w = np.zeros((n, len(BONES)), np.float32)
    for k, v in parts.items():
        w[:, BONE[k]] = v
    return w


def flip_weights(w):
    out = w.copy()
    for k in BONE:
        if k.endswith('R') and k[:-1] + 'L' in BONE:
            out[:, BONE[k[:-1] + 'L']] = w[:, BONE[k]]
            out[:, BONE[k]] = w[:, BONE[k[:-1] + 'L']]
    return out


# ---------------------------------------------------------------- signed distance toolkit


def smin(a, b, k):
    h = np.maximum(k - np.abs(a - b), 0) / k
    return np.minimum(a, b) - h * h * k * 0.25


def smax(a, b, k):
    return -smin(-a, -b, k)


def length(v):
    return np.sqrt(np.einsum('ij,ij->i', v, v))


def ball(p, c, r):
    return length(p - V(*c)) - r


def ellipsoid(p, c, r):
    q = (p - V(*c)) / V(*r)
    k0 = length(q)
    k1 = length(q / V(*r))
    return k0 * (k0 - 1) / np.maximum(k1, 1e-6)


def cone(p, a, b, ra, rb):
    """A limb: a capsule whose radius runs from ra to rb."""
    a, b = V(*a), V(*b)
    d = b - a
    t = np.clip(((p - a) @ d) / float(d @ d), 0, 1)
    return length(p - a - t[:, None] * d) - (ra + (rb - ra) * t)


def surface(fn, lo, hi, h, adapt=0.0, margin=1.8):
    """Meshes fn(points) = 0. Only blocks near the surface are evaluated finely."""
    B = 8
    lo = np.asarray(lo, np.float64)
    n = np.ceil((np.asarray(hi) - lo) / (h * B)).astype(int)
    idx = np.stack(np.meshgrid(*[np.arange(k) for k in n], indexing='ij'), -1).reshape(-1, 3)
    mid = (lo + (idx * B + (B - 1) / 2) * h).astype(np.float32)
    d = np.concatenate([fn(mid[i:i + 200000]) for i in range(0, len(mid), 200000)])
    reach = h * B * 0.87 * margin
    grid = np.repeat(np.repeat(np.repeat(d.reshape(n).astype(np.float32), B, 0), B, 1), B, 2)
    near = idx[np.abs(d) < reach]
    cell = np.stack(np.meshgrid(*[np.arange(B)] * 3, indexing='ij'), -1).reshape(-1, 3)
    for i in range(0, len(near), 400):
        b = near[i:i + 400]
        ijk = (b[:, None] * B + cell[None]).reshape(-1, 3)
        v = fn((lo + ijk * h).astype(np.float32))
        grid[ijk[:, 0], ijk[:, 1], ijk[:, 2]] = v
    g = openvdb.FloatGrid(reach * 4)
    g.copyFromArray(grid)
    pts, tris, quads = g.convertToPolygons(0.0, adapt)
    pts = pts.astype(np.float64) * h + lo
    faces = [tuple(q) for q in quads] + [tuple(t) for t in tris]
    return pts, faces


# ---------------------------------------------------------------- parts

PARTS = []


def normals_of(v, tri):
    n = np.zeros_like(v)
    a, b, c = v[tri[:, 0]], v[tri[:, 1]], v[tri[:, 2]]
    f = np.cross(b - a, c - a)
    for i in range(3):
        np.add.at(n, tri[:, i], f)
    return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)


def part(name, material, v, tri, w, uv=None, n=None, morphs=None, bone=None):
    """One primitive of the export. `bone` makes it a rigid, unskinned child of that joint."""
    v, tri = np.asarray(v, np.float64), np.asarray(tri, np.int64)
    PARTS.append(dict(
        name=name, material=material, v=v, tri=tri, w=w, bone=bone, morphs=morphs or {},
        uv=np.zeros((len(v), 2)) if uv is None else uv, n=normals_of(v, tri) if n is None else n,
    ))
    return PARTS[-1]


def mirrored(p, name):
    q = dict(p)
    flip = np.array([-1, 1, 1])
    q.update(name=name, v=p['v'] * flip, n=p['n'] * flip, tri=p['tri'][:, ::-1],
             w=None if p['w'] is None else flip_weights(p['w']),
             bone=p['bone'] and p['bone'][:-1] + 'L',
             morphs={k: (d * flip, None if m is None else m * flip) for k, (d, m) in p['morphs'].items()})
    PARTS.append(q)
    return q


def triangles(faces):
    out = []
    for f in faces:
        for i in range(1, len(f) - 1):
            out.append((f[0], f[i], f[i + 1]))
    return np.array(out, np.int64)


def to_object(name, v, faces):
    me = bpy.data.meshes.new(name)
    b = np.stack([v[:, 0], -v[:, 2], v[:, 1]], 1)
    me.from_pydata(b.tolist(), [], [tuple(int(i) for i in f) for f in faces])
    me.update()
    ob = bpy.data.objects.new(name, me)
    bpy.context.scene.collection.objects.link(ob)
    return ob


def from_mesh(me):
    me.calc_loop_triangles()
    b = np.zeros(len(me.vertices) * 3, np.float32)
    me.vertices.foreach_get('co', b)
    b = b.reshape(-1, 3).astype(np.float64)
    t = np.zeros(len(me.loop_triangles) * 3, np.int32)
    me.loop_triangles.foreach_get('vertices', t)
    return np.stack([b[:, 0], b[:, 2], -b[:, 1]], 1), t.reshape(-1, 3)


def decimate(v, faces, target):
    ob = to_object('tmp', v, faces)
    tris = sum(len(f) - 2 for f in faces)
    m = ob.modifiers.new('d', 'DECIMATE')
    m.ratio = min(1.0, target / tris)
    ev = ob.evaluated_get(bpy.context.evaluated_depsgraph_get())
    out = from_mesh(ev.to_mesh())
    bpy.data.objects.remove(ob)
    return out


# ---------------------------------------------------------------- weights


def along(p, a, b):
    d = np.asarray(b) - np.asarray(a)
    return ((p - a) @ d) / (d @ d)


def arm_weights(v, sleeve=False):
    """Right arm, from the shoulder to the fist."""
    up = (v - SHOULDER) @ UP_DIR
    # The elbow bends about the line that halves the two bones.
    half = unit(UP_DIR + FORE_DIR)
    e = (v - ELBOW) @ half
    fore = step(-0.42, 0.42, e)
    hand = step(-0.22, 0.20, (v - WRIST) @ FORE_DIR)
    chest = 1 - step(-0.55, 0.75, up)
    if sleeve:
        fore = 0.4 * step(0.0, 1.1, e)
        hand = hand * 0
        swing = step(1.1, 2.1, up) * 0.75 * (1 - fore)
    clav = chest * 0.75
    w = rig_weights(len(v), ClavicleR=clav, Chest=chest - clav)
    rest = (1 - chest)
    w[:, BONE['ForeArmR']] = rest * fore * (1 - hand)
    w[:, BONE['HandR']] = rest * fore * hand
    upper = rest * (1 - fore)
    if sleeve:
        w[:, BONE['SleeveR']] = upper * swing
        upper = upper * (1 - swing)
    w[:, BONE['UpperArmR']] = upper
    return w


def head_weights(v):
    h = step(4.45, 5.0, v[:, 1] + 0.30 * np.clip(-v[:, 2], -0.5, 0.8))
    # The whole jaw turns with the head; only the skin under it gives way.
    h = np.maximum(h, step(-0.24, 0.02, v[:, 1] - JAW_Y(v[:, 2])) * step(-0.35, 0.10, v[:, 2]))
    n = step(3.75, 4.35, v[:, 1]) * (1 - h)
    return rig_weights(len(v), Head=h, Neck=n, Chest=1 - h - n)


def trunk_weights(v):
    chest = step(1.7, 2.7, v[:, 1])
    hips = 1 - step(-0.4, 0.7, v[:, 1])
    return rig_weights(len(v), Chest=chest, Hips=hips, Spine=1 - chest - hips)


# ---------------------------------------------------------------- GLB

# `tint` is the material's colour factor; pictures are stored relative to it.
MATERIALS = {
    'Skin': dict(map='face', tint=[0.72, 0.46, 0.36]),
    'Hair': dict(map='face', tint=[0.72, 0.46, 0.36]),
    'SkinArm': dict(map='arm', tint=[0.72, 0.46, 0.36], label='Skin'),
    'Cloth': dict(map='coat', tint=[0.58, 0.54, 0.56], double=True),
    'Apron': dict(map='coat', tint=[0.024, 0.031, 0.070], double=True),
    'Cap': dict(map='coat', tint=[0.58, 0.54, 0.56]),
    'Steel': dict(map='arm', tint=[0.86, 0.87, 0.89], metal=1.0),
    'Wood': dict(map='arm', tint=[0.64, 0.42, 0.24]),
    'Eye': dict(map='eye', plain=True, rough=0.14, glow=[0.095, 0.083, 0.062]),
    'Mouth': dict(rough=1.0, double=True),
    'Bump': dict(rough=0.40, glow=[0.070, 0.014, 0.004]),
}


class Glb:
    def __init__(self):
        self.bin = bytearray()
        self.views, self.access = [], []

    def view(self, data, target=None):
        while len(self.bin) % 4:
            self.bin.append(0)
        v = dict(buffer=0, byteOffset=len(self.bin), byteLength=len(data))
        if target:
            v['target'] = target
        self.bin += data
        self.views.append(v)
        return len(self.views) - 1

    def accessor(self, a, kind, norm=False, target=None, bounds=False):
        """Numbers of 1 or 2 bytes are padded so every row starts on 4 bytes, as glTF demands."""
        code = {'float32': 5126, 'uint16': 5123, 'int16': 5122, 'uint8': 5121, 'int8': 5120, 'uint32': 5125}[a.dtype.name]
        count = len(a)
        width = a.dtype.itemsize * (a.shape[1] if a.ndim > 1 else 1)
        pad = (-width) % 4 if kind != 'SCALAR' else 0
        raw = a
        if pad:
            raw = np.zeros((count, (width + pad) // a.dtype.itemsize), a.dtype)
            raw[:, :a.shape[1]] = a
        i = self.view(np.ascontiguousarray(raw).tobytes(), target)
        if pad:
            self.views[i]['byteStride'] = width + pad
        acc = dict(bufferView=i, componentType=code, count=count, type=kind)
        if norm:
            acc['normalized'] = True
        if bounds:
            acc['min'], acc['max'] = [float(x) for x in a.min(0)], [float(x) for x in a.max(0)]
        self.access.append(acc)
        return len(self.access) - 1

    def sparse(self, delta, norm8=False):
        """Morph deltas touch few vertices, so only those are written."""
        live = np.nonzero(np.abs(delta).max(1) > (0.004 if norm8 else 1e-4))[0]
        if not len(live):
            live = np.array([0])
        vals = delta[live].astype(np.float32)
        full = np.zeros_like(delta, np.float32)
        full[live] = vals
        idx = self.view(live.astype(np.uint16).tobytes())
        if norm8:
            q = np.zeros((len(live), 3), np.int8)
            q[:] = np.clip(np.round(vals * 127), -127, 127)
            val = self.view(q.tobytes())
            code = 5120
        else:
            val = self.view(vals.tobytes())
            code = 5126
        acc = dict(componentType=code, count=len(delta), type='VEC3', sparse=dict(
            count=len(live), indices=dict(bufferView=idx, componentType=5123), values=dict(bufferView=val)))
        if norm8:
            acc['normalized'] = True
        else:
            acc['min'], acc['max'] = [float(x) for x in full.min(0)], [float(x) for x in full.max(0)]
        self.access.append(acc)
        return len(self.access) - 1


def top4(w):
    order = np.argsort(-w, 1)[:, :4]
    val = np.take_along_axis(w, order, 1)
    val = val / np.maximum(val.sum(1, keepdims=True), 1e-9)
    q = np.round(val * 255).astype(int)
    q[:, 0] += 255 - q.sum(1)
    order[q == 0] = 0
    return order.astype(np.uint8), q.astype(np.uint8)


def export(path, groups, images=None):
    """groups: {node name: [part, ...]}; parts sharing a node become one mesh with several materials."""
    g = Glb()
    names = list(BONES)
    nodes = [dict(name=k) for k in names]
    for k, (parent, at) in BONES.items():
        off = at - (BONES[parent][1] if parent else 0)
        nodes[BONE[k]]['translation'] = [round(float(x), 6) for x in off]
        if parent:
            nodes[BONE[parent]].setdefault('children', []).append(BONE[k])
    texs, imgs, mats, mat_id = [], [], [], {}
    for name, file in (images or {}).items():
        imgs.append(dict(name=name, mimeType='image/webp', bufferView=g.view(open(file, 'rb').read())))
        texs.append(dict(sampler=0, extensions=dict(EXT_texture_webp=dict(source=len(imgs) - 1))))
    tex = {k: i for i, k in enumerate(images or {})}
    used = {p['material'] for ps in groups.values() for p in ps}
    for name, m in MATERIALS.items():
        if name not in used:
            continue
        pbr = dict(roughnessFactor=m.get('rough', 1.0), metallicFactor=m.get('metal', 0.0), baseColorFactor=[*m.get('tint', [1, 1, 1]), 1])
        out = dict(name=m.get('label', name), pbrMetallicRoughness=pbr)
        if 'map' in m:
            pbr['baseColorTexture'] = dict(index=tex[m['map']])
        if 'map' in m and not m.get('plain'):
            pbr['metallicRoughnessTexture'] = dict(index=tex[m['map'] + '_orm'])
            out['occlusionTexture'] = dict(index=tex[m['map'] + '_orm'])
            out['normalTexture'] = dict(index=tex[m['map'] + '_n'])
        if m.get('double'):
            out['doubleSided'] = True
        if 'glow' in m:
            out['emissiveFactor'] = m['glow']
            if 'map' in m:
                out['emissiveTexture'] = dict(index=tex[m['map']])
        mat_id[name] = len(mats)
        mats.append(out)
    inv = np.zeros((len(names), 16), np.float32)
    for k, (_, at) in BONES.items():
        m = np.eye(4)
        m[3, :3] = -at
        inv[BONE[k]] = m.reshape(-1)
    skin = dict(joints=list(range(len(names))), skeleton=0, inverseBindMatrices=g.accessor(inv, 'MAT4'))
    meshes, top = [], [0]
    total = 0
    for node, parts in groups.items():
        prims = []
        targets = list(parts[0]['morphs'])
        bone = parts[0]['bone']
        # `holder` (name, place) is an empty node under the bone that carries several rigid pieces.
        holder = parts[0].get('holder')
        under, origin = (BONE[bone], BONES[bone][1]) if bone else (None, 0)
        if holder:
            at = next((i for i, n in enumerate(nodes) if n['name'] == holder[0]), None)
            if at is None:
                at = len(nodes)
                nodes.append(dict(name=holder[0], translation=[round(float(x), 6) for x in holder[1] - origin]))
                nodes[under].setdefault('children', []).append(at)
            under, origin = at, holder[1]
        base = parts[0].get('pivot', origin)
        for p in parts:
            v = (p['v'] - base).astype(np.float32)
            n = np.clip(np.round(p['n'] * 127), -127, 127).astype(np.int8)
            uv = np.clip(np.round(p['uv'] * 65535), 0, 65535).astype(np.uint16)
            at = dict(POSITION=g.accessor(v, 'VEC3', target=34962, bounds=True),
                      NORMAL=g.accessor(n, 'VEC3', True, 34962),
                      TEXCOORD_0=g.accessor(uv, 'VEC2', True, 34962))
            if 'color' in p:
                at['COLOR_0'] = g.accessor(np.clip(np.round(p['color'] * 65535), 0, 65535).astype(np.uint16), 'VEC3', True, 34962)
            if not bone:
                jo, we = top4(p['w'])
                at['JOINTS_0'] = g.accessor(jo, 'VEC4', target=34962)
                at['WEIGHTS_0'] = g.accessor(we, 'VEC4', True, 34962)
            idx = p['tri'].reshape(-1).astype(np.uint16 if len(v) < 65536 else np.uint32)
            prim = dict(attributes=at, indices=g.accessor(idx, 'SCALAR', target=34963), material=mat_id[p['material']])
            if targets:
                prim['targets'] = [dict(POSITION=g.sparse(p['morphs'][k][0]), NORMAL=g.sparse(p['morphs'][k][1], True)) for k in targets]
            total += len(p['tri'])
            prims.append(prim)
        mesh = dict(name=node, primitives=prims)
        if targets:
            mesh['weights'] = [0] * len(targets)
            mesh['extras'] = dict(targetNames=targets)
        meshes.append(mesh)
        out = dict(name=node, mesh=len(meshes) - 1)
        if bone:
            out['translation'] = [round(float(x), 6) for x in base - origin]
            nodes[under].setdefault('children', []).append(len(nodes))
        else:
            out['skin'] = 0
            top.append(len(nodes))
        nodes.append(out)
    doc = dict(asset=dict(version='2.0', generator='tools/chef.py'), scene=0,
               scenes=[dict(nodes=[len(nodes)])], nodes=nodes + [dict(name='Chef', children=top)],
               meshes=meshes, materials=mats, skins=[skin], accessors=g.access, bufferViews=g.views,
               extensionsUsed=['KHR_mesh_quantization'], extensionsRequired=['KHR_mesh_quantization'])
    if imgs:
        doc.update(images=imgs, textures=texs, samplers=[dict(magFilter=9729, minFilter=9987, wrapS=10497, wrapT=10497)])
        doc['extensionsUsed'].append('EXT_texture_webp')
        doc['extensionsRequired'].append('EXT_texture_webp')
    while len(g.bin) % 4:
        g.bin.append(0)
    doc['buffers'] = [dict(byteLength=len(g.bin))]
    js = json.dumps(doc, separators=(',', ':')).encode()
    js += b' ' * (-len(js) % 4)
    blob = struct.pack('<III', 0x46546C67, 2, 12 + 8 + len(js) + 8 + len(g.bin))
    blob += struct.pack('<II', len(js), 0x4E4F534A) + js + struct.pack('<II', len(g.bin), 0x004E4942) + bytes(g.bin)
    tmp = path + '.tmp'
    with open(tmp, 'wb') as f:
        f.write(blob)
    os.replace(tmp, path)
    print(f'exported {path}: {len(blob) / 1e6:.2f} MB, {total} triangles')


def join(*ps):
    out = dict(ps[0])
    off = np.cumsum([0] + [len(p['v']) for p in ps])
    for k in ('v', 'n', 'uv', 'w'):
        out[k] = np.concatenate([p[k] for p in ps])
    out['tri'] = np.concatenate([p['tri'] + o for p, o in zip(ps, off)])
    return out


BUMP_AT = np.array([-0.07, 5.82, 0.64])
# Three balls, each smaller one sitting on the last, further up and out.
BUMP = [((0.0, 0.0, 0.14), (0.440, 0.450, 0.380)), ((-0.020, 0.165, 0.265), (0.350, 0.335, 0.320)), ((-0.050, 0.335, 0.415), (0.225, 0.215, 0.215))]


def bump_ball(k):
    """One ball of the bump as (origin, points, normals, triangles, colours). The origin is where it sits:
    on the forehead or on the ball below, so that it can grow out of there on its own."""
    c, r = (np.array(q) for q in BUMP[k])
    origin = BUMP_AT.copy()
    out = np.array([0.0, 0, 1])
    if k:
        below, size = (np.array(q) for q in BUMP[k - 1])
        out = unit(c - below)
        origin = BUMP_AT + below + 0.93 * out / np.linalg.norm(out / size)
    side = unit(np.cross([0, 1, 0], out))
    frame = np.stack([side, np.cross(out, side), out])
    # Rings from the top down to where the ball has vanished in whatever carries it.
    n, rings = (40, 12) if k == 0 else (36, 14)
    a = np.linspace(0, 1.95 if k == 0 else 2.15, rings + 1)[1:]
    b = np.arange(n) / n * 2 * np.pi
    d = np.stack([np.outer(np.sin(a), np.cos(b)), np.outer(np.sin(a), np.sin(b)), np.outer(np.cos(a), np.ones(n))], -1).reshape(-1, 3)
    d = np.concatenate([[[0, 0, 1]], d]) @ frame
    v = BUMP_AT + c + d * r
    nrm = d / r
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True)
    f = [(0, 1 + j, 1 + (j + 1) % n) for j in range(n)]
    for i in range(rings - 1):
        m = 1 + i * n
        f += [(m + j, m + n + j, m + n + (j + 1) % n, m + (j + 1) % n) for j in range(n)]
    col = np.tile([0.66, 0.092, 0.042], (len(v), 1))
    if k:
        # Deep red where it meets the ball below.
        gap = ellipsoid((v - BUMP_AT).astype(np.float32), *BUMP[k - 1])
        crease = np.exp(-(np.maximum(gap, 0) / 0.045) ** 2)[:, None]
        col = col * (1 - crease) + np.array([0.50, 0.050, 0.016]) * crease
    return origin, v, nrm, triangles(f), col


# ---------------------------------------------------------------- head


def curve(*knots):
    """A smooth line through (key, value) knots, as a function of arrays."""
    k = np.array(sorted(knots), np.float64)
    x, y = k[:, 0], k[:, 1]
    s = np.diff(y) / np.diff(x)
    m = np.concatenate([[s[0]], (s[1:] + s[:-1]) / 2, [s[-1]]])
    flat = np.concatenate([[False], s[1:] * s[:-1] <= 0, [False]])
    m[flat] = 0
    xs = np.linspace(x[0], x[-1], 600)
    i = np.clip(np.searchsorted(x, xs) - 1, 0, len(s) - 1)
    h = x[i + 1] - x[i]
    t = (xs - x[i]) / h
    ys = ((2 * t ** 3 - 3 * t ** 2 + 1) * y[i] + (t ** 3 - 2 * t ** 2 + t) * h * m[i]
          + (-2 * t ** 3 + 3 * t ** 2) * y[i + 1] + (t ** 3 - t ** 2) * h * m[i + 1])
    xs, ys = xs.astype(np.float32), ys.astype(np.float32)
    return lambda q: np.interp(q, xs, ys).astype(np.float32)


# Half width, front and back of the head without nose, ears and lips.
HEAD_W = curve((4.50, 0.32), (4.60, 0.370), (4.72, 0.42), (4.85, 0.47), (5.0, 0.51), (5.18, 0.56), (5.38, 0.615),
               (5.55, 0.655), (5.75, 0.665), (6.0, 0.665), (6.3, 0.62), (6.6, 0.45), (6.8, 0.15))
HEAD_F = curve((4.50, 0.58), (4.60, 0.665), (4.70, 0.70), (4.82, 0.695), (4.95, 0.72), (5.10, 0.72), (5.25, 0.70),
               (5.45, 0.675), (5.58, 0.67), (5.72, 0.69), (5.88, 0.695), (6.05, 0.675), (6.3, 0.55), (6.6, 0.28), (6.8, 0.0))
HEAD_B = curve((4.5, -0.40), (4.9, -0.50), (5.2, -0.60), (5.5, -0.675), (5.8, -0.70), (6.1, -0.67), (6.4, -0.55), (6.7, -0.3), (6.8, -0.15))
HEAD_N = curve((4.5, 2.1), (4.7, 2.2), (4.95, 2.3), (5.3, 2.35), (5.6, 2.5), (5.9, 2.5), (6.4, 2.3), (6.8, 2.0))
JAW_Y = curve((-0.9, 5.20), (-0.35, 5.0), (-0.05, 4.82), (0.25, 4.67), (0.50, 4.595), (0.72, 4.565), (0.9, 4.58))
MOUTH_Y = 4.935
SLIT = 0.008


def mouth_line(x):
    """Where the lips meet: almost level, with the corners drawn up a little."""
    x = np.abs(x)
    return MOUTH_Y + 0.004 * np.cos(np.minimum(x / 0.08, 3.14)) + 0.032 * np.minimum(x / 0.235, 1.25) ** 2


# The lids are drawn 0.15 wide to each side of the eye's middle and squeezed by this much.
SQUINT = 1.38


def brow_line(x):
    """How far along the brow a point is, from 0 at the nose to 1 at the temple, and the brow's height there."""
    t = (np.abs(x) - 0.100) / 0.42
    k = np.clip(t, 0, 1)
    return t, 5.690 + 0.145 * k ** 0.85 - 0.030 * k ** 3


def loft(p):
    x, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]
    w, f, b, n = HEAD_W(y), HEAD_F(y), HEAD_B(y), HEAD_N(y)
    c = np.float32(-0.02)
    dz = z - c
    deep = np.where(dz > 0, f - c, c - b)
    n = np.where(dz > 0, n, 2.15)
    rho = ((x / w) ** n + (np.abs(dz) / deep) ** n) ** (1 / n)
    r = np.sqrt(x * x + dz * dz)
    d = np.where(rho > 1e-3, r * (1 - 1 / np.maximum(rho, 1e-3)), -0.5)
    return np.maximum(d, -0.5)


def path(p, pts, radii, n=5):
    """A smoothly bent limb through several points."""
    k = np.concatenate([np.array(pts, np.float64), np.array(radii, np.float64)[:, None]], 1)
    if len(k) > 2:
        e = np.concatenate([[2 * k[0] - k[1]], k, [2 * k[-1] - k[-2]]])
        t = np.linspace(0, 1, n, endpoint=False)[:, None]
        k = np.concatenate([0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3)
                            for a, b, c, d in zip(e, e[1:], e[2:], e[3:])] + [k[-1:]])
    d = None
    for a, b in zip(k, k[1:]):
        q = cone(p, a[:3], b[:3], a[3], b[3])
        d = q if d is None else np.minimum(d, q)
    return d


def lid_lines(u, wide=0.0):
    """Upper and lower lid edge over u, from the inner corner (-0.15) to the outer one (0.15)."""
    t = np.clip((u + 0.15) / 0.30, 0, 1)
    base = -0.020 + 0.050 * t
    arch = np.sin(np.pi * t ** 0.85)
    up = base + 0.038 * np.maximum(arch, 0) ** 0.75 * (1 + wide)
    low = base - 0.046 * np.maximum(np.sin(np.pi * t ** 1.15), 0) ** 0.8 * (1 + 0.5 * wide)
    return up, low


EAR = 0.86


def ear_frame(p):
    """Coordinates of the right ear: forward, up, away from the head."""
    a = unit([-0.80, 0.10, 0.60])
    b = unit(np.array([0.06, 1, -0.16]) - np.dot([0.06, 1, -0.16], a) * a)
    c = np.cross(a, b)
    if c[0] > 0:
        c = -c
    return (p - V(-0.675, 5.515, -0.14)) @ np.stack([a, b, c]).T.astype(np.float32)


def ear(p):
    """A simple right ear: one thick rim around a hollow, and a lobe."""
    q = ear_frame(p) / EAR
    d = smin(ellipsoid(q, (-0.02, 0.03, 0.005), (0.125, 0.215, 0.030)), ellipsoid(q, (0.025, -0.185, 0.014), (0.066, 0.078, 0.030)), 0.06)
    rim = path(q, [(0.085, 0.07, 0.02), (0.075, 0.175, 0.045), (0.00, 0.235, 0.060), (-0.085, 0.200, 0.068),
                   (-0.130, 0.10, 0.068), (-0.125, -0.02, 0.058), (-0.085, -0.115, 0.046), (-0.02, -0.18, 0.030)],
               [0.026, 0.036, 0.040, 0.041, 0.041, 0.040, 0.036, 0.030])
    d = smin(d, rim, 0.035)
    d = smax(d, -ellipsoid(q, (0.000, 0.025, 0.072), (0.088, 0.130, 0.062)), 0.035)
    return EAR * smin(d, ellipsoid(q, (0.080, -0.035, 0.022), (0.028, 0.050, 0.028)), 0.025)


def ear_hollow(p):
    """1 inside the hollow of either ear."""
    q = p.astype(np.float32).copy()
    q[:, 0] = -np.abs(q[:, 0])
    q = ear_frame(q) / EAR
    return step(1.0, 0.80, length((q[:, :2] - V(0.030, 0.020)) / V(0.120, 0.165))) * step(0.078, 0.056, q[:, 2]) * (q[:, 2] > -0.03)


def head_sdf(p, slit=True):
    """The whole head, neck and the chest that shows in the collar. Without `slit` the lips stay sealed."""
    s = p.copy()
    s[:, 0] = -np.abs(p[:, 0])
    x, y, z = -s[:, 0], s[:, 1], s[:, 2]
    d = loft(s)
    # Cheekbones, with the hollow under them, and the chewing muscle down to the jaw's angle.
    d = smin(d, path(s, [(-0.30, 5.345, 0.540), (-0.46, 5.38, 0.38), (-0.565, 5.42, 0.12), (-0.60, 5.47, -0.10)], [0.075, 0.070, 0.055, 0.05]), 0.18)
    d = smin(d, path(s, [(-0.505, 5.32, 0.12), (-0.445, 4.98, 0.02)], [0.055, 0.065]), 0.15)
    d = smax(d, -ellipsoid(s, (-0.735, 5.15, 0.53), (0.125, 0.20, 0.21)), 0.28)
    d = smin(d, ellipsoid(s, (-0.455, 5.23, 0.20), (0.125, 0.22, 0.27)), 0.16)
    # Under the jaw.
    d = smax(d, (JAW_Y(z) - y) * 0.88, 0.10)
    d = smin(d, path(s, [(-0.455, 4.925, 0.02), (-0.310, 4.725, 0.36), (-0.125, 4.650, 0.575)], [0.050, 0.058, 0.070]), 0.20)
    d = smin(d, ellipsoid(s, (-0.322, 4.865, 0.37), (0.115, 0.15, 0.15)), 0.22)
    d = smin(d, ellipsoid(s, (0, 4.675, 0.600), (0.17, 0.095, 0.10)), 0.18)
    # Temples go in a little behind the edge of the brow.
    d = smax(d, -ellipsoid(s, (-0.775, 5.72, 0.38), (0.13, 0.26, 0.24)), 0.24)
    # Eye sockets, then the brow's shelf over them.
    d = smax(d, -ellipsoid(s, (-0.295, 5.535, 0.715), (0.165, 0.100, 0.115)), 0.12)
    d = smax(d, -ellipsoid(s, (-0.130, 5.55, 0.735), (0.055, 0.08, 0.06)), 0.08)
    d = smin(d, path(s, [(-0.10, 5.690, 0.640), (-0.27, 5.735, 0.610), (-0.43, 5.745, 0.495), (-0.50, 5.74, 0.36)], [0.050, 0.055, 0.045, 0.030]), 0.16)
    # Nose: bone, side walls, tip, wings.
    nose = path(s, [(0, 5.62, 0.625), (0, 5.46, 0.690), (0, 5.27, 0.780)], [0.060, 0.064, 0.072])
    nose = smin(nose, path(s, [(-0.040, 5.58, 0.570), (-0.072, 5.26, 0.690)], [0.072, 0.088]), 0.08)
    nose = smin(nose, ellipsoid(s, (0, 5.238, 0.795), (0.074, 0.062, 0.066)), 0.07)
    wing = ellipsoid(s, (-0.100, 5.212, 0.705), (0.050, 0.049, 0.082))
    nose = smin(nose, wing, 0.060)
    nose = smin(nose, ellipsoid(s, (0, 5.168, 0.750), (0.030, 0.026, 0.070)), 0.05)
    d = smin(d, nose, 0.055)
    # Crease behind the wing and the fold from nose to mouth.
    d = d + 0.008 * np.exp(-(length(s - V(-0.172, 5.235, 0.665)) / 0.04) ** 2)
    fold = path(s, [(-0.175, 5.20, 0.68), (-0.255, 5.06, 0.66), (-0.315, 4.93, 0.60)], [0.0, 0.0, 0.0])
    d = d + 0.003 * np.exp(-(fold / 0.060) ** 2)
    d = smin(d, ellipsoid(s, (-0.27, 5.12, 0.50), (0.12, 0.17, 0.10)), 0.20)
    # Muzzle, philtrum, lips.
    d = smin(d, ellipsoid(s, (0, 4.91, 0.560), (0.29, 0.200, 0.165)), 0.24)
    d = smax(d, -ellipsoid(s, (-0.060, 5.145, 0.765), (0.032, 0.026, 0.040)), 0.030)
    d = d + 0.010 * np.exp(-(x / 0.022) ** 2) * np.exp(-((y - 5.075) / 0.045) ** 2) * (z > 0.5)
    up = path(s, [(0, 4.972, 0.726), (-0.055, 4.982, 0.720), (-0.15, 4.978, 0.679), (-0.235, 4.976, 0.602)], [0.031, 0.031, 0.025, 0.013])
    low = path(s, [(0, 4.893, 0.711), (-0.10, 4.902, 0.693), (-0.18, 4.931, 0.648), (-0.235, 4.965, 0.597)], [0.039, 0.038, 0.028, 0.011])
    d = smin(d, up, 0.030)
    d = smin(d, low, 0.034)
    d = d + 0.005 * np.exp(-((y - 4.810) / 0.040) ** 2) * np.exp(-(x / 0.17) ** 2) * (z > 0.5)
    d = d + 0.003 * np.exp(-(length(s - V(-0.265, 4.960, 0.60)) / 0.040) ** 2)
    if slit:
        slit = np.abs(y - mouth_line(x)) - SLIT
        slit = np.maximum(np.maximum(slit, x - 0.232), 0.38 - z)
        d = smax(d, -slit, 0.010)
    # Eyelids: a shell on the eyeball, opened along the lid lines.
    e = V(*EYE)
    q = s - e
    r = length(q)
    u, v = -q[:, 0] * SQUINT, q[:, 1]
    upper, lower = lid_lines(u)
    inside = np.maximum(v - upper, lower - v)
    open2 = np.maximum(inside, np.maximum(-0.150 - u, u - 0.150))
    lid = smax(r - (EYE_R + 0.024), 0.035 - q[:, 2], 0.05)
    d = smin(d, lid, 0.045)
    crease = np.exp(-((v - upper - 0.040 - 0.018 * np.clip(u / 0.16, -1, 1)) / 0.0085) ** 2) * step(-0.17, -0.08, u) * (1 - step(0.13, 0.20, u))
    d = d + 0.013 * crease * (q[:, 2] > 0)
    bag = np.exp(-((v - lower + 0.060) / 0.014) ** 2) * step(-0.16, -0.06, u) * (1 - step(0.05, 0.16, u))
    d = d + 0.002 * bag * (q[:, 2] > 0)
    d = smax(d, -np.maximum(open2, 0.035 - q[:, 2]), 0.010)
    d = np.maximum(d, -(r - EYE_R - 0.003))
    frown = np.abs(x - 0.050 - 0.25 * (y - 5.72)) / 0.011
    d = d + 0.002 * np.exp(-frown ** 2) * np.exp(-((y - 5.715) / 0.055) ** 2) * (z > 0.4)
    d = d - 0.002 * np.exp(-((x - 0.085) / 0.030) ** 2 - ((y - 5.70) / 0.05) ** 2) * (z > 0.4)
    # Neck.
    neck = length((s - V(0, 0, -0.09)) * V(1, 0, 1.12)) - curve((2.5, 0.64), (3.8, 0.62), (4.3, 0.515), (4.7, 0.475), (5.3, 0.46))(y)
    neck = np.maximum(neck, y - 5.3)
    neck = smin(neck, path(s, [(-0.49, 5.05, -0.16), (-0.41, 4.55, 0.05), (-0.22, 4.05, 0.26), (-0.07, 3.82, 0.34)], [0.10, 0.080, 0.060, 0.04]), 0.20)
    neck = smin(neck, ellipsoid(s, (0, 4.28, 0.335), (0.055, 0.11, 0.055)), 0.10)
    neck = smin(neck, path(s, [(-0.10, 3.77, 0.37), (-0.60, 3.82, 0.33), (-1.25, 3.88, 0.05)], [0.050, 0.045, 0.05]), 0.14)
    chest = ellipsoid(s, (-0.52, 2.95, 0.10), (1.02, 1.02, 0.70))
    chest = smin(chest, ellipsoid(s, (0, 3.30, -0.02), (1.2, 0.78, 0.50)), 0.2)
    neck = smin(neck, chest, 0.14)
    d = smin(d, neck, 0.10)
    d = d - 0.022 * hair_mask(s) - 0.008 * brow_mask(s)
    d = smin(d, ear(s), 0.035)
    return d


def lattice(i, seed):
    n = (i[:, 0] * 374761393 + i[:, 1] * 668265263 + i[:, 2] * 2147483647 + seed * 1274126177) & 0xFFFFFFFF
    n = ((n ^ (n >> 13)) * 1274126177) & 0xFFFFFFFF
    return ((n ^ (n >> 16)) & 0xFFFF).astype(np.float32) / 65535


def noise(p, freq, seed=0, octaves=1):
    """Smooth noise around 0, about -1 to 1. `freq` may be one number per axis."""
    out, amp, tot = 0, 1.0, 0
    q0 = np.asarray(p, np.float64) * freq
    for o in range(octaves):
        q = q0 * 2 ** o + 31.7 * o
        i = np.floor(q).astype(np.int64)
        f = (q - i).astype(np.float32)
        f = f * f * f * (f * (f * 6 - 15) + 10)
        v = 0
        for c in range(8):
            b = np.array([c & 1, c >> 1 & 1, c >> 2 & 1])
            v = v + lattice(i + b, seed + o) * np.prod(np.where(b, f, 1 - f), 1)
        out = out + (v * 2 - 1) * amp
        tot += amp
        amp *= 0.5
    return out / tot


def hair_mask(v, bald=None):
    x, y, z = v[:, 0], v[:, 1], v[:, 2]
    wob = 0.012 * noise(v, 14, 3, 2)
    line = np.interp(y, [5.3, 5.45, 6.0], [0.145, 0.115, 0.03]) + wob
    low = np.interp(z, [-0.72, -0.54, -0.40, -0.28, -0.22, 0.16], [5.02, 5.04, 5.14, 5.32, 5.36, 5.385]) + wob
    nape = step(-0.25, -0.48, z)
    m = step(-0.022, 0.022, line - z) * step(-0.03 - 0.05 * nape, 0.03 + 0.14 * nape, y - low) * step(0.1, 0.4, np.abs(x) - z)
    if bald is not None:
        m = m * step(0.026, 0.046, bald)
    return m


SKIN = V(0.545, 0.299, 0.207)
HAIR = V(0.010, 0.0085, 0.0085)


def spot(v, c, r):
    q = v.copy()
    q[:, 0] = -np.abs(q[:, 0])
    return np.exp(-(((q - np.array(c)) / np.array(r)) ** 2).sum(1))


def neck_mask(v):
    """1 on the throat and the chest in the collar, 0 on the chin and at the nape."""
    return step(4.70, 4.48, v[:, 1] + 0.16 * v[:, 2]) * step(-0.25, 0.05, v[:, 2])


def paint_face(v):
    """Base colour and roughness, in linear light, at any point of the head."""
    x, y, z = np.abs(v[:, 0]), v[:, 1], v[:, 2]
    c = np.tile(SKIN, (len(v), 1)).astype(np.float64)
    rough = np.full(len(v), 0.56)

    def tint(mask, mul):
        c[:] = c * (1 + np.clip(mask, 0, 1)[:, None] * (np.array(mul) - 1))

    def cover(mask, to):
        m = np.clip(mask, 0, 1)[:, None]
        c[:] = c * (1 - m) + np.array(to) * m

    tint(0.5 + 0.5 * noise(v, 5, 1, 3), (1.05, 0.93, 0.90))
    # The front of the face is ruddier and darker than its sides, the brow paler.
    tint(step(0.34, 0.66, z) * step(5.75, 5.50, y), (0.77, 0.74, 0.73))
    tint(step(5.72, 5.95, y), (1.07, 0.94, 0.89))
    tint(neck_mask(v), (0.69, 0.60, 0.51))
    # The nape, which the lamps behind him catch.
    tint(step(5.10, 4.85, y) * step(0.20, -0.10, z), (0.78, 0.76, 0.90))
    red = (spot(v, (0, 5.24, 0.82), (0.13, 0.09, 0.14)) + 0.55 * spot(v, (-0.42, 5.30, 0.44), (0.17, 0.13, 0.25))
           + 0.9 * spot(v, (-0.74, 5.5, -0.25), (0.10, 0.30, 0.22)) + 0.35 * spot(v, (0, 4.68, 0.75), (0.13, 0.07, 0.12)))
    tint(red, (1.08, 0.78, 0.72))
    cover(ear_hollow(v) * 0.94, HAIR * 1.4)
    beard = np.maximum(step(5.14, 4.80, y + 0.5 * (0.5 - z).clip(0)) * step(4.45, 4.62, y + 0.1 * z), spot(v, (0, 5.06, 0.78), (0.20, 0.055, 0.15)))
    beard = np.maximum(beard, step(0.35, 0.0, z) * step(5.45, 5.2, y) * step(4.7, 4.85, y) * step(-0.35, -0.2, z))
    tint(beard * step(-0.3, 0.1, z) * (0.85 + 0.25 * noise(v, 60, 7, 2)), (0.85, 0.82, 0.78))
    tint(step(5.10, 4.70, y) * step(-0.1, 0.2, z) * (1 - neck_mask(v)), (0.88, 0.83, 0.78))
    # Beside the chin the skin faces down; without this the shade there looks like a beard.
    tint(spot(v, (-0.37, 4.855, 0.40), (0.14, 0.12, 0.24)), (1.34, 1.32, 1.28))
    socket = spot(v, (-0.31, 5.525, 0.60), (0.20, 0.085, 0.15))
    tint(socket, (0.80, 0.66, 0.62))
    tint(spot(v, (-0.215, 5.615, 0.66), (0.14, 0.055, 0.14)), (0.66, 0.54, 0.50))
    # Under the eyes, where a bright cheek would draw a second rim of spectacles.
    tint(spot(v, (-0.330, 5.405, 0.60), (0.19, 0.055, 0.17)), (0.80, 0.70, 0.66))
    cover(spot(v, (-0.060, 5.140, 0.765), (0.030, 0.022, 0.05)) * 1.6, SKIN * V(0.16, 0.07, 0.06))
    # Lips.
    line = mouth_line(x)
    top = np.interp(x, [0, 0.055, 0.15, 0.235], [0.056, 0.066, 0.040, 0.004])
    bot = np.interp(x, [0, 0.10, 0.18, 0.235], [0.072, 0.068, 0.046, 0.004])
    lip = np.minimum(step(1.15, 0.85, (y - line) / top), step(1.15, 0.80, (line - y) / bot)) * (z > 0.5) * step(0.25, 0.225, x)
    cover(lip * 0.70, SKIN * V(0.62, 0.42, 0.42))
    rough += 0.16 * lip
    tint(np.exp(-((y - line) / 0.015) ** 2) * step(0.300, 0.215, x) * (z > 0.45), (0.30, 0.19, 0.17))
    near = (np.abs(y - line) < 0.035) & (x < 0.26) & (z > 0.3)
    depth = np.zeros(len(v))
    depth[near] = -head_sdf(v[near].astype(np.float32), False)
    inner = step(0.0015, 0.007, depth)
    cover(inner, V(0.060, 0.017, 0.014))
    cover(step(0.008, 0.03, depth), V(0.010, 0.003, 0.003))
    # Lashes along the upper lid, a fainter line below.
    u, w = (x + EYE[0]) * SQUINT, y - EYE[1]
    up, lo = lid_lines(u)
    near = step(-0.15, -0.10, u) * step(0.20, 0.15, u) * (z > 0.35)
    # Dull, shaded lids: pale ones look like the rims of spectacles from afar.
    lids = step(-0.20, -0.13, u) * step(0.24, 0.17, u) * (z > 0.35) * np.maximum(step(up + 0.085, up + 0.045, w) * (w > up), 0.8 * step(lo - 0.060, lo - 0.020, w) * (w < lo))
    tint(lids, (0.66, 0.56, 0.53))
    rough += 0.25 * lids
    cover(step(-0.10, -0.135, u) * step(-0.19, -0.155, u) * (w < up) * (w > lo) * (z > 0.35), (0.42, 0.14, 0.11))
    cover(near * np.exp(-((w - up - 0.006) / 0.014) ** 2) * 0.93, HAIR)
    cover(near * np.exp(-((w - lo + 0.004) / 0.007) ** 2) * 0.45, SKIN * V(0.35, 0.2, 0.2))
    q = v.astype(np.float32).copy()
    q[:, 0] = -np.abs(q[:, 0])
    hair = hair_mask(v, ear(q))
    strands = 0.5 + 0.5 * noise(v, (70, 9, 70), 5, 2)
    cover(hair * 0.985, HAIR * 1.0)
    c += (hair * strands)[:, None] * V(0.010, 0.008, 0.007)
    rough = rough * (1 - hair) + hair * (0.50 + 0.2 * strands)
    brow = brow_mask(v)
    cover(brow * (0.93 + 0.07 * noise(v, (45, 45, 20), 9, 2)), HAIR * V(2.0, 1.5, 1.3))
    rough = rough * (1 - brow) + 0.7 * brow
    shine = spot(v, (0, 5.3, 0.85), (0.10, 0.25, 0.2)) + 0.6 * step(5.75, 5.95, y) * (z > 0.3) + 0.5 * spot(v, (-0.36, 5.40, 0.52), (0.14, 0.07, 0.2))
    rough -= 0.10 * np.clip(shine, 0, 1) * (1 - hair) * (1 - brow)
    rough = rough * (1 - inner) + inner
    return np.clip(c, 0, 1), np.clip(rough, 0.2, 1)


# The cap is round and sits a little forward.
CAP_Z = 0.015


def cap_sdf(p):
    x, y, z = p[:, 0], p[:, 1], p[:, 2] - CAP_Z
    base = y - 0.105 * z
    t = np.clip((base - 5.96) / 0.85, 0, 1)
    wx, wz = 0.735 + 0.050 * t, 0.742 + 0.045 * t
    rho = ((np.abs(x) / wx) ** 2.25 + (np.abs(z) / wz) ** 2.25) ** (1 / 2.25)
    r = np.sqrt(x * x + z * z)
    side = r * (1 - 1 / np.maximum(rho, 1e-3))
    wave = 0.004 * np.sin(3.0 * np.arctan2(z, x) + 5 * y) * step(5.95, 6.3, y) + 0.009 * noise(p, (1.3, 3.2, 1.3), 21)
    top = y - 0.02 * z - 6.835 - 0.03 * (1 - np.clip(rho, 0, 1) ** 2)
    body = smax(side + wave + 0.006, top + 0.4 * wave, 0.13)
    band_top = base - 6.315 - 0.010 * np.sin(2.3 * np.arctan2(z, x) + 1)
    band = smax(side - 0.026 + 0.6 * wave, band_top, 0.075)
    d = smin(body, band, 0.022)
    hollow = smax(side + 0.10, base - 6.5, 0.1)
    return smax(smax(d, 5.965 - base, 0.030), -hollow, 0.02)


def brow_mask(v):
    """1 inside the eyebrows: thick at the nose, running out in a point at the temple."""
    y = v[:, 1]
    t, mid = brow_line(v[:, 0])
    half = np.interp(t, [-0.02, 0.06, 0.35, 0.7, 1.0], [0.040, 0.060, 0.058, 0.043, 0.005])
    return (1 - step(0.55, 1.0, np.abs(y - mid) / half)) * step(-0.03, 0.04, t) * (1 - step(0.94, 1.02, t)) * (v[:, 2] > 0.2)


# ---------------------------------------------------------------- arms and hands

HAND_AXES = np.stack([F, T, P])
# Across the hand: index, middle, ring, little finger. Each row: knuckle, middle joint, last joint and
# tip as (f, t, p) from the wrist, then the four radii.
FINGERS = [
    ([(0.80, 0.265, -0.125), (1.035, 0.285, 0.100), (0.955, 0.270, 0.365), (0.745, 0.250, 0.430)], (0.105, 0.099, 0.090, 0.076)),
    ([(0.85, 0.085, -0.150), (1.075, 0.090, 0.110), (0.965, 0.085, 0.385), (0.735, 0.075, 0.440)], (0.108, 0.101, 0.092, 0.078)),
    ([(0.81, -0.090, -0.130), (1.035, -0.100, 0.115), (0.930, -0.095, 0.380), (0.710, -0.085, 0.430)], (0.102, 0.096, 0.087, 0.074)),
    ([(0.73, -0.255, -0.095), (0.925, -0.275, 0.120), (0.850, -0.268, 0.350), (0.670, -0.245, 0.405)], (0.092, 0.086, 0.078, 0.066)),
]
THUMB = ([(0.13, 0.22, 0.10), (0.385, 0.395, 0.250), (0.560, 0.485, 0.375), (0.775, 0.490, 0.425)], (0.125, 0.105, 0.092, 0.070))


def nails(q):
    """Distance to the nails, as thin plates lying on the last joint of each finger."""
    out = None
    for pts, r in FINGERS + [THUMB]:
        a, b = np.array(pts[2]), np.array(pts[3])
        d = unit(b - a)
        # Away from the handle, and for the thumb away from the knife.
        o = unit(np.cross(np.cross(d, b - np.array([0.72, b[1], 0.20])), d)) if r is not THUMB[1] else unit(np.cross([0.55, -0.45, 0.0], d))
        if r is THUMB[1]:
            o = unit(np.array([0.10, 0.25, 1.0]) - np.dot([0.10, 0.25, 1.0], d) * d)
        c = b - 0.018 * d + o * (r[3] * 0.80)
        w = r[3] * 0.72
        e = ellipsoid((q - V(*c)) @ np.stack([d, np.cross(o, d), o]).T.astype(np.float32), (0, 0, 0), (0.062, w, 0.024))
        out = e if out is None else np.minimum(out, e)
    return out


def finger_gaps(q):
    """Small creases over the joints, on the back of each finger."""
    d = 0
    for pts, r in FINGERS:
        for k, span in ((1, 0.030), (2, 0.022)):
            a, b, c = (np.array(pts[j]) for j in (k - 1, k, k + 1))
            t = unit(c - a)
            o = unit(b - (a + c) / 2)
            v = q - V(*b)
            near = np.exp(-(length(v - (o * r[k]).astype(np.float32)) / 0.055) ** 2)
            s = v @ t.astype(np.float32)
            d = d + near * (0.5 + 0.5 * np.cos(s / span * 2 * np.pi * 1.5)) * 0.0045
    return d


def hand_sdf(p):
    q = (p - V(*WRIST)) @ HAND_AXES.T.astype(np.float32)
    palm = None
    for (pts, r), root in zip(FINGERS, (0.11, 0.035, -0.045, -0.12)):
        c = cone(q, (0.06, root * 1.1, -0.055), pts[0], 0.125, r[0] * 1.02)
        palm = c if palm is None else smin(palm, c, 0.10)
    palm = smin(palm, ellipsoid(q, (0.33, 0.265, 0.085), (0.30, 0.125, 0.135)), 0.10)
    palm = smin(palm, ellipsoid(q, (0.36, -0.235, 0.055), (0.32, 0.105, 0.135)), 0.08)
    palm = smin(palm, ellipsoid(q, (0.60, 0.0, -0.02), (0.20, 0.27, 0.075)), 0.08)
    # Tendons fan out over the back of the hand.
    for (pts, r), root in zip(FINGERS, (0.05, 0.015, -0.02, -0.055)):
        palm = smin(palm, cone(q, (0.10, root, -0.150), (pts[0][0], pts[0][1], pts[0][2] - 0.085), 0.016, 0.022), 0.055)
    d = None
    for pts, r in FINGERS:
        g = path(q, pts, r, 6)
        for k in (1, 2):
            a, b, c = (np.array(pts[j]) for j in (k - 1, k, k + 1))
            o = unit(b - (a + c) / 2)
            g = smin(g, ball(q, b + o * 0.022, r[k] * 0.93), 0.03)
        d = g if d is None else smin(d, g, 0.014)
    d = smin(d, palm, 0.055)
    th = path(q, *THUMB, 7)
    th = smin(th, ball(q, np.array(THUMB[0][2]) + V(-0.015, 0.0, 0.018), 0.090), 0.03)
    th = smin(th, ball(q, np.array(THUMB[0][1]) + V(-0.02, 0.02, -0.01), 0.104), 0.04)
    web = ellipsoid(q, (0.48, 0.30, 0.08), (0.20, 0.10, 0.10))
    d = smin(d, smin(th, web, 0.08), 0.045)
    d = d + finger_gaps(q)
    nail = nails(q)
    d = d + 0.007 * np.exp(-((nail - 0.006) / 0.006) ** 2)
    d = smin(d, nail + 0.004, 0.006)
    return d


def arm_sdf(p):
    q = (p - V(*ELBOW)) @ HAND_AXES.T.astype(np.float32)
    L = FORE
    d = path(q, [(-0.05, 0, 0), (0.25 * L, 0.02, 0.01), (0.6 * L, 0, 0), (0.93 * L, 0.0, 0.0), (L + 0.06, 0, -0.02)], [0.315, 0.315, 0.245, 0.195, 0.185])
    # Wrist is flat: wide across, thin from back to palm.
    for side in (-1, 1):
        d = smin(d, path(q, [(0.55 * L, side * 0.06, -0.01), (0.85 * L, side * 0.085, -0.01), (L + 0.08, side * 0.105, -0.01)], [0.16, 0.165, 0.160]), 0.08)
    d = smin(d, path(q, [(-0.42, 0.17, -0.10), (0.10 * L, 0.20, -0.05), (0.36 * L, 0.155, 0.03), (0.68 * L, 0.10, 0.04)], [0.14, 0.205, 0.175, 0.085]), 0.10)
    d = smin(d, path(q, [(0.0, -0.10, 0.14), (0.22 * L, -0.06, 0.15), (0.55 * L, -0.03, 0.08)], [0.17, 0.215, 0.13]), 0.10)
    d = smin(d, path(q, [(0.02, -0.02, -0.15), (0.24 * L, 0.02, -0.14), (0.58 * L, 0.01, -0.08)], [0.15, 0.195, 0.12]), 0.10)
    d = smin(d, path(q, [(-0.05, -0.24, -0.16), (0.4 * L, -0.19, -0.13), (0.92 * L, -0.125, -0.10)], [0.10, 0.07, 0.075]), 0.10)
    d = smin(d, ball(q, (0.955 * L, -0.135, -0.125), 0.085), 0.05)
    upper = path(p, [SHOULDER + [0.08, -0.14, 0], SHOULDER + 0.5 * UPPER * UP_DIR + [0, 0, 0.03], ELBOW], [0.40, 0.40, 0.33])
    d = smin(d, upper, 0.16)
    # Veins.
    w = lambda *k: path(q, [(a * L, b, c) for a, b, c in k], [0.010] * len(k))
    veins = np.minimum(w((0.30, 0.10, -0.33), (0.45, 0.02, -0.29), (0.60, 0.05, -0.23), (0.78, 0.08, -0.185), (0.95, 0.13, -0.15)),
                       w((0.60, 0.05, -0.23), (0.72, -0.05, -0.21), (0.86, -0.04, -0.185)))
    return d - 0.010 * np.exp(-(veins / 0.022) ** 2)


def limb_sdf(p):
    d = smin(arm_sdf(p), hand_sdf(p), 0.13)
    cut = -((p - V(*SHOULDER)) @ V(*UP_DIR)) + 0.55
    return np.maximum(d, cut)


def paint_arm(v):
    q = (v - WRIST) @ HAND_AXES.T
    c = np.tile(SKIN * V(0.60, 0.48, 0.44), (len(v), 1)).astype(np.float64)
    rough = np.full(len(v), 0.55)
    c *= 1 + (0.5 + 0.5 * noise(v, 4, 11, 3))[:, None] * np.array([0.04, -0.08, -0.10])
    red = np.zeros(len(v))
    for pts, r in FINGERS:
        for k, a in ((0, 0.5), (1, 0.9), (2, 0.7), (3, 0.7)):
            red = np.maximum(red, a * np.exp(-(np.linalg.norm(q - np.array(pts[k]), axis=1) / (r[k] * 1.35)) ** 2))
    for k in (2, 3):
        red = np.maximum(red, 0.7 * np.exp(-(np.linalg.norm(q - np.array(THUMB[0][k]), axis=1) / 0.13) ** 2))
    red = np.maximum(red, 0.4 * step(0.0, 0.3, q[:, 2]) * step(0.1, 0.3, q[:, 0]))
    elbow = np.exp(-(np.linalg.norm(v - ELBOW + 0.25 * P, axis=1) / 0.35) ** 2)
    c *= 1 + np.clip(red + 0.5 * elbow, 0, 1)[:, None] * (np.array([1.10, 0.76, 0.68]) - 1)
    nail = step(0.004, -0.002, nails(q.astype(np.float32)))
    c = c * (1 - nail[:, None]) + nail[:, None] * np.array([0.52, 0.30, 0.22])
    rough = rough * (1 - nail) + 0.33 * nail
    return np.clip(c, 0, 1), rough


# ---------------------------------------------------------------- knife


FERRULE = 0.11


def handle_sdf(p):
    """Eight-sided handle of pale wood with a short ferrule at the blade's end."""
    q = (p - V(*GRIP)) @ HAND_AXES.T.astype(np.float32)
    f, t, n = np.abs(q[:, 0]), q[:, 1], np.abs(q[:, 2])
    s = (t + HANDLE / 2) / HANDLE
    a = 0.118 - 0.010 * s
    b = 0.100 - 0.010 * s
    side = np.maximum(np.maximum(f - a, n - b), (f * 0.75 + n) * 0.8 - 0.128 + 0.010 * s)
    collar = np.exp(-((t - HANDLE / 2 + FERRULE) / 0.008) ** 2) * 0.005
    return smax(side + collar, np.abs(t) - HANDLE / 2, 0.02)


# ---------------------------------------------------------------- jacket

COAT_W = curve((0.7, 1.32), (1.15, 1.34), (1.4, 1.42), (1.75, 1.54), (2.1, 1.555), (2.6, 1.51), (3.2, 1.45), (3.55, 1.43), (3.8, 1.36), (4.02, 1.16), (4.25, 0.90), (4.6, 0.72), (4.9, 0.6))
COAT_F = curve((0.7, 0.88), (1.15, 0.89), (1.4, 0.92), (1.7, 1.02), (2.0, 1.05), (2.6, 1.07), (3.1, 1.05), (3.5, 0.94), (3.8, 0.77), (4.1, 0.54), (4.4, 0.36), (4.9, 0.3))
COAT_B = curve((0.7, -0.84), (1.15, -0.86), (1.4, -0.89), (1.8, -1.0), (2.4, -1.05), (3.1, -1.10), (3.6, -1.04), (4.0, -0.90), (4.3, -0.77), (4.6, -0.66), (4.9, -0.6))
# The sleeve ends this far along the upper arm, SAG further for every unit below the arm.
HEM, SAG = 2.05, 0.30


def to_hem(s):
    """How much cloth is left before the end of the right sleeve."""
    q = s - SHOULDER
    return HEM + SAG * (q @ unit([0.7, -0.68, 0])) - q @ UP_DIR


def oval(p, w, f, b, n=2.35):
    """Ray distance to a body section given by its half width, front and back at each height."""
    x, z = np.abs(p[:, 0]), p[:, 2]
    deep = np.where(z > 0, f, -b)
    rho = ((x / w) ** n + (np.abs(z) / deep) ** n) ** (1 / n)
    r = np.sqrt(x * x + z * z)
    return np.where(rho > 1e-3, r * (1 - 1 / np.maximum(rho, 1e-3)), -0.5)


def coat_front(x, y):
    return COAT_F(y) * np.maximum(1 - (np.abs(x) / COAT_W(y)) ** 2.35, 0) ** (1 / 2.35)


def coat_sdf(p):
    s = p.copy()
    s[:, 0] = -np.abs(p[:, 0])
    d = np.maximum(oval(s, COAT_W(s[:, 1]), COAT_F(s[:, 1]), COAT_B(s[:, 1])), s[:, 1] - 4.75)
    a, b = SHOULDER + [0.10, -0.20, 0], SHOULDER + (HEM + 0.4) * UP_DIR + [0, -0.12, 0.02]
    return smin(d, cone(s, a, b, 0.475, 0.70), 0.30)


def torso_sdf(p):
    """What the cloth hangs on."""
    s = p.copy()
    s[:, 0] = -np.abs(p[:, 0])
    d = ellipsoid(s, (0, 2.95, -0.02), (1.26, 1.35, 0.84))
    d = smin(d, ellipsoid(s, (-0.56, 3.16, 0.42), (0.62, 0.50, 0.44)), 0.25)
    d = smin(d, ellipsoid(s, (-0.56, 3.20, -0.45), (0.66, 0.80, 0.50)), 0.3)
    d = smin(d, cone(s, (-0.4, 4.05, -0.22), SHOULDER + [0.14, -0.10, 0], 0.32, 0.35), 0.25)
    d = smin(d, ellipsoid(s, (0, 1.5, 0), (1.30, 1.3, 0.80)), 0.4)
    return smin(d, arm_sdf(s) - 0.035, 0.1)


def cloth(v, faces, pin, body, grow, frames, stiff=8.0, bend=0.3, mass=0.25, pressure=0.0):
    """Lets slightly oversized cloth fall on the body, which makes real folds."""
    scene = bpy.context.scene
    bv, bf = body
    solid = to_object('body', bv, bf)
    solid.modifiers.new('c', 'COLLISION')
    solid.collision.thickness_outer = 0.03
    solid.collision.cloth_friction = 12
    ob = to_object('cloth', v, faces)
    g = ob.vertex_groups.new(name='pin')
    for lvl in np.unique(np.round(pin, 2)):
        if lvl > 0:
            g.add(np.nonzero(np.round(pin, 2) == lvl)[0].tolist(), float(lvl), 'REPLACE')
    m = ob.modifiers.new('cloth', 'CLOTH')
    c = m.settings
    c.quality = 8
    c.mass = mass
    c.tension_stiffness = c.compression_stiffness = stiff
    c.shear_stiffness = stiff * 0.5
    c.bending_stiffness = bend
    c.tension_damping = c.compression_damping = 8
    c.air_damping = 2
    c.vertex_group_mass = 'pin'
    c.pin_stiffness = 4
    c.shrink_min = -grow
    m.collision_settings.distance_min = 0.03
    m.collision_settings.collision_quality = 3
    m.collision_settings.use_self_collision = False
    m.point_cache.frame_start, m.point_cache.frame_end = 1, frames
    scene.frame_start, scene.frame_end = 1, frames
    for f in range(1, frames + 1):
        scene.frame_set(f)
    out = from_mesh(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh())[0]
    bpy.data.objects.remove(ob)
    bpy.data.objects.remove(solid)
    return out


def drop(v, faces, keep):
    """Keeps the faces whose corners are all wanted, and the vertices they use."""
    faces = [f for f in faces if all(keep[i] for i in f)]
    used = np.unique(np.concatenate([np.array(f) for f in faces]))
    new = np.full(len(v), -1)
    new[used] = np.arange(len(used))
    return v[used], [tuple(int(new[i]) for i in f) for f in faces], used


# Inner edge of his left collar band, which lies on top, and how wide it opens.
OPEN = curve((0.9, -0.88), (1.8, -0.60), (2.6, -0.33), (3.48, 0.04), (3.8, 0.26), (4.1, 0.45), (4.4, 0.58), (4.8, 0.62))


def rims(faces):
    """Open edges, as ordered loops."""
    seen = {}
    for f in faces:
        for a, b in zip(f, f[1:] + f[:1]):
            seen[(a, b)] = 1
    nxt = {b: a for a, b in seen if (b, a) not in seen}
    loops = []
    while nxt:
        a = next(iter(nxt))
        loop = [a]
        while loop[-1] in nxt:
            loop.append(nxt.pop(loop[-1]))
        loops.append(np.array(loop[:-1]))
    return loops


def relax(v, loop, n):
    for _ in range(n):
        v[loop] = 0.5 * v[loop] + 0.25 * (v[np.roll(loop, 1)] + v[np.roll(loop, -1)])


def turn_in(v, faces, loop, steps):
    """Turns an open edge inwards, so that the cloth shows a thickness. steps: (inward, along) pairs."""
    relax(v, loop, 4)
    n = normals_of(v, triangles(faces))
    at = np.arange(len(loop))
    relax(soft := n[loop].copy(), at, 12)
    n = soft / np.linalg.norm(soft, axis=1, keepdims=True)
    # Away from the cloth, in its own plane.
    away = np.cross(n, np.roll(v[loop], -3, 0) - np.roll(v[loop], 3, 0))
    away /= np.maximum(np.linalg.norm(away, axis=1, keepdims=True), 1e-9)
    relax(away, at, 20)
    away *= np.sign((away * [[np.sign(v[loop][:, 0].mean()), -1, 0]]).sum())
    faces = list(faces)
    edge = {(a, b) for f in faces for a, b in zip(f, f[1:] + f[:1])}
    fwd = (int(loop[0]), int(loop[1])) in edge
    prev = loop
    for inward, back in steps:
        ring = np.arange(len(loop)) + len(v)
        v = np.concatenate([v, v[loop] - n * inward + away * back])
        m = len(loop)
        for i in range(m):
            j = (i + 1) % m
            q = (int(prev[j]), int(prev[i]), int(ring[i]), int(ring[j]))
            faces.append(q if fwd else q[::-1])
        prev = ring
    return v, faces


def spline(pts, n):
    k = np.array(pts, np.float64)
    e = np.concatenate([[2 * k[0] - k[1]], k, [2 * k[-1] - k[-2]]])
    t = np.linspace(0, len(k) - 1, n)
    i = np.minimum(t.astype(int), len(k) - 2)
    t = (t - i)[:, None]
    a, b, c, d = e[i], e[i + 1], e[i + 2], e[i + 3]
    return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t ** 2 + (3 * b - a - 3 * c + d) * t ** 3)


APRON = (1.47, 1.005)


def collar_band(side, n, m, lift, thick=0.060):
    """One lapel, from the middle of the nape over the shoulder and across to the other hip."""
    def on(x, y):
        return (x, y, float(coat_front(np.array([x]), np.array([y]))[0]))
    inner = spline([(0, 4.715, -0.68), (0.35, 4.72, -0.58), (0.575, 4.70, -0.30), (0.605, 4.56, 0.02), (0.535, 4.33, 0.33),
                    on(0.45, 4.10), on(0.26, 3.80), on(0.04, 3.48), on(-0.33, 2.6), on(-0.60, 1.8), on(-0.80, 1.05)], n)
    outer = spline([(0, 4.315, -0.87), (0.45, 4.32, -0.78), (0.82, 4.28, -0.43), (0.91, 4.16, -0.02), (0.86, 4.00, 0.36),
                    on(0.785, 3.86), on(0.60, 3.60), on(0.365, 3.29), on(0.015, 2.47), on(-0.25, 1.72), on(-0.46, 1.05)], n)
    # Level at the middle, so that the two halves run into each other.
    for edge in (inner, outer):
        edge[:, 1:] = edge[:1, 1:] + (edge[:, 1:] - edge[:1, 1:]) * step(0, 0.06, np.linspace(0, 1, n))[:, None]
    way = np.linspace(0, 1, n)
    if side < 0:
        # The right one ends just past the crossing, under the left one.
        inner, outer = (np.stack([np.interp(way * stop, way, e[:, k]) for k in range(3)], 1) for e, stop in ((inner, 0.755), (outer, 0.775)))
        way = way * 0.765
    along = np.gradient(inner + outer, axis=0)
    nrm = np.cross(outer - inner, along)
    # Both lapels meet at the nape as one collar.
    nape = step(0.22, 0.03, way)
    nrm[:, 0] *= 1 - nape
    lift = lift + (0.055 - lift) * nape
    lift = np.maximum(lift, 0.055 * step(0.50, 0.32, way))
    nrm /= np.linalg.norm(nrm, axis=1, keepdims=True)
    nrm *= np.sign((nrm * ((inner + outer) / 2 - [0, 3.5, -0.1])).sum(1).mean())
    # A flat, soft-edged section: over the top from the inner to the outer edge, and back underneath.
    u = np.concatenate([np.linspace(0, 1, m), np.linspace(1, 0, m)[1:-1]])
    top = np.concatenate([np.ones(m), np.zeros(m - 2)])
    top[0] = top[m - 1] = 0.80
    u[0], u[m - 1] = -0.01, 1.01
    u[m], u[-1] = 0.99, 0.01
    k = len(u)
    w = u[None, :, None]
    belly = 0.005 * np.sin(np.pi * np.clip(u, 0, 1)) * (top > 0)
    v = inner[:, None] * (1 - w) + outer[:, None] * w + nrm[:, None] * (lift[:, None] + (thick * (top - 0.3) + belly)[None])[:, :, None]
    v = v.reshape(-1, 3)
    # Down at the waist they slip behind the apron.
    behind = apron_front(v[:, 0]) - 0.012 - thick * 0.6 * np.tile(top < 0.3, n) - 0.07 * step(1.40, 1.05, v[:, 1])
    v[:, 2] = smin(v[:, 2], behind + 0.45 * step(1.46, 2.30, v[:, 1]), 0.12)
    f = [(i * k + j, i * k + (j + 1) % k, (i + 1) * k + (j + 1) % k, (i + 1) * k + j) for i in range(n - 1) for j in range(k)]
    uv = np.stack(np.meshgrid(way, u, indexing='ij'), -1).reshape(-1, 2)
    t = triangles(f)
    if (normals_of(v, t) * np.repeat(nrm, k, 0))[np.tile(top == 1, n)].sum() < 0:
        f = [q[::-1] for q in f]
    if side < 0:
        v, f = v * [-1, 1, 1], [q[::-1] for q in f]
    return v, f, uv


def apron_front(x):
    """How far the apron's upper rim stands out."""
    c = np.clip(np.abs(x) / APRON[0], 0, 1) ** (1 / 0.85)
    return APRON[1] * np.sqrt(1 - c * c) ** 0.85 - 0.02


def apron_mesh(na, rows):
    a = np.linspace(0, 2 * np.pi, na, endpoint=False)
    ys = np.array(rows)
    v = []
    for y in ys:
        drop_ = np.clip((1.0 - y) / 8, 0, 1)
        w = APRON[0] + 0.28 * drop_ ** 0.6
        z = APRON[1] + 0.23 * drop_ ** 0.7
        x = np.sign(np.cos(a)) * np.abs(np.cos(a)) ** 0.85 * w
        q = np.sign(np.sin(a)) * np.abs(np.sin(a)) ** 0.85 * z - 0.02
        fold = (0.09 * np.sin(9 * a + 1.1 * np.sin(2 * a) + 0.5) + 0.05 * np.sin(17 * a + 2.0 * np.sin(3 * a + y * 0.15))
                + 0.03 * np.sin(5 * a - 0.5 * y)) * step(0.05, 0.75, drop_) * (1 + 0.3 * np.sin(a * 2 + 1))
        # A flat band at the waist.
        roll = 0.022 * step(1.00, 1.04, y) + 0.006 * np.sin(3 * a + 5 * y) * (y > 1.0)
        tuck = -0.008 * np.exp(-((y - 1.02) / 0.03) ** 2)
        r = fold + roll + tuck
        v.append(np.stack([x + np.cos(a) * r, np.full(na, y), q + np.sin(a) * r], 1))
    v = np.concatenate(v)
    f = [(i * na + (j + 1) % na, i * na + j, (i + 1) * na + j, (i + 1) * na + (j + 1) % na) for i in range(len(ys) - 1) for j in range(na)]
    uv = np.stack(np.meshgrid(ys, a / (2 * np.pi), indexing='ij'), -1).reshape(-1, 2)
    t = triangles(f)
    if (normals_of(v, t) * (v * [1, 0, 1])).sum() < 0:
        f = [q[::-1] for q in f]
    return v, f, uv


def coat_mesh(h):
    v, f = surface(coat_sdf, (-4.6, 0.7, -1.7), (4.6, 4.9, 1.9), h)
    s = v.copy()
    s[:, 0] = -np.abs(s[:, 0])
    hem = to_hem(s) + 0.05 * noise(v, 1.5, 81)
    bottom = v[:, 1] - 1.02
    hole = np.where(v[:, 2] > 0, OPEN(v[:, 1]) * (v[:, 1] > 3.48) + 0.03 + 0.11 * step(3.6, 4.0, v[:, 1]) - np.abs(v[:, 0]), 0.60 - np.sqrt(v[:, 0] ** 2 + ((v[:, 2] + 0.1)) ** 2))
    hole = np.where(v[:, 1] > 4.55, 1, np.where(v[:, 1] > 3.48, hole, -1))
    keep = (hem > 0) & (bottom > 0) & (hole < 0)
    v, f, used = drop(v, f, keep)
    hem, flip = hem[used], np.where(v[:, :1] > 0, [[-1, 1, 1]], [[1, 1, 1]])
    for loop in rims(f):
        if np.median(hem[loop]) < 2 * h:
            v[loop] += (UP_DIR * flip[loop]) * hem[loop][:, None]
            relax(v, loop, 12)
    return v, f, hem


def soften(v, faces, rounds, hold, keep, back=-0.90):
    """Washes out the small sharp folds and keeps the broad ones. hold: 1 where the cloth stays as it is."""
    t = triangles(faces)
    e = np.unique(np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1), axis=0)
    cnt = np.zeros((len(v), 1))
    np.add.at(cnt, e[:, 0], 1)
    np.add.at(cnt, e[:, 1], 1)
    out = v.copy()
    go = 0.6 * (1 - hold[:, None])
    for i in range(rounds):
        acc = np.zeros_like(out)
        np.add.at(acc, e[:, 0], out[e[:, 1]])
        np.add.at(acc, e[:, 1], out[e[:, 0]])
        # Every second step pushes back a little (unless `back` is 1), so that sleeves do not shrink.
        out += go * (acc / cnt - out) * (1 if i % 2 == 0 else back)
    return out + (v - out) * keep


def crumple(p):
    """Broad, shallow, irregular creases: along and across the sleeves, upright at the sides of the body."""
    s = p.copy()
    left = s[:, 0] > 0
    s[:, 0] = -np.abs(s[:, 0])
    e2 = unit(np.cross(UP_DIR, [0, 0, 1]))
    out = (s - SHOULDER) @ UP_DIR
    q = np.stack([out, s @ e2, s @ np.cross(UP_DIR, e2)], 1) + np.where(left, 7.3, 0)[:, None]
    q = q + 0.30 * np.stack([noise(q, 1.3, k) for k in (86, 87, 88)], 1)
    ridge = lambda n: 0.35 - np.sqrt(n * n + 0.015)
    arm = step(0.15, 0.8, out) * step(1.15, 1.6, -s[:, 0])
    far = step(0.5, 2.1, out)
    sleeve = 0.085 * ridge(noise(q, (0.9, 2.3, 2.3), 82, 2)) * (0.35 + 0.65 * far) + 0.045 * ridge(noise(q, (2.5, 1.2, 1.2), 83, 2)) * far
    b = s + np.where(left, 3.1, 0)[:, None] + 0.25 * noise(s, 1.2, 89)[:, None]
    side = 0.45 + 0.55 * step(0.5, 1.25, -s[:, 0])
    body = 0.075 * ridge(noise(b, (2.3, 0.65, 2.3), 84, 2)) * side * step(3.9, 3.0, s[:, 1])
    return sleeve * arm + body * (1 - arm)


def coat_sim(h=0.036, frames=44):
    """The jacket after it has settled: points, points before, faces as triangles."""
    v, f, hem = coat_mesh(h)
    x, y = np.abs(v[:, 0]), v[:, 1]
    collar = step(0.75, 0.38, x - OPEN(y)) * (y > 3.3) * (v[:, 2] > 0)
    collar = np.maximum(collar, step(3.85, 4.25, y) * step(1.55, 1.05, x))
    band = step(0.40, 0.20, np.abs(v[:, 0] - OPEN(y) - 0.2)) * (v[:, 2] > 0) * (y < 3.5)
    pin = np.clip(np.maximum.reduce([collar, band * 0.9, step(1.62, 1.36, y)]), 0, 1)
    body = surface(torso_sdf, (-4.8, 0.0, -1.6), (4.8, 4.8, 2.6), 0.08)
    settled = cloth(v, f, pin, body, 0.040, frames, bend=1.2)
    edge, move = np.zeros(len(v)), np.zeros_like(settled)
    for loop in rims(f):
        edge[loop] = 1
        if np.median(hem[loop]) < 2 * h:
            # The sleeve's end: an even opening, slightly ragged.
            was = settled[loop].copy()
            relax(settled, loop, 30)
            settled[loop] += np.where(v[loop][:, :1] > 0, [[-1, 1, 1]], [[1, 1, 1]]) * UP_DIR * (0.075 * noise(settled[loop], 4.2, 85, 2))[:, None]
            move[loop] = settled[loop] - was
    # The cloth behind follows that.
    far = soften(move, f, 60, edge, 0, 1.0)
    settled += np.where(edge[:, None] > 0, 0, far) * (1 - pin)[:, None]
    settled = soften(settled, f, 90, np.maximum(pin, edge), 0.30)
    n = normals_of(settled, triangles(f))
    # The creases fade out just before the hem, which would fold over otherwise.
    calm = np.clip(2.5 * soften(np.repeat(edge[:, None], 3, 1), f, 14, edge, 0, 1.0)[:, 0], 0, 1)
    settled += n * (crumple(settled) * (1 - pin) * (1 - calm))[:, None]
    # Never into the arm.
    s = (settled * [1, 1, 1]).astype(np.float32)
    s[:, 0] = -np.abs(s[:, 0])
    settled += n * np.clip(0.055 - batched(arm_sdf, s), 0, 0.15)[:, None]
    for loop in rims(f):
        if np.median(hem[loop]) < 2 * h:
            settled, f = turn_in(settled, f, loop, [(0.02, 0.012), (0.050, -0.004), (0.072, -0.035)])
            back = -np.where(v[loop][:, :1] > 0, [[-1, 1, 1]], [[1, 1, 1]]) * UP_DIR
            v = np.concatenate([v, v[loop], v[loop], v[loop] + back * 0.035])
    return settled, v, triangles(f)


# ---------------------------------------------------------------- low poly and charts


def select(ob):
    bpy.context.view_layer.update()
    for o in list(bpy.context.view_layer.objects):
        if o:
            o.select_set(False)
    ob.select_set(True)
    bpy.context.view_layer.objects.active = ob


def reduce_to(v, faces, target, care=None):
    """Collapses edges down to `target` triangles; `care` (0…1 per vertex) keeps detail where it is high."""
    ob = to_object('tmp', v, faces)
    tris = sum(len(f) - 2 for f in faces)
    m = ob.modifiers.new('d', 'DECIMATE')
    m.ratio = min(1.0, target / tris)
    if care is not None:
        g = ob.vertex_groups.new(name='care')
        lvl = np.round(np.clip(1 - care, 0, 1) * 10).astype(int)
        for k in np.unique(lvl):
            if k:
                g.add(np.nonzero(lvl == k)[0].tolist(), float(k) / 10, 'REPLACE')
        m.vertex_group = 'care'
        m.vertex_group_factor = 1.0
    out = from_mesh(ob.evaluated_get(bpy.context.evaluated_depsgraph_get()).to_mesh())
    bpy.data.objects.remove(ob)
    return out


def nearest(v, q):
    from mathutils.kdtree import KDTree
    k = KDTree(len(v))
    for i, p in enumerate(v.tolist()):
        k.insert(p, i)
    k.balance()
    return np.array([k.find(p)[1] for p in q.tolist()])


def unwrap(v, tri, label, gain, margin=0.004):
    """Cuts the mesh where `label` (one per triangle) changes and lays the pieces out flat. `gain` is the
    share of detail each label gets. Returns vertices split at the cuts."""
    ob = to_object('uv', v, tri)
    me = ob.data
    n = len(me.edges)
    ev = np.zeros(n * 2, np.int32)
    me.edges.foreach_get('vertices', ev)
    key = {tuple(sorted(e)): i for i, e in enumerate(ev.reshape(-1, 2).tolist())}
    side = [[] for _ in range(n)]
    for t, (a, b, c) in enumerate(tri.tolist()):
        for e in ((a, b), (b, c), (c, a)):
            side[key[tuple(sorted(e))]].append(label[t])
    seam = np.array([len(set(k)) > 1 for k in side])
    me.edges.foreach_set('use_seam', seam)
    select(ob)
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.unwrap(method='ANGLE_BASED', margin=0.001)
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.average_islands_scale()
    bpy.ops.object.mode_set(mode='OBJECT')
    uv = np.zeros(len(me.loops) * 2, np.float32)
    layer = me.uv_layers.active
    layer.uv.foreach_get('vector', uv)
    uv = uv.reshape(-1, 2)
    g = np.repeat(np.array([gain[k] for k in label]), 3)[:, None]
    layer.uv.foreach_set('vector', (uv * g).astype(np.float32).ravel())
    bpy.ops.object.mode_set(mode='EDIT')
    bpy.ops.uv.select_all(action='SELECT')
    bpy.ops.uv.pack_islands(rotate=True, scale=True, margin=margin, margin_method='ADD', shape_method='CONCAVE')
    bpy.ops.object.mode_set(mode='OBJECT')
    layer = me.uv_layers.active
    uv = np.zeros(len(me.loops) * 2, np.float32)
    layer.uv.foreach_get('vector', uv)
    uv = uv.reshape(-1, 2).astype(np.float64)
    bpy.data.objects.remove(ob)
    corner = tri.reshape(-1)
    k = np.concatenate([corner[:, None], np.round(uv * 65535).astype(np.int64)], 1)
    _, first, inv = np.unique(k, axis=0, return_index=True, return_inverse=True)
    return corner[first], inv.reshape(-1, 3), uv[first]


# ---------------------------------------------------------------- texels


def raster(uv, tri, size):
    """Which triangle covers each texel, and where in it. Rows run downwards as in the image file."""
    hit = np.full((size, size), -1, np.int32)
    bary = np.zeros((size, size, 3), np.float32)
    p = uv * size
    for i, (a, b, c) in enumerate(tri.tolist()):
        A, B, C = p[a], p[b], p[c]
        area = (B[0] - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (B[1] - A[1])
        if abs(area) < 1e-9:
            continue
        x0, x1 = max(int(min(A[0], B[0], C[0]) - 0.5), 0), min(int(max(A[0], B[0], C[0]) + 1.5), size)
        y0, y1 = max(int(min(A[1], B[1], C[1]) - 0.5), 0), min(int(max(A[1], B[1], C[1]) + 1.5), size)
        if x1 <= x0 or y1 <= y0:
            continue
        X, Y = np.meshgrid(np.arange(x0, x1) + 0.5, np.arange(y0, y1) + 0.5)
        w1 = ((X - A[0]) * (C[1] - A[1]) - (C[0] - A[0]) * (Y - A[1])) / area
        w2 = ((B[0] - A[0]) * (Y - A[1]) - (X - A[0]) * (B[1] - A[1])) / area
        w0 = 1 - w1 - w2
        ok = (w0 >= -1e-4) & (w1 >= -1e-4) & (w2 >= -1e-4)
        hit[y0:y1, x0:x1][ok] = i
        bary[y0:y1, x0:x1][ok] = np.stack([w0, w1, w2], -1)[ok]
    return hit, bary


def frames(v, tri, uv, n, t, w):
    """The tangent frame Three.js derives for a normal map, per texel: columns T, B, N."""
    a, b, c = tri[t].T
    e0, e1 = v[b] - v[a], v[c] - v[a]
    # glTF images start at the top, and so do these coordinates.
    s0, s1 = uv[b] - uv[a], uv[c] - uv[a]
    N = (n[tri[t]] * w[:, :, None]).sum(1)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    p1, p0 = np.cross(e1, N), np.cross(N, e0)
    flip = np.sign((np.cross(e0, e1) * N).sum(1))[:, None]
    Tn = (p1 * s0[:, :1] + p0 * s1[:, :1]) * flip
    # GLTFLoader turns the second axis round when a model brings no tangents.
    Bn = -(p1 * s0[:, 1:] + p0 * s1[:, 1:]) * flip
    det = np.maximum((Tn * Tn).sum(1), (Bn * Bn).sum(1))
    k = (1 / np.sqrt(np.maximum(det, 1e-20)))[:, None]
    return np.stack([Tn * k, Bn * k, N], -1)


def head_normals(v, t):
    """Vertex normals of the sealed sculpt where a point lies on it, of the mesh elsewhere."""
    n = normals_of(v, t)
    sealed = lambda p: head_sdf(p, False)
    g = gradient(sealed, v, 0.006)
    off = np.abs(batched(sealed, v.astype(np.float32)))
    lips = (np.abs(v[:, 1] - mouth_line(v[:, 0])) < 0.05) & (np.abs(v[:, 0]) < 0.29) & (v[:, 2] > 0.35)
    good = np.where(lips, off < 0.010, ((g * n).sum(1) > 0.6) & (off < 0.003))
    return np.where(good[:, None], g, n)


def head_shape(p, n):
    """Like sculpt_normal, except in the ears, whose folds are too fine to project onto cleanly."""
    sealed = lambda q: head_sdf(q, False)
    q, g = sculpt_normal(sealed, 0.014)(p, n)
    s = q.astype(np.float32).copy()
    s[:, 0] = -np.abs(s[:, 0])
    soft = batched(ear, s) < 0.02
    g[soft] = n[soft]
    return q, g


def gradient(fn, p, e=0.0025):
    p = p.astype(np.float32)
    g = np.zeros((len(p), 3))
    for s in ((1, -1, -1), (-1, -1, 1), (-1, 1, -1), (1, 1, 1)):
        g += np.outer(batched(fn, p + np.array(s, np.float32) * e), s)
    return g / np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)


def batched(fn, p, k=250000):
    return np.concatenate([fn(p[i:i + k]) for i in range(0, len(p), k)])


def sculpt_normal(fn, reach):
    """Normals of the sculpt under each texel, falling back where a thin edge would give the far side."""
    def go(p, n):
        q = on_surface(fn, p, n, reach)
        g = gradient(fn, q)
        bad = (g * n).sum(1) < 0.35
        g[bad] = n[bad]
        return q, g
    return go


def on_surface(fn, p, n, reach=0.03, rounds=3):
    """Moves low poly points along their normals onto the sculpt."""
    p = p.astype(np.float64).copy()
    go = np.zeros(len(p))
    for _ in range(rounds):
        d = batched(fn, (p + n * go[:, None]).astype(np.float32))
        go = np.clip(go - d, -reach, reach)
    return p + n * go[:, None]


def spread(img, filled):
    """Fills the gaps between the charts from ever coarser copies, so that no mip level picks up a background."""
    if filled.all() or len(img) == 1:
        return img
    small = np.repeat(np.repeat(spread(*halve(img, filled)), 2, 0), 2, 1)
    return np.where(filled[..., None], img, small)


def srgb(c):
    c = np.clip(c, 0, 1)
    return np.where(c <= 0.0031308, c * 12.92, 1.055 * c ** (1 / 2.4) - 0.055)


def save(name, img, quality):
    """img: rows from the top, 0…1, already in the file's own encoding."""
    h, w = img.shape[:2]
    im = bpy.data.images.new(name, w, h, alpha=False, float_buffer=False, is_data=True)
    px = np.ones((h, w, 4), np.float32)
    px[..., :3] = img[::-1]
    im.pixels.foreach_set(px.ravel())
    png = os.path.join(WORK, name + '.png')
    im.filepath_raw, im.file_format = png, 'PNG'
    im.save()
    bpy.data.images.remove(im)
    out = os.path.join(WORK, name + '.webp')
    os.system(f'cwebp -quiet -q {quality} -m 6 -sharp_yuv "{png}" -o "{out}"')
    return out


def halve(img, filled):
    h, w = img.shape[0] // 2, img.shape[1] // 2
    m = filled[..., None].astype(float)
    a = (img * m).reshape(h, 2, w, 2, -1).sum((1, 3))
    b = m.reshape(h, 2, w, 2, 1).sum((1, 3))
    return a / np.maximum(b, 1e-6), b[..., 0] > 0


def clock(what, t=[None]):
    import time
    now = time.time()
    if t[0]:
        print(f'  {what}: {now - t[0]:.1f} s')
    t[0] = now


# ---------------------------------------------------------------- finished head


def head_low():
    v, f = surface(head_sdf, (-1.1, 2.7, -1.15), (1.1, 6.35, 1.1), 0.008)
    x, y, z = np.abs(v[:, 0]), v[:, 1], v[:, 2]
    e = v * [-1, 1, 1] - EYE
    e[:, 0] = x + EYE[0]
    r = np.linalg.norm(e, axis=1)
    hidden = (y - 0.105 * (z - CAP_Z) > 6.10) | (y < 2.78) | (x > 0.98) | ((z < 0.0) & (y < 4.25)) | ((r < EYE_R + 0.008) & (e[:, 2] < 0.015))
    # The inside of the chest block and of the neck never shows.
    v, f, _ = drop(v, f, ~hidden)
    x, y, z = np.abs(v[:, 0]), v[:, 1], v[:, 2]
    q = v.astype(np.float32).copy()
    q[:, 0] = -x
    care = 0.12 + 0.55 * step(0.2, 0.5, z) * step(4.5, 4.7, y)
    care = np.maximum(care, 0.66 * np.exp(-((np.linalg.norm(q - V(*EYE) - V(0, 0, 0.1), axis=1) / 0.20) ** 4)))
    care = np.maximum(care, 0.72 * np.exp(-((x / 0.29) ** 4 + ((y - MOUTH_Y) / 0.09) ** 4)) * (z > 0.35))
    care = np.maximum(care, 0.85 * np.exp(-((x / 0.20) ** 4 + ((y - 5.2) / 0.12) ** 4)) * (z > 0.5))
    care = np.maximum(care, 0.66 * step(0.06, 0.02, ear(q)))
    care = np.maximum(care, 0.70 * np.exp(-((y - JAW_Y(z)) / 0.07) ** 2) * step(0.15, 0.4, z))
    v1, t1 = reduce_to(v, f, 130000)
    near = nearest(v, v1)
    v, t = reduce_to(v1, t1, 15000, care[near])
    # Only a short lip of the slit stays; mouth_bag() takes over behind it.
    m = v[t].mean(1)
    wall = (np.abs(m[:, 1] - mouth_line(m[:, 0])) < SLIT + 0.006) & (np.abs(m[:, 0]) < 0.27) & (m[:, 2] > 0.3)
    t = t[~(wall & (batched(lambda p: head_sdf(p, False), m.astype(np.float32)) < -0.026))]
    used = np.unique(t)
    new = np.full(len(v), -1)
    new[used] = np.arange(len(used))
    return v[used], new[t]


def lip_front(x):
    return np.interp(np.abs(x), [0, 0.10, 0.18, 0.235], [0.750, 0.727, 0.670, 0.600])


def in_mouth(v):
    """Inside the slit between the lips, which opens into the mouth."""
    return (np.abs(v[:, 1] - mouth_line(v[:, 0])) < SLIT + 0.006) & (np.abs(v[:, 0]) < 0.238) & (v[:, 2] < lip_front(v[:, 0]) - 0.045) & (v[:, 2] > 0.3)


def warp(v, drop=0.0, upper=0.0, lower=0.0, raise_in=0.0, raise_out=0.0, pinch=0.0, arch=0.0, sneer=0.0, pout=0.0, hollow=0.0, skew=0.0, sag=0.0):
    """Moves the face. drop: how far the chin falls. upper, lower: each lid's travel, where -1 shuts the eye
    and 1 opens it wide. raise_in, raise_out: the two ends of the brows, arch: their middle.
    sag: how far both corners of the mouth hang, skew: how far the right one hangs and the left one rises."""
    v = v.astype(np.float64).copy()
    side = np.where(v[:, :1] < 0, 1.0, -1.0)
    v[:, :1] *= side
    x, y, z = -v[:, 0], v[:, 1].copy(), v[:, 2].copy()
    # Lids turn about the eyeball.
    q = v - EYE
    u = -q[:, 0]
    r = np.hypot(q[:, 1], q[:, 2])
    # Lines a little longer than the real lids, so that the corners crease softly.
    up, lo = lid_lines(u * 0.90 * SQUINT)
    R = EYE_R + 0.012
    # Past the corners the skin lies further out than the eyeball, so the line is met at the skin's own depth.
    rim = np.maximum(np.sqrt(np.maximum(R * R - np.minimum(np.abs(u), 0.13) ** 2, 1e-4)), np.minimum(r, 0.20))
    a = np.arctan2(q[:, 1], q[:, 2])
    au, al = np.arcsin(np.clip(up / rim, -1, 1)), np.arcsin(np.clip(lo / rim, -1, 1))
    # The sculpted edges lie a little outside these lines, so closing lids aim slightly past each other.
    meet = al + 0.22 * (au - al)
    span = np.sin(np.pi * np.clip((u * SQUINT + 0.155) / 0.31, 0, 1)) ** 0.6
    tu = np.where(upper < 0, au + (meet - 0.05 - au) * -upper, au + 0.34 * upper * span)
    tl = np.where(lower < 0, al + (meet + 0.03 - al) * -lower, al - 0.30 * lower * span)
    top, bot = 1.15, -1.05
    new = np.where(a >= au, top - (top - a) * (top - tu) / (top - au),
                   np.where(a <= al, bot + (a - bot) * (tl - bot) / (al - bot), tl + (a - al) * (tu - tl) / np.maximum(au - al, 1e-3)))
    new = np.where((a > top) | (a < bot), a, new)
    near = step(0.255, 0.165, r) * step(0.215, 0.150, np.abs(u - 0.005)) * (q[:, 2] > -0.02)
    turn = (new - a) * near
    v[:, 1] = EYE[1] + r * np.sin(a + turn) * (near > 0) + q[:, 1] * (near == 0)
    v[:, 2] = np.where(near > 0, EYE[2] + r * np.cos(a + turn), z)
    # Brows, with the forehead and the upper lid's fold following a little.
    t, mid = brow_line(x)
    t = np.clip(t, 0, 1)
    w = np.exp(-(np.maximum(np.abs(y - mid) - 0.04, 0) / np.where(y > mid, 0.13, 0.085)) ** 2) * step(0.1, 0.35, z) * step(0.66, 0.50, x)
    v[:, 1] += w * (raise_in * (1 - t) + raise_out * t + arch * np.sin(np.pi * t))
    v[:, 0] += w * pinch * (1 - t) * step(0, 0.05, x)
    v[:, 2] += w * pinch * (1 - t) * 0.5
    # Jaw.
    line = mouth_line(x)
    # Closing reaches into the very corners; opening leaves them in place.
    c = 1 - np.clip(1 - (x / 0.240) ** 2, 0, 1) ** 0.75 if drop > 0 else step(0.232, 0.262, x)
    lips = (y < line).astype(float)
    cheek = step(line + 0.20, line - 0.26, y)
    jaw = lips * (1 - c) + cheek * c
    jaw = jaw * step(-0.30, 0.22, z) * step(-0.30, -0.06, y - JAW_Y(z))
    swing = drop * jaw
    py, pz = y - 5.35, z + 0.05
    ang = swing / 0.80
    v[:, 1] += -np.sin(ang) * np.maximum(pz, 0) + (np.cos(ang) - 1) * py
    v[:, 2] += np.sin(ang) * py * 0.75
    near = np.exp(-(np.maximum(x - 0.10, 0) / 0.16) ** 2) * np.exp(-(np.maximum(np.abs(y - line) - 0.05, 0) / 0.09) ** 2) * step(0.35, 0.5, z)
    v[:, 0] += pout * near * x * 0.9
    v[:, 2] += pout * near * 0.14
    v[:, 1] += 0.07 * max(drop, 0) * (1 - c) * (y > line) * np.exp(-(np.maximum(y - line - 0.05, 0) / 0.08) ** 2) * step(0.35, 0.5, z)
    v[:, 1] += pout * near * np.where(y > line, 1, 0) * 0.16 * (1 - c)
    # The mouth's roof and floor move away behind the lips and uncover the teeth.
    deep = np.clip((lip_front(x) - z - 0.018) / 0.055, 0, 1) * (np.abs(y - line) < SLIT + 0.006) * (x < 0.238) * (z > 0.3)
    v[:, 1] += deep * hollow * np.where(y > line, 0.10, -0.07) * np.sqrt(np.clip(1 - (x / 0.24) ** 2, 0, 1))
    # A crooked mouth: one corner sags, the other is drawn up.
    v[:, 1] -= (sag + skew * side[:, 0]) * step(0.03, 0.24, x) * np.exp(-(np.maximum(np.abs(y - line) - 0.06, 0) / 0.10) ** 2) * step(0.42, 0.30, x) * step(0.2, 0.45, z)
    nose = np.exp(-(((x - 0.13) / 0.07) ** 2 + ((y - 5.17) / 0.08) ** 2)) * (z > 0.5)
    v[:, 1] += sneer * nose + sneer * 0.7 * np.exp(-(((x - 0.12) / 0.07) ** 2 + ((y - 5.0) / 0.05) ** 2)) * (z > 0.5) * (y > line)
    v[:, :1] *= side
    return v


REST = dict(drop=-2 * SLIT)
MOODS = {
    'Shock': dict(drop=0.118, upper=0.90, lower=0.75, raise_in=-0.006, raise_out=0.006, arch=0.006, pinch=-0.006, pout=-0.06, hollow=1.0, sag=0.038),
    'Daze': dict(drop=0.165, upper=-0.98, lower=-0.90, raise_in=0.040, raise_out=-0.030, pout=-0.20, hollow=0.8, skew=0.035, sag=0.052),
    'Glare': dict(drop=-2 * SLIT, upper=-0.32, lower=-0.06, raise_in=-0.014, raise_out=0.012, pinch=0.003),
    'Blink': dict(drop=-2 * SLIT, upper=-1.0, lower=-1.0, raise_in=-0.006, raise_out=-0.006),
}


def mouth_bag():
    """The inside of the mouth, folded flat behind the closed lips, with the upper teeth.
    Returns the sculpted points, triangles, colours, and which points are bone and stay where they are."""
    v, f, c, bone = [], [], [], []

    def sheet(rows, cols, at, flip):
        m = len(v)
        for i in range(rows):
            for j in range(cols):
                p, k, w = at(i, j)
                v.append(p), c.append(k), bone.append(w)
                if i and j:
                    q = (m + i * cols + j, m + i * cols + j - 1, m + (i - 1) * cols + j - 1, m + (i - 1) * cols + j)
                    f.append(q[::-1] if flip else q)

    depth = [0.018, 0.030, 0.042, 0.055]
    for up in (1, 0):
        def wall(i, j):
            x = -0.236 + 0.472 * j / 24
            d = depth[i]
            k = (1 - step(0.02, 0.055, d)) * 0.8 + 0.02
            return (x, float(mouth_line(x)) + (0.004 if up else -0.004), float(lip_front(x)) - d), (0.10 * k, 0.026 * k, 0.020 * k), False
        sheet(4, 25, wall, up == 0)

    def tooth(i, j):
        x = -0.175 + 0.35 * j / 48
        k = abs(x) / 0.048 % 1
        gap = math.exp(-((k if k < 0.5 else 1 - k) / 0.09) ** 2)
        y = MOUTH_Y + [0.080, 0.050, 0.017, -0.016, -0.016][i]
        dz = [-0.012, 0, 0.006, 0, -0.05][i]
        k = [(0.03, 0.008, 0.007), (0.10, 0.045, 0.035), (0.34, 0.29, 0.22), (0.30, 0.25, 0.19), (0.04, 0.03, 0.02)][i]
        shade = 0.5 * (1 - 0.6 * gap) * (1 - 0.92 * (x / 0.175) ** 2)
        return (x, y, 0.643 - 2.4 * x * x + dz - 0.010 * gap), tuple(q * shade for q in k), True
    sheet(5, 49, tooth, True)

    def throat(i, j):
        """A dark stop, so that no light from behind the head shows through the corners."""
        x = -0.300 + 0.60 * j / 16
        # A bowl: its sides come forward to the cheeks, and its lower half goes along with the jaw.
        z = np.interp(abs(x), [0, 0.20, 0.300], [0.55, 0.46, 0.495]) - [0.05, 0.02, 0, 0.01, 0.03][i]
        return (x * [0.95, 1, 1, 0.92, 0.80][i], MOUTH_Y + [0.11, 0.05, 0.0, -0.07, -0.15][i], float(z)), (0.004, 0.0015, 0.0012), i < 3
    sheet(5, 17, throat, True)

    return np.array(v, np.float64), triangles(f), np.array(c), np.array(bone)


def warp_bag(v, bone, mood):
    return np.where(bone[:, None], v, warp(v, **mood))


def eye_mesh():
    """The right eyeball: only the front half, with a cornea."""
    a = np.concatenate([np.linspace(0, 0.62, 9), np.linspace(0.75, 1.9, 8)])
    n = 28
    v, f, uv = [EYE + [0, 0, EYE_R + 0.010]], [], [(0.5, 0.5)]
    for i, t in enumerate(a[1:]):
        bulge = 0.010 * np.clip(1 - (t / 0.52) ** 2, 0, 1)
        for b in np.arange(n) / n * 2 * np.pi:
            d = np.array([np.sin(t) * np.cos(b), np.sin(t) * np.sin(b), np.cos(t)])
            v.append(EYE + d * (EYE_R + bulge))
            uv.append((0.5 + 0.48 * t / 1.9 * np.cos(b), 0.5 - 0.48 * t / 1.9 * np.sin(b)))
        k = 1 + i * n
        for j in range(n):
            j2 = (j + 1) % n
            f.append((0, k + j, k + j2) if i == 0 else (k - n + j, k + j, k + j2, k - n + j2))
    return np.array(v), triangles(f), np.array(uv)


def paint_eye(size):
    """Iris and white, as a round picture whose radius is the angle from the pupil."""
    y, x = np.mgrid[0:size, 0:size]
    x, y = (x + 0.5) / size * 2 - 1, (y + 0.5) / size * 2 - 1
    t = np.hypot(x, y) / 0.96 * 1.9
    b = np.arctan2(y, x)
    ring = np.stack([np.cos(b) * 3, np.sin(b) * 3, t * 1.2], -1).reshape(-1, 3)
    fib = (0.5 + 0.5 * noise(ring, (4.5, 4.5, 1.0), 41, 3)).reshape(size, size)
    veins = noise(np.stack([x * 9, y * 9, 0 * x], -1).reshape(-1, 3), 1.6, 43, 4).reshape(size, size)
    white = np.array([0.350, 0.266, 0.200]) * (1 - 0.10 * step(0.7, 1.4, t))[..., None]
    white = white * (1 - np.exp(-(veins / 0.05) ** 2)[..., None] * step(0.6, 1.2, t)[..., None] * np.array([0.05, 0.22, 0.22]))
    gold = np.array([0.60, 0.44, 0.27]) * (0.55 + 0.7 * fib)[..., None] * (1.15 - 0.45 * step(0.13, 0.30, t))[..., None]
    gold = gold * (1 + 0.5 * np.exp(-((t - 0.15) / 0.04) ** 2))[..., None]
    k = step(0.375, 0.440, t)[..., None]
    c = gold * (1 - k) + white * k
    c = c * (1 - 0.42 * np.exp(-((t - 0.405) / 0.035) ** 2))[..., None]
    c = c * (step(0.095, 0.135, t))[..., None] + 0.004
    # The upper lid's shade.
    return c * (1 - 0.40 * step(0.10, -0.38, y))[..., None]


def face_labels(v, t):
    m = v[t].mean(1)
    x, y, z = np.abs(m[:, 0]), m[:, 1], m[:, 2]
    q = m.astype(np.float32).copy()
    q[:, 0] = -x
    lab = np.zeros(len(t), int)
    under = JAW_Y(z) - y > 0.035 + 0.10 * step(0.1, -0.3, z)
    lab[under] = 1
    lab[(z < -0.02) & (~under)] = 2
    lab[(under | (y < 4.95)) & (z < -0.22)] = 3
    fn = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    fn[:, 0] *= np.where(m[:, 0] < 0, 1, -1)
    back = fn @ unit([0.90, -0.1, 0.42]) > 0
    for s, k in ((m[:, 0] < 0, 4), (m[:, 0] >= 0, 5)):
        lab[(ear(q) < 0.012) & s] = k
        lab[(ear(q) < 0.012) & s & back] = k + 3
    lab[in_mouth(m)] = 6
    return smooth_labels(t, lab, 8, keep=(6,))


def cached(name, make):
    """Long steps are kept in the work directory. Delete the files there to start over."""
    path = os.path.join(WORK, name + '.npz')
    if '--fresh' not in ARGS and os.path.exists(path):
        d = np.load(path)
        return [d[k] for k in d.files]
    out = make()
    np.savez(path, *out)
    return list(out)


def texel_shade(fn_normal, v, tri, uv, n, size, detail=None, reach=0.03):
    """For every covered texel: its place on the sculpt and the normal map's value there."""
    hit, bary = raster(uv, tri, size)
    on = hit >= 0
    t, w = hit[on], bary[on].astype(np.float64)
    p = (v[tri[t]] * w[:, :, None]).sum(1)
    fr = frames(v, tri, uv, n, t, w)
    q, g = fn_normal(p, fr[:, :, 2])
    if detail is not None:
        g = detail(q, g)
    m = np.linalg.solve(fr + 1e-6 * np.eye(3), g[:, :, None])[:, :, 0]
    m /= np.maximum(np.linalg.norm(m, axis=1, keepdims=True), 1e-9)
    bad = m[:, 2] < 0.05
    m[bad] = [0, 0, 1]
    img = np.zeros((size, size, 3))
    img[on] = m * 0.5 + 0.5
    return on, q, g, img


def bumpy(height, eps):
    """Tilts normals by a fine height field."""
    def go(p, n):
        g = np.zeros_like(n)
        h0 = height(p)
        for a in np.eye(3):
            g += ((height(p + a * eps) - h0) / eps)[:, None] * a
        g -= (g * n).sum(1, keepdims=True) * n
        out = n - g
        return out / np.linalg.norm(out, axis=1, keepdims=True)
    return go


def skin_relief(p):
    """Pores and fine lines; longer hair strokes on scalp and brows."""
    x, y, z = np.abs(p[:, 0]), p[:, 1], p[:, 2]
    pores = -0.0007 * np.clip(noise(p, 75, 51) - 0.25, 0, 1) - 0.0004 * noise(p, 34, 52, 2)
    brow = step(5.90, 6.05, y) * (z > 0.3)
    lines = 0.0004 * brow * np.cos(2 * np.pi * (y + 0.012 * np.sin(x * 9)) / 0.085)
    hair = hair_mask(p) * 0.004 * noise(p, (55, 7, 55), 53, 2)
    b = brow_mask(p) * 0.004 * noise(np.stack([x * 30 - y * 38, x * 16 + y * 10, z * 0], 1), 1.0, 54, 2)
    return pores * (1 - hair_mask(p)) + lines + hair + b


# ---------------------------------------------------------------- finished arms and knives


def arm_low():
    lo = np.minimum.reduce([SHOULDER, ELBOW, WRIST, GRIP]) - 0.75
    hi = np.maximum.reduce([SHOULDER, ELBOW, WRIST, GRIP]) + 0.9
    v, f = surface(limb_sdf, lo, hi, 0.012)
    v, t = reduce_to(v, f, 90000)
    q = (v - WRIST) @ HAND_AXES.T
    care = 0.08 + 0.55 * step(-0.1, 0.25, q[:, 0])
    # Skin pressed against the handle cannot be seen.
    grip = np.hypot(q[:, 0] - 0.72, q[:, 2] - 0.20)
    care = np.where((grip < 0.17) & (np.abs(q[:, 1]) < 0.5), 0.0, care)
    v, t = reduce_to(v, t, 5600, care)
    # The top of the arm stays inside the sleeve, where it could only push through the cloth.
    keep = (v[t].mean(1) - SHOULDER) @ UP_DIR > 1.15
    t = t[keep]
    used = np.unique(t)
    new = np.full(len(v), -1)
    new[used] = np.arange(len(used))
    return v[used], new[t]


def arm_labels(v, t):
    m = v[t].mean(1)
    n = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    q, k = (m - WRIST) @ HAND_AXES.T, n @ HAND_AXES.T
    lab = np.where(q[:, 1] * 0.5 + q[:, 2] > 0, 0, 1)
    lab = np.where((m - ELBOW) @ unit(UP_DIR + FORE_DIR) < 0, lab + 14, lab)
    hand = q[:, 0] > 0.02
    lab[hand] = np.where(k[hand][:, 2] < 0, 2, 3)
    rows = FINGERS + [THUMB]
    d = np.stack([path(q.astype(np.float32), pts, r) for pts, r in rows], 1)
    for i in range(5):
        pts = rows[i][0]
        mine = hand & (d.argmin(1) == i) & (d.min(1) < 0.02)
        if i < 4:
            mine &= (q[:, 0] > 0.86 - 0.03 * i) | (q[:, 2] > 0.12)
            out = k[:, 0] * (q[:, 0] - 0.72) + k[:, 2] * (q[:, 2] - 0.20) > 0
        else:
            mine &= q[:, 1] > 0.40
            out = k[:, 2] - 0.4 * k[:, 0] > 0
        lab[mine] = np.where(out, 4 + i * 2, 5 + i * 2)[mine]
    return smooth_labels(t, lab, 5)


def smooth_labels(t, lab, rounds, keep=()):
    """Single triangles on the wrong side of a border would become slivers of their own."""
    edge = {}
    for i, (a, b, c) in enumerate(t.tolist()):
        for e in ((a, b), (b, c), (c, a)):
            edge.setdefault((min(e), max(e)), []).append(i)
    pairs = np.array([p for p in edge.values() if len(p) == 2])
    for _ in range(rounds):
        votes = np.zeros((len(t), lab.max() + 1))
        np.add.at(votes, (pairs[:, 0], lab[pairs[:, 1]]), 1)
        np.add.at(votes, (pairs[:, 1], lab[pairs[:, 0]]), 1)
        lab = np.where((votes.max(1) >= 2) & ~np.isin(lab, keep), votes.argmax(1), lab)
    return lab


def blade_edge(s):
    """Where the cutting edge runs across the blade: tapering evenly, then in a long curve up to the point."""
    s = np.clip(s, 0, 1)
    return WIDE * (1 - 0.62 * s) - WIDE * 1.38 * np.clip((s - 0.52) / 0.48, 0, 1) ** 2


def blade_ridge(s):
    """The line between the flat and the bevel."""
    return -WIDE + 0.56 * (blade_edge(s) + WIDE)


def knife_parts():
    """Slim blade with a straight spine: a flat and a bevel on each side. One label per facet."""
    n = 30
    s = np.concatenate([np.linspace(0, 0.70, 8, endpoint=False), np.linspace(0.70, 1, n - 8)])
    spine = np.full(n, -WIDE)
    edge = blade_edge(s)
    half = 0.030 * (1 - 0.45 * s)
    ridge = blade_ridge(s)
    along = NECK + BLADE * s
    # A short neck joins the blade to the handle.
    s2 = np.concatenate([[HANDLE / 2 - 0.05, NECK], along])
    def col(a, b):
        return np.concatenate([[a, a], b])
    sp, ed, rd = col(-0.085, spine), col(0.055, edge), col(0.0, ridge)
    th = col(0.026, half)
    none = th * 0
    strips = [((sp, th), (rd, th)), ((rd, th), (ed, none)), ((ed, none), (rd, -th)), ((rd, -th), (sp, -th)), ((sp, -th), (sp, th))]
    v, t, lab = [], [], []
    for k, (a, b) in enumerate(strips):
        m = len(v)
        for i in range(len(s2)):
            for f, p in (a, b):
                v.append(GRIP + s2[i] * T + f[i] * F + p[i] * P)
        for i in range(len(s2) - 1):
            # The step from neck to heel is one clean corner.
            q = (m + 2 * i, m + 2 * i + 1, m + 2 * i + 3, m + 2 * i + 2)
            t += [(q[0], q[1], q[2]), (q[0], q[2], q[3])]
            lab += [20 + k] * 2
    return np.array(v), np.array(t), np.array(lab)


def facing_out(v, t, lab, mid):
    """Turns whole facets so that they face away from `mid`."""
    for k in np.unique(lab):
        i = lab == k
        n = np.cross(v[t[i, 1]] - v[t[i, 0]], v[t[i, 2]] - v[t[i, 0]])
        if (n * (v[t[i]].mean(1) - mid)).sum() < 0:
            t[i] = t[i][:, ::-1]
    return t


def paint_wood(p):
    q = (p - GRIP) @ HAND_AXES.T
    grain = noise(q, (26, 1.6, 26), 61, 3)
    fine = noise(q, (90, 5, 90), 62, 2)
    c = np.array([0.50, 0.325, 0.175]) * (1 + 0.28 * grain + 0.12 * fine)[:, None]
    horn = step(HANDLE / 2 - FERRULE - 0.004, HANDLE / 2 - FERRULE + 0.004, q[:, 1])
    c = c * (1 - horn[:, None]) + horn[:, None] * np.array([0.20, 0.115, 0.055])
    return np.clip(c, 0, 1), 0.52 + 0.1 * fine - 0.12 * horn


def paint_steel(p):
    q = (p - GRIP) @ HAND_AXES.T
    polish = noise(q, (60, 1.2, 60), 63, 3)
    # The flat is darker than the polished bevel.
    line = blade_ridge((q[:, 1] - NECK) / BLADE)
    hard = step(line - 0.006, line + 0.006, q[:, 0])
    c = (np.array([0.52, 0.525, 0.54]) + 0.26 * hard[:, None]) * (1 + 0.05 * polish)[:, None]
    return np.clip(c, 0, 1), 0.27 - 0.09 * hard + 0.05 * polish


def nearest_surface(v, tri, extra=None):
    """Like sculpt_normal, for a sculpt that is a mesh. Also carries the sculpt's own coordinates along."""
    from mathutils.bvhtree import BVHTree
    tree = BVHTree.FromPolygons(v.tolist(), tri.tolist(), all_triangles=True)
    n = normals_of(v, tri)
    def go(p, pn):
        where, which = np.zeros_like(p), np.zeros(len(p), int)
        for i, a in enumerate(p.tolist()):
            hit = tree.find_nearest(a)
            where[i], which[i] = hit[0], hit[2]
        a, b, c = (v[tri[which, k]] for k in range(3))
        ab, ac, ap = b - a, c - a, where - a
        d00, d01, d11 = (ab * ab).sum(1), (ab * ac).sum(1), (ac * ac).sum(1)
        d20, d21 = (ap * ab).sum(1), (ap * ac).sum(1)
        den = np.maximum(d00 * d11 - d01 * d01, 1e-12)
        w1, w2 = (d11 * d20 - d01 * d21) / den, (d00 * d21 - d01 * d20) / den
        w = np.stack([1 - w1 - w2, w1, w2], 1)[:, :, None]
        g = (n[tri[which]] * w).sum(1)
        g /= np.maximum(np.linalg.norm(g, axis=1, keepdims=True), 1e-9)
        bad = (g * pn).sum(1) < 0.3
        g[bad] = pn[bad]
        go.rest = (extra[tri[which]] * w).sum(1) if extra is not None else where
        return where, g
    return go


def blurred(img, sigma):
    """Gaussian blur along both axes of a picture."""
    k = np.exp(-(np.arange(-int(3 * sigma), int(3 * sigma) + 1) / sigma) ** 2 / 2)
    k /= k.sum()
    for axis in (0, 1):
        img = sum(w * np.roll(img, i - len(k) // 2, axis) for i, w in enumerate(k))
    return img


def calmed(rough, on, normal, sigma):
    """Roughness raised by how much the normals around each texel differ."""
    full = np.zeros((*on.shape, 4))
    full[on, :3], full[on, 3] = normal, 1
    mean = blurred(full, sigma)[on]
    mean = np.linalg.norm(mean[:, :3], axis=1) / np.maximum(mean[:, 3], 1e-6)
    return np.clip(rough ** 4 + np.clip(2 * (1 - mean), 0, 0.45), 0, 1) ** 0.25


class Atlas:
    """Several meshes that share one set of pictures."""

    def __init__(self, name, gain):
        self.name, self.gain, self.items = name, gain, []

    def add(self, key, v, t, lab, material, normal, paint, relief=None, n=None, free=None, calm=False):
        """`free`: which part of the contact shade to leave out. `calm`: dull the places where the surface turns
        quickly, which would glitter from afar."""
        self.items.append(dict(key=key, v=v, t=t, lab=lab, material=material, normal=normal, paint=paint, relief=relief, n=normals_of(v, t) if n is None else n, free=free, calm=calm))

    def lay_out(self):
        off = np.cumsum([0] + [len(i['v']) for i in self.items])
        v = np.concatenate([i['v'] for i in self.items])
        t = np.concatenate([i['t'] + o for i, o in zip(self.items, off)])
        lab = np.concatenate([i['lab'] for i in self.items])
        idx, tri, uv = unwrap(v, t, lab, self.gain)
        uv[:, 1] = 1 - uv[:, 1]
        owner = np.searchsorted(off, idx, 'right') - 1
        for k, it in enumerate(self.items):
            mine = np.nonzero(owner == k)[0]
            new = np.full(len(idx), -1)
            new[mine] = np.arange(len(mine))
            rows = owner[tri[:, 0]] == k
            it.update(idx=idx[mine] - off[k], tri=new[tri[rows]], uv=uv[mine])

    def bake(self, size, shade):
        """shade: {key: occlusion picture}. Colour and roughness at full size, all at once."""
        col, orm, nrm = (np.zeros((size, size, 3)) for _ in range(3))
        self.free = np.zeros((size, size))
        filled = np.zeros((size, size), bool)
        for it in self.items:
            on, q, g, m = texel_shade(it['normal'], it['v'][it['idx']], it['tri'], it['uv'], it['n'][it['idx']], size,
                                      it['relief'] and bumpy(it['relief'], 0.004))
            c, r, metal = (*it['paint'](q), 0.0)[:3]
            if it['calm']:
                r = calmed(r, on, g, size / 256)
            if it['free']:
                self.free[on] = it['free'](q)
            nrm[on] = m[on]
            col[on] = np.clip(c / np.array(MATERIALS[it['material']]['tint']), 0, 1)
            orm[on] = np.stack([np.ones(len(r)), r, np.full(len(r), metal)], 1)
            filled |= on
            clock(f"{self.name} {it['key']}")
        self.filled, self.col, self.orm, self.nrm = filled, col, orm, nrm


def occlusion(atlases, others, size, samples=48):
    """Bakes soft contact shade for whole atlases, with every part of the man in place."""
    scene = bpy.context.scene
    scene.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == 'METAL'
    scene.cycles.device = 'GPU'
    scene.cycles.samples = samples
    scene.world = bpy.data.worlds.new('w')
    scene.world.light_settings.distance = 1.6
    scene.render.bake.margin = 8
    scene.render.bake.use_selected_to_active = False
    made = [to_object('shade', v, t) for v, t in others]
    jobs, out = {}, {}
    for at in atlases:
        v = np.concatenate([i['v'][i['idx']] for i in at.items])
        off = np.cumsum([0] + [len(i['idx']) for i in at.items])
        t = np.concatenate([i['tri'] + o for i, o in zip(at.items, off)])
        uv = np.concatenate([i['uv'] for i in at.items])
        n = np.concatenate([i['n'][i['idx']] for i in at.items])
        ob = to_object(at.name, v, t)
        ob.data.normals_split_custom_set_from_vertices([(a, -c, b) for a, b, c in n.tolist()])
        layer = ob.data.uv_layers.new(name='uv')
        layer.uv.foreach_set('vector', np.stack([uv[t.ravel(), 0], 1 - uv[t.ravel(), 1]], 1).astype(np.float32).ravel())
        im = bpy.data.images.new(at.name + '_ao', size, size, alpha=False, float_buffer=True, is_data=True)
        mat = bpy.data.materials.new(at.name)
        mat.use_nodes = True
        node = mat.node_tree.nodes.new('ShaderNodeTexImage')
        node.image = im
        mat.node_tree.nodes.active = node
        ob.data.materials.append(mat)
        made.append(ob)
        jobs[at.name] = (ob, im)
    for name, (ob, im) in jobs.items():
        # Sleeves slide and fall open, so their shade must not stay on the arms.
        for other, (cover, _) in jobs.items():
            cover.hide_render = name == 'arm' and other == 'coat'
        select(ob)
        # A busy graphics chip sometimes hands back a black picture without a word.
        for device in ('GPU', 'GPU', 'CPU'):
            scene.cycles.device = device
            bpy.ops.object.bake(type='AO', margin=8)
            px = np.zeros(size * size * 4, np.float32)
            im.pixels.foreach_get(px)
            out[name] = px.reshape(size, size, 4)[::-1, :, 0].astype(np.float64)
            if np.percentile(out[name], 90) > 0.5:
                break
            print(f'  occlusion {name}: black on the {device}, again')
        else:
            raise SystemExit(f'occlusion {name} stays black')
        clock(f'occlusion {name}')
    for ob in made:
        bpy.data.objects.remove(ob)
    return out


# ---------------------------------------------------------------- finished clothes


def even(w, t, rounds):
    """Lets weights flow to neighbours, so that no crease shows where two bones meet."""
    e = np.unique(np.sort(np.concatenate([t[:, [0, 1]], t[:, [1, 2]], t[:, [2, 0]]]), 1), axis=0)
    cnt = np.zeros((len(w), 1))
    np.add.at(cnt, e[:, 0], 1)
    np.add.at(cnt, e[:, 1], 1)
    for _ in range(rounds):
        acc = np.zeros_like(w)
        np.add.at(acc, e[:, 0], w[e[:, 1]])
        np.add.at(acc, e[:, 1], w[e[:, 0]])
        w = 0.5 * w + 0.5 * acc / np.maximum(cnt, 1)
    return w


def coat_weights(rest, lapel=False):
    """From the places the cloth had before it settled. Lapels never follow an arm."""
    s = rest.copy()
    right = s[:, 0] < 0
    s[:, 0] = -np.abs(s[:, 0])
    x, y = -s[:, 0], s[:, 1]
    up = (s - SHOULDER) @ UP_DIR
    off = oval(s.astype(np.float32), COAT_W(y), COAT_F(y), COAT_B(y))
    sleeve = step(-0.42, 0.60, up) * np.maximum(step(0.0, 0.30, off), step(3.25, 3.80, y)) * step(0.95, 1.45, x) * (not lapel)
    arm = arm_weights(s, True)
    for k in ('ClavicleR', 'Chest'):
        arm[:, BONE[k]] = 0
    arm /= np.maximum(arm.sum(1, keepdims=True), 1e-6)
    clav = 0.55 * step(0.45, 1.5, x) * step(2.9, 3.8, y)
    body = trunk_weights(s) * (1 - clav[:, None])
    body[:, BONE['ClavicleR']] += clav
    w = arm * sleeve[:, None] + body * (1 - sleeve[:, None])
    return np.where(right[:, None], w, flip_weights(w))


COTTON = np.array([0.470, 0.436, 0.446])
NAVY = np.array([0.0060, 0.0070, 0.0165])


def cotton_relief(p):
    """Thread and the small crumples of washed cotton."""
    return 0.0004 * noise(p, 46, 71, 2) + 0.0040 * noise(p, 4.5, 72, 2)


def hollows(v, t):
    """Per point, how deep it lies in a fold: 0 on the open cloth, 1 at the bottom of a clear crease."""
    e = np.zeros(len(v))
    d = soften(v, t, 60, e, 0.0, 1.0) - v
    return np.clip((d * normals_of(v, t)).sum(1) / 0.016, 0, 1)


def paint_cotton(p, rest, hollow=0):
    """`hollow`: see hollows(). Folds go grey-blue there instead of brown."""
    c = np.tile(COTTON, (len(p), 1)) * (1 + 0.035 * noise(p, 3.0, 74, 3) + 0.02 * noise(p, 40, 75, 2))[:, None]
    worn = np.clip(noise(p, (1.6, 1.0, 1.6), 76, 4) + 0.25 * step(2.9, 1.4, p[:, 1]), 0, 1)
    c *= 1 + worn[:, None] * (np.array([1.0, 0.92, 0.86]) - 1) * 0.7
    # The belly gets the least light. A little greyer on the shoulders.
    front = step(-0.1, 0.5, p[:, 2]) * step(2.0, 1.5, np.abs(p[:, 0]))
    c *= 1 + (front * step(3.1, 1.7, p[:, 1]))[:, None] * (np.array([1.03, 1.04, 1.06]) - 1)
    c *= 1 + (step(3.3, 3.9, p[:, 1]) * step(1.0, 1.5, np.abs(rest[:, 0])))[:, None] * (np.array([0.84, 0.83, 0.82]) - 1)
    s = rest.copy()
    s[:, 0] = -np.abs(s[:, 0])
    out = (s - SHOULDER) @ UP_DIR
    hem = to_hem(s)
    dash = 0.5 + 0.5 * np.sign(np.sin(np.arctan2(s[:, 2], (s - SHOULDER) @ unit([0.7, -0.68, 0])) * 70))
    stitch = np.exp(-((hem - 0.15) / 0.009) ** 2) * dash + 0.5 * np.exp(-((hem - 0.02) / 0.015) ** 2)
    off = oval(s.astype(np.float32), COAT_W(s[:, 1]), COAT_F(s[:, 1]), COAT_B(s[:, 1]))
    seam = np.exp(-((out - 0.42) / 0.012) ** 2) * step(-0.05, 0.05, np.maximum(off, s[:, 1] - 3.3))
    c *= (1 - 0.14 * np.clip(np.maximum(stitch, 0.5 * seam), 0, 1))[:, None]
    c *= 1 + np.reshape(hollow, (-1, 1)) * (np.array([0.80, 0.83, 0.90]) - 1)
    return np.clip(c, 0, 1), np.full(len(p), 0.92)


def paint_band(p, rest):
    c, r = paint_cotton(p, np.tile([0, 9.0, 0], (len(p), 1)))
    u, s, top = rest.T
    # A thin dark seam on the outer wall: seen from behind and from the side, hidden from the front.
    piping = 0.94 * step(0.945, 0.975, u) * step(0.78, 0.66, top)
    c = c * 1.03 * (1 - piping[:, None]) + piping[:, None] * np.array([0.022, 0.026, 0.05])
    return np.clip(c, 0, 1), r


def paint_apron(p):
    c = np.tile(NAVY, (len(p), 1)) * (1 + 0.16 * noise(p, 2.5, 77, 3) + 0.10 * noise(p, (50, 8, 50), 78, 2))[:, None]
    return np.clip(c, 0, 1), np.full(len(p), 0.80)


def paint_cap(p):
    base = p[:, 1] - 0.105 * (p[:, 2] - CAP_Z)
    # Its brim gets less light than its top, and looks just as bright in the picture.
    c = np.tile(COTTON * [1.0, 0.985, 0.88], (len(p), 1)) * (1 + 0.03 * noise(p, 4, 79, 3) + 0.28 * step(6.42, 6.22, base) - 0.10 * step(6.5, 6.85, base))[:, None]
    c *= (1 - 0.14 * np.exp(-((base - 6.330) / 0.022) ** 2))[:, None]
    # Nobody should see light inside it.
    c *= (1 - 0.85 * step(0.715, 0.695, np.hypot(p[:, 0], (p[:, 2] - CAP_Z) * 0.97)) * step(6.55, 6.45, base))[:, None]
    return np.clip(c, 0, 1), np.full(len(p), 0.92)


def coat_low():
    sv, rv, st = cached('coat_sim', coat_sim)
    s = sv.copy()
    s[:, 0] = -np.abs(s[:, 0])
    r = rv.copy()
    r[:, 0] = -np.abs(r[:, 0])
    hem = to_hem(r)
    care = np.maximum(0.30, 0.85 * step(0.16, 0.02, hem))
    care = np.where(((rv[:, 1] < 1.25) | (rv[:, 1] > 4.35)), 0.0, care)
    v, t = reduce_to(sv, st, 11600, care)
    return v, t, rv[nearest(sv, v)]


def coat_labels(v, t, rest):
    m, r = v[t].mean(1), rest[t].mean(1)
    s = r * [1, 1, 1]
    s[:, 0] = -np.abs(r[:, 0])
    out = (s - SHOULDER) @ UP_DIR
    off = oval(s.astype(np.float32), COAT_W(s[:, 1]), COAT_F(s[:, 1]), COAT_B(s[:, 1]))
    sleeve = (out > 0.42) & ((off > 0.02) | (s[:, 1] > 3.3))
    axis = SHOULDER + np.maximum(out, 0)[:, None] * UP_DIR
    lab = np.where(r[:, 2] > -0.03, 0, 1)
    lab[sleeve] = np.where(r[:, 2] > axis[:, 2], 2, 3)[sleeve] + np.where(r[:, 0] < 0, 0, 2)[sleeve]
    n = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    sm = m.copy()
    sm[:, 0] = -np.abs(sm[:, 0])
    ax = SHOULDER + ((sm - SHOULDER) @ UP_DIR)[:, None] * UP_DIR
    g = sm - ax
    ns = n.copy()
    ns[:, 0] *= np.where(m[:, 0] < 0, 1, -1)
    inside = sleeve & (to_hem(s) < 0.13) & ((ns * g).sum(1) < 0)
    lab[inside] = 6
    return smooth_labels(t, lab, 8)


def cap_low():
    v, f = surface(cap_sdf, (-1, 5.7, -1.15), (1, 7.0, 1.0), 0.016)
    return reduce_to(v, f, 1900)


def cap_labels(v, t):
    m = v[t].mean(1)
    n = np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]])
    n /= np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    side = np.where(m[:, 2] > CAP_Z, 0, 1)
    out = (n * (m - [0, 0, CAP_Z]) * [1, 0, 1]).sum(1) > 0
    lab = np.where(n[:, 1] > 0.75, 2, np.where(out, side, 3))
    lab[(m[:, 1] < 6.6) & (lab == 2)] = side[(m[:, 1] < 6.6) & (lab == 2)]
    return smooth_labels(t, lab, 5)


def shade_in(col, ao, tint, k):
    """Part of the contact shade goes into the colour, because direct light ignores occlusion maps."""
    d = np.clip((1 - ao) * k, 0, 1)[..., None]
    return col * (1 - d * (1 - np.array(tint)))


def build():
    clock('start')
    big = 1024 if '--fast' in ARGS else 2048
    half = big // 2
    face = Atlas('face', {0: 1.0, 1: 0.40, 2: 0.55, 3: 0.35, 4: 1.05, 5: 1.05, 6: 0.25, 7: 0.5, 8: 0.5})
    arm = Atlas('arm', {0: 0.62, 1: 0.55, 14: 0.34, 15: 0.34, 2: 1.0, 3: 0.8, **{4 + i * 2: 1.1 for i in range(5)},
                        **{5 + i * 2: 0.62 for i in range(5)}, 30: 0.8, 31: 0.8, 32: 0.6, 20: 0.75, 21: 0.75, 22: 0.75, 23: 0.75, 24: 0.35})
    coat = Atlas('coat', {0: 1.0, 1: 0.9, 2: 1.0, 3: 0.95, 4: 1.0, 5: 0.95, 6: 0.4, 10: 1.05, 11: 0.35, 12: 1.05, 13: 0.35,
                          20: 0.30, 21: 0.22, 30: 1.2, 31: 1.1, 32: 0.8, 33: 0.3})
    fv, ft = cached('face_low', head_low)
    face.add('face', fv, ft, face_labels(fv, ft), 'Skin', head_shape, paint_face, skin_relief, head_normals(fv, ft), lambda p: 0.60 * neck_mask(p), True)
    face.lay_out()
    clock('face laid out')

    av, at = cached('arm_low', arm_low)
    arm.add('arm', av, at, arm_labels(av, at), 'SkinArm', sculpt_normal(limb_sdf, 0.02), paint_arm, lambda p: 1.3 * skin_arm(p))
    hv, hf = surface(handle_sdf, GRIP - 0.8, GRIP + 0.8, 0.012)
    hv, ht = reduce_to(hv, hf, 420)
    hq = (hv[ht].mean(1) - GRIP) @ HAND_AXES.T
    arm.add('handle', hv, ht, np.where(np.abs(hq[:, 1]) > HANDLE / 2 - 0.004, 32, np.where(hq[:, 2] > 0, 30, 31)), 'Wood', sculpt_normal(handle_sdf, 0.02), paint_wood)
    kv, kt, kl = knife_parts()
    kt = facing_out(kv, kt, kl, GRIP + (NECK + BLADE / 2) * T)
    arm.add('blade', kv, kt, kl, 'Steel', lambda p, n: (p, n), lambda p: (*paint_steel(p), 1.0))
    arm.lay_out()
    clock('arm laid out')

    cv, ct, cr = cached('coat_low', coat_low)
    sv, rv, st = cached('coat_sim', coat_sim)
    look = nearest_surface(sv, st, np.concatenate([rv, hollows(sv, st)[:, None]], 1))
    coat.add('coat', cv, ct, coat_labels(cv, ct, cr), 'Cloth', look, lambda p: paint_cotton(p, look.rest[:, :3], look.rest[:, 3]), cotton_relief)
    for key, side, lift, k in (('right', -1, 0.035, 10), ('left', 1, 0.075, 12)):
        bv, bf, _ = collar_band(side, 64, 4, lift)
        hv2, hf2, huv = collar_band(side, 300, 16, lift)
        bt = triangles(bf)
        # At the open ends a normal would lean over.
        bn = normals_of(bv, bt).reshape(64, -1, 3)
        bn[0], bn[-1] = bn[1], bn[-2]
        col_of = bt % (len(bv) // 64)
        under = ((col_of >= 3) | (col_of == 0)).all(1)
        look2 = nearest_surface(hv2, triangles(hf2), np.stack([huv[:, 1], huv[:, 0], np.tile(((np.arange(30) < 16) * 1.0), 300)], 1))
        coat.add(key, bv, bt, np.where(under, k + 1, k), 'Cloth', look2, (lambda l: lambda p: paint_band(p, l.rest))(look2), cotton_relief, bn.reshape(-1, 3))
    rows = [1.48, 1.455, 1.40, 1.29, 1.18, 1.125, 1.05, 0.97, 0.5, -0.5, -1.8, -3.4, -5.2, -7]
    pv, pf, _ = apron_mesh(64, rows)
    hp, hpf, _ = apron_mesh(400, np.concatenate([np.linspace(1.48, 0.95, 40), np.linspace(0.9, -7, 50)]))
    pt = triangles(pf)
    coat.add('apron', pv, pt, np.where(pv[pt].mean(1)[:, 2] > -0.02, 20, 21), 'Apron', nearest_surface(hp, triangles(hpf)), paint_apron)
    qv, qt = cached('cap_low', cap_low)
    coat.add('cap', qv, qt, cap_labels(qv, qt) + 30, 'Cap', sculpt_normal(cap_sdf, 0.03), paint_cap, cotton_relief)
    coat.lay_out()
    clock('coat laid out')

    flip = np.array([-1, 1, 1])
    solids = [(av * flip, at[:, ::-1])]
    ao = occlusion([face, arm, coat], solids, half, 24 if '--fast' in ARGS else 96)
    for atlas in (face, arm, coat):
        atlas.bake(big if atlas is not arm else half, ao)
    images = {}
    for atlas, shade, k in ((face, (0.50, 0.32, 0.28), 0.42), (arm, (0.48, 0.28, 0.23), 0.45), (coat, (0.36, 0.36, 0.40), 0.50)):
        a = ao[atlas.name]
        size = atlas.col.shape[0]
        fine = np.repeat(np.repeat(a, size // half, 0), size // half, 1) if size > half else a
        if size > half:
            fine = (fine + np.roll(fine, 1, 0) + np.roll(fine, 1, 1) + np.roll(fine, (1, 1), (0, 1))) / 4
        fine = np.maximum(fine, 0.25)
        fine = fine + (1 - fine) * atlas.free
        atlas.orm[..., 0] = fine
        col = spread(shade_in(atlas.col, fine, shade, k), atlas.filled)
        nrm, orm = spread(atlas.nrm, atlas.filled), spread(atlas.orm, atlas.filled)
        full = np.ones((size, size), bool)
        small = lambda img: halve(img, full)[0]
        n = atlas.name
        if atlas is coat:
            images[n] = save(n, srgb(small(col)), 86)
            images[n + '_n'] = save(n + '_n', nrm, 84)
            images[n + '_orm'] = save(n + '_orm', small(orm), 76)
        elif atlas is face:
            images[n] = save(n, srgb(col), 88)
            images[n + '_n'] = save(n + '_n', nrm, 84)
            images[n + '_orm'] = save(n + '_orm', small(orm), 78)
        else:
            images[n] = save(n, srgb(col), 88)
            images[n + '_n'] = save(n + '_n', nrm, 88)
            images[n + '_orm'] = save(n + '_orm', small(orm), 78)
        clock('saved ' + n)
    images['eye'] = save('eye', srgb(paint_eye(256)), 92)
    return assemble(face, arm, coat), images


def skin_arm(p):
    return -0.0007 * np.clip(noise(p, 70, 55) - 0.25, 0, 1) - 0.0007 * noise(p, 24, 56, 3)


def assemble(face, arm, coat):
    groups = {}
    it = face.items[0]
    v, t, idx, tri, uv = it['v'], it['t'], it['idx'], it['tri'], it['uv']
    rest = warp(v, **REST)
    nr = normals_of(rest, t)
    morphs = {}
    for k, m in MOODS.items():
        w = warp(v, **m)
        morphs[k] = ((w - rest)[idx], (normals_of(w, t) - nr)[idx])
    w = head_weights(rest)[idx]
    hair = hair_mask(v[idx][tri].mean(1)) > 0.5
    prims = []
    for name, rows in (('Skin', ~hair), ('Hair', hair)):
        used = np.unique(tri[rows])
        new = np.full(len(idx), -1)
        new[used] = np.arange(len(used))
        prims.append(part('Face' + name, name, rest[idx][used], new[tri[rows]], w[used], uv=uv[used], n=it['n'][idx][used],
                          morphs={k: (a[used], b[used]) for k, (a, b) in morphs.items()}))
    tv, tt, tc, bone = mouth_bag()
    still = warp_bag(tv, bone, REST)
    n0 = normals_of(still, tt)
    tm = {}
    for k, m in MOODS.items():
        q = warp_bag(tv, bone, m)
        tm[k] = (q - still, normals_of(q, tt) - n0)
    teeth = part('Teeth', 'Mouth', still, tt, rig_weights(len(still), Head=1), n=n0, morphs=tm)
    teeth['color'] = tc
    groups['Face'] = [*prims, teeth]
    ev, et, euv = eye_mesh()
    e = part('EyeballR', 'Eye', ev, et, rig_weights(len(ev), EyeR=1), uv=euv)
    groups['Eyes'] = [join(e, mirrored(e, 'EyeballL'))]

    def piece(it, name, material, weights, n=None):
        i = it['idx']
        return part(name, material, it['v'][i], it['tri'], weights[i], uv=it['uv'], n=it['n'][i])

    a, h, b = arm.items
    pa = piece(a, 'ArmR', 'SkinArm', even(arm_weights(a['v']), a['t'], 3))
    ph = piece(h, 'HandleR', 'Wood', rig_weights(len(h['v']), KnifeR=1))
    pb = piece(b, 'BladeR', 'Steel', rig_weights(len(b['v']), KnifeR=1))
    groups['Arms'] = [join(pa, mirrored(pa, 'ArmL'))]
    groups['Knives'] = [join(ph, mirrored(ph, 'HandleL')), join(pb, mirrored(pb, 'BladeL'))]
    c, right, left, apron, cap = coat.items
    _, _, cr = cached('coat_low', coat_low)
    jacket = [piece(c, 'Jacket', 'Cloth', even(coat_weights(cr), c['t'], 6))]
    for k in (right, left):
        jacket.append(piece(k, 'Band', 'Cloth', coat_weights(k['v'], True)))
    groups['Jacket'] = [join(*jacket)]
    groups['Apron'] = [piece(apron, 'Apron', 'Apron', trunk_weights(apron['v']))]
    groups['Cap'] = [piece(cap, 'Cap', 'Cap', rig_weights(len(cap['v']), Head=1))]
    for k in range(3):
        pivot, bv, bn, bt, bc = bump_ball(k)
        name = f'Bump{k + 1}'
        ball_ = part(name, 'Bump', bv, bt, None, n=bn, bone='Head')
        ball_.update(color=bc, pivot=pivot, holder=('Bump', BUMP_AT))
        groups[name] = [ball_]
    for k, ps in groups.items():
        print(f'  {k}: {sum(len(p["tri"]) for p in ps)} triangles')
    return groups


def save_blend(path, groups, images):
    """The same man as an editable file: armature, weights, shape keys and packed pictures."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    spot = lambda p: (p[0], -p[2], p[1])
    arm = bpy.data.objects.new('Chef', bpy.data.armatures.new('Chef'))
    scene.collection.objects.link(arm)
    select(arm)
    bpy.ops.object.mode_set(mode='EDIT')
    for k, (parent, at) in BONES.items():
        b = arm.data.edit_bones.new(k)
        b.head, b.tail = spot(at), spot(at + [0, 0.22, 0])
        if parent:
            b.parent = arm.data.edit_bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    pics = {}
    for k, file in images.items():
        pics[k] = im = bpy.data.images.load(file)
        im.name = k
        im.pack()
        if k.endswith(('_n', '_orm')):
            im.colorspace_settings.name = 'Non-Color'
    mats = {}
    for name, m in MATERIALS.items():
        mats[name] = mat = bpy.data.materials.new(name)
        mat.use_nodes = True
        tree, p = mat.node_tree, mat.node_tree.nodes['Principled BSDF']
        link, new = tree.links.new, tree.nodes.new
        p.inputs['Roughness'].default_value = m.get('rough', 0.8)
        p.inputs['Metallic'].default_value = m.get('metal', 0.0)
        tint = (*m.get('tint', [1, 1, 1]), 1)
        p.inputs['Base Color'].default_value = tint
        mix = new('ShaderNodeMix')
        mix.data_type, mix.blend_type = 'RGBA', 'MULTIPLY'
        mix.inputs['Factor'].default_value = 1
        mix.inputs['B'].default_value = tint
        if 'map' in m:
            t = new('ShaderNodeTexImage')
            t.image = pics[m['map']]
            link(t.outputs['Color'], mix.inputs['A'])
            link(mix.outputs['Result'], p.inputs['Base Color'])
        elif name in ('Mouth', 'Bump'):
            t = new('ShaderNodeVertexColor')
            t.layer_name = 'color'
            link(t.outputs['Color'], p.inputs['Base Color'])
        if 'map' in m and not m.get('plain'):
            t, n = new('ShaderNodeTexImage'), new('ShaderNodeNormalMap')
            t.image = pics[m['map'] + '_n']
            link(t.outputs['Color'], n.inputs['Color'])
            link(n.outputs['Normal'], p.inputs['Normal'])
            t, n = new('ShaderNodeTexImage'), new('ShaderNodeSeparateColor')
            t.image = pics[m['map'] + '_orm']
            link(t.outputs['Color'], n.inputs['Color'])
            link(n.outputs['Green'], p.inputs['Roughness'])
    for ps in groups.values():
        for q in ps:
            ob = to_object(q['name'], q['v'], q['tri'])
            me = ob.data
            layer = me.uv_layers.new(name='uv')
            uv = q['uv'][q['tri'].ravel()]
            layer.uv.foreach_set('vector', np.stack([uv[:, 0], 1 - uv[:, 1]], 1).astype(np.float32).ravel())
            me.normals_split_custom_set_from_vertices([(a, -c, b) for a, b, c in q['n'].tolist()])
            me.materials.append(mats[q['material']])
            if 'color' in q:
                at = me.color_attributes.new('color', 'FLOAT_COLOR', 'POINT')
                at.data.foreach_set('color', np.concatenate([q['color'], np.ones((len(q['v']), 1))], 1).astype(np.float32).ravel())
            if q['morphs']:
                ob.shape_key_add(name='Basis')
                for k, (d, _) in q['morphs'].items():
                    w = q['v'] + d
                    key = ob.shape_key_add(name=k)
                    key.value = 0
                    key.data.foreach_set('co', np.stack([w[:, 0], -w[:, 2], w[:, 1]], 1).astype(np.float32).ravel())
            ob.parent = arm
            if q['bone']:
                ob.vertex_groups.new(name=q['bone']).add(range(len(q['v'])), 1.0, 'REPLACE')
            else:
                for k, i in BONE.items():
                    g = None
                    lvl = np.round(q['w'][:, i], 2)
                    for x in np.unique(lvl):
                        if x > 0:
                            g = g or ob.vertex_groups.new(name=k)
                            g.add(np.nonzero(lvl == x)[0].tolist(), float(x), 'REPLACE')
            ob.modifiers.new('Armature', 'ARMATURE').object = arm
    bpy.ops.wm.save_as_mainfile(filepath=path, compress=True)


def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    groups, images = build()
    export(OUT, groups, images)
    if '--blend' in ARGS:
        save_blend(arg('--blend'), groups, images)


main()
