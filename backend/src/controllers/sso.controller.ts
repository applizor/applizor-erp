import { Request, Response, NextFunction } from 'express';
import passport from 'passport';
import axios from 'axios';
import crypto from 'crypto';
import { generateToken, passwordFingerprint } from '../utils/jwt';
import { encryptPII, decryptPII } from '../utils/crypto.util';
import { signOAuthState, verifyOAuthState, getOAuthStateSecret } from '../utils/oauth-state';
import prisma from '../prisma/client';
import { logAction } from '../services/audit.service';
import { AuthRequest } from '../middleware/auth';
import { invalidate } from '../utils/config-cache';

const FRONTEND_URL = process.env.FRONTEND_URL || 'http://localhost:3000';

// ==========================================
// 1. GOOGLE OAUTH SSO
// ==========================================

export const triggerGoogleLogin = (req: Request, res: Response, next: NextFunction) => {
  passport.authenticate('google', {
    scope: ['profile', 'email'],
    session: false,
    prompt: 'select_account'
  })(req, res, next);
};

export const handleGoogleCallback = (req: Request, res: Response, next: NextFunction) => {
  passport.authenticate('google', { session: false }, async (err, user, info) => {
    if (err) {
      console.error('Google OAuth error:', err);
      return res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent(err.message || 'OAuth error occurred')}`);
    }

    if (!user) {
      const message = info?.message || 'Unauthorized: Google SSO Login failed';
      return res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent(message)}`);
    }

    try {
      // Generate stateless JWT (pwd claim = password fingerprint)
      const token = generateToken(user.id, 'staff', passwordFingerprint(user.password));

      // Log successful audit trail
      await logAction({ ...req, userId: user.id, companyId: user.companyId } as any, {
        action: 'SSO_LOGIN_GOOGLE',
        module: 'AUTH',
        entityType: 'User',
        entityId: user.id,
        details: 'User authenticated successfully via Google SSO'
      });

      // Redirect user back to frontend callback with JWT token
      return res.redirect(`${FRONTEND_URL}/sso-callback?token=${token}`);
    } catch (error: any) {
      console.error('Error generating SSO token:', error);
      return res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent('Internal server error during session creation')}`);
    }
  })(req, res, next);
};

// ==========================================
// 2. SAML SSO CONFIGURATION CRUD
// ==========================================

export const saveSamlConfig = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user;
    if (!user || !user.companyId) {
      return res.status(401).json({ error: 'Unauthorized: Company context missing' });
    }

    const { entryPoint, issuer, cert, isActive } = req.body;

    if (!entryPoint || !issuer || !cert) {
      return res.status(400).json({ error: 'entryPoint, issuer, and cert are required fields' });
    }

    const config = await prisma.samlConfig.upsert({
      where: { companyId: user.companyId },
      update: {
        entryPoint,
        issuer,
        cert,
        isActive: isActive ?? true
      },
      create: {
        companyId: user.companyId,
        entryPoint,
        issuer,
        cert,
        isActive: isActive ?? true
      }
    });

    await logAction(req, {
      action: 'SAVE_SAML_CONFIG',
      module: 'SETTINGS',
      entityType: 'SamlConfig',
      entityId: config.id,
      details: 'SAML SSO Settings updated'
    });

    return res.json({ success: true, config });
  } catch (error: any) {
    return res.status(500).json({ error: error.message || 'Failed to save SAML configuration' });
  }
};

export const getSamlConfig = async (req: AuthRequest, res: Response) => {
  try {
    const user = req.user;
    if (!user || !user.companyId) {
      return res.status(401).json({ error: 'Unauthorized: Company context missing' });
    }

    const config = await prisma.samlConfig.findUnique({
      where: { companyId: user.companyId }
    });

    return res.json({ success: true, config });
  } catch (error: any) {
    return res.status(500).json({ error: error.message || 'Failed to fetch SAML configuration' });
  }
};

// ==========================================
// 3. SAML SSO INITIATION & CALLBACK
// ==========================================

// Decodes standard Base64 SAMLResponse assertion and extracts user identity
interface ParsedSamlAssertion {
  email: string;
  issuer: string;
  assertionId: string;
  /** NotOnOrAfter / SessionNotOnOrAfter values (invalid dates as Invalid Date = fail closed). */
  expiresAt: Date[];
}

function parseSamlResponse(base64Response: string): ParsedSamlAssertion | null {
  try {
    const xmlDecoded = Buffer.from(base64Response, 'base64').toString('utf8');
    
    // Extract Issuer
    const issuerMatch = xmlDecoded.match(/<saml2?:Issuer[^>]*>([^<]+)<\/saml2?:Issuer>/) || 
                        xmlDecoded.match(/<Issuer[^>]*>([^<]+)<\/Issuer>/);
    const issuer = issuerMatch ? issuerMatch[1].trim() : '';

    // Extract Email (NameID or specific user email attribute)
    let email = '';
    const nameIdMatch = xmlDecoded.match(/<saml2?:NameID[^>]*>([^<]+)<\/saml2?:NameID>/) ||
                        xmlDecoded.match(/<NameID[^>]*>([^<]+)<\/NameID>/);
    if (nameIdMatch && nameIdMatch[1] && nameIdMatch[1].includes('@')) {
      email = nameIdMatch[1].trim().toLowerCase();
    } else {
      const emailAttrMatch = xmlDecoded.match(/Name="[^"]*(?:email|mail|UserPrincipalName)[^"]*"[^>]*>\s*(?:<saml2?:AttributeValue[^>]*>|<AttributeValue[^>]*>)([^<]+)/i);
      if (emailAttrMatch && emailAttrMatch[1]) {
        email = emailAttrMatch[1].trim().toLowerCase();
      }
    }

    if (!email) return null;

    // Assertion ID (replay protection) + expiry timestamps.
    const assertionIdMatch = xmlDecoded.match(/<(?:saml2?:)?Assertion\b[^>]*\bID="([^"]+)"/i);
    const assertionId = assertionIdMatch ? assertionIdMatch[1] : '';
    const expiryRaw = [
      ...Array.from(xmlDecoded.matchAll(/\bNotOnOrAfter="([^"]+)"/g)).map((m) => m[1]),
      ...Array.from(xmlDecoded.matchAll(/\bSessionNotOnOrAfter="([^"]+)"/g)).map((m) => m[1]),
    ];
    const expiresAt = expiryRaw.map((value) => new Date(value));

    return { email, issuer, assertionId, expiresAt };
  } catch (error) {
    console.error('Error decoding SAML Response:', error);
    return null;
  }
}

// In-memory replay cache: ek assertion ID (ya response hash) sirf ek baar accepted.
const SAML_REPLAY_TTL_MS = 10 * 60 * 1000;
const samlReplayCache = new Map<string, number>();

/** Tests/restart ke liye replay cache clear. */
export function clearSamlReplayCache(): void {
  samlReplayCache.clear();
}

/** true = replay (pehle use ho chuka); false = naya tha, ab mark ho gaya. */
function isSamlReplay(replayKey: string, now: number = Date.now()): boolean {
  for (const [key, expiresAt] of samlReplayCache) {
    if (expiresAt <= now) samlReplayCache.delete(key);
  }
  if (samlReplayCache.has(replayKey)) return true;
  samlReplayCache.set(replayKey, now + SAML_REPLAY_TTL_MS);
  return false;
}

// Redirects user to IdP SSO sign-in URL
export const triggerSamlLogin = async (req: Request, res: Response) => {
  try {
    const { companyId, domain } = req.query;

    if (!companyId && !domain) {
      return res.status(400).send('Error: Must supply companyId or domain to initiate SAML SSO');
    }

    let config = null;

    if (companyId) {
      config = await prisma.samlConfig.findUnique({
        where: { companyId: companyId as string }
      });
    } else if (domain) {
      const company = await prisma.company.findFirst({
        where: {
          users: {
            some: {
              email: { endsWith: `@${domain}` }
            }
          }
        },
        include: { samlConfig: true }
      });
      config = company?.samlConfig;
    }

    if (!config || !config.isActive) {
      return res.status(400).send(`<h1>SAML SSO Not Configured</h1><p>SAML is not configured or is inactive for this company/domain.</p>`);
    }

    // Redirect to IdP entry point, passing RelayState
    const relayState = encodeURIComponent((req.query.RelayState as string) || '/');
    const ssoUrl = `${config.entryPoint}?RelayState=${relayState}`;
    return res.redirect(ssoUrl);
  } catch (error: any) {
    return res.status(500).send(`<h1>SAML SSO Error</h1><p>${error.message}</p>`);
  }
};

// Receives and validates IdP assertion response
export const handleSamlCallback = async (req: Request, res: Response) => {
  const { SAMLResponse } = req.body;

  if (!SAMLResponse) {
    return res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent('No SAMLResponse payload received')}`);
  }

  const identity = parseSamlResponse(SAMLResponse);
  if (!identity) {
    return res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent('Invalid SAML Assertion: User identity not found')}`);
  }

  // Expiry: NotOnOrAfter / SessionNotOnOrAfter mandatory hai (fail closed).
  // Koi expiry timestamp nahi = reject; invalid date ya past = reject.
  const nowMs = Date.now();
  if (identity.expiresAt.length === 0) {
    return res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent('SAML Assertion has no expiry (NotOnOrAfter missing)')}`);
  }
  if (identity.expiresAt.some((expiry) => Number.isNaN(expiry.getTime()) || expiry.getTime() <= nowMs)) {
    return res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent('SAML Assertion has expired')}`);
  }

  // Replay: same assertion ID (ya ID na ho to same response) sirf ek baar.
  const replayKey = identity.assertionId
    ? `assertion:${identity.assertionId}`
    : `sha256:${crypto.createHash('sha256').update(SAMLResponse).digest('hex')}`;
  if (isSamlReplay(replayKey, nowMs)) {
    return res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent('SAML Assertion replay detected')}`);
  }

  const { email } = identity;

  try {
    const user = await prisma.user.findUnique({
      where: { email },
      include: { company: { include: { samlConfig: true } } }
    });

    if (!user) {
      return res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent('User not registered in Applizor ERP')}`);
    }

    if (!user.isActive) {
      return res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent('User account is deactivated')}`);
    }

    // Verify company has active SAML config
    if (!user.company || !user.company.samlConfig || !user.company.samlConfig.isActive) {
      return res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent('SAML SSO is not active for your organization')}`);
    }

    // Issuer validation mandatory: config ya assertion me se ek bhi missing ho to reject;
    // mismatch par bhi reject (pehle sirf warn karke aage badh jata tha).
    const configuredIssuer = (user.company.samlConfig.issuer || '').trim();
    const assertionIssuer = (identity.issuer || '').trim();
    if (!configuredIssuer || !assertionIssuer || configuredIssuer !== assertionIssuer) {
      return res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent('SAML Issuer validation failed')}`);
    }

    // Update user login timestamp
    await prisma.user.update({
      where: { id: user.id },
      data: { lastLogin: new Date() }
    });

    // Generate JWT and log
    const token = generateToken(user.id, 'staff', passwordFingerprint(user.password));

    await logAction({ ...req, userId: user.id, companyId: user.companyId } as any, {
      action: 'SSO_LOGIN_SAML',
      module: 'AUTH',
      entityType: 'User',
      entityId: user.id,
      details: 'User authenticated successfully via SAML SSO'
    });

    return res.redirect(`${FRONTEND_URL}/sso-callback?token=${token}`);
  } catch (error: any) {
    console.error('SAML callback handling error:', error);
    return res.redirect(`${FRONTEND_URL}/login?error=${encodeURIComponent(error.message || 'SAML login handling failed')}`);
  }
};

// ==========================================
// 4. MICROSOFT OAUTH SSO (Wave 1)
// ==========================================

// Callback error codes (frontend login page inhe dikhata hai):
// microsoft_sso_not_configured | invalid_state | microsoft_sso_failed |
// microsoft_sso_user_not_registered | microsoft_sso_user_inactive | microsoft_sso_domain_not_allowed
const MICROSOFT_LOGIN_SCOPES = 'openid profile email User.Read';
const MASKED_SECRET = '************';
const MICROSOFT_TENANT_PATTERN = /^[A-Za-z0-9.-]+$/;

interface MicrosoftSsoStoredConfig {
    clientId?: string;
    clientSecret?: string;
    tenantId?: string;
}

const getFrontendUrl = () => process.env.FRONTEND_URL || 'http://localhost:3000';
const getBackendUrl = () => process.env.BACKEND_URL || 'http://localhost:5000';
const getMicrosoftRedirectUri = () => `${getBackendUrl()}/api/auth/sso/microsoft/callback`;

const getMicrosoftTenant = (tenantId?: string) => {
    const tenant = (tenantId || process.env.MICROSOFT_TENANT_ID || 'common').trim();
    return MICROSOFT_TENANT_PATTERN.test(tenant) ? tenant : 'common';
};

const isMaskedSecret = (value: string) => value === MASKED_SECRET || /^\*+$/.test(value);

/** Company.ssoConfig.microsoft se config resolve karta hai, env fallback ke saath. */
const resolveMicrosoftConfig = async (companyId?: string): Promise<MicrosoftSsoStoredConfig> => {
    let stored: MicrosoftSsoStoredConfig = {};
    if (companyId) {
        const company = await prisma.company.findUnique({
            where: { id: companyId },
            select: { ssoConfig: true }
        });
        stored = ((company?.ssoConfig as any)?.microsoft as MicrosoftSsoStoredConfig) || {};
    }

    // clientSecret DB me encryptPII se encrypted rehta hai; env plaintext hai.
    const storedSecret = stored.clientSecret ? decryptPII(stored.clientSecret) : undefined;

    return {
        clientId: stored.clientId || process.env.MICROSOFT_CLIENT_ID || '',
        clientSecret: (storedSecret as string) || process.env.MICROSOFT_CLIENT_SECRET || '',
        tenantId: stored.tenantId || process.env.MICROSOFT_TENANT_ID || 'common'
    };
};

export const startMicrosoftLogin = async (req: Request, res: Response) => {
    try {
        const companyId = typeof req.query.companyId === 'string' ? req.query.companyId : undefined;
        const returnTo = typeof req.query.returnTo === 'string' ? req.query.returnTo : undefined;
        const config = await resolveMicrosoftConfig(companyId);

        if (!config.clientId || !config.clientSecret) {
            return res.redirect(`${getFrontendUrl()}/login?error=microsoft_sso_not_configured`);
        }

        const tenant = getMicrosoftTenant(config.tenantId);
        const state = signOAuthState({ companyId, provider: 'microsoft', returnTo }, getOAuthStateSecret());
        const params = new URLSearchParams({
            client_id: config.clientId,
            response_type: 'code',
            redirect_uri: getMicrosoftRedirectUri(),
            response_mode: 'query',
            scope: MICROSOFT_LOGIN_SCOPES,
            state
        });

        return res.redirect(
            `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/authorize?${params.toString()}`
        );
    } catch (error: any) {
        console.error('Microsoft SSO start error:', error?.message || error);
        return res.redirect(`${getFrontendUrl()}/login?error=microsoft_sso_failed`);
    }
};

export const handleMicrosoftCallback = async (req: Request, res: Response) => {
    const fail = (code: string) =>
        res.redirect(`${getFrontendUrl()}/login?error=${encodeURIComponent(code)}`);

    try {
        const { code, state, error } = req.query;

        if (error || !code || typeof code !== 'string') {
            return fail('microsoft_sso_failed');
        }
        if (!state || typeof state !== 'string') {
            return fail('invalid_state');
        }

        const payload = verifyOAuthState(state, getOAuthStateSecret());
        if (!payload || payload.provider !== 'microsoft') {
            return fail('invalid_state');
        }

        const config = await resolveMicrosoftConfig(payload.companyId);
        if (!config.clientId || !config.clientSecret) {
            return fail('microsoft_sso_not_configured');
        }

        const tenant = getMicrosoftTenant(config.tenantId);
        const tokenResponse = await axios.post(
            `https://login.microsoftonline.com/${tenant}/oauth2/v2.0/token`,
            new URLSearchParams({
                grant_type: 'authorization_code',
                client_id: config.clientId,
                client_secret: config.clientSecret,
                code,
                redirect_uri: getMicrosoftRedirectUri(),
                scope: MICROSOFT_LOGIN_SCOPES
            }),
            { headers: { 'Content-Type': 'application/x-www-form-urlencoded' } }
        );

        const accessToken = tokenResponse?.data?.access_token;
        if (!accessToken) {
            return fail('microsoft_sso_failed');
        }

        const profileResponse = await axios.get('https://graph.microsoft.com/v1.0/me', {
            headers: { Authorization: `Bearer ${accessToken}` }
        });
        const rawEmail = profileResponse?.data?.mail || profileResponse?.data?.userPrincipalName;
        const email = typeof rawEmail === 'string' ? rawEmail.trim().toLowerCase() : '';
        if (!email) {
            return fail('microsoft_sso_failed');
        }

        // Pre-existing user only (no JIT provisioning in Wave 1).
        const user = await prisma.user.findUnique({
            where: { email },
            include: { company: true }
        });

        if (!user) {
            return fail('microsoft_sso_user_not_registered');
        }
        if (!user.isActive) {
            return fail('microsoft_sso_user_inactive');
        }

        // Domain whitelist (Google SSO jaisa): Company.ssoConfig.restrictToDomains
        const ssoConfig = (user.company?.ssoConfig as any) || {};
        if (Array.isArray(ssoConfig.restrictToDomains) && ssoConfig.restrictToDomains.length > 0) {
            const domain = email.split('@')[1];
            if (!ssoConfig.restrictToDomains.includes(domain)) {
                return fail('microsoft_sso_domain_not_allowed');
            }
        }

        await prisma.user.update({
            where: { id: user.id },
            data: { lastLogin: new Date() }
        });

        const token = generateToken(user.id, 'staff', passwordFingerprint(user.password));

        await logAction({ ...req, userId: user.id, companyId: user.companyId } as any, {
            action: 'SSO_LOGIN_MICROSOFT',
            module: 'AUTH',
            entityType: 'User',
            entityId: user.id,
            details: 'User authenticated successfully via Microsoft SSO'
        });

        return res.redirect(`${getFrontendUrl()}/sso-callback?token=${token}`);
    } catch (error: any) {
        console.error('Microsoft SSO callback error:', error?.message || error);
        return fail('microsoft_sso_failed');
    }
};

const maskMicrosoftConfig = (microsoft: MicrosoftSsoStoredConfig) => ({
    clientId: microsoft.clientId || '',
    tenantId: microsoft.tenantId || '',
    clientSecret: microsoft.clientSecret ? MASKED_SECRET : ''
});

export const getMicrosoftSsoConfig = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user || !user.companyId) {
            return res.status(401).json({ error: 'Unauthorized: Company context missing' });
        }

        const company = await prisma.company.findUnique({
            where: { id: user.companyId },
            select: { ssoConfig: true }
        });
        const microsoft = ((company?.ssoConfig as any)?.microsoft as MicrosoftSsoStoredConfig) || {};

        return res.json({ success: true, config: maskMicrosoftConfig(microsoft) });
    } catch (error: any) {
        return res.status(500).json({ error: 'Failed to fetch Microsoft SSO configuration' });
    }
};

export const saveMicrosoftSsoConfig = async (req: AuthRequest, res: Response) => {
    try {
        const user = req.user;
        if (!user || !user.companyId) {
            return res.status(401).json({ error: 'Unauthorized: Company context missing' });
        }

        const { clientId, tenantId, clientSecret } = req.body || {};

        if (clientId !== undefined && (typeof clientId !== 'string' || !clientId.trim() || clientId.length > 200)) {
            return res.status(400).json({ error: 'clientId must be a non-empty string (max 200 chars)' });
        }
        if (tenantId !== undefined && (typeof tenantId !== 'string' || tenantId.length > 200)) {
            return res.status(400).json({ error: 'tenantId must be a string (max 200 chars)' });
        }
        if (clientSecret !== undefined && typeof clientSecret !== 'string') {
            return res.status(400).json({ error: 'clientSecret must be a string' });
        }

        const company = await prisma.company.findUnique({
            where: { id: user.companyId },
            select: { ssoConfig: true }
        });
        const ssoConfig = (company?.ssoConfig as any) || {};
        const existing = (ssoConfig.microsoft as MicrosoftSsoStoredConfig) || {};

        // Merge-only update: jo field nahi bheja gaya wo preserve hota hai.
        const nextMicrosoft: MicrosoftSsoStoredConfig = { ...existing };
        if (clientId !== undefined) nextMicrosoft.clientId = clientId.trim();
        if (tenantId !== undefined) nextMicrosoft.tenantId = tenantId.trim();

        // Empty/masked secret = existing preserved. Naya secret encryptPII se encrypt hota hai.
        if (clientSecret !== undefined && clientSecret !== '' && !isMaskedSecret(clientSecret)) {
            nextMicrosoft.clientSecret = encryptPII(clientSecret) as string;
        }

        if (!nextMicrosoft.clientId) {
            return res.status(400).json({ error: 'clientId is required' });
        }

        await prisma.company.update({
            where: { id: user.companyId },
            data: { ssoConfig: { ...ssoConfig, microsoft: nextMicrosoft } }
        });

        // Email config resolve isi company row se clientId/secret/tenantId padhta hai.
        invalidate(`email-config:${user.companyId}`);

        await logAction(req, {
            action: 'SAVE_MICROSOFT_SSO_CONFIG',
            module: 'SETTINGS',
            entityType: 'Company',
            entityId: user.companyId,
            details: 'Microsoft SSO settings updated'
        });

        return res.json({ success: true, config: maskMicrosoftConfig(nextMicrosoft) });
    } catch (error: any) {
        return res.status(500).json({ error: 'Failed to save Microsoft SSO configuration' });
    }
};
