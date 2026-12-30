<picture><source media="(prefers-color-scheme: dark)" srcset="public/logo/wordmark-dark.svg"><img src="public/logo/wordmark.svg" alt="Mesa" width="180"></picture>

**Every project side by side, with the work your agents build kept apart from what only you can act on.**

Mesa is a small project tracker for one person who works with AI agents. You open a page on your phone or computer. Your agents read and write the same list, whichever assistant they run in.

<img src="docs/images/computer.png" alt="The home page with sample data: a mountain with a layer for each of the seven items that need you, above the approvals and to-dos" width="640"> <img src="docs/images/phone.png" alt="The same list on a phone" width="200">

## Why

When several agents work on several projects, what they need from you ends up buried in chats. Mesa puts it in one place and sorts it by what you have to do:

| Kind | What it is |
|---|---|
| **To approve** | Something to look at, with a screenshot. You approve it or send it back with a comment |
| **To do** | Something only you can do, with numbered steps and commands you can copy |
| **Decision** | An open question, with answers you can tap, one of them recommended |
| **Feature** | Work for agents: queued, in flight or parked. It never counts as needing you |

Items can also say whether they are a bug, a new feature, an improvement or upkeep, and one tap shows only those. You can defer an item, and it stays out of the way until tomorrow, or later today, in a week or in a month. One nobody has touched for two weeks says how long it has been idle, so you can drop it. Each project also has a short status, so you can see where everything stands.

## How it works

- **You** use a web page. It works on a phone, can be added to the home screen, refreshes when you pull down, and has light and dark modes. The mountain at the top has a layer for each item that needs you, and it shrinks as you answer. Settings has a switch for how much moves.
- **You steer agents' work on a board.** Each project has Parked, Queued and In flight. Drag a feature to In flight and an agent starts on it, if one can pick up the project. Each feature in flight has its own pause.
- **You can find things.** Search covers open and closed items, projects and agents' work. On a computer, press ? for the keyboard shortcuts.
- **Your agents** connect over [MCP](https://modelcontextprotocol.io). Claude, Claude Code, Codex and ChatGPT can connect, and so can any client that supports MCP over HTTP with OAuth.
- **Only you answer.** The database itself refuses an approval, a decision or a comment that comes from an agent's connection. Agents cannot delete anything: items close and projects archive.
- **It can notify you.** Turn it on in Settings, once per device. Mesa then tells you when an agent needs an approval, a decision or something that holds work up, and when a merge you approved is done or failed. On an iPhone or iPad this works from the home screen icon, with iOS 16.4 or later.
- **You can stop and undo.** Pause every agent, one agent or one project. The Activity page shows what is being worked on now and sums up what agents changed, and each change has an Undo.
- **Work can resume by itself.** This is optional. When you answer something that held work up, Mesa starts an agent on your computer, or in the cloud when that is asleep. Agents open pull requests and are told never to merge, and to deploy only what you handed over with a note that asks for it.
- **You can run a command on your computer.** Optionally connect your own Outpost relay to show Run beside shell commands. [Setup and risks](docs/run.md).
- **You can start work from your own pages.** A key lets a button elsewhere hand work to an agent and show how it is going. [How that works](docs/resume.md#start-an-agent-from-another-page).
- **You can hand a to-do back.** Write what an agent should do in the note and tap Hand to an agent. It starts within a minute, and you can take the to-do back until then.
- **An approval can merge.** An agent can attach a pull request to what it asks you to approve. Your own computer then merges the commit you looked at, and can put it live. [How that works](docs/resume.md).

It runs in your own accounts: a [Supabase](https://supabase.com) project for the database, sign-in, screenshots and MCP server, and a static page on [Cloudflare Workers](https://workers.cloudflare.com). There is no shared server, and nobody else can sign up.

Mesa is built for one owner. It has no teams, shared boards or roles.

## Set it up

**With an agent.** Open Claude Code, Codex or another coding agent on your computer and say:

> Clone https://github.com/faresende/mesa and set it up for me by following its AGENTS.md.

It asks a few questions, then does the rest. You create the two accounts, sign in when a browser opens, choose your password, and approve each assistant.

**By hand.** Follow [docs/setup.md](docs/setup.md). It takes about 20 minutes and needs Node 22 or later.

Then give your agents [the standing rule](docs/agent-rule.md), which tells them when to read and update Mesa. Without it the list goes stale.

## Work on it

With Docker running:

```sh
npm install
npx supabase start
npm test        # database rules, sign-in and MCP server, end to end
npm run dev     # http://127.0.0.1:3000
```

To sign in locally, add a user in Supabase Studio at http://127.0.0.1:54323.

| Path | What it holds |
|---|---|
| [AGENTS.md](AGENTS.md) | Instructions for agents: setting Mesa up, and changing its code |
| [docs/](docs) | Setup, the standing rule, and resuming work |
| `supabase/migrations/` | Tables, and the rules on who may change what |
| `supabase/functions/mcp/` | The MCP server and its six tools |
| `supabase/functions/push/` | Sends notifications to the owner's devices |
| `src/`, `public/` | The web page |
| `computer/` | The program that lets your computer pick work up, and the instructions agents get |
| `test/` | End-to-end tests against the local stack |

Keep your own projects, names and addresses out of this repository. They belong in your database.

## License

[MIT](LICENSE). The fonts, Newsreader and Fragment Mono, are under the [SIL Open Font License](public/fonts/OFL.txt).
