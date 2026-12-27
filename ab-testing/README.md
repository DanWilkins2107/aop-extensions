# ab-testing

An AOP extension that tests whether a change to how Claude starts helps, such as Code Mode, a skill or a model. New nodes are split at random between two sides, A and B, and a page compares them.

## What it adds
- **An "Experiments" link** in the top bar, to a page at `/ext/ab-testing`. Start an experiment on one project's new nodes of one type, up to a number of nodes, and compare the sides. One takes nodes at a time.
- **`bin/ab-claude.mjs`**, which starts every agent, with its node's variant.
- **Routes** under `/api/ext/ab-testing`: GET `/state`, POST `/experiments`, POST `/experiments/<id>/stop`, GET `/experiments/<id>/results`, and POST `/assign`, which the launcher calls.

## Set up
1. Clone `aop-extensions` and list this folder in `config.yaml`. Put the launcher in front of your usual command there, by its full path, as `~` doesn't work in a command on Windows:

   ```yaml
   agent_session_command: node C:/Users/you/aop-extensions/ab-testing/bin/ab-claude.mjs claude --permission-mode auto
   extensions:
     - ~/aop-extensions/ab-testing
   ```

2. List your experiments in `~/.aop/ab-testing.yaml`. A side you leave out starts as usual:

   ```yaml
   code-mode:
     description: Does Code Mode save tokens?
     b:
       env: { CLAUDE_CODE_EXPERIMENTAL_CODE_MODE: 1 }

   review-skill:
     b:
       args: [--plugin-dir, ~/plugins/review-skill]

   model:
     a: { args: [--model, opus] }
     b: { args: [--model, sonnet] }
   ```

3. Restart `aop serve`. Later edits to `ab-testing.yaml` apply without a restart, to experiments you start from then on.

**The launcher starts every agent**, so moving or breaking that file stops them all. To take it out, restore your usual command and restart. If it can't find out an agent's side, it starts your usual command and says so in the run's log.

`env` and `args` can change anything about how agents run, including their permissions. The API only starts experiments by name, so keep the file out of agents' reach, like the rest of `~/.aop`.

## How nodes join
- A node joins when its first agent starts, if it was created after the experiment started. It keeps its side for good, even after you stop the experiment, as some sessions, such as Code Mode's, only resume the way they started.
- Sides are random within each pair of nodes, so they stay level.
- The children of a node that's broken down are new nodes, each with a side of its own.
- `aop steer` sessions start as usual, whatever the node's side.

## Reading the results
- Tokens and time are per node at `done`. Failed runs and times sent back cover every node that joined.
- "Sent back" counts a person choosing the outcome `further_changes`. For other outcomes, give the experiment `sent_back: [changes]`.
- Nodes vary a lot, so a small gap over a few nodes means little. Decide the number of nodes first, and wait for them to finish.

It can't test changes to AOP's own stages and prompts, or to a repo's code. To test an edit to a skill you already have, make sure the installed copy doesn't load as well.

## Develop
In this folder, `npm install`, then `npm test`. `package.json` and `node_modules` are for the tests only: AOP's build skips both, and the extension's code runs on AOP's own dependencies.
