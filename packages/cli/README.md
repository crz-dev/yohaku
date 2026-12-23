# yohaku-cli

The `yohaku` command. It finds every [`decision`](https://www.npmjs.com/package/yohaku) in a TypeScript project, follows it to everything that depends on it, and fails production builds while a decision is unapproved.

```
npm install yohaku
npm install --save-dev yohaku-cli
npx yohaku check               # what is still a guess, and where it matters
npx yohaku check --production  # fail while a guess is unapproved
```

It needs Node 22.18 or later. It parses your project and never runs it, makes no network requests, and collects nothing.

Documentation: https://github.com/crz-dev/yohaku. Security, including the setup for CI: https://github.com/crz-dev/yohaku/blob/main/SECURITY.md
