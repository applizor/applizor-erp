'use client';

export default function ErrorPage({ error, reset }: { error: Error; reset: () => void }) {
    return (
        <div className="min-h-[60vh] flex flex-col items-center justify-center px-4">
            <div className="ent-card max-w-md w-full p-8 flex flex-col items-center text-center">
                <div className="w-14 h-14 bg-[#fdecec] text-[#be123c] rounded-full flex items-center justify-center mb-5">
                    <span className="text-xl font-semibold">!</span>
                </div>
                <h2 className="text-[17px] font-semibold text-[#0f172a] tracking-[-0.02em] mb-2">Something went wrong</h2>
                <p className="text-[13px] text-[#64748b] mb-6 leading-relaxed">{error.message || 'An unexpected error occurred'}</p>
                <button onClick={reset} className="btn-primary py-2.5 px-6 whitespace-nowrap">
                    Try again
                </button>
            </div>
        </div>
    );
}
