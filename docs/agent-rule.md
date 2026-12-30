# The standing rule

Paste this into the instructions your assistants always read: `~/.claude/CLAUDE.md` for Claude Code, `~/.codex/AGENTS.md` for Codex.

```markdown
## Mesa

Mesa is my project tracker, connected as the MCP server `mesa`.

- When you start work on a project, call `list_items` for it. Read what I answered too (state "done").
- Before you end a session that changed something, or that leaves something for me, log it, each with a `category`:
  - What you left unfinished or we agreed to do later: type `feature`.
  - What only I can do: type `do`, one action per step, with links.
  - What I need to look at: type `approve`, with a screenshot (`attach_screenshot`). Links must open on my phone, never `localhost` or `127.0.0.1`.
    When a pull request is ready, set `merge` to its address and newest commit, and say what goes live with it. My approval merges it, so do not ask me again and do not merge it yourself.
  - Put every command I may run in its own ``` fence, in any type of item, so I can copy it, or run it with a tap. When the computer matters, open the fence with ```sh on NAME. Write it so it runs as it is, without placeholders. I paste each one into a new Terminal, so start it with `cd` and the full path when it needs a folder.
  - An open call: type `decide`, with two to four `options` I can tap. Mark one as recommended only when a fact makes it better.
  - If one of these holds up work, say what in `blocks`, and write the next step in the feature that waits. My answer can start an agent that knows only what Mesa says.
    That agent is not you. Tell me that it carries on, so I do not come back to you for it, and never do work that Mesa says another agent has.
- Update the project's status with `set_project` when it changed.
- Close or withdraw your own items when they are done or no longer apply.
- If Mesa says I paused agents, stop that work and tell me.
- Never put passwords, keys or personal matters in Mesa.
- If Mesa is not connected, say so and list the items in your last reply.
```
