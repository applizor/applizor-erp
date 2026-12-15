import fs from 'fs';
import path from 'path';

// Project management batch: Task.visibility + ProjectActivity trail (schema + migration artifact guard, no DB required).
const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
const migrationDir = path.join(
    process.cwd(),
    'prisma/migrations/20261215140000_project_activity_and_task_visibility'
);
const migration = fs.readFileSync(path.join(migrationDir, 'migration.sql'), 'utf8');

const modelBlock = (name: string): string =>
    schema.match(new RegExp(`model ${name} \\{[\\s\\S]*?\\n\\}`))?.[0] ?? '';

describe('project activity + task visibility migration', () => {
    it('Task.visibility internal default ke saath schema me hai', () => {
        const task = modelBlock('Task');
        expect(task).toMatch(/visibility\s+String\s+@default\("internal"\)/);
    });

    it('ProjectActivity model project cascade + (projectId, createdAt) index ke saath schema me hai', () => {
        const activity = modelBlock('ProjectActivity');
        expect(activity).toContain('id        String   @id @default(uuid())');
        expect(activity).toContain('projectId String');
        expect(activity).toContain('userId    String?');
        expect(activity).toContain('taskId    String?');
        expect(activity).toContain('type      String');
        expect(activity).toContain('message   String');
        expect(activity).toContain('metadata  Json?');
        expect(activity).toContain('createdAt DateTime @default(now())');
        expect(activity).toMatch(/project\s+Project\s+@relation\(fields: \[projectId\], references: \[id\], onDelete: Cascade\)/);
        expect(activity).toContain('@@index([projectId, createdAt])');
    });

    it('Project model me activities back-relation hai', () => {
        expect(modelBlock('Project')).toMatch(/activities\s+ProjectActivity\[\]/);
    });

    it('migration SQL column, table, index aur FK contain karta hai', () => {
        expect(migration).toContain('ALTER TABLE "Task" ADD COLUMN     "visibility" TEXT NOT NULL DEFAULT \'internal\'');
        expect(migration).toContain('CREATE TABLE "ProjectActivity"');
        expect(migration).toContain('"metadata" JSONB');
        expect(migration).toContain('CREATE INDEX "ProjectActivity_projectId_createdAt_idx" ON "ProjectActivity"("projectId", "createdAt")');
        expect(migration).toContain('ALTER TABLE "ProjectActivity" ADD CONSTRAINT "ProjectActivity_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "Project"("id") ON DELETE CASCADE ON UPDATE CASCADE');
    });
});
