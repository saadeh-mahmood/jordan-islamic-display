"""Download the official Amman prayer times from the Jordanian Ministry of Awqaf and save them as times.json.

Run by GitHub Actions (.github/workflows/times.yml) every 6 hours, so the TV gets the ministry's times
even when the home PC is off. The TV page reads times.json from GitHub Pages.

times.json format: {"fetched": <ms>, "source": <url>, "days": {"2026-12-11": [fajr, sunrise, dhuhr, asr, maghrib, isha]}}
where each time is minutes after midnight, Amman time. The page lists today plus the next 9 days; days already
known are kept for 3 days so there is always a little history.
"""
import datetime as dt
import json
import pathlib
import re
import sys
import time
import urllib.request

URL = "https://www.awqaf.gov.jo/ar/Pages/PrayerTime"
OUT = pathlib.Path(__file__).resolve().parent.parent / "times.json"


def fetch() -> dict:
    req = urllib.request.Request(URL, headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0"})
    html = urllib.request.urlopen(req, timeout=60).read().decode("utf-8", "replace")
    days = {}
    for row in re.findall(r"<tr[^>]*>(.*?)</tr>", html, flags=re.S):
        cells = [re.sub(r"<[^>]+>", "", c).strip() for c in re.findall(r"<td[^>]*>(.*?)</td>", row, flags=re.S)]
        if len(cells) < 7 or not re.match(r"^\d{1,2}/\d{1,2}/\d{4}$", cells[0]):
            continue
        d, m, y = map(int, cells[0].split("/"))
        try:
            t = [int(x[:2]) * 60 + int(x[3:5]) for x in cells[1:7]]
        except ValueError:
            continue
        for i in (3, 4, 5):                       # Asr, Maghrib, Isha are shown on a 12-hour clock
            if t[i] < 12 * 60:
                t[i] += 12 * 60
        # sanity: strictly increasing and in plausible ranges for Amman
        if all(a < b for a, b in zip(t, t[1:])) and 180 <= t[0] <= 420 and 11 * 60 <= t[2] <= 13 * 60 and t[5] <= 22 * 60:
            days[f"{y:04d}-{m:02d}-{d:02d}"] = t
    return days


def main() -> int:
    days = fetch()
    if not days:
        print("No prayer-time rows found on the ministry page (site down or layout changed).", file=sys.stderr)
        return 1
    old = json.loads(OUT.read_text(encoding="utf-8")) if OUT.exists() else {"days": {}}
    keep_from = (dt.datetime.now(dt.timezone.utc) + dt.timedelta(hours=3) - dt.timedelta(days=3)).date().isoformat()
    merged = {k: v for k, v in old.get("days", {}).items() if k >= keep_from}
    merged.update(days)
    merged = dict(sorted(merged.items()))
    if merged == old.get("days"):
        print(f"No change ({len(days)} days on the page).")
        return 0
    OUT.write_text(json.dumps({"fetched": int(time.time() * 1000), "source": URL, "days": merged}, indent=1) + "\n", encoding="utf-8")
    first = sorted(days)[0]
    print(f"Saved {len(merged)} days; page starts {first}: {days[first]}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
