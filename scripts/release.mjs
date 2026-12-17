// Prepares a new APK release:  npm run release   (or: node scripts/release.mjs [--dry-run] [--skip-bump])
//   1. APP_BUILD +1 and APP_VERSION = 1.<build-1> in src/lib/appVersion.ts
//   2. the same numbers in android/app/build.gradle (versionCode / versionName)
//   3. npm run build, then npx cap sync android
// It does NOT compile the APK: build that in Android Studio (or gradlew), then run `npm run publish:update`.
import { readFileSync, writeFileSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const VERSION_FILE = path.join(root, "src/lib/appVersion.ts");
const GRADLE_FILE = path.join(root, "android/app/build.gradle");

export const versionNameFor = (build) => `1.${build - 1}`;

export function readBuild(appVersionText) {
  const m = /APP_BUILD\s*=\s*(\d+)/.exec(appVersionText);
  if (!m) throw new Error("APP_BUILD not found in src/lib/appVersion.ts");
  return Number(m[1]);
}

export function applyVersion(appVersionText, gradleText, build) {
  const version = versionNameFor(build);
  if (!/versionCode\s+\d+/.test(gradleText) || !/versionName\s+["'][^"']*["']/.test(gradleText)) {
    throw new Error("versionCode / versionName not found in android/app/build.gradle");
  }
  return {
    appVersionText: appVersionText
      .replace(/APP_BUILD\s*=\s*\d+/, `APP_BUILD = ${build}`)
      .replace(/APP_VERSION\s*=\s*"[^"]*"/, `APP_VERSION = "${version}"`),
    gradleText: gradleText
      .replace(/versionCode\s+\d+/, `versionCode ${build}`)
      .replace(/versionName\s+["'][^"']*["']/, `versionName "${version}"`),
  };
}

function run(cmd, args) {
  console.log(`\n> ${cmd} ${args.join(" ")}`);
  const r = spawnSync(cmd, args, { cwd: root, stdio: "inherit", shell: true });
  if (r.status !== 0) throw new Error(`${cmd} ${args.join(" ")} failed`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dry = process.argv.includes("--dry-run");
  const skipBump = process.argv.includes("--skip-bump");
  const current = readBuild(readFileSync(VERSION_FILE, "utf8"));
  const build = skipBump ? current : current + 1;
  const next = applyVersion(readFileSync(VERSION_FILE, "utf8"), readFileSync(GRADLE_FILE, "utf8"), build);
  console.log(`Build ${current} → ${build}, version ${versionNameFor(build)}`);
  if (dry) {
    console.log("--dry-run: nothing written.");
  } else {
    writeFileSync(VERSION_FILE, next.appVersionText);
    writeFileSync(GRADLE_FILE, next.gradleText);
    try {
      run("npm", ["run", "build"]);
      run("npx", ["cap", "sync", "android"]);
    } catch (e) {
      console.error(`\n${e.message}. Versions were already bumped; fix the error and run with --skip-bump.`);
      process.exit(1);
    }
    console.log("\nDone. Now build the APK (Android Studio or android\\gradlew.bat app:assembleDebug), then:");
    console.log('  npm run publish:update -- "android/app/build/outputs/apk/debug/app-debug.apk" "What\'s new"');
  }
}
