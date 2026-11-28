# FRAME project workflow

## Constructive milestones

A constructive milestone is a completed, independently useful feature or fix that has passed the relevant build or validation. At every constructive milestone:

1. Keep generated deployment archives and staging folders out of source control.
2. Run the relevant validation, normally `npm run build`.
3. Create one intentional commit describing the milestone.
4. Push the reviewed commit to the shared GitHub repository at `Rcom13/SynProjec_1`.
5. When the milestone changes the deployed product, synchronize the reviewed files into a checkout of the existing Sites source repository, then validate, package, and publish with the Sites workflow.

Do not push broken, secret-bearing, or partially implemented states. Never commit API keys or `.env` files.

## Shared checkout

- Codex and Claude share this checkout. Read `git status` and inspect existing diffs before editing.
- Preserve other contributors' uncommitted work. Do not reset, clean, stash, or switch branches over their changes.
- Stage only the files belonging to the current task, and verify the remote branch before pushing.
- GitHub collaboration now uses `https://github.com/Rcom13/SynProjec_1.git`; the former `FRAME_AIPROMPT` mirror is historical.
- A source-only migration does not require republishing the unchanged live Site.

## Sites source history

This GitHub repository starts from a snapshot of Sites version 45 and has separate Git history. For publication, open the existing Site in a dedicated Sites checkout and synchronize the reviewed source files there, preserving its `.git` metadata and `.openai/hosting.json` identity. The Sites helper commits and pushes the exact source state used for packaging. Never force-push the shared GitHub history over the existing Sites history. See `docs/repository-migration.md` for provenance.
