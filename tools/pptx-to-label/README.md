# PowerPoint to label

Converts each slide of a PowerPoint file (as Canva exports them) into a MakersBrain label, then
checks the result with the editor and the printer SDK. A development tool; it is not shipped.

What it carries: text boxes with their styled runs (face, size, colour, italic, underline, letter
spacing), embedded fonts, images with crops and flips, lines, rectangles, ellipses and custom
shapes. What it cannot carry is printed for each file (image clip shapes, automatic numbering,
flipped text boxes).

Run every step from the repository root, inside the dev shell:

```sh
# 1. Slides to editor models (<stem>.model.json, or <stem> - page N.model.json); needs Pillow.
python3 -P tools/pptx-to-label/pptx_to_label.py input.pptx out/

# 2. Save each model as .mbs.json with the editor's serializer, round-trip it, write an SVG preview.
npx tsx tools/pptx-to-label/save.mts out/

# 3. Validate and render every saved label with the printer SDK.
node tools/pptx-to-label/sdk-check.cjs out/*.mbs.json
```

`python3 -P` keeps the script's folder off the import path while still seeing the dev shell's
Pillow, which `-I` would hide.
