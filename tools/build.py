#!/usr/bin/env python3
"""Inject lists into app/app.html, producing the unencrypted page.

Usage: python3 tools/build.py build/lists.json build/place-spinner.html

Input: {"lists": [{"id", "link", "title", "places": [[name, address, lat, lng, cid, category], ...]}],
        "edits": [...], "kept": {...}, "updated": ISO time}   (edits and kept: see tools/update_lists.js)
       Places whose category isn't food or drink are left out first (see is_food).
Page:  LISTS  = [{"id", "link", "title", "count", "dupes"}]   (as Google has them; dupes: places already in an earlier list)
       PLACES = [[name, address, lat, lng, cid, [list indexes], category, key?], ...]   (each place once;
                 category is Google's first one; key only when there is no cid, which is the key otherwise)
       EDITS  = [{"id", "key", "from", "to"?, "status", "p": [name, address, lat, lng, cid, category]}]
       KEPT   = {list id: [key, ...]}
       The app applies EDITS on top of PLACES itself, so it can also show changes not saved yet.
       HELPER = the Google sync helper (tools/helper.js) as a javascript: bookmarklet.
Env:   DISPATCH_TOKEN (optional) GitHub token the page uses to start the update workflow.

The output contains the lists (and token) in plain text: never commit it. Encrypt it with tools/encrypt.js.
"""
import json
import os
from urllib.parse import quote
import re
import sys

APP = os.path.join(os.path.dirname(__file__), "..", "app", "app.html")
HELPER = os.path.join(os.path.dirname(__file__), "helper.js")


def js(value):
    # JSON is valid JS; escape "</" so a value can't close the <script> tag
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).replace("</", "<\\/")


def unsigned_cid(cid):
    # Google stores some place ids signed; links (and de-duplication) need the unsigned form
    return str(int(cid) + 2**64) if cid and str(cid).startswith("-") else (cid or "")


def place_key(name, lat, lng, cid):   # tools/update_lists.js placeKey() must match this
    return cid or f"{name.strip().lower()}|{round(lat, 4)}|{round(lng, 4)}"


def first_category(categories):
    return (categories or "").split(", ")[0]


def merge(lists):
    """Each place once, tagged with the indexes of the lists it is in. A list's places that are
    already in an earlier list are not added again; they're counted in that list's "dupes"."""
    places, index, meta = [], {}, []
    for li, l in enumerate(lists):
        dupes, seen_here = 0, set()
        for name, address, lat, lng, cid, cat in l["places"]:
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
                places.append([name, address, lat, lng, cid, [li], first_category(cat)] + ([] if cid else [key]))
        meta.append({"id": l["id"], "link": l.get("link", ""), "title": l["title"],
                     "count": len(seen_here), "dupes": dupes})
    return meta, places


def inject(html, name, value):
    # arrays run up to the statement's ";" (they contain "]" themselves); strings and null are atoms
    pattern = r"/\*__%s__\*/(\[.*?\](?=;)|\{.*?\}(?=;)|\"[^\"\n]*\"|null)" % name
    html, n = re.subn(pattern, lambda m: js(value), html, count=1, flags=re.S)
    if n != 1:
        sys.exit(f"placeholder __{name}__ not found in app/app.html")
    return html


# Food and drink places only. A place's 6th field is its Google categories joined with ", "
# (e.g. "Cafe, Coffee shop"); it's kept if any of them is food or drink. A place with no category
# (not looked up yet, or Google has none) is kept, so a failed lookup never hides a real restaurant.
FOOD = re.compile(
    r"restaurant|\bcaf[eé]|coffee|espresso|\btea\b|bubble tea|\bbar\b|\bpub\b|tavern|brew(ery|pub)|"
    r"winery|wine bar|distiller|cocktail|beer hall|beer garden|biergarten|\bsake\b|bakery|bakehouse|"
    r"p[aâ]tisserie|pastry|dessert|ice cream|gelat|frozen yogh?urt|donut|doughnut|chocolate|cake|"
    r"cr[eê]pe|bistro|brasserie|trattoria|osteria|pizz|eatery|diner|\bdeli\b|delicatessen|"
    r"food court|food stand|food truck|street food|hawker|fast food|take ?away|takeout|"
    r"burger|sandwich|noodle|dumpling|ramen|sushi|izakaya|yakitori|steak|grill|barbecue|bbq|"
    r"kebab|taco|juice|smoothie|canteen|brunch|breakfast|dining|gastropub|tapas|creamery",
    re.I)
NOT_FOOD = re.compile(r"supermarket|grocer|convenience store|liquor store|beer store|bottle shop|"
                      r"wholesaler|supplier|equipment|food bank|pet ", re.I)


def is_food(categories):
    cats = [c for c in (categories or "").split(", ") if c]
    return not cats or any(FOOD.search(c) and not NOT_FOOD.search(c) for c in cats)


def food_only(lists):   # drop non-food places; every place gets a category field ("" if unknown)
    return [{**l, "places": [p[:5] + [p[5] if len(p) > 5 else ""] for p in l["places"]
                             if is_food(p[5] if len(p) > 5 else "")]}
            for l in lists]


def page_edits(edits):   # review changes, with the place itself so the app can show it in any list
    out = []
    for e in edits or []:
        name, address, lat, lng, cid = e["place"][:5]
        cat = e["place"][5] if len(e["place"]) > 5 else ""
        out.append({"id": e["id"], "key": e["key"], "from": e["from"], **({"to": e["to"]} if e.get("to") else {}),
                    "status": e["status"], "p": [name, address, lat, lng, unsigned_cid(cid), first_category(cat)]})
    return out


def bookmarklet():   # tools/helper.js as a javascript: link; comments and indentation dropped to keep it short
    src = open(HELPER, encoding="utf-8").read()
    lines = [ln.strip() for ln in src.splitlines()]
    src = "\n".join(ln for ln in lines if ln and not ln.startswith("//"))
    return "javascript:" + quote(src, safe="")


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    data = json.load(open(sys.argv[1], encoding="utf-8"))
    html = open(APP, encoding="utf-8").read()
    before = sum(len(l["places"]) for l in data["lists"])
    data["lists"] = food_only(data["lists"])
    dropped = before - sum(len(l["places"]) for l in data["lists"])
    print(f"left out {dropped} places that aren't food or drink")
    meta, places = merge(data["lists"])
    html = inject(html, "LISTS", meta)
    html = inject(html, "PLACES", places)
    html = inject(html, "EDITS", page_edits(data.get("edits")))
    html = inject(html, "KEPT", data.get("kept") or {})
    html = inject(html, "HELPER", bookmarklet())
    html = inject(html, "UPDATED", data.get("updated", ""))
    html = inject(html, "GH_TOKEN", os.environ.get("DISPATCH_TOKEN") or None)
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        f.write(html)
    dupes = sum(m["dupes"] for m in meta)
    print(f"Built {sys.argv[2]}: {len(meta)} lists, {len(places)} unique places ({dupes} duplicates merged), "
          f"token {'included' if os.environ.get('DISPATCH_TOKEN') else 'not set'}")


if __name__ == "__main__":
    main()
