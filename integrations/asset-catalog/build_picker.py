"""Build the Single Inspector's local font picker from a verified font catalog.

The generated faces directory contains private font data. Do not publish it.
"""

import argparse
import base64
import csv
import hashlib
import json
from pathlib import Path

from fontTools.ttLib import TTFont

HERE = Path(__file__).resolve().parent


def write_font(path, digest, target):
    content = path.read_bytes()
    if hashlib.sha256(content).hexdigest() != digest:
        raise ValueError(f"Unverified font {path}")
    if target.exists():
        return
    with TTFont(path, lazy=True) as font:
        weight = str(font["OS/2"].usWeightClass)
        if "fvar" in font:
            for axis in font["fvar"].axes:
                if axis.axisTag == "wght":
                    weight = f"{axis.minValue:g} {axis.maxValue:g}"
    mime = {
        b"OTTO": "otf",
        b"wOFF": "woff",
        b"wOF2": "woff2",
    }.get(content[:4], "ttf")
    encoded = base64.b64encode(content)
    declaration = f"@font-face{{font-family:MB{digest};font-weight:{weight};src:url(data:font/{mime};base64,"
    temp = target.with_suffix(".part")
    temp.write_bytes(declaration.encode() + encoded + b")}\n")
    temp.replace(target)


def build(directory, paths):
    data = json.loads((directory / "fonts.json").read_text())
    with (HERE / "font-sources.csv").open(newline="", encoding="utf-8") as stream:
        samples = {row["sha256"]: row["sample"] for row in csv.DictReader(stream)}
    if set(paths) != {row["sha256"] for row in data["fonts"]}:
        raise ValueError("Rebuild the library with the current path manifest.")
    faces = directory / "faces"
    faces.mkdir(exist_ok=True, mode=0o700)
    entries = []
    for row in data["fonts"]:
        if row["chromium"] != "loaded":
            continue
        key = row["sha256"]
        write_font(Path(paths[key]), key, faces / f"{key}.css")
        sources = sorted(row["sources"], key=lambda src: src["provider"] != "google")
        terms = [*row["tags"], *row["aliases"]]
        for src in sources:
            terms.extend(src.get("subsets", []))
            terms.extend(src.get("tags", []))
        if row["weight"] >= 700:
            terms.append("bold")
        if row["italic"]:
            terms.append("italic")
        entries.append(
            {
                "sha": key,
                "names": list(dict.fromkeys(src["name"] for src in sources)),
                "providers": [src["provider"] for src in sources],
                "style": row["style"].capitalize(),
                "tags": list(dict.fromkeys(terms)),
                "sample": samples.get(key, "Aa Label Joy 123"),
            }
        )
    payload = {
        "entries": entries,
        "providers": data["providers"],
        "vocabulary": data["vocabulary"],
        "aliases": data["aliases"],
    }
    js = (
        (HERE / "font-search.js").read_text()
        + "\n"
        + (HERE / "font-picker.js").read_text()
    )
    (directory / "picker.js").write_text(
        js.replace(
            "/* PICKER_DATA */ null",
            json.dumps(payload, ensure_ascii=False, separators=(",", ":")),
        )
    )
    print(f"{len(entries)} usable faces prepared for Single Inspector")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "paths",
        type=Path,
        help="Private SHA-256 to path mapping from build_library.py --paths",
    )
    parser.add_argument(
        "--directory", type=Path, default=Path("dist/concepts/font-catalog")
    )
    args = parser.parse_args()
    build(args.directory, json.loads(args.paths.read_text()))
