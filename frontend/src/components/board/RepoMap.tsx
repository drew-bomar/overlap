"use client";

import {
  ChevronDown,
  ChevronRight,
  File,
  Folder,
  FolderOpen,
  TriangleAlert,
} from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { overlapping, tint, type FileMark } from "@/components/board/marks";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { useBoard } from "@/components/board/BoardProvider";
import { SEVERITY_STYLE } from "@/components/board/SeverityBadge";
import { ACTIVITY_LABEL, SEVERITY_RANK, type FlagInfo } from "@/lib/board";
import { filesUnder, type TreeNode } from "@/lib/tree";
import { cn } from "@/lib/utils";

// how many files an expanded folder shows before "Show N more"
const VISIBLE_FILES = 8;

type MapProps = {
  tree: TreeNode;
  marks: Map<string, FileMark>;
  selected: Set<string>;
};

function activeCount(
  node: TreeNode,
  marks: Map<string, FileMark>,
  selected: Set<string>,
) {
  return filesUnder(node).filter((p) => marks.has(p) || selected.has(p)).length;
}

// Grid of top-level folders; busy folders first and open, quiet ones collapsed.
export default function RepoMap({
  tree,
  marks,
  selected,
  rootLabel,
}: MapProps & { rootLabel: string }) {
  const dirs = tree.children.filter((c) => c.type === "dir");
  const rootFiles = tree.children.filter((c) => c.type === "file");
  const panels: TreeNode[] = [...dirs];
  if (rootFiles.length) {
    panels.push({
      name: `${rootLabel} (root)`,
      path: "",
      type: "dir",
      children: rootFiles,
      fileCount: rootFiles.length,
    });
  }
  const ranked = panels
    .map((node) => ({ node, active: activeCount(node, marks, selected) }))
    .sort((a, b) => b.active - a.active);

  return (
    <div className="columns-1 gap-4 sm:columns-2 lg:columns-1 xl:columns-2 2xl:columns-3">
      {ranked.map(({ node, active }) => (
        <FolderPanel
          key={node.path || "(root)"}
          node={node}
          active={active}
          marks={marks}
          selected={selected}
        />
      ))}
    </div>
  );
}

function FolderPanel({
  node,
  active,
  marks,
  selected,
}: Omit<MapProps, "tree"> & { node: TreeNode; active: number }) {
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? (active > 0 || node.fileCount <= 6);

  return (
    <section
      className={cn(
        "mb-4 break-inside-avoid rounded-xl border bg-card transition-shadow",
        active > 0 && "shadow-[0_1px_2px_rgba(0,0,0,0.04)]",
      )}
    >
      <button
        type="button"
        onClick={() => setToggled(!open)}
        className="flex w-full items-center gap-2.5 px-4 py-3 text-left"
        aria-expanded={open}
      >
        {open ? (
          <FolderOpen className="size-[18px] text-muted-foreground" />
        ) : (
          <Folder className="size-[18px] text-muted-foreground" />
        )}
        <span className="flex-1 truncate font-semibold">
          {node.name}
          {node.path && "/"}
        </span>
        {active > 0 && (
          <span className="rounded-full bg-indigo-50 px-1.5 text-xs font-medium tabular-nums text-indigo-700">
            {active}
          </span>
        )}
        <span className="text-xs tabular-nums text-muted-foreground">
          {node.fileCount} {node.fileCount === 1 ? "file" : "files"}
        </span>
        <ChevronDown
          className={cn(
            "size-4 text-muted-foreground transition-transform",
            !open && "-rotate-90",
          )}
        />
      </button>
      {open && (
        <div className="border-t px-2 py-2">
          <DirContents
            node={node}
            marks={marks}
            selected={selected}
            depth={0}
          />
        </div>
      )}
    </section>
  );
}

function DirContents({
  node,
  marks,
  selected,
  depth,
}: {
  node: TreeNode;
  marks: Map<string, FileMark>;
  selected: Set<string>;
  depth: number;
}) {
  const [showAll, setShowAll] = useState(false);
  const subdirs = node.children.filter((c) => c.type === "dir");
  const files = node.children.filter((c) => c.type === "file");

  // active files always show; quiet ones fill up to VISIBLE_FILES, in name order
  let visible = files;
  if (!showAll && files.length > VISIBLE_FILES) {
    const keep = new Set(
      files.filter((f) => marks.has(f.path) || selected.has(f.path)),
    );
    for (const f of files) {
      if (keep.size >= VISIBLE_FILES) break;
      keep.add(f);
    }
    visible = files.filter((f) => keep.has(f));
  }
  const hidden = files.length - visible.length;

  return (
    <ul className="flex flex-col gap-0.5">
      {subdirs.map((dir) => (
        <SubDir
          key={dir.path}
          node={dir}
          marks={marks}
          selected={selected}
          depth={depth}
        />
      ))}
      {visible.map((file) => (
        <FileRow
          key={file.path}
          node={file}
          mark={marks.get(file.path)}
          selected={selected.has(file.path)}
          depth={depth}
        />
      ))}
      {hidden > 0 && (
        <li>
          <button
            type="button"
            onClick={() => setShowAll(true)}
            className="w-full rounded-md px-2 py-1 text-left text-xs text-muted-foreground hover:bg-muted"
            style={{ paddingLeft: 8 + Math.min(depth, 4) * 16 }}
          >
            Show {hidden} more {hidden === 1 ? "file" : "files"}
          </button>
        </li>
      )}
    </ul>
  );
}

function SubDir({
  node,
  marks,
  selected,
  depth,
}: {
  node: TreeNode;
  marks: Map<string, FileMark>;
  selected: Set<string>;
  depth: number;
}) {
  const active = activeCount(node, marks, selected);
  const [toggled, setToggled] = useState<boolean | null>(null);
  const open = toggled ?? active > 0;

  return (
    <li>
      <button
        type="button"
        onClick={() => setToggled(!open)}
        className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-muted/60"
        style={{ paddingLeft: 8 + Math.min(depth, 4) * 16 }}
        aria-expanded={open}
      >
        <ChevronRight
          className={cn(
            "size-3.5 text-muted-foreground transition-transform",
            open && "rotate-90",
          )}
        />
        <Folder className="size-4 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate font-medium" title={node.path}>
          {node.name}/
        </span>
        {active > 0 && <span className="size-1.5 rounded-full bg-indigo-500" />}
        <span className="text-xs tabular-nums text-muted-foreground">
          {node.fileCount}
        </span>
      </button>
      {open && (
        <DirContents
          node={node}
          marks={marks}
          selected={selected}
          depth={depth + 1}
        />
      )}
    </li>
  );
}

function FileRow({
  node,
  mark,
  selected,
  depth,
}: {
  node: TreeNode;
  mark: FileMark | undefined;
  selected: boolean;
  depth: number;
}) {
  const live = mark?.presence.find((p) => p.live);
  const prior = !!mark?.prior && !live;
  const overlap = overlapping(mark);
  const { orgId, repoId, flags } = useBoard();
  const fileFlags = flags.filter(
    (f) => f.repo_id === repoId && f.files.includes(node.path),
  );
  const worst = fileFlags.reduce<FlagInfo | null>(
    (top, f) =>
      !top || SEVERITY_RANK[f.severity] > SEVERITY_RANK[top.severity] ? f : top,
    null,
  );

  return (
    <li
      className={cn(
        "flex items-center gap-2 rounded-md border px-2 py-1.5 text-sm transition-colors duration-500",
        !live && !selected && !prior && "border-transparent",
        prior &&
          !selected &&
          "border-dashed border-neutral-300 bg-neutral-50/80",
        selected && "border-indigo-200 bg-indigo-50",
        !mark && !selected && "text-muted-foreground",
      )}
      style={{
        paddingLeft: 8 + Math.min(depth, 4) * 16,
        ...(live && !selected
          ? {
              backgroundColor: tint(live.color, "14"),
              borderColor: tint(live.color, "40"),
            }
          : {}),
      }}
    >
      <File className="size-4 shrink-0 opacity-60" />
      <span
        title={node.path}
        className={cn(
          "min-w-0 flex-1 truncate",
          mark && "font-medium text-foreground",
        )}
      >
        {node.name}
      </span>
      {worst ? (
        // a real flag: the icon takes its severity color and opens the flag
        <Tooltip>
          <TooltipTrigger asChild>
            <Link
              href={`/orgs/${orgId}/flags?flag=${worst.id}`}
              className="inline-flex size-10 shrink-0 items-center justify-center rounded p-0.5 hover:bg-background sm:size-auto"
              aria-label="Open conflict flag"
            >
              <TriangleAlert
                className={cn("size-3.5", SEVERITY_STYLE[worst.severity].icon)}
              />
            </Link>
          </TooltipTrigger>
          <TooltipContent>
            {SEVERITY_STYLE[worst.severity].label} overlap:{" "}
            {worst.sides.map((s) => s.user_name).join(" & ")}
            {fileFlags.length > 1 && ` (+${fileFlags.length - 1} more)`}
          </TooltipContent>
        </Tooltip>
      ) : (
        overlap && (
          <Tooltip>
            <TooltipTrigger asChild>
              <TriangleAlert className="size-3.5 shrink-0 text-amber-500" />
            </TooltipTrigger>
            <TooltipContent>
              Possible overlap:{" "}
              {[
                ...new Set(mark!.presence.map((p) => p.session.user_name)),
              ].join(", ")}
            </TooltipContent>
          </Tooltip>
        )
      )}
      {mark && (
        <span className="flex shrink-0 items-center gap-1">
          {mark.presence.map((p) => (
            <Tooltip key={p.session.id}>
              <TooltipTrigger asChild>
                <span
                  className={cn(
                    "size-2.5 rounded-full",
                    !p.live && "opacity-35",
                  )}
                  style={{ backgroundColor: p.color }}
                />
              </TooltipTrigger>
              <TooltipContent>
                {p.session.user_name} ·{" "}
                {p.live
                  ? ACTIVITY_LABEL[p.session.activity].toLowerCase()
                  : "edited earlier"}
                {p.session.branch && ` · ${p.session.branch}`}
              </TooltipContent>
            </Tooltip>
          ))}
        </span>
      )}
    </li>
  );
}
