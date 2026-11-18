import type { ReactNode } from 'react'
import { useLevel } from '@/lib/level'

/**
 * Short "how it works" steps. Follows Settings → Experience level: open for beginners, collapsed for intermediate
 * users, and not shown to advanced users. (Older sections define their own copy of this pattern; new ones use this.)
 */
export function Guide({ title, steps, className = 'mb-3' }: { title: string; steps: ReactNode[]; className?: string }) {
  const level = useLevel()
  if (level === 'advanced') return null
  return (
    <details className={`card p-3 text-sm ${className}`} open={level === 'beginner'}>
      <summary className="cursor-pointer font-semibold">{title}</summary>
      <ol className="mt-2 list-decimal space-y-1 ps-5 text-muted">{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
    </details>
  )
}
