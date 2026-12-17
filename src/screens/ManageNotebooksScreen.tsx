import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Check,
  CheckSquare,
  ChevronDown,
  ChevronUp,
  Edit3,
  Folder,
  Info,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useNotes } from '../context/NotesContext';
import { DeleteNotebookAction, Notebook } from '../types/models';
import {
  NOTEBOOK_COLORS,
  pickNextNotebookColor,
  resolveAccentForText,
  resolveNoteCardSurface,
} from '../constants/theme';

interface ManageNotebooksScreenProps {
  onBack: () => void;
}

export function ManageNotebooksScreen({ onBack }: ManageNotebooksScreenProps) {
  const {
    allNotebooks,
    rawNotes,
    isDarkTheme,
    createNotebook,
    renameNotebook,
    moveNotebookUp,
    moveNotebookDown,
    deleteNotebooksWithAction,
    registerBackHandler,
  } = useNotes();

  const [showCreateDialog, setShowCreateDialog] = useState(false);
  const [editingNotebook, setEditingNotebook] = useState<Notebook | null>(null);
  const [deletingNotebooks, setDeletingNotebooks] = useState<Notebook[]>([]);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedNotebookIds, setSelectedNotebookIds] = useState<number[]>([]);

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

  // Create state
  const [createName, setCreateName] = useState('');
  const [createColor, setCreateColor] = useState<string>(() =>
    pickNextNotebookColor(allNotebooks.map((nb) => nb.colorHex))
  );

  // Edit state
  const [editName, setEditName] = useState('');
  const [editColor, setEditColor] = useState<string>(NOTEBOOK_COLORS[0]);

  // Delete state
  const [deleteAction, setDeleteAction] = useState<DeleteNotebookAction>(
    'MOVE_TO_UNCATEGORIZED'
  );
  const [targetNotebookId, setTargetNotebookId] = useState<number | null>(null);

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
    }
  }, [allNotebooks]);

  useEffect(() => {
    if (!isSelectionMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (deletingNotebooks.length > 0) {
          setDeletingNotebooks([]);
        } else {
          setIsSelectionMode(false);
          setSelectedNotebookIds([]);
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isSelectionMode, deletingNotebooks.length]);

  useEffect(() => {
    return registerBackHandler(() => {
      if (showCreateDialog) {
        setShowCreateDialog(false);
        return true;
      }
      if (editingNotebook) {
        setEditingNotebook(null);
        return true;
      }
      if (deletingNotebooks.length > 0) {
        setDeletingNotebooks([]);
        return true;
      }
      if (isSelectionMode) {
        setIsSelectionMode(false);
        setSelectedNotebookIds([]);
        return true;
      }
      return false;
    });
  }, [
    registerBackHandler,
    showCreateDialog,
    editingNotebook,
    deletingNotebooks.length,
    isSelectionMode,
  ]);

  const exitSelectionMode = () => {
    setIsSelectionMode(false);
    setSelectedNotebookIds([]);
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

  const openEdit = (nb: Notebook) => {
    setEditingNotebook(nb);
    setEditName(nb.name);
    setEditColor(nb.colorHex);
  };

  const openDelete = (targets: Notebook[]) => {
    if (targets.length === 0) return;
    setDeletingNotebooks(targets);
    setDeleteAction('MOVE_TO_UNCATEGORIZED');
    const targetIds = new Set(targets.map((t) => t.id));
    const others = allNotebooks.filter((item) => !targetIds.has(item.id));
    setTargetNotebookId(others[0]?.id ?? null);
  };

  const handlePointerDown = (
    e: React.PointerEvent<HTMLDivElement>,
    notebookId: number
  ) => {
    if (isSelectionMode || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-manage-nb-actions]')) return;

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
                onClick={() =>
                  openDelete(allNotebooks.filter((nb) => selectedIdSet.has(nb.id)))
                }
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
                onClick={onBack}
                className="rounded-xl p-2 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
                aria-label="Back"
              >
                <ArrowLeft className="h-5 w-5" />
              </button>
              <h1 className="font-display text-lg sm:text-xl font-bold truncate">
                Manage Notebooks & Folders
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
                onClick={() => {
                  setCreateColor(
                    pickNextNotebookColor(allNotebooks.map((nb) => nb.colorHex))
                  );
                  setShowCreateDialog(true);
                }}
                className="flex items-center gap-1.5 rounded-xl bg-[#673AB7] hover:bg-[#5E35B1] px-4 py-2 text-xs font-semibold text-white whitespace-nowrap shrink-0"
              >
                <Plus className="h-4 w-4" />
                <span>New Notebook</span>
              </button>
            </div>
          </div>
        )}
      </header>

      <main className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-3xl space-y-4">
          <div className="flex items-center gap-3 rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-4 text-xs text-[#4A4458] dark:text-[#C8C0DD]">
            <Info className="h-4 w-4 text-[#7C4DFF] shrink-0" />
            <span>
              Reorder, rename, or select notebooks to delete. Deleting notebooks lets you safely relocate their notes.
            </span>
          </div>

          {allNotebooks.length === 0 ? (
            <div className="rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-12 text-center text-sm text-[#4A4458] dark:text-[#C8C0DD]">
              No notebooks found. Click New Notebook to add one.
            </div>
          ) : (
            <div className="space-y-3">
              {allNotebooks.map((nb, index) => {
                const count = rawNotes.filter((n) => n.notebookId === nb.id).length;
                const isSelected = selectedIdSet.has(nb.id);
                return (
                  <div
                    key={nb.id}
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
                      }
                    }}
                    style={{
                      backgroundColor: resolveNoteCardSurface(nb.colorHex, isDarkTheme),
                      ...(isSelected ? {} : { borderColor: `${nb.colorHex}66` }),
                    }}
                    className={`flex items-center gap-3 rounded-2xl border p-3.5 transition-all select-none ${
                      isSelectionMode ? 'cursor-pointer' : ''
                    } ${
                      isSelected
                        ? 'border-[#7C4DFF] ring-2 ring-[#7C4DFF] shadow-sm'
                        : 'border-[#E0D7F4] dark:border-[#362F4A]'
                    }`}
                  >
                    {!isSelectionMode && (
                      <div
                        data-manage-nb-actions="true"
                        className="flex flex-col items-center"
                      >
                        <button
                          type="button"
                          disabled={index === 0}
                          onClick={() => moveNotebookUp(nb)}
                          className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-30"
                          title="Move Up"
                        >
                          <ChevronUp className="h-4 w-4" />
                        </button>
                        <span className="text-[11px] font-bold tabular-nums text-[#4A4458] dark:text-[#C8C0DD]">
                          #{index + 1}
                        </span>
                        <button
                          type="button"
                          disabled={index === allNotebooks.length - 1}
                          onClick={() => moveNotebookDown(nb)}
                          className="rounded p-1 hover:bg-black/5 dark:hover:bg-white/10 disabled:opacity-30"
                          title="Move Down"
                        >
                          <ChevronDown className="h-4 w-4" />
                        </button>
                      </div>
                    )}

                    <div
                      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl"
                      style={{
                        backgroundColor: `${nb.colorHex}26`,
                        color: resolveAccentForText(nb.colorHex, isDarkTheme),
                      }}
                    >
                      <Folder className="h-5 w-5" />
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="font-display text-base font-bold truncate">{nb.name}</div>
                      <div className="text-xs text-[#4A4458] dark:text-[#C8C0DD] tabular-nums">
                        {count} note(s)
                      </div>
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
                      <div data-manage-nb-actions="true" className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => openEdit(nb)}
                          className="rounded-xl p-2 text-[#673AB7] dark:text-[#D1C4E9] hover:bg-[#EDE7F6] dark:hover:bg-[#282046]"
                          title="Rename notebook"
                        >
                          <Edit3 className="h-4 w-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => openDelete([nb])}
                          className="rounded-xl p-2 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/30"
                          title="Delete notebook"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </main>

      {/* Create Notebook Modal */}
      {showCreateDialog && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setShowCreateDialog(false)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!createName.trim()) return;
              createNotebook(createName.trim(), createColor);
              setCreateName('');
              setShowCreateDialog(false);
            }}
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
            <input
              type="text"
              autoFocus
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder="Notebook Name"
              className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2 text-sm mb-4 focus:border-[#7C4DFF] focus:outline-none"
            />
            <div className="text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-2">
              Theme Color
            </div>
            <div className="flex flex-wrap gap-2.5 mb-5">
              {NOTEBOOK_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setCreateColor(hex)}
                  style={{ backgroundColor: hex }}
                  className={`h-8 w-8 rounded-full transition-transform ${
                    createColor.toUpperCase() === hex.toUpperCase()
                      ? 'ring-2 ring-offset-2 ring-[#7C4DFF] scale-110'
                      : ''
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
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Edit Notebook Modal */}
      {editingNotebook && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setEditingNotebook(null)}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!editName.trim()) return;
              renameNotebook(editingNotebook, editName.trim(), editColor);
              setEditingNotebook(null);
            }}
            className="w-full max-w-sm rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-xl"
            onClick={(e) => e.stopPropagation()}
          >
            <h3 className="font-display text-lg font-bold mb-4">Edit Notebook</h3>
            <input
              type="text"
              autoFocus
              value={editName}
              onChange={(e) => setEditName(e.target.value)}
              placeholder="Notebook Name"
              className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2 text-sm mb-4 focus:border-[#7C4DFF] focus:outline-none"
            />
            <div className="text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-2">
              Theme Color
            </div>
            <div className="flex flex-wrap gap-2.5 mb-5">
              {NOTEBOOK_COLORS.map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => setEditColor(hex)}
                  style={{ backgroundColor: hex }}
                  className={`h-8 w-8 rounded-full transition-transform ${
                    editColor.toUpperCase() === hex.toUpperCase()
                      ? 'ring-2 ring-offset-2 ring-[#7C4DFF] scale-110'
                      : ''
                  }`}
                />
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setEditingNotebook(null)}
                className="rounded-xl px-4 py-2 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/10"
              >
                Cancel
              </button>
              <button
                type="submit"
                className="rounded-xl bg-[#673AB7] hover:bg-[#5E35B1] px-4 py-2 text-sm font-semibold text-white"
              >
                Save Changes
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Notebook(s) Modal */}
      {deletingNotebooks.length > 0 && (() => {
        const deletingIdSet = new Set(deletingNotebooks.map((n) => n.id));
        const noteCount = rawNotes.filter(
          (n) => n.notebookId !== null && deletingIdSet.has(n.notebookId)
        ).length;
        const otherNotebooks = allNotebooks.filter(
          (nb) => !deletingIdSet.has(nb.id)
        );
        const isSingle = deletingNotebooks.length === 1;

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
            onClick={() => setDeletingNotebooks([])}
          >
            <div
              className="w-full max-w-md rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-xl"
              onClick={(e) => e.stopPropagation()}
            >
              <h3 className="font-display text-lg font-bold mb-2">
                {isSingle
                  ? `Delete '${deletingNotebooks[0].name}'?`
                  : `Delete ${deletingNotebooks.length} Notebooks?`}
              </h3>

              {noteCount > 0 ? (
                <div className="space-y-3 text-sm">
                  <p className="font-medium text-[#4A4458] dark:text-[#C8C0DD]">
                    {isSingle
                      ? `This notebook contains ${noteCount} note(s).`
                      : `The selected notebooks contain ${noteCount} note(s).`}{' '}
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

                  {otherNotebooks.length > 0 && (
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
                          {otherNotebooks.map((nb) => (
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
                    <span>Move all {noteCount} notes to Trash</span>
                  </label>
                </div>
              ) : (
                <p className="text-sm text-[#4A4458] dark:text-[#C8C0DD]">
                  {isSingle
                    ? 'Are you sure you want to delete this empty notebook?'
                    : `Are you sure you want to delete these ${deletingNotebooks.length} empty notebooks?`}
                </p>
              )}

              <div className="mt-6 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setDeletingNotebooks([])}
                  className="rounded-xl px-4 py-2 text-sm font-medium hover:bg-black/5 dark:hover:bg-white/10"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const targetNb = otherNotebooks.find((n) => n.id === targetNotebookId);
                    deleteNotebooksWithAction(
                      deletingNotebooks.map((n) => n.id),
                      deleteAction,
                      deleteAction === 'MOVE_TO_OTHER_NOTEBOOK'
                        ? targetNb?.id ?? null
                        : null,
                      deleteAction === 'MOVE_TO_OTHER_NOTEBOOK'
                        ? targetNb?.name ?? 'Uncategorized'
                        : 'Uncategorized'
                    );
                    setDeletingNotebooks([]);
                    exitSelectionMode();
                  }}
                  className="rounded-xl bg-red-600 hover:bg-red-700 px-4 py-2 text-sm font-semibold text-white"
                >
                  {isSingle ? 'Delete Notebook' : `Delete ${deletingNotebooks.length} Notebooks`}
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
