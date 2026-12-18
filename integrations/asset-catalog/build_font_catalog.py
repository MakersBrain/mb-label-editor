"""Build the private specimen browser and a PrintMaster metadata overlay from the reviewed CSV."""

import argparse
import base64
import csv
import hashlib
import io
import json
from collections import Counter
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HERE = Path(__file__).resolve().parent
ALIASES = {
    "birthday": ["birthdays", "bday"],
    "business": ["corporate"],
    "christmas": ["xmas", "noel", "holiday"],
    "handwriting": ["handwritten"],
    "kids": ["children"],
    "monospace": ["mono", "monospaced"],
    "script": ["cursive"],
    "sign": ["signage", "signs"],
    "wedding": ["bridal"],
}
# Image payloads previously returned as fonts by the remote-assets manifest.
IMAGES = {
    "pm_58f21be77672501990806638": "Audiowide",
    "pm_3476f4003d76d7394dd271f5": "Berkshire Swash",
    "pm_53125ff24b04b339dbae8a50": "Aladin",
    "pm_75bc91948269fe0deb602444": "Homework",
    "pm_1ee6c2a264b482574c4cf822": "telegraphem",
}


def save(path, data):
    path.write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
    )


def read_review():
    with (HERE / "printmaster-font-tags.csv").open(
        encoding="utf-8", newline=""
    ) as stream:
        rows = list(csv.DictReader(stream))
    seen = set()
    for row in rows:
        digest = row["sha256"]
        if digest in seen or row["chromium"] not in {"loaded", "rejected"}:
            raise ValueError(f"Duplicate hash or unknown test result for {digest}")
        seen.add(digest)
        for key in ("traits", "uses", "asset_ids"):
            items = row[key].split("|")
            if not all(items) or len(items) != len(set(items)):
                raise ValueError(f"Invalid {key} for {digest}")
            row[key] = items
        row["weight"] = int(row["weight"])
        row["italic"] = bool(int(row["italic"]))
        tags = [row["style"], *row["traits"], *row["uses"]]
        if not row["style"] or len(set(tags)) != len(tags):
            raise ValueError(f"Check tags for {digest}")
        row["tags"] = tags
        row["aliases"] = [alias for tag in tags for alias in ALIASES.get(tag, [])]
    return rows


def specimen(font_path, row, text=None):
    if text is None:
        text = "Aa Label Joy"
        if row["digit_outlines"] == "complete":
            text += " 123"
        if "music notation" in row["tags"]:
            text = "Aa Label 123  \U0001d11e \U0001d160"
        if "khitan small script" in row["tags"]:
            text = "Aa Label 123  \U00018b00\U00018b01\U00018b02"
    face = ImageFont.truetype(font_path, 90)
    left, top, right, bottom = face.getbbox(text)
    scale = min(1, 684 / max(1, right - left), 134 / max(1, bottom - top))
    if scale < 1:
        face = face.font_variant(size=max(1, int(90 * scale)))
    left, top, right, bottom = face.getbbox(text)
    image = Image.new("L", (720, 164), 255)
    draw = ImageDraw.Draw(image)
    draw.text(
        ((720 - left - right) // 2, (164 - top - bottom) // 2), text, fill=18, font=face
    )
    if image.getextrema()[0] > 170:
        raise ValueError(f"Blank specimen for {row['name']}")
    target = io.BytesIO()
    image.save(target, format="PNG", optimize=True)
    return base64.b64encode(target.getvalue()).decode("ascii")


def classify(row, item):
    return {
        "url": item["url"],
        "path": item["path"],
        "kinds": item["kinds"],
        "itemIds": item.get("itemIds", []),
        "groupIds": item.get("groupIds", []),
        "classification": {
            "title": row["name"],
            "description": f"{row['style'].capitalize()} lettering with {', '.join(row['traits'])} traits.",
            "style": row["style"],
            "tags": row["tags"],
            "aliases": row["aliases"],
            "objects": [],
            "visible_text": "",
            "confidence": None,
        },
    }


def printmaster(source):
    rows = read_review()
    source = source.resolve()
    manifest = json.loads((source / "manifest.json").read_text(encoding="utf-8"))
    by_id = {}
    for row in rows:
        for key in row["asset_ids"]:
            if key in by_id:
                raise ValueError(f"Duplicate catalog ID {key}")
            by_id[key] = row
    paths, images, additions, seen = {}, [], [], set()
    for item in manifest:
        if "fonts/file" not in item.get("kinds", []):
            continue
        path = (source / item["path"]).resolve()
        if not path.is_relative_to(source):
            raise ValueError("File outside the PrintMaster export")
        key = (
            "pm_"
            + hashlib.sha256(("printmaster\0" + item["path"]).encode()).hexdigest()[:24]
        )
        if key in seen:
            raise ValueError(f"Duplicate manifest ID {key}")
        seen.add(key)
        with path.open("rb") as stream:
            signature = stream.read(8)
            stream.seek(0)
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        if signature == b"\x89PNG\r\n\x1a\n":
            images.append(
                {
                    "asset_id": key,
                    "name": IMAGES.get(key, path.stem),
                    "reason": "PNG image",
                }
            )
            continue
        if key not in by_id or digest != by_id[key]["sha256"]:
            raise ValueError(f"New or changed font requires review: {key}")
        row = by_id[key]
        paths[digest] = path
        if row["chromium"] == "loaded":
            additions.append(classify(row, item))
    if seen != set(by_id) | set(IMAGES) or len(paths) != len(rows):
        raise ValueError("The export differs from the reviewed collection.")
    if len(set(item["url"] for item in additions)) != len(additions):
        raise ValueError("Duplicate source URLs")
    return rows, paths, images, additions


def catalog(rows, images, aliases=ALIASES):
    vocab = {
        key: Counter(t for r in rows for t in (r[key] if key != "style" else [r[key]]))
        for key in ("style", "traits", "uses")
    }
    return {"fonts": rows, "excluded": images, "vocabulary": vocab, "aliases": aliases}


def build(source, output):
    if output.resolve().is_relative_to(source.resolve()):
        raise ValueError("Keep the results outside the original export.")
    rows, paths, images, additions = printmaster(source)
    output.mkdir(exist_ok=True, parents=True)
    data = catalog(rows, images)
    save(output / "fonts.json", data)
    save(
        output / "printmaster-font-classifications.json", {"classifications": additions}
    )
    for row in rows:
        row["preview"] = specimen(paths[row["sha256"]], row)
    write_gallery(output, data)
    print(
        f"{len(rows)} distinct fonts, {len(additions)} compatible asset records, {len(images)} images"
    )


def write_gallery(output, data):
    template = (HERE / "specimens.html").read_text(encoding="utf-8")
    template = template.replace(
        "/* font-search */", (HERE / "font-search.js").read_text(encoding="utf-8")
    )
    template = template.replace(
        "/* gallery */", (HERE / "gallery.js").read_text(encoding="utf-8")
    )
    if "providers" in data:
        template = template.replace("PrintMaster fonts", "Font library")
        for script in ("font-similarity", "font-import"):
            template = template.replace(
                f"/* {script} */", (HERE / f"{script}.js").read_text(encoding="utf-8")
            )
    marker = "/* FONT_DATA */ null"
    if template.count(marker) != 1:
        raise ValueError("Missing or repeated specimen data marker")
    payload = json.dumps(data, ensure_ascii=False, separators=(",", ":")).replace(
        "<", "\\u003c"
    )
    (output / "index.html").write_text(
        template.replace(marker, payload), encoding="utf-8"
    )


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="PrintMaster remote-assets directory")
    parser.add_argument(
        "--out", type=Path, default=Path("dist/concepts/printmaster-fonts")
    )
    args = parser.parse_args()
    build(args.source, args.out)
