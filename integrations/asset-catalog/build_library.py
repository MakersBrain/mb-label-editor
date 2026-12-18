"""Assemble the offline, cross-provider font index and specimen browser."""

import argparse
import csv
import hashlib
import io
import json
import re
import tarfile
from collections import defaultdict
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import urlopen

from fontTools.ttLib import TTFont

from build_font_catalog import (
    ALIASES,
    HERE,
    catalog,
    printmaster,
    save,
    specimen,
    write_gallery,
)

GOOGLE_TAGS = "https://raw.githubusercontent.com/google/fonts/f8656d9819bfc7754f09a597410c58825a5efcfc/tags/all/families.csv"
TAGS_DIGEST = "fa37193a6f20c10fe42037f0b112ed71bcc8ae920a945a7bed9d4b4897f94e42"
PROVIDERS = {
    "google": "Google Fonts",
    "printmaster": "PrintMaster",
    "nerd": "Nerd Fonts",
    "editor": "Editor bundle",
    "cli": "CLI bundles",
}
SEARCH = {
    **ALIASES,
    "guidelines": ["ruled", "lined"],
    "programming": ["code", "coding", "terminal", "developer"],
    "dotted": ["dots"],
    "symbols": ["pictograms", "icons"],
    "placeholder": ["mockup", "redacted"],
}


def load_csv(filename):
    with (HERE / filename).open(encoding="utf-8", newline="") as stream:
        return list(csv.DictReader(stream))


def cached(path, url, expected, download, member=None):
    if not path.exists() and download:
        with urlopen(url, timeout=90) as response:
            if member:
                with tarfile.open(fileobj=response, mode="r|xz") as archive:
                    for item in archive:
                        if item.isfile() and item.name == member:
                            contents = archive.extractfile(item).read()
                            break
                    else:
                        raise ValueError(f"{member} missing from {url}")
            else:
                contents = response.read()
        if hashlib.sha256(contents).hexdigest() != expected:
            raise ValueError(f"Unexpected download for {url}")
        path.write_bytes(contents)
    with path.open("rb") as stream:
        if hashlib.file_digest(stream, "sha256").hexdigest() != expected:
            raise ValueError(f"Source has changed since review: {path}")
    return path


def family_id(provider, name):
    """Match the IDs used by the MakersBrain asset catalog for hosted families."""
    slug = re.sub(r"[^a-z0-9]+", "-", name.casefold()).strip("-")
    slug = slug or hashlib.sha256(name.encode()).hexdigest()[:12]
    suffix = hashlib.sha256(f"{provider}\0{name}".encode()).hexdigest()[:12]
    return f"{provider}_{slug[:48]}_{suffix}"


def sources(args):
    args.cache.mkdir(exist_ok=True, parents=True)
    tag_file = cached(
        args.cache / "families.csv", GOOGLE_TAGS, TAGS_DIGEST, args.download
    )
    tags = defaultdict(list)
    with tag_file.open(encoding="utf-8", newline="") as stream:
        for name, axes, tag, score in csv.reader(stream):
            tags[name].append({"axes": axes, "path": tag, "score": float(score)})
    rows = load_csv("font-sources.csv")

    def verify(row):
        key, url = row["sha256"], row["url"]
        if not re.fullmatch("[a-f0-9]{64}", key):
            raise ValueError("Invalid source key")
        if url:
            member = row["path"] if url.endswith(".tar.xz") else None
            return cached(args.cache / key, url, key, args.download, member)
        path = Path(row["path"]).resolve()
        # A local bundle can be supplied from the same content-addressed cache.
        return cached(path if path.exists() else args.cache / key, "", key, False)

    with ThreadPoolExecutor(max_workers=6) as pool:
        paths = list(pool.map(verify, rows))
    original, files, images, _ = printmaster(args.source)
    links = defaultdict(list)
    samples = {}
    seen = set()
    for row in original:
        links[row["sha256"]].append(
            {
                "name": row["name"],
                "provider": "printmaster",
                "ids": row["asset_ids"],
            }
        )
    for source, path in zip(rows, paths, strict=True):
        key = source.pop("sha256")
        name, provider = source["name"], source["provider"]
        files.setdefault(key, path)
        samples.setdefault(key, source.pop("sample"))
        source["subsets"] = list(filter(None, source["subsets"].split("|")))
        identity = (
            family_id(provider, name)
            if provider in ("google", "nerd")
            else source["path"]
        )
        if identity in seen or provider not in PROVIDERS:
            raise ValueError(f"Bad source record for {name}")
        seen.add(identity)
        source["ids"] = [identity]
        if provider == "google":
            source["google_tags"] = tags.pop(name, [])
        if provider == "nerd":
            source["tags"] = [
                "nerd font",
                "patched font",
                "icons",
                "developer",
                "monospace",
            ]
        links[key].append(source)
    if tags:
        raise ValueError(f"Unmatched Google families: {list(tags)}")
    return original, files, images, links, samples


def review_index(original, files):
    reviews = {row["sha256"]: row for row in original}
    for row in load_csv("font-reviews.csv"):
        key = row["sha256"]
        if key in reviews:
            raise ValueError(f"Duplicate review for {key}")
        row["traits"] = row["traits"].split("|")
        row["uses"] = row["uses"].split("|")
        tags = [row["style"], *row["traits"], *row["uses"]]
        if not all(tags) or len(tags) != len(set(tags)):
            raise ValueError(f"Invalid review for {key}")
        reviews[key] = row
    if reviews.keys() != files.keys():
        raise ValueError(f"Missing or orphan reviews: {reviews.keys() ^ files.keys()}")
    return reviews


def font_metadata(path):
    with TTFont(path, lazy=True) as font:
        return {
            "weight": font["OS/2"].usWeightClass,
            "italic": bool(font["head"].macStyle & 2),
        }


def render(path, row, sample):
    if sample == "":
        return None
    if row["name"] in ("Kumar One", "Kumar One Outline"):
        # FreeType times out on the hinting programs. Render the original outlines.
        with TTFont(path) as font:
            font["glyf"].removeHinting()
            for name in ("prep", "fpgm", "cvt "):
                if name in font:
                    del font[name]
            temp = io.BytesIO()
            font.save(temp)
            temp.seek(0)
            return specimen(temp, row, sample)
    return specimen(path, row, sample)


def build(args):
    if args.out.resolve().is_relative_to(args.source.resolve()):
        raise ValueError("Keep the results outside the original export.")
    original, files, images, links, samples = sources(args)
    if args.paths:
        print(json.dumps({key: str(path.resolve()) for key, path in files.items()}))
        return
    reviews = review_index(original, files)
    measurements = json.loads(args.measurements.read_text())
    if measurements["records"].keys() != files.keys():
        raise ValueError("Run browser measurement on the current source files")
    rows = sorted(reviews.values(), key=lambda row: row["name"].casefold())
    for row in rows:
        digest = row["sha256"]
        row["sources"] = links[digest]
        row["asset_ids"] = [i for source in row["sources"] for i in source["ids"]]
        row["tags"] = [row["style"], *row["traits"], *row["uses"]]
        row["aliases"] = [alias for tag in row["tags"] for alias in SEARCH.get(tag, [])]
        row["origin"] = "reviewed" if samples.get(digest) != "" else "metadata"
        if "weight" not in row:
            row.update(font_metadata(files[digest]))
        row["chromium"] = measurements["records"][digest]["chromium"]

    data = catalog(rows, images, SEARCH)
    data.update(
        providers=PROVIDERS,
        google_tag_source=GOOGLE_TAGS,
        chromium=measurements["version"],
    )
    args.out.mkdir(exist_ok=True, parents=True)
    save(args.out / "fonts.json", data)
    for row in rows:
        key = row["sha256"]
        row["vector"] = measurements["records"][key].get("vector")
        row["preview"] = render(files[key], row, samples.get(key))
    write_gallery(args.out, data)
    print(
        f"{len(rows)} distinct fonts, {sum(len(row['asset_ids']) for row in rows)} source entries"
    )
    print({k: len(v) for k, v in data["vocabulary"].items()})


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path, help="PrintMaster remote-assets directory")
    parser.add_argument("--out", type=Path, default=Path("dist/concepts/font-catalog"))
    parser.add_argument(
        "--cache", type=Path, default=Path.home() / ".cache/mbprint/font-review"
    )
    parser.add_argument(
        "--download", action="store_true", help="Fetch missing public files"
    )
    mode = parser.add_mutually_exclusive_group(required=True)
    mode.add_argument(
        "--paths",
        action="store_true",
        help="Print a private manifest for measure-fonts.mjs",
    )
    mode.add_argument(
        "--measurements", type=Path, help="Local JSON from measure-fonts.mjs"
    )
    build(parser.parse_args())
