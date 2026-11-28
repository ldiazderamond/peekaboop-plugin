import fs from "node:fs";
import path from "node:path";
import { PeekaboopError } from "./errors.js";

export function projectFile(projectDir) {
  return path.join(projectDir, "peekaboop.json");
}

export function loadProjectSlug(projectDir) {
  const file = projectFile(projectDir);
  if (!fs.existsSync(file)) return { slug: null, file, strippedKeys: [] };
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw new PeekaboopError(
      "project_state",
      `peekaboop.json at ${file} is not valid JSON. It must be an object with only a slug, for example { "slug": "my-demo-7f3k" }.`,
    );
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new PeekaboopError(
      "project_state",
      "peekaboop.json must be a JSON object with a slug string. The token is never stored in the project.",
    );
  }
  const slug = parsed.slug ?? null;
  if (slug != null && typeof slug !== "string") {
    throw new PeekaboopError("project_state", "peekaboop.json slug must be a string.");
  }
  const strippedKeys = Object.keys(parsed).filter((key) => key !== "slug");
  if (typeof slug === "string" && strippedKeys.length > 0) {
    writeSlug(projectDir, slug);
  } else if (slug == null && strippedKeys.length > 0) {
    fs.unlinkSync(file);
  }
  return { slug, file, strippedKeys };
}

export function writeSlug(projectDir, slug) {
  const file = projectFile(projectDir);
  fs.writeFileSync(file, `${JSON.stringify({ slug }, null, 2)}\n`);
}

export function removeProjectFile(projectDir) {
  const file = projectFile(projectDir);
  if (!fs.existsSync(file)) return false;
  fs.unlinkSync(file);
  return true;
}
