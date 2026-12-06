#!/usr/bin/env python3
"""Inject places.json into app/app.html, producing the unencrypted page.

Usage: python3 tools/build.py build/places.json build/place-spinner.html

The output contains the list in plain text: never commit it. Encrypt it with tools/encrypt.js.
"""
import json
import os
import re
import sys

APP = os.path.join(os.path.dirname(__file__), "..", "app", "app.html")


def js(value):
    # JSON is valid JS; escape "</" so a name can't close the <script> tag
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    data = json.load(open(sys.argv[1], encoding="utf-8"))
    html = open(APP, encoding="utf-8").read()
    html, n1 = re.subn(r'/\*__LIST_TITLE__\*/"[^"\n]*"', lambda m: js(data["title"]), html)
    html, n2 = re.subn(r"/\*__PLACES__\*/\[.*?\];", lambda m: js(data["places"]) + ";", html, flags=re.S)
    if n1 != 1 or n2 != 1:
        sys.exit("placeholders not found in app/app.html")
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        f.write(html)
    print(f"Built {sys.argv[2]} with {len(data['places'])} places")


if __name__ == "__main__":
    main()
