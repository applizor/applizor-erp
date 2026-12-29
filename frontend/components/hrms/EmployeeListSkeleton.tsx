import { Skeleton } from "@/components/ui/Skeleton";

export function EmployeeListSkeleton() {
    return (
        <div className="ent-card overflow-hidden p-4 space-y-3">
            {[1, 2, 3, 4, 5, 6].map((i) => (
                <div key={i} className="flex items-center justify-between gap-4 py-2 border-b border-slate-900/[0.05] last:border-b-0">
                    <div className="flex items-center gap-3 flex-1">
                        <Skeleton className="h-8 w-8 rounded-full" />
                        <div className="space-y-1.5 flex-1 max-w-xs">
                            <Skeleton className="h-3.5 w-36" />
                            <Skeleton className="h-2.5 w-48" />
                        </div>
                    </div>
                    <Skeleton className="h-5 w-24 rounded-full" />
                    <Skeleton className="h-4 w-28 hidden md:block" />
                    <Skeleton className="h-5 w-16 rounded-full" />
                </div>
            ))}
        </div>
    );
}
