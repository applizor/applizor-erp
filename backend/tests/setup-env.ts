/**
 * Jest setup: env load + test-only JWT secret.
 *
 * App code me koi hardcoded fallback secret nahi hai (jwt.ts missing JWT_SECRET
 * par clear error throw karta hai). Tests ke liye:
 *  - .env.development / .env load hote hain (jaisa config/env karta hai), aur
 *  - agar CI me koi value missing ho to ek ephemeral random secret banta hai
 *    (koi committed literal nahi; sirf is test process ke liye valid).
 */
import crypto from 'crypto';
import path from 'path';
import dotenv from 'dotenv';

const root = path.resolve(__dirname, '..');
dotenv.config({ path: path.join(root, '.env.development') });
dotenv.config({ path: path.join(root, '.env') });

if (!process.env.JWT_SECRET) {
  process.env.JWT_SECRET = crypto.randomBytes(48).toString('hex');
}
