#!/usr/bin/env python3
"""Add new imgflip templates to the bundled meme library, without duplicates.

  python tools/imgflip.py          # refresh the catalogue (memes/.cache/imgflip.json)
  python tools/build-library.py    # add what's new  (--dry-run only lists it)

Existing entries are never changed, so hand-placed boxes are safe. A template is
skipped when its name or any alias is already known, when its picture looks like
one we have, when imgflip marks it unsafe for work, or when it's in
memes/skip.json (turned down before). Needs Pillow: pip install pillow
"""
import io
import json
import os
import re
import sys
import time
import urllib.request

from PIL import Image

import imgflip

MEMES = os.path.join(imgflip.ROOT, "memes")
IMG = os.path.join(MEMES, "img")
MANIFEST = os.path.join(MEMES, "manifest.json")
SKIP = os.path.join(MEMES, "skip.json")
MAX_SIDE = 1200
NEAR = 14                       # of 256 bits: pictures closer than this are the same one


def norm(s):
    return re.sub(r"[^a-z0-9]", "", re.sub(r"\b(memes?|template|blank|empty)\b", "", s.lower()))


def flat(im):
    """RGB on white, so transparent pictures compare properly."""
    im = im.convert("RGBA")
    bg = Image.new("RGBA", im.size, (255, 255, 255, 255))
    bg.alpha_composite(im)
    return bg.convert("RGB")


def look(im):
    """(aspect ratio, 256-bit difference hash)"""
    px = flat(im).convert("L").resize((17, 16), Image.BILINEAR).tobytes()
    bits = 0
    for y in range(16):
        for x in range(16):
            bits = bits << 1 | (px[y * 17 + x] > px[y * 17 + x + 1])
    return im.width / im.height, bits


def same(a, b):
    return abs(a[0] / b[0] - 1) < 0.06 and bin(a[1] ^ b[1]).count("1") <= NEAR


def boxes(m):
    """imgflip's caption boxes in our format. engine/meme-boxes.js does the same for imports."""
    out = []
    for b in m["boxes"]:
        if b.get("type", "text") != "text" or not b.get("w") or not b.get("h"):
            continue
        o = {"x": round(b["x"] / m["w"], 4), "y": round(b["y"] / m["h"], 4),
             "w": round(b["w"] / m["w"], 4), "h": round(b["h"] / m["h"], 4)}
        if o["w"] * o["h"] < .0016 or o["w"] < .05 or o["h"] < .022:
            continue
        rot = round(((b.get("rotation") or 0) + 180) % 360 - 180)
        font = (b.get("font") or "impact").lower()
        color = (b.get("font_color") or "#ffffff").lower()
        outline = (b.get("outline_color") or "#000000").lower()
        width = b.get("outline_width")
        if rot:
            o["rot"] = rot
        if font != "impact":
            o["font"] = font
        if color != "#ffffff":
            o["color"] = color
        if outline == color or (width is not None and float(width or 0) == 0):
            o["outline"] = ""
        elif outline != "#000000":
            o["outline"] = outline
        if not int(b.get("force_caps") or 0):
            o["caps"] = False
        if (b.get("text_align") or "center") != "center":
            o["align"] = b["text_align"]
        if (b.get("vertical_align") or "middle") != "middle":
            o["valign"] = b["vertical_align"]
        out.append(o)
    return out


def save_image(im, name):
    base = re.sub(r"[^a-z0-9]+", "-", name.lower().replace("'", "")).strip("-")[:60] or "meme"
    opaque = im.convert("RGBA").getchannel("A").getextrema()[0] >= 250
    ext, n, fn = ".jpg" if opaque else ".png", 2, None
    fn = base + ext
    while os.path.exists(os.path.join(IMG, fn)):
        fn = f"{base}-{n}{ext}"
        n += 1
    im = im.convert("RGB" if opaque else "RGBA")
    im.thumbnail((MAX_SIDE, MAX_SIDE), Image.LANCZOS)
    im.save(os.path.join(IMG, fn), optimize=True, **({"quality": 87} if opaque else {}))
    return fn


def main():
    dry = "--dry-run" in sys.argv
    lib = json.load(open(MANIFEST, encoding="utf-8"))
    skip = set(json.load(open(SKIP, encoding="utf-8")))
    cat = json.load(open(imgflip.CACHE, encoding="utf-8"))
    names = {norm(a) for m in lib for a in [m["name"], *m.get("aliases", [])]}
    looks = [look(Image.open(os.path.join(IMG, m["file"]))) for m in lib]
    added = 0
    for m in cat.values():
        if not m["sfw"] or str(m["id"]) in skip or any(norm(a) in names for a in [m["name"], *m["alt"]]):
            continue
        try:
            req = urllib.request.Request(imgflip.image_url(m), headers=imgflip.UA)
            im = Image.open(io.BytesIO(urllib.request.urlopen(req, timeout=30).read()))
            im.load()
        except Exception as e:
            print("  missed", m["name"], e)
            continue
        time.sleep(0.1)
        lk = look(im)
        twin = next((lib[i]["name"] for i, o in enumerate(looks) if same(lk, o)), None)
        if twin:
            print(f"  same picture: {m['name']} = {twin}")
            continue
        print("+", m["name"])
        added += 1
        names.add(norm(m["name"]))
        if dry:
            continue
        e = {"name": m["name"], "file": save_image(im, m["name"])}
        if m["alt"]:
            e["aliases"] = m["alt"][:10]
        e["boxes"] = boxes(m)
        lib.append(e)
        looks.append(lk)
    if not dry:
        with open(MANIFEST, "w", encoding="utf-8", newline="\n") as f:
            f.write("[\n" + ",\n".join(" " + json.dumps(e, ensure_ascii=False) for e in lib) + "\n]\n")
    print(f"{added} new, {len(lib)} in the library")


if __name__ == "__main__":
    main()
