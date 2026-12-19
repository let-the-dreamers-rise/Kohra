"""Run all of KOHRA locally with no AWS account: moto stands in for DynamoDB, S3 and SNS.

    python scripts/local.py --model /path/to/depth_anything_v2_vits.onnx   # then open http://localhost:8787
"""
from __future__ import annotations
import argparse, json, os, sys, threading, time
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from urllib.parse import urlparse, parse_qs

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT / "backend" / "src"))
os.environ.update(AWS_DEFAULT_REGION="ap-south-1", AWS_ACCESS_KEY_ID="local", AWS_SECRET_ACCESS_KEY="local",
                  TABLE_NAME="kohra", DATA_BUCKET="kohra-data", MODEL_BUCKET="kohra-data",
                  MODEL_KEY="models/depth_anything_v2_vits.onnx", APP_URL="http://localhost:8787")

from moto import mock_aws  # noqa: E402

mock = mock_aws()
mock.start()
import boto3  # noqa: E402

ddb = boto3.client("dynamodb")
ddb.create_table(
    TableName="kohra", BillingMode="PAY_PER_REQUEST",
    AttributeDefinitions=[{"AttributeName": n, "AttributeType": t} for n, t in
                          [("pk", "S"), ("sk", "S"), ("gsi1pk", "S"), ("gsi1sk", "N")]],
    KeySchema=[{"AttributeName": "pk", "KeyType": "HASH"}, {"AttributeName": "sk", "KeyType": "RANGE"}],
    GlobalSecondaryIndexes=[{"IndexName": "recent", "Projection": {"ProjectionType": "ALL"},
                             "KeySchema": [{"AttributeName": "gsi1pk", "KeyType": "HASH"},
                                           {"AttributeName": "gsi1sk", "KeyType": "RANGE"}]}])
boto3.client("s3").create_bucket(Bucket="kohra-data", CreateBucketConfiguration={"LocationConstraint": "ap-south-1"})
os.environ["ALERT_TOPIC"] = boto3.client("sns").create_topic(Name="kohra-alerts")["TopicArn"]

import measure, metar, radar, watch  # noqa: E402

ROUTES = {("POST", "/api/measure"): measure.handler, ("GET", "/api/radar"): radar.handler,
          ("POST", "/api/watch"): watch.handler}


class H(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=str(ROOT / "web" / "dist"), **k)

    def _api(self, method):
        u = urlparse(self.path)
        fn = ROUTES.get((method, u.path))
        params = None
        if not fn and u.path.startswith("/api/watch/"):
            fn, params = watch.handler, {"id": u.path.rsplit("/", 1)[1]}
        if not fn:
            return False
        n = int(self.headers.get("content-length") or 0)
        ev = {"body": self.rfile.read(n).decode() if n else None, "requestContext": {"http": {"method": method}},
              "queryStringParameters": {k: v[0] for k, v in parse_qs(u.query).items()}, "pathParameters": params}
        out = fn(ev, None)
        self.send_response(out["statusCode"]); self.send_header("content-type", "application/json"); self.end_headers()
        self.wfile.write(out["body"].encode())
        return True

    def do_GET(self):
        if not self._api("GET"):
            super().do_GET()

    def do_POST(self):
        if not self._api("POST"):
            self.send_error(404)


def poll_metar():
    while True:
        try:
            print("metar:", metar.handler({}, None))
        except Exception as e:  # network may be offline locally
            print("metar skipped:", e)
        time.sleep(600)


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--model", required=True)
    ap.add_argument("--port", type=int, default=8787)
    a = ap.parse_args()
    boto3.client("s3").upload_file(a.model, "kohra-data", os.environ["MODEL_KEY"])
    threading.Thread(target=poll_metar, daemon=True).start()
    print(f"KOHRA local: http://localhost:{a.port}")
    ThreadingHTTPServer(("0.0.0.0", a.port), H).serve_forever()
