/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // Gate builds alag dist dir me: `NEXT_DIST_DIR=.next-build npm run build`.
  // Warna build dev server ka .next overwrite kar deta hai (stale-chunk 404s).
  distDir: process.env.NEXT_DIST_DIR || '.next',
  env: {
    NEXT_PUBLIC_API_URL: process.env.NEXT_PUBLIC_API_URL || 'http://localhost:5000/api',
  },
  output: process.env.NODE_ENV === 'production' ? 'standalone' : undefined,
  // Ek hi tunnel port (3000) se chalane ke liye: browser same-origin /api, /uploads,
  // /socket.io bhejta hai aur Next server hi backend ko forward karta hai.
  // Docker me API_PROXY_TARGET=http://backend:5000, host par default localhost:5000.
  async rewrites() {
    const target = process.env.API_PROXY_TARGET || 'http://localhost:5000';
    return [
      { source: '/api/:path*', destination: `${target}/api/:path*` },
      { source: '/uploads/:path*', destination: `${target}/uploads/:path*` },
      // NOTE: /socket.io proxy Next dev server se nahi hota (verified 2026-12-12) —
      // realtime ke liye 5000 ka alag tunnel chahiye; warna 30s notification polling fallback.
    ];
  },
}

module.exports = nextConfig
