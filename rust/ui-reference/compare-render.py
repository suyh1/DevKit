"""Compare two captures of the same viewport at the same device pixel ratio."""

import argparse
import json
from pathlib import Path
from PIL import Image, ImageChops


def compare(reference, candidate, difference):
    with Image.open(reference) as original, Image.open(candidate) as rendered:
        if original.size != rendered.size:
            raise ValueError(f"Viewport sizes differ: {original.size} and {rendered.size}")
        a, b = original.convert("RGB"), rendered.convert("RGB")
    delta = ImageChops.difference(a, b)
    red, green, blue = delta.split()
    maximum = ImageChops.lighter(red, ImageChops.lighter(green, blue))
    histogram = maximum.histogram()
    count = sum(histogram)
    changed = count - histogram[0]
    if difference:
        # White reveals matching pixels. Red intensity is the largest absolute
        # per-channel difference, amplified for spotting one-pixel misalignments.
        light = maximum.point(lambda d: 255 - min(255, d * 4))
        Image.merge("RGB", (Image.new("L", a.size, 255), light, light)).save(difference)
    return {
        "width": a.width, "height": a.height, "pixels": count,
        "changed_pixels": changed, "changed_percent": round(changed * 100 / count, 4),
        "max_channel_difference": maximum.getextrema()[1], "changed_bounds": maximum.getbbox(),
        "exact": changed == 0,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("reference", type=Path)
    parser.add_argument("candidate", type=Path)
    parser.add_argument("--difference", type=Path)
    parser.add_argument("--report", type=Path)
    args = parser.parse_args()
    report = compare(args.reference, args.candidate, args.difference)
    text = json.dumps(report, ensure_ascii=False, indent=2)
    if args.report:
        args.report.write_text(text + "\n", encoding="utf-8")
    print(text)
    raise SystemExit(0 if report["exact"] else 1)
