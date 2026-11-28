import fs from "node:fs";
import path from "node:path";
import { BUILD_DIRS, LIMITS } from "./constants.js";
import { ERROR_HELP, PeekaboopError } from "./errors.js";
import { compareCodeUnits } from "./order.js";
import { realProjectRoot, resolveInsideProject } from "./safe-path.js";

const HTML_FILE = /\.html?$/i;

function isSkippedName(name) {
  if (name === "node_modules" || name === ".git") return true;
  if (name.startsWith(".") && name !== ".well-known") return true;
  return false;
}

function relPosix(root, file) {
  return path.relative(root, file).split(path.sep).join("/");
}

function choiceError(intro, candidates) {
  const lines = candidates.map((candidate) => `- ${candidate.path} (${candidate.reason})`);
  return new PeekaboopError(
    "ambiguous_target",
    [
      intro,
      ...lines,
      "Call the publish tool again with path set to one of them.",
      "Do not read the files, do not zip them, and do not upload them yourself.",
    ].join("\n"),
  );
}

function walk(root) {
  const files = [];
  let skippedSymlinks = 0;
  let unpacked = 0;

  const visit = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (isSkippedName(entry.name) || entry.name === "peekaboop.json") continue;
      const absolutePath = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) {
        skippedSymlinks += 1;
        continue;
      }
      if (entry.isDirectory()) {
        visit(absolutePath);
        continue;
      }
      if (!entry.isFile()) continue;
      const stat = fs.statSync(absolutePath);
      unpacked += stat.size;
      if (unpacked > LIMITS.maxUnpackedBytes) {
        throw new PeekaboopError(
          "too_large",
          `${ERROR_HELP.too_large} Unpacked size is over ${LIMITS.maxUnpackedBytes} bytes. Nothing was uploaded.`,
        );
      }
      files.push({
        absolutePath,
        zipPath: relPosix(root, absolutePath),
        size: stat.size,
      });
      if (files.length > LIMITS.maxFiles) {
        throw new PeekaboopError(
          "too_many_files",
          `${ERROR_HELP.too_many_files} This site has more than ${LIMITS.maxFiles} files. Nothing was uploaded.`,
        );
      }
    }
  };

  visit(root);
  files.sort((a, b) => compareCodeUnits(a.zipPath, b.zipPath));
  return { files, skippedSymlinks };
}

function zipNameForSingleFile(basename) {
  if (HTML_FILE.test(basename) && !/^index\.html?$/i.test(basename)) return "index.html";
  return basename;
}

function singleFile(projectDir, absolutePath) {
  const base = path.basename(absolutePath);
  const zipPath = zipNameForSingleFile(base);
  const notes = [
    "Published one file. Files next to it were not included. Pass the directory as path to publish them together.",
  ];
  if (zipPath !== base) {
    notes.push(`Stored ${base} as index.html so the preview URL root serves the page.`);
  }
  return {
    source: "explicit-file",
    publishRoot: path.dirname(absolutePath),
    label: path.relative(projectDir, absolutePath) || base,
    files: [
      {
        absolutePath,
        zipPath,
        size: fs.statSync(absolutePath).size,
      },
    ],
    notes,
  };
}

function directoryResult(projectDir, root, source) {
  const { files, skippedSymlinks } = walk(root);
  if (files.length === 0) {
    throw new PeekaboopError(
      "not_found",
      `Nothing to publish in ${path.relative(projectDir, root) || "."}. The directory has no files after skipping node_modules, .git, and dotfiles other than .well-known.`,
    );
  }
  const notes = [];
  if (!files.some((file) => file.zipPath === "index.html")) {
    notes.push("The directory has no index.html. The preview root may be blank until a visitor opens a file name directly.");
  }
  if (skippedSymlinks > 0) {
    notes.push(`Skipped ${skippedSymlinks} symlink${skippedSymlinks === 1 ? "" : "s"}. Symlinks are not followed.`);
  }
  const label = path.relative(projectDir, root);
  return {
    source,
    publishRoot: root,
    label: label || ".",
    files,
    notes,
  };
}

function findHtmlFiles(projectDir) {
  const found = [];
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (isSkippedName(entry.name)) continue;
      const absolutePath = path.join(dir, entry.name);
      if (entry.isSymbolicLink()) continue;
      if (entry.isDirectory()) {
        visit(absolutePath);
        continue;
      }
      if (entry.isFile() && HTML_FILE.test(entry.name)) found.push(absolutePath);
    }
  };
  visit(projectDir);
  return found.sort(compareCodeUnits);
}

function owned(project, result) {
  result.projectRoot = project;
  return result;
}

export function discover({ projectDir, explicitPath }) {
  if (explicitPath) {
    const { root, target } = resolveInsideProject(projectDir, explicitPath);
    const stat = fs.statSync(target);
    if (stat.isFile()) return owned(root, singleFile(root, target));
    if (!stat.isDirectory()) {
      throw new PeekaboopError("not_found", `${explicitPath} is not a file or directory.`);
    }
    const base = path.basename(target);
    if (base === "node_modules" || base === ".git") {
      throw new PeekaboopError(
        "not_found",
        `${explicitPath} is ${base}, which Peekaboop never publishes. Pass the site directory instead.`,
      );
    }
    return owned(root, directoryResult(root, target, "explicit"));
  }

  const project = realProjectRoot(projectDir);

  const buildHits = BUILD_DIRS.filter((dir) => {
    const buildDir = path.join(project, dir);
    const index = path.join(buildDir, "index.html");
    try {
      if (fs.lstatSync(buildDir).isSymbolicLink()) return false;
      const indexStat = fs.lstatSync(index);
      return indexStat.isFile() && !indexStat.isSymbolicLink();
    } catch {
      return false;
    }
  });
  if (buildHits.length > 1) {
    throw choiceError(
      "Several build directories contain index.html.",
      buildHits.map((dir) => ({ path: dir, reason: "contains index.html" })),
    );
  }
  if (buildHits.length === 1) {
    return owned(project, directoryResult(project, path.join(project, buildHits[0]), buildHits[0]));
  }

  const rootIndex = path.join(project, "index.html");
  let rootIndexStat = null;
  try {
    rootIndexStat = fs.lstatSync(rootIndex);
  } catch {
    rootIndexStat = null;
  }
  if (rootIndexStat && rootIndexStat.isFile() && !rootIndexStat.isSymbolicLink()) {
    return owned(project, directoryResult(project, project, "project-root"));
  }

  const htmlFiles = findHtmlFiles(project);
  if (htmlFiles.length === 1) {
    const result = singleFile(project, htmlFiles[0]);
    result.source = "single-html";
    return owned(project, result);
  }
  if (htmlFiles.length > 1) {
    throw choiceError(
      "Several HTML files match, and none of dist/, build/, out/, or an index.html at the project root identified a single site.",
      htmlFiles.map((file) => ({
        path: relPosix(project, file),
        reason: "HTML file",
      })),
    );
  }

  throw new PeekaboopError(
    "not_found",
    [
      "No static site found.",
      "Looked for dist/index.html, build/index.html, out/index.html, ./index.html, and a single HTML file.",
      "Skipped node_modules, .git, and dotfiles other than .well-known.",
      "Call publish again with path set to the file or directory to share.",
      "Do not read the files, do not zip them, and do not upload them yourself.",
    ].join("\n"),
  );
}

export function stateDirectory(projectDir, publishRoot) {
  const project = path.resolve(projectDir);
  const root = path.resolve(publishRoot);
  const relative = path.relative(project, root);
  if (relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative))) {
    return project;
  }
  let current = root;
  while (true) {
    if (
      fs.existsSync(path.join(current, ".git")) ||
      fs.existsSync(path.join(current, "package.json")) ||
      fs.existsSync(path.join(current, "peekaboop.json"))
    ) {
      return current;
    }
    const parent = path.dirname(current);
    if (parent === current) return root;
    current = parent;
  }
}
