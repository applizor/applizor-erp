'use client';

import { Calendar, dateFnsLocalizer } from 'react-big-calendar';
import { format, startOfWeek, getDay } from 'date-fns';
import { enUS } from 'date-fns/locale';
import 'react-big-calendar/lib/css/react-big-calendar.css';

// Setup the localizer (date-fns; moment removed as a dead 5MB dependency)
const locales = { 'en-US': enUS };
const localizer = dateFnsLocalizer({ format, startOfWeek, getDay, locales });

export interface CalendarEventItem {
    id: string;
    title: string;
    start: Date;
    end: Date;
    allDay?: boolean;
    resource?: string;
    color?: string;
}

function eventStyleGetter(event: CalendarEventItem) {
    return {
        style: {
            backgroundColor: event.color,
            borderRadius: '4px',
            opacity: 0.8,
            color: 'white',
            border: '0px',
            display: 'block',
            fontSize: '10px',
            fontWeight: 'bold',
            textTransform: 'uppercase' as const,
        },
    };
}

/** Lazy-loaded react-big-calendar wrapper (heavy dependency). */
export default function CalendarClient({ events }: { events: CalendarEventItem[] }) {
    return (
        <Calendar
            localizer={localizer}
            events={events}
            startAccessor="start"
            endAccessor="end"
            style={{ height: '100%', minHeight: 500 }}
            eventPropGetter={eventStyleGetter}
            views={['month', 'week', 'day', 'agenda']}
            defaultView="month"
            className="ent-calendar text-xs font-bold"
        />
    );
}
