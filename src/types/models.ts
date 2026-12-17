export type NoteType =
  | 'TEXT'
  | 'CHECKLIST'
  | 'PHOTO'
  | 'AUDIO'
  | 'SKETCH'
  | 'FILE'
  | 'SMART_CARD'
  | 'LINK_BOOKMARK'
  | 'CODE'
  | 'TABLE'
  | 'DOCUMENT_SCAN';

export interface ChecklistItem {
  id: string;
  text: string;
  isChecked: boolean;
  indentLevel: number;
}

export interface NoteAttachment {
  id: string;
  name: string;
  uriOrPath: string;
  mimeType: string;
  sizeBytes: number;
  addedTimestamp: number;
}

export interface SmartCardMeta {
  url: string;
  title: string;
  description: string;
  iconUrl?: string | null;
  coverImageUrl?: string | null;
  category: string;
}

export interface TableData {
  rows: number;
  cols: number;
  cells: string[][];
}

export interface CodeBlock {
  id: string;
  language: string;
  code: string;
}

export type NoteBlock =
  | { id: string; kind: 'TEXT'; text: string }
  | { id: string; kind: 'ATTACHMENT'; attachment: NoteAttachment }
  | { id: string; kind: 'SKETCH'; dataUrl: string; paperStyle?: PaperStyle }
  | { id: string; kind: 'TABLE'; table: TableData }
  | { id: string; kind: 'CHECKLIST'; items: ChecklistItem[] }
  | { id: string; kind: 'CODE'; language: string; code: string }
  | { id: string; kind: 'LINK'; link: SmartCardMeta };

export interface PendingNotebookOp {
  notebookId: number;
  action: 'RENAME' | DeleteNotebookAction;
  targetNotebookId?: number | null;
  targetNotebookName?: string;
  targetColorHex?: string;
  timestamp: number;
}

export interface Note {
  id: number;
  title: string;
  content: string;
  type: NoteType;
  notebookId: number | null;
  notebookName: string;
  tagsCsv: string;
  colorHex: string;
  isPinned: boolean;
  isFavorite: boolean;
  isArchived: boolean;
  isPrivate: boolean;
  isInTrash: boolean;
  trashedTimestamp: number;
  createdTimestamp: number;
  updatedTimestamp: number;
  checklistJson: string;
  attachmentsJson: string;
  sketchPath: string | null;
  smartCardMetaJson: string | null;
  tableDataJson: string | null;
  codeBlocksJson?: string | null;
  blocksJson?: string | null;
  fontName: string | null;
  fontSizeSp: number | null;
  linkedNoteIds?: number[];
  sealedBlobIds?: string[];
  sealedPayload?: {
    v: 1;
    alg: 'AES-256-GCM';
    kdf: 'PBKDF2-SHA256';
    iterations: number;
    salt: string;
    iv: string;
    ciphertext: string;
  } | null;
}

export interface DeletionTombstones {
  notes: Record<string, number>;
  notebooks: Record<string, number>;
  tags: Record<string, number>;
}

export interface Notebook {
  id: number;
  name: string;
  colorHex: string;
  iconName: string;
  coverStyle: string;
  orderIndex: number;
  createdTimestamp: number;
}

export interface Tag {
  id: number;
  name: string;
  colorHex: string;
  noteCount: number;
  createdTimestamp?: number;
}

export interface NoteHistory {
  id: number;
  noteId: number;
  timestamp: number;
  title: string;
  content: string;
  checklistJson: string;
  attachmentsJson: string;
  sketchPath?: string | null;
  smartCardMetaJson?: string | null;
  tableDataJson?: string | null;
  codeBlocksJson?: string | null;
  blocksJson?: string | null;
  tagsCsv: string;
  colorHex: string;
  fontName: string | null;
  fontSizeSp: number | null;
  changeSummary: string;
}

export type ThemeMode = 'LIGHT' | 'DARK' | 'SYSTEM';
export type TimeDisplayMode = 'SHOW_CREATED' | 'SHOW_EDITED' | 'SHOW_BOTH' | 'HIDE';
export type NoteViewMode = 'GRID' | 'LIST';
export type EditorMode = 'BASIC' | 'ADVANCED';
export type NoteColorMode = 'RANDOM' | 'THEME' | 'CHOOSE_COLOR';

export type DeleteNotebookAction =
  | 'MOVE_TO_UNCATEGORIZED'
  | 'MOVE_TO_OTHER_NOTEBOOK'
  | 'MOVE_TO_TRASH';

export interface AppSettings {
  themeMode: ThemeMode;
  accentColorHex: string;
  defaultNoteColorMode: NoteColorMode;
  chosenDefaultColorHex: string;
  timeDisplayMode: TimeDisplayMode;
  defaultNoteViewMode: NoteViewMode;
  defaultEditorMode: EditorMode;
  editorFontFamily: string;
  editorFontSizeSp: number;
  spellCheckEnabled: boolean;
  autoSaveSeconds: number;
  privateSafePasscode: string;
  autoLockMinutes: number;
  vaultAutoLockMinutes: number;
  trashRetentionDays: number;
}

export type NavSection =
  | 'ALL_NOTES'
  | 'MIND_MAP'
  | 'NOTEBOOKS'
  | 'MANAGE_NOTEBOOKS'
  | 'TAGS'
  | 'PINNED'
  | 'RECENT'
  | 'ARCHIVE'
  | 'PRIVATE_SAFE'
  | 'TRASH'
  | 'SETTINGS'
  | 'IMPORT_EXPORT'
  | 'LAN_SHARE';

export type NoteSortCriteria = 'LAST_MODIFIED' | 'TITLE' | 'DATE_CREATED';
export type SortDirection = 'ASCENDING' | 'DESCENDING';

export interface NoteSortOrder {
  criteria: NoteSortCriteria;
  direction: SortDirection;
}

export interface FilterState {
  searchQuery: string;
  selectedNotebookId: number | null;
  selectedTag: string | null;
  selectedType: NoteType | null;
  viewMode: NoteViewMode;
  sortOrder: NoteSortOrder;
}

export type PaperStyle = 'BLANK' | 'DOTTED' | 'RULED' | 'GRID';
export type ExportFormat = 'TXT' | 'PDF' | 'JSON' | 'MD' | 'HTML' | 'ZIP';
