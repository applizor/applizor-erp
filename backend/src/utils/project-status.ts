/**
 * Per-project task workflows (ProjectStatus).
 *
 * Task.status ab har project ke apne workflow ki `key` hoti hai. Legacy projects
 * (jinke status rows nahi) ke liye TASK_STATUSES fallback task controller me hai.
 */

import prisma from '../prisma/client';

export const PROJECT_STATUS_CATEGORIES = ['todo', 'in_progress', 'review', 'done'] as const;
export type ProjectStatusCategory = (typeof PROJECT_STATUS_CATEGORIES)[number];

export function isValidStatusCategory(value: unknown): value is ProjectStatusCategory {
    return typeof value === 'string' && (PROJECT_STATUS_CATEGORIES as readonly string[]).includes(value);
}

export type DefaultProjectStatus = {
    name: string;
    key: string;
    category: ProjectStatusCategory;
    order: number;
    isDefault: boolean;
};

/**
 * Har naye project (aur migration backfill) par seed hone wala default workflow.
 * `todo` default status hai; `isDefault` sirf usi par true.
 */
export const DEFAULT_PROJECT_STATUSES: readonly DefaultProjectStatus[] = [
    { name: 'Todo', key: 'todo', category: 'todo', order: 0, isDefault: true },
    { name: 'In Progress', key: 'in-progress', category: 'in_progress', order: 1, isDefault: false },
    { name: 'In Review', key: 'review', category: 'review', order: 2, isDefault: false },
    { name: 'Done', key: 'done', category: 'done', order: 3, isDefault: false },
];

/** "In QA" -> "in-qa" (unique key per project ke liye). */
export function slugifyStatusKey(value: string): string {
    return String(value ?? '')
        .trim()
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 50);
}

/**
 * Naye task ka default status key: `isDefault` row ?? first `todo`-category by
 * order ?? 'todo' (project ke paas koi workflow row nahi / legacy).
 */
export async function resolveDefaultProjectStatusKey(projectId: string | null | undefined): Promise<string> {
    if (!projectId) return 'todo';
    const statuses = await prisma.projectStatus.findMany({
        where: { projectId },
        orderBy: [{ order: 'asc' }, { createdAt: 'asc' }],
        select: { key: true, category: true, isDefault: true },
    });
    if (statuses.length === 0) return 'todo';
    return (
        statuses.find((status) => status.isDefault)?.key ??
        statuses.find((status) => status.category === 'todo')?.key ??
        'todo'
    );
}
