'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
    EMPTY_USER_TASK_ORDER,
    readLocalUserTaskOrder,
    writeLocalUserTaskOrder,
    normalizeUserTaskOrderState,
    type TaskOrderViewMode,
    type UserTaskOrderState,
} from '@/lib/task-user-order';

interface UseUserTaskOrderOptions {
    actorKey: string;
    scopeKey: string;
    viewMode: TaskOrderViewMode;
    legacyStorageKey?: string;
    enabled?: boolean;
    loadRemote: (scopeKey: string, viewMode: TaskOrderViewMode) => Promise<{ state: unknown | null; updatedAt: string | null }>;
    saveRemote: (scopeKey: string, viewMode: TaskOrderViewMode, state: UserTaskOrderState) => Promise<unknown>;
}

const SAVE_DEBOUNCE_MS = 400;

export function useUserTaskOrder({
    actorKey,
    scopeKey,
    viewMode,
    legacyStorageKey,
    enabled = true,
    loadRemote,
    saveRemote,
}: UseUserTaskOrderOptions) {
    const [orderState, setOrderState] = useState<UserTaskOrderState>(() =>
        enabled ? readLocalUserTaskOrder(actorKey, scopeKey, viewMode, legacyStorageKey) : { ...EMPTY_USER_TASK_ORDER },
    );

    const stateRef = useRef<UserTaskOrderState>(orderState);
    const activeTupleRef = useRef({ actorKey, scopeKey, viewMode, enabled });
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const pendingRemoteFlushRef = useRef(false);
    const loadRemoteRef = useRef(loadRemote);
    const saveRemoteRef = useRef(saveRemote);

    useEffect(() => {
        loadRemoteRef.current = loadRemote;
        saveRemoteRef.current = saveRemote;
    });

    const flushSave = useCallback((targetScopeKey: string, targetViewMode: TaskOrderViewMode, snapshot: UserTaskOrderState) => {
        if (saveTimerRef.current) {
            clearTimeout(saveTimerRef.current);
            saveTimerRef.current = null;
        }
        if (!pendingRemoteFlushRef.current) return;
        pendingRemoteFlushRef.current = false;
        void saveRemoteRef.current(targetScopeKey, targetViewMode, snapshot).catch(() => undefined);
    }, []);

    // Hydrate from localStorage + reconcile with server whenever actor/scope/view changes.
    useEffect(() => {
        const prevTuple = activeTupleRef.current;
        if (
            prevTuple.enabled &&
            (prevTuple.actorKey !== actorKey || prevTuple.scopeKey !== scopeKey || prevTuple.viewMode !== viewMode)
        ) {
            flushSave(prevTuple.scopeKey, prevTuple.viewMode, stateRef.current);
        }
        activeTupleRef.current = { actorKey, scopeKey, viewMode, enabled };

        if (!enabled || !actorKey || actorKey === 'anon') {
            const local = enabled ? readLocalUserTaskOrder(actorKey, scopeKey, viewMode, legacyStorageKey) : { ...EMPTY_USER_TASK_ORDER };
            stateRef.current = local;
            setOrderState(local);
            return;
        }

        const localInitial = readLocalUserTaskOrder(actorKey, scopeKey, viewMode, legacyStorageKey);
        stateRef.current = localInitial;
        setOrderState(localInitial);

        let cancelled = false;
        const loadGenTimestamp = Date.now();

        loadRemoteRef
            .current(scopeKey, viewMode)
            .then((res) => {
                if (cancelled) return;
                if (!res?.state) {
                    // Server has no record yet: seed it if user already reordered locally.
                    if (Object.keys(stateRef.current.ranks).length > 0) {
                        void saveRemoteRef.current(scopeKey, viewMode, stateRef.current).catch(() => undefined);
                    }
                    return;
                }
                const remote = normalizeUserTaskOrderState(res.state);
                const latestLocal = stateRef.current;
                // Only overwrite local if user didn't drag after fetch started AND remote is newer.
                if (latestLocal.updatedAt >= loadGenTimestamp) return;
                if (remote.updatedAt > latestLocal.updatedAt) {
                    stateRef.current = remote;
                    writeLocalUserTaskOrder(actorKey, scopeKey, viewMode, remote);
                    setOrderState(remote);
                } else if (latestLocal.updatedAt > remote.updatedAt) {
                    void saveRemoteRef.current(scopeKey, viewMode, latestLocal).catch(() => undefined);
                }
            })
            .catch(() => undefined);

        return () => {
            cancelled = true;
        };
    }, [actorKey, scopeKey, viewMode, legacyStorageKey, enabled, flushSave]);

    // Flush unsaved drag on page hide or unmount so fast navigation never drops it.
    useEffect(() => {
        const handlePageHide = () => {
            const cur = activeTupleRef.current;
            if (cur.enabled) flushSave(cur.scopeKey, cur.viewMode, stateRef.current);
        };
        window.addEventListener('pagehide', handlePageHide);
        return () => {
            window.removeEventListener('pagehide', handlePageHide);
            handlePageHide();
        };
    }, [flushSave]);

    const commitOrder = useCallback(
        (nextOrUpdater: UserTaskOrderState | ((prev: UserTaskOrderState) => UserTaskOrderState)) => {
            const prev = stateRef.current;
            const rawNext = typeof nextOrUpdater === 'function' ? nextOrUpdater(prev) : nextOrUpdater;
            const next: UserTaskOrderState = {
                ranks: rawNext.ranks,
                updatedAt: rawNext.updatedAt || Date.now(),
            };
            stateRef.current = next;
            setOrderState(next);

            const cur = activeTupleRef.current;
            writeLocalUserTaskOrder(cur.actorKey, cur.scopeKey, cur.viewMode, next);

            if (!cur.enabled || !cur.actorKey || cur.actorKey === 'anon') return;
            pendingRemoteFlushRef.current = true;
            if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
            saveTimerRef.current = setTimeout(() => {
                saveTimerRef.current = null;
                flushSave(cur.scopeKey, cur.viewMode, stateRef.current);
            }, SAVE_DEBOUNCE_MS);
        },
        [flushSave],
    );

    const resetOrder = useCallback(() => {
        const resetState: UserTaskOrderState = { ranks: {}, updatedAt: Date.now() };
        stateRef.current = resetState;
        setOrderState(resetState);

        const cur = activeTupleRef.current;
        writeLocalUserTaskOrder(cur.actorKey, cur.scopeKey, cur.viewMode, resetState);
        if (legacyStorageKey && typeof window !== 'undefined') {
            try {
                window.localStorage.removeItem(legacyStorageKey);
            } catch {
                // ignore
            }
        }
        if (cur.enabled && cur.actorKey && cur.actorKey !== 'anon') {
            pendingRemoteFlushRef.current = true;
            flushSave(cur.scopeKey, cur.viewMode, resetState);
        }
    }, [flushSave, legacyStorageKey]);

    const hasCustomOrder = useMemo(() => Object.keys(orderState.ranks).length > 0, [orderState.ranks]);

    return {
        orderState,
        hasCustomOrder,
        commitOrder,
        resetOrder,
    };
}
