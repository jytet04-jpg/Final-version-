import {
  ChecklistItem,
  CodeBlock,
  Note,
  NoteAttachment,
  SmartCardMeta,
  TableData,
} from '../types/models';
import { parseSketchList } from '../constants/theme';

function parseJsonSafe<T>(raw?: string | null): T | null {
  if (!raw || !raw.trim()) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

export function buildRichShareText(note: Note): string {
  const title = note.title || 'Untitled Note';
  const sections: string[] = [title];

  if (note.content && note.content.trim()) {
    sections.push(note.content.trim());
  }

  const checklist = parseJsonSafe<ChecklistItem[]>(note.checklistJson);
  if (Array.isArray(checklist) && checklist.length > 0) {
    const lines = checklist
      .filter((item) => item && typeof item.text === 'string' && item.text.trim())
      .map((item) => {
        const indent = '  '.repeat(Math.max(0, item.indentLevel || 0));
        return `${indent}${item.isChecked ? '☑' : '☐'} ${item.text.trim()}`;
      });
    if (lines.length > 0) sections.push(lines.join('\n'));
  }

  const codeBlocks = parseJsonSafe<CodeBlock[]>(note.codeBlocksJson);
  if (Array.isArray(codeBlocks) && codeBlocks.length > 0) {
    for (const cb of codeBlocks) {
      if (!cb || !cb.code?.trim()) continue;
      const lang = (cb.language || '').trim();
      sections.push(`\`\`\`${lang}\n${cb.code.trimEnd()}\n\`\`\``);
    }
  }

  const rawTables = parseJsonSafe<TableData | TableData[]>(note.tableDataJson);
  const tables = Array.isArray(rawTables)
    ? rawTables
    : rawTables && Array.isArray(rawTables.cells)
    ? [rawTables]
    : [];
  for (const tbl of tables) {
    if (!Array.isArray(tbl.cells) || tbl.cells.length === 0) continue;
    const rows = tbl.cells
      .map((row) => (Array.isArray(row) ? row.map((c) => (c || '').trim()).join(' | ') : ''))
      .filter((r) => r.replace(/\|/g, '').trim().length > 0);
    if (rows.length > 0) sections.push(rows.join('\n'));
  }

  const rawLinks = parseJsonSafe<SmartCardMeta | SmartCardMeta[]>(note.smartCardMetaJson);
  const links = Array.isArray(rawLinks)
    ? rawLinks
    : rawLinks && (rawLinks.url || rawLinks.title)
    ? [rawLinks]
    : [];
  for (const link of links) {
    const parts = [link.title?.trim(), link.url?.trim(), link.description?.trim()].filter(Boolean);
    if (parts.length > 0) sections.push(parts.join('\n'));
  }

  const attachments = parseJsonSafe<NoteAttachment[]>(note.attachmentsJson);
  if (Array.isArray(attachments) && attachments.length > 0) {
    const names = attachments.map((a) => a.name?.trim()).filter(Boolean);
    if (names.length > 0) {
      sections.push(`Attachments: ${names.join(', ')}`);
    }
  }

  if (parseSketchList(note.sketchPath).length > 0) {
    sections.push('[Sketch attached]');
  }

  return sections.join('\n\n').trim();
}

export async function shareNoteContent(
  note: Note,
  emitToast: (message: string) => void
): Promise<void> {
  const title = note.title || 'Untitled Note';
  const shareText = buildRichShareText(note);
  if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
    try {
      await navigator.share({ title, text: shareText });
      return;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return;
      }
      // Fall through to clipboard
    }
  }
  if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(shareText);
      emitToast(`Copied "${title}" to clipboard`);
      return;
    } catch {
      // Ignore clipboard failure
    }
  }
  emitToast(`Sharing "${title}" is unavailable in this browser`);
}
