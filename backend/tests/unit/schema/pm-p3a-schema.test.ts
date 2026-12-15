import fs from 'fs';
import path from 'path';

// PM P3a item 6: schema + migration artifact guard (no DB required).
const schema = fs.readFileSync(path.join(process.cwd(), 'prisma/schema.prisma'), 'utf8');
const migrationDir = path.join(
    process.cwd(),
    'prisma/migrations/20261214140000_pm_p3a_task_estimates_saved_views_project_archive'
);
const migration = fs.readFileSync(path.join(migrationDir, 'migration.sql'), 'utf8');

describe('PM P3a item 6: migration pm_p3a_task_estimates_saved_views_project_archive', () => {
    it('Task.estimateHours Decimal(6,2) schema me hai', () => {
        expect(schema).toMatch(/estimateHours\s+Decimal\?\s+@db\.Decimal\(6, 2\)/);
    });

    it('Project.archivedAt DateTime? schema me hai', () => {
        expect(schema).toMatch(/archivedAt\s+DateTime\?/);
    });

    it('SavedView model company/user FKs + index ke saath schema me hai', () => {
        expect(schema).toMatch(/model SavedView \{/);
        expect(schema).toMatch(/company\s+Company\s+@relation\(fields: \[companyId\], references: \[id\], onDelete: Cascade\)/);
        expect(schema).toMatch(/user\s+User\s+@relation\(fields: \[userId\], references: \[id\], onDelete: Cascade\)/);
        expect(schema).toMatch(/@@index\(\[companyId, userId, entity\]\)/);
    });

    it('migration SQL teeno changes contained karta hai', () => {
        expect(migration).toContain('ALTER TABLE "Project" ADD COLUMN     "archivedAt" TIMESTAMP(3)');
        expect(migration).toContain('ALTER TABLE "Task" ADD COLUMN     "estimateHours" DECIMAL(6,2)');
        expect(migration).toContain('CREATE TABLE "SavedView"');
        expect(migration).toContain('SavedView_companyId_fkey');
        expect(migration).toContain('SavedView_userId_fkey');
    });
});
