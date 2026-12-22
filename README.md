# aop-extensions

AOP extensions, one per folder. Each folder's name is the extension's name.

- [pr-evidence](pr-evidence/): review agents' screenshots, recordings and prototypes on a node's page.
- [retry-at](retry-at/): retry a failed node at a time you pick.

List each one you want in `config.yaml`, then restart `aop serve`:

```yaml
extensions:
  - ~/aop-extensions/pr-evidence
  - ~/aop-extensions/retry-at
```
