import { Note, Notebook, NoteType, Tag } from '../types/models';

export interface ParsedImportBundle {
  notes: Partial<Note>[];
  notebooks: Partial<Notebook>[];
  tags: Partial<Tag>[];
  privateSafePasscode?: string;
}

export function parseJsonBundle(
  jsonString: string,
  targetNotebookName = 'Uncategorized'
): ParsedImportBundle {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonString.trim());
  } catch {
    throw new Error('Invalid JSON backup file');
  }

  if (Array.isArray(parsed)) {
    const notes = parsed
      .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
      .map((item) => parseSingleJsonNote(item, targetNotebookName));
    if (notes.length === 0) {
      throw new Error('Backup JSON contains no valid notes');
    }
    return { notes, notebooks: [], tags: [] };
  }

  if (parsed && typeof parsed === 'object') {
    const record = parsed as Record<string, unknown>;

    const notebooks: Partial<Notebook>[] = [];
    const notebookNameById = new Map<number, string>();
    if (Array.isArray(record.notebooks)) {
      record.notebooks.forEach((rawNb) => {
        if (!rawNb || typeof rawNb !== 'object') return;
        const nb = rawNb as Record<string, unknown>;
        const name = typeof nb.name === 'string' ? nb.name.trim() : '';
        if (!name) return;
        const id = typeof nb.id === 'number' ? nb.id : undefined;
        if (id !== undefined) {
          notebookNameById.set(id, name);
        }
        notebooks.push({
          id,
          name,
          colorHex: typeof nb.colorHex === 'string' ? nb.colorHex : '#7C4DFF',
          iconName: typeof nb.iconName === 'string' ? nb.iconName : 'folder',
          coverStyle:
            typeof nb.coverStyle === 'string' ? nb.coverStyle : 'abstract_gradient',
          orderIndex: typeof nb.orderIndex === 'number' ? nb.orderIndex : notebooks.length,
          createdTimestamp:
            typeof nb.createdTimestamp === 'number' ? nb.createdTimestamp : Date.now(),
        });
      });
    }

    const tags: Partial<Tag>[] = [];
    if (Array.isArray(record.tags)) {
      record.tags.forEach((rawTag) => {
        if (!rawTag || typeof rawTag !== 'object') return;
        const t = rawTag as Record<string, unknown>;
        const name = typeof t.name === 'string' ? t.name.trim() : '';
        if (!name) return;
        tags.push({
          name,
          colorHex: typeof t.colorHex === 'string' ? t.colorHex : '#FFB74D',
        });
      });
    }

    const privateSafePasscode =
      typeof record.privateSafePasscode === 'string' &&
      record.privateSafePasscode.trim().length > 0
        ? record.privateSafePasscode.trim()
        : undefined;

    if (Array.isArray(record.notes)) {
      const notes = record.notes
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === 'object'))
        .map((item) =>
          parseSingleJsonNote(item, targetNotebookName, notebookNameById)
        );
      return { notes, notebooks, tags, privateSafePasscode };
    }

    const looksLikeSingleNote =
      typeof record.title === 'string' ||
      typeof record.content === 'string' ||
      typeof record.titleText === 'string' ||
      typeof record.textContent === 'string' ||
      typeof record.blocksJson === 'string' ||
      typeof record.checklistJson === 'string';

    if (looksLikeSingleNote) {
      return {
        notes: [parseSingleJsonNote(record, targetNotebookName, notebookNameById)],
        notebooks,
        tags,
        privateSafePasscode,
      };
    }
  }

  throw new Error('Invalid JSON backup structure');
}

function parseSingleJsonNote(
  obj: Record<string, unknown>,
  targetNotebookName: string,
  notebookNameById?: Map<number, string>
): Partial<Note> {
  const title =
    (typeof obj.title === 'string' && obj.title.trim()) ||
    (typeof obj.titleText === 'string' && obj.titleText.trim()) ||
    'Imported JSON Note';
  const content =
    (typeof obj.content === 'string' && obj.content) ||
    (typeof obj.textContent === 'string' && obj.textContent) ||
    '';

  const validTypes: NoteType[] = [
    'TEXT',
    'CHECKLIST',
    'PHOTO',
    'AUDIO',
    'SKETCH',
    'FILE',
    'SMART_CARD',
    'LINK_BOOKMARK',
    'CODE',
    'TABLE',
    'DOCUMENT_SCAN',
  ];
  const rawType = typeof obj.type === 'string' ? obj.type : 'TEXT';
  const noteType: NoteType = validTypes.includes(rawType as NoteType)
    ? (rawType as NoteType)
    : 'TEXT';

  const rawNotebookId = typeof obj.notebookId === 'number' ? obj.notebookId : null;
  const rawNotebookName =
    typeof obj.notebookName === 'string' && obj.notebookName.trim()
      ? obj.notebookName.trim()
      : null;
  const resolvedNotebookName =
    rawNotebookName ||
    (rawNotebookId !== null ? notebookNameById?.get(rawNotebookId) : undefined) ||
    targetNotebookName;

  const linkedNoteIds = Array.isArray(obj.linkedNoteIds)
    ? obj.linkedNoteIds.filter((id): id is number => typeof id === 'number')
    : undefined;

  const now = Date.now();
  return {
    id: typeof obj.id === 'number' ? obj.id : undefined,
    title,
    content,
    type: noteType,
    notebookId: rawNotebookId,
    notebookName: resolvedNotebookName,
    tagsCsv: typeof obj.tagsCsv === 'string' ? obj.tagsCsv : 'JSON, Imported',
    colorHex: typeof obj.colorHex === 'string' ? obj.colorHex : '#FFFFFF',
    checklistJson: typeof obj.checklistJson === 'string' ? obj.checklistJson : '[]',
    attachmentsJson: typeof obj.attachmentsJson === 'string' ? obj.attachmentsJson : '[]',
    sketchPath: typeof obj.sketchPath === 'string' ? obj.sketchPath : null,
    smartCardMetaJson: typeof obj.smartCardMetaJson === 'string' ? obj.smartCardMetaJson : null,
    tableDataJson: typeof obj.tableDataJson === 'string' ? obj.tableDataJson : null,
    codeBlocksJson: typeof obj.codeBlocksJson === 'string' ? obj.codeBlocksJson : null,
    blocksJson: typeof obj.blocksJson === 'string' ? obj.blocksJson : null,
    fontName: typeof obj.fontName === 'string' ? obj.fontName : null,
    fontSizeSp: typeof obj.fontSizeSp === 'number' ? obj.fontSizeSp : null,
    isPinned: Boolean(obj.isPinned),
    isFavorite: Boolean(obj.isFavorite),
    isArchived: Boolean(obj.isArchived),
    isPrivate: Boolean(obj.isPrivate),
    isInTrash: Boolean(obj.isInTrash),
    trashedTimestamp:
      typeof obj.trashedTimestamp === 'number' ? obj.trashedTimestamp : 0,
    linkedNoteIds,
    createdTimestamp:
      typeof obj.createdTimestamp === 'number' ? obj.createdTimestamp : now,
    updatedTimestamp:
      typeof obj.updatedTimestamp === 'number' ? obj.updatedTimestamp : now,
  };
}
