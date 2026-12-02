import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { ERROR_HELP, formatApiError } from "../lib/errors.js";
import { contract, repoPath } from "./helpers.js";

const readme = fs.readFileSync(repoPath("README.md"), "utf8");
const skill = fs.readFileSync(repoPath("skills", "share-preview", "SKILL.md"), "utf8");

test("the open-until time is not called quiet", () => {
  const publishRow = readme.split("\n").find((line) => line.startsWith("| `publish`"));
  const skillLine = skill.split("\n").find((line) => line.startsWith("Tell the user the URL"));
  for (const line of [publishRow, skillLine]) {
    assert.match(line, /the time the link is open until/);
    assert.match(line, /A link goes quiet only after 72 hours without a keep/);
    assert.doesNotMatch(line, /goes quiet,/);
    assert.doesNotMatch(line, /when the link goes quiet/);
    assert.doesNotMatch(line, /when it goes quiet/);
  }
});

test("72 hours without keep is quiet, and keeping brings the same link back", () => {
  for (const doc of [readme, skill]) {
    assert.match(doc, /After 72 hours without keep, the link goes quiet/);
    assert.match(doc, /Keeping it brings the same link back/);
    assert.doesNotMatch(doc, /paused/);
    assert.doesNotMatch(doc, /when it expires/);
  }
});

test("each keep gives 14 more days, up to 90 days from the first publish", () => {
  const sentence = "Each keep gives 14 more days, up to 90 days from the first publish.";
  assert.equal(skill.includes(sentence), true);
  assert.equal(readme.includes(sentence), true);
  assert.doesNotMatch(skill, /starts the 14 days over/);
});

test("409, 503, and 410 help are the service sentence, printed once", () => {
  const cases = [
    [409, "errors/too_many_kept.json"],
    [503, "errors/unavailable.json"],
    [410, "errors/site_expired.json"],
  ];
  for (const [status, rel] of cases) {
    const fixture = contract(rel);
    const code = fixture.body.error.code;
    const sentence = fixture.body.error.message;
    assert.equal(ERROR_HELP[code], sentence);
    assert.equal(ERROR_HELP[code].includes("delete_site"), false);
    const text = formatApiError(status, code, sentence);
    assert.equal(text, `Peekaboop API ${status} ${code}: ${sentence}`);
    assert.equal(text.includes("Server said"), false);
    assert.equal(text.split(sentence).length - 1, 1);
  }
  const unavailable = contract("errors/unavailable.json");
  assert.equal("appliesTo" in unavailable, false);
  assert.equal("notes" in unavailable, false);
  const skill = fs.readFileSync(repoPath("skills", "share-preview", "SKILL.md"), "utf8");
  assert.match(skill, /Delete one with `delete_site`, then keep another/);
});

test("site_not_found says the name may have been taken down or blocked", () => {
  assert.match(ERROR_HELP.site_not_found, /taken down/);
  assert.match(ERROR_HELP.site_not_found, /blocked/);
});

test("README and the skill document 409 too_many_kept and 503 unavailable", () => {
  for (const doc of [readme, skill]) {
    assert.match(doc, /too_many_kept/);
    assert.match(doc, /unavailable/);
    assert.match(doc, /delete one/i);
    assert.match(doc, /publish without keep/i);
    assert.match(doc, /72 hours/);
  }
  assert.match(readme, /409/);
  assert.match(readme, /503/);
  assert.match(skill, /409/);
  assert.match(skill, /503/);
});

test("PEEKABOOP_TOKEN mentions keep", () => {
  assert.match(readme, /PEEKABOOP_TOKEN`, when set, overrides the token file for republish, keep, rotate, and delete/);
  assert.match(skill, /`PEEKABOOP_TOKEN` overrides the token file for republish, keep, rotate, and delete/);
});

test("an ended delete tells the agent the local record is already gone", () => {
  assert.match(skill, /had already ended/);
  assert.match(skill, /Do not ask the user to delete `peekaboop\.json` a second time/);
  assert.match(readme, /reports that the link had already ended/);
});
