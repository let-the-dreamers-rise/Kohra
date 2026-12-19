"""GET /radar: recent phone readings and the latest airport instruments, for the live fog map."""
from __future__ import annotations
from boto3.dynamodb.conditions import Key
from common import TABLE, now, resp


def _query(pk: str, since: int) -> list[dict]:
    kw = {"IndexName": "recent", "KeyConditionExpression": Key("gsi1pk").eq(pk) & Key("gsi1sk").gte(since),
          "ScanIndexForward": False}
    items, out = None, []
    while items is None or "LastEvaluatedKey" in items:
        if items is not None:
            kw["ExclusiveStartKey"] = items["LastEvaluatedKey"]
        items = TABLE.query(**kw)
        out += items["Items"]
        if len(out) >= 3000:
            break
    return out


def handler(event, _ctx):
    q = event.get("queryStringParameters") or {}
    hours = min(float(q.get("hours", 3)), 24)
    t = now()
    return resp(200, {
        "readings": _query("READING", t - int(hours * 3600)),
        "stations": _query("STATION", t - 6 * 3600),
        "generated": t,
    })
