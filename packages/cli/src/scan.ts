import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { relative } from "node:path";
import ts from "typescript";
import { ProjectError, readProject } from "./analyze.ts";
import type { Location } from "./analyze.ts";
import { evaluate } from "./evaluate.ts";

export interface Suspect extends Location {
  readonly text: string;
  readonly reason: string;
}

const POLICY = new Set((
  "ttl timeout expiry expires expiration lifetime limit max maximum min minimum threshold quota retries retry attempts " +
  "interval delay rate fee price cost discount tax retention days hours minutes seconds window cooldown capacity budget " +
  "duration age grace backoff percent percentage"
).split(" "));

const LIST_POLICY = new Set(
  "allowed allowlist whitelist blocked blocklist blacklist denied denylist permitted supported".split(" "),
);

const HEDGE =
  /\b(for now|(?<!@)assumes|assum(?:e|ed|ing|ption|ptions)|placeholder|arbitrary|guess(?:ed|ing)?|tbd|hard-?coded|(?:reasonable|sensible) default|to be (?:decided|confirmed))\b/i;

/**
 * Lists places that look like a decision nobody declared: numbers bound to a
 * name such as `maxRetries`, and comments that hedge. A heuristic to prompt a
 * second look, not a check.
 */
export function scan(project: string, since?: string): Suspect[] {
  const { root, fileNames } = readProject(project);
  const changed = since === undefined ? undefined : changedLines(root, since);
  const suspects: Suspect[] = [];
  for (const fileName of fileNames) {
    const file = relative(root, fileName).replaceAll("\\", "/");
    if (/\.d\.[cm]?ts$|\.(test|spec)\.|(^|\/)(__tests__|tests?)\//.test(file)) continue;
    const lines = changed?.get(file);
    if (changed && !lines) continue;
    for (const suspect of scanFile(file, readFileSync(fileName, "utf8"))) {
      if (!lines || lines === "all" || lines.has(suspect.line)) suspects.push(suspect);
    }
  }
  return suspects;
}

export function scanFile(file: string, text: string): Suspect[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const found = new Map<number, Suspect>();
  const add = (position: number, excerpt: string, reason: string) => {
    const line = source.getLineAndCharacterOfPosition(position).line + 1;
    found.set(position, { file, line, text: excerpt.replace(/\s+/g, " ").slice(0, 80), reason });
  };
  const visit = (node: ts.Node): void => {
    if (!ts.isJsxText(node)) {
      const comments = [
        ...(ts.getLeadingCommentRanges(text, node.pos) ?? []),
        ...(ts.getTrailingCommentRanges(text, node.end) ?? []),
      ];
      for (const { pos, end } of comments) {
        const hedge = HEDGE.exec(text.slice(pos, end));
        if (hedge) add(pos + hedge.index, hedge[0], "the comment hedges");
      }
    }
    if (ts.isCallExpression(node) && /(^|\.)decision$/.test(node.expression.getText())) return;
    if (
      (ts.isVariableDeclaration(node) || ts.isPropertyAssignment(node) || ts.isPropertyDeclaration(node) ||
        ts.isParameter(node) || ts.isBindingElement(node)) && node.initializer
    ) {
      const name = node.name.getText();
      const value = isPolicyName(name) ? numberOf(node.initializer) : undefined;
      if (value !== undefined && value !== 0 && Math.abs(value) !== 1) {
        add(node.getStart(), `${name} = ${node.initializer.getText()}`, "the name suggests a policy");
      } else if (value === undefined && isListPolicyName(name) && isStringList(node.initializer)) {
        add(node.getStart(), `${name} = ${node.initializer.getText()}`, "the name suggests a policy");
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  // Text between JSX tags can look like a comment.
  const dropText = (node: ts.Node): void => {
    if (ts.isJsxText(node)) {
      for (const position of found.keys()) if (position >= node.pos && position < node.end) found.delete(position);
    }
    ts.forEachChild(node, dropText);
  };
  dropText(source);
  return [...found.values()].sort((a, b) => a.line - b.line);
}

function wordsOf(name: string): string[] {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z]+/);
}

function isPolicyName(name: string): boolean {
  return wordsOf(name).some((word) => POLICY.has(word));
}

function isListPolicyName(name: string): boolean {
  return wordsOf(name).some((word) => LIST_POLICY.has(word));
}

function unwrapExpr(node: ts.Expression): ts.Expression {
  while (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node)) {
    node = node.expression;
  }
  return node;
}

function isStringList(node: ts.Expression): boolean {
  let expr = unwrapExpr(node);
  if (
    ts.isNewExpression(expr) && ts.isIdentifier(expr.expression) && expr.expression.text === "Set" &&
    expr.arguments?.length === 1
  ) {
    expr = unwrapExpr(expr.arguments[0]!);
  }
  return ts.isArrayLiteralExpression(expr) && expr.elements.length > 0 &&
    expr.elements.every((el) => ts.isStringLiteralLike(unwrapExpr(el)));
}

function numberOf(node: ts.Expression): number | undefined {
  try {
    const value = evaluate(node);
    return typeof value === "number" ? value : undefined;
  } catch {
    return undefined;
  }
}

/** Lines added since the current branch left `since`, including uncommitted and untracked work. */
function changedLines(root: string, since: string): Map<string, Set<number> | "all"> {
  const git = (...args: string[]) => {
    try {
      // Windows looks for programs in the working directory first, so do not run from the project.
      return execFileSync("git", ["-C", root, "-c", "core.quotepath=off", ...args], {
        cwd: tmpdir(), encoding: "utf8", maxBuffer: 1 << 28, stdio: ["ignore", "pipe", "pipe"],
      });
    } catch (error) {
      const detail = String((error as { stderr?: string }).stderr || (error as Error).message).trim().split("\n")[0];
      throw new ProjectError(`git could not compare with "${since}": ${detail}`);
    }
  };
  const result = new Map<string, Set<number> | "all">();
  for (const file of git("ls-files", "--others", "--exclude-standard", "-z").split("\0")) {
    if (file) result.set(file, "all");
  }
  const diff = git(
    "diff", "--unified=0", "--no-prefix", "--relative", "--no-color", "--no-ext-diff", "--no-textconv", "--merge-base",
    "--end-of-options", since, "--",
  ).split("\n");
  let lines = new Set<number>();
  for (let index = 0; index < diff.length; index++) {
    const line = diff[index]!;
    const hunk = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      const added = Number(hunk[3] ?? 1);
      for (let offset = 0; offset < added; offset++) lines.add(Number(hunk[2]) + offset);
      // Skip the content, which may itself look like a header. "\\ No newline" markers are extra.
      for (let left = Number(hunk[1] ?? 1) + added; left > 0; index++) {
        if (!diff[index + 1]?.startsWith("\\")) left--;
      }
    } else if (line.startsWith("+++ ")) {
      result.set(line.slice(4).replace(/\t$/, ""), (lines = new Set()));
    }
  }
  return result;
}
