import { ChecklistItem, Note, Notebook, NoteType, Tag } from '../types/models';

export type MindMapGroupBy = 'NOTEBOOK' | 'TAG';
export type MindMapDirection = 'TREE_RIGHT' | 'RADIAL';

export type MindMapNodeKind = 'ROOT' | 'GROUP' | 'NOTE' | 'SUBITEM';

export interface MindMapNode {
  id: string;
  kind: MindMapNodeKind;
  label: string;
  subtitle?: string;
  color: string;
  x: number;
  y: number;
  width: number;
  height: number;
  level: 0 | 1 | 2 | 3;
  parentId: string | null;
  noteId?: number;
  notebookId?: number | null;
  noteType?: NoteType;
  isChecked?: boolean;
  isPinned?: boolean;
  hasChildren: boolean;
  childCount: number;
  tags?: string[];
}

export interface MindMapEdge {
  id: string;
  fromId: string;
  toId: string;
  color: string;
  kind: 'HIERARCHY' | 'CROSS_LINK';
  label?: string;
  fromNoteId?: number;
  toNoteId?: number;
  isExplicitLink?: boolean;
}

export interface MindMapGraph {
  nodes: MindMapNode[];
  edges: MindMapEdge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

interface TreeNodeRaw {
  id: string;
  kind: MindMapNodeKind;
  label: string;
  subtitle?: string;
  color: string;
  width: number;
  height: number;
  level: 0 | 1 | 2 | 3;
  noteId?: number;
  notebookId?: number | null;
  noteType?: NoteType;
  isChecked?: boolean;
  isPinned?: boolean;
  tags?: string[];
  children: TreeNodeRaw[];
}

const BRANCH_PALETTE = [
  '#4C8BF5', // Blue
  '#34A853', // Emerald
  '#E08A3C', // Warm Amber
  '#7C4DFF', // Violet
  '#00ACC1', // Cyan-Teal
  '#E91E63', // Rose
];

export function extractNoteSubItems(note: Note): { label: string; isChecked?: boolean }[] {
  const items: { label: string; isChecked?: boolean }[] = [];

  if (note.type === 'CHECKLIST' || (note.checklistJson && note.checklistJson !== '[]')) {
    try {
      const parsed = JSON.parse(note.checklistJson) as ChecklistItem[];
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          if (item.text?.trim()) {
            items.push({
              label: item.text.trim(),
              isChecked: item.isChecked,
            });
          }
          if (items.length >= 6) break;
        }
      }
    } catch {
      // Ignore invalid JSON
    }
  }

  if (items.length === 0 && note.content.trim()) {
    const lines = note.content.split('\n');
    for (const rawLine of lines) {
      const trimmed = rawLine.trim();
      if (!trimmed) continue;
      if (/^#{1,3}\s+/.test(trimmed)) {
        items.push({ label: trimmed.replace(/^#{1,3}\s+/, '').trim() });
      } else if (/^[-*]\s+/.test(trimmed)) {
        items.push({ label: trimmed.replace(/^[-*]\s+/, '').trim() });
      } else if (/^\d+\.\s+/.test(trimmed)) {
        items.push({ label: trimmed.replace(/^\d+\.\s+/, '').trim() });
      }
      if (items.length >= 5) break;
    }
  }

  return items;
}

function measureNodeWidth(
  label: string,
  baseWidth: number,
  maxWidth: number,
  options?: { uppercaseBold?: boolean; extraRightWidth?: number }
): number {
  const charWidth = options?.uppercaseBold ? 10.2 : 8.2;
  const extra = options?.extraRightWidth ?? 0;
  const estimated = Math.ceil(label.length * charWidth + 68 + extra);
  return Math.max(baseWidth, Math.min(maxWidth, estimated));
}

function computeSubtreeHeight(node: TreeNodeRaw, collapsedIds: Set<string>, vGap: number): number {
  if (collapsedIds.has(node.id) || node.children.length === 0) {
    return node.height;
  }
  const childrenHeight = node.children.reduce(
    (sum, child, idx) =>
      sum + computeSubtreeHeight(child, collapsedIds, vGap) + (idx > 0 ? vGap : 0),
    0
  );
  return Math.max(node.height, childrenHeight);
}

function layoutTreeRight(
  node: TreeNodeRaw,
  parentId: string | null,
  x: number,
  centerY: number,
  collapsedIds: Set<string>,
  hGapByLevel: number[],
  vGap: number,
  directionSign: 1 | -1,
  nodesOut: MindMapNode[],
  edgesOut: MindMapEdge[]
) {
  const isCollapsed = collapsedIds.has(node.id);
  const visibleChildren = isCollapsed ? [] : node.children;

  nodesOut.push({
    id: node.id,
    kind: node.kind,
    label: node.label,
    subtitle: node.subtitle,
    color: node.color,
    x,
    y: centerY,
    width: node.width,
    height: node.height,
    level: node.level,
    parentId,
    noteId: node.noteId,
    notebookId: node.notebookId,
    noteType: node.noteType,
    isChecked: node.isChecked,
    isPinned: node.isPinned,
    hasChildren: node.children.length > 0,
    childCount: node.children.length,
    tags: node.tags,
  });

  if (parentId) {
    edgesOut.push({
      id: `edge_${parentId}_${node.id}`,
      fromId: parentId,
      toId: node.id,
      color: node.color,
      kind: 'HIERARCHY',
    });
  }

  if (visibleChildren.length === 0) return;

  const childHeights = visibleChildren.map((c) => computeSubtreeHeight(c, collapsedIds, vGap));
  const totalHeight =
    childHeights.reduce((a, b) => a + b, 0) + vGap * (visibleChildren.length - 1);

  let cursorY = centerY - totalHeight / 2;
  const gapX = hGapByLevel[node.level] ?? 90;

  visibleChildren.forEach((child, index) => {
    const subH = childHeights[index];
    const childCenterY = cursorY + subH / 2;
    const childCenterX =
      directionSign === 1
        ? x + node.width / 2 + gapX + child.width / 2
        : x - node.width / 2 - gapX - child.width / 2;

    layoutTreeRight(
      child,
      node.id,
      childCenterX,
      childCenterY,
      collapsedIds,
      hGapByLevel,
      vGap,
      directionSign,
      nodesOut,
      edgesOut
    );

    cursorY += subH + vGap;
  });
}

export function buildMindMapGraph(params: {
  notes: Note[];
  notebooks: Notebook[];
  tags: Tag[];
  groupBy: MindMapGroupBy;
  direction: MindMapDirection;
  collapsedIds: Set<string>;
  showCrossLinks: boolean;
  rootTitle?: string;
}): MindMapGraph {
  const {
    notes,
    notebooks,
    tags,
    groupBy,
    direction,
    collapsedIds,
    showCrossLinks,
    rootTitle = 'MAIN IDEA',
  } = params;

  const groupNodes: TreeNodeRaw[] = [];

  if (groupBy === 'NOTEBOOK') {
    const notebookMap = new Map<number, Notebook>();
    notebooks.forEach((nb) => notebookMap.set(nb.id, nb));

    const grouped = new Map<string, { nb: Notebook | null; notes: Note[] }>();
    notebooks.forEach((nb) => {
      grouped.set(`nb_${nb.id}`, { nb, notes: [] });
    });

    const uncategorized: Note[] = [];
    notes.forEach((note) => {
      if (note.notebookId !== null && grouped.has(`nb_${note.notebookId}`)) {
        grouped.get(`nb_${note.notebookId}`)!.notes.push(note);
      } else {
        uncategorized.push(note);
      }
    });

    let colorIdx = 0;
    grouped.forEach(({ nb, notes: nbNotes }) => {
      if (!nb) return;
      if (nbNotes.length === 0 && notebooks.length > 0) {
        // Still show empty notebooks so structure is visible
      }
      const branchColor = nb.colorHex || BRANCH_PALETTE[colorIdx % BRANCH_PALETTE.length];
      colorIdx++;

      const noteRawChildren: TreeNodeRaw[] = nbNotes.map((note) => {
        const subItems = extractNoteSubItems(note);
        const noteLabel = note.title.trim() || 'Untitled Note';
        const noteTags = note.tagsCsv
          .split(',')
          .map((t) => t.trim())
          .filter(Boolean);
        return {
          id: `note_${note.id}`,
          kind: 'NOTE',
          label: noteLabel,
          subtitle: note.notebookName,
          color: branchColor,
          width: measureNodeWidth(noteLabel, 184, 360, {
            extraRightWidth: subItems.length > 0 ? 64 : 44,
          }),
          height: 42,
          level: 2,
          noteId: note.id,
          notebookId: note.notebookId,
          noteType: note.type,
          isPinned: note.isPinned,
          tags: noteTags,
          children: subItems.map((sub, sIdx) => ({
            id: `sub_${note.id}_${sIdx}`,
            kind: 'SUBITEM',
            label: sub.label,
            color: branchColor,
            width: measureNodeWidth(sub.label, 140, 300),
            height: 34,
            level: 3,
            noteId: note.id,
            isChecked: sub.isChecked,
            children: [],
          })),
        };
      });

      groupNodes.push({
        id: `group_nb_${nb.id}`,
        kind: 'GROUP',
        label: nb.name,
        subtitle: `${nbNotes.length} notes`,
        color: branchColor,
        width: measureNodeWidth(nb.name, 174, 420, {
          uppercaseBold: true,
          extraRightWidth: 58,
        }),
        height: 50,
        level: 1,
        notebookId: nb.id,
        children: noteRawChildren,
      });
    });

    if (uncategorized.length > 0) {
      const branchColor = '#64748B';
      groupNodes.push({
        id: 'group_uncategorized',
        kind: 'GROUP',
        label: 'Personal & Uncategorized',
        subtitle: `${uncategorized.length} notes`,
        color: branchColor,
        width: measureNodeWidth('Personal & Uncategorized', 184, 420, {
          uppercaseBold: true,
          extraRightWidth: 58,
        }),
        height: 50,
        level: 1,
        notebookId: null,
        children: uncategorized.map((note) => {
          const subItems = extractNoteSubItems(note);
          const noteLabel = note.title.trim() || 'Untitled Note';
          const noteTags = note.tagsCsv
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean);
          const noteColor =
            note.colorHex && note.colorHex.toUpperCase() !== '#FFFFFF'
              ? note.colorHex
              : branchColor;
          return {
            id: `note_${note.id}`,
            kind: 'NOTE',
            label: noteLabel,
            subtitle: 'Uncategorized',
            color: noteColor,
            width: measureNodeWidth(noteLabel, 184, 360, {
              extraRightWidth: subItems.length > 0 ? 64 : 44,
            }),
            height: 42,
            level: 2,
            noteId: note.id,
            notebookId: null,
            noteType: note.type,
            isPinned: note.isPinned,
            tags: noteTags,
            children: subItems.map((sub, sIdx) => ({
              id: `sub_${note.id}_${sIdx}`,
              kind: 'SUBITEM',
              label: sub.label,
              color: noteColor,
              width: measureNodeWidth(sub.label, 128, 220),
              height: 34,
              level: 3,
              noteId: note.id,
              isChecked: sub.isChecked,
              children: [],
            })),
          };
        }),
      });
    }
  } else {
    // Group by Tag (notes keep their parent folder color when assigned to a notebook)
    const notebookColorById = new Map<number, string>();
    notebooks.forEach((nb) => {
      if (nb.colorHex) notebookColorById.set(nb.id, nb.colorHex);
    });

    const tagGroups = new Map<string, { color: string; notes: Note[] }>();
    tags.forEach((t, idx) => {
      tagGroups.set(t.name.toLowerCase(), {
        color: t.colorHex || BRANCH_PALETTE[idx % BRANCH_PALETTE.length],
        notes: [],
      });
    });
    const untagged: Note[] = [];

    notes.forEach((note) => {
      const noteTags = note.tagsCsv
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean);
      if (noteTags.length === 0) {
        untagged.push(note);
      } else {
        const primary = noteTags[0];
        const key = primary.toLowerCase();
        if (!tagGroups.has(key)) {
          tagGroups.set(key, {
            color: BRANCH_PALETTE[tagGroups.size % BRANCH_PALETTE.length],
            notes: [],
          });
        }
        tagGroups.get(key)!.notes.push(note);
      }
    });

    tagGroups.forEach((entry, key) => {
      if (entry.notes.length === 0) return;
      const displayTag = tags.find((t) => t.name.toLowerCase() === key)?.name || key;
      groupNodes.push({
        id: `group_tag_${key}`,
        kind: 'GROUP',
        label: `#${displayTag}`,
        subtitle: `${entry.notes.length} notes`,
        color: entry.color,
        width: measureNodeWidth(`#${displayTag}`, 160, 380, {
          uppercaseBold: true,
          extraRightWidth: 32,
        }),
        height: 44,
        level: 1,
        children: entry.notes.map((note) => {
          const subItems = extractNoteSubItems(note);
          const noteLabel = note.title.trim() || 'Untitled Note';
          const noteColor =
            (note.notebookId !== null && notebookColorById.get(note.notebookId)) ||
            (note.colorHex && note.colorHex.toUpperCase() !== '#FFFFFF'
              ? note.colorHex
              : entry.color);
          return {
            id: `note_${note.id}`,
            kind: 'NOTE',
            label: noteLabel,
            subtitle: note.notebookName,
            color: noteColor,
            width: measureNodeWidth(noteLabel, 184, 360, {
              extraRightWidth: subItems.length > 0 ? 64 : 44,
            }),
            height: 42,
            level: 2,
            noteId: note.id,
            notebookId: note.notebookId,
            noteType: note.type,
            isPinned: note.isPinned,
            tags: note.tagsCsv
              .split(',')
              .map((t) => t.trim())
              .filter(Boolean),
            children: subItems.map((sub, sIdx) => ({
              id: `sub_${note.id}_${sIdx}`,
              kind: 'SUBITEM',
              label: sub.label,
              color: noteColor,
              width: measureNodeWidth(sub.label, 140, 300),
              height: 34,
              level: 3,
              noteId: note.id,
              isChecked: sub.isChecked,
              children: [],
            })),
          };
        }),
      });
    });

    if (untagged.length > 0) {
      groupNodes.push({
        id: 'group_untagged',
        kind: 'GROUP',
        label: 'Untagged Notes',
        subtitle: `${untagged.length} notes`,
        color: '#64748B',
        width: measureNodeWidth('Untagged Notes', 180, 380, {
          uppercaseBold: true,
          extraRightWidth: 32,
        }),
        height: 44,
        level: 1,
        children: untagged.map((note) => {
          const noteLabel = note.title.trim() || 'Untitled Note';
          const subItems = extractNoteSubItems(note);
          const noteColor =
            (note.notebookId !== null && notebookColorById.get(note.notebookId)) ||
            (note.colorHex && note.colorHex.toUpperCase() !== '#FFFFFF'
              ? note.colorHex
              : '#64748B');
          return {
            id: `note_${note.id}`,
            kind: 'NOTE',
            label: noteLabel,
            subtitle: note.notebookName,
            color: noteColor,
            width: measureNodeWidth(noteLabel, 184, 360, {
              extraRightWidth: subItems.length > 0 ? 64 : 44,
            }),
            height: 42,
            level: 2,
            noteId: note.id,
            notebookId: note.notebookId,
            noteType: note.type,
            isPinned: note.isPinned,
            children: subItems.map((sub, sIdx) => ({
              id: `sub_${note.id}_${sIdx}`,
              kind: 'SUBITEM',
              label: sub.label,
              color: noteColor,
              width: measureNodeWidth(sub.label, 128, 220),
              height: 34,
              level: 3,
              noteId: note.id,
              isChecked: sub.isChecked,
              children: [],
            })),
          };
        }),
      });
    }
  }

  const rootRaw: TreeNodeRaw = {
    id: 'root_hub',
    kind: 'ROOT',
    label: rootTitle,
    color: '#93C5FD',
    width: 112,
    height: 112,
    level: 0,
    children: groupNodes,
  };

  const nodesOut: MindMapNode[] = [];
  const edgesOut: MindMapEdge[] = [];
  const hGapByLevel = [95, 86, 78, 70];
  const vGap = 18;

  if (direction === 'TREE_RIGHT' || groupNodes.length <= 1) {
    layoutTreeRight(
      rootRaw,
      null,
      0,
      0,
      collapsedIds,
      hGapByLevel,
      vGap,
      1,
      nodesOut,
      edgesOut
    );
  } else {
    // Balanced left & right radial split
    const mid = Math.ceil(groupNodes.length / 2);
    const rightGroups = groupNodes.slice(0, mid);
    const leftGroups = groupNodes.slice(mid);

    nodesOut.push({
      id: rootRaw.id,
      kind: 'ROOT',
      label: rootRaw.label,
      color: rootRaw.color,
      x: 0,
      y: 0,
      width: rootRaw.width,
      height: rootRaw.height,
      level: 0,
      parentId: null,
      hasChildren: groupNodes.length > 0,
      childCount: groupNodes.length,
    });

    if (!collapsedIds.has(rootRaw.id)) {
      const placeSide = (groups: TreeNodeRaw[], sign: 1 | -1) => {
        if (groups.length === 0) return;
        const heights = groups.map((g) => computeSubtreeHeight(g, collapsedIds, vGap));
        const total = heights.reduce((a, b) => a + b, 0) + vGap * (groups.length - 1);
        let cursorY = -total / 2;
        groups.forEach((g, idx) => {
          const h = heights[idx];
          const cy = cursorY + h / 2;
          const cx =
            sign === 1
              ? rootRaw.width / 2 + hGapByLevel[0] + g.width / 2
              : -rootRaw.width / 2 - hGapByLevel[0] - g.width / 2;
          layoutTreeRight(
            g,
            rootRaw.id,
            cx,
            cy,
            collapsedIds,
            hGapByLevel,
            vGap,
            sign,
            nodesOut,
            edgesOut
          );
          cursorY += h + vGap;
        });
      };
      placeSide(rightGroups, 1);
      placeSide(leftGroups, -1);
    }
  }

  // Add cross-links between notes via explicit linkedNoteIds, shared tags, or [[WikiLinks]]
  if (showCrossLinks) {
    const visibleNoteNodes = nodesOut.filter((n) => n.kind === 'NOTE' && n.noteId);
    const addedPairs = new Set<string>();
    const visibleByNoteId = new Map<number, MindMapNode>();
    visibleNoteNodes.forEach((n) => {
      if (n.noteId) visibleByNoteId.set(n.noteId, n);
    });

    // 1. Explicit user-created links (work both within and across branches)
    for (const a of visibleNoteNodes) {
      const noteA = notes.find((n) => n.id === a.noteId);
      if (!noteA?.linkedNoteIds?.length) continue;
      for (const targetId of noteA.linkedNoteIds) {
        const b = visibleByNoteId.get(targetId);
        if (!b || a.noteId === b.noteId) continue;
        const pairKey = `${Math.min(a.noteId!, b.noteId!)}_${Math.max(a.noteId!, b.noteId!)}`;
        if (!addedPairs.has(pairKey)) {
          addedPairs.add(pairKey);
          edgesOut.push({
            id: `cross_${pairKey}`,
            fromId: a.id,
            toId: b.id,
            color: '#60A5FA',
            kind: 'CROSS_LINK',
            label: 'Linked',
            fromNoteId: a.noteId,
            toNoteId: b.noteId,
            isExplicitLink: true,
          });
        }
      }
    }

    // 2. Automatic shared-tag or [[WikiLink]] links across different branches
    for (let i = 0; i < visibleNoteNodes.length; i++) {
      const a = visibleNoteNodes[i];
      const noteA = notes.find((n) => n.id === a.noteId);
      if (!noteA) continue;

      for (let j = i + 1; j < visibleNoteNodes.length; j++) {
        const b = visibleNoteNodes[j];
        if (a.parentId === b.parentId) continue;
        const noteB = notes.find((n) => n.id === b.noteId);
        if (!noteB) continue;

        const pairKey = `${Math.min(a.noteId!, b.noteId!)}_${Math.max(a.noteId!, b.noteId!)}`;
        if (addedPairs.has(pairKey)) continue;

        const tagsA = new Set(a.tags?.map((t) => t.toLowerCase()) || []);
        const sharedTag = (b.tags || []).find((t) => tagsA.has(t.toLowerCase()));

        const wikiRef =
          (noteB.title.length > 2 &&
            noteA.content.toLowerCase().includes(`[[${noteB.title.toLowerCase()}]]`)) ||
          (noteA.title.length > 2 &&
            noteB.content.toLowerCase().includes(`[[${noteA.title.toLowerCase()}]]`));

        if (sharedTag || wikiRef) {
          addedPairs.add(pairKey);
          edgesOut.push({
            id: `cross_${pairKey}`,
            fromId: a.id,
            toId: b.id,
            color: '#60A5FA',
            kind: 'CROSS_LINK',
            label: wikiRef ? 'Mention' : `#${sharedTag}`,
            fromNoteId: a.noteId,
            toNoteId: b.noteId,
            isExplicitLink: false,
          });
        }
        if (addedPairs.size >= 24) break;
      }
      if (addedPairs.size >= 24) break;
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  nodesOut.forEach((n) => {
    minX = Math.min(minX, n.x - n.width / 2);
    maxX = Math.max(maxX, n.x + n.width / 2);
    minY = Math.min(minY, n.y - n.height / 2);
    maxY = Math.max(maxY, n.y + n.height / 2);
  });

  if (!Number.isFinite(minX)) {
    minX = -200;
    maxX = 200;
    minY = -200;
    maxY = 200;
  }

  return {
    nodes: nodesOut,
    edges: edgesOut,
    bounds: { minX, minY, maxX, maxY },
  };
}

export function buildSampleMindMapData() {
  return [
    {
      notebookName: 'Project Management',
      notebookColor: '#4C8BF5',
      notes: [
        {
          title: 'Project Timeline',
          type: 'CHECKLIST' as NoteType,
          tagsCsv: 'Roadmap, Q1',
          content: 'Key milestone dates and delivery sprints.',
          checklist: [
            { id: 's1', text: 'Kickoff & Architecture', isChecked: true, indentLevel: 0 },
            { id: 's2', text: 'Core MVP Release', isChecked: false, indentLevel: 0 },
          ],
        },
        {
          title: 'Budget & Resources',
          type: 'TABLE' as NoteType,
          tagsCsv: 'Finance, Planning',
          content: '- Infrastructure costs\n- Contractor allocation',
        },
        {
          title: 'Team Members',
          type: 'TEXT' as NoteType,
          tagsCsv: 'Team',
          content: '- Design Lead\n- Frontend Engineer\n- Backend Engineer',
        },
      ],
    },
    {
      notebookName: 'Software Development',
      notebookColor: '#34A853',
      notes: [
        {
          title: 'Frontend (React)',
          type: 'CODE' as NoteType,
          tagsCsv: 'React, UI',
          content: '## Component Architecture\n- Mind map canvas\n- Rich editor toolbar',
        },
        {
          title: 'Backend (Node.js)',
          type: 'CODE' as NoteType,
          tagsCsv: 'API, Architecture',
          content: '## Services\n- Export pipeline\n- Import parsers',
        },
        {
          title: 'Database & Schema',
          type: 'TEXT' as NoteType,
          tagsCsv: 'Architecture, UI',
          content: '## UI Design\n## API Integration\n## Local Storage Sync',
        },
      ],
    },
    {
      notebookName: 'Research',
      notebookColor: '#E08A3C',
      notes: [
        {
          title: 'Sources & References',
          type: 'LINK_BOOKMARK' as NoteType,
          tagsCsv: 'Research',
          content: '- Design Systems Guide\n- Graph Layout Algorithms',
        },
        {
          title: 'Article Notes',
          type: 'TEXT' as NoteType,
          tagsCsv: 'Research, UI',
          content: 'Visual knowledge graphs improve recall. Linked with [[Database & Schema]].',
        },
        {
          title: 'Data Analysis',
          type: 'LINK_BOOKMARK' as NoteType,
          tagsCsv: 'Analytics',
          content: '- User retention metrics\n- Search latency benchmarks',
        },
      ],
    },
    {
      notebookName: 'Personal Notes',
      notebookColor: '#607D8B',
      notes: [
        {
          title: 'Weekly Focus',
          type: 'CHECKLIST' as NoteType,
          tagsCsv: 'Personal',
          content: '',
          checklist: [
            { id: 'p1', text: 'Review active sprint tasks', isChecked: true, indentLevel: 0 },
            { id: 'p2', text: 'Sketch visual map ideas', isChecked: false, indentLevel: 0 },
          ],
        },
      ],
    },
  ];
}
