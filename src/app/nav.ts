import {
  Briefcase, Calculator, CalendarDays, CheckSquare, FileText, FolderKanban, GanttChart, Hash, Heart, Home,
  Image, ImagePlus, LayoutDashboard, Link2, Lock, NotebookPen, Palette, Settings, ShieldCheck, Timer, Trash2, Type, LayoutTemplate, type LucideIcon,
  Share2, Sheet, UserCheck,
} from 'lucide-react'

export interface NavLeaf { id: string; label: string; path: string; icon: LucideIcon; shortcut?: string; desc?: string }
export interface NavGroup { id: string; label: string; icon: LucideIcon; path?: string; tone?: string; section?: SectionId; children?: NavLeaf[] }

/** Sidebar sections. A group without one continues the previous section. */
export type SectionId = 'main' | 'workspace' | 'tools' | 'system'
export const SECTIONS: { id: SectionId; label: string }[] = [
  { id: 'main', label: 'Main' },
  { id: 'workspace', label: 'Workspace' },
  { id: 'tools', label: 'Tools' },
  { id: 'system', label: 'System' },
]

/** Sidebar structure (grouped as requested). Modules can be hidden per user in Settings. */
export const NAV: NavGroup[] = [
  { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, path: '/', section: 'main' },
  { id: 'life', label: 'My Life', icon: Heart, path: '/life', tone: 'text-life' },
  { id: 'home', label: 'Home', icon: Home, path: '/home', tone: 'text-home' },
  { id: 'work', label: 'Work', icon: Briefcase, path: '/work', tone: 'text-work' },
  {
    id: 'pt', label: 'Projects & Tasks', icon: FolderKanban, children: [
      { id: 'projects', label: 'Projects', desc: 'Plan work, track progress and deadlines', path: '/projects', icon: FolderKanban },
      { id: 'tasks', label: 'Tasks', desc: 'Everything you need to do, in one board', path: '/tasks', icon: CheckSquare },
    ],
  },
  {
    id: 'ct', label: 'Calendar & Timelines', icon: CalendarDays, children: [
      { id: 'calendar', label: 'Calendar', desc: 'Events, reminders and recurring dates', path: '/calendar', icon: CalendarDays },
      { id: 'timelines', label: 'Timelines', desc: 'Gantt view of projects over time', path: '/timelines', icon: GanttChart },
    ],
  },
  {
    id: 'dn', label: 'Docs, Sheets & Notes', icon: FileText, section: 'workspace', children: [
      { id: 'documents', label: 'Documents', desc: 'Rich documents with folders and templates', path: '/documents', icon: FileText },
      { id: 'notes', label: 'Notes', desc: 'Quick notes, searchable and synced', path: '/notes', icon: NotebookPen },
      { id: 'sheets', label: 'Spreadsheets', desc: 'Grids with formulas, totals and CSV', path: '/sheets', icon: Sheet },
      { id: 'templates', label: 'Templates', desc: 'Reusable starting points for documents', path: '/templates', icon: LayoutTemplate },
    ],
  },
  {
    id: 'ml', label: 'Media & Links', icon: Image, children: [
      { id: 'media', label: 'Media Library', desc: 'Images, video and files kept privately', path: '/media', icon: Image },
      { id: 'studio', label: 'Image Studio', desc: 'Crop, adjust and export images', path: '/studio', icon: ImagePlus },
      { id: 'links', label: 'Links & Bookmarks', desc: 'Saved links with categories', path: '/links', icon: Link2 },
    ],
  },
  {
    id: 'tools', label: 'Tools & Calculations', icon: Calculator, section: 'tools', children: [
      { id: 'time', label: 'Time Tools', desc: 'Timers, Pomodoro and time tracking', path: '/time', icon: Timer },
      { id: 'calculator', label: 'Calculator', desc: 'Scientific, finance and unit conversion', path: '/calculator', icon: Calculator },
      { id: 'numbers', label: 'Number Tools', desc: 'Numbers in words, bases, stats and formats', path: '/numbers', icon: Hash },
      { id: 'colors', label: 'Colors', desc: 'Pick, convert, gradients, palettes, contrast', path: '/colors', icon: Palette },
      { id: 'text', label: 'Alphabet & Text', desc: 'Case, sort, clean, compare and count text', path: '/text', icon: Type },
    ],
  },
  { id: 'security', label: 'Security Center', icon: ShieldCheck, path: '/security', tone: 'text-secure', section: 'system' },
  { id: 'vault', label: 'Private Vault', icon: Lock, path: '/vault', tone: 'text-secure' },
  {
    id: 'settings-group', label: 'Settings', icon: Settings, children: [
      { id: 'settings', label: 'Settings', desc: 'Appearance, modules, data and integrations', path: '/settings', icon: Settings },
      { id: 'privacy', label: 'Privacy & Sharing', desc: 'Who can see what you shared', path: '/privacy', icon: Share2 },
      { id: 'access', label: 'Access Control', desc: 'Roles and per-feature permissions', path: '/access', icon: UserCheck },
      { id: 'trash', label: 'Trash', desc: 'Restore anything deleted in the last 30 days', path: '/trash', icon: Trash2 },
    ],
  },
]

export const ALL_LEAVES: NavLeaf[] = NAV.flatMap((g) => (g.children ? g.children : [{ id: g.id, label: g.label, path: g.path!, icon: g.icon }]))
/** Modules that can be hidden in Settings (core navigation is always available). */
export const HIDEABLE = ALL_LEAVES.filter((l) => !['dashboard', 'settings', 'trash', 'security', 'privacy', 'access'].includes(l.id))
