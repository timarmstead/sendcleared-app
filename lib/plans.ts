// Single source of truth for plan seat limits.
// Used by /api/team, /api/team/invite and /api/team/accept.
export const SEAT_LIMITS: Record<string, number> = {
  free: 1,
  freelancer: 1,
  agency: 5,
  studio: 10,
}

export function getSeatLimit(plan: string): number {
  return SEAT_LIMITS[plan] ?? 1
}
