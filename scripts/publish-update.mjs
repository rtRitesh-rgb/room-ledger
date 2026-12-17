// Uploads a built APK to Supabase Storage, THEN publishes version.json (so nobody is told about an APK that isn't there yet).
//
//   npm run publish:update -- <path-to.apk> ["release notes"] [--required] [--allow-stale]
//
// Credentials (environment or .env / .env.local; never put the service-role key in a VITE_ variable):
//   SUPABASE_URL (falls back to VITE_RECEIPTS_SUPABASE_URL)   SUPABASE_SERVICE_ROLE_KEY (legacy JWT key, starts with "eyJ")
import { closeSync, existsSync, openSync, readFileSync, readSync, readdirSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const BUCKET = "app-updates";
export const CHUNK_SIZE = 6 * 1024 * 1024; // Supabase resumable uploads require 6 MB chunks
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const b64 = (s) => Buffer.from(s, "utf8").toString("base64");

export function parseEnv(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/.exec(line);
    if (!m || line.trim().startsWith("#")) continue;
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, "$2");
  }
  return out;
}

export function loadCredentials(env = process.env, dir = root) {
  const fromFiles = {};
  for (const f of [".env", ".env.local"]) {
    const p = path.join(dir, f);
    if (existsSync(p)) Object.assign(fromFiles, parseEnv(readFileSync(p, "utf8")));
  }
  const get = (k) => env[k] || fromFiles[k];
  const url = (get("SUPABASE_URL") || get("VITE_RECEIPTS_SUPABASE_URL") || "").replace(/\/$/, "");
  const key = get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!url) throw new Error("Set SUPABASE_URL (or VITE_RECEIPTS_SUPABASE_URL).");
  if (!key) throw new Error("Set SUPABASE_SERVICE_ROLE_KEY (Supabase → Project settings → API).");
  if (!/^eyJ[\w-]+\.[\w-]+\.[\w-]+$/.test(key)) {
    throw new Error(
      "SUPABASE_SERVICE_ROLE_KEY is not a JWT (it should start with \"eyJ\" and have 3 dot-separated parts). " +
        "A key in another format, or a truncated/quoted copy, makes Supabase answer \"Invalid Compact JWS\". " +
        "Use the legacy service_role key from Project settings → API → Legacy API keys.",
    );
  }
  return { url, key };
}

export function newestMtimeMs(dir) {
  let newest = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    newest = Math.max(newest, e.isDirectory() ? newestMtimeMs(p) : statSync(p).mtimeMs);
  }
  return newest;
}

async function failure(res, what) {
  const body = (await res.text().catch(() => "")).slice(0, 300);
  const hint = /compact jws/i.test(body) ? " (the key is not a valid JWT: use the legacy service_role key)" : "";
  return new Error(`${what} failed: HTTP ${res.status} ${body}${hint}`);
}

/** Resumable (TUS) upload in 6 MB chunks; an interrupted chunk is retried from the offset the server reports. */
export async function tusUpload({ endpoint, key, bucket = BUCKET, objectName, filePath, contentType, chunkSize = CHUNK_SIZE, retries = 5, retryDelayMs = 1500, onProgress }) {
  const size = statSync(filePath).size;
  const auth = { authorization: `Bearer ${key}`, apikey: key, "tus-resumable": "1.0.0" };
  const create = await fetch(endpoint, {
    method: "POST",
    headers: {
      ...auth,
      "upload-length": String(size),
      "x-upsert": "true",
      "upload-metadata": [`bucketName ${b64(bucket)}`, `objectName ${b64(objectName)}`, `contentType ${b64(contentType)}`, `cacheControl ${b64("3600")}`].join(","),
    },
  });
  if (create.status !== 201) throw await failure(create, "Starting the upload");
  const location = create.headers.get("location");
  if (!location) throw new Error("Upload server returned no Location header");
  const uploadUrl = new URL(location, endpoint).toString();

  const fd = openSync(filePath, "r");
  try {
    let offset = 0;
    let attempts = 0;
    while (offset < size) {
      const len = Math.min(chunkSize, size - offset);
      const buf = Buffer.alloc(len);
      readSync(fd, buf, 0, len, offset);
      try {
        const res = await fetch(uploadUrl, {
          method: "PATCH",
          headers: { ...auth, "upload-offset": String(offset), "content-type": "application/offset+octet-stream" },
          body: buf,
        });
        if (res.status !== 204) throw await failure(res, "Uploading a chunk");
        offset = Number(res.headers.get("upload-offset") ?? offset + len);
        attempts = 0;
        onProgress?.(offset, size);
      } catch (err) {
        if (++attempts > retries) throw err;
        console.warn(`\n  ${err.message}\n  retrying (${attempts}/${retries})…`);
        await sleep(retryDelayMs);
        try {
          const head = await fetch(uploadUrl, { method: "HEAD", headers: auth });
          if (head.ok) offset = Number(head.headers.get("upload-offset") ?? offset);
        } catch {
          /* still offline: the next attempt will fail and count */
        }
      }
    }
  } finally {
    closeSync(fd);
  }
}

export async function putJson({ url, key, bucket = BUCKET, objectName, json }) {
  const res = await fetch(`${url}/storage/v1/object/${bucket}/${objectName}`, {
    method: "POST",
    headers: { authorization: `Bearer ${key}`, apikey: key, "content-type": "application/json", "x-upsert": "true", "cache-control": "max-age=60" },
    body: JSON.stringify(json, null, 2),
  });
  if (!res.ok) throw await failure(res, "Publishing version.json");
}

export const publicUrl = (url, objectName) => `${url}/storage/v1/object/public/${BUCKET}/${objectName}`;

export function readAppVersion(text) {
  const build = /APP_BUILD\s*=\s*(\d+)/.exec(text)?.[1];
  const version = /APP_VERSION\s*=\s*"([^"]+)"/.exec(text)?.[1];
  if (!build || !version) throw new Error("Could not read APP_BUILD / APP_VERSION from src/lib/appVersion.ts");
  return { build: Number(build), version };
}

async function main() {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const [apk, notes = ""] = args.filter((a) => !a.startsWith("--"));
  if (!apk) throw new Error('Usage: npm run publish:update -- <apk> ["notes"] [--required] [--allow-stale]');
  if (!existsSync(apk)) throw new Error(`APK not found: ${apk}`);

  const syncedDir = path.join(root, "android/app/src/main/assets/public");
  if (existsSync(syncedDir)) {
    if (statSync(apk).mtimeMs < newestMtimeMs(syncedDir) - 1000 && !flags.has("--allow-stale")) {
      throw new Error("This APK is older than the last `cap sync`: rebuild it in Android Studio first (or pass --allow-stale).");
    }
  } else console.warn("Note: no synced frontend found in android/; skipping the freshness check.");

  const { build, version } = readAppVersion(readFileSync(path.join(root, "src/lib/appVersion.ts"), "utf8"));
  const { url, key } = loadCredentials();
  const objectName = `room-ledger-${build}.apk`;
  console.log(`Publishing build ${build} (v${version}), ${(statSync(apk).size / 1048576).toFixed(1)} MB`);

  await tusUpload({
    endpoint: `${url}/storage/v1/upload/resumable`,
    key,
    objectName,
    filePath: apk,
    contentType: "application/vnd.android.package-archive",
    onProgress: (done, total) => process.stdout.write(`\r  uploading ${Math.round((done / total) * 100)}%`),
  });
  console.log("\n  APK uploaded.");

  const info = { build, version, apkUrl: publicUrl(url, objectName), notes, required: flags.has("--required") };
  await putJson({ url, key, objectName: "version.json", json: info });
  console.log("version.json published:\n" + JSON.stringify(info, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`\n${e.message}`);
    process.exit(1);
  });
}
