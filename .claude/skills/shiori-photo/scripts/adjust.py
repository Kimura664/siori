"""しおりの写真を整える。触るのは、傾き・切り抜き・写真全体の光・背景の色だけ。

使い方:
  python3 -I adjust.py 元の写真 出力.jpg --points x1 y1 x2 y2 ... [--rotate 度] [--margin 0.07] [--bg '#c8b9d6'] [--holes x1 y1 ...] [--near]

--points  しおりの輪郭の端にある点を4つ以上（元の写真のピクセル。先、曲がり、チャームの端など）
--rotate  時計回りに回す角度
--margin  しおりの上下に残す余白（しおりの高さに対する割合）
--bg      白い背景を別の色にする（省略すると白のまま）
--holes   しおりの穴や窓の中の点（元の写真のピクセル）。中の紙も背景として扱う
--near    スマホの影がしおりの近くまでかかっているとき、すぐそばまで背景をならす

出力.jpg のほかに、見比べ用の 出力-hikaku.jpg（左が調整前、右が調整後）と、
しおりと判定した範囲を示す 出力-hani.png を作る。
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
p.add_argument("--rotate", type=float, default=0)
p.add_argument("--margin", type=float, default=0.07)
p.add_argument("--bg")
p.add_argument("--holes", type=float, nargs="+", default=[])
p.add_argument("--near", action="store_true")
o = p.parse_args()

# --- 傾きと切り抜き（サイトの一覧に合わせて 4:5） ---
im = ImageOps.exif_transpose(Image.open(o.src)).convert("RGB")
print("元の大きさ", im.size)
a = math.radians(o.rotate)
turn = np.array([[math.cos(a), -math.sin(a)], [math.sin(a), math.cos(a)]])
middle = np.array(im.size) / 2
# 回すと角に写真のない部分ができる。あとで紙の色でうめる
inside = Image.new("L", im.size, 255).rotate(-o.rotate, expand=True)
im = im.rotate(-o.rotate, Image.BICUBIC, expand=True)
place = lambda q: (np.array(q, float).reshape(-1, 2) - middle) @ turn.T + np.array(im.size) / 2
pts = place(o.points)
holes_at = place(o.holes) if o.holes else np.empty((0, 2))
(l, t), (r, b) = pts.min(0), pts.max(0)
cx, cy = (l + r) / 2, (t + b) / 2
h = max((b - t) * (1 + 2 * o.margin), (r - l) * (1 + 2 * o.margin) * 5 / 4)
w = h * 4 / 5
crop = [round(v) for v in (cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2)]
im = im.crop(crop)
before = np.asarray(im).astype(np.float64)
H, W, _ = before.shape
empty = ndimage.binary_dilation(np.asarray(inside.crop(crop)) < 255, iterations=3, border_value=1)
# しおりがあるのは、点を囲んだ範囲の中だけ
hull = np.zeros((H, W), np.uint8)
cv2.fillConvexPoly(hull, cv2.convexHull((pts - crop[:2]).round().astype(np.int32)), 1)
core = hull > 0
hull = cv2.dilate(hull, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * round(W * 0.03) + 1,) * 2)) > 0
# 紙の外に写った机（色のついた部分）も、写真のない角と同じように紙の色でうめる
tint = before.max(2) - before.min(2)
desk = np.pad((tint > np.median(tint[~empty]) + 22) & ~empty, 12, mode="edge")
desk = ndimage.binary_opening(desk, iterations=3)[12:-12, 12:-12]
lumps, n = ndimage.label(desk)  # しおりにつながるものは、机とみなさない
desk &= ~np.isin(lumps, np.setdiff1d(np.unique(lumps[hull]), [0]))
if desk.any():
    empty |= ndimage.binary_dilation(ndimage.binary_closing(desk, iterations=6), iterations=round(W * 0.02)) & ~hull
if (hull & empty).any():
    print("注意: しおりのすぐ近くまで写真の外です。しおりが切れていないか見てください。")
PAPER = np.array([243, 242, 245.0])

# --- 光：紙の部分だけから明るさのむらを推定し、写真全体を同じ面で割る ---
gray = before.mean(2)
gray[empty] = np.median(gray[~empty])
step = max(1, round(W / 200))
small = gray[::step, ::step]
paper = cv2.resize(ndimage.percentile_filter(small, 60, size=61), (W, H))
chroma = before.max(2) - before.min(2)
thing = (abs(gray - paper) > 9) | (chroma > np.median(chroma) + 12)
thing = ndimage.binary_opening(thing & hull & ~empty, iterations=1)
parts, n = ndimage.label(thing)  # 点で囲んだ中にかからないもの（まわりの影など）は除く
thing = np.isin(parts, np.setdiff1d(np.unique(parts[core]), [0]))
thing = ndimage.binary_dilation(thing, iterations=max(4, round(W * 0.028)))
if thing.mean() > 0.6:
    print("注意: 紙がほとんど見つかりません。白い紙の上で撮った写真か、--points が正しいか確かめてください。")
Y, X = np.mgrid[0:H, 0:W]
X, Y = X / W - 0.5, Y / H - 0.5
basis = np.stack([X**i * Y**j for i in range(4) for j in range(4 - i)], -1)
use = ~thing & ~empty
for _ in range(5):  # 濃い影や机は、むらの推定から外していく
    light = np.stack([basis @ np.linalg.lstsq(basis[use][::7], before[..., c][use][::7], rcond=None)[0] for c in range(3)], -1)
    use = ~thing & ~empty & (abs(before.mean(2) / np.maximum(light.mean(2), 1) - 1) < 0.05)
light = np.maximum(light, 40)
after = before / light * PAPER
# 紙より明るいところ（金属の光など）は、白く飛ばさずになだらかに抑える
over = np.maximum(after.max(2, keepdims=True), 1)
top = PAPER.max()
after = after * np.where(over > top, top + (254 - top) * (1 - np.exp(-(over - top) / 45)), over) / over

# --- 背景：しおりから離れた紙に落ちた大きな影をならし、写真のない角を紙の色でうめる ---
paper_px = (~thing & ~empty).astype(float)
blur = lambda x: cv2.GaussianBlur(x, (0, 0), W / 90)
local = np.stack([blur(after[..., c] * paper_px) for c in range(3)], -1) / np.maximum(blur(paper_px), 1e-3)[..., None]
flat = np.clip(after / np.maximum(local, 1) * PAPER, 0, 255)
far = np.clip(ndimage.distance_transform_edt(~thing) / (W * 0.025), 0, 1)[..., None]
after = after * (1 - far) + flat * far
grain = np.random.default_rng(1).normal(0, 1.2, (H, W, 1))
fill = np.clip(ndimage.gaussian_filter(empty.astype(float), 3), 0, 1)[..., None]
fill = np.maximum(fill, empty[..., None])
after = after * (1 - fill) + (PAPER + grain) * fill
print("白く飛んだ割合 前 %.2f%% 後 %.2f%%" % ((before >= 254).any(2).mean() * 100, (after >= 254).any(2).mean() * 100))

edge = np.concatenate([after[:8].reshape(-1, 3), after[-8:].reshape(-1, 3), after[:, :8].reshape(-1, 3), after[:, -8:].reshape(-1, 3)])
if (abs(edge - PAPER).max(1) > 40).mean() > 0.002:
    print("注意: 端に紙以外のものか濃い影が入っています。--margin を小さくするか、--points をずらしてください。")

# --- しおりの範囲を見つける ---
out = Path(o.out)
ratio = after / PAPER
dark = 1 - ratio.mean(2)
sat = ratio.max(2) - ratio.min(2)
detail = ndimage.gaussian_filter(abs(ratio.mean(2) - ndimage.gaussian_filter(ratio.mean(2), 4)), 1.5)
mask = np.full((H, W), cv2.GC_BGD, np.uint8)
mask[thing] = cv2.GC_PR_BGD
mask[thing & ((dark > 0.16) | (sat > 0.06) | (detail > 0.03))] = cv2.GC_PR_FGD
mask[thing & ((dark > 0.42) | (sat > 0.12))] = cv2.GC_FGD
cv2.setRNGSeed(1)
cv2.grabCut(after[..., ::-1].astype(np.uint8).copy(), mask, None, np.zeros((1, 65)), np.zeros((1, 65)), 6, cv2.GC_INIT_WITH_MASK)
keep = (mask == cv2.GC_FGD) | (mask == cv2.GC_PR_FGD)
# 色も模様もない白い部分は、しおりの手がかりに囲まれているときだけ残す
clue = ndimage.binary_opening(thing & ((dark > 0.16) | (sat > 0.06) | (detail > 0.03)))
size = 2 * round(W * 0.02) + 1
disk = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (size, size))
keep &= cv2.morphologyEx(clue.astype(np.uint8), cv2.MORPH_CLOSE, disk) > 0
labels, n = ndimage.label(keep)
sizes = ndimage.sum(keep, labels, range(1, n + 1))
keep = np.isin(labels, 1 + np.flatnonzero(sizes > H * W * 0.0004))
# 小さな穴（ビーズの明るい部分など）は、しおりの一部とみなす
holes, n = ndimage.label(~keep)
sizes = ndimage.sum(~keep, holes, range(1, n + 1))
keep |= np.isin(holes, 1 + np.flatnonzero(sizes < H * W * 0.0012))
# ふちに残った紙の白だけを、外側から数ピクセル分はがす（しおりは削らない）
pale = (ratio.min(2) > 0.86) & (sat < 0.05)
for _ in range(max(3, round(W / 250))):
    keep &= ~(pale & ndimage.binary_dilation(~keep))
for x, y in (holes_at - crop[:2]).round().astype(int):  # 教えてもらった穴の中の紙
    spots, _ = ndimage.label((sat < 0.09) & (dark < 0.45) & keep)
    if 0 <= x < W and 0 <= y < H and spots[y, x]:
        hole = ndimage.binary_dilation(spots == spots[y, x], iterations=2) & (sat < 0.14)
        keep &= ~hole
Image.fromarray(np.where(keep[..., None], before, [255, 0, 90]).astype(np.uint8)).save(out.with_name(out.stem + "-hani.png"))

if o.near:
    blur = lambda x: cv2.GaussianBlur(x, (0, 0), W / 220)
    safe = ndimage.binary_dilation(keep, iterations=3)
    paper_px = (~safe & ~empty).astype(float)
    local = np.stack([blur(after[..., c] * paper_px) for c in range(3)], -1) / np.maximum(blur(paper_px), 1e-3)[..., None]
    near = np.clip(ndimage.distance_transform_edt(~safe) / (W * 0.012), 0, 1)[..., None]
    after = after * (1 - near) + np.clip(after / np.maximum(local, 1) * PAPER, 0, 255) * near
    after = after * (1 - fill) + (PAPER + grain) * fill
    ratio = after / PAPER

# --- 背景の色：しおりの範囲を除いて、紙の白を別の色に置きかえる（影は残る） ---
if o.bg:
    color = np.array([int(o.bg.lstrip("#")[i : i + 2], 16) for i in (0, 2, 4)], float)
    alpha = np.clip(ndimage.gaussian_filter(keep.astype(float), 0.9), 0, 1)[..., None]
    shade = np.clip(ratio.mean(2, keepdims=True), 0, 1.04)
    after = np.clip(after * alpha + color * shade * (1 - alpha), 0, 255)

done = Image.fromarray(after.round().astype(np.uint8))
done.save(out, quality=95, subsampling=0)
both = Image.new("RGB", (W * 2 + 20, H), "white")
both.paste(im, (0, 0))
both.paste(done, (W + 20, 0))
both.save(out.with_name(out.stem + "-hikaku.jpg"), quality=92)
print("できあがり", out, done.size)
if W < 1000:
    print("注意: 幅が1000px未満です。もっと近くで撮ると、拡大してもきれいです。")
