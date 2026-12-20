"""Serves the web app from the web bucket through API Gateway, so KOHRA has an HTTPS address
without CloudFront (new AWS accounts must be verified before they can create distributions)."""
import base64
import mimetypes
import os

import boto3

s3 = boto3.client("s3")
BUCKET = os.environ["WEB_BUCKET"]
TEXT = ("text/", "application/javascript", "application/json", "application/manifest+json", "image/svg+xml")
mimetypes.add_type("application/manifest+json", ".webmanifest")
mimetypes.add_type("application/javascript", ".js")


def handler(event, _ctx):
    path = event.get("rawPath", "/")
    stage = event.get("requestContext", {}).get("stage", "")
    if stage and stage != "$default" and path.rstrip("/") == f"/{stage}":
        if not path.endswith("/"):  # relative asset paths need the trailing slash
            return {"statusCode": 301, "headers": {"location": f"/{stage}/"}}
        path = "/"
    elif stage and stage != "$default" and path.startswith(f"/{stage}/"):
        path = path[len(stage) + 1:]
    key = path.lstrip("/") or "index.html"
    try:
        obj = s3.get_object(Bucket=BUCKET, Key=key)
    except s3.exceptions.NoSuchKey:
        key, obj = "index.html", s3.get_object(Bucket=BUCKET, Key="index.html")
    ctype = mimetypes.guess_type(key)[0] or "application/octet-stream"
    body = obj["Body"].read()
    cache = "no-cache" if key in ("index.html", "sw.js") else "public, max-age=31536000, immutable" if key.startswith("assets/") else "public, max-age=3600"
    headers = {"content-type": ctype, "cache-control": cache}
    if ctype.startswith(TEXT):
        return {"statusCode": 200, "headers": headers, "body": body.decode("utf-8")}
    return {"statusCode": 200, "headers": headers, "body": base64.b64encode(body).decode(), "isBase64Encoded": True}
