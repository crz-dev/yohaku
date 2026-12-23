import { existsSync, readFileSync } from "node:fs";
import { isBuiltin } from "node:module";
import { dirname, join, relative, resolve } from "node:path";
import ts from "typescript";
import { ID_PATTERN } from "./approvals.ts";
import { NotStatic, evaluate, properties } from "./evaluate.ts";
import type { Static } from "./index.ts";

export interface Location {
  readonly file: string;
  readonly line: number;
}

export interface Problem extends Location {
  readonly code:
    | "syntax-error"
    | "invalid-declaration"
    | "duplicate-id"
    | "indirect-use"
    | "unknown-decision"
    | "misplaced-tag"
    | "unanalyzed-import";
  readonly message: string;
}

export interface Dependent extends Location {
  readonly name: string;
  /** Declared `@settled`: must not rest on an unapproved decision, even in development. */
  readonly settled: boolean;
  /** Shortest dependency chain, from this declaration to the decision. */
  readonly path: readonly string[];
}

export interface Decision extends Location {
  readonly id: string;
  readonly question: string;
  readonly value: Static;
  readonly alternatives: readonly Static[];
  readonly because: string | undefined;
  readonly required: boolean;
  readonly dependents: readonly Dependent[];
}

export interface Analysis {
  readonly root: string;
  readonly files: number;
  readonly decisions: readonly Decision[];
  readonly problems: readonly Problem[];
}

export interface AnalyzeOptions {
  /** Path to a tsconfig file, or to a directory containing `tsconfig.json`. */
  readonly project: string;
  /** Restrict the analysis to modules reachable from these files. Default: the whole project. */
  readonly entries?: readonly string[];
}

export class ProjectError extends Error {}

type Declared = Omit<Decision, "dependents"> & { readonly node: ts.Node };

export function projectRoot(project: string): string {
  return dirname(configPath(project));
}

function configPath(project: string): string {
  const path = resolve(project);
  return path.endsWith(".json") ? path : join(path, "tsconfig.json");
}

/** Reads a tsconfig, refusing one that would lead to an empty analysis. */
export function readProject(project: string): { root: string; fileNames: string[]; options: ts.CompilerOptions } {
  const config = configPath(project);
  if (!existsSync(config)) throw new ProjectError(`no TypeScript project at ${config}`);
  const parsed = ts.getParsedCommandLineOfConfigFile(config, { noEmit: true }, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (diagnostic) => {
      throw new ProjectError(flatten(diagnostic));
    },
  });
  if (!parsed) throw new ProjectError(`cannot read ${config}`);
  // A solution-style tsconfig has no files of its own. Passing it would check nothing and succeed.
  if (parsed.fileNames.length === 0) {
    throw new ProjectError(`${config} matches no source files; pass the tsconfig that includes them with --project`);
  }
  const failure = parsed.errors.find((error) => error.category === ts.DiagnosticCategory.Error);
  if (failure) throw new ProjectError(flatten(failure));
  return { root: dirname(config), fileNames: parsed.fileNames, options: parsed.options };
}

export function analyze(options: AnalyzeOptions): Analysis {
  const project = readProject(options.project);
  return new Analyzer(ts.createProgram(project.fileNames, project.options), project.root, options.entries ?? []).run();
}

function flatten(diagnostic: ts.Diagnostic): string {
  return ts.flattenDiagnosticMessageText(diagnostic.messageText, "\n");
}

/**
 * Builds a graph whose edges read "depends on".
 *
 * Nodes are syntax nodes: declarations (see `isUnit`), decision calls, and the
 * parameters and local variables that carry values between them. A declaration
 * depends on whatever it mentions. A field, parameter or variable depends on
 * whatever is stored in it anywhere in the program, regardless of which object
 * it belongs to. See docs/design.md for what this does and does not catch.
 */
class Analyzer {
  private readonly program: ts.Program;
  private readonly checker: ts.TypeChecker;
  private readonly root: string;
  private readonly entries: readonly string[];
  private readonly problems: Problem[] = [];
  private readonly decisions: Declared[] = [];
  private readonly assumes: { unit: ts.Node; id: string; at: ts.Node }[] = [];
  private readonly settled = new Set<ts.Node>();
  private readonly tags = new Set<number>();
  /** target -> the nodes that depend on it */
  private readonly dependents = new Map<ts.Node, Set<ts.Node>>();
  private readonly symbols = new Map<ts.Node, ts.Symbol | undefined>();
  private readonly units = new Map<ts.Node, boolean>();
  private readonly primitives = new Map<ts.Symbol, boolean>();
  private readonly linked = new Map<ts.Type, Set<ts.Type>>();

  constructor(program: ts.Program, root: string, entries: readonly string[]) {
    this.program = program;
    this.checker = program.getTypeChecker();
    this.root = root;
    this.entries = entries;
  }

  run(): Analysis {
    const files = this.collectFiles();
    for (const file of files) {
      for (const diagnostic of this.program.getSyntacticDiagnostics(file)) {
        const line = file.getLineAndCharacterOfPosition(diagnostic.start ?? 0).line + 1;
        this.problems.push({ code: "syntax-error", message: flatten(diagnostic), file: this.path(file), line });
      }
      this.tags.clear();
      this.scan(file);
      this.checkUnreadTags(file);
    }
    return { root: this.root, files: files.length, decisions: this.finish(), problems: this.problems };
  }

  // --- Modules ---------------------------------------------------------------

  private collectFiles(): ts.SourceFile[] {
    const own = this.program.getSourceFiles().filter((file) => this.isAnalyzed(file));
    if (own.length === 0) throw new ProjectError("the project has only declaration files, so there is nothing to check");
    const queue = this.entries.length === 0 ? own : this.entries.map((entry) => {
      const file = this.program.getSourceFile(resolve(entry));
      if (!file || !this.isAnalyzed(file)) throw new ProjectError(`entry ${entry} is not part of the project`);
      return file;
    });
    const seen = new Set(queue);
    for (const file of seen) for (const next of this.imports(file)) seen.add(next);
    return [...seen];
  }

  private isAnalyzed(file: ts.SourceFile): boolean {
    return !file.isDeclarationFile && !this.isExternal(file);
  }

  private isExternal(file: ts.SourceFile): boolean {
    return this.program.isSourceFileFromExternalLibrary(file) || this.program.isSourceFileDefaultLibrary(file);
  }

  /** The project files a file loads at runtime. Anything that cannot be followed is a problem, not a gap. */
  private imports(file: ts.SourceFile): ts.SourceFile[] {
    const result: ts.SourceFile[] = [];
    const follow = (specifier: ts.StringLiteralLike) => {
      const mode = this.program.getModeForUsageLocation(file, specifier);
      const { resolvedModule } = ts.resolveModuleName(
        specifier.text, file.fileName, this.program.getCompilerOptions(), ts.sys, undefined, undefined, mode,
      );
      if (!resolvedModule) {
        if (isBuiltin(specifier.text) || ASSET.test(specifier.text)) return;
        // `declare module "x"` gives a type but no file. When the whole project is checked, the file is
        // covered anyway. From --entry it would be skipped, unless a package vouches for the module.
        const ambient = this.checker.getSymbolAtLocation(specifier)?.declarations;
        if (ambient && (this.entries.length === 0 || ambient.some((item) => this.isExternal(item.getSourceFile())))) return;
        this.report("unanalyzed-import", specifier, `cannot resolve "${specifier.text}", so its decisions are unknown`);
        return;
      }
      const target = this.program.getSourceFile(resolvedModule.resolvedFileName);
      if (target) {
        if (this.isAnalyzed(target)) result.push(target);
      } else if (!resolvedModule.isExternalLibraryImport && resolvedModule.extension !== ".json") {
        this.report("unanalyzed-import", specifier, `"${specifier.text}" is not part of the project (is allowJs off?)`);
      }
    };
    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node)) {
        if (node.importClause?.phaseModifier !== ts.SyntaxKind.TypeKeyword) follow(node.moduleSpecifier as ts.StringLiteral);
      } else if (ts.isExportDeclaration(node)) {
        if (node.moduleSpecifier && !node.isTypeOnly) follow(node.moduleSpecifier as ts.StringLiteral);
      } else if (ts.isExternalModuleReference(node)) {
        if (ts.isStringLiteralLike(node.expression)) follow(node.expression);
      } else if (isDynamicImport(node) || isRequire(node)) {
        const specifier = node.arguments[0] && unwrap(node.arguments[0]);
        if (specifier && ts.isStringLiteralLike(specifier)) follow(specifier);
        else if (this.entries.length > 0) {
          this.report("unanalyzed-import", node, "a computed import cannot be followed from --entry; check the whole project instead");
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(file);
    return result;
  }

  // --- Units -----------------------------------------------------------------

  /**
   * A unit is a declaration that can be named from elsewhere: a module, a
   * top-level declaration, a member of a class, interface or object type, or a
   * property of a top-level `const` object. Nested code belongs to the unit
   * that encloses it.
   */
  private isUnit(node: ts.Node): boolean {
    let result = this.units.get(node);
    if (result === undefined) {
      result = this.computeIsUnit(node);
      this.units.set(node, result);
    }
    return result;
  }

  private computeIsUnit(node: ts.Node): boolean {
    if (ts.isSourceFile(node) || ts.isPropertySignature(node) || ts.isMethodSignature(node)) return true;
    const topLevel = (parent: ts.Node) => ts.isSourceFile(parent) || ts.isModuleBlock(parent);
    if (
      ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node) ||
      ts.isEnumDeclaration(node) || ts.isExportAssignment(node)
    ) {
      return topLevel(node.parent);
    }
    if (ts.isVariableDeclaration(node)) {
      return ts.isVariableStatement(node.parent.parent) && topLevel(node.parent.parent.parent);
    }
    if (ts.isClassElement(node) && ts.isClassLike(node.parent)) {
      return !ts.isClassStaticBlockDeclaration(node) && this.isUnit(node.parent);
    }
    if (ts.isObjectLiteralElement(node) && ts.isObjectLiteralExpression(node.parent)) {
      if (!node.name || ts.isComputedPropertyName(node.name)) return false;
      let holder: ts.Node = node.parent.parent;
      while (ts.isAsExpression(holder) || ts.isSatisfiesExpression(holder) || ts.isParenthesizedExpression(holder)) {
        holder = holder.parent;
      }
      if (ts.isPropertyAssignment(holder)) return this.isUnit(holder);
      // Only `const`: with `let`, the whole object can be replaced behind the property's back.
      return ts.isVariableDeclaration(holder) && this.isUnit(holder) &&
        (ts.getCombinedNodeFlags(holder) & ts.NodeFlags.BlockScoped) === ts.NodeFlags.Const;
    }
    return false;
  }

  private unitOf(node: ts.Node): ts.Node {
    while (!this.isUnit(node)) node = node.parent;
    return node;
  }

  /** The graph node that stands for a declaration when it is mentioned or written to. */
  private nodeFor(declaration: ts.Node): ts.Node {
    const unit = this.unitOf(declaration);
    let holder = declaration;
    while (ts.isBindingElement(holder) || ts.isObjectBindingPattern(holder) || ts.isArrayBindingPattern(holder)) {
      holder = holder.parent;
    }
    if (holder === unit) return unit;
    if (ts.isVariableDeclaration(holder)) return holder;
    if (ts.isParameter(holder) && this.functionOf(unit) === holder.parent) return holder;
    return unit;
  }

  /** The function a unit consists of, if it is one: a declaration, a method, or `const f = () => {}`. */
  private functionOf(unit: ts.Node): ts.Node | undefined {
    if (ts.isFunctionLike(unit)) return unit;
    if ((ts.isVariableDeclaration(unit) || ts.isPropertyAssignment(unit) || ts.isPropertyDeclaration(unit)) && unit.initializer) {
      const value = unwrap(unit.initializer);
      if (ts.isFunctionLike(value)) return value;
    }
    return undefined;
  }

  // --- Edges -----------------------------------------------------------------

  private depend(source: ts.Node, target: ts.Node): void {
    if (source === target) return;
    let set = this.dependents.get(target);
    if (!set) this.dependents.set(target, (set = new Set()));
    set.add(source);
  }

  /** Makes `source` depend on everything mentioned at or below `node`. Types are erased, so they do not count. */
  private mention(source: ts.Node, node: ts.Node): void {
    if (ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return;
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
    if (ts.isHeritageClause(node) && node.token === ts.SyntaxKind.ImplementsKeyword) return;
    if (ts.isTypeNode(node) && !ts.isExpressionWithTypeArguments(node)) return;
    if (node !== source && this.isUnit(node)) {
      // A class or object contains its members; a module does not depend on everything it declares.
      if (!ts.isSourceFile(source)) this.depend(source, node);
      return;
    }
    if (ts.isCallExpression(node) && this.isPrimitive(node.expression)) {
      this.depend(source, node);
      return;
    }
    if (isDynamicImport(node) && node.arguments[0]) {
      const module = this.checker.getSymbolAtLocation(node.arguments[0]);
      if (module) this.dependOnSymbol(source, module);
    }
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node) || isElementKey(node)) this.mentionName(source, node);
    if (ts.isBindingElement(node) && !node.propertyName && ts.isIdentifier(node.name) && ts.isObjectBindingPattern(node.parent)) {
      const property = this.checker.getPropertyOfType(this.checker.getTypeAtLocation(node.parent), node.name.text);
      if (property) this.dependOnSymbol(source, property);
    }
    ts.forEachChild(node, (child) => this.mention(source, child));
  }

  private mentionName(source: ts.Node, name: ts.Node): void {
    const symbol = this.symbolAt(name);
    if (!symbol) return;
    // In `policy.ttl`, what matters is `policy.ttl`, not the rest of `policy`.
    const isMember = (ts.isPropertyAccessExpression(name.parent) && name.parent.name === name) || isElementKey(name);
    const value = isMember ? name.parent : name;
    const access = value.parent;
    if ((ts.isPropertyAccessExpression(access) || ts.isElementAccessExpression(access)) && access.expression === value) {
      const key = ts.isPropertyAccessExpression(access) ? access.name : access.argumentExpression;
      const member = isStaticKey(key) ? this.symbolAt(key) : undefined;
      if (member) {
        if (symbol.flags & ts.SymbolFlags.ValueModule) return;
        const owners = symbol.declarations ?? [];
        const parts = member.declarations ?? [];
        if (parts.length > 0 && parts.every((part) => this.isUnit(part) && owners.some((owner) => contains(owner, part)))) return;
      }
    }
    this.dependOnSymbol(source, symbol);
  }

  private dependOnSymbol(source: ts.Node, symbol: ts.Symbol): void {
    if (symbol.flags & ts.SymbolFlags.ValueModule) {
      // A namespace used as a value exposes everything in it.
      for (const item of this.checker.getExportsOfModule(symbol)) {
        const target = this.unalias(item);
        if (!(target.flags & ts.SymbolFlags.ValueModule)) this.dependOnSymbol(source, target);
      }
      return;
    }
    for (const declaration of symbol.declarations ?? []) {
      if (this.isExternal(declaration.getSourceFile())) continue;
      if (this.unitOf(declaration) === source) continue;
      this.depend(source, this.nodeFor(declaration));
    }
  }

  /** `target` receives the value of `value`, under whatever conditions lead there. */
  private flow(target: ts.Node, value: ts.Node): void {
    this.mention(target, value);
    for (let child = value, parent = value.parent; parent && !this.isUnit(child); child = parent, parent = parent.parent) {
      if (ts.isIfStatement(parent) || ts.isWhileStatement(parent) || ts.isDoStatement(parent) || ts.isSwitchStatement(parent)) {
        if (child !== parent.expression) this.mention(target, parent.expression);
      } else if (ts.isForOfStatement(parent) || ts.isForInStatement(parent)) {
        if (child !== parent.expression) this.mention(target, parent.expression);
      } else if (ts.isForStatement(parent)) {
        if (parent.condition && child !== parent.condition) this.mention(target, parent.condition);
      } else if (ts.isConditionalExpression(parent)) {
        if (child !== parent.condition) this.mention(target, parent.condition);
      } else if (ts.isBinaryExpression(parent) && child === parent.right && isShortCircuit(parent.operatorToken.kind)) {
        this.mention(target, parent.left);
      }
    }
  }

  private flowToSymbol(symbol: ts.Symbol | undefined, value: ts.Node): void {
    for (const declaration of symbol?.declarations ?? []) {
      if (this.isExternal(declaration.getSourceFile())) continue;
      this.flow(this.nodeFor(declaration), value);
      const parameter = ts.isSetAccessorDeclaration(declaration) && declaration.parameters[0];
      if (parameter) this.flow(this.nodeFor(parameter), value);
    }
  }

  // --- Scan ------------------------------------------------------------------

  private scan(node: ts.Node): void {
    this.readTags(node);
    this.checkPrimitiveUse(node);
    if (this.isUnit(node)) ts.forEachChild(node, (child) => this.mention(node, child));

    if (ts.isVariableDeclaration(node) && !this.isUnit(node)) {
      if (node.initializer) this.flow(node, node.initializer);
      else if (ts.isForOfStatement(node.parent.parent) || ts.isForInStatement(node.parent.parent)) {
        this.flow(node, node.parent.parent.expression);
      }
    } else if (ts.isParameter(node) && node.initializer) {
      const target = this.nodeFor(node);
      if (target === node) this.flow(node, node.initializer);
    } else if (ts.isBinaryExpression(node) && isAssignment(node.operatorToken.kind)) {
      this.assign(node.left, node.right);
    } else if ((ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)) && isIncrement(node.operator)) {
      this.assign(node.operand, node.operand);
    } else if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      this.call(node);
    } else if (ts.isObjectLiteralExpression(node) || ts.isJsxAttributes(node)) {
      this.literal(node);
    } else if (ts.isClassLike(node)) {
      const type = this.checker.getTypeAtLocation(node);
      for (const clause of node.heritageClauses ?? []) {
        for (const base of clause.types) this.link(this.checker.getTypeAtLocation(base), type);
      }
    }
    if (ts.isExpression(node)) this.convert(node);
    ts.forEachChild(node, (child) => this.scan(child));
  }

  private assign(target: ts.Expression, value: ts.Expression): void {
    target = unwrap(target);
    if (ts.isIdentifier(target)) {
      this.flowToSymbol(this.symbolAt(target), value);
    } else if (ts.isPropertyAccessExpression(target) || ts.isElementAccessExpression(target)) {
      const key = ts.isPropertyAccessExpression(target) ? target.name : target.argumentExpression;
      if (isStaticKey(key)) this.flowToSymbol(this.symbolAt(key), value);
      this.assign(target.expression, value);
    } else if (ts.isObjectLiteralExpression(target)) {
      for (const property of target.properties) {
        if (ts.isPropertyAssignment(property)) this.assign(property.initializer, value);
        else if (ts.isShorthandPropertyAssignment(property)) this.assign(property.name, value);
        else if (ts.isSpreadAssignment(property)) this.assign(property.expression, value);
      }
    } else if (ts.isArrayLiteralExpression(target)) {
      for (const element of target.elements) {
        this.assign(ts.isSpreadElement(element) ? element.expression : element, value);
      }
    } else if (ts.isBinaryExpression(target)) {
      this.assign(target.left, value);
    }
  }

  private call(node: ts.CallExpression | ts.NewExpression): void {
    const args = node.arguments ?? [];
    const callee = this.checker.getResolvedSignature(node)?.declaration;
    if (callee && !this.isExternal(callee.getSourceFile())) {
      const body = implementationOf(callee);
      if (body) this.linkParameters(callee, body);
      const parameters = valueParameters(callee);
      const spread = args.findIndex(ts.isSpreadElement);
      parameters.forEach((parameter, index) => {
        if (this.nodeFor(parameter) !== parameter) return;
        args.forEach((arg, position) => {
          const reaches = parameter.dotDotDotToken ? position >= index : position === index;
          if (reaches || (spread !== -1 && position >= spread && index >= spread)) this.flow(parameter, arg);
        });
      });
    }
    // `items.push(x)` writes to `items`, and `items.includes(x)` does not. For other types we cannot
    // tell, so only locals are assumed to change: otherwise `logger.info(x)` would make every user of
    // the logger depend on `x`.
    if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
      const receiver = unwrap(node.expression.expression);
      const key = ts.isPropertyAccessExpression(receiver) ? receiver.name : receiver;
      if (!ts.isIdentifier(key) && !ts.isPrivateIdentifier(key)) return;
      const owner = this.checker.getTypeAtLocation(receiver).getSymbol()?.declarations ?? [];
      const builtin = owner.some((item) => this.program.isSourceFileDefaultLibrary(item.getSourceFile()));
      if (builtin && !MUTATORS.has(node.expression.name.text)) return;
      for (const declaration of this.symbolAt(key)?.declarations ?? []) {
        if (this.isExternal(declaration.getSourceFile())) continue;
        const target = this.nodeFor(declaration);
        if (builtin || (ts.isVariableDeclaration(target) && !this.isUnit(target))) {
          for (const arg of args) this.flow(target, arg);
        }
      }
    }
  }

  /** `{ ttl: x }` used as a `Config` stores `x` in `Config.ttl`. */
  private literal(node: ts.ObjectLiteralExpression | ts.JsxAttributes): void {
    const type = this.checker.getContextualType(node);
    if (!type) return;
    for (const property of node.properties) {
      if (ts.isSpreadAssignment(property) || ts.isJsxSpreadAttribute(property)) {
        this.link(type, this.checker.getTypeAtLocation(property.expression));
        continue;
      }
      const name = property.name;
      if (!name || !(ts.isIdentifier(name) || ts.isStringLiteralLike(name) || ts.isNumericLiteral(name))) continue;
      const value = ts.isPropertyAssignment(property) || ts.isJsxAttribute(property) ? property.initializer : property;
      for (const part of constituents(type)) {
        if (value) this.flowToSymbol(this.checker.getPropertyOfType(part, name.text), value);
      }
    }
  }

  /** A value used at another type: reads through the new type must see what the old one holds. */
  private convert(node: ts.Expression): void {
    if (ts.isObjectLiteralExpression(node) || ts.isJsxAttributes(node) || ts.isLiteralExpression(node)) return;
    // Asking for the expected type is cheap, and most expressions have none.
    const to = this.checker.getContextualType(node);
    if (!to && !ts.isAsExpression(node)) return;
    const from = this.checker.getTypeAtLocation(node);
    if (to) this.link(to, from);
    if (ts.isAsExpression(node)) this.link(from, this.checker.getTypeAtLocation(node.expression));
  }

  /** Each member of `to` may hold whatever the same member of `from` holds. */
  private link(to: ts.Type, from: ts.Type, depth = 0): void {
    if (to === from || depth > 4 || !isStructured(to) || !isStructured(from)) return;
    const seen = this.linked.get(to) ?? new Set();
    if (seen.has(from)) return;
    this.linked.set(to, seen.add(from));
    for (const target of constituents(to)) {
      for (const source of constituents(from)) {
        if (target === source) continue;
        if (isReference(target) && isReference(source) && target.target === source.target) {
          const sources = this.checker.getTypeArguments(source);
          this.checker.getTypeArguments(target).forEach((argument, index) => {
            const other = sources[index];
            if (other) this.link(argument, other, depth + 1);
          });
        }
        for (const property of this.checker.getPropertiesOfType(target)) {
          const declarations = (property.declarations ?? []).filter((item) => !this.isExternal(item.getSourceFile()));
          const other = declarations.length > 0 && this.checker.getPropertyOfType(source, property.name);
          if (!other || other === property) continue;
          for (const declaration of declarations) {
            const node = this.nodeFor(declaration);
            this.dependOnSymbol(node, other);
            for (const implementation of other.declarations ?? []) this.linkParameters(declaration, implementation);
          }
          this.link(this.checker.getTypeOfSymbol(property), this.checker.getTypeOfSymbol(other), depth + 1);
        }
      }
    }
  }

  /** Arguments passed through an interface reach the parameters of the implementation. */
  private linkParameters(declared: ts.Node, implementation: ts.Node): void {
    if (this.isExternal(implementation.getSourceFile())) return;
    const outer = this.functionOf(declared);
    const inner = this.functionOf(implementation);
    if (!outer || !inner || outer === inner) return;
    const parameters = valueParameters(outer as ts.SignatureDeclaration);
    valueParameters(inner as ts.SignatureDeclaration).forEach((parameter, index) => {
      parameters.forEach((source, position) => {
        const meets = position === index || (parameter.dotDotDotToken && position > index) ||
          (source.dotDotDotToken && position < index);
        if (meets) this.depend(this.nodeFor(parameter), this.nodeFor(source));
      });
    });
  }

  // --- Declarations ----------------------------------------------------------

  private symbolAt(node: ts.Node): ts.Symbol | undefined {
    if (!this.symbols.has(node)) this.symbols.set(node, this.findSymbol(node));
    return this.symbols.get(node);
  }

  private findSymbol(node: ts.Node): ts.Symbol | undefined {
    const symbol = ts.isShorthandPropertyAssignment(node.parent) && node.parent.name === node
      ? this.checker.getShorthandAssignmentValueSymbol(node.parent)
      : this.checker.getSymbolAtLocation(node);
    return symbol && this.unalias(symbol);
  }

  private unalias(symbol: ts.Symbol): ts.Symbol {
    return symbol.flags & ts.SymbolFlags.Alias ? this.checker.getAliasedSymbol(symbol) : symbol;
  }

  /** Whether an expression names yohaku's `decision`, through any chain of imports and re-exports. */
  private isPrimitive(node: ts.Node): boolean {
    if (ts.isPropertyAccessExpression(node)) node = node.name;
    if (!ts.isIdentifier(node)) return false;
    const symbol = this.symbolAt(node);
    if (!symbol) return false;
    let result = this.primitives.get(symbol);
    if (result === undefined) {
      const file = symbol.declarations?.[0]?.getSourceFile();
      result = symbol.name === "decision" && file !== undefined && definesPrimitive(file);
      this.primitives.set(symbol, result);
    }
    return result;
  }

  /** `decision` must be called where it is named. Otherwise a declaration could hide from the analyzer. */
  private checkPrimitiveUse(node: ts.Node): void {
    if (ts.isCallExpression(node) && this.isPrimitive(node.expression)) {
      this.readDeclaration(node);
      return;
    }
    const hint = "call `decision({ ... })` directly so that it can be analyzed";
    if (ts.isCallExpression(node)) {
      // Whatever the callee is called and however it got here, its type still says what it is.
      const callee = this.checker.getResolvedSignature(node)?.declaration;
      if (callee && definesPrimitive(callee.getSourceFile())) this.report("indirect-use", node, hint);
    }
    if (isDynamicImport(node) || isRequire(node)) {
      const specifier = node.arguments[0] && unwrap(node.arguments[0]);
      if (specifier && ts.isStringLiteralLike(specifier) && specifier.text === "yohaku") this.report("indirect-use", node, hint);
    }
    if (ts.isStringLiteral(node) && node.text === "yohaku" && isModuleSpecifier(node)) {
      // A `declare module "yohaku"` or a nested node_modules can put something else behind the name.
      const declarations = this.checker.getSymbolAtLocation(node)?.declarations ?? [];
      if (!declarations.every((item) => definesPrimitive(item.getSourceFile()))) {
        this.report("unanalyzed-import", node, '"yohaku" is replaced or extended by something other than the yohaku package');
      }
    }
    if (!ts.isIdentifier(node)) return;
    const parent = node.parent;
    if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent) || ts.isImportClause(parent)) return;
    if (ts.isNamespaceImport(parent) || ts.isNamespaceExport(parent) || isInsideType(node)) return;
    if (ts.isFunctionDeclaration(parent) && parent.name === node) return;
    if (this.isPrimitive(node)) {
      const callee = ts.isPropertyAccessExpression(parent) && parent.name === node ? parent : node;
      if (!ts.isCallExpression(callee.parent) || callee.parent.expression !== callee) this.report("indirect-use", node, hint);
      return;
    }
    const symbol = this.symbolAt(node);
    if (symbol && symbol.flags & ts.SymbolFlags.ValueModule && !ts.isPropertyAccessExpression(parent)) {
      const file = symbol.declarations?.[0]?.getSourceFile();
      if (file && definesPrimitive(file)) this.report("indirect-use", node, hint);
    }
  }

  private readDeclaration(node: ts.CallExpression): void {
    const spec = node.arguments[0];
    try {
      if (!spec || !ts.isObjectLiteralExpression(spec)) {
        throw new NotStatic(node, "`decision` takes an object literal");
      }
      const fields = new Map([...properties(spec)].map(([key, value]) => [key, evaluate(value)] as const));
      const text = (key: string) => {
        const value = fields.get(key);
        if (typeof value !== "string" || value.trim() === "") throw new NotStatic(spec, `\`${key}\` must be a non-empty string`);
        return value;
      };
      const id = text("id");
      if (!ID_PATTERN.test(id) || id.length > 100) {
        throw new NotStatic(spec, `"${id}" is not a valid id; use lowercase words joined by "." or "-"`);
      }
      const value = fields.get("assume");
      if (value === undefined) throw new NotStatic(spec, "`assume` is missing");
      const required = fields.get("required") ?? true;
      if (typeof required !== "boolean") throw new NotStatic(spec, "`required` must be `true` or `false`");
      const alternatives = fields.get("alternatives") ?? [];
      const existing = this.decisions.find((item) => item.id === id);
      if (existing) {
        this.report("duplicate-id", node, `"${id}" is already declared at ${existing.file}:${existing.line}`);
        return;
      }
      this.decisions.push({
        id, value, required, node,
        question: text("question"),
        alternatives: Array.isArray(alternatives) ? alternatives : [],
        because: fields.has("because") ? text("because") : undefined,
        ...this.locate(node),
      });
    } catch (error) {
      if (!(error instanceof NotStatic)) throw error;
      this.report("invalid-declaration", error.node, error.message);
    }
  }

  private readTags(node: ts.Node): void {
    // `jsDoc` is where the parser attaches comments; `getJSDocTags` alone would miss misplaced ones.
    const docs = (node as { jsDoc?: readonly ts.JSDoc[] }).jsDoc ?? [];
    for (const tag of docs.flatMap((doc) => doc.tags ?? [])) {
      const name = tag.tagName.text;
      if (name !== "settled" && name !== "assumes") continue;
      this.tags.add(tag.tagName.getStart());
      const units = ts.isVariableStatement(node) ? [...node.declarationList.declarations] : [node];
      if (!units.every((unit) => this.isUnit(unit) && !ts.isSourceFile(unit))) {
        this.report("misplaced-tag", tag, `@${name} belongs on a top-level declaration or a class member`);
        continue;
      }
      if (name === "settled") {
        for (const unit of units) this.settled.add(unit);
        continue;
      }
      const ids = (ts.getTextOfJSDocComment(tag.comment) ?? "").split(/[\s,]+/).filter(Boolean);
      if (ids.length === 0) this.report("unknown-decision", tag, "@assumes needs a decision id");
      for (const id of ids) for (const unit of units) this.assumes.push({ unit, id, at: tag });
    }
  }

  /** The parser drops some comments, such as one that follows `{` on the same line. A dropped guarantee is an error. */
  private checkUnreadTags(file: ts.SourceFile): void {
    for (const match of file.text.matchAll(/(?<![\w`])@(settled|assumes)\b/g)) {
      if (this.tags.has(match.index + 1)) continue;
      let node: ts.Node = file;
      for (let next: ts.Node | undefined = file; next;) {
        node = next;
        next = ts.forEachChild(node, (child) => child.pos <= match.index && match.index < child.end ? child : undefined);
      }
      const isText = ts.isLiteralExpression(node) || ts.isTemplateLiteralToken(node) || ts.isJsxText(node);
      if (isText && match.index >= node.getStart()) continue;
      const line = file.getLineAndCharacterOfPosition(match.index).line + 1;
      const message = `@${match[1]} is not attached to a declaration; put it in a /** */ comment on its own line`;
      this.problems.push({ code: "misplaced-tag", message, file: this.path(file), line });
    }
  }

  // --- Results ---------------------------------------------------------------

  private finish(): Decision[] {
    const byId = new Map(this.decisions.map((item) => [item.id, item]));
    for (const { unit, id, at } of this.assumes) {
      const target = byId.get(id);
      if (target) this.depend(unit, target.node);
      else this.report("unknown-decision", at, `@assumes names "${id}", which is not declared`);
    }
    return this.decisions
      .map(({ node, ...item }) => ({ ...item, dependents: this.dependentsOf(node, item.id) }))
      .sort((a, b) => (a.id < b.id ? -1 : 1));
  }

  private dependentsOf(decision: ts.Node, id: string): Dependent[] {
    const next = new Map<ts.Node, ts.Node | undefined>([[decision, undefined]]);
    for (const node of next.keys()) {
      for (const dependent of this.dependents.get(node) ?? []) if (!next.has(dependent)) next.set(dependent, node);
    }
    const result: Dependent[] = [];
    for (const node of next.keys()) {
      if (node === decision || !this.isUnit(node) || ts.isPropertySignature(node) || ts.isMethodSignature(node)) continue;
      const path: string[] = [];
      for (let at: ts.Node | undefined = node; at; at = next.get(at)) path.push(at === decision ? id : this.nameOf(at));
      result.push({ name: this.nameOf(node), settled: this.settled.has(node), path, ...this.locate(node) });
    }
    return result.sort((a, b) => (a.file === b.file ? a.line - b.line : a.file < b.file ? -1 : 1));
  }

  private nameOf(node: ts.Node): string {
    if (ts.isSourceFile(node)) return `module ${this.path(node)}`;
    if (ts.isExportAssignment(node)) return "default";
    if (ts.isConstructorDeclaration(node)) return `${this.nameOf(node.parent)}.constructor`;
    const name = (node as ts.NamedDeclaration).name?.getText() ?? "default";
    if (ts.isParameter(node) || (ts.isVariableDeclaration(node) && !this.isUnit(node))) {
      return `${this.nameOf(this.unitOf(node.parent))}(${name})`;
    }
    if (ts.isClassElement(node) || ts.isTypeElement(node) || ts.isObjectLiteralElement(node)) {
      let owner: ts.Node = node.parent;
      while (!(owner as ts.NamedDeclaration).name && !ts.isSourceFile(owner)) owner = owner.parent;
      return ts.isSourceFile(owner) ? name : `${this.nameOf(owner)}.${name}`;
    }
    return name;
  }

  private path(file: ts.SourceFile): string {
    return relative(this.root, file.fileName).replaceAll("\\", "/");
  }

  private locate(node: ts.Node): Location {
    const file = node.getSourceFile();
    return { file: this.path(file), line: file.getLineAndCharacterOfPosition(node.getStart()).line + 1 };
  }

  private report(code: Problem["code"], node: ts.Node, message: string): void {
    this.problems.push({ code, message, ...this.locate(node) });
  }
}

// --- Syntax helpers ------------------------------------------------------------

const MUTATORS = new Set([
  "add", "append", "copyWithin", "delete", "enqueue", "fill", "push", "set", "splice", "unshift", "write",
]);

const ASSET = /\.(css|scss|sass|less|svg|png|jpe?g|gif|webp|avif|ico|woff2?|ttf|otf|mp[34]|webm|wasm|json|txt|md|html)$/;

const packageNames = new Map<string, string | undefined>();

/** Whether a file is the entry point of the yohaku package itself, wherever it is installed. */
function definesPrimitive(file: ts.SourceFile): boolean {
  if (!/[\\/]index\.(d\.)?ts$/.test(file.fileName)) return false;
  let directory = dirname(file.fileName);
  while (!existsSync(join(directory, "package.json"))) {
    const parent = dirname(directory);
    if (parent === directory) return false;
    directory = parent;
  }
  if (!packageNames.has(directory)) {
    packageNames.set(directory, JSON.parse(readFileSync(join(directory, "package.json"), "utf8")).name);
  }
  const inside = relative(directory, file.fileName).replaceAll("\\", "/");
  return packageNames.get(directory) === "yohaku" && /^(src|dist)\/index\./.test(inside);
}

/** Strips syntax that does not change which value an expression denotes. */
function unwrap(node: ts.Expression): ts.Expression {
  while (
    ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node) || ts.isTypeAssertionExpression(node)
  ) node = node.expression;
  return node;
}

function isDynamicImport(node: ts.Node): node is ts.CallExpression {
  return ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword;
}

function isRequire(node: ts.Node): node is ts.CallExpression {
  return ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "require";
}

function isModuleSpecifier(node: ts.StringLiteral): boolean {
  return ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent) || ts.isExternalModuleReference(node.parent);
}

function isElementKey(node: ts.Node): boolean {
  return ts.isStringLiteralLike(node) && ts.isElementAccessExpression(node.parent) && node.parent.argumentExpression === node;
}

function isStaticKey(node: ts.Node): boolean {
  return ts.isStringLiteralLike(node) || ts.isPrivateIdentifier(node) ||
    (ts.isIdentifier(node) && ts.isPropertyAccessExpression(node.parent) && node.parent.name === node);
}

function isInsideType(node: ts.Node): boolean {
  return ts.findAncestor(node, (item) =>
    ts.isStatement(item) ? "quit" : ts.isTypeNode(item) && !ts.isExpressionWithTypeArguments(item)) !== undefined;
}

function contains(outer: ts.Node, inner: ts.Node): boolean {
  return ts.findAncestor(inner, (item) => item === outer) !== undefined;
}

function isAssignment(kind: ts.SyntaxKind): boolean {
  return kind >= ts.SyntaxKind.FirstAssignment && kind <= ts.SyntaxKind.LastAssignment;
}

function isIncrement(kind: ts.SyntaxKind): boolean {
  return kind === ts.SyntaxKind.PlusPlusToken || kind === ts.SyntaxKind.MinusMinusToken;
}

function isShortCircuit(kind: ts.SyntaxKind): boolean {
  return kind === ts.SyntaxKind.AmpersandAmpersandToken || kind === ts.SyntaxKind.BarBarToken ||
    kind === ts.SyntaxKind.QuestionQuestionToken;
}

function valueParameters(node: ts.SignatureDeclaration | ts.JSDocSignature): ts.ParameterDeclaration[] {
  return (node.parameters as readonly ts.Node[]).filter((item): item is ts.ParameterDeclaration =>
    ts.isParameter(item) && !(ts.isIdentifier(item.name) && item.name.text === "this"));
}

/** The overload that has a body, given one that does not. Calls resolve to the latter. */
function implementationOf(node: ts.SignatureDeclaration | ts.JSDocSignature): ts.Node | undefined {
  if (!(ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node) || ts.isConstructorDeclaration(node)) || node.body) {
    return undefined;
  }
  const name = node.name?.getText();
  const siblings: readonly ts.Node[] = ts.isClassLike(node.parent) ? node.parent.members
    : ts.isSourceFile(node.parent) || ts.isBlock(node.parent) || ts.isModuleBlock(node.parent) ? node.parent.statements : [];
  return siblings.find((item) =>
    item.kind === node.kind && (item as ts.FunctionLikeDeclaration).body && (item as ts.NamedDeclaration).name?.getText() === name);
}

function isStructured(type: ts.Type): boolean {
  return (type.flags & (ts.TypeFlags.Object | ts.TypeFlags.UnionOrIntersection)) !== 0;
}

function isReference(type: ts.Type): type is ts.TypeReference {
  return (type.flags & ts.TypeFlags.Object) !== 0 &&
    ((type as ts.ObjectType).objectFlags & ts.ObjectFlags.Reference) !== 0;
}

function constituents(type: ts.Type): readonly ts.Type[] {
  return type.isUnion() ? type.types : [type];
}
