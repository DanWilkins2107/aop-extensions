# pr-evidence

An AOP extension for reviewing prototypes, screenshots and recordings inside AOP. Agents upload files to a node; you approve or reject each one, with a comment, on the node's page.

Everything stays on your machine, under `AOP_HOME/ext-data/pr-evidence/<node>/`.

## What it adds
- **Tools** for agents: `pr_evidence_upload` (a file's absolute path, and a caption) and `pr_evidence_list` (each file's verdict and comment).
- **Routes** under `/api/ext/pr-evidence/nodes/:node/items`: list, upload (JSON, base64), serve a file, and set a verdict.
- **An Evidence panel** under a node's description. Images, videos and HTML prototypes show in place. Prototypes run in a sandboxed frame that can't reach AOP's API. **Post review** sends the verdicts to the node's messages, for the next agent to read.
- **A stage prompt**, `pr-evidence:evidence.md`, telling an agent to capture and upload evidence.

Files: png, jpg, gif, webp, svg, mp4, webm or html, up to 10 MB each. Uploading the same name again replaces the file and clears its verdict.

## Set up
Clone it into a folder named `pr-evidence`, the extension's name, and list it in `config.yaml`:

```yaml
extensions:
  - ~/pr-evidence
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
`npm install`, then `npm test`. `package.json` and `node_modules` are for the tests only: AOP's build skips both, and the extension's code runs on AOP's own dependencies (`hono`, `zod`, `react`).
