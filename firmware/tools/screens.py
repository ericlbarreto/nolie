#!/usr/bin/env python3
"""
Takes pictures of the wristband's screens over USB, to check the design without looking at the device.
Needs a bench build (ENABLE_SERIAL_SIM=1): it sends `SIM_UI <n>` and reads back the screen as base64 RGB565 rows.

    /tmp/fontenv/bin/python -I firmware/tools/screens.py --port /dev/cu.usbserial-XXXX --out /tmp/screens 1 2 3 ... 18

Writes one PNG per screen (at 2x) and a contact sheet, all.png. Needs Pillow.
"""
import argparse
import base64
import os
import select
import termios
import time
from pathlib import Path

from PIL import Image


def open_port(path: str) -> int:
    fd = os.open(path, os.O_RDWR | os.O_NOCTTY | os.O_NONBLOCK)
    a = termios.tcgetattr(fd)
    a[0] = 0
    a[1] = 0
    a[2] = termios.CS8 | termios.CREAD | termios.CLOCAL
    a[3] = 0
    a[4] = a[5] = termios.B115200
    termios.tcsetattr(fd, termios.TCSANOW, a)
    return fd


def shot(fd: int, n: int, timeout: float = 25.0) -> Image.Image:
    os.write(fd, f"SIM_UI {n}\n".encode())
    buf = b""
    end = time.time() + timeout
    while time.time() < end:
        r, _, _ = select.select([fd], [], [], 0.2)
        if r:
            try:
                buf += os.read(fd, 65536)
            except BlockingIOError:
                pass
        if b"SHOT END" in buf:
            break
    text = buf.decode("utf8", "ignore").replace("\r", "")
    start = text.rfind("SHOT BEGIN")
    if start < 0 or "SHOT END" not in text[start:]:
        raise SystemExit(f"screen {n}: no picture came back")
    lines = text[start:].split("\n")
    w, h = (int(x) for x in lines[0].split()[2:4])
    rows = [base64.b64decode(l[2:]) for l in lines[1:] if l.startswith("S:")][:h]
    img = Image.new("RGB", (w, h))
    px = img.load()
    for y, row in enumerate(rows):
        for x in range(min(w, len(row) // 2)):
            v = (row[2 * x] << 8) | row[2 * x + 1]  # the canvas keeps RGB565 big-endian
            px[x, y] = (((v >> 11) & 31) * 255 // 31, ((v >> 5) & 63) * 255 // 63, (v & 31) * 255 // 31)
    return img.resize((w * 2, h * 2), Image.NEAREST)


def main() -> None:
    p = argparse.ArgumentParser()
    p.add_argument("--port", required=True)
    p.add_argument("--out", default="/tmp/nolie-screens")
    p.add_argument("screens", nargs="+", type=int)
    a = p.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    fd = open_port(a.port)
    time.sleep(0.5)
    images = []
    for n in a.screens:
        img = shot(fd, n)
        img.save(out / f"screen-{n:02d}.png")
        images.append(img)
        print(f"screen {n}: ok")
    os.close(fd)
    cols = 6
    w, h = images[0].size
    sheet = Image.new("RGB", (cols * (w + 16) + 16, ((len(images) + cols - 1) // cols) * (h + 16) + 16), (42, 42, 46))
    for i, img in enumerate(images):
        sheet.paste(img, (16 + (i % cols) * (w + 16), 16 + (i // cols) * (h + 16)))
    sheet.save(out / "all.png")
    print(f"{len(images)} screens in {out}")


if __name__ == "__main__":
    main()
