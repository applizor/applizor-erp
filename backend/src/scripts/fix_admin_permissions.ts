
import prisma from '../prisma/client';


const SYSTEM_MODULES = [
    'Dashboard', 'Company', 'User', 'Role',
    'Client', 'Lead', 'LeadActivity', 'Quotation', 'QuotationTemplate', 'Invoice', 'Payment', 'Subscription', 'Service',
    'Department', 'Position', 'Employee', 'Attendance', 'Leave', 'LeaveType', 'LeaveBalance', 'Shift', 'ShiftRoster', 'Payroll', 'Asset',
    'SalaryComponent', 'SalaryStructure', // New Payroll Modules
    'Loan', 'FnF', // D7 HRMS/Payroll Depth
    'Recruitment', 'RecruitmentBoard',
    'Performance', 'OKR', // Phase B & C
    'Document',
    'Project', 'ProjectTask', // Added Project modules
    'Timesheet', // Phase 9
    'Holiday', 'Contract', 'Accounting', 'NewsCMS', 'Policy',
    'Certificate', 'CertificateTemplate', // Certificate System
    'Student', 'Course', 'CourseEnrollment', 'OnlineClass', 'Lecture', 'Exam', // LMS Modules
    'Ticket', 'KnowledgeBase', // Helpdesk & Knowledge Base (D6)
];

async function main() {
    console.log('Fixing Admin Permissions...');

    // 1. Find Admin Role (system role has companyId = null)
    const adminRole = await prisma.role.findFirst({
        where: { name: 'Admin', companyId: null }
    });

    if (!adminRole) {
        throw new Error('Admin role not found!');
    }
    console.log(`Found Admin Role: ${adminRole.id}`);

    // 2. Grant ALL Access to ALL Modules
    for (const module of SYSTEM_MODULES) {
        await prisma.rolePermission.upsert({
            where: {
                roleId_module: {
                    roleId: adminRole.id,
                    module: module
                }
            },
            update: {
                createLevel: 'all',
                readLevel: 'all',
                updateLevel: 'all',
                deleteLevel: 'all'
            },
            create: {
                roleId: adminRole.id,
                module: module,
                createLevel: 'all',
                readLevel: 'all',
                updateLevel: 'all',
                deleteLevel: 'all'
            }
        });
        console.log(`Granted FULL access to ${module} for Admin`);
    }

    console.log('Admin Permissions Fixed!');
}

main()
    .catch((e) => {
        console.error(e);
        process.exit(1);
    })
    .finally(async () => {
        await prisma.$disconnect();
    });
