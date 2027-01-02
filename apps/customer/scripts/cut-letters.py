"""Cuts each of our letter files in two: `<name>-first.woff2` with the signs nearly every page is written in, which a page asks for at once, and
`<name>-rest.woff2` with all the others, which a browser fetches by itself the first time a page shows one of them (its `unicode-range` names them).

Inter draws its letters finer from 14 pixels on. The first file holds that for figures alone, and `inter-large.woff2` for every first sign: words larger
than 14 pixels are written in `Inter Large`.

The whole files stay beside them: this cuts from those, and the pages of our services copy `glass.woff2`. After a change to a whole file or to FIRST run

    python3 -m venv /tmp/letters && /tmp/letters/bin/pip install fonttools==4.69.1 brotli
    cd apps/customer && /tmp/letters/bin/python scripts/cut-letters.py

and put the ranges it prints where the files are named. `base/fonts.test.ts` says where one is missing.
"""

import io
import os

from fontTools import subset
from fontTools.ttLib import TTFont
from fontTools.varLib import hvar, instancer

# English and Spanish, and the signs our figures and sentences use.
FIRST = set(range(0x20, 0x7F)) | set(map(ord, "\u00a0£¥§©°±·×÷–—‘’“”•…′″€™↑↓−₿½áéíóúüñÁÉÍÓÚÑ¿¡"))
# What a total is written in. Only a total is wider than the rest (`font-stretch: 104%`), and in Inter only a figure is larger than 14 pixels without
# being written in `Inter Large`. So only these keep that change in the first file.
TOTAL = set(map(ord, "0123456789$£¥€₿.,:%+-−–—•…·/()~<> \u00a0"))
# `font-variant-numeric` and what a browser switches on by itself. No page writes fractions, and none asks for uneven figures.
FEATURES = ["kern", "mark", "mkmk", "calt", "ccmp", "locl", "tnum", "liga"]
# Nothing is written lighter than 400, and a <b> inside a heavy line goes up to 900.
WEIGHTS = (400, 900)


def reopened(font):
    """Written and read again: an instance can't be cut from a font whose tables still wait to be built."""
    font.flavor = None
    held = io.BytesIO()
    font.save(held)
    held.seek(0)
    return TTFont(held)


def holding(path, signs):
    font = TTFont(path)
    options = subset.Options()
    options.layout_features = FEATURES
    options.name_IDs = ["*"]
    options.notdef_outline = True
    options.hinting = True
    cutter = subset.Subsetter(options)
    cutter.populate(unicodes=signs)
    cutter.subset(font)
    font = reopened(font)
    return instancer.instantiateVariableFont(font, {"wght": WEIGHTS})


def totals_only(font, tag):
    """Takes this axis from every letter that no total is written in."""
    names = font.getBestCmap()
    wide = {".notdef"} | {names[sign] for sign in TOTAL if sign in names}
    # A figure of one width, and a sign that stands higher between two figures, is another form of it.
    for lookup in font["GSUB"].table.LookupList.Lookup:
        for one in lookup.SubTable:
            changed = getattr(getattr(one, "ExtSubTable", one), "mapping", {})
            wide |= {to for of, to in changed.items() if of in wide and isinstance(to, str)}
            for first, all_of in getattr(getattr(one, "ExtSubTable", one), "ligatures", {}).items():
                wide |= {joined.LigGlyph for joined in all_of if {first, *joined.Component} <= wide}
    # A sign may be drawn with another one, as a comma with an apostrophe.
    for name in tuple(wide):
        drawn = font["glyf"][name]
        wide |= {part.glyphName for part in drawn.components} if drawn.isComposite() else set()
    for name, changes in font["gvar"].variations.items():
        if name not in wide:
            changes[:] = [one for one in changes if not one.axes.get(tag, (0, 0, 0))[1]]
    del font["HVAR"]
    hvar.add_HVAR(font)


def same_spaces(font, tag):
    """Takes it from the space between two letters too."""
    spaces = font["GDEF"].table
    store = spaces.VarStore
    axis = [one.axisTag for one in font["fvar"].axes].index(tag)
    gone = {i for i, region in enumerate(store.VarRegionList.Region) if region.VarRegionAxis[axis].PeakCoord}
    for data in store.VarData:
        for row in data.Item:
            for i, region in enumerate(data.VarRegionIndex):
                if region in gone:
                    row[i] = 0
    moved = store.optimize(use_NO_VARIATION_INDEX=True)
    spaces.remap_device_varidxes(moved)
    font["GPOS"].table.remap_device_varidxes(moved)


def ranges(signs):
    runs = []
    for sign in sorted(signs):
        if runs and sign == runs[-1][1] + 1:
            runs[-1][1] = sign
        else:
            runs.append([sign, sign])
    return ", ".join(f"U+{a:X}" if a == b else f"U+{a:X}-{b:X}" for a, b in runs)


def saved(font, to):
    font.flavor = "woff2"
    font.save(to)
    print(f"{to}: {os.path.getsize(to)} bytes")


for path in ("src/next/ui/glass/glass.woff2", "src/next/base/fonts/inter.woff2", "src/next/base/fonts/geist.woff2"):
    held = set(TTFont(path).getBestCmap())
    for part, signs in (("first", held & FIRST), ("rest", held - FIRST)):
        font = holding(path, signs)
        axes = {one.axisTag for one in font["fvar"].axes} if part == "first" else ()
        if "wdth" in axes:
            totals_only(font, "wdth")
            same_spaces(font, "wdth")
        if "opsz" in axes:
            saved(font, path.replace(".woff2", "-large.woff2"))
            font = holding(path, signs)
            totals_only(font, "opsz")
        saved(font, path.replace(".woff2", f"-{part}.woff2"))
        print(f"  unicode-range: {ranges(signs)};")
