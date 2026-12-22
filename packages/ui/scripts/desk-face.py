"""Make the desk's face, src/lit/fonts/desk-inter.woff2: Inter 4.1 with tabular figures and ss03 always on.

A canvas cannot switch a font's features on, so the desk's charts could not draw the figures its page draws. This cut runs
Inter's own 'tnum' and 'ss03' lookups as part of 'ccmp', which every browser applies on the page and on a canvas alike and
which letter spacing never turns off. Both axes stay (weight, optical size), so one file serves every size and weight.

It carries Latin, punctuation, currency, arrows and marks. A letter outside them falls to the next family in the stack.

Source (SIL OFL 1.1; licence text in THIRD-PARTY.md):
  Inter 4.1, https://github.com/rsms/inter/releases/tag/v4.1, Inter-4.1.zip, web/InterVariable.woff2

Run (needs fonttools and brotli):
  python3 packages/ui/scripts/desk-face.py <InterVariable.woff2>
"""

import hashlib
import os
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

SOURCE = "693b77d4f32ee9b8bfc995589b5fad5e99adf2832738661f5402f9978429a8e3"
ALWAYS_ON = ("tnum", "ss03")
CARRIER = "ccmp"
KEPT = ["calt", "case", "ccmp", "kern", "liga", "locl", "mark", "mkmk", "tnum"]
CODES = [
    *range(0x20, 0x180),
    0x192,
    *range(0x2C6, 0x2DE),
    *range(0x300, 0x330),
    *range(0x2000, 0x2070),
    *range(0x2070, 0x20A0),
    *range(0x20A0, 0x20D0),
    0x2116,
    0x2122,
    *range(0x2190, 0x2200),
    *range(0x2200, 0x2270),
    0x2318,
    0x2325,
    0x21E7,
    *range(0x25A0, 0x2600),
    *range(0x2713, 0x2719),
]

OUT = os.path.join(os.path.dirname(__file__), "..", "src", "lit", "fonts", "desk-inter.woff2")


def freeze(gsub):
    records = gsub.FeatureList.FeatureRecord
    always = sorted({n for r in records if r.FeatureTag in ALWAYS_ON for n in r.Feature.LookupListIndex})
    carriers = {i for i, r in enumerate(records) if r.FeatureTag == CARRIER}
    for i in carriers:
        feature = records[i].Feature
        feature.LookupListIndex = sorted({*feature.LookupListIndex, *always})
        feature.LookupCount = len(feature.LookupListIndex)
    for script in gsub.ScriptList.ScriptRecord:
        table = script.Script
        for system in [table.DefaultLangSys, *(r.LangSys for r in table.LangSysRecord)]:
            if system is not None and not carriers.intersection(system.FeatureIndex):
                sys.exit(f"{script.ScriptTag}: a language without {CARRIER} would lose the tabular figures")


def main():
    path = sys.argv[1]
    digest = hashlib.sha256(open(path, "rb").read()).hexdigest()
    if digest != SOURCE:
        sys.exit(f"{path}: sha256 {digest}, expected {SOURCE}")
    font = TTFont(path)
    freeze(font["GSUB"].table)
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = KEPT
    options.name_IDs = ["*"]
    options.notdef_outline = True
    cut = subset.Subsetter(options)
    cut.populate(unicodes=[c for c in CODES if c in font.getBestCmap()])
    cut.subset(font)
    font.flavor = "woff2"
    font.save(OUT)
    print(f"desk-inter.woff2: {os.path.getsize(OUT)} bytes, {len(font.getBestCmap())} characters, axes {[a.axisTag for a in font['fvar'].axes]}")


main()
