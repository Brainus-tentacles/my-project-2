#!/usr/bin/env python3
"""
Generate native Android and iOS app launcher icons directly from assets/jsi-logo.jpg.

Replaces Capacitor's default blue grid/X launcher icon deterministically without
relying on @capacitor/assets (which can silently skip replacing template icons).

Usage:
  python3 scripts/generate-app-icons.py --platform android [--source assets/jsi-logo.jpg] [--android-res android/app/src/main/res]
  python3 scripts/generate-app-icons.py --platform ios     [--source assets/jsi-logo.jpg] [--ios-appicon ios/App/App/Assets.xcassets/AppIcon.appiconset]
"""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path
from PIL import Image, ImageDraw


ANDROID_LEGACY_SIZES = {
    'mdpi': 48,
    'hdpi': 72,
    'xhdpi': 96,
    'xxhdpi': 144,
    'xxxhdpi': 192,
}

# Android adaptive icon full layer canvas (108dp); OS masks center 72dp circle (66.67%).
ANDROID_ADAPTIVE_SIZES = {
    'mdpi': 108,
    'hdpi': 162,
    'xhdpi': 216,
    'xxhdpi': 324,
    'xxxhdpi': 432,
}

# Slightly above 72/108 (0.6667) so the thick black outer ring meets circular masks cleanly
# with no white halo, while staying fully intact inside squircle/rounded-square masks.
ADAPTIVE_FOREGROUND_RATIO = 0.68

BACKGROUND_HEX = '#FFFFFF'

ADAPTIVE_XML = """<?xml version="1.0" encoding="utf-8"?>
<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">
    <background android:drawable="@color/ic_launcher_background"/>
    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>
</adaptive-icon>
"""

BACKGROUND_COLOR_XML = f"""<?xml version="1.0" encoding="utf-8"?>
<resources>
    <color name="ic_launcher_background">{BACKGROUND_HEX}</color>
</resources>
"""


def make_square_source(src_path: Path) -> Image.Image:
    """Load source image and center-crop/fit onto a white RGBA square."""
    im = Image.open(src_path).convert('RGBA')
    w, h = im.size
    if w == h:
        return im
    side = max(w, h)
    canvas = Image.new('RGBA', (side, side), (255, 255, 255, 255))
    canvas.paste(im, ((side - w) // 2, (side - h) // 2), im)
    return canvas


def render_circle_badge(src: Image.Image, size: int) -> Image.Image:
    """Render the source logo with a crisp 4x supersampled circular alpha mask."""
    resized = src.resize((size, size), Image.LANCZOS)
    ss = 4
    mask = Image.new('L', (size * ss, size * ss), 0)
    draw = ImageDraw.Draw(mask)
    draw.ellipse((0, 0, size * ss - 1, size * ss - 1), fill=255)
    mask = mask.resize((size, size), Image.LANCZOS)
    out = Image.new('RGBA', (size, size), (0, 0, 0, 0))
    out.paste(resized, (0, 0), mask)
    return out


def render_opaque_square(src: Image.Image, size: int) -> Image.Image:
    """Render an opaque RGB PNG on a white background (required for iOS App Store icons)."""
    bg = Image.new('RGB', (size, size), (255, 255, 255))
    resized = src.resize((size, size), Image.LANCZOS)
    bg.paste(resized, (0, 0), resized)
    return bg


def generate_android_icons(src: Image.Image, res_dir: Path) -> None:
    if not res_dir.is_dir():
        sys.exit(f'ERROR: Android res directory not found: {res_dir}')

    # Remove stale Capacitor vector launcher drawables so Android cannot fall back to them.
    stale_files = [
        res_dir / 'drawable' / 'ic_launcher_background.xml',
        res_dir / 'drawable' / 'ic_launcher_foreground.xml',
        res_dir / 'drawable-v24' / 'ic_launcher_foreground.xml',
        res_dir / 'drawable-v24' / '$ic_launcher_foreground__0.xml',
    ]
    for path in stale_files:
        if path.exists():
            path.unlink()
            print(f'[icons:android] Removed default drawable: {path}')

    # Guard against any remaining XML referencing removed @drawable/ic_launcher_* resources.
    for xml_path in res_dir.rglob('*.xml'):
        if xml_path.parent.name.startswith('mipmap-anydpi'):
            continue
        text = xml_path.read_text(encoding='utf-8')
        updated = (
            text.replace('@drawable/ic_launcher_background', '@color/ic_launcher_background')
                .replace('@drawable/ic_launcher_foreground', '@mipmap/ic_launcher_foreground')
        )
        if updated != text:
            xml_path.write_text(updated, encoding='utf-8')
            print(f'[icons:android] Updated icon references in: {xml_path}')

    # Remove competing .webp launcher icons (if present in newer Capacitor templates).
    for mipmap_dir in res_dir.glob('mipmap-*'):
        if not mipmap_dir.is_dir():
            continue
        for webp in mipmap_dir.glob('ic_launcher*.webp'):
            webp.unlink()
            print(f'[icons:android] Removed competing webp: {webp}')

    # Generate legacy & round icons for all densities.
    for density, size in ANDROID_LEGACY_SIZES.items():
        out_dir = res_dir / f'mipmap-{density}'
        out_dir.mkdir(parents=True, exist_ok=True)
        badge = render_circle_badge(src, size)
        badge.save(out_dir / 'ic_launcher.png', format='PNG')
        badge.save(out_dir / 'ic_launcher_round.png', format='PNG')
        print(f'[icons:android] Wrote {density} legacy/round icons ({size}x{size})')

    # Generate adaptive foreground icons centered inside the safe circle.
    for density, canvas_size in ANDROID_ADAPTIVE_SIZES.items():
        out_dir = res_dir / f'mipmap-{density}'
        out_dir.mkdir(parents=True, exist_ok=True)
        inner_size = max(1, int(round(canvas_size * ADAPTIVE_FOREGROUND_RATIO)))
        badge = render_circle_badge(src, inner_size)
        canvas = Image.new('RGBA', (canvas_size, canvas_size), (0, 0, 0, 0))
        offset = (canvas_size - inner_size) // 2
        canvas.paste(badge, (offset, offset), badge)
        canvas.save(out_dir / 'ic_launcher_foreground.png', format='PNG')
        print(f'[icons:android] Wrote {density} adaptive foreground ({canvas_size}x{canvas_size}, badge {inner_size}px)')

    # Write clean white adaptive icon background color resource (avoid duplicate definitions).
    values_dir = res_dir / 'values'
    values_dir.mkdir(parents=True, exist_ok=True)
    bg_xml = values_dir / 'ic_launcher_background.xml'
    defined_elsewhere = False
    for other in values_dir.glob('*.xml'):
        if other == bg_xml:
            continue
        text = other.read_text(encoding='utf-8')
        if 'name="ic_launcher_background"' in text:
            import re
            new_text = re.sub(
                r'(<color\s+name="ic_launcher_background"[^>]*>)[^<]*(</color>)',
                rf'\1{BACKGROUND_HEX}\2',
                text,
            )
            if new_text != text:
                other.write_text(new_text, encoding='utf-8')
            defined_elsewhere = True
            print(f'[icons:android] Updated ic_launcher_background in {other}')
    if defined_elsewhere:
        if bg_xml.exists():
            bg_xml.unlink()
    else:
        bg_xml.write_text(BACKGROUND_COLOR_XML, encoding='utf-8')

    # Write adaptive icon XML descriptors (API 26+).
    anydpi_dir = res_dir / 'mipmap-anydpi-v26'
    anydpi_dir.mkdir(parents=True, exist_ok=True)
    (anydpi_dir / 'ic_launcher.xml').write_text(ADAPTIVE_XML, encoding='utf-8')
    (anydpi_dir / 'ic_launcher_round.xml').write_text(ADAPTIVE_XML, encoding='utf-8')
    print('[icons:android] Wrote adaptive icon XMLs and white background color resource.')


def generate_ios_icons(src: Image.Image, appicon_dir: Path) -> None:
    if not appicon_dir.is_dir():
        sys.exit(f'ERROR: iOS AppIcon.appiconset directory not found: {appicon_dir}')

    contents_path = appicon_dir / 'Contents.json'
    if contents_path.exists():
        contents = json.loads(contents_path.read_text(encoding='utf-8'))
    else:
        contents = {
            'images': [
                {
                    'filename': 'AppIcon-512@2x.png',
                    'idiom': 'universal',
                    'platform': 'ios',
                    'size': '1024x1024',
                }
            ],
            'info': {'author': 'xcode', 'version': 1},
        }

    images = contents.get('images') or []
    keep_files = {'Contents.json'}

    for entry in images:
        size_str = entry.get('size', '1024x1024')
        scale_str = entry.get('scale', '1x')
        w_str = size_str.split('x')[0]
        scale = float(scale_str.rstrip('x'))
        px = max(1, int(round(float(w_str) * scale)))

        filename = entry.get('filename')
        if not filename:
            safe_size = size_str.replace('.', '_')
            filename = f'AppIcon-{safe_size}@{scale_str}.png'
            entry['filename'] = filename

        out_path = appicon_dir / filename
        render_opaque_square(src, px).save(out_path, format='PNG')
        keep_files.add(filename)
        print(f'[icons:ios] Wrote {filename} ({px}x{px} opaque RGB PNG)')

    # Remove any unreferenced stale files (e.g., old default Capacitor icons).
    for item in appicon_dir.iterdir():
        if item.is_file() and item.name not in keep_files:
            item.unlink()
            print(f'[icons:ios] Removed stale icon file: {item.name}')

    contents_path.write_text(json.dumps(contents, indent=2) + '\n', encoding='utf-8')
    print('[icons:ios] Updated AppIcon.appiconset/Contents.json.')


def main() -> None:
    parser = argparse.ArgumentParser(description='Generate native Android/iOS launcher icons.')
    parser.add_argument('--platform', choices=('android', 'ios'), required=True)
    parser.add_argument('--source', default='assets/jsi-logo.jpg')
    parser.add_argument('--android-res', default='android/app/src/main/res')
    parser.add_argument('--ios-appicon', default='ios/App/App/Assets.xcassets/AppIcon.appiconset')
    args = parser.parse_args()

    src_path = Path(args.source)
    if not src_path.is_file():
        sys.exit(f'ERROR: Source icon not found: {src_path}')

    src = make_square_source(src_path)
    print(f'[icons] Loaded source {src_path} ({src.size[0]}x{src.size[1]})')

    if args.platform == 'android':
        generate_android_icons(src, Path(args.android_res))
    else:
        generate_ios_icons(src, Path(args.ios_appicon))


if __name__ == '__main__':
    main()
