#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Regenerate tests/fixtures with ffmpeg (3 small HLS streams, ~1 MB total).

  ts/    6 x 2s MPEG-TS segments, plain
  aes/   4 x 2s MPEG-TS segments, AES-128 encrypted (key.key, explicit IV)
  fmp4/  4 x 2s fMP4 segments + init.mp4 (EXT-X-MAP)

Requires ffmpeg on PATH (or set FFMPEG=/path/to/ffmpeg).
"""
import os
import shutil
import subprocess

ROOT = os.path.dirname(os.path.abspath(__file__))
FIX = os.path.join(ROOT, "fixtures")
FFMPEG = os.environ.get("FFMPEG", "ffmpeg")
KEY = bytes(range(16))


def base_cmd(seconds):
    return [
        FFMPEG, "-hide_banner", "-loglevel", "error",
        "-f", "lavfi", "-i", "testsrc=size=640x360:rate=25",
        "-f", "lavfi", "-i", "sine=frequency=440:sample_rate=44100",
        "-t", str(seconds),
        "-c:v", "libx264", "-preset", "ultrafast", "-pix_fmt", "yuv420p",
        "-g", "50", "-c:a", "aac", "-b:a", "64k",
        "-f", "hls", "-hls_time", "2", "-hls_playlist_type", "vod",
    ]


def run(cmd, cwd):
    subprocess.run(cmd, cwd=cwd, check=True)


def main():
    shutil.rmtree(FIX, ignore_errors=True)

    ts = os.path.join(FIX, "ts")
    os.makedirs(ts)
    run(base_cmd(12) + ["-hls_segment_filename", "seg%d.ts", "index.m3u8", "-y"], ts)

    aes = os.path.join(FIX, "aes")
    os.makedirs(aes)
    with open(os.path.join(aes, "key.key"), "wb") as f:
        f.write(KEY)
    # Relative paths only: keeps the repo free of machine-specific paths.
    with open(os.path.join(aes, "keyinfo.txt"), "w", encoding="utf-8") as f:
        f.write("key.key\nkey.key\n")
    run(base_cmd(8) + ["-hls_key_info_file", "keyinfo.txt",
                       "-hls_segment_filename", "seg%d.ts", "index.m3u8", "-y"], aes)

    fmp4 = os.path.join(FIX, "fmp4")
    os.makedirs(fmp4)
    run(base_cmd(8) + ["-hls_segment_type", "fmp4",
                       "-hls_fmp4_init_filename", "init.mp4",
                       "-hls_segment_filename", "seg%d.m4s", "index.m3u8", "-y"], fmp4)

    total = 0
    for dirpath, _, files in os.walk(FIX):
        for name in files:
            total += os.path.getsize(os.path.join(dirpath, name))
    print("fixtures written to %s (%d bytes)" % (FIX, total))


if __name__ == "__main__":
    main()
