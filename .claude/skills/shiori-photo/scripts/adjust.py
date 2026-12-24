"""しおりの写真を整える。触るのは、向き・ゆがみ・切り抜き・写真全体の光・背景だけ。

使い方（座標はすべて、元の写真のピクセル）:
  python3 -I adjust.py 元の写真 出力.jpg --points x1 y1 x2 y2 ... [--bg '#c8b9d6'] [そのほか]

--points    しおりの輪郭の端にある点を4つ以上（先、曲がり、角、チャームの端など）
--rect      四角いしおりの、まっすぐな辺の上の点を2つずつ。左の辺、右の辺、上の辺、下の辺の順に8点。
            斜めから撮ってできたゆがみを直し、辺をまっすぐ立てる
--parallel  四角くないしおりのとき、紙の向かい合う辺の上の点を2つずつ、4点。ゆがみだけを直す
--rotate    時計回りに回す角度（--rect のときは、まっすぐ立てたあとに回す）
--margin    しおりのまわりの余白（しおりの大きさに対する割合）
--bg        白い背景を置きかえる色（省略すると白のまま）
--holes     穴の中の点。その穴に見えている紙も背景として扱う
--open      透かし模様の範囲を囲む点（4つで1組）。中に見えている紙も背景として扱う
--solid     白く光る金具などを囲む点（4つ以上）。中は、--holes と --open 以外は必ずしおりとして守る
--shadow    色のついたしおり用。まわりの影をしおりと分け、背景の色になじませる（銀色には使わない）
--near      スマホの影がしおりの近くまでかかっているとき、すぐそばまで背景をならす

出力.jpg のほかに、見比べ用の 出力-hikaku.jpg（左が調整前、右が調整後）と、
しおりと判定した範囲を示す 出力-hani.png（桃色が背景）を作る。
"""
import argparse
import math
from pathlib import Path

import cv2
import numpy as np
from PIL import Image, ImageOps
from scipy import ndimage

p = argparse.ArgumentParser()
p.add_argument("src")
p.add_argument("out")
p.add_argument("--points", type=float, nargs="+", required=True)
p.add_argument("--rect", type=float, nargs=16)
p.add_argument("--parallel", type=float, nargs=8)
p.add_argument("--rotate", type=float, default=0)
p.add_argument("--margin", type=float, default=0.07)
p.add_argument("--bg")
p.add_argument("--holes", type=float, nargs="+", default=[])
p.add_argument("--open", type=float, nargs="+", default=[])
p.add_argument("--solid", type=float, nargs="+", default=[])
p.add_argument("--shadow", action="store_true")
p.add_argument("--near", action="store_true")
o = p.parse_args()
out = Path(o.out)
PAPER = np.array([243, 242, 245.0])

src = np.asarray(ImageOps.exif_transpose(Image.open(o.src)).convert("RGB"))
SH, SW, _ = src.shape
print("元の大きさ", (SW, SH))
pairs = lambda q: np.array(q, float).reshape(-1, 2)


# --- 向きとゆがみ：しおりの置かれた面を、真上から見た形に直す ---
def edge_line(a, b, gray):
    """教えてもらった2点の近くで、実際のふちを探して直線を引く（a, b, c）"""
    d = (b - a) / np.linalg.norm(b - a)
    n = np.array([-d[1], d[0]])
    s = np.linspace(0.04, 0.96, 60)[:, None] * (b - a) + a
    r = np.arange(-9, 9.5, 0.5)
    xy = s[:, None] + r[None, :, None] * n
    v = ndimage.map_coordinates(gray, [xy[..., 1], xy[..., 0]], order=1, mode="nearest")
    g = abs(ndimage.gaussian_filter1d(v, 1.5, axis=1, order=1))
    k = g.argmax(1)
    strong = g.max(1) > np.median(g.max(1)) * 0.5
    t, off = np.linspace(0, 1, 60), r[k]
    use = strong
    for _ in range(6):
        if use.sum() < 8:
            return np.cross([*a, 1], [*b, 1])
        fit = np.polyfit(t[use], off[use], 1)
        err = abs(np.polyval(fit, t) - off)
        use = strong & (err < max(1.0, 2 * np.median(err[use])))
    q0, q1 = a + d * 0 + n * np.polyval(fit, 0), b + n * np.polyval(fit, 1)
    return np.cross([*q0, 1], [*q1, 1])


focal = math.hypot(SW, SH) / 43.27 * 26  # スマホの標準カメラ（35mm換算で約26mm）
K = np.array([[focal, 0, SW / 2], [0, focal, SH / 2], [0, 0, 1]])
Ki = np.linalg.inv(K)
smooth = ndimage.gaussian_filter(src.astype(float).mean(2), 1)
H = np.eye(3)


def look_down(n):
    """面の向き n を、カメラの正面に向ける変換"""
    n = n / np.linalg.norm(n)
    n = n if n[2] > 0 else -n
    axis = np.cross(n, [0, 0, 1.0])
    size = np.linalg.norm(axis)
    angle = math.atan2(size, n[2])
    print("撮ったときの傾き 約%.0f度" % math.degrees(angle))
    if math.degrees(angle) > 45:
        raise SystemExit("傾きが大きすぎます。--rect や --parallel の点が正しいか確かめてください。")
    R = cv2.Rodrigues(axis / max(size, 1e-9) * angle)[0]
    return K @ R @ Ki


move = lambda M, q: (lambda v: v[:, :2] / v[:, 2:])(np.c_[pairs(q), np.ones(len(pairs(q)))] @ M.T)
if o.rect:
    q = pairs(o.rect)
    left, right, top, bottom = [edge_line(q[i], q[i + 1], smooth) for i in (0, 2, 4, 6)]
    d1, d2 = np.cross(K.T @ left, K.T @ right), np.cross(K.T @ top, K.T @ bottom)
    H = look_down(np.cross(d1 / np.linalg.norm(d1), d2 / np.linalg.norm(d2)))
    corner = [np.cross(u, v) for u in (top, bottom) for v in (left, right)]
    c = np.array([v[:2] / v[2] for v in corner])
    m = move(H, c)  # 左上、右上、左下、右下
    wide = (np.linalg.norm(m[1] - m[0]) + np.linalg.norm(m[3] - m[2])) / 2
    tall = (np.linalg.norm(m[2] - m[0]) + np.linalg.norm(m[3] - m[1])) / 2
    skew = abs(math.degrees(math.acos(abs(np.dot(m[1] - m[0], m[2] - m[0]) / np.linalg.norm(m[1] - m[0]) / np.linalg.norm(m[2] - m[0])))) - 90)
    print("縦横の比 1:%.2f　残ったゆがみ %.1f度" % (tall / wide, skew))
    if skew > 4:
        print("注意: 角が直角になりません。--rect の点が辺の上にあるか確かめてください。")
    H = cv2.getPerspectiveTransform(c.astype(np.float32), np.float32([[0, 0], [wide, 0], [0, tall], [wide, tall]]))
elif o.parallel:
    q = pairs(o.parallel)
    d = np.cross(K.T @ edge_line(q[0], q[1], smooth), K.T @ edge_line(q[2], q[3], smooth))
    d /= np.linalg.norm(d)
    H = look_down(np.array([0, 0, 1.0]) - d[2] * d)
a = math.radians(o.rotate)
H = np.array([[math.cos(a), -math.sin(a), 0], [math.sin(a), math.cos(a), 0], [0, 0, 1]]) @ H

# --- 切り抜き（サイトの一覧に合わせて 4:5。大きさは元の写真のこまかさに合わせる） ---
before_pts, pts = pairs(o.points), move(H, o.points)
area = lambda q: cv2.contourArea(cv2.convexHull(q.astype(np.float32)))
H = np.diag([math.sqrt(area(before_pts) / area(pts))] * 2 + [1]) @ H
pts = move(H, o.points)
(l, t), (r, b) = pts.min(0), pts.max(0)
hh = max((b - t) * (1 + 2 * o.margin), (r - l) * (1 + 2 * o.margin) * 5 / 4)
H_, W_ = round(hh), round(hh * 4 / 5)
H = np.array([[1, 0, W_ / 2 - (l + r) / 2], [0, 1, H_ / 2 - (t + b) / 2], [0, 0, 1]]) @ H
W, HH = W_, H_
im = cv2.warpPerspective(src, H, (W, HH), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)
inside = cv2.warpPerspective(np.full((SH, SW), 255, np.uint8), H, (W, HH))
before = im.astype(np.float64)
pts = move(H, o.points)
empty = ndimage.binary_dilation(inside < 255, iterations=3)

grow = lambda m, k: cv2.dilate(m.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * k + 1,) * 2)) > 0
core = np.zeros((HH, W), np.uint8)
cv2.fillConvexPoly(core, cv2.convexHull(pts.round().astype(np.int32)), 1)
core = core > 0
hull = grow(core, round(W * 0.03))
if (hull & empty).any():
    print("注意: しおりのすぐ近くまで写真の外です。しおりが切れていないか見てください。")

# 紙の外に写った机は、写真のない角と同じように紙の色でうめる。しおりにつながるものは机とみなさない
tint = before.max(2) - before.min(2)
desk = np.pad((tint > np.median(tint[~empty]) + 22) & ~empty, 12, mode="edge")
desk = ndimage.binary_opening(desk, iterations=3)[12:-12, 12:-12]
lumps, _ = ndimage.label(desk)
desk &= ~np.isin(lumps, np.setdiff1d(np.unique(lumps[hull]), [0]))
if desk.any():
    empty |= ndimage.binary_dilation(ndimage.binary_closing(desk, iterations=6), iterations=round(W * 0.02)) & ~hull

# --- 光：紙の部分だけから明るさのむらを推定し、写真全体を同じ面で割る ---
gray = before.mean(2)
gray[empty] = np.median(gray[~empty])
step = max(1, round(W / 200))
paper = cv2.resize(ndimage.percentile_filter(gray[::step, ::step], 60, size=61), (W, HH))
thing = (abs(gray - paper) > 9) | (tint > np.median(tint) + 12)
thing = ndimage.binary_opening(thing & hull & ~empty, iterations=1)
lumps, _ = ndimage.label(thing)
thing = np.isin(lumps, np.setdiff1d(np.unique(lumps[core]), [0]))
thing = ndimage.binary_dilation(thing, iterations=max(4, round(W * 0.028)))
if thing.mean() > 0.6:
    print("注意: 紙がほとんど見つかりません。白い紙の上で撮った写真か、--points が正しいか確かめてください。")
Y, X = np.mgrid[0:HH, 0:W]
X, Y = X / W - 0.5, Y / HH - 0.5
basis = np.stack([X**i * Y**j for i in range(4) for j in range(4 - i)], -1)
use = ~thing & ~empty
for _ in range(5):  # 濃い影は、むらの推定から外していく
    light = np.stack([basis @ np.linalg.lstsq(basis[use][::7], before[..., c][use][::7], rcond=None)[0] for c in range(3)], -1)
    use = ~thing & ~empty & (abs(before.mean(2) / np.maximum(light.mean(2), 1) - 1) < 0.05)
after = before / np.maximum(light, 40) * PAPER
# 紙より明るいところ（金属の光など）は、白く飛ばさずになだらかに抑える
over, top = np.maximum(after.max(2, keepdims=True), 1), PAPER.max()
after = np.clip(after * np.where(over > top, top + (254 - top) * (1 - np.exp(-(over - top) / 45)), over) / over, 0, 255)

# --- 背景：離れた紙に落ちた大きな影をならし、写真のない角を紙の色でうめる ---
grain = np.random.default_rng(1).normal(0, 1.2, (HH, W, 1))
fill = np.clip(ndimage.gaussian_filter(empty.astype(float), 3), 0, 1)[..., None]
fill = np.maximum(fill, empty[..., None])


def flatten(img, keep_out, ramp, sigma):
    px = (~keep_out & ~empty).astype(float)
    blur = lambda x: cv2.GaussianBlur(x, (0, 0), sigma)
    local = np.stack([blur(img[..., c] * px) for c in range(3)], -1) / np.maximum(blur(px), 1e-3)[..., None]
    k = np.clip(ndimage.distance_transform_edt(~keep_out) / ramp, 0, 1)[..., None]
    img = img * (1 - k) + np.clip(img / np.maximum(local, 1) * PAPER, 0, 255) * k
    return img * (1 - fill) + (PAPER + grain) * fill


after = flatten(after, thing, W * 0.025, W / 90)
# 紙の上のほこりや、机のふちの残りも紙の色でうめる
speck = ~thing & ((1 - (after / PAPER).mean(2) > 0.07) | (np.ptp(after / PAPER, axis=2) > 0.07))
lumps, n = ndimage.label(ndimage.binary_dilation(speck, iterations=3))  # しおりの近くのやわらかい影は残す
small = ndimage.sum(speck, lumps, range(1, n + 1)) < HH * W * 0.0015
speck &= np.isin(lumps, np.setdiff1d(1 + np.flatnonzero(small), np.unique(lumps[ndimage.binary_dilation(thing, iterations=4)])))
soft = np.clip(ndimage.gaussian_filter(ndimage.binary_dilation(speck, iterations=5).astype(float), 1.5) * 1.3, 0, 1)
soft = (soft * ~thing)[..., None]
after = after * (1 - soft) + (PAPER + grain) * soft
edge = np.concatenate([v.reshape(-1, 3) for v in (after[:8], after[-8:], after[:, :8], after[:, -8:])])
if (abs(edge - PAPER).max(1) > 40).mean() > 0.002:
    print("注意: 端に紙以外のものか濃い影が入っています。--margin を小さくするか、--points をずらしてください。")

# --- しおりの範囲を見つける ---
ratio = after / PAPER
light_ = ratio.mean(2)
dark, sat = 1 - light_, ratio.max(2) - ratio.min(2)
vivid = sat / np.maximum(ratio.max(2), 0.05)  # 暗いところでもわかる、色の濃さ
detail = ndimage.gaussian_filter(abs(light_ - ndimage.gaussian_filter(light_, 4)), 1.5)
mask = np.full((HH, W), cv2.GC_BGD, np.uint8)
mask[thing] = cv2.GC_PR_BGD
hint = thing & ((dark > 0.16) | (sat > 0.06) | (detail > 0.03))
mask[hint] = cv2.GC_PR_FGD
mask[thing & ((dark > 0.42) | (sat > 0.12))] = cv2.GC_FGD
cv2.setRNGSeed(1)
cv2.grabCut(after[..., ::-1].astype(np.uint8).copy(), mask, None, np.zeros((1, 65)), np.zeros((1, 65)), 6, cv2.GC_INIT_WITH_MASK)
keep = (mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD)
# 色も模様もない白い部分は、しおりの手がかりに囲まれているときだけ残す
size = 2 * round(W * 0.02) + 1
disk = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size, size))
keep &= cv2.morphologyEx(ndimage.binary_opening(hint).astype(np.uint8), cv2.MORPH_CLOSE, disk) > 0


def tidy(m):
    parts, n = ndimage.label(m)
    big = ndimage.sum(m, parts, range(1, n + 1)) > HH * W * 0.0004
    m = np.isin(parts, 1 + np.flatnonzero(big))
    gaps, n = ndimage.label(~m)  # 小さなすき間（光っているところなど）は、しおりの一部とみなす
    return m | np.isin(gaps, 1 + np.flatnonzero(ndimage.sum(~m, gaps, range(1, n + 1)) < HH * W * 0.0012))


keep = tidy(keep)
if o.shadow:  # 外側から、色のない（灰色の）なめらかな部分だけをたどって影をはがす
    greyish = keep & (vivid < 0.13) & (dark < 0.55) & (detail < 0.05)
    parts, _ = ndimage.label(greyish | ~keep)
    outside = np.unique(parts[~keep & ~hull])
    keep = tidy(keep & ~np.isin(parts, outside[outside > 0]))
pale = (ratio.min(2) > 0.86) & (sat < 0.05)  # ふちに残った紙の白
for _ in range(max(3, round(W / 250))):
    keep &= ~(pale & ndimage.binary_dilation(~keep))
if o.shadow:  # 輪郭のすぐ内側に細く残った紙の白も、外側からたどってはがす
    white = ((vivid < 0.10) & (light_ > 0.8)) | ((vivid < 0.16) & (light_ > 0.9))
    rim = ndimage.binary_dilation(~keep, iterations=round(W * 0.012), mask=~keep | white)
    keep &= ~rim
if o.solid:
    guard = np.zeros((HH, W), np.uint8)
    cv2.fillConvexPoly(guard, cv2.convexHull(move(H, o.solid).round().astype(np.int32)), 1)
    keep |= guard > 0

paperish = (vivid < 0.10) & (dark < 0.5)
if o.holes:
    # 穴のふちの切れ目から、白く光る金具へもれ出さないように、いったん細らせてから広げる
    k = max(3, round(W * 0.004))
    room = paperish & keep
    parts, _ = ndimage.label(room)
    wide, _ = ndimage.label(ndimage.binary_erosion(room, iterations=k))
    for x, y in move(H, o.holes).round().astype(int):
        near_ = wide[max(0, y - 2 * k) : y + 2 * k + 1, max(0, x - 2 * k) : x + 2 * k + 1]
        if near_.any():
            hit = np.bincount(near_[near_ > 0]).argmax()
            keep &= ~(ndimage.binary_dilation(wide == hit, iterations=k + 2) & room)
        elif parts[y, x] and (parts == parts[y, x]).sum() < HH * W * 0.0006:
            keep &= ~(parts == parts[y, x])
        else:
            print("注意: 穴が見つかりませんでした（仕上がりの座標）", (int(x), int(y)))
lace = np.zeros((HH, W), np.uint8)
for q in np.split(move(H, o.open), len(o.open) // 8) if o.open else []:
    cv2.fillConvexPoly(lace, q.round().astype(np.int32), 1)
keep &= ~((lace > 0) & (vivid < 0.16) & (dark < 0.5))

if o.near:
    after = flatten(after, ndimage.binary_dilation(keep, iterations=3), W * 0.012, W / 220)
    light_ = (after / PAPER).mean(2)
Image.fromarray(np.where(keep[..., None], before, [255, 0, 90]).clip(0, 255).astype(np.uint8)).save(out.with_name(out.stem + "-hani.png"))

# --- 背景の色：ふちの画素から紙の白が混ざった分だけを取り出し、新しい色に置きかえる ---
if o.bg:
    color = np.array([int(o.bg.lstrip("#")[i : i + 2], 16) for i in (0, 2, 4)], float)
    band = ndimage.binary_dilation(keep, iterations=2) & ndimage.binary_dilation(~keep, iterations=2)
    solid = keep & ~ndimage.binary_dilation(~keep, iterations=2)
    solid |= keep & (lace > 0) & (vivid > 0.35)
    clear = ~keep & ~band
    clear |= ~keep & (vivid < 0.05)
    pick = lambda m: ndimage.distance_transform_edt(~m, return_distances=False, return_indices=True)
    fi, bi = pick(solid), pick(clear)
    F, B = after[fi[0], fi[1]], after[bi[0], bi[1]]
    d = F - B
    alpha = np.clip(((after - B) * d).sum(2) / np.maximum((d * d).sum(2), 60), 0, 1)
    alpha = np.where(band, alpha, keep.astype(float))
    alpha = np.where(solid, 1, np.where(clear, 0, alpha))[..., None]
    paper_now = np.where(keep[..., None] | band[..., None], B, after)
    shade = np.clip((paper_now / PAPER).mean(2, keepdims=True), 0, 1.03)
    after = np.clip(after - (1 - alpha) * paper_now + (1 - alpha) * color * shade, 0, 255)

done = Image.fromarray(after.round().astype(np.uint8))
done.save(out, quality=95, subsampling=0)
both = Image.new("RGB", (W * 2 + 20, HH), "white")
both.paste(Image.fromarray(im), (0, 0))
both.paste(done, (W + 20, 0))
both.save(out.with_name(out.stem + "-hikaku.jpg"), quality=92)
print("できあがり", out, done.size)
if W < 1000:
    print("注意: 幅が1000px未満です。もっと近くで撮ると、拡大してもきれいです。")
