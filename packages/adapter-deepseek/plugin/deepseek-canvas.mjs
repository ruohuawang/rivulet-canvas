var __defProp = Object.defineProperty;
var __defNormalProp = (obj, key, value) => key in obj ? __defProp(obj, key, { enumerable: true, configurable: true, writable: true, value }) : obj[key] = value;
var __publicField = (obj, key, value) => __defNormalProp(obj, typeof key !== "symbol" ? key + "" : key, value);
import { randomUUID } from "node:crypto";
import { readFileSync, mkdirSync, writeFileSync, renameSync, unlinkSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import require$$0$1 from "process";
import require$$0$2 from "buffer";
import { createRequire } from "module";
function persistDocument(engine, id2) {
  const doc = engine.readSync(id2);
  if (!doc) return;
  const dir = process.env.RCP_STORE_DIR || path.join(os.homedir(), ".dsh", "rivulet-canvas");
  mkdirSync(dir, { recursive: true });
  const file = path.join(dir, id2.replace(/[^A-Za-z0-9_-]/g, "_") + ".json");
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(tmp, JSON.stringify(doc, null, 2), { flag: "wx", mode: 384 });
    renameSync(tmp, file);
  } finally {
    try {
      unlinkSync(tmp);
    } catch {
    }
  }
}
const grantFile = () => path.join(process.env.RCP_STORE_DIR || path.join(os.homedir(), ".dsh", "rivulet-canvas"), "session-grants.json");
function loadGrants() {
  try {
    const raw = JSON.parse(readFileSync(grantFile(), "utf8"));
    return new Map(raw.filter(([key, ids]) => /^[A-Za-z0-9_-]{1,128}$/.test(key) && Array.isArray(ids)).map(([key, ids]) => [key, new Set(ids.filter((id2) => /^[A-Za-z0-9_-]{1,128}$/.test(id2)))]));
  } catch {
    return /* @__PURE__ */ new Map();
  }
}
function saveGrants(grants) {
  const file = grantFile();
  mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + "." + randomUUID() + ".tmp";
  try {
    writeFileSync(tmp, JSON.stringify([...grants].map(([key, ids]) => [key, [...ids]])), { flag: "wx", mode: 384 });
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
var validate = {};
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
      optimizeNames(names2, constants) {
        if (!names2[this.name.str])
          return;
        if (this.rhs)
          this.rhs = optimizeExpr(this.rhs, names2, constants);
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
      optimizeNames(names2, constants) {
        if (this.lhs instanceof code_1.Name && !names2[this.lhs.str] && !this.sideEffects)
          return;
        this.rhs = optimizeExpr(this.rhs, names2, constants);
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
      optimizeNames(names2, constants) {
        this.code = optimizeExpr(this.code, names2, constants);
        return this;
      }
      get names() {
        return this.code instanceof code_1._CodeOrName ? this.code.names : {};
      }
    }
    class ParentNode extends Node2 {
      constructor(nodes = []) {
        super();
        this.nodes = nodes;
      }
      render(opts) {
        return this.nodes.reduce((code2, n) => code2 + n.render(opts), "");
      }
      optimizeNodes() {
        const { nodes } = this;
        let i = nodes.length;
        while (i--) {
          const n = nodes[i].optimizeNodes();
          if (Array.isArray(n))
            nodes.splice(i, 1, ...n);
          else if (n)
            nodes[i] = n;
          else
            nodes.splice(i, 1);
        }
        return nodes.length > 0 ? this : void 0;
      }
      optimizeNames(names2, constants) {
        const { nodes } = this;
        let i = nodes.length;
        while (i--) {
          const n = nodes[i];
          if (n.optimizeNames(names2, constants))
            continue;
          subtractNames(names2, n.names);
          nodes.splice(i, 1);
        }
        return nodes.length > 0 ? this : void 0;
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
      constructor(condition, nodes) {
        super(nodes);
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
      optimizeNames(names2, constants) {
        var _a2;
        this.else = (_a2 = this.else) === null || _a2 === void 0 ? void 0 : _a2.optimizeNames(names2, constants);
        if (!(super.optimizeNames(names2, constants) || this.else))
          return;
        this.condition = optimizeExpr(this.condition, names2, constants);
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
      optimizeNames(names2, constants) {
        if (!super.optimizeNames(names2, constants))
          return;
        this.iteration = optimizeExpr(this.iteration, names2, constants);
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
      optimizeNames(names2, constants) {
        if (!super.optimizeNames(names2, constants))
          return;
        this.iterable = optimizeExpr(this.iterable, names2, constants);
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
      optimizeNames(names2, constants) {
        var _a2, _b2;
        super.optimizeNames(names2, constants);
        (_a2 = this.catch) === null || _a2 === void 0 ? void 0 : _a2.optimizeNames(names2, constants);
        (_b2 = this.finally) === null || _b2 === void 0 ? void 0 : _b2.optimizeNames(names2, constants);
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
    function optimizeExpr(expr, names2, constants) {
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
        const c = constants[n.str];
        if (c === void 0 || names2[n.str] !== 1)
          return n;
        delete names2[n.str];
        return c;
      }
      function canOptimize(e) {
        return e instanceof code_1._Code && e._items.some((c) => c instanceof code_1.Name && names2[c.str] === 1 && constants[c.str] !== void 0);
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
    const groups = {
      number: { type: "number", rules: [] },
      string: { type: "string", rules: [] },
      array: { type: "array", rules: [] },
      object: { type: "object", rules: [] }
    };
    return {
      types: { ...groups, integer: true, boolean: true, null: true },
      rules: [{ rules: [] }, groups.number, groups.string, groups.array, groups.object],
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
  if (hasRequiredValidate) return validate;
  hasRequiredValidate = 1;
  Object.defineProperty(validate, "__esModule", { value: true });
  validate.getData = validate.KeywordCxt = validate.validateFunctionCode = void 0;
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
  validate.validateFunctionCode = validateFunctionCode;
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
  validate.KeywordCxt = KeywordCxt;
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
  validate.getData = getData;
  return validate;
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
var id = {};
var hasRequiredId;
function requireId() {
  if (hasRequiredId) return id;
  hasRequiredId = 1;
  Object.defineProperty(id, "__esModule", { value: true });
  const def2 = {
    keyword: "id",
    code() {
      throw new Error('NOT SUPPORTED: keyword "id", use "$id" for schema ID');
    }
  };
  id.default = def2;
  return id;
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
      const invalid = prec ? (0, codegen_1._)`Math.abs(Math.round(${res}) - ${res}) > 1e-${prec}` : (0, codegen_1._)`${res} !== parseInt(${res})`;
      cxt.fail$data((0, codegen_1._)`(${schemaCode} === 0 || (${res} = ${data}/${schemaCode}, ${invalid}))`);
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
        const mapping = getMapping();
        gen.if(false);
        for (const tagValue in mapping) {
          gen.elseIf((0, codegen_1._)`${tag} === ${tagValue}`);
          gen.assign(valid, applyTagSchema(mapping[tagValue]));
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
      let nodes;
      if (ctx == null ? void 0 : ctx.aliasResolveCache) {
        nodes = ctx.aliasResolveCache;
      } else {
        nodes = [];
        visit2.visit(doc, {
          Node: (_key, node) => {
            if (identity2.isAlias(node) || identity2.hasAnchor(node))
              nodes.push(node);
          }
        });
        if (ctx)
          ctx.aliasResolveCache = nodes;
      }
      let found = void 0;
      for (const node of nodes) {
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
      const pair = (ctx == null ? void 0 : ctx.mapAsMap) ? /* @__PURE__ */ new Map() : {};
      return addPairToJSMap2.addPairToJSMap(ctx, pair, this);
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
    add(pair, overwrite) {
      var _a2;
      let _pair;
      if (identity2.isPair(pair))
        _pair = pair;
      else if (!pair || typeof pair !== "object" || !("key" in pair)) {
        _pair = new Pair2.Pair(pair, pair == null ? void 0 : pair.value);
      } else
        _pair = new Pair2.Pair(pair.key, pair.value);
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
          const pair = item.items[0] || new Pair2.Pair(new Scalar2.Scalar(null));
          if (item.commentBefore)
            pair.key.commentBefore = pair.key.commentBefore ? `${item.commentBefore}
${pair.key.commentBefore}` : item.commentBefore;
          if (item.comment) {
            const cn = pair.value ?? pair.key;
            cn.comment = cn.comment ? `${item.comment}
${cn.comment}` : item.comment;
          }
          item = pair;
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
      for (const pair of this.items) {
        let key, value;
        if (identity2.isPair(pair)) {
          key = toJS2.toJS(pair.key, "", ctx);
          value = toJS2.toJS(pair.value, key, ctx);
        } else {
          key = toJS2.toJS(pair, "", ctx);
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
    ÛM<÷¦òµë(š+myÒ7F'BçW6‚‡F†—2ç6÷W&6UFö¶Vâ“°¢&WGW&â°¢G—S¢&&Æö6²ÖÖ"À¢öfg6WC¢F†—2æöfg6WBÀ¢–æFVçC¢F†—2æ–æFVçBÀ¢—FV×3¢·²7F'BÂW‡Æ–6—D¶W“¢G'VRÕÐ¢Ó°¢Ð¢66R&Ö×fÇVRÖ–æB#¢°¢F†—2æöä¶W”Æ–æRÒG'VS°¢6öç7B&WbÒvWE&We&÷2‡&VçB“°¢6öç7B7F'BÒvWDf—'7D¶W•7F'E&÷2‡&Wb“°¢&WGW&â°¢G—S¢&&Æö6²ÖÖ"À¢öfg6WC¢F†—2æöfg6WBÀ¢–æFVçC¢F†—2æ–æFVçBÀ¢—FV×3¢·²7F'BÂ¶W“¢çVÆÂÂ6W¢·F†—2ç6÷W&6UFö¶VåÒÕÐ¢Ó°¢Ð¢Ð¢&WGW&âçVÆÃ°¢Ð¢D–æFVçFVD6öÖÖVçB‡7F'BÂ–æFVçB’°¢–b‡F†—2çG—RÓÒ&6öÖÖVçB"¢&WGW&âfÇ6S°¢–b‡F†—2æ–æFVçBÃÒ–æFVçB¢&WGW&âfÇ6S°¢&WGW&â7F'BæWfW'’‚‡7B’Óâ7BçG—RÓÓÒ&æWvÆ–æR"ÇÂ7BçG—RÓÓÒ'76R"“°¢Ð¢¦Fö7VÖVçDVæB†Fö4VæB’°¢–b‡F†—2çG—RÓÒ&Fö2ÖÖöFR"’°¢–b†Fö4VæBæVæB¢Fö4VæBæVæBçW6‚‡F†—2ç6÷W&6UFö¶Vâ“°¢VÇ6P¢Fö4VæBæVæBÒ·F†—2ç6÷W&6UFö¶VåÓ°¢–b‡F†—2çG—RÓÓÒ&æWvÆ–æR"¢––VÆB¢F†—2ç÷‚“°¢Ð¢Ð¢¦Æ–æTVæB‡Fö¶Vâ’°¢7v—F6‚‡F†—2çG—R’°¢66R&6öÖÖ# ¢66R&Fö2×7F'B# ¢66R&Fö2ÖVæB# ¢66R&fÆ÷r×6WÖVæB# ¢66R&fÆ÷rÖÖÖVæB# ¢66R&Ö×fÇVRÖ–æB# ¢––VÆB¢F†—2ç÷‚“°¢––VÆB¢F†—2ç7FW‚“°¢'&V³°¢66R&æWvÆ–æR# ¢F†—2æöä¶W”Æ–æRÒfÇ6S°¢òòfÆÇF‡&÷Vv€¢66R'76R# ¢66R&6öÖÖVçB# ¢FVfVÇC ¢–b‡Fö¶VâæVæB¢Fö¶VâæVæBçW6‚‡F†—2ç6÷W&6UFö¶Vâ“°¢VÇ6P¢Fö¶VâæVæBÒ·F†—2ç6÷W&6UFö¶VåÓ°¢–b‡F†—2çG—RÓÓÒ&æWvÆ–æR"¢––VÆB¢F†—2ç÷‚“°¢Ð¢Ð¢Ð¢'6W"å'6W"Ò'6W#°¢&WGW&â'6W#°§Ð§f"V&Æ–4’Ò·Ó°§f"†5&WV—&VEV&Æ–4“°¦gVæ7F–öâ&WV—&UV&Æ–4’‚’°¢–b††5&WV—&VEV&Æ–4’’&WGW&âV&Æ–4“°¢†5&WV—&VEV&Æ–4’Ò°¢f"6ö×÷6W#"Ò&WV—&T6ö×÷6W"‚“°¢f"Fö7VÖVçC"Ò&WV—&TFö7VÖVçB‚“°¢f"W'&÷'3"Ò&WV—&TW'&÷'2‚“°¢f"Æös"Ò&WV—&TÆör‚“°¢f"–FVçF—G“"Ò&WV—&T–FVçF—G’‚“°¢f"Æ–æT6÷VçFW#"Ò&WV—&TÆ–æT6÷VçFW"‚“°¢f"'6W#"Ò&WV—&U'6W"‚“°¢gVæ7F–öâ'6T÷F–öç2†÷F–öç2’°¢6öç7B&WGG”W'&÷'2Ò÷F–öç2ç&WGG”W'&÷'2ÓÒfÇ6S°¢6öç7BÆ–æT6÷VçFW"CÒ÷F–öç2æÆ–æT6÷VçFW"ÇÂ&WGG”W'&÷'2bbæWrÆ–æT6÷VçFW#"äÆ–æT6÷VçFW"‚’ÇÂçVÆÃ°¢&WGW&â²Æ–æT6÷VçFW#¢Æ–æT6÷VçFW"CÂ&WGG”W'&÷'2Ó°¢Ð¢gVæ7F–öâ'6TÆÄFö7VÖVçG2‡6÷W&6RÂ÷F–öç2Ò·Ò’°¢6öç7B²Æ–æT6÷VçFW#¢Æ–æT6÷VçFW#2Â&WGG”W'&÷'2ÒÒ'6T÷F–öç2†÷F–öç2“°¢6öç7B'6W"CÒæWr'6W#"å'6W"†Æ–æT6÷VçFW#2ÓÒçVÆÂòfö–B¢Æ–æT6÷VçFW#2æFDæWtÆ–æR“°¢6öç7B6ö×÷6W"CÒæWr6ö×÷6W#"ä6ö×÷6W"†÷F–öç2“°¢6öç7BFö72Ò'&’æg&öÒ†6ö×÷6W"Cæ6ö×÷6R‡'6W"Cç'6R‡6÷W&6R’’“°¢–b‡&WGG”W'&÷'2bbÆ–æT6÷VçFW#2¢f÷"†6öç7BFö2öbFö72’°¢Fö2æW'&÷'2æf÷$V6‚†W'&÷'3"ç&WGF–g”W'&÷"‡6÷W&6RÂÆ–æT6÷VçFW#2’“°¢Fö2çv&æ–æw2æf÷$V6‚†W'&÷'3"ç&WGF–g”W'&÷"‡6÷W&6RÂÆ–æT6÷VçFW#2’“°¢Ð¢–b†Fö72æÆVæwF‚â¢&WGW&âFö73°¢&WGW&âö&¦V7Bæ76–vâ…µÒÂ²V×G“¢G'VRÒÂ6ö×÷6W"Cç7G&VÔ–æfò‚’“°¢Ð¢gVæ7F–öâ'6TFö7VÖVçB‡6÷W&6RÂ÷F–öç2Ò·Ò’°¢6öç7B²Æ–æT6÷VçFW#¢Æ–æT6÷VçFW#2Â&WGG”W'&÷'2ÒÒ'6T÷F–öç2†÷F–öç2“°¢6öç7B'6W"CÒæWr'6W#"å'6W"†Æ–æT6÷VçFW#2ÓÒçVÆÂòfö–B¢Æ–æT6÷VçFW#2æFDæWtÆ–æR“°¢6öç7B6ö×÷6W"CÒæWr6ö×÷6W#"ä6ö×÷6W"†÷F–öç2“°¢ÆWBFö2ÒçVÆÃ°¢f÷"†6öç7BöFö2öb6ö×÷6W"Cæ6ö×÷6R‡'6W"Cç'6R‡6÷W&6R’ÂG'VRÂ6÷W&6RæÆVæwF‚’’°¢–b‚Fö2¢Fö2ÒöFö3°¢VÇ6R–b†Fö2æ÷F–öç2æÆötÆWfVÂÓÒ'6–ÆVçB"’°¢Fö2æW'&÷'2çW6‚†æWrW'&÷'3"å”ÔÅ'6TW'&÷"…öFö2ç&ævRç6Æ–6RƒÂ"’Â$ÕTÅD•ÄUôDô52"Â%6÷W&6R6öçF–ç2×VÇF—ÆRFö7VÖVçG3²ÆV6RW6R”ÔÂç'6TÆÄFö7VÖVçG2‚’"’“°¢'&V³°¢Ð¢Ð¢–b‡&WGG”W'&÷'2bbÆ–æT6÷VçFW#2’°¢Fö2æW'&÷'2æf÷$V6‚†W'&÷'3"ç&WGF–g”W'&÷"‡6÷W&6RÂÆ–æT6÷VçFW#2’“°¢Fö2çv&æ–æw2æf÷$V6‚†W'&÷'3"ç&WGF–g”W'&÷"‡6÷W&6RÂÆ–æT6÷VçFW#2’“°¢Ð¢&WGW&âFö3°¢Ð¢gVæ7F–öâ'6R‡7&2Â&Wf—fW"Â÷F–öç2’°¢ÆWB÷&Wf—fW"Òfö–B°¢–b‡G—Vöb&Wf—fW"ÓÓÒ&gVæ7F–öâ"’°¢÷&Wf—fW"Ò&Wf—fW#°¢ÒVÇ6R–b†÷F–öç2ÓÓÒfö–Bbb&Wf—fW"bbG—Vöb&Wf—fW"ÓÓÒ&ö&¦V7B"’°¢÷F–öç2Ò&Wf—fW#°¢Ð¢6öç7BFö2Ò'6TFö7VÖVçB‡7&2Â÷F–öç2“°¢–b‚Fö2¢&WGW&âçVÆÃ°¢Fö2çv&æ–æw2æf÷$V6‚‚‡v&æ–ær’ÓâÆös"çv&â†Fö2æ÷F–öç2æÆötÆWfVÂÂv&æ–ær’“°¢–b†Fö2æW'&÷'2æÆVæwF‚â’°¢–b†Fö2æ÷F–öç2æÆötÆWfVÂÓÒ'6–ÆVçB"¢F‡&÷rFö2æW'&÷'5³Ó°¢VÇ6P¢Fö2æW'&÷'2ÒµÓ°¢Ð¢&WGW&âFö2çFô¥2„ö&¦V7Bæ76–vâ‡²&Wf—fW#¢÷&Wf—fW"ÒÂ÷F–öç2’“°¢Ð¢gVæ7F–öâ7G&–æv–g“"‡fÇVRÂ&WÆ6W"Â÷F–öç2’°¢ÆWB÷&WÆ6W"ÒçVÆÃ°¢–b‡G—Vöb&WÆ6W"ÓÓÒ&gVæ7F–öâ"ÇÂ'&’æ—4'&’‡&WÆ6W"’’°¢÷&WÆ6W"Ò&WÆ6W#°¢ÒVÇ6R–b†÷F–öç2ÓÓÒfö–Bbb&WÆ6W"’°¢÷F–öç2Ò&WÆ6W#°¢Ð¢–b‡G—Vöb÷F–öç2ÓÓÒ'7G&–ær"¢÷F–öç2Ò÷F–öç2æÆVæwFƒ°¢–b‡G—Vöb÷F–öç2ÓÓÒ&çVÖ&W""’°¢6öç7B–æFVçBÒÖF‚ç&÷VæB†÷F–öç2“°¢÷F–öç2Ò–æFVçBÂòfö–B¢–æFVçBâ‚ò²–æFVçC¢‚Ò¢²–æFVçBÓ°¢Ð¢–b‡fÇVRÓÓÒfö–B’°¢6öç7B²¶VWVæFVf–æVBÒÒ÷F–öç2óò&WÆ6W"óò·Ó°¢–b‚¶VWVæFVf–æVB¢&WGW&âfö–B°¢Ð¢–b†–FVçF—G“"æ—4Fö7VÖVçB‡fÇVR’bb÷&WÆ6W"¢&WGW&âfÇVRçFõ7G&–ær†÷F–öç2“°¢&WGW&âæWrFö7VÖVçC"äFö7VÖVçB‡fÇVRÂ÷&WÆ6W"Â÷F–öç2’çFõ7G&–ær†÷F–öç2“°¢Ð¢V&Æ–4’ç'6RÒ'6S°¢V&Æ–4’ç'6TÆÄFö7VÖVçG2Ò'6TÆÄFö7VÖVçG3°¢V&Æ–4’ç'6TFö7VÖVçBÒ'6TFö7VÖVçC°¢V&Æ–4’ç7G&–æv–g’Ò7G&–æv–g“#°¢&WGW&âV&Æ–4“°§Ð§f"†5&WV—&VDF—7C°¦gVæ7F–öâ&WV—&TF—7B‚’°¢–b††5&WV—&VDF—7B’&WGW&âF—7C°¢†5&WV—&VDF—7BÒ°¢f"6ö×÷6W#"Ò&WV—&T6ö×÷6W"‚“°¢f"Fö7VÖVçC"Ò&WV—&TFö7VÖVçB‚“°¢f"66†VÖ"Ò&WV—&U66†VÖ‚“°¢f"W'&÷'3"Ò&WV—&TW'&÷'2‚“°¢f"Æ–3"Ò&WV—&TÆ–2‚“°¢f"–FVçF—G“"Ò&WV—&T–FVçF—G’‚“°¢f"—#"Ò&WV—&U—"‚“°¢f"66Æ#"Ò&WV—&U66Æ"‚“°¢f"”ÔÄÖ"Ò&WV—&U”ÔÄÖ‚“°¢f"”ÔÅ6W"Ò&WV—&U”ÔÅ6W‚“°¢f"77C"Ò&WV—&T77B‚“°¢f"ÆW†W#"Ò&WV—&TÆW†W"‚“°¢f"Æ–æT6÷VçFW#"Ò&WV—&TÆ–æT6÷VçFW"‚“°¢f"'6W#"Ò&WV—&U'6W"‚“°¢f"V&Æ–4“"Ò&WV—&UV&Æ–4’‚“°¢f"f—6—C"Ò&WV—&Uf—6—B‚“°¢F—7Bä6ö×÷6W"Ò6ö×÷6W#"ä6ö×÷6W#°¢F—7BäFö7VÖVçBÒFö7VÖVçC"äFö7VÖVçC°¢F—7Bå66†VÖÒ66†VÖ"å66†VÖ°¢F—7Bå”ÔÄW'&÷"ÒW'&÷'3"å”ÔÄW'&÷#°¢F—7Bå”ÔÅ'6TW'&÷"ÒW'&÷'3"å”ÔÅ'6TW'&÷#°¢F—7Bå”ÔÅv&æ–ærÒW'&÷'3"å”ÔÅv&æ–æs°¢F—7BäÆ–2ÒÆ–3"äÆ–3°¢F—7Bæ—4Æ–2Ò–FVçF—G“"æ—4Æ–3°¢F—7Bæ—46öÆÆV7F–öâÒ–FVçF—G“"æ—46öÆÆV7F–öã°¢F—7Bæ—4Fö7VÖVçBÒ–FVçF—G“"æ—4Fö7VÖVçC°¢F—7Bæ—4ÖÒ–FVçF—G“"æ—4Ö°¢F—7Bæ—4æöFRÒ–FVçF—G“"æ—4æöFS°¢F—7Bæ—5—"Ò–FVçF—G“"æ—5—#°¢F—7Bæ—566Æ"Ò–FVçF—G“"æ—566Æ#°¢F—7Bæ—56WÒ–FVçF—G“"æ—56W°¢F—7Bå—"Ò—#"å—#°¢F—7Bå66Æ"Ò66Æ#"å66Æ#°¢F—7Bå”ÔÄÖÒ”ÔÄÖ"å”ÔÄÖ°¢F—7Bå”ÔÅ6WÒ”ÔÅ6W"å”ÔÅ6W°¢F—7Bä55BÒ77C#°¢F—7BäÆW†W"ÒÆW†W#"äÆW†W#°¢F—7BäÆ–æT6÷VçFW"ÒÆ–æT6÷VçFW#"äÆ–æT6÷VçFW#°¢F—7Bå'6W"Ò'6W#"å'6W#°¢F—7Bç'6RÒV&Æ–4“"ç'6S°¢F—7Bç'6TÆÄFö7VÖVçG2ÒV&Æ–4“"ç'6TÆÄFö7VÖVçG3°¢F—7Bç'6TFö7VÖVçBÒV&Æ–4“"ç'6TFö7VÖVçC°¢F—7Bç7G&–æv–g’ÒV&Æ–4“"ç7G&–æv–g“°¢F—7Bçf—6—BÒf—6—C"çf—6—C°¢F—7Bçf—6—D7–æ2Òf—6—C"çf—6—D7–æ3°¢&WGW&âF—7C°§Ð§f"F—7DW‡÷'G2Ò&WV—&TF—7B‚“°¦6Æ72Vç6fT–×÷'DW'&÷"W‡FVæG2W'&÷"°¢6öç7G'V7F÷"†ÖW76vR’°¢7WW"†ÖW76vR“°¢F†—2ææÖRÒ%Vç6fT–×÷'DW'&÷"#°¢Ð§Ð¦6Æ72Vç7W÷'FVEfW'6–öäW'&÷"W‡FVæG2W'&÷"°¢6öç7G'V7F÷"‡fW'6–öã"Â&r’°¢7WW"†Vç7W÷'FVB$566†VÖfW'6–öâ"G·fW'6–öã'Ò#²W‡V7FVBÖ¦÷"ƒãã’âW‡÷'BF†R&W6W'fVB÷&–v–æÂFò&÷VæB×G&—æ“°¢F†—2çfW'6–öâÒfW'6–öã#°¢F†—2ç&rÒ&s°¢F†—2ææÖRÒ%Vç7W÷'FVEfW'6–öäW'&÷"#°¢Ð§Ð¦gVæ7F–öâ7F&ÆT6ÆöæR‡fÇVR’°¢&WGW&â7G'V7GW&VD6ÆöæR‡fÇVR“°§Ð¦gVæ7F–öâ6÷'D¶W—2‡fÇVR’°¢–b„'&’æ—4'&’‡fÇVR’’&WGW&âfÇVRæÖ‡6÷'D¶W—2“°¢–b‡fÇVRbbG—VöbfÇVRÓÓÒ&ö&¦V7B"’°¢6öç7B÷WBÒ·Ó°¢f÷"†6öç7B¶W’öbö&¦V7Bæ¶W—2‡fÇVR’ç6÷'B‚’’÷WE¶¶W•ÒÒ6÷'D¶W—2‡fÇVU¶¶W•Ò“°¢&WGW&â÷WC°¢Ð¢&WGW&âfÇVS°§Ð¦gVæ7F–öâ6æöæ–6Ä§6öâ†Fö2’°¢&WGW&â¥4ôâç7G&–æv–g’‡6÷'D¶W—2†Fö2’“°§Ð¦gVæ7F–öâ'6U–ÖÅ6fR‡FW‡C"’°¢6öç7B'—FW2ÒæWrFW‡DVæ6öFW"‚’æVæ6öFR‡FW‡C"’æ'—FTÆVæwFƒ°¢–b†'—FW2âÔ…ôDô5TÔTåEô%•DU2’F‡&÷ræWrVç6fT–×÷'DW'&÷"†–çWBW†6VVG2TÔ"Æ–Ö—B‚G¶'—FW7Ò'—FW2–“°¢ÆWBFö3°¢G'’°¢Fö2ÒF—7DW‡÷'G2ç'6TFö7VÖVçB‡FW‡C"Â²fW'6–öã¢#ã""Â7G&–7C¢G'VRÂVæ—VT¶W—3¢G'VRÒ“°¢Ò6F6‚†R’°¢F‡&÷ræWrVç6fT–×÷'DW'&÷"†–çfÆ–B”ÔÂ7–çFƒ¢G¶RæÖW76vWÖ“°¢Ð¢–b†Fö2æW'&÷'2æÆVæwF‚’F‡&÷ræWrVç6fT–×÷'DW'&÷"†Fö2æW'&÷'2æÖ‚†R’ÓâRæÖW76vR’æ¦ö–â‚#²"’“°¢6öç7B4dUõ”ÔÅõDu3"Òò¢õõU$Uõò¢òæWr6WB…°¢""À¢'Fs§–ÖÂæ÷&rÃ##§7G""À¢'Fs§–ÖÂæ÷&rÃ##¦–çB"À¢'Fs§–ÖÂæ÷&rÃ##¦fÆöB"À¢'Fs§–ÖÂæ÷&rÃ##¦&ööÂ"À¢'Fs§–ÖÂæ÷&rÃ##¦çVÆÂ"À¢'Fs§–ÖÂæ÷&rÃ##§6W"À¢'Fs§–ÖÂæ÷&rÃ##¦Ö ¢Ò“°¢ÆWB7W7FöÕFrÒçVÆÃ°¢F—7DW‡÷'G2çf—6—B†Fö2Â°¢æöFR…ö¶W’ÂæöFR’°¢–b†F—7DW‡÷'G2æ—4æöFR†æöFR’bbæöFRçFrbb4dUõ”ÔÅõDu3"æ†2†æöFRçFr’’°¢7W7FöÕFrÒæöFRçFs°¢&WGW&âF—7DW‡÷'G2çf—6—Bä%$T³°¢Ð¢&WGW&âfö–B°¢Ð¢Ò“°¢–b†7W7FöÕFr’F‡&÷ræWrVç6fT–×÷'DW'&÷"†7W7FöÒ÷"Vç6fR”ÔÂFw2&Rf÷&&–FFVã¢G¶7W7FöÕFwÖ“°¢ÆWB7DFWF‚Ò°¢gVæ7F–öâÖV7W&R†âÂFWF‚’°¢7DFWF‚ÒÖF‚æÖ‚†7DFWF‚ÂFWF‚“°¢–b†7DFWF‚âC’&WGW&ã°¢–b†F—7DW‡÷'G2æ—4Ö†â’’f÷"†6öç7B—FVÒöbâæ—FV×2’ÖV7W&R†—FVÒçfÇVRÂFWF‚²“°¢VÇ6R–b†F—7DW‡÷'G2æ—56W†â’’f÷"†6öç7B—FVÒöbâæ—FV×2’ÖV7W&R†—FVÒÂFWF‚²“°¢Ð¢ÖV7W&R†Fö2æ6öçFVçG2Â“°¢–b†7DFWF‚âC’F‡&÷ræWrVç6fT–×÷'DW'&÷"†”ÔÂ7G'V7GW&RFWF‚W†6VVG2C†v÷BâG¶7DFWF‡Ò–“°¢ÆWBfÇVS°¢G'’°¢fÇVRÒFö2çFô¥2‡²Ö„Æ–46÷VçC¢SÂÖ4Ö¢fÇ6RÒ“°¢Ò6F6‚†R’°¢F‡&÷ræWrVç6fT–×÷'DW'&÷"†”ÔÂÆ–2öÖFW&–Æ—¦F–öâÆ–Ö—BW†6VVFVC¢G¶RæÖW76vWÖ“°¢Ð¢ÆWBW‡æFVC°¢G'’°¢W‡æFVBÒ¥4ôâç7G&–æv–g’‡fÇVR“°¢Ò6F6‚†R’°¢F‡&÷ræWrVç6fT–×÷'DW'&÷"†–çfÆ–B”ÔÂ&VfW&Væ6Rw&ƒ¢G¶RæÖW76vWÖ“°¢Ð¢–b†æWrFW‡DVæ6öFW"‚’æVæ6öFR†W‡æFVB’æ'—FTÆVæwF‚âÔ…ôDô5TÔTåEô%•DU2’F‡&÷ræWrVç6fT–×÷'DW'&÷"‚$W‡æFVB”ÔÂW†6VVG2TÔ"Æ–Ö—B"“°¢fÇVRÒ¥4ôâç'6R†W‡æFVB“°¢6öç7BVç6fRÒf–æEVç6fUfÇVR‡fÇVRÂC“°¢–b‡Vç6fR’F‡&÷ræWrVç6fT–×÷'DW'&÷"‡Vç6fR“°¢&WGW&âfÇVS°§Ð¦gVæ7F–öâ6W&–Æ—¦U–ÖÂ†Fö2’°¢&WGW&âF—7DW‡÷'G2ç7G&–æv–g’†Fö2Â²fW'6–öã¢#ã""ÂÆ–æUv–GFƒ¢Â6÷'DÖVçG&–W3¢G'VRÒ“°§Ð¦gVæ7F–öâW‡÷'DÖ&¶F÷vâ†Fö2’°¢6öç7Bf—6–&ÆRÒö&¦V7BçfÇVW2†Fö2ææöFW2’æf–ÇFW"‚†â’Óââæ†–FFVâ’ç6÷'B‚†Â"’Óâç¢Ò"ç¢“°¢6öç7BÆ–æW2Ò°¢2G¶Fö2çF—FÆWÖÀ¢""À¢â&—gVÆWB6çf2ÆG¶Fö2ç66†VÖfW'6–öçÕÆ+rFö7VÖVçBÆG¶Fö2æ–GÕÆ+r&Wf—6–öâG¶Fö2ç&Wf—6–öçÒ+rG·f—6–&ÆRæÆVæwF‡Òö&¦V7G6À¢""À¢"22ö&¦V7G2"À¢" ¢Ó°¢f÷"†6öç7BæöFRöbf—6–&ÆRç6Æ–6RƒÂS’’°¢6öç7BÆ&VÂÒG—VöbæöFRç&÷2æÆ&VÂÓÓÒ'7G&–ær"òæöFRç&÷2æÆ&VÂ¢G—VöbæöFRç&÷2çFW‡BÓÓÒ'7G&–ær"òæöFRç&÷2çFW‡B¢æöFRçG—S°¢6öç7B6ÆVâÒÆ&VÂç&WÆ6R‚õÇ2²örÂ""’ç6Æ–6RƒÂc“°¢Æ–æW2çW6‚†ÒÆG¶æöFRæ–GÕÆ¢¢G¶6ÆVçÒ¢¢‚G¶æöFRçG—WÒ’B‚G´ÖF‚ç&÷VæB†æöFRçG&ç6f÷&Òç‚—ÒÂG´ÖF‚ç&÷VæB†æöFRçG&ç6f÷&Òç’—Ò–“°¢Ð¢–b‡f—6–&ÆRæÆVæwF‚âS’Æ–æW2çW6‚†Ò(
bæBG·f—6–&ÆRæÆVæwF‚ÒSÒÖ÷&Rö&¦V7G6“°¢6öç7Bææ÷FF–öç2Òö&¦V7BçfÇVW2†Fö2æææ÷FF–öç2’æf–ÇFW"‚†’Óâç&W6öÇfVB“°¢–b†ææ÷FF–öç2æÆVæwF‚’°¢Æ–æW2çW6‚‚""Â"22÷Vâææ÷FF–öç2"Â""“°¢f÷"†6öç7Böbææ÷FF–öç2ç6Æ–6RƒÂ#’’°¢Æ–æW2çW6‚†ÒG¶çFW‡Bç&WÆ6R‚õÇ2²örÂ""’ç6Æ–6RƒÂ#C—Ò†WF†÷#¢G¶æWF†÷$–GÒG¶çF&vWD–BòÂF&vWC¢ÆG¶çF&vWD–GÕÆ¢æ÷&–v–æÅF&vWD–BòÂ÷'†æVBg&öÒÆG¶æ÷&–v–æÅF&vWD–GÕÆ¢"'Ò–“°¢Ð¢Ð¢Æ–æW2çW6‚‚""Â"226æöæ–6ÂFö7VÖVçB…&—gVÆWB6çf2”ÔÂ’"Â""Â&&—gVÆWBÖ6çf2"Â6W&–Æ—¦U–ÖÂ†Fö2’çG&–ÔVæB‚’Â&"Â""“°¢&WGW&âÆ–æW2æ¦ö–â‚%Æâ"“°§Ð¦gVæ7F–öâW‡G&7D–×÷'E–ÆöB‡FW‡C"’°¢–b‡G—VöbFW‡C"ÓÒ'7G&–ær"ÇÂFW‡C"æÆVæwF‚ÓÓÒ’F‡&÷ræWrVç6fT–×÷'DW'&÷"‚$–×÷'B–çWB—2V×G’"“°¢6öç7B'—FW2ÒæWrFW‡DVæ6öFW"‚’æVæ6öFR‡FW‡C"’æ'—FTÆVæwFƒ°¢–b†'—FW2âÔ…ôDô5TÔTåEô%•DU2’F‡&÷ræWrVç6fT–×÷'DW'&÷"†–çWBW†6VVG2TÔ"Æ–Ö—B‚G¶'—FW7Ò'—FW2–“°¢6öç7BG&–ÖÖVD–çWBÒFW‡C"çG&–Ò‚“°¢6öç7BFö¶VäÖF6‚ÒG&–ÖÖVD–çWBç7F'G5v—F‚‚'²"’bbG&–ÖÖVD–çWBç7F'G5v—F‚‚%²"’òFW‡C"æÖF6‚‚õ$55Eƒ¢…´Õ¦×£Ó•òÕÒ²’ò’¢çVÆÃ°¢–b‡Fö¶VäÖF6‚’°¢G'’°¢6öç7BFö¶VâÒFö¶VäÖF6…³Ó°¢6öç7BFFVBÒFö¶Vâç&WÆ6R‚òÒörÂ"²"’ç&WÆ6R‚õòörÂ"ò"’²#Ò"ç&WVB‚ƒBÒFö¶VâæÆVæwF‚RB’RB“°¢6öç7B&–æ'“"ÒFö"‡FFVB“°¢6öç7B'—FW3"ÒæWrV–çC„'&’†&–æ'“"æÆVæwF‚“°¢f÷"†ÆWB’Ò²’Â&–æ'“"æÆVæwFƒ²’²²’'—FW3%¶•ÒÒ&–æ'“"æ6†$6öFTB†’“°¢6öç7B§6öåFW‡BÒæWrFW‡DFV6öFW"‚’æFV6öFR†'—FW3"“°¢–b†æWrFW‡DVæ6öFW"‚’æVæ6öFR†§6öåFW‡B’æ'—FTÆVæwF‚âÔ…ôDô5TÔTåEô%•DU2’F‡&÷ræWrVç6fT–×÷'DW'&÷"‚$FV6öFVB6öçFW‡BFö¶VâW†6VVG2TÔ"Æ–Ö—B"“°¢6öç7B'6VBÒ¥4ôâç'6R†§6öåFW‡B“°¢6öç7BVç6fRÒf–æEVç6fUfÇVR‡'6VBÂC“°¢–b‡Vç6fR’F‡&÷ræWrVç6fT–×÷'DW'&÷"‡Vç6fR“°¢&WGW&â²f÷&ÖC¢&§6öâ"Â–ÆöC¢'6VBÓ°¢Ò6F6‚†R’°¢–b†R–ç7Fæ6VöbVç6fT–×÷'DW'&÷"’F‡&÷rS°¢F‡&÷ræWrVç6fT–×÷'DW'&÷"†–çfÆ–B÷'F&ÆR6öçFW‡BFö¶Vã¢G¶RæÖW76vWÖ“°¢Ð¢Ð¢6öç7BfVæ6VBÒFW‡C"æÖF6‚‚ö&—gVÆWBÖ6çf5µåÆåÒ¥Æâ…µÇ5Å5Ò£ò•Ææò’óòFW‡C"æÖF6‚‚öƒó§–ÖÇÇ–ÖÇÆ§6öâ•Æâ…µÇ5Å5Ò£ò•Ææò“°¢6öç7B6æF–FFRÒfVæ6VBòfVæ6VE³Ò¢FW‡C"çG&–Ò‚“°¢6öç7BG&–ÖÖVBÒ6æF–FFRçG&–Ò‚“°¢–b‡G&–ÖÖVBç7F'G5v—F‚‚'²"’ÇÂG&–ÖÖVBç7F'G5v—F‚‚%²"’’°¢G'’°¢6öç7B'6VBÒ¥4ôâç'6R‡G&–ÖÖVB“°¢6öç7BVç6fRÒf–æEVç6fUfÇVR‡'6VBÂC“°¢–b‡Vç6fR’F‡&÷ræWrVç6fT–×÷'DW'&÷"‡Vç6fR“°¢&WGW&â²f÷&ÖC¢&§6öâ"Â–ÆöC¢'6VBÓ°¢Ò6F6‚†R’°¢–b†R–ç7Fæ6VöbVç6fT–×÷'DW'&÷"’F‡&÷rS°¢F‡&÷ræWrVç6fT–×÷'DW'&÷"†–çfÆ–B¥4ôã¢G¶RæÖW76vWÖ“°¢Ð¢Ð¢&WGW&â²f÷&ÖC¢'–ÖÂ"Â–ÆöC¢'6U–ÖÅ6fR†6æF–FFR’Ó°§Ð¦6öç7BÖ–w&F–öç2Ò°¢°¢g&öÓ¢#ãã"À¢Fó¢#ãã"À¢Ö–w&FS¢†–çWB’Óâ‡²ââæ–çWBÂ66†VÖfW'6–öã¢#ãã"Ò¢Ð¥Ó°¦gVæ7F–öâÖ–w&FTFö7VÖVçB‡&rÂ÷F–öç2’°¢–b‚&rÇÂG—Vöb&rÓÒ&ö&¦V7B"’F‡&÷ræWrVç6fT–×÷'DW'&÷"‚%&ö÷BFö7VÖVçB×W7B&RÖ–æröö&¦V7B"“°¢6öç7BfW'6–öã"Ò&rç66†VÖfW'6–öã°¢–b‡G—VöbfW'6–öã"ÓÒ'7G&–ær"’F‡&÷ræWrVç6fT–×÷'DW'&÷"‚'66†VÖfW'6–öâ—2&WV—&VB"“°¢6öç7BÖ¦÷"ÒçVÖ&W"‡fW'6–öã"ç7Æ—B‚"â"•³Ò“°¢–b‚çVÖ&W"æ—4–çFVvW"†Ö¦÷"’ÇÂÖ¦÷"ÓÒ’F‡&÷ræWrVç7W÷'FVEfW'6–öäW'&÷"‡fW'6–öã"Â7F&ÆT6ÆöæR‡&r’“°¢6öç7B&6·WÒ7F&ÆT6ÆöæR‡&r“°¢ÆWB7W'&VçC"Ò7F&ÆT6ÆöæR‡&r“°¢6öç7BÆ–VBÒµÓ°¢6öç7BF&vWEfW'6–öâÒ÷F–öç2bb÷F–öç2çF&vWEfW'6–öâÇÂ44„TÔõdU%4”ôã°¢ÆWBwV&BÒ°¢v†–ÆR†7W'&VçC"ç66†VÖfW'6–öâÓÒF&vWEfW'6–öâbbwV&B²²Â#’°¢6öç7B7FWÒÖ–w&F–öç2æf–æB‚†Ò’ÓâÒæg&öÒÓÓÒ7W'&VçC"ç66†VÖfW'6–öâ“°¢–b‚7FW’F‡&÷ræWrVç7W÷'FVEfW'6–öäW'&÷"†7W'&VçC"ç66†VÖfW'6–öâÂ&6·W“°¢6öç7BæW‡C"Ò7FWæÖ–w&FR‡7F&ÆT6ÆöæR†7W'&VçC"’“°¢–b„¥4ôâç7G&–æv–g’†æW‡C"’ÓÓÒ¥4ôâç7G&–æv–g’†7W'&VçC"’bb7FWæg&öÒÓÓÒ7FWçFò’F‡&÷ræWrW'&÷"‚$Ö–w&F–öâ7–6ÆR"“°¢7W'&VçC"ÒæW‡C#°¢Æ–VBçW6‚†G·7FWæg&ö×ÒÓâG·7FWçF÷Ö“°¢Ð¢–b†7W'&VçC"ç66†VÖfW'6–öâÓÒ44„TÔõdU%4”ôâ’F‡&÷ræWrVç7W÷'FVEfW'6–öäW'&÷"†7W'&VçC"ç66†VÖfW'6–öâÂ&6·W“°¢76W'EfÆ–DFö7VÖVçB†7W'&VçC"Â÷F–öç2“°¢&WGW&â²Fö7VÖVçC¢7W'&VçC"Â&6·WÂÆ–VBÓ°§Ð¦gVæ7F–öâ'6TæEfÆ–FFT–×÷'B‡FW‡C"Â÷F–öç2’°¢6öç7B²–ÆöBÒÒW‡G&7D–×÷'E–ÆöB‡FW‡C"“°¢6öç7BÖ–w&FVBÒÖ–w&FTFö7VÖVçB‡–ÆöBÂ÷F–öç2“°¢&WGW&â²Fö7VÖVçC¢Ö–w&FVBæFö7VÖVçBÂÆ–VC¢Ö–w&FVBæÆ–VBÓ°§Ð¦gVæ7F–öâ7&VFTV×G”Fö7VÖVçB‡F—FÆS"Â–C"ÒFö2ÒG´ÖF‚ç&æFöÒ‚’çFõ7G&–ærƒ3b’ç6Æ–6Rƒ"Â—Ö’°¢6öç7BFö4–BÒ”EõEDU$âçFW7B†–C"’ò–C"¢Fö2ÒG´ÖF‚ç&æFöÒ‚’çFõ7G&–ærƒ3b’ç6Æ–6Rƒ"Â—Ö°¢6öç7Bæ÷rÒ‚ò¢õõU$Uõò¢òæWrFFR‚’’çFô•4õ7G&–ær‚“°¢&WGW&â°¢66†VÖfW'6–öã¢#ãã"À¢–C¢Fö4–BÀ¢F—FÆS¢F—FÆS"À¢&Wf—6–öã¢À¢æöFW3¢·ÒÀ¢VFvW3¢·ÒÀ¢f&–&ÆW3¢·ÒÀ¢6ö×WFF–öç3¢·ÒÀ¢ææ÷FF–öç3¢·ÒÀ¢76WG3¢·ÒÀ¢6÷W&6W3¢·ÒÀ¢F†VÖS¢²&W6WC¢&Ö—7B"Â÷fW'&–FW3¢·ÒÒÀ¢ÖWFFF¢²7&VFVDC¢æ÷rÂWFFVDC¢æ÷rÐ¢Ó°§Ð¦6Æ72W‡&W76–öäW'&÷"W‡FVæG2W'&÷"°¢6öç7G'V7F÷"†ÖW76vRÂ6öFS"Ò$U…$U54”ôåôU%$õ""’°¢7WW"†ÖW76vR“°¢F†—2æ6öFRÒ6öFS#°¢F†—2ææÖRÒ$W‡&W76–öäW'&÷"#°¢Ð§Ð¦6öç7Bdõ$$”DDTåô”DTåD”d”U%2Òò¢õõU$Uõò¢òæWr6WB…²&WfÂ"Â$gVæ7F–öâ"Â&–×÷'B"Â'&WV—&R"Â&6öç7G'V7F÷""Â'&÷F÷G—R"Â%õ÷&÷Fõõò"Â'v–æF÷r"Â&vÆö&ÅF†—2"Â'&ö6W72"Â'F†—2"Â$æâ"Â$–æf–æ—G’%Ò“°¦gVæ7F–öâFö¶Væ—¦RC‡6÷W&6R’°¢–b‡6÷W&6RæÆVæwF‚âƒ“"’F‡&÷ræWrW‡&W76–öäW'&÷"‚$W‡&W76–öâW†6VVG2ƒ“"6†&7FW"Æ–Ö—B"Â$U…%õDôõôÄôär"“°¢6öç7BFö¶Vç2ÒµÓ°¢ÆWB’Ò°¢v†–ÆR†’Â6÷W&6RæÆVæwF‚’°¢6öç7B6‚Ò6÷W&6U¶•Ó°¢–b‚õÇ2òçFW7B†6‚’’°¢’²³°¢6öçF–çVS°¢Ð¢–b†6‚ÓÓÒr"rÇÂ6‚ÓÓÒ"r"’°¢6öç7BV÷FRÒ6ƒ°¢ÆWBfÇVRÒ"#°¢’²³°¢ÆWB6Æ÷6VBÒfÇ6S°¢v†–ÆR†’Â6÷W&6RæÆVæwF‚’°¢6öç7B2Ò6÷W&6U¶’²µÓ°¢–b†2ÓÓÒV÷FR’°¢6Æ÷6VBÒG'VS°¢'&V³°¢Ð¢–b†2ÓÓÒ%ÅÂ"’°¢6öç7BW62Ò6÷W&6U¶’²µÓ°¢–b†W62ÓÓÒ&â"’fÇVR³Ò%Æâ#°¢VÇ6R–b†W62ÓÓÒ'B"’fÇVR³Ò ’#°¢VÇ6R–b†W62ÓÓÒ'""’fÇVR³Ò%Ç"#°¢VÇ6R–b†W62ÓÓÒr"rÇÂW62ÓÓÒ"r"ÇÂW62ÓÓÒ%ÅÂ"’fÇVR³ÒW63°¢VÇ6RF‡&÷ræWrW‡&W76–öäW'&÷"†Vç7W÷'FVBW66R6WVVæ6RÅÂG¶W67ÖÂ$”ådÄ”EôU44R"“°¢ÒVÇ6RfÇVR³Ò3°¢Ð¢–b‚6Æ÷6VB’F‡&÷ræWrW‡&W76–öäW'&÷"‚%VçFW&Ö–æFVB7G&–ærÆ—FW&Â"“°¢Fö¶Vç2çW6‚‡²G—S¢'7G""ÂfÇVRÒ“°¢6öçF–çVS°¢Ð¢–b‚õÆBòçFW7B†6‚’ÇÂ6‚ÓÓÒ"â"bbõÆBòçFW7B‡6÷W&6U¶’²Òóò""’’°¢6öç7B7F'BÒ“°¢v†–ÆR†’Â6÷W&6RæÆVæwF‚bbõµÆBæTR²ÕÒòçFW7B‡6÷W&6U¶•Ò’’°¢–b‚‡6÷W&6U¶•ÒÓÓÒ"²"ÇÂ6÷W&6U¶•ÒÓÓÒ"Ò"’bbõ¶TUÒòçFW7B‡6÷W&6U¶’ÒÒ’’'&V³°¢’²³°¢Ð¢6öç7B&rÒ6÷W&6Rç6Æ–6R‡7F'BÂ’“°¢6öç7BçVÓ"ÒçVÖ&W"‡&r“°¢–b‚çVÖ&W"æ—4f–æ—FR†çVÓ"’’F‡&÷ræWrW‡&W76–öäW'&÷"†–çfÆ–BçVÖW&–2Æ—FW&Â"G·&wÒ&“°¢Fö¶Vç2çW6‚‡²G—S¢&çVÒ"ÂfÇVS¢çVÓ"Ò“°¢6öçF–çVS°¢Ð¢–b‚õ´Õ¦×¥õÒòçFW7B†6‚’’°¢6öç7B7F'BÒ“°¢v†–ÆR†’Â6÷W&6RæÆVæwF‚bbõ´Õ¦×£Ó•õÒòçFW7B‡6÷W&6U¶•Ò’’’²³°¢6öç7Bv÷&BÒ6÷W&6Rç6Æ–6R‡7F'BÂ’“°¢–b„DätU$õU5ô´U•2æ†2‡v÷&B’ÇÂdõ$$”DDTåô”DTåD”d”U%2æ†2‡v÷&B’ÇÂv÷&Bç7F'G5v—F‚‚%õò"’’°¢F‡&÷ræWrW‡&W76–öäW'&÷"†–FVçF–f–W""G·v÷&GÒ"—2f÷&&–FFVâ'’6æF&÷‚öÆ–7–Â$dõ$$”DDTåô”DTåD”d”U""“°¢Ð¢Fö¶Vç2çW6‚‡²G—S¢&–FVçB"ÂfÇVS¢v÷&BÒ“°¢6öçF–çVS°¢Ð¢6öç7BGvòÒ6÷W&6Rç6Æ–6R†’Â’²"“°¢–b…²#ÃÒ"Â#ãÒ"Â#ÓÒ"Â"Ò"Â"bb"Â'ÇÂ"Â"¢¢%Òæ–æ6ÇVFW2‡Gvò’’°¢Fö¶Vç2çW6‚‡²G—S¢&÷"ÂfÇVS¢GvòÓÓÒ"¢¢"ò%â"¢GvòÒ“°¢’³Ò#°¢6öçF–çVS°¢Ð¢–b‚"²Ò¢õâSÃãÒó¢"æ–æ6ÇVFW2†6‚’’°¢–b†6‚ÓÓÒ#Ò"bb6÷W&6U¶’²ÒÓÒ#Ò"’F‡&÷ræWrW‡&W76–öäW'&÷"‚t76–væÖVçB#Ò"—2æ÷BÆÆ÷vVC²W6R#ÓÒ"f÷"6ö×&—6öâr“°¢Fö¶Vç2çW6‚‡²G—S¢&÷"ÂfÇVS¢6‚Ò“°¢’²³°¢6öçF–çVS°¢Ð¢–b‚"‚’ÅµÒâ"æ–æ6ÇVFW2†6‚’’°¢Fö¶Vç2çW6‚‡²G—S¢'Væ7B"ÂfÇVS¢6‚Ò“°¢’²³°¢6öçF–çVS°¢Ð¢F‡&÷ræWrW‡&W76–öäW'&÷"†VæW‡V7FVB6†&7FW""G¶6‡Ò"–âW‡&W76–öæ“°¢Ð¢&WGW&âFö¶Vç3°§Ð¦6öç7BeTä5D”ôåôäÔU2Òò¢õõU$Uõò¢òæWr6WB…°¢'6–â"À¢&6÷2"À¢'Fâ"À¢&6–â"À¢&6÷2"À¢&Fâ"À¢&Fã""À¢'7'B"À¢&'2"À¢&W‡"À¢&Æâ"À¢&Æör"À¢&Æös"À¢'÷r"À¢&fÆö÷""À¢&6V–Â"À¢'&÷VæB"À¢&Ö–â"À¢&Ö‚"À¢&6Æ×"À¢&ÆW'"À¢&‡—÷B"À¢'6–vÖö–B"À¢'&VÇR"À¢'fV2"À¢&F÷B"À¢&ÆVæwF‚"À¢&æ÷&ÖÆ—¦R"À¢'&ævR"À¢'7VÒ"À¢&ÖVâ"À¢&f—'7B"À¢&Æ7B ¥Ò“°¦6öç7BDTdTÅEôÄ”Ô•E2Ò²Ö„FWFƒ¢3"ÂÖ„æöFW3¢S"ÂÖ„'&”—FV×3¢#BÓ°¦gVæ7F–öâ'6TW‡&W76–öâ‡6÷W&6RÂÆ–Ö—G2Ò·Ò’°¢6öç7BÆ–ÒÒ²ââäDTdTÅEôÄ”Ô•E2ÂââæÆ–Ö—G2Ó°¢6öç7BFö¶Vç2ÒFö¶Væ—¦RC‡6÷W&6R“°¢ÆWB÷2Ò°¢ÆWB6÷VçBÒ°¢6öç7BVV³"Ò‚’ÓâFö¶Vç5·÷5Òóò²G—S¢&÷"ÂfÇVS¢%Ã"Ó°¢6öç7B6öç7VÖRÒ‚’ÓâFö¶Vç5·÷2²µÓ°¢6öç7BÖF6„÷Ò‡fÂ’Óâ°¢6öç7BBÒVV³"‚“°¢–b‡BçfÇVRÓÓÒfÂ’°¢÷2²³°¢&WGW&âG'VS°¢Ð¢&WGW&âfÇ6S°¢Ó°¢gVæ7F–öâæöFR†âÂFWF‚’°¢6÷VçB²³°¢–b†6÷VçBâÆ–ÒæÖ„æöFW2’F‡&÷ræWrW‡&W76–öäW'&÷"†5BæöFRÆ–Ö—BW†6VVFVB‚G¶Æ–ÒæÖ„æöFW7Ò–Â$5EôÄ”Ô•B"“°¢–b†FWF‚âÆ–ÒæÖ„FWF‚’F‡&÷ræWrW‡&W76–öäW'&÷"†5BFWF‚W†6VVG2G¶Æ–ÒæÖ„FWF‡ÖÂ$5EôÄ”Ô•B"“°¢&WGW&âã°¢Ð¢gVæ7F–öâ'6U&–Ö'’†FWF‚’°¢6öç7BBÒVV³"‚“°¢–b‡BçG—RÓÓÒ&çVÒ"’°¢6öç7VÖR‚“°¢&WGW&âæöFR‡²¶–æC¢&Æ—B"ÂfÇVS¢BçfÇVRÒÂFWF‚“°¢Ð¢–b‡BçG—RÓÓÒ'7G""’°¢6öç7VÖR‚“°¢&WGW&âæöFR‡²¶–æC¢&Æ—B"ÂfÇVS¢BçfÇVRÒÂFWF‚“°¢Ð¢–b‡BçG—RÓÓÒ&–FVçB"’°¢6öç7VÖR‚“°¢–b‡BçfÇVRÓÓÒ'G'VR"’&WGW&âæöFR‡²¶–æC¢&Æ—B"ÂfÇVS¢G'VRÒÂFWF‚“°¢–b‡BçfÇVRÓÓÒ&fÇ6R"’&WGW&âæöFR‡²¶–æC¢&Æ—B"ÂfÇVS¢fÇ6RÒÂFWF‚“°¢–b†ÖF6„÷‚"‚"’’°¢–b‚eTä5D”ôåôäÔU2æ†2‡BçfÇVR’’F‡&÷ræWrW‡&W76–öäW'&÷"†gVæ7F–öâ"G·BçfÇVWÒ"—2æ÷B–âF†Rv†—FVÆ—7FÂ%TäUD„õ$•¤TEôeTä5D”ôâ"“°¢6öç7B&w2ÒµÓ°¢–b‚ÖF6„÷‚"’"’’°¢Fò°¢&w2çW6‚‡'6TW‡&W76–öä–ææW"†FWF‚²’“°¢Òv†–ÆR†ÖF6„÷‚"Â"’“°¢–b‚ÖF6„÷‚"’"’’F‡&÷ræWrW‡&W76–öäW'&÷"‚tW‡V7FVB"’"gFW"gVæ7F–öâ&wVÖVçG2r“°¢Ð¢&WGW&âæöFR‡²¶–æC¢&6ÆÂ"ÂæÖS¢BçfÇVRÂ&w2ÒÂFWF‚“°¢Ð¢–b…²&æB"Â&÷""Â&æ÷B"Â&–â"Â&æWr"Â'v†–ÆR"Â&f÷""Â&gVæ7F–öâ%Òæ–æ6ÇVFW2‡BçfÇVR’’°¢F‡&÷ræWrW‡&W76–öäW'&÷"†VæW‡V7FVB¶W—v÷&B"G·BçfÇVWÒ&“°¢Ð¢&WGW&â'6U÷7Ff—‚†æöFR‡²¶–æC¢'f""ÂæÖS¢BçfÇVRÒÂFWF‚’ÂFWF‚“°¢Ð¢–b‡BçG—RÓÓÒ'Væ7B"bbBçfÇVRÓÓÒ"‚"’°¢6öç7VÖR‚“°¢6öç7B–ææW"Ò'6TW‡&W76–öä–ææW"†FWF‚²“°¢–b‚ÖF6„÷‚"’"’’F‡&÷ræWrW‡&W76–öäW'&÷"‚tÖ—76–ær6Æ÷6–ær"’"r“°¢&WGW&â–ææW#°¢Ð¢–b‡BçG—RÓÓÒ'Væ7B"bbBçfÇVRÓÓÒ%²"’°¢6öç7VÖR‚“°¢6öç7B—FV×3"ÒµÓ°¢–b‚ÖF6„÷‚%Ò"’’°¢Fò°¢–b†—FV×3"æÆVæwF‚ãÒÆ–ÒæÖ„'&”—FV×2’F‡&÷ræWrW‡&W76–öäW'&÷"‚$'&’Æ—FW&Â—FVÒÆ–Ö—BW†6VVFVB"“°¢—FV×3"çW6‚‡'6TW‡&W76–öä–ææW"†FWF‚²’“°¢Òv†–ÆR†ÖF6„÷‚"Â"’“°¢–b‚ÖF6„÷‚%Ò"’’F‡&÷ræWrW‡&W76–öäW'&÷"‚tÖ—76–ær6Æ÷6–ær%Ò"r“°¢Ð¢&WGW&âæöFR‡²¶–æC¢&'&’"Â—FV×3¢—FV×3"ÒÂFWF‚“°¢Ð¢F‡&÷ræWrW‡&W76–öäW'&÷"†VæW‡V7FVBFö¶Vâ"G·BçfÇVWÒ&“°¢Ð¢gVæ7F–öâ'6U÷7Ff—‚†&6RÂFWF‚’°¢ÆWB7W"Ò&6S°¢f÷"ƒ²²’°¢–b†ÖF6„÷‚"â"’’°¢6öç7Bf–VÆBÒ6öç7VÖR‚“°¢–b†f–VÆBçG—RÓÒ&–FVçB"ÇÂf–VÆBçfÇVRÓÒ'‚"bbf–VÆBçfÇVRÓÒ'’"’°¢F‡&÷ræWrW‡&W76–öäW'&÷"†öæÇ’ç‚æBç’fV7F÷"f–VÆG2&RÆÆ÷vVB†v÷B"G¶f–VÆBçfÇVWÒ"–Â%$õU%E•ô44U55ôDTä”TB"“°¢Ð¢7W"ÒæöFR‡²¶–æC¢&f–VÆB"ÂF&vWC¢7W"Âf–VÆC¢f–VÆBçfÇVRÒÂFWF‚²“°¢ÒVÇ6R–b†ÖF6„÷‚%²"’’°¢6öç7B–æFW‚Ò'6TW‡&W76–öä–ææW"†FWF‚²“°¢–b†–æFW‚æ¶–æBÓÓÒ&Æ—B"bbG—Vöb–æFW‚çfÇVRÓÓÒ'7G&–ær"’°¢F‡&÷ræWrW‡&W76–öäW'&÷"‚%7G&–ær&÷W'G’–æFW†–ær—2f÷&&–FFVâ"Â%$õU%E•ô44U55ôDTä”TB"“°¢Ð¢–b‚ÖF6„÷‚%Ò"’’F‡&÷ræWrW‡&W76–öäW'&÷"‚tÖ—76–ær6Æ÷6–ær%Ò"f÷"–æFW‚r“°¢7W"ÒæöFR‡²¶–æC¢&–æFW‚"ÂF&vWC¢7W"Â–æFW‚ÒÂFWF‚²“°¢ÒVÇ6R°¢'&V³°¢Ð¢Ð¢&WGW&â7W#°¢Ð¢gVæ7F–öâ'6UVæ'’†FWF‚’°¢–b†ÖF6„÷‚"Ò"’ÇÂÖF6„÷‚"²"’ÇÂÖF6„÷‚""’ÇÂÖF6„÷‚&æ÷B"’’°¢6öç7BBÒFö¶Vç5·÷2ÒÓ°¢6öç7B÷Ò7G&–ær‡BçfÇVR“°¢&WGW&âæöFR‡²¶–æC¢'Væ'’"Â÷¢÷ÓÓÒ&æ÷B"ò""¢÷Â&s¢'6UVæ'’†FWF‚²’ÒÂFWF‚“°¢Ð¢&WGW&â'6U÷vW"†FWF‚“°¢Ð¢gVæ7F–öâ'6U÷vW"†FWF‚’°¢6öç7BÆVgBÒ'6U&–Ö'’†FWF‚“°¢–b†ÖF6„÷‚%â"’’°¢6öç7B&–v‡BÒ'6UVæ'’†FWF‚²“°¢&WGW&âæöFR‡²¶–æC¢&&–æ'’"Â÷¢%â"ÂÆVgBÂ&–v‡BÒÂFWF‚“°¢Ð¢&WGW&âÆVgC°¢Ð¢gVæ7F–öâ'6T&–æ'’†Ö–å&V2ÂFWF‚’°¢ÆWBÆVgBÒ'6UVæ'’†FWF‚“°¢6öç7B&V2Ò°¢'ÇÂ#¢À¢÷#¢À¢"bb#¢"À¢æC¢"À¢#ÓÒ#¢2À¢"Ò#¢2À¢#Â#¢BÀ¢#ÃÒ#¢BÀ¢#â#¢BÀ¢#ãÒ#¢BÀ¢"²#¢RÀ¢"Ò#¢RÀ¢"¢#¢bÀ¢"ò#¢bÀ¢"R#¢`¢Ó°¢f÷"ƒ²²’°¢6öç7BBÒVV³"‚“°¢6öç7B÷Ò7G&–ær‡BçfÇVR“°¢6öç7BÒBçG—RÓÓÒ&÷"ÇÂBçG—RÓÓÒ&–FVçB"ò&V5¶÷Ò¢fö–B°¢–b‡ÓÓÒfö–BÇÂÂÖ–å&V2’'&V³°¢6öç7VÖR‚“°¢6öç7B&–v‡BÒ'6T&–æ'’‡²ÂFWF‚²“°¢ÆVgBÒæöFR‡²¶–æC¢&&–æ'’"Â÷ÂÆVgBÂ&–v‡BÒÂFWF‚²“°¢Ð¢&WGW&âÆVgC°¢Ð¢gVæ7F–öâ'6TW‡&W76–öä–ææW"†FWF‚’°¢6öç7B6öæBÒ'6T&–æ'’ƒÂFWF‚“°¢–b†ÖF6„÷‚#ò"’’°¢6öç7BF†Vä'&æ6‚Ò'6TW‡&W76–öä–ææW"†FWF‚²“°¢–b‚ÖF6„÷‚#¢"’’F‡&÷ræWrW‡&W76–öäW'&÷"‚tW‡V7FVB#¢"–â6öæF—F–öæÂW‡&W76–öâr“°¢6öç7BVÇ6T'&æ6‚Ò'6TW‡&W76–öä–ææW"†FWF‚²“°¢&WGW&âæöFR‡²¶–æC¢&6öæB"Â6öæBÂF†Vã¢F†Vä'&æ6‚ÂVÇ6S¢VÇ6T'&æ6‚ÒÂFWF‚“°¢Ð¢&WGW&â6öæC°¢Ð¢6öç7B7BÒ'6TW‡&W76–öä–ææW"ƒ“°¢–b‡÷2ÂFö¶Vç2æÆVæwF‚’F‡&÷ræWrW‡&W76–öäW'&÷"†VæW‡V7FVBG&–Æ–ærFö¶Vâ"G·Fö¶Vç5·÷5ÒçfÇVWÒ&“°¢&WGW&â7C°§Ð¦gVæ7F–öâ6öÆÆV7D–FVçF–f–W'2†7B’°¢6öç7B÷WBÒò¢õõU$Uõò¢òæWr6WB‚“°¢gVæ7F–öâvÆ²†â’°¢7v—F6‚†âæ¶–æB’°¢66R'f"# ¢÷WBæFB†âææÖR“°¢'&V³°¢66R'Væ'’# ¢vÆ²†âæ&r“°¢'&V³°¢66R&&–æ'’# ¢vÆ²†âæÆVgB“°¢vÆ²†âç&–v‡B“°¢'&V³°¢66R&6öæB# ¢vÆ²†âæ6öæB“°¢vÆ²†âçF†Vâ“°¢vÆ²†âæVÇ6R“°¢'&V³°¢66R&6ÆÂ# ¢âæ&w2æf÷$V6‚‡vÆ²“°¢'&V³°¢66R&'&’# ¢âæ—FV×2æf÷$V6‚‡vÆ²“°¢'&V³°¢66R&–æFW‚# ¢vÆ²†âçF&vWB“°¢vÆ²†âæ–æFW‚“°¢'&V³°¢66R&f–VÆB# ¢vÆ²†âçF&vWB“°¢'&V³°¢Ð¢Ð¢vÆ²†7B“°¢&WGW&â÷WC°§Ð¦6öç7BÔ…ô%$’ÒSS°¦gVæ7F–öâ76W'Df–æ—FR†â’°¢–b‚çVÖ&W"æ—4f–æ—FR†â’’F‡&÷ræWrW‡&W76–öäW'&÷"‚$æöâÖf–æ—FRçVÖW&–2&W7VÇB„æâ÷"–æf–æ—G’’"Â$äôåôd”ä•DUõ$U5TÅB"“°¢&WGW&âã°§Ð¦gVæ7F–öâFôçVÒ‡b’°¢–b‡G—VöbbÓÒ&çVÖ&W""’F‡&÷ræWrW‡&W76–öäW'&÷"†W‡V7FVBçVÖ&W"Âv÷BG´'&’æ—4'&’‡b’ò&'&’"¢G—VöbgÖ“°¢&WGW&â76W'Df–æ—FR‡b“°§Ð¦gVæ7F–öâFô&ööÂ‡b’°¢–b‡G—VöbbÓÓÒ&&ööÆVâ"’&WGW&âc°¢–b‡G—VöbbÓÓÒ&çVÖ&W""’&WGW&âbÓÒ°¢F‡&÷ræWrW‡&W76–öäW'&÷"‚$W‡V7FVB&ööÆVâfÇVR–â6öæF—F–öâ"“°§Ð¦gVæ7F–öâfV4÷†Â"ÂfâÂ66Æ%&–v‡B’°¢–b„'&’æ—4'&’†’bb'&’æ—4'&’†"’’°¢–b†æÆVæwF‚ÓÒ"æÆVæwF‚ÇÂæÆVæwF‚âÔ…ô%$’’F‡&÷ræWrW‡&W76–öäW'&÷"‚%fV7F÷"ÆVæwF‚Ö—6ÖF6‚"“°¢&WGW&âæÖ‚‡‚Â’’Óâ76W'Df–æ—FR†fâ‡‚Â%¶•Ò’’“°¢Ð¢–b„'&’æ—4'&’†’bbG—Vöb"ÓÓÒ&çVÖ&W""’&WGW&âæÖ‚‡‚’Óâ76W'Df–æ—FR†fâ‡‚Â"’’“°¢–b‡66Æ%&–v‡Bbb'&’æ—4'&’†’bb'&’æ—4'&’†"’’&WGW&â"æÖ‚‡’’Óâ76W'Df–æ—FR†fâ†Â’’’“°¢F‡&÷ræWrW‡&W76–öäW'&÷"‚%Vç7W÷'FVB÷W&æBG—W2f÷"fV7F÷"&—F†ÖWF–2"“°§Ð¦gVæ7F–öâWfÇVFT7B†7BÂ66÷S"Â'VFvWBÒ²÷3¢ÂÖ„÷3¢&SRÒ’°¢'VFvWBæ÷2²³°¢–b†'VFvWBæ÷2â'VFvWBæÖ„÷2’F‡&÷ræWrW‡&W76–öäW'&÷"‚$W‡&W76–öâWfÇVF–öâ'VFvWBW†6VVFVB"Â$UdÅô%TDtUB"“°¢7v—F6‚†7Bæ¶–æB’°¢66R&Æ—B# ¢&WGW&â7BçfÇVS°¢66R'f"#¢°¢–b‚ö&¦V7Bç&÷F÷G—Ræ†4÷vå&÷W'G’æ6ÆÂ‡66÷S"Â7BææÖR’’F‡&÷ræWrW‡&W76–öäW'&÷"†Væ¶æ÷vâf&–&ÆR"G¶7BææÖWÒ&Â%Tä´äõtåõd$”$ÄR"“°¢&WGW&â66÷S%¶7BææÖUÓ°¢Ð¢66R'Væ'’#¢°¢6öç7BbÒWfÇVFT7B†7Bæ&rÂ66÷S"Â'VFvWB“°¢–b†7Bæ÷ÓÓÒ"Ò"’°¢–b„'&’æ—4'&’‡b’’&WGW&âbæÖ‚‡‚’Óâ76W'Df–æ—FR‚×‚’“°¢&WGW&â76W'Df–æ—FR‚×FôçVÒ‡b’“°¢Ð¢–b†7Bæ÷ÓÓÒ"²"’&WGW&âFôçVÒ‡b“°¢&WGW&âFô&ööÂ‡b“°¢Ð¢66R&&–æ'’#¢°¢–b†7Bæ÷ÓÓÒ&æB"ÇÂ7Bæ÷ÓÓÒ"bb"’°¢6öç7BÃ"ÒWfÇVFT7B†7BæÆVgBÂ66÷S"Â'VFvWB“°¢&WGW&âFô&ööÂ†Ã"’òFô&ööÂ†WfÇVFT7B†7Bç&–v‡BÂ66÷S"Â'VFvWB’’¢fÇ6S°¢Ð¢–b†7Bæ÷ÓÓÒ&÷""ÇÂ7Bæ÷ÓÓÒ'ÇÂ"’°¢6öç7BÃ"ÒWfÇVFT7B†7BæÆVgBÂ66÷S"Â'VFvWB“°¢&WGW&âFô&ööÂ†Ã"’òG'VR¢Fô&ööÂ†WfÇVFT7B†7Bç&–v‡BÂ66÷S"Â'VFvWB’“°¢Ð¢6öç7BÂÒWfÇVFT7B†7BæÆVgBÂ66÷S"Â'VFvWB“°¢6öç7B"ÒWfÇVFT7B†7Bç&–v‡BÂ66÷S"Â'VFvWB“°¢7v—F6‚†7Bæ÷’°¢66R"²# ¢–b‡G—VöbÂÓÓÒ'7G&–ær"bbG—Vöb"ÓÓÒ'7G&–ær"’&WGW&âÂ²#°¢–b„'&’æ—4'&’†Â’ÇÂ'&’æ—4'&’‡"’’&WGW&âfV4÷†ÂÂ"Â‡‚Â’’Óâ‚²’ÂG'VR“°¢&WGW&â76W'Df–æ—FR‡FôçVÒ†Â’²FôçVÒ‡"’“°¢66R"Ò# ¢–b„'&’æ—4'&’†Â’ÇÂ'&’æ—4'&’‡"’’&WGW&âfV4÷†ÂÂ"Â‡‚Â’’Óâ‚Ò’ÂfÇ6R“°¢&WGW&â76W'Df–æ—FR‡FôçVÒ†Â’ÒFôçVÒ‡"’“°¢66R"¢# ¢–b„'&’æ—4'&’†Â’ÇÂ'&’æ—4'&’‡"’’&WGW&âfV4÷†ÂÂ"Â‡‚Â’’Óâ‚¢’ÂG'VR“°¢&WGW&â76W'Df–æ—FR‡FôçVÒ†Â’¢FôçVÒ‡"’“°¢66R"ò#¢°¢6öç7B&âÒFôçVÒ‡"“°¢–b‡&âÓÓÒ’F‡&÷ræWrW‡&W76–öäW'&÷"‚$F—f—6–öâ'’¦W&ò"Â$äôåôd”ä•DUõ$U5TÅB"“°¢–b„'&’æ—4'&’†Â’’&WGW&âÂæÖ‚‡‚’Óâ76W'Df–æ—FR‡‚ò&â’“°¢&WGW&â76W'Df–æ—FR‡FôçVÒ†Â’ò&â“°¢Ð¢66R%â# ¢&WGW&â76W'Df–æ—FR„ÖF‚ç÷r‡FôçVÒ†Â’ÂFôçVÒ‡"’’“°¢66R"R# ¢&WGW&â76W'Df–æ—FR‡FôçVÒ†Â’RFôçVÒ‡"’“°¢66R#ÓÒ# ¢&WGW&âÂÓÓÒ#°¢66R"Ò# ¢&WGW&âÂÓÒ#°¢66R#Â# ¢&WGW&âFôçVÒ†Â’ÂFôçVÒ‡"“°¢66R#ÃÒ# ¢&WGW&âFôçVÒ†Â’ÃÒFôçVÒ‡"“°¢66R#â# ¢&WGW&âFôçVÒ†Â’âFôçVÒ‡"“°¢66R#ãÒ# ¢&WGW&âFôçVÒ†Â’ãÒFôçVÒ‡"“°¢FVfVÇC ¢F‡&÷ræWrW‡&W76–öäW'&÷"†Væ¶æ÷vâ÷W&F÷""G¶7Bæ÷Ò&“°¢Ð¢Ð¢66R&6öæB# ¢&WGW&âFô&ööÂ†WfÇVFT7B†7Bæ6öæBÂ66÷S"Â'VFvWB’’òWfÇVFT7B†7BçF†VâÂ66÷S"Â'VFvWB’¢WfÇVFT7B†7BæVÇ6RÂ66÷S"Â'VFvWB“°¢66R&'&’#¢°¢6öç7B'"Ò7Bæ—FV×2æÖ‚†’’ÓâWfÇVFT7B†’Â66÷S"Â'VFvWB’“°¢–b†'"ç6öÖR„'&’æ—4'&’’’F‡&÷ræWrW‡&W76–öäW'&÷"‚$æW7FVB'&—2&Ræ÷B7W÷'FVB–âfV7F÷"'VçF–ÖR"“°¢&WGW&â'#°¢Ð¢66R&–æFW‚#¢°¢6öç7BF&vWBÒWfÇVFT7B†7BçF&vWBÂ66÷S"Â'VFvWB“°¢6öç7B–G‚ÒFôçVÒ†WfÇVFT7B†7Bæ–æFW‚Â66÷S"Â'VFvWB’“°¢–b‚'&’æ—4'&’‡F&vWB’ÇÂçVÖ&W"æ—4–çFVvW"†–G‚’ÇÂ–G‚ÂÇÂ–G‚ãÒF&vWBæÆVæwF‚’F‡&÷ræWrW‡&W76–öäW'&÷"‚$'&’–æFW‚÷WBöb&÷VæG2÷"æöâÖ'&’F&vWB"“°¢&WGW&âF&vWE¶–G…Ó°¢Ð¢66R&f–VÆB#¢°¢6öç7BF&vWBÒWfÇVFT7B†7BçF&vWBÂ66÷S"Â'VFvWB“°¢–b‚'&’æ—4'&’‡F&vWB’ÇÂF&vWBæÆVæwF‚ÓÒ"’F‡&÷ræWrW‡&W76–öäW'&÷"‚%&÷W'G’ç‚òç’&WV—&W2fV7F÷#""“°¢&WGW&âF&vWE¶7Bæf–VÆBÓÓÒ'‚"ò¢Ó°¢Ð¢66R&6ÆÂ# ¢&WGW&â6ÆÄgVæ7F–öâ†7BææÖRÂ7Bæ&w2æÖ‚†’ÓâWfÇVFT7B†Â66÷S"Â'VFvWB’’Â'VFvWB“°¢Ð§Ð¦gVæ7F–öâ6†&vR†'VFvWBÂÖ÷VçB’°¢'VFvWBæ÷2³ÒÖ÷VçC°¢–b†'VFvWBæ÷2â'VFvWBæÖ„÷2’F‡&÷ræWrW‡&W76–öäW'&÷"‚$WfÇVF–öâ÷W&F–öâ'VFvWBW†6VVFVB"Â$UdÅô%TDtUB"“°§Ð¦gVæ7F–öâ6ÆÄgVæ7F–öâ†æÖS"Â&w2Â'VFvWB’°¢6öç7BçV×2Ò‚’Óâ&w2æÖ‡FôçVÒ“°¢7v—F6‚†æÖS"’°¢66R'6–â# ¢&WGW&â76W'Df–æ—FR„ÖF‚ç6–â‡FôçVÒ†&w5³Ò’’“°¢66R&6÷2# ¢&WGW&â76W'Df–æ—FR„ÖF‚æ6÷2‡FôçVÒ†&w5³Ò’’“°¢66R'Fâ# ¢&WGW&â76W'Df–æ—FR„ÖF‚çFâ‡FôçVÒ†&w5³Ò’’“°¢66R&6–â# ¢&WGW&â76W'Df–æ—FR„ÖF‚æ6–â‡FôçVÒ†&w5³Ò’’“°¢66R&6÷2# ¢&WGW&â76W'Df–æ—FR„ÖF‚æ6÷2‡FôçVÒ†&w5³Ò’’“°¢66R&Fâ# ¢&WGW&â76W'Df–æ—FR„ÖF‚æFâ‡FôçVÒ†&w5³Ò’’“°¢66R&Fã"# ¢&WGW&â76W'Df–æ—FR„ÖF‚æFã"‡FôçVÒ†&w5³Ò’ÂFôçVÒ†&w5³Ò’’“°¢66R'7'B# ¢&WGW&â76W'Df–æ—FR„ÖF‚ç7'B‡FôçVÒ†&w5³Ò’’“°¢66R&'2#¢°¢6öç7BÒ&w5³Ó°¢–b„'&’æ—4'&’†’’&WGW&âæÖ‚‡‚’ÓâÖF‚æ'2‡‚’“°¢&WGW&â76W'Df–æ—FR„ÖF‚æ'2‡FôçVÒ†’’“°¢Ð¢66R&W‡# ¢&WGW&â76W'Df–æ—FR„ÖF‚æW‡‡FôçVÒ†&w5³Ò’’“°¢66R&Æâ# ¢&WGW&â76W'Df–æ—FR„ÖF‚æÆör‡FôçVÒ†&w5³Ò’’“°¢66R&Æör# ¢&WGW&â76W'Df–æ—FR„ÖF‚æÆör‡FôçVÒ†&w5³Ò’’“°¢66R&Æös# ¢&WGW&â76W'Df–æ—FR„ÖF‚æÆös‡FôçVÒ†&w5³Ò’’“°¢66R'÷r# ¢&WGW&â76W'Df–æ—FR„ÖF‚ç÷r‡FôçVÒ†&w5³Ò’ÂFôçVÒ†&w5³Ò’’“°¢66R&Ö–â#¢°¢6öç7BfÇ2Ò&w2æÆVæwF‚ÓÓÒbb'&’æ—4'&’†&w5³Ò’ò&w5³Ò¢çV×2‚“°¢&WGW&â76W'Df–æ—FR„ÖF‚æÖ–â‚ââçfÇ2’“°¢Ð¢66R&Ö‚#¢°¢6öç7BfÇ2Ò&w2æÆVæwF‚ÓÓÒbb'&’æ—4'&’†&w5³Ò’ò&w5³Ò¢çV×2‚“°¢&WGW&â76W'Df–æ—FR„ÖF‚æÖ‚‚ââçfÇ2’“°¢Ð¢66R&6Æ×# ¢&WGW&â76W'Df–æ—FR„ÖF‚æÖ–â„ÖF‚æÖ‚‡FôçVÒ†&w5³Ò’ÂFôçVÒ†&w5³Ò’’ÂFôçVÒ†&w5³%Ò’’“°¢66R&ÆW'#¢°¢6öç7BÒFôçVÒ†&w5³Ò“°¢&WGW&â76W'Df–æ—FR†²‡FôçVÒ†&w5³Ò’Ò’¢FôçVÒ†&w5³%Ò’“°¢Ð¢66R&‡—÷B# ¢&WGW&â76W'Df–æ—FR„ÖF‚æ‡—÷B‚ââæçV×2‚’’“°¢66R&fÆö÷"# ¢&WGW&â76W'Df–æ—FR„ÖF‚æfÆö÷"‡FôçVÒ†&w5³Ò’’“°¢66R&6V–Â# ¢&WGW&â76W'Df–æ—FR„ÖF‚æ6V–Â‡FôçVÒ†&w5³Ò’’“°¢66R'&÷VæB# ¢&WGW&â76W'Df–æ—FR„ÖF‚ç&÷VæB‡FôçVÒ†&w5³Ò’’“°¢66R'6–vÖö–B# ¢&WGW&â76W'Df–æ—FRƒòƒ²ÖF‚æW‡‚×FôçVÒ†&w5³Ò’’’“°¢66R'&VÇR# ¢&WGW&â76W'Df–æ—FR„ÖF‚æÖ‚ƒÂFôçVÒ†&w5³Ò’’“°¢66R'fV2# ¢&WGW&â¶76W'Df–æ—FR‡FôçVÒ†&w5³Ò’’Â76W'Df–æ—FR‡FôçVÒ†&w5³Ò’•Ó°¢66R&F÷B#¢°¢6öç7BÒ&w5³ÒÂ"Ò&w5³Ó°¢–b‚'&’æ—4'&’†’ÇÂ'&’æ—4'&’†"’ÇÂæÆVæwF‚ÓÒ"æÆVæwF‚ÇÂæÆVæwF‚âÔ…ô%$’’F‡&÷ræWrW‡&W76–öäW'&÷"‚&F÷B‚’W‡V7G2WVÂÖÆVæwF‚'&—2"“°¢6†&vR†'VFvWBÂæÆVæwF‚“°¢&WGW&â76W'Df–æ—FR†ç&VGV6R‚†62Â‚Â’’Óâ62²‚¢%¶•ÒÂ’“°¢Ð¢66R&ÆVæwF‚#¢°¢6öç7BÒ&w5³Ó°¢–b‚'&’æ—4'&’†’’F‡&÷ræWrW‡&W76–öäW'&÷"‚&ÆVæwF‚‚’W‡V7G2fV7F÷"ö'&’"“°¢6†&vR†'VFvWBÂæÆVæwF‚“°¢&WGW&â76W'Df–æ—FR„ÖF‚ç7'B†ç&VGV6R‚‡2Â‚’Óâ2²‚¢‚Â’’“°¢Ð¢66R&æ÷&ÖÆ—¦R#¢°¢6öç7BÒ&w5³Ó°¢–b‚'&’æ—4'&’†’’F‡&÷ræWrW‡&W76–öäW'&÷"‚&æ÷&ÖÆ—¦R‚’W‡V7G2fV7F÷""“°¢6†&vR†'VFvWBÂæÆVæwF‚“°¢6öç7BÆVâÒÖF‚ç7'B†ç&VGV6R‚‡2Â‚’Óâ2²‚¢‚Â’“°¢–b†ÆVâÓÓÒ’F‡&÷ræWrW‡&W76–öäW'&÷"‚$6ææ÷Bæ÷&ÖÆ—¦R¦W&òfV7F÷""“°¢&WGW&âæÖ‚‡‚’Óâ76W'Df–æ—FR‡‚òÆVâ’“°¢Ð¢66R'&ævR#¢°¢6öç7B7F'BÒFôçVÒ†&w5³Ò“°¢6öç7BVæBÒ&w2æÆVæwF‚âòFôçVÒ†&w5³Ò’¢7F'C°¢6öç7B7FWÒ&w2æÆVæwF‚â"òFôçVÒ†&w5³%Ò’¢°¢6öç7Bg&öÒÒ&w2æÆVæwF‚âò7F'B¢°¢–b‡7FWÓÓÒ’F‡&÷ræWrW‡&W76–öäW'&÷"‚'&ævR‚’7FW6ææ÷B&R"“°¢6öç7BÆVâÒÖF‚æ6V–Â‚†VæBÒg&öÒ’ò7FW“°¢–b‚çVÖ&W"æ—4f–æ—FR†ÆVâ’ÇÂÆVâÂÇÂÆVââÔ…ô%$’’F‡&÷ræWrW‡&W76–öäW'&÷"†&ævR‚’W†6VVG2G´Ô…ô%$—Ò—FVÒÆ–Ö—B÷"æVvF—fRÆVæwF†“°¢6†&vR†'VFvWBÂÆVâ“°¢&WGW&â'&’æg&öÒ‡²ÆVæwFƒ¢ÆVâÒÂ…òÂ’’Óâ76W'Df–æ—FR†g&öÒ²’¢7FW’“°¢Ð¢66R'7VÒ#¢°¢6öç7BÒ&w5³Ó°¢–b‚'&’æ—4'&’†’’F‡&÷ræWrW‡&W76–öäW'&÷"‚'7VÒ‚’W‡V7G2'&’"“°¢6†&vR†'VFvWBÂæÆVæwF‚“°¢&WGW&â76W'Df–æ—FR†ç&VGV6R‚‡2Â‚’Óâ2²‚Â’“°¢Ð¢66R&ÖVâ#¢°¢6öç7BÒ&w5³Ó°¢–b‚'&’æ—4'&’†’ÇÂæÆVæwF‚’F‡&÷ræWrW‡&W76–öäW'&÷"‚&ÖVâ‚’W‡V7G2æöâÖV×G’'&’"“°¢6†&vR†'VFvWBÂæÆVæwF‚“°¢&WGW&â76W'Df–æ—FR†ç&VGV6R‚‡2Â‚’Óâ2²‚Â’òæÆVæwF‚“°¢Ð¢66R&f—'7B#¢°¢6öç7BÒ&w5³Ó°¢–b‚'&’æ—4'&’†’ÇÂæÆVæwF‚ÓÓÒ’F‡&÷ræWrW‡&W76–öäW'&÷"‚&f—'7B‚’W‡V7G2æöâÖV×G’'&’"“°¢&WGW&â³Ó°¢Ð¢66R&Æ7B#¢°¢6öç7BÒ&w5³Ó°¢–b‚'&’æ—4'&’†’ÇÂæÆVæwF‚ÓÓÒ’F‡&÷ræWrW‡&W76–öäW'&÷"‚&Æ7B‚’W‡V7G2æöâÖV×G’'&’"“°¢&WGW&â¶æÆVæwF‚ÒÓ°¢Ð¢FVfVÇC ¢F‡&÷ræWrW‡&W76–öäW'&÷"†gVæ7F–öâ"G¶æÖS'Ò"æ÷BÆÆ÷vVFÂ%TäUD„õ$•¤TEôeTä5D”ôâ"“°¢Ð§Ð¦6Æ72FtW'&÷"W‡FVæG2W'&÷"°¢6öç7G'V7F÷"†ÖW76vRÂ6öFS"Ò$DuôU%$õ""’°¢7WW"†ÖW76vR“°¢F†—2æ6öFRÒ6öFS#°¢F†—2ææÖRÒ$FtW'&÷"#°¢Ð§Ð¦6öç7B$T5U%$Tä4UôÄô4ÂÒ'‚#°¦6öç7BÔ…õ4U$”U5õô”åE2Ò#Cƒ°¦6öç7BDTdTÅEõ4ÕÄUô4õTåBCÒ#°¦gVæ7F–öâ6ö×–ÆTçVÖ&W$–çWB†–çWBÂf&–&ÆW2ÂÆ&VÂ’°¢–b†–çWBÓÓÒfö–B’F‡&÷ræWrFtW'&÷"†–çWB"G¶Æ&VÇÒ"—2&WV—&VF“°¢&WGW&â6ö×–ÆT–çWB†–çWBÂf&–&ÆW2ÂÆ&VÂ“°§Ð¦gVæ7F–öâFD7DFWVæFVæ6–W2†7BÂ–çFòÂ–væ÷&R’°¢–b‡G—Vöb7BÓÓÒ&çVÖ&W""’&WGW&ã°¢f÷"†6öç7B–C"öb6öÆÆV7D–FVçF–f–W'2†7B’’°¢–b‚–væ÷&RÇÂ–væ÷&Ræ†2†–C"’’–çFòæFB†–C"“°¢Ð§Ð¦gVæ7F–öâ—4–FVçF–f–W$¶W’†¶W’’°¢&WGW&âõå´Õ¦×¥õÕ´Õ¦×£Ó•õÒ¢BòçFW7B†¶W’“°§Ð¦gVæ7F–öâFõ66÷R†Fö2’°¢6öç7B66÷S"Òò¢õõU$Uõò¢òö&¦V7Bæ7&VFR†çVÆÂ“°¢f÷"†6öç7B¶²ÂeÒöbö&¦V7BæVçG&–W2†Fö2çf&–&ÆW2’’66÷S%¶µÒÒbçfÇVS°¢&WGW&â66÷S#°§Ð¦gVæ7F–öâ6ö×–ÆT–çWB†–çWBÂf&–&ÆW2ÂÆ&VÂ’°¢–b‡G—Vöb–çWBÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR†–çWB’’&WGW&â–çWC°¢–b‡G—Vöb–çWBÓÓÒ'7G&–ær"’°¢6öç7BG&–ÖÖVBÒ–çWBçG&–Ò‚“°¢6öç7BF—&V7BÒçVÖ&W"‡G&–ÖÖVB“°¢–b‡G&–ÖÖVBÓÒ""bbçVÖ&W"æ—4f–æ—FR†F—&V7B’bbö&¦V7Bç&÷F÷G—Ræ†4÷vå&÷W'G’æ6ÆÂ‡f&–&ÆW2ÂG&–ÖÖVB’ÓÓÒfÇ6R’&WGW&âF—&V7C°¢&WGW&â'6TW‡&W76–öâ‡G&–ÖÖVB“°¢Ð¢F‡&÷ræWrFtW'&÷"†–çWB"G¶Æ&VÇÒ"×W7B&RçVÖ&W"÷"çVÖW&–2W‡&W76–öâ7G&–æv“°§Ð¦gVæ7F–öâ'V–ÆEÆâ†Fö2’°¢6öç7B&öGV6W'2Òò¢õõU$Uõò¢òæWrÖ‚“°¢f÷"†6öç7B6ö×öbö&¦V7BçfÇVW2†Fö2æ6ö×WFF–öç2’’°¢f÷"†6öç7B÷WBöb6ö×æ÷WGWG2’°¢–b‡&öGV6W'2æ†2†÷WB’’F‡&÷ræWrFtW'&÷"†f&–&ÆR"G¶÷WGÒ"†2Ö÷&RF†âöæR&öGV6W"‚"G·&öGV6W'2ævWB†÷WB—Ò"æB"G¶6ö×æ–GÒ"–Â$ÕTÅD•ÄUõ$ôET4U%2"“°¢&öGV6W'2ç6WB†÷WBÂ6ö×æ–B“°¢Ð¢Ð¢6öç7B6ö×–ÆVBÒµÓ°¢f÷"†6öç7B6ö×öbö&¦V7BçfÇVW2†Fö2æ6ö×WFF–öç2’’°¢6öç7BFWVæFVæ6–W3"Òò¢õõU$Uõò¢òæWr6WB‚“°¢6öç7BW‡'2ÒµÓ°¢ÆWB7V6–Ä–çWG3°¢ÆWBG–æÖ–73°¢–b†6ö×æ÷ÓÓÒ&ÖF‚æW‡&W76–öâ"’°¢6öç7BÖ–çWG2Ò6ö×æ–çWG2æW‡&W76–öç3°¢–b†Ö–çWG2bbG—VöbÖ–çWG2ÓÓÒ&ö&¦V7B"bb'&’æ—4'&’†Ö–çWG2’’°¢f÷"†6öç7B÷WBöb6ö×æ÷WGWG2’°¢6öç7B&rÒÖ–çWG5¶÷WEÓ°¢–b‡G—Vöb&rÓÒ'7G&–ær"’F‡&÷ræWrFtW'&÷"†Ö—76–ærW‡&W76–öâ7G&–ærf÷"÷WGWB"G¶÷WGÒ"–âG¶6ö×æ–GÖ“°¢6öç7B7BÒ'6TW‡&W76–öâ‡&r“°¢6öÆÆV7D–FVçF–f–W'2†7B’æf÷$V6‚‚†B’ÓâFWVæFVæ6–W3"æFB†B’“°¢W‡'2çW6‚‡²÷WGWC¢÷WBÂ7BÒ“°¢Ð¢ÒVÇ6R°¢–b‡G—Vöb6ö×æ–çWG2æW‡&W76–öâÓÒ'7G&–ær"’F‡&÷ræWrFtW'&÷"†ÖF‚æW‡&W76–öâ"G¶6ö×æ–GÒ"&WV—&W2–çWG2æW‡&W76–öâ7G&–æv“°¢6öç7B7BÒ'6TW‡&W76–öâ†6ö×æ–çWG2æW‡&W76–öâ“°¢6öÆÆV7D–FVçF–f–W'2†7B’æf÷$V6‚‚†B’ÓâFWVæFVæ6–W3"æFB†B’“°¢W‡'2çW6‚‡²÷WGWC¢6ö×æ÷WGWG5³ÒÂ7BÒ“°¢Ð¢–b„'&’æ—4'&’†6ö×æ–çWG2æFWVæFVæ6–W2’’°¢f÷"†6öç7BBöb6ö×æ–çWG2æFWVæFVæ6–W2’–b‡G—VöbBÓÓÒ'7G&–ær"’FWVæFVæ6–W3"æFB†B“°¢Ð¢ÒVÇ6R–b†6ö×æ÷ÓÓÒ'6–ÒçVæGVÇVÒ"’°¢7V6–Ä–çWG2Ò·Ó°¢f÷"†6öç7B¶W’öb²'F†WF"Â&ÆVæwF‚"Â&r"Â&F×–ær"Â'F–ÖR%Ò’°¢6öç7B&rÒ6ö×æ–çWG5¶¶W•Ó°¢6öç7BæöFRÒ6ö×–ÆT–çWB‡&rÓÓÒfö–Bò¶W’ÓÓÒ&r"ò’ãƒ¢¶W’ÓÓÒ&F×–ær"òãR¢¢&rÂFö2çf&–&ÆW2ÂG¶6ö×æ–GÒâG¶¶W—Ö“°¢7V6–Ä–çWG5¶¶W•ÒÒæöFS°¢–b‡G—VöbæöFRÓÒ&çVÖ&W""’6öÆÆV7D–FVçF–f–W'2†æöFR’æf÷$V6‚‚†B’ÓâFWVæFVæ6–W3"æFB†B’“°¢Ð¢ÒVÇ6R–b†6ö×æ÷ÓÓÒ&G–æÖ–72ç&V7W'&Væ6R"’°¢–b‡G—Vöb6ö×æ–çWG2çWFFRÓÒ'7G&–ær"’F‡&÷ræWrFtW'&÷"†G–æÖ–72ç&V7W'&Væ6R"G¶6ö×æ–GÒ"&WV—&W2–çWG2çWFFRW‡&W76–öâ7G&–æv“°¢6öç7B–æ—F–ÂÒ6ö×–ÆTçVÖ&W$–çWB†6ö×æ–çWG2æ–æ—F–ÂÂFö2çf&–&ÆW2ÂG¶6ö×æ–GÒæ–æ—F–Æ“°¢6öç7B—FW&F–öç2Ò6ö×–ÆTçVÖ&W$–çWB†6ö×æ–çWG2æ—FW&F–öç2ÂFö2çf&–&ÆW2ÂG¶6ö×æ–GÒæ—FW&F–öç6“°¢6öç7BWFFRÒ'6TW‡&W76–öâ†6ö×æ–çWG2çWFFR“°¢6öç7B–væ÷&RÒò¢õõU$Uõò¢òæWr6WB…µ$T5U%$Tä4UôÄô4ÅÒ“°¢FD7DFWVæFVæ6–W2†–æ—F–ÂÂFWVæFVæ6–W3"Â–væ÷&R“°¢FD7DFWVæFVæ6–W2†—FW&F–öç2ÂFWVæFVæ6–W3"Â–væ÷&R“°¢FD7DFWVæFVæ6–W2‡WFFRÂFWVæFVæ6–W3"Â–væ÷&R“°¢G–æÖ–72Ò²÷¢&G–æÖ–72ç&V7W'&Væ6R"Â–æ—F–ÂÂWFFRÂ—FW&F–öç2Ó°¢ÒVÇ6R–b†6ö×æ÷ÓÓÒ&G–æÖ–72æW‡&W76–öâ"’°¢–b‡G—Vöb6ö×æ–çWG2æW‡&W76–öâÓÒ'7G&–ær"’F‡&÷ræWrFtW'&÷"†G–æÖ–72æW‡&W76–öâ"G¶6ö×æ–GÒ"&WV—&W2–çWG2æW‡&W76–öâ7G&–æv“°¢6öç7BW‡&W76–öâÒ'6TW‡&W76–öâ†6ö×æ–çWG2æW‡&W76–öâ“°¢6öç7B&–æBÒ·Ó°¢6öç7BÆö6Ç2Òò¢õõU$Uõò¢òæWr6WB‚“°¢6öç7B&t&–æBÒ6ö×æ–çWG2æ&–æC°¢–b‡&t&–æBÓÒfö–Bbb&t&–æBÓÒçVÆÂ’°¢–b‡G—Vöb&t&–æBÓÒ&ö&¦V7B"ÇÂ'&’æ—4'&’‡&t&–æB’’F‡&÷ræWrFtW'&÷"†G–æÖ–72æW‡&W76–öâ"G¶6ö×æ–GÒ"–çWG2æ&–æB×W7B&Râö&¦V7F“°¢f÷"†6öç7B¶¶W’Â&uÒöbö&¦V7BæVçG&–W2‡&t&–æB’’°¢–b‚—4–FVçF–f–W$¶W’†¶W’’’F‡&÷ræWrFtW'&÷"†G–æÖ–72æW‡&W76–öâ"G¶6ö×æ–GÒ"†2–çfÆ–B&–æF–æræÖR"G¶¶W—Ò&Â$”ådÄ”Eô$”äD”är"“°¢Æö6Ç2æFB†¶W’“°¢&–æE¶¶W•ÒÒ6ö×–ÆTçVÖ&W$–çWB‡&rÂFö2çf&–&ÆW2ÂG¶6ö×æ–GÒæ&–æBâG¶¶W—Ö“°¢Ð¢Ð¢FD7DFWVæFVæ6–W2†W‡&W76–öâÂFWVæFVæ6–W3"ÂÆö6Ç2“°¢f÷"†6öç7BfÂöbö&¦V7BçfÇVW2†&–æB’’FD7DFWVæFVæ6–W2‡fÂÂFWVæFVæ6–W3"ÂÆö6Ç2“°¢G–æÖ–72Ò²÷¢&G–æÖ–72æW‡&W76–öâ"ÂW‡&W76–öâÂ&–æBÓ°¢ÒVÇ6R–b†6ö×æ÷ÓÓÒ&G–æÖ–72ç6W&–W2"’°¢–b‡G—Vöb6ö×æ–çWG2ç6÷W&6RÓÒ'7G&–ær"’F‡&÷ræWrFtW'&÷"†G–æÖ–72ç6W&–W2"G¶6ö×æ–GÒ"&WV—&W2–çWG2ç6÷W&6Rf&–&ÆRæÖV“°¢–b‡G—Vöb6ö×æ–çWG2æW‡&W76–öâÓÒ'7G&–ær"’F‡&÷ræWrFtW'&÷"†G–æÖ–72ç6W&–W2"G¶6ö×æ–GÒ"&WV—&W2–çWG2æW‡&W76–öâ7G&–æv“°¢6öç7B6÷W&6RÒ6ö×æ–çWG2ç6÷W&6S°¢6öç7B6÷W&6Uf"ÒFö2çf&–&ÆW5·6÷W&6UÓ°¢–b‚6÷W&6Uf"’F‡&÷ræWrFtW'&÷"†G–æÖ–72ç6W&–W2"G¶6ö×æ–GÒ"6÷W&6R"G·6÷W&6WÒ"—2æ÷B¶æ÷vâf&–&ÆVÂ%Tä´äõtåôDUTäDTä5’"“°¢–b‡6÷W&6Uf"çG—RÓÒ&'&’"’F‡&÷ræWrFtW'&÷"†G–æÖ–72ç6W&–W2"G¶6ö×æ–GÒ"6÷W&6R"G·6÷W&6WÒ"×W7B&Râ'&’f&–&ÆVÂ$”ådÄ”Eõ4õU$4R"“°¢–b†6ö×æ–çWG2çf&–&ÆRÓÒfö–BbbG—Vöb6ö×æ–çWG2çf&–&ÆRÓÒ'7G&–ær"’F‡&÷ræWrFtW'&÷"†G–æÖ–72ç6W&–W2"G¶6ö×æ–GÒ"–çWG2çf&–&ÆR×W7B&R7G&–æv“°¢6öç7Bf&–&ÆRÒG—Vöb6ö×æ–çWG2çf&–&ÆRÓÓÒ'7G&–ær"ò6ö×æ–çWG2çf&–&ÆR¢'‚#°¢–b‚—4–FVçF–f–W$¶W’‡f&–&ÆR’’F‡&÷ræWrFtW'&÷"†G–æÖ–72ç6W&–W2"G¶6ö×æ–GÒ"†2–çfÆ–Bf&–&ÆRæÖR"G·f&–&ÆWÒ&Â$”ådÄ”Eõd$”$ÄR"“°¢6öç7BW‡&W76–öâÒ'6TW‡&W76–öâ†6ö×æ–çWG2æW‡&W76–öâ“°¢FWVæFVæ6–W3"æFB‡6÷W&6R“°¢FD7DFWVæFVæ6–W2†W‡&W76–öâÂFWVæFVæ6–W3"Âò¢õõU$Uõò¢òæWr6WB…·f&–&ÆUÒ’“°¢G–æÖ–72Ò²÷¢&G–æÖ–72ç6W&–W2"Â6÷W&6RÂW‡&W76–öâÂf&–&ÆRÓ°¢ÒVÇ6R–b†6ö×æ÷ÓÓÒ&G–æÖ–72ç6×ÆR"’°¢–b‡G—Vöb6ö×æ–çWG2æW‡&W76–öâÓÒ'7G&–ær"’F‡&÷ræWrFtW'&÷"†G–æÖ–72ç6×ÆR"G¶6ö×æ–GÒ"&WV—&W2–çWG2æW‡&W76–öâ7G&–æv“°¢–b†6ö×æ–çWG2çf&–&ÆRÓÒfö–BbbG—Vöb6ö×æ–çWG2çf&–&ÆRÓÒ'7G&–ær"’F‡&÷ræWrFtW'&÷"†G–æÖ–72ç6×ÆR"G¶6ö×æ–GÒ"–çWG2çf&–&ÆR×W7B&R7G&–æv“°¢6öç7Bf&–&ÆRÒG—Vöb6ö×æ–çWG2çf&–&ÆRÓÓÒ'7G&–ær"ò6ö×æ–çWG2çf&–&ÆR¢'‚#°¢–b‚—4–FVçF–f–W$¶W’‡f&–&ÆR’’F‡&÷ræWrFtW'&÷"†G–æÖ–72ç6×ÆR"G¶6ö×æ–GÒ"†2–çfÆ–Bf&–&ÆRæÖR"G·f&–&ÆWÒ&Â$”ådÄ”Eõd$”$ÄR"“°¢6öç7B&tFöÖ–âÒ6ö×æ–çWG2æFöÖ–ã°¢–b‚'&’æ—4'&’‡&tFöÖ–â’ÇÂ&tFöÖ–âæÆVæwF‚ÓÒ"’F‡&÷ræWrFtW'&÷"†G–æÖ–72ç6×ÆR"G¶6ö×æ–GÒ"&WV—&W2–çWG2æFöÖ–â¶Â%Ö“°¢6öç7BÒ6ö×–ÆTçVÖ&W$–çWB‡&tFöÖ–å³ÒÂFö2çf&–&ÆW2ÂG¶6ö×æ–GÒæFöÖ–âã“°¢6öç7B"Ò6ö×–ÆTçVÖ&W$–çWB‡&tFöÖ–å³ÒÂFö2çf&–&ÆW2ÂG¶6ö×æ–GÒæFöÖ–âã“°¢6öç7B6×ÆW2Ò6ö×–ÆTçVÖ&W$–çWB†6ö×æ–çWG2ç6×ÆW2ÓÓÒfö–BòDTdTÅEõ4ÕÄUô4õTåBC¢6ö×æ–çWG2ç6×ÆW2ÂFö2çf&–&ÆW2ÂG¶6ö×æ–GÒç6×ÆW6“°¢6öç7BW‡&W76–öâÒ'6TW‡&W76–öâ†6ö×æ–çWG2æW‡&W76–öâ“°¢6öç7B–væ÷&RÒò¢õõU$Uõò¢òæWr6WB…·f&–&ÆUÒ“°¢FD7DFWVæFVæ6–W2†W‡&W76–öâÂFWVæFVæ6–W3"Â–væ÷&R“°¢FD7DFWVæFVæ6–W2†ÂFWVæFVæ6–W3"“°¢FD7DFWVæFVæ6–W2†"ÂFWVæFVæ6–W3"“°¢FD7DFWVæFVæ6–W2‡6×ÆW2ÂFWVæFVæ6–W3"“°¢G–æÖ–72Ò²÷¢&G–æÖ–72ç6×ÆR"ÂW‡&W76–öâÂf&–&ÆRÂFöÖ–ã¢¶Â%ÒÂ6×ÆW2Ó°¢ÒVÇ6R°¢F‡&÷ræWrFtW'&÷"†Vç7W÷'FVB6ö×WFF–öâ÷"G¶6ö×æ÷Ò"öâ"G¶6ö×æ–GÒ&Â%Tä´äõtåô4ôÕôõ"“°¢Ð¢f÷"†6öç7BFWöbFWVæFVæ6–W3"’°¢–b‚Fö2çf&–&ÆW5¶FWÒ’F‡&÷ræWrFtW'&÷"†6ö×WFF–öâ"G¶6ö×æ–GÒ"FWVæG2öâVæ¶æ÷vâf&–&ÆR"G¶FWÒ&Â%Tä´äõtåôDUTäDTä5’"“°¢Ð¢6ö×–ÆVBçW6‚‡²6ö×ÂFWVæFVæ6–W3¢FWVæFVæ6–W3"ÂW‡&W76–öç3¢W‡'2Â7V6–Ä–çWG2ÂG–æÖ–72Ò“°¢Ð¢6öç7B'”–BÒæWrÖ†6ö×–ÆVBæÖ‚†2’Óâ¶2æ6ö×æ–BÂ5Ò’“°¢6öç7B–æFVw&VRÒò¢õõU$Uõò¢òæWrÖ‚“°¢6öç7BFWVæFVçG2Òò¢õõU$Uõò¢òæWrÖ‚“°¢f÷"†6öç7B2öb6ö×–ÆVB’–æFVw&VRç6WB†2æ6ö×æ–BÂ“°¢f÷"†6öç7B2öb6ö×–ÆVB’°¢6öç7BFW46ö×2Òò¢õõU$Uõò¢òæWr6WB‚“°¢f÷"†6öç7BFWöb2æFWVæFVæ6–W2’°¢FWVæFVçG2ç6WB†FWÂ†FWVæFVçG2ævWB†FW’óòò¢õõU$Uõò¢òæWr6WB‚’’æFB†2æ6ö×æ–B’“°¢6öç7B&öBÒ&öGV6W'2ævWB†FW“°¢–b‡&öBbb&öBÓÒ2æ6ö×æ–B’FW46ö×2æFB‡&öB“°¢–b‡&öBÓÓÒ2æ6ö×æ–B’F‡&÷ræWrFtW'&÷"†6ö×WFF–öâ"G¶2æ6ö×æ–GÒ"FWVæG2öâ—G2÷vâ÷WGWB†–×Æ–6—BfVVF&6²Æö÷f÷&&–FFVâ–Â$5”4ÄUôDUDT5DTB"“°¢Ð¢–æFVw&VRç6WB†2æ6ö×æ–BÂFW46ö×2ç6—¦R“°¢f÷"†6öç7BöbFW46ö×2’°¢6öç7B¶W’Ò6ö×¢G·Ö°¢FWVæFVçG2ç6WB†¶W’Â†FWVæFVçG2ævWB†¶W’’óòò¢õõU$Uõò¢òæWr6WB‚’’æFB†2æ6ö×æ–B’“°¢Ð¢Ð¢6öç7BVWVRÒ²ââæ–æFVw&VRæVçG&–W2‚•Òæf–ÇFW"‚…²ÂEÒ’ÓâBÓÓÒ’æÖ‚…¶–C%Ò’Óâ–C"’ç6÷'B‚“°¢6öç7B÷&FW"ÒµÓ°¢v†–ÆR‡VWVRæÆVæwF‚’°¢6öç7B–C"ÒVWVRç6†–gB‚“°¢÷&FW"çW6‚†'”–BævWB†–C"’“°¢f÷"†6öç7BæW‡C"öb²ââæFWVæFVçG2ævWB†6ö×¢G¶–C'Ö’óòµÕÒç6÷'B‚’’°¢–æFVw&VRç6WB†æW‡C"Â†–æFVw&VRævWB†æW‡C"’óò’Ò“°¢–b†–æFVw&VRævWB†æW‡C"’ÓÓÒ’°¢VWVRçW6‚†æW‡C"“°¢VWVRç6÷'B‚“°¢Ð¢Ð¢Ð¢–b†÷&FW"æÆVæwF‚ÓÒ6ö×–ÆVBæÆVæwF‚’°¢6öç7B&VÖ–æ–ærÒ²ââæ–æFVw&VRæVçG&–W2‚•Òæf–ÇFW"‚…²ÂEÒ’ÓâBâ’æÖ‚…¶–C%Ò’Óâ–C"“°¢F‡&÷ræWrFtW'&÷"†6ö×WFF–öâDr7–6ÆRFWFV7FVB–çföÇf–æs¢G·&VÖ–æ–æræ¦ö–â‚"Â"—ÖÂ$5”4ÄUôDUDT5DTB"“°¢Ð¢6öç7B6ö×FWVæFVçG2Ò†6–B’ÓâFWVæFVçG2ævWB†6ö×¢G¶6–GÖ’óòò¢õõU$Uõò¢òæWr6WB‚“°¢&WGW&â°¢÷&FW"À¢&öGV6W'2À¢FWVæFVçG2À¢FWVæFVæ6–W4'”6ö×¢æWrÖ†6ö×–ÆVBæÖ‚†2’Óâ¶2æ6ö×æ–BÂ2æFWVæFVæ6–W5Ò’’À¢&WfW'6T6Æ÷7W&R†6†ævVEf'2’°¢f"ö"Âö##°¢6öç7BF—'G”6ö×2Òò¢õõU$Uõò¢òæWr6WB‚“°¢6öç7BVWVUf'2Ò²ââæ6†ævVEf'5Ó°¢6öç7B6VVåf'2ÒæWr6WB†6†ævVEf'2“°¢v†–ÆR‡VWVUf'2æÆVæwF‚’°¢6öç7BbÒVWVUf'2ç6†–gB‚“°¢6öç7B&öBÒ&öGV6W'2ævWB‡b“°¢–b‡&öBbbF—'G”6ö×2æ†2‡&öB’’°¢F—'G”6ö×2æFB‡&öB“°¢f÷"†6öç7B6öç7VÖW"öb6ö×FWVæFVçG2‡&öB’’–b‚F—'G”6ö×2æ†2†6öç7VÖW"’’°¢F—'G”6ö×2æFB†6öç7VÖW"“°¢f÷"†6öç7B÷WBöb‚…ö"Ò'”–BævWB†6öç7VÖW"’’ÓÒçVÆÂòfö–B¢ö"æ6ö×æ÷WGWG2’óòµÒ’°¢–b‚6VVåf'2æ†2†÷WB’’°¢6VVåf'2æFB†÷WB“°¢VWVUf'2çW6‚†÷WB“°¢Ð¢Ð¢Ð¢Ð¢f÷"†6öç7BF—&V7BöbFWVæFVçG2ævWB‡b’óòµÒ’°¢–b‚F—'G”6ö×2æ†2†F—&V7B’’°¢F—'G”6ö×2æFB†F—&V7B“°¢f÷"†6öç7B÷WBöb‚…ö#"Ò'”–BævWB†F—&V7B’’ÓÒçVÆÂòfö–B¢ö#"æ6ö×æ÷WGWG2’óòµÒ’–b‚6VVåf'2æ†2†÷WB’’°¢6VVåf'2æFB†÷WB“°¢VWVUf'2çW6‚†÷WB“°¢Ð¢Ð¢Ð¢Ð¢&WGW&âF—'G”6ö×3°¢Ð¢Ó°§Ð¦gVæ7F–öâ—5Æ–åö–çB‡fÇVR’°¢–b‡G—VöbfÇVRÓÒ&ö&¦V7B"ÇÂfÇVRÓÓÒçVÆÂÇÂ'&’æ—4'&’‡fÇVR’’&WGW&âfÇ6S°¢6öç7B&÷FòÒö&¦V7BævWE&÷F÷G—Töb‡fÇVR“°¢–b‡&÷FòÓÒö&¦V7Bç&÷F÷G—Rbb&÷FòÓÒçVÆÂ’&WGW&âfÇ6S°¢&WGW&âö&¦V7BçfÇVW2‡fÇVR’æWfW'’‚‡b’ÓâG—VöbbÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡b’“°§Ð¦gVæ7F–öâ6öW&6T÷WGWB‡fÇVRÂf&–&ÆR’°¢–b‡G—VöbfÇVRÓÓÒ&çVÖ&W""’°¢–b‡f&–&ÆRçG—RÓÓÒ&çVÖ&W""’&WGW&âfÇVS°¢–b‡f&–&ÆRçG—RÓÓÒ&&ööÆVâ"’&WGW&âfÇVRÓÒ°¢Ð¢–b‡G—VöbfÇVRÓÓÒ&&ööÆVâ"bbf&–&ÆRçG—RÓÓÒ&&ööÆVâ"’&WGW&âfÇVS°¢–b‡G—VöbfÇVRÓÓÒ'7G&–ær"bbf&–&ÆRçG—RÓÓÒ'7G&–ær"’&WGW&âfÇVS°¢–b„'&’æ—4'&’‡fÇVR’’°¢–b‡f&–&ÆRçG—RÓÓÒ'fV7F÷#""bbfÇVRæÆVæwF‚ÓÓÒ"’&WGW&âfÇVS°¢–b‡f&–&ÆRçG—RÓÓÒ&'&’"ÇÂf&–&ÆRçG—RÓÓÒ'fV7F÷#""’°¢–b‡fÇVRæÆVæwF‚âSR’F‡&÷ræWrW‡&W76–öäW'&÷"†&W7VÇB'&’W†6VVG2—FVÒÆ–Ö—Bf÷"f&–&ÆR"G·f&–&ÆRçG—WÒ&“°¢6öç7BçVÖW&–2ÒfÇVRæWfW'’‚‡b’ÓâG—VöbbÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡b’“°¢–b†çVÖW&–2’&WGW&âfÇVS°¢–b‡f&–&ÆRçG—RÓÓÒ&'&’"bbfÇVRæWfW'’†—5Æ–åö–çB’’&WGW&âfÇVS°¢Ð¢Ð¢F‡&÷ræWrW‡&W76–öäW'&÷"†&W7VÇBG—R—2–æ6ö×F–&ÆRv—F‚f&–&ÆR"G·f&–&ÆRçG—WÒ&“°§Ð¦gVæ7F–öâ&V6ö×WFTFö7VÖVçB†Fö2Â÷F–öç2Ò·Ò’°¢6öç7B7F'BÒG—VöbW&f÷&Öæ6RÓÒ'VæFVf–æVB"òW&f÷&Öæ6Rææ÷r‚’¢FFRææ÷r‚“°¢6öç7BÆâÒ'V–ÆEÆâ†Fö2“°¢6öç7BæW‡C"Ò7G'V7GW&VD6ÆöæR†Fö2“°¢6öç7B66÷S"ÒFõ66÷R†æW‡C"“°¢6öç7BW'&÷'3"Ò·Ó°¢6öç7BWfÇVFVBÒµÓ°¢6öç7B6¶—VD'”'VFvWBÒµÓ°¢6öç7BF—'G”–G2Ò÷F–öç2æ6†ævVEf&–&ÆW2òÆâç&WfW'6T6Æ÷7W&R†÷F–öç2æ6†ævVEf&–&ÆW2’¢æWr6WB‡Æâæ÷&FW"æÖ‚†2’Óâ2æ6ö×æ–B’“°¢6öç7B'VFvWD×2Ò÷F–öç2æ'VFvWD×2óòS°¢ÆWB'VFvWDW†6VVFVBÒfÇ6S°¢f÷"†6öç7BVçG'’öbÆâæ÷&FW"’°¢–b‚F—'G”–G2æ†2†VçG'’æ6ö×æ–B’’6öçF–çVS°¢6öç7Bæ÷rÒG—VöbW&f÷&Öæ6RÓÒ'VæFVf–æVB"òW&f÷&Öæ6Rææ÷r‚’¢FFRææ÷r‚“°¢–b†æ÷rÒ7F'Bâ'VFvWD×2’°¢'VFvWDW†6VVFVBÒG'VS°¢f÷"†6öç7B&W7BöbÆâæ÷&FW"’–b†F—'G”–G2æ†2‡&W7Bæ6ö×æ–B’bbWfÇVFVBæ–æ6ÇVFW2‡&W7Bæ6ö×æ–B’’6¶—VD'”'VFvWBçW6‚‡&W7Bæ6ö×æ–B“°¢'&V³°¢Ð¢G'’°¢6öç7BWFFW2Ò·Ó°¢–b†VçG'’æ6ö×æ÷ÓÓÒ&ÖF‚æW‡&W76–öâ"’°¢6öç7B'VFvWBÒ²÷3¢ÂÖ„÷3¢&SRÓ°¢f÷"†6öç7B²÷WGWBÂ7BÒöbVçG'’æW‡&W76–öç2’WFFW5¶÷WGWEÒÒWfÇVFT7B†7BÂ66÷S"Â'VFvWB“°¢ÒVÇ6R–b†VçG'’æ6ö×æ÷ÓÓÒ'6–ÒçVæGVÇVÒ"bbVçG'’ç7V6–Ä–çWG2’°¢6öç7BWfÄf–VÆBÒ†²’Óâ°¢6öç7BâÒVçG'’ç7V6–Ä–çWG5¶µÓ°¢6öç7BfÂÒG—VöbâÓÓÒ&çVÖ&W""òâ¢WfÇVFT7B†âÂ66÷S"“°¢–b‡G—VöbfÂÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR‡fÂ’’F‡&÷ræWrW‡&W76–öäW'&÷"†VæGVÇVÒ&ÖWFW"G¶·Ò×W7B&Rf–æ—FRçVÖ&W&“°¢&WGW&âfÃ°¢Ó°¢6öç7BF†WFÒWfÄf–VÆB‚'F†WF"“°¢6öç7BÆVæwF‚ÒÖF‚æÖ‚ƒãRÂWfÄf–VÆB‚&ÆVæwF‚"’“°¢6öç7BrÒÖF‚æÖ‚ƒãÂWfÄf–VÆB‚&r"’“°¢6öç7BF×–ærÒÖF‚æÖ‚ƒÂWfÄf–VÆB‚&F×–ær"’“°¢6öç7BBÒÖF‚æÖ‚ƒÂWfÄf–VÆB‚'F–ÖR"’“°¢6öç7BöÖVvÒÖF‚ç7'B†ròÆVæwF‚“°¢6öç7BF†WFÒF†WF¢ÖF‚æW‡‚ÖF×–ær¢B’¢ÖF‚æ6÷2†öÖVv¢B“°¢WFFW5¶VçG'’æ6ö×æ÷WGWG5³ÕÒÒF†WF°¢–b†VçG'’æ6ö×æ÷WGWG5³Ò’WFFW5¶VçG'’æ6ö×æ÷WGWG5³ÕÒÒÖF‚ç6–â‡F†WF’¢ÆVæwFƒ°¢–b†VçG'’æ6ö×æ÷WGWG5³%Ò’WFFW5¶VçG'’æ6ö×æ÷WGWG5³%ÕÒÒƒÒÖF‚æ6÷2‡F†WF’’¢ÆVæwFƒ°¢ÒVÇ6R–b†VçG'’æG–æÖ–72’°¢6öç7BBÒVçG'’æG–æÖ–73°¢6öç7B'VFvWBÒ²÷3¢ÂÖ„÷3¢&SRÓ°¢6öç7BWfÄçVÖ&W"Ò†–çWBÂÆ&VÂ’Óâ°¢6öç7BfÂÒG—Vöb–çWBÓÓÒ&çVÖ&W""ò–çWB¢WfÇVFT7B†–çWBÂ66÷S"Â'VFvWB“°¢–b‡G—VöbfÂÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR‡fÂ’’F‡&÷ræWrW‡&W76–öäW'&÷"†G¶Æ&VÇÒ×W7B&Rf–æ—FRçVÖ&W&“°¢&WGW&âfÃ°¢Ó°¢6öç7B÷WGWDæÖRÒVçG'’æ6ö×æ÷WGWG5³Ó°¢–b†Bæ÷ÓÓÒ&G–æÖ–72ç&V7W'&Væ6R"’°¢6öç7BƒÒWfÄçVÖ&W"†Bæ–æ—F–ÂÂ%&V7W'&Væ6R–æ—F–Â"“°¢6öç7B&t—FW&F–öç2ÒWfÄçVÖ&W"†Bæ—FW&F–öç2Â%&V7W'&Væ6R—FW&F–öç2"“°¢6öç7B—FW&F–öç2ÒÖF‚ç&÷VæB‡&t—FW&F–öç2“°¢–b†—FW&F–öç2ÂÇÂ—FW&F–öç2âS2’°¢F‡&÷ræWrFtW'&÷"†•DU$D”ôåôÄ”Ô•C¢—FW&F–öç2×W7B&R&WGvVVâæB†v÷BG¶—FW&F–öç7Ò–Â$•DU$D”ôåôÄ”Ô•B"“°¢Ð¢6öç7BÆö6ÂÒ²ââç66÷S"Ó°¢Æö6Åµ$T5U%$Tä4UôÄô4ÅÒÒƒ°¢6öç7BG&¦V7F÷'’Ò·ƒÓ°¢ÆWB7W'&VçC"Òƒ°¢f÷"†ÆWB²Ò²²Â—FW&F–öç3²²²²’°¢'VFvWBæ÷2²³°¢–b†'VFvWBæ÷2â'VFvWBæÖ„÷2’F‡&÷ræWrW‡&W76–öäW'&÷"‚$WfÇVF–öâ÷W&F–öâ'VFvWBW†6VVFVB"Â$UdÅô%TDtUB"“°¢6öç7BæW‡C#"ÒWfÇVFT7B†BçWFFRÂÆö6ÂÂ'VFvWB“°¢–b‡G—VöbæW‡C#"ÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR†æW‡C#"’’F‡&÷ræWrW‡&W76–öäW'&÷"‚%&V7W'&Væ6RWFFR×W7B&öGV6Rf–æ—FRçVÖ&W""“°¢7W'&VçC"ÒæW‡C##°¢Æö6Åµ$T5U%$Tä4UôÄô4ÅÒÒ7W'&VçC#°¢G&¦V7F÷'’çW6‚†7W'&VçC"“°¢Ð¢WFFW5¶÷WGWDæÖUÒÒG&¦V7F÷'“°¢ÒVÇ6R–b†Bæ÷ÓÓÒ&G–æÖ–72æW‡&W76–öâ"’°¢6öç7BÆö6ÂÒ²ââç66÷S"Ó°¢f÷"†6öç7B¶¶W’Â&–æF–æuÒöbö&¦V7BæVçG&–W2†Bæ&–æB’’°¢6öç7BfÇVS"ÒG—Vöb&–æF–ærÓÓÒ&çVÖ&W""ò&–æF–ær¢WfÇVFT7B†&–æF–ærÂ66÷S"Â'VFvWB“°¢–b‡G—VöbfÇVS"ÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR‡fÇVS"’’F‡&÷ræWrW‡&W76–öäW'&÷"†&–æF–ær"G¶¶W—Ò"×W7BWfÇVFRFòf–æ—FRçVÖ&W&“°¢Æö6Å¶¶W•ÒÒfÇVS#°¢Ð¢6öç7BfÇVRÒWfÇVFT7B†BæW‡&W76–öâÂÆö6ÂÂ'VFvWB“°¢–b‡G—VöbfÇVRÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR‡fÇVR’’F‡&÷ræWrW‡&W76–öäW'&÷"‚$W‡&W76–öâ6ö×WFR×W7B&öGV6Rf–æ—FRçVÖ&W""“°¢WFFW5¶÷WGWDæÖUÒÒfÇVS°¢ÒVÇ6R–b†Bæ÷ÓÓÒ&G–æÖ–72ç6W&–W2"’°¢6öç7B6÷W&6UfÇVRÒ66÷S%¶Bç6÷W&6UÓ°¢–b‚'&’æ—4'&’‡6÷W&6UfÇVR’’F‡&÷ræWrW‡&W76–öäW'&÷"†6W&–W26÷W&6R"G¶Bç6÷W&6WÒ"×W7B&Râ'&–“°¢–b‡6÷W&6UfÇVRæÆVæwF‚âÔ…õ4U$”U5õô”åE2’F‡&÷ræWrW‡&W76–öäW'&÷"†4ÕÄUôÄ”Ô•C¢6W&–W2ÆVæwF‚G·6÷W&6UfÇVRæÆVæwF‡ÒW†6VVG2G´Ô…õ4U$”U5õô”åE7ÖÂ%4ÕÄUôÄ”Ô•B"“°¢6öç7BÆö6ÂÒ²ââç66÷S"Ó°¢6öç7Bö–çG2ÒµÓ°¢f÷"†6öç7B&u‚öb6÷W&6UfÇVR’°¢–b‡G—Vöb&u‚ÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR‡&u‚’’F‡&÷ræWrW‡&W76–öäW'&÷"†6W&–W26÷W&6R"G¶Bç6÷W&6WÒ"×W7B6öçF–âf–æ—FRçVÖ&W'6“°¢Æö6Å¶Bçf&–&ÆUÒÒ&uƒ°¢6öç7B’ÒWfÇVFT7B†BæW‡&W76–öâÂÆö6ÂÂ'VFvWB“°¢–b‡G—Vöb’ÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR‡’’’F‡&÷ræWrW‡&W76–öäW'&÷"‚%6W&–W2W‡&W76–öâ×W7B&öGV6Rf–æ—FRçVÖ&W""“°¢ö–çG2çW6‚‡²ƒ¢&u‚Â’Ò“°¢Ð¢WFFW5¶÷WGWDæÖUÒÒö–çG3°¢ÒVÇ6R–b†Bæ÷ÓÓÒ&G–æÖ–72ç6×ÆR"’°¢6öç7BÒWfÄçVÖ&W"†BæFöÖ–å³ÒÂ%6×ÆRFöÖ–â7F'B"“°¢6öç7B"ÒWfÄçVÖ&W"†BæFöÖ–å³ÒÂ%6×ÆRFöÖ–âVæB"“°¢–b‚†Â"’’F‡&÷ræWrW‡&W76–öäW'&÷"‚%6×ÆRFöÖ–â×W7B6F—6g’Â""“°¢6öç7B&u6×ÆW2ÒWfÄçVÖ&W"†Bç6×ÆW2Â%6×ÆR6÷VçB"“°¢6öç7B6÷VçBÒÖF‚ç&÷VæB‡&u6×ÆW2“°¢–b†6÷VçBÂ"ÇÂ6÷VçBâÔ…õ4U$”U5õô”åE2’F‡&÷ræWrW‡&W76–öäW'&÷"†4ÕÄUôÄ”Ô•C¢6×ÆW2×W7B&R&WGvVVâ"æBG´Ô…õ4U$”U5õô”åE7Ò†v÷BG¶6÷VçGÒ–Â%4ÕÄUôÄ”Ô•B"“°¢6öç7BÆö6ÂÒ²ââç66÷S"Ó°¢6öç7Bö–çG2ÒµÓ°¢f÷"†ÆWB’Ò²’Â6÷VçC²’²²’°¢6öç7B‚Ò²†"Ò’¢’ò†6÷VçBÒ“°¢Æö6Å¶Bçf&–&ÆUÒÒƒ°¢6öç7B’ÒWfÇVFT7B†BæW‡&W76–öâÂÆö6ÂÂ'VFvWB“°¢–b‡G—Vöb’ÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR‡’’’F‡&÷ræWrW‡&W76–öäW'&÷"‚%6×ÆRW‡&W76–öâ×W7B&öGV6Rf–æ—FRçVÖ&W""“°¢ö–çG2çW6‚‡²‚Â’Ò“°¢Ð¢WFFW5¶÷WGWDæÖUÒÒö–çG3°¢Ð¢Ð¢f÷"†6öç7B¶æÖS"ÂfÅÒöbö&¦V7BæVçG&–W2‡WFFW2’’°¢6öç7Bf&–&ÆRÒæW‡C"çf&–&ÆW5¶æÖS%Ó°¢–b‚f&–&ÆR’F‡&÷ræWrFtW'&÷"†÷WGWBf&–&ÆR"G¶æÖS'Ò"Ö—76–ærg&öÒf&–&ÆW6“°¢6öç7B6öW&6VBÒ6öW&6T÷WGWB‡fÂÂf&–&ÆR“°¢f&–&ÆRçfÇVRÒ6öW&6VC°¢66÷S%¶æÖS%ÒÒ6öW&6VC°¢Ð¢WfÇVFVBçW6‚†VçG'’æ6ö×æ–B“°¢Ò6F6‚†R’°¢W'&÷'3%¶VçG'’æ6ö×æ–EÒÒRæÖW76vS°¢Ð¢Ð¢6öç7BVæBÒG—VöbW&f÷&Öæ6RÓÒ'VæFVf–æVB"òW&f÷&Öæ6Rææ÷r‚’¢FFRææ÷r‚“°¢&WGW&â²Fö7VÖVçC¢æW‡C"ÂW'&÷'3¢W'&÷'3"ÂWfÇVFVBÂ6¶—VD'”'VFvWBÂGW&F–öä×3¢VæBÒ7F'BÂ'VFvWDW†6VVFVBÓ°§Ð¦gVæ7F–öâ6öÆÆV7DFW66VæFçG2†Fö2Â–G2’°¢6öç7B÷WBÒæWr6WB†–G2“°¢ÆWBw&WrÒG'VS°¢v†–ÆR†w&Wr’°¢w&WrÒfÇ6S°¢f÷"†6öç7Bâöbö&¦V7BçfÇVW2†Fö2ææöFW2’’°¢–b†âç&VçD–Bbb÷WBæ†2†âç&VçD–B’bb÷WBæ†2†âæ–B’’°¢÷WBæFB†âæ–B“°¢w&WrÒG'VS°¢Ð¢Ð¢Ð¢&WGW&â÷WC°§Ð¦gVæ7F–öâ6öÆÆV7Dæ6W7F÷'2†Fö2Â–G2’°¢f"ö"Âö##°¢6öç7B÷WBÒæWr6WB†–G2“°¢f÷"†6öç7B–C"öb–G2’°¢ÆWB7W"Ò‚…ö"ÒFö2ææöFW5¶–C%Ò’ÓÒçVÆÂòfö–B¢ö"ç&VçD–B’óòçVÆÃ°¢v†–ÆR†7W"bb÷WBæ†2†7W"’’°¢÷WBæFB†7W"“°¢7W"Ò‚…ö#"ÒFö2ææöFW5¶7W%Ò’ÓÒçVÆÂòfö–B¢ö#"ç&VçD–B’óòçVÆÃ°¢Ð¢Ð¢&WGW&â÷WC°§Ð¦6öç7B4T5$UEõTU%’Òõâ†•²ÕõÓö¶W—Æ¶W—ÇFö¶VçÆ66W75²ÕõÓ÷Fö¶VçÇ&Vg&W6…²ÕõÓ÷Fö¶VçÇ6V7&WGÆ6Æ–VçE²ÕõÓ÷6V7&WGÇ77v÷&GÇ77vGÆWF‡ÆWF†÷&—¦F–öçÇ6–væGW&WÇ6–wÆ7&VFVçF–Â’Bö“°¦6öç7B4T5$UEõ$õÒõâ†•²ÕõÓö¶W—ÇFö¶VçÆ66W75²ÕõÓ÷Fö¶VçÇ&Vg&W6…²ÕõÓ÷Fö¶VçÇ6V7&WGÆ6Æ–VçE²ÕõÓ÷6V7&WGÇ77v÷&GÇ77vGÆWF†÷&—¦F–öçÆWF…²ÕõÓ÷Fö¶VçÇ&—fFU²ÕõÓö¶W’’Bö“°¦gVæ7F–öâ67'V%6÷W&6UW&’‡W&“"’°¢–b‚W&“"’&WGW&âW&“#°¢G'’°¢6öç7BRÒæWrU$Â‡W&“"“°¢–b‡RçW6W&æÖRÇÂRç77v÷&B’°¢RçW6W&æÖRÒ"#°¢Rç77v÷&BÒ"#°¢Ð¢f÷"†6öç7B²öb²ââçRç6V&6…&×2æ¶W—2‚•Ò’–b…4T5$UEõTU%’çFW7B†²’’Rç6V&6…&×2æFVÆWFR†²“°¢&WGW&âRçFõ7G&–ær‚“°¢Ò6F6‚°¢&WGW&âW&“"ç&WÆ6R‚õÂõÂõµâôÇ5Ò³¥µâôÇ5Ò´òÂ"òò"“°¢Ð§Ð¦gVæ7F–öâ&VF7DFö7VÖVçD7&VFVçF–Ç2†Fö2’°¢6öç7B÷WBÒ7G'V7GW&VD6ÆöæR†Fö2“°¢f÷"†6öç7B2öbö&¦V7BçfÇVW2†÷WBç6÷W&6W2’’°¢–b‡2çW&’’2çW&’Ò67'V%6÷W&6UW&’‡2çW&’“°¢–b‡2ææ÷FW2’2ææ÷FW2Ò2ææ÷FW2ç&WÆ6R‚õÆ"„&V&W%Ç2µ´Õ¦×£Ó’åòÕ×³"ÇÒ•Æ"öv’Â$&V&W"µ$TD5DTEÒ"“°¢Ð¢6öç7B67'V%&V6÷&BÒ‡&V2’Óâ°¢f÷"†6öç7B²öbö&¦V7Bæ¶W—2‡&V2’’°¢–b…4T5$UEõ$õçFW7B†²’’FVÆWFR&V5¶µÓ°¢VÇ6R–b‡&V5¶µÒbbG—Vöb&V5¶µÒÓÓÒ&ö&¦V7B"’67'V%&V6÷&B‡&V5¶µÒ“°¢Ð¢Ó°¢f÷"†6öç7Bâöbö&¦V7BçfÇVW2†÷WBææöFW2’’°¢67'V%&V6÷&B†âç&÷2“°¢67'V%&V6÷&B†âç7G–ÆR“°¢Ð¢f÷"†6öç7BRöbö&¦V7BçfÇVW2†÷WBæVFvW2’’67'V%&V6÷&B†Rç&÷2“°¢&WGW&â÷WC°§Ð¦gVæ7F–öâ6ö×WFUW7G&VÔFWVæFVæ6–W2†Fö2Â&ö÷Ef'2’°¢6öç7Bf'2ÒæWr6WB…²ââç&ö÷Ef'5Òæf–ÇFW"‚‡b’Óâ&ööÆVâ†Fö2çf&–&ÆW5·eÒ’’“°¢6öç7B6ö×2Òò¢õõU$Uõò¢òæWr6WB‚“°¢ÆWBÆâÒçVÆÃ°¢G'’°¢ÆâÒ'V–ÆEÆâ†Fö2“°¢Ò6F6‚°¢ÆâÒçVÆÃ°¢Ð¢6öç7BVWVRÒ²ââçf'5Ó°¢v†–ÆR‡VWVRæÆVæwF‚’°¢6öç7BbÒVWVRç6†–gB‚“°¢–b‡Æâ’°¢6öç7B&öD–BÒÆâç&öGV6W'2ævWB‡b“°¢–b‡&öD–B’°¢6ö×2æFB‡&öD–B“°¢6öç7B&öBÒFö2æ6ö×WFF–öç5·&öD–EÓ°¢f÷"†6öç7Bòöb‡&öBÓÒçVÆÂòfö–B¢&öBæ÷WGWG2’óòµÒ’–b†Fö2çf&–&ÆW5¶õÒbbf'2æ†2†ò’’°¢f'2æFB†ò“°¢VWVRçW6‚†ò“°¢Ð¢f÷"†6öç7BFWöbÆâæFWVæFVæ6–W4'”6ö×ævWB‡&öD–B’óòµÒ’°¢–b†Fö2çf&–&ÆW5¶FWÒbbf'2æ†2†FW’’°¢f'2æFB†FW“°¢VWVRçW6‚†FW“°¢Ð¢Ð¢6öçF–çVS°¢Ð¢Ð¢f÷"†6öç7B6ö×öbö&¦V7BçfÇVW2†Fö2æ6ö×WFF–öç2’’°¢–b‚6ö×æ÷WGWG2æ–æ6ÇVFW2‡b’’6öçF–çVS°¢6ö×2æFB†6ö×æ–B“°¢f÷"†6öç7Bòöb6ö×æ÷WGWG2’–b†Fö2çf&–&ÆW5¶õÒbbf'2æ†2†ò’’°¢f'2æFB†ò“°¢VWVRçW6‚†ò“°¢Ð¢6öç7Bf—6—C"Ò‡&r’Óâ°¢–b‡G—Vöb&rÓÓÒ'7G&–ær"bbFö2çf&–&ÆW5·&uÒbbf'2æ†2‡&r’’°¢f'2æFB‡&r“°¢VWVRçW6‚‡&r“°¢ÒVÇ6R–b‡&rbbG—Vöb&rÓÓÒ&ö&¦V7B"’f÷"†6öç7B‚öbö&¦V7BçfÇVW2‡&r’’f—6—C"‡‚“°¢VÇ6R–b„'&’æ—4'&’‡&r’’f÷"†6öç7B‚öb&r’f—6—C"‡‚“°¢Ó°¢f÷"†6öç7B&röbö&¦V7BçfÇVW2†6ö×æ–çWG2’’f—6—C"‡&r“°¢Ð¢Ð¢&WGW&â²f'2Â6ö×2Ó°§Ð¦gVæ7F–öâW‡G&7E6VÆV7F–öâ†Fö2Â6VÆV7FVD–G2’°¢6öç7BW‡Æ–6—BÒ6VÆV7FVD–G2æf–ÇFW"‚†–C"’Óâ&ööÆVâ†Fö2ææöFW5¶–C%Ò’“°¢6öç7B–æ6ÇVFVDæöFT–G2Ò6öÆÆV7Dæ6W7F÷'2†Fö2Â6öÆÆV7DFW66VæFçG2†Fö2ÂW‡Æ–6—B’“°¢6öç7BæöFW2Ò·Ó°¢f÷"†6öç7B–C"öb–æ6ÇVFVDæöFT–G2’æöFW5¶–C%ÒÒ7G'V7GW&VD6ÆöæR†Fö2ææöFW5¶–C%Ò“°¢6öç7B&÷VæF'”VFvW2ÒµÓ°¢6öç7BVFvW2Ò·Ó°¢f÷"†6öç7B¶–C"ÂVFvUÒöbö&¦V7BæVçG&–W2†Fö2æVFvW2’’°¢6öç7B7&4–âÒ–æ6ÇVFVDæöFT–G2æ†2†VFvRç6÷W&6RææöFT–B“°¢6öç7BG7D–âÒ–æ6ÇVFVDæöFT–G2æ†2†VFvRçF&vWBææöFT–B“°¢–b‡7&4–âbbG7D–â’VFvW5¶–C%ÒÒ7G'V7GW&VD6ÆöæR†VFvR“°¢VÇ6R–b‡7&4–âÇÂG7D–â’&÷VæF'”VFvW2çW6‚‡°¢–C¢–C"À¢g&öÓ¢VFvRç6÷W&6RææöFT–BÀ¢Fó¢VFvRçF&vWBææöFT–BÀ¢¶–æC¢7&4–âò&÷WFvö–ær"¢&–æ6öÖ–ær"À¢VFvT¶–æC¢VFvRæ¶–æ@¢Ò“°¢Ð¢6öç7B&ö÷Ef'2Òò¢õõU$Uõò¢òæWr6WB‚“°¢f÷"†6öç7Bâöbö&¦V7BçfÇVW2†æöFW2’’°¢f÷"†6öç7Bf%&Vböbö&¦V7BçfÇVW2†âæ&–æF–æw2’’&ö÷Ef'2æFB‡f%&Vbç7Æ—B‚"â"•³Ò“°¢Ð¢6öç7B²f'3¢–æ6ÇVFVEf'2Â6ö×3¢–æ6ÇVFVD6ö×2ÒÒ6ö×WFUW7G&VÔFWVæFVæ6–W2†Fö2Â&ö÷Ef'2“°¢f÷"†6öç7Bâöbö&¦V7BçfÇVW2†æöFW2’’°¢6öç7B6–BÒâç&÷2æ6ö×WFF–öä–C°¢–b‡G—Vöb6–BÓÓÒ'7G&–ær"bbFö2æ6ö×WFF–öç5¶6–EÒ’°¢6öç7BW‡G&Ò6ö×WFUW7G&VÔFWVæFVæ6–W2†Fö2ÂFö2æ6ö×WFF–öç5¶6–EÒæ÷WGWG2“°¢f÷"†6öç7BböbW‡G&çf'2’–æ6ÇVFVEf'2æFB‡b“°¢f÷"†6öç7B2öbW‡G&æ6ö×2’–æ6ÇVFVD6ö×2æFB†2“°¢Ð¢Ð¢6öç7B6ö×WFF–öç2Òö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2†Fö2æ6ö×WFF–öç2’æf–ÇFW"‚…¶–C%Ò’Óâ–æ6ÇVFVD6ö×2æ†2†–C"’’æÖ‚…¶²ÂeÒ’Óâ¶²Â7G'V7GW&VD6ÆöæR‡b•Ò’“°¢6öç7Bf&–&ÆW4÷WBÒö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2†Fö2çf&–&ÆW2’æf–ÇFW"‚…¶µÒ’Óâ–æ6ÇVFVEf'2æ†2†²’’æÖ‚…¶²ÂeÒ’Óâ¶²Â7G'V7GW&VD6ÆöæR‡b•Ò’“°¢6öç7Bææ÷FF–öç2Òö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2†Fö2æææ÷FF–öç2’æf–ÇFW"‚…²ÂÒ’ÓâçF&vWD–Bbb–æ6ÇVFVDæöFT–G2æ†2†çF&vWD–B’ÇÂæ÷&–v–æÅF&vWD–Bbb–æ6ÇVFVDæöFT–G2æ†2†æ÷&–v–æÅF&vWD–B’’æÖ‚…¶²ÂeÒ’Óâ¶²Â7G'V7GW&VD6ÆöæR‡b•Ò’“°¢6öç7B6÷W&6T–G2ÒæWr6WB„ö&¦V7BçfÇVW2†æöFW2’æfÆDÖ‚†â’Óââç6÷W&6T–G2’“°¢6öç7B6÷W&6W2Òö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2†Fö2ç6÷W&6W2’æf–ÇFW"‚…¶µÒ’Óâ6÷W&6T–G2æ†2†²’’æÖ‚…¶²ÂeÒ’Óâ¶²Â7G'V7GW&VD6ÆöæR‡b•Ò’“°¢6öç7B7V'6WBÒ°¢ââç7G'V7GW&VD6ÆöæR†Fö2’À¢F—FÆS¢G¶Fö2çF—FÆWÒ+r6VÆV7F–öæÀ¢æöFW2À¢VFvW2À¢f&–&ÆW3¢f&–&ÆW4÷WBÀ¢6ö×WFF–öç2À¢ææ÷FF–öç2À¢6÷W&6W2À¢76WG3¢·Ð¢Ó°¢&WGW&â²Fö7VÖVçC¢&VF7DFö7VÖVçD7&VFVçF–Ç2‡7V'6WB’Â&÷VæF'”VFvW2Ó°§Ð¦gVæ7F–öâæWt–B‡&Vf—‚’°¢&WGW&âG·&Vf—‡ÒÒG´ÖF‚ç&æFöÒ‚’çFõ7G&–ærƒ3b’ç6Æ–6Rƒ"Â—Ö°§Ð¦gVæ7F–öâ7G&–æv–g”7B†â’°¢7v—F6‚†âæ¶–æB’°¢66R&Æ—B# ¢&WGW&âG—VöbâçfÇVRÓÓÒ'7G&–ær"ò¥4ôâç7G&–æv–g’†âçfÇVR’¢7G&–ær†âçfÇVR“°¢66R'f"# ¢&WGW&ââææÖS°¢66R'Væ'’# ¢&WGW&â‚G¶âæ÷ÒG·7G&–æv–g”7B†âæ&r—Ò–°¢66R&&–æ'’# ¢&WGW&â‚G·7G&–æv–g”7B†âæÆVgB—ÒG¶âæ÷ÒG·7G&–æv–g”7B†âç&–v‡B—Ò–°¢66R&6öæB# ¢&WGW&â‚G·7G&–æv–g”7B†âæ6öæB—ÒòG·7G&–æv–g”7B†âçF†Vâ—Ò¢G·7G&–æv–g”7B†âæVÇ6R—Ò–°¢66R&6ÆÂ# ¢&WGW&âG¶âææÖWÒ‚G¶âæ&w2æÖ‡7G&–æv–g”7B’æ¦ö–â‚"Â"—Ò–°¢66R&'&’# ¢&WGW&â²G¶âæ—FV×2æÖ‡7G&–æv–g”7B’æ¦ö–â‚"Â"—ÕÖ°¢66R&–æFW‚# ¢&WGW&âG·7G&–æv–g”7B†âçF&vWB—Õ²G·7G&–æv–g”7B†âæ–æFW‚—ÕÖ°¢66R&f–VÆB# ¢&WGW&âG·7G&–æv–g”7B†âçF&vWB—ÒâG¶âæf–VÆGÖ°¢Ð§Ð¦gVæ7F–öâ&VÖW‡&W76–öâ†W‡"Âf$Ö’°¢6öç7B7BÒ'6TW‡&W76–öâ†W‡"“°¢gVæ7F–öâvÆ²†â’°¢7v—F6‚†âæ¶–æB’°¢66R'f"# ¢&WGW&â²ââæâÂæÖS¢f$ÖævWB†âææÖR’óòâææÖRÓ°¢66R'Væ'’# ¢&WGW&â²ââæâÂ&s¢vÆ²†âæ&r’Ó°¢66R&&–æ'’# ¢&WGW&â²ââæâÂÆVgC¢vÆ²†âæÆVgB’Â&–v‡C¢vÆ²†âç&–v‡B’Ó°¢66R&6öæB# ¢&WGW&â²ââæâÂ6öæC¢vÆ²†âæ6öæB’ÂF†Vã¢vÆ²†âçF†Vâ’ÂVÇ6S¢vÆ²†âæVÇ6R’Ó°¢66R&6ÆÂ# ¢&WGW&â²ââæâÂ&w3¢âæ&w2æÖ‡vÆ²’Ó°¢66R&'&’# ¢&WGW&â²ââæâÂ—FV×3¢âæ—FV×2æÖ‡vÆ²’Ó°¢66R&–æFW‚# ¢&WGW&â²ââæâÂF&vWC¢vÆ²†âçF&vWB’Â–æFWƒ¢vÆ²†âæ–æFW‚’Ó°¢66R&f–VÆB# ¢&WGW&â²ââæâÂF&vWC¢vÆ²†âçF&vWB’Ó°¢FVfVÇC ¢&WGW&âã°¢Ð¢Ð¢&WGW&â7G&–æv–g”7B‡vÆ²†7B’“°§Ð¦gVæ7F–öâ&VÖFö7VÖVçD–G2†Fö2Â÷G2Ò·Ò’°¢6öç7B7Vff—‚Ò†÷G2ç7Vff—‚óòÖF‚ç&æFöÒ‚’çFõ7G&–ærƒ3b’ç6Æ–6Rƒ"Â‚’’ç&WÆ6R‚õµäÕ¦×£Ó•õÒörÂ%ò"’ç6Æ–6RƒÂb’ÇÂ&6÷’#°¢6öç7BÖf÷"Ò†¶W—2Â&Vf—‚Â6W&F÷"Ò"Ò"’ÓâæWrÖ…²ââæ¶W—5ÒæÖ‚†²Â–æFW‚’Óâ¶²ÂG·&Vf—‡ÒG·6W&F÷'ÒG·7Vff—‡ÒG·6W&F÷'ÒG¶–æFW‡ÒG·6W&F÷'ÒG¶·Öç6Æ–6RƒÂ#‚•Ò’“°¢6öç7BæöFTÖÒÖf÷"„ö&¦V7Bæ¶W—2†Fö2ææöFW2’Â&â"“°¢6öç7BVFvTÖÒÖf÷"„ö&¦V7Bæ¶W—2†Fö2æVFvW2’Â&R"“°¢6öç7B6ö×ÖÒÖf÷"„ö&¦V7Bæ¶W—2†Fö2æ6ö×WFF–öç2’Â&2"“°¢6öç7BæäÖÒÖf÷"„ö&¦V7Bæ¶W—2†Fö2æææ÷FF–öç2’Â&"“°¢6öç7B7&4ÖÒÖf÷"„ö&¦V7Bæ¶W—2†Fö2ç6÷W&6W2’Â'2"“°¢6öç7Bf$ÖÒÖf÷"„ö&¦V7Bæ¶W—2†Fö2çf&–&ÆW2’Â'b"Â%ò"“°¢6öç7B76WDÖÒÖf÷"„ö&¦V7Bæ¶W—2†Fö2æ76WG2’Â&2"“°¢6öç7BvWC"Ò†ÒÂ²’ÓâÒævWB†²’óò³°¢6öç7Bæ÷rÒ‚ò¢õõU$Uõò¢òæWrFFR‚’’çFô•4õ7G&–ær‚“°¢6öç7BæöFW2Òö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2†Fö2ææöFW2’æÖ‚…¶²ÂåÒ’Óâ°¢6öç7B–C"ÒvWC"†æöFTÖÂ²“°¢&WGW&â¶–C"Â°¢ââç7G'V7GW&VD6ÆöæR†â’À¢–C¢–C"À¢&VçD–C¢âç&VçD–BòvWC"†æöFTÖÂâç&VçD–B’¢çVÆÂÀ¢6÷W&6T–G3¢âç6÷W&6T–G2æÖ‚‡2’ÓâvWC"‡7&4ÖÂ2’’À¢&–æF–æw3¢ö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2†âæ&–æF–æw2’æÖ‚…·ÂeÒ’Óâ°¢6öç7B'G2Òbç7Æ—B‚"â"“°¢'G5³ÒÒvWC"‡f$ÖÂ'G5³Ò“°¢&WGW&â·Â'G2æ¦ö–â‚"â"•Ó°¢Ò’’À¢&÷3¢‚‚’Óâ°¢6öç7B&÷2Ò7G'V7GW&VD6ÆöæR†âç&÷2“°¢–b‡G—Vöb&÷2æö&¦V7D–BÓÓÒ'7G&–ær"bbæöFTÖæ†2‡&÷2æö&¦V7D–B’’&÷2æö&¦V7D–BÒvWC"†æöFTÖÂ&÷2æö&¦V7D–B“°¢–b„'&’æ—4'&’‡&÷2æ&Æö6·2’’°¢&÷2æ&Æö6·2Ò&÷2æ&Æö6·2æÖ‚†"’Óâ"bbG—Vöb"ÓÓÒ&ö&¦V7B"bb'&’æ—4'&’†"’bbG—Vöb"æö&¦V7D–BÓÓÒ'7G&–ær"bbæöFTÖæ†2†"æö&¦V7D–B’ò²ââæ"Âö&¦V7D–C¢vWC"†æöFTÖÂ"æö&¦V7D–B’Ò¢"“°¢Ð¢&WGW&â&÷3°¢Ò’‚¢ÕÓ°¢Ò’“°¢6öç7BVFvW2Òö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2†Fö2æVFvW2’æÖ‚…¶²ÂUÒ’Óâ°¢6öç7B–C"ÒvWC"†VFvTÖÂ²“°¢&WGW&â¶–C"Â²ââç7G'V7GW&VD6ÆöæR†R’Â–C¢–C"Â6÷W&6S¢²ââæRç6÷W&6RÂæöFT–C¢vWC"†æöFTÖÂRç6÷W&6RææöFT–B’ÒÂF&vWC¢²ââæRçF&vWBÂæöFT–C¢vWC"†æöFTÖÂRçF&vWBææöFT–B’ÒÕÓ°¢Ò’“°¢6öç7B6ö×WFF–öç2Òö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2†Fö2æ6ö×WFF–öç2’æÖ‚…¶²Â5Ò’Óâ°¢6öç7B–C"ÒvWC"†6ö×ÖÂ²“°¢6öç7B–çWG2Ò7G'V7GW&VD6ÆöæR†2æ–çWG2“°¢–b†2æ÷ÓÓÒ&ÖF‚æW‡&W76–öâ"’°¢–b‡G—Vöb–çWG2æW‡&W76–öâÓÓÒ'7G&–ær"’–çWG2æW‡&W76–öâÒ&VÖW‡&W76–öâ†–çWG2æW‡&W76–öâÂf$Ö“°¢–b†–çWG2æW‡&W76–öç2bbG—Vöb–çWG2æW‡&W76–öç2ÓÓÒ&ö&¦V7B"bb'&’æ—4'&’†–çWG2æW‡&W76–öç2’’°¢–çWG2æW‡&W76–öç2Òö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2†–çWG2æW‡&W76–öç2’æÖ‚…¶÷WBÂW‡%Ò’Óâ¶vWC"‡f$ÖÂ÷WB’ÂG—VöbW‡"ÓÓÒ'7G&–ær"ò&VÖW‡&W76–öâ†W‡"Âf$Ö’¢W‡%Ò’“°¢Ð¢–b„'&’æ—4'&’†–çWG2æFWVæFVæ6–W2’’–çWG2æFWVæFVæ6–W2Ò–çWG2æFWVæFVæ6–W2æÖ‚†B’ÓâG—VöbBÓÓÒ'7G&–ær"òvWC"‡f$ÖÂB’¢B“°¢ÒVÇ6R°¢f÷"†6öç7B¶W’öbö&¦V7Bæ¶W—2†–çWG2’’°¢–b‡G—Vöb–çWG5¶¶W•ÒÓÓÒ'7G&–ær"bb†¶W’–â²s¢ÂF×–æs¢Ò’’°¢G'’°¢–çWG5¶¶W•ÒÒ&VÖW‡&W76–öâ†–çWG5¶¶W•ÒÂf$Ö“°¢Ò6F6‚°¢Ð¢Ð¢Ð¢Ð¢&WGW&â¶–C"Â²ââç7G'V7GW&VD6ÆöæR†2’Â–C¢–C"Â÷WGWG3¢2æ÷WGWG2æÖ‚†ò’ÓâvWC"‡f$ÖÂò’’Â–çWG2ÕÓ°¢Ò’“°¢6öç7Bf&–&ÆW2Òö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2†Fö2çf&–&ÆW2’æÖ‚…¶²ÂeÒ’Óâ¶vWC"‡f$ÖÂ²’Â7G'V7GW&VD6ÆöæR‡b•Ò’“°¢6öç7Bææ÷FF–öç2Òö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2†Fö2æææ÷FF–öç2’æÖ‚…¶²ÂÒ’Óâ°¢6öç7B–C"ÒvWC"†æäÖÂ²“°¢&WGW&â¶–C"Â°¢ââç7G'V7GW&VD6ÆöæR†’À¢–C¢–C"À¢F&vWD–C¢çF&vWD–BòvWC"†æöFTÖÂçF&vWD–B’¢çVÆÂÀ¢ââææ÷&–v–æÅF&vWD–Bò²÷&–v–æÅF&vWD–C¢vWC"†æöFTÖÂæ÷&–v–æÅF&vWD–B’Ò¢·Ð¢ÕÓ°¢Ò’“°¢6öç7B6÷W&6W2Òö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2†Fö2ç6÷W&6W2’æÖ‚…¶²Â5Ò’Óâ¶vWC"‡7&4ÖÂ²’Â²ââç7G'V7GW&VD6ÆöæR‡2’Â–C¢vWC"‡7&4ÖÂ²’ÕÒ’“°¢6öç7B76WG2Òö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2†Fö2æ76WG2’æÖ‚…¶²ÂÒ’Óâ¶vWC"†76WDÖÂ²’Â²ââç7G'V7GW&VD6ÆöæR†’Â–C¢vWC"†76WDÖÂ²’ÕÒ’“°¢&WGW&â°¢ââç7G'V7GW&VD6ÆöæR†Fö2’À¢–C¢÷G2ææWtFö7VÖVçD–BóòæWt–B‚&Fö2"’À¢F—FÆS¢Fö2çF—FÆRÀ¢&Wf—6–öã¢À¢æöFW2À¢VFvW2À¢f&–&ÆW2À¢6ö×WFF–öç2À¢ææ÷FF–öç2À¢6÷W&6W2À¢76WG2À¢ÖWFFF¢²ââæFö2æÖWFFFÂ7&VFVDC¢æ÷rÂWFFVDC¢æ÷rÐ¢Ó°§Ð¢ò¢Æ–6Vç6RDôÕW&–g’2ãRã"Â†2’7W&SS2æB÷F†W"6öçG&–'WF÷'2Â&VÆV6VBVæFW"F†R6†RÆ–6Vç6R"ãæBÖ÷¦–ÆÆV&Æ–2Æ–6Vç6R"ãÂv—F‡V"æ6öÒö7W&SS2ôDôÕW&–g’ö&Æö"ó2ãRã"ôÄ”4Tå4R¢ð¦gVæ7F–öâö'&”Æ–¶UFô'&’‡"Â’°¢†çVÆÂÓÒÇÂâ"æÆVæwF‚’bb†Ò"æÆVæwF‚“°¢f÷"‡f"RÒÂâÒ'&’†“²RÂ²R²²’å¶UÒÒ%¶UÓ°¢&WGW&âã°§Ð¦gVæ7F–öâö—FW&&ÆUFô'&”Æ–Ö—B‡"ÂÂ’°¢f"BÒçVÆÂÓÒ"òçVÆÂ¢'VæFVf–æVB"ÒG—Vöb7–Ö&öÂbb%µ7–Ö&öÂæ—FW&F÷%ÒÇÂ%²$—FW&F÷"%Ó°¢–b„'&’æ—4'&’‡"’bb†çVÆÂÓÒBÇÂBÓÓÒ‚'VæFVf–æVB"ÒG—Vöb7–Ö&öÂbbµÕµ7–Ö&öÂæ—FW&F÷%Ò’ÇÂBÓÓÒµÕ²$—FW&F÷"%Ò’’&WGW&â#°¢–b†çVÆÂÒB’°¢f"RÂâÂ’ÂÂòÒµÒÂRÒG'VRÂbÒfÇ6S°¢G'’°¢–b†’Ò‡BÒBæ6ÆÂ‡"’’ææW‡BÂÓÓÒÂ’°¢VÇ6Rf÷"ƒ²‡RÒ†RÒ’æ6ÆÂ‡B’’æFöæR’bb†òçW6‚†RçfÇVR’ÂòæÆVæwF‚ÓÒÂ“²RÒG'VR’°¢Ò6F6‚‡#"’°¢bÒG'VRÂâÒ##°¢Òf–æÆÇ’°¢G'’°¢–b‚RbbçVÆÂÒ†ÒBç&WGW&â’bb†Òæ6ÆÂ‡B’Âö&¦V7B†’ÓÒ’’&WGW&ã°¢Òf–æÆÇ’°¢–b†b’F‡&÷rã°¢Ð¢Ð¢&WGW&âó°¢Ð§Ð¦gVæ7F–öâöæöä—FW&&ÆU&W7B‚’°¢F‡&÷ræWrG—TW'&÷"‚$–çfÆ–BGFV×BFòFW7G'V7GW&RæöâÖ—FW&&ÆR–ç7Fæ6RåÆä–â÷&FW"Fò&R—FW&&ÆRÂæöâÖ'&’ö&¦V7G2×W7B†fRµ7–Ö&öÂæ—FW&F÷%Ò‚’ÖWF†öBâ"“°§Ð¢ò¢&VvVæW&F÷"×'VçF–ÖRÒÒ6÷—&–v‡B†2’#B×&W6VçBÂf6V&öö²Â–æ2âÒÒÆ–6Vç6R„Ô•B“¢‡GG3¢òöv—F‡V"æ6öÒö&&VÂö&&VÂö&Æö"öÖ–â÷6¶vW2ö&&VÂÖ†VÇW'2ôÄ”4Tå4R¢ð¦gVæ7F–öâ÷6Æ–6VEFô'&’‡"ÂR’°¢&WGW&âö—FW&&ÆUFô'&”Æ–Ö—B‡"ÂR’ÇÂ÷Vç7W÷'FVD—FW&&ÆUFô'&’‡"ÂR’ÇÂöæöä—FW&&ÆU&W7B‚“°§Ð¦gVæ7F–öâ÷Vç7W÷'FVD—FW&&ÆUFô'&’‡"Â’°¢–b‡"’°¢–b‚'7G&–ær"ÓÒG—Vöb"’&WGW&âö'&”Æ–¶UFô'&’‡"Â“°¢f"BÒ·ÒçFõ7G&–æræ6ÆÂ‡"’ç6Æ–6Rƒ‚ÂÓ“°¢&WGW&â$ö&¦V7B"ÓÓÒBbb"æ6öç7G'V7F÷"bb‡BÒ"æ6öç7G'V7F÷"ææÖR’Â$Ö"ÓÓÒBÇÂ%6WB"ÓÓÒBò'&’æg&öÒ‡"’¢$&wVÖVçG2"ÓÓÒBÇÂõâƒó¥V—Ä’–çBƒó£‡ÃgÃ3"’ƒó¤6Æ×VB“ô'&’BòçFW7B‡B’òö'&”Æ–¶UFô'&’‡"Â’¢fö–B°¢Ð§Ð¦6öç7BVçG&–W2Òö&¦V7BæVçG&–W3°¦6öç7Bö&¦V7D¶W—2Òö&¦V7Bæ¶W—3°¦6öç7B6WE&÷F÷G—TöbÒö&¦V7Bç6WE&÷F÷G—Töc°¦6öç7BvWE&÷F÷G—TöbCÒö&¦V7BævWE&÷F÷G—Töc°¦6öç7BvWD÷vå&÷W'G”FW67&—F÷"Òö&¦V7BævWD÷vå&÷W'G”FW67&—F÷#°¦6öç7Bg&VW¦RCÒö&¦V7Bæg&VW¦S°¦6öç7B6VÂÒö&¦V7Bç6VÃ°¦6öç7B7&VFRÒö&¦V7Bæ7&VFS°¦6öç7BÇ’CÒ&VfÆV7BæÇ“°¦6öç7B6öç7G'V7BÒ&VfÆV7Bæ6öç7G'V7C°¦6öç7BäôDUõE•RÒ°¢VÆVÖVçC¢À¢FW‡C¢2À¢&ö6W76–æt–ç7G'V7F–öã¢rÀ¢6öÖÖVçC¢‚À¢Fö7VÖVçC¢’À¢Fö7VÖVçDg&vÖVçC¢§Ó°¦6öç7B'&”f÷$V6‚ÒVæÇ’„'&’ç&÷F÷G—Ræf÷$V6‚“°¦6öç7B'&”Æ7D–æFW„öbÒVæÇ’„'&’ç&÷F÷G—RæÆ7D–æFW„öb“°¦6öç7B'&•÷ÒVæÇ’„'&’ç&÷F÷G—Rç÷“°¦6öç7B'&•W6‚ÒVæÇ’„'&’ç&÷F÷G—RçW6‚“°¦6öç7B'&•6Æ–6RÒVæÇ’„'&’ç&÷F÷G—Rç6Æ–6R“°¦6öç7B'&•7Æ–6RÒVæÇ’„'&’ç&÷F÷G—Rç7Æ–6R“°¦6öç7B'&”—4'&’Ò'&’æ—4'&“°¦6öç7B6WD7&VFRÒVæ6öç7G'V7B…6WB“°¦6öç7B6WDFBÒVæÇ’…6WBç&÷F÷G—RæFB“°¦6öç7B6WD†2ÒVæÇ’…6WBç&÷F÷G—Ræ†2“°¦6öç7B6WDFVÆWFRÒVæÇ’…6WBç&÷F÷G—RæFVÆWFR“°¦6öç7BÖ7&VFRÒVæ6öç7G'V7B„Ö“°¦6öç7BÖvWBÒVæÇ’„Öç&÷F÷G—RævWB“°¦6öç7BÖ6WBÒVæÇ’„Öç&÷F÷G—Rç6WB“°¦6öç7B7G&–æuFôÆ÷vW$66RÒVæÇ’…7G&–ærç&÷F÷G—RçFôÆ÷vW$66R“°¦6öç7B7G&–æuFõ7G&–ærÒVæÇ’…7G&–ærç&÷F÷G—RçFõ7G&–ær“°¦6öç7B7G&–ætÖF6‚ÒVæÇ’…7G&–ærç&÷F÷G—RæÖF6‚“°¦6öç7B7G&–æu&WÆ6RÒVæÇ’…7G&–ærç&÷F÷G—Rç&WÆ6R“°¦6öç7B7G&–æt–æFW„öbÒVæÇ’…7G&–ærç&÷F÷G—Ræ–æFW„öb“°¦6öç7B7G&–æuG&–ÒÒVæÇ’…7G&–ærç&÷F÷G—RçG&–Ò“°¦6öç7BçVÖ&W%Fõ7G&–ærÒVæÇ’„çVÖ&W"ç&÷F÷G—RçFõ7G&–ær“°¦6öç7B&ööÆVåFõ7G&–ærÒVæÇ’„&ööÆVâç&÷F÷G—RçFõ7G&–ær“°¦6öç7B&–v–çEFõ7G&–ærÒG—Vöb&–t–çBÓÓÒ'VæFVf–æVB"òçVÆÂ¢VæÇ’„&–t–çBç&÷F÷G—RçFõ7G&–ær“°¦6öç7B7–Ö&öÅFõ7G&–ærÒG—Vöb7–Ö&öÂÓÓÒ'VæFVf–æVB"òçVÆÂ¢VæÇ’…7–Ö&öÂç&÷F÷G—RçFõ7G&–ær“°¦6öç7Bö&¦V7D†4÷vå&÷W'G’ÒVæÇ’„ö&¦V7Bç&÷F÷G—Ræ†4÷vå&÷W'G’“°¦6öç7Bö&¦V7EFõ7G&–ærÒVæÇ’„ö&¦V7Bç&÷F÷G—RçFõ7G&–ær“°¦6öç7B&VtW‡FW7E&rÒ&VtW‡ç&÷F÷G—RçFW7C°¦6öç7B&VtW‡FW7BÒgVæ7F–öâ&VtW‡FW7C"‡&VtW‡ÂfÇVR’°¢–b‡&VtW‡–ç7Fæ6Vöb&VtW‡’&VtW‡æÆ7D–æFW‚Ò°¢&WGW&âÇ’C‡&VtW‡FW7E&rÂ&VtW‡Â·fÇVUÒ“°§Ó°¦6öç7BG—TW'&÷$7&VFRÒVæ6öç7G'V7B…G—TW'&÷"“°¦gVæ7F–öâVæÇ’†gVæ2’°¢&WGW&âgVæ7F–öâ‡F†—4&r’°¢f÷"‡f"öÆVâÒ&wVÖVçG2æÆVæwF‚Â&w2ÒæWr'&’…öÆVââòöÆVâÒ¢’Âö¶W’Ò²ö¶W’ÂöÆVã²ö¶W’²²’&w5µö¶W’ÒÒÒ&wVÖVçG5µö¶W•Ó°¢&WGW&âÇ’C†gVæ2ÂF†—4&rÂ&w2“°¢Ó°§Ð¦gVæ7F–öâVæ6öç7G'V7B„gVæ2’°¢&WGW&âgVæ7F–öâ‚’°¢f÷"‡f"öÆVã"Ò&wVÖVçG2æÆVæwF‚Â&w2ÒæWr'&’…öÆVã"’Âö¶W“"Ò²ö¶W“"ÂöÆVã#²ö¶W“"²²’&w5µö¶W“%ÒÒ&wVÖVçG5µö¶W“%Ó°¢&WGW&â6öç7G'V7B„gVæ2Â&w2“°¢Ó°§Ð¦gVæ7F–öâFEFõ6WB‡6WC"Â'&’’°¢ÆWBG&ç6f÷&Ô66TgVæ2Ò&wVÖVçG2æÆVæwF‚â"bb&wVÖVçG5³%ÒÓÒfö–Bò&wVÖVçG5³%Ò¢7G&–æuFôÆ÷vW$66S°¢6WE&÷F÷G—Töb‡6WC"ÂçVÆÂ“°¢–b‚'&”—4'&’†'&’’’&WGW&â6WC#°¢ÆWBÂÒ'&’æÆVæwFƒ°¢v†–ÆR†ÂÒÒ’°¢6öç7BVÆVÖVçBÒ'&•¶ÅÓ°¢6WC%·G—VöbVÆVÖVçBÓÓÒ'7G&–ær"òG&ç6f÷&Ô66TgVæ2†VÆVÖVçB’¢VÆVÖVçEÒÒG'VS°¢Ð¢&WGW&â6WC#°§Ð¦gVæ7F–öâ6ÆVä'&’†'&’’°¢6öç7B6÷’ÒµÓ°¢f÷"†ÆWB–æFW‚Ò²–æFW‚Â'&’æÆVæwFƒ²–æFW‚²²’6÷•¶–æFW…ÒÒö&¦V7D†4÷vå&÷W'G’†'&’Â–æFW‚’ò'&•¶–æFW…Ò¢çVÆÃ°¢&WGW&â6÷“°§Ð¦gVæ7F–öâ6ÆöæRC†ö&¦V7B’°¢6öç7BæWtö&¦V7BÒ7&VFR†çVÆÂ“°¢f÷"†6öç7B÷&VböbVçG&–W2†ö&¦V7B’’°¢f"÷&Vc"Ò÷6Æ–6VEFô'&’…÷&VbÂ"“°¢6öç7B&÷W'G’Ò÷&Vc%³Ó°¢6öç7BfÇVRÒ÷&Vc%³Ó°¢–b†'&”—4'&’‡fÇVR’’æWtö&¦V7E·&÷W'G•ÒÒ6ÆVä'&’‡fÇVR“°¢VÇ6R–b‡fÇVRbbG—VöbfÇVRÓÓÒ&ö&¦V7B"bbfÇVRæ6öç7G'V7F÷"ÓÓÒö&¦V7B’æWtö&¦V7E·&÷W'G•ÒÒ6ÆöæRC‡fÇVR“°¢VÇ6RæWtö&¦V7E·&÷W'G•ÒÒfÇVS°¢Ð¢&WGW&âæWtö&¦V7C°§Ð¦gVæ7F–öâ6ÆöæU6WB‡6WC"’°¢6öç7BæWu6WBÒ7&VFR†çVÆÂ“°¢6öç7B¶W—2Òö&¦V7D¶W—2‡6WC"“°¢ÆWBÂÒ¶W—2æÆVæwFƒ°¢v†–ÆR†ÂÒÒ’æWu6WE¶¶W—5¶ÅÕÒÒ6WC%¶¶W—5¶ÅÕÓ°¢&WGW&âæWu6WC°§Ð¦gVæ7F–öâ7G&–æv–g•fÇVR‡fÇVR’°¢7v—F6‚‡G—VöbfÇVR’°¢66R'7G&–ær# ¢&WGW&âfÇVS°¢66R&çVÖ&W"# ¢&WGW&âçVÖ&W%Fõ7G&–ær‡fÇVR“°¢66R&&ööÆVâ# ¢&WGW&â&ööÆVåFõ7G&–ær‡fÇVR“°¢66R&&–v–çB# ¢&WGW&â&–v–çEFõ7G&–ærò&–v–çEFõ7G&–ær‡fÇVR’¢##°¢66R'7–Ö&öÂ# ¢&WGW&â7–Ö&öÅFõ7G&–ærò7–Ö&öÅFõ7G&–ær‡fÇVR’¢%7–Ö&öÂ‚’#°¢66R'VæFVf–æVB# ¢&WGW&âö&¦V7EFõ7G&–ær‡fÇVR“°¢66R&gVæ7F–öâ# ¢66R&ö&¦V7B#¢°¢–b‡fÇVRÓÓÒçVÆÂ’&WGW&âö&¦V7EFõ7G&–ær‡fÇVR“°¢6öç7BfÇVT5&V6÷&BÒfÇVS°¢6öç7BfÇVUFõ7G&–ærÒÆöö·WvWGFW"‡fÇVT5&V6÷&BÂ'Fõ7G&–ær"“°¢–b‡G—VöbfÇVUFõ7G&–ærÓÓÒ&gVæ7F–öâ"’°¢6öç7B7G&–æv–f–VBÒfÇVUFõ7G&–ær‡fÇVT5&V6÷&B“°¢&WGW&âG—Vöb7G&–æv–f–VBÓÓÒ'7G&–ær"ò7G&–æv–f–VB¢ö&¦V7EFõ7G&–ær‡7G&–æv–f–VB“°¢Ð¢&WGW&âö&¦V7EFõ7G&–ær‡fÇVR“°¢Ð¢FVfVÇC ¢&WGW&âö&¦V7EFõ7G&–ær‡fÇVR“°¢Ð§Ð¦gVæ7F–öâÆöö·WvWGFW"†ö&¦V7BÂ&÷’°¢v†–ÆR†ö&¦V7BÓÒçVÆÂ’°¢6öç7BFW62ÒvWD÷vå&÷W'G”FW67&—F÷"†ö&¦V7BÂ&÷“°¢–b†FW62’°¢–b†FW62ævWB’&WGW&âVæÇ’†FW62ævWB“°¢–b‡G—VöbFW62çfÇVRÓÓÒ&gVæ7F–öâ"’&WGW&âVæÇ’†FW62çfÇVR“°¢Ð¢ö&¦V7BÒvWE&÷F÷G—TöbC†ö&¦V7B“°¢Ð¢gVæ7F–öâfÆÆ&6µfÇVR‚’°¢&WGW&âçVÆÃ°¢Ð¢&WGW&âfÆÆ&6µfÇVS°§Ð¦gVæ7F–öâÆöö·W66W76÷"†ö&¦V7BÂ&÷’°¢v†–ÆR†ö&¦V7BÓÒçVÆÂ’°¢6öç7BFW62ÒvWD÷vå&÷W'G”FW67&—F÷"†ö&¦V7BÂ&÷“°¢–b†FW62’&WGW&âFW62ævWBòVæÇ’†FW62ævWB’¢çVÆÃ°¢ö&¦V7BÒvWE&÷F÷G—TöbC†ö&¦V7B“°¢Ð¢&WGW&âçVÆÃ°§Ð¦gVæ7F–öâ—5&VvW‚‡fÇVR’°¢–b‚fÇVR’&WGW&âfÇ6S°¢G'’°¢&VtW‡FW7B‡fÇVRÂ""“°¢&WGW&âG'VS°¢Ò6F6‚…÷VçW6VB’°¢&WGW&âfÇ6S°¢Ð§Ð¦6öç7B‡FÖÂCÒg&VW¦RC…°¢&"À¢&&'""À¢&7&öç–Ò"À¢&FG&W72"À¢&&V"À¢&'F–6ÆR"À¢&6–FR"À¢&VF–ò"À¢&""À¢&&F’"À¢&&Fò"À¢&&–r"À¢&&Æ–æ²"À¢&&Æö6·V÷FR"À¢&&öG’"À¢&'""À¢&'WGFöâ"À¢&6çf2"À¢&6F–öâ"À¢&6VçFW""À¢&6—FR"À¢&6öFR"À¢&6öÂ"À¢&6öÆw&÷W"À¢&6öçFVçB"À¢&FF"À¢&FFÆ—7B"À¢&FB"À¢&FV6÷&F÷""À¢&FVÂ"À¢&FWF–Ç2"À¢&Ffâ"À¢&F–Æör"À¢&F—""À¢&F—b"À¢&FÂ"À¢&GB"À¢&VÆVÖVçB"À¢&VÒ"À¢&f–VÆG6WB"À¢&f–v6F–öâ"À¢&f–wW&R"À¢&föçB"À¢&fö÷FW""À¢&f÷&Ò"À¢&ƒ"À¢&ƒ""À¢&ƒ2"À¢&ƒB"À¢&ƒR"À¢&ƒb"À¢&†VB"À¢&†VFW""À¢&†w&÷W"À¢&‡""À¢&‡FÖÂ"À¢&’"À¢&–Ör"À¢&–çWB"À¢&–ç2"À¢&¶&B"À¢&Æ&VÂ"À¢&ÆVvVæB"À¢&Æ’"À¢&Ö–â"À¢&Ö"À¢&Ö&²"À¢&Ö'VVR"À¢&ÖVçR"À¢&ÖVçV—FVÒ"À¢&ÖWFW""À¢&æb"À¢&æö'""À¢&öÂ"À¢&÷Fw&÷W"À¢&÷F–öâ"À¢&÷WGWB"À¢'"À¢'–7GW&R"À¢'&R"À¢'&öw&W72"À¢'"À¢''"À¢''B"À¢''V'’"À¢'2"À¢'6×"À¢'6V&6‚"À¢'6V7F–öâ"À¢'6VÆV7B"À¢'6†F÷r"À¢'6Æ÷B"À¢'6ÖÆÂ"À¢'6÷W&6R"À¢'76W""À¢'7â"À¢'7G&–¶R"À¢'7G&öær"À¢'7G–ÆR"À¢'7V""À¢'7VÖÖ'’"À¢'7W"À¢'F&ÆR"À¢'F&öG’"À¢'FB"À¢'FV×ÆFR"À¢'FW‡F&V"À¢'Ffö÷B"À¢'F‚"À¢'F†VB"À¢'F–ÖR"À¢'G""À¢'G&6²"À¢'GB"À¢'R"À¢'VÂ"À¢'f""À¢'f–FVò"À¢'v'" ¥Ò“°¦6öç7B7frCÒg&VW¦RC…°¢'7fr"À¢&"À¢&ÇFvÇ—‚"À¢&ÇFvÇ—†FVb"À¢&ÇFvÇ—†—FVÒ"À¢&æ–ÖFV6öÆ÷""À¢&æ–ÖFVÖ÷F–öâ"À¢&æ–ÖFWG&ç6f÷&Ò"À¢&6—&6ÆR"À¢&6Æ—F‚"À¢&FVg2"À¢&FW62"À¢&VÆÆ—6R"À¢&f–ÇFW""À¢&föçB"À¢&r"À¢&vÇ—‚"À¢&vÇ—‡&Vb"À¢&†¶W&â"À¢&–ÖvR"À¢&Æ–æR"À¢&Æ–æV&w&F–VçB"À¢&Ö&¶W""À¢&Ö6²"À¢&ÖWFFF"À¢&×F‚"À¢'F‚"À¢'GFW&â"À¢'öÇ–vöâ"À¢'öÇ–Æ–æR"À¢'&F–Æw&F–VçB"À¢'&V7B"À¢'7F÷"À¢'7G–ÆR"À¢'7v—F6‚"À¢'7–Ö&öÂ"À¢'FW‡B"À¢'FW‡GF‚"À¢'F—FÆR"À¢'G&Vb"À¢'G7â"À¢'f–Wr"À¢'f¶W&â ¥Ò“°¦6öç7B7ftf–ÇFW'2Òg&VW¦RC…°¢&fT&ÆVæB"À¢&fT6öÆ÷$ÖG&—‚"À¢&fT6ö×öæVçEG&ç6fW""À¢&fT6ö×÷6—FR"À¢&fT6öçföÇfTÖG&—‚"À¢&fTF–fgW6TÆ–v‡F–ær"À¢&fTF—7Æ6VÖVçDÖ"À¢&fTF—7FçDÆ–v‡B"À¢&fTG&÷6†F÷r"À¢&fTfÆööB"À¢&fTgVæ4"À¢&fTgVæ4""À¢&fTgVæ4r"À¢&fTgVæ5""À¢&fTvW76–ä&ÇW""À¢&fT–ÖvR"À¢&fTÖW&vR"À¢&fTÖW&vTæöFR"À¢&fTÖ÷'†öÆöw’"À¢&fTöfg6WB"À¢&fUö–çDÆ–v‡B"À¢&fU7V7VÆ$Æ–v‡F–ær"À¢&fU7÷DÆ–v‡B"À¢&fUF–ÆR"À¢&fUGW&'VÆVæ6R ¥Ò“°¦6öç7B7ftF—6ÆÆ÷vVBÒg&VW¦RC…°¢&æ–ÖFR"À¢&6öÆ÷"×&öf–ÆR"À¢&7W'6÷""À¢&F—66&B"À¢&föçBÖf6R"À¢&föçBÖf6RÖf÷&ÖB"À¢&föçBÖf6RÖæÖR"À¢&föçBÖf6R×7&2"À¢&föçBÖf6R×W&’"À¢&f÷&V–væö&¦V7B"À¢&†F6‚"À¢&†F6‡F‚"À¢&ÖW6‚"À¢&ÖW6†w&F–VçB"À¢&ÖW6‡F6‚"À¢&ÖW6‡&÷r"À¢&Ö—76–ærÖvÇ—‚"À¢'67&—B"À¢'6WB"À¢'6öÆ–F6öÆ÷""À¢'Væ¶æ÷vâ"À¢'W6R ¥Ò“°¦6öç7BÖF„ÖÂCÒg&VW¦RC…°¢&ÖF‚"À¢&ÖVæ6Æ÷6R"À¢&ÖW'&÷""À¢&ÖfVæ6VB"À¢&Ög&2"À¢&ÖvÇ—‚"À¢&Ö’"À¢&ÖÆ&VÆVGG""À¢&Ö×VÇF—67&—G2"À¢&Öâ"À¢&Öò"À¢&Ö÷fW""À¢&×FFVB"À¢&×†çFöÒ"À¢&×&ö÷B"À¢&×&÷r"À¢&×2"À¢&×76R"À¢&×7'B"À¢&×7G–ÆR"À¢&×7V""À¢&×7W"À¢&×7V'7W"À¢&×F&ÆR"À¢&×FB"À¢&×FW‡B"À¢&×G""À¢&×VæFW""À¢&×VæFW&÷fW""À¢&×&W67&—G2 ¥Ò“°¦6öç7BÖF„ÖÄF—6ÆÆ÷vVBÒg&VW¦RC…°¢&Ö7F–öâ"À¢&ÖÆ–væw&÷W"À¢&ÖÆ–væÖ&²"À¢&ÖÆöævF—b"À¢&×66'&–W2"À¢&×66''’"À¢&×6w&÷W"À¢&×7F6²"À¢&×6Æ–æR"À¢&×7&÷r"À¢'6VÖçF–72"À¢&ææ÷FF–öâ"À¢&ææ÷FF–öâ×†ÖÂ"À¢&æöæR ¥Ò“°¦6öç7BFW‡BÒg&VW¦RC…²"7FW‡B%Ò“°¦6öç7B‡FÖÂÒg&VW¦RC…°¢&66WB"À¢&7F–öâ"À¢&Æ–vâ"À¢&ÇB"À¢&WFö6—FÆ—¦R"À¢&WFö6ö×ÆWFR"À¢&WF÷–7GW&V–ç–7GW&R"À¢&WF÷Æ’"À¢&&6¶w&÷VæB"À¢&&v6öÆ÷""À¢&&÷&FW""À¢&6GW&R"À¢&6VÆÇFF–ær"À¢&6VÆÇ76–ær"À¢&6†V6¶VB"À¢&6—FR"À¢&6Æ72"À¢&6ÆV""À¢&6öÆ÷""À¢&6öÇ2"À¢&6öÇ7â"À¢&6öÖÖæB"À¢&6öÖÖæFf÷""À¢&6öçG&öÇ2"À¢&6öçG&öÇ6Æ—7B"À¢&6ö÷&G2"À¢&7&÷76÷&–v–â"À¢&FFWF–ÖR"À¢&FV6öF–ær"À¢&FVfVÇB"À¢&F—""À¢&F—6&ÆVB"À¢&F—6&ÆW–7GW&V–ç–7GW&R"À¢&F—6&ÆW&VÖ÷FWÆ–&6²"À¢&F÷væÆöB"À¢&G&vv&ÆR"À¢&Væ7G—R"À¢&VçFW&¶W–†–çB"À¢&W‡÷'G'G2"À¢&f6R"À¢&f÷""À¢&†VFW'2"À¢&†V–v‡B"À¢&†–FFVâ"À¢&†–v‚"À¢&‡&Vb"À¢&‡&VfÆær"À¢&–B"À¢&–æW'B"À¢&–çWFÖöFR"À¢&–çFVw&—G’"À¢&—6Ö"À¢&¶–æB"À¢&Æ&VÂ"À¢&Æær"À¢&Æ—7B"À¢&ÆöF–ær"À¢&Æö÷"À¢&Æ÷r"À¢&Ö‚"À¢&Ö†ÆVæwF‚"À¢&ÖVF–"À¢&ÖWF†öB"À¢&Ö–â"À¢&Ö–æÆVæwF‚"À¢&×VÇF—ÆR"À¢&×WFVB"À¢&æÖR"À¢&æöæ6R"À¢&æ÷6†FR"À¢&æ÷fÆ–FFR"À¢&æ÷w&"À¢&÷Vâ"À¢&÷F–×VÒ"À¢''B"À¢'GFW&â"À¢'Æ6V†öÆFW""À¢'Æ—6–æÆ–æR"À¢'÷÷fW""À¢'÷÷fW'F&vWB"À¢'÷÷fW'F&vWF7F–öâ"À¢'÷7FW""À¢'&VÆöB"À¢'V&FFR"À¢'&F–öw&÷W"À¢'&VFöæÇ’"À¢'&VÂ"À¢'&WV—&VB"À¢'&Wb"À¢'&WfW'6VB"À¢'&öÆR"À¢'&÷w2"À¢'&÷w7â"À¢'7VÆÆ6†V6²"À¢'66÷R"À¢'6VÆV7FVB"À¢'6†R"À¢'6—¦R"À¢'6—¦W2"À¢'6Æ÷B"À¢'7â"À¢'7&6Æær"À¢'7F'B"À¢'7&2"À¢'7&76WB"À¢'7FW"À¢'7G–ÆR"À¢'7VÖÖ'’"À¢'F&–æFW‚"À¢'F—FÆR"À¢'G&ç6ÆFR"À¢'G—R"À¢'W6VÖ"À¢'fÆ–vâ"À¢'fÇVR"À¢'v–GF‚"À¢'w&"À¢'†ÖÆç2 ¥Ò“°¦6öç7B7frÒg&VW¦RC…°¢&66VçBÖ†V–v‡B"À¢&67V×VÆFR"À¢&FF—F—fR"À¢&Æ–væÖVçBÖ&6VÆ–æR"À¢&×Æ—GVFR"À¢&66VçB"À¢&GG&–'WFVæÖR"À¢&GG&–'WFWG—R"À¢&¦–×WF‚"À¢&&6Vg&WVVæ7’"À¢&&6VÆ–æR×6†–gB"À¢&&Vv–â"À¢&&–2"À¢&'’"À¢&6Æ72"À¢&6Æ—"À¢&6Æ—F‡Væ—G2"À¢&6Æ—×F‚"À¢&6Æ—×'VÆR"À¢&6öÆ÷""À¢&6öÆ÷"Ö–çFW'öÆF–öâ"À¢&6öÆ÷"Ö–çFW'öÆF–öâÖf–ÇFW'2"À¢&6öÆ÷"×&öf–ÆR"À¢&6öÆ÷"×&VæFW&–ær"À¢&7‚"À¢&7’"À¢&B"À¢&G‚"À¢&G’"À¢&F–fgW6V6öç7FçB"À¢&F—&V7F–öâ"À¢&F—7Æ’"À¢&F—f—6÷""À¢&FöÖ–æçBÖ&6VÆ–æR"À¢&GW""À¢&VFvVÖöFR"À¢&VÆWfF–öâ"À¢&VæB"À¢&W‡öæVçB"À¢&f–ÆÂ"À¢&f–ÆÂÖ÷6—G’"À¢&f–ÆÂ×'VÆR"À¢&f–ÇFW""À¢&f–ÇFW'Væ—G2"À¢&fÆööBÖ6öÆ÷""À¢&fÆööBÖ÷6—G’"À¢&föçBÖfÖ–Ç’"À¢&föçB×6—¦R"À¢&föçB×6—¦RÖF§W7B"À¢&föçB×7G&WF6‚"À¢&föçB×7G–ÆR"À¢&föçB×f&–çB"À¢&föçB×vV–v‡B"À¢&g‚"À¢&g’"À¢&s"À¢&s""À¢&vÇ—‚ÖæÖR"À¢&vÇ—‡&Vb"À¢&w&F–VçGVæ—G2"À¢&w&F–VçGG&ç6f÷&Ò"À¢&†V–v‡B"À¢&‡&Vb"À¢&–B"À¢&–ÖvR×&VæFW&–ær"À¢&–â"À¢&–ã""À¢&–çFW&6WB"À¢&²"À¢&³"À¢&³""À¢&³2"À¢&³B"À¢&¶W&æ–ær"À¢&¶W—ö–çG2"À¢&¶W—7Æ–æW2"À¢&¶W—F–ÖW2"À¢&Æær"À¢&ÆVæwF†F§W7B"À¢&ÆWGFW"×76–ær"À¢&¶W&æVÆÖG&—‚"À¢&¶W&æVÇVæ—FÆVæwF‚"À¢&Æ–v‡F–ærÖ6öÆ÷""À¢&Æö6Â"À¢&Ö&¶W"ÖVæB"À¢&Ö&¶W"ÖÖ–B"À¢&Ö&¶W"×7F'B"À¢&Ö&¶W&†V–v‡B"À¢&Ö&¶W'Væ—G2"À¢&Ö&¶W'v–GF‚"À¢&Ö6¶6öçFVçGVæ—G2"À¢&Ö6·Væ—G2"À¢&Ö‚"À¢&Ö6²"À¢&Ö6²×G—R"À¢&ÖVF–"À¢&ÖWF†öB"À¢&ÖöFR"À¢&Ö–â"À¢&æÖR"À¢&çVÖö7FfW2"À¢&öfg6WB"À¢&÷W&F÷""À¢&÷6—G’"À¢&÷&FW""À¢&÷&–VçB"À¢&÷&–VçFF–öâ"À¢&÷&–v–â"À¢&÷fW&fÆ÷r"À¢'–çBÖ÷&FW""À¢'F‚"À¢'F†ÆVæwF‚"À¢'GFW&æ6öçFVçGVæ—G2"À¢'GFW&çG&ç6f÷&Ò"À¢'GFW&çVæ—G2"À¢'ö–çFW"ÖWfVçG2"À¢'ö–çG2"À¢'&W6W'fVÇ†"À¢'&W6W'fV7V7G&F–ò"À¢'&–Ö—F—fWVæ—G2"À¢'""À¢''‚"À¢''’"À¢'&F—W2"À¢'&Vg‚"À¢'&Vg’"À¢'&WVF6÷VçB"À¢'&WVFGW""À¢'&W7F'B"À¢'&W7VÇB"À¢'&÷FFR"À¢'66ÆR"À¢'6VVB"À¢'6†R×&VæFW&–ær"À¢'6Æ÷R"À¢'7V7VÆ&6öç7FçB"À¢'7V7VÆ&W‡öæVçB"À¢'7&VFÖWF†öB"À¢'7F'Föfg6WB"À¢'7FFFWf–F–öâ"À¢'7F—F6‡F–ÆW2"À¢'7F÷Ö6öÆ÷""À¢'7F÷Ö÷6—G’"À¢'7G&ö¶RÖF6†'&’"À¢'7G&ö¶RÖF6†öfg6WB"À¢'7G&ö¶RÖÆ–æV6"À¢'7G&ö¶RÖÆ–æV¦ö–â"À¢'7G&ö¶RÖÖ—FW&Æ–Ö—B"À¢'7G&ö¶RÖ÷6—G’"À¢'7G&ö¶R"À¢'7G&ö¶R×v–GF‚"À¢'7G–ÆR"À¢'7W&f6W66ÆR"À¢'7—7FVÖÆæwVvR"À¢'F&–æFW‚"À¢'F&ÆWfÇVW2"À¢'F&vWG‚"À¢'F&vWG’"À¢'G&ç6f÷&Ò"À¢'G&ç6f÷&ÒÖ÷&–v–â"À¢'FW‡BÖæ6†÷""À¢'FW‡BÖFV6÷&F–öâ"À¢'FW‡BÖ÷&–VçFF–öâ"À¢'FW‡B×&VæFW&–ær"À¢'FW‡FÆVæwF‚"À¢'G—R"À¢'S"À¢'S""À¢'Væ–6öFR"À¢'fÇVW2"À¢'fV7F÷"ÖVffV7B"À¢'f–Wv&÷‚"À¢'f—6–&–Æ—G’"À¢'fW'6–öâ"À¢'fW'BÖGb×’"À¢'fW'BÖ÷&–v–â×‚"À¢'fW'BÖ÷&–v–â×’"À¢'v–GF‚"À¢'v÷&B×76–ær"À¢'w&"À¢'w&—F–ærÖÖöFR"À¢'†6†ææVÇ6VÆV7F÷""À¢'–6†ææVÇ6VÆV7F÷""À¢'‚"À¢'ƒ"À¢'ƒ""À¢'†ÖÆç2"À¢'’"À¢'“"À¢'“""À¢'¢"À¢'¦ööÖæGâ ¥Ò“°¦6öç7BÖF„ÖÂÒg&VW¦RC…°¢&66VçB"À¢&66VçGVæFW""À¢&Æ–vâ"À¢&&WfVÆÆVB"À¢&6Æ÷6R"À¢&6öÇVÖæÆ–vâ"À¢&6öÇVÖæÆ–æW2"À¢&6öÇVÖç76–ær"À¢&6öÇVÖç7â"À¢&FVæöÖÆ–vâ"À¢&FWF‚"À¢&F—""À¢&F—7Æ’"À¢&F—7Æ—7G–ÆR"À¢&Væ6öF–ær"À¢&fVæ6R"À¢&g&ÖR"À¢&†V–v‡B"À¢&‡&Vb"À¢&–B"À¢&Æ&vV÷"À¢&ÆVæwF‚"À¢&Æ–æWF†–6¶æW72"À¢&ÇV÷FR"À¢&Ç76R"À¢&ÖF†&6¶w&÷VæB"À¢&ÖF†6öÆ÷""À¢&ÖF‡6—¦R"À¢&ÖF‡f&–çB"À¢&Ö‡6—¦R"À¢&Ö–ç6—¦R"À¢&Ö÷f&ÆVÆ–Ö—G2"À¢&æ÷FF–öâ"À¢&çVÖÆ–vâ"À¢&÷Vâ"À¢'&÷vÆ–vâ"À¢'&÷vÆ–æW2"À¢'&÷w76–ær"À¢'&÷w7â"À¢''76R"À¢''V÷FR"À¢'67&—FÆWfVÂ"À¢'67&—FÖ–ç6—¦R"À¢'67&—G6—¦V×VÇF—Æ–W""À¢'6VÆV7F–öâ"À¢'6W&F÷""À¢'6W&F÷'2"À¢'7G&WF6‡’"À¢'7V'67&—G6†–gB"À¢'7W67&—G6†–gB"À¢'7–ÖÖWG&–2"À¢'föfg6WB"À¢'v–GF‚"À¢'†ÖÆç2 ¥Ò“°¦6öç7B†ÖÂÒg&VW¦RC…°¢'†Æ–æ³¦‡&Vb"À¢'†ÖÃ¦–B"À¢'†Æ–æ³§F—FÆR"À¢'†ÖÃ§76R"À¢'†ÖÆç3§†Æ–æ² ¥Ò“°¦6öç7BÕU5D4„UôU…"Ò6VÂ‚÷·µµÇuÅuÒ§ÅåµÇuÅuÒ§×Òör“°¦6öç7BU$%ôU…"Ò6VÂ‚óÂUµÇuÅuÒ§ÅåµÇuÅuÒ¢Sâör“°¦6öç7BDÕÄ•EôU…"Ò6VÂ‚õÂGµµÇuÅuÒ¢ör“°¦6öç7BDÕÅôÔ$´U"Ò6VÂ‚÷··Ç××ÅÂG·ÃÂWÂSâò“°¦6öç7BDÕÅôÔ$´U%õE$”Ä”ärÒ6VÂ‚õ··ÒRCÅÒ²Bör“°¦6öç7Bäôåõt„•DU54RÒ6VÂ‚õµåÇEÆåÆeÇ"Òò“°¦6öç7BåTÂÒ6VÂ‚õÇSör“°¦6öç7BDDôEE"Ò6VÂ‚õæFFÕµÂÕÇråÇS#rÕÇTdddeÒ²Bò“°¦6öç7B$”ôEE"Ò6VÂ‚õæ&–ÕµÂÕÇuÒ²Bò“°¦6öç7B•5ôÄÄõtTEõU$’Ò6VÂ‚õâƒó¢ƒó¢ƒó¦gÆ‡B—G3÷ÆÖ–ÇF÷ÇFVÇÆ6ÆÇF÷Ç6×7Æ6–GÇ†×ÆÖG&—‚“§Åµæ×¥×Å¶×¢²åÂÕÒ²ƒó¥µæ×¢²åÂÓ¥×ÂB’’ö’“°¦6öç7B•5õ45$•Eôõ%ôDDÒ6VÂ‚õâƒó¥Çr·67&—GÆFF“¢ö’“°¦6öç7BEE%õt„•DU54RÒ6VÂ‚õµÇSÕÇS#ÇSÇScƒÇSƒUÇS#ÕÇS##•ÇS#TeÇS3Òör“°¦6öç7BDô5E•UôäÔRÒ6VÂ‚õæ‡FÖÂBö’“°¦6öç7B5U5DôÕôTÄTÔTåBÒ6VÂ‚õå¶×¥Õ²åÇuÒ¢‚Õ²åÇuÒ²’²Bö’“°¦6öç7BTÄTÔTåEôÔ$µUõ$ô$RÒ6VÂ‚óÅ²õÇrÒör“°¦6öç7B4ôÔÔTåEôÔ$µUõ$ô$RÒ6VÂ‚óÅ²õÇuÒör“°¦6öç7B4ôÔÔTåEõTå4dRÒ6VÂ‚óÅ²õÇu×ÅâÓóçÂÒÒóçÃÂÒBör“°¦6öç7BdÄÄ$4µõDuô4Äõ4RÒ6VÂ‚óÅÂöæò‡67&—GÆVÖ&VGÆg&ÖW2’ö’“°¦6öç7B4TÄeô4Äõ4”äuõDrÒ6VÂ‚õÂóâö’“°¦6öç7BEE%õdÅTUô%$T´õUBÒ6VÂ‚ò‚‚ÒÒ÷ÅÒ“â—ÃÅÂò‡7G–ÆWÇ67&—GÇF—FÆWÇ†×ÇFW‡F&VÆæ÷67&—GÆ–g&ÖWÆæöVÖ&VGÆæög&ÖW2’ö’“°¦6öç7BÄTD”äuõt„•DU54RÒ6VÂ‚õåµÇ%ÆåÇBÒ²ò“°¦gVæ7F–öâ7&VFT–åÆ6U6æ—F—¦W"†Vçb’°¢6öç7BvWDGG&–'WFW2ÒVçbævWDGG&–'WFW2ÂvWD6†–ÆDæöFW2ÒVçbævWD6†–ÆDæöFW2ÂvWE&VçDæöFRÒVçbævWE&VçDæöFRÂvWE6†F÷u&ö÷BÒVçbævWE6†F÷u&ö÷BÂ&VÖ÷fT6†–ÆBÒVçbç&VÖ÷fT6†–ÆBÂ×WFF–öäö'6W'fW"ÒVçbä×WFF–öäö'6W'fW"Â&VDæöFUG—RÒVçbç&VDæöFUG—RÂ&VDæöFTæÖRÒVçbç&VDæöFTæÖRÂ—4Fö7VÖVçDg&vÖVçBÒVçbæ—4Fö7VÖVçDg&vÖVçBÂ7G&—GG&–'WFTæöFRÒVçbç7G&—GG&–'WFTæöFRÂ—5F6„Æ–æ¶vTGG&–'WFRÒVçbæ—5F6„Æ–æ¶vTGG&–'WFRÂG&ç6f÷&Ô66RÒVçbçG&ç6f÷&Ô66RÂ—4ÆÆ÷vVDGG&–'WFRÒVçbæ—4ÆÆ÷vVDGG&–'WFRÂ—56fTf÷%†ÖÂÒVçbæ—56fTf÷%†ÖÂÂvWE&VÖ÷fVBÒVçbævWE&VÖ÷fVBÂ7&VFTæöFT—FW&F÷"ÒVçbæ7&VFTæöFT—FW&F÷"Â6æ—F—¦TæöFRÒVçbç6æ—F—¦TæöFRÂ'Vå6†F÷tæöFT†öö·2ÒVçbç'Vå6†F÷tæöFT†öö·3°¢ÆWBf—6—FVDæöFW2ÒçVÆÃ°¢ÆWB&WGW&ä6÷VçG2ÒçVÆÃ°¢6öç7B6fUG&6¶–ærÒgVæ7F–öâ6fUG&6¶–æs"‚’°¢&WGW&â°¢f—6—FVDæöFW2À¢&WGW&ä6÷VçG0¢Ó°¢Ó°¢6öç7B7F'EG&6¶–ærÒgVæ7F–öâ7F'EG&6¶–æs"‚’°¢f—6—FVDæöFW2Ò6WD7&VFR‚“°¢&WGW&ä6÷VçG2ÒÖ7&VFR‚“°¢Ó°¢6öç7B&W7F÷&UG&6¶–ærÒgVæ7F–öâ&W7F÷&UG&6¶–æs"‡6fVB’°¢f—6—FVDæöFW2Ò6fVBçf—6—FVDæöFW3°¢&WGW&ä6÷VçG2Ò6fVBç&WGW&ä6÷VçG3°¢Ó°¢6öç7BvÆµG&VRÒgVæ7F–öâvÆµG&VS"‡&ö÷BÂf—6—C"’°¢ÆWB–çFõ6†F÷rÒ&wVÖVçG2æÆVæwF‚â"bb&wVÖVçG5³%ÒÓÒfö–Bò&wVÖVçG5³%Ò¢fÇ6S°¢6öç7B7F6²Ò·&ö÷EÓ°¢v†–ÆR‡7F6²æÆVæwF‚â’°¢6öç7BæöFRÒ7F6²ç÷‚“°¢–b‡f—6—C"†æöFR’ÓÓÒfÇ6R’6öçF–çVS°¢–b†–çFõ6†F÷rbb&VDæöFUG—R†æöFR’ÓÓÒäôDUõE•RæVÆVÖVçB’°¢6öç7B6†F÷u&ö÷BÒvWE6†F÷u&ö÷B†æöFR“°¢–b†—4Fö7VÖVçDg&vÖVçB‡6†F÷u&ö÷B’’7F6²çW6‚‡6†F÷u&ö÷B“°¢Ð¢6öç7B6†–ÆDæöFW2ÒvWD6†–ÆDæöFW2†æöFR“°¢–b†6†–ÆDæöFW2’f÷"†ÆWB’Ò6†–ÆDæöFW2æÆVæwF‚Ò²’ãÒ²ÒÖ’’7F6²çW6‚†6†–ÆDæöFW5¶•Ò“°¢Ð¢Ó°¢6öç7B7G&—GG&–'WFW2ÒgVæ7F–öâ7G&—GG&–'WFW3"†VÆVÖVçBÂ¶VWÆÆ÷vVB’°¢6öç7BGG&–'WFW2ÒvWDGG&–'WFW2†VÆVÖVçB“°¢–b‚GG&–'WFW2’&WGW&ã°¢f÷"†ÆWB’ÒGG&–'WFW2æÆVæwF‚Ò²’ãÒ²ÒÖ’’°¢6öç7BGG&–'WFRÒGG&–'WFW5¶•Ó°¢6öç7BæÖS"ÒGG&–'WFRbbGG&–'WFRææÖS°¢–b‡G—VöbæÖS"ÓÓÒ'7G&–ær"bb†¶VWÆÆ÷vVBbb—4ÆÆ÷vVDGG&–'WFR†æÖS"’’’7G&—GG&–'WFTæöFR†VÆVÖVçBÂGG&–'WFRÂæÖS"“°¢Ð¢Ó°¢6öç7BæWWG&Æ—¦U7V'G&VRÒgVæ7F–öâæWWG&Æ—¦U7V'G&VS"‡&ö÷B’°¢vÆµG&VR‡&ö÷BÂ†æöFR’Óâ°¢–b‡&VDæöFUG—R†æöFR’ÓÓÒäôDUõE•RæVÆVÖVçB’7G&—GG&–'WFW2†æöFRÂG'VR“°¢Ò“°¢Ó°¢6öç7BæWWG&Æ—¦U&ö÷BÒgVæ7F–öâæWWG&Æ—¦U&ö÷C"‡&ö÷B’°¢æWWG&Æ—¦U7V'G&VR‡&ö÷B“°¢6öç7B6†–ÆDæöFW2ÒvWD6†–ÆDæöFW2‡&ö÷B“°¢–b†6†–ÆDæöFW2’'&”f÷$V6‚†'&•6Æ–6R†6†–ÆDæöFW2’Â†6†–ÆB’Óâ°¢G'’°¢&VÖ÷fT6†–ÆB‡&ö÷BÂ6†–ÆB“°¢Ò6F6‚…ò’°¢Ð¢Ò“°¢–b‡&VDæöFUG—R‡&ö÷B’ÓÓÒäôDUõE•RæVÆVÖVçB’7G&—GG&–'WFW2‡&ö÷BÂfÇ6R“°¢Ó°¢6öç7B6öÆÆV7DÆ—fTæöFW2ÒgVæ7F–öâ6öÆÆV7DÆ—fTæöFW3"‡&ö÷B’°¢6öç7BæöFW2ÒµÓ°¢vÆµG&VR‡&ö÷BÂ†æöFR’Óâ°¢æöFW2çW6‚†æöFR“°¢ÒÂG'VR“°¢&WGW&âæöFW3°¢Ó°¢6öç7Bö'6W'fTÖ—'&÷%F&vWG2ÒgVæ7F–öâö'6W'fTÖ—'&÷%F&vWG3"†&Vf÷&R’°¢ÆWBö'6W'fW"ÒçVÆÃ°¢–b‚×WFF–öäö'6W'fW"’&WGW&âö'6W'fW#°¢'&”f÷$V6‚†&Vf÷&RÂ†æöFR’Óâ°¢–b‡&VDæöFUG—R†æöFR’ÓÓÒäôDUõE•RæVÆVÖVçBbbG&ç6f÷&Ô66R‡&VDæöFTæÖR†æöFR’’ÓÓÒ'6VÆV7FVF6öçFVçB"’°¢ö'6W'fW"Òö'6W'fW"ÇÂæWr×WFF–öäö'6W'fW"‚‚’Óâfö–B“°¢ö'6W'fW"æö'6W'fR†æöFRÂ²6†–ÆDÆ—7C¢G'VRÒ“°¢Ð¢Ò“°¢&WGW&âö'6W'fW#°¢Ó°¢6öç7BæWWG&Æ—¦TÖ—'&÷$6÷–W2ÒgVæ7F–öâæWWG&Æ—¦TÖ—'&÷$6÷–W3"†ö'6W'fW"’°¢'&”f÷$V6‚†ö'6W'fW"çF¶U&V6÷&G2‚’Â‡&V6÷&B’Óâ°¢'&”f÷$V6‚‡&V6÷&BæFFVDæöFW2ÂæWWG&Æ—¦U7V'G&VR“°¢'&”f÷$V6‚‡&V6÷&Bç&VÖ÷fVDæöFW2ÂæWWG&Æ—¦U7V'G&VR“°¢Ò“°¢ö'6W'fW"æF—66öææV7B‚“°¢Ó°¢6öç7BæWWG&Æ—¦TW66VDVÆVÖVçG2ÒgVæ7F–öâæWWG&Æ—¦TW66VDVÆVÖVçG3"‡&ö÷BÂ&Vf÷&R’°¢6öç7B&V6†&ÆRÒ6WD7&VFR‚“°¢'&”f÷$V6‚†6öÆÆV7DÆ—fTæöFW2‡&ö÷B’Â†æöFR’Óâ°¢–b‡&VDæöFUG—R†æöFR’ÓÓÒäôDUõE•RæVÆVÖVçB’6WDFB‡&V6†&ÆRÂæöFR“°¢Ò“°¢'&”f÷$V6‚†&Vf÷&RÂ†æöFR’Óâ°¢–b‡&VDæöFUG—R†æöFR’ÓÓÒäôDUõE•RæVÆVÖVçBbb6WD†2‡&V6†&ÆRÂæöFR’’7G&—GG&–'WFW2†æöFRÂG'VR“°¢Ò“°¢Ó°¢6öç7BæWWG&Æ—¦TF—66&FVBÒgVæ7F–öâæWWG&Æ—¦TF—66&FVC"‡&ö÷BÂ&Vf÷&R’°¢ÆWB&ö÷E&VÖ÷fVBÒfÇ6S°¢'&”f÷$V6‚†vWE&VÖ÷fVB‚’Â†VçG'’’Óâ°¢–b†VçG'’æVÆVÖVçB’°¢&ö÷E&VÖ÷fVBÒ&ö÷E&VÖ÷fVBÇÂVçG'’æVÆVÖVçBÓÓÒ&ö÷C°¢æWWG&Æ—¦U7V'G&VR†VçG'’æVÆVÖVçB“°¢Ð¢Ò“°¢æWWG&Æ—¦TW66VDVÆVÖVçG2‡&ö÷BÂ&Vf÷&R“°¢&WGW&â&ö÷E&VÖ÷fVC°¢Ó°¢6öç7Bf–Ä6Æ÷6VBÒgVæ7F–öâf–Ä6Æ÷6VC"‡&ö÷BÂ&Vf÷&R’°¢æWWG&Æ—¦U&ö÷B‡&ö÷B“°¢æWWG&Æ—¦TF—66&FVB‡&ö÷BÂ&Vf÷&R“°¢Ó°¢6öç7BÔ…õTåd•4•DTEõ$õTäE2Òƒ°¢6öç7BE$TUô´UEô4„ät”ärÒ'F†RG&VR¶WB6†æv–ærGW&–ær–â×Æ6R6æ—F—¦F–öã²&VgW6–ærFò&WGW&â—B#°¢6öç7BÖ&µf—6—FVBÒgVæ7F–öâÖ&µf—6—FVC"†æöFR’°¢–b‚f—6—FVDæöFW2’&WGW&ã°¢6WDFB‡f—6—FVDæöFW2ÂæöFR“°¢6öç7B&WGW&ç2ÒÖvWB‡&WGW&ä6÷VçG2ÂæöFR“°¢–b‡&WGW&ç2ÓÓÒfö–B’&WGW&ã°¢–b‡&WGW&ç2ãÒÔ…õTåd•4•DTEõ$õTäE2’F‡&÷rG—TW'&÷$7&VFR…E$TUô´UEô4„ät”är“°¢Ö6WB‡&WGW&ä6÷VçG2ÂæöFRÂ&WGW&ç2²“°¢Ó°¢6öç7BVæÖ&µf—6—FVBÒgVæ7F–öâVæÖ&µf—6—FVC"†æöFR’°¢–b‚f—6—FVDæöFW2’&WGW&ã°¢6WDFVÆWFR‡f—6—FVDæöFW2ÂæöFR“°¢–b†ÖvWB‡&WGW&ä6÷VçG2ÂæöFR’ÓÓÒfö–B’Ö6WB‡&WGW&ä6÷VçG2ÂæöFRÂ“°¢Ó°¢6öç7B6æ—F—¦UVçf—6—FVD–âÒgVæ7F–öâ6æ—F—¦UVçf—6—FVD–ã"†6öçF–æW"Â–å6†F÷rÂ&ö÷BÂ÷&–v–æÂ’°¢6öç7B—FW&F÷"Ò7&VFTæöFT—FW&F÷"†6öçF–æW"“°¢ÆWBæöFS°¢v†–ÆR†æöFRÒ—FW&F÷"ææW‡DæöFR‚’’°¢–b‚6WD†2†÷&–v–æÂÂæöFR’ÇÂ6WD†2‡f—6—FVDæöFW2ÂæöFR’’6öçF–çVS°¢–b†–å6†F÷r’'Vå6†F÷tæöFT†öö·2†æöFR“°¢6æ—F—¦TæöFR†æöFRÂ&ö÷B“°¢Ð¢Ó°¢&WGW&â°¢6fUG&6¶–ærÀ¢7F'EG&6¶–ærÀ¢&W7F÷&UG&6¶–ærÀ¢Ö&µf—6—FVBÀ¢VæÖ&µf—6—FVBÀ¢æWWG&Æ—¦U7V'G&VRÀ¢æWWG&Æ—¦UF6„Æ–æ¶vS¢gVæ7F–öâæWWG&Æ—¦UF6„Æ–æ¶vR‡&ö÷B’°¢–b‚—56fTf÷%†ÖÂ‚’’&WGW&ã°¢vÆµG&VR‡&ö÷BÂ†æöFR’Óâ°¢6öç7BæöFUG—RÒ&VDæöFUG—R†æöFR“°¢–b†æöFUG—RÓÓÒäôDUõE•Rç&ö6W76–æt–ç7G'V7F–öâÇÂæöFUG—RÓÓÒäôDUõE•Ræ6öÖÖVçBbb&VtW‡FW7B„4ôÔÔTåEôÔ$µUõ$ô$RÂæöFRæFF’’°¢6öç7B&VçDæöFRÒæöFRÓÓÒ&ö÷BòçVÆÂ¢vWE&VçDæöFR†æöFR“°¢–b‡&VçDæöFR’°¢'&•W6‚†vWE&VÖ÷fVB‚’Â²VÆVÖVçC¢æöFRÒ“°¢&VÖ÷fT6†–ÆB‡&VçDæöFRÂæöFR“°¢Ð¢&WGW&âfÇ6S°¢Ð¢–b†æöFUG—RÓÓÒäôDUõE•RæVÆVÖVçB’°¢6öç7BVÆVÖVçBÒæöFS°¢6öç7BÆ5FrÒG&ç6f÷&Ô66R‡&VDæöFTæÖR†æöFR’“°¢G'’°¢–b†VÆVÖVçBæ†4GG&–'WFRbbVÆVÖVçBæ†4GG&–'WFR‚'F6‡7&2"’’VÆVÖVçBç&VÖ÷fTGG&–'WFR‚'F6‡7&2"“°¢–b†VÆVÖVçBæ†4GG&–'WFRbbVÆVÖVçBæ†4GG&–'WFR‚&f÷""’bb—5F6„Æ–æ¶vTGG&–'WFR‚&f÷""ÂÆ5Fr’’VÆVÖVçBç&VÖ÷fTGG&–'WFR‚&f÷""“°¢Ò6F6‚…ò’°¢Ð¢Ð¢&WGW&âG'VS°¢Ò“°¢ÒÀ¢6öÆÆV7DÆ—fTæöFW2À¢ö'6W'fTÖ—'&÷%F&vWG2À¢æWWG&Æ—¦TÖ—'&÷$6÷–W2À¢6æ—F—¦UVçf—6—FVDæöFW3¢gVæ7F–öâ6æ—F—¦UVçf—6—FVDæöFW2‡&ö÷BÂ&Vf÷&R’°¢6öç7Bf—6—FVBÒf—6—FVDæöFW3°¢ÆWB÷&–v–æÂÒçVÆÃ°¢6öç7BvWD÷&–v–æÂÒ‚’Óâ°¢–b‚÷&–v–æÂ’°¢÷&–v–æÂÒ6WD7&VFR‚“°¢'&”f÷$V6‚†&Vf÷&RÂ†&Vf÷&TæöFR’Óâ°¢6WDFB†÷&–v–æÂÂ&Vf÷&TæöFR“°¢Ò“°¢Ð¢&WGW&â÷&–v–æÃ°¢Ó°¢f÷"†ÆWB&÷VæBÒ²²&÷VæB²²’°¢6öç7BÆ—fRÒ6öÆÆV7DÆ—fTæöFW2‡&ö÷B“°¢6öç7B6öçF–æW'2Ò·&ö÷EÓ°¢ÆWBVæF–ærÒfÇ6S°¢'&”f÷$V6‚†Æ—fRÂ†æöFR’Óâ°¢–b‡&VDæöFUG—R†æöFR’ÓÓÒäôDUõE•RæFö7VÖVçDg&vÖVçB’'&•W6‚†6öçF–æW'2ÂæöFR“°¢VÇ6R–b‚VæF–ærbb6WD†2‡f—6—FVBÂæöFR’’VæF–ærÒ6WD†2†vWD÷&–v–æÂ‚’ÂæöFR“°¢Ò“°¢–b‚VæF–ær’&WGW&ã°¢–b‡&÷VæBãÒÔ…õTåd•4•DTEõ$õTäE2’F‡&÷rG—TW'&÷$7&VFR…E$TUô´UEô4„ät”är“°¢'&”f÷$V6‚†6öçF–æW'2Â†6öçF–æW"Â–æFW‚’Óâ°¢6æ—F—¦UVçf—6—FVD–â†6öçF–æW"Â–æFW‚âÂ&ö÷BÂvWD÷&–v–æÂ‚’“°¢Ò“°¢Ð¢ÒÀ¢æWWG&Æ—¦TF—66&FVBÀ¢f–Ä6Æ÷6V@¢Ó°§Ð¦6öç7BÄ•DU$ÅõDU…EôTÄTÔTåE2Òg&VW¦RC†FEFõ6WB‡·ÒÂ°¢'7G–ÆR"À¢'67&—B"À¢'†×"À¢&–g&ÖR"À¢&æöVÖ&VB"À¢&æög&ÖW2"À¢'Æ–çFW‡B"À¢&æ÷67&—B ¥Ò’“°¦6öç7BU44$ÄUõDU…EôTÄTÔTåE2Òg&VW¦RC†FEFõ6WB‡·ÒÂ²'FW‡F&V"Â'F—FÆR%Ò’“°¦6öç7Bdô”EôTÄTÔTåE2Òg&VW¦RC†FEFõ6WB‡·ÒÂ°¢&&V"À¢&&6R"À¢&&6VföçB"À¢&&w6÷VæB"À¢&'""À¢&6öÂ"À¢&VÖ&VB"À¢&g&ÖR"À¢&‡""À¢&–Ör"À¢&–çWB"À¢&¶W–vVâ"À¢&Æ–æ²"À¢&ÖWF"À¢'&Ò"À¢'6÷W&6R"À¢'G&6²"À¢'v'" ¥Ò’“°¦6öç7BvWDvÆö&ÂÒgVæ7F–öâvWDvÆö&Ã"‚’°¢&WGW&âG—Vöbv–æF÷rÓÓÒ'VæFVf–æVB"òçVÆÂ¢v–æF÷s°§Ó°¦6öç7Bö7&VFUG'W7FVEG—W5öÆ–7’ÒgVæ7F–öâö7&VFUG'W7FVEG—W5öÆ–7“"‡G'W7FVEG—W2ÂW&–g”†÷7DVÆVÖVçB’°¢–b‡G—VöbG'W7FVEG—W2ÓÒ&ö&¦V7B"ÇÂG—VöbG'W7FVEG—W2æ7&VFUöÆ–7’ÓÒ&gVæ7F–öâ"’&WGW&âçVÆÃ°¢ÆWB7Vff—‚ÒçVÆÃ°¢6öç7BEE%ôäÔRÒ&FF×GB×öÆ–7’×7Vff—‚#°¢–b‡W&–g”†÷7DVÆVÖVçBbbW&–g”†÷7DVÆVÖVçBæ†4GG&–'WFR„EE%ôäÔR’’7Vff—‚ÒW&–g”†÷7DVÆVÖVçBævWDGG&–'WFR„EE%ôäÔR“°¢6öç7BöÆ–7”æÖRÒ&Fö×W&–g’"²‡7Vff—‚ò"2"²7Vff—‚¢""“°¢G'’°¢&WGW&âG'W7FVEG—W2æ7&VFUöÆ–7’‡öÆ–7”æÖRÂ°¢7&VFT…DÔÂ†‡FÖÃ"’°¢&WGW&â‡FÖÃ#°¢ÒÀ¢7&VFU67&—EU$Â‡67&—EW&Â’°¢&WGW&â67&—EW&Ã°¢Ð¢Ò“°¢Ò6F6‚…ò’°¢6öç6öÆRçv&â‚%G'W7FVEG—W2öÆ–7’"²öÆ–7”æÖR²"6÷VÆBæ÷B&R7&VFVBâ"“°¢&WGW&âçVÆÃ°¢Ð§Ó°¦6öç7Bö7&VFT†öö·4ÖÒgVæ7F–öâö7&VFT†öö·4Ö"‚’°¢&WGW&â°¢gFW%6æ—F—¦TGG&–'WFW3¢µÒÀ¢gFW%6æ—F—¦TVÆVÖVçG3¢µÒÀ¢gFW%6æ—F—¦U6†F÷tDôÓ¢µÒÀ¢&Vf÷&U6æ—F—¦TGG&–'WFW3¢µÒÀ¢&Vf÷&U6æ—F—¦TVÆVÖVçG3¢µÒÀ¢&Vf÷&U6æ—F—¦U6†F÷tDôÓ¢µÒÀ¢Wöå6æ—F—¦TGG&–'WFS¢µÒÀ¢Wöå6æ—F—¦TVÆVÖVçC¢µÒÀ¢Wöå6æ—F—¦U6†F÷tæöFS¢µÐ¢Ó°§Ó°¦6öç7B÷&W6öÇfU6WD÷F–öâÒgVæ7F–öâ÷&W6öÇfU6WD÷F–öã"†6frÂ¶W’ÂfÆÆ&6²Â÷F–öç2’°¢&WGW&âö&¦V7D†4÷vå&÷W'G’†6frÂ¶W’’bb'&”—4'&’†6fu¶¶W•Ò’òFEFõ6WB†÷F–öç2æ&6Rò6ÆöæU6WB†÷F–öç2æ&6R’¢·ÒÂ6fu¶¶W•ÒÂ÷F–öç2çG&ç6f÷&Ò’¢fÆÆ&6³°§Ó°¦6öç7B÷&W6öÇfTö&¦V7D÷F–öâÒgVæ7F–öâ÷&W6öÇfTö&¦V7D÷F–öã"†6frÂ¶W’ÂfÆÆ&6²’°¢6öç7BfÇVRÒö&¦V7D†4÷vå&÷W'G’†6frÂ¶W’’ò6fu¶¶W•Ò¢fö–B°¢&WGW&âfÇVRbbG—VöbfÇVRÓÓÒ&ö&¦V7B"ò6ÆöæRC‡fÇVR’¢fÆÆ&6³°§Ó°¦gVæ7F–öâ7&VFTDôÕW&–g’‚’°¢ÆWBv–æF÷s"Ò&wVÖVçG2æÆVæwF‚âbb&wVÖVçG5³ÒÓÒfö–Bò&wVÖVçG5³Ò¢vWDvÆö&Â‚“°¢6öç7BDôÕW&–g’Ò‡&ö÷B’Óâ7&VFTDôÕW&–g’‡&ö÷B“°¢DôÕW&–g’çfW'6–öâÒ#2ãRã"#°¢DôÕW&–g’ç&VÖ÷fVBÒµÓ°¢–b‚v–æF÷s"ÇÂv–æF÷s"æFö7VÖVçBÇÂv–æF÷s"æFö7VÖVçBææöFUG—RÓÒäôDUõE•RæFö7VÖVçBÇÂv–æF÷s"äVÆVÖVçB’°¢DôÕW&–g’æ—57W÷'FVBÒfÇ6S°¢&WGW&âDôÕW&–g“°¢Ð¢ÆWBFö7VÖVçBÒv–æF÷s"æFö7VÖVçC°¢6öç7B÷&–v–æÄFö7VÖVçBÒFö7VÖVçC°¢6öç7B…DÔÅFV×ÆFTVÆVÖVçBÒv–æF÷s"ä…DÔÅFV×ÆFTVÆVÖVçBÂæöFS"Òv–æF÷s"äæöFRÂVÆVÖVçBÒv–æF÷s"äVÆVÖVçBÂæöFTf–ÇFW"Òv–æF÷s"äæöFTf–ÇFW"ÂDôÕ'6W"Òv–æF÷s"äDôÕ'6W"Â×WFF–öäö'6W'fW"Òv–æF÷s"ä×WFF–öäö'6W'fW"ÂG'W7FVEG—W2Òv–æF÷s"çG'W7FVEG—W3°¢6öç7BVÆVÖVçE&÷F÷G—RÒVÆVÖVçBç&÷F÷G—S°¢6öç7B&VÖ÷fT6†–ÆBÒÆöö·WvWGFW"„VÆVÖVçE&÷F÷G—RÂ'&VÖ÷fT6†–ÆB"“°¢6öç7B&VÖ÷fTGG&–'WFTæöFRÒÆöö·WvWGFW"„VÆVÖVçE&÷F÷G—RÂ'&VÖ÷fTGG&–'WFTæöFR"“°¢6öç7BvWDæW‡E6–&Æ–ærÒÆöö·WvWGFW"„VÆVÖVçE&÷F÷G—RÂ&æW‡E6–&Æ–ær"“°¢6öç7B6Æ÷6W7BÒÆöö·WvWGFW"„VÆVÖVçE&÷F÷G—RÂ&6Æ÷6W7B"“°¢6öç7BvWD6†–ÆDæöFW2ÒÆöö·WvWGFW"„VÆVÖVçE&÷F÷G—RÂ&6†–ÆDæöFW2"“°¢6öç7BvWE&VçDæöFRÒÆöö·WvWGFW"„VÆVÖVçE&÷F÷G—RÂ'&VçDæöFR"“°¢6öç7BvWE6†F÷u&ö÷BÒÆöö·WvWGFW"„VÆVÖVçE&÷F÷G—RÂ'6†F÷u&ö÷B"“°¢6öç7BvWDGG&–'WFW2ÒÆöö·WvWGFW"„VÆVÖVçE&÷F÷G—RÂ&GG&–'WFW2"“°¢6öç7BvWDæöFUG—RÒæöFS"bbæöFS"ç&÷F÷G—RòÆöö·WvWGFW"„æöFS"ç&÷F÷G—RÂ&æöFUG—R"’¢çVÆÃ°¢6öç7BvWDæöFTæÖRÒæöFS"bbæöFS"ç&÷F÷G—RòÆöö·WvWGFW"„æöFS"ç&÷F÷G—RÂ&æöFTæÖR"’¢çVÆÃ°¢6öç7BvWD÷væW$Fö7VÖVçBÒæöFS"bbæöFS"ç&÷F÷G—RòÆöö·WvWGFW"„æöFS"ç&÷F÷G—RÂ&÷væW$Fö7VÖVçB"’¢çVÆÃ°¢6öç7B÷&VDæöFUG—RÒgVæ7F–öâ÷&VDæöFUG—S"†æöFR’°¢&WGW&âvWDæöFUG—RòvWDæöFUG—R†æöFR’¢æöFRææöFUG—S°¢Ó°¢6öç7B÷&VDæöFTæÖRÒgVæ7F–öâ÷&VDæöFTæÖS"†æöFR’°¢&WGW&âvWDæöFTæÖRòvWDæöFTæÖR†æöFR’¢æöFRææöFTæÖS°¢Ó°¢6öç7B†÷7E67&—BÒ÷&–v–æÄFö7VÖVçBæ7W'&VçE67&—C°¢6öç7B7W'&VçE67&—BÒ†÷7E67&—BbbvWDæöFTæÖRbb7G&–æuFôÆ÷vW$66R†vWDæöFTæÖR††÷7E67&—B’’ÓÓÒ'67&—B"ò†÷7E67&—B¢çVÆÃ°¢6öç7BvWDæÖW76UU$’ÒÆöö·W66W76÷"„VÆVÖVçE&÷F÷G—RÂ&æÖW76UU$’"“°¢6öç7B÷&VDæÖW76UU$’ÒgVæ7F–öâ÷&VDæÖW76UU$“"†VÆVÖVçB’°¢&WGW&âvWDæÖW76UU$’òvWDæÖW76UU$’†VÆVÖVçB’¢VÆVÖVçBææÖW76UU$“°¢Ó°¢6öç7B÷&VDGG&–'WFW2ÒgVæ7F–öâ÷&VDGG&–'WFW3"†æöFR’°¢&WGW&â÷&VDæöFUG—R†æöFR’ÓÓÒäôDUõE•RæVÆVÖVçBòvWDGG&–'WFW2†æöFR’¢çVÆÃ°¢Ó°¢–b‡G—Vöb…DÔÅFV×ÆFTVÆVÖVçBÓÓÒ&gVæ7F–öâ"’°¢6öç7BFV×ÆFRÒFö7VÖVçBæ7&VFTVÆVÖVçB‚'FV×ÆFR"“°¢–b‡FV×ÆFRæ6öçFVçBbbFV×ÆFRæ6öçFVçBæ÷væW$Fö7VÖVçB’Fö7VÖVçBÒFV×ÆFRæ6öçFVçBæ÷væW$Fö7VÖVçC°¢Ð¢ÆWBG'W7FVEG—W5öÆ–7“°¢ÆWBV×G”…DÔÂÒ"#°¢ÆWBFVfVÇEG'W7FVEG—W5öÆ–7“°¢ÆWBFVfVÇEG'W7FVEG—W5öÆ–7•&W6öÇfVBÒfÇ6S°¢ÆWB”åõE%U5DTEõE•U5õôÄ”5’Ò°¢6öç7Bö76W'Dæ÷D–åG'W7FVEG—W5öÆ–7’ÒgVæ7F–öâö76W'Dæ÷D–åG'W7FVEG—W5öÆ–7“"‚’°¢–b„”åõE%U5DTEõE•U5õôÄ”5’â’F‡&÷rG—TW'&÷$7&VFR‚t6öæf–wW&VBE%U5DTEõE•U5õôÄ”5’6ÆÆ&6²†7&VFT…DÔÂ÷"7&VFU67&—EU$Â’×W7Bæ÷B6ÆÂDôÕW&–g’ç6æ—F—¦RÂ2F†B6W6W2–æf–æ—FR&V7W'6–öââFòæ÷B72öÆ–7’v†÷6R6ÆÆ&6·2w&DôÕW&–g’2E%U5DTEõE•U5õôÄ”5“²6VRF†R$DôÕW&–g’æBG'W7FVBG—W2"6V7F–öâöbF†R$TDÔRâr“°¢Ó°¢6öç7Bö6ÆÅG'W7FVEG—W5öÆ–7’ÒgVæ7F–öâö6ÆÅG'W7FVEG—W5öÆ–7“"†ÖWF†öBÂfÇVR’°¢ö76W'Dæ÷D–åG'W7FVEG—W5öÆ–7’‚“°¢”åõE%U5DTEõE•U5õôÄ”5’²³°¢G'’°¢&WGW&âG'W7FVEG—W5öÆ–7•¶ÖWF†öEÒ‡fÇVR“°¢Òf–æÆÇ’°¢”åõE%U5DTEõE•U5õôÄ”5’ÒÓ°¢Ð¢Ó°¢6öç7Bö7&VFUG'W7FVD…DÔÂÒgVæ7F–öâö7&VFUG'W7FVD…DÔÃ"†‡FÖÃ"’°¢&WGW&âö6ÆÅG'W7FVEG—W5öÆ–7’‚&7&VFT…DÔÂ"Â‡FÖÃ"“°¢Ó°¢6öç7Bö7&VFUG'W7FVE67&—EU$ÂÒgVæ7F–öâö7&VFUG'W7FVE67&—EU$Ã"‡67&—EW&Â’°¢&WGW&âö6ÆÅG'W7FVEG—W5öÆ–7’‚&7&VFU67&—EU$Â"Â67&—EW&Â“°¢Ó°¢6öç7B÷6–vä÷WGWBÒgVæ7F–öâ÷6–vä÷WGWC"†‡FÖÃ"’°¢&WGW&âG'W7FVEG—W5öÆ–7’bb$UEU$åõE%U5DTEõE•Ròö7&VFUG'W7FVD…DÔÂ†‡FÖÃ"’¢‡FÖÃ#°¢Ó°¢6öç7BövWDFVfVÇEG'W7FVEG—W5öÆ–7’ÒgVæ7F–öâövWDFVfVÇEG'W7FVEG—W5öÆ–7“"‚’°¢–b‚FVfVÇEG'W7FVEG—W5öÆ–7•&W6öÇfVB’°¢FVfVÇEG'W7FVEG—W5öÆ–7’Òö7&VFUG'W7FVEG—W5öÆ–7’‡G'W7FVEG—W2Â7W'&VçE67&—B“°¢FVfVÇEG'W7FVEG—W5öÆ–7•&W6öÇfVBÒG'VS°¢Ð¢&WGW&âFVfVÇEG'W7FVEG—W5öÆ–7“°¢Ó°¢6öç7BöFö7VÖVçBÒFö7VÖVçBÂ–×ÆVÖVçFF–öâÒöFö7VÖVçBæ–×ÆVÖVçFF–öâÂ7&VFTæöFT—FW&F÷"ÒöFö7VÖVçBæ7&VFTæöFT—FW&F÷"Â7&VFTFö7VÖVçDg&vÖVçBÒöFö7VÖVçBæ7&VFTFö7VÖVçDg&vÖVçBÂvWDVÆVÖVçG4'•FtæÖRÒöFö7VÖVçBævWDVÆVÖVçG4'•FtæÖS°¢6öç7B–×÷'DæöFRÒ÷&–v–æÄFö7VÖVçBæ–×÷'DæöFS°¢ÆWB†öö·2Òö7&VFT†öö·4Ö‚“°¢DôÕW&–g’æ—57W÷'FVBÒ&ööÆVâ†–×ÆVÖVçFF–öâ’bbG—Vöb–×ÆVÖVçFF–öâæ7&VFTFö7VÖVçBÓÓÒ&gVæ7F–öâ#°¢6öç7BÕU5D4„UôU…"CÒÕU5D4„UôU…"ÂU$%ôU…"CÒU$%ôU…"ÂDÕÄ•EôU…"CÒDÕÄ•EôU…"ÂDDôEE"CÒDDôEE"Â$”ôEE"CÒ$”ôEE"Â•5õ45$•Eôõ%ôDDCÒ•5õ45$•Eôõ%ôDDÂEE%õt„•DU54RCÒEE%õt„•DU54RÂ5U5DôÕôTÄTÔTåBCÒ5U5DôÕôTÄTÔTåC°¢ÆWB•5ôÄÄõtTEõU$’CÒ•5ôÄÄõtTEõU$“°¢ÆWBÄÄõtTEõDu2ÒçVÆÃ°¢6öç7BDTdTÅEôÄÄõtTEõDu2ÒFEFõ6WB‡·ÒÂ°¢ââæ‡FÖÂCÀ¢ââç7frCÀ¢ââç7ftf–ÇFW'2À¢ââæÖF„ÖÂCÀ¢ââçFW‡@¢Ò“°¢ÆWBÄÄõtTEôEE"ÒçVÆÃ°¢6öç7BDTdTÅEôÄÄõtTEôEE"ÒFEFõ6WB‡·ÒÂ°¢ââæ‡FÖÂÀ¢ââç7frÀ¢ââæÖF„ÖÂÀ¢ââç†ÖÀ¢Ò“°¢ÆWB5U5DôÕôTÄTÔTåEô„äDÄ”ärÒçVÆÃ°¢ÆWBdõ$$”EõDu2ÒçVÆÃ°¢ÆWBdõ$$”EôEE"ÒçVÆÃ°¢ÆWBW‡G&Ft6†V6²ÒçVÆÃ°¢ÆWBW‡G&GG$6†V6²ÒçVÆÃ°¢ÆWBÄÄõuô$”ôEE"ÒG'VS°¢ÆWBÄÄõuôDDôEE"ÒG'VS°¢ÆWBÄÄõuõTä´äõtåõ$õDô4ôÅ2ÒfÇ6S°¢ÆWBÄÄõuõ4TÄeô4Äõ4Uô”åôEE"ÒG'VS°¢ÆWB4dUôdõ%õDTÕÄDU2ÒfÇ6S°¢ÆWB4dUôdõ%õ„ÔÂÒG'VS°¢ÆWBt„ôÄUôDô5TÔTåBÒfÇ6S°¢ÆWB4UEô4ôäd”rÒfÇ6S°¢ÆWB4UEô4ôäd”uôÄÄõtTEõDu2ÒçVÆÃ°¢ÆWB4UEô4ôäd”uôÄÄõtTEôEE"ÒçVÆÃ°¢ÆWBdõ$4Uô$ôE’ÒfÇ6S°¢ÆWB$UEU$åôDôÒÒfÇ6S°¢ÆWB$UEU$åôDôÕôe$tÔTåBÒfÇ6S°¢ÆWB$UEU$åõE%U5DTEõE•RÒfÇ6S°¢ÆWB4ä•D•¤UôDôÒÒG'VS°¢ÆWB4ä•D•¤UôäÔTEõ$õ2ÒfÇ6S°¢6öç7B4ä•D•¤UôäÔTEõ$õ5õ$Td•‚Ò'W6W"Ö6öçFVçBÒ#°¢ÆWB´TUô4ôåDTåBÒG'VS°¢ÆWB”åõÄ4RÒfÇ6S°¢ÆWB4ä•D•¤TEõ4„Dõuõ$ôõE2ÒçVÆÃ°¢ÆWBU4Uõ$ôd”ÄU2ÒfÇ6S°¢ÆWBdõ$$”Eô4ôåDTåE2ÒçVÆÃ°¢6öç7BDTdTÅEôdõ$$”Eô4ôåDTåE2ÒFEFõ6WB‡·ÒÂ°¢&ææ÷FF–öâ×†ÖÂ"À¢&VF–ò"À¢&6öÆw&÷W"À¢&FW62"À¢&f÷&V–væö&¦V7B"À¢&†VB"À¢&–g&ÖR"À¢&ÖF‚"À¢&Ö’"À¢&Öâ"À¢&Öò"À¢&×2"À¢&×FW‡B"À¢&æöVÖ&VB"À¢&æög&ÖW2"À¢&æ÷67&—B"À¢'Æ–çFW‡B"À¢'67&—B"À¢'6VÆV7FVF6öçFVçB"À¢'7G–ÆR"À¢'7fr"À¢'FV×ÆFR"À¢'F†VB"À¢'F—FÆR"À¢'f–FVò"À¢'†× ¢Ò“°¢ÆWBDDõU$•õDu2ÒçVÆÃ°¢6öç7BDTdTÅEôDDõU$•õDu2ÒFEFõ6WB‡·ÒÂ°¢&VF–ò"À¢'f–FVò"À¢&–Ör"À¢'6÷W&6R"À¢&–ÖvR"À¢'G&6² ¢Ò“°¢ÆWBU$•õ4dUôEE$”%UDU2ÒçVÆÃ°¢6öç7BDTdTÅEõU$•õ4dUôEE$”%UDU2ÒFEFõ6WB‡·ÒÂ°¢&ÇB"À¢&6Æ72"À¢&f÷""À¢&–B"À¢&Æ&VÂ"À¢&æÖR"À¢'GFW&â"À¢'Æ6V†öÆFW""À¢'&öÆR"À¢'7VÖÖ'’"À¢'F—FÆR"À¢'fÇVR"À¢'7G–ÆR"À¢'†ÖÆç2 ¢Ò“°¢6öç7BÔD„ÔÅôäÔU54RÒ&‡GG¢ò÷wwrçs2æ÷&ró““‚ôÖF‚ôÖF„ÔÂ#°¢6öç7B5duôäÔU54RÒ&‡GG¢ò÷wwrçs2æ÷&ró#÷7fr#°¢6öç7B…DÔÅôäÔU54RÒ&‡GG¢ò÷wwrçs2æ÷&ró““’÷†‡FÖÂ#°¢ÆWBäÔU54RÒ…DÔÅôäÔU54S°¢ÆWBÄÄõtTEôäÔU54U2ÒçVÆÃ°¢6öç7BDTdTÅEôÄÄõtTEôäÔU54U2ÒFEFõ6WB‡·ÒÂ°¢ÔD„ÔÅôäÔU54RÀ¢5duôäÔU54RÀ¢…DÔÅôäÔU54P¢ÒÂ7G&–æuFõ7G&–ær“°¢6öç7BDTdTÅEôÔD„ÔÅõDU…Eô”åDTu$D”ôåõô”åE2Òg&VW¦RC†FEFõ6WB‡·ÒÂ°¢&Ö’"À¢&Öò"À¢&Öâ"À¢&×2"À¢&×FW‡B ¢Ò’“°¢ÆWBÔD„ÔÅõDU…Eô”åDTu$D”ôåõô”åE2ÒçVÆÃ°¢6öç7BDTdTÅEô…DÔÅô”åDTu$D”ôåõô”åE2Òg&VW¦RC†FEFõ6WB‡·ÒÂ²&ææ÷FF–öâ×†ÖÂ%Ò’“°¢ÆWB…DÔÅô”åDTu$D”ôåõô”åE2ÒçVÆÃ°¢6öç7BDTdTÅEô5U5DôÕôTÄTÔTåEô„äDÄ”ärÒg&VW¦RC†7&VFR†çVÆÂ’“°¢6öç7B4ôÔÔôåõ5duôäEô…DÔÅôTÄTÔTåE2ÒFEFõ6WB‡·ÒÂ°¢'F—FÆR"À¢'7G–ÆR"À¢&föçB"À¢&"À¢'67&—B ¢Ò“°¢ÆWB%4U%ôÔTD”õE•RÒçVÆÃ°¢6öç7B5Uõ%DTEõ%4U%ôÔTD”õE•U2Ò²&Æ–6F–öâ÷†‡FÖÂ·†ÖÂ"Â'FW‡Bö‡FÖÂ%Ó°¢6öç7BDTdTÅEõ%4U%ôÔTD”õE•RÒ'FW‡Bö‡FÖÂ#°¢ÆWBG&ç6f÷&Ô66TgVæ2ÒçVÆÃ°¢ÆWB4ôäd”rÒçVÆÃ°¢ÆWB5D•dUô4ôäd”rÒçVÆÃ°¢6öç7Bf÷&ÔVÆVÖVçBÒFö7VÖVçBæ7&VFTVÆVÖVçB‚&f÷&Ò"“°¢6öç7B—5&VvW„÷$gVæ7F–öâÒgVæ7F–öâ—5&VvW„÷$gVæ7F–öã"‡FW7EfÇVR’°¢&WGW&âFW7EfÇVR–ç7Fæ6Vöb&VtW‡ÇÂFW7EfÇVR–ç7Fæ6VöbgVæ7F–öã°¢Ó°¢6öç7B÷'6T6öæf–rÒgVæ7F–öâ÷'6T6öæf–s"‚’°¢ÆWB6frÒ&wVÖVçG2æÆVæwF‚âbb&wVÖVçG5³ÒÓÒfö–Bò&wVÖVçG5³Ò¢·Ó°¢–b‚6frÇÂG—Vöb6frÓÒ&ö&¦V7B"’6frÒ·Ó°¢6frÒ6ÆöæRC†6fr“°¢%4U%ôÔTD”õE•RÒ5Uõ%DTEõ%4U%ôÔTD”õE•U2æ–æFW„öb†6frå%4U%ôÔTD”õE•R’ÓÓÒÓòDTdTÅEõ%4U%ôÔTD”õE•R¢6frå%4U%ôÔTD”õE•S°¢G&ç6f÷&Ô66TgVæ2Ò%4U%ôÔTD”õE•RÓÓÒ&Æ–6F–öâ÷†‡FÖÂ·†ÖÂ"ò7G&–æuFõ7G&–ær¢7G&–æuFôÆ÷vW$66S°¢ÄÄõtTEõDu2Ò÷&W6öÇfU6WD÷F–öâ†6frÂ$ÄÄõtTEõDu2"ÂDTdTÅEôÄÄõtTEõDu2Â²G&ç6f÷&Ó¢G&ç6f÷&Ô66TgVæ2Ò“°¢ÄÄõtTEôEE"Ò÷&W6öÇfU6WD÷F–öâ†6frÂ$ÄÄõtTEôEE""ÂDTdTÅEôÄÄõtTEôEE"Â²G&ç6f÷&Ó¢G&ç6f÷&Ô66TgVæ2Ò“°¢ÄÄõtTEôäÔU54U2Ò÷&W6öÇfU6WD÷F–öâ†6frÂ$ÄÄõtTEôäÔU54U2"ÂDTdTÅEôÄÄõtTEôäÔU54U2Â²G&ç6f÷&Ó¢7G&–æuFõ7G&–ærÒ“°¢U$•õ4dUôEE$”%UDU2Ò÷&W6öÇfU6WD÷F–öâ†6frÂ$DEõU$•õ4dUôEE""ÂDTdTÅEõU$•õ4dUôEE$”%UDU2Â°¢G&ç6f÷&Ó¢G&ç6f÷&Ô66TgVæ2À¢&6S¢DTdTÅEõU$•õ4dUôEE$”%UDU0¢Ò“°¢DDõU$•õDu2Ò÷&W6öÇfU6WD÷F–öâ†6frÂ$DEôDDõU$•õDu2"ÂDTdTÅEôDDõU$•õDu2Â°¢G&ç6f÷&Ó¢G&ç6f÷&Ô66TgVæ2À¢&6S¢DTdTÅEôDDõU$•õDu0¢Ò“°¢dõ$$”Eô4ôåDTåE2Ò÷&W6öÇfU6WD÷F–öâ†6frÂ$dõ$$”Eô4ôåDTåE2"ÂDTdTÅEôdõ$$”Eô4ôåDTåE2Â²G&ç6f÷&Ó¢G&ç6f÷&Ô66TgVæ2Ò“°¢dõ$$”EõDu2Ò÷&W6öÇfU6WD÷F–öâ†6frÂ$dõ$$”EõDu2"Â7&VFR†çVÆÂ’Â²G&ç6f÷&Ó¢G&ç6f÷&Ô66TgVæ2Ò“°¢dõ$$”EôEE"Ò÷&W6öÇfU6WD÷F–öâ†6frÂ$dõ$$”EôEE""Â7&VFR†çVÆÂ’Â²G&ç6f÷&Ó¢G&ç6f÷&Ô66TgVæ2Ò“°¢U4Uõ$ôd”ÄU2Òö&¦V7D†4÷vå&÷W'G’†6frÂ%U4Uõ$ôd”ÄU2"’ò6fråU4Uõ$ôd”ÄU2bbG—Vöb6fråU4Uõ$ôd”ÄU2ÓÓÒ&ö&¦V7B"ò6ÆöæRC†6fråU4Uõ$ôd”ÄU2’¢6fråU4Uõ$ôd”ÄU2¢fÇ6S°¢ÄÄõuô$”ôEE"Ò6fräÄÄõuô$”ôEE"ÓÒfÇ6S°¢ÄÄõuôDDôEE"Ò6fräÄÄõuôDDôEE"ÓÒfÇ6S°¢ÄÄõuõTä´äõtåõ$õDô4ôÅ2Ò6fräÄÄõuõTä´äõtåõ$õDô4ôÅ2ÇÂfÇ6S°¢ÄÄõuõ4TÄeô4Äõ4Uô”åôEE"Ò6fräÄÄõuõ4TÄeô4Äõ4Uô”åôEE"ÓÒfÇ6S°¢4dUôdõ%õDTÕÄDU2Ò6frå4dUôdõ%õDTÕÄDU2ÇÂfÇ6S°¢4dUôdõ%õ„ÔÂÒ6frå4dUôdõ%õ„ÔÂÓÒfÇ6S°¢t„ôÄUôDô5TÔTåBÒ6fråt„ôÄUôDô5TÔTåBÇÂfÇ6S°¢$UEU$åôDôÒÒ6frå$UEU$åôDôÒÇÂfÇ6S°¢$UEU$åôDôÕôe$tÔTåBÒ6frå$UEU$åôDôÕôe$tÔTåBÇÂfÇ6S°¢$UEU$åõE%U5DTEõE•RÒ6frå$UEU$åõE%U5DTEõE•RÇÂfÇ6S°¢dõ$4Uô$ôE’Ò6frädõ$4Uô$ôE’ÇÂfÇ6S°¢4ä•D•¤UôDôÒÒ6frå4ä•D•¤UôDôÒÓÒfÇ6S°¢4ä•D•¤UôäÔTEõ$õ2Ò6frå4ä•D•¤UôäÔTEõ$õ2ÇÂfÇ6S°¢´TUô4ôåDTåBÒ6frä´TUô4ôåDTåBÓÒfÇ6S°¢”åõÄ4RÒ6frä”åõÄ4RÇÂfÇ6S°¢•5ôÄÄõtTEõU$’CÒ—5&VvW‚†6fräÄÄõtTEõU$•õ$TtU…’ò6fräÄÄõtTEõU$•õ$TtU…¢•5ôÄÄõtTEõU$“°¢äÔU54RÒG—Vöb6frääÔU54RÓÓÒ'7G&–ær"ò6frääÔU54R¢…DÔÅôäÔU54S°¢ÔD„ÔÅõDU…Eô”åDTu$D”ôåõô”åE2Ò÷&W6öÇfTö&¦V7D÷F–öâ†6frÂ$ÔD„ÔÅõDU…Eô”åDTu$D”ôåõô”åE2"ÂDTdTÅEôÔD„ÔÅõDU…Eô”åDTu$D”ôåõô”åE2“°¢…DÔÅô”åDTu$D”ôåõô”åE2Ò÷&W6öÇfTö&¦V7D÷F–öâ†6frÂ$…DÔÅô”åDTu$D”ôåõô”åE2"ÂDTdTÅEô…DÔÅô”åDTu$D”ôåõô”åE2“°¢6öç7B7W7FöÔVÆVÖVçD†æFÆ–ærÒ÷&W6öÇfTö&¦V7D÷F–öâ†6frÂ$5U5DôÕôTÄTÔTåEô„äDÄ”är"ÂDTdTÅEô5U5DôÕôTÄTÔTåEô„äDÄ”är“°¢5U5DôÕôTÄTÔTåEô„äDÄ”ärÒ7&VFR†çVÆÂ“°¢–b†ö&¦V7D†4÷vå&÷W'G’†7W7FöÔVÆVÖVçD†æFÆ–ærÂ'FtæÖT6†V6²"’bb—5&VvW„÷$gVæ7F–öâ†7W7FöÔVÆVÖVçD†æFÆ–ærçFtæÖT6†V6²’’5U5DôÕôTÄTÔTåEô„äDÄ”ärçFtæÖT6†V6²Ò7W7FöÔVÆVÖVçD†æFÆ–ærçFtæÖT6†V6³°¢–b†ö&¦V7D†4÷vå&÷W'G’†7W7FöÔVÆVÖVçD†æFÆ–ærÂ&GG&–'WFTæÖT6†V6²"’bb—5&VvW„÷$gVæ7F–öâ†7W7FöÔVÆVÖVçD†æFÆ–æræGG&–'WFTæÖT6†V6²’’5U5DôÕôTÄTÔTåEô„äDÄ”äræGG&–'WFTæÖT6†V6²Ò7W7FöÔVÆVÖVçD†æFÆ–æræGG&–'WFTæÖT6†V6³°¢–b†ö&¦V7D†4÷vå&÷W'G’†7W7FöÔVÆVÖVçD†æFÆ–ærÂ&ÆÆ÷t7W7FöÖ—¦VD'V–ÇD–äVÆVÖVçG2"’bbG—Vöb7W7FöÔVÆVÖVçD†æFÆ–æræÆÆ÷t7W7FöÖ—¦VD'V–ÇD–äVÆVÖVçG2ÓÓÒ&&ööÆVâ"’5U5DôÕôTÄTÔTåEô„äDÄ”äræÆÆ÷t7W7FöÖ—¦VD'V–ÇD–äVÆVÖVçG2Ò7W7FöÔVÆVÖVçD†æFÆ–æræÆÆ÷t7W7FöÖ—¦VD'V–ÇD–äVÆVÖVçG3°¢6VÂ„5U5DôÕôTÄTÔTåEô„äDÄ”är“°¢–b…4dUôdõ%õDTÕÄDU2’ÄÄõuôDDôEE"ÒfÇ6S°¢–b…$UEU$åôDôÕôe$tÔTåB’$UEU$åôDôÒÒG'VS°¢–b…U4Uõ$ôd”ÄU2’°¢–b‚†ö&¦V7D†4÷vå&÷W'G’†6frÂ$ÄÄõtTEõDu2"’ÇÂö&¦V7D†4÷vå&÷W'G’†6frÂ$ÄÄõtTEôEE""’’bbG—Vöb6öç6öÆRÓÒ'VæFVf–æVB"bbG—Vöb6öç6öÆRçv&âÓÓÒ&gVæ7F–öâ"’6öç6öÆRçv&â‚$DôÕW&–g“¢U4Uõ$ôd”ÄU2÷fW'&–FW2ÄÄõtTEõDu2æBÄÄõtTEôEE"âFòæ÷BW6RF†W6R÷F–öç2FövWF†W"â"“°¢ÄÄõtTEõDu2ÒFEFõ6WB‡·ÒÂFW‡B“°¢ÄÄõtTEôEE"Ò7&VFR†çVÆÂ“°¢–b…U4Uõ$ôd”ÄU2æ‡FÖÂÓÓÒG'VR’°¢FEFõ6WB„ÄÄõtTEõDu2Â‡FÖÂC“°¢FEFõ6WB„ÄÄõtTEôEE"Â‡FÖÂ“°¢Ð¢–b…U4Uõ$ôd”ÄU2ç7frÓÓÒG'VR’°¢FEFõ6WB„ÄÄõtTEõDu2Â7frC“°¢FEFõ6WB„ÄÄõtTEôEE"Â7fr“°¢FEFõ6WB„ÄÄõtTEôEE"Â†ÖÂ“°¢Ð¢–b…U4Uõ$ôd”ÄU2ç7ftf–ÇFW'2ÓÓÒG'VR’°¢FEFõ6WB„ÄÄõtTEõDu2Â7ftf–ÇFW'2“°¢FEFõ6WB„ÄÄõtTEôEE"Â7fr“°¢FEFõ6WB„ÄÄõtTEôEE"Â†ÖÂ“°¢Ð¢–b…U4Uõ$ôd”ÄU2æÖF„ÖÂÓÓÒG'VR’°¢FEFõ6WB„ÄÄõtTEõDu2ÂÖF„ÖÂC“°¢FEFõ6WB„ÄÄõtTEôEE"ÂÖF„ÖÂ“°¢FEFõ6WB„ÄÄõtTEôEE"Â†ÖÂ“°¢Ð¢Ð¢W‡G&Ft6†V6²ÒçVÆÃ°¢W‡G&GG$6†V6²ÒçVÆÃ°¢–b†ö&¦V7D†4÷vå&÷W'G’†6frÂ$DEõDu2"’’°¢–b‡G—Vöb6fräDEõDu2ÓÓÒ&gVæ7F–öâ"’W‡G&Ft6†V6²Ò6fräDEõDu3°¢VÇ6R–b†'&”—4'&’†6fräDEõDu2’’°¢–b„ÄÄõtTEõDu2ÓÓÒDTdTÅEôÄÄõtTEõDu2’ÄÄõtTEõDu2Ò6ÆöæU6WB„ÄÄõtTEõDu2“°¢FEFõ6WB„ÄÄõtTEõDu2Â6fräDEõDu2ÂG&ç6f÷&Ô66TgVæ2“°¢Ð¢Ð¢–b†ö&¦V7D†4÷vå&÷W'G’†6frÂ$DEôEE""’’°¢–b‡G—Vöb6fräDEôEE"ÓÓÒ&gVæ7F–öâ"’W‡G&GG$6†V6²Ò6fräDEôEE#°¢VÇ6R–b†'&”—4'&’†6fräDEôEE"’’°¢–b„ÄÄõtTEôEE"ÓÓÒDTdTÅEôÄÄõtTEôEE"’ÄÄõtTEôEE"Ò6ÆöæU6WB„ÄÄõtTEôEE"“°¢FEFõ6WB„ÄÄõtTEôEE"Â6fräDEôEE"ÂG&ç6f÷&Ô66TgVæ2“°¢Ð¢Ð¢–b†ö&¦V7D†4÷vå&÷W'G’†6frÂ$DEôdõ$$”Eô4ôåDTåE2"’bb'&”—4'&’†6fräDEôdõ$$”Eô4ôåDTåE2’’°¢–b„dõ$$”Eô4ôåDTåE2ÓÓÒDTdTÅEôdõ$$”Eô4ôåDTåE2’dõ$$”Eô4ôåDTåE2Ò6ÆöæU6WB„dõ$$”Eô4ôåDTåE2“°¢FEFõ6WB„dõ$$”Eô4ôåDTåE2Â6fräDEôdõ$$”Eô4ôåDTåE2ÂG&ç6f÷&Ô66TgVæ2“°¢Ð¢–b„´TUô4ôåDTåB’ÄÄõtTEõDu5²"7FW‡B%ÒÒG'VS°¢–b…t„ôÄUôDô5TÔTåB’FEFõ6WB„ÄÄõtTEõDu2Â°¢&‡FÖÂ"À¢&†VB"À¢&&öG’ ¢Ò“°¢–b„ÄÄõtTEõDu2çF&ÆR’°¢ÄÄõtTEõDu2çF&öG’ÒG'VS°¢FVÆWFRdõ$$”EõDu2çF&öG“°¢Ð¢–b†6fråE%U5DTEõE•U5õôÄ”5’’°¢–b‡G—Vöb6fråE%U5DTEõE•U5õôÄ”5’æ7&VFT…DÔÂÓÒ&gVæ7F–öâ"’F‡&÷rG—TW'&÷$7&VFR‚uE%U5DTEõE•U5õôÄ”5’6öæf–wW&F–öâ÷F–öâ×W7B&÷f–FR&7&VFT…DÔÂ"†öö²âr“°¢–b‡G—Vöb6fråE%U5DTEõE•U5õôÄ”5’æ7&VFU67&—EU$ÂÓÒ&gVæ7F–öâ"’F‡&÷rG—TW'&÷$7&VFR‚uE%U5DTEõE•U5õôÄ”5’6öæf–wW&F–öâ÷F–öâ×W7B&÷f–FR&7&VFU67&—EU$Â"†öö²âr“°¢6öç7B&Wf–÷W5G'W7FVEG—W5öÆ–7’ÒG'W7FVEG—W5öÆ–7“°¢G'W7FVEG—W5öÆ–7’Ò6fråE%U5DTEõE•U5õôÄ”5“°¢G'’°¢V×G”…DÔÂÒö7&VFUG'W7FVD…DÔÂ‚""“°¢Ò6F6‚†W'&÷"’°¢G'W7FVEG—W5öÆ–7’Ò&Wf–÷W5G'W7FVEG—W5öÆ–7“°¢F‡&÷rW'&÷#°¢Ð¢ÒVÇ6R–b†6fråE%U5DTEõE•U5õôÄ”5’ÓÓÒçVÆÂ’°¢G'W7FVEG—W5öÆ–7’Òfö–B°¢V×G”…DÔÂÒ"#°¢ÒVÇ6R°¢–b‡G'W7FVEG—W5öÆ–7’ÓÓÒfö–B’G'W7FVEG—W5öÆ–7’ÒövWDFVfVÇEG'W7FVEG—W5öÆ–7’‚“°¢–b‡G'W7FVEG—W5öÆ–7’bbG—VöbV×G”…DÔÂÓÓÒ'7G&–ær"’V×G”…DÔÂÒö7&VFUG'W7FVD…DÔÂ‚""“°¢Ð¢4ôäd”rÒg&VW¦RC†6fr“°¢Ó°¢6öç7BÄÅõ5duõDu2ÒFEFõ6WB‡·ÒÂ°¢ââç7frCÀ¢ââç7ftf–ÇFW'2À¢ââç7ftF—6ÆÆ÷vV@¢Ò“°¢6öç7BÄÅôÔD„ÔÅõDu2ÒFEFõ6WB‡·ÒÂ²ââæÖF„ÖÂCÂââæÖF„ÖÄF—6ÆÆ÷vVEÒ“°¢6öç7Bö6†V6µ7ftæÖW76RÒgVæ7F–öâö6†V6µ7ftæÖW76S"‡FtæÖRÂ&VçDæÖW76RÂ&VçEFtæÖR’°¢–b‡&VçDæÖW76RÓÓÒ…DÔÅôäÔU54R’&WGW&âFtæÖRÓÓÒ'7fr#°¢–b‡&VçDæÖW76RÓÓÒÔD„ÔÅôäÔU54R’&WGW&âFtæÖRÓÓÒ'7fr"bb‡&VçEFtæÖRÓÓÒ&ææ÷FF–öâ×†ÖÂ"ÇÂÔD„ÔÅõDU…Eô”åDTu$D”ôåõô”åE5·&VçEFtæÖUÒ“°¢&WGW&â&ööÆVâ„ÄÅõ5duõDu5·FtæÖUÒ“°¢Ó°¢6öç7Bö6†V6´ÖF„ÖÄæÖW76RÒgVæ7F–öâö6†V6´ÖF„ÖÄæÖW76S"‡FtæÖRÂ&VçDæÖW76RÂ&VçEFtæÖR’°¢–b‡&VçDæÖW76RÓÓÒ…DÔÅôäÔU54R’&WGW&âFtæÖRÓÓÒ&ÖF‚#°¢–b‡&VçDæÖW76RÓÓÒ5duôäÔU54R’&WGW&âFtæÖRÓÓÒ&ÖF‚"bb…DÔÅô”åDTu$D”ôåõô”åE5·&VçEFtæÖUÓ°¢&WGW&â&ööÆVâ„ÄÅôÔD„ÔÅõDu5·FtæÖUÒ“°¢Ó°¢6öç7Bö6†V6´‡FÖÄæÖW76RÒgVæ7F–öâö6†V6´‡FÖÄæÖW76S"‡FtæÖRÂ&VçDæÖW76RÂ&VçEFtæÖR’°¢–b‡&VçDæÖW76RÓÓÒ5duôäÔU54Rbb…DÔÅô”åDTu$D”ôåõô”åE5·&VçEFtæÖUÒ’&WGW&âfÇ6S°¢–b‡&VçDæÖW76RÓÓÒÔD„ÔÅôäÔU54RbbÔD„ÔÅõDU…Eô”åDTu$D”ôåõô”åE5·&VçEFtæÖUÒ’&WGW&âfÇ6S°¢&WGW&âÄÅôÔD„ÔÅõDu5·FtæÖUÒbb„4ôÔÔôåõ5duôäEô…DÔÅôTÄTÔTåE5·FtæÖUÒÇÂÄÅõ5duõDu5·FtæÖUÒ“°¢Ó°¢6öç7Bö6†V6µfÆ–DæÖW76RÒgVæ7F–öâö6†V6µfÆ–DæÖW76S"†VÆVÖVçB’°¢6öç7BVÆVÖVçDæÖW76RÒ÷&VDæÖW76UU$’†VÆVÖVçB“°¢6öç7BFtæÖRÒ7G&–æuFôÆ÷vW$66R…÷&VDæöFTæÖR†VÆVÖVçB’“°¢6öç7B&VçDæöFRÒvWE&VçDæöFR†VÆVÖVçB“°¢ÆWB&VçDæÖW76RÒäÔU54S°¢ÆWB&VçEFtæÖRÒ'FV×ÆFR#°¢–b‡&VçDæöFRbb÷&VDæöFUG—R‡&VçDæöFR’ÓÓÒäôDUõE•RæVÆVÖVçB’°¢&VçDæÖW76RÒ÷&VDæÖW76UU$’‡&VçDæöFR“°¢&VçEFtæÖRÒ7G&–æuFôÆ÷vW$66R…÷&VDæöFTæÖR‡&VçDæöFR’“°¢Ð¢–b‚ÄÄõtTEôäÔU54U5¶VÆVÖVçDæÖW76UÒ’&WGW&âfÇ6S°¢–b†VÆVÖVçDæÖW76RÓÓÒ5duôäÔU54R’&WGW&âö6†V6µ7ftæÖW76R‡FtæÖRÂ&VçDæÖW76RÂ&VçEFtæÖR“°¢–b†VÆVÖVçDæÖW76RÓÓÒÔD„ÔÅôäÔU54R’&WGW&âö6†V6´ÖF„ÖÄæÖW76R‡FtæÖRÂ&VçDæÖW76RÂ&VçEFtæÖR“°¢–b†VÆVÖVçDæÖW76RÓÓÒ…DÔÅôäÔU54R’&WGW&âö6†V6´‡FÖÄæÖW76R‡FtæÖRÂ&VçDæÖW76RÂ&VçEFtæÖR“°¢&WGW&â%4U%ôÔTD”õE•RÓÓÒ&Æ–6F–öâ÷†‡FÖÂ·†ÖÂ#°¢Ó°¢6öç7Böf÷&6U&VÖ÷fRÒgVæ7F–öâöf÷&6U&VÖ÷fS"†æöFR’°¢'&•W6‚„DôÕW&–g’ç&VÖ÷fVBÂ²VÆVÖVçC¢æöFRÒ“°¢–åÆ6UG&VRçVæÖ&µf—6—FVB†æöFR“°¢6öç7B&VçDæöFRÒæöFRòvWE&VçDæöFR†æöFR’¢çVÆÃ°¢–b‚&VçDæöFR’F‡&÷rG—TW'&÷$7&VFR‚&æöFR6VÆV7FVBf÷"&VÖ÷fÂ6÷VÆBæ÷B&RFWF6†VBg&öÒ—G2G&VRæB6ææ÷B&R6fVÇ’&WGW&æVC²&VgW6–ærFò6æ—F—¦R–âÆ6R"“°¢&VÖ÷fT6†–ÆB‡&VçDæöFRÂæöFR“°¢Ó°¢6öç7B÷7G&—GG&–'WFTæöFRÒgVæ7F–öâ÷7G&—GG&–'WFTæöFS"†VÆVÖVçBÂGG&–'WFRÂæÖS"’°¢G'’°¢&VÖ÷fTGG&–'WFTæöFR†VÆVÖVçBÂGG&–'WFR“°¢Ò6F6‚…ò’°¢G'’°¢VÆVÖVçBç&VÖ÷fTGG&–'WFR†æÖS"“°¢Ò6F6‚…ó"’°¢Ð¢Ð¢Ó°¢6öç7B÷&VÖ÷fTGG&–'WFRÒgVæ7F–öâ÷&VÖ÷fTGG&–'WFS"†æÖS"ÂVÆVÖVçBÂGG"’°¢–b‚GG"’G'’°¢GG"ÒVÆVÖVçBævWDGG&–'WFTæöFR†æÖS"“°¢Ò6F6‚…ò’°¢GG"ÒçVÆÃ°¢Ð¢'&•W6‚„DôÕW&–g’ç&VÖ÷fVBÂ°¢GG&–'WFS¢GG"ÇÂçVÆÂÀ¢g&öÓ¢VÆVÖVç@¢Ò“°¢–b†GG"’÷7G&—GG&–'WFTæöFR†VÆVÖVçBÂGG"ÂæÖS"“°¢VÇ6RG'’°¢VÆVÖVçBç&VÖ÷fTGG&–'WFR†æÖS"“°¢Ò6F6‚…ò’°¢Ð¢–b†æÖS"ÓÓÒ&—2"’°¢–b…$UEU$åôDôÒÇÂ$UEU$åôDôÕôe$tÔTåB’G'’°¢öf÷&6U&VÖ÷fR†VÆVÖVçB“°¢Ò6F6‚…ò’°¢Ð¢VÇ6RG'’°¢VÆVÖVçBç6WDGG&–'WFR†æÖS"Â""“°¢Ò6F6‚…ò’°¢Ð¢Ð¢Ó°¢6öç7Bö—5F6„Æ–æ¶vTGG&–'WFRÒgVæ7F–öâö—5F6„Æ–æ¶vTGG&–'WFS"†Æ4æÖRÂÆ5Fr’°¢–b‚4dUôdõ%õ„ÔÂ’&WGW&âfÇ6S°¢–b†Æ4æÖRÓÓÒ'F6‡7&2"’&WGW&âG'VS°¢&WGW&âÆ4æÖRÓÓÒ&f÷""bbÆ5FrÓÒ&Æ&VÂ"bbÆ5FrÓÒ&÷WGWB#°¢Ó°¢6öç7B–åÆ6UG&VRÒ7&VFT–åÆ6U6æ—F—¦W"‡°¢vWDGG&–'WFW2À¢vWD6†–ÆDæöFW2À¢vWE&VçDæöFRÀ¢vWE6†F÷u&ö÷BÀ¢&VÖ÷fT6†–ÆBÀ¢×WFF–öäö'6W'fW"À¢&VDæöFUG—S¢÷&VDæöFUG—RÀ¢&VDæöFTæÖS¢÷&VDæöFTæÖRÀ¢—4Fö7VÖVçDg&vÖVçC¢‡fÇVR’Óâö—4Fö7VÖVçDg&vÖVçB‡fÇVR’À¢7G&—GG&–'WFTæöFS¢÷7G&—GG&–'WFTæöFRÀ¢—5F6„Æ–æ¶vTGG&–'WFS¢ö—5F6„Æ–æ¶vTGG&–'WFRÀ¢G&ç6f÷&Ô66S¢†æÖS"’ÓâG&ç6f÷&Ô66TgVæ2†æÖS"’À¢—4ÆÆ÷vVDGG&–'WFS¢†æÖS"’Óâ&ööÆVâ„ÄÄõtTEôEE%·G&ç6f÷&Ô66TgVæ2†æÖS"•Ò’À¢—56fTf÷%†ÖÃ¢‚’Óâ4dUôdõ%õ„ÔÂÀ¢vWE&VÖ÷fVC¢‚’ÓâDôÕW&–g’ç&VÖ÷fVBÀ¢7&VFTæöFT—FW&F÷#¢‡&ö÷B’Óâö7&VFTæöFT—FW&F÷"‡&ö÷B’À¢6æ—F—¦TæöFR†æöFRÂ&ö÷B’°¢÷6æ—F—¦TæöFR†æöFRÂ&ö÷B“°¢ÒÀ¢'Vå6†F÷tæöFT†öö·2†æöFR’°¢öW†V7WFT†öö·2††öö·2çWöå6æ—F—¦U6†F÷tæöFRÂæöFRÂçVÆÂ“°¢Ð¢Ò“°¢6öç7B÷&VÖ÷fTf÷&6T&öG”Ö&¶W"ÒgVæ7F–öâ÷&VÖ÷fTf÷&6T&öG”Ö&¶W#"†&öG’’°¢6öç7BÖ&¶W"ÒvWD6†–ÆDæöFW2†&öG’•³Ó°¢–b†Ö&¶W"bb7G&–æuFôÆ÷vW$66R…÷&VDæöFTæÖR†Ö&¶W"’’ÓÓÒ'&VÖ÷fR"’öf÷&6U&VÖ÷fR†Ö&¶W"“°¢Ó°¢6öç7Bö–æ—DFö7VÖVçBÒgVæ7F–öâö–æ—DFö7VÖVçC"†F—'G’’°¢ÆWBFö2ÒçVÆÃ°¢ÆWBÆVF–æuv†—FW76RÒçVÆÃ°¢–b„dõ$4Uô$ôE’’F—'G’Ò#Ç&VÖ÷fSãÂ÷&VÖ÷fSâ"²F—'G“°¢VÇ6R°¢6öç7BÖF6†W2Ò7G&–ætÖF6‚†F—'G’ÂÄTD”äuõt„•DU54R“°¢ÆVF–æuv†—FW76RÒÖF6†W2bbÖF6†W5³Ó°¢Ð¢–b…%4U%ôÔTD”õE•RÓÓÒ&Æ–6F–öâ÷†‡FÖÂ·†ÖÂ"bbäÔU54RÓÓÒ…DÔÅôäÔU54R’F—'G’ÒsÆ‡FÖÂ†ÖÆç3Ò&‡GG¢ò÷wwrçs2æ÷&ró““’÷†‡FÖÂ#ãÆ†VCãÂö†VCãÆ&öG“âr²F—'G’²#Âö&öG“ãÂö‡FÖÃâ#°¢6öç7BF—'G•–ÆöBÒG'W7FVEG—W5öÆ–7’òö7&VFUG'W7FVD…DÔÂ†F—'G’’¢F—'G“°¢–b„äÔU54RÓÓÒ…DÔÅôäÔU54R’G'’°¢Fö2ÒæWrDôÕ'6W"‚’ç'6Tg&öÕ7G&–ær†F—'G•–ÆöBÂ%4U%ôÔTD”õE•R“°¢Ò6F6‚…ò’°¢Ð¢–b‚Fö2ÇÂFö2æFö7VÖVçDVÆVÖVçB’°¢Fö2Ò–×ÆVÖVçFF–öâæ7&VFTFö7VÖVçB„äÔU54RÂ'FV×ÆFR"ÂçVÆÂ“°¢G'’°¢Fö2æFö7VÖVçDVÆVÖVçBæ–ææW$…DÔÂÒF—'G•–ÆöC°¢Ò6F6‚…ò’°¢Ð¢Ð¢6öç7B&öG’ÒFö2æ&öG’ÇÂFö2æFö7VÖVçDVÆVÖVçC°¢–b„dõ$4Uô$ôE’’÷&VÖ÷fTf÷&6T&öG”Ö&¶W"†&öG’“°¢–b†F—'G’bbÆVF–æuv†—FW76R’&öG’æ–ç6W'D&Vf÷&R†Fö7VÖVçBæ7&VFUFW‡DæöFR†ÆVF–æuv†—FW76R’Â&öG’æ6†–ÆDæöFW5³ÒÇÂçVÆÂ“°¢–b„äÔU54RÓÓÒ…DÔÅôäÔU54R’&WGW&âvWDVÆVÖVçG4'•FtæÖRæ6ÆÂ†Fö2Ât„ôÄUôDô5TÔTåBò&‡FÖÂ"¢&&öG’"•³Ó°¢&WGW&ât„ôÄUôDô5TÔTåBòFö2æFö7VÖVçDVÆVÖVçB¢&öG“°¢Ó°¢6öç7Bö7&VFTæöFT—FW&F÷"ÒgVæ7F–öâö7&VFTæöFT—FW&F÷#"‡&ö÷B’°¢ÆWB6†&7FW$FFöæÇ’Ò&wVÖVçG2æÆVæwF‚âbb&wVÖVçG5³ÒÓÒfö–Bò&wVÖVçG5³Ò¢fÇ6S°¢6öç7BFö2ÒvWD÷væW$Fö7VÖVçBòvWD÷væW$Fö7VÖVçB‡&ö÷B’¢&ö÷Bæ÷væW$Fö7VÖVçC°¢&WGW&â7&VFTæöFT—FW&F÷"æ6ÆÂ†Fö2ÇÂ&ö÷BÂ&ö÷BÂ†6†&7FW$FFöæÇ’ò¢æöFTf–ÇFW"å4„õuôTÄTÔTåB’ÂæöFTf–ÇFW"å4„õuô4ôÔÔTåBÂæöFTf–ÇFW"å4„õuõDU…BÂæöFTf–ÇFW"å4„õuõ$ô4U54”äuô”å5E%T5D”ôâÂæöFTf–ÇFW"å4„õuô4DDõ4T5D”ôâÂçVÆÂ“°¢Ó°¢6öç7B÷7G&—FV×ÆFTW‡&W76–öç2ÒgVæ7F–öâ÷7G&—FV×ÆFTW‡&W76–öç3"‡fÇVR’°¢fÇVRÒ7G&–æu&WÆ6R‡fÇVRÂÕU5D4„UôU…"CÂ""“°¢fÇVRÒ7G&–æu&WÆ6R‡fÇVRÂU$%ôU…"CÂ""“°¢fÇVRÒ7G&–æu&WÆ6R‡fÇVRÂDÕÄ•EôU…"CÂ""“°¢&WGW&âfÇVS°¢Ó°¢6öç7B÷67'V%FV×ÆFTW‡&W76–öç3"ÒgVæ7F–öâ÷67'V%FV×ÆFTW‡&W76–öç2†æöFR’°¢f"öæöFRGVW'•6VÆV7F÷$Ã°¢÷67'V$÷vä6†&7FW$FF†æöFR“°¢6öç7BFV×ÆFW2Ò…öæöFRGVW'•6VÆV7F÷$ÂÒæöFRçVW'•6VÆV7F÷$ÆÂ’ÓÓÒçVÆÂÇÂöæöFRGVW'•6VÆV7F÷$ÂÓÓÒfö–Bòfö–B¢öæöFRGVW'•6VÆV7F÷$Âæ6ÆÂ†æöFRÂ'FV×ÆFR"“°¢–b‡FV×ÆFW2’'&”f÷$V6‚‡FV×ÆFW2Â‡F×Â’Óâ°¢–b…ö—4Fö7VÖVçDg&vÖVçB‡F×Âæ6öçFVçB’’÷67'V%FV×ÆFTW‡&W76–öç3"‡F×Âæ6öçFVçB“°¢Ò“°¢Ó°¢6öç7BD$ÄUõ5E%T5EU$RÒ'F&ÆRÇF&öG’ÇF†VBÇFfö÷BÇG"Æ6öÆw&÷W#°¢6öç7BD$ÄUõ$Tõ$DU$”äuõ%E2Ò&6F–öâ6F–öâÆ6F–öâ6öÂÆ6F–öâ6öÆw&÷WÆ6F–öâF&öG’Æ6F–öâFBÆ6F–öâFfö÷BÆ6F–öâF‚Æ6F–öâF†VBÆ6F–öâG"ÇFB6F–öâÇFB6öÂÇFB6öÆw&÷WÇFBF&öG’ÇFBFBÇFBFfö÷BÇFBF‚ÇFBF†VBÇFBG"ÇF‚6F–öâÇF‚6öÂÇF‚6öÆw&÷WÇF‚F&öG’ÇF‚FBÇF‚Ffö÷BÇF‚F‚ÇF‚F†VBÇF‚G"#°¢6öç7BD$ÄUô4ôåDTåBÒFEFõ6WB‡·ÒÂ°¢&6F–öâ"À¢&6öÆw&÷W"À¢&6öÂ"À¢'F†VB"À¢'F&öG’"À¢'Ffö÷B"À¢'G""À¢'FB"À¢'F‚"À¢'7G–ÆR"À¢'67&—B"À¢'FV×ÆFR ¢Ò“°¢6öç7Böf÷7FW%F&ÆT6öçFVçBÒgVæ7F–öâöf÷7FW%F&ÆT6öçFVçC"‡&ö÷B’°¢f"÷&ö÷BGVW'•6VÆV7F÷$Ã°¢–b…%4U%ôÔTD”õE•RÓÓÒ&Æ–6F–öâ÷†‡FÖÂ·†ÖÂ"’&WGW&ã°¢6öç7B7G'V7GW&W2Ò…÷&ö÷BGVW'•6VÆV7F÷$ÂÒ&ö÷BçVW'•6VÆV7F÷$ÆÂ’ÓÓÒçVÆÂÇÂ÷&ö÷BGVW'•6VÆV7F÷$ÂÓÓÒfö–Bòfö–B¢÷&ö÷BGVW'•6VÆV7F÷$Âæ6ÆÂ‡&ö÷BÂD$ÄUõ5E%T5EU$R“°¢–b‚7G'V7GW&W2ÇÂ7G'V7GW&W2æÆVæwF‚ÓÓÒ’&WGW&ã°¢'&”f÷$V6‚‡7G'V7GW&W2Â‡7G'V7GW&R’Óâ°¢'&”f÷$V6‚†'&•6Æ–6R†vWD6†–ÆDæöFW2‡7G'V7GW&R’’Â†6†–ÆB’Óâ°¢6öç7BæöFUG—RÒ÷&VDæöFUG—R†6†–ÆB“°¢–b‚†æöFUG—RÓÓÒäôDUõE•RçFW‡Bò&VtW‡FW7B„äôåõt„•DU54RÂ6†–ÆBæFF’¢æöFUG—RÓÓÒäôDUõE•RæVÆVÖVçBbbD$ÄUô4ôåDTåE·7G&–æuFôÆ÷vW$66R…÷&VDæöFTæÖR†6†–ÆB’•Ò’’&WGW&ã°¢ÆWBF&ÆRÒ7G'V7GW&S°¢v†–ÆR‡F&ÆRbb7G&–æuFôÆ÷vW$66R…÷&VDæöFTæÖR‡F&ÆR’’ÓÒ'F&ÆR"’F&ÆRÒF&ÆRÓÓÒ&ö÷BòçVÆÂ¢vWE&VçDæöFR‡F&ÆR“°¢6öç7BF&ÆU&VçBÒF&ÆRbbF&ÆRÓÒ&ö÷BòvWE&VçDæöFR‡F&ÆR’¢çVÆÃ°¢–b‡F&ÆU&VçB’G'’°¢F&ÆU&VçBæ–ç6W'D&Vf÷&R†6†–ÆBÂF&ÆR“°¢Ò6F6‚…ò’°¢Ð¢Ò“°¢Ò“°¢Ó°¢6öç7B÷F&ÆU'E&V÷&FW'2ÒgVæ7F–öâ÷F&ÆU'E&V÷&FW'3"‡&ö÷B’°¢f"÷&ö÷BGVW'•6VÆV7F÷$Ã#°¢–b…%4U%ôÔTD”õE•RÓÓÒ&Æ–6F–öâ÷†‡FÖÂ·†ÖÂ"’&WGW&âfÇ6S°¢6öç7B'G2Ò…÷&ö÷BGVW'•6VÆV7F÷$Ã"Ò&ö÷BçVW'•6VÆV7F÷$ÆÂ’ÓÓÒçVÆÂÇÂ÷&ö÷BGVW'•6VÆV7F÷$Ã"ÓÓÒfö–Bòfö–B¢÷&ö÷BGVW'•6VÆV7F÷$Ã"æ6ÆÂ‡&ö÷BÂD$ÄUõ$Tõ$DU$”äuõ%E2“°¢–b‚'G2ÇÂ'G2æÆVæwF‚ÓÓÒ’&WGW&âfÇ6S°¢ÆWB&V÷&FW'2ÒfÇ6S°¢'&”f÷$V6‚‡'G2Â‡'B’Óâ°¢–b‡&V÷&FW'2’&WGW&ã°¢6öç7B&VçBÒvWE&VçDæöFR‡'B“°¢6öç7BæV&W7BÒ&VçBbb÷&VDæöFUG—R‡&VçB’ÓÓÒäôDUõE•RæVÆVÖVçBò6Æ÷6W7B‡&VçBÂ'F&ÆRÆ6F–öâÇFBÇF‚"’¢çVÆÃ°¢–b†æV&W7Bbb7G&–æuFôÆ÷vW$66R…÷&VDæöFTæÖR†æV&W7B’’ÓÒ'F&ÆR"’&V÷&FW'2ÒG'VS°¢Ò“°¢&WGW&â&V÷&FW'3°¢Ó°¢6öç7BÔ$´U%õD”Åô4„%2Ò'·ÒRCÂ#°¢6öç7BÔ$´U%ô„TEô4„%2Ò'·ÒSâ#°¢6öç7BöÖ”f÷&ÔÖ&¶W"ÒgVæ7F–öâöÖ”f÷&ÔÖ&¶W#"‡G&–Æ–ærÂÆVF–ær’°¢&WGW&â7G&–æt–æFW„öb‡G&–Æ–ærÂ'²"’ÓÒÓbb7G&–æt–æFW„öb†ÆVF–ærÂ'²"’ÓÒÓÇÂ7G&–æt–æFW„öb‡G&–Æ–ærÂ'Ò"’ÓÒÓbb7G&–æt–æFW„öb†ÆVF–ærÂ'Ò"’ÓÒÓÇÂ7G&–æt–æFW„öb‡G&–Æ–ærÂ"B"’ÓÒÓbb7G&–æt–æFW„öb†ÆVF–ærÂ'²"’ÓÒÓÇÂ7G&–æt–æFW„öb‡G&–Æ–ærÂ#Â"’ÓÒÓbb7G&–æt–æFW„öb†ÆVF–ærÂ"R"’ÓÒÓÇÂ7G&–æt–æFW„öb‡G&–Æ–ærÂ"R"’ÓÒÓbb7G&–æt–æFW„öb†ÆVF–ærÂ#â"’ÓÒÓ°¢Ó°¢6öç7B÷67'V$÷vä6†&7FW$FFÒgVæ7F–öâ÷67'V$÷vä6†&7FW$FF"†æöFR’°¢öf÷7FW%F&ÆT6öçFVçB†æöFR“°¢æöFRææ÷&ÖÆ—¦R‚“°¢6öç7BvÆ¶W"Òö7&VFTæöFT—FW&F÷"†æöFRÂG'VR“°¢ÆWB&Wf–÷W5FW‡BÒçVÆÃ°¢6öç7BG&–Æ–æt†ÆdæöFW2ÒµÓ°¢ÆWBG&–Æ–æt6†'2Ò"#°¢ÆWBÆVF–æt6†'2Ò"#°¢ÆWB7W'&VçDæöFRÒvÆ¶W"ææW‡DæöFR‚“°¢v†–ÆR†7W'&VçDæöFR’°¢ÆWBFFÒ7W'&VçDæöFRæFF°¢–b‡&VtW‡FW7B„åTÂÂFF’’°¢FFÒ7G&–æu&WÆ6R†FFÂåTÂÂ""“°¢7W'&VçDæöFRæFFÒFF°¢Ð¢–b‡&VtW‡FW7B…DÕÅôÔ$´U"ÂFF’’°¢FFÒ÷7G&—FV×ÆFTW‡&W76–öç2†FF“°¢7W'&VçDæöFRæFFÒFF°¢Ð¢–b†FFbb÷&VDæöFUG—R†7W'&VçDæöFR’ÓÓÒäôDUõE•RçFW‡B’°¢6öç7Bf—'7BÒFF³Ó°¢6öç7BÆ7BÒFFç6Æ–6R‚Ó“°¢–b‡7G&–æt–æFW„öb„Ô$´U%õD”Åô4„%2ÂÆ7B’ÓÒÓ’°¢G&–Æ–æt6†'2³ÒÆ7C°¢'&•W6‚‡G&–Æ–æt†ÆdæöFW2Â7W'&VçDæöFR“°¢Ð¢–b‡7G&–æt–æFW„öb„Ô$´U%ô„TEô4„%2Âf—'7B’ÓÒÓ’ÆVF–æt6†'2³Òf—'7C°¢–b‡&Wf–÷W5FW‡B’°¢6öç7BF–ÂÒ&Wf–÷W5FW‡BæFF°¢6öç7B&÷VæF'’ÒF–Å·F–ÂæÆVæwF‚ÒÒ²FF³Ó°¢–b‡&VtW‡FW7B…DÕÅôÔ$´U"Â&÷VæF'’’’&Wf–÷W5FW‡BæFFÒ÷7G&—FV×ÆFTW‡&W76–öç2‡F–Â²FF³Ò“°¢Ð¢&Wf–÷W5FW‡BÒ7W'&VçDæöFS°¢Ð¢7W'&VçDæöFRÒvÆ¶W"ææW‡DæöFR‚“°¢Ð¢–b…öÖ”f÷&ÔÖ&¶W"‡G&–Æ–æt6†'2ÂÆVF–æt6†'2’bb÷F&ÆU'E&V÷&FW'2†æöFR’’'&”f÷$V6‚‡G&–Æ–æt†ÆdæöFW2Â‡FW‡DæöFR’Óâ°¢FW‡DæöFRæFFÒ7G&–æu&WÆ6R‡FW‡DæöFRæFFÂDÕÅôÔ$´U%õE$”Ä”ärÂ""“°¢Ò“°¢Ó°¢6öç7Bö—46Æö&&W&VBÒgVæ7F–öâö—46Æö&&W&VC"†VÆVÖVçB’°¢6öç7B&VÅFtæÖRÒvWDæöFTæÖRòvWDæöFTæÖR†VÆVÖVçB’¢çVÆÃ°¢–b‡G—Vöb&VÅFtæÖRÓÒ'7G&–ær"’&WGW&âfÇ6S°¢–b‡G&ç6f÷&Ô66TgVæ2‡&VÅFtæÖR’ÓÒ&f÷&Ò"’&WGW&âfÇ6S°¢&WGW&âG—VöbVÆVÖVçBææöFTæÖRÓÒ'7G&–ær"ÇÂG—VöbVÆVÖVçBçFW‡D6öçFVçBÓÒ'7G&–ær"ÇÂG—VöbVÆVÖVçBç&VÖ÷fT6†–ÆBÓÒ&gVæ7F–öâ"ÇÂVÆVÖVçBæGG&–'WFW2ÓÒvWDGG&–'WFW2†VÆVÖVçB’ÇÂG—VöbVÆVÖVçBç&VÖ÷fTGG&–'WFRÓÒ&gVæ7F–öâ"ÇÂG—VöbVÆVÖVçBç&VÖ÷fTGG&–'WFTæöFRÓÒ&gVæ7F–öâ"ÇÂG—VöbVÆVÖVçBævWDGG&–'WFTæöFRÓÒ&gVæ7F–öâ"ÇÂG—VöbVÆVÖVçBç6WDGG&–'WFRÓÒ&gVæ7F–öâ"ÇÂG—VöbVÆVÖVçBææÖW76UU$’ÓÒ'7G&–ær"ÇÂG—VöbVÆVÖVçBæ–ç6W'D&Vf÷&RÓÒ&gVæ7F–öâ"ÇÂG—VöbVÆVÖVçBæ†46†–ÆDæöFW2ÓÒ&gVæ7F–öâ"ÇÂVÆVÖVçBææöFUG—RÓÒvWDæöFUG—R†VÆVÖVçB’ÇÂVÆVÖVçBæ6†–ÆDæöFW2ÓÒvWD6†–ÆDæöFW2†VÆVÖVçB“°¢Ó°¢6öç7BöæöFUG—TöbÒgVæ7F–öâöæöFUG—Töc"‡fÇVR’°¢–b‚vWDæöFUG—RÇÂG—VöbfÇVRÓÒ&ö&¦V7B"ÇÂfÇVRÓÓÒçVÆÂ’&WGW&âçVÆÃ°¢G'’°¢6öç7BæöFUG—RÒvWDæöFUG—R‡fÇVR“°¢&WGW&âG—VöbæöFUG—RÓÓÒ&çVÖ&W""òæöFUG—R¢çVÆÃ°¢Ò6F6‚…ò’°¢&WGW&âçVÆÃ°¢Ð¢Ó°¢6öç7Bö—4Fö7VÖVçDg&vÖVçBÒgVæ7F–öâö—4Fö7VÖVçDg&vÖVçC"‡fÇVR’°¢&WGW&âöæöFUG—Töb‡fÇVR’ÓÓÒäôDUõE•RæFö7VÖVçDg&vÖVçC°¢Ó°¢6öç7Bö—4æöFRÒgVæ7F–öâö—4æöFS"‡fÇVR’°¢&WGW&âöæöFUG—Töb‡fÇVR’ÓÒçVÆÃ°¢Ó°¢gVæ7F–öâöW†V7WFT†öö·2††öö·3"Â7W'&VçDæöFRÂFF’°¢–b††öö·3"æÆVæwF‚ÓÓÒ’&WGW&ã°¢'&”f÷$V6‚††öö·3"Â††öö²’Óâ°¢†öö²æ6ÆÂ„DôÕW&–g’Â7W'&VçDæöFRÂFFÂ4ôäd”r“°¢Ò“°¢Ð¢6öç7Bö—4ÖÆf÷&ÖVDVÆVÖVçBÒgVæ7F–öâö—4ÖÆf÷&ÖVDVÆVÖVçC"†7W'&VçDæöFRÂFtæÖR’°¢6öç7B—5fö–BÒ&ööÆVâ…dô”EôTÄTÔTåE5·FtæÖUÒ“°¢6öç7BÆ—FW&ÂÒ&ööÆVâ„Ä•DU$ÅõDU…EôTÄTÔTåE5·FtæÖUÒ“°¢–b‚—5fö–BbbÆ—FW&ÂbbU44$ÄUõDU…EôTÄTÔTåE5·FtæÖUÒ’&WGW&âfÇ6S°¢–b…÷&VDæÖW76UU$’†7W'&VçDæöFR’ÓÒ…DÔÅôäÔU54R’&WGW&âfÇ6S°¢–b†—5fö–B’&WGW&â7W'&VçDæöFRæ†46†–ÆDæöFW2‚“°¢–b…ö—4æöFR†7W'&VçDæöFRæf—'7DVÆVÖVçD6†–ÆB’’&WGW&âG'VS°¢&WGW&âÆ—FW&ÂbbG—Vöb7W'&VçDæöFRçFW‡D6öçFVçBÓÓÒ'7G&–ær"bb&VtW‡FW7B„TÄTÔTåEôÔ$µUõ$ô$RÂ7W'&VçDæöFRçFW‡D6öçFVçB“°¢Ó°¢6öç7Bö—5Vç6fTæöFRÒgVæ7F–öâö—5Vç6fTæöFS"†7W'&VçDæöFRÂFtæÖRÂæöFUG—RÂ&ö÷B’°¢–b…4dUôdõ%õ„ÔÂbbæöFUG—RÓÓÒäôDUõE•RæVÆVÖVçBbb‡FtæÖRÓÓÒ&&öG’"bbvWE&VçDæöFR†7W'&VçDæöFR’ÓÓÒ&ö÷B’bb7W'&VçDæöFRæ†46†–ÆDæöFW2‚’bbö—4æöFR†7W'&VçDæöFRæf—'7DVÆVÖVçD6†–ÆB’bb&VtW‡FW7B„TÄTÔTåEôÔ$µUõ$ô$RÂ7W'&VçDæöFRçFW‡D6öçFVçB’bb&VtW‡FW7B„TÄTÔTåEôÔ$µUõ$ô$RÂ7W'&VçDæöFRæ–ææW$…DÔÂ’’&WGW&âG'VS°¢–b…4dUôdõ%õ„ÔÂbbæöFUG—RÓÓÒäôDUõE•RæVÆVÖVçBbbö—4ÖÆf÷&ÖVDVÆVÖVçB†7W'&VçDæöFRÂFtæÖR’’&WGW&âG'VS°¢–b†æöFUG—RÓÓÒäôDUõE•Rç&ö6W76–æt–ç7G'V7F–öâ’&WGW&âG'VS°¢–b…4dUôdõ%õ„ÔÂbbæöFUG—RÓÓÒäôDUõE•Ræ6öÖÖVçBbb&VtW‡FW7B„4ôÔÔTåEõTå4dRÂ7W'&VçDæöFRæFF’’&WGW&âG'VS°¢&WGW&âfÇ6S°¢Ó°¢6öç7BöÖF6†W4æÖT6†V6²ÒgVæ7F–öâöÖF6†W4æÖT6†V6³"†6†V6²ÂæÖS"’°¢–b†6†V6²–ç7Fæ6Vöb&VtW‡’&WGW&â&VtW‡FW7B†6†V6²ÂæÖS"“°¢–b†6†V6²–ç7Fæ6VöbgVæ7F–öâ’°¢f÷"‡f"öÆVâÒ&wVÖVçG2æÆVæwF‚Â&w2ÒæWr'&’…öÆVââ"òöÆVâÒ"¢’Âö¶W’Ò#²ö¶W’ÂöÆVã²ö¶W’²²’&w5µö¶W’Ò%ÒÒ&wVÖVçG5µö¶W•Ó°¢&WGW&â&ööÆVâ†6†V6²†æÖS"Âââæ&w2’“°¢Ð¢&WGW&âfÇ6S°¢Ó°¢6öç7B÷6æ—F—¦TF—6ÆÆ÷vVDæöFRÒgVæ7F–öâ÷6æ—F—¦TF—6ÆÆ÷vVDæöFS"†7W'&VçDæöFRÂFtæÖRÂ&ö÷B’°¢–b‚dõ$$”EõDu5·FtæÖUÒbbö—4&6–47W7FöÔVÆVÖVçB‡FtæÖR’bböÖF6†W4æÖT6†V6²„5U5DôÕôTÄTÔTåEô„äDÄ”ärçFtæÖT6†V6²ÂFtæÖR’’&WGW&âfÇ6S°¢–b„´TUô4ôåDTåBbbdõ$$”Eô4ôåDTåE5·FtæÖUÒbbdõ$$”Eô4ôåDTåE5·7G&–æuFôÆ÷vW$66R‡FtæÖR•Ò’°¢6öç7B&VçDæöFRÒvWE&VçDæöFR†7W'&VçDæöFR“°¢6öç7B6†–ÆDæöFW2ÒvWD6†–ÆDæöFW2†7W'&VçDæöFR“°¢–b†6†–ÆDæöFW2bb&VçDæöFRbb7W'&VçDæöFRÓÒ&ö÷B’°¢6öç7B6†–ÆD6÷VçBÒ6†–ÆDæöFW2æÆVæwFƒ°¢f÷"†ÆWB’Ò6†–ÆD6÷VçBÒ²’ãÒ²ÒÖ’’&VçDæöFRæ–ç6W'D&Vf÷&R†6†–ÆDæöFW5¶•ÒÂvWDæW‡E6–&Æ–ær†7W'&VçDæöFR’“°¢Ð¢Ð¢öf÷&6U&VÖ÷fR†7W'&VçDæöFR“°¢&WGW&âG'VS°¢Ó°¢6öç7Böf÷&µ6†&VDÆÆ÷vÆ—7BÒgVæ7F–öâöf÷&µ6†&VDÆÆ÷vÆ—7C"††öö´Æ—7BÂ6WC"ÂFVfVÇE6WBÂ6WD6öæf–u6WB’°¢–b††öö´Æ—7BæÆVæwF‚ÓÓÒ’&WGW&â6WC#°¢&WGW&â6WC"ÓÓÒFVfVÇE6WBÇÂ6WC"ÓÓÒ6WD6öæf–u6WBò6ÆöæU6WB‡6WC"’¢6WC#°¢Ó°¢6öç7Bö†æFÆT†öö´FWF6†VDæöFRÒgVæ7F–öâö†æFÆT†öö´FWF6†VDæöFS"†7W'&VçDæöFRÂ&ö÷B’°¢–b†7W'&VçDæöFRÓÓÒ&ö÷BÇÂvWE&VçDæöFR†7W'&VçDæöFR’ÓÒçVÆÂ’&WGW&âfÇ6S°¢–b„”åõÄ4R’–åÆ6UG&VRææWWG&Æ—¦U7V'G&VR†7W'&VçDæöFR“°¢–åÆ6UG&VRçVæÖ&µf—6—FVB†7W'&VçDæöFR“°¢&WGW&âG'VS°¢Ó°¢6öç7B÷6æ—F—¦TVÆVÖVçG2ÒgVæ7F–öâ÷6æ—F—¦TVÆVÖVçG3"†7W'&VçDæöFRÂ&ö÷B’°¢–åÆ6UG&VRæÖ&µf—6—FVB†7W'&VçDæöFR“°¢öW†V7WFT†öö·2††öö·2æ&Vf÷&U6æ—F—¦TVÆVÖVçG2Â7W'&VçDæöFRÂçVÆÂ“°¢–b…ö†æFÆT†öö´FWF6†VDæöFR†7W'&VçDæöFRÂ&ö÷B’’&WGW&âG'VS°¢–b…ö—46Æö&&W&VB†7W'&VçDæöFR’’°¢öf÷&6U&VÖ÷fR†7W'&VçDæöFR“°¢&WGW&âG'VS°¢Ð¢6öç7BFtæÖRÒG&ç6f÷&Ô66TgVæ2…÷&VDæöFTæÖR†7W'&VçDæöFR’“°¢6öç7BæöFUG—RÒ÷&VDæöFUG—R†7W'&VçDæöFR“°¢ÄÄõtTEõDu2Òöf÷&µ6†&VDÆÆ÷vÆ—7B††öö·2çWöå6æ—F—¦TVÆVÖVçBÂÄÄõtTEõDu2ÂDTdTÅEôÄÄõtTEõDu2Â4UEô4ôäd”uôÄÄõtTEõDu2“°¢öW†V7WFT†öö·2††öö·2çWöå6æ—F—¦TVÆVÖVçBÂ7W'&VçDæöFRÂ°¢FtæÖRÀ¢ÆÆ÷vVEFw3¢ÄÄõtTEõDu0¢Ò“°¢–b…ö†æFÆT†öö´FWF6†VDæöFR†7W'&VçDæöFRÂ&ö÷B’’&WGW&âG'VS°¢–b…ö—5Vç6fTæöFR†7W'&VçDæöFRÂFtæÖRÂæöFUG—RÂ&ö÷B’’°¢öf÷&6U&VÖ÷fR†7W'&VçDæöFR“°¢&WGW&âG'VS°¢Ð¢–b‚„dõ$$”EõDu5·FtæÖUÒÇÂÄÄõtTEõDu5·FtæÖUÒbb†W‡G&Ft6†V6²bbW‡G&Ft6†V6²‡FtæÖR’’’bb÷6æ—F—¦TF—6ÆÆ÷vVDæöFR†7W'&VçDæöFRÂFtæÖRÂ&ö÷B’’&WGW&âG'VS°¢–b†æöFUG—RÓÓÒäôDUõE•RæVÆVÖVçBbbö6†V6µfÆ–DæÖW76R†7W'&VçDæöFR’’°¢öf÷&6U&VÖ÷fR†7W'&VçDæöFR“°¢&WGW&âG'VS°¢Ð¢–b‚‡FtæÖRÓÓÒ&æ÷67&—B"ÇÂFtæÖRÓÓÒ&æöVÖ&VB"ÇÂFtæÖRÓÓÒ&æög&ÖW2"’bb&VtW‡FW7B„dÄÄ$4µõDuô4Äõ4RÂ7W'&VçDæöFRæ–ææW$…DÔÂ’’°¢öf÷&6U&VÖ÷fR†7W'&VçDæöFR“°¢&WGW&âG'VS°¢Ð¢–b…4dUôdõ%õDTÕÄDU2bbæöFUG—RÓÓÒäôDUõE•RçFW‡B’°¢6öç7BFW‡C"Ò7W'&VçDæöFRçFW‡D6öçFVçC°¢6öç7B6öçFVçBÒ÷7G&—FV×ÆFTW‡&W76–öç2‡FW‡C"“°¢–b‡FW‡C"ÓÒ6öçFVçB’°¢'&•W6‚„DôÕW&–g’ç&VÖ÷fVBÂ²VÆVÖVçC¢7W'&VçDæöFRæ6ÆöæTæöFR‚’Ò“°¢7W'&VçDæöFRçFW‡D6öçFVçBÒ6öçFVçC°¢Ð¢Ð¢öW†V7WFT†öö·2††öö·2ægFW%6æ—F—¦TVÆVÖVçG2Â7W'&VçDæöFRÂçVÆÂ“°¢&WGW&âö†æFÆT†öö´FWF6†VDæöFR†7W'&VçDæöFRÂ&ö÷B“°¢Ó°¢6öç7Bö—5fÆ–DGG&–'WFRÒgVæ7F–öâö—5fÆ–DGG&–'WFS"†Æ5FrÂÆ4æÖRÂfÇVR’°¢–b„dõ$$”EôEE%¶Æ4æÖUÒ’&WGW&âfÇ6S°¢–b…ö—5F6„Æ–æ¶vTGG&–'WFR†Æ4æÖRÂÆ5Fr’’&WGW&âfÇ6S°¢–b…4ä•D•¤UôDôÒbb†Æ4æÖRÓÓÒ&–B"ÇÂÆ4æÖRÓÓÒ&æÖR"’bb‡fÇVR–âFö7VÖVçBÇÂfÇVR–âf÷&ÔVÆVÖVçB’’&WGW&âfÇ6S°¢–b„ÄÄõuôDDôEE"bb&VtW‡FW7B„DDôEE"CÂÆ4æÖR’’&WGW&âG'VS°¢–b„ÄÄõuô$”ôEE"bb&VtW‡FW7B„$”ôEE"CÂÆ4æÖR’’&WGW&âG'VS°¢–b‚„ÄÄõtTEôEE%¶Æ4æÖUÒÇÂW‡G&GG$6†V6²bbW‡G&GG$6†V6²†Æ4æÖRÂÆ5Fr’’’&WGW&âö—4&6–47W7FöÔVÆVÖVçB†Æ5Fr’bböÖF6†W4æÖT6†V6²„5U5DôÕôTÄTÔTåEô„äDÄ”ärçFtæÖT6†V6²ÂÆ5Fr’bböÖF6†W4æÖT6†V6²„5U5DôÕôTÄTÔTåEô„äDÄ”äræGG&–'WFTæÖT6†V6²ÂÆ4æÖRÂÆ5Fr’ÇÂÆ4æÖRÓÓÒ&—2"bb5U5DôÕôTÄTÔTåEô„äDÄ”äræÆÆ÷t7W7FöÖ—¦VD'V–ÇD–äVÆVÖVçG2bböÖF6†W4æÖT6†V6²„5U5DôÕôTÄTÔTåEô„äDÄ”ärçFtæÖT6†V6²ÂfÇVR“°¢–b…U$•õ4dUôEE$”%UDU5¶Æ4æÖUÒ’&WGW&âG'VS°¢6öç7B6ö×7EfÇVRÒ7G&–æu&WÆ6R‡fÇVRÂEE%õt„•DU54RCÂ""“°¢–b‡&VtW‡FW7B„•5ôÄÄõtTEõU$’CÂ6ö×7EfÇVR’’&WGW&âG'VS°¢–b‚†Æ4æÖRÓÓÒ'7&2"ÇÂÆ4æÖRÓÓÒ'†Æ–æ³¦‡&Vb"ÇÂÆ4æÖRÓÓÒ&‡&Vb"’bbÆ5FrÓÒ'67&—B"bb7G&–æt–æFW„öb‡fÇVRÂ&FF¢"’ÓÓÒbbDDõU$•õDu5¶Æ5FuÒ’&WGW&âG'VS°¢–b„ÄÄõuõTä´äõtåõ$õDô4ôÅ2bb&VtW‡FW7B„•5õ45$•Eôõ%ôDDCÂ6ö×7EfÇVR’’&WGW&âG'VS°¢&WGW&âfÇVS°¢Ó°¢6öç7B$U4U%dTEô5U5DôÕôTÄTÔTåEôäÔU2ÒFEFõ6WB‡·ÒÂ°¢&ææ÷FF–öâ×†ÖÂ"À¢&6öÆ÷"×&öf–ÆR"À¢&föçBÖf6R"À¢&föçBÖf6RÖf÷&ÖB"À¢&föçBÖf6RÖæÖR"À¢&föçBÖf6R×7&2"À¢&föçBÖf6R×W&’"À¢&Ö—76–ærÖvÇ—‚ ¢Ò“°¢6öç7Bö—4&6–47W7FöÔVÆVÖVçBÒgVæ7F–öâö—4&6–47W7FöÔVÆVÖVçC"‡FtæÖR’°¢&WGW&â$U4U%dTEô5U5DôÕôTÄTÔTåEôäÔU5·7G&–æuFôÆ÷vW$66R‡FtæÖR•Òbb&VtW‡FW7B„5U5DôÕôTÄTÔTåBCÂFtæÖR“°¢Ó°¢6öç7BöÇ•G'W7FVEG—W5FôGG&–'WFRÒgVæ7F–öâöÇ•G'W7FVEG—W5FôGG&–'WFS"†Æ5FrÂÆ4æÖRÂæÖW76UU$’ÂfÇVR’°¢–b‡G'W7FVEG—W5öÆ–7’bbG—VöbG'W7FVEG—W2ÓÓÒ&ö&¦V7B"bbG—VöbG'W7FVEG—W2ævWDGG&–'WFUG—RÓÓÒ&gVæ7F–öâ"bbæÖW76UU$’’7v—F6‚‡G'W7FVEG—W2ævWDGG&–'WFUG—R†Æ5FrÂÆ4æÖR’’°¢66R%G'W7FVD…DÔÂ# ¢&WGW&âö7&VFUG'W7FVD…DÔÂ‡fÇVR“°¢66R%G'W7FVE67&—EU$Â# ¢&WGW&âö7&VFUG'W7FVE67&—EU$Â‡fÇVR“°¢Ð¢&WGW&âfÇVS°¢Ó°¢6öç7B÷6WDGG&–'WFUfÇVRÒgVæ7F–öâ÷6WDGG&–'WFUfÇVS"†7W'&VçDæöFRÂæÖS"ÂæÖW76UU$’ÂfÇVR’°¢G'’°¢–b†æÖW76UU$’’7W'&VçDæöFRç6WDGG&–'WFTå2†æÖW76UU$’ÂæÖS"ÂfÇVR“°¢VÇ6R7W'&VçDæöFRç6WDGG&–'WFR†æÖS"ÂfÇVR“°¢–b…ö—46Æö&&W&VB†7W'&VçDæöFR’’°¢öf÷&6U&VÖ÷fR†7W'&VçDæöFR“°¢&WGW&âfÇ6S°¢Ð¢&WGW&âG'VS°¢Ò6F6‚…ò’°¢÷&VÖ÷fTGG&–'WFR†æÖS"Â7W'&VçDæöFR“°¢&WGW&âfÇ6S°¢Ð¢Ó°¢6öç7Bö—5Vç6fTGG&–'WFUfÇVRÒgVæ7F–öâö—5Vç6fTGG&–'WFUfÇVS"†æÖS"ÂfÇVR’°¢–b…4dUôdõ%õ„ÔÂbb&VtW‡FW7B„EE%õdÅTUô%$T´õUBÂfÇVR’’&WGW&âG'VS°¢&WGW&â7G&–æuFôÆ÷vW$66R†æÖS"’ÓÓÒ&GG&–'WFVæÖR"bb7G&–æt–æFW„öb‡fÇVRÂ&‡&Vb"’ÓÒÓ°¢Ó°¢6öç7B÷6æ—F—¦TGG&–'WFW2ÒgVæ7F–öâ÷6æ—F—¦TGG&–'WFW3"†7W'&VçDæöFRÂ&ö÷B’°¢öW†V7WFT†öö·2††öö·2æ&Vf÷&U6æ—F—¦TGG&–'WFW2Â7W'&VçDæöFRÂçVÆÂ“°¢–b…ö†æFÆT†öö´FWF6†VDæöFR†7W'&VçDæöFRÂ&ö÷B’’&WGW&ã°¢6öç7BGG&–'WFW2Ò÷&VDGG&–'WFW2†7W'&VçDæöFR“°¢–b‚GG&–'WFW2ÇÂö—46Æö&&W&VB†7W'&VçDæöFR’’&WGW&ã°¢ÄÄõtTEôEE"Òöf÷&µ6†&VDÆÆ÷vÆ—7B††öö·2çWöå6æ—F—¦TGG&–'WFRÂÄÄõtTEôEE"ÂDTdTÅEôÄÄõtTEôEE"Â4UEô4ôäd”uôÄÄõtTEôEE"“°¢6öç7B†öö´WfVçBÒ°¢GG$æÖS¢""À¢GG%fÇVS¢""À¢¶VWGG#¢G'VRÀ¢ÆÆ÷vVDGG&–'WFW3¢ÄÄõtTEôEE"À¢f÷&6T¶VWGG#¢fö–B ¢Ó°¢ÆWBÂÒGG&–'WFW2æÆVæwFƒ°¢6öç7BÆ5FrÒG&ç6f÷&Ô66TgVæ2…÷&VDæöFTæÖR†7W'&VçDæöFR’“°¢v†–ÆR†ÂÒÒ’°¢6öç7BGG"ÒGG&–'WFW5¶ÅÓ°¢–b‚GG"’6öçF–çVS°¢6öç7BæÖS"ÒGG"ææÖRÂæÖW76UU$’ÒGG"ææÖW76UU$’ÂGG%fÇVRÒGG"çfÇVS°¢6öç7BÆ4æÖRÒG&ç6f÷&Ô66TgVæ2†æÖS"“°¢6öç7B–æ—EfÇVRÒGG%fÇVS°¢ÆWBfÇVRÒæÖS"ÓÓÒ'fÇVR"ò–æ—EfÇVR¢7G&–æuG&–Ò†–æ—EfÇVR“°¢ÆWB&V7&VFVDæÖVE&÷ÒfÇ6S°¢†öö´WfVçBæGG$æÖRÒÆ4æÖS°¢†öö´WfVçBæGG%fÇVRÒfÇVS°¢†öö´WfVçBæ¶VWGG"ÒG'VS°¢†öö´WfVçBæf÷&6T¶VWGG"Òfö–B°¢öW†V7WFT†öö·2††öö·2çWöå6æ—F—¦TGG&–'WFRÂ7W'&VçDæöFRÂ†öö´WfVçB“°¢fÇVRÒ†öö´WfVçBæGG%fÇVS°¢–b…4ä•D•¤UôäÔTEõ$õ2bb†Æ4æÖRÓÓÒ&–B"ÇÂÆ4æÖRÓÓÒ&æÖR"’bb7G&–æt–æFW„öb‡fÇVRÂ4ä•D•¤UôäÔTEõ$õ5õ$Td•‚’ÓÒ’°¢÷&VÖ÷fTGG&–'WFR†æÖS"Â7W'&VçDæöFRÂGG"“°¢fÇVRÒ4ä•D•¤UôäÔTEõ$õ5õ$Td•‚²fÇVS°¢&V7&VFVDæÖVE&÷ÒG'VS°¢Ð¢–b…ö—5Vç6fTGG&–'WFUfÇVR†æÖS"ÂfÇVR’’°¢÷&VÖ÷fTGG&–'WFR†æÖS"Â7W'&VçDæöFRÂGG"“°¢6öçF–çVS°¢Ð¢–b††öö´WfVçBæf÷&6T¶VWGG"’6öçF–çVS°¢–b‚†öö´WfVçBæ¶VWGG"’°¢÷&VÖ÷fTGG&–'WFR†æÖS"Â7W'&VçDæöFRÂGG"“°¢6öçF–çVS°¢Ð¢–b‚ÄÄõuõ4TÄeô4Äõ4Uô”åôEE"bb&VtW‡FW7B…4TÄeô4Äõ4”äuõDrÂfÇVR’’°¢÷&VÖ÷fTGG&–'WFR†æÖS"Â7W'&VçDæöFRÂGG"“°¢6öçF–çVS°¢Ð¢–b…4dUôdõ%õDTÕÄDU2’fÇVRÒ÷7G&—FV×ÆFTW‡&W76–öç2‡fÇVR“°¢–b‚ö—5fÆ–DGG&–'WFR†Æ5FrÂÆ4æÖRÂfÇVR’’°¢÷&VÖ÷fTGG&–'WFR†æÖS"Â7W'&VçDæöFRÂGG"“°¢6öçF–çVS°¢Ð¢fÇVRÒöÇ•G'W7FVEG—W5FôGG&–'WFR†Æ5FrÂÆ4æÖRÂæÖW76UU$’ÂfÇVR“°¢–b‡fÇVRÓÒ–æ—EfÇVR’°¢–b…÷6WDGG&–'WFUfÇVR†7W'&VçDæöFRÂæÖS"ÂæÖW76UU$’ÂfÇVR’bb&V7&VFVDæÖVE&÷’'&•÷„DôÕW&–g’ç&VÖ÷fVB“°¢Ð¢Ð¢öW†V7WFT†öö·2††öö·2ægFW%6æ—F—¦TGG&–'WFW2Â7W'&VçDæöFRÂçVÆÂ“°¢ö†æFÆT†öö´FWF6†VDæöFR†7W'&VçDæöFRÂ&ö÷B“°¢Ó°¢6öç7B÷6æ—F—¦TæöFRÒgVæ7F–öâ÷6æ—F—¦TæöFS"†æöFRÂ&ö÷B’°¢÷6æ—F—¦TVÆVÖVçG2†æöFRÂ&ö÷B“°¢÷6æ—F—¦TGG&–'WFW2†æöFRÂ&ö÷B“°¢–b…ö—4Fö7VÖVçDg&vÖVçB†æöFRæ6öçFVçB’’÷6æ—F—¦U6†F÷tDôÓ"†æöFRæ6öçFVçB“°¢Ó°¢6öç7B÷6æ—F—¦TÖ—'&÷$6÷–W2ÒgVæ7F–öâ÷6æ—F—¦TÖ—'&÷$6÷–W3"‡&ö÷B’°¢f"÷&ö÷BGVW'•6VÆV7F÷$Ã3°¢–b‚ÄÄõtTEõDu2ç6VÆV7FVF6öçFVçBbbW‡G&Ft6†V6²’&WGW&ã°¢6öç7BÖ—'&÷'2Ò…÷&ö÷BGVW'•6VÆV7F÷$Ã2Ò&ö÷BçVW'•6VÆV7F÷$ÆÂ’ÓÓÒçVÆÂÇÂ÷&ö÷BGVW'•6VÆV7F÷$Ã2ÓÓÒfö–Bòfö–B¢÷&ö÷BGVW'•6VÆV7F÷$Ã2æ6ÆÂ‡&ö÷BÂ'6VÆV7FVF6öçFVçB"“°¢–b‚Ö—'&÷'2ÇÂÖ—'&÷'2æÆVæwF‚ÓÓÒ’&WGW&ã°¢'&”f÷$V6‚†'&•6Æ–6R†Ö—'&÷'2’Â†Ö—'&÷"’Óâ°¢6öç7B—FW&F÷"Òö7&VFTæöFT—FW&F÷"†Ö—'&÷"“°¢ÆWBæöFRÒ—FW&F÷"ææW‡DæöFR‚“°¢v†–ÆR†æöFRÒ—FW&F÷"ææW‡DæöFR‚’’÷6æ—F—¦TæöFR†æöFRÂÖ—'&÷"“°¢Ò“°¢Ó°¢6öç7Bö—56æ—F—¦VE6†F÷u&ö÷BÒgVæ7F–öâö—56æ—F—¦VE6†F÷u&ö÷C"‡6†F÷u&ö÷B’°¢&WGW&â4ä•D•¤TEõ4„Dõuõ$ôõE2ÓÒçVÆÂbb6WD†2…4ä•D•¤TEõ4„Dõuõ$ôõE2Â6†F÷u&ö÷B“°¢Ó°¢6öç7B÷6æ—F—¦U6†F÷tDôÓ"ÒgVæ7F–öâ÷6æ—F—¦U6†F÷tDôÒ†g&vÖVçB’°¢–b…4ä•D•¤TEõ4„Dõuõ$ôõE2’6WDFB…4ä•D•¤TEõ4„Dõuõ$ôõE2Âg&vÖVçB“°¢ÆWB6†F÷tæöFRÒçVÆÃ°¢6öç7B6†F÷t—FW&F÷"Òö7&VFTæöFT—FW&F÷"†g&vÖVçB“°¢öW†V7WFT†öö·2††öö·2æ&Vf÷&U6æ—F—¦U6†F÷tDôÒÂg&vÖVçBÂçVÆÂ“°¢v†–ÆR‡6†F÷tæöFRÒ6†F÷t—FW&F÷"ææW‡DæöFR‚’’°¢öW†V7WFT†öö·2††öö·2çWöå6æ—F—¦U6†F÷tæöFRÂ6†F÷tæöFRÂçVÆÂ“°¢÷6æ—F—¦TæöFR‡6†F÷tæöFRÂg&vÖVçB“°¢–b…÷&VDæöFUG—R‡6†F÷tæöFR’ÓÓÒäôDUõE•RæVÆVÖVçB’°¢6öç7B–ææW%7"ÒvWE6†F÷u&ö÷B‡6†F÷tæöFR“°¢–b…ö—4Fö7VÖVçDg&vÖVçB†–ææW%7"’bbö—56æ—F—¦VE6†F÷u&ö÷B†–ææW%7"’’°¢÷6æ—F—¦TGF6†VE6†F÷u&ö÷G2†–ææW%7"“°¢÷6æ—F—¦U6†F÷tDôÓ"†–ææW%7"“°¢Ð¢Ð¢Ð¢÷6æ—F—¦TÖ—'&÷$6÷–W2†g&vÖVçB“°¢–b…4dUôdõ%õDTÕÄDU2’÷67'V$÷vä6†&7FW$FF†g&vÖVçB“°¢öW†V7WFT†öö·2††öö·2ægFW%6æ—F—¦U6†F÷tDôÒÂg&vÖVçBÂçVÆÂ“°¢Ó°¢6öç7B÷6æ—F—¦TGF6†VE6†F÷u&ö÷G2ÒgVæ7F–öâ÷6æ—F—¦TGF6†VE6†F÷u&ö÷G3"‡&ö÷B’°¢6öç7B7F6²Ò·°¢æöFS¢&ö÷BÀ¢6†F÷s¢çVÆÀ¢ÕÓ°¢v†–ÆR‡7F6²æÆVæwF‚â’°¢6öç7B—FVÒÒ7F6²ç÷‚“°¢–b†—FVÒç6†F÷r’°¢–b‚ö—56æ—F—¦VE6†F÷u&ö÷B†—FVÒç6†F÷r’’÷6æ—F—¦U6†F÷tDôÓ"†—FVÒç6†F÷r“°¢6öçF–çVS°¢Ð¢6öç7BæöFRÒ—FVÒææöFS°¢6öç7B—4VÆVÖVçBÒ÷&VDæöFUG—R†æöFR’ÓÓÒäôDUõE•RæVÆVÖVçC°¢6öç7B6†–ÆDæöFW2ÒvWD6†–ÆDæöFW2†æöFR“°¢–b†6†–ÆDæöFW2’f÷"†ÆWB’Ò6†–ÆDæöFW2æÆVæwF‚Ò²’ãÒ²ÒÖ’’7F6²çW6‚‡°¢æöFS¢6†–ÆDæöFW5¶•ÒÀ¢6†F÷s¢çVÆÀ¢Ò“°¢–b†—4VÆVÖVçB’°¢6öç7B&ö÷DæÖRÒvWDæöFTæÖRòvWDæöFTæÖR†æöFR’¢çVÆÃ°¢–b‡G—Vöb&ö÷DæÖRÓÓÒ'7G&–ær"bbG&ç6f÷&Ô66TgVæ2‡&ö÷DæÖR’ÓÓÒ'FV×ÆFR"’°¢6öç7B6öçFVçBÒæöFRæ6öçFVçC°¢–b…ö—4Fö7VÖVçDg&vÖVçB†6öçFVçB’’7F6²çW6‚‡°¢æöFS¢6öçFVçBÀ¢6†F÷s¢çVÆÀ¢Ò“°¢Ð¢Ð¢–b†—4VÆVÖVçB’°¢6öç7B7"ÒvWE6†F÷u&ö÷B†æöFR“°¢–b…ö—4Fö7VÖVçDg&vÖVçB‡7"’’7F6²çW6‚‡°¢æöFS¢çVÆÂÀ¢6†F÷s¢7 ¢ÒÂ°¢æöFS¢7"À¢6†F÷s¢çVÆÀ¢Ò“°¢Ð¢Ð¢Ó°¢6öç7B÷6æ—F—¦RÒgVæ7F–öâ÷6æ—F—¦S"†F—'G’’°¢ÆWB6frÒ&wVÖVçG2æÆVæwF‚âbb&wVÖVçG5³ÒÓÒfö–Bò&wVÖVçG5³Ò¢·Ó°¢ÆWB&öG’ÒçVÆÃ°¢ÆWB–×÷'FVDæöFRÒçVÆÃ°¢ÆWB7W'&VçDæöFRÒçVÆÃ°¢ÆWB&WGW&äæöFRÒçVÆÃ°¢–b‚F—'G’’F—'G’Ò"#°¢–b‡G—VöbF—'G’ÓÒ'7G&–ær"bbö—4æöFR†F—'G’’’°¢F—'G’Ò7G&–æv–g•fÇVR†F—'G’“°¢–b‡G—VöbF—'G’ÓÒ'7G&–ær"’F‡&÷rG—TW'&÷$7&VFR‚&F—'G’—2æ÷B7G&–ærÂ&÷'F–ær"“°¢Ð¢–b‚DôÕW&–g’æ—57W÷'FVB’&WGW&âF—'G“°¢–b…4UEô4ôäd”r’°¢ÄÄõtTEõDu2Ò4UEô4ôäd”uôÄÄõtTEõDu3°¢ÄÄõtTEôEE"Ò4UEô4ôäd”uôÄÄõtTEôEE#°¢ÒVÇ6R÷'6T6öæf–r†6fr“°¢5D•dUô4ôäd”rÒ4ôäd”s°¢DôÕW&–g’ç&VÖ÷fVBÒµÓ°¢6öç7B–åÆ6RÒ”åõÄ4RbbG—VöbF—'G’ÓÒ'7G&–ær"bbö—4æöFR†F—'G’“°¢ÆWB–åÆ6TæöFW2ÒµÓ°¢6öç7B÷WFW%G&6¶–ærÒ–åÆ6UG&VRç6fUG&6¶–ær‚“°¢4ä•D•¤TEõ4„Dõuõ$ôõE2Òö—4æöFR†F—'G’’ò6WD7&VFR‚’¢çVÆÃ°¢–b†–åÆ6R’°¢–åÆ6UG&VRææWWG&Æ—¦UF6„Æ–æ¶vR†F—'G’“°¢–åÆ6TæöFW2Ò–åÆ6UG&VRæ6öÆÆV7DÆ—fTæöFW2†F—'G’“°¢6öç7BæâÒ÷&VDæöFTæÖR†F—'G’“°¢–b‡G—VöbæâÓÓÒ'7G&–ær"’°¢6öç7BFtæÖRÒG&ç6f÷&Ô66TgVæ2†æâ“°¢–b‚ÄÄõtTEõDu5·FtæÖUÒÇÂdõ$$”EõDu5·FtæÖUÒ’°¢–åÆ6UG&VRæf–Ä6Æ÷6VB†F—'G’Â–åÆ6TæöFW2“°¢F‡&÷rG—TW'&÷$7&VFR‚'&ö÷BæöFR—2f÷&&–FFVâæB6ææ÷B&R6æ—F—¦VB–â×Æ6R"“°¢Ð¢Ð¢–b…ö—46Æö&&W&VB†F—'G’’’°¢–åÆ6UG&VRæf–Ä6Æ÷6VB†F—'G’Â–åÆ6TæöFW2“°¢F‡&÷rG—TW'&÷$7&VFR‚'&ö÷BæöFR—26Æö&&W&VBæB6ææ÷B&R6æ—F—¦VB–â×Æ6R"“°¢Ð¢–åÆ6UG&VRç7F'EG&6¶–ær‚“°¢ÒVÇ6R–b…ö—4æöFR†F—'G’’’°¢&öG’Òö–æ—DFö7VÖVçB‚#ÂÒÒÒÓâ"“°¢6öç7B67&F6„Fö7VÖVçBÒ&öG’æ÷væW$Fö7VÖVçC°¢–×÷'FVDæöFRÒ67&F6„Fö7VÖVçBæ–×÷'DæöFR†F—'G’ÂG'VR“°¢6öç7B—4‡FÖÄVÆVÖVçBÒ–×÷'FVDæöFRææöFUG—RÓÓÒäôDUõE•RæVÆVÖVçBbb÷&VDæÖW76UU$’†–×÷'FVDæöFR’ÓÓÒ…DÔÅôäÔU54S°¢–b†—4‡FÖÄVÆVÖVçBbb67&F6„Fö7VÖVçBæ&öG’bb–×÷'FVDæöFRææöFTæÖRÓÓÒ$$ôE’"’°¢67&F6„Fö7VÖVçBæFö7VÖVçDVÆVÖVçBç&WÆ6T6†–ÆB†–×÷'FVDæöFRÂ67&F6„Fö7VÖVçBæ&öG’“°¢&öG’Ò–×÷'FVDæöFS°¢ÒVÇ6R–b†—4‡FÖÄVÆVÖVçBbb–×÷'FVDæöFRææöFTæÖRÓÓÒ$…DÔÂ"’°¢67&F6„Fö7VÖVçBç&WÆ6T6†–ÆB†–×÷'FVDæöFRÂ67&F6„Fö7VÖVçBæFö7VÖVçDVÆVÖVçB“°¢&öG’Ò–×÷'FVDæöFS°¢ÒVÇ6R&öG’æVæD6†–ÆB†–×÷'FVDæöFR“°¢÷6æ—F—¦TGF6†VE6†F÷u&ö÷G2†&öG’“°¢ÒVÇ6R°¢–b‚$UEU$åôDôÒbb4dUôdõ%õDTÕÄDU2bbt„ôÄUôDô5TÔTåBbbF—'G’æ–æFW„öb‚#Â"’ÓÓÒÓ’&WGW&â÷6–vä÷WGWB†F—'G’“°¢&öG’Òö–æ—DFö7VÖVçB†F—'G’“°¢–b‚&öG’’&WGW&â$UEU$åôDôÒòçVÆÂ¢$UEU$åõE%U5DTEõE•RòV×G”…DÔÂ¢"#°¢Ð¢6öç7BvÆµ&ö÷BÒ–åÆ6RòF—'G’¢&öG“°¢ÆWBÖ—'&÷$ö'6W'fW"ÒçVÆÃ°¢G'’°¢–b†–åÆ6R’°¢Ö—'&÷$ö'6W'fW"Ò–åÆ6UG&VRæö'6W'fTÖ—'&÷%F&vWG2†–åÆ6TæöFW2“°¢÷6æ—F—¦TGF6†VE6†F÷u&ö÷G2†F—'G’“°¢Ð¢6öç7BæöFT—FW&F÷"Òö7&VFTæöFT—FW&F÷"‡vÆµ&ö÷B“°¢v†–ÆR†7W'&VçDæöFRÒæöFT—FW&F÷"ææW‡DæöFR‚’’÷6æ—F—¦TæöFR†7W'&VçDæöFRÂvÆµ&ö÷B“°¢–b†–åÆ6R’–åÆ6UG&VRç6æ—F—¦UVçf—6—FVDæöFW2†F—'G’Â–åÆ6TæöFW2“°¢VÇ6R÷6æ—F—¦TÖ—'&÷$6÷–W2†&öG’“°¢Ò6F6‚†W'&÷"’°¢–b†–åÆ6R’–åÆ6UG&VRæf–Ä6Æ÷6VB†F—'G’Â–åÆ6TæöFW2“°¢F‡&÷rW'&÷#°¢Òf–æÆÇ’°¢–b†Ö—'&÷$ö'6W'fW"’–åÆ6UG&VRææWWG&Æ—¦TÖ—'&÷$6÷–W2†Ö—'&÷$ö'6W'fW"“°¢–åÆ6UG&VRç&W7F÷&UG&6¶–ær†÷WFW%G&6¶–ær“°¢Ð¢–b†–åÆ6R’°¢–b†–åÆ6UG&VRææWWG&Æ—¦TF—66&FVB†F—'G’Â–åÆ6TæöFW2’’F‡&÷rG—TW'&÷$7&VFR‚&æöFR6VÆV7FVBf÷"&VÖ÷fÂ6÷VÆBæ÷B&R6fVÇ’&WGW&æVC²&VgW6–ærFò6æ—F—¦R–âÆ6R"“°¢–b…4dUôdõ%õDTÕÄDU2’÷67'V%FV×ÆFTW‡&W76–öç3"†F—'G’“°¢&WGW&âF—'G“°¢Ð¢–b…$UEU$åôDôÒ’°¢–b…4dUôdõ%õDTÕÄDU2’÷67'V%FV×ÆFTW‡&W76–öç3"†&öG’“°¢–b…$UEU$åôDôÕôe$tÔTåB’°¢&WGW&äæöFRÒ7&VFTFö7VÖVçDg&vÖVçBæ6ÆÂ†&öG’æ÷væW$Fö7VÖVçB“°¢v†–ÆR†&öG’æf—'7D6†–ÆB’&WGW&äæöFRæVæD6†–ÆB†&öG’æf—'7D6†–ÆB“°¢ÒVÇ6R&WGW&äæöFRÒ&öG“°¢–b„ÄÄõtTEôEE"ç6†F÷w&ö÷BÇÂÄÄõtTEôEE"ç6†F÷w&ö÷FÖöFR’&WGW&äæöFRÒ–×÷'DæöFRæ6ÆÂ†÷&–v–æÄFö7VÖVçBÂ&WGW&äæöFRÂG'VR“°¢&WGW&â&WGW&äæöFS°¢Ð¢–b…4dUôdõ%õDTÕÄDU2’÷67'V$÷vä6†&7FW$FF†&öG’“°¢ÆWB6W&–Æ—¦VD…DÔÂÒt„ôÄUôDô5TÔTåBò&öG’æ÷WFW$…DÔÂ¢&öG’æ–ææW$…DÔÃ°¢–b…t„ôÄUôDô5TÔTåBbbÄÄõtTEõDu5²"Fö7G—R%Òbb&öG’æ÷væW$Fö7VÖVçBbb&öG’æ÷væW$Fö7VÖVçBæFö7G—Rbb&öG’æ÷væW$Fö7VÖVçBæFö7G—RææÖRbb&VtW‡FW7B„Dô5E•UôäÔRÂ&öG’æ÷væW$Fö7VÖVçBæFö7G—RææÖR’’6W&–Æ—¦VD…DÔÂÒ#ÂDô5E•R"²&öG’æ÷væW$Fö7VÖVçBæFö7G—RææÖR²#åÆâ"²6W&–Æ—¦VD…DÔÃ°¢&WGW&â÷6–vä÷WGWB‡6W&–Æ—¦VD…DÔÂ“°¢Ó°¢DôÕW&–g’ç6æ—F—¦RÒgVæ7F–öâ†F—'G’’°¢ÆWB6frÒ&wVÖVçG2æÆVæwF‚âbb&wVÖVçG5³ÒÓÒfö–Bò&wVÖVçG5³Ò¢·Ó°¢6öç7B÷WFW$6öæf–rÒ5D•dUô4ôäd”s°¢6öç7B÷WFW%Fw2ÒÄÄõtTEõDu3°¢6öç7B÷WFW$GG"ÒÄÄõtTEôEE#°¢6öç7B÷WFW%&VÖ÷fVBÒDôÕW&–g’ç&VÖ÷fVC°¢6öç7B÷WFW%6†F÷u&ö÷G2Ò4ä•D•¤TEõ4„Dõuõ$ôõE3°¢5D•dUô4ôäd”rÒçVÆÃ°¢G'’°¢&WGW&â÷6æ—F—¦R†F—'G’Â6fr“°¢Òf–æÆÇ’°¢5D•dUô4ôäd”rÒ÷WFW$6öæf–s°¢4ä•D•¤TEõ4„Dõuõ$ôõE2Ò÷WFW%6†F÷u&ö÷G3°¢–b†÷WFW$6öæf–r’°¢–b‚4UEô4ôäd”r’÷'6T6öæf–r†÷WFW$6öæf–r“°¢ÄÄõtTEõDu2Ò÷WFW%Fw3°¢ÄÄõtTEôEE"Ò÷WFW$GG#°¢DôÕW&–g’ç&VÖ÷fVBÒ÷WFW%&VÖ÷fVC°¢Ð¢Ð¢Ó°¢DôÕW&–g’ç6WD6öæf–rÒgVæ7F–öâ‚’°¢ÆWB6frÒ&wVÖVçG2æÆVæwF‚âbb&wVÖVçG5³ÒÓÒfö–Bò&wVÖVçG5³Ò¢·Ó°¢÷'6T6öæf–r†6fr“°¢4UEô4ôäd”rÒG'VS°¢4UEô4ôäd”uôÄÄõtTEõDu2ÒÄÄõtTEõDu3°¢4UEô4ôäd”uôÄÄõtTEôEE"ÒÄÄõtTEôEE#°¢Ó°¢DôÕW&–g’æ6ÆV$6öæf–rÒgVæ7F–öâ‚’°¢4ôäd”rÒçVÆÃ°¢4UEô4ôäd”rÒfÇ6S°¢4UEô4ôäd”uôÄÄõtTEõDu2ÒçVÆÃ°¢4UEô4ôäd”uôÄÄõtTEôEE"ÒçVÆÃ°¢G'W7FVEG—W5öÆ–7’ÒFVfVÇEG'W7FVEG—W5öÆ–7“°¢V×G”…DÔÂÒ"#°¢Ó°¢DôÕW&–g’æ—5fÆ–DGG&–'WFRÒgVæ7F–öâ‡FrÂGG"ÂfÇVR’°¢–b‚4ôäd”r’÷'6T6öæf–r‡·Ò“°¢6öç7BÆ5FrÒG&ç6f÷&Ô66TgVæ2‡Fr“°¢6öç7BÆ4æÖRÒG&ç6f÷&Ô66TgVæ2†GG"“°¢–b‡G—VöbfÇVRÓÓÒ'7G&–ær"bb…ö—5Vç6fTGG&–'WFUfÇVR†GG"ÂfÇVR’ÇÂÄÄõuõ4TÄeô4Äõ4Uô”åôEE"bb&VtW‡FW7B…4TÄeô4Äõ4”äuõDrÂfÇVR’’’&WGW&âfÇ6S°¢&WGW&âö—5fÆ–DGG&–'WFR†Æ5FrÂÆ4æÖRÂfÇVR“°¢Ó°¢DôÕW&–g’æFD†öö²ÒgVæ7F–öâ†VçG'•ö–çBÂ†öö´gVæ7F–öâ’°¢–b‡G—Vöb†öö´gVæ7F–öâÓÒ&gVæ7F–öâ"’&WGW&ã°¢–b‚ö&¦V7D†4÷vå&÷W'G’††öö·2ÂVçG'•ö–çB’’&WGW&ã°¢'&•W6‚††öö·5¶VçG'•ö–çEÒÂ†öö´gVæ7F–öâ“°¢Ó°¢DôÕW&–g’ç&VÖ÷fT†öö²ÒgVæ7F–öâ†VçG'•ö–çBÂ†öö´gVæ7F–öâ’°¢–b‚ö&¦V7D†4÷vå&÷W'G’††öö·2ÂVçG'•ö–çB’’&WGW&ã°¢–b††öö´gVæ7F–öâÓÒfö–B’°¢6öç7B–æFW‚Ò'&”Æ7D–æFW„öb††öö·5¶VçG'•ö–çEÒÂ†öö´gVæ7F–öâ“°¢&WGW&â–æFW‚ÓÓÒÓòfö–B¢'&•7Æ–6R††öö·5¶VçG'•ö–çEÒÂ–æFW‚Â•³Ó°¢Ð¢&WGW&â'&•÷††öö·5¶VçG'•ö–çEÒ“°¢Ó°¢DôÕW&–g’ç&VÖ÷fT†öö·2ÒgVæ7F–öâ†VçG'•ö–çB’°¢–b‚ö&¦V7D†4÷vå&÷W'G’††öö·2ÂVçG'•ö–çB’’&WGW&ã°¢†öö·5¶VçG'•ö–çEÒÒµÓ°¢Ó°¢DôÕW&–g’ç&VÖ÷fTÆÄ†öö·2ÒgVæ7F–öâ‚’°¢†öö·2Òö7&VFT†öö·4Ö‚“°¢Ó°¢&WGW&âDôÕW&–g“°§Ð§f"W&–g•öFVfVÇBÒ7&VFTDôÕW&–g’‚“°¦6öç7B4ôåDU…EõDô´Tåõ$Td•‚Ò%$55Eƒ¢#°¦gVæ7F–öâFô&6ScEW&Â‡FW‡C"’°¢6öç7B'—FW2ÒæWrFW‡DVæ6öFW"‚’æVæ6öFR‡FW‡C"“°¢ÆWB&–æ'“"Ò"#°¢f÷"†ÆWB’Ò²’Â'—FW2æÆVæwFƒ²’²²’&–æ'“"³Ò7G&–æræg&öÔ6†$6öFR†'—FW5¶•Ò“°¢&WGW&â'Fö†&–æ'“"’ç&WÆ6R‚õÂ²örÂ"Ò"’ç&WÆ6R‚õÂòörÂ%ò"’ç&WÆ6R‚óÒ²BörÂ""“°§Ð¦gVæ7F–öâVæ6öFT6öçFW‡EFö¶Vâ†Fö2’°¢&WGW&âG´4ôåDU…EõDô´Tåõ$Td•‡ÒG·Fô&6ScEW&Â„¥4ôâç7G&–æv–g’†Fö2’—Ö°§Ð¦6öç7B4åd5ôÔ”ÔRÒ&Æ–6F–öâ÷fæBç&—gVÆWBæ6çf2¶§6öâ#°¦gVæ7F–öâW66T‡FÖÂ‡2’°¢&WGW&â2ç&WÆ6R‚õ²cÃâ"uÒörÂ†2’Óâ‡²"b#¢"f×²"Â#Â#¢"fÇC²"Â#â#¢"fwC²"Âr"s¢"gV÷C²"Â"r#¢"b33“²"Ò•¶5Ò“°§Ð¦gVæ7F–öâ6æ—F—¦T‡FÖÂ‡&r’°¢–b‡G—Vöbv–æF÷rÓÒ'VæFVf–æVB"bbW&–g•öFVfVÇB’°¢&WGW&âW&–g•öFVfVÇBç6æ—F—¦R‡&rÂ²dõ$$”EõDu3¢²'67&—B"Â&–g&ÖR"Â&ö&¦V7B"Â&VÖ&VB"Â&f÷&V–väö&¦V7B%ÒÂdõ$$”EôEE#¢²&öæW'&÷""Â&öæÆöB"Â&öæ6Æ–6²%ÒÂÄÄõuôDDôEE#¢fÇ6RÒ“°¢Ð¢–b‚óÅÇ2¢‡67&—GÆ–g&ÖWÆö&¦V7GÆVÖ&VGÆf÷&V–väö&¦V7B•Æ'ÅÆ&öå¶×¥ÒµÇ2£×Æ¦f67&—C¢ö’çFW7B‡&r’’&WGW&âW66T‡FÖÂ‡&r“°¢&WGW&â&s°§Ð¦gVæ7F–öâ6æ—F—¦U7fr‡&r’°¢–b‚óÅÇ2¢‡67&—GÆ–g&ÖWÆf÷&V–väö&¦V7GÆ–ÖvR•Æ'ÅÆ&öå¶×¥ÒµÇ2£×Æ¦f67&—C§ÆFF§FW‡EÂö‡FÖÂö’çFW7B‡&r’’°¢F‡&÷ræWrW'&÷"‚%5dr6öçF–ç2f÷&&–FFVâ67&—BÂWfVçB†æFÆW"ÂW‡FW&æÂ–ÖvR÷"FF§FW‡Bö‡FÖÂU$’"“°¢Ð¢–b‡G—Vöbv–æF÷rÓÒ'VæFVf–æVB"bbW&–g•öFVfVÇB’°¢6öç7B6ÆVâÒW&–g•öFVfVÇBç6æ—F—¦R‡&rÂ²U4Uõ$ôd”ÄU3¢²7fs¢G'VRÂ7ftf–ÇFW'3¢G'VRÒÂdõ$$”EõDu3¢²'67&—B"Â&f÷&V–väö&¦V7B"Â&–ÖvR%ÒÒ“°¢&WGW&â6ÆVã°¢Ð¢&WGW&â&s°§Ð¦gVæ7F–öâ7FF–5&Wf–Wt‡FÖÂ†Fö2Â&÷VæF'”VFvW2’°¢6öç7B—FV×3"Òö&¦V7BçfÇVW2†Fö2ææöFW2’æf–ÇFW"‚†â’Óââæ†–FFVâ’ç6÷'B‚†Â"’Óâç¢Ò"ç¢’ç6Æ–6RƒÂ’æÖ‚†â’ÓâÆÆ“ãÆ6öFSâG¶W66T‡FÖÂ†âæ–B—ÓÂö6öFSâG¶W66T‡FÖÂ‡G—Vöbâç&÷2æÆ&VÂÓÓÒ'7G&–ær"òâç&÷2æÆ&VÂ¢âçG—R—ÓÂöÆ“æ’æ¦ö–â‚""“°¢6öç7B&÷VæG2Ò&÷VæF'”VFvW2æÆVæwF‚òÇâG¶&÷VæF'”VFvW2æÆVæwF‡ÒW‡FW&æÂ&÷VæF'’&VfW&Væ6R‡2’†W†6ÇVFVBg&öÒ6æöæ–6ÂW‡÷'B“Â÷æ¢"#°¢&WGW&â6æ—F—¦T‡FÖÂ†Æ'F–6ÆRFF×&7ÖFö3Ò"G¶W66T‡FÖÂ†Fö2æ–B—Ò#ãÆƒâG¶W66T‡FÖÂ†Fö2çF—FÆR—ÓÂöƒãÇå&—gVÆWB6çf2G¶W66T‡FÖÂ†Fö2ç66†VÖfW'6–öâ—Ò+r&Wf—6–öâG¶Fö2ç&Wf—6–öçÓÂ÷ãÇVÃâG¶—FV×3'ÓÂ÷VÃâG¶&÷VæG7ÓÂö'F–6ÆSæ“°§Ð¦gVæ7F–öâ'V–ÆD6Æ—&ö&E–ÆöB†Fö2Â66÷S"Â6VÆV7FVD–G2ÒµÒ’°¢6öç7B6Æ÷7W&RÒ66÷S"ÓÓÒ&Fö7VÖVçB"ò²Fö7VÖVçC¢&VF7DFö7VÖVçD7&VFVçF–Ç2†Fö2’Â&÷VæF'”VFvW3¢µÒÒ¢W‡G&7E6VÆV7F–öâ†Fö2Â6VÆV7FVD–G2“°¢6öç7B7V'6WBÒ6Æ÷7W&RæFö7VÖVçC°¢6öç7BÖ&¶F÷vâÒW‡÷'DÖ&¶F÷vâ‡7V'6WB“°¢6öç7B&÷VæF'”æ÷FRÒ6Æ÷7W&Ræ&÷VæF'”VFvW2æÆVæwF‚ò £âW‡FW&æÂ&÷VæF'’&VfW&Væ6W2†æ÷BVÖ&VFFVB“¢G¶6Æ÷7W&Ræ&÷VæF'”VFvW2æÖ‚†R’ÓâÆG¶Ræg&ö×ÒÓâG¶RçF÷ÕÆ‚G¶RæVFvT¶–æGÒÂG¶Ræ¶–æGÒ–’æ¦ö–â‚#²"—Ð¦¢"#°¢6öç7B6VÆV7F–öäæ÷FRÒ66÷S"ÓÓÒ&Fö7VÖVçB"ò""¢ ¥6VÆV7FVB”G3¢G·6VÆV7FVD–G2æ¦ö–â‚"Â"—Ð¦°¢6öç7BÆ–åFW‡BÒG¶Ö&¶F÷vçÒG¶&÷VæF'”æ÷FWÒG·6VÆV7F–öäæ÷FWÐ ¥÷'F&ÆR6öçFW‡BFö¶Vâ†æWvÆ–æRÖg&VR“¢G¶Væ6öFT6öçFW‡EFö¶Vâ‡7V'6WB—Ð¦°¢&WGW&â°¢´4åd5ôÔ”ÔUÓ¢¥4ôâç7G&–æv–g’‡7V'6WB’À¢'FW‡B÷Æ–â#¢Æ–åFW‡BÀ¢'FW‡Bö‡FÖÂ#¢7FF–5&Wf–Wt‡FÖÂ‡7V'6WBÂ6Æ÷7W&Ræ&÷VæF'”VFvW2’À¢Fö7VÖVçC¢7V'6WBÀ¢&÷VæF'”VFvW3¢6Æ÷7W&Ræ&÷VæF'”VFvW0¢Ó°§Ð§f"&WV—&RCÒ7&VFU&WV—&R‚"ò"“°§f"ö°§f"v÷&¶W#°§f"—4Ö&¶VD5VçG&ç6fW&&ÆS°§G'’°¢öÒ&WV—&RC‚'v÷&¶W%÷F‡&VG2"’Âv÷&¶W"Òöåv÷&¶W"Â—4Ö&¶VD5VçG&ç6fW&&ÆRÒöæ—4Ö&¶VD5VçG&ç6fW&&ÆS°§Ò6F6‚†R’°§Ð§f"S‚ÒV–çC„'&’ÂSbÒV–çCd'&’Â“3"Ò–çC3$'&“°§f"fÆV"ÒæWrS‚…°¢À¢À¢À¢À¢À¢À¢À¢À¢À¢À¢À¢À¢"À¢"À¢"À¢"À¢2À¢2À¢2À¢2À¢BÀ¢BÀ¢BÀ¢BÀ¢RÀ¢RÀ¢RÀ¢RÀ¢À¢ò¢VçW6VB¢ð¢À¢À¢ò¢–×÷76–&ÆR¢ð¢ ¥Ò“°§f"fFV"ÒæWrS‚…°¢À¢À¢À¢À¢À¢À¢"À¢"À¢2À¢2À¢BÀ¢BÀ¢RÀ¢RÀ¢bÀ¢bÀ¢rÀ¢rÀ¢‚À¢‚À¢’À¢’À¢À¢À¢À¢À¢"À¢"À¢2À¢2À¢ò¢VçW6VB¢ð¢À¢ ¥Ò“°§f"6Æ–ÒÒæWrS‚…³bÂrÂ‚ÂÂ‚ÂrÂ’ÂbÂÂRÂÂBÂ"Â2Â2Â"ÂBÂÂUÒ“°§f"g&V"ÒgVæ7F–öâ†V"Â7F'B’°¢f""ÒæWrSbƒ3“°¢f÷"‡f"’Ò²’Â3²²¶’’°¢%¶•ÒÒ7F'B³ÒÃÂV%¶’ÒÓ°¢Ð¢f""ÒæWr“3"†%³3Ò“°¢f÷"‡f"’Ò²’Â3²²¶’’°¢f÷"‡f"¢Ò%¶•Ó²¢Â%¶’²Ó²²¶¢’°¢%¶¥ÒÒ¢Ò%¶•ÒÃÂRÂ“°¢Ð¢Ð¢&WGW&â²"Â"Ó°§Ó°§f"öÒg&V"†fÆV"Â"’ÂfÂÒöæ"Â&WffÂÒöç#°¦fÅ³#…ÒÒ#S‚Â&WffÅ³#S…ÒÒ#ƒ°§f"ö"Òg&V"†fFV"Â“°¥ö"æ#°§f"&WffBÒö"ç#°§f"&WbÒæWrSbƒ3#sc‚“°¦f÷"‡f"’Ò²’Â3#scƒ²²¶’’°¢f"‚Ò†’bC3c“’ãâÂ†’b#ƒCR’ÃÂ°¢‚Ò‡‚bS#C#‚’ãâ"Â‡‚b3r’ÃÂ#°¢‚Ò‡‚bccƒ’ãâBÂ‡‚b3ƒSR’ÃÂC°¢&We¶•ÒÒ‚‡‚bcS#ƒ’ãâ‚Â‡‚b#SR’ÃÂ‚’ãâ°§Ð§f"„ÖÒ†gVæ7F–öâ†6BÂÖ"Â"’°¢f"2Ò6BæÆVæwFƒ°¢f"’Ò°¢f"ÂÒæWrSb†Ö"“°¢f÷"ƒ²’Â3²²¶’’°¢–b†6E¶•Ò¢²¶Å¶6E¶•ÒÒÓ°¢Ð¢f"ÆRÒæWrSb†Ö"“°¢f÷"†’Ò²’ÂÖ#²²¶’’°¢ÆU¶•ÒÒÆU¶’ÒÒ²Å¶’ÒÒÃÂ°¢Ð¢f"6ó°¢–b‡"’°¢6òÒæWrSbƒÃÂÖ"“°¢f"'f"ÒRÒÖ#°¢f÷"†’Ò²’Â3²²¶’’°¢–b†6E¶•Ò’°¢f"7bÒ’ÃÂBÂ6E¶•Ó°¢f"%óÒÖ"Ò6E¶•Ó°¢f"bÒÆU¶6E¶•ÒÒÒ²²ÃÂ%ó°¢f÷"‡f"ÒÒbÂƒÃÂ%ó’Ò²bÃÒÓ²²·b’°¢6õ·&We·eÒãâ'f%ÒÒ7c°¢Ð¢Ð¢Ð¢ÒVÇ6R°¢6òÒæWrSb‡2“°¢f÷"†’Ò²’Â3²²¶’’°¢–b†6E¶•Ò’°¢6õ¶•ÒÒ&We¶ÆU¶6E¶•ÒÒÒ²µÒãâRÒ6E¶•Ó°¢Ð¢Ð¢Ð¢&WGW&â6ó°§Ò“°§f"fÇBÒæWrS‚ƒ#ƒ‚“°¦f÷"‡f"’Ò²’ÂCC²²¶’¢fÇE¶•ÒÒƒ°¦f÷"‡f"’ÒCC²’Â#Sc²²¶’¢fÇE¶•ÒÒ“°¦f÷"‡f"’Ò#Sc²’Â#ƒ²²¶’¢fÇE¶•ÒÒs°¦f÷"‡f"’Ò#ƒ²’Â#ƒƒ²²¶’¢fÇE¶•ÒÒƒ°§f"fGBÒæWrS‚ƒ3"“°¦f÷"‡f"’Ò²’Â3#²²¶’¢fGE¶•ÒÒS°§f"fÆÒÒò¢õõU$Uõò¢ò„Ö†fÇBÂ’Â“°§f"fFÒÒò¢õõU$Uõò¢ò„Ö†fGBÂRÂ“°§f"6†gBÒgVæ7F–öâ‡’°¢&WGW&â‡²r’ò‚Â°§Ó°§f"6Æ2ÒgVæ7F–öâ‡bÂ2ÂR’°¢–b‡2ÓÒçVÆÂÇÂ2Â¢2Ò°¢–b†RÓÒçVÆÂÇÂRâbæÆVæwF‚¢RÒbæÆVæwFƒ°¢&WGW&âæWrS‚‡bç7V&'&’‡2ÂR’“°§Ó°§f"V2Ò°¢'VæW‡V7FVBTôb"À¢&–çfÆ–B&Æö6²G—R"À¢&–çfÆ–BÆVæwF‚öÆ—FW&Â"À¢&–çfÆ–BF—7Fæ6R"À¢'7G&VÒf–æ—6†VB"À¢&æò7G&VÒ†æFÆW""À¢À¢òòFWFW&Ö–æVB'’6ö×&W76–öâgVæ7F–öà¢&æò6ÆÆ&6²"À¢&–çfÆ–BUDbÓ‚FF"À¢&–çfÆ–BW‡G&f–VÆB"À¢&FFRæ÷B–â&ævR“ƒÓ#“’"À¢&f–ÆVæÖRFöòÆöær"À¢'7G&VÒf–æ—6†–ær"À¢&–çfÆ–B¦—FF"À¢òòFWFW&Ö–æVB'’Væ¶æ÷vâ6ö×&W76–öâÖWF†ö@¢&6öÖÖVçBFöòÆöær ¥Ó°§f"W'"ÒgVæ7F–öâ†–æBÂ×6rÂçB’°¢f"RÒæWrW'&÷"†×6rÇÂV5¶–æEÒ“°¢Ræ6öFRÒ–æC°¢–b„W'&÷"æ6GW&U7F6µG&6R¢W'&÷"æ6GW&U7F6µG&6R†RÂW'"“°¢–b‚çB¢F‡&÷rS°¢&WGW&âS°§Ó°§f"v&—G2ÒgVæ7F–öâ†BÂÂb’°¢bÃÃÒbs°¢f"òÒò‚Â°¢E¶õÒÃÒc°¢E¶ò²ÒÃÒbãâƒ°§Ó°§f"v&—G3bÒgVæ7F–öâ†BÂÂb’°¢bÃÃÒbs°¢f"òÒò‚Â°¢E¶õÒÃÒc°¢E¶ò²ÒÃÒbãâƒ°¢E¶ò²%ÒÃÒbãâc°§Ó°§f"…G&VRÒgVæ7F–öâ†BÂÖ"’°¢f"BÒµÓ°¢f÷"‡f"’Ò²’ÂBæÆVæwFƒ²²¶’’°¢–b†E¶•Ò¢BçW6‚‡²3¢’Âc¢E¶•ÒÒ“°¢Ð¢f"2ÒBæÆVæwFƒ°¢f"C"ÒBç6Æ–6R‚“°¢–b‡2ÃÒ’°¢f"2Ò2bbE³Òç3°¢f"bÒæWrS‚†2²“°¢e¶5ÒÒ°¢&WGW&â²C¢bÂÃ¢Ó°¢Ð¢Bç6÷'B†gVæ7F–öâ†Â"’°¢&WGW&âæbÒ"æc°¢Ò“°¢BçW6‚‡²3¢ÓÂc¢#SÒ“°¢f"ÂÒE³ÒÂ"ÒE³ÒÂ“ÒÂ“ÒÂ“"Ò#°¢E³ÒÒ²3¢ÓÂc¢Âæb²"æbÂÂÂ"Ó°¢v†–ÆR†“Ò2Ò’°¢ÂÒE·E¶“ÒæbÂE¶“%Òæbò“²²¢“"²µÓ°¢"ÒE¶“Ò“bbE¶“ÒæbÂE¶“%Òæbò“²²¢“"²µÓ°¢E¶“²µÒÒ²3¢ÓÂc¢Âæb²"æbÂÂÂ"Ó°¢Ð¢f"Ö…7–ÒÒC%³Òç3°¢f÷"‡f"’Ò²’Â3²²¶’’°¢–b‡C%¶•Òç2âÖ…7–Ò¢Ö…7–ÒÒC%¶•Òç3°¢Ð¢f"G"ÒæWrSb†Ö…7–Ò²“°¢f"Ö'BÒÆâ‡E¶“ÒÒÂG"Â“°¢–b†Ö'BâÖ"’°¢f"’ÒÂGBÒ°¢f"ÆgBÒÖ'BÒÖ"Â77C"ÒÃÂÆgC°¢C"ç6÷'B†gVæ7F–öâ†Â"’°¢&WGW&âG%¶"ç5ÒÒG%¶ç5ÒÇÂæbÒ"æc°¢Ò“°¢f÷"ƒ²’Â3²²¶’’°¢f"“%óÒC%¶•Òç3°¢–b‡G%¶“%óÒâÖ"’°¢GB³Ò77C"ÒƒÃÂÖ'BÒG%¶“%óÒ“°¢G%¶“%óÒÒÖ#°¢ÒVÇ6P¢'&V³°¢Ð¢GBããÒÆgC°¢v†–ÆR†GBâ’°¢f"“%ó"ÒC%¶•Òç3°¢–b‡G%¶“%ó%ÒÂÖ"¢GBÓÒÃÂÖ"ÒG%¶“%ó%Ò²²Ò°¢VÇ6P¢²¶“°¢Ð¢f÷"ƒ²’ãÒbbGC²ÒÖ’’°¢f"“%ó2ÒC%¶•Òç3°¢–b‡G%¶“%ó5ÒÓÒÖ"’°¢Ò×G%¶“%ó5Ó°¢²¶GC°¢Ð¢Ð¢Ö'BÒÖ#°¢Ð¢&WGW&â²C¢æWrS‚‡G"’ÂÃ¢Ö'BÓ°§Ó°§f"ÆâÒgVæ7F–öâ†âÂÂÂB’°¢&WGW&ââç2ÓÒÓòÖF‚æÖ‚†Æâ†âæÂÂÂÂB²’ÂÆâ†âç"ÂÂÂB²’’¢Å¶âç5ÒÒC°§Ó°§f"Æ2ÒgVæ7F–öâ†2’°¢f"2Ò2æÆVæwFƒ°¢v†–ÆR‡2bb5²Ò×5Ò¢°¢f"6ÂÒæWrSb‚²·2“°¢f"6Æ’ÒÂ6ÆâÒ5³ÒÂ6Ç2Ò°¢f"rÒgVæ7F–öâ‡b’°¢6Å¶6Æ’²µÒÒc°¢Ó°¢f÷"‡f"’Ò²’ÃÒ3²²¶’’°¢–b†5¶•ÒÓÒ6Æâbb’Ò2¢²¶6Ç3°¢VÇ6R°¢–b‚6Æâbb6Ç2â"’°¢f÷"ƒ²6Ç2â3ƒ²6Ç2ÓÒ3‚¢rƒ3#sSB“°¢–b†6Ç2â"’°¢r†6Ç2âò6Ç2ÒÃÂRÂ#ƒc“¢6Ç2Ò2ÃÂRÂ#3R“°¢6Ç2Ò°¢Ð¢ÒVÇ6R–b†6Ç2â2’°¢r†6Æâ’ÂÒÖ6Ç3°¢f÷"ƒ²6Ç2âc²6Ç2ÓÒb¢rƒƒ3B“°¢–b†6Ç2â"¢r†6Ç2Ò2ÃÂRÂƒ#‚’Â6Ç2Ò°¢Ð¢v†–ÆR†6Ç2ÒÒ¢r†6Æâ“°¢6Ç2Ò°¢6ÆâÒ5¶•Ó°¢Ð¢Ð¢&WGW&â²3¢6Âç7V&'&’ƒÂ6Æ’’Âã¢2Ó°§Ó°§f"6ÆVâÒgVæ7F–öâ†6bÂ6Â’°¢f"ÂÒ°¢f÷"‡f"’Ò²’Â6ÂæÆVæwFƒ²²¶’¢Â³Ò6e¶•Ò¢6Å¶•Ó°¢&WGW&âÃ°§Ó°§f"vf&Æ²ÒgVæ7F–öâ†÷WBÂ÷2ÂFB’°¢f"2ÒFBæÆVæwFƒ°¢f"òÒ6†gB‡÷2²"“°¢÷WE¶õÒÒ3°¢÷WE¶ò²ÒÒ2ãâƒ°¢÷WE¶ò²%ÒÒ÷WE¶õÒâ#SS°¢÷WE¶ò²5ÒÒ÷WE¶ò²Òâ#SS°¢f÷"‡f"’Ò²’Â3²²¶’¢÷WE¶ò²’²EÒÒFE¶•Ó°¢&WGW&â†ò²B²2’¢ƒ°§Ó°§f"v&Æ²ÒgVæ7F–öâ†FBÂ÷WBÂf–æÂÂ7–×2ÂÆbÂFbÂV"ÂÆ’Â'2Â&ÂÂ’°¢v&—G2†÷WBÂ²²Âf–æÂ“°¢²¶Æe³#SeÓ°¢f"ö"Ò…G&VR†ÆbÂR’ÂFÇBÒö"çBÂÖÆ"Òö"æÃ°¢f"ö#"Ò…G&VR†FbÂR’ÂFGBÒö#"çBÂÖF"Òö#"æÃ°¢f"ö2ÒÆ2†FÇB’ÂÆ6ÇBÒö2æ2ÂæÆ2Òö2æã°¢f"öBÒÆ2†FGB’ÂÆ6GBÒöBæ2ÂæF2ÒöBæã°¢f"Æ6g&WÒæWrSbƒ’“°¢f÷"‡f"’Ò²’ÂÆ6ÇBæÆVæwFƒ²²¶’¢²¶Æ6g&W¶Æ6ÇE¶•Òb3Ó°¢f÷"‡f"’Ò²’ÂÆ6GBæÆVæwFƒ²²¶’¢²¶Æ6g&W¶Æ6GE¶•Òb3Ó°¢f"öRÒ…G&VR†Æ6g&WÂr’ÂÆ7BÒöRçBÂÖÆ6"ÒöRæÃ°¢f"æÆ62Ò“°¢f÷"ƒ²æÆ62âBbbÆ7E¶6Æ–Õ¶æÆ62ÒÕÓ²ÒÖæÆ62¢°¢f"fÆVâÒ&Â²RÃÂ3°¢f"gFÆVâÒ6ÆVâ†ÆbÂfÇB’²6ÆVâ†FbÂfGB’²V#°¢f"GFÆVâÒ6ÆVâ†ÆbÂFÇB’²6ÆVâ†FbÂFGB’²V"²B²2¢æÆ62²6ÆVâ†Æ6g&WÂÆ7B’²"¢Æ6g&W³eÒ²2¢Æ6g&W³uÒ²r¢Æ6g&W³…Ó°¢–b†'2ãÒbbfÆVâÃÒgFÆVâbbfÆVâÃÒGFÆVâ¢&WGW&âvf&Æ²†÷WBÂÂFBç7V&'&’†'2Â'2²&Â’“°¢f"ÆÒÂÆÂÂFÒÂFÃ°¢v&—G2†÷WBÂÂ²†GFÆVâÂgFÆVâ’’Â³Ò#°¢–b†GFÆVâÂgFÆVâ’°¢ÆÒÒ„Ö†FÇBÂÖÆ"Â’ÂÆÂÒFÇBÂFÒÒ„Ö†FGBÂÖF"Â’ÂFÂÒFGC°¢f"ÆÆÒÒ„Ö†Æ7BÂÖÆ6"Â“°¢v&—G2†÷WBÂÂæÆ2Ò#Sr“°¢v&—G2†÷WBÂ²RÂæF2Ò“°¢v&—G2†÷WBÂ²ÂæÆ62ÒB“°¢³ÒC°¢f÷"‡f"’Ò²’ÂæÆ63²²¶’¢v&—G2†÷WBÂ²2¢’ÂÆ7E¶6Æ–Õ¶•ÕÒ“°¢³Ò2¢æÆ63°¢f"Æ7G2Ò¶Æ6ÇBÂÆ6GEÓ°¢f÷"‡f"—BÒ²—BÂ#²²¶—B’°¢f"6Æ7BÒÆ7G5¶—EÓ°¢f÷"‡f"’Ò²’Â6Æ7BæÆVæwFƒ²²¶’’°¢f"ÆVâÒ6Æ7E¶•Òb3°¢v&—G2†÷WBÂÂÆÆÕ¶ÆVåÒ’Â³ÒÆ7E¶ÆVåÓ°¢–b†ÆVââR¢v&—G2†÷WBÂÂ6Æ7E¶•ÒãâRb#r’Â³Ò6Æ7E¶•Òãâ#°¢Ð¢Ð¢ÒVÇ6R°¢ÆÒÒfÆÒÂÆÂÒfÇBÂFÒÒfFÒÂFÂÒfGC°¢Ð¢f÷"‡f"’Ò²’ÂÆ“²²¶’’°¢f"7–ÒÒ7–×5¶•Ó°¢–b‡7–Òâ#SR’°¢f"ÆVâÒ7–Òãâ‚b3°¢v&—G3b†÷WBÂÂÆÕ¶ÆVâ²#SuÒ’Â³ÒÆÅ¶ÆVâ²#SuÓ°¢–b†ÆVââr¢v&—G2†÷WBÂÂ7–Òãâ#2b3’Â³ÒfÆV%¶ÆVåÓ°¢f"G7BÒ7–Òb3°¢v&—G3b†÷WBÂÂFÕ¶G7EÒ’Â³ÒFÅ¶G7EÓ°¢–b†G7Bâ2¢v&—G3b†÷WBÂÂ7–ÒãâRbƒ“’Â³ÒfFV%¶G7EÓ°¢ÒVÇ6R°¢v&—G3b†÷WBÂÂÆÕ·7–ÕÒ’Â³ÒÆÅ·7–ÕÓ°¢Ð¢Ð¢v&—G3b†÷WBÂÂÆÕ³#SeÒ“°¢&WGW&â²ÆÅ³#SeÓ°§Ó°§f"FVòÒò¢õõU$Uõò¢òæWr“3"…³cSSCÂ3ƒÂ3ƒ‚Â3BÂ#c#sbÂCƒsBÂCƒƒ3"Â#CScÂ#sc3%Ò“°§f"WBÒò¢õõU$Uõò¢òæWrS‚ƒ“°§f"FfÇBÒgVæ7F–öâ†FBÂÇfÂÂÇfÂÂ&RÂ÷7BÂ7B’°¢f"2Ò7Bç¢ÓÒçVÆÂòFBæÆVæwF‚¢7Bç£°¢f"òÒæWrS‚‡&R²2²R¢ƒ²ÖF‚æ6V–Â‡2òvS2’’²÷7B“°¢f"rÒòç7V&'&’‡&RÂòæÆVæwF‚Ò÷7B“°¢f"Ç7BÒ7BæÃ°¢f"÷2Ò‡7Bç"ÇÂ’brÂv’Ò7BçrÇÂ°¢–b†ÇfÂ’°¢–b‡÷2¢u³ÒÒ7Bç"ãâ3°¢f"÷BÒFVõ¶ÇfÂÒÓ°¢f"âÒ÷Bãâ2Â2Ò÷Bbƒ“°¢f"×6µóÒƒÃÂÇfÂ’Ò°¢f"&WbÒ7BçÇÂæWrSbƒ3#sc‚’Â†VBÒ7Bæ‚ÇÂæWrSb†×6µó²“°¢f"'3óÒÖF‚æ6V–Â‡ÇfÂò2’Â'3%óÒ"¢'3ó°¢f"‡6‚ÒgVæ7F–öâ†“"’°¢&WGW&â†FE¶“%ÒâFE¶“"²ÒÃÂ'3óâFE¶“"²%ÒÃÂ'3%ó’b×6µó°¢Ó°¢f"7–×2ÒæWr“3"ƒ#VS2“°¢f"ÆbÒæWrSbƒ#ƒ‚’ÂFbÒæWrSbƒ3"“°¢f"Æ5óÒÂV"ÒÂ’Ò7Bæ’ÇÂÂÆ’ÒÂ'2Òv“°¢f÷"ƒ²’²"Â3²²¶’’°¢f"‡bÒ‡6‚†’“°¢f"–ÖöBÒ’b3#scrÂ–ÖöBÒ†VE¶‡eÓ°¢&We¶–ÖöEÒÒ–ÖöC°¢†VE¶‡eÒÒ–ÖöC°¢–b‡v’ÃÒ’’°¢f"&VÒÒ2Ò“°¢–b‚†Æ5óâvS2ÇÂÆ’â#CSsb’bb‡&VÒâC#2ÇÂÇ7B’’°¢÷2Òv&Æ²†FBÂrÂÂ7–×2ÂÆbÂFbÂV"ÂÆ’Â'2Â’Ò'2Â÷2“°¢Æ’ÒÆ5óÒV"ÒÂ'2Ò“°¢f÷"‡f"¢Ò²¢Â#ƒc²²¶¢¢Æe¶¥ÒÒ°¢f÷"‡f"¢Ò²¢Â3²²¶¢¢Fe¶¥ÒÒ°¢Ð¢f"ÂÒ"ÂBÒÂ6…óÒ2ÂF–bÒ–ÖöBÒ–ÖöBb3#scs°¢–b‡&VÒâ"bb‡bÓÒ‡6‚†’ÒF–b’’°¢f"Ö†âÒÖF‚æÖ–â†âÂ&VÒ’Ò°¢f"Ö†BÒÖF‚æÖ–âƒ3#scrÂ’“°¢f"ÖÂÒÖF‚æÖ–âƒ#S‚Â&VÒ“°¢v†–ÆR†F–bÃÒÖ†BbbÒÖ6…óbb–ÖöBÒ–ÖöB’°¢–b†FE¶’²ÅÒÓÒFE¶’²ÂÒF–eÒ’°¢f"æÂÒ°¢f÷"ƒ²æÂÂÖÂbbFE¶’²æÅÒÓÒFE¶’²æÂÒF–eÓ²²¶æÂ¢°¢–b†æÂâÂ’°¢ÂÒæÂÂBÒF–c°¢–b†æÂâÖ†â¢'&V³°¢f"ÖÖBÒÖF‚æÖ–â†F–bÂæÂÒ"“°¢f"ÖBÒ°¢f÷"‡f"¢Ò²¢ÂÖÖC²²¶¢’°¢f"F’Ò’ÒF–b²¢b3#scs°¢f"F’Ò&We·F•Ó°¢f"6BÒF’ÒF’b3#scs°¢–b†6BâÖB¢ÖBÒ6BÂ–ÖöBÒF“°¢Ð¢Ð¢Ð¢–ÖöBÒ–ÖöBÂ–ÖöBÒ&We¶–ÖöEÓ°¢F–b³Ò–ÖöBÒ–ÖöBb3#scs°¢Ð¢Ð¢–b†B’°¢7–×5¶Æ’²µÒÒ#cƒC3SCSbÂ&WffÅ¶ÅÒÃÂ‚Â&WffE¶EÓ°¢f"Æ–âÒ&WffÅ¶ÅÒb3ÂF–âÒ&WffE¶EÒb3°¢V"³ÒfÆV%¶Æ–åÒ²fFV%¶F–åÓ°¢²¶Æe³#Sr²Æ–åÓ°¢²¶Fe¶F–åÓ°¢v’Ò’²Ã°¢²¶Æ5ó°¢ÒVÇ6R°¢7–×5¶Æ’²µÒÒFE¶•Ó°¢²¶Æe¶FE¶•ÕÓ°¢Ð¢Ð¢Ð¢f÷"†’ÒÖF‚æÖ‚†’Âv’“²’Â3²²¶’’°¢7–×5¶Æ’²µÒÒFE¶•Ó°¢²¶Æe¶FE¶•ÕÓ°¢Ð¢÷2Òv&Æ²†FBÂrÂÇ7BÂ7–×2ÂÆbÂFbÂV"ÂÆ’Â'2Â’Ò'2Â÷2“°¢–b‚Ç7B’°¢7Bç"Ò÷2brÂu·÷2ò‚ÂÒÃÂ3°¢÷2ÓÒs°¢7Bæ‚Ò†VBÂ7BçÒ&WbÂ7Bæ’Ò“°¢Ð¢ÒVÇ6R°¢f"¢ÒÖF‚æÖ‚‡2Âv’²Ç7B“°¢f÷"‡f"’Òv“²’Â£²’³ÒcSS3R’°¢f"RÒ’²cSS3S°¢–b†RãÒ2’°¢u·÷2ò‚ÂÒÒÇ7C°¢RÒ3°¢Ð¢÷2Òvf&Æ²‡rÂ÷2²ÂFBç7V&'&’†’ÂR’“°¢Ð¢7Bæ’Ò3°¢Ð¢&WGW&â6Æ2†òÂÂ&R²6†gB‡÷2’²÷7B“°§Ó°§f"7&7BÒò¢õõU$Uõò¢ò†gVæ7F–öâ‚’°¢f"BÒæWr–çC3$'&’ƒ#Sb“°¢f÷"‡f"’Ò²’Â#Sc²²¶’’°¢f"2Ò’Â²Ò“°¢v†–ÆR‚ÒÖ²¢2Ò†2bbbÓ3ccsC“"’â2ããâ°¢E¶•ÒÒ3°¢Ð¢&WGW&âC°§Ò’‚“°§f"7&2ÒgVæ7F–öâ‚’°¢f"2ÒÓ°¢&WGW&â°¢¢gVæ7F–öâ†B’°¢f"7"Ò3°¢f÷"‡f"’Ò²’ÂBæÆVæwFƒ²²¶’¢7"Ò7&7E¶7"b#SRâE¶•ÕÒâ7"ããâƒ°¢2Ò7#°¢ÒÀ¢C¢gVæ7F–öâ‚’°¢&WGW&âæ3°¢Ð¢Ó°§Ó°§f"F÷BÒgVæ7F–öâ†FBÂ÷BÂ&RÂ÷7BÂ7B’°¢–b‚7B’°¢7BÒ²Ã¢Ó°¢–b†÷BæF–7F–öæ'’’°¢f"F–7BÒ÷BæF–7F–öæ'’ç7V&'&’‚Ó3#sc‚“°¢f"æWtFBÒæWrS‚†F–7BæÆVæwF‚²FBæÆVæwF‚“°¢æWtFBç6WB†F–7B“°¢æWtFBç6WB†FBÂF–7BæÆVæwF‚“°¢FBÒæWtFC°¢7BçrÒF–7BæÆVæwFƒ°¢Ð¢Ð¢&WGW&âFfÇB†FBÂ÷BæÆWfVÂÓÒçVÆÂòb¢÷BæÆWfVÂÂ÷BæÖVÒÓÒçVÆÂò7BæÂòÖF‚æ6V–Â„ÖF‚æÖ‚ƒ‚ÂÖF‚æÖ–âƒ2ÂÖF‚æÆör†FBæÆVæwF‚’’’¢ãR’¢#¢"²÷BæÖVÒÂ&RÂ÷7BÂ7B“°§Ó°§f"×&rÒgVæ7F–öâ†Â"’°¢f"òÒ·Ó°¢f÷"‡f"²–â¢õ¶µÒÒ¶µÓ°¢f÷"‡f"²–â"¢õ¶µÒÒ%¶µÓ°¢&WGW&âó°§Ó°§f"v'—FW2ÒgVæ7F–öâ†BÂ"Âb’°¢f÷"ƒ²c²²¶"¢E¶%ÒÒbÂbãããÒƒ°§Ó°§f"v'—FW3‚ÒgVæ7F–öâ†BÂ"Âb’°¢f÷"ƒ²c²²¶"¢bÓÒE¶%ÒÒbR#SbÂbóÒ#Sc°§Ó°¦gVæ7F–öâFVfÆFU7–æ2†FFÂ÷G2’°¢&WGW&âF÷B†FFÂ÷G2ÇÂ·ÒÂÂ“°§Ð§f"fÇFâÒgVæ7F–öâ†BÂÂBÂò’°¢f÷"‡f"²–âB’°¢f"fÂÒE¶µÒÂâÒ²²Â÷Òó°¢–b„'&’æ—4'&’‡fÂ’¢÷Ò×&r†òÂfÅ³Ò’ÂfÂÒfÅ³Ó°¢–b„'&”'VffW"æ—5f–Wr‡fÂ’¢E¶åÒÒ·fÂÂ÷Ó°¢VÇ6R°¢E¶â³Ò"ò%ÒÒ¶æWrS‚ƒ’Â÷Ó°¢fÇFâ‡fÂÂâÂBÂò“°¢Ð¢Ð§Ó°§f"FRÒG—VöbFW‡DVæ6öFW"Ò'VæFVf–æVB"bbò¢õõU$Uõò¢òæWrFW‡DVæ6öFW"‚“°§f"FBÒG—VöbFW‡DFV6öFW"Ò'VæFVf–æVB"bbò¢õõU$Uõò¢òæWrFW‡DFV6öFW"‚“°§f"FG2Ò°§G'’°¢FBæFV6öFR†WBÂ²7G&VÓ¢G'VRÒ“°¢FG2Ò°§Ò6F6‚†R’°§Ð§f"GWFc‚ÒgVæ7F–öâ†B’°¢f÷"‡f""Ò""Â’Ò²²’°¢f"2ÒE¶’²µÓ°¢f"V"Ò†2â#r’²†2â##2’²†2â#3’“°¢–b†’²V"âBæÆVæwF‚¢&WGW&â²3¢"Â#¢6Æ2†BÂ’Ò’Ó°¢–b‚V"¢"³Ò7G&–æræg&öÔ6†$6öFR†2“°¢VÇ6R–b†V"ÓÒ2’°¢2Ò‚†2bR’ÃÂ‚Â†E¶’²µÒbc2’ÃÂ"Â†E¶’²µÒbc2’ÃÂbÂE¶’²µÒbc2’ÒcSS3bÂ"³Ò7G&–æræg&öÔ6†$6öFRƒSS#“bÂ2ãâÂSc3#Â2b#2“°¢ÒVÇ6R–b†V"b¢"³Ò7G&–æræg&öÔ6†$6öFR‚†2b3’ÃÂbÂE¶’²µÒbc2“°¢VÇ6P¢"³Ò7G&–æræg&öÔ6†$6öFR‚†2bR’ÃÂ"Â†E¶’²µÒbc2’ÃÂbÂE¶’²µÒbc2“°¢Ð§Ó°¦gVæ7F–öâ7G%FõS‚‡7G#"ÂÆF–ã’°¢f"“°¢–b‡FR¢&WGW&âFRæVæ6öFR‡7G#"“°¢f"ÂÒ7G#"æÆVæwFƒ°¢f""ÒæWrS‚‡7G#"æÆVæwF‚²‡7G#"æÆVæwF‚ãâ’“°¢f"’Ò°¢f"rÒgVæ7F–öâ‡b’°¢%¶’²µÒÒc°¢Ó°¢f÷"‡f"’Ò²’ÂÃ²²¶’’°¢–b†’²Râ"æÆVæwF‚’°¢f"âÒæWrS‚†’²‚²†ÂÒ’ÃÂ’“°¢âç6WB†"“°¢"Òã°¢Ð¢f"2Ò7G#"æ6†$6öFTB†’“°¢–b†2Â#‚ÇÂÆF–ã¢r†2“°¢VÇ6R–b†2Â#C‚¢rƒ“"Â2ãâb’Ârƒ#‚Â2bc2“°¢VÇ6R–b†2âSS#“Rbb2ÂSs3CB¢2ÒcSS3b²‚†2b#2’ÃÂ’Â7G#"æ6†$6öFTB‚²¶’’b#2Ârƒ#CÂ2ãâ‚’Ârƒ#‚Â2ãâ"bc2’Ârƒ#‚Â2ãâbbc2’Ârƒ#‚Â2bc2“°¢VÇ6P¢rƒ##BÂ2ãâ"’Ârƒ#‚Â2ãâbbc2’Ârƒ#‚Â2bc2“°¢Ð¢&WGW&â6Æ2†"ÂÂ’“°§Ð¦gVæ7F–öâ7G$g&öÕS‚†FBÂÆF–ã’°¢f"#°¢–b‡FB’°¢&WGW&âFBæFV6öFR†FB“°¢ÒVÇ6R°¢f"ö"ÒGWFc‚†FB’Â2Òö"ç2Â"Òö"ç#°¢–b‡"æÆVæwF‚¢W'"ƒ‚“°¢&WGW&â3°¢Ð§Ð§f"W†fÂÒgVæ7F–öâ†W‚’°¢f"ÆRÒ°¢–b†W‚’°¢f÷"‡f"²–âW‚’°¢f"ÂÒW…¶µÒæÆVæwFƒ°¢ÆR³ÒÂ²C°¢Ð¢Ð¢–b†ÆRâcSS3R¢W'"ƒ’“°¢&WGW&âÆS°§Ó°§f"£cFW2ÒgVæ7F–öâ‡7RÂ62ÂÆ‚’°¢&WGW&âÖF‚æÖ‚‡7RÂ62ÂÆ‚’âC#“C“cs#“RòÆ‚Âò#¢#‚¢°§Ó°§f"w¦‚ÒgVæ7F–öâ†BÂ"ÂbÂfâÂRÂ2Â6RÂ6ò’°¢f"fÃ"ÒfâæÆVæwF‚Â6öÂÒ6òbb6òæÆVæwFƒ°¢f"W‚ÒbæW‡G&Â7RÒbç6—¦S°¢–b†W‚bbW…³Ò¢W'"ƒ’“°¢v'—FW2†BÂ"Â6RãÒò33c3“#C‚¢cs3#CsS"’Â"³ÒC°¢–b†6RãÒ¢E¶"²µÒÒ#ÂE¶"²µÒÒbæ÷3°¢E¶%ÒÒ#Â"³Ò#°¢E¶"²µÒÒbæfÆrÃÂÂ†2Âbb‚’ÂE¶"²µÒÒRbbƒ°¢E¶"²µÒÒbæ6ö×&W76–öâÂE¶"²µÒÒbæ6ö×&W76–öâãâƒ°¢f"GBÒæWrFFR†bæ×F–ÖRÓÒçVÆÂòFFRææ÷r‚’¢bæ×F–ÖR’Â’ÒGBævWDgVÆÅ–V"‚’Ò“ƒ°¢–b‡’ÂÇÂ’â’¢W'"ƒ“°¢v'—FW2†BÂ"Â’ÃÂ#RÂGBævWDÖöçF‚‚’²ÃÂ#ÂGBævWDFFR‚’ÃÂbÂGBævWD†÷W'2‚’ÃÂÂGBævWDÖ–çWFW2‚’ÃÂRÂGBævWE6V6öæG2‚’ãâ’Â"³ÒC°¢–b†2ãÒ’°¢f"£cG2Ò£cFW2‡7RÂ2Â6R“°¢–b‡£cG2’°¢f"£cFRÒæWrS‚‡£cG2ÒB“°¢W‚Ò×&r†W‚ÇÂ·ÒÂ²¢£cFRÒ“°¢v'—FW3‚‡£cFRÂÂ7R“°¢v'—FW3‚‡£cFRÂ‚Â2“°¢–b†6RãÒ’°¢v'—FW3‚‡£cFRÂbÂ6R“°¢6RÒC#“C“cs#“S°¢Ð¢7RÒ2ÒC#“C“cs#“S°¢Ð¢v'—FW2†BÂ"Âbæ7&2“°¢v'—FW2†BÂ"²BÂ2“°¢v'—FW2†BÂ"²‚Â7R“°¢Ð¢v'—FW2†BÂ"²"ÂfÃ"“°¢v'—FW2†BÂ"²BÂW†fÂ†W‚’’Â"³Òc°¢–b†6RãÒ’°¢v'—FW2†BÂ"Â6öÂ“°¢v'—FW2†BÂ"²bÂbæGG'2“°¢v'—FW2†BÂ"²Â6R’Â"³ÒC°¢Ð¢Bç6WB†fâÂ"“°¢"³ÒfÃ#°¢f÷"‡f"²–âW‚’°¢f"W†bÒW…¶µÒÂÂÒW†bæÆVæwFƒ°¢v'—FW2†BÂ"Â¶²“°¢v'—FW2†BÂ"²"ÂÂ“°¢Bç6WB†W†bÂ"²B’Â"³ÒB²Ã°¢Ð¢–b†6öÂ¢Bç6WB†6òÂ"’Â"³Ò6öÃ°¢&WGW&â#°§Ó°§f"¦fÂÒgVæ7F–öâ†2ÂR’°¢&WGW&â2âcSS3RÇÂRâC#“C“cs#“Rò“‚¢##°§Ó°§f"w¦bÒgVæ7F–öâ†òÂ"ÂÂ2ÂBÂR’°¢–b†2âcSS3RÇÂRâC#“C“cs#“R’°¢v'—FW2†òÂ"ÂsSs“"“°¢õ¶"²EÒÒCC°¢õ¶"²%ÒÒõ¶"²EÒÒCS°¢v'—FW3‚†òÂ"²#BÂ2“°¢v'—FW3‚†òÂ"²3"Â2“°¢v'—FW3‚†òÂ"²CÂB“°¢v'—FW3‚†òÂ"²C‚ÂR“°¢v'—FW2†òÂ"²SbÂsƒS3‚“°¢v'—FW3‚†òÂ"²cBÂ"²“°¢õ¶"²s%ÒÒ°¢2ÒcSS3RÂBÒRÒC#“C“cs#“RÂ"³Òsc°¢Ð¢v'—FW2†òÂ"Â#Sb“°¢v'—FW2†òÂ"²‚Â2“°¢v'—FW2†òÂ"²Â2“°¢v'—FW2†òÂ"²"ÂB“°¢v'—FW2†òÂ"²bÂR“°§Ó°¦gVæ7F–öâ¦—7–æ2†FFÂ÷G2’°¢–b‚÷G2¢÷G2Ò·Ó°¢f""Òò¢õõU$Uõò¢òö&¦V7Bæ7&VFR†çVÆÂ“°¢f"f–ÆW2ÒµÓ°¢fÇFâ†FFÂ""Â"Â÷G2“°¢f"òÒ°¢f"F÷BÒ°¢f÷"‡f"fâ–â"’°¢f"ö"Ò%¶fåÒÂf–ÆRÒö%³ÒÂÒö%³Ó°¢f"6ö×&W76–öâÒæÆWfVÂÓÒò¢ƒ°¢f"bÒ7G%FõS‚†fâ’Â2ÒbæÆVæwFƒ°¢f"6öÒÒæ6öÖÖVçBÂÒÒ6öÒbb7G%FõS‚†6öÒ’Â×2ÒÒòÒæÆVæwF‚¢°¢f"W†ÂÒW†fÂ‡æW‡G&“°¢–b‡2âcSS3R¢W'"ƒ“°¢–b†×2âcSS3R¢W'"ƒR“°¢f"BÒ6ö×&W76–öâòFVfÆFU7–æ2†f–ÆRÂ’¢f–ÆRÂÂÒBæÆVæwFƒ°¢f"2Ò7&2‚“°¢2ç†f–ÆR“°¢f–ÆW2çW6‚†×&r‡Â°¢6—¦S¢f–ÆRæÆVæwF‚À¢7&3¢2æB‚’À¢3¢BÀ¢bÀ¢ÒÀ¢S¢2ÒfâæÆVæwF‚ÇÂÒbb6öÒæÆVæwF‚Ò×2À¢òÀ¢6ö×&W76–öà¢Ò’“°¢f"Æ–æ2Ò3²2²W†Â²£cFW2†f–ÆRæÆVæwF‚ÂÂÂÓ’²Ã°¢F÷B³ÒÆ–æ2²Cb²2²W†Â²£cFW2†f–ÆRæÆVæwF‚ÂÂÂò’²×3°¢ò³ÒÆ–æ3°¢Ð¢f"÷WBÒæWrS‚‡F÷B²¦fÂ†f–ÆW2æÆVæwF‚Âò’’ÂöRÒòÂ6FÂÒF÷BÒó°¢f÷"‡f"’Ò²’Âf–ÆW2æÆVæwFƒ²²¶’’°¢f"bÒf–ÆW5¶•Ó°¢÷WBç6WB†bæ2Âw¦‚†÷WBÂbæòÂbÂbæbÂbçRÂbæ2æÆVæwF‚ÂÓ’“°¢òÒw¦‚†÷WBÂòÂbÂbæbÂbçRÂbæ2æÆVæwF‚ÂbæòÂbæÒ“°¢Ð¢w¦b†÷WBÂòÂÂf–ÆW2æÆVæwF‚Â6FÂÂöR“°¢&WGW&â÷WC°§Ð¦7–æ2gVæ7F–öâ6†#Sb†'—FW2’°¢f"ö#°¢–b‚…ö"ÒvÆö&ÅF†—2æ7'—Fò’ÓÒçVÆÂòfö–B¢ö"ç7V'FÆR’°¢6öç7BF–vW7BÒv—BvÆö&ÅF†—2æ7'—Fòç7V'FÆRæF–vW7B‚%4„Ó#Sb"Â'—FW2“°¢&WGW&â²ââææWrV–çC„'&’†F–vW7B•ÒæÖ‚†"’Óâ"çFõ7G&–ærƒb’çE7F'Bƒ"Â#"’’æ¦ö–â‚""“°¢Ð¢F‡&÷ræWrW'&÷"‚%vV$7'—Fò4„Ó#Sb—2Væf–Æ&ÆR"“°§Ð¦gVæ7F–öâW‡FVç6–öäöb†Ö–ÖR’°¢6öç7BÖ"Ò²&–ÖvR÷ær#¢'ær"Â&–ÖvRö§Vr#¢&§r"Â&–ÖvR÷vV'#¢'vV'"Â&–ÖvR÷7fr·†ÖÂ#¢'7fr"Â&Æ–6F–öâö§6öâ#¢&§6öâ"Ó°¢&WGW&âÖ%¶Ö–ÖUÒóò&&–â#°§Ð¦7–æ2gVæ7F–öâ6µ&6çf2†Fö2Â76WG2’°¢6öç7B¦—Ò·Ó°¢6öç7BÖæ–fW7D76WG2ÒµÓ°¢f÷"†6öç7B76WBöb76WG2’°¢–b†76WBæFFæ'—FTÆVæwF‚âÔ…ô54UEõ4µô%•DU2’F‡&÷ræWrW'&÷"†76WB"G¶76WBæ–GÒ"W†6VVG2Ô"Æ–Ö—F“°¢6öç7BF–vW7BÒv—B6†#Sb†76WBæFF“°¢–b†F–vW7BÓÒ76WBç6†#Sb’F‡&÷ræWrW'&÷"†76WB"G¶76WBæ–GÒ"4„Ó#SbÖ—6ÖF6†“°¢–b†76WBæÖ–ÖRÓÓÒ&–ÖvR÷7fr·†ÖÂ"’6æ—F—¦U7fr‡7G$g&öÕS‚†76WBæFF’“°¢6öç7BFƒ"Ò76WG2òG¶F–vW7GÒâG¶W‡FVç6–öäöb†76WBæÖ–ÖR—Ö°¢–b‡¦—·Fƒ%Ò’F‡&÷ræWrW'&÷"‚$GWÆ–6FR76WBF‚"“°¢¦—·Fƒ%ÒÒ76WBæFF°¢Öæ–fW7D76WG2çW6‚‡²–C¢76WBæ–BÂÖ–ÖS¢76WBæÖ–ÖRÂ6†#Sc¢F–vW7BÂ6—¦S¢76WBæFFæ'—FTÆVæwF‚Â&Vc¢76WBç&VbÂFƒ¢Fƒ"Ò“°¢Ð¢6öç7BÖæ–fW7BÒ²f÷&ÖC¢'&—gVÆWBÖ6çf2Ö76WB×6²"ÂfW'6–öã¢#ãã"ÂFö7VÖVçC¢Fö2Â76WG3¢Öæ–fW7D76WG2Ó°¢¦—²&Öæ–fW7Bæ§6öâ%ÒÒ7G%FõS‚†6æöæ–6Ä§6öâ†Öæ–fW7B’“°¢&WGW&â¦—7–æ2‡¦—Â²ÆWfVÃ¢bÒ“°§Ð¦6Æ726çf5FööÄW'&÷"W‡FVæG2W'&÷"°¢6öç7G'V7F÷"†6öFS"ÂÖW76vRÂ&WG'–&ÆRÒfÇ6RÂFWF–Ç2’°¢7WW"†ÖW76vR“°¢F†—2æ6öFRÒ6öFS#°¢F†—2ç&WG'–&ÆRÒ&WG'–&ÆS°¢F†—2æFWF–Ç2ÒFWF–Ç3°¢F†—2ææÖRÒ$6çf5FööÄW'&÷"#°¢Ð¢Fô¥4ôâ‚’°¢&WGW&â²6öFS¢F†—2æ6öFRÂÖW76vS¢F†—2æÖW76vRÂ&WG'–&ÆS¢F†—2ç&WG'–&ÆRÂFWF–Ç3¢F†—2æFWF–Ç2Ó°¢Ð§Ð¦gVæ7F–öâ6†V6´Fö7VÖVçD66W72†7G‚Â–C"’°¢6öç7BÆÆ÷rÒ7G‚æÆÆ÷vVDFö7VÖVçD–G3°¢–b„'&’æ—4'&’†ÆÆ÷r’’°¢–b‚ÆÆ÷ræ–æ6ÇVFW2†–C"’’F‡&÷ræWr6çf5FööÄW'&÷"‚%U$Ô•54”ôåôDTä”TB"Â6W76–öâG¶7G‚ç6W76–öä–GÒ6ææ÷B66W72Fö7VÖVçB"G¶–C'Ò&ÂfÇ6RÂ²Fö7VÖVçD–C¢–C"Ò“°¢ÒVÇ6R–b‡G—VöbÆÆ÷rÓÓÒ&gVæ7F–öâ"’°¢–b‚ÆÆ÷r†–C"Â7G‚ç6W76–öä–B’’F‡&÷ræWr6çf5FööÄW'&÷"‚%U$Ô•54”ôåôDTä”TB"Â6W76–öâG¶7G‚ç6W76–öä–GÒ6ææ÷B66W72Fö7VÖVçB"G¶–C'Ò&ÂfÇ6RÂ²Fö7VÖVçD–C¢–C"Ò“°¢Ð§Ð¦gVæ7F–öâ7&VFUFööÄ6öçFW‡B†Væv–æRÂ6W76–öä–BÒ&Æö6Â×6W76–öâ"ÂÆÆ÷vVDFö7VÖVçD–G2Â†÷7B’°¢&WGW&â²Væv–æRÂ6W76–öä–BÂÆÆ÷vVDFö7VÖVçD–G2Â6VÆV7F–öã¢ò¢õõU$Uõò¢òæWrÖ‚’Â6VÆV7F–öå&Wf—6–öã¢ò¢õõU$Uõò¢òæWrÖ‚’Â6VÆV7F–öä7W'6÷#¢ò¢õõU$Uõò¢òæWrÖ‚’Â†÷7BÓ°§Ð¦6öç7BDTdTÅEõõ%E2Ò°¢²–C¢&÷WB"ÂF—&V7F–öã¢&÷WB"Â6–FS¢&WFò"ÂÆ&VÃ¢$÷WGWB"ÂFFG—S¢&ç’"ÒÀ¢²–C¢&–â"ÂF—&V7F–öã¢&–â"Â6–FS¢&WFò"ÂÆ&VÃ¢$–çWB"ÂFFG—S¢&ç’"Ð¥Ó°¦6öç7BDU…Eôd”TÄBÒ²¶W“¢&Æ&VÂ"ÂÆ&VÃ¢$Æ&VÂ"Â¶–æC¢'FW‡B"Ó°¦6öç7B4ôÄõ%ôd”TÄBÒ²¶W“¢&6öÆ÷""ÂÆ&VÃ¢$6öÆ÷""Â¶–æC¢&6öÆ÷""Ó°¦gVæ7F–öâFVb†ò’°¢6öç7B&÷566†VÖÒ°¢G—S¢&ö&¦V7B"À¢FF—F–öæÅ&÷W'F–W3¢fÇ6RÀ¢&÷W'F–W3¢°¢Æ&VÃ¢²G—S¢'7G&–ær"ÂÖ„ÆVæwFƒ¢S"ÒÀ¢ââæòç&÷W'F–W2óò·Ð¢Ð¢Ó°¢&WGW&â°¢G—S¢òçG—RÀ¢fW'6–öã¢òçfW'6–öâóòÀ¢6FVv÷'“¢òæ6FVv÷'’À¢Æ&VÃ¢òæÆ&VÂÀ¢FVfVÇE6—¦S¢²v–GFƒ¢òçv–GF‚óò##Â†V–v‡C¢òæ†V–v‡BóòÒÀ¢&÷566†VÖÀ¢FVfVÇE&÷3¢²ââæòæFVfVÇE&÷2óò·ÒÒÀ¢÷'G3¢DTdTÅEõõ%E2À¢VF—F&ÆTf–VÆG3¢òæf–VÆG2óòµDU…Eôd”TÄEÒÀ¢7VÖÖ&—¦S¢òç7VÖÖ&—¦Róò‚†æöFRÂ&÷2ÒæöFRç&÷2’ÓâG—Vöb&÷2æÆ&VÂÓÓÒ'7G&–ær"ò&÷2æÆ&VÂ¢G—Vöb&÷2çFW‡BÓÓÒ'7G&–ær"ò&÷2çFW‡Bç6Æ–6RƒÂƒ’¢æöFRçG—R’À¢6&–Æ—F–W3¢°¢6VÆV7F&ÆS¢G'VRÀ¢&W6—¦&ÆS¢G'VRÀ¢&÷FF&ÆS¢òæ6FVv÷'’ÓÓÒ'&–Ö—F—fR"ÇÂòæ6FVv÷'’ÓÓÒ'FW‡B"À¢6öææV7F&ÆS¢G'VRÀ¢VF—F&ÆS¢G'VRÀ¢ââæòæ6&–Æ—F–W2óò·Ð¢Ð¢Ó°§Ð¦6öç7BdÅTUôd”TÄBÒ²¶W“¢'fÇVR"ÂÆ&VÃ¢%fÇVR"Â¶–æC¢&çVÖ&W""Ó°¦6öç7B4DÄôrÒ°¢òòÒÒÒÒ&–Ö—F—fW2ÒÒÒÐ¢'&–Ö—F—fRç&V7B#¢FVb‡²G—S¢'&–Ö—F—fRç&V7B"Â6FVv÷'“¢'&–Ö—F—fR"ÂÆ&VÃ¢%&V7FævÆR"Â&÷W'F–W3¢²FW67&—F–öã¢²G—S¢'7G&–ær"ÂÖ„ÆVæwFƒ¢&S2ÒÂf–ÆÃ¢²G—S¢'7G&–ær"ÒÂ7G&ö¶S¢²G—S¢'7G&–ær"ÒÂ7G&ö¶Uv–GFƒ¢²G—S¢&çVÖ&W""ÒÂ&F—W3¢²G—S¢&çVÖ&W""ÒÂ÷6—G“¢²G—S¢&çVÖ&W""ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢%&V7FævÆR"Âf–ÆÃ¢'f"‚Ò×&2×7W&f6R’"Â7G&ö¶S¢'f"‚Ò×&2Ö÷&væ–2’"Â7G&ö¶Uv–GFƒ¢ãRÂ&F—W3¢"ÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢&FW67&—F–öâ"ÂÆ&VÃ¢$FW67&—F–öâ"Â¶–æC¢'FW‡F&V"ÒÂ²¶W“¢&f–ÆÂ"ÂÆ&VÃ¢$f–ÆÂ"Â¶–æC¢&6öÆ÷""ÒÂ²¶W“¢'7G&ö¶R"ÂÆ&VÃ¢%7G&ö¶R"Â¶–æC¢&6öÆ÷""ÕÒÒ’À¢'&–Ö—F—fRæVÆÆ—6R#¢FVb‡²G—S¢'&–Ö—F—fRæVÆÆ—6R"Â6FVv÷'“¢'&–Ö—F—fR"ÂÆ&VÃ¢$VÆÆ—6R"Â&÷W'F–W3¢²f–ÆÃ¢²G—S¢'7G&–ær"ÒÂ7G&ö¶S¢²G—S¢'7G&–ær"ÒÂ7G&ö¶Uv–GFƒ¢²G—S¢&çVÖ&W""ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$VÆÆ—6R"Âf–ÆÃ¢'f"‚Ò×&2Ö÷&væ–2’"Â7G&ö¶S¢'f"‚Ò×&2Ö&÷&FW"’"Â7G&ö¶Uv–GFƒ¢ãRÒÂf–VÆG3¢µDU…Eôd”TÄBÂ4ôÄõ%ôd”TÄEÒÒ’À¢'&–Ö—F—fRçFW‡B#¢FVb‡²G—S¢'&–Ö—F—fRçFW‡B"Â6FVv÷'“¢'FW‡B"ÂÆ&VÃ¢%FW‡B"Âv–GFƒ¢##Â†V–v‡C¢cBÂ&÷W'F–W3¢²FW‡C¢²G—S¢'7G&–ær"ÒÂföçE6—¦S¢²G—S¢&çVÖ&W""ÒÂÆ–vã¢²VçVÓ¢²&ÆVgB"Â&6VçFW""Â'&–v‡B%ÒÒÂ&öÆC¢²G—S¢&&ööÆVâ"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢%FW‡B"ÂFW‡C¢%FW‡B"ÂföçE6—¦S¢BÂÆ–vã¢&ÆVgB"Â&öÆC¢fÇ6RÒÂf–VÆG3¢·²¶W“¢'FW‡B"ÂÆ&VÃ¢$6öçFVçB"Â¶–æC¢'FW‡F&V"ÒÂ²¶W“¢&föçE6—¦R"ÂÆ&VÃ¢$föçB6—¦R"Â¶–æC¢&çVÖ&W""ÂÖ–ã¢ÂÖƒ¢C‚ÕÒÒ’À¢'&–Ö—F—fRæ'&÷r#¢FVb‡²G—S¢'&–Ö—F—fRæ'&÷r"Â6FVv÷'“¢'&–Ö—F—fR"ÂÆ&VÃ¢$'&÷r"Âv–GFƒ¢cÂ†V–v‡C¢CÂ&÷W'F–W3¢²6öÆ÷#¢²G—S¢'7G&–ær"ÒÂ7G&ö¶Uv–GFƒ¢²G—S¢&çVÖ&W""ÒÂ†VE6—¦S¢²G—S¢&çVÖ&W""ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$'&÷r"Â6öÆ÷#¢'f"‚Ò×&2Ö×WFVB’"Â7G&ö¶Uv–GFƒ¢"Â†VE6—¦S¢ÒÂf–VÆG3¢´4ôÄõ%ôd”TÄEÒÒ’À¢'&–Ö—F—fRæ–ÖvR#¢FVb‡²G—S¢'&–Ö—F—fRæ–ÖvR"Â6FVv÷'“¢'&–Ö—F—fR"ÂÆ&VÃ¢$–ÖvR"Âv–GFƒ¢#CÂ†V–v‡C¢cÂ&÷W'F–W3¢²7&3¢²G—S¢'7G&–ær"ÒÂÇC¢²G—S¢'7G&–ær"ÒÂf—C¢²VçVÓ¢²&6÷fW""Â&6öçF–â%ÒÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$–ÖvR"ÂÇC¢""Âf—C¢&6÷fW""ÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢'7&2"ÂÆ&VÃ¢%6÷W&6R"Â¶–æC¢'FW‡B"ÂÆ6V†öÆFW#¢&76WG2óÇ6†#Scâ"ÕÒÒ’À¢'&–Ö—F—fRç7G&ö¶R#¢FVb‡²G—S¢'&–Ö—F—fRç7G&ö¶R"Â6FVv÷'“¢'&–Ö—F—fR"ÂÆ&VÃ¢$–æ²7G&ö¶R"Âv–GFƒ¢#Â†V–v‡C¢#Â&÷W'F–W3¢²ö–çG3¢²G—S¢&'&’"Â—FV×3¢²G—S¢&'&’"Â—FV×3¢²G—S¢&çVÖ&W""ÒÒÒÂ6öÆ÷#¢²G—S¢'7G&–ær"ÒÂ6—¦S¢²G—S¢&çVÖ&W""ÒÂF†–ææ–æs¢²G—S¢&çVÖ&W""ÒÂ6Öö÷F†–æs¢²G—S¢&çVÖ&W""ÒÒÂFVfVÇE&÷3¢²6öÆ÷#¢'f"‚Ò×&2×FW‡B’"Â6—¦S¢BÂF†–ææ–æs¢ãRÂ6Öö÷F†–æs¢ãRÂö–çG3¢µÒÒÂf–VÆG3¢´4ôÄõ%ôd”TÄBÂ²¶W“¢'6—¦R"ÂÆ&VÃ¢%7G&ö¶R6—¦R"Â¶–æC¢&çVÖ&W""ÂÖ–ã¢ÂÖƒ¢3ÕÒÒ’À¢'&–Ö—F—fRæw&÷W#¢FVb‡²G—S¢'&–Ö—F—fRæw&÷W"Â6FVv÷'“¢'&–Ö—F—fR"ÂÆ&VÃ¢$w&÷W"Âv–GFƒ¢#cÂ†V–v‡C¢ƒÂ&÷W'F–W3¢²F—FÆS¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$w&÷W"ÒÂf–VÆG3¢µDU…Eôd”TÄEÒÂ6&–Æ—F–W3¢²&÷FF&ÆS¢fÇ6RÒÒ’À¢'&–Ö—F—fRæg&ÖR#¢FVb‡²G—S¢'&–Ö—F—fRæg&ÖR"Â6FVv÷'“¢'&–Ö—F—fR"ÂÆ&VÃ¢$g&ÖR"Âv–GFƒ¢C#Â†V–v‡C¢3Â&÷W'F–W3¢²F—FÆS¢²G—S¢'7G&–ær"ÒÂ&6¶w&÷VæC¢²G—S¢'7G&–ær"ÒÂ6Æ—¢²G—S¢&&ööÆVâ"ÒÂ&W6WC¢²VçVÓ¢²&&6†—FV7GW&R"Â'66–VçF–f–2"Â&f–ææ6R"Â&÷&væ–2%ÒÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$g&ÖR"Â&6¶w&÷VæC¢'f"‚Ò×&2×7W&f6R’"Â6Æ—¢G'VRÂ&W6WC¢&&6†—FV7GW&R"ÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢&&6¶w&÷VæB"ÂÆ&VÃ¢$&6¶w&÷VæB"Â¶–æC¢&6öÆ÷""ÒÂ²¶W“¢'&W6WB"ÂÆ&VÃ¢$6öçFVçB&W6WB"Â¶–æC¢'6VÆV7B"Â÷F–öç3¢²&&6†—FV7GW&R"Â'66–VçF–f–2"Â&f–ææ6R"Â&÷&væ–2%ÒÒÂ²¶W“¢&6Æ—"ÂÆ&VÃ¢$6Æ—6†–ÆG&Vâ"Â¶–æC¢&&ööÆVâ"ÕÒÂ6&–Æ—F–W3¢²&÷FF&ÆS¢fÇ6RÒÒ’À¢òòÒÒÒÒ&–6‚FW‡BbFö7VÖVçG2ÒÒÒÐ¢'&–6‚æÖ&¶F÷vâ#¢FVb‡²G—S¢'&–6‚æÖ&¶F÷vâ"Â6FVv÷'“¢'FW‡B"ÂÆ&VÃ¢$Ö&¶F÷vâ"Âv–GFƒ¢3Â†V–v‡C¢ƒÂ&÷W'F–W3¢²Ö&¶F÷vã¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$Ö&¶F÷vâ"ÂÖ&¶F÷vã¢"22æ÷FW5ÆåÆå7G'V7GW&VBFW‡Bv—F†÷WB67&—BW†V7WF–öââ"ÒÂf–VÆG3¢·²¶W“¢&Ö&¶F÷vâ"ÂÆ&VÃ¢$Ö&¶F÷vâ"Â¶–æC¢'FW‡F&V"ÕÒÒ’À¢'&–6‚æÆFW‚#¢FVb‡²G—S¢'&–6‚æÆFW‚"Â6FVv÷'“¢'FW‡B"ÂÆ&VÃ¢$ÆFU‚"Âv–GFƒ¢#ƒÂ†V–v‡C¢#Â&÷W'F–W3¢²FWƒ¢²G—S¢'7G&–ær"ÒÂF—7Æ”ÖöFS¢²G—S¢&&ööÆVâ"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$f÷&×VÆ"ÂFWƒ¢$Â…ÅÆWF’Òbã#RƒÓ%ÅÆWF•ç³#Ò"ÂF—7Æ”ÖöFS¢G'VRÒÂf–VÆG3¢·²¶W“¢'FW‚"ÂÆ&VÃ¢%FU‚W‡&W76–öâ"Â¶–æC¢'FW‡F&V"ÕÒÒ’À¢'&–6‚æ6öFR#¢FVb‡²G—S¢'&–6‚æ6öFR"Â6FVv÷'“¢'FW‡B"ÂÆ&VÃ¢$6öFR"Âv–GFƒ¢3#Â†V–v‡C¢ƒÂ&÷W'F–W3¢²6öFS¢²G—S¢'7G&–ær"ÒÂÆæwVvS¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$6öFR"Â6öFS¢"òòFFöæÇ“²æòW†V7WF–öâ"ÂÆæwVvS¢'FW‡B"ÒÂf–VÆG3¢·²¶W“¢&6öFR"ÂÆ&VÃ¢$6öFR"Â¶–æC¢'FW‡F&V"ÒÂ²¶W“¢&ÆæwVvR"ÂÆ&VÃ¢$ÆæwVvR"Â¶–æC¢'FW‡B"ÕÒÒ’À¢'&–6‚çF&ÆR#¢FVb‡²G—S¢'&–6‚çF&ÆR"Â6FVv÷'“¢'FW‡B"ÂÆ&VÃ¢%F&ÆR"Âv–GFƒ¢3#Â†V–v‡C¢ƒÂ&÷W'F–W3¢²6öÇVÖç3¢²G—S¢&'&’"Â—FV×3¢²G—S¢'7G&–ær"ÒÒÂ&÷w3¢²G—S¢&'&’"Â—FV×3¢²G—S¢&'&’"ÒÒÂVæ—C¢²G—S¢'7G&–ær"ÒÂÆ–æ¶VC¢²G—S¢&&ööÆVâ"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢%F&ÆR"Â6öÇVÖç3¢²%&ÖWFW""Â%fÇVR%ÒÂ&÷w3¢µ²,ër"Âã%ÒÂ²$Æ÷72"Â##ƒVRÓuÕÒÂVæ—C¢""ÒÂf–VÆG3¢·²¶W“¢&6öÇVÖç2"ÂÆ&VÃ¢$6öÇVÖç2„¥4ôâ’"Â¶–æC¢&§6öâ"ÒÂ²¶W“¢'&÷w2"ÂÆ&VÃ¢%&÷w2„¥4ôâ’"Â¶–æC¢&§6öâ"ÒÂ²¶W“¢'Væ—B"ÂÆ&VÃ¢%Væ—B"Â¶–æC¢'FW‡B"ÒÂ²¶W“¢&Æ–æ¶VB"ÂÆ&VÃ¢$Æ–æ²Fò66Væ&–òf&–&ÆW2"Â¶–æC¢&&ööÆVâ"ÕÒÒ’À¢'&–6‚æFö7VÖVçB#¢FVb‡²G—S¢'&–6‚æFö7VÖVçB"Â6FVv÷'“¢'FW‡B"ÂÆ&VÃ¢$Fö7VÖVçB&Æö6²"Âv–GFƒ¢3ƒÂ†V–v‡C¢#cÂ&÷W'F–W3¢²&Æö6·3¢²G—S¢&'&’"Â—FV×3¢²G—S¢&ö&¦V7B"ÒÒÂF—FÆS¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$Fö7VÖVçB"Â&Æö6·3¢µÒÒÂf–VÆG3¢·²¶W“¢'F—FÆR"ÂÆ&VÃ¢%F—FÆR"Â¶–æC¢'FW‡B"ÒÂ²¶W“¢&&Æö6·2"ÂÆ&VÃ¢$&Æö6·2„¥4ôâ’"Â¶–æC¢&§6öâ"ÕÒÒ’À¢òòÒÒÒÒ6öçG&öÇ2ÒÒÒÐ¢&6öçG&öÂç6Æ–FW"#¢FVb‡²G—S¢&6öçG&öÂç6Æ–FW""Â6FVv÷'“¢&6öçG&öÂ"ÂÆ&VÃ¢%6Æ–FW""Âv–GFƒ¢#CÂ†V–v‡C¢Â&÷W'F–W3¢²Ö–ã¢²G—S¢&çVÖ&W""ÒÂÖƒ¢²G—S¢&çVÖ&W""ÒÂ7FW¢²G—S¢&çVÖ&W""ÒÂfÇVS¢²G—S¢&çVÖ&W""ÒÂVæ—C¢²G—S¢'7G&–ær"ÒÂ&V6—6–öã¢²G—S¢&çVÖ&W""ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢%&ÖWFW""ÂÖ–ã¢ÂÖƒ¢Â7FW¢ãÂfÇVS¢ã"Â&V6—6–öã¢2ÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢'fÇVR"ÂÆ&VÃ¢%fÇVR"Â¶–æC¢&çVÖ&W""ÒÂ²¶W“¢&Ö–â"ÂÆ&VÃ¢$Ö–â"Â¶–æC¢&çVÖ&W""ÒÂ²¶W“¢&Ö‚"ÂÆ&VÃ¢$Ö‚"Â¶–æC¢&çVÖ&W""ÒÂ²¶W“¢'7FW"ÂÆ&VÃ¢%7FW"Â¶–æC¢&çVÖ&W""ÒÂ²¶W“¢'Væ—B"ÂÆ&VÃ¢%Væ—B"Â¶–æC¢'FW‡B"ÕÒÒ’À¢&6öçG&öÂæ¶æö"#¢FVb‡²G—S¢&6öçG&öÂæ¶æö""Â6FVv÷'“¢&6öçG&öÂ"ÂÆ&VÃ¢$¶æö""Âv–GFƒ¢3Â†V–v‡C¢SÂ&÷W'F–W3¢²Ö–ã¢²G—S¢&çVÖ&W""ÒÂÖƒ¢²G—S¢&çVÖ&W""ÒÂfÇVS¢²G—S¢&çVÖ&W""ÒÂVæ—C¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$¶æö""ÂÖ–ã¢ÂÖƒ¢ÂfÇVS¢ãRÒÂf–VÆG3¢µDU…Eôd”TÄBÂdÅTUôd”TÄEÒÒ’À¢&6öçG&öÂç7v—F6‚#¢FVb‡²G—S¢&6öçG&öÂç7v—F6‚"Â6FVv÷'“¢&6öçG&öÂ"ÂÆ&VÃ¢%7v—F6‚"Âv–GFƒ¢ƒÂ†V–v‡C¢s"Â&÷W'F–W3¢²6†V6¶VC¢²G—S¢&&ööÆVâ"ÒÂöäÆ&VÃ¢²G—S¢'7G&–ær"ÒÂöfdÆ&VÃ¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢%FövvÆR"Â6†V6¶VC¢fÇ6RÂöäÆ&VÃ¢$öâ"ÂöfdÆ&VÃ¢$öfb"ÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢&6†V6¶VB"ÂÆ&VÃ¢$6†V6¶VB"Â¶–æC¢&&ööÆVâ"ÕÒÒ’À¢&6öçG&öÂç6VÆV7B#¢FVb‡²G—S¢&6öçG&öÂç6VÆV7B"Â6FVv÷'“¢&6öçG&öÂ"ÂÆ&VÃ¢%6VÆV7B"Âv–GFƒ¢#Â†V–v‡C¢ƒÂ&÷W'F–W3¢²÷F–öç3¢²G—S¢&'&’"Â—FV×3¢²G—S¢'7G&–ær"ÒÒÂfÇVS¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢%6VÆV7B"Â÷F–öç3¢²$"Â$"%ÒÂfÇVS¢$"ÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢'fÇVR"ÂÆ&VÃ¢%fÇVR"Â¶–æC¢'6VÆV7B"Â÷F–öç3¢²$"Â$""Â$2%ÒÕÒÒ’À¢&6öçG&öÂæ¦÷—7F–6³&B#¢FVb‡²G—S¢&6öçG&öÂæ¦÷—7F–6³&B"Â6FVv÷'“¢&6öçG&öÂ"ÂÆ&VÃ¢#$B¦÷—7F–6²"Âv–GFƒ¢ƒÂ†V–v‡C¢ƒÂ&÷W'F–W3¢²fÇVS¢²G—S¢&'&’"Â—FV×3¢²G—S¢&çVÖ&W""ÒÂÖ–ä—FV×3¢"ÂÖ„—FV×3¢"ÒÂ&F—W3¢²G—S¢&çVÖ&W""ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$–æ—F–Â6öæF—F–öç2"ÂfÇVS¢³ãbÂÒÂ&F—W3¢SBÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢'fÇVR"ÂÆ&VÃ¢%fV7F÷"·‚Â•Ò"Â¶–æC¢&§6öâ"ÕÒÒ’À¢&6öçG&öÂçö–çB#¢FVb‡²G—S¢&6öçG&öÂçö–çB"Â6FVv÷'“¢&6öçG&öÂ"ÂÆ&VÃ¢$G&vv&ÆRö–çB"Âv–GFƒ¢C‚Â†V–v‡C¢C‚Â&÷W'F–W3¢²fÇVS¢²G—S¢&'&’"Â—FV×3¢²G—S¢&çVÖ&W""ÒÂÖ–ä—FV×3¢"ÂÖ„—FV×3¢"ÒÂ6öÆ÷#¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢%ö–çB"ÂfÇVS¢³ÂÒÂ6öÆ÷#¢'f"‚Ò×&2Öææ÷FF–öâ’"ÒÂf–VÆG3¢´4ôÄõ%ôd”TÄEÒÒ’À¢òòÒÒÒÒ6†'G2…fVvÔÆ—FR6ö×–ÆVB’ÒÒÒÐ¢&F—7Æ’æÆ–æR#¢FVb‡²G—S¢&F—7Æ’æÆ–æR"Â6FVv÷'“¢&6†'B"ÂÆ&VÃ¢$Æ–æR6†'B"Âv–GFƒ¢3ƒÂ†V–v‡C¢#CÂ&÷W'F–W3¢²ƒ¢²G—S¢'7G&–ær"ÒÂ“¢²G—S¢'7G&–ær"ÒÂVæ—C¢²G—S¢'7G&–ær"ÒÂFF¢²G—S¢&'&’"Â—FV×3¢²G—S¢&ö&¦V7B"ÒÒÂ6öÆ÷#¢²G—S¢'7G&–ær"ÒÂ„FöÖ–ã¢²G—S¢&'&’"Â—FV×3¢²G—S¢&çVÖ&W""ÒÂÖ–ä—FV×3¢"ÂÖ„—FV×3¢"ÒÂ”FöÖ–ã¢²G—S¢&'&’"Â—FV×3¢²G—S¢&çVÖ&W""ÒÂÖ–ä—FV×3¢"ÂÖ„—FV×3¢"ÒÂ6W&–W4f–VÆC¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$Æ–æR6†'B"Âƒ¢'‚"Â“¢'’"ÂVæ—C¢""Â6öÆ÷#¢'f"‚Ò×&2Ö÷&væ–2’"ÂFF¢µÒÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢'Væ—B"ÂÆ&VÃ¢%Væ—B"Â¶–æC¢'FW‡B"ÕÒÂ6&–Æ—F–W3¢²Æ§“¢G'VRÒÒ’À¢&F—7Æ’ç66GFW"#¢FVb‡²G—S¢&F—7Æ’ç66GFW""Â6FVv÷'“¢&6†'B"ÂÆ&VÃ¢%66GFW"Æ÷B"Âv–GFƒ¢3CÂ†V–v‡C¢#CÂ&÷W'F–W3¢²ƒ¢²G—S¢'7G&–ær"ÒÂ“¢²G—S¢'7G&–ær"ÒÂFF¢²G—S¢&'&’"Â—FV×3¢²G—S¢&ö&¦V7B"ÒÒÂ6öÆ÷#¢²G—S¢'7G&–ær"ÒÂ6—¦S¢²G—S¢&çVÖ&W""ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢%66GFW""Âƒ¢'‚"Â“¢'’"Â6öÆ÷#¢'f"‚Ò×&2ÖvVçB’"Â6—¦S¢C‚ÂFF¢µÒÒÂf–VÆG3¢µDU…Eôd”TÄBÂ4ôÄõ%ôd”TÄEÒÂ6&–Æ—F–W3¢²Æ§“¢G'VRÒÒ’À¢&F—7Æ’æ&"#¢FVb‡²G—S¢&F—7Æ’æ&""Â6FVv÷'“¢&6†'B"ÂÆ&VÃ¢$&"6†'B"Âv–GFƒ¢3CÂ†V–v‡C¢##Â&÷W'F–W3¢²ƒ¢²G—S¢'7G&–ær"ÒÂ“¢²G—S¢'7G&–ær"ÒÂFF¢²G—S¢&'&’"Â—FV×3¢²G—S¢&ö&¦V7B"ÒÒÂ6öÆ÷#¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$&"6†'B"Âƒ¢&6FVv÷'’"Â“¢'fÇVR"Â6öÆ÷#¢'f"‚Ò×&2Ö÷&væ–2’"ÂFF¢µÒÒÂf–VÆG3¢µDU…Eôd”TÄBÂ4ôÄõ%ôd”TÄEÒÂ6&–Æ—F–W3¢²Æ§“¢G'VRÒÒ’À¢&F—7Æ’æ†VFÖ#¢FVb‡²G—S¢&F—7Æ’æ†VFÖ"Â6FVv÷'“¢&6†'B"ÂÆ&VÃ¢$†VFÖ"Âv–GFƒ¢3#Â†V–v‡C¢##Â&÷W'F–W3¢²&÷w3¢²G—S¢&çVÖ&W""ÒÂ6öÇ3¢²G—S¢&çVÖ&W""ÒÂfÇVW3¢²G—S¢&'&’"Â—FV×3¢²G—S¢&çVÖ&W""ÒÒÂF—FÆS¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$7F—fF–öâ†VFÖ"Â&÷w3¢BÂ6öÇ3¢‚ÂfÇVW3¢µÒÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢'&÷w2"ÂÆ&VÃ¢%&÷w2"Â¶–æC¢&çVÖ&W""ÒÂ²¶W“¢&6öÇ2"ÂÆ&VÃ¢$6öÇ2"Â¶–æC¢&çVÖ&W""ÕÒÒ’À¢&F—7Æ’æÖWG&–2#¢FVb‡²G—S¢&F—7Æ’æÖWG&–2"Â6FVv÷'“¢&6†'B"ÂÆ&VÃ¢$ÖWG&–2"Âv–GFƒ¢#CÂ†V–v‡C¢Â&÷W'F–W3¢²fÇVS¢²G—S¢²&çVÖ&W""Â'7G&–ær"Â&&ööÆVâ%ÒÒÂVæ—C¢²G—S¢'7G&–ær"ÒÂ&V6—6–öã¢²G—S¢&çVÖ&W""ÒÂFVÇF¢²G—S¢'7G&–ær"ÒÂ6÷W&6Tæ÷FS¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$ÖWG&–2"ÂfÇVS¢Â&V6—6–öã¢bÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢'&V6—6–öâ"ÂÆ&VÃ¢%&V6—6–öâ"Â¶–æC¢&çVÖ&W""ÂÖ–ã¢ÂÖƒ¢ÒÂ²¶W“¢'Væ—B"ÂÆ&VÃ¢%Væ—B"Â¶–æC¢'FW‡B"ÕÒÒ’À¢òòÒÒÒÒÖF‚ÒÒÒÐ¢&ÖF‚ægVæ7F–öã&B#¢FVb‡²G—S¢&ÖF‚ægVæ7F–öã&B"Â6FVv÷'“¢&ÖF‚"ÂÆ&VÃ¢#$BgVæ7F–öâ"Âv–GFƒ¢3ƒÂ†V–v‡C¢#cÂ&÷W'F–W3¢²W‡&W76–öã¢²G—S¢'7G&–ær"ÒÂf&–&ÆS¢²G—S¢'7G&–ær"ÒÂ„Ö–ã¢²G—S¢&çVÖ&W""ÒÂ„Öƒ¢²G—S¢&çVÖ&W""ÒÂVæ—C¢²G—S¢'7G&–ær"ÒÂ÷fW&Æ“¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢&b‡‚’"ÂW‡&W76–öã¢'…ã""Âf&–&ÆS¢'‚"Â„Ö–ã¢Ó2Â„Öƒ¢2ÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢&W‡&W76–öâ"ÂÆ&VÃ¢$W‡&W76–öâ‡6fR5B’"Â¶–æC¢'FW‡B"ÒÂ²¶W“¢'„Ö–â"ÂÆ&VÃ¢'‚Ö–â"Â¶–æC¢&çVÖ&W""ÒÂ²¶W“¢'„Ö‚"ÂÆ&VÃ¢'‚Ö‚"Â¶–æC¢&çVÖ&W""ÒÂ²¶W“¢&÷fW&Æ’"ÂÆ&VÃ¢$÷fW&Æ’f&–&ÆR†RærâG&¦V7F÷'’’"Â¶–æC¢'FW‡B"ÕÒÂ6&–Æ—F–W3¢²Æ§“¢G'VRÒÒ’À¢&ÖF‚çfV7F÷"#¢FVb‡²G—S¢&ÖF‚çfV7F÷""Â6FVv÷'“¢&ÖF‚"ÂÆ&VÃ¢%fV7F÷""Âv–GFƒ¢#Â†V–v‡C¢#Â&÷W'F–W3¢²6ö×öæVçG3¢²G—S¢&'&’"Â—FV×3¢²G—S¢&çVÖ&W""ÒÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢%fV7F÷""Â6ö×öæVçG3¢³ãbÂã…ÒÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢&6ö×öæVçG2"ÂÆ&VÃ¢$6ö×öæVçG2„¥4ôâ’"Â¶–æC¢&§6öâ"ÕÒÒ’À¢&ÖF‚æÖG&—‚#¢FVb‡²G—S¢&ÖF‚æÖG&—‚"Â6FVv÷'“¢&ÖF‚"ÂÆ&VÃ¢$ÖG&—‚"Âv–GFƒ¢#CÂ†V–v‡C¢cÂ&÷W'F–W3¢²&÷w3¢²G—S¢&çVÖ&W""ÒÂ6öÇ3¢²G—S¢&çVÖ&W""ÒÂfÇVW3¢²G—S¢&'&’"Â—FV×3¢²G—S¢&çVÖ&W""ÒÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$ÖG&—‚"Â&÷w3¢"Â6öÇ3¢"ÂfÇVW3¢³ÂÂÂÒÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢'fÇVW2"ÂÆ&VÃ¢%fÇVW2„¥4ôâ’"Â¶–æC¢&§6öâ"ÕÒÒ’À¢&ÖF‚æw&F–VçB#¢FVb‡²G—S¢&ÖF‚æw&F–VçB"Â6FVv÷'“¢&ÖF‚"ÂÆ&VÃ¢$w&F–VçBFW66VçBb‡‚“×Œ+""Âv–GFƒ¢CcÂ†V–v‡C¢3Â&÷W'F–W3¢²WFf#¢²G—S¢'7G&–ær"ÒÂƒf#¢²G—S¢'7G&–ær"ÒÂ7FW3¢²G—S¢&çVÖ&W""ÒÂ7FWf#¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$w&F–VçBFW66VçBG&¦V7F÷'’"ÂWFf#¢&WF"Âƒf#¢'ƒ"Â7FW3¢#Â7FWf#¢'7FW–æFW‚"ÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢'7FW2"ÂÆ&VÃ¢%7FW2"Â¶–æC¢&çVÖ&W""ÂÖ–ã¢ÂÖƒ¢cÕÒÂ6&–Æ—F–W3¢²Æ§“¢G'VRÒÒ’À¢òòÒÒÒÒ6–×VÆF–öâÒÒÒÐ¢'6–ÒçVæGVÇVÒ#¢FVb‡²G—S¢'6–ÒçVæGVÇVÒ"Â6FVv÷'“¢'6–×VÆF–öâ"ÂÆ&VÃ¢%VæGVÇVÒ"Âv–GFƒ¢3CÂ†V–v‡C¢#ƒÂ&÷W'F–W3¢²ÆVæwF…f#¢²G—S¢'7G&–ær"ÒÂF†WFf#¢²G—S¢'7G&–ær"ÒÂ&ö%…f#¢²G—S¢'7G&–ær"ÒÂ&ö%•f#¢²G—S¢'7G&–ær"ÒÂF–ÖUf#¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢%6–×ÆRVæGVÇVÒ"ÂÆVæwF…f#¢'VæGVÇVÔÆVæwF‚"ÂF†WFf#¢'F†WF"Â&ö%…f#¢&&ö%‚"Â&ö%•f#¢&&ö%’"ÂF–ÖUf#¢'6–ÕF–ÖR"ÒÂf–VÆG3¢µDU…Eôd”TÄEÒÒ’À¢'6–Òç'F–6ÆW2#¢FVb‡²G—S¢'6–Òç'F–6ÆW2"Â6FVv÷'“¢'6–×VÆF–öâ"ÂÆ&VÃ¢%'F–6ÆRFVÖò"Âv–GFƒ¢3CÂ†V–v‡C¢##Â&÷W'F–W3¢²6÷VçC¢²G—S¢&çVÖ&W""ÒÂ6VVC¢²G—S¢&çVÖ&W""ÒÂF–ÖUf#¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$FWFW&Ö–æ—7F–2'F–6ÆW2"Â6÷VçC¢C‚Â6VVC¢C"ÂF–ÖUf#¢'6–ÕF–ÖR"ÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢&6÷VçB"ÂÆ&VÃ¢%'F–6ÆW2"Â¶–æC¢&çVÖ&W""ÂÖ–ã¢ÂÖƒ¢3ÒÂ²¶W“¢'6VVB"ÂÆ&VÃ¢%6VVB"Â¶–æC¢&çVÖ&W""ÕÒÒ’À¢'6–ÒçF–ÖVÆ–æR#¢FVb‡²G—S¢'6–ÒçF–ÖVÆ–æR"Â6FVv÷'“¢'6–×VÆF–öâ"ÂÆ&VÃ¢%F–ÖVÆ–æRòÆ–&6²"Âv–GFƒ¢3cÂ†V–v‡C¢“Â&÷W'F–W3¢²F–ÖUf#¢²G—S¢'7G&–ær"ÒÂGW&F–öã¢²G—S¢&çVÖ&W""ÒÂGC¢²G—S¢&çVÖ&W""ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢%F–ÖVÆ–æR"ÂF–ÖUf#¢'6–ÕF–ÖR"ÂGW&F–öã¢"ÂGC¢ãccccrÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢&GW&F–öâ"ÂÆ&VÃ¢$GW&F–öâ‡2’"Â¶–æC¢&çVÖ&W""ÕÒÒ’À¢òòÒÒÒÒæWW&ÂæWGv÷&²F–w&×2ÒÒÒÐ¢&æâæÆ–W"#¢FVb‡²G—S¢&æâæÆ–W""Â6FVv÷'“¢&æâ"ÂÆ&VÃ¢$Æ–W"ò†VBw&‚"Âv–GFƒ¢#Â†V–v‡C¢Â&÷W'F–W3¢²Væ—G3¢²G—S¢&çVÖ&W""ÒÂÆ–W$–æFWƒ¢²G—S¢&çVÖ&W""ÒÂæ÷FS¢²G—S¢'7G&–ær"ÒÂ–ÆÇW7G&F—fS¢²G—S¢&&ööÆVâ"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$Æ–W""ÂVæ—G3¢bÂÆ–W$–æFWƒ¢Â–ÆÇW7G&F—fS¢G'VRÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢'Væ—G2"ÂÆ&VÃ¢%Væ—G2"Â¶–æC¢&çVÖ&W""ÒÂ²¶W“¢&æ÷FR"ÂÆ&VÃ¢%6÷W&6Ræ÷FR"Â¶–æC¢'FW‡B"ÕÒÒ’À¢&æâæGFVçF–öâ#¢FVb‡²G—S¢&æâæGFVçF–öâ"Â6FVv÷'“¢&æâ"ÂÆ&VÃ¢$GFVçF–öâ†VB"Âv–GFƒ¢#Â†V–v‡C¢Â&÷W'F–W3¢²†VG3¢²G—S¢&çVÖ&W""ÒÂæ÷FS¢²G—S¢'7G&–ær"ÒÂ–ÆÇW7G&F—fS¢²G—S¢&&ööÆVâ"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$GFVçF–öâ†VB"Â†VG3¢‚Â–ÆÇW7G&F—fS¢G'VRÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢&†VG2"ÂÆ&VÃ¢$†VG2"Â¶–æC¢&çVÖ&W""ÕÒÒ’À¢&æâæ7F—fF–öâ#¢FVb‡²G—S¢&æâæ7F—fF–öâ"Â6FVv÷'“¢&æâ"ÂÆ&VÃ¢$7F—fF–öâ†VFÖ"Âv–GFƒ¢#cÂ†V–v‡C¢cÂ&÷W'F–W3¢²&÷w3¢²G—S¢&çVÖ&W""ÒÂ6öÇ3¢²G—S¢&çVÖ&W""ÒÂfÇVW3¢²G—S¢&'&’"Â—FV×3¢²G—S¢&çVÖ&W""ÒÒÂ–ÆÇW7G&F—fS¢²G—S¢&&ööÆVâ"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$7F—fF–öâÖ"Â&÷w3¢BÂ6öÇ3¢‚ÂfÇVW3¢µÒÂ–ÆÇW7G&F—fS¢G'VRÒÂf–VÆG3¢µDU…Eôd”TÄEÒÒ’À¢òòÒÒÒÒv÷&¶fÆ÷ròG—VBFF÷'G2ÒÒÒÐ¢'v÷&¶fÆ÷rææöFR#¢FVb‡²G—S¢'v÷&¶fÆ÷rææöFR"Â6FVv÷'“¢'v÷&¶fÆ÷r"ÂÆ&VÃ¢$Æö6ÂW&R6ö×WFF–öâ"Âv–GFƒ¢##Â†V–v‡C¢“bÂ&÷W'F–W3¢²÷¢²G—S¢'7G&–ær"ÒÂW‡&W76–öã¢²G—S¢'7G&–ær"ÒÂ–çWG3¢²G—S¢&'&’"Â—FV×3¢²G—S¢'7G&–ær"ÒÒÂæ÷FS¢²G—S¢'7G&–ær"ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$6ö×WFR"Â÷¢&ÖF‚æW‡&W76–öâ"ÂW‡&W76–öã¢&²""Â–çWG3¢²&"Â&"%ÒÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢&W‡&W76–öâ"ÂÆ&VÃ¢$W‡&W76–öâ"Â¶–æC¢'FW‡B"ÕÒÒ’À¢òòÒÒÒÒ4BÒÒÒÐ¢#6Bçö–çG2#¢FVb‡²G—S¢#6Bçö–çG2"Â6FVv÷'“¢#6B"ÂÆ&VÃ¢%ö–çB6Æ÷VB"Âv–GFƒ¢3cÂ†V–v‡C¢#cÂ&÷W'F–W3¢²6÷VçC¢²G—S¢&çVÖ&W""ÒÂ6VVC¢²G—S¢&çVÖ&W""ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢%ö–çB6Æ÷VB"Â6÷VçC¢#CÂ6VVC¢rÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢&6÷VçB"ÂÆ&VÃ¢%ö–çG2"Â¶–æC¢&çVÖ&W""ÕÒÂ6&–Æ—F–W3¢²Æ§“¢G'VRÂæVVG5vV$tÃ¢G'VRÒÒ’À¢#6Bæ†W2#¢FVb‡²G—S¢#6Bæ†W2"Â6FVv÷'“¢#6B"ÂÆ&VÃ¢#4B†W2"Âv–GFƒ¢3#Â†V–v‡C¢#CÂ&÷W'F–W3¢²W‡FVçC¢²G—S¢&çVÖ&W""ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢$†W2"ÂW‡FVçC¢"ÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢&W‡FVçB"ÂÆ&VÃ¢$W‡FVçB"Â¶–æC¢&çVÖ&W""ÕÒÂ6&–Æ—F–W3¢²Æ§“¢G'VRÂæVVG5vV$tÃ¢G'VRÒÒ’À¢#6Bç7W&f6R#¢FVb‡²G—S¢#6Bç7W&f6R"Â6FVv÷'“¢#6B"ÂÆ&VÃ¢%&ÖWG&–27W&f6R"Âv–GFƒ¢CcÂ†V–v‡C¢3#Â&÷W'F–W3¢²g&Wf#¢²G—S¢'7G&–ær"ÒÂ×f#¢²G—S¢'7G&–ær"ÒÂ&W6öÇWF–öã¢²G—S¢&çVÖ&W""ÒÒÂFVfVÇE&÷3¢²Æ&VÃ¢%&ÖWG&–27W&f6R"Âg&Wf#¢&g&W"Â×f#¢&×Æ—GVFR"Â&W6öÇWF–öã¢CÒÂf–VÆG3¢µDU…Eôd”TÄBÂ²¶W“¢'&W6öÇWF–öâ"ÂÆ&VÃ¢%&W6öÇWF–öâ"Â¶–æC¢&çVÖ&W""ÂÖ–ã¢ÂÖƒ¢ƒÕÒÂ6&–Æ—F–W3¢²Æ§“¢G'VRÂæVVG5vV$tÃ¢G'VRÒÒ§Ó°¦6öç7BÄ”4U2Ò°¢&V7C¢'&–Ö—F—fRç&V7B"À¢VÆÆ—6S¢'&–Ö—F—fRæVÆÆ—6R"À¢FW‡C¢'&–Ö—F—fRçFW‡B"À¢'&÷s¢'&–Ö—F—fRæ'&÷r"À¢–ÖvS¢'&–Ö—F—fRæ–ÖvR"À¢7G&ö¶S¢'&–Ö—F—fRç7G&ö¶R"À¢w&÷W¢'&–Ö—F—fRæw&÷W"À¢g&ÖS¢'&–Ö—F—fRæg&ÖR"À¢Ö&¶F÷vã¢'&–6‚æÖ&¶F÷vâ"À¢ÆFWƒ¢'&–6‚æÆFW‚"À¢6öFS¢'&–6‚æ6öFR"À¢F&ÆS¢'&–6‚çF&ÆR"À¢Fö7VÖVçC¢'&–6‚æFö7VÖVçB"À¢6Æ–FW#¢&6öçG&öÂç6Æ–FW""À¢¶æö#¢&6öçG&öÂæ¶æö""À¢7v—F6ƒ¢&6öçG&öÂç7v—F6‚"À¢6VÆV7C¢&6öçG&öÂç6VÆV7B"À¢¦÷—7F–6³&C¢&6öçG&öÂæ¦÷—7F–6³&B"À¢ö–çC¢&6öçG&öÂçö–çB"À¢Æ–æS¢&F—7Æ’æÆ–æR"À¢66GFW#¢&F—7Æ’ç66GFW""À¢&#¢&F—7Æ’æ&""À¢†VFÖ¢&F—7Æ’æ†VFÖ"À¢ÖWG&–3¢&F—7Æ’æÖWG&–2"À¢gVæ7F–öã&C¢&ÖF‚ægVæ7F–öã&B"À¢fV7F÷#¢&ÖF‚çfV7F÷""À¢ÖG&—ƒ¢&ÖF‚æÖG&—‚"À¢w&F–VçEöFW66VçC¢&ÖF‚æw&F–VçB"À¢VæGVÇVÓ¢'6–ÒçVæGVÇVÒ"À¢'F–6ÆS¢'6–Òç'F–6ÆW2"À¢F–ÖVÆ–æS¢'6–ÒçF–ÖVÆ–æR"À¢æåöÆ–W#¢&æâæÆ–W""À¢æåö†VC¢&æâæGFVçF–öâ"À¢7F—fF–öåö†VFÖ¢&æâæ7F—fF–öâ"À¢v÷&¶fÆ÷s¢'v÷&¶fÆ÷rææöFR"À¢ö–çEö6Æ÷VC¢#6Bçö–çG2"À¢†W36C¢#6Bæ†W2"À¢7W&f6S6C¢#6Bç7W&f6R §Ó°¦gVæ7F–öâ&W6öÇfT6ö×öæVçEG—R‡G—S"’°¢&WGW&âÄ”4U5·G—S%ÒóòG—S#°§Ð¦gVæ7F–öâvWD6ö×öæVçB‡G—S"’°¢&WGW&â4DÄôu·&W6öÇfT6ö×öæVçEG—R‡G—S"•Ó°§Ð¦gVæ7F–öâvWE÷'G2‡G—S"’°¢f"ö#°¢&WGW&â…ö"ÒvWD6ö×öæVçB‡G—S"’’ÓÒçVÆÂòfö–B¢ö"ç÷'G3°§Ð¦æWr§c##‡²ÆÄW'&÷'3¢G'VRÂ7G&–7C¢fÇ6RÂfÆ–FFTf÷&ÖG3¢fÇ6RÒ“°¦gVæ7F–öâ7VÖÖ&—¦TæöFR†æöFRÂ&W6öÇfVB’°¢6öç7BFVf–æ—F–öâÒvWD6ö×öæVçB†æöFRçG—R“°¢6öç7B&÷2ÒæöFRç&÷3°¢–b†FVf–æ—F–öâ’&WGW&âFVf–æ—F–öâç7VÖÖ&—¦R†æöFRÂ&÷2“°¢&WGW&âµVæ¶æ÷vâ6ö×öæVçC¢G¶æöFRçG—WÒbG¶æöFRæ6ö×öæVçEfW'6–öçÕÖ°§Ð¦6Æ72–çFVçDW'&÷"W‡FVæG2W'&÷"°¢6öç7G'V7F÷"†ÖW76vRÂF–væ÷7F–72Â6öFS"Ò‚…ö"’Óâ…ö"ÒF–væ÷7F–75³Ò’ÓÒçVÆÂòfö–B¢ö"æ6öFR’‚’óò$”åDTåEôU%$õ""’°¢7WW"†ÖW76vR“°¢F†—2æF–væ÷7F–72ÒF–væ÷7F–73°¢F†—2æ6öFRÒ6öFS#°¢F†—2ææÖRÒ$–çFVçDW'&÷"#°¢Ð§Ð¦6öç7BDTdTÅEôÔ…ô%•DU2ÒS"¢#C°¦6öç7BDTdTÅEôÔ…ôDUD‚Ò3#°¦6öç7BDTdTÅEôÔ…ôÄ”4U2Ò#°¦6öç7B4dUõ”ÔÅõDu2Òò¢õõU$Uõò¢òæWr6WB…°¢""À¢'Fs§–ÖÂæ÷&rÃ##§7G""À¢'Fs§–ÖÂæ÷&rÃ##¦–çB"À¢'Fs§–ÖÂæ÷&rÃ##¦fÆöB"À¢'Fs§–ÖÂæ÷&rÃ##¦&ööÂ"À¢'Fs§–ÖÂæ÷&rÃ##¦çVÆÂ"À¢'Fs§–ÖÂæ÷&rÃ##§6W"À¢'Fs§–ÖÂæ÷&rÃ##¦Ö ¥Ò“°¦gVæ7F–öâf–ÂC†6öFS"ÂÖW76vRÂ†–çBÂFƒ"Ò"ò"’°¢6öç7BF–væ÷7F–72Ò·²6öFS¢6öFS"Â6WfW&—G“¢&W'&÷""ÂFƒ¢Fƒ"ÂÖW76vRÂââæ†–çBò²†–çBÒ¢·ÒÕÓ°¢F‡&÷ræWr–çFVçDW'&÷"†ÖW76vRÂF–væ÷7F–72Â6öFS"“°§Ð¦gVæ7F–öâ6†V6µÆ–ä§6öâ‡fÇVRÂFWF‚ÂÖ„FWF‚’°¢–b†FWF‚âÖ„FWF‚’f–ÂC‚$”åDTåEôDUD‚"Â–çWBæW7F–ærFWF‚W†6VVG2G¶Ö„FWF‡ÖÂ$fÆGFVâF†RE4Â7G'V7GW&Râ"“°¢–b‡fÇVRÓÓÒçVÆÂÇÂG—VöbfÇVRÓÓÒ'7G&–ær"ÇÂG—VöbfÇVRÓÓÒ&&ööÆVâ"’&WGW&ã°¢–b‡G—VöbfÇVRÓÓÒ&çVÖ&W""’°¢–b‚çVÖ&W"æ—4f–æ—FR‡fÇVR’’f–ÂC‚$”åDTåEôäôåôd”ä•DR"Â$æöâÖf–æ—FRçVÖ&W'2&Ræ÷BÆÆ÷vVB"“°¢&WGW&ã°¢Ð¢–b„'&’æ—4'&’‡fÇVR’’°¢f÷"†6öç7B—FVÒöbfÇVR’6†V6µÆ–ä§6öâ†—FVÒÂFWF‚²ÂÖ„FWF‚“°¢&WGW&ã°¢Ð¢–b‡G—VöbfÇVRÓÓÒ&ö&¦V7B"’°¢6öç7B&÷FòÒö&¦V7BævWE&÷F÷G—Töb‡fÇVR“°¢–b‡&÷FòÓÒö&¦V7Bç&÷F÷G—Rbb&÷FòÓÒçVÆÂ’f–ÂC‚$”åDTåEõTå4dUõdÅTR"Â$öæÇ’Æ–â¥4ôâö&¦V7G2&RÆÆ÷vVB"“°¢f÷"†6öç7B¶¶W’Â—FVÕÒöbö&¦V7BæVçG&–W2‡fÇVR’’°¢–b„DätU$õU5ô´U•2æ†2†¶W’’’f–ÂC‚$”åDTåEõTå4dUô´U’"Â¶W’"G¶¶W—Ò"—2f÷&&–FFVæÂfö–BÂòG¶¶W—Ö“°¢6†V6µÆ–ä§6öâ†—FVÒÂFWF‚²ÂÖ„FWF‚“°¢Ð¢&WGW&ã°¢Ð¢f–ÂC‚$”åDTåEõTå4dUõdÅTR"ÂVç7W÷'FVBfÇVRG—R"G·G—VöbfÇVWÒ&“°§Ð¦gVæ7F–öâ'6T–çFVçD–çWB†–çWBÂÆ–Ö—G2Ò·Ò’°¢6öç7BÖ„'—FW2ÒÆ–Ö—G2æÖ„'—FW2óòDTdTÅEôÔ…ô%•DU3°¢6öç7BÖ„FWF‚ÒÆ–Ö—G2æÖ…–ÖÄFWF‚óòDTdTÅEôÔ…ôDUDƒ°¢6öç7BÖ„Æ–6W2ÒÆ–Ö—G2æÖ…–ÖÄÆ–6W2óòDTdTÅEôÔ…ôÄ”4U3°¢–b‡G—Vöb–çWBÓÓÒ'7G&–ær"’°¢6öç7B'—FW3"ÒæWrFW‡DVæ6öFW"‚’æVæ6öFR†–çWB’æ'—FTÆVæwFƒ°¢–b†'—FW3"ÓÓÒ’f–ÂC‚$”åDTåEôTÕE’"Â$–çFVçB–çWB—2V×G’"Â%&÷f–FR”ÔÂ÷"¥4ôâ–çFVçBFö7VÖVçBâ"“°¢–b†'—FW3"âÖ„'—FW2’f–ÂC‚$”åDTåEõDôõôÄ$tR"Â–çFVçB–çWBW†6VVG2G¶Ö„'—FW7Ò'—FW2‚G¶'—FW3'Ò'—FW2–“°¢6öç7BG&–ÖÖVBÒ–çWBçG&–Ò‚“°¢–b‡G&–ÖÖVBç7F'G5v—F‚‚'²"’ÇÂG&–ÖÖVBç7F'G5v—F‚‚%²"’’°¢ÆWB'6VC°¢G'’°¢'6VBÒ¥4ôâç'6R‡G&–ÖÖVB“°¢Ò6F6‚†R’°¢f–ÂC‚$”åDTåEô”ådÄ”Eô¥4ôâ"Â–çfÆ–B¥4ôã¢G¶RæÖW76vWÖ“°¢Ð¢6†V6µÆ–ä§6öâ‡'6VBÂÂÖ„FWF‚“°¢&WGW&â²fÇVS¢'6VBÂ'—FW3¢'—FW3"Ó°¢Ð¢ÆWBFö3°¢G'’°¢Fö2ÒF—7DW‡÷'G2ç'6TFö7VÖVçB†–çWBÂ²fW'6–öã¢#ã""Â7G&–7C¢G'VRÂVæ—VT¶W—3¢G'VRÒ“°¢Ò6F6‚†R’°¢f–ÂC‚$”åDTåEô”ådÄ”Eõ”ÔÂ"Â–çfÆ–B”ÔÃ¢G¶RæÖW76vWÖ“°¢Ð¢–b†Fö2æW'&÷'2æÆVæwF‚’f–ÂC‚$”åDTåEô”ådÄ”Eõ”ÔÂ"ÂFö2æW'&÷'2æÖ‚†R’ÓâRæÖW76vR’æ¦ö–â‚#²"’“°¢ÆWB7W7FöÕFrÒçVÆÃ°¢F—7DW‡÷'G2çf—6—B†Fö2Â°¢æöFR…ö¶W’ÂæöFR’°¢–b†F—7DW‡÷'G2æ—4æöFR†æöFR’bbæöFRçFrbb4dUõ”ÔÅõDu2æ†2†æöFRçFr’’°¢7W7FöÕFrÒæöFRçFs°¢&WGW&âF—7DW‡÷'G2çf—6—Bä%$T³°¢Ð¢&WGW&âfö–B°¢Ð¢Ò“°¢–b†7W7FöÕFr’f–ÂC‚$”åDTåEõTå4dUõDr"Â7W7FöÒ÷"Vç6fR”ÔÂFw2&Rf÷&&–FFVã¢G¶7W7FöÕFwÖ“°¢ÆWB7DFWF‚Ò°¢6öç7BÖV7W&RÒ†âÂFWF‚’Óâ°¢7DFWF‚ÒÖF‚æÖ‚†7DFWF‚ÂFWF‚“°¢–b†7DFWF‚âÖ„FWF‚’&WGW&ã°¢–b†F—7DW‡÷'G2æ—4Ö†â’’f÷"†6öç7B—FVÒöbâæ—FV×2’ÖV7W&R†—FVÒçfÇVRÂFWF‚²“°¢VÇ6R–b†F—7DW‡÷'G2æ—56W†â’’f÷"†6öç7B—FVÒöbâæ—FV×2’ÖV7W&R†—FVÒÂFWF‚²“°¢Ó°¢ÖV7W&R†Fö2æ6öçFVçG2Â“°¢–b†7DFWF‚âÖ„FWF‚’f–ÂC‚$”åDTåEôDUD‚"Â”ÔÂ7G'V7GW&RFWF‚W†6VVG2G¶Ö„FWF‡Ö“°¢ÆWBfÇVS°¢G'’°¢fÇVRÒFö2çFô¥2‡²Ö„Æ–46÷VçC¢Ö„Æ–6W2ÂÖ4Ö¢fÇ6RÒ“°¢Ò6F6‚†R’°¢f–ÂC‚$”åDTåEõ”ÔÅôÄ”5ôÄ”Ô•B"Â”ÔÂÆ–2öÖFW&–Æ—¦F–öâÆ–Ö—BW†6VVFVC¢G¶RæÖW76vWÖÂ$fö–Bæ6†÷'2öÆ–6W2÷"&VGV6R&WWF—F–öââ"“°¢Ð¢ÆWBW‡æFVC°¢G'’°¢W‡æFVBÒ¥4ôâç7G&–æv–g’‡fÇVR“°¢Ò6F6‚†R’°¢f–ÂC‚$”åDTåEô”ådÄ”Eõ”ÔÂ"Â–çfÆ–B”ÔÂ&VfW&Væ6Rw&ƒ¢G¶RæÖW76vWÖ“°¢Ð¢–b†æWrFW‡DVæ6öFW"‚’æVæ6öFR†W‡æFVB’æ'—FTÆVæwF‚âÖ„'—FW2’f–ÂC‚$”åDTåEõDôõôÄ$tR"ÂW‡æFVB–çFVçB–çWBW†6VVG2G¶Ö„'—FW7Ò'—FW6“°¢fÇVRÒ¥4ôâç'6R†W‡æFVB“°¢6†V6µÆ–ä§6öâ‡fÇVRÂÂÖ„FWF‚“°¢&WGW&â²fÇVRÂ'—FW3¢'—FW3"Ó°¢Ð¢–b†–çWBÓÓÒçVÆÂÇÂG—Vöb–çWBÓÒ&ö&¦V7B"’f–ÂC‚$”åDTåEô”ådÄ”Eõ$ôõB"Â$–çFVçB–çWB×W7B&Râö&¦V7BÂ”ÔÂFW‡B÷"¥4ôâFW‡B"“°¢ÆWB§6öã°¢G'’°¢§6öâÒ¥4ôâç7G&–æv–g’†–çWB“°¢Ò6F6‚†R’°¢f–ÂC‚$”åDTåEô”ådÄ”Eõ$ôõB"Â–çFVçBö&¦V7B—2æ÷B6W&–Æ—¦&ÆS¢G¶RæÖW76vWÖ“°¢Ð¢6öç7B'—FW2ÒæWrFW‡DVæ6öFW"‚’æVæ6öFR†§6öâ’æ'—FTÆVæwFƒ°¢–b†'—FW2âÖ„'—FW2’f–ÂC‚$”åDTåEõDôõôÄ$tR"Â–çFVçB–çWBW†6VVG2G¶Ö„'—FW7Ò'—FW2‚G¶'—FW7Ò'—FW2–“°¢6öç7B6ÆöæVBÒ¥4ôâç'6R†§6öâ“°¢6†V6µÆ–ä§6öâ†6ÆöæVBÂÂÖ„FWF‚“°¢&WGW&â²fÇVS¢6ÆöæVBÂ'—FW2Ó°§Ð¦6öç7BD„TÔU2Òò¢õõU$Uõò¢òæWr6WB…²&Ö—7B"Â'W""Â&Ö–Fæ–v‡B"Â&&ÇVW&–çB%Ò“°¦6öç7BD•$T5D”ôå2Òò¢õõU$Uõò¢òæWr6WB…²$Å""Â%D""Â&F6†&ö&B%Ò“°¦6öç7B$ôõEô´U•2Òò¢õõU$Uõò¢òæWr6WB…²'fW'6–öâ"Â'F—FÆR"Â&FW67&—F–öâ"Â'F†VÖR"Â&Æ–÷WB"Â&w&÷W2"Â&æöFW2"Â&VFvW2"Â&6öçG&öÇ2"Â&6ö×WFR"Â'f–Ww2%Ò“°¦6öç7Bu$õUô´U•2Òò¢õõU$Uõò¢òæWr6WB…²&–B"Â&Æ&VÂ"Â&FW67&—F–öâ"Â'&VçB%Ò“°¦6öç7BäôDUô´U•2Òò¢õõU$Uõò¢òæWr6WB…²&–B"Â&Æ&VÂ"Â&FW67&—F–öâ"Â&w&÷W"Â&¶–æB"Â'v–GF‚"Â&†V–v‡B"Â&Æö6¶VB"Â'‚"Â'’%Ò“°¦6öç7BTDtUô´U•2Òò¢õõU$Uõò¢òæWr6WB…²&–B"Â&g&öÒ"Â'Fò"Â&Æ&VÂ"Â&¶–æB%Ò“°¦6öç7BÄ”õUEô´U•2Òò¢õõU$Uõò¢òæWr6WB…²&F—&V7F–öâ"Â&6öÇVÖç2"Â&æöFTv"Â&w&÷Wv%Ò“°¦gVæ7F–öâ—5&V6÷&B‡b’°¢–b‚bÇÂG—VöbbÓÒ&ö&¦V7B"ÇÂ'&’æ—4'&’‡b’’&WGW&âfÇ6S°¢6öç7B&÷FòÒö&¦V7BævWE&÷F÷G—Töb‡b“°¢&WGW&â&÷FòÓÓÒö&¦V7Bç&÷F÷G—RÇÂ&÷FòÓÓÒçVÆÃ°§Ð¦gVæ7F–öâ—4–B‡b’°¢&WGW&âG—VöbbÓÓÒ'7G&–ær"bb”EõEDU$âçFW7B‡b“°§Ð¦gVæ7F–öâ—4f–æ—FTçVÖ&W"‡b’°¢&WGW&âG—VöbbÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡b“°§Ð¦6Æ726öÆÆV7F÷"°¢6öç7G'V7F÷"‚’°¢õ÷V&Æ–4f–VÆB‡F†—2Â&W'&÷'2"ÂµÒ“°¢Ð¢W'"†6öFS"ÂFƒ"ÂÖW76vRÂ†–çB’°¢F†—2æW'&÷'2çW6‚‡²6öFS¢6öFS"Â6WfW&—G“¢&W'&÷""ÂFƒ¢Fƒ"ÂÖW76vRÂââæ†–çBò²†–çBÒ¢·ÒÒ“°¢Ð¢Væ¶æ÷vä¶W—2†ö&¢ÂÆÆ÷vVBÂ&6UF‚’°¢f÷"†6öç7B¶W’öbö&¦V7Bæ¶W—2†ö&¢’’°¢–b‚ÆÆ÷vVBæ†2†¶W’’’F†—2æW'"‚$”åDTåEõTä´äõtåôd”TÄB"ÂG¶&6UF‡ÒòG¶¶W—ÖÂVæ¶æ÷vâf–VÆB"G¶¶W—Ò&ÂÆÆ÷vVBf–VÆG3¢Gµ²ââæÆÆ÷vVEÒæ¦ö–â‚"Â"—Ö“°¢Ð¢Ð¢7G&–ætf–VÆB†ö&¢Â¶W’ÂFƒ"Â÷G2Ò·Ò’°¢6öç7BbÒö&¥¶¶W•Ó°¢–b‡bÓÓÒfö–B’°¢–b†÷G2ç&WV—&VB’F†—2æW'"‚$”åDTåEôÔ•54”äuôd”TÄB"ÂFƒ"ÂÖ—76–ær&WV—&VBf–VÆB"G¶¶W—Ò&“°¢&WGW&âfö–B°¢Ð¢–b‡G—VöbbÓÒ'7G&–ær"’°¢F†—2æW'"‚$”åDTåEô”ådÄ”EõE•R"ÂFƒ"Âf–VÆB"G¶¶W—Ò"×W7B&R7G&–æv“°¢&WGW&âfö–B°¢Ð¢–b†÷G2ææöäV×G’bbbçG&–Ò‚’ÓÓÒ""’°¢F†—2æW'"‚$”åDTåEô”ådÄ”EõdÅTR"ÂFƒ"Âf–VÆB"G¶¶W—Ò"×W7Bæ÷B&RV×G–“°¢&WGW&âfö–B°¢Ð¢6öç7BÖ‚Ò÷G2æÖ‚óòFS3°¢–b‡bæÆVæwF‚âÖ‚’°¢F†—2æW'"‚$”åDTåEõdÅTUõDôõôÄôär"ÂFƒ"Âf–VÆB"G¶¶W—Ò"W†6VVG2G¶Ö‡Ò6†&7FW'6“°¢&WGW&âfö–B°¢Ð¢&WGW&âc°¢Ð¢çVÖ&W$f–VÆB†ö&¢Â¶W’ÂFƒ"Â÷G2Ò·Ò’°¢6öç7BbÒö&¥¶¶W•Ó°¢–b‡bÓÓÒfö–B’&WGW&âfö–B°¢–b‚—4f–æ—FTçVÖ&W"‡b’’°¢F†—2æW'"‚$”åDTåEô”ådÄ”EõE•R"ÂFƒ"Âf–VÆB"G¶¶W—Ò"×W7B&Rf–æ—FRçVÖ&W&“°¢&WGW&âfö–B°¢Ð¢–b†÷G2æ–çFVvW"bbçVÖ&W"æ—4–çFVvW"‡b’’°¢F†—2æW'"‚$”åDTåEô”ådÄ”EõdÅTR"ÂFƒ"Âf–VÆB"G¶¶W—Ò"×W7B&Râ–çFVvW&“°¢&WGW&âfö–B°¢Ð¢–b†÷G2æÖ–âÓÒfö–BbbbÂ÷G2æÖ–â’°¢F†—2æW'"‚$”åDTåEô”ådÄ”EõdÅTR"ÂFƒ"Âf–VÆB"G¶¶W—Ò"×W7B&RãÒG¶÷G2æÖ–çÖ“°¢&WGW&âfö–B°¢Ð¢–b†÷G2æÖ‚ÓÒfö–Bbbbâ÷G2æÖ‚’°¢F†—2æW'"‚$”åDTåEô”ådÄ”EõdÅTR"ÂFƒ"Âf–VÆB"G¶¶W—Ò"×W7B&RÃÒG¶÷G2æÖ‡Ö“°¢&WGW&âfö–B°¢Ð¢&WGW&âc°¢Ð¢–Df–VÆB†ö&¢Â¶W’ÂFƒ"Â÷G2Ò·Ò’°¢6öç7BbÒö&¥¶¶W•Ó°¢–b‡bÓÓÒfö–B’°¢–b†÷G2ç&WV—&VB’F†—2æW'"‚$”åDTåEôÔ•54”äuôd”TÄB"ÂFƒ"ÂÖ—76–ær&WV—&VBf–VÆB"G¶¶W—Ò&“°¢&WGW&âfö–B°¢Ð¢–b‚—4–B‡b’’°¢F†—2æW'"‚$”åDTåEô”ådÄ”Eô”B"ÂFƒ"Âf–VÆB"G¶¶W—Ò"×W7BÖF6‚G´”EõEDU$âç6÷W&6WÖ“°¢&WGW&âfö–B°¢Ð¢&WGW&âc°¢Ð§Ð¦gVæ7F–öâ4'&’†2Â&rÂFƒ"ÂÖ‚’°¢–b‡&rÓÓÒfö–B’&WGW&âµÓ°¢–b‚'&’æ—4'&’‡&r’’°¢2æW'"‚$”åDTåEô”ådÄ”EõE•R"ÂFƒ"Â$×W7B&Râ'&’"“°¢&WGW&âµÓ°¢Ð¢–b‡&ræÆVæwF‚âÖ‚’°¢2æW'"‚$”åDTåEôÄ”Ô•B"ÂFƒ"Â'&’W†6VVG2G¶Ö‡Ò—FV×6“°¢&WGW&â&rç6Æ–6RƒÂÖ‚“°¢Ð¢&WGW&â&s°§Ð¦gVæ7F–öâfÆ–FFTÆ–÷WB†2Â&r’°¢6öç7BÆ–÷WBÒ²F—&V7F–öã¢$Å""Â6öÇVÖç3¢2Ó°¢–b‡&rÓÓÒfö–B’&WGW&âÆ–÷WC°¢–b‚—5&V6÷&B‡&r’’°¢2æW'"‚$”åDTåEô”ådÄ”EõE•R"Â"öÆ–÷WB"Â&Æ–÷WB×W7B&Râö&¦V7B"“°¢&WGW&âÆ–÷WC°¢Ð¢2çVæ¶æ÷vä¶W—2‡&rÂÄ”õUEô´U•2Â"öÆ–÷WB"“°¢6öç7BF—&V7F–öâÒ&ræF—&V7F–öã°¢–b†F—&V7F–öâÓÒfö–B’°¢–b‡G—VöbF—&V7F–öâÓÒ'7G&–ær"ÇÂD•$T5D”ôå2æ†2†F—&V7F–öâ’’2æW'"‚$”åDTåEô”ådÄ”EõdÅTR"Â"öÆ–÷WBöF—&V7F–öâ"Â&F—&V7F–öâ×W7B&RÅ"ÂD"÷"F6†&ö&B"“°¢VÇ6RÆ–÷WBæF—&V7F–öâÒF—&V7F–öã°¢Ð¢6öç7B6öÇVÖç2Ò2æçVÖ&W$f–VÆB‡&rÂ&6öÇVÖç2"Â"öÆ–÷WBö6öÇVÖç2"Â²Ö–ã¢ÂÖƒ¢‚Â–çFVvW#¢G'VRÒ“°¢–b†6öÇVÖç2ÓÒfö–B’Æ–÷WBæ6öÇVÖç2Ò6öÇVÖç3°¢6öç7BæöFTvÒ2æçVÖ&W$f–VÆB‡&rÂ&æöFTv"Â"öÆ–÷WBöæöFTv"Â²Ö–ã¢‚ÂÖƒ¢#Ò“°¢6öç7Bw&÷WvÒ2æçVÖ&W$f–VÆB‡&rÂ&w&÷Wv"Â"öÆ–÷WBöw&÷Wv"Â²Ö–ã¢‚ÂÖƒ¢CÒ“°¢–b†æöFTvÓÒfö–B’Æ–÷WBææöFTvÒæöFTv°¢–b†w&÷WvÓÒfö–B’Æ–÷WBæw&÷WvÒw&÷Wv°¢&WGW&âÆ–÷WC°§Ð¦gVæ7F–öâfÆ–FFTw&÷W2†2Â&rÂÖ‚’°¢6öç7B÷WBÒµÓ°¢6öç7B6VVâÒò¢õõU$Uõò¢òæWr6WB‚“°¢4'&’†2Â&rÂ"öw&÷W2"ÂÖ‚’æf÷$V6‚‚†—FVÒÂ’’Óâ°¢6öç7B&6RÒöw&÷W2òG¶—Ö°¢–b‚—5&V6÷&B†—FVÒ’’°¢2æW'"‚$”åDTåEô”ådÄ”EõE•R"Â&6RÂ$w&÷W×W7B&Râö&¦V7B"“°¢&WGW&ã°¢Ð¢2çVæ¶æ÷vä¶W—2†—FVÒÂu$õUô´U•2Â&6R“°¢6öç7B–C"Ò2æ–Df–VÆB†—FVÒÂ&–B"ÂG¶&6WÒö–FÂ²&WV—&VC¢G'VRÒ“°¢6öç7BÆ&VÂÒ2ç7G&–ætf–VÆB†—FVÒÂ&Æ&VÂ"ÂG¶&6WÒöÆ&VÆÂ²Öƒ¢S"Ò“°¢6öç7BFW67&—F–öã"Ò2ç7G&–ætf–VÆB†—FVÒÂ&FW67&—F–öâ"ÂG¶&6WÒöFW67&—F–öæÂ²Öƒ¢&S2Ò“°¢6öç7B&VçBÒ2æ–Df–VÆB†—FVÒÂ'&VçB"ÂG¶&6WÒ÷&VçF“°¢–b‚–C"’&WGW&ã°¢–b‡6VVâæ†2†–C"’’°¢2æW'"‚$”åDTåEôEUÄ”4DUô”B"ÂG¶&6WÒö–FÂGWÆ–6FRw&÷W–B"G¶–C'Ò&“°¢&WGW&ã°¢Ð¢6VVâæFB†–C"“°¢÷WBçW6‚‡²–C¢–C"ÂÆ&VÃ¢Æ&VÂóò–C"ÂââæFW67&—F–öã"ò²FW67&—F–öã¢FW67&—F–öã"Ò¢·ÒÂââç&VçBò²&VçBÒ¢·ÒÒ“°¢Ò“°¢6öç7B'”–BÒæWrÖ†÷WBæÖ‚†r’Óâ¶ræ–BÂuÒ’“°¢÷WBæf÷$V6‚‚†rÂ’’Óâ°¢f"ö#°¢–b‚rç&VçB’&WGW&ã°¢–b‚'”–Bæ†2†rç&VçB’’°¢2æW'"‚$”åDTåEôDätÄ”äuõ$Tb"Âöw&÷W2òG¶—Ò÷&VçFÂw&÷W&VçB"G¶rç&VçGÒ"FöW2æ÷BW†—7F“°¢rç&VçBÒfö–B°¢&WGW&ã°¢Ð¢6öç7B6VVä–G2Òò¢õõU$Uõò¢òæWr6WB…¶ræ–EÒ“°¢ÆWB7W"Òrç&VçC°¢v†–ÆR†7W"’°¢–b‡6VVä–G2æ†2†7W"’’°¢2æW'"‚$”åDTåEô5”4ÄR"Âöw&÷W2òG¶—Ò÷&VçFÂw&÷W&VçB7–6ÆRFWFV7FVBB"G¶7W'Ò&“°¢rç&VçBÒfö–B°¢'&V³°¢Ð¢6VVä–G2æFB†7W"“°¢7W"Ò…ö"Ò'”–BævWB†7W"’’ÓÒçVÆÂòfö–B¢ö"ç&VçC°¢Ð¢Ò“°¢&WGW&â÷WC°§Ð¦gVæ7F–öâfÆ–FFTæöFW2†2Â&rÂw&÷W–G2ÂÖ‚’°¢6öç7B÷WBÒµÓ°¢6öç7B6VVâÒò¢õõU$Uõò¢òæWr6WB‚“°¢4'&’†2Â&rÂ"öæöFW2"ÂÖ‚’æf÷$V6‚‚†—FVÒÂ’’Óâ°¢6öç7B&6RÒöæöFW2òG¶—Ö°¢–b‚—5&V6÷&B†—FVÒ’’°¢2æW'"‚$”åDTåEô”ådÄ”EõE•R"Â&6RÂ$æöFR×W7B&Râö&¦V7B"“°¢&WGW&ã°¢Ð¢2çVæ¶æ÷vä¶W—2†—FVÒÂäôDUô´U•2Â&6R“°¢6öç7B–C"Ò2æ–Df–VÆB†—FVÒÂ&–B"ÂG¶&6WÒö–FÂ²&WV—&VC¢G'VRÒ“°¢6öç7BÆ&VÂÒ2ç7G&–ætf–VÆB†—FVÒÂ&Æ&VÂ"ÂG¶&6WÒöÆ&VÆÂ²&WV—&VC¢G'VRÂæöäV×G“¢G'VRÂÖƒ¢S"Ò“°¢6öç7BFW67&—F–öã"Ò2ç7G&–ætf–VÆB†—FVÒÂ&FW67&—F–öâ"ÂG¶&6WÒöFW67&—F–öæÂ²Öƒ¢&S2Ò“°¢6öç7Bw&÷WÒ2æ–Df–VÆB†—FVÒÂ&w&÷W"ÂG¶&6WÒöw&÷W“°¢6öç7Bv–GF‚Ò2æçVÖ&W$f–VÆB†—FVÒÂ'v–GF‚"ÂG¶&6WÒ÷v–GF†Â²Ö–ã¢CÂÖƒ¢&S2Ò“°¢6öç7B†V–v‡BÒ2æçVÖ&W$f–VÆB†—FVÒÂ&†V–v‡B"ÂG¶&6WÒö†V–v‡FÂ²Ö–ã¢#BÂÖƒ¢&S2Ò“°¢6öç7B‚Ò2æçVÖ&W$f–VÆB†—FVÒÂ'‚"ÂG¶&6WÒ÷†Â²Ö–ã¢ÓSRÂÖƒ¢SRÒ“°¢6öç7B’Ò2æçVÖ&W$f–VÆB†—FVÒÂ'’"ÂG¶&6WÒ÷–Â²Ö–ã¢ÓSRÂÖƒ¢SRÒ“°¢6öç7BÆö6¶VE&rÒ—FVÒæÆö6¶VC°¢–b†Æö6¶VE&rÓÒfö–BbbG—VöbÆö6¶VE&rÓÒ&&ööÆVâ"’2æW'"‚$”åDTåEô”ådÄ”EõE•R"ÂG¶&6WÒöÆö6¶VFÂ&Æö6¶VB×W7B&R&ööÆVâ"“°¢6öç7BÆö6¶VBÒÆö6¶VE&rÓÓÒG'VS°¢–b‡‚ÓÓÒfö–BÓÒ‡’ÓÓÒfö–B’’2æW'"‚$”åDTåEô”ådÄ”EõdÅTR"Â&6RÂ'‚æB’×W7B&R&÷f–FVBFövWF†W""“°¢–b†Æö6¶VBbb‡‚ÓÓÒfö–BÇÂ’ÓÓÒfö–B’’2æW'"‚$”åDTåEô”ådÄ”EõdÅTR"ÂG¶&6WÒöÆö6¶VFÂ&Æö6¶VBæöFW2&WV—&RW‡Æ–6—B‚æB’"Â%&÷f–FR‚÷’÷"&VÖ÷fRÆö6¶VBâ"“°¢6öç7B¶–æE&rÒ—FVÒæ¶–æC°¢–b†¶–æE&rÓÒfö–Bbb¶–æE&rÓÒ&6&B"bb¶–æE&rÓÒ'FW‡B"’2æW'"‚$”åDTåEô”ådÄ”EõdÅTR"ÂG¶&6WÒö¶–æFÂv¶–æB×W7B&R&6&B"÷"'FW‡B"r“°¢6öç7B¶–æBÒ¶–æE&rÓÓÒ'FW‡B"ò'FW‡B"¢&6&B#°¢–b†w&÷WÓÒfö–Bbbw&÷W–G2æ†2†w&÷W’’2æW'"‚$”åDTåEôDätÄ”äuõ$Tb"ÂG¶&6WÒöw&÷WÂw&÷W"G¶w&÷WÒ"FöW2æ÷BW†—7F“°¢–b‚–C"ÇÂÆ&VÂ’&WGW&ã°¢–b‡6VVâæ†2†–C"’’°¢2æW'"‚$”åDTåEôEUÄ”4DUô”B"ÂG¶&6WÒö–FÂGWÆ–6FRæöFR–B"G¶–C'Ò&“°¢&WGW&ã°¢Ð¢6VVâæFB†–C"“°¢÷WBçW6‚‡°¢–C¢–C"À¢Æ&VÂÀ¢¶–æBÀ¢Æö6¶VBÀ¢ââæFW67&—F–öã"ò²FW67&—F–öã¢FW67&—F–öã"Ò¢·ÒÀ¢ââæw&÷Wbbw&÷W–G2æ†2†w&÷W’ò²w&÷WÒ¢·ÒÀ¢ââçv–GF‚ÓÒfö–Bò²v–GF‚Ò¢·ÒÀ¢ââæ†V–v‡BÓÒfö–Bò²†V–v‡BÒ¢·ÒÀ¢ââç‚ÓÒfö–Bbb’ÓÒfö–Bò²‚Â’Ò¢·Ð¢Ò“°¢Ò“°¢&WGW&â÷WC°§Ð¦gVæ7F–öâfÆ–FFTVFvW2†2Â&rÂæöFT–G2ÂÖ‚’°¢6öç7B÷WBÒµÓ°¢6öç7B6VVâÒò¢õõU$Uõò¢òæWr6WB‚“°¢4'&’†2Â&rÂ"öVFvW2"ÂÖ‚’æf÷$V6‚‚†—FVÒÂ’’Óâ°¢6öç7B&6RÒöVFvW2òG¶—Ö°¢–b‚—5&V6÷&B†—FVÒ’’°¢2æW'"‚$”åDTåEô”ådÄ”EõE•R"Â&6RÂ$VFvR×W7B&Râö&¦V7B"“°¢&WGW&ã°¢Ð¢2çVæ¶æ÷vä¶W—2†—FVÒÂTDtUô´U•2Â&6R“°¢6öç7Bg&öÒÒ2æ–Df–VÆB†—FVÒÂ&g&öÒ"ÂG¶&6WÒög&öÖÂ²&WV—&VC¢G'VRÒ“°¢6öç7BFòÒ2æ–Df–VÆB†—FVÒÂ'Fò"ÂG¶&6WÒ÷FöÂ²&WV—&VC¢G'VRÒ“°¢6öç7BÆ&VÂÒ2ç7G&–ætf–VÆB†—FVÒÂ&Æ&VÂ"ÂG¶&6WÒöÆ&VÆÂ²Öƒ¢#Ò“°¢6öç7BW‡Æ–6—D–BÒ2æ–Df–VÆB†—FVÒÂ&–B"ÂG¶&6WÒö–F“°¢6öç7B¶–æE&rÒ—FVÒæ¶–æC°¢–b†¶–æE&rÓÒfö–Bbb¶–æE&rÓÒ&FF"bb¶–æE&rÓÒ&6öçG&öÂ"’2æW'"‚$”åDTåEô”ådÄ”EõdÅTR"ÂG¶&6WÒö¶–æFÂv¶–æB×W7B&R&FF"÷"&6öçG&öÂ"r“°¢6öç7B¶–æBÒ¶–æE&rÓÓÒ&6öçG&öÂ"ò&6öçG&öÂ"¢&FF#°¢–b‚g&öÒÇÂFò’&WGW&ã°¢–b‚æöFT–G2æ†2†g&öÒ’’2æW'"‚$”åDTåEôDätÄ”äuõ$Tb"ÂG¶&6WÒög&öÖÂVFvR6÷W&6RæöFR"G¶g&ö×Ò"FöW2æ÷BW†—7F“°¢–b‚æöFT–G2æ†2‡Fò’’2æW'"‚$”åDTåEôDätÄ”äuõ$Tb"ÂG¶&6WÒ÷FöÂVFvRF&vWBæöFR"G·F÷Ò"FöW2æ÷BW†—7F“°¢–b‚æöFT–G2æ†2†g&öÒ’ÇÂæöFT–G2æ†2‡Fò’’&WGW&ã°¢ÆWB–C"ÒW‡Æ–6—D–C°¢–b‚–C"’°¢6öç7B7FVÒÒUòG¶g&ö×ÕõòG·F÷Öç6Æ–6RƒÂ#“°¢–C"Ò7FVÓ°¢ÆWBâÒ#°¢v†–ÆR‡6VVâæ†2†–C"’’–C"ÒG·7FV×ÕòG¶â²·Ö°¢Ð¢–b‡6VVâæ†2†–C"’’°¢2æW'"‚$”åDTåEôEUÄ”4DUô”B"ÂG¶&6WÒö–FÂGWÆ–6FRVFvR–B"G¶–C'Ò&“°¢&WGW&ã°¢Ð¢6VVâæFB†–C"“°¢÷WBçW6‚‡²–C¢–C"Âg&öÒÂFòÂ¶–æBÂââæÆ&VÂò²Æ&VÂÒ¢·ÒÒ“°¢Ò“°¢&WGW&â÷WC°§Ð¦gVæ7F–öâfÆ–FFT–çFVçB‡&rÂÆ–Ö—G2Ò·Ò’°¢6öç7B2ÒæWr6öÆÆV7F÷"‚“°¢–b‚—5&V6÷&B‡&r’’°¢F‡&÷ræWr–çFVçDW'&÷"‚$–çFVçB&ö÷B×W7B&Râö&¦V7B"Â·²6öFS¢$”åDTåEô”ådÄ”Eõ$ôõB"Â6WfW&—G“¢&W'&÷""ÂFƒ¢"ò"ÂÖW76vS¢$–çFVçB&ö÷B×W7B&RÖ–æröö&¦V7B"ÕÒÂ$”åDTåEô”ådÄ”Eõ$ôõB"“°¢Ð¢2çVæ¶æ÷vä¶W—2‡&rÂ$ôõEô´U•2Â""“°¢–b‡&rçfW'6–öâÓÒ’2æW'"‚$”åDTåEõdU%4”ôâ"Â"÷fW'6–öâ"Â'fW'6–öâ×W7B&R"“°¢6öç7BF—FÆS"Ò2ç7G&–ætf–VÆB‡&rÂ'F—FÆR"Â"÷F—FÆR"Â²&WV—&VC¢G'VRÂæöäV×G“¢G'VRÂÖƒ¢S"Ò’óò"#°¢6öç7BFW67&—F–öã"Ò2ç7G&–ætf–VÆB‡&rÂ&FW67&—F–öâ"Â"öFW67&—F–öâ"Â²Öƒ¢FS2Ò“°¢ÆWBF†VÖRÒ&Ö—7B#°¢–b‡&rçF†VÖRÓÒfö–B’°¢–b‡G—Vöb&rçF†VÖRÓÒ'7G&–ær"ÇÂD„TÔU2æ†2‡&rçF†VÖR’’2æW'"‚$”åDTåEô”ådÄ”EõdÅTR"Â"÷F†VÖR"Â'F†VÖR×W7B&RÖ—7BÂW"ÂÖ–Fæ–v‡B÷"&ÇVW&–çB"“°¢VÇ6RF†VÖRÒ&rçF†VÖS°¢Ð¢6öç7BÆ–÷WBÒfÆ–FFTÆ–÷WB†2Â&ræÆ–÷WB“°¢6öç7BÖ„æöFW2ÒÆ–Ö—G2æÖ„æöFW2óòS°¢6öç7BÖ„VFvW2ÒÆ–Ö—G2æÖ„VFvW2óòS3°¢6öç7BÖ„w&÷W2ÒÆ–Ö—G2æÖ„w&÷W2óò°¢6öç7Bw&÷W2ÒfÆ–FFTw&÷W2†2Â&ræw&÷W2ÂÖ„w&÷W2“°¢6öç7Bw&÷W–G2ÒæWr6WB†w&÷W2æÖ‚†r’Óâræ–B’“°¢6öç7BæöFW2ÒfÆ–FFTæöFW2†2Â&rææöFW2Âw&÷W–G2ÂÖ„æöFW2“°¢6öç7BæöFT–G2ÒæWr6WB†æöFW2æÖ‚†â’Óââæ–B’“°¢6öç7BVFvW2ÒfÆ–FFTVFvW2†2Â&ræVFvW2ÂæöFT–G2ÂÖ„VFvW2“°¢6öç7B6öçG&öÇ5&rÒ4'&’†2Â&ræ6öçG&öÇ2Â"ö6öçG&öÇ2"Â#“°¢6öç7B6ö×WFU&rÒ4'&’†2Â&ræ6ö×WFRÂ"ö6ö×WFR"Â#“°¢6öç7Bf–Ww5&rÒ4'&’†2Â&rçf–Ww2Â"÷f–Ww2"Â#“°¢²ââæ6öçG&öÇ5&ræÖ‚‡‚Â’’Óâ·‚Âö6öçG&öÇ2òG¶—ÖÒ’Âââæ6ö×WFU&ræÖ‚‡‚Â’’Óâ·‚Âö6ö×WFRòG¶—ÖÒ’Âââçf–Ww5&ræÖ‚‡‚Â’’Óâ·‚Â÷f–Ww2òG¶—ÖÒ•Òæf÷$V6‚‚…¶—FVÒÂFƒ%Ò’Óâ°¢–b‚—5&V6÷&B†—FVÒ’’2æW'"‚$”åDTåEô”ådÄ”EõE•R"ÂFƒ"Â$VçG'’×W7B&Râö&¦V7B"“°¢Ò“°¢–b‚—5&V6÷&B‡&r’’2æW'"‚$”åDTåEô”ådÄ”Eõ$ôõB"Â"ò"Â$–çFVçB&ö÷B×W7B&RÖ–æröö&¦V7B"“°¢–b†2æW'&÷'2æÆVæwF‚’°¢F‡&÷ræWr–çFVçDW'&÷"†G¶2æW'&÷'2æÆVæwF‡Ò–çFVçBfÆ–FF–öâW'&÷"‡2“¢G¶2æW'&÷'5³ÒæÖW76vWÖÂ2æW'&÷'2Â2æW'&÷'5³Òæ6öFR“°¢Ð¢&WGW&â°¢fW'6–öã¢À¢F—FÆS¢F—FÆS"À¢ââæFW67&—F–öã"ò²FW67&—F–öã¢FW67&—F–öã"Ò¢·ÒÀ¢F†VÖRÀ¢Æ–÷WBÀ¢w&÷W2À¢æöFW2À¢VFvW2À¢6öçG&öÇ3¢6öçG&öÇ5&rÀ¢6ö×WFS¢6ö×WFU&rÀ¢f–Ww3¢f–Ww5&p¢Ó°§Ð¦6öç7B4dUE•ôÔ$t”âÒãC°¦6öç7BD•DÄUôdôåBÒS°¦6öç7B$ôE•ôdôåBÒ"ãS°¦6öç7BÄ”äUô„T”t…BÒãCS°¦6öç7BD•DÄUôÄ”äUô„T”t…BÒã3S°¦6öç7BDD”ärÒC°¦6öç7BÔ”åõt”ED‚ÒCC°¦6öç7BÔ…õt”ED‚Ò3#°¦6öç7BÔ”åô„T”t…BÒSc°¦6öç7BDU45ôäEU$ÅôÔ‚Ò#ƒ°¦6öç7BD•DÄUõDõôDU45ôtÒc°¦6öç7Bu$õUõDD”ärÒ3#°¦6öç7Bu$õUô„T”t…BÒCC°¦6öç7B4ôåE$ôÅõ4•¤U2Ò°¢6Æ–FW#¢²v–GFƒ¢#cÂ†V–v‡C¢ƒBÒÀ¢¶æö#¢²v–GFƒ¢SÂ†V–v‡C¢SÒÀ¢7v—F6ƒ¢²v–GFƒ¢#Â†V–v‡C¢s"ÒÀ¢6VÆV7C¢²v–GFƒ¢##Â†V–v‡C¢ƒBÒÀ¢¦÷—7F–6³&C¢²v–GFƒ¢#Â†V–v‡C¢#Ð§Ó°¦6öç7Bd”Uuõ4•¤U2Ò°¢Æ–æUö6†'C¢²v–GFƒ¢C#Â†V–v‡C¢3ÒÀ¢gVæ7F–öå÷Æ÷C¢²v–GFƒ¢C#Â†V–v‡C¢3#ÒÀ¢ÖWG&–3¢²v–GFƒ¢##Â†V–v‡C¢Ð§Ó°¦6öç7Bä%$õuô4„%2Òò¢õõU$Uõò¢òæWr6WB…°¢&’"À¢&Â"À¢$’"À¢'Â"À¢""À¢"â"À¢"Â"À¢#¢"À¢#²"À¢"r"À¢r"rÀ¢&"À¢"‚"À¢"’"À¢%²"À¢%Ò"À¢'²"À¢'Ò"À¢"Ò"À¢"ò"À¢%ÅÂ ¥Ò“°¦6öç7Bt”DUôÄõtU"Òò¢õõU$Uõò¢òæWr6WB…²&Ò"Â'r%Ò“°¦6öç7Bt”DUõUU"Òò¢õõU$Uõò¢òæWr6WB…²$Ò"Â%r%Ò“°¦6öç7Bt”DUõ5”Ô$ôÅ2Òò¢õõU$Uõò¢òæWr6WB…²$"Â"R"Â"b"Â,*r"Â.(J"%Ò“°¦gVæ7F–öâ—46¦´6öFUö–çB†7’°¢&WGW&â7ãÒC3S"bb7ÃÒCCCrÇÂ7ãÒ“Bbb7ÃÒ#3SÇÂ7ãÒ#3S2bb7ÃÒ33ÇÂ7ãÒ33"bb7ÃÒ““2ÇÂ7ãÒ““c‚bb7ÃÒC“S’ÇÂ7ãÒC“cbb7ÃÒC#“ÇÂ7ãÒCC3"bb7ÃÒSS#2ÇÂ7ãÒc3sCBbb7ÃÒcC#SRÇÂ7ãÒcSs"bb7ÃÒcS2ÇÂ7ãÒcS#ƒbb7ÃÒcS3sbÇÂ7ãÒcSSBbb7ÃÒcSSÇÂ7ãÒ#ssCBbb7ÃÒ#“s“ÇÂ7ãÒ3s"bb7ÃÒ#c#C°§Ð¦gVæ7F–öâ—46¦´6†"†6‚’°¢6öç7B7Ò6‚æ6öFUö–çDBƒ“°¢&WGW&â7ÓÒfö–Bbb—46¦´6öFUö–çB†7“°§Ð¦gVæ7F–öâ6†$f7F÷"†6‚’°¢–b†6‚ÓÓÒ""ÇÂ6‚ÓÓÒ ’"’&WGW&âã3°¢–b†6‚ÓÓÒ%Æâ"ÇÂ6‚ÓÓÒ%Ç""’&WGW&â°¢6öç7B7Ò6‚æ6öFUö–çDBƒ’óò°¢–b†—46¦´6öFUö–çB†7’’&WGW&â°¢–b†7ãÒC‚bb7ÃÒSr’&WGW&âãSƒ°¢–b„ä%$õuô4„%2æ†2†6‚’’&WGW&âã3#°¢–b…t”DUôÄõtU"æ†2†6‚’’&WGW&âãƒc°¢–b…t”DUõUU"æ†2†6‚’’&WGW&âã“C°¢–b…t”DUõ5”Ô$ôÅ2æ†2†6‚’’&WGW&âã“°¢–b†7ãÒcRbb7ÃÒ“’&WGW&âãcc°¢–b†7ãÒ“rbb7ÃÒ#"’&WGW&âãSc°¢–b†7â#r’&WGW&âãcƒ°¢&WGW&âãc°§Ð¦gVæ7F–öâW7F–ÖFUFW‡B‡FW‡C"ÂföçE6—¦RÒB’°¢–b‚FW‡C"’&WGW&â°¢6öç7B6—¦RÒçVÖ&W"æ—4f–æ—FR†föçE6—¦R’bbföçE6—¦RâòföçE6—¦R¢C°¢ÆWBÖ…v–GF‚Ò°¢f÷"†6öç7BÆ–æRöbFW‡C"ç7Æ—B‚%Æâ"’’°¢ÆWBrÒ°¢f÷"†6öç7B6‚öbÆ–æR’°¢–b†6‚ÓÓÒ%Ç""’6öçF–çVS°¢r³Ò6†$f7F÷"†6‚“°¢Ð¢–b‡râÖ…v–GF‚’Ö…v–GF‚Òs°¢Ð¢&WGW&âÖ…v–GF‚¢6—¦R¢4dUE•ôÔ$t”ã°§Ð¦gVæ7F–öâFö¶Væ—¦R‡&w&‚’°¢6öç7BFö¶Vç2ÒµÓ°¢ÆWBv÷&BÒ"#°¢ÆWB76W2Ò"#°¢6öç7BfÇW6…v÷&BÒ‚’Óâ°¢–b‡v÷&BÓÒ""’°¢Fö¶Vç2çW6‚‡²FW‡C¢v÷&BÂ76S¢fÇ6RÒ“°¢v÷&BÒ"#°¢Ð¢Ó°¢6öç7BfÇW6…76W2Ò‚’Óâ°¢–b‡76W2ÓÒ""’°¢Fö¶Vç2çW6‚‡²FW‡C¢76W2Â76S¢G'VRÒ“°¢76W2Ò"#°¢Ð¢Ó°¢f÷"†6öç7B6‚öb&w&‚’°¢–b†6‚ÓÓÒ""ÇÂ6‚ÓÓÒ ’"’°¢fÇW6…v÷&B‚“°¢76W2³Ò6ƒ°¢ÒVÇ6R–b†—46¦´6†"†6‚’’°¢fÇW6…v÷&B‚“°¢fÇW6…76W2‚“°¢Fö¶Vç2çW6‚‡²FW‡C¢6‚Â76S¢fÇ6RÒ“°¢ÒVÇ6R°¢fÇW6…76W2‚“°¢v÷&B³Ò6ƒ°¢Ð¢Ð¢fÇW6…v÷&B‚“°¢fÇW6…76W2‚“°¢&WGW&âFö¶Vç3°§Ð¦gVæ7F–öâw&FW‡B‡FW‡C"ÂÖ…v–GF‚ÂföçE6—¦RÒB’°¢6öç7B6—¦RÒçVÖ&W"æ—4f–æ—FR†föçE6—¦R’bbföçE6—¦RâòföçE6—¦R¢C°¢6öç7BÆ–Ö—BÒçVÖ&W"æ—4f–æ—FR†Ö…v–GF‚’bbÖ…v–GF‚âòÖ…v–GF‚¢–æf–æ—G“°¢6öç7BW2ÒRÓ“°¢6öç7B&w&‡2ÒFW‡C"ç7Æ—B‚õÇ#õÆâò“°¢6öç7B÷WBÒµÓ°¢f÷"†6öç7B&öb&w&‡2’°¢–b‡&ÓÓÒ""’°¢÷WBçW6‚‚""“°¢6öçF–çVS°¢Ð¢–b†Æ–Ö—BÓÓÒ–æf–æ—G’’°¢÷WBçW6‚‡&“°¢6öçF–çVS°¢Ð¢6öç7BFö¶Vç2ÒFö¶Væ—¦R‡&“°¢ÆWBÆ–æRÒ"#°¢ÆWBÆ–æUv–GF‚Ò°¢ÆWBVæF–æu76RÒfÇ6S°¢6öç7B76Uv–GF‚ÒW7F–ÖFUFW‡B‚""Â6—¦R“°¢6öç7BW6„Æ–æRÒ‚’Óâ°¢÷WBçW6‚†Æ–æR“°¢Æ–æRÒ"#°¢Æ–æUv–GF‚Ò°¢Ó°¢6öç7BVæD†&D'&ö¶VâÒ‡Fö¶Vâ’Óâ°¢f÷"†6öç7B6‚öbFö¶Vâ’°¢6öç7B7rÒW7F–ÖFUFW‡B†6‚Â6—¦R“°¢–b†Æ–æRÓÒ""bbÆ–æUv–GF‚²7râÆ–Ö—B²W2’W6„Æ–æR‚“°¢Æ–æR³Ò6ƒ°¢Æ–æUv–GF‚³Ò7s°¢Ð¢Ó°¢f÷"†6öç7BFö²öbFö¶Vç2’°¢–b‡Fö²ç76R’°¢–b†Æ–æRÓÒ""’VæF–æu76RÒG'VS°¢6öçF–çVS°¢Ð¢6öç7BrÒW7F–ÖFUFW‡B‡Fö²çFW‡BÂ6—¦R“°¢–b†Æ–æRÓÒ""’°¢6öç7B6WrÒVæF–æu76Rò76Uv–GF‚¢°¢–b†Æ–æUv–GF‚²6Wr²rÃÒÆ–Ö—B²W2’°¢–b‡VæF–æu76R’°¢Æ–æR³Ò"#°¢Æ–æUv–GF‚³Ò76Uv–GFƒ°¢Ð¢Æ–æR³ÒFö²çFW‡C°¢Æ–æUv–GF‚³Òs°¢VæF–æu76RÒfÇ6S°¢6öçF–çVS°¢Ð¢VæF–æu76RÒfÇ6S°¢W6„Æ–æR‚“°¢Ð¢–b‡rÃÒÆ–Ö—B²W2’°¢Æ–æRÒFö²çFW‡C°¢Æ–æUv–GF‚Òs°¢ÒVÇ6R°¢VæD†&D'&ö¶Vâ‡Fö²çFW‡B“°¢Ð¢Ð¢÷WBçW6‚†Æ–æR“°¢Ð¢&WGW&â÷WBæÆVæwF‚âò÷WB¢²"%Ó°§Ð¦gVæ7F–öâ&÷VæC‡fÇVR’°¢–b‚çVÖ&W"æ—4f–æ—FR‡fÇVR’’&WGW&â°¢&WGW&âÖF‚ç&÷VæB‡fÇVR¢’ò°§Ð¦gVæ7F–öâf–æ—FU÷6—F—fR‡fÇVRÂfÆÆ&6²’°¢&WGW&âG—VöbfÇVRÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡fÇVR’bbfÇVRâòfÇVR¢fÆÆ&6³°§Ð¦gVæ7F–öâÆöö·Wf&–çE6—¦R†¶–æBÂf&–çB’°¢–b‡f&–çBÓÒfö–B’°¢–b„4ôåE$ôÅõ4•¤U5·f&–çEÒ’&WGW&â4ôåE$ôÅõ4•¤U5·f&–çEÓ°¢–b…d”Uuõ4•¤U5·f&–çEÒ’&WGW&âd”Uuõ4•¤U5·f&–çEÓ°¢&WGW&âfö–B°¢Ð¢7v—F6‚†¶–æB’°¢66R&6öçG&öÂ# ¢&WGW&â4ôåE$ôÅõ4•¤U2ç6Æ–FW#°¢66R&6†'B# ¢&WGW&âd”Uuõ4•¤U2æÆ–æUö6†'C°¢66R'Æ÷B# ¢&WGW&âd”Uuõ4•¤U2ægVæ7F–öå÷Æ÷C°¢66R&ÖWG&–2# ¢&WGW&âd”Uuõ4•¤U2æÖWG&–3°¢FVfVÇC ¢&WGW&âfö–B°¢Ð§Ð¦gVæ7F–öâÖV7W&T6&DÆ–¶R‡7V2ÂFW‡DöæÇ’’°¢6öç7BÆ&VÂÒ7V2æÆ&VÂóò"#°¢6öç7BFW67&—F–öã"ÒFW‡DöæÇ’ò""¢7V2æFW67&—F–öâóò"#°¢6öç7BF—FÆTföçBÒf–æ—FU÷6—F—fR‡7V2çF—FÆTföçE6—¦RÂFW‡DöæÇ’òf–æ—FU÷6—F—fR‡7V2æföçE6—¦RÂD•DÄUôdôåB’¢D•DÄUôdôåB“°¢6öç7B&öG”föçBÒf–æ—FU÷6—F—fR‡7V2æföçE6—¦RÂ$ôE•ôdôåB“°¢6öç7BÆ–æT†V–v‡BÒf–æ—FU÷6—F—fR‡7V2æÆ–æT†V–v‡BÂÄ”äUô„T”t…B“°¢6öç7BFF–ærÒG—Vöb7V2çFF–ærÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡7V2çFF–ær’bb7V2çFF–ærãÒò7V2çFF–ær¢DD”äs°¢6öç7BÖ–åv–GF‚Òf–æ—FU÷6—F—fR‡7V2æÖ–åv–GF‚ÂÔ”åõt”ED‚“°¢6öç7BÖ…v–GF‚Òf–æ—FU÷6—F—fR‡7V2æÖ…v–GF‚ÂÔ…õt”ED‚“°¢6öç7BÖ–ä†V–v‡BÒÖF‚æÖ‚„Ô”åô„T”t…BÂf–æ—FU÷6—F—fR‡7V2æÖ–ä†V–v‡BÂÔ”åô„T”t…B’“°¢ÆWBv–GFƒ°¢–b‡G—Vöb7V2çv–GF‚ÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡7V2çv–GF‚’bb7V2çv–GF‚â’°¢v–GF‚Ò&÷VæC‡7V2çv–GF‚“°¢ÒVÇ6R°¢6öç7BF—FÆUv–GF‚ÒW7F–ÖFUFW‡B†Æ&VÂÂF—FÆTföçB“°¢6öç7BFW65v–GF‚ÒFW67&—F–öã"ÓÒ""òW7F–ÖFUFW‡B†FW67&—F–öã"Â&öG”föçB’¢°¢6öç7BæGW&ÂÒÖF‚æÖ‚‡F—FÆUv–GF‚ÂÖF‚æÖ–â†FW65v–GF‚ÂDU45ôäEU$ÅôÔ‚’’²"¢FF–æs°¢6öç7B6Æ×VBÒÖF‚æÖ–â†Ö…v–GF‚ÂÖF‚æÖ‚†Ö–åv–GF‚ÂæGW&Â’“°¢v–GF‚ÒÖF‚æÖ–â†Ö…v–GF‚ÂÖF‚æÖ‚†Ö–åv–GF‚ÂÖF‚æ6V–Â†6Æ×VB’’“°¢Ð¢v–GF‚ÒÖF‚æÖ‚ƒÂ&÷VæC‡v–GF‚’“°¢6öç7B6öçFVçEv–GF‚ÒÖF‚æÖ‚ƒÂv–GF‚Ò"¢FF–ær“°¢6öç7BF—FÆTÆ–æW2Òw&FW‡B†Æ&VÂÂ6öçFVçEv–GF‚ÂF—FÆTföçB“°¢ÆWB†V–v‡BÒ"¢FF–ær²F—FÆTÆ–æW2æÆVæwF‚¢F—FÆTföçB¢D•DÄUôÄ”äUô„T”t…C°¢–b†FW67&—F–öã"ÓÒ""’°¢6öç7BFW64Æ–æW2Òw&FW‡B†FW67&—F–öã"Â6öçFVçEv–GF‚Â&öG”föçB“°¢†V–v‡B³ÒD•DÄUõDõôDU45ôt²FW64Æ–æW2æÆVæwF‚¢&öG”föçB¢Æ–æT†V–v‡C°¢Ð¢–b‡G—Vöb7V2æ†V–v‡BÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡7V2æ†V–v‡B’bb7V2æ†V–v‡Bâ’°¢†V–v‡BÒÖF‚æÖ‚††V–v‡BÂ7V2æ†V–v‡B“°¢Ð¢†V–v‡BÒÖF‚æÖ‚†Ö–ä†V–v‡BÂÖF‚æ6V–Â††V–v‡B’“°¢&WGW&â²v–GF‚Â†V–v‡C¢&÷VæC††V–v‡B’Ó°§Ð¦7–æ2gVæ7F–öâÖV7W&TæöFR‡7V2’°¢6öç7B¶–æBÒ7V2æ¶–æBóò&æöFR#°¢–b‡7V2ç6—¦–ærÓÓÒ&f—†VB"bbG—Vöb7V2çv–GF‚ÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡7V2çv–GF‚’bb7V2çv–GF‚âbbG—Vöb7V2æ†V–v‡BÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡7V2æ†V–v‡B’bb7V2æ†V–v‡Bâ’°¢&WGW&â²v–GFƒ¢ÖF‚æÖ‚ƒÂ&÷VæC‡7V2çv–GF‚’’Â†V–v‡C¢ÖF‚æÖ‚ƒÂ&÷VæC‡7V2æ†V–v‡B’’Ó°¢Ð¢–b†¶–æBÓÓÒ&w&÷W"’°¢6öç7BÆ&VÂÒ7V2æÆ&VÂóò"#°¢6öç7BföçBÒf–æ—FU÷6—F—fR‡7V2çF—FÆTföçE6—¦RÂf–æ—FU÷6—F—fR‡7V2æföçE6—¦RÂD•DÄUôdôåB’“°¢6öç7Bv–GF‚ÒG—Vöb7V2çv–GF‚ÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡7V2çv–GF‚’bb7V2çv–GF‚âò7V2çv–GF‚¢W7F–ÖFUFW‡B†Æ&VÂÂföçB’²u$õUõDD”äs°¢6öç7B†V–v‡BÒG—Vöb7V2æ†V–v‡BÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡7V2æ†V–v‡B’bb7V2æ†V–v‡Bâò7V2æ†V–v‡B¢u$õUô„T”t…C°¢&WGW&â²v–GFƒ¢ÖF‚æÖ‚ƒÂ&÷VæC‡v–GF‚’’Â†V–v‡C¢ÖF‚æÖ‚ƒÂ&÷VæC††V–v‡B’’Ó°¢Ð¢6öç7Bf&–çBÒ7V2çf&–çC°¢–b‡f&–çBÓÓÒ'FW‡B"ÇÂf&–çBÓÓÒfö–Bbb¶–æBÓÓÒ'F—FÆR"’°¢&WGW&âÖV7W&T6&DÆ–¶R‡7V2ÂG'VR“°¢Ð¢6öç7Bf—†VE6—¦RÒÆöö·Wf&–çE6—¦R†¶–æBÂf&–çB“°¢–b†f—†VE6—¦R’°¢6öç7Bv–GF‚ÒG—Vöb7V2çv–GF‚ÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡7V2çv–GF‚’bb7V2çv–GF‚âò7V2çv–GF‚¢f—†VE6—¦Rçv–GFƒ°¢6öç7B†V–v‡BÒG—Vöb7V2æ†V–v‡BÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡7V2æ†V–v‡B’bb7V2æ†V–v‡Bâò7V2æ†V–v‡B¢f—†VE6—¦Ræ†V–v‡C°¢&WGW&â²v–GFƒ¢ÖF‚æÖ‚ƒÂ&÷VæC‡v–GF‚’’Â†V–v‡C¢ÖF‚æÖ‚ƒÂ&÷VæC††V–v‡B’’Ó°¢Ð¢&WGW&âÖV7W&T6&DÆ–¶R‡7V2ÂfÇ6R“°§Ð¦6öç7BDTdTÅEôäôDUôtÒ#C°¦6öç7BDTdTÅEôu$õUôtÒCƒ°¦6öç7BDTdTÅEôÄ”U%ôtÒcC°¦6öç7BDTdTÅEôu$õUõDD”ärÒc°¦6öç7BDTdTÅEõD•DÄUõDD”ärÒ3ƒ°¦6öç7BDTdTÅEô4ôÅTÔå2Ò3°¦6öç7BD4„$ô$Eô$Äô4µôtÒ3#°¦6öç7Bu$õUôÔ”åõt”ED…ôU…E$Ò#C°¦6öç7Bu$õUôÔ”åô„T”t…EôU…E$Òƒ°¦6öç7Bu$õUôÄ$TÅôdôåBÒS°¦6öç7BdÄÄ$4µôäôDUõt”ED‚Ò°¦6öç7BdÄÄ$4µôäôDUô„T”t…BÒc°¦gVæ7F–öâf–æ—FTçVÖ&W"‡fÇVRÂfÆÆ&6²’°¢&WGW&âG—VöbfÇVRÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡fÇVR’òfÇVR¢fÆÆ&6³°§Ð¦gVæ7F–öâf–æ—FU6—¦R‡fÇVRÂfÆÆ&6²’°¢&WGW&âG—VöbfÇVRÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡fÇVR’bbfÇVRâòfÇVR¢fÆÆ&6³°§Ð¦gVæ7F–öâ&V7G4÷fW&Æ†Â"’°¢&WGW&âç‚Â"ç‚²"çv–GF‚bb"ç‚Âç‚²çv–GF‚bbç’Â"ç’²"æ†V–v‡Bbb"ç’Âç’²æ†V–v‡C°§Ð¦gVæ7F–öâ—4Æö6¶VDæöFR†æöFR’°¢&WGW&â†æöFRæÆö6¶VBbbæöFRç÷6—F–öâbbçVÖ&W"æ—4f–æ—FR†æöFRç÷6—F–öâç‚’bbçVÖ&W"æ—4f–æ—FR†æöFRç÷6—F–öâç’’“°§Ð¦gVæ7F–öâæöFU6—¦R†æöFR’°¢f"ö"Âö##°¢&WGW&â°¢v–GFƒ¢f–æ—FU6—¦R‚…ö"ÒæöFRç6—¦R’ÓÒçVÆÂòfö–B¢ö"çv–GF‚ÂdÄÄ$4µôäôDUõt”ED‚’À¢†V–v‡C¢f–æ—FU6—¦R‚…ö#"ÒæöFRç6—¦R’ÓÒçVÆÂòfö–B¢ö#"æ†V–v‡BÂdÄÄ$4µôäôDUô„T”t…B¢Ó°§Ð¦gVæ7F–öâÆö6¶VD÷fW&Æv&æ–æw2†æöFW2Â&V7G2’°¢6öç7Bv&æ–æw2ÒµÓ°¢f÷"†6öç7BÆö6¶VBöbæöFW2’°¢–b‚—4Æö6¶VDæöFR†Æö6¶VB’’6öçF–çVS°¢6öç7BÇ"Ò&V7G5¶Æö6¶VBæ–EÓ°¢–b‚Ç"’6öçF–çVS°¢f÷"†6öç7B÷F†W"öbæöFW2’°¢–b†÷F†W"æ–BÓÓÒÆö6¶VBæ–BÇÂ—4Æö6¶VDæöFR†÷F†W"’’6öçF–çVS°¢6öç7B÷"Ò&V7G5¶÷F†W"æ–EÓ°¢–b‚÷"’6öçF–çVS°¢–b‡&V7G4÷fW&Æ†Ç"Â÷"’’°¢v&æ–æw2çW6‚‡°¢6öFS¢$Ä”õUEôÄô4´TEôõdU$Ä"À¢6WfW&—G“¢'v&æ–ær"À¢Fƒ¢öæöFW2òG¶Æö6¶VBæ–GÖÀ¢ÖW76vS¢Æö6¶VBæöFR"G¶Æö6¶VBæ–GÒ"÷fW&Æ2Æ–BÖ÷WBæöFR"G¶÷F†W"æ–GÒ"æ ¢Ò“°¢Ð¢Ð¢Ð¢&WGW&âv&æ–æw3°§Ð¦gVæ7F–öâ6÷'D'”÷&FW"†æöFW2’°¢&WGW&âæöFW2æÖ‚†æöFRÂ–æFW‚’Óâ‡²æöFRÂ–æFW‚Ò’’ç6÷'B‚†Â"’Óâ°¢6öç7BòÒG—VöbææöFRæ÷&FW"ÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR†ææöFRæ÷&FW"’òææöFRæ÷&FW"¢çVÖ&W"äÔ…õ4dUô”åDTtU#°¢6öç7B&òÒG—Vöb"ææöFRæ÷&FW"ÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR†"ææöFRæ÷&FW"’ò"ææöFRæ÷&FW"¢çVÖ&W"äÔ…õ4dUô”åDTtU#°¢–b†òÓÒ&ò’&WGW&âòÒ&ó°¢&WGW&âæ–æFW‚Ò"æ–æFWƒ°¢Ò’æÖ‚†VçG'’’ÓâVçG'’ææöFR“°§Ð¦gVæ7F–öâÆ–÷WDF6†&ö&B†–çWBÂv&æ–æw2’°¢f"ö#°¢6öç7BæöFTvÒf–æ—FU6—¦R‚…ö"Ò–çWBç76–ær’ÓÒçVÆÂòfö–B¢ö"ææöFRÂDTdTÅEôäôDUôt“°¢6öç7B6öÇVÖç2ÒÖF‚æÖ‚ƒÂÖF‚æfÆö÷"†f–æ—FU6—¦R†–çWBæ6öÇVÖç2ÂDTdTÅEô4ôÅTÔå2’’“°¢6öç7B6VVâÒò¢õõU$Uõò¢òæWr6WB‚“°¢6öç7BVæ—VTæöFW2ÒµÓ°¢f÷"†6öç7BæöFRöb–çWBææöFW2’°¢–b‡6VVâæ†2†æöFRæ–B’’6öçF–çVS°¢6VVâæFB†æöFRæ–B“°¢Væ—VTæöFW2çW6‚†æöFR“°¢Ð¢6öç7B6öçG&öÇ2Ò6÷'D'”÷&FW"‡Væ—VTæöFW2æf–ÇFW"‚†â’Óââæ¶–æBÓÓÒ&6öçG&öÂ"’“°¢6öç7B&W7BÒ6÷'D'”÷&FW"‡Væ—VTæöFW2æf–ÇFW"‚†â’Óââæ¶–æBÓÒ&6öçG&öÂ"’“°¢6öç7B6öÇVÖåv–GF‡4öbÒ†Æ—7B’Óâ°¢6öç7Bv–GF‡2ÒæWr'&’†6öÇVÖç2’æf–ÆÂƒ“°¢Æ—7Bæf÷$V6‚‚†æöFRÂ–æFW‚’Óâ°¢6öç7B6öÂÒ–æFW‚R6öÇVÖç3°¢6öç7Bv–GF‚ÒæöFU6—¦R†æöFR’çv–GFƒ°¢–b‡v–GF‚âv–GF‡5¶6öÅÒ’v–GF‡5¶6öÅÒÒv–GFƒ°¢Ò“°¢&WGW&âv–GF‡3°¢Ó°¢6öç7B6öÇVÖå‡4öbÒ‡v–GF‡2’Óâ°¢6öç7B‡2ÒµÓ°¢ÆWB7W'6÷"Ò°¢f÷"†ÆWB2Ò²2Â6öÇVÖç3²2²²’°¢‡2çW6‚†7W'6÷"“°¢7W'6÷"³Òv–GF‡5¶5Ò²æöFTv°¢Ð¢&WGW&â‡3°¢Ó°¢6öç7B6öçG&öÄ6öÅ‡2Ò6öÇVÖå‡4öb†6öÇVÖåv–GF‡4öb†6öçG&öÇ2’“°¢6öç7B&W7D6öÅ‡2Ò6öÇVÖå‡4öb†6öÇVÖåv–GF‡4öb‡&W7B’“°¢6öç7B&÷t†V–v‡G4öbÒ†Æ—7B’Óâ°¢6öç7B&÷w2ÒÖF‚æ6V–Â†Æ—7BæÆVæwF‚ò6öÇVÖç2“°¢6öç7B†V–v‡G2ÒæWr'&’‡&÷w2’æf–ÆÂƒ“°¢Æ—7Bæf÷$V6‚‚†æöFRÂ–æFW‚’Óâ°¢6öç7B&÷rÒÖF‚æfÆö÷"†–æFW‚ò6öÇVÖç2“°¢6öç7B†V–v‡BÒæöFU6—¦R†æöFR’æ†V–v‡C°¢–b††V–v‡Bâ†V–v‡G5·&÷uÒ’†V–v‡G5·&÷uÒÒ†V–v‡C°¢Ò“°¢&WGW&â†V–v‡G3°¢Ó°¢6öç7B6öçG&öÅ&÷t†V–v‡G2Ò&÷t†V–v‡G4öb†6öçG&öÇ2“°¢6öç7B&W7E&÷t†V–v‡G2Ò&÷t†V–v‡G4öb‡&W7B“°¢6öç7B&÷u—4öbÒ††V–v‡G2Â7F'E’’Óâ°¢6öç7B—2ÒµÓ°¢ÆWB7W'6÷%’Ò7F'E“°¢f÷"†6öç7B‚öb†V–v‡G2’°¢—2çW6‚†7W'6÷%’“°¢7W'6÷%’³Ò‚²æöFTv°¢Ð¢&WGW&â—3°¢Ó°¢ÆWB6öçG&öÇ4&÷GFöÒÒ°¢–b†6öçG&öÅ&÷t†V–v‡G2æÆVæwF‚â’°¢6öçG&öÇ4&÷GFöÒÒ6öçG&öÅ&÷t†V–v‡G2ç&VGV6R‚‡7VÒÂ‚’Óâ7VÒ²‚Â’²æöFTv¢†6öçG&öÅ&÷t†V–v‡G2æÆVæwF‚Ò“°¢Ð¢6öç7B6öçG&öÅ&÷u—2Ò&÷u—4öb†6öçG&öÅ&÷t†V–v‡G2Â“°¢6öç7B&W7E7F'E’Ò6öçG&öÇ2æÆVæwF‚âò6öçG&öÇ4&÷GFöÒ²D4„$ô$Eô$Äô4µôt¢°¢6öç7B&W7E&÷u—2Ò&÷u—4öb‡&W7E&÷t†V–v‡G2Â&W7E7F'E’“°¢6öç7B÷WDæöFW2Ò·Ó°¢6öç7BÆ6RÒ†Æ—7BÂ&÷u—2Â6öÅ‡2’Óâ°¢Æ—7Bæf÷$V6‚‚†æöFRÂ–æFW‚’Óâ°¢6öç7B6öÂÒ–æFW‚R6öÇVÖç3°¢6öç7B&÷rÒÖF‚æfÆö÷"†–æFW‚ò6öÇVÖç2“°¢6öç7B6—¦RÒæöFU6—¦R†æöFR“°¢ÆWB‚Ò6öÅ‡5¶6öÅÓ°¢ÆWB’Ò&÷u—5·&÷uÒóò°¢–b†—4Æö6¶VDæöFR†æöFR’bbæöFRç÷6—F–öâ’°¢‚ÒæöFRç÷6—F–öâçƒ°¢’ÒæöFRç÷6—F–öâç“°¢Ð¢÷WDæöFW5¶æöFRæ–EÒÒ²‚Â’Âv–GFƒ¢6—¦Rçv–GF‚Â†V–v‡C¢6—¦Ræ†V–v‡BÓ°¢Ò“°¢Ó°¢Æ6R†6öçG&öÇ2Â6öçG&öÅ&÷u—2Â6öçG&öÄ6öÅ‡2“°¢Æ6R‡&W7BÂ&W7E&÷u—2Â&W7D6öÅ‡2“°¢v&æ–æw2çW6‚‚ââæÆö6¶VD÷fW&Æv&æ–æw2‡Væ—VTæöFW2Â÷WDæöFW2’“°¢&WGW&â²æöFW3¢÷WDæöFW2Âw&÷W3¢·ÒÂF—&V7F–öã¢–çWBæF—&V7F–öâÂv&æ–æw2Ó°§Ð¦7–æ2gVæ7F–öâÆ–÷WEv—F„VÆ²†–çWBÂv&æ–æw2’°¢f"ö"Âö#"Âö2ÂöBÂöS°¢6öç7BæöFTvÒf–æ—FU6—¦R‚…ö"Ò–çWBç76–ær’ÓÒçVÆÂòfö–B¢ö"ææöFRÂDTdTÅEôäôDUôt“°¢6öç7Bw&÷WvÒf–æ—FU6—¦R‚…ö#"Ò–çWBç76–ær’ÓÒçVÆÂòfö–B¢ö#"æw&÷WÂDTdTÅEôu$õUôt“°¢6öç7BÆ–W$vÒf–æ—FU6—¦R‚…ö2Ò–çWBç76–ær’ÓÒçVÆÂòfö–B¢ö2æÆ–W"ÂDTdTÅEôÄ”U%ôt“°¢6öç7BDw&÷WÒf–æ—FU6—¦R‚…öBÒ–çWBçFF–ær’ÓÒçVÆÂòfö–B¢öBæw&÷WÂDTdTÅEôu$õUõDD”är“°¢6öç7BEF—FÆRÒf–æ—FU6—¦R‚…öRÒ–çWBçFF–ær’ÓÒçVÆÂòfö–B¢öRçF—FÆRÂDTdTÅEõD•DÄUõDD”är“°¢6öç7BæöFTÖÒò¢õõU$Uõò¢òæWrÖ‚“°¢6öç7BVæ—VTæöFW2ÒµÓ°¢f÷"†6öç7BæöFRöb–çWBææöFW2’°¢–b†æöFTÖæ†2†æöFRæ–B’’6öçF–çVS°¢æöFTÖç6WB†æöFRæ–BÂæöFR“°¢Væ—VTæöFW2çW6‚†æöFR“°¢Ð¢6öç7Bw&÷WÖÒò¢õõU$Uõò¢òæWrÖ‚“°¢6öç7BVæ—VTw&÷W2ÒµÓ°¢f÷"†6öç7Bw&÷Wöb–çWBæw&÷W2’°¢–b†w&÷WÖæ†2†w&÷Wæ–B’’6öçF–çVS°¢w&÷WÖç6WB†w&÷Wæ–BÂw&÷W“°¢Væ—VTw&÷W2çW6‚†w&÷W“°¢Ð¢6öç7Bw&÷W&VçBÒò¢õõU$Uõò¢òæWrÖ‚“°¢6öç7Bv÷VÆD7–6ÆRÒ†v–BÂ&VçD–B’Óâ°¢f"ö3°¢ÆWB7W'&VçC"Ò&VçD–C°¢6öç7B6VVâÒò¢õõU$Uõò¢òæWr6WB‚“°¢v†–ÆR†7W'&VçC"’°¢–b†7W'&VçC"ÓÓÒv–BÇÂ6VVâæ†2†7W'&VçC"’’&WGW&âG'VS°¢6VVâæFB†7W'&VçC"“°¢7W'&VçC"Ò‚…ö2Òw&÷WÖævWB†7W'&VçC"’’ÓÒçVÆÂòfö–B¢ö2ç&VçB’óòçVÆÃ°¢Ð¢&WGW&âfÇ6S°¢Ó°¢f÷"†6öç7Bw&÷WöbVæ—VTw&÷W2’°¢–b†w&÷Wç&VçBbbw&÷WÖæ†2†w&÷Wç&VçB’bbw&÷Wç&VçBÓÒw&÷Wæ–Bbbv÷VÆD7–6ÆR†w&÷Wæ–BÂw&÷Wç&VçB’’°¢w&÷W&VçBç6WB†w&÷Wæ–BÂw&÷Wç&VçB“°¢ÒVÇ6R°¢w&÷W&VçBç6WB†w&÷Wæ–BÂçVÆÂ“°¢Ð¢Ð¢6öç7BæöFTw&÷WÒò¢õõU$Uõò¢òæWrÖ‚“°¢6öç7BVæw&÷WVDæöFW2ÒµÓ°¢6öç7BF—&V7DæöFW4'”w&÷WÒò¢õõU$Uõò¢òæWrÖ‚“°¢f÷"†6öç7BæöFRöbVæ—VTæöFW2’°¢ÆWBv–C°¢–b†æöFRæw&÷WÓÒfö–B’°¢–b†w&÷WÖæ†2†æöFRæw&÷W’’°¢v–BÒæöFRæw&÷W°¢ÒVÇ6R°¢v&æ–æw2çW6‚‡°¢6öFS¢%Tä´äõtåôu$õU"À¢6WfW&—G“¢'v&æ–ær"À¢Fƒ¢öæöFW2òG¶æöFRæ–GÖÀ¢ÖW76vS¢æöFR"G¶æöFRæ–GÒ"&VfW&Væ6W2Væ¶æ÷vâw&÷W"G¶æöFRæw&÷WÒ#²G&VF–ær—B2Væw&÷WVBæ ¢Ò“°¢Ð¢Ð¢æöFTw&÷Wç6WB†æöFRæ–BÂv–B“°¢–b†v–B’°¢6öç7BÆ—7BÒF—&V7DæöFW4'”w&÷WævWB†v–B“°¢–b†Æ—7B’Æ—7BçW6‚†æöFR“°¢VÇ6RF—&V7DæöFW4'”w&÷Wç6WB†v–BÂ¶æöFUÒ“°¢ÒVÇ6R°¢Væw&÷WVDæöFW2çW6‚†æöFR“°¢Ð¢Ð¢6öç7B6†–ÆDw&÷W4'•&VçBÒò¢õõU$Uõò¢òæWrÖ‚“°¢6öç7B&ö÷Dw&÷W2ÒµÓ°¢f÷"†6öç7Bw&÷WöbVæ—VTw&÷W2’°¢6öç7B&VçBÒw&÷W&VçBævWB†w&÷Wæ–B’óòçVÆÃ°¢–b‡&VçB’°¢6öç7BÆ—7BÒ6†–ÆDw&÷W4'•&VçBævWB‡&VçB“°¢–b†Æ—7B’Æ—7BçW6‚†w&÷Wæ–B“°¢VÇ6R6†–ÆDw&÷W4'•&VçBç6WB‡&VçBÂ¶w&÷Wæ–EÒ“°¢ÒVÇ6R°¢&ö÷Dw&÷W2çW6‚†w&÷Wæ–B“°¢Ð¢Ð¢6öç7B†4FW66VæFçDÖVÖòÒò¢õõU$Uõò¢òæWrÖ‚“°¢6öç7Bw&÷W†4FW66VæFçBÒ†v–B’Óâ°¢f"ö3°¢–b††4FW66VæFçDÖVÖòæ†2†v–B’’&WGW&â†4FW66VæFçDÖVÖòævWB†v–B“°¢†4FW66VæFçDÖVÖòç6WB†v–BÂfÇ6R“°¢6öç7BF—&V7BÒ‚‚…ö2ÒF—&V7DæöFW4'”w&÷WævWB†v–B’’ÓÒçVÆÂòfö–B¢ö2æÆVæwF‚’óò’â°¢6öç7B¶–G2Ò6†–ÆDw&÷W4'•&VçBævWB†v–B’óòµÓ°¢6öç7B&W7VÇBÒF—&V7BÇÂ¶–G2ç6öÖR‚†6†–ÆB’Óâw&÷W†4FW66VæFçB†6†–ÆB’“°¢†4FW66VæFçDÖVÖòç6WB†v–BÂ&W7VÇB“°¢&WGW&â&W7VÇC°¢Ó°¢f÷"†6öç7Bw&÷WöbVæ—VTw&÷W2’°¢–b‚w&÷W†4FW66VæFçB†w&÷Wæ–B’’°¢v&æ–æw2çW6‚‡°¢6öFS¢$TÕE•ôu$õU"À¢6WfW&—G“¢'v&æ–ær"À¢Fƒ¢öw&÷W2òG¶w&÷Wæ–GÖÀ¢ÖW76vS¢w&÷W"G¶w&÷Wæ–GÒ"†2æòFW66VæFçBæöFW2æBv2æ÷BÆ–B÷WBæ ¢Ò“°¢Ð¢Ð¢6öç7BÖ¶TæöFTVÆ²Ò†æöFR’Óâ°¢6öç7B6—¦RÒæöFU6—¦R†æöFR“°¢6öç7BVÆ´æöFRÒ²–C¢æöFRæ–BÂv–GFƒ¢6—¦Rçv–GF‚Â†V–v‡C¢6—¦Ræ†V–v‡BÓ°¢–b†—4Æö6¶VDæöFR†æöFR’bbæöFRç÷6—F–öâ’°¢VÆ´æöFRæÆ–÷WD÷F–öç2Ò²&VÆ²ç÷6—F–öâ#¢‚G¶æöFRç÷6—F–öâç‡ÒÂG¶æöFRç÷6—F–öâç—Ò–Ó°¢Ð¢&WGW&âVÆ´æöFS°¢Ó°¢6öç7BÖ¶Tw&÷WVÆ²Ò†v–B’Óâ°¢6öç7B6†–ÆG&VâÒµÓ°¢f÷"†6öç7B6†–ÆDv–Böb6†–ÆDw&÷W4'•&VçBævWB†v–B’óòµÒ’°¢–b†w&÷W†4FW66VæFçB†6†–ÆDv–B’’6†–ÆG&VâçW6‚†Ö¶Tw&÷WVÆ²†6†–ÆDv–B’“°¢Ð¢f÷"†6öç7BæöFRöbF—&V7DæöFW4'”w&÷WævWB†v–B’óòµÒ’°¢6†–ÆG&VâçW6‚†Ö¶TæöFTVÆ²†æöFR’“°¢Ð¢&WGW&â°¢–C¢v–BÀ¢Æ–÷WD÷F–öç3¢°¢&VÆ²çFF–ær#¢·F÷ÒG·EF—FÆWÒÆÆVgCÒG·Dw&÷WÒÆ&÷GFöÓÒG·Dw&÷WÒÇ&–v‡CÒG·Dw&÷WÕÖ ¢ÒÀ¢6†–ÆG&Và¢Ó°¢Ó°¢6öç7B&ö÷D6†–ÆG&VâÒµÓ°¢f÷"†6öç7Bv–Böb&ö÷Dw&÷W2’°¢–b†w&÷W†4FW66VæFçB†v–B’’&ö÷D6†–ÆG&VâçW6‚†Ö¶Tw&÷WVÆ²†v–B’“°¢Ð¢f÷"†6öç7BæöFRöbVæw&÷WVDæöFW2’&ö÷D6†–ÆG&VâçW6‚†Ö¶TæöFTVÆ²†æöFR’“°¢6öç7BW6VDVFvT–G2Òò¢õõU$Uõò¢òæWr6WB‚“°¢6öç7BVÆ´VFvW2ÒµÓ°¢6öç7BFDVFvRÒ†VFvR’Óâ°¢–b‚æöFTÖæ†2†VFvRæg&öÒ’ÇÂæöFTÖæ†2†VFvRçFò’’&WGW&ã°¢ÆWB–C"ÒVFvRæ–C°¢ÆWB7Vff—‚Ò°¢v†–ÆR‡W6VDVFvT–G2æ†2†–C"’’°¢–C"ÒG¶VFvRæ–GÒ2G·7Vff—‚²·Ö°¢Ð¢W6VDVFvT–G2æFB†–C"“°¢VÆ´VFvW2çW6‚‡²–C¢–C"Â6÷W&6W3¢¶VFvRæg&öÕÒÂF&vWG3¢¶VFvRçFõÒÒ“°¢Ó°¢6öç7Bf÷'v&DVFvW2ÒµÓ°¢6öç7B&6´VFvW2Òò¢õõU$Uõò¢òæWr6WB‚“°¢°¢6öç7BF¦6Væ7’Òò¢õõU$Uõò¢òæWrÖ‚“°¢f÷"†6öç7B¶–æFW‚ÂVFvUÒöb–çWBæVFvW2æVçG&–W2‚’’°¢–b‚æöFTÖæ†2†VFvRæg&öÒ’ÇÂæöFTÖæ†2†VFvRçFò’ÇÂVFvRæg&öÒÓÓÒVFvRçFò’6öçF–çVS°¢6öç7BÆ—7BÒF¦6Væ7’ævWB†VFvRæg&öÒ’óòµÓ°¢Æ—7BçW6‚‡²Fó¢VFvRçFòÂ–æFW‚Ò“°¢F¦6Væ7’ç6WB†VFvRæg&öÒÂÆ—7B“°¢Ð¢6öç7B7FFRÒò¢õõU$Uõò¢òæWrÖ‚“°¢6öç7Bf—6—C"Ò†–C"’Óâ°¢7FFRç6WB†–C"Â“°¢f÷"†6öç7BæW‡C"öbF¦6Væ7’ævWB†–C"’óòµÒ’°¢6öç7B7BÒ7FFRævWB†æW‡C"çFò’óò°¢–b‡7BÓÓÒ’&6´VFvW2æFB†æW‡C"æ–æFW‚“°¢VÇ6R–b‡7BÓÓÒ’f—6—C"†æW‡C"çFò“°¢Ð¢7FFRç6WB†–C"Â"“°¢Ó°¢f÷"†6öç7BæöFRöb–çWBææöFW2’–b‚‡7FFRævWB†æöFRæ–B’óò’ÓÓÒ’f—6—C"†æöFRæ–B“°¢Ð¢f÷"†6öç7B¶–æFW‚ÂVFvUÒöb–çWBæVFvW2æVçG&–W2‚’’°¢–b†&6´VFvW2æ†2†–æFW‚’’6öçF–çVS°¢f÷'v&DVFvW2çW6‚†VFvR“°¢FDVFvR†VFvR“°¢Ð¢6öç7BF÷Væ—BÒ†æöFT–B’Óâ°¢f"ö2Âö#3°¢ÆWB7W"Ò…ö2ÒæöFTÖævWB†æöFT–B’’ÓÒçVÆÂòfö–B¢ö2æw&÷W°¢–b‚7W"’&WGW&âæöFTÖæ†2†æöFT–B’òæöFT–B¢fö–B°¢6öç7B6VVâÒò¢õõU$Uõò¢òæWr6WB‚“°¢v†–ÆR†7W"bb‚…ö#2Òw&÷WÖævWB†7W"’’ÓÒçVÆÂòfö–B¢ö#2ç&VçB’bb6VVâæ†2†7W"’’°¢6VVâæFB†7W"“°¢7W"Òw&÷WÖævWB†7W"’ç&VçC°¢Ð¢&WGW&â7W#°¢Ó°¢6öç7B&÷‡•6VVâÒò¢õõU$Uõò¢òæWr6WB‚“°¢f÷"†6öç7BVFvRöbf÷'v&DVFvW2’°¢6öç7Bg&öÕVæ—BÒF÷Væ—B†VFvRæg&öÒ“°¢6öç7BFõVæ—BÒF÷Væ—B†VFvRçFò“°¢–b‚g&öÕVæ—BÇÂFõVæ—BÇÂg&öÕVæ—BÓÓÒFõVæ—B’6öçF–çVS°¢6öç7B¶W’ÒG¶g&öÕVæ—GÒÓâG·FõVæ—GÖ°¢–b‡&÷‡•6VVâæ†2†¶W’’’6öçF–çVS°¢&÷‡•6VVâæFB†¶W’“°¢6öç7B–C"Òõöw&÷WõòG¶g&öÕVæ—GÕõòG·FõVæ—GÖ°¢–b‡W6VDVFvT–G2æ†2†–C"’’6öçF–çVS°¢W6VDVFvT–G2æFB†–C"“°¢VÆ´VFvW2çW6‚‡²–C¢–C"Â6÷W&6W3¢¶g&öÕVæ—EÒÂF&vWG3¢·FõVæ—EÒÒ“°¢Ð¢6öç7Bw&‚Ò°¢–C¢'&ö÷B"À¢Æ–÷WD÷F–öç3¢°¢&VÆ²æÆv÷&—F†Ò#¢&Æ–W&VB"À¢&VÆ²æF—&V7F–öâ#¢–çWBæF—&V7F–öâÓÓÒ$Å""ò%$”t…B"¢$Dõtâ"À¢&VÆ²ç76–ærææöFTæöFR#¢7G&–ær†æöFTv’À¢&VÆ²æÆ–W&VBç76–ærææöFTæöFT&WGvVVäÆ–W'2#¢7G&–ær†Æ–W$v’À¢&VÆ²ç76–æræ6ö×öæVçD6ö×öæVçB#¢7G&–ær†w&÷Wv’À¢&VÆ²æ†–W&&6‡”†æFÆ–ær#¢$”ä4ÅTDUô4„”ÄE$Tâ"À¢&VÆ²æÆ–W&VBæ6öç6–FW$ÖöFVÄ÷&FW"ç7G&FVw’#¢$äôDU5ôäEôTDtU2"À¢&VÆ²æÆ–W&VBæ7–6ÆT'&V¶–ærç7G&FVw’#¢$u$TTE•ôÔôDTÅôõ$DU""À¢&VÆ²çFF–ær#¢%·F÷ÓÆÆVgCÓÆ&÷GFöÓÓÇ&–v‡CÓÒ ¢ÒÀ¢6†–ÆG&Vã¢&ö÷D6†–ÆG&VâÀ¢VFvW3¢VÆ´VFvW0¢Ó°¢6öç7B²FVfVÇC¢TÄ²ÒÒv—B–×÷'B‚"âöVÆ²æ'VæFÆVBÔE7†vÅ„‚æ§2"’çF†Vâ‚†â’ÓââæR“°¢6öç7BVÆ²ÒæWrTÄ²‚“°¢6öç7BÆ–D÷WBÒv—BVÆ²æÆ–÷WB†w&‚“°¢6öç7B÷6—F–öç2Òò¢õõU$Uõò¢òæWrÖ‚“°¢6öç7BvÆ²Ò†6†–ÆG&VâÂ&VçE‚Â&VçE’’Óâ°¢f÷"†6öç7B6†–ÆBöb6†–ÆG&VâóòµÒ’°¢6öç7B'5‚Ò&VçE‚²f–æ—FTçVÖ&W"†6†–ÆBç‚Â“°¢6öç7B'5’Ò&VçE’²f–æ—FTçVÖ&W"†6†–ÆBç’Â“°¢–b†æöFTÖæ†2†6†–ÆBæ–B’’°¢÷6—F–öç2ç6WB†6†–ÆBæ–BÂ²ƒ¢'5‚Â“¢'5’Ò“°¢ÒVÇ6R–b†w&÷WÖæ†2†6†–ÆBæ–B’’°¢vÆ²†6†–ÆBæ6†–ÆG&VâÂ'5‚Â'5’“°¢Ð¢Ð¢Ó°¢vÆ²†Æ–D÷WBæ6†–ÆG&VâÂÂ“°¢f÷"†6öç7BæöFRöbVæ—VTæöFW2’°¢–b‚÷6—F–öç2æ†2†æöFRæ–B’’÷6—F–öç2ç6WB†æöFRæ–BÂ²ƒ¢Â“¢Ò“°¢Ð¢f÷"†6öç7BæöFRöbVæ—VTæöFW2’°¢–b†—4Æö6¶VDæöFR†æöFR’bbæöFRç÷6—F–öâ’°¢÷6—F–öç2ç6WB†æöFRæ–BÂ²ƒ¢æöFRç÷6—F–öâç‚Â“¢æöFRç÷6—F–öâç’Ò“°¢Ð¢Ð¢6öç7B6ö×WFTw&÷W&V7G2Ò‚’Óâ°¢6öç7B&V7G2Ò·Ó°¢6öç7B6ö×WF–ærÒò¢õõU$Uõò¢òæWr6WB‚“°¢6öç7B6ö×WFRÒ†v–B’Óâ°¢f"ö3°¢6öç7B66†VBÒ&V7G5¶v–EÓ°¢–b†66†VB’&WGW&â66†VC°¢–b†6ö×WF–æræ†2†v–B’’&WGW&âfö–B°¢6ö×WF–æræFB†v–B“°¢ÆWBÖ–åƒ"Ò–æf–æ—G“°¢ÆWBÖ–å“"Ò–æf–æ—G“°¢ÆWBÖ…‚ÒÔ–æf–æ—G“°¢ÆWBÖ…’ÒÔ–æf–æ—G“°¢ÆWB†46†–ÆBÒfÇ6S°¢6öç7B–æ6ÇVFRÒ‡"’Óâ°¢†46†–ÆBÒG'VS°¢–b‡"ç‚ÂÖ–åƒ"’Ö–åƒ"Ò"çƒ°¢–b‡"ç’ÂÖ–å“"’Ö–å“"Ò"ç“°¢–b‡"ç‚²"çv–GF‚âÖ…‚’Ö…‚Ò"ç‚²"çv–GFƒ°¢–b‡"ç’²"æ†V–v‡BâÖ…’’Ö…’Ò"ç’²"æ†V–v‡C°¢Ó°¢f÷"†6öç7BæöFRöbF—&V7DæöFW4'”w&÷WævWB†v–B’óòµÒ’°¢6öç7BÒ÷6—F–öç2ævWB†æöFRæ–B“°¢–b‚’6öçF–çVS°¢6öç7B6—¦RÒæöFU6—¦R†æöFR“°¢–æ6ÇVFR‡²ƒ¢ç‚Â“¢ç’Âv–GFƒ¢6—¦Rçv–GF‚Â†V–v‡C¢6—¦Ræ†V–v‡BÒ“°¢Ð¢f÷"†6öç7B6†–ÆDv–Böb6†–ÆDw&÷W4'•&VçBævWB†v–B’óòµÒ’°¢–b‚w&÷W†4FW66VæFçB†6†–ÆDv–B’’6öçF–çVS°¢6öç7B6†–ÆE&V7BÒ6ö×WFR†6†–ÆDv–B“°¢–b†6†–ÆE&V7B’–æ6ÇVFR†6†–ÆE&V7B“°¢Ð¢6ö×WF–æræFVÆWFR†v–B“°¢–b‚†46†–ÆB’&WGW&âfö–B°¢6öç7B‚ÒÖ–åƒ"ÒDw&÷W°¢6öç7B’ÒÖ–å“"ÒEF—FÆS°¢ÆWBv–GF‚ÒÖ…‚ÒÖ–åƒ"²"¢Dw&÷W°¢ÆWB†V–v‡BÒÖ…’ÒÖ–å“"²EF—FÆR²Dw&÷W°¢6öç7BÆ&VÂÒ‚…ö2Òw&÷WÖævWB†v–B’’ÓÒçVÆÂòfö–B¢ö2æÆ&VÂ’óò"#°¢6öç7BÖ–åv–GF‚ÒW7F–ÖFUFW‡B†Æ&VÂÂu$õUôÄ$TÅôdôåB’²u$õUôÔ”åõt”ED…ôU…E$°¢6öç7BÖ–ä†V–v‡BÒEF—FÆR²u$õUôÔ”åô„T”t…EôU…E$°¢–b‡v–GF‚ÂÖ–åv–GF‚’v–GF‚ÒÖ–åv–GFƒ°¢–b††V–v‡BÂÖ–ä†V–v‡B’†V–v‡BÒÖ–ä†V–v‡C°¢6öç7B&V7BÒ²‚Â’Âv–GF‚Â†V–v‡BÓ°¢&V7G5¶v–EÒÒ&V7C°¢&WGW&â&V7C°¢Ó°¢f÷"†6öç7Bw&÷WöbVæ—VTw&÷W2’°¢–b†w&÷W†4FW66VæFçB†w&÷Wæ–B’’6ö×WFR†w&÷Wæ–B“°¢Ð¢&WGW&â&V7G3°¢Ó°¢6öç7B&VÆ–Ö–æ'”w&÷W2Ò6ö×WFTw&÷W&V7G2‚“°¢ÆWBÖ–å‚Ò–æf–æ—G“°¢ÆWBÖ–å’Ò–æf–æ—G“°¢f÷"†6öç7BæöFRöbVæ—VTæöFW2’°¢–b†—4Æö6¶VDæöFR†æöFR’’6öçF–çVS°¢6öç7BÒ÷6—F–öç2ævWB†æöFRæ–B“°¢–b‚’6öçF–çVS°¢–b‡ç‚ÂÖ–å‚’Ö–å‚Òçƒ°¢–b‡ç’ÂÖ–å’’Ö–å’Òç“°¢Ð¢f÷"†6öç7B&V7Böbö&¦V7BçfÇVW2‡&VÆ–Ö–æ'”w&÷W2’’°¢–b‡&V7Bç‚ÂÖ–å‚’Ö–å‚Ò&V7Bçƒ°¢–b‡&V7Bç’ÂÖ–å’’Ö–å’Ò&V7Bç“°¢Ð¢–b„çVÖ&W"æ—4f–æ—FR†Ö–å‚’bbçVÖ&W"æ—4f–æ—FR†Ö–å’’’°¢6öç7BG‚ÒÖÖ–åƒ°¢6öç7BG’ÒÖÖ–å“°¢–b†G‚ÓÒÇÂG’ÓÒ’°¢f÷"†6öç7BæöFRöbVæ—VTæöFW2’°¢–b†—4Æö6¶VDæöFR†æöFR’’6öçF–çVS°¢6öç7BÒ÷6—F–öç2ævWB†æöFRæ–B“°¢–b‚’6öçF–çVS°¢ç‚³ÒGƒ°¢ç’³ÒG“°¢Ð¢Ð¢Ð¢6öç7Bw&÷W&V7G2Ò6ö×WFTw&÷W&V7G2‚“°¢f÷"†6öç7B&V7Böbö&¦V7BçfÇVW2†w&÷W&V7G2’’°¢–b‡&V7Bç‚Â’°¢&V7Bçv–GF‚³Ò×&V7Bçƒ°¢&V7Bç‚Ò°¢Ð¢–b‡&V7Bç’Â’°¢&V7Bæ†V–v‡B³Ò×&V7Bç“°¢&V7Bç’Ò°¢Ð¢Ð¢6öç7B÷WDæöFW2Ò·Ó°¢f÷"†6öç7BæöFRöbVæ—VTæöFW2’°¢6öç7BÒ÷6—F–öç2ævWB†æöFRæ–B’óò²ƒ¢Â“¢Ó°¢6öç7B6—¦RÒæöFU6—¦R†æöFR“°¢6öç7B&V7BÒ°¢ƒ¢f–æ—FTçVÖ&W"‡ç‚Â’À¢“¢f–æ—FTçVÖ&W"‡ç’Â’À¢v–GFƒ¢6—¦Rçv–GF‚À¢†V–v‡C¢6—¦Ræ†V–v‡@¢Ó°¢6öç7Bv–BÒæöFTw&÷WævWB†æöFRæ–B“°¢–b†v–B’&V7Bæw&÷WÒv–C°¢÷WDæöFW5¶æöFRæ–EÒÒ&V7C°¢Ð¢v&æ–æw2çW6‚‚ââæÆö6¶VD÷fW&Æv&æ–æw2‡Væ—VTæöFW2Â÷WDæöFW2’“°¢&WGW&â²æöFW3¢÷WDæöFW2Âw&÷W3¢w&÷W&V7G2ÂF—&V7F–öã¢–çWBæF—&V7F–öâÂv&æ–æw2Ó°§Ð¦7–æ2gVæ7F–öâÆ–÷WDw&‚†–çWB’°¢6öç7Bv&æ–æw2ÒµÓ°¢–b†–çWBæF—&V7F–öâÓÓÒ&F6†&ö&B"’°¢&WGW&âÆ–÷WDF6†&ö&B†–çWBÂv&æ–æw2“°¢Ð¢&WGW&âÆ–÷WEv—F„VÆ²†–çWBÂv&æ–æw2“°§Ð¦6öç7BU2ÒRÓc°¦6öç7B$TäEõTäÅE’Ò#C°¦6öç7B5$õ55õTäÅE’ÒC°¦6öç7BDTdTÅEô4ÄT$ä4RÒƒ°¦6öç7BÔ”åõ5ET"Òc°¦6öç7BõUEôD•"Ò²&–v‡C¢ÂÆVgC¢Â&÷GFöÓ¢"ÂF÷¢2Ó°¦6öç7B”åôD•"Ò²&–v‡C¢ÂÆVgC¢Â&÷GFöÓ¢2ÂF÷¢"Ó°¦6öç7B4”DUôõ$DU"Ò²'&–v‡B"Â&&÷GFöÒ"Â&ÆVgB"Â'F÷%Ó°¦6öç7B•%õTäÅE’Ò°¢&–v‡C¢²ÆVgC¢ÂF÷¢CÂ&÷GFöÓ¢CBÂ&–v‡C¢C‚ÒÀ¢&÷GFöÓ¢²F÷¢ÂÆVgC¢CÂ&–v‡C¢CBÂ&÷GFöÓ¢C‚ÒÀ¢ÆVgC¢²&–v‡C¢#ÂF÷¢CÂ&÷GFöÓ¢CBÂÆVgC¢C‚ÒÀ¢F÷¢²&÷GFöÓ¢3ÂÆVgC¢CÂ&–v‡C¢CBÂF÷¢C‚Ð§Ó°¦gVæ7F–öâVæ—VU6÷'FVB‡fÇVW2’°¢&WGW&â'&’æg&öÒ†æWr6WB‡fÇVW2’’ç6÷'B‚†Â"’ÓâÒ"“°§Ð¦gVæ7F–öâæV&W7D–æFW‚†'"ÂfÇVR’°¢ÆWBÆòÒ°¢ÆWB†’Ò'"æÆVæwF‚Ò°¢v†–ÆR†ÆòÂ†’’°¢6öç7BÖ–BÒÆò²†’ãâ°¢–b†'%¶Ö–EÒÂfÇVR’ÆòÒÖ–B²°¢VÇ6R†’ÒÖ–C°¢Ð¢–b†ÆòâbbÖF‚æ'2†'%¶ÆòÒÒÒfÇVR’ÂÖF‚æ'2†'%¶ÆõÒÒfÇVR’’ÆòÒÓ°¢&WGW&âÆó°§Ð¦gVæ7F–öâ&V7Dö'7F6ÆR‡&V7BÂ6ÆV&æ6R’°¢&WGW&â°¢ƒ¢&V7Bç‚Ò6ÆV&æ6RÀ¢“¢&V7Bç’Ò6ÆV&æ6RÀ¢ƒ¢&V7Bç‚²&V7Bçv–GF‚²6ÆV&æ6RÀ¢“¢&V7Bç’²&V7Bæ†V–v‡B²6ÆV&æ6P¢Ó°§Ð¦gVæ7F–öâ&tö'7F6ÆR‡&V7B’°¢&WGW&â²ƒ¢&V7Bç‚Â“¢&V7Bç’Âƒ¢&V7Bç‚²&V7Bçv–GF‚Â“¢&V7Bç’²&V7Bæ†V–v‡BÓ°§Ð¦gVæ7F–öâ6VvÖVçD†—G4ö'7F6ÆR†‚Â’Â'‚Â'’Â"’°¢–b†’ÓÓÒ'’’°¢–b‚†’â"ç“²U2bb’Â"ç“ÒU2’’&WGW&âfÇ6S°¢6öç7BƒÒ‚Â'‚ò‚¢'ƒ°¢6öç7Bƒ"Ò‚Â'‚ò'‚¢ƒ°¢&WGW&âÖF‚æÖ–â‡ƒ"Â"çƒ’ÒÖF‚æÖ‚‡ƒÂ"çƒ’âU3°¢Ð¢–b†‚ÓÓÒ'‚’°¢–b‚†‚â"çƒ²U2bb‚Â"çƒÒU2’’&WGW&âfÇ6S°¢6öç7B“Ò’Â'’ò’¢'“°¢6öç7B“"Ò’Â'’ò'’¢“°¢&WGW&âÖF‚æÖ–â‡“"Â"ç“’ÒÖF‚æÖ‚‡“Â"ç“’âU3°¢Ð¢6öç7BÖ–ç‚ÒÖF‚æÖ–â†‚Â'‚“°¢6öç7BÖ‡‚ÒÖF‚æÖ‚†‚Â'‚“°¢6öç7BÖ–ç’ÒÖF‚æÖ–â†’Â'’“°¢6öç7BÖ‡’ÒÖF‚æÖ‚†’Â'’“°¢&WGW&âÖF‚æÖ–â†Ö‡‚Â"çƒ’ÒÖF‚æÖ‚†Ö–ç‚Â"çƒ’âU2bbÖF‚æÖ–â†Ö‡’Â"ç“’ÒÖF‚æÖ‚†Ö–ç’Â"ç“’âU3°§Ð¦gVæ7F–öâ6VvÖVçD6ÆV"†‚Â’Â'‚Â'’Âö'2’°¢f÷"†ÆWB’Ò²’Âö'2æÆVæwFƒ²’²²’°¢–b‡6VvÖVçD†—G4ö'7F6ÆR†‚Â’Â'‚Â'’Âö'5¶•Ò’’&WGW&âfÇ6S°¢Ð¢&WGW&âG'VS°§Ð¦gVæ7F–öâF„6ÆV"‡ö–çG2Âö'2’°¢–b‡ö–çG2æÆVæwF‚Â"’&WGW&âfÇ6S°¢f÷"†ÆWB’Ò²’²Âö–çG2æÆVæwFƒ²’²²’°¢6öç7BÒö–çG5¶•Ó°¢6öç7B"Òö–çG5¶’²Ó°¢–b†ç‚ÓÒ"ç‚bbç’ÓÒ"ç’’&WGW&âfÇ6S°¢–b‚6VvÖVçD6ÆV"†ç‚Âç’Â"ç‚Â"ç’Âö'2’’&WGW&âfÇ6S°¢Ð¢&WGW&âG'VS°§Ð¦gVæ7F–öâ6–FU÷'Eö–çB‡&V7BÂ6–FRÂg&2’°¢7v—F6‚‡6–FR’°¢66R'&–v‡B# ¢&WGW&â²ƒ¢&V7Bç‚²&V7Bçv–GF‚Â“¢&V7Bç’²&V7Bæ†V–v‡B¢g&2Ó°¢66R&ÆVgB# ¢&WGW&â²ƒ¢&V7Bç‚Â“¢&V7Bç’²&V7Bæ†V–v‡B¢g&2Ó°¢66R'F÷# ¢&WGW&â²ƒ¢&V7Bç‚²&V7Bçv–GF‚¢g&2Â“¢&V7Bç’Ó°¢66R&&÷GFöÒ# ¢&WGW&â²ƒ¢&V7Bç‚²&V7Bçv–GF‚¢g&2Â“¢&V7Bç’²&V7Bæ†V–v‡BÓ°¢Ð§Ð¦gVæ7F–öâ7GV%ö–çB‡÷'BÂ6–FRÂÆVæwF‚’°¢7v—F6‚‡6–FR’°¢66R'&–v‡B# ¢&WGW&â²ƒ¢÷'Bç‚²ÆVæwF‚Â“¢÷'Bç’Ó°¢66R&ÆVgB# ¢&WGW&â²ƒ¢÷'Bç‚ÒÆVæwF‚Â“¢÷'Bç’Ó°¢66R'F÷# ¢&WGW&â²ƒ¢÷'Bç‚Â“¢÷'Bç’ÒÆVæwF‚Ó°¢66R&&÷GFöÒ# ¢&WGW&â²ƒ¢÷'Bç‚Â“¢÷'Bç’²ÆVæwF‚Ó°¢Ð§Ð¦gVæ7F–öâ6–FTg&öÕG&fVÂ†G‚ÂG’ÂfÆÆ&6²’°¢–b†G‚ÓÓÒbbG’ÓÓÒ’&WGW&âfÆÆ&6³°¢–b„ÖF‚æ'2†G‚’ãÒÖF‚æ'2†G’’’&WGW&âG‚âò'&–v‡B"¢&ÆVgB#°¢&WGW&âG’âò&&÷GFöÒ"¢'F÷#°§Ð¦gVæ7F–öâ6–×Æ–g’‡ö–çG2’°¢6öç7BFVGWÒµÓ°¢f÷"†6öç7Böbö–çG2’°¢6öç7BÆ7BÒFVGW¶FVGWæÆVæwF‚ÒÓ°¢–b‚Æ7BÇÂÆ7Bç‚ÓÒç‚ÇÂÆ7Bç’ÓÒç’’FVGWçW6‚‡²ƒ¢ç‚Â“¢ç’Ò“°¢Ð¢–b†FVGWæÆVæwF‚ÃÒ"’&WGW&âFVGW°¢6öç7B÷WBÒ¶FVGW³ÕÓ°¢f÷"†ÆWB’Ò²’ÂFVGWæÆVæwF‚Ò²’²²’°¢6öç7BÒ÷WE¶÷WBæÆVæwF‚ÒÓ°¢6öç7B"ÒFVGW¶•Ó°¢6öç7B2ÒFVGW¶’²Ó°¢6öç7B6ÖU‚Òç‚ÓÓÒ"ç‚bb"ç‚ÓÓÒ2çƒ°¢6öç7B6ÖU’Òç’ÓÓÒ"ç’bb"ç’ÓÓÒ2ç“°¢–b‡6ÖU‚ÇÂ6ÖU’’6öçF–çVS°¢÷WBçW6‚†"“°¢Ð¢÷WBçW6‚†FVGW¶FVGWæÆVæwF‚ÒÒ“°¢&WGW&â÷WC°§Ð¦gVæ7F–öâFE6VvÖVçG2‡ö–çG2ÂF&vWB’°¢f÷"†ÆWB’Ò²’²Âö–çG2æÆVæwFƒ²’²²’°¢6öç7BÒö–çG5¶•Ó°¢6öç7B"Òö–çG5¶’²Ó°¢F&vWBçW6‚‡²ƒ¢ç‚Â“¢ç’Âƒ#¢"ç‚Â“#¢"ç’Ò“°¢Ð§Ð¦gVæ7F–öâ'V–ÆDw&–B†ö'2Âö–çG2’°¢6öç7B…fÇ2ÒµÓ°¢6öç7B•fÇ2ÒµÓ°¢f÷"†6öç7B"öbö'2’°¢…fÇ2çW6‚‡"çƒÂ"çƒ“°¢•fÇ2çW6‚‡"ç“Â"ç““°¢Ð¢f÷"†6öç7Böbö–çG2’°¢…fÇ2çW6‚‡ç‚“°¢•fÇ2çW6‚‡ç’“°¢Ð¢6öç7Bö'5‡2ÒVæ—VU6÷'FVB†ö'2æfÆDÖ‚‡"’Óâ·"çƒÂ"çƒÒ’“°¢6öç7Bö'5—2ÒVæ—VU6÷'FVB†ö'2æfÆDÖ‚‡"’Óâ·"ç“Â"ç“Ò’“°¢f÷"†ÆWB’Ò²’²Âö'5‡2æÆVæwFƒ²’²²’°¢6öç7BÒö'5‡5¶•Ó°¢6öç7B"Òö'5‡5¶’²Ó°¢–b†"ÒâU2’…fÇ2çW6‚‚†²"’ò"“°¢Ð¢f÷"†ÆWB’Ò²’²Âö'5—2æÆVæwFƒ²’²²’°¢6öç7BÒö'5—5¶•Ó°¢6öç7B"Òö'5—5¶’²Ó°¢–b†"ÒâU2’•fÇ2çW6‚‚†²"’ò"“°¢Ð¢&WGW&â²‡3¢Væ—VU6÷'FVB‡…fÇ2’Â—3¢Væ—VU6÷'FVB‡•fÇ2’Ó°§Ð¦gVæ7F–öâ'V–ÆD&Æö6¶VB‡‡2Â—2Âö'2’°¢6öç7Bç‚Ò‡2æÆVæwFƒ°¢6öç7Bç’Ò—2æÆVæwFƒ°¢6öç7B„&Æö6¶VBÒæWrV–çC„'&’„ÖF‚æÖ‚ƒÂç‚Ò’¢ç’“°¢6öç7Bd&Æö6¶VBÒæWrV–çC„'&’†ç‚¢ÖF‚æÖ‚ƒÂç’Ò’“°¢f÷"†6öç7B"öbö'2’°¢f÷"†ÆWB—’Ò²—’Âç“²—’²²’°¢6öç7B’Ò—5¶—•Ó°¢–b‚‡’â"ç“²U2bb’Â"ç“ÒU2’’6öçF–çVS°¢f÷"†ÆWB—‚Ò²—‚Âç‚Ò²—‚²²’°¢–b„ÖF‚æÖ–â‡‡5¶—‚²ÒÂ"çƒ’ÒÖF‚æÖ‚‡‡5¶—…ÒÂ"çƒ’âU2’°¢„&Æö6¶VE¶—‚¢ç’²—•ÒÒ°¢Ð¢Ð¢Ð¢f÷"†ÆWB—‚Ò²—‚Âçƒ²—‚²²’°¢6öç7B‚Ò‡5¶—…Ó°¢–b‚‡‚â"çƒ²U2bb‚Â"çƒÒU2’’6öçF–çVS°¢f÷"†ÆWB—’Ò²—’Âç’Ò²—’²²’°¢–b„ÖF‚æÖ–â‡—5¶—’²ÒÂ"ç“’ÒÖF‚æÖ‚‡—5¶—•ÒÂ"ç“’âU2’°¢d&Æö6¶VE¶—‚¢†ç’Ò’²—•ÒÒ°¢Ð¢Ð¢Ð¢Ð¢&WGW&â²„&Æö6¶VBÂd&Æö6¶VBÓ°§Ð¦gVæ7F–öâ'V–ÆD7&÷76–æw2‡‡2Â—2Â6Vw2’°¢6öç7Bç‚Ò‡2æÆVæwFƒ°¢6öç7Bç’Ò—2æÆVæwFƒ°¢6öç7B„7&÷72ÒæWrfÆöCcD'&’„ÖF‚æÖ‚ƒÂç‚Ò’¢ç’“°¢6öç7Bd7&÷72ÒæWrfÆöCcD'&’†ç‚¢ÖF‚æÖ‚ƒÂç’Ò’“°¢f÷"†6öç7B2öb6Vw2’°¢–b‡2çƒÓÓÒ2çƒ"’°¢6öç7B'‚Ò2çƒ°¢6öç7B'“ÒÖF‚æÖ–â‡2ç“Â2ç“"“°¢6öç7B'“ÒÖF‚æÖ‚‡2ç“Â2ç“"“°¢f÷"†ÆWB—‚Ò²—‚Âç‚Ò²—‚²²’°¢–b‚‡‡5¶—…ÒÂ'‚ÒU2bb‡5¶—‚²Òâ'‚²U2’’6öçF–çVS°¢f÷"†ÆWB—’Ò²—’Âç“²—’²²’°¢6öç7B’Ò—5¶—•Ó°¢–b‡’â'“²U2bb’Â'“ÒU2’„7&÷75¶—‚¢ç’²—•Ò³Ò°¢Ð¢Ð¢ÒVÇ6R–b‡2ç“ÓÓÒ2ç“"’°¢6öç7B'’Ò2ç“°¢6öç7B'ƒÒÖF‚æÖ–â‡2çƒÂ2çƒ"“°¢6öç7B'ƒÒÖF‚æÖ‚‡2çƒÂ2çƒ"“°¢f÷"†ÆWB—’Ò²—’Âç’Ò²—’²²’°¢–b‚‡—5¶—•ÒÂ'’ÒU2bb—5¶—’²Òâ'’²U2’’6öçF–çVS°¢f÷"†ÆWB—‚Ò²—‚Âçƒ²—‚²²’°¢6öç7B‚Ò‡5¶—…Ó°¢–b‡‚â'ƒ²U2bb‚Â'ƒÒU2’d7&÷75¶—‚¢†ç’Ò’²—•Ò³Ò°¢Ð¢Ð¢Ð¢Ð¢&WGW&â²„7&÷72Âd7&÷72Ó°§Ð¦gVæ7F–öâ7F"‡‡2Â—2Â„&Æö6¶VBÂd&Æö6¶VBÂ„7&÷72Âd7&÷72Â7F'D—‚Â7F'D—’Â7F'DF—"Â7F'D6÷7BÂvöÇ2Â7GV$ÆVâ’°¢6öç7Bç‚Ò‡2æÆVæwFƒ°¢6öç7Bç’Ò—2æÆVæwFƒ°¢6öç7BF÷FÂÒç‚¢ç’¢C°¢6öç7BF—7C"ÒæWrfÆöCcD'&’‡F÷FÂ“°¢F—7C"æf–ÆÂ„–æf–æ—G’“°¢6öç7B&WbÒæWr–çC3$'&’‡F÷FÂ“°¢&Wbæf–ÆÂ‚Ó“°¢6öç7B6Æ÷6VBÒæWrV–çC„'&’‡F÷FÂ“°¢6öç7B†VbÒµÓ°¢6öç7B†V2ÒµÓ°¢6öç7BW6‚Ò†bÂ2’Óâ°¢ÆWB’Ò†VbæÆVæwFƒ°¢†VbçW6‚†b“°¢†V2çW6‚‡2“°¢v†–ÆR†’â’°¢6öç7BÒ’Òãâ°¢6öç7BbÒ†Ve·Ó°¢6öç7B2Ò†V5·Ó°¢–b‡bÂbÇÂbÓÓÒbbb2ÃÒ2’'&V³°¢†Ve¶•ÒÒc°¢†V5¶•ÒÒ3°¢’Ò°¢Ð¢†Ve¶•ÒÒc°¢†V5¶•ÒÒ3°¢Ó°¢6öç7B÷Ò‚’Óâ°¢6öç7BF÷bÒ†Ve³Ó°¢6öç7BF÷2Ò†V5³Ó°¢6öç7BÆ7DbÒ†Vbç÷‚“°¢6öç7BÆ7E2Ò†V2ç÷‚“°¢6öç7BâÒ†VbæÆVæwFƒ°¢–b†ââ’°¢ÆWB’Ò°¢f÷"ƒ²²’°¢6öç7BÂÒ’¢"²°¢–b†ÂãÒâ’'&V³°¢ÆWB2ÒÃ°¢6öç7B"ÒÂ²°¢–b‡"Ââ’°¢6öç7B&bÒ†Ve·%Ó°¢6öç7BÆbÒ†Ve¶ÅÓ°¢–b‡&bÂÆbÇÂ&bÓÓÒÆbbb†V5·%ÒÂ†V5¶ÅÒ’2Ò#°¢Ð¢6öç7B6bÒ†Ve¶5Ó°¢6öç7B72Ò†V5¶5Ó°¢–b†Æ7DbÂ6bÇÂÆ7DbÓÓÒ6bbbÆ7E2ÃÒ72’'&V³°¢†Ve¶•ÒÒ6c°¢†V5¶•ÒÒ73°¢’Ò3°¢Ð¢†Ve¶•ÒÒÆ7Dc°¢†V5¶•ÒÒÆ7E3°¢Ð¢&WGW&â²c¢F÷bÂ3¢F÷2Ó°¢Ó°¢6öç7B„BÒ‡‚Â’’Óâ°¢ÆWB&W7BÒ–æf–æ—G“°¢f÷"†ÆWBrÒ²rÂvöÇ2æÆVæwFƒ²r²²’°¢6öç7BvÂÒvöÇ5¶uÓ°¢6öç7BBÒÖF‚æ'2‡‚Ò‡5¶vÂæ—…Ò’²ÖF‚æ'2‡’Ò—5¶vÂæ—•Ò’²vÂçVæÇG“°¢–b†BÂ&W7B’&W7BÒC°¢Ð¢&WGW&â&W7B²7GV$ÆVã°¢Ó°¢6öç7B7F'E7FFRÒ‡7F'D—‚¢ç’²7F'D—’’¢B²7F'DF—#°¢F—7C%·7F'E7FFUÒÒ7F'D6÷7C°¢W6‚‡7F'D6÷7B²„B‡‡5·7F'D—…ÒÂ—5·7F'D—•Ò’Â7F'E7FFR“°¢ÆWB&W7D6÷7BÒ–æf–æ—G“°¢ÆWB&W7E7FFRÒÓ°¢ÆWB&W7DvöÂÒÓ°¢v†–ÆR††VbæÆVæwF‚â’°¢6öç7B²bÂ2ÒÒ÷‚“°¢–b†bãÒ&W7D6÷7B’'&V³°¢–b†6Æ÷6VE·5Ò’6öçF–çVS°¢6Æ÷6VE·5ÒÒ°¢6öç7BrÒF—7C%·5Ó°¢6öç7BF—"Ò2b3°¢6öç7BæöFRÒ2ãâ#°¢6öç7B—‚ÒÖF‚æfÆö÷"†æöFRòç’“°¢6öç7B—’ÒæöFRÒ—‚¢ç“°¢f÷"†ÆWBv’Ò²v’ÂvöÇ2æÆVæwFƒ²v’²²’°¢6öç7BvÂÒvöÇ5¶v•Ó°¢–b†vÂæ—‚ÓÓÒ—‚bbvÂæ—’ÓÓÒ—’’°¢6öç7BF÷FÄ6÷7BÒr²7GV$ÆVâ²†F—"ÓÒvÂæ–çv&DF—"ò$TäEõTäÅE’¢’²vÂçVæÇG“°¢–b‡F÷FÄ6÷7BÂ&W7D6÷7B’°¢&W7D6÷7BÒF÷FÄ6÷7C°¢&W7E7FFRÒ3°¢&W7DvöÂÒv“°¢Ð¢Ð¢Ð¢f÷"†ÆWBæBÒ²æBÂC²æB²²’°¢–b†æBÓÓÒ†F—"â’’6öçF–çVS°¢ÆWBæ—‚Ò—ƒ°¢ÆWBæ—’Ò—“°¢ÆWBÆVâÒ°¢ÆWB7&÷72Ò°¢–b†æBÓÓÒ’°¢–b†—‚ãÒç‚Ò’6öçF–çVS°¢6öç7BV’Ò—‚¢ç’²—“°¢–b†„&Æö6¶VE¶V•Ò’6öçF–çVS°¢ÆVâÒ‡5¶—‚²ÒÒ‡5¶—…Ó°¢7&÷72Ò„7&÷75¶V•Ó°¢æ—‚Ò—‚²°¢ÒVÇ6R–b†æBÓÓÒ’°¢–b†—‚ÃÒ’6öçF–çVS°¢6öç7BV’Ò†—‚Ò’¢ç’²—“°¢–b†„&Æö6¶VE¶V•Ò’6öçF–çVS°¢ÆVâÒ‡5¶—…ÒÒ‡5¶—‚ÒÓ°¢7&÷72Ò„7&÷75¶V•Ó°¢æ—‚Ò—‚Ò°¢ÒVÇ6R–b†æBÓÓÒ"’°¢–b†—’ãÒç’Ò’6öçF–çVS°¢6öç7BV’Ò—‚¢†ç’Ò’²—“°¢–b‡d&Æö6¶VE¶V•Ò’6öçF–çVS°¢ÆVâÒ—5¶—’²ÒÒ—5¶—•Ó°¢7&÷72Òd7&÷75¶V•Ó°¢æ—’Ò—’²°¢ÒVÇ6R°¢–b†—’ÃÒ’6öçF–çVS°¢6öç7BV’Ò—‚¢†ç’Ò’²†—’Ò“°¢–b‡d&Æö6¶VE¶V•Ò’6öçF–çVS°¢ÆVâÒ—5¶—•ÒÒ—5¶—’ÒÓ°¢7&÷72Òd7&÷75¶V•Ó°¢æ—’Ò—’Ò°¢Ð¢6öç7BærÒr²ÆVâ²†æBÓÒF—"ò$TäEõTäÅE’¢’²7&÷72¢5$õ55õTäÅE“°¢–b†ærãÒ&W7D6÷7B’6öçF–çVS°¢6öç7Bç2Ò†æ—‚¢ç’²æ—’’¢B²æC°¢–b†ærÂF—7C%¶ç5Ò’°¢F—7C%¶ç5ÒÒæs°¢&We¶ç5ÒÒ3°¢6öç7BæbÒær²„B‡‡5¶æ—…ÒÂ—5¶æ—•Ò“°¢–b†æbÂ&W7D6÷7B’W6‚†æbÂç2“°¢Ð¢Ð¢Ð¢–b†&W7E7FFRÓÓÒÓ’&WGW&âçVÆÃ°¢6öç7Bö–çG2ÒµÓ°¢ÆWB7W"Ò&W7E7FFS°¢v†–ÆR†7W"ÓÒÓ’°¢6öç7BæöFRÒ7W"ãâ#°¢6öç7B—‚ÒÖF‚æfÆö÷"†æöFRòç’“°¢6öç7B—’ÒæöFRÒ—‚¢ç“°¢ö–çG2çW6‚‡²ƒ¢‡5¶—…ÒÂ“¢—5¶—•ÒÒ“°¢7W"Ò&We¶7W%Ó°¢Ð¢ö–çG2ç&WfW'6R‚“°¢&WGW&â²6÷7C¢&W7D6÷7BÂvöÄ–æFWƒ¢&W7DvöÂÂö–çG2Ó°§Ð¦gVæ7F–öâfÆÆ&6´VÆ&÷r‡5&V7BÂE&V7B’°¢6öç7BÒ²ƒ¢5&V7Bç‚²5&V7Bçv–GF‚Â“¢5&V7Bç’²5&V7Bæ†V–v‡Bò"Ó°¢6öç7B2Ò²ƒ¢E&V7Bç‚Â“¢E&V7Bç’²E&V7Bæ†V–v‡Bò"Ó°¢ÆWB×ƒ°¢–b‡2ç‚Òç‚ãÒC‚’×‚Ò‡ç‚²2ç‚’ò#°¢VÇ6R×‚Òç‚²#C°¢ÆWBG2Ò6–×Æ–g’…·Â²ƒ¢×‚Â“¢ç’ÒÂ²ƒ¢×‚Â“¢2ç’ÒÂ5Ò“°¢–b‡G2æÆVæwF‚Â"’°¢G2Ò·Â²ƒ¢ç‚²#BÂ“¢ç’ÕÓ°¢Ð¢&WGW&âG3°§Ð¦gVæ7F–öâæõ&÷WFUv&æ–ær†VFvR’°¢&WGW&â°¢6öFS¢$äõõ$õUDR"À¢6WfW&—G“¢'v&æ–ær"À¢Fƒ¢öVFvW2òG¶VFvRæ–GÖÀ¢ÖW76vS¢æòö'7F6ÆRÖg&VR&÷WFRg&öÒ"G¶VFvRç6÷W&6RææöFT–GÒ"Fò"G¶VFvRçF&vWBææöFT–GÒ& ¢Ó°§Ð¦gVæ7F–öâ&÷WFTÖçVÄVFvR†VFvRÂ&uö–çG2’°¢6öç7Bö–çG2Ò&uö–çG2æÖ‚‡’Óâ‡²ƒ¢ç‚Â“¢ç’Ò’“°¢ÆWB6÷W&6U6–FRÒ'&–v‡B#°¢ÆWBF&vWE6–FRÒ&ÆVgB#°¢–b‡ö–çG2æÆVæwF‚ãÒ"’°¢6öç7Bf—'7BÒö–çG5³Ó°¢6öç7B6V6öæBÒö–çG5³Ó°¢6÷W&6U6–FRÒ6–FTg&öÕG&fVÂ‡6V6öæBç‚Òf—'7Bç‚Â6V6öæBç’Òf—'7Bç’Â'&–v‡B"“°¢6öç7BÆ7BÒö–çG5·ö–çG2æÆVæwF‚ÒÓ°¢6öç7B&Vf÷&TÆ7BÒö–çG5·ö–çG2æÆVæwF‚Ò%Ó°¢F&vWE6–FRÒ6–FTg&öÕG&fVÂ†&Vf÷&TÆ7Bç‚ÒÆ7Bç‚Â&Vf÷&TÆ7Bç’ÒÆ7Bç’Â&ÆVgB"“°¢Ð¢&WGW&â²–C¢VFvRæ–BÂö–çG2Â6÷W&6U6–FRÂF&vWE6–FRÂ&÷WFVC¢fÇ6RÂv&æ–æw3¢µÒÓ°§Ð¦gVæ7F–öâ&÷WFU6VÆdÆö÷†VFvRÂæöFRÂ7G‚’°¢6öç7B"ÒæöFRç&V7C°¢6öç7Bö'2ÒµÓ°¢f÷"†6öç7Bâöb7G‚ææöFW2’°¢–b†âæ–BÓÓÒæöFRæ–B’6öçF–çVS°¢–b†7G‚æw&÷W6WBæ†2†âæ–B’’6öçF–çVS°¢ö'2çW6‚‡&V7Dö'7F6ÆR†âç&V7BÂ7G‚æ6ÆV&æ6R’“°¢Ð¢ö'2çW6‚‡&tö'7F6ÆR‡"’“°¢6öç7BÆö÷÷WBÒÖF‚æÖ‚ƒ#BÂ7G‚æ6ÆV&æ6R²"“°¢6öç7B6–FT÷&FW"Ò²'&–v‡B"Â&ÆVgB"Â'F÷"Â&&÷GFöÒ%Ó°¢ÆWBfÆÆ&6µG2ÒµÓ°¢f÷"†6öç7B6–FRöb6–FT÷&FW"’°¢ÆWB°¢ÆWB#°¢ÆWB4°¢ÆWB4#°¢–b‡6–FRÓÓÒ'&–v‡B"ÇÂ6–FRÓÓÒ&ÆVgB"’°¢6öç7B‚Ò6–FRÓÓÒ'&–v‡B"ò"ç‚²"çv–GF‚¢"çƒ°¢6öç7B7‚Ò6–FRÓÓÒ'&–v‡B"ò‚²Æö÷÷WB¢‚ÒÆö÷÷WC°¢6öç7B”Ò"ç’²"æ†V–v‡B¢ã3S°¢6öç7B”"Ò"ç’²"æ†V–v‡B¢ãcS°¢Ò²‚Â“¢”Ó°¢"Ò²‚Â“¢”"Ó°¢4Ò²ƒ¢7‚Â“¢”Ó°¢4"Ò²ƒ¢7‚Â“¢”"Ó°¢ÒVÇ6R°¢6öç7B’Ò6–FRÓÓÒ'F÷"ò"ç’¢"ç’²"æ†V–v‡C°¢6öç7B7’Ò6–FRÓÓÒ'F÷"ò’ÒÆö÷÷WB¢’²Æö÷÷WC°¢6öç7B„Ò"ç‚²"çv–GF‚¢ã3S°¢6öç7B„"Ò"ç‚²"çv–GF‚¢ãcS°¢Ò²ƒ¢„Â’Ó°¢"Ò²ƒ¢„"Â’Ó°¢4Ò²ƒ¢„Â“¢7’Ó°¢4"Ò²ƒ¢„"Â“¢7’Ó°¢Ð¢6öç7BG2Ò6–×Æ–g’…·Â4Â4"Â%Ò“°¢–b‡6–FRÓÓÒ'&–v‡B"’fÆÆ&6µG2ÒG3°¢–b‡G2æÆVæwF‚ãÒ"bbF„6ÆV"‡G2Âö'2’’°¢FE6VvÖVçG2‡G2Â7G‚ç&÷WFVE6VvÖVçG2“°¢&WGW&â²–C¢VFvRæ–BÂö–çG3¢G2Â6÷W&6U6–FS¢6–FRÂF&vWE6–FS¢6–FRÂ&÷WFVC¢G'VRÂv&æ–æw3¢µÒÓ°¢Ð¢Ð¢–b†fÆÆ&6µG2æÆVæwF‚Â"’°¢fÆÆ&6µG2Ò°¢²ƒ¢"ç‚²"çv–GF‚Â“¢"ç’²"æ†V–v‡Bò"ÒÀ¢²ƒ¢"ç‚²"çv–GF‚²Æö÷÷WBÂ“¢"ç’²"æ†V–v‡Bò"Ð¢Ó°¢Ð¢&WGW&â°¢–C¢VFvRæ–BÀ¢ö–çG3¢fÆÆ&6µG2À¢6÷W&6U6–FS¢'&–v‡B"À¢F&vWE6–FS¢'&–v‡B"À¢&÷WFVC¢fÇ6RÀ¢v&æ–æw3¢¶æõ&÷WFUv&æ–ær†VFvR•Ð¢Ó°§Ð¦gVæ7F–öâ&÷WFTæ÷&ÖÄVFvR†VFvRÂ4æöFRÂDæöFRÂ7&5FVçBÂFwEFVçBÂ7&4g&2ÂFwDg&2Â7G‚’°¢6öç7B7&5÷'BÒ·Ó°¢6öç7BFwE÷'BÒ·Ó°¢6öç7B7&57GV"Ò·Ó°¢6öç7BFwE7GV"Ò·Ó°¢6öç7B÷'Eö–çG2ÒµÓ°¢f÷"†6öç7B6–FRöb4”DUôõ$DU"’°¢6öç7B7Ò6–FU÷'Eö–çB‡4æöFRç&V7BÂ6–FRÂ6–FRÓÓÒ7&5FVçBò7&4g&2¢ãR“°¢6öç7BGÒ6–FU÷'Eö–çB‡DæöFRç&V7BÂ6–FRÂ6–FRÓÓÒFwEFVçBòFwDg&2¢ãR“°¢7&5÷'E·6–FUÒÒ7°¢FwE÷'E·6–FUÒÒG°¢7&57GV%·6–FUÒÒ7GV%ö–çB‡7Â6–FRÂ7G‚ç7GV$ÆVâ“°¢FwE7GV%·6–FUÒÒ7GV%ö–çB‡GÂ6–FRÂ7G‚ç7GV$ÆVâ“°¢÷'Eö–çG2çW6‚‡7Â7&57GV%·6–FUÒÂGÂFwE7GV%·6–FUÒ“°¢Ð¢6öç7Bö'2ÒµÓ°¢f÷"†6öç7Bâöb7G‚ææöFW2’°¢–b†âæ–BÓÓÒ4æöFRæ–BÇÂâæ–BÓÓÒDæöFRæ–B’6öçF–çVS°¢–b†7G‚æw&÷W6WBæ†2†âæ–B’’6öçF–çVS°¢ö'2çW6‚‡&V7Dö'7F6ÆR†âç&V7BÂ7G‚æ6ÆV&æ6R’“°¢Ð¢ö'2çW6‚‡&tö'7F6ÆR‡4æöFRç&V7B’Â&tö'7F6ÆR‡DæöFRç&V7B’“°¢6öç7B7&4fV6–&ÆRÒµÓ°¢6öç7BFwDfV6–&ÆRÒµÓ°¢f÷"†6öç7B6–FRöb4”DUôõ$DU"’°¢6öç7B7Ò7&5÷'E·6–FUÓ°¢6öç7B72Ò7&57GV%·6–FUÓ°¢–b‡6VvÖVçD6ÆV"‡7ç‚Â7ç’Â72ç‚Â72ç’Âö'2’’7&4fV6–&ÆRçW6‚‡6–FR“°¢6öç7BGÒFwE÷'E·6–FUÓ°¢6öç7BG2ÒFwE7GV%·6–FUÓ°¢–b‡6VvÖVçD6ÆV"‡Gç‚ÂGç’ÂG2ç‚ÂG2ç’Âö'2’’FwDfV6–&ÆRçW6‚‡6–FR“°¢Ð¢–b‡7&4fV6–&ÆRæÆVæwF‚âbbFwDfV6–&ÆRæÆVæwF‚â’°¢6öç7B²‡2Â—2ÒÒ'V–ÆDw&–B†ö'2Â÷'Eö–çG2“°¢6öç7B²„&Æö6¶VBÂd&Æö6¶VBÒÒ'V–ÆD&Æö6¶VB‡‡2Â—2Âö'2“°¢6öç7B²„7&÷72Âd7&÷72ÒÒ'V–ÆD7&÷76–æw2‡‡2Â—2Â7G‚ç&÷WFVE6VvÖVçG2“°¢ÆWB&W7BÒçVÆÃ°¢f÷"†6öç7B56–FRöb4”DUôõ$DU"’°¢–b‚7&4fV6–&ÆRæ–æ6ÇVFW2‡56–FR’’6öçF–çVS°¢ÆWBÖ–åVæÇG’Ò–æf–æ—G“°¢f÷"†6öç7BE6–FS"öbFwDfV6–&ÆR’°¢6öç7BÒ•%õTäÅE•·56–FUÕ·E6–FS%Ó°¢–b‡ÂÖ–åVæÇG’’Ö–åVæÇG’Ò°¢Ð¢–b†&W7Bbb7G‚ç7GV$ÆVâ¢"²Ö–åVæÇG’ãÒ&W7Bæ6÷7B’6öçF–çVS°¢6öç7BvöÇ2ÒFwDfV6–&ÆRæÖ‚‡E6–FS"’Óâ‡°¢—ƒ¢æV&W7D–æFW‚‡‡2ÂFwE7GV%·E6–FS%Òç‚’À¢—“¢æV&W7D–æFW‚‡—2ÂFwE7GV%·E6–FS%Òç’’À¢6–FS¢E6–FS"À¢–çv&DF—#¢”åôD•%·E6–FS%ÒÀ¢VæÇG“¢•%õTäÅE•·56–FUÕ·E6–FS%Ð¢Ò’“°¢6öç7B4—‚ÒæV&W7D–æFW‚‡‡2Â7&57GV%·56–FUÒç‚“°¢6öç7B4—’ÒæV&W7D–æFW‚‡—2Â7&57GV%·56–FUÒç’“°¢6öç7B&W2Ò7F"€¢‡2À¢—2À¢„&Æö6¶VBÀ¢d&Æö6¶VBÀ¢„7&÷72À¢d7&÷72À¢4—‚À¢4—’À¢õUEôD•%·56–FUÒÀ¢7G‚ç7GV$ÆVâÀ¢vöÇ2À¢7G‚ç7GV$ÆVà¢“°¢–b‚&W2’6öçF–çVS°¢–b†&W7Bbb&W2æ6÷7BãÒ&W7Bæ6÷7B’6öçF–çVS°¢6öç7BE6–FRÒvöÇ5·&W2ævöÄ–æFW…Òç6–FS°¢6öç7BgVÆÂÒ·7&5÷'E·56–FUÒÂââç&W2çö–çG2ÂFwE÷'E·E6–FUÕÓ°¢6öç7B6–×Æ–f–VBÒ6–×Æ–g’†gVÆÂ“°¢–b‡6–×Æ–f–VBæÆVæwF‚ãÒ"bbF„6ÆV"‡6–×Æ–f–VBÂö'2’’°¢&W7BÒ²6÷7C¢&W2æ6÷7BÂö–çG3¢6–×Æ–f–VBÂ7&56–FS¢56–FRÂFwE6–FS¢E6–FRÓ°¢Ð¢Ð¢–b†&W7B’°¢FE6VvÖVçG2†&W7Bçö–çG2Â7G‚ç&÷WFVE6VvÖVçG2“°¢&WGW&â°¢–C¢VFvRæ–BÀ¢ö–çG3¢&W7Bçö–çG2À¢6÷W&6U6–FS¢&W7Bç7&56–FRÀ¢F&vWE6–FS¢&W7BçFwE6–FRÀ¢&÷WFVC¢G'VRÀ¢v&æ–æw3¢µÐ¢Ó°¢Ð¢Ð¢&WGW&â°¢–C¢VFvRæ–BÀ¢ö–çG3¢fÆÆ&6´VÆ&÷r‡4æöFRç&V7BÂDæöFRç&V7B’À¢6÷W&6U6–FS¢'&–v‡B"À¢F&vWE6–FS¢&ÆVgB"À¢&÷WFVC¢fÇ6RÀ¢v&æ–æw3¢¶æõ&÷WFUv&æ–ær†VFvR•Ð¢Ó°§Ð¦gVæ7F–öâ6VçFW$öb‡&V7B’°¢&WGW&â²ƒ¢&V7Bç‚²&V7Bçv–GF‚ò"Â“¢&V7Bç’²&V7Bæ†V–v‡Bò"Ó°§Ð¦gVæ7F–öâ&÷WFTVFvW2†–çWB’°¢6öç7B6ÆV&æ6RÒçVÖ&W"æ—4f–æ—FR†–çWBæ6ÆV&æ6R’bb–çWBæ6ÆV&æ6RãÒò–çWBæ6ÆV&æ6R¢DTdTÅEô4ÄT$ä4S°¢6öç7B7GV$ÆVâÒÖF‚æÖ‚„Ô”åõ5ET"Â6ÆV&æ6R²‚“°¢6öç7BæöFT'”–BÒò¢õõU$Uõò¢òæWrÖ‚“°¢f÷"†6öç7Bâöb–çWBææöFW2’æöFT'”–Bç6WB†âæ–BÂâ“°¢6öç7Bw&÷W6WBÒæWr6WB†–çWBæw&÷W–G2óòµÒ“°¢6öç7BVFvW2Ò–çWBæVFvW3°¢6öç7B7&5FVçBÒæWr'&’†VFvW2æÆVæwF‚“°¢6öç7BFwEFVçBÒæWr'&’†VFvW2æÆVæwF‚“°¢6öç7B7&56Æ÷Dg&2ÒæWr'&’†VFvW2æÆVæwF‚’æf–ÆÂƒãR“°¢6öç7BFwE6Æ÷Dg&2ÒæWr'&’†VFvW2æÆVæwF‚’æf–ÆÂƒãR“°¢6öç7Bw&÷W2Òò¢õõU$Uõò¢òæWrÖ‚“°¢6öç7BFEFôw&÷WÒ†¶W’Â6Æ÷B’Óâ°¢6öç7BÆ—7BÒw&÷W2ævWB†¶W’“°¢–b†Æ—7B’Æ—7BçW6‚‡6Æ÷B“°¢VÇ6Rw&÷W2ç6WB†¶W’Â·6Æ÷EÒ“°¢Ó°¢f÷"†ÆWB’Ò²’ÂVFvW2æÆVæwFƒ²’²²’°¢6öç7BRÒVFvW5¶•Ó°¢6öç7B2ÒæöFT'”–BævWB†Rç6÷W&6RææöFT–B“°¢6öç7BBÒæöFT'”–BævWB†RçF&vWBææöFT–B“°¢–b‚2ÇÂB’6öçF–çVS°¢–b†Rç6÷W&6RææöFT–BÓÓÒRçF&vWBææöFT–B’6öçF–çVS°¢6öç7B62Ò6VçFW$öb‡2ç&V7B“°¢6öç7BF2Ò6VçFW$öb‡Bç&V7B“°¢6öç7BG‚ÒF2ç‚Ò62çƒ°¢6öç7BG’ÒF2ç’Ò62ç“°¢6öç7B†÷&—¦öçFÂÒÖF‚æ'2†G‚’ãÒÖF‚æ'2†G’“°¢6öç7B56–FRÒ†÷&—¦öçFÂòG‚ãÒò'&–v‡B"¢&ÆVgB"¢G’ãÒò&&÷GFöÒ"¢'F÷#°¢6öç7BE6–FRÒ†÷&—¦öçFÂòG‚ãÒò&ÆVgB"¢'&–v‡B"¢G’ãÒò'F÷"¢&&÷GFöÒ#°¢7&5FVçE¶•ÒÒ56–FS°¢FwEFVçE¶•ÒÒE6–FS°¢FEFôw&÷W†G·2æ–G×ÂG·56–FWÖÂ²VFvT–Gƒ¢’Â&öÆS¢'6÷W&6R"Ò“°¢FEFôw&÷W†G·Bæ–G×ÂG·E6–FWÖÂ²VFvT–Gƒ¢’Â&öÆS¢'F&vWB"Ò“°¢Ð¢f÷"†6öç7BÆ—7Böbw&÷W2çfÇVW2‚’’°¢6öç7B²ÒÆ—7BæÆVæwFƒ°¢f÷"†ÆWB¢Ò²¢Â³²¢²²’°¢6öç7Bg&2Òã#R²†¢²’ò†²²’¢ãS°¢6öç7B6Æ÷BÒÆ—7E¶¥Ó°¢–b‡6Æ÷Bç&öÆRÓÓÒ'6÷W&6R"’7&56Æ÷Dg&5·6Æ÷BæVFvT–G…ÒÒg&3°¢VÇ6RFwE6Æ÷Dg&5·6Æ÷BæVFvT–G…ÒÒg&3°¢Ð¢Ð¢6öç7B7G‚Ò°¢æöFW3¢–çWBææöFW2À¢w&÷W6WBÀ¢6ÆV&æ6RÀ¢7GV$ÆVâÀ¢&÷WFVE6VvÖVçG3¢µÐ¢Ó°¢6öç7B÷WBÒ·Ó°¢6öç7Bv&æ–æw2ÒµÓ°¢f÷"†ÆWB’Ò²’ÂVFvW2æÆVæwFƒ²’²²’°¢6öç7BRÒVFvW5¶•Ó°¢–b†RæÖçVÅö–çG2bbRæÖçVÅö–çG2æÆVæwF‚ãÒ"’°¢6öç7B&÷WFVC"Ò&÷WFTÖçVÄVFvR†RÂRæÖçVÅö–çG2“°¢÷WE¶Ræ–EÒÒ&÷WFVC#°¢v&æ–æw2çW6‚‚ââç&÷WFVC"çv&æ–æw2“°¢6öçF–çVS°¢Ð¢6öç7B4æöFRÒæöFT'”–BævWB†Rç6÷W&6RææöFT–B“°¢6öç7BDæöFRÒæöFT'”–BævWB†RçF&vWBææöFT–B“°¢–b‚4æöFRÇÂDæöFR’°¢6öç7BÖ—76–ærÒµÓ°¢–b‚4æöFR’Ö—76–ærçW6‚†Rç6÷W&6RææöFT–B“°¢–b‚DæöFR’Ö—76–ærçW6‚†RçF&vWBææöFT–B“°¢6öç7BVæ—VTÖ—76–ærÒ'&’æg&öÒ†æWr6WB†Ö—76–ær’“°¢6öç7Bv&æ–ærÒ°¢6öFS¢%$õUDUôÔ•54”äuôäôDR"À¢6WfW&—G“¢'v&æ–ær"À¢Fƒ¢öVFvW2òG¶Ræ–GÖÀ¢ÖW76vS¢VFvR"G¶Ræ–GÒ"&VfW&Væ6W2Ö—76–æræöFRG·Væ—VTÖ—76–æræÆVæwF‚âò'2"¢"'Ó¢G·Væ—VTÖ—76–æræÖ‚†–C"’Óâ"G¶–C'Ò&’æ¦ö–â‚"Â"—Ö ¢Ó°¢6öç7B&÷WFVC"Ò°¢–C¢Ræ–BÀ¢ö–çG3¢†RæÖçVÅö–çG2óòµÒ’æÖ‚‡’Óâ‡²ƒ¢ç‚Â“¢ç’Ò’’À¢6÷W&6U6–FS¢'&–v‡B"À¢F&vWE6–FS¢&ÆVgB"À¢&÷WFVC¢fÇ6RÀ¢v&æ–æw3¢·v&æ–æuÐ¢Ó°¢÷WE¶Ræ–EÒÒ&÷WFVC#°¢v&æ–æw2çW6‚‚ââç&÷WFVC"çv&æ–æw2“°¢6öçF–çVS°¢Ð¢ÆWB&÷WFVC°¢–b†Rç6÷W&6RææöFT–BÓÓÒRçF&vWBææöFT–B’°¢&÷WFVBÒ&÷WFU6VÆdÆö÷†RÂ4æöFRÂ7G‚“°¢ÒVÇ6R°¢6öç7B56–FRÒ7&5FVçE¶•Òóò'&–v‡B#°¢6öç7BE6–FRÒFwEFVçE¶•Òóò&ÆVgB#°¢&÷WFVBÒ&÷WFTæ÷&ÖÄVFvR†RÂ4æöFRÂDæöFRÂ56–FRÂE6–FRÂ7&56Æ÷Dg&5¶•ÒÂFwE6Æ÷Dg&5¶•ÒÂ7G‚“°¢Ð¢÷WE¶Ræ–EÒÒ&÷WFVC°¢v&æ–æw2çW6‚‚ââç&÷WFVBçv&æ–æw2“°¢Ð¢&WGW&â²VFvW3¢÷WBÂv&æ–æw2Ó°§Ð¦6öç7BDTdTÅEôÔ…ô•DU$D”ôå2ÒS3°¦6öç7BDTdTÅEôÔ…õ4ÕÄU2Ò#Cƒ°¦6öç7BDTdTÅEõ4ÕÄUô4õTåBÒ#°¦6öç7BÄô4ÅôäÔUõEDU$âÒõå´Õ¦×¥õÕ´Õ¦×£Ó•õÒ¢Bó°¦6öç7Bdõ$$”DDTåôÄô4ÅôäÔU2Òò¢õõU$Uõò¢òæWr6WB…°¢%õ÷&÷Fõõò"À¢&6öç7G'V7F÷""À¢'&÷F÷G—R"À¢&WfÂ"À¢$gVæ7F–öâ"À¢&–×÷'B"À¢'&WV—&R"À¢'F†—2"À¢'v–æF÷r"À¢&vÆö&ÅF†—2"À¢'&ö6W72"À¢$æâ"À¢$–æf–æ—G’ ¥Ò“°¦gVæ7F–öâW'&÷$F–r†6öFS"ÂFƒ"ÂÖW76vRÂ†–çB’°¢6öç7BF–væ÷7F–2Ò²6öFS¢6öFS"Â6WfW&—G“¢&W'&÷""ÂFƒ¢Fƒ"ÂÖW76vRÓ°¢–b††–çB’F–væ÷7F–2æ†–çBÒ†–çC°¢&WGW&âF–væ÷7F–3°§Ð¦gVæ7F–öâf–Â†6öFS"ÂFƒ"ÂÖW76vRÂ†–çB’°¢F‡&÷ræWr–çFVçDW'&÷"†ÖW76vRÂ¶W'&÷$F–r†6öFS"ÂFƒ"ÂÖW76vRÂ†–çB•ÒÂ6öFS"“°§Ð¦gVæ7F–öâ'6T÷$f–Â‡6÷W&6RÂFƒ"’°¢–b‡G—Vöb6÷W&6RÓÒ'7G&–ær"’f–Â‚$”ådÄ”EôU…$U54”ôâ"ÂFƒ"Â$W‡&W76–öâ×W7B&R7G&–ær"“°¢G'’°¢&WGW&â'6TW‡&W76–öâ‡6÷W&6R“°¢Ò6F6‚†R’°¢6öç7BÖW76vRÒR–ç7Fæ6VöbW'&÷"òRæÖW76vR¢7G&–ær†R“°¢6öç7B6öFS"ÒRæ6öFRóò$”ådÄ”EôU…$U54”ôâ#°¢f–Â†6öFS"ÂFƒ"ÂÖW76vR“°¢Ð§Ð¦gVæ7F–öâ—4'&”÷&–v–â†÷&–v–â’°¢&WGW&â÷&–v–âÓÓÒ'&V7W'&Væ6R"ÇÂ÷&–v–âÓÓÒ'6W&–W2"ÇÂ÷&–v–âÓÓÒ'6×ÆR#°§Ð¦gVæ7F–öâÆ÷vW$G–æÖ–72‡7V2’°¢f"ö"Âö##°¢6öç7BæöFW2ÒµÓ°¢6öç7Bf&–&ÆW2Ò·Ó°¢6öç7B6ö×WFF–öç2Ò·Ó°¢6öç7B&–æF–æw2Ò·Ó°¢6öç7Bv&æ–æw2ÒµÓ°¢6öç7B÷&–v–ç2Òò¢õõU$Uõò¢òæWrÖ‚“°¢6öç7B¶æ÷vâÒò¢õõU$Uõò¢òæWr6WB‚“°¢6öç7BæöFT–G2Òò¢õõU$Uõò¢òæWr6WB‚“°¢6öç7BÆÄ6ö×WFT–G2Òò¢õõU$Uõò¢òæWr6WB‚“°¢f÷"†6öç7B6ö×WFRöb7V2æ6ö×WFRóòµÒ’ÆÄ6ö×WFT–G2æFB†6ö×WFRæ–B“°¢6öç7BÖ„—FW&F–öç2Ò‚…ö"Ò7V2æÆ–Ö—G2’ÓÒçVÆÂòfö–B¢ö"æÖ„—FW&F–öç2’óòDTdTÅEôÔ…ô•DU$D”ôå3°¢6öç7BÖ…6×ÆW2Ò‚…ö#"Ò7V2æÆ–Ö—G2’ÓÒçVÆÂòfö–B¢ö#"æÖ…6×ÆW2’óòDTdTÅEôÔ…õ4ÕÄU3°¢6öç7BfÆ–FFT–BÒ†–C"ÂFƒ"’Óâ°¢–b‡G—Vöb–C"ÓÒ'7G&–ær"ÇÂ”EõEDU$âçFW7B†–C"’’°¢f–Â‚$”ådÄ”Eô”B"ÂFƒ"Â–FVçF–f–W"×W7BÖF6‚Gµ7G&–ær„”EõEDU$â—Ò†v÷BG´¥4ôâç7G&–æv–g’†–C"—Ò–“°¢Ð¢&WGW&â–C#°¢Ó°¢6öç7Bf–Æ&ÆT†–çBÒ‚’Óâf–Æ&ÆRf&–&ÆW3¢Gµ²ââæ¶æ÷våÒæ¦ö–â‚"Â"’ÇÂ"†æöæR’'Ö°¢6öç7B'&”†–çBÒ‚’Óâ°¢6öç7B'&—2Ò²ââæ÷&–v–ç2æVçG&–W2‚•Òæf–ÇFW"‚…²Â÷&–v–åÒ’Óâ—4'&”÷&–v–â†÷&–v–â’’æÖ‚…¶æÖS%Ò’ÓâæÖS"“°¢&WGW&âf–Æ&ÆR'&’f&–&ÆW3¢G¶'&—2æ¦ö–â‚"Â"’ÇÂ"†æöæR’'Ö°¢Ó°¢6öç7B6†V6´W‡&W76–öâÒ†7BÂÆö6Ç2ÂFƒ"Â7–6ÆT–BÂf–VÆDÆ&VÂ’Óâ°¢f÷"†6öç7BæÖS"öb6öÆÆV7D–FVçF–f–W'2†7B’’°¢–b†Æö6Ç2æ†2†æÖS"’’6öçF–çVS°¢–b†¶æ÷vâæ†2†æÖS"’’6öçF–çVS°¢–b†7–6ÆT–BÓÒçVÆÂbb†æÖS"ÓÓÒ7–6ÆT–BÇÂÆÄ6ö×WFT–G2æ†2†æÖS"’’’°¢f–Â‚$5”4ÄUôDUDT5DTB"ÂFƒ"Â6ö×WFF–öâ"G¶7–6ÆT–GÒ"&VfW&Væ6W2"G¶æÖS'Ò"&Vf÷&R—B—2FVf–æVB‡6VÆb×&VfW&Væ6R÷"7–6ÆR–“°¢Ð¢f–Â‚%Tä´äõtåõd$”$ÄR"ÂFƒ"ÂVæ¶æ÷vâf&–&ÆR"G¶æÖS'Ò"–âG¶f–VÆDÆ&VÇÖÂf–Æ&ÆT†–çB‚’“°¢Ð¢Ó°¢6öç7B6öçG&öÇ2Ò7V2æ6öçG&öÇ2óòµÓ°¢6öçG&öÇ2æf÷$V6‚‚†6öçG&öÂÂ–æFW‚’Óâ°¢6öç7B&6RÒö6öçG&öÇ2òG¶–æFW‡Ö°¢6öç7B–C"ÒfÆ–FFT–B†6öçG&öÂæ–BÂG¶&6WÒö–F“°¢–b„ö&¦V7Bç&÷F÷G—Ræ†4÷vå&÷W'G’æ6ÆÂ‡f&–&ÆW2Â–C"’’°¢f–Â‚$EUÄ”4DUõd$”$ÄR"ÂG¶&6WÒö–FÂf&–&ÆR"G¶–C'Ò"—2FVf–æVBÖ÷&RF†âöæ6V“°¢Ð¢6öç7BG—S"Ò6öçG&öÂçG—S°¢–b‡G—S"ÓÒ'6Æ–FW""bbG—S"ÓÒ&¶æö""bbG—S"ÓÒ'7v—F6‚"bbG—S"ÓÒ'6VÆV7B"bbG—S"ÓÒ&¦÷—7F–6³&B"’°¢f–Â‚$”ådÄ”Eô4ôåE$ôÅõE•R"ÂG¶&6WÒ÷G—VÂVç7W÷'FVB6öçG&öÂG—R"Gµ7G&–ær‡G—S"—Ò&Â%7W÷'FVBG—W3¢6Æ–FW"Â¶æö"Â7v—F6‚Â6VÆV7BÂ¦÷—7F–6³&B"“°¢Ð¢6öç7BÆ&VÂÒ6öçG&öÂæÆ&VÂóò–C#°¢6öç7B&tFVfVÇBÒ6öçG&öÂæFVfVÇBÓÒfö–Bò6öçG&öÂæFVfVÇB¢6öçG&öÂçfÇVS°¢6öç7B6öÖÖöâÒ²Æ&VÂÓ°¢–b†6öçG&öÂç&V6—6–öâÓÒfö–B’°¢–b‡G—Vöb6öçG&öÂç&V6—6–öâÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR†6öçG&öÂç&V6—6–öâ’’°¢f–Â‚$”ådÄ”Eô4ôåE$ôÂ"ÂG¶&6WÒ÷&V6—6–öæÂ'&V6—6–öâ×W7B&Rf–æ—FRçVÖ&W""“°¢Ð¢6öÖÖöâç&V6—6–öâÒ6öçG&öÂç&V6—6–öã°¢Ð¢–b†6öçG&öÂçVæ—BÓÒfö–B’°¢–b‡G—Vöb6öçG&öÂçVæ—BÓÒ'7G&–ær"’f–Â‚$”ådÄ”Eô4ôåE$ôÂ"ÂG¶&6WÒ÷Væ—FÂ'Væ—B×W7B&R7G&–ær"“°¢6öÖÖöâçVæ—BÒ6öçG&öÂçVæ—C°¢Ð¢ÆWBf&–&ÆS°¢ÆWB&÷3°¢ÆWB6öçG&öÄ&–æF–æw3°¢–b‡G—S"ÓÓÒ'6Æ–FW""ÇÂG—S"ÓÓÒ&¶æö""’°¢6öç7BÖ–âÒ6öçG&öÂæÖ–ã°¢6öç7BÖ‚Ò6öçG&öÂæÖƒ°¢6öç7B7FWÒ6öçG&öÂç7FW°¢f÷"†6öç7B¶¶W’ÂfÅÒöbµ²&Ö–â"ÂÖ–åÒÂ²&Ö‚"ÂÖ…ÒÂ²'7FW"Â7FWÕÒ’°¢–b‡fÂÓÒfö–Bbb‡G—VöbfÂÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR‡fÂ’’’°¢f–Â‚$”ådÄ”Eô4ôåE$ôÂ"ÂG¶&6WÒòG¶¶W—ÖÂG¶¶W—Ò×W7B&Rf–æ—FRçVÖ&W&“°¢Ð¢Ð¢ÆWBfÇVS°¢–b‡&tFVfVÇBÓÒfö–B’°¢–b‡G—Vöb&tFVfVÇBÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR‡&tFVfVÇB’’°¢f–Â‚$”ådÄ”Eô4ôåE$ôÅôDTdTÅB"ÂG¶&6WÒöFVfVÇFÂG·G—S'ÒFVfVÇB×W7B&Rf–æ—FRçVÖ&W&“°¢Ð¢fÇVRÒ&tFVfVÇC°¢ÒVÇ6R–b†Ö–âÓÒfö–B’°¢fÇVRÒÖ–ã°¢v&æ–æw2çW6‚‡°¢6öFS¢$4ôåE$ôÅôDTdTÅEôdÄÄ$4²"À¢6WfW&—G“¢'v&æ–ær"À¢Fƒ¢G¶&6WÒöFVfVÇFÀ¢ÖW76vS¢6öçG&öÂ"G¶–C'Ò"†2æòFVfVÇC²fÆÆ–ær&6²FòÖ–â‚G¶Ö–çÒ– ¢Ò“°¢ÒVÇ6R°¢fÇVRÒ°¢v&æ–æw2çW6‚‡°¢6öFS¢$4ôåE$ôÅôDTdTÅEôdÄÄ$4²"À¢6WfW&—G“¢'v&æ–ær"À¢Fƒ¢G¶&6WÒöFVfVÇFÀ¢ÖW76vS¢6öçG&öÂ"G¶–C'Ò"†2æòFVfVÇC²fÆÆ–ær&6²Fò ¢Ò“°¢Ð¢f&–&ÆRÒ²G—S¢&çVÖ&W""ÂfÇVRÓ°¢–b†Ö–âÓÒfö–B’f&–&ÆRæÖ–âÒÖ–ã°¢–b†Ö‚ÓÒfö–B’f&–&ÆRæÖ‚ÒÖƒ°¢–b‡7FWÓÒfö–B’f&–&ÆRç7FWÒ7FW°¢&÷2Ò²ââæ6öÖÖöâÂfÇVRÓ°¢–b†Ö–âÓÒfö–B’&÷2æÖ–âÒÖ–ã°¢–b†Ö‚ÓÒfö–B’&÷2æÖ‚ÒÖƒ°¢–b‡7FWÓÒfö–B’&÷2ç7FWÒ7FW°¢6öçG&öÄ&–æF–æw2Ò²fÇVS¢–C"Ó°¢ÒVÇ6R–b‡G—S"ÓÓÒ'7v—F6‚"’°¢ÆWBfÇVS°¢–b‡&tFVfVÇBÓÓÒfö–B’fÇVRÒfÇ6S°¢VÇ6R–b‡G—Vöb&tFVfVÇBÓÒ&&ööÆVâ"’f–Â‚$”ådÄ”Eô4ôåE$ôÅôDTdTÅB"ÂG¶&6WÒöFVfVÇFÂ'7v—F6‚FVfVÇB×W7B&R&ööÆVâ"“°¢VÇ6RfÇVRÒ&tFVfVÇC°¢f&–&ÆRÒ²G—S¢&&ööÆVâ"ÂfÇVRÓ°¢&÷2Ò²ââæ6öÖÖöâÂ6†V6¶VC¢fÇVRÓ°¢6öçG&öÄ&–æF–æw2Ò²6†V6¶VC¢–C"Ó°¢ÒVÇ6R–b‡G—S"ÓÓÒ'6VÆV7B"’°¢–b‚'&’æ—4'&’†6öçG&öÂæ÷F–öç2’ÇÂ6öçG&öÂæ÷F–öç2æÆVæwF‚ÓÓÒ’°¢f–Â‚$”ådÄ”EôõD”ôå2"ÂG¶&6WÒö÷F–öç6Â'6VÆV7B6öçG&öÂ&WV—&W2æöâÖV×G’÷F–öç2'&’"“°¢Ð¢–b‚6öçG&öÂæ÷F–öç2æWfW'’‚†ò’ÓâG—VöbòÓÓÒ'7G&–ær"’’°¢f–Â‚$”ådÄ”EôõD”ôå2"ÂG¶&6WÒö÷F–öç6Â'6VÆV7B÷F–öç2×W7B&R7G&–æw2"“°¢Ð¢6öç7B÷F–öç2Ò6öçG&öÂæ÷F–öç3°¢ÆWBfÇVS°¢–b‡&tFVfVÇBÓÓÒfö–B’fÇVRÒ÷F–öç5³Ó°¢VÇ6R–b‡G—Vöb&tFVfVÇBÓÒ'7G&–ær"’f–Â‚$”ådÄ”Eô4ôåE$ôÅôDTdTÅB"ÂG¶&6WÒöFVfVÇFÂ'6VÆV7BFVfVÇB×W7B&R7G&–ær"“°¢VÇ6RfÇVRÒ&tFVfVÇC°¢–b‚÷F–öç2æ–æ6ÇVFW2‡fÇVR’’°¢f–Â‚$”ådÄ”Eô4ôåE$ôÅôDTdTÅB"ÂG¶&6WÒöFVfVÇFÂ6VÆV7BFVfVÇB"G·fÇVWÒ"—2æ÷BöæRöbF†R÷F–öç6“°¢Ð¢f&–&ÆRÒ²G—S¢'7G&–ær"ÂfÇVRÓ°¢&÷2Ò²ââæ6öÖÖöâÂ÷F–öç2ÂfÇVRÓ°¢6öçG&öÄ&–æF–æw2Ò²fÇVS¢–C"Ó°¢ÒVÇ6R°¢ÆWBfÇVS°¢–b‡&tFVfVÇBÓÓÒfö–B’fÇVRÒ³ÂÓ°¢VÇ6R–b„'&’æ—4'&’‡&tFVfVÇB’bb&tFVfVÇBæÆVæwF‚ÓÓÒ"bb&tFVfVÇBæWfW'’‚‡b’ÓâG—VöbbÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡b’’’°¢fÇVRÒ·&tFVfVÇE³ÒÂ&tFVfVÇE³ÕÓ°¢ÒVÇ6R°¢f–Â‚$”ådÄ”Eô4ôåE$ôÅôDTdTÅB"ÂG¶&6WÒöFVfVÇFÂ&¦÷—7F–6³&BFVfVÇB×W7B&R·‚Â•Òf–æ—FRçVÖ&W'2"“°¢Ð¢f&–&ÆRÒ²G—S¢'fV7F÷#""ÂfÇVS¢·fÇVU³ÒÂfÇVU³ÕÒÓ°¢&÷2Ò²ââæ6öÖÖöâÂfÇVS¢·fÇVU³ÒÂfÇVU³ÕÒÓ°¢6öçG&öÄ&–æF–æw2Ò²fÇVS¢–C"Ó°¢Ð¢f&–&ÆW5¶–C%ÒÒf&–&ÆS°¢÷&–v–ç2ç6WB†–C"Â&6öçG&öÂ"“°¢¶æ÷vâæFB†–C"“°¢æöFT–G2æFB†–C"“°¢6öç7BæöFRÒ°¢–C¢–C"À¢G—S¢6öçG&öÂâG·G—S'ÖÀ¢¶–æC¢&6öçG&öÂ"À¢Æ&VÂÀ¢&÷2À¢&–æF–æw3¢6öçG&öÄ&–æF–æw2À¢ÖV7W&S¢²¶–æC¢&6öçG&öÂ"Âf&–çC¢G—S"ÂÆ&VÂÐ¢Ó°¢–b†6öçG&öÂæw&÷WÓÒfö–B’æöFRæw&÷WÒ6öçG&öÂæw&÷W°¢æöFW2çW6‚†æöFR“°¢&–æF–æw5¶–C%ÒÒ6öçG&öÄ&–æF–æw3°¢Ò“°¢6öç7B6ö×WFTÆ—7BÒ7V2æ6ö×WFRóòµÓ°¢6ö×WFTÆ—7Bæf÷$V6‚‚†6ö×WFRÂ–æFW‚’Óâ°¢6öç7B&6RÒö6ö×WFRòG¶–æFW‡Ö°¢6öç7B–C"ÒfÆ–FFT–B†6ö×WFRæ–BÂG¶&6WÒö–F“°¢–b„ö&¦V7Bç&÷F÷G—Ræ†4÷vå&÷W'G’æ6ÆÂ‡f&–&ÆW2Â–C"’’°¢f–Â‚$EUÄ”4DUõd$”$ÄR"ÂG¶&6WÒö–FÂf&–&ÆR"G¶–C'Ò"—2FVf–æVBÖ÷&RF†âöæ6V“°¢Ð¢–b†6ö×WFRçG—RÓÓÒ'&V7W'&Væ6R"’°¢6öç7B–æ—F–Å&rÒ6ö×WFRæ–æ—F–Ã°¢–b‡G—Vöb–æ—F–Å&rÓÓÒ&çVÖ&W""’°¢–b‚çVÖ&W"æ—4f–æ—FR†–æ—F–Å&r’’f–Â‚$”ådÄ”Eô4ôÕUDR"ÂG¶&6WÒö–æ—F–ÆÂ'&V7W'&Væ6R–æ—F–Â×W7B&Rf–æ—FRçVÖ&W""“°¢ÒVÇ6R–b‡G—Vöb–æ—F–Å&rÓÓÒ'7G&–ær"’°¢6öç7B7BÒ'6T÷$f–Â†–æ—F–Å&rÂG¶&6WÒö–æ—F–Æ“°¢6†V6´W‡&W76–öâ†7BÂò¢õõU$Uõò¢òæWr6WB‚’ÂG¶&6WÒö–æ—F–ÆÂ–C"Â&–æ—F–Â"“°¢ÒVÇ6R°¢f–Â‚$”ådÄ”Eô4ôÕUDR"ÂG¶&6WÒö–æ—F–ÆÂ'&V7W'&Væ6R–æ—F–Â×W7B&RçVÖ&W"÷"W‡&W76–öâ7G&–ær"“°¢Ð¢–b‡G—Vöb6ö×WFRçWFFRÓÒ'7G&–ær"’°¢f–Â‚$”ådÄ”Eô4ôÕUDR"ÂG¶&6WÒ÷WFFVÂ'&V7W'&Væ6RWFFR×W7B&RâW‡&W76–öâ7G&–ær"“°¢Ð¢6öç7BWFFT7BÒ'6T÷$f–Â†6ö×WFRçWFFRÂG¶&6WÒ÷WFFV“°¢6†V6´W‡&W76–öâ‡WFFT7BÂò¢õõU$Uõò¢òæWr6WB…²'‚%Ò’ÂG¶&6WÒ÷WFFVÂ–C"Â'WFFR"“°¢ÆWB—FW&F–öç4§6öã°¢–b‡G—Vöb6ö×WFRæ—FW&F–öç2ÓÓÒ&çVÖ&W""’°¢–b‚çVÖ&W"æ—4f–æ—FR†6ö×WFRæ—FW&F–öç2’’f–Â‚$”ådÄ”Eô4ôÕUDR"ÂG¶&6WÒö—FW&F–öç6Â&—FW&F–öç2×W7B&Rf–æ—FRçVÖ&W""“°¢6öç7BâÒÖF‚ç&÷VæB†6ö×WFRæ—FW&F–öç2“°¢–b†âÂÇÂââÖ„—FW&F–öç2’°¢f–Â‚$•DU$D”ôåôÄ”Ô•B"ÂG¶&6WÒö—FW&F–öç6Â—FW&F–öç2×W7B&R&WGvVVâæBG¶Ö„—FW&F–öç7Ò†v÷BG¶çÒ–“°¢Ð¢—FW&F–öç4§6öâÒ6ö×WFRæ—FW&F–öç3°¢ÒVÇ6R–b‡G—Vöb6ö×WFRæ—FW&F–öç2ÓÓÒ'7G&–ær"’°¢6öç7B7BÒ'6T÷$f–Â†6ö×WFRæ—FW&F–öç2ÂG¶&6WÒö—FW&F–öç6“°¢–b†7Bæ¶–æBÓÓÒ&Æ—B"bbG—Vöb7BçfÇVRÓÓÒ&çVÖ&W""’°¢6öç7BâÒÖF‚ç&÷VæB†7BçfÇVR“°¢–b†âÂÇÂââÖ„—FW&F–öç2’°¢f–Â‚$•DU$D”ôåôÄ”Ô•B"ÂG¶&6WÒö—FW&F–öç6Â—FW&F–öç2×W7B&R&WGvVVâæBG¶Ö„—FW&F–öç7Ò†v÷BG¶çÒ–“°¢Ð¢Ð¢6†V6´W‡&W76–öâ†7BÂò¢õõU$Uõò¢òæWr6WB‚’ÂG¶&6WÒö—FW&F–öç6Â–C"Â&—FW&F–öç2"“°¢—FW&F–öç4§6öâÒ6ö×WFRæ—FW&F–öç3°¢ÒVÇ6R°¢f–Â‚$”ådÄ”Eô4ôÕUDR"ÂG¶&6WÒö—FW&F–öç6Â&—FW&F–öç2×W7B&RçVÖ&W"÷"f&–&ÆRöW‡&W76–öâ7G&–ær"“°¢Ð¢6öç7B6ö×–BÒ6×òG¶–C'Ö°¢6ö×WFF–öç5¶6ö×–EÒÒ°¢–C¢6ö×–BÀ¢÷¢&G–æÖ–72ç&V7W'&Væ6R"À¢–çWG3¢²–æ—F–Ã¢–æ—F–Å&rÂWFFS¢6ö×WFRçWFFRÂ—FW&F–öç3¢—FW&F–öç4§6öâÒÀ¢÷WGWG3¢¶–C%Ð¢Ó°¢f&–&ÆW5¶–C%ÒÒ²G—S¢&'&’"ÂfÇVS¢µÒÓ°¢÷&–v–ç2ç6WB†–C"Â'&V7W'&Væ6R"“°¢¶æ÷vâæFB†–C"“°¢ÒVÇ6R–b†6ö×WFRçG—RÓÓÒ&W‡&W76–öâ"’°¢–b‡G—Vöb6ö×WFRæW‡&W76–öâÓÒ'7G&–ær"’°¢f–Â‚$”ådÄ”Eô4ôÕUDR"ÂG¶&6WÒöW‡&W76–öæÂ&W‡&W76–öâ6ö×WFR&WV—&W2âW‡&W76–öâ7G&–ær"“°¢Ð¢6öç7B&–æBÒ·Ó°¢6öç7BÆö6Ç2Òò¢õõU$Uõò¢òæWr6WB‚“°¢–b†6ö×WFRæ&–æBÓÒfö–B’°¢–b‡G—Vöb6ö×WFRæ&–æBÓÒ&ö&¦V7B"ÇÂ6ö×WFRæ&–æBÓÓÒçVÆÂÇÂ'&’æ—4'&’†6ö×WFRæ&–æB’’°¢f–Â‚$”ådÄ”Eô4ôÕUDR"ÂG¶&6WÒö&–æFÂ&&–æB×W7B&Râö&¦V7B"“°¢Ð¢f÷"†6öç7B¶¶W’Â&uÒöbö&¦V7BæVçG&–W2†6ö×WFRæ&–æB’’°¢–b‚Äô4ÅôäÔUõEDU$âçFW7B†¶W’’ÇÂdõ$$”DDTåôÄô4ÅôäÔU2æ†2†¶W’’’°¢f–Â‚$”ådÄ”Eô$”äB"ÂG¶&6WÒö&–æBòG¶¶W—ÖÂ–çfÆ–B&–æF–æræÖR"G¶¶W—Ò&“°¢Ð¢Æö6Ç2æFB†¶W’“°¢–b‡G—Vöb&rÓÓÒ&çVÖ&W""’°¢–b‚çVÖ&W"æ—4f–æ—FR‡&r’’f–Â‚$”ådÄ”Eô$”äB"ÂG¶&6WÒö&–æBòG¶¶W—ÖÂ&&–æF–ærfÇVR×W7B&Rf–æ—FR"“°¢ÒVÇ6R–b‡G—Vöb&rÓÓÒ'7G&–ær"’°¢6öç7B7C"Ò'6T÷$f–Â‡&rÂG¶&6WÒö&–æBòG¶¶W—Ö“°¢6†V6´W‡&W76–öâ†7C"Âò¢õõU$Uõò¢òæWr6WB‚’ÂG¶&6WÒö&–æBòG¶¶W—ÖÂ–C"Â&–æB"G¶¶W—Ò&“°¢ÒVÇ6R°¢f–Â‚$”ådÄ”Eô$”äB"ÂG¶&6WÒö&–æBòG¶¶W—ÖÂ&&–æF–ærfÇVR×W7B&RçVÖ&W"÷"W‡&W76–öâ7G&–ær"“°¢Ð¢&–æE¶¶W•ÒÒ&s°¢Ð¢Ð¢6öç7B7BÒ'6T÷$f–Â†6ö×WFRæW‡&W76–öâÂG¶&6WÒöW‡&W76–öæ“°¢6†V6´W‡&W76–öâ†7BÂÆö6Ç2ÂG¶&6WÒöW‡&W76–öæÂ–C"Â&W‡&W76–öâ"“°¢6öç7B–çWG2Ò²W‡&W76–öã¢6ö×WFRæW‡&W76–öâÓ°¢–b†6ö×WFRæ&–æBÓÒfö–B’–çWG2æ&–æBÒ&–æC°¢6öç7B6ö×–BÒ6×òG¶–C'Ö°¢6ö×WFF–öç5¶6ö×–EÒÒ²–C¢6ö×–BÂ÷¢&G–æÖ–72æW‡&W76–öâ"Â–çWG2Â÷WGWG3¢¶–C%ÒÓ°¢f&–&ÆW5¶–C%ÒÒ²G—S¢&çVÖ&W""ÂfÇVS¢Ó°¢÷&–v–ç2ç6WB†–C"Â&W‡&W76–öâ"“°¢¶æ÷vâæFB†–C"“°¢ÒVÇ6R–b†6ö×WFRçG—RÓÓÒ'6W&–W2"’°¢–b‡G—Vöb6ö×WFRç6÷W&6RÓÒ'7G&–ær"’°¢f–Â‚$”ådÄ”Eô4ôÕUDR"ÂG¶&6WÒ÷6÷W&6VÂ'6W&–W26÷W&6R×W7B&Rf&–&ÆRæÖR"“°¢Ð¢–b‚¶æ÷vâæ†2†6ö×WFRç6÷W&6R’ÇÂ—4'&”÷&–v–â†÷&–v–ç2ævWB†6ö×WFRç6÷W&6R’’’°¢f–Â‚$”ådÄ”Eõ4õU$4R"ÂG¶&6WÒ÷6÷W&6VÂ6W&–W26÷W&6R"G¶6ö×WFRç6÷W&6WÒ"×W7B&R¶æ÷vâ6ö×WFR÷WGWB'&–Â'&”†–çB‚’“°¢Ð¢–b‡G—Vöb6ö×WFRæW‡&W76–öâÓÒ'7G&–ær"’°¢f–Â‚$”ådÄ”Eô4ôÕUDR"ÂG¶&6WÒöW‡&W76–öæÂ'6W&–W26ö×WFR&WV—&W2âW‡&W76–öâ7G&–ær"“°¢Ð¢6öç7Bf&–&ÆRÒ6ö×WFRçf&–&ÆRóò'‚#°¢–b‡G—Vöbf&–&ÆRÓÒ'7G&–ær"ÇÂÄô4ÅôäÔUõEDU$âçFW7B‡f&–&ÆR’ÇÂdõ$$”DDTåôÄô4ÅôäÔU2æ†2‡f&–&ÆR’’°¢f–Â‚$”ådÄ”Eõd$”$ÄR"ÂG¶&6WÒ÷f&–&ÆVÂ–çfÆ–Bf&–&ÆRæÖR"Gµ7G&–ær‡f&–&ÆR—Ò&“°¢Ð¢6öç7B7BÒ'6T÷$f–Â†6ö×WFRæW‡&W76–öâÂG¶&6WÒöW‡&W76–öæ“°¢6†V6´W‡&W76–öâ†7BÂò¢õõU$Uõò¢òæWr6WB…·f&–&ÆUÒ’ÂG¶&6WÒöW‡&W76–öæÂ–C"Â&W‡&W76–öâ"“°¢6öç7B6ö×–BÒ6×òG¶–C'Ö°¢6ö×WFF–öç5¶6ö×–EÒÒ°¢–C¢6ö×–BÀ¢÷¢&G–æÖ–72ç6W&–W2"À¢–çWG3¢²6÷W&6S¢6ö×WFRç6÷W&6RÂW‡&W76–öã¢6ö×WFRæW‡&W76–öâÂf&–&ÆRÒÀ¢÷WGWG3¢¶–C%Ð¢Ó°¢f&–&ÆW5¶–C%ÒÒ²G—S¢&'&’"ÂfÇVS¢µÒÓ°¢÷&–v–ç2ç6WB†–C"Â'6W&–W2"“°¢¶æ÷vâæFB†–C"“°¢ÒVÇ6R–b†6ö×WFRçG—RÓÓÒ'6×ÆR"’°¢–b‡G—Vöb6ö×WFRæW‡&W76–öâÓÒ'7G&–ær"’°¢f–Â‚$”ådÄ”Eô4ôÕUDR"ÂG¶&6WÒöW‡&W76–öæÂ'6×ÆR6ö×WFR&WV—&W2âW‡&W76–öâ7G&–ær"“°¢Ð¢6öç7Bf&–&ÆRÒ6ö×WFRçf&–&ÆRóò'‚#°¢–b‡G—Vöbf&–&ÆRÓÒ'7G&–ær"ÇÂÄô4ÅôäÔUõEDU$âçFW7B‡f&–&ÆR’ÇÂdõ$$”DDTåôÄô4ÅôäÔU2æ†2‡f&–&ÆR’’°¢f–Â‚$”ådÄ”Eõd$”$ÄR"ÂG¶&6WÒ÷f&–&ÆVÂ–çfÆ–Bf&–&ÆRæÖR"Gµ7G&–ær‡f&–&ÆR—Ò&“°¢Ð¢6öç7B7BÒ'6T÷$f–Â†6ö×WFRæW‡&W76–öâÂG¶&6WÒöW‡&W76–öæ“°¢6†V6´W‡&W76–öâ†7BÂò¢õõU$Uõò¢òæWr6WB…·f&–&ÆUÒ’ÂG¶&6WÒöW‡&W76–öæÂ–C"Â&W‡&W76–öâ"“°¢6öç7BFöÖ–âÒ6ö×WFRæFöÖ–ã°¢–b‚'&’æ—4'&’†FöÖ–â’ÇÂFöÖ–âæÆVæwF‚ÓÒ"ÇÂG—VöbFöÖ–å³ÒÓÒ&çVÖ&W""ÇÂG—VöbFöÖ–å³ÒÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR†FöÖ–å³Ò’ÇÂçVÖ&W"æ—4f–æ—FR†FöÖ–å³Ò’’°¢f–Â‚$”ådÄ”EôDôÔ”â"ÂG¶&6WÒöFöÖ–æÂ'6×ÆRFöÖ–â×W7B&R¶Â%Òf–æ—FRçVÖ&W'2"“°¢Ð¢–b‚†FöÖ–å³ÒÂFöÖ–å³Ò’’°¢f–Â‚$”ådÄ”EôDôÔ”â"ÂG¶&6WÒöFöÖ–æÂ6×ÆRFöÖ–â×W7B6F—6g’Â"†v÷B²G¶FöÖ–å³×ÒÂG¶FöÖ–å³×ÕÒ–“°¢Ð¢6öç7B6×ÆW5&rÒ6ö×WFRç6×ÆW2óòDTdTÅEõ4ÕÄUô4õTåC°¢–b‡G—Vöb6×ÆW5&rÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR‡6×ÆW5&r’’°¢f–Â‚$”ådÄ”Eõ4ÕÄU2"ÂG¶&6WÒ÷6×ÆW6Â'6×ÆW2×W7B&Rf–æ—FRçVÖ&W""“°¢Ð¢6öç7B6×ÆW2ÒÖF‚ç&÷VæB‡6×ÆW5&r“°¢–b‡6×ÆW2Â"ÇÂ6×ÆW2âÖ…6×ÆW2’°¢f–Â‚%4ÕÄUôÄ”Ô•B"ÂG¶&6WÒ÷6×ÆW6Â6×ÆW2×W7B&R&WGvVVâ"æBG¶Ö…6×ÆW7Ò†v÷BG·6×ÆW7Ò–“°¢Ð¢6öç7B6ö×–BÒ6×òG¶–C'Ö°¢6ö×WFF–öç5¶6ö×–EÒÒ°¢–C¢6ö×–BÀ¢÷¢&G–æÖ–72ç6×ÆR"À¢–çWG3¢²W‡&W76–öã¢6ö×WFRæW‡&W76–öâÂf&–&ÆRÂFöÖ–ã¢¶FöÖ–å³ÒÂFöÖ–å³ÕÒÂ6×ÆW2ÒÀ¢÷WGWG3¢¶–C%Ð¢Ó°¢f&–&ÆW5¶–C%ÒÒ²G—S¢&'&’"ÂfÇVS¢µÒÓ°¢÷&–v–ç2ç6WB†–C"Â'6×ÆR"“°¢¶æ÷vâæFB†–C"“°¢ÒVÇ6R°¢f–Â‚$”ådÄ”Eô4ôÕUDUõE•R"ÂG¶&6WÒ÷G—VÂVç7W÷'FVB6ö×WFRG—R"Gµ7G&–ær†6ö×WFRçG—R—Ò&“°¢Ð¢Ò“°¢6öç7Bf–Ww2Ò7V2çf–Ww2óòµÓ°¢f–Ww2æf÷$V6‚‚‡f–WrÂ–æFW‚’Óâ°¢6öç7B&6RÒ÷f–Ww2òG¶–æFW‡Ö°¢6öç7B–C"ÒfÆ–FFT–B‡f–Wræ–BÂG¶&6WÒö–F“°¢–b†æöFT–G2æ†2†–C"’’°¢f–Â‚$EUÄ”4DUôäôDR"ÂG¶&6WÒö–FÂæöFR–B"G¶–C'Ò"—2Ç&VG’W6VB'’æ÷F†W"6öçG&öÂ÷"f–Wv“°¢Ð¢æöFT–G2æFB†–C"“°¢6öç7BÆ&VÂÒf–WræÆ&VÂóò–C#°¢–b‡f–WrçG—RÓÓÒ&gVæ7F–öå÷Æ÷B"’°¢6öç7Bf&–&ÆRÒf–Wrçf&–&ÆRóò'‚#°¢–b‡G—Vöbf&–&ÆRÓÒ'7G&–ær"ÇÂÄô4ÅôäÔUõEDU$âçFW7B‡f&–&ÆR’ÇÂdõ$$”DDTåôÄô4ÅôäÔU2æ†2‡f&–&ÆR’’°¢f–Â‚$”ådÄ”Eõd$”$ÄR"ÂG¶&6WÒ÷f&–&ÆVÂ–çfÆ–Bf&–&ÆRæÖR"Gµ7G&–ær‡f&–&ÆR—Ò&“°¢Ð¢–b‡G—Vöbf–WræW‡&W76–öâÓÒ'7G&–ær"’°¢f–Â‚$”ådÄ”Eõd”Ur"ÂG¶&6WÒöW‡&W76–öæÂ&gVæ7F–öå÷Æ÷B&WV—&W2âW‡&W76–öâ7G&–ær"“°¢Ð¢6öç7B7BÒ'6T÷$f–Â‡f–WræW‡&W76–öâÂG¶&6WÒöW‡&W76–öæ“°¢6†V6´W‡&W76–öâ†7BÂò¢õõU$Uõò¢òæWr6WB…·f&–&ÆUÒ’ÂG¶&6WÒöW‡&W76–öæÂçVÆÂÂ&W‡&W76–öâ"“°¢ÆWB„Ö–âÒÓS°¢ÆWB„Ö‚ÒS°¢–b‡f–WræFöÖ–âÓÒfö–B’°¢6öç7BFöÖ–âÒf–WræFöÖ–ã°¢–b‚'&’æ—4'&’†FöÖ–â’ÇÂFöÖ–âæÆVæwF‚ÓÒ"ÇÂG—VöbFöÖ–å³ÒÓÒ&çVÖ&W""ÇÂG—VöbFöÖ–å³ÒÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR†FöÖ–å³Ò’ÇÂçVÖ&W"æ—4f–æ—FR†FöÖ–å³Ò’’°¢f–Â‚$”ådÄ”EôDôÔ”â"ÂG¶&6WÒöFöÖ–æÂ&gVæ7F–öå÷Æ÷BFöÖ–â×W7B&R·„Ö–âÂ„Ö…Òf–æ—FRçVÖ&W'2"“°¢Ð¢–b‚†FöÖ–å³ÒÂFöÖ–å³Ò’’°¢f–Â‚$”ådÄ”EôDôÔ”â"ÂG¶&6WÒöFöÖ–æÂgVæ7F–öå÷Æ÷BFöÖ–â×W7B6F—6g’„Ö–âÂ„Ö‚†v÷B²G¶FöÖ–å³×ÒÂG¶FöÖ–å³×ÕÒ–“°¢Ð¢„Ö–âÒFöÖ–å³Ó°¢„Ö‚ÒFöÖ–å³Ó°¢Ð¢–b‡f–Wræ÷fW&Æ’ÓÒfö–B’°¢–b‚¶æ÷vâæ†2‡f–Wræ÷fW&Æ’’ÇÂ—4'&”÷&–v–â†÷&–v–ç2ævWB‡f–Wræ÷fW&Æ’’’’°¢f–Â‚$”ådÄ”EôõdU$Ä’"ÂG¶&6WÒö÷fW&Æ–Â÷fW&Æ’"G·f–Wræ÷fW&Æ—Ò"×W7B&R¶æ÷vâ'&’f&–&ÆVÂ'&”†–çB‚’“°¢Ð¢Ð¢6öç7B&÷2Ò²Æ&VÂÂW‡&W76–öã¢f–WræW‡&W76–öâÂf&–&ÆRÂ„Ö–âÂ„Ö‚Ó°¢–b‡f–Wræ÷fW&Æ’ÓÒfö–B’&÷2æ÷fW&Æ’Òf–Wræ÷fW&Æ“°¢6öç7Bf–Wt&–æF–æw2Ò·Ó°¢6öç7BæöFRÒ°¢–C¢–C"À¢G—S¢&ÖF‚ægVæ7F–öã&B"À¢¶–æC¢'f–Wr"À¢Æ&VÂÀ¢&÷2À¢&–æF–æw3¢f–Wt&–æF–æw2À¢ÖV7W&S¢²¶–æC¢'f–Wr"Âf&–çC¢&gVæ7F–öå÷Æ÷B"ÂÆ&VÂÐ¢Ó°¢–b‡f–Wræw&÷WÓÒfö–B’æöFRæw&÷WÒf–Wræw&÷W°¢æöFW2çW6‚†æöFR“°¢&–æF–æw5¶–C%ÒÒf–Wt&–æF–æw3°¢ÒVÇ6R–b‡f–WrçG—RÓÓÒ&Æ–æUö6†'B"’°¢–b‡G—Vöbf–WræFFÓÒ'7G&–ær"’°¢f–Â‚$”ådÄ”Eõd”Ur"ÂG¶&6WÒöFFÂ&Æ–æUö6†'B&WV—&W2FFf&–&ÆRæÖR"“°¢Ð¢–b‚¶æ÷vâæ†2‡f–WræFF’’°¢f–Â‚%Tä´äõtåõd$”$ÄR"ÂG¶&6WÒöFFÂVæ¶æ÷vâFFf&–&ÆR"G·f–WræFFÒ&Âf–Æ&ÆT†–çB‚’“°¢Ð¢6öç7BFF÷&–v–âÒ÷&–v–ç2ævWB‡f–WræFF“°¢–b‚—4'&”÷&–v–â†FF÷&–v–â’’°¢f–Â‚$”ådÄ”EôDD"ÂG¶&6WÒöFFÂÆ–æUö6†'BFF"G·f–WræFFÒ"×W7B&Râ'&’f&–&ÆR&öGV6VB'’&V7W'&Væ6RÂ6W&–W2÷"6×ÆVÂ'&”†–çB‚’“°¢Ð¢–b‡G—Vöbf–Wrç’ÓÒ'7G&–ær"ÇÂf–Wrç’çG&–Ò‚’ÓÓÒ""’°¢f–Â‚$”ådÄ”Eõd”Ur"ÂG¶&6WÒ÷–Â&Æ–æUö6†'B&WV—&W2’W‡&W76–öâ÷"f–VÆBæÖR7G&–ær"“°¢Ð¢–b‡f–Wrç‚ÓÒfö–BbbG—Vöbf–Wrç‚ÓÒ'7G&–ær"’°¢f–Â‚$”ådÄ”Eõd”Ur"ÂG¶&6WÒ÷†Â&Æ–æUö6†'B‚f–VÆB×W7B&R7G&–ær"“°¢Ð¢ÆWB6W&–W5f#°¢ÆWB&÷5ƒ°¢ÆWB&÷5“°¢–b†FF÷&–v–âÓÓÒ'&V7W'&Væ6R"’°¢6öç7B”7BÒ'6T÷$f–Â‡f–Wrç’ÂG¶&6WÒ÷–“°¢6†V6´W‡&W76–öâ‡”7BÂò¢õõU$Uõò¢òæWr6WB…²'‚%Ò’ÂG¶&6WÒ÷–ÂçVÆÂÂ'’"“°¢6W&–W5f"ÒG¶–C'Õõ÷6W&–W6°¢6öç7B6ö×–BÒ6×òG¶–C'Õõ÷6W&–W6°¢–b„ö&¦V7Bç&÷F÷G—Ræ†4÷vå&÷W'G’æ6ÆÂ‡f&–&ÆW2Â6W&–W5f"’’°¢f–Â‚$EUÄ”4DUõd$”$ÄR"ÂG¶&6WÒö–FÂ7–çF†W6—¦VBf&–&ÆR"G·6W&–W5f'Ò"6öÆÆ–FW2v—F‚âW†—7F–ærf&–&ÆV“°¢Ð¢f&–&ÆW5·6W&–W5f%ÒÒ²G—S¢&'&’"ÂfÇVS¢µÒÓ°¢÷&–v–ç2ç6WB‡6W&–W5f"Â'6W&–W2"“°¢¶æ÷vâæFB‡6W&–W5f"“°¢6ö×WFF–öç5¶6ö×–EÒÒ°¢–C¢6ö×–BÀ¢÷¢&G–æÖ–72ç6W&–W2"À¢–çWG3¢²6÷W&6S¢f–WræFFÂW‡&W76–öã¢f–Wrç’Âf&–&ÆS¢'‚"ÒÀ¢÷WGWG3¢·6W&–W5f%Ð¢Ó°¢&÷5‚Ò'‚#°¢&÷5’Ò'’#°¢ÒVÇ6R°¢6W&–W5f"Òf–WræFF°¢&÷5‚Òf–Wrç‚óò'‚#°¢&÷5’Òf–Wrç“°¢Ð¢6öç7B&÷2Ò²Æ&VÂÂƒ¢&÷5‚Â“¢&÷5’Ó°¢6öç7Bf–Wt&–æF–æw2Ò²FF¢6W&–W5f"Ó°¢6öç7BæöFRÒ°¢–C¢–C"À¢G—S¢&F—7Æ’æÆ–æR"À¢¶–æC¢'f–Wr"À¢Æ&VÂÀ¢&÷2À¢&–æF–æw3¢f–Wt&–æF–æw2À¢ÖV7W&S¢²¶–æC¢'f–Wr"Âf&–çC¢&Æ–æUö6†'B"ÂÆ&VÂÐ¢Ó°¢–b‡f–Wræw&÷WÓÒfö–B’æöFRæw&÷WÒf–Wræw&÷W°¢æöFW2çW6‚†æöFR“°¢&–æF–æw5¶–C%ÒÒf–Wt&–æF–æw3°¢ÒVÇ6R–b‡f–WrçG—RÓÓÒ&ÖWG&–2"’°¢–b‡G—Vöbf–WrçfÇVRÓÒ'7G&–ær"ÇÂf–WrçfÇVRçG&–Ò‚’ÓÓÒ""’°¢f–Â‚$”ådÄ”Eõd”Ur"ÂG¶&6WÒ÷fÇVVÂ&ÖWG&–2&WV—&W2fÇVRW‡&W76–öâ7G&–ær"“°¢Ð¢ÆWBfÇVUf#°¢–b„Äô4ÅôäÔUõEDU$âçFW7B‡f–WrçfÇVR’bb¶æ÷vâæ†2‡f–WrçfÇVR’’°¢fÇVUf"Òf–WrçfÇVS°¢ÒVÇ6R°¢6öç7B7BÒ'6T÷$f–Â‡f–WrçfÇVRÂG¶&6WÒ÷fÇVV“°¢6†V6´W‡&W76–öâ†7BÂò¢õõU$Uõò¢òæWr6WB‚’ÂG¶&6WÒ÷fÇVVÂçVÆÂÂ'fÇVR"“°¢fÇVUf"ÒG¶–C'Õõ÷fÇVV°¢6öç7B6ö×–BÒ6×òG¶–C'Õõ÷fÇVV°¢–b„ö&¦V7Bç&÷F÷G—Ræ†4÷vå&÷W'G’æ6ÆÂ‡f&–&ÆW2ÂfÇVUf"’’°¢f–Â‚$EUÄ”4DUõd$”$ÄR"ÂG¶&6WÒö–FÂ7–çF†W6—¦VBf&–&ÆR"G·fÇVUf'Ò"6öÆÆ–FW2v—F‚âW†—7F–ærf&–&ÆV“°¢Ð¢f&–&ÆW5·fÇVUf%ÒÒ²G—S¢&çVÖ&W""ÂfÇVS¢Ó°¢÷&–v–ç2ç6WB‡fÇVUf"Â&W‡&W76–öâ"“°¢¶æ÷vâæFB‡fÇVUf"“°¢6ö×WFF–öç5¶6ö×–EÒÒ°¢–C¢6ö×–BÀ¢÷¢&G–æÖ–72æW‡&W76–öâ"À¢–çWG3¢²W‡&W76–öã¢f–WrçfÇVRÒÀ¢÷WGWG3¢·fÇVUf%Ð¢Ó°¢Ð¢6öç7B&V6—6–öâÒf–Wrç&V6—6–öâóòC°¢–b‡G—Vöb&V6—6–öâÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR‡&V6—6–öâ’’°¢f–Â‚$”ådÄ”Eõd”Ur"ÂG¶&6WÒ÷&V6—6–öæÂ'&V6—6–öâ×W7B&Rf–æ—FRçVÖ&W""“°¢Ð¢6öç7B&÷2Ò²Æ&VÂÂ&V6—6–öâÓ°¢–b‡f–WrçVæ—BÓÒfö–B’&÷2çVæ—BÒf–WrçVæ—C°¢6öç7Bf–Wt&–æF–æw2Ò²fÇVS¢fÇVUf"Ó°¢6öç7BæöFRÒ°¢–C¢–C"À¢G—S¢&F—7Æ’æÖWG&–2"À¢¶–æC¢'f–Wr"À¢Æ&VÂÀ¢&÷2À¢&–æF–æw3¢f–Wt&–æF–æw2À¢ÖV7W&S¢²¶–æC¢&ÖWG&–2"Âf&–çC¢&ÖWG&–2"ÂÆ&VÂÐ¢Ó°¢–b‡f–Wræw&÷WÓÒfö–B’æöFRæw&÷WÒf–Wræw&÷W°¢æöFW2çW6‚†æöFR“°¢&–æF–æw5¶–C%ÒÒf–Wt&–æF–æw3°¢ÒVÇ6R°¢f–Â‚$”ådÄ”Eõd”UuõE•R"ÂG¶&6WÒ÷G—VÂVç7W÷'FVBf–WrG—R"Gµ7G&–ær‡f–WrçG—R—Ò&“°¢Ð¢Ò“°¢&WGW&â²æöFW2Âf&–&ÆW2Â6ö×WFF–öç2Â&–æF–æw2ÂVFvW3¢µÒÂv&æ–æw2Ó°§Ð¦6öç7B&÷VæC"Ò†â’ÓâÖF‚ç&÷VæB†â¢’ò°¦gVæ7F–öâFôF–væ÷7F–2†6öFS"ÂFƒ"ÂÖW76vRÂ†–çB’°¢&WGW&â²6öFS¢6öFS"Â6WfW&—G“¢&W'&÷""ÂFƒ¢Fƒ"ÂÖW76vRÂââæ†–çBò²†–çBÒ¢·ÒÓ°§Ð¦gVæ7F–öâG–æÖ–4æöFUFõÆææVB‡7V2’°¢6öç7BÖV7W&RÒ°¢ââç7V2æÖV7W&RÀ¢ââç7V2ç6—¦Rò²v–GFƒ¢7V2ç6—¦Rçv–GF‚Â†V–v‡C¢7V2ç6—¦Ræ†V–v‡BÂ6—¦–æs¢&f—†VB"Ò¢·Ð¢Ó°¢&WGW&â°¢–C¢7V2æ–BÀ¢G—S¢7V2çG—RÀ¢¶–æC¢7V2æ¶–æBÀ¢ââç7V2æw&÷Wò²w&÷W¢7V2æw&÷WÒ¢·ÒÀ¢Æö6¶VC¢fÇ6RÀ¢÷&FW#¢7V2æ¶–æBÓÓÒ&6öçG&öÂ"ò¢À¢ÖV7W&RÀ¢&÷3¢7V2ç&÷2À¢&–æF–æw3¢7V2æ&–æF–æw2À¢ââç7V2ç6—¦Rò²f—†VE6—¦S¢7V2ç6—¦RÒ¢·Ð¢Ó°§Ð¦gVæ7F–öâÖV7W&UÆææVB†æöFR’°¢–b†æöFRæf—†VE6—¦R’&WGW&â&öÖ—6Rç&W6öÇfR‡²v–GFƒ¢ÖF‚æ6V–Â†æöFRæf—†VE6—¦Rçv–GF‚’Â†V–v‡C¢ÖF‚æ6V–Â†æöFRæf—†VE6—¦Ræ†V–v‡B’Ò“°¢6öç7B7V2ÒæöFRæÖV7W&S°¢–b‡7V2ç6—¦–ærÓÓÒ&f—†VB"bb7V2çv–GF‚bb7V2æ†V–v‡B’°¢&WGW&â&öÖ—6Rç&W6öÇfR‡²v–GFƒ¢ÖF‚æ6V–Â‡7V2çv–GF‚’Â†V–v‡C¢ÖF‚æ6V–Â‡7V2æ†V–v‡B’Ò“°¢Ð¢&WGW&âÖV7W&TæöFR‡7V2’çF†Vâ‚‡6—¦R’Óâ‡°¢v–GFƒ¢ÖF‚æ6V–Â„ÖF‚æÖ‚ƒÂ6—¦Rçv–GF‚’’À¢†V–v‡C¢ÖF‚æ6V–Â„ÖF‚æÖ‚ƒÂ6—¦Ræ†V–v‡B’¢Ò’“°§Ð¦gVæ7F–öâVFvU&÷2†Æ&VÂÂ&÷WFR’°¢6öç7B&÷2Ò·Ó°¢–b†Æ&VÂ’&÷2æÆ&VÂÒÆ&VÃ°¢–b‡&÷WFR’&÷2ç&÷WFRÒ&÷WFS°¢&WGW&â&÷3°§Ð¦7–æ2gVæ7F–öâ6ö×–ÆT–çFVçB†–çWBÂ÷F–öç2Ò·Ò’°¢6öç7BF÷FÅ7F'BÒFFRææ÷r‚“°¢6öç7BÆ–Ö—G2Ò÷F–öç2æÆ–Ö—G2óò·Ó°¢6öç7B²fÇVRÂ'—FW2ÒÒ'6T–çFVçD–çWB†–çWBÂÆ–Ö—G2“°¢6öç7B–çFVçBÒfÆ–FFT–çFVçB‡fÇVRÂÆ–Ö—G2“°¢–b†÷F–öç2æFö7VÖVçD–BÓÒfö–Bbb”EõEDU$âçFW7B†÷F–öç2æFö7VÖVçD–B’’°¢F‡&÷ræWr–çFVçDW'&÷"†–çfÆ–BFö7VÖVçD–B"G¶÷F–öç2æFö7VÖVçD–GÒ&Â·FôF–væ÷7F–2‚$”ådÄ”EôDô5TÔTåEô”B"Â"öFö7VÖVçD–B"ÂFö7VÖVçD–B×W7BÖF6‚G´”EõEDU$âç6÷W&6WÖ•Ò“°¢Ð¢6öç7B†4G–æÖ–72Ò–çFVçBæ6öçG&öÇ2æÆVæwF‚âÇÂ–çFVçBæ6ö×WFRæÆVæwF‚âÇÂ–çFVçBçf–Ww2æÆVæwF‚â°¢6öç7BG–æÖ–72Ò†4G–æÖ–72òÆ÷vW$G–æÖ–72‡²6öçG&öÇ3¢–çFVçBæ6öçG&öÇ2Â6ö×WFS¢–çFVçBæ6ö×WFRÂf–Ww3¢–çFVçBçf–Ww2ÂÆ–Ö—G2Ò’¢²æöFW3¢µÒÂf&–&ÆW3¢·ÒÂ6ö×WFF–öç3¢·ÒÂv&æ–æw3¢µÒÓ°¢6öç7Bv&æ–æw2Ò²ââæG–æÖ–72çv&æ–æw5Ó°¢6öç7BÆææVBÒµÓ°¢6öç7B6VVäæöFT–G2Òò¢õõU$Uõò¢òæWr6WB‚“°¢6öç7Bw&÷W–G2ÒæWr6WB†–çFVçBæw&÷W2æÖ‚†r’Óâræ–B’“°¢f÷"†6öç7Bröb–çFVçBæw&÷W2’°¢–b‡6VVäæöFT–G2æ†2†ræ–B’’F‡&÷ræWr–çFVçDW'&÷"†w&÷W–B"G¶ræ–GÒ"6öÆÆ–FW2v—F‚æ÷F†W"æöFR–FÂ·FôF–væ÷7F–2‚$”åDTåEôEUÄ”4DUô”B"Âöw&÷W2òG¶ræ–GÖÂw&÷W–B"G¶ræ–GÒ"6öÆÆ–FW2v—F‚æ÷F†W"æöFR–F•Ò“°¢6VVäæöFT–G2æFB†ræ–B“°¢Ð¢f÷"†6öç7Bâöb–çFVçBææöFW2’°¢6öç7Bf—†VBÒâçv–GF‚ÓÒfö–Bbbâæ†V–v‡BÓÒfö–B°¢ÆææVBçW6‚‡°¢–C¢âæ–BÀ¢G—S¢âæ¶–æBÓÓÒ'FW‡B"ò'&–Ö—F—fRçFW‡B"¢'&–Ö—F—fRç&V7B"À¢¶–æC¢&æöFR"À¢ââæâæw&÷Wò²w&÷W¢âæw&÷WÒ¢·ÒÀ¢Æö6¶VC¢âæÆö6¶VBÀ¢ââæâç‚ÓÒfö–Bbbâç’ÓÒfö–Bò²÷6—F–öã¢²ƒ¢âç‚Â“¢âç’ÒÒ¢·ÒÀ¢÷&FW#¢"À¢ÖV7W&S¢°¢¶–æC¢&æöFR"À¢f&–çC¢âæ¶–æBÓÓÒ'FW‡B"ò'FW‡B"¢&6&B"À¢Æ&VÃ¢âæÆ&VÂÀ¢ââæâæFW67&—F–öâò²FW67&—F–öã¢âæFW67&—F–öâÒ¢·ÒÀ¢ââæf—†VBò²v–GFƒ¢âçv–GF‚Â†V–v‡C¢âæ†V–v‡BÂ6—¦–æs¢&f—†VB"Ò¢·Ð¢ÒÀ¢&÷3¢âæ¶–æBÓÓÒ'FW‡B"ò²Æ&VÃ¢âæÆ&VÂÂFW‡C¢âæÆ&VÂÂföçE6—¦S¢BÂÆ–vã¢&ÆVgB"Â&öÆC¢fÇ6RÒ¢²Æ&VÃ¢âæÆ&VÂÂââæâæFW67&—F–öâò²FW67&—F–öã¢âæFW67&—F–öâÒ¢·ÒÒÀ¢&–æF–æw3¢·ÒÀ¢ââæf—†VBò²f—†VE6—¦S¢²v–GFƒ¢âçv–GF‚Â†V–v‡C¢âæ†V–v‡BÒÒ¢²WFõ6—¦S¢G'VRÐ¢Ò“°¢Ð¢f÷"†6öç7BFâöbG–æÖ–72ææöFW2’°¢–b‡6VVäæöFT–G2æ†2†Fâæ–B’’°¢F‡&÷ræWr–çFVçDW'&÷"†G–æÖ–2æöFR–B"G¶Fâæ–GÒ"6öÆÆ–FW2v—F‚âW†—7F–æræöFR÷"w&÷W–FÂ·FôF–væ÷7F–2‚$”åDTåEôEUÄ”4DUô”B"ÂöæöFW2òG¶Fâæ–GÖÂæöFR–B"G¶Fâæ–GÒ"6öÆÆ–FW2v—F‚âW†—7F–æræöFRÂ6öçG&öÂÂf–Wr÷"w&÷W–F•Ò“°¢Ð¢–b†Fâæw&÷Wbbw&÷W–G2æ†2†Fâæw&÷W’’°¢F‡&÷ræWr–çFVçDW'&÷"†æöFR"G¶Fâæ–GÒ"&VfW&Væ6W2Væ¶æ÷vâw&÷W"G¶Fâæw&÷WÒ&Â·FôF–væ÷7F–2‚$”åDTåEôDätÄ”äuõ$Tb"ÂöæöFW2òG¶Fâæ–GÒöw&÷WÂw&÷W"G¶Fâæw&÷WÒ"FöW2æ÷BW†—7F•Ò“°¢Ð¢6VVäæöFT–G2æFB†Fâæ–B“°¢ÆææVBçW6‚†G–æÖ–4æöFUFõÆææVB†Fâ’“°¢Ð¢6öç7BÖV7W&U7F'BÒFFRææ÷r‚“°¢6öç7B6—¦W2Òv—B&öÖ—6RæÆÂ‡ÆææVBæÖ†ÖV7W&UÆææVB’“°¢6öç7B6—¦T'”–BÒò¢õõU$Uõò¢òæWrÖ‚“°¢ÆææVBæf÷$V6‚‚†âÂ’’Óâ6—¦T'”–Bç6WB†âæ–BÂ6—¦W5¶•Ò’“°¢6öç7Bw&÷W6—¦W2Òv—B&öÖ—6RæÆÂ†–çFVçBæw&÷W2æÖ‚†r’ÓâÖV7W&TæöFR‡²¶–æC¢&w&÷W"ÂÆ&VÃ¢ræÆ&VÂÂf&–çC¢&w&÷W"Ò’’“°¢6öç7Bw&÷W6—¦T'”–BÒò¢õõU$Uõò¢òæWrÖ‚“°¢–çFVçBæw&÷W2æf÷$V6‚‚†rÂ’’Óâw&÷W6—¦T'”–Bç6WB†ræ–BÂw&÷W6—¦W5¶•Ò’“°¢6öç7BÖV7W&T×2ÒFFRææ÷r‚’ÒÖV7W&U7F'C°¢6öç7BÆ–÷WE7F'BÒFFRææ÷r‚“°¢6öç7BF—&V7F–öâÒ–çFVçBæÆ–÷WBæF—&V7F–öã°¢6öç7BÆ–÷WDæöFW2ÒÆææVBæÖ‚†â’Óâ‡°¢–C¢âæ–BÀ¢6—¦S¢6—¦T'”–BævWB†âæ–B’À¢ââæâæw&÷Wò²w&÷W¢âæw&÷WÒ¢·ÒÀ¢Æö6¶VC¢âæÆö6¶VBÀ¢ââæâç÷6—F–öâò²÷6—F–öã¢âç÷6—F–öâÒ¢·ÒÀ¢÷&FW#¢âæ÷&FW"À¢¶–æC¢âæ¶–æ@¢Ò’“°¢6öç7BÆ–÷WE&W7VÇBÒv—BÆ–÷WDw&‚‡°¢F—&V7F–öâÀ¢æöFW3¢Æ–÷WDæöFW2À¢w&÷W3¢–çFVçBæw&÷W2æÖ‚†r’Óâ‡²–C¢ræ–BÂÆ&VÃ¢ræÆ&VÂÂââærç&VçBò²&VçC¢rç&VçBÒ¢·ÒÒ’’À¢VFvW3¢–çFVçBæVFvW2æÖ‚†R’Óâ‡²–C¢Ræ–BÂg&öÓ¢Ræg&öÒÂFó¢RçFòÒ’’À¢ââæ–çFVçBæÆ–÷WBææöFTvÓÒfö–BÇÂ–çFVçBæÆ–÷WBæw&÷WvÓÒfö–Bò²76–æs¢²ââæ–çFVçBæÆ–÷WBææöFTvÓÒfö–Bò²æöFS¢–çFVçBæÆ–÷WBææöFTvÒ¢·ÒÂââæ–çFVçBæÆ–÷WBæw&÷WvÓÒfö–Bò²w&÷W¢–çFVçBæÆ–÷WBæw&÷WvÒ¢·ÒÒÒ¢·ÒÀ¢6öÇVÖç3¢–çFVçBæÆ–÷WBæ6öÇVÖç0¢Ò“°¢f÷"†6öç7Bröb–çFVçBæw&÷W2’°¢6öç7B&V7BÒÆ–÷WE&W7VÇBæw&÷W5¶ræ–EÓ°¢–b‚&V7B’6öçF–çVS°¢6öç7BÆ&VÅ6—¦RÒw&÷W6—¦T'”–BævWB†ræ–B“°¢&V7Bçv–GF‚ÒÖF‚æÖ‚‡&V7Bçv–GF‚ÂÆ&VÅ6—¦Rçv–GF‚²#B“°¢&V7Bæ†V–v‡BÒÖF‚æÖ‚‡&V7Bæ†V–v‡BÂÆ&VÅ6—¦Ræ†V–v‡B²‚“°¢Ð¢v&æ–æw2çW6‚‚ââæÆ–÷WE&W7VÇBçv&æ–æw2“°¢6öç7BÆ–÷WD×2ÒFFRææ÷r‚’ÒÆ–÷WE7F'C°¢6öç7B&÷WFU7F'BÒFFRææ÷r‚“°¢6öç7B&÷WFTæöFW2ÒÆææVBæÖ‚†â’Óâ‡²–C¢âæ–BÂ&V7C¢Æ–÷WE&W7VÇBææöFW5¶âæ–EÒÂââæâæw&÷Wò²w&÷W¢âæw&÷WÒ¢·ÒÒ’’æf–ÇFW"‚†â’Óâ&ööÆVâ†âç&V7B’’æÖ‚†â’Óâ‡²–C¢âæ–BÂ&V7C¢²ƒ¢âç&V7Bç‚Â“¢âç&V7Bç’Âv–GFƒ¢âç&V7Bçv–GF‚Â†V–v‡C¢âç&V7Bæ†V–v‡BÒÂââæâæw&÷Wò²w&÷W¢âæw&÷WÒ¢·ÒÒ’“°¢6öç7B&÷WFU&W7VÇBÒ&÷WFTVFvW2‡°¢æöFW3¢&÷WFTæöFW2À¢VFvW3¢–çFVçBæVFvW2æÖ‚†R’Óâ‡°¢–C¢Ræ–BÀ¢6÷W&6S¢²æöFT–C¢Ræg&öÒÂ÷'D–C¢&÷WB"ÒÀ¢F&vWC¢²æöFT–C¢RçFòÂ÷'D–C¢&–â"ÒÀ¢¶–æC¢Ræ¶–æ@¢Ò’’À¢6ÆV&æ6S¢‚À¢w&÷W–G3¢–çFVçBæw&÷W2æÖ‚†r’Óâræ–B¢Ò“°¢v&æ–æw2çW6‚‚ââç&÷WFU&W7VÇBçv&æ–æw2“°¢6öç7B&÷WFT×2ÒFFRææ÷r‚’Ò&÷WFU7F'C°¢6öç7BFö4–BÒ÷F–öç2æFö7VÖVçD–BóòFö2ÒG´ÖF‚ç&æFöÒ‚’çFõ7G&–ærƒ3b’ç6Æ–6Rƒ"Â"—Ö°¢6öç7Bæ÷rÒ÷F–öç2ææ÷róò‚ò¢õõU$Uõò¢òæWrFFR‚’’çFô•4õ7G&–ær‚“°¢6öç7BFö2Ò7&VFTV×G”Fö7VÖVçB†–çFVçBçF—FÆRÂFö4–B“°¢Fö2æÖWFFFÒ²7&VFVDC¢æ÷rÂWFFVDC¢æ÷rÂââæ–çFVçBæFW67&—F–öâò²FW67&—F–öã¢–çFVçBæFW67&—F–öâÒ¢·ÒÓ°¢Fö2çF†VÖRÒ²&W6WC¢–çFVçBçF†VÖRÂ÷fW'&–FW3¢·ÒÓ°¢f÷"†6öç7Bröb–çFVçBæw&÷W2’°¢6öç7B&V7BÒÆ–÷WE&W7VÇBæw&÷W5¶ræ–EÓ°¢–b‚&V7B’6öçF–çVS°¢6öç7BæöFRÒ°¢–C¢ræ–BÀ¢G—S¢'&–Ö—F—fRæw&÷W"À¢6ö×öæVçEfW'6–öã¢À¢&VçD–C¢çVÆÂÀ¢G&ç6f÷&Ó¢²ƒ¢&÷VæC"‡&V7Bç‚’Â“¢&÷VæC"‡&V7Bç’’Âv–GFƒ¢&÷VæC"„ÖF‚æÖ‚ƒÂ&V7Bçv–GF‚’’Â†V–v‡C¢&÷VæC"„ÖF‚æÖ‚ƒÂ&V7Bæ†V–v‡B’’Â&÷FF–öã¢ÒÀ¢£¢À¢Æö6¶VC¢fÇ6RÀ¢†–FFVã¢fÇ6RÀ¢&÷3¢²Æ&VÃ¢ræÆ&VÂÒÀ¢7G–ÆS¢·ÒÀ¢&–æF–æw3¢·ÒÀ¢6÷W&6T–G3¢µÐ¢Ó°¢Fö2ææöFW5¶æöFRæ–EÒÒæöFS°¢Ð¢f÷"†6öç7BâöbÆææVB’°¢6öç7B&V7BÒÆ–÷WE&W7VÇBææöFW5¶âæ–EÓ°¢–b‚&V7B’6öçF–çVS°¢6öç7BæöFRÒ°¢–C¢âæ–BÀ¢G—S¢âçG—RÀ¢6ö×öæVçEfW'6–öã¢À¢&VçD–C¢çVÆÂÀ¢G&ç6f÷&Ó¢²ƒ¢&÷VæC"‡&V7Bç‚’Â“¢&÷VæC"‡&V7Bç’’Âv–GFƒ¢&÷VæC"„ÖF‚æÖ‚ƒÂ&V7Bçv–GF‚’’Â†V–v‡C¢&÷VæC"„ÖF‚æÖ‚ƒÂ&V7Bæ†V–v‡B’’Â&÷FF–öã¢ÒÀ¢£¢À¢Æö6¶VC¢âæÆö6¶VBÀ¢†–FFVã¢fÇ6RÀ¢&÷3¢âç&÷2À¢7G–ÆS¢âæWFõ6—¦Rò²WFõ6—¦S¢G'VRÒ¢·ÒÀ¢&–æF–æw3¢âæ&–æF–æw2À¢6÷W&6T–G3¢µÐ¢Ó°¢Fö2ææöFW5¶æöFRæ–EÒÒæöFS°¢Ð¢f÷"†6öç7BRöb–çFVçBæVFvW2’°¢6öç7B&÷WFVBÒ&÷WFU&W7VÇBæVFvW5¶Ræ–EÓ°¢ÆWB&÷WFU&÷°¢–b‡&÷WFVBbb&÷WFVBçö–çG2æÆVæwF‚ãÒ"’°¢&÷WFU&÷Ò°¢ö–çG3¢&÷WFVBçö–çG2æÖ‚‡’Óâ·&÷VæC"‡ç‚’Â&÷VæC"‡ç’•Ò’À¢6÷W&6U6–FS¢&÷WFVBç6÷W&6U6–FRÀ¢F&vWE6–FS¢&÷WFVBçF&vWE6–FRÀ¢&÷WFVC¢&÷WFVBç&÷WFV@¢Ó°¢Ð¢6öç7BVFvRÒ°¢–C¢Ræ–BÀ¢6÷W&6S¢²æöFT–C¢Ræg&öÒÂ÷'D–C¢&÷WB"ÒÀ¢F&vWC¢²æöFT–C¢RçFòÂ÷'D–C¢&–â"ÒÀ¢¶–æC¢Ræ¶–æBÓÓÒ&FF"ò&FF"¢'f—7VÂ"À¢&÷3¢VFvU&÷2†RæÆ&VÂÂ&÷WFU&÷¢Ó°¢Fö2æVFvW5¶VFvRæ–EÒÒVFvS°¢Ð¢Fö2çf&–&ÆW2ÒG–æÖ–72çf&–&ÆW3°¢Fö2æ6ö×WFF–öç2ÒG–æÖ–72æ6ö×WFF–öç3°¢–b„ö&¦V7Bæ¶W—2†Fö2æ6ö×WFF–öç2’æÆVæwF‚â’°¢6öç7B&V6ö×WFVBÒ&V6ö×WFTFö7VÖVçB†Fö2Â²'VFvWD×3¢&S2Ò“°¢6öç7BW''2Òö&¦V7BæVçG&–W2‡&V6ö×WFVBæW'&÷'2“°¢–b†W''2æÆVæwF‚’°¢6öç7BF–væ÷7F–72ÒW''2æÖ‚…¶6–BÂÖW76vUÒ’ÓâFôF–væ÷7F–2‚$4ôÕUDUôU%$õ""Âö6ö×WFRòG¶6–GÖÂÖW76vRÂ$6†V6²W‡&W76–öç2Â6öçG&öÂ&ævW2æB—FW&F–öâ÷6×ÆRÆ–Ö—G2â"’“°¢F‡&÷ræWr–çFVçDW'&÷"†–æ—F–Â6ö×WFF–öâf–ÆVC¢G¶W''5³Õ³×ÖÂF–væ÷7F–72Â$4ôÕUDUôU%$õ""“°¢Ð¢Fö2çf&–&ÆW2Ò&V6ö×WFVBæFö7VÖVçBçf&–&ÆW3°¢Ð¢6öç7BfÆ–FF–öã"ÒfÆ–FFTFö7VÖVçB†Fö2“°¢–b‚fÆ–FF–öã"çfÆ–B’°¢6öç7BF–væ÷7F–72ÒfÆ–FF–öã"æW'&÷'2æÖ‚†—77VR’ÓâFôF–væ÷7F–2‚%$5ô”ådÄ”B"Â—77VRçF‚Â—77VRæÖW76vR’“°¢F‡&÷ræWr–çFVçDW'&÷"†6ö×–ÆVBFö7VÖVçBf–ÆVB$5fÆ–FF–öã¢G·fÆ–FF–öã"æW'&÷'5³ÒæÖW76vWÖÂF–væ÷7F–72Â%$5ô”ådÄ”B"“°¢Ð¢6öç7B7FG2Ò°¢–çWD'—FW3¢'—FW2À¢G6ÄæöFW3¢–çFVçBææöFW2æÆVæwF‚À¢G6ÄVFvW3¢–çFVçBæVFvW2æÆVæwF‚À¢G6Äw&÷W3¢–çFVçBæw&÷W2æÆVæwF‚À¢æöFT6÷VçC¢ö&¦V7Bæ¶W—2†Fö2ææöFW2’æÆVæwF‚À¢VFvT6÷VçC¢ö&¦V7Bæ¶W—2†Fö2æVFvW2’æÆVæwF‚À¢w&÷W6÷VçC¢–çFVçBæw&÷W2æÆVæwF‚À¢6öçG&öÄ6÷VçC¢G–æÖ–72ææöFW2æf–ÇFW"‚†â’Óââæ¶–æBÓÓÒ&6öçG&öÂ"’æÆVæwF‚À¢f–Wt6÷VçC¢G–æÖ–72ææöFW2æf–ÇFW"‚†â’Óââæ¶–æBÓÓÒ'f–Wr"’æÆVæwF‚À¢f&–&ÆT6÷VçC¢ö&¦V7Bæ¶W—2†Fö2çf&–&ÆW2’æÆVæwF‚À¢6ö×WFF–öä6÷VçC¢ö&¦V7Bæ¶W—2†Fö2æ6ö×WFF–öç2’æÆVæwF‚À¢ÖV7W&T×2À¢Æ–÷WD×2À¢&÷WFT×2À¢F÷FÄ×3¢FFRææ÷r‚’ÒF÷FÅ7F'BÀ¢F—&V7F–öà¢Ó°¢&WGW&â²Fö7VÖVçC¢Fö2Âv&æ–æw2Â7FG2Ó°§Ð¦6öç7B$T4•UôäÔU2Ò²&æVÇ6öå÷6–VvVÂ"Â&w&F–VçEöFW66VçB"Â&fÆ÷v6†'B%Ó°¦gVæ7F–öâW‡æE&V6—R†æÖS"Â&×2Ò·Ò’°¢6öç7Bf–Ã"Ò‡Fƒ"ÂÖW76vR’Óâ°¢F‡&÷ræWr–çFVçDW'&÷"†ÖW76vRÂ·²6öFS¢%$T4•Uõ$ÔUDU""Â6WfW&—G“¢&W'&÷""ÂFƒ¢Fƒ"ÂÖW76vRÂ†–çC¢%W6R7W÷'FVB&V6—RæB&ÖWFW'2v—F†–âF†RFö7VÖVçFVB&ævW2â"ÕÒ“°¢Ó°¢–b‚$T4•UôäÔU2æ–æ6ÇVFW2†æÖS"’’&WGW&âf–Ã"‚"÷&V6—R"Â%Væ¶æ÷vâ&V6—R"“°¢–b‚&×2ÇÂG—Vöb&×2ÓÒ&ö&¦V7B"ÇÂ'&’æ—4'&’‡&×2’’&WGW&âf–Ã"‚"÷&ÖWFW'2"Â$W‡V7FVBâö&¦V7B"“°¢6öç7BÒ&×3°¢–b†æÖS"ÓÓÒ&æVÇ6öå÷6–VvVÂ"’°¢6öç7B&ævW2Ò°¢&WF¢³Â‚Â2ãRÂãÂ.kN[›2ë.((%ÒÀ¢&WF¢²ÓRÂRÂÓãRÂãÂ.iiÎxèrë.((%ÒÀ¢&WF#¢²ÓRÂRÂÂãÂ.i».xèrë.(("%ÒÀ¢FV6“¢³ãRÂ2ÂãbÂãRÂ.ŠXxòë²%Ð¢Ó°¢f÷"†6öç7B¶W’öbö&¦V7Bæ¶W—2‡’’–b‚†¶W’–â&ævW2’bb¶W’ÓÒ'66Væ&–ò"’&WGW&âf–Ã"‚"÷&ÖWFW'2ò"²¶W’Â%Væ¶æ÷vâ&ÖWFW""“°¢6öç7B66Væ&–òÒç66Væ&–òóò&&6VÆ–æR#°¢–b‡G—Vöb66Væ&–òÓÒ'7G&–ær"ÇÂ²&&6VÆ–æR"Â'6†÷'E÷W"Â'&ÆÆVÅ÷W"Â&7W'fGW&U÷W%Òæ–æ6ÇVFW2‡66Væ&–ò’’&WGW&âf–Ã"‚"÷&ÖWFW'2÷66Væ&–ò"Â%Vç7W÷'FVB66Væ&–ò"“°¢6öç7B6öçG&öÇ2Òö&¦V7BæVçG&–W2‡&ævW2’æÖ‚…¶–C"Â¶Ö–âÂÖ‚Â–æ—F–ÂÂ7FWÂÆ&VÅÕÒ’Óâ°¢ÆWBfÇVRÒ¶–C%Òóò–æ—F–Ã°¢–b‡G—VöbfÇVRÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR‡fÇVR’’&WGW&âf–Ã"‚"÷&ÖWFW'2ò"²–C"Â$W‡V7FVBf–æ—FRçVÖ&W""“°¢–b‡66Væ&–òÓÓÒ'6†÷'E÷W"bb–C"ÓÓÒ&&WF"ÇÂ66Væ&–òÓÓÒ'&ÆÆVÅ÷W"bb–C"ÓÓÒ&&WF"ÇÂ66Væ&–òÓÓÒ&7W'fGW&U÷W"bb–C"ÓÓÒ&&WF""’fÇVR³Ò°¢–b‡fÇVRÂÖ–âÇÂfÇVRâÖ‚’&WGW&âf–Ã"‚"÷&ÖWFW'2ò"²–C"Â%fÇVR÷WG6–FR7W÷'FVB&ævR"“°¢&WGW&â²–C¢–C"ÂG—S¢'6Æ–FW""ÂÆ&VÂÂÖ–âÂÖ‚Â7FWÂFVfVÇC¢fÇVRÓ°¢Ò“°¢6öç7BW‡&W76–öâÒ&&WF²&WF¢ƒÖW‡‚ÖFV6’§B’’ò†FV6’§B’²&WF"¢‚ƒÖW‡‚ÖFV6’§B’’ò†FV6’§B’ÖW‡‚ÖFV6’§B’’#°¢&WGW&â°¢fW'6–öã¢À¢F—FÆS¢$æVÇ6öî(	56–VvVÂX~ŠëîiKny¸®xè~i».{«ò"À¢F†VÖS¢&Ö—7B"À¢Æ–÷WC¢²F—&V7F–öã¢&F6†&ö&B"Â6öÇVÖç3¢BÒÀ¢6öçG&öÇ2À¢6ö×WFS¢°¢²–C¢&7W'fR"ÂG—S¢'6×ÆR"Âf&–&ÆS¢'B"ÂW‡&W76–öâÂFöÖ–ã¢³ò"Â3ÒÂ6×ÆW3¢#ÒÀ¢²–C¢'“""ÂG—S¢&W‡&W76–öâ"Â&–æC¢²C¢"ÒÂW‡&W76–öâÒÀ¢²–C¢'“"ÂG—S¢&W‡&W76–öâ"Â&–æC¢²C¢ÒÂW‡&W76–öâÒÀ¢²–C¢'7&VB"ÂG—S¢&W‡&W76–öâ"ÂW‡&W76–öã¢"‡“×“"’£"Ð¢ÒÀ¢f–Ww3¢°¢²–C¢'––VÆEö7W'fR"ÂG—S¢&Æ–æUö6†'B"ÂÆ&VÃ¢.iKny¸®xèr‚R’+riÉþ™™ûÈŽ[›NûÈ’"ÂFF¢&7W'fR"Âƒ¢'‚"Â“¢'’"ÒÀ¢²–C¢'Gvõ÷–V""ÂG—S¢&ÖWG&–2"ÂÆ&VÃ¢#%’"ÂfÇVS¢'“""Â&V6—6–öã¢2ÂVæ—C¢"R"ÒÀ¢²–C¢'FVå÷–V""ÂG—S¢&ÖWG&–2"ÂÆ&VÃ¢#’"ÂfÇVS¢'“"Â&V6—6–öã¢2ÂVæ—C¢"R"ÒÀ¢²–C¢'FW&Õ÷7&VB"ÂG—S¢&ÖWG&–2"ÂÆ&VÃ¢#’(‰"%’"ÂfÇVS¢'7&VB"Â&V6—6–öã¢"ÂVæ—C¢&'"Ð¢Ð¢Ó°¢Ð¢–b†æÖS"ÓÓÒ&w&F–VçEöFW66VçB"’°¢–b„ö&¦V7Bæ¶W—2‡’æÆVæwF‚’&WGW&âf–Ã"‚"÷&ÖWFW'2"Â%F†—2&V6—R66WG2æò&ÖWFW'2"“°¢&WGW&â°¢fW'6–öã¢À¢F—FÆS¢.j*þ[ªnKˆ¾™˜ÞZéîš¨Â"À¢Æ–÷WC¢²F—&V7F–öã¢&F6†&ö&B"ÒÀ¢6öçG&öÇ3¢°¢²–C¢&Ç""ÂG—S¢'6Æ–FW""ÂÆ&VÃ¢.ZÚnKšxèr"ÂÖ–ã¢ãÂÖƒ¢ã"Â7FW¢ãÂFVfVÇC¢ãÒÀ¢²–C¢'ƒ"ÂG—S¢'6Æ–FW""ÂÆ&VÃ¢.X‰ÞZx¾KØÞ{Úâ"ÂÖ–ã¢ÓRÂÖƒ¢RÂ7FW¢ãÂFVfVÇC¢"ÒÀ¢²–C¢'7FW2"ÂG—S¢'6Æ–FW""ÂÆ&VÃ¢.‹úÞKº>jÊi["ÂÖ–ã¢ÂÖƒ¢SÂ7FW¢ÂFVfVÇC¢Ð¢ÒÀ¢6ö×WFS¢·²–C¢'G&¦V7F÷'’"ÂG—S¢'&V7W'&Væ6R"Â–æ—F–Ã¢'ƒ"ÂWFFS¢'‚Ò"¢Ç"¢‚"Â—FW&F–öç3¢'7FW2"ÕÒÀ¢f–Ww3¢°¢²–C¢&7W'fR"ÂG—S¢&gVæ7F–öå÷Æ÷B"ÂÆ&VÃ¢&b‡‚“×Œ+""ÂW‡&W76–öã¢'…ã""ÂFöÖ–ã¢²ÓRÂUÒÂ÷fW&Æ“¢'G&¦V7F÷'’"ÒÀ¢²–C¢&f–æÂ"ÂG—S¢&ÖWG&–2"ÂÆ&VÃ¢.iÈ{¸ŽhÙþZK"ÂfÇVS¢&Æ7B‡G&¦V7F÷'’•ã""Â&V6—6–öã¢2Ð¢Ð¢Ó°¢Ð¢–b„ö&¦V7Bæ¶W—2‡’æÆVæwF‚’&WGW&âf–Ã"‚"÷&ÖWFW'2"Â%F†—2&V6—R66WG2æò&ÖWFW'2"“°¢&WGW&â°¢fW'6–öã¢À¢F—FÆS¢.[z^KÙÎkXzˆ²"À¢Æ–÷WC¢²F—&V7F–öã¢$Å""ÒÀ¢æöFW3¢·²–C¢'7F'B"ÂÆ&VÃ¢.[ÈZx²"ÒÂ²–C¢'&ö6W72"ÂÆ&VÃ¢.ZHNyb"ÒÂ²–C¢&f–æ—6‚"ÂÆ&VÃ¢.ZèÎh‰"ÕÒÀ¢VFvW3¢·²g&öÓ¢'7F'B"ÂFó¢'&ö6W72"ÒÂ²g&öÓ¢'&ö6W72"ÂFó¢&f–æ—6‚"ÕÐ¢Ó°§Ð¦gVæ7F–öâ7G"‡bÂfÆÆ&6²’°¢&WGW&âG—VöbbÓÓÒ'7G&–ær"òb¢fÆÆ&6³°§Ð¦gVæ7F–öâçVÒ‡bÂfÆÆ&6²’°¢&WGW&âG—VöbbÓÓÒ&çVÖ&W""bbçVÖ&W"æ—4f–æ—FR‡b’òb¢fÆÆ&6³°§Ð¦6öç7BfÆ–FF–öä÷F–öç2Ò²vWE÷'G2Ó°¦6öç7B4åd5õDôôÅ2Ò°¢°¢æÖS¢&6çf5ö7&VFR"À¢FW67&—F–öã¢$7&VFRæWr&—gVÆWB6çf2Fö7VÖVçBâ&WGW&ç2—G26æöæ–6ÂFö7VÖVçD–BÂ&Wf—6–öâæB7VvvW7FVB&W6VçFF–öââ"À¢&ÖWFW'3¢°¢G—S¢&ö&¦V7B"À¢FF—F–öæÅ&÷W'F–W3¢fÇ6RÀ¢&WV—&VC¢²'F—FÆR%ÒÀ¢&÷W'F–W3¢°¢F—FÆS¢²G—S¢'7G&–ær"ÂÖ–äÆVæwFƒ¢ÂÖ„ÆVæwFƒ¢S"ÒÀ¢Fö7VÖVçC¢²G—S¢²'7G&–ær"Â&ö&¦V7B%ÒÂFW67&—F–öã¢$÷F–öæÂ$5”ÔÂô¥4ôâFW‡B÷"ö&¦V7BFò–æ—F–Æ—¦Rg&öÒ"ÒÀ¢&W6VçFF–öã¢²VçVÓ¢²&–æÆ–æR"Â'v÷&·76R%ÒÂFW67&—F–öã¢%7VvvW7FVB&W6VçFF–öã²W6W"&VfW&Væ6RÇv—2v–ç2"Ð¢Ð¢ÒÀ¢÷WGWE66†VÖ¢²G—S¢&ö&¦V7B"Â&WV—&VC¢²&ö²%ÒÂ&÷W'F–W3¢²ö³¢²G—S¢&&ööÆVâ"ÒÂFF¢·ÒÂW'&÷#¢²G—S¢&ö&¦V7B"ÒÒÒÀ¢7–æ2W†V7WFR†&w2Â7G‚’°¢6öç7BF—FÆS"Ò7G"†&w2çF—FÆRÂ%VçF—FÆVB6çf2"“°¢ÆWBFö3°¢–b†&w2æFö7VÖVçBÓÒfö–B’°¢6öç7B&rÒG—Vöb&w2æFö7VÖVçBÓÓÒ'7G&–ær"ò&w2æFö7VÖVçB¢6æöæ–6Ä§6öâ†&w2æFö7VÖVçB“°¢6öç7B'6VBÒ'6TæEfÆ–FFT–×÷'B‡&rÂfÆ–FF–öä÷F–öç2“°¢Fö2Ò&V6ö×WFTFö7VÖVçB‡'6VBæFö7VÖVçB’æFö7VÖVçC°¢Fö2æ–BÒ7&VFTV×G”Fö7VÖVçB‡F—FÆS"’æ–C°¢Fö2çF—FÆRÒF—FÆS#°¢Fö2ç&Wf—6–öâÒ°¢ÒVÇ6R°¢Fö2Ò7&VFTV×G”Fö7VÖVçB‡F—FÆS"“°¢Ð¢6öç7BW†—7F–ærÒ7G‚æVæv–æRç&VE7–æ2†Fö2æ–B“°¢–b†W†—7F–ær’F‡&÷ræWr6çf5FööÄW'&÷"‚$”Eô4ôÄÄ•4”ôâ"ÂFö7VÖVçB"G¶Fö2æ–GÒ"Ç&VG’W†—7G6ÂfÇ6RÂ²Fö7VÖVçD–C¢Fö2æ–BÒ“°¢v—B7G‚æVæv–æRçWD–æ—F–Â†Fö2“°¢&WGW&â²–C¢Fö2æ–BÂ&Wf—6–öã¢Fö2ç&Wf—6–öâÂ&W6VçFF–öã¢&w2ç&W6VçFF–öâÓÓÒ&–æÆ–æR"ò&–æÆ–æR"¢'v÷&·76R"ÂF—FÆS¢Fö2çF—FÆRÓ°¢Ð¢ÒÀ¢°¢æÖS¢&6çf5÷&VB"À¢FW67&—F–öã¢%&VBFö7VÖVçB6æ6†÷BÂ7VÖÖ'’÷"6VÆV7FVBæöFW2â72W‡V7FVE&Wf—6–öâg&öÒF†R6öçFW‡BVçfVÆ÷Rv†VâæÇ—¦–ær6VÆV7F–öâFòFWFV7B6†ævW2â&VfW"7VÖÖ'’f÷"W‡ÆæF–öç2æBæöFW2v—F‚æöFT–G2f÷"Æö6ÂæÇ—6—2âæWvÇ’7&VFVB–æÆ–æR6çf2—2Ç&VG’&VæFW&VC²Fòæ÷B&VBF†RgVÆÂ6æ6†÷B§W7BFòF—7Æ’—BâæWfW"&W&öGV6RF†R6æ6†÷B–âF†Rf–æÂç7vW"â"À¢&ÖWFW'3¢°¢G—S¢&ö&¦V7B"À¢FF—F–öæÅ&÷W'F–W3¢fÇ6RÀ¢&WV—&VC¢²&–B"Â'66÷R%ÒÀ¢&÷W'F–W3¢°¢–C¢²G—S¢'7G&–ær"ÂGFW&ã¢%å´Õ¦×£Ó•òÕ×³Ã#‡ÒB"ÒÀ¢66÷S¢²VçVÓ¢²'7VÖÖ'’"Â'6æ6†÷B"Â&æöFW2%ÒÒÀ¢æöFT–G3¢²G—S¢&'&’"Â—FV×3¢²G—S¢'7G&–ær"ÒÂÖ„—FV×3¢SBÒÀ¢W‡V7FVE&Wf—6–öã¢²G—S¢&–çFVvW""ÂÖ–æ–×VÓ¢ÒÀ¢–æ6ÇVFTÆ–÷WC¢²G—S¢&&ööÆVâ"Ð¢Ð¢ÒÀ¢÷WGWE66†VÖ¢²G—S¢&ö&¦V7B"Â&WV—&VC¢²&ö²%ÒÂ&÷W'F–W3¢²ö³¢²G—S¢&&ööÆVâ"ÒÂFF¢·ÒÂW'&÷#¢²G—S¢&ö&¦V7B"ÒÒÒÀ¢7–æ2W†V7WFR†&w2Â7G‚’°¢f"ö#°¢6öç7B–C"Ò7G"†&w2æ–BÂ""“°¢6†V6´Fö7VÖVçD66W72†7G‚Â–C"“°¢6öç7BFö2Òv—B7G‚æVæv–æRç&VB†–C"ÂvVçC¢G¶7G‚ç6W76–öä–GÖ“°¢–b‡G—Vöb&w2æW‡V7FVE&Wf—6–öâÓÓÒ&çVÖ&W""bb&w2æW‡V7FVE&Wf—6–öâÓÒFö2ç&Wf—6–öâ¢F‡&÷ræWr6çf5FööÄW'&÷"‚%$Ud•4”ôåô4„ätTB"Â$Fö7VÖVçB6†ævVBâ&Vg&W6‚F†R6VÆV7F–öâ&Vf÷&RæÇ—6—2â"ÂfÇ6RÂ²&Wf—6–öã¢Fö2ç&Wf—6–öâÒ“°¢6öç7B66÷S"Ò7G"†&w2ç66÷RÂ'7VÖÖ'’"“°¢–b‡66÷S"ÓÓÒ'6æ6†÷B"’&WGW&â²&Wf—6–öã¢Fö2ç&Wf—6–öâÂ6æ6†÷C¢Fö2Ó°¢6öç7B–æ6ÇVFTÆ–÷WBÒ&w2æ–æ6ÇVFTÆ–÷WBÓÒfÇ6S°¢6öç7BæöFW2Ò66÷S"ÓÓÒ&æöFW2"òö&¦V7BçfÇVW2†Fö2ææöFW2’æf–ÇFW"‚†â’Óâ&w2ææöFT–G2ÇÂ&w2ææöFT–G2æ–æ6ÇVFW2†âæ–B’’¢ö&¦V7BçfÇVW2†Fö2ææöFW2“°¢&WGW&â°¢&Wf—6–öã¢Fö2ç&Wf—6–öâÀ¢F—FÆS¢Fö2çF—FÆRÀ¢7VÖÖ'“¢°¢æöFT6÷VçC¢ö&¦V7Bæ¶W—2†Fö2ææöFW2’æÆVæwF‚À¢VFvT6÷VçC¢ö&¦V7Bæ¶W—2†Fö2æVFvW2’æÆVæwF‚À¢f&–&ÆT6÷VçC¢ö&¦V7Bæ¶W—2†Fö2çf&–&ÆW2’æÆVæwF‚À¢6ö×WFF–öä6÷VçC¢ö&¦V7Bæ¶W—2†Fö2æ6ö×WFF–öç2’æÆVæwF‚À¢ææ÷FF–öä6÷VçC¢ö&¦V7Bæ¶W—2†Fö2æææ÷FF–öç2’æÆVæwF‚À¢F†VÖS¢Fö2çF†VÖRç&W6WBÀ¢&W6VçFF–öå7VvvW7F–öã¢‚…ö"ÒFö2æÖWFFFæFW67&—F–öâ’ÓÒçVÆÂòfö–B¢ö"æ–æ6ÇVFW2‚&–æÆ–æR"’’ò&–æÆ–æR"¢'v÷&·76R"À¢æöFW3¢æöFW2ç6Æ–6RƒÂS’æÖ‚†â’Óâ‡°¢–C¢âæ–BÀ¢G—S¢âçG—RÀ¢Æ&VÃ¢7VÖÖ&—¦TæöFR†â’À¢ââæ–æ6ÇVFTÆ–÷WBò²G&ç6f÷&Ó¢âçG&ç6f÷&ÒÒ¢·ÒÀ¢&–æF–æw3¢âæ&–æF–æw2À¢Æö6¶VC¢âæÆö6¶VBÀ¢†–FFVã¢âæ†–FFVà¢Ò’’À¢G'Væ6FVC¢æöFW2æÆVæwF‚âS ¢Ð¢Ó°¢Ð¢ÒÀ¢°¢æÖS¢&6çf5÷F6‚"À¢FW67&—F–öã¢$Ç’$d3c“"7V'6WB÷W&F–öç2v—F‚÷F–Ö—7F–2&Wf—6–öâ6†V6²â6Vç6—F—fRvVçBVF—G2&WGW&âv†÷7BVF—B&Wf–Wrf÷"W6W"&÷fÂâ"À¢&ÖWFW'3¢°¢G—S¢&ö&¦V7B"À¢FF—F–öæÅ&÷W'F–W3¢fÇ6RÀ¢&WV—&VC¢²&–B"Â&&6U&Wf—6–öâ"Â&÷W&F–öç2%ÒÀ¢&÷W'F–W3¢°¢–C¢²G—S¢'7G&–ær"ÂGFW&ã¢%å´Õ¦×£Ó•òÕ×³Ã#‡ÒB"ÒÀ¢&6U&Wf—6–öã¢²G—S¢&–çFVvW""ÂÖ–æ–×VÓ¢ÒÀ¢÷W&F–öç3¢²G—S¢&'&’"ÂÖ–ä—FV×3¢ÂÖ„—FV×3¢VS2Â—FV×3¢²G—S¢&ö&¦V7B"ÒÒÀ¢&V6öã¢²G—S¢'7G&–ær"ÂÖ„ÆVæwFƒ¢S2Ð¢Ð¢ÒÀ¢÷WGWE66†VÖ¢²G—S¢&ö&¦V7B"Â&WV—&VC¢²&ö²%ÒÂ&÷W'F–W3¢²ö³¢²G—S¢&&ööÆVâ"ÒÂFF¢·ÒÂW'&÷#¢²G—S¢&ö&¦V7B"ÒÒÒÀ¢7–æ2W†V7WFR†&w2Â7G‚’°¢6öç7B–C"Ò7G"†&w2æ–BÂ""“°¢6†V6´Fö7VÖVçD66W72†7G‚Â–C"“°¢6öç7B&W7VÇBÒv—B7G‚æVæv–æRæ6öÖÖ—EG&ç67F–öâ‡°¢Fö7VÖVçD–C¢–C"À¢&6U&Wf—6–öã¢çVÒ†&w2æ&6U&Wf—6–öâÂ’À¢7F÷$–C¢vVçC¢G¶7G‚ç6W76–öä–GÖÀ¢÷&–v–ã¢&vVçB"À¢÷W&F–öç3¢&w2æ÷W&F–öç2óòµÐ¢Ò“°¢–b‡&W7VÇBç7FGW2ÓÓÒ&6öÖÖ—GFVB"’&WGW&â²7FGW3¢&6öÖÖ—GFVB"Â&Wf—6–öã¢&W7VÇBç&Wf—6–öâÂG&ç67F–öä–C¢&W7VÇBçG&ç67F–öä–BÓ°¢–b‡&W7VÇBç7FGW2ÓÓÒ'VæF–ær"’&WGW&â²7FGW3¢'VæF–ær"Â&Wf–Wt–C¢&W7VÇBç&Wf–Wt–BÂ&6U&Wf—6–öã¢&W7VÇBæ&6U&Wf—6–öâÂ&V6öã¢&W7VÇBç&Wf–Wrç&V6öâÂv†÷7C¢&W7VÇBç&Wf–Wræv†÷7BÓ°¢–b‡&W7VÇBç7FGW2ÓÓÒ&6öæfÆ–7B"’&WGW&â²7FGW3¢&6öæfÆ–7B"ÂW‡V7FVE&Wf—6–öã¢&W7VÇBæW‡V7FVE&Wf—6–öâÂ7GVÅ&Wf—6–öã¢&W7VÇBæ7GVÅ&Wf—6–öâÂ7VÖÖ'“¢&W7VÇBç7VÖÖ'’Â&WG'–&ÆS¢G'VRÓ°¢F‡&÷ræWr6çf5FööÄW'&÷"‡&W7VÇBæ6öFRÂ&W7VÇBæÖW76vRÂfÇ6R“°¢Ð¢ÒÀ¢°¢æÖS¢&6çf5÷6VÆV7B"À¢FW67&—F–öã¢%6WBF†R7W'&VçB6VÆV7F–öâf÷"Fö7VÖVçBæB&WGW&â—G2&Wf—6–öââ"À¢&ÖWFW'3¢°¢G—S¢&ö&¦V7B"À¢FF—F–öæÅ&÷W'F–W3¢fÇ6RÀ¢&WV—&VC¢²&–B"Â&æöFT–G2%ÒÀ¢&÷W'F–W3¢°¢–C¢²G—S¢'7G&–ær"ÂGFW&ã¢%å´Õ¦×£Ó•òÕ×³Ã#‡ÒB"ÒÀ¢æöFT–G3¢²G—S¢&'&’"Â—FV×3¢²G—S¢'7G&–ær"ÒÂÖ„—FV×3¢SBÐ¢Ð¢ÒÀ¢÷WGWE66†VÖ¢²G—S¢&ö&¦V7B"Â&WV—&VC¢²&ö²%ÒÂ&÷W'F–W3¢²ö³¢²G—S¢&&ööÆVâ"ÒÂFF¢·ÒÂW'&÷#¢²G—S¢&ö&¦V7B"ÒÒÒÀ¢7–æ2W†V7WFR†&w2Â7G‚’°¢6öç7B–C"Ò7G"†&w2æ–BÂ""“°¢6†V6´Fö7VÖVçD66W72†7G‚Â–C"“°¢6öç7BFö2Òv—B7G‚æVæv–æRç&VB†–C"ÂvVçC¢G¶7G‚ç6W76–öä–GÖ“°¢6öç7B–G2Ò&w2ææöFT–G2óòµÓ°¢f÷"†6öç7Bæ–Böb–G2’–b‚Fö2ææöFW5¶æ–EÒ’F‡&÷ræWr6çf5FööÄW'&÷"‚$äôDUôäõEôdõTäB"ÂæöFR"G¶æ–GÒ"FöW2æ÷BW†—7FÂfÇ6RÂ²æöFT–C¢æ–BÒ“°¢7G‚ç6VÆV7F–öâç6WB†–C"Â²ââæ–G5Ò“°¢7G‚ç6VÆV7F–öå&Wf—6–öâç6WB†–C"ÂFö2ç&Wf—6–öâ“°¢6öç7BWfVçG2Ò7G‚æVæv–æRævWDWfVçG2†–C"“°¢7G‚ç6VÆV7F–öä7W'6÷"ç6WB†–C"ÂWfVçG2ææW‡D7W'6÷"“°¢&WGW&â²6VÆV7F–öã¢²ââæ–G5ÒÂ&Wf—6–öã¢Fö2ç&Wf—6–öâÓ°¢Ð¢ÒÀ¢°¢æÖS¢&6çf5övWE÷6VÆV7F–öâ"À¢FW67&—F–öã¢%&VB6VÆV7FVBö&¦V7G2ÇW2öæRÖ†÷&÷VæF'’&VÆF–öç2Âf&–&ÆW2Âææ÷FF–öç2æB6÷W&6W2&÷VæBFòF†R7W'&VçB&Wf—6–öââ"À¢&ÖWFW'3¢²G—S¢&ö&¦V7B"ÂFF—F–öæÅ&÷W'F–W3¢fÇ6RÂ&WV—&VC¢²&–B%ÒÂ&÷W'F–W3¢²–C¢²G—S¢'7G&–ær"ÒÒÒÀ¢÷WGWE66†VÖ¢²G—S¢&ö&¦V7B"Â&WV—&VC¢²&ö²%ÒÂ&÷W'F–W3¢²ö³¢²G—S¢&&ööÆVâ"ÒÂFF¢·ÒÂW'&÷#¢²G—S¢&ö&¦V7B"ÒÒÒÀ¢7–æ2W†V7WFR†&w2Â7G‚’°¢6öç7B–C"Ò7G"†&w2æ–BÂ""“°¢6†V6´Fö7VÖVçD66W72†7G‚Â–C"“°¢6öç7BFö2Òv—B7G‚æVæv–æRç&VB†–C"ÂvVçC¢G¶7G‚ç6W76–öä–GÖ“°¢6öç7B6VÆV7FVD–G2Ò7G‚ç6VÆV7F–öâævWB†–C"’óòµÓ°¢6öç7B6VÂÒæWr6WB‡6VÆV7FVD–G2“°¢6öç7BæöFW2Òö&¦V7Bæg&öÔVçG&–W2‡6VÆV7FVD–G2æÖ‚†æ–B’Óâ¶æ–BÂFö2ææöFW5¶æ–EÕÒ’æf–ÇFW"‚†VçG'’’Óâ&ööÆVâ†VçG'•³Ò’’“°¢6öç7BVFvW2Òö&¦V7BçfÇVW2†Fö2æVFvW2’æf–ÇFW"‚†R’Óâ6VÂæ†2†Rç6÷W&6RææöFT–B’ÇÂ6VÂæ†2†RçF&vWBææöFT–B’“°¢6öç7Bf$æÖW2ÒæWr6WB„ö&¦V7BçfÇVW2†æöFW2’æfÆDÖ‚†â’Óâö&¦V7BçfÇVW2†âæ&–æF–æw2’æÖ‚‡b’Óâbç7Æ—B‚"â"•³Ò’’“°¢6öç7B6ö×WFF–öç2Òö&¦V7BçfÇVW2†Fö2æ6ö×WFF–öç2’æf–ÇFW"‚†2’Óâ2æ÷WGWG2ç6öÖR‚†ò’Óâf$æÖW2æ†2†ò’’“°¢f÷"†6öç7B2öb6ö×WFF–öç2’f÷"†6öç7BFWöbö&¦V7Bæ¶W—2†2æ–çWG2’’–b‡G—Vöb2æ–çWG5¶FWÒÓÓÒ'7G&–ær"bbFö2çf&–&ÆW5¶2æ–çWG5¶FWÕÒ’f$æÖW2æFB†2æ–çWG5¶FWÒ“°¢6öç7Bf&–&ÆW2Òö&¦V7Bæg&öÔVçG&–W2…²ââçf$æÖW5Òæf–ÇFW"‚‡b’ÓâFö2çf&–&ÆW5·eÒ’æÖ‚‡b’Óâ·bÂFö2çf&–&ÆW5·eÕÒ’“°¢6öç7Bææ÷FF–öç2Òö&¦V7BçfÇVW2†Fö2æææ÷FF–öç2’æf–ÇFW"‚†’ÓâçF&vWD–Bbb6VÂæ†2†çF&vWD–B’“°¢6öç7B6÷W&6T–G2ÒæWr6WB„ö&¦V7BçfÇVW2†æöFW2’æfÆDÖ‚†â’Óââç6÷W&6T–G2’“°¢6öç7B6÷W&6W2Òö&¦V7Bæg&öÔVçG&–W2„ö&¦V7BæVçG&–W2†Fö2ç6÷W&6W2’æf–ÇFW"‚…¶µÒ’Óâ6÷W&6T–G2æ†2†²’’“°¢6öç7B7W'6÷"Ò7G‚ç6VÆV7F–öä7W'6÷"ævWB†–C"’óò°¢6öç7B6–æ6RÒ7G‚æVæv–æRævWDWfVçG2†–C"Â7W'6÷"Â“°¢6öç7B6VÆV7F–öå&Wf—6–öâÒ7G‚ç6VÆV7F–öå&Wf—6–öâævWB†–C"’óòFö2ç&Wf—6–öã°¢&WGW&â°¢6VÆV7FVD–G2À¢&Wf—6–öã¢Fö2ç&Wf—6–öâÀ¢6VÆV7F–öå&Wf—6–öâÀ¢7FÆS¢Fö2ç&Wf—6–öâÓÒ6VÆV7F–öå&Wf—6–öâÀ¢6†ævW56–æ6U6VÆV7F–öã¢6–æ6RæWfVçG2æÖ‚†R’Óâ‡²WfVçD–C¢RæWfVçD–BÂ&Wf—6–öã¢Rç&Wf—6–öâÂ7F÷#¢Ræ7F÷"Â¶–æC¢Ræ¶–æBÂ–ÆöC¢Rç–ÆöBÒ’’À¢6öçFW‡C¢²æöFW2ÂVFvW2Âf&–&ÆW2Â6ö×WFF–öç2Âææ÷FF–öç2Â6÷W&6W2Â&÷VæF'”6÷VçC¢VFvW2æf–ÇFW"‚†R’Óâ‡6VÂæ†2†Rç6÷W&6RææöFT–B’bb6VÂæ†2†RçF&vWBææöFT–B’’’æÆVæwF‚Ð¢Ó°¢Ð¢ÒÀ¢°¢æÖS¢&6çf5övWEöWfVçG2"À¢FW67&—F–öã¢%&VBGW&&ÆR&Wf—6–öâö7F÷"WfVçG2W6–ær7W'6÷"âG&ç6–VçBö–çFW"æBæ–ÖF–öâg&ÖW2&RæWfW"VÖ—GFVBâ"À¢&ÖWFW'3¢°¢G—S¢&ö&¦V7B"À¢FF—F–öæÅ&÷W'F–W3¢fÇ6RÀ¢&WV—&VC¢²&–B%ÒÀ¢&÷W'F–W3¢°¢–C¢²G—S¢'7G&–ær"ÒÀ¢7W'6÷#¢²G—S¢&–çFVvW""ÂÖ–æ–×VÓ¢ÒÀ¢Æ–Ö—C¢²G—S¢&–çFVvW""ÂÖ–æ–×VÓ¢ÂÖ†–×VÓ¢SÐ¢Ð¢ÒÀ¢÷WGWE66†VÖ¢²G—S¢&ö&¦V7B"Â&WV—&VC¢²&ö²%ÒÂ&÷W'F–W3¢²ö³¢²G—S¢&&ööÆVâ"ÒÂFF¢·ÒÂW'&÷#¢²G—S¢&ö&¦V7B"ÒÒÒÀ¢7–æ2W†V7WFR†&w2Â7G‚’°¢6öç7B–C"Ò7G"†&w2æ–BÂ""“°¢6†V6´Fö7VÖVçD66W72†7G‚Â–C"“°¢6öç7B²WfVçG2ÂæW‡D7W'6÷"ÒÒ7G‚æVæv–æRævWDWfVçG2†–C"ÂçVÒ†&w2æ7W'6÷"Â’ÂçVÒ†&w2æÆ–Ö—BÂ’“°¢&WGW&â²WfVçG2ÂæW‡D7W'6÷"Ó°¢Ð¢ÒÀ¢°¢æÖS¢&6çf5öW‡÷'B"À¢FW67&—F–öã¢$W‡÷'B6æöæ–6Â”ÔÂÂ¥4ôâÂ‡VÖâ×&VF&ÆRÖ&¶F÷vâ÷"â76WB6²f÷"Fö7VÖVçB÷"6VÆV7F–öââ"À¢&ÖWFW'3¢°¢G—S¢&ö&¦V7B"À¢FF—F–öæÅ&÷W'F–W3¢fÇ6RÀ¢&WV—&VC¢²&–B"Â&f÷&ÖB%ÒÀ¢&÷W'F–W3¢°¢–C¢²G—S¢'7G&–ær"ÒÀ¢f÷&ÖC¢²VçVÓ¢²'–ÖÂ"Â&§6öâ"Â&Ö&¶F÷vâ"Â'&6çf2%ÒÒÀ¢66÷S¢²VçVÓ¢²&Fö7VÖVçB"Â'6VÆV7F–öâ"Â&6öçFW‡B%ÒÂFW67&—F–öã¢$FVfVÇC¢Fö7VÖVçB"Ð¢Ð¢ÒÀ¢÷WGWE66†VÖ¢²G—S¢&ö&¦V7B"Â&WV—&VC¢²&ö²%ÒÂ&÷W'F–W3¢²ö³¢²G—S¢&&ööÆVâ"ÒÂFF¢·ÒÂW'&÷#¢²G—S¢&ö&¦V7B"ÒÒÒÀ¢7–æ2W†V7WFR†&w2Â7G‚’°¢6öç7B–C"Ò7G"†&w2æ–BÂ""“°¢6†V6´Fö7VÖVçD66W72†7G‚Â–C"“°¢6öç7BFö2Òv—B7G‚æVæv–æRç&VB†–C"ÂvVçC¢G¶7G‚ç6W76–öä–GÖ“°¢6öç7B66÷S"Ò&w2ç66÷RÓÓÒ'6VÆV7F–öâ"ÇÂ&w2ç66÷RÓÓÒ&6öçFW‡B"ò&w2ç66÷R¢&Fö7VÖVçB#°¢6öç7B–ÆöBÒ'V–ÆD6Æ—&ö&E–ÆöB†Fö2Â66÷S"Â7G‚ç6VÆV7F–öâævWB†–C"’óòµÒ“°¢6öç7Bf÷&ÖC"Ò7G"†&w2æf÷&ÖBÂ'–ÖÂ"“°¢–b†f÷&ÖC"ÓÓÒ'–ÖÂ"’&WGW&â²f÷&ÖC¢f÷&ÖC"Â66÷S¢66÷S"ÂFW‡C¢6W&–Æ—¦U–ÖÂ‡–ÆöBæFö7VÖVçB’Â&÷VæF'”VFvW3¢–ÆöBæ&÷VæF'”VFvW2Ó°¢–b†f÷&ÖC"ÓÓÒ&§6öâ"’&WGW&â²f÷&ÖC¢f÷&ÖC"Â66÷S¢66÷S"ÂFW‡C¢6æöæ–6Ä§6öâ‡–ÆöBæFö7VÖVçB’Â&÷VæF'”VFvW3¢–ÆöBæ&÷VæF'”VFvW2Ó°¢–b†f÷&ÖC"ÓÓÒ&Ö&¶F÷vâ"’&WGW&â²f÷&ÖC¢f÷&ÖC"Â66÷S¢66÷S"ÂFW‡C¢–ÆöE²'FW‡B÷Æ–â%ÒÂÖ–ÖT7W7FöÓ¢4åd5ôÔ”ÔRÂ&÷VæF'”VFvW3¢–ÆöBæ&÷VæF'”VFvW2Ó°¢6öç7B'—FW2Òv—B6µ&6çf2‡–ÆöBæFö7VÖVçBÂµÒ“°¢&WGW&â²f÷&ÖC¢'&6çf2"Â66÷S¢66÷S"Â76WE&VfW&Væ6S¢76WG2òG¶–C'Òç&6çf6Â'—FTÆVæwFƒ¢'—FW2æ'—FTÆVæwF‚Âæ÷FS¢%¤•76WB6²'—FW2f–Æ&ÆRg&öÒF†RÆö6Â'&–FvR"Ó°¢Ð¢ÒÀ¢°¢æÖS¢&6çf5ö–×÷'B"À¢FW67&—F–öã¢%fÆ–FFRæB–×÷'B$5”ÔÂô¥4ôâ÷"6ö×ÆWFR&—gVÆWB6†&RÆ–æ²6öçF–æ–ær5$55Eƒ¢â72F†RW†7BÆ–æ²2FW‡Bv—F†÷WBfWF6†–ær—BâFVfVÇB7&VFW2æWrFö7VÖVçB”C²W‡Æ–6—BÖW&vR&öGV6W2W6W"×&Wf–WvVB&Wf–Wrâ"À¢&ÖWFW'3¢°¢G—S¢&ö&¦V7B"À¢FF—F–öæÅ&÷W'F–W3¢fÇ6RÀ¢&WV—&VC¢²'FW‡B%ÒÀ¢&÷W'F–W3¢°¢FW‡C¢²G—S¢'7G&–ær"ÂÖ–äÆVæwFƒ¢ÒÀ¢ÖöFS¢²VçVÓ¢²&æWr"Â&ÖW&vR%ÒÂFW67&—F–öã¢$FVfVÇC¢æWr"ÒÀ¢F&vWD–C¢²G—S¢'7G&–ær"ÂFW67&—F–öã¢%&WV—&VBv†VâÖöFSÖÖW&vR"Ð¢Ð¢ÒÀ¢÷WGWE66†VÖ¢²G—S¢&ö&¦V7B"Â&WV—&VC¢²&ö²%ÒÂ&÷W'F–W3¢²ö³¢²G—S¢&&ööÆVâ"ÒÂFF¢·ÒÂW'&÷#¢²G—S¢&ö&¦V7B"ÒÒÒÀ¢7–æ2W†V7WFR†&w2Â7G‚’°¢6öç7BFW‡C"Ò7G"†&w2çFW‡BÂ""“°¢6öç7B²Fö7VÖVçBÂÆ–VBÒÒ'6TæEfÆ–FFT–×÷'B‡FW‡C"ÂfÆ–FF–öä÷F–öç2“°¢6öç7B&V6ö×WFVBÒ&V6ö×WFTFö7VÖVçB†Fö7VÖVçB’æFö7VÖVçC°¢6öç7BÖöFRÒ7G"†&w2æÖöFRÂ&æWr"“°¢–b†ÖöFRÓÓÒ&ÖW&vR"’°¢6öç7BF&vWD–BÒ7G"†&w2çF&vWD–BÂ""“°¢–b‚F&vWD–B’&WGW&â²7FGW3¢'&Wf–Wr"Â–C¢çVÆÂÂFW‡C¢6W&–Æ—¦U–ÖÂ‡&V6ö×WFVB’ÂÆ–VBÂæ÷FS¢$W‡Æ–6—BÖW&vR&WV—&W2F&vWD–C²æòFö7VÖVçBv2w&—GFVâ"Ó°¢6†V6´Fö7VÖVçD66W72†7G‚ÂF&vWD–B“°¢6öç7BF&vWBÒv—B7G‚æVæv–æRç&VB‡F&vWD–BÂvVçC¢G¶7G‚ç6W76–öä–GÖ“°¢6öç7B&VÖVBÒ&VÖFö7VÖVçD–G2‡&V6ö×WFVBÂ²æWtFö7VÖVçD–C¢F&vWD–BÒ“°¢6öç7B÷2ÒµÓ°¢f÷"†6öç7B¶²ÂeÒöbö&¦V7BæVçG&–W2‡&VÖVBææöFW2’’÷2çW6‚‡²÷¢&FB"ÂFƒ¢öæöFW2òG¶·ÖÂfÇVS¢bÒ“°¢f÷"†6öç7B¶²ÂeÒöbö&¦V7BæVçG&–W2‡&VÖVBæVFvW2’’÷2çW6‚‡²÷¢&FB"ÂFƒ¢öVFvW2òG¶·ÖÂfÇVS¢bÒ“°¢f÷"†6öç7B¶²ÂeÒöbö&¦V7BæVçG&–W2‡&VÖVBçf&–&ÆW2’’÷2çW6‚‡²÷¢&FB"ÂFƒ¢÷f&–&ÆW2òG¶·ÖÂfÇVS¢bÒ“°¢f÷"†6öç7B¶²ÂeÒöbö&¦V7BæVçG&–W2‡&VÖVBæ6ö×WFF–öç2’’÷2çW6‚‡²÷¢&FB"ÂFƒ¢ö6ö×WFF–öç2òG¶·ÖÂfÇVS¢bÒ“°¢f÷"†6öç7B¶²ÂeÒöbö&¦V7BæVçG&–W2‡&VÖVBç6÷W&6W2’’÷2çW6‚‡²÷¢&FB"ÂFƒ¢÷6÷W&6W2òG¶·ÖÂfÇVS¢bÒ“°¢6öç7B&W7VÇBÒv—B7G‚æVæv–æRæ6öÖÖ—EG&ç67F–öâ‡²Fö7VÖVçD–C¢F&vWD–BÂ&6U&Wf—6–öã¢F&vWBç&Wf—6–öâÂ7F÷$–C¢vVçC¢G¶7G‚ç6W76–öä–GÖÂ÷&–v–ã¢&vVçB"Â÷W&F–öç3¢÷2Ò“°¢–b‡&W7VÇBç7FGW2ÓÓÒ'VæF–ær"’&WGW&â²7FGW3¢'VæF–ær"Â&Wf–Wt–C¢&W7VÇBç&Wf–Wt–BÂ&6U&Wf—6–öã¢&W7VÇBæ&6U&Wf—6–öâÂ&V6öã¢&W7VÇBç&Wf–Wrç&V6öâÓ°¢–b‡&W7VÇBç7FGW2ÓÓÒ&6öæfÆ–7B"’&WGW&â²7FGW3¢&6öæfÆ–7B"ÂW‡V7FVE&Wf—6–öã¢&W7VÇBæW‡V7FVE&Wf—6–öâÂ7GVÅ&Wf—6–öã¢&W7VÇBæ7GVÅ&Wf—6–öâÂ7VÖÖ'“¢&W7VÇBç7VÖÖ'’Â&WG'–&ÆS¢G'VRÓ°¢&WGW&â²7FGW3¢&W7VÇBç7FGW2Â&Wf—6–öã¢&W7VÇBç7FGW2ÓÓÒ&6öÖÖ—GFVB"ò&W7VÇBç&Wf—6–öâ¢fö–BÓ°¢Ð¢6öç7Bg&W6‚Ò&VÖFö7VÖVçD–G2‡&V6ö×WFVB“°¢v—B7G‚æVæv–æRçWD–æ—F–Â†g&W6‚“°¢&WGW&â²7FGW3¢&7&VFVB"Â–C¢g&W6‚æ–BÂF—FÆS¢g&W6‚çF—FÆRÂ&Wf—6–öã¢g&W6‚ç&Wf—6–öâÂ&W6VçFF–öã¢&–æÆ–æR"ÂÆ–VBÓ°¢Ð¢ÒÀ¢°¢æÖS¢&6çf5ö7&VFUö–çFVçB"À¢FW67&—F–öã¢t7&VFR6çf2–âöæR6ÆÂâ7&VFRv—F‚F†R&WVW7FVBF—FÆRæBÆ&VÇ2–âF†R6ÖR6ÆÂv†Vâ÷76–&ÆRâgFW"7V66W76gVÂ7&VF–öâF†R–æÆ–æR†÷7B&VæFW'2WFöÖF–6ÆÇ’âf÷"÷&F–æ'’7&VF–öâÂ&W7öæBF—&V7FÇ’v—F†÷WB&VGVæFçB&VG2Â6†VÆÂ6öÖÖæG2÷"67&VVç6†÷G2âfW&–g’gW'F†W"v†VâF†RW6W"&WVW7G2f—7VÂfW&–f–6F–öâ÷"âW'&÷"ö67W'2âW6R&W6VçFF–öâ–æÆ–æRv†VâF†RW6W"vçG2â–çFW&7F—fRf—7VÂ–âF†R6öçfW'6F–öâÂ÷"v÷&·76Rf÷"7FæFÆöæRv÷&·76RâF†R†÷7B&VæFW'2F†R7G'V7GW&VB'F–f7B&WGW&æVB'’F†RFööÂâæWfW"wVW72÷"–çfVçBU$Ç2÷"V6†òF†R&rFööÂ&W7VÇBâf÷"æVÇ6öî(	56–VvVÂ6ÆÂ6çf5ö7&VFUö–çFVçBv—F‚W†7FÇ’²'&V6—R#¢&æVÇ6öå÷6–VvVÂ"Â'&ÖWFW'2#§²'66Væ&–ò#¢&&6VÆ–æR'ÒÂ'&W6VçFF–öâ#¢&–æÆ–æR'Òâæò6†VÆÂ6öÖÖæG2÷"6÷W&6R–ç7V7F–öâ&RæVVFVBâ÷F†W"&V6—W2&Rw&F–VçEöFW66VçBæBfÆ÷v6†'B†f—†VBF‡&VRæöFW2’âf÷"7W7FöÒF–w&×272²&–çFVçB#¢ÄE4Âö&¦V7B÷"”ÔÂ7G&–æsâÂ'&W6VçFF–öâ#¢&–æÆ–æR'Ò–ç7FVBöb&V6—RâFòæ÷B6öÖ&–æR–çFVçBæB&V6—RârÀ¢&ÖWFW'3¢°¢G—S¢&ö&¦V7B"À¢FF—F–öæÅ&÷W'F–W3¢fÇ6RÀ¢öæTöc¢·²&WV—&VC¢²&–çFVçB%ÒÂæ÷C¢²&WV—&VC¢²'&V6—R%ÒÒÒÂ²&WV—&VC¢²'&V6—R%ÒÂæ÷C¢²&WV—&VC¢²&–çFVçB%ÒÒÕÒÀ¢&÷W'F–W3¢°¢&V6—S¢²VçVÓ¢²&æVÇ6öå÷6–VvVÂ"Â&w&F–VçEöFW66VçB"Â&fÆ÷v6†'B%ÒÒÀ¢&ÖWFW'3¢²G—S¢&ö&¦V7B"ÒÀ¢F—FÆS¢²G—S¢'7G&–ær"ÂÖ–äÆVæwFƒ¢ÂÖ„ÆVæwFƒ¢S"ÂFW67&—F–öã¢$÷F–öæÂFö7VÖVçBF—FÆR÷fW'&–FR"ÒÀ¢Æ&VÇ3¢²G—S¢&ö&¦V7B"ÂFF—F–öæÅ&÷W'F–W3¢²G—S¢'7G&–ær"ÂÖ–äÆVæwFƒ¢ÂÖ„ÆVæwFƒ¢#SbÒÂFW67&—F–öã¢$÷F–öæÂÆ&VÇ2¶W–VB'’6öçG&öÂ÷"f–Wr–B"ÒÀ¢–çFVçC¢²G—S¢²'7G&–ær"Â&ö&¦V7B%ÒÂFW67&—F–öã¢$–çFVçBE4Â”ÔÂ÷"¥4ôâFW‡B†÷"ö&¦V7B’"ÒÀ¢&W6VçFF–öã¢²VçVÓ¢²&–æÆ–æR"Â'v÷&·76R%ÒÂFW67&—F–öã¢%7VvvW7FVB&W6VçFF–öã²W6W"&VfW&Væ6RÇv—2v–ç2"Ð¢Ð¢ÒÀ¢÷WGWE66†VÖ¢²G—S¢&ö&¦V7B"Â&WV—&VC¢²&ö²%ÒÂ&÷W'F–W3¢²ö³¢²G—S¢&&ööÆVâ"ÒÂFF¢·ÒÂW'&÷#¢²G—S¢&ö&¦V7B"ÒÒÒÀ¢7–æ2W†V7WFR†&w2Â7G‚’°¢ÆWB6ö×–ÆVC°¢G'’°¢6öç7B–çFVçBÒ&w2ç&V6—RòW‡æE&V6—R†&w2ç&V6—RÂ&w2ç&ÖWFW'2óò·Ò’¢&w2æ–çFVçC°¢–b†&w2çF—FÆRÓÒfö–BÇÂ&w2æÆ&VÇ2ÓÒfö–B’°¢–b‡G—Vöb–çFVçBÓÓÒ'7G&–ær"’F‡&÷ræWr6çf5FööÄW'&÷"‚$”ådÄ”Eô$u2"Â%F—FÆRæBÆ&VÂ÷fW'&–FW2&WV—&Râ–çFVçBö&¦V7B÷"&V6—R"ÂfÇ6R“°¢6öç7BVF—F&ÆRÒ7G'V7GW&VD6ÆöæR†–çFVçB“°¢–b‡G—Vöb&w2çF—FÆRÓÓÒ'7G&–ær"’VF—F&ÆRçF—FÆRÒ&w2çF—FÆS°¢6öç7BÆ&VÇ2Ò&w2æÆ&VÇ2óò·Ó°¢6öç7B—FV×3"Ò²ââæVF—F&ÆRæ6öçG&öÇ2óòµÒÂââæVF—F&ÆRçf–Ww2óòµÕÓ°¢f÷"†6öç7B¶–C"ÂÆ&VÅÒöbö&¦V7BæVçG&–W2†Æ&VÇ2’’°¢6öç7B—FVÒÒ—FV×3"æf–æB‚‡‚’Óâ‚æ–BÓÓÒ–C"“°¢–b‚—FVÒ’F‡&÷ræWr6çf5FööÄW'&÷"‚$”ådÄ”Eô$u2"Â%Væ¶æ÷vâÆ&VÂ–C¢"²–C"ÂfÇ6R“°¢—FVÒæÆ&VÂÒÆ&VÃ°¢Ð¢6ö×–ÆVBÒv—B6ö×–ÆT–çFVçB†VF—F&ÆRÂ²æ÷s¢‚ò¢õõU$Uõò¢òæWrFFR‚’’çFô•4õ7G&–ær‚’Ò“°¢ÒVÇ6R°¢6ö×–ÆVBÒv—B6ö×–ÆT–çFVçB†–çFVçBÂ²æ÷s¢‚ò¢õõU$Uõò¢òæWrFFR‚’’çFô•4õ7G&–ær‚’Ò“°¢Ð¢Ò6F6‚†R’°¢–b†R–ç7Fæ6Vöb–çFVçDW'&÷"’°¢F‡&÷ræWr6çf5FööÄW'&÷"†Ræ6öFRÂRæÖW76vRÂfÇ6RÂ²F–væ÷7F–73¢RæF–væ÷7F–72Ò“°¢Ð¢F‡&÷rS°¢Ð¢6öç7BFö2Ò6ö×–ÆVBæFö7VÖVçC°¢6öç7BW†—7F–ærÒ7G‚æVæv–æRç&VE7–æ2†Fö2æ–B“°¢–b†W†—7F–ær’F‡&÷ræWr6çf5FööÄW'&÷"‚$”Eô4ôÄÄ•4”ôâ"ÂFö7VÖVçB"G¶Fö2æ–GÒ"Ç&VG’W†—7G6ÂfÇ6RÂ²Fö7VÖVçD–C¢Fö2æ–BÒ“°¢v—B7G‚æVæv–æRçWD–æ—F–Â†Fö2“°¢&WGW&â°¢–C¢Fö2æ–BÀ¢&Wf—6–öã¢Fö2ç&Wf—6–öâÀ¢F—FÆS¢Fö2çF—FÆRÀ¢&W6VçFF–öã¢&w2ç&W6VçFF–öâÓÓÒ&–æÆ–æR"ò&–æÆ–æR"¢'v÷&·76R"À¢v&æ–æw3¢6ö×–ÆVBçv&æ–æw2À¢7FG3¢6ö×–ÆVBç7FG0¢Ó°¢Ð¢Ð¥Ó°¦6öç7B§bÒæWr§c##‡²ÆÄW'&÷'3¢G'VRÂ7G&–7C¢fÇ6RÂfÆ–FFTf÷&ÖG3¢fÇ6RÒ“°¦6öç7BfÆ–FF÷'2ÒæWrÖ„4åd5õDôôÅ2æÖ‚‡B’Óâ·BææÖRÂ§bæ6ö×–ÆR‡Bç&ÖWFW'2•Ò’“°¦gVæ7F–öâvWD6çf5FööÂ†æÖS"’°¢&WGW&â4åd5õDôôÅ2æf–æB‚‡B’ÓâBææÖRÓÓÒæÖS"“°§Ð¦7–æ2gVæ7F–öâ6ÆÄ6çf5FööÂ†æÖS"Â&w2Â7G‚’°¢f"ö#°¢6öç7BFööÂÒvWD6çf5FööÂ†æÖS"“°¢–b‚FööÂ’&WGW&â²ö³¢fÇ6RÂW'&÷#¢²6öFS¢%Tä´äõtåõDôôÂ"ÂÖW76vS¢Væ¶æ÷vâ6çf2FööÂ"G¶æÖS'Ò&Â&WG'–&ÆS¢fÇ6RÒÓ°¢6öç7BfÆ–FF÷"ÒfÆ–FF÷'2ævWB†æÖS"“°¢–b‚fÆ–FF÷"†&w2’’°¢6öç7BFWF–ÂÒ…ö"ÒfÆ–FF÷"æW'&÷'2’ÓÒçVÆÂòfö–B¢ö"æf–ÇFW"‚†R’ÓâRæ¶W—v÷&BÓÒ&öæTöb"bbRæ¶W—v÷&BÓÒ&æ÷B"’æÖ‚†R’ÓâG¶Ræ–ç7Fæ6UF‚ÇÂ"ò'ÒG¶RæÖW76vWÒG¶Ræ¶W—v÷&BÓÓÒ&FF—F–öæÅ&÷W'F–W2"ò¢Gµ7G&–ær†Rç&×2æFF—F–öæÅ&÷W'G’—Ö¢"'Ö’æ¦ö–â‚#²"“°¢6öç7B†–çBÒæÖS"ÓÓÒ&6çf5ö7&VFUö–çFVçB"òrW6RW†7FÇ’²'&V6—R#¢&æVÇ6öå÷6–VvVÂ"Â'&ÖWFW'2#§²'66Væ&–ò#¢&&6VÆ–æR'ÒÂ'&W6VçFF–öâ#¢&–æÆ–æR'Ò÷"&÷f–FR–çFVçBÆöæRv—F‚÷F–öæÂ&W6VçFF–öââr¢"#°¢&WGW&â²ö³¢fÇ6RÂW'&÷#¢²6öFS¢$”ådÄ”Eô$u2"ÂÖW76vS¢†FWF–ÂÇÂ%&÷f–FRV—F†W"&V6—R÷"–çFVçBÂæWfW"&÷F‚â"’²†–çBÂ&WG'–&ÆS¢fÇ6RÒÓ°¢Ð¢G'’°¢6öç7BfÇVRÒv—BFööÂæW†V7WFR†&w2Â7G‚“°¢&WGW&â²ö³¢G'VRÂFF¢¥4ôâç'6R„¥4ôâç7G&–æv–g’‡fÇVR’’Ó°¢Ò6F6‚†R’°¢–b†R–ç7Fæ6Vöb6çf5FööÄW'&÷"’&WGW&â²ö³¢fÇ6RÂW'&÷#¢RçFô¥4ôâ‚’Ó°¢&WGW&â²ö³¢fÇ6RÂW'&÷#¢²6öFS¢%DôôÅôU„T5UD”ôåôU%$õ""ÂÖW76vS¢RæÖW76vRÂ&WG'–&ÆS¢G'VRÒÓ°¢Ð§Ð¦6öç7B4åd5õDôôÅõ44„TÔõdU%4”ôâÒ'&V6—R×c#°¦gVæ7F–öâ&Vv—7FW$6çf5&÷WFR†6öææV7F–öâÂVæv–æRÂ'&–FvUW&ÂÂ'&–FvUFö¶VâÂ6W76–öç3"Â6öçFW‡G2’°¢6öç7B§6öâÒ†FFÂ7FGW2Ò#’Óâ&W7öç6Ræ§6öâ†FFÂ²7FGW2Â†VFW'3¢²$66†RÔ6öçG&öÂ#¢&æò×7F÷&R"ÒÒ“°¢7–æ2gVæ7F–öâ'&–FvR‡Fƒ"Â&öG’’°¢6öç7B&W7öç6RÒv—BfWF6‚†æWrU$Â‡Fƒ"Â'&–FvUW&Â’Â°¢ÖWF†öC¢&öG’ÓÓÒfö–Bò$tUB"¢%õ5B"À¢†VFW'3¢²WF†÷&—¦F–öã¢&V&W"G¶'&–FvUFö¶VçÖÂââæ&öG’ÓÓÒfö–Bò·Ò¢²$6öçFVçBÕG—R#¢&Æ–6F–öâö§6öâ"ÒÒÀ¢&öG“¢&öG’ÓÓÒfö–Bòfö–B¢¥4ôâç7G&–æv–g’†&öG’¢Ò“°¢6öç7BfÇVRÒv—B&W7öç6Ræ§6öâ‚“°¢–b‚&W7öç6Ræö²bb‡fÇVRbbG—VöbfÇVRÓÓÒ&ö&¦V7B"bb'7FGW2"–âfÇVR’’F‡&÷ræWrW'&÷"‚$'&–FvR&WVW7Bf–ÆVB"“°¢&WGW&âfÇVS°¢Ð¢&WGW&â6öææV7F–öâæfWF6‚ç&Vv—7FW"‡²Fƒ¢"ö’÷&—gVÆWBÖ6çf2"ÂÖWF†öG3¢²%õ5B%ÒÂ&WVW7D&öG“¢&'VffW&VB"Â7–æ2fWF6‚‡&WVW7B’°¢f"ö#°¢–b‡&WVW7Bæ†VFW'2ævWB‚'‚×&—gVÆWBÖ6çf2"’ÓÒ#"’&WGW&â§6öâ‡²W'&÷#¢$–çfÆ–B&WVW7B†VFW""ÒÂC2“°¢6öç7B÷&–v–âÒ&WVW7Bæ†VFW'2ævWB‚&÷&–v–â"“°¢–b†÷&–v–âbbæWrU$Â†÷&–v–â’æ†÷7BÓÒ&WVW7Bæ†VFW'2ævWB‚&†÷7B"’’&WGW&â§6öâ‡²W'&÷#¢$–çfÆ–B÷&–v–â"ÒÂC2“°¢G'’°¢6öç7BFW‡C"Òv—B&WVW7BçFW‡B‚“°¢–b‡FW‡C"æÆVæwF‚âcSS3b’&WGW&â§6öâ‡²W'&÷#¢%&WVW7BFöòÆ&vR"ÒÂC2“°¢6öç7B–çWBÒ¥4ôâç'6R‡FW‡C"“°¢6öç7B²7F–öâÂ–C¢–C"Â6W76–öâÒÒ–çWC°¢–b‚–C"ÇÂõå´Õ¦×£Ó•òÕ×³Ã#‡ÒBòçFW7B†–C"’ÇÂ6W76–öâÇÂõå´Õ¦×£Ó•òÕ×³Ã#‡ÒBòçFW7B‡6W76–öâ’ÇÂ²'&VB"Â'fÇVW2"Â&66WB"Â'&V¦V7B"Â'VæFò"Â'6VÆV7B"Â'6†&R%Òæ–æ6ÇVFW2†7F–öâóò""’’&WGW&â§6öâ‡²W'&÷#¢$–çfÆ–B&WVW7B"ÒÂC“°¢6öç7B&6RÒ÷cöFö7VÖVçG2òG¶Væ6öFUU$”6ö×öæVçB†–C"—Ö°¢–b†7F–öâÓÓÒ'6†&R"’°¢–b†'&–FvUW&Â’v—B'&–FvR†&6R“°¢VÇ6Rv—BVæv–æRç&VB†–C"“°¢ÆWBÆÆ÷vVBÒ6W76–öç3"ævWB‡6W76–öâ“°¢–b‚ÆÆ÷vVB’°¢ÆÆ÷vVBÒò¢õõU$Uõò¢òæWr6WB‚“°¢6W76–öç3"ç6WB‡6W76–öâÂÆÆ÷vVB“°¢Ð¢ÆÆ÷vVBæFB†–C"“°¢6fTw&çG2‡6W76–öç3"“°¢&WGW&â§6öâ‡²6†&VC¢G'VRÒ“°¢Ð¢–b‚‚…ö"Ò6W76–öç3"ævWB‡6W76–öâ’’ÓÒçVÆÂòfö–B¢ö"æ†2†–C"’’’&WGW&â§6öâ‡²W'&÷#¢$Fö7VÖVçBæ÷B6†&VBv—F‚6W76–öâ"ÒÂC2“°¢–b†7F–öâÓÓÒ'&VB"’°¢6öç7BFö2Ò'&–FvUW&Âòv—B'&–FvR†&6R’¢v—BVæv–æRç&VB†–C"“°¢&WGW&â§6öâ‡²Fö7VÖVçC¢&VF7DFö7VÖVçD7&VFVçF–Ç2†Fö2’Ò“°¢Ð¢–b†7F–öâÓÓÒ'fÇVW2"’°¢6öç7BFö2Ò'&–FvUW&Âòv—B'&–FvR†&6R’¢v—BVæv–æRç&VB†–C"“°¢–b‚çVÖ&W"æ—4–çFVvW"†–çWBç&Wf—6–öâ’ÇÂ–çWBçfÇVW2ÇÂG—Vöb–çWBçfÇVW2ÓÒ&ö&¦V7B"ÇÂ'&’æ—4'&’†–çWBçfÇVW2’’F‡&÷ræWrW'&÷"‚$–çfÆ–BfÇVW2"“°¢6öç7BVçG&–W3"Òö&¦V7BæVçG&–W2†–çWBçfÇVW2“°¢–b‚VçG&–W3"æÆVæwF‚ÇÂVçG&–W3"æÆVæwF‚â’F‡&÷ræWrW'&÷"‚$–çfÆ–BfÇVW2"“°¢f÷"†6öç7B¶¶W’ÂfÇVUÒöbVçG&–W3"’°¢–b‚õå´Õ¦×£Ó•òÕÒ²BòçFW7B†¶W’’ÇÂFö2çf&–&ÆW5¶¶W•ÒÇÂG—VöbfÇVRÓÒ&çVÖ&W""ÇÂçVÖ&W"æ—4f–æ—FR‡fÇVR’’F‡&÷ræWrW'&÷"‚$–çfÆ–Bf&–&ÆR"“°¢Ð¢6öç7BG‚Ò°¢–C¢&æFöÕUT”B‚’À¢Fö7VÖVçD–C¢–C"À¢&6U&Wf—6–öã¢–çWBç&Wf—6–öâÀ¢7F÷$–C¢&Æö6Â×W6W""À¢÷&–v–ã¢'W6W""À¢÷W&F–öç3¢VçG&–W3"æÖ‚…¶¶W’ÂfÇVUÒ’Óâ‡²÷¢'&WÆ6R"ÂFƒ¢÷f&–&ÆW2òG¶¶W—Ò÷fÇVVÂfÇVRÒ’¢Ó°¢6öç7B&W7VÇC"Ò'&–FvUW&Âòv—B'&–FvR†&6R²"÷G&ç67F–öç2"ÂG‚’¢v—BVæv–æRæ6öÖÖ—EG&ç67F–öâ‡G‚“°¢–b‚'&–FvUW&Âbb&W7VÇC"ç7FGW2ÓÓÒ&6öÖÖ—GFVB"’W'6—7DFö7VÖVçB†Væv–æRÂ–C"“°¢&WGW&â§6öâ‡&W7VÇC"“°¢Ð¢–b†7F–öâÓÓÒ'6VÆV7B"’°¢6öç7B–G2Ò–çWBææöFT–G3°¢–b‚'&’æ—4'&’†–G2’ÇÂ–G2æÆVæwF‚âS2ÇÂ–G2ç6öÖR‚†â’ÓâG—VöbâÓÒ'7G&–ær"’’F‡&÷ræWrW'&÷"‚$–çfÆ–B6VÆV7F–öâ"“°¢ÆWB6öçFW‡BÒ6öçFW‡G2ævWB‡6W76–öâ“°¢–b‚6öçFW‡Bbb'&–FvUW&Â’°¢6öçFW‡BÒ7&VFUFööÄ6öçFW‡B†Væv–æRÂ6W76–öâÂ†Fö4–B’Óâ°¢f"ö3°¢&WGW&â&ööÆVâ‚…ö2Ò6W76–öç3"ævWB‡6W76–öâ’’ÓÒçVÆÂòfö–B¢ö2æ†2†Fö4–B’“°¢Ò“°¢6öçFW‡G2ç6WB‡6W76–öâÂ6öçFW‡B“°¢Ð¢6öç7B&W7VÇC"Ò'&–FvUW&Âòv—B'&–FvR‚"÷c÷FööÇ2"Â²æÖS¢&6çf5÷6VÆV7B"Â&w3¢²–C¢–C"ÂæöFT–G3¢–G2ÒÂ6W76–öä–C¢6W76–öâÒ’¢v—B6ÆÄ6çf5FööÂ‚&6çf5÷6VÆV7B"Â²–C¢–C"ÂæöFT–G3¢–G2ÒÂ6öçFW‡B“°¢&WGW&â§6öâ‡&W7VÇC"“°¢Ð¢–b†7F–öâÓÓÒ'VæFò"’°¢6öç7B&W7VÇC"Ò'&–FvUW&Âòv—B'&–FvR†&6R²"÷VæFò"Â·Ò’¢v—BVæv–æRçVæFò†–C"“°¢–b‚'&–FvUW&Âbb&W7VÇC"ç7FGW2ÓÓÒ&6öÖÖ—GFVB"’W'6—7DFö7VÖVçB†Væv–æRÂ–C"“°¢&WGW&â§6öâ‡&W7VÇC"“°¢Ð¢–b‚–çWBç&Wf–Wt–BÇÂõå´Õ¦×£Ó•òÕ×³Ã#‡ÒBòçFW7B†–çWBç&Wf–Wt–B’’F‡&÷ræWrW'&÷"‚$–çfÆ–B&Wf–Wr"“°¢6öç7B&Wf–WrÒ–çWBç&Wf–Wt–C°¢ÆWB&W7VÇC°¢–b†'&–FvUW&Â’&W7VÇBÒv—B'&–FvR†&6R²÷&Wf–Ww2òG·&Wf–WwÒòG¶7F–öçÖÂ·Ò“°¢VÇ6R°¢6öç7B7W'&VçC"ÒVæv–æRævWE&Wf–Wr‡&Wf–Wr“°¢–b‚7W'&VçC"ÇÂ7W'&VçC"çG‚æFö7VÖVçD–BÓÒ–C"’F‡&÷ræWrW'&÷"‚%&Wf–Wræ÷Bf÷VæB"“°¢&W7VÇBÒ7F–öâÓÓÒ&66WB"òv—BVæv–æRæ66WE&Wf–Wr‡&Wf–Wr’¢²&V¦V7FVC¢Væv–æRç&V¦V7E&Wf–Wr‡&Wf–Wr’Ó°¢–b†7F–öâÓÓÒ&66WB"bb&W7VÇBç7FGW2ÓÓÒ&6öÖÖ—GFVB"’W'6—7DFö7VÖVçB†Væv–æRÂ–C"“°¢Ð¢&WGW&â§6öâ‡&W7VÇB“°¢Ò6F6‚°¢&WGW&â§6öâ‡²W'&÷#¢$6çf2&WVW7Bf–ÆVB"ÒÂC“°¢Ð¢ÒÒ“°§Ð¦6öç7BfW'6–öâÒ#ã’ãr#°¦6öç7B&VÆV6RÒ°¢fW'6–öà§Ó°§f"äõD„”ärÒ7–Ö&öÂæf÷"‚&–ÖÖW"Öæ÷F†–ær"“°§f"E$eD$ÄRÒ7–Ö&öÂæf÷"‚&–ÖÖW"ÖG&gF&ÆR"“°§f"E$eEõ5DDRÒ7–Ö&öÂæf÷"‚&–ÖÖW"×7FFR"“°§f"W'&÷'2Ò&ö6W72æVçbääôDUôTåbÓÒ'&öGV7F–öâ"ò°¢òòÆÂW'&÷"6öFW2Â7F'F–ær'’ ¢gVæ7F–öâ‡ÇVv–â’°¢&WGW&âF†RÇVv–âf÷"rG·ÇVv–çÒr†2æ÷B&VVâÆöFVB–çFò–ÖÖW"âFòVæ&ÆRF†RÇVv–âÂ–×÷'BæB6ÆÂÆVæ&ÆRG·ÇVv–çÒ‚•Æv†Vâ–æ—F–Æ—¦–ær–÷W"Æ–6F–öâæ°¢ÒÀ¢gVæ7F–öâ‡F†–ær’°¢&WGW&â&öGV6R6âöæÇ’&R6ÆÆVBöâF†–æw2F†B&RG&gF&ÆS¢Æ–âö&¦V7G2Â'&—2ÂÖÂ6WB÷"6Æ76W2F†B&RÖ&¶VBv—F‚u¶–ÖÖW&&ÆUÓ¢G'VRrâv÷BrG·F†–æwÒv°¢ÒÀ¢%F†—2ö&¦V7B†2&VVâg&÷¦VâæB6†÷VÆBæ÷B&R×WFFVB"À¢gVæ7F–öâ†FF’°¢&WGW&â$6ææ÷BW6R&÷‡’F†B†2&VVâ&Wfö¶VBâF–B–÷R72âö&¦V7Bg&öÒ–ç6–FRâ–ÖÖW"gVæ7F–öâFòâ7–æ2&ö6W73ò"²FF°¢ÒÀ¢$â–ÖÖW"&öGV6W"&WGW&æVBæWrfÇVR¦æB¢ÖöF–f–VB—G2G&gBâV—F†W"&WGW&âæWrfÇVR¦÷"¢ÖöF–g’F†RG&gBâ"À¢$–ÖÖW"f÷&&–G26—&7VÆ"&VfW&Væ6W2"À¢%F†Rf—'7B÷"6V6öæB&wVÖVçBFò&öGV6V×W7B&RgVæ7F–öâ"À¢%F†RF†—&B&wVÖVçBFò&öGV6V×W7B&RgVæ7F–öâ÷"VæFVf–æVB"À¢$f—'7B&wVÖVçBFò7&VFTG&gF×W7B&RÆ–âö&¦V7BÂâ'&’Â÷"â–ÖÖW&&ÆRö&¦V7B"À¢$f—'7B&wVÖVçBFòf–æ—6„G&gF×W7B&RG&gB&WGW&æVB'’7&VFTG&gF"À¢gVæ7F–öâ‡F†–ær’°¢&WGW&âv7W'&VçBrW‡V7G2G&gBÂv÷C¢G·F†–æwÖ°¢ÒÀ¢$ö&¦V7BæFVf–æU&÷W'G’‚’6ææ÷B&RW6VBöââ–ÖÖW"G&gB"À¢$ö&¦V7Bç6WE&÷F÷G—Töb‚’6ææ÷B&RW6VBöââ–ÖÖW"G&gB"À¢$–ÖÖW"öæÇ’7W÷'G2FVÆWF–ær'&’–æF–6W2"À¢$–ÖÖW"öæÇ’7W÷'G26WGF–ær'&’–æF–6W2æBF†RvÆVæwF‚r&÷W'G’"À¢gVæ7F–öâ‡F†–ær’°¢&WGW&âv÷&–v–æÂrW‡V7G2G&gBÂv÷C¢G·F†–æwÖ°¢Ð¢òòæ÷FS¢–bÖ÷&RW'&÷'2&RFFVBÂF†RW'&÷$öfg6WB–âF6†W2çG26†÷VÆB&R–æ7&V6V@¢òò6VRF6†W2çG2f÷"FF—F–öæÂW'&÷'0¥Ò¢µÓ°¦gVæ7F–öâF–R†W'&÷"Âââæ&w2’°¢–b‡&ö6W72æVçbääôDUôTåbÓÒ'&öGV7F–öâ"’°¢6öç7BRÒW'&÷'5¶W'&÷%Ó°¢6öç7B×6rÒG—VöbRÓÓÒ&gVæ7F–öâ"òRæÇ’†çVÆÂÂ&w2’¢S°¢F‡&÷ræWrW'&÷"†´–ÖÖW%ÒG¶×6wÖ“°¢Ð¢F‡&÷ræWrW'&÷"€¢´–ÖÖW%ÒÖ–æ–f–VBW'&÷"ç#¢G¶W'&÷'ÒâgVÆÂW'&÷"C¢‡GG3¢òö&—BæÇ’ó65„Tµvf ¢“°§Ð§f"vWE&÷F÷G—TöbÒö&¦V7BævWE&÷F÷G—Töc°¦gVæ7F–öâ—4G&gB‡fÇVR’°¢&WGW&âfÇVRbbfÇVU´E$eEõ5DDUÓ°§Ð¦gVæ7F–öâ—4G&gF&ÆR‡fÇVR’°¢f"ö#°¢–b‚fÇVR¢&WGW&âfÇ6S°¢&WGW&â—5Æ–äö&¦V7B‡fÇVR’ÇÂ'&’æ—4'&’‡fÇVR’ÇÂfÇVU´E$eD$ÄUÒÇÂ‚…ö"ÒfÇVRæ6öç7G'V7F÷"’ÓÒçVÆÂòfö–B¢ö%´E$eD$ÄUÒ’ÇÂ—4Ö‡fÇVR’ÇÂ—56WB‡fÇVR“°§Ð§f"ö&¦V7D7F÷%7G&–ærÒö&¦V7Bç&÷F÷G—Ræ6öç7G'V7F÷"çFõ7G&–ær‚“°§f"66†VD7F÷%7G&–æw2Òò¢õõU$Uõò¢òæWrvV´Ö‚“°¦gVæ7F–öâ—5Æ–äö&¦V7B‡fÇVR’°¢–b‚fÇVRÇÂG—VöbfÇVRÓÒ&ö&¦V7B"¢&WGW&âfÇ6S°¢6öç7B&÷FòÒö&¦V7BævWE&÷F÷G—Töb‡fÇVR“°¢–b‡&÷FòÓÓÒçVÆÂÇÂ&÷FòÓÓÒö&¦V7Bç&÷F÷G—R¢&WGW&âG'VS°¢6öç7B7F÷"Òö&¦V7Bæ†4÷vå&÷W'G’æ6ÆÂ‡&÷FòÂ&6öç7G'V7F÷""’bb&÷Fòæ6öç7G'V7F÷#°¢–b„7F÷"ÓÓÒö&¦V7B¢&WGW&âG'VS°¢–b‡G—Vöb7F÷"ÓÒ&gVæ7F–öâ"¢&WGW&âfÇ6S°¢ÆWB7F÷%7G&–ærÒ66†VD7F÷%7G&–æw2ævWB„7F÷"“°¢–b†7F÷%7G&–ærÓÓÒfö–B’°¢7F÷%7G&–ærÒgVæ7F–öâçFõ7G&–æræ6ÆÂ„7F÷"“°¢66†VD7F÷%7G&–æw2ç6WB„7F÷"Â7F÷%7G&–ær“°¢Ð¢&WGW&â7F÷%7G&–ærÓÓÒö&¦V7D7F÷%7G&–æs°§Ð¦gVæ7F–öâV6‚†ö&¢Â—FW"Â7G&–7BÒG'VR’°¢–b†vWD&6‡G—R†ö&¢’ÓÓÒ’°¢6öç7B¶W—2Ò7G&–7Bò&VfÆV7Bæ÷vä¶W—2†ö&¢’¢ö&¦V7Bæ¶W—2†ö&¢“°¢¶W—2æf÷$V6‚‚†¶W’’Óâ°¢—FW"†¶W’Âö&¥¶¶W•ÒÂö&¢“°¢Ò“°¢ÒVÇ6R°¢ö&¢æf÷$V6‚‚†VçG'’Â–æFW‚’Óâ—FW"†–æFW‚ÂVçG'’Âö&¢’“°¢Ð§Ð¦gVæ7F–öâvWD&6‡G—R‡F†–ær’°¢6öç7B7FFRÒF†–æu´E$eEõ5DDUÓ°¢&WGW&â7FFRò7FFRçG—Uò¢'&’æ—4'&’‡F†–ær’ò¢—4Ö‡F†–ær’ò"¢—56WB‡F†–ær’ò2¢°§Ð¦gVæ7F–öâ†2‡F†–ærÂ&÷’°¢&WGW&âvWD&6‡G—R‡F†–ær’ÓÓÒ"òF†–æræ†2‡&÷’¢ö&¦V7Bç&÷F÷G—Ræ†4÷vå&÷W'G’æ6ÆÂ‡F†–ærÂ&÷“°§Ð¦gVæ7F–öâvWB‡F†–ærÂ&÷’°¢&WGW&âvWD&6‡G—R‡F†–ær’ÓÓÒ"òF†–ærævWB‡&÷’¢F†–æu·&÷Ó°§Ð¦gVæ7F–öâ6WB‡F†–ærÂ&÷÷$öÆEfÇVRÂfÇVR’°¢6öç7BBÒvWD&6‡G—R‡F†–ær“°¢–b‡BÓÓÒ"¢F†–ærç6WB‡&÷÷$öÆEfÇVRÂfÇVR“°¢VÇ6R–b‡BÓÓÒ2’°¢F†–æræFB‡fÇVR“°¢ÒVÇ6P¢F†–æu·&÷÷$öÆEfÇVUÒÒfÇVS°§Ð¦gVæ7F–öâ—2‡‚Â’’°¢–b‡‚ÓÓÒ’’°¢&WGW&â‚ÓÒÇÂò‚ÓÓÒò“°¢ÒVÇ6R°¢&WGW&â‚ÓÒ‚bb’ÓÒ“°¢Ð§Ð¦gVæ7F–öâ—4Ö‡F&vWB’°¢&WGW&âF&vWB–ç7Fæ6VöbÖ°§Ð¦gVæ7F–öâ—56WB‡F&vWB’°¢&WGW&âF&vWB–ç7Fæ6Vöb6WC°§Ð¦gVæ7F–öâÆFW7B‡7FFR’°¢&WGW&â7FFRæ6÷•òÇÂ7FFRæ&6Uó°§Ð¦gVæ7F–öâ6†ÆÆ÷t6÷’†&6RÂ7G&–7B’°¢–b†—4Ö†&6R’’°¢&WGW&âæWrÖ†&6R“°¢Ð¢–b†—56WB†&6R’’°¢&WGW&âæWr6WB†&6R“°¢Ð¢–b„'&’æ—4'&’†&6R’¢&WGW&â'&’ç&÷F÷G—Rç6Æ–6Ræ6ÆÂ†&6R“°¢6öç7B—5Æ–âÒ—5Æ–äö&¦V7B†&6R“°¢–b‡7G&–7BÓÓÒG'VRÇÂ7G&–7BÓÓÒ&6Æ75ööæÇ’"bb—5Æ–â’°¢6öç7BFW67&—F÷'2Òö&¦V7BævWD÷vå&÷W'G”FW67&—F÷'2†&6R“°¢FVÆWFRFW67&—F÷'5´E$eEõ5DDUÓ°¢ÆWB¶W—2Ò&VfÆV7Bæ÷vä¶W—2†FW67&—F÷'2“°¢f÷"†ÆWB’Ò²’Â¶W—2æÆVæwFƒ²’²²’°¢6öç7B¶W’Ò¶W—5¶•Ó°¢6öç7BFW62ÒFW67&—F÷'5¶¶W•Ó°¢–b†FW62çw&—F&ÆRÓÓÒfÇ6R’°¢FW62çw&—F&ÆRÒG'VS°¢FW62æ6öæf–wW&&ÆRÒG'VS°¢Ð¢–b†FW62ævWBÇÂFW62ç6WB¢FW67&—F÷'5¶¶W•ÒÒ°¢6öæf–wW&&ÆS¢G'VRÀ¢w&—F&ÆS¢G'VRÀ¢òò6÷VÆBÆ—fRv—F‚FW62ç6WB2vVÆÂ†W&Rââà¢VçVÖW&&ÆS¢FW62æVçVÖW&&ÆRÀ¢fÇVS¢&6U¶¶W•Ð¢Ó°¢Ð¢&WGW&âö&¦V7Bæ7&VFR†vWE&÷F÷G—Töb†&6R’ÂFW67&—F÷'2“°¢ÒVÇ6R°¢6öç7B&÷FòÒvWE&÷F÷G—Töb†&6R“°¢–b‡&÷FòÓÒçVÆÂbb—5Æ–â’°¢&WGW&â²ââæ&6RÓ°¢Ð¢6öç7Bö&¢Òö&¦V7Bæ7&VFR‡&÷Fò“°¢&WGW&âö&¦V7Bæ76–vâ†ö&¢Â&6R“°¢Ð§Ð¦gVæ7F–öâg&VW¦R†ö&¢ÂFVWÒfÇ6R’°¢–b†—4g&÷¦Vâ†ö&¢’ÇÂ—4G&gB†ö&¢’ÇÂ—4G&gF&ÆR†ö&¢’¢&WGW&âö&£°¢–b†vWD&6‡G—R†ö&¢’â’°¢ö&¦V7BæFVf–æU&÷W'F–W2†ö&¢Â°¢6WC¢FöçD×WFFTÖWF†öD÷fW'&–FRÀ¢FC¢FöçD×WFFTÖWF†öD÷fW'&–FRÀ¢6ÆV#¢FöçD×WFFTÖWF†öD÷fW'&–FRÀ¢FVÆWFS¢FöçD×WFFTÖWF†öD÷fW'&–FP¢Ò“°¢Ð¢ö&¦V7Bæg&VW¦R†ö&¢“°¢–b†FVW¢ö&¦V7BçfÇVW2†ö&¢’æf÷$V6‚‚‡fÇVR’Óâg&VW¦R‡fÇVRÂG'VR’“°¢&WGW&âö&£°§Ð¦gVæ7F–öâFöçD×WFFTg&÷¦Vä6öÆÆV7F–öç2‚’°¢F–Rƒ"“°§Ð§f"FöçD×WFFTÖWF†öD÷fW'&–FRÒ°¢fÇVS¢FöçD×WFFTg&÷¦Vä6öÆÆV7F–öç0§Ó°¦gVæ7F–öâ—4g&÷¦Vâ†ö&¢’°¢–b†ö&¢ÓÓÒçVÆÂÇÂG—Vöbö&¢ÓÒ&ö&¦V7B"¢&WGW&âG'VS°¢&WGW&âö&¦V7Bæ—4g&÷¦Vâ†ö&¢“°§Ð§f"ÇVv–ç2Ò·Ó°¦gVæ7F–öâvWEÇVv–â‡ÇVv–ä¶W’’°¢6öç7BÇVv–âÒÇVv–ç5·ÇVv–ä¶W•Ó°¢–b‚ÇVv–â’°¢F–RƒÂÇVv–ä¶W’“°¢Ð¢&WGW&âÇVv–ã°§Ð¦gVæ7F–öâÆöEÇVv–â‡ÇVv–ä¶W’Â–×ÆVÖVçFF–öâ’°¢–b‚ÇVv–ç5·ÇVv–ä¶W•Ò¢ÇVv–ç5·ÇVv–ä¶W•ÒÒ–×ÆVÖVçFF–öã°§Ð§f"7W'&VçE66÷S°¦gVæ7F–öâvWD7W'&VçE66÷R‚’°¢&WGW&â7W'&VçE66÷S°§Ð¦gVæ7F–öâ7&VFU66÷R‡&VçEòÂ–ÖÖW%ò’°¢&WGW&â°¢G&gG5ó¢µÒÀ¢&VçEòÀ¢–ÖÖW%òÀ¢òòv†VæWfW"F†RÖöF–f–VBG&gB6öçF–ç2G&gBg&öÒæ÷F†W"66÷RÂvP¢òòæVVBFò&WfVçBWFòÖg&VW¦–ær6òF†RVæ÷væVBG&gB6â&Rf–æÆ—¦VBà¢6äWFôg&VW¦Uó¢G'VRÀ¢Væf–æÆ—¦VDG&gG5ó¢ ¢Ó°§Ð¦gVæ7F–öâW6UF6†W4–å66÷R‡66÷S"ÂF6„Æ—7FVæW"’°¢–b‡F6„Æ—7FVæW"’°¢vWEÇVv–â‚%F6†W2"“°¢66÷S"çF6†W5òÒµÓ°¢66÷S"æ–çfW'6UF6†W5òÒµÓ°¢66÷S"çF6„Æ—7FVæW%òÒF6„Æ—7FVæW#°¢Ð§Ð¦gVæ7F–öâ&Wfö¶U66÷R‡66÷S"’°¢ÆVfU66÷R‡66÷S"“°¢66÷S"æG&gG5òæf÷$V6‚‡&Wfö¶TG&gB“°¢66÷S"æG&gG5òÒçVÆÃ°§Ð¦gVæ7F–öâÆVfU66÷R‡66÷S"’°¢–b‡66÷S"ÓÓÒ7W'&VçE66÷R’°¢7W'&VçE66÷RÒ66÷S"ç&VçEó°¢Ð§Ð¦gVæ7F–öâVçFW%66÷R†–ÖÖW#"’°¢&WGW&â7W'&VçE66÷RÒ7&VFU66÷R†7W'&VçE66÷RÂ–ÖÖW#"“°§Ð¦gVæ7F–öâ&Wfö¶TG&gB†G&gB’°¢6öç7B7FFRÒG&gE´E$eEõ5DDUÓ°¢–b‡7FFRçG—UòÓÓÒÇÂ7FFRçG—UòÓÓÒ¢7FFRç&Wfö¶Uò‚“°¢VÇ6P¢7FFRç&Wfö¶VEòÒG'VS°§Ð¦gVæ7F–öâ&ö6W75&W7VÇB‡&W7VÇBÂ66÷S"’°¢66÷S"çVæf–æÆ—¦VDG&gG5òÒ66÷S"æG&gG5òæÆVæwFƒ°¢6öç7B&6TG&gBÒ66÷S"æG&gG5õ³Ó°¢6öç7B—5&WÆ6VBÒ&W7VÇBÓÒfö–Bbb&W7VÇBÓÒ&6TG&gC°¢–b†—5&WÆ6VB’°¢–b†&6TG&gE´E$eEõ5DDUÒæÖöF–f–VEò’°¢&Wfö¶U66÷R‡66÷S"“°¢F–RƒB“°¢Ð¢–b†—4G&gF&ÆR‡&W7VÇB’’°¢&W7VÇBÒf–æÆ—¦R‡66÷S"Â&W7VÇB“°¢–b‚66÷S"ç&VçEò¢Ö–&Tg&VW¦R‡66÷S"Â&W7VÇB“°¢Ð¢–b‡66÷S"çF6†W5ò’°¢vWEÇVv–â‚%F6†W2"’ævVæW&FU&WÆ6VÖVçEF6†W5ò€¢&6TG&gE´E$eEõ5DDUÒæ&6UòÀ¢&W7VÇBÀ¢66÷S"çF6†W5òÀ¢66÷S"æ–çfW'6UF6†W5ð¢“°¢Ð¢ÒVÇ6R°¢&W7VÇBÒf–æÆ—¦R‡66÷S"Â&6TG&gBÂµÒ“°¢Ð¢&Wfö¶U66÷R‡66÷S"“°¢–b‡66÷S"çF6†W5ò’°¢66÷S"çF6„Æ—7FVæW%ò‡66÷S"çF6†W5òÂ66÷S"æ–çfW'6UF6†W5ò“°¢Ð¢&WGW&â&W7VÇBÓÒäõD„”ärò&W7VÇB¢fö–B°§Ð¦gVæ7F–öâf–æÆ—¦R‡&ö÷E66÷RÂfÇVRÂFƒ"’°¢–b†—4g&÷¦Vâ‡fÇVR’¢&WGW&âfÇVS°¢6öç7BW6U7G&–7D—FW&F–öâÒ&ö÷E66÷Ræ–ÖÖW%òç6†÷VÆEW6U7G&–7D—FW&F–öâ‚“°¢6öç7B7FFRÒfÇVU´E$eEõ5DDUÓ°¢–b‚7FFR’°¢V6‚€¢fÇVRÀ¢†¶W’Â6†–ÆEfÇVR’Óâf–æÆ—¦U&÷W'G’‡&ö÷E66÷RÂ7FFRÂfÇVRÂ¶W’Â6†–ÆEfÇVRÂFƒ"’À¢W6U7G&–7D—FW&F–öà¢“°¢&WGW&âfÇVS°¢Ð¢–b‡7FFRç66÷UòÓÒ&ö÷E66÷R¢&WGW&âfÇVS°¢–b‚7FFRæÖöF–f–VEò’°¢Ö–&Tg&VW¦R‡&ö÷E66÷RÂ7FFRæ&6UòÂG'VR“°¢&WGW&â7FFRæ&6Uó°¢Ð¢–b‚7FFRæf–æÆ—¦VEò’°¢7FFRæf–æÆ—¦VEòÒG'VS°¢7FFRç66÷UòçVæf–æÆ—¦VDG&gG5òÒÓ°¢6öç7B&W7VÇBÒ7FFRæ6÷•ó°¢ÆWB&W7VÇDV6‚Ò&W7VÇC°¢ÆWB—56WC"ÒfÇ6S°¢–b‡7FFRçG—UòÓÓÒ2’°¢&W7VÇDV6‚ÒæWr6WB‡&W7VÇB“°¢&W7VÇBæ6ÆV"‚“°¢—56WC"ÒG'VS°¢Ð¢V6‚€¢&W7VÇDV6‚À¢†¶W’Â6†–ÆEfÇVR’Óâf–æÆ—¦U&÷W'G’€¢&ö÷E66÷RÀ¢7FFRÀ¢&W7VÇBÀ¢¶W’À¢6†–ÆEfÇVRÀ¢Fƒ"À¢—56WC ¢’À¢W6U7G&–7D—FW&F–öà¢“°¢Ö–&Tg&VW¦R‡&ö÷E66÷RÂ&W7VÇBÂfÇ6R“°¢–b‡Fƒ"bb&ö÷E66÷RçF6†W5ò’°¢vWEÇVv–â‚%F6†W2"’ævVæW&FUF6†W5ò€¢7FFRÀ¢Fƒ"À¢&ö÷E66÷RçF6†W5òÀ¢&ö÷E66÷Ræ–çfW'6UF6†W5ð¢“°¢Ð¢Ð¢&WGW&â7FFRæ6÷•ó°§Ð¦gVæ7F–öâf–æÆ—¦U&÷W'G’‡&ö÷E66÷RÂ&VçE7FFRÂF&vWDö&¦V7BÂ&÷Â6†–ÆEfÇVRÂ&ö÷EF‚ÂF&vWD—56WB’°¢–b†6†–ÆEfÇVRÓÒçVÆÂ’°¢&WGW&ã°¢Ð¢–b‡G—Vöb6†–ÆEfÇVRÓÒ&ö&¦V7B"bbF&vWD—56WB’°¢&WGW&ã°¢Ð¢6öç7B6†–ÆD—4g&÷¦VâÒ—4g&÷¦Vâ†6†–ÆEfÇVR“°¢–b†6†–ÆD—4g&÷¦VâbbF&vWD—56WB’°¢&WGW&ã°¢Ð¢–b‡&ö6W72æVçbääôDUôTåbÓÒ'&öGV7F–öâ"bb6†–ÆEfÇVRÓÓÒF&vWDö&¦V7B¢F–RƒR“°¢–b†—4G&gB†6†–ÆEfÇVR’’°¢6öç7BFƒ"Ò&ö÷EF‚bb&VçE7FFRbb&VçE7FFRçG—UòÓÒ2bbòò6WBö&¦V7G2&RFöÖ–26–æ6RF†W’†fRæò¶W—2à¢†2‡&VçE7FFRæ76–væVEòÂ&÷’ò&ö÷EF‚æ6öæ6B‡&÷’¢fö–B°¢6öç7B&W2Òf–æÆ—¦R‡&ö÷E66÷RÂ6†–ÆEfÇVRÂFƒ"“°¢6WB‡F&vWDö&¦V7BÂ&÷Â&W2“°¢–b†—4G&gB‡&W2’’°¢&ö÷E66÷Ræ6äWFôg&VW¦UòÒfÇ6S°¢ÒVÇ6P¢&WGW&ã°¢ÒVÇ6R–b‡F&vWD—56WB’°¢F&vWDö&¦V7BæFB†6†–ÆEfÇVR“°¢Ð¢–b†—4G&gF&ÆR†6†–ÆEfÇVR’bb6†–ÆD—4g&÷¦Vâ’°¢–b‚&ö÷E66÷Ræ–ÖÖW%òæWFôg&VW¦Uòbb&ö÷E66÷RçVæf–æÆ—¦VDG&gG5òÂ’°¢&WGW&ã°¢Ð¢–b‡&VçE7FFRbb&VçE7FFRæ&6Uòbb&VçE7FFRæ&6Uõ·&÷ÒÓÓÒ6†–ÆEfÇVRbb6†–ÆD—4g&÷¦Vâ’°¢&WGW&ã°¢Ð¢f–æÆ—¦R‡&ö÷E66÷RÂ6†–ÆEfÇVR“°¢–b‚‚&VçE7FFRÇÂ&VçE7FFRç66÷Uòç&VçEò’bbG—Vöb&÷ÓÒ'7–Ö&öÂ"bb†—4Ö‡F&vWDö&¦V7B’òF&vWDö&¦V7Bæ†2‡&÷’¢ö&¦V7Bç&÷F÷G—Rç&÷W'G”—4VçVÖW&&ÆRæ6ÆÂ‡F&vWDö&¦V7BÂ&÷’’¢Ö–&Tg&VW¦R‡&ö÷E66÷RÂ6†–ÆEfÇVR“°¢Ð§Ð¦gVæ7F–öâÖ–&Tg&VW¦R‡66÷S"ÂfÇVRÂFVWÒfÇ6R’°¢–b‚66÷S"ç&VçEòbb66÷S"æ–ÖÖW%òæWFôg&VW¦Uòbb66÷S"æ6äWFôg&VW¦Uò’°¢g&VW¦R‡fÇVRÂFVW“°¢Ð§Ð¦gVæ7F–öâ7&VFU&÷‡•&÷‡’†&6RÂ&VçB’°¢6öç7B—4'&’Ò'&’æ—4'&’†&6R“°¢6öç7B7FFRÒ°¢G—Uó¢—4'&’ò¢À¢òòG&6²v†–6‚&öGV6R6ÆÂF†—2—276ö6–FVBv—F‚à¢66÷Uó¢&VçBò&VçBç66÷Uò¢vWD7W'&VçE66÷R‚’À¢òòG'VRf÷"&÷F‚6†ÆÆ÷ræBFVW6†ævW2à¢ÖöF–f–VEó¢fÇ6RÀ¢òòW6VBGW&–ærf–æÆ—¦F–öâà¢f–æÆ—¦VEó¢fÇ6RÀ¢òòG&6²v†–6‚&÷W'F–W2†fR&VVâ76–væVB‡G'VR’÷"FVÆWFVB†fÇ6R’à¢76–væVEó¢·ÒÀ¢òòF†R&VçBG&gB7FFRà¢&VçEó¢&VçBÀ¢òòF†R&6R7FFRà¢&6Uó¢&6RÀ¢òòF†R&6R&÷‡’à¢G&gEó¢çVÆÂÀ¢òò6WB&VÆ÷p¢òòF†R&6R6÷’v—F‚ç’WFFVBfÇVW2à¢6÷•ó¢çVÆÂÀ¢òò6ÆÆVB'’F†R&öGV6VgVæ7F–öâà¢&Wfö¶Uó¢çVÆÂÀ¢—4ÖçVÅó¢fÇ6P¢Ó°¢ÆWBF&vWBÒ7FFS°¢ÆWBG&2Òö&¦V7EG&3°¢–b†—4'&’’°¢F&vWBÒ·7FFUÓ°¢G&2Ò'&•G&3°¢Ð¢6öç7B²&Wfö¶RÂ&÷‡’ÒÒ&÷‡’ç&Wfö6&ÆR‡F&vWBÂG&2“°¢7FFRæG&gEòÒ&÷‡“°¢7FFRç&Wfö¶UòÒ&Wfö¶S°¢&WGW&â&÷‡“°§Ð§f"ö&¦V7EG&2Ò°¢vWB‡7FFRÂ&÷’°¢–b‡&÷ÓÓÒE$eEõ5DDR¢&WGW&â7FFS°¢6öç7B6÷W&6RÒÆFW7B‡7FFR“°¢–b‚†2‡6÷W&6RÂ&÷’’°¢&WGW&â&VE&÷g&öÕ&÷Fò‡7FFRÂ6÷W&6RÂ&÷“°¢Ð¢6öç7BfÇVRÒ6÷W&6U·&÷Ó°¢–b‡7FFRæf–æÆ—¦VEòÇÂ—4G&gF&ÆR‡fÇVR’’°¢&WGW&âfÇVS°¢Ð¢–b‡fÇVRÓÓÒVV²‡7FFRæ&6UòÂ&÷’’°¢&W&T6÷’‡7FFR“°¢&WGW&â7FFRæ6÷•õ·&÷ÒÒ7&VFU&÷‡’‡fÇVRÂ7FFR“°¢Ð¢&WGW&âfÇVS°¢ÒÀ¢†2‡7FFRÂ&÷’°¢&WGW&â&÷–âÆFW7B‡7FFR“°¢ÒÀ¢÷vä¶W—2‡7FFR’°¢&WGW&â&VfÆV7Bæ÷vä¶W—2†ÆFW7B‡7FFR’“°¢ÒÀ¢6WB‡7FFRÂ&÷ÂfÇVR’°¢6öç7BFW62ÒvWDFW67&—F÷$g&öÕ&÷Fò†ÆFW7B‡7FFR’Â&÷“°¢–b†FW62ÓÒçVÆÂòfö–B¢FW62ç6WB’°¢FW62ç6WBæ6ÆÂ‡7FFRæG&gEòÂfÇVR“°¢&WGW&âG'VS°¢Ð¢–b‚7FFRæÖöF–f–VEò’°¢6öç7B7W'&VçC"ÒVV²†ÆFW7B‡7FFR’Â&÷“°¢6öç7B7W'&VçE7FFRÒ7W'&VçC"ÓÒçVÆÂòfö–B¢7W'&VçC%´E$eEõ5DDUÓ°¢–b†7W'&VçE7FFRbb7W'&VçE7FFRæ&6UòÓÓÒfÇVR’°¢7FFRæ6÷•õ·&÷ÒÒfÇVS°¢7FFRæ76–væVEõ·&÷ÒÒfÇ6S°¢&WGW&âG'VS°¢Ð¢–b†—2‡fÇVRÂ7W'&VçC"’bb‡fÇVRÓÒfö–BÇÂ†2‡7FFRæ&6UòÂ&÷’’¢&WGW&âG'VS°¢&W&T6÷’‡7FFR“°¢Ö&´6†ævVB‡7FFR“°¢Ð¢–b‡7FFRæ6÷•õ·&÷ÒÓÓÒfÇVRbbòò7V6–Â66S¢†æFÆRæWr&÷2v—F‚fÇVRwVæFVf–æVBp¢‡fÇVRÓÒfö–BÇÂ&÷–â7FFRæ6÷•ò’ÇÂòò7V6–Â66S¢æà¢çVÖ&W"æ—4æâ‡fÇVR’bbçVÖ&W"æ—4æâ‡7FFRæ6÷•õ·&÷Ò’¢&WGW&âG'VS°¢7FFRæ6÷•õ·&÷ÒÒfÇVS°¢7FFRæ76–væVEõ·&÷ÒÒG'VS°¢&WGW&âG'VS°¢ÒÀ¢FVÆWFU&÷W'G’‡7FFRÂ&÷’°¢–b‡VV²‡7FFRæ&6UòÂ&÷’ÓÒfö–BÇÂ&÷–â7FFRæ&6Uò’°¢7FFRæ76–væVEõ·&÷ÒÒfÇ6S°¢&W&T6÷’‡7FFR“°¢Ö&´6†ævVB‡7FFR“°¢ÒVÇ6R°¢FVÆWFR7FFRæ76–væVEõ·&÷Ó°¢Ð¢–b‡7FFRæ6÷•ò’°¢FVÆWFR7FFRæ6÷•õ·&÷Ó°¢Ð¢&WGW&âG'VS°¢ÒÀ¢òòæ÷FS¢vRæWfW"6öW&6RFW62çfÇVV–çFòâ–ÖÖW"G&gBÂ&V6W6RvR6âwBÖ¶P¢òòF†R6ÖRwV&çFVR–âU3RÖöFRà¢vWD÷vå&÷W'G”FW67&—F÷"‡7FFRÂ&÷’°¢6öç7B÷væW"ÒÆFW7B‡7FFR“°¢6öç7BFW62Ò&VfÆV7BævWD÷vå&÷W'G”FW67&—F÷"†÷væW"Â&÷“°¢–b‚FW62¢&WGW&âFW63°¢&WGW&â°¢w&—F&ÆS¢G'VRÀ¢6öæf–wW&&ÆS¢7FFRçG—UòÓÒÇÂ&÷ÓÒ&ÆVæwF‚"À¢VçVÖW&&ÆS¢FW62æVçVÖW&&ÆRÀ¢fÇVS¢÷væW%·&÷Ð¢Ó°¢ÒÀ¢FVf–æU&÷W'G’‚’°¢F–Rƒ“°¢ÒÀ¢vWE&÷F÷G—Töb‡7FFR’°¢&WGW&âvWE&÷F÷G—Töb‡7FFRæ&6Uò“°¢ÒÀ¢6WE&÷F÷G—Töb‚’°¢F–Rƒ"“°¢Ð§Ó°§f"'&•G&2Ò·Ó°¦V6‚†ö&¦V7EG&2Â†¶W’Âfâ’Óâ°¢'&•G&5¶¶W•ÒÒgVæ7F–öâ‚’°¢&wVÖVçG5³ÒÒ&wVÖVçG5³Õ³Ó°¢&WGW&âfâæÇ’‡F†—2Â&wVÖVçG2“°¢Ó°§Ò“°¦'&•G&2æFVÆWFU&÷W'G’ÒgVæ7F–öâ‡7FFRÂ&÷’°¢–b‡&ö6W72æVçbääôDUôTåbÓÒ'&öGV7F–öâ"bb—4æâ‡'6T–çB‡&÷’’¢F–Rƒ2“°¢&WGW&â'&•G&2ç6WBæ6ÆÂ‡F†—2Â7FFRÂ&÷Âfö–B“°§Ó°¦'&•G&2ç6WBÒgVæ7F–öâ‡7FFRÂ&÷ÂfÇVR’°¢–b‡&ö6W72æVçbääôDUôTåbÓÒ'&öGV7F–öâ"bb&÷ÓÒ&ÆVæwF‚"bb—4æâ‡'6T–çB‡&÷’’¢F–RƒB“°¢&WGW&âö&¦V7EG&2ç6WBæ6ÆÂ‡F†—2Â7FFU³ÒÂ&÷ÂfÇVRÂ7FFU³Ò“°§Ó°¦gVæ7F–öâVV²†G&gBÂ&÷’°¢6öç7B7FFRÒG&gE´E$eEõ5DDUÓ°¢6öç7B6÷W&6RÒ7FFRòÆFW7B‡7FFR’¢G&gC°¢&WGW&â6÷W&6U·&÷Ó°§Ð¦gVæ7F–öâ&VE&÷g&öÕ&÷Fò‡7FFRÂ6÷W&6RÂ&÷’°¢f"ö#°¢6öç7BFW62ÒvWDFW67&—F÷$g&öÕ&÷Fò‡6÷W&6RÂ&÷“°¢&WGW&âFW62òfÇVV–âFW62òFW62çfÇVR¢€¢òòF†—2—2fW'’7V6–Â66RÂ–bF†R&÷—2vWGFW"FVf–æVB'’F†P¢òò&÷F÷G—RÂvR6†÷VÆB–çfö¶R—Bv—F‚F†RG&gB26öçFW‡B¢…ö"ÒFW62ævWB’ÓÒçVÆÂòfö–B¢ö"æ6ÆÂ‡7FFRæG&gEò¢’¢fö–B°§Ð¦gVæ7F–öâvWDFW67&—F÷$g&öÕ&÷Fò‡6÷W&6RÂ&÷’°¢–b‚‡&÷–â6÷W&6R’¢&WGW&âfö–B°¢ÆWB&÷FòÒvWE&÷F÷G—Töb‡6÷W&6R“°¢v†–ÆR‡&÷Fò’°¢6öç7BFW62Òö&¦V7BævWD÷vå&÷W'G”FW67&—F÷"‡&÷FòÂ&÷“°¢–b†FW62¢&WGW&âFW63°¢&÷FòÒvWE&÷F÷G—Töb‡&÷Fò“°¢Ð¢&WGW&âfö–B°§Ð¦gVæ7F–öâÖ&´6†ævVB‡7FFR’°¢–b‚7FFRæÖöF–f–VEò’°¢7FFRæÖöF–f–VEòÒG'VS°¢–b‡7FFRç&VçEò’°¢Ö&´6†ævVB‡7FFRç&VçEò“°¢Ð¢Ð§Ð¦gVæ7F–öâ&W&T6÷’‡7FFR’°¢–b‚7FFRæ6÷•ò’°¢7FFRæ6÷•òÒ6†ÆÆ÷t6÷’€¢7FFRæ&6UòÀ¢7FFRç66÷Uòæ–ÖÖW%òçW6U7G&–7E6†ÆÆ÷t6÷•ð¢“°¢Ð§Ð§f"–ÖÖW#"Ò6Æ72°¢6öç7G'V7F÷"†6öæf–r’°¢F†—2æWFôg&VW¦UòÒG'VS°¢F†—2çW6U7G&–7E6†ÆÆ÷t6÷•òÒfÇ6S°¢F†—2çW6U7G&–7D—FW&F–öåòÒG'VS°¢F†—2ç&öGV6RÒ†&6RÂ&V6—RÂF6„Æ—7FVæW"’Óâ°¢–b‡G—Vöb&6RÓÓÒ&gVæ7F–öâ"bbG—Vöb&V6—RÓÒ&gVæ7F–öâ"’°¢6öç7BFVfVÇD&6RÒ&V6—S°¢&V6—RÒ&6S°¢6öç7B6VÆc"ÒF†—3°¢&WGW&âgVæ7F–öâ7W'&–VE&öGV6R†&6S"ÒFVfVÇD&6RÂââæ&w2’°¢&WGW&â6VÆc"ç&öGV6R†&6S"Â†G&gB’Óâ&V6—Ræ6ÆÂ‡F†—2ÂG&gBÂââæ&w2’“°¢Ó°¢Ð¢–b‡G—Vöb&V6—RÓÒ&gVæ7F–öâ"¢F–Rƒb“°¢–b‡F6„Æ—7FVæW"ÓÒfö–BbbG—VöbF6„Æ—7FVæW"ÓÒ&gVæ7F–öâ"¢F–Rƒr“°¢ÆWB&W7VÇC°¢–b†—4G&gF&ÆR†&6R’’°¢6öç7B66÷S"ÒVçFW%66÷R‡F†—2“°¢6öç7B&÷‡’Ò7&VFU&÷‡’†&6RÂfö–B“°¢ÆWB†4W'&÷"ÒG'VS°¢G'’°¢&W7VÇBÒ&V6—R‡&÷‡’“°¢†4W'&÷"ÒfÇ6S°¢Òf–æÆÇ’°¢–b††4W'&÷"¢&Wfö¶U66÷R‡66÷S"“°¢VÇ6P¢ÆVfU66÷R‡66÷S"“°¢Ð¢W6UF6†W4–å66÷R‡66÷S"ÂF6„Æ—7FVæW"“°¢&WGW&â&ö6W75&W7VÇB‡&W7VÇBÂ66÷S"“°¢ÒVÇ6R–b‚&6RÇÂG—Vöb&6RÓÒ&ö&¦V7B"’°¢&W7VÇBÒ&V6—R†&6R“°¢–b‡&W7VÇBÓÓÒfö–B¢&W7VÇBÒ&6S°¢–b‡&W7VÇBÓÓÒäõD„”är¢&W7VÇBÒfö–B°¢–b‡F†—2æWFôg&VW¦Uò¢g&VW¦R‡&W7VÇBÂG'VR“°¢–b‡F6„Æ—7FVæW"’°¢6öç7BÒµÓ°¢6öç7B—ÒµÓ°¢vWEÇVv–â‚%F6†W2"’ævVæW&FU&WÆ6VÖVçEF6†W5ò†&6RÂ&W7VÇBÂÂ—“°¢F6„Æ—7FVæW"‡Â—“°¢Ð¢&WGW&â&W7VÇC°¢ÒVÇ6P¢F–RƒÂ&6R“°¢Ó°¢F†—2ç&öGV6Uv—F…F6†W2Ò†&6RÂ&V6—R’Óâ°¢–b‡G—Vöb&6RÓÓÒ&gVæ7F–öâ"’°¢&WGW&â‡7FFRÂââæ&w2’ÓâF†—2ç&öGV6Uv—F…F6†W2‡7FFRÂ†G&gB’Óâ&6R†G&gBÂââæ&w2’“°¢Ð¢ÆWBF6†W2Â–çfW'6UF6†W3°¢6öç7B&W7VÇBÒF†—2ç&öGV6R†&6RÂ&V6—RÂ‡Â—’Óâ°¢F6†W2Ò°¢–çfW'6UF6†W2Ò—°¢Ò“°¢&WGW&â·&W7VÇBÂF6†W2Â–çfW'6UF6†W5Ó°¢Ó°¢–b‡G—Vöb†6öæf–rÓÒçVÆÂòfö–B¢6öæf–ræWFôg&VW¦R’ÓÓÒ&&ööÆVâ"¢F†—2ç6WDWFôg&VW¦R†6öæf–ræWFôg&VW¦R“°¢–b‡G—Vöb†6öæf–rÓÒçVÆÂòfö–B¢6öæf–rçW6U7G&–7E6†ÆÆ÷t6÷’’ÓÓÒ&&ööÆVâ"¢F†—2ç6WEW6U7G&–7E6†ÆÆ÷t6÷’†6öæf–rçW6U7G&–7E6†ÆÆ÷t6÷’“°¢–b‡G—Vöb†6öæf–rÓÒçVÆÂòfö–B¢6öæf–rçW6U7G&–7D—FW&F–öâ’ÓÓÒ&&ööÆVâ"¢F†—2ç6WEW6U7G&–7D—FW&F–öâ†6öæf–rçW6U7G&–7D—FW&F–öâ“°¢Ð¢7&VFTG&gB†&6R’°¢–b‚—4G&gF&ÆR†&6R’¢F–Rƒ‚“°¢–b†—4G&gB†&6R’¢&6RÒ7W'&VçB†&6R“°¢6öç7B66÷S"ÒVçFW%66÷R‡F†—2“°¢6öç7B&÷‡’Ò7&VFU&÷‡’†&6RÂfö–B“°¢&÷‡•´E$eEõ5DDUÒæ—4ÖçVÅòÒG'VS°¢ÆVfU66÷R‡66÷S"“°¢&WGW&â&÷‡“°¢Ð¢f–æ—6„G&gB†G&gBÂF6„Æ—7FVæW"’°¢6öç7B7FFRÒG&gBbbG&gE´E$eEõ5DDUÓ°¢–b‚7FFRÇÂ7FFRæ—4ÖçVÅò¢F–Rƒ’“°¢6öç7B²66÷Uó¢66÷S"ÒÒ7FFS°¢W6UF6†W4–å66÷R‡66÷S"ÂF6„Æ—7FVæW"“°¢&WGW&â&ö6W75&W7VÇB‡fö–BÂ66÷S"“°¢Ð¢ò¢ ¢¢72G'VRFòWFöÖF–6ÆÇ’g&VW¦RÆÂ6÷–W27&VFVB'’–ÖÖW"à¢ ¢¢'’FVfVÇBÂWFòÖg&VW¦–ær—2Væ&ÆVBà¢¢ð¢6WDWFôg&VW¦R‡fÇVR’°¢F†—2æWFôg&VW¦UòÒfÇVS°¢Ð¢ò¢ ¢¢72G'VRFòVæ&ÆR7G&–7B6†ÆÆ÷r6÷’à¢ ¢¢'’FVfVÇBÂ–ÖÖW"FöW2æ÷B6÷’F†Rö&¦V7BFW67&—F÷'27V6‚2vWGFW"Â6WGFW"æBæöâÖVçV×&&ÆR&÷W'F–W2à¢¢ð¢6WEW6U7G&–7E6†ÆÆ÷t6÷’‡fÇVR’°¢F†—2çW6U7G&–7E6†ÆÆ÷t6÷•òÒfÇVS°¢Ð¢ò¢ ¢¢72fÇ6RFòW6Rf7FW"—FW&F–öâF†B6¶—2æöâÖVçVÖW&&ÆR&÷W'F–W0¢¢'WB7F–ÆÂ†æFÆW27–Ö&öÇ2f÷"6ö×F–&–Æ—G’à¢ ¢¢'’FVfVÇBÂ7G&–7B—FW&F–öâ—2Væ&ÆVB†–æ6ÇVFW2ÆÂ÷vâ&÷W'F–W2’à¢¢ð¢6WEW6U7G&–7D—FW&F–öâ‡fÇVR’°¢F†—2çW6U7G&–7D—FW&F–öåòÒfÇVS°¢Ð¢6†÷VÆEW6U7G&–7D—FW&F–öâ‚’°¢&WGW&âF†—2çW6U7G&–7D—FW&F–öåó°¢Ð¢Ç•F6†W2†&6RÂF6†W2’°¢ÆWB“°¢f÷"†’ÒF6†W2æÆVæwF‚Ò²’ãÒ²’ÒÒ’°¢6öç7BF6‚ÒF6†W5¶•Ó°¢–b‡F6‚çF‚æÆVæwF‚ÓÓÒbbF6‚æ÷ÓÓÒ'&WÆ6R"’°¢&6RÒF6‚çfÇVS°¢'&V³°¢Ð¢Ð¢–b†’âÓ’°¢F6†W2ÒF6†W2ç6Æ–6R†’²“°¢Ð¢6öç7BÇ•F6†W4–×ÂÒvWEÇVv–â‚%F6†W2"’æÇ•F6†W5ó°¢–b†—4G&gB†&6R’’°¢&WGW&âÇ•F6†W4–×Â†&6RÂF6†W2“°¢Ð¢&WGW&âF†—2ç&öGV6R€¢&6RÀ¢†G&gB’ÓâÇ•F6†W4–×Â†G&gBÂF6†W2¢“°¢Ð§Ó°¦gVæ7F–öâ7&VFU&÷‡’‡fÇVRÂ&VçB’°¢6öç7BG&gBÒ—4Ö‡fÇVR’òvWEÇVv–â‚$Ö6WB"’ç&÷‡”Öò‡fÇVRÂ&VçB’¢—56WB‡fÇVR’òvWEÇVv–â‚$Ö6WB"’ç&÷‡•6WEò‡fÇVRÂ&VçB’¢7&VFU&÷‡•&÷‡’‡fÇVRÂ&VçB“°¢6öç7B66÷S"Ò&VçBò&VçBç66÷Uò¢vWD7W'&VçE66÷R‚“°¢66÷S"æG&gG5òçW6‚†G&gB“°¢&WGW&âG&gC°§Ð¦gVæ7F–öâ7W'&VçB‡fÇVR’°¢–b‚—4G&gB‡fÇVR’¢F–RƒÂfÇVR“°¢&WGW&â7W'&VçD–×Â‡fÇVR“°§Ð¦gVæ7F–öâ7W'&VçD–×Â‡fÇVR’°¢–b‚—4G&gF&ÆR‡fÇVR’ÇÂ—4g&÷¦Vâ‡fÇVR’¢&WGW&âfÇVS°¢6öç7B7FFRÒfÇVU´E$eEõ5DDUÓ°¢ÆWB6÷“°¢ÆWB7G&–7BÒG'VS°¢–b‡7FFR’°¢–b‚7FFRæÖöF–f–VEò¢&WGW&â7FFRæ&6Uó°¢7FFRæf–æÆ—¦VEòÒG'VS°¢6÷’Ò6†ÆÆ÷t6÷’‡fÇVRÂ7FFRç66÷Uòæ–ÖÖW%òçW6U7G&–7E6†ÆÆ÷t6÷•ò“°¢7G&–7BÒ7FFRç66÷Uòæ–ÖÖW%òç6†÷VÆEW6U7G&–7D—FW&F–öâ‚“°¢ÒVÇ6R°¢6÷’Ò6†ÆÆ÷t6÷’‡fÇVRÂG'VR“°¢Ð¢V6‚€¢6÷’À¢†¶W’Â6†–ÆEfÇVR’Óâ°¢6WB†6÷’Â¶W’Â7W'&VçD–×Â†6†–ÆEfÇVR’“°¢ÒÀ¢7G&–7@¢“°¢–b‡7FFR’°¢7FFRæf–æÆ—¦VEòÒfÇ6S°¢Ð¢&WGW&â6÷“°§Ð¦gVæ7F–öâVæ&ÆUF6†W2‚’°¢6öç7BW'&÷$öfg6WBÒc°¢–b‡&ö6W72æVçbääôDUôTåbÓÒ'&öGV7F–öâ"’°¢W'&÷'2çW6‚€¢u6WG26ææ÷B†fR'&WÆ6R"F6†W2ârÀ¢gVæ7F–öâ†÷’°¢&WGW&â%Vç7W÷'FVBF6‚÷W&F–öã¢"²÷°¢ÒÀ¢gVæ7F–öâ‡Fƒ"’°¢&WGW&â$6ææ÷BÇ’F6‚ÂF‚FöW6âwB&W6öÇfS¢"²Fƒ#°¢ÒÀ¢%F6†–ær&W6W'fVBGG&–'WFW2Æ–¶Rõ÷&÷FõõòÂ&÷F÷G—RæB6öç7G'V7F÷"—2æ÷BÆÆ÷vVB ¢“°¢Ð¢6öç7B$UÄ4RÒ'&WÆ6R#°¢6öç7BDBÒ&FB#°¢6öç7B$TÔõdRÒ'&VÖ÷fR#°¢gVæ7F–öâvVæW&FUF6†W5ò‡7FFRÂ&6UF‚ÂF6†W2Â–çfW'6UF6†W2’°¢7v—F6‚‡7FFRçG—Uò’°¢66R ¢66R# ¢&WGW&âvVæW&FUF6†W4g&öÔ76–væVB€¢7FFRÀ¢&6UF‚À¢F6†W2À¢–çfW'6UF6†W0¢“°¢66R ¢&WGW&âvVæW&FT'&•F6†W2‡7FFRÂ&6UF‚ÂF6†W2Â–çfW'6UF6†W2“°¢66R3 ¢&WGW&âvVæW&FU6WEF6†W2€¢7FFRÀ¢&6UF‚À¢F6†W2À¢–çfW'6UF6†W0¢“°¢Ð¢Ð¢gVæ7F–öâvVæW&FT'&•F6†W2‡7FFRÂ&6UF‚ÂF6†W2Â–çfW'6UF6†W2’°¢ÆWB²&6UòÂ76–væVEòÒÒ7FFS°¢ÆWB6÷•òÒ7FFRæ6÷•ó°¢–b†6÷•òæÆVæwF‚Â&6UòæÆVæwF‚’°¢¶&6UòÂ6÷•õÒÒ¶6÷•òÂ&6UõÓ°¢·F6†W2Â–çfW'6UF6†W5ÒÒ¶–çfW'6UF6†W2ÂF6†W5Ó°¢Ð¢f÷"†ÆWB’Ò²’Â&6UòæÆVæwFƒ²’²²’°¢–b†76–væVEõ¶•Òbb6÷•õ¶•ÒÓÒ&6Uõ¶•Ò’°¢6öç7BFƒ"Ò&6UF‚æ6öæ6B…¶•Ò“°¢F6†W2çW6‚‡°¢÷¢$UÄ4RÀ¢Fƒ¢Fƒ"À¢òòæVVBFòÖ–&R6ÆöæR—BÂ2—B6â–âf7B&RF†R÷&–v–æÂfÇVP¢òòGVRFòF†R&6Rö6÷’–çfW'6–öâBF†R7F'BöbF†—2gVæ7F–öà¢fÇVS¢6ÆöæUF6…fÇVT–dæVVFVB†6÷•õ¶•Ò¢Ò“°¢–çfW'6UF6†W2çW6‚‡°¢÷¢$UÄ4RÀ¢Fƒ¢Fƒ"À¢fÇVS¢6ÆöæUF6…fÇVT–dæVVFVB†&6Uõ¶•Ò¢Ò“°¢Ð¢Ð¢f÷"†ÆWB’Ò&6UòæÆVæwFƒ²’Â6÷•òæÆVæwFƒ²’²²’°¢6öç7BFƒ"Ò&6UF‚æ6öæ6B…¶•Ò“°¢F6†W2çW6‚‡°¢÷¢DBÀ¢Fƒ¢Fƒ"À¢òòæVVBFòÖ–&R6ÆöæR—BÂ2—B6â–âf7B&RF†R÷&–v–æÂfÇVP¢òòGVRFòF†R&6Rö6÷’–çfW'6–öâBF†R7F'BöbF†—2gVæ7F–öà¢fÇVS¢6ÆöæUF6…fÇVT–dæVVFVB†6÷•õ¶•Ò¢Ò“°¢Ð¢f÷"†ÆWB’Ò6÷•òæÆVæwF‚Ò²&6UòæÆVæwF‚ÃÒ“²ÒÖ’’°¢6öç7BFƒ"Ò&6UF‚æ6öæ6B…¶•Ò“°¢–çfW'6UF6†W2çW6‚‡°¢÷¢$TÔõdRÀ¢Fƒ¢Fƒ ¢Ò“°¢Ð¢Ð¢gVæ7F–öâvVæW&FUF6†W4g&öÔ76–væVB‡7FFRÂ&6UF‚ÂF6†W2Â–çfW'6UF6†W2’°¢6öç7B²&6UòÂ6÷•òÒÒ7FFS°¢V6‚‡7FFRæ76–væVEòÂ†¶W’Â76–væVEfÇVR’Óâ°¢6öç7B÷&–ufÇVRÒvWB†&6UòÂ¶W’“°¢6öç7BfÇVRÒvWB†6÷•òÂ¶W’“°¢6öç7B÷Ò76–væVEfÇVRò$TÔõdR¢†2†&6UòÂ¶W’’ò$UÄ4R¢DC°¢–b†÷&–ufÇVRÓÓÒfÇVRbb÷ÓÓÒ$UÄ4R¢&WGW&ã°¢6öç7BFƒ"Ò&6UF‚æ6öæ6B†¶W’“°¢F6†W2çW6‚†÷ÓÓÒ$TÔõdRò²÷ÂFƒ¢Fƒ"Ò¢²÷ÂFƒ¢Fƒ"ÂfÇVRÒ“°¢–çfW'6UF6†W2çW6‚€¢÷ÓÓÒDBò²÷¢$TÔõdRÂFƒ¢Fƒ"Ò¢÷ÓÓÒ$TÔõdRò²÷¢DBÂFƒ¢Fƒ"ÂfÇVS¢6ÆöæUF6…fÇVT–dæVVFVB†÷&–ufÇVR’Ò¢²÷¢$UÄ4RÂFƒ¢Fƒ"ÂfÇVS¢6ÆöæUF6…fÇVT–dæVVFVB†÷&–ufÇVR’Ð¢“°¢Ò“°¢Ð¢gVæ7F–öâvVæW&FU6WEF6†W2‡7FFRÂ&6UF‚ÂF6†W2Â–çfW'6UF6†W2’°¢ÆWB²&6UòÂ6÷•òÒÒ7FFS°¢ÆWB’Ò°¢&6Uòæf÷$V6‚‚‡fÇVR’Óâ°¢–b‚6÷•òæ†2‡fÇVR’’°¢6öç7BFƒ"Ò&6UF‚æ6öæ6B…¶•Ò“°¢F6†W2çW6‚‡°¢÷¢$TÔõdRÀ¢Fƒ¢Fƒ"À¢fÇVP¢Ò“°¢–çfW'6UF6†W2çVç6†–gB‡°¢÷¢DBÀ¢Fƒ¢Fƒ"À¢fÇVP¢Ò“°¢Ð¢’²³°¢Ò“°¢’Ò°¢6÷•òæf÷$V6‚‚‡fÇVR’Óâ°¢–b‚&6Uòæ†2‡fÇVR’’°¢6öç7BFƒ"Ò&6UF‚æ6öæ6B…¶•Ò“°¢F6†W2çW6‚‡°¢÷¢DBÀ¢Fƒ¢Fƒ"À¢fÇVP¢Ò“°¢–çfW'6UF6†W2çVç6†–gB‡°¢÷¢$TÔõdRÀ¢Fƒ¢Fƒ"À¢fÇVP¢Ò“°¢Ð¢’²³°¢Ò“°¢Ð¢gVæ7F–öâvVæW&FU&WÆ6VÖVçEF6†W5ò†&6UfÇVRÂ&WÆ6VÖVçBÂF6†W2Â–çfW'6UF6†W2’°¢F6†W2çW6‚‡°¢÷¢$UÄ4RÀ¢Fƒ¢µÒÀ¢fÇVS¢&WÆ6VÖVçBÓÓÒäõD„”äròfö–B¢&WÆ6VÖVç@¢Ò“°¢–çfW'6UF6†W2çW6‚‡°¢÷¢$UÄ4RÀ¢Fƒ¢µÒÀ¢fÇVS¢&6UfÇVP¢Ò“°¢Ð¢gVæ7F–öâÇ•F6†W5ò†G&gBÂF6†W2’°¢F6†W2æf÷$V6‚‚‡F6‚’Óâ°¢6öç7B²Fƒ¢Fƒ"Â÷ÒÒF6ƒ°¢ÆWB&6RÒG&gC°¢f÷"†ÆWB’Ò²’ÂFƒ"æÆVæwF‚Ò²’²²’°¢6öç7B&VçEG—RÒvWD&6‡G—R†&6R“°¢ÆWBÒFƒ%¶•Ó°¢–b‡G—VöbÓÒ'7G&–ær"bbG—VöbÓÒ&çVÖ&W""’°¢Ò""²°¢Ð¢–b‚‡&VçEG—RÓÓÒÇÂ&VçEG—RÓÓÒ’bb‡ÓÓÒ%õ÷&÷Fõõò"ÇÂÓÓÒ&6öç7G'V7F÷""’¢F–R†W'&÷$öfg6WB²2“°¢–b‡G—Vöb&6RÓÓÒ&gVæ7F–öâ"bbÓÓÒ'&÷F÷G—R"¢F–R†W'&÷$öfg6WB²2“°¢&6RÒvWB†&6RÂ“°¢–b‡G—Vöb&6RÓÒ&ö&¦V7B"¢F–R†W'&÷$öfg6WB²"ÂFƒ"æ¦ö–â‚"ò"’“°¢Ð¢6öç7BG—S"ÒvWD&6‡G—R†&6R“°¢6öç7BfÇVRÒFVW6ÆöæUF6…fÇVR‡F6‚çfÇVR“°¢6öç7B¶W’ÒFƒ%·Fƒ"æÆVæwF‚ÒÓ°¢7v—F6‚†÷’°¢66R$UÄ4S ¢7v—F6‚‡G—S"’°¢66R# ¢&WGW&â&6Rç6WB†¶W’ÂfÇVR“°¢66R3 ¢F–R†W'&÷$öfg6WB“°¢FVfVÇC ¢&WGW&â&6U¶¶W•ÒÒfÇVS°¢Ð¢66RDC ¢7v—F6‚‡G—S"’°¢66R ¢&WGW&â¶W’ÓÓÒ"Ò"ò&6RçW6‚‡fÇVR’¢&6Rç7Æ–6R†¶W’ÂÂfÇVR“°¢66R# ¢&WGW&â&6Rç6WB†¶W’ÂfÇVR“°¢66R3 ¢&WGW&â&6RæFB‡fÇVR“°¢FVfVÇC ¢&WGW&â&6U¶¶W•ÒÒfÇVS°¢Ð¢66R$TÔõdS ¢7v—F6‚‡G—S"’°¢66R ¢&WGW&â&6Rç7Æ–6R†¶W’Â“°¢66R# ¢&WGW&â&6RæFVÆWFR†¶W’“°¢66R3 ¢&WGW&â&6RæFVÆWFR‡F6‚çfÇVR“°¢FVfVÇC ¢&WGW&âFVÆWFR&6U¶¶W•Ó°¢Ð¢FVfVÇC ¢F–R†W'&÷$öfg6WB²Â÷“°¢Ð¢Ò“°¢&WGW&âG&gC°¢Ð¢gVæ7F–öâFVW6ÆöæUF6…fÇVR†ö&¢’°¢–b‚—4G&gF&ÆR†ö&¢’¢&WGW&âö&£°¢–b„'&’æ—4'&’†ö&¢’¢&WGW&âö&¢æÖ†FVW6ÆöæUF6…fÇVR“°¢–b†—4Ö†ö&¢’¢&WGW&âæWrÖ€¢'&’æg&öÒ†ö&¢æVçG&–W2‚’’æÖ‚…¶²ÂeÒ’Óâ¶²ÂFVW6ÆöæUF6…fÇVR‡b•Ò¢“°¢–b†—56WB†ö&¢’¢&WGW&âæWr6WB„'&’æg&öÒ†ö&¢’æÖ†FVW6ÆöæUF6…fÇVR’“°¢6öç7B6ÆöæVBÒö&¦V7Bæ7&VFR†vWE&÷F÷G—Töb†ö&¢’“°¢f÷"†6öç7B¶W’–âö&¢¢6ÆöæVE¶¶W•ÒÒFVW6ÆöæUF6…fÇVR†ö&¥¶¶W•Ò“°¢–b††2†ö&¢ÂE$eD$ÄR’¢6ÆöæVE´E$eD$ÄUÒÒö&¥´E$eD$ÄUÓ°¢&WGW&â6ÆöæVC°¢Ð¢gVæ7F–öâ6ÆöæUF6…fÇVT–dæVVFVB†ö&¢’°¢–b†—4G&gB†ö&¢’’°¢&WGW&âFVW6ÆöæUF6…fÇVR†ö&¢“°¢ÒVÇ6P¢&WGW&âö&£°¢Ð¢ÆöEÇVv–â‚%F6†W2"Â°¢Ç•F6†W5òÀ¢vVæW&FUF6†W5òÀ¢vVæW&FU&WÆ6VÖVçEF6†W5ð¢Ò“°§Ð§f"–ÖÖW"ÒæWr–ÖÖW#"‚“°¦–ÖÖW"ç&öGV6S°§f"&öGV6Uv—F…F6†W2Òò¢õõU$Uõò¢ò–ÖÖW"ç&öGV6Uv—F…F6†W2æ&–æB€¢–ÖÖW ¢“°¦Væ&ÆUF6†W2‚“°¦6Æ72F6„Ç”W'&÷"W‡FVæG2W'&÷"°¢6öç7G'V7F÷"†ÖW76vRÂ6öFS"Ò$”ådÄ”EõD4‚"ÂFƒ"’°¢7WW"†ÖW76vR“°¢F†—2æ6öFRÒ6öFS#°¢F†—2çF‚ÒFƒ#°¢F†—2ææÖRÒ%F6„Ç”W'&÷"#°¢Ð§Ð¦6öç7B$ôõEôd”TÄE2Òò¢õõU$Uõò¢òæWr6WB…²'F—FÆR"Â&ÖWFFF"Â&æöFW2"Â&VFvW2"Â'f&–&ÆW2"Â&6ö×WFF–öç2"Â&ææ÷FF–öç2"Â&76WG2"Â'6÷W&6W2"Â'F†VÖR%Ò“°¦6öç7BäôDUôd”TÄE2Òò¢õõU$Uõò¢òæWr6WB…²'G—R"Â&6ö×öæVçEfW'6–öâ"Â'&VçD–B"Â'G&ç6f÷&Ò"Â'¢"Â&Æö6¶VB"Â&†–FFVâ"Â'&÷2"Â'7G–ÆR"Â&&–æF–æw2"Â'6÷W&6T–G2%Ò“°¦6öç7B4ôÄÄT5D”ôå2Òò¢õõU$Uõò¢òæWr6WB…²&æöFW2"Â&VFvW2"Â'f&–&ÆW2"Â&6ö×WFF–öç2"Â&ææ÷FF–öç2"Â&76WG2"Â'6÷W&6W2%Ò“°¦gVæ7F–öâ'6Uö–çFW"‡Fƒ"’°¢–b‚Fƒ"ÇÂFƒ"ç7F'G5v—F‚‚"ò"’’F‡&÷ræWrF6„Ç”W'&÷"†¥4ôâö–çFW"×W7B7F'Bv—F‚"ò#¢G·Fƒ'ÖÂ%D…õt„•DTÄ•5B"“°¢6öç7B'G2ÒFƒ"ç6Æ–6Rƒ’ç7Æ—B‚"ò"’æÖ‚‡’Óâç&WÆ6R‚÷ãörÂ"ò"’ç&WÆ6R‚÷ãörÂ'â"’“°¢–b‡'G2æÆVæwF‚âB’F‡&÷ræWrF6„Ç”W'&÷"†F‚FWF‚W†6VVG2C¢G·Fƒ'ÖÂ%D…õt„•DTÄ•5B"ÂFƒ"“°¢f÷"†6öç7B'Böb'G2’°¢–b„DätU$õU5ô´U•2æ†2‡'B’’F‡&÷ræWrF6„Ç”W'&÷"†FævW&÷W2F‚¶W’"G·'GÒ"—2f÷&&–FFVæÂ$DätU$õU5ô´U’"ÂFƒ"“°¢Ð¢&WGW&â'G3°§Ð¦gVæ7F–öâö–çFW$öb‡'G2’°¢&WGW&â"ò"²'G2æÖ‚‡’Óâ7G&–ær‡’ç&WÆ6R‚÷âörÂ'ã"’ç&WÆ6R‚õÂòörÂ'ã"’’æ¦ö–â‚"ò"“°§Ð¦gVæ7F–öâ76W'EF„ÆÆ÷vVB†÷’°¢6öç7B'G2Ò'6Uö–çFW"†÷çF‚“°¢6öç7B&ö÷BÒ'G5³Ó°¢–b‚$ôõEôd”TÄE2æ†2‡&ö÷B’’F‡&÷ræWrF6„Ç”W'&÷"†&ö÷Bf–VÆB"G·&ö÷GÒ"—2æ÷BF6†&ÆVÂ%D…õt„•DTÄ•5B"Â÷çF‚“°¢–b‡&ö÷BÓÓÒ&ÖWFFF"’°¢–b‡'G2æÆVæwF‚ÓÒ"ÇÂ'G5³ÒÓÒ&FW67&—F–öâ"’F‡&÷ræWrF6„Ç”W'&÷"‚$öæÇ’öÖWFFFöFW67&—F–öâ—2F6†&ÆRVæFW"ÖWFFF"Â%D…õt„•DTÄ•5B"Â÷çF‚“°¢&WGW&â'G3°¢Ð¢–b‡&ö÷BÓÓÒ'F—FÆR"’°¢–b‡'G2æÆVæwF‚ÓÒ’F‡&÷ræWrF6„Ç”W'&÷"‚$öæÇ’÷F—FÆR—G6VÆb—2F6†&ÆR"Â%D…õt„•DTÄ•5B"Â÷çF‚“°¢&WGW&â'G3°¢Ð¢–b‡&ö÷BÓÓÒ'F†VÖR"’°¢–b‡'G2æÆVæwF‚Â"ÇÂ'G5³ÒÓÒ'&W6WB"bb'G5³ÒÓÒ&÷fW'&–FW2"’F‡&÷ræWrF6„Ç”W'&÷"‚$öæÇ’F†VÖRç&W6WB÷"F†VÖRæ÷fW'&–FW2—2F6†&ÆR"Â%D…õt„•DTÄ•5B"Â÷çF‚“°¢&WGW&â'G3°¢Ð¢–b‚4ôÄÄT5D”ôå2æ†2‡&ö÷B’ÇÂ'G2æÆVæwF‚Â"’F‡&÷ræWrF6„Ç”W'&÷"†6ææ÷B&WÆ6Rv†öÆR6öÆÆV7F–öâG¶÷çF‡Ó²F&vWB7F&ÆRö&¦V7B”FÂ%D…õt„•DTÄ•5B"Â÷çF‚“°¢6öç7Bö&¤–BÒ'G5³Ó°¢–b‚”EõEDU$âçFW7B†ö&¤–B’’F‡&÷ræWrF6„Ç”W'&÷"†–çfÆ–Bö&¦V7B”B–âFƒ¢"G¶ö&¤–GÒ&Â$”ådÄ”Eô”B"Â÷çF‚“°¢–b‡&ö÷BÓÓÒ&æöFW2"’°¢–b‡'G2æÆVæwF‚ÓÓÒ"bb÷æ÷ÓÒ&FB"bb÷æ÷ÓÒ'&VÖ÷fR"’F‡&÷ræWrF6„Ç”W'&÷"‚%&WÆ6Röâv†öÆRæöFR×W7BF&vWBf–VÆB÷"W6RFB÷&VÖ÷fRv—F‚W‡Æ–6—BgVÆÂö&¦V7B"Â%D…õt„•DTÄ•5B"Â÷çF‚“°¢–b‡'G2æÆVæwF‚ãÒ2bbäôDUôd”TÄE2æ†2‡'G5³%Ò’’F‡&÷ræWrF6„Ç”W'&÷"†æöFRf–VÆB"G·'G5³%×Ò"—2æ÷BF6†&ÆVÂ%D…õt„•DTÄ•5B"Â÷çF‚“°¢Ð¢&WGW&â'G3°§Ð¦gVæ7F–öâFVWWVÂ†Â"’°¢–b†ÓÓÒ"’&WGW&âG'VS°¢–b‡G—VöbÓÒG—Vöb"ÇÂÓÓÒçVÆÂÇÂ"ÓÓÒçVÆÂÇÂG—VöbÓÒ&ö&¦V7B"’&WGW&âfÇ6S°¢–b„'&’æ—4'&’†’ÓÒ'&’æ—4'&’†"’’&WGW&âfÇ6S°¢–b„'&’æ—4'&’†’bb'&’æ—4'&’†"’’°¢&WGW&âæÆVæwF‚ÓÓÒ"æÆVæwF‚bbæWfW'’‚‡bÂ’’ÓâFVWWVÂ‡bÂ%¶•Ò’“°¢Ð¢6öç7B¶Òö&¦V7Bæ¶W—2†“°¢6öç7B¶"Òö&¦V7Bæ¶W—2†"“°¢–b†¶æÆVæwF‚ÓÒ¶"æÆVæwF‚’&WGW&âfÇ6S°¢&WGW&â¶æWfW'’‚†²’Óâö&¦V7Bç&÷F÷G—Ræ†4÷vå&÷W'G’æ6ÆÂ†"Â²’bbFVWWVÂ†¶µÒÂ%¶µÒ’“°§Ð¦gVæ7F–öâÇ”öæR†G&gBÂ÷’°¢6öç7B'G2Ò'6Uö–çFW"†÷çF‚“°¢ÆWBF&vWBÒG&gC°¢f÷"†ÆWB’Ò²’Â'G2æÆVæwF‚Ò²’²²’°¢6öç7B¶W’Ò'G5¶•Ó°¢–b‡F&vWBÓÓÒçVÆÂÇÂG—VöbF&vWBÓÒ&ö&¦V7B"’F‡&÷ræWrF6„Ç”W'&÷"†6ææ÷BG&fW'6RæöâÖ6öçF–æW"BG·ö–çFW$öb‡'G2ç6Æ–6RƒÂ’²’—ÖÂ%D…ôäõEôdõTäB"Â÷çF‚“°¢–b„'&’æ—4'&’‡F&vWB’’°¢6öç7B–G‚ÒçVÖ&W"†¶W’“°¢–b‚çVÖ&W"æ—4–çFVvW"†–G‚’ÇÂ–G‚ÂÇÂ–G‚ãÒF&vWBæÆVæwF‚’F‡&÷ræWrF6„Ç”W'&÷"†'&’–æFW‚÷WBöb&÷VæG3¢G¶¶W—ÖÂ%D…ôõUEôôeô$õTäE2"Â÷çF‚“°¢F&vWBÒF&vWE¶–G…Ó°¢ÒVÇ6R°¢–b‚ö&¦V7Bç&÷F÷G—Ræ†4÷vå&÷W'G’æ6ÆÂ‡F&vWBÂ¶W’’’F‡&÷ræWrF6„Ç”W'&÷"†F‚FöW2æ÷BW†—7C¢G·ö–çFW$öb‡'G2ç6Æ–6RƒÂ’²’—ÖÂ%D…ôäõEôdõTäB"Â÷çF‚“°¢F&vWBÒF&vWE¶¶W•Ó°¢Ð¢Ð¢6öç7BÆ7BÒ'G5·'G2æÆVæwF‚ÒÓ°¢–b‡F&vWBÓÓÒçVÆÂÇÂG—VöbF&vWBÓÒ&ö&¦V7B"’F‡&÷ræWrF6„Ç”W'&÷"†F&vWB&VçB—2æ÷B6öçF–æW#¢G¶÷çF‡ÖÂ%D…ôäõEôdõTäB"Â÷çF‚“°¢6öç7BfÇVRÒ÷æ÷ÓÓÒ&FB"ÇÂ÷æ÷ÓÓÒ'&WÆ6R"ÇÂ÷æ÷ÓÓÒ'FW7B"ò7G'V7GW&VD6ÆöæR†÷çfÇVR’¢fö–B°¢–b„'&’æ—4'&’‡F&vWB’’°¢–b†Æ7BÓÓÒ"Ò"bb÷æ÷ÓÓÒ&FB"’°¢F&vWBçW6‚‡fÇVR“°¢&WGW&ã°¢Ð¢6öç7B–G‚ÒçVÖ&W"†Æ7B“°¢–b‚çVÖ&W"æ—4–çFVvW"†–G‚’ÇÂ–G‚ÂÇÂ†÷æ÷ÓÓÒ&FB"ò–G‚âF&vWBæÆVæwF‚¢–G‚ãÒF&vWBæÆVæwF‚’’°¢F‡&÷ræWrF6„Ç”W'&÷"†'&’–æFW‚÷WBöb&÷VæG3¢G¶Æ7GÖÂ%D…ôõUEôôeô$õTäE2"Â÷çF‚“°¢Ð¢–b†÷æ÷ÓÓÒ&FB"’F&vWBç7Æ–6R†–G‚ÂÂfÇVR“°¢VÇ6R–b†÷æ÷ÓÓÒ'&VÖ÷fR"’F&vWBç7Æ–6R†–G‚Â“°¢VÇ6R–b†÷æ÷ÓÓÒ'&WÆ6R"’F&vWE¶–G…ÒÒfÇVS°¢VÇ6R–b†÷æ÷ÓÓÒ'FW7B"bbFVWWVÂ‡F&vWE¶–G…ÒÂfÇVR’’F‡&÷ræWrF6„Ç”W'&÷"‚'FW7B÷W&F–öâf–ÆVB"Â%DU5Eôd”ÄTB"Â÷çF‚“°¢&WGW&ã°¢Ð¢6öç7Bö&¢ÒF&vWC°¢6öç7BW†—7G2Òö&¦V7Bç&÷F÷G—Ræ†4÷vå&÷W'G’æ6ÆÂ†ö&¢ÂÆ7B“°¢–b†÷æ÷ÓÓÒ'&VÖ÷fR"ÇÂ÷æ÷ÓÓÒ'&WÆ6R"ÇÂ÷æ÷ÓÓÒ'FW7B"’°¢–b‚W†—7G2’F‡&÷ræWrF6„Ç”W'&÷"†6ææ÷BG¶÷æ÷ÒæöâÖW†—7FVçB¶W’"G¶Æ7GÒ&Â%D…ôäõEôdõTäB"Â÷çF‚“°¢Ð¢–b†÷æ÷ÓÓÒ&FB"’ö&¥¶Æ7EÒÒfÇVS°¢VÇ6R–b†÷æ÷ÓÓÒ'&WÆ6R"’ö&¥¶Æ7EÒÒfÇVS°¢VÇ6R–b†÷æ÷ÓÓÒ'&VÖ÷fR"’FVÆWFRö&¥¶Æ7EÓ°¢VÇ6R–b†÷æ÷ÓÓÒ'FW7B"bbFVWWVÂ†ö&¥¶Æ7EÒÂfÇVR’’F‡&÷ræWrF6„Ç”W'&÷"†FW7B÷W&F–öâf–ÆVBBG¶÷çF‡ÖÂ%DU5Eôd”ÄTB"Â÷çF‚“°§Ð¦gVæ7F–öâ'6T÷W&F–öç2‡&r’°¢6öç7B÷2ÒµÓ°¢f÷"†6öç7B—FVÒöb&r’°¢–b‚—5F6„÷W&F–öâ†—FVÒ’’F‡&÷ræWrF6„Ç”W'&÷"‚$–çfÆ–B$d3c“"÷W&F–öâö&¦V7B"“°¢76W'EF„ÆÆ÷vVB†—FVÒ“°¢÷2çW6‚†—FVÒ“°¢Ð¢–b†÷2æÆVæwF‚ÓÓÒ’F‡&÷ræWrF6„Ç”W'&÷"‚%G&ç67F–öâ×W7B6öçF–âBÆV7BöæR÷W&F–öâ"Â$TÕE•õE$å45D”ôâ"“°¢–b†÷2æÆVæwF‚âVS2’F‡&÷ræWrF6„Ç”W'&÷"‚%G&ç67F–öâW†6VVG2S÷W&F–öâÆ–Ö—B"“°¢&WGW&â÷3°§Ð¦gVæ7F–öâF6†W5Fô÷2‡F6†W2’°¢6öç7B÷WBÒµÓ°¢f÷"†6öç7BöbF6†W2’°¢6öç7BFƒ"Òö–çFW$öb‡çF‚“°¢–b‡æ÷ÓÓÒ'&WÆ6R"’÷WBçW6‚‡²÷¢'&WÆ6R"ÂFƒ¢Fƒ"ÂfÇVS¢7G'V7GW&VD6ÆöæR‡çfÇVR’Ò“°¢VÇ6R–b‡æ÷ÓÓÒ&FB"’÷WBçW6‚‡²÷¢&FB"ÂFƒ¢Fƒ"ÂfÇVS¢7G'V7GW&VD6ÆöæR‡çfÇVR’Ò“°¢VÇ6R–b‡æ÷ÓÓÒ'&VÖ÷fR"’÷WBçW6‚‡²÷¢'&VÖ÷fR"ÂFƒ¢Fƒ"Ò“°¢Ð¢&WGW&â÷WC°§Ð¦gVæ7F–öâÇ•F6„÷W&F–öç2†Fö2Â&t÷2’°¢6öç7B÷2Ò'6T÷W&F–öç2‡&t÷2“°¢6öç7B¶æW‡C"ÂF6†W2Â–çfW'6UF6†W5ÒÒ&öGV6Uv—F…F6†W2†Fö2Â†G&gB’Óâ°¢f÷"†6öç7B÷öb÷2’Ç”öæR†G&gBÂ÷“°¢Ò“°¢6öç7BffV7FVBÒò¢õõU$Uõò¢òæWr6WB‚“°¢f÷"†6öç7B÷öb²ââæ÷2ÂââçF6†W5Fô÷2‡F6†W2•Ò’°¢6öç7B'G2Ò÷çF‚ç6Æ–6Rƒ’ç7Æ—B‚"ò"“°¢–b„4ôÄÄT5D”ôå2æ†2‡'G5³Ò’bb'G5³Ò’ffV7FVBæFB†G·'G5³×ÒòG·'G5³×Ö“°¢VÇ6RffV7FVBæFB‡'G5³Ò“°¢Ð¢&WGW&â°¢Fö7VÖVçC¢æW‡C"À¢÷W&F–öç3¢F6†W5Fô÷2‡F6†W2’À¢–çfW'6T÷W&F–öç3¢–çfW'6UF6†W2æÆVæwF‚ò&WfW'6T÷&FW"‡F6†W5Fô÷2†–çfW'6UF6†W2’ÂF6†W5Fô÷2‡F6†W2’’¢µÒÀ¢ffV7FVDö&¦V7G3¢²ââæffV7FVEÒç6÷'B‚¢Ó°§Ð¦gVæ7F–öâ&WfW'6T÷&FW"†–çfW'6RÂöf÷'v&B’°¢&WGW&â–çfW'6S°§Ð¦gVæ7F–öâ6ÆöæR‡b’°¢&WGW&â7G'V7GW&VD6ÆöæR‡b“°§Ð¦gVæ7F–öâvWDB†Fö2Â'G2’°¢ÆWB7W"ÒFö3°¢f÷"†6öç7Böb'G2’°¢–b‚7W"ÇÂG—Vöb7W"ÓÒ&ö&¦V7B"’&WGW&âfö–B°¢7W"Ò7W%·Ó°¢Ð¢&WGW&â7W#°§Ð¦gVæ7F–öâ6ö×WFTv†÷7D6†ævW2†&6RÂ÷2’°¢6öç7BÆ–VBÒÇ•F6„÷W&F–öç2†&6RÂ÷2“°¢6öç7BÖ"Òò¢õõU$Uõò¢òæWrÖ‚“°¢f÷"†6öç7Bö&¤¶W’öbÆ–VBæffV7FVDö&¦V7G2’°¢6öç7B'G2Òö&¤¶W’ç7Æ—B‚"ò"“°¢6öç7B&Vf÷&RÒ'G2æÆVæwF‚ÓÓÒ"òvWDB†&6RÂ'G2’¢vWDB†&6RÂ¶ö&¤¶W•Ò“°¢6öç7BgFW"Ò'G2æÆVæwF‚ÓÓÒ"òvWDB†Æ–VBæFö7VÖVçBÂ'G2’¢vWDB†Æ–VBæFö7VÖVçBÂ¶ö&¤¶W•Ò“°¢6öç7B¶–æBÒ&Vf÷&RÓÓÒfö–Bò&FFVB"¢gFW"ÓÓÒfö–Bò&FVÆWFVB"¢&ÖöF–f–VB#°¢6öç7B÷–æF–6W2ÒµÓ°¢6öç7BF‡2ÒµÓ°¢÷2æf÷$V6‚‚†÷Â–G‚’Óâ°¢6öç7B6Vw2Ò÷çF‚ç6Æ–6Rƒ’ç7Æ—B‚"ò"“°¢6öç7B¶W’Ò'G2æÆVæwF‚ÓÓÒ"òG·6Vw5³×ÒòG·6Vw5³×Ö¢6Vw5³Ó°¢–b†¶W’ÓÓÒö&¤¶W’’°¢÷–æF–6W2çW6‚†–G‚“°¢F‡2çW6‚†÷çF‚“°¢Ð¢Ò“°¢Ö"ç6WB†ö&¤¶W’Â²ö&¦V7D¶W“¢ö&¤¶W’Â¶–æBÂ&Vf÷&S¢&Vf÷&RÓÓÒfö–Bòfö–B¢6ÆöæR†&Vf÷&R’ÂgFW#¢gFW"ÓÓÒfö–Bòfö–B¢6ÆöæR†gFW"’ÂF‡2Â÷–æF–6W2Ò“°¢Ð¢&WGW&â²v†÷7C¢²ââæÖ"çfÇVW2‚•ÒÂ–çfW'6S¢Æ–VBæ–çfW'6T÷W&F–öç2ÂffV7FVC¢Æ–VBæffV7FVDö&¦V7G2Ó°§Ð¦gVæ7F–öâW‡æD666FT÷W&F–öç2†Fö2Â&t÷2’°¢6öç7B÷WBÒ&t÷2æÖ‚†ò’Óâ6ÆöæR†ò’“°¢6öç7BFVÆWFVDæöFW2Òò¢õõU$Uõò¢òæWr6WB‚“°¢6öç7BFVÆWFVE6÷W&6W2Òò¢õõU$Uõò¢òæWr6WB‚“°¢f÷"†6öç7B÷öb÷WB’°¢–b†÷æ÷ÓÒ'&VÖ÷fR"’6öçF–çVS°¢6öç7BÔæöFRÒ÷çF‚æÖF6‚‚õåÂöæöFW5Âò…µâõÒ²’Bò“°¢–b†ÔæöFR’FVÆWFVDæöFW2æFB†ÔæöFU³Ò“°¢6öç7BÕ7&2Ò÷çF‚æÖF6‚‚õåÂ÷6÷W&6W5Âò…µâõÒ²’Bò“°¢–b†Õ7&2’FVÆWFVE6÷W&6W2æFB†Õ7&5³Ò“°¢Ð¢ÆWB6†ævVBÒG'VS°¢v†–ÆR†6†ævVB’°¢6†ævVBÒfÇ6S°¢f÷"†6öç7B¶–C"ÂåÒöbö&¦V7BæVçG&–W2†Fö2ææöFW2’’°¢–b‚FVÆWFVDæöFW2æ†2†–C"’bbâç&VçD–BbbFVÆWFVDæöFW2æ†2†âç&VçD–B’’°¢FVÆWFVDæöFW2æFB†–C"“°¢6†ævVBÒG'VS°¢Ð¢Ð¢Ð¢f÷"†6öç7B–C"öbFVÆWFVDæöFW2’°¢–b‚÷WBç6öÖR‚†ò’Óâòæ÷ÓÓÒ'&VÖ÷fR"bbòçF‚ÓÓÒöæöFW2òG¶–C'Ö’’÷WBçW6‚‡²÷¢'&VÖ÷fR"ÂFƒ¢öæöFW2òG¶–C'ÖÒ“°¢Ð¢6öç7B†5F„÷Ò‡&Vf—‚’Óâ÷WBç6öÖR‚†ò’ÓâòçF‚ÓÓÒ&Vf—‚ÇÂòçF‚ç7F'G5v—F‚†G·&Vf—‡Òö’“°¢f÷"†6öç7B¶V–BÂUÒöbö&¦V7BæVçG&–W2†Fö2æVFvW2’’°¢–b†FVÆWFVDæöFW2æ†2†Rç6÷W&6RææöFT–B’ÇÂFVÆWFVDæöFW2æ†2†RçF&vWBææöFT–B’’°¢6öç7BÒöVFvW2òG¶V–GÖ°¢–b‚†5F„÷‡’’÷WBçW6‚‡²÷¢'&VÖ÷fR"ÂFƒ¢Ò“°¢Ð¢Ð¢f÷"†6öç7B¶–BÂÒöbö&¦V7BæVçG&–W2†Fö2æææ÷FF–öç2’’°¢–b†çF&vWD–BbbFVÆWFVDæöFW2æ†2†çF&vWD–B’’°¢6öç7B÷'†âÒ²ââæÂF&vWD–C¢çVÆÂÂ÷&–v–æÅF&vWD–C¢çF&vWD–BÓ°¢–b‚†5F„÷†öææ÷FF–öç2òG¶–GÖ’’÷WBçW6‚‡²÷¢'&WÆ6R"ÂFƒ¢öææ÷FF–öç2òG¶–GÖÂfÇVS¢÷'†âÒ“°¢Ð¢Ð¢–b†FVÆWFVE6÷W&6W2ç6—¦R’°¢f÷"†6öç7B¶æ–BÂåÒöbö&¦V7BæVçG&–W2†Fö2ææöFW2’’°¢–b†FVÆWFVDæöFW2æ†2†æ–B’’6öçF–çVS°¢6öç7BæW‡E6÷W&6W2Òâç6÷W&6T–G2æf–ÇFW"‚‡2’ÓâFVÆWFVE6÷W&6W2æ†2‡2’“°¢–b†æW‡E6÷W&6W2æÆVæwF‚ÓÒâç6÷W&6T–G2æÆVæwF‚bb†5F„÷†öæöFW2òG¶æ–GÒ÷6÷W&6T–G6’’°¢÷WBçW6‚‡²÷¢'&WÆ6R"ÂFƒ¢öæöFW2òG¶æ–GÒ÷6÷W&6T–G6ÂfÇVS¢æW‡E6÷W&6W2Ò“°¢Ð¢Ð¢Ð¢&WGW&â÷WC°§Ð¦6Æ72Fö7VÖVçDVæv–æR°¢6öç7G'V7F÷"†÷F–öç2Ò·ÒÂW&Ö—76–öç2’°¢õ÷V&Æ–4f–VÆB‡F†—2Â&Fö72"Âò¢õõU$Uõò¢òæWrÖ‚’“°¢õ÷V&Æ–4f–VÆB‡F†—2Â'G„Æör"Âò¢õõU$Uõò¢òæWrÖ‚’“°¢õ÷V&Æ–4f–VÆB‡F†—2Â&WfVçG2"Âò¢õõU$Uõò¢òæWrÖ‚’“°¢õ÷V&Æ–4f–VÆB‡F†—2Â'6W"Â“°¢õ÷V&Æ–4f–VÆB‡F†—2Â'&Wf–Ww2"Âò¢õõU$Uõò¢òæWrÖ‚’“°¢õ÷V&Æ–4f–VÆB‡F†—2Â'VæFõ7F6²"Âò¢õõU$Uõò¢òæWrÖ‚’“°¢õ÷V&Æ–4f–VÆB‡F†—2Â'&VFõ7F6²"Âò¢õõU$Uõò¢òæWrÖ‚’“°¢õ÷V&Æ–4f–VÆB‡F†—2Â&Æ7Ew&—FW""Âò¢õõU$Uõò¢òæWrÖ‚’“°¢õ÷V&Æ–4f–VÆB‡F†—2Â&Æ—7FVæW'2"Âò¢õõU$Uõò¢òæWrÖ‚’“°¢õ÷V&Æ–4f–VÆB‡F†—2Â'W&Ö—76–öç2"“°¢F†—2æ÷F–öç2Ò÷F–öç3°¢F†—2çW&Ö—76–öç2ÒW&Ö—76–öç2óò‚‚’ÓâG'VR“°¢Ð¢æ÷r‚’°¢&WGW&âF†—2æ÷F–öç2æ6Æö6²òF†—2æ÷F–öç2æ6Æö6²‚’¢‚ò¢õõU$Uõò¢òæWrFFR‚’’çFô•4õ7G&–ær‚“°¢Ð¢76W'D66W72†7F÷$–BÂ–C"’°¢–b‚F†—2çW&Ö—76–öç2†7F÷$–BÂ–C"’’F‡&÷ræWrW'&÷"†U$Ô•54”ôåôDTä”TC¢7F÷""G¶7F÷$–GÒ"6ææ÷B66W72Fö7VÖVçB"G¶–C'Ò&“°¢Ð¢7–æ2WD–æ—F–Â†Fö2Â÷G2Ò·Ò’°¢f"ö"Âö##°¢F†—2æ76W'EfÆ–B†Fö2“°¢6öç7B7F÷&VBÒF†—2æf–æÆ—¦T6æF–FFR†Fö2Â6ÆöæR†Fö2’ÂfÇ6R“°¢–b†÷G2çW'6—7BÓÒfÇ6R’v—B‚…ö#"Ò…ö"ÒF†—2æ÷F–öç2’çW'6—7B’ÓÒçVÆÂòfö–B¢ö#"æ6ÆÂ…ö"Â6ÆöæR‡7F÷&VB’Âfö–BÂfö–BÂ²VæFó¢µÒÂ&VFó¢µÒÂw&—FW'3¢µÒÒ’“°¢F†—2æFö72ç6WB‡7F÷&VBæ–BÂ7F÷&VB“°¢F†—2çG„Æörç6WB‡7F÷&VBæ–BÂµÒ“°¢F†—2æWfVçG2ç6WB‡7F÷&VBæ–BÂµÒ“°¢F†—2æÆ7Ew&—FW"ç6WB‡7F÷&VBæ–BÂò¢õõU$Uõò¢òæWrÖ‚’“°¢F†—2çVæFõ7F6²ç6WB‡7F÷&VBæ–BÂµÒ“°¢F†—2ç&VFõ7F6²ç6WB‡7F÷&VBæ–BÂµÒ“°¢Ð¢W‡÷'D†—7F÷'’†Fö7VÖVçD–B’°¢6öç7B6ÆöæTVçG'’Ò†R’Óâ6ÆöæR†R“°¢&WGW&â°¢VæFó¢‡F†—2çVæFõ7F6²ævWB†Fö7VÖVçD–B’óòµÒ’æÖ†6ÆöæTVçG'’’À¢&VFó¢‡F†—2ç&VFõ7F6²ævWB†Fö7VÖVçD–B’óòµÒ’æÖ†6ÆöæTVçG'’’À¢w&—FW'3¢²âââ‡F†—2æÆ7Ew&—FW"ævWB†Fö7VÖVçD–B’óòò¢õõU$Uõò¢òæWrÖ‚’’æVçG&–W2‚•Ð¢Ó°¢Ð¢ò¢¢&W7F÷&RW'6—7FVBW6W"VæFò÷&VFò7F6·2öâ6W'f–6R7F'GW†&÷VæFVBæB6†RÖ6†V6¶VB’â¢ð¢&W7F÷&T†—7F÷'’†Fö7VÖVçD–BÂ†—7F÷'’’°¢6öç7BÖ‚ÒF†—2æ÷F–öç2æÖ„†—7F÷'’óò°¢6öç7B6ÆVäVçG'’Ò†R’Óâ°¢–b‚RÇÂG—VöbRÓÒ&ö&¦V7B"’&WGW&âçVÆÃ°¢6öç7B&rÒS°¢–b‡G—Vöb&ræf÷'v&EG„–BÓÒ'7G&–ær"ÇÂ'&’æ—4'&’‡&ræf÷'v&D÷W&F–öç2’ÇÂ'&’æ—4'&’‡&ræ–çfW'6T÷W&F–öç2’ÇÂ'&’æ—4'&’‡&ræffV7FVDö&¦V7G2’’&WGW&âçVÆÃ°¢–b‡&ræffV7FVDö&¦V7G2ç6öÖR‚†’ÓâG—VöbÓÒ'7G&–ær"’’&WGW&âçVÆÃ°¢G'’°¢&WGW&â²f÷'v&EG„–C¢&ræf÷'v&EG„–BÂf÷'v&D÷W&F–öç3¢'6T÷W&F–öç2‡&ræf÷'v&D÷W&F–öç2’Â–çfW'6T÷W&F–öç3¢'6T÷W&F–öç2‡&ræ–çfW'6T÷W&F–öç2’ÂffV7FVDö&¦V7G3¢²ââç&ræffV7FVDö&¦V7G5ÒÓ°¢Ò6F6‚°¢&WGW&âçVÆÃ°¢Ð¢Ó°¢6öç7B6ÆVäÆ—7BÒ†Æ—7B’Óâ„'&’æ—4'&’†Æ—7B’òÆ—7BæÖ†6ÆVäVçG'’’æf–ÇFW"‚†R’Óâ&ööÆVâ†R’’¢µÒ’ç6Æ–6R‚ÖÖ‚“°¢F†—2çVæFõ7F6²ç6WB†Fö7VÖVçD–BÂ6ÆVäÆ—7B††—7F÷'’ÓÒçVÆÂòfö–B¢†—7F÷'’çVæFò’“°¢F†—2ç&VFõ7F6²ç6WB†Fö7VÖVçD–BÂ6ÆVäÆ—7B††—7F÷'’ÓÒçVÆÂòfö–B¢†—7F÷'’ç&VFò’“°¢6öç7Bw&—FW'2Òò¢õõU$Uõò¢òæWrÖ‚“°¢f÷"†6öç7B—"öb'&’æ—4'&’††—7F÷'’ÓÒçVÆÂòfö–B¢†—7F÷'’çw&—FW'2’ò†—7F÷'’çw&—FW'2¢µÒ’°¢–b„'&’æ—4'&’‡—"’bbG—Vöb—%³ÒÓÓÒ'7G&–ær"bbG—Vöb—%³ÒÓÓÒ'7G&–ær"’w&—FW'2ç6WB‡—%³ÒÂ—%³Ò“°¢Ð¢F†—2æÆ7Ew&—FW"ç6WB†Fö7VÖVçD–BÂw&—FW'2“°¢Ð¢7–æ2&VB†–C"Â7F÷$–BÒ&Æö6Â×W6W""’°¢F†—2æ76W'D66W72†7F÷$–BÂ–C"“°¢6öç7BFö2ÒF†—2æFö72ævWB†–C"“°¢–b‚Fö2’F‡&÷ræWrW'&÷"†Fö7VÖVçB"G¶–C'Ò"æ÷Bf÷VæF“°¢&WGW&â6ÆöæR†Fö2“°¢Ð¢ò¢¢7–æ6‡&öæ÷W2Æö6Â&VBf÷"T’6öçG&öÆÆW'2‡7F–ÆÂVæf÷&6W2&Wf—6–öâ÷W&Ö—76–öç2B6öÖÖ—B’â¢ð¢&VE7–æ2†–C"’°¢6öç7BBÒF†—2æFö72ævWB†–C"“°¢&WGW&âBò6ÆöæR†B’¢fö–B°¢Ð¢Æ—7DFö7VÖVçG2‚’°¢&WGW&â²ââçF†—2æFö72çfÇVW2‚•ÒæÖ‚†B’Óâ6ÆöæR†B’“°¢Ð¢7V'67&–&R†–C"Âfâ’°¢6öç7B2ÒF†—2æÆ—7FVæW'2ævWB†–C"’óòò¢õõU$Uõò¢òæWr6WB‚“°¢2æFB†fâ“°¢F†—2æÆ—7FVæW'2ç6WB†–C"Â2“°¢&WGW&â‚’Óâ2æFVÆWFR†fâ“°¢Ð¢æ÷F–g’†Fö2’°¢f÷"†6öç7BfâöbF†—2æÆ—7FVæW'2ævWB†Fö2æ–B’óòµÒ’fâ†6ÆöæR†Fö2’“°¢Ð¢76W'EfÆ–B†Fö2’°¢6öç7B—77VW2ÒF†—2æ÷F–öç2çfÆ–FFRòF†—2æ÷F–öç2çfÆ–FFR†Fö2’¢µÓ°¢–b†—77VW2æÆVæwF‚’F‡&÷ræWrF6„Ç”W'&÷"†—77VW2æÖ‚†’’ÓâG¶’çF‡Ó¢G¶’æÖW76vWÖ’æ¦ö–â‚#²"’Â%4TÔåD”5õdÄ”DD”ôâ"“°¢Ð¢f–æÆ—¦T6æF–FFR†&6RÂÆ–VDFö2Â–æ7&VÖVçBÒG'VR’°¢6öç7B&V6ö×WFVBÒF†—2æ÷F–öç2ç&V6ö×WFRòF†—2æ÷F–öç2ç&V6ö×WFR†Æ–VDFö2’¢Æ–VDFö3°¢6öç7Bæ÷rÒF†—2ææ÷r‚“°¢6öç7BæW‡C"Ò°¢ââç&V6ö×WFVBÀ¢–C¢&6Ræ–BÀ¢66†VÖfW'6–öã¢#ãã"À¢&Wf—6–öã¢–æ7&VÖVçBò&6Rç&Wf—6–öâ²¢&6Rç&Wf—6–öâÀ¢ÖWFFF¢²ââç&V6ö×WFVBæÖWFFFÂ7&VFVDC¢&6RæÖWFFFæ7&VFVDBÂWFFVDC¢æ÷rÐ¢Ó°¢F†—2æ76W'EfÆ–B†æW‡C"“°¢&WGW&âæW‡C#°¢Ð¢&V6÷&D6öÖÖ—B‡G‚ÂæW‡C"ÂffV7FVBÂ†—7F÷'’’°¢F†—2æFö72ç6WB†æW‡C"æ–BÂæW‡C"“°¢6öç7BÆös"ÒF†—2çG„ÆörævWB†æW‡C"æ–B’óòµÓ°¢Æös"çW6‚‡²Gƒ¢6ÆöæR‡G‚’ÂFö4gFW#¢6ÆöæR†æW‡C"’Â6†ævVDö&¦V7G3¢ffV7FVBÂF–ÖS¢æW‡C"æÖWFFFçWFFVDBÒ“°¢–b†Æös"æÆVæwF‚â#’Æös"ç6†–gB‚“°¢F†—2çG„Æörç6WB†æW‡C"æ–BÂÆös"“°¢6öç7B6W"Ò²·F†—2ç6W°¢6öç7BÆ—7BÒF†—2æWfVçG2ævWB†æW‡C"æ–B’óòµÓ°¢Æ—7BçW6‚‡°¢6W¢6W"À¢WfVçC¢°¢WfVçD–C¢WgBÒG·6W'ÖÀ¢Fö7VÖVçD–C¢æW‡C"æ–BÀ¢&Wf—6–öã¢æW‡C"ç&Wf—6–öâÀ¢7F÷#¢G‚æ7F÷$–BÀ¢¶–æC¢6çf2âG·G‚æ÷&–v–çÖÀ¢F–ÖW7F×¢æW‡C"æÖWFFFçWFFVDBÀ¢–ÆöC¢²G&ç67F–öä–C¢G‚æ–BÂffV7FVDö&¦V7G3¢ffV7FVBÂ÷W&F–öä6÷VçC¢G‚æ÷W&F–öç2æÆVæwF‚Ð¢Ð¢Ò“°¢–b†Æ—7BæÆVæwF‚â&S2’Æ—7Bç6†–gB‚“°¢F†—2æWfVçG2ç6WB†æW‡C"æ–BÂÆ—7B“°¢–b††—7F÷'’’°¢F†—2çVæFõ7F6²ç6WB†æW‡C"æ–BÂ†—7F÷'’çVæFòæÖ‚†R’Óâ6ÆöæR†R’’“°¢F†—2ç&VFõ7F6²ç6WB†æW‡C"æ–BÂ†—7F÷'’ç&VFòæÖ‚†R’Óâ6ÆöæR†R’’“°¢F†—2æÆ7Ew&—FW"ç6WB†æW‡C"æ–BÂæWrÖ††—7F÷'’çw&—FW'2’“°¢Ð¢F†—2ææ÷F–g’†æW‡C"“°¢Ð¢7VÖÖ'•6–æ6R†–C"Âg&öÕ&Wf—6–öâ’°¢6öç7B7W'&VçC"ÒF†—2æFö72ævWB†–C"“°¢6öç7BÆös"Ò‡F†—2çG„ÆörævWB†–C"’óòµÒ’æf–ÇFW"‚†R’ÓâRæFö4gFW"ç&Wf—6–öââg&öÕ&Wf—6–öâ“°¢6öç7B6†ævVBÒò¢õõU$Uõò¢òæWr6WB‚“°¢f÷"†6öç7BRöbÆös"’f÷"†6öç7BöbRæ6†ævVDö&¦V7G2’6†ævVBæFB†“°¢&WGW&â°¢g&öÕ&Wf—6–öâÀ¢Fõ&Wf—6–öã¢7W'&VçC"ç&Wf—6–öâÀ¢6†ævVDö&¦V7G3¢²ââæ6†ævVEÒç6÷'B‚’À¢7F÷'3¢²ââææWr6WB†Æös"æÖ‚†R’ÓâRçG‚æ7F÷$–B’•Ð¢Ó°¢Ð¢&WV—&W5&Wf–Wr†Fö2ÂG‚Â÷2ÂffV7FVB’°¢–b‡G‚æ÷&–v–âÓÒ&vVçB"’&WGW&âçVÆÃ°¢f÷"†6öç7B÷öb÷2’°¢–b†÷æ÷ÓÓÒ'&VÖ÷fR"bbõåÂò†æöFW7ÆVFvW7Çf&–&ÆW7Æ6ö×WFF–öç7Ç6÷W&6W2•ÂòòçFW7B†÷çF‚’’&WGW&âvVçBFVÆWF–öâ&WV—&W2W6W"&Wf–Ws¢G¶÷çF‡Ö°¢–b†÷çF‚ç7F'G5v—F‚‚"ö6ö×WFF–öç2"’ÇÂ÷çF‚ç7F'G5v—F‚‚"÷6÷W&6W2"’’&WGW&âvVçB6†ævRFò6ö×WFF–öâ÷6÷W&6R&WV—&W2&Wf–Ws¢G¶÷çF‡Ö°¢–b†÷çF‚æVæG5v—F‚‚"÷6÷W&6T–G2"’’&WGW&â$vVçB6†ævRFòFF6÷W&6W2&WV—&W2&Wf–Wr#°¢–b†÷çF‚ç7F'G5v—F‚‚"÷f&–&ÆW2ò"’bb÷çF‚æVæG5v—F‚‚"öÖ–â"’bb÷çF‚æVæG5v—F‚‚"öÖ‚"’’&WGW&âvVçBf&–&ÆR×WFF–öâ&WV—&W2&Wf–Ws¢G¶÷çF‡Ö°¢Ð¢6öç7BW†—7F–ætffV7FVBÒffV7FVBæf–ÇFW"‚†²’Óâõâ†æöFW7ÆVFvW2•ÂòòçFW7B†²’“°¢–b†W†—7F–ætffV7FVBæÆVæwF‚â’&WGW&â&F6‚ÖöF–f–6F–öâF÷V6†W2G¶W†—7F–ætffV7FVBæÆVæwF‡Òö&¦V7G2ƒâF‡&W6†öÆB–°¢&WGW&âçVÆÃ°¢Ð¢7–æ26öÖÖ—EG&ç67F–öâ‡&uG‚Â÷G2Ò·Ò’°¢f"ö"Âö##°¢6öç7BG‚Ò²ââæ6ÆöæR‡&uG‚’Â–C¢&uG‚æ–BóòG‚ÒG´ÖF‚ç&æFöÒ‚’çFõ7G&–ærƒ3b’ç6Æ–6Rƒ"Â—ÖÓ°¢6öç7BFö2ÒF†—2æFö72ævWB‡G‚æFö7VÖVçD–B“°¢–b‚Fö2’&WGW&â²7FGW3¢'&V¦V7FVB"Â6öFS¢$Dô5TÔTåEôäõEôdõTäB"ÂÖW76vS¢Fö7VÖVçBG·G‚æFö7VÖVçD–GÒFöW2æ÷BW†—7FÓ°¢G'’°¢F†—2æ76W'D66W72‡G‚æ7F÷$–BÂFö2æ–B“°¢Ò6F6‚†R’°¢&WGW&â²7FGW3¢'&V¦V7FVB"Â6öFS¢%U$Ô•54”ôåôDTä”TB"ÂÖW76vS¢RæÖW76vRÓ°¢Ð¢–b†Fö2ç&Wf—6–öâÓÒG‚æ&6U&Wf—6–öâ’°¢&WGW&â²7FGW3¢&6öæfÆ–7B"ÂW‡V7FVE&Wf—6–öã¢G‚æ&6U&Wf—6–öâÂ7GVÅ&Wf—6–öã¢Fö2ç&Wf—6–öâÂ7VÖÖ'“¢F†—2ç7VÖÖ'•6–æ6R†Fö2æ–BÂG‚æ&6U&Wf—6–öâ’Ó°¢Ð¢G'’°¢ÆWB÷2Ò'6T÷W&F–öç2‡G‚æ÷W&F–öç2“°¢–b‚÷G2ç6¶—666FR’÷2ÒW‡æD666FT÷W&F–öç2†Fö2Â÷2“°¢6öç7Bæ÷&ÖÆ—¦VEG‚Ò²ââçG‚Â÷W&F–öç3¢÷2Ó°¢6öç7BÆ–VBÒÇ•F6„÷W&F–öç2†Fö2Âæ÷&ÖÆ—¦VEG‚æ÷W&F–öç2“°¢f÷"†6öç7B¶æ–BÂ&6TæöFUÒöbö&¦V7BæVçG&–W2†Fö2ææöFW2’’°¢–b‚&6TæöFRæÆö6¶VB’6öçF–çVS°¢6öç7BgFW"ÒÆ–VBæFö7VÖVçBææöFW5¶æ–EÓ°¢–b‚gFW"’°¢–b‚÷G2æÆÆ÷tÆö6¶VBÇÂG‚æ÷&–v–âÓÒ'W6W""’&WGW&â²7FGW3¢'&V¦V7FVB"Â6öFS¢$Äô4´TEôô$¤T5B"ÂÖW76vS¢æöFR"G¶æ–GÒ"—2Æö6¶VFÓ°¢6öçF–çVS°¢Ð¢6öç7B÷F†W$f–VÆG4WVÂÒö&¦V7Bæ¶W—2†gFW"’æWfW'’‚†²’Óâ²ÓÓÒ&Æö6¶VB"òG'VR¢¥4ôâç7G&–æv–g’†gFW%¶µÒ’ÓÓÒ¥4ôâç7G&–æv–g’†&6TæöFU¶µÒ’“°¢6öç7BVæ6†ævVBÒ&6TæöFRæÆö6¶VBÓÓÒG'VRbbgFW"æÆö6¶VBÓÓÒG'VRbb÷F†W$f–VÆG4WVÃ°¢6öç7BVæÆö6´öæÇ’ÒgFW"æÆö6¶VBÓÓÒfÇ6Rbb÷F†W$f–VÆG4WVÃ°¢–b‚Væ6†ævVBbb‚VæÆö6´öæÇ’ÇÂG‚æ÷&–v–âÓÓÒ&vVçB"’’°¢–b‚†÷G2æÆÆ÷tÆö6¶VBbbG‚æ÷&–v–âÓÓÒ'W6W""’’&WGW&â²7FGW3¢'&V¦V7FVB"Â6öFS¢$Äô4´TEôô$¤T5B"ÂÖW76vS¢æöFR"G¶æ–GÒ"—2Æö6¶VC²VæÆö6²—BW‡Æ–6—FÇ’f—'7FÓ°¢Ð¢Ð¢6öç7B&Wf–Wu&V6öâÒ÷G2æ&÷fVBòçVÆÂ¢F†—2ç&WV—&W5&Wf–Wr†Fö2Âæ÷&ÖÆ—¦VEG‚Â÷2ÂÆ–VBæffV7FVDö&¦V7G2“°¢–b‡&Wf–Wu&V6öâ’°¢6öç7BrÒ6ö×WFTv†÷7D6†ævW2†Fö2Â÷2“°¢6öç7B&Wf–WrÒ°¢&Wf–Wt–C¢v†÷7BÒG´ÖF‚ç&æFöÒ‚’çFõ7G&–ærƒ3b’ç6Æ–6Rƒ"Â—ÖÀ¢Gƒ¢æ÷&ÖÆ—¦VEG‚À¢&6U&Wf—6–öã¢Fö2ç&Wf—6–öâÀ¢÷W&F–öç3¢÷2À¢–çfW'6T÷W&F–öç3¢ræ–çfW'6RÀ¢ffV7FVDö&¦V7G3¢Æ–VBæffV7FVDö&¦V7G2À¢v†÷7C¢ræv†÷7BÀ¢&V6öã¢&Wf–Wu&V6öâÀ¢7&VFVDC¢F†—2ææ÷r‚¢Ó°¢F†—2ç&Wf–Ww2ç6WB‡&Wf–Wrç&Wf–Wt–BÂ&Wf–Wr“°¢&WGW&â²7FGW3¢'VæF–ær"Â&Wf–Wt–C¢&Wf–Wrç&Wf–Wt–BÂ&6U&Wf—6–öã¢Fö2ç&Wf—6–öâÂ&Wf–Ws¢6ÆöæR‡&Wf–Wr’Ó°¢Ð¢6öç7BæW‡C"ÒF†—2æf–æÆ—¦T6æF–FFR†Fö2ÂÆ–VBæFö7VÖVçB“°¢6öç7B6öÖÖ—GFVBÒ²7FGW3¢&6öÖÖ—GFVB"Â&Wf—6–öã¢æW‡C"ç&Wf—6–öâÂG&ç67F–öä–C¢G‚æ–BÂ–çfW'6T÷W&F–öç3¢Æ–VBæ–çfW'6T÷W&F–öç2Ó°¢6öç7BÖ‚ÒF†—2æ÷F–öç2æÖ„†—7F÷'’óò°¢6öç7B&V6÷&D†—7F÷'’Ò÷G2ç&V6÷&D†—7F÷'’ÓÒfÇ6Rbbæ÷&ÖÆ—¦VEG‚æ÷&–v–âÓÓÒ'W6W"#°¢6öç7Bw&—FW'2ÒæWrÖ‡F†—2æÆ7Ew&—FW"ævWB†æW‡C"æ–B’óòò¢õõU$Uõò¢òæWrÖ‚’“°¢f÷"†6öç7BöbÆ–VBæffV7FVDö&¦V7G2’w&—FW'2ç6WB†ÂG‚æ–B“°¢ÆWBVæFòÒ‡F†—2çVæFõ7F6²ævWB†æW‡C"æ–B’óòµÒ’æÖ‚†R’Óâ6ÆöæR†R’“°¢ÆWB&VFòÒ‡F†—2ç&VFõ7F6²ævWB†æW‡C"æ–B’óòµÒ’æÖ‚†R’Óâ6ÆöæR†R’“°¢–b‡&V6÷&D†—7F÷'’’°¢VæFòÒ²ââçVæFòÂ²f÷'v&EG„–C¢G‚æ–BÂf÷'v&D÷W&F–öç3¢'6T÷W&F–öç2†æ÷&ÖÆ—¦VEG‚æ÷W&F–öç2’Â–çfW'6T÷W&F–öç3¢6ÆöæR†Æ–VBæ–çfW'6T÷W&F–öç2’ÂffV7FVDö&¦V7G3¢²ââæÆ–VBæffV7FVDö&¦V7G5ÒÕÒç6Æ–6R‚ÖÖ‚“°¢&VFòÒµÓ°¢Ð¢–b†÷G2çÆä†—7F÷'’’°¢6öç7BÆææVBÒ÷G2çÆä†—7F÷'’‡²VæFòÂ&VFòÂw&—FW'2ÂG„–C¢G‚æ–BÂ–çfW'6S¢Æ–VBæ–çfW'6T÷W&F–öç2ÂffV7FVC¢Æ–VBæffV7FVDö&¦V7G2Ò“°¢VæFòÒÆææVBçVæFó°¢&VFòÒÆææVBç&VFó°¢w&—FW'2æ6ÆV"‚“°¢f÷"†6öç7B¶²ÂeÒöbÆææVBçw&—FW'2’w&—FW'2ç6WB†²Âb“°¢Ð¢6öç7B†—7F÷'•6æ6†÷BÒ²VæFó¢6ÆöæR‡VæFò’Â&VFó¢6ÆöæR‡&VFò’Âw&—FW'3¢²ââçw&—FW'2æVçG&–W2‚•ÒÓ°¢G'’°¢v—B‚…ö#"Ò…ö"ÒF†—2æ÷F–öç2’çW'6—7B’ÓÒçVÆÂòfö–B¢ö#"æ6ÆÂ…ö"Â6ÆöæR†æW‡C"’Â6ÆöæR‡G‚’Â6öÖÖ—GFVBÂ†—7F÷'•6æ6†÷B’“°¢Ò6F6‚°¢&WGW&â²7FGW3¢'&V¦V7FVB"Â6öFS¢%U%4•5DTä4Uôd”ÄTB"ÂÖW76vS¢%6æ6†÷BW'6—7FVæ6Rf–ÆVC²æò6†ævW2vW&R6öÖÖ—GFVB"Ó°¢Ð¢F†—2ç&V6÷&D6öÖÖ—B†æ÷&ÖÆ—¦VEG‚ÂæW‡C"ÂÆ–VBæffV7FVDö&¦V7G2Â†—7F÷'•6æ6†÷B“°¢&WGW&â6öÖÖ—GFVC°¢Ò6F6‚†R’°¢–b†R–ç7Fæ6VöbF6„Ç”W'&÷"’&WGW&â²7FGW3¢'&V¦V7FVB"Â6öFS¢Ræ6öFRÂÖW76vS¢RæÖW76vRÓ°¢6öç7BFöÖ–ä6öFRÒRæ6öFS°¢&WGW&â²7FGW3¢'&V¦V7FVB"Â6öFS¢G—VöbFöÖ–ä6öFRÓÓÒ'7G&–ær"bbFöÖ–ä6öFRòFöÖ–ä6öFR¢%E$å45D”ôåôd”ÄTB"ÂÖW76vS¢RæÖW76vRÓ°¢Ð¢Ð¢Æ—7E&Wf–Ww2†Fö7VÖVçD–B’°¢&WGW&â²ââçF†—2ç&Wf–Ww2çfÇVW2‚•Òæf–ÇFW"‚‡’ÓâFö7VÖVçD–BÇÂçG‚æFö7VÖVçD–BÓÓÒFö7VÖVçD–B’æÖ†6ÆöæR“°¢Ð¢vWE&Wf–Wr‡&Wf–Wt–B’°¢6öç7BÒF†—2ç&Wf–Ww2ævWB‡&Wf–Wt–B“°¢&WGW&âò6ÆöæR‡’¢fö–B°¢Ð¢W‡æE6VÆV7F–öä6Æ÷7W&R‡&Wf–WrÂ6VÆV7FVD¶W—2’°¢6öç7BFö2ÒF†—2æFö72ævWB‡&Wf–WrçG‚æFö7VÖVçD–B“°¢&WGW&â6ö×WFU&Wf–Wu6VÆV7F–öä6Æ÷7W&R†Fö2Â&Wf–WrÂ6VÆV7FVD¶W—2’æ¶W—3°¢Ð¢7–æ266WE&Wf–Wr‡&Wf–Wt–BÂ6VÆV7FVDö&¦V7D¶W—2Â7F÷$–BÒ&Æö6Â×W6W""’°¢f"ö#°¢6öç7B&Wf–WrÒF†—2ç&Wf–Ww2ævWB‡&Wf–Wt–B“°¢–b‚&Wf–Wr’&WGW&â²7FGW3¢'&V¦V7FVB"Â6öFS¢%$Ud”UuôäõEôdõTäB"ÂÖW76vS¢&Wf–WrG·&Wf–Wt–GÒæ÷Bf÷VæFÓ°¢–b‚F†—2çW&Ö—76–öç2†7F÷$–BÂ&Wf–WrçG‚æFö7VÖVçD–B’’&WGW&â²7FGW3¢'&V¦V7FVB"Â6öFS¢%U$Ô•54”ôåôDTä”TB"ÂÖW76vS¢%W&Ö—76–öâFVæ–VB"Ó°¢6öç7B7W'&VçC"ÒF†—2æFö72ævWB‡&Wf–WrçG‚æFö7VÖVçD–B“°¢–b‚7W'&VçC"’&WGW&â²7FGW3¢'&V¦V7FVB"Â6öFS¢$Dô5TÔTåEôäõEôdõTäB"ÂÖW76vS¢Fö7VÖVçBG·&Wf–WrçG‚æFö7VÖVçD–GÒFöW2æ÷BW†—7FÓ°¢–b†7W'&VçC"ç&Wf—6–öâÓÒ&Wf–Wræ&6U&Wf—6–öâ’°¢F†—2ç&Wf–Ww2æFVÆWFR‡&Wf–Wt–B“°¢&WGW&â°¢7FGW3¢&6öæfÆ–7B"À¢W‡V7FVE&Wf—6–öã¢&Wf–Wræ&6U&Wf—6–öâÀ¢7GVÅ&Wf—6–öã¢7W'&VçC"ç&Wf—6–öâÀ¢7VÖÖ'“¢F†—2ç7VÖÖ'•6–æ6R†7W'&VçC"æ–BÂ&Wf–Wræ&6U&Wf—6–öâ¢Ó°¢Ð¢ÆWB÷2Ò&Wf–Wræ÷W&F–öç3°¢–b‡6VÆV7FVDö&¦V7D¶W—2’°¢6öç7B¶VWÒF†—2æW‡æE6VÆV7F–öä6Æ÷7W&R‡&Wf–WrÂ6VÆV7FVDö&¦V7D¶W—2“°¢÷2Ò÷2æf–ÇFW"‚†÷’Óâ°¢6öç7B6Vw2Ò÷çF‚ç6Æ–6Rƒ’ç7Æ—B‚"ò"“°¢6öç7B¶W’Ò6Vw2æÆVæwF‚âòG·6Vw5³×ÒòG·6Vw5³×Ö¢6Vw5³Ó°¢&WGW&â¶VWæ†2†¶W’“°¢Ò“°¢–b‚÷2æÆVæwF‚’&WGW&â²7FGW3¢'&V¦V7FVB"Â6öFS¢$TÕE•õ4TÄT5D”ôâ"ÂÖW76vS¢$æò÷W&F–öç26VÆV7FVBFò66WB"Ó°¢Ð¢6öç7B&W2Òv—BF†—2æ6öÖÖ—EG&ç67F–öâ‡²ââç&Wf–WrçG‚Â&6U&Wf—6–öã¢7W'&VçC"ç&Wf—6–öâÂ7F÷$–BÂ÷&–v–ã¢'W6W""Â÷W&F–öç3¢÷2ÒÂ²&÷fVC¢G'VRÂÆÆ÷tÆö6¶VC¢fÇ6RÒ“°¢–b‡&W2ç7FGW2ÓÓÒ&6öÖÖ—GFVB"bb‚…ö"ÒF†—2ç&Wf–Ww2ævWB‡&Wf–Wt–B’’ÓÒçVÆÂòfö–B¢ö"æ&6U&Wf—6–öâ’ÓÒfö–B’F†—2ç&Wf–Ww2æFVÆWFR‡&Wf–Wt–B“°¢&WGW&â&W3°¢Ð¢&V¦V7E&Wf–Wr‡&Wf–Wt–B’°¢&WGW&âF†—2ç&Wf–Ww2æFVÆWFR‡&Wf–Wt–B“°¢Ð¢7–æ2VæFò†Fö7VÖVçD–BÂ7F÷$–BÒ&Æö6Â×W6W""’°¢6öç7B7F6²ÒF†—2çVæFõ7F6²ævWB†Fö7VÖVçD–B’óòµÓ°¢6öç7BVçG'’Ò7F6µ·7F6²æÆVæwF‚ÒÓ°¢6öç7B7W'&VçC"ÒF†—2æFö72ævWB†Fö7VÖVçD–B“°¢–b‚VçG'’ÇÂ7W'&VçC"’&WGW&â²7FGW3¢'&V¦V7FVB"Â6öFS¢$äõD„”äuõDõõTäDò"ÂÖW76vS¢$æ÷F†–ærFòVæFò"Ó°¢6öç7Bw&—FW'2ÒF†—2æÆ7Ew&—FW"ævWB†Fö7VÖVçD–B’óòò¢õõU$Uõò¢òæWrÖ‚“°¢f÷"†6öç7Bö&¢öbVçG'’æffV7FVDö&¦V7G2’°¢6öç7BÆ7BÒw&—FW'2ævWB†ö&¢“°¢–b†Æ7BbbÆ7BÓÒVçG'’æf÷'v&EG„–B’°¢&WGW&â²7FGW3¢&6öæfÆ–7B"ÂW‡V7FVE&Wf—6–öã¢7W'&VçC"ç&Wf—6–öâÂ7GVÅ&Wf—6–öã¢7W'&VçC"ç&Wf—6–öâÂ7VÖÖ'“¢F†—2ç7VÖÖ'•6–æ6R†Fö7VÖVçD–BÂ7W'&VçC"ç&Wf—6–öâÒ’Ó°¢Ð¢Ð¢6öç7BVæFõG„–BÒVæFòÒG¶VçG'’æf÷'v&EG„–GÒÒG¶7W'&VçC"ç&Wf—6–öâ²Ö°¢&WGW&âF†—2æ6öÖÖ—EG&ç67F–öâ‡²–C¢VæFõG„–BÂFö7VÖVçD–BÂ&6U&Wf—6–öã¢7W'&VçC"ç&Wf—6–öâÂ7F÷$–BÂ÷&–v–ã¢'W6W""Â÷W&F–öç3¢VçG'’æ–çfW'6T÷W&F–öç2ÒÂ°¢&÷fVC¢G'VRÀ¢ÆÆ÷tÆö6¶VC¢G'VRÀ¢&V6÷&D†—7F÷'“¢fÇ6RÀ¢6¶—666FS¢G'VRÀ¢Æä†—7F÷'“¢‡²VæFòÂw&—FW'3¢÷7Ew&—FW'2Ò’Óâ°¢6öç7BæW‡EVæFòÒVæFòç6Æ–6RƒÂÓ“°¢6öç7B&–÷"ÒæW‡EVæFõ¶æW‡EVæFòæÆVæwF‚ÒÓ°¢6öç7BÖW&vVEw&—FW'2ÒæWrÖ‡w&—FW'2“°¢f÷"†6öç7Bö&¢öbVçG'’æffV7FVDö&¦V7G2’ÖW&vVEw&—FW'2ç6WB†ö&¢Â&–÷"bb&–÷"æffV7FVDö&¦V7G2æ–æ6ÇVFW2†ö&¢’ò&–÷"æf÷'v&EG„–B¢""“°¢&WGW&â²VæFó¢æW‡EVæFòÂ&VFó¢²âââ‡F†—2ç&VFõ7F6²ævWB†Fö7VÖVçD–B’óòµÒ’æÖ‚†R’Óâ6ÆöæR†R’’Â6ÆöæR†VçG'’•ÒÂw&—FW'3¢ÖW&vVEw&—FW'2Ó°¢Ð¢Ò“°¢Ð¢7–æ2&VFò†Fö7VÖVçD–BÂ7F÷$–BÒ&Æö6Â×W6W""’°¢6öç7B'2ÒF†—2ç&VFõ7F6²ævWB†Fö7VÖVçD–B’óòµÓ°¢6öç7BVçG'’Ò'5·'2æÆVæwF‚ÒÓ°¢6öç7B7W'&VçC"ÒF†—2æFö72ævWB†Fö7VÖVçD–B“°¢–b‚VçG'’ÇÂ7W'&VçC"’&WGW&â²7FGW3¢'&V¦V7FVB"Â6öFS¢$äõD„”äuõDõõ$TDò"ÂÖW76vS¢$æ÷F†–ærFò&VFò"Ó°¢6öç7B&VFõG„–BÒ&VFòÒG¶VçG'’æf÷'v&EG„–GÒÒG¶7W'&VçC"ç&Wf—6–öâ²Ö°¢&WGW&âF†—2æ6öÖÖ—EG&ç67F–öâ‡²–C¢&VFõG„–BÂFö7VÖVçD–BÂ&6U&Wf—6–öã¢7W'&VçC"ç&Wf—6–öâÂ7F÷$–BÂ÷&–v–ã¢'W6W""Â÷W&F–öç3¢VçG'’æf÷'v&D÷W&F–öç2ÒÂ°¢&÷fVC¢G'VRÀ¢ÆÆ÷tÆö6¶VC¢G'VRÀ¢&V6÷&D†—7F÷'“¢fÇ6RÀ¢6¶—666FS¢G'VRÀ¢Æä†—7F÷'“¢‡²VæFòÂG„–BÒ’Óâ°¢6öç7BæW‡EVæFòÒ²ââçVæFòÂ²ââæ6ÆöæR†VçG'’’Âf÷'v&EG„–C¢G„–BÕÒç6Æ–6R‚Ò‡F†—2æ÷F–öç2æÖ„†—7F÷'’óò’“°¢6öç7BæW‡E&VFòÒ'2ç6Æ–6RƒÂÓ’æÖ‚†R’Óâ6ÆöæR†R’“°¢6öç7BæW‡Ew&—FW'2ÒæWrÖ‡F†—2æÆ7Ew&—FW"ævWB†Fö7VÖVçD–B’óòò¢õõU$Uõò¢òæWrÖ‚’“°¢f÷"†6öç7Bö&¢öbVçG'’æffV7FVDö&¦V7G2’æW‡Ew&—FW'2ç6WB†ö&¢ÂG„–B“°¢&WGW&â²VæFó¢æW‡EVæFòÂ&VFó¢æW‡E&VFòÂw&—FW'3¢æW‡Ew&—FW'2Ó°¢Ð¢Ò“°¢Ð¢vWD†—7F÷'•7FFR†Fö7VÖVçD–B’°¢&WGW&â²VæFôFWFƒ¢‡F†—2çVæFõ7F6²ævWB†Fö7VÖVçD–B’óòµÒ’æÆVæwF‚Â&VFôFWFƒ¢‡F†—2ç&VFõ7F6²ævWB†Fö7VÖVçD–B’óòµÒ’æÆVæwF‚Ó°¢Ð¢vWDWfVçG2†Fö7VÖVçD–BÂ7W'6÷"ÒÂÆ–Ö—BÒ’°¢6öç7BÆ—7BÒ‡F†—2æWfVçG2ævWB†Fö7VÖVçD–B’óòµÒ’æf–ÇFW"‚†R’ÓâRç6Wâ7W'6÷"“°¢6öç7B6Æ–6VBÒÆ—7Bç6Æ–6RƒÂÖF‚æÖ–â„ÖF‚æÖ‚†Æ–Ö—BÂ’ÂS’“°¢&WGW&â²WfVçG3¢6Æ–6VBæÖ‚†R’Óâ6ÆöæR†RæWfVçB’’ÂæW‡D7W'6÷#¢6Æ–6VBæÆVæwF‚ò6Æ–6VE·6Æ–6VBæÆVæwF‚ÒÒç6W¢7W'6÷"Ó°¢Ð¢vWDWfVçD7W'6÷"†Fö7VÖVçD–B’°¢f"ö#°¢&WGW&â‚…ö"Ò‡F†—2æWfVçG2ævWB†Fö7VÖVçD–B’óòµÒ’æB‚Ó’’ÓÒçVÆÂòfö–B¢ö"ç6W’óò°¢Ð¢vWDöÆFW7DWfVçD7W'6÷"†Fö7VÖVçD–B’°¢f"ö#°¢&WGW&â‚…ö"Ò‡F†—2æWfVçG2ævWB†Fö7VÖVçD–B’óòµÒ•³Ò’ÓÒçVÆÂòfö–B¢ö"ç6W’óòF†—2ç6W²°¢Ð¢7FF–2—57F&ÆT–B†–C"’°¢&WGW&â”EõEDU$âçFW7B†–C"“°¢Ð¢7FF–2—5F6‚†÷’°¢&WGW&â—5F6„÷W&F–öâ†÷“°¢Ð§Ð¦gVæ7F–öâ6ö×WFU&Wf–Wu6VÆV7F–öä6Æ÷7W&R†&6TFö2Â&Wf–WrÂ6VÆV7FVD¶W—2’°¢f"ö"Âö#"Âö2ÂöBÂöS°¢6öç7Bv†÷7D'”¶W’ÒæWrÖ‡&Wf–Wræv†÷7BæÖ‚†r’Óâ¶ræö&¦V7D¶W’ÂuÒ’“°¢6öç7B¶W—2ÒæWr6WB‡6VÆV7FVD¶W—2æf–ÇFW"‚†²’Óâv†÷7D'”¶W’æ†2†²’’“°¢6öç7B–×Æ–VBÒò¢õõU$Uõò¢òæWr6WB‚“°¢6öç7B–×Ç’Ò†²’Óâ°¢–b†v†÷7D'”¶W’æ†2†²’bb¶W—2æ†2†²’’°¢¶W—2æFB†²“°¢–×Æ–VBæFB†²“°¢&WGW&âG'VS°¢Ð¢&WGW&âfÇ6S°¢Ó°¢6öç7B¶W”öbÒ‡Fƒ"’Óâ°¢6öç7B6Vw2ÒFƒ"ç6Æ–6Rƒ’ç7Æ—B‚"ò"“°¢&WGW&â6Vw2æÆVæwF‚âòG·6Vw5³×ÒòG·6Vw5³×Ö¢6Vw5³Ó°¢Ó°¢6öç7B÷4f÷$¶W’Ò†²’Óâ&Wf–Wræ÷W&F–öç2æf–ÇFW"‚†÷’Óâ¶W”öb†÷çF‚’ÓÓÒ²“°¢ÆWB6†ævVBÒG'VS°¢ÆWBwV&BÒ°¢v†–ÆR†6†ævVBbbwV&B²²ÂS2’°¢6†ævVBÒfÇ6S°¢6öç7BFVÆWFVDæöFT–G2Òò¢õõU$Uõò¢òæWr6WB‚“°¢f÷"†6öç7B²öb¶W—2’°¢6öç7BrÒv†÷7D'”¶W’ævWB†²“°¢–b†²ç7F'G5v—F‚‚&æöFW2ò"’bb†ræ¶–æBÓÓÒ&FVÆWFVB"ÇÂ÷4f÷$¶W’†²’ç6öÖR‚†ò’Óâòæ÷ÓÓÒ'&VÖ÷fR"’’’FVÆWFVDæöFT–G2æFB†²ç6Æ–6Rƒb’“°¢Ð¢f÷"†6öç7B¶–C"ÂæöFUÒöbö&¦V7BæVçG&–W2†&6TFö2ææöFW2’’°¢–b†æöFRç&VçD–BbbFVÆWFVDæöFT–G2æ†2†æöFRç&VçD–B’’°¢FVÆWFVDæöFT–G2æFB†–C"“°¢–b†–×Ç’†æöFW2òG¶–C'Ö’’6†ævVBÒG'VS°¢Ð¢Ð¢f÷"†6öç7Bröb&Wf–Wræv†÷7B’°¢–b†ræ¶–æBÓÓÒ&FVÆWFVB"bbræö&¦V7D¶W’ç7F'G5v—F‚‚&VFvW2ò"’’°¢6öç7BVFvRÒ&6TFö2æVFvW5¶ræö&¦V7D¶W’ç6Æ–6Rƒb•Ó°¢–b†VFvRbb†FVÆWFVDæöFT–G2æ†2†VFvRç6÷W&6RææöFT–B’ÇÂFVÆWFVDæöFT–G2æ†2†VFvRçF&vWBææöFT–B’’’°¢–b†–×Ç’†ræö&¦V7D¶W’’’6†ævVBÒG'VS°¢Ð¢Ð¢–b†ræö&¦V7D¶W’ç7F'G5v—F‚‚&ææ÷FF–öç2ò"’’°¢6öç7Bæä÷Ò÷4f÷$¶W’†ræö&¦V7D¶W’’æf–æB‚†ò’Óâ†òæ÷ÓÓÒ'&WÆ6R"ÇÂòæ÷ÓÓÒ&FB"’bbG—VöbòçfÇVRÓÓÒ&ö&¦V7B"bbòçfÇVRÓÒçVÆÂ“°¢6öç7BF&vWD–BÒ‚…ö"Òæä÷ÓÒçVÆÂòfö–B¢æä÷çfÇVR’ÓÒçVÆÂòfö–B¢ö"çF&vWD–B’ÓÒfö–Bòæä÷çfÇVRçF&vWD–B¢…ö#"Ò&6TFö2æææ÷FF–öç5¶ræö&¦V7D¶W’ç6Æ–6Rƒ"•Ò’ÓÒçVÆÂòfö–B¢ö#"çF&vWD–C°¢–b‡F&vWD–BbbFVÆWFVDæöFT–G2æ†2‡F&vWD–B’bbræ¶–æBÓÓÒ&ÖöF–f–VB"’°¢–b†–×Ç’†ræö&¦V7D¶W’’’6†ævVBÒG'VS°¢Ð¢Ð¢Ð¢f÷"†6öç7B²öb²ââæ¶W—5Ò’°¢–b†²ç7F'G5v—F‚‚&æöFW2ò"’’°¢6öç7BrÒv†÷7D'”¶W’ævWB†²“°¢6öç7BgFW"ÒrægFW"óò&6TFö2ææöFW5¶²ç6Æ–6Rƒb•Ó°¢6öç7BW‡Æ–6—E&VçBÒ÷4f÷$¶W’†²’æÖ‚†ò’ÓâòçF‚æÖF6‚‚õåÂöæöFW5ÂõµâõÒµÂ÷&VçD–BBò’òò¢çVÆÂ’æf–ÇFW"„&ööÆVâ’ç÷‚“°¢6öç7B&VçD–BÒW‡Æ–6—E&VçBòW‡Æ–6—E&VçBçfÇVR¢†gFW"ÓÒçVÆÂòfö–B¢gFW"ç&VçD–B’óòçVÆÃ°¢–b‡&VçD–BbbFVÆWFVDæöFT–G2æ†2‡&VçD–B’’°¢6öç7BrÒv†÷7D'”¶W’ævWB†æöFW2òG·&VçD–GÖ“°¢–b‡rbbræ¶–æBÓÓÒ&FFVB"bb&6TFö2ææöFW5·&VçD–EÒ’°¢–b†–×Ç’†æöFW2òG·&VçD–GÖ’’6†ævVBÒG'VS°¢Ð¢Ð¢f÷"†6öç7B&Vc"öbö&¦V7BçfÇVW2‚†gFW"ÓÒçVÆÂòfö–B¢gFW"æ&–æF–æw2’óò·Ò’’°¢6öç7BbÒ&Vc"ç7Æ—B‚"â"•³Ó°¢–b‚&6TFö2çf&–&ÆW5·eÒ’°¢–b†–×Ç’†f&–&ÆW2òG·gÖ’’6†ævVBÒG'VS°¢Ð¢Ð¢f÷"†6öç7B2öb†gFW"ÓÒçVÆÂòfö–B¢gFW"ç6÷W&6T–G2’óòµÒ’°¢–b‚&6TFö2ç6÷W&6W5·5Ò’°¢–b†–×Ç’†6÷W&6W2òG·7Ö’’6†ævVBÒG'VS°¢Ð¢Ð¢Ð¢–b†²ç7F'G5v—F‚‚&6ö×WFF–öç2ò"’’°¢6öç7BrÒv†÷7D'”¶W’ævWB†²“°¢6öç7B6ö×ÒrægFW#°¢f÷"†6öç7B÷WBöb†6ö×ÓÒçVÆÂòfö–B¢6ö×æ÷WGWG2’óòµÒ’–b‚&6TFö2çf&–&ÆW5¶÷WEÒ’°¢–b†–×Ç’†f&–&ÆW2òG¶÷WGÖ’’6†ævVBÒG'VS°¢Ð¢6öç7B66âÒ‡fÂ’Óâ°¢–b‡G—VöbfÂÓÓÒ'7G&–ær"’f÷"†6öç7BFö²öbfÂæÖF6‚‚õÆ%´Õ¦×¥õÕ´Õ¦×£Ó•õÒ¥Æ"ör’óòµÒ’°¢–b‚†&6TFö2çf&–&ÆW5·FöµÒÇÂv†÷7D'”¶W’æ†2†f&–&ÆW2òG·Fö·Ö’’bb&6TFö2çf&–&ÆW5·FöµÒ’°¢–b†–×Ç’†f&–&ÆW2òG·Fö·Ö’’6†ævVBÒG'VS°¢Ð¢Ð¢VÇ6R–b‡fÂbbG—VöbfÂÓÓÒ&ö&¦V7B"’f÷"†6öç7Bböbö&¦V7BçfÇVW2‡fÂ’’66â‡b“°¢VÇ6R–b„'&’æ—4'&’‡fÂ’’f÷"†6öç7BböbfÂ’66â‡b“°¢Ó°¢–b†6ö×ÓÒçVÆÂòfö–B¢6ö×æ–çWG2’f÷"†6öç7Bböbö&¦V7BçfÇVW2†6ö×æ–çWG2’’66â‡b“°¢Ð¢Ð¢f÷"†6öç7B²öb²ââæ¶W—5Ò’°¢–b‚²ç7F'G5v—F‚‚&VFvW2ò"’’6öçF–çVS°¢6öç7BrÒv†÷7D'”¶W’ævWB†²“°¢6öç7BVFvRÒrægFW"óò&6TFö2æVFvW5¶²ç6Æ–6Rƒb•Ó°¢6öç7B7W'f—f–ærÒ†æ–B’Óâ°¢f"ö3°¢&WGW&â&6TFö2ææöFW5¶æ–EÒbbFVÆWFVDæöFT–G2æ†2†æ–B’ÇÂ¶W—2æ†2†æöFW2òG¶æ–GÖ’bbFVÆWFVDæöFT–G2æ†2†æ–B’bb‚…ö2Òv†÷7D'”¶W’ævWB†æöFW2òG¶æ–GÖ’’ÓÒçVÆÂòfö–B¢ö2æ¶–æB’ÓÓÒ&FFVB#°¢Ó°¢f÷"†6öç7BVæGö–çBöb²…ö2ÒVFvRÓÒçVÆÂòfö–B¢VFvRç6÷W&6R’ÓÒçVÆÂòfö–B¢ö2ææöFT–BÂ…öBÒVFvRÓÒçVÆÂòfö–B¢VFvRçF&vWB’ÓÒçVÆÂòfö–B¢öBææöFT–EÒ’°¢–b†VæGö–çBbb7W'f—f–ær†VæGö–çB’bb‚…öRÒv†÷7D'”¶W’ævWB†æöFW2òG¶VæGö–çGÖ’’ÓÒçVÆÂòfö–B¢öRæ¶–æB’ÓÓÒ&FFVB"bbFVÆWFVDæöFT–G2æ†2†VæGö–çB’’°¢–b†–×Ç’†æöFW2òG¶VæGö–çGÖ’’6†ævVBÒG'VS°¢Ð¢Ð¢Ð¢Ð¢&WGW&â²¶W—2Â–×Æ–VC¢²ââæ–×Æ–VEÒç6÷'B‚’Ó°§Ð¦gVæ7F–öâv÷&·76UW&Â†&6RÂ–C"’°¢6öç7BW&ÂÒæWrU$Â†&6R“°¢–b‡W&Âç&÷Fö6öÂÓÒ&‡GG¢"bbW&Âç&÷Fö6öÂÓÒ&‡GG3¢"’F‡&÷ræWrW'&÷"‚$–çfÆ–Bv÷&·76RU$Â"“°¢–b‚W&ÂçF†æÖRæVæG5v—F‚‚"ò"’’W&ÂçF†æÖR³Ò"ò#°¢W&Âç6V&6‚Ò"#°¢W&Âæ†6‚Ò"#°¢W&Âç6V&6…&×2ç6WB‚&Fö2"Â–C"“°¢&WGW&âW&ÂçFõ7G&–ær‚“°§Ð¦6öç7BæÖRÒ'&—gVÆWBÖ6çf2#°¦6öç7B–æ¦V7BÒ²'FööÇ2%Ó°¦6öç7B7F÷&TF—"Ò&ö6W72æVçbå$5õ5Dõ$UôD•"ÇÂF‚æ¦ö–â†÷2æ†öÖVF—"‚’Â"æG6‚"Â'&—gVÆWBÖ6çf2"“°¦6öç7B6W76–öç2ÒÆöDw&çG2‚“°¦gVæ7F–öâ7&VFTF—6´Væv–æR‚’°¢Ö¶F—%7–æ2‡7F÷&TF—"Â²&V7W'6—fS¢G'VRÒ“°¢6öç7BVæv–æRÒæWrFö7VÖVçDVæv–æR‡°¢fÆ–FFS¢†Fö2’ÓâfÆ–FFTFö7VÖVçB†Fö2Â²vWE÷'G2Ò’æW'&÷'2À¢&V6ö×WFS¢†Fö2’Óâ&V6ö×WFTFö7VÖVçB†Fö2’æFö7VÖVç@¢ÒÂ†7F÷$–BÂFö7VÖVçD–B’Óâ°¢–b†7F÷$–BÓÓÒ&Æö6Â×W6W""ÇÂ7F÷$–BÓÓÒ'7—7FVÒ"’&WGW&âG'VS°¢6öç7B6W76–öä–BÒ7F÷$–Bç7F'G5v—F‚‚&vVçC¢"’ò7F÷$–Bç6Æ–6Rƒb’¢7F÷$–C°¢6öç7BÆÆ÷vVBÒ6W76–öç2ævWB‡6W76–öä–B“°¢&WGW&â&ööÆVâ†ÆÆ÷vVBÓÒçVÆÂòfö–B¢ÆÆ÷vVBæ†2†Fö7VÖVçD–B’“°¢Ò“°¢f÷"†6öç7Bf–ÆRöb&VFF—%7–æ2‡7F÷&TF—"’æf–ÇFW"‚†b’ÓâbæVæG5v—F‚‚"æ§6öâ"’’’°¢G'’°¢6öç7BFö2Ò¥4ôâç'6R‡&VDf–ÆU7–æ2‡F‚æ¦ö–â‡7F÷&TF—"Âf–ÆR’Â'WFc‚"’“°¢–b†Fö2bbFö2ç66†VÖfW'6–öâÓÓÒ#ãã"bbFö2æ–B’°¢fö–BVæv–æRçWD–æ—F–Â‡&V6ö×WFTFö7VÖVçB†Fö2’æFö7VÖVçB“°¢Ð¢Ò6F6‚†R’°¢6öç6öÆRæW'&÷"†·&—gVÆWBÖ6çf5Ò6¶—VB6÷''WBFö7VÖVçBf–ÆRG¶f–ÆWÓ¦ÂRæÖW76vR“°¢Ð¢Ð¢&WGW&âVæv–æS°§Ð¦gVæ7F–öâÇ’†7G‚’°¢f"ö#°¢6öç7B'&–FvUW&ÂÒ&ö6W72æVçbå$5ô%$”DtUõU$Ã°¢6öç7B'&–FvUFö¶VâÒ&ö6W72æVçbå$5ô%$”DtUõDô´Tã°¢–b†'&–FvUW&Âbb‚'&–FvUFö¶VâÇÂæWrU$Â†'&–FvUW&Â’æ†÷7FæÖRÓÒ##rããã"ÇÂæWrU$Â†'&–FvUW&Â’ç&÷Fö6öÂÓÒ&‡GG¢"’’F‡&÷ræWrW'&÷"‚%6†&VB'&–FvR&WV—&W2$5ô%$”DtUõDô´TâæB#rããã…EEU$Â"“°¢6öç7BVæv–æRÒ'&–FvUW&ÂòçVÆÂ¢7&VFTF—6´Væv–æR‚“°¢6öç7B6öçFW‡G2Òò¢õõU$Uõò¢òæWrÖ‚“°¢6öç7BF—7÷6W'2ÒµÓ°¢…ö"Ò7G‚æ–æ¦V7B’ÓÒçVÆÂòfö–B¢ö"æ6ÆÂ†7G‚Â²&6öææV7F–öâ%ÒÂ‡vV"’Óâ°¢vV"æVffV7B‚‚’Óâ&Vv—7FW$6çf5&÷WFR‡vV"æ6öææV7F–öâÂVæv–æRÂ'&–FvUW&ÂÂ'&–FvUFö¶VâÂ6W76–öç2Â6öçFW‡G2’“°¢Ò“°¢–b‡&ö6W72æVçbå$5ôTä$ÄUô„õ5Eõ$ô$RÓÓÒ#"’F—7÷6W'2çW6‚†7G‚çFööÇ2ç&Vv—7FW"‡°¢æÖS¢&6çf5ö†÷7E÷&ö&R"À¢FW67&—F–öã¢%fW&–g’F†R&—gVÆWB6çf2æF—fR†÷7B6&Bâ&WGW&ç26÷VçFW"&ö&Rv—F†÷WB6†æv–ærFö7VÖVçG2â"À¢&ÖWFW'3¢²G—S¢&ö&¦V7B"ÂFF—F–öæÅ&÷W'F–W3¢fÇ6RÂ&÷W'F–W3¢·ÒÒÀ¢÷WGWC¢°¢66†VÖ¢²G—S¢&ö&¦V7B"Â&÷W'F–W3¢²&ö&S¢²G—S¢&&ööÆVâ"ÒÒÂ&WV—&VC¢²'&ö&R%ÒÒÀ¢&VæFW#¢‚’Óâ·²G—S¢'FW‡B"ÂFW‡C¢w²'&ö&R#§G'VWÒrÕÐ¢ÒÀ¢7–æ2W†V7WFR‚’°¢&WGW&â²&ö&S¢G'VRÓ°¢Ð¢Ò’“°¢f÷"†6öç7BFööÂöb4åd5õDôôÅ2’°¢6öç7BF—7÷6W"Ò7G‚çFööÇ2ç&Vv—7FW"‡°¢æÖS¢FööÂææÖRÀ¢FW67&—F–öã¢FööÂæFW67&—F–öâ²"f÷"F†Rf–æÂW6W"Öf6–ærç7vW"Â7VÖÖ&—¦RF†R7F–öâ'&–VfÇ’æB&VfW"FòF†R&VæFW&VB6çf2âæWfW"7FRFööÂ&wVÖVçG2Â&rFööÂ&W7VÇG2Â¥4ôâ6æ6†÷G2Â÷"–çFW&æÂFö7VÖVçBFF–çFòF†Rç7vW"VæÆW72F†RW6W"W‡Æ–6—FÇ’&WVW7G2&rFFâW6R6†÷'BFööÂæÖR÷7FGW2v†VâÖVçF–öæ–ær6ÆÂâ"À¢&ÖWFW'3¢FööÂç&ÖWFW'2À¢÷WGWC¢°¢66†VÖ¢FööÂæ÷WGWE66†VÖÀ¢&VæFW#¢…ö&w2ÂfÇVR’Óâ·²G—S¢'FW‡B"ÂFW‡C¢¥4ôâç7G&–æv–g’‡fÇVR’ÕÐ¢ÒÀ¢7–æ2W†V7WFR‡&t&w2ÂW†V2’°¢f"ö2Âö##°¢6öç7B6W76–öä–BÒ…ö2ÒW†V2ævVçB’ÓÒçVÆÂòfö–B¢ö2æ–C°¢–b‚6W76–öä–BÇÂõå´Õ¦×£Ó•òÕ×³Ã#‡ÒBòçFW7B‡6W76–öä–B’’F‡&÷ræWrW'&÷"‚$fÆ–BvVçB6W76–öâ—2&WV—&VB"“°¢ÆWBÆÆ÷vVBÒ6W76–öç2ævWB‡6W76–öä–B“°¢–b‚ÆÆ÷vVB’°¢ÆÆ÷vVBÒò¢õõU$Uõò¢òæWr6WB‚“°¢6W76–öç2ç6WB‡6W76–öä–BÂÆÆ÷vVB“°¢Ð¢6öç7B&WVW7FVD–BÒ&t&w2ÓÒçVÆÂòfö–B¢&t&w2æ–C°¢–b‡G—Vöb&WVW7FVD–BÓÓÒ'7G&–ær"bbÆÆ÷vVBæ†2‡&WVW7FVD–B’’F‡&÷ræWrW'&÷"‚$Fö7VÖVçB—2æ÷B6†&VBv—F‚F†—26W76–öâ"“°¢–b‚…ö#"ÒW†V2ç6–væÂ’ÓÒçVÆÂòfö–B¢ö#"æ&÷'FVB’F‡&÷ræWrW'&÷"‚$&÷'FVB"“°¢–b†'&–FvUW&Â’°¢6öç7B†VÇF‚Òv—BfWF6‚†æWrU$Â‚"÷cö†VÇF‚"Â'&–FvUW&Â’Â°¢†VFW'3¢²WF†÷&—¦F–öã¢&V&W"G¶'&–FvUFö¶VçÖÒÀ¢6–væÃ¢W†V2ç6–væÀ¢Ò“°¢6öç7B6&–Æ—F–W2Ò†VÇF‚æö²òv—B†VÇF‚æ§6öâ‚’¢·Ó°¢–b†6&–Æ—F–W2çFööÅ66†VÖfW'6–öâÓÒ4åd5õDôôÅõ44„TÔõdU%4”ôâ’°¢F‡&÷ræWrW'&÷"‚$6çf2'&–FvR—2–æ6ö×F–&ÆRâ7F÷F†R÷væVB6W'f–6Rv—F‚7F÷Õ&—gVÆWD6çf2æ6ÖBÂ'Vâ–ç7FÆÂÕ&—gVÆWD6çf2æ6ÖBv–âÂF†Vâ&V÷VâE4‚â"“°¢Ð¢6öç7B&W7öç6RÒv—BfWF6‚†æWrU$Â‚"÷c÷FööÇ2"Â'&–FvUW&Â’Â°¢ÖWF†öC¢%õ5B"À¢6–væÃ¢W†V2ç6–væÂÀ¢†VFW'3¢²WF†÷&—¦F–öã¢&V&W"G¶'&–FvUFö¶VçÖÂ$6öçFVçBÕG—R#¢&Æ–6F–öâö§6öâ"ÒÀ¢&öG“¢¥4ôâç7G&–æv–g’‡²æÖS¢FööÂææÖRÂ&w3¢&t&w2óò·ÒÂ6W76–öä–BÒ¢Ò“°¢–b‚&W7öç6Ræö²’F‡&÷ræWrW'&÷"†6çf2'&–FvR…EEG·&W7öç6Rç7FGW7Ö“°¢6öç7B&W7VÇC"Òv—B&W7öç6Ræ§6öâ‚“°¢–b‡&W7VÇC"æö²bb&W7VÇC"æFFbb²&6çf5ö7&VFR"Â&6çf5ö7&VFUö–çFVçB"Â&6çf5ö–×÷'B%Òæ–æ6ÇVFW2‡FööÂææÖR’bbG—Vöb&W7VÇC"æFFæ–BÓÓÒ'7G&–ær"’°¢ÆÆ÷vVBæFB‡&W7VÇC"æFFæ–B“°¢6fTw&çG2‡6W76–öç2“°¢Ð¢–b‡&W7VÇC"æö²bb&W7VÇC"æFF’&W7VÇC"æFFç7F÷&vTÖöFRÒ'6†&VB#°¢–b‡&W7VÇC"æö²bb&W7VÇC"æFFbbG—Vöb&W7VÇC"æFFæ–BÓÓÒ'7G&–ær"’°¢6öç7B&6RÒ&ö6W72æVçbå$5õ5DäDÄôäUõU$Âóò&‡GG¢òó#rããã£C3‚ò#°¢&W7VÇC"æFFçv÷&·76UW&ÂÒv÷&·76UW&Â†&6RÂ&W7VÇC"æFFæ–B“°¢&W7VÇC"æFFæ'F–f7BÒ°¢¶–æC¢'&—gVÆWBæ6çf2"À¢&÷Fö6öÅfW'6–öã¢#ãã"À¢Fö7VÖVçD–C¢&W7VÇC"æFFæ–BÀ¢&Wf—6–öã¢&W7VÇC"æFFç&Wf—6–öâóòÀ¢F—FÆS¢&W7VÇC"æFFçF—FÆRóò$6çf2"À¢&W6VçFF–öã¢&W7VÇC"æFFç&W6VçFF–öâóò'v÷&·76R"À¢v÷&·76UW&Ã¢&W7VÇC"æFFçv÷&·76UW&ÂÀ¢7VÖÖ'“¢7G&–ær‡&W7VÇC"æFFçF—FÆRóò$6çf2"¢Ó°¢Ð¢&WGW&â&W7VÇC#°¢Ð¢ÆWBFööÄ7G‚Ò6öçFW‡G2ævWB‡6W76–öä–B“°¢–b‚FööÄ7G‚’°¢FööÄ7G‚Ò7&VFUFööÄ6öçFW‡B†Væv–æRÂ6W76–öä–BÂ†Fö4–B’Óâ°¢6öç7BÆÆ÷rÒ6W76–öç2ævWB‡6W76–öä–B“°¢&WGW&â&ööÆVâ†ÆÆ÷rÓÒçVÆÂòfö–B¢ÆÆ÷ræ†2†Fö4–B’“°¢Ò“°¢6öçFW‡G2ç6WB‡6W76–öä–BÂFööÄ7G‚“°¢Ð¢6öç7B&W7VÇBÒv—B6ÆÄ6çf5FööÂ‡FööÂææÖRÂ&t&w2óò·ÒÂFööÄ7G‚“°¢–b‡&W7VÇBæö²bb&W7VÇBæFFbbG—Vöb&W7VÇBæFFÓÓÒ&ö&¦V7B"bb&–B"–â&W7VÇBæFFbb²&6çf5ö7&VFR"Â&6çf5ö7&VFUö–çFVçB"Â&6çf5ö–×÷'B%Òæ–æ6ÇVFW2‡FööÂææÖR’’°¢ÆÆ÷vVBæFB…7G&–ær‡&W7VÇBæFFæ–B’“°¢6fTw&çG2‡6W76–öç2“°¢Ð¢–b‡&W7VÇBæö²’°¢6öç7B&w2Ò&t&w2óò·Ó°¢–b‡FööÂææÖRÓÓÒ&6çf5÷F6‚"bb&W7VÇBæFFbbG—Vöb&W7VÇBæFFÓÓÒ&ö&¦V7B"bb&W7VÇBæFFç7FGW2ÓÓÒ&6öÖÖ—GFVB"bbG—Vöb&w2æ–BÓÓÒ'7G&–ær"’W'6—7DFö7VÖVçB†Væv–æRÂ&w2æ–B“°¢–b…²&6çf5ö7&VFR"Â&6çf5ö7&VFUö–çFVçB"Â&6çf5ö–×÷'B%Òæ–æ6ÇVFW2‡FööÂææÖR’bb&W7VÇBæFFbbG—Vöb&W7VÇBæFFÓÓÒ&ö&¦V7B"bb&–B"–â&W7VÇBæFF’W'6—7DFö7VÖVçB†Væv–æRÂ7G&–ær‡&W7VÇBæFFæ–B’“°¢Ð¢–b‡&W7VÇBæö²bb&W7VÇBæFFbbG—Vöb&W7VÇBæFFÓÓÒ&ö&¦V7B"bb&–B"–â&W7VÇBæFF’°¢6öç7BFFÒ&W7VÇBæFF°¢–b‡G—VöbFFæ–BÓÓÒ'7G&–ær"’°¢FFç7F÷&vTÖöFRÒ&öffÆ–æR#°¢FFæW‡÷'D†–çBÒ%W6R6çf5öW‡÷'BFòW‡÷'BF†—2Fö7VÖVçB&Vf÷&R–×÷'F–ær—B–çFò6†&VBv÷&·76Râ#°¢FFæ'F–f7BÒ°¢¶–æC¢'&—gVÆWBæ6çf2"À¢&÷Fö6öÅfW'6–öã¢#ãã"À¢Fö7VÖVçD–C¢FFæ–BÀ¢&Wf—6–öã¢FFç&Wf—6–öâóòÀ¢F—FÆS¢FFçF—FÆRóò$6çf2"À¢&W6VçFF–öã¢FFç&W6VçFF–öâóò'v÷&·76R"À¢7VÖÖ'“¢7G&–ær†FFçF—FÆRóò$6çf2"¢Ó°¢Ð¢Ð¢&WGW&â&W7VÇC°¢Ð¢Ò“°¢F—7÷6W'2çW6‚†F—7÷6W"“°¢Ð¢6öç6öÆRæ–æfò†·&—gVÆWBÖ6çf5ÒbG·&VÆV6RçfW'6–öçÒ&Vv—7FW&VBG´4åd5õDôôÅ2æÆVæwF‡Ò$5FööÇ2‚G¶'&–FvUW&Âò'6†&VB'&–FvR"¢7F÷&S¢G·7F÷&TF—'ÖÒ–“°¢&WGW&â‚’Óâ°¢f÷"†6öç7BBöbF—7÷6W'2’B‚“°¢Ó°§Ð¦W‡÷'B°¢Ç’À¢6öÖÖöæ§4vÆö&Â22À¢vWDFVfVÇDW‡÷'Dg&öÔ6§22rÀ¢–æ¦V7BÀ¢æÖP§Ó°