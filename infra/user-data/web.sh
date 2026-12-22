#!/bin/bash
# Project 08 - EC2 user data for p08-web (Amazon Linux 2023, public subnet).
# Paste into: Launch instance -> Advanced details -> User data.
#
# BEFORE LAUNCHING: set APP_PRIVATE_IP below to the private IP of p08-app
# (launch p08-app first and copy its private IPv4 address, 10.0.2.x).
# Optional: set SITE_URL to a .tar.gz of the built website (web/out) to deploy it at boot.
set -euxo pipefail

APP_PRIVATE_IP="10.0.2.61"
SITE_URL=""

dnf install -y nginx

# --- Nginx config (same as infra/nginx/nginx.conf) -------------------------
cat > /etc/nginx/nginx.conf <<'NGINX_EOF'
# Project 08 - Nginx on the web tier (p08-web, public subnet).
# Replaces /etc/nginx/nginx.conf on Amazon Linux 2023.
# Before use: replace APP_PRIVATE_IP with the app server's private IP (10.0.2.x),
# or run:  sudo p08-set-app-ip 10.0.2.x

user nginx;
worker_processes auto;
error_log /var/log/nginx/error.log notice;
pid /run/nginx.pid;
include /usr/share/nginx/modules/*.conf;

events {
    worker_connections 1024;
}

http {
    include       /etc/nginx/mime.types;
    default_type  application/octet-stream;

    log_format main '$remote_addr [$time_local] "$request" $status $body_bytes_sent "$http_user_agent"';
    access_log /var/log/nginx/access.log main;

    # Live threat feed: every request is also sent (UDP, this machine only) to the
    # gatehouse relay, which classifies blocked and probing requests.
    log_format threat escape=json '{"ip":"$remote_addr","m":"$request_method","u":"$request_uri","s":$status,"b":$body_bytes_sent,"ua":"$http_user_agent"}';
    access_log syslog:server=127.0.0.1:5140,tag=p08gate,nohostname threat;

    sendfile on;
    keepalive_timeout 30;

    # --- Hardening ---------------------------------------------------
    server_tokens off;                 # hide the Nginx version
    client_body_timeout 10s;
    client_header_timeout 10s;

    # Rate limits: 10 req/s per visitor on /api, 2 per minute on Run checks,
    # at most 4 live-event streams per visitor
    limit_req_zone $binary_remote_addr zone=api:10m rate=10r/s;
    limit_req_zone $binary_remote_addr zone=checks:10m rate=2r/m;
    limit_conn_zone $binary_remote_addr zone=sse:10m;
    limit_req_status 429;
    limit_conn_status 429;

    upstream p08_app {
        server APP_PRIVATE_IP:5000;
        keepalive 8;
    }

    server {
        listen 80 default_server;
        listen [::]:80 default_server;
        server_name _;

        root /usr/share/nginx/html/p08;
        index index.html;

        # Security headers on every response.
        # 'unsafe-inline' is required by the Next.js static export (inline bootstrap scripts and styles).
        # connect-src allows the browser reachability test on ports 5000/3306/8080 of this same host.
        # frame-src 'self' allows only our own isolated map page (/embed/) to be framed.
        add_header Content-Security-Policy "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self' http://$host:5000 http://$host:3306 http://$host:8080; frame-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'" always;
        add_header X-Frame-Options "DENY" always;
        add_header X-Content-Type-Options "nosniff" always;
        add_header Referrer-Policy "no-referrer" always;
        add_header Permissions-Policy "camera=(), microphone=(), geolocation=()" always;

        # Static site (Next.js export): /console -> /console.html
        location / {
            limit_except GET { deny all; }      # GET and HEAD only
            try_files $uri $uri.html $uri/ =404;
        }

        # Third-party live map (VesselFinder) lives on its own page with its own,
        # narrow policy: only VesselFinder scripts and frames, only framed by us.
        location ^~ /embed/ {
            limit_except GET { deny all; }
            try_files $uri =404;
            add_header Content-Security-Policy "default-src 'none'; script-src 'unsafe-inline' https://www.vesselfinder.com https://*.vesselfinder.com; frame-src https://www.vesselfinder.com https://*.vesselfinder.com; style-src 'unsafe-inline'; img-src https: data:; frame-ancestors 'self'; base-uri 'none'; form-action 'none'" always;
            add_header X-Frame-Options "SAMEORIGIN" always;
            add_header X-Content-Type-Options "nosniff" always;
            add_header Referrer-Policy "strict-origin-when-cross-origin" always;
        }

        # Run checks: POST only, 2 per minute per visitor
        location = /api/checks/run {
            limit_req zone=checks burst=1 nodelay;
            limit_except POST { deny all; }
            client_max_body_size 1k;
            proxy_pass http://p08_app/checks/run;
            proxy_http_version 1.1;
            proxy_set_header Connection "";
            proxy_set_header X-Forwarded-For $remote_addr;
            proxy_set_header X-P08-Via nginx;
            proxy_connect_timeout 3s;
            proxy_read_timeout 60s;
        }

        # Live events pushed from the private app (Server-Sent Events): no buffering, long reads
        location = /api/events/stream {
            limit_conn sse 4;
            limit_except GET { deny all; }
            proxy_pass http://p08_app/events/stream;
            proxy_http_version 1.1;
            proxy_set_header Connection "";
            proxy_set_header X-Forwarded-For $remote_addr;
            proxy_set_header X-P08-Via nginx;
            proxy_buffering off;
            proxy_cache off;
            proxy_connect_timeout 3s;
            proxy_read_timeout 3600s;
        }

        # Live ships (yesterday's route, still used as a fallback)
        location = /api/ais {
            limit_req zone=api burst=20 nodelay;
            limit_except GET { deny all; }
            proxy_pass http://127.0.0.1:5100/ais;
            proxy_http_version 1.1;
            proxy_set_header Connection "";
            proxy_connect_timeout 2s;
            proxy_read_timeout 5s;
        }

        # Gatehouse relay on this server: ships per region, ports, sea conditions, threat feed
        location ^~ /api/gate/ {
            limit_req zone=api burst=20 nodelay;
            limit_except GET { deny all; }
            proxy_pass http://127.0.0.1:5100/;
            proxy_http_version 1.1;
            proxy_set_header Connection "";
            proxy_connect_timeout 2s;
            proxy_read_timeout 5s;
        }

        # Everything else under /api: read-only, rate limited, /api prefix stripped
        location /api/ {
            limit_req zone=api burst=20 nodelay;
            limit_except GET { deny all; }
            client_max_body_size 1k;
            proxy_pass http://p08_app/;
            proxy_http_version 1.1;
            proxy_set_header Connection "";
            proxy_set_header X-Forwarded-For $remote_addr;
            proxy_set_header X-P08-Via nginx;
            proxy_connect_timeout 3s;
            proxy_read_timeout 30s;
        }
    }
}
NGINX_EOF
sed -i "s/APP_PRIVATE_IP/${APP_PRIVATE_IP}/" /etc/nginx/nginx.conf

# --- Placeholder page until the site is deployed ---------------------------
mkdir -p /usr/share/nginx/html/p08
cat > /usr/share/nginx/html/p08/index.html <<'HTML_EOF'
<!doctype html><html><head><meta charset="utf-8"><title>Project 08</title></head>
<body style="font-family:system-ui;background:#000;color:#fff;display:grid;place-items:center;height:100vh;margin:0">
<div><h1>Project 08 web tier is running</h1><p>The website has not been deployed yet. Run: sudo p08-deploy-site &lt;tarball-url&gt;</p></div>
</body></html>
HTML_EOF

# --- Helper: deploy the built site from a .tar.gz URL ------------------------
cat > /usr/local/bin/p08-deploy-site <<'DEPLOY_EOF'
#!/bin/bash
# Usage: sudo p08-deploy-site https://.../p08-site.tar.gz
set -euo pipefail
URL="${1:?usage: p08-deploy-site <url-of-p08-site.tar.gz>}"
TMP="$(mktemp -d)"
curl -fsSL "$URL" -o "$TMP/site.tar.gz"
mkdir "$TMP/site"
tar -xzf "$TMP/site.tar.gz" -C "$TMP/site"
test -f "$TMP/site/index.html" || { echo "index.html not found at the top of the archive"; exit 1; }
rm -rf /usr/share/nginx/html/p08.old
mv /usr/share/nginx/html/p08 /usr/share/nginx/html/p08.old
mv "$TMP/site" /usr/share/nginx/html/p08
chmod -R a+rX /usr/share/nginx/html/p08
rm -rf "$TMP"
echo "Deployed. Previous version kept in /usr/share/nginx/html/p08.old"
DEPLOY_EOF
chmod +x /usr/local/bin/p08-deploy-site

# --- Helper: change the app server IP later ------------------------------------
cat > /usr/local/bin/p08-set-app-ip <<'SETIP_EOF'
#!/bin/bash
# Usage: sudo p08-set-app-ip 10.0.2.x
set -euo pipefail
IP="${1:?usage: p08-set-app-ip <app-private-ip>}"
sed -i -E "s/server [0-9A-Za-z_.]+:5000;/server ${IP}:5000;/" /etc/nginx/nginx.conf
nginx -t && systemctl reload nginx && echo "Nginx now forwards /api to ${IP}:5000"
SETIP_EOF
chmod +x /usr/local/bin/p08-set-app-ip

nginx -t
systemctl enable --now nginx

if [ -n "$SITE_URL" ]; then
  /usr/local/bin/p08-deploy-site "$SITE_URL" || echo "Site deploy failed; placeholder page kept"
fi
