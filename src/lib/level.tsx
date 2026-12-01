import type { ReactNode } from 'react'
import { useSettings } from '@/services/settings'
import type { Settings } from '@/types/models'

/**
 * Experience level: one setting (Settings → Experience level) that every section can read.
 *  - beginner     essentials only, with plain-language guidance
 *  - intermediate everyday options (the default)
 *  - advanced     every option and metric
 * Sections decide what each level shows; nothing is ever deleted, only hidden, and the level can be changed at any time.
 */
export type Level = Settings['level']
export const LEVELS: { id: Level; label: string; hint: string }[] = [
  { id: 'beginner', label: 'Beginner', hint: 'Just the essentials, with short guides that explain each screen.' },
  { id: 'intermediate', label: 'Intermediate', hint: 'Everyday options and the most useful numbers. Recommended.' },
  { id: 'advanced', label: 'Advanced', hint: 'Every option, metric and detail, without the beginner guides.' },
]
const RANK: Record<Level, number> = { beginner: 0, intermediate: 1, advanced: 2 }

/** True when `level` is at least `min` (e.g. atLeast('advanced', 'intermediate') === true). */
export const atLeast = (level: Level, min: Level) => RANK[level] >= RANK[min]
/** Any unknown stored value falls back to the default, so old or hand-edited settings can't break a screen. */
export const normaliseLevel = (v: unknown): Level => (v === 'beginner' || v === 'advanced' ? v : 'intermediate')

export function useLevel(): Level { return normaliseLevel(useSettings().level) }

/** Renders children only for users at `min` level or above (`max` optionally hides it again for higher levels, e.g. beginner-only guides). */
export function Level({ min = 'beginner', max = 'advanced', children }: { min?: Level; max?: Level; children: ReactNode }) {
  const level = useLevel()
  return atLeast(level, min) && RANK[level] <= RANK[max] ? <>{children}</> : null
}
