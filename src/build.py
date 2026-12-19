#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Build the Chromium (MV3) and Firefox (MV2) packages from shared source.

Outputs:
  chromium/   unpacked Edge/Chrome extension (load this folder)
  firefox/    unpacked Firefox extension (temporary load manifest.json)
  dist/media-capture-suite-v<version>-chromium.zip
  dist/media-capture-suite-v<version>-firefox.xpi
"""
import hashlib
import json
import os
import shutil
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "src")
DIST = os.path.join(ROOT, "dist")
VERSION = "2.0.0"
PACKAGE = "media-capture-suite"

DESC_ZH = "捕获网页视频并在浏览器内合并为单个 MP4 文件（HLS / MP4 / MP3），无 ffmpeg 依赖。"
DESC_EN = "Detect videos on any page and merge HLS into one MP4 file inside the browser. No ffmpeg needed."

SHARED_FILES = [
    "analyzer.js",
    "content.js",
    "i18n.js",
    "merge.js",
    "popup.html",
    "popup.js",
    "saver.html",
    "saver.js",
    "sink.js",
    "vendor/mux.min.js",
    "vendor/mux.LICENSE",
    "_locales/en/messages.json",
    "_locales/zh_CN/messages.json",
]

ICON_SIZES = (16, 48, 128)


def make_icon(icon_dir, size):
    """Blue rounded square with a white play/save glyph. Pure-PIL, no assets."""
    from PIL import Image, ImageDraw

    s = size * 4  # supersample for smooth edges
    img = Image.new("RGBA", (s, s), (37, 99, 235, 255))
    d = ImageDraw.Draw(img)
    pad = int(s * 0.10)
    d.rounded_rectangle([0, 0, s - 1, s - 1], radius=int(s * 0.22), fill=(37, 99, 235, 255))
    # white play triangle
    cx = s * 0.52
    top = s * 0.28
    bottom = s * 0.72
    left = s * 0.36
    d.polygon([(left, top), (left, bottom), (s * 0.70, s * 0.50)], fill=(255, 255, 255, 255))
    # thin white underline = "saved to disk"
    y = int(s * 0.80)
    d.rounded_rectangle([int(s * 0.24), y - int(s * 0.035), int(s * 0.76), y + int(s * 0.035)],
                        radius=int(s * 0.035), fill=(255, 255, 255, 255))

    img = img.resize((size, size), Image.LANCZOS)
    img.save(os.path.join(icon_dir, "icon%d.png" % size))


def make_icons(icon_dir):
    os.makedirs(icon_dir, exist_ok=True)
    try:
        for size in ICON_SIZES:
            make_icon(icon_dir, size)
    except ImportError:
        # Fallback: 1x1 blue PNG so the build still works without Pillow.
        import base64
        tiny = base64.b64decode(
            "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=="
        )
        for size in ICON_SIZES:
            with open(os.path.join(icon_dir, "icon%d.png" % size), "wb") as f:
                f.write(tiny)


def read_text(path):
    with open(path, "r", encoding="utf-8") as f:
        return f.read()


def write_text(path, text):
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(text)


def sha256(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(1 << 20), b""):
            h.update(chunk)
    return h.hexdigest()


def chromium_manifest():
    return {
        "manifest_version": 3,
        "name": "__MSG_appName__",
        "description": "__MSG_extDesc__",
        "version": VERSION,
        "default_locale": "en",
        "minimum_chrome_version": "109",
        "permissions": [
            "webRequest",
            "storage",
            "downloads",
            "activeTab",
            "clipboardWrite",
        ],
        "host_permissions": ["<all_urls>"],
        "background": {"service_worker": "background.js"},
        "action": {
            "default_popup": "popup.html",
            "default_title": "__MSG_appName__",
            "default_icon": {
                "16": "icons/icon16.png",
                "48": "icons/icon48.png",
                "128": "icons/icon128.png",
            },
        },
        "icons": {
            "16": "icons/icon16.png",
            "48": "icons/icon48.png",
            "128": "icons/icon128.png",
        },
        "content_scripts": [{
            "matches": ["<all_urls>"],
            "js": ["analyzer.js", "content.js"],
            "run_at": "document_idle",
            "all_frames": False,
        }],
    }


def firefox_manifest():
    return {
        "manifest_version": 2,
        "name": "__MSG_appName__",
        "description": "__MSG_extDesc__",
        "version": VERSION,
        "default_locale": "en",
        "permissions": [
            "<all_urls>",
            "webRequest",
            "storage",
            "downloads",
            "activeTab",
            "clipboardWrite",
        ],
        "background": {"scripts": ["background.js"], "persistent": False},
        "browser_action": {
            "default_popup": "popup.html",
            "default_title": "__MSG_appName__",
            "default_icon": {
                "16": "icons/icon16.png",
                "48": "icons/icon48.png",
                "128": "icons/icon128.png",
            },
        },
        "icons": {
            "16": "icons/icon16.png",
            "48": "icons/icon48.png",
            "128": "icons/icon128.png",
        },
        "content_scripts": [{
            "matches": ["<all_urls>"],
            "js": ["analyzer.js", "content.js"],
            "run_at": "document_idle",
            "all_frames": False,
        }],
        "browser_specific_settings": {
            "gecko": {
                "id": "media-capture-suite@igenomed",
                "strict_min_version": "109.0",
            }
        },
    }


def patch_locales(out):
    """Inject the extension description into both locale files."""
    for loc, text in (("en", DESC_EN), ("zh_CN", DESC_ZH)):
        path = os.path.join(out, "_locales", loc, "messages.json")
        with open(path, "r", encoding="utf-8") as f:
            data = json.load(f)
        data["extDesc"] = {"message": text}
        with open(path, "w", encoding="utf-8") as f:
            json.dump(data, f, ensure_ascii=False, indent=2)
            f.write("\n")


def build(target, manifest):
    out = os.path.join(ROOT, target)
    if os.path.isdir(out):
        shutil.rmtree(out)
    os.makedirs(out)

    for rel in SHARED_FILES:
        src = os.path.join(SRC, rel)
        dst = os.path.join(out, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        shutil.copy2(src, dst)

    # Background bundles MediaAnalyzer (service worker has no shared window).
    analyzer = read_text(os.path.join(SRC, "analyzer.js"))
    background = read_text(os.path.join(SRC, "background.js"))
    write_text(os.path.join(out, "background.js"), analyzer + "\n" + background)

    patch_locales(out)
    make_icons(os.path.join(out, "icons"))

    with open(os.path.join(out, "manifest.json"), "w", encoding="utf-8") as f:
        json.dump(manifest, f, ensure_ascii=False, indent=2)
        f.write("\n")

    os.makedirs(DIST, exist_ok=True)
    ext = "xpi" if target == "firefox" else "zip"
    archive = os.path.join(DIST, "%s-v%s-%s.%s" % (PACKAGE, VERSION, target, ext))
    if os.path.exists(archive):
        os.remove(archive)
    with zipfile.ZipFile(archive, "w", zipfile.ZIP_DEFLATED) as z:
        for dirpath, _, files in os.walk(out):
            for name in sorted(files):
                full = os.path.join(dirpath, name)
                z.write(full, os.path.relpath(full, out).replace("\\", "/"))
    print("BUILT %-8s %s (%d bytes, sha256 %s)" % (
        target, archive, os.path.getsize(archive), sha256(archive)))
    return archive


if __name__ == "__main__":
    build("chromium", chromium_manifest())
    build("firefox", firefox_manifest())
    print("DONE")
