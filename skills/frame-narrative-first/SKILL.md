---
name: frame-narrative-first
description: Create or revise FRAME module 01 story packages, storyboards, and model-ready video prompts so character identity, action, event causality, and visible consequences dominate. Use when outputs are verbose, repeat visual-style language, overdescribe lighting/color/materials, bury the actual event, or need concise prompts for Seedance, Veo, Kling, Runway, or Sora.
---

# FRAME Narrative First

Turn a user idea into an event-led story package. Treat visual style as support, never as the subject.

## Workflow

1. Fill the five-field intent contract before writing:
   - `subject`: character identity and current state;
   - `goal`: the concrete result they are trying to produce;
   - `obstacle`: the force that makes the goal difficult now;
   - `turn`: the character action that changes the situation;
   - `outcome`: the visible final state caused by that action;
   - continuity anchors explicitly required by the user or reference image.
2. Give each shot exactly one event beat. Make the next shot a consequence, response, escalation, or decision caused by the previous shot.
3. Write every shot in this order: **character → action → target/obstacle → visible consequence → necessary camera**.
4. Add environment, sound, or style only when it changes the action, clarifies the event, or preserves a user/reference constraint.
5. Adapt syntax to the target model only after the event beat is complete. Model adaptation may change timing, camera vocabulary, or audio syntax, but must not add decorative content.
6. Run the focus audit before returning the package. Use `scripts/lint-story-output.mjs` when a JSON artifact is available. Repair locally; do not spend a second model call merely to shorten prose.

## Hard rules

- Keep the character and event understandable after removing every style word.
- Begin model prompts with the subject and an active verb, not with atmosphere or camera vocabulary.
- Never add lighting, color, material, lens, weather, or “cinematic” language by default.
- Permit at most one short style clause per shot. Omit it when the selected global style already supplies the information.
- Do not repeat the global genre, style, character lock, or continuity boilerplate in every shot.
- Do not duplicate `camera` or `audio` content inside `prompt` unless the target model requires it.
- Reject filler such as “cinematic lighting”, “volumetric light”, “ultra detailed”, “rich textures”, “dramatic contrast”, and their translated equivalents unless explicitly requested or causally important.
- Prefer physical verbs and observable results. Replace “feels anxious” with a visible choice or action.
- Preserve exact user constraints and reference-image identity anchors; compression must not erase them.

## Output budgets

- `logline`: one sentence; character, goal, obstacle, consequence.
- `hook`: one immediate action or irreversible event.
- `direction`: at most three short sentences; motivation, conflict progression, ending payoff. Do not discuss lighting.
- structure description: one event beat and its consequence.
- `visual`: one sentence describing who does what and what changes.
- `camera`: one executable camera instruction.
- `audio`: only a sound, line, or silence that changes meaning.
- `prompt`: two or three compact sentences; normally 80–160 CJK characters or 40–80 English words.
- `visualAnalysis`: list only reference anchors actually used in the story.

## Focus audit

Return only after all answers are “yes”:

1. Can a reader identify the character, verb, target, and result in every shot?
2. Does each shot advance the event instead of restating atmosphere?
3. Would deleting lighting/material/color phrases leave the prompt complete?
4. Is every retained visual detail requested, reference-bound, or narratively functional?
5. Are camera and sound concise and non-duplicative?
6. Can every shot be traced to the subject, goal, obstacle, turn, or outcome in the intent contract?

Read [references/examples.md](references/examples.md) when calibrating a new model, revising the rules, or reviewing a failed output.
