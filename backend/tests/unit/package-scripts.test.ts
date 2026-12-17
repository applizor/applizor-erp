import fs from 'fs';
import path from 'path';

// MC-HYBRID-B item 3: non-IN tenants ke liye country COA + statutory rules seeds
// package.json scripts se run ho sakte hain.
describe('seed scripts wired in package.json', () => {
    const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, '..', '..', 'package.json'), 'utf8'));

    it('seed:rules → tsx prisma/seed-rules.ts', () => {
        expect(pkg.scripts['seed:rules']).toBe('tsx prisma/seed-rules.ts');
    });

    it('seed:coa → tsx prisma/seed-coa.ts', () => {
        expect(pkg.scripts['seed:coa']).toBe('tsx prisma/seed-coa.ts');
    });
});
