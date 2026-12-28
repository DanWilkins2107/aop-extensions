# ab-testing

An AOP extension that tests whether a change to how Claude starts helps, such as Code Mode, a skill or a model. Every experiment in your config runs all the time: each new node is put at random on one of its two sides, A or B, so the evidence builds up as you work.

## What it adds
- **An "Experiments" link** in the top bar, to a page at `/ext/ab-testing` that lists the running experiments.
- **`bin/ab-claude.mjs`**, which starts every agent, with its node's side of each experiment.
- **Routes** under `/api/ext/ab-testing`: GET `/state`, GET `/results`, and POST `/assign`, which the launcher calls.

## Set up
1. Clone `aop-extensions` and list this folder in `config.yaml`. Put the launcher in front of your usual command there, by its full path, as `~` doesn't work in a command on Windows:

   ```yaml
   agent_session_command: node C:/Users/you/aop-extensions/ab-testing/bin/ab-claude.mjs claude --permission-mode auto
   extensions:
     - ~/aop-extensions/ab-testing
   ```

2. List your experiments in `~/.aop/ab-testing.yaml`. Each runs for as long as it's there. A side you leave out starts as usual:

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

3. Restart `aop serve`. Later edits to `ab-testing.yaml` apply without a restart.

**The launcher starts every agent**, so moving or breaking that file stops them all. To take it out, restore your usual command and restart. If it can't find out an agent's side, it starts your usual command and says so in the run's log.

`env` and `args` can change anything about how agents run, including their permissions. No route changes the experiments, but keep the file out of agents' reach, like the rest of `~/.aop`.

## How nodes join
- A node of any project and type joins every experiment when its first agent starts. It keeps its sides for good, even once an experiment is out of the config, as some sessions, such as Code Mode's, only resume the way they started.
- Sides are random within each pair of nodes, so they stay level.
- Each experiment picks its sides separately, so several can run at once. Don't let two set the same variable or option.
- Changing an experiment's `a` or `b` starts it afresh. Put the old ones back and it carries on from where it was.
- The children of a node that's broken down are new nodes, each with a side of its own.
- `aop steer` sessions start as usual, whatever the node's sides.

## Reading the results
Ask Claude to read `/api/ext/ab-testing/results` on your AOP server. It has every experiment so far, with a comparison of its sides and each node's own numbers.

- Tokens and time are per node at `done`. Failed runs and times sent back cover every node that joined.
- "Sent back" counts a person choosing the outcome `further_changes`. For other outcomes, give the experiment `sent_back: [changes]`.
- Nodes vary a lot, so a small gap over a few nodes means little. Decide how many you need before you look, as a gap that comes and goes can look real for a while.

It can't test changes to AOP's own stages and prompts, or to a repo's code. To test an edit to a skill you already have, make sure the installed copy doesn't load as well.

## Develop
In this folder, `npm install`, then `npm test`. `package.json` and `node_modules` are for the tests only: AOP's build skips both, and the extension's code runs on AOP's own dependencies.
