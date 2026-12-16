// Single source of truth for plan limits.
// Used by /api/team, /api/team/invite, /api/team/accept and /api/brand.
export const SEAT_LIMITS: Record<string, number> = {
  free: 1,
  freelancer: 1,
  agency: 5,
  studio: 10,
}

export function getSeatLimit(plan: string): number {
  return SEAT_LIMITS[plan] ?? 1
}

// Plans that can replace SendCleared branding on client approval pages.
export const WHITE_LABEL_PLANS = ['agency', 'studio']

export function canWhiteLabel(plan: string): boolean {
  return WHITE_LABEL_PLANS.includes(plan)
}
