# claude-usage

An AOP extension that shows your Claude usage in the top bar, beside the agent count, such as `5h 44% · resets 14:00 · est. $12.40 today`.

- **5-hour limit:** the share used and when it resets. Once the figure is over 10 minutes old its age shows too, and once the reset time passes it says "reset".
- **Cost today:** what the agent runs that finished today would cost at API prices, not what your plan bills.
- **Tooltip:** the weekly limit.

All of it comes from AOP's run logs, in `AOP_HOME/logs`, so it needs no login token or price table. That means the limits only update while agents run, and the cost leaves out your own Claude sessions and runs that were cut off.

It adds one route, GET `/api/ext/claude-usage/usage`, which the page asks every minute.

## Set up
Clone `aop-extensions` and list this folder in `config.yaml`. The folder's name, `claude-usage`, is the extension's name:

```yaml
extensions:
  - ~/aop-extensions/claude-usage
```

Restart `aop serve`, which type-checks and builds it.

## Develop
In this folder, `npm install`, then `npm test`. `package.json` and `node_modules` are for the tests only: AOP's build skips both, and the extension's code runs on AOP's own dependencies.
