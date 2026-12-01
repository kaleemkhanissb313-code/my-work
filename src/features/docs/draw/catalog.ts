import type { LucideIcon } from 'lucide-react'
import {
  AreaChart, BarChart3, BarChartHorizontal, Brush, CircleDot, Eraser, Highlighter, Hash, ListTree, MessageCircle, MessageSquare, Network, Pencil, PenTool,
  PieChart, Shapes, StickyNote, Strikethrough, Type, Underline, Workflow, LineChart, ChevronsRight, Minus, MoveRight, Spline, CornerDownRight, Pen,
} from 'lucide-react'
import type { ChartKind, Dash, DiagramKind, LineKind, PenTool as Pen_, ShapeKind, TextKind } from './model'

export type Cat = 'select' | 'shapes' | 'lines' | 'draw' | 'text' | 'diagrams' | 'charts'

export type Tool =
  | { k: 'select' }
  | { k: 'shape'; kind: ShapeKind | TextKind; deco?: '' | 'underline' | 'strike' }
  | { k: 'line'; kind: LineKind; head: boolean; tail: boolean; dash: Dash; axis?: 'h' | 'v' }
  | { k: 'pen'; pen: Pen_ }
  | { k: 'eraser' }

export interface Initial { cat: Cat; tool?: Tool; add?: { type: 'diagram'; kind: DiagramKind } | { type: 'chart'; kind: ChartKind } }
export interface CatalogItem { id: string; label: string; icon?: LucideIcon; shape?: ShapeKind; initial: Initial }
export interface CatalogCategory { id: Exclude<Cat, 'select'>; label: string; icon: LucideIcon; items: CatalogItem[] }

const SHAPE_LABELS: Record<ShapeKind, string> = {
  rect: 'Rectangle', square: 'Square', rounded: 'Rounded rectangle', circle: 'Circle', oval: 'Oval', triangle: 'Triangle', rtriangle: 'Right triangle', diamond: 'Diamond',
  pentagon: 'Pentagon', hexagon: 'Hexagon', octagon: 'Octagon', star: 'Star', heart: 'Heart', cloud: 'Cloud', moon: 'Moon', sun: 'Sun', parallelogram: 'Parallelogram',
  trapezoid: 'Trapezoid', cross: 'Cross', arrowBlock: 'Block arrow', chevron: 'Chevron',
}
const line = (id: string, label: string, icon: LucideIcon, tool: Extract<Tool, { k: 'line' }>): CatalogItem => ({ id, label, icon, initial: { cat: 'lines', tool } })
const text = (id: string, label: string, icon: LucideIcon, kind: TextKind, deco: '' | 'underline' | 'strike' = ''): CatalogItem => ({ id, label, icon, initial: { cat: 'text', tool: { k: 'shape', kind, deco } } })
const pen = (id: string, label: string, icon: LucideIcon, p: Pen_): CatalogItem => ({ id, label, icon, initial: { cat: 'draw', tool: { k: 'pen', pen: p } } })

export const CATALOG: CatalogCategory[] = [
  { id: 'shapes', label: 'Shapes', icon: Shapes, items: (Object.keys(SHAPE_LABELS) as ShapeKind[]).map((k) => ({ id: k, label: SHAPE_LABELS[k], shape: k, initial: { cat: 'shapes', tool: { k: 'shape', kind: k } } })) },
  {
    id: 'lines', label: 'Lines & arrows', icon: MoveRight, items: [
      line('straight', 'Straight line', Minus, { k: 'line', kind: 'straight', head: false, tail: false, dash: 'solid' }),
      line('horizontal', 'Horizontal line', Minus, { k: 'line', kind: 'straight', head: false, tail: false, dash: 'solid', axis: 'h' }),
      line('vertical', 'Vertical line', Minus, { k: 'line', kind: 'straight', head: false, tail: false, dash: 'solid', axis: 'v' }),
      line('curved', 'Curved line', Spline, { k: 'line', kind: 'curved', head: false, tail: false, dash: 'solid' }),
      line('elbow', 'Connector', CornerDownRight, { k: 'line', kind: 'elbow', head: true, tail: false, dash: 'solid' }),
      { id: 'freeform', label: 'Freeform line', icon: Pen, initial: { cat: 'lines', tool: { k: 'pen', pen: 'free' } } },
      line('arrow', 'Single arrow', MoveRight, { k: 'line', kind: 'straight', head: true, tail: false, dash: 'solid' }),
      line('arrow2', 'Double arrow', ChevronsRight, { k: 'line', kind: 'straight', head: true, tail: true, dash: 'solid' }),
      line('dashed', 'Dashed line', Minus, { k: 'line', kind: 'straight', head: false, tail: false, dash: 'dashed' }),
      line('dotted', 'Dotted line', Minus, { k: 'line', kind: 'straight', head: false, tail: false, dash: 'dotted' }),
    ],
  },
  {
    id: 'draw', label: 'Drawing', icon: Pencil, items: [
      pen('pencil', 'Pencil', Pencil, 'pencil'), pen('pen', 'Pen', PenTool, 'pen'), pen('highlighter', 'Highlighter', Highlighter, 'highlighter'), pen('brush', 'Brush', Brush, 'brush'),
      { id: 'eraser', label: 'Eraser', icon: Eraser, initial: { cat: 'draw', tool: { k: 'eraser' } } },
      pen('free', 'Freehand drawing', Pen, 'free'),
      { id: 'shapedraw', label: 'Shape drawing', icon: Shapes, initial: { cat: 'shapes', tool: { k: 'shape', kind: 'rect' } } },
    ],
  },
  {
    id: 'text', label: 'Text & notes', icon: Type, items: [
      text('textbox', 'Text box', Type, 'text'), text('sticky', 'Sticky note', StickyNote, 'sticky'), text('comment', 'Comment', MessageCircle, 'comment'),
      text('callout', 'Callout box', MessageSquare, 'callout'), text('bubble', 'Speech bubble', MessageCircle, 'bubble'), text('label', 'Numbered label', Hash, 'label'),
      text('underline', 'Underlined text', Underline, 'text', 'underline'), text('strike', 'Strike-through text', Strikethrough, 'text', 'strike'),
    ],
  },
  {
    id: 'diagrams', label: 'Diagrams', icon: Workflow, items: ([
      ['flowchart', 'Flowchart', Workflow], ['mindmap', 'Mind map', Network], ['orgchart', 'Org chart', ListTree], ['process', 'Process', ChevronsRight], ['timeline', 'Timeline', Minus], ['venn', 'Venn diagram', CircleDot],
    ] as [DiagramKind, string, LucideIcon][]).map(([kind, label, icon]) => ({ id: kind, label, icon, initial: { cat: 'diagrams' as const, add: { type: 'diagram' as const, kind } } })),
  },
  {
    id: 'charts', label: 'Charts', icon: BarChart3, items: ([
      ['bar', 'Bar chart', BarChart3], ['hbar', 'Horizontal bars', BarChartHorizontal], ['line', 'Line chart', LineChart], ['area', 'Area chart', AreaChart], ['pie', 'Pie chart', PieChart], ['donut', 'Donut chart', CircleDot],
    ] as [ChartKind, string, LucideIcon][]).map(([kind, label, icon]) => ({ id: kind, label, icon, initial: { cat: 'charts' as const, add: { type: 'chart' as const, kind } } })),
  },
]
export const SHAPE_NAME = SHAPE_LABELS
