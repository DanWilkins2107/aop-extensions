# aop-extensions

AOP extensions, one per folder. Each folder's name is the extension's name.

- [ab-testing](ab-testing/): always be testing two ways of starting Claude on new nodes, such as with and without Code Mode.
- [claude-usage](claude-usage/): your 5-hour limit and what agents cost today, in the top bar.
- [improvements](improvements/): have agents draft changes to your skills and stage prompts, and review them as diffs.
- [pr-evidence](pr-evidence/): review agents' screenshots, recordings and prototypes on a node's page.
- [retry-at](retry-at/): restart every failed agent at the times you queue, such as when a rate limit resets.
- [script-nodes](script-nodes/): nodes that run a script on a timer, which can create child nodes, such as when main breaks.
- [subscriptions](subscriptions/): share agents out between several Claude and Codex subscriptions, and stop them before a limit you set.
- [tailscale](tailscale/): open AOP on your phone, or any device on your tailnet, through Tailscale.

List each one you want in `config.yaml`, then restart `aop serve`:

```yaml
extensions:
  - ~/aop-extensions/ab-testing
  - ~/aop-extensions/claude-usage
  - ~/aop-extensions/improvements
  - ~/aop-extensions/pr-evidence
  - ~/aop-extensions/retry-at
  - ~/aop-extensions/script-nodes
  - ~/aop-extensions/subscriptions
  - ~/aop-extensions/tailscale
```
