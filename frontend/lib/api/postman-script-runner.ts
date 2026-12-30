/**
 * Sandboxed Postman-compatible Script Engine (`Before request` & `After response`).
 *
 * Executes scripts inside an isolated Blob Web Worker (`window`, `document`,
 * `localStorage`, `cookie`, `fetch`, `XMLHttpRequest`, `WebSocket`, `importScripts`
 * unavailable/shadowed) with a hard timeout that terminates infinite loops.
 *
 * Supports:
 * - `pm.environment.get/set/unset/has/clear/toObject/replaceIn`
 * - `pm.collectionVariables.get/set/unset/has/clear/toObject`
 * - `pm.variables.get/set/has/toObject/replaceIn` (dynamic `$guid`, `$timestamp`, etc.)
 * - `pm.globals.*` & legacy `postman.setEnvironmentVariable` / `tests[...]`
 * - `pm.request.url`, `.method`, `.headers.get/has/add/upsert/remove`, `.body`
 * - `pm.response.code`, `.status`, `.reason()`, `.responseTime`, `.text()`, `.json()`,
 *   `.headers.get/has`, `.to.have.status(...)`, `.to.be.ok`, `.to.be.json`, `.to.have.header(...)`
 * - `pm.cookies.get/has/toObject`
 * - `pm.test(name, fn)` & Chai-style `pm.expect(...)` assertions
 * - `console.log/info/warn/error` capture
 */

import type { ApiKeyValue } from './api-workspace';

export interface ScriptChainEntry {
    scope: 'collection' | 'folder' | 'request';
    label: string;
    code: string;
}

export interface ScriptTestResult {
    name: string;
    passed: boolean;
    error?: string;
    durationMs: number;
    source?: string;
}

export interface ScriptConsoleEntry {
    level: 'log' | 'info' | 'warn' | 'error';
    message: string;
    source?: string;
}

export interface ScriptRequestSnapshot {
    name: string;
    method: string;
    url: string;
    headers: ApiKeyValue[];
    body: unknown;
}

export interface ScriptResponseSnapshot {
    code: number;
    status: string;
    durationMs: number;
    size: number;
    headers: Record<string, string>;
    cookies: Array<{ name: string; value: string; flags?: string[] | string }>;
    body: unknown;
    isBinary?: boolean;
}

export interface RunPostmanScriptsInput {
    phase: 'prerequest' | 'test';
    scripts: ScriptChainEntry[];
    environmentVars: Record<string, string>;
    collectionVars: Record<string, string>;
    runtimeVars?: Record<string, string>;
    request: ScriptRequestSnapshot;
    response?: ScriptResponseSnapshot;
    timeoutMs?: number;
}

export interface ScriptExecutionReport {
    phase: 'prerequest' | 'test';
    tests: ScriptTestResult[];
    logs: ScriptConsoleEntry[];
    scriptError?: string;
    envSet: Record<string, string>;
    envUnset: string[];
    colSet: Record<string, string>;
    colUnset: string[];
    localVars: Record<string, string>;
    requestMutated: boolean;
    mutatedRequest: ScriptRequestSnapshot;
    durationMs: number;
}

const DEFAULT_SCRIPT_TIMEOUT_MS = 3000;

const WORKER_SOURCE = `
"use strict";
const hostPostMessage = self.postMessage.bind(self);

self.onmessage = async function (event) {
    const payload = event.data;
    const started = Date.now();
    const tests = [];
    const logs = [];
    const envStore = Object.assign({}, payload.environmentVars || {});
    const colStore = Object.assign({}, payload.collectionVars || {});
    const localStore = Object.assign({}, payload.runtimeVars || {});
    const envSet = {};
    const envUnset = new Set();
    const colSet = {};
    const colUnset = new Set();

    const formatArg = (v) => {
        if (v === undefined) return "undefined";
        if (v === null) return "null";
        if (typeof v === "string") return v;
        if (v instanceof Error) return v.message || String(v);
        try { return JSON.stringify(v); } catch { return String(v); }
    };

    const pushLog = (level, args, source) => {
        if (logs.length >= 200) return;
        const text = args.map(formatArg).join(" ").slice(0, 2000);
        logs.push({ level, message: text, source });
    };

    const safeStr = (val) => {
        if (val === undefined || val === null) return "";
        if (typeof val === "object") {
            try { return JSON.stringify(val); } catch { return String(val); }
        }
        return String(val);
    };

    const resolveDynamic = (key) => {
        switch (key) {
            case "$guid":
            case "$uuid":
                return typeof crypto !== "undefined" && crypto.randomUUID
                    ? crypto.randomUUID()
                    : "00000000-0000-4000-8000-000000000000";
            case "$timestamp":
                return String(Math.floor(Date.now() / 1000));
            case "$isoTimestamp":
                return new Date().toISOString();
            case "$randomInt":
                return String(Math.floor(Math.random() * 1001));
            default:
                return undefined;
        }
    };

    const replaceVars = (str) => {
        if (typeof str !== "string") return "";
        return str.replace(/\\{\\{\\s*([^{}]+?)\\s*\\}\\}/g, (match, rawKey) => {
            const k = rawKey.trim();
            const dyn = resolveDynamic(k);
            if (dyn !== undefined) return dyn;
            if (Object.prototype.hasOwnProperty.call(localStore, k)) return localStore[k];
            if (Object.prototype.hasOwnProperty.call(envStore, k)) return envStore[k];
            if (Object.prototype.hasOwnProperty.call(colStore, k)) return colStore[k];
            return match;
        });
    };

    const makeVarBag = (store, setRec, unsetSet) => ({
        get: (key) => (typeof key === "string" && Object.prototype.hasOwnProperty.call(store, key) ? store[key] : undefined),
        has: (key) => typeof key === "string" && Object.prototype.hasOwnProperty.call(store, key),
        set: (key, val) => {
            if (typeof key !== "string" || !key.trim()) return;
            const k = key.trim();
            if (k === "__proto__" || k === "constructor" || k === "prototype") return;
            const strVal = safeStr(val);
            store[k] = strVal;
            if (setRec) setRec[k] = strVal;
            if (unsetSet) unsetSet.delete(k);
        },
        unset: (key) => {
            if (typeof key !== "string" || !key.trim()) return;
            const k = key.trim();
            delete store[k];
            if (setRec) delete setRec[k];
            if (unsetSet) unsetSet.add(k);
        },
        clear: () => {
            for (const k of Object.keys(store)) {
                delete store[k];
                if (setRec) delete setRec[k];
                if (unsetSet) unsetSet.add(k);
            }
        },
        toObject: () => Object.assign({}, store),
        replaceIn: replaceVars,
    });

    const environmentBag = makeVarBag(envStore, envSet, envUnset);
    const collectionBag = makeVarBag(colStore, colSet, colUnset);
    const globalsBag = makeVarBag(localStore, null, null);
    const variablesBag = {
        get: (key) => {
            if (typeof key !== "string") return undefined;
            if (Object.prototype.hasOwnProperty.call(localStore, key)) return localStore[key];
            if (Object.prototype.hasOwnProperty.call(envStore, key)) return envStore[key];
            if (Object.prototype.hasOwnProperty.call(colStore, key)) return colStore[key];
            return undefined;
        },
        has: (key) =>
            typeof key === "string" &&
            (Object.prototype.hasOwnProperty.call(localStore, key) ||
                Object.prototype.hasOwnProperty.call(envStore, key) ||
                Object.prototype.hasOwnProperty.call(colStore, key)),
        set: (key, val) => globalsBag.set(key, val),
        unset: (key) => globalsBag.unset(key),
        toObject: () => Object.assign({}, colStore, envStore, localStore),
        replaceIn: replaceVars,
    };

    const reqState = {
        name: (payload.request && payload.request.name) || "",
        method: (payload.request && payload.request.method) || "GET",
        url: (payload.request && payload.request.url) || "",
        headers: Array.isArray(payload.request && payload.request.headers)
            ? payload.request.headers.map((h) => Object.assign({}, h))
            : [],
        body: payload.request ? payload.request.body : null,
    };
    let requestMutated = false;

    const reqHeaders = {
        get: (name) => {
            const target = String(name || "").toLowerCase();
            const found = reqState.headers.find((h) => h && h.enabled !== false && String(h.key || "").toLowerCase() === target);
            return found ? found.value : undefined;
        },
        has: (name) => {
            const target = String(name || "").toLowerCase();
            return reqState.headers.some((h) => h && h.enabled !== false && String(h.key || "").toLowerCase() === target);
        },
        add: (arg, valArg) => {
            const key = typeof arg === "string" ? arg : arg && arg.key;
            const value = typeof arg === "string" ? safeStr(valArg) : safeStr(arg && arg.value);
            if (!key) return;
            reqState.headers.push({ key: String(key), value, enabled: true });
            requestMutated = true;
        },
        upsert: (arg, valArg) => {
            const key = typeof arg === "string" ? arg : arg && arg.key;
            const value = typeof arg === "string" ? safeStr(valArg) : safeStr(arg && arg.value);
            if (!key) return;
            const target = String(key).toLowerCase();
            const idx = reqState.headers.findIndex((h) => h && String(h.key || "").toLowerCase() === target);
            if (idx >= 0) {
                reqState.headers[idx] = { key: reqState.headers[idx].key || String(key), value, enabled: true };
            } else {
                reqState.headers.push({ key: String(key), value, enabled: true });
            }
            requestMutated = true;
        },
        remove: (name) => {
            const target = String(name || "").toLowerCase();
            const before = reqState.headers.length;
            reqState.headers = reqState.headers.filter((h) => !h || String(h.key || "").toLowerCase() !== target);
            if (reqState.headers.length !== before) requestMutated = true;
        },
        each: (fn) => { if (typeof fn === "function") reqState.headers.forEach(fn); },
        all: () => reqState.headers.slice(),
        toObject: () => {
            const out = {};
            for (const h of reqState.headers) {
                if (h && h.enabled !== false && h.key) out[h.key] = h.value;
            }
            return out;
        },
    };

    const pmRequest = {
        get url() { return reqState.url; },
        set url(next) { reqState.url = safeStr(next); requestMutated = true; },
        get method() { return reqState.method; },
        set method(next) { reqState.method = safeStr(next).toUpperCase(); requestMutated = true; },
        headers: reqHeaders,
        get body() { return reqState.body; },
        set body(next) { reqState.body = next; requestMutated = true; },
    };

    const rawResp = payload.response || null;
    const respHeadersMap = {};
    if (rawResp && rawResp.headers && typeof rawResp.headers === "object") {
        for (const [k, v] of Object.entries(rawResp.headers)) {
            respHeadersMap[String(k).toLowerCase()] = Array.isArray(v) ? v.join(", ") : safeStr(v);
        }
    }
    const respText = rawResp
        ? (typeof rawResp.body === "string"
            ? rawResp.body
            : rawResp.body === undefined || rawResp.body === null
              ? ""
              : JSON.stringify(rawResp.body))
        : "";
    let cachedJson;
    let jsonParsed = false;

    const deepEqual = (a, b) => {
        if (Object.is(a, b)) return true;
        if (!a || !b || typeof a !== "object" || typeof b !== "object") return false;
        if (Array.isArray(a) !== Array.isArray(b)) return false;
        const ka = Object.keys(a);
        const kb = Object.keys(b);
        if (ka.length !== kb.length) return false;
        return ka.every((k) => Object.prototype.hasOwnProperty.call(b, k) && deepEqual(a[k], b[k]));
    };

    const assertCond = (cond, msg) => {
        if (!cond) throw new Error(msg || "Assertion failed");
    };

    const createExpect = (actual) => {
        let negated = false;
        let deep = false;
        const check = (cond, posMsg, negMsg) => {
            if (negated ? cond : !cond) {
                throw new Error(negated ? negMsg : posMsg);
            }
            return chain;
        };
        const typeOfVal = (v) => {
            if (v === null) return "null";
            if (Array.isArray(v)) return "array";
            return typeof v;
        };
        const chain = {
            equal: (expected) =>
                check(
                    deep ? deepEqual(actual, expected) : actual === expected,
                    "Expected " + formatArg(actual) + " to equal " + formatArg(expected),
                    "Expected " + formatArg(actual) + " not to equal " + formatArg(expected),
                ),
            equals: (expected) => chain.equal(expected),
            eq: (expected) => chain.equal(expected),
            eql: (expected) =>
                check(
                    deepEqual(actual, expected),
                    "Expected " + formatArg(actual) + " to deep equal " + formatArg(expected),
                    "Expected " + formatArg(actual) + " not to deep equal " + formatArg(expected),
                ),
            a: (type) => {
                const got = typeOfVal(actual);
                return check(
                    got === String(type).toLowerCase(),
                    "Expected type " + type + ", got " + got,
                    "Expected type not to be " + type,
                );
            },
            an: (type) => chain.a(type),
            include: (sub) => {
                const ok = typeof actual === "string"
                    ? actual.includes(String(sub))
                    : Array.isArray(actual)
                      ? actual.includes(sub)
                      : actual && typeof actual === "object"
                        ? Object.entries(sub || {}).every(([k, v]) => deepEqual(actual[k], v))
                        : false;
                return check(ok, "Expected " + formatArg(actual) + " to include " + formatArg(sub), "Expected not to include " + formatArg(sub));
            },
            includes: (sub) => chain.include(sub),
            contain: (sub) => chain.include(sub),
            contains: (sub) => chain.include(sub),
            property: (prop, val) => {
                const hasProp = actual !== null && actual !== undefined && Object.prototype.hasOwnProperty.call(actual, prop);
                if (arguments.length >= 2 && hasProp) {
                    const eq = deep ? deepEqual(actual[prop], val) : actual[prop] === val;
                    return check(eq, "Expected property " + prop + " to equal " + formatArg(val), "Expected property " + prop + " not to equal " + formatArg(val));
                }
                return check(hasProp, "Expected object to have property " + prop, "Expected object not to have property " + prop);
            },
            lengthOf: (len) => {
                const actualLen = actual && typeof actual.length === "number" ? actual.length : -1;
                return check(actualLen === len, "Expected length " + len + ", got " + actualLen, "Expected length not to be " + len);
            },
            length: (len) => chain.lengthOf(len),
            above: (n) => check(Number(actual) > n, "Expected " + actual + " > " + n, "Expected " + actual + " <= " + n),
            gt: (n) => chain.above(n),
            greaterThan: (n) => chain.above(n),
            below: (n) => check(Number(actual) < n, "Expected " + actual + " < " + n, "Expected " + actual + " >= " + n),
            lt: (n) => chain.below(n),
            lessThan: (n) => chain.below(n),
            least: (n) => check(Number(actual) >= n, "Expected " + actual + " >= " + n, "Expected " + actual + " < " + n),
            gte: (n) => chain.least(n),
            most: (n) => check(Number(actual) <= n, "Expected " + actual + " <= " + n, "Expected " + actual + " > " + n),
            lte: (n) => chain.most(n),
            match: (re) => check(new RegExp(re).test(String(actual || "")), "Expected " + formatArg(actual) + " to match " + re, "Expected not to match " + re),
            oneOf: (list) => check(Array.isArray(list) && list.includes(actual), "Expected " + formatArg(actual) + " to be one of " + formatArg(list), "Expected not to be one of list"),
        };
        const flags = ["to", "be", "been", "is", "that", "which", "and", "has", "have", "with", "at", "of", "same"];
        for (const word of flags) {
            Object.defineProperty(chain, word, { get: () => chain });
        }
        Object.defineProperty(chain, "not", { get: () => { negated = !negated; return chain; } });
        Object.defineProperty(chain, "deep", { get: () => { deep = true; return chain; } });
        Object.defineProperty(chain, "true", { get: () => check(actual === true, "Expected true", "Expected not true") });
        Object.defineProperty(chain, "false", { get: () => check(actual === false, "Expected false", "Expected not false") });
        Object.defineProperty(chain, "null", { get: () => check(actual === null, "Expected null", "Expected not null") });
        Object.defineProperty(chain, "undefined", { get: () => check(actual === undefined, "Expected undefined", "Expected not undefined") });
        Object.defineProperty(chain, "ok", { get: () => check(Boolean(actual), "Expected truthy value", "Expected falsy value") });
        Object.defineProperty(chain, "exist", { get: () => check(actual !== null && actual !== undefined, "Expected value to exist", "Expected value not to exist") });
        Object.defineProperty(chain, "empty", {
            get: () => {
                const isEmpty = actual === "" || (Array.isArray(actual) && actual.length === 0) || (actual && typeof actual === "object" && Object.keys(actual).length === 0);
                return check(Boolean(isEmpty), "Expected empty value", "Expected non-empty value");
            },
        });
        return chain;
    };

    const pmResponse = rawResp ? {
        code: Number(rawResp.code || 0),
        status: String(rawResp.status || ""),
        reason: () => String(rawResp.status || ""),
        responseTime: Number(rawResp.durationMs || 0),
        responseSize: Number(rawResp.size || 0),
        text: () => respText,
        json: () => {
            if (!jsonParsed) {
                if (typeof rawResp.body === "object" && rawResp.body !== null) {
                    cachedJson = rawResp.body;
                } else {
                    cachedJson = JSON.parse(respText);
                }
                jsonParsed = true;
            }
            return cachedJson;
        },
        headers: {
            get: (name) => respHeadersMap[String(name || "").toLowerCase()],
            has: (name) => Object.prototype.hasOwnProperty.call(respHeadersMap, String(name || "").toLowerCase()),
            all: () => Object.assign({}, respHeadersMap),
            toObject: () => Object.assign({}, respHeadersMap),
            each: (fn) => { if (typeof fn === "function") Object.entries(respHeadersMap).forEach(([k, v]) => fn({ key: k, value: v })); },
        },
        to: {
            have: {
                status: (expected) => {
                    if (typeof expected === "number") assertCond(Number(rawResp.code) === expected, "Expected status " + expected + " but got " + rawResp.code);
                    else assertCond(String(rawResp.status || "").toLowerCase() === String(expected).toLowerCase(), "Expected status " + expected + " but got " + rawResp.status);
                },
                header: (name, expectedVal) => {
                    const key = String(name || "").toLowerCase();
                    assertCond(Object.prototype.hasOwnProperty.call(respHeadersMap, key), "Expected header '" + name + "' to be present");
                    if (expectedVal !== undefined) {
                        assertCond(String(respHeadersMap[key]).includes(String(expectedVal)), "Expected header '" + name + "' to match '" + expectedVal + "'");
                    }
                },
                body: (expected) => {
                    if (expected instanceof RegExp) assertCond(expected.test(respText), "Expected body to match " + expected);
                    else if (expected !== undefined) assertCond(respText.includes(String(expected)), "Expected body to contain " + expected);
                    else assertCond(respText.length > 0, "Expected non-empty response body");
                },
            },
            be: {
                get ok() { assertCond(Number(rawResp.code) >= 200 && Number(rawResp.code) < 300, "Expected 2xx status, got " + rawResp.code); return true; },
                get success() { assertCond(Number(rawResp.code) >= 200 && Number(rawResp.code) < 300, "Expected 2xx status, got " + rawResp.code); return true; },
                get json() { try { pmResponse.json(); return true; } catch { throw new Error("Expected valid JSON response body"); } },
                get error() { assertCond(Number(rawResp.code) >= 400, "Expected 4xx/5xx status, got " + rawResp.code); return true; },
                get clientError() { assertCond(Number(rawResp.code) >= 400 && Number(rawResp.code) < 500, "Expected 4xx status, got " + rawResp.code); return true; },
                get serverError() { assertCond(Number(rawResp.code) >= 500, "Expected 5xx status, got " + rawResp.code); return true; },
            },
        },
    } : undefined;

    const cookieMap = {};
    if (rawResp && Array.isArray(rawResp.cookies)) {
        for (const c of rawResp.cookies) {
            if (c && c.name) cookieMap[c.name] = safeStr(c.value);
        }
    }
    const pmCookies = {
        get: (name) => cookieMap[name],
        has: (name) => Object.prototype.hasOwnProperty.call(cookieMap, name),
        toObject: () => Object.assign({}, cookieMap),
    };

    const legacyPostman = {
        setEnvironmentVariable: (k, v) => environmentBag.set(k, v),
        getEnvironmentVariable: (k) => environmentBag.get(k),
        clearEnvironmentVariable: (k) => environmentBag.unset(k),
        setGlobalVariable: (k, v) => variablesBag.set(k, v),
        getGlobalVariable: (k) => variablesBag.get(k),
        clearGlobalVariable: (k) => globalsBag.unset(k),
    };

    let currentSource = "";
    const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor;
    let scriptError;

    for (const item of payload.scripts || []) {
        if (!item || !item.code || !String(item.code).trim()) continue;
        currentSource = item.label || item.scope || "script";
        const pendingTestPromises = [];
        const legacyTests = {};

        const pm = {
            environment: environmentBag,
            collectionVariables: collectionBag,
            globals: globalsBag,
            variables: variablesBag,
            request: pmRequest,
            response: pmResponse,
            cookies: pmCookies,
            info: {
                eventName: payload.phase === "prerequest" ? "prerequest" : "test",
                requestName: reqState.name,
                iteration: 0,
                iterationCount: 1,
            },
            expect: createExpect,
            test: (name, fn) => {
                const tStart = Date.now();
                const testName = safeStr(name) || "Unnamed test";
                try {
                    const out = typeof fn === "function" ? fn() : undefined;
                    if (out && typeof out.then === "function") {
                        pendingTestPromises.push(
                            Promise.resolve(out)
                                .then(() => tests.push({ name: testName, passed: true, durationMs: Date.now() - tStart, source: currentSource }))
                                .catch((err) => tests.push({ name: testName, passed: false, error: (err && err.message) || String(err), durationMs: Date.now() - tStart, source: currentSource })),
                        );
                    } else {
                        tests.push({ name: testName, passed: true, durationMs: Date.now() - tStart, source: currentSource });
                    }
                } catch (err) {
                    tests.push({
                        name: testName,
                        passed: false,
                        error: (err && err.message) || String(err),
                        durationMs: Date.now() - tStart,
                        source: currentSource,
                    });
                }
            },
        };

        const scriptConsole = {
            log: (...args) => pushLog("log", args, currentSource),
            info: (...args) => pushLog("info", args, currentSource),
            warn: (...args) => pushLog("warn", args, currentSource),
            error: (...args) => pushLog("error", args, currentSource),
        };

        try {
            const runner = new AsyncFunction(
                "pm",
                "postman",
                "tests",
                "console",
                "fetch",
                "XMLHttpRequest",
                "WebSocket",
                "importScripts",
                "indexedDB",
                "caches",
                "BroadcastChannel",
                "MessageChannel",
                "EventSource",
                "navigator",
                "postMessage",
                "self",
                "globalThis",
                String(item.code),
            );
            await runner(
                pm,
                legacyPostman,
                legacyTests,
                scriptConsole,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
                undefined,
            );
            if (pendingTestPromises.length > 0) {
                await Promise.all(pendingTestPromises);
            }
            for (const [tName, tVal] of Object.entries(legacyTests)) {
                tests.push({
                    name: tName,
                    passed: Boolean(tVal),
                    error: tVal ? undefined : "Legacy test expression evaluated to false",
                    durationMs: 0,
                    source: currentSource,
                });
            }
        } catch (err) {
            scriptError = (err && err.message ? err.message : String(err)) + (currentSource ? " (" + currentSource + ")" : "");
            pushLog("error", [scriptError], currentSource);
            break;
        }
    }

    hostPostMessage({
        phase: payload.phase,
        tests,
        logs,
        scriptError,
        envSet,
        envUnset: Array.from(envUnset),
        colSet,
        colUnset: Array.from(colUnset),
        localVars: localStore,
        requestMutated,
        mutatedRequest: reqState,
        durationMs: Date.now() - started,
    });
};
`;

function emptyReport(input: RunPostmanScriptsInput, scriptError?: string): ScriptExecutionReport {
    return {
        phase: input.phase,
        tests: [],
        logs: scriptError ? [{ level: 'error', message: scriptError }] : [],
        scriptError,
        envSet: {},
        envUnset: [],
        colSet: {},
        colUnset: [],
        localVars: { ...(input.runtimeVars ?? {}) },
        requestMutated: false,
        mutatedRequest: {
            ...input.request,
            headers: input.request.headers.map((h) => ({ ...h })),
        },
        durationMs: 0,
    };
}

export async function runPostmanScripts(input: RunPostmanScriptsInput): Promise<ScriptExecutionReport> {
    const activeScripts = input.scripts.filter((s) => s.code && s.code.trim().length > 0);
    if (activeScripts.length === 0) {
        return emptyReport(input);
    }

    if (typeof Worker === 'undefined' || typeof Blob === 'undefined' || typeof URL === 'undefined') {
        return emptyReport(input, 'Web Worker sandbox is not available in this browser environment');
    }

    const timeoutMs = Math.max(500, Math.min(10_000, input.timeoutMs ?? DEFAULT_SCRIPT_TIMEOUT_MS));
    const blob = new Blob([WORKER_SOURCE], { type: 'application/javascript' });
    const workerUrl = URL.createObjectURL(blob);

    return new Promise<ScriptExecutionReport>((resolve) => {
        let settled = false;
        let worker: Worker | null = null;
        let timer: ReturnType<typeof setTimeout> | null = null;

        const finish = (report: ScriptExecutionReport) => {
            if (settled) return;
            settled = true;
            if (timer) clearTimeout(timer);
            try {
                worker?.terminate();
            } catch {
                // ignore
            }
            URL.revokeObjectURL(workerUrl);
            resolve(report);
        };

        try {
            worker = new Worker(workerUrl);
        } catch (err: any) {
            finish(emptyReport(input, `Could not start script sandbox: ${err?.message || 'Worker blocked'}`));
            return;
        }

        timer = setTimeout(() => {
            finish(emptyReport(input, `Script timed out after ${timeoutMs} ms`));
        }, timeoutMs);

        worker.onmessage = (event: MessageEvent<ScriptExecutionReport>) => {
            finish(event.data);
        };

        worker.onerror = (event: ErrorEvent) => {
            finish(emptyReport(input, event.message || 'Script execution error'));
        };

        worker.postMessage({
            phase: input.phase,
            scripts: activeScripts,
            environmentVars: input.environmentVars,
            collectionVars: input.collectionVars,
            runtimeVars: input.runtimeVars ?? {},
            request: input.request,
            response: input.response ?? null,
        });
    });
}
