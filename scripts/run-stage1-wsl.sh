#!/usr/bin/env bash
# SPDX-License-Identifier: Apache-2.0
# Runs official check_partner.mjs and Stage 1 conformance/check_site.mjs (Chrome 159)
# against local Site A (127.0.0.1:8080) and Site B (localhost:8081), or against live HTTPS URLs.
set -euo pipefail

MODE="${1:-local}"
AW="/mnt/c/Users/josef/.gemini/antigravity-cli/scratch/open-agentic-web/agentic-web"
PROJ="/mnt/c/Users/josef/.gemini/antigravity-cli/scratch/open-agentic-web/only-these-seconds"

cd "$AW"

if [ "$MODE" = "local" ]; then
  node skills/agentify-website/scripts/serve_site.mjs "$PROJ/site-a" --port 8080 --open-as 127.0.0.1 > /tmp/ots_a.log 2>&1 &
  PIDA=$!
  node skills/agentify-website/scripts/serve_site.mjs "$PROJ/site-b" --port 8081 --open-as localhost > /tmp/ots_b.log 2>&1 &
  PIDB=$!
  trap 'kill $PIDA $PIDB 2>/dev/null || true' EXIT
  sleep 2

  echo "=== CHECK_PARTNER: SITE B FROM SITE A ==="
  node skills/agentify-website/scripts/check_partner.mjs http://localhost:8081/harborlight_studio --origin http://127.0.0.1:8080

  echo ""
  echo "=== CHECK_PARTNER: SITE A FROM SITE B ==="
  node skills/agentify-website/scripts/check_partner.mjs http://127.0.0.1:8080/narrator_vault --origin http://localhost:8081

  echo ""
  echo "=== STAGE 1 CONFORMANCE: SITE A (http://127.0.0.1:8080/) ==="
  node conformance/check_site.mjs http://127.0.0.1:8080/ --local-site

  echo ""
  echo "=== STAGE 1 CONFORMANCE: SITE B (http://localhost:8081/) ==="
  node conformance/check_site.mjs http://localhost:8081/ --local-site
else
  SITE_A_URL="${2:?Provide live Site A URL}"
  SITE_B_URL="${3:?Provide live Site B URL}"
  echo "=== LIVE CHECK_PARTNER: SITE B FROM SITE A ==="
  node skills/agentify-website/scripts/check_partner.mjs "${SITE_B_URL%/}/harborlight_studio" --origin "${SITE_A_URL%/}"
  echo ""
  echo "=== LIVE STAGE 1 CONFORMANCE: SITE A ($SITE_A_URL) ==="
  node conformance/check_site.mjs "$SITE_A_URL"
  echo ""
  echo "=== LIVE STAGE 1 CONFORMANCE: SITE B ($SITE_B_URL) ==="
  node conformance/check_site.mjs "$SITE_B_URL"
fi
