# rex-kanvas

The [Kanvas](https://github.com/XMihura/Kanvas) board of the project you're in, in a side pane of [Rex](https://www.superlogical.com/rex).

```
my-project
● 1  ○ 3  ⊘ 1  ✓ 13

Needs you
◆ API-04  Pick the retry policy
  Review: Needs you: only you may approve…

Working now
● UI-02   Show the build version
✓ Quality 7/7

Operations 0/3
○ OP-01   Build a demo dataset
⊘ OP-03   Test the state API
    ← OP-01 Build a demo dataset

⏎ open · t T3 · o board
```

What needs you comes first: tasks in Review, open questions and tasks that were set aside. Then what agents are working on, then each group, with finished groups folded into one line. The panel follows the pane you were last in, so it switches boards when you change projects, and it refreshes every 3 seconds.

A task that waits shows what it waits for, under it.

It only shows the board. Approve, review and mark tasks done in Kanvas.

## Needs

- Rex, with a Kanvas board served by `kanvas serve` (any project, with or without agents).
- Node 20 or later.

## Install

```sh
git clone https://github.com/Klaudioz/rex-kanvas ~/projects/rex-kanvas
```

Add to Rex's `init.lua` (`~/.config/rex/init.lua`), then run `rex config reload`:

```lua
dofile(os.getenv("HOME") .. "/projects/rex-kanvas/rex-kanvas.lua")
rex.bind("cmd+shift+k", "kanvas_panel")
```

Press the key in a pane inside a project to show or hide the panel. **Kanvas Board Panel** is also in Rex's command palette.

Kanvas is read at `http://127.0.0.1:18765`. To use another address, such as Kanvas's default `http://127.0.0.1:8765` or a board served over Tailscale, set it in `init.lua` before loading the file:

```lua
REX_KANVAS_URL = "http://my-server.my-tailnet.ts.net:8765"
dofile(os.getenv("HOME") .. "/projects/rex-kanvas/rex-kanvas.lua")
```

`REX_KANVAS_URL` in Rex's environment works too.

## Which board

The panel asks Kanvas for its open boards and picks, in order:

1. the board whose `kanvas.json` is in the project's folder,
2. the board named like the project's GitHub repository (`origin`),
3. the board named like the project's folder.

Names are compared without case. When none matches, the panel lists the open boards.

## Keys

| Key | Does |
| --- | --- |
| `↑` `↓`, `k` `j` | select a task |
| `Enter` | open the task in Kanvas |
| `t` | open the task's T3 Code thread, when its notes link to one ([t3-kanvas](https://github.com/Klaudioz/t3-kanvas) adds those) |
| `o` | open the whole board |
| `r` | refresh now |
| `q` | close the panel |

Task IDs are links too: Cmd-click one to open it.

## Marks

| Mark | State |
| --- | --- |
| `◆` | Review: waits for you |
| `?` | the agent asked a question |
| `↩` | set aside, with the reason |
| `◐` | doing, turning while an agent works |
| `○` | to do |
| `⊘` | blocked by a dependency |
| `◌` | proposed |
| `← ID` | waits for that task |
| `✓` | done |

## Development

```sh
node --test test/panel.test.js
```

`panel.js` exports its pure functions, so the tests need neither Rex nor Kanvas.

## License

MIT. The Lua loader is adapted from rex-github in [luongnv89/rex-extensions](https://github.com/luongnv89/rex-extensions).
