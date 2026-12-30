import prisma from '../prisma/client';
import * as emailService from './email.service';
import { sendEmail, notifyTaskAssigned, notifyTaskUpdated, notifyNewTask, notifyMention } from './email.service';
import { NotificationService } from './notification.service';
import { TeamsService } from './teams.service';
import { getMicrosoftGraphToken } from './graph-token.service';
import axios from 'axios';
import dns from 'dns';
import { isIP } from 'net';

const WEBHOOK_TIMEOUT_MS = 5000;

function stripBrackets(host: string): string {
    return host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host;
}

function parseIPv4(value: string): number[] | null {
    const parts = value.split('.');
    if (parts.length !== 4) return null;
    const bytes = parts.map(p => (/^\d{1,3}$/.test(p) ? Number(p) : NaN));
    if (bytes.some(b => !Number.isInteger(b) || b < 0 || b > 255)) return null;
    return bytes;
}

/** IPv6 ko 16 bytes me expand karta hai (dotted aur hex IPv4 tail samet). */
function parseIPv6(value: string): number[] | null {
    let addr = stripBrackets((value || '').toLowerCase().trim()).split('%')[0];
    if (!addr.includes(':')) return null;

    // Embedded IPv4 tail → do hex groups
    const lastColon = addr.lastIndexOf(':');
    if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
        const v4 = parseIPv4(addr.slice(lastColon + 1));
        if (!v4) return null;
        addr = `${addr.slice(0, lastColon + 1)}${((v4[0] << 8) | v4[1]).toString(16)}:${((v4[2] << 8) | v4[3]).toString(16)}`;
    }

    const groupsFrom = (part: string) =>
        part ? part.split(':').map(g => (/^[0-9a-f]{1,4}$/.test(g) ? parseInt(g, 16) : NaN)) : [];

    const doubleColon = addr.indexOf('::');
    let groups: number[];
    if (doubleColon !== -1) {
        const head = groupsFrom(addr.slice(0, doubleColon));
        const tail = groupsFrom(addr.slice(doubleColon + 2));
        const missing = 8 - head.length - tail.length;
        if (missing < 0) return null;
        groups = [...head, ...Array(missing).fill(0), ...tail];
    } else {
        groups = groupsFrom(addr);
    }
    if (groups.length !== 8 || groups.some(g => !Number.isInteger(g) || g < 0 || g > 0xffff)) return null;

    const bytes: number[] = [];
    for (const g of groups) bytes.push((g >> 8) & 0xff, g & 0xff);
    return bytes;
}

function isBlockedIPv4(bytes: number[]): boolean {
    const [a, b, c] = bytes;
    if (a === 0 || a === 10 || a === 127) return true;              // this-host, private, loopback
    if (a === 169 && b === 254) return true;                         // link-local / cloud metadata
    if (a === 172 && b >= 16 && b <= 31) return true;                // private
    if (a === 192 && b === 168) return true;                         // private
    if (a === 100 && b >= 64 && b <= 127) return true;               // CGNAT
    if (a === 192 && b === 0 && c === 0) return true;                // 192.0.0.0/24
    if (a === 198 && (b === 18 || b === 19)) return true;            // 198.18.0.0/15 benchmark
    if (a >= 224) return true;                                       // 224/4 multicast + 240/4 reserved
    return false;
}

function isBlockedIPv6(bytes: number[]): boolean {
    if (bytes.every(b => b === 0)) return true;                                             // ::
    if (bytes.slice(0, 15).every(b => b === 0) && bytes[15] === 1) return true;              // ::1
    if (bytes.slice(0, 10).every(b => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
        return true;                                                                       // ::ffff:0:0/96 (IPv4-mapped)
    }
    if (bytes.slice(0, 12).every(b => b === 0)) return isBlockedIPv4(bytes.slice(12));      // ::x.y.z.w compatible
    if ((bytes[0] & 0xfe) === 0xfc) return true;                                            // fc00::/7 unique-local
    if (bytes[0] === 0xfe && (bytes[1] & 0xc0) === 0x80) return true;                        // fe80::/10 link-local
    if (bytes[0] === 0xff) return true;                                                     // ff00::/8 multicast
    return false;
}

function isPrivateOrLinkLocalHost(hostname: string): boolean {
    const host = (hostname || '').toLowerCase();
    if (!host) return true;
    if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) {
        return true;
    }

    const bare = stripBrackets(host);

    if (bare.includes(':')) {
        const v6 = parseIPv6(bare);
        return v6 ? isBlockedIPv6(v6) : false;
    }

    // IPv4 literal (URL parser numeric forms ko dotted decimal me normalize kar deta hai)
    const v4 = parseIPv4(bare);
    if (v4) return isBlockedIPv4(v4);

    return false;
}

/**
 * Webhook SSRF guard: sirf https public hosts. Private/link-local/metadata
 * addresses (169.254.169.254 samet) block hote hain; DNS-resolved address bhi
 * validate hota hai (DNS rebinding) aur redirects follow nahi hote.
 */
export async function assertSafeWebhookUrl(rawUrl: string): Promise<string> {
    if (!rawUrl || typeof rawUrl !== 'string') throw new Error('Webhook URL is required');
    let parsed: URL;
    try {
        parsed = new URL(rawUrl);
    } catch {
        throw new Error('Invalid webhook URL');
    }
    if (parsed.protocol !== 'https:') throw new Error('Webhook URL must use https');
    if (isPrivateOrLinkLocalHost(parsed.hostname)) throw new Error('Webhook URL host is not allowed');

    // DNS rebinding: hostname public IP par resolve hona chahiye (IP literal skip).
    const bareHost = stripBrackets(parsed.hostname);
    if (isIP(bareHost) === 0) {
        let resolved: Array<{ address: string }>;
        try {
            resolved = await dns.promises.lookup(bareHost, { all: true });
        } catch {
            throw new Error('Unable to resolve webhook host');
        }
        if (!resolved || resolved.length === 0) throw new Error('Unable to resolve webhook host');
        if (resolved.some(entry => isPrivateOrLinkLocalHost(entry.address))) {
            throw new Error('Webhook URL host resolves to a private address');
        }
    }

    return parsed.toString();
}

async function postWebhook(rawUrl: string, data: any) {
    const safeUrl = await assertSafeWebhookUrl(rawUrl);
    const response = await axios.post(safeUrl, data, {
        timeout: WEBHOOK_TIMEOUT_MS,
        maxRedirects: 0,
    });
    // Node adapter 3xx par bhi resolve kar sakta hai (mock/edge) — redirect kabhi follow na ho.
    if (response && typeof response.status === 'number' && response.status >= 300) {
        throw new Error(`Webhook redirect not allowed (${response.status})`);
    }
    return response;
}

function escapeHtml(value: unknown): string {
    return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[ch] as string));
}

interface TriggerPayload {
    taskId: string;
    projectId: string;
    oldStatus?: string;
    newStatus?: string;
    taskTitle: string;
    assigneeEmail?: string;
    assigneeName?: string;
    assigneeId?: string;
    oldAssigneeId?: string;
    commentContent?: string;
    commenterName?: string;
    mentions?: Array<{ id: string, name: string, email: string, firstName: string }>;
    companyId: string;
    description?: string;
    creatorName?: string;
    priority?: string;
    type?: string;
    dueDate?: Date | string | null;
}

export type AutomationTrigger = 'TASK_STATUS_CHANGE' | 'TASK_CREATED' | 'TASK_ASSIGNED' | 'COMMENT_ADDED' | 'MENTION_FOUND' | 'TASK_REMINDER';

export class AutomationService {

    /**
     * Entry point to check and run rules
     */
    static async evaluateRules(projectId: string, eventType: AutomationTrigger, payload: TriggerPayload) {
        try {
            const project = await prisma.project.findFirst({ where: { id: projectId, companyId: payload.companyId } });
            if (!project) return;

            const rules = await prisma.automationRule.findMany({
                where: {
                    projectId,
                    triggerType: eventType,
                    isActive: true
                }
            });

            if (rules.length === 0) return;

            // 2. Evaluate each rule
            for (const rule of rules) {
                if (await this.checkCondition(rule, payload)) {
                    try {
                        await this.executeAction(rule, payload);
                        // Log execution success
                        await prisma.automationLog.create({
                            data: {
                                ruleId: rule.id,
                                status: 'success',
                                message: `Rule executed successfully via channel: ${rule.actionType}`,
                                details: { payload }
                            }
                        });
                    } catch (actionErr: any) {
                        console.error(`Automation Action Failed for Rule ${rule.id}:`, actionErr);
                        // Log execution failure
                        await prisma.automationLog.create({
                            data: {
                                ruleId: rule.id,
                                status: 'failed',
                                message: actionErr.message || String(actionErr),
                                details: { error: String(actionErr), payload }
                            }
                        });
                    }
                }
            }
        } catch (error) {
            console.error("Automation Error:", error);
        }
    }

    private static async checkCondition(rule: any, payload: TriggerPayload): Promise<boolean> {
        const config = rule.triggerConfig as any;

        switch (rule.triggerType) {
            case 'TASK_STATUS_CHANGE': {
                const eqStatus = (a?: string | null, b?: string | null) =>
                    (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
                if (config.from && config.from !== '*' && !eqStatus(config.from, payload.oldStatus)) return false;
                if (config.to && config.to !== '*' && !eqStatus(config.to, payload.newStatus)) return false;
                break;
            }

            case 'TASK_ASSIGNED':
                if (payload.assigneeId === payload.oldAssigneeId) return false;
                break;

            case 'TASK_CREATED':
            case 'COMMENT_ADDED':
            case 'MENTION_FOUND':
            case 'TASK_REMINDER':
                // Check event matching
                break;

            default:
                return false;
        }

        // Apply advanced filters (Priority & Task Type) if configured.
        // Compare case-insensitive: FE/config 'High' aur DB payload 'high' ko match karna chahiye.
        const ciEqual = (a?: string | null, b?: string | null) => (a || '').toLowerCase() === (b || '').toLowerCase();
        if (config.priority && config.priority !== '*' && !ciEqual(config.priority, payload.priority)) {
            return false;
        }
        if (config.type && config.type !== '*' && !ciEqual(config.type, payload.type)) {
            return false;
        }

        return true;
    }

    private static replaceVariables(
        text: string,
        payload: TriggerPayload,
        projectName: string,
        escapeValues = false,
        extra: { taskUrl?: string; clientName?: string; companyName?: string } = {}
    ): string {
        if (!text) return '';

        const formattedDueDate = payload.dueDate
            ? new Date(payload.dueDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
            : 'No due date';

        let result = text;
        const replacements: Record<string, string> = {
            '{{taskTitle}}': payload.taskTitle || '',
            '{{projectName}}': projectName || '',
            '{{assigneeName}}': payload.assigneeName || 'Unassigned',
            '{{oldStatus}}': payload.oldStatus || '',
            '{{newStatus}}': payload.newStatus || '',
            '{{priority}}': payload.priority || 'medium',
            '{{taskType}}': payload.type || 'task',
            '{{dueDate}}': formattedDueDate,
            '{{commentContent}}': payload.commentContent || '',
            '{{commenterName}}': payload.commenterName || '',
            '{{creatorName}}': payload.creatorName || '',
            '{{taskDescription}}': payload.description ? String(payload.description).replace(/<[^>]*>?/g, '') : '',
            '{{clientName}}': extra.clientName || 'Client',
            '{{companyName}}': extra.companyName || 'Workspace',
            '{{taskUrl}}': extra.taskUrl || '',
        };

        for (const [key, value] of Object.entries(replacements)) {
            // HTML email me substituted values escape hoti hain (stored XSS band);
            // Slack/Teams markdown ke liye raw values.
            result = result.split(key).join(escapeValues ? escapeHtml(value) : value);
        }
        return result;
    }

    public static async executeAction(rule: any, payload: TriggerPayload) {
        const config = rule.actionConfig as any;
        const project = await prisma.project.findFirst({
            where: { id: payload.projectId, companyId: payload.companyId },
            include: { client: true }
        });

        if (!project) return;

        // Resolve recipients
        let recipientEmails: string[] = [];
        let recipientUserIds: string[] = [];

        if (config.recipient === 'assignee') {
            if (payload.assigneeEmail) recipientEmails = [payload.assigneeEmail];
            if (payload.assigneeId) recipientUserIds = [payload.assigneeId];
        } else if (config.recipient === 'client' && project.client?.email) {
            if (project.client.receiveNotifications !== false) {
                recipientEmails = [project.client.email];
            } else {
                console.log(`ℹ️ Client ${project.client.name} has notifications disabled. Skipping automation email.`);
            }
        } else if (config.recipient === 'custom' && config.customEmail) {
            recipientEmails = [config.customEmail];
        } else if (config.recipient === 'mentions') {
            if (payload.mentions) {
                recipientEmails = payload.mentions.map(m => m.email);
                recipientUserIds = payload.mentions.map(m => m.id);
            }
        } else if (config.recipient === 'project_manager') {
            const managers = await prisma.projectMember.findMany({
                where: { projectId: payload.projectId, role: { in: ['manager', 'admin'] } },
                include: { employee: true }
            });
            recipientEmails = managers.map(m => m.employee.email).filter(Boolean);
            recipientUserIds = managers.map(m => m.employee.userId).filter((id): id is string => !!id);
        } else if (config.recipient === 'project_members') {
            const members = await prisma.projectMember.findMany({
                where: { projectId: payload.projectId },
                include: { employee: true }
            });
            recipientEmails = members.map(m => m.employee.email).filter(Boolean);
            recipientUserIds = members.map(m => m.employee.userId).filter((id): id is string => !!id);
        } else if (config.recipient === 'task_creator') {
            if (payload.taskId) {
                const task = await prisma.task.findUnique({
                    where: { id: payload.taskId },
                    include: { creator: { select: { email: true, id: true } } }
                });
                if (task?.creator) {
                    if (task.creator.email) recipientEmails = [task.creator.email];
                    recipientUserIds = [task.creator.id];
                }
            }
        }

        // ACTION: SEND EMAIL
        if (rule.actionType === 'SEND_EMAIL') {
            const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
            const isClientRecipient = config.recipient === 'client';
            const targetTaskUrl = isClientRecipient
                ? `${frontendUrl}/portal/projects/${payload.projectId}?taskId=${payload.taskId}`
                : `${frontendUrl}/projects/${payload.projectId}/tasks?taskId=${payload.taskId}`;
            const clientDisplayName = project.client?.name || 'Valued Client';
            const companyName =
                typeof (emailService as any).getCompanyName === 'function'
                    ? await (emailService as any).getCompanyName(payload.companyId)
                    : process.env.COMPANY_NAME || 'Workspace';

            for (const email of recipientEmails) {
                if (config.useTemplate === 'mention' && payload.mentions) {
                    const mention = payload.mentions.find(m => m.email === email);
                    if (mention) {
                        await notifyMention({ email: mention.email, firstName: mention.firstName }, payload.commenterName || 'Someone', { title: payload.taskTitle, id: payload.taskId }, project, payload.commentContent || '');
                    }
                } else if (config.useTemplate === 'assigned') {
                    await notifyTaskAssigned(
                        email,
                        {
                            id: payload.taskId,
                            title: payload.taskTitle,
                            description: payload.description || '',
                            priority: payload.priority || 'medium',
                            status: payload.newStatus || 'todo',
                            type: payload.type || 'task',
                            dueDate: payload.dueDate,
                        },
                        project
                    );
                } else if (config.useTemplate === 'created') {
                    await (notifyNewTask as any)(
                        email,
                        {
                            id: payload.taskId,
                            title: payload.taskTitle,
                            description: payload.description || '',
                            priority: payload.priority || 'medium',
                            type: payload.type || 'task',
                            dueDate: payload.dueDate,
                            createdBy: { name: payload.creatorName || (isClientRecipient ? clientDisplayName : 'Team') },
                        },
                        project,
                        { taskUrl: targetTaskUrl }
                    );
                } else if (config.useTemplate === 'status') {
                    await (notifyTaskUpdated as any)(
                        { firstName: payload.assigneeName || 'Team', email },
                        { title: payload.taskTitle, id: payload.taskId, status: payload.newStatus || 'Updated' },
                        project,
                        [
                            payload.oldStatus
                                ? `Status moved from ${payload.oldStatus} to ${payload.newStatus || 'Updated'}`
                                : `Status changed to ${payload.newStatus || 'Updated'}`,
                        ],
                        {
                            taskUrl: targetTaskUrl,
                            greetingLabel: isClientRecipient ? clientDisplayName : (payload.assigneeName || 'Team'),
                        }
                    );
                } else if (config.useTemplate === 'reminder' || rule.triggerType === 'TASK_REMINDER') {
                    const daysRemaining = (payload as any).daysRemaining ?? 0;
                    const { notifyTaskReminder } = require('./email.service');
                    await notifyTaskReminder(
                        email,
                        {
                            title: payload.taskTitle,
                            id: payload.taskId,
                            priority: payload.priority || 'medium',
                            status: payload.newStatus || 'todo',
                            dueDate: payload.dueDate,
                        },
                        project,
                        daysRemaining
                    );
                } else {
                    const templateVars = {
                        taskUrl: targetTaskUrl,
                        clientName: clientDisplayName,
                        companyName,
                    };
                    const resolvedSubject = this.replaceVariables(
                        config.subject || `Update: ${payload.taskTitle}`,
                        payload,
                        project.name,
                        false,
                        templateVars
                    );
                    const resolvedBodyRaw = this.replaceVariables(
                        config.body || 'Task {{taskTitle}} has been updated.',
                        payload,
                        project.name,
                        true,
                        templateVars
                    );
                    const resolvedBodyHtml = resolvedBodyRaw.replace(/\r?\n/g, '<br>');

                    const statusLabel = payload.newStatus || payload.oldStatus || '';
                    const dueDateStr = payload.dueDate
                        ? new Date(payload.dueDate).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' })
                        : '';
                    const detailRows = [
                        { label: 'Project', value: escapeHtml(project.name) },
                        { label: 'Task', value: escapeHtml(payload.taskTitle) },
                        ...(payload.oldStatus && payload.newStatus
                            ? [{ label: 'Status Change', value: `${escapeHtml(payload.oldStatus)} &rarr; <strong>${escapeHtml(payload.newStatus)}</strong>` }]
                            : statusLabel
                                ? [{ label: 'Status', value: escapeHtml(statusLabel) }]
                                : []),
                        ...(payload.priority ? [{ label: 'Priority', value: `<span style="text-transform:capitalize;">${escapeHtml(payload.priority)}</span>` }] : []),
                        ...(payload.assigneeName ? [{ label: 'Assignee', value: escapeHtml(payload.assigneeName) }] : []),
                        ...(dueDateStr ? [{ label: 'Due Date', value: escapeHtml(dueDateStr) }] : []),
                    ];

                    const innerContent = `
                        ${isClientRecipient ? `<p style="margin:0 0 12px 0;font-size:14px;color:#334155;">Dear <strong>${escapeHtml(clientDisplayName)}</strong>,</p>` : ''}
                        <div style="background-color:#F8FAFC;border-left:4px solid #2563EB;border-radius:0 8px 8px 0;padding:16px 18px;margin:0 0 18px 0;font-size:14px;line-height:1.65;color:#1E293B;">${resolvedBodyHtml}</div>
                        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="width:100%;border:1px solid #E2E8F0;border-radius:10px;overflow:hidden;margin:0 0 16px 0;background-color:#FFFFFF;">
                          <tr>
                            <td colspan="2" style="padding:10px 16px;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:0.06em;background-color:#EFF6FF;color:#1E40AF;border-bottom:1px solid #E2E8F0;">Task Overview</td>
                          </tr>
                          ${detailRows
                              .map(
                                  (r, idx) => `
                            <tr>
                              <td style="padding:9px 16px;font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;letter-spacing:0.05em;width:36%;${idx < detailRows.length - 1 ? 'border-bottom:1px solid #F1F5F9;' : ''}">${r.label}</td>
                              <td style="padding:9px 16px;font-size:13px;font-weight:600;color:#0F172A;${idx < detailRows.length - 1 ? 'border-bottom:1px solid #F1F5F9;' : ''}">${r.value}</td>
                            </tr>`
                              )
                              .join('')}
                        </table>
                    `;

                    const getBaseFn = (emailService as any).getBaseTemplate;
                    const htmlContent =
                        typeof getBaseFn === 'function'
                            ? getBaseFn(resolvedSubject, innerContent, companyName, 'View Task', targetTaskUrl, {
                                  themeKey: 'task',
                                  heroLabel: isClientRecipient ? 'Project Update' : (rule.name || 'Project Notification'),
                                  heroSub: project.name,
                              })
                            : `<!DOCTYPE html>
<html>
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1.0"><title>${escapeHtml(resolvedSubject)}</title></head>
<body style="margin:0;padding:0;background-color:#F1F5F9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
  <table role="presentation" align="center" border="0" cellpadding="0" cellspacing="0" width="100%" style="max-width:600px;margin:20px auto;background-color:#FFFFFF;border-radius:12px;border:1px solid #E2E8F0;overflow:hidden;">
    <tr>
      <td bgcolor="#0F172A" style="padding:20px 28px;border-top:4px solid #38BDF8;color:#FFFFFF;">
        <div style="font-size:12px;font-weight:700;color:#93C5FD;text-transform:uppercase;letter-spacing:0.08em;">${escapeHtml(companyName)}</div>
        <div style="font-size:19px;font-weight:700;color:#FFFFFF;margin-top:4px;">${escapeHtml(resolvedSubject)}</div>
      </td>
    </tr>
    <tr>
      <td style="padding:24px 28px;">
        ${innerContent}
        <div style="text-align:center;margin-top:20px;">
          <a href="${escapeHtml(targetTaskUrl)}" style="display:inline-block;padding:11px 24px;border-radius:8px;background-color:#0284C7;color:#FFFFFF;font-size:13px;font-weight:600;text-decoration:none;">View Task &rarr;</a>
        </div>
      </td>
    </tr>
    <tr>
      <td style="padding:16px 28px;background-color:#F8FAFC;border-top:1px solid #E2E8F0;color:#64748B;font-size:11px;text-align:center;">
        ${escapeHtml(companyName)} &middot; Automated Project Notification
      </td>
    </tr>
  </table>
</body>
</html>`;
                    await sendEmail(email, resolvedSubject, htmlContent, [], undefined, undefined, undefined, true, payload.companyId, 'projects');
                }
            }
        }

        // ACTION: IN-APP NOTIFICATION
        if (rule.actionType === 'IN_APP_NOTIFICATION') {
            const userIdsToNotify: string[] = [...recipientUserIds];

            for (const userId of userIdsToNotify) {
                let defaultSubject = 'Task Update';
                let defaultBody = `${payload.commenterName || 'Update'} in ${payload.taskTitle}`;

                if (rule.triggerType === 'TASK_ASSIGNED') {
                    defaultSubject = 'Task Assigned';
                    defaultBody = `You have been assigned to "${payload.taskTitle}"`;
                } else if (rule.triggerType === 'TASK_CREATED') {
                    defaultSubject = 'Task Created';
                    defaultBody = `New task created: "${payload.taskTitle}"`;
                } else if (rule.triggerType === 'TASK_STATUS_CHANGE') {
                    defaultSubject = 'Task Status Updated';
                    defaultBody = `"${payload.taskTitle}" status changed to ${payload.newStatus}`;
                } else if (rule.triggerType === 'COMMENT_ADDED') {
                    defaultSubject = 'New Comment';
                    defaultBody = `${payload.commenterName || 'Someone'} commented on "${payload.taskTitle}"`;
                }

                const resolvedSubject = this.replaceVariables(config.subject || defaultSubject, payload, project.name);
                const resolvedBody = this.replaceVariables(config.body || defaultBody, payload, project.name);

                await NotificationService.createNotification({
                    companyId: payload.companyId,
                    userId,
                    title: resolvedSubject,
                    message: resolvedBody,
                    type: 'info',
                    link: `/projects/${payload.projectId}/tasks?taskId=${payload.taskId}`
                });
            }
        }

        // ACTION: TEAMS NOTIFICATION
        if (rule.actionType === 'TEAMS_NOTIFICATION') {
            const webhookUrl = config.customEmail || (project.settings as any)?.teamsWebhookUrl;
            if (webhookUrl) {
                try {
                    const resolvedBody = this.replaceVariables(config.body || `${payload.commenterName || 'System'} triggered this automation for **${payload.taskTitle}**`, payload, project.name);
                    await postWebhook(webhookUrl, {
                        "@type": "MessageCard",
                        "@context": "http://schema.org/extensions",
                        "themeColor": "0076D7",
                        "summary": rule.name,
                        "sections": [{
                            "activityTitle": rule.name,
                            "activitySubtitle": `Project: ${project.name}`,
                            "facts": [
                                { "name": "Task", "value": payload.taskTitle },
                                { "name": "Event", "value": rule.triggerType },
                                { "name": "Assignee", "value": payload.assigneeName || 'Unassigned' }
                            ],
                            "markdown": true,
                            "text": resolvedBody
                        }],
                        "potentialAction": [{
                            "@type": "OpenUri",
                            "name": "View Task",
                            "targets": [{ "os": "default", "uri": `${process.env.FRONTEND_URL || 'http://localhost:3000'}/projects/${payload.projectId}/tasks?taskId=${payload.taskId}` }]
                        }]
                    });
                } catch (e: any) {
                    console.error("Teams notification failed:", e);
                    throw new Error(`Teams Webhook Error: ${e.message || String(e)}`);
                }
            } else {
                // Graph fallback: project integration me teamId+channelId ho to
                // company ke Microsoft 365 token se channel message bhejo.
                const teamsIntegration = await prisma.projectIntegration.findFirst({
                    where: { projectId: payload.projectId, provider: 'MICROSOFT_TEAMS', isActive: true },
                    select: { settings: true },
                });
                const teamsSettings = (teamsIntegration?.settings as any) || {};
                const teamId = teamsSettings.teamId;
                const channelId = teamsSettings.channelId;

                if (!teamId || !channelId) {
                    throw new Error("No Teams webhook configured");
                }

                const resolvedBody = this.replaceVariables(
                    config.body || `${payload.commenterName || 'System'} triggered this automation for **${payload.taskTitle}**`,
                    payload,
                    project.name
                );
                const accessToken = await getMicrosoftGraphToken(payload.companyId);
                await TeamsService.sendTeamsChannelMessage(accessToken, teamId, channelId, resolvedBody);
            }
        }

        // ACTION: SLACK NOTIFICATION
        if (rule.actionType === 'SLACK_NOTIFICATION') {
            const webhookUrl = config.customEmail || (project.settings as any)?.slackWebhookUrl;
            if (webhookUrl) {
                try {
                    const resolvedText = this.replaceVariables(config.body || `*${rule.name}* triggered in Project: *${project.name}*`, payload, project.name);
                    await postWebhook(webhookUrl, {
                        "text": resolvedText,
                        "attachments": [{
                            "color": "#36a64f",
                            "fields": [
                                { "title": "Task", "value": payload.taskTitle, "short": true },
                                { "title": "Event", "value": rule.triggerType, "short": true },
                                { "title": "Assignee", "value": payload.assigneeName || 'Unassigned', "short": true },
                                { "title": "Triggered By", "value": payload.commenterName || 'System', "short": true }
                            ],
                            "footer": "Applizor ERP Automation",
                            "actions": [{
                                "type": "button",
                                "text": "View Task",
                                "url": `${process.env.FRONTEND_URL || 'http://localhost:3000'}/projects/${payload.projectId}/tasks?taskId=${payload.taskId}`
                            }]
                        }]
                    });
                } catch (e: any) {
                    console.error("Slack notification failed:", e);
                    throw new Error(`Slack Webhook Error: ${e.message || String(e)}`);
                }
            } else {
                throw new Error("No Slack webhook configured");
            }
        }
    }
}
