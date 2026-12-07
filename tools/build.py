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


# Google category (6th place field) -> is it somewhere to eat or drink? Unknown ("") counts as yes,
# so a failed lookup never hides a real restaurant.
FOOD = re.compile(
    r"restaurant|caf[eé]|coffee|espresso|\btea\b|tea ?house|bubble tea|\bbar\b|bar &|\bpub\b|tavern|"
    r"brew(ery|pub)|winery|wine bar|distillery|cocktail|beer|bakery|patisserie|p[aâ]tisserie|pastry|"
    r"dessert|ice cream|gelat|frozen yogh?urt|donut|doughnut|chocolate|cake|creperie|cr[eê]perie|"
    r"bistro|brasserie|trattoria|osteria|pizzeria|pizza|eatery|diner|deli|food court|hawker|"
    r"fast food|take ?away|takeout|meal takeaway|burger|sandwich|noodle|dumpling|ramen|sushi|"
    r"izakaya|yakitori|steak|grill|barbecue|bbq|kebab|taco|food|juice|smoothie|canteen|"
    r"brunch|breakfast|lunch|dining|gastropub|beer garden|biergarten|sake|tapas|creamery",
    re.I)
NOT_FOOD = re.compile(r"supermarket|grocery|greengrocer|convenience store|liquor store|bottle shop|"
                      r"wholesaler|supplier|equipment|food bank|pet food", re.I)


def is_food(category):
    return not category or (bool(FOOD.search(category)) and not NOT_FOOD.search(category))


def food_only(lists):
    out = []
    for l in lists:
        places = [p[:5] for p in l["places"] if is_food(p[5] if len(p) > 5 else "")]
        out.append({**l, "places": places})
    return out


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
