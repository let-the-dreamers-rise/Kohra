# KOHRA architecture

```mermaid
flowchart LR
  subgraph Phone["Phone browser (no app install)"]
    CAM[Camera frame] --> SEE[WebGL see-through<br/>dark-channel dehaze, 60 fps]
    GYRO[Gyroscope tilt + phone height] --> RULER[Distance ruler + fog wall]
  end
  Phone -- "HTTPS" --> APIGW[API Gateway HTTP API]
  APIGW -- "/ (app)" --> WEB[Lambda: web] --> S3W[(S3 web bucket)]
  APIGW --> M[Lambda: measure<br/>Depth Anything V2 ONNX + Koschmieder fit]
  APIGW --> R[Lambda: radar]
  APIGW --> W[Lambda: watch]
  APIGW --> V[Lambda: speak]
  M -- model at cold start --> S3D[(S3 data bucket)]
  M -- reading, 6 h TTL --> DDB[(DynamoDB single table<br/>GSI recent, TTL, stream)]
  EB[EventBridge every 10 min] --> MT[Lambda: METAR<br/>45 Indian airports] --> DDB
  R --> DDB
  W --> DDB
  W -- subscribe with filter --> SNS[Amazon SNS]
  DDB -- stream: visibility < 200 m --> AL[Lambda: alerts] --> SNS --> EMAIL[Driver's email]
  V --> POLLY[Amazon Polly neural<br/>Kajal, Hindi + English] --> S3D
```

| Piece | AWS service | Why this one |
|---|---|---|
| Visibility engine | Lambda (3 GB, Python 3.12, ONNX Runtime layer) | A 25M-parameter depth model plus the fit run in about two seconds warm, and cost nothing when no one is driving. |
| Model weights | S3 | 99 MB model is pulled to `/tmp` once per warm container, so the layer stays under Lambda's size cap. |
| Fog radar | DynamoDB, geohash cells, GSI `recent`, TTL | One query per map refresh; old readings delete themselves after 6 h (airports after 72 h). |
| Ground truth | EventBridge + Lambda | Airport METAR visibility is the instrument reading KOHRA is checked against, every 10 minutes. |
| Fog Ahead alerts | DynamoDB Streams + Lambda + SNS | A dense-fog reading wakes only the trips whose route crosses that geohash cell, with an SNS filter policy per trip. |
| Voice | Polly neural (Kajal) + S3 cache | Hands-free warnings in Hindi and English; each phrase is synthesised once. |
| Delivery | API Gateway + a small web Lambda reading S3 (CloudFront with Origin Access Control when `USE_CDN=true`) | One HTTPS origin for the app and `/api/*`, so phone camera and gyroscope permissions work. New AWS accounts must be verified before they can create CloudFront distributions, so the live demo uses the Lambda path. |
| Infrastructure | AWS SAM (`backend/template.yaml`) | One `sam deploy` builds all of it in `ap-south-1` (Mumbai). |

Data kept: a reading stores the visibility, the fit's uncertainty band, the geohash cell and the time. The photo is stored only when the user ticks "share frame", and S3 deletes it after 7 days.
