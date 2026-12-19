import http from 'k6/http';
import { check, sleep } from 'k6';

// Baseline load test for Applizor ERP (A12). Requires k6:
//   brew install k6   |   sudo apt install k6   (ya https://k6.io/docs/get-started/installation/)
//
// Run (localhost):
//   SMOKE_PASSWORD='<dev password>' k6 run scripts/load/k6-baseline.js
//
// Env:
//   BASE_URL       default http://localhost:5000/api
//   SMOKE_EMAIL    default smoke-test@applizor.local
//   SMOKE_PASSWORD required (repo me credentials nahi rakhte)
//   VUS            default 2
//   DURATION       default 30s
//
// Ye ek baseline hai, benchmark nahi: pehli measured run ke baad thresholds adjust karo.

const BASE = __ENV.BASE_URL || 'http://localhost:5000/api';
const EMAIL = __ENV.SMOKE_EMAIL || 'smoke-test@applizor.local';
const PASSWORD = __ENV.SMOKE_PASSWORD || '';
const VUS = Number(__ENV.VUS || 2);
const DURATION = __ENV.DURATION || '30s';

if (!PASSWORD) {
  throw new Error('SMOKE_PASSWORD set karo (dev user ka password; repo me secrets nahi)');
}

export const options = {
  scenarios: {
    baseline: {
      executor: 'constant-vus',
      vus: VUS,
      duration: DURATION,
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<800'],
  },
};

export function setup() {
  const res = http.post(
    `${BASE}/auth/login`,
    JSON.stringify({ email: EMAIL, password: PASSWORD }),
    { headers: { 'Content-Type': 'application/json' } },
  );
  check(res, { 'setup login 200': (r) => r.status === 200 });
  const token = res.json('token');
  if (!token) throw new Error(`login failed: HTTP ${res.status}`);
  return { token };
}

export default function (data) {
  const headers = { Authorization: `Bearer ${data.token}` };

  const health = http.get(`${BASE.replace(/\/api$/, '')}/health`);
  check(health, { 'health 200': (r) => r.status === 200 });

  const summary = http.get(`${BASE}/dashboard/summary`, { headers });
  check(summary, { 'dashboard summary 200': (r) => r.status === 200 });

  sleep(1);
}
