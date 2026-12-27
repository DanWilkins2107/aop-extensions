# aop-extensions

AOP extensions, one per folder. Each folder's name is the extension's name.

- [claude-usage](claude-usage/): your 5-hour limit and what agents cost today, in the top bar.
- [pr-evidence](pr-evidence/): review agents' screenshots, recordings and prototypes on a node's page.
- [retry-at](retry-at/): restart every failed agent at the times you queue, such as when a rate limit resets.
- [script-nodes](script-nodes/): nodes that run a script on a timer, which can create child nodes, such as when main breaks.

List each one you want in `config.yaml`, then restart `aop serve`:

```yaml
extensions:
  - ~/aop-extensions/claude-usage
  - ~/aop-extensions/pr-evidence
  - ~/aop-extensions/retry-at
  - ~/aop-extensions/script-nodes
```
