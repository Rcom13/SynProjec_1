# FRAME project workflow

## Constructive milestones

A constructive milestone is a completed, independently useful feature or fix that has passed the relevant build or validation. At every constructive milestone:

1. Keep generated deployment archives and staging folders out of source control.
2. Run the relevant validation, normally `npm run build`.
3. Create one intentional commit describing the milestone.
4. Push the reviewed commit to your dedicated branch in `Rcom13/SynProjec_1`, never directly to `main`.
5. When the milestone changes the deployed product, synchronize the reviewed files into a checkout of the existing Sites source repository, then validate, package, and publish with the Sites workflow.

Do not push broken, secret-bearing, or partially implemented states. Never commit API keys or `.env` files.

## Responsibilities

- Codex owns website frontend development on `codex-code`: pages, UI components, styling, responsive layouts, accessibility, frontend interactions, and client-side API integration.
- Claude Code owns backend development and tests on `claude-code`: API routes, server logic, database schemas and migrations, Worker behavior, and test implementation and maintenance.
- Since 2026-11-28 the project owner has also asked Claude Code to optimize and refine the frontend on `claude-code`. Before either contributor edits a frontend file, read `docs/collaboration.md` and the other branch's latest commits so the same file is not changed on both branches at once.
- Frontend ownership primarily covers UI files in `app/` and assets in `public/`. Backend ownership covers `app/api/`, server and security helpers, `db/`, `drizzle/`, and `worker/`; test ownership covers `tests/`. Directory overlap does not change these responsibilities.
- Codex preserves backend contracts and existing tests. Record proposed API or shared configuration changes for coordination before changing backend-owned files.
- Both contributors still run the existing checks relevant to their changes and follow the protected-main merge policy. Claude owning tests does not exempt frontend changes from validation.

## Branch and merge policy

- Codex develops and pushes on `codex-code`; Claude develops and pushes on `claude-code`.
- `main` is reserved for complete, tested versions. Never push directly to `main`, force-push it, or delete it.
- Merge into `main` only through a pull request after the full task is complete, all required build and test checks pass, and the PR is up to date with `main`.
- Run `npm test` (production build plus all existing tests) before proposing a merge. A green check is required but does not replace checking that the requested work is complete.
- Do not merge partial implementations or skip failing checks. A change after validation requires fresh checks for the new commit.

## Shared checkout

- Codex uses `C:\Users\WK\Desktop\Project` on `codex-code`; Claude has a separate worktree at `C:\Users\WK\Desktop\Project-claude` on `claude-code`. Read `git status` and inspect existing diffs before editing.
- Preserve other contributors' uncommitted work. Do not reset, clean, stash, or switch branches over their changes.
- Stage only the files belonging to the current task, and verify the remote branch before pushing.
- GitHub collaboration now uses `https://github.com/Rcom13/SynProjec_1.git`; the former `FRAME_AIPROMPT` mirror is historical.
- A source-only migration does not require republishing the unchanged live Site.

## Sites source history

This GitHub repository starts from a snapshot of Sites version 45 and has separate Git history. For publication, open the existing Site in a dedicated Sites checkout and synchronize the reviewed source files there, preserving its `.git` metadata and `.openai/hosting.json` identity. The Sites helper commits and pushes the exact source state used for packaging. Never force-push the shared GitHub history over the existing Sites history. See `docs/repository-migration.md` for provenance.
