import test from "node:test";
import assert from "node:assert/strict";
import { applyVersion, readBuild, versionNameFor } from "./release.mjs";

const ts = `export const APP_BUILD = 49;\nexport const APP_VERSION = "1.48";\n`;
const gradle = `defaultConfig {\n  versionCode 49\n  versionName "1.48"\n}`;

test("version name follows build - 1", () => {
  assert.equal(versionNameFor(50), "1.49");
  assert.equal(versionNameFor(1), "1.0");
});

test("reads the current build", () => assert.equal(readBuild(ts), 49));

test("rewrites both files", () => {
  const out = applyVersion(ts, gradle, 50);
  assert.match(out.appVersionText, /APP_BUILD = 50;/);
  assert.match(out.appVersionText, /APP_VERSION = "1.49";/);
  assert.match(out.gradleText, /versionCode 50/);
  assert.match(out.gradleText, /versionName "1.49"/);
});

test("fails loudly when gradle has no version lines", () => {
  assert.throws(() => applyVersion(ts, "android {}", 50));
});
