"""POST /measure: one phone frame + gyro pitch -> visibility, stored as a fog-radar reading."""
from __future__ import annotations
import base64, os, uuid
import boto3
import kohra_engine as K
from common import TABLE, body, geohash, now, resp, to_dec

_S3 = boto3.client("s3")
_MODEL_PATH = "/tmp/dav2s.onnx"
_depth = None


def _model() -> K.DepthModel:
    global _depth
    if _depth is None:
        if not os.path.exists(_MODEL_PATH):
            _S3.download_file(os.environ["MODEL_BUCKET"], os.environ["MODEL_KEY"], _MODEL_PATH)
        _depth = K.DepthModel(_MODEL_PATH)
    return _depth


def handler(event, _ctx):
    b = body(event)
    try:
        raw = base64.b64decode(b["image"].split(",")[-1])
        img = K.load_image(raw)
    except Exception:
        return resp(400, {"ok": False, "reason": "could not read the photo; try another image"})
    r = K.measure(img, _model(), height_m=float(b.get("height_m", 1.3)),
                  pitch_deg=float(b.get("pitch_deg", 4.0)), hfov_deg=float(b.get("hfov_deg", 65.0)))
    if not r["ok"]:
        return resp(422, r)
    lat, lon = b.get("lat"), b.get("lon")
    if lat is not None and lon is not None:
        rid = uuid.uuid4().hex[:12]
        ts = now()
        cell = geohash(float(lat), float(lon), 5)
        if b.get("share_photo"):
            key = f"frames/{cell}/{ts}-{rid}.jpg"
            _S3.put_object(Bucket=os.environ["DATA_BUCKET"], Key=key, Body=raw, ContentType="image/jpeg")
            r["photo_key"] = key
        TABLE.put_item(Item=to_dec({
            "pk": f"CELL#{cell}", "sk": f"{ts}#{rid}", "type": "reading", "source": "phone",
            "lat": float(lat), "lon": float(lon), "gh6": geohash(float(lat), float(lon), 6),
            "ts": ts, "ttl": ts + 6 * 3600, "heading": b.get("heading"),
            "visibility_m": r["visibility_m"], "beta": r["beta_per_m"], "fog_class": r["fog_class"],
            "mode": b.get("mode", "road"), "gsi1pk": "READING", "gsi1sk": ts,
        }))
        r["reading_id"] = rid
        r["cell"] = cell
    return resp(200, r)
