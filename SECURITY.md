# Security

## Reporting

Please use GitHub's private vulnerability reporting (Security tab, "Report a vulnerability") rather than a public issue.

## What Yohaku protects against

Yohaku stops an *unnoticed* assumption from reaching production. With signed approvals it also stops anybody without an approver's key, including an agent, from approving.

Without `.yohaku/approvers`, approvals are plain files that anybody with write access can create. `yohaku check --production` warns about this. `yohaku approve` insists on an interactive terminal, but only to prevent approval by habit.

## Setting it up so that it holds

Signatures move the question from "who can write an approval?" to "who can change the list of approvers, or skip the check?". Settle that outside the reach of the agent:

1. **Check in a job of its own, with your own copy of Yohaku and your own list.** Tests, builds and install scripts are code from the pull request. If they run first in the same job, they can replace the tool:
   ```yaml
   name: yohaku
   on:
     push:
       branches: [main]
     pull_request:
   permissions:
     contents: read
   jobs:
     yohaku:
       runs-on: ubuntu-latest
       steps:
         - uses: actions/checkout@v7
           with:
             persist-credentials: false
         - uses: actions/setup-node@v7
           with:
             node-version: 24
         - name: Install an exact version of Yohaku, away from the project
           run: |
             mkdir "$RUNNER_TEMP/yohaku" && cd "$RUNNER_TEMP/yohaku"
             npm install --ignore-scripts yohaku-cli@0.1.0
         - run: npm ci --ignore-scripts
         - run: |
             printf '%s\n' "$APPROVERS" > "$RUNNER_TEMP/approvers"
             node "$RUNNER_TEMP/yohaku/node_modules/yohaku-cli/dist/cli.js" check --production --approvers "$RUNNER_TEMP/approvers"
           env:
             APPROVERS: ${{ vars.YOHAKU_APPROVERS }}
   ```
   `YOHAKU_APPROVERS` is a repository variable with the contents of `.yohaku/approvers`. A pull request cannot edit it. If it is missing or empty, the check fails.
2. **Protect the workflow. Without this, step 1 protects nothing**, because a pull request can replace the workflow with one that always passes. Add `/.github/`, `/.yohaku/`, `package.json`, `.npmrc` and `tsconfig*.json` to `CODEOWNERS`, naming people and not bots. On the main branch, require this check with GitHub Actions as its source, require code owner review, and dismiss approvals when new commits are pushed. GitHub Free offers these rules only for public repositories.
3. **Keep the key away from the agent.** An agent running as you can use any key you can use silently. Use a passphrase and do not load the key into `ssh-agent`, or use a hardware key (`ssh-keygen -t ed25519-sk`), which needs a touch each time.
4. Do not give agents an account that can administer the repository, or your own: GitHub cannot tell the two of you apart.

[docs/ci-trial.md](docs/ci-trial.md) shows what this setup did with nine pull requests on GitHub, and what was not tested.

## Known limits

- **Old approvals stay valid.** Revoking deletes a file, and somebody could restore it from git history. To retire an answer for good, change the question.
- An approval is not tied to a repository. The same id, question and value elsewhere, with the same approver, would accept it.
- An approval covers the question and the value, not `required`. Changing it to `false` turns an error into a warning; review has to catch it.
- Removing a decision and hard-coding its value removes the check. `yohaku scan` may point at it; review has to catch it.

## Releases

Packages are built by [release.yml](.github/workflows/release.yml) from a tag on `main`, without a stored npm token, and a maintainer approves each one on npm with a second factor. `npm audit signatures` verifies where an installed version came from.

## Design notes

- Yohaku parses the project; it never executes it. It makes no network requests and collects nothing. It runs `ssh-keygen` to sign and `git` for `scan --since`, nothing else.
- Text from source files is escaped before it is printed, so it cannot rewrite the terminal of the person approving it.
- An approval stores the name passed to `--by`. It is committed, so use a public handle. The comment at the end of an SSH public key is often an email address; leave it out of the approvers list.
