import json
import boto3
import pytest
from moto import mock_aws
import common, metar, watch


def test_geohash_reference_value():
    assert common.geohash(57.64911, 10.40744, 11) == "u4pruydqqvj"


@pytest.mark.parametrize("raw,vis", [
    ("VIDP 190030Z 00000KT 0050 R28/0150N FG NSC 08/08 Q1018 NOSIG", 50),
    ("VILK 190030Z 27003KT 0400 FG VV/// 09/09 Q1017", 400),
    ("VABB 190030Z 09005KT 9999 FEW020 24/18 Q1014", 10000),
    ("VOBL 190030Z 09005KT CAVOK 18/12 Q1020", 10000),
])
def test_metar_visibility(raw, vis):
    assert metar.visibility_m(raw) == vis


def test_densify_and_route_hits():
    route = [[28.61, 77.21], [26.85, 80.95]]  # Delhi to Lucknow, straight line
    pts = watch.densify(route, 800)
    gaps = [watch._hav(a, b) for a, b in zip(pts, pts[1:])]
    assert max(gaps) <= 800 * 1.02 and pts[-1] == route[-1]
    mid = [(28.61 + 26.85) / 2, (77.21 + 80.95) / 2]
    hits = watch.along_route(route, [{"lat": mid[0], "lon": mid[1], "visibility_m": 90},
                                     {"lat": 19.07, "lon": 72.87, "visibility_m": 50}])
    assert len(hits) == 1 and 200 < hits[0]["route_km"] < 260


def _stream(vis, lat=27.0, lon=80.0):
    img = {"gsi1pk": {"S": "READING"}, "visibility_m": {"N": str(vis)},
           "lat": {"N": str(lat)}, "lon": {"N": str(lon)}, "source": {"S": "phone"}}
    return {"Records": [{"eventName": "INSERT", "dynamodb": {"NewImage": img}}]}


@mock_aws
def test_alert_fires_only_for_dense_fog_on_a_watched_cell(monkeypatch):
    ddb = boto3.client("dynamodb")
    ddb.create_table(TableName="kohra-test", BillingMode="PAY_PER_REQUEST",
                     KeySchema=[{"AttributeName": "pk", "KeyType": "HASH"}, {"AttributeName": "sk", "KeyType": "RANGE"}],
                     AttributeDefinitions=[{"AttributeName": "pk", "AttributeType": "S"}, {"AttributeName": "sk", "AttributeType": "S"}])
    topic = boto3.client("sns").create_topic(Name="kohra-alerts")["TopicArn"]
    monkeypatch.setenv("ALERT_TOPIC", topic)
    import importlib, alerts
    importlib.reload(common); importlib.reload(alerts)
    cell = common.geohash(27.0, 80.0, 5)
    common.TABLE.put_item(Item={"pk": f"WCELL#{cell}", "sk": "WATCH#abc"})
    assert alerts.handler(_stream(120), None)["sent"] == 1
    assert alerts.handler(_stream(600), None)["sent"] == 0
    assert alerts.handler(_stream(120, lat=19.0, lon=72.8), None)["sent"] == 0
