# Meme library

`memes/manifest.json` + `memes/img/`: 989 templates, each listed once. Opening one
drops its caption boxes onto the canvas as normal text layers.

## A manifest entry
```json
{ "name": "Drake Hotline Bling", "file": "drake.jpg", "aliases": ["drakeposting"],
  "boxes": [ { "x": 0.51, "y": 0.01, "w": 0.48, "h": 0.48,
               "font": "arial", "color": "#000000", "outline": "", "caps": false } ] }
```
- `aliases`: other names people search for.
- `boxes`: where captions go. `x y w h` are fractions of the picture. Anything left
  out means classic meme text:

| Key | Default | |
|---|---|---|
| `font` | `impact` | also `arial`, `comic sans ms`, ... (`FONTS` in `engine/meme-boxes.js`) |
| `color` | `#ffffff` | |
| `outline` | `#000000` | `""` for none |
| `caps` | `true` | |
| `align` / `valign` | `center` / `middle` | |
| `rot` | `0` | degrees clockwise |

`engine/meme-boxes.js` turns boxes into text layers. A box still showing its
placeholder ("Top text", "Text 2") is left out of Export and Copy. Text shrinks to fit
its box and is capped (`maxFont`) so a short caption doesn't fill a whole panel.

## Adding templates
- **In the app:** Meme library, then **Latest from imgflip**, adds this month's popular
  templates that aren't in the library yet, boxes included, to *your* library.
- **In the bundled library:**
  ```
  python tools/imgflip.py          # refresh the catalogue (slow, polite)
  python tools/build-library.py    # add what's new (--dry-run to preview)
  ```
  It skips known names, look-alike pictures, anything imgflip marks unsafe for work,
  and ids in `memes/skip.json` (already used, merged or turned down).

## Where the boxes came from (2026-12-16)
imgflip's own box data where it has some, then memegen's, then blank areas found in
the picture, then classic top/bottom. All were looked over on contact sheets. To fix
one, edit its `boxes` in the manifest; the build script never touches existing entries.
