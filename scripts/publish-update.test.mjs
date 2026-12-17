import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { loadCredentials, parseEnv, publicUrl, putJson, readAppVersion, tusUpload } from "./publish-update.mjs";

const JWT = "eyJhbGciOiJIUzI1NiJ9.eyJyb2xlIjoic2VydmljZV9yb2xlIn0.c2ln";

test("parseEnv handles quotes and comments", () => {
  assert.deepEqual(parseEnv(`# c\nA="x y"\nB=2\n`), { A: "x y", B: "2" });
});

test("loadCredentials rejects keys that are not JWTs (Invalid Compact JWS)", () => {
  assert.throws(() => loadCredentials({ SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "sb_secret_abc" }, tmpdir()), /not a JWT/);
  const ok = loadCredentials({ VITE_RECEIPTS_SUPABASE_URL: "https://x.supabase.co/", SUPABASE_SERVICE_ROLE_KEY: JWT }, tmpdir());
  assert.equal(ok.url, "https://x.supabase.co");
});

test("readAppVersion + publicUrl", () => {
  assert.deepEqual(readAppVersion(`APP_BUILD = 5;\nAPP_VERSION = "1.4";`), { build: 5, version: "1.4" });
  assert.equal(publicUrl("https://x.co", "a.apk"), "https://x.co/storage/v1/object/public/app-updates/a.apk");
});

function mockTus({ failPatchOnce }) {
  const store = { data: Buffer.alloc(0), length: 0, meta: "", failed: false, auth: "", json: null };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on("data", (c) => chunks.push(c));
    req.on("end", () => {
      const body = Buffer.concat(chunks);
      store.auth = req.headers["authorization"] ?? "";
      if (req.method === "POST" && req.url === "/storage/v1/upload/resumable") {
        store.length = Number(req.headers["upload-length"]);
        store.meta = String(req.headers["upload-metadata"]);
        res.writeHead(201, { location: "/storage/v1/upload/resumable/abc" }).end();
      } else if (req.method === "HEAD") {
        res.writeHead(200, { "upload-offset": String(store.data.length) }).end();
      } else if (req.method === "PATCH") {
        if (failPatchOnce && !store.failed && store.data.length > 0) {
          store.failed = true;
          res.writeHead(500).end("boom");
          return;
        }
        assert.equal(Number(req.headers["upload-offset"]), store.data.length);
        store.data = Buffer.concat([store.data, body]);
        res.writeHead(204, { "upload-offset": String(store.data.length) }).end();
      } else if (req.method === "POST" && req.url === "/storage/v1/object/app-updates/version.json") {
        store.json = JSON.parse(body.toString());
        res.writeHead(200).end("{}");
      } else res.writeHead(404).end();
    });
  });
  return new Promise((resolve) => server.listen(0, () => resolve({ server, store, base: `http://127.0.0.1:${server.address().port}` })));
}

test("TUS upload sends every byte in chunks and resumes after a failed chunk", async () => {
  const { server, store, base } = await mockTus({ failPatchOnce: true });
  const file = path.join(mkdtempSync(path.join(tmpdir(), "up-")), "a.apk");
  const payload = Buffer.from(Array.from({ length: 2500 }, (_, i) => i % 251));
  writeFileSync(file, payload);
  try {
    await tusUpload({ endpoint: `${base}/storage/v1/upload/resumable`, key: JWT, objectName: "room-ledger-2.apk", filePath: file, contentType: "application/vnd.android.package-archive", chunkSize: 1000, retryDelayMs: 1 });
    assert.ok(store.failed, "the failure path ran");
    assert.deepEqual(store.data, payload);
    assert.equal(store.auth, `Bearer ${JWT}`);
    assert.match(Buffer.from(store.meta.split(",")[1].split(" ")[1], "base64").toString(), /room-ledger-2\.apk/);
    await putJson({ url: base, key: JWT, objectName: "version.json", json: { build: 2 } });
    assert.deepEqual(store.json, { build: 2 });
  } finally {
    server.close();
  }
});

test("a rejected token surfaces a helpful hint", async () => {
  const server = http.createServer((_, res) => res.writeHead(400).end('{"message":"Invalid Compact JWS"}'));
  await new Promise((r) => server.listen(0, r));
  const file = path.join(mkdtempSync(path.join(tmpdir(), "up-")), "a.apk");
  writeFileSync(file, "x");
  try {
    await assert.rejects(tusUpload({ endpoint: `http://127.0.0.1:${server.address().port}/u`, key: JWT, objectName: "a", filePath: file, contentType: "x" }), /legacy service_role/);
  } finally {
    server.close();
  }
});
