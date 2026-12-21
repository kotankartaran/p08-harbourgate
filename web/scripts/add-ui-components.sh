#!/usr/bin/env bash
# Installs the nine Aceternity UI components this site uses into components/ui/.
# Run from anywhere:  bash web/scripts/add-ui-components.sh
#
# Already have them in another project (for example ~/Desktop/p08-site)? You can copy instead:
#   cp ~/Desktop/p08-site/components/ui/*.tsx web/components/ui/
set -euo pipefail
cd "$(dirname "$0")/.."

COMPONENTS="3d-card terminal world-map liquid-glass text-flipping-board floating-dock following-pointer encrypted-text background-cubes-grid"

for c in $COMPONENTS; do
  echo "==> $c"
  npx shadcn@latest add "https://ui.aceternity.com/registry/${c}.json" --yes --overwrite
done

echo
echo "Done. Components are in web/components/ui/. Run: npm run dev"
