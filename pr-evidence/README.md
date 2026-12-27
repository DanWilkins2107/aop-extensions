# pr-evidence

An AOP extension for reviewing prototypes, screenshots and recordings inside AOP. Agents upload files to a node; you approve or reject each one, with a comment, on the node's page.

Everything stays on your machine, under `AOP_HOME/ext-data/pr-evidence/<node>/`.

**Not safe with a sandbox yet.** `pr_evidence_upload` runs outside the agent's sandbox and opens any path it's given, so an agent can upload any file you can read, even one its sandbox blocks. Any agent can also clear, hide or replace any node's evidence. If you rely on a sandbox, don't enable this extension.

## What it adds
- **Tools** for agents: `pr_evidence_upload` (a file's absolute path, a caption, and the second a video starts playing at), `pr_evidence_set_start` (changes that second later, keeping the verdict), `pr_evidence_list` (each file's verdict and comment), `pr_evidence_hide` (takes files whose names start with a prefix out of the review, keeping them and their verdicts) and `pr_evidence_clear` (every file, or those whose names start with a prefix).
- **Routes** under `/api/ext/pr-evidence/nodes/:node`: list, upload (JSON, base64; files over 8 MB go in parts to `/parts` first), hide, clear, serve a file, set a video's start, set a verdict, and read or set when the evidence was last viewed.
- **An Evidence panel** under a node's description, showing one file at a time: flick through with prev and next or the arrow keys. Images, videos and HTML prototypes show in place. A video with a start plays from there, and can't be scrubbed back past it. At `prototype_review` it shows even when nothing was uploaded. Prototypes run in a sandboxed frame that can't reach AOP's API. **Post review** sends the verdicts to the node's messages, for the next agent to read. **Mark viewed** folds the panel to one line until a file is uploaded after it. Hidden files are left out of all this: **N hidden** opens them.
- **A stage prompt**, `pr-evidence:evidence.md`, telling an agent to capture and upload evidence.

Files: png, jpg, gif, webp, svg or html up to 10 MB each, and mp4 or webm up to 50 MB. Uploading the same name again replaces the file, clears its verdict, and shows it if it was hidden. Nothing is deleted on its own: clear a node's evidence once it's done, for example from the stage that merges its work.

## Set up
Clone `aop-extensions` and list this folder in `config.yaml`. The folder's name, `pr-evidence`, is the extension's name:

```yaml
extensions:
  - ~/aop-extensions/pr-evidence
```

Restart `aop serve`, which type-checks and builds it.

Then wire the prompt into your process. For example, in `stages.yaml`:

```yaml
stages:
  evidence:        { turn: agent, color: "#35a98b", prompt: pr-evidence:evidence.md }
  evidence_review: { turn: human, color: "#a48be6" }

types:
  dev:
    start: implement
    stages:
      implement:       { next: { implemented: evidence } }
      evidence:        { next: { ready: evidence_review } }
      evidence_review: { next: { approve: merge_to_main, changes: implement } }
```

## Develop
In this folder, `npm install`, then `npm test`. `package.json` and `node_modules` are for the tests only: AOP's build skips both, and the extension's code runs on AOP's own dependencies (`hono`, `zod`, `react`).
