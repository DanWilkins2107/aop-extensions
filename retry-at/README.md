# retry-at

An AOP extension that retries a failed node at a time you pick, such as when a rate limit resets.

## What it adds
- **A "Retry at" control** under a failed node's Retry button. Pick a time in your browser's time zone and press Schedule. The node then shows when it retries, with a Cancel button.
- **Routes** under `/api/ext/retry-at/nodes/:node`: GET the pending retry (or null), PUT `{ "at": "<ISO time>" }` to set it, DELETE to cancel it.

When the time comes, it calls AOP's own retry, as if you'd pressed Retry. Each retry fires once. If the node isn't failed by then (you retried it by hand, say), AOP refuses and the retry is dropped.

Pending retries are kept in `AOP_HOME/ext-data/retry-at/pending.json`, so they survive restarting AOP. One that came due while AOP was down fires when it starts.

## Set up
Clone `aop-extensions` and list this folder in `config.yaml`. The folder's name, `retry-at`, is the extension's name:

```yaml
extensions:
  - ~/aop-extensions/retry-at
```

Restart `aop serve`, which type-checks and builds it.

## Develop
In this folder, `npm install`, then `npm test`. `package.json` and `node_modules` are for the tests only: AOP's build skips both, and the extension's code runs on AOP's own dependencies.
