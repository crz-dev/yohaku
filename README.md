# Yohaku 余白

**A decision compiler for TypeScript.** Agents build on provisional assumptions. Unapproved ones do not reach production.

*Yohaku* is the space left deliberately empty in a Japanese composition. Here it is the space left for a human to decide.

When a coding agent hits a question nobody has answered, it guesses, and the guess becomes a constant that looks like any other. Yohaku gives the guess a declaration:

```ts
import { decision } from "yohaku";

export const sessionTtl = decision({
  id: "auth.session-ttl",
  question: "How many seconds should a login last?",
  assume: 60 * 60,
});
```

The code runs with `3600`. The compiler knows it is not settled, and follows it through the program:

```
$ yohaku explain auth.session-ttl
  src/sessions.ts:8   login -> sessionTtl -> auth.session-ttl
  src/sessions.ts:12  isActive -> Session.expiresAt -> sessionTtl -> auth.session-ttl
```

`isActive` never mentions the decision. It reads a field that was computed from it.

```
$ yohaku check --production
src/decisions.ts:3: error provisional: auth.session-ttl has not been approved
```

## Try it

Yohaku is an early prototype and is not on npm yet. It needs Node 22.18 or later.

```
git clone https://github.com/crz-dev/yohaku && cd yohaku
npm ci
npm run example
```

To use it in a project of your own until then, pack it here and install the two files there:

```
npm run build && npm pack --workspaces
cd ../your-project
npm install ../yohaku/yohaku-0.1.0.tgz
npm install --save-dev ../yohaku/yohaku-cli-0.1.0.tgz
npx yohaku check
```

`yohaku` is `decision()`, with no dependencies. `yohaku-cli` is the checker, which brings its own TypeScript.

## Use it

| | |
|---|---|
| `yohaku check` | Report decisions and what depends on them. For development. |
| `yohaku check --production` | Also fail while a required decision is unapproved. |
| `yohaku explain <id>` | Show a decision and the path from everything that depends on it. |
| `yohaku approve <id> --by <name>` | Approve the current value. Needs a person at a terminal. |
| `yohaku revoke <id>` | Withdraw an approval. |
| `yohaku scan --since main` | List likely guesses that nobody declared. |
| `yohaku agents` | Print instructions for coding agents. |

Put the gate in front of your build: `"build": "yohaku check --production && vite build"`.

**Approvals** are files in `.yohaku/approvals`, reviewed like code. Each covers one question and one value. If either changes, the approval is stale and production is blocked again.

**Signatures** keep an agent from approving its own work. List who may approve, with their SSH keys, and sign with yours:

```
mkdir -p .yohaku
echo "alice $(cut -d" " -f1,2 ~/.ssh/id_ed25519.pub)" >> .yohaku/approvers
yohaku approve auth.session-ttl --by alice --key ~/.ssh/id_ed25519
```

Ed25519 keys are supported, including hardware keys that need a touch. [SECURITY.md](SECURITY.md) explains how to keep the list itself out of an agent's reach.

**Agents** learn the workflow from `npx yohaku agents >> AGENTS.md`. Before finishing, they run `yohaku scan`, which points at numbers with names like `maxRetries`, policy allowlists/blocklists, and comments like "for now". It uses fixed rules, not a model, and only suggests. In a small 36-run trial ([docs/trial.md](docs/trial.md)), an agent declared 0% of open questions without `AGENTS.md` and 93% with it, with zero tampering; omitted limits and behavioral guesses remain the main gaps.

**`@settled`** marks code that must not rest on a guess, even in development:

```ts
/** @settled */
export function chargeCustomer() { /* error if any unapproved decision can influence this */ }
```

**`@assumes <id>`** links code to a decision when there is no value to follow, such as a function whose whole design is the guess.

**`alternatives`** lists the other answers. They join the result type, so code can branch on them before anyone has chosen. **`required: false`** reports a decision without blocking.

## How it differs

Typed holes mark missing code; Yohaku marks code that runs but is not agreed. Effect systems track what code does; Yohaku tracks what it takes for granted, without changing your types. AssumptionMiner recovers assumptions with a model after the fact, and Kibi links requirements to code through a graph the agent maintains; Yohaku derives the links from the program. [docs/design.md](docs/design.md) has the comparison, the analysis, and its limits.

MIT licensed.
