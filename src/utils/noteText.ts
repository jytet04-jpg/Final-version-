import {
  ChecklistItem,
  CodeBlock,
  Note,
  NoteAttachment,
  SmartCardMeta,
  TableData,
} from '../types/models';

function parseChecklistTexts(json?: string | null): ChecklistItem[] {
  if (!json || json === '[]') return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as ChecklistItem[]) : [];
  } catch {
    return [];
  }
}

function parseCodeBlocks(json?: string | null): CodeBlock[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as CodeBlock[]) : [];
  } catch {
    return [];
  }
}

function parseTables(json?: string | null): TableData[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) return parsed as TableData[];
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as TableData).cells)) {
      return [parsed as TableData];
    }
    return [];
  } catch {
    return [];
  }
}

function parseLinks(json?: string | null): SmartCardMeta[] {
  if (!json) return [];
  try {
    const parsed = JSON.parse(json);
    if (Array.isArray(parsed)) return parsed as SmartCardMeta[];
    if (parsed && typeof parsed === 'object' && (parsed as SmartCardMeta).url) {
      return [parsed as SmartCardMeta];
    }
    return [];
  } catch {
    return [];
  }
}

function parseAttachments(json?: string | null): NoteAttachment[] {
  if (!json || json === '[]') return [];
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? (parsed as NoteAttachment[]) : [];
  } catch {
    return [];
  }
}

export function extractRichNoteText(
  note: Note,
  options?: { includeAttachmentNames?: boolean }
): string {
  const parts: string[] = [];

  if (note.content && note.content.trim()) {
    parts.push(note.content);
  }

  const checklist = parseChecklistTexts(note.checklistJson);
  for (const item of checklist) {
    if (item.text?.trim()) parts.push(item.text.trim());
  }

  const codeBlocks = parseCodeBlocks(note.codeBlocksJson);
  for (const cb of codeBlocks) {
    if (cb.code?.trim()) {
      parts.push(cb.code.trim());
    }
  }

  const tables = parseTables(note.tableDataJson);
  for (const tbl of tables) {
    if (!Array.isArray(tbl.cells)) continue;
    for (const row of tbl.cells) {
      if (!Array.isArray(row)) continue;
      const cellTexts = row.map((c) => (c || '').trim()).filter(Boolean);
      if (cellTexts.length > 0) parts.push(cellTexts.join(' '));
    }
  }

  const links = parseLinks(note.smartCardMetaJson);
  for (const link of links) {
    const linkParts = [link.title, link.description, link.url, link.category]
      .map((s) => (s || '').trim())
      .filter(Boolean);
    if (linkParts.length > 0) parts.push(linkParts.join(' '));
  }

  if (options?.includeAttachmentNames) {
    const attachments = parseAttachments(note.attachmentsJson);
    for (const att of attachments) {
      if (att.name?.trim()) parts.push(att.name.trim());
    }
  }

  return parts.join('\n');
}

export function getNotePreviewText(note: Note): string {
  if (note.content && note.content.trim()) {
    return note.content;
  }

  const previewParts: string[] = [];

  const checklist = parseChecklistTexts(note.checklistJson);
  if (checklist.length > 0) {
    const items = checklist
      .filter((c) => c.text?.trim())
      .slice(0, 3)
      .map((c) => `${c.isChecked ? '☑' : '☐'} ${c.text.trim()}`);
    if (items.length > 0) previewParts.push(items.join(' · '));
  }

  const codeBlocks = parseCodeBlocks(note.codeBlocksJson);
  if (codeBlocks.length > 0) {
    const first = codeBlocks[0];
    const firstLine = (first.code || '').split('\n').find((l) => l.trim())?.trim() || '';
    const lang = first.language || 'code';
    previewParts.push(firstLine ? `[${lang}] ${firstLine}` : `[Code: ${lang}]`);
  }

  const tables = parseTables(note.tableDataJson);
  if (tables.length > 0) {
    const t = tables[0];
    const sampleCells = (t.cells || [])
      .flat()
      .map((c) => (c || '').trim())
      .filter(Boolean)
      .slice(0, 3);
    previewParts.push(
      sampleCells.length > 0
        ? `Table (${t.rows}×${t.cols}): ${sampleCells.join(' | ')}`
        : `Table (${t.rows}×${t.cols})`
    );
  }

  const links = parseLinks(note.smartCardMetaJson);
  if (links.length > 0) {
    const l = links[0];
    previewParts.push(l.title?.trim() || l.url);
  }

  const attachments = parseAttachments(note.attachmentsJson);
  if (attachments.length > 0) {
    previewParts.push(
      attachments
        .slice(0, 2)
        .map((a) => a.name || 'Attachment')
        .join(', ')
    );
  }

  if (note.sketchPath && previewParts.length === 0) {
    previewParts.push('Sketch drawing');
  }

  return previewParts.length > 0 ? previewParts.join(' · ') : 'No content';
}

export function getNoteWordAndCharCount(note: Note): { words: number; chars: number } {
  const combined = extractRichNoteText(note, { includeAttachmentNames: false });
  const trimmed = combined.trim();
  return {
    words: trimmed ? trimmed.split(/\s+/).filter(Boolean).length : 0,
    chars: combined.length,
  };
}
