import { useLiveQuery } from 'dexie-react-hooks'
import { addDays } from 'date-fns'
import { Sparkles } from 'lucide-react'
import { Bar, BarChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { db } from '@/lib/db'
import { Card, CardTitle } from '@/components/ui'
import { fmtDate, toISODate } from '@/lib/dates'

/**
 * Split out of Dashboard so Recharts is not in the first-load path. It was ~150 KB gzipped,
 * modulepreloaded and pulled in by the dashboard chunk, for one card that is empty until there is
 * something to plot. It now loads only when this widget actually renders.
 */
export default function ChartWidget() {
  const data = useLiveQuery(async () => {
    const days = Array.from({ length: 7 }, (_, i) => toISODate(addDays(new Date(), i - 6)))
    const tasks = (await db.tasks.toArray()).filter((t) => !t.deletedAt && t.completedAt)
    const sessions = (await db.timerSessions.where('startedAt').aboveOrEqual(addDays(new Date(), -7).getTime()).toArray()).filter((s) => !s.deletedAt)
    return days.map((d) => ({
      day: fmtDate(d, 'EEE'),
      completed: tasks.filter((t) => toISODate(new Date(t.completedAt!)) === d).length,
      hours: +(sessions.filter((s) => toISODate(new Date(s.startedAt)) === d).reduce((a, s) => a + s.durationMs, 0) / 3_600_000).toFixed(2),
    }))
  }, [])
  const empty = data?.every((d) => !d.completed && !d.hours)
  return (
    <Card className="lg:col-span-2"><CardTitle icon={Sparkles}>Productivity — last 7 days</CardTitle>
      {!data ? null : empty ? <p className="py-6 text-center text-sm text-muted">Complete tasks or track time to see your productivity chart. (No sample data is shown.)</p> : (
        <div className="h-48" role="img" aria-label="Bar chart of tasks completed and hours tracked per day for the last 7 days">
          <ResponsiveContainer>
            <BarChart data={data}>
              <XAxis dataKey="day" stroke="rgb(var(--muted))" fontSize={12} tickLine={false} axisLine={false} />
              <YAxis stroke="rgb(var(--muted))" fontSize={12} tickLine={false} axisLine={false} width={28} allowDecimals={false} />
              <Tooltip contentStyle={{ background: 'rgb(var(--surface))', border: '1px solid rgb(var(--line))', borderRadius: 12 }} cursor={{ fill: 'rgb(var(--raised))' }} />
              <Bar dataKey="completed" name="Tasks completed" fill="rgb(var(--accent))" radius={[6, 6, 0, 0]} />
              <Bar dataKey="hours" name="Hours tracked" fill="rgb(var(--accent2))" radius={[6, 6, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  )
}
