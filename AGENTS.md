# For agents

Mesa is a project tracker for one owner and their agents. This file is for you, the agent. Do part 1 if you were asked to set Mesa up, and part 2 if you were asked to change its code. People should read [README.md](README.md) and [docs/setup.md](docs/setup.md).

## 1. Set up Mesa for your owner

Run the steps in order and check each one before the next. Every step is safe to repeat, except creating the project.

### Rules

- **Passwords and tokens.** Never ask for the owner's password, a Supabase secret key or a Mesa token in chat, and never print one. The owner types those themselves. The project URL and the publishable key are public values.
- **Existing work.** Never link to, push to or deploy over a Supabase project or Worker that the owner did not name for Mesa.
- **Consent.** The Supabase CLI refuses hosted changes from an agent without `--yes`. Get one clear yes for the plan below before you use it.
- **Personal data.** Keep the owner's names, addresses and keys out of this repository. If you need to change `wrangler.jsonc`, copy it to `wrangler.local.jsonc`, which Git ignores, and add `-- -c wrangler.local.jsonc` to `npm run deploy`.

### Ask the owner once, before you start

1. Do they have a Supabase and a Cloudflare account? Only they can create those.
2. Which Supabase organization and region should hold the project? On a paid organization a new project can cost money: say so and wait for a yes.
3. Should the page use Cloudflare's own address, or a domain they already have on Cloudflare?
4. Is it fine to create the Supabase project, apply the database, push the sign-in settings, and deploy the function and the page?

### What only the owner can do

| When | What | Why |
|---|---|---|
| Step 2 | `npx supabase login` and `npx wrangler login` | Each opens a browser |
| Step 6 | Add their own user, with a password | You must not know it |
| Step 7 | Approve each assistant on Mesa's page | The approval is the security check |

Do everything else yourself. Ask for all of step 2 in one message.

### Steps

**1. Tools.** `node --version` must be 22 or later. Run `npm install` in this folder.

**2. Sign-ins.** Check what is already there: `npx supabase projects list` and `npx wrangler whoami`. For each one that fails, ask the owner to run its login command in their own terminal, in this folder.

**3. Supabase project.** If the owner named an empty project, use its ref. Otherwise:

```sh
npx supabase orgs list
npx supabase projects create mesa --org-id ORG_ID --region REGION --db-password "$(openssl rand -hex 24)" --yes
```

Nobody needs that database password: the CLI signs in with the owner's account, and it can be reset in the dashboard. Run `npx supabase projects list` until the project is healthy, which takes a few minutes. Do not create a second one while you wait. Then:

```sh
npx supabase link PROJECT_REF
npx supabase db push --remote --dry-run
```

The dry run must list every file in `supabase/migrations/` and the link must point at the right project. Then:

```sh
npx supabase db push --remote --yes
npx supabase functions deploy mcp push --no-verify-jwt --yes
```

Check: `npx supabase migration list --remote` shows each migration on both sides.

**4. Web page.** Always filter `projects api-keys` as below. On its own it can print the project's old `service_role` key in full, which gives access to the whole database.

```sh
export SUPABASE_URL=https://PROJECT_REF.supabase.co
export SUPABASE_PUBLISHABLE_KEY=$(npx supabase projects api-keys | grep -o 'sb_publishable_[A-Za-z0-9_-]*' | head -1)
echo "$SUPABASE_PUBLISHABLE_KEY"
npx wrangler deployments list --name mesa
```

If the key is empty, ask the owner to copy the publishable key from the dashboard, under Project Settings, API Keys. If Wrangler says that more than one account is available, ask the owner which one to use, and set `CLOUDFLARE_ACCOUNT_ID` to its id from `npx wrangler whoami`.

If a Worker called `mesa` exists and is not this one, use another name with `--name`. Then deploy, with `--domain` only if the owner chose one:

```sh
npm run deploy
npm run deploy -- --domain mesa.example.com
```

Note the address it prints. If your shell does not keep variables between commands, set them again on each one.

**5. Sign-in settings.** `supabase/config.jsonc` holds them. Replace the local address when you push:

```sh
export SUPABASE_AUTH_SITE_URL=https://PAGE_ADDRESS
npx supabase config diff
npx supabase config push --yes
```

Read the diff before you push. Lines marked `remote-only` are settings this repository does not set, and the push leaves them alone. `site_url` must be the page's address, never `127.0.0.1`. If the project was not empty, show the owner the diff first.

**6. The owner's account.** Send the owner this, with the ref filled in:

> Open https://supabase.com/dashboard/project/PROJECT_REF/auth/users, choose Add user, enter your email and a password of at least 12 characters, and tick the option that confirms the address. Then open PAGE_ADDRESS and sign in.

**7. Assistants.** The MCP address is `https://PROJECT_REF.supabase.co/functions/v1/mcp`. Add it to the clients on this computer that the owner uses:

```sh
claude mcp add --transport http --scope user mesa MCP_ADDRESS   # then the owner runs /mcp and signs in
codex mcp add mesa --url MCP_ADDRESS                            # then the owner runs: codex mcp login mesa
```

For Claude and ChatGPT on the web, give the owner the address and the path in [docs/setup.md](docs/setup.md#5-assistants).

Offer to add [the standing rule](docs/agent-rule.md) to `~/.claude/CLAUDE.md` and `~/.codex/AGENTS.md`. Append it and keep what is there.

**8. Check.** Run the five commands under [Check it](docs/setup.md#check-it). They must answer as the comments say. The table under them has the fixes.

**9. First use.** Once Mesa is connected to you, call `list_projects`. Offer to add the owner's projects with `set_project`, and log one item of type `do` so they can see it arrive. Follow the tool descriptions. If your client only loads new MCP servers at start, ask the owner to restart it.

**10. Resuming by itself.** This is optional and lets agents start without anyone watching, so set it up only if the owner asks. Follow [docs/resume.md](docs/resume.md).

### Report back

Tell the owner the page address, the MCP address, what you created and where, what is still theirs to do, and any check that failed. If a step fails twice with the same error, stop and show the error instead of trying other settings.

## 2. Change Mesa's code

| Path | What it holds |
|---|---|
| `supabase/migrations/` | Tables, and the rules on who may change what |
| `supabase/functions/mcp/` | The MCP server and its tools |
| `supabase/functions/push/` | Sends notifications to the owner's devices |
| `src/`, `public/` | The web page. No framework: `src/app.js` renders, `build.js` bundles it |
| `computer/` | The program that lets the owner's computer pick work up |
| `test/` | End-to-end tests against the local stack |

Docker must be running.

```sh
npm install
npx supabase start
npm test
npm run dev     # http://127.0.0.1:3000
```

- **The database is the boundary.** An assistant's connection can never approve, decide, comment as the owner or delete. Enforce rules like that in a migration and prove them in `test/`, not only in the page or the MCP server.
- **Migrations.** Add a new file. Never edit one that has been released.
- **Page.** Styles go in the CSS files and scripts in `src/`: the content security policy blocks inline ones. Escape all text from the database with `esc()`.
- **Styles.** `tokens.css` holds the colours and sizes, `app.css` the pages, `duo.css` the folding phone, `motion.css` the mountain and what moves, `detail.css` the item pages and `usability.css` search and focus. `live.css` holds what only the running app needs.
- **Movement.** What moves goes through `src/motion.js`, which obeys the owner's Movement setting. The page changes first and the movement follows, so nothing waits for it.
- **Anything an agent reads.** Tool descriptions, `docs/agent-rule.md` and `computer/prompt.md` are instructions to agents. Change them together when behaviour changes.
- **Nothing personal.** No real names, projects, addresses, keys or screenshots of someone's own board, in code, tests, docs or commit messages. Examples use `garden`, `bakery` and `example.com`.
- Commits are small and use `feat:`, `fix:` or `chore:`. Open a pull request.
