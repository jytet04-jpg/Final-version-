import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Bookmark,
  Check,
  CheckCircle2,
  CheckSquare,
  ChevronDown,
  ChevronRight,
  Circle,
  Code2,
  Edit3,
  Expand,
  FileText,
  Folder,
  FolderPlus,
  GitBranch,
  Hand,
  Image as ImageIcon,
  Link2,
  Lock,
  Maximize2,
  Menu,
  Mic,
  Minus,
  Network,
  Paintbrush,
  Paperclip,
  Pin,
  Plus,
  RotateCcw,
  ScanText,
  Search,
  Shrink,
  Sparkles,
  Square,
  Table,
  Tag as TagIcon,
  Trash2,
  Unlink,
  X,
} from 'lucide-react';
import { useNotes } from '../context/NotesContext';
import { Note, NoteType } from '../types/models';
import {
  buildMindMapGraph,
  extractNoteSubItems,
  MindMapDirection,
  MindMapGroupBy,
  MindMapNode,
} from '../utils/mindMapLayout';
import {
  mixHexColors,
  NOTE_TYPE_LABELS,
  NOTEBOOK_COLORS,
  pickNextNotebookColor,
} from '../constants/theme';

interface MindMapScreenProps {
  onNoteClick: (noteId: number) => void;
  onCreateNote: (type: NoteType, notebookId?: number | null) => void;
  onOpenDrawer: () => void;
}


function renderNoteTypeIcon(type?: NoteType, className = 'h-3.5 w-3.5') {
  switch (type) {
    case 'CHECKLIST':
      return <CheckSquare className={className} />;
    case 'CODE':
      return <Code2 className={className} />;
    case 'SKETCH':
      return <Paintbrush className={className} />;
    case 'SMART_CARD':
      return <Bookmark className={className} />;
    case 'TABLE':
      return <Table className={className} />;
    case 'LINK_BOOKMARK':
      return <Link2 className={className} />;
    case 'PHOTO':
      return <ImageIcon className={className} />;
    case 'AUDIO':
      return <Mic className={className} />;
    case 'FILE':
      return <Paperclip className={className} />;
    case 'DOCUMENT_SCAN':
      return <ScanText className={className} />;
    case 'TEXT':
    default:
      return <FileText className={className} />;
  }
}

function buildFolderSilhouettePath(width: number, height: number): string {
  const pad = 1.5;
  const r = 9;
  const tabH = 8;
  const bodyTop = pad + tabH;
  const right = width - pad;
  const bottom = height - pad;
  const tabFlatEnd = Math.min(Math.max(width * 0.27, 44), 72);

  return [
    `M ${pad} ${bottom - r}`,
    `L ${pad} ${pad + r}`,
    `Q ${pad} ${pad} ${pad + r} ${pad}`,
    `L ${tabFlatEnd - 3} ${pad}`,
    `Q ${tabFlatEnd + 1} ${pad} ${tabFlatEnd + 3.5} ${pad + 2.4}`,
    `L ${tabFlatEnd + 7.5} ${bodyTop - 2.4}`,
    `Q ${tabFlatEnd + 10} ${bodyTop} ${tabFlatEnd + 14} ${bodyTop}`,
    `L ${right - r} ${bodyTop}`,
    `Q ${right} ${bodyTop} ${right} ${bodyTop + r}`,
    `L ${right} ${bottom - r}`,
    `Q ${right} ${bottom} ${right - r} ${bottom}`,
    `L ${pad + r} ${bottom}`,
    `Q ${pad} ${bottom} ${pad} ${bottom - r}`,
    'Z',
  ].join(' ');
}

function getNoteTypeExtension(type?: NoteType): string {
  switch (type) {
    case 'CHECKLIST':
      return '.list';
    case 'CODE':
      return '.code';
    case 'SKETCH':
      return '.draw';
    case 'TABLE':
      return '.tbl';
    case 'LINK_BOOKMARK':
      return '.url';
    case 'PHOTO':
      return '.img';
    case 'AUDIO':
      return '.aud';
    case 'FILE':
      return '.file';
    case 'DOCUMENT_SCAN':
      return '.scan';
    case 'SMART_CARD':
      return '.card';
    case 'TEXT':
    default:
      return '.txt';
  }
}

function hexToRgbTuple(hex: string): [number, number, number] | null {
  const clean = (hex || '').trim().replace(/^#/, '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    return [r, g, b].some(Number.isNaN) ? null : [r, g, b];
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return [r, g, b].some(Number.isNaN) ? null : [r, g, b];
  }
  return null;
}

function rgbToHsl(r: number, g: number, b: number): [number, number, number] {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) return [0, 0, l * 100];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s * 100, l * 100];
}

function hslToHexColor(h: number, s: number, l: number): string {
  const sat = Math.max(0, Math.min(100, s)) / 100;
  const light = Math.max(0, Math.min(100, l)) / 100;
  const a = sat * Math.min(light, 1 - light);
  const f = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = light - a * Math.max(Math.min(k - 3, 9 - k, 1), -1);
    return Math.round(255 * c)
      .toString(16)
      .padStart(2, '0')
      .toUpperCase();
  };
  return `#${f(0)}${f(8)}${f(4)}`;
}

interface MindMapMutedPalette {
  folderTop: string;
  folderMid: string;
  folderBottom: string;
  folderRim: string;
  noteLeft: string;
  noteMid: string;
  noteRight: string;
  noteRim: string;
  edgeCore: string;
  edgeGlow: string;
  foreground: '#FFFFFF' | '#1C1833';
}

function getMindMapMutedPalette(
  rawHex: string,
  darkCanvas: boolean
): MindMapMutedPalette {
  const rgb = hexToRgbTuple(rawHex) || [124, 77, 255];
  const [h, s] = rgbToHsl(rgb[0], rgb[1], rgb[2]);
  const isNeutral = s < 12;

  if (darkCanvas) {
    const mutedHue = isNeutral
      ? '#5B677B'
      : hslToHexColor(h, Math.min(s * 0.52, 46), 54);
    const brightAccent = isNeutral
      ? '#94A3B8'
      : hslToHexColor(h, Math.min(s * 0.66, 62), 68);
    const canvasSlate = '#141B29';

    return {
      folderTop: mixHexColors(canvasSlate, mutedHue, 0.72),
      folderMid: mixHexColors(canvasSlate, mutedHue, 0.58),
      folderBottom: mixHexColors(canvasSlate, mutedHue, 0.44),
      folderRim: mixHexColors(mutedHue, '#FFFFFF', 0.24),
      noteLeft: mixHexColors(canvasSlate, mutedHue, 0.62),
      noteMid: mixHexColors(canvasSlate, mutedHue, 0.36),
      noteRight: mixHexColors(canvasSlate, mutedHue, 0.22),
      noteRim: mixHexColors(mutedHue, '#FFFFFF', 0.2),
      edgeCore: brightAccent,
      edgeGlow: mutedHue,
      foreground: '#FFFFFF',
    };
  }

  const pastelHue = isNeutral
    ? '#94A3B8'
    : hslToHexColor(h, Math.min(s * 0.46, 40), 62);
  const crispRim = isNeutral
    ? '#64748B'
    : hslToHexColor(h, Math.min(s * 0.56, 50), 46);
  const lightBase = '#F4F2FA';

  return {
    folderTop: mixHexColors(lightBase, pastelHue, 0.34),
    folderMid: mixHexColors(lightBase, pastelHue, 0.25),
    folderBottom: mixHexColors(lightBase, pastelHue, 0.18),
    folderRim: mixHexColors(crispRim, '#FFFFFF', 0.24),
    noteLeft: mixHexColors(lightBase, pastelHue, 0.32),
    noteMid: mixHexColors(lightBase, pastelHue, 0.18),
    noteRight: mixHexColors(lightBase, pastelHue, 0.1),
    noteRim: mixHexColors(crispRim, '#FFFFFF', 0.22),
    edgeCore: crispRim,
    edgeGlow: pastelHue,
    foreground: '#1C1833',
  };
}

export function MindMapScreen({
  onNoteClick,
  onOpenDrawer,
}: MindMapScreenProps) {
  const {
    rawNotes,
    allNotebooks,
    allTags,
    isDarkTheme,
    settings,
    mindMapPrefs,
    updateMindMapPrefs,
    saveNote,
    createNotebook,
    togglePinNote,
    moveNoteToTrash,
    linkNotes,
    unlinkNotes,
    moveNoteToNotebook,
    addSubItemToNote,
    seedSampleMindMapWorkspace,
    registerBackHandler,
    emitToast,
  } = useNotes();

  const [groupBy, setGroupBy] = useState<MindMapGroupBy>('NOTEBOOK');
  const [direction, setDirection] = useState<MindMapDirection>('TREE_RIGHT');
  const [showCrossLinks, setShowCrossLinks] = useState(true);
  const [blueprintDarkCanvas, setBlueprintDarkCanvas] = useState(true);
  const [isNavigateMode, setIsNavigateMode] = useState<boolean>(() => Boolean(mindMapPrefs.navMode));
  const [searchQuery, setSearchQuery] = useState('');
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [hiddenFolderKeys, setHiddenFolderKeys] = useState<Set<string>>(
    () => new Set(mindMapPrefs.hiddenFolders)
  );
  const [folderFilterOpen, setFolderFilterOpen] = useState(false);
  const [nodeOffsets, setNodeOffsets] = useState<Record<string, { dx: number; dy: number }>>(
    () => ({ ...mindMapPrefs.offsets })
  );
  const [selectedNodeId, setSelectedNodeId] = useState<string | null>(null);
  const [hoveredNodeId, setHoveredNodeId] = useState<string | null>(null);
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [isInteracting, setIsInteracting] = useState(false);
  const [removingNodeIds, setRemovingNodeIds] = useState<Set<string>>(() => new Set());
  const [isFocusMode, setIsFocusMode] = useState(false);

  // Interactive Connect / Link mode
  const [isConnectMode, setIsConnectMode] = useState(false);
  const [connectSourceNoteId, setConnectSourceNoteId] = useState<number | null>(null);
  const [cursorGraphPos, setCursorGraphPos] = useState<{ x: number; y: number } | null>(null);

  // Quick Add Note modal state
  const [quickNoteModalOpen, setQuickNoteModalOpen] = useState(false);
  const [quickNoteTitle, setQuickNoteTitle] = useState('');
  const [quickNoteContent, setQuickNoteContent] = useState('');
  const [quickNoteNotebookId, setQuickNoteNotebookId] = useState<number | null>(null);
  const [quickNoteTags, setQuickNoteTags] = useState('');
  const [quickNoteLinkToId, setQuickNoteLinkToId] = useState<number | null>(null);

  // Quick Add Notebook (Branch) modal state
  const [quickBranchModalOpen, setQuickBranchModalOpen] = useState(false);
  const [quickBranchName, setQuickBranchName] = useState('');
  const [quickBranchColor, setQuickBranchColor] = useState<string>(() =>
    pickNextNotebookColor(allNotebooks.map((n) => n.colorHex))
  );

  // Quick Sub-item input inside Inspector
  const [subItemInput, setSubItemInput] = useState('');

  // Viewport transform (pan & zoom)
  const [zoom, setZoom] = useState(0.92);
  const [pan, setPan] = useState({ x: 0, y: 0 });
  const viewportRef = useRef<HTMLDivElement>(null);

  const nodeOffsetsRef = useRef(nodeOffsets);
  nodeOffsetsRef.current = nodeOffsets;
  const hiddenFolderKeysRef = useRef(hiddenFolderKeys);
  hiddenFolderKeysRef.current = hiddenFolderKeys;
  const updateMindMapPrefsRef = useRef(updateMindMapPrefs);
  updateMindMapPrefsRef.current = updateMindMapPrefs;
  const dirtyOffsetsRef = useRef(false);
  const isInteractingRef = useRef(false);
  const removeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (removeTimerRef.current !== null) {
        window.clearTimeout(removeTimerRef.current);
      }
    };
  }, []);

  useEffect(() => {
    setIsNavigateMode(Boolean(mindMapPrefs.navMode));
    const nextHidden = new Set(mindMapPrefs.hiddenFolders);
    hiddenFolderKeysRef.current = nextHidden;
    setHiddenFolderKeys(nextHidden);
    if (!isInteractingRef.current) {
      nodeOffsetsRef.current = mindMapPrefs.offsets;
      setNodeOffsets(mindMapPrefs.offsets);
    }
  }, [mindMapPrefs]);

  const clearNodeOffsets = useCallback(() => {
    nodeOffsetsRef.current = {};
    dirtyOffsetsRef.current = false;
    setNodeOffsets({});
    updateMindMapPrefsRef.current((prev) => ({ ...prev, offsets: {} }));
  }, []);

  // Hardware / mobile back button handling for Mind Map modals, connect mode & inspector
  useEffect(() => {
    return registerBackHandler(() => {
      if (folderFilterOpen) {
        setFolderFilterOpen(false);
        return true;
      }
      if (quickNoteModalOpen) {
        setQuickNoteModalOpen(false);
        return true;
      }
      if (quickBranchModalOpen) {
        setQuickBranchModalOpen(false);
        return true;
      }
      if (isConnectMode) {
        setIsConnectMode(false);
        setConnectSourceNoteId(null);
        setCursorGraphPos(null);
        return true;
      }
      if (selectedNodeId !== null) {
        setSelectedNodeId(null);
        return true;
      }
      if (isFocusMode) {
        setIsFocusMode(false);
        return true;
      }
      return false;
    });
  }, [
    registerBackHandler,
    folderFilterOpen,
    quickNoteModalOpen,
    quickBranchModalOpen,
    isConnectMode,
    selectedNodeId,
    isFocusMode,
  ]);

  const hasAnyData = rawNotes.length > 0 || allNotebooks.length > 0;
  const accent = settings.accentColorHex || '#7C4DFF';
  const useDarkCanvas = isDarkTheme || blueprintDarkCanvas;

  const folderFilterItems = useMemo(() => {
    const countsByNb = new Map<number, number>();
    let uncategorizedCount = 0;
    rawNotes.forEach((n) => {
      if (n.notebookId !== null) {
        countsByNb.set(n.notebookId, (countsByNb.get(n.notebookId) ?? 0) + 1);
      } else {
        uncategorizedCount++;
      }
    });
    const items = allNotebooks.map((nb) => ({
      key: `nb_${nb.id}`,
      notebookId: nb.id as number | null,
      label: nb.name,
      colorHex: nb.colorHex || '#7C4DFF',
      noteCount: countsByNb.get(nb.id) ?? 0,
    }));
    if (uncategorizedCount > 0) {
      items.push({
        key: 'uncategorized',
        notebookId: null,
        label: 'Personal & Uncategorized',
        colorHex: '#64748B',
        noteCount: uncategorizedCount,
      });
    }
    return items;
  }, [allNotebooks, rawNotes]);

  const visibleFolderCount = useMemo(
    () => folderFilterItems.filter((item) => !hiddenFolderKeys.has(item.key)).length,
    [folderFilterItems, hiddenFolderKeys]
  );

  const toggleFolderVisibility = useCallback((folderKey: string) => {
    const next = new Set(hiddenFolderKeysRef.current);
    if (next.has(folderKey)) {
      next.delete(folderKey);
    } else {
      next.add(folderKey);
    }
    hiddenFolderKeysRef.current = next;
    setHiddenFolderKeys(next);
    updateMindMapPrefsRef.current((prev) => ({
      ...prev,
      hiddenFolders: Array.from(next),
    }));
    setSelectedNodeId(null);
  }, []);

  const visibleNotebooks = useMemo(
    () => allNotebooks.filter((nb) => !hiddenFolderKeys.has(`nb_${nb.id}`)),
    [allNotebooks, hiddenFolderKeys]
  );

  const visibleNotes = useMemo(
    () =>
      rawNotes.filter((note) =>
        note.notebookId !== null
          ? !hiddenFolderKeys.has(`nb_${note.notebookId}`)
          : !hiddenFolderKeys.has('uncategorized')
      ),
    [rawNotes, hiddenFolderKeys]
  );

  const baseGraph = useMemo(
    () =>
      buildMindMapGraph({
        notes: visibleNotes,
        notebooks: visibleNotebooks,
        tags: allTags,
        groupBy,
        direction,
        collapsedIds,
        showCrossLinks,
        rootTitle: 'MAIN IDEA',
      }),
    [
      visibleNotes,
      visibleNotebooks,
      allTags,
      groupBy,
      direction,
      collapsedIds,
      showCrossLinks,
    ]
  );

  // Apply manual drag offsets
  const nodes = useMemo(
    () =>
      baseGraph.nodes.map((n) => {
        const off = nodeOffsets[n.id];
        if (!off) return n;
        return { ...n, x: n.x + off.dx, y: n.y + off.dy };
      }),
    [baseGraph.nodes, nodeOffsets]
  );

  const nodeMap = useMemo(() => {
    const map = new Map<string, MindMapNode>();
    nodes.forEach((n) => map.set(n.id, n));
    return map;
  }, [nodes]);

  const fitToView = useCallback(() => {
    const el = viewportRef.current;
    if (!el || nodes.length === 0) return;
    const rect = el.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    nodes.forEach((n) => {
      minX = Math.min(minX, n.x - n.width / 2);
      maxX = Math.max(maxX, n.x + n.width / 2);
      minY = Math.min(minY, n.y - n.height / 2);
      maxY = Math.max(maxY, n.y + n.height / 2);
    });
    const graphW = Math.max(260, maxX - minX + 140);
    const graphH = Math.max(260, maxY - minY + 140);
    const nextZoom = Math.max(
      0.38,
      Math.min(1.1, Math.min(rect.width / graphW, rect.height / graphH))
    );
    const centerX = (minX + maxX) / 2;
    const centerY = (minY + maxY) / 2;
    setZoom(Number(nextZoom.toFixed(2)));
    setPan({
      x: -centerX * nextZoom,
      y: -centerY * nextZoom,
    });
  }, [nodes]);

  // Initial fit when entering Mind Map with data
  const didInitialFitRef = useRef(false);
  useEffect(() => {
    if (!hasAnyData) {
      didInitialFitRef.current = false;
      return;
    }
    if (!didInitialFitRef.current) {
      didInitialFitRef.current = true;
      const t = window.setTimeout(() => fitToView(), 50);
      return () => window.clearTimeout(t);
    }
  }, [hasAnyData, fitToView]);

  // Viewport refs for zero-latency pointer & pinch handling
  const panRef = useRef(pan);
  panRef.current = pan;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const activePointersRef = useRef<
    Map<number, { clientX: number; clientY: number }>
  >(new Map());

  const pinchStateRef = useRef<{
    startDist: number;
    startMidX: number;
    startMidY: number;
    startZoom: number;
    startPanX: number;
    startPanY: number;
  } | null>(null);

  const activeDragRef = useRef<
    | {
        mode: 'PAN';
        pointerId: number;
        startClientX: number;
        startClientY: number;
        origPanX: number;
        origPanY: number;
        clickedNodeId?: string;
        downAt?: number;
        moved: boolean;
      }
    | {
        mode: 'NODE';
        pointerId: number;
        nodeId: string;
        startClientX: number;
        startClientY: number;
        downAt: number;
        dragOffsets: Array<{ id: string; origDx: number; origDy: number }>;
        moved: boolean;
      }
    | null
  >(null);

  const [isPanningCursor, setIsPanningCursor] = useState(false);
  const rafIdRef = useRef<number | null>(null);
  const pendingFrameRef = useRef<{
    pan?: { x: number; y: number };
    zoom?: number;
    nodeOffsetsPatch?: Record<string, { dx: number; dy: number }>;
  }>({});

  const handleNodeActionClick = useCallback(
    (node: MindMapNode) => {
      if (isConnectMode) {
        if (connectSourceNoteId === null) {
          if (node.kind === 'NOTE' && node.noteId) {
            setConnectSourceNoteId(node.noteId);
            setSelectedNodeId(node.id);
          } else {
            emitToast('First click a note node to start connecting');
          }
          return;
        }

        // Source note is selected — handle target
        if (node.kind === 'NOTE' && node.noteId) {
          if (node.noteId === connectSourceNoteId) {
            setConnectSourceNoteId(null);
            return;
          }
          linkNotes(connectSourceNoteId, node.noteId);
          setConnectSourceNoteId(null);
          setIsConnectMode(false);
          setCursorGraphPos(null);
          setSelectedNodeId(node.id);
          return;
        }

        if (node.kind === 'GROUP' && groupBy === 'NOTEBOOK') {
          moveNoteToNotebook(connectSourceNoteId, node.notebookId ?? null);
          setConnectSourceNoteId(null);
          setIsConnectMode(false);
          setCursorGraphPos(null);
          return;
        }

        emitToast('Click another note to link, or click a notebook branch to move');
        return;
      }

      setSelectedNodeId(node.id);
      setSubItemInput('');
    },
    [
      isConnectMode,
      connectSourceNoteId,
      emitToast,
      linkNotes,
      groupBy,
      moveNoteToNotebook,
    ]
  );

  const nodeClickHandlerRef = useRef(handleNodeActionClick);
  nodeClickHandlerRef.current = handleNodeActionClick;
  const nodeMapRef = useRef(nodeMap);
  nodeMapRef.current = nodeMap;
  const isConnectModeRef = useRef(isConnectMode);
  isConnectModeRef.current = isConnectMode;

  const isNavigateModeRef = useRef(isNavigateMode);
  isNavigateModeRef.current = isNavigateMode;

  const scheduleFrameCommit = useCallback(() => {
    if (rafIdRef.current !== null) return;
    rafIdRef.current = window.requestAnimationFrame(() => {
      rafIdRef.current = null;
      const pending = pendingFrameRef.current;
      pendingFrameRef.current = {};
      if (pending.zoom !== undefined) {
        setZoom(pending.zoom);
      }
      if (pending.pan !== undefined) {
        setPan(pending.pan);
      }
      if (pending.nodeOffsetsPatch !== undefined) {
        const nextOffsets = {
          ...nodeOffsetsRef.current,
          ...pending.nodeOffsetsPatch,
        };
        nodeOffsetsRef.current = nextOffsets;
        dirtyOffsetsRef.current = true;
        setNodeOffsets(nextOffsets);
      }
    });
  }, []);

  // Global window pointer listeners for rAF-throttled 60fps dragging & two-finger pinch-to-zoom
  useEffect(() => {
    const startPinchFromActivePointers = () => {
      const pts = Array.from(activePointersRef.current.values());
      if (pts.length < 2) return;
      const [p1, p2] = pts;
      const dist = Math.hypot(p2.clientX - p1.clientX, p2.clientY - p1.clientY);
      pinchStateRef.current = {
        startDist: Math.max(10, dist),
        startMidX: (p1.clientX + p2.clientX) / 2,
        startMidY: (p1.clientY + p2.clientY) / 2,
        startZoom: zoomRef.current,
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
      };
      activeDragRef.current = null;
      isInteractingRef.current = true;
      setIsInteracting(true);
      setDraggingNodeId(null);
      setIsPanningCursor(false);
    };

    const onPointerMove = (e: PointerEvent) => {
      if (activePointersRef.current.has(e.pointerId)) {
        activePointersRef.current.set(e.pointerId, {
          clientX: e.clientX,
          clientY: e.clientY,
        });
      }

      // Two-finger pinch-to-zoom (and simultaneous pan)
      if (activePointersRef.current.size >= 2) {
        if (!pinchStateRef.current) {
          startPinchFromActivePointers();
        }
        const pinch = pinchStateRef.current;
        const vp = viewportRef.current;
        if (!pinch || !vp) return;

        const pts = Array.from(activePointersRef.current.values());
        const [p1, p2] = pts;
        const curDist = Math.hypot(p2.clientX - p1.clientX, p2.clientY - p1.clientY);
        const curMidX = (p1.clientX + p2.clientX) / 2;
        const curMidY = (p1.clientY + p2.clientY) / 2;

        const scaleRatio = curDist / pinch.startDist;
        const nextZoom = Math.max(
          0.35,
          Math.min(2.2, Number((pinch.startZoom * scaleRatio).toFixed(3)))
        );

        const rect = vp.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;

        const relStartX = pinch.startMidX - cx;
        const relStartY = pinch.startMidY - cy;
        const relCurX = curMidX - cx;
        const relCurY = curMidY - cy;

        const gx = (relStartX - pinch.startPanX) / pinch.startZoom;
        const gy = (relStartY - pinch.startPanY) / pinch.startZoom;

        const nextPan = {
          x: relCurX - gx * nextZoom,
          y: relCurY - gy * nextZoom,
        };
        zoomRef.current = nextZoom;
        panRef.current = nextPan;
        pendingFrameRef.current.zoom = nextZoom;
        pendingFrameRef.current.pan = nextPan;
        scheduleFrameCommit();
        return;
      }

      const drag = activeDragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;

      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;

      if (!drag.moved && (Math.abs(dx) > 4 || Math.abs(dy) > 4)) {
        drag.moved = true;
        isInteractingRef.current = true;
        setIsInteracting(true);
        if (drag.mode === 'NODE') {
          setDraggingNodeId(drag.nodeId);
          setSelectedNodeId(null);
        }
      }

      if (!drag.moved) return;

      if (drag.mode === 'PAN') {
        const nextPan = {
          x: drag.origPanX + dx,
          y: drag.origPanY + dy,
        };
        panRef.current = nextPan;
        pendingFrameRef.current.pan = nextPan;
        scheduleFrameCommit();
      } else if (drag.mode === 'NODE' && !isNavigateModeRef.current) {
        const z = zoomRef.current || 1;
        const deltaGraphX = dx / z;
        const deltaGraphY = dy / z;
        const patch: Record<string, { dx: number; dy: number }> = {};
        for (const item of drag.dragOffsets) {
          patch[item.id] = {
            dx: item.origDx + deltaGraphX,
            dy: item.origDy + deltaGraphY,
          };
        }
        pendingFrameRef.current.nodeOffsetsPatch = patch;
        scheduleFrameCommit();
      }
    };

    const flushAndEndInteraction = () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
        rafIdRef.current = null;
      }
      const pending = pendingFrameRef.current;
      pendingFrameRef.current = {};
      if (pending.zoom !== undefined) setZoom(pending.zoom);
      if (pending.pan !== undefined) setPan(pending.pan);
      if (pending.nodeOffsetsPatch !== undefined) {
        const nextOffsets = {
          ...nodeOffsetsRef.current,
          ...pending.nodeOffsetsPatch,
        };
        nodeOffsetsRef.current = nextOffsets;
        setNodeOffsets(nextOffsets);
        dirtyOffsetsRef.current = false;
        updateMindMapPrefsRef.current((prev) => ({ ...prev, offsets: nextOffsets }));
      } else if (dirtyOffsetsRef.current) {
        dirtyOffsetsRef.current = false;
        const committed = nodeOffsetsRef.current;
        updateMindMapPrefsRef.current((prev) => ({ ...prev, offsets: committed }));
      }
      isInteractingRef.current = false;
      setIsInteracting(false);
      setDraggingNodeId(null);
      setIsPanningCursor(false);
    };

    const onPointerUpOrCancel = (e: PointerEvent) => {
      activePointersRef.current.delete(e.pointerId);

      // Exiting pinch when one finger lifts: transition remaining finger cleanly to PAN
      if (pinchStateRef.current) {
        if (activePointersRef.current.size < 2) {
          pinchStateRef.current = null;
          if (activePointersRef.current.size === 1) {
            const [[remainingId, pos]] = Array.from(activePointersRef.current.entries());
            activeDragRef.current = {
              mode: 'PAN',
              pointerId: remainingId,
              startClientX: pos.clientX,
              startClientY: pos.clientY,
              origPanX: panRef.current.x,
              origPanY: panRef.current.y,
              moved: true,
            };
          } else {
            activeDragRef.current = null;
            flushAndEndInteraction();
          }
        }
        return;
      }

      const drag = activeDragRef.current;
      if (!drag || e.pointerId !== drag.pointerId) return;

      if (drag.mode === 'PAN' && !drag.moved && !isConnectModeRef.current) {
        if (drag.clickedNodeId) {
          const isQuickTap = !drag.downAt || Date.now() - drag.downAt < 500;
          if (isQuickTap) {
            const clicked = nodeMapRef.current.get(drag.clickedNodeId);
            if (clicked) {
              nodeClickHandlerRef.current(clicked);
            }
          }
        } else {
          setSelectedNodeId(null);
        }
      }
      if (drag.mode === 'NODE' && !drag.moved) {
        if (Date.now() - drag.downAt < 500) {
          const clicked = nodeMapRef.current.get(drag.nodeId);
          if (clicked) {
            nodeClickHandlerRef.current(clicked);
          }
        }
      }
      activeDragRef.current = null;
      flushAndEndInteraction();
    };

    const onWindowBlur = () => {
      activePointersRef.current.clear();
      pinchStateRef.current = null;
      activeDragRef.current = null;
      flushAndEndInteraction();
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUpOrCancel);
    window.addEventListener('pointercancel', onPointerUpOrCancel);
    window.addEventListener('blur', onWindowBlur);
    return () => {
      if (rafIdRef.current !== null) {
        window.cancelAnimationFrame(rafIdRef.current);
      }
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUpOrCancel);
      window.removeEventListener('pointercancel', onPointerUpOrCancel);
      window.removeEventListener('blur', onWindowBlur);
    };
  }, [scheduleFrameCommit]);

  // Non-passive wheel listener for smooth mouse-wheel & trackpad pinch zoom toward cursor
  useEffect(() => {
    const vp = viewportRef.current;
    if (!vp) return;

    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      const factor = e.deltaY < 0 ? 1.08 : 0.92;
      const prevZoom = zoomRef.current;
      const nextZoom = Math.max(
        0.35,
        Math.min(2.2, Number((prevZoom * factor).toFixed(3)))
      );
      if (nextZoom === prevZoom) return;

      const rect = vp.getBoundingClientRect();
      const cx = rect.left + rect.width / 2;
      const cy = rect.top + rect.height / 2;
      const relX = e.clientX - cx;
      const relY = e.clientY - cy;

      const gx = (relX - panRef.current.x) / prevZoom;
      const gy = (relY - panRef.current.y) / prevZoom;

      const nextPan = {
        x: relX - gx * nextZoom,
        y: relY - gy * nextZoom,
      };
      zoomRef.current = nextZoom;
      panRef.current = nextPan;
      pendingFrameRef.current.zoom = nextZoom;
      pendingFrameRef.current.pan = nextPan;
      scheduleFrameCommit();
    };

    vp.addEventListener('wheel', onWheel, { passive: false });
    return () => vp.removeEventListener('wheel', onWheel);
  }, [scheduleFrameCommit]);

  // Track cursor in graph coordinates while Connect Mode has a selected source node
  const handleViewportPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isConnectMode || connectSourceNoteId === null || !viewportRef.current) return;
    const rect = viewportRef.current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    setCursorGraphPos({
      x: (e.clientX - cx - pan.x) / zoom,
      y: (e.clientY - cy - pan.y) / zoom,
    });
  };

  // Capture every finger/pointer touching inside the canvas for reliable multi-touch pinch
  const handleViewportPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('button')) return;

    activePointersRef.current.set(e.pointerId, {
      clientX: e.clientX,
      clientY: e.clientY,
    });

    if (activePointersRef.current.size >= 2) {
      const pts = Array.from(activePointersRef.current.values());
      const [p1, p2] = pts;
      const dist = Math.hypot(p2.clientX - p1.clientX, p2.clientY - p1.clientY);
      pinchStateRef.current = {
        startDist: Math.max(10, dist),
        startMidX: (p1.clientX + p2.clientX) / 2,
        startMidY: (p1.clientY + p2.clientY) / 2,
        startZoom: zoomRef.current,
        startPanX: panRef.current.x,
        startPanY: panRef.current.y,
      };
      activeDragRef.current = null;
      isInteractingRef.current = true;
      setIsInteracting(true);
      setDraggingNodeId(null);
      setIsPanningCursor(false);
    }
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if (activePointersRef.current.size >= 2) return;
    if ((e.target as HTMLElement).closest('[data-mindmap-node="true"]')) return;

    activeDragRef.current = {
      mode: 'PAN',
      pointerId: e.pointerId,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origPanX: panRef.current.x,
      origPanY: panRef.current.y,
      moved: false,
    };
    setIsPanningCursor(true);
  };

  const handleNodePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    node: MindMapNode
  ) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    if ((e.target as HTMLElement).closest('button')) return;
    if (activePointersRef.current.size >= 2) return;
    e.stopPropagation();

    // If in Connect Mode, click selects source or completes link without dragging
    if (isConnectMode) {
      handleNodeActionClick(node);
      return;
    }

    // If Navigation Mode is active, lock all notes & folders in place and pan the map instead
    if (isNavigateMode) {
      activeDragRef.current = {
        mode: 'PAN',
        pointerId: e.pointerId,
        startClientX: e.clientX,
        startClientY: e.clientY,
        origPanX: panRef.current.x,
        origPanY: panRef.current.y,
        clickedNodeId: node.id,
        downAt: Date.now(),
        moved: false,
      };
      setIsPanningCursor(true);
      return;
    }

    const targetIds = new Set<string>([node.id]);

    if (node.kind === 'GROUP' || node.kind === 'NOTE') {
      const childrenByParent = new Map<string, string[]>();
      baseGraph.nodes.forEach((n) => {
        if (n.parentId) {
          const list = childrenByParent.get(n.parentId) || [];
          list.push(n.id);
          childrenByParent.set(n.parentId, list);
        }
      });
      const queue = [node.id];
      while (queue.length > 0) {
        const currentId = queue.shift()!;
        const children = childrenByParent.get(currentId) || [];
        for (const childId of children) {
          if (!targetIds.has(childId)) {
            targetIds.add(childId);
            queue.push(childId);
          }
        }
      }

      if (node.kind === 'GROUP' && groupBy === 'NOTEBOOK') {
        const targetNotebookId = node.notebookId ?? null;
        rawNotes.forEach((rn) => {
          if ((rn.notebookId ?? null) === targetNotebookId) {
            targetIds.add(`note_${rn.id}`);
            const subs = extractNoteSubItems(rn);
            subs.forEach((_, sIdx) => {
              targetIds.add(`sub_${rn.id}_${sIdx}`);
            });
          }
        });
      } else if (node.kind === 'NOTE' && node.noteId) {
        const rn = rawNotes.find((item) => item.id === node.noteId);
        if (rn) {
          const subs = extractNoteSubItems(rn);
          subs.forEach((_, sIdx) => {
            targetIds.add(`sub_${rn.id}_${sIdx}`);
          });
        }
      }
    }

    const dragOffsets = Array.from(targetIds).map((id) => {
      const off = nodeOffsetsRef.current[id] || { dx: 0, dy: 0 };
      return { id, origDx: off.dx, origDy: off.dy };
    });

    activeDragRef.current = {
      mode: 'NODE',
      pointerId: e.pointerId,
      nodeId: node.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      downAt: Date.now(),
      dragOffsets,
      moved: false,
    };
  };

  const toggleNavigateMode = useCallback(() => {
    const next = !isNavigateModeRef.current;
    isNavigateModeRef.current = next;
    setIsNavigateMode(next);
    updateMindMapPrefsRef.current((prev) => ({ ...prev, navMode: next }));
    if (next) {
      setIsConnectMode(false);
      setConnectSourceNoteId(null);
      setCursorGraphPos(null);
      emitToast('Navigation mode enabled: notes & folders locked in place');
    } else {
      emitToast('Navigation mode off: nodes can be dragged freely');
    }
  }, [emitToast]);

  const handleRemoveNoteFromMap = useCallback(
    (noteId: number) => {
      const targetNodeId = `note_${noteId}`;
      const toRemove = new Set<string>([targetNodeId]);
      nodes.forEach((n) => {
        if (n.kind === 'SUBITEM' && n.noteId === noteId) {
          toRemove.add(n.id);
        }
      });
      setRemovingNodeIds(toRemove);
      setSelectedNodeId(null);

      if (removeTimerRef.current !== null) {
        window.clearTimeout(removeTimerRef.current);
      }
      removeTimerRef.current = window.setTimeout(() => {
        removeTimerRef.current = null;
        moveNoteToTrash(noteId);
        let changed = false;
        const nextOffsets = { ...nodeOffsetsRef.current };
        toRemove.forEach((id) => {
          if (id in nextOffsets) {
            delete nextOffsets[id];
            changed = true;
          }
        });
        if (changed) {
          nodeOffsetsRef.current = nextOffsets;
          setNodeOffsets(nextOffsets);
          updateMindMapPrefsRef.current((prev) => ({ ...prev, offsets: nextOffsets }));
        }
        setRemovingNodeIds(new Set());
      }, 175);
    },
    [nodes, moveNoteToTrash]
  );

  const toggleCollapseNode = (nodeId: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(nodeId)) {
        next.delete(nodeId);
      } else {
        next.add(nodeId);
      }
      return next;
    });
  };

  const expandAll = () => setCollapsedIds(new Set());
  const collapseAllBranches = () => {
    const ids = new Set<string>();
    nodes.forEach((n) => {
      if ((n.kind === 'GROUP' || n.kind === 'NOTE') && n.hasChildren) {
        ids.add(n.id);
      }
    });
    setCollapsedIds(ids);
  };

  const openQuickAddNoteModal = (
    defaultNotebookId: number | null = null,
    linkToNoteId: number | null = null
  ) => {
    setQuickNoteTitle('');
    setQuickNoteContent('');
    setQuickNoteNotebookId(defaultNotebookId);
    setQuickNoteTags('');
    setQuickNoteLinkToId(linkToNoteId);
    setQuickNoteModalOpen(true);
  };

  const handleSaveQuickNote = (openInEditorAfter: boolean) => {
    const cleanTitle = quickNoteTitle.trim() || 'Untitled Note';
    const nb =
      quickNoteNotebookId !== null
        ? allNotebooks.find((item) => item.id === quickNoteNotebookId)
        : null;

    const newId = saveNote({
      id: 0,
      title: cleanTitle,
      content: quickNoteContent,
      type: 'TEXT',
      notebookId: nb ? nb.id : null,
      notebookName: nb ? nb.name : 'Uncategorized',
      colorHex: nb ? nb.colorHex : '#FFFFFF',
      tagsCsv: quickNoteTags,
      checklistJson: '[]',
      linkedNoteIds: quickNoteLinkToId ? [quickNoteLinkToId] : [],
    });

    if (quickNoteLinkToId && newId) {
      linkNotes(newId, quickNoteLinkToId);
    }

    setQuickNoteModalOpen(false);
    emitToast(`Added "${cleanTitle}" to Mind Map`);

    if (openInEditorAfter && newId) {
      onNoteClick(newId);
    } else if (newId) {
      setSelectedNodeId(`note_${newId}`);
    }
  };

  const handleSaveQuickBranch = (e: React.FormEvent) => {
    e.preventDefault();
    if (!quickBranchName.trim()) return;
    const newNbId = createNotebook(quickBranchName.trim(), quickBranchColor);
    setQuickBranchModalOpen(false);
    setQuickBranchName('');
    if (groupBy !== 'NOTEBOOK') {
      setGroupBy('NOTEBOOK');
      clearNodeOffsets();
    }
    if (newNbId) {
      setSelectedNodeId(`group_nb_${newNbId}`);
    }
  };

  const handleAddSubItemSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedNote || !subItemInput.trim()) return;
    addSubItemToNote(selectedNote.id, subItemInput);
    setSubItemInput('');
  };

  // Search matching & neighbor highlighting
  const searchLower = searchQuery.trim().toLowerCase();
  const activeFocusId = hoveredNodeId || selectedNodeId;
  const connectedIds = useMemo(() => {
    if (!activeFocusId) return null;
    const set = new Set<string>([activeFocusId]);
    baseGraph.edges.forEach((edge) => {
      if (edge.fromId === activeFocusId) set.add(edge.toId);
      if (edge.toId === activeFocusId) set.add(edge.fromId);
    });
    return set;
  }, [activeFocusId, baseGraph.edges]);

  const selectedNode = selectedNodeId ? nodeMap.get(selectedNodeId) ?? null : null;
  const selectedNote: Note | null = useMemo(() => {
    if (!selectedNode?.noteId) return null;
    return rawNotes.find((n) => n.id === selectedNode.noteId) ?? null;
  }, [selectedNode, rawNotes]);

  const selectedNoteCrossLinks = useMemo(() => {
    if (!selectedNote) return [];
    return baseGraph.edges.filter(
      (e) =>
        e.kind === 'CROSS_LINK' &&
        (e.fromNoteId === selectedNote.id || e.toNoteId === selectedNote.id)
    );
  }, [selectedNote, baseGraph.edges]);

  const connectSourceNode = useMemo(() => {
    if (connectSourceNoteId === null) return null;
    return nodes.find((n) => n.kind === 'NOTE' && n.noteId === connectSourceNoteId) ?? null;
  }, [connectSourceNoteId, nodes]);

  const hasCustomOffsets = Object.keys(nodeOffsets).length > 0;

  const enterFocusMode = useCallback(() => {
    setFolderFilterOpen(false);
    setIsFocusMode(true);
  }, []);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Top Workspace Toolbar (hidden in Focus / Full View mode) */}
      {!isFocusMode && (
        <header className="z-20 flex flex-wrap items-center justify-between gap-2.5 border-b border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-4 sm:px-6 py-3">
          <div className="flex w-full md:w-auto items-center justify-between gap-3 min-w-0">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={onOpenDrawer}
                className="lg:hidden rounded-xl p-2 hover:bg-black/5 dark:hover:bg-white/10"
                aria-label="Open navigation"
              >
                <Menu className="h-5 w-5" />
              </button>
              <div className="flex items-center gap-2">
                <Network className="h-5 w-5 text-[#7C4DFF]" />
                <h1 className="font-display text-lg font-bold whitespace-nowrap">Mind Map</h1>
              </div>
              {hasAnyData && (
                <span className="hidden xl:inline text-xs text-[#4A4458] dark:text-[#C8C0DD] tabular-nums whitespace-nowrap">
                  · {rawNotes.length} {rawNotes.length === 1 ? 'note' : 'notes'} · {allNotebooks.length}{' '}
                  {allNotebooks.length === 1 ? 'branch' : 'branches'}
                </span>
              )}
            </div>

            <button
              type="button"
              onClick={enterFocusMode}
              className="md:hidden flex items-center gap-1.5 rounded-lg border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-2.5 py-1.5 text-xs font-semibold text-[#1C1833] dark:text-[#F0EBF9] hover:bg-[#EDE7F6] dark:hover:bg-[#282046] whitespace-nowrap shrink-0"
              title="Hide toolbars for a full-screen mind map view"
              aria-label="Hide toolbars and expand mind map"
            >
              <Expand className="h-3.5 w-3.5 text-[#7C4DFF]" />
              <span>Full View</span>
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2">
          {/* Search filter */}
          <div className="relative w-36 sm:w-48">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-[#4A4458] dark:text-[#C8C0DD]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Find node..."
              className="w-full rounded-lg border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] pl-8 pr-7 py-1.5 text-xs focus:border-[#7C4DFF] focus:outline-none"
            />
            {searchQuery && (
              <button
                type="button"
                onClick={() => setSearchQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#4A4458] dark:text-[#C8C0DD]"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {/* Group By segmented control */}
          <div className="flex items-center rounded-lg border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] p-0.5 text-xs">
            <button
              type="button"
              onClick={() => {
                setGroupBy('NOTEBOOK');
                clearNodeOffsets();
              }}
              className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap transition-colors ${
                groupBy === 'NOTEBOOK'
                  ? 'bg-white dark:bg-[#282046] text-[#1C1833] dark:text-[#F0EBF9] shadow-xs'
                  : 'text-[#4A4458] dark:text-[#C8C0DD]'
              }`}
            >
              Notebooks
            </button>
            <button
              type="button"
              onClick={() => {
                setGroupBy('TAG');
                clearNodeOffsets();
              }}
              className={`rounded-md px-2.5 py-1 font-medium whitespace-nowrap transition-colors ${
                groupBy === 'TAG'
                  ? 'bg-white dark:bg-[#282046] text-[#1C1833] dark:text-[#F0EBF9] shadow-xs'
                  : 'text-[#4A4458] dark:text-[#C8C0DD]'
              }`}
            >
              Tags
            </button>
          </div>

          {/* Direction toggle */}
          <button
            type="button"
            onClick={() => {
              setDirection((d) => (d === 'TREE_RIGHT' ? 'RADIAL' : 'TREE_RIGHT'));
              clearNodeOffsets();
              didInitialFitRef.current = false;
            }}
            className="flex items-center gap-1.5 rounded-lg border border-[#E0D7F4] dark:border-[#362F4A] px-2.5 py-1.5 text-xs font-medium text-[#1C1833] dark:text-[#F0EBF9] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835] whitespace-nowrap"
            title="Switch between Tree and Radial layout"
          >
            <GitBranch className="h-3.5 w-3.5 text-[#7C4DFF]" />
            <span>{direction === 'TREE_RIGHT' ? 'Tree' : 'Radial'}</span>
          </button>

          {/* Navigation / Lock Mode toggle */}
          <button
            type="button"
            onClick={toggleNavigateMode}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
              isNavigateMode
                ? 'border-emerald-500 bg-emerald-500 text-white shadow-xs'
                : 'border-[#E0D7F4] dark:border-[#362F4A] text-[#1C1833] dark:text-[#F0EBF9] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]'
            }`}
            title="Navigation mode: pan & zoom freely while locking notes and folders in place"
          >
            {isNavigateMode ? (
              <Lock className="h-3.5 w-3.5" />
            ) : (
              <Hand className="h-3.5 w-3.5 text-[#7C4DFF]" />
            )}
            <span>{isNavigateMode ? 'Navigate On' : 'Navigate'}</span>
          </button>

          {/* Connect / Link Mode toggle */}
          <button
            type="button"
            onClick={() => {
              const next = !isConnectModeRef.current;
              setIsConnectMode(next);
              if (next) {
                isNavigateModeRef.current = false;
                setIsNavigateMode(false);
                updateMindMapPrefsRef.current((prev) => ({ ...prev, navMode: false }));
              } else {
                setConnectSourceNoteId(null);
                setCursorGraphPos(null);
              }
            }}
            className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
              isConnectMode
                ? 'border-[#3B82F6] bg-[#3B82F6] text-white'
                : 'border-[#E0D7F4] dark:border-[#362F4A] text-[#1C1833] dark:text-[#F0EBF9] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]'
            }`}
            title="Connect two notes with a link or move a note to another branch"
          >
            <Link2 className="h-3.5 w-3.5" />
            <span>{isConnectMode ? 'Connecting...' : 'Connect'}</span>
          </button>

          {/* Cross-links visibility toggle */}
          <button
            type="button"
            onClick={() => setShowCrossLinks((v) => !v)}
            className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap transition-colors ${
              showCrossLinks
                ? 'border-[#7C4DFF] bg-[#EDE7F6] dark:bg-[#282046] text-[#311B92] dark:text-[#EDE7F6]'
                : 'border-[#E0D7F4] dark:border-[#362F4A] text-[#4A4458] dark:text-[#C8C0DD]'
            }`}
            title="Show or hide cross-links"
          >
            Links {showCrossLinks ? 'On' : 'Off'}
          </button>

          {/* Visible Folders selector */}
          {folderFilterItems.length > 0 && (
            <button
              type="button"
              onClick={() => setFolderFilterOpen((v) => !v)}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-semibold whitespace-nowrap transition-colors ${
                folderFilterOpen || visibleFolderCount < folderFilterItems.length
                  ? 'border-emerald-500/70 bg-emerald-500/12 text-emerald-700 dark:text-emerald-300'
                  : 'border-[#E0D7F4] dark:border-[#362F4A] text-[#1C1833] dark:text-[#F0EBF9] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]'
              }`}
              title="Choose which folders are visible on the Mind Map"
            >
              <Folder className="h-3.5 w-3.5 text-emerald-500" />
              <span>Folders</span>
              <span className="tabular-nums text-[11px] opacity-80">
                {visibleFolderCount}/{folderFilterItems.length}
              </span>
            </button>
          )}

          {/* Dark Blueprint Canvas toggle (when in Light app theme) */}
          {!isDarkTheme && (
            <button
              type="button"
              onClick={() => setBlueprintDarkCanvas((v) => !v)}
              className={`hidden md:inline-flex rounded-lg border px-2.5 py-1.5 text-xs font-medium whitespace-nowrap ${
                blueprintDarkCanvas
                  ? 'border-[#362F4A] bg-[#141926] text-[#E2E8F0]'
                  : 'border-[#E0D7F4] bg-white text-[#1C1833]'
              }`}
              title="Toggle dark blueprint canvas"
            >
              {blueprintDarkCanvas ? 'Dark Grid' : 'Light Grid'}
            </button>
          )}

          {/* Add Folder (Notebook Branch) */}
          <button
            type="button"
            onClick={() => {
              setQuickBranchName('');
              setQuickBranchColor(
                pickNextNotebookColor(allNotebooks.map((n) => n.colorHex))
              );
              setQuickBranchModalOpen(true);
            }}
            className="flex items-center gap-1.5 rounded-lg border border-[#E0D7F4] dark:border-[#362F4A] px-2.5 py-1.5 text-xs font-semibold text-[#1C1833] dark:text-[#F0EBF9] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835] whitespace-nowrap"
            title="Create new folder in Mind Map"
          >
            <FolderPlus className="h-3.5 w-3.5 text-[#7C4DFF]" />
            <span>New Folder</span>
          </button>

          {/* Add Note */}
          <button
            type="button"
            onClick={() => openQuickAddNoteModal(selectedNode?.notebookId ?? null, null)}
            style={{ backgroundColor: accent }}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:opacity-95 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            <span>Add Note</span>
          </button>

          {/* Focus / Full View toggle (desktop/tablet) */}
          <button
            type="button"
            onClick={enterFocusMode}
            className="hidden md:flex items-center gap-1.5 rounded-lg border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-2.5 py-1.5 text-xs font-semibold text-[#1C1833] dark:text-[#F0EBF9] hover:bg-[#EDE7F6] dark:hover:bg-[#282046] whitespace-nowrap shrink-0"
            title="Hide toolbars for a full-screen mind map view"
            aria-label="Hide toolbars and expand mind map"
          >
            <Expand className="h-3.5 w-3.5 text-[#7C4DFF]" />
            <span>Full View</span>
          </button>
        </div>
      </header>
      )}

      {/* Main Split Layer Wrapper: Layer 1 (Interactive Canvas) + Layer 2 (Overlays) */}
      <div className="relative flex-1 overflow-hidden">
        {/* LAYER 1: Interactive Pan/Zoom/Drag Canvas */}
        <div
          ref={viewportRef}
          onPointerDownCapture={handleViewportPointerDownCapture}
          onPointerDown={handleCanvasPointerDown}
          onPointerMove={handleViewportPointerMove}
          className={`absolute inset-0 touch-none select-none overflow-hidden ${
            useDarkCanvas ? 'bg-[#0E131F] text-[#E5E7EB]' : 'bg-[#F5F3FB] text-[#1C1833]'
          } ${
            isConnectMode
              ? 'cursor-crosshair'
              : isPanningCursor
              ? 'cursor-grabbing'
              : hasAnyData
              ? 'cursor-grab'
              : ''
          }`}
          style={{
            touchAction: 'none',
          }}
        >
          {hasAnyData && (
            <div
              className="pointer-events-none absolute left-1/2 top-1/2 origin-top-left"
              style={{
                transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                willChange: isInteracting ? 'transform' : 'auto',
              }}
            >
              {/* GPU-Composited Blueprint Grid + SVG Edges Layer */}
              <svg
                className="overflow-visible"
                width="1"
                height="1"
                style={{ position: 'absolute', left: 0, top: 0 }}
              >
                <defs>
                  <pattern
                    id="ls-blueprint-grid"
                    width="28"
                    height="28"
                    patternUnits="userSpaceOnUse"
                  >
                    <path
                      d="M 28 0 L 0 0 0 28"
                      fill="none"
                      stroke={
                        useDarkCanvas
                          ? 'rgba(148, 163, 184, 0.065)'
                          : 'rgba(103, 58, 183, 0.065)'
                      }
                      strokeWidth="1"
                    />
                  </pattern>
                </defs>

                <rect
                  x="-5000"
                  y="-5000"
                  width="10000"
                  height="10000"
                  fill="url(#ls-blueprint-grid)"
                  pointerEvents="none"
                />

                {baseGraph.edges.map((edge) => {
                  const from = nodeMap.get(edge.fromId);
                  const to = nodeMap.get(edge.toId);
                  if (!from || !to) return null;

                  const isRemovingEdge =
                    removingNodeIds.has(edge.fromId) || removingNodeIds.has(edge.toId);
                  const isHighlighted =
                    !connectedIds ||
                    (connectedIds.has(edge.fromId) && connectedIds.has(edge.toId));

                  if (edge.kind === 'CROSS_LINK') {
                    const startX = from.x + from.width / 2;
                    const startY = from.y;
                    const endX = to.x + to.width / 2;
                    const endY = to.y;
                    const ctrlOffset = Math.max(90, Math.abs(endY - startY) * 0.45);
                    const ctrlX = Math.max(startX, endX) + ctrlOffset;
                    const path = `M ${startX} ${startY} C ${ctrlX} ${startY}, ${ctrlX} ${endY}, ${endX} ${endY}`;

                    return (
                      <path
                        key={edge.id}
                        d={path}
                        fill="none"
                        stroke={edge.isExplicitLink ? '#38BDF8' : edge.color}
                        strokeWidth={isHighlighted ? 2.2 : 1.4}
                        strokeDasharray={edge.isExplicitLink ? '7 4' : '5 5'}
                        opacity={isRemovingEdge ? 0 : isHighlighted ? 0.85 : 0.25}
                      />
                    );
                  }

                  const goingRight = to.x >= from.x;
                  const startX = goingRight
                    ? from.x + from.width / 2
                    : from.x - from.width / 2;
                  const endX = goingRight ? to.x - to.width / 2 : to.x + to.width / 2;
                  const startY =
                    from.kind === 'GROUP' && groupBy === 'NOTEBOOK' ? from.y + 4 : from.y;
                  const endY =
                    to.kind === 'GROUP' && groupBy === 'NOTEBOOK' ? to.y + 4 : to.y;
                  const curveFactor = from.kind === 'GROUP' ? 0.66 : 0.52;
                  const c1x = startX + (endX - startX) * curveFactor;
                  const c2x = endX - (endX - startX) * curveFactor;
                  const path = `M ${startX} ${startY} C ${c1x} ${startY}, ${c2x} ${endY}, ${endX} ${endY}`;

                  const mutedEdge = getMindMapMutedPalette(
                    edge.color || '#7C4DFF',
                    useDarkCanvas
                  );
                  const glowColor = mutedEdge.edgeGlow;
                  const coreColor = mutedEdge.edgeCore;

                  // Mid-curve glowing orb on primary Root -> Branch curves
                  const isRootBranchEdge = from.kind === 'ROOT';
                  const t = 0.48;
                  const mt = 1 - t;
                  const midDotX =
                    mt * mt * mt * startX +
                    3 * mt * mt * t * c1x +
                    3 * mt * t * t * c2x +
                    t * t * t * endX;
                  const midDotY =
                    mt * mt * mt * startY +
                    3 * mt * mt * t * startY +
                    3 * mt * t * t * endY +
                    t * t * t * endY;

                  // Open chevron arrow for Folder -> Note edges
                  const isGroupToNote = from.kind === 'GROUP' && to.kind === 'NOTE';
                  const arrowDir = goingRight ? -1 : 1;
                  const arrowPath = `M ${endX + arrowDir * 5.5} ${endY - 3.5} L ${endX + arrowDir * 0.5} ${endY} L ${endX + arrowDir * 5.5} ${endY + 3.5}`;

                  return (
                    <g key={edge.id}>
                      <path
                        d={path}
                        fill="none"
                        stroke={glowColor}
                        strokeWidth={isHighlighted ? 5.5 : 3.5}
                        strokeLinecap="round"
                        opacity={isRemovingEdge ? 0 : isHighlighted ? 0.24 : 0.07}
                      />
                      <path
                        d={path}
                        fill="none"
                        stroke={coreColor}
                        strokeWidth={isHighlighted ? 2.1 : 1.4}
                        strokeLinecap="round"
                        opacity={isRemovingEdge ? 0 : isHighlighted ? 0.92 : 0.26}
                      />
                      {!isRemovingEdge && isRootBranchEdge && (
                        <>
                          <circle
                            cx={startX}
                            cy={startY}
                            r={2.5}
                            fill="#93C5FD"
                            opacity={isHighlighted ? 0.72 : 0.22}
                          />
                          <circle
                            cx={midDotX}
                            cy={midDotY}
                            r={5.5}
                            fill={glowColor}
                            opacity={isHighlighted ? 0.28 : 0.08}
                          />
                          <circle
                            cx={midDotX}
                            cy={midDotY}
                            r={2.5}
                            fill={coreColor}
                            opacity={isHighlighted ? 0.95 : 0.28}
                          />
                          <circle
                            cx={endX}
                            cy={endY}
                            r={2.8}
                            fill={coreColor}
                            opacity={isHighlighted ? 0.95 : 0.28}
                          />
                        </>
                      )}
                      {!isRemovingEdge && !isRootBranchEdge && (
                        <>
                          <circle
                            cx={startX}
                            cy={startY}
                            r={2.4}
                            fill={coreColor}
                            opacity={isHighlighted ? 0.92 : 0.26}
                          />
                          {isGroupToNote ? (
                            <path
                              d={arrowPath}
                              fill="none"
                              stroke={coreColor}
                              strokeWidth={isHighlighted ? 2.1 : 1.4}
                              strokeLinecap="round"
                              strokeLinejoin="round"
                              opacity={isHighlighted ? 0.95 : 0.28}
                            />
                          ) : (
                            <circle
                              cx={endX}
                              cy={endY}
                              r={2.3}
                              fill={coreColor}
                              opacity={isHighlighted ? 0.9 : 0.26}
                            />
                          )}
                        </>
                      )}
                    </g>
                  );
                })}

                {/* Live rubber-band connecting line when Connect Mode has a source node */}
                {isConnectMode && connectSourceNode && cursorGraphPos && (
                  <line
                    x1={connectSourceNode.x}
                    y1={connectSourceNode.y}
                    x2={cursorGraphPos.x}
                    y2={cursorGraphPos.y}
                    stroke="#38BDF8"
                    strokeWidth={2.5}
                    strokeDasharray="6 4"
                  />
                )}
              </svg>

              {/* HTML Interactive Nodes Layer (GPU-composited translate3d for smooth drag & reflow) */}
              {nodes.map((node) => {
                const isSelected = selectedNodeId === node.id;
                const isDraggingThis = draggingNodeId === node.id;
                const isRemovingThis = removingNodeIds.has(node.id);
                const isConnectSource =
                  isConnectMode &&
                  connectSourceNoteId !== null &&
                  node.kind === 'NOTE' &&
                  node.noteId === connectSourceNoteId;
                const isCollapsed = collapsedIds.has(node.id);
                const matchesSearch =
                  !searchLower ||
                  node.label.toLowerCase().includes(searchLower) ||
                  (node.subtitle || '').toLowerCase().includes(searchLower);

                const isDimmed =
                  (searchLower && !matchesSearch) ||
                  (!isConnectMode &&
                    connectedIds &&
                    !connectedIds.has(node.id) &&
                    !searchLower);

                const isRoot = node.kind === 'ROOT';
                const isGroup = node.kind === 'GROUP';
                const isFolderNode = isGroup && groupBy === 'NOTEBOOK';
                const isNote = node.kind === 'NOTE';
                const isSubitem = node.kind === 'SUBITEM';

                const tx = node.x - node.width / 2;
                const ty = node.y - node.height / 2;
                const scaleSuffix = isRemovingThis
                  ? ' scale(0.84)'
                  : isDraggingThis
                  ? ' scale(1.03)'
                  : '';

                const baseColor = node.color || '#7C4DFF';
                const muted = getMindMapMutedPalette(baseColor, useDarkCanvas);
                const pillForeground = isRoot
                  ? useDarkCanvas
                    ? '#F8FAFC'
                    : '#1C1833'
                  : muted.foreground;
                const isWhiteText = pillForeground === '#FFFFFF';
                const recessedBtnBg = useDarkCanvas
                  ? 'rgba(255, 255, 255, 0.12)'
                  : 'rgba(28, 24, 51, 0.08)';
                const recessedBtnBorder = `${muted.folderRim}66`;

                const nodeBackground = isRoot
                  ? useDarkCanvas
                    ? 'radial-gradient(circle at 38% 32%, #293346 0%, #1B2333 58%, #121826 100%)'
                    : 'radial-gradient(circle at 38% 32%, #FFFFFF 0%, #F1ECFA 70%, #E4DCF6 100%)'
                  : isNote || isSubitem
                  ? `linear-gradient(90deg, ${muted.noteLeft} 0%, ${muted.noteMid} 44%, ${muted.noteRight} 100%)`
                  : `linear-gradient(180deg, ${muted.folderTop} 0%, ${muted.folderMid} 52%, ${muted.folderBottom} 100%)`;

                const folderGradId = `folder-grad-${node.id.replace(/[^a-zA-Z0-9_-]/g, '_')}`;
                const folderStrokeColor = isSelected
                  ? useDarkCanvas
                    ? '#F8FAFC'
                    : '#1C1833'
                  : muted.folderRim;
                const folderDropShadow = isDraggingThis
                  ? `drop-shadow(0 12px 22px rgba(0, 0, 0, 0.45)) drop-shadow(0 0 16px ${muted.edgeGlow}55)`
                  : isSelected
                  ? `drop-shadow(0 8px 18px rgba(0, 0, 0, 0.36)) drop-shadow(0 0 14px ${muted.edgeGlow}60)`
                  : useDarkCanvas
                  ? `drop-shadow(0 5px 12px rgba(0, 0, 0, 0.35)) drop-shadow(0 0 10px ${muted.edgeGlow}36)`
                  : `drop-shadow(0 4px 10px ${muted.edgeGlow}28)`;

                const noteCardBoxShadow = isDraggingThis
                  ? `inset 6px 0 14px -4px ${muted.edgeCore}75, 0 14px 30px rgba(0, 0, 0, 0.45), 0 0 18px ${muted.edgeGlow}44`
                  : isConnectSource
                  ? `0 0 0 2.5px #38BDF8, 0 0 20px rgba(56, 189, 248, 0.45)`
                  : isSelected
                  ? `0 0 0 2px ${useDarkCanvas ? '#F8FAFC' : '#1C1833'}, inset 6px 0 14px -4px ${muted.edgeCore}80, 0 8px 20px rgba(0, 0, 0, 0.34)`
                  : useDarkCanvas
                  ? `inset 6px 0 14px -4px ${muted.edgeCore}70, 0 6px 16px rgba(0, 0, 0, 0.32), 0 0 12px ${muted.edgeGlow}28`
                  : `inset 5px 0 12px -4px ${muted.edgeCore}44, 0 4px 12px ${muted.edgeGlow}24`;

                return (
                  <div
                    key={node.id}
                    data-mindmap-node="true"
                    onPointerDown={(e) => handleNodePointerDown(e, node)}
                    onPointerEnter={() => setHoveredNodeId(node.id)}
                    onPointerLeave={() => setHoveredNodeId(null)}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      if (!isConnectMode && node.noteId) {
                        onNoteClick(node.noteId);
                      }
                    }}
                    style={{
                      left: 0,
                      top: 0,
                      transform: `translate3d(${tx}px, ${ty}px, 0)${scaleSuffix}`,
                      transition: isInteracting
                        ? 'none'
                        : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1), opacity 180ms ease',
                      willChange: isDraggingThis || isInteracting ? 'transform' : 'auto',
                      zIndex: isDraggingThis ? 30 : isSelected ? 20 : 1,
                      width: `${node.width}px`,
                      height: `${node.height}px`,
                      borderColor: isFolderNode
                        ? 'transparent'
                        : isConnectSource
                        ? '#38BDF8'
                        : isRoot
                        ? useDarkCanvas
                          ? '#39465C'
                          : '#C5BAE8'
                        : isNote || isSubitem
                        ? `${muted.noteRim}99`
                        : muted.folderRim,
                      background: isFolderNode ? 'transparent' : nodeBackground,
                      color: pillForeground,
                      boxShadow: isFolderNode
                        ? 'none'
                        : isRoot
                        ? useDarkCanvas
                          ? '0 10px 28px rgba(0, 0, 0, 0.55), inset 0 1px 1px rgba(255, 255, 255, 0.1)'
                          : '0 8px 24px rgba(103, 58, 183, 0.18), inset 0 1px 1px rgba(255, 255, 255, 0.9)'
                        : noteCardBoxShadow,
                      filter: isFolderNode ? folderDropShadow : undefined,
                      opacity: isRemovingThis ? 0 : isDimmed ? 0.28 : 1,
                    }}
                    className={`group pointer-events-auto touch-none absolute flex items-center ${
                      isConnectMode
                        ? 'cursor-crosshair'
                        : 'cursor-grab active:cursor-grabbing'
                    } ${
                      isRoot
                        ? 'overflow-visible rounded-full border justify-center text-center font-display text-xs font-semibold tracking-wider'
                        : isFolderNode
                        ? 'overflow-visible px-3.5 pt-[8px] justify-between gap-2'
                        : isNote
                        ? 'rounded-[10px] border px-3 justify-between gap-2'
                        : isSubitem
                        ? 'rounded-[8px] border px-2.5 justify-between gap-1.5'
                        : 'rounded-full border px-3.5 justify-between gap-2'
                    }`}
                  >
                    {isRoot && (
                      <>
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none absolute -inset-[16px] rounded-full border ${
                            useDarkCanvas
                              ? 'border-slate-400/12'
                              : 'border-violet-400/20'
                          }`}
                        />
                        <span
                          aria-hidden="true"
                          className={`pointer-events-none absolute -inset-[7px] rounded-full border ${
                            useDarkCanvas
                              ? 'border-slate-400/18 bg-slate-700/12'
                              : 'border-violet-400/25 bg-violet-100/30'
                          }`}
                        />
                      </>
                    )}

                    {isFolderNode && (
                      <svg
                        width={node.width}
                        height={node.height}
                        viewBox={`0 0 ${node.width} ${node.height}`}
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-0 overflow-visible"
                      >
                        <defs>
                          <linearGradient id={folderGradId} x1="0" y1="0" x2="0" y2="1">
                            <stop offset="0%" stopColor={muted.folderTop} stopOpacity={0.92} />
                            <stop offset="52%" stopColor={muted.folderMid} stopOpacity={0.9} />
                            <stop offset="100%" stopColor={muted.folderBottom} stopOpacity={0.92} />
                          </linearGradient>
                        </defs>
                        <path
                          d={buildFolderSilhouettePath(node.width, node.height)}
                          fill={`url(#${folderGradId})`}
                          stroke={folderStrokeColor}
                          strokeWidth={isSelected ? 2.1 : 1.35}
                          strokeLinejoin="round"
                        />
                      </svg>
                    )}

                    {isRoot ? (
                      <div className="relative z-10 flex flex-col items-center justify-center px-2">
                        <span
                          className={
                            useDarkCanvas ? 'text-[#F1F5F9]' : 'text-[#1C1833]'
                          }
                        >
                          {node.label}
                        </span>
                      </div>
                    ) : (
                      <>
                        <div className="relative z-10 flex items-center gap-2 min-w-0 flex-1">
                          <span
                            className="shrink-0 opacity-90"
                            style={{
                              color: pillForeground,
                            }}
                          >
                            {isGroup ? (
                              groupBy === 'NOTEBOOK' ? (
                                <Folder className="h-[17px] w-[17px] stroke-[2]" />
                              ) : (
                                <TagIcon className="h-4 w-4 stroke-[2]" />
                              )
                            ) : isNote ? (
                              renderNoteTypeIcon(node.noteType, 'h-4 w-4 stroke-[1.9]')
                            ) : isSubitem ? (
                              node.isChecked === true ? (
                                <CheckCircle2 className="h-3.5 w-3.5" />
                              ) : node.isChecked === false ? (
                                <Square className="h-3.5 w-3.5" />
                              ) : (
                                <Circle className="h-2.5 w-2.5 fill-current" />
                              )
                            ) : null}
                          </span>
                          <span
                            style={{
                              color: pillForeground,
                              textShadow: isWhiteText
                                ? '0 1px 2px rgba(0, 0, 0, 0.24)'
                                : undefined,
                            }}
                            className={`truncate ${
                              isGroup
                                ? 'text-[13px] font-semibold tracking-wide uppercase'
                                : isNote
                                ? 'text-[13px] font-medium'
                                : 'text-[11px] font-medium'
                            } ${isSubitem && node.isChecked ? 'line-through opacity-70' : ''}`}
                          >
                            {node.label}
                          </span>
                        </div>

                        <div className="relative z-10 flex items-center gap-1.5 shrink-0">
                          {isNote && (
                            <span
                              className="text-[11px] font-normal tracking-tight opacity-60"
                              style={{ color: pillForeground }}
                            >
                              {getNoteTypeExtension(node.noteType)}
                            </span>
                          )}
                          {isNote && node.isPinned && (
                            <Pin
                              className="h-3.5 w-3.5 fill-current opacity-85"
                              style={{
                                color: pillForeground,
                              }}
                            />
                          )}
                          {isGroup && groupBy === 'NOTEBOOK' && (
                            <button
                              type="button"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                openQuickAddNoteModal(node.notebookId ?? null, null);
                              }}
                              title={`Add note to ${node.label}`}
                              style={{
                                background: recessedBtnBg,
                                color: pillForeground,
                                border: `1px solid ${recessedBtnBorder}`,
                              }}
                              className="flex h-6 w-6 items-center justify-center rounded-full transition-transform hover:scale-105 active:scale-95"
                            >
                              <Plus className="h-3.5 w-3.5 stroke-[2.2]" />
                            </button>
                          )}
                          {node.hasChildren && (
                            <button
                              type="button"
                              onPointerDown={(e) => e.stopPropagation()}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleCollapseNode(node.id);
                              }}
                              title={isCollapsed ? 'Expand branch' : 'Collapse branch'}
                              style={{
                                background: recessedBtnBg,
                                color: pillForeground,
                                border: `1px solid ${recessedBtnBorder}`,
                              }}
                              className={`flex items-center justify-center rounded-full transition-transform hover:scale-105 active:scale-95 ${
                                isGroup ? 'h-6 w-6' : 'h-5 w-5'
                              }`}
                            >
                              {isCollapsed ? (
                                <ChevronRight className="h-3.5 w-3.5 stroke-[2.2]" />
                              ) : (
                                <ChevronDown className="h-3.5 w-3.5 stroke-[2.2]" />
                              )}
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* LAYER 2: Floating Interactive Overlays (Never intercepted by canvas pointer capture) */}
        <div className="pointer-events-none absolute inset-0 z-20">
          {/* Empty State Overlay */}
          {!hasAnyData && (
            <div className="pointer-events-auto flex h-full flex-col items-center justify-center p-6 text-center">
              <div
                className={`mb-4 flex h-16 w-16 items-center justify-center rounded-full border border-[#4C8BF5]/40 bg-[#4C8BF5]/10 text-[#60A5FA] shadow-[0_0_28px_rgba(76,139,245,0.22)]`}
              >
                <Network className="h-8 w-8" />
              </div>
              <h2
                className={`font-display text-xl font-bold ${
                  useDarkCanvas ? 'text-[#F1F5F9]' : 'text-[#1C1833]'
                }`}
              >
                Visualize Your Notes as a Mind Map
              </h2>
              <p
                className={`mt-2 max-w-md text-sm ${
                  useDarkCanvas ? 'text-[#CBD5E1]' : 'text-[#4A4458]'
                }`}
              >
                Create branches and notes directly here, drag nodes freely, and connect related ideas together.
              </p>
              <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                <button
                  type="button"
                  onClick={() => {
                    setQuickBranchName('');
                    setQuickBranchColor(
                      pickNextNotebookColor(allNotebooks.map((n) => n.colorHex))
                    );
                    setQuickBranchModalOpen(true);
                  }}
                  className={`flex items-center gap-2 rounded-xl border px-5 py-2.5 text-sm font-semibold transition-colors ${
                    useDarkCanvas
                      ? 'border-[#334155] bg-[#161E2E] text-[#E2E8F0] hover:bg-[#1E293B]'
                      : 'border-[#E0D7F4] bg-white text-[#1C1833] hover:bg-[#EDE7F6]'
                  }`}
                >
                  <FolderPlus className="h-4 w-4 text-[#7C4DFF]" />
                  <span>New Folder</span>
                </button>
                <button
                  type="button"
                  onClick={() => openQuickAddNoteModal(null, null)}
                  style={{ backgroundColor: accent }}
                  className="flex items-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:opacity-95"
                >
                  <Plus className="h-4 w-4" />
                  <span>Add First Note</span>
                </button>
                <button
                  type="button"
                  onClick={seedSampleMindMapWorkspace}
                  className={`flex items-center gap-2 rounded-xl border px-5 py-2.5 text-sm font-semibold transition-colors ${
                    useDarkCanvas
                      ? 'border-[#334155] bg-[#161E2E] text-[#E2E8F0] hover:bg-[#1E293B]'
                      : 'border-[#E0D7F4] bg-white text-[#1C1833] hover:bg-[#EDE7F6]'
                  }`}
                >
                  <Sparkles className="h-4 w-4 text-[#60A5FA]" />
                  <span>Load Sample Mind Map</span>
                </button>
              </div>
            </div>
          )}

          {/* Focus Mode Restore Button */}
          {isFocusMode && (
            <button
              type="button"
              onClick={() => setIsFocusMode(false)}
              className={`safe-pos-top-right pointer-events-auto absolute z-30 flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 py-2 text-xs font-semibold shadow-lg backdrop-blur-md transition-transform active:scale-95 whitespace-nowrap shrink-0 ${
                useDarkCanvas
                  ? 'border-[#2D3748] bg-[#141B29]/88 text-[#F1F5F9] hover:bg-[#1E293B]'
                  : 'border-[#E0D7F4] bg-white/92 text-[#1C1833] hover:bg-[#F3EEF9]'
              }`}
              title="Show toolbars and controls"
              aria-label="Show toolbars and controls"
            >
              <Shrink className="h-4 w-4 text-[#7C4DFF]" />
              <span>Show UI</span>
            </button>
          )}

          {/* Folder Visibility Checklist Popover */}
          {!isFocusMode && folderFilterOpen && folderFilterItems.length > 0 && (
            <>
              <div
                className="pointer-events-auto fixed inset-0 z-30"
                onClick={() => setFolderFilterOpen(false)}
              />
              <div
                className={`safe-pos-top-right pointer-events-auto absolute z-40 w-80 max-w-[calc(100vw-1.5rem)] rounded-2xl border p-3.5 shadow-2xl ${
                  useDarkCanvas
                    ? 'border-[#2D3748] bg-[#141B29]/95 text-[#F1F5F9]'
                    : 'border-[#E0D7F4] bg-white/95 text-[#1C1833]'
                }`}
              >
                <div className="mb-2.5 flex items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-bold">Visible Folders</h3>
                    <p className="text-[11px] opacity-65 tabular-nums">
                      {visibleFolderCount} of {folderFilterItems.length} shown on Mind Map
                    </p>
                  </div>
                  <div className="flex items-center gap-1.5">
                    {visibleFolderCount < folderFilterItems.length ? (
                      <button
                        type="button"
                        onClick={() => {
                          const empty = new Set<string>();
                          hiddenFolderKeysRef.current = empty;
                          setHiddenFolderKeys(empty);
                          updateMindMapPrefsRef.current((prev) => ({ ...prev, hiddenFolders: [] }));
                          setSelectedNodeId(null);
                        }}
                        className="rounded-lg bg-emerald-500/15 px-2 py-1 text-[11px] font-semibold text-emerald-500 hover:bg-emerald-500/25"
                      >
                        Show All
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          const allKeys = folderFilterItems.map((item) => item.key);
                          const nextHidden = new Set(allKeys);
                          hiddenFolderKeysRef.current = nextHidden;
                          setHiddenFolderKeys(nextHidden);
                          updateMindMapPrefsRef.current((prev) => ({
                            ...prev,
                            hiddenFolders: allKeys,
                          }));
                          setSelectedNodeId(null);
                        }}
                        className="rounded-lg px-2 py-1 text-[11px] font-semibold opacity-70 hover:bg-white/10 hover:opacity-100"
                      >
                        Hide All
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setFolderFilterOpen(false)}
                      className="rounded-lg p-1 opacity-70 hover:opacity-100"
                      aria-label="Close folder visibility list"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>

                <div className="max-h-[48vh] space-y-1 overflow-y-auto pr-0.5">
                  {folderFilterItems.map((item) => {
                    const isVisible = !hiddenFolderKeys.has(item.key);
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => toggleFolderVisibility(item.key)}
                        className={`flex w-full items-center justify-between gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                          useDarkCanvas
                            ? 'hover:bg-white/8'
                            : 'hover:bg-[#F3EEF9]'
                        } ${isVisible ? '' : 'opacity-55'}`}
                      >
                        <div className="flex min-w-0 flex-1 items-center gap-2.5">
                          <span
                            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg"
                            style={{
                              backgroundColor: `${item.colorHex}26`,
                              color: item.colorHex,
                            }}
                          >
                            <Folder className="h-4 w-4 stroke-[2.2]" />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-xs font-semibold">
                              {item.label}
                            </div>
                            <div className="text-[11px] opacity-60 tabular-nums">
                              {item.noteCount} {item.noteCount === 1 ? 'note' : 'notes'}
                            </div>
                          </div>
                        </div>

                        <span
                          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                            isVisible
                              ? 'border-emerald-500 bg-emerald-500 text-white shadow-xs'
                              : useDarkCanvas
                              ? 'border-slate-500/60 bg-transparent text-transparent'
                              : 'border-[#C8BFE0] bg-transparent text-transparent'
                          }`}
                        >
                          <Check className="h-3.5 w-3.5 stroke-[3]" />
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>
            </>
          )}

          {/* Connect Mode Banner */}
          {isConnectMode && hasAnyData && (
            <div className="pointer-events-auto absolute left-1/2 top-3 sm:top-4 -translate-x-1/2 w-[calc(100%-1.5rem)] sm:w-auto max-w-lg flex items-center justify-between gap-2 sm:gap-3 rounded-xl border border-[#38BDF8]/50 bg-[#0F172A]/95 px-3 sm:px-4 py-2 text-xs font-medium text-[#E0F2FE] shadow-lg">
              <div className="flex items-center gap-2 min-w-0">
                <Link2 className="h-4 w-4 text-[#38BDF8] shrink-0" />
                <span className="leading-snug">
                  {connectSourceNoteId === null
                    ? 'Step 1: Click any Note node to start a connection'
                    : 'Step 2: Click another Note to link them, or a Notebook branch to move'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  setIsConnectMode(false);
                  setConnectSourceNoteId(null);
                  setCursorGraphPos(null);
                }}
                className="shrink-0 rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-semibold hover:bg-white/20"
              >
                Done
              </button>
            </div>
          )}

          {/* Bottom-Left Canvas Zoom & Tree Controls */}
          {!isFocusMode && hasAnyData && (
            <div
              className={`safe-pos-bottom-left pointer-events-auto absolute max-w-[calc(100vw-1.5rem)] flex flex-wrap items-center gap-1 rounded-xl border p-1 sm:p-1.5 shadow-lg ${
                useDarkCanvas
                  ? 'border-[#2D3748] bg-[#141B29]/95 text-[#E2E8F0]'
                  : 'border-[#E0D7F4] bg-white/95 text-[#1C1833]'
              }`}
            >
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => Math.max(0.35, Number((z - 0.12).toFixed(2))))
                }
                className="rounded-lg p-1.5 hover:bg-white/10"
                title="Zoom Out"
                aria-label="Zoom Out"
              >
                <Minus className="h-4 w-4" />
              </button>
              <span className="w-12 text-center text-xs font-semibold tabular-nums">
                {Math.round(zoom * 100)}%
              </span>
              <button
                type="button"
                onClick={() =>
                  setZoom((z) => Math.min(2.0, Number((z + 0.12).toFixed(2))))
                }
                className="rounded-lg p-1.5 hover:bg-white/10"
                title="Zoom In"
                aria-label="Zoom In"
              >
                <Plus className="h-4 w-4" />
              </button>
              <div className="mx-1 h-4 w-px bg-current opacity-15" />
              <button
                type="button"
                onClick={fitToView}
                className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium hover:bg-white/10"
                title="Fit entire mind map in view"
              >
                <Maximize2 className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Fit</span>
              </button>
              <button
                type="button"
                onClick={collapsedIds.size > 0 ? expandAll : collapseAllBranches}
                className="rounded-lg px-2 py-1 text-xs font-medium hover:bg-white/10"
              >
                {collapsedIds.size > 0 ? 'Expand All' : 'Collapse'}
              </button>
              <div className="mx-1 h-4 w-px bg-current opacity-15" />
              <button
                type="button"
                onClick={toggleNavigateMode}
                className={`flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-semibold transition-colors ${
                  isNavigateMode
                    ? 'bg-emerald-500 text-white'
                    : 'hover:bg-white/10'
                }`}
                title="Lock notes & folders in place while navigating"
              >
                {isNavigateMode ? (
                  <Lock className="h-3.5 w-3.5" />
                ) : (
                  <Hand className="h-3.5 w-3.5" />
                )}
                <span className="hidden sm:inline">{isNavigateMode ? 'Locked' : 'Nav'}</span>
              </button>
              {hasCustomOffsets && (
                <button
                  type="button"
                  onClick={clearNodeOffsets}
                  className="flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-[#60A5FA] hover:bg-white/10"
                  title="Reset dragged node positions"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  <span>Reset</span>
                </button>
              )}
            </div>
          )}

          {/* Bottom-Right Selected Node Inspector */}
          {selectedNode && hasAnyData && (
            <div
              className={`pointer-events-auto absolute sm:w-80 max-h-[55vh] overflow-y-auto rounded-2xl border p-4 shadow-xl ${
                isFocusMode
                  ? 'safe-mindmap-inspector-focus'
                  : 'safe-mindmap-inspector'
              } ${
                useDarkCanvas
                  ? 'border-[#2D3748] bg-[#141B29]/95 text-[#F1F5F9]'
                  : 'border-[#E0D7F4] bg-white/95 text-[#1C1833]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 text-xs opacity-75 mb-1">
                    {selectedNode.kind !== 'ROOT' && (
                      <span
                        className="h-2.5 w-2.5 rounded-full shrink-0"
                        style={{ backgroundColor: selectedNode.color }}
                        aria-hidden="true"
                      />
                    )}
                    <span>
                      {selectedNode.kind === 'ROOT'
                        ? 'Workspace Hub'
                        : selectedNode.kind === 'GROUP'
                        ? groupBy === 'NOTEBOOK'
                          ? 'Notebook Branch'
                          : 'Tag Group'
                        : selectedNode.noteType
                        ? NOTE_TYPE_LABELS[selectedNode.noteType]
                        : 'Sub-item'}
                    </span>
                    {selectedNode.subtitle && (
                      <>
                        <span>·</span>
                        <span className="truncate">{selectedNode.subtitle}</span>
                      </>
                    )}
                  </div>
                  <h3 className="font-display text-sm font-bold truncate">
                    {selectedNode.label}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedNodeId(null)}
                  className="rounded-lg p-1 opacity-70 hover:opacity-100"
                  aria-label="Close inspector"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              {selectedNote && (
                <>
                  {selectedNote.tagsCsv && (
                    <div className="mt-2 text-xs opacity-75 truncate">
                      Tags: {selectedNote.tagsCsv}
                    </div>
                  )}
                  {selectedNote.content.trim() && (
                    <p className="mt-2 text-xs opacity-80 line-clamp-3 leading-relaxed">
                      {selectedNote.content}
                    </p>
                  )}

                  {/* Quick add sub-item directly to this note */}
                  <form onSubmit={handleAddSubItemSubmit} className="mt-3 flex gap-1.5">
                    <input
                      type="text"
                      value={subItemInput}
                      onChange={(e) => setSubItemInput(e.target.value)}
                      placeholder="Add child item / task..."
                      className={`flex-1 rounded-lg border px-2.5 py-1.5 text-xs focus:border-[#7C4DFF] focus:outline-none ${
                        useDarkCanvas
                          ? 'border-[#334155] bg-[#0F172A] text-[#F1F5F9] placeholder:text-slate-400'
                          : 'border-[#E0D7F4] bg-[#F8F6FC] text-[#1C1833]'
                      }`}
                    />
                    <button
                      type="submit"
                      className="rounded-lg bg-[#7C4DFF] px-2.5 py-1.5 text-xs font-semibold text-white hover:opacity-95"
                      title="Add sub-item node"
                    >
                      <Plus className="h-3.5 w-3.5" />
                    </button>
                  </form>

                  {/* Connected cross-links list with Unlink */}
                  {selectedNoteCrossLinks.length > 0 && (
                    <div className="mt-3 space-y-1">
                      <div className="text-[11px] font-semibold opacity-70">
                        Connected Notes
                      </div>
                      {selectedNoteCrossLinks.map((edge) => {
                        const otherId =
                          edge.fromNoteId === selectedNote.id
                            ? edge.toNoteId
                            : edge.fromNoteId;
                        const otherNote = rawNotes.find((n) => n.id === otherId);
                        if (!otherNote) return null;
                        return (
                          <div
                            key={edge.id}
                            className={`flex items-center justify-between gap-2 rounded-lg px-2 py-1 text-xs ${
                              useDarkCanvas ? 'bg-white/5' : 'bg-[#F3EEF9]'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => setSelectedNodeId(`note_${otherNote.id}`)}
                              className="truncate text-left hover:underline"
                            >
                              {otherNote.title || 'Untitled Note'}
                            </button>
                            {edge.isExplicitLink ? (
                              <button
                                type="button"
                                onClick={() => unlinkNotes(selectedNote.id, otherNote.id)}
                                className="shrink-0 rounded p-0.5 text-red-400 hover:bg-red-500/15"
                                title="Remove link"
                              >
                                <Unlink className="h-3 w-3" />
                              </button>
                            ) : (
                              <span className="shrink-0 text-[10px] opacity-65">
                                {edge.label}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Primary Inspector Action Buttons */}
                  <div className="mt-3 flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => onNoteClick(selectedNote.id)}
                      style={{ backgroundColor: accent }}
                      className="flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-white hover:opacity-95"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      <span>Open Editor</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setIsConnectMode(true);
                        setConnectSourceNoteId(selectedNote.id);
                      }}
                      className={`flex items-center gap-1 rounded-xl border px-2.5 py-2 text-xs font-semibold ${
                        useDarkCanvas
                          ? 'border-[#334155] hover:bg-white/10'
                          : 'border-[#E0D7F4] hover:bg-[#F3EEF9]'
                      }`}
                      title="Connect this note to another node"
                    >
                      <Link2 className="h-3.5 w-3.5 text-[#38BDF8]" />
                      <span>Connect</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => togglePinNote(selectedNote.id)}
                      className={`rounded-xl border p-2 ${
                        useDarkCanvas
                          ? 'border-[#334155] hover:bg-white/10'
                          : 'border-[#E0D7F4] hover:bg-[#F3EEF9]'
                      }`}
                      title={selectedNote.isPinned ? 'Unpin note' : 'Pin note'}
                    >
                      <Pin
                        className={`h-3.5 w-3.5 ${
                          selectedNote.isPinned ? 'text-[#FF9800]' : ''
                        }`}
                      />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRemoveNoteFromMap(selectedNote.id)}
                      className={`rounded-xl border p-2 text-red-400 ${
                        useDarkCanvas
                          ? 'border-[#334155] hover:bg-red-950/50'
                          : 'border-[#E0D7F4] hover:bg-red-50'
                      }`}
                      title="Move to Trash"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </>
              )}

              {selectedNode.kind === 'GROUP' && groupBy === 'NOTEBOOK' && (
                <button
                  type="button"
                  onClick={() =>
                    openQuickAddNoteModal(selectedNode.notebookId ?? null, null)
                  }
                  style={{ backgroundColor: accent }}
                  className="mt-3 flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-white hover:opacity-95"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>Add Note to {selectedNode.label}</span>
                </button>
              )}

              {selectedNode.kind === 'ROOT' && (
                <div className="mt-3 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => openQuickAddNoteModal(null, null)}
                    style={{ backgroundColor: accent }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-white hover:opacity-95"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    <span>Add New Note</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setQuickBranchName('');
                      setQuickBranchColor(
                        pickNextNotebookColor(allNotebooks.map((n) => n.colorHex))
                      );
                      setQuickBranchModalOpen(true);
                    }}
                    className={`flex w-full items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold ${
                      useDarkCanvas
                        ? 'border-[#334155] hover:bg-white/10'
                        : 'border-[#E0D7F4] hover:bg-[#F3EEF9]'
                    }`}
                  >
                    <FolderPlus className="h-3.5 w-3.5 text-[#60A5FA]" />
                    <span>New Folder</span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Quick Add Note Modal */}
      {quickNoteModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onClick={() => setQuickNoteModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-xl text-[#1C1833] dark:text-[#F0EBF9]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold">Add Note to Mind Map</h3>
              <button
                type="button"
                onClick={() => setQuickNoteModalOpen(false)}
                className="rounded-lg p-1 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-3">
              <div>
                <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1">
                  Title
                </label>
                <input
                  type="text"
                  autoFocus
                  value={quickNoteTitle}
                  onChange={(e) => setQuickNoteTitle(e.target.value)}
                  placeholder="e.g., API Integration"
                  className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2 text-sm focus:border-[#7C4DFF] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1">
                  Branch (Notebook)
                </label>
                <select
                  value={quickNoteNotebookId ?? ''}
                  onChange={(e) =>
                    setQuickNoteNotebookId(
                      e.target.value ? Number(e.target.value) : null
                    )
                  }
                  className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2 text-sm focus:border-[#7C4DFF] focus:outline-none"
                >
                  <option value="">Uncategorized</option>
                  {allNotebooks.map((nb) => (
                    <option key={nb.id} value={nb.id}>
                      {nb.name}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1">
                  Quick Content / Sub-bullets (optional)
                </label>
                <textarea
                  rows={3}
                  value={quickNoteContent}
                  onChange={(e) => setQuickNoteContent(e.target.value)}
                  placeholder="- Sub-item 1&#10;- Sub-item 2"
                  className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2 text-sm focus:border-[#7C4DFF] focus:outline-none resize-none"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1">
                    Tags (comma separated)
                  </label>
                  <input
                    type="text"
                    value={quickNoteTags}
                    onChange={(e) => setQuickNoteTags(e.target.value)}
                    placeholder="Design, UI"
                    className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2 text-sm focus:border-[#7C4DFF] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1">
                    Connect With Note
                  </label>
                  <select
                    value={quickNoteLinkToId ?? ''}
                    onChange={(e) =>
                      setQuickNoteLinkToId(
                        e.target.value ? Number(e.target.value) : null
                      )
                    }
                    className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2 text-sm focus:border-[#7C4DFF] focus:outline-none"
                  >
                    <option value="">None</option>
                    {rawNotes.map((n) => (
                      <option key={n.id} value={n.id}>
                        {n.title || 'Untitled Note'}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            </div>

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickNoteModalOpen(false)}
                className="rounded-xl px-4 py-2 text-sm font-medium text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => handleSaveQuickNote(true)}
                className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] px-4 py-2 text-sm font-semibold hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]"
              >
                Create & Edit
              </button>
              <button
                type="button"
                onClick={() => handleSaveQuickNote(false)}
                style={{ backgroundColor: accent }}
                className="rounded-xl px-4 py-2 text-sm font-semibold text-white"
              >
                Add to Mind Map
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Quick Add Branch (Notebook) Modal */}
      {quickBranchModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
          onClick={() => setQuickBranchModalOpen(false)}
        >
          <form
            onSubmit={handleSaveQuickBranch}
            className="w-full max-w-sm rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-xl text-[#1C1833] dark:text-[#F0EBF9]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold">New Folder</h3>
              <button
                type="button"
                onClick={() => setQuickBranchModalOpen(false)}
                className="rounded-lg p-1 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1.5">
                  Folder Name
                </label>
                <input
                  type="text"
                  autoFocus
                  value={quickBranchName}
                  onChange={(e) => setQuickBranchName(e.target.value)}
                  placeholder="e.g., Project Management"
                  className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2 text-sm focus:border-[#7C4DFF] focus:outline-none"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-2">
                  Folder Color
                </label>
                <div className="flex flex-wrap gap-2">
                  {NOTEBOOK_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setQuickBranchColor(hex)}
                      style={{ backgroundColor: hex }}
                      className={`h-7 w-7 rounded-full border-2 transition-transform ${
                        quickBranchColor === hex
                          ? 'scale-110 border-[#1C1833] dark:border-white'
                          : 'border-transparent'
                      }`}
                      aria-label={`Select color ${hex}`}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setQuickBranchModalOpen(false)}
                className="rounded-xl px-4 py-2 text-sm font-medium text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="submit"
                style={{ backgroundColor: accent }}
                className="rounded-xl px-4 py-2 text-sm font-semibold text-white"
              >
                Create Folder
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
