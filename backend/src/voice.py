"""POST /speak: hands-free driver alert in Hindi or English via Amazon Polly (neural), cached in S3."""
from __future__ import annotations
import base64, hashlib, os
import boto3
from common import body, resp

_POLLY = boto3.client("polly")
_S3 = boto3.client("s3")
VOICES = {"hi": ("Kajal", "hi-IN"), "en": ("Kajal", "en-IN")}


def handler(event, _ctx):
    b = body(event)
    text = str(b.get("text", ""))[:300]
    voice, lang = VOICES.get(b.get("lang", "en"), VOICES["en"])
    key = "voice/" + hashlib.sha1(f"{voice}{lang}{text}".encode()).hexdigest() + ".mp3"
    bucket = os.environ["DATA_BUCKET"]
    try:
        audio = _S3.get_object(Bucket=bucket, Key=key)["Body"].read()
    except _S3.exceptions.NoSuchKey:
        audio = _POLLY.synthesize_speech(Text=text, VoiceId=voice, LanguageCode=lang, Engine="neural",
                                         OutputFormat="mp3")["AudioStream"].read()
        _S3.put_object(Bucket=bucket, Key=key, Body=audio, ContentType="audio/mpeg")
    return resp(200, {"audio": base64.b64encode(audio).decode()})
