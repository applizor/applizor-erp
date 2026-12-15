-- MC-1: multi-country statutory engine foundation.
--
-- wageBaseType: 'gross' | 'basic'  -> kis wage par rule lagta hai (null = legacy name-matching fallback)
-- period:       'monthly' | 'annual' -> annual rules pehle wage x12 karke slab/ceiling compare karte hain,
--                                     phir amount /12 (monthly deduction)
-- slabMode:     'flat' | 'marginal'  -> marginal = progressive bands (har band ka sirf andar aaya hissa)
--
-- Existing rows ko defaults milte hain (gross/monthly/flat) jo purana India behaviour preserve karte hain.
ALTER TABLE "statutory_rules" ADD COLUMN "wageBaseType" TEXT DEFAULT 'gross',
ADD COLUMN "period" TEXT DEFAULT 'monthly',
ADD COLUMN "slabMode" TEXT DEFAULT 'flat';
