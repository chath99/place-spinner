#!/usr/bin/env python3
"""Inject lists into app/app.html, producing the unencrypted page.

Usage: python3 tools/build.py build/lists.json build/place-spinner.html

Input: {"lists": [{"id", "link", "title", "places": [[name, address, lat, lng, cid], ...]}], "updated": ISO time}
Page:  LISTS  = [{"id", "link", "title", "count", "dupes"}]   (dupes: places already in an earlier list)
       PLACES = [[name, address, lat, lng, cid, [list indexes]], ...]   (each place once)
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


def unsigned_cid(cid):
    # Google stores some place ids signed; links (and de-duplication) need the unsigned form
    return str(int(cid) + 2**64) if cid and str(cid).startswith("-") else (cid or "")


def place_key(name, lat, lng, cid):
    return cid or f"{name.strip().lower()}|{round(lat, 4)}|{round(lng, 4)}"


def merge(lists):
    """Each place once, tagged with the indexes of the lists it is in. A list's places that are
    already in an earlier list are not added again; they're counted in that list's "dupes"."""
    places, index, meta = [], {}, []
    for li, l in enumerate(lists):
        dupes, seen_here = 0, set()
        for name, address, lat, lng, cid in l["places"]:
            cid = unsigned_cid(cid)
            key = place_key(name, lat, lng, cid)
            if key in seen_here:
                continue
            seen_here.add(key)
            if key in index:
                dupes += 1
                places[index[key]][5].append(li)
            else:
                index[key] = len(places)
                places.append([name, address, lat, lng, cid, [li]])
        meta.append({"id": l["id"], "link": l.get("link", ""), "title": l["title"],
                     "count": len(seen_here), "dupes": dupes})
    return meta, places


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
    meta, places = merge(data["lists"])
    html = inject(html, "LISTS", meta)
    html = inject(html, "PLACES", places)
    html = inject(html, "UPDATED", data.get("updated", ""))
    html = inject(html, "GH_TOKEN", os.environ.get("DISPATCH_TOKEN") or None)
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        f.write(html)
    dupes = sum(m["dupes"] for m in meta)
    print(f"Built {sys.argv[2]}: {len(meta)} lists, {len(places)} unique places ({dupes} duplicates merged), "
          f"token {'included' if os.environ.get('DISPATCH_TOKEN') else 'not set'}")


if __name__ == "__main__":
    main()
