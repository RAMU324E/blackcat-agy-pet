import argparse
import os
from pathlib import Path
import numpy as np
from scipy import ndimage
from PIL import Image, ImageDraw, ImageFilter

REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_OUT = REPO_ROOT / "assets" / "pet"
DEFAULT_PREVIEW = REPO_ROOT / "preview"

TW, TH = 720, 1160
FACE = (192, 372, 326, 178)     # x, y, w, h
AHOGE = (302, 50, 142, 134)     # x, y, w, h
TAIL = (416, 868, 200, 188)     # x, y, w, h

INK = np.array([28.0, 20.0, 42.0], dtype=np.float32)


def clean_zero_alpha_rgb(img):
    """Zero out RGB wherever alpha == 0 so lossy/lossless WebP never encodes stray transparent colors."""
    arr = np.array(img.convert("RGBA"), dtype=np.uint8)
    arr[arr[:, :, 3] == 0, :3] = 0
    return Image.fromarray(arr, "RGBA")


def make_front_canvas(turn_path):
    im = Image.open(turn_path).convert("RGB")
    crop = im.crop((40, 0, 380, 571))  # 340 x 571
    crop2x = crop.resize((crop.width * 2, crop.height * 2), Image.Resampling.LANCZOS)
    canvas = Image.new("RGB", (TW, TH), (255, 255, 255))
    canvas.paste(crop2x, ((TW - crop2x.width) // 2, (TH - crop2x.height) // 2))
    return canvas


def remove_white_bg(rgb_img, extra_hole_seeds=()):
    """Remove exterior white + selected enclosed background holes with dark-ink anti-halo decontamination."""
    arr = np.array(rgb_img.convert("RGB"), dtype=np.float32)
    h, w, _ = arr.shape
    min_c = arr.min(axis=2)
    max_c = arr.max(axis=2)
    is_white = (min_c >= 232) & ((max_c - min_c) <= 20)

    labeled, _ = ndimage.label(is_white)
    bg_labels = {int(labeled[0, 0])}
    for sx, sy in extra_hole_seeds:
        if 0 <= sx < w and 0 <= sy < h:
            lbl = int(labeled[sy, sx])
            if lbl != 0:
                bg_labels.add(lbl)

    bg = np.isin(labeled, list(bg_labels))

    dist = ndimage.distance_transform_edt(~bg)
    border = (~bg) & (dist <= 3.0)
    sat = arr.max(axis=2) - arr.min(axis=2)
    lum = 0.299 * arr[:, :, 0] + 0.587 * arr[:, :, 1] + 0.114 * arr[:, :, 2]

    out = np.zeros((h, w, 4), dtype=np.float32)
    out[:, :, :3] = arr
    out[:, :, 3] = np.where(bg, 0.0, 255.0)

    ink_lum = 24.0
    rim = border & (sat < 42) & (lum > 48)
    a_est = np.clip((255.0 - lum) / (255.0 - ink_lum), 0.0, 1.0)
    a_est = np.where(a_est < 0.14, 0.0, np.power(a_est, 0.92))
    out[rim, 3] = a_est[rim] * 255.0
    safe_a = np.maximum(a_est[rim], 0.08)[:, None]
    defringe = np.clip((arr[rim] - (1.0 - safe_a) * 255.0) / safe_a, 0.0, 255.0)
    out[rim, :3] = 0.35 * defringe + 0.65 * INK

    colored_rim = (~bg) & (dist <= 1.6) & (~rim) & (lum > 205)
    out[colored_rim, 3] = np.minimum(out[colored_rim, 3], 220.0)
    out[out[:, :, 3] < 1.0, :3] = 0.0

    return Image.fromarray(np.clip(out, 0, 255).astype(np.uint8), "RGBA")


def build_parts(full_rgba):
    """Split ahoge & tail onto dedicated spring layers and clean base behind them."""
    arr = np.array(full_rgba, dtype=np.uint8)
    base = arr.copy()

    # --- 1. AHOGE ---
    ax, ay, aw, ah = AHOGE
    yy, xx = np.mgrid[0:TH, 0:TW]
    crown_y = 160.0 + ((xx - 368.0) ** 2) / 520.0
    in_ahoge_box = (xx >= ax) & (xx < ax + aw) & (yy >= ay) & (yy < ay + ah)
    in_stem = (xx >= 364) & (xx <= 416) & (yy < crown_y + 7.0)
    ahoge_keep = in_ahoge_box & ((yy < crown_y - 3.0) | in_stem)
    ahoge_keep &= ~((xx < 312) & (yy > 128))

    ahoge_arr = np.zeros((TH, TW, 4), dtype=np.uint8)
    ahoge_arr[ahoge_keep] = arr[ahoge_keep]
    # Keep strictly the largest connected component so zero stray dust pixels remain
    albl, anum = ndimage.label(ahoge_arr[:, :, 3] > 20)
    if anum > 0:
        sizes = ndimage.sum(ahoge_arr[:, :, 3] > 20, albl, range(1, anum + 1))
        main_a = int(np.argmax(sizes)) + 1
        ahoge_arr[albl != main_a] = 0

    root_t = np.clip((crown_y + 7.0 - yy) / 7.0, 0.0, 1.0)
    fade_zone = (ahoge_arr[:, :, 3] > 0) & (yy > crown_y)
    ahoge_arr[fade_zone, 3] = (ahoge_arr[fade_zone, 3].astype(np.float32) * root_t[fade_zone]).astype(np.uint8)
    ahoge_img = clean_zero_alpha_rgb(Image.fromarray(ahoge_arr[ay:ay + ah, ax:ax + aw], "RGBA"))

    erase_ahoge = in_ahoge_box & (yy < crown_y - 1.0) & ~((xx < 312) & (yy > 128))
    base[erase_ahoge] = 0
    base_im = Image.fromarray(base, "RGBA")
    bdraw = ImageDraw.Draw(base_im)
    pts = [(x, int(round(160.0 + ((x - 368.0) ** 2) / 520.0))) for x in range(372, 412, 2)]
    bdraw.line(pts, fill=(30, 22, 48, 255), width=6)
    base = np.array(base_im, dtype=np.uint8)

    # --- 2. CAT TAIL (rendered BEHIND cat_base.png) ---
    tx, ty, tw, th = TAIL
    sock_right = np.full(TH, 446, dtype=np.int32)
    for y in range(870, 990):
        row = arr[y, 380:462, :3]
        bright = (row.min(axis=1) > 195) & ((row.max(axis=1) - row.min(axis=1)) < 35)
        idxs = np.where(bright)[0]
        sock_right[y] = (380 + int(idxs[-1]) + 7) if len(idxs) > 0 else 446
    for y in range(872, 960):
        sock_right[y] = int(np.median(sock_right[max(870, y - 3):min(990, y + 4)]))

    tail_mask = np.zeros((TH, TW), dtype=bool)
    for y in range(874, 1052):
        min_x = sock_right[y] if y < 965 else 448
        if y < 888:
            min_x = max(min_x, 466)
        tail_mask[y, min_x:614] = (arr[y, min_x:614, 3] > 0)

    tlbl, tnum = ndimage.label(tail_mask)
    if tnum > 0:
        sizes = ndimage.sum(tail_mask, tlbl, range(1, tnum + 1))
        main_t = int(np.argmax(sizes)) + 1
        tail_mask = (tlbl == main_t)

    tail_full = np.zeros((TH, TW, 4), dtype=np.uint8)
    tail_full[tail_mask] = arr[tail_mask]
    tail_im_full = Image.fromarray(tail_full, "RGBA")
    tdraw = ImageDraw.Draw(tail_im_full)
    tdraw.polygon([(422, 896), (464, 890), (464, 944), (422, 938)], fill=(76, 64, 148, 255))
    tdraw.line([(422, 896), (462, 890)], fill=(28, 22, 46, 255), width=6)
    tdraw.line([(422, 938), (462, 944)], fill=(28, 22, 46, 255), width=6)
    tail_im_full.alpha_composite(Image.fromarray(tail_full, "RGBA"))
    tail_img = clean_zero_alpha_rgb(tail_im_full.crop((tx, ty, tx + tw, ty + th)))

    base[tail_mask] = 0
    for y in range(886, 956):
        x_cut = sock_right[y]
        for x in range(max(0, x_cut - 2), min(TW, x_cut + 4)):
            r, g, b, a = base[y, x]
            if a > 0 and (int(b) - int(r) > 25) and x >= x_cut - 1:
                base[y, x] = 0

    base_img = clean_zero_alpha_rgb(Image.fromarray(base, "RGBA"))
    return base_img, ahoge_img, tail_img


def extract_face_masks(base_img):
    """
    Build a 100% pixel-accurate bangs & hair-outline protection mask inside FACE so NOT A SINGLE
    bang strand or tip is ever erased or fragmented across any expression patch!
    """
    fx, fy, fw, fh = FACE
    face_rgba = np.array(base_img.crop((fx, fy, fx + fw, fy + fh)), dtype=np.uint8)
    r = face_rgba[:, :, 0].astype(np.float32)
    g = face_rgba[:, :, 1].astype(np.float32)
    b = face_rgba[:, :, 2].astype(np.float32)
    a = face_rgba[:, :, 3].astype(np.float32)
    lum = 0.299 * r + 0.587 * g + 0.114 * b

    yy, xx = np.mgrid[0:fh, 0:fw]
    gx = xx + fx
    gy = yy + fy

    # Tight iris exclusion discs (clears the blue/purple iris rings completely without touching bang tips!)
    in_irisL = ((gx - 270) / 48.0) ** 2 + ((gy - 446) / 48.0) ** 2 <= 1.0
    in_irisR = ((gx - 444) / 48.0) ** 2 + ((gy - 456) / 48.0) ** 2 <= 1.0
    in_iris = in_irisL | in_irisR

    # Center bangs strictly live above gy <= 436; outer cheek hair lives at gx < 226 or gx > 490
    in_center_zone = (gx >= 224) & (gx <= 492)
    bang_zone = (~in_center_zone) | (gy <= 435)

    # 1. Pure indigo hair fill (deep blue-indigo, unmistakably distinct from warm peach skin & eyes)
    indigo_cand = bang_zone & (~in_iris) & (a > 128) & ((b - r) > 20) & (r < 148) & (g < 148)
    lbl, num = ndimage.label(indigo_cand)
    edge_labels = set()
    edge_labels.update(lbl[0, :].tolist())
    edge_labels.update(lbl[:, 0].tolist())
    edge_labels.update(lbl[:, -1].tolist())
    edge_labels.discard(0)
    indigo_hair = np.isin(lbl, list(edge_labels))

    # 2. Exact dark ink outline hugging those indigo bang strands (~4.5px lineart width)
    dist_to_hair = ndimage.distance_transform_edt(~indigo_hair)
    # Full horizontal span of base's original upper lashes so zero lash stubs ever survive in bangs_mask
    open_lash_L = (gx >= 202) & (gx <= 318) & (gy >= 387) & (gy <= 418)
    open_lash_R = (gx >= 400) & (gx <= 506) & (gy >= 394) & (gy <= 436)
    is_outline = bang_zone & (a > 128) & ((lum < 140) | ((b - r) > 12)) & (~in_iris)
    hair_outline = (dist_to_hair <= 5.2) & is_outline & (~((open_lash_L | open_lash_R) & (dist_to_hair > 2.2)))

    bangs_mask = indigo_hair | hair_outline
    bangs_mask = ndimage.binary_fill_holes(bangs_mask) & bang_zone

    # Build exact mask of the two bang-over-lash overlap regions where base's black lash covered indigo hair:
    # We MUST paint completed indigo hair here on blink/smug/happy/shock AND keep patch alpha opaque here!
    inpaint_bangs = Image.new("L", (fw, fh), 0)
    ibdr = ImageDraw.Draw(inpaint_bangs)
    # Left bang lock behind left lash (exact trace from 5x bangs_zoom_grid.png)
    ibdr.polygon([(276 - fx, 376 - fy), (327 - fx, 376 - fy), (328 - fx, 427 - fy), (311 - fx, 422 - fy), (291 - fx, 406 - fy), (281 - fx, 390 - fy)], fill=255)
    # Right bang lock behind right lash
    ibdr.polygon([(383 - fx, 376 - fy), (419 - fx, 376 - fy), (418 - fx, 402 - fy), (406 - fx, 413 - fy), (390 - fx, 401 - fy)], fill=255)
    bang_inpaint_mask = np.array(inpaint_bangs, dtype=np.uint8) > 128

    return face_rgba, bangs_mask, bang_inpaint_mask


def make_clean_skin_base(face_rgba, bangs_mask):
    """Create a spotless warm-peach skin base inside the face area (erasing eyes/lashes/mouth, keeping 100% of bangs & blush!)."""
    fh, fw, _ = face_rgba.shape
    fx, fy, _, _ = FACE
    sample = face_rgba[455 - fy:495 - fy, 335 - fx:385 - fx, :3]
    skin_rgb = np.median(sample.reshape(-1, 3), axis=0).astype(np.uint8)
    print("Sampled exact skin RGB:", skin_rgb.tolist())

    # Soft-feathered skin paint strictly over original eyes, lashes, and mouth (preserves forehead shading & brow area!)
    mask_im = Image.new("L", (fw, fh), 0)
    mdr = ImageDraw.Draw(mask_im)
    # Left eye + lash bar
    mdr.ellipse([(205 - fx, 389 - fy), (331 - fx, 498 - fy)], fill=255)
    mdr.polygon([(202 - fx, 392 - fy), (319 - fx, 386 - fy), (319 - fx, 414 - fy), (202 - fx, 422 - fy)], fill=255)
    # Right eye + lash bar
    mdr.ellipse([(392 - fx, 396 - fy), (508 - fx, 510 - fy)], fill=255)
    mdr.polygon([(398 - fx, 393 - fy), (508 - fx, 412 - fy), (508 - fx, 444 - fy), (398 - fx, 424 - fy)], fill=255)
    # Mouth
    mdr.ellipse([(322 - fx, 500 - fy), (374 - fx, 528 - fy)], fill=255)
    soft_mask = np.array(mask_im.filter(ImageFilter.GaussianBlur(radius=2.2)), dtype=np.float32) / 255.0

    clean_arr = face_rgba.copy().astype(np.float32)
    for c in range(3):
        clean_arr[:, :, c] = clean_arr[:, :, c] * (1.0 - soft_mask) + float(skin_rgb[c]) * soft_mask
    clean_arr = np.clip(clean_arr, 0, 255).astype(np.uint8)

    # Restore 100% of original bangs, outer face contour, and chin line!
    clean_arr[bangs_mask] = face_rgba[bangs_mask]
    orig_alpha_zero = face_rgba[:, :, 3] < 200
    clean_arr[orig_alpha_zero] = face_rgba[orig_alpha_zero]
    yy, xx = np.mgrid[0:fh, 0:fw]
    gx, gy = xx + fx, yy + fy
    outer_edge = ((gx < 216) | (gx > 500)) & (gy > 442)
    clean_arr[outer_edge] = face_rgba[outer_edge]
    clean_arr[gy > 524] = face_rgba[gy > 524]

    return clean_arr, skin_rgb


def paint_completed_bang_tips(im_ss, face_rgba, S):
    """
    Reconstruct the smooth indigo hair & dark ink outline of the two inner bang locks right where
    base's original upper eyelashes used to cross over them — eliminating the peach 'bite/notch' completely!
    """
    fx, fy, _, _ = FACE
    # Sample exact hair indigo right above each lash from original face_rgba
    hair_L = tuple(int(v) for v in np.median(face_rgba[374 - fy:385 - fy, 294 - fx:316 - fx, :3].reshape(-1, 3), axis=0))
    hair_R = tuple(int(v) for v in np.median(face_rgba[374 - fy:388 - fy, 392 - fx:410 - fx, :3].reshape(-1, 3), axis=0))
    hair_ink = (30, 22, 54, 255)

    dr = ImageDraw.Draw(im_ss)
    P = lambda gx, gy: ((gx - fx) * S, (gy - fy) * S)

    def stroke(pts, w_px, col):
        dense = []
        for i in range(len(pts) - 1):
            p0, p1 = pts[max(0, i - 1)], pts[i]
            p2, p3 = pts[i + 1], pts[min(len(pts) - 1, i + 2)]
            for t in np.linspace(0, 1, 16, endpoint=(i == len(pts) - 2)):
                t2, t3 = t * t, t * t * t
                x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3)
                y = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
                dense.append((x, y))
        r = w_px * S * 0.5
        for x, y in dense:
            dr.ellipse([(x - r, y - r), (x + r, y + r)], fill=col)

    # 1. Left inner bang lock (gx: 280..325, gy: 374..425) — fills smoothly right behind where old left lash sat
    dr.polygon([P(281, 374), P(323, 374), P(325, 424), P(313, 419), P(297, 404), P(286, 389)], fill=(*hair_L, 255))
    stroke([P(279, 373), P(285, 388), P(297, 405), P(313, 419), P(325, 424)], 5.2, hair_ink)
    stroke([P(323, 373), P(324, 400), P(325, 424)], 5.0, hair_ink)

    # 2. Right inner bang lock (gx: 384..417, gy: 374..409) — fills smoothly right behind where old right lash sat
    dr.polygon([P(386, 374), P(416, 374), P(414, 396), P(405, 408), P(394, 397)], fill=(*hair_R, 255))
    stroke([P(384, 373), P(393, 396), P(405, 408)], 4.8, hair_ink)
    stroke([P(416, 373), P(415, 395), P(405, 408)], 4.8, hair_ink)


def build_patch_from_drawn(drawn_rgba, face_rgba, bangs_mask, bang_inpaint_mask):
    """
    Keep outer/upper native bangs transparent so cat_base's original bangs show intact,
    EXCEPT inside bang_inpaint_mask where the patch carries the completed indigo bang tips
    to cleanly cover base's old black eyelash!
    """
    fh, fw, _ = face_rgba.shape
    out = drawn_rgba.copy()
    cut_mask = bangs_mask & (~bang_inpaint_mask)
    b_alpha = ndimage.gaussian_filter(cut_mask.astype(np.float32), sigma=0.6)
    b_cut = np.clip(b_alpha * 1.45, 0.0, 1.0)
    b_cut[cut_mask] = 1.0

    yy, xx = np.mgrid[0:fh, 0:fw]
    margin = 10.0
    mx = np.minimum(xx / margin, (fw - 1 - xx) / margin)
    my = np.minimum(yy / margin, (fh - 1 - yy) / margin)
    edge_a = np.clip(np.minimum(mx, my), 0.0, 1.0)

    out[:, :, 3] = np.minimum(out[:, :, 3], face_rgba[:, :, 3])
    out[:, :, 3] = (out[:, :, 3].astype(np.float32) * edge_a * (1.0 - b_cut)).astype(np.uint8)
    return clean_zero_alpha_rgb(Image.fromarray(out, "RGBA"))


def draw_expressions(face_rgba, clean_skin, bangs_mask, bang_inpaint_mask, skin_rgb):
    """
    Render 6 ultra-crisp 4x-supersampled expression patches matching her EXACT original line weight
    (16-17px chunky chibi upper lashes) and original blue/violet iris colors, while keeping 100% of
    her bangs completely intact on top!
    """
    fx, fy, fw, fh = FACE
    S = 4

    def start_ss(base_arr):
        im = Image.fromarray(base_arr, "RGBA").resize((fw * S, fh * S), Image.Resampling.LANCZOS)
        return im, ImageDraw.Draw(im)

    def finish_ss(im, overlay_bangs=True):
        if overlay_bangs:
            paint_completed_bang_tips(im, face_rgba, S)
        small = im.resize((fw, fh), Image.Resampling.LANCZOS)
        return build_patch_from_drawn(np.array(small, dtype=np.uint8), face_rgba, bangs_mask, bang_inpaint_mask)

    def P(gx, gy):
        return ((gx - fx) * S, (gy - fy) * S)

    LASH = (22, 16, 30, 255)       # Matches base's deep crisp ink lash color
    MOUTH = (112, 74, 72, 255)
    BLUSH_EXTRA = (255, 162, 174, 90)

    def thick_arc(draw, pts, width_px, color=LASH, taper=0.0):
        """Draw smooth thick rounded polyline with optional subtle end taper."""
        dense = []
        for i in range(len(pts) - 1):
            p0 = pts[max(0, i - 1)]
            p1 = pts[i]
            p2 = pts[i + 1]
            p3 = pts[min(len(pts) - 1, i + 2)]
            for t in np.linspace(0, 1, 18, endpoint=(i == len(pts) - 2)):
                t2, t3 = t * t, t * t * t
                x = 0.5 * ((2 * p1[0]) + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3)
                y = 0.5 * ((2 * p1[1]) + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3)
                dense.append((x, y))
        n = max(1, len(dense) - 1)
        for idx, (x, y) in enumerate(dense):
            u = idx / n
            end_factor = 1.0 - taper * (2.0 * abs(u - 0.5)) ** 2.2
            r = width_px * S * 0.5 * end_factor
            draw.ellipse([(x - r, y - r), (x + r, y + r)], fill=color)

    def draw_iris(draw, cx, cy, rx, ry, outer_col, mid_col, bot_col, pupil_col, shift_x=0, shift_y=0, pupil_scale=1.0, sparkle=False):
        ccx, ccy = (cx + shift_x - fx) * S, (cy + shift_y - fy) * S
        rrx, rry = rx * S, ry * S
        draw.ellipse([(ccx - rrx * 1.18, ccy - rry * 1.06), (ccx + rrx * 1.18, ccy + rry * 1.06)], fill=(252, 250, 255, 255))
        draw.ellipse([(ccx - rrx, ccy - rry), (ccx + rrx, ccy + rry)], fill=outer_col)
        draw.ellipse([(ccx - rrx * 0.86, ccy - rry * 0.86), (ccx + rrx * 0.86, ccy + rry * 0.86)], fill=mid_col)
        draw.ellipse([(ccx - rrx * 0.68, ccy - rry * 0.08), (ccx + rrx * 0.68, ccy + rry * 0.80)], fill=bot_col)
        pr = 0.39 * pupil_scale
        draw.ellipse([(ccx - rrx * pr, ccy - rry * pr), (ccx + rrx * pr, ccy + rry * pr)], fill=pupil_col)
        hlx, hly = ccx - rrx * 0.16, ccy - rry * 0.36
        draw.ellipse([(hlx - rrx * 0.34, hly - rry * 0.30), (hlx + rrx * 0.34, hly + rry * 0.30)], fill=(255, 255, 255, 255))
        hl2x, hl2y = ccx + rrx * 0.32, ccy + rry * 0.28
        draw.ellipse([(hl2x - rrx * 0.14, hl2y - rry * 0.14), (hl2x + rrx * 0.14, hl2y + rry * 0.14)], fill=(255, 255, 255, 235))
        if sparkle:
            sx, sy = ccx + rrx * 0.26, ccy - rry * 0.18
            sr = rrx * 0.26
            draw.polygon([(sx, sy - sr), (sx + sr * 0.28, sy - sr * 0.28), (sx + sr, sy),
                          (sx + sr * 0.28, sy + sr * 0.28), (sx, sy + sr), (sx - sr * 0.28, sy + sr * 0.28),
                          (sx - sr, sy), (sx - sr * 0.28, sy - sr * 0.28)], fill=(255, 255, 255, 255))

    patches = {}

    # === 1. BLINK (chunky 16px curved closed lashes matching base's bold eyeliner!) ===
    im, dr = start_ss(clean_skin)
    thick_arc(dr, [P(212, 444), P(264, 456), P(314, 445)], 15.8, taper=0.22)
    thick_arc(dr, [P(404, 452), P(452, 464), P(498, 454)], 16.0, taper=0.22)
    thick_arc(dr, [P(336, 514), P(346, 511), P(356, 515)], 4.6, MOUTH)
    patches["blink"] = finish_ss(im)

    # === 2. SMUG (吐槽半月眼: EXACT 17px chunky flat upper lashes lowered over side-glancing original-style irises!) ===
    im, dr = start_ss(clean_skin)
    draw_iris(dr, 267, 445, 42, 42, (46, 74, 126, 255), (104, 178, 240, 255), (178, 230, 255, 255), (56, 106, 168, 255), shift_x=-6, shift_y=3)
    draw_iris(dr, 443, 456, 43, 43, (68, 38, 108, 255), (146, 82, 198, 255), (210, 152, 248, 255), (96, 46, 146, 255), shift_x=-6, shift_y=3)
    # Heavy flat upper eyelids sliced lower for deadpan jito-me (starts neatly below original eyelid crease!)
    dr.polygon([P(204, 390), P(324, 388), P(324, 426), P(204, 434)], fill=(*skin_rgb, 255))
    dr.polygon([P(396, 394), P(506, 408), P(506, 444), P(396, 430)], fill=(*skin_rgb, 255))
    # Exact 17px chunky chibi upper lash thickness matching base 1:1!
    thick_arc(dr, [P(206, 432), P(264, 426), P(318, 425)], 17.0, taper=0.06)
    thick_arc(dr, [P(400, 429), P(452, 435), P(502, 442)], 17.2, taper=0.06)
    # Cheeky cat mouth ω
    thick_arc(dr, [P(332, 511), P(342, 517), P(352, 511), P(362, 516), P(371, 508)], 4.8, MOUTH)
    patches["smug"] = finish_ss(im)

    # === 3. HAPPY (摸头眯眼 ^ ^ with matching 16px chunky bold chibi arch weight + warm blush + ω) ===
    im, dr = start_ss(clean_skin)
    blush_layer = Image.new("RGBA", im.size, (0, 0, 0, 0))
    bdr = ImageDraw.Draw(blush_layer)
    bdr.ellipse([P(214, 474), P(284, 520)], fill=BLUSH_EXTRA)
    bdr.ellipse([P(426, 488), P(492, 534)], fill=BLUSH_EXTRA)
    blush_layer = blush_layer.filter(ImageFilter.GaussianBlur(radius=14))
    im.alpha_composite(blush_layer)
    dr = ImageDraw.Draw(im)
    thick_arc(dr, [P(216, 450), P(268, 419), P(314, 446)], 16.0, taper=0.26)
    thick_arc(dr, [P(404, 452), P(452, 427), P(496, 457)], 16.2, taper=0.26)
    thick_arc(dr, [P(330, 509), P(340, 517), P(349, 510), P(358, 517), P(368, 509)], 5.0, MOUTH)
    patches["happy"] = finish_ss(im)

    # === 4. FOCUS (思考专注: PURE DELTA OVERLAY — ONLY star glints inside irises + tiny flat mouth; ZERO touch to hair/lashes!) ===
    focus_arr = np.zeros((fh, fw, 4), dtype=np.uint8)
    im = Image.fromarray(focus_arr, "RGBA").resize((fw * S, fh * S), Image.Resampling.NEAREST)
    dr = ImageDraw.Draw(im)
    for (scx, scy) in [(290, 428), (464, 438)]:
        sx, sy = P(scx, scy)
        sr = 10.5 * S
        dr.polygon([(sx, sy - sr), (sx + sr * 0.28, sy - sr * 0.28), (sx + sr, sy),
                    (sx + sr * 0.28, sy + sr * 0.28), (sx, sy + sr), (sx - sr * 0.28, sy + sr * 0.28),
                    (sx - sr, sy), (sx - sr * 0.28, sy - sr * 0.28)], fill=(255, 255, 255, 248))
    dr.ellipse([P(326, 502), P(372, 526)], fill=(*skin_rgb, 255))
    thick_arc(dr, [P(338, 513), P(350, 513), P(360, 513)], 4.8, MOUTH)
    patches["focus"] = clean_zero_alpha_rgb(im.resize((fw, fh), Image.Resampling.LANCZOS))

    # === 5. SHOCK (报错炸毛: matching 16px bold arched lashes + startled shrunk pupils + wavy ﹏ mouth) ===
    im, dr = start_ss(clean_skin)
    draw_iris(dr, 268, 446, 43, 45, (46, 74, 126, 255), (124, 198, 248, 255), (206, 242, 255, 255), (42, 82, 142, 255), pupil_scale=0.50)
    draw_iris(dr, 444, 456, 44, 46, (68, 38, 108, 255), (164, 102, 214, 255), (226, 178, 255, 255), (76, 34, 124, 255), pupil_scale=0.50)
    # Chunky 16px arched upper lashes (consistent with base!)
    thick_arc(dr, [P(208, 405), P(264, 391), P(316, 400)], 16.0, taper=0.14)
    thick_arc(dr, [P(400, 404), P(452, 400), P(500, 420)], 16.2, taper=0.14)
    thick_arc(dr, [P(328, 515), P(338, 508), P(348, 516), P(358, 508), P(368, 515)], 5.0, MOUTH)
    patches["shock"] = finish_ss(im)

    # === 6. TALK (mouth-only overlay cleanly replacing ^ and ω while speaking) ===
    talk_arr = np.zeros((fh, fw, 4), dtype=np.uint8)
    talk_im = Image.fromarray(talk_arr, "RGBA").resize((fw * S, fh * S), Image.Resampling.NEAREST)
    tdr = ImageDraw.Draw(talk_im)
    tdr.ellipse([P(322, 500), P(380, 528)], fill=(*skin_rgb, 255))
    tdr.ellipse([P(339, 505), P(361, 523)], fill=(228, 118, 126, 255), outline=MOUTH, width=int(3.6 * S))
    tdr.ellipse([P(343, 513), P(357, 522)], fill=(248, 158, 166, 255))
    patches["talk"] = clean_zero_alpha_rgb(talk_im.resize((fw, fh), Image.Resampling.LANCZOS))

    return patches


def build_avatar_icon(avatar_path, out_dir):
    av = Image.open(avatar_path).convert("RGB")
    av_small = av.resize((256, 256), Image.Resampling.LANCZOS)
    av_rgba = clean_zero_alpha_rgb(remove_white_bg(av_small))
    av_rgba.save(os.path.join(out_dir, "cat_avatar.png"), optimize=True)
    av_rgba.resize((64, 64), Image.Resampling.LANCZOS).save(os.path.join(out_dir, "tray_icon.png"), optimize=True)
    return av_rgba


def main():
    parser = argparse.ArgumentParser(description="Build transparent catgirl pet sprites and expression patches.")
    parser.add_argument("--turnaround", required=True, help="Path to 3-view turnaround image (white background).")
    parser.add_argument("--avatar", required=True, help="Path to close-up avatar portrait image.")
    parser.add_argument("--out", default=str(DEFAULT_OUT), help="Output directory for generated assets.")
    parser.add_argument("--preview", default="", help="Optional output path for verification contact sheet PNG.")
    args = parser.parse_args()

    out_dir = Path(args.out)
    out_dir.mkdir(parents=True, exist_ok=True)

    canvas = make_front_canvas(args.turnaround)
    full_rgba = remove_white_bg(canvas, extra_hole_seeds=[(122, 494), (145, 584), (542, 779)])

    base_img, ahoge_img, tail_img = build_parts(full_rgba)
    face_rgba, bangs_mask, bang_inpaint_mask = extract_face_masks(base_img)
    clean_skin, skin_rgb = make_clean_skin_base(face_rgba, bangs_mask)
    patches = draw_expressions(face_rgba, clean_skin, bangs_mask, bang_inpaint_mask, skin_rgb)
    build_avatar_icon(args.avatar, out_dir)

    base_img.save(out_dir / "cat_base.webp", "WEBP", lossless=False, quality=92, method=6)
    ahoge_img.save(out_dir / "cat_ahoge.webp", "WEBP", lossless=False, quality=92, method=6)
    tail_img.save(out_dir / "cat_tail.webp", "WEBP", lossless=False, quality=92, method=6)
    for name, pim in patches.items():
        pim.save(out_dir / f"cat_face_{name}.webp", "WEBP", lossless=False, quality=92, method=6)

    if args.preview:
        preview_path = Path(args.preview)
        preview_path.parent.mkdir(parents=True, exist_ok=True)
        bg_col = (26, 28, 42, 255)
        sheet = Image.new("RGBA", (1420, 620), bg_col)
        sdraw = ImageDraw.Draw(sheet)

        comp = Image.new("RGBA", (TW, TH), (0, 0, 0, 0))
        comp.alpha_composite(tail_img, (TAIL[0], TAIL[1]))
        comp.alpha_composite(base_img, (0, 0))
        comp.alpha_composite(ahoge_img, (AHOGE[0], AHOGE[1]))

        expr_names = ["base", "blink", "smug", "happy", "focus", "shock", "talk"]
        cx = 16
        for name in expr_names:
            head_comp = comp.copy()
            if name != "base":
                head_comp.alpha_composite(patches[name], (FACE[0], FACE[1]))
            head_crop = head_comp.crop((170, 310, 536, 560)).resize((192, 131), Image.Resampling.LANCZOS)
            sdraw.text((cx, 12), f"expr: {name}", fill=(168, 224, 255, 255))
            sheet.alpha_composite(head_crop, (cx, 34))
            cx += 200

        cx = 16
        for name in ["base", "blink", "smug", "happy"]:
            head_comp = comp.copy()
            if name != "base":
                head_comp.alpha_composite(patches[name], (FACE[0], FACE[1]))
            big = head_comp.crop((170, 310, 536, 560)).resize((336, 230), Image.Resampling.LANCZOS)
            sdraw.text((cx, 195), f"ZOOM: {name}", fill=(255, 215, 168, 255))
            sheet.alpha_composite(big, (cx, 218))
            cx += 348

        sheet.convert("RGB").save(preview_path)
    print(f"Rebuilt all assets cleanly into {out_dir}")


if __name__ == "__main__":
    main()
