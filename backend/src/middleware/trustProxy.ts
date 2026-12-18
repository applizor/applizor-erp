/**
 * Express `trust proxy` resolution (audit A10).
 *
 * In production the API runs behind nginx (docker-compose.prod.yml), so
 * exactly one proxy hop sits in front of Express. Express must trust that hop
 * for `req.ip` / rate-limit keys to be the real client IP instead of nginx's
 * container IP (and for `req.secure` to respect `X-Forwarded-Proto`).
 *
 * `true` (trust all hops) is deliberately NOT used: a client could then spoof
 * `X-Forwarded-For` and rotate its rate-limit bucket. The hop count is
 * configurable via `TRUST_PROXY`:
 *   - unset  -> 1 in production (single nginx hop), false elsewhere
 *   - "3"    -> trust 3 hops (e.g. nginx + load balancer + CDN)
 *   - "loopback" / CIDR string -> passed through to Express as-is
 *   - "false"/"0" -> disabled
 */
export type TrustProxySetting = boolean | number | string;

export function resolveTrustProxy(env: NodeJS.ProcessEnv = process.env): TrustProxySetting {
    const raw = (env.TRUST_PROXY || '').trim();

    if (raw) {
        if (raw === 'false') return false;
        if (raw === 'true') {
            // Boolean true would trust every hop; map it to a single hop since
            // the documented topology is one nginx in front of the API.
            return 1;
        }
        const hops = Number(raw);
        if (Number.isInteger(hops) && hops >= 0) return hops;
        return raw; // named ranges ("loopback") or CIDR lists
    }

    return env.NODE_ENV === 'production' ? 1 : false;
}
