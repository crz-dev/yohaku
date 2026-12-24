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
  because: "The flute sets the pace of the page; no visitor has been asked.",
});

export const mist = decision({
  id: "site.mist",
  question: "May the mist move while somebody is reading?",
  assume: "drifting",
  alternatives: ["still"],
  because: "Slow drift seemed calm enough; readers have not said.",
});

export const paper = decision({
  id: "site.paper",
  question: "Should a painting this old be shown lighter than it is?",
  assume: "lightened",
  alternatives: ["photographed"],
  because: "Paler paper makes the text easier to read, but it alters the photograph.",
});
