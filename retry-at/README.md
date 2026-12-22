# retry-at

An AOP extension that pauses every agent until a time you pick, then restarts all the work, such as when a rate limit resets.

## What it adds
- **A "Restart at" pane** in the top bar, beside the agent count. Pick a time in your browser's time zone and press "Pause until then". The agent limit drops to 0 at once, so no new agent starts. The button then shows when work restarts, and its pane has "Cancel and resume now".
- **Routes** under `/api/ext/retry-at/restart`: GET the pending restart (or null), PUT `{ "at": "<ISO time>" }` to set or move it, DELETE to cancel it.

When the time comes, it puts back the agent limit from before the pause, then retries every failed node, in every project and among the improvements, as if you'd pressed Retry on each. If you changed the limit during the pause, yours stays. Agents already running when you pause carry on.

The pending restart is kept in `AOP_HOME/ext-data/retry-at/restart.json`, so it survives restarting AOP, which pauses again on start. One that came due while AOP was down fires when it starts.

## Set up
Clone `aop-extensions` and list this folder in `config.yaml`. The folder's name, `retry-at`, is the extension's name:

```yaml
extensions:
  - ~/aop-extensions/retry-at
```

Restart `aop serve`, which type-checks and builds it.

## Develop
In this folder, `npm install`, then `npm test`. `package.json` and `node_modules` are for the tests only: AOP's build skips both, and the extension's code runs on AOP's own dependencies.
