"""Shared helpers: JSON responses, DynamoDB table, geohash."""
from __future__ import annotations
import json, os, time, decimal
import boto3

TABLE = boto3.resource("dynamodb").Table(os.environ.get("TABLE_NAME", "kohra"))
_B32 = "0123456789bcdefghjkmnpqrstuvwxyz"


def geohash(lat: float, lon: float, precision: int = 6) -> str:
    lat_r, lon_r = [-90.0, 90.0], [-180.0, 180.0]
    out, bits, ch, even = [], 0, 0, True
    while len(out) < precision:
        r, v = (lon_r, lon) if even else (lat_r, lat)
        mid = (r[0] + r[1]) / 2
        if v > mid:
            ch |= 1 << (4 - bits); r[0] = mid
        else:
            r[1] = mid
        even = not even
        bits += 1
        if bits == 5:
            out.append(_B32[ch]); bits, ch = 0, 0
    return "".join(out)


def to_dec(x):
    if isinstance(x, float):
        return decimal.Decimal(str(round(x, 6)))
    if isinstance(x, dict):
        return {k: to_dec(v) for k, v in x.items() if v is not None}
    if isinstance(x, list):
        return [to_dec(v) for v in x]
    return x


def from_dec(x):
    if isinstance(x, decimal.Decimal):
        return float(x)
    if isinstance(x, dict):
        return {k: from_dec(v) for k, v in x.items()}
    if isinstance(x, list):
        return [from_dec(v) for v in x]
    return x


def resp(status: int, body) -> dict:
    return {"statusCode": status, "headers": {"content-type": "application/json"},
            "body": json.dumps(from_dec(body))}


def body(event) -> dict:
    b = event.get("body") or "{}"
    if event.get("isBase64Encoded"):
        import base64
        b = base64.b64decode(b).decode()
    return json.loads(b)


def now() -> int:
    return int(time.time())
