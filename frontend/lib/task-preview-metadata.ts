import type { Metadata } from 'next';

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function getInternalBackendOrigin(): string {
    const raw =
        process.env.API_PROXY_TARGET ||
        process.env.BACKEND_URL ||
        process.env.NEXT_PUBLIC_API_URL ||
        'http://127.0.0.1:5000';
    return raw.trim().replace(/\/+$/, '').replace(/\/api$/i, '').replace(/\/+$/, '');
}

async function fetchPublicJson<T>(path: string): Promise<T | null> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
        const res = await fetch(`${getInternalBackendOrigin()}${path}`, {
            cache: 'no-store',
            signal: controller.signal,
            headers: { Accept: 'application/json' },
        });
        if (!res.ok) return null;
        return (await res.json()) as T;
    } catch {
        return null;
    } finally {
        clearTimeout(timer);
    }
}

function titleCase(val?: string | null): string {
    const clean = (val || '').trim();
    if (!clean) return '';
    return clean
        .replace(/[_-]+/g, ' ')
        .replace(/\b\w/g, (c) => c.toUpperCase());
}

interface TaskPreviewPayload {
    id: string;
    title: string;
    status: string;
    statusLabel: string;
    priority: string;
    type: string;
    dueDate: string | null;
    storyPoints: number | null;
    excerpt: string;
    projectId: string | null;
    projectName: string;
}

interface ProjectPreviewPayload {
    id: string;
    name: string;
    status: string;
    excerpt: string;
}

export async function buildTaskShareMetadata({
    projectId,
    taskId,
    portal = false,
}: {
    projectId?: string;
    taskId?: string | string[];
    portal?: boolean;
}): Promise<Metadata> {
    const cleanTaskId = Array.isArray(taskId) ? taskId[0] : taskId;
    const cleanProjectId = projectId?.trim() || '';

    if (cleanTaskId && UUID_REGEX.test(cleanTaskId.trim())) {
        const qs = new URLSearchParams({ taskId: cleanTaskId.trim() });
        if (cleanProjectId && UUID_REGEX.test(cleanProjectId)) {
            qs.set('projectId', cleanProjectId);
        }
        if (portal) {
            qs.set('portal', '1');
        }
        const task = await fetchPublicJson<TaskPreviewPayload>(
            `/api/public/link-preview/task?${qs.toString()}`
        );
        if (task?.title) {
            const parts = [
                task.statusLabel ? `Status: ${task.statusLabel}` : '',
                task.priority ? `Priority: ${titleCase(task.priority)}` : '',
                task.type ? `Type: ${titleCase(task.type)}` : '',
                task.dueDate ? `Due: ${task.dueDate}` : '',
            ].filter(Boolean);
            const summaryLine = parts.join(' · ');
            const fullDesc = task.excerpt
                ? `${summaryLine ? `${summaryLine} — ` : ''}${task.excerpt}`
                : summaryLine || `${task.projectName} task details`;

            const pageTitle = `${task.title} — ${task.projectName}`;
            return {
                title: portal ? { absolute: `${pageTitle} · Project Portal` } : pageTitle,
                description: fullDesc,
                openGraph: {
                    type: 'article',
                    siteName: portal ? 'Project Portal' : 'Applizor ERP',
                    title: pageTitle,
                    description: fullDesc,
                    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: task.title }],
                },
                twitter: {
                    card: 'summary_large_image',
                    title: pageTitle,
                    description: fullDesc,
                    images: ['/og-image.png'],
                },
            };
        }
    }

    if (cleanProjectId && UUID_REGEX.test(cleanProjectId)) {
        const project = await fetchPublicJson<ProjectPreviewPayload>(
            `/api/public/link-preview/project?projectId=${encodeURIComponent(cleanProjectId)}`
        );
        if (project?.name) {
            const title = portal ? `${project.name} · Project Portal` : `${project.name} · Task Board`;
            const description = project.excerpt
                ? `${titleCase(project.status)} project — ${project.excerpt}`
                : `${titleCase(project.status)} project deliverables and tasks.`;
            return {
                title: portal ? { absolute: title } : title,
                description,
                openGraph: {
                    type: 'website',
                    siteName: portal ? 'Project Portal' : 'Applizor ERP',
                    title,
                    description,
                    images: [{ url: '/og-image.png', width: 1200, height: 630, alt: project.name }],
                },
                twitter: {
                    card: 'summary_large_image',
                    title,
                    description,
                    images: ['/og-image.png'],
                },
            };
        }
    }

    return {
        title: portal ? { absolute: 'Project Workspace · Project Portal' } : 'Task Board',
    };
}
