import Link from 'next/link';
import { ShieldAlert } from 'lucide-react';

export default function AccessDenied() {
    return (
        <div className="min-h-[60vh] flex flex-col items-center justify-center text-center px-4">
            <div className="ent-card px-8 py-10 max-w-md w-full flex flex-col items-center">
                <div className="bg-[#fdecec] p-3.5 rounded-full mb-4">
                    <ShieldAlert className="h-8 w-8 text-[#be123c]" />
                </div>
                <h1 className="text-[19px] font-semibold tracking-[-0.02em] text-[#0f172a] mb-2">Access denied</h1>
                <p className="text-[13px] text-[#64748b] mb-6 leading-relaxed">
                    You do not have permission to view this page. Contact your administrator if you believe this is an error.
                </p>
                <Link href="/dashboard" className="btn-primary">
                    Return to Dashboard
                </Link>
            </div>
        </div>
    );
}
