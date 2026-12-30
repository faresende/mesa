# Run commands through Outpost

Run is optional and off by default. In an open item, shell fences get a small Run beside Copy. Run first opens a panel; choose an online computer, then tap **Run on Studio** (or the computer you chose). The command runs exactly as shown, with its final newline removed. Each command needs its own fence:

````markdown
Check the garden folder on Studio.
```sh on Studio
ls garden
```
````

Use `sh`, `bash`, `zsh`, `shell`, or no language. Inline code and other languages only have Copy. Commands with hidden, bidirectional or control characters cannot run here. Done items have no Run.

The named computer is selected without regard to case. Otherwise Mesa picks the only computer named in that step, or the only computer Outpost knows. If the choice is unclear, the name is unknown, or the computer is offline, you choose. Offline computers cannot be selected.

## Set it up

1. Set up your own Outpost with its computers (for example Studio and Laptop) and a passkey. Host Outpost and Mesa on the **same registrable domain**, for example `outpost.example.com` and `mesa.example.com`. Separate unrelated domains do not work with the credential cookie. Outpost must also publish the WebAuthn related-origin configuration for Mesa.
2. In the Outpost repository, allow Mesa's exact origin:

   ```sh
   scripts/setup.sh --allow-origin https://mesa.example.com
   ```

3. Set `OUTPOST_URL=https://outpost.example.com` in Mesa's build environment, alongside its existing Supabase values, then deploy:

   ```sh
   OUTPOST_URL=https://outpost.example.com npm run deploy
   ```

   It must be a bare HTTPS origin, with no trailing slash, path, credentials, query or fragment. HTTP is allowed only on `127.0.0.1` and `localhost` for development. Invalid values stop the build. `npm run dev` inherits `OUTPOST_URL` if set. The build adds only that exact origin to `connect-src`.

4. If the computer puts Mesa live after merges, keep `OUTPOST_URL=https://outpost.example.com` in the `deploy` command that invokes `sh computer/deploy-mesa.sh`, alongside its existing environment. Otherwise the next automated build will turn Run off. For example, prefix that existing command with `OUTPOST_URL=https://outpost.example.com`.

To turn Run off, rebuild and deploy without `OUTPOST_URL`.

## Signing in and watching a run

If signed out of Outpost, the button says **Unlock with your passkey**. Unlocking never starts the command; tap **Run on Studio** separately. Mesa prepares and shares the short-lived passkey request across panels to respect Outpost's rate limits. Cancelling the passkey prompt leaves the panel ready. If your browser cannot use related origins, the panel links to Outpost, where you can sign in or run the command directly.

Output appears below the command and follows its end until you scroll up. Stop ends the command. A computer that accepts input shows a one-line reply field; Return sends that reply and never answers the Mesa item. When Outpost requests a hidden reply, this is a password field. The field clears immediately on send, including on failure. Replies are limited to 1024 UTF-8 bytes including Return.

Finished runs show the result, elapsed time, Copy output, and Run again. Run again first returns to the computer choice; it never starts immediately. A note says when Outpost cut the beginning of output. Opening or running a command never ticks a step or answers the item.

Mesa polls about one second after the last request finishes and pauses while the page is hidden. A lost start response is **not retried**: the command may have started. Check the linked Outpost page before using **I checked Outpost** and making a fresh, separate start. Signing out or a connection error keeps the output already on screen.

This device keeps up to 40 run identifiers, with the item, a command fingerprint, and the computer identifier. Pending starts are also remembered to avoid silently starting again after a reload. Output, replies and passkey material are never saved in device storage or sent to Supabase. If storage is unavailable, identifiers last only for the current page visit. Open the panel again to retrieve the latest output from Outpost. Editing the command closes its panel; an existing run continues in Outpost.

## What agents cannot do, and the risk

Mesa's agent connection can write instructions and commands into items. It cannot unlock Outpost, start or stop these runs, read their output, send replies, approve an item, or tick your steps. Outpost's own session and your taps authorize execution. Commands run with the permissions of Outpost's program on the selected computer; read them before running them. No working folder is chosen by Mesa.

**While signed in to Outpost, a security hole in Mesa could run commands on every computer Outpost knows.** The cookie and trusted origin make this possible. Enable this only if you accept that risk and trust the Mesa page you deploy. Removing the allowed origin in Outpost revokes this page's access; signing out of Outpost ends its session.

## Offline review

Serve the repository root with a local static file server and open `design/run.html`. No Outpost or Supabase is contacted. Use `?state=closed`, `ready`, `locked`, `running`, `hidden`, `finished` or `failed`; add `&mode=dark` for dark mode. `&duo=closed` at 466×678 and `&duo=open` at 951×669 use the folding-phone layout. The page uses the real panel with fake fetch responses, including an HTML-looking output line that must stay plain text.

With Playwright already available (via `NODE_PATH` if it is outside this repository), `MESA_WEBKIT=1 node design/run-check.cjs` checks those states in both themes at 320px and both folding-phone sizes, exercises the interactions, and writes screenshots under ignored `design/out/run/`. It supplies repository files directly to the browser: it opens no server and allows no external requests. Omit `MESA_WEBKIT=1` if WebKit is not already installed. No dependencies are installed by this check.
