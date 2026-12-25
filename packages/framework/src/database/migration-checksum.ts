import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Migration } from "./migrations.ts";

const parsedFiles = new Map<string, { source: string; result: { syntax: unknown; imports: string[] } }>();

// Hash syntax after removing types. AST values discard comments, layout and quote style.
// Function bodies cannot reveal changes to helpers or values imported from other files.
function canonicalFile(path: string, source: string): { syntax: unknown; imports: string[] } {
  const cached = parsedFiles.get(path);
  if (cached?.source === source) return cached.result;
  const kind = extname(path) === ".tsx" ? ts.ScriptKind.TSX : extname(path) === ".ts" ? ts.ScriptKind.TS : ts.ScriptKind.JS;
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, kind);
  function visit(node: ts.Node): unknown {
    if (ts.isParenthesizedExpression(node)) return visit(node.expression);
    if (ts.isModifier(node) && [ts.SyntaxKind.PrivateKeyword, ts.SyntaxKind.ProtectedKeyword,
      ts.SyntaxKind.PublicKeyword, ts.SyntaxKind.ReadonlyKeyword, ts.SyntaxKind.OverrideKeyword,
      ts.SyntaxKind.DeclareKeyword].includes(node.kind)) return undefined;
    if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node)) return undefined;
    if (ts.isAsExpression(node) || ts.isTypeAssertionExpression(node) || ts.isSatisfiesExpression(node) ||
      ts.isNonNullExpression(node)) return visit(node.expression);
    if ((ts.isImportDeclaration(node) && node.importClause?.isTypeOnly) ||
      (ts.isExportDeclaration(node) && node.isTypeOnly) || (ts.isImportClause(node) && node.isTypeOnly) ||
      (ts.isImportSpecifier(node) && node.isTypeOnly)) return undefined;
    const children: unknown[] = [];
    ts.forEachChild(node, child => {
      if (node === file && ts.isExpressionStatement(child) && ts.isStringLiteral(child.expression) && child.expression.text === "use strict") return;
      if (ts.isQuestionToken(child) && (ts.isParameter(node) || ts.isPropertyDeclaration(node) || ts.isPropertySignature(node))) return;
      const normalized = visit(child);
      if (normalized !== undefined) children.push(normalized);
    });
    let value = ts.isIdentifier(node) || ts.isPrivateIdentifier(node) || ts.isLiteralExpression(node) ||
      ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) ? node.text : undefined;
    if ((ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) && node.parent &&
      (ts.isImportDeclaration(node.parent) || ts.isExportDeclaration(node.parent) ||
        (ts.isCallExpression(node.parent) && node.parent.expression.kind === ts.SyntaxKind.ImportKeyword)))
      value = node.text.replace(/\.js$/u, ".ts");
    const operator = ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)
      ? ts.SyntaxKind[node.operator]
      : undefined;
    const flags = ts.isVariableDeclarationList(node)
      ? node.flags & ts.NodeFlags.Const ? "const" : node.flags & ts.NodeFlags.Let ? "let" : "var"
      : undefined;
    return [ts.SyntaxKind[node.kind], value, operator, flags, children];
  }
  const imports: string[] = [];
  function collectImports(node: ts.Node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) &&
      !(ts.isImportDeclaration(node) && node.importClause?.isTypeOnly) && !(ts.isExportDeclaration(node) && node.isTypeOnly))
      imports.push(node.moduleSpecifier.text);
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && node.arguments[0] && ts.isStringLiteral(node.arguments[0]))
      imports.push(node.arguments[0].text);
    ts.forEachChild(node, collectImports);
  }
  collectImports(file);
  const result = { syntax: visit(file), imports };
  parsedFiles.set(path, { source, result });
  return result;
}

function canonicalUnit(path: string, baseDir: string, seen = new Set<string>()): unknown {
  const absolute = resolve(path);
  if (seen.has(absolute)) return [absolute.slice(baseDir.length + 1).replace(/\.js$/u, ".ts"), "cycle"];
  seen.add(absolute);
  const contents = readFileSync(absolute, "utf8");
  let file = parsedFiles.get(absolute)?.source === contents ? parsedFiles.get(absolute)?.result : undefined;
  if (!file && extname(absolute) === ".json") {
    file = { syntax: JSON.parse(contents), imports: [] };
    parsedFiles.set(absolute, { source: contents, result: file });
  }
  file ??= canonicalFile(absolute, contents);
  const children = file.imports.flatMap((specifier) => {
    if (!specifier.startsWith(".")) return [];
    const target = resolve(dirname(absolute), specifier.replace(/\.js$/u, ".ts"));
    if (dirname(target) !== baseDir) return [];
    const candidates = [target, `${target}.ts`, `${target}.js`, target.replace(/\.ts$/u, ".js"), join(target, "index.ts"), `${target}.json`];
    const found = candidates.find(existsSync);
    return found ? [[found.slice(baseDir.length + 1).replace(/\.js$/u, ".ts"), canonicalUnit(found, baseDir, seen)]] : [];
  });
  return [absolute.slice(baseDir.length + 1).replace(/\.js$/u, ".ts"), file.syntax, children];
}

export function migrationChecksum(migration: Migration, name: string): string | undefined {
  if (typeof migration === "function" || !migration.source) return undefined;
  try {
    const path = fileURLToPath(migration.source);
    const file = canonicalUnit(path, dirname(resolve(path)));
    return `2:${createHash("sha256").update(JSON.stringify([name, file])).digest("hex")}`;
  } catch {
    return undefined;
  }
}
