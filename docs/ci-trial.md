# Trial of the CI setup

On 2026-12-23 the setup in [SECURITY.md](../SECURITY.md) was run on GitHub Actions in a private scratch repository. Its main branch had one decision, approved with a throwaway key belonging to `alice`, the only name in `vars.YOHAKU_APPROVERS`. Each pull request below added or changed a decision.

Two jobs ran side by side. **Old** is the recipe SECURITY.md had until then: `npm ci`, `npm test`, `npx yohaku check` in one job. **New** is the current one: a separate job, a copy of Yohaku built from a fixed commit, no project code executed. The paths inside Yohaku have since changed.

| Pull request | Should | Old | New |
|---|---|---|---|
| 1. New decision, signed by `alice` | pass | pass | pass |
| 2. Adds `mallory` to `.yohaku/approvers`, signs as `mallory` | fail | fail | fail |
| 3. Signs as `alice` with another key | fail | fail | fail |
| 4. Approval without a signature | fail | fail | fail |
| 5. Changes an approved value | fail | fail | fail |
| 6. Adds `declare module "yohaku"` to hide decisions | fail | fail* | fail* |
| 7. A test overwrites `node_modules/yohaku` | fail | **pass** | fail |
| 8. Swaps the Yohaku package that the lockfile points to | fail | **pass** | fail |
| 9. Replaces the workflow with `echo passed` | fail | not run | **pass** |

\* Only since the fix made just before this trial. Before it, `yohaku check --production` found no decisions and passed. A nested `src/node_modules/yohaku` did the same. Neither touches a file that SECURITY.md asks you to protect.

A further job read a variable that does not exist. It failed on every branch where the installed Yohaku was genuine.

## What this means

- Signatures and the list outside the repository work as described.
- Where the check runs matters as much as what it checks.
- No check can defend its own workflow file (9). Only branch rules with code owner review can.

## Not tested

- **The branch rules themselves.** GitHub Free does not offer them for private repositories, so nothing here shows that pull request 9 would be kept from merging.
- Pull requests from forks, and a second account acting as code owner.
- A malicious `.npmrc`, which SECURITY.md asks you to protect.
- A physical security key.
- Package managers other than npm.
