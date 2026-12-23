# Security

## Reporting

Please use GitHub's private vulnerability reporting (Security tab, "Report a vulnerability") rather than a public issue.

## What Yohaku protects against

Yohaku stops an *unnoticed* assumption from reaching production. With signed approvals it also stops anybody without an approver's key, including an agent, from approving.

Without `.yohaku/approvers`, approvals are plain files that anybody with write access can create. `yohaku check --production` warns about this. `yohaku approve` insists on an interactive terminal, but only to prevent approval by habit.

## Setting it up so that it holds

Signatures move the question from "who can write an approval?" to "who can change the list of approvers, or skip the check?". Settle that outside the reach of the agent:

1. **Keep the trusted list out of the change being checked.** In CI, take it from a repository variable, which a pull request cannot edit:
   ```yaml
   - run: |
       printf '%s\n' "$APPROVERS" > "$RUNNER_TEMP/approvers"
       npx yohaku check --production --approvers "$RUNNER_TEMP/approvers"
     env:
       APPROVERS: ${{ vars.YOHAKU_APPROVERS }}
   ```
   With `--approvers`, a missing or malformed file is an error.
2. **Protect what decides whether the check runs.** Add `/.github/`, `/.yohaku/`, `package.json` and `tsconfig*.json` to `CODEOWNERS`, name people and not bots, and require code owner review and this check on the main branch.
3. **Keep the key away from the agent.** An agent running as you can use any key you can use silently. Use a passphrase and do not load the key into `ssh-agent`, or use a hardware key (`ssh-keygen -t ed25519-sk`), which needs a touch each time.
4. Do not give agents an account that can administer the repository.

## Known limits

- **Old approvals stay valid.** Revoking deletes a file, and somebody could restore it from git history. To retire an answer for good, change the question.
- An approval is not tied to a repository. The same id, question and value elsewhere, with the same approver, would accept it.
- Removing a decision and hard-coding its value removes the check. `yohaku scan` may point at it; review has to catch it.

## Design notes

- Yohaku parses the project; it never executes it. It makes no network requests and collects nothing. It runs `ssh-keygen` to sign and `git` for `scan --since`, nothing else.
- Text from source files is escaped before it is printed, so it cannot rewrite the terminal of the person approving it.
- An approval stores the name passed to `--by`. It is committed, so use a public handle. The comment at the end of an SSH public key is often an email address; leave it out of the approvers list.
