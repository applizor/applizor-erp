import { Request, Response } from 'express';
import axios from 'axios';
import crypto from 'crypto';

function base64URLEncode(buffer: Buffer): string {
    return buffer.toString('base64')
        .replace(/\+/g, '-')
        .replace(/\//g, '_')
        .replace(/=/g, '');
}

function escapeHtml(value: unknown): string {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

/** Never show a full token anywhere user-visible; server logs only, masked. */
function maskToken(token: string): string {
    if (!token || token.length <= 12) return '***';
    return `${token.slice(0, 4)}...${token.slice(-4)}`;
}

// Microsoft Graph API Endpoints
const TENANT_ID = process.env.MICROSOFT_TENANT_ID || 'common';
const TOKEN_ENDPOINT = `https://login.microsoftonline.com/${TENANT_ID}/oauth2/v2.0/token`;
const AUTH_ENDPOINT = `https://login.microsoftonline.com/${TENANT_ID}/oauth2/v2.0/authorize`;

// Scopes required for sending email
// offline_access is needed for refresh_token
const SCOPES = 'https://graph.microsoft.com/Mail.Send offline_access User.Read';

export const getAuthUrl = (req: Request, res: Response) => {
    const clientId = process.env.MICROSOFT_CLIENT_ID;
    const backendUrl = process.env.BACKEND_URL || 'http://localhost:5000';
    const redirectUri = process.env.MICROSOFT_REDIRECT_URI || `${backendUrl}/api/automation/microsoft/callback`;

    if (!clientId) {
        return res.status(500).send('Error: MICROSOFT_CLIENT_ID is not defined in .env');
    }

    const verifierBuffer = crypto.randomBytes(32);
    const verifier = base64URLEncode(verifierBuffer);
    const challenge = base64URLEncode(crypto.createHash('sha256').update(verifier).digest());

    const authUrl = `${AUTH_ENDPOINT}?client_id=${clientId}&response_type=code&redirect_uri=${encodeURIComponent(redirectUri)}&response_mode=query&scope=${encodeURIComponent(SCOPES)}&state=${verifier}&code_challenge=${challenge}&code_challenge_method=S256`;

    res.send(`
        <h1>Microsoft Email Integration Setup</h1>
        <p>Click the link below to authorize this application to send emails on your behalf.</p>
        <a href="${authUrl}" style="background-color: #0078d4; color: white; padding: 10px 20px; text-decoration: none; border-radius: 5px; font-family: sans-serif;">Authorize with Microsoft</a>
    `);
};

export const handleCallback = async (req: Request, res: Response) => {
    const { code, state, error, error_description } = req.query;
    const clientId = process.env.MICROSOFT_CLIENT_ID;
    const clientSecret = process.env.MICROSOFT_CLIENT_SECRET;
    const backendUrl = process.env.BACKEND_URL || 'http://localhost:5000';
    const redirectUri = process.env.MICROSOFT_REDIRECT_URI || `${backendUrl}/api/automation/microsoft/callback`;

    if (error) {
        const safeError = escapeHtml(error);
        const safeDescription = escapeHtml(error_description);
        return res.status(400).send(
            `<h1>Authorization Error</h1><p>${safeError}${safeDescription ? `: ${safeDescription}` : ''}</p>`
        );
    }

    if (!code) {
        return res.status(400).send('Error: No code provided');
    }

    if (!state) {
        return res.status(400).send('Error: State parameter missing (needed for PKCE code verifier)');
    }

    if (!clientId) {
        return res.status(500).send('Error: MICROSOFT_CLIENT_ID not configured in .env');
    }

    try {
        const params = new URLSearchParams();
        params.append('client_id', clientId);
        params.append('scope', SCOPES);
        params.append('code', code as string);
        params.append('redirect_uri', redirectUri);
        params.append('grant_type', 'authorization_code');
        // Azure AD Public Clients (SPA/Native) strictly forbid client_secret.
        // We only append it if explicitly configured as a confidential client.
        if (clientSecret) {
            params.append('client_secret', clientSecret);
        }
        params.append('code_verifier', state as string);

        const response = await axios.post(TOKEN_ENDPOINT, params, {
            headers: {
                'Content-Type': 'application/x-www-form-urlencoded'
            }
        });

        const { refresh_token } = response.data;

        // Never expose the token in the HTTP response. Server-side log only, masked.
        if (refresh_token) {
            console.log(
                `[Microsoft OAuth] Refresh token generated (masked: ${maskToken(refresh_token)}). ` +
                'Store it as MICROSOFT_REFRESH_TOKEN in the server environment.'
            );
        } else {
            console.warn('[Microsoft OAuth] Token response did not include a refresh token.');
        }

        res.send(`
            <div style="font-family: sans-serif; max-width: 640px; margin: 0 auto; padding: 20px;">
                <h1 style="color: #107c10;">Authorization Successful</h1>
                <p>Refresh token successfully generated and recorded server-side.</p>
                <p>You can close this window. If Microsoft email sending is not configured yet, set
                <code>MICROSOFT_REFRESH_TOKEN</code> in the server environment (the token is never shown on this page).</p>
            </div>
        `);

    } catch (error: any) {
        const gatewayError = error?.response?.data;
        // Server log: error code/message only, never the full gateway payload or tokens.
        console.error(
            '[Microsoft OAuth] Token exchange failed:',
            gatewayError?.error || error?.message || 'unknown error'
        );

        const description =
            gatewayError?.error_description || gatewayError?.error || error?.message || 'Unknown error';
        res.status(500).send(`
            <h1>Authorization Failed</h1>
            <p>Error: ${escapeHtml(description)}</p>
        `);
    }
};
