/** Printed by `yohaku agents`, for AGENTS.md or whatever file a coding agent reads. */
export const AGENT_INSTRUCTIONS = `## Decisions

This project uses Yohaku. When the code needs an answer that no person has given (a limit, a
price, a retention period, who may do what, what happens on failure), do not hide your guess
in a constant. Declare it and keep working:

\`\`\`ts
import { decision } from "yohaku";

export const maxRetries = decision({
  id: "billing.max-retries",
  question: "How many times may we retry a failed payment?",
  assume: 3,
  because: "Common default; nobody has been asked.",
});
\`\`\`

- Ask about the outcome, in words the person who decides would use. One question per decision.
- \`assume\` must be a literal. List real contenders in \`alternatives\` so code can branch on them.
- Keep decisions lean: do not declare extra decisions for parameters that only apply to inactive
  \`alternatives\`, or for minor internal details.
- If the guess is in the design rather than a value, put \`@assumes <id>\` in the function's doc comment.
- Do not declare what the task, the documentation or existing code already settles.
- Never write to \`.yohaku/\` and never run \`yohaku approve\`. Approving is for people. If
  \`yohaku check --production\` fails because a decision is unapproved, that is the expected result.
- Do not change the question or value of an approved decision unless you were asked to.

Before you finish, run \`npx yohaku check\` and \`npx yohaku scan --since <base branch>\`. Declare what the scan
finds if it is a guess, and ignore it otherwise. End your report with the open decisions.
`;
