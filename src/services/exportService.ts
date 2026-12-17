import { jsPDF } from 'jspdf';
import JSZip from 'jszip';
import {
  ChecklistItem,
  CodeBlock,
  ExportFormat,
  Note,
  NoteAttachment,
  NoteBlock,
  Notebook,
  SmartCardMeta,
  TableData,
  Tag,
} from '../types/models';
import { parseSketchList } from '../constants/theme';
import {
  bytesToBase64,
  EncryptedExportEnvelope,
  encryptExportBlobChunked,
  encryptWithPassphrase,
} from './cryptoService';
import {
  hydrateSingleNoteForExport,
  isInkpadBlobUri,
  loadAttachmentBytes,
} from './attachmentStore';
import { getCapacitorLanPlugin, isCapacitorNativePlatform } from './lanShareService';

export interface ExportOptions {
  notes: Note[];
  notebooks?: Notebook[];
  tags?: Tag[];
  privateSafePasscode?: string;
  forceBundle?: boolean;
  format: ExportFormat;
  filename: string;
  includeHeader: boolean;
  includeMetadata: boolean;
  preferShare?: boolean;
  encryptionPassword?: string;
}

export interface ExportResult {
  filename: string;
  location?: string;
  method: 'native' | 'share' | 'download';
}

const MIME_MAP: Record<ExportFormat, string> = {
  TXT: 'text/plain;charset=utf-8',
  PDF: 'application/pdf',
  JSON: 'application/json;charset=utf-8',
  MD: 'text/markdown;charset=utf-8',
  HTML: 'text/html;charset=utf-8',
  ZIP: 'application/zip',
};

const EXT_MAP: Record<ExportFormat, string> = {
  TXT: '.txt',
  PDF: '.pdf',
  JSON: '.json',
  MD: '.md',
  HTML: '.html',
  ZIP: '.zip',
};

interface PdfFontBundle {
  sansRegular: string;
  sansBold: string;
  monoRegular: string;
}

let cachedPdfFontsPromise: Promise<PdfFontBundle | null> | null = null;

async function fetchFontBase64(url: string): Promise<string> {
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch font ${url}: ${res.status}`);
  }
  const buf = await res.arrayBuffer();
  return bytesToBase64(new Uint8Array(buf));
}

function loadPdfFonts(): Promise<PdfFontBundle | null> {
  if (!cachedPdfFontsPromise) {
    cachedPdfFontsPromise = Promise.all([
      fetchFontBase64('/fonts/LiberationSans-Regular.ttf'),
      fetchFontBase64('/fonts/LiberationSans-Bold.ttf'),
      fetchFontBase64('/fonts/LiberationMono-Regular.ttf'),
    ])
      .then(([sansRegular, sansBold, monoRegular]) => ({
        sansRegular,
        sansBold,
        monoRegular,
      }))
      .catch(() => null);
  }
  return cachedPdfFontsPromise;
}

function formatDate(ts: number): string {
  return new Date(ts || Date.now()).toLocaleString();
}

function safeIndent(level: unknown): number {
  const n = typeof level === 'number' && Number.isFinite(level) ? Math.floor(level) : 0;
  return Math.max(0, Math.min(8, n));
}

function formatFileSize(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function parseChecklist(json: string | undefined | null): ChecklistItem[] {
  try {
    const parsed = JSON.parse(json || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function parseLinkList(rawJson?: string | null): SmartCardMeta[] {
  if (!rawJson || !rawJson.trim()) return [];
  try {
    const parsed = JSON.parse(rawJson);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item): item is Partial<SmartCardMeta> => Boolean(item && typeof item === 'object'))
        .map((item) => ({
          url: String(item.url || ''),
          title: String(item.title || ''),
          description: String(item.description || ''),
          category: String(item.category || 'Bookmark'),
          iconUrl: item.iconUrl ?? null,
          coverImageUrl: item.coverImageUrl ?? null,
        }));
    }
    if (parsed && typeof parsed === 'object') {
      const obj = parsed as Partial<SmartCardMeta>;
      if (obj.url || obj.title || obj.description) {
        return [
          {
            url: String(obj.url || ''),
            title: String(obj.title || ''),
            description: String(obj.description || ''),
            category: String(obj.category || 'Bookmark'),
            iconUrl: obj.iconUrl ?? null,
            coverImageUrl: obj.coverImageUrl ?? null,
          },
        ];
      }
    }
  } catch {
    // Ignore malformed JSON
  }
  return [];
}

function parseTableList(rawJson?: string | null): TableData[] {
  if (!rawJson || !rawJson.trim()) return [];
  try {
    const parsed = JSON.parse(rawJson);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (t): t is TableData =>
          Boolean(t && typeof t === 'object' && Array.isArray((t as TableData).cells))
      );
    }
    if (parsed && typeof parsed === 'object' && Array.isArray((parsed as TableData).cells)) {
      return [parsed as TableData];
    }
  } catch {
    // Ignore malformed JSON
  }
  return [];
}

function parseCodeBlockList(rawJson?: string | null): CodeBlock[] {
  if (!rawJson || !rawJson.trim()) return [];
  try {
    const parsed = JSON.parse(rawJson);
    if (Array.isArray(parsed)) {
      return parsed
        .filter((item): item is Partial<CodeBlock> => Boolean(item && typeof item === 'object'))
        .map((item, idx) => ({
          id: String(item.id || `code_${idx}`),
          language: String(item.language || 'text'),
          code: String(item.code || ''),
        }));
    }
  } catch {
    // Ignore malformed JSON
  }
  return [];
}

export function extractOrderedBlocks(note: Note): NoteBlock[] {
  if (note.blocksJson && note.blocksJson.trim()) {
    try {
      const parsed = JSON.parse(note.blocksJson);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const valid = parsed.filter(
          (item): item is NoteBlock =>
            Boolean(item && typeof item === 'object' && typeof item.kind === 'string')
        );
        if (valid.length > 0) {
          return valid;
        }
      }
    } catch {
      // Fallback to legacy fields
    }
  }

  const blocks: NoteBlock[] = [];
  if (note.content && note.content.trim().length > 0) {
    blocks.push({ id: 'legacy_text', kind: 'TEXT', text: note.content });
  }

  const checklist = parseChecklist(note.checklistJson);
  if (checklist.length > 0) {
    blocks.push({ id: 'legacy_checklist', kind: 'CHECKLIST', items: checklist });
  }

  parseSketchList(note.sketchPath).forEach((dataUrl, idx) => {
    blocks.push({ id: `legacy_sketch_${idx}`, kind: 'SKETCH', dataUrl });
  });

  try {
    const attachments = JSON.parse(note.attachmentsJson || '[]');
    if (Array.isArray(attachments)) {
      attachments.forEach((att, idx) => {
        if (att && typeof att === 'object') {
          blocks.push({
            id: `legacy_att_${idx}`,
            kind: 'ATTACHMENT',
            attachment: att as NoteAttachment,
          });
        }
      });
    }
  } catch {
    // Ignore malformed JSON
  }

  parseTableList(note.tableDataJson).forEach((table, idx) => {
    blocks.push({ id: `legacy_table_${idx}`, kind: 'TABLE', table });
  });

  parseCodeBlockList(note.codeBlocksJson).forEach((cb, idx) => {
    blocks.push({
      id: cb.id || `legacy_code_${idx}`,
      kind: 'CODE',
      language: cb.language,
      code: cb.code,
    });
  });

  parseLinkList(note.smartCardMetaJson).forEach((link, idx) => {
    blocks.push({ id: `legacy_link_${idx}`, kind: 'LINK', link });
  });

  return blocks;
}

function sanitizeSafeExternalUrl(rawUrl: string): string | null {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return null;
  if (/^(https?:|mailto:)/i.test(trimmed)) {
    return trimmed;
  }
  if (/^[a-zA-Z0-9][a-zA-Z0-9.-]*\.[a-zA-Z]{2,}(\/.*)?$/.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return null;
}

function isSafeDataMediaUrl(uri: string, allowedPrefix: 'image/' | 'audio/' | 'application/pdf'): boolean {
  return typeof uri === 'string' && uri.startsWith(`data:${allowedPrefix}`);
}

function sanitizeFilenameSegment(raw: string, fallback: string): string {
  const cleaned = (raw || '')
    .trim()
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return cleaned || fallback;
}

function parseDataUrlBytes(dataUrl: string): { mime: string; bytes: Uint8Array } | null {
  if (!dataUrl || !dataUrl.startsWith('data:')) return null;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) return null;
  const header = dataUrl.slice(5, commaIdx);
  const body = dataUrl.slice(commaIdx + 1);
  const isBase64 = header.toLowerCase().includes(';base64');
  const mime = header.split(';')[0] || 'application/octet-stream';
  try {
    if (isBase64) {
      const binary = atob(body);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      return { mime, bytes };
    }
    const decoded = decodeURIComponent(body);
    return { mime, bytes: new TextEncoder().encode(decoded) };
  } catch {
    return null;
  }
}

function mimeToExtension(mime: string, fallbackName = ''): string {
  const lowerName = fallbackName.toLowerCase();
  const dotIdx = lowerName.lastIndexOf('.');
  if (dotIdx > 0 && dotIdx < lowerName.length - 1) {
    return lowerName.slice(dotIdx);
  }
  const m = mime.toLowerCase();
  if (m.includes('png')) return '.png';
  if (m.includes('jpeg') || m.includes('jpg')) return '.jpg';
  if (m.includes('webp')) return '.webp';
  if (m.includes('gif')) return '.gif';
  if (m.includes('pdf')) return '.pdf';
  if (m.includes('mpeg') || m.includes('mp3')) return '.mp3';
  if (m.includes('wav')) return '.wav';
  if (m.includes('ogg')) return '.ogg';
  if (m.includes('mp4')) return '.mp4';
  return '.bin';
}

function formatTableAsText(table: TableData): string {
  const rows = Array.isArray(table.cells) ? table.cells : [];
  if (rows.length === 0) return '';
  return rows
    .map((row, idx) => {
      const line = `| ${row.map((cell) => (cell || '').replace(/\r?\n/g, ' ')).join(' | ')} |`;
      if (idx === 0) {
        const sep = `| ${row.map(() => '---').join(' | ')} |`;
        return `${line}\n${sep}`;
      }
      return line;
    })
    .join('\n');
}

function buildPlainText(notes: Note[], includeHeader: boolean, includeMetadata: boolean): string {
  const lines: string[] = [];
  if (includeHeader) {
    lines.push('=========================================');
    lines.push('          INKPAD EXPORT COLLECTION       ');
    lines.push(` Export Date: ${new Date().toLocaleString()}`);
    lines.push(` Total Notes: ${notes.length}`);
    lines.push('=========================================');
    lines.push('');
  }

  notes.forEach((note, index) => {
    lines.push(`--- NOTE #${index + 1} ---`);
    lines.push(`Title: ${note.title || 'Untitled Note'}`);
    if (includeMetadata) {
      lines.push(`Created: ${formatDate(note.createdTimestamp)}`);
      lines.push(`Modified: ${formatDate(note.updatedTimestamp)}`);
      if (note.notebookName) lines.push(`Notebook: ${note.notebookName}`);
      if (note.tagsCsv) lines.push(`Tags: ${note.tagsCsv}`);
    }
    lines.push('-----------------------------------------');

    const blocks = extractOrderedBlocks(note);
    if (blocks.length === 0 && note.content) {
      lines.push(note.content);
    } else {
      blocks.forEach((block) => {
        switch (block.kind) {
          case 'TEXT':
            if (block.text.trim()) {
              lines.push(block.text);
              lines.push('');
            }
            break;
          case 'CHECKLIST':
            block.items.forEach((item) => {
              lines.push(
                `${'  '.repeat(safeIndent(item.indentLevel))}[${item.isChecked ? 'x' : ' '}] ${item.text || ''}`
              );
            });
            lines.push('');
            break;
          case 'CODE':
            lines.push(`\`\`\`${block.language || 'text'}`);
            lines.push(block.code || '');
            lines.push('```');
            lines.push('');
            break;
          case 'TABLE': {
            const tbl = formatTableAsText(block.table);
            if (tbl) {
              lines.push(tbl);
              lines.push('');
            }
            break;
          }
          case 'LINK': {
            const { title, url, category, description } = block.link;
            lines.push(`[Link${category ? ` - ${category}` : ''}] ${title || url || 'Untitled Link'}`);
            if (url) lines.push(`URL: ${url}`);
            if (description) lines.push(description);
            lines.push('');
            break;
          }
          case 'SKETCH':
            lines.push('[Sketch drawing attached]');
            lines.push('');
            break;
          case 'ATTACHMENT': {
            const att = block.attachment;
            lines.push(
              `[Attachment: ${att.name || 'file'} (${att.mimeType || 'file'}, ${formatFileSize(att.sizeBytes)})]`
            );
            lines.push('');
            break;
          }
        }
      });
    }
    lines.push('');
  });

  return lines.join('\n');
}

function buildMarkdownNote(
  note: Note,
  includeMetadata: boolean,
  assetResolver?: (filenameHint: string, dataUrl: string) => string | null
): string {
  const lines: string[] = [];
  if (includeMetadata) {
    lines.push('---');
    lines.push(`title: "${(note.title || 'Untitled Note').replace(/"/g, '\\"')}"`);
    lines.push(`notebook: "${(note.notebookName || 'Uncategorized').replace(/"/g, '\\"')}"`);
    if (note.tagsCsv) lines.push(`tags: [${note.tagsCsv}]`);
    lines.push(`created: "${new Date(note.createdTimestamp || Date.now()).toISOString()}"`);
    lines.push(`updated: "${new Date(note.updatedTimestamp || Date.now()).toISOString()}"`);
    lines.push('---');
    lines.push('');
  }
  lines.push(`# ${note.title || 'Untitled Note'}`);
  lines.push('');

  const blocks = extractOrderedBlocks(note);
  let sketchIdx = 1;
  blocks.forEach((block) => {
    switch (block.kind) {
      case 'TEXT':
        if (block.text.trim()) {
          lines.push(block.text);
          lines.push('');
        }
        break;
      case 'CHECKLIST':
        block.items.forEach((item) => {
          lines.push(
            `${'  '.repeat(safeIndent(item.indentLevel))}- [${item.isChecked ? 'x' : ' '}] ${item.text || ''}`
          );
        });
        lines.push('');
        break;
      case 'CODE':
        lines.push(`\`\`\`${(block.language || '').trim()}`);
        lines.push(block.code || '');
        lines.push('```');
        lines.push('');
        break;
      case 'TABLE': {
        const rows = Array.isArray(block.table.cells) ? block.table.cells : [];
        if (rows.length > 0) {
          rows.forEach((row, idx) => {
            lines.push(
              `| ${row.map((c) => (c || '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ')).join(' | ')} |`
            );
            if (idx === 0) {
              lines.push(`| ${row.map(() => '---').join(' | ')} |`);
            }
          });
          lines.push('');
        }
        break;
      }
      case 'LINK': {
        const { title, url, category, description } = block.link;
        const safeUrl = sanitizeSafeExternalUrl(url);
        const label = title || url || 'Bookmark';
        const linkPart = safeUrl ? `[${label}](${safeUrl})` : label;
        lines.push(`> **${linkPart}**${category ? ` _(${category})_` : ''}`);
        if (description) {
          lines.push(`> ${description}`);
        }
        lines.push('');
        break;
      }
      case 'SKETCH': {
        const resolved = assetResolver
          ? assetResolver(`sketch_${sketchIdx++}.png`, block.dataUrl)
          : isSafeDataMediaUrl(block.dataUrl, 'image/')
          ? block.dataUrl
          : null;
        if (resolved) {
          lines.push(`![Sketch](${resolved})`);
        } else {
          lines.push('_Sketch drawing_');
        }
        lines.push('');
        break;
      }
      case 'ATTACHMENT': {
        const att = block.attachment;
        const resolved = assetResolver
          ? assetResolver(att.name || 'attachment', att.uriOrPath)
          : null;
        if (att.mimeType.startsWith('image/')) {
          const src =
            resolved ||
            (isSafeDataMediaUrl(att.uriOrPath, 'image/') ? att.uriOrPath : null);
          if (src) {
            lines.push(`![${att.name || 'Image'}](${src})`);
          } else {
            lines.push(`- Image attachment: **${att.name}** (${formatFileSize(att.sizeBytes)})`);
          }
        } else if (resolved) {
          lines.push(
            `- [${att.name || 'Attachment'}](${resolved}) (${att.mimeType || 'file'}, ${formatFileSize(att.sizeBytes)})`
          );
        } else {
          lines.push(
            `- Attachment: **${att.name || 'file'}** (${att.mimeType || 'file'}, ${formatFileSize(att.sizeBytes)})`
          );
        }
        lines.push('');
        break;
      }
    }
  });

  return lines.join('\n').trimEnd() + '\n';
}

const escapeHtml = (str: string): string =>
  (str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

function renderHtmlNoteCard(note: Note, includeMetadata: boolean): string {
  const blocks = extractOrderedBlocks(note);
  const blocksHtml = blocks
    .map((block) => {
      switch (block.kind) {
        case 'TEXT':
          return block.text.trim()
            ? `<pre style="white-space:pre-wrap;font-family:inherit;line-height:1.6;color:#2c2542;margin:10px 0;">${escapeHtml(
                block.text
              )}</pre>`
            : '';
        case 'CHECKLIST':
          return `<ul style="padding-left:0;margin:10px 0;">${block.items
            .map(
              (item) =>
                `<li style="list-style:none;margin:4px 0;padding-left:${
                  safeIndent(item.indentLevel) * 20
                }px;${item.isChecked ? 'text-decoration:line-through;opacity:0.6;' : ''}">${
                  item.isChecked ? '☑' : '☐'
                } ${escapeHtml(item.text || '')}</li>`
            )
            .join('')}</ul>`;
        case 'CODE':
          return `<div style="margin:12px 0;border:1px solid #d9d1ec;border-radius:10px;background:#18132b;color:#f0ebf9;overflow:hidden;">
                <div style="padding:6px 12px;font-size:11px;font-family:ui-monospace,monospace;background:#261f42;color:#d1c4e9;">${escapeHtml(
                  block.language || 'code'
                )}</div>
                <pre style="margin:0;padding:12px;overflow-x:auto;font-family:ui-monospace,SFMono-Regular,monospace;font-size:13px;line-height:1.5;"><code>${escapeHtml(
                  block.code || ''
                )}</code></pre>
              </div>`;
        case 'TABLE': {
          const rows = Array.isArray(block.table.cells) ? block.table.cells : [];
          if (rows.length === 0) return '';
          return `<div style="overflow-x:auto;margin:12px 0;">
                <table style="border-collapse:collapse;width:100%;font-size:13px;">
                  <tbody>
                    ${rows
                      .map(
                        (row, ri) =>
                          `<tr>${row
                            .map((cell) => {
                              const tag = ri === 0 ? 'th' : 'td';
                              return `<${tag} style="border:1px solid #d9d1ec;padding:7px 10px;text-align:left;${
                                ri === 0 ? 'background:#f3eef9;font-weight:600;' : ''
                              }">${escapeHtml(cell || '')}</${tag}>`;
                            })
                            .join('')}</tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`;
        }
        case 'LINK': {
          const safeUrl = sanitizeSafeExternalUrl(block.link.url);
          const displayTitle = escapeHtml(
            block.link.title || block.link.url || 'Bookmark'
          );
          return `<div style="margin:12px 0;padding:12px 14px;border:1px solid #e0d7f4;border-radius:10px;background:#f8f6fc;">
                <div style="font-size:11px;font-weight:700;text-transform:uppercase;color:#673ab7;margin-bottom:4px;">${escapeHtml(
                  block.link.category || 'Bookmark'
                )}</div>
                <div style="font-weight:600;font-size:14px;">${
                  safeUrl
                    ? `<a href="${escapeHtml(
                        safeUrl
                      )}" target="_blank" rel="noopener noreferrer" style="color:#4527a0;text-decoration:underline;">${displayTitle}</a>`
                    : displayTitle
                }</div>
                ${
                  block.link.description
                    ? `<div style="font-size:12px;color:#4a4458;margin-top:4px;">${escapeHtml(
                        block.link.description
                      )}</div>`
                    : ''
                }
              </div>`;
        }
        case 'SKETCH':
          return isSafeDataMediaUrl(block.dataUrl, 'image/')
            ? `<figure style="margin:12px 0;padding:10px;border:1px solid #e0d7f4;border-radius:10px;background:#ffffff;text-align:center;">
                    <img src="${block.dataUrl}" alt="Sketch" style="max-width:100%;max-height:420px;border-radius:8px;" />
                  </figure>`
            : '';
        case 'ATTACHMENT': {
          const att = block.attachment;
          if (att.mimeType.startsWith('image/') && isSafeDataMediaUrl(att.uriOrPath, 'image/')) {
            return `<figure style="margin:12px 0;padding:10px;border:1px solid #e0d7f4;border-radius:10px;background:#faf8fe;">
                  <figcaption style="font-size:12px;font-weight:600;margin-bottom:6px;color:#4a4458;">${escapeHtml(
                    att.name
                  )}</figcaption>
                  <img src="${att.uriOrPath}" alt="${escapeHtml(
                    att.name
                  )}" style="max-width:100%;max-height:420px;border-radius:8px;" />
                </figure>`;
          }
          if (att.mimeType.startsWith('audio/') && isSafeDataMediaUrl(att.uriOrPath, 'audio/')) {
            return `<div style="margin:12px 0;padding:10px 12px;border:1px solid #e0d7f4;border-radius:10px;background:#faf8fe;">
                  <div style="font-size:12px;font-weight:600;margin-bottom:6px;">${escapeHtml(
                    att.name
                  )} (${escapeHtml(formatFileSize(att.sizeBytes))})</div>
                  <audio controls src="${att.uriOrPath}" style="width:100%;"></audio>
                </div>`;
          }
          const safeDownloadHref = isSafeDataMediaUrl(att.uriOrPath, 'application/pdf')
            ? att.uriOrPath
            : null;
          return `<div style="margin:10px 0;padding:10px 12px;border:1px solid #e0d7f4;border-radius:10px;background:#faf8fe;font-size:13px;">
                ${
                  safeDownloadHref
                    ? `<a href="${safeDownloadHref}" download="${escapeHtml(
                        att.name
                      )}" style="color:#4527a0;font-weight:600;">${escapeHtml(att.name)}</a>`
                    : `<strong>${escapeHtml(att.name)}</strong>`
                }
                <span style="color:#6b6280;font-size:12px;"> (${escapeHtml(
                  att.mimeType || 'file'
                )} · ${escapeHtml(formatFileSize(att.sizeBytes))})</span>
              </div>`;
        }
      }
    })
    .join('\n');

  const metaHtml = includeMetadata
    ? `<p style="color:#6b6280;font-size:12px;">Notebook: ${escapeHtml(
        note.notebookName || 'Uncategorized'
      )} · Modified: ${escapeHtml(formatDate(note.updatedTimestamp))}${
        note.tagsCsv ? ` · Tags: ${escapeHtml(note.tagsCsv)}` : ''
      }</p>`
    : '';
  return `<article style="background:#ffffff;border:1px solid #e0d7f4;border-radius:12px;padding:20px;margin-bottom:16px;">
        <h2 style="margin:0 0 8px 0;color:#1c1833;">${escapeHtml(note.title || 'Untitled Note')}</h2>
        ${metaHtml}
        ${blocksHtml}
      </article>\n`;
}

function buildHtmlPrefix(noteCount: number, includeHeader: boolean): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>InkPad Export</title>
</head>
<body style="background:#f8f6fc;color:#1c1833;font-family:system-ui,-apple-system,sans-serif;max-width:860px;margin:40px auto;padding:0 20px;">
${
  includeHeader
    ? `<header style="margin-bottom:24px;border-bottom:1px solid #e0d7f4;padding-bottom:12px;">
         <h1 style="margin:0;color:#673ab7;">InkPad Collection</h1>
         <p style="margin:4px 0 0 0;color:#4a4458;font-size:14px;">Exported on ${escapeHtml(
           new Date().toLocaleString()
         )} · ${noteCount} note(s)</p>
       </header>`
    : ''
}\n`;
}

function collectBundleMetadata(
  notes: Note[],
  notebooks?: Notebook[],
  tags?: Tag[],
  forceBundle = false
): { includedNotebooks: Notebook[]; includedTags: Tag[] } {
  const usedNotebookIds = new Set(
    notes.map((n) => n.notebookId).filter((id): id is number => typeof id === 'number')
  );
  const usedNotebookNames = new Set(
    notes.map((n) => (n.notebookName || '').trim().toLowerCase()).filter(Boolean)
  );

  const includedNotebooks = (notebooks || []).filter(
    (nb) =>
      forceBundle ||
      usedNotebookIds.has(nb.id) ||
      usedNotebookNames.has(nb.name.trim().toLowerCase())
  );

  const usedTags = new Set<string>();
  notes.forEach((n) => {
    (n.tagsCsv || '').split(',').forEach((t) => {
      const clean = t.trim().toLowerCase();
      if (clean) usedTags.add(clean);
    });
  });

  const includedTags = (tags || []).filter(
    (t) => forceBundle || usedTags.has(t.name.trim().toLowerCase())
  );

  return { includedNotebooks, includedTags };
}

function buildJsonBundleHeaderParts(
  notes: Note[],
  notebooks?: Notebook[],
  tags?: Tag[],
  forceBundle = false,
  privateSafePasscode?: string
): BlobPart[] {
  const { includedNotebooks, includedTags } = collectBundleMetadata(
    notes,
    notebooks,
    tags,
    forceBundle
  );
  const parts: BlobPart[] = [
    '{\n',
    '  "app": "InkPad",\n',
    '  "version": 2,\n',
    `  "exportedAt": ${Date.now()},\n`,
  ];
  if (privateSafePasscode) {
    parts.push(`  "privateSafePasscode": ${JSON.stringify(privateSafePasscode)},\n`);
  }
  parts.push(`  "notebooks": ${JSON.stringify(includedNotebooks, null, 2)},\n`);
  parts.push(`  "tags": ${JSON.stringify(includedTags, null, 2)},\n`);
  parts.push('  "notes": [\n');
  return parts;
}

function toPdfAsciiFallback(input: string): string {
  return (input || '')
    .replace(/ğ/g, 'g')
    .replace(/Ğ/g, 'G')
    .replace(/ş/g, 's')
    .replace(/Ş/g, 'S')
    .replace(/ı/g, 'i')
    .replace(/İ/g, 'I')
    .replace(/[“”]/g, '"')
    .replace(/[‘’]/g, "'")
    .replace(/[–—]/g, '-')
    .replace(/…/g, '...')
    .replace(/[^\x09\x0A\x0D\x20-\xFF]/g, '?');
}

function loadImageDimensions(
  dataUrl: string
): Promise<{ width: number; height: number; format: 'PNG' | 'JPEG' | 'WEBP' } | null> {
  if (!dataUrl || !dataUrl.startsWith('data:image/')) return Promise.resolve(null);
  const lowerHeader = dataUrl.slice(0, 40).toLowerCase();
  const format: 'PNG' | 'JPEG' | 'WEBP' = lowerHeader.includes('image/jpeg') || lowerHeader.includes('image/jpg')
    ? 'JPEG'
    : lowerHeader.includes('image/webp')
    ? 'WEBP'
    : 'PNG';

  if (typeof Image === 'undefined') return Promise.resolve(null);

  return new Promise((resolve) => {
    const img = new Image();
    const timer = window.setTimeout(() => resolve(null), 4000);
    img.onload = () => {
      window.clearTimeout(timer);
      resolve({
        width: img.naturalWidth || 600,
        height: img.naturalHeight || 400,
        format,
      });
    };
    img.onerror = () => {
      window.clearTimeout(timer);
      resolve(null);
    };
    img.src = dataUrl;
  });
}

async function buildPdfBlob(
  notes: Note[],
  includeHeader: boolean,
  includeMetadata: boolean
): Promise<Blob> {
  const doc = new jsPDF({ unit: 'pt', format: 'a4' });
  const fontBundle = await loadPdfFonts();
  const hasUnicodeFonts = Boolean(fontBundle);

  if (fontBundle) {
    doc.addFileToVFS('LiberationSans-Regular.ttf', fontBundle.sansRegular);
    doc.addFont('LiberationSans-Regular.ttf', 'LiberationSans', 'normal');
    doc.addFileToVFS('LiberationSans-Bold.ttf', fontBundle.sansBold);
    doc.addFont('LiberationSans-Bold.ttf', 'LiberationSans', 'bold');
    doc.addFileToVFS('LiberationMono-Regular.ttf', fontBundle.monoRegular);
    doc.addFont('LiberationMono-Regular.ttf', 'LiberationMono', 'normal');
  }

  const sansFamily = hasUnicodeFonts ? 'LiberationSans' : 'helvetica';
  const monoFamily = hasUnicodeFonts ? 'LiberationMono' : 'courier';
  const pdfText = (text: string) =>
    hasUnicodeFonts ? text || '' : toPdfAsciiFallback(text || '');

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 40;
  const maxWidth = pageWidth - margin * 2;
  let y = margin + 10;

  const ensureSpace = (height: number) => {
    if (y + height > pageHeight - margin) {
      doc.addPage();
      y = margin + 10;
    }
  };

  if (includeHeader) {
    doc.setFont(sansFamily, 'bold');
    doc.setFontSize(18);
    doc.setTextColor(28, 24, 51);
    doc.text(pdfText('InkPad Collection'), margin, y);
    y += 22;
    doc.setFont(sansFamily, 'normal');
    doc.setFontSize(10);
    doc.setTextColor(100);
    doc.text(
      pdfText(`Exported on ${new Date().toLocaleString()} · Total notes: ${notes.length}`),
      margin,
      y
    );
    y += 14;
    doc.setDrawColor(210);
    doc.line(margin, y, pageWidth - margin, y);
    y += 18;
    doc.setTextColor(20);
  }

  for (let idx = 0; idx < notes.length; idx++) {
    const note = await hydrateSingleNoteForExport(notes[idx]);
    ensureSpace(50);
    doc.setFont(sansFamily, 'bold');
    doc.setFontSize(14);
    doc.setTextColor(28, 24, 51);
    const titleLines = doc.splitTextToSize(
      pdfText(`${idx + 1}. ${note.title || 'Untitled Note'}`),
      maxWidth
    ) as string[];
    titleLines.forEach((line) => {
      ensureSpace(18);
      doc.text(line, margin, y);
      y += 16;
    });

    if (includeMetadata) {
      doc.setFont(sansFamily, 'normal');
      doc.setFontSize(9);
      doc.setTextColor(110);
      const meta = [
        `Created: ${formatDate(note.createdTimestamp)}`,
        note.notebookName ? `Notebook: ${note.notebookName}` : '',
        note.tagsCsv ? `Tags: ${note.tagsCsv}` : '',
      ]
        .filter(Boolean)
        .join(' · ');
      const metaLines = doc.splitTextToSize(pdfText(meta), maxWidth) as string[];
      metaLines.forEach((line) => {
        ensureSpace(14);
        doc.text(line, margin, y);
        y += 13;
      });
      doc.setTextColor(20);
      y += 4;
    }

    const blocks = extractOrderedBlocks(note);
    if (blocks.length === 0) {
      doc.setFont(sansFamily, 'normal');
      doc.setFontSize(11);
      ensureSpace(16);
      doc.setTextColor(120);
      doc.text(pdfText('(No content)'), margin, y);
      doc.setTextColor(20);
      y += 15;
    }

    for (const block of blocks) {
      switch (block.kind) {
        case 'TEXT': {
          if (!block.text.trim()) break;
          doc.setFont(sansFamily, 'normal');
          doc.setFontSize(11);
          doc.setTextColor(25);
          const wrapped = doc.splitTextToSize(pdfText(block.text), maxWidth) as string[];
          wrapped.forEach((line) => {
            ensureSpace(15);
            doc.text(line, margin, y);
            y += 15;
          });
          y += 6;
          break;
        }
        case 'CHECKLIST': {
          doc.setFont(sansFamily, 'normal');
          doc.setFontSize(10.5);
          doc.setTextColor(25);
          block.items.forEach((item) => {
            const prefix = `${'  '.repeat(safeIndent(item.indentLevel))}[${
              item.isChecked ? 'x' : ' '
            }] `;
            const lines = doc.splitTextToSize(
              pdfText(`${prefix}${item.text || ''}`),
              maxWidth
            ) as string[];
            lines.forEach((line) => {
              ensureSpace(14);
              doc.text(line, margin, y);
              y += 14;
            });
          });
          y += 6;
          break;
        }
        case 'CODE': {
          const pad = 8;
          doc.setFont(sansFamily, 'bold');
          doc.setFontSize(8.5);
          ensureSpace(32);
          doc.setTextColor(103, 58, 183);
          doc.text(pdfText(`Code (${block.language || 'text'})`), margin, y);
          y += 11;

          doc.setFont(monoFamily, 'normal');
          doc.setFontSize(9.5);
          const codeLines = doc.splitTextToSize(
            pdfText(block.code || ''),
            maxWidth - pad * 2
          ) as string[];
          const lineHeight = 12.5;
          let lineIdx = 0;
          while (lineIdx < codeLines.length) {
            const availableHeight = pageHeight - margin - y - pad * 2;
            const fitCount = Math.max(1, Math.floor(availableHeight / lineHeight));
            if (availableHeight < lineHeight * 2 && y > margin + 20) {
              doc.addPage();
              y = margin + 10;
              continue;
            }
            const chunk = codeLines.slice(lineIdx, lineIdx + fitCount);
            const boxHeight = chunk.length * lineHeight + pad * 2;
            doc.setFillColor(244, 241, 252);
            doc.setDrawColor(216, 206, 240);
            doc.roundedRect(margin, y, maxWidth, boxHeight, 4, 4, 'FD');
            doc.setTextColor(35, 29, 58);
            let innerY = y + pad + 9;
            chunk.forEach((cl) => {
              doc.text(cl, margin + pad, innerY);
              innerY += lineHeight;
            });
            y += boxHeight + 6;
            lineIdx += chunk.length;
          }
          doc.setTextColor(20);
          y += 4;
          break;
        }
        case 'TABLE': {
          const rows = Array.isArray(block.table.cells) ? block.table.cells : [];
          const colCount = rows[0]?.length || block.table.cols || 0;
          if (rows.length === 0 || colCount === 0) break;
          const colWidth = maxWidth / colCount;
          const cellPad = 5;
          doc.setFontSize(9.5);
          rows.forEach((row, rIdx) => {
            doc.setFont(sansFamily, rIdx === 0 ? 'bold' : 'normal');
            const wrappedCols = row.map((cell) =>
              doc.splitTextToSize(pdfText(cell || ''), Math.max(20, colWidth - cellPad * 2)) as string[]
            );
            const maxLines = Math.max(1, ...wrappedCols.map((wc) => wc.length));
            const rowHeight = maxLines * 12 + cellPad * 2;
            ensureSpace(rowHeight + 4);
            wrappedCols.forEach((linesInCell, cIdx) => {
              const x = margin + cIdx * colWidth;
              if (rIdx === 0) {
                doc.setFillColor(237, 231, 246);
                doc.setDrawColor(200, 190, 224);
                doc.rect(x, y, colWidth, rowHeight, 'FD');
              } else {
                doc.setDrawColor(215, 208, 232);
                doc.rect(x, y, colWidth, rowHeight, 'S');
              }
              doc.setTextColor(28, 24, 51);
              linesInCell.forEach((ln, li) => {
                doc.text(ln, x + cellPad, y + cellPad + 9 + li * 12);
              });
            });
            y += rowHeight;
          });
          y += 10;
          doc.setTextColor(20);
          break;
        }
        case 'LINK': {
          doc.setFont(sansFamily, 'bold');
          doc.setFontSize(10);
          const heading = `${block.link.category ? `[${block.link.category}] ` : ''}${
            block.link.title || block.link.url || 'Bookmark'
          }`;
          const headLines = doc.splitTextToSize(pdfText(heading), maxWidth - 16) as string[];
          doc.setFont(sansFamily, 'normal');
          doc.setFontSize(9);
          const urlLines = block.link.url
            ? (doc.splitTextToSize(pdfText(block.link.url), maxWidth - 16) as string[])
            : [];
          const descLines = block.link.description
            ? (doc.splitTextToSize(pdfText(block.link.description), maxWidth - 16) as string[])
            : [];
          const cardHeight =
            14 +
            headLines.length * 13 +
            urlLines.length * 12 +
            descLines.length * 12;
          ensureSpace(cardHeight + 6);
          doc.setFillColor(248, 246, 252);
          doc.setDrawColor(224, 215, 244);
          doc.roundedRect(margin, y, maxWidth, cardHeight, 5, 5, 'FD');
          let ly = y + 14;
          doc.setFont(sansFamily, 'bold');
          doc.setFontSize(10);
          doc.setTextColor(69, 39, 160);
          headLines.forEach((l) => {
            doc.text(l, margin + 8, ly);
            ly += 13;
          });
          doc.setFont(sansFamily, 'normal');
          doc.setFontSize(9);
          doc.setTextColor(95, 85, 120);
          urlLines.forEach((l) => {
            doc.text(l, margin + 8, ly);
            ly += 12;
          });
          doc.setTextColor(40);
          descLines.forEach((l) => {
            doc.text(l, margin + 8, ly);
            ly += 12;
          });
          y += cardHeight + 8;
          doc.setTextColor(20);
          break;
        }
        case 'SKETCH': {
          const info = await loadImageDimensions(block.dataUrl);
          if (info) {
            const maxImgW = maxWidth;
            const maxImgH = pageHeight * 0.42;
            const scale = Math.min(maxImgW / info.width, maxImgH / info.height, 1);
            const drawW = Math.max(40, info.width * scale);
            const drawH = Math.max(30, info.height * scale);
            ensureSpace(drawH + 22);
            doc.setFont(sansFamily, 'bold');
            doc.setFontSize(9);
            doc.setTextColor(100);
            doc.text(pdfText('Sketch:'), margin, y);
            y += 6;
            try {
              doc.addImage(block.dataUrl, info.format, margin, y, drawW, drawH);
              y += drawH + 10;
              break;
            } catch {
              // Fallback text below
            }
          }
          ensureSpace(16);
          doc.setFont(sansFamily, 'normal');
          doc.setFontSize(10);
          doc.text(pdfText('[Sketch drawing]'), margin, y);
          y += 14;
          break;
        }
        case 'ATTACHMENT': {
          const att = block.attachment;
          if (
            att.mimeType.startsWith('image/') &&
            isSafeDataMediaUrl(att.uriOrPath, 'image/')
          ) {
            const info = await loadImageDimensions(att.uriOrPath);
            if (info) {
              const maxImgW = maxWidth;
              const maxImgH = pageHeight * 0.42;
              const scale = Math.min(maxImgW / info.width, maxImgH / info.height, 1);
              const drawW = Math.max(40, info.width * scale);
              const drawH = Math.max(30, info.height * scale);
              ensureSpace(drawH + 24);
              doc.setFont(sansFamily, 'bold');
              doc.setFontSize(9);
              doc.setTextColor(90);
              doc.text(pdfText(att.name || 'Image'), margin, y);
              y += 6;
              try {
                doc.addImage(att.uriOrPath, info.format, margin, y, drawW, drawH);
                y += drawH + 10;
                break;
              } catch {
                // Fallback below
              }
            }
          }
          ensureSpace(18);
          doc.setFont(sansFamily, 'normal');
          doc.setFontSize(10);
          doc.setTextColor(69, 39, 160);
          const attLabel = `[Attachment: ${att.name || 'file'} · ${att.mimeType || 'file'} · ${formatFileSize(att.sizeBytes)}]`;
          const attLines = doc.splitTextToSize(pdfText(attLabel), maxWidth) as string[];
          attLines.forEach((l) => {
            ensureSpace(14);
            doc.text(l, margin, y);
            y += 14;
          });
          doc.setTextColor(20);
          y += 4;
          break;
        }
      }
    }

    y += 10;
    ensureSpace(20);
    doc.setDrawColor(230);
    doc.line(margin, y, pageWidth - margin, y);
    y += 18;
  }

  return doc.output('blob');
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const commaIdx = result.indexOf(',');
      if (commaIdx === -1) {
        reject(new Error('Failed to encode file data'));
        return;
      }
      resolve(result.slice(commaIdx + 1));
    };
    reader.onerror = () => reject(reader.error || new Error('Failed to read blob'));
    reader.readAsDataURL(blob);
  });
}

export function canWebShareFiles(): boolean {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return isCapacitorNativePlatform();
  }
  return typeof File !== 'undefined' && typeof navigator.canShare === 'function';
}

function triggerBrowserBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.rel = 'noopener noreferrer';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  window.setTimeout(() => {
    if (a.parentNode) {
      a.parentNode.removeChild(a);
    }
  }, 2000);
  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 60_000);
}

async function tryShareFile(blob: Blob, filename: string, mimeType: string): Promise<boolean> {
  if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') {
    return false;
  }
  try {
    const file = new File([blob], filename, { type: mimeType });
    if (typeof navigator.canShare === 'function' && !navigator.canShare({ files: [file] })) {
      return false;
    }
    await navigator.share({
      files: [file],
      title: filename,
    });
    return true;
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      return true;
    }
    return false;
  }
}

const EXPORT_CHUNK_BYTES = 2 * 1024 * 1024;

export async function deliverExportBlob(
  blob: Blob,
  filename: string,
  mimeType: string,
  preferShare = false
): Promise<ExportResult> {
  const cap = getCapacitorLanPlugin();

  if (cap) {
    if (
      blob.size > 4 * 1024 * 1024 &&
      typeof cap.beginExportFile === 'function' &&
      typeof cap.appendExportFileChunk === 'function' &&
      typeof cap.finishExportFile === 'function'
    ) {
      const { transferId } = await cap.beginExportFile({ filename, mimeType });
      for (let offset = 0; offset < blob.size; offset += EXPORT_CHUNK_BYTES) {
        const chunkBytes = new Uint8Array(
          await blob.slice(offset, offset + EXPORT_CHUNK_BYTES).arrayBuffer()
        );
        await cap.appendExportFileChunk({
          transferId,
          base64Chunk: bytesToBase64(chunkBytes),
        });
      }
      const res = await cap.finishExportFile({ transferId, preferShare });
      return {
        filename: res.filename || filename,
        location: res.location,
        method: res.shared ? 'share' : 'native',
      };
    }

    const base64Data = await blobToBase64(blob);
    if (preferShare && typeof cap.shareExportFile === 'function') {
      const res = await cap.shareExportFile({ filename, mimeType, base64Data });
      return {
        filename: res.filename || filename,
        location: res.location,
        method: 'share',
      };
    }
    if (typeof cap.saveExportFile === 'function') {
      const res = await cap.saveExportFile({ filename, mimeType, base64Data });
      return {
        filename: res.filename || filename,
        location: res.location,
        method: 'native',
      };
    }
    if (await tryShareFile(blob, filename, mimeType)) {
      return { filename, method: 'share' };
    }
  }

  if (preferShare) {
    const shared = await tryShareFile(blob, filename, mimeType);
    if (shared) {
      return { filename, method: 'share' };
    }
  }

  const supportsDownloadAttr =
    typeof HTMLAnchorElement !== 'undefined' && 'download' in HTMLAnchorElement.prototype;

  if (!supportsDownloadAttr) {
    const shared = await tryShareFile(blob, filename, mimeType);
    if (shared) {
      return { filename, method: 'share' };
    }
  }

  triggerBrowserBlobDownload(blob, filename);
  return { filename, method: 'download' };
}

export async function executeExport(options: ExportOptions): Promise<ExportResult> {
  const {
    notes,
    notebooks,
    tags,
    privateSafePasscode,
    forceBundle = false,
    format,
    filename,
    includeHeader,
    includeMetadata,
    preferShare = false,
    encryptionPassword,
  } = options;

  const cleanBase =
    (filename || 'InkPad_Export').trim().replace(/[\\/:*?"<>|]+/g, '_') || 'InkPad_Export';
  const ext = EXT_MAP[format];
  const finalFilename = cleanBase.toLowerCase().endsWith(ext) ? cleanBase : `${cleanBase}${ext}`;
  const mimeType = MIME_MAP[format];

  let blob: Blob;
  let isTextFormat = false;

  if (format === 'JSON') {
    isTextFormat = true;
    if (notes.length === 1 && !forceBundle) {
      const hydrated = await hydrateSingleNoteForExport(notes[0]);
      blob = new Blob([JSON.stringify(hydrated, null, 2)], { type: mimeType });
    } else {
      const parts = buildJsonBundleHeaderParts(
        notes,
        notebooks,
        tags,
        forceBundle,
        privateSafePasscode
      );
      for (let idx = 0; idx < notes.length; idx++) {
        const hydrated = await hydrateSingleNoteForExport(notes[idx]);
        parts.push((idx > 0 ? ',\n' : '') + JSON.stringify(hydrated, null, 2));
      }
      parts.push('\n  ]\n}');
      blob = new Blob(parts, { type: mimeType });
    }
  } else if (format === 'TXT') {
    isTextFormat = true;
    blob = new Blob([buildPlainText(notes, includeHeader, includeMetadata)], {
      type: mimeType,
    });
  } else if (format === 'MD') {
    isTextFormat = true;
    const parts: BlobPart[] = [];
    for (let idx = 0; idx < notes.length; idx++) {
      const hydrated = await hydrateSingleNoteForExport(notes[idx]);
      parts.push((idx > 0 ? '\n\n---\n\n' : '') + buildMarkdownNote(hydrated, includeMetadata));
    }
    blob = new Blob(parts, { type: mimeType });
  } else if (format === 'HTML') {
    isTextFormat = true;
    const parts: BlobPart[] = [buildHtmlPrefix(notes.length, includeHeader)];
    for (let idx = 0; idx < notes.length; idx++) {
      const hydrated = await hydrateSingleNoteForExport(notes[idx]);
      parts.push(renderHtmlNoteCard(hydrated, includeMetadata));
    }
    parts.push('</body>\n</html>');
    blob = new Blob(parts, { type: mimeType });
  } else if (format === 'ZIP') {
    const zip = new JSZip();
    let assetSeq = 1;
    const jsonParts = buildJsonBundleHeaderParts(
      notes,
      notebooks,
      tags,
      true,
      privateSafePasscode
    );

    const rewriteNoteAssetsForZip = (
      note: Note,
      rootAssetPathByUri: Map<string, string>
    ): Note => {
      if (rootAssetPathByUri.size === 0) return note;
      let nextAttachmentsJson = note.attachmentsJson;
      if (note.attachmentsJson) {
        try {
          const parsed = JSON.parse(note.attachmentsJson);
          if (Array.isArray(parsed)) {
            nextAttachmentsJson = JSON.stringify(
              parsed.map((item) => {
                if (!item || typeof item !== 'object') return item;
                const att = item as NoteAttachment;
                const mapped = att.uriOrPath ? rootAssetPathByUri.get(att.uriOrPath) : undefined;
                return mapped ? { ...att, uriOrPath: mapped } : att;
              })
            );
          }
        } catch {
          // Keep original attachmentsJson
        }
      }
      let nextBlocksJson = note.blocksJson;
      if (note.blocksJson) {
        try {
          const parsed = JSON.parse(note.blocksJson);
          if (Array.isArray(parsed)) {
            nextBlocksJson = JSON.stringify(
              parsed.map((blk) => {
                if (!blk || typeof blk !== 'object') return blk;
                const block = blk as NoteBlock;
                if (block.kind === 'ATTACHMENT' && block.attachment?.uriOrPath) {
                  const mapped = rootAssetPathByUri.get(block.attachment.uriOrPath);
                  return mapped
                    ? { ...block, attachment: { ...block.attachment, uriOrPath: mapped } }
                    : block;
                }
                if (block.kind === 'SKETCH' && block.dataUrl) {
                  const mapped = rootAssetPathByUri.get(block.dataUrl);
                  return mapped ? { ...block, dataUrl: mapped } : block;
                }
                return block;
              })
            );
          }
        } catch {
          // Keep original blocksJson
        }
      }
      let nextSketchPath = note.sketchPath;
      if (note.sketchPath) {
        if (note.sketchPath.trim().startsWith('[')) {
          try {
            const parsed = JSON.parse(note.sketchPath);
            if (Array.isArray(parsed)) {
              nextSketchPath = JSON.stringify(
                parsed.map((s) =>
                  typeof s === 'string' && rootAssetPathByUri.has(s)
                    ? rootAssetPathByUri.get(s)!
                    : s
                )
              );
            }
          } catch {
            // Keep original sketchPath
          }
        } else if (rootAssetPathByUri.has(note.sketchPath)) {
          nextSketchPath = rootAssetPathByUri.get(note.sketchPath)!;
        }
      }
      return {
        ...note,
        attachmentsJson: nextAttachmentsJson,
        blocksJson: nextBlocksJson,
        sketchPath: nextSketchPath,
      };
    };

    for (let idx = 0; idx < notes.length; idx++) {
      const rawNote = notes[idx];
      const safeName = sanitizeFilenameSegment(
        rawNote.title || `note_${idx + 1}`,
        `note_${idx + 1}`
      );
      const hasFolder = Boolean(
        rawNote.notebookName && rawNote.notebookName !== 'Uncategorized'
      );
      const folderPrefix = hasFolder
        ? `${sanitizeFilenameSegment(rawNote.notebookName, 'Folder')}/`
        : '';

      const blocks = extractOrderedBlocks(rawNote);
      const assetPathByUri = new Map<string, string>();
      const rootAssetPathByUri = new Map<string, string>();
      for (const blk of blocks) {
        let uri = '';
        let hint = 'asset';
        let mime = 'application/octet-stream';
        if (blk.kind === 'SKETCH') {
          uri = blk.dataUrl;
          hint = 'sketch.png';
          mime = 'image/png';
        } else if (blk.kind === 'ATTACHMENT') {
          uri = blk.attachment.uriOrPath;
          hint = blk.attachment.name || 'attachment';
          mime = blk.attachment.mimeType || 'application/octet-stream';
        }
        if (!uri || assetPathByUri.has(uri)) continue;

        let loadedBytes: Uint8Array | null = null;
        let resolvedMime = mime;
        if (isInkpadBlobUri(uri)) {
          const loaded = await loadAttachmentBytes(uri, mime, { skipMemoryCache: true });
          if (loaded) {
            loadedBytes = loaded.bytes;
            resolvedMime = loaded.mimeType || mime;
          }
        } else if (uri.startsWith('data:')) {
          const parsed = parseDataUrlBytes(uri);
          if (parsed) {
            loadedBytes = parsed.bytes;
            resolvedMime = parsed.mime || mime;
          }
        }

        if (loadedBytes) {
          const safeHint = sanitizeFilenameSegment(hint.replace(/\.[^/.]+$/, ''), 'asset');
          const assetExt = mimeToExtension(resolvedMime, hint);
          const assetFileName = `${assetSeq++}_${safeHint}${assetExt}`;
          zip.file(`assets/${assetFileName}`, loadedBytes, { compression: 'STORE' });
          rootAssetPathByUri.set(uri, `assets/${assetFileName}`);
          assetPathByUri.set(
            uri,
            hasFolder ? `../assets/${assetFileName}` : `assets/${assetFileName}`
          );
        }
      }

      const mdAssetResolver = (_hint: string, uriOrPath: string): string | null =>
        assetPathByUri.get(uriOrPath) ?? null;

      zip.file(
        `${folderPrefix}${idx + 1}_${safeName}.md`,
        buildMarkdownNote(rawNote, includeMetadata, mdAssetResolver)
      );

      const noteForZipJson = rewriteNoteAssetsForZip(rawNote, rootAssetPathByUri);
      jsonParts.push((idx > 0 ? ',\n' : '') + JSON.stringify(noteForZipJson, null, 2));
    }

    jsonParts.push('\n  ]\n}');
    zip.file('inkpad_backup.json', new Blob(jsonParts, { type: 'application/json' }));
    blob = await zip.generateAsync({
      type: 'blob',
      streamFiles: true,
      compression: 'DEFLATE',
      compressionOptions: { level: 6 },
    });
  } else {
    blob = await buildPdfBlob(notes, includeHeader, includeMetadata);
  }

  const cleanPass = encryptionPassword?.trim();
  if (cleanPass) {
    const STREAMING_ENCRYPT_THRESHOLD_BYTES = 8 * 1024 * 1024;
    if (blob.size > STREAMING_ENCRYPT_THRESHOLD_BYTES) {
      const chunkedBlob = await encryptExportBlobChunked(blob, cleanPass, {
        originalFormat: format,
        originalFilename: finalFilename,
        originalMimeType: mimeType,
      });
      const encryptedFilename = `${cleanBase.replace(/\.[^/.]+$/, '')}.inkpad.enc`;
      return deliverExportBlob(
        chunkedBlob,
        encryptedFilename,
        'application/octet-stream',
        preferShare
      );
    }

    const rawToEncrypt = isTextFormat
      ? await blob.text()
      : bytesToBase64(new Uint8Array(await blob.arrayBuffer()));
    const { envelope, key } = await encryptWithPassphrase(rawToEncrypt, cleanPass);
    key.fill(0);
    const wrapped: EncryptedExportEnvelope = {
      ...envelope,
      app: 'InkPad',
      encryptedExport: true,
      originalFormat: format,
      originalFilename: finalFilename,
      originalMimeType: mimeType,
      encoding: isTextFormat ? 'utf8' : 'base64',
    };
    const encryptedFilename =
      format === 'JSON'
        ? finalFilename
        : `${cleanBase.replace(/\.[^/.]+$/, '')}.enc.json`;
    const encryptedBlob = new Blob([JSON.stringify(wrapped, null, 2)], {
      type: 'application/json;charset=utf-8',
    });
    return deliverExportBlob(
      encryptedBlob,
      encryptedFilename,
      'application/json;charset=utf-8',
      preferShare
    );
  }

  return deliverExportBlob(blob, finalFilename, mimeType, preferShare);
}
