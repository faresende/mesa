#!/bin/sh
# Puts Mesa itself live after an approved merge. Runs in a fresh clone, from "deploy" in the computer's config file.
# Needs SUPABASE_PROJECT_REF, SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY, and MESA_CHECKOUT: the folder this computer runs Mesa's program from.
# Optional OUTPOST_URL enables Run: keep it in the configured deploy command too (docs/run.md).
# If your Cloudflare sign-in reaches more than one account, also set CLOUDFLARE_ACCOUNT_ID.
set -eu
: "${SUPABASE_PROJECT_REF:?}" "${SUPABASE_URL:?}" "${SUPABASE_PUBLISHABLE_KEY:?}" "${MESA_CHECKOUT:?}"
config=wrangler.jsonc
if [ -f "$MESA_CHECKOUT/wrangler.local.jsonc" ]; then cp "$MESA_CHECKOUT/wrangler.local.jsonc" .; config=wrangler.local.jsonc; fi
npm ci --silent
npm run build
# The page reads what the database change adds, so the database goes first.
npx supabase db push --remote="$SUPABASE_PROJECT_REF" --yes
npx supabase functions deploy mcp push --no-verify-jwt --remote="$SUPABASE_PROJECT_REF" --yes
npx wrangler deploy -c "$config"
# The program notices that its file changed, and starts again.
git -C "$MESA_CHECKOUT" pull --quiet --ff-only
