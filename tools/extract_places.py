#!/usr/bin/env python3
"""Turn Google's raw list data (from fetch_list.js) into places.json.

Usage: python3 tools/extract_places.py build/raw_list.txt build/places.json

Output: {"title": "<list name>", "places": [[name, address, lat, lng, cid], ...]}
"""
import json
import sys


def load_raw(path):
    text = open(path, encoding="utf-8").read()
    if text.startswith(")]}'"):          # Google's anti-JSON-hijacking prefix
        text = text[text.index("\n") + 1:]
    return json.loads(text)


def extract(data):
    lst = data[0]
    title = lst[4] or "My list"
    places = []
    for entry in lst[8] or []:
        try:
            info = entry[1]
            name = entry[2] or (info[2] or "").split(",")[0]
            lat, lng = info[5][2], info[5][3]
            address = info[4] or ""
            if not address and info[2] and info[2].startswith(name):
                address = info[2][len(name):].lstrip(", ")
            cid = info[6][1] if info[6] else ""
            if cid and cid.startswith("-"):   # Google stores the 64-bit place id signed; links need it unsigned
                cid = str(int(cid) + 2**64)
            places.append([name, address, round(lat, 6), round(lng, 6), cid])
        except (IndexError, TypeError) as ex:
            print(f"skipped an entry ({ex})", file=sys.stderr)   # no entry contents: workflow logs are public
    return title, places


def main():
    if len(sys.argv) != 3:
        sys.exit(__doc__)
    title, places = extract(load_raw(sys.argv[1]))
    with open(sys.argv[2], "w", encoding="utf-8") as f:
        json.dump({"title": title, "places": places}, f, ensure_ascii=False, indent=0)
    print(f'"{title}": {len(places)} places -> {sys.argv[2]}')


if __name__ == "__main__":
    main()
