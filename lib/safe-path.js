import fs from "node:fs";
import path from "node:path";
import { PeekaboopError } from "./errors.js";

const DRIVE_LETTER = /^[A-Za-z]:/;

function outside() {
  return new PeekaboopError(
    "unsafe_path",
    "That path is outside the project. Pass a file or directory inside the project. Nothing was read or uploaded.",
  );
}

function symlinkPath() {
  return new PeekaboopError(
    "unsafe_path",
    "That path contains a symlink. Peekaboop does not follow symlinks. Nothing was read or uploaded.",
  );
}

export function assertNoDriveLetter(input) {
  const normalized = String(input).replace(/\\/g, "/");
  const segments = normalized.split("/");
  if (DRIVE_LETTER.test(normalized) || segments.some((segment) => DRIVE_LETTER.test(segment))) {
    throw new PeekaboopError(
      "unsafe_path",
      "Drive-letter paths are not allowed. Pass a path inside the project. Nothing was read or uploaded.",
    );
  }
}

export function assertNoDotfileSegments(input) {
  const normalized = String(input).replace(/\\/g, "/");
  for (const segment of normalized.split("/")) {
    if (segment === "" || segment === "." || segment === "..") continue;
    if (segment.startsWith(".") && segment !== ".well-known") {
      throw new PeekaboopError(
        "unsafe_path",
        `Refusing ${segment}. Dotfiles are not published, except paths under .well-known/. Nothing was read or uploaded.`,
      );
    }
  }
}

export function realProjectRoot(projectDir) {
  const resolved = path.resolve(projectDir);
  let real;
  try {
    real = fs.realpathSync(resolved);
  } catch {
    throw new PeekaboopError("not_found", "Project directory does not exist.");
  }
  let stat;
  try {
    stat = fs.statSync(real);
  } catch {
    throw new PeekaboopError("not_found", "Project directory does not exist.");
  }
  if (!stat.isDirectory()) {
    throw new PeekaboopError("not_found", "Project directory does not exist.");
  }
  return real;
}

function lstatOrMissing(target, label) {
  try {
    return fs.lstatSync(target);
  } catch {
    throw new PeekaboopError(
      "not_found",
      `Nothing at ${label}. Pass a file or directory inside the project.`,
    );
  }
}

function isInside(parent, candidate) {
  const relative = path.relative(parent, candidate);
  return relative === "" || (!relative.startsWith("..") && !path.isAbsolute(relative));
}

export function resolveInsideProject(projectDir, explicitPath) {
  const unresolvedRoot = path.resolve(projectDir);
  const root = realProjectRoot(projectDir);
  if (explicitPath == null || explicitPath === "") return { root, target: root };
  assertNoDriveLetter(explicitPath);
  assertNoDotfileSegments(explicitPath);
  let absolute = path.resolve(root, explicitPath);
  if (path.isAbsolute(explicitPath)) {
    const unresolvedAbsolute = path.resolve(explicitPath);
    if (isInside(unresolvedRoot, unresolvedAbsolute)) {
      const underUnresolved = path.relative(unresolvedRoot, unresolvedAbsolute);
      absolute = underUnresolved === "" ? root : path.resolve(root, underUnresolved);
    }
  }
  const relative = path.relative(root, absolute);
  if (relative === "") return { root, target: root };
  if (relative.startsWith("..") || path.isAbsolute(relative)) throw outside();
  assertNoDotfileSegments(relative);

  let current = root;
  for (const segment of relative.split(path.sep)) {
    current = path.join(current, segment);
    const stat = lstatOrMissing(current, explicitPath);
    if (stat.isSymbolicLink()) throw symlinkPath();
  }
  let target;
  try {
    target = fs.realpathSync(current);
  } catch {
    throw new PeekaboopError(
      "not_found",
      `Nothing at ${explicitPath}. Pass a file or directory inside the project.`,
    );
  }
  const realRelative = path.relative(root, target);
  if (realRelative.startsWith("..") || path.isAbsolute(realRelative)) throw outside();
  return { root, target };
}
