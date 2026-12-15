'use client';

import { useEffect, useRef } from 'react';
import { useSocket } from '@/contexts/SocketContext';

export type ProjectEventHandler = (payload: any) => void;

/**
 * Subscribes to socket events for one project and joins its room.
 *
 * The socket in `SocketContext` is a single shared connection: every page,
 * modal and layout registers listeners on it. Cleanup must therefore remove the
 * *exact named handler* it registered. A bare `socket.off('TASK_UPDATED')`
 * removes every listener for that event — i.e. it silently kills realtime
 * updates on the board, backlog and any other mounted screen (audit finding:
 * "shared socket listener wipe").
 *
 * `handlers` is read through a ref, so passing inline callbacks does not
 * resubscribe on every render; subscriptions only change when the socket,
 * projectId or the *set* of event names changes.
 */
export function useProjectEvents(
    projectId: string | null | undefined,
    handlers: Record<string, ProjectEventHandler>
) {
    const { socket } = useSocket();
    const handlersRef = useRef(handlers);
    handlersRef.current = handlers;

    const eventNames = Object.keys(handlers).sort().join('|');

    useEffect(() => {
        if (!socket || !projectId) return;

        const onConnect = () => {
            socket.emit('join-project', projectId);
        };

        if (socket.connected) {
            onConnect();
        }
        socket.on('connect', onConnect);

        const subscriptions = eventNames
            .split('|')
            .filter(Boolean)
            .map((event) => {
                const listener = (payload: any) => {
                    handlersRef.current[event]?.(payload);
                };
                socket.on(event, listener);
                return [event, listener] as const;
            });

        return () => {
            socket.off('connect', onConnect);
            subscriptions.forEach(([event, listener]) => socket.off(event, listener));
        };
    }, [socket, projectId, eventNames]);
}
