# pictures.py <dir with a/ b/> <out>: how much each pair of pictures differs, and the most different ones side by side.
import json, sys
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw
root, out = Path(sys.argv[1]), Path(sys.argv[2])
rows = []
for p in json.loads((out / 'pairs.json').read_text()):
    a, b = root / 'a' / 'shots' / p['a'], root / 'b' / 'shots' / p['b']
    if not a.exists() or not b.exists():
        rows.append({**p, 'part': None}); continue
    A, B = Image.open(a).convert('RGB'), Image.open(b).convert('RGB')
    w, h = max(A.width, B.width), max(A.height, B.height)
    ca, cb = Image.new('RGB', (w, h)), Image.new('RGB', (w, h))
    ca.paste(A, (0, 0)); cb.paste(B, (0, 0))
    small = (max(1, w // 12), max(1, h // 12))
    d = ImageChops.difference(ca.resize(small, Image.BOX), cb.resize(small, Image.BOX)).convert('L')
    n = sum(1 for v in d.getdata() if v > 14)
    rows.append({**p, 'part': round(100 * n / (small[0] * small[1]), 2), 'heights': [A.height, B.height]})
rows.sort(key=lambda r: -(r['part'] if r['part'] is not None else 1e9))
(out / 'pictures.json').write_text(json.dumps(rows, indent=1))
(out / 'side-by-side').mkdir(exist_ok=True)
for i, r in enumerate(rows[:60]):
    if not r['part']: continue
    A, B = Image.open(root / 'a' / 'shots' / r['a']).convert('RGB'), Image.open(root / 'b' / 'shots' / r['b']).convert('RGB')
    h = min(2200, max(A.height, B.height))
    s = Image.new('RGB', (A.width + B.width + 20, h + 30), (90, 20, 90))
    s.paste(A.crop((0, 0, A.width, h)), (0, 30)); s.paste(B.crop((0, 0, B.width, h)), (A.width + 20, 30))
    ImageDraw.Draw(s).text((8, 8), f"{r['where']}  {r['part']}% differs   left: without the cut, right: with it", fill=(255, 255, 255))
    s.thumbnail((1700, 1700)); s.save(out / 'side-by-side' / f"{i:02d}-{r['b']}", quality=70)
print('\n'.join(f"{r['part']}% {r['where']} {r.get('heights')}" for r in rows[:40]))
