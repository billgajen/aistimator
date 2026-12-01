#!/usr/bin/env bash
# T-223 (D7): deploy the web app to production, then tell IndexNow which
# addresses to read again.
#
# Run from anywhere:  bash scripts/deploy-web.sh
#
# 1. The deploy: `npx vercel deploy --prod --yes` from the repo root, as every
#    web deploy is made. If it fails, the script stops here and nothing is sent.
# 2. The ping: scripts/indexnow-ping.mjs sends the live sitemap's addresses to
#    IndexNow. It needs INDEXNOW_KEY (in your shell, or in apps/web/.env.local),
#    the same value the web app has in Vercel. With no key it sends nothing and
#    says so. A ping that does not go through never undoes the deploy: the
#    deploy is done, and the script says the ping was not sent.
#
# It deploys the web app only. A ticket that also has a migration or a worker
# deploy does those first, in the ticket's order.
set -euo pipefail

cd "$(dirname "$0")/.."

echo "Deploying the web app to production..."
npx vercel deploy --prod --yes

echo "The deploy went through. Telling IndexNow..."
if ! node scripts/indexnow-ping.mjs; then
  echo "The deploy is done. The IndexNow ping was NOT sent (see the line above). To try again: node scripts/indexnow-ping.mjs"
fi
