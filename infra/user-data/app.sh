#!/bin/bash
# Project 08 - EC2 user data for p08-app (Amazon Linux 2023, private subnet).
# Paste into: Launch instance -> Advanced details -> User data.
#
# Needs: IAM role p08-app-role attached, S3 gateway endpoint on p08-rt-private,
# and app.py + config.json uploaded to s3://BUCKET/app/.
# Python 3 and the AWS CLI are pre-installed on Amazon Linux 2023, so nothing
# is downloaded from the internet (this subnet has no internet route).
set -euxo pipefail

BUCKET="p08-config-kotankartaran"
REGION="ap-southeast-2"

useradd --system --home-dir /var/lib/p08 --shell /sbin/nologin p08 || true
mkdir -p /opt/p08 /var/lib/p08
chown p08:p08 /var/lib/p08

aws s3 cp "s3://${BUCKET}/app/app.py" /opt/p08/app.py --region "$REGION"
aws s3 cp "s3://${BUCKET}/app/config.json" /opt/p08/config.json --region "$REGION"
chmod 644 /opt/p08/app.py /opt/p08/config.json

cat > /etc/systemd/system/p08-app.service <<'UNIT_EOF'
# Project 08 - app tier service (p08-app, private subnet)
[Unit]
Description=Project 08 private app tier (port 5000)
After=network-online.target
Wants=network-online.target

[Service]
User=p08
Group=p08
WorkingDirectory=/opt/p08
Environment=HOME=/var/lib/p08
ExecStart=/usr/bin/python3 /opt/p08/app.py
Restart=on-failure
RestartSec=3

# Sandboxing: the service can only write to its own data folder
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
ReadWritePaths=/var/lib/p08
PrivateTmp=true
ProtectKernelTunables=true
ProtectKernelModules=true
ProtectControlGroups=true
RestrictSUIDSGID=true
LockPersonality=true

[Install]
WantedBy=multi-user.target
UNIT_EOF

systemctl daemon-reload
systemctl enable --now p08-app

# Quick self-test (visible in /var/log/cloud-init-output.log)
sleep 2
curl -s http://127.0.0.1:5000/health || true
