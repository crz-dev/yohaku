import { decision } from "yohaku";

export const sessionTtl = decision({
  id: "auth.session-ttl",
  question: "How many seconds should a login last?",
  assume: 60 * 60,
  because: "One hour is a common default; security has not been asked.",
});

export const deletion = decision({
  id: "accounts.deletion",
  question: "What happens to the data of a deleted account?",
  assume: "keep",
  alternatives: ["erase"],
});
