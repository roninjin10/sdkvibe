import { ts } from "./typescript.cjs";
import fs from "node:fs";
import { dirname, join, resolve, relative } from "node:path";

// Follow declaration edges only. Flatten private file names so an ../ import
// cannot escape the published package or pull in unrelated sibling clients.
function declarations(entry, outDir, dest) {
  const names = new Map([[entry, "index"]]);
  function checkExternal(ref) {
    if (/^vibelang(?:-runtime)?(?:\/|$)/.test(ref))
      throw Error("Vibe-specific declaration import: " + ref);
    if (!/^effect(?:\/|$)/.test(ref))
      throw Error("Undeclared declaration dependency: " + ref);
  }
  function visit(file) {
    const text = fs.readFileSync(file, "utf8");
    const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
    const edits = [];
    for (const ref of tree.typeReferenceDirectives) checkExternal(ref.fileName);
    function walk(node) {
      if (
        ts.isStringLiteral(node) &&
        (node.parent.moduleSpecifier === node ||
          ts.isExternalModuleReference(node.parent) ||
          (ts.isLiteralTypeNode(node.parent) &&
            ts.isImportTypeNode(node.parent.parent)))
      ) {
        const ref = node.text;
        if (!ref.startsWith(".")) checkExternal(ref);
        else {
          const stem = resolve(dirname(file), ref.replace(/\.js$/, ""));
          const dependency = [stem + ".d.ts", join(stem, "index.d.ts")].find(
            (x) => !relative(outDir, x).startsWith("..") && fs.existsSync(x),
          );
          if (!dependency)
            throw Error(
              "Cannot package declaration " +
                ref +
                " from " +
                relative(outDir, file),
            );
          if (!names.has(dependency)) {
            names.set(dependency, "__types" + names.size);
            visit(dependency);
          }
          edits.push([
            node.getStart(tree),
            node.end,
            JSON.stringify("./" + names.get(dependency) + ".js"),
          ]);
        }
      }
      ts.forEachChild(node, walk);
    }
    walk(tree);
    let result = text;
    for (const [start, end, value] of edits.reverse())
      result = result.slice(0, start) + value + result.slice(end);
    fs.writeFileSync(join(dest, names.get(file) + ".d.ts"), result);
    if (file === entry) fs.writeFileSync(join(dest, "index.d.vibe.ts"), result);
  }
  visit(entry);
  return Array.from(names.values(), (x) => x + ".d.ts");
}
export { declarations };
