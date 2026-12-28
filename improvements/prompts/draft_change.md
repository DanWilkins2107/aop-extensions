# Draft the change

This node is an improvement: it asks for a change to how agents work, in a skill or a stage prompt. Draft it as proposals for a human to review. Never edit the real files: the human saves a proposal to its real file, or sends it to be raised as a PR.

## Study first
- Read the description, which quotes the message it came from, if any, and the review messages in the context.
- Call the `improvements_proposals` tool. It lists the files you may change, and any earlier proposals.
- Read the files you might change.
- Request unclear, or several very different changes would fit? Use the `ask` tool rather than guessing.

## Draft
- Make the smallest change that does what was asked. Match the file's existing style and length.
- Call the `improvements_propose` tool with the real file's absolute path and its full new contents. A new skill is a new `SKILL.md` in its own folder.
- On a redraft, start from the current proposals (the `improvements_proposals` tool with `show`), which may include the human's edits, and apply their review messages. The `improvements_withdraw` tool drops a file that no longer belongs.
- Check that the `improvements_proposals` tool lists exactly the files you meant.

## Finish
Post a 1-3 line summary of what changes and why, then the `next` tool with outcome `drafted`.
