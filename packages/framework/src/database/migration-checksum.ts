import { createHash } from "node:crypto";
import ts from "typescript";
import type { Migration } from "./migrations.ts";

// Hash syntax after removing types. AST values discard comments, layout and quote style.
// Function bodies cannot reveal changes to helpers or values imported from other files.
function canonicalStep(step: (...args: never[]) => unknown): unknown {
  let source = Function.prototype.toString.call(step);
  if (/^(?:async\s+)?[\w$]+\s*\(/u.test(source) && !/^(?:async\s+)?function\b/u.test(source))
    source = source.replace(/^(async\s+)?/u, "$1function ");
  const js = ts.transpileModule(`const step = (${source});`, {
    compilerOptions: { target: ts.ScriptTarget.ESNext, module: ts.ModuleKind.ESNext, removeComments: true },
  }).outputText;
  const file = ts.createSourceFile("step.js", js, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  function visit(node: ts.Node): unknown {
    if (ts.isParenthesizedExpression(node)) return visit(node.expression);
    const children: unknown[] = [];
    ts.forEachChild(node, child => { children.push(visit(child)); });
    const value = ts.isIdentifier(node) || ts.isPrivateIdentifier(node) || ts.isLiteralExpression(node) ||
      ts.isTemplateHead(node) || ts.isTemplateMiddle(node) || ts.isTemplateTail(node) ? node.text : undefined;
    const operator = ts.isPrefixUnaryExpression(node) || ts.isPostfixUnaryExpression(node) ? node.operator : undefined;
    const flags = ts.isVariableDeclarationList(node) ? node.flags & ts.NodeFlags.BlockScoped : undefined;
    return [node.kind, value, operator, flags, children];
  }
  return visit(file);
}

export function migrationChecksum(migration: Migration): string {
  const steps = typeof migration === "function" ? [migration] : [migration.up, migration.down];
  return createHash("sha256").update(JSON.stringify(steps.map(step => step ? canonicalStep(step) : null))).digest("hex");
}
