"""
Builds src/assets/fonts/RadicandBraille.woff2: the 256 braille cells
(U+2800–U+28FF) drawn as round dots on one fixed grid, so Nemeth braille in
the Equation source reads the same on every platform instead of in whatever
small-dotted face the system falls back to.

    python3 scripts/braille-font.py     (needs `pip install fonttools brotli`)

Every glyph is generated here; the font holds no third-party outlines.
"""
import os

from fontTools.fontBuilder import FontBuilder
from fontTools.pens.ttGlyphPen import TTGlyphPen

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(ROOT, 'src/assets/fonts/RadicandBraille.woff2')

UPM = 1000
ADVANCE = 620
RADIUS = 92
COLUMNS = (190, 430)
# Dots 1–3 run down the left column, 4–6 down the right, 7 and 8 below.
ROWS = (700, 460, 220, -20)
DOTS = [
    (COLUMNS[0], ROWS[0]), (COLUMNS[0], ROWS[1]), (COLUMNS[0], ROWS[2]),
    (COLUMNS[1], ROWS[0]), (COLUMNS[1], ROWS[1]), (COLUMNS[1], ROWS[2]),
    (COLUMNS[0], ROWS[3]), (COLUMNS[1], ROWS[3]),
]
# A circle from four cubic-approximating quadratic arcs (TrueType outlines).
K = 0.4142


def dot(pen, cx, cy, r):
    k = r * K
    pen.moveTo((cx + r, cy))
    pen.qCurveTo((cx + r, cy + k), (cx + k, cy + r), (cx, cy + r))
    pen.qCurveTo((cx - k, cy + r), (cx - r, cy + k), (cx - r, cy))
    pen.qCurveTo((cx - r, cy - k), (cx - k, cy - r), (cx, cy - r))
    pen.qCurveTo((cx + k, cy - r), (cx + r, cy - k), (cx + r, cy))
    pen.closePath()


names = ['.notdef']
glyphs = {'.notdef': TTGlyphPen(None).glyph()}
cmap = {}
for code in range(0x2800, 0x2900):
    name = f'uni{code:04X}'
    pen = TTGlyphPen(None)
    bits = code - 0x2800
    for index, (x, y) in enumerate(DOTS):
        if bits & (1 << index):
            dot(pen, x, y, RADIUS)
    names.append(name)
    glyphs[name] = pen.glyph()
    cmap[code] = name

fb = FontBuilder(UPM, isTTF=True)
fb.setupGlyphOrder(names)
fb.setupCharacterMap(cmap)
fb.setupGlyf(glyphs)
fb.setupHorizontalMetrics({name: (ADVANCE if name != '.notdef' else 500, 0) for name in names})
fb.setupHorizontalHeader(ascent=850, descent=-150)
fb.setupNameTable({'familyName': 'Radicand Braille', 'styleName': 'Regular'})
fb.setupOS2(sTypoAscender=850, sTypoDescender=-150, usWinAscent=850, usWinDescent=150)
fb.setupPost()
fb.font.flavor = 'woff2'
fb.save(OUT)
print(f'wrote {os.path.relpath(OUT, ROOT)} ({os.path.getsize(OUT)} bytes)')
