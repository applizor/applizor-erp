import { signOAuthState, verifyOAuthState } from '@/utils/oauth-state';

// OAuth state: HMAC-signed payload (companyId/provider/returnTo) + nonce + 10 min expiry.
// Failures hamesha null: tampered, wrong secret, expired, replay.
const SECRET = 'unit-test-state-secret';

const b64url = (value: string) =>
    Buffer.from(value).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '');

describe('oauth-state signed state', () => {
    it('valid state: payload round-trips (4 parts)', () => {
        const state = signOAuthState(
            { companyId: 'comp-1', provider: 'microsoft', returnTo: '/dashboard' },
            SECRET
        );
        expect(state.split('.')).toHaveLength(4);
        expect(verifyOAuthState(state, SECRET)).toEqual({
            companyId: 'comp-1',
            provider: 'microsoft',
            returnTo: '/dashboard',
        });
    });

    it('tampered payload: rejected', () => {
        const state = signOAuthState({ companyId: 'comp-1', provider: 'microsoft' }, SECRET);
        const [, nonce, exp, sig] = state.split('.');
        const forged = b64url(JSON.stringify({ companyId: 'comp-EVIL', provider: 'microsoft' }));
        expect(verifyOAuthState(`${forged}.${nonce}.${exp}.${sig}`, SECRET)).toBeNull();
    });

    it('tampered signature: rejected', () => {
        const state = signOAuthState({ provider: 'microsoft' }, SECRET);
        const [payload, nonce, exp, sig] = state.split('.');
        const badSig = (sig[0] === 'A' ? 'B' : 'A') + sig.slice(1);
        expect(verifyOAuthState([payload, nonce, exp, badSig].join('.'), SECRET)).toBeNull();
    });

    it('wrong secret: rejected', () => {
        const state = signOAuthState({ provider: 'microsoft' }, SECRET);
        expect(verifyOAuthState(state, 'other-secret')).toBeNull();
    });

    it('expired state: rejected', () => {
        const state = signOAuthState({ provider: 'microsoft' }, SECRET, -1000);
        expect(verifyOAuthState(state, SECRET)).toBeNull();
    });

    it('replay: same state second time rejected (nonce guard)', () => {
        const state = signOAuthState({ provider: 'microsoft' }, SECRET);
        expect(verifyOAuthState(state, SECRET)).not.toBeNull();
        expect(verifyOAuthState(state, SECRET)).toBeNull();
    });

    it('garbage input: rejected', () => {
        expect(verifyOAuthState('', SECRET)).toBeNull();
        expect(verifyOAuthState('a.b.c', SECRET)).toBeNull();
        expect(verifyOAuthState('a.b.c.d', SECRET)).toBeNull();
    });
});
