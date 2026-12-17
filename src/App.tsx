import React, { useCallback, useEffect, useRef, useState } from 'react';
import { X } from 'lucide-react';
import { NotesProvider, useNotes } from './context/NotesContext';
import { Note, NoteType } from './types/models';
import { isCapacitorNativePlatform } from './services/lanShareService';
import { Sidebar } from './components/Sidebar';
import { NoteInfoSheet } from './components/NoteInfoSheet';
import { ExportModal } from './components/ExportModal';
import { AllNotesScreen } from './screens/AllNotesScreen';
import { NotebooksScreen } from './screens/NotebooksScreen';
import { ManageNotebooksScreen } from './screens/ManageNotebooksScreen';
import { TagsScreen } from './screens/TagsScreen';
import { PinnedNotesScreen } from './screens/PinnedNotesScreen';
import { RecentNotesScreen } from './screens/RecentNotesScreen';
import { ArchiveScreen } from './screens/ArchiveScreen';
import { PrivateSafeScreen } from './screens/PrivateSafeScreen';
import { TrashScreen } from './screens/TrashScreen';
import { ImportExportScreen } from './screens/ImportExportScreen';
import { SettingsScreen } from './screens/SettingsScreen';
import { NoteEditorScreen } from './screens/NoteEditorScreen';
import { NoteHistoryScreen } from './screens/NoteHistoryScreen';
import { MindMapScreen } from './screens/MindMapScreen';
import { LocalNetworkScreen } from './screens/LocalNetworkScreen';
import { LanAuthGate } from './components/LanAuthGate';
import { VaultLockScreen } from './components/VaultLockScreen';

interface WindowWithInkPadBack extends Window {
  __inkpadHandleBack?: () => boolean;
}

function AppShell() {
  const {
    currentSection,
    filterState,
    rawNotes,
    archivedNotes,
    privateNotes,
    isPrivateSafeUnlocked,
    toastMessage,
    dismissToast,
    emitToast,
    selectSection,
    goBackSection,
    invokeRegisteredBackHandler,
    updateSearchQuery,
    setNotebookFilter,
    setTagFilter,
    setTypeFilter,
    lanModeReady,
    isLanClient,
    lanClientUnlocked,
    vaultMode,
    existingPlaintextCount,
    unlockVault,
    setupVaultEncryption,
    skipVaultSetup,
    settings,
  } = useNotes();

  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const [activeNoteIdForEdit, setActiveNoteIdForEdit] = useState<number | null>(null);
  const [activeNewNoteType, setActiveNewNoteType] = useState<NoteType>('TEXT');
  const [activeNewNoteNotebookId, setActiveNewNoteNotebookId] = useState<number | null>(null);
  const [activeNoteIdForHistory, setActiveNoteIdForHistory] = useState<number | null>(null);
  const [selectedNoteForInfo, setSelectedNoteForInfo] = useState<Note | null>(null);
  const [selectedNoteForExport, setSelectedNoteForExport] = useState<Note | null>(null);
  const lastRootBackAttemptRef = useRef<number>(0);

  const exportableNotes = React.useMemo(() => {
    const base = [
      ...rawNotes,
      ...archivedNotes,
      ...(isPrivateSafeUnlocked ? privateNotes : []),
    ];
    if (
      selectedNoteForExport &&
      (!selectedNoteForExport.isPrivate || isPrivateSafeUnlocked) &&
      !base.some((n) => n.id === selectedNoteForExport.id)
    ) {
      return [selectedNoteForExport, ...base];
    }
    return base;
  }, [rawNotes, archivedNotes, privateNotes, isPrivateSafeUnlocked, selectedNoteForExport]);

  // Scrub open editor/history/modal note references whenever the vault or LAN session locks
  useEffect(() => {
    const sessionLocked =
      (!isLanClient && vaultMode !== 'unlocked') ||
      (isLanClient && !lanClientUnlocked);
    if (sessionLocked) {
      setMobileDrawerOpen(false);
      setActiveNoteIdForEdit(null);
      setActiveNoteIdForHistory(null);
      setSelectedNoteForInfo(null);
      setSelectedNoteForExport(null);
    }
  }, [isLanClient, vaultMode, lanClientUnlocked]);

  // Dismiss any open info/export sheet holding a private note when PrivateSafe locks
  useEffect(() => {
    if (!isPrivateSafeUnlocked) {
      setSelectedNoteForInfo((prev) => (prev?.isPrivate ? null : prev));
      setSelectedNoteForExport((prev) => (prev?.isPrivate ? null : prev));
    }
  }, [isPrivateSafeUnlocked]);

  const openEditorForNote = (noteId: number) => {
    setActiveNoteIdForHistory(null);
    setActiveNewNoteNotebookId(null);
    setActiveNoteIdForEdit(noteId);
  };

  const openEditorForNewNote = (type: NoteType, notebookId: number | null = null) => {
    setActiveNoteIdForHistory(null);
    setActiveNewNoteType(type);
    setActiveNewNoteNotebookId(notebookId);
    setActiveNoteIdForEdit(0);
  };

  const openHistoryForNote = (noteId: number) => {
    setActiveNoteIdForHistory(noteId);
  };

  const handleInAppBack = useCallback(
    (allowExitPrompt = true): boolean => {
      if (selectedNoteForExport) {
        setSelectedNoteForExport(null);
        return true;
      }
      if (selectedNoteForInfo) {
        setSelectedNoteForInfo(null);
        return true;
      }
      if (mobileDrawerOpen) {
        setMobileDrawerOpen(false);
        return true;
      }
      if (invokeRegisteredBackHandler()) {
        return true;
      }
      if (activeNoteIdForHistory !== null) {
        setActiveNoteIdForHistory(null);
        return true;
      }
      if (activeNoteIdForEdit !== null) {
        setActiveNoteIdForEdit(null);
        return true;
      }
      if (goBackSection()) {
        return true;
      }
      if (
        currentSection === 'ALL_NOTES' &&
        (filterState.selectedNotebookId !== null ||
          filterState.selectedTag !== null ||
          filterState.selectedType !== null ||
          filterState.searchQuery.trim() !== '')
      ) {
        setNotebookFilter(null);
        setTagFilter(null);
        setTypeFilter(null);
        updateSearchQuery('');
        return true;
      }
      if (allowExitPrompt && isCapacitorNativePlatform()) {
        const now = Date.now();
        if (now - lastRootBackAttemptRef.current > 2000) {
          lastRootBackAttemptRef.current = now;
          emitToast('Press back again to exit');
          return true;
        }
      }
      return false;
    },
    [
      selectedNoteForExport,
      selectedNoteForInfo,
      mobileDrawerOpen,
      invokeRegisteredBackHandler,
      activeNoteIdForHistory,
      activeNoteIdForEdit,
      goBackSection,
      currentSection,
      filterState.selectedNotebookId,
      filterState.selectedTag,
      filterState.selectedType,
      filterState.searchQuery,
      setNotebookFilter,
      setTagFilter,
      setTypeFilter,
      updateSearchQuery,
      emitToast,
    ]
  );

  const handleInAppBackRef = useRef(handleInAppBack);
  handleInAppBackRef.current = handleInAppBack;

  useEffect(() => {
    const w = window as WindowWithInkPadBack;
    w.__inkpadHandleBack = () => handleInAppBackRef.current(true);
    return () => {
      if (w.__inkpadHandleBack) {
        delete w.__inkpadHandleBack;
      }
    };
  }, []);

  // Browser / mobile PWA back button fallback when not inside native Capacitor
  const hasNavigableState =
    Boolean(selectedNoteForExport) ||
    Boolean(selectedNoteForInfo) ||
    mobileDrawerOpen ||
    activeNoteIdForHistory !== null ||
    activeNoteIdForEdit !== null ||
    currentSection !== 'ALL_NOTES' ||
    filterState.selectedNotebookId !== null ||
    filterState.selectedTag !== null ||
    filterState.selectedType !== null;

  useEffect(() => {
    if (isCapacitorNativePlatform()) return;
    if (hasNavigableState) {
      const state = window.history.state as { __inkpadNav?: boolean } | null;
      if (!state?.__inkpadNav) {
        window.history.pushState({ __inkpadNav: true }, '');
      }
    }
  }, [hasNavigableState]);

  useEffect(() => {
    if (isCapacitorNativePlatform()) return;
    const onPopState = () => {
      const handled = handleInAppBackRef.current(false);
      if (handled) {
        window.history.pushState({ __inkpadNav: true }, '');
      }
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const renderMainContent = () => {
    if (activeNoteIdForHistory !== null) {
      return (
        <NoteHistoryScreen
          noteId={activeNoteIdForHistory}
          onBack={() => setActiveNoteIdForHistory(null)}
          onVersionRestored={(restored) => {
            setActiveNoteIdForHistory(null);
            setActiveNoteIdForEdit(restored.id);
          }}
        />
      );
    }

    if (activeNoteIdForEdit !== null) {
      return (
        <NoteEditorScreen
          noteId={activeNoteIdForEdit}
          initialType={activeNewNoteType}
          initialNotebookId={activeNewNoteNotebookId}
          onBack={() => setActiveNoteIdForEdit(null)}
          onOpenHistory={(savedNoteId) => {
            setActiveNoteIdForEdit(savedNoteId);
            setActiveNoteIdForHistory(savedNoteId);
          }}
          onOpenInfo={(note) => setSelectedNoteForInfo(note)}
          onExportNote={(note) => setSelectedNoteForExport(note)}
        />
      );
    }

    const commonProps = {
      onNoteClick: openEditorForNote,
      onOpenDrawer: () => setMobileDrawerOpen(true),
      onOpenInfo: (note: Note) => setSelectedNoteForInfo(note),
      onExportNote: (note: Note) => setSelectedNoteForExport(note),
      onViewHistory: openHistoryForNote,
    };

    switch (currentSection) {
      case 'ALL_NOTES':
        return (
          <AllNotesScreen
            {...commonProps}
            onCreateNote={(t) => openEditorForNewNote(t, filterState.selectedNotebookId)}
          />
        );
      case 'MIND_MAP':
        return (
          <MindMapScreen
            onNoteClick={openEditorForNote}
            onCreateNote={openEditorForNewNote}
            onOpenDrawer={() => setMobileDrawerOpen(true)}
          />
        );
      case 'NOTEBOOKS':
        return (
          <NotebooksScreen
            onOpenDrawer={() => setMobileDrawerOpen(true)}
            onNotebookClick={() => selectSection('ALL_NOTES')}
          />
        );
      case 'MANAGE_NOTEBOOKS':
        return (
          <ManageNotebooksScreen
            onBack={() => selectSection('NOTEBOOKS')}
          />
        );
      case 'TAGS':
        return (
          <TagsScreen
            onOpenDrawer={() => setMobileDrawerOpen(true)}
            onTagClick={() => selectSection('ALL_NOTES')}
          />
        );
      case 'PINNED':
        return <PinnedNotesScreen {...commonProps} />;
      case 'RECENT':
        return <RecentNotesScreen {...commonProps} />;
      case 'ARCHIVE':
        return <ArchiveScreen {...commonProps} />;
      case 'PRIVATE_SAFE':
        return <PrivateSafeScreen {...commonProps} />;
      case 'TRASH':
        return <TrashScreen onOpenDrawer={() => setMobileDrawerOpen(true)} />;
      case 'IMPORT_EXPORT':
        return <ImportExportScreen onOpenDrawer={() => setMobileDrawerOpen(true)} />;
      case 'SETTINGS':
        return <SettingsScreen onOpenDrawer={() => setMobileDrawerOpen(true)} />;
      case 'LAN_SHARE':
        return <LocalNetworkScreen onOpenDrawer={() => setMobileDrawerOpen(true)} />;
      default:
        return (
          <AllNotesScreen
            {...commonProps}
            onCreateNote={openEditorForNewNote}
          />
        );
    }
  };

  if (!lanModeReady) {
    return (
      <div className="flex h-screen h-dvh items-center justify-center bg-[#F8F6FC] dark:bg-[#0F0C1B] text-[#1C1833] dark:text-[#F0EBF9]">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#7C4DFF] border-t-transparent" />
      </div>
    );
  }

  if (isLanClient && !lanClientUnlocked) {
    return <LanAuthGate />;
  }

  if (!isLanClient && vaultMode === 'checking') {
    return (
      <div className="flex h-screen h-dvh items-center justify-center bg-[#F8F6FC] dark:bg-[#0F0C1B] text-[#1C1833] dark:text-[#F0EBF9]">
        <div className="h-8 w-8 animate-spin rounded-full border-2 border-[#7C4DFF] border-t-transparent" />
      </div>
    );
  }

  if (!isLanClient && (vaultMode === 'locked' || vaultMode === 'setup')) {
    return (
      <VaultLockScreen
        mode={vaultMode === 'locked' ? 'unlock' : 'setup'}
        existingPlaintextCount={existingPlaintextCount}
        accentColor={settings.accentColorHex || '#7C4DFF'}
        onUnlock={unlockVault}
        onSetup={setupVaultEncryption}
        onSkipSetup={skipVaultSetup}
      />
    );
  }

  return (
    <div className="app-safe-shell flex h-screen h-dvh w-full overflow-hidden bg-[#F8F6FC] dark:bg-[#0F0C1B] text-[#1C1833] dark:text-[#F0EBF9]">
      <Sidebar
        mobileOpen={mobileDrawerOpen}
        onCloseMobile={() => setMobileDrawerOpen(false)}
        onNavigate={() => {
          setActiveNoteIdForEdit(null);
          setActiveNoteIdForHistory(null);
        }}
      />

      <div className="flex-1 min-w-0 flex flex-col overflow-hidden">
        {renderMainContent()}
      </div>

      {selectedNoteForInfo && (
        <NoteInfoSheet
          note={selectedNoteForInfo}
          onDismiss={() => setSelectedNoteForInfo(null)}
        />
      )}

      {selectedNoteForExport && (
        <ExportModal
          note={selectedNoteForExport}
          allNotes={exportableNotes}
          onDismiss={() => setSelectedNoteForExport(null)}
        />
      )}

      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          className="safe-pos-toast fixed z-50 flex items-center gap-3 rounded-xl border border-[#362F4A] bg-[#1C1833] dark:bg-[#282046] px-4 py-3 text-sm font-medium text-white shadow-lg"
        >
          <span>{toastMessage}</span>
          <button
            type="button"
            onClick={dismissToast}
            className="rounded p-0.5 hover:bg-white/10"
            aria-label="Dismiss notification"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
    </div>
  );
}

export default function App() {
  return (
    <NotesProvider>
      <AppShell />
    </NotesProvider>
  );
}
