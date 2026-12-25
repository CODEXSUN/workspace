import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, extname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import type { Migration } from "./migrations.ts";

type Parsed = { source: string; file: ts.SourceFile };
const parsedFiles = new Map<string, Parsed>();

function sourceFile(path: string, source = readFileSync(path, "utf8")): ts.SourceFile {
  const cached = parsedFiles.get(path);
  if (cached?.source === source) return cached.file;
  const kind =
    extname(path) === ".tsx"
      ? ts.ScriptKind.TSX
      : extname(path) === ".ts"
        ? ts.ScriptKind.TS
        : ts.ScriptKind.JS;
  const file = ts.createSourceFile(path, source, ts.ScriptTarget.Latest, true, kind);
  parsedFiles.set(path, { source, file });
  return file;
}

function normalizedModuleName(value: string): string {
  return value.replace(/\.js$/u, ".ts");
}

function canonical(node: ts.Node): unknown {
  if (ts.isParenthesizedExpression(node)) return canonical(node.expression);
  if (
    ts.isModifier(node) &&
    [
      ts.SyntaxKind.PrivateKeyword,
      ts.SyntaxKind.ProtectedKeyword,
      ts.SyntaxKind.PublicKeyword,
      ts.SyntaxKind.ReadonlyKeyword,
      ts.SyntaxKind.OverrideKeyword,
      ts.SyntaxKind.DeclareKeyword,
    ].includes(node.kind)
  )
    return undefined;
  if (ts.isTypeNode(node) || ts.isInterfaceDeclaration(node) || ts.isTypeAliasDeclaration(node))
    return undefined;
  if (
    ts.isAsExpression(node) ||
    ts.isTypeAssertionExpression(node) ||
    ts.isSatisfiesExpression(node) ||
    ts.isNonNullExpression(node)
  )
    return canonical(node.expression);
  if (
    (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly) ||
    (ts.isImportSpecifier(node) && node.isTypeOnly) ||
    (ts.isExportDeclaration(node) && node.isTypeOnly)
  )
    return undefined;
  const children: unknown[] = [];
  ts.forEachChild(node, (child) => {
    if (
      ts.isQuestionToken(child) &&
      (ts.isParameter(node) || ts.isPropertyDeclaration(node) || ts.isPropertySignature(node))
    )
      return;
    const value = canonical(child);
    if (value !== undefined) children.push(value);
  });
  let value =
    ts.isIdentifier(node) ||
    ts.isPrivateIdentifier(node) ||
    ts.isLiteralExpression(node) ||
    ts.isTemplateHead(node) ||
    ts.isTemplateMiddle(node) ||
    ts.isTemplateTail(node)
      ? node.text
      : undefined;
  if (
    ts.isStringLiteral(node) &&
    node.parent &&
    (ts.isImportDeclaration(node.parent) ||
      ts.isExportDeclaration(node.parent) ||
      (ts.isCallExpression(node.parent) &&
        node.parent.expression.kind === ts.SyntaxKind.ImportKeyword))
  )
    value = normalizedModuleName(node.text);
  const operator =
    ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node)
      ? ts.SyntaxKind[node.operator]
      : undefined;
  const flags = ts.isVariableDeclarationList(node)
    ? node.flags & ts.NodeFlags.Const
      ? "const"
      : node.flags & ts.NodeFlags.Let
        ? "let"
        : "var"
    : undefined;
  return [ts.SyntaxKind[node.kind], value, operator, flags, children];
}

function isReference(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (
    (ts.isVariableDeclaration(parent) ||
      ts.isFunctionDeclaration(parent) ||
      ts.isClassDeclaration(parent) ||
      ts.isParameter(parent) ||
      ts.isBindingElement(parent) ||
      ts.isImportClause(parent) ||
      ts.isImportSpecifier(parent) ||
      ts.isNamespaceImport(parent) ||
      ts.isExportSpecifier(parent)) &&
    parent.name === node
  )
    return false;
  if (
    (ts.isPropertyAccessExpression(parent) ||
      ts.isPropertyAssignment(parent) ||
      ts.isMethodDeclaration(parent) ||
      ts.isPropertyDeclaration(parent) ||
      ts.isPropertySignature(parent) ||
      ts.isMethodSignature(parent) ||
      ts.isEnumMember(parent)) &&
    parent.name === node &&
    !ts.isComputedPropertyName(parent.name)
  )
    return false;
  if (
    (ts.isLabeledStatement(parent) ||
      ts.isBreakStatement(parent) ||
      ts.isContinueStatement(parent)) &&
    parent.label === node
  )
    return false;
  return true;
}

function referencedNames(node: ts.Node): Set<string> {
  const names = new Set<string>();
  function visit(child: ts.Node) {
    if (ts.isIdentifier(child) && isReference(child)) names.add(child.text);
    if (ts.isTypeNode(child)) return;
    ts.forEachChild(child, visit);
  }
  visit(node);
  return names;
}

function topLevelDeclarations(file: ts.SourceFile) {
  const declarations = new Map<string, ts.Declaration>();
  const imports = new Map<string, { moduleName: string; imported: string; kind: string }>();
  const sideEffectImports = new Set<string>();
  for (const statement of file.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations)
        if (ts.isIdentifier(declaration.name) && declaration.initializer)
          declarations.set(declaration.name.text, declaration);
    } else if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name
    ) {
      declarations.set(statement.name.text, statement);
    }
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      statement.importClause &&
      !statement.importClause.isTypeOnly
    ) {
      const moduleName = normalizedModuleName(statement.moduleSpecifier.text);
      const clause = statement.importClause;
      if (clause.name)
        imports.set(clause.name.text, { moduleName, imported: "default", kind: "default" });
      if (clause.namedBindings && ts.isNamespaceImport(clause.namedBindings))
        imports.set(clause.namedBindings.name.text, {
          moduleName,
          imported: "*",
          kind: "namespace",
        });
      if (clause.namedBindings && ts.isNamedImports(clause.namedBindings)) {
        for (const specifier of clause.namedBindings.elements) {
          if (!specifier.isTypeOnly)
            imports.set(specifier.name.text, {
              moduleName,
              imported: (specifier.propertyName ?? specifier.name).text,
              kind: "named",
            });
        }
      }
    } else if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      !statement.importClause
    ) {
      sideEffectImports.add(normalizedModuleName(statement.moduleSpecifier.text));
    }
  }
  return { declarations, imports, sideEffectImports };
}

function migrationDeclaration(
  file: ts.SourceFile,
  exportName: string,
): ts.VariableDeclaration | undefined {
  for (const statement of file.statements) {
    if (
      !ts.isVariableStatement(statement) ||
      !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
    )
      continue;
    const found = statement.declarationList.declarations.find(
      (declaration) =>
        ts.isIdentifier(declaration.name) &&
        declaration.name.text === exportName &&
        declaration.initializer &&
        ts.isObjectLiteralExpression(declaration.initializer),
    );
    if (found) return found;
  }
  return undefined;
}

function canonicalMigrationDeclaration(declaration: ts.VariableDeclaration): unknown {
  if (!declaration.initializer || !ts.isObjectLiteralExpression(declaration.initializer))
    return canonical(declaration);
  const properties = declaration.initializer.properties.filter((property) => {
    if (!ts.isPropertyAssignment(property)) return true;
    return !(
      (ts.isIdentifier(property.name) && property.name.text === "draft") ||
      (ts.isStringLiteral(property.name) && property.name.text === "draft")
    );
  });
  const object = [
    ts.SyntaxKind[declaration.initializer.kind],
    undefined,
    undefined,
    undefined,
    properties.map((property) => canonical(property)),
  ];
  return [
    ts.SyntaxKind[declaration.kind],
    undefined,
    undefined,
    undefined,
    [canonical(declaration.name), object],
  ];
}

function dataFile(path: string, baseDir: string): boolean {
  return (
    dirname(path) === baseDir &&
    (/\.(?:columns|data)\.(?:ts|js)$/u.test(path) || extname(path) === ".json")
  );
}

function dataCandidates(target: string): string[] {
  return [
    target,
    `${target}.ts`,
    `${target}.js`,
    target.replace(/\.ts$/u, ".js"),
    `${target}.data.ts`,
    `${target}.columns.ts`,
    `${target}.data.js`,
    `${target}.columns.js`,
    `${target}.json`,
    join(target, "index.ts"),
  ];
}

function dataContents(path: string, baseDir: string, seen = new Set<string>()): unknown {
  const absolute = resolve(path);
  if (seen.has(absolute))
    return [absolute.slice(baseDir.length + 1).replace(/\.js$/u, ".ts"), "cycle"];
  seen.add(absolute);
  const contents = readFileSync(absolute, "utf8");
  if (extname(absolute) === ".json")
    return [absolute.slice(baseDir.length + 1), JSON.parse(contents)];
  const file = sourceFile(absolute, contents);
  const children: unknown[] = [];
  for (const statement of file.statements) {
    if (
      ts.isImportDeclaration(statement) &&
      ts.isStringLiteral(statement.moduleSpecifier) &&
      !statement.importClause?.isTypeOnly
    ) {
      const specifier = statement.moduleSpecifier.text;
      const target = resolve(dirname(absolute), specifier.replace(/\.js$/u, ".ts"));
      const candidates = dataCandidates(target);
      const found = candidates.find(
        (candidate) => existsSync(candidate) && dataFile(candidate, baseDir),
      );
      if (found) children.push(dataContents(found, baseDir, seen));
    }
  }
  return [absolute.slice(baseDir.length + 1).replace(/\.js$/u, ".ts"), canonical(file), children];
}

function resolvedDataImports(
  filePath: string,
  specifiers: Iterable<string>,
  baseDir: string,
): unknown[] {
  const found: unknown[] = [];
  for (const specifier of specifiers) {
    if (!specifier.startsWith(".")) continue;
    const target = resolve(dirname(filePath), specifier.replace(/\.js$/u, ".ts"));
    const candidates = dataCandidates(target);
    const path = candidates.find(
      (candidate) => existsSync(candidate) && dataFile(candidate, baseDir),
    );
    if (path) found.push(dataContents(path, baseDir));
  }
  return found;
}

function migrationSyntax(path: string, exportName: string, baseDir: string): unknown {
  const file = sourceFile(path);
  const declaration = migrationDeclaration(file, exportName);
  if (!declaration?.initializer) return undefined;
  const { declarations, imports, sideEffectImports } = topLevelDeclarations(file);
  const reachable = new Set<ts.Declaration>([declaration]);
  const usedImports = new Map<string, { moduleName: string; imported: string; kind: string }>();
  const importData = new Set(sideEffectImports);
  const queue: ts.Declaration[] = [declaration];
  while (queue.length) {
    const current = queue.pop();
    if (!current) continue;
    function collectDynamicImports(node: ts.Node) {
      if (
        ts.isCallExpression(node) &&
        node.expression.kind === ts.SyntaxKind.ImportKeyword &&
        node.arguments[0] &&
        ts.isStringLiteral(node.arguments[0])
      )
        importData.add(node.arguments[0].text);
      ts.forEachChild(node, collectDynamicImports);
    }
    collectDynamicImports(current);
    for (const name of referencedNames(current)) {
      const local = declarations.get(name);
      if (local && !reachable.has(local)) {
        reachable.add(local);
        queue.push(local);
      }
      const imported = imports.get(name);
      if (imported) {
        usedImports.set(name, imported);
        if (
          /\.(?:columns|data)\.(?:ts|js)$/u.test(imported.moduleName) ||
          extname(imported.moduleName) === ".json"
        )
          importData.add(imported.moduleName);
      }
    }
  }
  const nodes = [...reachable].map((node) =>
    node === declaration ? canonicalMigrationDeclaration(declaration) : canonical(node),
  );
  const importRows = [...usedImports.entries()]
    .map(([local, entry]) => [local, entry.kind, entry.imported, entry.moduleName])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])));
  for (const moduleName of sideEffectImports) importRows.push(["", "side-effect", "", moduleName]);
  const base = resolve(baseDir);
  return [exportName, nodes, importRows, resolvedDataImports(path, importData, base)];
}

export function migrationChecksum(migration: Migration, name: string): string | undefined {
  if (typeof migration === "function" || !migration.source) return undefined;
  try {
    const url = new URL(migration.source);
    const exportName = decodeURIComponent(url.hash.slice(1));
    if (!exportName) return undefined;
    url.hash = "";
    const path = fileURLToPath(url);
    const syntax = migrationSyntax(path, exportName, dirname(resolve(path)));
    if (!syntax) return undefined;
    return `3:${createHash("sha256")
      .update(JSON.stringify([name, syntax]))
      .digest("hex")}`;
  } catch {
    return undefined;
  }
}
