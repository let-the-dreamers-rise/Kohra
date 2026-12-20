"""DynamoDB stream: a new dense-fog reading wakes every trip watch whose route crosses that cell."""
from __future__ import annotations
import json, os
import boto3
from boto3.dynamodb.conditions import Key
from boto3.dynamodb.types import TypeDeserializer
from common import TABLE, geohash

_SNS = boto3.client("sns")
_DES = TypeDeserializer()
ALERT_BELOW_M = int(os.environ.get("ALERT_BELOW_M", "200"))


def handler(event, _ctx):
    sent = 0
    for rec in event.get("Records", []):
        if rec["eventName"] not in ("INSERT", "MODIFY"):
            continue
        img = {k: _DES.deserialize(v) for k, v in rec["dynamodb"].get("NewImage", {}).items()}
        if img.get("gsi1pk") not in ("READING", "STATION"):
            continue
        vis = int(img.get("visibility_m", 99999))
        if vis >= ALERT_BELOW_M:
            continue
        cell = geohash(float(img["lat"]), float(img["lon"]), 5)
        watches = TABLE.query(KeyConditionExpression=Key("pk").eq(f"WCELL#{cell}"))["Items"]
        src = f"airport {img.get('icao')}" if img.get("source") == "airport" else "a KOHRA phone"
        for w in watches:
            wid = w["sk"].split("#", 1)[1]
            _SNS.publish(
                TopicArn=os.environ["ALERT_TOPIC"],
                Subject=f"KOHRA: fog wall on your route, {vis} m visibility",
                Message=(f"Fog wall on your route: visibility {vis} m, measured by {src}.\n"
                         f"Location: {float(img['lat']):.4f}, {float(img['lon']):.4f}\n"
                         f"Slow down before you reach it. Live view: {os.environ.get('APP_URL', '').rstrip('/')}/#/watch/{wid}"),
                MessageAttributes={"watch_id": {"DataType": "String", "StringValue": wid}},
            )
            sent += 1
    return {"sent": sent}
