#!/usr/bin/env python3
"""Collect imgflip's template catalogue, including where each caption goes.

imgflip's Meme Generator page carries, for every template, the official text
boxes (position, rotation, font, colours, caps) plus alternative names. This
walks the catalogue lists, then each template's generator page, and caches the
result in memes/.cache/imgflip.json. Re-runnable: only new templates are fetched.

  python tools/imgflip.py             # popular, newest and all-time lists
"""
import html
import json
import os
import re
import time
import urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
CACHE = os.path.join(ROOT, "memes", ".cache", "imgflip.json")
UA = {"User-Agent": "Mozilla/5.0 (compatible; BG-Studio-meme-fetch/2.0)"}
SLEEP = 0.4                     # be polite
# list name -> pages to walk (about 40 templates a page)
LISTS = {"top-30-days": 25, "top-new": 8, "top-all-time": 15}
CARD = re.compile(r'<h3 class="mt-title">\s*<a title="([^"]*?) Meme" href="/meme/([^"]+)">', re.S)


def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=30) as r:
        return r.read().decode("utf-8", errors="replace")


def page_memes(text):
    """The `memes=[...]` array a generator page embeds."""
    i = text.find(";memes=")
    if i < 0:
        return []
    d = json.JSONDecoder().raw_decode(text, i + len(";memes="))[0]
    return list(d.values()) if isinstance(d, dict) else d


def keep(m, rank):
    try:
        boxes = json.loads(m.get("default_settings") or "[]") or []
    except ValueError:
        boxes = []
    return {"id": m["id"], "name": html.unescape(m["name"]), "w": m["w"], "h": m["h"],
            "ext": m["file_type"], "url_name": m["url_name"], "sfw": m.get("safe_for_work") == "yes",
            "alt": [a.strip() for a in html.unescape(m.get("altNames") or "").split(",") if a.strip()],
            "boxes": boxes, **rank}


def b36(n):
    s = ""
    while n:
        n, r = divmod(n, 36)
        s = "0123456789abcdefghijklmnopqrstuvwxyz"[r] + s
    return s


def image_url(m):
    return f"https://i.imgflip.com/{b36(int(m['id']))}.{m['ext']}"


def main():
    os.makedirs(os.path.dirname(CACHE), exist_ok=True)
    cache = json.load(open(CACHE, encoding="utf-8")) if os.path.exists(CACHE) else {}
    found = {}                  # path -> {list: rank}
    for name, pages in LISTS.items():
        n = 0
        for p in range(1, pages + 1):
            q = f"page={p}" + ("" if name == "top-30-days" else f"&sort={name}")
            cards = CARD.findall(get(f"https://imgflip.com/memetemplates?{q}"))
            if not cards:
                break
            for _, path in cards:
                n += 1
                found.setdefault(path, {})[name] = n
            time.sleep(SLEEP)
        print(f"{name}: {n} templates", flush=True)
    print(f"{len(found)} different templates", flush=True)
    bad = 0
    for i, (path, rank) in enumerate(found.items()):
        if path in cache:
            cache[path]["rank"] = rank
            continue
        try:
            memes = page_memes(get("https://imgflip.com/memegenerator/" + path))
            num = path.split("/")[0]
            hit = [m for m in memes if (num.isdigit() and str(m["id"]) == num) or m["url_name"] == path.split("/")[-1]]
            if not hit:
                raise ValueError("template not on its own page")
            cache[path] = keep(hit[0], {"rank": rank})
        except Exception as e:
            bad += 1
            print("  missed", path, e, flush=True)
        if i % 50 == 0:
            json.dump(cache, open(CACHE, "w", encoding="utf-8"))
            print(f"  {i}/{len(found)}", flush=True)
        time.sleep(SLEEP)
    json.dump(cache, open(CACHE, "w", encoding="utf-8"))
    print(f"done: {len(cache)} cached, {bad} missed")


if __name__ == "__main__":
    main()
