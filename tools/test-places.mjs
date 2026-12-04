// Runs the sync tests of the places across a network (src-tauri/src/svc/sync/folder/place/
// remote_tests.rs) against real servers: a WebDAV share (`rclone serve webdav`) and an S3 bucket
// (MinIO), each in a container of its own, on ports of this computer only, and the tests ignored
// otherwise (`cargo test --bin glyx places_remote -- --ignored`) with their addresses.
//
//   node tools/test-places.mjs
//
// Needs Docker. The two containers are started by name and taken away by name at the end, with
// any volume of their own (`docker rm -f -v`). Nothing else is touched: no other container, no
// image, and never a prune (other people's containers and volumes live on the same Docker).
// GLYX_KEEP_PLACES=1 leaves the two running, to look at what the tests wrote.

import { spawn, spawnSync } from "node:child_process";
import crypto from "node:crypto";
import net from "node:net";
import path from "node:path";

const ROOT = path.resolve(import.meta.dirname, "..");
// Pinned. MinIO's own images are no longer on Docker Hub or quay.io; Chainguard's build of it is,
// pinned by its digest.
const WEBDAV_IMAGE = "rclone/rclone:1.68.2";
const MINIO_IMAGE = "cgr.dev/chainguard/minio@sha256:cee9a8e35885e93f14b3cb32960e5017aff74e2adfb52ba87c65003b0163886b";
const WEBDAV = "glyx-test-webdav";
const MINIO = "glyx-test-minio";

function docker(...args) {
  const r = spawnSync("docker", args, { encoding: "utf8" });
  if (r.status !== 0) throw new Error(`docker ${args.join(" ")}: ${(r.stderr || r.stdout).trim()}`);
  return r.stdout.trim();
}

/** Takes away a container of ours, by its name; none of that name is as good. */
function removeOurs(name) {
  const r = spawnSync("docker", ["rm", "-f", "-v", name], { encoding: "utf8" });
  if (r.status !== 0 && !/No such container/i.test(r.stderr)) console.error(`docker rm -f -v ${name}: ${r.stderr.trim()}`);
}

/** A port of this computer nobody listens on. */
function freePort() {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.on("error", reject);
    s.listen(0, "127.0.0.1", () => {
      const { port } = s.address();
      s.close(() => resolve(port));
    });
  });
}

/** Waits until `url` answers `ok(status)`, a minute at most. */
async function ready(url, ok) {
  const until = Date.now() + 60_000;
  for (;;) {
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (ok(r.status)) return;
    } catch {}
    if (Date.now() > until) throw new Error(`${url} did not answer in a minute`);
    await new Promise((r) => setTimeout(r, 500));
  }
}

const secret = () => crypto.randomBytes(12).toString("hex");

async function main() {
  const [davPort, s3Port] = [await freePort(), await freePort()];
  const dav = { user: "glyx", pass: secret() };
  const s3 = { access: "glyxtest", secret: secret() };
  // Left by a run that was stopped: ours, by name.
  removeOurs(WEBDAV);
  removeOurs(MINIO);
  let status = 1;
  try {
    console.log(`starting ${WEBDAV} (${WEBDAV_IMAGE}) on 127.0.0.1:${davPort}`);
    docker("run", "-d", "--name", WEBDAV, "-p", `127.0.0.1:${davPort}:8080`, WEBDAV_IMAGE,
      "serve", "webdav", "/data", "--addr", ":8080", "--user", dav.user, "--pass", dav.pass);
    console.log(`starting ${MINIO} (${MINIO_IMAGE}) on 127.0.0.1:${s3Port}`);
    docker("run", "-d", "--name", MINIO, "-p", `127.0.0.1:${s3Port}:9000`,
      "-e", `MINIO_ROOT_USER=${s3.access}`, "-e", `MINIO_ROOT_PASSWORD=${s3.secret}`, MINIO_IMAGE,
      "server", "/tmp/data", "--address", ":9000");
    await ready(`http://127.0.0.1:${davPort}/`, (s) => s === 401 || s === 200);
    await ready(`http://127.0.0.1:${s3Port}/minio/health/live`, (s) => s === 200);

    const env = {
      ...process.env,
      GLYX_TEST_WEBDAV: `http://${dav.user}:${dav.pass}@127.0.0.1:${davPort}/`,
      GLYX_TEST_S3: `http://${s3.access}:${s3.secret}@127.0.0.1:${s3Port}/glyx-test`,
    };
    const args = ["test", "--bin", "glyx", "places_remote", "--", "--ignored", ...process.argv.slice(2)];
    console.log(`cargo ${args.join(" ")}`);
    status = await new Promise((resolve) => {
      const p = spawn("cargo", args, { cwd: path.join(ROOT, "src-tauri"), env, stdio: "inherit" });
      p.on("exit", (code) => resolve(code ?? 1));
      p.on("error", (e) => {
        console.error(e.message);
        resolve(1);
      });
    });
  } catch (e) {
    console.error(e.message);
  } finally {
    if (process.env.GLYX_KEEP_PLACES === "1") {
      console.log(`left running: ${WEBDAV}, ${MINIO} (docker rm -f -v ${WEBDAV} ${MINIO} when done)`);
    } else {
      for (const name of [WEBDAV, MINIO]) {
        if (status !== 0) {
          const logs = spawnSync("docker", ["logs", "--tail", "20", name], { encoding: "utf8" });
          console.error(`--- ${name} ---\n${(logs.stdout + logs.stderr).trim()}`);
        }
        removeOurs(name);
      }
      console.log(`removed ${WEBDAV} and ${MINIO}`);
    }
  }
  process.exit(status);
}

main();
