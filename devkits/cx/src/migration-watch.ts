import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import ts from "typescript";

/** Set a stable source and exported-constant name on every typed migration and seed in one app. */
export function watchMigrations(appRoot: string): number {
  const apiRoot = join(appRoot, "api/src");
  const files: string[] = [];
  function walk(dir: string) {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name !== "node_modules") walk(path);
      } else if (/\.tsx?$/u.test(entry.name)) files.push(path);
    }
  }
  walk(apiRoot);
  let changed = 0;
  for (const path of files) {
    const original = readFileSync(path, "utf8");
    const source = ts.createSourceFile(
      path,
      original,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TS,
    );
    const edits: Array<{ start: number; end: number; text: string }> = [];
    for (const statement of source.statements) {
      if (
        !ts.isVariableStatement(statement) ||
        !statement.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)
      )
        continue;
      for (const declaration of statement.declarationList.declarations) {
        if (
          !ts.isIdentifier(declaration.name) ||
          !declaration.initializer ||
          !ts.isObjectLiteralExpression(declaration.initializer) ||
          !declaration.type ||
          !ts.isTypeReferenceNode(declaration.type) ||
          !ts.isIdentifier(declaration.type.typeName) ||
          declaration.type.typeName.text !== "Migration"
        )
          continue;
        const name = declaration.name.text;
        const wanted = `import.meta.url + "#${name}"`;
        const sourceProperty = declaration.initializer.properties.find(
          (property) =>
            ts.isPropertyAssignment(property) &&
            ((ts.isIdentifier(property.name) && property.name.text === "source") ||
              (ts.isStringLiteral(property.name) && property.name.text === "source")),
        );
        if (sourceProperty && ts.isPropertyAssignment(sourceProperty)) {
          if (sourceProperty.initializer.getText(source) !== wanted)
            edits.push({
              start: sourceProperty.initializer.getStart(source),
              end: sourceProperty.initializer.getEnd(),
              text: wanted,
            });
        } else {
          edits.push({
            start: declaration.initializer.getStart(source) + 1,
            end: declaration.initializer.getStart(source) + 1,
            text: `\n  source: ${wanted},`,
          });
        }
      }
    }
    if (edits.length) {
      let updated = original;
      for (const edit of edits.sort((a, b) => b.start - a.start))
        updated = `${updated.slice(0, edit.start)}${edit.text}${updated.slice(edit.end)}`;
      writeFileSync(path, updated);
      changed += 1;
    }
  }
  return changed;
}
