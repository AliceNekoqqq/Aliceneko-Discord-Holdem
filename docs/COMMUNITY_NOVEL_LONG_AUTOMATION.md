# Long-form outline automation

This feature is scoped to the existing editor-only novel and remains off until explicitly enabled in Long-form Archive → AI long-form automation. Continuity tracking must also be enabled. It reuses the authenticated writing queue and the **novel planner model** (not the general chat model). It never writes a chapter, sends a Discord message, or republishes archived text by itself.

## Flow

1. If an existing first chapter predates the clue ledger, analyze only the exact approved chapter. A historical clue needs an exact literal quote, is open rather than a new canonical fact, and cannot rewrite the chapter or an existing clue. Ambiguous candidates stay private for explicit editorial review; a failed/declined backfill can be skipped explicitly without inventing evidence.
2. Before the first new daily batch, generate a private full-book/volume candidate grounded in approved canon, scoped permissible data and the editor's optional private initial direction. The editor previews the complete candidate in pages and confirms it once. Nothing becomes the approved outline until that happens.
3. For each new batch, after the next chapter poll has settled, the same planner can propose changes based on actual progress and existing clues. Completed volumes are immutable. Minor future-only additions and next-volume extensions may save automatically; significant changes remain pending private editorial confirmation. An old approved outline is never erased by a failed request.
4. Day plans and writers receive the latest approved outline and existing evidence-based ledger through the established continuity context. A pending initial candidate, unsafe major proposal, or missing next-volume coverage can block a new batch, rather than allowing an endless or conflicting generation. Explicitly pausing automation preserves all approved archive state and returns to manual maintenance.

The job ID, work scope, basis chapter, cast authorization version, tracking/automation revision and outline revision are bound to each attempt. A stale approval cannot update newer work. Unknown/failed API results are retained and not automatically retried; a complete length-marked response is usable only if the full strict candidate validates. Preview is editor-only. Model input never includes unrestricted Discord/group history, real keys, or general chat configuration.

## Verification

Use `node --test community-novel*.test.mjs gemini-writing-jobs.test.mjs` with isolated SQLite and mock fetch. Production model and mobile Discord acceptance are separate; do not infer them from local tests.
