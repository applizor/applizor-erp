'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ApiCollectionNode, ApiDocRecord, ApiEnvironmentRecord } from '@/lib/api/api-workspace';
import {
    computeNextSelectionAfterTabClose,
    getCurrentApiActorKey,
    normalizeWorkspaceSessionState,
    pickNewerWorkspaceSession,
    readLocalWorkspaceSession,
    reconcileSessionWithTree,
    upsertOpenTab,
    writeLocalWorkspaceSession,
    type ApiOpenRequestTab,
    type ApiRequestInnerTab,
    type ApiSessionExecutionMode,
    type ApiWorkspaceSelection,
    type ApiWorkspaceUserSessionState,
} from '@/lib/api/api-workspace-session';

interface UseApiWorkspaceSessionOptions {
    projectId: string;
    actorKeyHint?: string | null;
    deepLinkRequestId?: string | null;
    loadRemoteSession?: (projectId: string) => Promise<{ state: unknown | null; updatedAt: string | null }>;
    saveRemoteSession: (projectId: string, state: ApiWorkspaceUserSessionState) => Promise<unknown>;
}

export function useApiWorkspaceSession({
    projectId,
    actorKeyHint,
    deepLinkRequestId,
    loadRemoteSession,
    saveRemoteSession,
}: UseApiWorkspaceSessionOptions) {
    const actorKey = useMemo(() => {
        if (actorKeyHint) return actorKeyHint;
        return getCurrentApiActorKey();
    }, [actorKeyHint]);

    const [selection, setSelectionState] = useState<ApiWorkspaceSelection>(null);
    const [openRequestTabs, setOpenRequestTabsState] = useState<ApiOpenRequestTab[]>([]);
    const [selectedEnvId, setSelectedEnvIdState] = useState<string>('');
    const [executionMode, setExecutionModeState] = useState<ApiSessionExecutionMode>('server');
    const [requestInnerTabs, setRequestInnerTabsState] = useState<Record<string, ApiRequestInnerTab>>({});

    const stateRef = useRef<ApiWorkspaceUserSessionState>({
        openRequestTabs: [],
        selection: null,
        selectedEnvId: '',
        executionMode: 'server',
        requestInnerTabs: {},
        updatedAt: 0,
    });
    const sessionReadyRef = useRef(false);
    const userInteractedRef = useRef(false);
    const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const lastSavedSerializedRef = useRef<string>('');
    const treeContextRef = useRef<{
        collections: ApiCollectionNode[];
        docs: ApiDocRecord[];
        environments: ApiEnvironmentRecord[];
        remoteRawState?: unknown;
    } | null>(null);

    const persistSnapshot = useCallback(
        (snapshot: ApiWorkspaceUserSessionState, flushRemote = false) => {
            stateRef.current = snapshot;
            if (!projectId) return;
            writeLocalWorkspaceSession(projectId, actorKey, snapshot);
            if (!sessionReadyRef.current) return;

            const serialized = JSON.stringify({
                t: snapshot.openRequestTabs,
                s: snapshot.selection,
                e: snapshot.selectedEnvId ?? '',
                m: snapshot.executionMode ?? 'server',
                i: snapshot.requestInnerTabs ?? {},
            });
            if (!flushRemote && serialized === lastSavedSerializedRef.current) return;

            if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
            if (flushRemote) {
                lastSavedSerializedRef.current = serialized;
                saveRemoteSession(projectId, snapshot).catch(() => undefined);
                return;
            }
            saveTimerRef.current = setTimeout(() => {
                saveTimerRef.current = null;
                lastSavedSerializedRef.current = serialized;
                saveRemoteSession(projectId, stateRef.current).catch(() => undefined);
            }, 350);
        },
        [projectId, actorKey, saveRemoteSession],
    );

    const commitUpdate = useCallback(
        (
            updater: (prev: ApiWorkspaceUserSessionState) => Omit<ApiWorkspaceUserSessionState, 'updatedAt'>,
            markInteracted = true,
        ) => {
            if (markInteracted) userInteractedRef.current = true;
            const nextPartial = updater(stateRef.current);
            const snapshot: ApiWorkspaceUserSessionState = {
                ...nextPartial,
                updatedAt: Date.now(),
            };
            setOpenRequestTabsState(snapshot.openRequestTabs);
            setSelectionState(snapshot.selection);
            setSelectedEnvIdState(snapshot.selectedEnvId ?? '');
            setExecutionModeState(snapshot.executionMode ?? 'server');
            setRequestInnerTabsState(snapshot.requestInnerTabs ?? {});
            persistSnapshot(snapshot, false);
        },
        [persistSnapshot],
    );

    const applyTreeAndSession = useCallback(
        (
            collections: ApiCollectionNode[],
            docs: ApiDocRecord[],
            environments: ApiEnvironmentRecord[],
            remoteRawState?: unknown,
        ) => {
            const local = readLocalWorkspaceSession(projectId, actorKey);
            const remote = normalizeWorkspaceSessionState(remoteRawState);

            const candidate =
                sessionReadyRef.current || userInteractedRef.current
                    ? stateRef.current
                    : pickNewerWorkspaceSession(local, remote);

            const reconciled = reconcileSessionWithTree(
                candidate,
                collections,
                docs,
                environments,
                sessionReadyRef.current ? null : deepLinkRequestId,
            );

            const snapshot: ApiWorkspaceUserSessionState = {
                openRequestTabs: reconciled.openRequestTabs,
                selection: reconciled.selection,
                selectedEnvId: reconciled.selectedEnvId,
                executionMode: reconciled.executionMode,
                requestInnerTabs: reconciled.requestInnerTabs,
                updatedAt: candidate?.updatedAt || Date.now(),
            };

            const wasReady = sessionReadyRef.current;
            sessionReadyRef.current = true;
            stateRef.current = snapshot;
            setOpenRequestTabsState(snapshot.openRequestTabs);
            setSelectionState(snapshot.selection);
            setSelectedEnvIdState(snapshot.selectedEnvId ?? '');
            setExecutionModeState(snapshot.executionMode ?? 'server');
            setRequestInnerTabsState(snapshot.requestInnerTabs ?? {});
            writeLocalWorkspaceSession(projectId, actorKey, snapshot);

            if (!wasReady) {
                const remoteSerialized = remote
                    ? JSON.stringify({
                          t: remote.openRequestTabs,
                          s: remote.selection,
                          e: remote.selectedEnvId ?? '',
                          m: remote.executionMode ?? 'server',
                          i: remote.requestInnerTabs ?? {},
                      })
                    : '';
                const curSerialized = JSON.stringify({
                    t: snapshot.openRequestTabs,
                    s: snapshot.selection,
                    e: snapshot.selectedEnvId ?? '',
                    m: snapshot.executionMode ?? 'server',
                    i: snapshot.requestInnerTabs ?? {},
                });
                if (remoteSerialized && remoteSerialized === curSerialized) {
                    lastSavedSerializedRef.current = curSerialized;
                } else if (
                    snapshot.openRequestTabs.length > 0 ||
                    snapshot.selection !== null ||
                    remote !== null
                ) {
                    persistSnapshot(snapshot, true);
                } else {
                    lastSavedSerializedRef.current = curSerialized;
                }
            }
        },
        [projectId, actorKey, deepLinkRequestId, persistSnapshot],
    );

    // Pre-hydrate synchronously from per-user localStorage on mount or actor change
    useEffect(() => {
        if (!projectId) return;
        sessionReadyRef.current = false;
        userInteractedRef.current = false;
        lastSavedSerializedRef.current = '';
        const local = readLocalWorkspaceSession(projectId, actorKey);
        if (local) {
            stateRef.current = local;
            setOpenRequestTabsState(local.openRequestTabs);
            setSelectionState(local.selection);
            setSelectedEnvIdState(local.selectedEnvId ?? '');
            setExecutionModeState(local.executionMode ?? 'server');
            setRequestInnerTabsState(local.requestInnerTabs ?? {});
        } else {
            stateRef.current = {
                openRequestTabs: [],
                selection: null,
                selectedEnvId: '',
                executionMode: 'server',
                requestInnerTabs: {},
                updatedAt: 0,
            };
            setOpenRequestTabsState([]);
            setSelectionState(null);
            setSelectedEnvIdState('');
            setExecutionModeState('server');
            setRequestInnerTabsState({});
        }

        // If the tree already loaded while actorKey upgraded (e.g. anonymous -> staff:id), re-reconcile
        const existingTree = treeContextRef.current;
        if (existingTree) {
            let cancelled = false;
            (async () => {
                let nextRemote = existingTree.remoteRawState;
                if (loadRemoteSession) {
                    try {
                        const res = await loadRemoteSession(projectId);
                        nextRemote = res?.state ?? null;
                    } catch {
                        // ignore
                    }
                }
                if (!cancelled) {
                    applyTreeAndSession(
                        existingTree.collections,
                        existingTree.docs,
                        existingTree.environments,
                        nextRemote,
                    );
                }
            })();
            return () => {
                cancelled = true;
            };
        }
    }, [projectId, actorKey, applyTreeAndSession, loadRemoteSession]);

    // Flush any pending remote session save before page unload / tab hide
    useEffect(() => {
        const flush = () => {
            if (!sessionReadyRef.current || !projectId) return;
            writeLocalWorkspaceSession(projectId, actorKey, stateRef.current);
            if (saveTimerRef.current) {
                clearTimeout(saveTimerRef.current);
                saveTimerRef.current = null;
                saveRemoteSession(projectId, stateRef.current).catch(() => undefined);
            }
        };
        const onVisibility = () => {
            if (document.visibilityState === 'hidden') flush();
        };
        window.addEventListener('beforeunload', flush);
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            flush();
            window.removeEventListener('beforeunload', flush);
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, [projectId, actorKey, saveRemoteSession]);

    const hydrateAfterTreeLoad = useCallback(
        (
            collections: ApiCollectionNode[],
            docs: ApiDocRecord[],
            environments: ApiEnvironmentRecord[],
            remoteRawState?: unknown,
        ) => {
            treeContextRef.current = {
                collections,
                docs,
                environments,
                remoteRawState:
                    remoteRawState !== undefined ? remoteRawState : treeContextRef.current?.remoteRawState,
            };
            applyTreeAndSession(collections, docs, environments, treeContextRef.current.remoteRawState);
        },
        [applyTreeAndSession],
    );

    const setSelection = useCallback(
        (next: ApiWorkspaceSelection, meta?: { name?: string; method?: string }) => {
            commitUpdate((prev) => {
                let nextTabs = prev.openRequestTabs;
                if (next?.kind === 'request' && meta?.name) {
                    nextTabs = upsertOpenTab(nextTabs, {
                        id: next.id,
                        name: meta.name,
                        method: meta.method || 'GET',
                    });
                }
                return { ...prev, selection: next, openRequestTabs: nextTabs };
            });
        },
        [commitUpdate],
    );

    const upsertTabMeta = useCallback(
        (tab: ApiOpenRequestTab) => {
            commitUpdate(
                (prev) => ({
                    ...prev,
                    openRequestTabs: upsertOpenTab(prev.openRequestTabs, tab),
                }),
                false,
            );
        },
        [commitUpdate],
    );

    const closeTab = useCallback(
        (tabId: string) => {
            commitUpdate((prev) => {
                const { nextTabs, nextSelection } = computeNextSelectionAfterTabClose(
                    prev.openRequestTabs,
                    tabId,
                    prev.selection,
                );
                return { ...prev, openRequestTabs: nextTabs, selection: nextSelection };
            });
        },
        [commitUpdate],
    );

    const closeAllTabs = useCallback(() => {
        commitUpdate((prev) => ({
            ...prev,
            openRequestTabs: [],
            selection: prev.selection?.kind === 'request' ? null : prev.selection,
        }));
    }, [commitUpdate]);

    const removeSelectionAndTabIfDeleted = useCallback(
        (kind: 'collection' | 'folder' | 'request' | 'doc', id: string) => {
            commitUpdate((prev) => {
                if (kind === 'request') {
                    const { nextTabs, nextSelection } = computeNextSelectionAfterTabClose(
                        prev.openRequestTabs,
                        id,
                        prev.selection,
                    );
                    const nextInner = { ...(prev.requestInnerTabs ?? {}) };
                    delete nextInner[id];
                    return {
                        ...prev,
                        openRequestTabs: nextTabs,
                        selection: nextSelection,
                        requestInnerTabs: nextInner,
                    };
                }
                const nextSelection =
                    prev.selection?.kind === kind && prev.selection.id === id ? null : prev.selection;
                return { ...prev, selection: nextSelection };
            });
        },
        [commitUpdate],
    );

    const setSelectedEnvId = useCallback(
        (envId: string) => {
            commitUpdate((prev) => ({ ...prev, selectedEnvId: envId }));
        },
        [commitUpdate],
    );

    const setExecutionMode = useCallback(
        (mode: ApiSessionExecutionMode) => {
            commitUpdate((prev) => ({ ...prev, executionMode: mode }));
        },
        [commitUpdate],
    );

    const setRequestInnerTab = useCallback(
        (requestId: string, tab: ApiRequestInnerTab) => {
            commitUpdate((prev) => {
                if (prev.requestInnerTabs?.[requestId] === tab) return prev;
                return {
                    ...prev,
                    requestInnerTabs: {
                        ...(prev.requestInnerTabs ?? {}),
                        [requestId]: tab,
                    },
                };
            });
        },
        [commitUpdate],
    );

    return {
        actorKey,
        selection,
        openRequestTabs,
        selectedEnvId,
        executionMode,
        requestInnerTabs,
        hydrateAfterTreeLoad,
        setSelection,
        upsertTabMeta,
        closeTab,
        closeAllTabs,
        removeSelectionAndTabIfDeleted,
        setSelectedEnvId,
        setExecutionMode,
        setRequestInnerTab,
    };
}
