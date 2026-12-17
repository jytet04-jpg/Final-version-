import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  CheckSquare,
  Folder,
  Menu,
  Plus,
  Settings,
  Trash2,
  X,
} from 'lucide-react';
import { useNotes } from '../context/NotesContext';
import {
  NOTEBOOK_COLORS,
  pickNextNotebookColor,
  resolveAccentForText,
  resolveNoteCardSurface,
} from '../constants/theme';
import { DeleteNotebookAction } from '../types/models';

interface NotebooksScreenProps {
  onNotebookClick: () => void;
  onOpenDrawer: () => void;
}

export function NotebooksScreen({
  onNotebookClick,
  onOpenDrawer,
}: NotebooksScreenProps) {
  const {
    allNotebooks,
    rawNotes,
    isDarkTheme,
    settings,
    selectSection,
    setNotebookFilter,
    setTagFilter,
    setTypeFilter,
    createNotebook,
    deleteNotebook,
    deleteNotebooksWithAction,
    registerBackHandler,
  } = useNotes();

  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [newName, setNewName] = useState('');
  const [selectedColor, setSelectedColor] = useState<string>(() =>
    pickNextNotebookColor(allNotebooks.map((nb) => nb.colorHex))
  );
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedNotebookIds, setSelectedNotebookIds] = useState<number[]>([]);
  const [showBatchDeleteModal, setShowBatchDeleteModal] = useState(false);
  const [deleteAction, setDeleteAction] = useState<DeleteNotebookAction>(
    'MOVE_TO_UNCATEGORIZED'
  );
  const [targetNotebookId, setTargetNotebookId] = useState<number | null>(null);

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

  const selectedIdSet = useMemo(
    () => new Set(selectedNotebookIds),
    [selectedNotebookIds]
  );
  const allSelected =
    allNotebooks.length > 0 && allNotebooks.every((nb) => selectedIdSet.has(nb.id));

  useEffect(() => {
    const validIds = new Set(allNotebooks.map((nb) => nb.id));
    setSelectedNotebookIds((prev) => {
      const next = prev.filter((id) => validIds.has(id));
      return next.length === prev.length ? prev : next;
    });
    if (allNotebooks.length === 0) {
      setIsSelectionMode(false);
      setShowBatchDeleteModal(false);
    }
  }, [allNotebooks]);

  useEffect(() => {
    if (!isSelectionMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showBatchDeleteModal) {
          setShowBatchDeleteModal(false);
        } else {
          setIsSelectionMode(false);
          setSelectedNotebookIds([]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSelectionMode, showBatchDeleteModal]);

  useEffect(() => {
    return registerBackHandler(() => {
      if (showCreateDialog) {
        setShowCreateDialog(false);
        return true;
      }
      if (showBatchDeleteModal) {
        setShowBatchDeleteModal(false);
        return true;
      }
      if (isSelectionMode) {
        setIsSelectionMode(false);
        setSelectedNotebookIds([]);
        return true;
      }
      return false;
    });
  }, [registerBackHandler, showCreateDialog, showBatchDeleteModal, isSelectionMode]);

  const accent = settings.accentColorHex || '#7C4DFF';

  const exitSelectionMode = () => {
    setIsSelectionMode(false);
    setSelectedNotebookIds([]);
    setShowBatchDeleteModal(false);
  };

  const handleStartSelection = (notebookId: number) => {
    setIsSelectionMode(true);
    setSelectedNotebookIds((prev) =>
      prev.includes(notebookId) ? prev : [...prev, notebookId]
    );
  };

  const handleToggleSelect = (notebookId: number) => {
    setSelectedNotebookIds((prev) =>
      prev.includes(notebookId)
        ? prev.filter((id) => id !== notebookId)
        : [...prev, notebookId]
    );
  };

  const handleToggleSelectAll = () => {
    if (allSelected) {
      setSelectedNotebookIds([]);
    } else {
      setSelectedNotebookIds(allNotebooks.map((nb) => nb.id));
    }
  };

  const remainingNotebooks = useMemo(
    () => allNotebooks.filter((nb) => !selectedIdSet.has(nb.id)),
    [allNotebooks, selectedIdSet]
  );

  const selectedNotesCount = useMemo(
    () =>
      rawNotes.filter(
        (n) => n.notebookId !== null && selectedIdSet.has(n.notebookId)
      ).length,
    [rawNotes, selectedIdSet]
  );

  const openBatchDeleteModal = () => {
    if (selectedNotebookIds.length === 0) return;
    setDeleteAction('MOVE_TO_UNCATEGORIZED');
    setTargetNotebookId(remainingNotebooks[0]?.id ?? null);
    setShowBatchDeleteModal(true);
  };

  const handleConfirmBatchDelete = () => {
    if (selectedNotebookIds.length === 0) return;
    const targetNb = remainingNotebooks.find((n) => n.id === targetNotebookId);
    deleteNotebooksWithAction(
      selectedNotebookIds,
      deleteAction,
      deleteAction === 'MOVE_TO_OTHER_NOTEBOOK' ? targetNb?.id ?? null : null,
      deleteAction === 'MOVE_TO_OTHER_NOTEBOOK'
        ? targetNb?.name ?? 'Uncategorized'
        : 'Uncategorized'
    );
    exitSelectionMode();
  };

  const openCreateDialog = () => {
    setSelectedColor(pickNextNotebookColor(allNotebooks.map((nb) => nb.colorHex)));
    setShowCreateDialog(true);
  };

  const handleCreate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newName.trim()) return;
    createNotebook(newName.trim(), selectedColor);
    setNewName('');
    setSelectedColor(
      pickNextNotebookColor([...allNotebooks.map((nb) => nb.colorHex), selectedColor])
    );
    setShowCreateDialog(false);
  };

  const handlePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    notebookId: number
  ) => {
    if (isSelectionMode || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-notebook-actions]')) return;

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
      handleStartSelection(notebookId);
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
                {selectedNotebookIds.length} selected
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
                disabled={selectedNotebookIds.length === 0}
                onClick={openBatchDeleteModal}
                className="flex items-center gap-1.5 rounded-xl bg-red-600 hover:bg-red-700 disabled:opacity-45 px-3.5 py-2 text-xs sm:text-sm font-semibold text-white shadow-sm transition-colors"
              >
                <Trash2 className="h-4 w-4" />
                <span>Delete ({selectedNotebookIds.length})</span>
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
                Notebooks & Folders
              </h1>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {allNotebooks.length > 0 && (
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
                onClick={() => selectSection('MANAGE_NOTEBOOKS')}
                className="flex items-center gap-1.5 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] px-3 py-2 text-xs font-semibold hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835] whitespace-nowrap"
              >
                <Settings className="h-4 w-4" />
                <span>Manage</span>
              </button>
              <button
                type="button"
                onClick={openCreateDialog}
                style={{ backgroundColor: accent }}
                className="flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold text-white whitespace-nowrap"
              >
                <Plus className="h-4 w-4" />
                <span>New Notebook</span>
              </button>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1 overflow-y-auto p-4 sm:p-6">
        {allNotebooks.length === 0 ? (
          <div className="flex h-full min-h-[320px] flex-col items-center justify-center text-center">
            <Folder className="h-12 w-12 text-[#7C4DFF]/40 mb-3" />
            <h2 className="font-display text-base font-bold">No Notebooks Created Yet</h2>
            <p className="mt-1 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
              Group your notes into color-coded notebooks and folders.
            </p>
            <button
              type="button"
              onClick={openCreateDialog}
              style={{ backgroundColor: accent }}
              className="mt-4 flex items-center gap-1.5 rounded-xl px-4 py-2 text-sm font-semibold text-white"
            >
              <Plus className="h-4 w-4" />
              <span>Create Notebook</span>
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            {allNotebooks.map((nb) => {
              const count = rawNotes.filter((n) => n.notebookId === nb.id).length;
              const isSelected = selectedIdSet.has(nb.id);
              return (
                <div
                  key={nb.id}
                  role="button"
                  tabIndex={0}
                  aria-pressed={isSelectionMode ? isSelected : undefined}
                  onPointerDown={(e) => handlePointerDown(e, nb.id)}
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
                      handleToggleSelect(nb.id);
                      return;
                    }
                    setTagFilter(null);
                    setTypeFilter(null);
                    setNotebookFilter(nb.id);
                    onNotebookClick();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      if (isSelectionMode) {
                        handleToggleSelect(nb.id);
                      } else {
                        setTagFilter(null);
                        setTypeFilter(null);
                        setNotebookFilter(nb.id);
                        onNotebookClick();
                      }
                    }
                  }}
                  style={{
                    backgroundColor: resolveNoteCardSurface(nb.colorHex, isDarkTheme),
                    ...(isSelected ? {} : { borderColor: `${nb.colorHex}66` }),
                  }}
                  className={`flex h-36 flex-col justify-between rounded-2xl border p-5 transition-all cursor-pointer select-none ${
                    isSelected
                      ? 'border-[#7C4DFF] ring-2 ring-[#7C4DFF] shadow-md'
                      : 'border-[#E0D7F4] dark:border-[#362F4A] hover:shadow-sm'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <div
                      className="flex h-10 w-10 items-center justify-center rounded-xl"
                      style={{
                        backgroundColor: `${nb.colorHex}26`,
                        color: resolveAccentForText(nb.colorHex, isDarkTheme),
                      }}
                    >
                      <Folder className="h-5 w-5" />
                    </div>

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
                        data-notebook-actions="true"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteNotebook(nb);
                        }}
                        className="rounded-lg p-1.5 text-[#4A4458] dark:text-[#C8C0DD] hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/30"
                        aria-label={`Delete ${nb.name}`}
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )}
                  </div>

                  <div>
                    <h3 className="font-display text-base font-bold truncate">{nb.name}</h3>
                    <p className="text-xs text-[#4A4458] dark:text-[#C8C0DD] tabular-nums">
                      {count} {count === 1 ? 'note' : 'notes'}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}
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
              <h3 className="font-display text-lg font-bold">Create Notebook</h3>
              <button
                type="button"
                onClick={() => setShowCreateDialog(false)}
                className="rounded-lg p-1 hover:bg-black/5 dark:hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1">
                  Notebook Name
                </label>
                <input
                  type="text"
                  autoFocus
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder="e.g. Work & Strategy"
                  className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2 text-sm focus:border-[#7C4DFF] focus:outline-none"
                />
              </div>

              <div>
                <div className="text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-2">
                  Theme Color
                </div>
                <div className="flex flex-wrap gap-2.5">
                  {NOTEBOOK_COLORS.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setSelectedColor(hex)}
                      style={{ backgroundColor: hex }}
                      className={`h-8 w-8 rounded-full transition-transform ${
                        selectedColor.toUpperCase() === hex.toUpperCase()
                          ? 'ring-2 ring-offset-2 ring-[#7C4DFF] scale-110'
                          : ''
                      }`}
                    />
                  ))}
                </div>
              </div>
            </div>

            <div className="mt-6 flex justify-end gap-2">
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
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Batch Delete Notebooks Confirmation & Relocation Modal */}
      {showBatchDeleteModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setShowBatchDeleteModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display text-lg font-bold mb-2">
              {selectedNotebookIds.length === 1
                ? `Delete '${
                    allNotebooks.find((n) => n.id === selectedNotebookIds[0])?.name ||
                    'Notebook'
                  }'?`
                : `Delete ${selectedNotebookIds.length} Notebooks?`}
            </h3>

            {selectedNotesCount > 0 ? (
              <div className="space-y-3 text-sm">
                <p className="font-medium text-[#4A4458] dark:text-[#C8C0DD]">
                  {selectedNotebookIds.length === 1
                    ? `This notebook contains ${selectedNotesCount} note(s).`
                    : `The selected notebooks contain ${selectedNotesCount} note(s).`}{' '}
                  Where would you like to move them?
                </p>

                <label className="flex items-center gap-2.5 cursor-pointer">
                  <input
                    type="radio"
                    checked={deleteAction === 'MOVE_TO_UNCATEGORIZED'}
                    onChange={() => setDeleteAction('MOVE_TO_UNCATEGORIZED')}
                    className="accent-[#673AB7]"
                  />
                  <span>Move to &apos;Uncategorized&apos;</span>
                </label>

                {remainingNotebooks.length > 0 && (
                  <div>
                    <label className="flex items-center gap-2.5 cursor-pointer">
                      <input
                        type="radio"
                        checked={deleteAction === 'MOVE_TO_OTHER_NOTEBOOK'}
                        onChange={() => setDeleteAction('MOVE_TO_OTHER_NOTEBOOK')}
                        className="accent-[#673AB7]"
                      />
                      <span>Move to another notebook:</span>
                    </label>
                    {deleteAction === 'MOVE_TO_OTHER_NOTEBOOK' && (
                      <select
                        value={targetNotebookId ?? ''}
                        onChange={(e) => setTargetNotebookId(Number(e.target.value))}
                        className="mt-2 ml-6 w-[calc(100%-1.5rem)] rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2 text-sm"
                      >
                        {remainingNotebooks.map((nb) => (
                          <option key={nb.id} value={nb.id}>
                            {nb.name}
                          </option>
                        ))}
                      </select>
                    )}
                  </div>
                )}

                <label className="flex items-center gap-2.5 cursor-pointer text-red-600 dark:text-red-400">
                  <input
                    type="radio"
                    checked={deleteAction === 'MOVE_TO_TRASH'}
                    onChange={() => setDeleteAction('MOVE_TO_TRASH')}
                    className="accent-red-600"
                  />
                  <span>Move all {selectedNotesCount} notes to Trash</span>
                </label>
              </div>
            ) : (
              <p className="text-sm text-[#4A4458] dark:text-[#C8C0DD]">
                Are you sure you want to delete {selectedNotebookIds.length} selected
                notebook{selectedNotebookIds.length === 1 ? '' : 's'}?
              </p>
            )}

            <div className="mt-6 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowBatchDeleteModal(false)}
                className="rounded-xl px-4 py-2 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmBatchDelete}
                className="rounded-xl bg-red-600 hover:bg-red-700 px-4 py-2 text-sm font-semibold text-white"
              >
                {selectedNotebookIds.length === 1
                  ? 'Delete Notebook'
                  : `Delete ${selectedNotebookIds.length} Notebooks`}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
