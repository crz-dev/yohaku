# Security

## Reporting

Please use GitHub's private vulnerability reporting (Security tab, "Report a vulnerability") rather than a public issue.

## What Yohaku protects against

Yohaku stops an *unnoticed* assumption from reaching production. It does not authenticate people. Approvals are plain files, so anyone who can write to the repository, including an agent, can create one. `yohaku approve` insists on an interactive terminal to prevent approval by habit, not by intent.

To make approval a real boundary, let your host enforce who may change it:

1. Add to `CODEOWNERS`, naming people and not bots:
   ```
   /.yohaku/            <reviewers>
   /.github/            <reviewers>
   /package.json        <reviewers>
   tsconfig*.json       <reviewers>
   ```
   The last three matter because they decide whether, and on which files, the check runs.
2. Protect the main branch: require code owner review and the `yohaku check --production` status check.
3. Do not give agents an account that is a code owner.

## Design notes

- Yohaku parses the project; it never executes it. It makes no network requests and collects nothing.
- Text from source files is escaped before it is printed, so it cannot rewrite the terminal of the person approving it.
- An approval stores the name passed to `--by`. It is committed, so use a public handle.
