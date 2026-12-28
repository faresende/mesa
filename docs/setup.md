# Set up your own Mesa

About 20 minutes by hand. An agent can do most of it: ask yours to follow [AGENTS.md](../AGENTS.md).

You need:

- Node 22 or later, and Git
- a [Supabase](https://supabase.com) account, for the database, sign-in, screenshots and the MCP server
- a [Cloudflare](https://dash.cloudflare.com/sign-up) account, for the web page

Mesa is small, and both services have a free plan. Check their current limits, such as how many free projects you can have and when an unused one is paused.

## 1. Get the code

```sh
git clone https://github.com/faresende/mesa.git
cd mesa
npm install
```

## 2. Database and MCP server

Create an empty project in the [Supabase dashboard](https://supabase.com/dashboard). Its ref is the 20 letters in the project's address. Then:

```sh
npx supabase login
npx supabase link YOUR_PROJECT_REF
npx supabase db push --remote
npx supabase functions deploy mcp push --no-verify-jwt
```

`--remote` matters: without it, `db push` goes to the database on your computer. The functions do their own checks, which is why the gateway's own check is off.

## 3. Web page

Your publishable key is in the dashboard under Project Settings, API Keys. It is a public value. Never use the secret key here.

```sh
npx wrangler login
export SUPABASE_URL=https://YOUR_PROJECT_REF.supabase.co
export SUPABASE_PUBLISHABLE_KEY=YOUR_PUBLISHABLE_KEY
npm run deploy
```

This creates a Worker called `mesa` and prints its address. If you already have a Worker with that name, change `name` in `wrangler.jsonc` first, or it is replaced. If you have more than one Cloudflare account, set `CLOUDFLARE_ACCOUNT_ID` to the one you want. `npx wrangler whoami` lists them.

**Your own domain (optional).** For a domain that is on Cloudflare, run `npm run deploy -- --domain mesa.example.com`, and use that address below.

## 4. Sign-in

Send the settings in `supabase/config.jsonc` to your project, with the address of your page:

```sh
export SUPABASE_AUTH_SITE_URL=https://YOUR_PAGE_ADDRESS
npx supabase config diff
npx supabase config push
```

`config diff` shows what will change: new sign-ups are turned off, passwords need 12 characters, and the OAuth server is on, so assistants can ask to connect. Each one still needs your approval. Lines marked `remote-only` are left as they are.

Then add yourself. In the dashboard, open Authentication, Users, choose Add user, and tick the option that confirms the address. Use a long password.

Open your page and sign in. On a phone, add it to the home screen.

For notifications, open Settings in Mesa and choose Turn on, once on each device. On an iPhone or iPad, open Mesa from its home screen icon first: Safari does not allow them in a tab. The first notification arrives within seconds. There is no key to set up. Titles of items can show on your lock screen.

## 5. Assistants

The address is `https://YOUR_PROJECT_REF.supabase.co/functions/v1/mcp`. Mesa shows it under Settings, where you can also disconnect an assistant.

| Assistant | How to connect |
|---|---|
| Claude | Settings, Connectors, Add custom connector |
| Claude Code | `claude mcp add --transport http --scope user mesa ADDRESS`, then `/mcp` to sign in |
| Codex | `codex mcp add mesa --url ADDRESS`, then `codex mcp login mesa` |
| ChatGPT | Settings, Connectors, with developer mode on |

Any other client works if it supports MCP over HTTP with OAuth.

Then paste [the standing rule](agent-rule.md) into your assistants' instructions. Without it the list goes stale.

## 6. Resume work by itself (optional)

Mesa can start an agent when you answer something that held work up. [Set it up](resume.md).

## Check it

```sh
curl -s -o /dev/null -w '%{http_code}\n' https://YOUR_PAGE_ADDRESS                                  # 200
curl -s -o /dev/null -w '%{http_code}\n' -X POST "$SUPABASE_URL/functions/v1/mcp"                    # 401
curl -s "$SUPABASE_URL/auth/v1/settings" -H "apikey: $SUPABASE_PUBLISHABLE_KEY"                      # "disable_signup":true
curl -s "$SUPABASE_URL/auth/v1/.well-known/oauth-authorization-server"                               # has "registration_endpoint"
curl -s "$SUPABASE_URL/auth/v1/.well-known/jwks.json"                                                # "keys" is not empty
```

| What you see | What to do |
|---|---|
| The page is blank or cannot reach the server | The two build values are wrong. Set them again and run `npm run deploy` |
| The MCP address answers 404 | Deploy the function again, from step 2 |
| No `registration_endpoint` | Run `npx supabase config push` again, or turn on the OAuth server and dynamic client registration in the dashboard under Authentication |
| `"keys":[]`, or an assistant is refused right after you approve it | Your project still signs with the old shared secret. Switch to an asymmetric key in the dashboard under JWT signing keys |
| No first notification after you turn them on | Deploy both functions again, from step 2, and check that `supabase/config.jsonc` lists `push`. Then turn notifications off and on |
| Approving an assistant opens the wrong page | The Site URL is not your page's address. Repeat step 4 |

## Update

```sh
git pull
npm install
npx supabase db push --remote
npx supabase functions deploy mcp push --no-verify-jwt
npm run deploy
```

In that order, because a new page can need new tables. Set the two `SUPABASE_` values from step 3 first, and repeat `--domain` if you used it.
