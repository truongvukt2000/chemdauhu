# The bowl of miso soup shown after a lost run. Everything is modelled here, nothing is imported.
#   blender -b -P tools/soup.py -- --view wide --size 2560x1280 --samples 384 --out soup.png
#   blender -b -P tools/soup.py -- --view tall --size 1080x1920 --samples 384 --out soup-tall.png
#   add --save art/Soup.blend to keep the scene
#   cwebp -q 93 -m 6 -sharp_yuv soup.png -o public/soup.webp   (and soup-tall)
# One Blender unit is 1 cm.
import math
import random
import sys

import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector, noise

args = sys.argv[sys.argv.index('--') + 1 :] if '--' in sys.argv else []
opt = {args[i].lstrip('-'): args[i + 1] for i in range(0, len(args) - 1, 2)}
VIEW = opt.get('view', 'wide')
WIDTH, HEIGHT = map(int, opt.get('size', '960x480').split('x'))
SAMPLES = int(opt.get('samples', 48))
random.seed(7)
rng = np.random.default_rng(int(opt.get('seed', 12)))
# Blender seeds its own noise with the clock.
noise.seed_set(int(opt.get('noise', 7)))

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
TALL = 6.75  # height of the bowl
LEVEL = TALL - 0.88  # height of the broth


def add(name, verts, faces, mat, smooth=True):
    me = bpy.data.meshes.new(name)
    me.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces])
    me.update()
    if smooth:
        me.shade_smooth()
    ob = bpy.data.objects.new(name, me)
    scene.collection.objects.link(ob)
    if mat:
        me.materials.append(mat)
    return ob


def paint(ob, colours):
    attr = ob.data.color_attributes.new('tint', 'FLOAT_COLOR', 'POINT')
    attr.data.foreach_set('color', np.asarray(colours, dtype=np.float32).ravel())


def bevel(ob, width, segments=3):
    m = ob.modifiers.new('bevel', 'BEVEL')
    m.width, m.segments = width, segments
    m.limit_method = 'ANGLE'
    return m


def lathe(name, profile, mat, segments=192):
    n = len(profile)
    a = np.linspace(0, 2 * np.pi, segments, endpoint=False)
    verts = [(r * math.cos(t), r * math.sin(t), z) for r, z in profile for t in a]
    faces = [
        (i * segments + j, i * segments + (j + 1) % segments, (i + 1) * segments + (j + 1) % segments, (i + 1) * segments + j)
        for i in range(n - 1)
        for j in range(segments)
    ]
    return add(name, verts, faces, mat)


def bezier(p, n):
    t = np.linspace(0, 1, n)[:, None]
    p = np.array(p, float)
    return (1 - t) ** 3 * p[0] + 3 * (1 - t) ** 2 * t * p[1] + 3 * (1 - t) * t**2 * p[2] + t**3 * p[3]


# ---------------------------------------------------------------- materials
class Mat:
    def __init__(self, name):
        self.m = bpy.data.materials.new(name)
        self.m.use_nodes = True
        self.t = self.m.node_tree
        self.t.nodes.clear()
        self.out = self.node('ShaderNodeOutputMaterial')

    def node(self, kind, **props):
        n = self.t.nodes.new(kind)
        inputs = props.pop('inputs', {})
        for k, v in props.items():
            setattr(n, k, v)
        for k, v in inputs.items():
            self.feed(n.inputs[k], v)
        return n

    def feed(self, socket, v):
        if isinstance(v, bpy.types.NodeSocket):
            self.t.links.new(v, socket)
        else:
            socket.default_value = v

    def principled(self, **inputs):
        names = {k.replace('_', ' '): v for k, v in inputs.items()}
        b = self.node('ShaderNodeBsdfPrincipled', inputs=names)
        self.feed(self.out.inputs['Surface'], b.outputs[0])
        return b

    def coords(self, scale=(1, 1, 1), kind='Object', rotation=(0, 0, 0)):
        c = self.node('ShaderNodeTexCoord')
        return self.node('ShaderNodeMapping', inputs={'Vector': c.outputs[kind], 'Scale': scale, 'Rotation': rotation}).outputs[0]

    def noise(self, vector, scale, detail=4, rough=0.55, distortion=0.0):
        return self.node(
            'ShaderNodeTexNoise',
            inputs={'Vector': vector, 'Scale': scale, 'Detail': detail, 'Roughness': rough, 'Distortion': distortion},
        ).outputs[0]

    def ramp(self, fac, stops):
        n = self.node('ShaderNodeValToRGB', inputs={'Fac': fac})
        e = n.color_ramp.elements
        while len(e) < len(stops):
            e.new(0.5)
        for el, (pos, col) in zip(e, stops):
            el.position = pos
            el.color = (*col, 1) if len(col) == 3 else col
        return n.outputs[0]

    def bump(self, height, strength, distance):
        return self.node('ShaderNodeBump', inputs={'Height': height, 'Strength': strength, 'Distance': distance}).outputs[0]


def grey(v):
    return (v, v, v)


def lacquer(name, colour, rough, shine=0.5, haze=0.2, gloss=0.5):
    m = Mat(name)
    # Hand-brushed lacquer is never perfectly flat, so its reflections wobble a little.
    wave = m.noise(m.coords(), 0.5, 2)
    m.principled(
        Base_Color=(*colour, 1), Roughness=rough, Coat_Weight=shine, Coat_Roughness=haze, Coat_IOR=1.5, Specular_IOR_Level=gloss, Normal=m.bump(wave, 0.05, 0.6)
    )
    return m.m


def wood():
    m = Mat('table')
    along = m.coords((0.035, 1, 1))
    broad = m.noise(along, 0.55, 5, 0.6, 0.6)
    fine = m.noise(m.coords((0.03, 1.5, 1)), 5.0, 6, 0.66)
    pores = m.noise(m.coords((0.22, 9, 1)), 3.0, 2, 0.5)
    colour = m.ramp(broad, [(0.3, (0.245, 0.16, 0.088)), (0.5, (0.3, 0.2, 0.113)), (0.7, (0.35, 0.24, 0.14))])
    dark = m.ramp(fine, [(0.34, grey(0.58)), (0.6, grey(1.0))])
    pits = m.ramp(pores, [(0.3, grey(0.62)), (0.42, grey(1.0))])
    mix = m.node('ShaderNodeMix', data_type='RGBA', blend_type='MULTIPLY', inputs={0: 1.0, 6: colour, 7: dark}).outputs[2]
    mix = m.node('ShaderNodeMix', data_type='RGBA', blend_type='MULTIPLY', inputs={0: 1.0, 6: mix, 7: pits}).outputs[2]
    rough = m.ramp(fine, [(0.2, grey(0.5)), (0.8, grey(0.36))])
    m.principled(Base_Color=mix, Roughness=rough, Normal=m.bump(fine, 0.25, 0.02))
    return m.m


def tofu():
    m = Mat('tofu')
    c = m.coords()
    grain = m.noise(c, 9, 6, 0.65)
    pits = m.ramp(m.noise(c, 3.4, 2, 0.4), [(0.26, grey(0)), (0.33, grey(1))])
    height = m.node('ShaderNodeMath', operation='ADD', inputs={0: grain, 1: pits}).outputs[0]
    m.principled(
        Base_Color=(0.7, 0.63, 0.56, 1),
        Roughness=0.34,
        Subsurface_Weight=1.0,
        Subsurface_Radius=(1.0, 0.7, 0.45),
        Subsurface_Scale=0.06,
        Coat_Weight=0.35,
        Coat_Roughness=0.16,
        Normal=m.bump(height, 0.16, 0.05),
    )
    return m.m


def onion():
    m = Mat('onion')
    tint = m.node('ShaderNodeVertexColor', layer_name='tint').outputs[0]
    fibres = m.noise(m.coords((1, 1, 0.25)), 14, 3)
    shade = m.ramp(fibres, [(0.3, grey(0.78)), (0.7, grey(1.1))])
    colour = m.node('ShaderNodeMix', data_type='RGBA', blend_type='MULTIPLY', inputs={0: 1.0, 6: tint, 7: shade}).outputs[2]
    m.principled(
        Base_Color=colour,
        Roughness=0.46,
        Subsurface_Weight=0.25,
        Subsurface_Radius=(0.9, 1.0, 0.5),
        Subsurface_Scale=0.03,
        Coat_Weight=0.18,
        Coat_Roughness=0.22,
        Normal=m.bump(fibres, 0.4, 0.03),
    )
    return m.m


def wakame():
    m = Mat('wakame')
    c = m.coords()
    n = m.noise(c, 2.2, 5, 0.6)
    colour = m.ramp(n, [(0.3, (0.006, 0.011, 0.005)), (0.7, (0.022, 0.034, 0.011))])
    glass = m.principled(Base_Color=colour, Roughness=0.2, Coat_Weight=1.0, Coat_Roughness=0.08, Normal=m.bump(m.noise(c, 6, 4), 0.35, 0.05))
    thin = m.node('ShaderNodeBsdfTranslucent', inputs={'Color': (0.05, 0.075, 0.012, 1)})
    both = m.node('ShaderNodeMixShader', inputs={0: 0.25, 1: glass.outputs[0], 2: thin.outputs[0]})
    m.feed(m.out.inputs['Surface'], both.outputs[0])
    return m.m


def sediment():
    # Miso never dissolves: pale clouds hang in clear amber stock.
    m = Mat('miso')
    c = m.coords()
    n = m.noise(c, 0.9, 7, 0.62, 0.8)
    colour = m.ramp(n, [(0.3, (0.7, 0.3, 0.07)), (0.5, (0.84, 0.43, 0.13)), (0.7, (0.92, 0.56, 0.22))])
    m.principled(Base_Color=colour, Roughness=0.9, Subsurface_Weight=1.0, Subsurface_Radius=(1.0, 0.55, 0.2), Subsurface_Scale=0.5)
    return m.m


def stock():
    # No refraction: light then reaches the clouds directly and the render stays clean.
    m = Mat('stock')
    fres = m.node('ShaderNodeFresnel', inputs={'IOR': 1.36})
    clear = m.node('ShaderNodeBsdfTransparent')
    shine = m.node('ShaderNodeBsdfGlossy', inputs={'Roughness': 0.03})
    mix = m.node('ShaderNodeMixShader', inputs={0: fres.outputs[0], 1: clear.outputs[0], 2: shine.outputs[0]})
    m.feed(m.out.inputs['Surface'], mix.outputs[0])
    # Miso hangs in the stock as clouds, never as a smooth colour.
    c = m.coords((1, 1, 0.7))
    cloud = m.noise(c, 0.85, 6, 0.6, 1.1)
    density = m.ramp(cloud, [(0.38, grey(0.05)), (0.54, grey(0.4)), (0.68, grey(1.0))])
    density = m.node('ShaderNodeMath', operation='MULTIPLY', inputs={0: density, 1: 6.0}).outputs[0]
    haze = m.node(
        'ShaderNodeVolumePrincipled',
        inputs={'Color': (0.97, 0.56, 0.21, 1), 'Density': density, 'Anisotropy': 0.35, 'Absorption Color': (0.94, 0.47, 0.14, 1)},
    )
    m.feed(m.out.inputs['Volume'], haze.outputs[0])
    return m.m


def glaze(name, colour, rough, speckle=0.0):
    m = Mat(name)
    base = (*colour, 1)
    if speckle:
        n = m.noise(m.coords(), 5, 4, 0.7)
        base = m.ramp(n, [(0.3, [v * (1 - speckle) for v in colour]), (0.6, colour)])
    m.principled(Base_Color=base, Roughness=rough, Coat_Weight=0.6, Coat_Roughness=0.12)
    return m.m


BLACK = lacquer('black lacquer', (0.004, 0.0036, 0.0032), 0.32, 0.4, 0.1, 0.25)
RED = lacquer('red lacquer', (0.1, 0.012, 0.005), 0.25, 1.0, 0.06)
TOFU, ONION, WAKAME = tofu(), onion(), wakame()

# ---------------------------------------------------------------- bowl
outer = bezier([(2.95, 0.62), (5.5, 1.2), (6.32, 3.0), (6.3, TALL)], 60)
# The wall keeps its thickness all the way down to a flat floor.
along = np.gradient(outer, axis=0)
along /= np.linalg.norm(along, axis=1)[:, None]
inner = (outer + np.stack([-along[:, 1], along[:, 0]], 1) * 0.22)[::-1]
inner = np.concatenate([inner[inner[:, 1] > 1.1], [(2.2, 1.0), (0.02, 0.98)]])
foot = [(0.01, 0.4), (2.6, 0.36), (2.72, 0.02), (2.82, -0.02), (3.0, 0.0), (3.1, 0.08), (3.0, 0.5)]
bowl = lathe('bowl', [*foot, *outer], BLACK)
rim = [(6.3, TALL - 0.1), (6.33, TALL), (6.32, TALL + 0.07), (6.28, TALL + 0.12), (6.21, TALL + 0.145), (6.14, TALL + 0.13), (6.09, TALL + 0.08), (6.07, TALL)]
lathe('inside', [*rim, *inner], RED)
inside_r = float(np.interp(LEVEL, inner[::-1, 1], inner[::-1, 0]))

# ---------------------------------------------------------------- tofu: x, y, size, height above the broth, turn, lean
CUBES = [
    (-0.72, -2.68, (1.95, 2.25), 0.95, 0.46, (0.03, -0.04)),
    (1.95, -2.05, (1.95, 1.5), 0.8, -0.24, (-0.02, 0.03)),
    (0.03, 0.42, (2.1, 2.05), 1.08, -0.45, (0.03, 0.04)),
    (3.0, 0.6, (1.7, 1.55), 0.72, -0.7, (-0.03, 0.03)),
    (0.95, 2.85, (1.8, 1.4), 0.78, 0.6, (0.02, 0.02)),
    (-2.1, 1.5, (1.8, 1.85), 0.62, -0.15, (0.02, 0.01)),
    (-3.4, -0.75, (2.0, 1.9), 0.85, 0.25, (0.03, 0.02)),
]
blocks = []
for i, (x, y, (w, d), up, turn, lean) in enumerate(CUBES):
    h = 1.9
    n = 36
    verts, index, faces = [], {}, []

    def vert(a, b, c):
        key = (a, b, c)
        if key not in index:
            p = Vector((a / n - 0.5, b / n - 0.5, c / n - 0.5))
            # A soft block cut by hand: faces bow slightly and edges are not quite straight.
            k = noise.noise(p * 1.7 + Vector((i * 5.1, 0, 0))) * 0.045
            q = Vector((p.x * w, p.y * d, p.z * h)) + p.normalized() * k
            index[key] = len(verts)
            verts.append(q)
        return index[key]

    for a in range(n):
        for b in range(n):
            for s in (0, n):
                f = [(a, b, s), (a + 1, b, s), (a + 1, b + 1, s), (a, b + 1, s)]
                for quad, flip in ((f, s == 0), ([(s, u, v) for u, v, _ in f], s == 0), ([(u, s, v) for u, v, _ in f], s != 0)):
                    quad = [vert(*q) for q in quad]
                    faces.append(quad[::-1] if flip else quad)
    ob = add(f'tofu {i}', verts, faces, TOFU)
    ob.location = (x, y, LEVEL + up - h / 2)
    ob.rotation_euler = (*lean, turn)
    bevel(ob, 0.04, 3)
    blocks.append(ob)
bpy.context.view_layer.update()


def footprint(px, py):
    # Distance from points on the surface to the nearest block, 0 inside it.
    best = np.full(px.shape, 99.0)
    for x, y, (w, d), up, turn, lean in CUBES:
        c, s = math.cos(-turn), math.sin(-turn)
        u, v = (px - x) * c - (py - y) * s, (px - x) * s + (py - y) * c
        best = np.minimum(best, np.hypot(np.maximum(abs(u) - w / 2, 0), np.maximum(abs(v) - d / 2, 0)))
    return best


# ---------------------------------------------------------------- broth
def disc(radius, rings, segs, height):
    r = np.concatenate([[0.001], np.linspace(0.02, 1, rings) * radius])
    a = np.linspace(0, 2 * np.pi, segs, endpoint=False)
    R, A = np.meshgrid(r, a, indexing='ij')
    X, Y = R * np.cos(A), R * np.sin(A)
    Z = height(X, Y, R)
    verts = np.stack([X, Y, Z], -1).reshape(-1, 3)
    faces = [
        (i * segs + j, (i + 1) * segs + j, (i + 1) * segs + (j + 1) % segs, i * segs + (j + 1) % segs)
        for i in range(len(r) - 1)
        for j in range(segs)
    ]
    return verts, faces


def skin(X, Y, R):
    wall = inside_r + 0.02 - R
    # Surface tension pulls the broth up against the tofu and the lacquer.
    return LEVEL + 0.1 * np.exp(-footprint(X, Y) / 0.13) + 0.1 * np.exp(-np.maximum(wall, 0) / 0.14)


def clouds(X, Y, R):
    out = np.empty(X.shape)
    for idx in np.ndindex(X.shape):
        p = Vector((X[idx], Y[idx], 0))
        warp = noise.noise_vector(p * 0.45) * 1.1
        n = noise.fractal((p + warp) * 0.62, 1.0, 2.1, 5)
        out[idx] = n
    return LEVEL - 0.75 + np.clip(out, -1, 1) * 0.3


verts, faces = disc(inside_r + 0.03, 190, 720, skin)
n = len(verts)
# Close the volume below, just inside the wall, so the absorption has an inside.
for k, z in enumerate((LEVEL - 0.7, LEVEL - 1.5, 3.6, 2.8, 2.0, 1.4)):
    r = float(np.interp(z, inner[::-1, 1], inner[::-1, 0])) + 0.05
    verts = [*verts, *((r * math.cos(t), r * math.sin(t), z) for t in np.linspace(0, 2 * np.pi, 720, endpoint=False))]
    a = n - 720 + k * 720
    faces += [(a + j, a + 720 + j, a + 720 + (j + 1) % 720, a + (j + 1) % 720) for j in range(720)]
faces.append([len(verts) - 720 + j for j in range(720)][::-1])
broth = add('stock', verts, faces, stock())
verts, faces = disc(float(np.interp(LEVEL - 1.6, inner[::-1, 1], inner[::-1, 0])), 90, 260, clouds)
add('miso', verts, faces, sediment())

# ---------------------------------------------------------------- wakame
def frond(name, at, turn, length, width, seed, lift):
    nu, nv = 90, 34
    verts, faces = [], []
    for i in range(nu):
        for j in range(nv):
            u, v = i / (nu - 1), j / (nv - 1) * 2 - 1
            lobe = 0.62 + 0.38 * math.sin(u * 17 + seed + v) * abs(v)
            half = width / 2 * (math.sin(math.pi * min(1, u * 1.06 + 0.04)) ** 0.5) * lobe
            x = (u - 0.5) * length
            p = Vector((x * 1.3, v * half * 2.1, seed))
            # Crumpled most at the edges, where the leaf is thinnest.
            fold = noise.noise(p * 1.1) * 0.95 + noise.noise(p * 2.3) * 0.3 * (0.3 + abs(v))
            pinch = noise.noise_vector(p * 0.9 + Vector((7, 3, 1)))
            verts.append((x * 0.8 + pinch.x * 0.55, v * half * 0.8 + pinch.y * 0.55, fold * 0.62 + lift))
    for i in range(nu - 1):
        for j in range(nv - 1):
            a = i * nv + j
            faces.append((a, a + nv, a + nv + 1, a + 1))
    ob = add(name, verts, faces, WAKAME)
    ob.location = (*at, LEVEL)
    ob.rotation_euler = (0, 0, turn)
    m = ob.modifiers.new('leaf', 'SOLIDIFY')
    m.thickness = 0.035
    s = ob.modifiers.new('smooth', 'SUBSURF')
    s.levels = s.render_levels = 1


# One dense heap at the right, a darker one behind it, and scraps along the near edge.
frond('wakame 0', (3.75, -0.75), 0.5, 2.9, 1.8, 1.3, 0.22)
frond('wakame 1', (4.5, -0.55), 2.0, 2.6, 1.7, 4.4, 0.32)
frond('wakame 2', (4.25, 0.45), 1.1, 2.4, 1.5, 31.1, 0.42)
frond('wakame 8', (4.75, -1.25), 0.1, 2.0, 1.2, 52.7, 0.24)
frond('wakame 3', (3.1, 3.7), -0.4, 2.8, 1.3, 21.7, 0.2)
frond('wakame 4', (1.45, -4.0), 0.3, 2.3, 1.0, 64.3, 0.16)
frond('wakame 5', (0.6, -4.35), -0.3, 1.5, 0.8, 12.6, 0.12)
frond('wakame 6', (-2.9, -3.1), 1.2, 2.4, 1.3, 15.2, 0.2)
frond('wakame 7', (-0.95, 1.95), 0.3, 1.5, 0.7, 41.2, 0.2)


# ---------------------------------------------------------------- spring onion, dropped with the physics engine
def ring(k):
    outer_r = 0.23 + 0.14 * rng.uniform() ** 1.6
    tall = rng.uniform(0.15, 0.2)
    pale = rng.uniform(0, 1) ** 2.2
    squash, phase = rng.uniform(0.76, 1.0), rng.uniform(0, 6.28)
    # Some slices come from a split leaf and do not close.
    sweep = 2 * math.pi if rng.uniform() < 0.9 else rng.uniform(3.4, 5.4)
    verts, faces, tints = [], [], []
    wall = outer_r * rng.uniform(0.25, 0.31)
    # Layers sit tight against each other, with a small hollow in the middle.
    skins = [(outer_r, wall), (outer_r - wall - 0.008, wall * 0.9)]
    if outer_r > 0.31:
        skins.append((outer_r - wall * 1.9 - 0.016, wall * 0.62))
    dark = np.array([0.02, 0.03, 0.01]) * (1 - pale) + np.array([0.055, 0.068, 0.026]) * pale
    light = np.array([0.23, 0.245, 0.095]) * (1 - pale) + np.array([0.37, 0.37, 0.19]) * pale
    for layer, (r, wall) in enumerate(skins):
        segs, c = 44, 0.012
        z = tall / 2 * (1 - rng.uniform(0.05, 0.3) * layer)
        d = wall
        section = [
            (r, -z + c, 0), (r + 0.004, 0, 0), (r, z - c, 0), (r - c, z, 0.35), (r - d * 0.35, z + 0.003, 0.85), (r - d * 0.7, z, 1),
            (r - d + c, z - 0.004, 0.9), (r - d, z - c * 2, 0.8), (r - d, -z + c, 0.8), (r - d + c, -z, 0.9), (r - d * 0.5, -z, 1), (r - c, -z, 0.35),
        ]
        start = len(verts)
        for s in range(segs):
            t = s / segs * sweep
            wob = 1 + 0.07 * math.sin(2 * t + phase) + 0.035 * math.sin(3 * t + 2 * phase + layer)
            for pr, pz, mix in section:
                slant = 0.16 * pr * math.cos(t + phase)
                verts.append((pr * wob * math.cos(t), pr * wob * squash * math.sin(t), pz + slant * 0.5))
                tints.append((*(dark * (1 - mix) + light * mix), 1))
        m = len(section)
        closed = sweep > 6.28
        for s in range(segs if closed else segs - 1):
            for q in range(m):
                a, b = start + s * m + q, start + s * m + (q + 1) % m
                c2, d = start + ((s + 1) % segs) * m + (q + 1) % m, start + ((s + 1) % segs) * m + q
                faces.append((a, d, c2, b))
        if not closed:
            faces.append([start + q for q in range(m)])
            faces.append([start + (segs - 1) * m + q for q in range(m)][::-1])
    ob = add(f'onion {k}', verts, faces, ONION)
    paint(ob, tints)
    return ob


bpy.ops.rigidbody.world_add()
world = scene.rigidbody_world
world.substeps_per_frame = 20
world.solver_iterations = 30


def body(ob, kind, shape, **props):
    bpy.context.view_layer.objects.active = ob
    bpy.ops.object.select_all(action='DESELECT')
    ob.select_set(True)
    bpy.ops.rigidbody.object_add(type=kind)
    ob.rigid_body.collision_shape = shape
    ob.rigid_body.use_margin = True
    ob.rigid_body.collision_margin = 0.004
    ob.rigid_body.friction = 2.0
    for k, v in props.items():
        setattr(ob.rigid_body, k, v)


for b in blocks:
    body(b, 'PASSIVE', 'CONVEX_HULL')
film = add('film', [(-9, -9, LEVEL - 0.05), (9, -9, LEVEL - 0.05), (9, 9, LEVEL - 0.05), (-9, 9, LEVEL - 0.05)], [(0, 1, 2, 3)], None)
body(film, 'PASSIVE', 'MESH')
wall = lathe('wall', [(inside_r - 0.02, LEVEL - 1.2), (inside_r + 0.05, LEVEL + 8)], None, 64)
body(wall, 'PASSIVE', 'MESH')
# How many slices lie on each block, and how wide the heap is.
HEAPS = [(15, 0.66), (13, 0.58), (19, 0.66), (7, 0.4), (10, 0.5), (1, 0.1), (9, 0.55)]
rings = []
for (x, y, (w, d), up, turn, _), (count, wide) in zip(CUBES, HEAPS):
    c, s = math.cos(turn), math.sin(turn)
    placed = []
    for j in range(count):
        ob = ring(len(rings))
        # Each slice goes where the heap is still lowest, and starts just clear of what lies there.
        spots = np.clip(rng.normal(0, wide, (14, 2)), (-w / 2 + 0.2, -d / 2 + 0.2), (w / 2 - 0.2, d / 2 - 0.2))
        gaps = [[(math.hypot(u - a, v - b), h) for a, b, h in placed] for u, v in spots]
        tops = [max([0.0, *(h for g, h in near if g < 0.52)]) for near in gaps]
        # Never squarely on top of another one: slices lean, they do not stack.
        k = int(np.argmin([h + 9 * any(g < 0.3 for g, _ in near) for h, near in zip(tops, gaps)]))
        (u, v), high = spots[k], tops[k] + 0.24
        placed.append((u, v, high))
        ob.location = (x + u * c - v * s, y + u * s + v * c, LEVEL + up + 0.02 + high)
        ob.rotation_euler = Euler((rng.normal(0, 0.1), rng.normal(0, 0.1), rng.uniform(0, 6.28)))
        rings.append(ob)
for x, y in ((0.75, -3.75), (4.3, 2.6), (-4.6, 2.6), (-4.4, -2.6)):
    ob = ring(len(rings))
    ob.location = (x, y, LEVEL + 0.6)
    ob.rotation_euler = (rng.normal(0, 0.2), rng.normal(0, 0.2), rng.uniform(0, 6.28))
    rings.append(ob)
for ob in rings:
    body(ob, 'ACTIVE', 'CONVEX_HULL', mass=0.05, linear_damping=0.7, angular_damping=0.9)
world.point_cache.frame_end = 130
for f in range(1, 131):
    scene.frame_set(f)
deps = bpy.context.evaluated_depsgraph_get()
rest = [ob.evaluated_get(deps).matrix_world.copy() for ob in rings]
bpy.ops.rigidbody.world_remove()
for ob, m in zip(rings, rest):
    ob.matrix_world = m
for ob in (film, wall):
    bpy.data.objects.remove(ob)

# A few bubbles where the broth was poured.
bubble = Mat('bubble')
bubble_mix = bubble.node(
    'ShaderNodeMixShader',
    inputs={
        0: bubble.node('ShaderNodeFresnel', inputs={'IOR': 1.3}).outputs[0],
        1: bubble.node('ShaderNodeBsdfTransparent').outputs[0],
        2: bubble.node('ShaderNodeBsdfGlossy', inputs={'Roughness': 0.02}).outputs[0],
    },
)
bubble.feed(bubble.out.inputs['Surface'], bubble_mix.outputs[0])
for cluster in range(9):
    t = rng.uniform(0, 6.28)
    for j in range(rng.integers(2, 7)):
        r = rng.uniform(0.035, 0.1)
        a = t + rng.normal(0, 0.035)
        d = inside_r - r - abs(rng.normal(0, 0.1))
        if footprint(np.array(d * math.cos(a)), np.array(d * math.sin(a))) < 0.15:
            continue
        bpy.ops.mesh.primitive_uv_sphere_add(segments=24, ring_count=12, radius=r, location=(d * math.cos(a), d * math.sin(a), LEVEL + 0.03))
        ob = bpy.context.object
        ob.data.shade_smooth()
        ob.data.materials.append(bubble.m)

# ---------------------------------------------------------------- camera
tall = VIEW == 'tall'
cam = bpy.data.cameras.new('camera')
eye = bpy.data.objects.new('camera', cam)
scene.collection.objects.link(eye)
scene.camera = eye
at, aim = (7.13, -39.44, 27.1), (10.42, 0.507, 4.523)
if tall:
    # The same view through an upright window that is closer and holds only the bowl.
    cam.lens, cam.shift_x, cam.shift_y = 78.04, -0.377, -0.182
    cam.sensor_fit = 'VERTICAL'
    cam.sensor_height = 36
else:
    cam.lens = 61.14
at_eye = eye.location = at
eye.rotation_euler = (Vector(aim) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
cam.dof.use_dof = True
cam.dof.focus_distance = (Vector(at) - Vector((0.3, -2.6, LEVEL + 0.8))).length
cam.dof.aperture_fstop = float(opt.get('fstop', 0.028))
cam.dof.aperture_blades = 9
scene.render.resolution_x, scene.render.resolution_y = WIDTH, HEIGHT
scene.render.resolution_percentage = 100
bpy.context.view_layer.update()


# ---------------------------------------------------------------- table, cup, chopsticks
add('table', [(-90, -60, 0), (90, -60, 0), (90, 120, 0), (-90, 120, 0)], [(0, 1, 2, 3)], wood())

cup_at = (11.35, 14.9)
clay = glaze('pale clay', (0.36, 0.315, 0.26), 0.5, 0.18)
side = bezier([(2.1, 0.0), (2.95, 0.5), (3.05, 4.0), (3.2, 9.6)], 30)
cup = lathe('cup', [(0.01, 0.12), (1.8, 0.1), *side, (3.15, 9.74), (3.0, 9.74), (2.9, 9.6), (2.7, 4.0), (2.1, 0.9), (0.01, 0.7)], clay, 96)
cup.location = (*cup_at, 0)
tea = lathe('tea', [(0.01, 8.0), (2.8, 8.0)], glaze('tea', (0.2, 0.17, 0.03), 0.05), 64)
tea.location = (*cup_at, 0)

INDIGO = glaze('indigo', (0.012, 0.034, 0.1), 0.4, 0.3)
rest_at, rest_turn = (11.76, -3.82), 0.23
verts, faces, nu, nv = [], [], 24, 8
for i in range(nu + 1):
    for j in range(nv + 1):
        u, v = i / nu * 2 - 1, j / nv * 2 - 1
        verts.append((v * 0.6, u * 3.25, 1.0 - 0.05 * (1 - u * u)))
top = len(verts)
verts += [(x, y, 0.0) for x, y, _ in verts]
row = nv + 1
for i in range(nu):
    for j in range(nv):
        a = i * row + j
        faces += [(a, a + 1, a + row + 1, a + row), (top + a, top + a + row, top + a + row + 1, top + a + 1)]
for i in range(nu):
    for j, flip in ((0, False), (nv, True)):
        a = i * row + j
        f = (a, a + row, top + a + row, top + a)
        faces.append(f[::-1] if flip else f)
for j in range(nv):
    for i, flip in ((0, True), (nu, False)):
        a = i * row + j
        f = (a, a + 1, top + a + 1, top + a)
        faces.append(f[::-1] if flip else f)
block = add('rest', verts, faces, INDIGO)
block.location = (*rest_at, 0)
block.rotation_euler = (0, 0, rest_turn)
bevel(block, 0.035, 3)

STICK = lacquer('chopsticks', (0.026, 0.012, 0.008), 0.28)
tip = lacquer('stick tips', (0.11, 0.018, 0.01), 0.3)
for k, (at, turn) in enumerate((((4.2, -8.4), 0.366), ((4.4, -9.3), 0.33))):
    length, segs, parts = 27, 16, 40
    verts, faces = [], []
    for i in range(parts + 1):
        u = i / parts
        r = 0.22 + 0.23 * u**0.8
        if i == 0:
            r = 0.09
        for s in range(segs):
            t = (s + 0.5) / segs * 2 * math.pi
            # Square grip, round tip.
            p = 2 + 4 * u
            k2 = (abs(math.cos(t)) ** p + abs(math.sin(t)) ** p) ** (-1 / p)
            verts.append((u * length, r * k2 * math.cos(t), r * k2 * math.sin(t)))
    for i in range(parts):
        for s in range(segs):
            a, b = i * segs + s, i * segs + (s + 1) % segs
            faces.append((a, b, b + segs, a + segs))
    faces.append([s for s in range(segs)][::-1])
    faces.append([parts * segs + s for s in range(segs)])
    ob = add(f'chopstick {k}', verts, faces, STICK)
    ob.data.materials.append(tip)
    for poly in ob.data.polygons:
        if poly.center.x < 3.2:
            poly.material_index = 1
    # The thin ends lie across the rest, the thick ends on the table.
    ob.matrix_world = Matrix.Translation((*at, 1.56)) @ Euler((0, math.asin(0.62 / 20), turn)).to_matrix().to_4x4()

# ---------------------------------------------------------------- light: a wide paper-screened window on the left
def panel(name, at, aim, size, power, colour):
    light = bpy.data.lights.new(name, 'AREA')
    light.shape = 'RECTANGLE'
    light.size, light.size_y = size
    light.energy, light.color = power, colour
    ob = bpy.data.objects.new(name, light)
    scene.collection.objects.link(ob)
    ob.location = at
    ob.rotation_euler = (Vector(aim) - Vector(at)).to_track_quat('-Z', 'Y').to_euler()
    return ob


panel('window', (-65, 34, 51), (4, 2, 3), (44, 47), 232000, (1.0, 0.86, 0.68))
panel('room', (34, -30, 46), (4, 0, 3), (50, 50), 15000, (1.0, 0.8, 0.6))
# A bright pane that only shows as its reflection, curved along the right of the broth.
spot = Vector((5.5, 1.7, LEVEL))
ray = spot - Vector(at_eye)
ray.z = -ray.z
pane = panel('pane', spot + ray, spot, (1.6, 4.8), 560, (1.0, 0.86, 0.7))
pane.visible_diffuse = pane.visible_volume_scatter = pane.visible_transmission = False
# It is there for the soup alone; on the table it would leave a patch of light.
wet = bpy.data.collections.new('wet')
for ob in scene.objects:
    if ob is broth or ob.name.startswith(('inside', 'wakame')):
        wet.objects.link(ob)
pane.light_linking.receiver_collection = wet
world = bpy.data.worlds.new('room')
world.use_nodes = True
world.node_tree.nodes['Background'].inputs[0].default_value = (0.2, 0.15, 0.11, 1)
world.node_tree.nodes['Background'].inputs[1].default_value = 0.45
scene.world = world

# ---------------------------------------------------------------- render
scene.render.engine = 'CYCLES'
cy = scene.cycles
try:
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'
    prefs.get_devices()
    for d in prefs.devices:
        d.use = d.type == 'METAL'
    cy.device = 'GPU'
except Exception as error:
    print('rendering on the CPU:', error)
cy.samples = SAMPLES
cy.use_adaptive_sampling = True
cy.adaptive_threshold = 0.01
cy.use_denoising = True
cy.denoiser = 'OPENIMAGEDENOISE'
cy.max_bounces = 14
cy.volume_bounces = 8
cy.transparent_max_bounces = 24
cy.sample_clamp_indirect = 6
cy.caustics_refractive = cy.caustics_reflective = False
scene.view_settings.view_transform = 'AgX'
scene.view_settings.look = 'AgX - Base Contrast'
scene.view_settings.exposure = float(opt.get('exposure', 0.14))
scene.render.image_settings.file_format = 'PNG'
if 'save' in opt:
    bpy.ops.wm.save_as_mainfile(filepath=opt['save'], compress=True)
if 'out' in opt:
    scene.render.filepath = opt['out']
    bpy.ops.render.render(write_still=True)
    print('wrote', opt['out'], 'fstop', cam.dof.aperture_fstop)
