import cron from 'node-cron';
import prisma from '../prisma/client';
import * as emailService from './email.service';
import { sendQuotationReminder, sendInvoiceEmail, sendEmail, sendContractReminder, notifyStuckTaskReminder } from './email.service';
import { leaveAccrualService } from './leave-accrual.service';
import { InvoiceService } from './invoice.service';
import { AutomationService } from './automation.service';
import { generatePublicLink } from '../controllers/quotation-public.controller'; // Careful: this might be a controller function
import { CronLockService, CronLockOptions } from './cron-lock.service';
import { NotificationService } from './notification.service';
import { nextReminderDate } from '../utils/reminder-frequency';
import { checkTicketSlaBreaches } from '../controllers/ticket.controller';
import { buildInvoicePdfPayload } from '../utils/pdf-payload';

export class SchedulerService {
    static init() {
        console.log('⏳ Scheduler Service initialized');

        // Run every hour at minute 0
        this.scheduleJob('0 * * * *', 'quotation_reminders', 'hourly quotation reminders', () =>
            this.processQuotationReminders()
        );

        // Monthly Leave Accrual: Run at 00:00 on the 1st of every month
        // Per-employee accrual is heavy; give the lock holder a 60 minute budget.
        this.scheduleJob(
            '0 0 1 * *',
            'monthly_leave_accruals',
            'monthly leave accruals',
            () => leaveAccrualService.processMonthlyAccruals(),
            { timeoutMs: 60 * 60 * 1000 }
        );

        // Probation Confirmation: Run daily at 00:01
        this.scheduleJob('1 0 * * *', 'daily_probation_check', 'daily probation check', () =>
            leaveAccrualService.processProbationConfirmations()
        );

        // Recurring Invoices: Run daily at 01:00
        this.scheduleJob('0 1 * * *', 'recurring_invoices', 'daily recurring invoice generation', () =>
            this.processRecurringInvoices()
        );

        // Task Reminders (due-date automation rules): Run daily at 09:30 AM
        this.scheduleJob('30 9 * * *', 'daily_task_reminders', 'daily task reminder check', () =>
            this.processTaskReminders()
        );

        // Stuck Task Reminders: Run daily at 09:00 AM
        // Tasks in todo/in-progress with no updates for TASK_STUCK_REMINDER_DAYS (default 2)
        this.scheduleJob('0 9 * * *', 'daily_stuck_task_reminders', 'daily stuck-task reminder check', () =>
            this.processStuckTaskReminders()
        );

        // CRM Lead Alerts & Quotation Expirations: Run daily at 00:05 AM
        this.scheduleJob('5 0 * * *', 'daily_crm_alerts', 'daily CRM lead alert and quotation expiration check', async () =>
            (await this.checkLeadFollowUps()) + (await this.expireQuotations())
        );

        // Invoice Reminders: Run daily at 10:00 AM
        this.scheduleJob('0 10 * * *', 'invoice_reminders', 'daily invoice reminder check', () =>
            this.sendInvoiceReminders()
        );

        // Contract Reminders: Run daily at 10:30 AM
        this.scheduleJob('30 10 * * *', 'contract_reminders', 'daily contract reminder check', () =>
            this.sendContractReminders()
        );

        // Subscription Expiry: Run nightly at 01:15
        this.scheduleJob('15 1 * * *', 'subscription_expiry', 'nightly subscription expiry check', async () => {
            const { trials, actives } = await this.expireSubscriptions();
            return trials + actives;
        });

        // Helpdesk SLA breach check: har 10 minute (D6-B6, §6.3)
        this.scheduleJob('*/10 * * * *', 'ticket_sla_breach_check', 'helpdesk SLA breach check', () =>
            checkTicketSlaBreaches()
        );

        // API Workspace execution history retention cleanup: daily at 02:30
        this.scheduleJob('30 2 * * *', 'api_history_retention', 'daily API execution history cleanup', () =>
            this.pruneApiRequestHistory()
        );
    }

    static async pruneApiRequestHistory(): Promise<number> {
        const defaultCutoff = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
        const customSettings = await prisma.apiWorkspaceSettings?.findMany?.({
            select: { projectId: true, historyRetentionDays: true },
        });
        let totalDeleted = 0;
        const customProjectIds: string[] = [];

        if (Array.isArray(customSettings)) {
            for (const s of customSettings) {
                customProjectIds.push(s.projectId);
                const days = Math.min(365, Math.max(1, s.historyRetentionDays || 30));
                const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000);
                const res = await prisma.apiRequestHistory.deleteMany({
                    where: { projectId: s.projectId, createdAt: { lt: cutoff } },
                });
                totalDeleted += res.count;
            }
        }

        const fallback = await prisma.apiRequestHistory.deleteMany({
            where: {
                ...(customProjectIds.length ? { projectId: { notIn: customProjectIds } } : {}),
                createdAt: { lt: defaultCutoff },
            },
        });
        return totalDeleted + fallback.count;
    }

    /**
     * Runs one cron job under the cross-replica lock and records the run.
     * The lock is acquired before the CronJobRun row is created, so a replica
     * that skips (lock held elsewhere) does not produce a phantom run record.
     */
    private static scheduleJob(
        expression: string,
        jobKey: string,
        label: string,
        fn: () => Promise<unknown>,
        options: CronLockOptions = {}
    ) {
        cron.schedule(expression, async () => {
            try {
                await CronLockService.withCronLock(
                    jobKey,
                    () => this.runTrackedJob(jobKey, fn),
                    options
                );
            } catch (error) {
                // runTrackedJob already recorded the failure; keep the cron
                // callback from becoming an unhandled rejection.
                console.error(`[Scheduler] Job "${jobKey}" (${label}) failed:`, error);
            }
        });
    }

    /**
     * Creates a CronJobRun row, executes the job and closes the row in a
     * finally-style path: success (+ rowsProcessed when the job returns a
     * number) or failed (+ error message). Errors are rethrown so the caller
     * (scheduleJob) logs them; the record is written first.
     */
    static async runTrackedJob<T>(jobKey: string, fn: () => Promise<T>): Promise<T> {
        const run = await prisma.cronJobRun.create({
            data: { jobKey, status: 'running' },
        });

        try {
            const result = await fn();
            await prisma.cronJobRun.update({
                where: { id: run.id },
                data: {
                    status: 'success',
                    finishedAt: new Date(),
                    rowsProcessed: typeof result === 'number' ? result : null,
                },
            });
            return result;
        } catch (error: any) {
            await prisma.cronJobRun.update({
                where: { id: run.id },
                data: {
                    status: 'failed',
                    finishedAt: new Date(),
                    error: error?.message ? String(error.message) : String(error),
                },
            }).catch((recordError) => {
                console.error(`[Scheduler] Failed to record failure for job "${jobKey}":`, recordError);
            });
            throw error;
        }
    }

    /**
     * Expired trial/active subscriptions ko `expired` status me le jata hai.
     * autoRenew jaanbujh kar nahi dekha jata: date past hai to access band
     * (renewal payment ka apna flow hai). Idempotent updateMany calls.
     */
    static async expireSubscriptions() {
        const now = new Date();
        const [trials, actives] = await Promise.all([
            prisma.tenantSubscription.updateMany({
                where: { status: 'trial', trialEndsAt: { lt: now } },
                data: { status: 'expired' },
            }),
            prisma.tenantSubscription.updateMany({
                where: { status: 'active', currentPeriodEnd: { lt: now } },
                data: { status: 'expired' },
            }),
        ]);
        console.log(`[Scheduler] Expired subscriptions: ${trials.count} trials, ${actives.count} active.`);
        return { trials: trials.count, actives: actives.count };
    }

    static async processRecurringInvoices() {
        console.log('[Scheduler] Processing recurring invoices...');
        const results = await InvoiceService.processRecurringInvoices();
        console.log(`[Scheduler] Processed ${results.length} recurring invoices.`);
        return results.length;
    }

    static async processQuotationReminders() {
        const now = new Date();

        // Find quotations that need reminders
        const quotations = await prisma.quotation.findMany({
            where: {
                status: 'sent', // Only for sent quotations
                nextReminderAt: {
                    lte: now
                },
                isPublicEnabled: true, // Needs to be public enabled to have a link?
                publicToken: { not: null } // Must have a token
            },
            include: {
                lead: true,
                company: true,
                client: true
            }
        });

        // Filtering manually if prisma doesn't support field comparison in where
        // (Prisma generally compares against values, not other fields, unless updated syntax)
        // But maxReminders is a field. We'll filter in JS to be safe.

        console.log(`Found ${quotations.length} quotations due for reminders.`);
        let sent = 0;

        for (const quotation of quotations) {
            if (quotation.reminderCount >= quotation.maxReminders) continue;

            console.log(`Sending reminder for Quotation #${quotation.quotationNumber}`);

            // Generate public URL
            const publicUrl = `${process.env.FRONTEND_URL}/public/quotations/${quotation.publicToken}`;

            // Send Email
            await sendQuotationReminder(quotation, publicUrl);

            // Update Quotation (legacy 'DAILY' bhi canonical 'daily' ki tarah match hota hai)
            let nextDate = nextReminderDate(quotation.reminderFrequency, now);

            // If max reminders reached after this one, set nextDate to null
            if (quotation.reminderCount + 1 >= quotation.maxReminders) {
                nextDate = null;
            }

            await prisma.quotation.update({
                where: { id: quotation.id },
                data: {
                    reminderCount: { increment: 1 },
                    nextReminderAt: nextDate,
                    activities: {
                        create: {
                            type: 'REMINDER_SENT',
                            metadata: {
                                sentAt: new Date(),
                                frequency: quotation.reminderFrequency
                            }
                        }
                    }
                }
            });
            sent++;
        }

        return sent;
    }

    static async sendInvoiceReminders() {
        try {
            console.log('[Scheduler] Processing automatic invoice reminders...');
            const today = new Date();
            today.setHours(0, 0, 0, 0);

            // Fetch all sent or partial invoices
            const invoices = await prisma.invoice.findMany({
                where: {
                    status: { in: ['sent', 'partial'] }
                },
                include: {
                    client: true,
                    company: true,
                    items: { include: { appliedTaxes: true } }
                }
            });

            console.log(`[Scheduler] Found ${invoices.length} active invoices for reminder evaluation.`);
            let count = 0;

            for (const invoice of invoices) {
                if (!invoice.client?.email) continue;

                const company = invoice.company;
                const emailConfig = company.emailConfig as any;
                
                // Read configuration with safe defaults
                const reminderSettings = emailConfig?.reminderSettings || {
                    invoice: {
                        enabled: true,
                        frequencyDays: [1, 3, 7, 14, 30],
                        beforeDueDateDays: [3, 1]
                    }
                };

                const invoiceSettings = reminderSettings.invoice;
                if (!invoiceSettings?.enabled) continue;

                // Calculate days difference
                const dueDate = new Date(invoice.dueDate);
                dueDate.setHours(0, 0, 0, 0);

                const diffTime = today.getTime() - dueDate.getTime();
                const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24)); // positive if overdue, negative if upcoming

                let shouldSend = false;

                if (diffDays > 0) {
                    // Overdue reminders
                    if (invoiceSettings.frequencyDays?.includes(diffDays)) {
                        shouldSend = true;
                    }
                } else if (diffDays < 0) {
                    // Pre-due warnings
                    const absDays = Math.abs(diffDays);
                    if (invoiceSettings.beforeDueDateDays?.includes(absDays)) {
                        shouldSend = true;
                    }
                }

                if (shouldSend) {
                    console.log(`[Scheduler] Triggering payment reminder for Invoice #${invoice.invoiceNumber} (Day ${diffDays} from due date)`);
                    try {
                        const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
                        
                        // Resolve public URL using token (generate one if missing)
                        let publicToken = invoice.publicToken;
                        if (!publicToken) {
                            const { v4: uuidv4 } = require('uuid');
                            publicToken = uuidv4();
                            await prisma.invoice.update({
                                where: { id: invoice.id },
                                data: { publicToken, isPublicEnabled: true }
                            });
                        }
                        const publicUrl = `${frontendUrl}/public/invoices/${publicToken}`;

                        const pdfBuffer = await (require('./pdf.service').PDFService.generateInvoicePDF(
                            buildInvoicePdfPayload(invoice, { useLetterhead: true })
                        ));
                        await sendInvoiceEmail(invoice.client.email, invoice, pdfBuffer, true, publicUrl);
                        
                        // Log activity
                        await prisma.invoiceActivity.create({
                            data: {
                                invoiceId: invoice.id,
                                type: 'REMINDER_SENT',
                                metadata: {
                                    sentAt: new Date(),
                                    diffDays
                                }
                            }
                        });
                        count++;
                    } catch (e) {
                        console.error(`Failed to send automated reminder for ${invoice.invoiceNumber}`, e);
                    }
                }
            }
            console.log(`[Scheduler] Sent ${count} automatic invoice reminders.`);
            return count;
        } catch (error) {
            console.error('[Scheduler] Error processing automatic invoice reminders:', error);
            throw error;
        }
    }

    static async sendContractReminders() {
        try {
            console.log('[Scheduler] Processing automatic contract reminders...');
            const today = new Date();
            today.setHours(0, 0, 0, 0);

            // Fetch all sent contracts
            const contracts = await prisma.contract.findMany({
                where: { status: 'sent' },
                include: { client: true, company: true }
            });

            console.log(`[Scheduler] Found ${contracts.length} active contracts for reminder evaluation.`);
            let count = 0;

            for (const contract of contracts) {
                if (!contract.client?.email) continue;

                const company = contract.company;
                const emailConfig = company.emailConfig as any;
                
                const reminderSettings = emailConfig?.reminderSettings || {
                    contract: {
                        enabled: true,
                        frequencyDays: 3 // every 3 days
                    }
                };

                const contractSettings = reminderSettings.contract;
                if (!contractSettings?.enabled) continue;

                // Calculate days since sent
                const sentAt = new Date(contract.sentAt || contract.createdAt);
                sentAt.setHours(0, 0, 0, 0);

                const diffTime = today.getTime() - sentAt.getTime();
                const diffDays = Math.floor(diffTime / (1000 * 60 * 60 * 24));

                const frequency = contractSettings.frequencyDays || 3;
                
                // Remind every N days (e.g. 3, 6, 9...)
                if (diffDays > 0 && diffDays % frequency === 0) {
                    console.log(`[Scheduler] Triggering signature reminder for Contract "${contract.title}" (Day ${diffDays} since sent)`);
                    try {
                        const frontendUrl = process.env.FRONTEND_URL || 'http://localhost:3000';
                        const publicUrl = `${frontendUrl}/portal/contracts/${contract.id}`;
                        await sendContractReminder(contract, publicUrl);
                        
                        // Log activity
                        await prisma.contractActivity.create({
                            data: {
                                contractId: contract.id,
                                type: 'REMINDER_SENT',
                                metadata: {
                                    sentAt: new Date(),
                                    diffDays
                                }
                            }
                        });
                        count++;
                    } catch (e) {
                        console.error(`Failed to send automated reminder for contract "${contract.title}"`, e);
                    }
                }
            }
            console.log(`[Scheduler] Sent ${count} automatic contract reminders.`);
            return count;
        } catch (error) {
            console.error('[Scheduler] Error processing contract reminders:', error);
            throw error;
        }
    }

    static async processTaskReminders() {
        try {
            console.log('[Scheduler] Processing task reminders...');
            let actions = 0;

            // 1. Fetch active reminder rules
            const rules = await prisma.automationRule.findMany({
                where: {
                    triggerType: 'TASK_REMINDER',
                    isActive: true
                }
            });

            if (rules.length === 0) return;

            const today = new Date();
            today.setHours(0, 0, 0, 0);

            for (const rule of rules) {
                const config = rule.triggerConfig as any;
                const daysBefore = config.daysBefore || 1;

                // Target date is today + daysBefore
                const targetDate = new Date(today.getTime());
                targetDate.setDate(targetDate.getDate() + daysBefore);

                const nextDay = new Date(targetDate.getTime());
                nextDay.setDate(nextDay.getDate() + 1);

                // Find tasks due on targetDate for this project
                const tasks = await prisma.task.findMany({
                    where: {
                        projectId: rule.projectId,
                        dueDate: {
                            gte: targetDate,
                            lt: nextDay
                        },
                        status: { notIn: ['done', 'completed', 'cancelled'] }
                    },
                    include: {
                        assignee: { select: { id: true, firstName: true, email: true } },
                        assignees: { include: { user: { select: { id: true, firstName: true, email: true } } } },
                        project: { select: { companyId: true, name: true, id: true } }
                    }
                });

                console.log(`[Scheduler] Rule "${rule.name}" found ${tasks.length} tasks due in ${daysBefore} days.`);

                for (const task of tasks) {
                    const allAssignees = [
                        ...(task.assignee ? [task.assignee] : []),
                        ...(task.assignees?.map((a: any) => a.user).filter(Boolean) || [])
                    ];
                    const uniqueAssignees = allAssignees.filter((a: any, i: number, arr: any[]) =>
                        arr.findIndex((x: any) => x.id === a.id) === i
                    );
                    for (const assignee of uniqueAssignees) {
                        await AutomationService.executeAction(rule, {
                            taskId: task.id,
                            projectId: task.projectId!,
                            taskTitle: task.title,
                            assigneeEmail: assignee.email || undefined,
                            assigneeName: assignee.firstName || 'User',
                            assigneeId: assignee.id || undefined,
                            companyId: task.project!.companyId,
                            newStatus: task.status,
                            daysRemaining: daysBefore,
                            dueDate: task.dueDate
                        } as any);
                        actions++;
                    }
                }
            }
            return actions;
        } catch (error) {
            console.error('[Scheduler] Error processing task reminders:', error);
            throw error;
        }
    }

    /**
     * Automatic reminders for tasks stuck in todo / in-progress with no updates.
     * Env: TASK_STUCK_REMINDER_DAYS (default 2). At most once per task per day via lastReminderAt.
     * Uses raw SQL to set lastReminderAt without bumping updatedAt.
     */
    static async processStuckTaskReminders() {
        try {
            const days = Math.max(1, parseInt(process.env.TASK_STUCK_REMINDER_DAYS || '2', 10) || 2);
            const now = new Date();
            const stuckBefore = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
            const remindedBefore = new Date(now.getTime() - 24 * 60 * 60 * 1000);

            console.log(`[Scheduler] Looking for stuck tasks (todo/in-progress workflow categories, updatedAt < ${stuckBefore.toISOString()}, days=${days})...`);

            const candidateTasks = await prisma.task.findMany({
                where: {
                    status: { notIn: ['done', 'completed'] },
                    updatedAt: { lt: stuckBefore },
                    OR: [
                        { lastReminderAt: null },
                        { lastReminderAt: { lt: remindedBefore } }
                    ],
                    AND: [
                        {
                            OR: [
                                { assignedToId: { not: null } },
                                { assignees: { some: {} } }
                            ]
                        }
                    ]
                },
                take: 200,
                include: {
                    assignee: { select: { id: true, firstName: true, lastName: true, email: true } },
                    assignees: {
                        include: {
                            user: { select: { id: true, firstName: true, lastName: true, email: true } }
                        }
                    },
                    project: { select: { id: true, name: true, companyId: true } },
                    creator: { select: { companyId: true } }
                }
            });

            const candidateProjectIds = Array.from(
                new Set(candidateTasks.map((t) => t.projectId).filter((pid): pid is string => Boolean(pid)))
            );
            const rawWorkflowStatuses =
                candidateProjectIds.length > 0 && prisma.projectStatus?.findMany
                    ? await prisma.projectStatus.findMany({
                          where: { projectId: { in: candidateProjectIds } },
                          select: { projectId: true, key: true, category: true },
                      })
                    : [];
            const statusCategoryMap = new Map<string, string>();
            if (Array.isArray(rawWorkflowStatuses)) {
                for (const row of rawWorkflowStatuses) {
                    statusCategoryMap.set(`${row.projectId}:${row.key}`, row.category);
                }
            }
            const tasks = candidateTasks.filter((t) => {
                if (t.projectId) {
                    const cat = statusCategoryMap.get(`${t.projectId}:${t.status}`);
                    if (cat) return cat === 'todo' || cat === 'in_progress';
                }
                return t.status === 'todo' || t.status === 'in-progress';
            });

            console.log(`[Scheduler] Found ${tasks.length} stuck tasks to remind.`);
            let notified = 0;

            for (const task of tasks) {
                const companyId = task.project?.companyId || task.creator?.companyId;
                if (!companyId) continue;

                const project = task.project || { id: null, name: 'No project', companyId };
                const daysStuck = Math.max(
                    days,
                    Math.floor((now.getTime() - new Date(task.updatedAt).getTime()) / (1000 * 60 * 60 * 24))
                );

                const allAssignees = [
                    ...(task.assignee ? [task.assignee] : []),
                    ...(task.assignees?.map((a: any) => a.user).filter(Boolean) || [])
                ];
                const uniqueAssignees = allAssignees.filter((a: any, i: number, arr: any[]) =>
                    a?.id && arr.findIndex((x: any) => x.id === a.id) === i
                );

                if (uniqueAssignees.length === 0) continue;

                const link = task.projectId
                    ? `/projects/${task.projectId}/tasks?taskId=${task.id}`
                    : `/tasks?taskId=${task.id}`;

                for (const assignee of uniqueAssignees) {
                    await NotificationService.createNotification({
                        companyId,
                        userId: assignee.id,
                        title: 'Stuck task reminder',
                        message: `Reminder: task "${task.title}" is still ${task.status} for ${daysStuck} days`,
                        type: 'task_reminder',
                        link
                    });

                    if (assignee.email) {
                        try {
                            await notifyStuckTaskReminder(
                                assignee.email,
                                task,
                                project,
                                daysStuck,
                                assignee.firstName
                            );
                        } catch (e) {
                            console.error(`[Scheduler] Failed stuck-task email for task ${task.id} → ${assignee.email}`, e);
                        }
                    }
                    notified++;
                }

                // Update lastReminderAt without bumping updatedAt (preserve stuck detection)
                await prisma.$executeRaw`
                    UPDATE "Task" SET "lastReminderAt" = ${now} WHERE id = ${task.id}
                `;
            }

            console.log(`[Scheduler] Sent ${notified} stuck-task reminders across ${tasks.length} tasks.`);
            return notified;
        } catch (error) {
            console.error('[Scheduler] Error processing stuck task reminders:', error);
            throw error;
        }
    }

    static async checkLeadFollowUps() {
        try {
            const now = new Date();
            const dueLeads = await prisma.lead.findMany({
                where: {
                    nextFollowUpAt: { lte: now },
                    status: { notIn: ['won', 'lost', 'converted'] },
                    assignedTo: { not: null }
                },
                include: {
                    assignedUser: true
                }
            });

            console.log(`[Scheduler] Found ${dueLeads.length} leads due for follow-ups.`);
            let alerted = 0;

            for (const lead of dueLeads) {
                if (lead.assignedUser && lead.assignedUser.email) {
                    const link = `/leads/${lead.id}`;
                    
                    // Check if alert notification was already created for this specific nextFollowUpAt
                    const existingAlert = await prisma.notification.findFirst({
                        where: {
                            userId: lead.assignedTo!,
                            type: 'LEAD_REMINDER',
                            link,
                            createdAt: { gte: lead.nextFollowUpAt! }
                        }
                    });

                    if (existingAlert) {
                        console.log(`[Scheduler] Alert already sent for lead "${lead.name}" (ID: ${lead.id}) for follow-up date ${lead.nextFollowUpAt}. Skipping.`);
                        continue;
                    }

                    console.log(`[Scheduler] Alerting ${lead.assignedUser.email} for Lead "${lead.name}" follow-up.`);
                    
                    await prisma.notification.create({
                        data: {
                            userId: lead.assignedTo!,
                            companyId: lead.companyId,
                            title: 'Lead Follow-up Due',
                            message: `The scheduled follow-up for lead "${lead.name}" (${lead.company || 'Private'}) is now due.`,
                            type: 'LEAD_REMINDER',
                            link,
                            isRead: false
                        }
                    });

                    const esc = (emailService as any).escapeHtml || ((v: unknown) => String(v ?? ''));
                    const getCompanyFn = (emailService as any).getCompanyName;
                    const companyName = typeof getCompanyFn === 'function' ? await getCompanyFn(lead.companyId) : 'Workspace';
                    const cardFn = (emailService as any).renderEmailDataCard;
                    const baseFn = (emailService as any).getBaseTemplate;
                    const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/$/, '');
                    const leadUrl = `${frontendUrl}/leads/${lead.id}`;
                    const followUpDate = lead.nextFollowUpAt
                        ? new Date(lead.nextFollowUpAt).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' })
                        : 'N/A';

                    const subject = `Lead Follow-up Reminder: ${lead.name} — ${companyName}`;
                    const innerContent = `
                        <p style="margin:0 0 12px 0;">Hello <strong>${esc(lead.assignedUser.firstName)}</strong>,</p>
                        <p style="margin:0 0 16px 0;">You have a scheduled follow-up due for the lead below.</p>
                        ${typeof cardFn === 'function'
                            ? cardFn('Lead Details', [
                                  { label: 'Lead Name', valueHtml: esc(lead.name) },
                                  { label: 'Organization', valueHtml: esc(lead.company || '—') },
                                  { label: 'Contact', valueHtml: esc(lead.email || lead.phone || '—') },
                                  { label: 'Next Follow-up', valueHtml: `<span style="color:#DC2626;font-weight:700;">${esc(followUpDate)}</span>` },
                              ], '#ECFDF5', '#065F46')
                            : `<p>Lead: ${esc(lead.name)} (${esc(lead.company || '—')}) — Due: ${esc(followUpDate)}</p>`}
                    `;
                    const html = typeof baseFn === 'function'
                        ? baseFn('Lead Follow-up Due', innerContent, companyName, 'View Lead', leadUrl, {
                              themeKey: 'crm',
                              heroLabel: 'CRM Reminder',
                              heroSub: lead.name,
                          })
                        : innerContent;

                    await sendEmail(lead.assignedUser.email, subject, html, [], undefined, undefined, undefined, true, lead.companyId, 'sales');
                    alerted++;
                }
            }
            return alerted;
        } catch (error) {
            console.error('[Scheduler] Error checking lead follow-ups:', error);
            throw error;
        }
    }

    static async expireQuotations() {
        try {
            const now = new Date();
            const expiredQuotes = await prisma.quotation.findMany({
                where: {
                    validUntil: { lte: now },
                    status: { in: ['draft', 'sent'] }
                }
            });

            console.log(`[Scheduler] Expiring ${expiredQuotes.length} quotations.`);

            for (const quote of expiredQuotes) {
                await prisma.$transaction(async (tx) => {
                    await tx.quotation.update({
                        where: { id: quote.id },
                        data: { status: 'expired' }
                    });

                    await tx.quotationActivity.create({
                        data: {
                            quotationId: quote.id,
                            type: 'EXPIRED',
                            metadata: {
                                reason: 'Validity period reached validUntil limit'
                            }
                        }
                    });
                });
            }
            return expiredQuotes.length;
        } catch (error) {
            console.error('[Scheduler] Error auto-expiring quotations:', error);
            throw error;
        }
    }
}
