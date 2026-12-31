var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
import { randomBytes, timingSafeEqual, createHmac, createHash, randomUUID } from "node:crypto";
import { constants, mkdirSync, lstatSync, chmodSync, openSync, writeFileSync, fchmodSync, fsyncSync, closeSync, renameSync, linkSync, unlinkSync, readFileSync, statSync, readdirSync } from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import os from "node:os";
import require$$0$1 from "process";
import require$$0$2 from "buffer";
import { createRequire } from "module";
const VERSION = "v1";
const KEY_BYTES = 32;
const KEY_ID_CHARS = 16;
const DEFAULT_TTL_MS = 24 * 60 * 60 * 1e3;
const MAX_TTL_MS = 30 * 24 * 60 * 60 * 1e3;
const CLOCK_SKEW_MS = 5e3;
const NO_FOLLOW = process.platform === "win32" ? 0 : constants.O_NOFOLLOW;
let cache;
function capabilityTtlMs() {
  const raw = process.env.RCP_CAPABILITY_TTL_MS;
  if (raw === void 0 || raw === "") return DEFAULT_TTL_MS;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return DEFAULT_TTL_MS;
  return Math.min(Math.floor(value), MAX_TTL_MS);
}
function capabilityStoreDir() {
  const raw = process.env.RCP_STORE_DIR === void 0 ? path.join(os.homedir(), ".dsh", "rivulet-canvas") : process.env.RCP_STORE_DIR;
  if (!raw.trim() || raw.includes("\0")) throw new Error("Invalid capability store directory");
  if (process.platform === "win32" && raw.startsWith("\\\\")) throw new Error("Invalid capability store directory");
  const dir = path.resolve(raw);
  if (dir === path.parse(dir).root) throw new Error("Invalid capability store directory");
  return dir;
}
function clearKeyCache() {
  cache = void 0;
}
function applyAcl(target) {
  if (process.platform !== "win32") return { ok: true, detail: "posix-mode-0600" };
  const user = process.env.USERNAME || os.userInfo().username;
  try {
    execFileSync(
      "icacls",
      [target, "/inheritance:r", "/grant:r", `${user}:F`, "SYSTEM:F"],
      { stdio: ["ignore", "pipe", "pipe"], timeout: 15e3 }
    );
    return { ok: true, detail: `icacls restricted to ${user} and SYSTEM (inheritance removed)` };
  } catch (e) {
    return { ok: false, detail: `icacls failed: ${e.message}` };
  }
}
const aclApplied = /* @__PURE__ */ new Set();
function applyAclOnce(target) {
  if (aclApplied.has(target)) return { ok: true, detail: "acl-verified" };
  const result = applyAcl(target);
  if (result.ok) aclApplied.add(target);
  return result;
}
function refuseSymlink(target) {
  const st = lstatSync(target, { throwIfNoEntry: false });
  if (st == null ? void 0 : st.isSymbolicLink()) throw new Error("Refusing symlink in capability store path");
  return st;
}
function ensureStoreDir(dir = capabilityStoreDir()) {
  const parsed = path.parse(dir);
  let current2 = parsed.root;
  for (const part of dir.slice(parsed.root.length).split(path.sep).filter(Boolean)) {
    current2 = path.join(current2, part);
    refuseSymlink(current2);
  }
  mkdirSync(dir, { recursive: true, mode: 448 });
  const st = lstatSync(dir);
  if (!st.isDirectory() || st.isSymbolicLink()) throw new Error("Invalid capability store directory");
  if (process.platform !== "win32") chmodSync(dir, 448);
  else applyAclOnce(dir);
}
function keyIdOf(key) {
  return createHash("sha256").update(key).digest("base64url").slice(0, KEY_ID_CHARS);
}
function writeKeyFile(dir, key, replace) {
  const file = path.join(dir, ".canvas-capability-key");
  const tmp = path.join(dir, `.canvas-capability-key.${randomBytes(8).toString("hex")}.tmp`);
  const fd = openSync(tmp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | NO_FOLLOW, 384);
  try {
    writeFileSync(fd, key);
    if (process.platform !== "win32") fchmodSync(fd, 384);
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
  if (process.platform !== "win32") chmodSync(tmp, 384);
  else applyAcl(tmp);
  try {
    if (replace) ;
    else linkSync(tmp, file);
  } catch (e) {
    const code2 = e.code;
    if (code2 === "EEXIST") return;
    if (code2 === "EPERM" || code2 === "ENOSYS" || code2 === "ENOTSUP") {
      const direct = openSync(file, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 384);
      try {
        writeFileSync(direct, key);
        if (process.platform !== "win32") fchmodSync(direct, 384);
        fsyncSync(direct);
      } finally {
        closeSync(direct);
      }
      if (process.platform !== "win32") chmodSync(file, 384);
      else applyAcl(file);
      return;
    }
    throw e;
  } finally {
    try {
      unlinkSync(tmp);
    } catch {
    }
  }
}
function readKey(dir, file) {
  const st = lstatSync(file);
  if (st.isSymbolicLink() || !st.isFile()) throw new Error("Invalid canvas capability key file");
  if (process.platform !== "win32" && (st.mode & 63) !== 0) chmodSync(file, 384);
  const key = readFileSync(file);
  if (key.length !== KEY_BYTES) throw new Error("Invalid canvas capability key");
  return { key, keyId: keyIdOf(key) };
}
function loadKey() {
  const dir = capabilityStoreDir();
  ensureStoreDir(dir);
  const file = path.join(dir, ".canvas-capability-key");
  const st = refuseSymlink(file);
  if (!st) {
    writeKeyFile(dir, randomBytes(KEY_BYTES), false);
    applyAclOnce(file);
  }
  const current2 = lstatSync(file);
  if (current2.isSymbolicLink() || !current2.isFile()) throw new Error("Invalid canvas capability key file");
  if (cache && cache.dir === dir && cache.dev === current2.dev && cache.ino === current2.ino && cache.mtimeMs === current2.mtimeMs && cache.size === current2.size) return { dir, record: cache.record };
  const record2 = readKey(dir, file);
  cache = { dir, record: record2, dev: current2.dev, ino: current2.ino, mtimeMs: current2.mtimeMs, size: current2.size };
  return { dir, record: record2 };
}
function macFor(key, keyId, session, id2, issuedAt, expiresAt) {
  return createHmac("sha256", key).update(JSON.stringify([VERSION, keyId, session, id2, issuedAt, expiresAt])).digest("base64url");
}
function safeEqual(left, right) {
  return left.length === right.length && timingSafeEqual(left, right);
}
function canvasCapability(session, id2, now = Date.now()) {
  const { record: record2 } = loadKey();
  const issuedAt = Math.floor(now);
  const expiresAt = issuedAt + capabilityTtlMs();
  const mac = macFor(record2.key, record2.keyId, session, id2, issuedAt, expiresAt);
  return `${VERSION}.${record2.keyId}.${Buffer.from(JSON.stringify([issuedAt, expiresAt, mac])).toString("base64url")}`;
}
function validCanvasCapability(session, id2, supplied, now = Date.now()) {
  if (typeof supplied !== "string" || typeof session !== "string" || typeof id2 !== "string") return false;
  const parts = supplied.split(".");
  if (parts.length !== 3 || parts[0] !== VERSION) return false;
  const [, keyId, encoded] = parts;
  if (!new RegExp(`^[A-Za-z0-9_-]{${KEY_ID_CHARS}}$`).test(keyId) || !/^[A-Za-z0-9_-]+$/.test(encoded)) return false;
  const decoded = Buffer.from(encoded, "base64url");
  if (decoded.toString("base64url") !== encoded) return false;
  let payload;
  try {
    payload = JSON.parse(decoded.toString("utf8"));
  } catch {
    return false;
  }
  if (!Array.isArray(payload) || payload.length !== 3) return false;
  const [issuedAt, expiresAt, mac] = payload;
  if (!Number.isSafeInteger(issuedAt) || !Number.isSafeInteger(expiresAt) || typeof mac !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(mac)) return false;
  if (expiresAt <= issuedAt || issuedAt > now + CLOCK_SKEW_MS || expiresAt <= now) return false;
  let loaded = loadKey();
  if (!safeEqual(Buffer.from(loaded.record.keyId), Buffer.from(keyId))) {
    clearKeyCache();
    loaded = loadKey();
  }
  if (!safeEqual(Buffer.from(loaded.record.keyId), Buffer.from(keyId))) return false;
  return safeEqual(Buffer.from(mac), Buffer.from(macFor(loaded.record.key, keyId, session, id2, issuedAt, expiresAt)));
}
const DEFAULT_GRANT_TTL_MS = 24 * 60 * 60 * 1e3;
const DEFAULT_MAX_SESSIONS = 512;
const DEFAULT_MAX_DOCS_PER_SESSION = 256;
const DEFAULT_MAX_TOTAL_GRANTS = 4096;
const DEFAULT_SWEEP_INTERVAL_MS = 5 * 60 * 1e3;
const DEFAULT_REVOKE_GRACE_MS = 30 * 1e3;
const metas = /* @__PURE__ */ new WeakMap();
function numberEnv(name2, fallback, max) {
  const raw = process.env[name2];
  if (raw === void 0 || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.min(Math.floor(value), max);
}
function grantTtlMs() {
  return numberEnv("RCP_GRANT_TTL_MS", DEFAULT_GRANT_TTL_MS, 30 * 24 * 60 * 60 * 1e3);
}
function grantSweepIntervalMs() {
  return numberEnv("RCP_GRANT_SWEEP_INTERVAL_MS", DEFAULT_SWEEP_INTERVAL_MS, 60 * 60 * 1e3);
}
function grantRevokeGraceMs() {
  return numberEnv("RCP_GRANT_REVOKE_GRACE_MS", DEFAULT_REVOKE_GRACE_MS, 10 * 60 * 1e3);
}
function metaOf(grants) {
  let map2 = metas.get(grants);
  if (!map2) {
    map2 = /* @__PURE__ */ new Map();
    metas.set(grants, map2);
  }
  return map2;
}
function ensureMeta(all, grants, session, now) {
  let meta = all.get(session);
  if (!meta) {
    meta = { lastUsed: now, inFlight: 0, docs: /* @__PURE__ */ new Map() };
    all.set(session, meta);
  }
  for (const id2 of grants.get(session) ?? []) {
    if (!meta.docs.has(id2)) meta.docs.set(id2, { lastUsed: meta.lastUsed, inFlight: 0 });
  }
  return meta;
}
function touchGrant(grants, session, id2, now = Date.now()) {
  var _a2;
  const all = metaOf(grants);
  const meta = ensureMeta(all, grants, session, now);
  meta.lastUsed = now;
  if (id2) meta.docs.set(id2, { lastUsed: now, inFlight: ((_a2 = meta.docs.get(id2)) == null ? void 0 : _a2.inFlight) ?? 0 });
}
function beginGrantUse(grants, session, id2, now = Date.now()) {
  if (!grants.has(session)) grants.set(session, /* @__PURE__ */ new Set());
  const all = metaOf(grants);
  const meta = ensureMeta(all, grants, session, now);
  meta.lastUsed = now;
  meta.inFlight++;
  if (id2) {
    const doc = meta.docs.get(id2) ?? { lastUsed: now, inFlight: 0 };
    doc.lastUsed = now;
    doc.inFlight++;
    meta.docs.set(id2, doc);
  }
}
function endGrantUse(grants, session, id2, now = Date.now()) {
  const meta = metaOf(grants).get(session);
  if (!meta) return;
  meta.inFlight = Math.max(0, meta.inFlight - 1);
  meta.lastUsed = now;
  if (id2) {
    const doc = meta.docs.get(id2);
    if (doc) {
      doc.inFlight = Math.max(0, doc.inFlight - 1);
      doc.lastUsed = now;
    }
  }
}
function isGrantRevoked(grants, session) {
  var _a2;
  return ((_a2 = metaOf(grants).get(session)) == null ? void 0 : _a2.revokedAt) !== void 0;
}
function markSessionRevoked(grants, session, now = Date.now(), graceMs = grantRevokeGraceMs()) {
  const all = metaOf(grants);
  const meta = ensureMeta(all, grants, session, now);
  meta.revokedAt = now;
  meta.graceMs = graceMs;
  sweepGrants(grants, now);
}
function sweepGrants(grants, now = Date.now()) {
  var _a2, _b2, _c, _d, _e, _f;
  const all = metaOf(grants);
  const ttl = grantTtlMs();
  let removed = 0;
  for (const [session, ids] of grants) {
    const meta = ensureMeta(all, grants, session, now);
    for (const key of [...meta.docs.keys()]) if (!ids.has(key)) meta.docs.delete(key);
    if (meta.revokedAt !== void 0 && now >= meta.revokedAt + (meta.graceMs ?? 0) && meta.inFlight === 0) {
      removed += ids.size;
      grants.delete(session);
      all.delete(session);
      continue;
    }
    for (const [id2, doc] of meta.docs) {
      if (doc.inFlight === 0 && now - doc.lastUsed > ttl) {
        meta.docs.delete(id2);
        ids.delete(id2);
        removed++;
      }
    }
    const maxDocs = DEFAULT_MAX_DOCS_PER_SESSION;
    if (meta.docs.size > maxDocs) {
      const candidates = [...meta.docs].filter(([, doc]) => doc.inFlight === 0).sort((a, b) => a[1].lastUsed - b[1].lastUsed);
      for (const [id2] of candidates) {
        if (meta.docs.size <= maxDocs) break;
        meta.docs.delete(id2);
        ids.delete(id2);
        removed++;
      }
    }
    if (!ids.size && meta.inFlight === 0) {
      grants.delete(session);
      all.delete(session);
    }
  }
  const maxSessions = DEFAULT_MAX_SESSIONS;
  if (grants.size > maxSessions) {
    const candidates = [...grants.keys()].filter((s) => {
      var _a3;
      return (((_a3 = all.get(s)) == null ? void 0 : _a3.inFlight) ?? 0) === 0;
    }).sort((a, b) => {
      var _a3, _b3;
      return (((_a3 = all.get(a)) == null ? void 0 : _a3.lastUsed) ?? 0) - (((_b3 = all.get(b)) == null ? void 0 : _b3.lastUsed) ?? 0);
    });
    for (const session of candidates) {
      if (grants.size <= maxSessions) break;
      removed += ((_a2 = grants.get(session)) == null ? void 0 : _a2.size) ?? 0;
      grants.delete(session);
      all.delete(session);
    }
  }
  let total = 0;
  for (const ids of grants.values()) total += ids.size;
  if (total > DEFAULT_MAX_TOTAL_GRANTS) {
    const entries2 = [];
    for (const [session, ids] of grants) {
      const meta = all.get(session);
      for (const id2 of ids) {
        if ((((_b2 = meta == null ? void 0 : meta.docs.get(id2)) == null ? void 0 : _b2.inFlight) ?? 0) === 0 && ((meta == null ? void 0 : meta.inFlight) ?? 0) === 0) {
          entries2.push([session, id2, ((_c = meta == null ? void 0 : meta.docs.get(id2)) == null ? void 0 : _c.lastUsed) ?? (meta == null ? void 0 : meta.lastUsed) ?? 0]);
        }
      }
    }
    entries2.sort((a, b) => a[2] - b[2]);
    for (const [session, id2] of entries2) {
      if (total <= DEFAULT_MAX_TOTAL_GRANTS) break;
      (_d = grants.get(session)) == null ? void 0 : _d.delete(id2);
      (_e = all.get(session)) == null ? void 0 : _e.docs.delete(id2);
      if (!((_f = grants.get(session)) == null ? void 0 : _f.size)) {
        grants.delete(session);
        all.delete(session);
      }
      total--;
      removed++;
    }
  }
  return removed;
}
function persistDocument(engine, id2) {
  const doc = engine.readSync(id2);
  if (!doc) return;
  const dir = capabilityStoreDir();
  ensureStoreDir(dir);
  const file = path.join(dir, id2.replace(/[^A-Za-z0-9_-]/g, "_") + ".json");
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(tmp, JSON.stringify(doc, null, 2), { flag: "wx", mode: 384 });
    if (process.platform !== "win32") chmodSync(tmp, 384);
    else applyAcl(tmp);
    renameSync(tmp, file);
  } finally {
    try {
      unlinkSync(tmp);
    } catch {
    }
  }
}
const grantFile = () => path.join(capabilityStoreDir(), "session-grants.json");
function loadGrants() {
  const file = grantFile();
  let raw;
  try {
    raw = JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return /* @__PURE__ */ new Map();
  }
  const now = Date.now();
  let baseline = now;
  try {
    baseline = Math.min(Math.max(statSync(file).mtimeMs, 0), now);
  } catch {
  }
  const entries2 = Array.isArray(raw) ? raw.filter((entry) => Array.isArray(entry) && typeof entry[0] === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(entry[0]) && Array.isArray(entry[1])).map(([key, ids]) => [key, new Set(ids.filter((id2) => typeof id2 === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(id2)))]) : [];
  const grants = new Map(entries2);
  const all = metaOf(grants);
  for (const session of grants.keys()) {
    const meta = ensureMeta(all, grants, session, baseline);
    meta.lastUsed = baseline;
    for (const doc of meta.docs.values()) doc.lastUsed = baseline;
  }
  sweepGrants(grants, now);
  return grants;
}
function saveGrants(grants) {
  const file = grantFile();
  const dir = path.dirname(file);
  ensureStoreDir(dir);
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(tmp, JSON.stringify([...grants].map(([key, ids]) => [key, [...ids]])), { flag: "wx", mode: 384 });
    if (process.platform !== "win32") chmodSync(tmp, 384);
    else applyAcl(tmp);
    renameSync(tmp, file);
  } finally {
    try {
      unlinkSync(tmp);
    } catch {
    }
  }
}
const ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const SCHEMA_VERSION = "0.1.0";
const MAX_DOCUMENT_BYTES = 5 * 1024 * 1024;
const MAX_ASSET_PACK_BYTES = 100 * 1024 * 1024;
const MAX_NODES = 1e4;
const DANGEROUS_KEYS = /* @__PURE__ */ new Set(["__proto__", "constructor", "prototype"]);
function isJsonValue(value) {
  if (value === null || typeof value === "boolean" || typeof value === "string") return true;
  if (typeof value === "number") return Number.isFinite(value);
  if (Array.isArray(value)) return value.every(isJsonValue);
  if (typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) return false;
    return Object.entries(value).every(([k, v]) => !DANGEROUS_KEYS.has(k) && isJsonValue(v));
  }
  return false;
}
function isPatchOperation(value) {
  if (!value || typeof value !== "object") return false;
  const o = value;
  if (typeof o.path !== "string") return false;
  if (o.op === "remove") return Object.keys(o).every((k) => k === "op" || k === "path");
  if (o.op === "add" || o.op === "replace" || o.op === "test") {
    return "value" in o && isJsonValue(o.value) && Object.keys(o).every((k) => k === "op" || k === "path" || k === "value");
  }
  return false;
}
const idPattern = "^[A-Za-z0-9_-]{1,128}$";
const mapOf = (ref2) => ({
  type: "object",
  patternProperties: { [idPattern]: ref2 },
  additionalProperties: false
});
const jsonObject = { type: "object" };
const rcpDocumentSchema = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://rivulet.local/rcp/0.1.0/schema.json",
  title: "Rivulet Canvas Protocol Document 0.1.0",
  type: "object",
  additionalProperties: false,
  required: ["schemaVersion", "id", "title", "revision", "nodes", "edges", "variables", "computations", "annotations", "assets", "sources", "theme", "metadata"],
  properties: {
    schemaVersion: { const: "0.1.0" },
    id: { type: "string", pattern: idPattern },
    title: { type: "string", maxLength: 512 },
    revision: { type: "integer", minimum: 0 },
    nodes: mapOf({ $ref: "#/$defs/node" }),
    edges: mapOf({ $ref: "#/$defs/edge" }),
    variables: {
      type: "object",
      patternProperties: { [idPattern]: { $ref: "#/$defs/variable" } },
      additionalProperties: false
    },
    computations: mapOf({ $ref: "#/$defs/computation" }),
    annotations: mapOf({ $ref: "#/$defs/annotation" }),
    assets: mapOf({ $ref: "#/$defs/asset" }),
    sources: mapOf({ $ref: "#/$defs/source" }),
    theme: { $ref: "#/$defs/theme" },
    metadata: {
      type: "object",
      additionalProperties: false,
      required: ["createdAt", "updatedAt"],
      properties: {
        createdAt: { type: "string", format: "date-time" },
        updatedAt: { type: "string", format: "date-time" },
        description: { type: "string", maxLength: 4e3 }
      }
    }
  },
  $defs: {
    transform: {
      type: "object",
      additionalProperties: false,
      required: ["x", "y", "width", "height", "rotation"],
      properties: {
        x: { type: "number" },
        y: { type: "number" },
        width: { type: "number", exclusiveMinimum: 0 },
        height: { type: "number", exclusiveMinimum: 0 },
        rotation: { type: "number" }
      }
    },
    node: {
      type: "object",
      additionalProperties: false,
      required: ["id", "type", "componentVersion", "parentId", "transform", "z", "locked", "hidden", "props", "style", "bindings", "sourceIds"],
      properties: {
        id: { type: "string", pattern: idPattern },
        type: { type: "string", minLength: 1, maxLength: 128 },
        componentVersion: { type: "integer", minimum: 1 },
        parentId: { type: ["string", "null"], pattern: idPattern },
        transform: { $ref: "#/$defs/transform" },
        z: { type: "number" },
        locked: { type: "boolean" },
        hidden: { type: "boolean" },
        props: jsonObject,
        style: jsonObject,
        bindings: { type: "object", additionalProperties: { type: "string", pattern: "^[A-Za-z0-9_]+(\\.[A-Za-z0-9_]+)*$" } },
        sourceIds: { type: "array", maxItems: 1e3, items: { type: "string", pattern: idPattern } }
      }
    },
    edge: {
      type: "object",
      additionalProperties: false,
      required: ["id", "source", "target", "kind", "props"],
      properties: {
        id: { type: "string", pattern: idPattern },
        source: { $ref: "#/$defs/endpoint" },
        target: { $ref: "#/$defs/endpoint" },
        kind: { enum: ["visual", "data"] },
        props: jsonObject
      }
    },
    endpoint: {
      type: "object",
      additionalProperties: false,
      required: ["nodeId", "portId"],
      properties: {
        nodeId: { type: "string", pattern: idPattern },
        portId: { type: "string", pattern: idPattern }
      }
    },
    variable: {
      type: "object",
      additionalProperties: false,
      required: ["type", "value"],
      properties: {
        type: { enum: ["number", "boolean", "string", "vector2", "array"] },
        value: {},
        min: { type: "number" },
        max: { type: "number" },
        step: { type: "number", exclusiveMinimum: 0 }
      }
    },
    computation: {
      type: "object",
      additionalProperties: false,
      required: ["id", "op", "inputs", "outputs"],
      properties: {
        id: { type: "string", pattern: idPattern },
        op: { type: "string", minLength: 1, maxLength: 128 },
        inputs: jsonObject,
        outputs: { type: "array", minItems: 1, maxItems: 64, uniqueItems: true, items: { type: "string", pattern: idPattern } }
      }
    },
    annotation: {
      type: "object",
      additionalProperties: false,
      required: ["id", "targetId", "text", "authorId", "resolved", "anchor", "createdAt"],
      properties: {
        id: { type: "string", pattern: idPattern },
        targetId: { type: ["string", "null"], pattern: idPattern },
        originalTargetId: { type: "string", pattern: idPattern },
        text: { type: "string", maxLength: 1e4 },
        authorId: { type: "string", minLength: 1, maxLength: 128 },
        resolved: { type: "boolean" },
        anchor: {
          type: "object",
          additionalProperties: false,
          required: ["x", "y"],
          properties: { x: { type: "number" }, y: { type: "number" } }
        },
        createdAt: { type: "string", format: "date-time" }
      }
    },
    asset: {
      type: "object",
      additionalProperties: false,
      required: ["id", "mime", "sha256", "size", "ref"],
      properties: {
        id: { type: "string", pattern: idPattern },
        mime: { type: "string", pattern: "^[a-z0-9!#$&^_.+-]+/[a-z0-9!#$&^_.+-]+$" },
        sha256: { type: "string", pattern: "^[a-f0-9]{64}$" },
        size: { type: "integer", minimum: 0 },
        ref: { type: "string", maxLength: 1024, pattern: "^(assets/[a-f0-9]{64}|embedded:)" }
      }
    },
    source: {
      type: "object",
      additionalProperties: false,
      required: ["id", "title"],
      properties: {
        id: { type: "string", pattern: idPattern },
        title: { type: "string", maxLength: 512 },
        uri: { type: "string", maxLength: 2048 },
        retrievedAt: { type: "string" },
        notes: { type: "string", maxLength: 4e3 }
      }
    },
    theme: {
      type: "object",
      additionalProperties: false,
      required: ["preset", "overrides"],
      properties: {
        preset: { enum: ["mist", "paper", "midnight", "blueprint"] },
        overrides: jsonObject
      }
    }
  }
};
var commonjsGlobal = typeof globalThis !== "undefined" ? globalThis : typeof window !== "undefined" ? window : typeof global !== "undefined" ? global : typeof self !== "undefined" ? self : {};
function getDefaultExportFromCjs(x) {
  return x && x.__esModule && Object.prototype.hasOwnProperty.call(x, "default") ? x["default"] : x;
}
var _2020 = { exports: {} };
var core$1 = {};
var validate$1 = {};
var boolSchema = {};
var errors$2 = {};
var codegen = {};
var code$1 = {};
var hasRequiredCode$1;
function requireCode$1() {
  if (hasRequiredCode$1) return code$1;
  hasRequiredCode$1 = 1;
  (function(exports) {
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.regexpCode = exports.getEsmExportName = exports.getProperty = exports.safeStringify = exports.stringify = exports.strConcat = exports.addCodeArg = exports.str = exports._ = exports.nil = exports._Code = exports.Name = exports.IDENTIFIER = exports._CodeOrName = void 0;
    class _CodeOrName {
    }
    exports._CodeOrName = _CodeOrName;
    exports.IDENTIFIER = /^[a-z$_][a-z$_0-9]*$/i;
    class Name extends _CodeOrName {
      constructor(s) {
        super();
        if (!exports.IDENTIFIER.test(s))
          throw new Error("CodeGen: name must be a valid identifier");
        this.str = s;
      }
      toString() {
        return this.str;
      }
      emptyStr() {
        return false;
      }
      get names() {
        return { [this.str]: 1 };
      }
    }
    exports.Name = Name;
    class _Code extends _CodeOrName {
      constructor(code2) {
        super();
        this._items = typeof code2 === "string" ? [code2] : code2;
      }
      toString() {
        return this.str;
      }
      emptyStr() {
        if (this._items.length > 1)
          return false;
        const item = this._items[0];
        return item === "" || item === '""';
      }
      get str() {
        var _a2;
        return (_a2 = this._str) !== null && _a2 !== void 0 ? _a2 : this._str = this._items.reduce((s, c) => `${s}${c}`, "");
      }
      get names() {
        var _a2;
        return (_a2 = this._names) !== null && _a2 !== void 0 ? _a2 : this._names = this._items.reduce((names2, c) => {
          if (c instanceof Name)
            names2[c.str] = (names2[c.str] || 0) + 1;
          return names2;
        }, {});
      }
    }
    exports._Code = _Code;
    exports.nil = new _Code("");
    function _(strs, ...args) {
      const code2 = [strs[0]];
      let i = 0;
      while (i < args.length) {
        addCodeArg(code2, args[i]);
        code2.push(strs[++i]);
      }
      return new _Code(code2);
    }
    exports._ = _;
    const plus = new _Code("+");
    function str2(strs, ...args) {
      const expr = [safeStringify(strs[0])];
      let i = 0;
      while (i < args.length) {
        expr.push(plus);
        addCodeArg(expr, args[i]);
        expr.push(plus, safeStringify(strs[++i]));
      }
      optimize(expr);
      return new _Code(expr);
    }
    exports.str = str2;
    function addCodeArg(code2, arg) {
      if (arg instanceof _Code)
        code2.push(...arg._items);
      else if (arg instanceof Name)
        code2.push(arg);
      else
        code2.push(interpolate(arg));
    }
    exports.addCodeArg = addCodeArg;
    function optimize(expr) {
      let i = 1;
      while (i < expr.length - 1) {
        if (expr[i] === plus) {
          const res = mergeExprItems(expr[i - 1], expr[i + 1]);
          if (res !== void 0) {
            expr.splice(i - 1, 3, res);
            continue;
          }
          expr[i++] = "+";
        }
        i++;
      }
    }
    function mergeExprItems(a, b) {
      if (b === '""')
        return a;
      if (a === '""')
        return b;
      if (typeof a == "string") {
        if (b instanceof Name || a[a.length - 1] !== '"')
          return;
        if (typeof b != "string")
          return `${a.slice(0, -1)}${b}"`;
        if (b[0] === '"')
          return a.slice(0, -1) + b.slice(1);
        return;
      }
      if (typeof b == "string" && b[0] === '"' && !(a instanceof Name))
        return `"${a}${b.slice(1)}`;
      return;
    }
    function strConcat(c1, c2) {
      return c2.emptyStr() ? c1 : c1.emptyStr() ? c2 : str2`${c1}${c2}`;
    }
    exports.strConcat = strConcat;
    function interpolate(x) {
      return typeof x == "number" || typeof x == "boolean" || x === null ? x : safeStringify(Array.isArray(x) ? x.join(",") : x);
    }
    function stringify2(x) {
      return new _Code(safeStringify(x));
    }
    exports.stringify = stringify2;
    function safeStringify(x) {
      return JSON.stringify(x).replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
    }
    exports.safeStringify = safeStringify;
    function getProperty(key) {
      return typeof key == "string" && exports.IDENTIFIER.test(key) ? new _Code(`.${key}`) : _`[${key}]`;
    }
    exports.getProperty = getProperty;
    function getEsmExportName(key) {
      if (typeof key == "string" && exports.IDENTIFIER.test(key)) {
        return new _Code(`${key}`);
      }
      throw new Error(`CodeGen: invalid export name: ${key}, use explicit $id name mapping`);
    }
    exports.getEsmExportName = getEsmExportName;
    function regexpCode(rx) {
      return new _Code(rx.toString());
    }
    exports.regexpCode = regexpCode;
  })(code$1);
  return code$1;
}
var scope = {};
var hasRequiredScope;
function requireScope() {
  if (hasRequiredScope) return scope;
  hasRequiredScope = 1;
  (function(exports) {
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.ValueScope = exports.ValueScopeName = exports.Scope = exports.varKinds = exports.UsedValueState = void 0;
    const code_1 = /* @__PURE__ */ requireCode$1();
    class ValueError extends Error {
      constructor(name2) {
        super(`CodeGen: "code" for ${name2} not defined`);
        this.value = name2.value;
      }
    }
    var UsedValueState;
    (function(UsedValueState2) {
      UsedValueState2[UsedValueState2["Started"] = 0] = "Started";
      UsedValueState2[UsedValueState2["Completed"] = 1] = "Completed";
    })(UsedValueState || (exports.UsedValueState = UsedValueState = {}));
    exports.varKinds = {
      const: new code_1.Name("const"),
      let: new code_1.Name("let"),
      var: new code_1.Name("var")
    };
    class Scope {
      constructor({ prefixes, parent } = {}) {
        this._names = {};
        this._prefixes = prefixes;
        this._parent = parent;
      }
      toName(nameOrPrefix) {
        return nameOrPrefix instanceof code_1.Name ? nameOrPrefix : this.name(nameOrPrefix);
      }
      name(prefix) {
        return new code_1.Name(this._newName(prefix));
      }
      _newName(prefix) {
        const ng = this._names[prefix] || this._nameGroup(prefix);
        return `${prefix}${ng.index++}`;
      }
      _nameGroup(prefix) {
        var _a2, _b2;
        if (((_b2 = (_a2 = this._parent) === null || _a2 === void 0 ? void 0 : _a2._prefixes) === null || _b2 === void 0 ? void 0 : _b2.has(prefix)) || this._prefixes && !this._prefixes.has(prefix)) {
          throw new Error(`CodeGen: prefix "${prefix}" is not allowed in this scope`);
        }
        return this._names[prefix] = { prefix, index: 0 };
      }
    }
    exports.Scope = Scope;
    class ValueScopeName extends code_1.Name {
      constructor(prefix, nameStr) {
        super(nameStr);
        this.prefix = prefix;
      }
      setValue(value, { property, itemIndex }) {
        this.value = value;
        this.scopePath = (0, code_1._)`.${new code_1.Name(property)}[${itemIndex}]`;
      }
    }
    exports.ValueScopeName = ValueScopeName;
    const line = (0, code_1._)`\n`;
    class ValueScope extends Scope {
      constructor(opts) {
        super(opts);
        this._values = {};
        this._scope = opts.scope;
        this.opts = { ...opts, _n: opts.lines ? line : code_1.nil };
      }
      get() {
        return this._scope;
      }
      name(prefix) {
        return new ValueScopeName(prefix, this._newName(prefix));
      }
      value(nameOrPrefix, value) {
        var _a2;
        if (value.ref === void 0)
          throw new Error("CodeGen: ref must be passed in value");
        const name2 = this.toName(nameOrPrefix);
        const { prefix } = name2;
        const valueKey = (_a2 = value.key) !== null && _a2 !== void 0 ? _a2 : value.ref;
        let vs = this._values[prefix];
        if (vs) {
          const _name = vs.get(valueKey);
          if (_name)
            return _name;
        } else {
          vs = this._values[prefix] = /* @__PURE__ */ new Map();
        }
        vs.set(valueKey, name2);
        const s = this._scope[prefix] || (this._scope[prefix] = []);
        const itemIndex = s.length;
        s[itemIndex] = value.ref;
        name2.setValue(value, { property: prefix, itemIndex });
        return name2;
      }
      getValue(prefix, keyOrRef) {
        const vs = this._values[prefix];
        if (!vs)
          return;
        return vs.get(keyOrRef);
      }
      scopeRefs(scopeName, values = this._values) {
        return this._reduceValues(values, (name2) => {
          if (name2.scopePath === void 0)
            throw new Error(`CodeGen: name "${name2}" has no value`);
          return (0, code_1._)`${scopeName}${name2.scopePath}`;
        });
      }
      scopeCode(values = this._values, usedValues, getCode) {
        return this._reduceValues(values, (name2) => {
          if (name2.value === void 0)
            throw new Error(`CodeGen: name "${name2}" has no value`);
          return name2.value.code;
        }, usedValues, getCode);
      }
      _reduceValues(values, valueCode, usedValues = {}, getCode) {
        let code2 = code_1.nil;
        for (const prefix in values) {
          const vs = values[prefix];
          if (!vs)
            continue;
          const nameSet = usedValues[prefix] = usedValues[prefix] || /* @__PURE__ */ new Map();
          vs.forEach((name2) => {
            if (nameSet.has(name2))
              return;
            nameSet.set(name2, UsedValueState.Started);
            let c = valueCode(name2);
            if (c) {
              const def2 = this.opts.es5 ? exports.varKinds.var : exports.varKinds.const;
              code2 = (0, code_1._)`${code2}${def2} ${name2} = ${c};${this.opts._n}`;
            } else if (c = getCode === null || getCode === void 0 ? void 0 : getCode(name2)) {
              code2 = (0, code_1._)`${code2}${c}${this.opts._n}`;
            } else {
              throw new ValueError(name2);
            }
            nameSet.set(name2, UsedValueState.Completed);
          });
        }
        return code2;
      }
    }
    exports.ValueScope = ValueScope;
  })(scope);
  return scope;
}
var hasRequiredCodegen;
function requireCodegen() {
  if (hasRequiredCodegen) return codegen;
  hasRequiredCodegen = 1;
  (function(exports) {
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.or = exports.and = exports.not = exports.CodeGen = exports.operators = exports.varKinds = exports.ValueScopeName = exports.ValueScope = exports.Scope = exports.Name = exports.regexpCode = exports.stringify = exports.getProperty = exports.nil = exports.strConcat = exports.str = exports._ = void 0;
    const code_1 = /* @__PURE__ */ requireCode$1();
    const scope_1 = /* @__PURE__ */ requireScope();
    var code_2 = /* @__PURE__ */ requireCode$1();
    Object.defineProperty(exports, "_", { enumerable: true, get: function() {
      return code_2._;
    } });
    Object.defineProperty(exports, "str", { enumerable: true, get: function() {
      return code_2.str;
    } });
    Object.defineProperty(exports, "strConcat", { enumerable: true, get: function() {
      return code_2.strConcat;
    } });
    Object.defineProperty(exports, "nil", { enumerable: true, get: function() {
      return code_2.nil;
    } });
    Object.defineProperty(exports, "getProperty", { enumerable: true, get: function() {
      return code_2.getProperty;
    } });
    Object.defineProperty(exports, "stringify", { enumerable: true, get: function() {
      return code_2.stringify;
    } });
    Object.defineProperty(exports, "regexpCode", { enumerable: true, get: function() {
      return code_2.regexpCode;
    } });
    Object.defineProperty(exports, "Name", { enumerable: true, get: function() {
      return code_2.Name;
    } });
    var scope_2 = /* @__PURE__ */ requireScope();
    Object.defineProperty(exports, "Scope", { enumerable: true, get: function() {
      return scope_2.Scope;
    } });
    Object.defineProperty(exports, "ValueScope", { enumerable: true, get: function() {
      return scope_2.ValueScope;
    } });
    Object.defineProperty(exports, "ValueScopeName", { enumerable: true, get: function() {
      return scope_2.ValueScopeName;
    } });
    Object.defineProperty(exports, "varKinds", { enumerable: true, get: function() {
      return scope_2.varKinds;
    } });
    exports.operators = {
      GT: new code_1._Code(">"),
      GTE: new code_1._Code(">="),
      LT: new code_1._Code("<"),
      LTE: new code_1._Code("<="),
      EQ: new code_1._Code("==="),
      NEQ: new code_1._Code("!=="),
      NOT: new code_1._Code("!"),
      OR: new code_1._Code("||"),
      AND: new code_1._Code("&&"),
      ADD: new code_1._Code("+")
    };
    class Node2 {
      optimizeNodes() {
        return this;
      }
      optimizeNames(_names, _constants) {
        return this;
      }
    }
    class Def extends Node2 {
      constructor(varKind, name2, rhs) {
        super();
        this.varKind = varKind;
        this.name = name2;
        this.rhs = rhs;
      }
      render({ es5, _n }) {
        const varKind = es5 ? scope_1.varKinds.var : this.varKind;
        const rhs = this.rhs === void 0 ? "" : ` = ${this.rhs}`;
        return `${varKind} ${this.name}${rhs};` + _n;
      }
      optimizeNames(names2, constants2) {
        if (!names2[this.name.str])
          return;
        if (this.rhs)
          this.rhs = optimizeExpr(this.rhs, names2, constants2);
        return this;
      }
      get names() {
        return this.rhs instanceof code_1._CodeOrName ? this.rhs.names : {};
      }
    }
    class Assign extends Node2 {
      constructor(lhs, rhs, sideEffects) {
        super();
        this.lhs = lhs;
        this.rhs = rhs;
        this.sideEffects = sideEffects;
      }
      render({ _n }) {
        return `${this.lhs} = ${this.rhs};` + _n;
      }
      optimizeNames(names2, constants2) {
        if (this.lhs instanceof code_1.Name && !names2[this.lhs.str] && !this.sideEffects)
          return;
        this.rhs = optimizeExpr(this.rhs, names2, constants2);
        return this;
      }
      get names() {
        const names2 = this.lhs instanceof code_1.Name ? {} : { ...this.lhs.names };
        return addExprNames(names2, this.rhs);
      }
    }
    class AssignOp extends Assign {
      constructor(lhs, op, rhs, sideEffects) {
        super(lhs, rhs, sideEffects);
        this.op = op;
      }
      render({ _n }) {
        return `${this.lhs} ${this.op}= ${this.rhs};` + _n;
      }
    }
    class Label extends Node2 {
      constructor(label) {
        super();
        this.label = label;
        this.names = {};
      }
      render({ _n }) {
        return `${this.label}:` + _n;
      }
    }
    class Break extends Node2 {
      constructor(label) {
        super();
        this.label = label;
        this.names = {};
      }
      render({ _n }) {
        const label = this.label ? ` ${this.label}` : "";
        return `break${label};` + _n;
      }
    }
    class Throw extends Node2 {
      constructor(error) {
        super();
        this.error = error;
      }
      render({ _n }) {
        return `throw ${this.error};` + _n;
      }
      get names() {
        return this.error.names;
      }
    }
    class AnyCode extends Node2 {
      constructor(code2) {
        super();
        this.code = code2;
      }
      render({ _n }) {
        return `${this.code};` + _n;
      }
      optimizeNodes() {
        return `${this.code}` ? this : void 0;
      }
      optimizeNames(names2, constants2) {
        this.code = optimizeExpr(this.code, names2, constants2);
        return this;
      }
      get names() {
        return this.code instanceof code_1._CodeOrName ? this.code.names : {};
      }
    }
    class ParentNode extends Node2 {
      constructor(nodes2 = []) {
        super();
        this.nodes = nodes2;
      }
      render(opts) {
        return this.nodes.reduce((code2, n) => code2 + n.render(opts), "");
      }
      optimizeNodes() {
        const { nodes: nodes2 } = this;
        let i = nodes2.length;
        while (i--) {
          const n = nodes2[i].optimizeNodes();
          if (Array.isArray(n))
            nodes2.splice(i, 1, ...n);
          else if (n)
            nodes2[i] = n;
          else
            nodes2.splice(i, 1);
        }
        return nodes2.length > 0 ? this : void 0;
      }
      optimizeNames(names2, constants2) {
        const { nodes: nodes2 } = this;
        let i = nodes2.length;
        while (i--) {
          const n = nodes2[i];
          if (n.optimizeNames(names2, constants2))
            continue;
          subtractNames(names2, n.names);
          nodes2.splice(i, 1);
        }
        return nodes2.length > 0 ? this : void 0;
      }
      get names() {
        return this.nodes.reduce((names2, n) => addNames(names2, n.names), {});
      }
    }
    class BlockNode extends ParentNode {
      render(opts) {
        return "{" + opts._n + super.render(opts) + "}" + opts._n;
      }
    }
    class Root extends ParentNode {
    }
    class Else extends BlockNode {
    }
    Else.kind = "else";
    class If extends BlockNode {
      constructor(condition, nodes2) {
        super(nodes2);
        this.condition = condition;
      }
      render(opts) {
        let code2 = `if(${this.condition})` + super.render(opts);
        if (this.else)
          code2 += "else " + this.else.render(opts);
        return code2;
      }
      optimizeNodes() {
        super.optimizeNodes();
        const cond = this.condition;
        if (cond === true)
          return this.nodes;
        let e = this.else;
        if (e) {
          const ns = e.optimizeNodes();
          e = this.else = Array.isArray(ns) ? new Else(ns) : ns;
        }
        if (e) {
          if (cond === false)
            return e instanceof If ? e : e.nodes;
          if (this.nodes.length)
            return this;
          return new If(not2(cond), e instanceof If ? [e] : e.nodes);
        }
        if (cond === false || !this.nodes.length)
          return void 0;
        return this;
      }
      optimizeNames(names2, constants2) {
        var _a2;
        this.else = (_a2 = this.else) === null || _a2 === void 0 ? void 0 : _a2.optimizeNames(names2, constants2);
        if (!(super.optimizeNames(names2, constants2) || this.else))
          return;
        this.condition = optimizeExpr(this.condition, names2, constants2);
        return this;
      }
      get names() {
        const names2 = super.names;
        addExprNames(names2, this.condition);
        if (this.else)
          addNames(names2, this.else.names);
        return names2;
      }
    }
    If.kind = "if";
    class For extends BlockNode {
    }
    For.kind = "for";
    class ForLoop extends For {
      constructor(iteration) {
        super();
        this.iteration = iteration;
      }
      render(opts) {
        return `for(${this.iteration})` + super.render(opts);
      }
      optimizeNames(names2, constants2) {
        if (!super.optimizeNames(names2, constants2))
          return;
        this.iteration = optimizeExpr(this.iteration, names2, constants2);
        return this;
      }
      get names() {
        return addNames(super.names, this.iteration.names);
      }
    }
    class ForRange extends For {
      constructor(varKind, name2, from, to) {
        super();
        this.varKind = varKind;
        this.name = name2;
        this.from = from;
        this.to = to;
      }
      render(opts) {
        const varKind = opts.es5 ? scope_1.varKinds.var : this.varKind;
        const { name: name2, from, to } = this;
        return `for(${varKind} ${name2}=${from}; ${name2}<${to}; ${name2}++)` + super.render(opts);
      }
      get names() {
        const names2 = addExprNames(super.names, this.from);
        return addExprNames(names2, this.to);
      }
    }
    class ForIter extends For {
      constructor(loop, varKind, name2, iterable) {
        super();
        this.loop = loop;
        this.varKind = varKind;
        this.name = name2;
        this.iterable = iterable;
      }
      render(opts) {
        return `for(${this.varKind} ${this.name} ${this.loop} ${this.iterable})` + super.render(opts);
      }
      optimizeNames(names2, constants2) {
        if (!super.optimizeNames(names2, constants2))
          return;
        this.iterable = optimizeExpr(this.iterable, names2, constants2);
        return this;
      }
      get names() {
        return addNames(super.names, this.iterable.names);
      }
    }
    class Func extends BlockNode {
      constructor(name2, args, async) {
        super();
        this.name = name2;
        this.args = args;
        this.async = async;
      }
      render(opts) {
        const _async = this.async ? "async " : "";
        return `${_async}function ${this.name}(${this.args})` + super.render(opts);
      }
    }
    Func.kind = "func";
    class Return extends ParentNode {
      render(opts) {
        return "return " + super.render(opts);
      }
    }
    Return.kind = "return";
    class Try extends BlockNode {
      render(opts) {
        let code2 = "try" + super.render(opts);
        if (this.catch)
          code2 += this.catch.render(opts);
        if (this.finally)
          code2 += this.finally.render(opts);
        return code2;
      }
      optimizeNodes() {
        var _a2, _b2;
        super.optimizeNodes();
        (_a2 = this.catch) === null || _a2 === void 0 ? void 0 : _a2.optimizeNodes();
        (_b2 = this.finally) === null || _b2 === void 0 ? void 0 : _b2.optimizeNodes();
        return this;
      }
      optimizeNames(names2, constants2) {
        var _a2, _b2;
        super.optimizeNames(names2, constants2);
        (_a2 = this.catch) === null || _a2 === void 0 ? void 0 : _a2.optimizeNames(names2, constants2);
        (_b2 = this.finally) === null || _b2 === void 0 ? void 0 : _b2.optimizeNames(names2, constants2);
        return this;
      }
      get names() {
        const names2 = super.names;
        if (this.catch)
          addNames(names2, this.catch.names);
        if (this.finally)
          addNames(names2, this.finally.names);
        return names2;
      }
    }
    class Catch extends BlockNode {
      constructor(error) {
        super();
        this.error = error;
      }
      render(opts) {
        return `catch(${this.error})` + super.render(opts);
      }
    }
    Catch.kind = "catch";
    class Finally extends BlockNode {
      render(opts) {
        return "finally" + super.render(opts);
      }
    }
    Finally.kind = "finally";
    class CodeGen {
      constructor(extScope, opts = {}) {
        this._values = {};
        this._blockStarts = [];
        this._constants = {};
        this.opts = { ...opts, _n: opts.lines ? "\n" : "" };
        this._extScope = extScope;
        this._scope = new scope_1.Scope({ parent: extScope });
        this._nodes = [new Root()];
      }
      toString() {
        return this._root.render(this.opts);
      }
      // returns unique name in the internal scope
      name(prefix) {
        return this._scope.name(prefix);
      }
      // reserves unique name in the external scope
      scopeName(prefix) {
        return this._extScope.name(prefix);
      }
      // reserves unique name in the external scope and assigns value to it
      scopeValue(prefixOrName, value) {
        const name2 = this._extScope.value(prefixOrName, value);
        const vs = this._values[name2.prefix] || (this._values[name2.prefix] = /* @__PURE__ */ new Set());
        vs.add(name2);
        return name2;
      }
      getScopeValue(prefix, keyOrRef) {
        return this._extScope.getValue(prefix, keyOrRef);
      }
      // return code that assigns values in the external scope to the names that are used internally
      // (same names that were returned by gen.scopeName or gen.scopeValue)
      scopeRefs(scopeName) {
        return this._extScope.scopeRefs(scopeName, this._values);
      }
      scopeCode() {
        return this._extScope.scopeCode(this._values);
      }
      _def(varKind, nameOrPrefix, rhs, constant) {
        const name2 = this._scope.toName(nameOrPrefix);
        if (rhs !== void 0 && constant)
          this._constants[name2.str] = rhs;
        this._leafNode(new Def(varKind, name2, rhs));
        return name2;
      }
      // `const` declaration (`var` in es5 mode)
      const(nameOrPrefix, rhs, _constant) {
        return this._def(scope_1.varKinds.const, nameOrPrefix, rhs, _constant);
      }
      // `let` declaration with optional assignment (`var` in es5 mode)
      let(nameOrPrefix, rhs, _constant) {
        return this._def(scope_1.varKinds.let, nameOrPrefix, rhs, _constant);
      }
      // `var` declaration with optional assignment
      var(nameOrPrefix, rhs, _constant) {
        return this._def(scope_1.varKinds.var, nameOrPrefix, rhs, _constant);
      }
      // assignment code
      assign(lhs, rhs, sideEffects) {
        return this._leafNode(new Assign(lhs, rhs, sideEffects));
      }
      // `+=` code
      add(lhs, rhs) {
        return this._leafNode(new AssignOp(lhs, exports.operators.ADD, rhs));
      }
      // appends passed SafeExpr to code or executes Block
      code(c) {
        if (typeof c == "function")
          c();
        else if (c !== code_1.nil)
          this._leafNode(new AnyCode(c));
        return this;
      }
      // returns code for object literal for the passed argument list of key-value pairs
      object(...keyValues) {
        const code2 = ["{"];
        for (const [key, value] of keyValues) {
          if (code2.length > 1)
            code2.push(",");
          code2.push(key);
          if (key !== value || this.opts.es5) {
            code2.push(":");
            (0, code_1.addCodeArg)(code2, value);
          }
        }
        code2.push("}");
        return new code_1._Code(code2);
      }
      // `if` clause (or statement if `thenBody` and, optionally, `elseBody` are passed)
      if(condition, thenBody, elseBody) {
        this._blockNode(new If(condition));
        if (thenBody && elseBody) {
          this.code(thenBody).else().code(elseBody).endIf();
        } else if (thenBody) {
          this.code(thenBody).endIf();
        } else if (elseBody) {
          throw new Error('CodeGen: "else" body without "then" body');
        }
        return this;
      }
      // `else if` clause - invalid without `if` or after `else` clauses
      elseIf(condition) {
        return this._elseNode(new If(condition));
      }
      // `else` clause - only valid after `if` or `else if` clauses
      else() {
        return this._elseNode(new Else());
      }
      // end `if` statement (needed if gen.if was used only with condition)
      endIf() {
        return this._endBlockNode(If, Else);
      }
      _for(node, forBody) {
        this._blockNode(node);
        if (forBody)
          this.code(forBody).endFor();
        return this;
      }
      // a generic `for` clause (or statement if `forBody` is passed)
      for(iteration, forBody) {
        return this._for(new ForLoop(iteration), forBody);
      }
      // `for` statement for a range of values
      forRange(nameOrPrefix, from, to, forBody, varKind = this.opts.es5 ? scope_1.varKinds.var : scope_1.varKinds.let) {
        const name2 = this._scope.toName(nameOrPrefix);
        return this._for(new ForRange(varKind, name2, from, to), () => forBody(name2));
      }
      // `for-of` statement (in es5 mode replace with a normal for loop)
      forOf(nameOrPrefix, iterable, forBody, varKind = scope_1.varKinds.const) {
        const name2 = this._scope.toName(nameOrPrefix);
        if (this.opts.es5) {
          const arr = iterable instanceof code_1.Name ? iterable : this.var("_arr", iterable);
          return this.forRange("_i", 0, (0, code_1._)`${arr}.length`, (i) => {
            this.var(name2, (0, code_1._)`${arr}[${i}]`);
            forBody(name2);
          });
        }
        return this._for(new ForIter("of", varKind, name2, iterable), () => forBody(name2));
      }
      // `for-in` statement.
      // With option `ownProperties` replaced with a `for-of` loop for object keys
      forIn(nameOrPrefix, obj, forBody, varKind = this.opts.es5 ? scope_1.varKinds.var : scope_1.varKinds.const) {
        if (this.opts.ownProperties) {
          return this.forOf(nameOrPrefix, (0, code_1._)`Object.keys(${obj})`, forBody);
        }
        const name2 = this._scope.toName(nameOrPrefix);
        return this._for(new ForIter("in", varKind, name2, obj), () => forBody(name2));
      }
      // end `for` loop
      endFor() {
        return this._endBlockNode(For);
      }
      // `label` statement
      label(label) {
        return this._leafNode(new Label(label));
      }
      // `break` statement
      break(label) {
        return this._leafNode(new Break(label));
      }
      // `return` statement
      return(value) {
        const node = new Return();
        this._blockNode(node);
        this.code(value);
        if (node.nodes.length !== 1)
          throw new Error('CodeGen: "return" should have one node');
        return this._endBlockNode(Return);
      }
      // `try` statement
      try(tryBody, catchCode, finallyCode) {
        if (!catchCode && !finallyCode)
          throw new Error('CodeGen: "try" without "catch" and "finally"');
        const node = new Try();
        this._blockNode(node);
        this.code(tryBody);
        if (catchCode) {
          const error = this.name("e");
          this._currNode = node.catch = new Catch(error);
          catchCode(error);
        }
        if (finallyCode) {
          this._currNode = node.finally = new Finally();
          this.code(finallyCode);
        }
        return this._endBlockNode(Catch, Finally);
      }
      // `throw` statement
      throw(error) {
        return this._leafNode(new Throw(error));
      }
      // start self-balancing block
      block(body, nodeCount) {
        this._blockStarts.push(this._nodes.length);
        if (body)
          this.code(body).endBlock(nodeCount);
        return this;
      }
      // end the current self-balancing block
      endBlock(nodeCount) {
        const len = this._blockStarts.pop();
        if (len === void 0)
          throw new Error("CodeGen: not in self-balancing block");
        const toClose = this._nodes.length - len;
        if (toClose < 0 || nodeCount !== void 0 && toClose !== nodeCount) {
          throw new Error(`CodeGen: wrong number of nodes: ${toClose} vs ${nodeCount} expected`);
        }
        this._nodes.length = len;
        return this;
      }
      // `function` heading (or definition if funcBody is passed)
      func(name2, args = code_1.nil, async, funcBody) {
        this._blockNode(new Func(name2, args, async));
        if (funcBody)
          this.code(funcBody).endFunc();
        return this;
      }
      // end function definition
      endFunc() {
        return this._endBlockNode(Func);
      }
      optimize(n = 1) {
        while (n-- > 0) {
          this._root.optimizeNodes();
          this._root.optimizeNames(this._root.names, this._constants);
        }
      }
      _leafNode(node) {
        this._currNode.nodes.push(node);
        return this;
      }
      _blockNode(node) {
        this._currNode.nodes.push(node);
        this._nodes.push(node);
      }
      _endBlockNode(N1, N2) {
        const n = this._currNode;
        if (n instanceof N1 || N2 && n instanceof N2) {
          this._nodes.pop();
          return this;
        }
        throw new Error(`CodeGen: not in block "${N2 ? `${N1.kind}/${N2.kind}` : N1.kind}"`);
      }
      _elseNode(node) {
        const n = this._currNode;
        if (!(n instanceof If)) {
          throw new Error('CodeGen: "else" without "if"');
        }
        this._currNode = n.else = node;
        return this;
      }
      get _root() {
        return this._nodes[0];
      }
      get _currNode() {
        const ns = this._nodes;
        return ns[ns.length - 1];
      }
      set _currNode(node) {
        const ns = this._nodes;
        ns[ns.length - 1] = node;
      }
    }
    exports.CodeGen = CodeGen;
    function addNames(names2, from) {
      for (const n in from)
        names2[n] = (names2[n] || 0) + (from[n] || 0);
      return names2;
    }
    function addExprNames(names2, from) {
      return from instanceof code_1._CodeOrName ? addNames(names2, from.names) : names2;
    }
    function optimizeExpr(expr, names2, constants2) {
      if (expr instanceof code_1.Name)
        return replaceName(expr);
      if (!canOptimize(expr))
        return expr;
      return new code_1._Code(expr._items.reduce((items2, c) => {
        if (c instanceof code_1.Name)
          c = replaceName(c);
        if (c instanceof code_1._Code)
          items2.push(...c._items);
        else
          items2.push(c);
        return items2;
      }, []));
      function replaceName(n) {
        const c = constants2[n.str];
        if (c === void 0 || names2[n.str] !== 1)
          return n;
        delete names2[n.str];
        return c;
      }
      function canOptimize(e) {
        return e instanceof code_1._Code && e._items.some((c) => c instanceof code_1.Name && names2[c.str] === 1 && constants2[c.str] !== void 0);
      }
    }
    function subtractNames(names2, from) {
      for (const n in from)
        names2[n] = (names2[n] || 0) - (from[n] || 0);
    }
    function not2(x) {
      return typeof x == "boolean" || typeof x == "number" || x === null ? !x : (0, code_1._)`!${par(x)}`;
    }
    exports.not = not2;
    const andCode = mappend(exports.operators.AND);
    function and(...args) {
      return args.reduce(andCode);
    }
    exports.and = and;
    const orCode = mappend(exports.operators.OR);
    function or(...args) {
      return args.reduce(orCode);
    }
    exports.or = or;
    function mappend(op) {
      return (x, y) => x === code_1.nil ? y : y === code_1.nil ? x : (0, code_1._)`${par(x)} ${op} ${par(y)}`;
    }
    function par(x) {
      return x instanceof code_1.Name ? x : (0, code_1._)`(${x})`;
    }
  })(codegen);
  return codegen;
}
var util = {};
var hasRequiredUtil;
function requireUtil() {
  if (hasRequiredUtil) return util;
  hasRequiredUtil = 1;
  Object.defineProperty(util, "__esModule", { value: true });
  util.checkStrictMode = util.getErrorPath = util.Type = util.useFunc = util.setEvaluated = util.evaluatedPropsToName = util.mergeEvaluated = util.eachItem = util.unescapeJsonPointer = util.escapeJsonPointer = util.escapeFragment = util.unescapeFragment = util.schemaRefOrVal = util.schemaHasRulesButRef = util.schemaHasRules = util.checkUnknownRules = util.alwaysValidSchema = util.toHash = void 0;
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const code_1 = /* @__PURE__ */ requireCode$1();
  function toHash(arr) {
    const hash = {};
    for (const item of arr)
      hash[item] = true;
    return hash;
  }
  util.toHash = toHash;
  function alwaysValidSchema(it, schema2) {
    if (typeof schema2 == "boolean")
      return schema2;
    if (Object.keys(schema2).length === 0)
      return true;
    checkUnknownRules(it, schema2);
    return !schemaHasRules(schema2, it.self.RULES.all);
  }
  util.alwaysValidSchema = alwaysValidSchema;
  function checkUnknownRules(it, schema2 = it.schema) {
    const { opts, self: self2 } = it;
    if (!opts.strictSchema)
      return;
    if (typeof schema2 === "boolean")
      return;
    const rules2 = self2.RULES.keywords;
    for (const key in schema2) {
      if (!rules2[key])
        checkStrictMode(it, `unknown keyword: "${key}"`);
    }
  }
  util.checkUnknownRules = checkUnknownRules;
  function schemaHasRules(schema2, rules2) {
    if (typeof schema2 == "boolean")
      return !schema2;
    for (const key in schema2)
      if (rules2[key])
        return true;
    return false;
  }
  util.schemaHasRules = schemaHasRules;
  function schemaHasRulesButRef(schema2, RULES) {
    if (typeof schema2 == "boolean")
      return !schema2;
    for (const key in schema2)
      if (key !== "$ref" && RULES.all[key])
        return true;
    return false;
  }
  util.schemaHasRulesButRef = schemaHasRulesButRef;
  function schemaRefOrVal({ topSchemaRef, schemaPath }, schema2, keyword2, $data) {
    if (!$data) {
      if (typeof schema2 == "number" || typeof schema2 == "boolean")
        return schema2;
      if (typeof schema2 == "string")
        return (0, codegen_1._)`${schema2}`;
    }
    return (0, codegen_1._)`${topSchemaRef}${schemaPath}${(0, codegen_1.getProperty)(keyword2)}`;
  }
  util.schemaRefOrVal = schemaRefOrVal;
  function unescapeFragment(str2) {
    return unescapeJsonPointer(decodeURIComponent(str2));
  }
  util.unescapeFragment = unescapeFragment;
  function escapeFragment(str2) {
    return encodeURIComponent(escapeJsonPointer(str2));
  }
  util.escapeFragment = escapeFragment;
  function escapeJsonPointer(str2) {
    if (typeof str2 == "number")
      return `${str2}`;
    return str2.replace(/~/g, "~0").replace(/\//g, "~1");
  }
  util.escapeJsonPointer = escapeJsonPointer;
  function unescapeJsonPointer(str2) {
    return str2.replace(/~1/g, "/").replace(/~0/g, "~");
  }
  util.unescapeJsonPointer = unescapeJsonPointer;
  function eachItem(xs, f) {
    if (Array.isArray(xs)) {
      for (const x of xs)
        f(x);
    } else {
      f(xs);
    }
  }
  util.eachItem = eachItem;
  function makeMergeEvaluated({ mergeNames, mergeToName, mergeValues, resultToName }) {
    return (gen, from, to, toName) => {
      const res = to === void 0 ? from : to instanceof codegen_1.Name ? (from instanceof codegen_1.Name ? mergeNames(gen, from, to) : mergeToName(gen, from, to), to) : from instanceof codegen_1.Name ? (mergeToName(gen, to, from), from) : mergeValues(from, to);
      return toName === codegen_1.Name && !(res instanceof codegen_1.Name) ? resultToName(gen, res) : res;
    };
  }
  util.mergeEvaluated = {
    props: makeMergeEvaluated({
      mergeNames: (gen, from, to) => gen.if((0, codegen_1._)`${to} !== true && ${from} !== undefined`, () => {
        gen.if((0, codegen_1._)`${from} === true`, () => gen.assign(to, true), () => gen.assign(to, (0, codegen_1._)`${to} || {}`).code((0, codegen_1._)`Object.assign(${to}, ${from})`));
      }),
      mergeToName: (gen, from, to) => gen.if((0, codegen_1._)`${to} !== true`, () => {
        if (from === true) {
          gen.assign(to, true);
        } else {
          gen.assign(to, (0, codegen_1._)`${to} || {}`);
          setEvaluated(gen, to, from);
        }
      }),
      mergeValues: (from, to) => from === true ? true : { ...from, ...to },
      resultToName: evaluatedPropsToName
    }),
    items: makeMergeEvaluated({
      mergeNames: (gen, from, to) => gen.if((0, codegen_1._)`${to} !== true && ${from} !== undefined`, () => gen.assign(to, (0, codegen_1._)`${from} === true ? true : ${to} > ${from} ? ${to} : ${from}`)),
      mergeToName: (gen, from, to) => gen.if((0, codegen_1._)`${to} !== true`, () => gen.assign(to, from === true ? true : (0, codegen_1._)`${to} > ${from} ? ${to} : ${from}`)),
      mergeValues: (from, to) => from === true ? true : Math.max(from, to),
      resultToName: (gen, items2) => gen.var("items", items2)
    })
  };
  function evaluatedPropsToName(gen, ps) {
    if (ps === true)
      return gen.var("props", true);
    const props = gen.var("props", (0, codegen_1._)`{}`);
    if (ps !== void 0)
      setEvaluated(gen, props, ps);
    return props;
  }
  util.evaluatedPropsToName = evaluatedPropsToName;
  function setEvaluated(gen, props, ps) {
    Object.keys(ps).forEach((p) => gen.assign((0, codegen_1._)`${props}${(0, codegen_1.getProperty)(p)}`, true));
  }
  util.setEvaluated = setEvaluated;
  const snippets = {};
  function useFunc(gen, f) {
    return gen.scopeValue("func", {
      ref: f,
      code: snippets[f.code] || (snippets[f.code] = new code_1._Code(f.code))
    });
  }
  util.useFunc = useFunc;
  var Type;
  (function(Type2) {
    Type2[Type2["Num"] = 0] = "Num";
    Type2[Type2["Str"] = 1] = "Str";
  })(Type || (util.Type = Type = {}));
  function getErrorPath(dataProp, dataPropType, jsPropertySyntax) {
    if (dataProp instanceof codegen_1.Name) {
      const isNumber = dataPropType === Type.Num;
      return jsPropertySyntax ? isNumber ? (0, codegen_1._)`"[" + ${dataProp} + "]"` : (0, codegen_1._)`"['" + ${dataProp} + "']"` : isNumber ? (0, codegen_1._)`"/" + ${dataProp}` : (0, codegen_1._)`"/" + ${dataProp}.replace(/~/g, "~0").replace(/\\//g, "~1")`;
    }
    return jsPropertySyntax ? (0, codegen_1.getProperty)(dataProp).toString() : "/" + escapeJsonPointer(dataProp);
  }
  util.getErrorPath = getErrorPath;
  function checkStrictMode(it, msg, mode = it.opts.strictSchema) {
    if (!mode)
      return;
    msg = `strict mode: ${msg}`;
    if (mode === true)
      throw new Error(msg);
    it.self.logger.warn(msg);
  }
  util.checkStrictMode = checkStrictMode;
  return util;
}
var names = {};
var hasRequiredNames;
function requireNames() {
  if (hasRequiredNames) return names;
  hasRequiredNames = 1;
  Object.defineProperty(names, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const names$1 = {
    // validation function arguments
    data: new codegen_1.Name("data"),
    // data passed to validation function
    // args passed from referencing schema
    valCxt: new codegen_1.Name("valCxt"),
    // validation/data context - should not be used directly, it is destructured to the names below
    instancePath: new codegen_1.Name("instancePath"),
    parentData: new codegen_1.Name("parentData"),
    parentDataProperty: new codegen_1.Name("parentDataProperty"),
    rootData: new codegen_1.Name("rootData"),
    // root data - same as the data passed to the first/top validation function
    dynamicAnchors: new codegen_1.Name("dynamicAnchors"),
    // used to support recursiveRef and dynamicRef
    // function scoped variables
    vErrors: new codegen_1.Name("vErrors"),
    // null or array of validation errors
    errors: new codegen_1.Name("errors"),
    // counter of validation errors
    this: new codegen_1.Name("this"),
    // "globals"
    self: new codegen_1.Name("self"),
    scope: new codegen_1.Name("scope"),
    // JTD serialize/parse name for JSON string and position
    json: new codegen_1.Name("json"),
    jsonPos: new codegen_1.Name("jsonPos"),
    jsonLen: new codegen_1.Name("jsonLen"),
    jsonPart: new codegen_1.Name("jsonPart")
  };
  names.default = names$1;
  return names;
}
var hasRequiredErrors$1;
function requireErrors$1() {
  if (hasRequiredErrors$1) return errors$2;
  hasRequiredErrors$1 = 1;
  (function(exports) {
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.extendErrors = exports.resetErrorsCount = exports.reportExtraError = exports.reportError = exports.keyword$DataError = exports.keywordError = void 0;
    const codegen_1 = /* @__PURE__ */ requireCodegen();
    const util_1 = /* @__PURE__ */ requireUtil();
    const names_1 = /* @__PURE__ */ requireNames();
    exports.keywordError = {
      message: ({ keyword: keyword2 }) => (0, codegen_1.str)`must pass "${keyword2}" keyword validation`
    };
    exports.keyword$DataError = {
      message: ({ keyword: keyword2, schemaType }) => schemaType ? (0, codegen_1.str)`"${keyword2}" keyword must be ${schemaType} ($data)` : (0, codegen_1.str)`"${keyword2}" keyword is invalid ($data)`
    };
    function reportError(cxt, error = exports.keywordError, errorPaths, overrideAllErrors) {
      const { it } = cxt;
      const { gen, compositeRule, allErrors } = it;
      const errObj = errorObjectCode(cxt, error, errorPaths);
      if (overrideAllErrors !== null && overrideAllErrors !== void 0 ? overrideAllErrors : compositeRule || allErrors) {
        addError(gen, errObj);
      } else {
        returnErrors(it, (0, codegen_1._)`[${errObj}]`);
      }
    }
    exports.reportError = reportError;
    function reportExtraError(cxt, error = exports.keywordError, errorPaths) {
      const { it } = cxt;
      const { gen, compositeRule, allErrors } = it;
      const errObj = errorObjectCode(cxt, error, errorPaths);
      addError(gen, errObj);
      if (!(compositeRule || allErrors)) {
        returnErrors(it, names_1.default.vErrors);
      }
    }
    exports.reportExtraError = reportExtraError;
    function resetErrorsCount(gen, errsCount) {
      gen.assign(names_1.default.errors, errsCount);
      gen.if((0, codegen_1._)`${names_1.default.vErrors} !== null`, () => gen.if(errsCount, () => gen.assign((0, codegen_1._)`${names_1.default.vErrors}.length`, errsCount), () => gen.assign(names_1.default.vErrors, null)));
    }
    exports.resetErrorsCount = resetErrorsCount;
    function extendErrors({ gen, keyword: keyword2, schemaValue, data, errsCount, it }) {
      if (errsCount === void 0)
        throw new Error("ajv implementation error");
      const err2 = gen.name("err");
      gen.forRange("i", errsCount, names_1.default.errors, (i) => {
        gen.const(err2, (0, codegen_1._)`${names_1.default.vErrors}[${i}]`);
        gen.if((0, codegen_1._)`${err2}.instancePath === undefined`, () => gen.assign((0, codegen_1._)`${err2}.instancePath`, (0, codegen_1.strConcat)(names_1.default.instancePath, it.errorPath)));
        gen.assign((0, codegen_1._)`${err2}.schemaPath`, (0, codegen_1.str)`${it.errSchemaPath}/${keyword2}`);
        if (it.opts.verbose) {
          gen.assign((0, codegen_1._)`${err2}.schema`, schemaValue);
          gen.assign((0, codegen_1._)`${err2}.data`, data);
        }
      });
    }
    exports.extendErrors = extendErrors;
    function addError(gen, errObj) {
      const err2 = gen.const("err", errObj);
      gen.if((0, codegen_1._)`${names_1.default.vErrors} === null`, () => gen.assign(names_1.default.vErrors, (0, codegen_1._)`[${err2}]`), (0, codegen_1._)`${names_1.default.vErrors}.push(${err2})`);
      gen.code((0, codegen_1._)`${names_1.default.errors}++`);
    }
    function returnErrors(it, errs) {
      const { gen, validateName, schemaEnv } = it;
      if (schemaEnv.$async) {
        gen.throw((0, codegen_1._)`new ${it.ValidationError}(${errs})`);
      } else {
        gen.assign((0, codegen_1._)`${validateName}.errors`, errs);
        gen.return(false);
      }
    }
    const E = {
      keyword: new codegen_1.Name("keyword"),
      schemaPath: new codegen_1.Name("schemaPath"),
      // also used in JTD errors
      params: new codegen_1.Name("params"),
      propertyName: new codegen_1.Name("propertyName"),
      message: new codegen_1.Name("message"),
      schema: new codegen_1.Name("schema"),
      parentSchema: new codegen_1.Name("parentSchema")
    };
    function errorObjectCode(cxt, error, errorPaths) {
      const { createErrors } = cxt.it;
      if (createErrors === false)
        return (0, codegen_1._)`{}`;
      return errorObject(cxt, error, errorPaths);
    }
    function errorObject(cxt, error, errorPaths = {}) {
      const { gen, it } = cxt;
      const keyValues = [
        errorInstancePath(it, errorPaths),
        errorSchemaPath(cxt, errorPaths)
      ];
      extraErrorProps(cxt, error, keyValues);
      return gen.object(...keyValues);
    }
    function errorInstancePath({ errorPath }, { instancePath }) {
      const instPath = instancePath ? (0, codegen_1.str)`${errorPath}${(0, util_1.getErrorPath)(instancePath, util_1.Type.Str)}` : errorPath;
      return [names_1.default.instancePath, (0, codegen_1.strConcat)(names_1.default.instancePath, instPath)];
    }
    function errorSchemaPath({ keyword: keyword2, it: { errSchemaPath } }, { schemaPath, parentSchema }) {
      let schPath = parentSchema ? errSchemaPath : (0, codegen_1.str)`${errSchemaPath}/${keyword2}`;
      if (schemaPath) {
        schPath = (0, codegen_1.str)`${schPath}${(0, util_1.getErrorPath)(schemaPath, util_1.Type.Str)}`;
      }
      return [E.schemaPath, schPath];
    }
    function extraErrorProps(cxt, { params, message }, keyValues) {
      const { keyword: keyword2, data, schemaValue, it } = cxt;
      const { opts, propertyName, topSchemaRef, schemaPath } = it;
      keyValues.push([E.keyword, keyword2], [E.params, typeof params == "function" ? params(cxt) : params || (0, codegen_1._)`{}`]);
      if (opts.messages) {
        keyValues.push([E.message, typeof message == "function" ? message(cxt) : message]);
      }
      if (opts.verbose) {
        keyValues.push([E.schema, schemaValue], [E.parentSchema, (0, codegen_1._)`${topSchemaRef}${schemaPath}`], [names_1.default.data, data]);
      }
      if (propertyName)
        keyValues.push([E.propertyName, propertyName]);
    }
  })(errors$2);
  return errors$2;
}
var hasRequiredBoolSchema;
function requireBoolSchema() {
  if (hasRequiredBoolSchema) return boolSchema;
  hasRequiredBoolSchema = 1;
  Object.defineProperty(boolSchema, "__esModule", { value: true });
  boolSchema.boolOrEmptySchema = boolSchema.topBoolOrEmptySchema = void 0;
  const errors_1 = /* @__PURE__ */ requireErrors$1();
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const names_1 = /* @__PURE__ */ requireNames();
  const boolError = {
    message: "boolean schema is false"
  };
  function topBoolOrEmptySchema(it) {
    const { gen, schema: schema2, validateName } = it;
    if (schema2 === false) {
      falseSchemaError(it, false);
    } else if (typeof schema2 == "object" && schema2.$async === true) {
      gen.return(names_1.default.data);
    } else {
      gen.assign((0, codegen_1._)`${validateName}.errors`, null);
      gen.return(true);
    }
  }
  boolSchema.topBoolOrEmptySchema = topBoolOrEmptySchema;
  function boolOrEmptySchema(it, valid) {
    const { gen, schema: schema2 } = it;
    if (schema2 === false) {
      gen.var(valid, false);
      falseSchemaError(it);
    } else {
      gen.var(valid, true);
    }
  }
  boolSchema.boolOrEmptySchema = boolOrEmptySchema;
  function falseSchemaError(it, overrideAllErrors) {
    const { gen, data } = it;
    const cxt = {
      gen,
      keyword: "false schema",
      data,
      schema: false,
      schemaCode: false,
      schemaValue: false,
      params: {},
      it
    };
    (0, errors_1.reportError)(cxt, boolError, void 0, overrideAllErrors);
  }
  return boolSchema;
}
var dataType = {};
var rules = {};
var hasRequiredRules;
function requireRules() {
  if (hasRequiredRules) return rules;
  hasRequiredRules = 1;
  Object.defineProperty(rules, "__esModule", { value: true });
  rules.getRules = rules.isJSONType = void 0;
  const _jsonTypes = ["string", "number", "integer", "boolean", "null", "object", "array"];
  const jsonTypes = new Set(_jsonTypes);
  function isJSONType(x) {
    return typeof x == "string" && jsonTypes.has(x);
  }
  rules.isJSONType = isJSONType;
  function getRules() {
    const groups2 = {
      number: { type: "number", rules: [] },
      string: { type: "string", rules: [] },
      array: { type: "array", rules: [] },
      object: { type: "object", rules: [] }
    };
    return {
      types: { ...groups2, integer: true, boolean: true, null: true },
      rules: [{ rules: [] }, groups2.number, groups2.string, groups2.array, groups2.object],
      post: { rules: [] },
      all: {},
      keywords: {}
    };
  }
  rules.getRules = getRules;
  return rules;
}
var applicability = {};
var hasRequiredApplicability;
function requireApplicability() {
  if (hasRequiredApplicability) return applicability;
  hasRequiredApplicability = 1;
  Object.defineProperty(applicability, "__esModule", { value: true });
  applicability.shouldUseRule = applicability.shouldUseGroup = applicability.schemaHasRulesForType = void 0;
  function schemaHasRulesForType({ schema: schema2, self: self2 }, type2) {
    const group = self2.RULES.types[type2];
    return group && group !== true && shouldUseGroup(schema2, group);
  }
  applicability.schemaHasRulesForType = schemaHasRulesForType;
  function shouldUseGroup(schema2, group) {
    return group.rules.some((rule) => shouldUseRule(schema2, rule));
  }
  applicability.shouldUseGroup = shouldUseGroup;
  function shouldUseRule(schema2, rule) {
    var _a2;
    return schema2[rule.keyword] !== void 0 || ((_a2 = rule.definition.implements) === null || _a2 === void 0 ? void 0 : _a2.some((kwd) => schema2[kwd] !== void 0));
  }
  applicability.shouldUseRule = shouldUseRule;
  return applicability;
}
var hasRequiredDataType;
function requireDataType() {
  if (hasRequiredDataType) return dataType;
  hasRequiredDataType = 1;
  Object.defineProperty(dataType, "__esModule", { value: true });
  dataType.reportTypeError = dataType.checkDataTypes = dataType.checkDataType = dataType.coerceAndCheckDataType = dataType.getJSONTypes = dataType.getSchemaTypes = dataType.DataType = void 0;
  const rules_1 = /* @__PURE__ */ requireRules();
  const applicability_1 = /* @__PURE__ */ requireApplicability();
  const errors_1 = /* @__PURE__ */ requireErrors$1();
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  var DataType;
  (function(DataType2) {
    DataType2[DataType2["Correct"] = 0] = "Correct";
    DataType2[DataType2["Wrong"] = 1] = "Wrong";
  })(DataType || (dataType.DataType = DataType = {}));
  function getSchemaTypes(schema2) {
    const types2 = getJSONTypes(schema2.type);
    const hasNull = types2.includes("null");
    if (hasNull) {
      if (schema2.nullable === false)
        throw new Error("type: null contradicts nullable: false");
    } else {
      if (!types2.length && schema2.nullable !== void 0) {
        throw new Error('"nullable" cannot be used without "type"');
      }
      if (schema2.nullable === true)
        types2.push("null");
    }
    return types2;
  }
  dataType.getSchemaTypes = getSchemaTypes;
  function getJSONTypes(ts) {
    const types2 = Array.isArray(ts) ? ts : ts ? [ts] : [];
    if (types2.every(rules_1.isJSONType))
      return types2;
    throw new Error("type must be JSONType or JSONType[]: " + types2.join(","));
  }
  dataType.getJSONTypes = getJSONTypes;
  function coerceAndCheckDataType(it, types2) {
    const { gen, data, opts } = it;
    const coerceTo = coerceToTypes(types2, opts.coerceTypes);
    const checkTypes = types2.length > 0 && !(coerceTo.length === 0 && types2.length === 1 && (0, applicability_1.schemaHasRulesForType)(it, types2[0]));
    if (checkTypes) {
      const wrongType = checkDataTypes(types2, data, opts.strictNumbers, DataType.Wrong);
      gen.if(wrongType, () => {
        if (coerceTo.length)
          coerceData(it, types2, coerceTo);
        else
          reportTypeError(it);
      });
    }
    return checkTypes;
  }
  dataType.coerceAndCheckDataType = coerceAndCheckDataType;
  const COERCIBLE = /* @__PURE__ */ new Set(["string", "number", "integer", "boolean", "null"]);
  function coerceToTypes(types2, coerceTypes) {
    return coerceTypes ? types2.filter((t) => COERCIBLE.has(t) || coerceTypes === "array" && t === "array") : [];
  }
  function coerceData(it, types2, coerceTo) {
    const { gen, data, opts } = it;
    const dataType2 = gen.let("dataType", (0, codegen_1._)`typeof ${data}`);
    const coerced = gen.let("coerced", (0, codegen_1._)`undefined`);
    if (opts.coerceTypes === "array") {
      gen.if((0, codegen_1._)`${dataType2} == 'object' && Array.isArray(${data}) && ${data}.length == 1`, () => gen.assign(data, (0, codegen_1._)`${data}[0]`).assign(dataType2, (0, codegen_1._)`typeof ${data}`).if(checkDataTypes(types2, data, opts.strictNumbers), () => gen.assign(coerced, data)));
    }
    gen.if((0, codegen_1._)`${coerced} !== undefined`);
    for (const t of coerceTo) {
      if (COERCIBLE.has(t) || t === "array" && opts.coerceTypes === "array") {
        coerceSpecificType(t);
      }
    }
    gen.else();
    reportTypeError(it);
    gen.endIf();
    gen.if((0, codegen_1._)`${coerced} !== undefined`, () => {
      gen.assign(data, coerced);
      assignParentData(it, coerced);
    });
    function coerceSpecificType(t) {
      switch (t) {
        case "string":
          gen.elseIf((0, codegen_1._)`${dataType2} == "number" || ${dataType2} == "boolean"`).assign(coerced, (0, codegen_1._)`"" + ${data}`).elseIf((0, codegen_1._)`${data} === null`).assign(coerced, (0, codegen_1._)`""`);
          return;
        case "number":
          gen.elseIf((0, codegen_1._)`${dataType2} == "boolean" || ${data} === null
              || (${dataType2} == "string" && ${data} && ${data} == +${data})`).assign(coerced, (0, codegen_1._)`+${data}`);
          return;
        case "integer":
          gen.elseIf((0, codegen_1._)`${dataType2} === "boolean" || ${data} === null
              || (${dataType2} === "string" && ${data} && ${data} == +${data} && !(${data} % 1))`).assign(coerced, (0, codegen_1._)`+${data}`);
          return;
        case "boolean":
          gen.elseIf((0, codegen_1._)`${data} === "false" || ${data} === 0 || ${data} === null`).assign(coerced, false).elseIf((0, codegen_1._)`${data} === "true" || ${data} === 1`).assign(coerced, true);
          return;
        case "null":
          gen.elseIf((0, codegen_1._)`${data} === "" || ${data} === 0 || ${data} === false`);
          gen.assign(coerced, null);
          return;
        case "array":
          gen.elseIf((0, codegen_1._)`${dataType2} === "string" || ${dataType2} === "number"
              || ${dataType2} === "boolean" || ${data} === null`).assign(coerced, (0, codegen_1._)`[${data}]`);
      }
    }
  }
  function assignParentData({ gen, parentData, parentDataProperty }, expr) {
    gen.if((0, codegen_1._)`${parentData} !== undefined`, () => gen.assign((0, codegen_1._)`${parentData}[${parentDataProperty}]`, expr));
  }
  function checkDataType(dataType2, data, strictNums, correct = DataType.Correct) {
    const EQ = correct === DataType.Correct ? codegen_1.operators.EQ : codegen_1.operators.NEQ;
    let cond;
    switch (dataType2) {
      case "null":
        return (0, codegen_1._)`${data} ${EQ} null`;
      case "array":
        cond = (0, codegen_1._)`Array.isArray(${data})`;
        break;
      case "object":
        cond = (0, codegen_1._)`${data} && typeof ${data} == "object" && !Array.isArray(${data})`;
        break;
      case "integer":
        cond = numCond((0, codegen_1._)`!(${data} % 1) && !isNaN(${data})`);
        break;
      case "number":
        cond = numCond();
        break;
      default:
        return (0, codegen_1._)`typeof ${data} ${EQ} ${dataType2}`;
    }
    return correct === DataType.Correct ? cond : (0, codegen_1.not)(cond);
    function numCond(_cond = codegen_1.nil) {
      return (0, codegen_1.and)((0, codegen_1._)`typeof ${data} == "number"`, _cond, strictNums ? (0, codegen_1._)`isFinite(${data})` : codegen_1.nil);
    }
  }
  dataType.checkDataType = checkDataType;
  function checkDataTypes(dataTypes, data, strictNums, correct) {
    if (dataTypes.length === 1) {
      return checkDataType(dataTypes[0], data, strictNums, correct);
    }
    let cond;
    const types2 = (0, util_1.toHash)(dataTypes);
    if (types2.array && types2.object) {
      const notObj = (0, codegen_1._)`typeof ${data} != "object"`;
      cond = types2.null ? notObj : (0, codegen_1._)`!${data} || ${notObj}`;
      delete types2.null;
      delete types2.array;
      delete types2.object;
    } else {
      cond = codegen_1.nil;
    }
    if (types2.number)
      delete types2.integer;
    for (const t in types2)
      cond = (0, codegen_1.and)(cond, checkDataType(t, data, strictNums, correct));
    return cond;
  }
  dataType.checkDataTypes = checkDataTypes;
  const typeError = {
    message: ({ schema: schema2 }) => `must be ${schema2}`,
    params: ({ schema: schema2, schemaValue }) => typeof schema2 == "string" ? (0, codegen_1._)`{type: ${schema2}}` : (0, codegen_1._)`{type: ${schemaValue}}`
  };
  function reportTypeError(it) {
    const cxt = getTypeErrorContext(it);
    (0, errors_1.reportError)(cxt, typeError);
  }
  dataType.reportTypeError = reportTypeError;
  function getTypeErrorContext(it) {
    const { gen, data, schema: schema2 } = it;
    const schemaCode = (0, util_1.schemaRefOrVal)(it, schema2, "type");
    return {
      gen,
      keyword: "type",
      data,
      schema: schema2.type,
      schemaCode,
      schemaValue: schemaCode,
      parentSchema: schema2,
      params: {},
      it
    };
  }
  return dataType;
}
var defaults = {};
var hasRequiredDefaults;
function requireDefaults() {
  if (hasRequiredDefaults) return defaults;
  hasRequiredDefaults = 1;
  Object.defineProperty(defaults, "__esModule", { value: true });
  defaults.assignDefaults = void 0;
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  function assignDefaults(it, ty) {
    const { properties: properties2, items: items2 } = it.schema;
    if (ty === "object" && properties2) {
      for (const key in properties2) {
        assignDefault(it, key, properties2[key].default);
      }
    } else if (ty === "array" && Array.isArray(items2)) {
      items2.forEach((sch, i) => assignDefault(it, i, sch.default));
    }
  }
  defaults.assignDefaults = assignDefaults;
  function assignDefault(it, prop, defaultValue) {
    const { gen, compositeRule, data, opts } = it;
    if (defaultValue === void 0)
      return;
    const childData = (0, codegen_1._)`${data}${(0, codegen_1.getProperty)(prop)}`;
    if (compositeRule) {
      (0, util_1.checkStrictMode)(it, `default is ignored for: ${childData}`);
      return;
    }
    let condition = (0, codegen_1._)`${childData} === undefined`;
    if (opts.useDefaults === "empty") {
      condition = (0, codegen_1._)`${condition} || ${childData} === null || ${childData} === ""`;
    }
    gen.if(condition, (0, codegen_1._)`${childData} = ${(0, codegen_1.stringify)(defaultValue)}`);
  }
  return defaults;
}
var keyword = {};
var code = {};
var hasRequiredCode;
function requireCode() {
  if (hasRequiredCode) return code;
  hasRequiredCode = 1;
  Object.defineProperty(code, "__esModule", { value: true });
  code.validateUnion = code.validateArray = code.usePattern = code.callValidateCode = code.schemaProperties = code.allSchemaProperties = code.noPropertyInData = code.propertyInData = code.isOwnProperty = code.hasPropFunc = code.reportMissingProp = code.checkMissingProp = code.checkReportMissingProp = void 0;
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const names_1 = /* @__PURE__ */ requireNames();
  const util_2 = /* @__PURE__ */ requireUtil();
  function checkReportMissingProp(cxt, prop) {
    const { gen, data, it } = cxt;
    gen.if(noPropertyInData(gen, data, prop, it.opts.ownProperties), () => {
      cxt.setParams({ missingProperty: (0, codegen_1._)`${prop}` }, true);
      cxt.error();
    });
  }
  code.checkReportMissingProp = checkReportMissingProp;
  function checkMissingProp({ gen, data, it: { opts } }, properties2, missing) {
    return (0, codegen_1.or)(...properties2.map((prop) => (0, codegen_1.and)(noPropertyInData(gen, data, prop, opts.ownProperties), (0, codegen_1._)`${missing} = ${prop}`)));
  }
  code.checkMissingProp = checkMissingProp;
  function reportMissingProp(cxt, missing) {
    cxt.setParams({ missingProperty: missing }, true);
    cxt.error();
  }
  code.reportMissingProp = reportMissingProp;
  function hasPropFunc(gen) {
    return gen.scopeValue("func", {
      // eslint-disable-next-line @typescript-eslint/unbound-method
      ref: Object.prototype.hasOwnProperty,
      code: (0, codegen_1._)`Object.prototype.hasOwnProperty`
    });
  }
  code.hasPropFunc = hasPropFunc;
  function isOwnProperty(gen, data, property) {
    return (0, codegen_1._)`${hasPropFunc(gen)}.call(${data}, ${property})`;
  }
  code.isOwnProperty = isOwnProperty;
  function propertyInData(gen, data, property, ownProperties) {
    const cond = (0, codegen_1._)`${data}${(0, codegen_1.getProperty)(property)} !== undefined`;
    return ownProperties ? (0, codegen_1._)`${cond} && ${isOwnProperty(gen, data, property)}` : cond;
  }
  code.propertyInData = propertyInData;
  function noPropertyInData(gen, data, property, ownProperties) {
    const cond = (0, codegen_1._)`${data}${(0, codegen_1.getProperty)(property)} === undefined`;
    return ownProperties ? (0, codegen_1.or)(cond, (0, codegen_1.not)(isOwnProperty(gen, data, property))) : cond;
  }
  code.noPropertyInData = noPropertyInData;
  function allSchemaProperties(schemaMap) {
    return schemaMap ? Object.keys(schemaMap).filter((p) => p !== "__proto__") : [];
  }
  code.allSchemaProperties = allSchemaProperties;
  function schemaProperties(it, schemaMap) {
    return allSchemaProperties(schemaMap).filter((p) => !(0, util_1.alwaysValidSchema)(it, schemaMap[p]));
  }
  code.schemaProperties = schemaProperties;
  function callValidateCode({ schemaCode, data, it: { gen, topSchemaRef, schemaPath, errorPath }, it }, func, context, passSchema) {
    const dataAndSchema = passSchema ? (0, codegen_1._)`${schemaCode}, ${data}, ${topSchemaRef}${schemaPath}` : data;
    const valCxt = [
      [names_1.default.instancePath, (0, codegen_1.strConcat)(names_1.default.instancePath, errorPath)],
      [names_1.default.parentData, it.parentData],
      [names_1.default.parentDataProperty, it.parentDataProperty],
      [names_1.default.rootData, names_1.default.rootData]
    ];
    if (it.opts.dynamicRef)
      valCxt.push([names_1.default.dynamicAnchors, names_1.default.dynamicAnchors]);
    const args = (0, codegen_1._)`${dataAndSchema}, ${gen.object(...valCxt)}`;
    return context !== codegen_1.nil ? (0, codegen_1._)`${func}.call(${context}, ${args})` : (0, codegen_1._)`${func}(${args})`;
  }
  code.callValidateCode = callValidateCode;
  const newRegExp = (0, codegen_1._)`new RegExp`;
  function usePattern({ gen, it: { opts } }, pattern2) {
    const u = opts.unicodeRegExp ? "u" : "";
    const { regExp } = opts.code;
    const rx = regExp(pattern2, u);
    return gen.scopeValue("pattern", {
      key: rx.toString(),
      ref: rx,
      code: (0, codegen_1._)`${regExp.code === "new RegExp" ? newRegExp : (0, util_2.useFunc)(gen, regExp)}(${pattern2}, ${u})`
    });
  }
  code.usePattern = usePattern;
  function validateArray(cxt) {
    const { gen, data, keyword: keyword2, it } = cxt;
    const valid = gen.name("valid");
    if (it.allErrors) {
      const validArr = gen.let("valid", true);
      validateItems(() => gen.assign(validArr, false));
      return validArr;
    }
    gen.var(valid, true);
    validateItems(() => gen.break());
    return valid;
    function validateItems(notValid) {
      const len = gen.const("len", (0, codegen_1._)`${data}.length`);
      gen.forRange("i", 0, len, (i) => {
        cxt.subschema({
          keyword: keyword2,
          dataProp: i,
          dataPropType: util_1.Type.Num
        }, valid);
        gen.if((0, codegen_1.not)(valid), notValid);
      });
    }
  }
  code.validateArray = validateArray;
  function validateUnion(cxt) {
    const { gen, schema: schema2, keyword: keyword2, it } = cxt;
    if (!Array.isArray(schema2))
      throw new Error("ajv implementation error");
    const alwaysValid = schema2.some((sch) => (0, util_1.alwaysValidSchema)(it, sch));
    if (alwaysValid && !it.opts.unevaluated)
      return;
    const valid = gen.let("valid", false);
    const schValid = gen.name("_valid");
    gen.block(() => schema2.forEach((_sch, i) => {
      const schCxt = cxt.subschema({
        keyword: keyword2,
        schemaProp: i,
        compositeRule: true
      }, schValid);
      gen.assign(valid, (0, codegen_1._)`${valid} || ${schValid}`);
      const merged = cxt.mergeValidEvaluated(schCxt, schValid);
      if (!merged)
        gen.if((0, codegen_1.not)(valid));
    }));
    cxt.result(valid, () => cxt.reset(), () => cxt.error(true));
  }
  code.validateUnion = validateUnion;
  return code;
}
var hasRequiredKeyword;
function requireKeyword() {
  if (hasRequiredKeyword) return keyword;
  hasRequiredKeyword = 1;
  Object.defineProperty(keyword, "__esModule", { value: true });
  keyword.validateKeywordUsage = keyword.validSchemaType = keyword.funcKeywordCode = keyword.macroKeywordCode = void 0;
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const names_1 = /* @__PURE__ */ requireNames();
  const code_1 = /* @__PURE__ */ requireCode();
  const errors_1 = /* @__PURE__ */ requireErrors$1();
  function macroKeywordCode(cxt, def2) {
    const { gen, keyword: keyword2, schema: schema2, parentSchema, it } = cxt;
    const macroSchema = def2.macro.call(it.self, schema2, parentSchema, it);
    const schemaRef = useKeyword(gen, keyword2, macroSchema);
    if (it.opts.validateSchema !== false)
      it.self.validateSchema(macroSchema, true);
    const valid = gen.name("valid");
    cxt.subschema({
      schema: macroSchema,
      schemaPath: codegen_1.nil,
      errSchemaPath: `${it.errSchemaPath}/${keyword2}`,
      topSchemaRef: schemaRef,
      compositeRule: true
    }, valid);
    cxt.pass(valid, () => cxt.error(true));
  }
  keyword.macroKeywordCode = macroKeywordCode;
  function funcKeywordCode(cxt, def2) {
    var _a2;
    const { gen, keyword: keyword2, schema: schema2, parentSchema, $data, it } = cxt;
    checkAsyncKeyword(it, def2);
    const validate2 = !$data && def2.compile ? def2.compile.call(it.self, schema2, parentSchema, it) : def2.validate;
    const validateRef = useKeyword(gen, keyword2, validate2);
    const valid = gen.let("valid");
    cxt.block$data(valid, validateKeyword);
    cxt.ok((_a2 = def2.valid) !== null && _a2 !== void 0 ? _a2 : valid);
    function validateKeyword() {
      if (def2.errors === false) {
        assignValid();
        if (def2.modifying)
          modifyData(cxt);
        reportErrs(() => cxt.error());
      } else {
        const ruleErrs = def2.async ? validateAsync() : validateSync();
        if (def2.modifying)
          modifyData(cxt);
        reportErrs(() => addErrs(cxt, ruleErrs));
      }
    }
    function validateAsync() {
      const ruleErrs = gen.let("ruleErrs", null);
      gen.try(() => assignValid((0, codegen_1._)`await `), (e) => gen.assign(valid, false).if((0, codegen_1._)`${e} instanceof ${it.ValidationError}`, () => gen.assign(ruleErrs, (0, codegen_1._)`${e}.errors`), () => gen.throw(e)));
      return ruleErrs;
    }
    function validateSync() {
      const validateErrs = (0, codegen_1._)`${validateRef}.errors`;
      gen.assign(validateErrs, null);
      assignValid(codegen_1.nil);
      return validateErrs;
    }
    function assignValid(_await = def2.async ? (0, codegen_1._)`await ` : codegen_1.nil) {
      const passCxt = it.opts.passContext ? names_1.default.this : names_1.default.self;
      const passSchema = !("compile" in def2 && !$data || def2.schema === false);
      gen.assign(valid, (0, codegen_1._)`${_await}${(0, code_1.callValidateCode)(cxt, validateRef, passCxt, passSchema)}`, def2.modifying);
    }
    function reportErrs(errors2) {
      var _a3;
      gen.if((0, codegen_1.not)((_a3 = def2.valid) !== null && _a3 !== void 0 ? _a3 : valid), errors2);
    }
  }
  keyword.funcKeywordCode = funcKeywordCode;
  function modifyData(cxt) {
    const { gen, data, it } = cxt;
    gen.if(it.parentData, () => gen.assign(data, (0, codegen_1._)`${it.parentData}[${it.parentDataProperty}]`));
  }
  function addErrs(cxt, errs) {
    const { gen } = cxt;
    gen.if((0, codegen_1._)`Array.isArray(${errs})`, () => {
      gen.assign(names_1.default.vErrors, (0, codegen_1._)`${names_1.default.vErrors} === null ? ${errs} : ${names_1.default.vErrors}.concat(${errs})`).assign(names_1.default.errors, (0, codegen_1._)`${names_1.default.vErrors}.length`);
      (0, errors_1.extendErrors)(cxt);
    }, () => cxt.error());
  }
  function checkAsyncKeyword({ schemaEnv }, def2) {
    if (def2.async && !schemaEnv.$async)
      throw new Error("async keyword in sync schema");
  }
  function useKeyword(gen, keyword2, result) {
    if (result === void 0)
      throw new Error(`keyword "${keyword2}" failed to compile`);
    return gen.scopeValue("keyword", typeof result == "function" ? { ref: result } : { ref: result, code: (0, codegen_1.stringify)(result) });
  }
  function validSchemaType(schema2, schemaType, allowUndefined = false) {
    return !schemaType.length || schemaType.some((st) => st === "array" ? Array.isArray(schema2) : st === "object" ? schema2 && typeof schema2 == "object" && !Array.isArray(schema2) : typeof schema2 == st || allowUndefined && typeof schema2 == "undefined");
  }
  keyword.validSchemaType = validSchemaType;
  function validateKeywordUsage({ schema: schema2, opts, self: self2, errSchemaPath }, def2, keyword2) {
    if (Array.isArray(def2.keyword) ? !def2.keyword.includes(keyword2) : def2.keyword !== keyword2) {
      throw new Error("ajv implementation error");
    }
    const deps = def2.dependencies;
    if (deps === null || deps === void 0 ? void 0 : deps.some((kwd) => !Object.prototype.hasOwnProperty.call(schema2, kwd))) {
      throw new Error(`parent schema must have dependencies of ${keyword2}: ${deps.join(",")}`);
    }
    if (def2.validateSchema) {
      const valid = def2.validateSchema(schema2[keyword2]);
      if (!valid) {
        const msg = `keyword "${keyword2}" value is invalid at path "${errSchemaPath}": ` + self2.errorsText(def2.validateSchema.errors);
        if (opts.validateSchema === "log")
          self2.logger.error(msg);
        else
          throw new Error(msg);
      }
    }
  }
  keyword.validateKeywordUsage = validateKeywordUsage;
  return keyword;
}
var subschema = {};
var hasRequiredSubschema;
function requireSubschema() {
  if (hasRequiredSubschema) return subschema;
  hasRequiredSubschema = 1;
  Object.defineProperty(subschema, "__esModule", { value: true });
  subschema.extendSubschemaMode = subschema.extendSubschemaData = subschema.getSubschema = void 0;
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  function getSubschema(it, { keyword: keyword2, schemaProp, schema: schema2, schemaPath, errSchemaPath, topSchemaRef }) {
    if (keyword2 !== void 0 && schema2 !== void 0) {
      throw new Error('both "keyword" and "schema" passed, only one allowed');
    }
    if (keyword2 !== void 0) {
      const sch = it.schema[keyword2];
      return schemaProp === void 0 ? {
        schema: sch,
        schemaPath: (0, codegen_1._)`${it.schemaPath}${(0, codegen_1.getProperty)(keyword2)}`,
        errSchemaPath: `${it.errSchemaPath}/${keyword2}`
      } : {
        schema: sch[schemaProp],
        schemaPath: (0, codegen_1._)`${it.schemaPath}${(0, codegen_1.getProperty)(keyword2)}${(0, codegen_1.getProperty)(schemaProp)}`,
        errSchemaPath: `${it.errSchemaPath}/${keyword2}/${(0, util_1.escapeFragment)(schemaProp)}`
      };
    }
    if (schema2 !== void 0) {
      if (schemaPath === void 0 || errSchemaPath === void 0 || topSchemaRef === void 0) {
        throw new Error('"schemaPath", "errSchemaPath" and "topSchemaRef" are required with "schema"');
      }
      return {
        schema: schema2,
        schemaPath,
        topSchemaRef,
        errSchemaPath
      };
    }
    throw new Error('either "keyword" or "schema" must be passed');
  }
  subschema.getSubschema = getSubschema;
  function extendSubschemaData(subschema2, it, { dataProp, dataPropType: dpType, data, dataTypes, propertyName }) {
    if (data !== void 0 && dataProp !== void 0) {
      throw new Error('both "data" and "dataProp" passed, only one allowed');
    }
    const { gen } = it;
    if (dataProp !== void 0) {
      const { errorPath, dataPathArr, opts } = it;
      const nextData = gen.let("data", (0, codegen_1._)`${it.data}${(0, codegen_1.getProperty)(dataProp)}`, true);
      dataContextProps(nextData);
      subschema2.errorPath = (0, codegen_1.str)`${errorPath}${(0, util_1.getErrorPath)(dataProp, dpType, opts.jsPropertySyntax)}`;
      subschema2.parentDataProperty = (0, codegen_1._)`${dataProp}`;
      subschema2.dataPathArr = [...dataPathArr, subschema2.parentDataProperty];
    }
    if (data !== void 0) {
      const nextData = data instanceof codegen_1.Name ? data : gen.let("data", data, true);
      dataContextProps(nextData);
      if (propertyName !== void 0)
        subschema2.propertyName = propertyName;
    }
    if (dataTypes)
      subschema2.dataTypes = dataTypes;
    function dataContextProps(_nextData) {
      subschema2.data = _nextData;
      subschema2.dataLevel = it.dataLevel + 1;
      subschema2.dataTypes = [];
      it.definedProperties = /* @__PURE__ */ new Set();
      subschema2.parentData = it.data;
      subschema2.dataNames = [...it.dataNames, _nextData];
    }
  }
  subschema.extendSubschemaData = extendSubschemaData;
  function extendSubschemaMode(subschema2, { jtdDiscriminator, jtdMetadata, compositeRule, createErrors, allErrors }) {
    if (compositeRule !== void 0)
      subschema2.compositeRule = compositeRule;
    if (createErrors !== void 0)
      subschema2.createErrors = createErrors;
    if (allErrors !== void 0)
      subschema2.allErrors = allErrors;
    subschema2.jtdDiscriminator = jtdDiscriminator;
    subschema2.jtdMetadata = jtdMetadata;
  }
  subschema.extendSubschemaMode = extendSubschemaMode;
  return subschema;
}
var resolve = {};
var fastDeepEqual;
var hasRequiredFastDeepEqual;
function requireFastDeepEqual() {
  if (hasRequiredFastDeepEqual) return fastDeepEqual;
  hasRequiredFastDeepEqual = 1;
  fastDeepEqual = function equal2(a, b) {
    if (a === b) return true;
    if (a && b && typeof a == "object" && typeof b == "object") {
      if (a.constructor !== b.constructor) return false;
      var length, i, keys;
      if (Array.isArray(a)) {
        length = a.length;
        if (length != b.length) return false;
        for (i = length; i-- !== 0; )
          if (!equal2(a[i], b[i])) return false;
        return true;
      }
      if (a.constructor === RegExp) return a.source === b.source && a.flags === b.flags;
      if (a.valueOf !== Object.prototype.valueOf) return a.valueOf() === b.valueOf();
      if (a.toString !== Object.prototype.toString) return a.toString() === b.toString();
      keys = Object.keys(a);
      length = keys.length;
      if (length !== Object.keys(b).length) return false;
      for (i = length; i-- !== 0; )
        if (!Object.prototype.hasOwnProperty.call(b, keys[i])) return false;
      for (i = length; i-- !== 0; ) {
        var key = keys[i];
        if (!equal2(a[key], b[key])) return false;
      }
      return true;
    }
    return a !== a && b !== b;
  };
  return fastDeepEqual;
}
var jsonSchemaTraverse = { exports: {} };
var hasRequiredJsonSchemaTraverse;
function requireJsonSchemaTraverse() {
  if (hasRequiredJsonSchemaTraverse) return jsonSchemaTraverse.exports;
  hasRequiredJsonSchemaTraverse = 1;
  var traverse = jsonSchemaTraverse.exports = function(schema2, opts, cb) {
    if (typeof opts == "function") {
      cb = opts;
      opts = {};
    }
    cb = opts.cb || cb;
    var pre = typeof cb == "function" ? cb : cb.pre || function() {
    };
    var post = cb.post || function() {
    };
    _traverse(opts, pre, post, schema2, "", schema2);
  };
  traverse.keywords = {
    additionalItems: true,
    items: true,
    contains: true,
    additionalProperties: true,
    propertyNames: true,
    not: true,
    if: true,
    then: true,
    else: true
  };
  traverse.arrayKeywords = {
    items: true,
    allOf: true,
    anyOf: true,
    oneOf: true
  };
  traverse.propsKeywords = {
    $defs: true,
    definitions: true,
    properties: true,
    patternProperties: true,
    dependencies: true
  };
  traverse.skipKeywords = {
    default: true,
    enum: true,
    const: true,
    required: true,
    maximum: true,
    minimum: true,
    exclusiveMaximum: true,
    exclusiveMinimum: true,
    multipleOf: true,
    maxLength: true,
    minLength: true,
    pattern: true,
    format: true,
    maxItems: true,
    minItems: true,
    uniqueItems: true,
    maxProperties: true,
    minProperties: true
  };
  function _traverse(opts, pre, post, schema2, jsonPtr, rootSchema, parentJsonPtr, parentKeyword, parentSchema, keyIndex) {
    if (schema2 && typeof schema2 == "object" && !Array.isArray(schema2)) {
      pre(schema2, jsonPtr, rootSchema, parentJsonPtr, parentKeyword, parentSchema, keyIndex);
      for (var key in schema2) {
        var sch = schema2[key];
        if (Array.isArray(sch)) {
          if (key in traverse.arrayKeywords) {
            for (var i = 0; i < sch.length; i++)
              _traverse(opts, pre, post, sch[i], jsonPtr + "/" + key + "/" + i, rootSchema, jsonPtr, key, schema2, i);
          }
        } else if (key in traverse.propsKeywords) {
          if (sch && typeof sch == "object") {
            for (var prop in sch)
              _traverse(opts, pre, post, sch[prop], jsonPtr + "/" + key + "/" + escapeJsonPtr(prop), rootSchema, jsonPtr, key, schema2, prop);
          }
        } else if (key in traverse.keywords || opts.allKeys && !(key in traverse.skipKeywords)) {
          _traverse(opts, pre, post, sch, jsonPtr + "/" + key, rootSchema, jsonPtr, key, schema2);
        }
      }
      post(schema2, jsonPtr, rootSchema, parentJsonPtr, parentKeyword, parentSchema, keyIndex);
    }
  }
  function escapeJsonPtr(str2) {
    return str2.replace(/~/g, "~0").replace(/\//g, "~1");
  }
  return jsonSchemaTraverse.exports;
}
var hasRequiredResolve;
function requireResolve() {
  if (hasRequiredResolve) return resolve;
  hasRequiredResolve = 1;
  Object.defineProperty(resolve, "__esModule", { value: true });
  resolve.getSchemaRefs = resolve.resolveUrl = resolve.normalizeId = resolve._getFullPath = resolve.getFullPath = resolve.inlineRef = void 0;
  const util_1 = /* @__PURE__ */ requireUtil();
  const equal2 = requireFastDeepEqual();
  const traverse = requireJsonSchemaTraverse();
  const SIMPLE_INLINED = /* @__PURE__ */ new Set([
    "type",
    "format",
    "pattern",
    "maxLength",
    "minLength",
    "maxProperties",
    "minProperties",
    "maxItems",
    "minItems",
    "maximum",
    "minimum",
    "uniqueItems",
    "multipleOf",
    "required",
    "enum",
    "const"
  ]);
  function inlineRef(schema2, limit = true) {
    if (typeof schema2 == "boolean")
      return true;
    if (limit === true)
      return !hasRef(schema2);
    if (!limit)
      return false;
    return countKeys(schema2) <= limit;
  }
  resolve.inlineRef = inlineRef;
  const REF_KEYWORDS = /* @__PURE__ */ new Set([
    "$ref",
    "$recursiveRef",
    "$recursiveAnchor",
    "$dynamicRef",
    "$dynamicAnchor"
  ]);
  function hasRef(schema2) {
    for (const key in schema2) {
      if (REF_KEYWORDS.has(key))
        return true;
      const sch = schema2[key];
      if (Array.isArray(sch) && sch.some(hasRef))
        return true;
      if (typeof sch == "object" && hasRef(sch))
        return true;
    }
    return false;
  }
  function countKeys(schema2) {
    let count = 0;
    for (const key in schema2) {
      if (key === "$ref")
        return Infinity;
      count++;
      if (SIMPLE_INLINED.has(key))
        continue;
      if (typeof schema2[key] == "object") {
        (0, util_1.eachItem)(schema2[key], (sch) => count += countKeys(sch));
      }
      if (count === Infinity)
        return Infinity;
    }
    return count;
  }
  function getFullPath(resolver, id2 = "", normalize) {
    if (normalize !== false)
      id2 = normalizeId(id2);
    const p = resolver.parse(id2);
    return _getFullPath(resolver, p);
  }
  resolve.getFullPath = getFullPath;
  function _getFullPath(resolver, p) {
    const serialized = resolver.serialize(p);
    return serialized.split("#")[0] + "#";
  }
  resolve._getFullPath = _getFullPath;
  const TRAILING_SLASH_HASH = /#\/?$/;
  function normalizeId(id2) {
    return id2 ? id2.replace(TRAILING_SLASH_HASH, "") : "";
  }
  resolve.normalizeId = normalizeId;
  function resolveUrl(resolver, baseId, id2) {
    id2 = normalizeId(id2);
    return resolver.resolve(baseId, id2);
  }
  resolve.resolveUrl = resolveUrl;
  const ANCHOR = /^[a-z_][-a-z0-9._]*$/i;
  function getSchemaRefs(schema2, baseId) {
    if (typeof schema2 == "boolean")
      return {};
    const { schemaId, uriResolver } = this.opts;
    const schId = normalizeId(schema2[schemaId] || baseId);
    const baseIds = { "": schId };
    const pathPrefix = getFullPath(uriResolver, schId, false);
    const localRefs = {};
    const schemaRefs = /* @__PURE__ */ new Set();
    traverse(schema2, { allKeys: true }, (sch, jsonPtr, _, parentJsonPtr) => {
      if (parentJsonPtr === void 0)
        return;
      const fullPath = pathPrefix + jsonPtr;
      let innerBaseId = baseIds[parentJsonPtr];
      if (typeof sch[schemaId] == "string")
        innerBaseId = addRef.call(this, sch[schemaId]);
      addAnchor.call(this, sch.$anchor);
      addAnchor.call(this, sch.$dynamicAnchor);
      baseIds[jsonPtr] = innerBaseId;
      function addRef(ref2) {
        const _resolve = this.opts.uriResolver.resolve;
        ref2 = normalizeId(innerBaseId ? _resolve(innerBaseId, ref2) : ref2);
        if (schemaRefs.has(ref2))
          throw ambiguos(ref2);
        schemaRefs.add(ref2);
        let schOrRef = this.refs[ref2];
        if (typeof schOrRef == "string")
          schOrRef = this.refs[schOrRef];
        if (typeof schOrRef == "object") {
          checkAmbiguosRef(sch, schOrRef.schema, ref2);
        } else if (ref2 !== normalizeId(fullPath)) {
          if (ref2[0] === "#") {
            checkAmbiguosRef(sch, localRefs[ref2], ref2);
            localRefs[ref2] = sch;
          } else {
            this.refs[ref2] = fullPath;
          }
        }
        return ref2;
      }
      function addAnchor(anchor) {
        if (typeof anchor == "string") {
          if (!ANCHOR.test(anchor))
            throw new Error(`invalid anchor "${anchor}"`);
          addRef.call(this, `#${anchor}`);
        }
      }
    });
    return localRefs;
    function checkAmbiguosRef(sch1, sch2, ref2) {
      if (sch2 !== void 0 && !equal2(sch1, sch2))
        throw ambiguos(ref2);
    }
    function ambiguos(ref2) {
      return new Error(`reference "${ref2}" resolves to more than one schema`);
    }
  }
  resolve.getSchemaRefs = getSchemaRefs;
  return resolve;
}
var hasRequiredValidate;
function requireValidate() {
  if (hasRequiredValidate) return validate$1;
  hasRequiredValidate = 1;
  Object.defineProperty(validate$1, "__esModule", { value: true });
  validate$1.getData = validate$1.KeywordCxt = validate$1.validateFunctionCode = void 0;
  const boolSchema_1 = /* @__PURE__ */ requireBoolSchema();
  const dataType_1 = /* @__PURE__ */ requireDataType();
  const applicability_1 = /* @__PURE__ */ requireApplicability();
  const dataType_2 = /* @__PURE__ */ requireDataType();
  const defaults_1 = /* @__PURE__ */ requireDefaults();
  const keyword_1 = /* @__PURE__ */ requireKeyword();
  const subschema_1 = /* @__PURE__ */ requireSubschema();
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const names_1 = /* @__PURE__ */ requireNames();
  const resolve_1 = /* @__PURE__ */ requireResolve();
  const util_1 = /* @__PURE__ */ requireUtil();
  const errors_1 = /* @__PURE__ */ requireErrors$1();
  function validateFunctionCode(it) {
    if (isSchemaObj(it)) {
      checkKeywords(it);
      if (schemaCxtHasRules(it)) {
        topSchemaObjCode(it);
        return;
      }
    }
    validateFunction(it, () => (0, boolSchema_1.topBoolOrEmptySchema)(it));
  }
  validate$1.validateFunctionCode = validateFunctionCode;
  function validateFunction({ gen, validateName, schema: schema2, schemaEnv, opts }, body) {
    if (opts.code.es5) {
      gen.func(validateName, (0, codegen_1._)`${names_1.default.data}, ${names_1.default.valCxt}`, schemaEnv.$async, () => {
        gen.code((0, codegen_1._)`"use strict"; ${funcSourceUrl(schema2, opts)}`);
        destructureValCxtES5(gen, opts);
        gen.code(body);
      });
    } else {
      gen.func(validateName, (0, codegen_1._)`${names_1.default.data}, ${destructureValCxt(opts)}`, schemaEnv.$async, () => gen.code(funcSourceUrl(schema2, opts)).code(body));
    }
  }
  function destructureValCxt(opts) {
    return (0, codegen_1._)`{${names_1.default.instancePath}="", ${names_1.default.parentData}, ${names_1.default.parentDataProperty}, ${names_1.default.rootData}=${names_1.default.data}${opts.dynamicRef ? (0, codegen_1._)`, ${names_1.default.dynamicAnchors}={}` : codegen_1.nil}}={}`;
  }
  function destructureValCxtES5(gen, opts) {
    gen.if(names_1.default.valCxt, () => {
      gen.var(names_1.default.instancePath, (0, codegen_1._)`${names_1.default.valCxt}.${names_1.default.instancePath}`);
      gen.var(names_1.default.parentData, (0, codegen_1._)`${names_1.default.valCxt}.${names_1.default.parentData}`);
      gen.var(names_1.default.parentDataProperty, (0, codegen_1._)`${names_1.default.valCxt}.${names_1.default.parentDataProperty}`);
      gen.var(names_1.default.rootData, (0, codegen_1._)`${names_1.default.valCxt}.${names_1.default.rootData}`);
      if (opts.dynamicRef)
        gen.var(names_1.default.dynamicAnchors, (0, codegen_1._)`${names_1.default.valCxt}.${names_1.default.dynamicAnchors}`);
    }, () => {
      gen.var(names_1.default.instancePath, (0, codegen_1._)`""`);
      gen.var(names_1.default.parentData, (0, codegen_1._)`undefined`);
      gen.var(names_1.default.parentDataProperty, (0, codegen_1._)`undefined`);
      gen.var(names_1.default.rootData, names_1.default.data);
      if (opts.dynamicRef)
        gen.var(names_1.default.dynamicAnchors, (0, codegen_1._)`{}`);
    });
  }
  function topSchemaObjCode(it) {
    const { schema: schema2, opts, gen } = it;
    validateFunction(it, () => {
      if (opts.$comment && schema2.$comment)
        commentKeyword(it);
      checkNoDefault(it);
      gen.let(names_1.default.vErrors, null);
      gen.let(names_1.default.errors, 0);
      if (opts.unevaluated)
        resetEvaluated(it);
      typeAndKeywords(it);
      returnResults(it);
    });
    return;
  }
  function resetEvaluated(it) {
    const { gen, validateName } = it;
    it.evaluated = gen.const("evaluated", (0, codegen_1._)`${validateName}.evaluated`);
    gen.if((0, codegen_1._)`${it.evaluated}.dynamicProps`, () => gen.assign((0, codegen_1._)`${it.evaluated}.props`, (0, codegen_1._)`undefined`));
    gen.if((0, codegen_1._)`${it.evaluated}.dynamicItems`, () => gen.assign((0, codegen_1._)`${it.evaluated}.items`, (0, codegen_1._)`undefined`));
  }
  function funcSourceUrl(schema2, opts) {
    const schId = typeof schema2 == "object" && schema2[opts.schemaId];
    return schId && (opts.code.source || opts.code.process) ? (0, codegen_1._)`/*# sourceURL=${schId} */` : codegen_1.nil;
  }
  function subschemaCode(it, valid) {
    if (isSchemaObj(it)) {
      checkKeywords(it);
      if (schemaCxtHasRules(it)) {
        subSchemaObjCode(it, valid);
        return;
      }
    }
    (0, boolSchema_1.boolOrEmptySchema)(it, valid);
  }
  function schemaCxtHasRules({ schema: schema2, self: self2 }) {
    if (typeof schema2 == "boolean")
      return !schema2;
    for (const key in schema2)
      if (self2.RULES.all[key])
        return true;
    return false;
  }
  function isSchemaObj(it) {
    return typeof it.schema != "boolean";
  }
  function subSchemaObjCode(it, valid) {
    const { schema: schema2, gen, opts } = it;
    if (opts.$comment && schema2.$comment)
      commentKeyword(it);
    updateContext(it);
    checkAsyncSchema(it);
    const errsCount = gen.const("_errs", names_1.default.errors);
    typeAndKeywords(it, errsCount);
    gen.var(valid, (0, codegen_1._)`${errsCount} === ${names_1.default.errors}`);
  }
  function checkKeywords(it) {
    (0, util_1.checkUnknownRules)(it);
    checkRefsAndKeywords(it);
  }
  function typeAndKeywords(it, errsCount) {
    if (it.opts.jtd)
      return schemaKeywords(it, [], false, errsCount);
    const types2 = (0, dataType_1.getSchemaTypes)(it.schema);
    const checkedTypes = (0, dataType_1.coerceAndCheckDataType)(it, types2);
    schemaKeywords(it, types2, !checkedTypes, errsCount);
  }
  function checkRefsAndKeywords(it) {
    const { schema: schema2, errSchemaPath, opts, self: self2 } = it;
    if (schema2.$ref && opts.ignoreKeywordsWithRef && (0, util_1.schemaHasRulesButRef)(schema2, self2.RULES)) {
      self2.logger.warn(`$ref: keywords ignored in schema at path "${errSchemaPath}"`);
    }
  }
  function checkNoDefault(it) {
    const { schema: schema2, opts } = it;
    if (schema2.default !== void 0 && opts.useDefaults && opts.strictSchema) {
      (0, util_1.checkStrictMode)(it, "default is ignored in the schema root");
    }
  }
  function updateContext(it) {
    const schId = it.schema[it.opts.schemaId];
    if (schId)
      it.baseId = (0, resolve_1.resolveUrl)(it.opts.uriResolver, it.baseId, schId);
  }
  function checkAsyncSchema(it) {
    if (it.schema.$async && !it.schemaEnv.$async)
      throw new Error("async schema in sync schema");
  }
  function commentKeyword({ gen, schemaEnv, schema: schema2, errSchemaPath, opts }) {
    const msg = schema2.$comment;
    if (opts.$comment === true) {
      gen.code((0, codegen_1._)`${names_1.default.self}.logger.log(${msg})`);
    } else if (typeof opts.$comment == "function") {
      const schemaPath = (0, codegen_1.str)`${errSchemaPath}/$comment`;
      const rootName = gen.scopeValue("root", { ref: schemaEnv.root });
      gen.code((0, codegen_1._)`${names_1.default.self}.opts.$comment(${msg}, ${schemaPath}, ${rootName}.schema)`);
    }
  }
  function returnResults(it) {
    const { gen, schemaEnv, validateName, ValidationError, opts } = it;
    if (schemaEnv.$async) {
      gen.if((0, codegen_1._)`${names_1.default.errors} === 0`, () => gen.return(names_1.default.data), () => gen.throw((0, codegen_1._)`new ${ValidationError}(${names_1.default.vErrors})`));
    } else {
      gen.assign((0, codegen_1._)`${validateName}.errors`, names_1.default.vErrors);
      if (opts.unevaluated)
        assignEvaluated(it);
      gen.return((0, codegen_1._)`${names_1.default.errors} === 0`);
    }
  }
  function assignEvaluated({ gen, evaluated, props, items: items2 }) {
    if (props instanceof codegen_1.Name)
      gen.assign((0, codegen_1._)`${evaluated}.props`, props);
    if (items2 instanceof codegen_1.Name)
      gen.assign((0, codegen_1._)`${evaluated}.items`, items2);
  }
  function schemaKeywords(it, types2, typeErrors, errsCount) {
    const { gen, schema: schema2, data, allErrors, opts, self: self2 } = it;
    const { RULES } = self2;
    if (schema2.$ref && (opts.ignoreKeywordsWithRef || !(0, util_1.schemaHasRulesButRef)(schema2, RULES))) {
      gen.block(() => keywordCode(it, "$ref", RULES.all.$ref.definition));
      return;
    }
    if (!opts.jtd)
      checkStrictTypes(it, types2);
    gen.block(() => {
      for (const group of RULES.rules)
        groupKeywords(group);
      groupKeywords(RULES.post);
    });
    function groupKeywords(group) {
      if (!(0, applicability_1.shouldUseGroup)(schema2, group))
        return;
      if (group.type) {
        gen.if((0, dataType_2.checkDataType)(group.type, data, opts.strictNumbers));
        iterateKeywords(it, group);
        if (types2.length === 1 && types2[0] === group.type && typeErrors) {
          gen.else();
          (0, dataType_2.reportTypeError)(it);
        }
        gen.endIf();
      } else {
        iterateKeywords(it, group);
      }
      if (!allErrors)
        gen.if((0, codegen_1._)`${names_1.default.errors} === ${errsCount || 0}`);
    }
  }
  function iterateKeywords(it, group) {
    const { gen, schema: schema2, opts: { useDefaults } } = it;
    if (useDefaults)
      (0, defaults_1.assignDefaults)(it, group.type);
    gen.block(() => {
      for (const rule of group.rules) {
        if ((0, applicability_1.shouldUseRule)(schema2, rule)) {
          keywordCode(it, rule.keyword, rule.definition, group.type);
        }
      }
    });
  }
  function checkStrictTypes(it, types2) {
    if (it.schemaEnv.meta || !it.opts.strictTypes)
      return;
    checkContextTypes(it, types2);
    if (!it.opts.allowUnionTypes)
      checkMultipleTypes(it, types2);
    checkKeywordTypes(it, it.dataTypes);
  }
  function checkContextTypes(it, types2) {
    if (!types2.length)
      return;
    if (!it.dataTypes.length) {
      it.dataTypes = types2;
      return;
    }
    types2.forEach((t) => {
      if (!includesType(it.dataTypes, t)) {
        strictTypesError(it, `type "${t}" not allowed by context "${it.dataTypes.join(",")}"`);
      }
    });
    narrowSchemaTypes(it, types2);
  }
  function checkMultipleTypes(it, ts) {
    if (ts.length > 1 && !(ts.length === 2 && ts.includes("null"))) {
      strictTypesError(it, "use allowUnionTypes to allow union type keyword");
    }
  }
  function checkKeywordTypes(it, ts) {
    const rules2 = it.self.RULES.all;
    for (const keyword2 in rules2) {
      const rule = rules2[keyword2];
      if (typeof rule == "object" && (0, applicability_1.shouldUseRule)(it.schema, rule)) {
        const { type: type2 } = rule.definition;
        if (type2.length && !type2.some((t) => hasApplicableType(ts, t))) {
          strictTypesError(it, `missing type "${type2.join(",")}" for keyword "${keyword2}"`);
        }
      }
    }
  }
  function hasApplicableType(schTs, kwdT) {
    return schTs.includes(kwdT) || kwdT === "number" && schTs.includes("integer");
  }
  function includesType(ts, t) {
    return ts.includes(t) || t === "integer" && ts.includes("number");
  }
  function narrowSchemaTypes(it, withTypes) {
    const ts = [];
    for (const t of it.dataTypes) {
      if (includesType(withTypes, t))
        ts.push(t);
      else if (withTypes.includes("integer") && t === "number")
        ts.push("integer");
    }
    it.dataTypes = ts;
  }
  function strictTypesError(it, msg) {
    const schemaPath = it.schemaEnv.baseId + it.errSchemaPath;
    msg += ` at "${schemaPath}" (strictTypes)`;
    (0, util_1.checkStrictMode)(it, msg, it.opts.strictTypes);
  }
  class KeywordCxt {
    constructor(it, def2, keyword2) {
      (0, keyword_1.validateKeywordUsage)(it, def2, keyword2);
      this.gen = it.gen;
      this.allErrors = it.allErrors;
      this.keyword = keyword2;
      this.data = it.data;
      this.schema = it.schema[keyword2];
      this.$data = def2.$data && it.opts.$data && this.schema && this.schema.$data;
      this.schemaValue = (0, util_1.schemaRefOrVal)(it, this.schema, keyword2, this.$data);
      this.schemaType = def2.schemaType;
      this.parentSchema = it.schema;
      this.params = {};
      this.it = it;
      this.def = def2;
      if (this.$data) {
        this.schemaCode = it.gen.const("vSchema", getData(this.$data, it));
      } else {
        this.schemaCode = this.schemaValue;
        if (!(0, keyword_1.validSchemaType)(this.schema, def2.schemaType, def2.allowUndefined)) {
          throw new Error(`${keyword2} value must be ${JSON.stringify(def2.schemaType)}`);
        }
      }
      if ("code" in def2 ? def2.trackErrors : def2.errors !== false) {
        this.errsCount = it.gen.const("_errs", names_1.default.errors);
      }
    }
    result(condition, successAction, failAction) {
      this.failResult((0, codegen_1.not)(condition), successAction, failAction);
    }
    failResult(condition, successAction, failAction) {
      this.gen.if(condition);
      if (failAction)
        failAction();
      else
        this.error();
      if (successAction) {
        this.gen.else();
        successAction();
        if (this.allErrors)
          this.gen.endIf();
      } else {
        if (this.allErrors)
          this.gen.endIf();
        else
          this.gen.else();
      }
    }
    pass(condition, failAction) {
      this.failResult((0, codegen_1.not)(condition), void 0, failAction);
    }
    fail(condition) {
      if (condition === void 0) {
        this.error();
        if (!this.allErrors)
          this.gen.if(false);
        return;
      }
      this.gen.if(condition);
      this.error();
      if (this.allErrors)
        this.gen.endIf();
      else
        this.gen.else();
    }
    fail$data(condition) {
      if (!this.$data)
        return this.fail(condition);
      const { schemaCode } = this;
      this.fail((0, codegen_1._)`${schemaCode} !== undefined && (${(0, codegen_1.or)(this.invalid$data(), condition)})`);
    }
    error(append, errorParams, errorPaths) {
      if (errorParams) {
        this.setParams(errorParams);
        this._error(append, errorPaths);
        this.setParams({});
        return;
      }
      this._error(append, errorPaths);
    }
    _error(append, errorPaths) {
      (append ? errors_1.reportExtraError : errors_1.reportError)(this, this.def.error, errorPaths);
    }
    $dataError() {
      (0, errors_1.reportError)(this, this.def.$dataError || errors_1.keyword$DataError);
    }
    reset() {
      if (this.errsCount === void 0)
        throw new Error('add "trackErrors" to keyword definition');
      (0, errors_1.resetErrorsCount)(this.gen, this.errsCount);
    }
    ok(cond) {
      if (!this.allErrors)
        this.gen.if(cond);
    }
    setParams(obj, assign) {
      if (assign)
        Object.assign(this.params, obj);
      else
        this.params = obj;
    }
    block$data(valid, codeBlock, $dataValid = codegen_1.nil) {
      this.gen.block(() => {
        this.check$data(valid, $dataValid);
        codeBlock();
      });
    }
    check$data(valid = codegen_1.nil, $dataValid = codegen_1.nil) {
      if (!this.$data)
        return;
      const { gen, schemaCode, schemaType, def: def2 } = this;
      gen.if((0, codegen_1.or)((0, codegen_1._)`${schemaCode} === undefined`, $dataValid));
      if (valid !== codegen_1.nil)
        gen.assign(valid, true);
      if (schemaType.length || def2.validateSchema) {
        gen.elseIf(this.invalid$data());
        this.$dataError();
        if (valid !== codegen_1.nil)
          gen.assign(valid, false);
      }
      gen.else();
    }
    invalid$data() {
      const { gen, schemaCode, schemaType, def: def2, it } = this;
      return (0, codegen_1.or)(wrong$DataType(), invalid$DataSchema());
      function wrong$DataType() {
        if (schemaType.length) {
          if (!(schemaCode instanceof codegen_1.Name))
            throw new Error("ajv implementation error");
          const st = Array.isArray(schemaType) ? schemaType : [schemaType];
          return (0, codegen_1._)`${(0, dataType_2.checkDataTypes)(st, schemaCode, it.opts.strictNumbers, dataType_2.DataType.Wrong)}`;
        }
        return codegen_1.nil;
      }
      function invalid$DataSchema() {
        if (def2.validateSchema) {
          const validateSchemaRef = gen.scopeValue("validate$data", { ref: def2.validateSchema });
          return (0, codegen_1._)`!${validateSchemaRef}(${schemaCode})`;
        }
        return codegen_1.nil;
      }
    }
    subschema(appl, valid) {
      const subschema2 = (0, subschema_1.getSubschema)(this.it, appl);
      (0, subschema_1.extendSubschemaData)(subschema2, this.it, appl);
      (0, subschema_1.extendSubschemaMode)(subschema2, appl);
      const nextContext = { ...this.it, ...subschema2, items: void 0, props: void 0 };
      subschemaCode(nextContext, valid);
      return nextContext;
    }
    mergeEvaluated(schemaCxt, toName) {
      const { it, gen } = this;
      if (!it.opts.unevaluated)
        return;
      if (it.props !== true && schemaCxt.props !== void 0) {
        it.props = util_1.mergeEvaluated.props(gen, schemaCxt.props, it.props, toName);
      }
      if (it.items !== true && schemaCxt.items !== void 0) {
        it.items = util_1.mergeEvaluated.items(gen, schemaCxt.items, it.items, toName);
      }
    }
    mergeValidEvaluated(schemaCxt, valid) {
      const { it, gen } = this;
      if (it.opts.unevaluated && (it.props !== true || it.items !== true)) {
        gen.if(valid, () => this.mergeEvaluated(schemaCxt, codegen_1.Name));
        return true;
      }
    }
  }
  validate$1.KeywordCxt = KeywordCxt;
  function keywordCode(it, keyword2, def2, ruleType) {
    const cxt = new KeywordCxt(it, def2, keyword2);
    if ("code" in def2) {
      def2.code(cxt, ruleType);
    } else if (cxt.$data && def2.validate) {
      (0, keyword_1.funcKeywordCode)(cxt, def2);
    } else if ("macro" in def2) {
      (0, keyword_1.macroKeywordCode)(cxt, def2);
    } else if (def2.compile || def2.validate) {
      (0, keyword_1.funcKeywordCode)(cxt, def2);
    }
  }
  const JSON_POINTER = /^\/(?:[^~]|~0|~1)*$/;
  const RELATIVE_JSON_POINTER = /^([0-9]+)(#|\/(?:[^~]|~0|~1)*)?$/;
  function getData($data, { dataLevel, dataNames, dataPathArr }) {
    let jsonPointer;
    let data;
    if ($data === "")
      return names_1.default.rootData;
    if ($data[0] === "/") {
      if (!JSON_POINTER.test($data))
        throw new Error(`Invalid JSON-pointer: ${$data}`);
      jsonPointer = $data;
      data = names_1.default.rootData;
    } else {
      const matches = RELATIVE_JSON_POINTER.exec($data);
      if (!matches)
        throw new Error(`Invalid JSON-pointer: ${$data}`);
      const up = +matches[1];
      jsonPointer = matches[2];
      if (jsonPointer === "#") {
        if (up >= dataLevel)
          throw new Error(errorMsg("property/index", up));
        return dataPathArr[dataLevel - up];
      }
      if (up > dataLevel)
        throw new Error(errorMsg("data", up));
      data = dataNames[dataLevel - up];
      if (!jsonPointer)
        return data;
    }
    let expr = data;
    const segments = jsonPointer.split("/");
    for (const segment of segments) {
      if (segment) {
        data = (0, codegen_1._)`${data}${(0, codegen_1.getProperty)((0, util_1.unescapeJsonPointer)(segment))}`;
        expr = (0, codegen_1._)`${expr} && ${data}`;
      }
    }
    return expr;
    function errorMsg(pointerType, up) {
      return `Cannot access ${pointerType} ${up} levels up, current level is ${dataLevel}`;
    }
  }
  validate$1.getData = getData;
  return validate$1;
}
var validation_error = {};
var hasRequiredValidation_error;
function requireValidation_error() {
  if (hasRequiredValidation_error) return validation_error;
  hasRequiredValidation_error = 1;
  Object.defineProperty(validation_error, "__esModule", { value: true });
  class ValidationError extends Error {
    constructor(errors2) {
      super("validation failed");
      this.errors = errors2;
      this.ajv = this.validation = true;
    }
  }
  validation_error.default = ValidationError;
  return validation_error;
}
var ref_error = {};
var hasRequiredRef_error;
function requireRef_error() {
  if (hasRequiredRef_error) return ref_error;
  hasRequiredRef_error = 1;
  Object.defineProperty(ref_error, "__esModule", { value: true });
  const resolve_1 = /* @__PURE__ */ requireResolve();
  class MissingRefError extends Error {
    constructor(resolver, baseId, ref2, msg) {
      super(msg || `can't resolve reference ${ref2} from id ${baseId}`);
      this.missingRef = (0, resolve_1.resolveUrl)(resolver, baseId, ref2);
      this.missingSchema = (0, resolve_1.normalizeId)((0, resolve_1.getFullPath)(resolver, this.missingRef));
    }
  }
  ref_error.default = MissingRefError;
  return ref_error;
}
var compile = {};
var hasRequiredCompile;
function requireCompile() {
  if (hasRequiredCompile) return compile;
  hasRequiredCompile = 1;
  Object.defineProperty(compile, "__esModule", { value: true });
  compile.resolveSchema = compile.getCompilingSchema = compile.resolveRef = compile.compileSchema = compile.SchemaEnv = void 0;
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const validation_error_1 = /* @__PURE__ */ requireValidation_error();
  const names_1 = /* @__PURE__ */ requireNames();
  const resolve_1 = /* @__PURE__ */ requireResolve();
  const util_1 = /* @__PURE__ */ requireUtil();
  const validate_1 = /* @__PURE__ */ requireValidate();
  class SchemaEnv {
    constructor(env) {
      var _a2;
      this.refs = {};
      this.dynamicAnchors = {};
      let schema2;
      if (typeof env.schema == "object")
        schema2 = env.schema;
      this.schema = env.schema;
      this.schemaId = env.schemaId;
      this.root = env.root || this;
      this.baseId = (_a2 = env.baseId) !== null && _a2 !== void 0 ? _a2 : (0, resolve_1.normalizeId)(schema2 === null || schema2 === void 0 ? void 0 : schema2[env.schemaId || "$id"]);
      this.schemaPath = env.schemaPath;
      this.localRefs = env.localRefs;
      this.meta = env.meta;
      this.$async = schema2 === null || schema2 === void 0 ? void 0 : schema2.$async;
      this.refs = {};
    }
  }
  compile.SchemaEnv = SchemaEnv;
  function compileSchema(sch) {
    const _sch = getCompilingSchema.call(this, sch);
    if (_sch)
      return _sch;
    const rootId = (0, resolve_1.getFullPath)(this.opts.uriResolver, sch.root.baseId);
    const { es5, lines } = this.opts.code;
    const { ownProperties } = this.opts;
    const gen = new codegen_1.CodeGen(this.scope, { es5, lines, ownProperties });
    let _ValidationError;
    if (sch.$async) {
      _ValidationError = gen.scopeValue("Error", {
        ref: validation_error_1.default,
        code: (0, codegen_1._)`require("ajv/dist/runtime/validation_error").default`
      });
    }
    const validateName = gen.scopeName("validate");
    sch.validateName = validateName;
    const schemaCxt = {
      gen,
      allErrors: this.opts.allErrors,
      data: names_1.default.data,
      parentData: names_1.default.parentData,
      parentDataProperty: names_1.default.parentDataProperty,
      dataNames: [names_1.default.data],
      dataPathArr: [codegen_1.nil],
      // TODO can its length be used as dataLevel if nil is removed?
      dataLevel: 0,
      dataTypes: [],
      definedProperties: /* @__PURE__ */ new Set(),
      topSchemaRef: gen.scopeValue("schema", this.opts.code.source === true ? { ref: sch.schema, code: (0, codegen_1.stringify)(sch.schema) } : { ref: sch.schema }),
      validateName,
      ValidationError: _ValidationError,
      schema: sch.schema,
      schemaEnv: sch,
      rootId,
      baseId: sch.baseId || rootId,
      schemaPath: codegen_1.nil,
      errSchemaPath: sch.schemaPath || (this.opts.jtd ? "" : "#"),
      errorPath: (0, codegen_1._)`""`,
      opts: this.opts,
      self: this
    };
    let sourceCode;
    try {
      this._compilations.add(sch);
      (0, validate_1.validateFunctionCode)(schemaCxt);
      gen.optimize(this.opts.code.optimize);
      const validateCode = gen.toString();
      sourceCode = `${gen.scopeRefs(names_1.default.scope)}return ${validateCode}`;
      if (this.opts.code.process)
        sourceCode = this.opts.code.process(sourceCode, sch);
      const makeValidate = new Function(`${names_1.default.self}`, `${names_1.default.scope}`, sourceCode);
      const validate2 = makeValidate(this, this.scope.get());
      this.scope.value(validateName, { ref: validate2 });
      validate2.errors = null;
      validate2.schema = sch.schema;
      validate2.schemaEnv = sch;
      if (sch.$async)
        validate2.$async = true;
      if (this.opts.code.source === true) {
        validate2.source = { validateName, validateCode, scopeValues: gen._values };
      }
      if (this.opts.unevaluated) {
        const { props, items: items2 } = schemaCxt;
        validate2.evaluated = {
          props: props instanceof codegen_1.Name ? void 0 : props,
          items: items2 instanceof codegen_1.Name ? void 0 : items2,
          dynamicProps: props instanceof codegen_1.Name,
          dynamicItems: items2 instanceof codegen_1.Name
        };
        if (validate2.source)
          validate2.source.evaluated = (0, codegen_1.stringify)(validate2.evaluated);
      }
      sch.validate = validate2;
      return sch;
    } catch (e) {
      delete sch.validate;
      delete sch.validateName;
      if (sourceCode)
        this.logger.error("Error compiling schema, function code:", sourceCode);
      throw e;
    } finally {
      this._compilations.delete(sch);
    }
  }
  compile.compileSchema = compileSchema;
  function resolveRef(root, baseId, ref2) {
    var _a2;
    ref2 = (0, resolve_1.resolveUrl)(this.opts.uriResolver, baseId, ref2);
    const schOrFunc = root.refs[ref2];
    if (schOrFunc)
      return schOrFunc;
    let _sch = resolve2.call(this, root, ref2);
    if (_sch === void 0) {
      const schema2 = (_a2 = root.localRefs) === null || _a2 === void 0 ? void 0 : _a2[ref2];
      const { schemaId } = this.opts;
      if (schema2)
        _sch = new SchemaEnv({ schema: schema2, schemaId, root, baseId });
    }
    if (_sch === void 0)
      return;
    return root.refs[ref2] = inlineOrCompile.call(this, _sch);
  }
  compile.resolveRef = resolveRef;
  function inlineOrCompile(sch) {
    if ((0, resolve_1.inlineRef)(sch.schema, this.opts.inlineRefs))
      return sch.schema;
    return sch.validate ? sch : compileSchema.call(this, sch);
  }
  function getCompilingSchema(schEnv) {
    for (const sch of this._compilations) {
      if (sameSchemaEnv(sch, schEnv))
        return sch;
    }
  }
  compile.getCompilingSchema = getCompilingSchema;
  function sameSchemaEnv(s1, s2) {
    return s1.schema === s2.schema && s1.root === s2.root && s1.baseId === s2.baseId;
  }
  function resolve2(root, ref2) {
    let sch;
    while (typeof (sch = this.refs[ref2]) == "string")
      ref2 = sch;
    return sch || this.schemas[ref2] || resolveSchema.call(this, root, ref2);
  }
  function resolveSchema(root, ref2) {
    const p = this.opts.uriResolver.parse(ref2);
    const refPath = (0, resolve_1._getFullPath)(this.opts.uriResolver, p);
    let baseId = (0, resolve_1.getFullPath)(this.opts.uriResolver, root.baseId, void 0);
    if (Object.keys(root.schema).length > 0 && refPath === baseId) {
      return getJsonPointer.call(this, p, root);
    }
    const id2 = (0, resolve_1.normalizeId)(refPath);
    const schOrRef = this.refs[id2] || this.schemas[id2];
    if (typeof schOrRef == "string") {
      const sch = resolveSchema.call(this, root, schOrRef);
      if (typeof (sch === null || sch === void 0 ? void 0 : sch.schema) !== "object")
        return;
      return getJsonPointer.call(this, p, sch);
    }
    if (typeof (schOrRef === null || schOrRef === void 0 ? void 0 : schOrRef.schema) !== "object")
      return;
    if (!schOrRef.validate)
      compileSchema.call(this, schOrRef);
    if (id2 === (0, resolve_1.normalizeId)(ref2)) {
      const { schema: schema2 } = schOrRef;
      const { schemaId } = this.opts;
      const schId = schema2[schemaId];
      if (schId)
        baseId = (0, resolve_1.resolveUrl)(this.opts.uriResolver, baseId, schId);
      return new SchemaEnv({ schema: schema2, schemaId, root, baseId });
    }
    return getJsonPointer.call(this, p, schOrRef);
  }
  compile.resolveSchema = resolveSchema;
  const PREVENT_SCOPE_CHANGE = /* @__PURE__ */ new Set([
    "properties",
    "patternProperties",
    "enum",
    "dependencies",
    "definitions"
  ]);
  function getJsonPointer(parsedRef, { baseId, schema: schema2, root }) {
    var _a2;
    if (((_a2 = parsedRef.fragment) === null || _a2 === void 0 ? void 0 : _a2[0]) !== "/")
      return;
    for (const part of parsedRef.fragment.slice(1).split("/")) {
      if (typeof schema2 === "boolean")
        return;
      const partSchema = schema2[(0, util_1.unescapeFragment)(part)];
      if (partSchema === void 0)
        return;
      schema2 = partSchema;
      const schId = typeof schema2 === "object" && schema2[this.opts.schemaId];
      if (!PREVENT_SCOPE_CHANGE.has(part) && schId) {
        baseId = (0, resolve_1.resolveUrl)(this.opts.uriResolver, baseId, schId);
      }
    }
    let env;
    if (typeof schema2 != "boolean" && schema2.$ref && !(0, util_1.schemaHasRulesButRef)(schema2, this.RULES)) {
      const $ref = (0, resolve_1.resolveUrl)(this.opts.uriResolver, baseId, schema2.$ref);
      env = resolveSchema.call(this, root, $ref);
    }
    const { schemaId } = this.opts;
    env = env || new SchemaEnv({ schema: schema2, schemaId, root, baseId });
    if (env.schema !== env.root.schema)
      return env;
    return void 0;
  }
  return compile;
}
const $id$8 = "https://raw.githubusercontent.com/ajv-validator/ajv/master/lib/refs/data.json#";
const description = "Meta-schema for $data reference (JSON AnySchema extension proposal)";
const type$8 = "object";
const required$1 = ["$data"];
const properties$9 = { "$data": { "type": "string", "anyOf": [{ "format": "relative-json-pointer" }, { "format": "json-pointer" }] } };
const additionalProperties$1 = false;
const require$$9 = {
  $id: $id$8,
  description,
  type: type$8,
  required: required$1,
  properties: properties$9,
  additionalProperties: additionalProperties$1
};
var uri = {};
var fastUri = { exports: {} };
var utils;
var hasRequiredUtils;
function requireUtils() {
  if (hasRequiredUtils) return utils;
  hasRequiredUtils = 1;
  const isUUID = RegExp.prototype.test.bind(/^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/iu);
  const isIPv4 = RegExp.prototype.test.bind(/^(?:(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]\d|\d)\.){3}(?:25[0-5]|2[0-4]\d|1\d{2}|[1-9]\d|\d)$/u);
  const isPort = RegExp.prototype.test.bind(/^\d*$/u);
  const isHexPair = RegExp.prototype.test.bind(/^[\da-f]{2}$/iu);
  const isUnreserved = RegExp.prototype.test.bind(/^[\da-z\-._~]$/iu);
  const isPathCharacter = RegExp.prototype.test.bind(/^[A-Za-z0-9\-._~!$&'()*+,;=:@/]$/u);
  const isQueryFragmentCharacter = RegExp.prototype.test.bind(/^[A-Za-z0-9\-._~!$&'()*+,;=:@/?]$/u);
  const isUserinfoCharacter = RegExp.prototype.test.bind(/^[A-Za-z0-9\-._~!$&'()*+,;=:]$/u);
  const BYTE_HEX = new Array(256);
  {
    const HEX_DIGITS = "0123456789ABCDEF";
    for (let i = 0; i < 256; i++) {
      BYTE_HEX[i] = "%" + HEX_DIGITS[i >> 4] + HEX_DIGITS[i & 15];
    }
  }
  function percentEncodeNonAscii(cp) {
    if (cp < 2048) {
      return BYTE_HEX[192 | cp >> 6] + BYTE_HEX[128 | cp & 63];
    }
    if (cp < 65536) {
      return BYTE_HEX[224 | cp >> 12] + BYTE_HEX[128 | cp >> 6 & 63] + BYTE_HEX[128 | cp & 63];
    }
    return BYTE_HEX[240 | cp >> 18] + BYTE_HEX[128 | cp >> 12 & 63] + BYTE_HEX[128 | cp >> 6 & 63] + BYTE_HEX[128 | cp & 63];
  }
  function stringArrayToHexStripped(input) {
    let acc = "";
    let code2 = 0;
    let i = 0;
    for (i = 0; i < input.length; i++) {
      code2 = input[i].charCodeAt(0);
      if (code2 === 48) {
        continue;
      }
      if (!(code2 >= 48 && code2 <= 57 || code2 >= 65 && code2 <= 70 || code2 >= 97 && code2 <= 102)) {
        return "";
      }
      acc += input[i];
      break;
    }
    for (i += 1; i < input.length; i++) {
      code2 = input[i].charCodeAt(0);
      if (!(code2 >= 48 && code2 <= 57 || code2 >= 65 && code2 <= 70 || code2 >= 97 && code2 <= 102)) {
        return "";
      }
      acc += input[i];
    }
    return acc;
  }
  const isHextet = RegExp.prototype.test.bind(/^[\dA-Fa-f]{1,4}$/);
  const isIPvFuture = RegExp.prototype.test.bind(/^[vV][\dA-Fa-f]+\.[A-Za-z\d\-._~!$&'()*+,;=:]+$/);
  const isZoneCharacter = RegExp.prototype.test.bind(/^[A-Za-z\d\-._~]$/);
  const nonSimpleDomain = RegExp.prototype.test.bind(/[^!"$&'()*+,\-.;=_`a-z{}~]/u);
  function isZoneIdentifier(zone) {
    if (zone.length === 0) return false;
    for (let i = 0; i < zone.length; i++) {
      if (isZoneCharacter(zone[i])) continue;
      if (zone[i] === "%" && i + 2 < zone.length && isHexPair(zone.slice(i + 1, i + 3))) {
        i += 2;
        continue;
      }
      return false;
    }
    return true;
  }
  function compressIPv6ZeroRun(hextets) {
    let bestStart = -1;
    let bestLength = 0;
    let runStart = -1;
    let runLength = 0;
    for (let i = 0; i < hextets.length; i++) {
      if (hextets[i] === "0") {
        if (runStart === -1) runStart = i;
        runLength++;
        if (runLength > bestLength) {
          bestLength = runLength;
          bestStart = runStart;
        }
      } else {
        runStart = -1;
        runLength = 0;
      }
    }
    if (bestLength < 2) return hextets.join(":");
    const head = hextets.slice(0, bestStart).join(":");
    const tail = hextets.slice(bestStart + bestLength).join(":");
    return head + "::" + tail;
  }
  function normalizeIPv6Address(input) {
    const compression = input.indexOf("::");
    if (compression !== -1 && input.indexOf("::", compression + 1) !== -1) return void 0;
    const left = compression === -1 ? input.split(":") : input.slice(0, compression).split(":");
    const right = compression === -1 ? [] : input.slice(compression + 2).split(":");
    if (compression !== -1) {
      if (left.length === 1 && left[0] === "") left.length = 0;
      if (right.length === 1 && right[0] === "") right.length = 0;
    }
    const parts = left.concat(right);
    let hextetCount = 0;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      if (part === "") return void 0;
      if (part.indexOf(".") !== -1) {
        if (i !== parts.length - 1 || compression !== -1 && right.length === 0 || !isIPv4(part)) return void 0;
        hextetCount += 2;
        continue;
      }
      if (!isHextet(part)) return void 0;
      parts[i] = parseInt(part, 16).toString(16);
      hextetCount++;
    }
    if (compression === -1) {
      if (hextetCount !== 8) return void 0;
      return compressIPv6ZeroRun(parts);
    }
    if (hextetCount >= 8) return void 0;
    const expanded = parts.slice(0, left.length);
    for (let i = hextetCount; i < 8; i++) expanded.push("0");
    for (let i = left.length; i < parts.length; i++) expanded.push(parts[i]);
    return compressIPv6ZeroRun(expanded);
  }
  function normalizeIPv6(host) {
    const bracketed = host[0] === "[" && host[host.length - 1] === "]";
    const hasBracket = host[0] === "[" || host[host.length - 1] === "]";
    if (hasBracket && !bracketed) return { host, isIPV6: false, error: true };
    let input = bracketed ? host.slice(1, -1) : host;
    if (bracketed && isIPvFuture(input)) {
      input = input.toLowerCase();
      return { host: `[${input}]`, escapedHost: input, isIPV6: false, isIPVFuture: true };
    }
    if (findToken(input, ":") < 2) {
      return { host, isIPV6: false, error: bracketed };
    }
    let zoneIdentifier = "";
    const zoneSeparator = input.indexOf("%");
    if (zoneSeparator !== -1) {
      const separatorLength = input.slice(zoneSeparator, zoneSeparator + 3).toLowerCase() === "%25" ? 3 : 1;
      zoneIdentifier = input.slice(zoneSeparator + separatorLength);
      if (!isZoneIdentifier(zoneIdentifier)) return { host, isIPV6: false, error: true };
      input = input.slice(0, zoneSeparator);
    }
    const address = normalizeIPv6Address(input);
    if (address === void 0) return { host, isIPV6: false, error: true };
    return {
      host: address + (zoneIdentifier ? "%" + zoneIdentifier : ""),
      escapedHost: address + (zoneIdentifier ? "%25" + zoneIdentifier : ""),
      isIPV6: true
    };
  }
  function findToken(str2, token) {
    let ind = 0;
    for (let i = 0; i < str2.length; i++) {
      if (str2[i] === token) ind++;
    }
    return ind;
  }
  function removeDotSegments(path2) {
    let input = path2;
    const output = [];
    let nextSlash = -1;
    let len = 0;
    while (len = input.length) {
      if (len === 1) {
        if (input === ".") {
          break;
        } else if (input === "/") {
          output.push("/");
          break;
        } else {
          output.push(input);
          break;
        }
      } else if (len === 2) {
        if (input[0] === ".") {
          if (input[1] === ".") {
            break;
          } else if (input[1] === "/") {
            input = input.slice(2);
            continue;
          }
        } else if (input[0] === "/") {
          if (input[1] === "." || input[1] === "/") {
            output.push("/");
            break;
          }
        }
      } else if (len === 3) {
        if (input === "/..") {
          if (output.length !== 0) {
            output.pop();
          }
          output.push("/");
          break;
        }
      }
      if (input[0] === ".") {
        if (input[1] === ".") {
          if (input[2] === "/") {
            input = input.slice(3);
            continue;
          }
        } else if (input[1] === "/") {
          input = input.slice(2);
          continue;
        }
      } else if (input[0] === "/") {
        if (input[1] === ".") {
          if (input[2] === "/") {
            input = input.slice(2);
            continue;
          } else if (input[2] === ".") {
            if (input[3] === "/") {
              input = input.slice(3);
              if (output.length !== 0) {
                output.pop();
              }
              continue;
            }
          }
        }
      }
      if ((nextSlash = input.indexOf("/", 1)) === -1) {
        output.push(input);
        break;
      } else {
        output.push(input.slice(0, nextSlash));
        input = input.slice(nextSlash);
      }
    }
    return output.join("");
  }
  function removeDotSegmentsRelative(path2) {
    if (path2 === "" || path2[0] === "/") {
      return removeDotSegments(path2);
    }
    const segments = path2.split("/");
    const last = segments.length - 1;
    const output = [];
    let trailingDirectory = false;
    for (let i = 0; i <= last; i++) {
      const segment = segments[i];
      if (segment === "." || segment === "..") {
        if (segment === "..") {
          if (output.length !== 0 && output[output.length - 1] !== "..") {
            output.pop();
          } else {
            output.push("..");
          }
        }
        trailingDirectory = i === last;
      } else {
        output.push(segment);
      }
    }
    if (trailingDirectory && output[output.length - 1] !== "..") {
      output.push("");
    }
    if (output.length === 0 || output[0] === "" || output[0].includes(":")) {
      output.unshift(".");
    }
    return output.join("/");
  }
  const HOST_DELIMS = { "@": "%40", "/": "%2F", "?": "%3F", "#": "%23", ":": "%3A" };
  const HOST_DELIM_RE = /[@/?#:]/g;
  const HOST_DELIM_NO_COLON_RE = /[@/?#]/g;
  function reescapeHostDelimiters(host, isIP) {
    const re = isIP ? HOST_DELIM_NO_COLON_RE : HOST_DELIM_RE;
    re.lastIndex = 0;
    return host.replace(re, (ch) => HOST_DELIMS[ch]);
  }
  function normalizePercentEncoding(input, decodeUnreserved = false) {
    if (input.indexOf("%") === -1) {
      return input;
    }
    let output = "";
    for (let i = 0; i < input.length; i++) {
      if (input[i] === "%" && i + 2 < input.length) {
        const hex = input.slice(i + 1, i + 3);
        if (isHexPair(hex)) {
          const normalizedHex = hex.toUpperCase();
          const decoded = String.fromCharCode(parseInt(normalizedHex, 16));
          if (decodeUnreserved && isUnreserved(decoded)) {
            output += decoded;
          } else {
            output += "%" + normalizedHex;
          }
          i += 2;
          continue;
        }
      }
      output += input[i];
    }
    return output;
  }
  function normalizePathEncoding(input) {
    let output = "";
    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (ch === "%" && i + 2 < input.length) {
        const hex = input.slice(i + 1, i + 3);
        if (isHexPair(hex)) {
          const normalizedHex = hex.toUpperCase();
          const decoded = String.fromCharCode(parseInt(normalizedHex, 16));
          if (decoded !== "." && isUnreserved(decoded)) {
            output += decoded;
          } else {
            output += "%" + normalizedHex;
          }
          i += 2;
          continue;
        }
      }
      if (isPathCharacter(ch)) {
        output += ch;
      } else {
        const code2 = input.charCodeAt(i);
        if (code2 < 128) {
          output += isEscapeSafe(code2) ? ch : BYTE_HEX[code2];
        } else if (code2 < 55296 || code2 > 57343) {
          output += percentEncodeNonAscii(code2);
        } else if (code2 <= 56319 && i + 1 < input.length) {
          const low = input.charCodeAt(i + 1);
          if (low >= 56320 && low <= 57343) {
            output += percentEncodeNonAscii(65536 + (code2 - 55296 << 10) + (low - 56320));
            i++;
          } else {
            output += percentEncodeNonAscii(65533);
          }
        } else {
          output += percentEncodeNonAscii(65533);
        }
      }
    }
    return output;
  }
  function serializePathEncoding(input, pathNoScheme = false) {
    let output = "";
    let firstSegment = pathNoScheme && input[0] !== "/";
    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (ch === "%" && i + 2 < input.length) {
        const hex = input.slice(i + 1, i + 3);
        if (isHexPair(hex)) {
          output += "%" + hex.toUpperCase();
          i += 2;
          continue;
        }
      }
      if (ch === "/") {
        firstSegment = false;
      }
      if (isPathCharacter(ch) && (ch !== ":" || !firstSegment)) {
        output += ch;
      } else {
        const code2 = input.charCodeAt(i);
        if (code2 < 128) {
          output += BYTE_HEX[code2];
        } else if (code2 < 55296 || code2 > 57343) {
          output += percentEncodeNonAscii(code2);
        } else if (code2 <= 56319 && i + 1 < input.length) {
          const low = input.charCodeAt(i + 1);
          if (low >= 56320 && low <= 57343) {
            output += percentEncodeNonAscii(65536 + (code2 - 55296 << 10) + (low - 56320));
            i++;
          } else {
            output += percentEncodeNonAscii(65533);
          }
        } else {
          output += percentEncodeNonAscii(65533);
        }
      }
    }
    return output;
  }
  function encodeComponent(input, isAllowed) {
    let output = "";
    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (ch === "%" && i + 2 < input.length) {
        const hex = input.slice(i + 1, i + 3);
        if (isHexPair(hex)) {
          output += "%" + hex.toUpperCase();
          i += 2;
          continue;
        }
      }
      if (isAllowed(ch)) {
        output += ch;
      } else {
        const code2 = input.charCodeAt(i);
        if (code2 < 128) {
          output += BYTE_HEX[code2];
        } else if (code2 < 55296 || code2 > 57343) {
          output += percentEncodeNonAscii(code2);
        } else if (code2 <= 56319 && i + 1 < input.length) {
          const low = input.charCodeAt(i + 1);
          if (low >= 56320 && low <= 57343) {
            output += percentEncodeNonAscii(65536 + (code2 - 55296 << 10) + (low - 56320));
            i++;
          } else {
            output += percentEncodeNonAscii(65533);
          }
        } else {
          output += percentEncodeNonAscii(65533);
        }
      }
    }
    return output;
  }
  function encodeUserinfo(input) {
    return encodeComponent(input, isUserinfoCharacter);
  }
  function encodeQuery(input) {
    return encodeComponent(input, isQueryFragmentCharacter);
  }
  function encodeFragment(input) {
    return encodeComponent(input, isQueryFragmentCharacter);
  }
  function isEscapeSafe(cp) {
    return cp >= 48 && cp <= 57 || cp >= 65 && cp <= 90 || cp >= 97 && cp <= 122 || cp === 42 || cp === 43 || cp === 45 || cp === 46 || cp === 47 || cp === 64 || cp === 95;
  }
  function normalizeQueryFragmentEncoding(input) {
    let output = "";
    for (let i = 0; i < input.length; i++) {
      const ch = input[i];
      if (ch === "%" && i + 2 < input.length) {
        const hex = input.slice(i + 1, i + 3);
        if (isHexPair(hex)) {
          const normalizedHex = hex.toUpperCase();
          const decoded = String.fromCharCode(parseInt(normalizedHex, 16));
          if (isUnreserved(decoded)) {
            output += decoded;
          } else {
            output += "%" + normalizedHex;
          }
          i += 2;
          continue;
        }
      }
      if (isQueryFragmentCharacter(ch)) {
        output += ch;
      } else {
        const code2 = input.charCodeAt(i);
        if (code2 < 128) {
          output += isEscapeSafe(code2) ? ch : BYTE_HEX[code2];
        } else if (code2 < 55296 || code2 > 57343) {
          output += percentEncodeNonAscii(code2);
        } else if (code2 <= 56319 && i + 1 < input.length) {
          const low = input.charCodeAt(i + 1);
          if (low >= 56320 && low <= 57343) {
            output += percentEncodeNonAscii(65536 + (code2 - 55296 << 10) + (low - 56320));
            i++;
          } else {
            output += percentEncodeNonAscii(65533);
          }
        } else {
          output += percentEncodeNonAscii(65533);
        }
      }
    }
    return output;
  }
  function escapePreservingEscapes(input) {
    let output = "";
    for (let i = 0; i < input.length; i++) {
      if (input[i] === "%" && i + 2 < input.length) {
        const hex = input.slice(i + 1, i + 3);
        if (isHexPair(hex)) {
          output += "%" + hex.toUpperCase();
          i += 2;
          continue;
        }
      }
      output += escape(input[i]);
    }
    return output;
  }
  function recomposeAuthority(component) {
    const uriTokens = [];
    if (component.userinfo !== void 0) {
      uriTokens.push(encodeUserinfo(component.userinfo));
      uriTokens.push("@");
    }
    if (component.host !== void 0) {
      let host = component.host;
      if (!isIPv4(host)) {
        let ipV6res = normalizeIPv6(host);
        if (ipV6res.isIPV6 !== true && ipV6res.isIPVFuture !== true) {
          host = normalizePercentEncoding(host, true);
          ipV6res = normalizeIPv6(host);
        }
        if (ipV6res.isIPV6 === true || ipV6res.isIPVFuture === true) {
          host = `[${ipV6res.escapedHost}]`;
        } else {
          host = reescapeHostDelimiters(host, false);
        }
      }
      uriTokens.push(host);
    }
    if (typeof component.port === "number" || typeof component.port === "string") {
      const port = String(component.port);
      if (!isPort(port)) {
        throw new TypeError("URI port is malformed.");
      }
      uriTokens.push(":");
      uriTokens.push(port);
    }
    return uriTokens.length ? uriTokens.join("") : void 0;
  }
  utils = {
    nonSimpleDomain,
    recomposeAuthority,
    reescapeHostDelimiters,
    normalizePercentEncoding,
    normalizePathEncoding,
    serializePathEncoding,
    normalizeQueryFragmentEncoding,
    encodeUserinfo,
    encodeQuery,
    encodeFragment,
    escapePreservingEscapes,
    removeDotSegments,
    removeDotSegmentsRelative,
    isIPv4,
    isUUID,
    normalizeIPv6,
    stringArrayToHexStripped
  };
  return utils;
}
var schemes;
var hasRequiredSchemes;
function requireSchemes() {
  if (hasRequiredSchemes) return schemes;
  hasRequiredSchemes = 1;
  const { isUUID } = requireUtils();
  const URN_REG = /^([\da-z][\d\-a-z]{0,31}):((?:[\w!$'()*+,\-./:;=@]|%[\da-f]{2})+)$/iu;
  const supportedSchemeNames = (
    /** @type {const} */
    [
      "http",
      "https",
      "ws",
      "wss",
      "urn",
      "urn:uuid"
    ]
  );
  function isValidSchemeName(name2) {
    return supportedSchemeNames.indexOf(
      /** @type {*} */
      name2
    ) !== -1;
  }
  function wsIsSecure(wsComponent) {
    if (wsComponent.secure === true) {
      return true;
    } else if (wsComponent.secure === false) {
      return false;
    } else if (wsComponent.scheme) {
      return wsComponent.scheme.length === 3 && (wsComponent.scheme[0] === "w" || wsComponent.scheme[0] === "W") && (wsComponent.scheme[1] === "s" || wsComponent.scheme[1] === "S") && (wsComponent.scheme[2] === "s" || wsComponent.scheme[2] === "S");
    } else {
      return false;
    }
  }
  function httpParse(component) {
    if (!component.host) {
      component.error = component.error || "HTTP URIs must have a host.";
    }
    return component;
  }
  function httpSerialize(component) {
    const secure = String(component.scheme).toLowerCase() === "https";
    if (component.port === (secure ? 443 : 80) || component.port === "") {
      component.port = void 0;
    }
    if (!component.path) {
      component.path = "/";
    }
    return component;
  }
  function wsParse(wsComponent) {
    wsComponent.secure = wsIsSecure(wsComponent);
    wsComponent.resourceName = (wsComponent.path || "/") + (wsComponent.query ? "?" + wsComponent.query : "");
    wsComponent.path = void 0;
    wsComponent.query = void 0;
    return wsComponent;
  }
  function wsSerialize(wsComponent) {
    if (wsComponent.port === (wsIsSecure(wsComponent) ? 443 : 80) || wsComponent.port === "") {
      wsComponent.port = void 0;
    }
    if (typeof wsComponent.secure === "boolean") {
      wsComponent.scheme = wsComponent.secure ? "wss" : "ws";
      wsComponent.secure = void 0;
    }
    if (wsComponent.resourceName) {
      const queryIndex = wsComponent.resourceName.indexOf("?");
      const path2 = queryIndex === -1 ? wsComponent.resourceName : wsComponent.resourceName.slice(0, queryIndex);
      wsComponent.path = path2 && path2 !== "/" ? path2 : void 0;
      wsComponent.query = queryIndex === -1 ? void 0 : wsComponent.resourceName.slice(queryIndex + 1);
      wsComponent.resourceName = void 0;
    }
    wsComponent.fragment = void 0;
    return wsComponent;
  }
  function urnParse(urnComponent, options) {
    if (!urnComponent.path) {
      urnComponent.error = "URN can not be parsed";
      return urnComponent;
    }
    const matches = urnComponent.path.match(URN_REG);
    if (matches && matches[0] === urnComponent.path) {
      const scheme = options.scheme || urnComponent.scheme || "urn";
      urnComponent.nid = matches[1].toLowerCase();
      urnComponent.nss = matches[2];
      const urnScheme = `${scheme}:${options.nid || urnComponent.nid}`;
      const schemeHandler = getSchemeHandler(urnScheme);
      urnComponent.path = void 0;
      if (schemeHandler) {
        urnComponent = schemeHandler.parse(urnComponent, options);
      }
    } else {
      urnComponent.error = urnComponent.error || "URN can not be parsed.";
    }
    return urnComponent;
  }
  function urnSerialize(urnComponent, options) {
    if (urnComponent.nid === void 0) {
      throw new Error("URN without nid cannot be serialized");
    }
    const scheme = options.scheme || urnComponent.scheme || "urn";
    const nid = urnComponent.nid.toLowerCase();
    const urnScheme = `${scheme}:${options.nid || nid}`;
    const schemeHandler = getSchemeHandler(urnScheme);
    if (schemeHandler) {
      urnComponent = schemeHandler.serialize(urnComponent, options);
    }
    const uriComponent = urnComponent;
    const nss = urnComponent.nss;
    uriComponent.path = `${nid || options.nid}:${nss}`;
    options.skipEscape = true;
    return uriComponent;
  }
  function urnuuidParse(urnComponent, options) {
    const uuidComponent = urnComponent;
    uuidComponent.uuid = uuidComponent.nss;
    uuidComponent.nss = void 0;
    if (!options.tolerant && (!uuidComponent.uuid || !isUUID(uuidComponent.uuid))) {
      uuidComponent.error = uuidComponent.error || "UUID is not valid.";
    }
    return uuidComponent;
  }
  function urnuuidSerialize(uuidComponent) {
    const urnComponent = uuidComponent;
    urnComponent.nss = (uuidComponent.uuid || "").toLowerCase();
    return urnComponent;
  }
  const http = (
    /** @type {SchemeHandler} */
    {
      scheme: "http",
      domainHost: true,
      parse: httpParse,
      serialize: httpSerialize
    }
  );
  const https = (
    /** @type {SchemeHandler} */
    {
      scheme: "https",
      domainHost: http.domainHost,
      parse: httpParse,
      serialize: httpSerialize
    }
  );
  const ws = (
    /** @type {SchemeHandler} */
    {
      scheme: "ws",
      domainHost: true,
      parse: wsParse,
      serialize: wsSerialize
    }
  );
  const wss = (
    /** @type {SchemeHandler} */
    {
      scheme: "wss",
      domainHost: ws.domainHost,
      parse: ws.parse,
      serialize: ws.serialize
    }
  );
  const urn = (
    /** @type {SchemeHandler} */
    {
      scheme: "urn",
      parse: urnParse,
      serialize: urnSerialize,
      skipNormalize: true
    }
  );
  const urnuuid = (
    /** @type {SchemeHandler} */
    {
      scheme: "urn:uuid",
      parse: urnuuidParse,
      serialize: urnuuidSerialize,
      skipNormalize: true
    }
  );
  const SCHEMES = (
    /** @type {Record<SchemeName, SchemeHandler>} */
    {
      http,
      https,
      ws,
      wss,
      urn,
      "urn:uuid": urnuuid
    }
  );
  Object.setPrototypeOf(SCHEMES, null);
  function getSchemeHandler(scheme) {
    return scheme && (SCHEMES[
      /** @type {SchemeName} */
      scheme
    ] || SCHEMES[
      /** @type {SchemeName} */
      scheme.toLowerCase()
    ]) || void 0;
  }
  schemes = {
    wsIsSecure,
    SCHEMES,
    isValidSchemeName,
    getSchemeHandler
  };
  return schemes;
}
var hasRequiredFastUri;
function requireFastUri() {
  if (hasRequiredFastUri) return fastUri.exports;
  hasRequiredFastUri = 1;
  const { normalizeIPv6, removeDotSegments, removeDotSegmentsRelative, recomposeAuthority, normalizePercentEncoding, normalizePathEncoding, serializePathEncoding, normalizeQueryFragmentEncoding, encodeQuery, encodeFragment, reescapeHostDelimiters, isIPv4, nonSimpleDomain } = requireUtils();
  const { SCHEMES, getSchemeHandler } = requireSchemes();
  const VALID_SCHEME = /^[A-Za-z][A-Za-z0-9+.-]*$/u;
  const MALFORMED_SCHEME_ERROR = "URI scheme is malformed.";
  const MALFORMED_HOST_ERROR = "URI host is malformed.";
  const FORBIDDEN_DOMAIN_HOST_CHARACTER = /[\0-\x20"#/:<>?@[\\\]^`{|}\x7F]/u;
  function validateScheme(scheme) {
    const stringScheme = String(scheme);
    if (!VALID_SCHEME.test(stringScheme)) {
      throw new TypeError(MALFORMED_SCHEME_ERROR);
    }
    return stringScheme;
  }
  function normalize(uri2, options) {
    if (typeof uri2 === "string") {
      uri2 = /** @type {T} */
      normalizeString(uri2, options);
    } else if (typeof uri2 === "object") {
      uri2 = /** @type {T} */
      parse(serialize(uri2, options), options);
    }
    return uri2;
  }
  function resolve2(baseURI, relativeURI, options) {
    const schemelessOptions = options ? Object.assign({ scheme: "null" }, options) : { scheme: "null" };
    const {
      parsed: baseParsed,
      malformedAuthorityOrPort: baseMalformed,
      malformedPercentEncoding: baseMalformedPercentEncoding,
      malformedSchemeSpecific: baseMalformedSchemeSpecific,
      malformedHost: baseMalformedHost,
      malformedScheme: baseMalformedScheme
    } = parseWithStatus(baseURI, schemelessOptions);
    const {
      parsed: relativeParsed,
      malformedAuthorityOrPort: relativeMalformed,
      malformedPercentEncoding: relativeMalformedPercentEncoding,
      malformedSchemeSpecific: relativeMalformedSchemeSpecific,
      malformedHost: relativeMalformedHost,
      malformedScheme: relativeMalformedScheme
    } = parseWithStatus(relativeURI, schemelessOptions);
    if (baseMalformed || relativeMalformed || baseMalformedPercentEncoding || relativeMalformedPercentEncoding || baseMalformedSchemeSpecific || relativeMalformedSchemeSpecific || baseMalformedHost || relativeMalformedHost || baseMalformedScheme || relativeMalformedScheme) {
      throw new Error(baseParsed.error || relativeParsed.error || "URI is malformed.");
    }
    const resolved = resolveComponent(baseParsed, relativeParsed, schemelessOptions, true);
    const resolvedSchemeHandler = getSchemeHandler(options && options.scheme || resolved.scheme);
    const resolvedHost = resolved.host;
    const resolvedHostIsIP = resolvedHost !== void 0 && resolvedHost !== "" && (isIPv4(resolvedHost) || normalizeIPv6(resolvedHost).isIPV6);
    if (hasForbiddenDomainHost(resolved, options || {}, resolvedSchemeHandler, resolvedHostIsIP)) {
      throw new Error(MALFORMED_HOST_ERROR);
    }
    canonicalizeHost(resolved, options || {}, resolvedSchemeHandler, resolvedHostIsIP);
    const encodedASCIIHost = resolvedHost && resolvedHost.indexOf("%") !== -1 && !new RegExp("\\P{ASCII}", "u").test(resolvedHost);
    if (resolved.error && !encodedASCIIHost) {
      throw new Error(resolved.error);
    }
    schemelessOptions.skipEscape = true;
    return serialize(resolved, schemelessOptions);
  }
  function resolveComponent(base, relative, options, skipNormalization) {
    const target = {};
    if (!skipNormalization) {
      base = parse(serialize(base, options), options);
      relative = parse(serialize(relative, options), options);
    }
    options = options || {};
    if (!options.tolerant && relative.scheme) {
      target.scheme = relative.scheme;
      target.userinfo = relative.userinfo;
      target.host = relative.host;
      target.port = relative.port;
      target.path = removeDotSegments(relative.path || "");
      target.query = relative.query;
    } else {
      if (relative.userinfo !== void 0 || relative.host !== void 0 || relative.port !== void 0) {
        target.userinfo = relative.userinfo;
        target.host = relative.host;
        target.port = relative.port;
        target.path = removeDotSegments(relative.path || "");
        target.query = relative.query;
      } else {
        if (!relative.path) {
          target.path = base.path;
          if (relative.query !== void 0) {
            target.query = relative.query;
          } else {
            target.query = base.query;
          }
        } else {
          if (relative.path[0] === "/") {
            target.path = removeDotSegments(relative.path);
          } else {
            const baseHasAuthority = base.userinfo !== void 0 || base.host !== void 0 || base.port !== void 0;
            if (baseHasAuthority && !base.path) {
              target.path = "/" + relative.path;
            } else if (!base.path) {
              target.path = relative.path;
            } else {
              target.path = base.path.slice(0, base.path.lastIndexOf("/") + 1) + relative.path;
            }
            target.path = base.scheme === void 0 && !baseHasAuthority && target.path[0] !== "/" ? removeDotSegmentsRelative(target.path) : removeDotSegments(target.path);
          }
          target.query = relative.query;
        }
        target.userinfo = base.userinfo;
        target.host = base.host;
        target.port = base.port;
      }
      target.scheme = base.scheme;
    }
    target.fragment = relative.fragment;
    return target;
  }
  function equal2(uriA, uriB, options) {
    const normalizedA = normalizeComparableURI(uriA, options);
    const normalizedB = normalizeComparableURI(uriB, options);
    return normalizedA !== void 0 && normalizedB !== void 0 && normalizedA === normalizedB;
  }
  function serialize(cmpts, opts) {
    const component = {
      host: cmpts.host,
      scheme: cmpts.scheme,
      userinfo: cmpts.userinfo,
      port: cmpts.port,
      path: cmpts.path,
      query: cmpts.query,
      nid: cmpts.nid,
      nss: cmpts.nss,
      uuid: cmpts.uuid,
      fragment: cmpts.fragment,
      reference: cmpts.reference,
      resourceName: cmpts.resourceName,
      secure: cmpts.secure,
      error: ""
    };
    const options = Object.assign({}, opts);
    const uriTokens = [];
    if (component.scheme) {
      component.scheme = validateScheme(component.scheme);
    }
    const schemeHandler = getSchemeHandler(options.scheme || component.scheme);
    if (schemeHandler && schemeHandler.serialize) schemeHandler.serialize(component, options);
    const hasAuthority = component.userinfo !== void 0 || component.host !== void 0 || component.port !== void 0;
    const schemelessReference = (component.scheme === void 0 || options.reference === "suffix") && !hasAuthority;
    const pathNoScheme = !options.skipEscape && schemelessReference;
    if (component.path !== void 0) {
      if (!options.skipEscape) {
        component.path = serializePathEncoding(component.path, pathNoScheme);
      } else {
        component.path = normalizePercentEncoding(component.path);
      }
    }
    if (options.reference !== "suffix" && component.scheme) {
      component.scheme = validateScheme(component.scheme);
      uriTokens.push(component.scheme, ":");
    }
    const authority = recomposeAuthority(component);
    if (authority !== void 0) {
      if (options.reference !== "suffix") {
        uriTokens.push("//");
      }
      uriTokens.push(authority);
      if (component.path && component.path[0] !== "/") {
        uriTokens.push("/");
      }
    }
    if (component.path !== void 0) {
      let s = component.path;
      if (!options.absolutePath && (!schemeHandler || !schemeHandler.absolutePath)) {
        s = schemelessReference && s[0] !== "/" ? removeDotSegmentsRelative(s) : removeDotSegments(s);
      }
      if (schemelessReference) {
        s = serializePathEncoding(s, true);
      }
      if (authority === void 0 && s[0] === "/" && s[1] === "/") {
        s = "/%2F" + s.slice(2);
      }
      uriTokens.push(s);
    }
    if (component.query !== void 0) {
      uriTokens.push("?", encodeQuery(component.query));
    }
    if (component.fragment !== void 0) {
      uriTokens.push("#", encodeFragment(component.fragment));
    }
    return uriTokens.join("");
  }
  const URI_PARSE = /^(?:([^#/:?]+):)?(?:\/\/((?:([^#/?@]*)@)?(\[[^#/?\]]+\]|[^#/:?]*)(?::(\d*))?))?([^#?]*)(?:\?([^#]*))?(?:#((?:.|[\n\r])*))?/u;
  const AUTHORITY_PREFIX = /^(?:[^#/:?]+:)?\/\/([^/?#]*)/;
  const AUTHORITY_INTRODUCER_REGION = /^(?:[^#/:?]+:)?([/\\\t\n\r]*)/;
  function getParseError(parsed, matches) {
    if (matches[2] !== void 0 && parsed.path && parsed.path[0] !== "/") {
      return 'URI path must start with "/" when authority is present.';
    }
    if (typeof parsed.port === "number" && (parsed.port < 0 || parsed.port > 65535)) {
      return "URI port is malformed.";
    }
    return void 0;
  }
  function hasMalformedPercentEncoding(component) {
    if (component === void 0) return false;
    let percent = component.indexOf("%");
    while (percent !== -1) {
      if (percent + 2 >= component.length || !/^[\da-f]{2}$/iu.test(component.slice(percent + 1, percent + 3))) {
        return true;
      }
      percent = component.indexOf("%", percent + 3);
    }
    return false;
  }
  function isIPLiteral(host) {
    return host[0] === "[" && host[host.length - 1] === "]";
  }
  function hasMalformedComponentPercentEncoding(matches) {
    const host = matches[4];
    return hasMalformedPercentEncoding(matches[3]) || host !== void 0 && !isIPLiteral(host) && hasMalformedPercentEncoding(host) || hasMalformedPercentEncoding(matches[6]) || hasMalformedPercentEncoding(matches[7]) || hasMalformedPercentEncoding(matches[8]);
  }
  function canonicalizeHost(parsed, options, schemeHandler, isIP) {
    if (hasForbiddenDomainHost(parsed, options, schemeHandler, isIP)) {
      parsed.error = parsed.error || MALFORMED_HOST_ERROR;
      return true;
    }
    if (!options.unicodeSupport && (!schemeHandler || !schemeHandler.unicodeSupport) && parsed.host && !isIPLiteral(parsed.host) && (options.domainHost || schemeHandler && schemeHandler.domainHost) && isIP === false && nonSimpleDomain(parsed.host)) {
      let url;
      try {
        url = new URL("http://" + parsed.host);
      } catch (e) {
        parsed.error = parsed.error || "Host's domain name can not be converted to ASCII: " + e;
        return true;
      }
      if (!isHostOnlyURL(url)) {
        parsed.error = parsed.error || MALFORMED_HOST_ERROR;
        return true;
      }
      parsed.host = url.hostname;
    }
    return false;
  }
  function hasForbiddenDomainHost(parsed, options, schemeHandler, isIP) {
    return Boolean(
      parsed.host && isIP === false && !isIPLiteral(parsed.host) && (options.domainHost || schemeHandler && schemeHandler.domainHost) && FORBIDDEN_DOMAIN_HOST_CHARACTER.test(parsed.host)
    );
  }
  function isHostOnlyURL(url) {
    return url.username === "" && url.password === "" && url.port === "" && url.pathname === "/" && url.search === "" && url.hash === "" && url.hostname !== "";
  }
  function parseWithStatus(uri2, opts) {
    const options = Object.assign({}, opts);
    const parsed = {
      scheme: void 0,
      userinfo: void 0,
      host: "",
      port: void 0,
      path: "",
      query: void 0,
      fragment: void 0
    };
    let malformedAuthorityOrPort = false;
    let malformedPercentEncoding = false;
    let malformedSchemeSpecific = false;
    let malformedHost = false;
    let malformedIPLiteral = false;
    let malformedScheme = false;
    let isIP = false;
    if (options.reference === "suffix") {
      if (options.scheme) {
        uri2 = options.scheme + ":" + uri2;
      } else {
        uri2 = "//" + uri2;
      }
    }
    const authorityMatch = uri2.match(AUTHORITY_PREFIX);
    if (authorityMatch !== null && authorityMatch[1].indexOf("\\") !== -1) {
      parsed.error = "URI authority must not contain a literal backslash.";
      malformedAuthorityOrPort = true;
    }
    const introducerMatch = uri2.match(AUTHORITY_INTRODUCER_REGION);
    if (introducerMatch !== null) {
      const region = introducerMatch[1];
      const normalizedRegion = region.replace(/[\t\n\r]/g, "");
      if (normalizedRegion.length >= 2) {
        if (normalizedRegion.slice(0, 2) !== "//") {
          parsed.error = parsed.error || "URI authority must not contain a literal backslash.";
          malformedAuthorityOrPort = true;
        } else if (region.length !== normalizedRegion.length) {
          parsed.error = parsed.error || "URI authority introducer must not contain whitespace.";
          malformedAuthorityOrPort = true;
        }
      }
    }
    const matches = uri2.match(URI_PARSE);
    if (matches) {
      parsed.scheme = matches[1];
      parsed.userinfo = matches[3];
      parsed.host = matches[4];
      parsed.port = parseInt(matches[5], 10);
      parsed.path = matches[6] || "";
      parsed.query = matches[7];
      parsed.fragment = matches[8];
      if (parsed.scheme !== void 0) {
        if (VALID_SCHEME.test(parsed.scheme)) {
          parsed.scheme = parsed.scheme.toLowerCase();
        } else {
          parsed.error = parsed.error || MALFORMED_SCHEME_ERROR;
          malformedScheme = true;
        }
      }
      malformedPercentEncoding = hasMalformedComponentPercentEncoding(matches);
      if (malformedPercentEncoding) {
        parsed.error = parsed.error || "URI contains malformed percent-encoding.";
      }
      if (isNaN(parsed.port)) {
        parsed.port = matches[5];
      }
      const parseError = getParseError(parsed, matches);
      if (parseError !== void 0) {
        parsed.error = parsed.error || parseError;
        malformedAuthorityOrPort = true;
      }
      if (parsed.host) {
        const ipv4result = isIPv4(parsed.host);
        if (ipv4result === false) {
          const bracketedIPLiteral = isIPLiteral(parsed.host);
          const hasIPLiteralBracket = parsed.host.indexOf("[") !== -1 || parsed.host.indexOf("]") !== -1;
          const ipv6result = normalizeIPv6(parsed.host);
          isIP = ipv6result.isIPV6 || ipv6result.isIPVFuture === true;
          malformedIPLiteral = hasIPLiteralBracket && (!bracketedIPLiteral || ipv6result.error === true);
          parsed.host = isIP ? ipv6result.host : ipv6result.host.toLowerCase();
          if (malformedIPLiteral) {
            parsed.error = parsed.error || MALFORMED_HOST_ERROR;
            malformedAuthorityOrPort = true;
          }
        } else {
          isIP = true;
        }
      }
      if (parsed.scheme === void 0 && parsed.userinfo === void 0 && parsed.host === void 0 && parsed.port === void 0 && parsed.query === void 0 && !parsed.path) {
        parsed.reference = "same-document";
      } else if (parsed.scheme === void 0) {
        parsed.reference = "relative";
      } else if (parsed.fragment === void 0) {
        parsed.reference = "absolute";
      } else {
        parsed.reference = "uri";
      }
      if (options.reference && options.reference !== "suffix" && options.reference !== parsed.reference) {
        parsed.error = parsed.error || "URI is not a " + options.reference + " reference.";
      }
      const schemeHandler = getSchemeHandler(options.scheme || parsed.scheme);
      if (!malformedIPLiteral) {
        malformedHost = canonicalizeHost(parsed, options, schemeHandler, isIP);
      }
      if (uri2.indexOf("%") !== -1 && parsed.host !== void 0 && !malformedIPLiteral) {
        let host = isIP ? parsed.host : normalizePercentEncoding(parsed.host, true);
        if (!isIP) {
          host = normalizePercentEncoding(host.toLowerCase());
        }
        parsed.host = isIP || options.scheme !== "null" ? reescapeHostDelimiters(host, isIP) : host;
      }
      if (!schemeHandler || schemeHandler && !schemeHandler.skipNormalize) {
        if (parsed.path) {
          parsed.path = normalizePathEncoding(parsed.path);
        }
        if (parsed.query) {
          parsed.query = normalizeQueryFragmentEncoding(parsed.query);
        }
        if (parsed.fragment) {
          parsed.fragment = normalizeQueryFragmentEncoding(parsed.fragment);
        }
      }
      if (schemeHandler && schemeHandler.parse) {
        schemeHandler.parse(parsed, options);
        if (schemeHandler === SCHEMES.urn && parsed.nid === void 0) {
          malformedSchemeSpecific = true;
        }
      }
    } else {
      parsed.error = parsed.error || "URI can not be parsed.";
    }
    return { parsed, malformedAuthorityOrPort, malformedPercentEncoding, malformedSchemeSpecific, malformedHost, malformedScheme };
  }
  function parse(uri2, opts) {
    return parseWithStatus(uri2, opts).parsed;
  }
  function normalizeString(uri2, opts) {
    return normalizeStringWithStatus(uri2, opts).normalized;
  }
  function normalizeStringWithStatus(uri2, opts) {
    const { parsed, malformedAuthorityOrPort, malformedPercentEncoding, malformedSchemeSpecific, malformedHost, malformedScheme } = parseWithStatus(uri2, opts);
    return {
      normalized: malformedAuthorityOrPort || malformedPercentEncoding || malformedSchemeSpecific || malformedHost || malformedScheme ? uri2 : serialize(parsed, opts),
      malformedAuthorityOrPort,
      malformedPercentEncoding,
      malformedSchemeSpecific,
      malformedHost,
      malformedScheme
    };
  }
  function normalizeComparableURI(uri2, opts) {
    if (typeof uri2 !== "string" && typeof uri2 !== "object") {
      return void 0;
    }
    let value;
    try {
      value = typeof uri2 === "string" ? uri2 : serialize(uri2, opts);
    } catch {
      return void 0;
    }
    const { normalized, malformedAuthorityOrPort, malformedPercentEncoding, malformedSchemeSpecific, malformedHost, malformedScheme } = normalizeStringWithStatus(value, opts);
    return malformedAuthorityOrPort || malformedPercentEncoding || malformedSchemeSpecific || malformedHost || malformedScheme ? void 0 : normalized;
  }
  const fastUri$1 = {
    SCHEMES,
    normalize,
    resolve: resolve2,
    resolveComponent,
    equal: equal2,
    serialize,
    parse
  };
  fastUri.exports = fastUri$1;
  fastUri.exports.default = fastUri$1;
  fastUri.exports.fastUri = fastUri$1;
  return fastUri.exports;
}
var hasRequiredUri;
function requireUri() {
  if (hasRequiredUri) return uri;
  hasRequiredUri = 1;
  Object.defineProperty(uri, "__esModule", { value: true });
  const uri$1 = requireFastUri();
  uri$1.code = 'require("ajv/dist/runtime/uri").default';
  uri.default = uri$1;
  return uri;
}
var hasRequiredCore$1;
function requireCore$1() {
  if (hasRequiredCore$1) return core$1;
  hasRequiredCore$1 = 1;
  (function(exports) {
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.CodeGen = exports.Name = exports.nil = exports.stringify = exports.str = exports._ = exports.KeywordCxt = void 0;
    var validate_1 = /* @__PURE__ */ requireValidate();
    Object.defineProperty(exports, "KeywordCxt", { enumerable: true, get: function() {
      return validate_1.KeywordCxt;
    } });
    var codegen_1 = /* @__PURE__ */ requireCodegen();
    Object.defineProperty(exports, "_", { enumerable: true, get: function() {
      return codegen_1._;
    } });
    Object.defineProperty(exports, "str", { enumerable: true, get: function() {
      return codegen_1.str;
    } });
    Object.defineProperty(exports, "stringify", { enumerable: true, get: function() {
      return codegen_1.stringify;
    } });
    Object.defineProperty(exports, "nil", { enumerable: true, get: function() {
      return codegen_1.nil;
    } });
    Object.defineProperty(exports, "Name", { enumerable: true, get: function() {
      return codegen_1.Name;
    } });
    Object.defineProperty(exports, "CodeGen", { enumerable: true, get: function() {
      return codegen_1.CodeGen;
    } });
    const validation_error_1 = /* @__PURE__ */ requireValidation_error();
    const ref_error_1 = /* @__PURE__ */ requireRef_error();
    const rules_1 = /* @__PURE__ */ requireRules();
    const compile_1 = /* @__PURE__ */ requireCompile();
    const codegen_2 = /* @__PURE__ */ requireCodegen();
    const resolve_1 = /* @__PURE__ */ requireResolve();
    const dataType_1 = /* @__PURE__ */ requireDataType();
    const util_1 = /* @__PURE__ */ requireUtil();
    const $dataRefSchema = require$$9;
    const uri_1 = /* @__PURE__ */ requireUri();
    const defaultRegExp = (str2, flags) => new RegExp(str2, flags);
    defaultRegExp.code = "new RegExp";
    const META_IGNORE_OPTIONS = ["removeAdditional", "useDefaults", "coerceTypes"];
    const EXT_SCOPE_NAMES = /* @__PURE__ */ new Set([
      "validate",
      "serialize",
      "parse",
      "wrapper",
      "root",
      "schema",
      "keyword",
      "pattern",
      "formats",
      "validate$data",
      "func",
      "obj",
      "Error"
    ]);
    const removedOptions = {
      errorDataPath: "",
      format: "`validateFormats: false` can be used instead.",
      nullable: '"nullable" keyword is supported by default.',
      jsonPointers: "Deprecated jsPropertySyntax can be used instead.",
      extendRefs: "Deprecated ignoreKeywordsWithRef can be used instead.",
      missingRefs: "Pass empty schema with $id that should be ignored to ajv.addSchema.",
      processCode: "Use option `code: {process: (code, schemaEnv: object) => string}`",
      sourceCode: "Use option `code: {source: true}`",
      strictDefaults: "It is default now, see option `strict`.",
      strictKeywords: "It is default now, see option `strict`.",
      uniqueItems: '"uniqueItems" keyword is always validated.',
      unknownFormats: "Disable strict mode or pass `true` to `ajv.addFormat` (or `formats` option).",
      cache: "Map is used as cache, schema object as key.",
      serialize: "Map is used as cache, schema object as key.",
      ajvErrors: "It is default now."
    };
    const deprecatedOptions = {
      ignoreKeywordsWithRef: "",
      jsPropertySyntax: "",
      unicode: '"minLength"/"maxLength" account for unicode characters by default.'
    };
    const MAX_EXPRESSION = 200;
    function requiredOptions(o) {
      var _a2, _b2, _c, _d, _e, _f, _g, _h, _j, _k, _l, _m, _o, _p, _q, _r, _s, _t, _u, _v, _w, _x, _y, _z, _0;
      const s = o.strict;
      const _optz = (_a2 = o.code) === null || _a2 === void 0 ? void 0 : _a2.optimize;
      const optimize = _optz === true || _optz === void 0 ? 1 : _optz || 0;
      const regExp = (_c = (_b2 = o.code) === null || _b2 === void 0 ? void 0 : _b2.regExp) !== null && _c !== void 0 ? _c : defaultRegExp;
      const uriResolver = (_d = o.uriResolver) !== null && _d !== void 0 ? _d : uri_1.default;
      return {
        strictSchema: (_f = (_e = o.strictSchema) !== null && _e !== void 0 ? _e : s) !== null && _f !== void 0 ? _f : true,
        strictNumbers: (_h = (_g = o.strictNumbers) !== null && _g !== void 0 ? _g : s) !== null && _h !== void 0 ? _h : true,
        strictTypes: (_k = (_j = o.strictTypes) !== null && _j !== void 0 ? _j : s) !== null && _k !== void 0 ? _k : "log",
        strictTuples: (_m = (_l = o.strictTuples) !== null && _l !== void 0 ? _l : s) !== null && _m !== void 0 ? _m : "log",
        strictRequired: (_p = (_o = o.strictRequired) !== null && _o !== void 0 ? _o : s) !== null && _p !== void 0 ? _p : false,
        code: o.code ? { ...o.code, optimize, regExp } : { optimize, regExp },
        loopRequired: (_q = o.loopRequired) !== null && _q !== void 0 ? _q : MAX_EXPRESSION,
        loopEnum: (_r = o.loopEnum) !== null && _r !== void 0 ? _r : MAX_EXPRESSION,
        meta: (_s = o.meta) !== null && _s !== void 0 ? _s : true,
        messages: (_t = o.messages) !== null && _t !== void 0 ? _t : true,
        inlineRefs: (_u = o.inlineRefs) !== null && _u !== void 0 ? _u : true,
        schemaId: (_v = o.schemaId) !== null && _v !== void 0 ? _v : "$id",
        addUsedSchema: (_w = o.addUsedSchema) !== null && _w !== void 0 ? _w : true,
        validateSchema: (_x = o.validateSchema) !== null && _x !== void 0 ? _x : true,
        validateFormats: (_y = o.validateFormats) !== null && _y !== void 0 ? _y : true,
        unicodeRegExp: (_z = o.unicodeRegExp) !== null && _z !== void 0 ? _z : true,
        int32range: (_0 = o.int32range) !== null && _0 !== void 0 ? _0 : true,
        uriResolver
      };
    }
    class Ajv {
      constructor(opts = {}) {
        this.schemas = {};
        this.refs = {};
        this.formats = /* @__PURE__ */ Object.create(null);
        this._compilations = /* @__PURE__ */ new Set();
        this._loading = {};
        this._cache = /* @__PURE__ */ new Map();
        opts = this.opts = { ...opts, ...requiredOptions(opts) };
        const { es5, lines } = this.opts.code;
        this.scope = new codegen_2.ValueScope({ scope: {}, prefixes: EXT_SCOPE_NAMES, es5, lines });
        this.logger = getLogger(opts.logger);
        const formatOpt = opts.validateFormats;
        opts.validateFormats = false;
        this.RULES = (0, rules_1.getRules)();
        checkOptions.call(this, removedOptions, opts, "NOT SUPPORTED");
        checkOptions.call(this, deprecatedOptions, opts, "DEPRECATED", "warn");
        this._metaOpts = getMetaSchemaOptions.call(this);
        if (opts.formats)
          addInitialFormats.call(this);
        this._addVocabularies();
        this._addDefaultMetaSchema();
        if (opts.keywords)
          addInitialKeywords.call(this, opts.keywords);
        if (typeof opts.meta == "object")
          this.addMetaSchema(opts.meta);
        addInitialSchemas.call(this);
        opts.validateFormats = formatOpt;
      }
      _addVocabularies() {
        this.addKeyword("$async");
      }
      _addDefaultMetaSchema() {
        const { $data, meta, schemaId } = this.opts;
        let _dataRefSchema = $dataRefSchema;
        if (schemaId === "id") {
          _dataRefSchema = { ...$dataRefSchema };
          _dataRefSchema.id = _dataRefSchema.$id;
          delete _dataRefSchema.$id;
        }
        if (meta && $data)
          this.addMetaSchema(_dataRefSchema, _dataRefSchema[schemaId], false);
      }
      defaultMeta() {
        const { meta, schemaId } = this.opts;
        return this.opts.defaultMeta = typeof meta == "object" ? meta[schemaId] || meta : void 0;
      }
      validate(schemaKeyRef, data) {
        let v;
        if (typeof schemaKeyRef == "string") {
          v = this.getSchema(schemaKeyRef);
          if (!v)
            throw new Error(`no schema with key or ref "${schemaKeyRef}"`);
        } else {
          v = this.compile(schemaKeyRef);
        }
        const valid = v(data);
        if (!("$async" in v))
          this.errors = v.errors;
        return valid;
      }
      compile(schema2, _meta) {
        const sch = this._addSchema(schema2, _meta);
        return sch.validate || this._compileSchemaEnv(sch);
      }
      compileAsync(schema2, meta) {
        if (typeof this.opts.loadSchema != "function") {
          throw new Error("options.loadSchema should be a function");
        }
        const { loadSchema } = this.opts;
        return runCompileAsync.call(this, schema2, meta);
        async function runCompileAsync(_schema, _meta) {
          await loadMetaSchema.call(this, _schema.$schema);
          const sch = this._addSchema(_schema, _meta);
          return sch.validate || _compileAsync.call(this, sch);
        }
        async function loadMetaSchema($ref) {
          if ($ref && !this.getSchema($ref)) {
            await runCompileAsync.call(this, { $ref }, true);
          }
        }
        async function _compileAsync(sch) {
          try {
            return this._compileSchemaEnv(sch);
          } catch (e) {
            if (!(e instanceof ref_error_1.default))
              throw e;
            checkLoaded.call(this, e);
            await loadMissingSchema.call(this, e.missingSchema);
            return _compileAsync.call(this, sch);
          }
        }
        function checkLoaded({ missingSchema: ref2, missingRef }) {
          if (this.refs[ref2]) {
            throw new Error(`AnySchema ${ref2} is loaded but ${missingRef} cannot be resolved`);
          }
        }
        async function loadMissingSchema(ref2) {
          const _schema = await _loadSchema.call(this, ref2);
          if (!this.refs[ref2])
            await loadMetaSchema.call(this, _schema.$schema);
          if (!this.refs[ref2])
            this.addSchema(_schema, ref2, meta);
        }
        async function _loadSchema(ref2) {
          const p = this._loading[ref2];
          if (p)
            return p;
          try {
            return await (this._loading[ref2] = loadSchema(ref2));
          } finally {
            delete this._loading[ref2];
          }
        }
      }
      // Adds schema to the instance
      addSchema(schema2, key, _meta, _validateSchema = this.opts.validateSchema) {
        if (Array.isArray(schema2)) {
          for (const sch of schema2)
            this.addSchema(sch, void 0, _meta, _validateSchema);
          return this;
        }
        let id2;
        if (typeof schema2 === "object") {
          const { schemaId } = this.opts;
          id2 = schema2[schemaId];
          if (id2 !== void 0 && typeof id2 != "string") {
            throw new Error(`schema ${schemaId} must be string`);
          }
        }
        key = (0, resolve_1.normalizeId)(key || id2);
        this._checkUnique(key);
        this.schemas[key] = this._addSchema(schema2, _meta, key, _validateSchema, true);
        return this;
      }
      // Add schema that will be used to validate other schemas
      // options in META_IGNORE_OPTIONS are alway set to false
      addMetaSchema(schema2, key, _validateSchema = this.opts.validateSchema) {
        this.addSchema(schema2, key, true, _validateSchema);
        return this;
      }
      //  Validate schema against its meta-schema
      validateSchema(schema2, throwOrLogError) {
        if (typeof schema2 == "boolean")
          return true;
        let $schema2;
        $schema2 = schema2.$schema;
        if ($schema2 !== void 0 && typeof $schema2 != "string") {
          throw new Error("$schema must be a string");
        }
        $schema2 = $schema2 || this.opts.defaultMeta || this.defaultMeta();
        if (!$schema2) {
          this.logger.warn("meta-schema not available");
          this.errors = null;
          return true;
        }
        const valid = this.validate($schema2, schema2);
        if (!valid && throwOrLogError) {
          const message = "schema is invalid: " + this.errorsText();
          if (this.opts.validateSchema === "log")
            this.logger.error(message);
          else
            throw new Error(message);
        }
        return valid;
      }
      // Get compiled schema by `key` or `ref`.
      // (`key` that was passed to `addSchema` or full schema reference - `schema.$id` or resolved id)
      getSchema(keyRef) {
        let sch;
        while (typeof (sch = getSchEnv.call(this, keyRef)) == "string")
          keyRef = sch;
        if (sch === void 0) {
          const { schemaId } = this.opts;
          const root = new compile_1.SchemaEnv({ schema: {}, schemaId });
          sch = compile_1.resolveSchema.call(this, root, keyRef);
          if (!sch)
            return;
          this.refs[keyRef] = sch;
        }
        return sch.validate || this._compileSchemaEnv(sch);
      }
      // Remove cached schema(s).
      // If no parameter is passed all schemas but meta-schemas are removed.
      // If RegExp is passed all schemas with key/id matching pattern but meta-schemas are removed.
      // Even if schema is referenced by other schemas it still can be removed as other schemas have local references.
      removeSchema(schemaKeyRef) {
        if (schemaKeyRef instanceof RegExp) {
          this._removeAllSchemas(this.schemas, schemaKeyRef);
          this._removeAllSchemas(this.refs, schemaKeyRef);
          return this;
        }
        switch (typeof schemaKeyRef) {
          case "undefined":
            this._removeAllSchemas(this.schemas);
            this._removeAllSchemas(this.refs);
            this._cache.clear();
            return this;
          case "string": {
            const sch = getSchEnv.call(this, schemaKeyRef);
            if (typeof sch == "object")
              this._cache.delete(sch.schema);
            delete this.schemas[schemaKeyRef];
            delete this.refs[schemaKeyRef];
            return this;
          }
          case "object": {
            const cacheKey = schemaKeyRef;
            this._cache.delete(cacheKey);
            let id2 = schemaKeyRef[this.opts.schemaId];
            if (id2) {
              id2 = (0, resolve_1.normalizeId)(id2);
              delete this.schemas[id2];
              delete this.refs[id2];
            }
            return this;
          }
          default:
            throw new Error("ajv.removeSchema: invalid parameter");
        }
      }
      // add "vocabulary" - a collection of keywords
      addVocabulary(definitions) {
        for (const def2 of definitions)
          this.addKeyword(def2);
        return this;
      }
      addKeyword(kwdOrDef, def2) {
        let keyword2;
        if (typeof kwdOrDef == "string") {
          keyword2 = kwdOrDef;
          if (typeof def2 == "object") {
            this.logger.warn("these parameters are deprecated, see docs for addKeyword");
            def2.keyword = keyword2;
          }
        } else if (typeof kwdOrDef == "object" && def2 === void 0) {
          def2 = kwdOrDef;
          keyword2 = def2.keyword;
          if (Array.isArray(keyword2) && !keyword2.length) {
            throw new Error("addKeywords: keyword must be string or non-empty array");
          }
        } else {
          throw new Error("invalid addKeywords parameters");
        }
        checkKeyword.call(this, keyword2, def2);
        if (!def2) {
          (0, util_1.eachItem)(keyword2, (kwd) => addRule.call(this, kwd));
          return this;
        }
        keywordMetaschema.call(this, def2);
        const definition = {
          ...def2,
          type: (0, dataType_1.getJSONTypes)(def2.type),
          schemaType: (0, dataType_1.getJSONTypes)(def2.schemaType)
        };
        (0, util_1.eachItem)(keyword2, definition.type.length === 0 ? (k) => addRule.call(this, k, definition) : (k) => definition.type.forEach((t) => addRule.call(this, k, definition, t)));
        return this;
      }
      getKeyword(keyword2) {
        const rule = this.RULES.all[keyword2];
        return typeof rule == "object" ? rule.definition : !!rule;
      }
      // Remove keyword
      removeKeyword(keyword2) {
        const { RULES } = this;
        delete RULES.keywords[keyword2];
        delete RULES.all[keyword2];
        for (const group of RULES.rules) {
          const i = group.rules.findIndex((rule) => rule.keyword === keyword2);
          if (i >= 0)
            group.rules.splice(i, 1);
        }
        return this;
      }
      // Add format
      addFormat(name2, format2) {
        if (typeof format2 == "string")
          format2 = new RegExp(format2);
        this.formats[name2] = format2;
        return this;
      }
      errorsText(errors2 = this.errors, { separator = ", ", dataVar = "data" } = {}) {
        if (!errors2 || errors2.length === 0)
          return "No errors";
        return errors2.map((e) => `${dataVar}${e.instancePath} ${e.message}`).reduce((text2, msg) => text2 + separator + msg);
      }
      $dataMetaSchema(metaSchema, keywordsJsonPointers) {
        const rules2 = this.RULES.all;
        metaSchema = JSON.parse(JSON.stringify(metaSchema));
        for (const jsonPointer of keywordsJsonPointers) {
          const segments = jsonPointer.split("/").slice(1);
          let keywords = metaSchema;
          for (const seg of segments)
            keywords = keywords[seg];
          for (const key in rules2) {
            const rule = rules2[key];
            if (typeof rule != "object")
              continue;
            const { $data } = rule.definition;
            const schema2 = keywords[key];
            if ($data && schema2)
              keywords[key] = schemaOrData(schema2);
          }
        }
        return metaSchema;
      }
      _removeAllSchemas(schemas, regex) {
        for (const keyRef in schemas) {
          const sch = schemas[keyRef];
          if (!regex || regex.test(keyRef)) {
            if (typeof sch == "string") {
              delete schemas[keyRef];
            } else if (sch && !sch.meta) {
              this._cache.delete(sch.schema);
              delete schemas[keyRef];
            }
          }
        }
      }
      _addSchema(schema2, meta, baseId, validateSchema = this.opts.validateSchema, addSchema = this.opts.addUsedSchema) {
        let id2;
        const { schemaId } = this.opts;
        if (typeof schema2 == "object") {
          id2 = schema2[schemaId];
        } else {
          if (this.opts.jtd)
            throw new Error("schema must be object");
          else if (typeof schema2 != "boolean")
            throw new Error("schema must be object or boolean");
        }
        let sch = this._cache.get(schema2);
        if (sch !== void 0)
          return sch;
        baseId = (0, resolve_1.normalizeId)(id2 || baseId);
        const localRefs = resolve_1.getSchemaRefs.call(this, schema2, baseId);
        sch = new compile_1.SchemaEnv({ schema: schema2, schemaId, meta, baseId, localRefs });
        this._cache.set(sch.schema, sch);
        if (addSchema && !baseId.startsWith("#")) {
          if (baseId)
            this._checkUnique(baseId);
          this.refs[baseId] = sch;
        }
        if (validateSchema)
          this.validateSchema(schema2, true);
        return sch;
      }
      _checkUnique(id2) {
        if (this.schemas[id2] || this.refs[id2]) {
          throw new Error(`schema with key or id "${id2}" already exists`);
        }
      }
      _compileSchemaEnv(sch) {
        if (sch.meta)
          this._compileMetaSchema(sch);
        else
          compile_1.compileSchema.call(this, sch);
        if (!sch.validate)
          throw new Error("ajv implementation error");
        return sch.validate;
      }
      _compileMetaSchema(sch) {
        const currentOpts = this.opts;
        this.opts = this._metaOpts;
        try {
          compile_1.compileSchema.call(this, sch);
        } finally {
          this.opts = currentOpts;
        }
      }
    }
    Ajv.ValidationError = validation_error_1.default;
    Ajv.MissingRefError = ref_error_1.default;
    exports.default = Ajv;
    function checkOptions(checkOpts, options, msg, log2 = "error") {
      for (const key in checkOpts) {
        const opt = key;
        if (opt in options)
          this.logger[log2](`${msg}: option ${key}. ${checkOpts[opt]}`);
      }
    }
    function getSchEnv(keyRef) {
      keyRef = (0, resolve_1.normalizeId)(keyRef);
      return this.schemas[keyRef] || this.refs[keyRef];
    }
    function addInitialSchemas() {
      const optsSchemas = this.opts.schemas;
      if (!optsSchemas)
        return;
      if (Array.isArray(optsSchemas))
        this.addSchema(optsSchemas);
      else
        for (const key in optsSchemas)
          this.addSchema(optsSchemas[key], key);
    }
    function addInitialFormats() {
      for (const name2 in this.opts.formats) {
        const format2 = this.opts.formats[name2];
        if (format2)
          this.addFormat(name2, format2);
      }
    }
    function addInitialKeywords(defs) {
      if (Array.isArray(defs)) {
        this.addVocabulary(defs);
        return;
      }
      this.logger.warn("keywords option as map is deprecated, pass array");
      for (const keyword2 in defs) {
        const def2 = defs[keyword2];
        if (!def2.keyword)
          def2.keyword = keyword2;
        this.addKeyword(def2);
      }
    }
    function getMetaSchemaOptions() {
      const metaOpts = { ...this.opts };
      for (const opt of META_IGNORE_OPTIONS)
        delete metaOpts[opt];
      return metaOpts;
    }
    const noLogs = { log() {
    }, warn() {
    }, error() {
    } };
    function getLogger(logger) {
      if (logger === false)
        return noLogs;
      if (logger === void 0)
        return console;
      if (logger.log && logger.warn && logger.error)
        return logger;
      throw new Error("logger must implement log, warn and error methods");
    }
    const KEYWORD_NAME = /^[a-z_$][a-z0-9_$:-]*$/i;
    function checkKeyword(keyword2, def2) {
      const { RULES } = this;
      (0, util_1.eachItem)(keyword2, (kwd) => {
        if (RULES.keywords[kwd])
          throw new Error(`Keyword ${kwd} is already defined`);
        if (!KEYWORD_NAME.test(kwd))
          throw new Error(`Keyword ${kwd} has invalid name`);
      });
      if (!def2)
        return;
      if (def2.$data && !("code" in def2 || "validate" in def2)) {
        throw new Error('$data keyword must have "code" or "validate" function');
      }
    }
    function addRule(keyword2, definition, dataType2) {
      var _a2;
      const post = definition === null || definition === void 0 ? void 0 : definition.post;
      if (dataType2 && post)
        throw new Error('keyword with "post" flag cannot have "type"');
      const { RULES } = this;
      let ruleGroup = post ? RULES.post : RULES.rules.find(({ type: t }) => t === dataType2);
      if (!ruleGroup) {
        ruleGroup = { type: dataType2, rules: [] };
        RULES.rules.push(ruleGroup);
      }
      RULES.keywords[keyword2] = true;
      if (!definition)
        return;
      const rule = {
        keyword: keyword2,
        definition: {
          ...definition,
          type: (0, dataType_1.getJSONTypes)(definition.type),
          schemaType: (0, dataType_1.getJSONTypes)(definition.schemaType)
        }
      };
      if (definition.before)
        addBeforeRule.call(this, ruleGroup, rule, definition.before);
      else
        ruleGroup.rules.push(rule);
      RULES.all[keyword2] = rule;
      (_a2 = definition.implements) === null || _a2 === void 0 ? void 0 : _a2.forEach((kwd) => this.addKeyword(kwd));
    }
    function addBeforeRule(ruleGroup, rule, before) {
      const i = ruleGroup.rules.findIndex((_rule) => _rule.keyword === before);
      if (i >= 0) {
        ruleGroup.rules.splice(i, 0, rule);
      } else {
        ruleGroup.rules.push(rule);
        this.logger.warn(`rule ${before} is not defined`);
      }
    }
    function keywordMetaschema(def2) {
      let { metaSchema } = def2;
      if (metaSchema === void 0)
        return;
      if (def2.$data && this.opts.$data)
        metaSchema = schemaOrData(metaSchema);
      def2.validateSchema = this.compile(metaSchema, true);
    }
    const $dataRef = {
      $ref: "https://raw.githubusercontent.com/ajv-validator/ajv/master/lib/refs/data.json#"
    };
    function schemaOrData(schema2) {
      return { anyOf: [schema2, $dataRef] };
    }
  })(core$1);
  return core$1;
}
var draft2020 = {};
var core = {};
var id$1 = {};
var hasRequiredId;
function requireId() {
  if (hasRequiredId) return id$1;
  hasRequiredId = 1;
  Object.defineProperty(id$1, "__esModule", { value: true });
  const def2 = {
    keyword: "id",
    code() {
      throw new Error('NOT SUPPORTED: keyword "id", use "$id" for schema ID');
    }
  };
  id$1.default = def2;
  return id$1;
}
var ref = {};
var hasRequiredRef;
function requireRef() {
  if (hasRequiredRef) return ref;
  hasRequiredRef = 1;
  Object.defineProperty(ref, "__esModule", { value: true });
  ref.callRef = ref.getValidate = void 0;
  const ref_error_1 = /* @__PURE__ */ requireRef_error();
  const code_1 = /* @__PURE__ */ requireCode();
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const names_1 = /* @__PURE__ */ requireNames();
  const compile_1 = /* @__PURE__ */ requireCompile();
  const util_1 = /* @__PURE__ */ requireUtil();
  const def2 = {
    keyword: "$ref",
    schemaType: "string",
    code(cxt) {
      const { gen, schema: $ref, it } = cxt;
      const { baseId, schemaEnv: env, validateName, opts, self: self2 } = it;
      const { root } = env;
      if (($ref === "#" || $ref === "#/") && baseId === root.baseId)
        return callRootRef();
      const schOrEnv = compile_1.resolveRef.call(self2, root, baseId, $ref);
      if (schOrEnv === void 0)
        throw new ref_error_1.default(it.opts.uriResolver, baseId, $ref);
      if (schOrEnv instanceof compile_1.SchemaEnv)
        return callValidate(schOrEnv);
      return inlineRefSchema(schOrEnv);
      function callRootRef() {
        if (env === root)
          return callRef(cxt, validateName, env, env.$async);
        const rootName = gen.scopeValue("root", { ref: root });
        return callRef(cxt, (0, codegen_1._)`${rootName}.validate`, root, root.$async);
      }
      function callValidate(sch) {
        const v = getValidate(cxt, sch);
        callRef(cxt, v, sch, sch.$async);
      }
      function inlineRefSchema(sch) {
        const schName = gen.scopeValue("schema", opts.code.source === true ? { ref: sch, code: (0, codegen_1.stringify)(sch) } : { ref: sch });
        const valid = gen.name("valid");
        const schCxt = cxt.subschema({
          schema: sch,
          dataTypes: [],
          schemaPath: codegen_1.nil,
          topSchemaRef: schName,
          errSchemaPath: $ref
        }, valid);
        cxt.mergeEvaluated(schCxt);
        cxt.ok(valid);
      }
    }
  };
  function getValidate(cxt, sch) {
    const { gen } = cxt;
    return sch.validate ? gen.scopeValue("validate", { ref: sch.validate }) : (0, codegen_1._)`${gen.scopeValue("wrapper", { ref: sch })}.validate`;
  }
  ref.getValidate = getValidate;
  function callRef(cxt, v, sch, $async) {
    const { gen, it } = cxt;
    const { allErrors, schemaEnv: env, opts } = it;
    const passCxt = opts.passContext ? names_1.default.this : codegen_1.nil;
    if ($async)
      callAsyncRef();
    else
      callSyncRef();
    function callAsyncRef() {
      if (!env.$async)
        throw new Error("async schema referenced by sync schema");
      const valid = gen.let("valid");
      gen.try(() => {
        gen.code((0, codegen_1._)`await ${(0, code_1.callValidateCode)(cxt, v, passCxt)}`);
        addEvaluatedFrom(v);
        if (!allErrors)
          gen.assign(valid, true);
      }, (e) => {
        gen.if((0, codegen_1._)`!(${e} instanceof ${it.ValidationError})`, () => gen.throw(e));
        addErrorsFrom(e);
        if (!allErrors)
          gen.assign(valid, false);
      });
      cxt.ok(valid);
    }
    function callSyncRef() {
      cxt.result((0, code_1.callValidateCode)(cxt, v, passCxt), () => addEvaluatedFrom(v), () => addErrorsFrom(v));
    }
    function addErrorsFrom(source) {
      const errs = (0, codegen_1._)`${source}.errors`;
      gen.assign(names_1.default.vErrors, (0, codegen_1._)`${names_1.default.vErrors} === null ? ${errs} : ${names_1.default.vErrors}.concat(${errs})`);
      gen.assign(names_1.default.errors, (0, codegen_1._)`${names_1.default.vErrors}.length`);
    }
    function addEvaluatedFrom(source) {
      var _a2;
      if (!it.opts.unevaluated)
        return;
      const schEvaluated = (_a2 = sch === null || sch === void 0 ? void 0 : sch.validate) === null || _a2 === void 0 ? void 0 : _a2.evaluated;
      if (it.props !== true) {
        if (schEvaluated && !schEvaluated.dynamicProps) {
          if (schEvaluated.props !== void 0) {
            it.props = util_1.mergeEvaluated.props(gen, schEvaluated.props, it.props);
          }
        } else {
          const props = gen.var("props", (0, codegen_1._)`${source}.evaluated.props`);
          it.props = util_1.mergeEvaluated.props(gen, props, it.props, codegen_1.Name);
        }
      }
      if (it.items !== true) {
        if (schEvaluated && !schEvaluated.dynamicItems) {
          if (schEvaluated.items !== void 0) {
            it.items = util_1.mergeEvaluated.items(gen, schEvaluated.items, it.items);
          }
        } else {
          const items2 = gen.var("items", (0, codegen_1._)`${source}.evaluated.items`);
          it.items = util_1.mergeEvaluated.items(gen, items2, it.items, codegen_1.Name);
        }
      }
    }
  }
  ref.callRef = callRef;
  ref.default = def2;
  return ref;
}
var hasRequiredCore;
function requireCore() {
  if (hasRequiredCore) return core;
  hasRequiredCore = 1;
  Object.defineProperty(core, "__esModule", { value: true });
  const id_1 = /* @__PURE__ */ requireId();
  const ref_1 = /* @__PURE__ */ requireRef();
  const core$12 = [
    "$schema",
    "$id",
    "$defs",
    "$vocabulary",
    { keyword: "$comment" },
    "definitions",
    id_1.default,
    ref_1.default
  ];
  core.default = core$12;
  return core;
}
var validation = {};
var limitNumber = {};
var hasRequiredLimitNumber;
function requireLimitNumber() {
  if (hasRequiredLimitNumber) return limitNumber;
  hasRequiredLimitNumber = 1;
  Object.defineProperty(limitNumber, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const ops = codegen_1.operators;
  const KWDs = {
    maximum: { okStr: "<=", ok: ops.LTE, fail: ops.GT },
    minimum: { okStr: ">=", ok: ops.GTE, fail: ops.LT },
    exclusiveMaximum: { okStr: "<", ok: ops.LT, fail: ops.GTE },
    exclusiveMinimum: { okStr: ">", ok: ops.GT, fail: ops.LTE }
  };
  const error = {
    message: ({ keyword: keyword2, schemaCode }) => (0, codegen_1.str)`must be ${KWDs[keyword2].okStr} ${schemaCode}`,
    params: ({ keyword: keyword2, schemaCode }) => (0, codegen_1._)`{comparison: ${KWDs[keyword2].okStr}, limit: ${schemaCode}}`
  };
  const def2 = {
    keyword: Object.keys(KWDs),
    type: "number",
    schemaType: "number",
    $data: true,
    error,
    code(cxt) {
      const { keyword: keyword2, data, schemaCode } = cxt;
      cxt.fail$data((0, codegen_1._)`${data} ${KWDs[keyword2].fail} ${schemaCode} || isNaN(${data})`);
    }
  };
  limitNumber.default = def2;
  return limitNumber;
}
var multipleOf = {};
var hasRequiredMultipleOf;
function requireMultipleOf() {
  if (hasRequiredMultipleOf) return multipleOf;
  hasRequiredMultipleOf = 1;
  Object.defineProperty(multipleOf, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const error = {
    message: ({ schemaCode }) => (0, codegen_1.str)`must be multiple of ${schemaCode}`,
    params: ({ schemaCode }) => (0, codegen_1._)`{multipleOf: ${schemaCode}}`
  };
  const def2 = {
    keyword: "multipleOf",
    type: "number",
    schemaType: "number",
    $data: true,
    error,
    code(cxt) {
      const { gen, data, schemaCode, it } = cxt;
      const prec = it.opts.multipleOfPrecision;
      const res = gen.let("res");
      const invalid2 = prec ? (0, codegen_1._)`Math.abs(Math.round(${res}) - ${res}) > 1e-${prec}` : (0, codegen_1._)`${res} !== parseInt(${res})`;
      cxt.fail$data((0, codegen_1._)`(${schemaCode} === 0 || (${res} = ${data}/${schemaCode}, ${invalid2}))`);
    }
  };
  multipleOf.default = def2;
  return multipleOf;
}
var limitLength = {};
var ucs2length = {};
var hasRequiredUcs2length;
function requireUcs2length() {
  if (hasRequiredUcs2length) return ucs2length;
  hasRequiredUcs2length = 1;
  Object.defineProperty(ucs2length, "__esModule", { value: true });
  function ucs2length$1(str2) {
    const len = str2.length;
    let length = 0;
    let pos = 0;
    let value;
    while (pos < len) {
      length++;
      value = str2.charCodeAt(pos++);
      if (value >= 55296 && value <= 56319 && pos < len) {
        value = str2.charCodeAt(pos);
        if ((value & 64512) === 56320)
          pos++;
      }
    }
    return length;
  }
  ucs2length.default = ucs2length$1;
  ucs2length$1.code = 'require("ajv/dist/runtime/ucs2length").default';
  return ucs2length;
}
var hasRequiredLimitLength;
function requireLimitLength() {
  if (hasRequiredLimitLength) return limitLength;
  hasRequiredLimitLength = 1;
  Object.defineProperty(limitLength, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const ucs2length_1 = /* @__PURE__ */ requireUcs2length();
  const error = {
    message({ keyword: keyword2, schemaCode }) {
      const comp = keyword2 === "maxLength" ? "more" : "fewer";
      return (0, codegen_1.str)`must NOT have ${comp} than ${schemaCode} characters`;
    },
    params: ({ schemaCode }) => (0, codegen_1._)`{limit: ${schemaCode}}`
  };
  const def2 = {
    keyword: ["maxLength", "minLength"],
    type: "string",
    schemaType: "number",
    $data: true,
    error,
    code(cxt) {
      const { keyword: keyword2, data, schemaCode, it } = cxt;
      const op = keyword2 === "maxLength" ? codegen_1.operators.GT : codegen_1.operators.LT;
      const len = it.opts.unicode === false ? (0, codegen_1._)`${data}.length` : (0, codegen_1._)`${(0, util_1.useFunc)(cxt.gen, ucs2length_1.default)}(${data})`;
      cxt.fail$data((0, codegen_1._)`${len} ${op} ${schemaCode}`);
    }
  };
  limitLength.default = def2;
  return limitLength;
}
var pattern = {};
var hasRequiredPattern;
function requirePattern() {
  if (hasRequiredPattern) return pattern;
  hasRequiredPattern = 1;
  Object.defineProperty(pattern, "__esModule", { value: true });
  const code_1 = /* @__PURE__ */ requireCode();
  const util_1 = /* @__PURE__ */ requireUtil();
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const error = {
    message: ({ schemaCode }) => (0, codegen_1.str)`must match pattern "${schemaCode}"`,
    params: ({ schemaCode }) => (0, codegen_1._)`{pattern: ${schemaCode}}`
  };
  const def2 = {
    keyword: "pattern",
    type: "string",
    schemaType: "string",
    $data: true,
    error,
    code(cxt) {
      const { gen, data, $data, schema: schema2, schemaCode, it } = cxt;
      const u = it.opts.unicodeRegExp ? "u" : "";
      if ($data) {
        const { regExp } = it.opts.code;
        const regExpCode = regExp.code === "new RegExp" ? (0, codegen_1._)`new RegExp` : (0, util_1.useFunc)(gen, regExp);
        const valid = gen.let("valid");
        gen.try(() => gen.assign(valid, (0, codegen_1._)`${regExpCode}(${schemaCode}, ${u}).test(${data})`), () => gen.assign(valid, false));
        cxt.fail$data((0, codegen_1._)`!${valid}`);
      } else {
        const regExp = (0, code_1.usePattern)(cxt, schema2);
        cxt.fail$data((0, codegen_1._)`!${regExp}.test(${data})`);
      }
    }
  };
  pattern.default = def2;
  return pattern;
}
var limitProperties = {};
var hasRequiredLimitProperties;
function requireLimitProperties() {
  if (hasRequiredLimitProperties) return limitProperties;
  hasRequiredLimitProperties = 1;
  Object.defineProperty(limitProperties, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const error = {
    message({ keyword: keyword2, schemaCode }) {
      const comp = keyword2 === "maxProperties" ? "more" : "fewer";
      return (0, codegen_1.str)`must NOT have ${comp} than ${schemaCode} properties`;
    },
    params: ({ schemaCode }) => (0, codegen_1._)`{limit: ${schemaCode}}`
  };
  const def2 = {
    keyword: ["maxProperties", "minProperties"],
    type: "object",
    schemaType: "number",
    $data: true,
    error,
    code(cxt) {
      const { keyword: keyword2, data, schemaCode } = cxt;
      const op = keyword2 === "maxProperties" ? codegen_1.operators.GT : codegen_1.operators.LT;
      cxt.fail$data((0, codegen_1._)`Object.keys(${data}).length ${op} ${schemaCode}`);
    }
  };
  limitProperties.default = def2;
  return limitProperties;
}
var required = {};
var hasRequiredRequired;
function requireRequired() {
  if (hasRequiredRequired) return required;
  hasRequiredRequired = 1;
  Object.defineProperty(required, "__esModule", { value: true });
  const code_1 = /* @__PURE__ */ requireCode();
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const error = {
    message: ({ params: { missingProperty } }) => (0, codegen_1.str)`must have required property '${missingProperty}'`,
    params: ({ params: { missingProperty } }) => (0, codegen_1._)`{missingProperty: ${missingProperty}}`
  };
  const def2 = {
    keyword: "required",
    type: "object",
    schemaType: "array",
    $data: true,
    error,
    code(cxt) {
      const { gen, schema: schema2, schemaCode, data, $data, it } = cxt;
      const { opts } = it;
      if (!$data && schema2.length === 0)
        return;
      const useLoop = schema2.length >= opts.loopRequired;
      if (it.allErrors)
        allErrorsMode();
      else
        exitOnErrorMode();
      if (opts.strictRequired) {
        const props = cxt.parentSchema.properties;
        const { definedProperties } = cxt.it;
        for (const requiredKey of schema2) {
          if ((props === null || props === void 0 ? void 0 : props[requiredKey]) === void 0 && !definedProperties.has(requiredKey)) {
            const schemaPath = it.schemaEnv.baseId + it.errSchemaPath;
            const msg = `required property "${requiredKey}" is not defined at "${schemaPath}" (strictRequired)`;
            (0, util_1.checkStrictMode)(it, msg, it.opts.strictRequired);
          }
        }
      }
      function allErrorsMode() {
        if (useLoop || $data) {
          cxt.block$data(codegen_1.nil, loopAllRequired);
        } else {
          for (const prop of schema2) {
            (0, code_1.checkReportMissingProp)(cxt, prop);
          }
        }
      }
      function exitOnErrorMode() {
        const missing = gen.let("missing");
        if (useLoop || $data) {
          const valid = gen.let("valid", true);
          cxt.block$data(valid, () => loopUntilMissing(missing, valid));
          cxt.ok(valid);
        } else {
          gen.if((0, code_1.checkMissingProp)(cxt, schema2, missing));
          (0, code_1.reportMissingProp)(cxt, missing);
          gen.else();
        }
      }
      function loopAllRequired() {
        gen.forOf("prop", schemaCode, (prop) => {
          cxt.setParams({ missingProperty: prop });
          gen.if((0, code_1.noPropertyInData)(gen, data, prop, opts.ownProperties), () => cxt.error());
        });
      }
      function loopUntilMissing(missing, valid) {
        cxt.setParams({ missingProperty: missing });
        gen.forOf(missing, schemaCode, () => {
          gen.assign(valid, (0, code_1.propertyInData)(gen, data, missing, opts.ownProperties));
          gen.if((0, codegen_1.not)(valid), () => {
            cxt.error();
            gen.break();
          });
        }, codegen_1.nil);
      }
    }
  };
  required.default = def2;
  return required;
}
var limitItems = {};
var hasRequiredLimitItems;
function requireLimitItems() {
  if (hasRequiredLimitItems) return limitItems;
  hasRequiredLimitItems = 1;
  Object.defineProperty(limitItems, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const error = {
    message({ keyword: keyword2, schemaCode }) {
      const comp = keyword2 === "maxItems" ? "more" : "fewer";
      return (0, codegen_1.str)`must NOT have ${comp} than ${schemaCode} items`;
    },
    params: ({ schemaCode }) => (0, codegen_1._)`{limit: ${schemaCode}}`
  };
  const def2 = {
    keyword: ["maxItems", "minItems"],
    type: "array",
    schemaType: "number",
    $data: true,
    error,
    code(cxt) {
      const { keyword: keyword2, data, schemaCode } = cxt;
      const op = keyword2 === "maxItems" ? codegen_1.operators.GT : codegen_1.operators.LT;
      cxt.fail$data((0, codegen_1._)`${data}.length ${op} ${schemaCode}`);
    }
  };
  limitItems.default = def2;
  return limitItems;
}
var uniqueItems = {};
var equal = {};
var hasRequiredEqual;
function requireEqual() {
  if (hasRequiredEqual) return equal;
  hasRequiredEqual = 1;
  Object.defineProperty(equal, "__esModule", { value: true });
  const equal$1 = requireFastDeepEqual();
  equal$1.code = 'require("ajv/dist/runtime/equal").default';
  equal.default = equal$1;
  return equal;
}
var hasRequiredUniqueItems;
function requireUniqueItems() {
  if (hasRequiredUniqueItems) return uniqueItems;
  hasRequiredUniqueItems = 1;
  Object.defineProperty(uniqueItems, "__esModule", { value: true });
  const dataType_1 = /* @__PURE__ */ requireDataType();
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const equal_1 = /* @__PURE__ */ requireEqual();
  const error = {
    message: ({ params: { i, j } }) => (0, codegen_1.str)`must NOT have duplicate items (items ## ${j} and ${i} are identical)`,
    params: ({ params: { i, j } }) => (0, codegen_1._)`{i: ${i}, j: ${j}}`
  };
  const def2 = {
    keyword: "uniqueItems",
    type: "array",
    schemaType: "boolean",
    $data: true,
    error,
    code(cxt) {
      const { gen, data, $data, schema: schema2, parentSchema, schemaCode, it } = cxt;
      if (!$data && !schema2)
        return;
      const valid = gen.let("valid");
      const itemTypes = parentSchema.items ? (0, dataType_1.getSchemaTypes)(parentSchema.items) : [];
      cxt.block$data(valid, validateUniqueItems, (0, codegen_1._)`${schemaCode} === false`);
      cxt.ok(valid);
      function validateUniqueItems() {
        const i = gen.let("i", (0, codegen_1._)`${data}.length`);
        const j = gen.let("j");
        cxt.setParams({ i, j });
        gen.assign(valid, true);
        gen.if((0, codegen_1._)`${i} > 1`, () => (canOptimize() ? loopN : loopN2)(i, j));
      }
      function canOptimize() {
        return itemTypes.length > 0 && !itemTypes.some((t) => t === "object" || t === "array");
      }
      function loopN(i, j) {
        const item = gen.name("item");
        const wrongType = (0, dataType_1.checkDataTypes)(itemTypes, item, it.opts.strictNumbers, dataType_1.DataType.Wrong);
        const indices = gen.const("indices", (0, codegen_1._)`{}`);
        gen.for((0, codegen_1._)`;${i}--;`, () => {
          gen.let(item, (0, codegen_1._)`${data}[${i}]`);
          gen.if(wrongType, (0, codegen_1._)`continue`);
          if (itemTypes.length > 1)
            gen.if((0, codegen_1._)`typeof ${item} == "string"`, (0, codegen_1._)`${item} += "_"`);
          gen.if((0, codegen_1._)`typeof ${indices}[${item}] == "number"`, () => {
            gen.assign(j, (0, codegen_1._)`${indices}[${item}]`);
            cxt.error();
            gen.assign(valid, false).break();
          }).code((0, codegen_1._)`${indices}[${item}] = ${i}`);
        });
      }
      function loopN2(i, j) {
        const eql = (0, util_1.useFunc)(gen, equal_1.default);
        const outer = gen.name("outer");
        gen.label(outer).for((0, codegen_1._)`;${i}--;`, () => gen.for((0, codegen_1._)`${j} = ${i}; ${j}--;`, () => gen.if((0, codegen_1._)`${eql}(${data}[${i}], ${data}[${j}])`, () => {
          cxt.error();
          gen.assign(valid, false).break(outer);
        })));
      }
    }
  };
  uniqueItems.default = def2;
  return uniqueItems;
}
var _const = {};
var hasRequired_const;
function require_const() {
  if (hasRequired_const) return _const;
  hasRequired_const = 1;
  Object.defineProperty(_const, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const equal_1 = /* @__PURE__ */ requireEqual();
  const error = {
    message: "must be equal to constant",
    params: ({ schemaCode }) => (0, codegen_1._)`{allowedValue: ${schemaCode}}`
  };
  const def2 = {
    keyword: "const",
    $data: true,
    error,
    code(cxt) {
      const { gen, data, $data, schemaCode, schema: schema2 } = cxt;
      if ($data || schema2 && typeof schema2 == "object") {
        cxt.fail$data((0, codegen_1._)`!${(0, util_1.useFunc)(gen, equal_1.default)}(${data}, ${schemaCode})`);
      } else {
        cxt.fail((0, codegen_1._)`${schema2} !== ${data}`);
      }
    }
  };
  _const.default = def2;
  return _const;
}
var _enum = {};
var hasRequired_enum;
function require_enum() {
  if (hasRequired_enum) return _enum;
  hasRequired_enum = 1;
  Object.defineProperty(_enum, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const equal_1 = /* @__PURE__ */ requireEqual();
  const error = {
    message: "must be equal to one of the allowed values",
    params: ({ schemaCode }) => (0, codegen_1._)`{allowedValues: ${schemaCode}}`
  };
  const def2 = {
    keyword: "enum",
    schemaType: "array",
    $data: true,
    error,
    code(cxt) {
      const { gen, data, $data, schema: schema2, schemaCode, it } = cxt;
      if (!$data && schema2.length === 0)
        throw new Error("enum must have non-empty array");
      const useLoop = schema2.length >= it.opts.loopEnum;
      let eql;
      const getEql = () => eql !== null && eql !== void 0 ? eql : eql = (0, util_1.useFunc)(gen, equal_1.default);
      let valid;
      if (useLoop || $data) {
        valid = gen.let("valid");
        cxt.block$data(valid, loopEnum);
      } else {
        if (!Array.isArray(schema2))
          throw new Error("ajv implementation error");
        const vSchema = gen.const("vSchema", schemaCode);
        valid = (0, codegen_1.or)(...schema2.map((_x, i) => equalCode(vSchema, i)));
      }
      cxt.pass(valid);
      function loopEnum() {
        gen.assign(valid, false);
        gen.forOf("v", schemaCode, (v) => gen.if((0, codegen_1._)`${getEql()}(${data}, ${v})`, () => gen.assign(valid, true).break()));
      }
      function equalCode(vSchema, i) {
        const sch = schema2[i];
        return typeof sch === "object" && sch !== null ? (0, codegen_1._)`${getEql()}(${data}, ${vSchema}[${i}])` : (0, codegen_1._)`${data} === ${sch}`;
      }
    }
  };
  _enum.default = def2;
  return _enum;
}
var hasRequiredValidation;
function requireValidation() {
  if (hasRequiredValidation) return validation;
  hasRequiredValidation = 1;
  Object.defineProperty(validation, "__esModule", { value: true });
  const limitNumber_1 = /* @__PURE__ */ requireLimitNumber();
  const multipleOf_1 = /* @__PURE__ */ requireMultipleOf();
  const limitLength_1 = /* @__PURE__ */ requireLimitLength();
  const pattern_1 = /* @__PURE__ */ requirePattern();
  const limitProperties_1 = /* @__PURE__ */ requireLimitProperties();
  const required_1 = /* @__PURE__ */ requireRequired();
  const limitItems_1 = /* @__PURE__ */ requireLimitItems();
  const uniqueItems_1 = /* @__PURE__ */ requireUniqueItems();
  const const_1 = /* @__PURE__ */ require_const();
  const enum_1 = /* @__PURE__ */ require_enum();
  const validation$1 = [
    // number
    limitNumber_1.default,
    multipleOf_1.default,
    // string
    limitLength_1.default,
    pattern_1.default,
    // object
    limitProperties_1.default,
    required_1.default,
    // array
    limitItems_1.default,
    uniqueItems_1.default,
    // any
    { keyword: "type", schemaType: ["string", "array"] },
    { keyword: "nullable", schemaType: "boolean" },
    const_1.default,
    enum_1.default
  ];
  validation.default = validation$1;
  return validation;
}
var applicator = {};
var additionalItems = {};
var hasRequiredAdditionalItems;
function requireAdditionalItems() {
  if (hasRequiredAdditionalItems) return additionalItems;
  hasRequiredAdditionalItems = 1;
  Object.defineProperty(additionalItems, "__esModule", { value: true });
  additionalItems.validateAdditionalItems = void 0;
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const error = {
    message: ({ params: { len } }) => (0, codegen_1.str)`must NOT have more than ${len} items`,
    params: ({ params: { len } }) => (0, codegen_1._)`{limit: ${len}}`
  };
  const def2 = {
    keyword: "additionalItems",
    type: "array",
    schemaType: ["boolean", "object"],
    before: "uniqueItems",
    error,
    code(cxt) {
      const { parentSchema, it } = cxt;
      const { items: items2 } = parentSchema;
      if (!Array.isArray(items2)) {
        (0, util_1.checkStrictMode)(it, '"additionalItems" is ignored when "items" is not an array of schemas');
        return;
      }
      validateAdditionalItems(cxt, items2);
    }
  };
  function validateAdditionalItems(cxt, items2) {
    const { gen, schema: schema2, data, keyword: keyword2, it } = cxt;
    it.items = true;
    const len = gen.const("len", (0, codegen_1._)`${data}.length`);
    if (schema2 === false) {
      cxt.setParams({ len: items2.length });
      cxt.pass((0, codegen_1._)`${len} <= ${items2.length}`);
    } else if (typeof schema2 == "object" && !(0, util_1.alwaysValidSchema)(it, schema2)) {
      const valid = gen.var("valid", (0, codegen_1._)`${len} <= ${items2.length}`);
      gen.if((0, codegen_1.not)(valid), () => validateItems(valid));
      cxt.ok(valid);
    }
    function validateItems(valid) {
      gen.forRange("i", items2.length, len, (i) => {
        cxt.subschema({ keyword: keyword2, dataProp: i, dataPropType: util_1.Type.Num }, valid);
        if (!it.allErrors)
          gen.if((0, codegen_1.not)(valid), () => gen.break());
      });
    }
  }
  additionalItems.validateAdditionalItems = validateAdditionalItems;
  additionalItems.default = def2;
  return additionalItems;
}
var prefixItems = {};
var items = {};
var hasRequiredItems;
function requireItems() {
  if (hasRequiredItems) return items;
  hasRequiredItems = 1;
  Object.defineProperty(items, "__esModule", { value: true });
  items.validateTuple = void 0;
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const code_1 = /* @__PURE__ */ requireCode();
  const def2 = {
    keyword: "items",
    type: "array",
    schemaType: ["object", "array", "boolean"],
    before: "uniqueItems",
    code(cxt) {
      const { schema: schema2, it } = cxt;
      if (Array.isArray(schema2))
        return validateTuple(cxt, "additionalItems", schema2);
      it.items = true;
      if ((0, util_1.alwaysValidSchema)(it, schema2))
        return;
      cxt.ok((0, code_1.validateArray)(cxt));
    }
  };
  function validateTuple(cxt, extraItems, schArr = cxt.schema) {
    const { gen, parentSchema, data, keyword: keyword2, it } = cxt;
    checkStrictTuple(parentSchema);
    if (it.opts.unevaluated && schArr.length && it.items !== true) {
      it.items = util_1.mergeEvaluated.items(gen, schArr.length, it.items);
    }
    const valid = gen.name("valid");
    const len = gen.const("len", (0, codegen_1._)`${data}.length`);
    schArr.forEach((sch, i) => {
      if ((0, util_1.alwaysValidSchema)(it, sch))
        return;
      gen.if((0, codegen_1._)`${len} > ${i}`, () => cxt.subschema({
        keyword: keyword2,
        schemaProp: i,
        dataProp: i
      }, valid));
      cxt.ok(valid);
    });
    function checkStrictTuple(sch) {
      const { opts, errSchemaPath } = it;
      const l = schArr.length;
      const fullTuple = l === sch.minItems && (l === sch.maxItems || sch[extraItems] === false);
      if (opts.strictTuples && !fullTuple) {
        const msg = `"${keyword2}" is ${l}-tuple, but minItems or maxItems/${extraItems} are not specified or different at path "${errSchemaPath}"`;
        (0, util_1.checkStrictMode)(it, msg, opts.strictTuples);
      }
    }
  }
  items.validateTuple = validateTuple;
  items.default = def2;
  return items;
}
var hasRequiredPrefixItems;
function requirePrefixItems() {
  if (hasRequiredPrefixItems) return prefixItems;
  hasRequiredPrefixItems = 1;
  Object.defineProperty(prefixItems, "__esModule", { value: true });
  const items_1 = /* @__PURE__ */ requireItems();
  const def2 = {
    keyword: "prefixItems",
    type: "array",
    schemaType: ["array"],
    before: "uniqueItems",
    code: (cxt) => (0, items_1.validateTuple)(cxt, "items")
  };
  prefixItems.default = def2;
  return prefixItems;
}
var items2020 = {};
var hasRequiredItems2020;
function requireItems2020() {
  if (hasRequiredItems2020) return items2020;
  hasRequiredItems2020 = 1;
  Object.defineProperty(items2020, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const code_1 = /* @__PURE__ */ requireCode();
  const additionalItems_1 = /* @__PURE__ */ requireAdditionalItems();
  const error = {
    message: ({ params: { len } }) => (0, codegen_1.str)`must NOT have more than ${len} items`,
    params: ({ params: { len } }) => (0, codegen_1._)`{limit: ${len}}`
  };
  const def2 = {
    keyword: "items",
    type: "array",
    schemaType: ["object", "boolean"],
    before: "uniqueItems",
    error,
    code(cxt) {
      const { schema: schema2, parentSchema, it } = cxt;
      const { prefixItems: prefixItems2 } = parentSchema;
      it.items = true;
      if ((0, util_1.alwaysValidSchema)(it, schema2))
        return;
      if (prefixItems2)
        (0, additionalItems_1.validateAdditionalItems)(cxt, prefixItems2);
      else
        cxt.ok((0, code_1.validateArray)(cxt));
    }
  };
  items2020.default = def2;
  return items2020;
}
var contains = {};
var hasRequiredContains;
function requireContains() {
  if (hasRequiredContains) return contains;
  hasRequiredContains = 1;
  Object.defineProperty(contains, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const error = {
    message: ({ params: { min, max } }) => max === void 0 ? (0, codegen_1.str)`must contain at least ${min} valid item(s)` : (0, codegen_1.str)`must contain at least ${min} and no more than ${max} valid item(s)`,
    params: ({ params: { min, max } }) => max === void 0 ? (0, codegen_1._)`{minContains: ${min}}` : (0, codegen_1._)`{minContains: ${min}, maxContains: ${max}}`
  };
  const def2 = {
    keyword: "contains",
    type: "array",
    schemaType: ["object", "boolean"],
    before: "uniqueItems",
    trackErrors: true,
    error,
    code(cxt) {
      const { gen, schema: schema2, parentSchema, data, it } = cxt;
      let min;
      let max;
      const { minContains, maxContains } = parentSchema;
      if (it.opts.next) {
        min = minContains === void 0 ? 1 : minContains;
        max = maxContains;
      } else {
        min = 1;
      }
      const len = gen.const("len", (0, codegen_1._)`${data}.length`);
      cxt.setParams({ min, max });
      if (max === void 0 && min === 0) {
        (0, util_1.checkStrictMode)(it, `"minContains" == 0 without "maxContains": "contains" keyword ignored`);
        return;
      }
      if (max !== void 0 && min > max) {
        (0, util_1.checkStrictMode)(it, `"minContains" > "maxContains" is always invalid`);
        cxt.fail();
        return;
      }
      if ((0, util_1.alwaysValidSchema)(it, schema2)) {
        let cond = (0, codegen_1._)`${len} >= ${min}`;
        if (max !== void 0)
          cond = (0, codegen_1._)`${cond} && ${len} <= ${max}`;
        cxt.pass(cond);
        return;
      }
      it.items = true;
      const valid = gen.name("valid");
      if (max === void 0 && min === 1) {
        validateItems(valid, () => gen.if(valid, () => gen.break()));
      } else if (min === 0) {
        gen.let(valid, true);
        if (max !== void 0)
          gen.if((0, codegen_1._)`${data}.length > 0`, validateItemsWithCount);
      } else {
        gen.let(valid, false);
        validateItemsWithCount();
      }
      cxt.result(valid, () => cxt.reset());
      function validateItemsWithCount() {
        const schValid = gen.name("_valid");
        const count = gen.let("count", 0);
        validateItems(schValid, () => gen.if(schValid, () => checkLimits(count)));
      }
      function validateItems(_valid, block) {
        gen.forRange("i", 0, len, (i) => {
          cxt.subschema({
            keyword: "contains",
            dataProp: i,
            dataPropType: util_1.Type.Num,
            compositeRule: true
          }, _valid);
          block();
        });
      }
      function checkLimits(count) {
        gen.code((0, codegen_1._)`${count}++`);
        if (max === void 0) {
          gen.if((0, codegen_1._)`${count} >= ${min}`, () => gen.assign(valid, true).break());
        } else {
          gen.if((0, codegen_1._)`${count} > ${max}`, () => gen.assign(valid, false).break());
          if (min === 1)
            gen.assign(valid, true);
          else
            gen.if((0, codegen_1._)`${count} >= ${min}`, () => gen.assign(valid, true));
        }
      }
    }
  };
  contains.default = def2;
  return contains;
}
var dependencies = {};
var hasRequiredDependencies;
function requireDependencies() {
  if (hasRequiredDependencies) return dependencies;
  hasRequiredDependencies = 1;
  (function(exports) {
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.validateSchemaDeps = exports.validatePropertyDeps = exports.error = void 0;
    const codegen_1 = /* @__PURE__ */ requireCodegen();
    const util_1 = /* @__PURE__ */ requireUtil();
    const code_1 = /* @__PURE__ */ requireCode();
    exports.error = {
      message: ({ params: { property, depsCount, deps } }) => {
        const property_ies = depsCount === 1 ? "property" : "properties";
        return (0, codegen_1.str)`must have ${property_ies} ${deps} when property ${property} is present`;
      },
      params: ({ params: { property, depsCount, deps, missingProperty } }) => (0, codegen_1._)`{property: ${property},
    missingProperty: ${missingProperty},
    depsCount: ${depsCount},
    deps: ${deps}}`
      // TODO change to reference
    };
    const def2 = {
      keyword: "dependencies",
      type: "object",
      schemaType: "object",
      error: exports.error,
      code(cxt) {
        const [propDeps, schDeps] = splitDependencies(cxt);
        validatePropertyDeps(cxt, propDeps);
        validateSchemaDeps(cxt, schDeps);
      }
    };
    function splitDependencies({ schema: schema2 }) {
      const propertyDeps = {};
      const schemaDeps = {};
      for (const key in schema2) {
        if (key === "__proto__")
          continue;
        const deps = Array.isArray(schema2[key]) ? propertyDeps : schemaDeps;
        deps[key] = schema2[key];
      }
      return [propertyDeps, schemaDeps];
    }
    function validatePropertyDeps(cxt, propertyDeps = cxt.schema) {
      const { gen, data, it } = cxt;
      if (Object.keys(propertyDeps).length === 0)
        return;
      const missing = gen.let("missing");
      for (const prop in propertyDeps) {
        const deps = propertyDeps[prop];
        if (deps.length === 0)
          continue;
        const hasProperty = (0, code_1.propertyInData)(gen, data, prop, it.opts.ownProperties);
        cxt.setParams({
          property: prop,
          depsCount: deps.length,
          deps: deps.join(", ")
        });
        if (it.allErrors) {
          gen.if(hasProperty, () => {
            for (const depProp of deps) {
              (0, code_1.checkReportMissingProp)(cxt, depProp);
            }
          });
        } else {
          gen.if((0, codegen_1._)`${hasProperty} && (${(0, code_1.checkMissingProp)(cxt, deps, missing)})`);
          (0, code_1.reportMissingProp)(cxt, missing);
          gen.else();
        }
      }
    }
    exports.validatePropertyDeps = validatePropertyDeps;
    function validateSchemaDeps(cxt, schemaDeps = cxt.schema) {
      const { gen, data, keyword: keyword2, it } = cxt;
      const valid = gen.name("valid");
      for (const prop in schemaDeps) {
        if ((0, util_1.alwaysValidSchema)(it, schemaDeps[prop]))
          continue;
        gen.if(
          (0, code_1.propertyInData)(gen, data, prop, it.opts.ownProperties),
          () => {
            const schCxt = cxt.subschema({ keyword: keyword2, schemaProp: prop }, valid);
            cxt.mergeValidEvaluated(schCxt, valid);
          },
          () => gen.var(valid, true)
          // TODO var
        );
        cxt.ok(valid);
      }
    }
    exports.validateSchemaDeps = validateSchemaDeps;
    exports.default = def2;
  })(dependencies);
  return dependencies;
}
var propertyNames = {};
var hasRequiredPropertyNames;
function requirePropertyNames() {
  if (hasRequiredPropertyNames) return propertyNames;
  hasRequiredPropertyNames = 1;
  Object.defineProperty(propertyNames, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const error = {
    message: "property name must be valid",
    params: ({ params }) => (0, codegen_1._)`{propertyName: ${params.propertyName}}`
  };
  const def2 = {
    keyword: "propertyNames",
    type: "object",
    schemaType: ["object", "boolean"],
    error,
    code(cxt) {
      const { gen, schema: schema2, data, it } = cxt;
      if ((0, util_1.alwaysValidSchema)(it, schema2))
        return;
      const valid = gen.name("valid");
      gen.forIn("key", data, (key) => {
        cxt.setParams({ propertyName: key });
        cxt.subschema({
          keyword: "propertyNames",
          data: key,
          dataTypes: ["string"],
          propertyName: key,
          compositeRule: true
        }, valid);
        gen.if((0, codegen_1.not)(valid), () => {
          cxt.error(true);
          if (!it.allErrors)
            gen.break();
        });
      });
      cxt.ok(valid);
    }
  };
  propertyNames.default = def2;
  return propertyNames;
}
var additionalProperties = {};
var hasRequiredAdditionalProperties;
function requireAdditionalProperties() {
  if (hasRequiredAdditionalProperties) return additionalProperties;
  hasRequiredAdditionalProperties = 1;
  Object.defineProperty(additionalProperties, "__esModule", { value: true });
  const code_1 = /* @__PURE__ */ requireCode();
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const names_1 = /* @__PURE__ */ requireNames();
  const util_1 = /* @__PURE__ */ requireUtil();
  const error = {
    message: "must NOT have additional properties",
    params: ({ params }) => (0, codegen_1._)`{additionalProperty: ${params.additionalProperty}}`
  };
  const def2 = {
    keyword: "additionalProperties",
    type: ["object"],
    schemaType: ["boolean", "object"],
    allowUndefined: true,
    trackErrors: true,
    error,
    code(cxt) {
      const { gen, schema: schema2, parentSchema, data, errsCount, it } = cxt;
      if (!errsCount)
        throw new Error("ajv implementation error");
      const { allErrors, opts } = it;
      it.props = true;
      if (opts.removeAdditional !== "all" && (0, util_1.alwaysValidSchema)(it, schema2))
        return;
      const props = (0, code_1.allSchemaProperties)(parentSchema.properties);
      const patProps = (0, code_1.allSchemaProperties)(parentSchema.patternProperties);
      checkAdditionalProperties();
      cxt.ok((0, codegen_1._)`${errsCount} === ${names_1.default.errors}`);
      function checkAdditionalProperties() {
        gen.forIn("key", data, (key) => {
          if (!props.length && !patProps.length)
            additionalPropertyCode(key);
          else
            gen.if(isAdditional(key), () => additionalPropertyCode(key));
        });
      }
      function isAdditional(key) {
        let definedProp;
        if (props.length > 8) {
          const propsSchema = (0, util_1.schemaRefOrVal)(it, parentSchema.properties, "properties");
          definedProp = (0, code_1.isOwnProperty)(gen, propsSchema, key);
        } else if (props.length) {
          definedProp = (0, codegen_1.or)(...props.map((p) => (0, codegen_1._)`${key} === ${p}`));
        } else {
          definedProp = codegen_1.nil;
        }
        if (patProps.length) {
          definedProp = (0, codegen_1.or)(definedProp, ...patProps.map((p) => (0, codegen_1._)`${(0, code_1.usePattern)(cxt, p)}.test(${key})`));
        }
        return (0, codegen_1.not)(definedProp);
      }
      function deleteAdditional(key) {
        gen.code((0, codegen_1._)`delete ${data}[${key}]`);
      }
      function additionalPropertyCode(key) {
        if (opts.removeAdditional === "all" || opts.removeAdditional && schema2 === false) {
          deleteAdditional(key);
          return;
        }
        if (schema2 === false) {
          cxt.setParams({ additionalProperty: key });
          cxt.error();
          if (!allErrors)
            gen.break();
          return;
        }
        if (typeof schema2 == "object" && !(0, util_1.alwaysValidSchema)(it, schema2)) {
          const valid = gen.name("valid");
          if (opts.removeAdditional === "failing") {
            applyAdditionalSchema(key, valid, false);
            gen.if((0, codegen_1.not)(valid), () => {
              cxt.reset();
              deleteAdditional(key);
            });
          } else {
            applyAdditionalSchema(key, valid);
            if (!allErrors)
              gen.if((0, codegen_1.not)(valid), () => gen.break());
          }
        }
      }
      function applyAdditionalSchema(key, valid, errors2) {
        const subschema2 = {
          keyword: "additionalProperties",
          dataProp: key,
          dataPropType: util_1.Type.Str
        };
        if (errors2 === false) {
          Object.assign(subschema2, {
            compositeRule: true,
            createErrors: false,
            allErrors: false
          });
        }
        cxt.subschema(subschema2, valid);
      }
    }
  };
  additionalProperties.default = def2;
  return additionalProperties;
}
var properties$8 = {};
var hasRequiredProperties;
function requireProperties() {
  if (hasRequiredProperties) return properties$8;
  hasRequiredProperties = 1;
  Object.defineProperty(properties$8, "__esModule", { value: true });
  const validate_1 = /* @__PURE__ */ requireValidate();
  const code_1 = /* @__PURE__ */ requireCode();
  const util_1 = /* @__PURE__ */ requireUtil();
  const additionalProperties_1 = /* @__PURE__ */ requireAdditionalProperties();
  const def2 = {
    keyword: "properties",
    type: "object",
    schemaType: "object",
    code(cxt) {
      const { gen, schema: schema2, parentSchema, data, it } = cxt;
      if (it.opts.removeAdditional === "all" && parentSchema.additionalProperties === void 0) {
        additionalProperties_1.default.code(new validate_1.KeywordCxt(it, additionalProperties_1.default, "additionalProperties"));
      }
      const allProps = (0, code_1.allSchemaProperties)(schema2);
      for (const prop of allProps) {
        it.definedProperties.add(prop);
      }
      if (it.opts.unevaluated && allProps.length && it.props !== true) {
        it.props = util_1.mergeEvaluated.props(gen, (0, util_1.toHash)(allProps), it.props);
      }
      const properties2 = allProps.filter((p) => !(0, util_1.alwaysValidSchema)(it, schema2[p]));
      if (properties2.length === 0)
        return;
      const valid = gen.name("valid");
      for (const prop of properties2) {
        if (hasDefault(prop)) {
          applyPropertySchema(prop);
        } else {
          gen.if((0, code_1.propertyInData)(gen, data, prop, it.opts.ownProperties));
          applyPropertySchema(prop);
          if (!it.allErrors)
            gen.else().var(valid, true);
          gen.endIf();
        }
        cxt.it.definedProperties.add(prop);
        cxt.ok(valid);
      }
      function hasDefault(prop) {
        return it.opts.useDefaults && !it.compositeRule && schema2[prop].default !== void 0;
      }
      function applyPropertySchema(prop) {
        cxt.subschema({
          keyword: "properties",
          schemaProp: prop,
          dataProp: prop
        }, valid);
      }
    }
  };
  properties$8.default = def2;
  return properties$8;
}
var patternProperties = {};
var hasRequiredPatternProperties;
function requirePatternProperties() {
  if (hasRequiredPatternProperties) return patternProperties;
  hasRequiredPatternProperties = 1;
  Object.defineProperty(patternProperties, "__esModule", { value: true });
  const code_1 = /* @__PURE__ */ requireCode();
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const util_2 = /* @__PURE__ */ requireUtil();
  const def2 = {
    keyword: "patternProperties",
    type: "object",
    schemaType: "object",
    code(cxt) {
      const { gen, schema: schema2, data, parentSchema, it } = cxt;
      const { opts } = it;
      const patterns = (0, code_1.allSchemaProperties)(schema2);
      const alwaysValidPatterns = patterns.filter((p) => (0, util_1.alwaysValidSchema)(it, schema2[p]));
      if (patterns.length === 0 || alwaysValidPatterns.length === patterns.length && (!it.opts.unevaluated || it.props === true)) {
        return;
      }
      const checkProperties = opts.strictSchema && !opts.allowMatchingProperties && parentSchema.properties;
      const valid = gen.name("valid");
      if (it.props !== true && !(it.props instanceof codegen_1.Name)) {
        it.props = (0, util_2.evaluatedPropsToName)(gen, it.props);
      }
      const { props } = it;
      validatePatternProperties();
      function validatePatternProperties() {
        for (const pat of patterns) {
          if (checkProperties)
            checkMatchingProperties(pat);
          if (it.allErrors) {
            validateProperties(pat);
          } else {
            gen.var(valid, true);
            validateProperties(pat);
            gen.if(valid);
          }
        }
      }
      function checkMatchingProperties(pat) {
        for (const prop in checkProperties) {
          if (new RegExp(pat).test(prop)) {
            (0, util_1.checkStrictMode)(it, `property ${prop} matches pattern ${pat} (use allowMatchingProperties)`);
          }
        }
      }
      function validateProperties(pat) {
        gen.forIn("key", data, (key) => {
          gen.if((0, codegen_1._)`${(0, code_1.usePattern)(cxt, pat)}.test(${key})`, () => {
            const alwaysValid = alwaysValidPatterns.includes(pat);
            if (!alwaysValid) {
              cxt.subschema({
                keyword: "patternProperties",
                schemaProp: pat,
                dataProp: key,
                dataPropType: util_2.Type.Str
              }, valid);
            }
            if (it.opts.unevaluated && props !== true) {
              gen.assign((0, codegen_1._)`${props}[${key}]`, true);
            } else if (!alwaysValid && !it.allErrors) {
              gen.if((0, codegen_1.not)(valid), () => gen.break());
            }
          });
        });
      }
    }
  };
  patternProperties.default = def2;
  return patternProperties;
}
var not = {};
var hasRequiredNot;
function requireNot() {
  if (hasRequiredNot) return not;
  hasRequiredNot = 1;
  Object.defineProperty(not, "__esModule", { value: true });
  const util_1 = /* @__PURE__ */ requireUtil();
  const def2 = {
    keyword: "not",
    schemaType: ["object", "boolean"],
    trackErrors: true,
    code(cxt) {
      const { gen, schema: schema2, it } = cxt;
      if ((0, util_1.alwaysValidSchema)(it, schema2)) {
        cxt.fail();
        return;
      }
      const valid = gen.name("valid");
      cxt.subschema({
        keyword: "not",
        compositeRule: true,
        createErrors: false,
        allErrors: false
      }, valid);
      cxt.failResult(valid, () => cxt.reset(), () => cxt.error());
    },
    error: { message: "must NOT be valid" }
  };
  not.default = def2;
  return not;
}
var anyOf = {};
var hasRequiredAnyOf;
function requireAnyOf() {
  if (hasRequiredAnyOf) return anyOf;
  hasRequiredAnyOf = 1;
  Object.defineProperty(anyOf, "__esModule", { value: true });
  const code_1 = /* @__PURE__ */ requireCode();
  const def2 = {
    keyword: "anyOf",
    schemaType: "array",
    trackErrors: true,
    code: code_1.validateUnion,
    error: { message: "must match a schema in anyOf" }
  };
  anyOf.default = def2;
  return anyOf;
}
var oneOf = {};
var hasRequiredOneOf;
function requireOneOf() {
  if (hasRequiredOneOf) return oneOf;
  hasRequiredOneOf = 1;
  Object.defineProperty(oneOf, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const error = {
    message: "must match exactly one schema in oneOf",
    params: ({ params }) => (0, codegen_1._)`{passingSchemas: ${params.passing}}`
  };
  const def2 = {
    keyword: "oneOf",
    schemaType: "array",
    trackErrors: true,
    error,
    code(cxt) {
      const { gen, schema: schema2, parentSchema, it } = cxt;
      if (!Array.isArray(schema2))
        throw new Error("ajv implementation error");
      if (it.opts.discriminator && parentSchema.discriminator)
        return;
      const schArr = schema2;
      const valid = gen.let("valid", false);
      const passing = gen.let("passing", null);
      const schValid = gen.name("_valid");
      cxt.setParams({ passing });
      gen.block(validateOneOf);
      cxt.result(valid, () => cxt.reset(), () => cxt.error(true));
      function validateOneOf() {
        schArr.forEach((sch, i) => {
          let schCxt;
          if ((0, util_1.alwaysValidSchema)(it, sch)) {
            gen.var(schValid, true);
          } else {
            schCxt = cxt.subschema({
              keyword: "oneOf",
              schemaProp: i,
              compositeRule: true
            }, schValid);
          }
          if (i > 0) {
            gen.if((0, codegen_1._)`${schValid} && ${valid}`).assign(valid, false).assign(passing, (0, codegen_1._)`[${passing}, ${i}]`).else();
          }
          gen.if(schValid, () => {
            gen.assign(valid, true);
            gen.assign(passing, i);
            if (schCxt)
              cxt.mergeEvaluated(schCxt, codegen_1.Name);
          });
        });
      }
    }
  };
  oneOf.default = def2;
  return oneOf;
}
var allOf$1 = {};
var hasRequiredAllOf;
function requireAllOf() {
  if (hasRequiredAllOf) return allOf$1;
  hasRequiredAllOf = 1;
  Object.defineProperty(allOf$1, "__esModule", { value: true });
  const util_1 = /* @__PURE__ */ requireUtil();
  const def2 = {
    keyword: "allOf",
    schemaType: "array",
    code(cxt) {
      const { gen, schema: schema2, it } = cxt;
      if (!Array.isArray(schema2))
        throw new Error("ajv implementation error");
      const valid = gen.name("valid");
      schema2.forEach((sch, i) => {
        if ((0, util_1.alwaysValidSchema)(it, sch))
          return;
        const schCxt = cxt.subschema({ keyword: "allOf", schemaProp: i }, valid);
        cxt.ok(valid);
        cxt.mergeEvaluated(schCxt);
      });
    }
  };
  allOf$1.default = def2;
  return allOf$1;
}
var _if = {};
var hasRequired_if;
function require_if() {
  if (hasRequired_if) return _if;
  hasRequired_if = 1;
  Object.defineProperty(_if, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const error = {
    message: ({ params }) => (0, codegen_1.str)`must match "${params.ifClause}" schema`,
    params: ({ params }) => (0, codegen_1._)`{failingKeyword: ${params.ifClause}}`
  };
  const def2 = {
    keyword: "if",
    schemaType: ["object", "boolean"],
    trackErrors: true,
    error,
    code(cxt) {
      const { gen, parentSchema, it } = cxt;
      if (parentSchema.then === void 0 && parentSchema.else === void 0) {
        (0, util_1.checkStrictMode)(it, '"if" without "then" and "else" is ignored');
      }
      const hasThen = hasSchema(it, "then");
      const hasElse = hasSchema(it, "else");
      if (!hasThen && !hasElse)
        return;
      const valid = gen.let("valid", true);
      const schValid = gen.name("_valid");
      validateIf();
      cxt.reset();
      if (hasThen && hasElse) {
        const ifClause = gen.let("ifClause");
        cxt.setParams({ ifClause });
        gen.if(schValid, validateClause("then", ifClause), validateClause("else", ifClause));
      } else if (hasThen) {
        gen.if(schValid, validateClause("then"));
      } else {
        gen.if((0, codegen_1.not)(schValid), validateClause("else"));
      }
      cxt.pass(valid, () => cxt.error(true));
      function validateIf() {
        const schCxt = cxt.subschema({
          keyword: "if",
          compositeRule: true,
          createErrors: false,
          allErrors: false
        }, schValid);
        cxt.mergeEvaluated(schCxt);
      }
      function validateClause(keyword2, ifClause) {
        return () => {
          const schCxt = cxt.subschema({ keyword: keyword2 }, schValid);
          gen.assign(valid, schValid);
          cxt.mergeValidEvaluated(schCxt, valid);
          if (ifClause)
            gen.assign(ifClause, (0, codegen_1._)`${keyword2}`);
          else
            cxt.setParams({ ifClause: keyword2 });
        };
      }
    }
  };
  function hasSchema(it, keyword2) {
    const schema2 = it.schema[keyword2];
    return schema2 !== void 0 && !(0, util_1.alwaysValidSchema)(it, schema2);
  }
  _if.default = def2;
  return _if;
}
var thenElse = {};
var hasRequiredThenElse;
function requireThenElse() {
  if (hasRequiredThenElse) return thenElse;
  hasRequiredThenElse = 1;
  Object.defineProperty(thenElse, "__esModule", { value: true });
  const util_1 = /* @__PURE__ */ requireUtil();
  const def2 = {
    keyword: ["then", "else"],
    schemaType: ["object", "boolean"],
    code({ keyword: keyword2, parentSchema, it }) {
      if (parentSchema.if === void 0)
        (0, util_1.checkStrictMode)(it, `"${keyword2}" without "if" is ignored`);
    }
  };
  thenElse.default = def2;
  return thenElse;
}
var hasRequiredApplicator;
function requireApplicator() {
  if (hasRequiredApplicator) return applicator;
  hasRequiredApplicator = 1;
  Object.defineProperty(applicator, "__esModule", { value: true });
  const additionalItems_1 = /* @__PURE__ */ requireAdditionalItems();
  const prefixItems_1 = /* @__PURE__ */ requirePrefixItems();
  const items_1 = /* @__PURE__ */ requireItems();
  const items2020_1 = /* @__PURE__ */ requireItems2020();
  const contains_1 = /* @__PURE__ */ requireContains();
  const dependencies_1 = /* @__PURE__ */ requireDependencies();
  const propertyNames_1 = /* @__PURE__ */ requirePropertyNames();
  const additionalProperties_1 = /* @__PURE__ */ requireAdditionalProperties();
  const properties_1 = /* @__PURE__ */ requireProperties();
  const patternProperties_1 = /* @__PURE__ */ requirePatternProperties();
  const not_1 = /* @__PURE__ */ requireNot();
  const anyOf_1 = /* @__PURE__ */ requireAnyOf();
  const oneOf_1 = /* @__PURE__ */ requireOneOf();
  const allOf_1 = /* @__PURE__ */ requireAllOf();
  const if_1 = /* @__PURE__ */ require_if();
  const thenElse_1 = /* @__PURE__ */ requireThenElse();
  function getApplicator(draft20202 = false) {
    const applicator2 = [
      // any
      not_1.default,
      anyOf_1.default,
      oneOf_1.default,
      allOf_1.default,
      if_1.default,
      thenElse_1.default,
      // object
      propertyNames_1.default,
      additionalProperties_1.default,
      dependencies_1.default,
      properties_1.default,
      patternProperties_1.default
    ];
    if (draft20202)
      applicator2.push(prefixItems_1.default, items2020_1.default);
    else
      applicator2.push(additionalItems_1.default, items_1.default);
    applicator2.push(contains_1.default);
    return applicator2;
  }
  applicator.default = getApplicator;
  return applicator;
}
var dynamic = {};
var dynamicAnchor = {};
var hasRequiredDynamicAnchor;
function requireDynamicAnchor() {
  if (hasRequiredDynamicAnchor) return dynamicAnchor;
  hasRequiredDynamicAnchor = 1;
  Object.defineProperty(dynamicAnchor, "__esModule", { value: true });
  dynamicAnchor.dynamicAnchor = void 0;
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const names_1 = /* @__PURE__ */ requireNames();
  const compile_1 = /* @__PURE__ */ requireCompile();
  const ref_1 = /* @__PURE__ */ requireRef();
  const def2 = {
    keyword: "$dynamicAnchor",
    schemaType: "string",
    code: (cxt) => dynamicAnchor$1(cxt, cxt.schema)
  };
  function dynamicAnchor$1(cxt, anchor) {
    const { gen, it } = cxt;
    it.schemaEnv.root.dynamicAnchors[anchor] = true;
    const v = (0, codegen_1._)`${names_1.default.dynamicAnchors}${(0, codegen_1.getProperty)(anchor)}`;
    const validate2 = it.errSchemaPath === "#" ? it.validateName : _getValidate(cxt);
    gen.if((0, codegen_1._)`!${v}`, () => gen.assign(v, validate2));
  }
  dynamicAnchor.dynamicAnchor = dynamicAnchor$1;
  function _getValidate(cxt) {
    const { schemaEnv, schema: schema2, self: self2 } = cxt.it;
    const { root, baseId, localRefs, meta } = schemaEnv.root;
    const { schemaId } = self2.opts;
    const sch = new compile_1.SchemaEnv({ schema: schema2, schemaId, root, baseId, localRefs, meta });
    compile_1.compileSchema.call(self2, sch);
    return (0, ref_1.getValidate)(cxt, sch);
  }
  dynamicAnchor.default = def2;
  return dynamicAnchor;
}
var dynamicRef = {};
var hasRequiredDynamicRef;
function requireDynamicRef() {
  if (hasRequiredDynamicRef) return dynamicRef;
  hasRequiredDynamicRef = 1;
  Object.defineProperty(dynamicRef, "__esModule", { value: true });
  dynamicRef.dynamicRef = void 0;
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const names_1 = /* @__PURE__ */ requireNames();
  const ref_1 = /* @__PURE__ */ requireRef();
  const def2 = {
    keyword: "$dynamicRef",
    schemaType: "string",
    code: (cxt) => dynamicRef$1(cxt, cxt.schema)
  };
  function dynamicRef$1(cxt, ref2) {
    const { gen, keyword: keyword2, it } = cxt;
    if (ref2[0] !== "#")
      throw new Error(`"${keyword2}" only supports hash fragment reference`);
    const anchor = ref2.slice(1);
    if (it.allErrors) {
      _dynamicRef();
    } else {
      const valid = gen.let("valid", false);
      _dynamicRef(valid);
      cxt.ok(valid);
    }
    function _dynamicRef(valid) {
      if (it.schemaEnv.root.dynamicAnchors[anchor]) {
        const v = gen.let("_v", (0, codegen_1._)`${names_1.default.dynamicAnchors}${(0, codegen_1.getProperty)(anchor)}`);
        gen.if(v, _callRef(v, valid), _callRef(it.validateName, valid));
      } else {
        _callRef(it.validateName, valid)();
      }
    }
    function _callRef(validate2, valid) {
      return valid ? () => gen.block(() => {
        (0, ref_1.callRef)(cxt, validate2);
        gen.let(valid, true);
      }) : () => (0, ref_1.callRef)(cxt, validate2);
    }
  }
  dynamicRef.dynamicRef = dynamicRef$1;
  dynamicRef.default = def2;
  return dynamicRef;
}
var recursiveAnchor = {};
var hasRequiredRecursiveAnchor;
function requireRecursiveAnchor() {
  if (hasRequiredRecursiveAnchor) return recursiveAnchor;
  hasRequiredRecursiveAnchor = 1;
  Object.defineProperty(recursiveAnchor, "__esModule", { value: true });
  const dynamicAnchor_1 = /* @__PURE__ */ requireDynamicAnchor();
  const util_1 = /* @__PURE__ */ requireUtil();
  const def2 = {
    keyword: "$recursiveAnchor",
    schemaType: "boolean",
    code(cxt) {
      if (cxt.schema)
        (0, dynamicAnchor_1.dynamicAnchor)(cxt, "");
      else
        (0, util_1.checkStrictMode)(cxt.it, "$recursiveAnchor: false is ignored");
    }
  };
  recursiveAnchor.default = def2;
  return recursiveAnchor;
}
var recursiveRef = {};
var hasRequiredRecursiveRef;
function requireRecursiveRef() {
  if (hasRequiredRecursiveRef) return recursiveRef;
  hasRequiredRecursiveRef = 1;
  Object.defineProperty(recursiveRef, "__esModule", { value: true });
  const dynamicRef_1 = /* @__PURE__ */ requireDynamicRef();
  const def2 = {
    keyword: "$recursiveRef",
    schemaType: "string",
    code: (cxt) => (0, dynamicRef_1.dynamicRef)(cxt, cxt.schema)
  };
  recursiveRef.default = def2;
  return recursiveRef;
}
var hasRequiredDynamic;
function requireDynamic() {
  if (hasRequiredDynamic) return dynamic;
  hasRequiredDynamic = 1;
  Object.defineProperty(dynamic, "__esModule", { value: true });
  const dynamicAnchor_1 = /* @__PURE__ */ requireDynamicAnchor();
  const dynamicRef_1 = /* @__PURE__ */ requireDynamicRef();
  const recursiveAnchor_1 = /* @__PURE__ */ requireRecursiveAnchor();
  const recursiveRef_1 = /* @__PURE__ */ requireRecursiveRef();
  const dynamic$1 = [dynamicAnchor_1.default, dynamicRef_1.default, recursiveAnchor_1.default, recursiveRef_1.default];
  dynamic.default = dynamic$1;
  return dynamic;
}
var next = {};
var dependentRequired = {};
var hasRequiredDependentRequired;
function requireDependentRequired() {
  if (hasRequiredDependentRequired) return dependentRequired;
  hasRequiredDependentRequired = 1;
  Object.defineProperty(dependentRequired, "__esModule", { value: true });
  const dependencies_1 = /* @__PURE__ */ requireDependencies();
  const def2 = {
    keyword: "dependentRequired",
    type: "object",
    schemaType: "object",
    error: dependencies_1.error,
    code: (cxt) => (0, dependencies_1.validatePropertyDeps)(cxt)
  };
  dependentRequired.default = def2;
  return dependentRequired;
}
var dependentSchemas = {};
var hasRequiredDependentSchemas;
function requireDependentSchemas() {
  if (hasRequiredDependentSchemas) return dependentSchemas;
  hasRequiredDependentSchemas = 1;
  Object.defineProperty(dependentSchemas, "__esModule", { value: true });
  const dependencies_1 = /* @__PURE__ */ requireDependencies();
  const def2 = {
    keyword: "dependentSchemas",
    type: "object",
    schemaType: "object",
    code: (cxt) => (0, dependencies_1.validateSchemaDeps)(cxt)
  };
  dependentSchemas.default = def2;
  return dependentSchemas;
}
var limitContains = {};
var hasRequiredLimitContains;
function requireLimitContains() {
  if (hasRequiredLimitContains) return limitContains;
  hasRequiredLimitContains = 1;
  Object.defineProperty(limitContains, "__esModule", { value: true });
  const util_1 = /* @__PURE__ */ requireUtil();
  const def2 = {
    keyword: ["maxContains", "minContains"],
    type: "array",
    schemaType: "number",
    code({ keyword: keyword2, parentSchema, it }) {
      if (parentSchema.contains === void 0) {
        (0, util_1.checkStrictMode)(it, `"${keyword2}" without "contains" is ignored`);
      }
    }
  };
  limitContains.default = def2;
  return limitContains;
}
var hasRequiredNext;
function requireNext() {
  if (hasRequiredNext) return next;
  hasRequiredNext = 1;
  Object.defineProperty(next, "__esModule", { value: true });
  const dependentRequired_1 = /* @__PURE__ */ requireDependentRequired();
  const dependentSchemas_1 = /* @__PURE__ */ requireDependentSchemas();
  const limitContains_1 = /* @__PURE__ */ requireLimitContains();
  const next$1 = [dependentRequired_1.default, dependentSchemas_1.default, limitContains_1.default];
  next.default = next$1;
  return next;
}
var unevaluated = {};
var unevaluatedProperties = {};
var hasRequiredUnevaluatedProperties;
function requireUnevaluatedProperties() {
  if (hasRequiredUnevaluatedProperties) return unevaluatedProperties;
  hasRequiredUnevaluatedProperties = 1;
  Object.defineProperty(unevaluatedProperties, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const names_1 = /* @__PURE__ */ requireNames();
  const error = {
    message: "must NOT have unevaluated properties",
    params: ({ params }) => (0, codegen_1._)`{unevaluatedProperty: ${params.unevaluatedProperty}}`
  };
  const def2 = {
    keyword: "unevaluatedProperties",
    type: "object",
    schemaType: ["boolean", "object"],
    trackErrors: true,
    error,
    code(cxt) {
      const { gen, schema: schema2, data, errsCount, it } = cxt;
      if (!errsCount)
        throw new Error("ajv implementation error");
      const { allErrors, props } = it;
      if (props instanceof codegen_1.Name) {
        gen.if((0, codegen_1._)`${props} !== true`, () => gen.forIn("key", data, (key) => gen.if(unevaluatedDynamic(props, key), () => unevaluatedPropCode(key))));
      } else if (props !== true) {
        gen.forIn("key", data, (key) => props === void 0 ? unevaluatedPropCode(key) : gen.if(unevaluatedStatic(props, key), () => unevaluatedPropCode(key)));
      }
      it.props = true;
      cxt.ok((0, codegen_1._)`${errsCount} === ${names_1.default.errors}`);
      function unevaluatedPropCode(key) {
        if (schema2 === false) {
          cxt.setParams({ unevaluatedProperty: key });
          cxt.error();
          if (!allErrors)
            gen.break();
          return;
        }
        if (!(0, util_1.alwaysValidSchema)(it, schema2)) {
          const valid = gen.name("valid");
          cxt.subschema({
            keyword: "unevaluatedProperties",
            dataProp: key,
            dataPropType: util_1.Type.Str
          }, valid);
          if (!allErrors)
            gen.if((0, codegen_1.not)(valid), () => gen.break());
        }
      }
      function unevaluatedDynamic(evaluatedProps, key) {
        return (0, codegen_1._)`!${evaluatedProps} || !${evaluatedProps}[${key}]`;
      }
      function unevaluatedStatic(evaluatedProps, key) {
        const ps = [];
        for (const p in evaluatedProps) {
          if (evaluatedProps[p] === true)
            ps.push((0, codegen_1._)`${key} !== ${p}`);
        }
        return (0, codegen_1.and)(...ps);
      }
    }
  };
  unevaluatedProperties.default = def2;
  return unevaluatedProperties;
}
var unevaluatedItems = {};
var hasRequiredUnevaluatedItems;
function requireUnevaluatedItems() {
  if (hasRequiredUnevaluatedItems) return unevaluatedItems;
  hasRequiredUnevaluatedItems = 1;
  Object.defineProperty(unevaluatedItems, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const util_1 = /* @__PURE__ */ requireUtil();
  const error = {
    message: ({ params: { len } }) => (0, codegen_1.str)`must NOT have more than ${len} items`,
    params: ({ params: { len } }) => (0, codegen_1._)`{limit: ${len}}`
  };
  const def2 = {
    keyword: "unevaluatedItems",
    type: "array",
    schemaType: ["boolean", "object"],
    error,
    code(cxt) {
      const { gen, schema: schema2, data, it } = cxt;
      const items2 = it.items || 0;
      if (items2 === true)
        return;
      const len = gen.const("len", (0, codegen_1._)`${data}.length`);
      if (schema2 === false) {
        cxt.setParams({ len: items2 });
        cxt.fail((0, codegen_1._)`${len} > ${items2}`);
      } else if (typeof schema2 == "object" && !(0, util_1.alwaysValidSchema)(it, schema2)) {
        const valid = gen.var("valid", (0, codegen_1._)`${len} <= ${items2}`);
        gen.if((0, codegen_1.not)(valid), () => validateItems(valid, items2));
        cxt.ok(valid);
      }
      it.items = true;
      function validateItems(valid, from) {
        gen.forRange("i", from, len, (i) => {
          cxt.subschema({ keyword: "unevaluatedItems", dataProp: i, dataPropType: util_1.Type.Num }, valid);
          if (!it.allErrors)
            gen.if((0, codegen_1.not)(valid), () => gen.break());
        });
      }
    }
  };
  unevaluatedItems.default = def2;
  return unevaluatedItems;
}
var hasRequiredUnevaluated;
function requireUnevaluated() {
  if (hasRequiredUnevaluated) return unevaluated;
  hasRequiredUnevaluated = 1;
  Object.defineProperty(unevaluated, "__esModule", { value: true });
  const unevaluatedProperties_1 = /* @__PURE__ */ requireUnevaluatedProperties();
  const unevaluatedItems_1 = /* @__PURE__ */ requireUnevaluatedItems();
  const unevaluated$1 = [unevaluatedProperties_1.default, unevaluatedItems_1.default];
  unevaluated.default = unevaluated$1;
  return unevaluated;
}
var format$1 = {};
var format = {};
var hasRequiredFormat$1;
function requireFormat$1() {
  if (hasRequiredFormat$1) return format;
  hasRequiredFormat$1 = 1;
  Object.defineProperty(format, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const error = {
    message: ({ schemaCode }) => (0, codegen_1.str)`must match format "${schemaCode}"`,
    params: ({ schemaCode }) => (0, codegen_1._)`{format: ${schemaCode}}`
  };
  const def2 = {
    keyword: "format",
    type: ["number", "string"],
    schemaType: "string",
    $data: true,
    error,
    code(cxt, ruleType) {
      const { gen, data, $data, schema: schema2, schemaCode, it } = cxt;
      const { opts, errSchemaPath, schemaEnv, self: self2 } = it;
      if (!opts.validateFormats)
        return;
      if ($data)
        validate$DataFormat();
      else
        validateFormat();
      function validate$DataFormat() {
        const fmts = gen.scopeValue("formats", {
          ref: self2.formats,
          code: opts.code.formats
        });
        const fDef = gen.const("fDef", (0, codegen_1._)`${fmts}[${schemaCode}]`);
        const fType = gen.let("fType");
        const format2 = gen.let("format");
        gen.if((0, codegen_1._)`typeof ${fDef} == "object" && !(${fDef} instanceof RegExp)`, () => gen.assign(fType, (0, codegen_1._)`${fDef}.type || "string"`).assign(format2, (0, codegen_1._)`${fDef}.validate`), () => gen.assign(fType, (0, codegen_1._)`"string"`).assign(format2, fDef));
        cxt.fail$data((0, codegen_1.or)(unknownFmt(), invalidFmt()));
        function unknownFmt() {
          if (opts.strictSchema === false)
            return codegen_1.nil;
          return (0, codegen_1._)`${schemaCode} && !${format2}`;
        }
        function invalidFmt() {
          const callFormat = schemaEnv.$async ? (0, codegen_1._)`(${fDef}.async ? await ${format2}(${data}) : ${format2}(${data}))` : (0, codegen_1._)`${format2}(${data})`;
          const validData = (0, codegen_1._)`(typeof ${format2} == "function" ? ${callFormat} : ${format2}.test(${data}))`;
          return (0, codegen_1._)`${format2} && ${format2} !== true && ${fType} === ${ruleType} && !${validData}`;
        }
      }
      function validateFormat() {
        const formatDef = self2.formats[schema2];
        if (!formatDef) {
          unknownFormat();
          return;
        }
        if (formatDef === true)
          return;
        const [fmtType, format2, fmtRef] = getFormat(formatDef);
        if (fmtType === ruleType)
          cxt.pass(validCondition());
        function unknownFormat() {
          if (opts.strictSchema === false) {
            self2.logger.warn(unknownMsg());
            return;
          }
          throw new Error(unknownMsg());
          function unknownMsg() {
            return `unknown format "${schema2}" ignored in schema at path "${errSchemaPath}"`;
          }
        }
        function getFormat(fmtDef) {
          const code2 = fmtDef instanceof RegExp ? (0, codegen_1.regexpCode)(fmtDef) : opts.code.formats ? (0, codegen_1._)`${opts.code.formats}${(0, codegen_1.getProperty)(schema2)}` : void 0;
          const fmt = gen.scopeValue("formats", { key: schema2, ref: fmtDef, code: code2 });
          if (typeof fmtDef == "object" && !(fmtDef instanceof RegExp)) {
            return [fmtDef.type || "string", fmtDef.validate, (0, codegen_1._)`${fmt}.validate`];
          }
          return ["string", fmtDef, fmt];
        }
        function validCondition() {
          if (typeof formatDef == "object" && !(formatDef instanceof RegExp) && formatDef.async) {
            if (!schemaEnv.$async)
              throw new Error("async format in sync schema");
            return (0, codegen_1._)`await ${fmtRef}(${data})`;
          }
          return typeof format2 == "function" ? (0, codegen_1._)`${fmtRef}(${data})` : (0, codegen_1._)`${fmtRef}.test(${data})`;
        }
      }
    }
  };
  format.default = def2;
  return format;
}
var hasRequiredFormat;
function requireFormat() {
  if (hasRequiredFormat) return format$1;
  hasRequiredFormat = 1;
  Object.defineProperty(format$1, "__esModule", { value: true });
  const format_1 = /* @__PURE__ */ requireFormat$1();
  const format2 = [format_1.default];
  format$1.default = format2;
  return format$1;
}
var metadata = {};
var hasRequiredMetadata;
function requireMetadata() {
  if (hasRequiredMetadata) return metadata;
  hasRequiredMetadata = 1;
  Object.defineProperty(metadata, "__esModule", { value: true });
  metadata.contentVocabulary = metadata.metadataVocabulary = void 0;
  metadata.metadataVocabulary = [
    "title",
    "description",
    "default",
    "deprecated",
    "readOnly",
    "writeOnly",
    "examples"
  ];
  metadata.contentVocabulary = [
    "contentMediaType",
    "contentEncoding",
    "contentSchema"
  ];
  return metadata;
}
var hasRequiredDraft2020;
function requireDraft2020() {
  if (hasRequiredDraft2020) return draft2020;
  hasRequiredDraft2020 = 1;
  Object.defineProperty(draft2020, "__esModule", { value: true });
  const core_1 = /* @__PURE__ */ requireCore();
  const validation_1 = /* @__PURE__ */ requireValidation();
  const applicator_1 = /* @__PURE__ */ requireApplicator();
  const dynamic_1 = /* @__PURE__ */ requireDynamic();
  const next_1 = /* @__PURE__ */ requireNext();
  const unevaluated_1 = /* @__PURE__ */ requireUnevaluated();
  const format_1 = /* @__PURE__ */ requireFormat();
  const metadata_1 = /* @__PURE__ */ requireMetadata();
  const draft2020Vocabularies = [
    dynamic_1.default,
    core_1.default,
    validation_1.default,
    (0, applicator_1.default)(true),
    format_1.default,
    metadata_1.metadataVocabulary,
    metadata_1.contentVocabulary,
    next_1.default,
    unevaluated_1.default
  ];
  draft2020.default = draft2020Vocabularies;
  return draft2020;
}
var discriminator = {};
var types = {};
var hasRequiredTypes;
function requireTypes() {
  if (hasRequiredTypes) return types;
  hasRequiredTypes = 1;
  Object.defineProperty(types, "__esModule", { value: true });
  types.DiscrError = void 0;
  var DiscrError;
  (function(DiscrError2) {
    DiscrError2["Tag"] = "tag";
    DiscrError2["Mapping"] = "mapping";
  })(DiscrError || (types.DiscrError = DiscrError = {}));
  return types;
}
var hasRequiredDiscriminator;
function requireDiscriminator() {
  if (hasRequiredDiscriminator) return discriminator;
  hasRequiredDiscriminator = 1;
  Object.defineProperty(discriminator, "__esModule", { value: true });
  const codegen_1 = /* @__PURE__ */ requireCodegen();
  const types_1 = /* @__PURE__ */ requireTypes();
  const compile_1 = /* @__PURE__ */ requireCompile();
  const ref_error_1 = /* @__PURE__ */ requireRef_error();
  const util_1 = /* @__PURE__ */ requireUtil();
  const error = {
    message: ({ params: { discrError, tagName } }) => discrError === types_1.DiscrError.Tag ? `tag "${tagName}" must be string` : `value of tag "${tagName}" must be in oneOf`,
    params: ({ params: { discrError, tag, tagName } }) => (0, codegen_1._)`{error: ${discrError}, tag: ${tagName}, tagValue: ${tag}}`
  };
  const def2 = {
    keyword: "discriminator",
    type: "object",
    schemaType: "object",
    error,
    code(cxt) {
      const { gen, data, schema: schema2, parentSchema, it } = cxt;
      const { oneOf: oneOf2 } = parentSchema;
      if (!it.opts.discriminator) {
        throw new Error("discriminator: requires discriminator option");
      }
      const tagName = schema2.propertyName;
      if (typeof tagName != "string")
        throw new Error("discriminator: requires propertyName");
      if (schema2.mapping)
        throw new Error("discriminator: mapping is not supported");
      if (!oneOf2)
        throw new Error("discriminator: requires oneOf keyword");
      const valid = gen.let("valid", false);
      const tag = gen.const("tag", (0, codegen_1._)`${data}${(0, codegen_1.getProperty)(tagName)}`);
      gen.if((0, codegen_1._)`typeof ${tag} == "string"`, () => validateMapping(), () => cxt.error(false, { discrError: types_1.DiscrError.Tag, tag, tagName }));
      cxt.ok(valid);
      function validateMapping() {
        const mapping2 = getMapping();
        gen.if(false);
        for (const tagValue in mapping2) {
          gen.elseIf((0, codegen_1._)`${tag} === ${tagValue}`);
          gen.assign(valid, applyTagSchema(mapping2[tagValue]));
        }
        gen.else();
        cxt.error(false, { discrError: types_1.DiscrError.Mapping, tag, tagName });
        gen.endIf();
      }
      function applyTagSchema(schemaProp) {
        const _valid = gen.name("valid");
        const schCxt = cxt.subschema({ keyword: "oneOf", schemaProp }, _valid);
        cxt.mergeEvaluated(schCxt, codegen_1.Name);
        return _valid;
      }
      function getMapping() {
        var _a2;
        const oneOfMapping = {};
        const topRequired = hasRequired(parentSchema);
        let tagRequired = true;
        for (let i = 0; i < oneOf2.length; i++) {
          let sch = oneOf2[i];
          if ((sch === null || sch === void 0 ? void 0 : sch.$ref) && !(0, util_1.schemaHasRulesButRef)(sch, it.self.RULES)) {
            const ref2 = sch.$ref;
            sch = compile_1.resolveRef.call(it.self, it.schemaEnv.root, it.baseId, ref2);
            if (sch instanceof compile_1.SchemaEnv)
              sch = sch.schema;
            if (sch === void 0)
              throw new ref_error_1.default(it.opts.uriResolver, it.baseId, ref2);
          }
          const propSch = (_a2 = sch === null || sch === void 0 ? void 0 : sch.properties) === null || _a2 === void 0 ? void 0 : _a2[tagName];
          if (typeof propSch != "object") {
            throw new Error(`discriminator: oneOf subschemas (or referenced schemas) must have "properties/${tagName}"`);
          }
          tagRequired = tagRequired && (topRequired || hasRequired(sch));
          addMappings(propSch, i);
        }
        if (!tagRequired)
          throw new Error(`discriminator: "${tagName}" must be required`);
        return oneOfMapping;
        function hasRequired({ required: required2 }) {
          return Array.isArray(required2) && required2.includes(tagName);
        }
        function addMappings(sch, i) {
          if (sch.const) {
            addMapping(sch.const, i);
          } else if (sch.enum) {
            for (const tagValue of sch.enum) {
              addMapping(tagValue, i);
            }
          } else {
            throw new Error(`discriminator: "properties/${tagName}" must have "const" or "enum"`);
          }
        }
        function addMapping(tagValue, i) {
          if (typeof tagValue != "string" || tagValue in oneOfMapping) {
            throw new Error(`discriminator: "${tagName}" values must be unique strings`);
          }
          oneOfMapping[tagValue] = i;
        }
      }
    }
  };
  discriminator.default = def2;
  return discriminator;
}
var jsonSchema202012 = {};
const $schema$7 = "https://json-schema.org/draft/2020-12/schema";
const $id$7 = "https://json-schema.org/draft/2020-12/schema";
const $vocabulary$7 = { "https://json-schema.org/draft/2020-12/vocab/core": true, "https://json-schema.org/draft/2020-12/vocab/applicator": true, "https://json-schema.org/draft/2020-12/vocab/unevaluated": true, "https://json-schema.org/draft/2020-12/vocab/validation": true, "https://json-schema.org/draft/2020-12/vocab/meta-data": true, "https://json-schema.org/draft/2020-12/vocab/format-annotation": true, "https://json-schema.org/draft/2020-12/vocab/content": true };
const $dynamicAnchor$7 = "meta";
const title$7 = "Core and Validation specifications meta-schema";
const allOf = [{ "$ref": "meta/core" }, { "$ref": "meta/applicator" }, { "$ref": "meta/unevaluated" }, { "$ref": "meta/validation" }, { "$ref": "meta/meta-data" }, { "$ref": "meta/format-annotation" }, { "$ref": "meta/content" }];
const type$7 = ["object", "boolean"];
const $comment = "This meta-schema also defines keywords that have appeared in previous drafts in order to prevent incompatible extensions as they remain in common use.";
const properties$7 = { "definitions": { "$comment": '"definitions" has been replaced by "$defs".', "type": "object", "additionalProperties": { "$dynamicRef": "#meta" }, "deprecated": true, "default": {} }, "dependencies": { "$comment": '"dependencies" has been split and replaced by "dependentSchemas" and "dependentRequired" in order to serve their differing semantics.', "type": "object", "additionalProperties": { "anyOf": [{ "$dynamicRef": "#meta" }, { "$ref": "meta/validation#/$defs/stringArray" }] }, "deprecated": true, "default": {} }, "$recursiveAnchor": { "$comment": '"$recursiveAnchor" has been replaced by "$dynamicAnchor".', "$ref": "meta/core#/$defs/anchorString", "deprecated": true }, "$recursiveRef": { "$comment": '"$recursiveRef" has been replaced by "$dynamicRef".', "$ref": "meta/core#/$defs/uriReferenceString", "deprecated": true } };
const require$$0 = {
  $schema: $schema$7,
  $id: $id$7,
  $vocabulary: $vocabulary$7,
  $dynamicAnchor: $dynamicAnchor$7,
  title: title$7,
  allOf,
  type: type$7,
  $comment,
  properties: properties$7
};
const $schema$6 = "https://json-schema.org/draft/2020-12/schema";
const $id$6 = "https://json-schema.org/draft/2020-12/meta/applicator";
const $vocabulary$6 = { "https://json-schema.org/draft/2020-12/vocab/applicator": true };
const $dynamicAnchor$6 = "meta";
const title$6 = "Applicator vocabulary meta-schema";
const type$6 = ["object", "boolean"];
const properties$6 = { "prefixItems": { "$ref": "#/$defs/schemaArray" }, "items": { "$dynamicRef": "#meta" }, "contains": { "$dynamicRef": "#meta" }, "additionalProperties": { "$dynamicRef": "#meta" }, "properties": { "type": "object", "additionalProperties": { "$dynamicRef": "#meta" }, "default": {} }, "patternProperties": { "type": "object", "additionalProperties": { "$dynamicRef": "#meta" }, "propertyNames": { "format": "regex" }, "default": {} }, "dependentSchemas": { "type": "object", "additionalProperties": { "$dynamicRef": "#meta" }, "default": {} }, "propertyNames": { "$dynamicRef": "#meta" }, "if": { "$dynamicRef": "#meta" }, "then": { "$dynamicRef": "#meta" }, "else": { "$dynamicRef": "#meta" }, "allOf": { "$ref": "#/$defs/schemaArray" }, "anyOf": { "$ref": "#/$defs/schemaArray" }, "oneOf": { "$ref": "#/$defs/schemaArray" }, "not": { "$dynamicRef": "#meta" } };
const $defs$2 = { "schemaArray": { "type": "array", "minItems": 1, "items": { "$dynamicRef": "#meta" } } };
const require$$1 = {
  $schema: $schema$6,
  $id: $id$6,
  $vocabulary: $vocabulary$6,
  $dynamicAnchor: $dynamicAnchor$6,
  title: title$6,
  type: type$6,
  properties: properties$6,
  $defs: $defs$2
};
const $schema$5 = "https://json-schema.org/draft/2020-12/schema";
const $id$5 = "https://json-schema.org/draft/2020-12/meta/unevaluated";
const $vocabulary$5 = { "https://json-schema.org/draft/2020-12/vocab/unevaluated": true };
const $dynamicAnchor$5 = "meta";
const title$5 = "Unevaluated applicator vocabulary meta-schema";
const type$5 = ["object", "boolean"];
const properties$5 = { "unevaluatedItems": { "$dynamicRef": "#meta" }, "unevaluatedProperties": { "$dynamicRef": "#meta" } };
const require$$2 = {
  $schema: $schema$5,
  $id: $id$5,
  $vocabulary: $vocabulary$5,
  $dynamicAnchor: $dynamicAnchor$5,
  title: title$5,
  type: type$5,
  properties: properties$5
};
const $schema$4 = "https://json-schema.org/draft/2020-12/schema";
const $id$4 = "https://json-schema.org/draft/2020-12/meta/content";
const $vocabulary$4 = { "https://json-schema.org/draft/2020-12/vocab/content": true };
const $dynamicAnchor$4 = "meta";
const title$4 = "Content vocabulary meta-schema";
const type$4 = ["object", "boolean"];
const properties$4 = { "contentEncoding": { "type": "string" }, "contentMediaType": { "type": "string" }, "contentSchema": { "$dynamicRef": "#meta" } };
const require$$3 = {
  $schema: $schema$4,
  $id: $id$4,
  $vocabulary: $vocabulary$4,
  $dynamicAnchor: $dynamicAnchor$4,
  title: title$4,
  type: type$4,
  properties: properties$4
};
const $schema$3 = "https://json-schema.org/draft/2020-12/schema";
const $id$3 = "https://json-schema.org/draft/2020-12/meta/core";
const $vocabulary$3 = { "https://json-schema.org/draft/2020-12/vocab/core": true };
const $dynamicAnchor$3 = "meta";
const title$3 = "Core vocabulary meta-schema";
const type$3 = ["object", "boolean"];
const properties$3 = { "$id": { "$ref": "#/$defs/uriReferenceString", "$comment": "Non-empty fragments not allowed.", "pattern": "^[^#]*#?$" }, "$schema": { "$ref": "#/$defs/uriString" }, "$ref": { "$ref": "#/$defs/uriReferenceString" }, "$anchor": { "$ref": "#/$defs/anchorString" }, "$dynamicRef": { "$ref": "#/$defs/uriReferenceString" }, "$dynamicAnchor": { "$ref": "#/$defs/anchorString" }, "$vocabulary": { "type": "object", "propertyNames": { "$ref": "#/$defs/uriString" }, "additionalProperties": { "type": "boolean" } }, "$comment": { "type": "string" }, "$defs": { "type": "object", "additionalProperties": { "$dynamicRef": "#meta" } } };
const $defs$1 = { "anchorString": { "type": "string", "pattern": "^[A-Za-z_][-A-Za-z0-9._]*$" }, "uriString": { "type": "string", "format": "uri" }, "uriReferenceString": { "type": "string", "format": "uri-reference" } };
const require$$4 = {
  $schema: $schema$3,
  $id: $id$3,
  $vocabulary: $vocabulary$3,
  $dynamicAnchor: $dynamicAnchor$3,
  title: title$3,
  type: type$3,
  properties: properties$3,
  $defs: $defs$1
};
const $schema$2 = "https://json-schema.org/draft/2020-12/schema";
const $id$2 = "https://json-schema.org/draft/2020-12/meta/format-annotation";
const $vocabulary$2 = { "https://json-schema.org/draft/2020-12/vocab/format-annotation": true };
const $dynamicAnchor$2 = "meta";
const title$2 = "Format vocabulary meta-schema for annotation results";
const type$2 = ["object", "boolean"];
const properties$2 = { "format": { "type": "string" } };
const require$$5 = {
  $schema: $schema$2,
  $id: $id$2,
  $vocabulary: $vocabulary$2,
  $dynamicAnchor: $dynamicAnchor$2,
  title: title$2,
  type: type$2,
  properties: properties$2
};
const $schema$1 = "https://json-schema.org/draft/2020-12/schema";
const $id$1 = "https://json-schema.org/draft/2020-12/meta/meta-data";
const $vocabulary$1 = { "https://json-schema.org/draft/2020-12/vocab/meta-data": true };
const $dynamicAnchor$1 = "meta";
const title$1 = "Meta-data vocabulary meta-schema";
const type$1 = ["object", "boolean"];
const properties$1 = { "title": { "type": "string" }, "description": { "type": "string" }, "default": true, "deprecated": { "type": "boolean", "default": false }, "readOnly": { "type": "boolean", "default": false }, "writeOnly": { "type": "boolean", "default": false }, "examples": { "type": "array", "items": true } };
const require$$6 = {
  $schema: $schema$1,
  $id: $id$1,
  $vocabulary: $vocabulary$1,
  $dynamicAnchor: $dynamicAnchor$1,
  title: title$1,
  type: type$1,
  properties: properties$1
};
const $schema = "https://json-schema.org/draft/2020-12/schema";
const $id = "https://json-schema.org/draft/2020-12/meta/validation";
const $vocabulary = { "https://json-schema.org/draft/2020-12/vocab/validation": true };
const $dynamicAnchor = "meta";
const title = "Validation vocabulary meta-schema";
const type = ["object", "boolean"];
const properties = { "type": { "anyOf": [{ "$ref": "#/$defs/simpleTypes" }, { "type": "array", "items": { "$ref": "#/$defs/simpleTypes" }, "minItems": 1, "uniqueItems": true }] }, "const": true, "enum": { "type": "array", "items": true }, "multipleOf": { "type": "number", "exclusiveMinimum": 0 }, "maximum": { "type": "number" }, "exclusiveMaximum": { "type": "number" }, "minimum": { "type": "number" }, "exclusiveMinimum": { "type": "number" }, "maxLength": { "$ref": "#/$defs/nonNegativeInteger" }, "minLength": { "$ref": "#/$defs/nonNegativeIntegerDefault0" }, "pattern": { "type": "string", "format": "regex" }, "maxItems": { "$ref": "#/$defs/nonNegativeInteger" }, "minItems": { "$ref": "#/$defs/nonNegativeIntegerDefault0" }, "uniqueItems": { "type": "boolean", "default": false }, "maxContains": { "$ref": "#/$defs/nonNegativeInteger" }, "minContains": { "$ref": "#/$defs/nonNegativeInteger", "default": 1 }, "maxProperties": { "$ref": "#/$defs/nonNegativeInteger" }, "minProperties": { "$ref": "#/$defs/nonNegativeIntegerDefault0" }, "required": { "$ref": "#/$defs/stringArray" }, "dependentRequired": { "type": "object", "additionalProperties": { "$ref": "#/$defs/stringArray" } } };
const $defs = { "nonNegativeInteger": { "type": "integer", "minimum": 0 }, "nonNegativeIntegerDefault0": { "$ref": "#/$defs/nonNegativeInteger", "default": 0 }, "simpleTypes": { "enum": ["array", "boolean", "integer", "null", "number", "object", "string"] }, "stringArray": { "type": "array", "items": { "type": "string" }, "uniqueItems": true, "default": [] } };
const require$$7 = {
  $schema,
  $id,
  $vocabulary,
  $dynamicAnchor,
  title,
  type,
  properties,
  $defs
};
var hasRequiredJsonSchema202012;
function requireJsonSchema202012() {
  if (hasRequiredJsonSchema202012) return jsonSchema202012;
  hasRequiredJsonSchema202012 = 1;
  Object.defineProperty(jsonSchema202012, "__esModule", { value: true });
  const metaSchema = require$$0;
  const applicator2 = require$$1;
  const unevaluated2 = require$$2;
  const content = require$$3;
  const core2 = require$$4;
  const format2 = require$$5;
  const metadata2 = require$$6;
  const validation2 = require$$7;
  const META_SUPPORT_DATA = ["/properties"];
  function addMetaSchema2020($data) {
    [
      metaSchema,
      applicator2,
      unevaluated2,
      content,
      core2,
      with$data(this, format2),
      metadata2,
      with$data(this, validation2)
    ].forEach((sch) => this.addMetaSchema(sch, void 0, false));
    return this;
    function with$data(ajv2, sch) {
      return $data ? ajv2.$dataMetaSchema(sch, META_SUPPORT_DATA) : sch;
    }
  }
  jsonSchema202012.default = addMetaSchema2020;
  return jsonSchema202012;
}
var hasRequired_2020;
function require_2020() {
  if (hasRequired_2020) return _2020.exports;
  hasRequired_2020 = 1;
  (function(module, exports) {
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.MissingRefError = exports.ValidationError = exports.CodeGen = exports.Name = exports.nil = exports.stringify = exports.str = exports._ = exports.KeywordCxt = exports.Ajv2020 = void 0;
    const core_1 = /* @__PURE__ */ requireCore$1();
    const draft2020_1 = /* @__PURE__ */ requireDraft2020();
    const discriminator_1 = /* @__PURE__ */ requireDiscriminator();
    const json_schema_2020_12_1 = /* @__PURE__ */ requireJsonSchema202012();
    const META_SCHEMA_ID = "https://json-schema.org/draft/2020-12/schema";
    class Ajv20202 extends core_1.default {
      constructor(opts = {}) {
        super({
          ...opts,
          dynamicRef: true,
          next: true,
          unevaluated: true
        });
      }
      _addVocabularies() {
        super._addVocabularies();
        draft2020_1.default.forEach((v) => this.addVocabulary(v));
        if (this.opts.discriminator)
          this.addKeyword(discriminator_1.default);
      }
      _addDefaultMetaSchema() {
        super._addDefaultMetaSchema();
        const { $data, meta } = this.opts;
        if (!meta)
          return;
        json_schema_2020_12_1.default.call(this, $data);
        this.refs["http://json-schema.org/schema"] = META_SCHEMA_ID;
      }
      defaultMeta() {
        return this.opts.defaultMeta = super.defaultMeta() || (this.getSchema(META_SCHEMA_ID) ? META_SCHEMA_ID : void 0);
      }
    }
    exports.Ajv2020 = Ajv20202;
    module.exports = exports = Ajv20202;
    module.exports.Ajv2020 = Ajv20202;
    Object.defineProperty(exports, "__esModule", { value: true });
    exports.default = Ajv20202;
    var validate_1 = /* @__PURE__ */ requireValidate();
    Object.defineProperty(exports, "KeywordCxt", { enumerable: true, get: function() {
      return validate_1.KeywordCxt;
    } });
    var codegen_1 = /* @__PURE__ */ requireCodegen();
    Object.defineProperty(exports, "_", { enumerable: true, get: function() {
      return codegen_1._;
    } });
    Object.defineProperty(exports, "str", { enumerable: true, get: function() {
      return codegen_1.str;
    } });
    Object.defineProperty(exports, "stringify", { enumerable: true, get: function() {
      return codegen_1.stringify;
    } });
    Object.defineProperty(exports, "nil", { enumerable: true, get: function() {
      return codegen_1.nil;
    } });
    Object.defineProperty(exports, "Name", { enumerable: true, get: function() {
      return codegen_1.Name;
    } });
    Object.defineProperty(exports, "CodeGen", { enumerable: true, get: function() {
      return codegen_1.CodeGen;
    } });
    var validation_error_1 = /* @__PURE__ */ requireValidation_error();
    Object.defineProperty(exports, "ValidationError", { enumerable: true, get: function() {
      return validation_error_1.default;
    } });
    var ref_error_1 = /* @__PURE__ */ requireRef_error();
    Object.defineProperty(exports, "MissingRefError", { enumerable: true, get: function() {
      return ref_error_1.default;
    } });
  })(_2020, _2020.exports);
  return _2020.exports;
}
var _2020Exports = /* @__PURE__ */ require_2020();
const Ajv2020 = /* @__PURE__ */ getDefaultExportFromCjs(_2020Exports);
let cachedAjv = null;
let cachedValidate = null;
function getValidator() {
  if (!cachedValidate) {
    cachedAjv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false, allowUnionTypes: true });
    cachedValidate = cachedAjv.compile(rcpDocumentSchema);
  }
  return cachedValidate;
}
function findUnsafeValue(value, maxDepth = 40) {
  const seen = /* @__PURE__ */ new WeakSet();
  const encoder = new TextEncoder();
  let valueCount = 0;
  let objectCount = 0;
  let estimatedBytes = 0;
  const maxObjects = 1e5;
  const maxValues = 5e5;
  const maxArrayLength = 1e5;
  const addBytes = (bytes) => {
    estimatedBytes += bytes;
    return estimatedBytes > MAX_DOCUMENT_BYTES;
  };
  const stringBytes = (text2) => encoder.encode(JSON.stringify(text2)).byteLength;
  function walk(v, depth) {
    if (++valueCount > maxValues) return `value count exceeds ${maxValues}`;
    if (v === null) return addBytes(4) ? `document exceeds ${MAX_DOCUMENT_BYTES} byte limit` : null;
    if (typeof v === "boolean") return addBytes(v ? 4 : 5) ? `document exceeds ${MAX_DOCUMENT_BYTES} byte limit` : null;
    if (typeof v === "number") {
      if (!Number.isFinite(v)) return "non-finite number (NaN/Infinity is forbidden)";
      return addBytes(JSON.stringify(v).length) ? `document exceeds ${MAX_DOCUMENT_BYTES} byte limit` : null;
    }
    if (typeof v === "string") {
      if (v.length > 2e6) return "string exceeds size limit";
      return addBytes(stringBytes(v)) ? `document exceeds ${MAX_DOCUMENT_BYTES} byte limit` : null;
    }
    if (typeof v !== "object") return `unsupported value type "${typeof v}" (JSON required)`;
    if (++objectCount > maxObjects) return `object count exceeds ${maxObjects}`;
    if (depth > maxDepth) return `nesting depth exceeds ${maxDepth}`;
    if (seen.has(v)) return "cyclic or shared JavaScript reference (not JSON)";
    seen.add(v);
    let err2 = null;
    if (Array.isArray(v)) {
      if (v.length > maxArrayLength) return `array exceeds ${maxArrayLength} item limit`;
      if (Object.keys(v).length !== v.length) return "sparse arrays and non-index properties are forbidden";
      if (addBytes(2 + Math.max(0, v.length - 1))) return `document exceeds ${MAX_DOCUMENT_BYTES} byte limit`;
      for (let i = 0; i < v.length; i++) {
        const descriptor = Object.getOwnPropertyDescriptor(v, String(i));
        if (!descriptor || !("value" in descriptor)) return "sparse arrays and accessor properties are forbidden";
        err2 = walk(descriptor.value, depth + 1);
        if (err2) return err2;
      }
    } else {
      const prototype = Object.getPrototypeOf(v);
      if (prototype !== Object.prototype && prototype !== null) return "non-plain object is not valid JSON";
      const keys = Object.keys(v);
      if (addBytes(2 + Math.max(0, keys.length - 1))) return `document exceeds ${MAX_DOCUMENT_BYTES} byte limit`;
      for (const key of keys) {
        if (DANGEROUS_KEYS.has(key)) return `dangerous key "${key}" is forbidden`;
        if (addBytes(stringBytes(key) + 1)) return `document exceeds ${MAX_DOCUMENT_BYTES} byte limit`;
        const descriptor = Object.getOwnPropertyDescriptor(v, key);
        if (!descriptor || !("value" in descriptor)) return "accessor properties are forbidden";
        err2 = walk(descriptor.value, depth + 1);
        if (err2) return err2;
      }
    }
    return err2;
  }
  return walk(value, 0);
}
function variableTypeMatches(type2, value) {
  switch (type2) {
    case "number":
      return typeof value === "number" && Number.isFinite(value);
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string";
    case "vector2":
      return Array.isArray(value) && value.length === 2 && value.every((v) => typeof v === "number" && Number.isFinite(v));
    case "array":
      return Array.isArray(value);
    default:
      return false;
  }
}
function validateDocument(doc, options = {}) {
  const errors2 = [];
  let unsafe;
  try {
    unsafe = findUnsafeValue(doc);
  } catch {
    return { valid: false, errors: [{ path: "/", message: "input could not be safely inspected", keyword: "security" }] };
  }
  if (unsafe) return { valid: false, errors: [{ path: "/", message: unsafe, keyword: "security" }] };
  let validate2;
  try {
    validate2 = getValidator();
    if (!validate2(doc)) {
      for (const err2 of validate2.errors ?? []) {
        const params = err2.params;
        const extra = params.additionalProperty ? ` (${String(params.additionalProperty)})` : "";
        errors2.push({ path: err2.instancePath || "/", message: `${err2.message ?? "invalid"}${extra}`, keyword: err2.keyword });
      }
      return { valid: false, errors: errors2 };
    }
  } catch {
    return { valid: false, errors: [{ path: "/", message: "schema validation could not safely process input", keyword: "schema" }] };
  }
  const d = doc;
  const maxNodes = options.maxNodes ?? MAX_NODES;
  const nodeIds = Object.keys(d.nodes);
  if (nodeIds.length > maxNodes) errors2.push({ path: "/nodes", message: `node count ${nodeIds.length} exceeds limit ${maxNodes}` });
  for (const [key, node] of Object.entries(d.nodes)) {
    if (!node || typeof node !== "object") continue;
    if (node.id !== key) errors2.push({ path: `/nodes/${key}/id`, message: `node id "${node.id}" must match map key "${key}"` });
  }
  for (const [id2, node] of Object.entries(d.nodes)) {
    if (!node || typeof node !== "object") continue;
    if (node.parentId !== null) {
      if (!d.nodes[node.parentId]) {
        errors2.push({ path: `/nodes/${id2}/parentId`, message: `parent "${node.parentId}" does not exist` });
      } else if (node.parentId === id2) {
        errors2.push({ path: `/nodes/${id2}/parentId`, message: "node cannot be its own parent" });
      }
    }
    const visited = /* @__PURE__ */ new Set([id2]);
    let cur = node.parentId;
    let guard = 0;
    while (cur && guard++ < 1e4) {
      if (visited.has(cur)) {
        errors2.push({ path: `/nodes/${id2}/parentId`, message: `parent cycle detected at "${cur}"` });
        break;
      }
      visited.add(cur);
      const next2 = d.nodes[cur];
      cur = next2 ? next2.parentId : null;
    }
  }
  const known = options.knownComponentTypes ? new Set(options.knownComponentTypes) : void 0;
  if (options.strictComponents && known) {
    for (const [id2, node] of Object.entries(d.nodes)) {
      if (!known.has(node.type)) errors2.push({ path: `/nodes/${id2}/type`, message: `unknown component type "${node.type}"` });
    }
  }
  for (const [id2, edge] of Object.entries(d.edges ?? {})) {
    if (!edge || typeof edge !== "object") continue;
    if (edge.id !== id2) errors2.push({ path: `/edges/${id2}/id`, message: `edge id "${edge.id}" must match map key "${id2}"` });
    for (const side of ["source", "target"]) {
      const ep = edge[side];
      const targetNode = ep ? d.nodes[ep.nodeId] : void 0;
      if (!ep || !targetNode) {
        errors2.push({ path: `/edges/${id2}/${side}`, message: `edge ${side} node "${ep == null ? void 0 : ep.nodeId}" does not exist` });
      } else if (options.getPorts) {
        const ports = options.getPorts(targetNode.type);
        const port = ports == null ? void 0 : ports.find((p) => p.id === ep.portId);
        if (ports && !port) {
          errors2.push({ path: `/edges/${id2}/${side}/portId`, message: `port "${ep.portId}" does not exist on ${targetNode.type}` });
        } else if (port && port.direction !== "bidirectional" && port.direction !== (side === "source" ? "out" : "in")) {
          errors2.push({ path: `/edges/${id2}/${side}/portId`, message: `port "${ep.portId}" has the wrong direction` });
        }
      }
    }
  }
  for (const [key, v] of Object.entries(d.variables ?? {})) {
    if (!v || typeof v !== "object") continue;
    if (v.value !== void 0 && !variableTypeMatches(v.type, v.value)) {
      errors2.push({ path: `/variables/${key}/value`, message: `value does not match variable type "${v.type}"` });
    }
    if (v.min !== void 0 && v.max !== void 0 && v.min > v.max) {
      errors2.push({ path: `/variables/${key}`, message: "variable min exceeds max" });
    }
  }
  const producers = /* @__PURE__ */ new Map();
  for (const [id2, comp] of Object.entries(d.computations ?? {})) {
    if (!comp || typeof comp !== "object") continue;
    if (comp.id !== id2) errors2.push({ path: `/computations/${id2}/id`, message: "computation id must match map key" });
    for (const out of comp.outputs ?? []) {
      const prev = producers.get(out);
      if (prev) errors2.push({ path: `/computations/${id2}/outputs`, message: `variable "${out}" already produced by computation "${prev}" (single producer rule)` });
      producers.set(out, id2);
      if (!d.variables[out]) errors2.push({ path: `/computations/${id2}/outputs`, message: `computed output variable "${out}" must be declared in variables` });
    }
  }
  for (const [id2, node] of Object.entries(d.nodes)) {
    if (!node || typeof node !== "object") continue;
    for (const [prop, varRef] of Object.entries(node.bindings ?? {})) {
      const rootVar = varRef.split(".")[0];
      if (!d.variables[rootVar]) {
        errors2.push({ path: `/nodes/${id2}/bindings/${prop}`, message: `bound variable "${rootVar}" does not exist` });
      }
    }
    for (const sourceId of node.sourceIds ?? []) {
      if (!d.sources[sourceId]) errors2.push({ path: `/nodes/${id2}/sourceIds`, message: `source "${sourceId}" does not exist` });
    }
  }
  for (const [id2, a] of Object.entries(d.annotations ?? {})) {
    if (!a || typeof a !== "object") continue;
    if (a.id !== id2) errors2.push({ path: `/annotations/${id2}/id`, message: "annotation id must match map key" });
    if (a.targetId !== null && !d.nodes[a.targetId]) errors2.push({ path: `/annotations/${id2}/targetId`, message: `annotation target "${a.targetId}" does not exist` });
  }
  for (const [id2, asset] of Object.entries(d.assets ?? {})) {
    if (!asset || typeof asset !== "object") continue;
    if (asset.id !== id2) errors2.push({ path: `/assets/${id2}/id`, message: "asset id must match map key" });
  }
  return { valid: errors2.length === 0, errors: errors2 };
}
class RcpValidationError extends Error {
  constructor(issues, message = "RCP document validation failed") {
    super(`${message}: ${issues.slice(0, 5).map((i) => `${i.path} ${i.message}`).join("; ")}`);
    this.issues = issues;
    this.name = "RcpValidationError";
  }
}
function assertValidDocument(doc, options) {
  const res = validateDocument(doc, options);
  if (!res.valid) throw new RcpValidationError(res.errors);
}
var dist = {};
var composer = {};
var directives = {};
var identity = {};
var hasRequiredIdentity;
function requireIdentity() {
  if (hasRequiredIdentity) return identity;
  hasRequiredIdentity = 1;
  const ALIAS = Symbol.for("yaml.alias");
  const DOC = Symbol.for("yaml.document");
  const MAP = Symbol.for("yaml.map");
  const PAIR = Symbol.for("yaml.pair");
  const SCALAR = Symbol.for("yaml.scalar");
  const SEQ = Symbol.for("yaml.seq");
  const NODE_TYPE2 = Symbol.for("yaml.node.type");
  const isAlias = (node) => !!node && typeof node === "object" && node[NODE_TYPE2] === ALIAS;
  const isDocument = (node) => !!node && typeof node === "object" && node[NODE_TYPE2] === DOC;
  const isMap2 = (node) => !!node && typeof node === "object" && node[NODE_TYPE2] === MAP;
  const isPair = (node) => !!node && typeof node === "object" && node[NODE_TYPE2] === PAIR;
  const isScalar = (node) => !!node && typeof node === "object" && node[NODE_TYPE2] === SCALAR;
  const isSeq = (node) => !!node && typeof node === "object" && node[NODE_TYPE2] === SEQ;
  function isCollection(node) {
    if (node && typeof node === "object")
      switch (node[NODE_TYPE2]) {
        case MAP:
        case SEQ:
          return true;
      }
    return false;
  }
  function isNode(node) {
    if (node && typeof node === "object")
      switch (node[NODE_TYPE2]) {
        case ALIAS:
        case MAP:
        case SCALAR:
        case SEQ:
          return true;
      }
    return false;
  }
  const hasAnchor = (node) => (isScalar(node) || isCollection(node)) && !!node.anchor;
  identity.ALIAS = ALIAS;
  identity.DOC = DOC;
  identity.MAP = MAP;
  identity.NODE_TYPE = NODE_TYPE2;
  identity.PAIR = PAIR;
  identity.SCALAR = SCALAR;
  identity.SEQ = SEQ;
  identity.hasAnchor = hasAnchor;
  identity.isAlias = isAlias;
  identity.isCollection = isCollection;
  identity.isDocument = isDocument;
  identity.isMap = isMap2;
  identity.isNode = isNode;
  identity.isPair = isPair;
  identity.isScalar = isScalar;
  identity.isSeq = isSeq;
  return identity;
}
var visit = {};
var hasRequiredVisit;
function requireVisit() {
  if (hasRequiredVisit) return visit;
  hasRequiredVisit = 1;
  var identity2 = requireIdentity();
  const BREAK = Symbol("break visit");
  const SKIP = Symbol("skip children");
  const REMOVE = Symbol("remove node");
  function visit$1(node, visitor) {
    const visitor_ = initVisitor(visitor);
    if (identity2.isDocument(node)) {
      const cd = visit_(null, node.contents, visitor_, Object.freeze([node]));
      if (cd === REMOVE)
        node.contents = null;
    } else
      visit_(null, node, visitor_, Object.freeze([]));
  }
  visit$1.BREAK = BREAK;
  visit$1.SKIP = SKIP;
  visit$1.REMOVE = REMOVE;
  function visit_(key, node, visitor, path2) {
    const ctrl = callVisitor(key, node, visitor, path2);
    if (identity2.isNode(ctrl) || identity2.isPair(ctrl)) {
      replaceNode(key, path2, ctrl);
      return visit_(key, ctrl, visitor, path2);
    }
    if (typeof ctrl !== "symbol") {
      if (identity2.isCollection(node)) {
        path2 = Object.freeze(path2.concat(node));
        for (let i = 0; i < node.items.length; ++i) {
          const ci = visit_(i, node.items[i], visitor, path2);
          if (typeof ci === "number")
            i = ci - 1;
          else if (ci === BREAK)
            return BREAK;
          else if (ci === REMOVE) {
            node.items.splice(i, 1);
            i -= 1;
          }
        }
      } else if (identity2.isPair(node)) {
        path2 = Object.freeze(path2.concat(node));
        const ck = visit_("key", node.key, visitor, path2);
        if (ck === BREAK)
          return BREAK;
        else if (ck === REMOVE)
          node.key = null;
        const cv = visit_("value", node.value, visitor, path2);
        if (cv === BREAK)
          return BREAK;
        else if (cv === REMOVE)
          node.value = null;
      }
    }
    return ctrl;
  }
  async function visitAsync(node, visitor) {
    const visitor_ = initVisitor(visitor);
    if (identity2.isDocument(node)) {
      const cd = await visitAsync_(null, node.contents, visitor_, Object.freeze([node]));
      if (cd === REMOVE)
        node.contents = null;
    } else
      await visitAsync_(null, node, visitor_, Object.freeze([]));
  }
  visitAsync.BREAK = BREAK;
  visitAsync.SKIP = SKIP;
  visitAsync.REMOVE = REMOVE;
  async function visitAsync_(key, node, visitor, path2) {
    const ctrl = await callVisitor(key, node, visitor, path2);
    if (identity2.isNode(ctrl) || identity2.isPair(ctrl)) {
      replaceNode(key, path2, ctrl);
      return visitAsync_(key, ctrl, visitor, path2);
    }
    if (typeof ctrl !== "symbol") {
      if (identity2.isCollection(node)) {
        path2 = Object.freeze(path2.concat(node));
        for (let i = 0; i < node.items.length; ++i) {
          const ci = await visitAsync_(i, node.items[i], visitor, path2);
          if (typeof ci === "number")
            i = ci - 1;
          else if (ci === BREAK)
            return BREAK;
          else if (ci === REMOVE) {
            node.items.splice(i, 1);
            i -= 1;
          }
        }
      } else if (identity2.isPair(node)) {
        path2 = Object.freeze(path2.concat(node));
        const ck = await visitAsync_("key", node.key, visitor, path2);
        if (ck === BREAK)
          return BREAK;
        else if (ck === REMOVE)
          node.key = null;
        const cv = await visitAsync_("value", node.value, visitor, path2);
        if (cv === BREAK)
          return BREAK;
        else if (cv === REMOVE)
          node.value = null;
      }
    }
    return ctrl;
  }
  function initVisitor(visitor) {
    if (typeof visitor === "object" && (visitor.Collection || visitor.Node || visitor.Value)) {
      return Object.assign({
        Alias: visitor.Node,
        Map: visitor.Node,
        Scalar: visitor.Node,
        Seq: visitor.Node
      }, visitor.Value && {
        Map: visitor.Value,
        Scalar: visitor.Value,
        Seq: visitor.Value
      }, visitor.Collection && {
        Map: visitor.Collection,
        Seq: visitor.Collection
      }, visitor);
    }
    return visitor;
  }
  function callVisitor(key, node, visitor, path2) {
    var _a2, _b2, _c, _d, _e;
    if (typeof visitor === "function")
      return visitor(key, node, path2);
    if (identity2.isMap(node))
      return (_a2 = visitor.Map) == null ? void 0 : _a2.call(visitor, key, node, path2);
    if (identity2.isSeq(node))
      return (_b2 = visitor.Seq) == null ? void 0 : _b2.call(visitor, key, node, path2);
    if (identity2.isPair(node))
      return (_c = visitor.Pair) == null ? void 0 : _c.call(visitor, key, node, path2);
    if (identity2.isScalar(node))
      return (_d = visitor.Scalar) == null ? void 0 : _d.call(visitor, key, node, path2);
    if (identity2.isAlias(node))
      return (_e = visitor.Alias) == null ? void 0 : _e.call(visitor, key, node, path2);
    return void 0;
  }
  function replaceNode(key, path2, node) {
    const parent = path2[path2.length - 1];
    if (identity2.isCollection(parent)) {
      parent.items[key] = node;
    } else if (identity2.isPair(parent)) {
      if (key === "key")
        parent.key = node;
      else
        parent.value = node;
    } else if (identity2.isDocument(parent)) {
      parent.contents = node;
    } else {
      const pt = identity2.isAlias(parent) ? "alias" : "scalar";
      throw new Error(`Cannot replace node with ${pt} parent`);
    }
  }
  visit.visit = visit$1;
  visit.visitAsync = visitAsync;
  return visit;
}
var hasRequiredDirectives;
function requireDirectives() {
  if (hasRequiredDirectives) return directives;
  hasRequiredDirectives = 1;
  var identity2 = requireIdentity();
  var visit2 = requireVisit();
  const escapeChars = {
    "!": "%21",
    ",": "%2C",
    "[": "%5B",
    "]": "%5D",
    "{": "%7B",
    "}": "%7D"
  };
  const escapeTagName = (tn) => tn.replace(/[!,[\]{}]/g, (ch) => escapeChars[ch]);
  class Directives {
    constructor(yaml, tags2) {
      this.docStart = null;
      this.docEnd = false;
      this.yaml = Object.assign({}, Directives.defaultYaml, yaml);
      this.tags = Object.assign({}, Directives.defaultTags, tags2);
    }
    clone() {
      const copy = new Directives(this.yaml, this.tags);
      copy.docStart = this.docStart;
      return copy;
    }
    /**
     * During parsing, get a Directives instance for the current document and
     * update the stream state according to the current version's spec.
     */
    atDocument() {
      const res = new Directives(this.yaml, this.tags);
      switch (this.yaml.version) {
        case "1.1":
          this.atNextDocument = true;
          break;
        case "1.2":
          this.atNextDocument = false;
          this.yaml = {
            explicit: Directives.defaultYaml.explicit,
            version: "1.2"
          };
          this.tags = Object.assign({}, Directives.defaultTags);
          break;
      }
      return res;
    }
    /**
     * @param onError - May be called even if the action was successful
     * @returns `true` on success
     */
    add(line, onError) {
      if (this.atNextDocument) {
        this.yaml = { explicit: Directives.defaultYaml.explicit, version: "1.1" };
        this.tags = Object.assign({}, Directives.defaultTags);
        this.atNextDocument = false;
      }
      const parts = line.trim().split(/[ \t]+/);
      const name2 = parts.shift();
      switch (name2) {
        case "%TAG": {
          if (parts.length !== 2) {
            onError(0, "%TAG directive should contain exactly two parts");
            if (parts.length < 2)
              return false;
          }
          const [handle, prefix] = parts;
          this.tags[handle] = prefix;
          return true;
        }
        case "%YAML": {
          this.yaml.explicit = true;
          if (parts.length !== 1) {
            onError(0, "%YAML directive should contain exactly one part");
            return false;
          }
          const [version2] = parts;
          if (version2 === "1.1" || version2 === "1.2") {
            this.yaml.version = version2;
            return true;
          } else {
            const isValid = /^\d+\.\d+$/.test(version2);
            onError(6, `Unsupported YAML version ${version2}`, isValid);
            return false;
          }
        }
        default:
          onError(0, `Unknown directive ${name2}`, true);
          return false;
      }
    }
    /**
     * Resolves a tag, matching handles to those defined in %TAG directives.
     *
     * @returns Resolved tag, which may also be the non-specific tag `'!'` or a
     *   `'!local'` tag, or `null` if unresolvable.
     */
    tagName(source, onError) {
      if (source === "!")
        return "!";
      if (source[0] !== "!") {
        onError(`Not a valid tag: ${source}`);
        return null;
      }
      if (source[1] === "<") {
        const verbatim = source.slice(2, -1);
        if (verbatim === "!" || verbatim === "!!") {
          onError(`Verbatim tags aren't resolved, so ${source} is invalid.`);
          return null;
        }
        if (source[source.length - 1] !== ">")
          onError("Verbatim tags must end with a >");
        return verbatim;
      }
      const [, handle, suffix] = source.match(/^(.*!)([^!]*)$/s);
      if (!suffix)
        onError(`The ${source} tag has no suffix`);
      const prefix = this.tags[handle];
      if (prefix) {
        try {
          return prefix + decodeURIComponent(suffix);
        } catch (error) {
          onError(String(error));
          return null;
        }
      }
      if (handle === "!")
        return source;
      onError(`Could not resolve tag: ${source}`);
      return null;
    }
    /**
     * Given a fully resolved tag, returns its printable string form,
     * taking into account current tag prefixes and defaults.
     */
    tagString(tag) {
      for (const [handle, prefix] of Object.entries(this.tags)) {
        if (tag.startsWith(prefix))
          return handle + escapeTagName(tag.substring(prefix.length));
      }
      return tag[0] === "!" ? tag : `!<${tag}>`;
    }
    toString(doc) {
      const lines = this.yaml.explicit ? [`%YAML ${this.yaml.version || "1.2"}`] : [];
      const tagEntries = Object.entries(this.tags);
      let tagNames;
      if (doc && tagEntries.length > 0 && identity2.isNode(doc.contents)) {
        const tags2 = {};
        visit2.visit(doc.contents, (_key, node) => {
          if (identity2.isNode(node) && node.tag)
            tags2[node.tag] = true;
        });
        tagNames = Object.keys(tags2);
      } else
        tagNames = [];
      for (const [handle, prefix] of tagEntries) {
        if (handle === "!!" && prefix === "tag:yaml.org,2002:")
          continue;
        if (!doc || tagNames.some((tn) => tn.startsWith(prefix)))
          lines.push(`%TAG ${handle} ${prefix}`);
      }
      return lines.join("\n");
    }
  }
  Directives.defaultYaml = { explicit: false, version: "1.2" };
  Directives.defaultTags = { "!!": "tag:yaml.org,2002:" };
  directives.Directives = Directives;
  return directives;
}
var Document = {};
var Alias = {};
var anchors = {};
var hasRequiredAnchors;
function requireAnchors() {
  if (hasRequiredAnchors) return anchors;
  hasRequiredAnchors = 1;
  var identity2 = requireIdentity();
  var visit2 = requireVisit();
  function anchorIsValid(anchor) {
    if (/[\x00-\x19\s,[\]{}]/.test(anchor)) {
      const sa = JSON.stringify(anchor);
      const msg = `Anchor must not contain whitespace or control characters: ${sa}`;
      throw new Error(msg);
    }
    return true;
  }
  function anchorNames(root) {
    const anchors2 = /* @__PURE__ */ new Set();
    visit2.visit(root, {
      Value(_key, node) {
        if (node.anchor)
          anchors2.add(node.anchor);
      }
    });
    return anchors2;
  }
  function findNewAnchor(prefix, exclude) {
    for (let i = 1; true; ++i) {
      const name2 = `${prefix}${i}`;
      if (!exclude.has(name2))
        return name2;
    }
  }
  function createNodeAnchors(doc, prefix) {
    const aliasObjects = [];
    const sourceObjects = /* @__PURE__ */ new Map();
    let prevAnchors = null;
    return {
      onAnchor: (source) => {
        aliasObjects.push(source);
        prevAnchors ?? (prevAnchors = anchorNames(doc));
        const anchor = findNewAnchor(prefix, prevAnchors);
        prevAnchors.add(anchor);
        return anchor;
      },
      /**
       * With circular references, the source node is only resolved after all
       * of its child nodes are. This is why anchors are set only after all of
       * the nodes have been created.
       */
      setAnchors: () => {
        for (const source of aliasObjects) {
          const ref2 = sourceObjects.get(source);
          if (typeof ref2 === "object" && ref2.anchor && (identity2.isScalar(ref2.node) || identity2.isCollection(ref2.node))) {
            ref2.node.anchor = ref2.anchor;
          } else {
            const error = new Error("Failed to resolve repeated object (this should not happen)");
            error.source = source;
            throw error;
          }
        }
      },
      sourceObjects
    };
  }
  anchors.anchorIsValid = anchorIsValid;
  anchors.anchorNames = anchorNames;
  anchors.createNodeAnchors = createNodeAnchors;
  anchors.findNewAnchor = findNewAnchor;
  return anchors;
}
var Node = {};
var applyReviver = {};
var hasRequiredApplyReviver;
function requireApplyReviver() {
  if (hasRequiredApplyReviver) return applyReviver;
  hasRequiredApplyReviver = 1;
  function applyReviver$1(reviver, obj, key, val) {
    if (val && typeof val === "object") {
      if (Array.isArray(val)) {
        for (let i = 0, len = val.length; i < len; ++i) {
          const v0 = val[i];
          const v1 = applyReviver$1(reviver, val, String(i), v0);
          if (v1 === void 0)
            delete val[i];
          else if (v1 !== v0)
            val[i] = v1;
        }
      } else if (val instanceof Map) {
        for (const k of Array.from(val.keys())) {
          const v0 = val.get(k);
          const v1 = applyReviver$1(reviver, val, k, v0);
          if (v1 === void 0)
            val.delete(k);
          else if (v1 !== v0)
            val.set(k, v1);
        }
      } else if (val instanceof Set) {
        for (const v0 of Array.from(val)) {
          const v1 = applyReviver$1(reviver, val, v0, v0);
          if (v1 === void 0)
            val.delete(v0);
          else if (v1 !== v0) {
            val.delete(v0);
            val.add(v1);
          }
        }
      } else {
        for (const [k, v0] of Object.entries(val)) {
          const v1 = applyReviver$1(reviver, val, k, v0);
          if (v1 === void 0)
            delete val[k];
          else if (v1 !== v0)
            val[k] = v1;
        }
      }
    }
    return reviver.call(obj, key, val);
  }
  applyReviver.applyReviver = applyReviver$1;
  return applyReviver;
}
var toJS = {};
var hasRequiredToJS;
function requireToJS() {
  if (hasRequiredToJS) return toJS;
  hasRequiredToJS = 1;
  var identity2 = requireIdentity();
  function toJS$1(value, arg, ctx) {
    if (Array.isArray(value))
      return value.map((v, i) => toJS$1(v, String(i), ctx));
    if (value && typeof value.toJSON === "function") {
      if (!ctx || !identity2.hasAnchor(value))
        return value.toJSON(arg, ctx);
      const data = { aliasCount: 0, count: 1, res: void 0 };
      ctx.anchors.set(value, data);
      ctx.onCreate = (res2) => {
        data.res = res2;
        delete ctx.onCreate;
      };
      const res = value.toJSON(arg, ctx);
      if (ctx.onCreate)
        ctx.onCreate(res);
      return res;
    }
    if (typeof value === "bigint" && !(ctx == null ? void 0 : ctx.keep))
      return Number(value);
    return value;
  }
  toJS.toJS = toJS$1;
  return toJS;
}
var hasRequiredNode;
function requireNode() {
  if (hasRequiredNode) return Node;
  hasRequiredNode = 1;
  var applyReviver2 = requireApplyReviver();
  var identity2 = requireIdentity();
  var toJS2 = requireToJS();
  class NodeBase {
    constructor(type2) {
      Object.defineProperty(this, identity2.NODE_TYPE, { value: type2 });
    }
    /** Create a copy of this node.  */
    clone() {
      const copy = Object.create(Object.getPrototypeOf(this), Object.getOwnPropertyDescriptors(this));
      if (this.range)
        copy.range = this.range.slice();
      return copy;
    }
    /** A plain JavaScript representation of this node. */
    toJS(doc, { mapAsMap, maxAliasCount, onAnchor, reviver } = {}) {
      if (!identity2.isDocument(doc))
        throw new TypeError("A document argument is required");
      const ctx = {
        anchors: /* @__PURE__ */ new Map(),
        doc,
        keep: true,
        mapAsMap: mapAsMap === true,
        mapKeyWarned: false,
        maxAliasCount: typeof maxAliasCount === "number" ? maxAliasCount : 100
      };
      const res = toJS2.toJS(this, "", ctx);
      if (typeof onAnchor === "function")
        for (const { count, res: res2 } of ctx.anchors.values())
          onAnchor(res2, count);
      return typeof reviver === "function" ? applyReviver2.applyReviver(reviver, { "": res }, "", res) : res;
    }
  }
  Node.NodeBase = NodeBase;
  return Node;
}
var hasRequiredAlias;
function requireAlias() {
  if (hasRequiredAlias) return Alias;
  hasRequiredAlias = 1;
  var anchors2 = requireAnchors();
  var visit2 = requireVisit();
  var identity2 = requireIdentity();
  var Node2 = requireNode();
  var toJS2 = requireToJS();
  let Alias$1 = class Alias extends Node2.NodeBase {
    constructor(source) {
      super(identity2.ALIAS);
      this.source = source;
      Object.defineProperty(this, "tag", {
        set() {
          throw new Error("Alias nodes cannot have tags");
        }
      });
    }
    /**
     * Resolve the value of this alias within `doc`, finding the last
     * instance of the `source` anchor before this node.
     */
    resolve(doc, ctx) {
      if ((ctx == null ? void 0 : ctx.maxAliasCount) === 0)
        throw new ReferenceError("Alias resolution is disabled");
      let nodes2;
      if (ctx == null ? void 0 : ctx.aliasResolveCache) {
        nodes2 = ctx.aliasResolveCache;
      } else {
        nodes2 = [];
        visit2.visit(doc, {
          Node: (_key, node) => {
            if (identity2.isAlias(node) || identity2.hasAnchor(node))
              nodes2.push(node);
          }
        });
        if (ctx)
          ctx.aliasResolveCache = nodes2;
      }
      let found = void 0;
      for (const node of nodes2) {
        if (node === this)
          break;
        if (node.anchor === this.source)
          found = node;
      }
      if (found && ctx) {
        const { anchors: anchors3, doc: doc2, maxAliasCount } = ctx;
        let data = anchors3.get(found);
        if (!data) {
          toJS2.toJS(found, null, ctx);
          data = anchors3.get(found);
        }
        if ((data == null ? void 0 : data.res) === void 0) {
          const msg = "This should not happen: Alias anchor was not resolved?";
          throw new ReferenceError(msg);
        }
        if (maxAliasCount >= 0) {
          data.count += 1;
          if (data.aliasCount === 0)
            data.aliasCount = getAliasCount(doc2, found, anchors3);
          if (data.count * data.aliasCount > maxAliasCount) {
            const msg = "Excessive alias count indicates a resource exhaustion attack";
            throw new ReferenceError(msg);
          }
        }
      }
      return found;
    }
    toJSON(_arg, ctx) {
      if (!ctx)
        return { source: this.source };
      const source = this.resolve(ctx.doc, ctx);
      if (!source) {
        const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`;
        throw new ReferenceError(msg);
      }
      return ctx.anchors.get(source).res;
    }
    toString(ctx, _onComment, _onChompKeep) {
      const src = `*${this.source}`;
      if (ctx) {
        anchors2.anchorIsValid(this.source);
        if (ctx.options.verifyAliasOrder && !ctx.anchors.has(this.source)) {
          const msg = `Unresolved alias (the anchor must be set before the alias): ${this.source}`;
          throw new Error(msg);
        }
        if (ctx.implicitKey)
          return `${src} `;
      }
      return src;
    }
  };
  function getAliasCount(doc, node, anchors3) {
    if (identity2.isAlias(node)) {
      const source = node.resolve(doc);
      const anchor = anchors3 && source && anchors3.get(source);
      return anchor ? anchor.count * anchor.aliasCount : 0;
    } else if (identity2.isCollection(node)) {
      let count = 0;
      for (const item of node.items) {
        const c = getAliasCount(doc, item, anchors3);
        if (c > count)
          count = c;
      }
      return count;
    } else if (identity2.isPair(node)) {
      const kc = getAliasCount(doc, node.key, anchors3);
      const vc = getAliasCount(doc, node.value, anchors3);
      return Math.max(kc, vc);
    }
    return 1;
  }
  Alias.Alias = Alias$1;
  return Alias;
}
var Collection = {};
var createNode = {};
var Scalar = {};
var hasRequiredScalar;
function requireScalar() {
  if (hasRequiredScalar) return Scalar;
  hasRequiredScalar = 1;
  var identity2 = requireIdentity();
  var Node2 = requireNode();
  var toJS2 = requireToJS();
  const isScalarValue = (value) => !value || typeof value !== "function" && typeof value !== "object";
  let Scalar$1 = class Scalar extends Node2.NodeBase {
    constructor(value) {
      super(identity2.SCALAR);
      this.value = value;
    }
    toJSON(arg, ctx) {
      return (ctx == null ? void 0 : ctx.keep) ? this.value : toJS2.toJS(this.value, arg, ctx);
    }
    toString() {
      return String(this.value);
    }
  };
  Scalar$1.BLOCK_FOLDED = "BLOCK_FOLDED";
  Scalar$1.BLOCK_LITERAL = "BLOCK_LITERAL";
  Scalar$1.PLAIN = "PLAIN";
  Scalar$1.QUOTE_DOUBLE = "QUOTE_DOUBLE";
  Scalar$1.QUOTE_SINGLE = "QUOTE_SINGLE";
  Scalar.Scalar = Scalar$1;
  Scalar.isScalarValue = isScalarValue;
  return Scalar;
}
var hasRequiredCreateNode;
function requireCreateNode() {
  if (hasRequiredCreateNode) return createNode;
  hasRequiredCreateNode = 1;
  var Alias2 = requireAlias();
  var identity2 = requireIdentity();
  var Scalar2 = requireScalar();
  const defaultTagPrefix = "tag:yaml.org,2002:";
  function findTagObject(value, tagName, tags2) {
    if (tagName) {
      const match = tags2.filter((t) => t.tag === tagName);
      const tagObj = match.find((t) => !t.format) ?? match[0];
      if (!tagObj)
        throw new Error(`Tag ${tagName} not found`);
      return tagObj;
    }
    return tags2.find((t) => {
      var _a2;
      return ((_a2 = t.identify) == null ? void 0 : _a2.call(t, value)) && !t.format;
    });
  }
  function createNode$1(value, tagName, ctx) {
    var _a2, _b2, _c;
    if (identity2.isDocument(value))
      value = value.contents;
    if (identity2.isNode(value))
      return value;
    if (identity2.isPair(value)) {
      const map2 = (_b2 = (_a2 = ctx.schema[identity2.MAP]).createNode) == null ? void 0 : _b2.call(_a2, ctx.schema, null, ctx);
      map2.items.push(value);
      return map2;
    }
    if (value instanceof String || value instanceof Number || value instanceof Boolean || typeof BigInt !== "undefined" && value instanceof BigInt) {
      value = value.valueOf();
    }
    const { aliasDuplicateObjects, onAnchor, onTagObj, schema: schema2, sourceObjects } = ctx;
    let ref2 = void 0;
    if (aliasDuplicateObjects && value && typeof value === "object") {
      ref2 = sourceObjects.get(value);
      if (ref2) {
        ref2.anchor ?? (ref2.anchor = onAnchor(value));
        return new Alias2.Alias(ref2.anchor);
      } else {
        ref2 = { anchor: null, node: null };
        sourceObjects.set(value, ref2);
      }
    }
    if (tagName == null ? void 0 : tagName.startsWith("!!"))
      tagName = defaultTagPrefix + tagName.slice(2);
    let tagObj = findTagObject(value, tagName, schema2.tags);
    if (!tagObj) {
      if (value && typeof value.toJSON === "function") {
        value = value.toJSON();
      }
      if (!value || typeof value !== "object") {
        const node2 = new Scalar2.Scalar(value);
        if (ref2)
          ref2.node = node2;
        return node2;
      }
      tagObj = value instanceof Map ? schema2[identity2.MAP] : Symbol.iterator in Object(value) ? schema2[identity2.SEQ] : schema2[identity2.MAP];
    }
    if (onTagObj) {
      onTagObj(tagObj);
      delete ctx.onTagObj;
    }
    const node = (tagObj == null ? void 0 : tagObj.createNode) ? tagObj.createNode(ctx.schema, value, ctx) : typeof ((_c = tagObj == null ? void 0 : tagObj.nodeClass) == null ? void 0 : _c.from) === "function" ? tagObj.nodeClass.from(ctx.schema, value, ctx) : new Scalar2.Scalar(value);
    if (tagName)
      node.tag = tagName;
    else if (!tagObj.default)
      node.tag = tagObj.tag;
    if (ref2)
      ref2.node = node;
    return node;
  }
  createNode.createNode = createNode$1;
  return createNode;
}
var hasRequiredCollection;
function requireCollection() {
  if (hasRequiredCollection) return Collection;
  hasRequiredCollection = 1;
  var createNode2 = requireCreateNode();
  var identity2 = requireIdentity();
  var Node2 = requireNode();
  function collectionFromPath(schema2, path2, value) {
    let v = value;
    for (let i = path2.length - 1; i >= 0; --i) {
      const k = path2[i];
      if (typeof k === "number" && Number.isInteger(k) && k >= 0) {
        const a = [];
        a[k] = v;
        v = a;
      } else {
        v = /* @__PURE__ */ new Map([[k, v]]);
      }
    }
    return createNode2.createNode(v, void 0, {
      aliasDuplicateObjects: false,
      keepUndefined: false,
      onAnchor: () => {
        throw new Error("This should not happen, please report a bug.");
      },
      schema: schema2,
      sourceObjects: /* @__PURE__ */ new Map()
    });
  }
  const isEmptyPath = (path2) => path2 == null || typeof path2 === "object" && !!path2[Symbol.iterator]().next().done;
  let Collection$1 = class Collection extends Node2.NodeBase {
    constructor(type2, schema2) {
      super(type2);
      Object.defineProperty(this, "schema", {
        value: schema2,
        configurable: true,
        enumerable: false,
        writable: true
      });
    }
    /**
     * Create a copy of this collection.
     *
     * @param schema - If defined, overwrites the original's schema
     */
    clone(schema2) {
      const copy = Object.create(Object.getPrototypeOf(this), Object.getOwnPropertyDescriptors(this));
      if (schema2)
        copy.schema = schema2;
      copy.items = copy.items.map((it) => identity2.isNode(it) || identity2.isPair(it) ? it.clone(schema2) : it);
      if (this.range)
        copy.range = this.range.slice();
      return copy;
    }
    /**
     * Adds a value to the collection. For `!!map` and `!!omap` the value must
     * be a Pair instance or a `{ key, value }` object, which may not have a key
     * that already exists in the map.
     */
    addIn(path2, value) {
      if (isEmptyPath(path2))
        this.add(value);
      else {
        const [key, ...rest] = path2;
        const node = this.get(key, true);
        if (identity2.isCollection(node))
          node.addIn(rest, value);
        else if (node === void 0 && this.schema)
          this.set(key, collectionFromPath(this.schema, rest, value));
        else
          throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
      }
    }
    /**
     * Removes a value from the collection.
     * @returns `true` if the item was found and removed.
     */
    deleteIn(path2) {
      const [key, ...rest] = path2;
      if (rest.length === 0)
        return this.delete(key);
      const node = this.get(key, true);
      if (identity2.isCollection(node))
        return node.deleteIn(rest);
      else
        throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
    }
    /**
     * Returns item at `key`, or `undefined` if not found. By default unwraps
     * scalar values from their surrounding node; to disable set `keepScalar` to
     * `true` (collections are always returned intact).
     */
    getIn(path2, keepScalar) {
      const [key, ...rest] = path2;
      const node = this.get(key, true);
      if (rest.length === 0)
        return !keepScalar && identity2.isScalar(node) ? node.value : node;
      else
        return identity2.isCollection(node) ? node.getIn(rest, keepScalar) : void 0;
    }
    hasAllNullValues(allowScalar) {
      return this.items.every((node) => {
        if (!identity2.isPair(node))
          return false;
        const n = node.value;
        return n == null || allowScalar && identity2.isScalar(n) && n.value == null && !n.commentBefore && !n.comment && !n.tag;
      });
    }
    /**
     * Checks if the collection includes a value with the key `key`.
     */
    hasIn(path2) {
      const [key, ...rest] = path2;
      if (rest.length === 0)
        return this.has(key);
      const node = this.get(key, true);
      return identity2.isCollection(node) ? node.hasIn(rest) : false;
    }
    /**
     * Sets a value in this collection. For `!!set`, `value` needs to be a
     * boolean to add/remove the item from the set.
     */
    setIn(path2, value) {
      const [key, ...rest] = path2;
      if (rest.length === 0) {
        this.set(key, value);
      } else {
        const node = this.get(key, true);
        if (identity2.isCollection(node))
          node.setIn(rest, value);
        else if (node === void 0 && this.schema)
          this.set(key, collectionFromPath(this.schema, rest, value));
        else
          throw new Error(`Expected YAML collection at ${key}. Remaining path: ${rest}`);
      }
    }
  };
  Collection.Collection = Collection$1;
  Collection.collectionFromPath = collectionFromPath;
  Collection.isEmptyPath = isEmptyPath;
  return Collection;
}
var Pair = {};
var stringifyPair = {};
var stringify = {};
var stringifyComment = {};
var hasRequiredStringifyComment;
function requireStringifyComment() {
  if (hasRequiredStringifyComment) return stringifyComment;
  hasRequiredStringifyComment = 1;
  const stringifyComment$1 = (str2) => str2.replace(/^(?!$)(?: $)?/gm, "#");
  function indentComment(comment, indent) {
    if (/^\n+$/.test(comment))
      return comment.substring(1);
    return indent ? comment.replace(/^(?! *$)/gm, indent) : comment;
  }
  const lineComment = (str2, indent, comment) => str2.endsWith("\n") ? indentComment(comment, indent) : comment.includes("\n") ? "\n" + indentComment(comment, indent) : (str2.endsWith(" ") ? "" : " ") + comment;
  stringifyComment.indentComment = indentComment;
  stringifyComment.lineComment = lineComment;
  stringifyComment.stringifyComment = stringifyComment$1;
  return stringifyComment;
}
var stringifyString = {};
var foldFlowLines = {};
var hasRequiredFoldFlowLines;
function requireFoldFlowLines() {
  if (hasRequiredFoldFlowLines) return foldFlowLines;
  hasRequiredFoldFlowLines = 1;
  const FOLD_FLOW = "flow";
  const FOLD_BLOCK = "block";
  const FOLD_QUOTED = "quoted";
  function foldFlowLines$1(text2, indent, mode = "flow", { indentAtStart, lineWidth = 80, minContentWidth = 20, onFold, onOverflow } = {}) {
    if (!lineWidth || lineWidth < 0)
      return text2;
    if (lineWidth < minContentWidth)
      minContentWidth = 0;
    const endStep = Math.max(1 + minContentWidth, 1 + lineWidth - indent.length);
    if (text2.length <= endStep)
      return text2;
    const folds = [];
    const escapedFolds = {};
    let end = lineWidth - indent.length;
    if (typeof indentAtStart === "number") {
      if (indentAtStart > lineWidth - Math.max(2, minContentWidth))
        folds.push(0);
      else
        end = lineWidth - indentAtStart;
    }
    let split = void 0;
    let prev = void 0;
    let overflow = false;
    let i = -1;
    let escStart = -1;
    let escEnd = -1;
    if (mode === FOLD_BLOCK) {
      i = consumeMoreIndentedLines(text2, i, indent.length);
      if (i !== -1)
        end = i + endStep;
    }
    for (let ch; ch = text2[i += 1]; ) {
      if (mode === FOLD_QUOTED && ch === "\\") {
        escStart = i;
        switch (text2[i + 1]) {
          case "x":
            i += 3;
            break;
          case "u":
            i += 5;
            break;
          case "U":
            i += 9;
            break;
          default:
            i += 1;
        }
        escEnd = i;
      }
      if (ch === "\n") {
        if (mode === FOLD_BLOCK)
          i = consumeMoreIndentedLines(text2, i, indent.length);
        end = i + indent.length + endStep;
        split = void 0;
      } else {
        if (ch === " " && prev && prev !== " " && prev !== "\n" && prev !== "	") {
          const next2 = text2[i + 1];
          if (next2 && next2 !== " " && next2 !== "\n" && next2 !== "	")
            split = i;
        }
        if (i >= end) {
          if (split) {
            folds.push(split);
            end = split + endStep;
            split = void 0;
          } else if (mode === FOLD_QUOTED) {
            while (prev === " " || prev === "	") {
              prev = ch;
              ch = text2[i += 1];
              overflow = true;
            }
            const j = i > escEnd + 1 ? i - 2 : escStart - 1;
            if (escapedFolds[j])
              return text2;
            folds.push(j);
            escapedFolds[j] = true;
            end = j + endStep;
            split = void 0;
          } else {
            overflow = true;
          }
        }
      }
      prev = ch;
    }
    if (overflow && onOverflow)
      onOverflow();
    if (folds.length === 0)
      return text2;
    if (onFold)
      onFold();
    let res = text2.slice(0, folds[0]);
    for (let i2 = 0; i2 < folds.length; ++i2) {
      const fold = folds[i2];
      const end2 = folds[i2 + 1] || text2.length;
      if (fold === 0)
        res = `
${indent}${text2.slice(0, end2)}`;
      else {
        if (mode === FOLD_QUOTED && escapedFolds[fold])
          res += `${text2[fold]}\\`;
        res += `
${indent}${text2.slice(fold + 1, end2)}`;
      }
    }
    return res;
  }
  function consumeMoreIndentedLines(text2, i, indent) {
    let end = i;
    let start = i + 1;
    let ch = text2[start];
    while (ch === " " || ch === "	") {
      if (i < start + indent) {
        ch = text2[++i];
      } else {
        do {
          ch = text2[++i];
        } while (ch && ch !== "\n");
        end = i;
        start = i + 1;
        ch = text2[start];
      }
    }
    return end;
  }
  foldFlowLines.FOLD_BLOCK = FOLD_BLOCK;
  foldFlowLines.FOLD_FLOW = FOLD_FLOW;
  foldFlowLines.FOLD_QUOTED = FOLD_QUOTED;
  foldFlowLines.foldFlowLines = foldFlowLines$1;
  return foldFlowLines;
}
var hasRequiredStringifyString;
function requireStringifyString() {
  if (hasRequiredStringifyString) return stringifyString;
  hasRequiredStringifyString = 1;
  var Scalar2 = requireScalar();
  var foldFlowLines2 = requireFoldFlowLines();
  const getFoldOptions = (ctx, isBlock) => ({
    indentAtStart: isBlock ? ctx.indent.length : ctx.indentAtStart,
    lineWidth: ctx.options.lineWidth,
    minContentWidth: ctx.options.minContentWidth
  });
  const containsDocumentMarker = (str2) => /^(%|---|\.\.\.)/m.test(str2);
  function lineLengthOverLimit(str2, lineWidth, indentLength) {
    if (!lineWidth || lineWidth < 0)
      return false;
    const limit = lineWidth - indentLength;
    const strLen = str2.length;
    if (strLen <= limit)
      return false;
    for (let i = 0, start = 0; i < strLen; ++i) {
      if (str2[i] === "\n") {
        if (i - start > limit)
          return true;
        start = i + 1;
        if (strLen - start <= limit)
          return false;
      }
    }
    return true;
  }
  function doubleQuotedString(value, ctx) {
    const json = JSON.stringify(value);
    if (ctx.options.doubleQuotedAsJSON)
      return json;
    const { implicitKey } = ctx;
    const minMultiLineLength = ctx.options.doubleQuotedMinMultiLineLength;
    const indent = ctx.indent || (containsDocumentMarker(value) ? "  " : "");
    let str2 = "";
    let start = 0;
    for (let i = 0, ch = json[i]; ch; ch = json[++i]) {
      if (ch === " " && json[i + 1] === "\\" && json[i + 2] === "n") {
        str2 += json.slice(start, i) + "\\ ";
        i += 1;
        start = i;
        ch = "\\";
      }
      if (ch === "\\")
        switch (json[i + 1]) {
          case "u":
            {
              str2 += json.slice(start, i);
              const code2 = json.substr(i + 2, 4);
              switch (code2) {
                case "0000":
                  str2 += "\\0";
                  break;
                case "0007":
                  str2 += "\\a";
                  break;
                case "000b":
                  str2 += "\\v";
                  break;
                case "001b":
                  str2 += "\\e";
                  break;
                case "0085":
                  str2 += "\\N";
                  break;
                case "00a0":
                  str2 += "\\_";
                  break;
                case "2028":
                  str2 += "\\L";
                  break;
                case "2029":
                  str2 += "\\P";
                  break;
                default:
                  if (code2.substr(0, 2) === "00")
                    str2 += "\\x" + code2.substr(2);
                  else
                    str2 += json.substr(i, 6);
              }
              i += 5;
              start = i + 1;
            }
            break;
          case "n":
            if (implicitKey || json[i + 2] === '"' || json.length < minMultiLineLength) {
              i += 1;
            } else {
              str2 += json.slice(start, i) + "\n\n";
              while (json[i + 2] === "\\" && json[i + 3] === "n" && json[i + 4] !== '"') {
                str2 += "\n";
                i += 2;
              }
              str2 += indent;
              if (json[i + 2] === " ")
                str2 += "\\";
              i += 1;
              start = i + 1;
            }
            break;
          default:
            i += 1;
        }
    }
    str2 = start ? str2 + json.slice(start) : json;
    return implicitKey ? str2 : foldFlowLines2.foldFlowLines(str2, indent, foldFlowLines2.FOLD_QUOTED, getFoldOptions(ctx, false));
  }
  function singleQuotedString(value, ctx) {
    if (ctx.options.singleQuote === false || ctx.implicitKey && value.includes("\n") || /[ \t]\n|\n[ \t]/.test(value))
      return doubleQuotedString(value, ctx);
    const indent = ctx.indent || (containsDocumentMarker(value) ? "  " : "");
    const res = "'" + value.replace(/'/g, "''").replace(/\n+/g, `$&
${indent}`) + "'";
    return ctx.implicitKey ? res : foldFlowLines2.foldFlowLines(res, indent, foldFlowLines2.FOLD_FLOW, getFoldOptions(ctx, false));
  }
  function quotedString(value, ctx) {
    const { singleQuote } = ctx.options;
    let qs;
    if (singleQuote === false)
      qs = doubleQuotedString;
    else {
      const hasDouble = value.includes('"');
      const hasSingle = value.includes("'");
      if (hasDouble && !hasSingle)
        qs = singleQuotedString;
      else if (hasSingle && !hasDouble)
        qs = doubleQuotedString;
      else
        qs = singleQuote ? singleQuotedString : doubleQuotedString;
    }
    return qs(value, ctx);
  }
  let blockEndNewlines;
  try {
    blockEndNewlines = new RegExp("(^|(?<!\n))\n+(?!\n|$)", "g");
  } catch {
    blockEndNewlines = /\n+(?!\n|$)/g;
  }
  function blockString({ comment, type: type2, value }, ctx, onComment, onChompKeep) {
    const { blockQuote, commentString, lineWidth } = ctx.options;
    if (!blockQuote || /\n[\t ]+$/.test(value)) {
      return quotedString(value, ctx);
    }
    const indent = ctx.indent || (ctx.forceBlockIndent || containsDocumentMarker(value) ? "  " : "");
    const literal = blockQuote === "literal" ? true : blockQuote === "folded" || type2 === Scalar2.Scalar.BLOCK_FOLDED ? false : type2 === Scalar2.Scalar.BLOCK_LITERAL ? true : !lineLengthOverLimit(value, lineWidth, indent.length);
    if (!value)
      return literal ? "|\n" : ">\n";
    let chomp;
    let endStart;
    for (endStart = value.length; endStart > 0; --endStart) {
      const ch = value[endStart - 1];
      if (ch !== "\n" && ch !== "	" && ch !== " ")
        break;
    }
    let end = value.substring(endStart);
    const endNlPos = end.indexOf("\n");
    if (endNlPos === -1) {
      chomp = "-";
    } else if (value === end || endNlPos !== end.length - 1) {
      chomp = "+";
      if (onChompKeep)
        onChompKeep();
    } else {
      chomp = "";
    }
    if (end) {
      value = value.slice(0, -end.length);
      if (end[end.length - 1] === "\n")
        end = end.slice(0, -1);
      end = end.replace(blockEndNewlines, `$&${indent}`);
    }
    let startWithSpace = false;
    let startEnd;
    let startNlPos = -1;
    for (startEnd = 0; startEnd < value.length; ++startEnd) {
      const ch = value[startEnd];
      if (ch === " ")
        startWithSpace = true;
      else if (ch === "\n")
        startNlPos = startEnd;
      else
        break;
    }
    let start = value.substring(0, startNlPos < startEnd ? startNlPos + 1 : startEnd);
    if (start) {
      value = value.substring(start.length);
      start = start.replace(/\n+/g, `$&${indent}`);
    }
    const indentSize = indent ? "2" : "1";
    let header = (startWithSpace ? indentSize : "") + chomp;
    if (comment) {
      header += " " + commentString(comment.replace(/ ?[\r\n]+/g, " "));
      if (onComment)
        onComment();
    }
    if (!literal) {
      const foldedValue = value.replace(/\n+/g, "\n$&").replace(/(?:^|\n)([\t ].*)(?:([\n\t ]*)\n(?![\n\t ]))?/g, "$1$2").replace(/\n+/g, `$&${indent}`);
      let literalFallback = false;
      const foldOptions = getFoldOptions(ctx, true);
      if (blockQuote !== "folded" && type2 !== Scalar2.Scalar.BLOCK_FOLDED) {
        foldOptions.onOverflow = () => {
          literalFallback = true;
        };
      }
      const body = foldFlowLines2.foldFlowLines(`${start}${foldedValue}${end}`, indent, foldFlowLines2.FOLD_BLOCK, foldOptions);
      if (!literalFallback)
        return `>${header}
${indent}${body}`;
    }
    value = value.replace(/\n+/g, `$&${indent}`);
    return `|${header}
${indent}${start}${value}${end}`;
  }
  function plainString(item, ctx, onComment, onChompKeep) {
    const { type: type2, value } = item;
    const { actualString, implicitKey, indent, indentStep, inFlow } = ctx;
    if (implicitKey && value.includes("\n") || inFlow && /[[\]{},]/.test(value)) {
      return quotedString(value, ctx);
    }
    if (/^[\n\t ,[\]{}#&*!|>'"%@`]|^[?-]$|^[?-][ \t]|[\n:][ \t]|[ \t]\n|[\n\t ]#|[\n\t :]$/.test(value)) {
      return implicitKey || inFlow || !value.includes("\n") ? quotedString(value, ctx) : blockString(item, ctx, onComment, onChompKeep);
    }
    if (!implicitKey && !inFlow && type2 !== Scalar2.Scalar.PLAIN && value.includes("\n")) {
      return blockString(item, ctx, onComment, onChompKeep);
    }
    if (containsDocumentMarker(value)) {
      if (indent === "") {
        ctx.forceBlockIndent = true;
        return blockString(item, ctx, onComment, onChompKeep);
      } else if (implicitKey && indent === indentStep) {
        return quotedString(value, ctx);
      }
    }
    const str2 = value.replace(/\n+/g, `$&
${indent}`);
    if (actualString) {
      const test = (tag) => {
        var _a2;
        return tag.default && tag.tag !== "tag:yaml.org,2002:str" && ((_a2 = tag.test) == null ? void 0 : _a2.test(str2));
      };
      const { compat, tags: tags2 } = ctx.doc.schema;
      if (tags2.some(test) || (compat == null ? void 0 : compat.some(test)))
        return quotedString(value, ctx);
    }
    return implicitKey ? str2 : foldFlowLines2.foldFlowLines(str2, indent, foldFlowLines2.FOLD_FLOW, getFoldOptions(ctx, false));
  }
  function stringifyString$1(item, ctx, onComment, onChompKeep) {
    const { implicitKey, inFlow } = ctx;
    const ss = typeof item.value === "string" ? item : Object.assign({}, item, { value: String(item.value) });
    let { type: type2 } = item;
    if (type2 !== Scalar2.Scalar.QUOTE_DOUBLE) {
      if (/[\x00-\x08\x0b-\x1f\x7f-\x9f\u{D800}-\u{DFFF}]/u.test(ss.value))
        type2 = Scalar2.Scalar.QUOTE_DOUBLE;
    }
    const _stringify = (_type) => {
      switch (_type) {
        case Scalar2.Scalar.BLOCK_FOLDED:
        case Scalar2.Scalar.BLOCK_LITERAL:
          return implicitKey || inFlow ? quotedString(ss.value, ctx) : blockString(ss, ctx, onComment, onChompKeep);
        case Scalar2.Scalar.QUOTE_DOUBLE:
          return doubleQuotedString(ss.value, ctx);
        case Scalar2.Scalar.QUOTE_SINGLE:
          return singleQuotedString(ss.value, ctx);
        case Scalar2.Scalar.PLAIN:
          return plainString(ss, ctx, onComment, onChompKeep);
        default:
          return null;
      }
    };
    let res = _stringify(type2);
    if (res === null) {
      const { defaultKeyType, defaultStringType } = ctx.options;
      const t = implicitKey && defaultKeyType || defaultStringType;
      res = _stringify(t);
      if (res === null)
        throw new Error(`Unsupported default string type ${t}`);
    }
    return res;
  }
  stringifyString.stringifyString = stringifyString$1;
  return stringifyString;
}
var hasRequiredStringify;
function requireStringify() {
  if (hasRequiredStringify) return stringify;
  hasRequiredStringify = 1;
  var anchors2 = requireAnchors();
  var identity2 = requireIdentity();
  var stringifyComment2 = requireStringifyComment();
  var stringifyString2 = requireStringifyString();
  function createStringifyContext(doc, options) {
    const opt = Object.assign({
      blockQuote: true,
      commentString: stringifyComment2.stringifyComment,
      defaultKeyType: null,
      defaultStringType: "PLAIN",
      directives: null,
      doubleQuotedAsJSON: false,
      doubleQuotedMinMultiLineLength: 40,
      falseStr: "false",
      flowCollectionPadding: true,
      indentSeq: true,
      lineWidth: 80,
      minContentWidth: 20,
      nullStr: "null",
      simpleKeys: false,
      singleQuote: null,
      trailingComma: false,
      trueStr: "true",
      verifyAliasOrder: true
    }, doc.schema.toStringOptions, options);
    let inFlow;
    switch (opt.collectionStyle) {
      case "block":
        inFlow = false;
        break;
      case "flow":
        inFlow = true;
        break;
      default:
        inFlow = null;
    }
    return {
      anchors: /* @__PURE__ */ new Set(),
      doc,
      flowCollectionPadding: opt.flowCollectionPadding ? " " : "",
      indent: "",
      indentStep: typeof opt.indent === "number" ? " ".repeat(opt.indent) : "  ",
      inFlow,
      options: opt
    };
  }
  function getTagObject(tags2, item) {
    var _a2;
    if (item.tag) {
      const match = tags2.filter((t) => t.tag === item.tag);
      if (match.length > 0)
        return match.find((t) => t.format === item.format) ?? match[0];
    }
    let tagObj = void 0;
    let obj;
    if (identity2.isScalar(item)) {
      obj = item.value;
      let match = tags2.filter((t) => {
        var _a3;
        return (_a3 = t.identify) == null ? void 0 : _a3.call(t, obj);
      });
      if (match.length > 1) {
        const testMatch = match.filter((t) => t.test);
        if (testMatch.length > 0)
          match = testMatch;
      }
      tagObj = match.find((t) => t.format === item.format) ?? match.find((t) => !t.format);
    } else {
      obj = item;
      tagObj = tags2.find((t) => t.nodeClass && obj instanceof t.nodeClass);
    }
    if (!tagObj) {
      const name2 = ((_a2 = obj == null ? void 0 : obj.constructor) == null ? void 0 : _a2.name) ?? (obj === null ? "null" : typeof obj);
      throw new Error(`Tag not resolved for ${name2} value`);
    }
    return tagObj;
  }
  function stringifyProps(node, tagObj, { anchors: anchors$1, doc }) {
    if (!doc.directives)
      return "";
    const props = [];
    const anchor = (identity2.isScalar(node) || identity2.isCollection(node)) && node.anchor;
    if (anchor && anchors2.anchorIsValid(anchor)) {
      anchors$1.add(anchor);
      props.push(`&${anchor}`);
    }
    const tag = node.tag ?? (tagObj.default ? null : tagObj.tag);
    if (tag)
      props.push(doc.directives.tagString(tag));
    return props.join(" ");
  }
  function stringify$1(item, ctx, onComment, onChompKeep) {
    var _a2;
    if (identity2.isPair(item))
      return item.toString(ctx, onComment, onChompKeep);
    if (identity2.isAlias(item)) {
      if (ctx.doc.directives)
        return item.toString(ctx);
      if ((_a2 = ctx.resolvedAliases) == null ? void 0 : _a2.has(item)) {
        throw new TypeError(`Cannot stringify circular structure without alias nodes`);
      } else {
        if (ctx.resolvedAliases)
          ctx.resolvedAliases.add(item);
        else
          ctx.resolvedAliases = /* @__PURE__ */ new Set([item]);
        item = item.resolve(ctx.doc);
      }
    }
    let tagObj = void 0;
    const node = identity2.isNode(item) ? item : ctx.doc.createNode(item, { onTagObj: (o) => tagObj = o });
    tagObj ?? (tagObj = getTagObject(ctx.doc.schema.tags, node));
    const props = stringifyProps(node, tagObj, ctx);
    if (props.length > 0)
      ctx.indentAtStart = (ctx.indentAtStart ?? 0) + props.length + 1;
    const str2 = typeof tagObj.stringify === "function" ? tagObj.stringify(node, ctx, onComment, onChompKeep) : identity2.isScalar(node) ? stringifyString2.stringifyString(node, ctx, onComment, onChompKeep) : node.toString(ctx, onComment, onChompKeep);
    if (!props)
      return str2;
    return identity2.isScalar(node) || str2[0] === "{" || str2[0] === "[" ? `${props} ${str2}` : `${props}
${ctx.indent}${str2}`;
  }
  stringify.createStringifyContext = createStringifyContext;
  stringify.stringify = stringify$1;
  return stringify;
}
var hasRequiredStringifyPair;
function requireStringifyPair() {
  if (hasRequiredStringifyPair) return stringifyPair;
  hasRequiredStringifyPair = 1;
  var identity2 = requireIdentity();
  var Scalar2 = requireScalar();
  var stringify2 = requireStringify();
  var stringifyComment2 = requireStringifyComment();
  function stringifyPair$1({ key, value }, ctx, onComment, onChompKeep) {
    const { allNullValues, doc, indent, indentStep, options: { commentString, indentSeq, simpleKeys } } = ctx;
    let keyComment = identity2.isNode(key) && key.comment || null;
    if (simpleKeys) {
      if (keyComment) {
        throw new Error("With simple keys, key nodes cannot have comments");
      }
      if (identity2.isCollection(key) || !identity2.isNode(key) && typeof key === "object") {
        const msg = "With simple keys, collection cannot be used as a key value";
        throw new Error(msg);
      }
    }
    let explicitKey = !simpleKeys && (!key || keyComment && value == null && !ctx.inFlow || identity2.isCollection(key) || (identity2.isScalar(key) ? key.type === Scalar2.Scalar.BLOCK_FOLDED || key.type === Scalar2.Scalar.BLOCK_LITERAL : typeof key === "object"));
    ctx = Object.assign({}, ctx, {
      allNullValues: false,
      implicitKey: !explicitKey && (simpleKeys || !allNullValues),
      indent: indent + indentStep
    });
    let keyCommentDone = false;
    let chompKeep = false;
    let str2 = stringify2.stringify(key, ctx, () => keyCommentDone = true, () => chompKeep = true);
    if (!explicitKey && !ctx.inFlow && str2.length > 1024) {
      if (simpleKeys)
        throw new Error("With simple keys, single line scalar must not span more than 1024 characters");
      explicitKey = true;
    }
    if (ctx.inFlow) {
      if (allNullValues || value == null) {
        if (keyCommentDone && onComment)
          onComment();
        return str2 === "" ? "?" : explicitKey ? `? ${str2}` : str2;
      }
    } else if (allNullValues && !simpleKeys || value == null && explicitKey) {
      str2 = `? ${str2}`;
      if (keyComment && !keyCommentDone) {
        str2 += stringifyComment2.lineComment(str2, ctx.indent, commentString(keyComment));
      } else if (chompKeep && onChompKeep)
        onChompKeep();
      return str2;
    }
    if (keyCommentDone)
      keyComment = null;
    if (explicitKey) {
      if (keyComment)
        str2 += stringifyComment2.lineComment(str2, ctx.indent, commentString(keyComment));
      str2 = `? ${str2}
${indent}:`;
    } else {
      str2 = `${str2}:`;
      if (keyComment)
        str2 += stringifyComment2.lineComment(str2, ctx.indent, commentString(keyComment));
    }
    let vsb, vcb, valueComment;
    if (identity2.isNode(value)) {
      vsb = !!value.spaceBefore;
      vcb = value.commentBefore;
      valueComment = value.comment;
    } else {
      vsb = false;
      vcb = null;
      valueComment = null;
      if (value && typeof value === "object")
        value = doc.createNode(value);
    }
    ctx.implicitKey = false;
    if (!explicitKey && !keyComment && identity2.isScalar(value))
      ctx.indentAtStart = str2.length + 1;
    chompKeep = false;
    if (!indentSeq && indentStep.length >= 2 && !ctx.inFlow && !explicitKey && identity2.isSeq(value) && !value.flow && !value.tag && !value.anchor) {
      ctx.indent = ctx.indent.substring(2);
    }
    let valueCommentDone = false;
    const valueStr = stringify2.stringify(value, ctx, () => valueCommentDone = true, () => chompKeep = true);
    let ws = " ";
    if (keyComment || vsb || vcb) {
      ws = vsb ? "\n" : "";
      if (vcb) {
        const cs = commentString(vcb);
        ws += `
${stringifyComment2.indentComment(cs, ctx.indent)}`;
      }
      if (valueStr === "" && !ctx.inFlow) {
        if (ws === "\n" && valueComment)
          ws = "\n\n";
      } else {
        ws += `
${ctx.indent}`;
      }
    } else if (!explicitKey && identity2.isCollection(value)) {
      const vs0 = valueStr[0];
      const nl0 = valueStr.indexOf("\n");
      const hasNewline = nl0 !== -1;
      const flow = ctx.inFlow ?? value.flow ?? value.items.length === 0;
      if (hasNewline || !flow) {
        let hasPropsLine = false;
        if (hasNewline && (vs0 === "&" || vs0 === "!")) {
          let sp0 = valueStr.indexOf(" ");
          if (vs0 === "&" && sp0 !== -1 && sp0 < nl0 && valueStr[sp0 + 1] === "!") {
            sp0 = valueStr.indexOf(" ", sp0 + 1);
          }
          if (sp0 === -1 || nl0 < sp0)
            hasPropsLine = true;
        }
        if (!hasPropsLine)
          ws = `
${ctx.indent}`;
      }
    } else if (valueStr === "" || valueStr[0] === "\n") {
      ws = "";
    }
    str2 += ws + valueStr;
    if (ctx.inFlow) {
      if (valueCommentDone && onComment)
        onComment();
    } else if (valueComment && !valueCommentDone) {
      str2 += stringifyComment2.lineComment(str2, ctx.indent, commentString(valueComment));
    } else if (chompKeep && onChompKeep) {
      onChompKeep();
    }
    return str2;
  }
  stringifyPair.stringifyPair = stringifyPair$1;
  return stringifyPair;
}
var addPairToJSMap = {};
var log = {};
var hasRequiredLog;
function requireLog() {
  if (hasRequiredLog) return log;
  hasRequiredLog = 1;
  var node_process = require$$0$1;
  function debug(logLevel, ...messages) {
    if (logLevel === "debug")
      console.log(...messages);
  }
  function warn(logLevel, warning) {
    if (logLevel === "debug" || logLevel === "warn") {
      if (typeof node_process.emitWarning === "function")
        node_process.emitWarning(warning);
      else
        console.warn(warning);
    }
  }
  log.debug = debug;
  log.warn = warn;
  return log;
}
var merge = {};
var hasRequiredMerge;
function requireMerge() {
  if (hasRequiredMerge) return merge;
  hasRequiredMerge = 1;
  var identity2 = requireIdentity();
  var Scalar2 = requireScalar();
  const MERGE_KEY = "<<";
  const merge$1 = {
    identify: (value) => value === MERGE_KEY || typeof value === "symbol" && value.description === MERGE_KEY,
    default: "key",
    tag: "tag:yaml.org,2002:merge",
    test: /^<<$/,
    resolve: () => Object.assign(new Scalar2.Scalar(Symbol(MERGE_KEY)), {
      addToJSMap: addMergeToJSMap
    }),
    stringify: () => MERGE_KEY
  };
  const isMergeKey = (ctx, key) => (merge$1.identify(key) || identity2.isScalar(key) && (!key.type || key.type === Scalar2.Scalar.PLAIN) && merge$1.identify(key.value)) && (ctx == null ? void 0 : ctx.doc.schema.tags.some((tag) => tag.tag === merge$1.tag && tag.default));
  function addMergeToJSMap(ctx, map2, value) {
    const source = resolveAliasValue(ctx, value);
    if (identity2.isSeq(source))
      for (const it of source.items)
        mergeValue(ctx, map2, it);
    else if (Array.isArray(source))
      for (const it of source)
        mergeValue(ctx, map2, it);
    else
      mergeValue(ctx, map2, source);
  }
  function mergeValue(ctx, map2, value) {
    const source = resolveAliasValue(ctx, value);
    if (!identity2.isMap(source))
      throw new Error("Merge sources must be maps or map aliases");
    const srcMap = source.toJSON(null, ctx, Map);
    for (const [key, value2] of srcMap) {
      if (map2 instanceof Map) {
        if (!map2.has(key))
          map2.set(key, value2);
      } else if (map2 instanceof Set) {
        map2.add(key);
      } else if (!Object.prototype.hasOwnProperty.call(map2, key)) {
        Object.defineProperty(map2, key, {
          value: value2,
          writable: true,
          enumerable: true,
          configurable: true
        });
      }
    }
    return map2;
  }
  function resolveAliasValue(ctx, value) {
    return ctx && identity2.isAlias(value) ? value.resolve(ctx.doc, ctx) : value;
  }
  merge.addMergeToJSMap = addMergeToJSMap;
  merge.isMergeKey = isMergeKey;
  merge.merge = merge$1;
  return merge;
}
var hasRequiredAddPairToJSMap;
function requireAddPairToJSMap() {
  if (hasRequiredAddPairToJSMap) return addPairToJSMap;
  hasRequiredAddPairToJSMap = 1;
  var log2 = requireLog();
  var merge2 = requireMerge();
  var stringify2 = requireStringify();
  var identity2 = requireIdentity();
  var toJS2 = requireToJS();
  function addPairToJSMap$1(ctx, map2, { key, value }) {
    if (identity2.isNode(key) && key.addToJSMap)
      key.addToJSMap(ctx, map2, value);
    else if (merge2.isMergeKey(ctx, key))
      merge2.addMergeToJSMap(ctx, map2, value);
    else {
      const jsKey = toJS2.toJS(key, "", ctx);
      if (map2 instanceof Map) {
        map2.set(jsKey, toJS2.toJS(value, jsKey, ctx));
      } else if (map2 instanceof Set) {
        map2.add(jsKey);
      } else {
        const stringKey = stringifyKey(key, jsKey, ctx);
        const jsValue = toJS2.toJS(value, stringKey, ctx);
        if (stringKey in map2)
          Object.defineProperty(map2, stringKey, {
            value: jsValue,
            writable: true,
            enumerable: true,
            configurable: true
          });
        else
          map2[stringKey] = jsValue;
      }
    }
    return map2;
  }
  function stringifyKey(key, jsKey, ctx) {
    if (jsKey === null)
      return "";
    if (typeof jsKey !== "object")
      return String(jsKey);
    if (identity2.isNode(key) && (ctx == null ? void 0 : ctx.doc)) {
      const strCtx = stringify2.createStringifyContext(ctx.doc, {});
      strCtx.anchors = /* @__PURE__ */ new Set();
      for (const node of ctx.anchors.keys())
        strCtx.anchors.add(node.anchor);
      strCtx.inFlow = true;
      strCtx.inStringifyKey = true;
      const strKey = key.toString(strCtx);
      if (!ctx.mapKeyWarned) {
        let jsonStr = JSON.stringify(strKey);
        if (jsonStr.length > 40)
          jsonStr = jsonStr.substring(0, 36) + '..."';
        log2.warn(ctx.doc.options.logLevel, `Keys with collection values will be stringified due to JS Object restrictions: ${jsonStr}. Set mapAsMap: true to use object keys.`);
        ctx.mapKeyWarned = true;
      }
      return strKey;
    }
    return JSON.stringify(jsKey);
  }
  addPairToJSMap.addPairToJSMap = addPairToJSMap$1;
  return addPairToJSMap;
}
var hasRequiredPair;
function requirePair() {
  if (hasRequiredPair) return Pair;
  hasRequiredPair = 1;
  var createNode2 = requireCreateNode();
  var stringifyPair2 = requireStringifyPair();
  var addPairToJSMap2 = requireAddPairToJSMap();
  var identity2 = requireIdentity();
  function createPair(key, value, ctx) {
    const k = createNode2.createNode(key, void 0, ctx);
    const v = createNode2.createNode(value, void 0, ctx);
    return new Pair$1(k, v);
  }
  let Pair$1 = class Pair2 {
    constructor(key, value = null) {
      Object.defineProperty(this, identity2.NODE_TYPE, { value: identity2.PAIR });
      this.key = key;
      this.value = value;
    }
    clone(schema2) {
      let { key, value } = this;
      if (identity2.isNode(key))
        key = key.clone(schema2);
      if (identity2.isNode(value))
        value = value.clone(schema2);
      return new Pair2(key, value);
    }
    toJSON(_, ctx) {
      const pair2 = (ctx == null ? void 0 : ctx.mapAsMap) ? /* @__PURE__ */ new Map() : {};
      return addPairToJSMap2.addPairToJSMap(ctx, pair2, this);
    }
    toString(ctx, onComment, onChompKeep) {
      return (ctx == null ? void 0 : ctx.doc) ? stringifyPair2.stringifyPair(this, ctx, onComment, onChompKeep) : JSON.stringify(this);
    }
  };
  Pair.Pair = Pair$1;
  Pair.createPair = createPair;
  return Pair;
}
var Schema = {};
var map = {};
var YAMLMap = {};
var stringifyCollection = {};
var hasRequiredStringifyCollection;
function requireStringifyCollection() {
  if (hasRequiredStringifyCollection) return stringifyCollection;
  hasRequiredStringifyCollection = 1;
  var identity2 = requireIdentity();
  var stringify2 = requireStringify();
  var stringifyComment2 = requireStringifyComment();
  function stringifyCollection$1(collection, ctx, options) {
    const flow = ctx.inFlow ?? collection.flow;
    const stringify3 = flow ? stringifyFlowCollection : stringifyBlockCollection;
    return stringify3(collection, ctx, options);
  }
  function stringifyBlockCollection({ comment, items: items2 }, ctx, { blockItemPrefix, flowChars, itemIndent, onChompKeep, onComment }) {
    const { indent, options: { commentString } } = ctx;
    const itemCtx = Object.assign({}, ctx, { indent: itemIndent, type: null });
    let chompKeep = false;
    const lines = [];
    for (let i = 0; i < items2.length; ++i) {
      const item = items2[i];
      let comment2 = null;
      if (identity2.isNode(item)) {
        if (!chompKeep && item.spaceBefore)
          lines.push("");
        addCommentBefore(ctx, lines, item.commentBefore, chompKeep);
        if (item.comment)
          comment2 = item.comment;
      } else if (identity2.isPair(item)) {
        const ik = identity2.isNode(item.key) ? item.key : null;
        if (ik) {
          if (!chompKeep && ik.spaceBefore)
            lines.push("");
          addCommentBefore(ctx, lines, ik.commentBefore, chompKeep);
        }
      }
      chompKeep = false;
      let str3 = stringify2.stringify(item, itemCtx, () => comment2 = null, () => chompKeep = true);
      if (comment2)
        str3 += stringifyComment2.lineComment(str3, itemIndent, commentString(comment2));
      if (chompKeep && comment2)
        chompKeep = false;
      lines.push(blockItemPrefix + str3);
    }
    let str2;
    if (lines.length === 0) {
      str2 = flowChars.start + flowChars.end;
    } else {
      str2 = lines[0];
      for (let i = 1; i < lines.length; ++i) {
        const line = lines[i];
        str2 += line ? `
${indent}${line}` : "\n";
      }
    }
    if (comment) {
      str2 += "\n" + stringifyComment2.indentComment(commentString(comment), indent);
      if (onComment)
        onComment();
    } else if (chompKeep && onChompKeep)
      onChompKeep();
    return str2;
  }
  function stringifyFlowCollection({ items: items2 }, ctx, { flowChars, itemIndent }) {
    const { indent, indentStep, flowCollectionPadding: fcPadding, options: { commentString } } = ctx;
    itemIndent += indentStep;
    const itemCtx = Object.assign({}, ctx, {
      indent: itemIndent,
      inFlow: true,
      type: null
    });
    let reqNewline = false;
    let linesAtValue = 0;
    const lines = [];
    for (let i = 0; i < items2.length; ++i) {
      const item = items2[i];
      let comment = null;
      if (identity2.isNode(item)) {
        if (item.spaceBefore)
          lines.push("");
        addCommentBefore(ctx, lines, item.commentBefore, false);
        if (item.comment)
          comment = item.comment;
      } else if (identity2.isPair(item)) {
        const ik = identity2.isNode(item.key) ? item.key : null;
        if (ik) {
          if (ik.spaceBefore)
            lines.push("");
          addCommentBefore(ctx, lines, ik.commentBefore, false);
          if (ik.comment)
            reqNewline = true;
        }
        const iv = identity2.isNode(item.value) ? item.value : null;
        if (iv) {
          if (iv.comment)
            comment = iv.comment;
          if (iv.commentBefore)
            reqNewline = true;
        } else if (item.value == null && (ik == null ? void 0 : ik.comment)) {
          comment = ik.comment;
        }
      }
      if (comment)
        reqNewline = true;
      let str2 = stringify2.stringify(item, itemCtx, () => comment = null);
      reqNewline || (reqNewline = lines.length > linesAtValue || str2.includes("\n"));
      if (i < items2.length - 1) {
        str2 += ",";
      } else if (ctx.options.trailingComma) {
        if (ctx.options.lineWidth > 0) {
          reqNewline || (reqNewline = lines.reduce((sum, line) => sum + line.length + 2, 2) + (str2.length + 2) > ctx.options.lineWidth);
        }
        if (reqNewline) {
          str2 += ",";
        }
      }
      if (comment)
        str2 += stringifyComment2.lineComment(str2, itemIndent, commentString(comment));
      lines.push(str2);
      linesAtValue = lines.length;
    }
    const { start, end } = flowChars;
    if (lines.length === 0) {
      return start + end;
    } else {
      if (!reqNewline) {
        const len = lines.reduce((sum, line) => sum + line.length + 2, 2);
        reqNewline = ctx.options.lineWidth > 0 && len > ctx.options.lineWidth;
      }
      if (reqNewline) {
        let str2 = start;
        for (const line of lines)
          str2 += line ? `
${indentStep}${indent}${line}` : "\n";
        return `${str2}
${indent}${end}`;
      } else {
        return `${start}${fcPadding}${lines.join(" ")}${fcPadding}${end}`;
      }
    }
  }
  function addCommentBefore({ indent, options: { commentString } }, lines, comment, chompKeep) {
    if (comment && chompKeep)
      comment = comment.replace(/^\n+/, "");
    if (comment) {
      const ic = stringifyComment2.indentComment(commentString(comment), indent);
      lines.push(ic.trimStart());
    }
  }
  stringifyCollection.stringifyCollection = stringifyCollection$1;
  return stringifyCollection;
}
var hasRequiredYAMLMap;
function requireYAMLMap() {
  if (hasRequiredYAMLMap) return YAMLMap;
  hasRequiredYAMLMap = 1;
  var stringifyCollection2 = requireStringifyCollection();
  var addPairToJSMap2 = requireAddPairToJSMap();
  var Collection2 = requireCollection();
  var identity2 = requireIdentity();
  var Pair2 = requirePair();
  var Scalar2 = requireScalar();
  function findPair(items2, key) {
    const k = identity2.isScalar(key) ? key.value : key;
    for (const it of items2) {
      if (identity2.isPair(it)) {
        if (it.key === key || it.key === k)
          return it;
        if (identity2.isScalar(it.key) && it.key.value === k)
          return it;
      }
    }
    return void 0;
  }
  let YAMLMap$1 = class YAMLMap extends Collection2.Collection {
    static get tagName() {
      return "tag:yaml.org,2002:map";
    }
    constructor(schema2) {
      super(identity2.MAP, schema2);
      this.items = [];
    }
    /**
     * A generic collection parsing method that can be extended
     * to other node classes that inherit from YAMLMap
     */
    static from(schema2, obj, ctx) {
      const { keepUndefined, replacer } = ctx;
      const map2 = new this(schema2);
      const add = (key, value) => {
        if (typeof replacer === "function")
          value = replacer.call(obj, key, value);
        else if (Array.isArray(replacer) && !replacer.includes(key))
          return;
        if (value !== void 0 || keepUndefined)
          map2.items.push(Pair2.createPair(key, value, ctx));
      };
      if (obj instanceof Map) {
        for (const [key, value] of obj)
          add(key, value);
      } else if (obj && typeof obj === "object") {
        for (const key of Object.keys(obj))
          add(key, obj[key]);
      }
      if (typeof schema2.sortMapEntries === "function") {
        map2.items.sort(schema2.sortMapEntries);
      }
      return map2;
    }
    /**
     * Adds a value to the collection.
     *
     * @param overwrite - If not set `true`, using a key that is already in the
     *   collection will throw. Otherwise, overwrites the previous value.
     */
    add(pair2, overwrite) {
      var _a2;
      let _pair;
      if (identity2.isPair(pair2))
        _pair = pair2;
      else if (!pair2 || typeof pair2 !== "object" || !("key" in pair2)) {
        _pair = new Pair2.Pair(pair2, pair2 == null ? void 0 : pair2.value);
      } else
        _pair = new Pair2.Pair(pair2.key, pair2.value);
      const prev = findPair(this.items, _pair.key);
      const sortEntries = (_a2 = this.schema) == null ? void 0 : _a2.sortMapEntries;
      if (prev) {
        if (!overwrite)
          throw new Error(`Key ${_pair.key} already set`);
        if (identity2.isScalar(prev.value) && Scalar2.isScalarValue(_pair.value))
          prev.value.value = _pair.value;
        else
          prev.value = _pair.value;
      } else if (sortEntries) {
        const i = this.items.findIndex((item) => sortEntries(_pair, item) < 0);
        if (i === -1)
          this.items.push(_pair);
        else
          this.items.splice(i, 0, _pair);
      } else {
        this.items.push(_pair);
      }
    }
    delete(key) {
      const it = findPair(this.items, key);
      if (!it)
        return false;
      const del = this.items.splice(this.items.indexOf(it), 1);
      return del.length > 0;
    }
    get(key, keepScalar) {
      const it = findPair(this.items, key);
      const node = it == null ? void 0 : it.value;
      return (!keepScalar && identity2.isScalar(node) ? node.value : node) ?? void 0;
    }
    has(key) {
      return !!findPair(this.items, key);
    }
    set(key, value) {
      this.add(new Pair2.Pair(key, value), true);
    }
    /**
     * @param ctx - Conversion context, originally set in Document#toJS()
     * @param {Class} Type - If set, forces the returned collection type
     * @returns Instance of Type, Map, or Object
     */
    toJSON(_, ctx, Type) {
      const map2 = Type ? new Type() : (ctx == null ? void 0 : ctx.mapAsMap) ? /* @__PURE__ */ new Map() : {};
      if (ctx == null ? void 0 : ctx.onCreate)
        ctx.onCreate(map2);
      for (const item of this.items)
        addPairToJSMap2.addPairToJSMap(ctx, map2, item);
      return map2;
    }
    toString(ctx, onComment, onChompKeep) {
      if (!ctx)
        return JSON.stringify(this);
      for (const item of this.items) {
        if (!identity2.isPair(item))
          throw new Error(`Map items must all be pairs; found ${JSON.stringify(item)} instead`);
      }
      if (!ctx.allNullValues && this.hasAllNullValues(false))
        ctx = Object.assign({}, ctx, { allNullValues: true });
      return stringifyCollection2.stringifyCollection(this, ctx, {
        blockItemPrefix: "",
        flowChars: { start: "{", end: "}" },
        itemIndent: ctx.indent || "",
        onChompKeep,
        onComment
      });
    }
  };
  YAMLMap.YAMLMap = YAMLMap$1;
  YAMLMap.findPair = findPair;
  return YAMLMap;
}
var hasRequiredMap;
function requireMap() {
  if (hasRequiredMap) return map;
  hasRequiredMap = 1;
  var identity2 = requireIdentity();
  var YAMLMap2 = requireYAMLMap();
  const map$1 = {
    collection: "map",
    default: true,
    nodeClass: YAMLMap2.YAMLMap,
    tag: "tag:yaml.org,2002:map",
    resolve(map2, onError) {
      if (!identity2.isMap(map2))
        onError("Expected a mapping for this tag");
      return map2;
    },
    createNode: (schema2, obj, ctx) => YAMLMap2.YAMLMap.from(schema2, obj, ctx)
  };
  map.map = map$1;
  return map;
}
var seq = {};
var YAMLSeq = {};
var hasRequiredYAMLSeq;
function requireYAMLSeq() {
  if (hasRequiredYAMLSeq) return YAMLSeq;
  hasRequiredYAMLSeq = 1;
  var createNode2 = requireCreateNode();
  var stringifyCollection2 = requireStringifyCollection();
  var Collection2 = requireCollection();
  var identity2 = requireIdentity();
  var Scalar2 = requireScalar();
  var toJS2 = requireToJS();
  let YAMLSeq$1 = class YAMLSeq extends Collection2.Collection {
    static get tagName() {
      return "tag:yaml.org,2002:seq";
    }
    constructor(schema2) {
      super(identity2.SEQ, schema2);
      this.items = [];
    }
    add(value) {
      this.items.push(value);
    }
    /**
     * Removes a value from the collection.
     *
     * `key` must contain a representation of an integer for this to succeed.
     * It may be wrapped in a `Scalar`.
     *
     * @returns `true` if the item was found and removed.
     */
    delete(key) {
      const idx = asItemIndex(key);
      if (typeof idx !== "number")
        return false;
      const del = this.items.splice(idx, 1);
      return del.length > 0;
    }
    get(key, keepScalar) {
      const idx = asItemIndex(key);
      if (typeof idx !== "number")
        return void 0;
      const it = this.items[idx];
      return !keepScalar && identity2.isScalar(it) ? it.value : it;
    }
    /**
     * Checks if the collection includes a value with the key `key`.
     *
     * `key` must contain a representation of an integer for this to succeed.
     * It may be wrapped in a `Scalar`.
     */
    has(key) {
      const idx = asItemIndex(key);
      return typeof idx === "number" && idx < this.items.length;
    }
    /**
     * Sets a value in this collection. For `!!set`, `value` needs to be a
     * boolean to add/remove the item from the set.
     *
     * If `key` does not contain a representation of an integer, this will throw.
     * It may be wrapped in a `Scalar`.
     */
    set(key, value) {
      const idx = asItemIndex(key);
      if (typeof idx !== "number")
        throw new Error(`Expected a valid index, not ${key}.`);
      const prev = this.items[idx];
      if (identity2.isScalar(prev) && Scalar2.isScalarValue(value))
        prev.value = value;
      else
        this.items[idx] = value;
    }
    toJSON(_, ctx) {
      const seq2 = [];
      if (ctx == null ? void 0 : ctx.onCreate)
        ctx.onCreate(seq2);
      let i = 0;
      for (const item of this.items)
        seq2.push(toJS2.toJS(item, String(i++), ctx));
      return seq2;
    }
    toString(ctx, onComment, onChompKeep) {
      if (!ctx)
        return JSON.stringify(this);
      return stringifyCollection2.stringifyCollection(this, ctx, {
        blockItemPrefix: "- ",
        flowChars: { start: "[", end: "]" },
        itemIndent: (ctx.indent || "") + "  ",
        onChompKeep,
        onComment
      });
    }
    static from(schema2, obj, ctx) {
      const { replacer } = ctx;
      const seq2 = new this(schema2);
      if (obj && Symbol.iterator in Object(obj)) {
        let i = 0;
        for (let it of obj) {
          if (typeof replacer === "function") {
            const key = obj instanceof Set ? it : String(i++);
            it = replacer.call(obj, key, it);
          }
          seq2.items.push(createNode2.createNode(it, void 0, ctx));
        }
      }
      return seq2;
    }
  };
  function asItemIndex(key) {
    let idx = identity2.isScalar(key) ? key.value : key;
    if (idx && typeof idx === "string")
      idx = Number(idx);
    return typeof idx === "number" && Number.isInteger(idx) && idx >= 0 ? idx : null;
  }
  YAMLSeq.YAMLSeq = YAMLSeq$1;
  return YAMLSeq;
}
var hasRequiredSeq;
function requireSeq() {
  if (hasRequiredSeq) return seq;
  hasRequiredSeq = 1;
  var identity2 = requireIdentity();
  var YAMLSeq2 = requireYAMLSeq();
  const seq$1 = {
    collection: "seq",
    default: true,
    nodeClass: YAMLSeq2.YAMLSeq,
    tag: "tag:yaml.org,2002:seq",
    resolve(seq2, onError) {
      if (!identity2.isSeq(seq2))
        onError("Expected a sequence for this tag");
      return seq2;
    },
    createNode: (schema2, obj, ctx) => YAMLSeq2.YAMLSeq.from(schema2, obj, ctx)
  };
  seq.seq = seq$1;
  return seq;
}
var string = {};
var hasRequiredString;
function requireString() {
  if (hasRequiredString) return string;
  hasRequiredString = 1;
  var stringifyString2 = requireStringifyString();
  const string$1 = {
    identify: (value) => typeof value === "string",
    default: true,
    tag: "tag:yaml.org,2002:str",
    resolve: (str2) => str2,
    stringify(item, ctx, onComment, onChompKeep) {
      ctx = Object.assign({ actualString: true }, ctx);
      return stringifyString2.stringifyString(item, ctx, onComment, onChompKeep);
    }
  };
  string.string = string$1;
  return string;
}
var tags = {};
var _null = {};
var hasRequired_null;
function require_null() {
  if (hasRequired_null) return _null;
  hasRequired_null = 1;
  var Scalar2 = requireScalar();
  const nullTag = {
    identify: (value) => value == null,
    createNode: () => new Scalar2.Scalar(null),
    default: true,
    tag: "tag:yaml.org,2002:null",
    test: /^(?:~|[Nn]ull|NULL)?$/,
    resolve: () => new Scalar2.Scalar(null),
    stringify: ({ source }, ctx) => typeof source === "string" && nullTag.test.test(source) ? source : ctx.options.nullStr
  };
  _null.nullTag = nullTag;
  return _null;
}
var bool$1 = {};
var hasRequiredBool$1;
function requireBool$1() {
  if (hasRequiredBool$1) return bool$1;
  hasRequiredBool$1 = 1;
  var Scalar2 = requireScalar();
  const boolTag = {
    identify: (value) => typeof value === "boolean",
    default: true,
    tag: "tag:yaml.org,2002:bool",
    test: /^(?:[Tt]rue|TRUE|[Ff]alse|FALSE)$/,
    resolve: (str2) => new Scalar2.Scalar(str2[0] === "t" || str2[0] === "T"),
    stringify({ source, value }, ctx) {
      if (source && boolTag.test.test(source)) {
        const sv = source[0] === "t" || source[0] === "T";
        if (value === sv)
          return source;
      }
      return value ? ctx.options.trueStr : ctx.options.falseStr;
    }
  };
  bool$1.boolTag = boolTag;
  return bool$1;
}
var float$1 = {};
var stringifyNumber = {};
var hasRequiredStringifyNumber;
function requireStringifyNumber() {
  if (hasRequiredStringifyNumber) return stringifyNumber;
  hasRequiredStringifyNumber = 1;
  function stringifyNumber$1({ format: format2, minFractionDigits, tag, value }) {
    if (typeof value === "bigint")
      return String(value);
    const num2 = typeof value === "number" ? value : Number(value);
    if (!isFinite(num2))
      return isNaN(num2) ? ".nan" : num2 < 0 ? "-.inf" : ".inf";
    let n = Object.is(value, -0) ? "-0" : JSON.stringify(value);
    if (!format2 && minFractionDigits && (!tag || tag === "tag:yaml.org,2002:float") && /^-?\d/.test(n) && !n.includes("e")) {
      let i = n.indexOf(".");
      if (i < 0) {
        i = n.length;
        n += ".";
      }
      let d = minFractionDigits - (n.length - i - 1);
      while (d-- > 0)
        n += "0";
    }
    return n;
  }
  stringifyNumber.stringifyNumber = stringifyNumber$1;
  return stringifyNumber;
}
var hasRequiredFloat$1;
function requireFloat$1() {
  if (hasRequiredFloat$1) return float$1;
  hasRequiredFloat$1 = 1;
  var Scalar2 = requireScalar();
  var stringifyNumber2 = requireStringifyNumber();
  const floatNaN = {
    identify: (value) => typeof value === "number",
    default: true,
    tag: "tag:yaml.org,2002:float",
    test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
    resolve: (str2) => str2.slice(-3).toLowerCase() === "nan" ? NaN : str2[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
    stringify: stringifyNumber2.stringifyNumber
  };
  const floatExp = {
    identify: (value) => typeof value === "number",
    default: true,
    tag: "tag:yaml.org,2002:float",
    format: "EXP",
    test: /^[-+]?(?:\.[0-9]+|[0-9]+(?:\.[0-9]*)?)[eE][-+]?[0-9]+$/,
    resolve: (str2) => parseFloat(str2),
    stringify(node) {
      const num2 = Number(node.value);
      return isFinite(num2) ? num2.toExponential() : stringifyNumber2.stringifyNumber(node);
    }
  };
  const float2 = {
    identify: (value) => typeof value === "number",
    default: true,
    tag: "tag:yaml.org,2002:float",
    test: /^[-+]?(?:\.[0-9]+|[0-9]+\.[0-9]*)$/,
    resolve(str2) {
      const node = new Scalar2.Scalar(parseFloat(str2));
      const dot = str2.indexOf(".");
      if (dot !== -1 && str2[str2.length - 1] === "0")
        node.minFractionDigits = str2.length - dot - 1;
      return node;
    },
    stringify: stringifyNumber2.stringifyNumber
  };
  float$1.float = float2;
  float$1.floatExp = floatExp;
  float$1.floatNaN = floatNaN;
  return float$1;
}
var int$1 = {};
var hasRequiredInt$1;
function requireInt$1() {
  if (hasRequiredInt$1) return int$1;
  hasRequiredInt$1 = 1;
  var stringifyNumber2 = requireStringifyNumber();
  const intIdentify = (value) => typeof value === "bigint" || Number.isInteger(value);
  const intResolve = (str2, offset, radix, { intAsBigInt }) => intAsBigInt ? BigInt(str2) : parseInt(str2.substring(offset), radix);
  function intStringify(node, radix, prefix) {
    const { value } = node;
    if (intIdentify(value) && value >= 0)
      return prefix + value.toString(radix);
    return stringifyNumber2.stringifyNumber(node);
  }
  const intOct = {
    identify: (value) => intIdentify(value) && value >= 0,
    default: true,
    tag: "tag:yaml.org,2002:int",
    format: "OCT",
    test: /^0o[0-7]+$/,
    resolve: (str2, _onError, opt) => intResolve(str2, 2, 8, opt),
    stringify: (node) => intStringify(node, 8, "0o")
  };
  const int2 = {
    identify: intIdentify,
    default: true,
    tag: "tag:yaml.org,2002:int",
    test: /^[-+]?[0-9]+$/,
    resolve: (str2, _onError, opt) => intResolve(str2, 0, 10, opt),
    stringify: stringifyNumber2.stringifyNumber
  };
  const intHex = {
    identify: (value) => intIdentify(value) && value >= 0,
    default: true,
    tag: "tag:yaml.org,2002:int",
    format: "HEX",
    test: /^0x[0-9a-fA-F]+$/,
    resolve: (str2, _onError, opt) => intResolve(str2, 2, 16, opt),
    stringify: (node) => intStringify(node, 16, "0x")
  };
  int$1.int = int2;
  int$1.intHex = intHex;
  int$1.intOct = intOct;
  return int$1;
}
var schema$2 = {};
var hasRequiredSchema$3;
function requireSchema$3() {
  if (hasRequiredSchema$3) return schema$2;
  hasRequiredSchema$3 = 1;
  var map2 = requireMap();
  var _null2 = require_null();
  var seq2 = requireSeq();
  var string2 = requireString();
  var bool2 = requireBool$1();
  var float2 = requireFloat$1();
  var int2 = requireInt$1();
  const schema2 = [
    map2.map,
    seq2.seq,
    string2.string,
    _null2.nullTag,
    bool2.boolTag,
    int2.intOct,
    int2.int,
    int2.intHex,
    float2.floatNaN,
    float2.floatExp,
    float2.float
  ];
  schema$2.schema = schema2;
  return schema$2;
}
var schema$1 = {};
var hasRequiredSchema$2;
function requireSchema$2() {
  if (hasRequiredSchema$2) return schema$1;
  hasRequiredSchema$2 = 1;
  var Scalar2 = requireScalar();
  var map2 = requireMap();
  var seq2 = requireSeq();
  function intIdentify(value) {
    return typeof value === "bigint" || Number.isInteger(value);
  }
  const stringifyJSON = ({ value }) => JSON.stringify(value);
  const jsonScalars = [
    {
      identify: (value) => typeof value === "string",
      default: true,
      tag: "tag:yaml.org,2002:str",
      resolve: (str2) => str2,
      stringify: stringifyJSON
    },
    {
      identify: (value) => value == null,
      createNode: () => new Scalar2.Scalar(null),
      default: true,
      tag: "tag:yaml.org,2002:null",
      test: /^null$/,
      resolve: () => null,
      stringify: stringifyJSON
    },
    {
      identify: (value) => typeof value === "boolean",
      default: true,
      tag: "tag:yaml.org,2002:bool",
      test: /^true$|^false$/,
      resolve: (str2) => str2 === "true",
      stringify: stringifyJSON
    },
    {
      identify: intIdentify,
      default: true,
      tag: "tag:yaml.org,2002:int",
      test: /^-?(?:0|[1-9][0-9]*)$/,
      resolve: (str2, _onError, { intAsBigInt }) => intAsBigInt ? BigInt(str2) : parseInt(str2, 10),
      stringify: ({ value }) => intIdentify(value) ? value.toString() : JSON.stringify(value)
    },
    {
      identify: (value) => typeof value === "number",
      default: true,
      tag: "tag:yaml.org,2002:float",
      test: /^-?(?:0|[1-9][0-9]*)(?:\.[0-9]*)?(?:[eE][-+]?[0-9]+)?$/,
      resolve: (str2) => parseFloat(str2),
      stringify: stringifyJSON
    }
  ];
  const jsonError = {
    default: true,
    tag: "",
    test: /^/,
    resolve(str2, onError) {
      onError(`Unresolved plain scalar ${JSON.stringify(str2)}`);
      return str2;
    }
  };
  const schema2 = [map2.map, seq2.seq].concat(jsonScalars, jsonError);
  schema$1.schema = schema2;
  return schema$1;
}
var binary = {};
var hasRequiredBinary;
function requireBinary() {
  if (hasRequiredBinary) return binary;
  hasRequiredBinary = 1;
  var node_buffer = require$$0$2;
  var Scalar2 = requireScalar();
  var stringifyString2 = requireStringifyString();
  const binary$1 = {
    identify: (value) => value instanceof Uint8Array,
    // Buffer inherits from Uint8Array
    default: false,
    tag: "tag:yaml.org,2002:binary",
    /**
     * Returns a Buffer in node and an Uint8Array in browsers
     *
     * To use the resulting buffer as an image, you'll want to do something like:
     *
     *   const blob = new Blob([buffer], { type: 'image/jpeg' })
     *   document.querySelector('#photo').src = URL.createObjectURL(blob)
     */
    resolve(src, onError) {
      if (typeof node_buffer.Buffer === "function") {
        return node_buffer.Buffer.from(src, "base64");
      } else if (typeof atob === "function") {
        const str2 = atob(src.replace(/[\n\r]/g, ""));
        const buffer = new Uint8Array(str2.length);
        for (let i = 0; i < str2.length; ++i)
          buffer[i] = str2.charCodeAt(i);
        return buffer;
      } else {
        onError("This environment does not support reading binary tags; either Buffer or atob is required");
        return src;
      }
    },
    stringify({ comment, type: type2, value }, ctx, onComment, onChompKeep) {
      if (!value)
        return "";
      const buf = value;
      let str2;
      if (typeof node_buffer.Buffer === "function") {
        str2 = buf instanceof node_buffer.Buffer ? buf.toString("base64") : node_buffer.Buffer.from(buf.buffer).toString("base64");
      } else if (typeof btoa === "function") {
        let s = "";
        for (let i = 0; i < buf.length; ++i)
          s += String.fromCharCode(buf[i]);
        str2 = btoa(s);
      } else {
        throw new Error("This environment does not support writing binary tags; either Buffer or btoa is required");
      }
      type2 ?? (type2 = Scalar2.Scalar.BLOCK_LITERAL);
      if (type2 !== Scalar2.Scalar.QUOTE_DOUBLE) {
        const lineWidth = Math.max(ctx.options.lineWidth - ctx.indent.length, ctx.options.minContentWidth);
        const n = Math.ceil(str2.length / lineWidth);
        const lines = new Array(n);
        for (let i = 0, o = 0; i < n; ++i, o += lineWidth) {
          lines[i] = str2.substr(o, lineWidth);
        }
        str2 = lines.join(type2 === Scalar2.Scalar.BLOCK_LITERAL ? "\n" : " ");
      }
      return stringifyString2.stringifyString({ comment, type: type2, value: str2 }, ctx, onComment, onChompKeep);
    }
  };
  binary.binary = binary$1;
  return binary;
}
var omap = {};
var pairs = {};
var hasRequiredPairs;
function requirePairs() {
  if (hasRequiredPairs) return pairs;
  hasRequiredPairs = 1;
  var identity2 = requireIdentity();
  var Pair2 = requirePair();
  var Scalar2 = requireScalar();
  var YAMLSeq2 = requireYAMLSeq();
  function resolvePairs(seq2, onError) {
    if (identity2.isSeq(seq2)) {
      for (let i = 0; i < seq2.items.length; ++i) {
        let item = seq2.items[i];
        if (identity2.isPair(item))
          continue;
        else if (identity2.isMap(item)) {
          if (item.items.length > 1)
            onError("Each pair must have its own sequence indicator");
          const pair2 = item.items[0] || new Pair2.Pair(new Scalar2.Scalar(null));
          if (item.commentBefore)
            pair2.key.commentBefore = pair2.key.commentBefore ? `${item.commentBefore}
${pair2.key.commentBefore}` : item.commentBefore;
          if (item.comment) {
            const cn = pair2.value ?? pair2.key;
            cn.comment = cn.comment ? `${item.comment}
${cn.comment}` : item.comment;
          }
          item = pair2;
        }
        seq2.items[i] = identity2.isPair(item) ? item : new Pair2.Pair(item);
      }
    } else
      onError("Expected a sequence for this tag");
    return seq2;
  }
  function createPairs(schema2, iterable, ctx) {
    const { replacer } = ctx;
    const pairs2 = new YAMLSeq2.YAMLSeq(schema2);
    pairs2.tag = "tag:yaml.org,2002:pairs";
    let i = 0;
    if (iterable && Symbol.iterator in Object(iterable))
      for (let it of iterable) {
        if (typeof replacer === "function")
          it = replacer.call(iterable, String(i++), it);
        let key, value;
        if (Array.isArray(it)) {
          if (it.length === 2) {
            key = it[0];
            value = it[1];
          } else
            throw new TypeError(`Expected [key, value] tuple: ${it}`);
        } else if (it && it instanceof Object) {
          const keys = Object.keys(it);
          if (keys.length === 1) {
            key = keys[0];
            value = it[key];
          } else {
            throw new TypeError(`Expected tuple with one key, not ${keys.length} keys`);
          }
        } else {
          key = it;
        }
        pairs2.items.push(Pair2.createPair(key, value, ctx));
      }
    return pairs2;
  }
  const pairs$1 = {
    collection: "seq",
    default: false,
    tag: "tag:yaml.org,2002:pairs",
    resolve: resolvePairs,
    createNode: createPairs
  };
  pairs.createPairs = createPairs;
  pairs.pairs = pairs$1;
  pairs.resolvePairs = resolvePairs;
  return pairs;
}
var hasRequiredOmap;
function requireOmap() {
  if (hasRequiredOmap) return omap;
  hasRequiredOmap = 1;
  var identity2 = requireIdentity();
  var toJS2 = requireToJS();
  var YAMLMap2 = requireYAMLMap();
  var YAMLSeq2 = requireYAMLSeq();
  var pairs2 = requirePairs();
  class YAMLOMap extends YAMLSeq2.YAMLSeq {
    constructor() {
      super();
      this.add = YAMLMap2.YAMLMap.prototype.add.bind(this);
      this.delete = YAMLMap2.YAMLMap.prototype.delete.bind(this);
      this.get = YAMLMap2.YAMLMap.prototype.get.bind(this);
      this.has = YAMLMap2.YAMLMap.prototype.has.bind(this);
      this.set = YAMLMap2.YAMLMap.prototype.set.bind(this);
      this.tag = YAMLOMap.tag;
    }
    /**
     * If `ctx` is given, the return type is actually `Map<unknown, unknown>`,
     * but TypeScript won't allow widening the signature of a child method.
     */
    toJSON(_, ctx) {
      if (!ctx)
        return super.toJSON(_);
      const map2 = /* @__PURE__ */ new Map();
      if (ctx == null ? void 0 : ctx.onCreate)
        ctx.onCreate(map2);
      for (const pair2 of this.items) {
        let key, value;
        if (identity2.isPair(pair2)) {
          key = toJS2.toJS(pair2.key, "", ctx);
          value = toJS2.toJS(pair2.value, key, ctx);
        } else {
          key = toJS2.toJS(pair2, "", ctx);
        }
        if (map2.has(key))
          throw new Error("Ordered maps must not include duplicate keys");
        map2.set(key, value);
      }
      return map2;
    }
    static from(schema2, iterable, ctx) {
      const pairs$1 = pairs2.createPairs(schema2, iterable, ctx);
      const omap2 = new this();
      omap2.items = pairs$1.items;
      return omap2;
    }
  }
  YAMLOMap.tag = "tag:yaml.org,2002:omap";
  const omap$1 = {
    collection: "seq",
    identify: (value) => value instanceof Map,
    nodeClass: YAMLOMap,
    default: false,
    tag: "tag:yaml.org,2002:omap",
    resolve(seq2, onError) {
      const pairs$1 = pairs2.resolvePairs(seq2, onError);
      const seenKeys = [];
      for (const { key } of pairs$1.items) {
        if (identity2.isScalar(key)) {
          if (seenKeys.includes(key.value)) {
            onError(`Ordered maps must not include duplicate keys: ${key.value}`);
          } else {
            seenKeys.push(key.value);
          }
        }
      }
      return Object.assign(new YAMLOMap(), pairs$1);
    },
    createNode: (schema2, iterable, ctx) => YAMLOMap.from(schema2, iterable, ctx)
  };
  omap.YAMLOMap = YAMLOMap;
  omap.omap = omap$1;
  return omap;
}
var schema = {};
var bool = {};
var hasRequiredBool;
function requireBool() {
  if (hasRequiredBool) return bool;
  hasRequiredBool = 1;
  var Scalar2 = requireScalar();
  function boolStringify({ value, source }, ctx) {
    const boolObj = value ? trueTag : falseTag;
    if (source && boolObj.test.test(source))
      return source;
    return value ? ctx.options.trueStr : ctx.options.falseStr;
  }
  const trueTag = {
    identify: (value) => value === true,
    default: true,
    tag: "tag:yaml.org,2002:bool",
    test: /^(?:Y|y|[Yy]es|YES|[Tt]rue|TRUE|[Oo]n|ON)$/,
    resolve: () => new Scalar2.Scalar(true),
    stringify: boolStringify
  };
  const falseTag = {
    identify: (value) => value === false,
    default: true,
    tag: "tag:yaml.org,2002:bool",
    test: /^(?:N|n|[Nn]o|NO|[Ff]alse|FALSE|[Oo]ff|OFF)$/,
    resolve: () => new Scalar2.Scalar(false),
    stringify: boolStringify
  };
  bool.falseTag = falseTag;
  bool.trueTag = trueTag;
  return bool;
}
var float = {};
var hasRequiredFloat;
function requireFloat() {
  if (hasRequiredFloat) return float;
  hasRequiredFloat = 1;
  var Scalar2 = requireScalar();
  var stringifyNumber2 = requireStringifyNumber();
  const floatNaN = {
    identify: (value) => typeof value === "number",
    default: true,
    tag: "tag:yaml.org,2002:float",
    test: /^(?:[-+]?\.(?:inf|Inf|INF)|\.nan|\.NaN|\.NAN)$/,
    resolve: (str2) => str2.slice(-3).toLowerCase() === "nan" ? NaN : str2[0] === "-" ? Number.NEGATIVE_INFINITY : Number.POSITIVE_INFINITY,
    stringify: stringifyNumber2.stringifyNumber
  };
  const floatExp = {
    identify: (value) => typeof value === "number",
    default: true,
    tag: "tag:yaml.org,2002:float",
    format: "EXP",
    test: /^[-+]?(?:[0-9][0-9_]*)?(?:\.[0-9_]*)?[eE][-+]?[0-9]+$/,
    resolve: (str2) => parseFloat(str2.replace(/_/g, "")),
    stringify(node) {
      const num2 = Number(node.value);
      return isFinite(num2) ? num2.toExponential() : stringifyNumber2.stringifyNumber(node);
    }
  };
  const float$12 = {
    identify: (value) => typeof value === "number",
    default: true,
    tag: "tag:yaml.org,2002:float",
    test: /^[-+]?(?:[0-9][0-9_]*)?\.[0-9_]*$/,
    resolve(str2) {
      const node = new Scalar2.Scalar(parseFloat(str2.replace(/_/g, "")));
      const dot = str2.indexOf(".");
      if (dot !== -1) {
        const f = str2.substring(dot + 1).replace(/_/g, "");
        if (f[f.length - 1] === "0")
          node.minFractionDigits = f.length;
      }
      return node;
    },
    stringify: stringifyNumber2.stringifyNumber
  };
  float.float = float$12;
  float.floatExp = floatExp;
  float.floatNaN = floatNaN;
  return float;
}
var int = {};
var hasRequiredInt;
function requireInt() {
  if (hasRequiredInt) return int;
  hasRequiredInt = 1;
  var stringifyNumber2 = requireStringifyNumber();
  const intIdentify = (value) => typeof value === "bigint" || Number.isInteger(value);
  function intResolve(str2, offset, radix, { intAsBigInt }) {
    const sign = str2[0];
    if (sign === "-" || sign === "+")
      offset += 1;
    str2 = str2.substring(offset).replace(/_/g, "");
    if (intAsBigInt) {
      switch (radix) {
        case 2:
          str2 = `0b${str2}`;
          break;
        case 8:
          str2 = `0o${str2}`;
          break;
        case 16:
          str2 = `0x${str2}`;
          break;
      }
      const n2 = BigInt(str2);
      return sign === "-" ? BigInt(-1) * n2 : n2;
    }
    const n = parseInt(str2, radix);
    return sign === "-" ? -1 * n : n;
  }
  function intStringify(node, radix, prefix) {
    const { value } = node;
    if (intIdentify(value)) {
      const str2 = value.toString(radix);
      return value < 0 ? "-" + prefix + str2.substr(1) : prefix + str2;
    }
    return stringifyNumber2.stringifyNumber(node);
  }
  const intBin = {
    identify: intIdentify,
    default: true,
    tag: "tag:yaml.org,2002:int",
    format: "BIN",
    test: /^[-+]?0b[0-1_]+$/,
    resolve: (str2, _onError, opt) => intResolve(str2, 2, 2, opt),
    stringify: (node) => intStringify(node, 2, "0b")
  };
  const intOct = {
    identify: intIdentify,
    default: true,
    tag: "tag:yaml.org,2002:int",
    format: "OCT",
    test: /^[-+]?0[0-7_]+$/,
    resolve: (str2, _onError, opt) => intResolve(str2, 1, 8, opt),
    stringify: (node) => intStringify(node, 8, "0")
  };
  const int$12 = {
    identify: intIdentify,
    default: true,
    tag: "tag:yaml.org,2002:int",
    test: /^[-+]?[0-9][0-9_]*$/,
    resolve: (str2, _onError, opt) => intResolve(str2, 0, 10, opt),
    stringify: stringifyNumber2.stringifyNumber
  };
  const intHex = {
    identify: intIdentify,
    default: true,
    tag: "tag:yaml.org,2002:int",
    format: "HEX",
    test: /^[-+]?0x[0-9a-fA-F_]+$/,
    resolve: (str2, _onError, opt) => intResolve(str2, 2, 16, opt),
    stringify: (node) => intStringify(node, 16, "0x")
  };
  int.int = int$12;
  int.intBin = intBin;
  int.intHex = intHex;
  int.intOct = intOct;
  return int;
}
var set$1 = {};
var hasRequiredSet;
function requireSet() {
  if (hasRequiredSet) return set$1;
  hasRequiredSet = 1;
  var identity2 = requireIdentity();
  var Pair2 = requirePair();
  var YAMLMap2 = requireYAMLMap();
  class YAMLSet extends YAMLMap2.YAMLMap {
    constructor(schema2) {
      super(schema2);
      this.tag = YAMLSet.tag;
    }
    add(key) {
      let pair2;
      if (identity2.isPair(key))
        pair2 = key;
      else if (key && typeof key === "object" && "key" in key && "value" in key && key.value === null)
        pair2 = new Pair2.Pair(key.key, null);
      else
        pair2 = new Pair2.Pair(key, null);
      const prev = YAMLMap2.findPair(this.items, pair2.key);
      if (!prev)
        this.items.push(pair2);
    }
    /**
     * If `keepPair` is `true`, returns the Pair matching `key`.
     * Otherwise, returns the value of that Pair's key.
     */
    get(key, keepPair) {
      const pair2 = YAMLMap2.findPair(this.items, key);
      return !keepPair && identity2.isPair(pair2) ? identity2.isScalar(pair2.key) ? pair2.key.value : pair2.key : pair2;
    }
    set(key, value) {
      if (typeof value !== "boolean")
        throw new Error(`Expected boolean value for set(key, value) in a YAML set, not ${typeof value}`);
      const prev = YAMLMap2.findPair(this.items, key);
      if (prev && !value) {
        this.items.splice(this.items.indexOf(prev), 1);
      } else if (!prev && value) {
        this.items.push(new Pair2.Pair(key));
      }
    }
    toJSON(_, ctx) {
      return super.toJSON(_, ctx, Set);
    }
    toString(ctx, onComment, onChompKeep) {
      if (!ctx)
        return JSON.stringify(this);
      if (this.hasAllNullValues(true))
        return super.toString(Object.assign({}, ctx, { allNullValues: true }), onComment, onChompKeep);
      else
        throw new Error("Set items must all have null values");
    }
    static from(schema2, iterable, ctx) {
      const { replacer } = ctx;
      const set3 = new this(schema2);
      if (iterable && Symbol.iterator in Object(iterable))
        for (let value of iterable) {
          if (typeof replacer === "function")
            value = replacer.call(iterable, value, value);
          set3.items.push(Pair2.createPair(value, null, ctx));
        }
      return set3;
    }
  }
  YAMLSet.tag = "tag:yaml.org,2002:set";
  const set2 = {
    collection: "map",
    identify: (value) => value instanceof Set,
    nodeClass: YAMLSet,
    default: false,
    tag: "tag:yaml.org,2002:set",
    createNode: (schema2, iterable, ctx) => YAMLSet.from(schema2, iterable, ctx),
    resolve(map2, onError) {
      if (identity2.isMap(map2)) {
        if (map2.hasAllNullValues(true))
          return Object.assign(new YAMLSet(), map2);
        else
          onError("Set items must all have null values");
      } else
        onError("Expected a mapping for this tag");
      return map2;
    }
  };
  set$1.YAMLSet = YAMLSet;
  set$1.set = set2;
  return set$1;
}
var timestamp = {};
var hasRequiredTimestamp;
function requireTimestamp() {
  if (hasRequiredTimestamp) return timestamp;
  hasRequiredTimestamp = 1;
  var stringifyNumber2 = requireStringifyNumber();
  function parseSexagesimal(str2, asBigInt) {
    const sign = str2[0];
    const parts = sign === "-" || sign === "+" ? str2.substring(1) : str2;
    const num2 = (n) => asBigInt ? BigInt(n) : Number(n);
    const res = parts.replace(/_/g, "").split(":").reduce((res2, p) => res2 * num2(60) + num2(p), num2(0));
    return sign === "-" ? num2(-1) * res : res;
  }
  function stringifySexagesimal(node) {
    let { value } = node;
    let num2 = (n) => n;
    if (typeof value === "bigint")
      num2 = (n) => BigInt(n);
    else if (isNaN(value) || !isFinite(value))
      return stringifyNumber2.stringifyNumber(node);
    let sign = "";
    if (value < 0) {
      sign = "-";
      value *= num2(-1);
    }
    const _60 = num2(60);
    const parts = [value % _60];
    if (value < 60) {
      parts.unshift(0);
    } else {
      value = (value - parts[0]) / _60;
      parts.unshift(value % _60);
      if (value >= 60) {
        value = (value - parts[0]) / _60;
        parts.unshift(value);
      }
    }
    return sign + parts.map((n) => String(n).padStart(2, "0")).join(":").replace(/000000\d*$/, "");
  }
  const intTime = {
    identify: (value) => typeof value === "bigint" || Number.isInteger(value),
    default: true,
    tag: "tag:yaml.org,2002:int",
    format: "TIME",
    test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+$/,
    resolve: (str2, _onError, { intAsBigInt }) => parseSexagesimal(str2, intAsBigInt),
    stringify: stringifySexagesimal
  };
  const floatTime = {
    identify: (value) => typeof value === "number",
    default: true,
    tag: "tag:yaml.org,2002:float",
    format: "TIME",
    test: /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+\.[0-9_]*$/,
    resolve: (str2) => parseSexagesimal(str2, false),
    stringify: stringifySexagesimal
  };
  const timestamp$1 = {
    identify: (value) => value instanceof Date,
    default: true,
    tag: "tag:yaml.org,2002:timestamp",
    // If the time zone is omitted, the timestamp is assumed to be specified in UTC. The time part
    // may be omitted altogether, resulting in a date format. In such a case, the time part is
    // assumed to be 00:00:00Z (start of day, UTC).
    test: RegExp("^([0-9]{4})-([0-9]{1,2})-([0-9]{1,2})(?:(?:t|T|[ \\t]+)([0-9]{1,2}):([0-9]{1,2}):([0-9]{1,2}(\\.[0-9]+)?)(?:[ \\t]*(Z|[-+][012]?[0-9](?::[0-9]{2})?))?)?$"),
    resolve(str2) {
      const match = str2.match(timestamp$1.test);
      if (!match)
        throw new Error("!!timestamp expects a date, starting with yyyy-mm-dd");
      const [, year, month, day, hour, minute, second] = match.map(Number);
      const millisec = match[7] ? Number((match[7] + "00").substr(1, 3)) : 0;
      let date = Date.UTC(year, month - 1, day, hour || 0, minute || 0, second || 0, millisec);
      const tz = match[8];
      if (tz && tz !== "Z") {
        let d = parseSexagesimal(tz, false);
        if (Math.abs(d) < 30)
          d *= 60;
        date -= 6e4 * d;
      }
      return new Date(date);
    },
    stringify: ({ value }) => (value == null ? void 0 : value.toISOString().replace(/(T00:00:00)?\.000Z$/, "")) ?? ""
  };
  timestamp.floatTime = floatTime;
  timestamp.intTime = intTime;
  timestamp.timestamp = timestamp$1;
  return timestamp;
}
var hasRequiredSchema$1;
function requireSchema$1() {
  if (hasRequiredSchema$1) return schema;
  hasRequiredSchema$1 = 1;
  var map2 = requireMap();
  var _null2 = require_null();
  var seq2 = requireSeq();
  var string2 = requireString();
  var binary2 = requireBinary();
  var bool2 = requireBool();
  var float2 = requireFloat();
  var int2 = requireInt();
  var merge2 = requireMerge();
  var omap2 = requireOmap();
  var pairs2 = requirePairs();
  var set2 = requireSet();
  var timestamp2 = requireTimestamp();
  const schema$12 = [
    map2.map,
    seq2.seq,
    string2.string,
    _null2.nullTag,
    bool2.trueTag,
    bool2.falseTag,
    int2.intBin,
    int2.intOct,
    int2.int,
    int2.intHex,
    float2.floatNaN,
    float2.floatExp,
    float2.float,
    binary2.binary,
    merge2.merge,
    omap2.omap,
    pairs2.pairs,
    set2.set,
    timestamp2.intTime,
    timestamp2.floatTime,
    timestamp2.timestamp
  ];
  schema.schema = schema$12;
  return schema;
}
var hasRequiredTags;
function requireTags() {
  if (hasRequiredTags) return tags;
  hasRequiredTags = 1;
  var map2 = requireMap();
  var _null2 = require_null();
  var seq2 = requireSeq();
  var string2 = requireString();
  var bool2 = requireBool$1();
  var float2 = requireFloat$1();
  var int2 = requireInt$1();
  var schema2 = requireSchema$3();
  var schema$12 = requireSchema$2();
  var binary2 = requireBinary();
  var merge2 = requireMerge();
  var omap2 = requireOmap();
  var pairs2 = requirePairs();
  var schema$22 = requireSchema$1();
  var set2 = requireSet();
  var timestamp2 = requireTimestamp();
  const schemas = /* @__PURE__ */ new Map([
    ["core", schema2.schema],
    ["failsafe", [map2.map, seq2.seq, string2.string]],
    ["json", schema$12.schema],
    ["yaml11", schema$22.schema],
    ["yaml-1.1", schema$22.schema]
  ]);
  const tagsByName = {
    binary: binary2.binary,
    bool: bool2.boolTag,
    float: float2.float,
    floatExp: float2.floatExp,
    floatNaN: float2.floatNaN,
    floatTime: timestamp2.floatTime,
    int: int2.int,
    intHex: int2.intHex,
    intOct: int2.intOct,
    intTime: timestamp2.intTime,
    map: map2.map,
    merge: merge2.merge,
    null: _null2.nullTag,
    omap: omap2.omap,
    pairs: pairs2.pairs,
    seq: seq2.seq,
    set: set2.set,
    timestamp: timestamp2.timestamp
  };
  const coreKnownTags = {
    "tag:yaml.org,2002:binary": binary2.binary,
    "tag:yaml.org,2002:merge": merge2.merge,
    "tag:yaml.org,2002:omap": omap2.omap,
    "tag:yaml.org,2002:pairs": pairs2.pairs,
    "tag:yaml.org,2002:set": set2.set,
    "tag:yaml.org,2002:timestamp": timestamp2.timestamp
  };
  function getTags(customTags, schemaName, addMergeTag) {
    const schemaTags = schemas.get(schemaName);
    if (schemaTags && !customTags) {
      return addMergeTag && !schemaTags.includes(merge2.merge) ? schemaTags.concat(merge2.merge) : schemaTags.slice();
    }
    let tags2 = schemaTags;
    if (!tags2) {
      if (Array.isArray(customTags))
        tags2 = [];
      else {
        const keys = Array.from(schemas.keys()).filter((key) => key !== "yaml11").map((key) => JSON.stringify(key)).join(", ");
        throw new Error(`Unknown schema "${schemaName}"; use one of ${keys} or define customTags array`);
      }
    }
    if (Array.isArray(customTags)) {
      for (const tag of customTags)
        tags2 = tags2.concat(tag);
    } else if (typeof customTags === "function") {
      tags2 = customTags(tags2.slice());
    }
    if (addMergeTag)
      tags2 = tags2.concat(merge2.merge);
    return tags2.reduce((tags3, tag) => {
      const tagObj = typeof tag === "string" ? tagsByName[tag] : tag;
      if (!tagObj) {
        const tagName = JSON.stringify(tag);
        const keys = Object.keys(tagsByName).map((key) => JSON.stringify(key)).join(", ");
        throw new Error(`Unknown custom tag ${tagName}; use one of ${keys}`);
      }
      if (!tags3.includes(tagObj))
        tags3.push(tagObj);
      return tags3;
    }, []);
  }
  tags.coreKnownTags = coreKnownTags;
  tags.getTags = getTags;
  return tags;
}
var hasRequiredSchema;
function requireSchema() {
  if (hasRequiredSchema) return Schema;
  hasRequiredSchema = 1;
  var identity2 = requireIdentity();
  var map2 = requireMap();
  var seq2 = requireSeq();
  var string2 = requireString();
  var tags2 = requireTags();
  const sortMapEntriesByKey = (a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0;
  let Schema$1 = class Schema2 {
    constructor({ compat, customTags, merge: merge2, resolveKnownTags, schema: schema2, sortMapEntries, toStringDefaults }) {
      this.compat = Array.isArray(compat) ? tags2.getTags(compat, "compat") : compat ? tags2.getTags(null, compat) : null;
      this.name = typeof schema2 === "string" && schema2 || "core";
      this.knownTags = resolveKnownTags ? tags2.coreKnownTags : {};
      this.tags = tags2.getTags(customTags, this.name, merge2);
      this.toStringOptions = toStringDefaults ?? null;
      Object.defineProperty(this, identity2.MAP, { value: map2.map });
      Object.defineProperty(this, identity2.SCALAR, { value: string2.string });
      Object.defineProperty(this, identity2.SEQ, { value: seq2.seq });
      this.sortMapEntries = typeof sortMapEntries === "function" ? sortMapEntries : sortMapEntries === true ? sortMapEntriesByKey : null;
    }
    clone() {
      const copy = Object.create(Schema2.prototype, Object.getOwnPropertyDescriptors(this));
      copy.tags = this.tags.slice();
      return copy;
    }
  };
  Schema.Schema = Schema$1;
  return Schema;
}
var stringifyDocument = {};
var hasRequiredStringifyDocument;
function requireStringifyDocument() {
  if (hasRequiredStringifyDocument) return stringifyDocument;
  hasRequiredStringifyDocument = 1;
  var identity2 = requireIdentity();
  var stringify2 = requireStringify();
  var stringifyComment2 = requireStringifyComment();
  function stringifyDocument$1(doc, options) {
    var _a2;
    const lines = [];
    let hasDirectives = options.directives === true;
    if (options.directives !== false && doc.directives) {
      const dir = doc.directives.toString(doc);
      if (dir) {
        lines.push(dir);
        hasDirectives = true;
      } else if (doc.directives.docStart)
        hasDirectives = true;
    }
    if (hasDirectives)
      lines.push("---");
    const ctx = stringify2.createStringifyContext(doc, options);
    const { commentString } = ctx.options;
    if (doc.commentBefore) {
      if (lines.length !== 1)
        lines.unshift("");
      const cs = commentString(doc.commentBefore);
      lines.unshift(stringifyComment2.indentComment(cs, ""));
    }
    let chompKeep = false;
    let contentComment = null;
    if (doc.contents) {
      if (identity2.isNode(doc.contents)) {
        if (doc.contents.spaceBefore && hasDirectives)
          lines.push("");
        if (doc.contents.commentBefore) {
          const cs = commentString(doc.contents.commentBefore);
          lines.push(stringifyComment2.indentComment(cs, ""));
        }
        ctx.forceBlockIndent = !!doc.comment;
        contentComment = doc.contents.comment;
      }
      const onChompKeep = contentComment ? void 0 : () => chompKeep = true;
      let body = stringify2.stringify(doc.contents, ctx, () => contentComment = null, onChompKeep);
      if (contentComment)
        body += stringifyComment2.lineComment(body, "", commentString(contentComment));
      if ((body[0] === "|" || body[0] === ">") && lines[lines.length - 1] === "---") {
        lines[lines.length - 1] = `--- ${body}`;
      } else
        lines.push(body);
    } else {
      lines.push(stringify2.stringify(doc.contents, ctx));
    }
    if ((_a2 = doc.directives) == null ? void 0 : _a2.docEnd) {
      if (doc.comment) {
        const cs = commentString(doc.comment);
        if (cs.includes("\n")) {
          lines.push("...");
          lines.push(stringifyComment2.indentComment(cs, ""));
        } else {
          lines.push(`... ${cs}`);
        }
      } else {
        lines.push("...");
      }
    } else {
      let dc = doc.comment;
      if (dc && chompKeep)
        dc = dc.replace(/^\n+/, "");
      if (dc) {
        if ((!chompKeep || contentComment) && lines[lines.length - 1] !== "")
          lines.push("");
        lines.push(stringifyComment2.indentComment(commentString(dc), ""));
      }
    }
    return lines.join("\n") + "\n";
  }
  stringifyDocument.stringifyDocument = stringifyDocument$1;
  return stringifyDocument;
}
var hasRequiredDocument;
function requireDocument() {
  if (hasRequiredDocument) return Document;
  hasRequiredDocument = 1;
  var Alias2 = requireAlias();
  var Collection2 = requireCollection();
  var identity2 = requireIdentity();
  var Pair2 = requirePair();
  var toJS2 = requireToJS();
  var Schema2 = requireSchema();
  var stringifyDocument2 = requireStringifyDocument();
  var anchors2 = requireAnchors();
  var applyReviver2 = requireApplyReviver();
  var createNode2 = requireCreateNode();
  var directives2 = requireDirectives();
  let Document$1 = class Document2 {
    constructor(value, replacer, options) {
      this.commentBefore = null;
      this.comment = null;
      this.errors = [];
      this.warnings = [];
      Object.defineProperty(this, identity2.NODE_TYPE, { value: identity2.DOC });
      let _replacer = null;
      if (typeof replacer === "function" || Array.isArray(replacer)) {
        _replacer = replacer;
      } else if (options === void 0 && replacer) {
        options = replacer;
        replacer = void 0;
      }
      const opt = Object.assign({
        intAsBigInt: false,
        keepSourceTokens: false,
        logLevel: "warn",
        prettyErrors: true,
        strict: true,
        stringKeys: false,
        uniqueKeys: true,
        version: "1.2"
      }, options);
      this.options = opt;
      let { version: version2 } = opt;
      if (options == null ? void 0 : options._directives) {
        this.directives = options._directives.atDocument();
        if (this.directives.yaml.explicit)
          version2 = this.directives.yaml.version;
      } else
        this.directives = new directives2.Directives({ version: version2 });
      this.setSchema(version2, options);
      this.contents = value === void 0 ? null : this.createNode(value, _replacer, options);
    }
    /**
     * Create a deep copy of this Document and its contents.
     *
     * Custom Node values that inherit from `Object` still refer to their original instances.
     */
    clone() {
      const copy = Object.create(Document2.prototype, {
        [identity2.NODE_TYPE]: { value: identity2.DOC }
      });
      copy.commentBefore = this.commentBefore;
      copy.comment = this.comment;
      copy.errors = this.errors.slice();
      copy.warnings = this.warnings.slice();
      copy.options = Object.assign({}, this.options);
      if (this.directives)
        copy.directives = this.directives.clone();
      copy.schema = this.schema.clone();
      copy.contents = identity2.isNode(this.contents) ? this.contents.clone(copy.schema) : this.contents;
      if (this.range)
        copy.range = this.range.slice();
      return copy;
    }
    /** Adds a value to the document. */
    add(value) {
      if (assertCollection(this.contents))
        this.contents.add(value);
    }
    /** Adds a value to the document. */
    addIn(path2, value) {
      if (assertCollection(this.contents))
        this.contents.addIn(path2, value);
    }
    /**
     * Create a new `Alias` node, ensuring that the target `node` has the required anchor.
     *
     * If `node` already has an anchor, `name` is ignored.
     * Otherwise, the `node.anchor` value will be set to `name`,
     * or if an anchor with that name is already present in the document,
     * `name` will be used as a prefix for a new unique anchor.
     * If `name` is undefined, the generated anchor will use 'a' as a prefix.
     */
    createAlias(node, name2) {
      if (!node.anchor) {
        const prev = anchors2.anchorNames(this);
        node.anchor = // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
        !name2 || prev.has(name2) ? anchors2.findNewAnchor(name2 || "a", prev) : name2;
      }
      return new Alias2.Alias(node.anchor);
    }
    createNode(value, replacer, options) {
      let _replacer = void 0;
      if (typeof replacer === "function") {
        value = replacer.call({ "": value }, "", value);
        _replacer = replacer;
      } else if (Array.isArray(replacer)) {
        const keyToStr = (v) => typeof v === "number" || v instanceof String || v instanceof Number;
        const asStr = replacer.filter(keyToStr).map(String);
        if (asStr.length > 0)
          replacer = replacer.concat(asStr);
        _replacer = replacer;
      } else if (options === void 0 && replacer) {
        options = replacer;
        replacer = void 0;
      }
      const { aliasDuplicateObjects, anchorPrefix, flow, keepUndefined, onTagObj, tag } = options ?? {};
      const { onAnchor, setAnchors, sourceObjects } = anchors2.createNodeAnchors(
        this,
        // eslint-disable-next-line @typescript-eslint/prefer-nullish-coalescing
        anchorPrefix || "a"
      );
      const ctx = {
        aliasDuplicateObjects: aliasDuplicateObjects ?? true,
        keepUndefined: keepUndefined ?? false,
        onAnchor,
        onTagObj,
        replacer: _replacer,
        schema: this.schema,
        sourceObjects
      };
      const node = createNode2.createNode(value, tag, ctx);
      if (flow && identity2.isCollection(node))
        node.flow = true;
      setAnchors();
      return node;
    }
    /**
     * Convert a key and a value into a `Pair` using the current schema,
     * recursively wrapping all values as `Scalar` or `Collection` nodes.
     */
    createPair(key, value, options = {}) {
      const k = this.createNode(key, null, options);
      const v = this.createNode(value, null, options);
      return new Pair2.Pair(k, v);
    }
    /**
     * Removes a value from the document.
     * @returns `true` if the item was found and removed.
     */
    delete(key) {
      return assertCollection(this.contents) ? this.contents.delete(key) : false;
    }
    /**
     * Removes a value from the document.
     * @returns `true` if the item was found and removed.
     */
    deleteIn(path2) {
      if (Collection2.isEmptyPath(path2)) {
        if (this.contents == null)
          return false;
        this.contents = null;
        return true;
      }
      return assertCollection(this.contents) ? this.contents.deleteIn(path2) : false;
    }
    /**
     * Returns item at `key`, or `undefined` if not found. By default unwraps
     * scalar values from their surrounding node; to disable set `keepScalar` to
     * `true` (collections are always returned intact).
     */
    get(key, keepScalar) {
      return identity2.isCollection(this.contents) ? this.contents.get(key, keepScalar) : void 0;
    }
    /**
     * Returns item at `path`, or `undefined` if not found. By default unwraps
     * scalar values from their surrounding node; to disable set `keepScalar` to
     * `true` (collections are always returned intact).
     */
    getIn(path2, keepScalar) {
      if (Collection2.isEmptyPath(path2))
        return !keepScalar && identity2.isScalar(this.contents) ? this.contents.value : this.contents;
      return identity2.isCollection(this.contents) ? this.contents.getIn(path2, keepScalar) : void 0;
    }
    /**
     * Checks if the document includes a value with the key `key`.
     */
    has(key) {
      return identity2.isCollection(this.contents) ? this.contents.has(key) : false;
    }
    /**
     * Checks if the document includes a value at `path`.
     */
    hasIn(path2) {
      if (Collection2.isEmptyPath(path2))
        return this.contents !== void 0;
      return identity2.isCollection(this.contents) ? this.contents.hasIn(path2) : false;
    }
    /**
     * Sets a value in this document. For `!!set`, `value` needs to be a
     * boolean to add/remove the item from the set.
     */
    set(key, value) {
      if (this.contents == null) {
        this.contents = Collection2.collectionFromPath(this.schema, [key], value);
      } else if (assertCollection(this.contents)) {
        this.contents.set(key, value);
      }
    }
    /**
     * Sets a value in this document. For `!!set`, `value` needs to be a
     * boolean to add/remove the item from the set.
     */
    setIn(path2, value) {
      if (Collection2.isEmptyPath(path2)) {
        this.contents = value;
      } else if (this.contents == null) {
        this.contents = Collection2.collectionFromPath(this.schema, Array.from(path2), value);
      } else if (assertCollection(this.contents)) {
        this.contents.setIn(path2, value);
      }
    }
    /**
     * Change the YAML version and schema used by the document.
     * A `null` version disables support for directives, explicit tags, anchors, and aliases.
     * It also requires the `schema` option to be given as a `Schema` instance value.
     *
     * Overrides all previously set schema options.
     */
    setSchema(version2, options = {}) {
      if (typeof version2 === "number")
        version2 = String(version2);
      let opt;
      switch (version2) {
        case "1.1":
          if (this.directives)
            this.directives.yaml.version = "1.1";
          else
            this.directives = new directives2.Directives({ version: "1.1" });
          opt = { resolveKnownTags: false, schema: "yaml-1.1" };
          break;
        case "1.2":
        case "next":
          if (this.directives)
            this.directives.yaml.version = version2;
          else
            this.directives = new directives2.Directives({ version: version2 });
          opt = { resolveKnownTags: true, schema: "core" };
          break;
        case null:
          if (this.directives)
            delete this.directives;
          opt = null;
          break;
        default: {
          const sv = JSON.stringify(version2);
          throw new Error(`Expected '1.1', '1.2' or null as first argument, but found: ${sv}`);
        }
      }
      if (options.schema instanceof Object)
        this.schema = options.schema;
      else if (opt)
        this.schema = new Schema2.Schema(Object.assign(opt, options));
      else
        throw new Error(`With a null YAML version, the { schema: Schema } option is required`);
    }
    // json & jsonArg are only used from toJSON()
    toJS({ json, jsonArg, mapAsMap, maxAliasCount, onAnchor, reviver } = {}) {
      const ctx = {
        anchors: /* @__PURE__ */ new Map(),
        doc: this,
        keep: !json,
        mapAsMap: mapAsMap === true,
        mapKeyWarned: false,
        maxAliasCount: typeof maxAliasCount === "number" ? maxAliasCount : 100
      };
      const res = toJS2.toJS(this.contents, jsonArg ?? "", ctx);
      if (typeof onAnchor === "function")
        for (const { count, res: res2 } of ctx.anchors.values())
          onAnchor(res2, count);
      return typeof reviver === "function" ? applyReviver2.applyReviver(reviver, { "": res }, "", res) : res;
    }
    /**
     * A JSON representation of the document `contents`.
     *
     * @param jsonArg Used by `JSON.stringify` to indicate the array index or
     *   property name.
     */
    toJSON(jsonArg, onAnchor) {
      return this.toJS({ json: true, jsonArg, mapAsMap: false, onAnchor });
    }
    /** A YAML representation of the document. */
    toString(options = {}) {
      if (this.errors.length > 0)
        throw new Error("Document with errors cannot be stringified");
      if ("indent" in options && (!Number.isInteger(options.indent) || Number(options.indent) <= 0)) {
        const s = JSON.stringify(options.indent);
        throw new Error(`"indent" option must be a positive integer, not ${s}`);
      }
      return stringifyDocument2.stringifyDocument(this, options);
    }
  };
  function assertCollection(contents) {
    if (identity2.isCollection(contents))
      return true;
    throw new Error("Expected a YAML collection as document contents");
  }
  Document.Document = Document$1;
  return Document;
}
var errors$1 = {};
var hasRequiredErrors;
function requireErrors() {
  if (hasRequiredErrors) return errors$1;
  hasRequiredErrors = 1;
  class YAMLError extends Error {
    constructor(name2, pos, code2, message) {
      super();
      this.name = name2;
      this.code = code2;
      this.message = message;
      this.pos = pos;
    }
  }
  class YAMLParseError extends YAMLError {
    constructor(pos, code2, message) {
      super("YAMLParseError", pos, code2, message);
    }
  }
  class YAMLWarning extends YAMLError {
    constructor(pos, code2, message) {
      super("YAMLWarning", pos, code2, message);
    }
  }
  const prettifyError = (src, lc2) => (error) => {
    if (error.pos[0] === -1)
      return;
    error.linePos = error.pos.map((pos) => lc2.linePos(pos));
    const { line, col } = error.linePos[0];
    error.message += ` at line ${line}, column ${col}`;
    let ci = col - 1;
    let lineStr = src.substring(lc2.lineStarts[line - 1], lc2.lineStarts[line]).replace(/[\n\r]+$/, "");
    if (ci >= 60 && lineStr.length > 80) {
      const trimStart = Math.min(ci - 39, lineStr.length - 79);
      lineStr = "…" + lineStr.substring(trimStart);
      ci -= trimStart - 1;
    }
    if (lineStr.length > 80)
      lineStr = lineStr.substring(0, 79) + "…";
    if (line > 1 && /^ *$/.test(lineStr.substring(0, ci))) {
      let prev = src.substring(lc2.lineStarts[line - 2], lc2.lineStarts[line - 1]);
      if (prev.length > 80)
        prev = prev.substring(0, 79) + "…\n";
      lineStr = prev + lineStr;
    }
    if (/[^ ]/.test(lineStr)) {
      let count = 1;
      const end = error.linePos[1];
      if ((end == null ? void 0 : end.line) === line && end.col > col) {
        count = Math.max(1, Math.min(end.col - col, 80 - ci));
      }
      const pointer = " ".repeat(ci) + "^".repeat(count);
      error.message += `:

${lineStr}
${pointer}
`;
    }
  };
  errors$1.YAMLError = YAMLError;
  errors$1.YAMLParseError = YAMLParseError;
  errors$1.YAMLWarning = YAMLWarning;
  errors$1.prettifyError = prettifyError;
  return errors$1;
}
var composeDoc = {};
var composeNode = {};
var composeCollection = {};
var resolveBlockMap = {};
var resolveProps = {};
var hasRequiredResolveProps;
function requireResolveProps() {
  if (hasRequiredResolveProps) return resolveProps;
  hasRequiredResolveProps = 1;
  function resolveProps$1(tokens, { flow, indicator, next: next2, offset, onError, parentIndent, startOnNewline }) {
    let spaceBefore = false;
    let atNewline = startOnNewline;
    let hasSpace = startOnNewline;
    let comment = "";
    let commentSep = "";
    let hasNewline = false;
    let reqSpace = false;
    let tab = null;
    let anchor = null;
    let tag = null;
    let newlineAfterProp = null;
    let comma = null;
    let found = null;
    let start = null;
    for (const token of tokens) {
      if (reqSpace) {
        if (token.type !== "space" && token.type !== "newline" && token.type !== "comma")
          onError(token.offset, "MISSING_CHAR", "Tags and anchors must be separated from the next token by white space");
        reqSpace = false;
      }
      if (tab) {
        if (atNewline && token.type !== "comment" && token.type !== "newline") {
          onError(tab, "TAB_AS_INDENT", "Tabs are not allowed as indentation");
        }
        tab = null;
      }
      switch (token.type) {
        case "space":
          if (!flow && (indicator !== "doc-start" || (next2 == null ? void 0 : next2.type) !== "flow-collection") && token.source.includes("	")) {
            tab = token;
          }
          hasSpace = true;
          break;
        case "comment": {
          if (!hasSpace)
            onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
          const cb = token.source.substring(1) || " ";
          if (!comment)
            comment = cb;
          else
            comment += commentSep + cb;
          commentSep = "";
          atNewline = false;
          break;
        }
        case "newline":
          if (atNewline) {
            if (comment)
              comment += token.source;
            else if (!found || indicator !== "seq-item-ind")
              spaceBefore = true;
          } else
            commentSep += token.source;
          atNewline = true;
          hasNewline = true;
          if (anchor || tag)
            newlineAfterProp = token;
          hasSpace = true;
          break;
        case "anchor":
          if (anchor)
            onError(token, "MULTIPLE_ANCHORS", "A node can have at most one anchor");
          if (token.source.endsWith(":"))
            onError(token.offset + token.source.length - 1, "BAD_ALIAS", "Anchor ending in : is ambiguous", true);
          anchor = token;
          start ?? (start = token.offset);
          atNewline = false;
          hasSpace = false;
          reqSpace = true;
          break;
        case "tag": {
          if (tag)
            onError(token, "MULTIPLE_TAGS", "A node can have at most one tag");
          tag = token;
          start ?? (start = token.offset);
          atNewline = false;
          hasSpace = false;
          reqSpace = true;
          break;
        }
        case indicator:
          if (anchor || tag)
            onError(token, "BAD_PROP_ORDER", `Anchors and tags must be after the ${token.source} indicator`);
          if (found)
            onError(token, "UNEXPECTED_TOKEN", `Unexpected ${token.source} in ${flow ?? "collection"}`);
          found = token;
          atNewline = indicator === "seq-item-ind" || indicator === "explicit-key-ind";
          hasSpace = false;
          break;
        case "comma":
          if (flow) {
            if (comma)
              onError(token, "UNEXPECTED_TOKEN", `Unexpected , in ${flow}`);
            comma = token;
            atNewline = false;
            hasSpace = false;
            break;
          }
        // else fallthrough
        default:
          onError(token, "UNEXPECTED_TOKEN", `Unexpected ${token.type} token`);
          atNewline = false;
          hasSpace = false;
      }
    }
    const last = tokens[tokens.length - 1];
    const end = last ? last.offset + last.source.length : offset;
    if (reqSpace && next2 && next2.type !== "space" && next2.type !== "newline" && next2.type !== "comma" && (next2.type !== "scalar" || next2.source !== "")) {
      onError(next2.offset, "MISSING_CHAR", "Tags and anchors must be separated from the next token by white space");
    }
    if (tab && (atNewline && tab.indent <= parentIndent || (next2 == null ? void 0 : next2.type) === "block-map" || (next2 == null ? void 0 : next2.type) === "block-seq"))
      onError(tab, "TAB_AS_INDENT", "Tabs are not allowed as indentation");
    return {
      comma,
      found,
      spaceBefore,
      comment,
      hasNewline,
      anchor,
      tag,
      newlineAfterProp,
      end,
      start: start ?? end
    };
  }
  resolveProps.resolveProps = resolveProps$1;
  return resolveProps;
}
var utilContainsNewline = {};
var hasRequiredUtilContainsNewline;
function requireUtilContainsNewline() {
  if (hasRequiredUtilContainsNewline) return utilContainsNewline;
  hasRequiredUtilContainsNewline = 1;
  function containsNewline(key) {
    if (!key)
      return null;
    switch (key.type) {
      case "alias":
      case "scalar":
      case "double-quoted-scalar":
      case "single-quoted-scalar":
        if (key.source.includes("\n"))
          return true;
        if (key.end) {
          for (const st of key.end)
            if (st.type === "newline")
              return true;
        }
        return false;
      case "flow-collection":
        for (const it of key.items) {
          for (const st of it.start)
            if (st.type === "newline")
              return true;
          if (it.sep) {
            for (const st of it.sep)
              if (st.type === "newline")
                return true;
          }
          if (containsNewline(it.key) || containsNewline(it.value))
            return true;
        }
        return false;
      default:
        return true;
    }
  }
  utilContainsNewline.containsNewline = containsNewline;
  return utilContainsNewline;
}
var utilFlowIndentCheck = {};
var hasRequiredUtilFlowIndentCheck;
function requireUtilFlowIndentCheck() {
  if (hasRequiredUtilFlowIndentCheck) return utilFlowIndentCheck;
  hasRequiredUtilFlowIndentCheck = 1;
  var utilContainsNewline2 = requireUtilContainsNewline();
  function flowIndentCheck(indent, fc, onError) {
    if ((fc == null ? void 0 : fc.type) === "flow-collection") {
      const end = fc.end[0];
      if (end.indent === indent && (end.source === "]" || end.source === "}") && utilContainsNewline2.containsNewline(fc)) {
        const msg = "Flow end indicator should be more indented than parent";
        onError(end, "BAD_INDENT", msg, true);
      }
    }
  }
  utilFlowIndentCheck.flowIndentCheck = flowIndentCheck;
  return utilFlowIndentCheck;
}
var utilMapIncludes = {};
var hasRequiredUtilMapIncludes;
function requireUtilMapIncludes() {
  if (hasRequiredUtilMapIncludes) return utilMapIncludes;
  hasRequiredUtilMapIncludes = 1;
  var identity2 = requireIdentity();
  function mapIncludes(ctx, items2, search) {
    const { uniqueKeys } = ctx.options;
    if (uniqueKeys === false)
      return false;
    const isEqual = typeof uniqueKeys === "function" ? uniqueKeys : (a, b) => a === b || identity2.isScalar(a) && identity2.isScalar(b) && a.value === b.value;
    return items2.some((pair2) => isEqual(pair2.key, search));
  }
  utilMapIncludes.mapIncludes = mapIncludes;
  return utilMapIncludes;
}
var hasRequiredResolveBlockMap;
function requireResolveBlockMap() {
  if (hasRequiredResolveBlockMap) return resolveBlockMap;
  hasRequiredResolveBlockMap = 1;
  var Pair2 = requirePair();
  var YAMLMap2 = requireYAMLMap();
  var resolveProps2 = requireResolveProps();
  var utilContainsNewline2 = requireUtilContainsNewline();
  var utilFlowIndentCheck2 = requireUtilFlowIndentCheck();
  var utilMapIncludes2 = requireUtilMapIncludes();
  const startColMsg = "All mapping items must start at the same column";
  function resolveBlockMap$1({ composeNode: composeNode2, composeEmptyNode }, ctx, bm, onError, tag) {
    var _a2;
    const NodeClass = (tag == null ? void 0 : tag.nodeClass) ?? YAMLMap2.YAMLMap;
    const map2 = new NodeClass(ctx.schema);
    if (ctx.atRoot)
      ctx.atRoot = false;
    let offset = bm.offset;
    let commentEnd = null;
    for (const collItem of bm.items) {
      const { start, key, sep, value } = collItem;
      const keyProps = resolveProps2.resolveProps(start, {
        indicator: "explicit-key-ind",
        next: key ?? (sep == null ? void 0 : sep[0]),
        offset,
        onError,
        parentIndent: bm.indent,
        startOnNewline: true
      });
      const implicitKey = !keyProps.found;
      if (implicitKey) {
        if (key) {
          if (key.type === "block-seq")
            onError(offset, "BLOCK_AS_IMPLICIT_KEY", "A block sequence may not be used as an implicit map key");
          else if ("indent" in key && key.indent !== bm.indent)
            onError(offset, "BAD_INDENT", startColMsg);
        }
        if (!keyProps.anchor && !keyProps.tag && !sep) {
          commentEnd = keyProps.end;
          if (keyProps.comment) {
            if (map2.comment)
              map2.comment += "\n" + keyProps.comment;
            else
              map2.comment = keyProps.comment;
          }
          continue;
        }
        if (keyProps.newlineAfterProp || utilContainsNewline2.containsNewline(key)) {
          onError(key ?? start[start.length - 1], "MULTILINE_IMPLICIT_KEY", "Implicit keys need to be on a single line");
        }
      } else if (((_a2 = keyProps.found) == null ? void 0 : _a2.indent) !== bm.indent) {
        onError(offset, "BAD_INDENT", startColMsg);
      }
      ctx.atKey = true;
      const keyStart = keyProps.end;
      const keyNode = key ? composeNode2(ctx, key, keyProps, onError) : composeEmptyNode(ctx, keyStart, start, null, keyProps, onError);
      if (ctx.schema.compat)
        utilFlowIndentCheck2.flowIndentCheck(bm.indent, key, onError);
      ctx.atKey = false;
      if (utilMapIncludes2.mapIncludes(ctx, map2.items, keyNode))
        onError(keyStart, "DUPLICATE_KEY", "Map keys must be unique");
      const valueProps = resolveProps2.resolveProps(sep ?? [], {
        indicator: "map-value-ind",
        next: value,
        offset: keyNode.range[2],
        onError,
        parentIndent: bm.indent,
        startOnNewline: !key || key.type === "block-scalar"
      });
      offset = valueProps.end;
      if (valueProps.found) {
        if (implicitKey) {
          if ((value == null ? void 0 : value.type) === "block-map" && !valueProps.hasNewline)
            onError(offset, "BLOCK_AS_IMPLICIT_KEY", "Nested mappings are not allowed in compact mappings");
          if (ctx.options.strict && keyProps.start < valueProps.found.offset - 1024)
            onError(keyNode.range, "KEY_OVER_1024_CHARS", "The : indicator must be at most 1024 chars after the start of an implicit block mapping key");
        }
        const valueNode = value ? composeNode2(ctx, value, valueProps, onError) : composeEmptyNode(ctx, offset, sep, null, valueProps, onError);
        if (ctx.schema.compat)
          utilFlowIndentCheck2.flowIndentCheck(bm.indent, value, onError);
        offset = valueNode.range[2];
        const pair2 = new Pair2.Pair(keyNode, valueNode);
        if (ctx.options.keepSourceTokens)
          pair2.srcToken = collItem;
        map2.items.push(pair2);
      } else {
        if (implicitKey)
          onError(keyNode.range, "MISSING_CHAR", "Implicit map keys need to be followed by map values");
        if (valueProps.comment) {
          if (keyNode.comment)
            keyNode.comment += "\n" + valueProps.comment;
          else
            keyNode.comment = valueProps.comment;
        }
        const pair2 = new Pair2.Pair(keyNode);
        if (ctx.options.keepSourceTokens)
          pair2.srcToken = collItem;
        map2.items.push(pair2);
      }
    }
    if (commentEnd && commentEnd < offset)
      onError(commentEnd, "IMPOSSIBLE", "Map comment with trailing content");
    map2.range = [bm.offset, offset, commentEnd ?? offset];
    return map2;
  }
  resolveBlockMap.resolveBlockMap = resolveBlockMap$1;
  return resolveBlockMap;
}
var resolveBlockSeq = {};
var hasRequiredResolveBlockSeq;
function requireResolveBlockSeq() {
  if (hasRequiredResolveBlockSeq) return resolveBlockSeq;
  hasRequiredResolveBlockSeq = 1;
  var YAMLSeq2 = requireYAMLSeq();
  var resolveProps2 = requireResolveProps();
  var utilFlowIndentCheck2 = requireUtilFlowIndentCheck();
  function resolveBlockSeq$1({ composeNode: composeNode2, composeEmptyNode }, ctx, bs, onError, tag) {
    const NodeClass = (tag == null ? void 0 : tag.nodeClass) ?? YAMLSeq2.YAMLSeq;
    const seq2 = new NodeClass(ctx.schema);
    if (ctx.atRoot)
      ctx.atRoot = false;
    if (ctx.atKey)
      ctx.atKey = false;
    let offset = bs.offset;
    let commentEnd = null;
    for (const { start, value } of bs.items) {
      const props = resolveProps2.resolveProps(start, {
        indicator: "seq-item-ind",
        next: value,
        offset,
        onError,
        parentIndent: bs.indent,
        startOnNewline: true
      });
      if (!props.found) {
        if (props.anchor || props.tag || value) {
          if ((value == null ? void 0 : value.type) === "block-seq")
            onError(props.end, "BAD_INDENT", "All sequence items must start at the same column");
          else
            onError(offset, "MISSING_CHAR", "Sequence item without - indicator");
        } else {
          commentEnd = props.end;
          if (props.comment)
            seq2.comment = props.comment;
          continue;
        }
      }
      const node = value ? composeNode2(ctx, value, props, onError) : composeEmptyNode(ctx, props.end, start, null, props, onError);
      if (ctx.schema.compat)
        utilFlowIndentCheck2.flowIndentCheck(bs.indent, value, onError);
      offset = node.range[2];
      seq2.items.push(node);
    }
    seq2.range = [bs.offset, offset, commentEnd ?? offset];
    return seq2;
  }
  resolveBlockSeq.resolveBlockSeq = resolveBlockSeq$1;
  return resolveBlockSeq;
}
var resolveFlowCollection = {};
var resolveEnd = {};
var hasRequiredResolveEnd;
function requireResolveEnd() {
  if (hasRequiredResolveEnd) return resolveEnd;
  hasRequiredResolveEnd = 1;
  function resolveEnd$1(end, offset, reqSpace, onError) {
    let comment = "";
    if (end) {
      let hasSpace = false;
      let sep = "";
      for (const token of end) {
        const { source, type: type2 } = token;
        switch (type2) {
          case "space":
            hasSpace = true;
            break;
          case "comment": {
            if (reqSpace && !hasSpace)
              onError(token, "MISSING_CHAR", "Comments must be separated from other tokens by white space characters");
            const cb = source.substring(1) || " ";
            if (!comment)
              comment = cb;
            else
              comment += sep + cb;
            sep = "";
            break;
          }
          case "newline":
            if (comment)
              sep += source;
            hasSpace = true;
            break;
          default:
            onError(token, "UNEXPECTED_TOKEN", `Unexpected ${type2} at node end`);
        }
        offset += source.length;
      }
    }
    return { comment, offset };
  }
  resolveEnd.resolveEnd = resolveEnd$1;
  return resolveEnd;
}
var hasRequiredResolveFlowCollection;
function requireResolveFlowCollection() {
  if (hasRequiredResolveFlowCollection) return resolveFlowCollection;
  hasRequiredResolveFlowCollection = 1;
  var identity2 = requireIdentity();
  var Pair2 = requirePair();
  var YAMLMap2 = requireYAMLMap();
  var YAMLSeq2 = requireYAMLSeq();
  var resolveEnd2 = requireResolveEnd();
  var resolveProps2 = requireResolveProps();
  var utilContainsNewline2 = requireUtilContainsNewline();
  var utilMapIncludes2 = requireUtilMapIncludes();
  const blockMsg = "Block collections are not allowed within flow collections";
  const isBlock = (token) => token && (token.type === "block-map" || token.type === "block-seq");
  function resolveFlowCollection$1({ composeNode: composeNode2, composeEmptyNode }, ctx, fc, onError, tag) {
    var _a2;
    const isMap2 = fc.start.source === "{";
    const fcName = isMap2 ? "flow map" : "flow sequence";
    const NodeClass = (tag == null ? void 0 : tag.nodeClass) ?? (isMap2 ? YAMLMap2.YAMLMap : YAMLSeq2.YAMLSeq);
    const coll = new NodeClass(ctx.schema);
    coll.flow = true;
    const atRoot = ctx.atRoot;
    if (atRoot)
      ctx.atRoot = false;
    if (ctx.atKey)
      ctx.atKey = false;
    let offset = fc.offset + fc.start.source.length;
    for (let i = 0; i < fc.items.length; ++i) {
      const collItem = fc.items[i];
      const { start, key, sep, value } = collItem;
      const props = resolveProps2.resolveProps(start, {
        flow: fcName,
        indicator: "explicit-key-ind",
        next: key ?? (sep == null ? void 0 : sep[0]),
        offset,
        onError,
        parentIndent: fc.indent,
        startOnNewline: false
      });
      if (!props.found) {
        if (!props.anchor && !props.tag && !sep && !value) {
          if (i === 0 && props.comma)
            onError(props.comma, "UNEXPECTED_TOKEN", `Unexpected , in ${fcName}`);
          else if (i < fc.items.length - 1)
            onError(props.start, "UNEXPECTED_TOKEN", `Unexpected empty item in ${fcName}`);
          if (props.comment) {
            if (coll.comment)
              coll.comment += "\n" + props.comment;
            else
              coll.comment = props.comment;
          }
          offset = props.end;
          continue;
        }
        if (!isMap2 && ctx.options.strict && utilContainsNewline2.containsNewline(key))
          onError(
            key,
            // checked by containsNewline()
            "MULTILINE_IMPLICIT_KEY",
            "Implicit keys of flow sequence pairs need to be on a single line"
          );
      }
      if (i === 0) {
        if (props.comma)
          onError(props.comma, "UNEXPECTED_TOKEN", `Unexpected , in ${fcName}`);
      } else {
        if (!props.comma)
          onError(props.start, "MISSING_CHAR", `Missing , between ${fcName} items`);
        if (props.comment) {
          let prevItemComment = "";
          loop: for (const st of start) {
            switch (st.type) {
              case "comma":
              case "space":
                break;
              case "comment":
                prevItemComment = st.source.substring(1);
                break loop;
              default:
                break loop;
            }
          }
          if (prevItemComment) {
            let prev = coll.items[coll.items.length - 1];
            if (identity2.isPair(prev))
              prev = prev.value ?? prev.key;
            if (prev.comment)
              prev.comment += "\n" + prevItemComment;
            else
              prev.comment = prevItemComment;
            props.comment = props.comment.substring(prevItemComment.length + 1);
          }
        }
      }
      if (!isMap2 && !sep && !props.found) {
        const valueNode = value ? composeNode2(ctx, value, props, onError) : composeEmptyNode(ctx, props.end, sep, null, props, onError);
        coll.items.push(valueNode);
        offset = valueNode.range[2];
        if (isBlock(value))
          onError(valueNode.range, "BLOCK_IN_FLOW", blockMsg);
      } else {
        ctx.atKey = true;
        const keyStart = props.end;
        const keyNode = key ? composeNode2(ctx, key, props, onError) : composeEmptyNode(ctx, keyStart, start, null, props, onError);
        if (isBlock(key))
          onError(keyNode.range, "BLOCK_IN_FLOW", blockMsg);
        ctx.atKey = false;
        const valueProps = resolveProps2.resolveProps(sep ?? [], {
          flow: fcName,
          indicator: "map-value-ind",
          next: value,
          offset: keyNode.range[2],
          onError,
          parentIndent: fc.indent,
          startOnNewline: false
        });
        if (valueProps.found) {
          if (!isMap2 && !props.found && ctx.options.strict) {
            if (sep)
              for (const st of sep) {
                if (st === valueProps.found)
                  break;
                if (st.type === "newline") {
                  onError(st, "MULTILINE_IMPLICIT_KEY", "Implicit keys of flow sequence pairs need to be on a single line");
                  break;
                }
              }
            if (props.start < valueProps.found.offset - 1024)
              onError(valueProps.found, "KEY_OVER_1024_CHARS", "The : indicator must be at most 1024 chars after the start of an implicit flow sequence key");
          }
        } else if (value) {
          if ("source" in value && ((_a2 = value.source) == null ? void 0 : _a2[0]) === ":")
            onError(value, "MISSING_CHAR", `Missing space after : in ${fcName}`);
          else
            onError(valueProps.start, "MISSING_CHAR", `Missing , or : between ${fcName} items`);
        }
        const valueNode = value ? composeNode2(ctx, value, valueProps, onError) : valueProps.found ? composeEmptyNode(ctx, valueProps.end, sep, null, valueProps, onError) : null;
        if (valueNode) {
          if (isBlock(value))
            onError(valueNode.range, "BLOCK_IN_FLOW", blockMsg);
        } else if (valueProps.comment) {
          if (keyNode.comment)
            keyNode.comment += "\n" + valueProps.comment;
          else
            keyNode.comment = valueProps.comment;
        }
        const pair2 = new Pair2.Pair(keyNode, valueNode);
        if (ctx.options.keepSourceTokens)
          pair2.srcToken = collItem;
        if (isMap2) {
          const map2 = coll;
          if (utilMapIncludes2.mapIncludes(ctx, map2.items, keyNode))
            onError(keyStart, "DUPLICATE_KEY", "Map keys must be unique");
          map2.items.push(pair2);
        } else {
          const map2 = new YAMLMap2.YAMLMap(ctx.schema);
          map2.flow = true;
          map2.items.push(pair2);
          const endRange = (valueNode ?? keyNode).range;
          map2.range = [keyNode.range[0], endRange[1], endRange[2]];
          coll.items.push(map2);
        }
        offset = valueNode ? valueNode.range[2] : valueProps.end;
      }
    }
    const expectedEnd = isMap2 ? "}" : "]";
    const [ce, ...ee] = fc.end;
    let cePos = offset;
    if ((ce == null ? void 0 : ce.source) === expectedEnd)
      cePos = ce.offset + ce.source.length;
    else {
      const name2 = fcName[0].toUpperCase() + fcName.substring(1);
      const msg = atRoot ? `${name2} must end with a ${expectedEnd}` : `${name2} in block collection must be sufficiently indented and end with a ${expectedEnd}`;
      onError(offset, atRoot ? "MISSING_CHAR" : "BAD_INDENT", msg);
      if (ce && ce.source.length !== 1)
        ee.unshift(ce);
    }
    if (ee.length > 0) {
      const end = resolveEnd2.resolveEnd(ee, cePos, ctx.options.strict, onError);
      if (end.comment) {
        if (coll.comment)
          coll.comment += "\n" + end.comment;
        else
          coll.comment = end.comment;
      }
      coll.range = [fc.offset, cePos, end.offset];
    } else {
      coll.range = [fc.offset, cePos, cePos];
    }
    return coll;
  }
  resolveFlowCollection.resolveFlowCollection = resolveFlowCollection$1;
  return resolveFlowCollection;
}
var hasRequiredComposeCollection;
function requireComposeCollection() {
  if (hasRequiredComposeCollection) return composeCollection;
  hasRequiredComposeCollection = 1;
  var identity2 = requireIdentity();
  var Scalar2 = requireScalar();
  var YAMLMap2 = requireYAMLMap();
  var YAMLSeq2 = requireYAMLSeq();
  var resolveBlockMap2 = requireResolveBlockMap();
  var resolveBlockSeq2 = requireResolveBlockSeq();
  var resolveFlowCollection2 = requireResolveFlowCollection();
  function resolveCollection(CN, ctx, token, onError, tagName, tag) {
    const coll = token.type === "block-map" ? resolveBlockMap2.resolveBlockMap(CN, ctx, token, onError, tag) : token.type === "block-seq" ? resolveBlockSeq2.resolveBlockSeq(CN, ctx, token, onError, tag) : resolveFlowCollection2.resolveFlowCollection(CN, ctx, token, onError, tag);
    const Coll = coll.constructor;
    if (tagName === "!" || tagName === Coll.tagName) {
      coll.tag = Coll.tagName;
      return coll;
    }
    if (tagName)
      coll.tag = tagName;
    return coll;
  }
  function composeCollection$1(CN, ctx, token, props, onError) {
    var _a2;
    const tagToken = props.tag;
    const tagName = !tagToken ? null : ctx.directives.tagName(tagToken.source, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg));
    if (token.type === "block-seq") {
      const { anchor, newlineAfterProp: nl } = props;
      const lastProp = anchor && tagToken ? anchor.offset > tagToken.offset ? anchor : tagToken : anchor ?? tagToken;
      if (lastProp && (!nl || nl.offset < lastProp.offset)) {
        const message = "Missing newline after block sequence props";
        onError(lastProp, "MISSING_CHAR", message);
      }
    }
    const expType = token.type === "block-map" ? "map" : token.type === "block-seq" ? "seq" : token.start.source === "{" ? "map" : "seq";
    if (!tagToken || !tagName || tagName === "!" || tagName === YAMLMap2.YAMLMap.tagName && expType === "map" || tagName === YAMLSeq2.YAMLSeq.tagName && expType === "seq") {
      return resolveCollection(CN, ctx, token, onError, tagName);
    }
    let tag = ctx.schema.tags.find((t) => t.tag === tagName && t.collection === expType);
    if (!tag) {
      const kt = ctx.schema.knownTags[tagName];
      if ((kt == null ? void 0 : kt.collection) === expType) {
        ctx.schema.tags.push(Object.assign({}, kt, { default: false }));
        tag = kt;
      } else {
        if (kt) {
          onError(tagToken, "BAD_COLLECTION_TYPE", `${kt.tag} used for ${expType} collection, but expects ${kt.collection ?? "scalar"}`, true);
        } else {
          onError(tagToken, "TAG_RESOLVE_FAILED", `Unresolved tag: ${tagName}`, true);
        }
        return resolveCollection(CN, ctx, token, onError, tagName);
      }
    }
    const coll = resolveCollection(CN, ctx, token, onError, tagName, tag);
    const res = ((_a2 = tag.resolve) == null ? void 0 : _a2.call(tag, coll, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg), ctx.options)) ?? coll;
    const node = identity2.isNode(res) ? res : new Scalar2.Scalar(res);
    node.range = coll.range;
    node.tag = tagName;
    if (tag == null ? void 0 : tag.format)
      node.format = tag.format;
    return node;
  }
  composeCollection.composeCollection = composeCollection$1;
  return composeCollection;
}
var composeScalar = {};
var resolveBlockScalar = {};
var hasRequiredResolveBlockScalar;
function requireResolveBlockScalar() {
  if (hasRequiredResolveBlockScalar) return resolveBlockScalar;
  hasRequiredResolveBlockScalar = 1;
  var Scalar2 = requireScalar();
  function resolveBlockScalar$1(ctx, scalar2, onError) {
    const start = scalar2.offset;
    const header = parseBlockScalarHeader(scalar2, ctx.options.strict, onError);
    if (!header)
      return { value: "", type: null, comment: "", range: [start, start, start] };
    const type2 = header.mode === ">" ? Scalar2.Scalar.BLOCK_FOLDED : Scalar2.Scalar.BLOCK_LITERAL;
    const lines = scalar2.source ? splitLines(scalar2.source) : [];
    let chompStart = lines.length;
    for (let i = lines.length - 1; i >= 0; --i) {
      const content = lines[i][1];
      if (content === "" || content === "\r")
        chompStart = i;
      else
        break;
    }
    if (chompStart === 0) {
      const value2 = header.chomp === "+" && lines.length > 0 ? "\n".repeat(Math.max(1, lines.length - 1)) : "";
      let end2 = start + header.length;
      if (scalar2.source)
        end2 += scalar2.source.length;
      return { value: value2, type: type2, comment: header.comment, range: [start, end2, end2] };
    }
    let trimIndent = scalar2.indent + header.indent;
    let offset = scalar2.offset + header.length;
    let contentStart = 0;
    for (let i = 0; i < chompStart; ++i) {
      const [indent, content] = lines[i];
      if (content === "" || content === "\r") {
        if (header.indent === 0 && indent.length > trimIndent)
          trimIndent = indent.length;
      } else {
        if (indent.length < trimIndent) {
          const message = "Block scalars with more-indented leading empty lines must use an explicit indentation indicator";
          onError(offset + indent.length, "MISSING_CHAR", message);
        }
        if (header.indent === 0)
          trimIndent = indent.length;
        contentStart = i;
        if (trimIndent === 0 && !ctx.atRoot) {
          const message = "Block scalar values in collections must be indented";
          onError(offset, "BAD_INDENT", message);
        }
        break;
      }
      offset += indent.length + content.length + 1;
    }
    for (let i = lines.length - 1; i >= chompStart; --i) {
      if (lines[i][0].length > trimIndent)
        chompStart = i + 1;
    }
    let value = "";
    let sep = "";
    let prevMoreIndented = false;
    for (let i = 0; i < contentStart; ++i)
      value += lines[i][0].slice(trimIndent) + "\n";
    for (let i = contentStart; i < chompStart; ++i) {
      let [indent, content] = lines[i];
      offset += indent.length + content.length + 1;
      const crlf = content[content.length - 1] === "\r";
      if (crlf)
        content = content.slice(0, -1);
      if (content && indent.length < trimIndent) {
        const src = header.indent ? "explicit indentation indicator" : "first line";
        const message = `Block scalar lines must not be less indented than their ${src}`;
        onError(offset - content.length - (crlf ? 2 : 1), "BAD_INDENT", message);
        indent = "";
      }
      if (type2 === Scalar2.Scalar.BLOCK_LITERAL) {
        value += sep + indent.slice(trimIndent) + content;
        sep = "\n";
      } else if (indent.length > trimIndent || content[0] === "	") {
        if (sep === " ")
          sep = "\n";
        else if (!prevMoreIndented && sep === "\n")
          sep = "\n\n";
        value += sep + indent.slice(trimIndent) + content;
        sep = "\n";
        prevMoreIndented = true;
      } else if (content === "") {
        if (sep === "\n")
          value += "\n";
        else
          sep = "\n";
      } else {
        value += sep + content;
        sep = " ";
        prevMoreIndented = false;
      }
    }
    switch (header.chomp) {
      case "-":
        break;
      case "+":
        for (let i = chompStart; i < lines.length; ++i)
          value += "\n" + lines[i][0].slice(trimIndent);
        if (value[value.length - 1] !== "\n")
          value += "\n";
        break;
      default:
        value += "\n";
    }
    const end = start + header.length + scalar2.source.length;
    return { value, type: type2, comment: header.comment, range: [start, end, end] };
  }
  function parseBlockScalarHeader({ offset, props }, strict, onError) {
    if (props[0].type !== "block-scalar-header") {
      onError(props[0], "IMPOSSIBLE", "Block scalar header not found");
      return null;
    }
    const { source } = props[0];
    const mode = source[0];
    let indent = 0;
    let chomp = "";
    let error = -1;
    for (let i = 1; i < source.length; ++i) {
      const ch = source[i];
      if (!chomp && (ch === "-" || ch === "+"))
        chomp = ch;
      else {
        const n = Number(ch);
        if (!indent && n)
          indent = n;
        else if (error === -1)
          error = offset + i;
      }
    }
    if (error !== -1)
      onError(error, "UNEXPECTED_TOKEN", `Block scalar header includes extra characters: ${source}`);
    let hasSpace = false;
    let comment = "";
    let length = source.length;
    for (let i = 1; i < props.length; ++i) {
      const token = props[i];
      switch (token.type) {
        case "space":
          hasSpace = true;
        // fallthrough
        case "newline":
          length += token.source.length;
          break;
        case "comment":
          if (strict && !hasSpace) {
            const message = "Comments must be separated from other tokens by white space characters";
            onError(token, "MISSING_CHAR", message);
          }
          length += token.source.length;
          comment = token.source.substring(1);
          break;
        case "error":
          onError(token, "UNEXPECTED_TOKEN", token.message);
          length += token.source.length;
          break;
        /* istanbul ignore next should not happen */
        default: {
          const message = `Unexpected token in block scalar header: ${token.type}`;
          onError(token, "UNEXPECTED_TOKEN", message);
          const ts = token.source;
          if (ts && typeof ts === "string")
            length += ts.length;
        }
      }
    }
    return { mode, indent, chomp, comment, length };
  }
  function splitLines(source) {
    const split = source.split(/\n( *)/);
    const first = split[0];
    const m = first.match(/^( *)/);
    const line0 = (m == null ? void 0 : m[1]) ? [m[1], first.slice(m[1].length)] : ["", first];
    const lines = [line0];
    for (let i = 1; i < split.length; i += 2)
      lines.push([split[i], split[i + 1]]);
    return lines;
  }
  resolveBlockScalar.resolveBlockScalar = resolveBlockScalar$1;
  return resolveBlockScalar;
}
var resolveFlowScalar = {};
var hasRequiredResolveFlowScalar;
function requireResolveFlowScalar() {
  if (hasRequiredResolveFlowScalar) return resolveFlowScalar;
  hasRequiredResolveFlowScalar = 1;
  var Scalar2 = requireScalar();
  var resolveEnd2 = requireResolveEnd();
  function resolveFlowScalar$1(scalar2, strict, onError) {
    const { offset, type: type2, source, end } = scalar2;
    let _type;
    let value;
    const _onError = (rel, code2, msg) => onError(offset + rel, code2, msg);
    switch (type2) {
      case "scalar":
        _type = Scalar2.Scalar.PLAIN;
        value = plainValue(source, _onError);
        break;
      case "single-quoted-scalar":
        _type = Scalar2.Scalar.QUOTE_SINGLE;
        value = singleQuotedValue(source, _onError);
        break;
      case "double-quoted-scalar":
        _type = Scalar2.Scalar.QUOTE_DOUBLE;
        value = doubleQuotedValue(source, _onError);
        break;
      /* istanbul ignore next should not happen */
      default:
        onError(scalar2, "UNEXPECTED_TOKEN", `Expected a flow scalar value, but found: ${type2}`);
        return {
          value: "",
          type: null,
          comment: "",
          range: [offset, offset + source.length, offset + source.length]
        };
    }
    const valueEnd = offset + source.length;
    const re = resolveEnd2.resolveEnd(end, valueEnd, strict, onError);
    return {
      value,
      type: _type,
      comment: re.comment,
      range: [offset, valueEnd, re.offset]
    };
  }
  function plainValue(source, onError) {
    let badChar = "";
    switch (source[0]) {
      /* istanbul ignore next should not happen */
      case "	":
        badChar = "a tab character";
        break;
      case ",":
        badChar = "flow indicator character ,";
        break;
      case "%":
        badChar = "directive indicator character %";
        break;
      case "|":
      case ">": {
        badChar = `block scalar indicator ${source[0]}`;
        break;
      }
      case "@":
      case "`": {
        badChar = `reserved character ${source[0]}`;
        break;
      }
    }
    if (badChar)
      onError(0, "BAD_SCALAR_START", `Plain value cannot start with ${badChar}`);
    return unfoldLines(source);
  }
  function singleQuotedValue(source, onError) {
    if (source[source.length - 1] !== "'" || source.length === 1)
      onError(source.length, "MISSING_CHAR", "Missing closing 'quote");
    return unfoldLines(source.slice(1, -1)).replace(/''/g, "'");
  }
  function unfoldLines(source) {
    const line = /(.*?)\r?\n/sy;
    let match = line.exec(source);
    if (!match)
      return source;
    let trimEnd, trimBoth;
    try {
      trimEnd = new RegExp("(?<![ 	])[ 	]+$");
      trimBoth = new RegExp("^[ 	]+|(?<![ 	])[ 	]+$", "g");
    } catch {
      trimEnd = /[ \t]+$/;
      trimBoth = /^[ \t]+|[ \t]+$/g;
    }
    let res = match[1].replace(trimEnd, "");
    let sep = " ";
    let pos = line.lastIndex;
    while (match = line.exec(source)) {
      const lm = match[1].replace(trimBoth, "");
      if (lm === "") {
        if (sep === "\n")
          res += sep;
        else
          sep = "\n";
      } else {
        res += sep + lm;
        sep = " ";
      }
      pos = line.lastIndex;
    }
    const last = /[ \t]*(.*)/sy;
    last.lastIndex = pos;
    match = last.exec(source);
    return res + sep + ((match == null ? void 0 : match[1]) ?? "");
  }
  function doubleQuotedValue(source, onError) {
    let res = "";
    for (let i = 1; i < source.length - 1; ++i) {
      const ch = source[i];
      if (ch === "\r" && source[i + 1] === "\n")
        continue;
      if (ch === "\n") {
        const { fold, offset } = foldNewline(source, i);
        res += fold;
        i = offset;
      } else if (ch === "\\") {
        let next2 = source[++i];
        const cc = escapeCodes[next2];
        if (cc)
          res += cc;
        else if (next2 === "\n") {
          next2 = source[i + 1];
          while (next2 === " " || next2 === "	")
            next2 = source[++i + 1];
        } else if (next2 === "\r" && source[i + 1] === "\n") {
          next2 = source[++i + 1];
          while (next2 === " " || next2 === "	")
            next2 = source[++i + 1];
        } else if (next2 === "x" || next2 === "u" || next2 === "U") {
          const length = next2 === "x" ? 2 : next2 === "u" ? 4 : 8;
          res += parseCharCode(source, i + 1, length, onError);
          i += length;
        } else {
          const raw = source.substr(i - 1, 2);
          onError(i - 1, "BAD_DQ_ESCAPE", `Invalid escape sequence ${raw}`);
          res += raw;
        }
      } else if (ch === " " || ch === "	") {
        const wsStart = i;
        let next2 = source[i + 1];
        while (next2 === " " || next2 === "	")
          next2 = source[++i + 1];
        if (next2 !== "\n" && !(next2 === "\r" && source[i + 2] === "\n"))
          res += i > wsStart ? source.slice(wsStart, i + 1) : ch;
      } else {
        res += ch;
      }
    }
    if (source[source.length - 1] !== '"' || source.length === 1)
      onError(source.length, "MISSING_CHAR", 'Missing closing "quote');
    return res;
  }
  function foldNewline(source, offset) {
    let fold = "";
    let ch = source[offset + 1];
    while (ch === " " || ch === "	" || ch === "\n" || ch === "\r") {
      if (ch === "\r" && source[offset + 2] !== "\n")
        break;
      if (ch === "\n")
        fold += "\n";
      offset += 1;
      ch = source[offset + 1];
    }
    if (!fold)
      fold = " ";
    return { fold, offset };
  }
  const escapeCodes = {
    "0": "\0",
    // null character
    a: "\x07",
    // bell character
    b: "\b",
    // backspace
    e: "\x1B",
    // escape character
    f: "\f",
    // form feed
    n: "\n",
    // line feed
    r: "\r",
    // carriage return
    t: "	",
    // horizontal tab
    v: "\v",
    // vertical tab
    N: "",
    // Unicode next line
    _: " ",
    // Unicode non-breaking space
    L: "\u2028",
    // Unicode line separator
    P: "\u2029",
    // Unicode paragraph separator
    " ": " ",
    '"': '"',
    "/": "/",
    "\\": "\\",
    "	": "	"
  };
  function parseCharCode(source, offset, length, onError) {
    const cc = source.substr(offset, length);
    const ok = cc.length === length && /^[0-9a-fA-F]+$/.test(cc);
    const code2 = ok ? parseInt(cc, 16) : NaN;
    try {
      return String.fromCodePoint(code2);
    } catch {
      const raw = source.substr(offset - 2, length + 2);
      onError(offset - 2, "BAD_DQ_ESCAPE", `Invalid escape sequence ${raw}`);
      return raw;
    }
  }
  resolveFlowScalar.resolveFlowScalar = resolveFlowScalar$1;
  return resolveFlowScalar;
}
var hasRequiredComposeScalar;
function requireComposeScalar() {
  if (hasRequiredComposeScalar) return composeScalar;
  hasRequiredComposeScalar = 1;
  var identity2 = requireIdentity();
  var Scalar2 = requireScalar();
  var resolveBlockScalar2 = requireResolveBlockScalar();
  var resolveFlowScalar2 = requireResolveFlowScalar();
  function composeScalar$1(ctx, token, tagToken, onError) {
    const { value, type: type2, comment, range } = token.type === "block-scalar" ? resolveBlockScalar2.resolveBlockScalar(ctx, token, onError) : resolveFlowScalar2.resolveFlowScalar(token, ctx.options.strict, onError);
    const tagName = tagToken ? ctx.directives.tagName(tagToken.source, (msg) => onError(tagToken, "TAG_RESOLVE_FAILED", msg)) : null;
    let tag;
    if (ctx.options.stringKeys && ctx.atKey) {
      tag = ctx.schema[identity2.SCALAR];
    } else if (tagName)
      tag = findScalarTagByName(ctx.schema, value, tagName, tagToken, onError);
    else if (token.type === "scalar")
      tag = findScalarTagByTest(ctx, value, token, onError);
    else
      tag = ctx.schema[identity2.SCALAR];
    let scalar2;
    try {
      const res = tag.resolve(value, (msg) => onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg), ctx.options);
      scalar2 = identity2.isScalar(res) ? res : new Scalar2.Scalar(res);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      onError(tagToken ?? token, "TAG_RESOLVE_FAILED", msg);
      scalar2 = new Scalar2.Scalar(value);
    }
    scalar2.range = range;
    scalar2.source = value;
    if (type2)
      scalar2.type = type2;
    if (tagName)
      scalar2.tag = tagName;
    if (tag.format)
      scalar2.format = tag.format;
    if (comment)
      scalar2.comment = comment;
    return scalar2;
  }
  function findScalarTagByName(schema2, value, tagName, tagToken, onError) {
    var _a2;
    if (tagName === "!")
      return schema2[identity2.SCALAR];
    const matchWithTest = [];
    for (const tag of schema2.tags) {
      if (!tag.collection && tag.tag === tagName) {
        if (tag.default && tag.test)
          matchWithTest.push(tag);
        else
          return tag;
      }
    }
    for (const tag of matchWithTest)
      if ((_a2 = tag.test) == null ? void 0 : _a2.test(value))
        return tag;
    const kt = schema2.knownTags[tagName];
    if (kt && !kt.collection) {
      schema2.tags.push(Object.assign({}, kt, { default: false, test: void 0 }));
      return kt;
    }
    onError(tagToken, "TAG_RESOLVE_FAILED", `Unresolved tag: ${tagName}`, tagName !== "tag:yaml.org,2002:str");
    return schema2[identity2.SCALAR];
  }
  function findScalarTagByTest({ atKey, directives: directives2, schema: schema2 }, value, token, onError) {
    const tag = schema2.tags.find((tag2) => {
      var _a2;
      return (tag2.default === true || atKey && tag2.default === "key") && ((_a2 = tag2.test) == null ? void 0 : _a2.test(value));
    }) || schema2[identity2.SCALAR];
    if (schema2.compat) {
      const compat = schema2.compat.find((tag2) => {
        var _a2;
        return tag2.default && ((_a2 = tag2.test) == null ? void 0 : _a2.test(value));
      }) ?? schema2[identity2.SCALAR];
      if (tag.tag !== compat.tag) {
        const ts = directives2.tagString(tag.tag);
        const cs = directives2.tagString(compat.tag);
        const msg = `Value may be parsed as either ${ts} or ${cs}`;
        onError(token, "TAG_RESOLVE_FAILED", msg, true);
      }
    }
    return tag;
  }
  composeScalar.composeScalar = composeScalar$1;
  return composeScalar;
}
var utilEmptyScalarPosition = {};
var hasRequiredUtilEmptyScalarPosition;
function requireUtilEmptyScalarPosition() {
  if (hasRequiredUtilEmptyScalarPosition) return utilEmptyScalarPosition;
  hasRequiredUtilEmptyScalarPosition = 1;
  function emptyScalarPosition(offset, before, pos) {
    if (before) {
      pos ?? (pos = before.length);
      for (let i = pos - 1; i >= 0; --i) {
        let st = before[i];
        switch (st.type) {
          case "space":
          case "comment":
          case "newline":
            offset -= st.source.length;
            continue;
        }
        st = before[++i];
        while ((st == null ? void 0 : st.type) === "space") {
          offset += st.source.length;
          st = before[++i];
        }
        break;
      }
    }
    return offset;
  }
  utilEmptyScalarPosition.emptyScalarPosition = emptyScalarPosition;
  return utilEmptyScalarPosition;
}
var hasRequiredComposeNode;
function requireComposeNode() {
  if (hasRequiredComposeNode) return composeNode;
  hasRequiredComposeNode = 1;
  var Alias2 = requireAlias();
  var identity2 = requireIdentity();
  var composeCollection2 = requireComposeCollection();
  var composeScalar2 = requireComposeScalar();
  var resolveEnd2 = requireResolveEnd();
  var utilEmptyScalarPosition2 = requireUtilEmptyScalarPosition();
  const CN = { composeNode: composeNode$1, composeEmptyNode };
  function composeNode$1(ctx, token, props, onError) {
    const atKey = ctx.atKey;
    const { spaceBefore, comment, anchor, tag } = props;
    let node;
    let isSrcToken = true;
    switch (token.type) {
      case "alias":
        node = composeAlias(ctx, token, onError);
        if (anchor || tag)
          onError(token, "ALIAS_PROPS", "An alias node must not specify any properties");
        break;
      case "scalar":
      case "single-quoted-scalar":
      case "double-quoted-scalar":
      case "block-scalar":
        node = composeScalar2.composeScalar(ctx, token, tag, onError);
        if (anchor)
          node.anchor = anchor.source.substring(1);
        break;
      case "block-map":
      case "block-seq":
      case "flow-collection":
        try {
          node = composeCollection2.composeCollection(CN, ctx, token, props, onError);
          if (anchor)
            node.anchor = anchor.source.substring(1);
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          onError(token, "RESOURCE_EXHAUSTION", message);
        }
        break;
      default: {
        const message = token.type === "error" ? token.message : `Unsupported token (type: ${token.type})`;
        onError(token, "UNEXPECTED_TOKEN", message);
        isSrcToken = false;
      }
    }
    node ?? (node = composeEmptyNode(ctx, token.offset, void 0, null, props, onError));
    if (anchor && node.anchor === "")
      onError(anchor, "BAD_ALIAS", "Anchor cannot be an empty string");
    if (atKey && ctx.options.stringKeys && (!identity2.isScalar(node) || typeof node.value !== "string" || node.tag && node.tag !== "tag:yaml.org,2002:str")) {
      const msg = "With stringKeys, all keys must be strings";
      onError(tag ?? token, "NON_STRING_KEY", msg);
    }
    if (spaceBefore)
      node.spaceBefore = true;
    if (comment) {
      if (token.type === "scalar" && token.source === "")
        node.comment = comment;
      else
        node.commentBefore = comment;
    }
    if (ctx.options.keepSourceTokens && isSrcToken)
      node.srcToken = token;
    return node;
  }
  function composeEmptyNode(ctx, offset, before, pos, { spaceBefore, comment, anchor, tag, end }, onError) {
    const token = {
      type: "scalar",
      offset: utilEmptyScalarPosition2.emptyScalarPosition(offset, before, pos),
      indent: -1,
      source: ""
    };
    const node = composeScalar2.composeScalar(ctx, token, tag, onError);
    if (anchor) {
      node.anchor = anchor.source.substring(1);
      if (node.anchor === "")
        onError(anchor, "BAD_ALIAS", "Anchor cannot be an empty string");
    }
    if (spaceBefore)
      node.spaceBefore = true;
    if (comment) {
      node.comment = comment;
      node.range[2] = end;
    }
    return node;
  }
  function composeAlias({ options }, { offset, source, end }, onError) {
    const alias = new Alias2.Alias(source.substring(1));
    if (alias.source === "")
      onError(offset, "BAD_ALIAS", "Alias cannot be an empty string");
    if (alias.source.endsWith(":"))
      onError(offset + source.length - 1, "BAD_ALIAS", "Alias ending in : is ambiguous", true);
    const valueEnd = offset + source.length;
    const re = resolveEnd2.resolveEnd(end, valueEnd, options.strict, onError);
    alias.range = [offset, valueEnd, re.offset];
    if (re.comment)
      alias.comment = re.comment;
    return alias;
  }
  composeNode.composeEmptyNode = composeEmptyNode;
  composeNode.composeNode = composeNode$1;
  return composeNode;
}
var hasRequiredComposeDoc;
function requireComposeDoc() {
  if (hasRequiredComposeDoc) return composeDoc;
  hasRequiredComposeDoc = 1;
  var Document2 = requireDocument();
  var composeNode2 = requireComposeNode();
  var resolveEnd2 = requireResolveEnd();
  var resolveProps2 = requireResolveProps();
  function composeDoc$1(options, directives2, { offset, start, value, end }, onError) {
    const opts = Object.assign({ _directives: directives2 }, options);
    const doc = new Document2.Document(void 0, opts);
    const ctx = {
      atKey: false,
      atRoot: true,
      directives: doc.directives,
      options: doc.options,
      schema: doc.schema
    };
    const props = resolveProps2.resolveProps(start, {
      indicator: "doc-start",
      next: value ?? (end == null ? void 0 : end[0]),
      offset,
      onError,
      parentIndent: 0,
      startOnNewline: true
    });
    if (props.found) {
      doc.directives.docStart = true;
      if (value && (value.type === "block-map" || value.type === "block-seq") && !props.hasNewline)
        onError(props.end, "MISSING_CHAR", "Block collection cannot start on same line with directives-end marker");
    }
    doc.contents = value ? composeNode2.composeNode(ctx, value, props, onError) : composeNode2.composeEmptyNode(ctx, props.end, start, null, props, onError);
    const contentEnd = doc.contents.range[2];
    const re = resolveEnd2.resolveEnd(end, contentEnd, false, onError);
    if (re.comment)
      doc.comment = re.comment;
    doc.range = [offset, contentEnd, re.offset];
    return doc;
  }
  composeDoc.composeDoc = composeDoc$1;
  return composeDoc;
}
var hasRequiredComposer;
function requireComposer() {
  if (hasRequiredComposer) return composer;
  hasRequiredComposer = 1;
  var node_process = require$$0$1;
  var directives2 = requireDirectives();
  var Document2 = requireDocument();
  var errors2 = requireErrors();
  var identity2 = requireIdentity();
  var composeDoc2 = requireComposeDoc();
  var resolveEnd2 = requireResolveEnd();
  function getErrorPos(src) {
    if (typeof src === "number")
      return [src, src + 1];
    if (Array.isArray(src))
      return src.length === 2 ? src : [src[0], src[1]];
    const { offset, source } = src;
    return [offset, offset + (typeof source === "string" ? source.length : 1)];
  }
  function parsePrelude(prelude) {
    var _a2;
    let comment = "";
    let atComment = false;
    let afterEmptyLine = false;
    for (let i = 0; i < prelude.length; ++i) {
      const source = prelude[i];
      switch (source[0]) {
        case "#":
          comment += (comment === "" ? "" : afterEmptyLine ? "\n\n" : "\n") + (source.substring(1) || " ");
          atComment = true;
          afterEmptyLine = false;
          break;
        case "%":
          if (((_a2 = prelude[i + 1]) == null ? void 0 : _a2[0]) !== "#")
            i += 1;
          atComment = false;
          break;
        default:
          if (!atComment)
            afterEmptyLine = true;
          atComment = false;
      }
    }
    return { comment, afterEmptyLine };
  }
  class Composer {
    constructor(options = {}) {
      this.doc = null;
      this.atDirectives = false;
      this.prelude = [];
      this.errors = [];
      this.warnings = [];
      this.onError = (source, code2, message, warning) => {
        const pos = getErrorPos(source);
        if (warning)
          this.warnings.push(new errors2.YAMLWarning(pos, code2, message));
        else
          this.errors.push(new errors2.YAMLParseError(pos, code2, message));
      };
      this.directives = new directives2.Directives({ version: options.version || "1.2" });
      this.options = options;
    }
    decorate(doc, afterDoc) {
      const { comment, afterEmptyLine } = parsePrelude(this.prelude);
      if (comment) {
        const dc = doc.contents;
        if (afterDoc) {
          doc.comment = doc.comment ? `${doc.comment}
${comment}` : comment;
        } else if (afterEmptyLine || doc.directives.docStart || !dc) {
          doc.commentBefore = comment;
        } else if (identity2.isCollection(dc) && !dc.flow && dc.items.length > 0) {
          let it = dc.items[0];
          if (identity2.isPair(it))
            it = it.key;
          const cb = it.commentBefore;
          it.commentBefore = cb ? `${comment}
${cb}` : comment;
        } else {
          const cb = dc.commentBefore;
          dc.commentBefore = cb ? `${comment}
${cb}` : comment;
        }
      }
      if (afterDoc) {
        for (let i = 0; i < this.errors.length; ++i)
          doc.errors.push(this.errors[i]);
        for (let i = 0; i < this.warnings.length; ++i)
          doc.warnings.push(this.warnings[i]);
      } else {
        doc.errors = this.errors;
        doc.warnings = this.warnings;
      }
      this.prelude = [];
      this.errors = [];
      this.warnings = [];
    }
    /**
     * Current stream status information.
     *
     * Mostly useful at the end of input for an empty stream.
     */
    streamInfo() {
      return {
        comment: parsePrelude(this.prelude).comment,
        directives: this.directives,
        errors: this.errors,
        warnings: this.warnings
      };
    }
    /**
     * Compose tokens into documents.
     *
     * @param forceDoc - If the stream contains no document, still emit a final document including any comments and directives that would be applied to a subsequent document.
     * @param endOffset - Should be set if `forceDoc` is also set, to set the document range end and to indicate errors correctly.
     */
    *compose(tokens, forceDoc = false, endOffset = -1) {
      for (const token of tokens)
        yield* this.next(token);
      yield* this.end(forceDoc, endOffset);
    }
    /** Advance the composer by one CST token. */
    *next(token) {
      if (node_process.env.LOG_STREAM)
        console.dir(token, { depth: null });
      switch (token.type) {
        case "directive":
          this.directives.add(token.source, (offset, message, warning) => {
            const pos = getErrorPos(token);
            pos[0] += offset;
            this.onError(pos, "BAD_DIRECTIVE", message, warning);
          });
          this.prelude.push(token.source);
          this.atDirectives = true;
          break;
        case "document": {
          const doc = composeDoc2.composeDoc(this.options, this.directives, token, this.onError);
          if (this.atDirectives && !doc.directives.docStart)
            this.onError(token, "MISSING_CHAR", "Missing directives-end/doc-start indicator line");
          this.decorate(doc, false);
          if (this.doc)
            yield this.doc;
          this.doc = doc;
          this.atDirectives = false;
          break;
        }
        case "byte-order-mark":
        case "space":
          break;
        case "comment":
        case "newline":
          this.prelude.push(token.source);
          break;
        case "error": {
          const msg = token.source ? `${token.message}: ${JSON.stringify(token.source)}` : token.message;
          const error = new errors2.YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", msg);
          if (this.atDirectives || !this.doc)
            this.errors.push(error);
          else
            this.doc.errors.push(error);
          break;
        }
        case "doc-end": {
          if (!this.doc) {
            const msg = "Unexpected doc-end without preceding document";
            this.errors.push(new errors2.YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", msg));
            break;
          }
          this.doc.directives.docEnd = true;
          const end = resolveEnd2.resolveEnd(token.end, token.offset + token.source.length, this.doc.options.strict, this.onError);
          this.decorate(this.doc, true);
          if (end.comment) {
            const dc = this.doc.comment;
            this.doc.comment = dc ? `${dc}
${end.comment}` : end.comment;
          }
          this.doc.range[2] = end.offset;
          break;
        }
        default:
          this.errors.push(new errors2.YAMLParseError(getErrorPos(token), "UNEXPECTED_TOKEN", `Unsupported token ${token.type}`));
      }
    }
    /**
     * Call at end of input to yield any remaining document.
     *
     * @param forceDoc - If the stream contains no document, still emit a final document including any comments and directives that would be applied to a subsequent document.
     * @param endOffset - Should be set if `forceDoc` is also set, to set the document range end and to indicate errors correctly.
     */
    *end(forceDoc = false, endOffset = -1) {
      if (this.doc) {
        this.decorate(this.doc, true);
        yield this.doc;
        this.doc = null;
      } else if (forceDoc) {
        const opts = Object.assign({ _directives: this.directives }, this.options);
        const doc = new Document2.Document(void 0, opts);
        if (this.atDirectives)
          this.onError(endOffset, "MISSING_CHAR", "Missing directives-end indicator line");
        doc.range = [0, endOffset, endOffset];
        this.decorate(doc, false);
        yield doc;
      }
    }
  }
  composer.Composer = Composer;
  return composer;
}
var cst = {};
var cstScalar = {};
var hasRequiredCstScalar;
function requireCstScalar() {
  if (hasRequiredCstScalar) return cstScalar;
  hasRequiredCstScalar = 1;
  var resolveBlockScalar2 = requireResolveBlockScalar();
  var resolveFlowScalar2 = requireResolveFlowScalar();
  var errors2 = requireErrors();
  var stringifyString2 = requireStringifyString();
  function resolveAsScalar(token, strict = true, onError) {
    if (token) {
      const _onError = (pos, code2, message) => {
        const offset = typeof pos === "number" ? pos : Array.isArray(pos) ? pos[0] : pos.offset;
        if (onError)
          onError(offset, code2, message);
        else
          throw new errors2.YAMLParseError([offset, offset + 1], code2, message);
      };
      switch (token.type) {
        case "scalar":
        case "single-quoted-scalar":
        case "double-quoted-scalar":
          return resolveFlowScalar2.resolveFlowScalar(token, strict, _onError);
        case "block-scalar":
          return resolveBlockScalar2.resolveBlockScalar({ options: { strict } }, token, _onError);
      }
    }
    return null;
  }
  function createScalarToken(value, context) {
    const { implicitKey = false, indent, inFlow = false, offset = -1, type: type2 = "PLAIN" } = context;
    const source = stringifyString2.stringifyString({ type: type2, value }, {
      implicitKey,
      indent: indent > 0 ? " ".repeat(indent) : "",
      inFlow,
      options: { blockQuote: true, lineWidth: -1 }
    });
    const end = context.end ?? [
      { type: "newline", offset: -1, indent, source: "\n" }
    ];
    switch (source[0]) {
      case "|":
      case ">": {
        const he = source.indexOf("\n");
        const head = source.substring(0, he);
        const body = source.substring(he + 1) + "\n";
        const props = [
          { type: "block-scalar-header", offset, indent, source: head }
        ];
        if (!addEndtoBlockProps(props, end))
          props.push({ type: "newline", offset: -1, indent, source: "\n" });
        return { type: "block-scalar", offset, indent, props, source: body };
      }
      case '"':
        return { type: "double-quoted-scalar", offset, indent, source, end };
      case "'":
        return { type: "single-quoted-scalar", offset, indent, source, end };
      default:
        return { type: "scalar", offset, indent, source, end };
    }
  }
  function setScalarValue(token, value, context = {}) {
    let { afterKey = false, implicitKey = false, inFlow = false, type: type2 } = context;
    let indent = "indent" in token ? token.indent : null;
    if (afterKey && typeof indent === "number")
      indent += 2;
    if (!type2)
      switch (token.type) {
        case "single-quoted-scalar":
          type2 = "QUOTE_SINGLE";
          break;
        case "double-quoted-scalar":
          type2 = "QUOTE_DOUBLE";
          break;
        case "block-scalar": {
          const header = token.props[0];
          if (header.type !== "block-scalar-header")
            throw new Error("Invalid block scalar header");
          type2 = header.source[0] === ">" ? "BLOCK_FOLDED" : "BLOCK_LITERAL";
          break;
        }
        default:
          type2 = "PLAIN";
      }
    const source = stringifyString2.stringifyString({ type: type2, value }, {
      implicitKey: implicitKey || indent === null,
      indent: indent !== null && indent > 0 ? " ".repeat(indent) : "",
      inFlow,
      options: { blockQuote: true, lineWidth: -1 }
    });
    switch (source[0]) {
      case "|":
      case ">":
        setBlockScalarValue(token, source);
        break;
      case '"':
        setFlowScalarValue(token, source, "double-quoted-scalar");
        break;
      case "'":
        setFlowScalarValue(token, source, "single-quoted-scalar");
        break;
      default:
        setFlowScalarValue(token, source, "scalar");
    }
  }
  function setBlockScalarValue(token, source) {
    const he = source.indexOf("\n");
    const head = source.substring(0, he);
    const body = source.substring(he + 1) + "\n";
    if (token.type === "block-scalar") {
      const header = token.props[0];
      if (header.type !== "block-scalar-header")
        throw new Error("Invalid block scalar header");
      header.source = head;
      token.source = body;
    } else {
      const { offset } = token;
      const indent = "indent" in token ? token.indent : -1;
      const props = [
        { type: "block-scalar-header", offset, indent, source: head }
      ];
      if (!addEndtoBlockProps(props, "end" in token ? token.end : void 0))
        props.push({ type: "newline", offset: -1, indent, source: "\n" });
      for (const key of Object.keys(token))
        if (key !== "type" && key !== "offset")
          delete token[key];
      Object.assign(token, { type: "block-scalar", indent, props, source: body });
    }
  }
  function addEndtoBlockProps(props, end) {
    if (end)
      for (const st of end)
        switch (st.type) {
          case "space":
          case "comment":
            props.push(st);
            break;
          case "newline":
            props.push(st);
            return true;
        }
    return false;
  }
  function setFlowScalarValue(token, source, type2) {
    switch (token.type) {
      case "scalar":
      case "double-quoted-scalar":
      case "single-quoted-scalar":
        token.type = type2;
        token.source = source;
        break;
      case "block-scalar": {
        const end = token.props.slice(1);
        let oa = source.length;
        if (token.props[0].type === "block-scalar-header")
          oa -= token.props[0].source.length;
        for (const tok of end)
          tok.offset += oa;
        delete token.props;
        Object.assign(token, { type: type2, source, end });
        break;
      }
      case "block-map":
      case "block-seq": {
        const offset = token.offset + source.length;
        const nl = { type: "newline", offset, indent: token.indent, source: "\n" };
        delete token.items;
        Object.assign(token, { type: type2, source, end: [nl] });
        break;
      }
      default: {
        const indent = "indent" in token ? token.indent : -1;
        const end = "end" in token && Array.isArray(token.end) ? token.end.filter((st) => st.type === "space" || st.type === "comment" || st.type === "newline") : [];
        for (const key of Object.keys(token))
          if (key !== "type" && key !== "offset")
            delete token[key];
        Object.assign(token, { type: type2, indent, source, end });
      }
    }
  }
  cstScalar.createScalarToken = createScalarToken;
  cstScalar.resolveAsScalar = resolveAsScalar;
  cstScalar.setScalarValue = setScalarValue;
  return cstScalar;
}
var cstStringify = {};
var hasRequiredCstStringify;
function requireCstStringify() {
  if (hasRequiredCstStringify) return cstStringify;
  hasRequiredCstStringify = 1;
  const stringify2 = (cst2) => "type" in cst2 ? stringifyToken(cst2) : stringifyItem(cst2);
  function stringifyToken(token) {
    switch (token.type) {
      case "block-scalar": {
        let res = "";
        for (const tok of token.props)
          res += stringifyToken(tok);
        return res + token.source;
      }
      case "block-map":
      case "block-seq": {
        let res = "";
        for (const item of token.items)
          res += stringifyItem(item);
        return res;
      }
      case "flow-collection": {
        let res = token.start.source;
        for (const item of token.items)
          res += stringifyItem(item);
        for (const st of token.end)
          res += st.source;
        return res;
      }
      case "document": {
        let res = stringifyItem(token);
        if (token.end)
          for (const st of token.end)
            res += st.source;
        return res;
      }
      default: {
        let res = token.source;
        if ("end" in token && token.end)
          for (const st of token.end)
            res += st.source;
        return res;
      }
    }
  }
  function stringifyItem({ start, key, sep, value }) {
    let res = "";
    for (const st of start)
      res += st.source;
    if (key)
      res += stringifyToken(key);
    if (sep)
      for (const st of sep)
        res += st.source;
    if (value)
      res += stringifyToken(value);
    return res;
  }
  cstStringify.stringify = stringify2;
  return cstStringify;
}
var cstVisit = {};
var hasRequiredCstVisit;
function requireCstVisit() {
  if (hasRequiredCstVisit) return cstVisit;
  hasRequiredCstVisit = 1;
  const BREAK = Symbol("break visit");
  const SKIP = Symbol("skip children");
  const REMOVE = Symbol("remove item");
  function visit2(cst2, visitor) {
    if ("type" in cst2 && cst2.type === "document")
      cst2 = { start: cst2.start, value: cst2.value };
    _visit(Object.freeze([]), cst2, visitor);
  }
  visit2.BREAK = BREAK;
  visit2.SKIP = SKIP;
  visit2.REMOVE = REMOVE;
  visit2.itemAtPath = (cst2, path2) => {
    let item = cst2;
    for (const [field, index] of path2) {
      const tok = item == null ? void 0 : item[field];
      if (tok && "items" in tok) {
        item = tok.items[index];
      } else
        return void 0;
    }
    return item;
  };
  visit2.parentCollection = (cst2, path2) => {
    const parent = visit2.itemAtPath(cst2, path2.slice(0, -1));
    const field = path2[path2.length - 1][0];
    const coll = parent == null ? void 0 : parent[field];
    if (coll && "items" in coll)
      return coll;
    throw new Error("Parent collection not found");
  };
  function _visit(path2, item, visitor) {
    let ctrl = visitor(item, path2);
    if (typeof ctrl === "symbol")
      return ctrl;
    for (const field of ["key", "value"]) {
      const token = item[field];
      if (token && "items" in token) {
        for (let i = 0; i < token.items.length; ++i) {
          const ci = _visit(Object.freeze(path2.concat([[field, i]])), token.items[i], visitor);
          if (typeof ci === "number")
            i = ci - 1;
          else if (ci === BREAK)
            return BREAK;
          else if (ci === REMOVE) {
            token.items.splice(i, 1);
            i -= 1;
          }
        }
        if (typeof ctrl === "function" && field === "key")
          ctrl = ctrl(item, path2);
      }
    }
    return typeof ctrl === "function" ? ctrl(item, path2) : ctrl;
  }
  cstVisit.visit = visit2;
  return cstVisit;
}
var hasRequiredCst;
function requireCst() {
  if (hasRequiredCst) return cst;
  hasRequiredCst = 1;
  var cstScalar2 = requireCstScalar();
  var cstStringify2 = requireCstStringify();
  var cstVisit2 = requireCstVisit();
  const BOM = "\uFEFF";
  const DOCUMENT = "";
  const FLOW_END = "";
  const SCALAR = "";
  const isCollection = (token) => !!token && "items" in token;
  const isScalar = (token) => !!token && (token.type === "scalar" || token.type === "single-quoted-scalar" || token.type === "double-quoted-scalar" || token.type === "block-scalar");
  function prettyToken(token) {
    switch (token) {
      case BOM:
        return "<BOM>";
      case DOCUMENT:
        return "<DOC>";
      case FLOW_END:
        return "<FLOW_END>";
      case SCALAR:
        return "<SCALAR>";
      default:
        return JSON.stringify(token);
    }
  }
  function tokenType(source) {
    switch (source) {
      case BOM:
        return "byte-order-mark";
      case DOCUMENT:
        return "doc-mode";
      case FLOW_END:
        return "flow-error-end";
      case SCALAR:
        return "scalar";
      case "---":
        return "doc-start";
      case "...":
        return "doc-end";
      case "":
      case "\n":
      case "\r\n":
        return "newline";
      case "-":
        return "seq-item-ind";
      case "?":
        return "explicit-key-ind";
      case ":":
        return "map-value-ind";
      case "{":
        return "flow-map-start";
      case "}":
        return "flow-map-end";
      case "[":
        return "flow-seq-start";
      case "]":
        return "flow-seq-end";
      case ",":
        return "comma";
    }
    switch (source[0]) {
      case " ":
      case "	":
        return "space";
      case "#":
        return "comment";
      case "%":
        return "directive-line";
      case "*":
        return "alias";
      case "&":
        return "anchor";
      case "!":
        return "tag";
      case "'":
        return "single-quoted-scalar";
      case '"':
        return "double-quoted-scalar";
      case "|":
      case ">":
        return "block-scalar-header";
    }
    return null;
  }
  cst.createScalarToken = cstScalar2.createScalarToken;
  cst.resolveAsScalar = cstScalar2.resolveAsScalar;
  cst.setScalarValue = cstScalar2.setScalarValue;
  cst.stringify = cstStringify2.stringify;
  cst.visit = cstVisit2.visit;
  cst.BOM = BOM;
  cst.DOCUMENT = DOCUMENT;
  cst.FLOW_END = FLOW_END;
  cst.SCALAR = SCALAR;
  cst.isCollection = isCollection;
  cst.isScalar = isScalar;
  cst.prettyToken = prettyToken;
  cst.tokenType = tokenType;
  return cst;
}
var lexer = {};
var hasRequiredLexer;
function requireLexer() {
  if (hasRequiredLexer) return lexer;
  hasRequiredLexer = 1;
  var cst2 = requireCst();
  function isEmpty(ch) {
    switch (ch) {
      case void 0:
      case " ":
      case "\n":
      case "\r":
      case "	":
        return true;
      default:
        return false;
    }
  }
  const hexDigits = new Set("0123456789ABCDEFabcdef");
  const tagChars = new Set("0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz-#;/?:@&=+$_.!~*'()");
  const flowIndicatorChars = new Set(",[]{}");
  const invalidAnchorChars = new Set(" ,[]{}\n\r	");
  const isNotAnchorChar = (ch) => !ch || invalidAnchorChars.has(ch);
  class Lexer {
    constructor() {
      this.atEnd = false;
      this.blockScalarIndent = -1;
      this.blockScalarKeep = false;
      this.buffer = "";
      this.flowKey = false;
      this.flowLevel = 0;
      this.indentNext = 0;
      this.indentValue = 0;
      this.lineEndPos = null;
      this.next = null;
      this.pos = 0;
    }
    /**
     * Generate YAML tokens from the `source` string. If `incomplete`,
     * a part of the last line may be left as a buffer for the next call.
     *
     * @returns A generator of lexical tokens
     */
    *lex(source, incomplete = false) {
      if (source) {
        if (typeof source !== "string")
          throw TypeError("source is not a string");
        this.buffer = this.buffer ? this.buffer + source : source;
        this.lineEndPos = null;
      }
      this.atEnd = !incomplete;
      let next2 = this.next ?? "stream";
      while (next2 && (incomplete || this.hasChars(1)))
        next2 = yield* this.parseNext(next2);
    }
    atLineEnd() {
      let i = this.pos;
      let ch = this.buffer[i];
      while (ch === " " || ch === "	")
        ch = this.buffer[++i];
      if (!ch || ch === "#" || ch === "\n")
        return true;
      if (ch === "\r")
        return this.buffer[i + 1] === "\n";
      return false;
    }
    charAt(n) {
      return this.buffer[this.pos + n];
    }
    continueScalar(offset) {
      let ch = this.buffer[offset];
      if (this.indentNext > 0) {
        let indent = 0;
        while (ch === " ")
          ch = this.buffer[++indent + offset];
        if (ch === "\r") {
          const next2 = this.buffer[indent + offset + 1];
          if (next2 === "\n" || !next2 && !this.atEnd)
            return offset + indent + 1;
        }
        return ch === "\n" || indent >= this.indentNext || !ch && !this.atEnd ? offset + indent : -1;
      }
      if (ch === "-" || ch === ".") {
        const dt = this.buffer.substr(offset, 3);
        if ((dt === "---" || dt === "...") && isEmpty(this.buffer[offset + 3]))
          return -1;
      }
      return offset;
    }
    getLine() {
      let end = this.lineEndPos;
      if (typeof end !== "number" || end !== -1 && end < this.pos) {
        end = this.buffer.indexOf("\n", this.pos);
        this.lineEndPos = end;
      }
      if (end === -1)
        return this.atEnd ? this.buffer.substring(this.pos) : null;
      if (this.buffer[end - 1] === "\r")
        end -= 1;
      return this.buffer.substring(this.pos, end);
    }
    hasChars(n) {
      return this.pos + n <= this.buffer.length;
    }
    setNext(state) {
      this.buffer = this.buffer.substring(this.pos);
      this.pos = 0;
      this.lineEndPos = null;
      this.next = state;
      return null;
    }
    peek(n) {
      return this.buffer.substr(this.pos, n);
    }
    *parseNext(next2) {
      switch (next2) {
        case "stream":
          return yield* this.parseStream();
        case "line-start":
          return yield* this.parseLineStart();
        case "block-start":
          return yield* this.parseBlockStart();
        case "doc":
          return yield* this.parseDocument();
        case "flow":
          return yield* this.parseFlowCollection();
        case "quoted-scalar":
          return yield* this.parseQuotedScalar();
        case "block-scalar":
          return yield* this.parseBlockScalar();
        case "plain-scalar":
          return yield* this.parsePlainScalar();
      }
    }
    *parseStream() {
      let line = this.getLine();
      if (line === null)
        return this.setNext("stream");
      if (line[0] === cst2.BOM) {
        yield* this.pushCount(1);
        line = line.substring(1);
      }
      if (line[0] === "%") {
        let dirEnd = line.length;
        let cs = line.indexOf("#");
        while (cs !== -1) {
          const ch = line[cs - 1];
          if (ch === " " || ch === "	") {
            dirEnd = cs - 1;
            break;
          } else {
            cs = line.indexOf("#", cs + 1);
          }
        }
        while (true) {
          const ch = line[dirEnd - 1];
          if (ch === " " || ch === "	")
            dirEnd -= 1;
          else
            break;
        }
        const n = (yield* this.pushCount(dirEnd)) + (yield* this.pushSpaces(true));
        yield* this.pushCount(line.length - n);
        this.pushNewline();
        return "stream";
      }
      if (this.atLineEnd()) {
        const sp = yield* this.pushSpaces(true);
        yield* this.pushCount(line.length - sp);
        yield* this.pushNewline();
        return "stream";
      }
      yield cst2.DOCUMENT;
      return yield* this.parseLineStart();
    }
    *parseLineStart() {
      const ch = this.charAt(0);
      if (!ch && !this.atEnd)
        return this.setNext("line-start");
      if (ch === "-" || ch === ".") {
        if (!this.atEnd && !this.hasChars(4))
          return this.setNext("line-start");
        const s = this.peek(3);
        if ((s === "---" || s === "...") && isEmpty(this.charAt(3))) {
          yield* this.pushCount(3);
          this.indentValue = 0;
          this.indentNext = 0;
          return s === "---" ? "doc" : "stream";
        }
      }
      this.indentValue = yield* this.pushSpaces(false);
      if (this.indentNext > this.indentValue && !isEmpty(this.charAt(1)))
        this.indentNext = this.indentValue;
      return yield* this.parseBlockStart();
    }
    *parseBlockStart() {
      const [ch0, ch1] = this.peek(2);
      if (!ch1 && !this.atEnd)
        return this.setNext("block-start");
      if ((ch0 === "-" || ch0 === "?" || ch0 === ":") && isEmpty(ch1)) {
        const n = (yield* this.pushCount(1)) + (yield* this.pushSpaces(true));
        this.indentNext = this.indentValue + 1;
        this.indentValue += n;
        return "block-start";
      }
      return "doc";
    }
    *parseDocument() {
      yield* this.pushSpaces(true);
      const line = this.getLine();
      if (line === null)
        return this.setNext("doc");
      let n = yield* this.pushIndicators();
      switch (line[n]) {
        case "#":
          yield* this.pushCount(line.length - n);
        // fallthrough
        case void 0:
          yield* this.pushNewline();
          return yield* this.parseLineStart();
        case "{":
        case "[":
          yield* this.pushCount(1);
          this.flowKey = false;
          this.flowLevel = 1;
          return "flow";
        case "}":
        case "]":
          yield* this.pushCount(1);
          return "doc";
        case "*":
          yield* this.pushUntil(isNotAnchorChar);
          return "doc";
        case '"':
        case "'":
          return yield* this.parseQuotedScalar();
        case "|":
        case ">":
          n += yield* this.parseBlockScalarHeader();
          n += yield* this.pushSpaces(true);
          yield* this.pushCount(line.length - n);
          yield* this.pushNewline();
          return yield* this.parseBlockScalar();
        default:
          return yield* this.parsePlainScalar();
      }
    }
    *parseFlowCollection() {
      let nl, sp;
      let indent = -1;
      do {
        nl = yield* this.pushNewline();
        if (nl > 0) {
          sp = yield* this.pushSpaces(false);
          this.indentValue = indent = sp;
        } else {
          sp = 0;
        }
        sp += yield* this.pushSpaces(true);
      } while (nl + sp > 0);
      const line = this.getLine();
      if (line === null)
        return this.setNext("flow");
      if (indent !== -1 && indent < this.indentNext && line[0] !== "#" || indent === 0 && (line.startsWith("---") || line.startsWith("...")) && isEmpty(line[3])) {
        const atFlowEndMarker = indent === this.indentNext - 1 && this.flowLevel === 1 && (line[0] === "]" || line[0] === "}");
        if (!atFlowEndMarker) {
          this.flowLevel = 0;
          yield cst2.FLOW_END;
          return yield* this.parseLineStart();
        }
      }
      let n = 0;
      while (line[n] === ",") {
        n += yield* this.pushCount(1);
        n += yield* this.pushSpaces(true);
        this.flowKey = false;
      }
      n += yield* this.pushIndicators();
      switch (line[n]) {
        case void 0:
          return "flow";
        case "#":
          yield* this.pushCount(line.length - n);
          return "flow";
        case "{":
        case "[":
          yield* this.pushCount(1);
          this.flowKey = false;
          this.flowLevel += 1;
          return "flow";
        case "}":
        case "]":
          yield* this.pushCount(1);
          this.flowKey = true;
          this.flowLevel -= 1;
          return this.flowLevel ? "flow" : "doc";
        case "*":
          yield* this.pushUntil(isNotAnchorChar);
          return "flow";
        case '"':
        case "'":
          this.flowKey = true;
          return yield* this.parseQuotedScalar();
        case ":": {
          const next2 = this.charAt(1);
          if (this.flowKey || isEmpty(next2) || next2 === ",") {
            this.flowKey = false;
            yield* this.pushCount(1);
            yield* this.pushSpaces(true);
            return "flow";
          }
        }
        // fallthrough
        default:
          this.flowKey = false;
          return yield* this.parsePlainScalar();
      }
    }
    *parseQuotedScalar() {
      const quote = this.charAt(0);
      let end = this.buffer.indexOf(quote, this.pos + 1);
      if (quote === "'") {
        while (end !== -1 && this.buffer[end + 1] === "'")
          end = this.buffer.indexOf("'", end + 2);
      } else {
        while (end !== -1) {
          let n = 0;
          while (this.buffer[end - 1 - n] === "\\")
            n += 1;
          if (n % 2 === 0)
            break;
          end = this.buffer.indexOf('"', end + 1);
        }
      }
      const qb = this.buffer.substring(0, end);
      let nl = qb.indexOf("\n", this.pos);
      if (nl !== -1) {
        while (nl !== -1) {
          const cs = this.continueScalar(nl + 1);
          if (cs === -1)
            break;
          nl = qb.indexOf("\n", cs);
        }
        if (nl !== -1) {
          end = nl - (qb[nl - 1] === "\r" ? 2 : 1);
        }
      }
      if (end === -1) {
        if (!this.atEnd)
          return this.setNext("quoted-scalar");
        end = this.buffer.length;
      }
      yield* this.pushToIndex(end + 1, false);
      return this.flowLevel ? "flow" : "doc";
    }
    *parseBlockScalarHeader() {
      this.blockScalarIndent = -1;
      this.blockScalarKeep = false;
      let i = this.pos;
      while (true) {
        const ch = this.buffer[++i];
        if (ch === "+")
          this.blockScalarKeep = true;
        else if (ch > "0" && ch <= "9")
          this.blockScalarIndent = Number(ch) - 1;
        else if (ch !== "-")
          break;
      }
      return yield* this.pushUntil((ch) => isEmpty(ch) || ch === "#");
    }
    *parseBlockScalar() {
      let nl = this.pos - 1;
      let indent = 0;
      let ch;
      loop: for (let i2 = this.pos; ch = this.buffer[i2]; ++i2) {
        switch (ch) {
          case " ":
            indent += 1;
            break;
          case "\n":
            nl = i2;
            indent = 0;
            break;
          case "\r": {
            const next2 = this.buffer[i2 + 1];
            if (!next2 && !this.atEnd)
              return this.setNext("block-scalar");
            if (next2 === "\n")
              break;
          }
          // fallthrough
          default:
            break loop;
        }
      }
      if (!ch && !this.atEnd)
        return this.setNext("block-scalar");
      if (indent >= this.indentNext) {
        if (this.blockScalarIndent === -1)
          this.indentNext = indent;
        else {
          this.indentNext = this.blockScalarIndent + (this.indentNext === 0 ? 1 : this.indentNext);
        }
        do {
          const cs = this.continueScalar(nl + 1);
          if (cs === -1)
            break;
          nl = this.buffer.indexOf("\n", cs);
        } while (nl !== -1);
        if (nl === -1) {
          if (!this.atEnd)
            return this.setNext("block-scalar");
          nl = this.buffer.length;
        }
      }
      let i = nl + 1;
      ch = this.buffer[i];
      while (ch === " ")
        ch = this.buffer[++i];
      if (ch === "	") {
        while (ch === "	" || ch === " " || ch === "\r" || ch === "\n")
          ch = this.buffer[++i];
        nl = i - 1;
      } else if (!this.blockScalarKeep) {
        do {
          let i2 = nl - 1;
          let ch2 = this.buffer[i2];
          if (ch2 === "\r")
            ch2 = this.buffer[--i2];
          const lastChar = i2;
          while (ch2 === " ")
            ch2 = this.buffer[--i2];
          if (ch2 === "\n" && i2 >= this.pos && i2 + 1 + indent > lastChar)
            nl = i2;
          else
            break;
        } while (true);
      }
      yield cst2.SCALAR;
      yield* this.pushToIndex(nl + 1, true);
      return yield* this.parseLineStart();
    }
    *parsePlainScalar() {
      const inFlow = this.flowLevel > 0;
      let end = this.pos - 1;
      let i = this.pos - 1;
      let ch;
      while (ch = this.buffer[++i]) {
        if (ch === ":") {
          const next2 = this.buffer[i + 1];
          if (isEmpty(next2) || inFlow && flowIndicatorChars.has(next2))
            break;
          end = i;
        } else if (isEmpty(ch)) {
          let next2 = this.buffer[i + 1];
          if (ch === "\r") {
            if (next2 === "\n") {
              i += 1;
              ch = "\n";
              next2 = this.buffer[i + 1];
            } else
              end = i;
          }
          if (next2 === "#" || inFlow && flowIndicatorChars.has(next2))
            break;
          if (ch === "\n") {
            const cs = this.continueScalar(i + 1);
            if (cs === -1)
              break;
            i = Math.max(i, cs - 2);
          }
        } else {
          if (inFlow && flowIndicatorChars.has(ch))
            break;
          end = i;
        }
      }
      if (!ch && !this.atEnd)
        return this.setNext("plain-scalar");
      yield cst2.SCALAR;
      yield* this.pushToIndex(end + 1, true);
      return inFlow ? "flow" : "doc";
    }
    *pushCount(n) {
      if (n > 0) {
        yield this.buffer.substr(this.pos, n);
        this.pos += n;
        return n;
      }
      return 0;
    }
    *pushToIndex(i, allowEmpty) {
      const s = this.buffer.slice(this.pos, i);
      if (s) {
        yield s;
        this.pos += s.length;
        return s.length;
      } else if (allowEmpty)
        yield "";
      return 0;
    }
    *pushIndicators() {
      let n = 0;
      loop: while (true) {
        switch (this.charAt(0)) {
          case "!":
            n += yield* this.pushTag();
            n += yield* this.pushSpaces(true);
            continue loop;
          case "&":
            n += yield* this.pushUntil(isNotAnchorChar);
            n += yield* this.pushSpaces(true);
            continue loop;
          case "-":
          // this is an error
          case "?":
          // this is an error outside flow collections
          case ":": {
            const inFlow = this.flowLevel > 0;
            const ch1 = this.charAt(1);
            if (isEmpty(ch1) || inFlow && flowIndicatorChars.has(ch1)) {
              if (!inFlow)
                this.indentNext = this.indentValue + 1;
              else if (this.flowKey)
                this.flowKey = false;
              n += yield* this.pushCount(1);
              n += yield* this.pushSpaces(true);
              continue loop;
            }
          }
        }
        break loop;
      }
      return n;
    }
    *pushTag() {
      if (this.charAt(1) === "<") {
        let i = this.pos + 2;
        let ch = this.buffer[i];
        while (!isEmpty(ch) && ch !== ">")
          ch = this.buffer[++i];
        return yield* this.pushToIndex(ch === ">" ? i + 1 : i, false);
      } else {
        let i = this.pos + 1;
        let ch = this.buffer[i];
        while (ch) {
          if (tagChars.has(ch))
            ch = this.buffer[++i];
          else if (ch === "%" && hexDigits.has(this.buffer[i + 1]) && hexDigits.has(this.buffer[i + 2])) {
            ch = this.buffer[i += 3];
          } else
            break;
        }
        return yield* this.pushToIndex(i, false);
      }
    }
    *pushNewline() {
      const ch = this.buffer[this.pos];
      if (ch === "\n")
        return yield* this.pushCount(1);
      else if (ch === "\r" && this.charAt(1) === "\n")
        return yield* this.pushCount(2);
      else
        return 0;
    }
    *pushSpaces(allowTabs) {
      let i = this.pos - 1;
      let ch;
      do {
        ch = this.buffer[++i];
      } while (ch === " " || allowTabs && ch === "	");
      const n = i - this.pos;
      if (n > 0) {
        yield this.buffer.substr(this.pos, n);
        this.pos = i;
      }
      return n;
    }
    *pushUntil(test) {
      let i = this.pos;
      let ch = this.buffer[i];
      while (!test(ch))
        ch = this.buffer[++i];
      return yield* this.pushToIndex(i, false);
    }
  }
  lexer.Lexer = Lexer;
  return lexer;
}
var lineCounter = {};
var hasRequiredLineCounter;
function requireLineCounter() {
  if (hasRequiredLineCounter) return lineCounter;
  hasRequiredLineCounter = 1;
  class LineCounter {
    constructor() {
      this.lineStarts = [];
      this.addNewLine = (offset) => this.lineStarts.push(offset);
      this.linePos = (offset) => {
        let low = 0;
        let high = this.lineStarts.length;
        while (low < high) {
          const mid = low + high >> 1;
          if (this.lineStarts[mid] < offset)
            low = mid + 1;
          else
            high = mid;
        }
        if (this.lineStarts[low] === offset)
          return { line: low + 1, col: 1 };
        if (low === 0)
          return { line: 0, col: offset };
        const start = this.lineStarts[low - 1];
        return { line: low, col: offset - start + 1 };
      };
    }
  }
  lineCounter.LineCounter = LineCounter;
  return lineCounter;
}
var parser = {};
var hasRequiredParser;
function requireParser() {
  if (hasRequiredParser) return parser;
  hasRequiredParser = 1;
  var node_process = require$$0$1;
  var cst2 = requireCst();
  var lexer2 = requireLexer();
  function includesToken(list2, type2) {
    for (let i = 0; i < list2.length; ++i)
      if (list2[i].type === type2)
        return true;
    return false;
  }
  function findNonEmptyIndex(list2) {
    for (let i = 0; i < list2.length; ++i) {
      switch (list2[i].type) {
        case "space":
        case "comment":
        case "newline":
          break;
        default:
          return i;
      }
    }
    return -1;
  }
  function isFlowToken(token) {
    switch (token == null ? void 0 : token.type) {
      case "alias":
      case "scalar":
      case "single-quoted-scalar":
      case "double-quoted-scalar":
      case "flow-collection":
        return true;
      default:
        return false;
    }
  }
  function getPrevProps(parent) {
    switch (parent.type) {
      case "document":
        return parent.start;
      case "block-map": {
        const it = parent.items[parent.items.length - 1];
        return it.sep ?? it.start;
      }
      case "block-seq":
        return parent.items[parent.items.length - 1].start;
      /* istanbul ignore next should not happen */
      default:
        return [];
    }
  }
  function getFirstKeyStartProps(prev) {
    var _a2;
    if (prev.length === 0)
      return [];
    let i = prev.length;
    loop: while (--i >= 0) {
      switch (prev[i].type) {
        case "doc-start":
        case "explicit-key-ind":
        case "map-value-ind":
        case "seq-item-ind":
        case "newline":
          break loop;
      }
    }
    while (((_a2 = prev[++i]) == null ? void 0 : _a2.type) === "space") {
    }
    return prev.splice(i, prev.length);
  }
  function arrayPushArray(target, source) {
    if (source.length < 1e5)
      Array.prototype.push.apply(target, source);
    else
      for (let i = 0; i < source.length; ++i)
        target.push(source[i]);
  }
  function fixFlowSeqItems(fc) {
    if (fc.start.type === "flow-seq-start") {
      for (const it of fc.items) {
        if (it.sep && !it.value && !includesToken(it.start, "explicit-key-ind") && !includesToken(it.sep, "map-value-ind")) {
          if (it.key)
            it.value = it.key;
          delete it.key;
          if (isFlowToken(it.value)) {
            if (it.value.end)
              arrayPushArray(it.value.end, it.sep);
            else
              it.value.end = it.sep;
          } else
            arrayPushArray(it.start, it.sep);
          delete it.sep;
        }
      }
    }
  }
  class Parser {
    /**
     * @param onNewLine - If defined, called separately with the start position of
     *   each new line (in `parse()`, including the start of input).
     */
    constructor(onNewLine) {
      this.atNewLine = true;
      this.atScalar = false;
      this.indent = 0;
      this.offset = 0;
      this.onKeyLine = false;
      this.stack = [];
      this.source = "";
      this.type = "";
      this.lexer = new lexer2.Lexer();
      this.onNewLine = onNewLine;
    }
    /**
     * Parse `source` as a YAML stream.
     * If `incomplete`, a part of the last line may be left as a buffer for the next call.
     *
     * Errors are not thrown, but yielded as `{ type: 'error', message }` tokens.
     *
     * @returns A generator of tokens representing each directive, document, and other structure.
     */
    *parse(source, incomplete = false) {
      if (this.onNewLine && this.offset === 0)
        this.onNewLine(0);
      for (const lexeme of this.lexer.lex(source, incomplete))
        yield* this.next(lexeme);
      if (!incomplete)
        yield* this.end();
    }
    /**
     * Advance the parser by the `source` of one lexical token.
     */
    *next(source) {
      this.source = source;
      if (node_process.env.LOG_TOKENS)
        console.log("|", cst2.prettyToken(source));
      if (this.atScalar) {
        this.atScalar = false;
        yield* this.step();
        this.offset += source.length;
        return;
      }
      const type2 = cst2.tokenType(source);
      if (!type2) {
        const message = `Not a YAML token: ${source}`;
        yield* this.pop({ type: "error", offset: this.offset, message, source });
        this.offset += source.length;
      } else if (type2 === "scalar") {
        this.atNewLine = false;
        this.atScalar = true;
        this.type = "scalar";
      } else {
        this.type = type2;
        yield* this.step();
        switch (type2) {
          case "newline":
            this.atNewLine = true;
            this.indent = 0;
            if (this.onNewLine)
              this.onNewLine(this.offset + source.length);
            break;
          case "space":
            if (this.atNewLine && source[0] === " ")
              this.indent += source.length;
            break;
          case "explicit-key-ind":
          case "map-value-ind":
          case "seq-item-ind":
            if (this.atNewLine)
              this.indent += source.length;
            break;
          case "doc-mode":
          case "flow-error-end":
            return;
          default:
            this.atNewLine = false;
        }
        this.offset += source.length;
      }
    }
    /** Call at end of input to push out any remaining constructions */
    *end() {
      while (this.stack.length > 0)
        yield* this.pop();
    }
    get sourceToken() {
      const st = {
        type: this.type,
        offset: this.offset,
        indent: this.indent,
        source: this.source
      };
      return st;
    }
    *step() {
      const top = this.peek(1);
      if (this.type === "doc-end" && (top == null ? void 0 : top.type) !== "doc-end") {
        while (this.stack.length > 0)
          yield* this.pop();
        this.stack.push({
          type: "doc-end",
          offset: this.offset,
          source: this.source
        });
        return;
      }
      if (!top)
        return yield* this.stream();
      switch (top.type) {
        case "document":
          return yield* this.document(top);
        case "alias":
        case "scalar":
        case "single-quoted-scalar":
        case "double-quoted-scalar":
          return yield* this.scalar(top);
        case "block-scalar":
          return yield* this.blockScalar(top);
        case "block-map":
          return yield* this.blockMap(top);
        case "block-seq":
          return yield* this.blockSequence(top);
        case "flow-collection":
          return yield* this.flowCollection(top);
        case "doc-end":
          return yield* this.documentEnd(top);
      }
      yield* this.pop();
    }
    peek(n) {
      return this.stack[this.stack.length - n];
    }
    *pop(error) {
      const token = error ?? this.stack.pop();
      if (!token) {
        const message = "Tried to pop an empty stack";
        yield { type: "error", offset: this.offset, source: "", message };
      } else if (this.stack.length === 0) {
        yield token;
      } else {
        const top = this.peek(1);
        if (token.type === "block-scalar") {
          token.indent = "indent" in top ? top.indent : 0;
        } else if (token.type === "flow-collection" && top.type === "document") {
          token.indent = 0;
        }
        if (token.type === "flow-collection")
          fixFlowSeqItems(token);
        switch (top.type) {
          case "document":
            top.value = token;
            break;
          case "block-scalar":
            top.props.push(token);
            break;
          case "block-map": {
            const it = top.items[top.items.length - 1];
            if (it.value) {
              top.items.push({ start: [], key: token, sep: [] });
              this.onKeyLine = true;
              return;
            } else if (it.sep) {
              it.value = token;
            } else {
              Object.assign(it, { key: token, sep: [] });
              this.onKeyLine = !it.explicitKey;
              return;
            }
            break;
          }
          case "block-seq": {
            const it = top.items[top.items.length - 1];
            if (it.value)
              top.items.push({ start: [], value: token });
            else
              it.value = token;
            break;
          }
          case "flow-collection": {
            const it = top.items[top.items.length - 1];
            if (!it || it.value)
              top.items.push({ start: [], key: token, sep: [] });
            else if (it.sep)
              it.value = token;
            else
              Object.assign(it, { key: token, sep: [] });
            return;
          }
          /* istanbul ignore next should not happen */
          default:
            yield* this.pop();
            yield* this.pop(token);
        }
        if ((top.type === "document" || top.type === "block-map" || top.type === "block-seq") && (token.type === "block-map" || token.type === "block-seq")) {
          const last = token.items[token.items.length - 1];
          if (last && !last.sep && !last.value && last.start.length > 0 && findNonEmptyIndex(last.start) === -1 && (token.indent === 0 || last.start.every((st) => st.type !== "comment" || st.indent < token.indent))) {
            if (top.type === "document")
              top.end = last.start;
            else
              top.items.push({ start: last.start });
            token.items.splice(-1, 1);
          }
        }
      }
    }
    *stream() {
      switch (this.type) {
        case "directive-line":
          yield { type: "directive", offset: this.offset, source: this.source };
          return;
        case "byte-order-mark":
        case "space":
        case "comment":
        case "newline":
          yield this.sourceToken;
          return;
        case "doc-mode":
        case "doc-start": {
          const doc = {
            type: "document",
            offset: this.offset,
            start: []
          };
          if (this.type === "doc-start")
            doc.start.push(this.sourceToken);
          this.stack.push(doc);
          return;
        }
      }
      yield {
        type: "error",
        offset: this.offset,
        message: `Unexpected ${this.type} token in YAML stream`,
        source: this.source
      };
    }
    *document(doc) {
      if (doc.value)
        return yield* this.lineEnd(doc);
      switch (this.type) {
        case "doc-start": {
          if (findNonEmptyIndex(doc.start) !== -1) {
            yield* this.pop();
            yield* this.step();
          } else
            doc.start.push(this.sourceToken);
          return;
        }
        case "anchor":
        case "tag":
        case "space":
        case "comment":
        case "newline":
          doc.start.push(this.sourceToken);
          return;
      }
      const bv = this.startBlockValue(doc);
      if (bv)
        this.stack.push(bv);
      else {
        yield {
          type: "error",
          offset: this.offset,
          message: `Unexpected ${this.type} token in YAML document`,
          source: this.source
        };
      }
    }
    *scalar(scalar2) {
      if (this.type === "map-value-ind") {
        const prev = getPrevProps(this.peek(2));
        const start = getFirstKeyStartProps(prev);
        let sep;
        if (scalar2.end) {
          sep = scalar2.end;
          sep.push(this.sourceToken);
          delete scalar2.end;
        } else
          sep = [this.sourceToken];
        const map2 = {
          type: "block-map",
          offset: scalar2.offset,
          indent: scalar2.indent,
          items: [{ start, key: scalar2, sep }]
        };
        this.onKeyLine = true;
        this.stack[this.stack.length - 1] = map2;
      } else
        yield* this.lineEnd(scalar2);
    }
    *blockScalar(scalar2) {
      switch (this.type) {
        case "space":
        case "comment":
        case "newline":
          scalar2.props.push(this.sourceToken);
          return;
        case "scalar":
          scalar2.source = this.source;
          this.atNewLine = true;
          this.indent = 0;
          if (this.onNewLine) {
            let nl = this.source.indexOf("\n") + 1;
            while (nl !== 0) {
              this.onNewLine(this.offset + nl);
              nl = this.source.indexOf("\n", nl) + 1;
            }
          }
          yield* this.pop();
          break;
        /* istanbul ignore next should not happen */
        default:
          yield* this.pop();
          yield* this.step();
      }
    }
    *blockMap(map2) {
      var _a2;
      const it = map2.items[map2.items.length - 1];
      switch (this.type) {
        case "newline":
          this.onKeyLine = false;
          if (it.value) {
            const end = "end" in it.value ? it.value.end : void 0;
            const last = Array.isArray(end) ? end[end.length - 1] : void 0;
            if ((last == null ? void 0 : last.type) === "comment")
              end == null ? void 0 : end.push(this.sourceToken);
            else
              map2.items.push({ start: [this.sourceToken] });
          } else if (it.sep) {
            it.sep.push(this.sourceToken);
          } else {
            it.start.push(this.sourceToken);
          }
          return;
        case "space":
        case "comment":
          if (it.value) {
            map2.items.push({ start: [this.sourceToken] });
          } else if (it.sep) {
            it.sep.push(this.sourceToken);
          } else {
            if (this.atIndentedComment(it.start, map2.indent)) {
              const prev = map2.items[map2.items.length - 2];
              const end = (_a2 = prev == null ? void 0 : prev.value) == null ? void 0 : _a2.end;
              if (Array.isArray(end)) {
                arrayPushArray(end, it.start);
                end.push(this.sourceToken);
                map2.items.pop();
                return;
              }
            }
            it.start.push(this.sourceToken);
          }
          return;
      }
      if (this.indent >= map2.indent) {
        const atMapIndent = !this.onKeyLine && this.indent === map2.indent;
        const atNextItem = atMapIndent && (it.sep || it.explicitKey) && this.type !== "seq-item-ind";
        let start = [];
        if (atNextItem && it.sep && !it.value) {
          const nl = [];
          for (let i = 0; i < it.sep.length; ++i) {
            const st = it.sep[i];
            switch (st.type) {
              case "newline":
                nl.push(i);
                break;
              case "space":
                break;
              case "comment":
                if (st.indent > map2.indent)
                  nl.length = 0;
                break;
              default:
                nl.length = 0;
            }
          }
          if (nl.length >= 2)
            start = it.sep.splice(nl[1]);
        }
        switch (this.type) {
          case "anchor":
          case "tag":
            if (atNextItem || it.value) {
              start.push(this.sourceToken);
              map2.items.push({ start });
              this.onKeyLine = true;
            } else if (it.sep) {
              it.sep.push(this.sourceToken);
            } else {
              it.start.push(this.sourceToken);
            }
            return;
          case "explicit-key-ind":
            if (!it.sep && !it.explicitKey) {
              it.start.push(this.sourceToken);
              it.explicitKey = true;
            } else if (atNextItem || it.value) {
              start.push(this.sourceToken);
              map2.items.push({ start, explicitKey: true });
            } else {
              this.stack.push({
                type: "block-map",
                offset: this.offset,
                indent: this.indent,
                items: [{ start: [this.sourceToken], explicitKey: true }]
              });
            }
            this.onKeyLine = true;
            return;
          case "map-value-ind":
            if (it.explicitKey) {
              if (!it.sep) {
                if (includesToken(it.start, "newline")) {
                  Object.assign(it, { key: null, sep: [this.sourceToken] });
                } else {
                  const start2 = getFirstKeyStartProps(it.start);
                  this.stack.push({
                    type: "block-map",
                    offset: this.offset,
                    indent: this.indent,
                    items: [{ start: start2, key: null, sep: [this.sourceToken] }]
                  });
                }
              } else if (it.value) {
                map2.items.push({ start: [], key: null, sep: [this.sourceToken] });
              } else if (includesToken(it.sep, "map-value-ind")) {
                this.stack.push({
                  type: "block-map",
                  offset: this.offset,
                  indent: this.indent,
                  items: [{ start, key: null, sep: [this.sourceToken] }]
                });
              } else if (isFlowToken(it.key) && !includesToken(it.sep, "newline")) {
                const start2 = getFirstKeyStartProps(it.start);
                const key = it.key;
                const sep = it.sep;
                sep.push(this.sourceToken);
                delete it.key;
                delete it.sep;
                this.stack.push({
                  type: "block-map",
                  offset: this.offset,
                  indent: this.indent,
                  items: [{ start: start2, key, sep }]
                });
              } else if (start.length > 0) {
                it.sep = it.sep.concat(start, this.sourceToken);
              } else {
                it.sep.push(this.sourceToken);
              }
            } else {
              if (!it.sep) {
                Object.assign(it, { key: null, sep: [this.sourceToken] });
              } else if (it.value || atNextItem) {
                map2.items.push({ start, key: null, sep: [this.sourceToken] });
              } else if (includesToken(it.sep, "map-value-ind")) {
                this.stack.push({
                  type: "block-map",
                  offset: this.offset,
                  indent: this.indent,
                  items: [{ start: [], key: null, sep: [this.sourceToken] }]
                });
              } else {
                it.sep.push(this.sourceToken);
              }
            }
            this.onKeyLine = true;
            return;
          case "alias":
          case "scalar":
          case "single-quoted-scalar":
          case "double-quoted-scalar": {
            const fs = this.flowScalar(this.type);
            if (atNextItem || it.value) {
              map2.items.push({ start, key: fs, sep: [] });
              this.onKeyLine = true;
            } else if (it.sep) {
              this.stack.push(fs);
            } else {
              Object.assign(it, { key: fs, sep: [] });
              this.onKeyLine = true;
            }
            return;
          }
          default: {
            const bv = this.startBlockValue(map2);
            if (bv) {
              if (bv.type === "block-seq") {
                if (!it.explicitKey && it.sep && !includesToken(it.sep, "newline")) {
                  yield* this.pop({
                    type: "error",
                    offset: this.offset,
                    message: "Unexpected block-seq-ind on same line with key",
                    source: this.source
                  });
                  return;
                }
              } else if (atMapIndent) {
                map2.items.push({ start });
              }
              this.stack.push(bv);
              return;
            }
          }
        }
      }
      yield* this.pop();
      yield* this.step();
    }
    *blockSequence(seq2) {
      var _a2;
      const it = seq2.items[seq2.items.length - 1];
      switch (this.type) {
        case "newline":
          if (it.value) {
            const end = "end" in it.value ? it.value.end : void 0;
            const last = Array.isArray(end) ? end[end.length - 1] : void 0;
            if ((last == null ? void 0 : last.type) === "comment")
              end == null ? void 0 : end.push(this.sourceToken);
            else
              seq2.items.push({ start: [this.sourceToken] });
          } else
            it.start.push(this.sourceToken);
          return;
        case "space":
        case "comment":
          if (it.value)
            seq2.items.push({ start: [this.sourceToken] });
          else {
            if (this.atIndentedComment(it.start, seq2.indent)) {
              const prev = seq2.items[seq2.items.length - 2];
              const end = (_a2 = prev == null ? void 0 : prev.value) == null ? void 0 : _a2.end;
              if (Array.isArray(end)) {
                arrayPushArray(end, it.start);
                end.push(this.sourceToken);
                seq2.items.pop();
                return;
              }
            }
            it.start.push(this.sourceToken);
          }
          return;
        case "anchor":
        case "tag":
          if (it.value || this.indent <= seq2.indent)
            break;
          it.start.push(this.sourceToken);
          return;
        case "seq-item-ind":
          if (this.indent !== seq2.indent)
            break;
          if (it.value || includesToken(it.start, "seq-item-ind"))
            seq2.items.push({ start: [this.sourceToken] });
          else
            it.start.push(this.sourceToken);
          return;
      }
      if (this.indent > seq2.indent) {
        const bv = this.startBlockValue(seq2);
        if (bv) {
          this.stack.push(bv);
          return;
        }
      }
      yield* this.pop();
      yield* this.step();
    }
    *flowCollection(fc) {
      const it = fc.items[fc.items.length - 1];
      if (this.type === "flow-error-end") {
        let top;
        do {
          yield* this.pop();
          top = this.peek(1);
        } while ((top == null ? void 0 : top.type) === "flow-collection");
      } else if (fc.end.length === 0) {
        switch (this.type) {
          case "comma":
          case "explicit-key-ind":
            if (!it || it.sep)
              fc.items.push({ start: [this.sourceToken] });
            else
              it.start.push(this.sourceToken);
            return;
          case "map-value-ind":
            if (!it || it.value)
              fc.items.push({ start: [], key: null, sep: [this.sourceToken] });
            else if (it.sep)
              it.sep.push(this.sourceToken);
            else
              Object.assign(it, { key: null, sep: [this.sourceToken] });
            return;
          case "space":
          case "comment":
          case "newline":
          case "anchor":
          case "tag":
            if (!it || it.value)
              fc.items.push({ start: [this.sourceToken] });
            else if (it.sep)
              it.sep.push(this.sourceToken);
            else
              it.start.push(this.sourceToken);
            return;
          case "alias":
          case "scalar":
          case "single-quoted-scalar":
          case "double-quoted-scalar": {
            const fs = this.flowScalar(this.type);
            if (!it || it.value)
              fc.items.push({ start: [], key: fs, sep: [] });
            else if (it.sep)
              this.stack.push(fs);
            else
              Object.assign(it, { key: fs, sep: [] });
            return;
          }
          case "flow-map-end":
          case "flow-seq-end":
            fc.end.push(this.sourceToken);
            return;
        }
        const bv = this.startBlockValue(fc);
        if (bv)
          this.stack.push(bv);
        else {
          yield* this.pop();
          yield* this.step();
        }
      } else {
        const parent = this.peek(2);
        if (parent.type === "block-map" && (this.type === "map-value-ind" && parent.indent === fc.indent || this.type === "newline" && !parent.items[parent.items.length - 1].sep)) {
          yield* this.pop();
          yield* this.step();
        } else if (this.type === "map-value-ind" && parent.type !== "flow-collection") {
          const prev = getPrevProps(parent);
          const start = getFirstKeyStartProps(prev);
          fixFlowSeqItems(fc);
          const sep = fc.end.splice(1, fc.end.length);
          sep.push(this.sourceToken);
          const map2 = {
            type: "block-map",
            offset: fc.offset,
            indent: fc.indent,
            items: [{ start, key: fc, sep }]
          };
          this.onKeyLine = true;
          this.stack[this.stack.length - 1] = map2;
        } else {
          yield* this.lineEnd(fc);
        }
      }
    }
    flowScalar(type2) {
      if (this.onNewLine) {
        let nl = this.source.indexOf("\n") + 1;
        while (nl !== 0) {
          this.onNewLine(this.offset + nl);
          nl = this.source.indexOf("\n", nl) + 1;
        }
      }
      return {
        type: type2,
        offset: this.offset,
        indent: this.indent,
        source: this.source
      };
    }
    startBlockValue(parent) {
      switch (this.type) {
        case "alias":
        case "scalar":
        case "single-quoted-scalar":
        case "double-quoted-scalar":
          return this.flowScalar(this.type);
        case "block-scalar-header":
          return {
            type: "block-scalar",
            offset: this.offset,
            indent: this.indent,
            props: [this.sourceToken],
            source: ""
          };
        case "flow-map-start":
        case "flow-seq-start":
          return {
            type: "flow-collection",
            offset: this.offset,
            indent: this.indent,
            start: this.sourceToken,
            items: [],
            end: []
          };
        case "seq-item-ind":
          return {
            type: "block-seq",
            offset: this.offset,
            indent: this.indent,
            items: [{ start: [this.sourceToken] }]
          };
        case "explicit-key-ind": {
          this.onKeyLine = true;
          const prev = getPrevProps(parent);
          const start = getFirstKeyStartProps(prev);
          start.push(this.sourceToken);
          return {
            type: "block-map",
            offset: this.offset,
            indent: this.indent,
            items: [{ start, explicitKey: true }]
          };
        }
        case "map-value-ind": {
          this.onKeyLine = true;
          const prev = getPrevProps(parent);
          const start = getFirstKeyStartProps(prev);
          return {
            type: "block-map",
            offset: this.offset,
            indent: this.indent,
            items: [{ start, key: null, sep: [this.sourceToken] }]
          };
        }
      }
      return null;
    }
    atIndentedComment(start, indent) {
      if (this.type !== "comment")
        return false;
      if (this.indent <= indent)
        return false;
      return start.every((st) => st.type === "newline" || st.type === "space");
    }
    *documentEnd(docEnd) {
      if (this.type !== "doc-mode") {
        if (docEnd.end)
          docEnd.end.push(this.sourceToken);
        else
          docEnd.end = [this.sourceToken];
        if (this.type === "newline")
          yield* this.pop();
      }
    }
    *lineEnd(token) {
      switch (this.type) {
        case "comma":
        case "doc-start":
        case "doc-end":
        case "flow-seq-end":
        case "flow-map-end":
        case "map-value-ind":
          yield* this.pop();
          yield* this.step();
          break;
        case "newline":
          this.onKeyLine = false;
        // fallthrough
        case "space":
        case "comment":
        default:
          if (token.end)
            token.end.push(this.sourceToken);
          else
            token.end = [this.sourceToken];
          if (this.type === "newline")
            yield* this.pop();
      }
    }
  }
  parser.Parser = Parser;
  return parser;
}
var publicApi = {};
var hasRequiredPublicApi;
function requirePublicApi() {
  if (hasRequiredPublicApi) return publicApi;
  hasRequiredPublicApi = 1;
  var composer2 = requireComposer();
  var Document2 = requireDocument();
  var errors2 = requireErrors();
  var log2 = requireLog();
  var identity2 = requireIdentity();
  var lineCounter2 = requireLineCounter();
  var parser2 = requireParser();
  function parseOptions(options) {
    const prettyErrors = options.prettyErrors !== false;
    const lineCounter$1 = options.lineCounter || prettyErrors && new lineCounter2.LineCounter() || null;
    return { lineCounter: lineCounter$1, prettyErrors };
  }
  function parseAllDocuments(source, options = {}) {
    const { lineCounter: lineCounter3, prettyErrors } = parseOptions(options);
    const parser$1 = new parser2.Parser(lineCounter3 == null ? void 0 : lineCounter3.addNewLine);
    const composer$1 = new composer2.Composer(options);
    const docs = Array.from(composer$1.compose(parser$1.parse(source)));
    if (prettyErrors && lineCounter3)
      for (const doc of docs) {
        doc.errors.forEach(errors2.prettifyError(source, lineCounter3));
        doc.warnings.forEach(errors2.prettifyError(source, lineCounter3));
      }
    if (docs.length > 0)
      return docs;
    return Object.assign([], { empty: true }, composer$1.streamInfo());
  }
  function parseDocument(source, options = {}) {
    const { lineCounter: lineCounter3, prettyErrors } = parseOptions(options);
    const parser$1 = new parser2.Parser(lineCounter3 == null ? void 0 : lineCounter3.addNewLine);
    const composer$1 = new composer2.Composer(options);
    let doc = null;
    for (const _doc of composer$1.compose(parser$1.parse(source), true, source.length)) {
      if (!doc)
        doc = _doc;
      else if (doc.options.logLevel !== "silent") {
        doc.errors.push(new errors2.YAMLParseError(_doc.range.slice(0, 2), "MULTIPLE_DOCS", "Source contains multiple documents; please use YAML.parseAllDocuments()"));
        break;
      }
    }
    if (prettyErrors && lineCounter3) {
      doc.errors.forEach(errors2.prettifyError(source, lineCounter3));
      doc.warnings.forEach(errors2.prettifyError(source, lineCounter3));
    }
    return doc;
  }
  function parse(src, reviver, options) {
    let _reviver = void 0;
    if (typeof reviver === "function") {
      _reviver = reviver;
    } else if (options === void 0 && reviver && typeof reviver === "object") {
      options = reviver;
    }
    const doc = parseDocument(src, options);
    if (!doc)
      return null;
    doc.warnings.forEach((warning) => log2.warn(doc.options.logLevel, warning));
    if (doc.errors.length > 0) {
      if (doc.options.logLevel !== "silent")
        throw doc.errors[0];
      else
        doc.errors = [];
    }
    return doc.toJS(Object.assign({ reviver: _reviver }, options));
  }
  function stringify2(value, replacer, options) {
    let _replacer = null;
    if (typeof replacer === "function" || Array.isArray(replacer)) {
      _replacer = replacer;
    } else if (options === void 0 && replacer) {
      options = replacer;
    }
    if (typeof options === "string")
      options = options.length;
    if (typeof options === "number") {
      const indent = Math.round(options);
      options = indent < 1 ? void 0 : indent > 8 ? { indent: 8 } : { indent };
    }
    if (value === void 0) {
      const { keepUndefined } = options ?? replacer ?? {};
      if (!keepUndefined)
        return void 0;
    }
    if (identity2.isDocument(value) && !_replacer)
      return value.toString(options);
    return new Document2.Document(value, _replacer, options).toString(options);
  }
  publicApi.parse = parse;
  publicApi.parseAllDocuments = parseAllDocuments;
  publicApi.parseDocument = parseDocument;
  publicApi.stringify = stringify2;
  return publicApi;
}
var hasRequiredDist;
function requireDist() {
  if (hasRequiredDist) return dist;
  hasRequiredDist = 1;
  var composer2 = requireComposer();
  var Document2 = requireDocument();
  var Schema2 = requireSchema();
  var errors2 = requireErrors();
  var Alias2 = requireAlias();
  var identity2 = requireIdentity();
  var Pair2 = requirePair();
  var Scalar2 = requireScalar();
  var YAMLMap2 = requireYAMLMap();
  var YAMLSeq2 = requireYAMLSeq();
  var cst2 = requireCst();
  var lexer2 = requireLexer();
  var lineCounter2 = requireLineCounter();
  var parser2 = requireParser();
  var publicApi2 = requirePublicApi();
  var visit2 = requireVisit();
  dist.Composer = composer2.Composer;
  dist.Document = Document2.Document;
  dist.Schema = Schema2.Schema;
  dist.YAMLError = errors2.YAMLError;
  dist.YAMLParseError = errors2.YAMLParseError;
  dist.YAMLWarning = errors2.YAMLWarning;
  dist.Alias = Alias2.Alias;
  dist.isAlias = identity2.isAlias;
  dist.isCollection = identity2.isCollection;
  dist.isDocument = identity2.isDocument;
  dist.isMap = identity2.isMap;
  dist.isNode = identity2.isNode;
  dist.isPair = identity2.isPair;
  dist.isScalar = identity2.isScalar;
  dist.isSeq = identity2.isSeq;
  dist.Pair = Pair2.Pair;
  dist.Scalar = Scalar2.Scalar;
  dist.YAMLMap = YAMLMap2.YAMLMap;
  dist.YAMLSeq = YAMLSeq2.YAMLSeq;
  dist.CST = cst2;
  dist.Lexer = lexer2.Lexer;
  dist.LineCounter = lineCounter2.LineCounter;
  dist.Parser = parser2.Parser;
  dist.parse = publicApi2.parse;
  dist.parseAllDocuments = publicApi2.parseAllDocuments;
  dist.parseDocument = publicApi2.parseDocument;
  dist.stringify = publicApi2.stringify;
  dist.visit = visit2.visit;
  dist.visitAsync = visit2.visitAsync;
  return dist;
}
var distExports = requireDist();
class UnsafeImportError extends Error {
  constructor(message) {
    super(message);
    this.name = "UnsafeImportError";
  }
}
class UnsupportedVersionError extends Error {
  constructor(version2, raw) {
    super(`Unsupported RCP schemaVersion "${version2}"; expected major 0 (0.1.0). Export the preserved original to round-trip.`);
    this.version = version2;
    this.raw = raw;
    this.name = "UnsupportedVersionError";
  }
}
function stableClone(value) {
  return structuredClone(value);
}
function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (value && typeof value === "object") {
    const out = {};
    for (const key of Object.keys(value).sort()) out[key] = sortKeys(value[key]);
    return out;
  }
  return value;
}
function canonicalJson(doc) {
  return JSON.stringify(sortKeys(doc));
}
function parseYamlSafe(text2) {
  const bytes = new TextEncoder().encode(text2).byteLength;
  if (bytes > MAX_DOCUMENT_BYTES) throw new UnsafeImportError(`Input exceeds 5MB limit (${bytes} bytes)`);
  let doc;
  try {
    doc = distExports.parseDocument(text2, { version: "1.2", strict: true, uniqueKeys: true });
  } catch (e) {
    throw new UnsafeImportError(`Invalid YAML syntax: ${e.message}`);
  }
  if (doc.errors.length) throw new UnsafeImportError(doc.errors.map((e) => e.message).join("; "));
  const SAFE_YAML_TAGS2 = /* @__PURE__ */ new Set([
    "!",
    "tag:yaml.org,2002:str",
    "tag:yaml.org,2002:int",
    "tag:yaml.org,2002:float",
    "tag:yaml.org,2002:bool",
    "tag:yaml.org,2002:null",
    "tag:yaml.org,2002:seq",
    "tag:yaml.org,2002:map"
  ]);
  let customTag = null;
  distExports.visit(doc, {
    Node(_key, node) {
      if (distExports.isNode(node) && node.tag && !SAFE_YAML_TAGS2.has(node.tag)) {
        customTag = node.tag;
        return distExports.visit.BREAK;
      }
      return void 0;
    }
  });
  if (customTag) throw new UnsafeImportError(`Custom or unsafe YAML tags are forbidden: ${customTag}`);
  let astDepth = 0;
  function measure(n, depth) {
    astDepth = Math.max(astDepth, depth);
    if (astDepth > 40) return;
    if (distExports.isMap(n)) for (const item of n.items) measure(item.value, depth + 1);
    else if (distExports.isSeq(n)) for (const item of n.items) measure(item, depth + 1);
  }
  measure(doc.contents, 1);
  if (astDepth > 40) throw new UnsafeImportError(`YAML structure depth exceeds 40 (got >${astDepth})`);
  let value;
  try {
    value = doc.toJS({ maxAliasCount: 50, mapAsMap: false });
  } catch (e) {
    throw new UnsafeImportError(`YAML alias/materialization limit exceeded: ${e.message}`);
  }
  let expanded;
  try {
    expanded = JSON.stringify(value);
  } catch (e) {
    throw new UnsafeImportError(`Invalid YAML reference graph: ${e.message}`);
  }
  if (new TextEncoder().encode(expanded).byteLength > MAX_DOCUMENT_BYTES) throw new UnsafeImportError("Expanded YAML exceeds 5MB limit");
  value = JSON.parse(expanded);
  const unsafe = findUnsafeValue(value, 40);
  if (unsafe) throw new UnsafeImportError(unsafe);
  return value;
}
function serializeYaml(doc) {
  return distExports.stringify(doc, { version: "1.2", lineWidth: 100, sortMapEntries: true });
}
function exportMarkdown(doc) {
  const visible = Object.values(doc.nodes).filter((n) => !n.hidden).sort((a, b) => a.z - b.z);
  const lines = [
    `# ${doc.title}`,
    "",
    `> Rivulet Canvas \`${doc.schemaVersion}\` · document \`${doc.id}\` · revision ${doc.revision} · ${visible.length} objects`,
    "",
    "## Objects",
    ""
  ];
  for (const node of visible.slice(0, 500)) {
    const label = typeof node.props.label === "string" ? node.props.label : typeof node.props.text === "string" ? node.props.text : node.type;
    const clean = label.replace(/\s+/g, " ").slice(0, 160);
    lines.push(`- \`${node.id}\` **${clean}** (${node.type}) at (${Math.round(node.transform.x)}, ${Math.round(node.transform.y)})`);
  }
  if (visible.length > 500) lines.push(`- … and ${visible.length - 500} more objects`);
  const annotations = Object.values(doc.annotations).filter((a) => !a.resolved);
  if (annotations.length) {
    lines.push("", "## Open annotations", "");
    for (const a of annotations.slice(0, 200)) {
      lines.push(`- ${a.text.replace(/\s+/g, " ").slice(0, 240)} (author: ${a.authorId}${a.targetId ? `, target: \`${a.targetId}\`` : a.originalTargetId ? `, orphaned from \`${a.originalTargetId}\`` : ""})`);
    }
  }
  lines.push("", "## Canonical document (Rivulet Canvas YAML)", "", "```rivulet-canvas", serializeYaml(doc).trimEnd(), "```", "");
  return lines.join("\n");
}
function extractImportPayload(text2) {
  if (typeof text2 !== "string" || text2.length === 0) throw new UnsafeImportError("Import input is empty");
  const bytes = new TextEncoder().encode(text2).byteLength;
  if (bytes > MAX_DOCUMENT_BYTES) throw new UnsafeImportError(`Input exceeds 5MB limit (${bytes} bytes)`);
  const trimmedInput = text2.trim();
  const tokenMatch = !trimmedInput.startsWith("{") && !trimmedInput.startsWith("[") ? text2.match(/RCPCTX1:([A-Za-z0-9_-]+)/) : null;
  if (tokenMatch) {
    try {
      const token = tokenMatch[1];
      const padded = token.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - token.length % 4) % 4);
      const binary2 = atob(padded);
      const bytes2 = new Uint8Array(binary2.length);
      for (let i = 0; i < binary2.length; i++) bytes2[i] = binary2.charCodeAt(i);
      const jsonText = new TextDecoder().decode(bytes2);
      if (new TextEncoder().encode(jsonText).byteLength > MAX_DOCUMENT_BYTES) throw new UnsafeImportError("Decoded context token exceeds 5MB limit");
      const parsed = JSON.parse(jsonText);
      const unsafe = findUnsafeValue(parsed, 40);
      if (unsafe) throw new UnsafeImportError(unsafe);
      return { format: "json", payload: parsed };
    } catch (e) {
      if (e instanceof UnsafeImportError) throw e;
      throw new UnsafeImportError(`Invalid portable context token: ${e.message}`);
    }
  }
  const fenced = text2.match(/```rivulet-canvas[^\n]*\n([\s\S]*?)\n```/) ?? text2.match(/```(?:yaml|yml|json)\n([\s\S]*?)\n```/);
  const candidate = fenced ? fenced[1] : text2.trim();
  const trimmed = candidate.trim();
  if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
    try {
      const parsed = JSON.parse(trimmed);
      const unsafe = findUnsafeValue(parsed, 40);
      if (unsafe) throw new UnsafeImportError(unsafe);
      return { format: "json", payload: parsed };
    } catch (e) {
      if (e instanceof UnsafeImportError) throw e;
      throw new UnsafeImportError(`Invalid JSON: ${e.message}`);
    }
  }
  return { format: "yaml", payload: parseYamlSafe(candidate) };
}
const migrations = [
  {
    from: "0.0.0",
    to: "0.1.0",
    migrate: (input) => ({ ...input, schemaVersion: "0.1.0" })
  }
];
function migrateDocument(raw, options) {
  if (!raw || typeof raw !== "object") throw new UnsafeImportError("Root document must be a mapping/object");
  const version2 = raw.schemaVersion;
  if (typeof version2 !== "string") throw new UnsafeImportError("schemaVersion is required");
  const major = Number(version2.split(".")[0]);
  if (!Number.isInteger(major) || major !== 0) throw new UnsupportedVersionError(version2, stableClone(raw));
  const backup = stableClone(raw);
  let current2 = stableClone(raw);
  const applied = [];
  const targetVersion = options && options.targetVersion || SCHEMA_VERSION;
  let guard = 0;
  while (current2.schemaVersion !== targetVersion && guard++ < 20) {
    const step = migrations.find((m) => m.from === current2.schemaVersion);
    if (!step) throw new UnsupportedVersionError(current2.schemaVersion, backup);
    const next2 = step.migrate(stableClone(current2));
    if (JSON.stringify(next2) === JSON.stringify(current2) && step.from === step.to) throw new Error("Migration cycle");
    current2 = next2;
    applied.push(`${step.from}->${step.to}`);
  }
  if (current2.schemaVersion !== SCHEMA_VERSION) throw new UnsupportedVersionError(current2.schemaVersion, backup);
  assertValidDocument(current2, options);
  return { document: current2, backup, applied };
}
function parseAndValidateImport(text2, options) {
  const { payload } = extractImportPayload(text2);
  const migrated = migrateDocument(payload, options);
  return { document: migrated.document, applied: migrated.applied };
}
function createEmptyDocument(title2, id2 = `doc-${Math.random().toString(36).slice(2, 10)}`) {
  const docId = ID_PATTERN.test(id2) ? id2 : `doc-${Math.random().toString(36).slice(2, 10)}`;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  return {
    schemaVersion: "0.1.0",
    id: docId,
    title: title2,
    revision: 0,
    nodes: {},
    edges: {},
    variables: {},
    computations: {},
    annotations: {},
    assets: {},
    sources: {},
    theme: { preset: "mist", overrides: {} },
    metadata: { createdAt: now, updatedAt: now }
  };
}
const coordinate = { type: "number", minimum: -1e4, maximum: 1e4 };
const color = { type: "string", pattern: "^(ink|muted|teal|blue|orange|purple|grid|none|#[0-9a-fA-F]{6})$" };
const point = { type: "array", items: coordinate, minItems: 2, maxItems: 2 };
const common$1 = {
  fill: color,
  stroke: color,
  strokeWidth: { type: "number", minimum: 0, maximum: 20 },
  opacity: { type: "number", minimum: 0, maximum: 1 },
  dash: { type: "boolean" },
  arrow: { type: "boolean" }
};
const shape = (type2, fields, required2) => ({
  type: "object",
  additionalProperties: false,
  properties: { type: { const: type2 }, ...common$1, ...fields },
  required: ["type", ...required2]
});
const VECTOR_SCENE_SCHEMA = {
  type: "object",
  additionalProperties: false,
  required: ["width", "height", "elements"],
  properties: {
    width: { type: "number", minimum: 40, maximum: 4e3 },
    height: { type: "number", minimum: 40, maximum: 4e3 },
    elements: { type: "array", maxItems: 400, items: { oneOf: [
      shape("path", { d: { type: "string", minLength: 2, maxLength: 8192, pattern: "^[Mm][MmLlHhVvCcSsQqTtAaZz0-9+.,\\s-]+$" } }, ["d"]),
      shape("line", {
        x1: coordinate,
        y1: coordinate,
        x2: coordinate,
        y2: coordinate,
        weightIndex: { type: "integer", minimum: 0, maximum: 199 }
      }, ["x1", "y1", "x2", "y2"]),
      shape("rect", { x: coordinate, y: coordinate, width: { type: "number", minimum: 0, maximum: 1e4 }, height: { type: "number", minimum: 0, maximum: 1e4 }, radius: { type: "number", minimum: 0, maximum: 1e3 } }, ["x", "y", "width", "height"]),
      shape("ellipse", { cx: coordinate, cy: coordinate, rx: { type: "number", minimum: 0, maximum: 1e4 }, ry: { type: "number", minimum: 0, maximum: 1e4 } }, ["cx", "cy", "rx", "ry"]),
      shape("mesh", {
        points: { type: "array", items: point, minItems: 9, maxItems: 9 },
        rows: { type: "integer", minimum: 1, maximum: 30 },
        cols: { type: "integer", minimum: 1, maximum: 30 }
      }, ["points", "rows", "cols"]),
      shape("text", {
        x: coordinate,
        y: coordinate,
        text: { type: "string", maxLength: 500 },
        fontSize: { type: "number", minimum: 8, maximum: 96 },
        anchor: { enum: ["start", "middle", "end"] }
      }, ["x", "y", "text"])
    ] } }
  }
};
class ExpressionError extends Error {
  constructor(message, code2 = "EXPRESSION_ERROR") {
    super(message);
    this.code = code2;
    this.name = "ExpressionError";
  }
}
const FORBIDDEN_IDENTIFIERS = /* @__PURE__ */ new Set(["eval", "Function", "import", "require", "constructor", "prototype", "__proto__", "window", "globalThis", "process", "this", "NaN", "Infinity"]);
function tokenize$1(source) {
  if (source.length > 8192) throw new ExpressionError("Expression exceeds 8192 character limit", "EXPR_TOO_LONG");
  const tokens = [];
  let i = 0;
  while (i < source.length) {
    const ch = source[i];
    if (/\s/.test(ch)) {
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      const quote = ch;
      let value = "";
      i++;
      let closed = false;
      while (i < source.length) {
        const c = source[i++];
        if (c === quote) {
          closed = true;
          break;
        }
        if (c === "\\") {
          const esc = source[i++];
          if (esc === "n") value += "\n";
          else if (esc === "t") value += "	";
          else if (esc === "r") value += "\r";
          else if (esc === '"' || esc === "'" || esc === "\\") value += esc;
          else throw new ExpressionError(`Unsupported escape sequence \\${esc}`, "INVALID_ESCAPE");
        } else value += c;
      }
      if (!closed) throw new ExpressionError("Unterminated string literal");
      tokens.push({ type: "str", value });
      continue;
    }
    if (/\d/.test(ch) || ch === "." && /\d/.test(source[i + 1] ?? "")) {
      const start = i;
      while (i < source.length && /[\d.eE+-]/.test(source[i])) {
        if ((source[i] === "+" || source[i] === "-") && !/[eE]/.test(source[i - 1])) break;
        i++;
      }
      const raw = source.slice(start, i);
      const num2 = Number(raw);
      if (!Number.isFinite(num2)) throw new ExpressionError(`Invalid numeric literal "${raw}"`);
      tokens.push({ type: "num", value: num2 });
      continue;
    }
    if (/[A-Za-z_]/.test(ch)) {
      const start = i;
      while (i < source.length && /[A-Za-z0-9_]/.test(source[i])) i++;
      const word = source.slice(start, i);
      if (DANGEROUS_KEYS.has(word) || FORBIDDEN_IDENTIFIERS.has(word) || word.startsWith("__")) {
        throw new ExpressionError(`Identifier "${word}" is forbidden by sandbox policy`, "FORBIDDEN_IDENTIFIER");
      }
      tokens.push({ type: "ident", value: word });
      continue;
    }
    const two = source.slice(i, i + 2);
    if (["<=", ">=", "==", "!=", "&&", "||", "**"].includes(two)) {
      tokens.push({ type: "op", value: two === "**" ? "^" : two });
      i += 2;
      continue;
    }
    if ("+-*/^%<>=!?:".includes(ch)) {
      if (ch === "=" && source[i + 1] !== "=") throw new ExpressionError('Assignment "=" is not allowed; use "==" for comparison');
      tokens.push({ type: "op", value: ch });
      i++;
      continue;
    }
    if ("(),[].".includes(ch)) {
      tokens.push({ type: "punct", value: ch });
      i++;
      continue;
    }
    throw new ExpressionError(`Unexpected character "${ch}" in expression`);
  }
  return tokens;
}
const FUNCTION_NAMES = /* @__PURE__ */ new Set([
  "sin",
  "cos",
  "tan",
  "asin",
  "acos",
  "atan",
  "atan2",
  "sqrt",
  "abs",
  "exp",
  "ln",
  "log",
  "log10",
  "pow",
  "floor",
  "ceil",
  "round",
  "min",
  "max",
  "clamp",
  "lerp",
  "hypot",
  "sigmoid",
  "relu",
  "vec",
  "dot",
  "length",
  "normalize",
  "range",
  "sum",
  "mean",
  "first",
  "last"
]);
const DEFAULT_LIMITS = { maxDepth: 32, maxNodes: 512, maxArrayItems: 1024 };
function parseExpression(source, limits = {}) {
  const lim = { ...DEFAULT_LIMITS, ...limits };
  const tokens = tokenize$1(source);
  let pos = 0;
  let count = 0;
  const peek2 = () => tokens[pos] ?? { type: "op", value: "\0" };
  const consume = () => tokens[pos++];
  const matchOp = (val) => {
    const t = peek2();
    if (t.value === val) {
      pos++;
      return true;
    }
    return false;
  };
  function node(n, depth) {
    count++;
    if (count > lim.maxNodes) throw new ExpressionError(`AST node limit exceeded (${lim.maxNodes})`, "AST_LIMIT");
    if (depth > lim.maxDepth) throw new ExpressionError(`AST depth exceeds ${lim.maxDepth}`, "AST_LIMIT");
    return n;
  }
  function parsePrimary(depth) {
    const t = peek2();
    if (t.type === "num") {
      consume();
      return node({ kind: "lit", value: t.value }, depth);
    }
    if (t.type === "str") {
      consume();
      return node({ kind: "lit", value: t.value }, depth);
    }
    if (t.type === "ident") {
      consume();
      if (t.value === "true") return node({ kind: "lit", value: true }, depth);
      if (t.value === "false") return node({ kind: "lit", value: false }, depth);
      if (matchOp("(")) {
        if (!FUNCTION_NAMES.has(t.value)) throw new ExpressionError(`Function "${t.value}" is not in the whitelist`, "UNAUTHORIZED_FUNCTION");
        const args = [];
        if (!matchOp(")")) {
          do {
            args.push(parseExpressionInner(depth + 1));
          } while (matchOp(","));
          if (!matchOp(")")) throw new ExpressionError('Expected ")" after function arguments');
        }
        return node({ kind: "call", name: t.value, args }, depth);
      }
      if (["and", "or", "not", "in", "new", "while", "for", "function"].includes(t.value)) {
        throw new ExpressionError(`Unexpected keyword "${t.value}"`);
      }
      return parsePostfix(node({ kind: "var", name: t.value }, depth), depth);
    }
    if (t.type === "punct" && t.value === "(") {
      consume();
      const inner = parseExpressionInner(depth + 1);
      if (!matchOp(")")) throw new ExpressionError('Missing closing ")"');
      return inner;
    }
    if (t.type === "punct" && t.value === "[") {
      consume();
      const items2 = [];
      if (!matchOp("]")) {
        do {
          if (items2.length >= lim.maxArrayItems) throw new ExpressionError("Array literal item limit exceeded");
          items2.push(parseExpressionInner(depth + 1));
        } while (matchOp(","));
        if (!matchOp("]")) throw new ExpressionError('Missing closing "]"');
      }
      return node({ kind: "array", items: items2 }, depth);
    }
    throw new ExpressionError(`Unexpected token "${t.value}"`);
  }
  function parsePostfix(base, depth) {
    let cur = base;
    for (; ; ) {
      if (matchOp(".")) {
        const field = consume();
        if (field.type !== "ident" || field.value !== "x" && field.value !== "y") {
          throw new ExpressionError(`Only .x and .y vector fields are allowed (got "${field.value}")`, "PROPERTY_ACCESS_DENIED");
        }
        cur = node({ kind: "field", target: cur, field: field.value }, depth + 1);
      } else if (matchOp("[")) {
        const index = parseExpressionInner(depth + 1);
        if (index.kind === "lit" && typeof index.value === "string") {
          throw new ExpressionError("String property indexing is forbidden", "PROPERTY_ACCESS_DENIED");
        }
        if (!matchOp("]")) throw new ExpressionError('Missing closing "]" for index');
        cur = node({ kind: "index", target: cur, index }, depth + 1);
      } else {
        break;
      }
    }
    return cur;
  }
  function parseUnary(depth) {
    if (matchOp("-") || matchOp("+") || matchOp("!") || matchOp("not")) {
      const t = tokens[pos - 1];
      const op = String(t.value);
      return node({ kind: "unary", op: op === "not" ? "!" : op, arg: parseUnary(depth + 1) }, depth);
    }
    return parsePower(depth);
  }
  function parsePower(depth) {
    const left = parsePrimary(depth);
    if (matchOp("^")) {
      const right = parseUnary(depth + 1);
      return node({ kind: "binary", op: "^", left, right }, depth);
    }
    return left;
  }
  function parseBinary(minPrec, depth) {
    let left = parseUnary(depth);
    const prec = {
      "||": 1,
      or: 1,
      "&&": 2,
      and: 2,
      "==": 3,
      "!=": 3,
      "<": 4,
      "<=": 4,
      ">": 4,
      ">=": 4,
      "+": 5,
      "-": 5,
      "*": 6,
      "/": 6,
      "%": 6
    };
    for (; ; ) {
      const t = peek2();
      const op = String(t.value);
      const p = t.type === "op" || t.type === "ident" ? prec[op] : void 0;
      if (p === void 0 || p < minPrec) break;
      consume();
      const right = parseBinary(p + 1, depth + 1);
      left = node({ kind: "binary", op, left, right }, depth + 1);
    }
    return left;
  }
  function parseExpressionInner(depth) {
    const cond = parseBinary(1, depth);
    if (matchOp("?")) {
      const thenBranch = parseExpressionInner(depth + 1);
      if (!matchOp(":")) throw new ExpressionError('Expected ":" in conditional expression');
      const elseBranch = parseExpressionInner(depth + 1);
      return node({ kind: "cond", cond, then: thenBranch, else: elseBranch }, depth);
    }
    return cond;
  }
  const ast = parseExpressionInner(1);
  if (pos < tokens.length) throw new ExpressionError(`Unexpected trailing token "${tokens[pos].value}"`);
  return ast;
}
function collectIdentifiers(ast) {
  const out = /* @__PURE__ */ new Set();
  function walk(n) {
    switch (n.kind) {
      case "var":
        out.add(n.name);
        break;
      case "unary":
        walk(n.arg);
        break;
      case "binary":
        walk(n.left);
        walk(n.right);
        break;
      case "cond":
        walk(n.cond);
        walk(n.then);
        walk(n.else);
        break;
      case "call":
        n.args.forEach(walk);
        break;
      case "array":
        n.items.forEach(walk);
        break;
      case "index":
        walk(n.target);
        walk(n.index);
        break;
      case "field":
        walk(n.target);
        break;
    }
  }
  walk(ast);
  return out;
}
const MAX_ARRAY = 1e5;
function assertFinite(n) {
  if (!Number.isFinite(n)) throw new ExpressionError("Non-finite numeric result (NaN or Infinity)", "NON_FINITE_RESULT");
  return n;
}
function toNum(v) {
  if (typeof v !== "number") throw new ExpressionError(`Expected number, got ${Array.isArray(v) ? "array" : typeof v}`);
  return assertFinite(v);
}
function toBool(v) {
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  throw new ExpressionError("Expected boolean value in condition");
}
function vecOp(a, b, fn, scalarRight) {
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length || a.length > MAX_ARRAY) throw new ExpressionError("Vector length mismatch");
    return a.map((x, i) => assertFinite(fn(x, b[i])));
  }
  if (Array.isArray(a) && typeof b === "number") return a.map((x) => assertFinite(fn(x, b)));
  if (scalarRight && !Array.isArray(a) && Array.isArray(b)) return b.map((y) => assertFinite(fn(a, y)));
  throw new ExpressionError("Unsupported operand types for vector arithmetic");
}
function evaluateAst(ast, scope2, budget = { ops: 0, maxOps: 2e5 }) {
  budget.ops++;
  if (budget.ops > budget.maxOps) throw new ExpressionError("Expression evaluation budget exceeded", "EVAL_BUDGET");
  switch (ast.kind) {
    case "lit":
      return ast.value;
    case "var": {
      if (!Object.prototype.hasOwnProperty.call(scope2, ast.name)) throw new ExpressionError(`Unknown variable "${ast.name}"`, "UNKNOWN_VARIABLE");
      return scope2[ast.name];
    }
    case "unary": {
      const v = evaluateAst(ast.arg, scope2, budget);
      if (ast.op === "-") {
        if (Array.isArray(v)) return v.map((x) => assertFinite(-x));
        return assertFinite(-toNum(v));
      }
      if (ast.op === "+") return toNum(v);
      return !toBool(v);
    }
    case "binary": {
      if (ast.op === "and" || ast.op === "&&") {
        const l2 = evaluateAst(ast.left, scope2, budget);
        return toBool(l2) ? toBool(evaluateAst(ast.right, scope2, budget)) : false;
      }
      if (ast.op === "or" || ast.op === "||") {
        const l2 = evaluateAst(ast.left, scope2, budget);
        return toBool(l2) ? true : toBool(evaluateAst(ast.right, scope2, budget));
      }
      const l = evaluateAst(ast.left, scope2, budget);
      const r = evaluateAst(ast.right, scope2, budget);
      switch (ast.op) {
        case "+":
          if (typeof l === "string" && typeof r === "string") return l + r;
          if (Array.isArray(l) || Array.isArray(r)) return vecOp(l, r, (x, y) => x + y, true);
          return assertFinite(toNum(l) + toNum(r));
        case "-":
          if (Array.isArray(l) || Array.isArray(r)) return vecOp(l, r, (x, y) => x - y, false);
          return assertFinite(toNum(l) - toNum(r));
        case "*":
          if (Array.isArray(l) || Array.isArray(r)) return vecOp(l, r, (x, y) => x * y, true);
          return assertFinite(toNum(l) * toNum(r));
        case "/": {
          const rn = toNum(r);
          if (rn === 0) throw new ExpressionError("Division by zero", "NON_FINITE_RESULT");
          if (Array.isArray(l)) return l.map((x) => assertFinite(x / rn));
          return assertFinite(toNum(l) / rn);
        }
        case "^":
          return assertFinite(Math.pow(toNum(l), toNum(r)));
        case "%":
          return assertFinite(toNum(l) % toNum(r));
        case "==":
          return l === r;
        case "!=":
          return l !== r;
        case "<":
          return toNum(l) < toNum(r);
        case "<=":
          return toNum(l) <= toNum(r);
        case ">":
          return toNum(l) > toNum(r);
        case ">=":
          return toNum(l) >= toNum(r);
        default:
          throw new ExpressionError(`Unknown operator "${ast.op}"`);
      }
    }
    case "cond":
      return toBool(evaluateAst(ast.cond, scope2, budget)) ? evaluateAst(ast.then, scope2, budget) : evaluateAst(ast.else, scope2, budget);
    case "array": {
      const arr = ast.items.map((i) => evaluateAst(i, scope2, budget));
      if (arr.some(Array.isArray)) throw new ExpressionError("Nested arrays are not supported in vector runtime");
      return arr;
    }
    case "index": {
      const target = evaluateAst(ast.target, scope2, budget);
      const idx = toNum(evaluateAst(ast.index, scope2, budget));
      if (!Array.isArray(target) || !Number.isInteger(idx) || idx < 0 || idx >= target.length) throw new ExpressionError("Array index out of bounds or non-array target");
      return target[idx];
    }
    case "field": {
      const target = evaluateAst(ast.target, scope2, budget);
      if (!Array.isArray(target) || target.length !== 2) throw new ExpressionError("Property .x/.y requires a vector2");
      return target[ast.field === "x" ? 0 : 1];
    }
    case "call":
      return callFunction(ast.name, ast.args.map((a) => evaluateAst(a, scope2, budget)), budget);
  }
}
function charge(budget, amount) {
  budget.ops += amount;
  if (budget.ops > budget.maxOps) throw new ExpressionError("Evaluation operation budget exceeded", "EVAL_BUDGET");
}
function callFunction(name2, args, budget) {
  const nums = () => args.map(toNum);
  switch (name2) {
    case "sin":
      return assertFinite(Math.sin(toNum(args[0])));
    case "cos":
      return assertFinite(Math.cos(toNum(args[0])));
    case "tan":
      return assertFinite(Math.tan(toNum(args[0])));
    case "asin":
      return assertFinite(Math.asin(toNum(args[0])));
    case "acos":
      return assertFinite(Math.acos(toNum(args[0])));
    case "atan":
      return assertFinite(Math.atan(toNum(args[0])));
    case "atan2":
      return assertFinite(Math.atan2(toNum(args[0]), toNum(args[1])));
    case "sqrt":
      return assertFinite(Math.sqrt(toNum(args[0])));
    case "abs": {
      const a = args[0];
      if (Array.isArray(a)) return a.map((x) => Math.abs(x));
      return assertFinite(Math.abs(toNum(a)));
    }
    case "exp":
      return assertFinite(Math.exp(toNum(args[0])));
    case "ln":
      return assertFinite(Math.log(toNum(args[0])));
    case "log":
      return assertFinite(Math.log(toNum(args[0])));
    case "log10":
      return assertFinite(Math.log10(toNum(args[0])));
    case "pow":
      return assertFinite(Math.pow(toNum(args[0]), toNum(args[1])));
    case "min": {
      const vals = args.length === 1 && Array.isArray(args[0]) ? args[0] : nums();
      return assertFinite(Math.min(...vals));
    }
    case "max": {
      const vals = args.length === 1 && Array.isArray(args[0]) ? args[0] : nums();
      return assertFinite(Math.max(...vals));
    }
    case "clamp":
      return assertFinite(Math.min(Math.max(toNum(args[0]), toNum(args[1])), toNum(args[2])));
    case "lerp": {
      const a = toNum(args[0]);
      return assertFinite(a + (toNum(args[1]) - a) * toNum(args[2]));
    }
    case "hypot":
      return assertFinite(Math.hypot(...nums()));
    case "floor":
      return assertFinite(Math.floor(toNum(args[0])));
    case "ceil":
      return assertFinite(Math.ceil(toNum(args[0])));
    case "round":
      return assertFinite(Math.round(toNum(args[0])));
    case "sigmoid":
      return assertFinite(1 / (1 + Math.exp(-toNum(args[0]))));
    case "relu":
      return assertFinite(Math.max(0, toNum(args[0])));
    case "vec":
      return [assertFinite(toNum(args[0])), assertFinite(toNum(args[1]))];
    case "dot": {
      const a = args[0], b = args[1];
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length || a.length > MAX_ARRAY) throw new ExpressionError("dot() expects equal-length arrays");
      charge(budget, a.length);
      return assertFinite(a.reduce((acc, x, i) => acc + x * b[i], 0));
    }
    case "length": {
      const a = args[0];
      if (!Array.isArray(a)) throw new ExpressionError("length() expects a vector/array");
      charge(budget, a.length);
      return assertFinite(Math.sqrt(a.reduce((s, x) => s + x * x, 0)));
    }
    case "normalize": {
      const a = args[0];
      if (!Array.isArray(a)) throw new ExpressionError("normalize() expects a vector");
      charge(budget, a.length);
      const len = Math.sqrt(a.reduce((s, x) => s + x * x, 0));
      if (len === 0) throw new ExpressionError("Cannot normalize zero vector");
      return a.map((x) => assertFinite(x / len));
    }
    case "range": {
      const start = toNum(args[0]);
      const end = args.length > 1 ? toNum(args[1]) : start;
      const step = args.length > 2 ? toNum(args[2]) : 1;
      const from = args.length > 1 ? start : 0;
      if (step === 0) throw new ExpressionError("range() step cannot be 0");
      const len = Math.ceil((end - from) / step);
      if (!Number.isFinite(len) || len < 0 || len > MAX_ARRAY) throw new ExpressionError(`range() exceeds ${MAX_ARRAY} item limit or negative length`);
      charge(budget, len);
      return Array.from({ length: len }, (_, i) => assertFinite(from + i * step));
    }
    case "sum": {
      const a = args[0];
      if (!Array.isArray(a)) throw new ExpressionError("sum() expects array");
      charge(budget, a.length);
      return assertFinite(a.reduce((s, x) => s + x, 0));
    }
    case "mean": {
      const a = args[0];
      if (!Array.isArray(a) || !a.length) throw new ExpressionError("mean() expects non-empty array");
      charge(budget, a.length);
      return assertFinite(a.reduce((s, x) => s + x, 0) / a.length);
    }
    case "first": {
      const a = args[0];
      if (!Array.isArray(a) || a.length === 0) throw new ExpressionError("first() expects a non-empty array");
      return a[0];
    }
    case "last": {
      const a = args[0];
      if (!Array.isArray(a) || a.length === 0) throw new ExpressionError("last() expects a non-empty array");
      return a[a.length - 1];
    }
    default:
      throw new ExpressionError(`Function "${name2}" not allowed`, "UNAUTHORIZED_FUNCTION");
  }
}
class DagError extends Error {
  constructor(message, code2 = "DAG_ERROR") {
    super(message);
    this.code = code2;
    this.name = "DagError";
  }
}
const RECURRENCE_LOCAL = "x";
const MAX_SERIES_POINTS = 2048;
const DEFAULT_SAMPLE_COUNT$1 = 120;
function compileNumberInput(input, variables, label) {
  if (input === void 0) throw new DagError(`Input "${label}" is required`);
  return compileInput(input, variables, label);
}
function addAstDependencies(ast, into, ignore) {
  if (typeof ast === "number") return;
  for (const id2 of collectIdentifiers(ast)) {
    if (!ignore || !ignore.has(id2)) into.add(id2);
  }
}
function isIdentifierKey(key) {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(key);
}
function toScope(doc) {
  const scope2 = /* @__PURE__ */ Object.create(null);
  for (const [k, v] of Object.entries(doc.variables)) scope2[k] = v.value;
  return scope2;
}
function compileInput(input, variables, label) {
  if (typeof input === "number" && Number.isFinite(input)) return input;
  if (typeof input === "string") {
    const trimmed = input.trim();
    const direct = Number(trimmed);
    if (trimmed !== "" && Number.isFinite(direct) && Object.prototype.hasOwnProperty.call(variables, trimmed) === false) return direct;
    return parseExpression(trimmed);
  }
  throw new DagError(`Input "${label}" must be a number or numeric expression string`);
}
function buildPlan(doc) {
  const producers = /* @__PURE__ */ new Map();
  for (const comp of Object.values(doc.computations)) {
    for (const out of comp.outputs) {
      if (producers.has(out)) throw new DagError(`Variable "${out}" has more than one producer ("${producers.get(out)}" and "${comp.id}")`, "MULTIPLE_PRODUCERS");
      producers.set(out, comp.id);
    }
  }
  const compiled = [];
  for (const comp of Object.values(doc.computations)) {
    const dependencies2 = /* @__PURE__ */ new Set();
    const exprs = [];
    let specialInputs;
    let dynamics;
    if (comp.op === "math.expression") {
      const mapInputs = comp.inputs.expressions;
      if (mapInputs && typeof mapInputs === "object" && !Array.isArray(mapInputs)) {
        for (const out of comp.outputs) {
          const raw = mapInputs[out];
          if (typeof raw !== "string") throw new DagError(`Missing expression string for output "${out}" in ${comp.id}`);
          const ast = parseExpression(raw);
          collectIdentifiers(ast).forEach((d) => dependencies2.add(d));
          exprs.push({ output: out, ast });
        }
      } else {
        if (typeof comp.inputs.expression !== "string") throw new DagError(`math.expression "${comp.id}" requires inputs.expression string`);
        const ast = parseExpression(comp.inputs.expression);
        collectIdentifiers(ast).forEach((d) => dependencies2.add(d));
        exprs.push({ output: comp.outputs[0], ast });
      }
      if (Array.isArray(comp.inputs.dependencies)) {
        for (const d of comp.inputs.dependencies) if (typeof d === "string") dependencies2.add(d);
      }
    } else if (comp.op === "sim.pendulum") {
      specialInputs = {};
      for (const key of ["theta0", "length", "g", "damping", "time"]) {
        const raw = comp.inputs[key];
        const node = compileInput(raw === void 0 ? key === "g" ? 9.81 : key === "damping" ? 0.05 : 0 : raw, doc.variables, `${comp.id}.${key}`);
        specialInputs[key] = node;
        if (typeof node !== "number") collectIdentifiers(node).forEach((d) => dependencies2.add(d));
      }
    } else if (comp.op === "dynamics.recurrence") {
      if (typeof comp.inputs.update !== "string") throw new DagError(`dynamics.recurrence "${comp.id}" requires inputs.update expression string`);
      const initial = compileNumberInput(comp.inputs.initial, doc.variables, `${comp.id}.initial`);
      const iterations = compileNumberInput(comp.inputs.iterations, doc.variables, `${comp.id}.iterations`);
      const update = parseExpression(comp.inputs.update);
      const ignore = /* @__PURE__ */ new Set([RECURRENCE_LOCAL]);
      addAstDependencies(initial, dependencies2, ignore);
      addAstDependencies(iterations, dependencies2, ignore);
      addAstDependencies(update, dependencies2, ignore);
      dynamics = { op: "dynamics.recurrence", initial, update, iterations };
    } else if (comp.op === "dynamics.expression") {
      if (typeof comp.inputs.expression !== "string") throw new DagError(`dynamics.expression "${comp.id}" requires inputs.expression string`);
      const expression = parseExpression(comp.inputs.expression);
      const bind = {};
      const locals = /* @__PURE__ */ new Set();
      const rawBind = comp.inputs.bind;
      if (rawBind !== void 0 && rawBind !== null) {
        if (typeof rawBind !== "object" || Array.isArray(rawBind)) throw new DagError(`dynamics.expression "${comp.id}" inputs.bind must be an object`);
        for (const [key, raw] of Object.entries(rawBind)) {
          if (!isIdentifierKey(key)) throw new DagError(`dynamics.expression "${comp.id}" has invalid binding name "${key}"`, "INVALID_BINDING");
          locals.add(key);
          bind[key] = compileNumberInput(raw, doc.variables, `${comp.id}.bind.${key}`);
        }
      }
      addAstDependencies(expression, dependencies2, locals);
      for (const val of Object.values(bind)) addAstDependencies(val, dependencies2, locals);
      dynamics = { op: "dynamics.expression", expression, bind };
    } else if (comp.op === "dynamics.series") {
      if (typeof comp.inputs.source !== "string") throw new DagError(`dynamics.series "${comp.id}" requires inputs.source variable name`);
      if (typeof comp.inputs.expression !== "string") throw new DagError(`dynamics.series "${comp.id}" requires inputs.expression string`);
      const source = comp.inputs.source;
      const sourceVar = doc.variables[source];
      if (!sourceVar) throw new DagError(`dynamics.series "${comp.id}" source "${source}" is not a known variable`, "UNKNOWN_DEPENDENCY");
      if (sourceVar.type !== "array") throw new DagError(`dynamics.series "${comp.id}" source "${source}" must be an array variable`, "INVALID_SOURCE");
      if (comp.inputs.variable !== void 0 && typeof comp.inputs.variable !== "string") throw new DagError(`dynamics.series "${comp.id}" inputs.variable must be a string`);
      const variable = typeof comp.inputs.variable === "string" ? comp.inputs.variable : "x";
      if (!isIdentifierKey(variable)) throw new DagError(`dynamics.series "${comp.id}" has invalid variable name "${variable}"`, "INVALID_VARIABLE");
      const expression = parseExpression(comp.inputs.expression);
      dependencies2.add(source);
      addAstDependencies(expression, dependencies2, /* @__PURE__ */ new Set([variable]));
      dynamics = { op: "dynamics.series", source, expression, variable };
    } else if (comp.op === "dynamics.sample") {
      if (typeof comp.inputs.expression !== "string") throw new DagError(`dynamics.sample "${comp.id}" requires inputs.expression string`);
      if (comp.inputs.variable !== void 0 && typeof comp.inputs.variable !== "string") throw new DagError(`dynamics.sample "${comp.id}" inputs.variable must be a string`);
      const variable = typeof comp.inputs.variable === "string" ? comp.inputs.variable : "x";
      if (!isIdentifierKey(variable)) throw new DagError(`dynamics.sample "${comp.id}" has invalid variable name "${variable}"`, "INVALID_VARIABLE");
      const rawDomain = comp.inputs.domain;
      if (!Array.isArray(rawDomain) || rawDomain.length !== 2) throw new DagError(`dynamics.sample "${comp.id}" requires inputs.domain [a, b]`);
      const a = compileNumberInput(rawDomain[0], doc.variables, `${comp.id}.domain.0`);
      const b = compileNumberInput(rawDomain[1], doc.variables, `${comp.id}.domain.1`);
      const samples = compileNumberInput(comp.inputs.samples === void 0 ? DEFAULT_SAMPLE_COUNT$1 : comp.inputs.samples, doc.variables, `${comp.id}.samples`);
      const expression = parseExpression(comp.inputs.expression);
      const ignore = /* @__PURE__ */ new Set([variable]);
      addAstDependencies(expression, dependencies2, ignore);
      addAstDependencies(a, dependencies2);
      addAstDependencies(b, dependencies2);
      addAstDependencies(samples, dependencies2);
      dynamics = { op: "dynamics.sample", expression, variable, domain: [a, b], samples };
    } else {
      throw new DagError(`Unsupported computation op "${comp.op}" on "${comp.id}"`, "UNKNOWN_COMP_OP");
    }
    for (const dep of dependencies2) {
      if (!doc.variables[dep]) throw new DagError(`Computation "${comp.id}" depends on unknown variable "${dep}"`, "UNKNOWN_DEPENDENCY");
    }
    compiled.push({ comp, dependencies: dependencies2, expressions: exprs, specialInputs, dynamics });
  }
  const byId = new Map(compiled.map((c) => [c.comp.id, c]));
  const indegree = /* @__PURE__ */ new Map();
  const dependents = /* @__PURE__ */ new Map();
  for (const c of compiled) indegree.set(c.comp.id, 0);
  for (const c of compiled) {
    const depsComps = /* @__PURE__ */ new Set();
    for (const dep of c.dependencies) {
      dependents.set(dep, (dependents.get(dep) ?? /* @__PURE__ */ new Set()).add(c.comp.id));
      const prod = producers.get(dep);
      if (prod && prod !== c.comp.id) depsComps.add(prod);
      if (prod === c.comp.id) throw new DagError(`Computation "${c.comp.id}" depends on its own output (implicit feedback loop forbidden)`, "CYCLE_DETECTED");
    }
    indegree.set(c.comp.id, depsComps.size);
    for (const p of depsComps) {
      const key = `comp:${p}`;
      dependents.set(key, (dependents.get(key) ?? /* @__PURE__ */ new Set()).add(c.comp.id));
    }
  }
  const queue = [...indegree.entries()].filter(([, d]) => d === 0).map(([id2]) => id2).sort();
  const order = [];
  while (queue.length) {
    const id2 = queue.shift();
    order.push(byId.get(id2));
    for (const next2 of [...dependents.get(`comp:${id2}`) ?? []].sort()) {
      indegree.set(next2, (indegree.get(next2) ?? 0) - 1);
      if (indegree.get(next2) === 0) {
        queue.push(next2);
        queue.sort();
      }
    }
  }
  if (order.length !== compiled.length) {
    const remaining = [...indegree.entries()].filter(([, d]) => d > 0).map(([id2]) => id2);
    throw new DagError(`Computation DAG cycle detected involving: ${remaining.join(", ")}`, "CYCLE_DETECTED");
  }
  const compDependents = (cid) => dependents.get(`comp:${cid}`) ?? /* @__PURE__ */ new Set();
  return {
    order,
    producers,
    dependents,
    dependenciesByComp: new Map(compiled.map((c) => [c.comp.id, c.dependencies])),
    reverseClosure(changedVars) {
      var _a2, _b2;
      const dirtyComps = /* @__PURE__ */ new Set();
      const queueVars = [...changedVars];
      const seenVars = new Set(changedVars);
      while (queueVars.length) {
        const v = queueVars.shift();
        const prod = producers.get(v);
        if (prod && !dirtyComps.has(prod)) {
          dirtyComps.add(prod);
          for (const consumer of compDependents(prod)) if (!dirtyComps.has(consumer)) {
            dirtyComps.add(consumer);
            for (const out of ((_a2 = byId.get(consumer)) == null ? void 0 : _a2.comp.outputs) ?? []) {
              if (!seenVars.has(out)) {
                seenVars.add(out);
                queueVars.push(out);
              }
            }
          }
        }
        for (const direct of dependents.get(v) ?? []) {
          if (!dirtyComps.has(direct)) {
            dirtyComps.add(direct);
            for (const out of ((_b2 = byId.get(direct)) == null ? void 0 : _b2.comp.outputs) ?? []) if (!seenVars.has(out)) {
              seenVars.add(out);
              queueVars.push(out);
            }
          }
        }
      }
      return dirtyComps;
    }
  };
}
function isPlainPoint(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  const proto = Object.getPrototypeOf(value);
  if (proto !== Object.prototype && proto !== null) return false;
  return Object.values(value).every((v) => typeof v === "number" && Number.isFinite(v));
}
function coerceOutput(value, variable) {
  if (typeof value === "number") {
    if (variable.type === "number") return value;
    if (variable.type === "boolean") return value !== 0;
  }
  if (typeof value === "boolean" && variable.type === "boolean") return value;
  if (typeof value === "string" && variable.type === "string") return value;
  if (Array.isArray(value)) {
    if (variable.type === "vector2" && value.length === 2) return value;
    if (variable.type === "array" || variable.type === "vector2") {
      if (value.length > 1e5) throw new ExpressionError(`Result array exceeds 100000 item limit for variable "${variable.type}"`);
      const numeric = value.every((v) => typeof v === "number" && Number.isFinite(v));
      if (numeric) return value;
      if (variable.type === "array" && value.every(isPlainPoint)) return value;
    }
  }
  throw new ExpressionError(`Result type is incompatible with variable "${variable.type}"`);
}
function recomputeDocument(doc, options = {}) {
  const start = typeof performance !== "undefined" ? performance.now() : Date.now();
  const plan = buildPlan(doc);
  const next2 = structuredClone(doc);
  const scope2 = toScope(next2);
  const errors2 = {};
  const evaluated = [];
  const skippedByBudget = [];
  const dirtyIds = options.changedVariables ? plan.reverseClosure(options.changedVariables) : new Set(plan.order.map((c) => c.comp.id));
  const budgetMs = options.budgetMs ?? 50;
  let budgetExceeded = false;
  for (const entry of plan.order) {
    if (!dirtyIds.has(entry.comp.id)) continue;
    const now = typeof performance !== "undefined" ? performance.now() : Date.now();
    if (now - start > budgetMs) {
      budgetExceeded = true;
      for (const rest of plan.order) if (dirtyIds.has(rest.comp.id) && !evaluated.includes(rest.comp.id)) skippedByBudget.push(rest.comp.id);
      break;
    }
    try {
      const updates = {};
      if (entry.comp.op === "math.expression") {
        const budget = { ops: 0, maxOps: 2e5 };
        for (const { output, ast } of entry.expressions) updates[output] = evaluateAst(ast, scope2, budget);
      } else if (entry.comp.op === "sim.pendulum" && entry.specialInputs) {
        const evalField = (k) => {
          const n = entry.specialInputs[k];
          const val = typeof n === "number" ? n : evaluateAst(n, scope2);
          if (typeof val !== "number" || !Number.isFinite(val)) throw new ExpressionError(`Pendulum parameter ${k} must be finite number`);
          return val;
        };
        const theta0 = evalField("theta0");
        const length = Math.max(0.05, evalField("length"));
        const g = Math.max(0.01, evalField("g"));
        const damping = Math.max(0, evalField("damping"));
        const t = Math.max(0, evalField("time"));
        const omega = Math.sqrt(g / length);
        const theta = theta0 * Math.exp(-damping * t) * Math.cos(omega * t);
        updates[entry.comp.outputs[0]] = theta;
        if (entry.comp.outputs[1]) updates[entry.comp.outputs[1]] = Math.sin(theta) * length;
        if (entry.comp.outputs[2]) updates[entry.comp.outputs[2]] = (1 - Math.cos(theta)) * length;
      } else if (entry.dynamics) {
        const d = entry.dynamics;
        const budget = { ops: 0, maxOps: 2e5 };
        const evalNumber = (input, label) => {
          const val = typeof input === "number" ? input : evaluateAst(input, scope2, budget);
          if (typeof val !== "number" || !Number.isFinite(val)) throw new ExpressionError(`${label} must be a finite number`);
          return val;
        };
        const outputName = entry.comp.outputs[0];
        if (d.op === "dynamics.recurrence") {
          const x0 = evalNumber(d.initial, "Recurrence initial");
          const rawIterations = evalNumber(d.iterations, "Recurrence iterations");
          const iterations = Math.round(rawIterations);
          if (iterations < 1 || iterations > 1e3) {
            throw new DagError(`ITERATION_LIMIT: iterations must be between 1 and 1000 (got ${iterations})`, "ITERATION_LIMIT");
          }
          const local = { ...scope2 };
          local[RECURRENCE_LOCAL] = x0;
          const trajectory = [x0];
          let current2 = x0;
          for (let k = 0; k < iterations; k++) {
            budget.ops++;
            if (budget.ops > budget.maxOps) throw new ExpressionError("Evaluation operation budget exceeded", "EVAL_BUDGET");
            const next22 = evaluateAst(d.update, local, budget);
            if (typeof next22 !== "number" || !Number.isFinite(next22)) throw new ExpressionError("Recurrence update must produce a finite number");
            current2 = next22;
            local[RECURRENCE_LOCAL] = current2;
            trajectory.push(current2);
          }
          updates[outputName] = trajectory;
        } else if (d.op === "dynamics.expression") {
          const local = { ...scope2 };
          for (const [key, binding] of Object.entries(d.bind)) {
            const value2 = typeof binding === "number" ? binding : evaluateAst(binding, scope2, budget);
            if (typeof value2 !== "number" || !Number.isFinite(value2)) throw new ExpressionError(`Binding "${key}" must evaluate to a finite number`);
            local[key] = value2;
          }
          const value = evaluateAst(d.expression, local, budget);
          if (typeof value !== "number" || !Number.isFinite(value)) throw new ExpressionError("Expression compute must produce a finite number");
          updates[outputName] = value;
        } else if (d.op === "dynamics.series") {
          const sourceValue = scope2[d.source];
          if (!Array.isArray(sourceValue)) throw new ExpressionError(`Series source "${d.source}" must be an array`);
          if (sourceValue.length > MAX_SERIES_POINTS) throw new ExpressionError(`SAMPLE_LIMIT: series length ${sourceValue.length} exceeds ${MAX_SERIES_POINTS}`, "SAMPLE_LIMIT");
          const local = { ...scope2 };
          const points = [];
          for (const rawX of sourceValue) {
            if (typeof rawX !== "number" || !Number.isFinite(rawX)) throw new ExpressionError(`Series source "${d.source}" must contain finite numbers`);
            local[d.variable] = rawX;
            const y = evaluateAst(d.expression, local, budget);
            if (typeof y !== "number" || !Number.isFinite(y)) throw new ExpressionError("Series expression must produce a finite number");
            points.push({ x: rawX, y });
          }
          updates[outputName] = points;
        } else if (d.op === "dynamics.sample") {
          const a = evalNumber(d.domain[0], "Sample domain start");
          const b = evalNumber(d.domain[1], "Sample domain end");
          if (!(a < b)) throw new ExpressionError("Sample domain must satisfy a < b");
          const rawSamples = evalNumber(d.samples, "Sample count");
          const count = Math.round(rawSamples);
          if (count < 2 || count > MAX_SERIES_POINTS) throw new ExpressionError(`SAMPLE_LIMIT: samples must be between 2 and ${MAX_SERIES_POINTS} (got ${count})`, "SAMPLE_LIMIT");
          const local = { ...scope2 };
          const points = [];
          for (let i = 0; i < count; i++) {
            const x = a + (b - a) * i / (count - 1);
            local[d.variable] = x;
            const y = evaluateAst(d.expression, local, budget);
            if (typeof y !== "number" || !Number.isFinite(y)) throw new ExpressionError("Sample expression must produce a finite number");
            points.push({ x, y });
          }
          updates[outputName] = points;
        }
      }
      for (const [name2, val] of Object.entries(updates)) {
        const variable = next2.variables[name2];
        if (!variable) throw new DagError(`Output variable "${name2}" missing from variables`);
        const coerced = coerceOutput(val, variable);
        variable.value = coerced;
        scope2[name2] = coerced;
      }
      evaluated.push(entry.comp.id);
    } catch (e) {
      errors2[entry.comp.id] = e.message;
    }
  }
  const end = typeof performance !== "undefined" ? performance.now() : Date.now();
  return { document: next2, errors: errors2, evaluated, skippedByBudget, durationMs: end - start, budgetExceeded };
}
function collectDescendants(doc, ids) {
  const out = new Set(ids);
  let grew = true;
  while (grew) {
    grew = false;
    for (const n of Object.values(doc.nodes)) {
      if (n.parentId && out.has(n.parentId) && !out.has(n.id)) {
        out.add(n.id);
        grew = true;
      }
    }
  }
  return out;
}
function collectAncestors(doc, ids) {
  var _a2, _b2;
  const out = new Set(ids);
  for (const id2 of ids) {
    let cur = ((_a2 = doc.nodes[id2]) == null ? void 0 : _a2.parentId) ?? null;
    while (cur && !out.has(cur)) {
      out.add(cur);
      cur = ((_b2 = doc.nodes[cur]) == null ? void 0 : _b2.parentId) ?? null;
    }
  }
  return out;
}
const SECRET_QUERY = /^(api[-_]?key|key|token|access[-_]?token|refresh[-_]?token|secret|client[-_]?secret|password|passwd|auth|authorization|signature|sig|credential)$/i;
const SECRET_PROP = /^(api[-_]?key|token|access[-_]?token|refresh[-_]?token|secret|client[-_]?secret|password|passwd|authorization|auth[-_]?token|private[-_]?key)$/i;
function scrubSourceUri(uri2) {
  if (!uri2) return uri2;
  try {
    const u = new URL(uri2);
    if (u.username || u.password) {
      u.username = "";
      u.password = "";
    }
    for (const k of [...u.searchParams.keys()]) if (SECRET_QUERY.test(k)) u.searchParams.delete(k);
    return u.toString();
  } catch {
    return uri2.replace(/\/\/[^/@\s]+:[^/@\s]+@/, "//");
  }
}
function redactDocumentCredentials(doc) {
  const out = structuredClone(doc);
  for (const s of Object.values(out.sources)) {
    if (s.uri) s.uri = scrubSourceUri(s.uri);
    if (s.notes) s.notes = s.notes.replace(/\b(Bearer\s+[A-Za-z0-9._-]{12,})\b/gi, "Bearer [REDACTED]");
  }
  const scrubRecord = (rec) => {
    for (const k of Object.keys(rec)) {
      if (SECRET_PROP.test(k)) delete rec[k];
      else if (rec[k] && typeof rec[k] === "object") scrubRecord(rec[k]);
    }
  };
  for (const n of Object.values(out.nodes)) {
    scrubRecord(n.props);
    scrubRecord(n.style);
  }
  for (const e of Object.values(out.edges)) scrubRecord(e.props);
  return out;
}
function computeUpstreamDependencies(doc, rootVars) {
  const vars = new Set([...rootVars].filter((v) => Boolean(doc.variables[v])));
  const comps = /* @__PURE__ */ new Set();
  let plan = null;
  try {
    plan = buildPlan(doc);
  } catch {
    plan = null;
  }
  const queue = [...vars];
  while (queue.length) {
    const v = queue.shift();
    if (plan) {
      const prodId = plan.producers.get(v);
      if (prodId) {
        comps.add(prodId);
        const prod = doc.computations[prodId];
        for (const o of (prod == null ? void 0 : prod.outputs) ?? []) if (doc.variables[o] && !vars.has(o)) {
          vars.add(o);
          queue.push(o);
        }
        for (const dep of plan.dependenciesByComp.get(prodId) ?? []) {
          if (doc.variables[dep] && !vars.has(dep)) {
            vars.add(dep);
            queue.push(dep);
          }
        }
        continue;
      }
    }
    for (const comp of Object.values(doc.computations)) {
      if (!comp.outputs.includes(v)) continue;
      comps.add(comp.id);
      for (const o of comp.outputs) if (doc.variables[o] && !vars.has(o)) {
        vars.add(o);
        queue.push(o);
      }
      const visit2 = (raw) => {
        if (typeof raw === "string" && doc.variables[raw] && !vars.has(raw)) {
          vars.add(raw);
          queue.push(raw);
        } else if (raw && typeof raw === "object") for (const x of Object.values(raw)) visit2(x);
        else if (Array.isArray(raw)) for (const x of raw) visit2(x);
      };
      for (const raw of Object.values(comp.inputs)) visit2(raw);
    }
  }
  return { vars, comps };
}
function extractSelection(doc, selectedIds) {
  const explicit = selectedIds.filter((id2) => Boolean(doc.nodes[id2]));
  const includedNodeIds = collectAncestors(doc, collectDescendants(doc, explicit));
  const nodes2 = {};
  for (const id2 of includedNodeIds) nodes2[id2] = structuredClone(doc.nodes[id2]);
  const boundaryEdges = [];
  const edges2 = {};
  for (const [id2, edge] of Object.entries(doc.edges)) {
    const srcIn = includedNodeIds.has(edge.source.nodeId);
    const dstIn = includedNodeIds.has(edge.target.nodeId);
    if (srcIn && dstIn) edges2[id2] = structuredClone(edge);
    else if (srcIn || dstIn) boundaryEdges.push({
      id: id2,
      from: edge.source.nodeId,
      to: edge.target.nodeId,
      kind: srcIn ? "outgoing" : "incoming",
      edgeKind: edge.kind
    });
  }
  const rootVars = /* @__PURE__ */ new Set();
  for (const n of Object.values(nodes2)) {
    for (const varRef of Object.values(n.bindings)) rootVars.add(varRef.split(".")[0]);
  }
  const { vars: includedVars, comps: includedComps } = computeUpstreamDependencies(doc, rootVars);
  for (const n of Object.values(nodes2)) {
    const cid = n.props.computationId;
    if (typeof cid === "string" && doc.computations[cid]) {
      const extra = computeUpstreamDependencies(doc, doc.computations[cid].outputs);
      for (const v of extra.vars) includedVars.add(v);
      for (const c of extra.comps) includedComps.add(c);
    }
  }
  const computations = Object.fromEntries(Object.entries(doc.computations).filter(([id2]) => includedComps.has(id2)).map(([k, v]) => [k, structuredClone(v)]));
  const variablesOut = Object.fromEntries(Object.entries(doc.variables).filter(([k]) => includedVars.has(k)).map(([k, v]) => [k, structuredClone(v)]));
  const annotations = Object.fromEntries(Object.entries(doc.annotations).filter(([, a]) => a.targetId && includedNodeIds.has(a.targetId) || a.originalTargetId && includedNodeIds.has(a.originalTargetId)).map(([k, v]) => [k, structuredClone(v)]));
  const sourceIds = new Set(Object.values(nodes2).flatMap((n) => n.sourceIds));
  const sources = Object.fromEntries(Object.entries(doc.sources).filter(([k]) => sourceIds.has(k)).map(([k, v]) => [k, structuredClone(v)]));
  const subset = {
    ...structuredClone(doc),
    title: `${doc.title} · selection`,
    nodes: nodes2,
    edges: edges2,
    variables: variablesOut,
    computations,
    annotations,
    sources,
    assets: {}
  };
  return { document: redactDocumentCredentials(subset), boundaryEdges };
}
function newId(prefix) {
  return `${prefix}-${Math.random().toString(36).slice(2, 10)}`;
}
function stringifyAst(n) {
  switch (n.kind) {
    case "lit":
      return typeof n.value === "string" ? JSON.stringify(n.value) : String(n.value);
    case "var":
      return n.name;
    case "unary":
      return `(${n.op} ${stringifyAst(n.arg)})`;
    case "binary":
      return `(${stringifyAst(n.left)} ${n.op} ${stringifyAst(n.right)})`;
    case "cond":
      return `(${stringifyAst(n.cond)} ? ${stringifyAst(n.then)} : ${stringifyAst(n.else)})`;
    case "call":
      return `${n.name}(${n.args.map(stringifyAst).join(", ")})`;
    case "array":
      return `[${n.items.map(stringifyAst).join(", ")}]`;
    case "index":
      return `${stringifyAst(n.target)}[${stringifyAst(n.index)}]`;
    case "field":
      return `${stringifyAst(n.target)}.${n.field}`;
  }
}
function remapExpression(expr, varMap) {
  const ast = parseExpression(expr);
  function walk(n) {
    switch (n.kind) {
      case "var":
        return { ...n, name: varMap.get(n.name) ?? n.name };
      case "unary":
        return { ...n, arg: walk(n.arg) };
      case "binary":
        return { ...n, left: walk(n.left), right: walk(n.right) };
      case "cond":
        return { ...n, cond: walk(n.cond), then: walk(n.then), else: walk(n.else) };
      case "call":
        return { ...n, args: n.args.map(walk) };
      case "array":
        return { ...n, items: n.items.map(walk) };
      case "index":
        return { ...n, target: walk(n.target), index: walk(n.index) };
      case "field":
        return { ...n, target: walk(n.target) };
      default:
        return n;
    }
  }
  return stringifyAst(walk(ast));
}
function remapDocumentIds(doc, opts = {}) {
  const suffix = (opts.suffix ?? Math.random().toString(36).slice(2, 8)).replace(/[^A-Za-z0-9_]/g, "_").slice(0, 16) || "copy";
  const mapFor = (keys, prefix, separator = "-") => new Map([...keys].map((k, index) => [k, `${prefix}${separator}${suffix}${separator}${index}${separator}${k}`.slice(0, 128)]));
  const nodeMap = mapFor(Object.keys(doc.nodes), "n");
  const edgeMap = mapFor(Object.keys(doc.edges), "e");
  const compMap = mapFor(Object.keys(doc.computations), "c");
  const annMap = mapFor(Object.keys(doc.annotations), "a");
  const srcMap = mapFor(Object.keys(doc.sources), "s");
  const varMap = mapFor(Object.keys(doc.variables), "v", "_");
  const assetMap = mapFor(Object.keys(doc.assets), "as");
  const get2 = (m, k) => m.get(k) ?? k;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const nodes2 = Object.fromEntries(Object.entries(doc.nodes).map(([k, n]) => {
    const id2 = get2(nodeMap, k);
    return [id2, {
      ...structuredClone(n),
      id: id2,
      parentId: n.parentId ? get2(nodeMap, n.parentId) : null,
      sourceIds: n.sourceIds.map((s) => get2(srcMap, s)),
      bindings: Object.fromEntries(Object.entries(n.bindings).map(([p, v]) => {
        const parts = v.split(".");
        parts[0] = get2(varMap, parts[0]);
        return [p, parts.join(".")];
      })),
      props: (() => {
        const props = structuredClone(n.props);
        if (typeof props.objectId === "string" && nodeMap.has(props.objectId)) props.objectId = get2(nodeMap, props.objectId);
        if (Array.isArray(props.blocks)) {
          props.blocks = props.blocks.map((b) => b && typeof b === "object" && !Array.isArray(b) && typeof b.objectId === "string" && nodeMap.has(b.objectId) ? { ...b, objectId: get2(nodeMap, b.objectId) } : b);
        }
        return props;
      })()
    }];
  }));
  const edges2 = Object.fromEntries(Object.entries(doc.edges).map(([k, e]) => {
    const id2 = get2(edgeMap, k);
    return [id2, { ...structuredClone(e), id: id2, source: { ...e.source, nodeId: get2(nodeMap, e.source.nodeId) }, target: { ...e.target, nodeId: get2(nodeMap, e.target.nodeId) } }];
  }));
  const computations = Object.fromEntries(Object.entries(doc.computations).map(([k, c]) => {
    const id2 = get2(compMap, k);
    const inputs = structuredClone(c.inputs);
    if (c.op === "math.expression") {
      if (typeof inputs.expression === "string") inputs.expression = remapExpression(inputs.expression, varMap);
      if (inputs.expressions && typeof inputs.expressions === "object" && !Array.isArray(inputs.expressions)) {
        inputs.expressions = Object.fromEntries(Object.entries(inputs.expressions).map(([out, expr]) => [get2(varMap, out), typeof expr === "string" ? remapExpression(expr, varMap) : expr]));
      }
      if (Array.isArray(inputs.dependencies)) inputs.dependencies = inputs.dependencies.map((d) => typeof d === "string" ? get2(varMap, d) : d);
    } else {
      for (const key of Object.keys(inputs)) {
        if (typeof inputs[key] === "string" && !(key in { g: 1, damping: 1 })) {
          try {
            inputs[key] = remapExpression(inputs[key], varMap);
          } catch {
          }
        }
      }
    }
    return [id2, { ...structuredClone(c), id: id2, outputs: c.outputs.map((o) => get2(varMap, o)), inputs }];
  }));
  const variables = Object.fromEntries(Object.entries(doc.variables).map(([k, v]) => [get2(varMap, k), structuredClone(v)]));
  const annotations = Object.fromEntries(Object.entries(doc.annotations).map(([k, a]) => {
    const id2 = get2(annMap, k);
    return [id2, {
      ...structuredClone(a),
      id: id2,
      targetId: a.targetId ? get2(nodeMap, a.targetId) : null,
      ...a.originalTargetId ? { originalTargetId: get2(nodeMap, a.originalTargetId) } : {}
    }];
  }));
  const sources = Object.fromEntries(Object.entries(doc.sources).map(([k, s]) => [get2(srcMap, k), { ...structuredClone(s), id: get2(srcMap, k) }]));
  const assets = Object.fromEntries(Object.entries(doc.assets).map(([k, a]) => [get2(assetMap, k), { ...structuredClone(a), id: get2(assetMap, k) }]));
  return {
    ...structuredClone(doc),
    id: opts.newDocumentId ?? newId("doc"),
    title: doc.title,
    revision: 0,
    nodes: nodes2,
    edges: edges2,
    variables,
    computations,
    annotations,
    sources,
    assets,
    metadata: { ...doc.metadata, createdAt: now, updatedAt: now }
  };
}
/*! @license DOMPurify 3.5.2 | (c) Cure53 and other contributors | Released under the Apache license 2.0 and Mozilla Public License 2.0 | github.com/cure53/DOMPurify/blob/3.5.2/LICENSE */
function _arrayLikeToArray(r, a) {
  (null == a || a > r.length) && (a = r.length);
  for (var e = 0, n = Array(a); e < a; e++) n[e] = r[e];
  return n;
}
function _iterableToArrayLimit(r, l) {
  var t = null == r ? null : "undefined" != typeof Symbol && r[Symbol.iterator] || r["@@iterator"];
  if (Array.isArray(r) && (null == t || t === ("undefined" != typeof Symbol && [][Symbol.iterator]) || t === []["@@iterator"])) return r;
  if (null != t) {
    var e, n, i, a, o = [], u = true, f = false;
    try {
      if (i = (t = t.call(r)).next, 0 === l) ;
      else for (; !(u = (e = i.call(t)).done) && (o.push(e.value), o.length !== l); u = true) ;
    } catch (r2) {
      f = true, n = r2;
    } finally {
      try {
        if (!u && null != (a = t.return) && (a = a.call(t), Object(a) !== a)) return;
      } finally {
        if (f) throw n;
      }
    }
    return o;
  }
}
function _nonIterableRest() {
  throw new TypeError("Invalid attempt to destructure non-iterable instance.\nIn order to be iterable, non-array objects must have a [Symbol.iterator]() method.");
}
/*! regenerator-runtime -- Copyright (c) 2014-present, Facebook, Inc. -- license (MIT): https://github.com/babel/babel/blob/main/packages/babel-helpers/LICENSE */
function _slicedToArray(r, e) {
  return _iterableToArrayLimit(r, e) || _unsupportedIterableToArray(r, e) || _nonIterableRest();
}
function _unsupportedIterableToArray(r, a) {
  if (r) {
    if ("string" == typeof r) return _arrayLikeToArray(r, a);
    var t = {}.toString.call(r).slice(8, -1);
    return "Object" === t && r.constructor && (t = r.constructor.name), "Map" === t || "Set" === t ? Array.from(r) : "Arguments" === t || /^(?:Ui|I)nt(?:8|16|32)(?:Clamped)?Array$/.test(t) ? _arrayLikeToArray(r, a) : void 0;
  }
}
const entries = Object.entries;
const objectKeys = Object.keys;
const setPrototypeOf = Object.setPrototypeOf;
const getPrototypeOf$1 = Object.getPrototypeOf;
const getOwnPropertyDescriptor = Object.getOwnPropertyDescriptor;
const freeze$1 = Object.freeze;
const seal = Object.seal;
const create = Object.create;
const apply$1 = Reflect.apply;
const construct = Reflect.construct;
const NODE_TYPE = {
  element: 1,
  text: 3,
  processingInstruction: 7,
  comment: 8,
  document: 9,
  documentFragment: 11
};
const arrayForEach = unapply(Array.prototype.forEach);
const arrayLastIndexOf = unapply(Array.prototype.lastIndexOf);
const arrayPop = unapply(Array.prototype.pop);
const arrayPush = unapply(Array.prototype.push);
const arraySlice = unapply(Array.prototype.slice);
const arraySplice = unapply(Array.prototype.splice);
const arrayIsArray = Array.isArray;
const setCreate = unconstruct(Set);
const setAdd = unapply(Set.prototype.add);
const setHas = unapply(Set.prototype.has);
const setDelete = unapply(Set.prototype.delete);
const mapCreate = unconstruct(Map);
const mapGet = unapply(Map.prototype.get);
const mapSet = unapply(Map.prototype.set);
const stringToLowerCase = unapply(String.prototype.toLowerCase);
const stringToString = unapply(String.prototype.toString);
const stringMatch = unapply(String.prototype.match);
const stringReplace = unapply(String.prototype.replace);
const stringIndexOf = unapply(String.prototype.indexOf);
const stringTrim = unapply(String.prototype.trim);
const numberToString = unapply(Number.prototype.toString);
const booleanToString = unapply(Boolean.prototype.toString);
const bigintToString = typeof BigInt === "undefined" ? null : unapply(BigInt.prototype.toString);
const symbolToString = typeof Symbol === "undefined" ? null : unapply(Symbol.prototype.toString);
const objectHasOwnProperty = unapply(Object.prototype.hasOwnProperty);
const objectToString = unapply(Object.prototype.toString);
const regExpTestRaw = RegExp.prototype.test;
const regExpTest = function regExpTest2(regExp, value) {
  if (regExp instanceof RegExp) regExp.lastIndex = 0;
  return apply$1(regExpTestRaw, regExp, [value]);
};
const typeErrorCreate = unconstruct(TypeError);
function unapply(func) {
  return function(thisArg) {
    for (var _len = arguments.length, args = new Array(_len > 1 ? _len - 1 : 0), _key = 1; _key < _len; _key++) args[_key - 1] = arguments[_key];
    return apply$1(func, thisArg, args);
  };
}
function unconstruct(Func) {
  return function() {
    for (var _len2 = arguments.length, args = new Array(_len2), _key2 = 0; _key2 < _len2; _key2++) args[_key2] = arguments[_key2];
    return construct(Func, args);
  };
}
function addToSet(set2, array) {
  let transformCaseFunc = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : stringToLowerCase;
  setPrototypeOf(set2, null);
  if (!arrayIsArray(array)) return set2;
  let l = array.length;
  while (l--) {
    const element = array[l];
    set2[typeof element === "string" ? transformCaseFunc(element) : element] = true;
  }
  return set2;
}
function cleanArray(array) {
  const copy = [];
  for (let index = 0; index < array.length; index++) copy[index] = objectHasOwnProperty(array, index) ? array[index] : null;
  return copy;
}
function clone$1(object2) {
  const newObject = create(null);
  for (const _ref of entries(object2)) {
    var _ref2 = _slicedToArray(_ref, 2);
    const property = _ref2[0];
    const value = _ref2[1];
    if (arrayIsArray(value)) newObject[property] = cleanArray(value);
    else if (value && typeof value === "object" && value.constructor === Object) newObject[property] = clone$1(value);
    else newObject[property] = value;
  }
  return newObject;
}
function cloneSet(set2) {
  const newSet = create(null);
  const keys = objectKeys(set2);
  let l = keys.length;
  while (l--) newSet[keys[l]] = set2[keys[l]];
  return newSet;
}
function stringifyValue(value) {
  switch (typeof value) {
    case "string":
      return value;
    case "number":
      return numberToString(value);
    case "boolean":
      return booleanToString(value);
    case "bigint":
      return bigintToString ? bigintToString(value) : "0";
    case "symbol":
      return symbolToString ? symbolToString(value) : "Symbol()";
    case "undefined":
      return objectToString(value);
    case "function":
    case "object": {
      if (value === null) return objectToString(value);
      const valueAsRecord = value;
      const valueToString = lookupGetter(valueAsRecord, "toString");
      if (typeof valueToString === "function") {
        const stringified = valueToString(valueAsRecord);
        return typeof stringified === "string" ? stringified : objectToString(stringified);
      }
      return objectToString(value);
    }
    default:
      return objectToString(value);
  }
}
function lookupGetter(object2, prop) {
  while (object2 !== null) {
    const desc = getOwnPropertyDescriptor(object2, prop);
    if (desc) {
      if (desc.get) return unapply(desc.get);
      if (typeof desc.value === "function") return unapply(desc.value);
    }
    object2 = getPrototypeOf$1(object2);
  }
  function fallbackValue() {
    return null;
  }
  return fallbackValue;
}
function lookupAccessor(object2, prop) {
  while (object2 !== null) {
    const desc = getOwnPropertyDescriptor(object2, prop);
    if (desc) return desc.get ? unapply(desc.get) : null;
    object2 = getPrototypeOf$1(object2);
  }
  return null;
}
function isRegex(value) {
  if (!value) return false;
  try {
    regExpTest(value, "");
    return true;
  } catch (_unused) {
    return false;
  }
}
const html$1 = freeze$1([
  "a",
  "abbr",
  "acronym",
  "address",
  "area",
  "article",
  "aside",
  "audio",
  "b",
  "bdi",
  "bdo",
  "big",
  "blink",
  "blockquote",
  "body",
  "br",
  "button",
  "canvas",
  "caption",
  "center",
  "cite",
  "code",
  "col",
  "colgroup",
  "content",
  "data",
  "datalist",
  "dd",
  "decorator",
  "del",
  "details",
  "dfn",
  "dialog",
  "dir",
  "div",
  "dl",
  "dt",
  "element",
  "em",
  "fieldset",
  "figcaption",
  "figure",
  "font",
  "footer",
  "form",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "head",
  "header",
  "hgroup",
  "hr",
  "html",
  "i",
  "img",
  "input",
  "ins",
  "kbd",
  "label",
  "legend",
  "li",
  "main",
  "map",
  "mark",
  "marquee",
  "menu",
  "menuitem",
  "meter",
  "nav",
  "nobr",
  "ol",
  "optgroup",
  "option",
  "output",
  "p",
  "picture",
  "pre",
  "progress",
  "q",
  "rp",
  "rt",
  "ruby",
  "s",
  "samp",
  "search",
  "section",
  "select",
  "shadow",
  "slot",
  "small",
  "source",
  "spacer",
  "span",
  "strike",
  "strong",
  "style",
  "sub",
  "summary",
  "sup",
  "table",
  "tbody",
  "td",
  "template",
  "textarea",
  "tfoot",
  "th",
  "thead",
  "time",
  "tr",
  "track",
  "tt",
  "u",
  "ul",
  "var",
  "video",
  "wbr"
]);
const svg$1 = freeze$1([
  "svg",
  "a",
  "altglyph",
  "altglyphdef",
  "altglyphitem",
  "animatecolor",
  "animatemotion",
  "animatetransform",
  "circle",
  "clippath",
  "defs",
  "desc",
  "ellipse",
  "filter",
  "font",
  "g",
  "glyph",
  "glyphref",
  "hkern",
  "image",
  "line",
  "lineargradient",
  "marker",
  "mask",
  "metadata",
  "mpath",
  "path",
  "pattern",
  "polygon",
  "polyline",
  "radialgradient",
  "rect",
  "stop",
  "style",
  "switch",
  "symbol",
  "text",
  "textpath",
  "title",
  "tref",
  "tspan",
  "view",
  "vkern"
]);
const svgFilters = freeze$1([
  "feBlend",
  "feColorMatrix",
  "feComponentTransfer",
  "feComposite",
  "feConvolveMatrix",
  "feDiffuseLighting",
  "feDisplacementMap",
  "feDistantLight",
  "feDropShadow",
  "feFlood",
  "feFuncA",
  "feFuncB",
  "feFuncG",
  "feFuncR",
  "feGaussianBlur",
  "feImage",
  "feMerge",
  "feMergeNode",
  "feMorphology",
  "feOffset",
  "fePointLight",
  "feSpecularLighting",
  "feSpotLight",
  "feTile",
  "feTurbulence"
]);
const svgDisallowed = freeze$1([
  "animate",
  "color-profile",
  "cursor",
  "discard",
  "font-face",
  "font-face-format",
  "font-face-name",
  "font-face-src",
  "font-face-uri",
  "foreignobject",
  "hatch",
  "hatchpath",
  "mesh",
  "meshgradient",
  "meshpatch",
  "meshrow",
  "missing-glyph",
  "script",
  "set",
  "solidcolor",
  "unknown",
  "use"
]);
const mathMl$1 = freeze$1([
  "math",
  "menclose",
  "merror",
  "mfenced",
  "mfrac",
  "mglyph",
  "mi",
  "mlabeledtr",
  "mmultiscripts",
  "mn",
  "mo",
  "mover",
  "mpadded",
  "mphantom",
  "mroot",
  "mrow",
  "ms",
  "mspace",
  "msqrt",
  "mstyle",
  "msub",
  "msup",
  "msubsup",
  "mtable",
  "mtd",
  "mtext",
  "mtr",
  "munder",
  "munderover",
  "mprescripts"
]);
const mathMlDisallowed = freeze$1([
  "maction",
  "maligngroup",
  "malignmark",
  "mlongdiv",
  "mscarries",
  "mscarry",
  "msgroup",
  "mstack",
  "msline",
  "msrow",
  "semantics",
  "annotation",
  "annotation-xml",
  "none"
]);
const text$1 = freeze$1(["#text"]);
const html = freeze$1([
  "accept",
  "action",
  "align",
  "alt",
  "autocapitalize",
  "autocomplete",
  "autopictureinpicture",
  "autoplay",
  "background",
  "bgcolor",
  "border",
  "capture",
  "cellpadding",
  "cellspacing",
  "checked",
  "cite",
  "class",
  "clear",
  "color",
  "cols",
  "colspan",
  "command",
  "commandfor",
  "controls",
  "controlslist",
  "coords",
  "crossorigin",
  "datetime",
  "decoding",
  "default",
  "dir",
  "disabled",
  "disablepictureinpicture",
  "disableremoteplayback",
  "download",
  "draggable",
  "enctype",
  "enterkeyhint",
  "exportparts",
  "face",
  "for",
  "headers",
  "height",
  "hidden",
  "high",
  "href",
  "hreflang",
  "id",
  "inert",
  "inputmode",
  "integrity",
  "ismap",
  "kind",
  "label",
  "lang",
  "list",
  "loading",
  "loop",
  "low",
  "max",
  "maxlength",
  "media",
  "method",
  "min",
  "minlength",
  "multiple",
  "muted",
  "name",
  "nonce",
  "noshade",
  "novalidate",
  "nowrap",
  "open",
  "optimum",
  "part",
  "pattern",
  "placeholder",
  "playsinline",
  "popover",
  "popovertarget",
  "popovertargetaction",
  "poster",
  "preload",
  "pubdate",
  "radiogroup",
  "readonly",
  "rel",
  "required",
  "rev",
  "reversed",
  "role",
  "rows",
  "rowspan",
  "spellcheck",
  "scope",
  "selected",
  "shape",
  "size",
  "sizes",
  "slot",
  "span",
  "srclang",
  "start",
  "src",
  "srcset",
  "step",
  "style",
  "summary",
  "tabindex",
  "title",
  "translate",
  "type",
  "usemap",
  "valign",
  "value",
  "width",
  "wrap",
  "xmlns"
]);
const svg = freeze$1([
  "accent-height",
  "accumulate",
  "additive",
  "alignment-baseline",
  "amplitude",
  "ascent",
  "attributename",
  "attributetype",
  "azimuth",
  "basefrequency",
  "baseline-shift",
  "begin",
  "bias",
  "by",
  "class",
  "clip",
  "clippathunits",
  "clip-path",
  "clip-rule",
  "color",
  "color-interpolation",
  "color-interpolation-filters",
  "color-profile",
  "color-rendering",
  "cx",
  "cy",
  "d",
  "dx",
  "dy",
  "diffuseconstant",
  "direction",
  "display",
  "divisor",
  "dominant-baseline",
  "dur",
  "edgemode",
  "elevation",
  "end",
  "exponent",
  "fill",
  "fill-opacity",
  "fill-rule",
  "filter",
  "filterunits",
  "flood-color",
  "flood-opacity",
  "font-family",
  "font-size",
  "font-size-adjust",
  "font-stretch",
  "font-style",
  "font-variant",
  "font-weight",
  "fx",
  "fy",
  "g1",
  "g2",
  "glyph-name",
  "glyphref",
  "gradientunits",
  "gradienttransform",
  "height",
  "href",
  "id",
  "image-rendering",
  "in",
  "in2",
  "intercept",
  "k",
  "k1",
  "k2",
  "k3",
  "k4",
  "kerning",
  "keypoints",
  "keysplines",
  "keytimes",
  "lang",
  "lengthadjust",
  "letter-spacing",
  "kernelmatrix",
  "kernelunitlength",
  "lighting-color",
  "local",
  "marker-end",
  "marker-mid",
  "marker-start",
  "markerheight",
  "markerunits",
  "markerwidth",
  "maskcontentunits",
  "maskunits",
  "max",
  "mask",
  "mask-type",
  "media",
  "method",
  "mode",
  "min",
  "name",
  "numoctaves",
  "offset",
  "operator",
  "opacity",
  "order",
  "orient",
  "orientation",
  "origin",
  "overflow",
  "paint-order",
  "path",
  "pathlength",
  "patterncontentunits",
  "patterntransform",
  "patternunits",
  "pointer-events",
  "points",
  "preservealpha",
  "preserveaspectratio",
  "primitiveunits",
  "r",
  "rx",
  "ry",
  "radius",
  "refx",
  "refy",
  "repeatcount",
  "repeatdur",
  "restart",
  "result",
  "rotate",
  "scale",
  "seed",
  "shape-rendering",
  "slope",
  "specularconstant",
  "specularexponent",
  "spreadmethod",
  "startoffset",
  "stddeviation",
  "stitchtiles",
  "stop-color",
  "stop-opacity",
  "stroke-dasharray",
  "stroke-dashoffset",
  "stroke-linecap",
  "stroke-linejoin",
  "stroke-miterlimit",
  "stroke-opacity",
  "stroke",
  "stroke-width",
  "style",
  "surfacescale",
  "systemlanguage",
  "tabindex",
  "tablevalues",
  "targetx",
  "targety",
  "transform",
  "transform-origin",
  "text-anchor",
  "text-decoration",
  "text-orientation",
  "text-rendering",
  "textlength",
  "type",
  "u1",
  "u2",
  "unicode",
  "values",
  "vector-effect",
  "viewbox",
  "visibility",
  "version",
  "vert-adv-y",
  "vert-origin-x",
  "vert-origin-y",
  "width",
  "word-spacing",
  "wrap",
  "writing-mode",
  "xchannelselector",
  "ychannelselector",
  "x",
  "x1",
  "x2",
  "xmlns",
  "y",
  "y1",
  "y2",
  "z",
  "zoomandpan"
]);
const mathMl = freeze$1([
  "accent",
  "accentunder",
  "align",
  "bevelled",
  "close",
  "columnalign",
  "columnlines",
  "columnspacing",
  "columnspan",
  "denomalign",
  "depth",
  "dir",
  "display",
  "displaystyle",
  "encoding",
  "fence",
  "frame",
  "height",
  "href",
  "id",
  "largeop",
  "length",
  "linethickness",
  "lquote",
  "lspace",
  "mathbackground",
  "mathcolor",
  "mathsize",
  "mathvariant",
  "maxsize",
  "minsize",
  "movablelimits",
  "notation",
  "numalign",
  "open",
  "rowalign",
  "rowlines",
  "rowspacing",
  "rowspan",
  "rspace",
  "rquote",
  "scriptlevel",
  "scriptminsize",
  "scriptsizemultiplier",
  "selection",
  "separator",
  "separators",
  "stretchy",
  "subscriptshift",
  "supscriptshift",
  "symmetric",
  "voffset",
  "width",
  "xmlns"
]);
const xml = freeze$1([
  "xlink:href",
  "xml:id",
  "xlink:title",
  "xml:space",
  "xmlns:xlink"
]);
const MUSTACHE_EXPR = seal(/{{[\w\W]*|^[\w\W]*}}/g);
const ERB_EXPR = seal(/<%[\w\W]*|^[\w\W]*%>/g);
const TMPLIT_EXPR = seal(/\${[\w\W]*/g);
const TMPL_MARKER = seal(/{{|}}|\${|<%|%>/);
const TMPL_MARKER_TRAILING = seal(/[{}%$<]+$/g);
const NON_WHITESPACE = seal(/[^\t\n\f\r ]/);
const NUL = seal(/\u0000/g);
const DATA_ATTR = seal(/^data-[\-\w.\u00B7-\uFFFF]+$/);
const ARIA_ATTR = seal(/^aria-[\-\w]+$/);
const IS_ALLOWED_URI = seal(/^(?:(?:(?:f|ht)tps?|mailto|tel|callto|sms|cid|xmpp|matrix):|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i);
const IS_SCRIPT_OR_DATA = seal(/^(?:\w+script|data):/i);
const ATTR_WHITESPACE = seal(/[\u0000-\u0020\u00A0\u1680\u180E\u2000-\u2029\u205F\u3000]/g);
const DOCTYPE_NAME = seal(/^html$/i);
const CUSTOM_ELEMENT = seal(/^[a-z][.\w]*(-[.\w]+)+$/i);
const ELEMENT_MARKUP_PROBE = seal(/<[/\w!]/g);
const COMMENT_MARKUP_PROBE = seal(/<[/\w]/g);
const COMMENT_UNSAFE = seal(/<[/\w]|^-?>|--!?>|<!-$/g);
const FALLBACK_TAG_CLOSE = seal(/<\/no(script|embed|frames)/i);
const SELF_CLOSING_TAG = seal(/\/>/i);
const ATTR_VALUE_BREAKOUT = seal(/((--!?|])>)|<\/(style|script|title|xmp|textarea|noscript|iframe|noembed|noframes)/i);
const LEADING_WHITESPACE = seal(/^[\r\n\t ]+/);
function createInPlaceSanitizer(env) {
  const getAttributes = env.getAttributes, getChildNodes = env.getChildNodes, getParentNode = env.getParentNode, getShadowRoot = env.getShadowRoot, removeChild = env.removeChild, MutationObserver = env.MutationObserver, readNodeType = env.readNodeType, readNodeName = env.readNodeName, isDocumentFragment = env.isDocumentFragment, stripAttributeNode = env.stripAttributeNode, isPatchLinkageAttribute = env.isPatchLinkageAttribute, transformCase = env.transformCase, isAllowedAttribute = env.isAllowedAttribute, isSafeForXml = env.isSafeForXml, getRemoved = env.getRemoved, createNodeIterator = env.createNodeIterator, sanitizeNode = env.sanitizeNode, runShadowNodeHooks = env.runShadowNodeHooks;
  let visitedNodes = null;
  let returnCounts = null;
  const saveTracking = function saveTracking2() {
    return {
      visitedNodes,
      returnCounts
    };
  };
  const startTracking = function startTracking2() {
    visitedNodes = setCreate();
    returnCounts = mapCreate();
  };
  const restoreTracking = function restoreTracking2(saved) {
    visitedNodes = saved.visitedNodes;
    returnCounts = saved.returnCounts;
  };
  const walkTree = function walkTree2(root, visit2) {
    let intoShadow = arguments.length > 2 && arguments[2] !== void 0 ? arguments[2] : false;
    const stack = [root];
    while (stack.length > 0) {
      const node = stack.pop();
      if (visit2(node) === false) continue;
      if (intoShadow && readNodeType(node) === NODE_TYPE.element) {
        const shadowRoot = getShadowRoot(node);
        if (isDocumentFragment(shadowRoot)) stack.push(shadowRoot);
      }
      const childNodes = getChildNodes(node);
      if (childNodes) for (let i = childNodes.length - 1; i >= 0; --i) stack.push(childNodes[i]);
    }
  };
  const stripAttributes = function stripAttributes2(element, keepAllowed) {
    const attributes = getAttributes(element);
    if (!attributes) return;
    for (let i = attributes.length - 1; i >= 0; --i) {
      const attribute = attributes[i];
      const name2 = attribute && attribute.name;
      if (typeof name2 === "string" && !(keepAllowed && isAllowedAttribute(name2))) stripAttributeNode(element, attribute, name2);
    }
  };
  const neutralizeSubtree = function neutralizeSubtree2(root) {
    walkTree(root, (node) => {
      if (readNodeType(node) === NODE_TYPE.element) stripAttributes(node, true);
    });
  };
  const neutralizeRoot = function neutralizeRoot2(root) {
    neutralizeSubtree(root);
    const childNodes = getChildNodes(root);
    if (childNodes) arrayForEach(arraySlice(childNodes), (child) => {
      try {
        removeChild(root, child);
      } catch (_) {
      }
    });
    if (readNodeType(root) === NODE_TYPE.element) stripAttributes(root, false);
  };
  const collectLiveNodes = function collectLiveNodes2(root) {
    const nodes2 = [];
    walkTree(root, (node) => {
      nodes2.push(node);
    }, true);
    return nodes2;
  };
  const observeMirrorTargets = function observeMirrorTargets2(before) {
    let observer = null;
    if (!MutationObserver) return observer;
    arrayForEach(before, (node) => {
      if (readNodeType(node) === NODE_TYPE.element && transformCase(readNodeName(node)) === "selectedcontent") {
        observer = observer || new MutationObserver(() => void 0);
        observer.observe(node, { childList: true });
      }
    });
    return observer;
  };
  const neutralizeMirrorCopies = function neutralizeMirrorCopies2(observer) {
    arrayForEach(observer.takeRecords(), (record2) => {
      arrayForEach(record2.addedNodes, neutralizeSubtree);
      arrayForEach(record2.removedNodes, neutralizeSubtree);
    });
    observer.disconnect();
  };
  const neutralizeEscapedElements = function neutralizeEscapedElements2(root, before) {
    const reachable = setCreate();
    arrayForEach(collectLiveNodes(root), (node) => {
      if (readNodeType(node) === NODE_TYPE.element) setAdd(reachable, node);
    });
    arrayForEach(before, (node) => {
      if (readNodeType(node) === NODE_TYPE.element && !setHas(reachable, node)) stripAttributes(node, true);
    });
  };
  const neutralizeDiscarded = function neutralizeDiscarded2(root, before) {
    let rootRemoved = false;
    arrayForEach(getRemoved(), (entry) => {
      if (entry.element) {
        rootRemoved = rootRemoved || entry.element === root;
        neutralizeSubtree(entry.element);
      }
    });
    neutralizeEscapedElements(root, before);
    return rootRemoved;
  };
  const failClosed = function failClosed2(root, before) {
    neutralizeRoot(root);
    neutralizeDiscarded(root, before);
  };
  const MAX_UNVISITED_ROUNDS = 8;
  const TREE_KEPT_CHANGING = "the tree kept changing during in-place sanitization; refusing to return it";
  const markVisited = function markVisited2(node) {
    if (!visitedNodes) return;
    setAdd(visitedNodes, node);
    const returns = mapGet(returnCounts, node);
    if (returns === void 0) return;
    if (returns >= MAX_UNVISITED_ROUNDS) throw typeErrorCreate(TREE_KEPT_CHANGING);
    mapSet(returnCounts, node, returns + 1);
  };
  const unmarkVisited = function unmarkVisited2(node) {
    if (!visitedNodes) return;
    setDelete(visitedNodes, node);
    if (mapGet(returnCounts, node) === void 0) mapSet(returnCounts, node, 0);
  };
  const sanitizeUnvisitedIn = function sanitizeUnvisitedIn2(container, inShadow, root, original) {
    const iterator = createNodeIterator(container);
    let node;
    while (node = iterator.nextNode()) {
      if (!setHas(original, node) || setHas(visitedNodes, node)) continue;
      if (inShadow) runShadowNodeHooks(node);
      sanitizeNode(node, root);
    }
  };
  return {
    saveTracking,
    startTracking,
    restoreTracking,
    markVisited,
    unmarkVisited,
    neutralizeSubtree,
    neutralizePatchLinkage: function neutralizePatchLinkage(root) {
      if (!isSafeForXml()) return;
      walkTree(root, (node) => {
        const nodeType = readNodeType(node);
        if (nodeType === NODE_TYPE.processingInstruction || nodeType === NODE_TYPE.comment && regExpTest(COMMENT_MARKUP_PROBE, node.data)) {
          const parentNode = node === root ? null : getParentNode(node);
          if (parentNode) {
            arrayPush(getRemoved(), { element: node });
            removeChild(parentNode, node);
          }
          return false;
        }
        if (nodeType === NODE_TYPE.element) {
          const element = node;
          const lcTag = transformCase(readNodeName(node));
          try {
            if (element.hasAttribute && element.hasAttribute("patchsrc")) element.removeAttribute("patchsrc");
            if (element.hasAttribute && element.hasAttribute("for") && isPatchLinkageAttribute("for", lcTag)) element.removeAttribute("for");
          } catch (_) {
          }
        }
        return true;
      });
    },
    collectLiveNodes,
    observeMirrorTargets,
    neutralizeMirrorCopies,
    sanitizeUnvisitedNodes: function sanitizeUnvisitedNodes(root, before) {
      const visited = visitedNodes;
      let original = null;
      const getOriginal = () => {
        if (!original) {
          original = setCreate();
          arrayForEach(before, (beforeNode) => {
            setAdd(original, beforeNode);
          });
        }
        return original;
      };
      for (let round = 0; ; round++) {
        const live = collectLiveNodes(root);
        const containers = [root];
        let pending = false;
        arrayForEach(live, (node) => {
          if (readNodeType(node) === NODE_TYPE.documentFragment) arrayPush(containers, node);
          else if (!pending && !setHas(visited, node)) pending = setHas(getOriginal(), node);
        });
        if (!pending) return;
        if (round >= MAX_UNVISITED_ROUNDS) throw typeErrorCreate(TREE_KEPT_CHANGING);
        arrayForEach(containers, (container, index) => {
          sanitizeUnvisitedIn(container, index > 0, root, getOriginal());
        });
      }
    },
    neutralizeDiscarded,
    failClosed
  };
}
const LITERAL_TEXT_ELEMENTS = freeze$1(addToSet({}, [
  "style",
  "script",
  "xmp",
  "iframe",
  "noembed",
  "noframes",
  "plaintext",
  "noscript"
]));
const ESCAPABLE_TEXT_ELEMENTS = freeze$1(addToSet({}, ["textarea", "title"]));
const VOID_ELEMENTS = freeze$1(addToSet({}, [
  "area",
  "base",
  "basefont",
  "bgsound",
  "br",
  "col",
  "embed",
  "frame",
  "hr",
  "img",
  "input",
  "keygen",
  "link",
  "meta",
  "param",
  "source",
  "track",
  "wbr"
]));
const getGlobal = function getGlobal2() {
  return typeof window === "undefined" ? null : window;
};
const _createTrustedTypesPolicy = function _createTrustedTypesPolicy2(trustedTypes, purifyHostElement) {
  if (typeof trustedTypes !== "object" || typeof trustedTypes.createPolicy !== "function") return null;
  let suffix = null;
  const ATTR_NAME = "data-tt-policy-suffix";
  if (purifyHostElement && purifyHostElement.hasAttribute(ATTR_NAME)) suffix = purifyHostElement.getAttribute(ATTR_NAME);
  const policyName = "dompurify" + (suffix ? "#" + suffix : "");
  try {
    return trustedTypes.createPolicy(policyName, {
      createHTML(html2) {
        return html2;
      },
      createScriptURL(scriptUrl) {
        return scriptUrl;
      }
    });
  } catch (_) {
    console.warn("TrustedTypes policy " + policyName + " could not be created.");
    return null;
  }
};
const _createHooksMap = function _createHooksMap2() {
  return {
    afterSanitizeAttributes: [],
    afterSanitizeElements: [],
    afterSanitizeShadowDOM: [],
    beforeSanitizeAttributes: [],
    beforeSanitizeElements: [],
    beforeSanitizeShadowDOM: [],
    uponSanitizeAttribute: [],
    uponSanitizeElement: [],
    uponSanitizeShadowNode: []
  };
};
const _resolveSetOption = function _resolveSetOption2(cfg, key, fallback, options) {
  return objectHasOwnProperty(cfg, key) && arrayIsArray(cfg[key]) ? addToSet(options.base ? cloneSet(options.base) : {}, cfg[key], options.transform) : fallback;
};
const _resolveObjectOption = function _resolveObjectOption2(cfg, key, fallback) {
  const value = objectHasOwnProperty(cfg, key) ? cfg[key] : void 0;
  return value && typeof value === "object" ? clone$1(value) : fallback;
};
function createDOMPurify() {
  let window2 = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : getGlobal();
  const DOMPurify = (root) => createDOMPurify(root);
  DOMPurify.version = "3.5.2";
  DOMPurify.removed = [];
  if (!window2 || !window2.document || window2.document.nodeType !== NODE_TYPE.document || !window2.Element) {
    DOMPurify.isSupported = false;
    return DOMPurify;
  }
  let document = window2.document;
  const originalDocument = document;
  const HTMLTemplateElement = window2.HTMLTemplateElement, Node2 = window2.Node, Element = window2.Element, NodeFilter = window2.NodeFilter, DOMParser = window2.DOMParser, MutationObserver = window2.MutationObserver, trustedTypes = window2.trustedTypes;
  const ElementPrototype = Element.prototype;
  const removeChild = lookupGetter(ElementPrototype, "removeChild");
  const removeAttributeNode = lookupGetter(ElementPrototype, "removeAttributeNode");
  const getNextSibling = lookupGetter(ElementPrototype, "nextSibling");
  const closest = lookupGetter(ElementPrototype, "closest");
  const getChildNodes = lookupGetter(ElementPrototype, "childNodes");
  const getParentNode = lookupGetter(ElementPrototype, "parentNode");
  const getShadowRoot = lookupGetter(ElementPrototype, "shadowRoot");
  const getAttributes = lookupGetter(ElementPrototype, "attributes");
  const getNodeType = Node2 && Node2.prototype ? lookupGetter(Node2.prototype, "nodeType") : null;
  const getNodeName = Node2 && Node2.prototype ? lookupGetter(Node2.prototype, "nodeName") : null;
  const getOwnerDocument = Node2 && Node2.prototype ? lookupGetter(Node2.prototype, "ownerDocument") : null;
  const _readNodeType = function _readNodeType2(node) {
    return getNodeType ? getNodeType(node) : node.nodeType;
  };
  const _readNodeName = function _readNodeName2(node) {
    return getNodeName ? getNodeName(node) : node.nodeName;
  };
  const hostScript = originalDocument.currentScript;
  const currentScript = hostScript && getNodeName && stringToLowerCase(getNodeName(hostScript)) === "script" ? hostScript : null;
  const getNamespaceURI = lookupAccessor(ElementPrototype, "namespaceURI");
  const _readNamespaceURI = function _readNamespaceURI2(element) {
    return getNamespaceURI ? getNamespaceURI(element) : element.namespaceURI;
  };
  const _readAttributes = function _readAttributes2(node) {
    return _readNodeType(node) === NODE_TYPE.element ? getAttributes(node) : null;
  };
  if (typeof HTMLTemplateElement === "function") {
    const template = document.createElement("template");
    if (template.content && template.content.ownerDocument) document = template.content.ownerDocument;
  }
  let trustedTypesPolicy;
  let emptyHTML = "";
  let defaultTrustedTypesPolicy;
  let defaultTrustedTypesPolicyResolved = false;
  let IN_TRUSTED_TYPES_POLICY = 0;
  const _assertNotInTrustedTypesPolicy = function _assertNotInTrustedTypesPolicy2() {
    if (IN_TRUSTED_TYPES_POLICY > 0) throw typeErrorCreate('A configured TRUSTED_TYPES_POLICY callback (createHTML or createScriptURL) must not call DOMPurify.sanitize, as that causes infinite recursion. Do not pass a policy whose callbacks wrap DOMPurify as TRUSTED_TYPES_POLICY; see the "DOMPurify and Trusted Types" section of the README.');
  };
  const _callTrustedTypesPolicy = function _callTrustedTypesPolicy2(method, value) {
    _assertNotInTrustedTypesPolicy();
    IN_TRUSTED_TYPES_POLICY++;
    try {
      return trustedTypesPolicy[method](value);
    } finally {
      IN_TRUSTED_TYPES_POLICY--;
    }
  };
  const _createTrustedHTML = function _createTrustedHTML2(html2) {
    return _callTrustedTypesPolicy("createHTML", html2);
  };
  const _createTrustedScriptURL = function _createTrustedScriptURL2(scriptUrl) {
    return _callTrustedTypesPolicy("createScriptURL", scriptUrl);
  };
  const _signOutput = function _signOutput2(html2) {
    return trustedTypesPolicy && RETURN_TRUSTED_TYPE ? _createTrustedHTML(html2) : html2;
  };
  const _getDefaultTrustedTypesPolicy = function _getDefaultTrustedTypesPolicy2() {
    if (!defaultTrustedTypesPolicyResolved) {
      defaultTrustedTypesPolicy = _createTrustedTypesPolicy(trustedTypes, currentScript);
      defaultTrustedTypesPolicyResolved = true;
    }
    return defaultTrustedTypesPolicy;
  };
  const _document = document, implementation = _document.implementation, createNodeIterator = _document.createNodeIterator, createDocumentFragment = _document.createDocumentFragment, getElementsByTagName = _document.getElementsByTagName;
  const importNode = originalDocument.importNode;
  let hooks = _createHooksMap();
  DOMPurify.isSupported = Boolean(implementation) && typeof implementation.createDocument === "function";
  const MUSTACHE_EXPR$1 = MUSTACHE_EXPR, ERB_EXPR$1 = ERB_EXPR, TMPLIT_EXPR$1 = TMPLIT_EXPR, DATA_ATTR$1 = DATA_ATTR, ARIA_ATTR$1 = ARIA_ATTR, IS_SCRIPT_OR_DATA$1 = IS_SCRIPT_OR_DATA, ATTR_WHITESPACE$1 = ATTR_WHITESPACE, CUSTOM_ELEMENT$1 = CUSTOM_ELEMENT;
  let IS_ALLOWED_URI$1 = IS_ALLOWED_URI;
  let ALLOWED_TAGS = null;
  const DEFAULT_ALLOWED_TAGS = addToSet({}, [
    ...html$1,
    ...svg$1,
    ...svgFilters,
    ...mathMl$1,
    ...text$1
  ]);
  let ALLOWED_ATTR = null;
  const DEFAULT_ALLOWED_ATTR = addToSet({}, [
    ...html,
    ...svg,
    ...mathMl,
    ...xml
  ]);
  let CUSTOM_ELEMENT_HANDLING = null;
  let FORBID_TAGS = null;
  let FORBID_ATTR = null;
  let extraTagCheck = null;
  let extraAttrCheck = null;
  let ALLOW_ARIA_ATTR = true;
  let ALLOW_DATA_ATTR = true;
  let ALLOW_UNKNOWN_PROTOCOLS = false;
  let ALLOW_SELF_CLOSE_IN_ATTR = true;
  let SAFE_FOR_TEMPLATES = false;
  let SAFE_FOR_XML = true;
  let WHOLE_DOCUMENT = false;
  let SET_CONFIG = false;
  let SET_CONFIG_ALLOWED_TAGS = null;
  let SET_CONFIG_ALLOWED_ATTR = null;
  let FORCE_BODY = false;
  let RETURN_DOM = false;
  let RETURN_DOM_FRAGMENT = false;
  let RETURN_TRUSTED_TYPE = false;
  let SANITIZE_DOM = true;
  let SANITIZE_NAMED_PROPS = false;
  const SANITIZE_NAMED_PROPS_PREFIX = "user-content-";
  let KEEP_CONTENT = true;
  let IN_PLACE = false;
  let SANITIZED_SHADOW_ROOTS = null;
  let USE_PROFILES = false;
  let FORBID_CONTENTS = null;
  const DEFAULT_FORBID_CONTENTS = addToSet({}, [
    "annotation-xml",
    "audio",
    "colgroup",
    "desc",
    "foreignobject",
    "head",
    "iframe",
    "math",
    "mi",
    "mn",
    "mo",
    "ms",
    "mtext",
    "noembed",
    "noframes",
    "noscript",
    "plaintext",
    "script",
    "selectedcontent",
    "style",
    "svg",
    "template",
    "thead",
    "title",
    "video",
    "xmp"
  ]);
  let DATA_URI_TAGS = null;
  const DEFAULT_DATA_URI_TAGS = addToSet({}, [
    "audio",
    "video",
    "img",
    "source",
    "image",
    "track"
  ]);
  let URI_SAFE_ATTRIBUTES = null;
  const DEFAULT_URI_SAFE_ATTRIBUTES = addToSet({}, [
    "alt",
    "class",
    "for",
    "id",
    "label",
    "name",
    "pattern",
    "placeholder",
    "role",
    "summary",
    "title",
    "value",
    "style",
    "xmlns"
  ]);
  const MATHML_NAMESPACE = "http://www.w3.org/1998/Math/MathML";
  const SVG_NAMESPACE = "http://www.w3.org/2000/svg";
  const HTML_NAMESPACE = "http://www.w3.org/1999/xhtml";
  let NAMESPACE = HTML_NAMESPACE;
  let ALLOWED_NAMESPACES = null;
  const DEFAULT_ALLOWED_NAMESPACES = addToSet({}, [
    MATHML_NAMESPACE,
    SVG_NAMESPACE,
    HTML_NAMESPACE
  ], stringToString);
  const DEFAULT_MATHML_TEXT_INTEGRATION_POINTS = freeze$1(addToSet({}, [
    "mi",
    "mo",
    "mn",
    "ms",
    "mtext"
  ]));
  let MATHML_TEXT_INTEGRATION_POINTS = null;
  const DEFAULT_HTML_INTEGRATION_POINTS = freeze$1(addToSet({}, ["annotation-xml"]));
  let HTML_INTEGRATION_POINTS = null;
  const DEFAULT_CUSTOM_ELEMENT_HANDLING = freeze$1(create(null));
  const COMMON_SVG_AND_HTML_ELEMENTS = addToSet({}, [
    "title",
    "style",
    "font",
    "a",
    "script"
  ]);
  let PARSER_MEDIA_TYPE = null;
  const SUPPORTED_PARSER_MEDIA_TYPES = ["application/xhtml+xml", "text/html"];
  const DEFAULT_PARSER_MEDIA_TYPE = "text/html";
  let transformCaseFunc = null;
  let CONFIG = null;
  let ACTIVE_CONFIG = null;
  const formElement = document.createElement("form");
  const isRegexOrFunction = function isRegexOrFunction2(testValue) {
    return testValue instanceof RegExp || testValue instanceof Function;
  };
  const _parseConfig = function _parseConfig2() {
    let cfg = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : {};
    if (!cfg || typeof cfg !== "object") cfg = {};
    cfg = clone$1(cfg);
    PARSER_MEDIA_TYPE = SUPPORTED_PARSER_MEDIA_TYPES.indexOf(cfg.PARSER_MEDIA_TYPE) === -1 ? DEFAULT_PARSER_MEDIA_TYPE : cfg.PARSER_MEDIA_TYPE;
    transformCaseFunc = PARSER_MEDIA_TYPE === "application/xhtml+xml" ? stringToString : stringToLowerCase;
    ALLOWED_TAGS = _resolveSetOption(cfg, "ALLOWED_TAGS", DEFAULT_ALLOWED_TAGS, { transform: transformCaseFunc });
    ALLOWED_ATTR = _resolveSetOption(cfg, "ALLOWED_ATTR", DEFAULT_ALLOWED_ATTR, { transform: transformCaseFunc });
    ALLOWED_NAMESPACES = _resolveSetOption(cfg, "ALLOWED_NAMESPACES", DEFAULT_ALLOWED_NAMESPACES, { transform: stringToString });
    URI_SAFE_ATTRIBUTES = _resolveSetOption(cfg, "ADD_URI_SAFE_ATTR", DEFAULT_URI_SAFE_ATTRIBUTES, {
      transform: transformCaseFunc,
      base: DEFAULT_URI_SAFE_ATTRIBUTES
    });
    DATA_URI_TAGS = _resolveSetOption(cfg, "ADD_DATA_URI_TAGS", DEFAULT_DATA_URI_TAGS, {
      transform: transformCaseFunc,
      base: DEFAULT_DATA_URI_TAGS
    });
    FORBID_CONTENTS = _resolveSetOption(cfg, "FORBID_CONTENTS", DEFAULT_FORBID_CONTENTS, { transform: transformCaseFunc });
    FORBID_TAGS = _resolveSetOption(cfg, "FORBID_TAGS", create(null), { transform: transformCaseFunc });
    FORBID_ATTR = _resolveSetOption(cfg, "FORBID_ATTR", create(null), { transform: transformCaseFunc });
    USE_PROFILES = objectHasOwnProperty(cfg, "USE_PROFILES") ? cfg.USE_PROFILES && typeof cfg.USE_PROFILES === "object" ? clone$1(cfg.USE_PROFILES) : cfg.USE_PROFILES : false;
    ALLOW_ARIA_ATTR = cfg.ALLOW_ARIA_ATTR !== false;
    ALLOW_DATA_ATTR = cfg.ALLOW_DATA_ATTR !== false;
    ALLOW_UNKNOWN_PROTOCOLS = cfg.ALLOW_UNKNOWN_PROTOCOLS || false;
    ALLOW_SELF_CLOSE_IN_ATTR = cfg.ALLOW_SELF_CLOSE_IN_ATTR !== false;
    SAFE_FOR_TEMPLATES = cfg.SAFE_FOR_TEMPLATES || false;
    SAFE_FOR_XML = cfg.SAFE_FOR_XML !== false;
    WHOLE_DOCUMENT = cfg.WHOLE_DOCUMENT || false;
    RETURN_DOM = cfg.RETURN_DOM || false;
    RETURN_DOM_FRAGMENT = cfg.RETURN_DOM_FRAGMENT || false;
    RETURN_TRUSTED_TYPE = cfg.RETURN_TRUSTED_TYPE || false;
    FORCE_BODY = cfg.FORCE_BODY || false;
    SANITIZE_DOM = cfg.SANITIZE_DOM !== false;
    SANITIZE_NAMED_PROPS = cfg.SANITIZE_NAMED_PROPS || false;
    KEEP_CONTENT = cfg.KEEP_CONTENT !== false;
    IN_PLACE = cfg.IN_PLACE || false;
    IS_ALLOWED_URI$1 = isRegex(cfg.ALLOWED_URI_REGEXP) ? cfg.ALLOWED_URI_REGEXP : IS_ALLOWED_URI;
    NAMESPACE = typeof cfg.NAMESPACE === "string" ? cfg.NAMESPACE : HTML_NAMESPACE;
    MATHML_TEXT_INTEGRATION_POINTS = _resolveObjectOption(cfg, "MATHML_TEXT_INTEGRATION_POINTS", DEFAULT_MATHML_TEXT_INTEGRATION_POINTS);
    HTML_INTEGRATION_POINTS = _resolveObjectOption(cfg, "HTML_INTEGRATION_POINTS", DEFAULT_HTML_INTEGRATION_POINTS);
    const customElementHandling = _resolveObjectOption(cfg, "CUSTOM_ELEMENT_HANDLING", DEFAULT_CUSTOM_ELEMENT_HANDLING);
    CUSTOM_ELEMENT_HANDLING = create(null);
    if (objectHasOwnProperty(customElementHandling, "tagNameCheck") && isRegexOrFunction(customElementHandling.tagNameCheck)) CUSTOM_ELEMENT_HANDLING.tagNameCheck = customElementHandling.tagNameCheck;
    if (objectHasOwnProperty(customElementHandling, "attributeNameCheck") && isRegexOrFunction(customElementHandling.attributeNameCheck)) CUSTOM_ELEMENT_HANDLING.attributeNameCheck = customElementHandling.attributeNameCheck;
    if (objectHasOwnProperty(customElementHandling, "allowCustomizedBuiltInElements") && typeof customElementHandling.allowCustomizedBuiltInElements === "boolean") CUSTOM_ELEMENT_HANDLING.allowCustomizedBuiltInElements = customElementHandling.allowCustomizedBuiltInElements;
    seal(CUSTOM_ELEMENT_HANDLING);
    if (SAFE_FOR_TEMPLATES) ALLOW_DATA_ATTR = false;
    if (RETURN_DOM_FRAGMENT) RETURN_DOM = true;
    if (USE_PROFILES) {
      if ((objectHasOwnProperty(cfg, "ALLOWED_TAGS") || objectHasOwnProperty(cfg, "ALLOWED_ATTR")) && typeof console !== "undefined" && typeof console.warn === "function") console.warn("DOMPurify: USE_PROFILES overrides ALLOWED_TAGS and ALLOWED_ATTR. Do not use these options together.");
      ALLOWED_TAGS = addToSet({}, text$1);
      ALLOWED_ATTR = create(null);
      if (USE_PROFILES.html === true) {
        addToSet(ALLOWED_TAGS, html$1);
        addToSet(ALLOWED_ATTR, html);
      }
      if (USE_PROFILES.svg === true) {
        addToSet(ALLOWED_TAGS, svg$1);
        addToSet(ALLOWED_ATTR, svg);
        addToSet(ALLOWED_ATTR, xml);
      }
      if (USE_PROFILES.svgFilters === true) {
        addToSet(ALLOWED_TAGS, svgFilters);
        addToSet(ALLOWED_ATTR, svg);
        addToSet(ALLOWED_ATTR, xml);
      }
      if (USE_PROFILES.mathMl === true) {
        addToSet(ALLOWED_TAGS, mathMl$1);
        addToSet(ALLOWED_ATTR, mathMl);
        addToSet(ALLOWED_ATTR, xml);
      }
    }
    extraTagCheck = null;
    extraAttrCheck = null;
    if (objectHasOwnProperty(cfg, "ADD_TAGS")) {
      if (typeof cfg.ADD_TAGS === "function") extraTagCheck = cfg.ADD_TAGS;
      else if (arrayIsArray(cfg.ADD_TAGS)) {
        if (ALLOWED_TAGS === DEFAULT_ALLOWED_TAGS) ALLOWED_TAGS = cloneSet(ALLOWED_TAGS);
        addToSet(ALLOWED_TAGS, cfg.ADD_TAGS, transformCaseFunc);
      }
    }
    if (objectHasOwnProperty(cfg, "ADD_ATTR")) {
      if (typeof cfg.ADD_ATTR === "function") extraAttrCheck = cfg.ADD_ATTR;
      else if (arrayIsArray(cfg.ADD_ATTR)) {
        if (ALLOWED_ATTR === DEFAULT_ALLOWED_ATTR) ALLOWED_ATTR = cloneSet(ALLOWED_ATTR);
        addToSet(ALLOWED_ATTR, cfg.ADD_ATTR, transformCaseFunc);
      }
    }
    if (objectHasOwnProperty(cfg, "ADD_FORBID_CONTENTS") && arrayIsArray(cfg.ADD_FORBID_CONTENTS)) {
      if (FORBID_CONTENTS === DEFAULT_FORBID_CONTENTS) FORBID_CONTENTS = cloneSet(FORBID_CONTENTS);
      addToSet(FORBID_CONTENTS, cfg.ADD_FORBID_CONTENTS, transformCaseFunc);
    }
    if (KEEP_CONTENT) ALLOWED_TAGS["#text"] = true;
    if (WHOLE_DOCUMENT) addToSet(ALLOWED_TAGS, [
      "html",
      "head",
      "body"
    ]);
    if (ALLOWED_TAGS.table) {
      ALLOWED_TAGS.tbody = true;
      delete FORBID_TAGS.tbody;
    }
    if (cfg.TRUSTED_TYPES_POLICY) {
      if (typeof cfg.TRUSTED_TYPES_POLICY.createHTML !== "function") throw typeErrorCreate('TRUSTED_TYPES_POLICY configuration option must provide a "createHTML" hook.');
      if (typeof cfg.TRUSTED_TYPES_POLICY.createScriptURL !== "function") throw typeErrorCreate('TRUSTED_TYPES_POLICY configuration option must provide a "createScriptURL" hook.');
      const previousTrustedTypesPolicy = trustedTypesPolicy;
      trustedTypesPolicy = cfg.TRUSTED_TYPES_POLICY;
      try {
        emptyHTML = _createTrustedHTML("");
      } catch (error) {
        trustedTypesPolicy = previousTrustedTypesPolicy;
        throw error;
      }
    } else if (cfg.TRUSTED_TYPES_POLICY === null) {
      trustedTypesPolicy = void 0;
      emptyHTML = "";
    } else {
      if (trustedTypesPolicy === void 0) trustedTypesPolicy = _getDefaultTrustedTypesPolicy();
      if (trustedTypesPolicy && typeof emptyHTML === "string") emptyHTML = _createTrustedHTML("");
    }
    CONFIG = freeze$1(cfg);
  };
  const ALL_SVG_TAGS = addToSet({}, [
    ...svg$1,
    ...svgFilters,
    ...svgDisallowed
  ]);
  const ALL_MATHML_TAGS = addToSet({}, [...mathMl$1, ...mathMlDisallowed]);
  const _checkSvgNamespace = function _checkSvgNamespace2(tagName, parentNamespace, parentTagName) {
    if (parentNamespace === HTML_NAMESPACE) return tagName === "svg";
    if (parentNamespace === MATHML_NAMESPACE) return tagName === "svg" && (parentTagName === "annotation-xml" || MATHML_TEXT_INTEGRATION_POINTS[parentTagName]);
    return Boolean(ALL_SVG_TAGS[tagName]);
  };
  const _checkMathMlNamespace = function _checkMathMlNamespace2(tagName, parentNamespace, parentTagName) {
    if (parentNamespace === HTML_NAMESPACE) return tagName === "math";
    if (parentNamespace === SVG_NAMESPACE) return tagName === "math" && HTML_INTEGRATION_POINTS[parentTagName];
    return Boolean(ALL_MATHML_TAGS[tagName]);
  };
  const _checkHtmlNamespace = function _checkHtmlNamespace2(tagName, parentNamespace, parentTagName) {
    if (parentNamespace === SVG_NAMESPACE && !HTML_INTEGRATION_POINTS[parentTagName]) return false;
    if (parentNamespace === MATHML_NAMESPACE && !MATHML_TEXT_INTEGRATION_POINTS[parentTagName]) return false;
    return !ALL_MATHML_TAGS[tagName] && (COMMON_SVG_AND_HTML_ELEMENTS[tagName] || !ALL_SVG_TAGS[tagName]);
  };
  const _checkValidNamespace = function _checkValidNamespace2(element) {
    const elementNamespace = _readNamespaceURI(element);
    const tagName = stringToLowerCase(_readNodeName(element));
    const parentNode = getParentNode(element);
    let parentNamespace = NAMESPACE;
    let parentTagName = "template";
    if (parentNode && _readNodeType(parentNode) === NODE_TYPE.element) {
      parentNamespace = _readNamespaceURI(parentNode);
      parentTagName = stringToLowerCase(_readNodeName(parentNode));
    }
    if (!ALLOWED_NAMESPACES[elementNamespace]) return false;
    if (elementNamespace === SVG_NAMESPACE) return _checkSvgNamespace(tagName, parentNamespace, parentTagName);
    if (elementNamespace === MATHML_NAMESPACE) return _checkMathMlNamespace(tagName, parentNamespace, parentTagName);
    if (elementNamespace === HTML_NAMESPACE) return _checkHtmlNamespace(tagName, parentNamespace, parentTagName);
    return PARSER_MEDIA_TYPE === "application/xhtml+xml";
  };
  const _forceRemove = function _forceRemove2(node) {
    arrayPush(DOMPurify.removed, { element: node });
    inPlaceTree.unmarkVisited(node);
    const parentNode = node ? getParentNode(node) : null;
    if (!parentNode) throw typeErrorCreate("a node selected for removal could not be detached from its tree and cannot be safely returned; refusing to sanitize in place");
    removeChild(parentNode, node);
  };
  const _stripAttributeNode = function _stripAttributeNode2(element, attribute, name2) {
    try {
      removeAttributeNode(element, attribute);
    } catch (_) {
      try {
        element.removeAttribute(name2);
      } catch (_2) {
      }
    }
  };
  const _removeAttribute = function _removeAttribute2(name2, element, attr) {
    if (!attr) try {
      attr = element.getAttributeNode(name2);
    } catch (_) {
      attr = null;
    }
    arrayPush(DOMPurify.removed, {
      attribute: attr || null,
      from: element
    });
    if (attr) _stripAttributeNode(element, attr, name2);
    else try {
      element.removeAttribute(name2);
    } catch (_) {
    }
    if (name2 === "is") {
      if (RETURN_DOM || RETURN_DOM_FRAGMENT) try {
        _forceRemove(element);
      } catch (_) {
      }
      else try {
        element.setAttribute(name2, "");
      } catch (_) {
      }
    }
  };
  const _isPatchLinkageAttribute = function _isPatchLinkageAttribute2(lcName, lcTag) {
    if (!SAFE_FOR_XML) return false;
    if (lcName === "patchsrc") return true;
    return lcName === "for" && lcTag !== "label" && lcTag !== "output";
  };
  const inPlaceTree = createInPlaceSanitizer({
    getAttributes,
    getChildNodes,
    getParentNode,
    getShadowRoot,
    removeChild,
    MutationObserver,
    readNodeType: _readNodeType,
    readNodeName: _readNodeName,
    isDocumentFragment: (value) => _isDocumentFragment(value),
    stripAttributeNode: _stripAttributeNode,
    isPatchLinkageAttribute: _isPatchLinkageAttribute,
    transformCase: (name2) => transformCaseFunc(name2),
    isAllowedAttribute: (name2) => Boolean(ALLOWED_ATTR[transformCaseFunc(name2)]),
    isSafeForXml: () => SAFE_FOR_XML,
    getRemoved: () => DOMPurify.removed,
    createNodeIterator: (root) => _createNodeIterator(root),
    sanitizeNode(node, root) {
      _sanitizeNode(node, root);
    },
    runShadowNodeHooks(node) {
      _executeHooks(hooks.uponSanitizeShadowNode, node, null);
    }
  });
  const _removeForceBodyMarker = function _removeForceBodyMarker2(body) {
    const marker = getChildNodes(body)[0];
    if (marker && stringToLowerCase(_readNodeName(marker)) === "remove") _forceRemove(marker);
  };
  const _initDocument = function _initDocument2(dirty) {
    let doc = null;
    let leadingWhitespace = null;
    if (FORCE_BODY) dirty = "<remove></remove>" + dirty;
    else {
      const matches = stringMatch(dirty, LEADING_WHITESPACE);
      leadingWhitespace = matches && matches[0];
    }
    if (PARSER_MEDIA_TYPE === "application/xhtml+xml" && NAMESPACE === HTML_NAMESPACE) dirty = '<html xmlns="http://www.w3.org/1999/xhtml"><head></head><body>' + dirty + "</body></html>";
    const dirtyPayload = trustedTypesPolicy ? _createTrustedHTML(dirty) : dirty;
    if (NAMESPACE === HTML_NAMESPACE) try {
      doc = new DOMParser().parseFromString(dirtyPayload, PARSER_MEDIA_TYPE);
    } catch (_) {
    }
    if (!doc || !doc.documentElement) {
      doc = implementation.createDocument(NAMESPACE, "template", null);
      try {
        doc.documentElement.innerHTML = dirtyPayload;
      } catch (_) {
      }
    }
    const body = doc.body || doc.documentElement;
    if (FORCE_BODY) _removeForceBodyMarker(body);
    if (dirty && leadingWhitespace) body.insertBefore(document.createTextNode(leadingWhitespace), body.childNodes[0] || null);
    if (NAMESPACE === HTML_NAMESPACE) return getElementsByTagName.call(doc, WHOLE_DOCUMENT ? "html" : "body")[0];
    return WHOLE_DOCUMENT ? doc.documentElement : body;
  };
  const _createNodeIterator = function _createNodeIterator2(root) {
    let characterDataOnly = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : false;
    const doc = getOwnerDocument ? getOwnerDocument(root) : root.ownerDocument;
    return createNodeIterator.call(doc || root, root, (characterDataOnly ? 0 : NodeFilter.SHOW_ELEMENT) | NodeFilter.SHOW_COMMENT | NodeFilter.SHOW_TEXT | NodeFilter.SHOW_PROCESSING_INSTRUCTION | NodeFilter.SHOW_CDATA_SECTION, null);
  };
  const _stripTemplateExpressions = function _stripTemplateExpressions2(value) {
    value = stringReplace(value, MUSTACHE_EXPR$1, " ");
    value = stringReplace(value, ERB_EXPR$1, " ");
    value = stringReplace(value, TMPLIT_EXPR$1, " ");
    return value;
  };
  const _scrubTemplateExpressions2 = function _scrubTemplateExpressions(node) {
    var _node$querySelectorAl;
    _scrubOwnCharacterData(node);
    const templates = (_node$querySelectorAl = node.querySelectorAll) === null || _node$querySelectorAl === void 0 ? void 0 : _node$querySelectorAl.call(node, "template");
    if (templates) arrayForEach(templates, (tmpl) => {
      if (_isDocumentFragment(tmpl.content)) _scrubTemplateExpressions2(tmpl.content);
    });
  };
  const TABLE_STRUCTURE = "table,tbody,thead,tfoot,tr,colgroup";
  const TABLE_REORDERING_PARTS = "caption caption,caption col,caption colgroup,caption tbody,caption td,caption tfoot,caption th,caption thead,caption tr,td caption,td col,td colgroup,td tbody,td td,td tfoot,td th,td thead,td tr,th caption,th col,th colgroup,th tbody,th td,th tfoot,th th,th thead,th tr";
  const TABLE_CONTENT = addToSet({}, [
    "caption",
    "colgroup",
    "col",
    "thead",
    "tbody",
    "tfoot",
    "tr",
    "td",
    "th",
    "style",
    "script",
    "template"
  ]);
  const _fosterTableContent = function _fosterTableContent2(root) {
    var _root$querySelectorAl;
    if (PARSER_MEDIA_TYPE === "application/xhtml+xml") return;
    const structures = (_root$querySelectorAl = root.querySelectorAll) === null || _root$querySelectorAl === void 0 ? void 0 : _root$querySelectorAl.call(root, TABLE_STRUCTURE);
    if (!structures || structures.length === 0) return;
    arrayForEach(structures, (structure) => {
      arrayForEach(arraySlice(getChildNodes(structure)), (child) => {
        const nodeType = _readNodeType(child);
        if (!(nodeType === NODE_TYPE.text ? regExpTest(NON_WHITESPACE, child.data) : nodeType === NODE_TYPE.element && !TABLE_CONTENT[stringToLowerCase(_readNodeName(child))])) return;
        let table = structure;
        while (table && stringToLowerCase(_readNodeName(table)) !== "table") table = table === root ? null : getParentNode(table);
        const tableParent = table && table !== root ? getParentNode(table) : null;
        if (tableParent) try {
          tableParent.insertBefore(child, table);
        } catch (_) {
        }
      });
    });
  };
  const _tablePartReorders = function _tablePartReorders2(root) {
    var _root$querySelectorAl2;
    if (PARSER_MEDIA_TYPE === "application/xhtml+xml") return false;
    const parts = (_root$querySelectorAl2 = root.querySelectorAll) === null || _root$querySelectorAl2 === void 0 ? void 0 : _root$querySelectorAl2.call(root, TABLE_REORDERING_PARTS);
    if (!parts || parts.length === 0) return false;
    let reorders = false;
    arrayForEach(parts, (part) => {
      if (reorders) return;
      const parent = getParentNode(part);
      const nearest = parent && _readNodeType(parent) === NODE_TYPE.element ? closest(parent, "table,caption,td,th") : null;
      if (nearest && stringToLowerCase(_readNodeName(nearest)) !== "table") reorders = true;
    });
    return reorders;
  };
  const MARKER_TAIL_CHARS = "{}%$<";
  const MARKER_HEAD_CHARS = "{}%>";
  const _mayFormMarker = function _mayFormMarker2(trailing, leading) {
    return stringIndexOf(trailing, "{") !== -1 && stringIndexOf(leading, "{") !== -1 || stringIndexOf(trailing, "}") !== -1 && stringIndexOf(leading, "}") !== -1 || stringIndexOf(trailing, "$") !== -1 && stringIndexOf(leading, "{") !== -1 || stringIndexOf(trailing, "<") !== -1 && stringIndexOf(leading, "%") !== -1 || stringIndexOf(trailing, "%") !== -1 && stringIndexOf(leading, ">") !== -1;
  };
  const _scrubOwnCharacterData = function _scrubOwnCharacterData2(node) {
    _fosterTableContent(node);
    node.normalize();
    const walker = _createNodeIterator(node, true);
    let previousText = null;
    const trailingHalfNodes = [];
    let trailingChars = "";
    let leadingChars = "";
    let currentNode = walker.nextNode();
    while (currentNode) {
      let data = currentNode.data;
      if (regExpTest(NUL, data)) {
        data = stringReplace(data, NUL, "");
        currentNode.data = data;
      }
      if (regExpTest(TMPL_MARKER, data)) {
        data = _stripTemplateExpressions(data);
        currentNode.data = data;
      }
      if (data && _readNodeType(currentNode) === NODE_TYPE.text) {
        const first = data[0];
        const last = data.slice(-1);
        if (stringIndexOf(MARKER_TAIL_CHARS, last) !== -1) {
          trailingChars += last;
          arrayPush(trailingHalfNodes, currentNode);
        }
        if (stringIndexOf(MARKER_HEAD_CHARS, first) !== -1) leadingChars += first;
        if (previousText) {
          const tail = previousText.data;
          const boundary = tail[tail.length - 1] + data[0];
          if (regExpTest(TMPL_MARKER, boundary)) previousText.data = _stripTemplateExpressions(tail + data[0]);
        }
        previousText = currentNode;
      }
      currentNode = walker.nextNode();
    }
    if (_mayFormMarker(trailingChars, leadingChars) && _tablePartReorders(node)) arrayForEach(trailingHalfNodes, (textNode) => {
      textNode.data = stringReplace(textNode.data, TMPL_MARKER_TRAILING, "");
    });
  };
  const _isClobbered = function _isClobbered2(element) {
    const realTagName = getNodeName ? getNodeName(element) : null;
    if (typeof realTagName !== "string") return false;
    if (transformCaseFunc(realTagName) !== "form") return false;
    return typeof element.nodeName !== "string" || typeof element.textContent !== "string" || typeof element.removeChild !== "function" || element.attributes !== getAttributes(element) || typeof element.removeAttribute !== "function" || typeof element.removeAttributeNode !== "function" || typeof element.getAttributeNode !== "function" || typeof element.setAttribute !== "function" || typeof element.namespaceURI !== "string" || typeof element.insertBefore !== "function" || typeof element.hasChildNodes !== "function" || element.nodeType !== getNodeType(element) || element.childNodes !== getChildNodes(element);
  };
  const _nodeTypeOf = function _nodeTypeOf2(value) {
    if (!getNodeType || typeof value !== "object" || value === null) return null;
    try {
      const nodeType = getNodeType(value);
      return typeof nodeType === "number" ? nodeType : null;
    } catch (_) {
      return null;
    }
  };
  const _isDocumentFragment = function _isDocumentFragment2(value) {
    return _nodeTypeOf(value) === NODE_TYPE.documentFragment;
  };
  const _isNode = function _isNode2(value) {
    return _nodeTypeOf(value) !== null;
  };
  function _executeHooks(hooks2, currentNode, data) {
    if (hooks2.length === 0) return;
    arrayForEach(hooks2, (hook) => {
      hook.call(DOMPurify, currentNode, data, CONFIG);
    });
  }
  const _isMalformedElement = function _isMalformedElement2(currentNode, tagName) {
    const isVoid = Boolean(VOID_ELEMENTS[tagName]);
    const literal = Boolean(LITERAL_TEXT_ELEMENTS[tagName]);
    if (!isVoid && !literal && !ESCAPABLE_TEXT_ELEMENTS[tagName]) return false;
    if (_readNamespaceURI(currentNode) !== HTML_NAMESPACE) return false;
    if (isVoid) return currentNode.hasChildNodes();
    if (_isNode(currentNode.firstElementChild)) return true;
    return literal && typeof currentNode.textContent === "string" && regExpTest(ELEMENT_MARKUP_PROBE, currentNode.textContent);
  };
  const _isUnsafeNode = function _isUnsafeNode2(currentNode, tagName, nodeType, root) {
    if (SAFE_FOR_XML && nodeType === NODE_TYPE.element && !(tagName === "body" && getParentNode(currentNode) === root) && currentNode.hasChildNodes() && !_isNode(currentNode.firstElementChild) && regExpTest(ELEMENT_MARKUP_PROBE, currentNode.textContent) && regExpTest(ELEMENT_MARKUP_PROBE, currentNode.innerHTML)) return true;
    if (SAFE_FOR_XML && nodeType === NODE_TYPE.element && _isMalformedElement(currentNode, tagName)) return true;
    if (nodeType === NODE_TYPE.processingInstruction) return true;
    if (SAFE_FOR_XML && nodeType === NODE_TYPE.comment && regExpTest(COMMENT_UNSAFE, currentNode.data)) return true;
    return false;
  };
  const _matchesNameCheck = function _matchesNameCheck2(check, name2) {
    if (check instanceof RegExp) return regExpTest(check, name2);
    if (check instanceof Function) {
      for (var _len = arguments.length, args = new Array(_len > 2 ? _len - 2 : 0), _key = 2; _key < _len; _key++) args[_key - 2] = arguments[_key];
      return Boolean(check(name2, ...args));
    }
    return false;
  };
  const _sanitizeDisallowedNode = function _sanitizeDisallowedNode2(currentNode, tagName, root) {
    if (!FORBID_TAGS[tagName] && _isBasicCustomElement(tagName) && _matchesNameCheck(CUSTOM_ELEMENT_HANDLING.tagNameCheck, tagName)) return false;
    if (KEEP_CONTENT && !FORBID_CONTENTS[tagName] && !FORBID_CONTENTS[stringToLowerCase(tagName)]) {
      const parentNode = getParentNode(currentNode);
      const childNodes = getChildNodes(currentNode);
      if (childNodes && parentNode && currentNode !== root) {
        const childCount = childNodes.length;
        for (let i = childCount - 1; i >= 0; --i) parentNode.insertBefore(childNodes[i], getNextSibling(currentNode));
      }
    }
    _forceRemove(currentNode);
    return true;
  };
  const _forkSharedAllowlist = function _forkSharedAllowlist2(hookList, set2, defaultSet, setConfigSet) {
    if (hookList.length === 0) return set2;
    return set2 === defaultSet || set2 === setConfigSet ? cloneSet(set2) : set2;
  };
  const _handleHookDetachedNode = function _handleHookDetachedNode2(currentNode, root) {
    if (currentNode === root || getParentNode(currentNode) !== null) return false;
    if (IN_PLACE) inPlaceTree.neutralizeSubtree(currentNode);
    inPlaceTree.unmarkVisited(currentNode);
    return true;
  };
  const _sanitizeElements = function _sanitizeElements2(currentNode, root) {
    inPlaceTree.markVisited(currentNode);
    _executeHooks(hooks.beforeSanitizeElements, currentNode, null);
    if (_handleHookDetachedNode(currentNode, root)) return true;
    if (_isClobbered(currentNode)) {
      _forceRemove(currentNode);
      return true;
    }
    const tagName = transformCaseFunc(_readNodeName(currentNode));
    const nodeType = _readNodeType(currentNode);
    ALLOWED_TAGS = _forkSharedAllowlist(hooks.uponSanitizeElement, ALLOWED_TAGS, DEFAULT_ALLOWED_TAGS, SET_CONFIG_ALLOWED_TAGS);
    _executeHooks(hooks.uponSanitizeElement, currentNode, {
      tagName,
      allowedTags: ALLOWED_TAGS
    });
    if (_handleHookDetachedNode(currentNode, root)) return true;
    if (_isUnsafeNode(currentNode, tagName, nodeType, root)) {
      _forceRemove(currentNode);
      return true;
    }
    if ((FORBID_TAGS[tagName] || !ALLOWED_TAGS[tagName] && !(extraTagCheck && extraTagCheck(tagName))) && _sanitizeDisallowedNode(currentNode, tagName, root)) return true;
    if (nodeType === NODE_TYPE.element && !_checkValidNamespace(currentNode)) {
      _forceRemove(currentNode);
      return true;
    }
    if ((tagName === "noscript" || tagName === "noembed" || tagName === "noframes") && regExpTest(FALLBACK_TAG_CLOSE, currentNode.innerHTML)) {
      _forceRemove(currentNode);
      return true;
    }
    if (SAFE_FOR_TEMPLATES && nodeType === NODE_TYPE.text) {
      const text2 = currentNode.textContent;
      const content = _stripTemplateExpressions(text2);
      if (text2 !== content) {
        arrayPush(DOMPurify.removed, { element: currentNode.cloneNode() });
        currentNode.textContent = content;
      }
    }
    _executeHooks(hooks.afterSanitizeElements, currentNode, null);
    return _handleHookDetachedNode(currentNode, root);
  };
  const _isValidAttribute = function _isValidAttribute2(lcTag, lcName, value) {
    if (FORBID_ATTR[lcName]) return false;
    if (_isPatchLinkageAttribute(lcName, lcTag)) return false;
    if (SANITIZE_DOM && (lcName === "id" || lcName === "name") && (value in document || value in formElement)) return false;
    if (ALLOW_DATA_ATTR && regExpTest(DATA_ATTR$1, lcName)) return true;
    if (ALLOW_ARIA_ATTR && regExpTest(ARIA_ATTR$1, lcName)) return true;
    if (!(ALLOWED_ATTR[lcName] || extraAttrCheck && extraAttrCheck(lcName, lcTag))) return _isBasicCustomElement(lcTag) && _matchesNameCheck(CUSTOM_ELEMENT_HANDLING.tagNameCheck, lcTag) && _matchesNameCheck(CUSTOM_ELEMENT_HANDLING.attributeNameCheck, lcName, lcTag) || lcName === "is" && CUSTOM_ELEMENT_HANDLING.allowCustomizedBuiltInElements && _matchesNameCheck(CUSTOM_ELEMENT_HANDLING.tagNameCheck, value);
    if (URI_SAFE_ATTRIBUTES[lcName]) return true;
    const compactValue = stringReplace(value, ATTR_WHITESPACE$1, "");
    if (regExpTest(IS_ALLOWED_URI$1, compactValue)) return true;
    if ((lcName === "src" || lcName === "xlink:href" || lcName === "href") && lcTag !== "script" && stringIndexOf(value, "data:") === 0 && DATA_URI_TAGS[lcTag]) return true;
    if (ALLOW_UNKNOWN_PROTOCOLS && !regExpTest(IS_SCRIPT_OR_DATA$1, compactValue)) return true;
    return !value;
  };
  const RESERVED_CUSTOM_ELEMENT_NAMES = addToSet({}, [
    "annotation-xml",
    "color-profile",
    "font-face",
    "font-face-format",
    "font-face-name",
    "font-face-src",
    "font-face-uri",
    "missing-glyph"
  ]);
  const _isBasicCustomElement = function _isBasicCustomElement2(tagName) {
    return !RESERVED_CUSTOM_ELEMENT_NAMES[stringToLowerCase(tagName)] && regExpTest(CUSTOM_ELEMENT$1, tagName);
  };
  const _applyTrustedTypesToAttribute = function _applyTrustedTypesToAttribute2(lcTag, lcName, namespaceURI, value) {
    if (trustedTypesPolicy && typeof trustedTypes === "object" && typeof trustedTypes.getAttributeType === "function" && !namespaceURI) switch (trustedTypes.getAttributeType(lcTag, lcName)) {
      case "TrustedHTML":
        return _createTrustedHTML(value);
      case "TrustedScriptURL":
        return _createTrustedScriptURL(value);
    }
    return value;
  };
  const _setAttributeValue = function _setAttributeValue2(currentNode, name2, namespaceURI, value) {
    try {
      if (namespaceURI) currentNode.setAttributeNS(namespaceURI, name2, value);
      else currentNode.setAttribute(name2, value);
      if (_isClobbered(currentNode)) {
        _forceRemove(currentNode);
        return false;
      }
      return true;
    } catch (_) {
      _removeAttribute(name2, currentNode);
      return false;
    }
  };
  const _isUnsafeAttributeValue = function _isUnsafeAttributeValue2(name2, value) {
    if (SAFE_FOR_XML && regExpTest(ATTR_VALUE_BREAKOUT, value)) return true;
    return stringToLowerCase(name2) === "attributename" && stringIndexOf(value, "href") !== -1;
  };
  const _sanitizeAttributes = function _sanitizeAttributes2(currentNode, root) {
    _executeHooks(hooks.beforeSanitizeAttributes, currentNode, null);
    if (_handleHookDetachedNode(currentNode, root)) return;
    const attributes = _readAttributes(currentNode);
    if (!attributes || _isClobbered(currentNode)) return;
    ALLOWED_ATTR = _forkSharedAllowlist(hooks.uponSanitizeAttribute, ALLOWED_ATTR, DEFAULT_ALLOWED_ATTR, SET_CONFIG_ALLOWED_ATTR);
    const hookEvent = {
      attrName: "",
      attrValue: "",
      keepAttr: true,
      allowedAttributes: ALLOWED_ATTR,
      forceKeepAttr: void 0
    };
    let l = attributes.length;
    const lcTag = transformCaseFunc(_readNodeName(currentNode));
    while (l--) {
      const attr = attributes[l];
      if (!attr) continue;
      const name2 = attr.name, namespaceURI = attr.namespaceURI, attrValue = attr.value;
      const lcName = transformCaseFunc(name2);
      const initValue = attrValue;
      let value = name2 === "value" ? initValue : stringTrim(initValue);
      let recreatedNamedProp = false;
      hookEvent.attrName = lcName;
      hookEvent.attrValue = value;
      hookEvent.keepAttr = true;
      hookEvent.forceKeepAttr = void 0;
      _executeHooks(hooks.uponSanitizeAttribute, currentNode, hookEvent);
      value = hookEvent.attrValue;
      if (SANITIZE_NAMED_PROPS && (lcName === "id" || lcName === "name") && stringIndexOf(value, SANITIZE_NAMED_PROPS_PREFIX) !== 0) {
        _removeAttribute(name2, currentNode, attr);
        value = SANITIZE_NAMED_PROPS_PREFIX + value;
        recreatedNamedProp = true;
      }
      if (_isUnsafeAttributeValue(name2, value)) {
        _removeAttribute(name2, currentNode, attr);
        continue;
      }
      if (hookEvent.forceKeepAttr) continue;
      if (!hookEvent.keepAttr) {
        _removeAttribute(name2, currentNode, attr);
        continue;
      }
      if (!ALLOW_SELF_CLOSE_IN_ATTR && regExpTest(SELF_CLOSING_TAG, value)) {
        _removeAttribute(name2, currentNode, attr);
        continue;
      }
      if (SAFE_FOR_TEMPLATES) value = _stripTemplateExpressions(value);
      if (!_isValidAttribute(lcTag, lcName, value)) {
        _removeAttribute(name2, currentNode, attr);
        continue;
      }
      value = _applyTrustedTypesToAttribute(lcTag, lcName, namespaceURI, value);
      if (value !== initValue) {
        if (_setAttributeValue(currentNode, name2, namespaceURI, value) && recreatedNamedProp) arrayPop(DOMPurify.removed);
      }
    }
    _executeHooks(hooks.afterSanitizeAttributes, currentNode, null);
    _handleHookDetachedNode(currentNode, root);
  };
  const _sanitizeNode = function _sanitizeNode2(node, root) {
    _sanitizeElements(node, root);
    _sanitizeAttributes(node, root);
    if (_isDocumentFragment(node.content)) _sanitizeShadowDOM2(node.content);
  };
  const _sanitizeMirrorCopies = function _sanitizeMirrorCopies2(root) {
    var _root$querySelectorAl3;
    if (!ALLOWED_TAGS.selectedcontent && !extraTagCheck) return;
    const mirrors = (_root$querySelectorAl3 = root.querySelectorAll) === null || _root$querySelectorAl3 === void 0 ? void 0 : _root$querySelectorAl3.call(root, "selectedcontent");
    if (!mirrors || mirrors.length === 0) return;
    arrayForEach(arraySlice(mirrors), (mirror) => {
      const iterator = _createNodeIterator(mirror);
      let node = iterator.nextNode();
      while (node = iterator.nextNode()) _sanitizeNode(node, mirror);
    });
  };
  const _isSanitizedShadowRoot = function _isSanitizedShadowRoot2(shadowRoot) {
    return SANITIZED_SHADOW_ROOTS !== null && setHas(SANITIZED_SHADOW_ROOTS, shadowRoot);
  };
  const _sanitizeShadowDOM2 = function _sanitizeShadowDOM(fragment) {
    if (SANITIZED_SHADOW_ROOTS) setAdd(SANITIZED_SHADOW_ROOTS, fragment);
    let shadowNode = null;
    const shadowIterator = _createNodeIterator(fragment);
    _executeHooks(hooks.beforeSanitizeShadowDOM, fragment, null);
    while (shadowNode = shadowIterator.nextNode()) {
      _executeHooks(hooks.uponSanitizeShadowNode, shadowNode, null);
      _sanitizeNode(shadowNode, fragment);
      if (_readNodeType(shadowNode) === NODE_TYPE.element) {
        const innerSr = getShadowRoot(shadowNode);
        if (_isDocumentFragment(innerSr) && !_isSanitizedShadowRoot(innerSr)) {
          _sanitizeAttachedShadowRoots(innerSr);
          _sanitizeShadowDOM2(innerSr);
        }
      }
    }
    _sanitizeMirrorCopies(fragment);
    if (SAFE_FOR_TEMPLATES) _scrubOwnCharacterData(fragment);
    _executeHooks(hooks.afterSanitizeShadowDOM, fragment, null);
  };
  const _sanitizeAttachedShadowRoots = function _sanitizeAttachedShadowRoots2(root) {
    const stack = [{
      node: root,
      shadow: null
    }];
    while (stack.length > 0) {
      const item = stack.pop();
      if (item.shadow) {
        if (!_isSanitizedShadowRoot(item.shadow)) _sanitizeShadowDOM2(item.shadow);
        continue;
      }
      const node = item.node;
      const isElement = _readNodeType(node) === NODE_TYPE.element;
      const childNodes = getChildNodes(node);
      if (childNodes) for (let i = childNodes.length - 1; i >= 0; --i) stack.push({
        node: childNodes[i],
        shadow: null
      });
      if (isElement) {
        const rootName = getNodeName ? getNodeName(node) : null;
        if (typeof rootName === "string" && transformCaseFunc(rootName) === "template") {
          const content = node.content;
          if (_isDocumentFragment(content)) stack.push({
            node: content,
            shadow: null
          });
        }
      }
      if (isElement) {
        const sr = getShadowRoot(node);
        if (_isDocumentFragment(sr)) stack.push({
          node: null,
          shadow: sr
        }, {
          node: sr,
          shadow: null
        });
      }
    }
  };
  const _sanitize = function _sanitize2(dirty) {
    let cfg = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {};
    let body = null;
    let importedNode = null;
    let currentNode = null;
    let returnNode = null;
    if (!dirty) dirty = "";
    if (typeof dirty !== "string" && !_isNode(dirty)) {
      dirty = stringifyValue(dirty);
      if (typeof dirty !== "string") throw typeErrorCreate("dirty is not a string, aborting");
    }
    if (!DOMPurify.isSupported) return dirty;
    if (SET_CONFIG) {
      ALLOWED_TAGS = SET_CONFIG_ALLOWED_TAGS;
      ALLOWED_ATTR = SET_CONFIG_ALLOWED_ATTR;
    } else _parseConfig(cfg);
    ACTIVE_CONFIG = CONFIG;
    DOMPurify.removed = [];
    const inPlace = IN_PLACE && typeof dirty !== "string" && _isNode(dirty);
    let inPlaceNodes = [];
    const outerTracking = inPlaceTree.saveTracking();
    SANITIZED_SHADOW_ROOTS = _isNode(dirty) ? setCreate() : null;
    if (inPlace) {
      inPlaceTree.neutralizePatchLinkage(dirty);
      inPlaceNodes = inPlaceTree.collectLiveNodes(dirty);
      const nn = _readNodeName(dirty);
      if (typeof nn === "string") {
        const tagName = transformCaseFunc(nn);
        if (!ALLOWED_TAGS[tagName] || FORBID_TAGS[tagName]) {
          inPlaceTree.failClosed(dirty, inPlaceNodes);
          throw typeErrorCreate("root node is forbidden and cannot be sanitized in-place");
        }
      }
      if (_isClobbered(dirty)) {
        inPlaceTree.failClosed(dirty, inPlaceNodes);
        throw typeErrorCreate("root node is clobbered and cannot be sanitized in-place");
      }
      inPlaceTree.startTracking();
    } else if (_isNode(dirty)) {
      body = _initDocument("<!---->");
      const scratchDocument = body.ownerDocument;
      importedNode = scratchDocument.importNode(dirty, true);
      const isHtmlElement = importedNode.nodeType === NODE_TYPE.element && _readNamespaceURI(importedNode) === HTML_NAMESPACE;
      if (isHtmlElement && scratchDocument.body && importedNode.nodeName === "BODY") {
        scratchDocument.documentElement.replaceChild(importedNode, scratchDocument.body);
        body = importedNode;
      } else if (isHtmlElement && importedNode.nodeName === "HTML") {
        scratchDocument.replaceChild(importedNode, scratchDocument.documentElement);
        body = importedNode;
      } else body.appendChild(importedNode);
      _sanitizeAttachedShadowRoots(body);
    } else {
      if (!RETURN_DOM && !SAFE_FOR_TEMPLATES && !WHOLE_DOCUMENT && dirty.indexOf("<") === -1) return _signOutput(dirty);
      body = _initDocument(dirty);
      if (!body) return RETURN_DOM ? null : RETURN_TRUSTED_TYPE ? emptyHTML : "";
    }
    const walkRoot = inPlace ? dirty : body;
    let mirrorObserver = null;
    try {
      if (inPlace) {
        mirrorObserver = inPlaceTree.observeMirrorTargets(inPlaceNodes);
        _sanitizeAttachedShadowRoots(dirty);
      }
      const nodeIterator = _createNodeIterator(walkRoot);
      while (currentNode = nodeIterator.nextNode()) _sanitizeNode(currentNode, walkRoot);
      if (inPlace) inPlaceTree.sanitizeUnvisitedNodes(dirty, inPlaceNodes);
      else _sanitizeMirrorCopies(body);
    } catch (error) {
      if (inPlace) inPlaceTree.failClosed(dirty, inPlaceNodes);
      throw error;
    } finally {
      if (mirrorObserver) inPlaceTree.neutralizeMirrorCopies(mirrorObserver);
      inPlaceTree.restoreTracking(outerTracking);
    }
    if (inPlace) {
      if (inPlaceTree.neutralizeDiscarded(dirty, inPlaceNodes)) throw typeErrorCreate("a node selected for removal could not be safely returned; refusing to sanitize in place");
      if (SAFE_FOR_TEMPLATES) _scrubTemplateExpressions2(dirty);
      return dirty;
    }
    if (RETURN_DOM) {
      if (SAFE_FOR_TEMPLATES) _scrubTemplateExpressions2(body);
      if (RETURN_DOM_FRAGMENT) {
        returnNode = createDocumentFragment.call(body.ownerDocument);
        while (body.firstChild) returnNode.appendChild(body.firstChild);
      } else returnNode = body;
      if (ALLOWED_ATTR.shadowroot || ALLOWED_ATTR.shadowrootmode) returnNode = importNode.call(originalDocument, returnNode, true);
      return returnNode;
    }
    if (SAFE_FOR_TEMPLATES) _scrubOwnCharacterData(body);
    let serializedHTML = WHOLE_DOCUMENT ? body.outerHTML : body.innerHTML;
    if (WHOLE_DOCUMENT && ALLOWED_TAGS["!doctype"] && body.ownerDocument && body.ownerDocument.doctype && body.ownerDocument.doctype.name && regExpTest(DOCTYPE_NAME, body.ownerDocument.doctype.name)) serializedHTML = "<!DOCTYPE " + body.ownerDocument.doctype.name + ">\n" + serializedHTML;
    return _signOutput(serializedHTML);
  };
  DOMPurify.sanitize = function(dirty) {
    let cfg = arguments.length > 1 && arguments[1] !== void 0 ? arguments[1] : {};
    const outerConfig = ACTIVE_CONFIG;
    const outerTags = ALLOWED_TAGS;
    const outerAttr = ALLOWED_ATTR;
    const outerRemoved = DOMPurify.removed;
    const outerShadowRoots = SANITIZED_SHADOW_ROOTS;
    ACTIVE_CONFIG = null;
    try {
      return _sanitize(dirty, cfg);
    } finally {
      ACTIVE_CONFIG = outerConfig;
      SANITIZED_SHADOW_ROOTS = outerShadowRoots;
      if (outerConfig) {
        if (!SET_CONFIG) _parseConfig(outerConfig);
        ALLOWED_TAGS = outerTags;
        ALLOWED_ATTR = outerAttr;
        DOMPurify.removed = outerRemoved;
      }
    }
  };
  DOMPurify.setConfig = function() {
    let cfg = arguments.length > 0 && arguments[0] !== void 0 ? arguments[0] : {};
    _parseConfig(cfg);
    SET_CONFIG = true;
    SET_CONFIG_ALLOWED_TAGS = ALLOWED_TAGS;
    SET_CONFIG_ALLOWED_ATTR = ALLOWED_ATTR;
  };
  DOMPurify.clearConfig = function() {
    CONFIG = null;
    SET_CONFIG = false;
    SET_CONFIG_ALLOWED_TAGS = null;
    SET_CONFIG_ALLOWED_ATTR = null;
    trustedTypesPolicy = defaultTrustedTypesPolicy;
    emptyHTML = "";
  };
  DOMPurify.isValidAttribute = function(tag, attr, value) {
    if (!CONFIG) _parseConfig({});
    const lcTag = transformCaseFunc(tag);
    const lcName = transformCaseFunc(attr);
    if (typeof value === "string" && (_isUnsafeAttributeValue(attr, value) || !ALLOW_SELF_CLOSE_IN_ATTR && regExpTest(SELF_CLOSING_TAG, value))) return false;
    return _isValidAttribute(lcTag, lcName, value);
  };
  DOMPurify.addHook = function(entryPoint, hookFunction) {
    if (typeof hookFunction !== "function") return;
    if (!objectHasOwnProperty(hooks, entryPoint)) return;
    arrayPush(hooks[entryPoint], hookFunction);
  };
  DOMPurify.removeHook = function(entryPoint, hookFunction) {
    if (!objectHasOwnProperty(hooks, entryPoint)) return;
    if (hookFunction !== void 0) {
      const index = arrayLastIndexOf(hooks[entryPoint], hookFunction);
      return index === -1 ? void 0 : arraySplice(hooks[entryPoint], index, 1)[0];
    }
    return arrayPop(hooks[entryPoint]);
  };
  DOMPurify.removeHooks = function(entryPoint) {
    if (!objectHasOwnProperty(hooks, entryPoint)) return;
    hooks[entryPoint] = [];
  };
  DOMPurify.removeAllHooks = function() {
    hooks = _createHooksMap();
  };
  return DOMPurify;
}
var purify_default = createDOMPurify();
const CONTEXT_TOKEN_PREFIX = "RCPCTX1:";
function toBase64Url(text2) {
  const bytes = new TextEncoder().encode(text2);
  let binary2 = "";
  for (let i = 0; i < bytes.length; i++) binary2 += String.fromCharCode(bytes[i]);
  return btoa(binary2).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
function encodeContextToken(doc) {
  return `${CONTEXT_TOKEN_PREFIX}${toBase64Url(JSON.stringify(doc))}`;
}
const CANVAS_MIME = "application/vnd.rivulet.canvas+json";
function escapeHtml(s) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
}
function sanitizeHtml(raw) {
  if (typeof window !== "undefined" && purify_default) {
    return purify_default.sanitize(raw, { FORBID_TAGS: ["script", "iframe", "object", "embed", "foreignObject"], FORBID_ATTR: ["onerror", "onload", "onclick"], ALLOW_DATA_ATTR: false });
  }
  if (/<\s*(script|iframe|object|embed|foreignObject)\b|\bon[a-z]+\s*=|javascript:/i.test(raw)) return escapeHtml(raw);
  return raw;
}
function sanitizeSvg(raw) {
  if (/<\s*(script|iframe|foreignObject|image)\b|\bon[a-z]+\s*=|javascript:|data:text\/html/i.test(raw)) {
    throw new Error("SVG contains forbidden script, event handler, external image or data:text/html URI");
  }
  if (typeof window !== "undefined" && purify_default) {
    const clean = purify_default.sanitize(raw, { USE_PROFILES: { svg: true, svgFilters: true }, FORBID_TAGS: ["script", "foreignObject", "image"] });
    return clean;
  }
  return raw;
}
function staticPreviewHtml(doc, boundaryEdges) {
  const items2 = Object.values(doc.nodes).filter((n) => !n.hidden).sort((a, b) => a.z - b.z).slice(0, 100).map((n) => `<li><code>${escapeHtml(n.id)}</code> ${escapeHtml(typeof n.props.label === "string" ? n.props.label : n.type)}</li>`).join("");
  const bounds = boundaryEdges.length ? `<p>${boundaryEdges.length} external boundary reference(s) (excluded from canonical export)</p>` : "";
  return sanitizeHtml(`<article data-rcp-doc="${escapeHtml(doc.id)}"><h1>${escapeHtml(doc.title)}</h1><p>Rivulet Canvas ${escapeHtml(doc.schemaVersion)} · revision ${doc.revision}</p><ul>${items2}</ul>${bounds}</article>`);
}
function buildClipboardPayload(doc, scope2, selectedIds = []) {
  const closure = scope2 === "document" ? { document: redactDocumentCredentials(doc), boundaryEdges: [] } : extractSelection(doc, selectedIds);
  const subset = closure.document;
  const markdown = exportMarkdown(subset);
  const boundaryNote = closure.boundaryEdges.length ? `
> External boundary references (not embedded): ${closure.boundaryEdges.map((e) => `\`${e.from} -> ${e.to}\` (${e.edgeKind}, ${e.kind})`).join("; ")}
` : "";
  const selectionNote = scope2 === "document" ? "" : `
Selected IDs: ${selectedIds.join(", ")}
`;
  const plainText = `${markdown}${boundaryNote}${selectionNote}

Portable context token (newline-free): ${encodeContextToken(subset)}
`;
  return {
    [CANVAS_MIME]: JSON.stringify(subset),
    "text/plain": plainText,
    "text/html": staticPreviewHtml(subset, closure.boundaryEdges),
    document: subset,
    boundaryEdges: closure.boundaryEdges
  };
}
var require$1 = createRequire("/");
var _a;
var Worker;
var isMarkedAsUntransferable;
try {
  _a = require$1("worker_threads"), Worker = _a.Worker, isMarkedAsUntransferable = _a.isMarkedAsUntransferable;
} catch (e) {
}
var u8 = Uint8Array, u16 = Uint16Array, i32 = Int32Array;
var fleb = new u8([
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  0,
  1,
  1,
  1,
  1,
  2,
  2,
  2,
  2,
  3,
  3,
  3,
  3,
  4,
  4,
  4,
  4,
  5,
  5,
  5,
  5,
  0,
  /* unused */
  0,
  0,
  /* impossible */
  0
]);
var fdeb = new u8([
  0,
  0,
  0,
  0,
  1,
  1,
  2,
  2,
  3,
  3,
  4,
  4,
  5,
  5,
  6,
  6,
  7,
  7,
  8,
  8,
  9,
  9,
  10,
  10,
  11,
  11,
  12,
  12,
  13,
  13,
  /* unused */
  0,
  0
]);
var clim = new u8([16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15]);
var freb = function(eb, start) {
  var b = new u16(31);
  for (var i = 0; i < 31; ++i) {
    b[i] = start += 1 << eb[i - 1];
  }
  var r = new i32(b[30]);
  for (var i = 1; i < 30; ++i) {
    for (var j = b[i]; j < b[i + 1]; ++j) {
      r[j] = j - b[i] << 5 | i;
    }
  }
  return { b, r };
};
var _a = freb(fleb, 2), fl = _a.b, revfl = _a.r;
fl[28] = 258, revfl[258] = 28;
var _b = freb(fdeb, 0);
_b.b;
var revfd = _b.r;
var rev = new u16(32768);
for (var i = 0; i < 32768; ++i) {
  var x = (i & 43690) >> 1 | (i & 21845) << 1;
  x = (x & 52428) >> 2 | (x & 13107) << 2;
  x = (x & 61680) >> 4 | (x & 3855) << 4;
  rev[i] = ((x & 65280) >> 8 | (x & 255) << 8) >> 1;
}
var hMap = (function(cd, mb, r) {
  var s = cd.length;
  var i = 0;
  var l = new u16(mb);
  for (; i < s; ++i) {
    if (cd[i])
      ++l[cd[i] - 1];
  }
  var le = new u16(mb);
  for (i = 1; i < mb; ++i) {
    le[i] = le[i - 1] + l[i - 1] << 1;
  }
  var co;
  if (r) {
    co = new u16(1 << mb);
    var rvb = 15 - mb;
    for (i = 0; i < s; ++i) {
      if (cd[i]) {
        var sv = i << 4 | cd[i];
        var r_1 = mb - cd[i];
        var v = le[cd[i] - 1]++ << r_1;
        for (var m = v | (1 << r_1) - 1; v <= m; ++v) {
          co[rev[v] >> rvb] = sv;
        }
      }
    }
  } else {
    co = new u16(s);
    for (i = 0; i < s; ++i) {
      if (cd[i]) {
        co[i] = rev[le[cd[i] - 1]++] >> 15 - cd[i];
      }
    }
  }
  return co;
});
var flt = new u8(288);
for (var i = 0; i < 144; ++i)
  flt[i] = 8;
for (var i = 144; i < 256; ++i)
  flt[i] = 9;
for (var i = 256; i < 280; ++i)
  flt[i] = 7;
for (var i = 280; i < 288; ++i)
  flt[i] = 8;
var fdt = new u8(32);
for (var i = 0; i < 32; ++i)
  fdt[i] = 5;
var flm = /* @__PURE__ */ hMap(flt, 9, 0);
var fdm = /* @__PURE__ */ hMap(fdt, 5, 0);
var shft = function(p) {
  return (p + 7) / 8 | 0;
};
var slc = function(v, s, e) {
  if (s == null || s < 0)
    s = 0;
  if (e == null || e > v.length)
    e = v.length;
  return new u8(v.subarray(s, e));
};
var ec = [
  "unexpected EOF",
  "invalid block type",
  "invalid length/literal",
  "invalid distance",
  "stream finished",
  "no stream handler",
  ,
  // determined by compression function
  "no callback",
  "invalid UTF-8 data",
  "invalid extra field",
  "date not in range 1980-2099",
  "filename too long",
  "stream finishing",
  "invalid zip data",
  // determined by unknown compression method
  "comment too long"
];
var err = function(ind, msg, nt) {
  var e = new Error(msg || ec[ind]);
  e.code = ind;
  if (Error.captureStackTrace)
    Error.captureStackTrace(e, err);
  if (!nt)
    throw e;
  return e;
};
var wbits = function(d, p, v) {
  v <<= p & 7;
  var o = p / 8 | 0;
  d[o] |= v;
  d[o + 1] |= v >> 8;
};
var wbits16 = function(d, p, v) {
  v <<= p & 7;
  var o = p / 8 | 0;
  d[o] |= v;
  d[o + 1] |= v >> 8;
  d[o + 2] |= v >> 16;
};
var hTree = function(d, mb) {
  var t = [];
  for (var i = 0; i < d.length; ++i) {
    if (d[i])
      t.push({ s: i, f: d[i] });
  }
  var s = t.length;
  var t2 = t.slice();
  if (s <= 1) {
    var c = s && t[0].s;
    var v = new u8(c + 1);
    v[c] = 1;
    return { t: v, l: 1 };
  }
  t.sort(function(a, b) {
    return a.f - b.f;
  });
  t.push({ s: -1, f: 25001 });
  var l = t[0], r = t[1], i0 = 0, i1 = 1, i2 = 2;
  t[0] = { s: -1, f: l.f + r.f, l, r };
  while (i1 != s - 1) {
    l = t[t[i0].f < t[i2].f ? i0++ : i2++];
    r = t[i0 != i1 && t[i0].f < t[i2].f ? i0++ : i2++];
    t[i1++] = { s: -1, f: l.f + r.f, l, r };
  }
  var maxSym = t2[0].s;
  for (var i = 1; i < s; ++i) {
    if (t2[i].s > maxSym)
      maxSym = t2[i].s;
  }
  var tr = new u16(maxSym + 1);
  var mbt = ln(t[i1 - 1], tr, 0);
  if (mbt > mb) {
    var i = 0, dt = 0;
    var lft = mbt - mb, cst2 = 1 << lft;
    t2.sort(function(a, b) {
      return tr[b.s] - tr[a.s] || a.f - b.f;
    });
    for (; i < s; ++i) {
      var i2_1 = t2[i].s;
      if (tr[i2_1] > mb) {
        dt += cst2 - (1 << mbt - tr[i2_1]);
        tr[i2_1] = mb;
      } else
        break;
    }
    dt >>= lft;
    while (dt > 0) {
      var i2_2 = t2[i].s;
      if (tr[i2_2] < mb)
        dt -= 1 << mb - tr[i2_2]++ - 1;
      else
        ++i;
    }
    for (; i >= 0 && dt; --i) {
      var i2_3 = t2[i].s;
      if (tr[i2_3] == mb) {
        --tr[i2_3];
        ++dt;
      }
    }
    mbt = mb;
  }
  return { t: new u8(tr), l: mbt };
};
var ln = function(n, l, d) {
  return n.s == -1 ? Math.max(ln(n.l, l, d + 1), ln(n.r, l, d + 1)) : l[n.s] = d;
};
var lc = function(c) {
  var s = c.length;
  while (s && !c[--s])
    ;
  var cl = new u16(++s);
  var cli = 0, cln = c[0], cls = 1;
  var w = function(v) {
    cl[cli++] = v;
  };
  for (var i = 1; i <= s; ++i) {
    if (c[i] == cln && i != s)
      ++cls;
    else {
      if (!cln && cls > 2) {
        for (; cls > 138; cls -= 138)
          w(32754);
        if (cls > 2) {
          w(cls > 10 ? cls - 11 << 5 | 28690 : cls - 3 << 5 | 12305);
          cls = 0;
        }
      } else if (cls > 3) {
        w(cln), --cls;
        for (; cls > 6; cls -= 6)
          w(8304);
        if (cls > 2)
          w(cls - 3 << 5 | 8208), cls = 0;
      }
      while (cls--)
        w(cln);
      cls = 1;
      cln = c[i];
    }
  }
  return { c: cl.subarray(0, cli), n: s };
};
var clen = function(cf, cl) {
  var l = 0;
  for (var i = 0; i < cl.length; ++i)
    l += cf[i] * cl[i];
  return l;
};
var wfblk = function(out, pos, dat) {
  var s = dat.length;
  var o = shft(pos + 2);
  out[o] = s;
  out[o + 1] = s >> 8;
  out[o + 2] = out[o] ^ 255;
  out[o + 3] = out[o + 1] ^ 255;
  for (var i = 0; i < s; ++i)
    out[o + i + 4] = dat[i];
  return (o + 4 + s) * 8;
};
var wblk = function(dat, out, final, syms, lf, df, eb, li, bs, bl, p) {
  wbits(out, p++, final);
  ++lf[256];
  var _a2 = hTree(lf, 15), dlt = _a2.t, mlb = _a2.l;
  var _b2 = hTree(df, 15), ddt = _b2.t, mdb = _b2.l;
  var _c = lc(dlt), lclt = _c.c, nlc = _c.n;
  var _d = lc(ddt), lcdt = _d.c, ndc = _d.n;
  var lcfreq = new u16(19);
  for (var i = 0; i < lclt.length; ++i)
    ++lcfreq[lclt[i] & 31];
  for (var i = 0; i < lcdt.length; ++i)
    ++lcfreq[lcdt[i] & 31];
  var _e = hTree(lcfreq, 7), lct = _e.t, mlcb = _e.l;
  var nlcc = 19;
  for (; nlcc > 4 && !lct[clim[nlcc - 1]]; --nlcc)
    ;
  var flen = bl + 5 << 3;
  var ftlen = clen(lf, flt) + clen(df, fdt) + eb;
  var dtlen = clen(lf, dlt) + clen(df, ddt) + eb + 14 + 3 * nlcc + clen(lcfreq, lct) + 2 * lcfreq[16] + 3 * lcfreq[17] + 7 * lcfreq[18];
  if (bs >= 0 && flen <= ftlen && flen <= dtlen)
    return wfblk(out, p, dat.subarray(bs, bs + bl));
  var lm, ll, dm, dl;
  wbits(out, p, 1 + (dtlen < ftlen)), p += 2;
  if (dtlen < ftlen) {
    lm = hMap(dlt, mlb, 0), ll = dlt, dm = hMap(ddt, mdb, 0), dl = ddt;
    var llm = hMap(lct, mlcb, 0);
    wbits(out, p, nlc - 257);
    wbits(out, p + 5, ndc - 1);
    wbits(out, p + 10, nlcc - 4);
    p += 14;
    for (var i = 0; i < nlcc; ++i)
      wbits(out, p + 3 * i, lct[clim[i]]);
    p += 3 * nlcc;
    var lcts = [lclt, lcdt];
    for (var it = 0; it < 2; ++it) {
      var clct = lcts[it];
      for (var i = 0; i < clct.length; ++i) {
        var len = clct[i] & 31;
        wbits(out, p, llm[len]), p += lct[len];
        if (len > 15)
          wbits(out, p, clct[i] >> 5 & 127), p += clct[i] >> 12;
      }
    }
  } else {
    lm = flm, ll = flt, dm = fdm, dl = fdt;
  }
  for (var i = 0; i < li; ++i) {
    var sym = syms[i];
    if (sym > 255) {
      var len = sym >> 18 & 31;
      wbits16(out, p, lm[len + 257]), p += ll[len + 257];
      if (len > 7)
        wbits(out, p, sym >> 23 & 31), p += fleb[len];
      var dst = sym & 31;
      wbits16(out, p, dm[dst]), p += dl[dst];
      if (dst > 3)
        wbits16(out, p, sym >> 5 & 8191), p += fdeb[dst];
    } else {
      wbits16(out, p, lm[sym]), p += ll[sym];
    }
  }
  wbits16(out, p, lm[256]);
  return p + ll[256];
};
var deo = /* @__PURE__ */ new i32([65540, 131080, 131088, 131104, 262176, 1048704, 1048832, 2114560, 2117632]);
var et = /* @__PURE__ */ new u8(0);
var dflt = function(dat, lvl, plvl, pre, post, st) {
  var s = st.z == null ? dat.length : st.z;
  var o = new u8(pre + s + 5 * (1 + Math.ceil(s / 7e3)) + post);
  var w = o.subarray(pre, o.length - post);
  var lst = st.l;
  var pos = (st.r || 0) & 7, wi = st.w || 0;
  if (lvl) {
    if (pos)
      w[0] = st.r >> 3;
    var opt = deo[lvl - 1];
    var n = opt >> 13, c = opt & 8191;
    var msk_1 = (1 << plvl) - 1;
    var prev = st.p || new u16(32768), head = st.h || new u16(msk_1 + 1);
    var bs1_1 = Math.ceil(plvl / 3), bs2_1 = 2 * bs1_1;
    var hsh = function(i2) {
      return (dat[i2] ^ dat[i2 + 1] << bs1_1 ^ dat[i2 + 2] << bs2_1) & msk_1;
    };
    var syms = new i32(25e3);
    var lf = new u16(288), df = new u16(32);
    var lc_1 = 0, eb = 0, i = st.i || 0, li = 0, bs = wi;
    for (; i + 2 < s; ++i) {
      var hv = hsh(i);
      var imod = i & 32767, pimod = head[hv];
      prev[imod] = pimod;
      head[hv] = imod;
      if (wi <= i) {
        var rem = s - i;
        if ((lc_1 > 7e3 || li > 24576) && (rem > 423 || !lst)) {
          pos = wblk(dat, w, 0, syms, lf, df, eb, li, bs, i - bs, pos);
          li = lc_1 = eb = 0, bs = i;
          for (var j = 0; j < 286; ++j)
            lf[j] = 0;
          for (var j = 0; j < 30; ++j)
            df[j] = 0;
        }
        var l = 2, d = 0, ch_1 = c, dif = imod - pimod & 32767;
        if (rem > 2 && hv == hsh(i - dif)) {
          var maxn = Math.min(n, rem) - 1;
          var maxd = Math.min(32767, i);
          var ml = Math.min(258, rem);
          while (dif <= maxd && --ch_1 && imod != pimod) {
            if (dat[i + l] == dat[i + l - dif]) {
              var nl = 0;
              for (; nl < ml && dat[i + nl] == dat[i + nl - dif]; ++nl)
                ;
              if (nl > l) {
                l = nl, d = dif;
                if (nl > maxn)
                  break;
                var mmd = Math.min(dif, nl - 2);
                var md = 0;
                for (var j = 0; j < mmd; ++j) {
                  var ti = i - dif + j & 32767;
                  var pti = prev[ti];
                  var cd = ti - pti & 32767;
                  if (cd > md)
                    md = cd, pimod = ti;
                }
              }
            }
            imod = pimod, pimod = prev[imod];
            dif += imod - pimod & 32767;
          }
        }
        if (d) {
          syms[li++] = 268435456 | revfl[l] << 18 | revfd[d];
          var lin = revfl[l] & 31, din = revfd[d] & 31;
          eb += fleb[lin] + fdeb[din];
          ++lf[257 + lin];
          ++df[din];
          wi = i + l;
          ++lc_1;
        } else {
          syms[li++] = dat[i];
          ++lf[dat[i]];
        }
      }
    }
    for (i = Math.max(i, wi); i < s; ++i) {
      syms[li++] = dat[i];
      ++lf[dat[i]];
    }
    pos = wblk(dat, w, lst, syms, lf, df, eb, li, bs, i - bs, pos);
    if (!lst) {
      st.r = pos & 7 | w[pos / 8 | 0] << 3;
      pos -= 7;
      st.h = head, st.p = prev, st.i = i;
    }
  } else {
    var z = Math.max(s, wi + lst);
    for (var i = wi; i < z; i += 65535) {
      var e = i + 65535;
      if (e >= s) {
        w[pos / 8 | 0] = lst;
        e = s;
      }
      pos = wfblk(w, pos + 1, dat.subarray(i, e));
    }
    st.i = s;
  }
  return slc(o, 0, pre + shft(pos) + post);
};
var crct = /* @__PURE__ */ (function() {
  var t = new Int32Array(256);
  for (var i = 0; i < 256; ++i) {
    var c = i, k = 9;
    while (--k)
      c = (c & 1 && -306674912) ^ c >>> 1;
    t[i] = c;
  }
  return t;
})();
var crc = function() {
  var c = -1;
  return {
    p: function(d) {
      var cr = c;
      for (var i = 0; i < d.length; ++i)
        cr = crct[cr & 255 ^ d[i]] ^ cr >>> 8;
      c = cr;
    },
    d: function() {
      return ~c;
    }
  };
};
var dopt = function(dat, opt, pre, post, st) {
  if (!st) {
    st = { l: 1 };
    if (opt.dictionary) {
      var dict = opt.dictionary.subarray(-32768);
      var newDat = new u8(dict.length + dat.length);
      newDat.set(dict);
      newDat.set(dat, dict.length);
      dat = newDat;
      st.w = dict.length;
    }
  }
  return dflt(dat, opt.level == null ? 6 : opt.level, opt.mem == null ? st.l ? Math.ceil(Math.max(8, Math.min(13, Math.log(dat.length))) * 1.5) : 20 : 12 + opt.mem, pre, post, st);
};
var mrg = function(a, b) {
  var o = {};
  for (var k in a)
    o[k] = a[k];
  for (var k in b)
    o[k] = b[k];
  return o;
};
var wbytes = function(d, b, v) {
  for (; v; ++b)
    d[b] = v, v >>>= 8;
};
var wbytes8 = function(d, b, v) {
  for (; v; ++b)
    v -= d[b] = v % 256, v /= 256;
};
function deflateSync(data, opts) {
  return dopt(data, opts || {}, 0, 0);
}
var fltn = function(d, p, t, o) {
  for (var k in d) {
    var val = d[k], n = p + k, op = o;
    if (Array.isArray(val))
      op = mrg(o, val[1]), val = val[0];
    if (ArrayBuffer.isView(val))
      t[n] = [val, op];
    else {
      t[n += "/"] = [new u8(0), op];
      fltn(val, n, t, o);
    }
  }
};
var te = typeof TextEncoder != "undefined" && /* @__PURE__ */ new TextEncoder();
var td = typeof TextDecoder != "undefined" && /* @__PURE__ */ new TextDecoder();
var tds = 0;
try {
  td.decode(et, { stream: true });
  tds = 1;
} catch (e) {
}
var dutf8 = function(d) {
  for (var r = "", i = 0; ; ) {
    var c = d[i++];
    var eb = (c > 127) + (c > 223) + (c > 239);
    if (i + eb > d.length)
      return { s: r, r: slc(d, i - 1) };
    if (!eb)
      r += String.fromCharCode(c);
    else if (eb == 3) {
      c = ((c & 15) << 18 | (d[i++] & 63) << 12 | (d[i++] & 63) << 6 | d[i++] & 63) - 65536, r += String.fromCharCode(55296 | c >> 10, 56320 | c & 1023);
    } else if (eb & 1)
      r += String.fromCharCode((c & 31) << 6 | d[i++] & 63);
    else
      r += String.fromCharCode((c & 15) << 12 | (d[i++] & 63) << 6 | d[i++] & 63);
  }
};
function strToU8(str2, latin1) {
  var i;
  if (te)
    return te.encode(str2);
  var l = str2.length;
  var ar = new u8(str2.length + (str2.length >> 1));
  var ai = 0;
  var w = function(v) {
    ar[ai++] = v;
  };
  for (var i = 0; i < l; ++i) {
    if (ai + 5 > ar.length) {
      var n = new u8(ai + 8 + (l - i << 1));
      n.set(ar);
      ar = n;
    }
    var c = str2.charCodeAt(i);
    if (c < 128 || latin1)
      w(c);
    else if (c < 2048)
      w(192 | c >> 6), w(128 | c & 63);
    else if (c > 55295 && c < 57344)
      c = 65536 + ((c & 1023) << 10) | str2.charCodeAt(++i) & 1023, w(240 | c >> 18), w(128 | c >> 12 & 63), w(128 | c >> 6 & 63), w(128 | c & 63);
    else
      w(224 | c >> 12), w(128 | c >> 6 & 63), w(128 | c & 63);
  }
  return slc(ar, 0, ai);
}
function strFromU8(dat, latin1) {
  var r;
  if (td) {
    return td.decode(dat);
  } else {
    var _a2 = dutf8(dat), s = _a2.s, r = _a2.r;
    if (r.length)
      err(8);
    return s;
  }
}
var exfl = function(ex) {
  var le = 0;
  if (ex) {
    for (var k in ex) {
      var l = ex[k].length;
      le += l + 4;
    }
  }
  if (le > 65535)
    err(9);
  return le;
};
var z64es = function(su, sc, lh) {
  return Math.max(su, sc, lh) > 4294967295 ? lh < 0 ? 20 : 28 : 0;
};
var wzh = function(d, b, f, fn, u, c, ce, co) {
  var fl2 = fn.length, col = co && co.length;
  var ex = f.extra, su = f.size;
  if (ex && ex[1])
    err(9);
  wbytes(d, b, ce >= 0 ? 33639248 : 67324752), b += 4;
  if (ce >= 0)
    d[b++] = 20, d[b++] = f.os;
  d[b] = 20, b += 2;
  d[b++] = f.flag << 1 | (c < 0 && 8), d[b++] = u && 8;
  d[b++] = f.compression, d[b++] = f.compression >> 8;
  var dt = new Date(f.mtime == null ? Date.now() : f.mtime), y = dt.getFullYear() - 1980;
  if (y < 0 || y > 119)
    err(10);
  wbytes(d, b, y << 25 | dt.getMonth() + 1 << 21 | dt.getDate() << 16 | dt.getHours() << 11 | dt.getMinutes() << 5 | dt.getSeconds() >> 1), b += 4;
  if (c >= 0) {
    var z64s = z64es(su, c, ce);
    if (z64s) {
      var z64e = new u8(z64s - 4);
      ex = mrg(ex || {}, { 1: z64e });
      wbytes8(z64e, 0, su);
      wbytes8(z64e, 8, c);
      if (ce >= 0) {
        wbytes8(z64e, 16, ce);
        ce = 4294967295;
      }
      su = c = 4294967295;
    }
    wbytes(d, b, f.crc);
    wbytes(d, b + 4, c);
    wbytes(d, b + 8, su);
  }
  wbytes(d, b + 12, fl2);
  wbytes(d, b + 14, exfl(ex)), b += 16;
  if (ce >= 0) {
    wbytes(d, b, col);
    wbytes(d, b + 6, f.attrs);
    wbytes(d, b + 10, ce), b += 14;
  }
  d.set(fn, b);
  b += fl2;
  for (var k in ex) {
    var exf = ex[k], l = exf.length;
    wbytes(d, b, +k);
    wbytes(d, b + 2, l);
    d.set(exf, b + 4), b += 4 + l;
  }
  if (col)
    d.set(co, b), b += col;
  return b;
};
var zfl = function(c, e) {
  return c > 65535 || e > 4294967295 ? 98 : 22;
};
var wzf = function(o, b, p, c, d, e) {
  if (c > 65535 || e > 4294967295) {
    wbytes(o, b, 101075792);
    o[b + 4] = 44;
    o[b + 12] = o[b + 14] = 45;
    wbytes8(o, b + 24, c);
    wbytes8(o, b + 32, c);
    wbytes8(o, b + 40, d);
    wbytes8(o, b + 48, e);
    wbytes(o, b + 56, 117853008);
    wbytes8(o, b + 64, b + p);
    o[b + 72] = 1;
    c = 65535, d = e = 4294967295, b += 76;
  }
  wbytes(o, b, 101010256);
  wbytes(o, b + 8, c);
  wbytes(o, b + 10, c);
  wbytes(o, b + 12, d);
  wbytes(o, b + 16, e);
};
function zipSync(data, opts) {
  if (!opts)
    opts = {};
  var r = /* @__PURE__ */ Object.create(null);
  var files = [];
  fltn(data, "", r, opts);
  var o = 0;
  var tot = 0;
  for (var fn in r) {
    var _a2 = r[fn], file = _a2[0], p = _a2[1];
    var compression = p.level == 0 ? 0 : 8;
    var f = strToU8(fn), s = f.length;
    var com = p.comment, m = com && strToU8(com), ms = m ? m.length : 0;
    var exl = exfl(p.extra);
    if (s > 65535)
      err(11);
    if (ms > 65535)
      err(15);
    var d = compression ? deflateSync(file, p) : file, l = d.length;
    var c = crc();
    c.p(file);
    files.push(mrg(p, {
      size: file.length,
      crc: c.d(),
      c: d,
      f,
      m,
      u: s != fn.length || m && com.length != ms,
      o,
      compression
    }));
    var linc = 30 + s + exl + z64es(file.length, l, -1) + l;
    tot += linc + 46 + s + exl + z64es(file.length, l, o) + ms;
    o += linc;
  }
  var out = new u8(tot + zfl(files.length, o)), oe = o, cdl = tot - o;
  for (var i = 0; i < files.length; ++i) {
    var f = files[i];
    out.set(f.c, wzh(out, f.o, f, f.f, f.u, f.c.length, -1));
    o = wzh(out, o, f, f.f, f.u, f.c.length, f.o, f.m);
  }
  wzf(out, o, 0, files.length, cdl, oe);
  return out;
}
async function sha256(bytes) {
  var _a2;
  if ((_a2 = globalThis.crypto) == null ? void 0 : _a2.subtle) {
    const digest = await globalThis.crypto.subtle.digest("SHA-256", bytes);
    return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
  }
  throw new Error("WebCrypto SHA-256 is unavailable");
}
function extensionOf(mime) {
  const map2 = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp", "image/svg+xml": "svg", "application/json": "json" };
  return map2[mime] ?? "bin";
}
async function packRcanvas(doc, assets) {
  const zip = {};
  const manifestAssets = [];
  for (const asset of assets) {
    if (asset.data.byteLength > MAX_ASSET_PACK_BYTES) throw new Error(`Asset "${asset.id}" exceeds 100MB limit`);
    const digest = await sha256(asset.data);
    if (digest !== asset.sha256) throw new Error(`Asset "${asset.id}" SHA-256 mismatch`);
    if (asset.mime === "image/svg+xml") sanitizeSvg(strFromU8(asset.data));
    const path2 = `assets/${digest}.${extensionOf(asset.mime)}`;
    if (zip[path2]) throw new Error("Duplicate asset path");
    zip[path2] = asset.data;
    manifestAssets.push({ id: asset.id, mime: asset.mime, sha256: digest, size: asset.data.byteLength, ref: asset.ref, path: path2 });
  }
  const manifest = { format: "rivulet-canvas-asset-pack", version: "0.1.0", document: doc, assets: manifestAssets };
  zip["manifest.json"] = strToU8(canonicalJson(manifest));
  return zipSync(zip, { level: 6 });
}
class CanvasToolError extends Error {
  constructor(code2, message, retryable = false, details) {
    super(message);
    this.code = code2;
    this.retryable = retryable;
    this.details = details;
    this.name = "CanvasToolError";
  }
  toJSON() {
    return { code: this.code, message: this.message, retryable: this.retryable, ...this.details !== void 0 ? { details: this.details } : {} };
  }
}
function checkDocumentAccess(ctx, id2) {
  const allow = ctx.allowedDocumentIds;
  if (Array.isArray(allow)) {
    if (!allow.includes(id2)) throw new CanvasToolError("PERMISSION_DENIED", `Session ${ctx.sessionId} cannot access document "${id2}"`, false, { documentId: id2 });
  } else if (typeof allow === "function") {
    if (!allow(id2, ctx.sessionId)) throw new CanvasToolError("PERMISSION_DENIED", `Session ${ctx.sessionId} cannot access document "${id2}"`, false, { documentId: id2 });
  }
}
function createToolContext(engine, sessionId = "local-session", allowedDocumentIds, host) {
  return { engine, sessionId, allowedDocumentIds, selection: /* @__PURE__ */ new Map(), selectionRevision: /* @__PURE__ */ new Map(), selectionCursor: /* @__PURE__ */ new Map(), host };
}
const DEFAULT_PORTS = [
  { id: "out", direction: "out", side: "auto", label: "Output", dataType: "any" },
  { id: "in", direction: "in", side: "auto", label: "Input", dataType: "any" }
];
const TEXT_FIELD = { key: "label", label: "Label", kind: "text" };
const COLOR_FIELD = { key: "color", label: "Color", kind: "color" };
function def(o) {
  const propsSchema = {
    type: "object",
    additionalProperties: false,
    properties: {
      label: { type: "string", maxLength: 512 },
      ...o.properties ?? {}
    }
  };
  return {
    type: o.type,
    version: o.version ?? 1,
    category: o.category,
    label: o.label,
    defaultSize: { width: o.width ?? 220, height: o.height ?? 110 },
    propsSchema,
    defaultProps: { ...o.defaultProps ?? {} },
    ports: DEFAULT_PORTS,
    editableFields: o.fields ?? [TEXT_FIELD],
    summarize: o.summarize ?? ((node, props = node.props) => typeof props.label === "string" ? props.label : typeof props.text === "string" ? props.text.slice(0, 80) : node.type),
    capabilities: {
      selectable: true,
      resizable: true,
      rotatable: o.category === "primitive" || o.category === "text",
      connectable: true,
      editable: true,
      ...o.capabilities ?? {}
    }
  };
}
const VALUE_FIELD = { key: "value", label: "Value", kind: "number" };
const CATALOG = {
  "diagram.vector": def({
    type: "diagram.vector",
    category: "primitive",
    label: "Vector diagram",
    width: 720,
    height: 420,
    properties: { scene: VECTOR_SCENE_SCHEMA },
    defaultProps: { label: "Vector diagram", scene: { width: 720, height: 420, elements: [] } },
    fields: [TEXT_FIELD, { key: "scene", label: "Vector scene (JSON)", kind: "json" }],
    capabilities: { rotatable: false }
  }),
  // ---- Primitives ----
  "primitive.rect": def({ type: "primitive.rect", category: "primitive", label: "Rectangle", properties: { description: { type: "string", maxLength: 2e3 }, fill: { type: "string" }, stroke: { type: "string" }, strokeWidth: { type: "number" }, radius: { type: "number" }, opacity: { type: "number" } }, defaultProps: { label: "Rectangle", fill: "var(--rc-surface)", stroke: "var(--rc-organic)", strokeWidth: 1.5, radius: 12 }, fields: [TEXT_FIELD, { key: "description", label: "Description", kind: "textarea" }, { key: "fill", label: "Fill", kind: "color" }, { key: "stroke", label: "Stroke", kind: "color" }] }),
  "primitive.ellipse": def({ type: "primitive.ellipse", category: "primitive", label: "Ellipse", properties: { fill: { type: "string" }, stroke: { type: "string" }, strokeWidth: { type: "number" } }, defaultProps: { label: "Ellipse", fill: "var(--rc-organic)", stroke: "var(--rc-border)", strokeWidth: 1.5 }, fields: [TEXT_FIELD, COLOR_FIELD] }),
  "primitive.text": def({ type: "primitive.text", category: "text", label: "Text", width: 220, height: 64, properties: { text: { type: "string" }, fontSize: { type: "number" }, align: { enum: ["left", "center", "right"] }, bold: { type: "boolean" } }, defaultProps: { label: "Text", text: "Text", fontSize: 14, align: "left", bold: false }, fields: [{ key: "text", label: "Content", kind: "textarea" }, { key: "fontSize", label: "Font size", kind: "number", min: 10, max: 48 }] }),
  "primitive.arrow": def({ type: "primitive.arrow", category: "primitive", label: "Arrow", width: 160, height: 40, properties: { color: { type: "string" }, strokeWidth: { type: "number" }, headSize: { type: "number" } }, defaultProps: { label: "Arrow", color: "var(--rc-muted)", strokeWidth: 2, headSize: 10 }, fields: [COLOR_FIELD] }),
  "primitive.image": def({ type: "primitive.image", category: "primitive", label: "Image", width: 240, height: 160, properties: { src: { type: "string" }, alt: { type: "string" }, fit: { enum: ["cover", "contain"] } }, defaultProps: { label: "Image", alt: "", fit: "cover" }, fields: [TEXT_FIELD, { key: "src", label: "Source", kind: "text", placeholder: "assets/<sha256>" }] }),
  "primitive.stroke": def({ type: "primitive.stroke", category: "primitive", label: "Ink stroke", width: 200, height: 120, properties: { points: { type: "array", items: { type: "array", items: { type: "number" } } }, color: { type: "string" }, size: { type: "number" }, thinning: { type: "number" }, smoothing: { type: "number" } }, defaultProps: { color: "var(--rc-text)", size: 4, thinning: 0.5, smoothing: 0.5, points: [] }, fields: [COLOR_FIELD, { key: "size", label: "Stroke size", kind: "number", min: 1, max: 30 }] }),
  "primitive.group": def({ type: "primitive.group", category: "primitive", label: "Group", width: 260, height: 180, properties: { title: { type: "string" } }, defaultProps: { label: "Group" }, fields: [TEXT_FIELD], capabilities: { rotatable: false } }),
  "primitive.frame": def({ type: "primitive.frame", category: "primitive", label: "Frame", width: 420, height: 300, properties: { title: { type: "string" }, background: { type: "string" }, clip: { type: "boolean" }, preset: { enum: ["architecture", "scientific", "finance", "organic"] } }, defaultProps: { label: "Frame", background: "var(--rc-surface)", clip: true, preset: "architecture" }, fields: [TEXT_FIELD, { key: "background", label: "Background", kind: "color" }, { key: "preset", label: "Content preset", kind: "select", options: ["architecture", "scientific", "finance", "organic"] }, { key: "clip", label: "Clip children", kind: "boolean" }], capabilities: { rotatable: false } }),
  // ---- Rich text & documents ----
  "rich.markdown": def({ type: "rich.markdown", category: "text", label: "Markdown", width: 300, height: 180, properties: { markdown: { type: "string" } }, defaultProps: { label: "Markdown", markdown: "## Notes\n\nStructured text without script execution." }, fields: [{ key: "markdown", label: "Markdown", kind: "textarea" }] }),
  "rich.latex": def({ type: "rich.latex", category: "text", label: "LaTeX", width: 280, height: 120, properties: { tex: { type: "string" }, displayMode: { type: "boolean" } }, defaultProps: { label: "Formula", tex: "L(\\eta) = 6.25(1-2\\eta)^{20}", displayMode: true }, fields: [{ key: "tex", label: "TeX expression", kind: "textarea" }] }),
  "rich.code": def({ type: "rich.code", category: "text", label: "Code", width: 320, height: 180, properties: { code: { type: "string" }, language: { type: "string" } }, defaultProps: { label: "Code", code: "// data only; no execution", language: "text" }, fields: [{ key: "code", label: "Code", kind: "textarea" }, { key: "language", label: "Language", kind: "text" }] }),
  "rich.table": def({ type: "rich.table", category: "text", label: "Table", width: 320, height: 180, properties: { columns: { type: "array", items: { type: "string" } }, rows: { type: "array", items: { type: "array" } }, unit: { type: "string" }, linked: { type: "boolean" } }, defaultProps: { label: "Table", columns: ["Parameter", "Value"], rows: [["η", 0.2], ["Loss", 2285e-7]], unit: "" }, fields: [{ key: "columns", label: "Columns (JSON)", kind: "json" }, { key: "rows", label: "Rows (JSON)", kind: "json" }, { key: "unit", label: "Unit", kind: "text" }, { key: "linked", label: "Link to scenario variables", kind: "boolean" }] }),
  "rich.document": def({ type: "rich.document", category: "text", label: "Document block", width: 380, height: 260, properties: { blocks: { type: "array", items: { type: "object" } }, title: { type: "string" } }, defaultProps: { label: "Document", blocks: [] }, fields: [{ key: "title", label: "Title", kind: "text" }, { key: "blocks", label: "Blocks (JSON)", kind: "json" }] }),
  // ---- Controls ----
  "control.slider": def({ type: "control.slider", category: "control", label: "Slider", width: 240, height: 100, properties: { min: { type: "number" }, max: { type: "number" }, step: { type: "number" }, value: { type: "number" }, unit: { type: "string" }, precision: { type: "number" } }, defaultProps: { label: "Parameter", min: 0, max: 1, step: 0.01, value: 0.2, precision: 3 }, fields: [TEXT_FIELD, { key: "value", label: "Value", kind: "number" }, { key: "min", label: "Min", kind: "number" }, { key: "max", label: "Max", kind: "number" }, { key: "step", label: "Step", kind: "number" }, { key: "unit", label: "Unit", kind: "text" }] }),
  "control.knob": def({ type: "control.knob", category: "control", label: "Knob", width: 130, height: 150, properties: { min: { type: "number" }, max: { type: "number" }, value: { type: "number" }, unit: { type: "string" } }, defaultProps: { label: "Knob", min: 0, max: 1, value: 0.5 }, fields: [TEXT_FIELD, VALUE_FIELD] }),
  "control.switch": def({ type: "control.switch", category: "control", label: "Switch", width: 180, height: 72, properties: { checked: { type: "boolean" }, onLabel: { type: "string" }, offLabel: { type: "string" } }, defaultProps: { label: "Toggle", checked: false, onLabel: "On", offLabel: "Off" }, fields: [TEXT_FIELD, { key: "checked", label: "Checked", kind: "boolean" }] }),
  "control.select": def({ type: "control.select", category: "control", label: "Select", width: 200, height: 80, properties: { options: { type: "array", items: { type: "string" } }, value: { type: "string" } }, defaultProps: { label: "Select", options: ["A", "B"], value: "A" }, fields: [TEXT_FIELD, { key: "value", label: "Value", kind: "select", options: ["A", "B", "C"] }] }),
  "control.joystick2d": def({ type: "control.joystick2d", category: "control", label: "2D Joystick", width: 180, height: 180, properties: { value: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 }, radius: { type: "number" } }, defaultProps: { label: "Initial conditions", value: [0.6, 0], radius: 54 }, fields: [TEXT_FIELD, { key: "value", label: "Vector [x, y]", kind: "json" }] }),
  "control.point": def({ type: "control.point", category: "control", label: "Draggable point", width: 48, height: 48, properties: { value: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 }, color: { type: "string" } }, defaultProps: { label: "Point", value: [0, 0], color: "var(--rc-annotation)" }, fields: [COLOR_FIELD] }),
  // ---- Charts (Vega-Lite compiled) ----
  "display.line": def({ type: "display.line", category: "chart", label: "Line chart", width: 380, height: 240, properties: { categoryLabels: { type: "array", items: { type: "string" } }, x: { type: "string" }, y: { type: "string" }, unit: { type: "string" }, data: { type: "array", items: { type: "object" } }, color: { type: "string" }, xDomain: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 }, yDomain: { type: "array", items: { type: "number" }, minItems: 2, maxItems: 2 }, seriesField: { type: "string" } }, defaultProps: { label: "Line chart", x: "x", y: "y", unit: "", color: "var(--rc-organic)", data: [] }, fields: [TEXT_FIELD, { key: "unit", label: "Unit", kind: "text" }], capabilities: { lazy: true } }),
  "display.scatter": def({ type: "display.scatter", category: "chart", label: "Scatter plot", width: 340, height: 240, properties: { x: { type: "string" }, y: { type: "string" }, data: { type: "array", items: { type: "object" } }, color: { type: "string" }, size: { type: "number" } }, defaultProps: { label: "Scatter", x: "x", y: "y", color: "var(--rc-agent)", size: 48, data: [] }, fields: [TEXT_FIELD, COLOR_FIELD], capabilities: { lazy: true } }),
  "display.bar": def({ type: "display.bar", category: "chart", label: "Bar chart", width: 340, height: 220, properties: { categoryLabels: { type: "array", items: { type: "string" } }, x: { type: "string" }, y: { type: "string" }, data: { type: "array", items: { type: "object" } }, color: { type: "string" } }, defaultProps: { label: "Bar chart", x: "category", y: "value", color: "var(--rc-organic)", data: [] }, fields: [TEXT_FIELD, COLOR_FIELD], capabilities: { lazy: true } }),
  "display.heatmap": def({ type: "display.heatmap", category: "chart", label: "Heatmap", width: 320, height: 220, properties: { rows: { type: "number" }, cols: { type: "number" }, values: { type: "array", items: { type: "number" } }, title: { type: "string" } }, defaultProps: { label: "Activation heatmap", rows: 4, cols: 8, values: [] }, fields: [TEXT_FIELD, { key: "rows", label: "Rows", kind: "number" }, { key: "cols", label: "Cols", kind: "number" }] }),
  "display.metric": def({ type: "display.metric", category: "chart", label: "Metric", width: 240, height: 100, properties: { value: { type: ["number", "string", "boolean"] }, unit: { type: "string" }, precision: { type: "number" }, delta: { type: "string" }, sourceNote: { type: "string" } }, defaultProps: { label: "Metric", value: 0, precision: 6 }, fields: [TEXT_FIELD, { key: "precision", label: "Precision", kind: "number", min: 0, max: 10 }, { key: "unit", label: "Unit", kind: "text" }] }),
  // ---- Math ----
  "math.function2d": def({ type: "math.function2d", category: "math", label: "2D Function", width: 380, height: 260, properties: { expression: { type: "string" }, variable: { type: "string" }, xMin: { type: "number" }, xMax: { type: "number" }, unit: { type: "string" }, overlay: { type: "string" } }, defaultProps: { label: "f(x)", expression: "x^2", variable: "x", xMin: -3, xMax: 3 }, fields: [TEXT_FIELD, { key: "expression", label: "Expression (safe AST)", kind: "text" }, { key: "xMin", label: "x min", kind: "number" }, { key: "xMax", label: "x max", kind: "number" }, { key: "overlay", label: "Overlay variable (e.g. trajectory)", kind: "text" }], capabilities: { lazy: true } }),
  "math.vector": def({ type: "math.vector", category: "math", label: "Vector", width: 200, height: 120, properties: { components: { type: "array", items: { type: "number" } } }, defaultProps: { label: "Vector", components: [0.6, 0.8] }, fields: [TEXT_FIELD, { key: "components", label: "Components (JSON)", kind: "json" }] }),
  "math.matrix": def({ type: "math.matrix", category: "math", label: "Matrix", width: 240, height: 160, properties: { rows: { type: "number" }, cols: { type: "number" }, values: { type: "array", items: { type: "number" } } }, defaultProps: { label: "Matrix", rows: 2, cols: 2, values: [1, 0, 0, 1] }, fields: [TEXT_FIELD, { key: "values", label: "Values (JSON)", kind: "json" }] }),
  "math.gradient": def({ type: "math.gradient", category: "math", label: "Gradient descent f(x)=x²", width: 460, height: 300, properties: { etaVar: { type: "string" }, x0Var: { type: "string" }, steps: { type: "number" }, stepVar: { type: "string" } }, defaultProps: { label: "Gradient descent trajectory", etaVar: "eta", x0Var: "x0", steps: 20, stepVar: "stepIndex" }, fields: [TEXT_FIELD, { key: "steps", label: "Steps", kind: "number", min: 1, max: 60 }], capabilities: { lazy: true } }),
  // ---- Simulation ----
  "sim.pendulum": def({ type: "sim.pendulum", category: "simulation", label: "Pendulum", width: 340, height: 280, properties: { lengthVar: { type: "string" }, thetaVar: { type: "string" }, bobXVar: { type: "string" }, bobYVar: { type: "string" }, timeVar: { type: "string" } }, defaultProps: { label: "Simple pendulum", lengthVar: "pendulumLength", thetaVar: "theta", bobXVar: "bobX", bobYVar: "bobY", timeVar: "simTime" }, fields: [TEXT_FIELD] }),
  "sim.particles": def({ type: "sim.particles", category: "simulation", label: "Particle demo", width: 340, height: 220, properties: { count: { type: "number" }, seed: { type: "number" }, timeVar: { type: "string" } }, defaultProps: { label: "Deterministic particles", count: 48, seed: 42, timeVar: "simTime" }, fields: [TEXT_FIELD, { key: "count", label: "Particles", kind: "number", min: 1, max: 300 }, { key: "seed", label: "Seed", kind: "number" }] }),
  "sim.timeline": def({ type: "sim.timeline", category: "simulation", label: "Timeline / playback", width: 360, height: 90, properties: { timeVar: { type: "string" }, duration: { type: "number" }, dt: { type: "number" } }, defaultProps: { label: "Timeline", timeVar: "simTime", duration: 12, dt: 0.0166667 }, fields: [TEXT_FIELD, { key: "duration", label: "Duration (s)", kind: "number" }] }),
  // ---- Neural network diagrams ----
  "nn.layer": def({ type: "nn.layer", category: "nn", label: "Layer / head graph", width: 200, height: 110, properties: { units: { type: "number" }, layerIndex: { type: "number" }, note: { type: "string" }, illustrative: { type: "boolean" } }, defaultProps: { label: "Layer", units: 16, layerIndex: 0, illustrative: true }, fields: [TEXT_FIELD, { key: "units", label: "Units", kind: "number" }, { key: "note", label: "Source note", kind: "text" }] }),
  "nn.attention": def({ type: "nn.attention", category: "nn", label: "Attention head", width: 200, height: 110, properties: { heads: { type: "number" }, note: { type: "string" }, illustrative: { type: "boolean" } }, defaultProps: { label: "Attention head", heads: 8, illustrative: true }, fields: [TEXT_FIELD, { key: "heads", label: "Heads", kind: "number" }] }),
  "nn.activation": def({ type: "nn.activation", category: "nn", label: "Activation heatmap", width: 260, height: 160, properties: { rows: { type: "number" }, cols: { type: "number" }, values: { type: "array", items: { type: "number" } }, illustrative: { type: "boolean" } }, defaultProps: { label: "Activation map", rows: 4, cols: 8, values: [], illustrative: true }, fields: [TEXT_FIELD] }),
  // ---- Workflow / typed data ports ----
  "workflow.node": def({ type: "workflow.node", category: "workflow", label: "Local pure computation", width: 220, height: 96, properties: { op: { type: "string" }, expression: { type: "string" }, inputs: { type: "array", items: { type: "string" } }, note: { type: "string" } }, defaultProps: { label: "Compute", op: "math.expression", expression: "a + b", inputs: ["a", "b"] }, fields: [TEXT_FIELD, { key: "expression", label: "Expression", kind: "text" }] }),
  // ---- 3D ----
  "3d.points": def({ type: "3d.points", category: "3d", label: "Point cloud", width: 360, height: 260, properties: { count: { type: "number" }, seed: { type: "number" } }, defaultProps: { label: "Point cloud", count: 240, seed: 7 }, fields: [TEXT_FIELD, { key: "count", label: "Points", kind: "number" }], capabilities: { lazy: true, needsWebGL: true } }),
  "3d.axes": def({ type: "3d.axes", category: "3d", label: "3D axes", width: 320, height: 240, properties: { extent: { type: "number" } }, defaultProps: { label: "Axes", extent: 2 }, fields: [TEXT_FIELD, { key: "extent", label: "Extent", kind: "number" }], capabilities: { lazy: true, needsWebGL: true } }),
  "3d.surface": def({ type: "3d.surface", category: "3d", label: "Parametric surface", width: 460, height: 320, properties: { freqVar: { type: "string" }, ampVar: { type: "string" }, resolution: { type: "number" } }, defaultProps: { label: "Parametric surface", freqVar: "freq", ampVar: "amplitude", resolution: 40 }, fields: [TEXT_FIELD, { key: "resolution", label: "Resolution", kind: "number", min: 10, max: 80 }], capabilities: { lazy: true, needsWebGL: true } })
};
const ALIASES = {
  rect: "primitive.rect",
  ellipse: "primitive.ellipse",
  text: "primitive.text",
  arrow: "primitive.arrow",
  image: "primitive.image",
  stroke: "primitive.stroke",
  group: "primitive.group",
  frame: "primitive.frame",
  markdown: "rich.markdown",
  latex: "rich.latex",
  code: "rich.code",
  table: "rich.table",
  document: "rich.document",
  slider: "control.slider",
  knob: "control.knob",
  switch: "control.switch",
  select: "control.select",
  joystick2d: "control.joystick2d",
  point: "control.point",
  line: "display.line",
  scatter: "display.scatter",
  bar: "display.bar",
  heatmap: "display.heatmap",
  metric: "display.metric",
  function2d: "math.function2d",
  vector: "math.vector",
  matrix: "math.matrix",
  gradient_descent: "math.gradient",
  pendulum: "sim.pendulum",
  particle: "sim.particles",
  timeline: "sim.timeline",
  nn_layer: "nn.layer",
  nn_head: "nn.attention",
  activation_heatmap: "nn.activation",
  workflow: "workflow.node",
  point_cloud: "3d.points",
  axes3d: "3d.axes",
  surface3d: "3d.surface"
};
function resolveComponentType(type2) {
  return ALIASES[type2] ?? type2;
}
function getComponent(type2) {
  return CATALOG[resolveComponentType(type2)];
}
function getPorts(type2) {
  var _a2;
  return (_a2 = getComponent(type2)) == null ? void 0 : _a2.ports;
}
new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
function summarizeNode(node, resolved) {
  const definition = getComponent(node.type);
  const props = node.props;
  if (definition) return definition.summarize(node, props);
  return `[Unknown component: ${node.type} v${node.componentVersion}]`;
}
class IntentError extends Error {
  constructor(message, diagnostics, code2 = ((_a2) => (_a2 = diagnostics[0]) == null ? void 0 : _a2.code)() ?? "INTENT_ERROR") {
    super(message);
    this.diagnostics = diagnostics;
    this.code = code2;
    this.name = "IntentError";
  }
}
const DEFAULT_MAX_BYTES = 512 * 1024;
const DEFAULT_MAX_DEPTH = 32;
const DEFAULT_MAX_ALIASES = 20;
const SAFE_YAML_TAGS = /* @__PURE__ */ new Set([
  "!",
  "tag:yaml.org,2002:str",
  "tag:yaml.org,2002:int",
  "tag:yaml.org,2002:float",
  "tag:yaml.org,2002:bool",
  "tag:yaml.org,2002:null",
  "tag:yaml.org,2002:seq",
  "tag:yaml.org,2002:map"
]);
function fail$1(code2, message, hint, path2 = "/") {
  const diagnostics = [{ code: code2, severity: "error", path: path2, message, ...hint ? { hint } : {} }];
  throw new IntentError(message, diagnostics, code2);
}
function checkPlainJson(value, depth, maxDepth) {
  if (depth > maxDepth) fail$1("INTENT_DEPTH", `Input nesting depth exceeds ${maxDepth}`, "Flatten the DSL structure.");
  if (value === null || typeof value === "string" || typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) fail$1("INTENT_NON_FINITE", "Non-finite numbers are not allowed");
    return;
  }
  if (Array.isArray(value)) {
    for (const item of value) checkPlainJson(item, depth + 1, maxDepth);
    return;
  }
  if (typeof value === "object") {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) fail$1("INTENT_UNSAFE_VALUE", "Only plain JSON objects are allowed");
    for (const [key, item] of Object.entries(value)) {
      if (DANGEROUS_KEYS.has(key)) fail$1("INTENT_UNSAFE_KEY", `Key "${key}" is forbidden`, void 0, `/${key}`);
      checkPlainJson(item, depth + 1, maxDepth);
    }
    return;
  }
  fail$1("INTENT_UNSAFE_VALUE", `Unsupported value type "${typeof value}"`);
}
function parseIntentInput(input, limits = {}) {
  const maxBytes = limits.maxBytes ?? DEFAULT_MAX_BYTES;
  const maxDepth = limits.maxYamlDepth ?? DEFAULT_MAX_DEPTH;
  const maxAliases = limits.maxYamlAliases ?? DEFAULT_MAX_ALIASES;
  if (typeof input === "string") {
    const bytes2 = new TextEncoder().encode(input).byteLength;
    if (bytes2 === 0) fail$1("INTENT_EMPTY", "Intent input is empty", "Provide a YAML or JSON intent document.");
    if (bytes2 > maxBytes) fail$1("INTENT_TOO_LARGE", `Intent input exceeds ${maxBytes} bytes (${bytes2} bytes)`);
    const trimmed = input.trim();
    if (trimmed.startsWith("{") || trimmed.startsWith("[")) {
      let parsed;
      try {
        parsed = JSON.parse(trimmed);
      } catch (e) {
        fail$1("INTENT_INVALID_JSON", `Invalid JSON: ${e.message}`);
      }
      checkPlainJson(parsed, 1, maxDepth);
      return { value: parsed, bytes: bytes2 };
    }
    let doc;
    try {
      doc = distExports.parseDocument(input, { version: "1.2", strict: true, uniqueKeys: true });
    } catch (e) {
      fail$1("INTENT_INVALID_YAML", `Invalid YAML: ${e.message}`);
    }
    if (doc.errors.length) fail$1("INTENT_INVALID_YAML", doc.errors.map((e) => e.message).join("; "));
    let customTag = null;
    distExports.visit(doc, {
      Node(_key, node) {
        if (distExports.isNode(node) && node.tag && !SAFE_YAML_TAGS.has(node.tag)) {
          customTag = node.tag;
          return distExports.visit.BREAK;
        }
        return void 0;
      }
    });
    if (customTag) fail$1("INTENT_UNSAFE_TAG", `Custom or unsafe YAML tags are forbidden: ${customTag}`);
    let astDepth = 0;
    const measure = (n, depth) => {
      astDepth = Math.max(astDepth, depth);
      if (astDepth > maxDepth) return;
      if (distExports.isMap(n)) for (const item of n.items) measure(item.value, depth + 1);
      else if (distExports.isSeq(n)) for (const item of n.items) measure(item, depth + 1);
    };
    measure(doc.contents, 1);
    if (astDepth > maxDepth) fail$1("INTENT_DEPTH", `YAML structure depth exceeds ${maxDepth}`);
    let value;
    try {
      value = doc.toJS({ maxAliasCount: maxAliases, mapAsMap: false });
    } catch (e) {
      fail$1("INTENT_YAML_ALIAS_LIMIT", `YAML alias/materialization limit exceeded: ${e.message}`, "Avoid anchors/aliases or reduce repetition.");
    }
    let expanded;
    try {
      expanded = JSON.stringify(value);
    } catch (e) {
      fail$1("INTENT_INVALID_YAML", `Invalid YAML reference graph: ${e.message}`);
    }
    if (new TextEncoder().encode(expanded).byteLength > maxBytes) fail$1("INTENT_TOO_LARGE", `Expanded intent input exceeds ${maxBytes} bytes`);
    value = JSON.parse(expanded);
    checkPlainJson(value, 1, maxDepth);
    return { value, bytes: bytes2 };
  }
  if (input === null || typeof input !== "object") fail$1("INTENT_INVALID_ROOT", "Intent input must be an object, YAML text or JSON text");
  let json;
  try {
    json = JSON.stringify(input);
  } catch (e) {
    fail$1("INTENT_INVALID_ROOT", `Intent object is not serializable: ${e.message}`);
  }
  const bytes = new TextEncoder().encode(json).byteLength;
  if (bytes > maxBytes) fail$1("INTENT_TOO_LARGE", `Intent input exceeds ${maxBytes} bytes (${bytes} bytes)`);
  const cloned = JSON.parse(json);
  checkPlainJson(cloned, 1, maxDepth);
  return { value: cloned, bytes };
}
const text = (maxLength) => ({ type: "string", minLength: 1, maxLength, pattern: "\\S" });
const labelText = (max) => ({ ...text(max), pattern: "^(?=.*\\S)[^\\r\\n]+$" });
const object$1 = (properties2, required2 = Object.keys(properties2)) => ({ type: "object", properties: properties2, required: required2, additionalProperties: false });
const list$1 = (items2, minItems, maxItems) => ({ type: "array", minItems, maxItems, items: items2 });
const note = object$1({ label: labelText(20), text: labelText(120) });
const common = { intro: text(1e3), formula: { ...text(600), description: "Optional LaTeX without delimiters." } };
const pair = list$1(labelText(12), 2, 2);
const DRAWING_SCHEMA = {
  oneOf: [
    object$1({
      ...common,
      kind: { const: "mapping" },
      left: labelText(24),
      right: labelText(24),
      arrow: labelText(12),
      sourcePoint: labelText(12),
      targetPoint: labelText(12),
      sourceVectors: pair,
      targetVectors: pair,
      curvature: labelText(12),
      notes: list$1(note, 1, 6)
    }, ["kind", "intro", "left", "right", "arrow", "sourcePoint", "targetPoint", "sourceVectors", "targetVectors", "notes"]),
    object$1({
      ...common,
      kind: { const: "weighted_flow" },
      input: labelText(24),
      output: labelText(24),
      roles: list$1(note, 1, 4),
      steps: list$1(note, 1, 5),
      labels: { ...list$1(labelText(16), 2, 8), uniqueItems: true },
      scores: list$1({ type: "number", minimum: -12, maximum: 12 }, 2, 8),
      dimension: { type: "integer", minimum: 1, maximum: 1024, description: "Optional divisor sqrt(dimension) before softmax." },
      weightLabel: labelText(24),
      notice: text(200)
    }, ["kind", "intro", "input", "output", "roles", "steps", "labels", "scores", "weightLabel", "notice"])
  ]
};
const validate = new Ajv2020({ strict: false, allErrors: true }).compile(DRAWING_SCHEMA);
function invalid$1(path2, message) {
  throw new IntentError(message, [{ code: "INVALID_DRAWING", severity: "error", path: path2, message }], "INVALID_DRAWING");
}
const ink = "#243344";
const muted = "#526274";
const colors = ["#286BA7", "#078B83", "#DB7627", "#8862A7"];
const border = "#E6DDCB";
const paper = "#F7F4EC";
const units = (s) => [...s].reduce((n, c) => n + (c.charCodeAt(0) <= 127 ? 0.65 : 1), 0);
function wrap(value, width, size) {
  const lines = [];
  for (const paragraph of value.split("\n")) {
    let line = "";
    for (const c of paragraph) {
      if (line && units(line + c) * size > width && !/[，。；、！？,.]/.test(c)) {
        lines.push(line);
        line = "";
      }
      line += c;
    }
    lines.push(line);
  }
  return lines;
}
function scene(width) {
  const elements = [];
  function rect(x, y, w, h, fill, radius = 20, stroke = border) {
    elements.push({ type: "rect", x, y, width: w, height: h, radius, fill, stroke, strokeWidth: 1.2 });
  }
  function label(x, y, value, size, fill = ink, anchor = "start") {
    elements.push({ type: "text", x, y, text: value, fontSize: size, fill, anchor });
  }
  function line(x1, y1, x2, y2, stroke, strokeWidth = 2, arrow = false, weightIndex) {
    elements.push({ type: "line", x1, y1, x2, y2, stroke, strokeWidth, arrow, ...weightIndex === void 0 ? {} : { weightIndex } });
  }
  function cards(items2, top, columns) {
    const gap = 16;
    const w = (width - 80 - gap * (columns - 1)) / columns;
    for (let i = 0; i < items2.length; i += columns) {
      const row = items2.slice(i, i + columns).map((item) => ({
        title: wrap(item.label, w - 34, 21),
        body: wrap(item.text, w - 34, 16)
      }));
      const h = Math.max(...row.map((c) => 66 + c.title.length * 26 + c.body.length * 22));
      row.forEach((c, j) => {
        const x = 40 + j * (w + gap);
        rect(x, top + 5, w, h, "#EAE5D9");
        rect(x, top, w, h, "#FFFFFF");
        rect(x + 18, top + 17, 34, 4, colors[(i + j) % colors.length], 2, "none");
        c.title.forEach((s, k) => label(x + 17, top + 48 + k * 26, s, 21));
        c.body.forEach((s, k) => label(x + 17, top + 52 + c.title.length * 26 + k * 22, s, 16, muted));
      });
      top += h + gap;
    }
    return top;
  }
  function finish(height) {
    rect(0, 0, width, height, paper, 28);
    elements.unshift(elements.pop());
    return { width, height, elements };
  }
  return { elements, rect, label, line, cards, finish };
}
function mapping(d) {
  const { elements, rect, label, line, cards, finish } = scene(1160);
  function tag(x, y, value, color2, limit = 100) {
    const size = Math.min(20, (limit - 16) / units(value));
    const w = units(value) * size + 16;
    rect(x, y - 22, w, 31, "#FFFFFF", 10);
    label(x + w / 2, y, value, size, color2, "middle");
  }
  for (const [x, title2] of [[40, d.left], [730, d.right]]) {
    rect(x, 35, 390, 380, "#EAE5D9", 24);
    rect(x, 29, 390, 380, "#FFFFFF", 24);
    wrap(title2, 346, 23).forEach((s, i) => label(x + 22, 67 + 28 * i, s, 23));
  }
  elements.push({ type: "ellipse", cx: 924, cy: 253, rx: 174, ry: 119, fill: "#ECF7F4", stroke: "none" });
  const project = (u, v, curved) => curved ? [920 + 128 * u - 45 * v, 239 + 30 * u + 64 * v + 30 * u * u + 18 * u * v] : [234 + 115 * u - 34 * v, 251 + 28 * u + 78 * v];
  for (const curved of [false, true]) {
    const points = [-1, 0, 1].flatMap((v) => [-1, 0, 1].map((u) => {
      const [x2, y2] = project(u, v, curved);
      return [x2, y2 - (curved && u === 0 ? 60 : 0)];
    }));
    const stroke = curved ? "#13847B" : "#4B719C";
    elements.push({ type: "mesh", rows: 6, cols: 6, points, fill: curved ? "#CDEAE2" : "#E8F0F7", stroke, strokeWidth: 1.5 });
    const [x, y] = project(0, 0, curved);
    const vectors = curved ? d.targetVectors : d.sourceVectors;
    const ends = curved ? [[x + 78, y + 18], [x + 37, y - 53]] : [[x + 78, y + 18], [x - 24, y + 55]];
    ends.forEach(([a, b], i) => {
      line(x, y, a, b, colors[i], 4, true);
      tag(a + (i === 0 ? 5 : -9), b + (i === 0 || !curved ? 33 : -12), vectors[i], colors[i]);
    });
    if (curved && d.curvature) {
      line(x + 78, y + 18, x + 115, y - 35, "#997DB2", 1.5);
      line(x + 37, y - 53, x + 115, y - 35, "#997DB2", 1.5);
      line(x + 115, y - 35, x + 119, y - 10, colors[2], 4, true);
      tag(x + 123, y - 4, d.curvature, "#BD5C14", 72);
    }
    elements.push(
      { type: "ellipse", cx: x, cy: y, rx: 10, ry: 10, stroke: ink, strokeWidth: 3, fill: "#FFFFFF" },
      { type: "ellipse", cx: x, cy: y, rx: 4, ry: 4, fill: ink }
    );
    const point2 = curved ? d.targetPoint : d.sourcePoint;
    tag(x - Math.min(115, units(point2) * 20 + 30), y - 15, point2, ink);
  }
  elements.push({ type: "path", d: "M 462 251 Q 605 162 696 239", stroke: ink, strokeWidth: 4, arrow: true });
  const badgeWidth = Math.min(220, Math.max(70, units(d.arrow) * 37 + 30));
  rect(580 - badgeWidth / 2, 101, badgeWidth, 70, ink, 35, "none");
  label(580, 148, d.arrow, Math.min(39, (badgeWidth - 24) / units(d.arrow)), "#FFFFFF", "middle");
  return finish(cards(d.notes, 435, d.notes.length <= 4 ? d.notes.length : 3) + 18);
}
function weightedFlow(d) {
  const { rect, label, line, cards, finish } = scene(1160);
  const center = (y2, s) => label(580, y2, s, Math.min(25, 730 / units(s)), ink, "middle");
  center(48, d.input);
  line(580, 59, 580, 86, muted, 2, true);
  let y = cards(d.roles, 96, d.roles.length);
  line(580, y, 580, y + 26, muted, 2, true);
  y = cards(d.steps, y + 38, d.steps.length);
  center(y + 33, d.weightLabel);
  const top = y + 72;
  const bottom = top + 42 * (d.labels.length - 1);
  const middle = (top + bottom) / 2;
  rect(780, middle - 36, 330, 72, "#FFFFFF");
  label(945, middle + 7, d.output, Math.min(23, 291 / units(d.output)), ink, "middle");
  d.labels.forEach((s, i) => {
    const row = top + i * 42;
    label(55, row + 6, s, Math.min(20, 265 / units(s)), ink);
    line(335, row, 762, middle + (i - (d.labels.length - 1) / 2) * 8, colors[i % colors.length], 2, true, i);
  });
  return finish(bottom + 49);
}
function expandDrawing(raw) {
  var _a2;
  if (!validate(raw)) {
    const kind = raw == null ? void 0 : raw.kind;
    const branch = kind === "weighted_flow" ? "#/oneOf/1/" : "#/oneOf/0/";
    const error = ((_a2 = validate.errors) == null ? void 0 : _a2.find((e) => e.schemaPath.startsWith(branch))) ?? validate.errors[0];
    invalid$1("/drawing" + error.instancePath, error.message ?? "Invalid drawing");
  }
  const views2 = [{ id: "intro", type: "text_block", text: raw.intro }];
  if (raw.formula) views2.push({ id: "formula", type: "math_block", text: raw.formula });
  const layout2 = { direction: "dashboard", columns: 1, nodeGap: 24 };
  if (raw.kind === "mapping") {
    views2.push({ id: "diagram", type: "vector_diagram", label: raw.left + " → " + raw.right, scene: mapping(raw) });
    return { views: views2, layout: layout2 };
  }
  if (raw.scores.length !== raw.labels.length) invalid$1("/drawing/scores", "Supply one score per label");
  const controls2 = raw.labels.map((label, i) => ({
    id: "score" + i,
    type: "slider",
    label,
    min: -12,
    max: 12,
    step: 0.1,
    default: raw.scores[i]
  }));
  if (raw.dimension) controls2.push({ id: "dimension", type: "slider", label: "dₖ", min: 1, max: 1024, step: 1, default: raw.dimension });
  const compute2 = [];
  const ids = raw.labels.map((_, i) => "score" + i);
  compute2.push({ id: "peak", type: "expression", expression: "max(" + ids.join(",") + ")" });
  const terms = ids.map((id2, i) => {
    const term = "exp" + i;
    compute2.push({ id: term, type: "expression", expression: "exp((" + id2 + "-peak)" + (raw.dimension ? "/sqrt(dimension)" : "") + ")" });
    return term;
  });
  compute2.push({ id: "total", type: "expression", expression: terms.join("+") });
  views2.push(
    { id: "diagram", type: "vector_diagram", label: raw.weightLabel, scene: weightedFlow(raw), weightsFrom: "weights" },
    { id: "notice", type: "text_block", text: raw.notice },
    { id: "weights", type: "category_chart", style: "bar", label: raw.weightLabel, labels: raw.labels, values: terms.map((t) => t + "/total") }
  );
  return { views: views2, layout: layout2, controls: controls2, compute: compute2 };
}
const CONTENT_FIELDS = /* @__PURE__ */ new Set(["layout", "groups", "nodes", "edges", "controls", "compute", "views"]);
const record = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
function invalid(path2, message) {
  throw new IntentError(message, [{ code: "INTENT_AMBIGUOUS_CONTENT", severity: "error", path: path2, message }]);
}
function normalizeIntent(value) {
  if (!record(value)) return value;
  const result = { ...value };
  if (result.drawing !== void 0) {
    if (result.content !== void 0 || [...CONTENT_FIELDS].some((key) => key !== "layout" && result[key] !== void 0)) {
      invalid("/drawing", "Use drawing alone or supply explicit nodes and views");
    }
    const expanded = expandDrawing(result.drawing);
    if (record(result.layout) && result.layout.nodeGap !== void 0) {
      expanded.layout = { ...expanded.layout, nodeGap: result.layout.nodeGap };
    }
    delete result.drawing;
    return { theme: "paper", ...result, ...expanded };
  }
  if (result.content !== void 0) {
    if (!record(result.content)) invalid("/content", "content must be an object");
    for (const [key, entry] of Object.entries(result.content)) {
      if (!CONTENT_FIELDS.has(key)) invalid("/content/" + key, 'Unsupported content field "' + key + '"');
      if (result[key] !== void 0) invalid("/content/" + key, 'Field "' + key + '" appears both at root and in content');
      result[key] = entry;
    }
    delete result.content;
  }
  if (Array.isArray(result.views)) {
    result.views = result.views.map((view) => {
      if (record(view) && view.type === "math_block" && view.text === void 0 && typeof view.expression === "string") {
        const { expression, ...rest2 } = view;
        return { ...rest2, text: expression };
      }
      if (!record(view) || view.type !== "line_chart" || !Array.isArray(view.data) || !Array.isArray(view.y)) return view;
      if (view.data.length !== view.y.length || !view.data.every((x) => typeof x === "string") || !view.y.every((x) => typeof x === "string")) return view;
      const { data, y, ...rest } = view;
      return { ...rest, type: "category_chart", labels: data, values: y };
    });
    if (result.views.some((v) => record(v) && (v.type === "text_block" || v.type === "math_block"))) {
      const layout2 = record(result.layout) ? result.layout : {};
      result.layout = { direction: "dashboard", columns: 1, ...layout2 };
      if (layout2.direction === "TB" && layout2.columns === 1 && !result.nodes && !result.edges && !result.groups) {
        result.layout = { ...layout2, direction: "dashboard" };
      }
    }
  }
  return result;
}
const str$1 = { type: "string" };
const num$1 = { type: "number" };
const id = { type: "string", description: "Unique identifier; use letters, digits and underscores." };
const object = (properties2, required2 = []) => ({
  type: "object",
  additionalProperties: false,
  properties: properties2,
  ...required2.length ? { required: required2 } : {}
});
const list = (items2, maxItems) => ({ type: "array", items: items2, maxItems });
const direction = { type: "string", enum: ["LR", "TB", "dashboard"] };
const domain = { type: "array", items: num$1, minItems: 2, maxItems: 2 };
const layout = object({ direction, columns: num$1, nodeGap: num$1, groupGap: num$1 });
const groups = list(object({ id, label: str$1, description: str$1, parent: id }, ["id"]), 100);
const nodes = list(object({
  id,
  label: str$1,
  description: str$1,
  group: id,
  kind: { type: "string", enum: ["card", "text"] },
  width: num$1,
  height: num$1,
  locked: { type: "boolean" },
  x: num$1,
  y: num$1
}, ["id", "label"]), 500);
const edges = list(object({ id, from: id, to: id, label: str$1, kind: { type: "string", enum: ["data", "control"] } }, ["from", "to"]), 1e3);
const scalar = { type: ["number", "boolean", "string", "array"], items: num$1 };
const controls = list(object({
  id,
  type: { type: "string", enum: ["slider", "knob", "switch", "select", "joystick2d"] },
  label: str$1,
  group: id,
  unit: str$1,
  precision: num$1,
  min: num$1,
  max: num$1,
  step: num$1,
  default: scalar,
  value: scalar,
  options: list(str$1, 200)
}, ["id", "type"]), 200);
const expressionOrNumber = { type: ["string", "number"] };
const compute = list(object({
  id,
  type: { type: "string", enum: ["expression", "recurrence", "series", "sample"] },
  label: str$1,
  group: id,
  expression: str$1,
  bind: { type: "object", additionalProperties: expressionOrNumber },
  initial: expressionOrNumber,
  update: str$1,
  iterations: expressionOrNumber,
  source: id,
  variable: str$1,
  domain,
  samples: num$1
}, ["id", "type"]), 200);
const views = list(object({
  id,
  type: { type: "string", enum: ["metric", "function_plot", "line_chart", "category_chart", "vector_diagram", "text_block", "math_block"] },
  label: str$1,
  group: id,
  value: str$1,
  unit: str$1,
  precision: num$1,
  expression: str$1,
  domain,
  variable: str$1,
  overlay: id,
  data: { type: ["string", "array"], items: str$1 },
  x: str$1,
  y: { type: ["string", "array"], items: str$1 },
  labels: list(str$1, 200),
  values: list(str$1, 200),
  scene: VECTOR_SCENE_SCHEMA,
  weightsFrom: id,
  style: { enum: ["bar", "line"] },
  text: str$1
}, ["id", "type"]), 200);
const contentFields = { layout, groups, nodes, edges, controls, compute, views };
const INTENT_DOCUMENT_V1_SCHEMA = object({
  drawing: DRAWING_SCHEMA,
  version: { type: "integer", enum: [1] },
  title: { type: "string", minLength: 1, maxLength: 512 },
  description: str$1,
  theme: { type: "string", enum: ["mist", "paper", "midnight", "blueprint"] },
  ...contentFields,
  content: { ...object(contentFields), description: "Optional compatibility wrapper; prefer fields directly on the intent." }
}, ["version", "title"]);
const THEMES = /* @__PURE__ */ new Set(["mist", "paper", "midnight", "blueprint"]);
const DIRECTIONS = /* @__PURE__ */ new Set(["LR", "TB", "dashboard"]);
const ROOT_KEYS = /* @__PURE__ */ new Set(["version", "title", "description", "theme", "layout", "groups", "nodes", "edges", "controls", "compute", "views"]);
const GROUP_KEYS = /* @__PURE__ */ new Set(["id", "label", "description", "parent"]);
const NODE_KEYS = /* @__PURE__ */ new Set(["id", "label", "description", "group", "kind", "width", "height", "locked", "x", "y"]);
const EDGE_KEYS = /* @__PURE__ */ new Set(["id", "from", "to", "label", "kind"]);
const LAYOUT_KEYS = /* @__PURE__ */ new Set(["direction", "columns", "nodeGap", "groupGap"]);
function isRecord(v) {
  if (!v || typeof v !== "object" || Array.isArray(v)) return false;
  const proto = Object.getPrototypeOf(v);
  return proto === Object.prototype || proto === null;
}
function isId(v) {
  return typeof v === "string" && ID_PATTERN.test(v);
}
function isFiniteNumber(v) {
  return typeof v === "number" && Number.isFinite(v);
}
class Collector {
  constructor() {
    __publicField(this, "errors", []);
  }
  err(code2, path2, message, hint) {
    this.errors.push({ code: code2, severity: "error", path: path2, message, ...hint ? { hint } : {} });
  }
  unknownKeys(obj, allowed, basePath) {
    for (const key of Object.keys(obj)) {
      if (!allowed.has(key)) this.err("INTENT_UNKNOWN_FIELD", `${basePath}/${key}`, `Unknown field "${key}"`, `Allowed fields: ${[...allowed].join(", ")}`);
    }
  }
  stringField(obj, key, path2, opts = {}) {
    const v = obj[key];
    if (v === void 0) {
      if (opts.required) this.err("INTENT_MISSING_FIELD", path2, `Missing required field "${key}"`);
      return void 0;
    }
    if (typeof v !== "string") {
      this.err("INTENT_INVALID_TYPE", path2, `Field "${key}" must be a string`);
      return void 0;
    }
    if (opts.nonEmpty && v.trim() === "") {
      this.err("INTENT_INVALID_VALUE", path2, `Field "${key}" must not be empty`);
      return void 0;
    }
    const max = opts.max ?? 4e3;
    if (v.length > max) {
      this.err("INTENT_VALUE_TOO_LONG", path2, `Field "${key}" exceeds ${max} characters`);
      return void 0;
    }
    return v;
  }
  numberField(obj, key, path2, opts = {}) {
    const v = obj[key];
    if (v === void 0) return void 0;
    if (!isFiniteNumber(v)) {
      this.err("INTENT_INVALID_TYPE", path2, `Field "${key}" must be a finite number`);
      return void 0;
    }
    if (opts.integer && !Number.isInteger(v)) {
      this.err("INTENT_INVALID_VALUE", path2, `Field "${key}" must be an integer`);
      return void 0;
    }
    if (opts.min !== void 0 && v < opts.min) {
      this.err("INTENT_INVALID_VALUE", path2, `Field "${key}" must be >= ${opts.min}`);
      return void 0;
    }
    if (opts.max !== void 0 && v > opts.max) {
      this.err("INTENT_INVALID_VALUE", path2, `Field "${key}" must be <= ${opts.max}`);
      return void 0;
    }
    return v;
  }
  idField(obj, key, path2, opts = {}) {
    const v = obj[key];
    if (v === void 0) {
      if (opts.required) this.err("INTENT_MISSING_FIELD", path2, `Missing required field "${key}"`);
      return void 0;
    }
    if (!isId(v)) {
      this.err("INTENT_INVALID_ID", path2, `Field "${key}" must match ${ID_PATTERN.source}`);
      return void 0;
    }
    return v;
  }
}
function asArray(c, raw, path2, max) {
  if (raw === void 0) return [];
  if (!Array.isArray(raw)) {
    c.err("INTENT_INVALID_TYPE", path2, "Must be an array");
    return [];
  }
  if (raw.length > max) {
    c.err("INTENT_LIMIT", path2, `Array exceeds ${max} items`);
    return raw.slice(0, max);
  }
  return raw;
}
function validateLayout(c, raw) {
  const layout2 = { direction: "LR", columns: 3 };
  if (raw === void 0) return layout2;
  if (!isRecord(raw)) {
    c.err("INTENT_INVALID_TYPE", "/layout", "layout must be an object");
    return layout2;
  }
  c.unknownKeys(raw, LAYOUT_KEYS, "/layout");
  const direction2 = raw.direction;
  if (direction2 !== void 0) {
    if (typeof direction2 !== "string" || !DIRECTIONS.has(direction2)) c.err("INTENT_INVALID_VALUE", "/layout/direction", "direction must be LR, TB or dashboard");
    else layout2.direction = direction2;
  }
  const columns = c.numberField(raw, "columns", "/layout/columns", { min: 1, max: 8, integer: true });
  if (columns !== void 0) layout2.columns = columns;
  const nodeGap = c.numberField(raw, "nodeGap", "/layout/nodeGap", { min: 8, max: 200 });
  const groupGap = c.numberField(raw, "groupGap", "/layout/groupGap", { min: 8, max: 400 });
  if (nodeGap !== void 0) layout2.nodeGap = nodeGap;
  if (groupGap !== void 0) layout2.groupGap = groupGap;
  return layout2;
}
function validateGroups(c, raw, max) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  asArray(c, raw, "/groups", max).forEach((item, i) => {
    const base = `/groups/${i}`;
    if (!isRecord(item)) {
      c.err("INTENT_INVALID_TYPE", base, "Group must be an object");
      return;
    }
    c.unknownKeys(item, GROUP_KEYS, base);
    const id2 = c.idField(item, "id", `${base}/id`, { required: true });
    const label = c.stringField(item, "label", `${base}/label`, { max: 512 });
    const description2 = c.stringField(item, "description", `${base}/description`, { max: 2e3 });
    const parent = c.idField(item, "parent", `${base}/parent`);
    if (!id2) return;
    if (seen.has(id2)) {
      c.err("INTENT_DUPLICATE_ID", `${base}/id`, `Duplicate group id "${id2}"`);
      return;
    }
    seen.add(id2);
    out.push({ id: id2, label: label ?? id2, ...description2 ? { description: description2 } : {}, ...parent ? { parent } : {} });
  });
  const byId = new Map(out.map((g) => [g.id, g]));
  out.forEach((g, i) => {
    var _a2;
    if (!g.parent) return;
    if (!byId.has(g.parent)) {
      c.err("INTENT_DANGLING_REF", `/groups/${i}/parent`, `Group parent "${g.parent}" does not exist`);
      g.parent = void 0;
      return;
    }
    const seenIds = /* @__PURE__ */ new Set([g.id]);
    let cur = g.parent;
    while (cur) {
      if (seenIds.has(cur)) {
        c.err("INTENT_CYCLE", `/groups/${i}/parent`, `Group parent cycle detected at "${cur}"`);
        g.parent = void 0;
        break;
      }
      seenIds.add(cur);
      cur = (_a2 = byId.get(cur)) == null ? void 0 : _a2.parent;
    }
  });
  return out;
}
function validateNodes(c, raw, groupIds, max) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  asArray(c, raw, "/nodes", max).forEach((item, i) => {
    const base = `/nodes/${i}`;
    if (!isRecord(item)) {
      c.err("INTENT_INVALID_TYPE", base, "Node must be an object");
      return;
    }
    c.unknownKeys(item, NODE_KEYS, base);
    const id2 = c.idField(item, "id", `${base}/id`, { required: true });
    const label = c.stringField(item, "label", `${base}/label`, { required: true, nonEmpty: true, max: 512 });
    const description2 = c.stringField(item, "description", `${base}/description`, { max: 2e3 });
    const group = c.idField(item, "group", `${base}/group`);
    const width = c.numberField(item, "width", `${base}/width`, { min: 40, max: 2e3 });
    const height = c.numberField(item, "height", `${base}/height`, { min: 24, max: 2e3 });
    const x = c.numberField(item, "x", `${base}/x`, { min: -1e5, max: 1e5 });
    const y = c.numberField(item, "y", `${base}/y`, { min: -1e5, max: 1e5 });
    const lockedRaw = item.locked;
    if (lockedRaw !== void 0 && typeof lockedRaw !== "boolean") c.err("INTENT_INVALID_TYPE", `${base}/locked`, "locked must be a boolean");
    const locked = lockedRaw === true;
    if (x === void 0 !== (y === void 0)) c.err("INTENT_INVALID_VALUE", base, "x and y must be provided together");
    if (locked && (x === void 0 || y === void 0)) c.err("INTENT_INVALID_VALUE", `${base}/locked`, "locked nodes require explicit x and y", "Provide x/y or remove locked.");
    const kindRaw = item.kind;
    if (kindRaw !== void 0 && kindRaw !== "card" && kindRaw !== "text") c.err("INTENT_INVALID_VALUE", `${base}/kind`, 'kind must be "card" or "text"');
    const kind = kindRaw === "text" ? "text" : "card";
    if (group !== void 0 && !groupIds.has(group)) c.err("INTENT_DANGLING_REF", `${base}/group`, `Group "${group}" does not exist`);
    if (!id2 || !label) return;
    if (seen.has(id2)) {
      c.err("INTENT_DUPLICATE_ID", `${base}/id`, `Duplicate node id "${id2}"`);
      return;
    }
    seen.add(id2);
    out.push({
      id: id2,
      label,
      kind,
      locked,
      ...description2 ? { description: description2 } : {},
      ...group && groupIds.has(group) ? { group } : {},
      ...width !== void 0 ? { width } : {},
      ...height !== void 0 ? { height } : {},
      ...x !== void 0 && y !== void 0 ? { x, y } : {}
    });
  });
  return out;
}
function validateEdges(c, raw, nodeIds, max) {
  const out = [];
  const seen = /* @__PURE__ */ new Set();
  asArray(c, raw, "/edges", max).forEach((item, i) => {
    const base = `/edges/${i}`;
    if (!isRecord(item)) {
      c.err("INTENT_INVALID_TYPE", base, "Edge must be an object");
      return;
    }
    c.unknownKeys(item, EDGE_KEYS, base);
    const from = c.idField(item, "from", `${base}/from`, { required: true });
    const to = c.idField(item, "to", `${base}/to`, { required: true });
    const label = c.stringField(item, "label", `${base}/label`, { max: 200 });
    const explicitId = c.idField(item, "id", `${base}/id`);
    const kindRaw = item.kind;
    if (kindRaw !== void 0 && kindRaw !== "data" && kindRaw !== "control") c.err("INTENT_INVALID_VALUE", `${base}/kind`, 'kind must be "data" or "control"');
    const kind = kindRaw === "control" ? "control" : "data";
    if (!from || !to) return;
    if (!nodeIds.has(from)) c.err("INTENT_DANGLING_REF", `${base}/from`, `Edge source node "${from}" does not exist`);
    if (!nodeIds.has(to)) c.err("INTENT_DANGLING_REF", `${base}/to`, `Edge target node "${to}" does not exist`);
    if (!nodeIds.has(from) || !nodeIds.has(to)) return;
    let id2 = explicitId;
    if (!id2) {
      const stem = `e_${from}__${to}`.slice(0, 120);
      id2 = stem;
      let n = 2;
      while (seen.has(id2)) id2 = `${stem}_${n++}`;
    }
    if (seen.has(id2)) {
      c.err("INTENT_DUPLICATE_ID", `${base}/id`, `Duplicate edge id "${id2}"`);
      return;
    }
    seen.add(id2);
    out.push({ id: id2, from, to, kind, ...label ? { label } : {} });
  });
  return out;
}
function validateIntent(raw, limits = {}) {
  const c = new Collector();
  if (!isRecord(raw)) {
    throw new IntentError("Intent root must be an object", [{ code: "INTENT_INVALID_ROOT", severity: "error", path: "/", message: "Intent root must be a mapping/object" }], "INTENT_INVALID_ROOT");
  }
  c.unknownKeys(raw, ROOT_KEYS, "");
  if (raw.version !== 1) c.err("INTENT_VERSION", "/version", "version must be 1");
  const title2 = c.stringField(raw, "title", "/title", { required: true, nonEmpty: true, max: 512 }) ?? "";
  const description2 = c.stringField(raw, "description", "/description", { max: 4e3 });
  let theme = "mist";
  if (raw.theme !== void 0) {
    if (typeof raw.theme !== "string" || !THEMES.has(raw.theme)) c.err("INTENT_INVALID_VALUE", "/theme", "theme must be mist, paper, midnight or blueprint");
    else theme = raw.theme;
  }
  const layout2 = validateLayout(c, raw.layout);
  const maxNodes = limits.maxNodes ?? 500;
  const maxEdges = limits.maxEdges ?? 1e3;
  const maxGroups = limits.maxGroups ?? 100;
  const groups2 = validateGroups(c, raw.groups, maxGroups);
  const groupIds = new Set(groups2.map((g) => g.id));
  const nodes2 = validateNodes(c, raw.nodes, groupIds, maxNodes);
  const nodeIds = new Set(nodes2.map((n) => n.id));
  const edges2 = validateEdges(c, raw.edges, nodeIds, maxEdges);
  const controlsRaw = asArray(c, raw.controls, "/controls", 200);
  const computeRaw = asArray(c, raw.compute, "/compute", 200);
  const viewsRaw = asArray(c, raw.views, "/views", 200);
  [...controlsRaw.map((x, i) => [x, `/controls/${i}`]), ...computeRaw.map((x, i) => [x, `/compute/${i}`]), ...viewsRaw.map((x, i) => [x, `/views/${i}`])].forEach(([item, path2]) => {
    if (!isRecord(item)) c.err("INTENT_INVALID_TYPE", path2, "Entry must be an object");
  });
  if (!isRecord(raw)) c.err("INTENT_INVALID_ROOT", "/", "Intent root must be a mapping/object");
  if (c.errors.length) {
    throw new IntentError(`${c.errors.length} intent validation error(s): ${c.errors[0].message}`, c.errors, c.errors[0].code);
  }
  return {
    version: 1,
    title: title2,
    ...description2 ? { description: description2 } : {},
    theme,
    layout: layout2,
    groups: groups2,
    nodes: nodes2,
    edges: edges2,
    controls: controlsRaw,
    compute: computeRaw,
    views: viewsRaw
  };
}
const SAFETY_MARGIN = 1.04;
const TITLE_FONT = 15;
const BODY_FONT = 12.5;
const LINE_HEIGHT = 1.45;
const TITLE_LINE_HEIGHT = 1.35;
const PADDING = 14;
const MIN_WIDTH = 144;
const MAX_WIDTH = 320;
const MIN_HEIGHT = 56;
const DESC_NATURAL_MAX = 280;
const TITLE_TO_DESC_GAP = 6;
const GROUP_PADDING = 32;
const GROUP_HEIGHT = 44;
const CONTROL_SIZES = {
  slider: { width: 260, height: 84 },
  knob: { width: 150, height: 150 },
  switch: { width: 200, height: 72 },
  select: { width: 220, height: 84 },
  joystick2d: { width: 200, height: 200 }
};
const VIEW_SIZES = {
  line_chart: { width: 420, height: 300 },
  function_plot: { width: 420, height: 320 },
  metric: { width: 220, height: 100 }
};
const NARROW_CHARS = /* @__PURE__ */ new Set([
  "i",
  "l",
  "I",
  "|",
  "!",
  ".",
  ",",
  ":",
  ";",
  "'",
  '"',
  "`",
  "(",
  ")",
  "[",
  "]",
  "{",
  "}",
  "-",
  "/",
  "\\"
]);
const WIDE_LOWER = /* @__PURE__ */ new Set(["m", "w"]);
const WIDE_UPPER = /* @__PURE__ */ new Set(["M", "W"]);
const WIDE_SYMBOLS = /* @__PURE__ */ new Set(["@", "%", "&", "§", "™"]);
function isCjkCodePoint(cp) {
  return cp >= 4352 && cp <= 4447 || cp >= 11904 && cp <= 12350 || cp >= 12353 && cp <= 13311 || cp >= 13312 && cp <= 19903 || cp >= 19968 && cp <= 40959 || cp >= 40960 && cp <= 42191 || cp >= 44032 && cp <= 55203 || cp >= 63744 && cp <= 64255 || cp >= 65072 && cp <= 65103 || cp >= 65280 && cp <= 65376 || cp >= 65504 && cp <= 65510 || cp >= 127744 && cp <= 129791 || cp >= 131072 && cp <= 262141;
}
function isCjkChar(ch) {
  const cp = ch.codePointAt(0);
  return cp !== void 0 && isCjkCodePoint(cp);
}
function charFactor(ch) {
  if (ch === " " || ch === "	") return 0.3;
  if (ch === "\n" || ch === "\r") return 0;
  const cp = ch.codePointAt(0) ?? 0;
  if (isCjkCodePoint(cp)) return 1;
  if (cp >= 48 && cp <= 57) return 0.58;
  if (NARROW_CHARS.has(ch)) return 0.32;
  if (WIDE_LOWER.has(ch)) return 0.86;
  if (WIDE_UPPER.has(ch)) return 0.94;
  if (WIDE_SYMBOLS.has(ch)) return 0.9;
  if (cp >= 65 && cp <= 90) return 0.66;
  if (cp >= 97 && cp <= 122) return 0.56;
  if (cp > 127) return 0.68;
  return 0.6;
}
function estimateText(text2, fontSize = 14) {
  if (!text2) return 0;
  const size = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 14;
  let maxWidth = 0;
  for (const line of text2.split("\n")) {
    let w = 0;
    for (const ch of line) {
      if (ch === "\r") continue;
      w += charFactor(ch);
    }
    if (w > maxWidth) maxWidth = w;
  }
  return maxWidth * size * SAFETY_MARGIN;
}
function tokenize(paragraph) {
  const tokens = [];
  let word = "";
  let spaces = "";
  const flushWord = () => {
    if (word !== "") {
      tokens.push({ text: word, space: false });
      word = "";
    }
  };
  const flushSpaces = () => {
    if (spaces !== "") {
      tokens.push({ text: spaces, space: true });
      spaces = "";
    }
  };
  for (const ch of paragraph) {
    if (ch === " " || ch === "	") {
      flushWord();
      spaces += ch;
    } else if (isCjkChar(ch)) {
      flushWord();
      flushSpaces();
      tokens.push({ text: ch, space: false });
    } else {
      flushSpaces();
      word += ch;
    }
  }
  flushWord();
  flushSpaces();
  return tokens;
}
function wrapText(text2, maxWidth, fontSize = 14) {
  const size = Number.isFinite(fontSize) && fontSize > 0 ? fontSize : 14;
  const limit = Number.isFinite(maxWidth) && maxWidth > 0 ? maxWidth : Infinity;
  const eps = 1e-9;
  const paragraphs = text2.split(/\r?\n/);
  const out = [];
  for (const para of paragraphs) {
    if (para === "") {
      out.push("");
      continue;
    }
    if (limit === Infinity) {
      out.push(para);
      continue;
    }
    const tokens = tokenize(para);
    let line = "";
    let lineWidth = 0;
    let pendingSpace = false;
    const spaceWidth = estimateText(" ", size);
    const pushLine = () => {
      out.push(line);
      line = "";
      lineWidth = 0;
    };
    const appendHardBroken = (token) => {
      for (const ch of token) {
        const cw = estimateText(ch, size);
        if (line !== "" && lineWidth + cw > limit + eps) pushLine();
        line += ch;
        lineWidth += cw;
      }
    };
    for (const tok of tokens) {
      if (tok.space) {
        if (line !== "") pendingSpace = true;
        continue;
      }
      const w = estimateText(tok.text, size);
      if (line !== "") {
        const sepW = pendingSpace ? spaceWidth : 0;
        if (lineWidth + sepW + w <= limit + eps) {
          if (pendingSpace) {
            line += " ";
            lineWidth += spaceWidth;
          }
          line += tok.text;
          lineWidth += w;
          pendingSpace = false;
          continue;
        }
        pendingSpace = false;
        pushLine();
      }
      if (w <= limit + eps) {
        line = tok.text;
        lineWidth = w;
      } else {
        appendHardBroken(tok.text);
      }
    }
    out.push(line);
  }
  return out.length > 0 ? out : [""];
}
function round1(value) {
  if (!Number.isFinite(value)) return 0;
  return Math.round(value * 10) / 10;
}
function finitePositive(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}
function lookupVariantSize(kind, variant) {
  if (variant !== void 0) {
    if (CONTROL_SIZES[variant]) return CONTROL_SIZES[variant];
    if (VIEW_SIZES[variant]) return VIEW_SIZES[variant];
    return void 0;
  }
  switch (kind) {
    case "control":
      return CONTROL_SIZES.slider;
    case "chart":
      return VIEW_SIZES.line_chart;
    case "plot":
      return VIEW_SIZES.function_plot;
    case "metric":
      return VIEW_SIZES.metric;
    default:
      return void 0;
  }
}
function measureCardLike(spec, textOnly) {
  const label = spec.label ?? "";
  const description2 = textOnly ? "" : spec.description ?? "";
  const titleFont = finitePositive(spec.titleFontSize, textOnly ? finitePositive(spec.fontSize, TITLE_FONT) : TITLE_FONT);
  const bodyFont = finitePositive(spec.fontSize, BODY_FONT);
  const lineHeight = finitePositive(spec.lineHeight, LINE_HEIGHT);
  const padding = typeof spec.padding === "number" && Number.isFinite(spec.padding) && spec.padding >= 0 ? spec.padding : PADDING;
  const minWidth = finitePositive(spec.minWidth, MIN_WIDTH);
  const maxWidth = finitePositive(spec.maxWidth, MAX_WIDTH);
  const minHeight = Math.max(MIN_HEIGHT, finitePositive(spec.minHeight, MIN_HEIGHT));
  let width;
  if (typeof spec.width === "number" && Number.isFinite(spec.width) && spec.width > 0) {
    width = round1(spec.width);
  } else {
    const titleWidth = estimateText(label, titleFont);
    const descWidth = description2 !== "" ? estimateText(description2, bodyFont) : 0;
    const natural = Math.max(titleWidth, Math.min(descWidth, DESC_NATURAL_MAX)) + 2 * padding;
    const clamped = Math.min(maxWidth, Math.max(minWidth, natural));
    width = Math.min(maxWidth, Math.max(minWidth, Math.ceil(clamped)));
  }
  width = Math.max(1, round1(width));
  const contentWidth = Math.max(1, width - 2 * padding);
  const titleLines = wrapText(label, contentWidth, titleFont);
  let height = 2 * padding + titleLines.length * titleFont * TITLE_LINE_HEIGHT;
  if (description2 !== "") {
    const descLines = wrapText(description2, contentWidth, bodyFont);
    height += TITLE_TO_DESC_GAP + descLines.length * bodyFont * lineHeight;
  }
  if (typeof spec.height === "number" && Number.isFinite(spec.height) && spec.height > 0) {
    height = Math.max(height, spec.height);
  }
  height = Math.max(minHeight, Math.ceil(height));
  return { width, height: round1(height) };
}
async function measureNode(spec) {
  const kind = spec.kind ?? "node";
  if (spec.sizing === "fixed" && typeof spec.width === "number" && Number.isFinite(spec.width) && spec.width > 0 && typeof spec.height === "number" && Number.isFinite(spec.height) && spec.height > 0) {
    return { width: Math.max(1, round1(spec.width)), height: Math.max(1, round1(spec.height)) };
  }
  if (kind === "group") {
    const label = spec.label ?? "";
    const font = finitePositive(spec.titleFontSize, finitePositive(spec.fontSize, TITLE_FONT));
    const width = typeof spec.width === "number" && Number.isFinite(spec.width) && spec.width > 0 ? spec.width : estimateText(label, font) + GROUP_PADDING;
    const height = typeof spec.height === "number" && Number.isFinite(spec.height) && spec.height > 0 ? spec.height : GROUP_HEIGHT;
    return { width: Math.max(1, round1(width)), height: Math.max(1, round1(height)) };
  }
  const variant = spec.variant;
  if (variant === "text" || variant === void 0 && kind === "title") {
    return measureCardLike(spec, true);
  }
  const fixedSize = lookupVariantSize(kind, variant);
  if (fixedSize) {
    const width = typeof spec.width === "number" && Number.isFinite(spec.width) && spec.width > 0 ? spec.width : fixedSize.width;
    const height = typeof spec.height === "number" && Number.isFinite(spec.height) && spec.height > 0 ? spec.height : fixedSize.height;
    return { width: Math.max(1, round1(width)), height: Math.max(1, round1(height)) };
  }
  return measureCardLike(spec, false);
}
const DEFAULT_NODE_GAP = 24;
const DEFAULT_GROUP_GAP = 48;
const DEFAULT_LAYER_GAP = 64;
const DEFAULT_GROUP_PADDING = 16;
const DEFAULT_TITLE_PADDING = 38;
const DEFAULT_COLUMNS = 3;
const DASHBOARD_BLOCK_GAP = 32;
const GROUP_MIN_WIDTH_EXTRA = 24;
const GROUP_MIN_HEIGHT_EXTRA = 8;
const GROUP_LABEL_FONT = 15;
const FALLBACK_NODE_WIDTH = 100;
const FALLBACK_NODE_HEIGHT = 60;
function finiteNumber(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}
function finiteSize(value, fallback) {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : fallback;
}
function rectsOverlap(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
}
function isLockedNode(node) {
  return !!(node.locked && node.position && Number.isFinite(node.position.x) && Number.isFinite(node.position.y));
}
function nodeSize(node) {
  var _a2, _b2;
  return {
    width: finiteSize((_a2 = node.size) == null ? void 0 : _a2.width, FALLBACK_NODE_WIDTH),
    height: finiteSize((_b2 = node.size) == null ? void 0 : _b2.height, FALLBACK_NODE_HEIGHT)
  };
}
function lockedOverlapWarnings(nodes2, rects) {
  const warnings = [];
  for (const locked of nodes2) {
    if (!isLockedNode(locked)) continue;
    const lr = rects[locked.id];
    if (!lr) continue;
    for (const other of nodes2) {
      if (other.id === locked.id || isLockedNode(other)) continue;
      const or = rects[other.id];
      if (!or) continue;
      if (rectsOverlap(lr, or)) {
        warnings.push({
          code: "LAYOUT_LOCKED_OVERLAP",
          severity: "warning",
          path: `/nodes/${locked.id}`,
          message: `Locked node "${locked.id}" overlaps laid-out node "${other.id}".`
        });
      }
    }
  }
  return warnings;
}
function sortByOrder(nodes2) {
  return nodes2.map((node, index) => ({ node, index })).sort((a, b) => {
    const ao = typeof a.node.order === "number" && Number.isFinite(a.node.order) ? a.node.order : Number.MAX_SAFE_INTEGER;
    const bo = typeof b.node.order === "number" && Number.isFinite(b.node.order) ? b.node.order : Number.MAX_SAFE_INTEGER;
    if (ao !== bo) return ao - bo;
    return a.index - b.index;
  }).map((entry) => entry.node);
}
function layoutDashboard(input, warnings) {
  var _a2;
  const nodeGap = finiteSize((_a2 = input.spacing) == null ? void 0 : _a2.node, DEFAULT_NODE_GAP);
  const columns = Math.max(1, Math.floor(finiteSize(input.columns, DEFAULT_COLUMNS)));
  const seen = /* @__PURE__ */ new Set();
  const uniqueNodes = [];
  for (const node of input.nodes) {
    if (seen.has(node.id)) continue;
    seen.add(node.id);
    uniqueNodes.push(node);
  }
  const controls2 = sortByOrder(uniqueNodes.filter((n) => n.kind === "control"));
  const rest = sortByOrder(uniqueNodes.filter((n) => n.kind !== "control"));
  const columnWidthsOf = (list2) => {
    const widths = new Array(columns).fill(0);
    list2.forEach((node, index) => {
      const col = index % columns;
      const width = nodeSize(node).width;
      if (width > widths[col]) widths[col] = width;
    });
    return widths;
  };
  const columnXsOf = (widths) => {
    const xs = [];
    let cursor = 0;
    for (let c = 0; c < columns; c++) {
      xs.push(cursor);
      cursor += widths[c] + nodeGap;
    }
    return xs;
  };
  const controlColXs = columnXsOf(columnWidthsOf(controls2));
  const restColXs = columnXsOf(columnWidthsOf(rest));
  const rowHeightsOf = (list2) => {
    const rows = Math.ceil(list2.length / columns);
    const heights = new Array(rows).fill(0);
    list2.forEach((node, index) => {
      const row = Math.floor(index / columns);
      const height = nodeSize(node).height;
      if (height > heights[row]) heights[row] = height;
    });
    return heights;
  };
  const controlRowHeights = rowHeightsOf(controls2);
  const restRowHeights = rowHeightsOf(rest);
  const rowYsOf = (heights, startY) => {
    const ys = [];
    let cursorY = startY;
    for (const h of heights) {
      ys.push(cursorY);
      cursorY += h + nodeGap;
    }
    return ys;
  };
  let controlsBottom = 0;
  if (controlRowHeights.length > 0) {
    controlsBottom = controlRowHeights.reduce((sum, h) => sum + h, 0) + nodeGap * (controlRowHeights.length - 1);
  }
  const controlRowYs = rowYsOf(controlRowHeights, 0);
  const restStartY = controls2.length > 0 ? controlsBottom + DASHBOARD_BLOCK_GAP : 0;
  const restRowYs = rowYsOf(restRowHeights, restStartY);
  const outNodes = {};
  const place = (list2, rowYs, colXs) => {
    list2.forEach((node, index) => {
      const col = index % columns;
      const row = Math.floor(index / columns);
      const size = nodeSize(node);
      let x = colXs[col];
      let y = rowYs[row] ?? 0;
      if (isLockedNode(node) && node.position) {
        x = node.position.x;
        y = node.position.y;
      }
      outNodes[node.id] = { x, y, width: size.width, height: size.height };
    });
  };
  place(controls2, controlRowYs, controlColXs);
  place(rest, restRowYs, restColXs);
  warnings.push(...lockedOverlapWarnings(uniqueNodes, outNodes));
  return { nodes: outNodes, groups: {}, direction: input.direction, warnings };
}
async function layoutWithElk(input, warnings) {
  var _a2, _b2, _c, _d, _e;
  const nodeGap = finiteSize((_a2 = input.spacing) == null ? void 0 : _a2.node, DEFAULT_NODE_GAP);
  const groupGap = finiteSize((_b2 = input.spacing) == null ? void 0 : _b2.group, DEFAULT_GROUP_GAP);
  const layerGap = finiteSize((_c = input.spacing) == null ? void 0 : _c.layer, DEFAULT_LAYER_GAP);
  const padGroup = finiteSize((_d = input.padding) == null ? void 0 : _d.group, DEFAULT_GROUP_PADDING);
  const padTitle = finiteSize((_e = input.padding) == null ? void 0 : _e.title, DEFAULT_TITLE_PADDING);
  const nodeMap = /* @__PURE__ */ new Map();
  const uniqueNodes = [];
  for (const node of input.nodes) {
    if (nodeMap.has(node.id)) continue;
    nodeMap.set(node.id, node);
    uniqueNodes.push(node);
  }
  const groupMap = /* @__PURE__ */ new Map();
  const uniqueGroups = [];
  for (const group of input.groups) {
    if (groupMap.has(group.id)) continue;
    groupMap.set(group.id, group);
    uniqueGroups.push(group);
  }
  const groupParent = /* @__PURE__ */ new Map();
  const wouldCycle = (gid, parentId) => {
    var _a3;
    let current2 = parentId;
    const seen = /* @__PURE__ */ new Set();
    while (current2) {
      if (current2 === gid || seen.has(current2)) return true;
      seen.add(current2);
      current2 = ((_a3 = groupMap.get(current2)) == null ? void 0 : _a3.parent) ?? null;
    }
    return false;
  };
  for (const group of uniqueGroups) {
    if (group.parent && groupMap.has(group.parent) && group.parent !== group.id && !wouldCycle(group.id, group.parent)) {
      groupParent.set(group.id, group.parent);
    } else {
      groupParent.set(group.id, null);
    }
  }
  const nodeGroup = /* @__PURE__ */ new Map();
  const ungroupedNodes = [];
  const directNodesByGroup = /* @__PURE__ */ new Map();
  for (const node of uniqueNodes) {
    let gid;
    if (node.group !== void 0) {
      if (groupMap.has(node.group)) {
        gid = node.group;
      } else {
        warnings.push({
          code: "UNKNOWN_GROUP",
          severity: "warning",
          path: `/nodes/${node.id}`,
          message: `Node "${node.id}" references unknown group "${node.group}"; treating it as ungrouped.`
        });
      }
    }
    nodeGroup.set(node.id, gid);
    if (gid) {
      const list2 = directNodesByGroup.get(gid);
      if (list2) list2.push(node);
      else directNodesByGroup.set(gid, [node]);
    } else {
      ungroupedNodes.push(node);
    }
  }
  const childGroupsByParent = /* @__PURE__ */ new Map();
  const rootGroups = [];
  for (const group of uniqueGroups) {
    const parent = groupParent.get(group.id) ?? null;
    if (parent) {
      const list2 = childGroupsByParent.get(parent);
      if (list2) list2.push(group.id);
      else childGroupsByParent.set(parent, [group.id]);
    } else {
      rootGroups.push(group.id);
    }
  }
  const hasDescendantMemo = /* @__PURE__ */ new Map();
  const groupHasDescendant = (gid) => {
    var _a3;
    if (hasDescendantMemo.has(gid)) return hasDescendantMemo.get(gid);
    hasDescendantMemo.set(gid, false);
    const direct = (((_a3 = directNodesByGroup.get(gid)) == null ? void 0 : _a3.length) ?? 0) > 0;
    const kids = childGroupsByParent.get(gid) ?? [];
    const result = direct || kids.some((child) => groupHasDescendant(child));
    hasDescendantMemo.set(gid, result);
    return result;
  };
  for (const group of uniqueGroups) {
    if (!groupHasDescendant(group.id)) {
      warnings.push({
        code: "EMPTY_GROUP",
        severity: "warning",
        path: `/groups/${group.id}`,
        message: `Group "${group.id}" has no descendant nodes and was not laid out.`
      });
    }
  }
  const makeNodeElk = (node) => {
    const size = nodeSize(node);
    const elkNode = { id: node.id, width: size.width, height: size.height };
    if (isLockedNode(node) && node.position) {
      elkNode.layoutOptions = { "elk.position": `(${node.position.x}, ${node.position.y})` };
    }
    return elkNode;
  };
  const makeGroupElk = (gid) => {
    const children = [];
    for (const childGid of childGroupsByParent.get(gid) ?? []) {
      if (groupHasDescendant(childGid)) children.push(makeGroupElk(childGid));
    }
    for (const node of directNodesByGroup.get(gid) ?? []) {
      children.push(makeNodeElk(node));
    }
    return {
      id: gid,
      layoutOptions: {
        "elk.padding": `[top=${padTitle},left=${padGroup},bottom=${padGroup},right=${padGroup}]`
      },
      children
    };
  };
  const rootChildren = [];
  for (const gid of rootGroups) {
    if (groupHasDescendant(gid)) rootChildren.push(makeGroupElk(gid));
  }
  for (const node of ungroupedNodes) rootChildren.push(makeNodeElk(node));
  const usedEdgeIds = /* @__PURE__ */ new Set();
  const elkEdges = [];
  const addEdge = (edge) => {
    if (!nodeMap.has(edge.from) || !nodeMap.has(edge.to)) return;
    let id2 = edge.id;
    let suffix = 1;
    while (usedEdgeIds.has(id2)) {
      id2 = `${edge.id}#${suffix++}`;
    }
    usedEdgeIds.add(id2);
    elkEdges.push({ id: id2, sources: [edge.from], targets: [edge.to] });
  };
  const forwardEdges = [];
  const backEdges = /* @__PURE__ */ new Set();
  {
    const adjacency = /* @__PURE__ */ new Map();
    for (const [index, edge] of input.edges.entries()) {
      if (!nodeMap.has(edge.from) || !nodeMap.has(edge.to) || edge.from === edge.to) continue;
      const list2 = adjacency.get(edge.from) ?? [];
      list2.push({ to: edge.to, index });
      adjacency.set(edge.from, list2);
    }
    const state = /* @__PURE__ */ new Map();
    const visit2 = (id2) => {
      state.set(id2, 1);
      for (const next2 of adjacency.get(id2) ?? []) {
        const st = state.get(next2.to) ?? 0;
        if (st === 1) backEdges.add(next2.index);
        else if (st === 0) visit2(next2.to);
      }
      state.set(id2, 2);
    };
    for (const node of input.nodes) if ((state.get(node.id) ?? 0) === 0) visit2(node.id);
  }
  for (const [index, edge] of input.edges.entries()) {
    if (backEdges.has(index)) continue;
    forwardEdges.push(edge);
    addEdge(edge);
  }
  const topUnit = (nodeId) => {
    var _a3, _b3;
    let cur = (_a3 = nodeMap.get(nodeId)) == null ? void 0 : _a3.group;
    if (!cur) return nodeMap.has(nodeId) ? nodeId : void 0;
    const seen = /* @__PURE__ */ new Set();
    while (cur && ((_b3 = groupMap.get(cur)) == null ? void 0 : _b3.parent) && !seen.has(cur)) {
      seen.add(cur);
      cur = groupMap.get(cur).parent;
    }
    return cur;
  };
  const proxySeen = /* @__PURE__ */ new Set();
  for (const edge of forwardEdges) {
    const fromUnit = topUnit(edge.from);
    const toUnit = topUnit(edge.to);
    if (!fromUnit || !toUnit || fromUnit === toUnit) continue;
    const key = `${fromUnit}->${toUnit}`;
    if (proxySeen.has(key)) continue;
    proxySeen.add(key);
    const id2 = `__group__${fromUnit}__${toUnit}`;
    if (usedEdgeIds.has(id2)) continue;
    usedEdgeIds.add(id2);
    elkEdges.push({ id: id2, sources: [fromUnit], targets: [toUnit] });
  }
  const graph = {
    id: "root",
    layoutOptions: {
      "elk.algorithm": "layered",
      "elk.direction": input.direction === "LR" ? "RIGHT" : "DOWN",
      "elk.spacing.nodeNode": String(nodeGap),
      "elk.layered.spacing.nodeNodeBetweenLayers": String(layerGap),
      "elk.spacing.componentComponent": String(groupGap),
      "elk.hierarchyHandling": "INCLUDE_CHILDREN",
      "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
      "elk.layered.cycleBreaking.strategy": "GREEDY_MODEL_ORDER",
      "elk.padding": "[top=0,left=0,bottom=0,right=0]"
    },
    children: rootChildren,
    edges: elkEdges
  };
  const { default: ELK } = await import("./elk.bundled-DSxaWlXH.js").then((n) => n.e);
  const elk = new ELK();
  const laidOut = await elk.layout(graph);
  const positions = /* @__PURE__ */ new Map();
  const walk = (children, parentX, parentY) => {
    for (const child of children ?? []) {
      const absX = parentX + finiteNumber(child.x, 0);
      const absY = parentY + finiteNumber(child.y, 0);
      if (nodeMap.has(child.id)) {
        positions.set(child.id, { x: absX, y: absY });
      } else if (groupMap.has(child.id)) {
        walk(child.children, absX, absY);
      }
    }
  };
  walk(laidOut.children, 0, 0);
  for (const node of uniqueNodes) {
    if (!positions.has(node.id)) positions.set(node.id, { x: 0, y: 0 });
  }
  for (const node of uniqueNodes) {
    if (isLockedNode(node) && node.position) {
      positions.set(node.id, { x: node.position.x, y: node.position.y });
    }
  }
  const computeGroupRects = () => {
    const rects = {};
    const computing = /* @__PURE__ */ new Set();
    const compute2 = (gid) => {
      var _a3;
      const cached = rects[gid];
      if (cached) return cached;
      if (computing.has(gid)) return void 0;
      computing.add(gid);
      let minX2 = Infinity;
      let minY2 = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      let hasChild = false;
      const include = (r) => {
        hasChild = true;
        if (r.x < minX2) minX2 = r.x;
        if (r.y < minY2) minY2 = r.y;
        if (r.x + r.width > maxX) maxX = r.x + r.width;
        if (r.y + r.height > maxY) maxY = r.y + r.height;
      };
      for (const node of directNodesByGroup.get(gid) ?? []) {
        const p = positions.get(node.id);
        if (!p) continue;
        const size = nodeSize(node);
        include({ x: p.x, y: p.y, width: size.width, height: size.height });
      }
      for (const childGid of childGroupsByParent.get(gid) ?? []) {
        if (!groupHasDescendant(childGid)) continue;
        const childRect = compute2(childGid);
        if (childRect) include(childRect);
      }
      computing.delete(gid);
      if (!hasChild) return void 0;
      const x = minX2 - padGroup;
      const y = minY2 - padTitle;
      let width = maxX - minX2 + 2 * padGroup;
      let height = maxY - minY2 + padTitle + padGroup;
      const label = ((_a3 = groupMap.get(gid)) == null ? void 0 : _a3.label) ?? "";
      const minWidth = estimateText(label, GROUP_LABEL_FONT) + GROUP_MIN_WIDTH_EXTRA;
      const minHeight = padTitle + GROUP_MIN_HEIGHT_EXTRA;
      if (width < minWidth) width = minWidth;
      if (height < minHeight) height = minHeight;
      const rect = { x, y, width, height };
      rects[gid] = rect;
      return rect;
    };
    for (const group of uniqueGroups) {
      if (groupHasDescendant(group.id)) compute2(group.id);
    }
    return rects;
  };
  const preliminaryGroups = computeGroupRects();
  let minX = Infinity;
  let minY = Infinity;
  for (const node of uniqueNodes) {
    if (isLockedNode(node)) continue;
    const p = positions.get(node.id);
    if (!p) continue;
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
  }
  for (const rect of Object.values(preliminaryGroups)) {
    if (rect.x < minX) minX = rect.x;
    if (rect.y < minY) minY = rect.y;
  }
  if (Number.isFinite(minX) && Number.isFinite(minY)) {
    const dx = -minX;
    const dy = -minY;
    if (dx !== 0 || dy !== 0) {
      for (const node of uniqueNodes) {
        if (isLockedNode(node)) continue;
        const p = positions.get(node.id);
        if (!p) continue;
        p.x += dx;
        p.y += dy;
      }
    }
  }
  const groupRects = computeGroupRects();
  for (const rect of Object.values(groupRects)) {
    if (rect.x < 0) {
      rect.width += -rect.x;
      rect.x = 0;
    }
    if (rect.y < 0) {
      rect.height += -rect.y;
      rect.y = 0;
    }
  }
  const outNodes = {};
  for (const node of uniqueNodes) {
    const p = positions.get(node.id) ?? { x: 0, y: 0 };
    const size = nodeSize(node);
    const rect = {
      x: finiteNumber(p.x, 0),
      y: finiteNumber(p.y, 0),
      width: size.width,
      height: size.height
    };
    const gid = nodeGroup.get(node.id);
    if (gid) rect.group = gid;
    outNodes[node.id] = rect;
  }
  warnings.push(...lockedOverlapWarnings(uniqueNodes, outNodes));
  return { nodes: outNodes, groups: groupRects, direction: input.direction, warnings };
}
async function layoutGraph(input) {
  const warnings = [];
  if (input.direction === "dashboard") {
    return layoutDashboard(input, warnings);
  }
  return layoutWithElk(input, warnings);
}
const EPS = 1e-6;
const BEND_PENALTY = 24;
const CROSS_PENALTY = 40;
const DEFAULT_CLEARANCE = 8;
const MIN_STUB = 16;
const OUT_DIR = { right: 0, left: 1, bottom: 2, top: 3 };
const IN_DIR = { right: 1, left: 0, bottom: 3, top: 2 };
const SIDE_ORDER = ["right", "bottom", "left", "top"];
const PAIR_PENALTY = {
  right: { left: 0, top: 40, bottom: 44, right: 48 },
  bottom: { top: 10, left: 40, right: 44, bottom: 48 },
  left: { right: 20, top: 40, bottom: 44, left: 48 },
  top: { bottom: 30, left: 40, right: 44, top: 48 }
};
function uniqueSorted(values) {
  return Array.from(new Set(values)).sort((a, b) => a - b);
}
function nearestIndex(arr, value) {
  let lo = 0;
  let hi = arr.length - 1;
  while (lo < hi) {
    const mid = lo + hi >> 1;
    if (arr[mid] < value) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && Math.abs(arr[lo - 1] - value) < Math.abs(arr[lo] - value)) lo--;
  return lo;
}
function rectObstacle(rect, clearance) {
  return {
    x0: rect.x - clearance,
    y0: rect.y - clearance,
    x1: rect.x + rect.width + clearance,
    y1: rect.y + rect.height + clearance
  };
}
function rawObstacle(rect) {
  return { x0: rect.x, y0: rect.y, x1: rect.x + rect.width, y1: rect.y + rect.height };
}
function segmentHitsObstacle(ax, ay, bx, by, r) {
  if (ay === by) {
    if (!(ay > r.y0 + EPS && ay < r.y1 - EPS)) return false;
    const x1 = ax < bx ? ax : bx;
    const x2 = ax < bx ? bx : ax;
    return Math.min(x2, r.x1) - Math.max(x1, r.x0) > EPS;
  }
  if (ax === bx) {
    if (!(ax > r.x0 + EPS && ax < r.x1 - EPS)) return false;
    const y1 = ay < by ? ay : by;
    const y2 = ay < by ? by : ay;
    return Math.min(y2, r.y1) - Math.max(y1, r.y0) > EPS;
  }
  const minx = Math.min(ax, bx);
  const maxx = Math.max(ax, bx);
  const miny = Math.min(ay, by);
  const maxy = Math.max(ay, by);
  return Math.min(maxx, r.x1) - Math.max(minx, r.x0) > EPS && Math.min(maxy, r.y1) - Math.max(miny, r.y0) > EPS;
}
function segmentClear(ax, ay, bx, by, obs) {
  for (let i = 0; i < obs.length; i++) {
    if (segmentHitsObstacle(ax, ay, bx, by, obs[i])) return false;
  }
  return true;
}
function pathClear(points, obs) {
  if (points.length < 2) return false;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    if (a.x !== b.x && a.y !== b.y) return false;
    if (!segmentClear(a.x, a.y, b.x, b.y, obs)) return false;
  }
  return true;
}
function sidePortPoint(rect, side, frac) {
  switch (side) {
    case "right":
      return { x: rect.x + rect.width, y: rect.y + rect.height * frac };
    case "left":
      return { x: rect.x, y: rect.y + rect.height * frac };
    case "top":
      return { x: rect.x + rect.width * frac, y: rect.y };
    case "bottom":
      return { x: rect.x + rect.width * frac, y: rect.y + rect.height };
  }
}
function stubPoint(port, side, length) {
  switch (side) {
    case "right":
      return { x: port.x + length, y: port.y };
    case "left":
      return { x: port.x - length, y: port.y };
    case "top":
      return { x: port.x, y: port.y - length };
    case "bottom":
      return { x: port.x, y: port.y + length };
  }
}
function sideFromTravel(dx, dy, fallback) {
  if (dx === 0 && dy === 0) return fallback;
  if (Math.abs(dx) >= Math.abs(dy)) return dx > 0 ? "right" : "left";
  return dy > 0 ? "bottom" : "top";
}
function simplify(points) {
  const dedup = [];
  for (const p of points) {
    const last = dedup[dedup.length - 1];
    if (!last || last.x !== p.x || last.y !== p.y) dedup.push({ x: p.x, y: p.y });
  }
  if (dedup.length <= 2) return dedup;
  const out = [dedup[0]];
  for (let i = 1; i < dedup.length - 1; i++) {
    const a = out[out.length - 1];
    const b = dedup[i];
    const c = dedup[i + 1];
    const sameX = a.x === b.x && b.x === c.x;
    const sameY = a.y === b.y && b.y === c.y;
    if (sameX || sameY) continue;
    out.push(b);
  }
  out.push(dedup[dedup.length - 1]);
  return out;
}
function addSegments(points, target) {
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i];
    const b = points[i + 1];
    target.push({ x1: a.x, y1: a.y, x2: b.x, y2: b.y });
  }
}
function buildGrid(obs, points) {
  const xVals = [];
  const yVals = [];
  for (const r of obs) {
    xVals.push(r.x0, r.x1);
    yVals.push(r.y0, r.y1);
  }
  for (const p of points) {
    xVals.push(p.x);
    yVals.push(p.y);
  }
  const obsXs = uniqueSorted(obs.flatMap((r) => [r.x0, r.x1]));
  const obsYs = uniqueSorted(obs.flatMap((r) => [r.y0, r.y1]));
  for (let i = 0; i + 1 < obsXs.length; i++) {
    const a = obsXs[i];
    const b = obsXs[i + 1];
    if (b - a > EPS) xVals.push((a + b) / 2);
  }
  for (let i = 0; i + 1 < obsYs.length; i++) {
    const a = obsYs[i];
    const b = obsYs[i + 1];
    if (b - a > EPS) yVals.push((a + b) / 2);
  }
  return { xs: uniqueSorted(xVals), ys: uniqueSorted(yVals) };
}
function buildBlocked(xs, ys, obs) {
  const nx = xs.length;
  const ny = ys.length;
  const hBlocked = new Uint8Array(Math.max(0, nx - 1) * ny);
  const vBlocked = new Uint8Array(nx * Math.max(0, ny - 1));
  for (const r of obs) {
    for (let iy = 0; iy < ny; iy++) {
      const y = ys[iy];
      if (!(y > r.y0 + EPS && y < r.y1 - EPS)) continue;
      for (let ix = 0; ix < nx - 1; ix++) {
        if (Math.min(xs[ix + 1], r.x1) - Math.max(xs[ix], r.x0) > EPS) {
          hBlocked[ix * ny + iy] = 1;
        }
      }
    }
    for (let ix = 0; ix < nx; ix++) {
      const x = xs[ix];
      if (!(x > r.x0 + EPS && x < r.x1 - EPS)) continue;
      for (let iy = 0; iy < ny - 1; iy++) {
        if (Math.min(ys[iy + 1], r.y1) - Math.max(ys[iy], r.y0) > EPS) {
          vBlocked[ix * (ny - 1) + iy] = 1;
        }
      }
    }
  }
  return { hBlocked, vBlocked };
}
function buildCrossings(xs, ys, segs) {
  const nx = xs.length;
  const ny = ys.length;
  const hCross = new Float64Array(Math.max(0, nx - 1) * ny);
  const vCross = new Float64Array(nx * Math.max(0, ny - 1));
  for (const s of segs) {
    if (s.x1 === s.x2) {
      const rx = s.x1;
      const ry0 = Math.min(s.y1, s.y2);
      const ry1 = Math.max(s.y1, s.y2);
      for (let ix = 0; ix < nx - 1; ix++) {
        if (!(xs[ix] < rx - EPS && xs[ix + 1] > rx + EPS)) continue;
        for (let iy = 0; iy < ny; iy++) {
          const y = ys[iy];
          if (y > ry0 + EPS && y < ry1 - EPS) hCross[ix * ny + iy] += 1;
        }
      }
    } else if (s.y1 === s.y2) {
      const ry = s.y1;
      const rx0 = Math.min(s.x1, s.x2);
      const rx1 = Math.max(s.x1, s.x2);
      for (let iy = 0; iy < ny - 1; iy++) {
        if (!(ys[iy] < ry - EPS && ys[iy + 1] > ry + EPS)) continue;
        for (let ix = 0; ix < nx; ix++) {
          const x = xs[ix];
          if (x > rx0 + EPS && x < rx1 - EPS) vCross[ix * (ny - 1) + iy] += 1;
        }
      }
    }
  }
  return { hCross, vCross };
}
function aStar(xs, ys, hBlocked, vBlocked, hCross, vCross, startIx, startIy, startDir, startCost, goals, stubLen) {
  const nx = xs.length;
  const ny = ys.length;
  const total = nx * ny * 4;
  const dist2 = new Float64Array(total);
  dist2.fill(Infinity);
  const prev = new Int32Array(total);
  prev.fill(-1);
  const closed = new Uint8Array(total);
  const heapF = [];
  const heapS = [];
  const push = (f, s) => {
    let i = heapF.length;
    heapF.push(f);
    heapS.push(s);
    while (i > 0) {
      const p = i - 1 >> 1;
      const pf = heapF[p];
      const ps = heapS[p];
      if (pf < f || pf === f && ps <= s) break;
      heapF[i] = pf;
      heapS[i] = ps;
      i = p;
    }
    heapF[i] = f;
    heapS[i] = s;
  };
  const pop = () => {
    const topF = heapF[0];
    const topS = heapS[0];
    const lastF = heapF.pop();
    const lastS = heapS.pop();
    const n = heapF.length;
    if (n > 0) {
      let i = 0;
      for (; ; ) {
        const l = i * 2 + 1;
        if (l >= n) break;
        let c = l;
        const r = l + 1;
        if (r < n) {
          const rf = heapF[r];
          const lf = heapF[l];
          if (rf < lf || rf === lf && heapS[r] < heapS[l]) c = r;
        }
        const cf = heapF[c];
        const cs = heapS[c];
        if (lastF < cf || lastF === cf && lastS <= cs) break;
        heapF[i] = cf;
        heapS[i] = cs;
        i = c;
      }
      heapF[i] = lastF;
      heapS[i] = lastS;
    }
    return { f: topF, s: topS };
  };
  const hAt = (x, y) => {
    let best = Infinity;
    for (let g = 0; g < goals.length; g++) {
      const gl = goals[g];
      const d = Math.abs(x - xs[gl.ix]) + Math.abs(y - ys[gl.iy]) + gl.penalty;
      if (d < best) best = d;
    }
    return best + stubLen;
  };
  const startState = (startIx * ny + startIy) * 4 + startDir;
  dist2[startState] = startCost;
  push(startCost + hAt(xs[startIx], ys[startIy]), startState);
  let bestCost = Infinity;
  let bestState = -1;
  let bestGoal = -1;
  while (heapF.length > 0) {
    const { f, s } = pop();
    if (f >= bestCost) break;
    if (closed[s]) continue;
    closed[s] = 1;
    const g = dist2[s];
    const dir = s & 3;
    const node = s >> 2;
    const ix = Math.floor(node / ny);
    const iy = node - ix * ny;
    for (let gi = 0; gi < goals.length; gi++) {
      const gl = goals[gi];
      if (gl.ix === ix && gl.iy === iy) {
        const totalCost = g + stubLen + (dir !== gl.inwardDir ? BEND_PENALTY : 0) + gl.penalty;
        if (totalCost < bestCost) {
          bestCost = totalCost;
          bestState = s;
          bestGoal = gi;
        }
      }
    }
    for (let nd = 0; nd < 4; nd++) {
      if (nd === (dir ^ 1)) continue;
      let nix = ix;
      let niy = iy;
      let len = 0;
      let cross = 0;
      if (nd === 0) {
        if (ix >= nx - 1) continue;
        const ei = ix * ny + iy;
        if (hBlocked[ei]) continue;
        len = xs[ix + 1] - xs[ix];
        cross = hCross[ei];
        nix = ix + 1;
      } else if (nd === 1) {
        if (ix <= 0) continue;
        const ei = (ix - 1) * ny + iy;
        if (hBlocked[ei]) continue;
        len = xs[ix] - xs[ix - 1];
        cross = hCross[ei];
        nix = ix - 1;
      } else if (nd === 2) {
        if (iy >= ny - 1) continue;
        const ei = ix * (ny - 1) + iy;
        if (vBlocked[ei]) continue;
        len = ys[iy + 1] - ys[iy];
        cross = vCross[ei];
        niy = iy + 1;
      } else {
        if (iy <= 0) continue;
        const ei = ix * (ny - 1) + (iy - 1);
        if (vBlocked[ei]) continue;
        len = ys[iy] - ys[iy - 1];
        cross = vCross[ei];
        niy = iy - 1;
      }
      const ng = g + len + (nd !== dir ? BEND_PENALTY : 0) + cross * CROSS_PENALTY;
      if (ng >= bestCost) continue;
      const ns = (nix * ny + niy) * 4 + nd;
      if (ng < dist2[ns]) {
        dist2[ns] = ng;
        prev[ns] = s;
        const nf = ng + hAt(xs[nix], ys[niy]);
        if (nf < bestCost) push(nf, ns);
      }
    }
  }
  if (bestState === -1) return null;
  const points = [];
  let cur = bestState;
  while (cur !== -1) {
    const node = cur >> 2;
    const ix = Math.floor(node / ny);
    const iy = node - ix * ny;
    points.push({ x: xs[ix], y: ys[iy] });
    cur = prev[cur];
  }
  points.reverse();
  return { cost: bestCost, goalIndex: bestGoal, points };
}
function fallbackElbow(sRect, tRect) {
  const p0 = { x: sRect.x + sRect.width, y: sRect.y + sRect.height / 2 };
  const p3 = { x: tRect.x, y: tRect.y + tRect.height / 2 };
  let mx;
  if (p3.x - p0.x >= 48) mx = (p0.x + p3.x) / 2;
  else mx = p0.x + 24;
  let pts = simplify([p0, { x: mx, y: p0.y }, { x: mx, y: p3.y }, p3]);
  if (pts.length < 2) {
    pts = [p0, { x: p0.x + 24, y: p0.y }];
  }
  return pts;
}
function noRouteWarning(edge) {
  return {
    code: "NO_ROUTE",
    severity: "warning",
    path: `/edges/${edge.id}`,
    message: `No obstacle-free route from "${edge.source.nodeId}" to "${edge.target.nodeId}"`
  };
}
function routeManualEdge(edge, rawPoints) {
  const points = rawPoints.map((p) => ({ x: p.x, y: p.y }));
  let sourceSide = "right";
  let targetSide = "left";
  if (points.length >= 2) {
    const first = points[0];
    const second = points[1];
    sourceSide = sideFromTravel(second.x - first.x, second.y - first.y, "right");
    const last = points[points.length - 1];
    const beforeLast = points[points.length - 2];
    targetSide = sideFromTravel(beforeLast.x - last.x, beforeLast.y - last.y, "left");
  }
  return { id: edge.id, points, sourceSide, targetSide, routed: false, warnings: [] };
}
function routeSelfLoop(edge, node, ctx) {
  const r = node.rect;
  const obs = [];
  for (const n of ctx.nodes) {
    if (n.id === node.id) continue;
    if (ctx.groupSet.has(n.id)) continue;
    obs.push(rectObstacle(n.rect, ctx.clearance));
  }
  obs.push(rawObstacle(r));
  const loopOut = Math.max(24, ctx.clearance + 12);
  const sideOrder = ["right", "left", "top", "bottom"];
  let fallbackPts = [];
  for (const side of sideOrder) {
    let pA;
    let pB;
    let cA;
    let cB;
    if (side === "right" || side === "left") {
      const x = side === "right" ? r.x + r.width : r.x;
      const cx = side === "right" ? x + loopOut : x - loopOut;
      const yA = r.y + r.height * 0.35;
      const yB = r.y + r.height * 0.65;
      pA = { x, y: yA };
      pB = { x, y: yB };
      cA = { x: cx, y: yA };
      cB = { x: cx, y: yB };
    } else {
      const y = side === "top" ? r.y : r.y + r.height;
      const cy = side === "top" ? y - loopOut : y + loopOut;
      const xA = r.x + r.width * 0.35;
      const xB = r.x + r.width * 0.65;
      pA = { x: xA, y };
      pB = { x: xB, y };
      cA = { x: xA, y: cy };
      cB = { x: xB, y: cy };
    }
    const pts = simplify([pA, cA, cB, pB]);
    if (side === "right") fallbackPts = pts;
    if (pts.length >= 2 && pathClear(pts, obs)) {
      addSegments(pts, ctx.routedSegments);
      return { id: edge.id, points: pts, sourceSide: side, targetSide: side, routed: true, warnings: [] };
    }
  }
  if (fallbackPts.length < 2) {
    fallbackPts = [
      { x: r.x + r.width, y: r.y + r.height / 2 },
      { x: r.x + r.width + loopOut, y: r.y + r.height / 2 }
    ];
  }
  return {
    id: edge.id,
    points: fallbackPts,
    sourceSide: "right",
    targetSide: "right",
    routed: false,
    warnings: [noRouteWarning(edge)]
  };
}
function routeNormalEdge(edge, sNode, tNode, srcTent, tgtTent, srcFrac, tgtFrac, ctx) {
  const srcPort = {};
  const tgtPort = {};
  const srcStub = {};
  const tgtStub = {};
  const portPoints = [];
  for (const side of SIDE_ORDER) {
    const sp = sidePortPoint(sNode.rect, side, side === srcTent ? srcFrac : 0.5);
    const tp = sidePortPoint(tNode.rect, side, side === tgtTent ? tgtFrac : 0.5);
    srcPort[side] = sp;
    tgtPort[side] = tp;
    srcStub[side] = stubPoint(sp, side, ctx.stubLen);
    tgtStub[side] = stubPoint(tp, side, ctx.stubLen);
    portPoints.push(sp, srcStub[side], tp, tgtStub[side]);
  }
  const obs = [];
  for (const n of ctx.nodes) {
    if (n.id === sNode.id || n.id === tNode.id) continue;
    if (ctx.groupSet.has(n.id)) continue;
    obs.push(rectObstacle(n.rect, ctx.clearance));
  }
  obs.push(rawObstacle(sNode.rect), rawObstacle(tNode.rect));
  const srcFeasible = [];
  const tgtFeasible = [];
  for (const side of SIDE_ORDER) {
    const sp = srcPort[side];
    const ss = srcStub[side];
    if (segmentClear(sp.x, sp.y, ss.x, ss.y, obs)) srcFeasible.push(side);
    const tp = tgtPort[side];
    const ts = tgtStub[side];
    if (segmentClear(tp.x, tp.y, ts.x, ts.y, obs)) tgtFeasible.push(side);
  }
  if (srcFeasible.length > 0 && tgtFeasible.length > 0) {
    const { xs, ys } = buildGrid(obs, portPoints);
    const { hBlocked, vBlocked } = buildBlocked(xs, ys, obs);
    const { hCross, vCross } = buildCrossings(xs, ys, ctx.routedSegments);
    let best = null;
    for (const sSide of SIDE_ORDER) {
      if (!srcFeasible.includes(sSide)) continue;
      let minPenalty = Infinity;
      for (const tSide2 of tgtFeasible) {
        const p = PAIR_PENALTY[sSide][tSide2];
        if (p < minPenalty) minPenalty = p;
      }
      if (best && ctx.stubLen * 2 + minPenalty >= best.cost) continue;
      const goals = tgtFeasible.map((tSide2) => ({
        ix: nearestIndex(xs, tgtStub[tSide2].x),
        iy: nearestIndex(ys, tgtStub[tSide2].y),
        side: tSide2,
        inwardDir: IN_DIR[tSide2],
        penalty: PAIR_PENALTY[sSide][tSide2]
      }));
      const sIx = nearestIndex(xs, srcStub[sSide].x);
      const sIy = nearestIndex(ys, srcStub[sSide].y);
      const res = aStar(
        xs,
        ys,
        hBlocked,
        vBlocked,
        hCross,
        vCross,
        sIx,
        sIy,
        OUT_DIR[sSide],
        ctx.stubLen,
        goals,
        ctx.stubLen
      );
      if (!res) continue;
      if (best && res.cost >= best.cost) continue;
      const tSide = goals[res.goalIndex].side;
      const full = [srcPort[sSide], ...res.points, tgtPort[tSide]];
      const simplified = simplify(full);
      if (simplified.length >= 2 && pathClear(simplified, obs)) {
        best = { cost: res.cost, points: simplified, srcSide: sSide, tgtSide: tSide };
      }
    }
    if (best) {
      addSegments(best.points, ctx.routedSegments);
      return {
        id: edge.id,
        points: best.points,
        sourceSide: best.srcSide,
        targetSide: best.tgtSide,
        routed: true,
        warnings: []
      };
    }
  }
  return {
    id: edge.id,
    points: fallbackElbow(sNode.rect, tNode.rect),
    sourceSide: "right",
    targetSide: "left",
    routed: false,
    warnings: [noRouteWarning(edge)]
  };
}
function centerOf(rect) {
  return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
}
function routeEdges(input) {
  const clearance = Number.isFinite(input.clearance) && input.clearance >= 0 ? input.clearance : DEFAULT_CLEARANCE;
  const stubLen = Math.max(MIN_STUB, clearance + 8);
  const nodeById = /* @__PURE__ */ new Map();
  for (const n of input.nodes) nodeById.set(n.id, n);
  const groupSet = new Set(input.groupIds ?? []);
  const edges2 = input.edges;
  const srcTent = new Array(edges2.length);
  const tgtTent = new Array(edges2.length);
  const srcSlotFrac = new Array(edges2.length).fill(0.5);
  const tgtSlotFrac = new Array(edges2.length).fill(0.5);
  const groups2 = /* @__PURE__ */ new Map();
  const addToGroup = (key, slot) => {
    const list2 = groups2.get(key);
    if (list2) list2.push(slot);
    else groups2.set(key, [slot]);
  };
  for (let i = 0; i < edges2.length; i++) {
    const e = edges2[i];
    const s = nodeById.get(e.source.nodeId);
    const t = nodeById.get(e.target.nodeId);
    if (!s || !t) continue;
    if (e.source.nodeId === e.target.nodeId) continue;
    const sc = centerOf(s.rect);
    const tc = centerOf(t.rect);
    const dx = tc.x - sc.x;
    const dy = tc.y - sc.y;
    const horizontal = Math.abs(dx) >= Math.abs(dy);
    const sSide = horizontal ? dx >= 0 ? "right" : "left" : dy >= 0 ? "bottom" : "top";
    const tSide = horizontal ? dx >= 0 ? "left" : "right" : dy >= 0 ? "top" : "bottom";
    srcTent[i] = sSide;
    tgtTent[i] = tSide;
    addToGroup(`${s.id}|${sSide}`, { edgeIdx: i, role: "source" });
    addToGroup(`${t.id}|${tSide}`, { edgeIdx: i, role: "target" });
  }
  for (const list2 of groups2.values()) {
    const k = list2.length;
    for (let j = 0; j < k; j++) {
      const frac = 0.25 + (j + 1) / (k + 1) * 0.5;
      const slot = list2[j];
      if (slot.role === "source") srcSlotFrac[slot.edgeIdx] = frac;
      else tgtSlotFrac[slot.edgeIdx] = frac;
    }
  }
  const ctx = {
    nodes: input.nodes,
    groupSet,
    clearance,
    stubLen,
    routedSegments: []
  };
  const out = {};
  const warnings = [];
  for (let i = 0; i < edges2.length; i++) {
    const e = edges2[i];
    if (e.manualPoints && e.manualPoints.length >= 2) {
      const routed2 = routeManualEdge(e, e.manualPoints);
      out[e.id] = routed2;
      warnings.push(...routed2.warnings);
      continue;
    }
    const sNode = nodeById.get(e.source.nodeId);
    const tNode = nodeById.get(e.target.nodeId);
    if (!sNode || !tNode) {
      const missing = [];
      if (!sNode) missing.push(e.source.nodeId);
      if (!tNode) missing.push(e.target.nodeId);
      const uniqueMissing = Array.from(new Set(missing));
      const warning = {
        code: "ROUTE_MISSING_NODE",
        severity: "warning",
        path: `/edges/${e.id}`,
        message: `Edge "${e.id}" references missing node${uniqueMissing.length > 1 ? "s" : ""}: ${uniqueMissing.map((id2) => `"${id2}"`).join(", ")}`
      };
      const routed2 = {
        id: e.id,
        points: (e.manualPoints ?? []).map((p) => ({ x: p.x, y: p.y })),
        sourceSide: "right",
        targetSide: "left",
        routed: false,
        warnings: [warning]
      };
      out[e.id] = routed2;
      warnings.push(...routed2.warnings);
      continue;
    }
    let routed;
    if (e.source.nodeId === e.target.nodeId) {
      routed = routeSelfLoop(e, sNode, ctx);
    } else {
      const sSide = srcTent[i] ?? "right";
      const tSide = tgtTent[i] ?? "left";
      routed = routeNormalEdge(e, sNode, tNode, sSide, tSide, srcSlotFrac[i], tgtSlotFrac[i], ctx);
    }
    out[e.id] = routed;
    warnings.push(...routed.warnings);
  }
  return { edges: out, warnings };
}
const DEFAULT_MAX_ITERATIONS = 1e3;
const DEFAULT_MAX_SAMPLES = 2048;
const DEFAULT_SAMPLE_COUNT = 120;
const validateVectorScene = new Ajv2020({ strict: false }).compile(VECTOR_SCENE_SCHEMA);
const LOCAL_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;
const FORBIDDEN_LOCAL_NAMES = /* @__PURE__ */ new Set([
  "__proto__",
  "constructor",
  "prototype",
  "eval",
  "Function",
  "import",
  "require",
  "this",
  "window",
  "globalThis",
  "process",
  "NaN",
  "Infinity"
]);
function errorDiag(code2, path2, message, hint) {
  const diagnostic = { code: code2, severity: "error", path: path2, message };
  if (hint) diagnostic.hint = hint;
  return diagnostic;
}
function fail(code2, path2, message, hint) {
  throw new IntentError(message, [errorDiag(code2, path2, message, hint)], code2);
}
function parseOrFail(source, path2) {
  if (typeof source !== "string") fail("INVALID_EXPRESSION", path2, "Expression must be a string");
  try {
    return parseExpression(source);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const code2 = e.code ?? "INVALID_EXPRESSION";
    fail(code2, path2, message);
  }
}
function isArrayOrigin(origin) {
  return origin === "recurrence" || origin === "series" || origin === "sample";
}
function lowerDynamics(spec) {
  var _a2, _b2;
  const nodes2 = [];
  const variables = {};
  const computations = {};
  const bindings = {};
  const warnings = [];
  const origins = /* @__PURE__ */ new Map();
  const known = /* @__PURE__ */ new Set();
  const nodeIds = /* @__PURE__ */ new Set();
  const allComputeIds = /* @__PURE__ */ new Set();
  for (const compute2 of spec.compute ?? []) allComputeIds.add(compute2.id);
  const maxIterations = ((_a2 = spec.limits) == null ? void 0 : _a2.maxIterations) ?? DEFAULT_MAX_ITERATIONS;
  const maxSamples = ((_b2 = spec.limits) == null ? void 0 : _b2.maxSamples) ?? DEFAULT_MAX_SAMPLES;
  const validateId = (id2, path2) => {
    if (typeof id2 !== "string" || !ID_PATTERN.test(id2)) {
      fail("INVALID_ID", path2, `Identifier must match ${String(ID_PATTERN)} (got ${JSON.stringify(id2)})`);
    }
    return id2;
  };
  const availableHint = () => `Available variables: ${[...known].join(", ") || "(none)"}`;
  const arrayHint = () => {
    const arrays = [...origins.entries()].filter(([, origin]) => isArrayOrigin(origin)).map(([name2]) => name2);
    return `Available array variables: ${arrays.join(", ") || "(none)"}`;
  };
  const checkExpression = (ast, locals, path2, cycleId, fieldLabel) => {
    for (const name2 of collectIdentifiers(ast)) {
      if (locals.has(name2)) continue;
      if (known.has(name2)) continue;
      if (cycleId !== null && (name2 === cycleId || allComputeIds.has(name2))) {
        fail("CYCLE_DETECTED", path2, `Computation "${cycleId}" references "${name2}" before it is defined (self-reference or cycle)`);
      }
      fail("UNKNOWN_VARIABLE", path2, `Unknown variable "${name2}" in ${fieldLabel}`, availableHint());
    }
  };
  const controls2 = spec.controls ?? [];
  controls2.forEach((control, index) => {
    const base = `/controls/${index}`;
    const id2 = validateId(control.id, `${base}/id`);
    if (Object.prototype.hasOwnProperty.call(variables, id2)) {
      fail("DUPLICATE_VARIABLE", `${base}/id`, `Variable "${id2}" is defined more than once`);
    }
    const type2 = control.type;
    if (type2 !== "slider" && type2 !== "knob" && type2 !== "switch" && type2 !== "select" && type2 !== "joystick2d") {
      fail("INVALID_CONTROL_TYPE", `${base}/type`, `Unsupported control type "${String(type2)}"`, "Supported types: slider, knob, switch, select, joystick2d");
    }
    const label = control.label ?? id2;
    const rawDefault = control.default !== void 0 ? control.default : control.value;
    const common2 = { label };
    if (control.precision !== void 0) {
      if (typeof control.precision !== "number" || !Number.isFinite(control.precision)) {
        fail("INVALID_CONTROL", `${base}/precision`, "precision must be a finite number");
      }
      common2.precision = control.precision;
    }
    if (control.unit !== void 0) {
      if (typeof control.unit !== "string") fail("INVALID_CONTROL", `${base}/unit`, "unit must be a string");
      common2.unit = control.unit;
    }
    let variable;
    let props;
    let controlBindings;
    if (type2 === "slider" || type2 === "knob") {
      const min = control.min;
      const max = control.max;
      const step = control.step;
      for (const [key, val] of [["min", min], ["max", max], ["step", step]]) {
        if (val !== void 0 && (typeof val !== "number" || !Number.isFinite(val))) {
          fail("INVALID_CONTROL", `${base}/${key}`, `${key} must be a finite number`);
        }
      }
      let value;
      if (rawDefault !== void 0) {
        if (typeof rawDefault !== "number" || !Number.isFinite(rawDefault)) {
          fail("INVALID_CONTROL_DEFAULT", `${base}/default`, `${type2} default must be a finite number`);
        }
        value = rawDefault;
      } else if (min !== void 0) {
        value = min;
        warnings.push({
          code: "CONTROL_DEFAULT_FALLBACK",
          severity: "warning",
          path: `${base}/default`,
          message: `Control "${id2}" has no default; falling back to min (${min})`
        });
      } else {
        value = 0;
        warnings.push({
          code: "CONTROL_DEFAULT_FALLBACK",
          severity: "warning",
          path: `${base}/default`,
          message: `Control "${id2}" has no default; falling back to 0`
        });
      }
      variable = { type: "number", value };
      if (min !== void 0) variable.min = min;
      if (max !== void 0) variable.max = max;
      if (step !== void 0) variable.step = step;
      props = { ...common2, value };
      if (min !== void 0) props.min = min;
      if (max !== void 0) props.max = max;
      if (step !== void 0) props.step = step;
      controlBindings = { value: id2 };
    } else if (type2 === "switch") {
      let value;
      if (rawDefault === void 0) value = false;
      else if (typeof rawDefault !== "boolean") fail("INVALID_CONTROL_DEFAULT", `${base}/default`, "switch default must be a boolean");
      else value = rawDefault;
      variable = { type: "boolean", value };
      props = { ...common2, checked: value };
      controlBindings = { checked: id2 };
    } else if (type2 === "select") {
      if (!Array.isArray(control.options) || control.options.length === 0) {
        fail("INVALID_OPTIONS", `${base}/options`, "select control requires a non-empty options array");
      }
      if (!control.options.every((o) => typeof o === "string")) {
        fail("INVALID_OPTIONS", `${base}/options`, "select options must be strings");
      }
      const options = control.options;
      let value;
      if (rawDefault === void 0) value = options[0];
      else if (typeof rawDefault !== "string") fail("INVALID_CONTROL_DEFAULT", `${base}/default`, "select default must be a string");
      else value = rawDefault;
      if (!options.includes(value)) {
        fail("INVALID_CONTROL_DEFAULT", `${base}/default`, `select default "${value}" is not one of the options`);
      }
      variable = { type: "string", value };
      props = { ...common2, options, value };
      controlBindings = { value: id2 };
    } else {
      let value;
      if (rawDefault === void 0) value = [0, 0];
      else if (Array.isArray(rawDefault) && rawDefault.length === 2 && rawDefault.every((v) => typeof v === "number" && Number.isFinite(v))) {
        value = [rawDefault[0], rawDefault[1]];
      } else {
        fail("INVALID_CONTROL_DEFAULT", `${base}/default`, "joystick2d default must be [x, y] finite numbers");
      }
      variable = { type: "vector2", value: [value[0], value[1]] };
      props = { ...common2, value: [value[0], value[1]] };
      controlBindings = { value: id2 };
    }
    variables[id2] = variable;
    origins.set(id2, "control");
    known.add(id2);
    nodeIds.add(id2);
    const node = {
      id: id2,
      type: `control.${type2}`,
      kind: "control",
      label,
      props,
      bindings: controlBindings,
      measure: { kind: "control", variant: type2, label }
    };
    if (control.group !== void 0) node.group = control.group;
    nodes2.push(node);
    bindings[id2] = controlBindings;
  });
  const computeList = spec.compute ?? [];
  computeList.forEach((compute2, index) => {
    const base = `/compute/${index}`;
    const id2 = validateId(compute2.id, `${base}/id`);
    if (Object.prototype.hasOwnProperty.call(variables, id2)) {
      fail("DUPLICATE_VARIABLE", `${base}/id`, `Variable "${id2}" is defined more than once`);
    }
    if (compute2.type === "recurrence") {
      const initialRaw = compute2.initial;
      if (typeof initialRaw === "number") {
        if (!Number.isFinite(initialRaw)) fail("INVALID_COMPUTE", `${base}/initial`, "recurrence initial must be a finite number");
      } else if (typeof initialRaw === "string") {
        const ast = parseOrFail(initialRaw, `${base}/initial`);
        checkExpression(ast, /* @__PURE__ */ new Set(), `${base}/initial`, id2, "initial");
      } else {
        fail("INVALID_COMPUTE", `${base}/initial`, "recurrence initial must be a number or expression string");
      }
      if (typeof compute2.update !== "string") {
        fail("INVALID_COMPUTE", `${base}/update`, "recurrence update must be an expression string");
      }
      const updateAst = parseOrFail(compute2.update, `${base}/update`);
      checkExpression(updateAst, /* @__PURE__ */ new Set(["x"]), `${base}/update`, id2, "update");
      let iterationsJson;
      if (typeof compute2.iterations === "number") {
        if (!Number.isFinite(compute2.iterations)) fail("INVALID_COMPUTE", `${base}/iterations`, "iterations must be a finite number");
        const n = Math.round(compute2.iterations);
        if (n < 1 || n > maxIterations) {
          fail("ITERATION_LIMIT", `${base}/iterations`, `iterations must be between 1 and ${maxIterations} (got ${n})`);
        }
        iterationsJson = compute2.iterations;
      } else if (typeof compute2.iterations === "string") {
        const ast = parseOrFail(compute2.iterations, `${base}/iterations`);
        if (ast.kind === "lit" && typeof ast.value === "number") {
          const n = Math.round(ast.value);
          if (n < 1 || n > maxIterations) {
            fail("ITERATION_LIMIT", `${base}/iterations`, `iterations must be between 1 and ${maxIterations} (got ${n})`);
          }
        }
        checkExpression(ast, /* @__PURE__ */ new Set(), `${base}/iterations`, id2, "iterations");
        iterationsJson = compute2.iterations;
      } else {
        fail("INVALID_COMPUTE", `${base}/iterations`, "iterations must be a number or variable/expression string");
      }
      const compId = `cmp_${id2}`;
      computations[compId] = {
        id: compId,
        op: "dynamics.recurrence",
        inputs: { initial: initialRaw, update: compute2.update, iterations: iterationsJson },
        outputs: [id2]
      };
      variables[id2] = { type: "array", value: [] };
      origins.set(id2, "recurrence");
      known.add(id2);
    } else if (compute2.type === "expression") {
      if (typeof compute2.expression !== "string") {
        fail("INVALID_COMPUTE", `${base}/expression`, "expression compute requires an expression string");
      }
      const bind = {};
      const locals = /* @__PURE__ */ new Set();
      if (compute2.bind !== void 0) {
        if (typeof compute2.bind !== "object" || compute2.bind === null || Array.isArray(compute2.bind)) {
          fail("INVALID_COMPUTE", `${base}/bind`, "bind must be an object");
        }
        for (const [key, raw] of Object.entries(compute2.bind)) {
          if (!LOCAL_NAME_PATTERN.test(key) || FORBIDDEN_LOCAL_NAMES.has(key)) {
            fail("INVALID_BIND", `${base}/bind/${key}`, `Invalid binding name "${key}"`);
          }
          locals.add(key);
          if (typeof raw === "number") {
            if (!Number.isFinite(raw)) fail("INVALID_BIND", `${base}/bind/${key}`, "binding value must be finite");
          } else if (typeof raw === "string") {
            const ast2 = parseOrFail(raw, `${base}/bind/${key}`);
            checkExpression(ast2, /* @__PURE__ */ new Set(), `${base}/bind/${key}`, id2, `bind "${key}"`);
          } else {
            fail("INVALID_BIND", `${base}/bind/${key}`, "binding value must be a number or expression string");
          }
          bind[key] = raw;
        }
      }
      const ast = parseOrFail(compute2.expression, `${base}/expression`);
      checkExpression(ast, locals, `${base}/expression`, id2, "expression");
      const inputs = { expression: compute2.expression };
      if (compute2.bind !== void 0) inputs.bind = bind;
      const compId = `cmp_${id2}`;
      computations[compId] = { id: compId, op: "dynamics.expression", inputs, outputs: [id2] };
      variables[id2] = { type: "number", value: 0 };
      origins.set(id2, "expression");
      known.add(id2);
    } else if (compute2.type === "series") {
      if (typeof compute2.source !== "string") {
        fail("INVALID_COMPUTE", `${base}/source`, "series source must be a variable name");
      }
      if (!known.has(compute2.source) || !isArrayOrigin(origins.get(compute2.source))) {
        fail("INVALID_SOURCE", `${base}/source`, `series source "${compute2.source}" must be a known compute output array`, arrayHint());
      }
      if (typeof compute2.expression !== "string") {
        fail("INVALID_COMPUTE", `${base}/expression`, "series compute requires an expression string");
      }
      const variable = compute2.variable ?? "x";
      if (typeof variable !== "string" || !LOCAL_NAME_PATTERN.test(variable) || FORBIDDEN_LOCAL_NAMES.has(variable)) {
        fail("INVALID_VARIABLE", `${base}/variable`, `Invalid variable name "${String(variable)}"`);
      }
      const ast = parseOrFail(compute2.expression, `${base}/expression`);
      checkExpression(ast, /* @__PURE__ */ new Set([variable]), `${base}/expression`, id2, "expression");
      const compId = `cmp_${id2}`;
      computations[compId] = {
        id: compId,
        op: "dynamics.series",
        inputs: { source: compute2.source, expression: compute2.expression, variable },
        outputs: [id2]
      };
      variables[id2] = { type: "array", value: [] };
      origins.set(id2, "series");
      known.add(id2);
    } else if (compute2.type === "sample") {
      if (typeof compute2.expression !== "string") {
        fail("INVALID_COMPUTE", `${base}/expression`, "sample compute requires an expression string");
      }
      const variable = compute2.variable ?? "x";
      if (typeof variable !== "string" || !LOCAL_NAME_PATTERN.test(variable) || FORBIDDEN_LOCAL_NAMES.has(variable)) {
        fail("INVALID_VARIABLE", `${base}/variable`, `Invalid variable name "${String(variable)}"`);
      }
      const ast = parseOrFail(compute2.expression, `${base}/expression`);
      checkExpression(ast, /* @__PURE__ */ new Set([variable]), `${base}/expression`, id2, "expression");
      const domain2 = compute2.domain;
      if (!Array.isArray(domain2) || domain2.length !== 2 || typeof domain2[0] !== "number" || typeof domain2[1] !== "number" || !Number.isFinite(domain2[0]) || !Number.isFinite(domain2[1])) {
        fail("INVALID_DOMAIN", `${base}/domain`, "sample domain must be [a, b] finite numbers");
      }
      if (!(domain2[0] < domain2[1])) {
        fail("INVALID_DOMAIN", `${base}/domain`, `sample domain must satisfy a < b (got [${domain2[0]}, ${domain2[1]}])`);
      }
      const samplesRaw = compute2.samples ?? DEFAULT_SAMPLE_COUNT;
      if (typeof samplesRaw !== "number" || !Number.isFinite(samplesRaw)) {
        fail("INVALID_SAMPLES", `${base}/samples`, "samples must be a finite number");
      }
      const samples = Math.round(samplesRaw);
      if (samples < 2 || samples > maxSamples) {
        fail("SAMPLE_LIMIT", `${base}/samples`, `samples must be between 2 and ${maxSamples} (got ${samples})`);
      }
      const compId = `cmp_${id2}`;
      computations[compId] = {
        id: compId,
        op: "dynamics.sample",
        inputs: { expression: compute2.expression, variable, domain: [domain2[0], domain2[1]], samples },
        outputs: [id2]
      };
      variables[id2] = { type: "array", value: [] };
      origins.set(id2, "sample");
      known.add(id2);
    } else {
      fail("INVALID_COMPUTE_TYPE", `${base}/type`, `Unsupported compute type "${String(compute2.type)}"`);
    }
  });
  const views2 = spec.views ?? [];
  views2.forEach((view, index) => {
    var _a3, _b3;
    const base = `/views/${index}`;
    const id2 = validateId(view.id, `${base}/id`);
    if (nodeIds.has(id2)) {
      fail("DUPLICATE_NODE", `${base}/id`, `Node id "${id2}" is already used by another control or view`);
    }
    nodeIds.add(id2);
    const label = view.label ?? id2;
    if (view.type === "vector_diagram") {
      if (!validateVectorScene(view.scene)) {
        const err2 = (_a3 = validateVectorScene.errors) == null ? void 0 : _a3[0];
        fail("INVALID_VECTOR_SCENE", `${base}/scene${(err2 == null ? void 0 : err2.instancePath) ?? ""}`, (err2 == null ? void 0 : err2.message) ?? "Invalid vector scene");
      }
      const scale = Math.min(1, 900 / view.scene.width, 1200 / view.scene.height);
      const vectorBindings = {};
      if (view.weightsFrom !== void 0) {
        const chart = views2.find((v) => v.id === view.weightsFrom);
        if (!chart || chart.type !== "category_chart" || !Array.isArray(chart.values)) {
          fail("INVALID_VIEW", base + "/weightsFrom", "Expected a category_chart ID");
        }
        if (view.scene.elements.some((e) => e.weightIndex !== void 0 && e.weightIndex >= chart.values.length)) {
          fail("INVALID_VIEW", base + "/scene/elements", "Line weight index exceeds the category count");
        }
        vectorBindings.weights = chart.id + "__values";
      }
      const node = {
        id: id2,
        type: "diagram.vector",
        kind: "view",
        label,
        props: { label, scene: view.scene },
        bindings: vectorBindings,
        measure: { kind: "view", variant: "vector_diagram", label },
        size: { width: Math.max(100, Math.round(view.scene.width * scale)), height: Math.max(60, Math.round(view.scene.height * scale)) }
      };
      if (view.group !== void 0) node.group = view.group;
      nodes2.push(node);
      bindings[id2] = vectorBindings;
    } else if (view.type === "text_block" || view.type === "math_block") {
      if (typeof view.text !== "string" || !view.text.trim() || view.text.length > 12e3)
        fail("INVALID_VIEW", `${base}/text`, "Text and math blocks require 1–12000 characters");
      const math = view.type === "math_block";
      const node = {
        id: id2,
        type: math ? "rich.latex" : "rich.markdown",
        kind: "view",
        label,
        props: math ? { label, tex: view.text, displayMode: true } : { label, markdown: view.text },
        bindings: {},
        measure: { kind: "view", variant: view.type, label },
        size: { width: 720, height: math ? 90 : Math.min(1e3, 48 + Math.ceil(view.text.length / 65) * 24 + (((_b3 = view.text.match(/\n/g)) == null ? void 0 : _b3.length) ?? 0) * 20) }
      };
      if (view.group !== void 0) node.group = view.group;
      nodes2.push(node);
      bindings[id2] = {};
    } else if (view.type === "function_plot") {
      const variable = view.variable ?? "x";
      if (typeof variable !== "string" || !LOCAL_NAME_PATTERN.test(variable) || FORBIDDEN_LOCAL_NAMES.has(variable)) {
        fail("INVALID_VARIABLE", `${base}/variable`, `Invalid variable name "${String(variable)}"`);
      }
      if (typeof view.expression !== "string") {
        fail("INVALID_VIEW", `${base}/expression`, "function_plot requires an expression string");
      }
      const ast = parseOrFail(view.expression, `${base}/expression`);
      checkExpression(ast, /* @__PURE__ */ new Set([variable, ...Object.keys(variables).filter((key) => variables[key].type === "number")]), `${base}/expression`, null, "expression");
      let xMin = -5;
      let xMax = 5;
      if (view.domain !== void 0) {
        const domain2 = view.domain;
        if (!Array.isArray(domain2) || domain2.length !== 2 || typeof domain2[0] !== "number" || typeof domain2[1] !== "number" || !Number.isFinite(domain2[0]) || !Number.isFinite(domain2[1])) {
          fail("INVALID_DOMAIN", `${base}/domain`, "function_plot domain must be [xMin, xMax] finite numbers");
        }
        if (!(domain2[0] < domain2[1])) {
          fail("INVALID_DOMAIN", `${base}/domain`, `function_plot domain must satisfy xMin < xMax (got [${domain2[0]}, ${domain2[1]}])`);
        }
        xMin = domain2[0];
        xMax = domain2[1];
      }
      if (view.overlay !== void 0) {
        if (!known.has(view.overlay) || !isArrayOrigin(origins.get(view.overlay))) {
          fail("INVALID_OVERLAY", `${base}/overlay`, `overlay "${view.overlay}" must be a known array variable`, arrayHint());
        }
      }
      const props = { label, expression: view.expression, variable, xMin, xMax };
      if (view.overlay !== void 0) props.overlay = view.overlay;
      const viewBindings = {};
      const node = {
        id: id2,
        type: "math.function2d",
        kind: "view",
        label,
        props,
        bindings: viewBindings,
        measure: { kind: "view", variant: "function_plot", label }
      };
      if (view.group !== void 0) node.group = view.group;
      nodes2.push(node);
      bindings[id2] = viewBindings;
    } else if (view.type === "category_chart") {
      if (!Array.isArray(view.labels) || !Array.isArray(view.values) || view.labels.length < 2 || view.labels.length > 200 || view.labels.length !== view.values.length || !view.labels.every((v) => typeof v === "string" && v.trim().length > 0) || new Set(view.labels).size !== view.labels.length) {
        fail("INVALID_VIEW", base, "category_chart requires 2–200 unique labels and the same number of value expressions");
      }
      view.values.forEach((value, i) => {
        const path2 = `${base}/values/${i}`;
        checkExpression(parseOrFail(value, path2), /* @__PURE__ */ new Set(), path2, null, "category value");
      });
      const seriesVar = `${id2}__values`;
      const compId = `cmp_${id2}__values`;
      if (Object.prototype.hasOwnProperty.call(variables, seriesVar) || allComputeIds.has(seriesVar)) {
        fail("DUPLICATE_VARIABLE", `${base}/id`, `Synthesized variable "${seriesVar}" collides with an existing variable`);
      }
      variables[seriesVar] = { type: "array", value: [] };
      origins.set(seriesVar, "series");
      known.add(seriesVar);
      computations[compId] = {
        id: compId,
        op: "math.expression",
        inputs: { expression: "[" + view.values.map((v) => `(${v})`).join(",") + "]" },
        outputs: [seriesVar]
      };
      const viewBindings = { data: seriesVar };
      const chartType = view.style === "bar" ? "display.bar" : "display.line";
      const node = {
        id: id2,
        type: chartType,
        kind: "view",
        label,
        props: { label, x: "x", y: "y", categoryLabels: view.labels },
        bindings: viewBindings,
        measure: { kind: "view", variant: "line_chart", label }
      };
      if (view.group !== void 0) node.group = view.group;
      nodes2.push(node);
      bindings[id2] = viewBindings;
    } else if (view.type === "line_chart") {
      if (typeof view.data !== "string") {
        fail("INVALID_VIEW", `${base}/data`, "line_chart requires a data variable name");
      }
      if (!known.has(view.data)) {
        fail("UNKNOWN_VARIABLE", `${base}/data`, `Unknown data variable "${view.data}"`, availableHint());
      }
      const dataOrigin = origins.get(view.data);
      if (!isArrayOrigin(dataOrigin)) {
        fail("INVALID_DATA", `${base}/data`, `line_chart data "${view.data}" must be an array variable produced by recurrence, series or sample`, arrayHint());
      }
      if (typeof view.y !== "string" || view.y.trim() === "") {
        fail("INVALID_VIEW", `${base}/y`, "line_chart requires a y expression or field name string");
      }
      if (view.x !== void 0 && typeof view.x !== "string") {
        fail("INVALID_VIEW", `${base}/x`, "line_chart x field must be a string");
      }
      let seriesVar;
      let propsX;
      let propsY;
      if (dataOrigin === "recurrence") {
        const yAst = parseOrFail(view.y, `${base}/y`);
        checkExpression(yAst, /* @__PURE__ */ new Set(["x"]), `${base}/y`, null, "y");
        seriesVar = `${id2}__series`;
        const compId = `cmp_${id2}__series`;
        if (Object.prototype.hasOwnProperty.call(variables, seriesVar)) {
          fail("DUPLICATE_VARIABLE", `${base}/id`, `Synthesized variable "${seriesVar}" collides with an existing variable`);
        }
        variables[seriesVar] = { type: "array", value: [] };
        origins.set(seriesVar, "series");
        known.add(seriesVar);
        computations[compId] = {
          id: compId,
          op: "dynamics.series",
          inputs: { source: view.data, expression: view.y, variable: "x" },
          outputs: [seriesVar]
        };
        propsX = "x";
        propsY = "y";
      } else {
        seriesVar = view.data;
        propsX = view.x ?? "x";
        propsY = view.y;
      }
      const props = { label, x: propsX, y: propsY };
      const viewBindings = { data: seriesVar };
      const node = {
        id: id2,
        type: "display.line",
        kind: "view",
        label,
        props,
        bindings: viewBindings,
        measure: { kind: "view", variant: "line_chart", label }
      };
      if (view.group !== void 0) node.group = view.group;
      nodes2.push(node);
      bindings[id2] = viewBindings;
    } else if (view.type === "metric") {
      if (typeof view.value !== "string" || view.value.trim() === "") {
        fail("INVALID_VIEW", `${base}/value`, "metric requires a value expression string");
      }
      let valueVar;
      if (LOCAL_NAME_PATTERN.test(view.value) && known.has(view.value)) {
        valueVar = view.value;
      } else {
        const ast = parseOrFail(view.value, `${base}/value`);
        checkExpression(ast, /* @__PURE__ */ new Set(), `${base}/value`, null, "value");
        valueVar = `${id2}__value`;
        const compId = `cmp_${id2}__value`;
        if (Object.prototype.hasOwnProperty.call(variables, valueVar)) {
          fail("DUPLICATE_VARIABLE", `${base}/id`, `Synthesized variable "${valueVar}" collides with an existing variable`);
        }
        variables[valueVar] = { type: "number", value: 0 };
        origins.set(valueVar, "expression");
        known.add(valueVar);
        computations[compId] = {
          id: compId,
          op: "dynamics.expression",
          inputs: { expression: view.value },
          outputs: [valueVar]
        };
      }
      const precision = view.precision ?? 4;
      if (typeof precision !== "number" || !Number.isFinite(precision)) {
        fail("INVALID_VIEW", `${base}/precision`, "precision must be a finite number");
      }
      const props = { label, precision };
      if (view.unit !== void 0) props.unit = view.unit;
      const viewBindings = { value: valueVar };
      const node = {
        id: id2,
        type: "display.metric",
        kind: "view",
        label,
        props,
        bindings: viewBindings,
        measure: { kind: "metric", variant: "metric", label }
      };
      if (view.group !== void 0) node.group = view.group;
      nodes2.push(node);
      bindings[id2] = viewBindings;
    } else {
      fail("INVALID_VIEW_TYPE", `${base}/type`, `Unsupported view type "${String(view.type)}"`);
    }
  });
  return { nodes: nodes2, variables, computations, bindings, edges: [], warnings };
}
const round2 = (n) => Math.round(n * 100) / 100;
function toDiagnostic(code2, path2, message, hint) {
  return { code: code2, severity: "error", path: path2, message, ...hint ? { hint } : {} };
}
function dynamicNodeToPlanned(spec) {
  const measure = {
    ...spec.measure,
    ...spec.size ? { width: spec.size.width, height: spec.size.height, sizing: "fixed" } : {}
  };
  return {
    id: spec.id,
    type: spec.type,
    kind: spec.kind,
    ...spec.group ? { group: spec.group } : {},
    locked: false,
    order: spec.kind === "control" ? 0 : 1,
    measure,
    props: spec.props,
    bindings: spec.bindings,
    ...spec.size ? { fixedSize: spec.size } : {}
  };
}
function measurePlanned(node) {
  if (node.fixedSize) return Promise.resolve({ width: Math.ceil(node.fixedSize.width), height: Math.ceil(node.fixedSize.height) });
  const spec = node.measure;
  if (spec.sizing === "fixed" && spec.width && spec.height) {
    return Promise.resolve({ width: Math.ceil(spec.width), height: Math.ceil(spec.height) });
  }
  return measureNode(spec).then((size) => ({
    width: Math.ceil(Math.max(1, size.width)),
    height: Math.ceil(Math.max(1, size.height))
  }));
}
function edgeProps(label, route) {
  const props = {};
  if (label) props.label = label;
  if (route) props.route = route;
  return props;
}
async function compileIntent(input, options = {}) {
  const totalStart = Date.now();
  const limits = options.limits ?? {};
  const { value, bytes } = parseIntentInput(input, limits);
  const intent = validateIntent(normalizeIntent(value), limits);
  if (options.documentId !== void 0 && !ID_PATTERN.test(options.documentId)) {
    throw new IntentError(`Invalid documentId "${options.documentId}"`, [toDiagnostic("INVALID_DOCUMENT_ID", "/documentId", `documentId must match ${ID_PATTERN.source}`)]);
  }
  const hasDynamics = intent.controls.length > 0 || intent.compute.length > 0 || intent.views.length > 0;
  const dynamics = hasDynamics ? lowerDynamics({ controls: intent.controls, compute: intent.compute, views: intent.views, limits }) : { nodes: [], variables: {}, computations: {}, warnings: [] };
  const warnings = [...dynamics.warnings];
  const planned = [];
  const seenNodeIds = /* @__PURE__ */ new Set();
  const groupIds = new Set(intent.groups.map((g) => g.id));
  for (const g of intent.groups) {
    if (seenNodeIds.has(g.id)) throw new IntentError(`Group id "${g.id}" collides with another node id`, [toDiagnostic("INTENT_DUPLICATE_ID", `/groups/${g.id}`, `Group id "${g.id}" collides with another node id`)]);
    seenNodeIds.add(g.id);
  }
  for (const n of intent.nodes) {
    const fixed = n.width !== void 0 && n.height !== void 0;
    planned.push({
      id: n.id,
      type: n.kind === "text" ? "primitive.text" : "primitive.rect",
      kind: "node",
      ...n.group ? { group: n.group } : {},
      locked: n.locked,
      ...n.x !== void 0 && n.y !== void 0 ? { position: { x: n.x, y: n.y } } : {},
      order: 2,
      measure: {
        kind: "node",
        variant: n.kind === "text" ? "text" : "card",
        label: n.label,
        ...n.description ? { description: n.description } : {},
        ...fixed ? { width: n.width, height: n.height, sizing: "fixed" } : {}
      },
      props: n.kind === "text" ? { label: n.label, text: n.label, fontSize: 14, align: "left", bold: false } : { label: n.label, ...n.description ? { description: n.description } : {} },
      bindings: {},
      ...fixed ? { fixedSize: { width: n.width, height: n.height } } : { autoSize: true }
    });
  }
  for (const dn of dynamics.nodes) {
    if (seenNodeIds.has(dn.id)) {
      throw new IntentError(`Dynamic node id "${dn.id}" collides with an existing node or group id`, [toDiagnostic("INTENT_DUPLICATE_ID", `/nodes/${dn.id}`, `Node id "${dn.id}" collides with an existing node, control, view or group id`)]);
    }
    if (dn.group && !groupIds.has(dn.group)) {
      throw new IntentError(`Node "${dn.id}" references unknown group "${dn.group}"`, [toDiagnostic("INTENT_DANGLING_REF", `/nodes/${dn.id}/group`, `Group "${dn.group}" does not exist`)]);
    }
    seenNodeIds.add(dn.id);
    planned.push(dynamicNodeToPlanned(dn));
  }
  const measureStart = Date.now();
  const sizes = await Promise.all(planned.map(measurePlanned));
  const sizeById = /* @__PURE__ */ new Map();
  planned.forEach((n, i) => sizeById.set(n.id, sizes[i]));
  const groupSizes = await Promise.all(intent.groups.map((g) => measureNode({ kind: "group", label: g.label, variant: "group" })));
  const groupSizeById = /* @__PURE__ */ new Map();
  intent.groups.forEach((g, i) => groupSizeById.set(g.id, groupSizes[i]));
  const measureMs = Date.now() - measureStart;
  const layoutStart = Date.now();
  const direction2 = intent.layout.direction;
  const layoutNodes = planned.map((n) => ({
    id: n.id,
    size: sizeById.get(n.id),
    ...n.group ? { group: n.group } : {},
    locked: n.locked,
    ...n.position ? { position: n.position } : {},
    order: n.order,
    kind: n.kind
  }));
  const layoutResult = await layoutGraph({
    direction: direction2,
    nodes: layoutNodes,
    groups: intent.groups.map((g) => ({ id: g.id, label: g.label, ...g.parent ? { parent: g.parent } : {} })),
    edges: intent.edges.map((e) => ({ id: e.id, from: e.from, to: e.to })),
    ...intent.layout.nodeGap !== void 0 || intent.layout.groupGap !== void 0 ? { spacing: { ...intent.layout.nodeGap !== void 0 ? { node: intent.layout.nodeGap } : {}, ...intent.layout.groupGap !== void 0 ? { group: intent.layout.groupGap } : {} } } : {},
    columns: intent.layout.columns
  });
  for (const g of intent.groups) {
    const rect = layoutResult.groups[g.id];
    if (!rect) continue;
    const labelSize = groupSizeById.get(g.id);
    rect.width = Math.max(rect.width, labelSize.width + 24);
    rect.height = Math.max(rect.height, labelSize.height + 8);
  }
  warnings.push(...layoutResult.warnings);
  const layoutMs = Date.now() - layoutStart;
  const routeStart = Date.now();
  const routeNodes = planned.map((n) => ({ id: n.id, rect: layoutResult.nodes[n.id], ...n.group ? { group: n.group } : {} })).filter((n) => Boolean(n.rect)).map((n) => ({ id: n.id, rect: { x: n.rect.x, y: n.rect.y, width: n.rect.width, height: n.rect.height }, ...n.group ? { group: n.group } : {} }));
  const routeResult = routeEdges({
    nodes: routeNodes,
    edges: intent.edges.map((e) => ({
      id: e.id,
      source: { nodeId: e.from, portId: "out" },
      target: { nodeId: e.to, portId: "in" },
      kind: e.kind
    })),
    clearance: 8,
    groupIds: intent.groups.map((g) => g.id)
  });
  warnings.push(...routeResult.warnings);
  const routeMs = Date.now() - routeStart;
  const docId = options.documentId ?? `doc-${Math.random().toString(36).slice(2, 12)}`;
  const now = options.now ?? (/* @__PURE__ */ new Date()).toISOString();
  const doc = createEmptyDocument(intent.title, docId);
  doc.metadata = { createdAt: now, updatedAt: now, ...intent.description ? { description: intent.description } : {} };
  doc.theme = { preset: intent.theme, overrides: {} };
  for (const g of intent.groups) {
    const rect = layoutResult.groups[g.id];
    if (!rect) continue;
    const node = {
      id: g.id,
      type: "primitive.group",
      componentVersion: 1,
      parentId: null,
      transform: { x: round2(rect.x), y: round2(rect.y), width: round2(Math.max(1, rect.width)), height: round2(Math.max(1, rect.height)), rotation: 0 },
      z: 0,
      locked: false,
      hidden: false,
      props: { label: g.label },
      style: {},
      bindings: {},
      sourceIds: []
    };
    doc.nodes[node.id] = node;
  }
  for (const n of planned) {
    const rect = layoutResult.nodes[n.id];
    if (!rect) continue;
    const node = {
      id: n.id,
      type: n.type,
      componentVersion: 1,
      parentId: null,
      transform: { x: round2(rect.x), y: round2(rect.y), width: round2(Math.max(1, rect.width)), height: round2(Math.max(1, rect.height)), rotation: 0 },
      z: 10,
      locked: n.locked,
      hidden: false,
      props: n.props,
      style: n.autoSize ? { autoSize: true } : {},
      bindings: n.bindings,
      sourceIds: []
    };
    doc.nodes[node.id] = node;
  }
  for (const e of intent.edges) {
    const routed = routeResult.edges[e.id];
    let routeProp;
    if (routed && routed.points.length >= 2) {
      routeProp = {
        points: routed.points.map((p) => [round2(p.x), round2(p.y)]),
        sourceSide: routed.sourceSide,
        targetSide: routed.targetSide,
        routed: routed.routed
      };
    }
    const edge = {
      id: e.id,
      source: { nodeId: e.from, portId: "out" },
      target: { nodeId: e.to, portId: "in" },
      kind: e.kind === "data" ? "data" : "visual",
      props: edgeProps(e.label, routeProp)
    };
    doc.edges[edge.id] = edge;
  }
  doc.variables = dynamics.variables;
  doc.computations = dynamics.computations;
  if (Object.keys(doc.computations).length > 0) {
    const recomputed = recomputeDocument(doc, { budgetMs: 2e3 });
    const errs = Object.entries(recomputed.errors);
    if (errs.length) {
      const diagnostics = errs.map(([cid, message]) => toDiagnostic("COMPUTE_ERROR", `/compute/${cid}`, message, "Check expressions, control ranges and iteration/sample limits."));
      throw new IntentError(`Initial computation failed: ${errs[0][1]}`, diagnostics, "COMPUTE_ERROR");
    }
    doc.variables = recomputed.document.variables;
  }
  const validation2 = validateDocument(doc);
  if (!validation2.valid) {
    const diagnostics = validation2.errors.map((issue) => toDiagnostic("RCP_INVALID", issue.path, issue.message));
    throw new IntentError(`Compiled document failed RCP validation: ${validation2.errors[0].message}`, diagnostics, "RCP_INVALID");
  }
  const stats = {
    inputBytes: bytes,
    dslNodes: intent.nodes.length,
    dslEdges: intent.edges.length,
    dslGroups: intent.groups.length,
    nodeCount: Object.keys(doc.nodes).length,
    edgeCount: Object.keys(doc.edges).length,
    groupCount: intent.groups.length,
    controlCount: dynamics.nodes.filter((n) => n.kind === "control").length,
    viewCount: dynamics.nodes.filter((n) => n.kind === "view").length,
    variableCount: Object.keys(doc.variables).length,
    computationCount: Object.keys(doc.computations).length,
    measureMs,
    layoutMs,
    routeMs,
    totalMs: Date.now() - totalStart,
    direction: direction2
  };
  return { document: doc, warnings, stats };
}
function str(v, fallback) {
  return typeof v === "string" ? v : fallback;
}
function num(v, fallback) {
  return typeof v === "number" && Number.isFinite(v) ? v : fallback;
}
const validationOptions = { getPorts };
const CANVAS_TOOLS = [
  {
    name: "canvas_create",
    description: "Create a new Rivulet Canvas document. Returns its canonical documentId, revision and suggested presentation.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["title"],
      properties: {
        title: { type: "string", minLength: 1, maxLength: 512 },
        document: { type: ["string", "object"], description: "Optional RCP YAML/JSON text or object to initialize from" },
        presentation: { enum: ["inline", "workspace"], description: "Suggested presentation; user preference always wins" }
      }
    },
    outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" }, data: {}, error: { type: "object" } } },
    async execute(args, ctx) {
      const title2 = str(args.title, "Untitled canvas");
      let doc;
      if (args.document !== void 0) {
        const raw = typeof args.document === "string" ? args.document : canonicalJson(args.document);
        const parsed = parseAndValidateImport(raw, validationOptions);
        doc = recomputeDocument(parsed.document).document;
        doc.id = createEmptyDocument(title2).id;
        doc.title = title2;
        doc.revision = 0;
      } else {
        doc = createEmptyDocument(title2);
      }
      const existing = ctx.engine.readSync(doc.id);
      if (existing) throw new CanvasToolError("ID_COLLISION", `Document "${doc.id}" already exists`, false, { documentId: doc.id });
      await ctx.engine.putInitial(doc);
      return { id: doc.id, revision: doc.revision, presentation: args.presentation === "inline" ? "inline" : "workspace", title: doc.title };
    }
  },
  {
    name: "canvas_read",
    description: "Read a document snapshot, summary or selected nodes. Pass expectedRevision from the context envelope when analyzing a selection to detect changes. Prefer summary for explanations and nodes with nodeIds for local analysis. A newly created inline canvas is already rendered; do not read the full snapshot just to display it. Never reproduce the snapshot in the final answer.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id", "scope"],
      properties: {
        id: { type: "string", pattern: "^[A-Za-z0-9_-]{1,128}$" },
        scope: { enum: ["summary", "snapshot", "nodes"] },
        nodeIds: { type: "array", items: { type: "string" }, maxItems: 1e4 },
        expectedRevision: { type: "integer", minimum: 0 },
        includeLayout: { type: "boolean" }
      }
    },
    outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" }, data: {}, error: { type: "object" } } },
    async execute(args, ctx) {
      var _a2;
      const id2 = str(args.id, "");
      checkDocumentAccess(ctx, id2);
      const doc = await ctx.engine.read(id2, `agent:${ctx.sessionId}`);
      if (typeof args.expectedRevision === "number" && args.expectedRevision !== doc.revision)
        throw new CanvasToolError("REVISION_CHANGED", "Document changed. Refresh the selection before analysis.", false, { revision: doc.revision });
      const scope2 = str(args.scope, "summary");
      if (scope2 === "snapshot") return { revision: doc.revision, snapshot: doc };
      const includeLayout = args.includeLayout !== false;
      const nodes2 = scope2 === "nodes" ? Object.values(doc.nodes).filter((n) => !args.nodeIds || args.nodeIds.includes(n.id)) : Object.values(doc.nodes);
      return {
        revision: doc.revision,
        title: doc.title,
        summary: {
          nodeCount: Object.keys(doc.nodes).length,
          edgeCount: Object.keys(doc.edges).length,
          variableCount: Object.keys(doc.variables).length,
          computationCount: Object.keys(doc.computations).length,
          annotationCount: Object.keys(doc.annotations).length,
          theme: doc.theme.preset,
          presentationSuggestion: ((_a2 = doc.metadata.description) == null ? void 0 : _a2.includes("inline")) ? "inline" : "workspace",
          nodes: nodes2.slice(0, 500).map((n) => ({
            id: n.id,
            type: n.type,
            label: summarizeNode(n),
            ...includeLayout ? { transform: n.transform } : {},
            bindings: n.bindings,
            locked: n.locked,
            hidden: n.hidden
          })),
          truncated: nodes2.length > 500
        }
      };
    }
  },
  {
    name: "canvas_patch",
    description: "Apply RFC6902 subset operations with optimistic revision check. Sensitive Agent edits return a Ghost Edit preview for user approval.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id", "baseRevision", "operations"],
      properties: {
        id: { type: "string", pattern: "^[A-Za-z0-9_-]{1,128}$" },
        baseRevision: { type: "integer", minimum: 0 },
        operations: { type: "array", minItems: 1, maxItems: 5e3, items: { type: "object" } },
        reason: { type: "string", maxLength: 1e3 }
      }
    },
    outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" }, data: {}, error: { type: "object" } } },
    async execute(args, ctx) {
      const id2 = str(args.id, "");
      checkDocumentAccess(ctx, id2);
      const result = await ctx.engine.commitTransaction({
        documentId: id2,
        baseRevision: num(args.baseRevision, 0),
        actorId: `agent:${ctx.sessionId}`,
        origin: "agent",
        operations: args.operations ?? []
      });
      if (result.status === "committed") return { status: "committed", revision: result.revision, transactionId: result.transactionId };
      if (result.status === "pending") return { status: "pending", previewId: result.previewId, baseRevision: result.baseRevision, reason: result.preview.reason, ghost: result.preview.ghost };
      if (result.status === "conflict") return { status: "conflict", expectedRevision: result.expectedRevision, actualRevision: result.actualRevision, summary: result.summary, retryable: true };
      throw new CanvasToolError(result.code, result.message, false);
    }
  },
  {
    name: "canvas_select",
    description: "Set the current selection for a document and return its revision.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id", "nodeIds"],
      properties: {
        id: { type: "string", pattern: "^[A-Za-z0-9_-]{1,128}$" },
        nodeIds: { type: "array", items: { type: "string" }, maxItems: 1e4 }
      }
    },
    outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" }, data: {}, error: { type: "object" } } },
    async execute(args, ctx) {
      const id2 = str(args.id, "");
      checkDocumentAccess(ctx, id2);
      const doc = await ctx.engine.read(id2, `agent:${ctx.sessionId}`);
      const ids = args.nodeIds ?? [];
      for (const nid of ids) if (!doc.nodes[nid]) throw new CanvasToolError("NODE_NOT_FOUND", `Node "${nid}" does not exist`, false, { nodeId: nid });
      ctx.selection.set(id2, [...ids]);
      ctx.selectionRevision.set(id2, doc.revision);
      const events = ctx.engine.getEvents(id2);
      ctx.selectionCursor.set(id2, events.nextCursor);
      return { selection: [...ids], revision: doc.revision };
    }
  },
  {
    name: "canvas_get_selection",
    description: "Read selected objects plus one-hop boundary relations, variables, annotations and sources bound to the current revision.",
    parameters: { type: "object", additionalProperties: false, required: ["id"], properties: { id: { type: "string" } } },
    outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" }, data: {}, error: { type: "object" } } },
    async execute(args, ctx) {
      const id2 = str(args.id, "");
      checkDocumentAccess(ctx, id2);
      const doc = await ctx.engine.read(id2, `agent:${ctx.sessionId}`);
      const selectedIds = ctx.selection.get(id2) ?? [];
      const sel = new Set(selectedIds);
      const nodes2 = Object.fromEntries(selectedIds.map((nid) => [nid, doc.nodes[nid]]).filter((entry) => Boolean(entry[1])));
      const edges2 = Object.values(doc.edges).filter((e) => sel.has(e.source.nodeId) || sel.has(e.target.nodeId));
      const varNames = new Set(Object.values(nodes2).flatMap((n) => Object.values(n.bindings).map((v) => v.split(".")[0])));
      const computations = Object.values(doc.computations).filter((c) => c.outputs.some((o) => varNames.has(o)));
      for (const c of computations) for (const dep of Object.keys(c.inputs)) if (typeof c.inputs[dep] === "string" && doc.variables[c.inputs[dep]]) varNames.add(c.inputs[dep]);
      const variables = Object.fromEntries([...varNames].filter((v) => doc.variables[v]).map((v) => [v, doc.variables[v]]));
      const annotations = Object.values(doc.annotations).filter((a) => a.targetId && sel.has(a.targetId));
      const sourceIds = new Set(Object.values(nodes2).flatMap((n) => n.sourceIds));
      const sources = Object.fromEntries(Object.entries(doc.sources).filter(([k]) => sourceIds.has(k)));
      const cursor = ctx.selectionCursor.get(id2) ?? 0;
      const since = ctx.engine.getEvents(id2, cursor, 100);
      const selectionRevision = ctx.selectionRevision.get(id2) ?? doc.revision;
      return {
        selectedIds,
        revision: doc.revision,
        selectionRevision,
        stale: doc.revision !== selectionRevision,
        changesSinceSelection: since.events.map((e) => ({ eventId: e.eventId, revision: e.revision, actor: e.actor, kind: e.kind, payload: e.payload })),
        context: { nodes: nodes2, edges: edges2, variables, computations, annotations, sources, boundaryCount: edges2.filter((e) => !(sel.has(e.source.nodeId) && sel.has(e.target.nodeId))).length }
      };
    }
  },
  {
    name: "canvas_get_events",
    description: "Read durable revision/actor events using a cursor. Transient pointer and animation frames are never emitted.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id"],
      properties: {
        id: { type: "string" },
        cursor: { type: "integer", minimum: 0 },
        limit: { type: "integer", minimum: 1, maximum: 500 }
      }
    },
    outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" }, data: {}, error: { type: "object" } } },
    async execute(args, ctx) {
      const id2 = str(args.id, "");
      checkDocumentAccess(ctx, id2);
      const { events, nextCursor } = ctx.engine.getEvents(id2, num(args.cursor, 0), num(args.limit, 100));
      return { events, nextCursor };
    }
  },
  {
    name: "canvas_export",
    description: "Export canonical YAML, JSON, human-readable Markdown or an asset pack for a document or selection.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["id", "format"],
      properties: {
        id: { type: "string" },
        format: { enum: ["yaml", "json", "markdown", "rcanvas"] },
        scope: { enum: ["document", "selection", "context"], description: "Default: document" }
      }
    },
    outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" }, data: {}, error: { type: "object" } } },
    async execute(args, ctx) {
      const id2 = str(args.id, "");
      checkDocumentAccess(ctx, id2);
      const doc = await ctx.engine.read(id2, `agent:${ctx.sessionId}`);
      const scope2 = args.scope === "selection" || args.scope === "context" ? args.scope : "document";
      const payload = buildClipboardPayload(doc, scope2, ctx.selection.get(id2) ?? []);
      const format2 = str(args.format, "yaml");
      if (format2 === "yaml") return { format: format2, scope: scope2, text: serializeYaml(payload.document), boundaryEdges: payload.boundaryEdges };
      if (format2 === "json") return { format: format2, scope: scope2, text: canonicalJson(payload.document), boundaryEdges: payload.boundaryEdges };
      if (format2 === "markdown") return { format: format2, scope: scope2, text: payload["text/plain"], mimeCustom: CANVAS_MIME, boundaryEdges: payload.boundaryEdges };
      const bytes = await packRcanvas(payload.document, []);
      return { format: "rcanvas", scope: scope2, assetReference: `assets/${id2}.rcanvas`, byteLength: bytes.byteLength, note: "ZIP asset pack bytes available from the local bridge" };
    }
  },
  {
    name: "canvas_import",
    description: "Validate and import RCP YAML/JSON or a complete Rivulet share link containing #RCPCTX1:. Pass the exact link as text without fetching it. Default creates a new document ID; explicit merge produces a user-reviewed preview.",
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["text"],
      properties: {
        text: { type: "string", minLength: 1 },
        mode: { enum: ["new", "merge"], description: "Default: new" },
        targetId: { type: "string", description: "Required when mode=merge" }
      }
    },
    outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" }, data: {}, error: { type: "object" } } },
    async execute(args, ctx) {
      const text2 = str(args.text, "");
      const { document, applied } = parseAndValidateImport(text2, validationOptions);
      const recomputed = recomputeDocument(document).document;
      const mode = str(args.mode, "new");
      if (mode === "merge") {
        const targetId = str(args.targetId, "");
        if (!targetId) return { status: "preview", id: null, text: serializeYaml(recomputed), applied, note: "Explicit merge requires targetId; no document was written" };
        checkDocumentAccess(ctx, targetId);
        const target = await ctx.engine.read(targetId, `agent:${ctx.sessionId}`);
        const remapped = remapDocumentIds(recomputed, { newDocumentId: targetId });
        const ops = [];
        for (const [k, v] of Object.entries(remapped.nodes)) ops.push({ op: "add", path: `/nodes/${k}`, value: v });
        for (const [k, v] of Object.entries(remapped.edges)) ops.push({ op: "add", path: `/edges/${k}`, value: v });
        for (const [k, v] of Object.entries(remapped.variables)) ops.push({ op: "add", path: `/variables/${k}`, value: v });
        for (const [k, v] of Object.entries(remapped.computations)) ops.push({ op: "add", path: `/computations/${k}`, value: v });
        for (const [k, v] of Object.entries(remapped.sources)) ops.push({ op: "add", path: `/sources/${k}`, value: v });
        const result = await ctx.engine.commitTransaction({ documentId: targetId, baseRevision: target.revision, actorId: `agent:${ctx.sessionId}`, origin: "agent", operations: ops });
        if (result.status === "pending") return { status: "pending", previewId: result.previewId, baseRevision: result.baseRevision, reason: result.preview.reason };
        if (result.status === "conflict") return { status: "conflict", expectedRevision: result.expectedRevision, actualRevision: result.actualRevision, summary: result.summary, retryable: true };
        return { status: result.status, revision: result.status === "committed" ? result.revision : void 0 };
      }
      const fresh = remapDocumentIds(recomputed);
      await ctx.engine.putInitial(fresh);
      return { status: "created", id: fresh.id, title: fresh.title, revision: fresh.revision, presentation: "inline", applied };
    }
  },
  {
    name: "canvas_create_intent",
    description: 'Create the complete canvas directly in ONE call. For a plane-to-surface diagram use intent {version:1,title,drawing:{kind:"mapping",intro,formula,left,right,arrow,sourcePoint,targetPoint,sourceVectors,targetVectors,curvature,notes:[{label,text}]}}. For attention or a weighted flow use {version:1,title,drawing:{kind:"weighted_flow",intro,input,output,roles:[{label,text}],steps:[{label,text}],labels,scores,dimension,weightLabel,notice}}. The tool draws, lays out, computes softmax and binds arrows automatically. Use the user’s language and label illustrative scores. For other diagrams use nodes/edges or controls/compute/views. Use inline for chat. No shell, files, desktop inspection, screenshots, test canvases or exports. On validation failure correct the indicated field once.',
    parameters: {
      type: "object",
      additionalProperties: false,
      required: ["intent"],
      properties: {
        title: { type: "string", minLength: 1, maxLength: 512, description: "Optional document title override" },
        labels: { type: "object", additionalProperties: { type: "string", minLength: 1, maxLength: 256 }, description: "Optional labels keyed by existing node, group, control, compute or view ID. Prefer labels on each item." },
        intent: { anyOf: [INTENT_DOCUMENT_V1_SCHEMA, { type: "string" }], description: "Version 1 intent object, or YAML/JSON text for existing clients." },
        presentation: { enum: ["inline", "workspace"], description: "Suggested presentation; user preference always wins" }
      }
    },
    outputSchema: { type: "object", required: ["ok"], properties: { ok: { type: "boolean" }, data: {}, error: { type: "object" } } },
    async execute(args, ctx) {
      let compiled;
      try {
        const parsed = parseIntentInput(args.intent);
        const normalized = normalizeIntent(parsed.value);
        if (args.title !== void 0 || args.labels !== void 0) {
          if (!normalized || typeof normalized !== "object" || Array.isArray(normalized)) throw new CanvasToolError("INVALID_ARGS", "Intent must be an object", false);
          const editable = normalized;
          if (typeof args.title === "string") editable.title = args.title;
          const labels = args.labels ?? {};
          const items2 = [
            ...editable.groups ?? [],
            ...editable.nodes ?? [],
            ...editable.controls ?? [],
            ...editable.compute ?? [],
            ...editable.views ?? []
          ];
          for (const [id2, label] of Object.entries(labels)) {
            const item = items2.find((x) => x && x.id === id2);
            if (!item) throw new CanvasToolError("UNKNOWN_LABEL_ID", "Unknown label id: " + id2 + ". Available IDs: " + items2.map((x) => x == null ? void 0 : x.id).filter(Boolean).join(", "), false);
            item.label = label;
          }
          compiled = await compileIntent(editable, { now: (/* @__PURE__ */ new Date()).toISOString() });
        } else {
          compiled = await compileIntent(normalized, { now: (/* @__PURE__ */ new Date()).toISOString() });
        }
      } catch (e) {
        if (e instanceof IntentError) {
          throw new CanvasToolError(e.code, e.message, false, { diagnostics: e.diagnostics });
        }
        throw e;
      }
      if (compiled.stats.nodeCount === 0) {
        throw new CanvasToolError("INTENT_EMPTY_CONTENT", "Include the requested nodes or dashboard controls and views in the intent.", false);
      }
      const doc = compiled.document;
      const existing = ctx.engine.readSync(doc.id);
      if (existing) throw new CanvasToolError("ID_COLLISION", `Document "${doc.id}" already exists`, false, { documentId: doc.id });
      await ctx.engine.putInitial(doc);
      return {
        id: doc.id,
        revision: doc.revision,
        title: doc.title,
        presentation: args.presentation === "workspace" ? "workspace" : "inline",
        warnings: compiled.warnings,
        stats: compiled.stats
      };
    }
  }
];
const ajv = new Ajv2020({ allErrors: true, strict: false, validateFormats: false });
const validators = new Map(CANVAS_TOOLS.map((t) => [t.name, ajv.compile(t.parameters)]));
function getCanvasTool(name2) {
  return CANVAS_TOOLS.find((t) => t.name === name2);
}
async function callCanvasTool(name2, args, ctx) {
  var _a2;
  const tool = getCanvasTool(name2);
  if (!tool) return { ok: false, error: { code: "UNKNOWN_TOOL", message: `Unknown canvas tool "${name2}"`, retryable: false } };
  const validator = validators.get(name2);
  if (name2 === "canvas_create_intent" && args.intent && typeof args.intent === "object" && !Array.isArray(args.intent) && args.intent.drawing !== void 0 && args.intent.presentation !== void 0) {
    const { presentation, ...intent } = args.intent;
    if (args.presentation !== void 0 && args.presentation !== presentation) {
      return { ok: false, error: { code: "INVALID_ARGS", message: "Conflicting presentation values", retryable: false } };
    }
    args = { ...args, intent, presentation };
  }
  const objectIntent = name2 === "canvas_create_intent" && typeof args.intent === "object" && args.intent !== null;
  if (!validator(args)) {
    const detail = (_a2 = validator.errors) == null ? void 0 : _a2.filter((e) => e.keyword !== "oneOf" && e.keyword !== "not" && !(objectIntent && e.instancePath === "/intent" && (e.keyword === "anyOf" || e.keyword === "type"))).slice(0, 8).map((e) => `${e.instancePath || "/"} ${e.message}${e.keyword === "additionalProperties" ? `: ${String(e.params.additionalProperty)}` : ""}`).join("; ");
    const hint = name2 === "canvas_create_intent" ? " Provide an intent generated from the request." : "";
    return { ok: false, error: { code: "INVALID_ARGS", message: (detail || "Provide an intent generated from the request.") + hint, retryable: false } };
  }
  try {
    const value = await tool.execute(args, ctx);
    return { ok: true, data: JSON.parse(JSON.stringify(value)) };
  } catch (e) {
    if (e instanceof CanvasToolError) return { ok: false, error: e.toJSON() };
    return { ok: false, error: { code: "TOOL_EXECUTION_ERROR", message: e.message, retryable: true } };
  }
}
const CANVAS_TOOL_SCHEMA_VERSION = "canvas-intent-v4";
function inRange(value, min, max, step) {
  if (min !== void 0 && value < min || max !== void 0 && value > max) return false;
  if (step !== void 0) {
    if (!Number.isFinite(step) || step <= 0) return false;
    const n = (value - (min ?? 0)) / step;
    if (Math.abs(n - Math.round(n)) > 1e-7 * Math.max(1, Math.abs(n))) return false;
  }
  return true;
}
function isInlineControlValue(variable, value) {
  if (!variable) return false;
  switch (variable.type) {
    case "number":
      return typeof value === "number" && Number.isFinite(value) && inRange(value, variable.min, variable.max, variable.step);
    case "boolean":
      return typeof value === "boolean";
    case "string":
      return typeof value === "string" && value.length <= 1024;
    case "vector2":
      return Array.isArray(value) && value.length === 2 && value.every((item) => typeof item === "number" && Number.isFinite(item) && inRange(item, variable.min, variable.max));
    default:
      return false;
  }
}
function isWritableInlineValue(doc, id2, value) {
  var _a2, _b2;
  if (!Object.hasOwn(doc.variables, id2) || !isInlineControlValue(doc.variables[id2], value)) return false;
  if (Object.values(doc.computations).some((c) => c.outputs.includes(id2))) return false;
  const controls2 = Object.values(doc.nodes).filter((n) => {
    const binding = n.type === "control.switch" ? n.bindings.checked : n.bindings.value;
    return n.type.startsWith("control.") && binding === id2;
  });
  if (!controls2.length || controls2.some((n) => n.locked || n.hidden)) return false;
  for (const node of controls2) {
    if (node.type === "control.select") {
      if (typeof value !== "string") return false;
      const optionsRef = node.bindings.options;
      const options = optionsRef ? (_a2 = doc.variables[optionsRef]) == null ? void 0 : _a2.value : node.props.options;
      if (!Array.isArray(options) || !options.includes(value)) return false;
    } else if (node.type === "control.slider" || node.type === "control.knob") {
      if (typeof value !== "number") return false;
      const limits = {};
      for (const key of ["min", "max", "step"]) {
        const ref2 = node.bindings[key];
        const raw = ref2 ? (_b2 = doc.variables[ref2]) == null ? void 0 : _b2.value : node.props[key];
        if (raw === void 0) continue;
        if (typeof raw !== "number" || !Number.isFinite(raw)) return false;
        limits[key] = raw;
      }
      if (!inRange(value, limits.min, limits.max, limits.step)) return false;
    } else if (node.type === "control.joystick2d" || node.type === "control.point") {
      if (!Array.isArray(value) || value.some((v) => typeof v !== "number" || !inRange(v, -1, 1))) return false;
      if (node.type === "control.joystick2d" && Math.hypot(Number(value[0]), Number(value[1])) > 1.0001) return false;
    } else if (node.type === "control.switch") {
      if (typeof value !== "boolean") return false;
    } else return false;
  }
  return true;
}
function registerCanvasRoute(connection, engine, bridgeUrl, bridgeToken, sessions2, contexts) {
  const json = (data, status = 200) => Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
  async function bridge(path2, body) {
    const response = await fetch(new URL(path2, bridgeUrl), {
      method: body === void 0 ? "GET" : "POST",
      headers: { Authorization: `Bearer ${bridgeToken}`, ...body === void 0 ? {} : { "Content-Type": "application/json" } },
      body: body === void 0 ? void 0 : JSON.stringify(body)
    });
    const value = await response.json();
    if (!response.ok && !(value && typeof value === "object" && "status" in value)) throw new Error("Bridge request failed");
    return value;
  }
  return connection.fetch.register({ path: "/api/rivulet-canvas", methods: ["POST"], requestBody: "buffered", async fetch(request) {
    var _a2;
    if (request.headers.get("x-rivulet-canvas") !== "1") return json({ error: "Invalid request header" }, 403);
    const origin = request.headers.get("origin");
    if (origin) {
      try {
        if (new URL(origin).host !== request.headers.get("host")) return json({ error: "Invalid origin" }, 403);
      } catch {
        return json({ error: "Invalid origin" }, 403);
      }
    }
    try {
      const text2 = await request.text();
      if (text2.length > 65536) return json({ error: "Request too large" }, 413);
      const input = JSON.parse(text2);
      const { action, id: id2, session } = input;
      if (!id2 || !/^[A-Za-z0-9_-]{1,128}$/.test(id2) || !session || !/^[A-Za-z0-9_-]{1,128}$/.test(session) || !["read", "values", "accept", "reject", "undo", "select"].includes(action ?? "")) return json({ error: "Invalid request" }, 400);
      if (!((_a2 = sessions2.get(session)) == null ? void 0 : _a2.has(id2)) || isGrantRevoked(sessions2, session) || !validCanvasCapability(session, id2, request.headers.get("x-rivulet-capability")))
        return json({ error: "Canvas access denied" }, 403);
      const base = `/v1/documents/${encodeURIComponent(id2)}`;
      beginGrantUse(sessions2, session, id2);
      try {
        touchGrant(sessions2, session, id2);
        if (action === "read") {
          const doc = bridgeUrl ? await bridge(base) : await engine.read(id2);
          return json({ document: redactDocumentCredentials(doc) });
        }
        if (action === "values") {
          const doc = bridgeUrl ? await bridge(base) : await engine.read(id2);
          if (!Number.isInteger(input.revision) || !input.values || typeof input.values !== "object" || Array.isArray(input.values)) throw new Error("Invalid values");
          const entries2 = Object.entries(input.values);
          if (!entries2.length || entries2.length > 100) throw new Error("Invalid values");
          const validated = [];
          for (const [key, value] of entries2) {
            if (!/^[A-Za-z0-9_-]+$/.test(key) || !Object.hasOwn(doc.variables, key) || !isWritableInlineValue(doc, key, value)) throw new Error("Invalid variable");
            validated.push([key, value]);
          }
          const tx = {
            id: randomUUID(),
            documentId: id2,
            baseRevision: input.revision,
            actorId: "local-user",
            origin: "user",
            operations: validated.map(([key, value]) => ({ op: "replace", path: `/variables/${key}/value`, value }))
          };
          const result2 = bridgeUrl ? await bridge(base + "/transactions", tx) : await engine.commitTransaction(tx);
          if (!bridgeUrl && result2.status === "committed") persistDocument(engine, id2);
          return json(result2);
        }
        if (action === "select") {
          const ids = input.nodeIds;
          if (!Array.isArray(ids) || ids.length > 1e3 || ids.some((n) => typeof n !== "string")) throw new Error("Invalid selection");
          let context = contexts.get(session);
          if (!context && !bridgeUrl) {
            context = createToolContext(engine, session, (docId) => {
              var _a3;
              return Boolean((_a3 = sessions2.get(session)) == null ? void 0 : _a3.has(docId));
            });
            contexts.set(session, context);
          }
          const result2 = bridgeUrl ? await bridge("/v1/tools", { name: "canvas_select", args: { id: id2, nodeIds: ids }, sessionId: session }) : await callCanvasTool("canvas_select", { id: id2, nodeIds: ids }, context);
          return json(result2);
        }
        if (action === "undo") {
          const result2 = bridgeUrl ? await bridge(base + "/undo", {}) : await engine.undo(id2);
          if (!bridgeUrl && result2.status === "committed") persistDocument(engine, id2);
          return json(result2);
        }
        if (!input.previewId || !/^[A-Za-z0-9_-]{1,128}$/.test(input.previewId)) throw new Error("Invalid preview");
        const preview = input.previewId;
        let result;
        if (bridgeUrl) result = await bridge(base + `/previews/${preview}/${action}`, {});
        else {
          const current2 = engine.getPreview(preview);
          if (!current2 || current2.tx.documentId !== id2) throw new Error("Preview not found");
          result = action === "accept" ? await engine.acceptPreview(preview) : { rejected: engine.rejectPreview(preview) };
          if (action === "accept" && result.status === "committed") persistDocument(engine, id2);
        }
        return json(result);
      } finally {
        endGrantUse(sessions2, session, id2);
      }
    } catch {
      return json({ error: "Canvas request failed" }, 400);
    }
  } });
}
const version = "1.0.8";
const release = {
  version
};
var NOTHING = Symbol.for("immer-nothing");
var DRAFTABLE = Symbol.for("immer-draftable");
var DRAFT_STATE = Symbol.for("immer-state");
var errors = process.env.NODE_ENV !== "production" ? [
  // All error codes, starting by 0:
  function(plugin) {
    return `The plugin for '${plugin}' has not been loaded into Immer. To enable the plugin, import and call \`enable${plugin}()\` when initializing your application.`;
  },
  function(thing) {
    return `produce can only be called on things that are draftable: plain objects, arrays, Map, Set or classes that are marked with '[immerable]: true'. Got '${thing}'`;
  },
  "This object has been frozen and should not be mutated",
  function(data) {
    return "Cannot use a proxy that has been revoked. Did you pass an object from inside an immer function to an async process? " + data;
  },
  "An immer producer returned a new value *and* modified its draft. Either return a new value *or* modify the draft.",
  "Immer forbids circular references",
  "The first or second argument to `produce` must be a function",
  "The third argument to `produce` must be a function or undefined",
  "First argument to `createDraft` must be a plain object, an array, or an immerable object",
  "First argument to `finishDraft` must be a draft returned by `createDraft`",
  function(thing) {
    return `'current' expects a draft, got: ${thing}`;
  },
  "Object.defineProperty() cannot be used on an Immer draft",
  "Object.setPrototypeOf() cannot be used on an Immer draft",
  "Immer only supports deleting array indices",
  "Immer only supports setting array indices and the 'length' property",
  function(thing) {
    return `'original' expects a draft, got: ${thing}`;
  }
  // Note: if more errors are added, the errorOffset in Patches.ts should be increased
  // See Patches.ts for additional errors
] : [];
function die(error, ...args) {
  if (process.env.NODE_ENV !== "production") {
    const e = errors[error];
    const msg = typeof e === "function" ? e.apply(null, args) : e;
    throw new Error(`[Immer] ${msg}`);
  }
  throw new Error(
    `[Immer] minified error nr: ${error}. Full error at: https://bit.ly/3cXEKWf`
  );
}
var getPrototypeOf = Object.getPrototypeOf;
function isDraft(value) {
  return !!value && !!value[DRAFT_STATE];
}
function isDraftable(value) {
  var _a2;
  if (!value)
    return false;
  return isPlainObject(value) || Array.isArray(value) || !!value[DRAFTABLE] || !!((_a2 = value.constructor) == null ? void 0 : _a2[DRAFTABLE]) || isMap(value) || isSet(value);
}
var objectCtorString = Object.prototype.constructor.toString();
var cachedCtorStrings = /* @__PURE__ */ new WeakMap();
function isPlainObject(value) {
  if (!value || typeof value !== "object")
    return false;
  const proto = Object.getPrototypeOf(value);
  if (proto === null || proto === Object.prototype)
    return true;
  const Ctor = Object.hasOwnProperty.call(proto, "constructor") && proto.constructor;
  if (Ctor === Object)
    return true;
  if (typeof Ctor !== "function")
    return false;
  let ctorString = cachedCtorStrings.get(Ctor);
  if (ctorString === void 0) {
    ctorString = Function.toString.call(Ctor);
    cachedCtorStrings.set(Ctor, ctorString);
  }
  return ctorString === objectCtorString;
}
function each(obj, iter, strict = true) {
  if (getArchtype(obj) === 0) {
    const keys = strict ? Reflect.ownKeys(obj) : Object.keys(obj);
    keys.forEach((key) => {
      iter(key, obj[key], obj);
    });
  } else {
    obj.forEach((entry, index) => iter(index, entry, obj));
  }
}
function getArchtype(thing) {
  const state = thing[DRAFT_STATE];
  return state ? state.type_ : Array.isArray(thing) ? 1 : isMap(thing) ? 2 : isSet(thing) ? 3 : 0;
}
function has(thing, prop) {
  return getArchtype(thing) === 2 ? thing.has(prop) : Object.prototype.hasOwnProperty.call(thing, prop);
}
function get(thing, prop) {
  return getArchtype(thing) === 2 ? thing.get(prop) : thing[prop];
}
function set(thing, propOrOldValue, value) {
  const t = getArchtype(thing);
  if (t === 2)
    thing.set(propOrOldValue, value);
  else if (t === 3) {
    thing.add(value);
  } else
    thing[propOrOldValue] = value;
}
function is(x, y) {
  if (x === y) {
    return x !== 0 || 1 / x === 1 / y;
  } else {
    return x !== x && y !== y;
  }
}
function isMap(target) {
  return target instanceof Map;
}
function isSet(target) {
  return target instanceof Set;
}
function latest(state) {
  return state.copy_ || state.base_;
}
function shallowCopy(base, strict) {
  if (isMap(base)) {
    return new Map(base);
  }
  if (isSet(base)) {
    return new Set(base);
  }
  if (Array.isArray(base))
    return Array.prototype.slice.call(base);
  const isPlain = isPlainObject(base);
  if (strict === true || strict === "class_only" && !isPlain) {
    const descriptors = Object.getOwnPropertyDescriptors(base);
    delete descriptors[DRAFT_STATE];
    let keys = Reflect.ownKeys(descriptors);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const desc = descriptors[key];
      if (desc.writable === false) {
        desc.writable = true;
        desc.configurable = true;
      }
      if (desc.get || desc.set)
        descriptors[key] = {
          configurable: true,
          writable: true,
          // could live with !!desc.set as well here...
          enumerable: desc.enumerable,
          value: base[key]
        };
    }
    return Object.create(getPrototypeOf(base), descriptors);
  } else {
    const proto = getPrototypeOf(base);
    if (proto !== null && isPlain) {
      return { ...base };
    }
    const obj = Object.create(proto);
    return Object.assign(obj, base);
  }
}
function freeze(obj, deep = false) {
  if (isFrozen(obj) || isDraft(obj) || !isDraftable(obj))
    return obj;
  if (getArchtype(obj) > 1) {
    Object.defineProperties(obj, {
      set: dontMutateMethodOverride,
      add: dontMutateMethodOverride,
      clear: dontMutateMethodOverride,
      delete: dontMutateMethodOverride
    });
  }
  Object.freeze(obj);
  if (deep)
    Object.values(obj).forEach((value) => freeze(value, true));
  return obj;
}
function dontMutateFrozenCollections() {
  die(2);
}
var dontMutateMethodOverride = {
  value: dontMutateFrozenCollections
};
function isFrozen(obj) {
  if (obj === null || typeof obj !== "object")
    return true;
  return Object.isFrozen(obj);
}
var plugins = {};
function getPlugin(pluginKey) {
  const plugin = plugins[pluginKey];
  if (!plugin) {
    die(0, pluginKey);
  }
  return plugin;
}
function loadPlugin(pluginKey, implementation) {
  if (!plugins[pluginKey])
    plugins[pluginKey] = implementation;
}
var currentScope;
function getCurrentScope() {
  return currentScope;
}
function createScope(parent_, immer_) {
  return {
    drafts_: [],
    parent_,
    immer_,
    // Whenever the modified draft contains a draft from another scope, we
    // need to prevent auto-freezing so the unowned draft can be finalized.
    canAutoFreeze_: true,
    unfinalizedDrafts_: 0
  };
}
function usePatchesInScope(scope2, patchListener) {
  if (patchListener) {
    getPlugin("Patches");
    scope2.patches_ = [];
    scope2.inversePatches_ = [];
    scope2.patchListener_ = patchListener;
  }
}
function revokeScope(scope2) {
  leaveScope(scope2);
  scope2.drafts_.forEach(revokeDraft);
  scope2.drafts_ = null;
}
function leaveScope(scope2) {
  if (scope2 === currentScope) {
    currentScope = scope2.parent_;
  }
}
function enterScope(immer2) {
  return currentScope = createScope(currentScope, immer2);
}
function revokeDraft(draft) {
  const state = draft[DRAFT_STATE];
  if (state.type_ === 0 || state.type_ === 1)
    state.revoke_();
  else
    state.revoked_ = true;
}
function processResult(result, scope2) {
  scope2.unfinalizedDrafts_ = scope2.drafts_.length;
  const baseDraft = scope2.drafts_[0];
  const isReplaced = result !== void 0 && result !== baseDraft;
  if (isReplaced) {
    if (baseDraft[DRAFT_STATE].modified_) {
      revokeScope(scope2);
      die(4);
    }
    if (isDraftable(result)) {
      result = finalize(scope2, result);
      if (!scope2.parent_)
        maybeFreeze(scope2, result);
    }
    if (scope2.patches_) {
      getPlugin("Patches").generateReplacementPatches_(
        baseDraft[DRAFT_STATE].base_,
        result,
        scope2.patches_,
        scope2.inversePatches_
      );
    }
  } else {
    result = finalize(scope2, baseDraft, []);
  }
  revokeScope(scope2);
  if (scope2.patches_) {
    scope2.patchListener_(scope2.patches_, scope2.inversePatches_);
  }
  return result !== NOTHING ? result : void 0;
}
function finalize(rootScope, value, path2) {
  if (isFrozen(value))
    return value;
  const useStrictIteration = rootScope.immer_.shouldUseStrictIteration();
  const state = value[DRAFT_STATE];
  if (!state) {
    each(
      value,
      (key, childValue) => finalizeProperty(rootScope, state, value, key, childValue, path2),
      useStrictIteration
    );
    return value;
  }
  if (state.scope_ !== rootScope)
    return value;
  if (!state.modified_) {
    maybeFreeze(rootScope, state.base_, true);
    return state.base_;
  }
  if (!state.finalized_) {
    state.finalized_ = true;
    state.scope_.unfinalizedDrafts_--;
    const result = state.copy_;
    let resultEach = result;
    let isSet2 = false;
    if (state.type_ === 3) {
      resultEach = new Set(result);
      result.clear();
      isSet2 = true;
    }
    each(
      resultEach,
      (key, childValue) => finalizeProperty(
        rootScope,
        state,
        result,
        key,
        childValue,
        path2,
        isSet2
      ),
      useStrictIteration
    );
    maybeFreeze(rootScope, result, false);
    if (path2 && rootScope.patches_) {
      getPlugin("Patches").generatePatches_(
        state,
        path2,
        rootScope.patches_,
        rootScope.inversePatches_
      );
    }
  }
  return state.copy_;
}
function finalizeProperty(rootScope, parentState, targetObject, prop, childValue, rootPath, targetIsSet) {
  if (childValue == null) {
    return;
  }
  if (typeof childValue !== "object" && !targetIsSet) {
    return;
  }
  const childIsFrozen = isFrozen(childValue);
  if (childIsFrozen && !targetIsSet) {
    return;
  }
  if (process.env.NODE_ENV !== "production" && childValue === targetObject)
    die(5);
  if (isDraft(childValue)) {
    const path2 = rootPath && parentState && parentState.type_ !== 3 && // Set objects are atomic since they have no keys.
    !has(parentState.assigned_, prop) ? rootPath.concat(prop) : void 0;
    const res = finalize(rootScope, childValue, path2);
    set(targetObject, prop, res);
    if (isDraft(res)) {
      rootScope.canAutoFreeze_ = false;
    } else
      return;
  } else if (targetIsSet) {
    targetObject.add(childValue);
  }
  if (isDraftable(childValue) && !childIsFrozen) {
    if (!rootScope.immer_.autoFreeze_ && rootScope.unfinalizedDrafts_ < 1) {
      return;
    }
    if (parentState && parentState.base_ && parentState.base_[prop] === childValue && childIsFrozen) {
      return;
    }
    finalize(rootScope, childValue);
    if ((!parentState || !parentState.scope_.parent_) && typeof prop !== "symbol" && (isMap(targetObject) ? targetObject.has(prop) : Object.prototype.propertyIsEnumerable.call(targetObject, prop)))
      maybeFreeze(rootScope, childValue);
  }
}
function maybeFreeze(scope2, value, deep = false) {
  if (!scope2.parent_ && scope2.immer_.autoFreeze_ && scope2.canAutoFreeze_) {
    freeze(value, deep);
  }
}
function createProxyProxy(base, parent) {
  const isArray = Array.isArray(base);
  const state = {
    type_: isArray ? 1 : 0,
    // Track which produce call this is associated with.
    scope_: parent ? parent.scope_ : getCurrentScope(),
    // True for both shallow and deep changes.
    modified_: false,
    // Used during finalization.
    finalized_: false,
    // Track which properties have been assigned (true) or deleted (false).
    assigned_: {},
    // The parent draft state.
    parent_: parent,
    // The base state.
    base_: base,
    // The base proxy.
    draft_: null,
    // set below
    // The base copy with any updated values.
    copy_: null,
    // Called by the `produce` function.
    revoke_: null,
    isManual_: false
  };
  let target = state;
  let traps = objectTraps;
  if (isArray) {
    target = [state];
    traps = arrayTraps;
  }
  const { revoke, proxy } = Proxy.revocable(target, traps);
  state.draft_ = proxy;
  state.revoke_ = revoke;
  return proxy;
}
var objectTraps = {
  get(state, prop) {
    if (prop === DRAFT_STATE)
      return state;
    const source = latest(state);
    if (!has(source, prop)) {
      return readPropFromProto(state, source, prop);
    }
    const value = source[prop];
    if (state.finalized_ || !isDraftable(value)) {
      return value;
    }
    if (value === peek(state.base_, prop)) {
      prepareCopy(state);
      return state.copy_[prop] = createProxy(value, state);
    }
    return value;
  },
  has(state, prop) {
    return prop in latest(state);
  },
  ownKeys(state) {
    return Reflect.ownKeys(latest(state));
  },
  set(state, prop, value) {
    const desc = getDescriptorFromProto(latest(state), prop);
    if (desc == null ? void 0 : desc.set) {
      desc.set.call(state.draft_, value);
      return true;
    }
    if (!state.modified_) {
      const current2 = peek(latest(state), prop);
      const currentState = current2 == null ? void 0 : current2[DRAFT_STATE];
      if (currentState && currentState.base_ === value) {
        state.copy_[prop] = value;
        state.assigned_[prop] = false;
        return true;
      }
      if (is(value, current2) && (value !== void 0 || has(state.base_, prop)))
        return true;
      prepareCopy(state);
      markChanged(state);
    }
    if (state.copy_[prop] === value && // special case: handle new props with value 'undefined'
    (value !== void 0 || prop in state.copy_) || // special case: NaN
    Number.isNaN(value) && Number.isNaN(state.copy_[prop]))
      return true;
    state.copy_[prop] = value;
    state.assigned_[prop] = true;
    return true;
  },
  deleteProperty(state, prop) {
    if (peek(state.base_, prop) !== void 0 || prop in state.base_) {
      state.assigned_[prop] = false;
      prepareCopy(state);
      markChanged(state);
    } else {
      delete state.assigned_[prop];
    }
    if (state.copy_) {
      delete state.copy_[prop];
    }
    return true;
  },
  // Note: We never coerce `desc.value` into an Immer draft, because we can't make
  // the same guarantee in ES5 mode.
  getOwnPropertyDescriptor(state, prop) {
    const owner = latest(state);
    const desc = Reflect.getOwnPropertyDescriptor(owner, prop);
    if (!desc)
      return desc;
    return {
      writable: true,
      configurable: state.type_ !== 1 || prop !== "length",
      enumerable: desc.enumerable,
      value: owner[prop]
    };
  },
  defineProperty() {
    die(11);
  },
  getPrototypeOf(state) {
    return getPrototypeOf(state.base_);
  },
  setPrototypeOf() {
    die(12);
  }
};
var arrayTraps = {};
each(objectTraps, (key, fn) => {
  arrayTraps[key] = function() {
    arguments[0] = arguments[0][0];
    return fn.apply(this, arguments);
  };
});
arrayTraps.deleteProperty = function(state, prop) {
  if (process.env.NODE_ENV !== "production" && isNaN(parseInt(prop)))
    die(13);
  return arrayTraps.set.call(this, state, prop, void 0);
};
arrayTraps.set = function(state, prop, value) {
  if (process.env.NODE_ENV !== "production" && prop !== "length" && isNaN(parseInt(prop)))
    die(14);
  return objectTraps.set.call(this, state[0], prop, value, state[0]);
};
function peek(draft, prop) {
  const state = draft[DRAFT_STATE];
  const source = state ? latest(state) : draft;
  return source[prop];
}
function readPropFromProto(state, source, prop) {
  var _a2;
  const desc = getDescriptorFromProto(source, prop);
  return desc ? `value` in desc ? desc.value : (
    // This is a very special case, if the prop is a getter defined by the
    // prototype, we should invoke it with the draft as context!
    (_a2 = desc.get) == null ? void 0 : _a2.call(state.draft_)
  ) : void 0;
}
function getDescriptorFromProto(source, prop) {
  if (!(prop in source))
    return void 0;
  let proto = getPrototypeOf(source);
  while (proto) {
    const desc = Object.getOwnPropertyDescriptor(proto, prop);
    if (desc)
      return desc;
    proto = getPrototypeOf(proto);
  }
  return void 0;
}
function markChanged(state) {
  if (!state.modified_) {
    state.modified_ = true;
    if (state.parent_) {
      markChanged(state.parent_);
    }
  }
}
function prepareCopy(state) {
  if (!state.copy_) {
    state.copy_ = shallowCopy(
      state.base_,
      state.scope_.immer_.useStrictShallowCopy_
    );
  }
}
var Immer2 = class {
  constructor(config) {
    this.autoFreeze_ = true;
    this.useStrictShallowCopy_ = false;
    this.useStrictIteration_ = true;
    this.produce = (base, recipe, patchListener) => {
      if (typeof base === "function" && typeof recipe !== "function") {
        const defaultBase = recipe;
        recipe = base;
        const self2 = this;
        return function curriedProduce(base2 = defaultBase, ...args) {
          return self2.produce(base2, (draft) => recipe.call(this, draft, ...args));
        };
      }
      if (typeof recipe !== "function")
        die(6);
      if (patchListener !== void 0 && typeof patchListener !== "function")
        die(7);
      let result;
      if (isDraftable(base)) {
        const scope2 = enterScope(this);
        const proxy = createProxy(base, void 0);
        let hasError = true;
        try {
          result = recipe(proxy);
          hasError = false;
        } finally {
          if (hasError)
            revokeScope(scope2);
          else
            leaveScope(scope2);
        }
        usePatchesInScope(scope2, patchListener);
        return processResult(result, scope2);
      } else if (!base || typeof base !== "object") {
        result = recipe(base);
        if (result === void 0)
          result = base;
        if (result === NOTHING)
          result = void 0;
        if (this.autoFreeze_)
          freeze(result, true);
        if (patchListener) {
          const p = [];
          const ip = [];
          getPlugin("Patches").generateReplacementPatches_(base, result, p, ip);
          patchListener(p, ip);
        }
        return result;
      } else
        die(1, base);
    };
    this.produceWithPatches = (base, recipe) => {
      if (typeof base === "function") {
        return (state, ...args) => this.produceWithPatches(state, (draft) => base(draft, ...args));
      }
      let patches, inversePatches;
      const result = this.produce(base, recipe, (p, ip) => {
        patches = p;
        inversePatches = ip;
      });
      return [result, patches, inversePatches];
    };
    if (typeof (config == null ? void 0 : config.autoFreeze) === "boolean")
      this.setAutoFreeze(config.autoFreeze);
    if (typeof (config == null ? void 0 : config.useStrictShallowCopy) === "boolean")
      this.setUseStrictShallowCopy(config.useStrictShallowCopy);
    if (typeof (config == null ? void 0 : config.useStrictIteration) === "boolean")
      this.setUseStrictIteration(config.useStrictIteration);
  }
  createDraft(base) {
    if (!isDraftable(base))
      die(8);
    if (isDraft(base))
      base = current(base);
    const scope2 = enterScope(this);
    const proxy = createProxy(base, void 0);
    proxy[DRAFT_STATE].isManual_ = true;
    leaveScope(scope2);
    return proxy;
  }
  finishDraft(draft, patchListener) {
    const state = draft && draft[DRAFT_STATE];
    if (!state || !state.isManual_)
      die(9);
    const { scope_: scope2 } = state;
    usePatchesInScope(scope2, patchListener);
    return processResult(void 0, scope2);
  }
  /**
   * Pass true to automatically freeze all copies created by Immer.
   *
   * By default, auto-freezing is enabled.
   */
  setAutoFreeze(value) {
    this.autoFreeze_ = value;
  }
  /**
   * Pass true to enable strict shallow copy.
   *
   * By default, immer does not copy the object descriptors such as getter, setter and non-enumrable properties.
   */
  setUseStrictShallowCopy(value) {
    this.useStrictShallowCopy_ = value;
  }
  /**
   * Pass false to use faster iteration that skips non-enumerable properties
   * but still handles symbols for compatibility.
   *
   * By default, strict iteration is enabled (includes all own properties).
   */
  setUseStrictIteration(value) {
    this.useStrictIteration_ = value;
  }
  shouldUseStrictIteration() {
    return this.useStrictIteration_;
  }
  applyPatches(base, patches) {
    let i;
    for (i = patches.length - 1; i >= 0; i--) {
      const patch = patches[i];
      if (patch.path.length === 0 && patch.op === "replace") {
        base = patch.value;
        break;
      }
    }
    if (i > -1) {
      patches = patches.slice(i + 1);
    }
    const applyPatchesImpl = getPlugin("Patches").applyPatches_;
    if (isDraft(base)) {
      return applyPatchesImpl(base, patches);
    }
    return this.produce(
      base,
      (draft) => applyPatchesImpl(draft, patches)
    );
  }
};
function createProxy(value, parent) {
  const draft = isMap(value) ? getPlugin("MapSet").proxyMap_(value, parent) : isSet(value) ? getPlugin("MapSet").proxySet_(value, parent) : createProxyProxy(value, parent);
  const scope2 = parent ? parent.scope_ : getCurrentScope();
  scope2.drafts_.push(draft);
  return draft;
}
function current(value) {
  if (!isDraft(value))
    die(10, value);
  return currentImpl(value);
}
function currentImpl(value) {
  if (!isDraftable(value) || isFrozen(value))
    return value;
  const state = value[DRAFT_STATE];
  let copy;
  let strict = true;
  if (state) {
    if (!state.modified_)
      return state.base_;
    state.finalized_ = true;
    copy = shallowCopy(value, state.scope_.immer_.useStrictShallowCopy_);
    strict = state.scope_.immer_.shouldUseStrictIteration();
  } else {
    copy = shallowCopy(value, true);
  }
  each(
    copy,
    (key, childValue) => {
      set(copy, key, currentImpl(childValue));
    },
    strict
  );
  if (state) {
    state.finalized_ = false;
  }
  return copy;
}
function enablePatches() {
  const errorOffset = 16;
  if (process.env.NODE_ENV !== "production") {
    errors.push(
      'Sets cannot have "replace" patches.',
      function(op) {
        return "Unsupported patch operation: " + op;
      },
      function(path2) {
        return "Cannot apply patch, path doesn't resolve: " + path2;
      },
      "Patching reserved attributes like __proto__, prototype and constructor is not allowed"
    );
  }
  const REPLACE = "replace";
  const ADD = "add";
  const REMOVE = "remove";
  function generatePatches_(state, basePath, patches, inversePatches) {
    switch (state.type_) {
      case 0:
      case 2:
        return generatePatchesFromAssigned(
          state,
          basePath,
          patches,
          inversePatches
        );
      case 1:
        return generateArrayPatches(state, basePath, patches, inversePatches);
      case 3:
        return generateSetPatches(
          state,
          basePath,
          patches,
          inversePatches
        );
    }
  }
  function generateArrayPatches(state, basePath, patches, inversePatches) {
    let { base_, assigned_ } = state;
    let copy_ = state.copy_;
    if (copy_.length < base_.length) {
      [base_, copy_] = [copy_, base_];
      [patches, inversePatches] = [inversePatches, patches];
    }
    for (let i = 0; i < base_.length; i++) {
      if (assigned_[i] && copy_[i] !== base_[i]) {
        const path2 = basePath.concat([i]);
        patches.push({
          op: REPLACE,
          path: path2,
          // Need to maybe clone it, as it can in fact be the original value
          // due to the base/copy inversion at the start of this function
          value: clonePatchValueIfNeeded(copy_[i])
        });
        inversePatches.push({
          op: REPLACE,
          path: path2,
          value: clonePatchValueIfNeeded(base_[i])
        });
      }
    }
    for (let i = base_.length; i < copy_.length; i++) {
      const path2 = basePath.concat([i]);
      patches.push({
        op: ADD,
        path: path2,
        // Need to maybe clone it, as it can in fact be the original value
        // due to the base/copy inversion at the start of this function
        value: clonePatchValueIfNeeded(copy_[i])
      });
    }
    for (let i = copy_.length - 1; base_.length <= i; --i) {
      const path2 = basePath.concat([i]);
      inversePatches.push({
        op: REMOVE,
        path: path2
      });
    }
  }
  function generatePatchesFromAssigned(state, basePath, patches, inversePatches) {
    const { base_, copy_ } = state;
    each(state.assigned_, (key, assignedValue) => {
      const origValue = get(base_, key);
      const value = get(copy_, key);
      const op = !assignedValue ? REMOVE : has(base_, key) ? REPLACE : ADD;
      if (origValue === value && op === REPLACE)
        return;
      const path2 = basePath.concat(key);
      patches.push(op === REMOVE ? { op, path: path2 } : { op, path: path2, value });
      inversePatches.push(
        op === ADD ? { op: REMOVE, path: path2 } : op === REMOVE ? { op: ADD, path: path2, value: clonePatchValueIfNeeded(origValue) } : { op: REPLACE, path: path2, value: clonePatchValueIfNeeded(origValue) }
      );
    });
  }
  function generateSetPatches(state, basePath, patches, inversePatches) {
    let { base_, copy_ } = state;
    let i = 0;
    base_.forEach((value) => {
      if (!copy_.has(value)) {
        const path2 = basePath.concat([i]);
        patches.push({
          op: REMOVE,
          path: path2,
          value
        });
        inversePatches.unshift({
          op: ADD,
          path: path2,
          value
        });
      }
      i++;
    });
    i = 0;
    copy_.forEach((value) => {
      if (!base_.has(value)) {
        const path2 = basePath.concat([i]);
        patches.push({
          op: ADD,
          path: path2,
          value
        });
        inversePatches.unshift({
          op: REMOVE,
          path: path2,
          value
        });
      }
      i++;
    });
  }
  function generateReplacementPatches_(baseValue, replacement, patches, inversePatches) {
    patches.push({
      op: REPLACE,
      path: [],
      value: replacement === NOTHING ? void 0 : replacement
    });
    inversePatches.push({
      op: REPLACE,
      path: [],
      value: baseValue
    });
  }
  function applyPatches_(draft, patches) {
    patches.forEach((patch) => {
      const { path: path2, op } = patch;
      let base = draft;
      for (let i = 0; i < path2.length - 1; i++) {
        const parentType = getArchtype(base);
        let p = path2[i];
        if (typeof p !== "string" && typeof p !== "number") {
          p = "" + p;
        }
        if ((parentType === 0 || parentType === 1) && (p === "__proto__" || p === "constructor"))
          die(errorOffset + 3);
        if (typeof base === "function" && p === "prototype")
          die(errorOffset + 3);
        base = get(base, p);
        if (typeof base !== "object")
          die(errorOffset + 2, path2.join("/"));
      }
      const type2 = getArchtype(base);
      const value = deepClonePatchValue(patch.value);
      const key = path2[path2.length - 1];
      switch (op) {
        case REPLACE:
          switch (type2) {
            case 2:
              return base.set(key, value);
            case 3:
              die(errorOffset);
            default:
              return base[key] = value;
          }
        case ADD:
          switch (type2) {
            case 1:
              return key === "-" ? base.push(value) : base.splice(key, 0, value);
            case 2:
              return base.set(key, value);
            case 3:
              return base.add(value);
            default:
              return base[key] = value;
          }
        case REMOVE:
          switch (type2) {
            case 1:
              return base.splice(key, 1);
            case 2:
              return base.delete(key);
            case 3:
              return base.delete(patch.value);
            default:
              return delete base[key];
          }
        default:
          die(errorOffset + 1, op);
      }
    });
    return draft;
  }
  function deepClonePatchValue(obj) {
    if (!isDraftable(obj))
      return obj;
    if (Array.isArray(obj))
      return obj.map(deepClonePatchValue);
    if (isMap(obj))
      return new Map(
        Array.from(obj.entries()).map(([k, v]) => [k, deepClonePatchValue(v)])
      );
    if (isSet(obj))
      return new Set(Array.from(obj).map(deepClonePatchValue));
    const cloned = Object.create(getPrototypeOf(obj));
    for (const key in obj)
      cloned[key] = deepClonePatchValue(obj[key]);
    if (has(obj, DRAFTABLE))
      cloned[DRAFTABLE] = obj[DRAFTABLE];
    return cloned;
  }
  function clonePatchValueIfNeeded(obj) {
    if (isDraft(obj)) {
      return deepClonePatchValue(obj);
    } else
      return obj;
  }
  loadPlugin("Patches", {
    applyPatches_,
    generatePatches_,
    generateReplacementPatches_
  });
}
var immer = new Immer2();
immer.produce;
var produceWithPatches = /* @__PURE__ */ immer.produceWithPatches.bind(
  immer
);
enablePatches();
class PatchApplyError extends Error {
  constructor(message, code2 = "INVALID_PATCH", path2) {
    super(message);
    this.code = code2;
    this.path = path2;
    this.name = "PatchApplyError";
  }
}
const ROOT_FIELDS = /* @__PURE__ */ new Set(["title", "metadata", "nodes", "edges", "variables", "computations", "annotations", "assets", "sources", "theme"]);
const NODE_FIELDS = /* @__PURE__ */ new Set(["type", "componentVersion", "parentId", "transform", "z", "locked", "hidden", "props", "style", "bindings", "sourceIds"]);
const COLLECTIONS = /* @__PURE__ */ new Set(["nodes", "edges", "variables", "computations", "annotations", "assets", "sources"]);
function parsePointer(path2) {
  if (!path2 || !path2.startsWith("/")) throw new PatchApplyError(`JSON pointer must start with "/": ${path2}`, "PATH_WHITELIST");
  const parts = path2.slice(1).split("/").map((p) => p.replace(/~1/g, "/").replace(/~0/g, "~"));
  if (parts.length > 14) throw new PatchApplyError(`Path depth exceeds 14: ${path2}`, "PATH_WHITELIST", path2);
  for (const part of parts) {
    if (DANGEROUS_KEYS.has(part)) throw new PatchApplyError(`Dangerous path key "${part}" is forbidden`, "DANGEROUS_KEY", path2);
  }
  return parts;
}
function pointerOf(parts) {
  return "/" + parts.map((p) => String(p).replace(/~/g, "~0").replace(/\//g, "~1")).join("/");
}
function assertPathAllowed(op) {
  const parts = parsePointer(op.path);
  const root = parts[0];
  if (!ROOT_FIELDS.has(root)) throw new PatchApplyError(`Root field "${root}" is not patchable`, "PATH_WHITELIST", op.path);
  if (root === "metadata") {
    if (parts.length !== 2 || parts[1] !== "description") throw new PatchApplyError("Only /metadata/description is patchable under metadata", "PATH_WHITELIST", op.path);
    return parts;
  }
  if (root === "title") {
    if (parts.length !== 1) throw new PatchApplyError("Only /title itself is patchable", "PATH_WHITELIST", op.path);
    return parts;
  }
  if (root === "theme") {
    if (parts.length < 2 || parts[1] !== "preset" && parts[1] !== "overrides") throw new PatchApplyError("Only theme.preset or theme.overrides is patchable", "PATH_WHITELIST", op.path);
    return parts;
  }
  if (!COLLECTIONS.has(root) || parts.length < 2) throw new PatchApplyError(`Cannot replace whole collection ${op.path}; target a stable object ID`, "PATH_WHITELIST", op.path);
  const objId = parts[1];
  if (!ID_PATTERN.test(objId)) throw new PatchApplyError(`Invalid object ID in path: "${objId}"`, "INVALID_ID", op.path);
  if (root === "nodes") {
    if (parts.length === 2 && op.op !== "add" && op.op !== "remove") throw new PatchApplyError("Replace on a whole node must target a field or use add/remove with explicit full object", "PATH_WHITELIST", op.path);
    if (parts.length >= 3 && !NODE_FIELDS.has(parts[2])) throw new PatchApplyError(`Node field "${parts[2]}" is not patchable`, "PATH_WHITELIST", op.path);
  }
  return parts;
}
function deepEqual(a, b) {
  if (a === b) return true;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== "object") return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((v, i) => deepEqual(v, b[i]));
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
}
function applyOne(draft, op) {
  const parts = parsePointer(op.path);
  let target = draft;
  for (let i = 0; i < parts.length - 1; i++) {
    const key = parts[i];
    if (target === null || typeof target !== "object") throw new PatchApplyError(`Cannot traverse non-container at ${pointerOf(parts.slice(0, i + 1))}`, "PATH_NOT_FOUND", op.path);
    if (Array.isArray(target)) {
      const idx = Number(key);
      if (!Number.isInteger(idx) || idx < 0 || idx >= target.length) throw new PatchApplyError(`Array index out of bounds: ${key}`, "PATH_OUT_OF_BOUNDS", op.path);
      target = target[idx];
    } else {
      if (!Object.prototype.hasOwnProperty.call(target, key)) throw new PatchApplyError(`Path does not exist: ${pointerOf(parts.slice(0, i + 1))}`, "PATH_NOT_FOUND", op.path);
      target = target[key];
    }
  }
  const last = parts[parts.length - 1];
  if (target === null || typeof target !== "object") throw new PatchApplyError(`Target parent is not a container: ${op.path}`, "PATH_NOT_FOUND", op.path);
  const value = op.op === "add" || op.op === "replace" || op.op === "test" ? structuredClone(op.value) : void 0;
  if (Array.isArray(target)) {
    if (last === "-" && op.op === "add") {
      target.push(value);
      return;
    }
    const idx = Number(last);
    if (!Number.isInteger(idx) || idx < 0 || (op.op === "add" ? idx > target.length : idx >= target.length)) {
      throw new PatchApplyError(`Array index out of bounds: ${last}`, "PATH_OUT_OF_BOUNDS", op.path);
    }
    if (op.op === "add") target.splice(idx, 0, value);
    else if (op.op === "remove") target.splice(idx, 1);
    else if (op.op === "replace") target[idx] = value;
    else if (op.op === "test" && !deepEqual(target[idx], value)) throw new PatchApplyError("test operation failed", "TEST_FAILED", op.path);
    return;
  }
  const obj = target;
  const exists = Object.prototype.hasOwnProperty.call(obj, last);
  if (op.op === "remove" || op.op === "replace" || op.op === "test") {
    if (!exists) throw new PatchApplyError(`Cannot ${op.op} non-existent key "${last}"`, "PATH_NOT_FOUND", op.path);
  }
  if (op.op === "add") obj[last] = value;
  else if (op.op === "replace") obj[last] = value;
  else if (op.op === "remove") delete obj[last];
  else if (op.op === "test" && !deepEqual(obj[last], value)) throw new PatchApplyError(`test operation failed at ${op.path}`, "TEST_FAILED", op.path);
}
function parseOperations(raw) {
  const ops = [];
  for (const item of raw) {
    if (!isPatchOperation(item)) throw new PatchApplyError("Invalid RFC6902 operation object");
    assertPathAllowed(item);
    ops.push(item);
  }
  if (ops.length === 0) throw new PatchApplyError("Transaction must contain at least one operation", "EMPTY_TRANSACTION");
  if (ops.length > 5e3) throw new PatchApplyError("Transaction exceeds 5000 operation limit");
  return ops;
}
function patchesToOps(patches) {
  const out = [];
  for (const p of patches) {
    const path2 = pointerOf(p.path);
    if (p.op === "replace") out.push({ op: "replace", path: path2, value: structuredClone(p.value) });
    else if (p.op === "add") out.push({ op: "add", path: path2, value: structuredClone(p.value) });
    else if (p.op === "remove") out.push({ op: "remove", path: path2 });
  }
  return out;
}
function applyPatchOperations(doc, rawOps) {
  const ops = parseOperations(rawOps);
  const [next2, patches, inversePatches] = produceWithPatches(doc, (draft) => {
    for (const op of ops) applyOne(draft, op);
  });
  const affected = /* @__PURE__ */ new Set();
  for (const op of [...ops, ...patchesToOps(patches)]) {
    const parts = op.path.slice(1).split("/");
    if (COLLECTIONS.has(parts[0]) && parts[1]) affected.add(`${parts[0]}/${parts[1]}`);
    else affected.add(parts[0]);
  }
  return {
    document: next2,
    operations: patchesToOps(patches),
    inverseOperations: inversePatches.length ? reverseOrder(patchesToOps(inversePatches), patchesToOps(patches)) : [],
    affectedObjects: [...affected].sort()
  };
}
function reverseOrder(inverse, _forward) {
  return inverse;
}
function clone(v) {
  return structuredClone(v);
}
function getAt(doc, parts) {
  let cur = doc;
  for (const p of parts) {
    if (!cur || typeof cur !== "object") return void 0;
    cur = cur[p];
  }
  return cur;
}
function computeGhostChanges(base, ops) {
  const applied = applyPatchOperations(base, ops);
  const map2 = /* @__PURE__ */ new Map();
  for (const objKey of applied.affectedObjects) {
    const parts = objKey.split("/");
    const before = parts.length === 2 ? getAt(base, parts) : getAt(base, [objKey]);
    const after = parts.length === 2 ? getAt(applied.document, parts) : getAt(applied.document, [objKey]);
    const kind = before === void 0 ? "added" : after === void 0 ? "deleted" : "modified";
    const opIndices = [];
    const paths = [];
    ops.forEach((op, idx) => {
      const segs = op.path.slice(1).split("/");
      const key = parts.length === 2 ? `${segs[0]}/${segs[1]}` : segs[0];
      if (key === objKey) {
        opIndices.push(idx);
        paths.push(op.path);
      }
    });
    map2.set(objKey, { objectKey: objKey, kind, before: before === void 0 ? void 0 : clone(before), after: after === void 0 ? void 0 : clone(after), paths, opIndices });
  }
  return { ghost: [...map2.values()], inverse: applied.inverseOperations, affected: applied.affectedObjects };
}
function expandCascadeOperations(doc, rawOps) {
  const out = rawOps.map((o) => clone(o));
  const deletedNodes = /* @__PURE__ */ new Set();
  const deletedSources = /* @__PURE__ */ new Set();
  for (const op of out) {
    if (op.op !== "remove") continue;
    const mNode = op.path.match(/^\/nodes\/([^/]+)$/);
    if (mNode) deletedNodes.add(mNode[1]);
    const mSrc = op.path.match(/^\/sources\/([^/]+)$/);
    if (mSrc) deletedSources.add(mSrc[1]);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const [id2, n] of Object.entries(doc.nodes)) {
      if (!deletedNodes.has(id2) && n.parentId && deletedNodes.has(n.parentId)) {
        deletedNodes.add(id2);
        changed = true;
      }
    }
  }
  for (const id2 of deletedNodes) {
    if (!out.some((o) => o.op === "remove" && o.path === `/nodes/${id2}`)) out.push({ op: "remove", path: `/nodes/${id2}` });
  }
  const hasPathOp = (prefix) => out.some((o) => o.path === prefix || o.path.startsWith(`${prefix}/`));
  for (const [eid, e] of Object.entries(doc.edges)) {
    if (deletedNodes.has(e.source.nodeId) || deletedNodes.has(e.target.nodeId)) {
      const p = `/edges/${eid}`;
      if (!hasPathOp(p)) out.push({ op: "remove", path: p });
    }
  }
  for (const [aid, a] of Object.entries(doc.annotations)) {
    if (a.targetId && deletedNodes.has(a.targetId)) {
      const orphan = { ...a, targetId: null, originalTargetId: a.targetId };
      if (!hasPathOp(`/annotations/${aid}`)) out.push({ op: "replace", path: `/annotations/${aid}`, value: orphan });
    }
  }
  if (deletedSources.size) {
    for (const [nid, n] of Object.entries(doc.nodes)) {
      if (deletedNodes.has(nid)) continue;
      const nextSources = n.sourceIds.filter((s) => !deletedSources.has(s));
      if (nextSources.length !== n.sourceIds.length && !hasPathOp(`/nodes/${nid}/sourceIds`)) {
        out.push({ op: "replace", path: `/nodes/${nid}/sourceIds`, value: nextSources });
      }
    }
  }
  return out;
}
class DocumentEngine {
  constructor(options = {}, permissions) {
    __publicField(this, "docs", /* @__PURE__ */ new Map());
    __publicField(this, "txLog", /* @__PURE__ */ new Map());
    __publicField(this, "events", /* @__PURE__ */ new Map());
    __publicField(this, "seq", 0);
    __publicField(this, "previews", /* @__PURE__ */ new Map());
    __publicField(this, "undoStack", /* @__PURE__ */ new Map());
    __publicField(this, "redoStack", /* @__PURE__ */ new Map());
    __publicField(this, "lastWriter", /* @__PURE__ */ new Map());
    __publicField(this, "listeners", /* @__PURE__ */ new Map());
    __publicField(this, "permissions");
    this.options = options;
    this.permissions = permissions ?? (() => true);
  }
  now() {
    return this.options.clock ? this.options.clock() : (/* @__PURE__ */ new Date()).toISOString();
  }
  assertAccess(actorId, id2) {
    if (!this.permissions(actorId, id2)) throw new Error(`PERMISSION_DENIED: actor "${actorId}" cannot access document "${id2}"`);
  }
  async putInitial(doc, opts = {}) {
    var _a2, _b2;
    this.assertValid(doc);
    const stored = this.finalizeCandidate(doc, clone(doc), false);
    if (opts.persist !== false) await ((_b2 = (_a2 = this.options).persist) == null ? void 0 : _b2.call(_a2, clone(stored), void 0, void 0, { undo: [], redo: [], writers: [] }));
    this.docs.set(stored.id, stored);
    this.txLog.set(stored.id, []);
    this.events.set(stored.id, []);
    this.lastWriter.set(stored.id, /* @__PURE__ */ new Map());
    this.undoStack.set(stored.id, []);
    this.redoStack.set(stored.id, []);
  }
  exportHistory(documentId) {
    const cloneEntry = (e) => clone(e);
    return {
      undo: (this.undoStack.get(documentId) ?? []).map(cloneEntry),
      redo: (this.redoStack.get(documentId) ?? []).map(cloneEntry),
      writers: [...(this.lastWriter.get(documentId) ?? /* @__PURE__ */ new Map()).entries()]
    };
  }
  /** Restore persisted user undo/redo stacks on service startup (bounded and shape-checked). */
  restoreHistory(documentId, history) {
    const max = this.options.maxHistory ?? 100;
    const cleanEntry = (e) => {
      if (!e || typeof e !== "object") return null;
      const raw = e;
      if (typeof raw.forwardTxId !== "string" || !Array.isArray(raw.forwardOperations) || !Array.isArray(raw.inverseOperations) || !Array.isArray(raw.affectedObjects)) return null;
      if (raw.affectedObjects.some((a) => typeof a !== "string")) return null;
      try {
        return { forwardTxId: raw.forwardTxId, forwardOperations: parseOperations(raw.forwardOperations), inverseOperations: parseOperations(raw.inverseOperations), affectedObjects: [...raw.affectedObjects] };
      } catch {
        return null;
      }
    };
    const cleanList = (list2) => (Array.isArray(list2) ? list2.map(cleanEntry).filter((e) => Boolean(e)) : []).slice(-max);
    this.undoStack.set(documentId, cleanList(history == null ? void 0 : history.undo));
    this.redoStack.set(documentId, cleanList(history == null ? void 0 : history.redo));
    const writers = /* @__PURE__ */ new Map();
    for (const pair2 of Array.isArray(history == null ? void 0 : history.writers) ? history.writers : []) {
      if (Array.isArray(pair2) && typeof pair2[0] === "string" && typeof pair2[1] === "string") writers.set(pair2[0], pair2[1]);
    }
    this.lastWriter.set(documentId, writers);
  }
  async read(id2, actorId = "local-user") {
    this.assertAccess(actorId, id2);
    const doc = this.docs.get(id2);
    if (!doc) throw new Error(`Document "${id2}" not found`);
    return clone(doc);
  }
  /** Synchronous local read for UI controllers (still enforces revision/permissions at commit). */
  readSync(id2) {
    const d = this.docs.get(id2);
    return d ? clone(d) : void 0;
  }
  listDocuments() {
    return [...this.docs.values()].map((d) => clone(d));
  }
  subscribe(id2, fn) {
    const s = this.listeners.get(id2) ?? /* @__PURE__ */ new Set();
    s.add(fn);
    this.listeners.set(id2, s);
    return () => s.delete(fn);
  }
  notify(doc) {
    for (const fn of this.listeners.get(doc.id) ?? []) fn(clone(doc));
  }
  assertValid(doc) {
    const issues = this.options.validate ? this.options.validate(doc) : [];
    if (issues.length) throw new PatchApplyError(issues.map((i) => `${i.path}: ${i.message}`).join("; "), "SEMANTIC_VALIDATION");
  }
  finalizeCandidate(base, appliedDoc, increment = true) {
    const recomputed = this.options.recompute ? this.options.recompute(appliedDoc) : appliedDoc;
    const now = this.now();
    const next2 = {
      ...recomputed,
      id: base.id,
      schemaVersion: "0.1.0",
      revision: increment ? base.revision + 1 : base.revision,
      metadata: { ...recomputed.metadata, createdAt: base.metadata.createdAt, updatedAt: now }
    };
    this.assertValid(next2);
    return next2;
  }
  recordCommit(tx, next2, affected, history) {
    this.docs.set(next2.id, next2);
    const log2 = this.txLog.get(next2.id) ?? [];
    log2.push({ tx: clone(tx), docAfter: clone(next2), changedObjects: affected, time: next2.metadata.updatedAt });
    if (log2.length > 200) log2.shift();
    this.txLog.set(next2.id, log2);
    const seq2 = ++this.seq;
    const list2 = this.events.get(next2.id) ?? [];
    list2.push({
      seq: seq2,
      event: {
        eventId: `evt-${seq2}`,
        documentId: next2.id,
        revision: next2.revision,
        actor: tx.actorId,
        kind: `canvas.${tx.origin}`,
        timestamp: next2.metadata.updatedAt,
        payload: { transactionId: tx.id, affectedObjects: affected, operationCount: tx.operations.length }
      }
    });
    if (list2.length > 2e3) list2.shift();
    this.events.set(next2.id, list2);
    if (history) {
      this.undoStack.set(next2.id, history.undo.map((e) => clone(e)));
      this.redoStack.set(next2.id, history.redo.map((e) => clone(e)));
      this.lastWriter.set(next2.id, new Map(history.writers));
    }
    this.notify(next2);
  }
  summarySince(id2, fromRevision) {
    const current2 = this.docs.get(id2);
    const log2 = (this.txLog.get(id2) ?? []).filter((e) => e.docAfter.revision > fromRevision);
    const changed = /* @__PURE__ */ new Set();
    for (const e of log2) for (const a of e.changedObjects) changed.add(a);
    return {
      fromRevision,
      toRevision: current2.revision,
      changedObjects: [...changed].sort(),
      actors: [...new Set(log2.map((e) => e.tx.actorId))]
    };
  }
  requiresPreview(doc, tx, ops, affected) {
    if (tx.origin !== "agent") return null;
    for (const op of ops) {
      if (op.op === "remove" && /^\/(nodes|edges|variables|computations|sources)\//.test(op.path)) return `Agent deletion requires user preview: ${op.path}`;
      if (op.path.startsWith("/computations") || op.path.startsWith("/sources")) return `Agent change to computation/source requires preview: ${op.path}`;
      if (op.path.endsWith("/sourceIds")) return "Agent change to data sources requires preview";
      if (op.path.startsWith("/variables/") && !op.path.endsWith("/min") && !op.path.endsWith("/max")) return `Agent variable mutation requires preview: ${op.path}`;
    }
    const existingAffected = affected.filter((k) => /^(nodes|edges)\//.test(k));
    if (existingAffected.length > 10) return `Batch modification touches ${existingAffected.length} objects (> 10 threshold)`;
    return null;
  }
  async commitTransaction(rawTx, opts = {}) {
    var _a2, _b2;
    const tx = { ...clone(rawTx), id: rawTx.id ?? `tx-${Math.random().toString(36).slice(2, 10)}` };
    const doc = this.docs.get(tx.documentId);
    if (!doc) return { status: "rejected", code: "DOCUMENT_NOT_FOUND", message: `Document ${tx.documentId} does not exist` };
    try {
      this.assertAccess(tx.actorId, doc.id);
    } catch (e) {
      return { status: "rejected", code: "PERMISSION_DENIED", message: e.message };
    }
    if (doc.revision !== tx.baseRevision) {
      return { status: "conflict", expectedRevision: tx.baseRevision, actualRevision: doc.revision, summary: this.summarySince(doc.id, tx.baseRevision) };
    }
    try {
      let ops = parseOperations(tx.operations);
      if (!opts.skipCascade) ops = expandCascadeOperations(doc, ops);
      const normalizedTx = { ...tx, operations: ops };
      const applied = applyPatchOperations(doc, normalizedTx.operations);
      for (const [nid, baseNode] of Object.entries(doc.nodes)) {
        if (!baseNode.locked) continue;
        const after = applied.document.nodes[nid];
        if (!after) {
          if (!opts.allowLocked || tx.origin !== "user") return { status: "rejected", code: "LOCKED_OBJECT", message: `Node "${nid}" is locked` };
          continue;
        }
        const otherFieldsEqual = Object.keys(after).every((k) => k === "locked" ? true : JSON.stringify(after[k]) === JSON.stringify(baseNode[k]));
        const unchanged = baseNode.locked === true && after.locked === true && otherFieldsEqual;
        const unlockOnly = after.locked === false && otherFieldsEqual;
        if (!unchanged && (!unlockOnly || tx.origin === "agent")) {
          if (!(opts.allowLocked && tx.origin === "user")) return { status: "rejected", code: "LOCKED_OBJECT", message: `Node "${nid}" is locked; unlock it explicitly first` };
        }
      }
      const previewReason = opts.approved ? null : this.requiresPreview(doc, normalizedTx, ops, applied.affectedObjects);
      if (previewReason) {
        const g = computeGhostChanges(doc, ops);
        const preview = {
          previewId: `ghost-${Math.random().toString(36).slice(2, 10)}`,
          tx: normalizedTx,
          baseRevision: doc.revision,
          operations: ops,
          inverseOperations: g.inverse,
          affectedObjects: applied.affectedObjects,
          ghost: g.ghost,
          reason: previewReason,
          createdAt: this.now()
        };
        this.previews.set(preview.previewId, preview);
        return { status: "pending", previewId: preview.previewId, baseRevision: doc.revision, preview: clone(preview) };
      }
      const next2 = this.finalizeCandidate(doc, applied.document);
      const committed = { status: "committed", revision: next2.revision, transactionId: tx.id, inverseOperations: applied.inverseOperations };
      const max = this.options.maxHistory ?? 100;
      const recordHistory = opts.recordHistory !== false && normalizedTx.origin === "user";
      const writers = new Map(this.lastWriter.get(next2.id) ?? /* @__PURE__ */ new Map());
      for (const a of applied.affectedObjects) writers.set(a, tx.id);
      let undo = (this.undoStack.get(next2.id) ?? []).map((e) => clone(e));
      let redo = (this.redoStack.get(next2.id) ?? []).map((e) => clone(e));
      if (recordHistory) {
        undo = [...undo, { forwardTxId: tx.id, forwardOperations: parseOperations(normalizedTx.operations), inverseOperations: clone(applied.inverseOperations), affectedObjects: [...applied.affectedObjects] }].slice(-max);
        redo = [];
      }
      if (opts.planHistory) {
        const planned = opts.planHistory({ undo, redo, writers, txId: tx.id, inverse: applied.inverseOperations, affected: applied.affectedObjects });
        undo = planned.undo;
        redo = planned.redo;
        writers.clear();
        for (const [k, v] of planned.writers) writers.set(k, v);
      }
      const historySnapshot = { undo: clone(undo), redo: clone(redo), writers: [...writers.entries()] };
      try {
        await ((_b2 = (_a2 = this.options).persist) == null ? void 0 : _b2.call(_a2, clone(next2), clone(tx), committed, historySnapshot));
      } catch {
        return { status: "rejected", code: "PERSISTENCE_FAILED", message: "Snapshot persistence failed; no changes were committed" };
      }
      this.recordCommit(normalizedTx, next2, applied.affectedObjects, historySnapshot);
      return committed;
    } catch (e) {
      if (e instanceof PatchApplyError) return { status: "rejected", code: e.code, message: e.message };
      const domainCode = e.code;
      return { status: "rejected", code: typeof domainCode === "string" && domainCode ? domainCode : "TRANSACTION_FAILED", message: e.message };
    }
  }
  listPreviews(documentId) {
    return [...this.previews.values()].filter((p) => !documentId || p.tx.documentId === documentId).map(clone);
  }
  getPreview(previewId) {
    const p = this.previews.get(previewId);
    return p ? clone(p) : void 0;
  }
  expandSelectionClosure(preview, selectedKeys) {
    const doc = this.docs.get(preview.tx.documentId);
    return computePreviewSelectionClosure(doc, preview, selectedKeys).keys;
  }
  async acceptPreview(previewId, selectedObjectKeys, actorId = "local-user") {
    var _a2;
    const preview = this.previews.get(previewId);
    if (!preview) return { status: "rejected", code: "PREVIEW_NOT_FOUND", message: `Preview ${previewId} not found` };
    if (!this.permissions(actorId, preview.tx.documentId)) return { status: "rejected", code: "PERMISSION_DENIED", message: "Permission denied" };
    const current2 = this.docs.get(preview.tx.documentId);
    if (!current2) return { status: "rejected", code: "DOCUMENT_NOT_FOUND", message: `Document ${preview.tx.documentId} does not exist` };
    if (current2.revision !== preview.baseRevision) {
      this.previews.delete(previewId);
      return {
        status: "conflict",
        expectedRevision: preview.baseRevision,
        actualRevision: current2.revision,
        summary: this.summarySince(current2.id, preview.baseRevision)
      };
    }
    let ops = preview.operations;
    if (selectedObjectKeys) {
      const keep = this.expandSelectionClosure(preview, selectedObjectKeys);
      ops = ops.filter((op) => {
        const segs = op.path.slice(1).split("/");
        const key = segs.length > 1 ? `${segs[0]}/${segs[1]}` : segs[0];
        return keep.has(key);
      });
      if (!ops.length) return { status: "rejected", code: "EMPTY_SELECTION", message: "No operations selected to accept" };
    }
    const res = await this.commitTransaction({ ...preview.tx, baseRevision: current2.revision, actorId, origin: "user", operations: ops }, { approved: true, allowLocked: false });
    if (res.status === "committed" && ((_a2 = this.previews.get(previewId)) == null ? void 0 : _a2.baseRevision) !== void 0) this.previews.delete(previewId);
    return res;
  }
  rejectPreview(previewId) {
    return this.previews.delete(previewId);
  }
  async undo(documentId, actorId = "local-user") {
    const stack = this.undoStack.get(documentId) ?? [];
    const entry = stack[stack.length - 1];
    const current2 = this.docs.get(documentId);
    if (!entry || !current2) return { status: "rejected", code: "NOTHING_TO_UNDO", message: "Nothing to undo" };
    const writers = this.lastWriter.get(documentId) ?? /* @__PURE__ */ new Map();
    for (const obj of entry.affectedObjects) {
      const last = writers.get(obj);
      if (last && last !== entry.forwardTxId) {
        return { status: "conflict", expectedRevision: current2.revision, actualRevision: current2.revision, summary: this.summarySince(documentId, current2.revision - 1) };
      }
    }
    const undoTxId = `undo-${entry.forwardTxId}-${current2.revision + 1}`;
    return this.commitTransaction({ id: undoTxId, documentId, baseRevision: current2.revision, actorId, origin: "user", operations: entry.inverseOperations }, {
      approved: true,
      allowLocked: true,
      recordHistory: false,
      skipCascade: true,
      planHistory: ({ undo, writers: postWriters }) => {
        const nextUndo = undo.slice(0, -1);
        const prior = nextUndo[nextUndo.length - 1];
        const mergedWriters = new Map(writers);
        for (const obj of entry.affectedObjects) mergedWriters.set(obj, prior && prior.affectedObjects.includes(obj) ? prior.forwardTxId : "");
        return { undo: nextUndo, redo: [...(this.redoStack.get(documentId) ?? []).map((e) => clone(e)), clone(entry)], writers: mergedWriters };
      }
    });
  }
  async redo(documentId, actorId = "local-user") {
    const rs = this.redoStack.get(documentId) ?? [];
    const entry = rs[rs.length - 1];
    const current2 = this.docs.get(documentId);
    if (!entry || !current2) return { status: "rejected", code: "NOTHING_TO_REDO", message: "Nothing to redo" };
    const redoTxId = `redo-${entry.forwardTxId}-${current2.revision + 1}`;
    return this.commitTransaction({ id: redoTxId, documentId, baseRevision: current2.revision, actorId, origin: "user", operations: entry.forwardOperations }, {
      approved: true,
      allowLocked: true,
      recordHistory: false,
      skipCascade: true,
      planHistory: ({ undo, txId }) => {
        const nextUndo = [...undo, { ...clone(entry), forwardTxId: txId }].slice(-(this.options.maxHistory ?? 100));
        const nextRedo = rs.slice(0, -1).map((e) => clone(e));
        const nextWriters = new Map(this.lastWriter.get(documentId) ?? /* @__PURE__ */ new Map());
        for (const obj of entry.affectedObjects) nextWriters.set(obj, txId);
        return { undo: nextUndo, redo: nextRedo, writers: nextWriters };
      }
    });
  }
  getHistoryState(documentId) {
    return { undoDepth: (this.undoStack.get(documentId) ?? []).length, redoDepth: (this.redoStack.get(documentId) ?? []).length };
  }
  getEvents(documentId, cursor = 0, limit = 100) {
    const list2 = (this.events.get(documentId) ?? []).filter((e) => e.seq > cursor);
    const sliced = list2.slice(0, Math.min(Math.max(limit, 1), 500));
    return { events: sliced.map((e) => clone(e.event)), nextCursor: sliced.length ? sliced[sliced.length - 1].seq : cursor };
  }
  getEventCursor(documentId) {
    var _a2;
    return ((_a2 = (this.events.get(documentId) ?? []).at(-1)) == null ? void 0 : _a2.seq) ?? 0;
  }
  getOldestEventCursor(documentId) {
    var _a2;
    return ((_a2 = (this.events.get(documentId) ?? [])[0]) == null ? void 0 : _a2.seq) ?? this.seq + 1;
  }
  static isStableId(id2) {
    return ID_PATTERN.test(id2);
  }
  static isPatch(op) {
    return isPatchOperation(op);
  }
}
function computePreviewSelectionClosure(baseDoc, preview, selectedKeys) {
  var _a2, _b2, _c, _d, _e;
  const ghostByKey = new Map(preview.ghost.map((g) => [g.objectKey, g]));
  const keys = new Set(selectedKeys.filter((k) => ghostByKey.has(k)));
  const implied = /* @__PURE__ */ new Set();
  const imply = (k) => {
    if (ghostByKey.has(k) && !keys.has(k)) {
      keys.add(k);
      implied.add(k);
      return true;
    }
    return false;
  };
  const keyOf = (path2) => {
    const segs = path2.slice(1).split("/");
    return segs.length > 1 ? `${segs[0]}/${segs[1]}` : segs[0];
  };
  const opsForKey = (k) => preview.operations.filter((op) => keyOf(op.path) === k);
  let changed = true;
  let guard = 0;
  while (changed && guard++ < 1e3) {
    changed = false;
    const deletedNodeIds = /* @__PURE__ */ new Set();
    for (const k of keys) {
      const g = ghostByKey.get(k);
      if (k.startsWith("nodes/") && (g.kind === "deleted" || opsForKey(k).some((o) => o.op === "remove"))) deletedNodeIds.add(k.slice(6));
    }
    for (const [id2, node] of Object.entries(baseDoc.nodes)) {
      if (node.parentId && deletedNodeIds.has(node.parentId)) {
        deletedNodeIds.add(id2);
        if (imply(`nodes/${id2}`)) changed = true;
      }
    }
    for (const g of preview.ghost) {
      if (g.kind === "deleted" && g.objectKey.startsWith("edges/")) {
        const edge = baseDoc.edges[g.objectKey.slice(6)];
        if (edge && (deletedNodeIds.has(edge.source.nodeId) || deletedNodeIds.has(edge.target.nodeId))) {
          if (imply(g.objectKey)) changed = true;
        }
      }
      if (g.objectKey.startsWith("annotations/")) {
        const annOp = opsForKey(g.objectKey).find((o) => (o.op === "replace" || o.op === "add") && typeof o.value === "object" && o.value !== null);
        const targetId = ((_a2 = annOp == null ? void 0 : annOp.value) == null ? void 0 : _a2.targetId) !== void 0 ? annOp.value.targetId : (_b2 = baseDoc.annotations[g.objectKey.slice(12)]) == null ? void 0 : _b2.targetId;
        if (targetId && deletedNodeIds.has(targetId) && g.kind === "modified") {
          if (imply(g.objectKey)) changed = true;
        }
      }
    }
    for (const k of [...keys]) {
      if (k.startsWith("nodes/")) {
        const g = ghostByKey.get(k);
        const after = g.after ?? baseDoc.nodes[k.slice(6)];
        const explicitParent = opsForKey(k).map((o) => o.path.match(/^\/nodes\/[^/]+\/parentId$/) ? o : null).filter(Boolean).pop();
        const parentId = explicitParent ? explicitParent.value : (after == null ? void 0 : after.parentId) ?? null;
        if (parentId && !deletedNodeIds.has(parentId)) {
          const pg = ghostByKey.get(`nodes/${parentId}`);
          if (pg && pg.kind === "added" && !baseDoc.nodes[parentId]) {
            if (imply(`nodes/${parentId}`)) changed = true;
          }
        }
        for (const ref2 of Object.values((after == null ? void 0 : after.bindings) ?? {})) {
          const v = ref2.split(".")[0];
          if (!baseDoc.variables[v]) {
            if (imply(`variables/${v}`)) changed = true;
          }
        }
        for (const s of (after == null ? void 0 : after.sourceIds) ?? []) {
          if (!baseDoc.sources[s]) {
            if (imply(`sources/${s}`)) changed = true;
          }
        }
      }
      if (k.startsWith("computations/")) {
        const g = ghostByKey.get(k);
        const comp = g.after;
        for (const out of (comp == null ? void 0 : comp.outputs) ?? []) if (!baseDoc.variables[out]) {
          if (imply(`variables/${out}`)) changed = true;
        }
        const scan = (val) => {
          if (typeof val === "string") for (const tok of val.match(/\b[A-Za-z_][A-Za-z0-9_]*\b/g) ?? []) {
            if ((baseDoc.variables[tok] || ghostByKey.has(`variables/${tok}`)) && !baseDoc.variables[tok]) {
              if (imply(`variables/${tok}`)) changed = true;
            }
          }
          else if (val && typeof val === "object") for (const v of Object.values(val)) scan(v);
          else if (Array.isArray(val)) for (const v of val) scan(v);
        };
        if (comp == null ? void 0 : comp.inputs) for (const v of Object.values(comp.inputs)) scan(v);
      }
    }
    for (const k of [...keys]) {
      if (!k.startsWith("edges/")) continue;
      const g = ghostByKey.get(k);
      const edge = g.after ?? baseDoc.edges[k.slice(6)];
      const surviving = (nid) => {
        var _a3;
        return baseDoc.nodes[nid] && !deletedNodeIds.has(nid) || keys.has(`nodes/${nid}`) && !deletedNodeIds.has(nid) && ((_a3 = ghostByKey.get(`nodes/${nid}`)) == null ? void 0 : _a3.kind) === "added";
      };
      for (const endpoint of [(_c = edge == null ? void 0 : edge.source) == null ? void 0 : _c.nodeId, (_d = edge == null ? void 0 : edge.target) == null ? void 0 : _d.nodeId]) {
        if (endpoint && !surviving(endpoint) && ((_e = ghostByKey.get(`nodes/${endpoint}`)) == null ? void 0 : _e.kind) === "added" && !deletedNodeIds.has(endpoint)) {
          if (imply(`nodes/${endpoint}`)) changed = true;
        }
      }
    }
  }
  return { keys, implied: [...implied].sort() };
}
const INLINE_CREATION_TOOLS = /* @__PURE__ */ new Set(["canvas_create", "canvas_create_intent", "canvas_import"]);
function validateTurnOptions(args) {
  for (const key of ["continueAfterCreate", "finishTurn"]) {
    if (args[key] !== void 0 && typeof args[key] !== "boolean") throw new Error(key + " must be a boolean");
  }
  if (args.continueAfterCreate === true && args.finishTurn === true) {
    throw new Error("continueAfterCreate and finishTurn cannot both be true");
  }
}
function completeInlineCanvasWorkflow(toolName, data, exec, continueAfterCreate = false, finishTurn = false) {
  var _a2;
  validateTurnOptions({ continueAfterCreate, finishTurn });
  if (!INLINE_CREATION_TOOLS.has(toolName) || data.presentation !== "inline" || typeof data.id !== "string" || data.status !== void 0 && !["created", "committed", "ready", "success", "ok"].includes(String(data.status))) return data;
  const inlineData = { ...data };
  delete inlineData.exportHint;
  if (finishTurn) (_a2 = exec == null ? void 0 : exec.concludeTurn) == null ? void 0 : _a2.call(exec);
  return { ...inlineData, workflow: {
    complete: true,
    inlineReady: true,
    followUpRequired: continueAfterCreate,
    nextAction: finishTurn ? "finish_and_respond" : continueAfterCreate ? "continue_requested_work" : "continue_normal_response"
  } };
}
function attachCapability(data, session, allowed, requestedId) {
  const id2 = typeof requestedId === "string" ? requestedId : data.id;
  if (typeof id2 !== "string" || !allowed.has(id2)) return;
  const artifact = data.artifact && typeof data.artifact === "object" ? data.artifact : {};
  data.artifact = { ...artifact, documentId: id2, accessKey: canvasCapability(session, id2) };
}
function workspaceUrl(base, id2) {
  const url = new URL(base);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("Invalid workspace URL");
  if (!url.pathname.endsWith("/")) url.pathname += "/";
  url.search = "";
  url.hash = "";
  url.searchParams.set("doc", id2);
  return url.toString();
}
const name = "rivulet-canvas";
const inject = ["tools"];
const storeDir = process.env.RCP_STORE_DIR || path.join(os.homedir(), ".dsh", "rivulet-canvas");
const sessions = loadGrants();
function createDiskEngine() {
  mkdirSync(storeDir, { recursive: true });
  const engine = new DocumentEngine({
    validate: (doc) => validateDocument(doc, { getPorts }).errors,
    recompute: (doc) => recomputeDocument(doc).document
  }, (actorId, documentId) => {
    if (actorId === "local-user" || actorId === "system") return true;
    const sessionId = actorId.startsWith("agent:") ? actorId.slice(6) : actorId;
    const allowed = sessions.get(sessionId);
    return Boolean(allowed == null ? void 0 : allowed.has(documentId));
  });
  for (const file of readdirSync(storeDir).filter((f) => f.endsWith(".json"))) {
    try {
      const doc = JSON.parse(readFileSync(path.join(storeDir, file), "utf8"));
      if (doc && doc.schemaVersion === "0.1.0" && doc.id) {
        void engine.putInitial(recomputeDocument(doc).document);
      }
    } catch (e) {
      console.error(`[rivulet-canvas] skipped corrupt document file ${file}:`, e.message);
    }
  }
  return engine;
}
function apply(ctx) {
  var _a2, _b2, _c;
  const bridgeUrl = process.env.RCP_BRIDGE_URL;
  const bridgeToken = process.env.RCP_BRIDGE_TOKEN;
  if (bridgeUrl && (!bridgeToken || new URL(bridgeUrl).hostname !== "127.0.0.1" || new URL(bridgeUrl).protocol !== "http:")) throw new Error("Shared bridge requires RCP_BRIDGE_TOKEN and a 127.0.0.1 HTTP URL");
  const engine = bridgeUrl ? null : createDiskEngine();
  const contexts = /* @__PURE__ */ new Map();
  const disposers = [];
  const grantCreated = (session, id2) => {
    let allowed = sessions.get(session);
    if (!allowed) {
      allowed = /* @__PURE__ */ new Set();
      sessions.set(session, allowed);
    }
    allowed.add(id2);
    touchGrant(sessions, session, id2);
    sweepGrants(sessions);
    saveGrants(sessions);
  };
  const sweepTimer = setInterval(() => {
    if (sweepGrants(sessions) > 0) saveGrants(sessions);
  }, grantSweepIntervalMs());
  (_a2 = sweepTimer.unref) == null ? void 0 : _a2.call(sweepTimer);
  disposers.push(() => clearInterval(sweepTimer));
  const onDisposed = (payload) => {
    var _a3, _b3;
    const candidate = typeof payload === "string" ? payload : payload && typeof payload === "object" ? payload : void 0;
    const sessionId = candidate && typeof candidate === "object" ? ((_a3 = candidate.agent) == null ? void 0 : _a3.id) ?? ((_b3 = candidate.session) == null ? void 0 : _b3.id) ?? candidate.id : candidate;
    if (typeof sessionId !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)) return;
    markSessionRevoked(sessions, sessionId);
    contexts.delete(sessionId);
    saveGrants(sessions);
  };
  for (const event of ["session/disposed", "agent/disposed"]) {
    const stop = (_b2 = ctx.on) == null ? void 0 : _b2.call(ctx, event, onDisposed);
    if (typeof stop === "function") disposers.push(stop);
  }
  (_c = ctx.inject) == null ? void 0 : _c.call(ctx, ["connection"], (web) => {
    web.effect(() => registerCanvasRoute(web.connection, engine, bridgeUrl, bridgeToken, sessions, contexts));
  });
  if (process.env.RCP_ENABLE_HOST_PROBE === "1") disposers.push(ctx.tools.register({
    name: "canvas_host_probe",
    description: "Verify the Rivulet Canvas native host card. Returns a counter probe without changing documents.",
    parameters: { type: "object", additionalProperties: false, properties: {} },
    output: {
      schema: { type: "object", properties: { probe: { type: "boolean" } }, required: ["probe"] },
      render: () => [{ type: "text", text: '{"probe":true}' }]
    },
    async execute() {
      return { probe: true };
    }
  }));
  for (const tool of CANVAS_TOOLS) {
    const creation = ["canvas_create", "canvas_create_intent", "canvas_import"].includes(tool.name);
    const disposer = ctx.tools.register({
      name: tool.name,
      ...tool.name === "canvas_create_intent" ? { guidance: {
        order: "TOOL_READ",
        text: "用户要求在对话中绘图、展示概念图或交互画布时，直接以 canvas_create_intent 为第一步。工具已包含完整绘图能力，禁止为绘图查找文件、源码、模板、插件或调用桌面操作。空间映射用 intent.drawing.kind=mapping，注意力或带权流程用 weighted_flow。只写语义、标签、说明和示例数据。工具自动完成排版和图形。仅当用户明确要求读取特定数据或操作其他应用时才调用其他工具。"
      } } : {},
      description: tool.description + (creation ? " Successful inline creation is ready for a normal response. Set finishTurn only to explicitly end the turn. continueAfterCreate remains available for requested follow-up work." : ""),
      parameters: creation ? {
        ...tool.parameters,
        properties: { ...tool.parameters.properties, continueAfterCreate: { type: "boolean" }, finishTurn: { type: "boolean" } }
      } : tool.parameters,
      output: {
        schema: tool.outputSchema,
        render: (_args, value) => [{ type: "text", text: JSON.stringify(value) }]
      },
      async execute(rawArgs, exec) {
        var _a3, _b3;
        const args = { ...rawArgs };
        if (creation) validateTurnOptions(args);
        const continueAfterCreate = creation && args.continueAfterCreate === true;
        const finishTurn = creation && args.finishTurn === true;
        if (creation) {
          delete args.continueAfterCreate;
          delete args.finishTurn;
        }
        const sessionId = (_a3 = exec.agent) == null ? void 0 : _a3.id;
        if (!sessionId || !/^[A-Za-z0-9_-]{1,128}$/.test(sessionId)) throw new Error("A valid agent session is required");
        if (isGrantRevoked(sessions, sessionId)) throw new Error("Agent session has been disposed");
        let allowed = sessions.get(sessionId);
        if (!allowed) {
          allowed = /* @__PURE__ */ new Set();
          sessions.set(sessionId, allowed);
        }
        const requestedId = rawArgs == null ? void 0 : rawArgs.id;
        if (typeof requestedId === "string" && !allowed.has(requestedId)) throw new Error("Document is not shared with this session");
        if ((_b3 = exec.signal) == null ? void 0 : _b3.aborted) throw new Error("Aborted");
        const activeId = typeof requestedId === "string" ? requestedId : void 0;
        beginGrantUse(sessions, sessionId, activeId);
        sweepGrants(sessions);
        if (activeId) touchGrant(sessions, sessionId, activeId);
        try {
          if (bridgeUrl) {
            const health = await fetch(new URL("/v1/health", bridgeUrl), {
              headers: { Authorization: `Bearer ${bridgeToken}` },
              signal: exec.signal
            });
            const capabilities = health.ok ? await health.json() : {};
            if (capabilities.toolSchemaVersion !== CANVAS_TOOL_SCHEMA_VERSION) {
              throw new Error("Canvas Bridge is incompatible. Stop the owned service with Stop-RivuletCanvas.cmd, run Install-RivuletCanvas.cmd again, then reopen DSH.");
            }
            const response = await fetch(new URL("/v1/tools", bridgeUrl), {
              method: "POST",
              signal: exec.signal,
              headers: { Authorization: `Bearer ${bridgeToken}`, "Content-Type": "application/json" },
              body: JSON.stringify({ name: tool.name, args, sessionId })
            });
            if (!response.ok) throw new Error(`Canvas bridge HTTP ${response.status}`);
            const result2 = await response.json();
            if (result2.ok && result2.data && ["canvas_create", "canvas_create_intent", "canvas_import"].includes(tool.name) && typeof result2.data.id === "string") grantCreated(sessionId, result2.data.id);
            if (result2.ok && result2.data) result2.data.storageMode = "shared";
            if (result2.ok && result2.data && typeof result2.data.id === "string") {
              const base = process.env.RCP_STANDALONE_URL ?? "http://127.0.0.1:4318/";
              result2.data.workspaceUrl = workspaceUrl(base, result2.data.id);
              result2.data.artifact = {
                kind: "rivulet.canvas",
                protocolVersion: "0.1.0",
                documentId: result2.data.id,
                revision: result2.data.revision ?? 0,
                title: result2.data.title ?? "Canvas",
                presentation: result2.data.presentation ?? "workspace",
                workspaceUrl: result2.data.workspaceUrl,
                summary: String(result2.data.title ?? "Canvas")
              };
              result2.data = completeInlineCanvasWorkflow(tool.name, result2.data, exec, continueAfterCreate, finishTurn);
            }
            if (result2.ok && result2.data) attachCapability(result2.data, sessionId, allowed, requestedId);
            return JSON.parse(JSON.stringify(result2));
          }
          let toolCtx = contexts.get(sessionId);
          if (!toolCtx) {
            toolCtx = createToolContext(engine, sessionId, (docId) => {
              const allow = sessions.get(sessionId);
              return Boolean(allow == null ? void 0 : allow.has(docId));
            });
            contexts.set(sessionId, toolCtx);
          }
          const result = await callCanvasTool(tool.name, args, toolCtx);
          if (result.ok && result.data && typeof result.data === "object" && "id" in result.data && ["canvas_create", "canvas_create_intent", "canvas_import"].includes(tool.name)) grantCreated(sessionId, String(result.data.id));
          if (result.ok) {
            if (tool.name === "canvas_patch" && result.data && typeof result.data === "object" && result.data.status === "committed" && typeof args.id === "string") persistDocument(engine, args.id);
            if (["canvas_create", "canvas_create_intent", "canvas_import"].includes(tool.name) && result.data && typeof result.data === "object" && "id" in result.data) persistDocument(engine, String(result.data.id));
          }
          if (result.ok && result.data && typeof result.data === "object" && "id" in result.data) {
            const data = result.data;
            if (typeof data.id === "string") {
              data.storageMode = "offline";
              data.artifact = {
                kind: "rivulet.canvas",
                protocolVersion: "0.1.0",
                documentId: data.id,
                revision: data.revision ?? 0,
                title: data.title ?? "Canvas",
                presentation: data.presentation ?? "workspace",
                summary: String(data.title ?? "Canvas")
              };
              if (data.presentation === "inline") {
                delete data.exportHint;
                result.data = completeInlineCanvasWorkflow(tool.name, data, exec, continueAfterCreate, finishTurn);
              } else if (["canvas_create", "canvas_create_intent"].includes(tool.name)) {
                data.exportHint = "Export only when the user asks to share or move this canvas to a shared workspace.";
              }
              attachCapability(result.data, sessionId, allowed, requestedId);
            }
          }
          if (result.ok && result.data && typeof result.data === "object" && typeof requestedId === "string") {
            attachCapability(result.data, sessionId, allowed, requestedId);
          }
          return JSON.parse(JSON.stringify(result));
        } finally {
          endGrantUse(sessions, sessionId, activeId);
        }
      }
    });
    disposers.push(disposer);
  }
  console.info(`[rivulet-canvas] v${release.version} registered ${CANVAS_TOOLS.length} RCP tools (${bridgeUrl ? "shared bridge" : "local store"})`);
  return () => {
    for (const d of disposers) d();
  };
}
export {
  apply,
  commonjsGlobal as c,
  getDefaultExportFromCjs as g,
  inject,
  name
};
