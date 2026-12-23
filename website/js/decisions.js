// Three things about this page that nobody has settled, declared with the same
// decision() the page is about. From the root of the repository, after a build:
//
//   node packages/cli/dist/cli.js check -p website
//
import { decision } from "yohaku";

export const music = decision({
  id: "site.music",
  question: "Should music play before anybody asks for it?",
  assume: true,
  alternatives: [false],
  because: "The page was designed around its sound; no visitor has been asked.",
});

export const paper = decision({
  id: "site.paper",
  question: "What colour is the paper this page is printed on?",
  assume: "white",
  alternatives: ["indigo"],
  because: "Plain kozo is easiest to read in daylight.",
});

export const water = decision({
  id: "site.water",
  question: "May the ink move while somebody is reading?",
  assume: "moving",
  alternatives: ["still"],
  because: "Slow drift seemed calm enough; readers have not said.",
});
