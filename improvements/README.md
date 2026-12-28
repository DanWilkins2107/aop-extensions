# improvements

An AOP extension for changing how agents work. Turn a message into an improvement, an agent drafts the change to a skill or stage prompt, and you review it as a diff, then save it or have a PR raised.

An improvement is an ordinary node, in a project you set aside for them. The Improvements tab stands in for that project.

## What it adds
- **An Improvements tab** on the home page, with every improvement, New improvement, and a link to the project's settings. The project isn't listed under Projects.
- **A + on every message** outside that project, to make an improvement from it.
- **Proposed changes** on an improvement's page: each file as a diff against the real one, which you can edit.
- **Save locally** at a human stage: writes the proposals you're looking at to their real files, and finishes the improvement.
- **Tools** for agents: `improvements_proposals`, `improvements_propose` and `improvements_withdraw`. None writes a real file.
- **A process**, `stages.yaml`, and its prompts: draft, review, raise a PR.
- **Routes** under `/api/ext/improvements`.

Proposals are kept in `~/.aop/ext-data/improvements`.

## Set up
1. Create a project for improvements, such as "Improvements". Set its path to your skills folder, so agents start there. If AOP had improvements built in and you'd used them, it already made this project, with the ID `improvements`.
2. In `config.yaml`, list this folder, and give the project this process, by the project's ID:

   ```yaml
   extensions:
     - ~/aop-extensions/improvements
   project_stages:
     <project ID>: ~/aop-extensions/improvements/stages.yaml
   ```

3. Create `~/.aop/improvements.yaml`:

   ```yaml
   project: <project ID>   # or its name
   path: ./skills          # the folder improvements may change; this is the default
   ```

4. Restart `aop serve`. Later edits to `improvements.yaml` apply without a restart, once you reload the page.

## What can change
Files in `path`, and the stage prompts in your process files' folders. Never `config.yaml`, a process file, or AOP's database, logs or extension data.

- Only a save from the page writes them: agents' tools can't. It's refused if a proposal, or the real file, has changed since you saw it.
- `path` is only in `improvements.yaml`, so keep that out of agents' reach, like the rest of `~/.aop`.
- Raise PR is offered only when `path` is inside a git repo.
- Saved stage prompts apply when `aop serve` next restarts.

## Develop
In this folder, `npm install`, then `npm test`. `package.json` and `node_modules` are for the tests only: AOP's build skips both, and the extension's code runs on AOP's own dependencies.
