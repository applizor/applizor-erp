import api from '../api';

/**
 * Client Portal in-app notifications API.
 *
 * Source of truth (verified):
 * - `backend/src/routes/portal.routes.ts` (lines 103-106)
 * - `backend/src/controllers/portal-notification.controller.ts`
 * - `backend/prisma/schema.prisma` model `Notification`
 *
 *   GET  /portal/notifications?limit        -> { data: Notification[], unreadCount }
 *   GET  /portal/notifications/unread-count -> { count }   (doc contract: `unreadCount`)
 *   PUT  /portal/notifications/:id/read     -> Notification
 *   POST /portal/notifications/mark-all-read -> { success, count }
 *
 * Self-scoped: main client apne `client` rows, team member apne `client_member`
 * rows dekhta hai. UI ko is baare me kuch assume nahi karna padta.
 */

export type PortalNotificationRecipientType = 'user' | 'client_member' | 'client';

export interface PortalNotification {
  id: string;
  companyId: string;
  userId?: string | null;
  clientTeamMemberId?: string | null;
  clientId?: string | null;
  recipientType: PortalNotificationRecipientType | string;
  title: string;
  message: string;
  type: string;
  isRead: boolean;
  link?: string | null;
  createdAt: string;
}

export interface PortalNotificationListResponse {
  data: PortalNotification[];
  unreadCount: number;
}

/** Backend abhi `{ count }` deta hai; contract doc `{ unreadCount }` kehta hai — dono accept. */
interface PortalUnreadCountResponse {
  count?: number;
  unreadCount?: number;
}

/** Latest-first list. Backend default limit 50, max 100. */
export const getPortalNotifications = async (limit?: number): Promise<PortalNotificationListResponse> => {
  const { data } = await api.get<PortalNotificationListResponse>('/portal/notifications', {
    params: limit ? { limit } : undefined,
  });
  return data;
};

/** Bell badge ke liye unread count. */
export const getPortalUnreadCount = async (): Promise<number> => {
  const { data } = await api.get<PortalUnreadCountResponse>('/portal/notifications/unread-count');
  return data.unreadCount ?? data.count ?? 0;
};

/** Ek notification read mark karo (ownership backend me check hoti hai). */
export const markPortalNotificationRead = async (id: string): Promise<PortalNotification> => {
  const { data } = await api.put<PortalNotification>(`/portal/notifications/${encodeURIComponent(id)}/read`);
  return data;
};

/** Saari unread notifications read mark karo. */
export const markAllPortalNotificationsRead = async (): Promise<{ success: boolean; count: number }> => {
  const { data } = await api.post<{ success: boolean; count: number }>('/portal/notifications/mark-all-read');
  return data;
};
