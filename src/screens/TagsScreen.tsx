import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, CheckSquare, Menu, Plus, Tag as TagIcon, Trash2, X } from 'lucide-react';
import { useNotes } from '../context/NotesContext';
import { TAG_COLORS } from '../constants/theme';

interface TagsScreenProps {
  onTagClick: () => void;
  onOpenDrawer: () => void;
}

export function TagsScreen({ onTagClick, onOpenDrawer }: TagsScreenProps) {
  const {
    allTags,
    rawNotes,
    settings,
    setTagFilter,
    setNotebookFilter,
    setTypeFilter,
    createTag,
    deleteTag,
    deleteTags,
    registerBackHandler,
  } = useNotes();
  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [tagName, setTagName] = useState('');
  const [tagColor, setTagColor] = useState<string>(TAG_COLORS[0]);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedTagIds, setSelectedTagIds] = useState<number[]>([]);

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

  const selectedIdSet = useMemo(() => new Set(selectedTagIds), [selectedTagIds]);
  const allSelected =
    allTags.length > 0 && allTags.every((t) => selectedIdSet.has(t.id));

  useEffect(() => {
    const validIds = new Set(allTags.map((t) => t.id));
    setSelectedTagIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
    if (allTags.length === 0) {
      setIsSelectionMode(false);
    }
  }, [allTags]);

  useEffect(() => {
    if (!isSelectionMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setIsSelectionMode(false);
        setSelectedTagIds([]);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSelectionMode]);

  useEffect(() => {
    return registerBackHandler(() => {
      if (showCreateDialog) {
        setShowCreateDialog(false);
        return true;
      }
      if (isSelectionMode) {
        setIsSelectionMode(false);
        setSelectedTagIds([]);
        return true;
      }
      return false;
    });
  }, [registerBackHandler, showCreateDialog, isSelectionMode]);

  const accent = settings.accentColorHex || '#7C4DFF';

  const exitSelectionMode = () => {
    setIsSelectionMode(false);
    setSelectedTagIds([]);
  };

  const handleStartSelection = (tagId: number) => {
    setIsSelectionMode(true);
    setSelectedTagIds((prev) => (prev.includes(tagId) ? prev : [...prev, tagId]));
  };

  const handleToggleSelect = (tagId: number) => {
    setSelectedTagIds((prev) =>
      prev.includes(tagId) ? prev.filter((id) => id !== tagId) : [...prev, tagId]
    );
  };

  const handleToggleSelectAll = () => {
    if (allSelected) {
      setSelectedTagIds([]);
    } else {
      setSelectedTagIds(allTags.map((t) => t.id));
    }
  };

  const handleDeleteSelected = () => {
    if (selectedTagIds.length === 0) return;
    deleteTags(selectedTagIds);
    exitSelectionMode();
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!tagName.trim()) return;
    createTag(tagName.trim(), tagColor);
    setTagName('');
    setShowCreateDialog(false);
  };

  const handlePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    tagId: number
  ) => {
    if (isSelectionMode || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-tag-actions]')) return;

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
      if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
        navigator.vibrate(18);
      }
      handleStartSelection(tagId);
    }, 480);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const start = pointerStartRef.current;
    if (!start) return;
    if (Math.abs(e.clientX - start.x) > 10 || Math.abs(e.clientY - start.y) > 10) {
      clearLongPressTimer();
    }
  };

  return (
    <div className="flex h-full flex-col">
      <header className="sticky top-0 z-20 border-b border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-4 sm:px-6 py-3.5 sm:py-4">
        {isSelectionMode ? (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 sm:gap-3">
              <button
                type="button"
                onClick={exitSelectionMode}
                className="rounded-xl p-2 hover:bg-black/5 dark:hover:bg-white/10"
                aria-label="Cancel selection"
              >
                <X className="h-5 w-5" />
              </button>
              <span className="font-display text-sm sm:text-base font-bold tabular-nums">
                {selectedTagIds.length} selected
              </span>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleToggleSelectAll}
                className="flex items-center gap-1.5 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-3 py-2 text-xs sm:text-sm font-semibold hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]"
              >
                <CheckSquare className="h-4 w-4 text-[#7C4DFF]" />
                <span>{allSelected ? 'Clear' : 'Select All'}</span>
              </button>
              <button
                type="button"
                disabled={selectedTagIds.length === 0}
                onClick={handleDeleteSelected}
                className="flex items-center gap-1.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-45 px-3.5 py-2 text-xs sm:text-sm font-semibold text-white shadow-sm transition-colors"
              >
                <Trash2 className="h-4 w-4" />
                <span>Delete ({selectedTagIds.length})</span>
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <button
                type="button"
                onClick={onOpenDrawer}
                className="lg:hidden rounded-xl p-2 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                aria-label="Open menu"
              >
                <Menu className="h-5 w-5" />
              </button>
              <h1 className="font-display text-lg sm:text-xl font-bold truncate">
                Tags & Labels
              </h1>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {allTags.length > 0 && (
                <button
                  type="button"
                  onClick={() => setIsSelectionMode(true)}
                  className="flex items-center gap-1.5 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] px-3 py-2 text-xs font-semibold hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835] whitespace-nowrap"
                >
                  <CheckSquare className="h-4 w-4 text-[#7C4DFF]" />
                  <span>Select</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowCreateDialog(true)}
                style={{ backgroundColor: accent }}
                className="flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>New Tag</span>
              </button>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-3xl">
          {allTags.length === 0 ? (
            <div className="flex min-h-[320px] flex-col items-center justify-center text-center">
              <TagIcon className="h-12 w-12 text-[#7C4DFF]/40 mb-3" />
              <h2 className="font-display text-base font-bold">No Tags Created Yet</h2>
              <p className="mt-1 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
                Create tags to organize notes across multiple notebooks.
              </p>
              <button
                type="button"
                onClick={() => setShowCreateDialog(true)}
                style={{ backgroundColor: accent }}
                className="mt-4 flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold text-white"
              >
                <Plus className="h-4 w-4" />
                <span>Add Tag</span>
              </button>
            </div>
          ) : (
            <div className="space-y-2.5">
              {allTags.map((tag) => {
                const count = rawNotes.filter((n) =>
                  n.tagsCsv
                    .split(',')
                    .map((t) => t.trim().toLowerCase())
                    .includes(tag.name.toLowerCase())
                ).length;
                const isSelected = selectedIdSet.has(tag.id);

                return (
                  <div
                    key={tag.id}
                    role="button"
                    tabIndex={0}
                    aria-pressed={isSelectionMode ? isSelected : undefined}
                    onPointerDown={(e) => handlePointerDown(e, tag.id)}
                    onPointerMove={handlePointerMove}
                    onPointerUp={clearLongPressTimer}
                    onPointerCancel={clearLongPressTimer}
                    onPointerLeave={clearLongPressTimer}
                    onContextMenu={(e) => {
                      if (
                        isSelectionMode ||
                        longPressTriggeredRef.current ||
                        pointerStartRef.current?.pointerType === 'touch'
                      ) {
                        e.preventDefault();
                      }
                    }}
                    onClick={() => {
                      if (longPressTriggeredRef.current) {
                        longPressTriggeredRef.current = false;
                        return;
                      }
                      if (isSelectionMode) {
                        handleToggleSelect(tag.id);
                        return;
                      }
                      setNotebookFilter(null);
                      setTypeFilter(null);
                      setTagFilter(tag.name);
                      onTagClick();
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        if (isSelectionMode) {
                          handleToggleSelect(tag.id);
                        } else {
                          setNotebookFilter(null);
                          setTypeFilter(null);
                          setTagFilter(tag.name);
                          onTagClick();
                        }
                      }
                    }}
                    className={`flex items-center justify-between rounded-2xl border bg-white dark:bg-[#18132B] px-4 py-3.5 transition-all cursor-pointer select-none ${
                      isSelected
                        ? 'border-[#7C4DFF] ring-2 ring-[#7C4DFF] shadow-sm'
                        : 'border-[#E0D7F4] dark:border-[#362F4A] hover:border-[#7C4DFF]/50'
                    }`}
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <span
                        className="h-4 w-4 rounded-md shrink-0"
                        style={{ backgroundColor: tag.colorHex }}
                      />
                      <span className="font-display text-base font-bold truncate">
                        #{tag.name}
                      </span>
                    </div>

                    <div className="flex items-center gap-3 shrink-0">
                      <span className="text-sm text-[#4A4458] dark:text-[#C8C0DD] tabular-nums">
                        {count} {count === 1 ? 'note' : 'notes'}
                      </span>
                      {isSelectionMode ? (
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
                        <button
                          type="button"
                          data-tag-actions="true"
                          onClick={(e) => {
                            e.stopPropagation();
                            deleteTag(tag.id);
                          }}
                          className="rounded-lg p-1.5 text-[#4A4458] dark:text-[#C8C0DD] hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                          aria-label={`Delete tag ${tag.name}`}
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {showCreateDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setShowCreateDialog(false)}
        >
          <form
            onSubmit={handleCreate}
            className="w-full max-w-sm rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <h3 className="font-display text-lg font-bold">Create Tag</h3>
              <button
                type="button"
                onClick={() => setShowCreateDialog(false)}
                className="rounded-lg p-1 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <input
              type="text"
              autoFocus
              value={tagName}
              onChange={(e) => setTagName(e.target.value)}
              placeholder="Tag Name"
              className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2 text-sm mb-4 focus:border-[#7C4DFF] focus:outline-none"
            />
            <div className="text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-2">
              Tag Color
            </div>
            <div className="flex gap-2.5 mb-5">
              {TAG_COLORS.slice(0, 5).map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setTagColor(hex)}
                  style={{ backgroundColor: hex }}
                  className={`h-8 w-8 rounded-full ${
                    tagColor === hex ? 'ring-2 ring-offset-2 ring-[#7C4DFF]' : ''
                  }`}
                />
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowCreateDialog(false)}
                className="rounded-xl px-4 py-2 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#673AB7] hover:bg-[#5E35B1] px-4 py-2 text-sm font-semibold text-white"
              >
                Add Tag
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
