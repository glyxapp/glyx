"""Logo concepts: an icosahedron (20 faces) whose faces are hexagons.

Each triangle of the icosahedron has its corners cut off into a hexagon tile;
where five tiles meet at a vertex a small gap is left, since no closed solid
is made of hexagons alone (Euler: it needs twelve pentagons). Seen down a
3-fold axis the solid's outline is a pointy-top hexagon; that view became
the mark (tools/brand/mark.py).
A Goldberg sphere GP(2,0) (30 hexagons, 12 pentagons) is drawn to compare.

Writes docs/brand/concepts/hexa-*.svg, hexa.html (the concepts) and
hexa-spin.html (concept 1 moving); --gif also writes each animation as GIFs:

    python tools/brand/hexball.py [--gif]
"""
import math
import sys

from pathlib import Path

import numpy as np

OUT = Path(__file__).resolve().parents[2] / "docs" / "brand" / "concepts"
PHI = (1 + 5 ** 0.5) / 2
STOPS = [(0, "#00D4FF"), (0.24, "#2563FF"), (0.48, "#8B3DFF"),
         (0.7, "#FF2D9A"), (0.86, "#FF7A00"), (1, "#FFC400")]
NAVY = "#0B1026"


# ---------- geometry ----------

def icosahedron():
    v = []
    for a in (-1, 1):
        for b in (-PHI, PHI):
            v += [(0, a, b), (a, b, 0), (b, 0, a)]
    v = np.array(v, float)
    v /= np.linalg.norm(v[0])
    edge = min(np.linalg.norm(v[0] - v[j]) for j in range(1, 12))
    near = lambda i, j: abs(np.linalg.norm(v[i] - v[j]) - edge) < 1e-6
    faces = [(i, j, k) for i in range(12) for j in range(i + 1, 12) for k in range(j + 1, 12)
             if near(i, j) and near(j, k) and near(i, k)]
    return v, faces


def ordered(points, normal):
    """Sort coplanar-ish points counterclockwise around their centre, seen from `normal`."""
    c = points.mean(0)
    u = points[0] - c
    u -= normal * (u @ normal)
    u /= np.linalg.norm(u)
    w = np.cross(normal, u)
    ang = [math.atan2((p - c) @ w, (p - c) @ u) for p in points]
    return points[np.argsort(ang)]


def icosa_hexes(cut=1 / 3):
    """The icosahedron's 20 triangles, each with its corners cut off into a hexagon.

    cut=1/3 gives regular hexagons (the truncated icosahedron's); smaller cuts keep
    more of each triangle, so the outline stays closer to the icosahedron's.
    """
    v, faces = icosahedron()
    out = []
    for a, b, c in faces:
        pts = []
        for p, q in ((a, b), (b, c), (c, a)):
            pts += [v[p] + (v[q] - v[p]) * cut, v[p] + (v[q] - v[p]) * (1 - cut)]
        pts = np.array(pts)
        n = np.cross(v[b] - v[a], v[c] - v[a])
        n /= np.linalg.norm(n)
        if n @ pts.mean(0) < 0:
            n = -n
        out.append(("hex", ordered(pts, n)))
    return out


def icosa_view(tilt_x=0, tilt_y=0):
    """Down a 3-fold axis: the outline is a pointy-top hexagon, one face in the middle."""
    v, f = icosahedron()
    c = v[list(f[0])].sum(0)
    return tilt(tilt_x, tilt_y) @ look_at(c, v[f[0][0]] - c / 3)


def goldberg(freq):
    """GP(freq,0): the dual of the icosahedron subdivided `freq` times."""
    v, faces = icosahedron()
    verts, index, tris = [], {}, []

    def vid(p):
        p = p / np.linalg.norm(p)
        key = tuple(np.round(p, 6))
        if key not in index:
            index[key] = len(verts)
            verts.append(p)
        return index[key]

    for a, b, c in faces:
        A, B, C = v[a], v[b], v[c]
        P = lambda i, j: A + (B - A) * i / freq + (C - A) * j / freq
        for i in range(freq):
            for j in range(freq - i):
                tris.append((vid(P(i, j)), vid(P(i + 1, j)), vid(P(i, j + 1))))
                if i + j < freq - 1:
                    tris.append((vid(P(i + 1, j)), vid(P(i + 1, j + 1)), vid(P(i, j + 1))))
    verts = np.array(verts)
    cent = np.array([verts[list(t)].mean(0) for t in tris])
    cent /= np.linalg.norm(cent, axis=1)[:, None]
    out = []
    for k, p in enumerate(verts):
        pts = np.array([cent[t] for t, tri in enumerate(tris) if k in tri])
        out.append(("hex" if len(pts) == 6 else "pent", ordered(pts, p)))
    return out


def look_at(axis, up_hint):
    """Rotation taking `axis` to +z (towards the viewer) and `up_hint` to screen-up."""
    z = axis / np.linalg.norm(axis)
    y = up_hint - z * (up_hint @ z)
    y /= np.linalg.norm(y)
    x = np.cross(y, z)
    return np.array([x, y, z])


def tilt(deg_x, deg_y):
    a, b = math.radians(deg_x), math.radians(deg_y)
    rx = np.array([[1, 0, 0], [0, math.cos(a), -math.sin(a)], [0, math.sin(a), math.cos(a)]])
    ry = np.array([[math.cos(b), 0, math.sin(b)], [0, 1, 0], [-math.sin(b), 0, math.cos(b)]])
    return ry @ rx


def facing_hex(faces):
    """A view with one hexagon face-on and one of its corners pointing up."""
    kind, pts = next(f for f in faces if f[0] == "hex")
    c = pts.mean(0)
    return look_at(c, pts[np.argmax([(p - c)[2] for p in pts])] - c)


# ---------- colour ----------

def hex2rgb(h):
    return np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], float)


def rgb2hex(c):
    c = np.clip(np.round(c), 0, 255).astype(int)
    return "#%02X%02X%02X" % tuple(c)


def grad(t, stops=STOPS):
    t = min(max(t, 0), 1)
    for (t0, c0), (t1, c1) in zip(stops, stops[1:]):
        if t <= t1:
            k = (t - t0) / (t1 - t0)
            return hex2rgb(c0) * (1 - k) + hex2rgb(c1) * k
    return hex2rgb(stops[-1][1])


def mix(a, b, k):
    return a * (1 - k) + b * k


LIGHT = np.array([-0.45, 0.6, 0.66])
LIGHT /= np.linalg.norm(LIGHT)


def shade(base, n, amount=0.5):
    lam = max(n @ LIGHT, 0)
    c = mix(base, hex2rgb(NAVY), (1 - lam) * amount)
    spec = max(lam - 0.8, 0) / 0.2
    return mix(c, np.full(3, 255.0), spec * 0.18)


# ---------- drawing ----------

R = 222  # sphere radius in the 512 box
CX = CY = 256


def to2d(p):
    return np.array([CX + p[0] * R, CY - p[1] * R])


def rounded(pts, r):
    """Closed path through 2D points with each corner rounded by `r` (fraction of the shorter edge)."""
    n = len(pts)
    d = ""
    for i in range(n):
        p0, p1, p2 = pts[i - 1], pts[i], pts[(i + 1) % n]
        e = min(np.linalg.norm(p1 - p0), np.linalg.norm(p2 - p1)) * r
        a = p1 + (p0 - p1) / np.linalg.norm(p0 - p1) * e
        b = p1 + (p2 - p1) / np.linalg.norm(p2 - p1) * e
        d += ("M" if i == 0 else "L") + f"{a[0]:.1f},{a[1]:.1f}Q{p1[0]:.1f},{p1[1]:.1f} {b[0]:.1f},{b[1]:.1f}"
    return d + "Z"


def inset(pts, k):
    c = pts.mean(0)
    return c + (pts - c) * k


SPAN = [CX + CY - 2 * R, CX + CY + 2 * R]


def tint(pts2d, stops=STOPS):
    """Brand gradient along the screen diagonal, top-left cyan to bottom-right yellow."""
    c = pts2d.mean(0)
    t = (c[0] + c[1] - SPAN[0]) / (SPAN[1] - SPAN[0])
    return grad(0.03 + t * 0.94, stops)


def spread(faces, rot):
    """Stretch the gradient over the faces that will be seen."""
    d = [(to2d(m)[0] + to2d(m)[1]) for m in (pts.mean(0) @ rot.T for _, pts in faces) if m[2] > 0.02]
    SPAN[:] = [min(d), max(d)]


def normal(p):
    n = np.cross(p[1] - p[0], p[2] - p[0])
    n /= np.linalg.norm(n)
    return n if n @ p.mean(0) > 0 else -n


def svg(body, defs=""):
    d = f"<defs>{defs}</defs>" if defs else ""
    return f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">{d}{body}</svg>'


def face_tints(faces, ref):
    """Colour each face by where it sits in the `ref` view, so the colour turns with the solid."""
    t = np.array([(lambda m: m[0] - m[1])(pts.mean(0) @ ref.T) for _, pts in faces])
    t = (t - t.min()) / (t.max() - t.min())
    return [grad(0.03 + x * 0.94) for x in t]


def ball(faces, rot, *, k=0.84, corner=0.28, pent=None, light=0.32, cull=0.1, mono=None, stroke=None, tints=None,
         stops=STOPS, focus=None):
    """Front faces of the solid, each inset into its own rounded tile.

    tints: one colour per face (face_tints) instead of the gradient fixed to the screen.

    pent: None leaves pentagons open, a colour fills them, "tint" shades them like hexagons.
    mono: one flat colour for every tile (single-colour marks).
    stroke: draw outlines of this width instead of filling.
    focus: (lighten, grow) for the tile that faces the viewer: unshaded, mixed with white by `lighten`
      and scaled by `grow` about its centre, so the eye lands on it.
    """
    spread(faces, rot)
    out = []
    for i, (kind, pts) in enumerate(faces):
        p = pts @ rot.T
        n = normal(p)
        if n[2] <= cull:
            continue
        if kind == "pent" and pent is None:
            continue
        p2 = np.array([to2d(q) for q in inset(p, k)])
        front = focus and not mono and n[2] > 0.9
        if front:
            c = p2.mean(0)
            p2 = c + (p2 - c) * focus[1]
        d = rounded(p2, corner)
        if front:
            col = rgb2hex(mix(tints[i] if tints is not None else tint(p2, stops), np.full(3, 255.0), focus[0]))
        elif mono:
            col = mono
        elif kind == "pent" and pent != "tint":
            col = rgb2hex(shade(hex2rgb(pent), n, light * 0.6))
        else:
            col = rgb2hex(shade(tints[i] if tints is not None else tint(p2, stops), n, light))
        if stroke:
            out.append(f'<path d="{d}" fill="none" stroke="{col}" stroke-width="{stroke}" stroke-linejoin="round"/>')
        else:
            out.append(f'<path d="{d}" fill="{col}"/>')
    return "".join(out)


def blocks(faces, rot, *, k=0.88, lift=0.12, light=0.32, core=True):
    """Hexagons raised as solid blocks over a dark core; pentagons stay as sockets."""
    spread(faces, rot)
    items = []
    for kind, pts in faces:
        p = pts @ rot.T
        c = p.mean(0)
        n = normal(p)
        items.append((c[2], kind, p, n))
    items.sort(key=lambda t: t[0])
    out = []
    if core:
        out.append(f'<circle cx="{CX}" cy="{CY}" r="{R * 0.985:.1f}" fill="{NAVY}"/>')
    for z, kind, p, n in items:
        if n[2] < -0.35:
            continue
        base = inset(p, k)
        if kind == "pent":
            if n[2] > 0.02:
                b2 = np.array([to2d(q) for q in inset(p, k * 0.9)])
                out.append(f'<path d="{rounded(b2, 0.25)}" fill="#1A2150"/>')
            continue
        top = base * (1 + lift)
        b2 = np.array([to2d(q) for q in base])
        t2 = np.array([to2d(q) for q in top])
        col = tint(t2)
        m = len(base)
        for i in range(m):
            j = (i + 1) % m
            quad = np.array([b2[i], b2[j], t2[j], t2[i]])
            wn = np.cross(top[j] - base[i], base[j] - base[i])
            wn /= np.linalg.norm(wn)
            if wn @ n < 0:
                wn = -wn
            if wn[2] <= 0:
                continue
            wc = rgb2hex(shade(col * 0.62, wn, 0.55))
            pts = " ".join(f"{q[0]:.1f},{q[1]:.1f}" for q in quad)
            out.append(f'<polygon points="{pts}" fill="{wc}" stroke="{wc}" stroke-width="1.2" stroke-linejoin="round"/>')
        if n[2] > -0.05:
            out.append(f'<path d="{rounded(t2, 0.18)}" fill="{rgb2hex(shade(col, n, light))}"/>')
    return "".join(out)


# ---------- concepts ----------

GEM_CUT = 0.1


def concepts():
    gem = icosa_hexes(GEM_CUT)
    gp = goldberg(2)
    return [
        ("hexa-1-icosa",
         "1. Khối 20 mặt, chính diện",
         "Icosahedron nhìn dọc trục ba: viền ngoài là lục giác đỉnh nhọn. Phương án này thành logo (tools/brand/mark.py). "
         "Mỗi mặt tam giác cắt ba góc thành một ô lục giác, nên giữa các ô là khe hình sao. Thấy 10 trong 20 mặt; mặt ở rìa dốc nên dẹt và tối hơn.",
         svg(ball(gem, icosa_view(), k=0.95, corner=0.18))),
        ("hexa-1b-icosa-down",
         "1b. Chính diện, tam giác chĩa xuống",
         "Như phương án 1 nhưng quay nửa vòng quanh trục nhìn: tam giác giữa đỉnh chĩa xuống, như một mũi tên hướng vào màn hình. Viền ngoài vẫn là lục giác.",
         svg(ball(gem, rz(math.pi) @ icosa_view(), k=0.95, corner=0.18))),
        ("hexa-2-icosa-tilt",
         "2. Khối 20 mặt, nghiêng",
         "Cùng khối, xoay nhẹ cho thấy chiều sâu. Viền không còn lục giác đều, đổi lại đọc rõ là một vật thể.",
         svg(ball(gem, icosa_view(-10, 14), k=0.95, corner=0.18, cull=0.03))),
        ("hexa-3-icosa-cut",
         "3. Khối 20 mặt, cắt sâu",
         "Cắt góc sâu hơn (một phần tư cạnh), mỗi ô gần lục giác đều, khe ở các đỉnh to hơn, hình thoáng và \"tổ ong\" hơn. "
         "Cắt đến một phần ba thì thành đúng quả bóng đá, nên dừng ở đây.",
         svg(ball(icosa_hexes(0.24), icosa_view(), k=0.92, corner=0.22))),
        ("hexa-4-goldberg",
         "4. Cầu lục giác 42 ô",
         "Goldberg GP(2,0): 30 lục giác và 12 ngũ giác, chia mịn hơn, như mặt cầu tổ ong. Ngũ giác tô cùng dải màu nên gần như không nhận ra. Đẹp ở cỡ lớn, nhoè ở 16 px.",
         svg(ball(gp, facing_hex(gp), k=0.84, pent="tint"))),
        ("hexa-5-blocks",
         "5. Khối lục giác nổi",
         "Mỗi mặt của phương án 1 là một khối lục giác nổi lên khỏi lõi navy, có thành bên. Đúng nghĩa \"mỗi mặt là một khối lục giác\", nhưng nhiều chi tiết nhất.",
         svg(blocks(gem, icosa_view(-16, 20), core=False))),
        ("hexa-6-mono",
         "6. Một màu",
         "Phương án 1 bằng một màu, cho in ấn, khắc và nền ảnh.",
         svg(ball(gem, icosa_view(), k=0.95, corner=0.18, mono=NAVY))),
    ]


def small_variant(name, body):
    """Below 48 px the gaps close up; draw the small sizes with wider gaps."""
    gem = icosa_hexes(GEM_CUT)
    if name == "hexa-1-icosa":
        return svg(ball(gem, icosa_view(), k=0.88, corner=0.18))
    if name == "hexa-1b-icosa-down":
        return svg(ball(gem, rz(math.pi) @ icosa_view(), k=0.88, corner=0.18))
    if name == "hexa-2-icosa-tilt":
        return svg(ball(gem, icosa_view(-10, 14), k=0.88, corner=0.18, cull=0.03))
    if name == "hexa-3-icosa-cut":
        return svg(ball(icosa_hexes(0.24), icosa_view(), k=0.86, corner=0.22))
    if name == "hexa-4-goldberg":
        gp = goldberg(2)
        return svg(ball(gp, facing_hex(gp), k=0.72, pent="tint"))
    if name == "hexa-6-mono":
        return svg(ball(gem, icosa_view(), k=0.8, corner=0.2, mono=NAVY))
    return body


def sized(s, px, mono_white=False):
    s = s.replace("<svg ", f'<svg width="{px}" height="{px}" ', 1)
    return s.replace(NAVY, "#FFFFFF") if mono_white else s


CSS =""":root{--bg:#F4F5F8;--card:#fff;--ink:#0B1026;--mute:#5B6275;--line:#E3E5EC}
@media (prefers-color-scheme:dark){:root{--bg:#0B1026;--card:#121833;--ink:#E0E7FF;--mute:#9AA3C0;--line:#232B4D}}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.55 system-ui,"Segoe UI",sans-serif;padding:32px 16px}
main{max-width:1120px;margin:auto}h1{font-size:24px;margin:0 0 4px}.lead{color:var(--mute);margin:0 0 28px;max-width:780px}
.card{background:var(--card);border:1px solid var(--line);border-radius:16px;padding:20px;margin-bottom:18px}
.head h2{font-size:18px;margin:0 0 4px}.head p{margin:0 0 16px;color:var(--mute);max-width:840px}
.row{display:grid;grid-template-columns:210px 210px minmax(0,1fr);gap:14px}
.big{border-radius:12px;display:flex;align-items:center;justify-content:center;padding:14px}
.light{background:#FFFFFF}.dark{background:#1B1B1F}
.smalls{display:flex;flex-direction:column;gap:10px;justify-content:center}
.strip{border-radius:10px;padding:12px 14px;display:flex;align-items:flex-end;gap:18px;flex-wrap:wrap}
.tbs{display:flex;gap:10px;flex-wrap:wrap}.tb{background:#202020;border-radius:10px;padding:8px 14px;display:flex;gap:14px;align-items:center}
.tb.tbl{background:#EEF0F4}.tb .sq{width:24px;height:24px;border-radius:5px;background:#3a3a40}.tb.tbl .sq{background:#C9CDD6}
.tb .me{display:flex;padding:4px;border-radius:5px;background:#2d2d32}.tb.tbl .me{background:#DCDFE6}
@media (max-width:780px){.row{grid-template-columns:1fr 1fr}.smalls{grid-column:1/-1}}"""


def page(items):
    cards = []
    for name, title, text, big in items:
        small = small_variant(name, big)
        mono = name == "hexa-6-mono"
        strip = lambda white: "".join(sized(big if px >= 48 else small, px, white) for px in (96, 64, 32, 24, 16))
        tb = lambda cls, white: (f'<div class="tb {cls}"><span class="sq"></span><span class="sq"></span>'
                                 f'<span class="me">{sized(small, 24, white)}</span><span class="sq"></span><span class="sq"></span></div>')
        cards.append(
            f'<section class="card"><div class="head"><h2>{title}</h2><p>{text}</p></div>'
            f'<div class="row"><div class="big light">{sized(big, 180)}</div><div class="big dark">{sized(big, 180, mono)}</div>'
            f'<div class="smalls"><div class="strip light">{strip(False)}</div><div class="strip dark">{strip(mono)}</div>'
            f'<div class="tbs">{tb("", mono)}{tb("tbl", False)}</div></div></div></section>')
    return (f'<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            f'<title>Glyx hex solid</title><style>{CSS}</style></head><body><main>'
            f'<h1>Glyx — khối nhiều mặt lục giác</h1>'
            f'<p class="lead">Khối 20 mặt (icosahedron), mỗi mặt tam giác cắt góc thành một ô lục giác. Không có khối kín nào chỉ gồm lục giác (luôn cần 12 ngũ giác), '
            f'nên chỗ các ô gặp nhau ở đỉnh để thành khe. Nhìn dọc trục ba, viền ngoài của khối là lục giác, khớp với mark hiện tại. Phương án 4 là mặt cầu Goldberg để so. '
            f'Màu là dải gradient Glyx chạy chéo từ trên trái xuống dưới phải như mark hiện tại. Từ 32 px trở xuống khe giữa các ô rộng hơn.</p>'
            + "".join(cards) + "</main></body></html>")


# ---------- animations ----------

def rot_axis(axis, a):
    """Rotation by `a` radians about `axis` (Rodrigues)."""
    k = np.asarray(axis, float)
    k = k / np.linalg.norm(k)
    K = np.array([[0, -k[2], k[1]], [k[2], 0, -k[0]], [-k[1], k[0], 0]])
    return np.eye(3) + math.sin(a) * K + (1 - math.cos(a)) * K @ K


def to_quat(m):
    w = math.sqrt(max(0.0, 1 + m[0, 0] + m[1, 1] + m[2, 2])) / 2
    x = math.copysign(math.sqrt(max(0.0, 1 + m[0, 0] - m[1, 1] - m[2, 2])) / 2, m[2, 1] - m[1, 2])
    y = math.copysign(math.sqrt(max(0.0, 1 - m[0, 0] + m[1, 1] - m[2, 2])) / 2, m[0, 2] - m[2, 0])
    z = math.copysign(math.sqrt(max(0.0, 1 - m[0, 0] - m[1, 1] + m[2, 2])) / 2, m[1, 0] - m[0, 1])
    return np.array([w, x, y, z])


def from_quat(q):
    w, x, y, z = q / np.linalg.norm(q)
    return np.array([[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)],
                     [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)],
                     [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]])


def slerp(a, b, t):
    qa, qb = to_quat(a), to_quat(b)
    if qa @ qb < 0:
        qb = -qb
    th = math.acos(min(1.0, qa @ qb))
    if th < 1e-6:
        return a
    return from_quat((math.sin((1 - t) * th) * qa + math.sin(t * th) * qb) / math.sin(th))


def ease(t):
    return 4 * t ** 3 if t < 0.5 else 1 - (-2 * t + 2) ** 3 / 2


def ry(a):
    return np.array([[math.cos(a), 0, math.sin(a)], [0, 1, 0], [-math.sin(a), 0, math.cos(a)]])


def rz(a):
    return np.array([[math.cos(a), -math.sin(a), 0], [math.sin(a), math.cos(a), 0], [0, 0, 1]])


def apex_up(rot, tri):
    """Turn `rot` about the line of sight so that the triangle `tri` (world points) has a corner straight up."""
    p = tri @ rot.T
    c = p.mean(0)
    turns = [math.remainder(math.pi / 2 - math.atan2(q[1] - c[1], q[0] - c[0]), 2 * math.pi) for q in p]
    return rz(min(turns, key=abs)) @ rot


def belt(v, faces, start):
    """The ten faces round the icosahedron's middle (between two opposite vertices), walked from `start`."""
    for top in (i for i in range(12) if i not in faces[start]):
        bot = int(np.argmin(v @ v[top]))
        ring = [f for f in faces if top not in f and bot not in f]
        if faces[start] in ring:
            break
    path = [faces[start]]
    while len(path) < len(ring):
        path.append(next(f for f in ring if f not in path and len(set(f) & set(path[-1])) == 2))
    return path


FRAME = 40  # ms


def anim_turn():
    """A steady turn about the vertical axis."""
    return [(ry(2 * math.pi * i / 120), FRAME) for i in range(120)]


def anim_wheel():
    """A turn about the line of sight: the middle triangle keeps facing forwards."""
    return [(rz(-2 * math.pi * i / 120), FRAME) for i in range(120)]


def anim_pause(hold=1600, steps=40):
    """Half a turn about the vertical axis, a rest face-on, the other half, a rest."""
    return [(ry(math.pi * (half + ease(i / steps))), hold if i == 0 else FRAME)
            for half in range(2) for i in range(steps)]


def anim_tumble(hold=700, steps=16):
    """Rolling over an edge from face to face round the middle, resting face-on at each."""
    v, faces = icosahedron()
    ref = icosa_view()
    start = int(np.argmax([(v[list(f)].mean(0) @ ref.T)[2] for f in faces]))
    path = belt(v, faces, start)
    rots = [ref]
    for _ in range(3):  # a lap may end with the start face turned a third; go round until it is not
        for f in path[1:] + path[:1]:
            cur = rots[-1]
            g = v[list(f)].mean(0) @ cur.T
            roll = rot_axis(np.cross(g, [0, 0, 1]), math.acos(min(1.0, g[2] / np.linalg.norm(g))))
            rots.append(apex_up(roll @ cur, v[list(f)]))
        if np.allclose(rots[-1], ref, atol=1e-6):
            break
    inv = np.linalg.inv(ref)
    return [(slerp(a, b, ease(i / steps)) @ inv, hold if i == 0 else FRAME)
            for a, b in zip(rots, rots[1:]) for i in range(steps)]


ANIMS = [
    ("tumble", "1. Lăn từng mặt",
     "Khối lăn qua cạnh sang mặt kề bên, đi hết mười mặt quanh thân, mỗi lần dừng một nhịp khi tam giác mới quay thẳng ra trước, đỉnh chĩa lên. Như tung xúc xắc 20 mặt.",
     anim_tumble),
    ("wheel", "2. Xoay như bánh xe",
     "Quay quanh trục nhìn: tam giác giữa luôn thẳng mặt ra trước, cả khối xoay tròn trong mặt phẳng. Ánh sáng đứng yên nên các mặt rìa sáng tối dần khi đi qua.",
     anim_wheel),
    ("pause", "3. Xoay ngang, dừng ở chính diện",
     "Quay quanh trục đứng, chậm lại và dừng hẳn mỗi nửa vòng khi một tam giác thẳng mặt ra trước: mặt trước đỉnh chĩa lên, mặt sau đỉnh chĩa xuống.",
     anim_pause),
    ("turn", "4. Xoay ngang đều",
     "Bản trước: quay đều quanh trục đứng, không dừng.",
     anim_turn),
]


def anim_frames(make):
    """[(svg, ms)] for one animation of concept 1; `make` gives turns applied on top of the front view."""
    gem = icosa_hexes(GEM_CUT)
    ref = icosa_view()
    tints = face_tints(gem, ref)
    return [(svg(ball(gem, m @ ref, k=0.95, corner=0.18, cull=0.015, tints=tints)), ms) for m, ms in make()]


SPIN_CSS = """.stage{display:grid;grid-template-columns:1fr 1fr minmax(0,1fr);gap:14px;align-items:center}
.stage .big{aspect-ratio:1;padding:10%}.stage .big svg{width:100%;height:100%}
.ctl{position:sticky;top:0;z-index:1;display:flex;gap:14px;align-items:center;flex-wrap:wrap;margin:0 0 18px;padding:10px 14px;border-radius:12px;background:var(--card);border:1px solid var(--line);color:var(--mute)}
.ctl button{font:inherit;padding:6px 14px;border-radius:8px;border:1px solid var(--line);background:var(--bg);color:var(--ink);cursor:pointer}
.minis{display:flex;gap:16px;align-items:flex-end;flex-wrap:wrap}
@media (max-width:780px){.stage{grid-template-columns:1fr 1fr}.minis{grid-column:1/-1}}"""

SPIN_JS = """let run=true,speedK=1,last=0;
const st=A.map(()=>({i:0,acc:0}));
const cards=[...document.querySelectorAll('.card')];
function show(j){const c=cards[j],s=A[j][st[j].i][0];
c.querySelectorAll('.big').forEach(e=>e.innerHTML=s);
c.querySelectorAll('[data-px]').forEach(e=>{const p=e.dataset.px;e.innerHTML=s.replace('<svg ',`<svg width="${p}" height="${p}" `);});}
play.onclick=()=>{run=!run;play.textContent=run?'Dừng':'Chạy';};
speed.oninput=()=>{speedK=+speed.value;sv.textContent=speedK;};
function tick(t){const dt=last?(t-last)*speedK:0;last=t;
if(run)A.forEach((f,j)=>{const s=st[j];s.acc+=dt;let moved=false;
while(s.acc>=f[s.i][1]){s.acc-=f[s.i][1];s.i=(s.i+1)%f.length;moved=true;}if(moved)show(j);});
requestAnimationFrame(tick);}
A.forEach((_,j)=>show(j));requestAnimationFrame(tick);"""


def spin_page(anims):
    cards, data = [], []
    for key, title, text, frames in anims:
        data.append("[" + ",".join(f"[`{s}`,{ms}]" for s, ms in frames) + "]")
        minis = "".join(f'<span data-px="{px}"></span>' for px in (96, 48, 32, 24, 16))
        cards.append(f'<section class="card" id="{key}"><div class="head"><h2>{title}</h2><p>{text}</p></div>'
                     f'<div class="stage"><div class="big light"></div><div class="big dark"></div>'
                     f'<div class="minis">{minis}</div></div></section>')
    return ('<!doctype html><html lang="vi"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'
            f'<title>Glyx spinning solid</title><style>{CSS}\n{SPIN_CSS}</style></head><body><main>'
            '<h1>Glyx — khối 20 mặt chuyển động</h1>'
            '<p class="lead">Phương án 1 (cắt góc 0,1, khe 0,95). Màu gắn theo từng mặt nên quay cùng khối; ánh sáng đứng yên ở góc trên trái. '
            'Bản tĩnh tam giác chĩa xuống là phương án 1b trong hexa.html.</p>'
            '<div class="ctl"><button id="play">Dừng</button><label>Tốc độ <input id="speed" type="range" min="0.25" max="3" step="0.25" value="1"> '
            '<span id="sv">1</span>×</label></div>'
            + "".join(cards)
            + f'<script>\nconst A=[{",".join(data)}];\n{SPIN_JS}\n</script></main></body></html>')


def main():
    items = concepts()
    for name, _, _, body in items:
        (OUT / f"{name}.svg").write_text(body, encoding="utf8")
        (OUT / f"{name}-small.svg").write_text(small_variant(name, body), encoding="utf8")
    (OUT / "hexa.html").write_text(page(items), encoding="utf8")
    anims = [(key, title, text, anim_frames(make)) for key, title, text, make in ANIMS]
    (OUT / "hexa-spin.html").write_text(spin_page(anims), encoding="utf8")
    print("wrote", len(items), "concepts and", len(anims), "animations to", OUT)
    if "--gif" in sys.argv:
        from svgraster import gif
        for key, _, _, frames in anims:
            for bg, tone in (("#FFFFFF", "light"), ("#1B1B1F", "dark")):
                gif(frames, OUT / f"hexa-spin-{key}-{tone}.gif", 256, bg)
        print("wrote", 2 * len(anims), "GIFs")


if __name__ == "__main__":
    main()
