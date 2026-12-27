# script-nodes

An AOP extension for nodes that are a script: nobody's turn, run on a timer, creating child nodes when there's work to do. For example, "Check main" creates a node to fix main when its CI fails.

## What it adds
- **A "Script" type** in the New node dialog, once your process has one.
- **A picker** on a script node's page, for which script it runs, with how the last run went.
- **A "Script" card** on the graph, naming the script and saying if it's failing.
- **Routes** under `/api/ext/script-nodes`: GET `/state`, and PUT `/nodes/<id>` with `{ "script": "<name>" }`, or null for none.

A script first runs within seconds of being picked. It doesn't run while its node is claimed, blocked, held or invalidated, so claim the node to pause it.

## Set up
1. Clone `aop-extensions` and list this folder in `config.yaml`:

   ```yaml
   extensions:
     - ~/aop-extensions/script-nodes
   ```

2. Add a type named `script` to the process file of each project that wants one. `next` must name a type, but script nodes don't use it:

   ```yaml
   types:
     script:
       start: scheduled
       stages:
         scheduled: { next: { fired: vibe } }
   ```

3. List your scripts in `~/.aop/script-nodes.yaml`. They run in that folder, through your shell:

   ```yaml
   check_main:
     description: Asks for a fix when main's CI fails.
     run: node ../aop-extensions/script-nodes/scripts/check_main.mjs
     every_minutes: 10       # 5 if left out
     timeout_seconds: 60
   ```

4. Restart `aop serve`. Later edits to `script-nodes.yaml` apply without a restart.

Only that file says what can be executed: the API picks from it by name. Keep it out of agents' reach, like the rest of `~/.aop`.

## Writing a script
It gets the node as JSON on stdin:

```json
{ "id": "…", "title": "…", "description": "…", "project": { "id": "…", "name": "…", "path": "…" } }
```

It prints nothing when there's nothing to do, or the children to create, at most 5:

```json
{ "children": [{ "key": "main-broken", "title": "Fix main: CI", "body": "…", "type": "dev" }] }
```

- `key` (the title if left out) stops repeats: no child is created while an earlier one with that key is unfinished. If you invalidate that child, the key stays quiet until a run doesn't report it.
- `type` is where the child starts: your process's own start if left out.
- Exiting with anything but 0, or printing anything else, is a failure. It shows on the node, creates nothing, and is tried again next time.

## check_main
Creates one child when any GitHub Actions run failed on the newest commit of the project's default branch. It waits for every run on that commit to finish. Needs `gh`, logged in, and a project with a path.

## check_mutation
Creates one child when the newest finished nightly or manual run of the `mutation` workflow failed on the project's default branch. It stays quiet if a PR with a title starting `mutation-fix` has merged since that run started. Needs the same as check_main.

```yaml
check_mutation:
  description: Asks for a fix when the nightly mutation run fails.
  run: node ../aop-extensions/script-nodes/scripts/check_mutation.mjs
  every_minutes: 1440
  timeout_seconds: 600    # generous, as a timeout waits a day to try again
```

The first run sets the time of day, so pick the script once the nightly run has usually finished.

## Develop
In this folder, `npm install`, then `npm test`. `package.json` and `node_modules` are for the tests only: AOP's build skips both, and the extension's code runs on AOP's own dependencies.
