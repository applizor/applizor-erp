import { Response } from 'express';
import Papa from 'papaparse';
import { AuthRequest } from '../middleware/auth';
import prisma from '../prisma/client';
import { PermissionService } from '../services/permission.service';
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { StorageService } from '../services/storage.service';
import { recordProjectActivity } from '../services/project-activity.service';
import { NotificationService } from '../services/notification.service';
import { userIsPlatformAdmin } from '../utils/role-validation';
import { DEFAULT_PROJECT_STATUSES } from '../utils/project-status';
import { escapeCsvFormula, withCsvBom } from '../utils/csv';
import { buildContentDisposition } from '../utils/http';

/**
 * P3b: unbounded lists ke liye additive `?limit` cap. Response shape array hi
 * rehta hai (koi pagination meta nahi) taaki backward-compatible rahe.
 */
function parseListLimit(raw: unknown, fallback: number, max: number): number {
    const parsed = parseInt(String(raw ?? ''), 10);
    if (!Number.isFinite(parsed) || parsed <= 0) return fallback;
    return Math.min(parsed, max);
}

function formatDateOnly(value?: Date | null): string {
    return value ? value.toISOString().slice(0, 10) : '';
}

// Phase A (T4a): project sub-resources ke liye shared guards.
// ProjectNote/Sprint/Epic/Milestone models me companyId nahi hota —
// Prisma extension inhe scope nahi karta, isliye har handler khud
// project ki company ownership verify karega.
export async function getProjectInCompany(projectId: string, companyId?: string | null) {
    if (!projectId || !companyId) return null;
    return prisma.project.findFirst({ where: { id: projectId, companyId } });
}

async function callerCanManageTeam(req: AuthRequest, projectId: string): Promise<boolean> {
    if (userIsPlatformAdmin(req.user)) return true;
    const scope: any = PermissionService.getPermissionScope(req.user, 'Project', 'update');
    if (scope?.all) return true;
    let employeeId: string | undefined = (req.user as any)?.employee?.id;
    if (!employeeId && req.user?.id) {
        const emp = await prisma.employee.findUnique({ where: { userId: req.user.id }, select: { id: true } });
        employeeId = emp?.id;
    }
    if (!employeeId) return false;
    const member = await prisma.projectMember.findFirst({ where: { projectId, employeeId } });
    return !!member && (member.canManageTeam || member.role === 'manager' || member.role === 'admin');
}

// PM-1: project update/delete par basic permission kaafi nahi. Scope `all` nahi to
// caller us project ka member (manager ya canManageTeam) hona chahiye.
export async function callerCanModifyProject(req: AuthRequest, projectId: string, action: 'update' | 'delete'): Promise<boolean> {
    if (userIsPlatformAdmin(req.user)) return true;
    const scope: any = PermissionService.getPermissionScope(req.user, 'Project', action);
    if (scope?.all) return true;
    let employeeId: string | undefined = (req.user as any)?.employee?.id;
    if (!employeeId && req.user?.id) {
        const emp = await prisma.employee.findUnique({ where: { userId: req.user.id }, select: { id: true } });
        employeeId = emp?.id;
    }
    if (!employeeId) return false;
    const member = await prisma.projectMember.findFirst({ where: { projectId, employeeId } });
    return !!member && (member.canManageTeam || member.role === 'manager' || member.role === 'admin');
}

export async function callerCanReadProject(req: AuthRequest, projectId: string): Promise<boolean> {
    if (userIsPlatformAdmin(req.user)) return true;
    const scope: any = PermissionService.getPermissionScope(req.user, 'Project', 'read');
    if (scope?.all) return true;
    if (!scope?.owned && !scope?.added) return false;
    let employeeId: string | undefined = (req.user as any)?.employee?.id;
    if (!employeeId && req.user?.id) {
        const emp = await prisma.employee.findUnique({ where: { userId: req.user.id }, select: { id: true } });
        employeeId = emp?.id;
    }
    if (!employeeId) return false;
    const member = await prisma.projectMember.findFirst({ where: { projectId, employeeId }, select: { id: true } });
    return Boolean(member);
}

export const createProject = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Project', 'create')) {
            return res.status(403).json({ error: 'Access denied: No create rights for Project' });
        }

        const { companyId, id: userId } = req.user!;
        const {
            name, description, clientId, status,
            startDate, endDate, budget, isBillable,
            tags, priority, currency,
            type, portalConfig, // New fields
            gitRepoUrl, systemPath, gitBranch
        } = req.body;

        // Check if creator has an employee record
        const employee = await prisma.employee.findUnique({ where: { userId } });

        // PM-1: clientId caller company ka hona chahiye (cross-tenant link band).
        if (clientId) {
            const client = await prisma.client.findFirst({
                where: { id: clientId, companyId },
                select: { id: true }
            });
            if (!client) {
                return res.status(400).json({ error: 'Invalid client' });
            }
        }

        const projectData: any = {
            companyId,
            name,
            description,
            clientId,
            status: status || 'planning',
            startDate: startDate ? new Date(startDate) : null,
            endDate: endDate ? new Date(endDate) : null,
            budget,
            currency: currency || 'INR',
            isBillable: isBillable ?? true,
            tags: tags || [],
            priority: priority || 'medium',
            gitRepoUrl,
            systemPath,
            gitBranch: gitBranch || 'main',
            settings: type === 'news_cms' ? { type: 'news_cms' } : undefined
        };

        // Only add as member if employee record exists
        if (employee) {
            projectData.members = {
                create: {
                    employeeId: employee.id,
                    role: 'manager'
                }
            };
        }

        // Project + default workflow ek transaction me (workflow ke bina project adhura na rahe).
        const project = await prisma.$transaction(async (tx) => {
            const created = await tx.project.create({
                data: projectData
            });

            // Custom workflow: har naye project ke liye default statuses seed.
            // (Migration purane projects ka backfill karti hai.)
            await tx.projectStatus.createMany({
                data: DEFAULT_PROJECT_STATUSES.map((status) => ({ projectId: created.id, ...status })),
            });

            return created;
        });

        // --- Subscription & Billing Logic for News Projects ---
        if (type === 'news_cms' && portalConfig) {
            if (clientId) {
                const { InvoiceService } = await import('../services/invoice.service');
                const planCode = portalConfig.plan || 'basic_monthly';

                const subscriptionPlan = await prisma.subscriptionPlan.findFirst({
                    where: {
                        companyId,
                        code: planCode
                    }
                });

                if (subscriptionPlan && Number(subscriptionPlan.price) > 0) {
                    await InvoiceService.createInvoice({
                        companyId,
                        clientId,
                        invoiceDate: new Date(),
                        dueDate: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000),
                        items: [{
                            description: `Subscription - ${subscriptionPlan.name} Plan`,
                            quantity: 1,
                            rate: Number(subscriptionPlan.price),
                            taxRateIds: [],
                            discount: 0
                        }],
                        currency: currency || subscriptionPlan.currency || 'INR',
                        type: 'invoice',
                        isRecurring: true,
                        recurringInterval: subscriptionPlan.interval,
                        recurringStartDate: new Date(),
                        notes: 'Subscription for project.',
                        subscriptionDetails: {
                            planId: subscriptionPlan.id,
                            name: `Subscription - ${subscriptionPlan.name} `
                        }
                    });
                }
            }
        }

        res.status(201).json(project);
    } catch (error: any) {
        console.error('Create Project Error:', error);
        res.status(500).json({ error: 'Failed to create project' });
    }
};

export const getProjects = async (req: AuthRequest, res: Response) => {
    try {
        const { companyId } = req.user!;

        if (!PermissionService.hasBasicPermission(req.user, 'Project', 'read')) {
            return res.status(403).json({ error: 'Access denied: No read rights for Project' });
        }

        const { status, clientId, q, includeArchived } = req.query;

        // 1. Determine Scope
        const scope = PermissionService.getPermissionScope(req.user, 'Project', 'read');

        const where: any = { companyId };

        // P3a item 5: soft-archived projects default me hidden, ?includeArchived=true par sab.
        if (includeArchived !== 'true') where.archivedAt = null;

        // 2. Apply Scope Filter
        if (!scope.all) {
            // "Owned" and "Added" in Project context means "Is a Member"
            // We need the Employee ID for this check
            const employee = await prisma.employee.findUnique({
                where: { userId: req.user!.id }
            });

            if (employee) {
                where.members = {
                    some: {
                        employeeId: employee.id
                    }
                };
            } else {
                return res.json([]);
            }
        }

        if (status && status !== 'null' && status !== 'undefined') where.status = status;
        if (clientId) where.clientId = clientId;

        // Search Filter (if 'q' is provided)
        if (q) {
            where.OR = [
                { name: { contains: String(q), mode: 'insensitive' } },
                { description: { contains: String(q), mode: 'insensitive' } }
            ];
        }

        const projects = await prisma.project.findMany({
            where,
            include: {
                client: { select: { name: true, companyName: true } },
                _count: {
                    select: { tasks: true, members: true }
                }
            },
            orderBy: { updatedAt: 'desc' }
        });

        // Non-all scope (mere members) ko money fields list me mat dikhao —
        // detail endpoint per-project canViewBudget se mask karta hai.
        const visibleProjects = scope.all
            ? projects
            : projects.map((p: any) => ({ ...p, budget: 0, actualRevenue: 0, actualExpenses: 0 }));
        res.json(visibleProjects);
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to fetch projects' });
    }
};

// --- 2. Get Project by ID (Standard Detail View) ---
// PM-4: sirf in invoice statuses ka revenue project financials me ginta hai
// (draft/cancelled kabhi nahi).
const INVOICE_REVENUE_STATUSES = ['sent', 'paid', 'partial', 'overdue'];

/**
 * PM-4: approved timesheet hours x employee.hourlyRate.
 * `Expense` model me projectId nahi hota, isliye project expenses ka yehi
 * reliable source hai. Money integer paise me calculate hota hai (float drift band).
 */
async function getApprovedTimesheetCost(projectId: string, companyId: string): Promise<number> {
    const groups = await prisma.timesheet.groupBy({
        by: ['employeeId'],
        where: { projectId, status: 'approved' },
        _sum: { hours: true },
    });
    if (groups.length === 0) return 0;

    const employees = await prisma.employee.findMany({
        where: { id: { in: groups.map(g => g.employeeId) }, companyId },
        select: { id: true, hourlyRate: true },
    });
    const rateById = new Map(employees.map(e => [e.id, e.hourlyRate]));

    const costPaise = groups.reduce((sum, group) => {
        const hours100 = Math.round(Number(group._sum?.hours || 0) * 100);
        const rate100 = Math.round(Number(rateById.get(group.employeeId) ?? 0) * 100);
        return sum + Math.round((hours100 * rate100) / 100);
    }, 0);

    return costPaise / 100;
}

export const getProjectById = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user!;

        // 1. Fetch Project with Members & Stats relations
        const project = await prisma.project.findFirst({
            where: { id, companyId: req.user!.companyId },
            include: {
                client: { select: { companyName: true, name: true } }, // Use name instead of contactPerson
                members: {
                    include: {
                        employee: {
                            select: {
                                id: true,
                                firstName: true,
                                lastName: true,
                                userId: true,
                                // designation removed
                                position: { select: { title: true } }
                            }
                        }
                    }
                },
                milestones: {
                    orderBy: { dueDate: 'asc' }
                },
                _count: { select: { tasks: true } }
            }
        });

        if (!project) return res.status(404).json({ error: 'Project not found' });

        // 2. Permission Check (Granular)
        const isSuperAdmin = user.roles.some((r: any) => r.role.name === 'Admin' || r.role.name === 'Super Admin');

        // Default: Hidden
        let canViewBudget = isSuperAdmin;
        let canManageTasks = isSuperAdmin;
        let canManageTeam = isSuperAdmin;

        if (!isSuperAdmin) {
            // Find if this User is linked to any Employee in the project
            const userEmployee = await prisma.employee.findFirst({ where: { userId: user.id } });

            let isMember = false;
            const projectAny = project as any;

            if (userEmployee) {
                const memberRecord = projectAny.members.find((m: any) => m.employeeId === userEmployee.id);
                if (memberRecord) {
                    isMember = true;
                    const role = memberRecord.role; // e.g., 'manager', 'lead', 'member', 'viewer'
                    const projectPermissions = projectAny.settings?.permissions?.[role];

                    if (projectPermissions) {
                        // Deriving permissions from the matrix
                        canViewBudget = !!projectPermissions.financials?.view;
                        canManageTasks = !!(projectPermissions.tasks?.create || projectPermissions.tasks?.edit || projectPermissions.tasks?.delete);
                        canManageTeam = !!projectPermissions.settings?.edit;
                    } else {
                        // Fallback to legacy flags if matrix not defined
                        canViewBudget = memberRecord.canViewBudget;
                        canManageTasks = memberRecord.canManageTasks;
                        canManageTeam = memberRecord.canManageTeam;
                    }
                }
            }

            if (!isMember) {
                if (!PermissionService.hasBasicPermission(user, 'Project', 'read')) {
                    return res.status(403).json({ error: 'Access denied' });
                }
                canViewBudget = false;
                canManageTasks = false;
                canManageTeam = false;
            }
        }

        // 3. Bounded aggregates (pehle poore invoices/timesheets/milestone-tasks memory me load hote the)
        const [invoiceAggregate, timesheetAggregate, milestoneTaskGroups, recentInvoices, timesheetCost, estimateAggregate] = await Promise.all([
            canViewBudget
                ? prisma.invoice.aggregate({
                    where: { projectId: id, status: { in: INVOICE_REVENUE_STATUSES } },
                    _sum: { total: true, paidAmount: true, subtotal: true, tax: true }
                })
                : Promise.resolve(null as any),
            prisma.timesheet.aggregate({
                where: { projectId: id, status: 'approved' },
                _sum: { hours: true }
            }),
            prisma.task.groupBy({
                by: ['milestoneId'],
                where: { projectId: id, milestoneId: { not: null } },
                _count: { id: true }
            }),
            prisma.invoice.findMany({
                where: { projectId: id },
                select: { id: true, invoiceNumber: true, invoiceDate: true, total: true, paidAmount: true, status: true, subtotal: true, tax: true },
                orderBy: { invoiceDate: 'desc' },
                take: 5
            }),
            canViewBudget
                ? getApprovedTimesheetCost(id, req.user!.companyId)
                : Promise.resolve(0),
            // P3a item 2: estimated hours total (aggregate, poore tasks load nahi).
            prisma.task.aggregate({
                where: { projectId: id },
                _sum: { estimateHours: true }
            })
        ]);

        // 4. Financial Calculations (Masked if needed)
        // Explicit cast for TS to recognize included relations
        const p = project as any;

        let financials: any = {};

        if (canViewBudget) {
            const budget = Number(p.budget) || 0;

            // Revenue/paid/tax aggregates se (poori invoice list load nahi hoti)
            const revenue = Number(invoiceAggregate?._sum?.total) || 0;
            const baseAmount = Number(invoiceAggregate?._sum?.subtotal) || 0;
            const taxAmount = Number(invoiceAggregate?._sum?.tax) || 0;
            const paidAmount = Number(invoiceAggregate?._sum?.paidAmount) || 0;
            const outstanding = revenue - paidAmount;

            const expenses = timesheetCost;
            const netProfit = baseAmount - expenses; // Profit is usually calculated on base amount
            const margin = baseAmount > 0 ? (netProfit / baseAmount) * 100 : 0;

            // Remaining Budget = Total Budget - Invoiced Base Amount
            const remainingBudget = budget - baseAmount;

            // Get recent transactions (last 5 invoices, pehle se sorted + bounded)
            const recentTransactions = (recentInvoices || []).map((inv: any) => ({
                id: inv.id,
                type: 'invoice',
                number: inv.invoiceNumber,
                date: inv.invoiceDate,
                amount: Number(inv.total),
                status: inv.status
            }));

            financials = {
                budget,
                revenue,
                baseAmount,
                taxAmount,
                paidAmount,
                outstanding,
                expenses,
                expensesBreakdown: { timesheetCost },
                netProfit,
                margin: Math.round(margin * 100) / 100,
                remainingBudget,
                recentTransactions
            };
        } else {
            financials = {
                budget: 0,
                revenue: 0,
                baseAmount: 0,
                taxAmount: 0,
                expenses: 0,
                expensesBreakdown: { timesheetCost: 0 },
                netProfit: 0,
                margin: 0,
                remainingBudget: 0,
                masked: true // Frontend can show "Restricted"
            };
        }

        // 4. Advanced Analytics (Task Distribution) - using efficient aggregations
        const totalTasks = p._count?.tasks || 0;

        const [statusGroups, priorityGroups, assigneeGroups, unassignedCount] = await Promise.all([
            prisma.task.groupBy({ by: ['status'], where: { projectId: id }, _count: { id: true } }),
            prisma.task.groupBy({ by: ['priority'], where: { projectId: id }, _count: { id: true } }),
            prisma.taskAssignee.groupBy({
                by: ['userId'],
                where: { task: { projectId: id } },
                _count: { taskId: true }
            }),
            prisma.task.count({
                where: { projectId: id, assignees: { none: {} } }
            })
        ]);

        const assigneeUserIds = assigneeGroups.map((g) => g.userId).filter(Boolean) as string[];
        const assigneeUsers = assigneeUserIds.length > 0
            ? await prisma.user.findMany({
                where: { id: { in: assigneeUserIds } },
                select: { id: true, firstName: true, lastName: true }
            })
            : [];
        const assigneeNameMap = new Map(
            assigneeUsers.map((u) => [u.id, `${u.firstName} ${u.lastName}`.trim() || 'Unknown'])
        );

        const statusDistribution: Record<string, number> = {};
        statusGroups.forEach(s => { statusDistribution[s.status] = s._count.id; });

        const priorityDistribution: Record<string, number> = {};
        priorityGroups.forEach(p => { priorityDistribution[p.priority] = p._count.id; });

        const assigneeDistribution: Record<string, number> = {};
        assigneeGroups.forEach((g) => {
            const name = assigneeNameMap.get(g.userId) || 'Unknown';
            assigneeDistribution[name] = (assigneeDistribution[name] || 0) + g._count.taskId;
        });
        if (unassignedCount > 0) {
            assigneeDistribution['Unassigned'] = unassignedCount;
        }

        const rawStatuses = prisma.projectStatus?.findMany
            ? await prisma.projectStatus.findMany({
                  where: { projectId: id },
                  orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
                  select: {
                      id: true,
                      key: true,
                      name: true,
                      category: true,
                      color: true,
                      order: true,
                      isDefault: true,
                      portalVisible: true,
                  },
              })
            : [];
        const projectStatuses = Array.isArray(rawStatuses) ? rawStatuses : [];
        const doneStatusKeys = new Set<string>([
            'done',
            'completed',
            ...projectStatuses.filter((s: any) => s.category === 'done').map((s: any) => s.key),
        ]);

        // 5. Recent Activity Feed (ProjectActivity trail se recent 15)
        const activityFeed = await prisma.projectActivity.findMany({
            where: { projectId: id },
            orderBy: { createdAt: 'desc' },
            take: 15
        });

        // 6. Efficiency Metrics & Health
        const completedTasks = Object.entries(statusDistribution).reduce(
            (sum, [key, count]) => (doneStatusKeys.has(key) ? sum + count : sum),
            0
        );
        const taskCompletionRate = totalTasks > 0 ? (completedTasks / totalTasks) * 100 : 0;
        const totalLoggedHours = Number(timesheetAggregate?._sum?.hours) || 0;

        let efficiencyStatus = 'optimal';
        const safeBudget = Number(p.budget) || 10000;
        if (taskCompletionRate < 50 && totalLoggedHours > (safeBudget / 100)) efficiencyStatus = 'at-risk';

        // Milestone task counts groupBy se (har milestone ke saare tasks load nahi hote)
        const milestoneTaskCounts = new Map<string, number>();
        milestoneTaskGroups.forEach((g: any) => {
            if (g.milestoneId) milestoneTaskCounts.set(g.milestoneId, g._count.id);
        });
        const milestonesWithCounts = (p.milestones || []).map((m: any) => ({
            ...m,
            taskCount: milestoneTaskCounts.get(m.id) || 0
        }));

        // 7. Critical Path
        const futureMilestones = milestonesWithCounts.filter((m: any) => m.status !== 'completed' && m.dueDate && new Date(m.dueDate) >= new Date());
        const nextMilestone = futureMilestones.length > 0 ? futureMilestones[0] : null;

        const safeInvoices = canViewBudget
            ? (recentInvoices || [])
            : (recentInvoices || []).map((inv: any) => ({ ...inv, total: 0, subtotal: 0, tax: 0, paidAmount: 0 }));
        const safeMilestones = canViewBudget
            ? milestonesWithCounts
            : milestonesWithCounts.map((m: any) => ({ ...m, amount: 0 }));
        res.json({
            ...p,
            invoices: safeInvoices,
            milestones: safeMilestones,
            budget: canViewBudget ? p.budget : 0,
            actualRevenue: canViewBudget ? p.actualRevenue : 0,
            // Purana stale `Project.actualExpenses` column misleading tha; ab
            // derived timesheet cost hi source of truth hai.
            actualExpenses: canViewBudget ? timesheetCost : 0,
            stats: {
                financials,
                efficiency: {
                    totalTasks,
                    completedTasks,
                    completionRate: Math.round(taskCompletionRate),
                    totalLoggedHours: Math.round(totalLoggedHours * 100) / 100,
                    loggedHours: Math.round(totalLoggedHours * 100) / 100,
                    estimatedHours: Math.round((Number(estimateAggregate?._sum?.estimateHours) || 0) * 100) / 100,
                    status: efficiencyStatus,
                    statusDistribution,
                    priorityDistribution,
                    assigneeDistribution
                },
                criticalPath: {
                    nextMilestone
                }
            },
            activityFeed,
            statuses: projectStatuses,
            permissions: { canViewBudget, canManageTasks, canManageTeam }
        });

    } catch (error: any) {
        console.error("Get Project Details Error:", error);
        res.status(500).json({ error: 'Failed to fetch project details' });
    }
};

/**
 * GET /api/projects/:id/activity?page&limit
 * Project activity trail (ProjectActivity), newest first, paginated.
 */
export const getProjectActivity = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const project = await getProjectInCompany(id, req.user!.companyId);
        if (!project) return res.status(404).json({ error: 'Project not found' });

        const parsedPage = parseInt(String(req.query.page ?? ''), 10);
        const parsedLimit = parseInt(String(req.query.limit ?? ''), 10);
        const page = Number.isFinite(parsedPage) && parsedPage > 0 ? parsedPage : 1;
        const limit = Number.isFinite(parsedLimit) && parsedLimit > 0 ? Math.min(parsedLimit, 100) : 20;

        const where = { projectId: id };
        const [activities, total] = await Promise.all([
            prisma.projectActivity.findMany({
                where,
                orderBy: { createdAt: 'desc' },
                skip: (page - 1) * limit,
                take: limit,
            }),
            prisma.projectActivity.count({ where }),
        ]);

        res.json({ activities, total, pages: Math.ceil(total / limit) });
    } catch (error) {
        console.error('Get Project Activity Error:', error);
        res.status(500).json({ error: 'Failed to fetch project activity' });
    }
};

export const updateProject = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Project', 'update')) {
            return res.status(403).json({ error: 'Access denied: No update rights for Project' });
        }
        const { id } = req.params;
        const {
            name, description, status,
            startDate, endDate, budget, isBillable,
            tags, priority, currency, settings,
            gitRepoUrl, systemPath, gitBranch
        } = req.body;

        const data: any = {};
        if (name !== undefined) data.name = name;
        if (description !== undefined) data.description = description;
        if (status !== undefined) data.status = status;
        if (budget !== undefined) data.budget = Number(budget);
        if (isBillable !== undefined) data.isBillable = isBillable;
        if (tags !== undefined) data.tags = tags;
        if (priority !== undefined) data.priority = priority;
        if (currency !== undefined) data.currency = currency;
        if (settings !== undefined) data.settings = settings;
        if (gitRepoUrl !== undefined) data.gitRepoUrl = gitRepoUrl;
        if (systemPath !== undefined) data.systemPath = systemPath;
        if (gitBranch !== undefined) data.gitBranch = gitBranch;

        // Correctly parse dates to Avoid Prisma 'premature end of input' or validation errors
        if (startDate !== undefined) {
            data.startDate = (startDate && startDate.trim() !== "") ? new Date(startDate) : null;
        }
        if (endDate !== undefined) {
            data.endDate = (endDate && endDate.trim() !== "") ? new Date(endDate) : null;
        }

        const existing = await prisma.project.findFirst({
            where: { id, companyId: req.user!.companyId }
        });
        if (!existing) return res.status(404).json({ error: 'Project not found' });

        // PM-1: scope/membership guard (owned-scope user koi bhi project edit nahi kar sakta).
        if (!(await callerCanModifyProject(req, id, 'update'))) {
            return res.status(403).json({ error: 'Access denied: You are not a manager of this project' });
        }

        const project = await prisma.project.update({
            where: { id },
            data
        });
        if (settings !== undefined) {
            NotificationService.emitPortalProjectUpdate?.(id, 'PROJECT_UPDATED', { projectId: id });
        }
        res.json(project);
    } catch (error: any) {
        console.error("Update Project Error:", error);
        res.status(500).json({ error: 'Failed to update project' });
    }
};

/** P3a item 5: PATCH /api/projects/:id/archive {archived: boolean} */
export const archiveProject = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { archived } = req.body || {};
        if (typeof archived !== 'boolean') {
            return res.status(400).json({ error: 'archived must be a boolean' });
        }

        const existing = await getProjectInCompany(id, req.user!.companyId);
        if (!existing) return res.status(404).json({ error: 'Project not found' });

        if (!(await callerCanModifyProject(req, id, 'update'))) {
            return res.status(403).json({ error: 'Access denied: You are not a manager of this project' });
        }

        const project = await prisma.project.update({
            where: { id },
            data: { archivedAt: archived ? new Date() : null },
        });
        res.json(project);
    } catch (error: any) {
        console.error('Archive Project Error:', error);
        res.status(500).json({ error: 'Failed to archive project' });
    }
};

export const deleteProject = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Project', 'delete')) {
            return res.status(403).json({ error: 'Access denied: No delete rights for Project' });
        }
        const { id } = req.params;
        const existing = await prisma.project.findFirst({
            where: { id, companyId: req.user!.companyId }
        });
        if (!existing) return res.status(404).json({ error: 'Project not found' });

        // PM-1: delete par bhi scope/membership guard.
        if (!(await callerCanModifyProject(req, id, 'delete'))) {
            return res.status(403).json({ error: 'Access denied: You are not a manager of this project' });
        }

        await prisma.project.delete({ where: { id } });
        res.json({ message: 'Project deleted' });
    } catch (error: any) {
        res.status(500).json({ error: 'Failed to delete project' });
    }
};

// --- Sub-Resources ---

export const addProjectMember = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { employeeId, teamId, role } = req.body;

        const project = await prisma.project.findFirst({
            where: { id, companyId: req.user!.companyId }
        });
        if (!project) return res.status(404).json({ error: 'Project not found' });

        if (!(await callerCanManageTeam(req, id))) {
            return res.status(403).json({ error: 'Access denied: Only project managers can manage team members' });
        }

        if (employeeId) {
            const emp = await prisma.employee.findFirst({ where: { id: employeeId, companyId: req.user!.companyId } });
            if (!emp) return res.status(400).json({ error: 'Invalid employee' });
            // SINGLE MEMBER ADD
            const member = await prisma.projectMember.create({
                data: {
                    projectId: id,
                    employeeId,
                    role: role || 'member'
                }
            });
            // Real-time Update
            const { NotificationService } = await import('../services/notification.service');
            NotificationService.emitProjectUpdate(id, 'MEMBER_ADDED', member, req.user!.companyId);
            recordProjectActivity(id, {
                userId: req.user!.id,
                type: 'member_added',
                message: 'Member added to project',
                metadata: { memberId: member.id, employeeId },
            });
            return res.status(201).json(member);
        }

        if (teamId) {
            const team = await prisma.employeeTeam.findFirst({ where: { id: String(teamId), companyId: req.user!.companyId } });
            if (!team) return res.status(400).json({ error: 'Invalid team' });
            // BULK TEAM ADD — add every member of the team to the project
            const teamMembers = await prisma.employeeTeamMember.findMany({
                where: { teamId: String(teamId) }
            });

            if (teamMembers.length === 0) {
                return res.status(400).json({ error: 'Team has no members to add.' });
            }

            const dataToCreate = teamMembers.map(tm => ({
                projectId: id,
                employeeId: tm.employeeId,
                role: role || 'member'
            }));

            const result = await prisma.projectMember.createMany({
                data: dataToCreate,
                skipDuplicates: true
            });

            // Real-time Update
            const { NotificationService } = await import('../services/notification.service');
            NotificationService.emitProjectUpdate(id, 'MEMBER_ADDED', {
                count: result.count,
                employeeIds: dataToCreate.map(d => d.employeeId)
            }, req.user!.companyId);

            recordProjectActivity(id, {
                userId: req.user!.id,
                type: 'member_added',
                message: `${result.count} team member(s) added to project`,
                metadata: { count: result.count, employeeIds: dataToCreate.map(d => d.employeeId), teamId: String(teamId) },
            });

            return res.status(201).json({
                message: `${result.count} members added to the project.`,
                count: result.count
            });
        }

        return res.status(400).json({ error: 'Either employeeId or teamId must be provided.' });
    } catch (error: any) {
        console.error('Add project member error:', error);
        if (error.code === 'P2002') {
            return res.status(409).json({ error: 'Member already exists in this project.' });
        }
        res.status(500).json({ error: 'Failed to add member(s) to project.' });
    }
};

export const removeProjectMember = async (req: AuthRequest, res: Response) => {
    try {
        const { id, memberId } = req.params;
        const project = await getProjectInCompany(id, req.user!.companyId);
        if (!project) return res.status(404).json({ error: 'Project not found' });
        const member = await prisma.projectMember.findFirst({ where: { id: memberId, projectId: id } });
        if (!member) return res.status(404).json({ error: 'Member not found' });
        if (!(await callerCanManageTeam(req, id))) {
            return res.status(403).json({ error: 'Access denied: Only project managers can manage team members' });
        }
        const emp = await prisma.employee.findUnique({ where: { id: member.employeeId }, select: { userId: true } });
        await prisma.$transaction(async (tx) => {
            await tx.projectMember.delete({ where: { id: memberId } });
            if (emp?.userId) {
                await tx.apiCollectionAccess.deleteMany({
                    where: { userId: emp.userId, collection: { projectId: id } },
                });
                await tx.apiFolderAccess.deleteMany({
                    where: { userId: emp.userId, folder: { collection: { projectId: id } } },
                });
                await tx.apiDocAccess.deleteMany({
                    where: { userId: emp.userId, doc: { projectId: id } },
                });
                await tx.apiWorkspacePermission.deleteMany({
                    where: { projectId: id, userId: emp.userId },
                });
            }
        });

        // Real-time Update
        const { NotificationService } = await import('../services/notification.service');
        NotificationService.emitProjectUpdate(id, 'MEMBER_REMOVED', { id: memberId, employeeId: member.employeeId }, req.user!.companyId);

        recordProjectActivity(id, {
            userId: req.user!.id,
            type: 'member_removed',
            message: 'Member removed from project',
            metadata: { memberId, employeeId: member.employeeId },
        });

        res.json({ message: 'Member removed' });
    } catch (error) {
        res.status(500).json({ error: 'Failed to remove member' });
    }
};

// --- Client Team Members (portal identities on a project) ---

const CLIENT_MEMBER_ROLES = ['manager', 'member', 'viewer'];
const CLIENT_MEMBER_FLAGS = [
    'canManageTasks',
    'canReviewMilestones',
    'canUploadDocuments',
    'canComment',
    'canViewBudget',
] as const;

function parseClientMemberFlags(body: any): { data: Record<string, boolean>; error?: string } {
    const data: Record<string, boolean> = {};
    for (const flag of CLIENT_MEMBER_FLAGS) {
        const value = body?.[flag];
        if (value === undefined) continue;
        if (typeof value !== 'boolean') return { data, error: `${flag} must be a boolean` };
        data[flag] = value;
    }
    return { data };
}

export const getProjectClientMembers = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const project = await getProjectInCompany(id, req.user!.companyId);
        if (!project) return res.status(404).json({ error: 'Project not found' });

        const members = await prisma.projectClientMember.findMany({
            where: { projectId: id },
            include: { clientTeamMember: { select: { id: true, name: true, email: true, status: true } } },
            orderBy: { joinedAt: 'desc' }
        });
        res.json(members);
    } catch (error) {
        console.error('Get project client members error:', error);
        res.status(500).json({ error: 'Failed to get client team members' });
    }
};

export const addProjectClientMember = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { clientTeamMemberId, role } = req.body || {};

        const project = await getProjectInCompany(id, req.user!.companyId);
        if (!project) return res.status(404).json({ error: 'Project not found' });

        if (!(await callerCanManageTeam(req, id))) {
            return res.status(403).json({ error: 'Access denied: Only project managers can manage team members' });
        }

        if (!clientTeamMemberId || typeof clientTeamMemberId !== 'string') {
            return res.status(400).json({ error: 'clientTeamMemberId is required' });
        }
        if (role !== undefined && !CLIENT_MEMBER_ROLES.includes(role)) {
            return res.status(400).json({ error: 'Invalid role' });
        }
        if (!project.clientId) {
            return res.status(400).json({ error: 'Project has no client to attach team members to' });
        }

        // Member usi client ka hona chahiye jiska ye project hai (warna cross-client leak).
        const member = await prisma.clientTeamMember.findFirst({
            where: {
                id: clientTeamMemberId,
                companyId: req.user!.companyId,
                clientId: project.clientId,
            }
        });
        if (!member) {
            return res.status(400).json({ error: "Client team member does not belong to this project's client" });
        }
        if (member.status === 'disabled') {
            return res.status(400).json({ error: 'Disabled client team members cannot be added to a project.' });
        }

        const { data: flags, error: flagError } = parseClientMemberFlags(req.body);
        if (flagError) return res.status(400).json({ error: flagError });

        const created = await prisma.projectClientMember.create({
            data: {
                projectId: id,
                clientTeamMemberId,
                role: role || 'member',
                ...flags,
            }
        });
        try {
            const { getIO } = await import('../socket');
            getIO().to(`client_member:${clientTeamMemberId}`).emit('PORTAL_PERMISSIONS_UPDATED', { projectId: id });
            if (member.status === 'active') {
                const { NotificationService } = await import('../services/notification.service');
                await NotificationService.createNotification({
                    companyId: req.user!.companyId,
                    clientTeamMemberId,
                    title: 'Project access granted',
                    message: `You were added to "${project.name}" as ${created.role}.`,
                    type: 'info',
                    link: `/portal/projects/${id}`,
                });
            }
        } catch {
            // Non-blocking in tests
        }
        res.status(201).json(created);
    } catch (error: any) {
        console.error('Add project client member error:', error);
        if (error?.code === 'P2002') {
            return res.status(409).json({ error: 'Member already exists in this project.' });
        }
        res.status(500).json({ error: 'Failed to add client team member to project.' });
    }
};

export const updateProjectClientMember = async (req: AuthRequest, res: Response) => {
    try {
        const { id, memberId } = req.params;
        const { role } = req.body || {};

        const project = await getProjectInCompany(id, req.user!.companyId);
        if (!project) return res.status(404).json({ error: 'Project not found' });

        if (!(await callerCanManageTeam(req, id))) {
            return res.status(403).json({ error: 'Access denied: Only project managers can manage team members' });
        }

        const existing = await prisma.projectClientMember.findFirst({ where: { id: memberId, projectId: id } });
        if (!existing) return res.status(404).json({ error: 'Client team member not found' });

        const data: any = {};
        if (role !== undefined) {
            if (!CLIENT_MEMBER_ROLES.includes(role)) {
                return res.status(400).json({ error: 'Invalid role' });
            }
            data.role = role;
        }
        const { data: flags, error: flagError } = parseClientMemberFlags(req.body);
        if (flagError) return res.status(400).json({ error: flagError });
        Object.assign(data, flags);

        if (Object.keys(data).length === 0) {
            return res.status(400).json({ error: 'No fields to update' });
        }

        const updated = await prisma.projectClientMember.update({
            where: { id: memberId },
            data,
        });
        try {
            const { getIO } = await import('../socket');
            getIO().to(`client_member:${existing.clientTeamMemberId}`).emit('PORTAL_PERMISSIONS_UPDATED', { projectId: id });
            const { NotificationService } = await import('../services/notification.service');
            await NotificationService.createNotification({
                companyId: req.user!.companyId,
                clientTeamMemberId: existing.clientTeamMemberId,
                title: 'Project permissions updated',
                message: `Your access in "${project.name}" was updated (${updated.role}).`,
                type: 'info',
                link: `/portal/projects/${id}`,
            });
        } catch {
            // Non-blocking in tests
        }
        res.json(updated);
    } catch (error) {
        console.error('Update project client member error:', error);
        res.status(500).json({ error: 'Failed to update client team member' });
    }
};

export const removeProjectClientMember = async (req: AuthRequest, res: Response) => {
    try {
        const { id, memberId } = req.params;

        const project = await getProjectInCompany(id, req.user!.companyId);
        if (!project) return res.status(404).json({ error: 'Project not found' });

        if (!(await callerCanManageTeam(req, id))) {
            return res.status(403).json({ error: 'Access denied: Only project managers can manage team members' });
        }

        const existing = await prisma.projectClientMember.findFirst({ where: { id: memberId, projectId: id } });
        if (!existing) return res.status(404).json({ error: 'Client team member not found' });

        await prisma.$transaction(async (tx) => {
            await tx.projectClientMember.delete({ where: { id: memberId } });
            await tx.apiCollectionAccess.deleteMany({
                where: { clientTeamMemberId: existing.clientTeamMemberId, collection: { projectId: id } },
            });
            await tx.apiFolderAccess.deleteMany({
                where: { clientTeamMemberId: existing.clientTeamMemberId, folder: { collection: { projectId: id } } },
            });
            await tx.apiDocAccess.deleteMany({
                where: { clientTeamMemberId: existing.clientTeamMemberId, doc: { projectId: id } },
            });
            await tx.apiWorkspacePermission.deleteMany({
                where: { projectId: id, clientTeamMemberId: existing.clientTeamMemberId },
            });
        });
        try {
            const { getIO } = await import('../socket');
            getIO().to(`client_member:${existing.clientTeamMemberId}`).emit('PORTAL_PERMISSIONS_UPDATED', { projectId: id, removed: true });
        } catch {
            // ignore in tests
        }
        res.json({ message: 'Client team member removed' });
    } catch (error) {
        console.error('Remove project client member error:', error);
        res.status(500).json({ error: 'Failed to remove client team member' });
    }
};

export const createMilestone = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params; // projectId
        const { title, date, amount, currency } = req.body;
        if (!(await getProjectInCompany(id, req.user!.companyId))) return res.status(404).json({ error: 'Project not found' });
        const milestone = await prisma.milestone.create({
            data: {
                projectId: id,
                title,
                dueDate: date ? new Date(date) : undefined,
                amount,
                currency: currency || 'INR'
            }
        });

        // Real-time Update
        const { NotificationService } = await import('../services/notification.service');
        NotificationService.emitProjectUpdate(id, 'MILESTONE_CREATED', milestone);

        recordProjectActivity(id, {
            userId: req.user!.id,
            type: 'milestone_created',
            message: `Milestone "${milestone.title}" created`,
            metadata: { milestoneId: milestone.id },
        });

        res.status(201).json(milestone);
    } catch (error) {
        res.status(500).json({ error: 'Failed to create milestone' });
    }
};

/**
 * PM-4 item 6: milestone ko invoice me bill karo.
 * - Project company scope + milestone ka project match zaroori (warna 404).
 * - Already billed => 409; client/amount missing => 400.
 * - Invoice draft banta hai (InvoiceService ka default; ledger sirf send par post
 *   hota hai), phir milestone se link hota hai. Link claim conditional update se
 *   race-safe hai; link fail ho to invoice cleanup hota hai.
 */
export const billMilestone = async (req: AuthRequest, res: Response) => {
    try {
        const { id, milestoneId } = req.params;
        const companyId = req.user!.companyId;

        const project = await getProjectInCompany(id, companyId);
        if (!project) return res.status(404).json({ error: 'Project not found' });

        // PM-4: company scope ke baad caller ka project-level modify right bhi zaroori
        // (owned scope se kisi bhi project ka milestone bill na ho sake).
        if (!(await callerCanModifyProject(req, id, 'update'))) {
            return res.status(403).json({ error: 'Access denied: You do not have permission to bill this project' });
        }

        const milestone = await prisma.milestone.findFirst({ where: { id: milestoneId, projectId: id } });
        if (!milestone) return res.status(404).json({ error: 'Milestone not found' });
        if (milestone.invoiceId) return res.status(409).json({ error: 'Milestone already billed' });
        if (!project.clientId) return res.status(400).json({ error: 'Project has no client to bill' });

        const amount = Number(milestone.amount);
        if (!Number.isFinite(amount) || amount <= 0) {
            return res.status(400).json({ error: 'Milestone has no billable amount' });
        }

        const { InvoiceService } = await import('../services/invoice.service');
        const invoice = await InvoiceService.createInvoice({
            companyId,
            clientId: project.clientId,
            projectId: project.id,
            invoiceDate: new Date(),
            dueDate: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000),
            items: [{
                description: milestone.title,
                quantity: 1,
                rate: amount,
                taxRateIds: [],
                discount: 0,
            }],
            currency: milestone.currency || project.currency || 'INR',
            type: 'invoice',
            notes: `Milestone billing: ${milestone.title}`,
        });

        // Race-safe: concurrent bill me sirf ek request link kar sakti hai.
        const linked = await prisma.milestone.updateMany({
            where: { id: milestoneId, invoiceId: null },
            data: { invoiceId: invoice.id },
        });
        if (linked.count === 0) {
            await InvoiceService.deleteInvoice(invoice.id, companyId)
                .catch((err: any) => console.error('Orphan milestone invoice cleanup failed:', err));
            return res.status(409).json({ error: 'Milestone already billed' });
        }

        res.status(201).json(invoice);
    } catch (error: any) {
        console.error('Bill Milestone Error:', error);
        const status = error?.statusCode || 500;
        res.status(status).json({ error: status === 500 ? 'Failed to bill milestone' : error.message });
    }
};

/**
 * Wave 3A: project ke tasks/milestones ko Outlook Calendar se sync karo.
 * Company scope + caller ka project modify right zaroori; Graph connected na ho
 * to 400 clean message, warna sync summary.
 */
export const syncProjectCalendarEvents = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const companyId = req.user!.companyId;

        const project = await getProjectInCompany(id, companyId);
        if (!project) return res.status(404).json({ error: 'Project not found' });

        if (!(await callerCanModifyProject(req, id, 'update'))) {
            return res.status(403).json({ error: 'Access denied: You do not have permission to sync this project calendar' });
        }

        const { syncProjectCalendar } = await import('../services/calendar.service');
        const summary = await syncProjectCalendar(id, companyId);
        res.json(summary);
    } catch (error: any) {
        console.error('Project calendar sync error:', error);
        const status = typeof error?.status === 'number' ? error.status : 500;
        res.status(status).json({ error: status === 500 ? 'Failed to sync project calendar' : error.message });
    }
};

// --- iCal feed (GET /:id/calendar.ics) ---

const ICS_DONE_TASK_STATUSES = ['done', 'completed'];
const ICS_COMPLETED_MILESTONE_STATUS = 'completed';
const ICS_DAY_MS = 24 * 60 * 60 * 1000;
const ICS_MAX_LINE_OCTETS = 75;

/** RFC 5545 TEXT escaping: backslash, semicolon, comma, newline. */
function escapeIcsText(value: string): string {
    return String(value ?? '')
        .replace(/\\/g, '\\\\')
        .replace(/;/g, '\\;')
        .replace(/,/g, '\\,')
        .replace(/\r\n|\n|\r/g, '\\n');
}

/**
 * RFC 5545 §3.1 line folding: har physical line max 75 octets. Continuation
 * lines ek leading space se start hoti hain, isliye unka content 74 octets.
 * UTF-8 characters kabhi split nahi hote (octet count per char).
 */
function foldIcsLine(line: string): string {
    const chunks: string[] = [];
    let current = '';
    let currentOctets = 0;
    let limit = ICS_MAX_LINE_OCTETS;
    for (const char of line) {
        const octets = Buffer.byteLength(char, 'utf8');
        if (currentOctets + octets > limit) {
            chunks.push(current);
            current = char;
            currentOctets = octets;
            limit = ICS_MAX_LINE_OCTETS - 1;
        } else {
            current += char;
            currentOctets += octets;
        }
    }
    chunks.push(current);
    return chunks.join('\r\n ');
}

/** All-day date value: UTC calendar din (YYYYMMDD). */
function formatIcsDateOnly(value: Date): string {
    return value.toISOString().slice(0, 10).replace(/-/g, '');
}

/** UTC timestamp: YYYYMMDDTHHMMSSZ. */
function formatIcsStamp(value: Date): string {
    return value.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

function buildIcsEvent(params: {
    uid: string;
    title: string;
    projectName: string;
    description: string;
    dueDate: Date;
    dtstamp: string;
}): string[] {
    return [
        'BEGIN:VEVENT',
        `UID:${params.uid}`,
        `DTSTAMP:${params.dtstamp}`,
        `DTSTART;VALUE=DATE:${formatIcsDateOnly(params.dueDate)}`,
        `DTEND;VALUE=DATE:${formatIcsDateOnly(new Date(params.dueDate.getTime() + ICS_DAY_MS))}`,
        `SUMMARY:${escapeIcsText(`[${params.projectName}] ${params.title}`)}`,
        `DESCRIPTION:${escapeIcsText(params.description)}`,
        'STATUS:CONFIRMED',
        'END:VEVENT',
    ];
}

/**
 * Project ka iCal feed (calendar subscribe): active tasks (dueDate set, done
 * nahi) + milestones (dueDate set, completed nahi) VEVENTs. Company-scoped
 * project; foreign project par 404. Done = project ke done-category status
 * keys + legacy done/completed values (status drift tolerant).
 */
export const getProjectCalendarFeed = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const project = await getProjectInCompany(id, req.user!.companyId);
        if (!project) return res.status(404).json({ error: 'Project not found' });

        const [statuses, tasks, milestones] = await Promise.all([
            prisma.projectStatus.findMany({
                where: { projectId: id },
                select: { key: true, category: true },
            }),
            prisma.task.findMany({
                where: { projectId: id, dueDate: { not: null } },
                select: { id: true, title: true, status: true, dueDate: true },
                orderBy: [{ dueDate: 'asc' }, { position: 'asc' }],
            }),
            prisma.milestone.findMany({
                where: { projectId: id, dueDate: { not: null } },
                select: { id: true, title: true, status: true, dueDate: true },
                orderBy: [{ dueDate: 'asc' }, { order: 'asc' }],
            }),
        ]);

        const doneTaskStatuses = new Set<string>([
            ...ICS_DONE_TASK_STATUSES,
            'cancelled',
            'canceled',
            ...statuses
                .filter(status => status.category === 'done' || status.category === 'cancelled')
                .map(status => status.key),
        ]);
        const frontendUrl = (process.env.FRONTEND_URL || 'http://localhost:3000').replace(/\/+$/, '');
        const projectUrl = `${frontendUrl}/projects/${project.id}`;
        const dtstamp = formatIcsStamp(new Date());

        const lines: string[] = [
            'BEGIN:VCALENDAR',
            'PRODID:-//Applizor//ERP//EN',
            'VERSION:2.0',
            'CALSCALE:GREGORIAN',
            `X-WR-CALNAME:${escapeIcsText(project.name)}`,
        ];

        for (const task of tasks) {
            if (!task.dueDate || doneTaskStatuses.has(task.status)) continue;
            lines.push(...buildIcsEvent({
                uid: `task-${task.id}@applizor`,
                title: task.title,
                projectName: project.name,
                description: projectUrl,
                dueDate: task.dueDate,
                dtstamp,
            }));
        }

        for (const milestone of milestones) {
            if (!milestone.dueDate || milestone.status === ICS_COMPLETED_MILESTONE_STATUS) continue;
            lines.push(...buildIcsEvent({
                uid: `milestone-${milestone.id}@applizor`,
                title: milestone.title,
                projectName: project.name,
                description: projectUrl,
                dueDate: milestone.dueDate,
                dtstamp,
            }));
        }

        lines.push('END:VCALENDAR');

        res.setHeader('Content-Type', 'text/calendar; charset=utf-8');
        return res.send(lines.map(foldIcsLine).join('\r\n') + '\r\n');
    } catch (error) {
        console.error('Project calendar feed error:', error);
        res.status(500).json({ error: 'Failed to generate project calendar feed' });
    }
};

// --- Project Notes (Wiki) ---

export const getProjectNotes = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;

        const project = await prisma.project.findFirst({
            where: { id, companyId: req.user!.companyId }
        });
        if (!project) return res.status(404).json({ error: 'Project not found' });

        const notes = await prisma.projectNote.findMany({
            where: { projectId: id },
            orderBy: { updatedAt: 'desc' },
            take: parseListLimit(req.query.limit, 200, 500),
            include: { creator: { select: { firstName: true, lastName: true } } }
        });
        res.json(notes);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch notes' });
    }
};

export const createProjectNote = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { title, content, isPinned } = req.body;
        if (!(await getProjectInCompany(id, req.user!.companyId))) return res.status(404).json({ error: 'Project not found' });
        const note = await prisma.projectNote.create({
            data: {
                projectId: id,
                title,
                content,
                isPinned: isPinned || false,
                createdBy: req.user!.id
            }
        });

        // Real-time Update
        const { NotificationService } = await import('../services/notification.service');
        NotificationService.emitProjectUpdate(id, 'NOTE_CREATED', note, req.user!.companyId);

        res.status(201).json(note);
    } catch (error) {
        res.status(500).json({ error: 'Failed to create note' });
    }
};

export const updateProjectNote = async (req: AuthRequest, res: Response) => {
    try {
        const { noteId } = req.params;
        const { title, content, isPinned } = req.body;
        const existingNote = await prisma.projectNote.findUnique({ where: { id: noteId } });
        if (!existingNote || !(await getProjectInCompany(existingNote.projectId, req.user!.companyId))) {
            return res.status(404).json({ error: 'Note not found' });
        }
        const note = await prisma.projectNote.update({
            where: { id: noteId },
            data: { title, content, isPinned }
        });

        // Real-time Update
        const { NotificationService } = await import('../services/notification.service');
        NotificationService.emitProjectUpdate(note.projectId, 'NOTE_UPDATED', note, req.user!.companyId);

        res.json(note);
    } catch (error) {
        res.status(500).json({ error: 'Failed to update note' });
    }
};

export const deleteProjectNote = async (req: AuthRequest, res: Response) => {
    try {
        const { noteId } = req.params;

        const note = await prisma.projectNote.findUnique({
            where: { id: noteId }
        });

        if (!note) {
            return res.status(404).json({ error: 'Note not found' });
        }
        if (!(await getProjectInCompany(note.projectId, req.user!.companyId))) {
            return res.status(404).json({ error: 'Note not found' });
        }

        await prisma.projectNote.delete({
            where: { id: noteId }
        });

        // Real-time Update
        const { NotificationService } = await import('../services/notification.service');
        NotificationService.emitProjectUpdate(note.projectId, 'NOTE_DELETED', { id: noteId, projectId: note.projectId }, req.user!.companyId);

        res.json({ message: 'Note deleted successfully' });
    } catch (error) {
        console.error('Delete Note Error:', error);
        res.status(500).json({ error: 'Failed to delete note' });
    }
};

// --- Project Documents (Files) ---

export const getProjectDocuments = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;

        const project = await prisma.project.findFirst({
            where: { id, companyId: req.user!.companyId }
        });
        if (!project) return res.status(404).json({ error: 'Project not found' });

        const documents = await prisma.document.findMany({
            where: { projectId: id },
            orderBy: { createdAt: 'desc' },
            take: parseListLimit(req.query.limit, 200, 500),
            include: { employee: { select: { firstName: true, lastName: true } } }
        });
        res.json(documents);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch documents' });
    }
};

export const uploadProjectDocument = async (req: AuthRequest, res: Response) => {
    try {
        if (!req.file) {
            return res.status(400).json({ error: 'No file uploaded' });
        }

        const { id } = req.params; // projectId
        const { category, tags } = req.body;

        if (!(await getProjectInCompany(id, req.user!.companyId))) return res.status(404).json({ error: 'Project not found' });
        const safeName = req.file.originalname.replace(/[^a-zA-Z0-9-_\.]/g, '_');
        const fileName = `projects/${id}_${Date.now()}_${safeName}`;

        const fileUrl = await StorageService.uploadFile(req.file.buffer, fileName, req.file.mimetype);

        const employeeId = req.user?.employee?.id;

        const document = await prisma.document.create({
            data: {
                projectId: id,
                name: req.file.originalname,
                type: 'project_file',
                category: category || 'General',
                filePath: fileUrl,
                fileSize: req.file.size,
                mimeType: req.file.mimetype,
                companyId: req.user!.companyId,
                employeeId: employeeId || undefined,
                uploadedById: req.user!.id,
                tags: tags ? JSON.parse(tags) : []
            }
        });

        res.status(201).json(document);
        try {
            const { NotificationService } = await import('../services/notification.service');
            NotificationService.emitProjectUpdate(id, 'PORTAL_DOCUMENT_UPDATED', { id: document.id, projectId: id }, req.user!.companyId);
        } catch {
            // Non-blocking
        }
    } catch (error: any) {
        console.error("Upload Error", error);
        res.status(500).json({ error: 'Failed to upload document' });
    }
};

export const createProjectDocument = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { name, fileType, content, category } = req.body || {};

        if (!(await getProjectInCompany(id, req.user!.companyId))) {
            return res.status(404).json({ error: 'Project not found' });
        }

        const { buildCreatableFileBuffer } = await import('../services/sharepoint-file-template.service');
        const generated = await buildCreatableFileBuffer(name, fileType, content);

        const safeName = generated.fileName.replace(/[^a-zA-Z0-9-_.]/g, '_');
        const storagePath = `projects/${id}_${Date.now()}_${safeName}`;
        const fileUrl = await StorageService.uploadFile(generated.buffer, storagePath, generated.mimeType);
        const employeeId = req.user?.employee?.id;

        const document = await prisma.document.create({
            data: {
                projectId: id,
                name: generated.fileName,
                type: 'project_file',
                category: typeof category === 'string' && category.trim() ? category.trim() : 'General',
                filePath: fileUrl,
                fileSize: generated.buffer.length,
                mimeType: generated.mimeType,
                companyId: req.user!.companyId,
                employeeId: employeeId || undefined,
                uploadedById: req.user!.id,
                tags: [],
            },
        });

        res.status(201).json(document);
        try {
            const { NotificationService } = await import('../services/notification.service');
            NotificationService.emitProjectUpdate(id, 'PORTAL_DOCUMENT_UPDATED', { id: document.id, projectId: id }, req.user!.companyId);
        } catch {
            // Non-blocking
        }
    } catch (error: any) {
        const status = typeof error?.status === 'number' ? error.status : 500;
        if (status >= 500) console.error('Create Project Document Error', error);
        res.status(status).json({ error: error?.message || 'Failed to create document' });
    }
};

export const deleteProjectDocument = async (req: AuthRequest, res: Response) => {
    try {
        const { docId } = req.params;
        const document = await prisma.document.findFirst({
            where: { id: docId, companyId: req.user!.companyId }
        });

        if (!document) return res.status(404).json({ error: 'Document not found' });

        // Delete file from storage
        if (document.filePath) {
            await StorageService.deleteFile(document.filePath);
        }

        await prisma.document.delete({ where: { id: docId } });
        if (document.projectId) {
            try {
                const { NotificationService } = await import('../services/notification.service');
                NotificationService.emitProjectUpdate(document.projectId, 'PORTAL_DOCUMENT_UPDATED', { id: docId, projectId: document.projectId, deleted: true }, req.user!.companyId);
            } catch {
                // Non-blocking
            }
        }
        res.json({ message: 'Document deleted' });
    } catch (error) {
        res.status(500).json({ error: 'Failed to delete document' });
    }
};

export const downloadProjectDocument = async (req: AuthRequest, res: Response) => {
    try {
        const { id, docId } = req.params;
        if (!(await callerCanReadProject(req, id))) {
            return res.status(403).json({ error: 'Access denied: Project membership required' });
        }
        const inline = req.query.inline === '1' || req.query.inline === 'true';
        const companyId = req.user!.companyId;

        const document = await prisma.document.findFirst({
            where: { id: docId, projectId: id, companyId },
        });
        if (!document || !document.filePath) {
            return res.status(404).json({ error: 'Document not found' });
        }

        const stream = await StorageService.getFileStream(document.filePath, companyId);
        if (stream) {
            res.setHeader('Content-Type', document.mimeType || 'application/octet-stream');
            res.setHeader(
                'Content-Disposition',
                buildContentDisposition(document.name || 'document', inline ? 'inline' : 'attachment')
            );
            return stream.pipe(res);
        }

        const fallbackUrl = await StorageService.getSignedFileUrl(document.filePath, companyId);
        if (fallbackUrl) {
            return res.json({ url: fallbackUrl });
        }
        return res.status(404).json({ error: 'Document file is unavailable' });
    } catch (error) {
        console.error('Download Project Document Error:', error);
        res.status(500).json({ error: 'Failed to download document' });
    }
};

// --- Sprints ---

export const getSprints = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        if (!(await getProjectInCompany(id, req.user!.companyId))) return res.status(404).json({ error: 'Project not found' });
        const sprints = await prisma.sprint.findMany({
            where: { projectId: id },
            orderBy: { createdAt: 'desc' },
            take: parseListLimit(req.query.limit, 200, 500),
            include: {
                _count: { select: { tasks: true } }
            }
        });
        res.json(sprints);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch sprints' });
    }
};

export const createSprint = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { name, goal, startDate, endDate } = req.body;
        if (!(await getProjectInCompany(id, req.user!.companyId))) return res.status(404).json({ error: 'Project not found' });
        const sprint = await prisma.sprint.create({
            data: {
                projectId: id,
                name,
                goal,
                startDate: startDate ? new Date(startDate) : null,
                endDate: endDate ? new Date(endDate) : null,
                status: 'future'
            }
        });

        // Real-time Update
        const { NotificationService } = await import('../services/notification.service');
        NotificationService.emitProjectUpdate(id, 'SPRINT_CREATED', sprint);

        recordProjectActivity(id, {
            userId: req.user!.id,
            type: 'sprint_created',
            message: `Sprint "${sprint.name}" created`,
            metadata: { sprintId: sprint.id },
        });

        res.status(201).json(sprint);
    } catch (error) {
        res.status(500).json({ error: 'Failed to create sprint' });
    }
};

export const updateSprint = async (req: AuthRequest, res: Response) => {
    try {
        const { sprintId } = req.params;
        const { name, goal, startDate, endDate, status } = req.body;
        const existingSprint = await prisma.sprint.findFirst({
            where: { id: sprintId, project: { companyId: req.user!.companyId } }
        });
        if (!existingSprint) return res.status(404).json({ error: 'Sprint not found' });
        const sprint = await prisma.sprint.update({
            where: { id: sprintId },
            data: {
                name,
                goal,
                startDate: startDate ? new Date(startDate) : undefined,
                endDate: endDate ? new Date(endDate) : undefined,
                status
            }
        });

        // Real-time Update
        const { NotificationService } = await import('../services/notification.service');
        NotificationService.emitProjectUpdate(sprint.projectId, 'SPRINT_UPDATED', sprint);

        recordProjectActivity(sprint.projectId, {
            userId: req.user!.id,
            type: 'sprint_updated',
            message: `Sprint "${sprint.name}" updated`,
            metadata: { sprintId: sprint.id, status: sprint.status },
        });

        res.json(sprint);
    } catch (error) {
        res.status(500).json({ error: 'Failed to update sprint' });
    }
};

export const deleteSprint = async (req: AuthRequest, res: Response) => {
    try {
        const { sprintId } = req.params;

        const sprint = await prisma.sprint.findFirst({
            where: { id: sprintId, project: { companyId: req.user!.companyId } }
        });
        if (!sprint) return res.status(404).json({ error: 'Sprint not found' });

        // Unassign all tasks from this sprint before deleting
        await prisma.task.updateMany({
            where: { sprintId },
            data: { sprintId: null }
        });

        await prisma.sprint.delete({ where: { id: sprintId } });

        // Real-time Update
        const { NotificationService } = await import('../services/notification.service');
        NotificationService.emitProjectUpdate(sprint.projectId, 'SPRINT_DELETED', { id: sprintId, projectId: sprint.projectId });

        recordProjectActivity(sprint.projectId, {
            userId: req.user!.id,
            type: 'sprint_deleted',
            message: `Sprint "${sprint.name}" deleted`,
            metadata: { sprintId },
        });

        res.json({ message: 'Sprint deleted' });
    } catch (error) {
        console.error('Delete Sprint Error:', error);
        res.status(500).json({ error: 'Failed to delete sprint' });
    }
};

// --- Epics ---

export const getEpics = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        if (!(await getProjectInCompany(id, req.user!.companyId))) return res.status(404).json({ error: 'Project not found' });
        const epics = await prisma.epic.findMany({
            where: { projectId: id },
            orderBy: { createdAt: 'desc' },
            take: parseListLimit(req.query.limit, 200, 500),
            include: {
                _count: { select: { tasks: true } }
            }
        });
        res.json(epics);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch epics' });
    }
};

export const createEpic = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const { title, description, color } = req.body;
        if (!(await getProjectInCompany(id, req.user!.companyId))) return res.status(404).json({ error: 'Project not found' });
        const epic = await prisma.epic.create({
            data: {
                projectId: id,
                title,
                description,
                color: color || '#64748b'
            }
        });

        // Real-time Update
        const { NotificationService } = await import('../services/notification.service');
        NotificationService.emitProjectUpdate(id, 'EPIC_CREATED', epic);

        recordProjectActivity(id, {
            userId: req.user!.id,
            type: 'epic_created',
            message: `Epic "${epic.title}" created`,
            metadata: { epicId: epic.id },
        });

        res.status(201).json(epic);
    } catch (error) {
        res.status(500).json({ error: 'Failed to create epic' });
    }
};

export const updateEpic = async (req: AuthRequest, res: Response) => {
    try {
        const { epicId } = req.params;
        const { title, description, color, status } = req.body;
        const existingEpic = await prisma.epic.findFirst({
            where: { id: epicId, project: { companyId: req.user!.companyId } }
        });
        if (!existingEpic) return res.status(404).json({ error: 'Epic not found' });
        const epic = await prisma.epic.update({
            where: { id: epicId },
            data: { title, description, color, status }
        });

        // Real-time Update
        const { NotificationService } = await import('../services/notification.service');
        NotificationService.emitProjectUpdate(epic.projectId, 'EPIC_UPDATED', epic);

        recordProjectActivity(epic.projectId, {
            userId: req.user!.id,
            type: 'epic_updated',
            message: `Epic "${epic.title}" updated`,
            metadata: { epicId: epic.id, status: epic.status },
        });

        res.json(epic);
    } catch (error) {
        res.status(500).json({ error: 'Failed to update epic' });
    }
};

export const deleteEpic = async (req: AuthRequest, res: Response) => {
    try {
        const { epicId } = req.params;
        const epic = await prisma.epic.findFirst({
            where: { id: epicId, project: { companyId: req.user!.companyId } }
        });
        if (!epic) return res.status(404).json({ error: 'Epic not found' });

        // Unassign all tasks from this epic
        await prisma.task.updateMany({
            where: { epicId },
            data: { epicId: null }
        });

        await prisma.epic.delete({ where: { id: epicId } });

        // Real-time Update
        const { NotificationService } = await import('../services/notification.service');
        NotificationService.emitProjectUpdate(epic.projectId, 'EPIC_DELETED', { id: epicId, projectId: epic.projectId });

        recordProjectActivity(epic.projectId, {
            userId: req.user!.id,
            type: 'epic_deleted',
            message: `Epic "${epic.title}" deleted`,
            metadata: { epicId },
        });

        res.json({ message: 'Epic deleted' });
    } catch (error) {
        res.status(500).json({ error: 'Failed to delete epic' });
    }
};

// --- Sprint Metrics (P3b: velocity / burndown / capacity) ---

export const getSprintMetrics = async (req: AuthRequest, res: Response) => {
    try {
        const { id, sprintId } = req.params;
        if (!(await getProjectInCompany(id, req.user!.companyId))) {
            return res.status(404).json({ error: 'Project not found' });
        }
        const sprint = await prisma.sprint.findFirst({ where: { id: sprintId, projectId: id } });
        if (!sprint) return res.status(404).json({ error: 'Sprint not found' });

        const tasks = await prisma.task.findMany({
            where: { sprintId },
            select: { id: true, status: true, storyPoints: true, updatedAt: true },
        });

        const pointsOf = (task: { storyPoints: number | null }) =>
            typeof task.storyPoints === 'number' && task.storyPoints > 0 ? task.storyPoints : 0;
        const totalPoints = tasks.reduce((sum, task) => sum + pointsOf(task), 0);
        const doneTasks = tasks.filter(task => task.status === 'done');
        const completedPoints = doneTasks.reduce((sum, task) => sum + pointsOf(task), 0);

        // Done date: TaskHistory (status -> done, earliest) se; history na ho to updatedAt fallback.
        const doneAt = new Map<string, Date>();
        if (doneTasks.length > 0) {
            const history = await prisma.taskHistory.findMany({
                where: { taskId: { in: doneTasks.map(task => task.id) }, field: 'status', newValue: 'done' },
                select: { taskId: true, createdAt: true },
                orderBy: { createdAt: 'asc' },
            });
            for (const entry of history) {
                if (!doneAt.has(entry.taskId)) doneAt.set(entry.taskId, entry.createdAt);
            }
        }
        for (const task of doneTasks) {
            if (!doneAt.has(task.id)) doneAt.set(task.id, task.updatedAt);
        }

        // Approximate burndown: sprint start se aaj tak, har din
        // remaining = total points - us din tak done hue tasks ke points.
        const burndown: { date: string; remainingPoints: number }[] = [];
        const start = sprint.startDate ?? sprint.createdAt;
        const now = new Date();
        const cursor = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth(), start.getUTCDate()));
        const today = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
        let guard = 0;
        while (cursor <= today && guard++ < 400) {
            const endOfDay = new Date(cursor.getTime() + 24 * 60 * 60 * 1000 - 1);
            const completedByDay = doneTasks.reduce((sum, task) => {
                const at = doneAt.get(task.id);
                return at && at <= endOfDay ? sum + pointsOf(task) : sum;
            }, 0);
            burndown.push({ date: cursor.toISOString().slice(0, 10), remainingPoints: totalPoints - completedByDay });
            cursor.setUTCDate(cursor.getUTCDate() + 1);
        }

        res.json({
            capacityPoints: totalPoints,
            completedPoints,
            velocity: completedPoints,
            burndown,
            approximate: true, // dates TaskHistory/updatedAt se approximate hain
        });
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch sprint metrics' });
    }
};

// --- Workload (P3b: per-assignee open load + approved logged hours) ---

export const getProjectWorkload = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        if (!(await getProjectInCompany(id, req.user!.companyId))) {
            return res.status(404).json({ error: 'Project not found' });
        }

        const tasks = await prisma.task.findMany({
            where: { projectId: id },
            select: {
                id: true, status: true, storyPoints: true,
                assignedToId: true, assignees: { select: { userId: true } },
            },
        });

        const workload = new Map<string, { userId: string; name: string; openTasks: number; openPoints: number; loggedHours: number }>();
        for (const task of tasks) {
            // Multi-assignee aware: legacy assignedToId + TaskAssignee join ka union, per task dedupe.
            const userIds = new Set<string>();
            if (task.assignedToId) userIds.add(task.assignedToId);
            for (const assignee of task.assignees) userIds.add(assignee.userId);
            const isOpen = task.status !== 'done';
            for (const userId of userIds) {
                let entry = workload.get(userId);
                if (!entry) {
                    entry = { userId, name: '', openTasks: 0, openPoints: 0, loggedHours: 0 };
                    workload.set(userId, entry);
                }
                if (isOpen) {
                    entry.openTasks += 1;
                    entry.openPoints += task.storyPoints ?? 0;
                }
            }
        }

        const userIds = Array.from(workload.keys());
        const users = userIds.length > 0
            ? await prisma.user.findMany({
                where: { id: { in: userIds }, companyId: req.user!.companyId },
                select: { id: true, firstName: true, lastName: true },
            })
            : [];
        const nameById = new Map(users.map(user => [user.id, `${user.firstName} ${user.lastName}`.trim()]));

        // loggedHours: sirf approved timesheets, employee -> user mapping ke through.
        const grouped = await prisma.timesheet.groupBy({
            by: ['employeeId'],
            where: { projectId: id, status: 'approved', companyId: req.user!.companyId },
            _sum: { hours: true },
        });
        if (grouped.length > 0) {
            const employees = await prisma.employee.findMany({
                where: { id: { in: grouped.map(group => group.employeeId) } },
                select: { id: true, userId: true },
            });
            const userIdByEmployee = new Map(employees.map(employee => [employee.id, employee.userId]));
            for (const group of grouped) {
                const userId = userIdByEmployee.get(group.employeeId);
                if (!userId) continue;
                const entry = workload.get(userId);
                if (entry) entry.loggedHours += Number(group._sum?.hours ?? 0);
            }
        }

        const result = Array.from(workload.values())
            .filter(entry => nameById.has(entry.userId)) // sirf caller company ke users
            .map(entry => ({
                ...entry,
                name: nameById.get(entry.userId) || '',
                loggedHours: Math.round(entry.loggedHours * 100) / 100,
            }))
            .sort((a, b) => b.openPoints - a.openPoints || a.name.localeCompare(b.name));

        res.json(result);
    } catch (error) {
        res.status(500).json({ error: 'Failed to fetch workload' });
    }
};

// --- Portfolio CSV Export (P3b) ---

export const exportProjectsCsv = async (req: AuthRequest, res: Response) => {
    try {
        if (!PermissionService.hasBasicPermission(req.user, 'Project', 'read')) {
            return res.status(403).json({ error: 'Access denied: No read rights for Project' });
        }

        // getProjects ke same scope rules: non-all scope sirf membership wale projects.
        const scope: any = PermissionService.getPermissionScope(req.user, 'Project', 'read');
        const where: any = { companyId: req.user!.companyId };
        let canList = true;
        if (!scope.all) {
            const employee = await prisma.employee.findUnique({ where: { userId: req.user!.id }, select: { id: true } });
            if (!employee) {
                canList = false;
            } else {
                where.members = { some: { employeeId: employee.id } };
            }
        }

        const projects = canList
            ? await prisma.project.findMany({
                where,
                take: 5000,
                orderBy: { updatedAt: 'desc' },
                include: {
                    client: { select: { name: true } },
                    _count: { select: { tasks: true, members: true } },
                },
            })
            : [];

        const columns = ['id', 'name', 'client', 'status', 'priority', 'startDate', 'endDate', 'currency', 'members', 'tasks'];
        const rows = projects.map(project => ({
            id: escapeCsvFormula(project.id),
            name: escapeCsvFormula(project.name),
            client: escapeCsvFormula(project.client?.name ?? ''),
            status: escapeCsvFormula(project.status),
            priority: escapeCsvFormula(project.priority),
            startDate: formatDateOnly(project.startDate),
            endDate: formatDateOnly(project.endDate),
            currency: escapeCsvFormula(project.currency),
            members: project._count?.members ?? 0,
            tasks: project._count?.tasks ?? 0,
        }));
        const csv = rows.length > 0 ? Papa.unparse(rows, { columns }) : columns.join(',') + '\n';

        res.setHeader('Content-Type', 'text/csv');
        res.setHeader('Content-Disposition', 'attachment; filename=projects_export.csv');
        if (projects.length >= 5000) res.setHeader('X-Export-Truncated', 'true');
        return res.send(withCsvBom(csv));
    } catch (error) {
        console.error('Export projects error:', error);
        res.status(500).json({ error: 'Failed to export projects' });
    }
};

// --- SOW Generation (Global Letterhead Standard) ---

export const generateSOW = async (req: AuthRequest, res: Response) => {
    try {
        const { id } = req.params;
        const user = req.user!;
        const project = await prisma.project.findFirst({
            where: { id, companyId: user.companyId },
            include: {
                client: true,
                company: true
            }
        });

        if (!project) return res.status(404).json({ error: 'Project not found' });

        // Budget sirf unhi ko dikhe jinhe financials view allowed hai
        let canViewBudgetForSow = userIsPlatformAdmin(user);
        if (!canViewBudgetForSow) {
            const sowScope: any = PermissionService.getPermissionScope(user, 'Project', 'read');
            canViewBudgetForSow = !!sowScope?.all;
        }
        if (!canViewBudgetForSow) {
            const emp = (user as any).employee?.id
                ? { id: (user as any).employee.id }
                : await prisma.employee.findFirst({ where: { userId: user.id }, select: { id: true } });
            if (emp) {
                const m = await prisma.projectMember.findFirst({ where: { projectId: id, employeeId: emp.id }, select: { canViewBudget: true } });
                canViewBudgetForSow = !!m?.canViewBudget;
            }
        }

        // 1. Fetch SOW Template (or fallback)
        let htmlContent = '';
        const template = await prisma.documentTemplate.findFirst({
            where: {
                companyId: user.companyId,
                type: 'sow',
                isActive: true
            },
            orderBy: { createdAt: 'desc' }
        });

        if (template) {
            htmlContent = template.content || '';
        } else {
            htmlContent = `
    < div style = "font-family: 'Inter', sans-serif; padding: 40px; color: #333;" >
        <h1 style="text-align: center; color: #1e40af; margin-bottom: 20px;" > STATEMENT OF WORK </h1>
            < h3 style = "text-align: center; color: #64748b; margin-bottom: 40px;" > ${project.name} </h3>

                < p > <strong>Date: </strong> ${new Date().toLocaleDateString()}</p >
                    <p><strong>Client: </strong> ${project.client?.companyName || 'N/A'}</p>
                        < p > <strong>Project ID: </strong> ${project.id.slice(0, 8).toUpperCase()}</p >

                            <h4 style="border-bottom: 1px solid #e2e8f0; padding-bottom: 5px; margin-top: 30px;" > 1. SCOPE OF SERVICES </h4>
                                < p > ${project.description || 'As discussed and agreed upon.'} </p>

                                    < h4 style = "border-bottom: 1px solid #e2e8f0; padding-bottom: 5px; margin-top: 30px;" > 2. TIMELINE </h4>
                                        < p > Start Date: <strong>${project.startDate ? project.startDate.toLocaleDateString() : 'TBD'} </strong></p >
                                            <p>End Date: <strong>${project.endDate ? project.endDate.toLocaleDateString() : 'TBD'} </strong></p >

                                                <h4 style="border-bottom: 1px solid #e2e8f0; padding-bottom: 5px; margin-top: 30px;" > 3. INVESTMENT </h4>
                                                    < p > Total Budget: <strong>${canViewBudgetForSow && project.budget ? project.currency + ' ' + project.budget : 'Time & Materials'} </strong></p >

                                                        <div style="margin-top: 60px; display: flex; justify-content: space-between;" >
                                                            <div>
                                                            <p>__________________________ </p>
                                                            < p > <strong>${project.company.name} </strong></p >
                                                                </div>
                                                                < div >
                                                                <p>__________________________ </p>
                                                                < p > <strong>${project.client?.companyName || 'Client Representative'} </strong></p >
                                                                    </div>
                                                                    </div>
                                                                    </div>
                                                                        `;
        }

        if (!project.client) {
            console.warn('SOW Generation Warning: Project has no client');
        }

        // 2. Data Preparation
        const data = {
            company: project.company,
            useLetterhead: true, // MANDATORY RULE
            project: {
                ...project,
                budget: canViewBudgetForSow ? project.budget : 0,
                clientName: project.client?.companyName || ''
            },
            client: project.client || {}
        };

        // 3. Generate PDF
        const { PDFService } = await import('../services/pdf.service');
        const pdfBuffer = await PDFService.generateGenericPDF(htmlContent, data);

        // 4. Return
        res.setHeader('Content-Type', 'application/pdf');
        res.setHeader('Content-Disposition', `attachment; filename = SOW_${project.name}.pdf`);
        res.send(pdfBuffer);

    } catch (error) {
        console.error('Generate SOW Error:', error);
        res.status(500).json({ error: 'Failed to generate SOW' });
    }
};

export const updateProjectMember = async (req: AuthRequest, res: Response) => {
    try {
        const { id, memberId } = req.params;
        const { role, canManageTasks, canManageTeam, canViewBudget } = req.body;

        const project = await prisma.project.findFirst({
            where: { id, companyId: req.user!.companyId }
        });
        if (!project) return res.status(404).json({ error: 'Project not found' });

        const member = await prisma.projectMember.findFirst({
            where: { id: memberId, projectId: id }
        });
        if (!member) return res.status(404).json({ error: 'Member not found' });
        if (!(await callerCanManageTeam(req, id))) {
            return res.status(403).json({ error: 'Access denied: Only project managers can manage team members' });
        }

        const updated = await prisma.projectMember.update({
            where: { id: memberId },
            data: {
                role: role !== undefined ? role : member.role,
                canManageTasks: canManageTasks !== undefined ? canManageTasks : member.canManageTasks,
                canManageTeam: canManageTeam !== undefined ? canManageTeam : member.canManageTeam,
                canViewBudget: canViewBudget !== undefined ? canViewBudget : member.canViewBudget
            }
        });

        // Real-time Update
        const { NotificationService } = await import('../services/notification.service');
        NotificationService.emitProjectUpdate(id, 'MEMBER_UPDATED', updated, req.user!.companyId);

        recordProjectActivity(id, {
            userId: req.user!.id,
            type: 'member_updated',
            message: 'Project member updated',
            metadata: { memberId, role: updated.role },
        });

        res.json(updated);
    } catch (error) {
        console.error('Update member error:', error);
        res.status(500).json({ error: 'Failed to update member role.' });
    }
};
