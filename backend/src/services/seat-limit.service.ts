import prisma from '../prisma/client';
import { subscriptionExpiryMessage } from '../middleware/enforcePlanLimit';

export type SeatCheckResult =
  | { allowed: true }
  | { allowed: false; status: number; error: string };

/**
 * D5 — Invite seat rule (single source of truth for POST /auth/invite).
 *
 * - Seat = login account = User row of THIS company only (company-scoped query,
 *   cross-company leak nahi). Employee bina linked User ke login nahi ban sakta,
 *   aur employee creation apna `enforcePlanLimit('maxUsers')` already rakhta hai.
 * - Pending invites ka koi separate state nahi hai: `inviteUser` User ko
 *   synchronously create karta hai, isliye har successful invite khud count hota hai.
 * - Fail-closed (audit C-01/A1): subscription/plan na ho to deny.
 * - Status active|trial hona chahiye aur trialEndsAt/currentPeriodEnd non-expired
 *   (wahi date-aware rule jo `checkLimit`/`authenticate` use karte hain).
 * - Unlimited: TenantPlan me koi sentinel nahi hai; `maxUsers <= 0` = unlimited
 *   (superadmin plan UI 0 allow karta hai, aur app me "0 = Unlimited" convention hai).
 */
export async function checkInviteSeat(companyId: string): Promise<SeatCheckResult> {
  const subscription = await prisma.tenantSubscription.findUnique({
    where: { companyId },
    include: { plan: true },
  });

  if (!subscription || !subscription.plan) {
    return { allowed: false, status: 403, error: 'No active subscription. Contact admin.' };
  }

  if (subscription.status !== 'active' && subscription.status !== 'trial') {
    return { allowed: false, status: 403, error: `Subscription is ${subscription.status}. Contact admin.` };
  }

  const expiryMessage = subscriptionExpiryMessage(subscription);
  if (expiryMessage) {
    return { allowed: false, status: 403, error: expiryMessage };
  }

  const maxUsers = subscription.plan.maxUsers;
  if (maxUsers <= 0) {
    return { allowed: true };
  }

  const seatsUsed = await prisma.user.count({ where: { companyId } });
  if (seatsUsed >= maxUsers) {
    return {
      allowed: false,
      status: 403,
      error: `User limit reached (${maxUsers}/${maxUsers}). Upgrade your plan.`,
    };
  }

  return { allowed: true };
}
