import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Code,
  Download,
  Eye,
  EyeOff,
  FileArchive,
  FileText,
  Globe,
  Lock,
  Printer,
  Share2,
  Upload,
  X,
} from 'lucide-react';
import { ExportFormat, Note } from '../types/models';
import { canWebShareFiles, executeExport } from '../services/exportService';
import { useNotes } from '../context/NotesContext';
import { getNoteWordAndCharCount } from '../utils/noteText';

interface ExportModalProps {
  note: Note | null;
  allNotes: Note[];
  onDismiss: () => void;
}

const FORMAT_OPTIONS: {
  id: ExportFormat;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
}[] = [
  { id: 'TXT', label: 'TXT', icon: FileText },
  { id: 'PDF', label: 'PDF', icon: Printer },
  { id: 'MD', label: 'Markdown', icon: FileText },
  { id: 'HTML', label: 'HTML', icon: Globe },
  { id: 'JSON', label: 'JSON', icon: Code },
  { id: 'ZIP', label: 'ZIP', icon: FileArchive },
];

export function ExportModal({ note, allNotes, onDismiss }: ExportModalProps) {
  const { emitToast, allNotebooks, allTags, vaultEncrypted, isPrivateSafeUnlocked } = useNotes();
  const isSinglePrivateLocked = Boolean(note?.isPrivate && !isPrivateSafeUnlocked);
  const unlockedNotes = useMemo(
    () => allNotes.filter((n) => !n.isPrivate || isPrivateSafeUnlocked),
    [allNotes, isPrivateSafeUnlocked]
  );
  const [format, setFormat] = useState<ExportFormat>('PDF');
  const [exportScope, setExportScope] = useState<'SINGLE' | 'MULTI'>(note ? 'SINGLE' : 'MULTI');
  const [selectedIds, setSelectedIds] = useState<number[]>(() =>
    note ? (isSinglePrivateLocked ? [] : [note.id]) : unlockedNotes.map((n) => n.id)
  );
  const [includeHeader, setIncludeHeader] = useState(true);
  const [includeMetadata, setIncludeMetadata] = useState(true);
  const [encryptExport, setEncryptExport] = useState(() => vaultEncrypted);
  const [exportPassword, setExportPassword] = useState('');
  const [confirmExportPassword, setConfirmExportPassword] = useState('');
  const [showExportPassword, setShowExportPassword] = useState(false);
  const [passError, setPassError] = useState<string | null>(null);
  const [isExporting, setIsExporting] = useState(false);

  const shareSupported = useMemo(() => canWebShareFiles(), []);

  const activeNotes = useMemo(() => {
    if (exportScope === 'SINGLE' && note) {
      return isSinglePrivateLocked ? [] : [note];
    }
    const idSet = new Set(selectedIds);
    return unlockedNotes.filter((n) => idSet.has(n.id));
  }, [exportScope, note, isSinglePrivateLocked, selectedIds, unlockedNotes]);

  const stats = useMemo(() => {
    return activeNotes.reduce(
      (acc, n) => {
        const c = getNoteWordAndCharCount(n);
        acc.words += c.words;
        acc.chars += c.chars;
        return acc;
      },
      { count: activeNotes.length, words: 0, chars: 0 }
    );
  }, [activeNotes]);

  const suggestedName = useMemo(() => {
    const base =
      exportScope === 'SINGLE' && note && !isSinglePrivateLocked
        ? (note.title || 'Untitled_Note').replace(/[^a-zA-Z0-9]/g, '_')
        : 'InkPad_Collection';
    const datePart = new Date().toISOString().slice(0, 10);
    return `${base}_${datePart}`;
  }, [exportScope, note, isSinglePrivateLocked]);

  const isCustomFilenameRef = useRef(false);
  const [filename, setFilename] = useState(suggestedName);

  useEffect(() => {
    if (!isCustomFilenameRef.current) {
      setFilename(suggestedName);
    }
  }, [suggestedName]);

  const toggleNoteId = (id: number) => {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const allSelected = unlockedNotes.length > 0 && selectedIds.length === unlockedNotes.length;

  const handleToggleAll = () => {
    if (allSelected) {
      setSelectedIds([]);
    } else {
      setSelectedIds(unlockedNotes.map((n) => n.id));
    }
  };

  const handleExport = async (preferShare = false) => {
    if (activeNotes.length === 0) {
      emitToast('Please select at least one note to export.');
      return;
    }
    if (encryptExport) {
      if (exportPassword.trim().length < 6) {
        setPassError('Export password must be at least 6 characters.');
        return;
      }
      if (exportPassword !== confirmExportPassword) {
        setPassError('Export passwords do not match.');
        return;
      }
    }
    setPassError(null);
    setIsExporting(true);
    try {
      const result = await executeExport({
        notes: activeNotes,
        notebooks: allNotebooks,
        tags: allTags,
        forceBundle: exportScope === 'MULTI',
        format,
        filename: filename.trim() || suggestedName,
        includeHeader,
        includeMetadata,
        preferShare,
        encryptionPassword: encryptExport ? exportPassword : undefined,
      });
      if (result.location) {
        emitToast(`Saved ${result.filename} to ${result.location}`);
      } else {
        emitToast(`Successfully exported ${result.filename}`);
      }
      onDismiss();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      emitToast(msg ? `Export failed: ${msg}` : 'Failed to export file.');
    } finally {
      setIsExporting(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={onDismiss}
    >
      <div
        className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-xl text-[#1C1833] dark:text-[#F0EBF9]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2.5">
            <Upload className="h-5 w-5 text-[#7C4DFF]" />
            <h3 className="font-display text-lg font-bold">Export File Options</h3>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-lg p-1.5 text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10"
            aria-label="Close"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-2">
              Select File Format
            </label>
            <div className="grid grid-cols-3 gap-2">
              {FORMAT_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = format === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setFormat(opt.id)}
                    className={`flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                      active
                        ? 'border-[#7C4DFF] bg-[#EDE7F6] dark:bg-[#282046] text-[#311B92] dark:text-[#EDE7F6]'
                        : 'border-[#E0D7F4] dark:border-[#362F4A] text-[#4A4458] dark:text-[#C8C0DD] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {isSinglePrivateLocked && exportScope === 'SINGLE' ? (
            <div className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] p-5 text-center space-y-2">
              <Lock className="mx-auto h-7 w-7 text-[#7C4DFF]" />
              <p className="text-sm font-semibold">PrivateSafe Note Locked</p>
              <p className="text-xs text-[#4A4458] dark:text-[#C8C0DD]">
                Unlock PrivateSafe before exporting this private note.
              </p>
            </div>
          ) : (
            <>
          {note && unlockedNotes.length > 1 && (
            <div>
              <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-2">
                Export Selection
              </label>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setExportScope('SINGLE')}
                  className={`flex-1 rounded-xl border px-3 py-2 text-xs font-semibold ${
                    exportScope === 'SINGLE'
                      ? 'border-[#7C4DFF] bg-[#EDE7F6] dark:bg-[#282046] text-[#311B92] dark:text-[#EDE7F6]'
                      : 'border-[#E0D7F4] dark:border-[#362F4A]'
                  }`}
                >
                  Current Note
                </button>
                <button
                  type="button"
                  onClick={() => setExportScope('MULTI')}
                  className={`flex-1 rounded-xl border px-3 py-2 text-xs font-semibold ${
                    exportScope === 'MULTI'
                      ? 'border-[#7C4DFF] bg-[#EDE7F6] dark:bg-[#282046] text-[#311B92] dark:text-[#EDE7F6]'
                      : 'border-[#E0D7F4] dark:border-[#362F4A]'
                  }`}
                >
                  Multiple Notes ({selectedIds.length})
                </button>
              </div>
            </div>
          )}

          {exportScope === 'MULTI' && unlockedNotes.length > 0 && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[#4A4458] dark:text-[#C8C0DD]">
                <span>
                  {selectedIds.length} of {unlockedNotes.length} selected
                </span>
                <button
                  type="button"
                  onClick={handleToggleAll}
                  className="font-semibold text-[#7C4DFF] hover:underline"
                >
                  {allSelected ? 'Deselect All' : 'Select All'}
                </button>
              </div>
              <div className="max-h-36 overflow-y-auto rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] p-2 space-y-1">
                {unlockedNotes.map((item) => (
                  <label
                    key={item.id}
                    className="flex items-center justify-between gap-2.5 rounded-lg px-2 py-1.5 text-sm hover:bg-black/5 dark:hover:bg-white/5 cursor-pointer"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      <input
                        type="checkbox"
                        checked={selectedIds.includes(item.id)}
                        onChange={() => toggleNoteId(item.id)}
                        className="h-4 w-4 rounded accent-[#673AB7] shrink-0"
                      />
                      <span className="truncate">{item.title || 'Untitled Note'}</span>
                    </span>
                    <span className="text-[11px] text-[#4A4458]/80 dark:text-[#C8C0DD]/80 shrink-0">
                      {item.notebookName || 'Uncategorized'}
                    </span>
                  </label>
                ))}
              </div>
            </div>
          )}
            </>
          )}

          <div>
            <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1.5">
              Export Filename
            </label>
            <input
              type="text"
              value={filename}
              onChange={(e) => {
                const nextVal = e.target.value;
                isCustomFilenameRef.current = nextVal.trim().length > 0;
                setFilename(nextVal);
              }}
              className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2 text-sm focus:border-[#7C4DFF] focus:outline-none"
            />
          </div>

          <div className="space-y-2">
            <label className="flex items-center gap-2.5 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={includeHeader}
                onChange={(e) => setIncludeHeader(e.target.checked)}
                className="h-4 w-4 rounded accent-[#673AB7]"
              />
              <span>Include document header banner</span>
            </label>
            <label className="flex items-center gap-2.5 text-sm cursor-pointer">
              <input
                type="checkbox"
                checked={includeMetadata}
                onChange={(e) => setIncludeMetadata(e.target.checked)}
                className="h-4 w-4 rounded accent-[#673AB7]"
              />
              <span>Include note creation date, tags & folder info</span>
            </label>
          </div>

          <div className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] p-3.5 space-y-3">
            <label className="flex items-center justify-between gap-2.5 text-sm font-semibold cursor-pointer">
              <span className="flex items-center gap-2">
                <Lock className="h-4 w-4 text-[#7C4DFF]" />
                <span>Encrypt exported file (AES-256-GCM)</span>
              </span>
              <input
                type="checkbox"
                checked={encryptExport}
                onChange={(e) => {
                  setEncryptExport(e.target.checked);
                  if (!e.target.checked) setPassError(null);
                }}
                className="h-4 w-4 rounded accent-[#673AB7]"
              />
            </label>

            {encryptExport && (
              <div className="space-y-2.5 pt-1">
                <p className="text-[11px] text-[#4A4458] dark:text-[#C8C0DD]">
                  {format === 'JSON'
                    ? 'The JSON export will be encrypted with your password and can be restored in Import & Export.'
                    : `Your ${format} file will be wrapped in an AES-256-GCM encrypted .enc.json container that can be unlocked in Import & Export.`}
                </p>
                <div className="relative">
                  <input
                    type={showExportPassword ? 'text' : 'password'}
                    value={exportPassword}
                    onChange={(e) => {
                      setExportPassword(e.target.value);
                      if (passError) setPassError(null);
                    }}
                    placeholder="Export password (min. 6 chars)..."
                    className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] pl-3 pr-10 py-2 text-xs focus:border-[#7C4DFF] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowExportPassword((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[#4A4458] dark:text-[#C8C0DD]"
                    aria-label={showExportPassword ? 'Hide password' : 'Show password'}
                  >
                    {showExportPassword ? (
                      <EyeOff className="h-3.5 w-3.5" />
                    ) : (
                      <Eye className="h-3.5 w-3.5" />
                    )}
                  </button>
                </div>
                <input
                  type={showExportPassword ? 'text' : 'password'}
                  value={confirmExportPassword}
                  onChange={(e) => {
                    setConfirmExportPassword(e.target.value);
                    if (passError) setPassError(null);
                  }}
                  placeholder="Confirm export password..."
                  className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-3 py-2 text-xs focus:border-[#7C4DFF] focus:outline-none"
                />
                {passError && (
                  <div
                    role="alert"
                    className="rounded-lg border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-2.5 py-1.5 text-[11px] font-medium text-red-700 dark:text-red-300"
                  >
                    {passError}
                  </div>
                )}
              </div>
            )}
          </div>

          <div className="grid grid-cols-3 gap-2 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#EDE7F6]/60 dark:bg-[#282046]/60 p-3 text-center">
            <div>
              <div className="text-xs text-[#4A4458] dark:text-[#C8C0DD]">Notes</div>
              <div className="font-display text-base font-bold tabular-nums">{stats.count}</div>
            </div>
            <div>
              <div className="text-xs text-[#4A4458] dark:text-[#C8C0DD]">Words</div>
              <div className="font-display text-base font-bold tabular-nums">{stats.words}</div>
            </div>
            <div>
              <div className="text-xs text-[#4A4458] dark:text-[#C8C0DD]">Characters</div>
              <div className="font-display text-base font-bold tabular-nums">{stats.chars}</div>
            </div>
          </div>

          <div className="flex flex-col sm:flex-row gap-2">
            <button
              type="button"
              disabled={isExporting}
              onClick={() => handleExport(false)}
              className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#673AB7] hover:bg-[#5E35B1] disabled:opacity-50 px-4 py-3 text-sm font-semibold text-white transition-colors"
            >
              <Download className="h-4 w-4" />
              <span>{isExporting ? 'Generating Export...' : `Download (${format})`}</span>
            </button>

            {shareSupported && (
              <button
                type="button"
                disabled={isExporting}
                onClick={() => handleExport(true)}
                className="flex items-center justify-center gap-2 rounded-xl border border-[#7C4DFF] bg-[#EDE7F6] dark:bg-[#282046] px-4 py-3 text-sm font-semibold text-[#311B92] dark:text-[#EDE7F6] hover:opacity-90 disabled:opacity-50"
              >
                <Share2 className="h-4 w-4" />
                <span>Share / Save</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
