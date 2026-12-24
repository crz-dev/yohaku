// Four things about this page that nobody has settled, declared with the same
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
  because: "The flute sets the pace of the page; no visitor has been asked.",
});

export const paper = decision({
  id: "site.paper",
  question: "Should a painting this old be shown lighter than it is?",
  assume: "lightened",
  alternatives: ["photographed"],
  because: "Paler paper makes the text easier to read, but it alters the photograph.",
});

export const space = decision({
  id: "site.space",
  question: "Should the empty space here stay empty?",
  assume: "empty",
  alternatives: ["pines"],
  because: "The name asks for it, though a reader may find the page bare.",
});

export const gold = decision({
  id: "site.gold",
  question: "Should gold leaf be scattered on the paper?",
  assume: "plain",
  alternatives: ["gold"],
  because: "Fine paper was often flecked with gold, but this painting is only ink.",
});
