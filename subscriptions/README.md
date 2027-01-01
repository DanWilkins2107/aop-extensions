# subscriptions

An AOP extension that shares agents out between several Claude and Codex subscriptions, and stops them before they use up a limit you want for yourself.

- **Choosing:** each time an agent starts, a subscription is picked at random in proportion to its room times its `size`. With 60% left on one and 40% on another the same size, the first gets about 6 agents in 10.
- **Size:** limits are percentages, so they don't show that one plan is bigger than another. With `size: 5` on one and the default 1 on another, the first gets 5 agents in 6 while their room is equal.
- **Room:** the average of what's left before your max on the 5-hour and weekly limits. Either one at its max rules the subscription out.
- **At the max** (95% unless you change it): its agents stop and their nodes fail, as do any waiting to carry on a session there. **Retry** starts a new session on any subscription with room, and [retry-at](../retry-at/) can do that for you after the reset. New agents use the others, or wait if none has room.
- **Agents at once:** `max_agents` caps how many run on a subscription, within AOP's own agent limit. Past it, new agents use the others or wait, and one with a session there waits for a place. Lowering it stops none.
- **Top bar:** each subscription's 5-hour and weekly use, such as `work 44% / 33%`, or when a full one resets. Hover for the detail, or click for the page.
- **Subscriptions tab** on the home page: each subscription's use, with its maxes and `max_agents` to edit, then `subscriptions.yaml` as text for everything else. Comments are kept, except one on a setting you clear.

## Set up
1. Clone `aop-extensions` and list this folder in `config.yaml`:

   ```yaml
   extensions:
     - ~/aop-extensions/subscriptions
   ```

2. List your subscriptions in `~/.aop/subscriptions.yaml`, by hand or from the page once AOP has restarted:

   ```yaml
   max: { five_hour: 95, weekly: 95 }      # for those without their own
   weights: { five_hour: 50, weekly: 50 }  # how much each limit counts towards the room
   subscriptions:
     - name: personal
       size: 5  # its plan is 5 times the others', which are 1
       max: { five_hour: 80, weekly: 90 }
     - name: work
       env: { CLAUDE_CONFIG_DIR: ~/.claude-work }
     - name: codex
       tool: codex
       command: codex --approve-for-me
       max_agents: 2
   ```

   Only `name` is needed. `command` replaces `agent_session_command`, and `env` adds environment variables.

3. Give each extra account its own folder, and set it up once: run `claude` with `CLAUDE_CONFIG_DIR` set to it (or `codex` with `CODEX_HOME`), log in, and add AOP's plugin and MCP server there too. An agent without them can't report back, so its node fails.
4. Restart `aop serve`. Later edits to `subscriptions.yaml` apply without a restart. Renaming a subscription loses its last known use, and its past sessions can't carry on.

Without the file, agents start as usual. If it's wrong, the last settings that were right still apply, or no agent starts if there are none since AOP started. The top bar says so.

`env` and `command` can change anything about how agents run, including their permissions. The page can edit both, so anything that can reach AOP's API can too, and can read any secrets in `env`.

## Where the numbers come from
- **Claude:** its agents' own output. Your own use while no agent runs only shows once the next one starts, which is then stopped if you're over. With nothing reported yet, a subscription counts as unused.
- **Codex:** `codex app-server`, every 2 minutes while agents run or wait, or AOP is open in a browser, so your own use counts. `codex` must be on your PATH. If it can't be read, agents still start, and the tooltip says why.

A limit can be passed by a little: Claude reports now and then, and stopping takes a few seconds.

`aop steer` sessions use `agent_session_command`, whatever is in the file.

Its routes, under `/api/ext/subscriptions`, are GET `/state`, GET and PUT `/file`, and PUT `/limits`. It keeps which subscription each run used, and the last limits, in `AOP_HOME/ext-data/subscriptions`.

## Develop
In this folder, `npm install`, then `npm test`. `package.json` and `node_modules` are for the tests only: AOP's build skips both, and the extension's code runs on AOP's own dependencies.
