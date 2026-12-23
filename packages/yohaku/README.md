# yohaku

Declare the guesses in your TypeScript, so that unapproved ones can be kept out of production.

```ts
import { decision } from "yohaku";

export const sessionTtl = decision({
  id: "auth.session-ttl",
  question: "How many seconds should a login last?",
  assume: 60 * 60,
});
```

At runtime `decision` returns the value of `assume`, and that is all this package does. It has no dependencies. The checking is done by [`yohaku-cli`](https://www.npmjs.com/package/yohaku-cli):

```
npm install yohaku
npm install --save-dev yohaku-cli
npx yohaku check --production
```

Documentation: https://github.com/crz-dev/yohaku
