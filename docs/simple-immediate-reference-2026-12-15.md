# Simplified existing immediate registration

## Scope

Replace the existing registration form, spreadsheet template, import endpoints and link selector. This is not a second catalogue or a new table. Only order number and description are collected. Worksite/week remain derived from the existing selected week and caller access.

The justification-08 link only explains why a programmed task was not performed. The proposed migration removes the old final block that marked linked immediates executed. It does not change SAP imports, hour appropriation, RS functions or historical task statuses.

## Duplicates and historical compatibility

- One authenticated SQL registration transaction handles both existing endpoints. Planning/admin permissions, caller password gate, RLS and worksite access remain enforced.
- A per-week transaction advisory lock and deterministic source key prevent duplicate creations through concurrent new registration/import requests.
- Existing immediate order in the same week/site is reused, never overwritten. No old activity, confirmation, hours, description, status or ID is deleted or merged.
- Selector groups existing operation-level duplicates by order; when there is an existing selection it keeps that exact historical ID. Explicitly unselecting an order removes its legacy sibling IDs from the new draft only.
- New references carry no confirmation, hours, centre, specialty or scheduled date and start as `Sem apontamento`. No execution is inferred from registering or linking them.
- Weekly programming imports and the weekly workbook template are untouched; only the immediate-specific two-column template changes. Old immediate spreadsheets may still be read, but only order/description are submitted, and existing registrations are reused.

## Rollout gate

Update 2026-12-15: the supported registered migration `0010_simple_immediate_reference` was applied once. Independent verification: only `register_simple_immediates` and `bulk_update_activity_reports` changed/added, no functions removed; all ten prior ledger rows unchanged. Both functions remain SECURITY INVOKER and linked immediates no longer receive an EXECUTADO update. AI application cost was 0.7 credit. The proposal below remains only as a test/reference artifact, outside the active queue; never apply it again.

`drizzle/proposed/simple-immediate-reference.sql` is deliberately outside the active migration queue until application is authorized and coordinated with publication. Apply it through the supported registered migration mechanism before releasing the RPC-dependent form. Do not publish frontend alone. No production mutation or Lovable AI request was performed during this implementation.

Validation includes the real old CHECK plus the deployed leader rule in isolated PostgreSQL, duplicate reuse in one/multiple submissions, preserved legacy values, atomic batch validation, role/password/site rejection and unchanged complete immediate row after justification-08 linking. Tests and production compilation are run separately. No production activity was edited for testing.
