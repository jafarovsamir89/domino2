#!/usr/bin/env python3
"""Offline audit of the Studio APK's installed identity, permission boundary and packaged assets."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
from zipfile import ZipFile

p = argparse.ArgumentParser(description=__doc__)
p.add_argument("candidate")
p.add_argument("reference", help="a previously distributed Studio APK")
p.add_argument("--build-tools", required=True, help="Android SDK build-tools directory")
p.add_argument("--web-dir", required=True, help="tested generated Studio www directory")
p.add_argument("--hostname", default="studio-domino.localhost", help="expected isolated HTTPS origin host")
args = p.parse_args()
tools = Path(args.build_tools)
issues = []

def run(tool, *params):
    return subprocess.check_output([str(tools / tool), *params], text=True)

def certs(apk):
    return set(re.findall(r"^Signer #\d+ certificate SHA-256 digest: ([a-f\d]+)$",
                         run("apksigner", "verify", "--print-certs", apk), re.M))

def package(apk):
    line = next(line for line in run("aapt", "dump", "badging", apk).splitlines() if line.startswith("package:"))
    result = dict(re.findall(r"(\w+)='([^']*)'", line))
    return result["name"], int(result["versionCode"]), result["versionName"]

old_package, old_version, _ = package(args.reference)
new_package, new_version, new_name = package(args.candidate)
if old_package != "az.simplesoft.dominotelefon.studio" or new_package != old_package:
    issues.append(f"unexpected package: {new_package} (reference: {old_package})")
if new_version <= old_version:
    issues.append(f"versionCode {new_version} must exceed {old_version}")
old_certs, new_certs = certs(args.reference), certs(args.candidate)
if not old_certs or old_certs != new_certs:
    issues.append("candidate signer does not match reference Studio signer")
perms = run("aapt", "dump", "permissions", args.candidate)
for name in ("INTERNET", "RECORD_AUDIO", "MODIFY_AUDIO_SETTINGS", "POST_NOTIFICATIONS"):
    if re.search(rf"name='android\.permission\.{name}'", perms):
        issues.append(f"unneeded demo permission: android.permission.{name}")

with ZipFile(args.candidate) as z:
    prefix = "assets/public/"
    root = Path(args.web_dir)
    expected = {prefix + f.relative_to(root).as_posix(): f for f in root.rglob("*")
                if f.is_file() and not f.name.startswith(".")}
    actual = {p for p in z.namelist() if p.startswith(prefix) and not p.endswith("/")}
    # Capacitor sync generates two empty compatibility placeholders even with no Cordova plugins.
    empty_cordova = {path for path in (prefix + "cordova.js", prefix + "cordova_plugins.js")
                     if path in actual and not z.read(path)}
    if not expected or set(expected) != actual - empty_cordova:
        issues.append("packaged web file list differs")
    for path in expected.keys() & actual:
        if z.read(path) != expected[path].read_bytes():
            issues.append(f"packaged asset differs: {path}")
    for path in ("index.html", "js/app.js", "studio-demo/fixture.js", "studio-demo/bootstrap.js", "studio-demo/demo.css"):
        if prefix + path not in actual:
            issues.append(f"missing bundled asset: {path}")
    if prefix + "sw.js" in actual:
        issues.append("Studio APK unexpectedly packages the product service worker")
    html = z.read(prefix + "index.html").decode()
    if "domino-studio-build" not in html or "connect-src 'none'" not in html:
        issues.append("Studio marker or offline policy missing")
    if json.loads(z.read("assets/capacitor.plugins.json")) != []:
        issues.append("Studio APK must not register external native plugins")
    try:
        server = json.loads(z.read("assets/capacitor.config.json")).get("server", {})
    except (KeyError, ValueError) as exc:
        issues.append(f"no valid packaged Capacitor configuration: {exc}")
    else:
        if server.get("url") or server.get("allowNavigation") or server.get("hostname", "localhost") != args.hostname:
            issues.append("unexpected Capacitor remote navigation or wrong demo origin")
        if server.get("androidScheme", "https") != "https":
            issues.append("expected HTTPS local WebView origin")

if issues:
    raise SystemExit("\n".join(issues))
print(f"PASS {new_package} {new_name} ({new_version}); signer {', '.join(sorted(new_certs))}")
with open(args.candidate, "rb") as apk:
    print("APK SHA-256:", hashlib.file_digest(apk, "sha256").hexdigest())
