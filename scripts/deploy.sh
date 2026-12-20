#!/usr/bin/env bash
# Deploy KOHRA to your AWS account: stack, depth model, web app, CloudFront.
#   AWS credentials come from the usual AWS CLI sources (env vars, profile, SSO).
#   scripts/deploy.sh [path/to/depth_anything_v2_vits.onnx]   (downloads the model when no path is given)
set -euo pipefail
cd "$(dirname "$0")/.."
MODEL_URL=https://github.com/fabio-sim/Depth-Anything-ONNX/releases/download/v2.0.0/depth_anything_v2_vits.onnx
MODEL=${1:-/tmp/depth_anything_v2_vits.onnx}
[ -f "$MODEL" ] || curl -fsSL -o "$MODEL" "$MODEL_URL"
REGION=${AWS_REGION:-ap-south-1}
STACK=${STACK:-kohra}
export AWS_DEFAULT_REGION=$REGION

ACCOUNT=$(aws sts get-caller-identity --query Account --output text)
ARTIFACTS=kohra-artifacts-$ACCOUNT-$REGION
aws s3api head-bucket --bucket "$ARTIFACTS" 2>/dev/null ||
  aws s3api create-bucket --bucket "$ARTIFACTS" --create-bucket-configuration LocationConstraint="$REGION" >/dev/null

if [ ! -d backend/layer/python ]; then
  pip install -q -t backend/layer/python -r backend/layer/requirements.txt \
    --platform manylinux_2_28_x86_64 --python-version 3.12 --implementation cp --only-binary=:all:
fi

out() {
  aws cloudformation describe-stacks --stack-name "$STACK" \
    --query "Stacks[0].Outputs[?OutputKey=='$1'].OutputValue" --output text 2>/dev/null || true
}

deploy() {
  aws cloudformation package --template-file backend/template.yaml --s3-bucket "$ARTIFACTS" \
    --output-template-file backend/packaged.yaml >/dev/null
  aws cloudformation deploy --template-file backend/packaged.yaml --stack-name "$STACK" \
    --capabilities CAPABILITY_IAM CAPABILITY_AUTO_EXPAND --no-fail-on-empty-changeset \
    --parameter-overrides "AppUrl=$1" "UseCdn=${USE_CDN:-false}"
}

deploy "$(out AppUrl)"
APP=$(out AppUrl)
deploy "$APP"   # second pass writes the app address into the alert emails

DATA=$(out DataBucketName)
aws s3api head-object --bucket "$DATA" --key models/depth_anything_v2_vits.onnx >/dev/null 2>&1 ||
  aws s3 cp "$MODEL" "s3://$DATA/models/depth_anything_v2_vits.onnx" --only-show-errors

(cd web && npm ci --silent && npm run build --silent)
aws s3 sync web/dist "s3://$(out WebBucketName)" --delete --only-show-errors
DIST=$(out DistributionId)
[ -n "$DIST" ] && [ "$DIST" != "None" ] && aws cloudfront create-invalidation --distribution-id "$DIST" --paths '/*' >/dev/null

echo "KOHRA is live at $APP"
