# Builds the whole kitchen, lights it, bakes the light with Cycles and writes public/kitchen/.
#   blender -b -P tools/kitchen.py -- [--quick] [--preview DIR] [--no-bake] [--no-blend] [--out DIR] [--cache FILE.npz]
# --quick bakes with few samples, --preview renders a few game cameras into DIR, --no-bake only
# exports shapes with flat light, --cache keeps the baked light in a file and takes it from there the
# next time, for changes in grade() alone. Every position below is in game units (10 cm): x right, y up,
# z towards the player. Blender's own axes are (x, -z, y).
import bpy, json, math, os, random, struct, subprocess, sys, tempfile, time
import numpy as np
from mathutils import Matrix

ARGV = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
QUICK, NO_BAKE = '--quick' in ARGV, '--no-bake' in ARGV
PREVIEW = ARGV[ARGV.index('--preview') + 1] if '--preview' in ARGV else None
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = ARGV[ARGV.index('--out') + 1] if '--out' in ARGV else os.path.join(ROOT, 'public', 'kitchen')
CACHE = ARGV[ARGV.index('--cache') + 1] if '--cache' in ARGV else None
TMP = tempfile.mkdtemp(prefix='kitchen-')
os.makedirs(OUT, exist_ok=True)
T0 = time.time()
def log(*a): print(f'[{time.time() - T0:6.1f}s]', *a, flush=True)

LEFT, RIGHT, DEEP = -7.5, 6.2, 2.8      # shelf faces and depth
BACK, NEAR, CEIL, FLOOR = -12.0, 40.0, 8.6, -10.5
LEVELS = [6.5, 3.4, 0.2, -3.0, -6.2]
LEFT_POSTS = [-9, 6.7, 22.3, 38]
RIGHT_POSTS = [11, 20.5, 30, 39.5]
REAR = 12.0                             # the wall behind the fridge, seen only when that is in pieces
SEEN = 35.5                             # nothing nearer the player than this ever enters the picture
HAND = 32.6                             # up to here the shelves are set out by hand
ZONES = [18.0]                          # the far zone breaks apart at the end; the near one is only passed

# ---------------------------------------------------------------- materials
def lin(h):
    c = np.array([int(h[i:i + 2], 16) for i in (0, 2, 4)]) / 255
    return np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
# colour, roughness, metalness, mottling
MATS = {
    'amber': (lin('6a300f'), .09, 0, .04), 'green': (lin('1b402a'), .14, 0, .04), 'black': (lin('141210'), .12, 0, 0),
    'dark': (lin('33130c'), .08, 0, 0), 'label': (lin('ccbd9f'), .75, 0, .05), 'paper2': (lin('d8c9a6'), .75, 0, .06),
    'red cap': (lin('7c1a12'), .32, 0, 0), 'white cap': (lin('d9d2c4'), .4, 0, 0), 'black cap': (lin('1a1a1a'), .35, 0, 0),
    'green cap': (lin('244a33'), .4, 0, 0), 'cork': (lin('8a6643'), .85, 0, .3),
    'white': (lin('bdb2a2'), .2, 0, .05), 'shell': (lin('a9a49d'), .22, 0, .05), 'cream': (lin('e9d3b8'), .32, 0, .06), 'ivory': (lin('ada18f'), .24, 0, .12),
    'stone': (lin('835d48'), .55, 0, .35), 'clay': (lin('8c6450'), .6, 0, .3), 'blue': (lin('384960'), .17, 0, .4),
    'navy': (lin('1f2b45'), .2, 0, .4), 'teal': (lin('212f3c'), .22, 0, .3), 'night': (lin('17191e'), .16, 0, .25),
    'red': (lin('7e140c'), .13, 0, .1), 'lid': (lin('5b3823'), .6, 0, .4), 'rim': (lin('4a3323'), .5, 0, .2),
    'copper': (lin('d0906a'), .26, .78, .05), 'copper in': (lin('b06a48'), .36, 1, .1), 'steel': (lin('c3bcb0'), .3, 1, .06),
    'iron': (lin('2a2725'), .45, .6, .2), 'frame': (lin('2b2724'), .42, .55, .1), 'pan': (lin('4a4038'), .5, .35, .2), 'ladle': (lin('9a9790'), .24, .8, 0), 'ladle in': (lin('77746e'), .2, .8, 0), 'rod': (lin('b9ad99'), .3, .6, 0),
    'wood': (lin('4f3120'), .55, 0, .35), 'handle': (lin('6e4a2f'), .5, 0, .3), 'duct': (lin('4a4136'), .62, .1, .1),
    'slat': (lin('3b352d'), .5, .2, .05), 'dull': (lin('0e0d0b'), .8, 0, .2), 'soot': (lin('0c0b0a'), .7, 0, 0), 'splash': (lin('b9b0a3'), .38, .35, .05),
    'body': (lin('615e58'), .45, .4, .05), 'hood': (lin('86847f'), .4, .35, .02), 'fridge': (lin('ac9a80'), .36, .35, .04),
    'worktop': (lin('857f75'), .36, .4, 0), 'edge': (lin('b3aca0'), .3, .7, .03), 'grip': (lin('6a645b'), .36, .5, 0), 'trim': (lin('6f685d'), .4, .45, .03), 'post': (lin('57514a'), .4, .45, .03), 'lamp': (np.array([1, .9, .76]), 1, 2, 0), 'tube': (np.array([1, .93, .82]), 1, 2, 0),
    'slot': (np.array([1, .92, .8]), 1, 2, 0), 'tag': (lin('d9ccb0'), .7, 0, 0), 'counter': (lin('dac2a6'), .5, 0, .05),
    'tile': (lin('6b6149'), .25, 0, 0), 'board': (lin('c58a56'), .4, 0, 0), 'glow': (np.array([.3, .5, 1]), 1, 2, 0),
}
EMIT = {'lamp': .5, 'tube': .75, 'slot': .2, 'glow': .5}

# ---------------------------------------------------------------- mesh toolkit
class Geo:
    """Vertex arrays in game space: position, normal, colour + roughness, metalness, triangles. L is a
    second, coarser set of triangles over the same vertices, for the lowest picture quality."""
    def __init__(s, P=None, N=None, C=None, M=None, F=None, L=None):
        s.P = np.zeros((0, 3)) if P is None else P
        s.N = np.zeros((0, 3)) if N is None else N
        s.C = np.zeros((0, 4)) if C is None else C
        s.M = np.zeros(0) if M is None else M
        s.F = np.zeros((0, 3), int) if F is None else F
        s.L = s.F if L is None else L
    def move(s, x=0, y=0, z=0):
        s.P = s.P + [x, y, z]
        return s
    def scale(s, x, y=None, z=None):
        k = np.array([x, x if y is None else y, x if z is None else z])
        s.P = s.P * k
        n = s.N / k
        s.N = n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-9)
        return s
    def turn(s, axis, angle):
        c, d = math.cos(angle), math.sin(angle)
        R = {'x': [[1, 0, 0], [0, c, -d], [0, d, c]], 'y': [[c, 0, d], [0, 1, 0], [-d, 0, c]], 'z': [[c, -d, 0], [d, c, 0], [0, 0, 1]]}[axis]
        R = np.array(R)
        s.P, s.N = s.P @ R.T, s.N @ R.T
        return s
def join(parts):
    parts = [p for p in parts if len(p.F)]
    if not parts: return Geo()
    at, F, L = 0, [], []
    for p in parts:
        F.append(p.F + at); L.append(p.L + at)
        at += len(p.P)
    return Geo(*(np.concatenate([getattr(p, k) for p in parts]) for k in 'PNCM'), np.concatenate(F), np.concatenate(L))

GRID = np.random.default_rng(7).random((32, 32, 32))
def noise(p, f=1.0):
    p = np.asarray(p) * f
    i = np.floor(p).astype(int)
    t = p - i
    t = t * t * (3 - 2 * t)
    out = 0
    for dx in (0, 1):
        for dy in (0, 1):
            for dz in (0, 1):
                w = (t[:, 0] if dx else 1 - t[:, 0]) * (t[:, 1] if dy else 1 - t[:, 1]) * (t[:, 2] if dz else 1 - t[:, 2])
                out = out + w * GRID[(i[:, 0] + dx) % 32, (i[:, 1] + dy) % 32, (i[:, 2] + dz) % 32]
    return out
def paint(P, mats, seed=0.0):
    """Colour every vertex by its material's name, with hand-made unevenness."""
    C, M = np.zeros((len(P), 4)), np.zeros(len(P))
    mats = np.asarray(mats)
    q = P + seed * np.array([3.1, 7.7, 5.3])
    fine = .6 * noise(q, 2.3) + .4 * noise(q, 6.1) - .5
    for name in np.unique(mats):
        rgb, rough, metal, mottle = MATS[name]
        k = mats == name
        C[k, :3] = rgb * (1 + 2.2 * mottle * fine[k, None])
        C[k, 3] = np.clip(rough * (1 + .5 * mottle * fine[k]), .04, 1)
        M[k] = 2 + EMIT[name] if metal == 2 else metal
    return np.clip(C, 0, 1), M

def lathe(strokes, segs=24, wobble=0.0, seed=0.0, sharp=42):
    """Turn a profile. strokes = [(material, [(r, y), ...]), ...], walked up the outside, then down inside."""
    rings = []  # r, y, nr, ny, material, joined to the next ring
    limit = math.cos(math.radians(sharp))
    for name, pts in strokes:
        pts = [p for i, p in enumerate(pts) if i == 0 or math.dist(p, pts[i - 1]) > 1e-5]
        d = [np.array([b[1] - a[1], a[0] - b[0]]) / math.dist(a, b) for a, b in zip(pts, pts[1:])]
        for i, (r, y) in enumerate(pts):
            prev, nxt = d[i - 1] if i else None, d[i] if i < len(d) else None
            if prev is not None and nxt is not None and prev @ nxt < limit:
                rings.append((r, y, *prev, name, False))
                rings.append((r, y, *nxt, name, True))
            else:
                n = nxt if prev is None else prev if nxt is None else prev + nxt
                n = n / np.linalg.norm(n)
                rings.append((r, y, *n, name, nxt is not None))
    a = np.arange(segs) * 2 * math.pi / segs
    ca, sa = np.cos(a), np.sin(a)
    wob = 1 + wobble * (np.sin(2 * a + seed * 5) * .6 + np.sin(3 * a + seed * 9) * .4)
    P, N, mats, F, L, at, prev = [], [], [], [], [], 0, None
    every = np.arange(segs)
    for r, y, nr, ny, name, joined in rings:
        pole = r < 1e-5
        if pole:
            P.append([[0, y, 0]]); N.append([[0, 1 if ny > 0 else -1, 0]]); mats += [name]
        else:
            lift = wobble * r * .5 * np.sin(2 * a + seed * 11)
            P.append(np.stack([r * ca * wob, y + lift * min(1, y * 3), r * sa * wob], 1))
            N.append(np.stack([nr * ca, np.full(segs, ny), nr * sa], 1)); mats += [name] * segs
        if prev is not None:
            s0, pole0 = prev
            for T, i in ((F, every), (L, every[::2])):
                j = np.append(i[1:], 0)
                if not pole0 and not pole:
                    T += [np.stack([s0 + i, at + i, s0 + j], 1), np.stack([s0 + j, at + i, at + j], 1)]
                elif pole0 and not pole: T += [np.stack([np.full(len(i), s0), at + i, at + j], 1)]
                elif pole and not pole0: T += [np.stack([s0 + i, np.full(len(i), at), s0 + j], 1)]
        prev = (at, pole) if joined else None
        at += 1 if pole else segs
    P, N = np.concatenate(P), np.concatenate(N)
    C, M = paint(P, mats, seed)
    return Geo(P, N, C, M, np.concatenate(F), np.concatenate(L))

def curve(pts, n):
    """A smooth line through a few points."""
    p = np.array(pts, float)
    t = np.concatenate([[0], np.cumsum(np.maximum(np.linalg.norm(np.diff(p, axis=0), axis=1), 1e-6))])
    m = np.zeros_like(p)
    h = np.diff(t)[:, None]
    s = np.diff(p, axis=0) / h
    m[1:-1] = (s[:-1] * h[1:] + s[1:] * h[:-1]) / (h[1:] + h[:-1])
    m[0], m[-1] = s[0], s[-1]
    out = []
    for u in np.linspace(0, t[-1], n):
        i = min(len(t) - 2, max(0, np.searchsorted(t, u, 'right') - 1))
        H, k = t[i + 1] - t[i], (u - t[i]) / (t[i + 1] - t[i])
        out.append(tuple((2*k**3 - 3*k**2 + 1) * p[i] + (k**3 - 2*k**2 + k) * H * m[i] + (-2*k**3 + 3*k**2) * p[i + 1] + (k**3 - k**2) * H * m[i + 1]))
    return out

def tube(path, r, mat, n=8, cap=True, seed=0.0):
    p = np.array(path, float)
    r = np.broadcast_to(np.asarray(r, float), len(p))
    d = np.gradient(p, axis=0)
    d /= np.linalg.norm(d, axis=1, keepdims=True)
    up = np.array([0, 1, 0]) if abs(d[0][1]) < .9 else np.array([1, 0, 0])
    P, N, F, L = [], [], [], []
    a = np.arange(n) * 2 * math.pi / n
    for i in range(len(p)):
        s = np.cross(d[i], up); s /= np.linalg.norm(s)
        up = np.cross(s, d[i])
        ring = np.cos(a)[:, None] * s + np.sin(a)[:, None] * up
        P.append(p[i] + ring * r[i]); N.append(ring)
        if i:
            s0, s1 = (i - 1) * n, i * n
            for T, k in ((F, np.arange(n)), (L, np.arange(0, n, 2 if n > 5 else 1))):
                j = np.append(k[1:], 0)
                T += [np.stack([s0 + k, s0 + j, s1 + k], 1), np.stack([s0 + j, s1 + j, s1 + k], 1)]
    at = len(p) * n
    if cap:
        for end, sign in ((0, -1), (len(p) - 1, 1)):
            P.append(P[end] * 1); N.append(np.tile(d[end] * sign, (n, 1)))
            k = np.arange(1, n - 1)
            F.append(np.stack([np.full(n - 2, at), at + k + (sign < 0), at + k + (sign > 0)], 1))
            L.append(F[-1])
            at += n
    P, N = np.concatenate(P), np.concatenate(N)
    C, M = paint(P, [mat] * len(P), seed)
    return Geo(P, N, C, M, np.concatenate(F), np.concatenate(L))

def box(x0, x1, y0, y1, z0, z1, mat, bevel=.03, step=1.3, seed=0.0):
    """A bevelled box whose long side is divided, so that baked light can change along it."""
    lo, hi = np.array([x0, y0, z0], float), np.array([x1, y1, z1], float)
    size = hi - lo
    axis = int(np.argmax(size))
    u, v = [(1, 2), (2, 0), (0, 1)][axis]
    b = min(bevel, size.min() * .45)
    a0, a1, b0, b1 = lo[u], hi[u], lo[v], hi[v]
    sec = [(a0 + b, b0, 0, -1), (a1 - b, b0, 0, -1), (a1, b0 + b, 1, 0), (a1, b1 - b, 1, 0),
           (a1 - b, b1, 0, 1), (a0 + b, b1, 0, 1), (a0, b1 - b, -1, 0), (a0, b0 + b, -1, 0)]
    n = max(1, math.ceil(size[axis] / step))
    at = np.linspace(lo[axis], hi[axis], n + 1)
    P, N, F, L = [], [], [], []
    for i, w in enumerate(at):
        for pu, pv, nu, nv in sec:
            p, q = np.zeros(3), np.zeros(3)
            p[axis], p[u], p[v], q[u], q[v] = w, pu, pv, nu, nv
            P.append(p); N.append(q)
        for T, back in ((F, 1), (L, 2 - i % 2 if i % 2 == 0 or i == n else 0)):
            if not i or not back: continue
            for k in range(8):
                j = (k + 1) % 8; s0, s1 = (i - back) * 8, i * 8
                T += [(s0 + k, s0 + j, s1 + k), (s0 + j, s1 + j, s1 + k)]
    for end, sign in ((0, -1), (n, 1)):
        base = len(P)
        for k in range(8):
            q = np.zeros(3); q[axis] = sign
            P.append(P[end * 8 + k] * 1); N.append(q)
        for T in (F, L): T += [(base, base + k + (sign < 0), base + k + (sign > 0)) for k in range(1, 7)]
    P, N = np.array(P), np.array(N)
    C, M = paint(P, [mat] * len(P), seed)
    return Geo(P, N, C, M, np.array(F), np.array(L))

# ---------------------------------------------------------------- tableware
R = random.Random(20261)
def bottle(h=2.5, r=.42, glass='amber', cap='red cap', label=True, segs=20, lean=.5, seed=0.0, lip=True):
    neck = r * .3
    body = .56 * h
    shoulder = curve([(r, body), (r * .96, body + .07 * h), (r * .62, body + .17 * h * (1 + .2 * lean)), (neck * 1.08, body + .28 * h), (neck, body + .33 * h)], 8)
    foot = [(0, .02), (r * .8, .0), (r * .95, .025 * h), (r, .06 * h)]
    top = .955 * h
    out = []
    if label:
        l0, l1, t = .17 * h, .47 * h, .012
        out += [(glass, foot + [(r, l0)]), ('label', [(r, l0), (r + t, l0), (r + t, (l0 + l1) / 2), (r + t, l1), (r, l1)]), (glass, [(r, l1)] + shoulder)]
    else: out += [(glass, foot + [(r, .2 * h), (r, .38 * h)] + shoulder)]
    if cap:
        out += [(cap, [(neck, body + .33 * h), (neck * 1.22, body + .335 * h), (neck * 1.25, top + .03 * h), (neck * 1.05, h), (0, h)])]
    else:
        out += [(glass, [(neck, body + .33 * h), (neck, top - .01 * h), (neck * 1.32, top), (neck * 1.32, h - .012 * h), (neck * 1.1, h), (neck * .7, h)]),
                ('soot', [(neck * .7, h), (neck * .68, h - .1 * h), (0, h - .1 * h)])]
    return lathe(out, segs, seed=seed)
def bowl(r=.7, h=.5, mat='cream', inner=None, segs=24, wobble=.012, seed=0.0, foot=True, hidden=False):
    f = r * .42
    outer = curve([(f, .1 * h), (r * .72, .36 * h), (r * .94, .76 * h), (r, h)], 4 if hidden else 5)
    base = [(0, .03 * h), (f * .8, .03 * h), (f * .84, 0), (f, 0)] if foot else [(0, .02 * h), (f, .02 * h)]
    t = .045 * r + .012
    if hidden: return lathe([(mat, base + outer), (mat, [(r, h), (r - t, h + .01), (r - t * 1.5, h * .9)])], segs, wobble, seed)
    inside = curve([(r - t, h), (r * .88, .74 * h), (r * .62, .36 * h), (0, .2 * h)], 4)
    return lathe([(mat, base + outer), (inner or mat, [(r, h), (r - t * .5, h + .015 * r)] + inside)], segs, wobble, seed)
def stack(n, pitch, make):
    return join([make(i, i < n - 1).move((R.random() - .5) * .03, i * pitch, (R.random() - .5) * .03) for i in range(n)])
def bowls(n=3, r=.75, h=.52, mat='cream', segs=24, pitch=None, inner=None):
    s = R.random() * 9
    return stack(n, pitch or h * .42, lambda i, hid: bowl(r * (1 + .015 * math.sin(i * 7 + s)), h, mat, inner, segs, .016, s + i, hidden=hid))
def plates(n=6, r=.8, mat='white', segs=24):
    s, d = R.random() * 9, .085
    def one(i, hid):
        q = r * (1 + .012 * math.sin(i * 5 + s))
        under = [(0, .02), (q * .55, .0), (q * .6, .03), (q * .97, .1), (q, .125)]
        over = [(q, .125), (q * .985, .14), (q * .72, .075)] + ([] if hid else [(q * .6, .055), (0, .05)])
        return lathe([(mat, under), (mat, over)], segs, .006, s + i)
    return stack(n, d, one)
def jar(r=.65, h=1.6, mat='blue', lid='lid', segs=24, mouth=.62, belly=.55, seed=0.0):
    m = r * mouth
    wall = curve([(r * .62, 0.02), (r * .86, .14 * h), (r, belly * h), (r * .93, .74 * h), (m * 1.06, .9 * h), (m, .93 * h)], 12)
    out = [(mat, [(0, .03), (r * .55, .0)] + wall)]
    if lid:
        e = m * 1.14
        out += [(lid, [(m * .96, .925 * h), (e, .925 * h), (e * 1.02, .94 * h), (e * 1.02, 1.0 * h), (e * .96, 1.025 * h), (0, 1.03 * h)])]
    else: out += [(mat, [(m, .93 * h), (m * 1.1, .97 * h), (m * 1.02, h), (m * .86, .98 * h)]), ('soot', [(m * .86, .98 * h), (m * .8, .8 * h), (0, .78 * h)])]
    return lathe(out, segs, .006, seed)
def ear(r, y, mat, size=.16, thick=.035, angle=0.0):
    a = np.linspace(-.5, .5, 7) * math.pi
    path = [(r + size * math.cos(t) * 1.0 - .02, y, size * 1.15 * math.sin(t)) for t in a]
    return tube(path, thick, mat, 6, False).turn('y', angle)
def pot(r=.7, h=.9, mat='copper', lid=True, segs=26, ears=True, seed=0.0, angle=None, knob='iron'):
    inner = 'copper in' if mat == 'copper' else mat
    wall = [(0, .0), (r * .9, .0), (r * .985, .03 * h + .01), (r, .1 * h), (r, .4 * h), (r, .7 * h), (r, h * .97), (r * 1.035, h * .985), (r * 1.035, h), (r * .97, h)]
    parts = [lathe([(mat, wall)] + ([] if lid else [(inner, [(r * .97, h), (r * .965, h * .5), (r * .93, .06 * h), (0, .05 * h)])]), segs, seed=seed)]
    if lid:
        parts += [lathe([(mat, [(r * 1.02, h), (r * 1.03, h + .035), (r * .9, h + .08), (r * .45, h + .13), (.06, h + .15)]), (knob, [(.05, h + .14), (.045, h + .2), (.1, h + .25), (.09, h + .31), (0, h + .33)])], segs, seed=seed)]
    if ears:
        a = R.random() * 6 if angle is None else angle
        parts += [ear(r, h * .78, mat, min(.2, r * .26), .035, a), ear(r, h * .78, mat, min(.2, r * .26), .035, a + math.pi)]
    return join(parts)
def saucepan(r=.6, h=.6, mat='copper', angle=0.0, length=1.5, grip='iron'):
    wall = [(0, .0), (r * .88, .0), (r * .97, .05), (r, .14), (r, h * .96), (r * 1.03, h), (r * .965, h)]
    p = lathe([(mat, wall), ('copper in' if mat == 'copper' else mat, [(r * .965, h), (r * .95, h * .5), (r * .88, .05), (0, .04)])], 28)
    k = tube([(r * .98, h * .72, 0), (r + .2, h * .8, 0), (r + length * .6, h * .98, 0), (r + length, h * 1.1, 0)], [.05, .045, .05, .06], grip, 7)
    return join([p, k.turn('y', angle)])
def teapot(r=.6, h=.75, mat='night', seed=0.0, angle=0.0):
    wall = curve([(r * .6, 0.01), (r * .9, .14 * h), (r, .42 * h), (r * .86, .74 * h), (r * .52, .92 * h)], 10)
    body = lathe([(mat, [(0, .02), (r * .55, 0)] + wall), (mat, [(r * .52, .92 * h), (r * .56, .93 * h), (r * .5, .99 * h), (r * .2, 1.07 * h), (.05, 1.08 * h)]),
                  (mat, [(.05, 1.07 * h), (.05, 1.13 * h), (.11, 1.19 * h), (.09, 1.27 * h), (0, 1.29 * h)])], 26, .004, seed)
    spout = tube(curve([(r * .8, .38 * h, 0), (r * 1.25, .5 * h, 0), (r * 1.5, .86 * h, 0)], 6), [.16, .15, .12, .095, .075, .07], mat, 8)
    grip = tube(curve([(-r * .7, .78 * h, 0), (-r * .9, 1.2 * h, 0), (0, 1.75 * h, 0), (r * .9, 1.2 * h, 0), (r * .7, .78 * h, 0)], 12), .04, 'iron', 6)
    return join([body, spout, grip]).turn('y', angle)
def cup(r=.34, h=.75, mat='navy', segs=22, seed=0.0, inner=None):
    wall = curve([(r * .78, .03), (r * .93, .18 * h), (r, .6 * h), (r, h)], 7)
    return lathe([(mat, [(0, .03), (r * .6, .03), (r * .64, 0), (r * .74, 0)] + wall), (inner or mat, [(r, h), (r * .95, h + .012), (r * .9, h * .96), (r * .88, h * .5), (r * .7, .1 * h), (0, .07 * h)])], segs, .008, seed)
def spoon(length=2.2, w=.42, mat='white', segs=18, rings=14):
    """A fat porcelain spoon: pointed at one end, round and hollow at the other."""
    P, N, F = [], [], []
    a = np.arange(segs) * 2 * math.pi / segs
    for i in range(rings + 1):
        t = i / rings
        z = length * (t - .5)
        wide = w * (math.sin(math.pi * min(1, t ** .62)) ** .8 * (0.25 + .75 * t ** 1.1) * 1.18 if 0 < t < 1 else 0)
        deep = wide * .72
        lift = .34 * (1 - t) ** 2.2
        y = np.sin(a)
        dish = np.where(y > 0, -.62 * np.clip(t * 1.6 - .25, 0, 1), 0)   # the upper half sinks into a dish
        P.append(np.stack([np.cos(a) * wide, deep + y * deep * (1 + dish * 1.0) + lift, np.full(segs, z)], 1))
        if i:
            k = np.arange(segs); j = (k + 1) % segs; s0, s1 = (i - 1) * segs, i * segs
            F += [np.stack([s0 + k, s0 + j, s1 + k], 1), np.stack([s0 + j, s1 + j, s1 + k], 1)]
    P, F = np.concatenate(P), np.concatenate(F)
    P[:, 1] -= P[:, 1].min()
    n = np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]])
    N = np.zeros_like(P)
    for c in range(3): np.add.at(N, F[:, c], n)
    N /= np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    N[:segs] = [0, .2, -1]; N[-segs:] = [0, .2, 1]
    good = np.linalg.norm(n, axis=1) > 1e-9
    C, M = paint(P, [mat] * len(P))
    return Geo(P, N, C, M, F[good])

# ---------------------------------------------------------------- what stands on a shelf
def group(kind):
    """Returns [(geometry, x offset along the shelf, depth offset)], width."""
    s = R.random() * 20
    u = R.uniform
    if kind == 'bottles':
        n, glass = R.choice([1, 2, 2, 3, 3, 4]), R.choice(['amber', 'amber', 'amber', 'green', 'black', 'dark'])
        h, r = u(1.95, 2.55), u(.37, .46)
        cap = R.choice(['red cap', 'black cap', 'black cap', 'black cap', 'green cap' if glass == 'green' else 'red cap', 'white cap'])
        return [(bottle(h * u(.985, 1.015), r, glass, cap, seed=s + i), r + i * r * 2.16, u(-.12, .12)) for i in range(n)], n * r * 2.16
    if kind == 'small bottles':
        n, glass = R.choice([2, 3]), R.choice(['amber', 'black', 'green'])
        h, r = u(1.35, 1.7), u(.25, .31)
        return [(bottle(h, r, glass, R.choice(['black cap', 'white cap', 'red cap']), segs=18, seed=s + i), r + i * r * 2.2, u(-.15, .15)) for i in range(n)], n * r * 2.2
    if kind == 'plates':
        r = u(.52, .86)
        out, at = [(plates(R.randint(3, 9), r), r, 0)], 2 * r
        if R.random() < .4:
            q = u(.45, .62)
            out.append((plates(R.randint(3, 7), q, segs=22), at + q + .05, u(-.1, .3))); at += 2 * q + .05
        return out, at
    if kind == 'bowls':
        mat = R.choice(['ivory', 'ivory', 'stone', 'clay', 'blue', 'navy', 'night', 'red', 'blue'])
        r = u(.6, 1.02)
        out, at = [(bowls(R.randint(2, 4), r, r * u(.5, .66), mat, 26), r, 0)], 2 * r
        if R.random() < .35:
            q = r * u(.7, 1)
            out.append((bowls(R.randint(1, 3), q, q * .6, mat, 24), at + q, u(-.2, .2))); at += 2 * q
        return out, at
    if kind == 'jars':
        n, mat = R.choice([1, 1, 2]), R.choice(['blue', 'blue', 'ivory', 'night', 'night', 'blue', 'stone'])
        r, h = u(.48, .72), u(1.15, 1.8)
        return [(jar(r, h * u(.97, 1.03), mat, R.choice(['lid', 'lid', 'rim']), mouth=u(.55, .75), belly=u(.45, .62), seed=s + i), r + i * r * 2.08, u(-.1, .1)) for i in range(n)], n * r * 2.08
    if kind == 'pots':
        mat = R.choice(['copper', 'copper', 'steel', 'iron'])
        r, h = u(.58, .84), u(.75, 1.25)
        out, at = [(pot(r, h, mat, R.random() < .65, seed=s), r, 0)], 2 * r + .12
        if R.random() < .35:
            q = u(.45, .6)
            out.append((pot(q, u(.55, .8), R.choice(['copper', 'steel']), True, 22, seed=s + 2), at + q, u(-.1, .2))); at += 2 * q + .1
        return out, at
    if kind == 'cups':
        n, mat, r, h = R.randint(2, 4), R.choice(['ivory', 'navy', 'clay', 'night', 'cream']), u(.26, .36), u(.5, .85)
        return [(cup(r, h * u(.97, 1.03), mat, 18, s + i), r + i * r * 2.2, u(-.25, .25)) for i in range(n)], n * r * 2.2
    if kind == 'teapot':
        r = u(.5, .62)
        return [(teapot(r, r * 1.25, R.choice(['night', 'iron', 'clay']), s, u(-.6, .6) + R.choice([0, math.pi])), r * 1.5, 0)], r * 3
    if kind == 'wide':
        mat, r = R.choice(['red', 'red', 'blue', 'stone', 'night', 'ivory']), u(.7, 1.0)
        return [(bowls(R.choice([1, 1, 2]), r, r * .5, mat, 28), r, 0)], 2 * r
    raise KeyError(kind)
KINDS = ['bottles'] * 6 + ['plates'] * 4 + ['bowls'] * 5 + ['jars'] * 4 + ['pots'] * 4 + ['wide'] * 2 + ['cups'] * 2 + ['small bottles'] * 2 + ['teapot']
def fill(z0, z1, level, side, room, size=1.0):
    """Fill one bay of one shelf from z0 to z1. Returns a list of (centre z, geometry)."""
    out, at, recent = [], z0 + R.uniform(.25, .6), []
    low = level < -1
    while at < z1 - .9:
        kind = R.choice(KINDS)
        if kind in recent or (low and kind == 'bottles' and R.random() < .6): continue
        keep = R.getstate()
        items, width = group(kind)
        if at + width > z1 - .2:
            if z1 - at < 1.6: break
            recent = recent[-1:] + [kind]
            if len(recent) > 6: break
            kind = R.choice(['cups', 'plates', 'small bottles'])
            items, width = group(kind)
            if at + width > z1 - .15: break
        deep = R.uniform(.95, 1.3)
        for g, along, off in items:
            if (g.P[:, 1].max()) > room: g.scale(1, room / g.P[:, 1].max() * .96, 1)
            g.scale(size)
            reach = np.abs(g.P[:, [0, 2]]).max()
            d = max(reach + .16, min(DEEP - reach - .1, deep + off))
            z = at + along
            x = LEFT - d if side < 0 else RIGHT + d
            out.append((z, g.turn('y', R.uniform(0, 6.28) if kind not in ('teapot',) else (1.57 if side < 0 else -1.57)).move(x, level, z)))
        # Now and then something shorter stands in the dark behind.
        if R.random() < .3 and width > 1.2:
            g = R.choice([lambda: jar(.45, 1.5, 'navy', segs=18), lambda: bottle(2.2, .36, 'dark', 'black cap', False, 16), lambda: bottle(2.3, .38, 'green', 'white cap', True, 16)])()
            g.scale(1, min(1, room / g.P[:, 1].max() * .96), 1)
            x = LEFT - DEEP + .5 if side < 0 else RIGHT + DEEP - .5
            out.append((at + width / 2, g.move(x, level, at + width / 2)))
        at += width + R.uniform(.12, .5) + (R.uniform(.4, 1.3) if R.random() < .22 else 0)
        recent = (recent + [kind])[-2:]
    return out

# What the player actually sees is placed by hand: shelf height → [(z, things)], from the chef outwards.
def row(make, n, r, pitch=2.1):
    """n of the same side by side."""
    return lambda: [(make(i), (i - (n - 1) / 2) * r * pitch) for i in range(n)]
def flasks(n, glass, cap, h=2.3, r=.42, label=True):
    return row(lambda i: bottle(h * (1 + .012 * math.sin(i * 5 + h)), r, glass, 'black cap' if i and cap == 'red cap' else cap, label, seed=i + h), n, r)
def dishes(n, r=.75): return row(lambda i: plates(n, r), 1, r)
def heap(n, r, mat, h=.56): return row(lambda i: bowls(n, r, r * h, mat, 26), 1, r)
def crock(r, h, mat, lid='lid', n=1, mouth=.68, belly=.52): return row(lambda i: jar(r, h, mat, lid, 26, mouth, belly, i + r), n, r)
def pan(r, h, mat, lid=True, knob='iron'): return row(lambda i: pot(r, h, mat, lid, 28, True, r, 1.2, knob), 1, r)
def mugs(n, r, h, mat): return row(lambda i: cup(r, h, mat, 20, i), n, r, 2.25)
def loose(name, make):
    """These stay meshes of their own: they topple when the kitchen breaks (TOPPLE in src/kitchen.ts)."""
    def out():
        items = make()
        for i, (g, _) in enumerate(items): g.loose = f'{name}{i}'
        return items
    return out
LEFT_ROWS = {
    6.5: [(-7.0, loose('high', pan(.66, .8, 'steel', True, 'steel'))), (-4.5, flasks(2, 'black', 'black cap', 1.72, .38)), (-1.7, crock(.86, 1.5, 'clay')), (1.0, heap(3, .84, 'red')), (3.9, pan(.7, .85, 'copper', False)),
          (8.0, pan(.64, .8, 'copper', False)), (9.9, dishes(9, .84)), (12.9, crock(.74, 1.55, 'ivory', None, 2)), (15.6, heap(3, .8, 'navy')), (17.7, crock(.74, 1.7, 'blue')), (20.0, pan(.62, .9, 'copper')),
          (24.3, dishes(8, .9)), (26.4, flasks(1, 'black', 'black cap', 1.8, .4)), (28.6, crock(.7, 1.6, 'night'))],
    3.4: [(-7.1, heap(4, .74, 'ivory')), (-5.4, dishes(5, .5)), (-3.4, pan(.78, .98, 'copper', False)), (-1.1, heap(4, .84, 'clay')), (1.5, crock(.88, 1.32, 'ivory', 'lid', 1, .78, .5)), (4.0, dishes(6, .78)),
          (8.2, heap(4, .98, 'blue')), (10.7, flasks(1, 'amber', 'red cap', 2.3, .44)), (13.0, flasks(2, 'black', 'black cap', 2.68, .46)), (15.5, flasks(1, 'green', 'red cap', 2.4, .47)), (17.8, pan(.88, 1.15, 'steel')), (20.2, heap(3, .9, 'clay')),
          (23.4, dishes(6, .7)), (25.3, flasks(2, 'green', 'green cap', 2.35, .44)), (27.8, crock(.78, 2.35, 'blue', 'lid', 1, .7, .5)), (29.9, heap(4, 1.0, 'clay'))],
    .2: [(-7.5, heap(4, .62, 'navy')), (-5.8, loose('pair', flasks(2, 'black', 'black cap', 2.1, .36))), (-3.8, crock(.74, 1.2, 'night', 'lid', 1, .7, .5)), (-1.8, loose('pan', pan(.76, .92, 'steel'))), (.6, pan(.96, 1.12, 'copper')), (3.9, crock(.76, 1.62, 'blue', 'lid', 2)),
         (8.0, crock(.98, 1.45, 'night', 'lid', 1, .7, .5)), (10.2, flasks(1, 'amber', 'red cap', 2.35, .44)), (12.1, heap(5, .86, 'night')), (14.1, heap(4, .78, 'navy')), (15.9, flasks(1, 'black', 'red cap', 2.6, .46)), (18.1, heap(2, .88, 'red', .5)), (20.4, pan(.82, 1.0, 'copper', False)),
         (23.6, crock(.74, 1.5, 'blue', 'lid', 1, .7, .52)), (25.6, pan(1.0, 1.05, 'copper')), (28.3, flasks(3, 'amber', 'amber', 2.62, .48, True)), (31.2, flasks(1, 'amber', 'black cap', 2.62, .48))],
    -3.0: [(-7.4, flasks(2, 'black', 'black cap', 2.1, .36)), (-5.5, crock(.64, 1.05, 'night', 'lid', 1, .7, .5)), (-3.7, heap(2, .64, 'navy', .5)), (-1.5, loose('low', flasks(2, 'black', 'white cap', 1.9, .36))), (.7, heap(2, .6, 'blue', .5)), (2.5, dishes(6, .8)), (4.7, crock(.84, 1.15, 'night', 'lid', 1, .7, .5)),
           (8.0, heap(1, .82, 'red', .5)), (9.8, crock(.68, 1.5, 'blue')), (11.7, dishes(8, .84)), (13.9, flasks(2, 'amber', 'red cap', 1.95, .38)), (16.0, dishes(5, .7)), (17.9, heap(1, .76, 'ivory', .5)), (19.7, heap(2, .66, 'red')), (21.3, mugs(1, .4, .9, 'night')),
           (23.7, dishes(9, .9)), (25.6, dishes(6, .78)), (27.7, flasks(2, 'black', 'black cap', 2.3, .42)), (30.0, heap(2, .85, 'night'))],
}
# Sizes read off four frames of the reference. A third value is how far behind the edge something
# stands, where things stand in front of each other.
RIGHT_ROWS = {
    6.5: [(12.7, flasks(1, 'black', 'white cap', 1.6, .27)), (13.9, heap(2, .33, 'ivory', .6)), (15.4, dishes(8, .38)), (16.9, dishes(7, .38)), (18.7, dishes(4, .36)),
          (20.3, crock(.46, 1.05, 'clay'), .68), (22.1, pan(.36, .55, 'steel'), .62), (23.6, flasks(1, 'black', 'white cap', 1.5, .29), .95), (24.5, flasks(1, 'black', 'black cap', 1.55, .29), 1.25), (25.25, heap(2, .43, 'blue', .4), .6),
          (26.8, flasks(1, 'black', 'black cap', 1.7, .31), .7), (28.0, flasks(1, 'black', 'black cap', 1.72, .31), .7), (29.4, flasks(1, 'black', 'red cap', 1.75, .34), .7), (31.2, dishes(7, .5))],
    3.4: [(12.3, flasks(1, 'amber', 'white cap', 1.78, .27), 1.25), (12.95, flasks(1, 'amber', 'red cap', 1.82, .27), 1.3), (13.65, flasks(1, 'amber', 'black cap', 1.8, .27), 1.2), (15.2, dishes(4, .42)), (16.4, dishes(4, .42)),
          (17.5, flasks(1, 'green', 'white cap', 1.75, .27), 1.85), (18.6, flasks(1, 'green', 'white cap', 1.78, .27), 1.85), (19.85, pan(.47, .84, 'copper', False), .9),
          (21.4, dishes(6, .38)), (22.2, dishes(5, .36), 1.6), (23.3, heap(3, .54, 'ivory', .72)), (25.5, heap(3, .8, 'ivory', .55)), (27.45, flasks(1, 'amber', 'red cap', 2.0, .31), .85),
          (29.0, heap(4, .54, 'clay', .5)), (31.2, flasks(1, 'green', 'red cap', 1.72, .29)), (32.0, flasks(1, 'green', 'red cap', 1.75, .29))],
    .2: [(11.8, heap(3, .42, 'blue', .75)), (13.6, crock(.53, 1.14, 'blue', 'lid', 1, .74, .5), 1.5), (15.3, dishes(8, .54)), (17.5, dishes(3, .42), 1.0), (19.1, heap(4, .46, 'blue', .58)),
         (21.3, heap(2, .58, 'red', .6)), (22.8, heap(2, .5, 'night', .6), .9), (24.6, flasks(1, 'amber', 'red cap', 2.06, .31), 1.2), (25.5, flasks(1, 'amber', 'black cap', 2.08, .31), 1.25), (26.45, flasks(1, 'amber', 'black cap', 2.08, .31), 1.1),
         (28.0, heap(2, .54, 'blue', .5)), (29.6, heap(2, .62, 'red', .5)), (31.3, heap(2, .7, 'ivory', .5))],
    -3.0: [(13.0, crock(.47, .95, 'clay', 'lid', 1, .74, .5), 1.55), (13.9, dishes(5, .47), .72), (15.1, heap(1, .32, 'red', .7)), (16.4, pan(.33, .75, 'iron')), (18.6, pan(.4, .88, 'red')),
           (20.7, flasks(1, 'amber', 'black cap', 1.5, .28)), (22.0, heap(2, .47, 'ivory', .5)), (23.4, heap(2, .56, 'clay', .45)), (25.2, heap(2, .6, 'red', .5)), (26.7, heap(2, .6, 'night', .45)),
           (28.2, heap(1, .38, 'ivory', .6)), (29.6, dishes(5, .6)), (31.3, heap(2, .6, 'navy', .5))],
}
def placed(rows, side, room, z0, z1, level):
    """Set out one shelf by hand. Neighbours that would touch are nudged apart."""
    things, at = [], []
    for z, make, *deep in rows:
        for g, along in make():
            if g.P[:, 1].max() > room: g.scale(1, room / g.P[:, 1].max() * .97, 1)
            r = np.abs(g.P[:, [0, 2]]).max()
            things.append([z + along, r, g, *deep])
    things.sort(key=lambda t: t[0])
    for _ in range(40):
        for a, b in zip(things, things[1:]):
            if len(a) + len(b) > 6: continue            # one stands behind the other on purpose
            over = a[1] + b[1] + .05 - (b[0] - a[0])
            if over > 0: a[0] -= over / 2; b[0] += over / 2
        for t in things: t[0] = min(z1 - t[1] - .1, max(z0 + t[1] + .15, t[0]))
    out = []
    for i, (z, r, g, *deep) in enumerate(things):
        d = max(r + .2, 1.22 + .16 * math.sin(i * 2.4 + z)) if not deep else deep[0]
        if at and math.dist(at[-1][:2], (z, d)) < at[-1][2] + r: log('  these touch', level, round(at[-1][0], 2), round(z, 2))
        at.append((z, d, r))
        out.append((z, g.turn('y', i * 1.7).move(LEFT - d if side < 0 else RIGHT + d, 0, z)))
    return out

# ---------------------------------------------------------------- flat surfaces that get a light map
class Sheet:
    """A rectangle of (u, v) in units. Its light goes to the atlas, its pattern is made in the shader."""
    def __init__(s, name, origin, du, dv, w, h, mat, density, kind, steps=(1, 1)):
        s.name, s.w, s.h, s.density, s.kind = name, w, h, density, kind
        nu, nv = steps
        u, v = np.meshgrid(np.linspace(0, 1, nu + 1), np.linspace(0, 1, nv + 1))
        u, v = u.ravel(), v.ravel()
        du, dv = np.array(du, float), np.array(dv, float)
        P = np.array(origin, float) + u[:, None] * du * w + v[:, None] * dv * h
        n = np.cross(du, dv)
        i = (np.arange(nv)[:, None] * (nu + 1) + np.arange(nu)).ravel()
        F = np.concatenate([np.stack([i, i + 1, i + nu + 1], 1), np.stack([i + 1, i + nu + 2, i + nu + 1], 1)])
        C, M = paint(P, [mat] * len(P))
        rgb, rough, metal, _ = MATS[mat]
        C[:, :3], C[:, 3] = rgb, rough
        s.geo = Geo(P, np.tile(n, (len(P), 1)), C, M, F)
        s.uv = np.stack([u * w, v * h], 1)
        # Tiles are .27 by 1.62 in the pattern: small ones behind the stove, slim ones on the long walls.
        if kind == 'tile': s.uv *= [.27 / .185, 1.62 / 1.08] if name in ('back', 'cheek') else [.27 / .2, 1]
        s.st = np.stack([u, v], 1)
def slab(name, half, top, thick, z0, z1, bevel, mat, density, kind):
    """A board seen from above with its edges folded out, so one map covers top and sides."""
    b = bevel
    arc = [(-half, top - thick, -1, 0), (-half, top - b, -1, 0), (-half + b * .29, top - b * .29, -.707, .707), (-half + b, top, 0, 1)]
    prof = arc + [(x, top, 0, 1) for x in np.linspace(-half, half, 7)[1:-1]] + [(-x, y, -nx, ny) for x, y, nx, ny in reversed(arc)]
    u = [0]
    for p, q in zip(prof, prof[1:]): u.append(u[-1] + math.dist(p[:2], q[:2]))
    ends = [(z0, thick, -1, 0), (z0, b, -1, 0), (z0 + b * .29, b * .29, -.707, .707), (z0 + b, 0, 0, 1)] + [(z, 0, 0, 1) for z in np.linspace(z0, z1, 24)[1:]]
    v = [0]
    for p, q in zip(ends, ends[1:]): v.append(v[-1] + math.dist(p[:2], q[:2]))
    P, N, uv = [], [], []
    for j, (z, drop, nz, ny2) in enumerate(ends):
        for i, (x, y, nx, ny) in enumerate(prof):
            n = np.array([nx, min(ny, ny2) if nx or nz else 1, nz]); n = n / np.linalg.norm(n)
            P.append((x, min(y, top - drop), z)); N.append(n); uv.append((u[i], v[j]))
    nu = len(prof)
    F = []
    for j in range(len(ends) - 1):
        for i in range(nu - 1):
            if j < 1 and (i < 1 or i >= nu - 2): continue
            a = j * nu + i
            F += [(a, a + nu, a + 1), (a + 1, a + nu, a + nu + 1)]
    s = Sheet.__new__(Sheet)
    P, uv = np.array(P, float), np.array(uv, float)
    C, M = np.zeros((len(P), 4)), np.zeros(len(P))
    C[:, :3], C[:, 3], M[:] = MATS[mat][0], MATS[mat][1], MATS[mat][2]
    s.name, s.w, s.h, s.density, s.kind = name, u[-1], v[-1], density, kind
    s.geo, s.uv, s.st = Geo(P, np.array(N, float), C, M, np.array(F)), uv, uv / [u[-1], v[-1]]
    return s

# ---------------------------------------------------------------- the room
sheets, solids, props, flames = [], [], [], []
def zone(z): return sum(z > e for e in ZONES)
def put(geo, z=None):
    solids.append((zone(float(geo.P[:, 2].mean()) if z is None else z), geo))
def cuts(z0, z1):
    """Split a length where the zones meet."""
    at = [z0] + [e for e in ZONES if z0 < e < z1] + [z1]
    return list(zip(at, at[1:]))

def shell():
    X, Y, Z = (1, 0, 0), (0, 1, 0), (0, 0, 1)
    nZ, nX = (0, 0, -1), (-1, 0, 0)
    low = -4.6
    wall = CEIL - low
    # u runs so that u × v faces the room.
    sheets.append(Sheet('back', (LEFT - DEEP, low, BACK), X, Y, REAR - LEFT + DEEP, wall, 'tile', 24, 'tile', (9, 6)))
    for i, (a, b) in enumerate([(BACK, 18), (18, NEAR)]):
        sheets.append(Sheet(f'left{i}', (LEFT - DEEP, low, b), nZ, Y, b - a, wall, 'tile', 15, 'tile', (12, 6)))
    for i, (a, b) in enumerate([(10.4, 18), (18, NEAR)]):
        sheets.append(Sheet(f'right{i}', (RIGHT + DEEP, low, a), Z, Y, b - a, wall, 'tile', 15, 'tile', (8, 6)))
    for side, posts in ((-1, LEFT_POSTS), (1, RIGHT_POSTS)):
        x = LEFT if side < 0 else RIGHT
        for level in LEVELS[:4]:
            for i, (a, b) in enumerate(cuts(posts[0], NEAR)):
                # Top of the shelf board.
                if side < 0: sheets.append(Sheet(f'shelf-{level}-{i}', (x - .05, level, a), nX, Z, DEEP - .05, b - a, 'wood', 22, 'wood', (2, 10)))
                else: sheets.append(Sheet(f'shelf+{level}-{i}', (x + .05, level, b), X, nZ, DEEP - .05, b - a, 'wood', 22, 'wood', (2, 10)))
                xs = sorted([x + side * .06, x + side * DEEP])
                put(box(*xs, level - .13, level - .01, a, b, 'wood', .02, 1.0), (a + b) / 2)
                xs = sorted([x - side * .02, x + side * .1])
                put(box(*xs, level - .15, level + .03, a, b, 'frame', .02, .9), (a + b) / 2)
            for z in posts[:-1]:
                # Brackets under the board.
                xs = sorted([x + side * .1, x + side * (DEEP - .1)])
                put(box(*xs, level - .3, level - .16, z - .06, z + .06, 'frame', .02, .9))
        for z in posts:
            for xx in (x + side * .05, x + side * (DEEP - .12)):
                put(box(xx - .075, xx + .075, FLOOR, CEIL, z - .075, z + .075, 'frame', .02, .8), z)
        for level in LEVELS[:4]:
            room = 2.75 if level < 6 else 1.95
            rows = (LEFT_ROWS if side < 0 else RIGHT_ROWS)[level]
            for z, g in placed(rows, side, room, posts[0], HAND, level):
                if hasattr(g, 'loose'):
                    c = (g.P.min(0) + g.P.max(0)) / 2
                    props.append((f'Fall_{g.loose}', g.move(-c[0], 0, -c[2]), (c[0], level, c[2])))
                else: put(g.move(0, level, 0), z)
            for a, b in zip(posts, posts[1:]):
                if b < HAND: continue
                for z, g in fill(max(a, HAND) + .2, b - .2, level, side, room, 1 if side < 0 else .72):
                    if z < SEEN: put(g, z)
    # The wall goes on past the left shelf to the back.
    sheets.append(Sheet('ceiling', (LEFT - DEEP, CEIL, BACK), X, Z, RIGHT + DEEP - LEFT + DEEP, NEAR - BACK, 'dull', 3, 'plain', (4, 20)))
    sheets.append(Sheet('floor', (LEFT - DEEP, FLOOR, NEAR), X, nZ, RIGHT + DEEP - LEFT + DEEP, NEAR - BACK, 'dull', 2, 'plain', (4, 20)))
    # Ceiling panels' seams and the duct.
    for z in np.arange(-6, 50, 7.0): put(box(LEFT - DEEP, RIGHT + DEEP, CEIL - .05, CEIL + .02, z - .05, z + .05, 'soot', .01, 3))
    for a, b in cuts(-7.0, NEAR):
        n = math.ceil((b - a) / 1.1)
        put(tube([(3.5, 7.95, z) for z in np.linspace(a, b, n + 1)], .36, 'duct', 16, False))
    for a, b in cuts(-7.0, NEAR):
        for x, y, r in ((-3.2, 8.35, .09), (-3.55, 8.38, .06)): put(tube([(x, y, z) for z in np.linspace(a, b, math.ceil((b - a) / 2))], r, 'frame', 6, False))
    # The long fluorescent lamp.
    for a, b in cuts(9.0, 26.0):
        put(box(-.16, .16, 8.35, 8.5, a, b, 'body', .03, 1.2), a)
        put(box(-.09, .09, 8.27, 8.36, a, b, 'tube', .02, 20), a)

def niche():
    X, Y, Z = (1, 0, 0), (0, 1, 0), (0, 0, 1)
    x0, x1 = LEFT + .1, RIGHT - .1
    # The niche's own side wall, flush with the shelves.
    sheets.append(Sheet('cheek', (LEFT + .08, -4.6, -9.1), (0, 0, -1), Y, 2.9, 12.2, 'tile', 24, 'tile', (2, 6)))
    # Hood: front lip, sloping underside, lamps, a row of slots, filter slats.
    sheets.append(Sheet('lip', (x0, 7.62, -7.5), X, Y, x1 - x0, .84, 'hood', 16, 'brushed', (10, 1)))
    put(box(x0, x1, 7.56, 7.64, -7.56, -7.44, 'hood', .02, .8))
    put(box(x0, x1, 7.5, 7.58, -7.9, -7.5, 'hood', .02, .8))
    sheets.append(Sheet('under', (x0, 7.62, -7.6), X, (0, .0, -1), x1 - x0, 4.4, 'iron', 16, 'plain', (10, 4)))
    for a, b in ((-5.9, -2.6), (-1.65, 1.65), (3.0, 5.85)):
        # Recessed: the lip hides them until the player is close (src/kitchen.ts opens the last of it).
        put(box(a - .08, b + .08, 7.57, 7.61, -9.0, -7.95, 'hood', .01, 1))
        put(box(a, b, 7.53, 7.57, -8.92, -7.98, 'lamp', .005, 9))
    for i in range(17): put(box(-5.5 + i * .68, -5.06 + i * .68, 7.125, 7.155, -8.4, -8.32, 'slot', .005, 9))
    slope = math.atan2(.42, 3.1)
    for i in range(44): put(box(-.035, .035, -.07, .07, -2.8, 0, 'slat', .012, .5).turn('x', -slope * .55).move(-7.0 + i * .3, 7.16, -8.9))
    put(box(x0, x1, 6.9, 7.6, -9.06, -9.02, 'iron', .012, 1)); put(box(x0, x1, 6.92, 6.98, -11.72, -11.6, 'edge', .012, 1))
    # Worktop, its front with knobs, the steel sheet behind it.
    top = .2
    sheets.append(Sheet('top', (x0, top, -7.5), X, (0, 0, -1), x1 - x0, 4.5, 'worktop', 18, 'brushed', (10, 4)))
    put(box(x0, x1, top - .22, top + .012, -7.56, -7.42, 'worktop', .03, .7))
    sheets.append(Sheet('front', (x0, -6.2, -7.55), X, Y, x1 - x0, 6.2, 'body', 12, 'brushed', (10, 5)))
    for x in (-6.6, -3.0, .6, 2.9, 5.9): put(box(x - .02, x + .02, -6.2, -.02, -7.58, -7.53, 'soot', .005, 1))
    for x in (-5.06, -3.72, -1.73, -.5, 1.3, 2.3, 4.78, 5.6):
        put(lathe([('black', [(0, 0), (.15, 0), (.16, .03), (.145, .12), (.12, .15), (0, .15)][::-1][::-1])], 16).turn('x', math.pi / 2).move(x, -.28, -7.54))
        put(lathe([('iron', [(.19, 0), (.19, .02), (.15, .025)])], 16).turn('x', math.pi / 2).move(x, -.28, -7.54))
    sheets.append(Sheet('splash', (-6.0, top, -11.72), X, Y, 12.1, 2.0, 'splash', 18, 'brushed', (10, 2)))
    put(box(-6.05, 6.15, top + 1.98, top + 2.06, -11.95, -11.68, 'edge', .02, .7))
    for x in (-6.05, 6.1): put(box(x - .03, x + .03, top, top + 2.04, -11.9, -11.69, 'edge', .01, .6))
    # Rail with ladles and pans.
    rail = 5.66
    put(tube([(x, rail, -11.55) for x in np.linspace(-6.4, 6.0, 12)], .034, 'rod', 7))
    for x in (-6.2, -2.9, -.2, 2.9, 5.8): put(tube([(x, rail, -11.98), (x, rail, -11.55)], .026, 'rod', 6))
    for x, drop, r in ((-5.6, 1.42, .29), (-4.4, 1.46, .3), (-3.45, 1.32, .31), (3.3, 1.36, .28), (5.55, 1.45, .28)):
        rod = tube([(x, rail + .08, -11.5), (x, rail - .5, -11.46), (x, rail - drop, -11.42)], [.022, .024, .03], 'ladle', 6)
        cupp = lathe([('ladle', curve([(0, 0), (r * .62, r * .16), (r * .94, r * .6), (r, r)], 6)), ('ladle', [(r, r), (r * 1.03, r * 1.02), (r * .9, r * 1.02)]),
                      ('ladle in', curve([(r * .9, r), (r * .84, r * .6), (r * .5, r * .22), (0, r * .12)], 5))], 22)
        put(join([rod, cupp.turn('x', 1.25).move(x, rail - drop - r * .9, -11.42)]))
    for x, r in ((-2.0, .82), (4.4, .82)):
        p = lathe([('pan', [(0, 0), (r * .8, .0), (r * .86, .03), (r, .2), (r * 1.01, .22), (r * .97, .22)]), ('pan', [(r * .97, .22), (r * .84, .05), (r * .8, .03), (0, .03)])], 32)
        h = tube([(0, .17, -r), (0, .2, -r - .35), (0, .17, -r - .75)], [.07, .05, .06], 'iron', 7)
        put(join([p, h]).turn('x', math.pi / 2).move(x, rail - .62 - r, -11.62))
    put(box(.52, .7, 5.72, 6.75, -11.98, -11.93, 'tag', .01, 1))
    # Burners and pots.
    burners = [(-4.75, -9.6), (-1.75, -9.5), (2.05, -9.3), (5.08, -9.6)]
    for x, z in burners:
        flames.append([x, top + .1, z])
        put(lathe([('iron', [(0, .1), (.3, .1), (.36, .07), (.38, .0)][::-1])], 20).move(x, top, z))
        for k in range(4):
            a = k * math.pi / 2 + .4
            d = np.array([math.cos(a), 0, math.sin(a)])
            put(tube([np.array([x, top + .02, z]) + d * .95, np.array([x, top + .2, z]) + d * .9, np.array([x, top + .23, z]) + d * .35], .035, 'iron', 6))
    on = top + .25
    put(pot(1.07, 2.3, 'steel', True, 44, True, 2, .3, 'steel').move(-4.75, on, -9.6))
    put(pot(1.0, 1.8, 'copper', True, 44, True, 5, .2).move(5.08, on, -9.6))
    put(saucepan(.62, .85, 'copper', 2.6, 1.3).move(-1.75, on, -9.5))
    put(saucepan(.5, .3, 'copper', -2.9, 1.3, 'copper').move(2.2, on, -9.3))
    # The left wall between shelf and stove carries a narrow steel edge.
    put(box(LEFT - .02, LEFT + .12, FLOOR, 7.6, -9.25, -9.1, 'frame', .02, .8))

def fridge():
    x = RIGHT
    put(box(x + .14, x + .42, FLOOR, CEIL, -10.4, 8.3, 'soot', .02, 2))
    sheets.append(Sheet('rear', (REAR, -4.6, BACK), (0, 0, 1), (0, 1, 0), 21.0, CEIL + 4.6, 'tile', 8, 'tile', (12, 6)))
    for i, (a, b) in enumerate(((-9.0, 1.14), (1.26, 7.55))):
        for j, (c, d) in enumerate(((2.16, CEIL - .25), (-6.5, 2.04))):
            e = .07
            sheets.append(Sheet(f'door{i}{j}', (x, c + e, a + e), (0, 0, 1), (0, 1, 0), b - a - 2 * e, d - c - 2 * e, 'fridge', 20, 'brushed', (6, 6)))
            # Rounded edge around the door, back to the carcass.
            ring = [(x, c + e, a + e), (x, d - e, a + e), (x, d - e, b - e), (x, c + e, b - e)]
            out = [(x + e, c, a), (x + e, d, a), (x + e, d, b), (x + e, c, b)]
            far = [(x + .16, c, a), (x + .16, d, a), (x + .16, d, b), (x + .16, c, b)]
            way = [(0, 0, -1), (0, 1, 0), (0, 0, 1), (0, -1, 0)]
            P, N, F = [], [], []
            for k in range(4):
                m = (k + 1) % 4
                n = 9
                for t in np.linspace(0, 1, n):
                    for line, nn in ((ring, (-1, 0, 0)), (out, way[k]), (far, way[k])):
                        P.append(np.array(line[k]) * (1 - t) + np.array(line[m]) * t); N.append(nn)
                s0 = len(P) - n * 3
                for q in range(n - 1):
                    for w in range(2):
                        p = s0 + q * 3 + w
                        F += [(p, p + 1, p + 3), (p + 1, p + 4, p + 3)]
            P, N, F = np.array(P, float), np.array(N, float), np.array(F)
            flip = np.einsum('ij,ij->i', np.cross(P[F[:, 1]] - P[F[:, 0]], P[F[:, 2]] - P[F[:, 0]]), N[F[:, 0]] + N[F[:, 1]]) < 0
            F[flip] = F[flip][:, ::-1]
            C, M = paint(P, ['trim'] * len(P))
            put(Geo(P, N, C, M, F), 0)
    for z, y0, y1 in ((.72, 4.35, 6.6), (1.68, 4.35, 6.6), (.72, -1.6, .9), (1.68, -1.6, .9)):
        put(box(x - .3, x - .22, y0, y1, z - .055, z + .055, 'grip', .02, .5))
        for y in (y0 + .25, y1 - .25): put(box(x - .24, x + .02, y - .035, y + .035, z - .035, z + .035, 'grip', .01, .5))
    # Steel post and the dark side panel before the shelves.
    put(box(x + .05, x + .12, 2.03, 2.17, -8.98, 7.53, 'trim', .01, .6))
    put(box(x - .06, x + .5, FLOOR, CEIL, 7.75, 8.35, 'post', .06, .5))
    sheets.append(Sheet('side', (x + .02, FLOOR + 4, 8.35), (0, 0, 1), (0, 1, 0), 2.55, CEIL - FLOOR - 4, 'body', 12, 'brushed', (2, 8)))
    put(box(x + .02, x + 2.9, FLOOR, CEIL, 10.75, 10.9, 'body', .02, .8))

def island():
    sheets.append(slab('board', 2, 0, .5, 0, 46, .07, 'board', 16, 'board'))
    sheets.append(slab('counter', 4.1, -.3, .45, 0, 48, .06, 'counter', 20, 'counter'))
    for a, b in cuts(.25, 48): put(box(-3.8, 3.8, FLOOR, -.74, a, b, 'body', .05, 2), a + 1)

def tabletop():
    """Loose things on the counter, where the reference has them. One mesh each: blades cut them."""
    def prop(name, geo, x, z, turn=0.0): props.append((f'Prop_{name}', geo.turn('y', turn), (x, -.3, z)))
    tall = dict(cap=None, label=False, segs=30)
    # Nothing stands right next to the chef: his end of the counter must be clear for the ending.
    # When each one is cut is listed in src/kitchen.ts.
    # Left, from the chef towards the player.
    # Cut from the rim by the board down to its foot, this one leaves a tall white petal.
    prop('shell_a', bowl(.68, 1.3, 'shell', segs=34, seed=5), -2.84, 4.7)
    prop('teapot_a', lidded(.56, .95, 'teal'), -3.3, 6.1)
    prop('copper_a', pot(.5, .74, 'copper', False, 30, False), -3.0, 7.7)
    prop('bottle_a', bottle(2.6, .42, 'dark', **tall), -3.35, 9.3)
    prop('bluecup_a', cup(.36, 1.0, 'navy', 28), -2.62, 11.0)
    prop('bluecup_b', cup(.34, 1.05, 'navy', 28, 4), -3.4, 12.0)
    prop('dish_b', bowl(.46, .34, 'navy', segs=26, seed=3), -2.6, 13.2)
    prop('bowls_a', bowls(4, .62, .5, 'cream', 20, .19), -3.1, 15.2)
    prop('bottle_b', bottle(2.5, .38, 'dark', **tall), -3.0, 18.2)
    prop('teapot_c', lidded(.62, 1.15, 'teal'), -3.35, 20.9)
    prop('jar_a', jar(.37, 1.5, 'navy', None, 28, .5, .5, 2), -2.8, 23.2)
    prop('bottle_c', bottle(2.68, .43, 'dark', **tall), -2.95, 26.0)
    prop('bottle_d', bottle(1.85, .34, 'black', **tall), -3.45, 27.0)
    # Right.
    prop('bottle_e', bottle(2.4, .4, 'dark', **tall), 2.9, 5.1)
    prop('bottle_g', bottle(1.9, .33, 'black', **tall), 3.3, 6.3)
    prop('bowl_d', bowl(.72, .62, 'cream', segs=34, seed=2), 2.95, 7.9)
    prop('shell_b', spoon(1.9, .46), 2.7, 9.4, -.5)
    prop('teapot_b', lidded(.5, 1.0, 'night'), 3.25, 10.6)
    prop('bluecup_c', cup(.3, .8, 'navy', 26, 2), 2.6, 12.0)
    prop('spoon_b', spoon(2.3, .46), 2.72, 14.2, -.12)
    prop('spoon_c', spoon(2.3, .46), 3.5, 14.7, .1)
    prop('bottle_f', bottle(1.95, .33, 'black', **tall), 2.8, 17.1)
    prop('copper_b', pot(.6, .92, 'copper', False, 34, False), 3.15, 19.2)
    prop('spoon_d', spoon(3.0, .5), 3.3, 22.4, -.12)
    prop('bowls_c', bowls(4, .62, .52, 'cream', 20, .19), 3.05, 26.8)
def lidded(r, h, mat):
    """A squat glazed pot with its lid and a knob."""
    wall = curve([(r * .72, .02), (r * .95, .2 * h), (r, .42 * h), (r * .9, .64 * h), (r * .7, .76 * h)], 10)
    return lathe([(mat, [(0, .02), (r * .66, 0)] + wall), (mat, [(r * .7, .76 * h), (r * .76, .765 * h), (r * .77, .8 * h), (r * .6, .86 * h), (r * .2, .92 * h), (.06, .925 * h)]),
                  (mat, [(.06, .925 * h), (.05, .95 * h), (.1, .99 * h), (.085, 1.05 * h), (0, 1.07 * h)])], 30, .004, 1)

# ---------------------------------------------------------------- light atlas
ATLAS = (2048, 1024)
def pack():
    """Shelf packing. Gives every sheet its rectangle in the atlas, with two texels of border."""
    W, H = ATLAS
    items = sorted(sheets, key=lambda s: -min(s.w, s.h) * s.density)
    x = y = row = 0
    for s in items:
        w, h = max(4, round(s.w * s.density)), max(4, round(s.h * s.density))
        s.turned = h > w
        if s.turned: w, h = h, w
        if x + w + 4 > W: x, y, row = 0, y + row, 0
        assert x + w + 4 <= W and y + h + 4 <= H, f'atlas is full at {s.name} {w}x{h}'
        st = s.st[:, ::-1] if s.turned else s.st
        s.rect = (x + 2, y + 2, w, h)
        # Map to texel centres so that bilinear filtering never reaches the neighbour.
        s.light = (np.array([x + 2.5, y + 2.5]) + st * [w - 1, h - 1]) / [W, H]
        x += w + 4
        row = max(row, h + 4)
    log(f'atlas filled to {y + row} of {H} rows, {len(items)} sheets')

# ---------------------------------------------------------------- Blender side
def to_blender(P): return np.stack([P[:, 0], -P[:, 2], P[:, 1]], 1)
def make(name, geo, material, uv=None, light=None, at=(0, 0, 0)):
    me = bpy.data.meshes.new(name)
    P, n = to_blender(geo.P), len(geo.F)
    me.vertices.add(len(P)); me.loops.add(n * 3); me.polygons.add(n)
    me.vertices.foreach_set('co', P.astype('f').ravel())
    me.loops.foreach_set('vertex_index', geo.F.astype('i').ravel())
    me.polygons.foreach_set('loop_start', np.arange(n, dtype='i') * 3)
    me.polygons.foreach_set('use_smooth', np.ones(n, bool))
    col = me.attributes.new('Col', 'FLOAT_COLOR', 'POINT')
    col.data.foreach_set('color', np.concatenate([geo.C[:, :3], np.ones((len(P), 1))], 1).astype('f').ravel())
    for key, val in (('Rough', geo.C[:, 3]), ('Metal', geo.M)):
        me.attributes.new(key, 'FLOAT', 'POINT').data.foreach_set('value', val.astype('f'))
    for key, val in (('uv', uv), ('light', light)):
        if val is not None: me.uv_layers.new(name=key).data.foreach_set('uv', val[geo.F.ravel()].astype('f').ravel())
    me.update()
    me.normals_split_custom_set_from_vertices(to_blender(geo.N).astype('f'))
    me.materials.append(material)
    ob = bpy.data.objects.new(name, me)
    ob.location = (at[0], -at[2], at[1])
    bpy.context.collection.objects.link(ob)
    return ob

LAMPS = {'lamp': 14.0}
def material(name, pattern=None):
    """Colour from the vertices. The Metalness switch is off while irradiance is baked."""
    m = bpy.data.materials.new(name)
    if not m.node_tree: m.use_nodes = True
    t = m.node_tree
    t.nodes.clear()
    N = lambda kind, **k: (lambda n: ([setattr(n, a, b) for a, b in k.items()], n)[1])(t.nodes.new(kind))
    out, bsdf = N('ShaderNodeOutputMaterial'), N('ShaderNodeBsdfPrincipled')
    col, rough, metal = (N('ShaderNodeAttribute', attribute_name=a) for a in ('Col', 'Rough', 'Metal'))
    switch = N('ShaderNodeValue', name='Metalness', label='Metalness'); switch.outputs[0].default_value = 1
    mul = N('ShaderNodeMath', operation='MULTIPLY')
    t.links.new(metal.outputs['Fac'], mul.inputs[0]); t.links.new(switch.outputs[0], mul.inputs[1])
    clamp = N('ShaderNodeMath', operation='MINIMUM'); clamp.inputs[1].default_value = 1
    t.links.new(mul.outputs[0], clamp.inputs[0])
    t.links.new(col.outputs['Color'], bsdf.inputs['Base Color'])
    t.links.new(rough.outputs['Fac'], bsdf.inputs['Roughness'])
    t.links.new(clamp.outputs[0], bsdf.inputs['Metallic'])
    glow = N('ShaderNodeEmission')
    t.links.new(col.outputs['Color'], glow.inputs['Color'])
    power = N('ShaderNodeValue', name='Power'); power.outputs[0].default_value = LAMPS['lamp']
    t.links.new(power.outputs[0], glow.inputs['Strength'])
    pick, gate = N('ShaderNodeMixShader'), N('ShaderNodeMath', operation='GREATER_THAN')
    gate.inputs[1].default_value = 1.5
    t.links.new(metal.outputs['Fac'], gate.inputs[0]); t.links.new(gate.outputs[0], pick.inputs[0])
    t.links.new(bsdf.outputs[0], pick.inputs[1]); t.links.new(glow.outputs[0], pick.inputs[2])
    t.links.new(pick.outputs[0], out.inputs['Surface'])
    return m

def area(name, at, size, power, color, target, spread=math.pi):
    l = bpy.data.lights.new(name, 'AREA')
    l.shape, l.size, l.size_y, l.energy, l.color, l.spread = 'RECTANGLE', size[0], size[1], power, color, spread
    o = bpy.data.objects.new(name, l)
    o.location = (at[0], -at[2], at[1])
    # The first size runs along x, the second along whatever is left.
    d = to_blender(np.array([np.subtract(target, at)], float))[0]
    z = -d / np.linalg.norm(d)
    x = np.array([1., 0, 0]) - z * z[0]
    x /= np.linalg.norm(x)
    o.rotation_euler = Matrix(np.stack([x, np.cross(z, x), z], 1).tolist()).to_euler()
    o.visible_camera = o.visible_glossy = False
    bpy.context.collection.objects.link(o)
    return o
def lights():
    warm, soft = (1, .78, .54), (1, .86, .7)
    # A warm pool over the chef's end of the counter, a weaker one that follows the board.
    area('Pool', (0, 8.2, 4.5), (4.5, 9), 900, warm, (0, 0, 4.5), math.radians(105))
    area('Board', (0, 8.2, 27), (1.2, 34), 260, warm, (0, 0, 27), math.radians(38))
    # What the hood throws forward: along the fridge, down the tiles, onto the worktop.
    area('Hood', (-.6, 7.36, -7.9), (12.4, .5), 1100, (1, .86, .68), (-.6, 3.5, -1.5), math.radians(165))
    area('Tiles', (-.6, 6.45, -10.7), (12.4, .5), 340, (1, .87, .7), (-.6, 4.4, -11.9), math.radians(160))
    area('Lip', (-.6, 7.6, -5.2), (12, .4), 26, (.95, .95, 1), (-.6, 8, -7.5), math.radians(140))
    area('Slats', (-.6, 6.2, -10.2), (12, 1.5), 34, (1, .87, .7), (-.6, 7.4, -10.2))
    # The shelves are lit from the aisle.
    area('ShelfL', (1.5, 8.2, 20), (1.5, 46), 1250, soft, (-9, .5, 20), math.radians(120))
    area('ShelfR', (-1.5, 8.2, 28), (1.5, 36), 1450, soft, (8, .5, 28), math.radians(120))
    area('ShelfFar', (1, 7.8, -1), (1.2, 12), 560, soft, (-9, 1.5, -1), math.radians(120))
    for x, y, z in flames:
        p = bpy.data.lights.new('Flame', 'POINT')
        p.energy, p.color, p.shadow_soft_size = 60, (.25, .45, 1), .3
        o = bpy.data.objects.new('Flame', p)
        o.location = (x, -z - .0, y + .12)
        bpy.context.collection.objects.link(o)

def setup():
    s = bpy.context.scene
    s.render.engine = 'CYCLES'
    prefs = bpy.context.preferences.addons['cycles'].preferences
    prefs.compute_device_type = 'METAL'
    prefs.get_devices()
    for d in prefs.devices: d.use = d.type == 'METAL'
    s.cycles.device = 'GPU'
    s.cycles.use_denoising = False
    s.cycles.max_bounces, s.cycles.diffuse_bounces, s.cycles.glossy_bounces = 6, 5, 3
    s.cycles.sample_clamp_indirect = 6
    s.cycles.caustics_reflective = s.cycles.caustics_refractive = False
    s.view_settings.view_transform = 'Standard'
    s.world = s.world or bpy.data.worlds.new('World')
    if not s.world.node_tree: s.world.use_nodes = True
    bg = next(n for n in s.world.node_tree.nodes if n.type == 'BACKGROUND')
    bg.inputs[0].default_value = (.9, .8, .7, 1); bg.inputs[1].default_value = .0
def metalness(value):
    for m in bpy.data.materials:
        if m.node_tree and 'Metalness' in m.node_tree.nodes: m.node_tree.nodes['Metalness'].outputs[0].default_value = value
def only(obs):
    for o in bpy.context.selected_objects: o.select_set(False)
    for o in obs: o.select_set(True)
    bpy.context.view_layer.objects.active = obs[0]

def film(c, exposure=1.0):
    """The game's own film curve, for previews."""
    a = np.array([[.59719, .35458, .04823], [.076, .90834, .01566], [.0284, .13383, .83777]])
    b = np.array([[1.60475, -.53108, -.07367], [-.10208, 1.10813, -.00605], [-.00327, -.07276, 1.07602]])
    v = c[..., :3] * exposure / .6 @ a.T
    v = (v * (v + .0245786) - .000090537) / (v * (.983729 * v + .432951) + .238081)
    v = np.clip(v @ b.T, 0, 1)
    return np.where(v <= .0031308, v * 12.92, 1.055 * v ** (1 / 2.4) - .055)
def save_png(path, rgb):
    """rgb: height × width × 3, top row first, values 0…1 written as they are."""
    h, w = rgb.shape[:2]
    img = bpy.data.images.new('tmp', w, h, alpha=True)
    img.colorspace_settings.name = 'Non-Color'
    img.pixels.foreach_set(np.concatenate([rgb[::-1], np.ones((h, w, 1))], 2).astype('f').ravel())
    img.filepath_raw, img.file_format = path, 'PNG'
    img.save()
    bpy.data.images.remove(img)
def webp(name, rgb, quality=88, extra=()):
    png = os.path.join(TMP, name + '.png')
    save_png(png, rgb)
    subprocess.run(['cwebp', '-quiet', '-q', str(quality), '-m', '6', *extra, png, '-o', os.path.join(OUT, name + '.webp')], check=True)
def render(path, w, h, samples):
    s = bpy.context.scene
    s.render.resolution_x, s.render.resolution_y, s.render.resolution_percentage = w, h, 100
    s.cycles.samples, s.cycles.use_denoising = samples, True
    s.render.image_settings.file_format = 'OPEN_EXR'
    s.render.image_settings.color_mode = 'RGB'
    s.render.filepath = path
    bpy.ops.render.render(write_still=True)
    s.cycles.use_denoising = False
    img = bpy.data.images.load(path)
    px = np.empty(len(img.pixels), 'f'); img.pixels.foreach_get(px)
    px = px.reshape(img.size[1], img.size[0], -1)[::-1, :, :3].copy()
    bpy.data.images.remove(img)
    return px
def camera():
    o = bpy.data.objects.get('Camera')
    if not o:
        o = bpy.data.objects.new('Camera', bpy.data.cameras.new('Camera'))
        bpy.context.collection.objects.link(o)
    bpy.context.scene.camera = o
    o.data.clip_end = 200
    return o
def game_camera(front, menu=False):
    o = camera()
    p = 1 - (front - 1.5) / 30
    o.data.type = 'PERSP'
    o.data.sensor_fit = 'VERTICAL'
    o.data.angle = math.radians(35.9)
    x, y, z, pitch, yaw = (1.17, 3.1, front + 10.5, -2.4, .7) if menu else (0, 4.05 - .23 * p, front + 11.6, -(4.9 - 1.15 * p), 0)
    o.location = (x, -z, y)
    o.rotation_euler = (math.radians(90 + pitch), 0, math.radians(yaw))

# ---------------------------------------------------------------- baking
def bake_points(geos, mat, samples):
    """Irradiance at every vertex. Cycles would start its rays exactly on an edge and hit the mesh
    itself, so each vertex gets a tiny floating square instead, one texel each, that nothing sees."""
    P = np.concatenate([g.P + at for g, at in geos])
    N = np.concatenate([g.N for g, _ in geos])
    N = N / np.maximum(np.linalg.norm(N, axis=1, keepdims=True), 1e-9)
    n, W = len(P), 512
    H = math.ceil(n / W)
    side = np.cross(N, np.where(np.abs(N[:, 1:2]) < .9, [[0., 1, 0]], [[1., 0, 0]]))
    side /= np.linalg.norm(side, axis=1, keepdims=True)
    up = np.cross(N, side)
    c, r = P + N * .02, .012
    Q = np.stack([c - side * r - up * r, c + side * r - up * r, c + side * r + up * r, c - side * r + up * r], 1).reshape(-1, 3)
    i = np.arange(n)
    F = np.stack([i * 4, i * 4 + 1, i * 4 + 2, i * 4, i * 4 + 2, i * 4 + 3], 1).reshape(-1, 3)
    u, v = i % W, i // W
    uv = np.stack([np.stack([u + a, v + b], 1) for a, b in ((0, 0), (1, 0), (1, 1), (0, 1))], 1).reshape(-1, 2) / [W, H]
    m = mat.copy(); m.name = 'Points'
    white = Geo(Q, np.repeat(N, 4, 0), np.tile([.8, .8, .8, .8], (n * 4, 1)), np.zeros(n * 4), F)
    o = make('Points', white, m, light=uv)
    o.visible_diffuse = o.visible_glossy = o.visible_shadow = o.visible_transmission = o.visible_camera = False
    px = bake_image(o, (W, H), samples, 0).reshape(-1, 3)[:n]
    bpy.data.objects.remove(o)
    out, at = [], 0
    for g, _ in geos:
        k = len(g.P)
        light = px[at:at + k].astype(float)
        # A touch of smoothing along the mesh takes out the last grain.
        total, weight = light * 2, np.full(k, 2.0)
        for x, y in ((0, 1), (1, 2), (2, 0)):
            for p, q in ((x, y), (y, x)):
                np.add.at(total, g.F[:, p], light[g.F[:, q]] * .25); np.add.at(weight, g.F[:, p], .25)
        out.append(total / weight[:, None])
        at += k
    return out
def bake_image(o, size, samples, margin):
    s = bpy.context.scene
    s.cycles.samples = samples
    img = bpy.data.images.new('Bake', *size, alpha=False, float_buffer=True)
    img.colorspace_settings.name = 'Non-Color'
    for slot in o.material_slots:
        t = slot.material.node_tree
        n = t.nodes.new('ShaderNodeTexImage'); n.image = img
        t.nodes.active = n
    o.data.uv_layers.active = o.data.uv_layers['light']
    only([o])
    s.render.bake.target = 'IMAGE_TEXTURES'
    bpy.ops.object.bake(type='DIFFUSE', pass_filter={'DIRECT', 'INDIRECT'}, target='IMAGE_TEXTURES', margin=margin, margin_type='EXTEND', uv_layer='light')
    px = np.empty(size[0] * size[1] * 4, 'f'); img.pixels.foreach_get(px)
    bpy.data.images.remove(img)
    return px.reshape(size[1], size[0], 4)[:, :, :3]      # bottom row first, like UVs
def soften(atlas):
    """Remove the last grain inside each rectangle without bleeding between them."""
    out = atlas.copy()
    k = np.array([1, 4, 6, 4, 1]) / 16
    for s in sheets:
        x, y, w, h = s.rect
        a = atlas[y:y + h, x:x + w]
        for axis in (0, 1):
            if a.shape[axis] < 5: continue
            pad = [(2, 2) if i == axis else (0, 0) for i in range(3)]
            p = np.pad(a, pad, 'edge')
            a = sum(k[i] * np.take(p, np.arange(i, i + a.shape[axis]), axis) for i in range(5))
        out[y - 2:y + h + 2, x - 2:x + w + 2] = np.pad(a, ((2, 2), (2, 2), (0, 0)), 'edge')
    return out

def ramp(z, points):
    return np.interp(z, [p[0] for p in points], [p[1] for p in points])
def smear(a, *sigma):
    """Blur rows and columns by so many texels each, as a larger lamp would."""
    for axis, sg in enumerate(sigma):
        n = int(min(a.shape[axis] - 1, math.ceil(sg * 2.5)))
        if n < 1: continue
        k = np.exp(-.5 * (np.arange(-n, n + 1) / sg) ** 2); k /= k.sum()
        p = np.pad(a, [(n, n) if i == axis else (0, 0) for i in range(3)], 'edge')
        a = sum(k[i] * np.take(p, np.arange(i, i + a.shape[axis]), axis) for i in range(2 * n + 1))
    return a
DOOR, LONG = (4.6, 1.7, .25, .36), .19
def grade(atlas):
    """The table is lit like a stage: how bright it is along its length is set by hand, how the light
    lies across it comes from the bake."""
    for s in sheets:
        x, y, w, h = s.rect
        a = atlas[y - 2:y + h + 2, x - 2:x + w + 2]
        if s.turned: a = a.transpose(1, 0, 2)
        if s.name.startswith('door') or s.name == 'side':
            # The hood's lamp grazes the steel: a hot band that sinks and widens along the doors, night
            # above it and a long warm fall below. Read off the reference.
            o, span = s.geo.P.min(0), s.geo.P.max(0) - s.geo.P.min(0)
            v, u = np.mgrid[0:a.shape[0], 0:a.shape[1]]
            high = o[1] + (v - 2) / (a.shape[0] - 5) * span[1]
            deep = o[2] + (u - 2) / (a.shape[1] - 5) * span[2]
            u = (6.49 - .105 * deep) - high
            under, over = np.maximum(0, u), np.maximum(0, -u)
            beam = np.exp(-(over / .53) ** 3) * (DOOR[0] * np.exp(-(under / .46) ** 2) + DOOR[1] * np.exp(-under / .7)) + .03
            soft = np.where(high < 2.1, DOOR[3] * np.exp(-np.maximum(0, 2.1 - high) / 1.2) + .008, DOOR[2] * np.clip(1 - over / .8, 0, 1))
            if s.name == 'side': beam, soft = beam * .0 + .02, soft * .3
            grain = a @ [.2126, .7152, .0722]
            for _ in range(6):
                for axis in (0, 1): grain = (np.roll(grain, 1, axis) + grain + np.roll(grain, -1, axis)) / 3
            shade = np.clip(grain / np.maximum(np.median(grain), 1e-4), .4, 1)
            # Towards the player it is steel alone that carries the band, without a mirrored lamp.
            beam *= 1 + .25 * np.clip((deep + 7.5) / 4, 0, 1)
            a[:] = (beam[..., None] * [1, .76, .54] + soft[..., None] * [1, .8, .58]) * shade[..., None]
            continue
        if s.name in ('back', 'rear'):
            o, span = s.geo.P.min(0), s.geo.P.max(0) - s.geo.P.min(0)
            v, u = np.mgrid[0:a.shape[0], 0:a.shape[1]]
            high = o[1] + (v - 2) / (a.shape[0] - 5) * span[1]
            if s.name == 'rear':
                # Nothing of the room's light reaches it while it is covered, so it is set by hand.
                away = BACK + (u - 2) / (a.shape[1] - 5) * span[2]
                a[:] = (.7 * np.exp(-((high - 1.2) / 3.0) ** 2) * np.clip(1.1 - (away + 9) / 30, .5, 1))[..., None] * [1, .86, .62]
            else:
                # Under the hood the lamps leave two warm patches; below the rail it gets dark soon.
                along = o[0] + (u - 2) / (a.shape[1] - 5) * span[0]
                patch = sum(np.clip(1.35 - np.abs(along - c) / 1.7, 0, 1) for c in (-3.7, 0, 3.9)) * np.exp(-((high - 6.85) / .95) ** 2)
                lit = (.74 + .06 * np.clip((high - 3.6) / 2.2, 0, 1))[..., None] * [1.08, .95, .78] + .5 * patch[..., None] * [1.06, 1, 1]
                # Nobody sees the wall above the hood until the ceiling is gone, and then it is night up there.
                # Copper and flames tint the bake orange down there; the picture should stay olive.
                a[:] = (a @ [.2126, .7152, .0722])[..., None] * [1.12, .98, .74] * lit
                # Beside the niche it is only seen once the room comes apart, and has to carry the picture then.
                beside = np.clip((np.abs(along + .6) - 6.75) / .2, 0, 1)
                a[:] = np.maximum(a, (beside * .7 * np.exp(-(np.maximum(0, high - 2) / 2.9) ** 2))[..., None] * [1.05, .84, .5])
                a *= np.clip((8 - high) / (.5 + beside), .03, 1)[..., None]
            continue
        if s.name == 'lip':
            # One soft neutral glow in the middle of the steel.
            along = (np.arange(a.shape[1]) - 2) / (a.shape[1] - 5) * s.w - s.w / 2
            have = a @ [.2126, .7152, .0722]
            a[:] = (have * (1.95 + 1.25 * np.exp(-((along - 1) / 3.1) ** 2)))[..., None] * [1, 1, .98]
            continue
        if s.name.startswith(('left', 'right')):
            # Dark glazed walls: a wide soft lamp leaves no hard shadow lines of the shelves on them.
            deep = np.linspace(s.geo.P[0, 2], s.geo.P[-1, 2], a.shape[1])[None]
            high = np.linspace(-4.6, CEIL, a.shape[0])[:, None]
            # A little warm light is everywhere; near the chef the hood adds its own.
            right = s.name.startswith('right')
            soft = (.34 if right else .17) + (.3 * np.clip((-4 - deep) / 5, 0, 1) + .42 * np.clip((15 - deep) / 9, 0, 1) if s.name == 'left0' else 0)
            soft = soft * (.85 + .15 * np.clip((high - 1.5) / 3, 0, 1))
            # The far end of the aisle, where the run begins, is darker still on the left.
            away = 1 - (0 if right else .35) * np.clip((deep - 6) / 12, 0, 1)
            # Every shelf throws a soft shadow on the wall below it, and each bay gets less than the one above.
            share = np.full_like(high, .08)
            for y0, y1, gain in ((-3, .2, .2), (.2, 3.4, .5), (3.4, 6.5, 1), (6.5, CEIL, .45)):
                if gain == .5 and not right: gain = .34
                t = np.clip(((high - y0) / (y1 - y0) - .5) / .32, 0, 1)
                share = np.where((high >= y0) & (high < y1), gain * (1 - .72 * t * t * (3 - 2 * t)), share)
            have = smear(a, .55 * s.density, .5 * s.density) @ [.2126, .7152, .0722]
            a[:] = (away * share * (have * LONG + soft))[..., None] * ([1.03, .92, .57] if right else [1.17, .82, .42])
            continue
        if s.name == 'cheek':
            have = smear(a, 4, 4) @ [.2126, .7152, .0722]
            a[:] = (.5 * np.clip(have / np.median(have), .5, 1.25))[..., None] * [1, .8, .48]
            continue
        if s.name.startswith('shelf'):
            a[:] = smear(a, *([.16 * s.density] * 2))
            continue
        if s.kind not in ('board', 'counter'): continue
        v = (np.arange(a.shape[0]) - 2) / (a.shape[0] - 4) * s.h - (.45 if s.kind == 'counter' else .5)
        want = ramp(v, [(0, .46), (3, .54), (9, .6), (14.5, .56), (18, .3), (22, .13), (27, .055), (40, .035)] if s.kind == 'counter'
                    else [(0, .72), (4, .86), (16, .88), (28, .8), (40, .6)])
        have = a @ [.2126, .7152, .0722]
        mid_ = have[:, a.shape[1] // 4:a.shape[1] // 4 * 3] if s.kind == 'board' else np.concatenate([have[:, int(a.shape[1] * .1):int(a.shape[1] * .22)], have[:, int(a.shape[1] * .78):int(a.shape[1] * .9)]], 1)
        a *= (want / np.maximum(mid_.mean(1), 1e-4))[:, None, None]
    return atlas
PROBES = [(0, 3.2, 3.0), (0, 3.2, 26.0)]
LOBES = [(512, 256, 0), (256, 128, .25), (128, 64, .45), (64, 32, .65), (32, 16, .85)]
def directions(w, h):
    u, v = np.meshgrid((np.arange(w) + .5) / w, 1 - (np.arange(h) + .5) / h)
    phi, t = (u - .5) * 2 * math.pi, (v - .5) * math.pi
    return np.stack([np.cos(t) * np.sin(phi), np.sin(t), -np.cos(t) * np.cos(phi)], -1)
def shrink(img, w, h):
    return img.reshape(h, img.shape[0] // h, w, img.shape[1] // w, 3).mean((1, 3))
def blur(img, w, h, rough):
    """What a surface this rough reflects from each direction."""
    src = shrink(img, 256, 128) if w > 64 else shrink(img, 128, 64)
    D = directions(src.shape[1], src.shape[0]).reshape(-1, 3).astype('f')
    area_ = np.sqrt(np.maximum(1e-6, 1 - D[:, 1] ** 2))
    S = src.reshape(-1, 3).astype('f')
    a2 = rough ** 4
    sharp = max(1.5, (2 / a2 - 2) / 4)
    O = directions(w, h).reshape(-1, 3).astype('f')
    out = np.empty((len(O), 3), 'f')
    for i in range(0, len(O), 2048):
        k = np.exp(sharp * (O[i:i + 2048] @ D.T - 1)) * area_
        out[i:i + 2048] = k @ S / k.sum(1, keepdims=True)
    return out.reshape(h, w, 3)
def rgb9e5(c):
    c = np.clip(c, 0, 60000)
    m = np.maximum(c.max(-1), 1e-9)
    e = np.maximum(-16, np.floor(np.log2(m))) + 1
    k = np.round(m / 2.0 ** (e - 9)) >= 512
    e = e + k
    v = np.minimum(511, np.round(c / 2.0 ** (e - 9)[..., None])).astype(np.uint32)
    return v[..., 0] | v[..., 1] << 9 | v[..., 2] << 18 | (e + 15).astype(np.uint32) << 27
def bake_probes(samples):
    o = camera()
    o.data.type = 'PANO'
    o.data.panorama_type = 'EQUIRECTANGULAR'
    data = []
    for i, (x, y, z) in enumerate(PROBES):
        o.location, o.rotation_euler = (x, -z, y), (math.pi / 2, 0, 0)
        img = np.minimum(render(os.path.join(TMP, f'probe{i}.exr'), 1024, 512, samples), 40)
        for w, h, rough in LOBES:
            level = shrink(img, w, h) if rough == 0 else blur(img, w, h, rough)
            # Rows from the bottom up, as a data texture wants them.
            data.append(rgb9e5(level[::-1]).ravel())
    np.concatenate(data).astype('<u4').tofile(os.path.join(OUT, 'probes.bin'))

# ---------------------------------------------------------------- textures
def grid_noise(rng, h, w, ch, cw):
    """Smooth random field with about ch × cw bumps."""
    g = rng.random((ch + 3, cw + 3))
    def up(a, n, axis):
        m = a.shape[axis] - 3
        t = np.arange(n) / n * m
        i = t.astype(int); f = t - i
        take = lambda k: np.take(a, i + k, axis)
        f = f.reshape([-1 if d == axis else 1 for d in range(2)])
        return ((1 - f) ** 3 * take(0) + (3 * f ** 3 - 6 * f ** 2 + 4) * take(1) + (-3 * f ** 3 + 3 * f ** 2 + 3 * f + 1) * take(2) + f ** 3 * take(3)) / 6
    return up(up(g, h, 0), w, 1)
def wood_texture():
    """Straight-grained staves glued side by side. Width covers the folded board, length its 46.5 units."""
    W, H = 1024, 4096
    rng = np.random.default_rng(11)
    across = np.arange(W) / W * 5.0         # units, folded width
    edges = np.array([0, .55, 1.32, 2.18, 2.93, 3.74, 4.45, 5.01])
    img, gloss = np.zeros((H, W, 3)), np.zeros((H, W))
    light, mid, dark = lin('d6a482'), lin('c69470'), lin('a27052')
    for k in range(len(edges) - 1):
        cols = np.where((across >= edges[k]) & (across < edges[k + 1]))[0]
        n = len(cols)
        drift = (grid_noise(rng, H, 1, 7, 1)[:, 0] - .5) * 60 + (grid_noise(rng, H, 1, 26, 1)[:, 0] - .5) * 10
        # Year lines: a few widths of stripes, bent a little along the plank.
        lines = np.zeros((H, n))
        for count, amp in ((n // 26, .5), (n // 9, .6), (n // 4, .6), (n // 2, .6)):
            stripe = grid_noise(rng, 1, n * 2, 1, max(2, count * 2))[0]
            x = np.arange(n) + drift[:, None] * .1 + n / 2
            i = np.clip(x.astype(int), 0, n * 2 - 2); f = x - i
            lines += amp * ((stripe[i] * (1 - f) + stripe[i + 1] * f) - .5)
        fibre = grid_noise(rng, H, n, 170, n // 2) - .5
        pore = grid_noise(rng, H, n, 420, n) - .5
        tone = .54 + .11 * (rng.random() - .5) * 2 + lines * .68 + fibre * .22 - np.clip(pore - .13, 0, 1) * 1.1
        base = np.where(tone[..., None] > .5, mid + (light - mid) * np.clip(tone[..., None] - .5, 0, .6) * 2, dark + (mid - dark) * np.clip(tone[..., None], 0, .5) * 2)
        base *= 1 + .11 * (-1) ** k * rng.uniform(.5, 1)
        d = np.minimum(np.arange(n), n - 1 - np.arange(n))
        base *= (1 - .2 * np.exp(-(d / 1.3) ** 2))[None, :, None]
        img[:, cols] = base
    # Use has left darker, uneven patches that cross the staves.
    wear = .55 * grid_noise(rng, H, W, 58, 7) + .3 * grid_noise(rng, H, W, 130, 16) + .15 * grid_noise(rng, H, W, 300, 38)
    patch = np.clip((wear - .53) * 14, 0, 1)
    img *= (1 - .23 * patch)[..., None] * np.array([1, .97, .93]) ** patch[..., None]
    gloss = np.clip(.5 + (wear - .5) * 2.2 + (grid_noise(rng, H, W, 90, 11) - .5) * .9, 0, 1)
    # Small knots, mostly at the far end.
    yy, xx = np.mgrid[0:H, 0:W]
    for _ in range(34):
        cy, cx = int(H * rng.random() ** 2.2), int(W * (.14 + .72 * rng.random()))
        r = rng.uniform(3, 7)
        y0, y1, x0, x1 = max(0, cy - 60), min(H, cy + 60), max(0, cx - 40), min(W, cx + 40)
        q = np.hypot((xx[y0:y1, x0:x1] - cx) / r, (yy[y0:y1, x0:x1] - cy) / (r * .62))
        img[y0:y1, x0:x1] *= (1 - .42 * np.exp(-q ** 3))[..., None]
    enc = np.sqrt(np.clip(img, 0, 1))
    webp('board', enc, 84)
    small = gloss.reshape(H // 8, 8, W // 4, 4).mean((1, 3))
    webp('varnish', np.repeat(small[..., None], 3, 2), 80)
def tile_texture():
    """Glazed vertical tiles, 16 × 4 of them, repeating. R,G: slope. B: tone with dark joints."""
    N = 1024
    cols, rows = 16, 4
    rng = np.random.default_rng(5)
    u, v = np.meshgrid((np.arange(N) + .5) / N * cols, (np.arange(N) + .5) / N * rows)
    i, fu = u.astype(int), u % 1
    v2 = v + (i % 2) * 0
    j, fv = v2.astype(int) % rows, v2 % 1
    tilt = rng.normal(0, 1, (rows, cols, 2)) * [.15, .05]
    tone = .84 + .22 * rng.random((rows, cols))
    wide, tall = N / cols, N / rows
    eu, ev = np.minimum(fu, 1 - fu) * wide, np.minimum(fv, 1 - fv) * tall      # texels to the joint
    joint = np.clip((np.minimum(eu, ev + 3) - 2.2) / 3, 0, 1)
    # Pillow shape: bends down towards the joints, and the glaze is never quite flat.
    nx = np.sign(fu - .5) * np.exp(-((eu - 2) / 4.0).clip(0)) * .4 + (fu - .5) * .22 + tilt[j, i, 0]
    ny = np.sign(fv - .5) * np.exp(-((ev - 2) / 5.0).clip(0)) * .55 + tilt[j, i, 1]
    def loop(ch, cw):
        g = np.random.default_rng(ch * 31 + cw).random((ch, cw))
        g = np.pad(g, 2, 'wrap')
        from_ = lambda n, c: np.arange(n) / n * c + 2
        y, x = from_(N, ch), from_(N, cw)
        yi, xi = y.astype(int), x.astype(int)
        fy, fx = (y - yi)[:, None], (x - xi)[None]
        fy, fx = fy * fy * (3 - 2 * fy), fx * fx * (3 - 2 * fx)
        q = lambda a, b: g[np.ix_(yi + a, xi + b)]
        return (q(0, 0) * (1 - fy) + q(1, 0) * fy) * (1 - fx) + (q(0, 1) * (1 - fy) + q(1, 1) * fy) * fx
    wave = loop(10, 40) + .5 * loop(24, 90)
    nx += (np.roll(wave, -2, 1) - np.roll(wave, 2, 1)) * .28
    ny += (np.roll(wave, -2, 0) - np.roll(wave, 2, 0)) * .28
    shade = tone[j, i] * (.93 + .14 * loop(13, 60)) * joint + .36 * (1 - joint)
    nx, ny = nx * joint, ny * joint
    webp('tiles', np.stack([nx * .5 + .5, ny * .5 + .5, np.clip(shade / 1.2, 0, 1)], -1), 90)

# ---------------------------------------------------------------- export
LIGHT_MAX = 10.0
def enc_light(c): return np.sqrt(np.clip(c / LIGHT_MAX, 0, 1))
class Glb:
    def __init__(s): s.bin, s.views, s.acc, s.meshes, s.nodes = bytearray(), [], [], [], []
    def add(s, a, kind, comp, normalized=False, target=34962, bounds=False):
        while len(s.bin) % 4: s.bin.append(0)
        raw = a.tobytes()
        stride = a.shape[1] * a.itemsize if a.ndim > 1 else None
        view = {'buffer': 0, 'byteOffset': len(s.bin), 'byteLength': len(raw), 'target': target}
        size = {'SCALAR': 1, 'VEC2': 2, 'VEC3': 3, 'VEC4': 4}[kind] * a.itemsize
        if target == 34962 and stride and stride != size or size % 4 and target == 34962: view['byteStride'] = stride
        s.bin += raw
        s.views.append(view)
        acc = {'bufferView': len(s.views) - 1, 'componentType': comp, 'count': len(a), 'type': kind}
        if normalized: acc['normalized'] = True
        if bounds: acc['min'], acc['max'] = a[:, :3].min(0).tolist(), a[:, :3].max(0).tolist()
        s.acc.append(acc)
        return len(s.acc) - 1
    def mesh(s, name, geo, light=None, emit=None, uv=None, st=None, kind=None, at=(0, 0, 0)):
        """Positions are 16-bit inside the mesh's own box; the node carries the box."""
        lo, hi = geo.P.min(0), geo.P.max(0)
        mid, half = (lo + hi) / 2, np.maximum((hi - lo) / 2, 1e-4)
        p = np.zeros((len(geo.P), 4), '<i2'); p[:, :3] = np.round((geo.P - mid) / half * 32767)
        n = np.zeros((len(geo.P), 4), 'i1'); n[:, :3] = np.round(geo.N / np.maximum(np.linalg.norm(geo.N, axis=1, keepdims=True), 1e-9) * 127)
        metal = np.where(geo.M > 1.5, 1, np.minimum(geo.M, 1) * .9)
        byte = lambda a: np.round(np.clip(a, 0, 1) * 255).astype('u1')
        at_ = {'POSITION': s.add(p, 'VEC3', 5122, True, bounds=True), 'NORMAL': s.add(n, 'VEC3', 5120, True),
               '_ALBEDO': s.add(byte(np.concatenate([np.sqrt(geo.C[:, :3]), geo.C[:, 3:]], 1)), 'VEC4', 5121, True)}
        rgb = np.zeros((len(geo.P), 3)) if light is None else enc_light(light)
        glowing = geo.M > 1.5
        if emit is not None: rgb[glowing] = emit[glowing, None]
        if kind is not None: rgb[:] = kind
        at_['_LIGHT'] = s.add(byte(np.concatenate([rgb, metal[:, None]], 1)), 'VEC4', 5121, True)
        if uv is not None: at_['TEXCOORD_0'] = s.add(uv.astype('<f4'), 'VEC2', 5126)
        if st is not None: at_['TEXCOORD_1'] = s.add(st.astype('<f4'), 'VEC2', 5126)
        big = len(geo.P) > 65535
        # The coarser triangles share every vertex; they are a mesh of their own in the file.
        for label, F in ((name, geo.F), (name.replace('Solid', 'Lite'), geo.L)):
            ix = s.add(F.astype('<u4' if big else '<u2').ravel(), 'SCALAR', 5125 if big else 5123, target=34963)
            s.meshes.append({'name': label, 'primitives': [{'attributes': at_, 'indices': ix, 'material': 0}]})
            s.nodes.append({'name': label, 'mesh': len(s.meshes) - 1, 'translation': (mid + at).tolist(), 'scale': half.tolist(), 'extras': {'at': list(map(float, at))}})
            if not name.startswith('Solid'): break
    def write(s, path, extras):
        while len(s.bin) % 4: s.bin.append(0)
        doc = {'asset': {'version': '2.0', 'generator': 'tools/kitchen.py'}, 'scene': 0, 'scenes': [{'nodes': list(range(len(s.nodes))), 'extras': extras}],
               'extensionsUsed': ['KHR_mesh_quantization'], 'extensionsRequired': ['KHR_mesh_quantization'], 'materials': [{'name': 'Kitchen'}],
               'nodes': s.nodes, 'meshes': s.meshes, 'accessors': s.acc, 'bufferViews': s.views, 'buffers': [{'byteLength': len(s.bin)}]}
        js = json.dumps(doc, separators=(',', ':')).encode()
        js += b' ' * (-len(js) % 4)
        with open(path, 'wb') as f:
            f.write(struct.pack('<4sII', b'glTF', 2, 12 + 8 + len(js) + 8 + len(s.bin)))
            f.write(struct.pack('<I4s', len(js), b'JSON') + js + struct.pack('<I4s', len(s.bin), b'BIN\0') + s.bin)

def parts_of(things, most=60000):
    """Join things from the chef towards the player, each part small enough for 16-bit indices."""
    out, now, size = [], [], 0
    for g in sorted(things, key=lambda g: g.P[:, 2].mean()):
        if size + len(g.P) > most: out, now, size = out + [join(now)], [], 0
        now.append(g); size += len(g.P)
    return out + [join(now)]
KIND = {'plain': (0, 0, 0), 'wood': (1, 0, 0), 'brushed': (0, 1, 0), 'tile': (0, 0, 0), 'board': (0, 0, 0), 'counter': (0, 0, 0)}
def sheet_group(s):
    if s.kind in ('tile', 'board', 'counter'): return {'tile': 'Tiles', 'board': 'Board', 'counter': 'Counter'}[s.kind]
    return 'Sheets'

def main():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    setup()
    shell(); niche(); fridge(); island(); tabletop()
    pack()
    mat = material('Kitchen')
    statics = [(f'Solid{k}_{i}', g) for k in range(len(ZONES) + 1) for i, g in enumerate(parts_of([g for z, g in solids if z == k]))]
    tris = [len(g.F) for _, g in statics], sum(len(s.geo.F) for s in sheets), sum(len(g.F) for _, g, _ in props)
    log('triangles: solid', tris[0], 'coarse', [len(g.L) for _, g in statics], 'sheets', tris[1], 'props', tris[2], 'total', sum(tris[0]) + tris[1] + tris[2], 'vertices', sum(len(g.P) for _, g in statics))
    for n, g, _ in props:
        if not 200 < len(g.F) < 1600: log('  odd size', n, len(g.F))
    for n, g in statics: make(n, g, mat)
    prop_obs = [make(n, g, mat, at=at) for n, g, at in props]
    allsheets = Geo(*(np.concatenate([getattr(s.geo, k) for s in sheets]) for k in 'PNCM'), join([s.geo for s in sheets]).F)
    sheet_ob = make('Sheets', allsheets, mat, np.concatenate([s.uv for s in sheets]), np.concatenate([s.light for s in sheets]))
    lights()
    if '--no-blend' not in ARGV:
        game_camera(31.5, True)
        bpy.ops.wm.save_as_mainfile(filepath=os.path.join(ROOT, 'art', 'Kitchen.blend'), compress=True)
        log('saved art/Kitchen.blend')
    if PREVIEW:
        os.makedirs(PREVIEW, exist_ok=True)
        for name, front, menu in (('title', 31.5, True), ('mid', 15.2, False), ('late', 11.1, False)):
            game_camera(front, menu)
            save_png(os.path.join(PREVIEW, f'{name}.png'), film(render(os.path.join(TMP, 'p.exr'), 888, 446, 48)))
        log('previews')
    wood_texture(); tile_texture()
    log('textures')
    if NO_BAKE:
        points = [np.full((len(g.P), 3), .25) for g in [g for _, g in statics] + [g for _, g, _ in props]]
        atlas = np.full((ATLAS[1], ATLAS[0], 3), .25)
    elif CACHE and os.path.exists(CACHE):
        # Only the grading changed.
        old = np.load(CACHE)
        points = np.split(old['points'], np.cumsum([len(g.P) for g in [g for _, g in statics] + [g for _, g, _ in props]])[:-1])
        old['probes'].tofile(os.path.join(OUT, 'probes.bin'))
        atlas = grade(old['raw'])
    else:
        bake_probes(64 if QUICK else 256)
        log('probes')
        metalness(0)
        # Loose props leave no baked shadow: they move. Their shade is drawn live.
        points = bake_points([(g, (0, 0, 0)) for _, g in statics] + [(g, at) for _, g, at in props], mat, 400 if QUICK else 2048)
        log('vertices')
        for o in prop_obs: o.hide_render = True
        raw = soften(bake_image(sheet_ob, ATLAS, 64 if QUICK else 1024, 3))
        if CACHE: np.savez(CACHE, raw=raw, points=np.concatenate(points), probes=np.fromfile(os.path.join(OUT, 'probes.bin'), 'u1'))
        atlas = grade(raw)
        log('atlas')
    webp('light', enc_light(atlas), 92)
    glb = Glb()
    for (n, g), light in zip(statics, points): glb.mesh(n, g, light, np.maximum(0, g.M - 2))
    for (n, g, at), light in zip(props, points[len(statics):]): glb.mesh(n, g, light, at=at)
    def sheet_mesh(name, list_):
        g = join([s.geo for s in list_])
        glb.mesh(name, g, kind=np.concatenate([np.tile(KIND[s.kind], (len(s.geo.P), 1)) for s in list_]), uv=np.concatenate([s.uv for s in list_]), st=np.concatenate([s.light for s in list_]))
    far = lambda s: s.geo.P[:, 2].max() <= 18.01 or s.name in ('ceiling', 'floor')
    for base in ('Tiles', 'Sheets'):
        mine = [s for s in sheets if sheet_group(s) == base]
        sheet_mesh(base + '0', [s for s in mine if far(s)])
        sheet_mesh(base + '1', [s for s in mine if not far(s)])
    for base in ('Board', 'Counter'): sheet_mesh(base, [s for s in sheets if sheet_group(s) == base])
    glb.write(os.path.join(OUT, 'kitchen.glb'), {'flames': flames, 'probes': PROBES, 'lobes': [l[:2] for l in LOBES], 'lightMax': LIGHT_MAX})
    for f in sorted(os.listdir(OUT)): log(f, os.path.getsize(os.path.join(OUT, f)) // 1024, 'KB')
main()
