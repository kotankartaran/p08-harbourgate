#!/bin/bash
# Run on p08-app (private server) to install the new app.py from S3, with automatic rollback.
#   sudo bash update-app.sh          (or paste the one-liner from DEPLOY-REALTIME.md)
set -euo pipefail
[ "$(id -u)" = 0 ] || { echo "Run with sudo"; exit 1; }
BUCKET="p08-config-kotankartaran"; REGION="ap-southeast-2"
STAMP="$(date +%Y%m%d-%H%M%S)"
cp /opt/p08/app.py "/opt/p08/app.py.before-$STAMP"
cp /opt/p08/config.json "/opt/p08/config.json.before-$STAMP"
aws s3 cp "s3://${BUCKET}/app/app.py" /opt/p08/app.py --region "$REGION"
aws s3 cp "s3://${BUCKET}/app/config.json" /opt/p08/config.json --region "$REGION"
chmod 644 /opt/p08/app.py /opt/p08/config.json
systemctl restart p08-app
sleep 3
if curl -sf http://127.0.0.1:5000/health >/dev/null && curl -sf http://127.0.0.1:5000/compliance >/dev/null; then
  echo "p08-app updated and healthy. Scheduled checks start in about 20 seconds, then every 5 minutes."
else
  echo "New version did not start - rolling back"
  cp "/opt/p08/app.py.before-$STAMP" /opt/p08/app.py
  cp "/opt/p08/config.json.before-$STAMP" /opt/p08/config.json
  systemctl restart p08-app
  journalctl -u p08-app -n 20 --no-pager
  exit 1
fi
