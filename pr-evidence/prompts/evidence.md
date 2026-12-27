# Evidence

Show a human what the work looks like, so they can approve or reject each piece without running it.

## Gather
- Work from the branch the earlier stage left. If it isn't in your workspace, check it out into a worktree of your own.
- For each screen or flow the change touches, make one file:
  - a screenshot (png) of each state that matters, at desktop and mobile widths when layout changes;
  - a short screen recording (mp4 or webm) when the change is motion or a flow;
  - a self-contained HTML page for a prototype, with its CSS and scripts inline and no external requests.
- Recordings often open blank while the page loads. Look at each one to find the second its content first shows: open it in a browser, seek through it and take screenshots.
- Name each file for what it shows, such as `settings-page-mobile.png`. The name is what the reviewer sees.
- Up to 10 MB each, or 50 MB for a recording. Keep the set small: what a reviewer needs, nothing more.
- Write the files outside the repo, and never commit them.

## Upload
- Call `pr_evidence_upload` once per file, with its absolute path and a one-line caption saying what to look at.
- Give every recording a `start`: the second its content first shows, so the reviewer never sees the blank opening. `pr_evidence_set_start` changes it later, keeping the verdict.
- Uploading a name again replaces that file and clears its verdict. Do that to fix one a reviewer rejected.
- `pr_evidence_list` shows what's there, with each file's verdict and comment.
- `pr_evidence_hide` takes files the reviewer is done with out of the review, by name prefix. The files and their verdicts stay.
- `pr_evidence_clear` removes files that no longer apply: all of them, or those whose names start with a prefix.

## Hand over
- Post one message: what you uploaded, and anything you couldn't show.
- Then move on with the outcome this stage gives for evidence being ready.
