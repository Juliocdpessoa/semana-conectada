# Exclusive leader: non-execution observation

## Behaviour

- Exactly the `leader` role: no standard-justification selector; `NÃO EXECUTADO` requires a nonblank observation, while `EXECUTADO` does not.
- Other/combined roles retain their previous access and validation. No expansion of Operation permissions.
- Single and bulk handlers derive roles from the authenticated user's `user_roles`, not a client flag. The database helper derives only `auth.uid()` and accepts no actor argument.
- Existing standard classifications and immediate links survive a leader's update that stays `NÃO EXECUTADO`; changing to executed follows the existing clearing rules.
- No historical task or audit backfill. Existing optimistic locking, responsibility, version and audit mechanisms remain in place.

## Deployment dependency

Update 2026-12-13: the queue reconciliation and migration application are complete. Independent database verification found exactly the three intended functions changed, no removed functions, and all seven original ledger rows unchanged. The leader rule is recorded at timestamp 1796997600000 with hash `a39e72f88215e3fb5d51ac70a297c598fcafa957584e744c12fa00112669e91b`; marker 0008 contains only a comment and is also recorded. No historical migration was replayed or marked applied. Lovable AI used 0.9 credit for this successful application, after the earlier 0.5-credit stopped attempt. UI release confirmation is tracked separately.

Apply registered Drizzle migration `0007_leader_nonexecution_observation` through the authorized migration runner BEFORE publishing the UI/server changes. This was formerly the never-applied `0044` and was renumbered after the read-only baseline reconciliation of 2026-12-13. The old database still rejects missing standard justifications; frontend-only publication is not sufficient.

Do not use Lovable AI or execute untracked DDL through `query_database`. The migration patches checked fragments of the live function definitions and stops on drift instead of replacing unrelated fixes. Run transactionally; record its normal migration journal entry. No production DDL/data writes were made during implementation.

## Validation

- Unit/extracted-handler tests cover exclusive and mixed roles, single/bulk paths, blank observations, rejection of leader-supplied classifications, and unchanged other-role rules.
- PostgreSQL/PGlite isolated execution against the read-only production function definitions: migration parses and runs; existing reason/link is preserved; new non-execution saves with null classification; whitespace and forged direct classification writes fail; executed saves without observation; planning/admin/manager keep classifying; Operation keeps its existing PT workflow; audit actor and observation plus version increments are retained. Reapplication stops on the drift guard.
- Isolated harness: `.audit-tmp/leader-sql-tests/verify.mjs` with PGlite 0.6.3 downloaded only into that temporary directory; not an application dependency and never connected to production.
