#!/usr/bin/env python3
"""Inject lists into app/app.html, producing the unencrypted page.

Usage: python3 tools/build.py build/lists.json build/place-spinner.html

Input: {"lists": [{"id", "link", "title", "places": [[name, address, lat, lng, cid], ...]}], "updated": ISO time}
Env:   DISPATCH_TOKEN (optional) GitHub token the page uses to start the update workflow.

The output contains the lists (and token) in plain text: never commit it. Encrypt it with tools/encrypt.js.
"""
import json
import os
import re
import sys

APP = os.path.join(os.path.dirname(__file__), "..", "app", "app.html")


def js(value):
    # JSON is valid JS; escape "</" so a value can't close the <script> tag
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")


def inject(html, name, value):
    # arrays run up to the statement's ";" (they contain "]" themselves); strings and null are atoms
    pattern = r"/\*__%s__\*/(\[.*?\](?=;)|\"[^\"\n]*\"|null)" % name
    html, n = re.subn(pattern, lambda m: js(value), html, count=1, flags=re.S)
    if n != 1:
        sys.exit(f"placeholder __{name}__ not found in app/app.html")
    return html


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    data = json.load(open(sys.argv[1], encoding="utf-8"))
    html = open(APP, encoding="utf-8").read()
    html = inject(html, "LISTS", data["lists"])
    html = inject(html, "UPDATED", data.get("updated", ""))
    html = inject(html, "GH_TOKEN", os.environ.get("DISPATCH_TOKEN") or None)
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        f.write(html)
    total = sum(len(l["places"]) for l in data["lists"])
    print(f"Built {sys.argv[2]}: {len(data['lists'])} lists, {total} places, "
          f"token {'included' if os.environ.get('DISPATCH_TOKEN') else 'not set'}")


if __name__ == "__main__":
    main()
