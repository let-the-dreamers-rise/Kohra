"""Fog Ahead trip watch.

POST /watch       {name, email?, route: [[lat, lon], ...]} -> watch id; route cells indexed for alerts.
GET  /watch/{id}  -> fog along the route right now (phone readings + airport instruments within 3 km).
"""
from __future__ import annotations
import math, os, uuid
import boto3
from boto3.dynamodb.conditions import Key
from common import TABLE, body, geohash, now, resp, to_dec
import radar

_SNS = boto3.client("sns")


def _hav(a, b) -> float:
    la1, lo1, la2, lo2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371000 * math.asin(math.sqrt(h))


def densify(route: list[list[float]], step_m: float = 800) -> list[list[float]]:
    out = [route[0]]
    for a, b in zip(route, route[1:]):
        n = max(1, math.ceil(_hav(a, b) / step_m))
        out += [[a[0] + (b[0] - a[0]) * i / n, a[1] + (b[1] - a[1]) * i / n] for i in range(1, n + 1)]
    return out


def route_km(route) -> list[float]:
    acc, out = 0.0, [0.0]
    for a, b in zip(route, route[1:]):
        acc += _hav(a, b); out.append(acc / 1000)
    return out


def create(event):
    b = body(event)
    route = [[float(p[0]), float(p[1])] for p in b["route"]][:2000]
    if len(route) < 2:
        return resp(400, {"error": "route needs at least two points"})
    wid = uuid.uuid4().hex[:10]
    pts = densify(route)
    cells = sorted({geohash(p[0], p[1], 5) for p in pts})
    item = {"pk": f"WATCH#{wid}", "sk": "META", "type": "watch", "name": b.get("name", "My trip")[:80],
            "route": route, "cells": cells, "created": now(), "ttl": now() + 3 * 86400}
    if b.get("email"):
        sub = _SNS.subscribe(TopicArn=os.environ["ALERT_TOPIC"], Protocol="email", Endpoint=b["email"],
                             Attributes={"FilterPolicy": '{"watch_id": ["%s"]}' % wid}, ReturnSubscriptionArn=True)
        item["subscription"] = sub["SubscriptionArn"]
    with TABLE.batch_writer() as w:
        w.put_item(Item=to_dec(item))
        for c in cells:
            w.put_item(Item={"pk": f"WCELL#{c}", "sk": f"WATCH#{wid}", "ttl": now() + 3 * 86400})
    return resp(200, {"id": wid, "cells": len(cells), "km": round(route_km(route)[-1], 1)})


def along_route(route, readings, radius_m: float = 3000):
    pts = densify(route, 400)
    kms = route_km(pts)
    hits = []
    for r in readings:
        p = (float(r["lat"]), float(r["lon"]))
        best = min(range(len(pts)), key=lambda i: _hav(pts[i], p))
        dist = _hav(pts[best], p)
        if dist <= radius_m:
            hits.append({**r, "route_km": round(kms[best], 2), "off_route_m": round(dist)})
    return sorted(hits, key=lambda h: h["route_km"])


def status(event):
    wid = event["pathParameters"]["id"]
    w = TABLE.get_item(Key={"pk": f"WATCH#{wid}", "sk": "META"}).get("Item")
    if not w:
        return resp(404, {"error": "no such watch"})
    route = [[float(a), float(b)] for a, b in w["route"]]
    t = now()
    obs = radar._query("READING", t - 3 * 3600) + radar._query("STATION", t - 6 * 3600)
    hits = along_route(route, obs)
    worst = min((h["visibility_m"] for h in hits), default=None)
    return resp(200, {"id": wid, "name": w["name"], "route": route, "km": round(route_km(route)[-1], 1),
                      "hits": hits, "worst_visibility_m": worst})


def handler(event, ctx):
    if event.get("requestContext", {}).get("http", {}).get("method") == "POST":
        return create(event)
    return status(event)
