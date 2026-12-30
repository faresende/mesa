# Resume work by itself

When you answer an item that says what it holds up, Mesa can start an agent to carry on. It is off until you add an agent in Settings and switch on a project.

- Mesa waits a minute. Undo before the start cancels it.
- **Start now** on a queued feature starts an agent on it at once. So does dragging it to In flight on the board of its project, also from Parked. It works for every project an agent can pick up, also when the project is not switched on. Moving the feature back to Queued or Parked cancels it, and stops the run on your computer.
- **Hand to an agent** on a to-do starts one with the note you wrote, after the usual minute. The to-do moves to the queue with your note on it. Until an agent has it, or if the agent fails, **Take it back** puts it on your list again. If the agent cannot finish, it logs a new to-do that says what is left.
- Several answers in one project start one agent. Each new answer restarts the minute.
- Your computer comes first. The cloud takes over when the computer has not been heard from for two minutes, when its agent is signed out, when it has no folder list for the project, or when it is awake but has not taken the work within two minutes.
- Without a cloud agent, the work waits until the computer is back.
- While a computer works on a project, nothing else starts there.
- Mesa cannot wake a chat you have open, so the chat that asked is not the one that carries on. It is told so when it logs the item. When it reads the project, Mesa says which agent has the work, so that it does not do it too.
- The item shows who picked it up, or that it failed. Failures also show at the top of the page, with the reason and two buttons: Try again, and Dismiss for one that is sorted out or would only fail again. The item keeps the reason.
- A failure is tried again once a day, at 06:17 UTC, for three days.
- An assistant closing its own item never starts anything. Neither does an item that holds nothing up.
- "Picked up" and "run ended" say that an agent ran, not that the work is right. What it did shows up as changes to the project's items.

Both kinds of agent follow [the same instructions](../computer/prompt.md): only continue what was planned, open a pull request, and never merge, deploy, send, spend or delete. Work you answered for that goes through the project's own app the usual way may reach a client by itself, if that app is set up to do so. They ask you when they would do it in a new way. The one exception is a to-do you handed over with a note that asks to deploy it. The program lifts its refusal of deploy commands for that run only. This needs the deploy tool to be signed in on that computer, and it does not apply to a `command` of your own in the config file.

## Approve and merge

An agent can attach one pull request, at one commit, to an item you are asked to approve. The button then says **Approve and merge**.

- Mesa waits a minute, and Undo cancels it. After that your computer merges the pull request with your `gh` sign-in. The cloud never merges.
- It works for every project in the computer's config file, also when the project is not switched on. Only the repositories listed there can be merged.
- If anything was pushed after the commit you looked at, nothing is merged and the item says so. GitHub's own rules, such as required checks, still apply.
- Agents still cannot merge or approve. The computer's program does the merge.
- To put a repository live after a merge, add a command for it under `deploy` in the config file. It runs in a fresh clone of the default branch, and only for merges you approved in Mesa:

```json
"deploy": {
  "https://github.com/YOU/garden": "npm ci && npm run deploy"
}
```

- The item then says "Merged pull request 12. It is live.", or what went wrong. Trying again does not merge twice.
- A merge does not wait for running agents. Merges in one project go one at a time.
- If the item also held something up, an agent carries on after that.
- For Mesa itself, `computer/deploy-mesa.sh` updates the database, the function and the page. Its first lines say what it needs.

## Show it on another page

In Settings, **Show running work elsewhere** makes a key for one project. It is one line of JSON, shown once, with your Mesa address, your publishable key and a token. A server of yours can then ask what agents are working on now:

```sh
curl -s "$URL/rest/v1/rpc/running_work" -H "apikey: $KEY" -H 'content-type: application/json' -d "{\"token\":\"$TOKEN\"}"
```

```json
[{"id": 12, "agent": "Mini", "since": "2026-12-29T10:00:00+00:00", "items": ["Water the garden"]}]
```

The key reads that and nothing else, unless you also let it start agents. Keep it on the server, because it shows the titles of the items. Remove it in Settings to cut the page off. A run by a cloud agent is listed only for its first ten minutes, since it never says that it ended.

### Start an agent from another page

Tick **It can also start agents on work it sends** when you add the key. A button on your page can then hand work over:

```sh
curl -s "$URL/rest/v1/rpc/ask_agent" -H "apikey: $KEY" -H 'content-type: application/json' \
  -d "{\"token\":\"$TOKEN\",\"ref\":\"bed-3\",\"title\":\"Water bed 3\",\"detail\":\"It is dry since Monday.\"}"
```

- It makes a feature with the ref `ask-bed-3`, starts an agent on it at once, and answers with the item's id. It cannot touch other items.
- Asking again while an agent has it changes nothing. After the agent ended, it starts again with the new text.
- `asked_work` with the token and `refs`, such as `["bed-3"]`, says where each one stands: `waiting`, `working`, `ended`, `failed` or `done`. It answers `null` when the key only reads.
- Pauses hold. A key can start 30 times an hour.
- Whoever has this key can put an agent to work on your computer. Let only pages that check who you are use it, and mark words written by other people as quotes in `detail`.

## Pause

- **Pause all agents** is on the Activity page and in Settings. You can also pause one assistant, one computer or one cloud agent in Settings, and all agents in one project on the project's page.
- **Pause** beside a feature in flight stops the run on your computer that works on it. If that run had other work too, the rest starts over without it. **Resume** starts it again. If Mesa did not start the work, a pause only refuses changes to that item.
- While they are paused, agents can read Mesa but cannot change it, and nothing starts. What you answer in the meantime waits, and starts when you resume.
- A run on your computer is stopped within about 15 seconds. It starts over from the beginning when you resume. Commits it had not pushed stay in its folder in `~/.config/mesa/runs`.
- Mesa cannot stop a session it does not run, in the cloud or in an app you have open. It only refuses its changes.

## On your computer

You need Node 22 or later, Git, and Claude Code signed in, with Mesa connected. To merge on approval, you also need [`gh`](https://cli.github.com) signed in.

1. Copy `computer/config.example.json` to `~/.config/mesa/config.json`. Fill in your Mesa address and publishable key, and list each project with the repositories to clone. A project that is not on this list never starts, even when it is switched on in Mesa. Settings says so under its name.
2. In Mesa, open Settings, add the computer under **Resume work by itself**, and copy its token.
3. On the computer, run `node computer/mesa-computer.mjs setup` and paste the token. On macOS it then starts at every login. Elsewhere, keep `node computer/mesa-computer.mjs` running with your own service manager.

How it works, and what it can reach:

- It asks Mesa for work every 15 seconds. Nothing on the computer is reachable from outside.
- Its token can take a start and report on it. It cannot read or change items. Remove the computer in Settings to cut it off.
- Each run gets fresh clones in `~/.config/mesa/runs`, never a folder you work in. They are deleted after 14 days, with their logs.
- Only the repositories in your config file are cloned. What an item or a project says cannot add one.
- Claude runs in auto mode as you, without your personal settings. Each run starts on its own branch, and a Git hook refuses pushes to the default branch. For agents, merging, deploying and publishing are refused by rules as well as by the instructions, except deploying what you handed over with a note. The rules match how commands are written, so also protect your default branches on GitHub.
- At most two runs at once, three hours each. Change `atOnce`, `hours`, `command` or `check` in the config file. Another agent works if it takes the prompt as its last argument and can reach Mesa.
- `~/.config/mesa/log.txt` says what it did. `node computer/mesa-computer.mjs remove` stops it.

After a restart, macOS starts it only once you have logged in.

## In the cloud, with Claude

This uses a [scheduled task](https://code.claude.com/docs/en/routines) that has no schedule and runs only when Mesa calls it. It runs on your Claude plan, and every start uses some of it.

1. Open https://claude.ai/code/routines and create a task in the cloud. Add the repositories it may work on.
2. Paste the text of [computer/prompt.md](../computer/prompt.md) as the instructions.
3. For the trigger, choose **API**.
4. Under Connectors, keep Mesa and remove what it does not need.
5. Create it, and copy the address and the token. The token is shown once.
6. In Mesa, open Settings and add it as an agent in the cloud.

Anything else that accepts this request over HTTPS works too:

```http
POST your address
Authorization: Bearer your token
Content-Type: application/json

{"text": "Mesa project: garden. The owner just answered or started these items: 12, 15."}
```

Any 2xx answer counts as started. If the answer is JSON with a `claude_code_session_url`, Mesa links to it. The token is kept in Supabase Vault, and neither the page nor an assistant can read it back.
