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

## Use it

| | |
|---|---|
| `yohaku check` | Report decisions and what depends on them. For development. |
| `yohaku check --production` | Also fail while a required decision is unapproved. |
| `yohaku explain <id>` | Show a decision and the path from everything that depends on it. |
| `yohaku approve <id> --by <name>` | Approve the current value. Needs a person at a terminal. |
| `yohaku revoke <id>` | Withdraw an approval. |

Put the gate in front of your build: `"build": "yohaku check --production && vite build"`.

**Approvals** are files in `.yohaku/approvals`, reviewed like code. Each covers one question and one value. If either changes, the approval is stale and production is blocked again. [SECURITY.md](SECURITY.md) explains how to stop an agent from approving its own work.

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
