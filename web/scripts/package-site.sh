#!/usr/bin/env bash
# Builds the static site and packs it as p08-site.tar.gz for the web server.
#   bash web/scripts/package-site.sh
# Then upload p08-site.tar.gz somewhere the web server can download it
# (for example as a GitHub Release asset) and on p08-web run:
#   sudo p08-deploy-site <url-of-p08-site.tar.gz>
set -euo pipefail
cd "$(dirname "$0")/.."

if [ ! -f components/ui/terminal.tsx ]; then
  echo "UI components missing. Run: bash scripts/add-ui-components.sh"; exit 1
fi
if grep -q "STAND-IN" components/ui/*.tsx 2>/dev/null; then
  echo "Warning: stand-in components found in components/ui. Replace them with the real ones first."
fi

npm run build
tar -czf ../p08-site.tar.gz -C out .
echo "Created $(cd .. && pwd)/p08-site.tar.gz ($(du -h ../p08-site.tar.gz | cut -f1))"
