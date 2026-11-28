# Release architecture and public snapshot boundary

The private House Planner installation uses a guarded release sequence. This public source copy
retains the implementation for engineering inspection, with example configuration and a repository
ID of zero that rejects promotion until an operator deliberately configures an independent setup.
The public repository is not a production deployment source.

## Private product release design

1. Start from clean committed source and verify a recoverable production backup.
2. Run static/documentation checks, unit tests, compilation and affected bounded browser cases.
3. Build a zero-traffic candidate and verify readiness plus its exact source commit and tree.
4. Merge that exact candidate normally and verify trusted main CI against the deployed baseline.
5. Promote the same revision and verify traffic, source provenance and endpoint contracts.

[deploy-gcp.ps1](../../scripts/deploy-gcp.ps1), [release-source.mjs](../../scripts/release-source.mjs),
[release-ci.mjs](../../scripts/release-ci.mjs) and [release-qa.mjs](../../scripts/release-qa.mjs)
illustrate source/evidence checks. They require explicit installation identities, current backups,
reviewed workflows, trusted credentials and fresh source-specific results. Public CI cannot provide
production deployment authorization.

## Public CI

Public CI runs documentation validation, ESLint, unit tests, a webpack production build and bounded
synthetic Playwright coverage. The initial snapshot uses the small CI smoke suite because it has
no previous public commit. Later changes use the affected-flow selector. Full browser and emulator
regression remain manual and require explicit approval; neither publication nor a routine push
runs the full suite. No public workflow holds production credentials or performs a cloud deployment.

The retained manual full-regression workflow is optional. The manual cloud-QA workflow supplies
configuration guidance only; it does not authenticate to cloud resources or launch paid jobs.
An independently configured installation would need its own separately reviewed workflow.

## Production continuity

The original private repository remains responsible for the running product and releases.
Its current release verifier pins its own repository identity, privacy, exact candidate and normal
merge ancestry. Creating this separate public copy leaves those inputs unchanged.

Changing repository identity, visibility or operational history requires a deliberate migration
and fresh validation. An existing running revision does not stop merely because Git history changes,
but old commit-based evidence cannot authorize newly created commits. Preserve those safeguards.

## Planned transfer to the public source repository

The first production release from this repository needs a reviewed transition because the live
private tree cannot be the first parent of a public merge. Keep the existing release verification
in force while reviewing that transition.

- Record the live revision, immutable image digest, private source commit and tree, and the public
  repository ID and baseline. Review the full private-to-public source diff in a private checkout.
- Pin the public CI workflow and browser selector. For the transition, derive required browser
  coverage from the deployed-to-candidate diff and verify fresh CI on the exact public candidate
  and its normal merge. Public CI uses synthetic configuration.
- Keep production settings and credentials under operator control. Verify a backup and build a
  zero-traffic revision from the clean public candidate with the existing runtime identities,
  project and workbook settings, and live feature opt-ins. Verify readiness and source provenance.
- Promote the reviewed candidate only while the recorded baseline still serves all traffic.
  Verify the live demo and production route contracts. Retain the previous revision as the rollback
  target and verify the ordinary release path from the new baseline before archiving the private repo.

## Independently authorized installations

Provide Firebase and Google Cloud resources, permissions, budgets and secrets for your installation.
For an existing installation, provide its Firebase web configuration and
`NEXT_PUBLIC_HOUSE_PLANNER_LEGACY_PROJECT_ID` as Docker build arguments. Set
`HOUSE_PLANNER_LEGACY_PROJECT_NAME` and `HOUSE_PLANNER_LEGACY_WORKBOOK_KEY` at runtime to preserve
legacy project and workbook behavior. Keep installation values in operator-controlled configuration.
Live AI is disabled by default; an explicit opt-in is not a substitute for access entitlements,
rate limiting and spend controls. See [development](../../DEVELOPMENT.md), [security](../architecture/security.md),
[history boundaries](history-migration.md) and [snapshot provenance](../portfolio/snapshot.md).
