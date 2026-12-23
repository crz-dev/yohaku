# Design

## The idea

An unresolved decision is not missing code, and it is not a bug. The program is complete, typed and tested; what is missing is somebody's agreement. Yohaku treats that status as a property of the program that a compiler can compute:

- A decision is **introduced** by `decision(...)`.
- It **propagates** to everything whose behaviour it can influence.
- It is **discharged** only by a human's approval of that question and that value.

This has the shape of an effect system, with approval as the handler. The set of open decisions behind a declaration is inferred, and `@settled` asserts that it is empty. Unlike most effect systems it leaves types alone: `decision` returns an ordinary value and is the identity function at runtime, so it can be adopted one declaration at a time.

## Prior art

| | What is marked | How code is linked to it | What clears it | Blocks a build |
|---|---|---|---|---|
| [Typed holes in GHC](https://ghc.gitlab.haskell.org/ghc/doc/users_guide/exts/typed_holes.html) | A missing expression | It is the expression | Writing the code | Yes, unless deferred to a runtime error |
| [Hazel](https://arxiv.org/abs/1805.00155) | A missing or ill-typed expression | Evaluation continues around the hole | Writing the code | Not its aim |
| Effect systems such as [Koka](https://www.microsoft.com/en-us/research/publication/algebraic-effects-for-functional-programming/) | What code does | Inferred, in the types | A handler in the program | Yes, as a type error |
| Taint tracking such as [CodeQL](https://codeql.github.com/docs/codeql-language-guides/analyzing-data-flow-in-javascript-and-typescript/) | Untrusted data | Inferred data flow | A sanitizer in the program | Through a separate policy |
| [AssumptionMiner](https://arxiv.org/abs/2607.22898) | Assumptions a model made | Keyword and syntax matching, or a model, after generation; Python | A developer confirms or revises | None described |
| [Kibi](https://github.com/Looted/kibi) | Requirements, facts, decisions | Links recorded by the agent, checked with Prolog; direct | Evidence, review records | Yes, on its graph rules |
| [Expiring TODOs](https://github.com/sindresorhus/eslint-plugin-unicorn/blob/master/docs/rules/expiring-todo-comments.md) | A comment | Not linked | Deleting the comment | Yes, once expired |
| **Yohaku** | A value nobody has agreed to | Inferred from the program, transitive | Approval of that exact value | Yes |

None of the ingredients is new. We did not find another tool that combines them: working code with an unresolved status, inferred transitive propagation, and a gate opened by an approval bound to the value. AssumptionMiner and Kibi solve neighbouring problems and could feed Yohaku: the first recovers assumptions nobody declared, where `yohaku scan` only offers simple hints.

This survey was made in December 2026 from papers and public documentation, not by running the tools.

## Two guarantees of different strength

**The gate** does not depend on propagation. `check --production` looks at every decision *declared* in the project, or in the modules reachable from `--entry`. An imprecise dependency graph can therefore not let an unapproved decision through. Whatever would leave a gap is an error: an import that cannot be resolved or followed, `decision` used in any way other than a direct call, a value that is not a closed literal, a malformed approval, a tsconfig that matches no files.

**Propagation** answers "what does this decision affect?" and enforces `@settled`. It is a static approximation with the limits listed below.

### Why closed literals

`assume: DEFAULT_TTL` is rejected. Otherwise somebody could change `DEFAULT_TTL` and with it an approved decision, while its declaration and approval stayed the same.

## Signed approvals

A signature covers every field of the approval in canonical form, under the SSH namespace `yohaku`, so it cannot be moved to another value or reused from a git commit. Signing is left to `ssh-keygen`, which handles passphrases, agents and hardware keys. Verifying is done in process with Node's Ed25519, so CI does not depend on another program. An unreadable list of approvers stops the check; it never falls back to unsigned approvals.

## The analysis

The graph is built from the TypeScript checker's symbols, not from names. An edge means "depends on".

1. A **declaration** (function, class member, top-level variable, property of a top-level `const` object) depends on every declaration it mentions. Types are erased and do not count.
2. A **field, parameter or local variable** depends on everything stored in it anywhere in the program, and on the conditions around the store. Fields are not distinguished by object: `Session.expiresAt` is one node.
3. When a value is used at **another type**, members of the new type depend on the same members of the old one. This covers interfaces, overrides and structural typing.
4. A function does not depend on what callers pass to it. Otherwise one call to a shared helper would mark every other user of it.

Dependents of a decision are the nodes that reach it. Paths shown are shortest paths.

### Known limits

Propagation misses:

- values moved by `eval`, `any`-typed objects, `Object.assign`, or untyped storage such as files and databases;
- arguments passed through a function value that hides which function is called;
- mutation inside a method of a shared project object, as in `registry.add(x)`;
- control flow from an early `return` or `throw` to the code after it.

It over-reports when two objects share a type but only one holds the decision.

The gate and propagation both stop at compiled dependencies: decisions inside a package that ships only `.d.ts` files are invisible. Check such packages where they are built. Files outside the tsconfig, workers loaded by URL, and single-file components (`.vue`, `.svelte`) are not seen either.

### Cost

The checker has to compute most types, so expect somewhat more than a full type check. On the TypeScript 6.0.3 compiler and language service (266 files, 277,000 lines), one run took 39 s and 1.3 GB on a desktop PC, against 18 s for checking types alone. Code this tightly recursive also shows the limit of reference-level propagation: one decision inside the type printer had 5,729 dependents.

## Why TypeScript 6

The analyzer needs the checker in process. TypeScript 7 is a native program whose main package entry point no longer exposes that API, so `yohaku-cli` carries its own TypeScript 6, at an exact version. The runtime is a separate package without dependencies, so an application that imports `decision` does not install a compiler. The project under analysis can compile with any version, as long as version 6 can parse it.
