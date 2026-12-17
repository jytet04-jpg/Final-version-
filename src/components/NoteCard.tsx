import React, { useMemo, useRef, useState, useEffect } from 'react';
import {
  Archive,
  Check,
  CheckSquare,
  Copy,
  Download,
  Edit3,
  History,
  Info,
  Lock,
  MoreVertical,
  Palette,
  Paperclip,
  Pin,
  Share2,
  Shield,
  Star,
  Trash2,
} from 'lucide-react';
import { ChecklistItem, Note, TimeDisplayMode } from '../types/models';
import {
  getFirstSketchSrc,
  NOTE_COLORS_LIGHT,
  NOTE_TYPE_LABELS,
  resolveAccentForText,
  resolveNoteCardSurface,
} from '../constants/theme';
import { useNotes } from '../context/NotesContext';
import { getNotePreviewText } from '../utils/noteText';
import { useResolvedAttachmentUrl } from '../utils/useResolvedAttachmentUrl';

function NoteCardSketchPreview({ src }: { src: string }) {
  const resolved = useResolvedAttachmentUrl(src, 'image/png', 'image/');
  if (!resolved) return null;
  return (
    <div className="mt-2 h-12 overflow-hidden rounded-lg border border-black/10 dark:border-white/10 bg-white">
      <img
        src={resolved}
        alt="Note sketch preview"
        className="h-full w-full object-contain"
      />
    </div>
  );
}

interface NoteCardProps {
  note: Note;
  isListView?: boolean;
  showTimeMode?: TimeDisplayMode;
  revealPrivateContent?: boolean;
  selectionMode?: boolean;
  isSelected?: boolean;
  onLongPress?: () => void;
  onToggleSelect?: () => void;
  onClick: () => void;
  onPinToggle: () => void;
  onFavoriteToggle: () => void;
  onDuplicate: () => void;
  onTogglePrivate: () => void;
  onDelete: () => void;
  onExport: () => void;
  onShare: () => void;
  onInfo: () => void;
  onChangeColor: (colorHex: string) => void;
  onViewHistory?: () => void;
  onToggleArchive?: () => void;
}

export function NoteCard({
  note,
  isListView = false,
  showTimeMode = 'SHOW_BOTH',
  revealPrivateContent = false,
  selectionMode = false,
  isSelected = false,
  onLongPress,
  onToggleSelect,
  onClick,
  onPinToggle,
  onFavoriteToggle,
  onDuplicate,
  onTogglePrivate,
  onDelete,
  onExport,
  onShare,
  onInfo,
  onChangeColor,
  onViewHistory,
  onToggleArchive,
}: NoteCardProps) {
  const { isDarkTheme, settings, allNotebooks, isPrivateSafeUnlocked } = useNotes();
  const isContentLocked = note.isPrivate && (!revealPrivateContent || !isPrivateSafeUnlocked);
  const [showMenu, setShowMenu] = useState(false);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const pointerStartRef = useRef<{ x: number; y: number; pointerType: string } | null>(null);
  const longPressTriggeredRef = useRef(false);

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== null) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
    pointerStartRef.current = null;
  };

  useEffect(() => clearLongPressTimer, []);

  useEffect(() => {
    if (!showMenu) return;
    const handleOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setShowMenu(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [showMenu]);

  const linkedNotebook = useMemo(
    () =>
      note.notebookId !== null
        ? allNotebooks.find((nb) => nb.id === note.notebookId)
        : undefined,
    [allNotebooks, note.notebookId]
  );

  const effectiveColorHex = linkedNotebook ? linkedNotebook.colorHex : note.colorHex;

  const cardBg = useMemo(
    () => resolveNoteCardSurface(effectiveColorHex, isDarkTheme),
    [effectiveColorHex, isDarkTheme]
  );

  const checklistStats = useMemo(() => {
    if (isContentLocked) return { checked: 0, total: 0 };
    try {
      const items = JSON.parse(note.checklistJson || '[]') as ChecklistItem[];
      if (!Array.isArray(items)) return { checked: 0, total: 0 };
      const checked = items.filter((i) => i.isChecked).length;
      return { checked, total: items.length };
    } catch {
      return { checked: 0, total: 0 };
    }
  }, [isContentLocked, note.checklistJson]);

  const attachmentsCount = useMemo(() => {
    if (isContentLocked) return 0;
    try {
      const items = JSON.parse(note.attachmentsJson || '[]');
      return Array.isArray(items) ? items.length : 0;
    } catch {
      return 0;
    }
  }, [isContentLocked, note.attachmentsJson]);

  const formattedTime = useMemo(() => {
    if (showTimeMode === 'HIDE') return null;
    const fmt = (ts: number) =>
      new Date(ts).toLocaleString(undefined, {
        month: 'short',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
      });
    if (showTimeMode === 'SHOW_CREATED') return `Created ${fmt(note.createdTimestamp)}`;
    if (showTimeMode === 'SHOW_EDITED') return `Edited ${fmt(note.updatedTimestamp)}`;
    return fmt(note.updatedTimestamp);
  }, [note.createdTimestamp, note.updatedTimestamp, showTimeMode]);

  const tagsList = useMemo(
    () =>
      isContentLocked
        ? []
        : note.tagsCsv
            .split(',')
            .map((t) => t.trim())
            .filter(Boolean)
            .slice(0, 3),
    [isContentLocked, note.tagsCsv]
  );

  const displayContent = isContentLocked
    ? 'Content protected inside PrivateSafe'
    : getNotePreviewText(note);

  const accent = settings.accentColorHex || '#7C4DFF';
  const folderTextColor = linkedNotebook
    ? resolveAccentForText(linkedNotebook.colorHex, isDarkTheme)
    : accent;

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!onLongPress || selectionMode || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-note-card-actions]')) return;

    clearLongPressTimer();
    longPressTriggeredRef.current = false;
    pointerStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      pointerType: e.pointerType,
    };

    longPressTimerRef.current = window.setTimeout(() => {
      longPressTimerRef.current = null;
      pointerStartRef.current = null;
      longPressTriggeredRef.current = true;
      setShowMenu(false);
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(18);
      }
      onLongPress();
    }, 480);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerStartRef.current;
    if (!start) return;
    if (Math.abs(e.clientX - start.x) > 10 || Math.abs(e.clientY - start.y) > 10) {
      clearLongPressTimer();
    }
  };

  const handleCardClick = () => {
    if (longPressTriggeredRef.current) {
      longPressTriggeredRef.current = false;
      return;
    }
    if (selectionMode && onToggleSelect) {
      onToggleSelect();
      return;
    }
    onClick();
  };

  return (
    <>
      <div
        onClick={handleCardClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={clearLongPressTimer}
        onPointerCancel={clearLongPressTimer}
        onPointerLeave={clearLongPressTimer}
        onContextMenu={(e) => {
          if (selectionMode || longPressTriggeredRef.current || pointerStartRef.current?.pointerType === 'touch') {
            e.preventDefault();
          }
        }}
        role="button"
        tabIndex={0}
        aria-pressed={selectionMode ? isSelected : undefined}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handleCardClick();
          }
        }}
        style={{
          backgroundColor: cardBg,
          ...(linkedNotebook && !isSelected
            ? { borderColor: `${linkedNotebook.colorHex}66` }
            : {}),
        }}
        className={`group relative flex flex-col justify-between rounded-2xl border p-4 text-left transition-all duration-150 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C4DFF] ${
          onLongPress ? 'select-none' : ''
        } ${
          isSelected
            ? 'border-[#7C4DFF] ring-2 ring-[#7C4DFF] shadow-md'
            : 'border-[#1C1833]/10 dark:border-white/10 hover:border-[#673AB7]/35 dark:hover:border-[#B388FF]/40 hover:shadow-sm'
        } ${isListView ? 'min-h-[124px]' : 'h-[224px]'}`}
      >
        {/* Top Metadata & Quick Actions */}
        <div>
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <div className="flex items-center gap-1.5 text-xs text-[#4A4458] dark:text-[#C8C0DD] truncate">
              {linkedNotebook && (
                <span
                  className="h-2 w-2 rounded-full shrink-0"
                  style={{ backgroundColor: linkedNotebook.colorHex }}
                  aria-hidden="true"
                />
              )}
              <span className="font-semibold truncate" style={{ color: folderTextColor }}>
                {linkedNotebook ? linkedNotebook.name : note.notebookName || 'Uncategorized'}
              </span>
              {note.type !== 'TEXT' && (
                <>
                  <span aria-hidden="true">·</span>
                  <span>{NOTE_TYPE_LABELS[note.type]}</span>
                </>
              )}
            </div>

            {selectionMode ? (
              <div
                className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full border-2 transition-colors ${
                  isSelected
                    ? 'border-[#7C4DFF] bg-[#7C4DFF] text-white'
                    : 'border-[#4A4458]/40 dark:border-[#C8C0DD]/40 bg-white/70 dark:bg-[#18132B]/70'
                }`}
                aria-hidden="true"
              >
                {isSelected && <Check className="h-3.5 w-3.5 stroke-[3]" />}
              </div>
            ) : (
            <div
              data-note-card-actions="true"
              className="flex items-center gap-0.5 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              {note.isPrivate && (
                <span
                  className="p-1 text-[#673AB7] dark:text-[#B388FF]"
                  title="PrivateSafe note"
                >
                  <Lock className="h-3.5 w-3.5" />
                </span>
              )}

              <button
                type="button"
                onClick={onFavoriteToggle}
                className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                title={note.isFavorite ? 'Remove favorite' : 'Mark favorite'}
                aria-label={note.isFavorite ? 'Remove favorite' : 'Mark favorite'}
              >
                <Star
                  className={`h-3.5 w-3.5 ${
                    note.isFavorite
                      ? 'fill-amber-400 text-amber-500'
                      : 'text-[#4A4458]/60 dark:text-[#C8C0DD]/60'
                  }`}
                />
              </button>

              <button
                type="button"
                onClick={onPinToggle}
                className="rounded-lg p-1.5 hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                title={note.isPinned ? 'Unpin note' : 'Pin note'}
                aria-label={note.isPinned ? 'Unpin note' : 'Pin note'}
              >
                <Pin
                  className={`h-3.5 w-3.5 ${
                    note.isPinned
                      ? 'fill-current'
                      : 'text-[#4A4458]/60 dark:text-[#C8C0DD]/60'
                  }`}
                  style={note.isPinned ? { color: accent } : undefined}
                />
              </button>

              <div className="relative" ref={menuRef}>
                <button
                  type="button"
                  onClick={() => setShowMenu((v) => !v)}
                  className="rounded-lg p-1.5 text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10 transition-colors"
                  aria-label="More actions"
                >
                  <MoreVertical className="h-3.5 w-3.5" />
                </button>

                {showMenu && (
                  <div className="absolute right-0 top-8 z-30 w-52 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#1E1835] py-1.5 shadow-lg text-sm text-[#1C1833] dark:text-[#F0EBF9]">
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        onClick();
                      }}
                      className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[#F3EEF9] dark:hover:bg-[#282046]"
                    >
                      <Edit3 className="h-4 w-4" />
                      <span>Open & Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        onPinToggle();
                      }}
                      className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[#F3EEF9] dark:hover:bg-[#282046]"
                    >
                      <Pin className="h-4 w-4" />
                      <span>{note.isPinned ? 'Unpin Note' : 'Pin Note'}</span>
                    </button>
                    {!linkedNotebook && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMenu(false);
                          setShowColorPicker(true);
                        }}
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[#F3EEF9] dark:hover:bg-[#282046]"
                      >
                        <Palette className="h-4 w-4" />
                        <span>Change Note Color</span>
                      </button>
                    )}
                    {!isContentLocked && (
                      <>
                        <button
                          type="button"
                          onClick={() => {
                            setShowMenu(false);
                            onDuplicate();
                          }}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[#F3EEF9] dark:hover:bg-[#282046]"
                        >
                          <Copy className="h-4 w-4" />
                          <span>Duplicate</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowMenu(false);
                            onTogglePrivate();
                          }}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[#F3EEF9] dark:hover:bg-[#282046]"
                        >
                          <Shield className="h-4 w-4" />
                          <span>
                            {note.isPrivate ? 'Remove from PrivateSafe' : 'Move to PrivateSafe'}
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowMenu(false);
                            onExport();
                          }}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[#F3EEF9] dark:hover:bg-[#282046]"
                        >
                          <Download className="h-4 w-4" />
                          <span>Export Note</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setShowMenu(false);
                            onShare();
                          }}
                          className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[#F3EEF9] dark:hover:bg-[#282046]"
                        >
                          <Share2 className="h-4 w-4" />
                          <span>Share</span>
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        onInfo();
                      }}
                      className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[#F3EEF9] dark:hover:bg-[#282046]"
                    >
                      <Info className="h-4 w-4" />
                      <span>Note Info</span>
                    </button>
                    {onViewHistory && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMenu(false);
                          onViewHistory();
                        }}
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[#F3EEF9] dark:hover:bg-[#282046]"
                      >
                        <History className="h-4 w-4" />
                        <span>Version History</span>
                      </button>
                    )}
                    {onToggleArchive && (
                      <button
                        type="button"
                        onClick={() => {
                          setShowMenu(false);
                          onToggleArchive();
                        }}
                        className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-[#F3EEF9] dark:hover:bg-[#282046]"
                      >
                        <Archive className="h-4 w-4" />
                        <span>{note.isArchived ? 'Unarchive Note' : 'Archive Note'}</span>
                      </button>
                    )}
                    <div className="my-1 border-t border-[#E0D7F4] dark:border-[#362F4A]" />
                    <button
                      type="button"
                      onClick={() => {
                        setShowMenu(false);
                        onDelete();
                      }}
                      className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                    >
                      <Trash2 className="h-4 w-4" />
                      <span>Move to Trash</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
            )}
          </div>

          <h3 className="font-display text-base font-bold text-[#1C1833] dark:text-[#F0EBF9] truncate mb-1">
            {isContentLocked ? 'Private Note (Locked)' : note.title || 'Untitled Note'}
          </h3>

          <p
            className={`text-sm text-[#4A4458] dark:text-[#C8C0DD] leading-relaxed ${
              isListView ? 'line-clamp-2' : 'line-clamp-3'
            }`}
          >
            {displayContent}
          </p>

          {(() => {
            if (isContentLocked) return null;
            const firstSketch = getFirstSketchSrc(note.sketchPath);
            if (!firstSketch) return null;
            return <NoteCardSketchPreview src={firstSketch} />;
          })()}

          {checklistStats.total > 0 && (
            <div
              className="mt-2 flex items-center gap-1.5 text-xs font-medium tabular-nums"
              style={{ color: accent }}
            >
              <CheckSquare className="h-3.5 w-3.5" />
              <span>
                {checklistStats.checked}/{checklistStats.total} done
              </span>
            </div>
          )}
        </div>

        {/* Footer: Unboxed tags & timestamp */}
        <div className="mt-3 pt-2 border-t border-black/5 dark:border-white/5 flex items-center justify-between gap-2 text-xs text-[#4A4458]/80 dark:text-[#C8C0DD]/80">
          <div className="flex items-center gap-2 truncate">
            {formattedTime && <span className="tabular-nums truncate">{formattedTime}</span>}
            {tagsList.length > 0 && (
              <>
                {formattedTime && <span aria-hidden="true">·</span>}
                <span className="truncate">
                  {tagsList.map((t) => `#${t}`).join(' ')}
                </span>
              </>
            )}
          </div>
          {attachmentsCount > 0 && (
            <span className="flex items-center gap-1 shrink-0 tabular-nums">
              <Paperclip className="h-3 w-3" />
              {attachmentsCount}
            </span>
          )}
        </div>
      </div>

      {/* Color Picker Modal */}
      {showColorPicker && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setShowColorPicker(false)}
        >
          <div
            className="w-full max-w-sm rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="font-display text-lg font-bold text-[#1C1833] dark:text-[#F0EBF9] mb-4">
              Choose Note Color
            </h4>
            <div className="grid grid-cols-5 gap-3 mb-6">
              {NOTE_COLORS_LIGHT.map((swatch) => {
                const selected = note.colorHex.toUpperCase() === swatch.hex;
                return (
                  <button
                    key={swatch.hex}
                    type="button"
                    onClick={() => {
                      onChangeColor(swatch.hex);
                      setShowColorPicker(false);
                    }}
                    title={swatch.name}
                    style={{ backgroundColor: swatch.hex }}
                    className={`h-10 w-10 rounded-full border transition-transform hover:scale-105 ${
                      selected
                        ? 'ring-2 ring-offset-2 ring-[#7C4DFF] border-[#7C4DFF]'
                        : 'border-black/15'
                    }`}
                  />
                );
              })}
            </div>
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => setShowColorPicker(false)}
                className="px-4 py-2 text-sm font-medium rounded-lg text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10"
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
