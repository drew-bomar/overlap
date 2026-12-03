// Builds a folder tree from flat repo paths, for the repository map and replay views.

export type TreeNode = {
  name: string; // display name; compacted folders read "src/app/"
  path: string; // full repo-relative path ("" for the root)
  type: "dir" | "file";
  children: TreeNode[]; // folders first, then files, each alphabetical
  fileCount: number; // files anywhere below (1 for a file)
};

export function buildTree(paths: Iterable<string>): TreeNode {
  const root: TreeNode = {
    name: "",
    path: "",
    type: "dir",
    children: [],
    fileCount: 0,
  };
  const dirs = new Map<string, TreeNode>([["", root]]);

  for (const path of new Set(paths)) {
    const parts = path.split("/").filter(Boolean);
    let parent = root;
    for (let i = 0; i < parts.length; i++) {
      const sub = parts.slice(0, i + 1).join("/");
      if (i === parts.length - 1) {
        parent.children.push({
          name: parts[i],
          path: sub,
          type: "file",
          children: [],
          fileCount: 1,
        });
      } else {
        let dir = dirs.get(sub);
        if (!dir) {
          dir = {
            name: parts[i],
            path: sub,
            type: "dir",
            children: [],
            fileCount: 0,
          };
          dirs.set(sub, dir);
          parent.children.push(dir);
        }
        parent = dir;
      }
    }
  }
  finish(root);
  return root;
}

function finish(node: TreeNode): number {
  if (node.type === "file") return 1;
  node.children.sort((a, b) =>
    a.type === b.type
      ? a.name.localeCompare(b.name)
      : a.type === "dir"
        ? -1
        : 1,
  );
  node.fileCount = node.children.reduce((sum, c) => sum + finish(c), 0);
  // a folder whose only child is a folder merges with it, like GitHub: "src/app/"
  if (
    node.path &&
    node.children.length === 1 &&
    node.children[0].type === "dir"
  ) {
    const only = node.children[0];
    node.name = `${node.name}/${only.name}`;
    node.path = only.path;
    node.children = only.children;
  }
  return node.fileCount;
}

// Every file path below a node, for "does this folder contain activity?" checks.
export function filesUnder(node: TreeNode): string[] {
  if (node.type === "file") return [node.path];
  return node.children.flatMap(filesUnder);
}

// Folder paths that must be open to reveal the given files.
export function ancestors(paths: Iterable<string>): Set<string> {
  const open = new Set<string>();
  for (const path of paths) {
    const parts = path.split("/");
    for (let i = 1; i < parts.length; i++)
      open.add(parts.slice(0, i).join("/"));
  }
  return open;
}
