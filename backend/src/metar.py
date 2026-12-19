"""EventBridge (every 10 min): airport visibility instruments (METAR) as ground truth for the fog radar."""
from __future__ import annotations
import json, re, urllib.request
from common import TABLE, geohash, now, to_dec

STATIONS = ("VIDP,VILK,VIAR,VIJP,VECC,VEPT,VIAG,VIBN,VIDN,VOBL,VABB,VIGG,VICG,VIBR,VIKO,VIUD,VEGT,VEBS,"
            "VERC,VEGK,VIJN,VIBK,VISR,VIJU,VILH,VEAT,VEBD,VIGR,VIPT,VIKA,VIAL,VEJH,VOHS,VOMM,VAAH,VANP,"
            "VABP,VARP,VEVZ,VOCI,VOTV,VAGO,VAPO,VIHR,VIBY")
URL = "https://aviationweather.gov/api/data/metar?ids={}&format=json&hours=2"


def visibility_m(raw: str) -> int | None:
    """Prevailing visibility from the raw METAR group (4 digits, metres; 9999 = 10 km or more)."""
    toks = raw.split()
    for tok in toks[3:8]:
        if re.fullmatch(r"\d{4}", tok):
            return 10000 if tok == "9999" else int(tok)
        if tok == "CAVOK":
            return 10000
    return None


def handler(_event, _ctx):
    req = urllib.request.Request(URL.format(STATIONS), headers={"User-Agent": "kohra-fog-radar"})
    data = json.loads(urllib.request.urlopen(req, timeout=20).read())
    latest: dict[str, dict] = {}
    for m in data:
        if m["icaoId"] not in latest or m["obsTime"] > latest[m["icaoId"]]["obsTime"]:
            latest[m["icaoId"]] = m
    ts = now()
    n = 0
    for icao, m in latest.items():
        v = visibility_m(m.get("rawOb", ""))
        if v is None:
            continue
        rvr = re.findall(r"R\d{2}[LRC]?/[PM]?(\d{4})", m["rawOb"])
        item = {
            "pk": f"STATION#{icao}", "type": "station", "source": "airport",
            "icao": icao, "name": m.get("name", icao), "lat": float(m["lat"]), "lon": float(m["lon"]),
            "gh6": geohash(float(m["lat"]), float(m["lon"]), 6), "ts": int(m["obsTime"]),
            "visibility_m": v, "rvr_m": [int(x) for x in rvr], "raw": m["rawOb"],
        }
        TABLE.put_item(Item=to_dec({**item, "sk": str(m["obsTime"]), "ttl": ts + 72 * 3600}))
        TABLE.put_item(Item=to_dec({**item, "sk": "LATEST", "gsi1pk": "STATION", "gsi1sk": int(m["obsTime"])}))
        n += 1
    return {"stations": n}
