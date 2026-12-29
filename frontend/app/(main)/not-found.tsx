import Link from 'next/link';

export default function NotFoundPage() {
    return (
        <div className="min-h-[60vh] flex flex-col items-center justify-center px-4">
            <div className="ent-card max-w-md w-full p-8 flex flex-col items-center text-center">
                <div className="text-[64px] font-semibold tracking-tight text-slate-200 leading-none mb-3 tabular-nums">404</div>
                <h2 className="text-[17px] font-semibold text-[#0f172a] tracking-[-0.02em] mb-2">Page not found</h2>
                <p className="text-[13px] text-[#64748b] mb-6 leading-relaxed">The page you&apos;re looking for doesn&apos;t exist or has moved.</p>
                <Link href="/dashboard" className="btn-primary py-2.5 px-6 whitespace-nowrap">
                    Back to dashboard
                </Link>
            </div>
        </div>
    );
}
