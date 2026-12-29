'use client';

import type { PortalProjectRole, ProjectClientMemberFlags } from './api/portal-team';
import { useEffect, useState } from 'react';

/**
 * Portal actor + role-flag helper (Portal Team feature, plan P6).
 *
 * Portal sessions do saal me divide hote hain:
 *  - `client`        → main client (client admin). Sab kuch kar sakta hai.
 *  - `client_member` → client team member. Har project par alag flags
 *                      (`canManageTasks`, `canReviewMilestones`, `canUploadDocuments`, `canComment`).
 *
 * Actor shape `localStorage.user` se aata hai, jo portal login response
 * (`backend/src/controllers/client.auth.controller.ts`) set karta hai:
 *   main:   { type: 'client', isMainClient: true, canManageTasks: true, ... }
 *   member: { type: 'client_member', isMainClient: false, projects: [{ projectId, role, canManageTasks, ... }] }
 *
 * Purani portal sessions (feature se pehle ke tokens) me `type` nahi hota — unhe
 * backwards-compatible main client maana jata hai taaki existing clients lock out na ho.
 */

export type PortalAction = 'manageTasks' | 'reviewMilestones' | 'uploadDocuments' | 'comment';

export interface PortalActor {
  actorType: 'client' | 'client_member';
  isMainClient: boolean;
  clientId: string | null;
  memberId: string | null;
  name: string | null;
  email: string | null;
  projectRoles: PortalProjectRole[];
}

const ACTION_FLAG: Record<PortalAction, keyof ProjectClientMemberFlags> = {
  manageTasks: 'canManageTasks',
  reviewMilestones: 'canReviewMilestones',
  uploadDocuments: 'canUploadDocuments',
  comment: 'canComment',
};

export function getPortalActor(): PortalActor | null {
  if (typeof window === 'undefined') return null;

  try {
    const raw = localStorage.getItem('user');
    if (!raw || raw === 'undefined') return null;

    const user = JSON.parse(raw);
    if (!user || typeof user !== 'object') return null;

    const actorType: PortalActor['actorType'] =
      user.type === 'client_member' ? 'client_member' : 'client';

    return {
      actorType,
      // `isMainClient` explicitly false ho tabhi member maano; purane payloads me field nahi hoti.
      isMainClient: actorType === 'client' && user.isMainClient !== false,
      clientId: user.clientId || (actorType === 'client' ? user.id : null) || null,
      memberId: actorType === 'client_member' ? user.memberId || user.id || null : null,
      name: user.name || null,
      email: user.email || null,
      projectRoles: Array.isArray(user.projects) ? user.projects : [],
    };
  } catch (error) {
    console.error('Failed to parse portal actor', error);
    return null;
  }
}

export function isMainClient(): boolean {
  return getPortalActor()?.isMainClient === true;
}

/** Member ka kisi ek project par role row (main client ke liye null). */
export function getProjectRole(projectId?: string): PortalProjectRole | null {
  if (!projectId) return null;
  const actor = getPortalActor();
  if (!actor || actor.isMainClient) return null;
  return actor.projectRoles.find((role) => role.projectId === projectId) || null;
}

/**
 * `projectId` diya to usi project ke flags check hote hain; na diya to "kisi bhi
 * project par allowed hai kya" (menu-level / project-less surfaces ke liye).
 */
export function canPortal(action: PortalAction, projectId?: string): boolean {
  const actor = getPortalActor();
  if (!actor) return false;
  if (actor.isMainClient) return true;

  const flag = ACTION_FLAG[action];

  if (projectId) {
    const role = actor.projectRoles.find((row) => row.projectId === projectId);
    return !!role?.[flag];
  }

  return actor.projectRoles.some((row) => !!row[flag]);
}

export const PORTAL_SESSION_EVENT = 'portal-session-updated';

/**
 * React hook wrapper: reads localStorage synchronously on client (PortalLayout
 * waits for client auth before rendering portal pages) and stays subscribed to
 * live `/portal/me` refreshes + cross-tab storage updates.
 */
export function usePortalPermission(
  action: PortalAction,
  projectId?: string,
  initial: boolean = false
): boolean {
  const [allowed, setAllowed] = useState<boolean>(() =>
    typeof window !== 'undefined' ? canPortal(action, projectId) : initial
  );

  useEffect(() => {
    const sync = () => setAllowed(canPortal(action, projectId));
    sync();
    window.addEventListener(PORTAL_SESSION_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(PORTAL_SESSION_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, [action, projectId]);

  return allowed;
}

/** Billing/financials surfaces sirf main client ke liye (locked billing rule). */
export function useIsMainClient(initial: boolean = false): boolean {
  const [isMain, setIsMain] = useState<boolean>(() =>
    typeof window !== 'undefined' ? isMainClient() : initial
  );

  useEffect(() => {
    const sync = () => setIsMain(isMainClient());
    sync();
    window.addEventListener(PORTAL_SESSION_EVENT, sync);
    window.addEventListener('storage', sync);
    return () => {
      window.removeEventListener(PORTAL_SESSION_EVENT, sync);
      window.removeEventListener('storage', sync);
    };
  }, []);

  return isMain;
}
