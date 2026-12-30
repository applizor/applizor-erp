import prisma from '../prisma/client';
import { NotificationService } from './notification.service';
import * as emailService from './email.service';
import { sendEmail } from './email.service';

/**
 * Per-user notification preferences (D1).
 *
 * `User.notificationPreferences` me sirf user ke overrides store hote hain;
 * missing keys hamesha DEFAULT_NOTIFICATION_PREFERENCES se aate hain, isliye
 * naya event key add karna purani rows ko todta nahi.
 *
 * Coverage note: `invoice_sent`/`invoice_paid`, `interview_scheduled` aur
 * `offer_created` abhi emit nahi hote kyunki recipient staff user clear nahi
 * hota (invoice ka recipient portal Client hai aur Invoice par creator user
 * store nahi; interview.interviewer free-text string hai; offer candidate par
 * hai, staff user par nahi). Keys defaults me hain taaki recipient resolve hote
 * hi bina schema change wire ho sakein.
 */

export const NOTIFICATION_EVENT_KEYS = [
    'leave_requested',
    'leave_status',
    'task_assigned',
    'invoice_sent',
    'invoice_paid',
    'ticket_created',
    'ticket_reply',
    'ticket_assigned',
    'ticket_sla_breach',
    'interview_scheduled',
    'offer_created',
    'payslip_ready',
    'loan_status', // D7: loan approve/reject/close updates
    'fnf_settlement', // D7: full & final settlement approved/paid
    'form16_ready', // D7: Form-16 issued
] as const;

export type NotificationEventKey = typeof NOTIFICATION_EVENT_KEYS[number];
export type NotificationChannel = 'email' | 'inApp';
export type NotificationChannelPreferences = Record<NotificationEventKey, boolean>;

export interface NotificationPreferences {
    email: NotificationChannelPreferences;
    inApp: NotificationChannelPreferences;
}

/**
 * Default shape (documented constant): har event dono channels par ON.
 * Shared keys: leave_requested, leave_status, task_assigned, invoice_sent,
 * invoice_paid, ticket_created, ticket_reply, ticket_assigned, ticket_sla_breach,
 * interview_scheduled, offer_created, payslip_ready, loan_status, fnf_settlement,
 * form16_ready.
 */
export const DEFAULT_NOTIFICATION_PREFERENCES: Readonly<NotificationPreferences> = Object.freeze({
    email: Object.freeze({
        leave_requested: true,
        leave_status: true,
        task_assigned: true,
        invoice_sent: true,
        invoice_paid: true,
        ticket_created: true,
        ticket_reply: true,
        ticket_assigned: true,
        ticket_sla_breach: true,
        interview_scheduled: true,
        offer_created: true,
        payslip_ready: true,
        loan_status: true,
        fnf_settlement: true,
        form16_ready: true,
    }),
    inApp: Object.freeze({
        leave_requested: true,
        leave_status: true,
        task_assigned: true,
        invoice_sent: true,
        invoice_paid: true,
        ticket_created: true,
        ticket_reply: true,
        ticket_assigned: true,
        ticket_sla_breach: true,
        interview_scheduled: true,
        offer_created: true,
        payslip_ready: true,
        loan_status: true,
        fnf_settlement: true,
        form16_ready: true,
    }),
});

const CHANNELS: NotificationChannel[] = ['email', 'inApp'];

const httpError = (status: number, message: string) =>
    Object.assign(new Error(message), { status });

export const isNotificationEventKey = (value: unknown): value is NotificationEventKey =>
    typeof value === 'string' && (NOTIFICATION_EVENT_KEYS as readonly string[]).includes(value);

const cloneDefaults = (): NotificationPreferences => ({
    email: { ...DEFAULT_NOTIFICATION_PREFERENCES.email },
    inApp: { ...DEFAULT_NOTIFICATION_PREFERENCES.inApp },
});

/**
 * Stored JSON ko defaults ke upar merge karta hai. Sirf boolean values aur
 * known event keys accept hote hain; baaki kuch ignore (corrupt/legacy rows
 * defaults par girte hain).
 */
export const mergePreferencesWithDefaults = (stored: unknown): NotificationPreferences => {
    const merged = cloneDefaults();
    if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return merged;

    for (const channel of CHANNELS) {
        const saved = (stored as Record<string, unknown>)[channel];
        if (!saved || typeof saved !== 'object' || Array.isArray(saved)) continue;
        for (const eventKey of NOTIFICATION_EVENT_KEYS) {
            const value = (saved as Record<string, unknown>)[eventKey];
            if (typeof value === 'boolean') merged[channel][eventKey] = value;
        }
    }
    return merged;
};

function validatePatch(patch: unknown): asserts patch is Partial<NotificationPreferences> {
    if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw httpError(400, 'Notification preferences patch must be an object');
    }
    for (const [channel, values] of Object.entries(patch as Record<string, unknown>)) {
        if (channel !== 'email' && channel !== 'inApp') {
            throw httpError(400, `Unknown notification channel: ${channel}`);
        }
        if (!values || typeof values !== 'object' || Array.isArray(values)) {
            throw httpError(400, `${channel} preferences must be an object`);
        }
        for (const [eventKey, value] of Object.entries(values as Record<string, unknown>)) {
            if (!isNotificationEventKey(eventKey)) {
                throw httpError(400, `Unknown notification event: ${eventKey}`);
            }
            if (typeof value !== 'boolean') {
                throw httpError(400, `Preference ${channel}.${eventKey} must be a boolean`);
            }
        }
    }
}

/** Effective preferences: stored overrides merged over defaults. */
export const getNotificationPreferences = async (userId: string): Promise<NotificationPreferences> => {
    if (!userId) throw httpError(400, 'User id is required');
    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { notificationPreferences: true },
    });
    if (!user) throw httpError(404, 'User not found');
    return mergePreferencesWithDefaults(user.notificationPreferences);
};

/** Validated deep merge; returns effective preferences after save. */
export const updateNotificationPreferences = async (
    userId: string,
    patch: unknown
): Promise<NotificationPreferences> => {
    if (!userId) throw httpError(400, 'User id is required');
    validatePatch(patch);

    const user = await prisma.user.findUnique({
        where: { id: userId },
        select: { notificationPreferences: true },
    });
    if (!user) throw httpError(404, 'User not found');

    const current = mergePreferencesWithDefaults(user.notificationPreferences);
    const merged: NotificationPreferences = {
        email: { ...current.email, ...(patch.email || {}) },
        inApp: { ...current.inApp, ...(patch.inApp || {}) },
    };

    await prisma.user.update({
        where: { id: userId },
        data: { notificationPreferences: merged },
    });
    return merged;
};

/**
 * Ek event+channel enabled hai ya nahi. Unknown event/channel ya prefs read
 * failure par `false` (fail-closed: bina preference ke email spam na ho).
 */
export const shouldNotify = async (
    userId: string,
    eventKey: NotificationEventKey,
    channel: NotificationChannel
): Promise<boolean> => {
    if (!userId || !isNotificationEventKey(eventKey)) return false;
    if (channel !== 'email' && channel !== 'inApp') return false;
    try {
        const preferences = await getNotificationPreferences(userId);
        return preferences[channel][eventKey] === true;
    } catch (error) {
        console.error('shouldNotify: failed to read notification preferences:', error);
        return false;
    }
};

export interface NotifyUserEventPayload {
    title: string;
    message: string;
    link?: string;
    emailSubject?: string;
    emailBody?: string;
    /**
     * Optional rich email sender (existing leave/ticket template reuse ke liye).
     * Diya ho to generic subject/body ki jagah yeh chalta hai, wahi preference gate.
     */
    emailSender?: (email: string) => Promise<unknown>;
}

const escapeHtml = (value: string) =>
    String(value)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');

/**
 * Preference-aware user notification: in-app row + email, dono sirf tab jab
 * us channel/event ki preference enabled ho. Kabhi throw nahi karta.
 */
export const notifyUserEvent = async (
    userId: string,
    eventKey: NotificationEventKey,
    payload: NotifyUserEventPayload
): Promise<void> => {
    try {
        if (!userId || !isNotificationEventKey(eventKey)) return;

        const user = await prisma.user.findUnique({
            where: { id: userId },
            select: { id: true, email: true, companyId: true, notificationPreferences: true },
        });
        if (!user) return;

        const preferences = mergePreferencesWithDefaults(user.notificationPreferences);

        if (preferences.inApp[eventKey] && user.companyId) {
            await NotificationService.createNotification({
                companyId: user.companyId,
                userId: user.id,
                title: payload.title,
                message: payload.message,
                type: 'info',
                link: payload.link,
            });
        }

        if (preferences.email[eventKey] && user.email) {
            let emailPromise: Promise<unknown>;
            if (payload.emailSender) {
                emailPromise = payload.emailSender(user.email);
            } else {
                const subject = payload.emailSubject || payload.title;
                const getCompanyFn = (emailService as any).getCompanyName;
                const companyName = typeof getCompanyFn === 'function' ? await getCompanyFn(user.companyId) : 'Workspace';
                const baseFn = (emailService as any).getBaseTemplate;
                const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
                const actionUrl = payload.link
                    ? (payload.link.startsWith('http') ? payload.link : `${frontendUrl}${payload.link}`)
                    : undefined;
                const rawInner = payload.emailBody || `<p style="margin:0;color:#334155;">${escapeHtml(payload.message)}</p>`;
                const htmlBody = typeof baseFn === 'function'
                    ? baseFn(payload.title, rawInner, companyName, actionUrl ? 'Open Details' : undefined, actionUrl, {
                          themeKey: 'default',
                          heroLabel: 'Notification',
                      })
                    : rawInner;
                emailPromise = sendEmail(
                    user.email,
                    subject,
                    htmlBody,
                    [],
                    undefined,
                    undefined,
                    undefined,
                    true,
                    user.companyId || undefined
                );
            }
            // Fire-and-forget: email failure request flow ko affect na kare.
            Promise.resolve(emailPromise).catch(emailError =>
                console.error('notifyUserEvent: email send failed:', emailError)
            );
        }
    } catch (error) {
        console.error('notifyUserEvent failed:', error);
    }
};
