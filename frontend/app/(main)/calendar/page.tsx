'use client';

import { useState, useEffect } from 'react';
import dynamic from 'next/dynamic';
import { useToast } from '@/hooks/useToast';
import { LoadingSpinner } from '@/components/ui/LoadingSpinner';
import { holidaysApi } from '@/lib/api/attendance';
import { CalendarDays, Filter } from 'lucide-react';
import { CustomSelect } from '@/components/ui/CustomSelect';

// react-big-calendar is heavy — load the calendar grid client-side on demand.
const CalendarClient = dynamic(() => import('./CalendarClient'), {
    ssr: false,
    loading: () => (
        <div className="flex items-center justify-center flex-1">
            <LoadingSpinner size="lg" />
        </div>
    ),
});

export default function CalendarPage() {
    const toast = useToast();
    const [events, setEvents] = useState<any[]>([]);
    const [loading, setLoading] = useState(true);
    const [view, setView] = useState('month');

    useEffect(() => {
        loadEvents();
    }, []);

    const loadEvents = async () => {
        try {
            setLoading(true);
            // Fetch Holidays
            const holidays = await holidaysApi.getAll();

            const calendarEvents = [
                ...holidays.map((h: any) => ({
                    id: `holiday-${h.id}`,
                    title: `Holiday: ${h.name}`,
                    start: new Date(h.date),
                    end: new Date(h.date),
                    allDay: true,
                    resource: 'holiday',
                    color: '#10B981' // Emerald
                })),
                // Project deadlines will be added via projectApi integration
            ];

            setEvents(calendarEvents);
        } catch (error) {
            console.error('Failed to load calendar:', error);
            toast.error('Sync failed');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="space-y-4 h-[calc(100vh-100px)] flex flex-col">
            <div className="ent-page-header-container !mb-0 shrink-0">
                <div className="flex items-center gap-3.5">
                    <div className="ent-icon-box">
                        <CalendarDays className="w-5 h-5" />
                    </div>
                    <div>
                        <h2 className="ent-page-title">Calendar</h2>
                        <p className="ent-page-subtitle">
                            Corporate events, holidays &amp; deliverable timeline
                        </p>
                    </div>
                </div>
            </div>

            <div className="ent-card flex-1 p-5 overflow-hidden flex flex-col">
                {loading ? (
                    <div className="flex items-center justify-center flex-1">
                        <LoadingSpinner size="lg" />
                    </div>
                ) : (
                    <CalendarClient events={events} />
                )}
            </div>

            <style jsx global>{`
                .rbc-calendar { font-family: inherit; }
                .rbc-header { padding: 10px 0; font-weight: 600; font-size: 11.5px; color: #64748b; border-color: rgba(15, 23, 42, 0.06) !important; }
                .rbc-month-view { border-radius: 16px; border: 1px solid rgba(15, 23, 42, 0.08); overflow: hidden; background: rgba(255,255,255,0.65); }
                .rbc-month-row, .rbc-day-bg { border-color: rgba(15, 23, 42, 0.06) !important; }
                .rbc-today { background-color: rgba(232, 242, 255, 0.55); }
                .rbc-off-range-bg { background-color: rgba(241, 245, 249, 0.55); }
                .rbc-event { border-radius: 9999px !important; padding: 2px 10px !important; font-size: 11.5px !important; font-weight: 500 !important; border: none !important; }
                .rbc-toolbar button { border-radius: 9999px !important; border-color: rgba(15, 23, 42, 0.09) !important; font-size: 12px !important; font-weight: 500 !important; color: #334155 !important; padding: 5px 12px !important; }
                .rbc-toolbar button.rbc-active { background: #111827 !important; color: #ffffff !important; border-color: #111827 !important; }
            `}</style>
        </div>
    );
}
