#!/usr/bin/env python3
"""Inject lists into app/app.html, producing the unencrypted page.

Usage: python3 tools/build.py build/lists.json build/place-spinner.html

Input: {"lists": [{"id", "link", "title", "places": [[name, address, lat, lng, cid, category], ...]}], "updated": ISO time}
       Places whose category isn't food or drink are left out (see is_food).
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


def food_only(lists):   # drop non-food places, and the category field (the app doesn't use it)
    return [{**l, "places": [p[:5] for p in l["places"] if is_food(p[5] if len(p) > 5 else "")]}
            for l in lists]


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    data = json.load(open(sys.argv[1], encoding="utf-8"))
    html = open(APP, encoding="utf-8").read()
    before = sum(len(l["places"]) for l in data["lists"])
    data["lists"] = food_only(data["lists"])
    dropped = before - sum(len(l["places"]) for l in data["lists"])
    print(f"left out {dropped} places that aren't food or drink")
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
