"""Adds hashes to a pip lock file, so that pip only installs the exact files PyPI has now.

  python lock_pip_hashes.py <lock file> <arm64|x64>

Rewrites the file in place: every "name==version" keeps its version and gets the sha256 of each
wheel of that version that fits the bundled Python on that kind of Mac. More than one can fit, and
which one pip picks depends on the Mac's macOS version. Source packages are left out on purpose:
compiling one would download build tools that no hash covers.

Needs `packaging`, which the bundled environment has. Run by build_python_env.sh --update-lock.
"""
import json
import sys
import urllib.request
from concurrent.futures import ThreadPoolExecutor

from packaging.utils import parse_wheel_filename

PYTHON = "cp311"   # the Python version in environment.yml
MAC_ARCHS = {"arm64": ("_arm64", "_universal2"), "x64": ("_x86_64", "_universal2", "_intel")}


def fits(filename, arch):
    for tag in parse_wheel_filename(filename)[3]:
        python_ok = tag.interpreter in (PYTHON, "py3", "py311") or tag.abi == "abi3"
        platform_ok = tag.platform == "any" or (
            tag.platform.startswith("macosx_") and tag.platform.endswith(MAC_ARCHS[arch]))
        if python_ok and platform_ok:
            return True
    return False


def with_hashes(pin, arch):
    name, version = pin.split("==")
    with urllib.request.urlopen(f"https://pypi.org/pypi/{name}/{version}/json", timeout=60) as r:
        files = json.load(r)["urls"]
    hashes = sorted(f["digests"]["sha256"] for f in files
                    if f["packagetype"] == "bdist_wheel" and fits(f["filename"], arch))
    if not hashes:
        raise SystemExit(f"{pin} has no wheel for {arch} on PyPI")
    return " \\\n".join([pin] + [f"    --hash=sha256:{h}" for h in hashes])


def main(lock, arch):
    with open(lock) as f:
        lines = f.read().splitlines()
    comments = [line for line in lines if line.startswith("#")]
    pins = [line.split()[0] for line in lines if "==" in line and not line.startswith("#")]
    with ThreadPoolExecutor(8) as pool:
        locked = list(pool.map(lambda pin: with_hashes(pin, arch), pins))
    with open(lock, "w") as f:
        f.write("\n".join(comments + locked) + "\n")
    print(f"{len(pins)} pip packages locked with hashes")


if __name__ == "__main__":
    main(*sys.argv[1:])
