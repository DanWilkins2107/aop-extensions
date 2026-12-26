# retry-at

An AOP extension that restarts every failed agent at the times you queue, such as when a rate limit resets.

## What it adds
- **A "Restart failed agents at" link** in the top bar, beside the agent count, to a page at `/ext/retry-at`. Add as many times as you like, in your browser's time zone, and remove any you don't want. **Now** retries every failed node straight away and leaves the queue alone.
- **A "Next rate limit reset" button** on that page, if you also list [claude-usage](../claude-usage/). It queues a restart 1 minute after your 5-hour limit resets, or your weekly one if that's used up. It only knows Claude's limits: for other agents, add a time or use **Now**.
- **Routes** under `/api/ext/retry-at/restarts`: GET the queued times, POST `{ "at": "<ISO time>" }` to add one, DELETE `/<ISO time>` to remove one, POST `/now` to retry every failed node straight away. Each answers `{ "times": [...] }`.

At each time, it retries every failed node, whatever the reason it failed, in every project and among the improvements, as if you'd pressed Retry on each. The time then leaves the queue. It doesn't pause anything in between: to stop agents starting, set the agent limit to 0 yourself, and raise it again before the next time.

The queue is kept in `AOP_HOME/ext-data/retry-at/restarts.json`, so it survives restarting AOP. Times that came due while AOP was down cause one retry when it starts.

## Set up
Clone `aop-extensions` and list this folder in `config.yaml`. The folder's name, `retry-at`, is the extension's name:

```yaml
extensions:
  - ~/aop-extensions/retry-at
```

Restart `aop serve`, which type-checks and builds it.

## Develop
In this folder, `npm install`, then `npm test`. `package.json` and `node_modules` are for the tests only: AOP's build skips both, and the extension's code runs on AOP's own dependencies.
