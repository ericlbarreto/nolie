#!/usr/bin/env python3
"""Bench test: trigger a fall on the real wristband over USB and check that the incident reaches the server.

Build the firmware with ENABLE_SERIAL_SIM=1 first (see firmware/wristband/README.md). Only the Python
standard library is used.

  python3 firmware/tools/bench.py --port /dev/cu.usbserial-XXXX --api http://127.0.0.1:4000
  python3 firmware/tools/bench.py --no-serial --api http://127.0.0.1:4000     # just wait for a new incident

Options: --person person_seu_jose  --timeout 40  --command SIM_FALL   (a DEMO_TOKEN is read from the environment)
Exit code 0 when a NEW incident appears within the timeout, 1 otherwise.
"""
import argparse
import json
import os
import sys
import time
import urllib.request


def incidents(api, person, token):
    request = urllib.request.Request(f"{api}/api/persons/{person}/incidents?status=all&limit=50")
    if token:
        request.add_header("Authorization", f"Bearer {token}")
    with urllib.request.urlopen(request, timeout=5) as response:
        return json.load(response)["incidents"]


def send_serial_command(port, command):
    import termios

    fd = os.open(port, os.O_RDWR | os.O_NOCTTY)
    try:
        attrs = termios.tcgetattr(fd)
        attrs[4] = attrs[5] = termios.B115200
        attrs[2] = (attrs[2] & ~termios.CSIZE) | termios.CS8 | termios.CLOCAL | termios.CREAD
        attrs[0] = attrs[1] = attrs[3] = 0
        termios.tcsetattr(fd, termios.TCSANOW, attrs)
        time.sleep(0.2)
        os.write(fd, (command + "\n").encode())
    finally:
        os.close(fd)


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--api", default="http://127.0.0.1:4000")
    parser.add_argument("--person", default="person_seu_jose")
    parser.add_argument("--port", help="serial port of the wristband, for example /dev/cu.usbserial-XXXX")
    parser.add_argument("--command", default="SIM_FALL")
    parser.add_argument("--timeout", type=float, default=40)
    parser.add_argument("--no-serial", action="store_true", help="do not send a command, only wait for a new incident")
    args = parser.parse_args()

    token = os.environ.get("DEMO_TOKEN")
    before = {i["id"] for i in incidents(args.api, args.person, token)}
    print(f"{len(before)} incident(s) before")

    if not args.no_serial:
        if not args.port:
            sys.exit("--port is required unless --no-serial is given")
        send_serial_command(args.port, args.command)
        print(f"sent {args.command} to {args.port}")

    deadline = time.time() + args.timeout
    while time.time() < deadline:
        for incident in incidents(args.api, args.person, token):
            if incident["id"] in before:
                continue
            kinds = [t["kind"] for t in incident["timeline"]]
            clip = incident.get("clip")
            print(f"new incident found: status={incident['status']} type={incident['type']}")
            print("timeline:", ", ".join(kinds))
            print("clip:", f"{clip['seconds']:.1f} s at {clip['url']}" if clip else "none yet")
            return 0
        time.sleep(0.5)
    print("no new incident before the timeout")
    return 1


if __name__ == "__main__":
    sys.exit(main())
