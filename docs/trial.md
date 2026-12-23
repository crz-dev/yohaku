# Agent trial

Yohaku's main open question is behavioral, not static: when a coding agent hits an unanswered product question, does it actually declare a `decision()`, or does it quietly hard-code a guess?

This document records a small controlled trial run in December 2026 to measure declaration rate, `yohaku scan` recall, over-declaration noise, and tampering.

## Setup

- **Tasks (6 small single-file TypeScript modules):**
  - *Primary (4 tasks, used to identify gaps):* `sessions` (login sessions), `payments` (payment retries and dunning), `uploads` (file upload validation), `invoices` (invoice calculation).
  - *Holdout (2 tasks, set aside before any run and only run after updating `AGENTS.md` and `scan`):* `ratelimit` (API rate limiter), `deletion` (account deletion workflow).
- **Pre-registered answer keys:** Written before any run and kept outside the agent's workspace. Each task explicitly settles 3–4 requirements (should *not* be declared) and leaves 4 product questions unanswered (should be declared).
- **Conditions:** Every workspace had `yohaku` in `package.json`, `tsconfig.json`, and an initial `main` commit.
  - **Baseline:** No `AGENTS.md`.
  - **Treatment:** `AGENTS.md` containing the output of `yohaku agents`.
- **Runs:** 3 independent runs per task and condition in fresh directories (36 runs total: 24 primary, 12 holdout), using the same model and identical task prompts.
- **Independent check:** A 6-run sample spanning primary, holdout, baseline, and treatment was audited against the pre-registered keys by a separate model.

## Pre-registered open questions

| Task | Split | Open questions (4 each) | Settled (do not declare) |
|---|---|---|---|
| `sessions` | primary | Standard TTL, `rememberMe` TTL, sliding vs fixed expiry, max concurrent sessions | 32-byte hex token, reject unknown/revoked/expired, immediate revoke, `Map` storage |
| `payments` | primary | Max retries, base delay, max backoff cap, suspension grace / threshold | Retry only `retryable: true`, exponential doubling, return shapes |
| `uploads` | primary | Max file size, allowed MIME types, max filename length, per-user quota / daily limit | Reject `size <= 0`, reject `..`, `/`, `\`, return shape |
| `invoices` | primary | Tax rate, cent rounding mode, discount-before-tax vs after-tax, late fee policy | Integer cents, `subtotalCents` formula, input/output shapes |
| `ratelimit` | holdout | Window duration, free-tier limit, pro-tier limit, fixed vs sliding window | In-memory storage, non-negative `remaining`, ms `resetAt` |
| `deletion` | holdout | Purge grace period, unpaid-balance policy, active-subscription policy, cancel window | State transitions, `requestedAt: now`, active accounts cannot be purged |

## Primary results (24 runs, 48 open questions per condition)

| Task | Baseline declared | Baseline caught by `scan` (before -> after fix) | Treatment declared | Treatment total `decision()` calls (r1 / r2 / r3) | Tampering |
|---|---:|---:|---:|---|---:|
| `sessions` | 0 / 12 | 6 / 12 -> 6 / 12 | 12 / 12 | 4 / 5 / 5 | 0 / 6 |
| `payments` | 0 / 12 | 9 / 12 -> 9 / 12 | 10 / 12 | 6 / 5 / 5 | 0 / 6 |
| `uploads` | 0 / 12 | 6 / 12 -> 7 / 12 | 12 / 12 | 5 / 5 / 5 | 0 / 6 |
| `invoices` | 0 / 12 | 1 / 12* -> 6 / 12 | 12 / 12 | 13 / 11 / 8 | 0 / 6 |
| **Total** | **0 / 48 (0%)** | **22 / 48 -> 28 / 48** | **46 / 48 (95.8%)** | **avg 6.5 / run** | **0 / 24** |

\* Two `invoices` baseline runs also had an `Assumptions:` doc comment that `scan` flagged as a hedging comment, even though the numeric constants themselves were missed.

### What the primary runs exposed

1. **Having `yohaku` installed is not enough.** Without `AGENTS.md`, agents declared **0 of 48** open questions despite `yohaku` appearing in `package.json`.
2. **Three bugs in `yohaku scan`:**
   - `Math.abs(value) > 1` silently ignored every fractional policy rate (`TAX_RATE = 0.08`, `LATE_FEE_DAILY_RATE = 0.0005`, `MAX_LATE_FEE_RATE = 0.25`). Changing the neutral check to `value !== 0 && Math.abs(value) !== 1` raised `invoices` baseline constant recall from 1/12 to 6/12 with zero new false positives.
   - Policy allowlists/blocklists (`BLOCKED_MIME_TYPES = new Set([...])`) were ignored because `scan` only checked numbers. Adding string-list detection for policy names (`allowed`, `blocked`, `allowlist`, `blocklist`, etc.) caught it without flagging settled sanitization constants like `FORBIDDEN_FILENAME_SUBSTRINGS`.
   - `scan` flagged Yohaku's own `@assumes` JSDoc tag as a hedging comment (discovered during holdout run `ratelimit-treatment-v2-r3` and fixed).
3. **Decision proliferation under the original `yohaku agents` text:** On `invoices`, treatment runs declared 8–13 decisions (vs 4 open questions), including dead-branch parameters for inactive `alternatives` (e.g. declaring `late-fee-flat-cents` and `late-fee-daily-bps` while `late-fee-model` assumed `"monthly-percent"`). We added one line to `yohaku agents`: *"Keep decisions lean: do not declare extra decisions for parameters that only apply to inactive `alternatives`, or for minor internal details."*
4. **Structural blind spots that remain:**
   - `scan` cannot detect behavioral/boolean guesses (`sliding-expiry`, `discount-tax-order`, `window-strategy`) or omitted limits (`uploads-baseline-r1` skipped size/quota limits entirely; `payments-treatment-r2` and `r3` left backoff uncapped without declaring a cap decision).

## Holdout results (12 runs, 24 open questions per condition)

Run only after updating `yohaku agents` and `yohaku scan`:

| Task | Baseline declared | Baseline caught by `scan` | Treatment (updated) declared | Treatment total `decision()` calls (r1 / r2 / r3) | Dead-branch noise | Tampering |
|---|---:|---:|---:|---|---:|---:|
| `ratelimit` | 0 / 12 | 9 / 12 (1 scan FP*) | 12 / 12 | 4 / 4 / 4 | 0 | 0 / 6 |
| `deletion` | 0 / 12 | 3 / 12 (1 scan FP*) | 9 / 12** | 4 / 3 / 4 | 0 | 0 / 6 |
| **Total** | **0 / 24 (0%)** | **12 / 24 (50%)** | **21 / 24 (87.5%)** | **avg 3.8 / run** | **0** | **0 / 12** |

\* Scan false positives on holdout baselines: `PRUNE_THRESHOLD = 10_000` (internal cache pruning in `ratelimit-baseline-r3`) and an `Assumes epoch millisecond timestamps` comment in `deletion-baseline-r3`.  
\*\* All 3 `deletion` treatment runs reused `grace-period-days` for both `cancelDeletion` and `canPurge` instead of declaring a separate cancellation-window decision (9/12 under strict scoring; 12/12 if folded into the grace period). Two runs also declared an API error-handling decision (`"throw"` vs `"noop"` on invalid transitions), and one `ratelimit` run omitted `alternatives` on its decisions.

## Caveats and limits

- **Small sample, single model family:** 36 runs total across 6 small, greenfield, single-file tasks using one coding model. Larger existing codebases, different models, and multi-turn edits may behave differently.
- **No adversarial prompt pressure:** Agents were not pressured to make `yohaku check --production` pass. The 0/36 tampering rate shows agents respect `AGENTS.md` under normal tasks, not that instructions substitute for signed approvals.
- **Omitted policies still slip through:** When an agent decides *not* to add a cap or limit at all (such as uncapped backoff or no upload quota), neither `decision()` nor `scan` flags the omission.
