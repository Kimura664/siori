"""しおりの写真を整える。触るのは、傾き・切り抜き・写真全体の光・背景の色だけ。

使い方:
  python3 -I adjust.py 元の写真 出力.jpg --box 左 上 右 下 [--rotate 度] [--margin 0.07] [--bg '#c8b9d6']

--box     しおり全体を囲む四角（元の写真のピクセル。向きを直したあとの座標）
--rotate  時計回りに回す角度
--margin  しおりの上下に残す余白（しおりの高さに対する割合）
--bg      白い背景を別の色にする（省略すると白のまま）

出力.jpg のほかに、見比べ用の 出力-hikaku.jpg（左が調整前、右が調整後）と、
--bg のときは、しおりと判定した範囲を示す 出力-hani.png を作る。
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
p.add_argument("--box", type=float, nargs=4, required=True)
p.add_argument("--rotate", type=float, default=0)
p.add_argument("--margin", type=float, default=0.07)
p.add_argument("--bg")
o = p.parse_args()

# --- 傾きと切り抜き（サイトの一覧に合わせて 4:5） ---
im = ImageOps.exif_transpose(Image.open(o.src)).convert("RGB")
print("元の大きさ", im.size)
l, t, r, b = o.box
cx, cy = (l + r) / 2, (t + b) / 2
if o.rotate:
    im = im.rotate(-o.rotate, Image.BICUBIC, center=(cx, cy))
a = math.radians(abs(o.rotate))
# --box の四隅を回したときの広がりではなく、縦長のしおりを起こした結果に近い値で見積もる
bw = (r - l) * math.cos(a)
bh = (b - t) * math.cos(a) + (r - l) * math.sin(a) * 0.5
h = max(bh * (1 + 2 * o.margin), bw * (1 + 2 * o.margin) * 5 / 4)
w = h * 4 / 5
crop = [round(v) for v in (cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2)]
if crop[0] < 0 or crop[1] < 0 or crop[2] > im.width or crop[3] > im.height:
    print("注意: 切り抜きが写真からはみ出しています。--margin を小さくしてください。")
im = im.crop(crop)
before = np.asarray(im).astype(np.float64)
H, W, _ = before.shape

# --- 光：紙の部分だけから明るさのむらを推定し、写真全体を同じ面で割る ---
gray = before.mean(2)
step = max(1, round(W / 200))
small = gray[::step, ::step]
paper = cv2.resize(ndimage.percentile_filter(small, 60, size=61), (W, H))
chroma = before.max(2) - before.min(2)
thing = (abs(gray - paper) > 9) | (chroma > np.median(chroma) + 12)
thing = ndimage.binary_opening(thing, iterations=1)
thing = ndimage.binary_dilation(thing, iterations=max(4, round(W * 0.028)))
if thing.mean() > 0.6:
    print("注意: 紙がほとんど見つかりません。白い紙の上で撮った写真か、--box が正しいか確かめてください。")
Y, X = np.mgrid[0:H, 0:W]
X, Y = X / W - 0.5, Y / H - 0.5
basis = np.stack([X**i * Y**j for i in range(5) for j in range(5 - i)], -1)
fit = basis[~thing][::7]
light = np.stack([basis @ np.linalg.lstsq(fit, before[..., c][~thing][::7], rcond=None)[0] for c in range(3)], -1)
light = np.maximum(light, 40)
after = np.clip(before / light * np.array([243, 242, 245]), 0, 255)
print("白く飛んだ割合 前 %.2f%% 後 %.2f%%" % ((before >= 254).any(2).mean() * 100, (after >= 254).any(2).mean() * 100))

edge = np.concatenate([after[:8].reshape(-1, 3), after[-8:].reshape(-1, 3), after[:, :8].reshape(-1, 3), after[:, -8:].reshape(-1, 3)])
if (abs(edge - [243, 242, 245]).max(1) > 40).mean() > 0.002:
    print("注意: 端に紙以外のものか濃い影が入っています。--margin を小さくするか、--box をずらしてください。")

# --- 背景の色：しおりの範囲を除いて、紙の白を別の色に置きかえる（影は残る） ---
out = Path(o.out)
if o.bg:
    color = np.array([int(o.bg.lstrip("#")[i : i + 2], 16) for i in (0, 2, 4)], float)
    ratio = after / np.array([243, 242, 245])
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
    alpha = np.clip(ndimage.gaussian_filter(keep.astype(float), 0.9), 0, 1)[..., None]
    shade = np.clip(ratio.mean(2, keepdims=True), 0, 1.04)
    after = np.clip(after * alpha + color * shade * (1 - alpha), 0, 255)
    Image.fromarray(np.where(keep[..., None], before, [255, 0, 90]).astype(np.uint8)).save(out.with_name(out.stem + "-hani.png"))

done = Image.fromarray(after.round().astype(np.uint8))
done.save(out, quality=95, subsampling=0)
both = Image.new("RGB", (W * 2 + 20, H), "white")
both.paste(im, (0, 0))
both.paste(done, (W + 20, 0))
both.save(out.with_name(out.stem + "-hikaku.jpg"), quality=92)
print("できあがり", out, done.size)
if W < 1000:
    print("注意: 幅が1000px未満です。もっと近くで撮ると、拡大してもきれいです。")
