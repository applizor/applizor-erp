/**
 * API Workspace outbound execution security policy & DNS-pinned agents.
 *
 * Goals:
 * 1. Cloud metadata / link-local / unspecified / multicast / NAT64 / Teredo
 *    addresses are ALWAYS blocked (never allowlistable, even in dev).
 * 2. Localhost / private LAN execution is explicitly policy-controlled:
 *    - `API_EXEC_ALLOW_LOCALHOST=true` (or non-production unless explicitly `'false'`)
 *      permits loopback hosts (`localhost`, `127.0.0.1`, `::1`, `host.docker.internal`).
 *    - `API_EXEC_ALLOWED_HOSTS` (comma-separated hostnames or IPv4/CIDR prefixes)
 *      permits explicit internal staging/VPN hosts for self-hosted enterprises.
 *    - In cloud production (default `false`), returns structured error code
 *      `SSRF_LOCALHOST_BLOCKED` / `SSRF_PRIVATE_BLOCKED` with actionable suggestion
 *      pointing the UI to Browser Direct (Localhost) mode.
 * 3. DNS rebinding TOCTOU protection: resolves hostname ONCE and returns a
 *    pinned Node http/https lookup callback bound to the validated IP address.
 */

import dns from 'dns';
import http from 'http';
import https from 'https';
import { isIP } from 'net';

export type ExecutionPolicyErrorCode =
    | 'INVALID_URL'
    | 'UNSUPPORTED_PROTOCOL'
    | 'SSRF_METADATA_BLOCKED'
    | 'SSRF_LOCALHOST_BLOCKED'
    | 'SSRF_PRIVATE_BLOCKED'
    | 'DNS_RESOLUTION_FAILED';

export class ExecutionPolicyError extends Error {
    readonly code: ExecutionPolicyErrorCode;
    readonly suggestion?: string;

    constructor(code: ExecutionPolicyErrorCode, message: string, suggestion?: string) {
        super(message);
        this.name = 'ExecutionPolicyError';
        this.code = code;
        this.suggestion = suggestion;
    }
}

export interface ExecutionPolicyOptions {
    /** Per-project opt-in flag (`ApiWorkspaceSettings.allowLocalExecution`). */
    projectAllowLocal?: boolean;
    /** Override env allow-localhost flag (mainly for tests). */
    allowLocalhostEnv?: boolean;
    /** Override env allowlist (mainly for tests). */
    allowedHostsEnv?: string[];
    /** Override NODE_ENV check (mainly for tests). */
    nodeEnv?: string;
}

export type PinnedAddressEntry = {
    address: string;
    family: 4 | 6;
};

export interface ValidatedExecutionTarget {
    url: string;
    parsed: URL;
    hostname: string;
    resolvedAddress?: string;
    resolvedFamily?: 4 | 6;
    resolvedAddresses?: PinnedAddressEntry[];
    isLocalhost: boolean;
    isPrivate: boolean;
    httpAgent?: http.Agent;
    httpsAgent?: https.Agent;
}

function stripBrackets(host: string): string {
    return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

function parseIPv4(ip: string): number[] | null {
    const parts = ip.split('.');
    if (parts.length !== 4) return null;
    const bytes: number[] = [];
    for (const part of parts) {
        if (!/^\d{1,3}$/.test(part)) return null;
        const n = Number(part);
        if (!Number.isInteger(n) || n < 0 || n > 255) return null;
        bytes.push(n);
    }
    return bytes;
}

function parseIPv6(ip: string): number[] | null {
    const raw = stripBrackets(ip.toLowerCase()).split('%')[0];
    if (!raw.includes(':')) return null;

    // Handle embedded IPv4 tail (e.g. ::ffff:127.0.0.1)
    let working = raw;
    let embeddedV4: number[] | null = null;
    const lastColon = working.lastIndexOf(':');
    if (lastColon !== -1 && working.slice(lastColon + 1).includes('.')) {
        embeddedV4 = parseIPv4(working.slice(lastColon + 1));
        if (!embeddedV4) return null;
        working = `${working.slice(0, lastColon)}:0:0`;
    }

    const halves = working.split('::');
    if (halves.length > 2) return null;

    const parsePart = (part: string): number[] | null => {
        if (!part) return [];
        const tokens = part.split(':');
        const out: number[] = [];
        for (const t of tokens) {
            if (!/^[0-9a-f]{1,4}$/.test(t)) return null;
            out.push(parseInt(t, 16));
        }
        return out;
    };

    const left = parsePart(halves[0]);
    const right = halves.length === 2 ? parsePart(halves[1]) : [];
    if (!left || !right) return null;

    let groups: number[];
    if (halves.length === 2) {
        const missing = 8 - (left.length + right.length);
        if (missing < 1) return null;
        groups = [...left, ...new Array(missing).fill(0), ...right];
    } else {
        groups = left;
    }
    if (groups.length !== 8) return null;

    if (embeddedV4) {
        groups[6] = (embeddedV4[0] << 8) | embeddedV4[1];
        groups[7] = (embeddedV4[2] << 8) | embeddedV4[3];
    }

    const bytes: number[] = [];
    for (const g of groups) bytes.push((g >> 8) & 0xff, g & 0xff);
    return bytes;
}

const METADATA_HOSTNAMES = new Set([
    'metadata.google.internal',
    'metadata.goog',
    'metadata.azure.com',
    'instance-data',
]);

function isMetadataIPv4(bytes: number[]): boolean {
    const [a, b, c, d] = bytes;
    // 169.254.0.0/16 (link-local + AWS/GCP/Azure metadata 169.254.169.254)
    if (a === 169 && b === 254) return true;
    // 100.100.100.200 (Alibaba Cloud metadata)
    if (a === 100 && b === 100 && c === 100 && d === 200) return true;
    return false;
}

function isLoopbackIPv4(bytes: number[]): boolean {
    return bytes[0] === 127;
}

function isAlwaysBlockedIPv4(bytes: number[]): boolean {
    const [a, b, c] = bytes;
    if (isMetadataIPv4(bytes)) return true;
    if (a === 0) return true; // 0.0.0.0/8
    if (a >= 224) return true; // multicast + reserved
    if (a === 192 && b === 0 && c === 2) return true; // TEST-NET-1
    if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
    if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
    return false;
}

function isPrivateIPv4(bytes: number[]): boolean {
    const [a, b, c] = bytes;
    if (a === 10) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a === 192 && b === 0 && c === 0) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    return false;
}

function isLoopbackIPv6(bytes: number[]): boolean {
    return bytes.slice(0, 15).every((b) => b === 0) && bytes[15] === 1;
}

function isMappedIPv4(bytes: number[]): number[] | null {
    if (bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
        return bytes.slice(12);
    }
    return null;
}

function classifyIPv6(bytes: number[]): { metadata: boolean; alwaysBlocked: boolean; loopback: boolean; privateNet: boolean } {
    const mapped = isMappedIPv4(bytes);
    if (mapped) {
        return {
            metadata: isMetadataIPv4(mapped),
            alwaysBlocked: isAlwaysBlockedIPv4(mapped),
            loopback: isLoopbackIPv4(mapped),
            privateNet: isPrivateIPv4(mapped),
        };
    }

    // :: unspecified
    if (bytes.every((b) => b === 0)) return { metadata: false, alwaysBlocked: true, loopback: false, privateNet: false };
    // ::1 loopback
    if (isLoopbackIPv6(bytes)) return { metadata: false, alwaysBlocked: false, loopback: true, privateNet: false };
    // ::x.y.z.w deprecated IPv4-compatible
    if (bytes.slice(0, 12).every((b) => b === 0)) {
        const v4 = bytes.slice(12);
        return {
            metadata: isMetadataIPv4(v4),
            alwaysBlocked: isAlwaysBlockedIPv4(v4),
            loopback: isLoopbackIPv4(v4),
            privateNet: isPrivateIPv4(v4),
        };
    }
    // AWS IPv6 metadata fd00:ec2::254
    if (bytes[0] === 0xfd && bytes[1] === 0x00 && bytes[2] === 0x0e && bytes[3] === 0xc2 &&
        bytes.slice(4, 14).every((b) => b === 0) && bytes[14] === 0x02 && bytes[15] === 0x54) {
        return { metadata: true, alwaysBlocked: true, loopback: false, privateNet: true };
    }
    // fe80::/10 link-local (never allowlistable)
    if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) {
        return { metadata: true, alwaysBlocked: true, loopback: false, privateNet: true };
    }
    // ff00::/8 multicast
    if (bytes[0] === 0xff) return { metadata: false, alwaysBlocked: true, loopback: false, privateNet: false };
    // 64:ff9b::/96 NAT64
    if (bytes[0] === 0x00 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b) {
        return { metadata: false, alwaysBlocked: true, loopback: false, privateNet: true };
    }
    // 2001:0000::/32 Teredo
    if (bytes[0] === 0x20 && bytes[1] === 0x01 && bytes[2] === 0x00 && bytes[3] === 0x00) {
        return { metadata: false, alwaysBlocked: true, loopback: false, privateNet: true };
    }
    // 100::/64 discard prefix
    if (bytes[0] === 0x01 && bytes[1] === 0x00 && bytes.slice(2, 8).every((b) => b === 0)) {
        return { metadata: false, alwaysBlocked: true, loopback: false, privateNet: true };
    }
    // fc00::/7 unique local
    if ((bytes[0] & 0xfe) === 0xfc) {
        return { metadata: false, alwaysBlocked: false, loopback: false, privateNet: true };
    }

    return { metadata: false, alwaysBlocked: false, loopback: false, privateNet: false };
}

function classifyIp(ip: string): { metadata: boolean; alwaysBlocked: boolean; loopback: boolean; privateNet: boolean } {
    const bare = stripBrackets(ip.toLowerCase());
    if (bare.includes(':')) {
        const v6 = parseIPv6(bare);
        // Fail closed on unparseable IPv6 strings
        if (!v6) return { metadata: false, alwaysBlocked: true, loopback: false, privateNet: true };
        return classifyIPv6(v6);
    }
    const v4 = parseIPv4(bare);
    if (v4) {
        return {
            metadata: isMetadataIPv4(v4),
            alwaysBlocked: isAlwaysBlockedIPv4(v4),
            loopback: isLoopbackIPv4(v4),
            privateNet: isPrivateIPv4(v4),
        };
    }
    return { metadata: false, alwaysBlocked: false, loopback: false, privateNet: false };
}

export function isLocalhostHostname(hostname: string): boolean {
    const host = stripBrackets((hostname || '').toLowerCase());
    return (
        host === 'localhost' ||
        host.endsWith('.localhost') ||
        host === 'host.docker.internal' ||
        host === '127.0.0.1' ||
        host === '::1'
    );
}

function ipMatchesRule(ip: string, rule: string): boolean {
    const trimmed = rule.trim().toLowerCase();
    if (!trimmed) return false;
    if (trimmed.includes('/')) {
        const [net, bitsRaw] = trimmed.split('/');
        const bits = Number(bitsRaw);
        const target = parseIPv4(ip);
        const network = parseIPv4(net);
        if (!target || !network || !Number.isInteger(bits) || bits < 0 || bits > 32) return false;
        const mask = bits === 0 ? 0 : (~0 << (32 - bits)) >>> 0;
        const toInt = (b: number[]) => ((b[0] << 24) | (b[1] << 16) | (b[2] << 8) | b[3]) >>> 0;
        return (toInt(target) & mask) === (toInt(network) & mask);
    }
    return stripBrackets(ip.toLowerCase()) === stripBrackets(trimmed);
}

function hostMatchesAllowlist(hostname: string, resolvedAddress: string | undefined, allowlist: string[]): boolean {
    const host = stripBrackets(hostname.toLowerCase());
    for (const rawRule of allowlist) {
        const rule = rawRule.trim().toLowerCase();
        if (!rule) continue;
        if (rule === host) return true;
        if (rule.startsWith('*.') && host.endsWith(rule.slice(1))) return true;
        if (resolvedAddress && ipMatchesRule(resolvedAddress, rule)) return true;
        if (isIP(host) !== 0 && ipMatchesRule(host, rule)) return true;
    }
    return false;
}

export function getServerLocalhostPolicy(options: ExecutionPolicyOptions = {}): {
    allowLocalhost: boolean;
    allowedHosts: string[];
} {
    const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'development';
    let allowLocalhost: boolean;
    if (typeof options.allowLocalhostEnv === 'boolean') {
        allowLocalhost = options.allowLocalhostEnv;
    } else if (process.env.API_EXEC_ALLOW_LOCALHOST === 'true') {
        allowLocalhost = true;
    } else if (process.env.API_EXEC_ALLOW_LOCALHOST === 'false') {
        allowLocalhost = false;
    } else {
        // Safe default: off in production & test unless explicitly enabled; on in local dev.
        allowLocalhost = nodeEnv === 'development';
    }

    const allowedHosts =
        options.allowedHostsEnv ??
        (process.env.API_EXEC_ALLOWED_HOSTS || '')
            .split(',')
            .map((entry) => entry.trim())
            .filter(Boolean);

    return { allowLocalhost, allowedHosts };
}

function createPinnedAgents(
    hostname: string,
    address: string,
    family: 4 | 6,
    entries: PinnedAddressEntry[] = [{ address, family }],
): {
    httpAgent: http.Agent;
    httpsAgent: https.Agent;
} {
    const targetHost = stripBrackets(hostname.toLowerCase());
    const validEntries = entries.length > 0 ? entries : [{ address, family }];
    // Support both legacy `(host, opts, cb)` and Node 20/22 Happy Eyeballs `{ all: true }`.
    const lookup: http.AgentOptions['lookup'] = (requestedHost, optsOrCb, maybeCb) => {
        const opts = typeof optsOrCb === 'function' ? {} : (optsOrCb ?? {});
        const cb = (typeof optsOrCb === 'function' ? optsOrCb : maybeCb) as (
            err: NodeJS.ErrnoException | null,
            addressOrList: string | PinnedAddressEntry[],
            family?: number,
        ) => void;

        if (stripBrackets(requestedHost.toLowerCase()) !== targetHost) {
            const err = new Error('DNS pinning host mismatch') as NodeJS.ErrnoException;
            if (opts.all) {
                return cb(err, []);
            }
            return cb(err, '', 4);
        }

        const reqFamily = opts.family === 4 || opts.family === 6 ? opts.family : undefined;
        const filtered = reqFamily ? validEntries.filter((e) => e.family === reqFamily) : validEntries;

        if (opts.all) {
            const list = (filtered.length > 0 ? filtered : validEntries).map((e) => ({
                address: e.address,
                family: e.family,
            }));
            return cb(null, list);
        }

        const chosen = filtered[0] ?? validEntries[0];
        return cb(null, chosen.address, chosen.family);
    };
    return {
        httpAgent: new http.Agent({ keepAlive: false, lookup }),
        httpsAgent: new https.Agent({
            keepAlive: false,
            lookup,
            servername: isIP(targetHost) === 0 ? targetHost : undefined,
        }),
    };
}

/**
 * Validates outbound target URL, enforces metadata/SSRF policy, checks
 * opt-in localhost/allowlist rules, and returns DNS-pinned agents to prevent
 * DNS rebinding TOCTOU attacks.
 */
export async function validateExecutionTarget(
    rawUrl: string,
    options: ExecutionPolicyOptions = {},
): Promise<ValidatedExecutionTarget> {
    if (!rawUrl || typeof rawUrl !== 'string') {
        throw new ExecutionPolicyError('INVALID_URL', 'URL is required');
    }

    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        throw new ExecutionPolicyError('INVALID_URL', 'Invalid URL format');
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new ExecutionPolicyError(
            'UNSUPPORTED_PROTOCOL',
            'Only http:// and https:// URLs are allowed',
        );
    }

    const hostname = stripBrackets(parsed.hostname.toLowerCase());
    if (!hostname) {
        throw new ExecutionPolicyError('INVALID_URL', 'URL hostname is required');
    }

    if (METADATA_HOSTNAMES.has(hostname)) {
        throw new ExecutionPolicyError(
            'SSRF_METADATA_BLOCKED',
            'Cloud metadata addresses are always blocked for security',
        );
    }

    const { allowLocalhost, allowedHosts } = getServerLocalhostPolicy(options);
    const literalLocalhost = isLocalhostHostname(hostname);
    const localOrInternalSuffix = hostname.endsWith('.local') || hostname.endsWith('.internal');
    const explicitHostAllowed = hostMatchesAllowlist(hostname, undefined, allowedHosts);

    // Check literal IP first (avoids unnecessary DNS lookup)
    const ipVersion = isIP(hostname);
    let resolvedAddress: string | undefined;
    let resolvedFamily: 4 | 6 | undefined;
    let resolvedAddresses: PinnedAddressEntry[] | undefined;
    let isLocalhost = literalLocalhost;
    let isPrivate = localOrInternalSuffix;

    if (ipVersion === 4 || ipVersion === 6) {
        const cls = classifyIp(hostname);
        if (cls.metadata || cls.alwaysBlocked) {
            throw new ExecutionPolicyError(
                cls.metadata ? 'SSRF_METADATA_BLOCKED' : 'SSRF_PRIVATE_BLOCKED',
                'This reserved or metadata IP address is blocked for security',
            );
        }
        isLocalhost = cls.loopback || literalLocalhost;
        isPrivate = cls.privateNet;
        resolvedAddress = hostname;
        resolvedFamily = ipVersion as 4 | 6;
        resolvedAddresses = [{ address: hostname, family: resolvedFamily }];
    } else if (literalLocalhost && allowLocalhost) {
        // Explicit dev/self-hosted localhost mode: let host resolve safely, still check returned IP below.
        let resolved: Array<{ address: string; family: number }> = [];
        try {
            resolved = await dns.promises.lookup(hostname, { all: true });
        } catch {
            // Fall back to standard loopback when container/host doesn't resolve localhost in custom tests
            resolved = [{ address: '127.0.0.1', family: 4 }];
        }
        if (resolved.length > 0) {
            for (const entry of resolved) {
                const cls = classifyIp(entry.address);
                if (cls.metadata || cls.alwaysBlocked) {
                    throw new ExecutionPolicyError(
                        cls.metadata ? 'SSRF_METADATA_BLOCKED' : 'SSRF_PRIVATE_BLOCKED',
                        'Target host resolves to a blocked reserved or metadata address',
                    );
                }
            }
            resolvedAddresses = resolved.map((entry) => ({
                address: entry.address,
                family: entry.family === 6 ? 6 : 4,
            }));
            resolvedAddress = resolvedAddresses[0].address;
            resolvedFamily = resolvedAddresses[0].family;
        }
    } else {
        let resolved: Array<{ address: string; family: number }>;
        try {
            resolved = await dns.promises.lookup(hostname, { all: true });
        } catch {
            if (literalLocalhost) {
                throw new ExecutionPolicyError(
                    'SSRF_LOCALHOST_BLOCKED',
                    'Localhost requests are blocked on the server proxy',
                    'Switch execution mode to "Browser Direct (Localhost)" to hit your local backend directly from your browser without server SSRF risk.',
                );
            }
            throw new ExecutionPolicyError('DNS_RESOLUTION_FAILED', `Unable to resolve host: ${hostname}`);
        }
        if (!resolved || resolved.length === 0) {
            throw new ExecutionPolicyError('DNS_RESOLUTION_FAILED', `Unable to resolve host: ${hostname}`);
        }

        for (const entry of resolved) {
            const cls = classifyIp(entry.address);
            if (cls.metadata || cls.alwaysBlocked) {
                throw new ExecutionPolicyError(
                    cls.metadata ? 'SSRF_METADATA_BLOCKED' : 'SSRF_PRIVATE_BLOCKED',
                    'Target host resolves to a blocked reserved or metadata address',
                );
            }
            if (cls.loopback) isLocalhost = true;
            if (cls.privateNet) isPrivate = true;
        }

        resolvedAddresses = resolved.map((entry) => ({
            address: entry.address,
            family: entry.family === 6 ? 6 : 4,
        }));
        resolvedAddress = resolvedAddresses[0].address;
        resolvedFamily = resolvedAddresses[0].family;
    }

    const allowByExplicitList = explicitHostAllowed || hostMatchesAllowlist(hostname, resolvedAddress, allowedHosts);

    // Block localhost unless explicitly permitted by server env (and project policy when explicitly set in prod).
    if (isLocalhost) {
        const nodeEnv = options.nodeEnv ?? process.env.NODE_ENV ?? 'development';
        const allowed =
            allowByExplicitList ||
            (allowLocalhost && (nodeEnv !== 'production' || options.projectAllowLocal !== false));
        if (!allowed) {
            throw new ExecutionPolicyError(
                'SSRF_LOCALHOST_BLOCKED',
                'Localhost requests are blocked on the server proxy for security',
                'Switch execution mode to "Browser Direct (Localhost)" to call your local backend from your browser, or enable API_EXEC_ALLOW_LOCALHOST=true on self-hosted dev servers.',
            );
        }
    }

    // Block private LAN / internal hosts unless explicitly allowlisted
    if (isPrivate && !allowByExplicitList) {
        if (options.projectAllowLocal && allowLocalhost) {
            // Allowed only when BOTH server env and project setting explicitly opt in
        } else {
            throw new ExecutionPolicyError(
                'SSRF_PRIVATE_BLOCKED',
                'Private/internal network addresses are blocked on the server proxy',
                'Use "Browser Direct" execution mode for local/VPN services, or configure API_EXEC_ALLOWED_HOSTS on self-hosted deployments.',
            );
        }
    }

    const agents =
        resolvedAddress && resolvedFamily
            ? createPinnedAgents(hostname, resolvedAddress, resolvedFamily, resolvedAddresses)
            : {};

    return {
        url: parsed.toString(),
        parsed,
        hostname,
        resolvedAddress,
        resolvedFamily,
        resolvedAddresses,
        isLocalhost,
        isPrivate,
        ...agents,
    };
}
