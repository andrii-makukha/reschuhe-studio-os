import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import ts from "typescript";
import { describe, expect, it } from "vitest";

const sourceRoot = path.resolve("src");

function projectDependency(importer: string, specifier: string): string | undefined {
  const unresolved = specifier.startsWith("@/")
    ? path.join(sourceRoot, specifier.slice(2))
    : specifier.startsWith(".") ? path.resolve(path.dirname(importer), specifier) : undefined;
  if (!unresolved) return undefined;
  return [unresolved, `${unresolved}.ts`, `${unresolved}.tsx`, path.join(unresolved, "index.ts")]
    .find(candidate => /\.tsx?$/.test(candidate) && existsSync(candidate));
}

describe("DEMO source isolation", () => {
  it("cannot reach server storage, database libraries, network or browser persistence through project imports", () => {
    const queue = ["workspaces/demo-source.ts", "workspaces/workspace-provider.tsx"].map(entry => path.join(sourceRoot, entry));
    const visited = new Set<string>();
    const violations: string[] = [];
    while (queue.length > 0) {
      const filename = queue.pop();
      if (!filename || visited.has(filename)) continue;
      visited.add(filename);
      const source = readFileSync(filename, "utf8");
      const label = path.relative(sourceRoot, filename);
      const parsed = ts.createSourceFile(filename, source, ts.ScriptTarget.Latest, true);
      const imports = ts.preProcessFile(source).importedFiles.map(item => item.fileName);
      for (const specifier of imports) {
        if (/^(node:|server-only$|better-sqlite3$|drizzle-orm(?:\/|$))/.test(specifier)
          || specifier.startsWith("@/server/")) {
          violations.push(`${label}: forbidden import ${specifier}`);
        }
        const dependency = projectDependency(filename, specifier);
        if (dependency) {
          if (dependency.startsWith(path.join(sourceRoot, "server") + path.sep)) {
            violations.push(`${label}: server dependency`);
          } else queue.push(dependency);
        }
      }
      const visit = (node: ts.Node): void => {
        if (ts.isCallExpression(node) && /^(?:window\.)?fetch$/.test(node.expression.getText(parsed))) {
          violations.push(`${label}: network call`);
        }
        if (ts.isIdentifier(node) && ["localStorage", "sessionStorage", "indexedDB"].includes(node.text)) {
          violations.push(`${label}: browser persistence ${node.text}`);
        }
        ts.forEachChild(node, visit);
      };
      visit(parsed);
    }
    expect(visited.size).toBeGreaterThan(0);
    expect(violations).toEqual([]);
  });
});
