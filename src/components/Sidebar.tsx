import React from 'react';
import {
  Archive,
  Clock,
  Download,
  FileText,
  Folder,
  Lock,
  Network,
  Pin,
  Settings,
  Shield,
  Tag,
  Trash2,
  Wifi,
  X,
} from 'lucide-react';
import { useNotes } from '../context/NotesContext';
import { NavSection } from '../types/models';

interface SidebarProps {
  mobileOpen: boolean;
  onCloseMobile: () => void;
  onNavigate?: () => void;
}

export function Sidebar({ mobileOpen, onCloseMobile, onNavigate }: SidebarProps) {
  const {
    currentSection,
    selectSection,
    rawNotes,
    pinnedNotes,
    archivedNotes,
    privateNotes,
    trashNotes,
    allNotebooks,
    allTags,
    settings,
    setNotebookFilter,
    setTagFilter,
    lanStatus,
    isLanClient,
    vaultEncrypted,
    lockVaultNow,
  } = useNotes();

  const accent = settings.accentColorHex || '#7C4DFF';

  const primaryItems: {
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    count?: number;
  }[] = [
    { id: 'ALL_NOTES', label: 'All Notes', icon: FileText, count: rawNotes.length },
    { id: 'MIND_MAP', label: 'Mind Map', icon: Network },
    { id: 'NOTEBOOKS', label: 'Notebooks & Folders', icon: Folder, count: allNotebooks.length },
    { id: 'TAGS', label: 'Tags & Labels', icon: Tag, count: allTags.length },
    { id: 'PINNED', label: 'Pinned Notes', icon: Pin, count: pinnedNotes.length },
    { id: 'RECENT', label: 'Recent Notes', icon: Clock },
    { id: 'ARCHIVE', label: 'Archive', icon: Archive, count: archivedNotes.length },
    { id: 'PRIVATE_SAFE', label: 'PrivateSafe', icon: Shield, count: privateNotes.length },
    { id: 'TRASH', label: 'Trash Bin', icon: Trash2, count: trashNotes.length },
  ];

  const utilityItems: {
    id: NavSection;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badgeDot?: boolean;
  }[] = [
    {
      id: 'LAN_SHARE',
      label: 'Local Network',
      icon: Wifi,
      badgeDot: Boolean(lanStatus?.serverRunning) || isLanClient,
    },
    { id: 'IMPORT_EXPORT', label: 'Import & Export', icon: Download },
    { id: 'SETTINGS', label: 'Settings', icon: Settings },
  ];

  const handleSelect = (id: NavSection) => {
    if (id === 'ALL_NOTES') {
      setNotebookFilter(null);
      setTagFilter(null);
    }
    selectSection(id);
    onNavigate?.();
    onCloseMobile();
  };

  const navContent = (
    <div className="safe-sidebar flex h-full flex-col bg-white dark:bg-[#18132B] border-r border-[#E0D7F4] dark:border-[#362F4A] text-[#1C1833] dark:text-[#F0EBF9]">
      <div className="flex items-center justify-between px-5 py-5 border-b border-[#E0D7F4] dark:border-[#362F4A]">
        <div className="flex items-center gap-3 min-w-0">
          <img
            src="/app-icon.png"
            alt="InkPad logo"
            className="h-10 w-10 shrink-0 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#18132B] object-cover shadow-sm"
          />
          <div className="min-w-0">
            <div className="font-display text-lg font-bold tracking-tight truncate">
              InkPad
            </div>
            <div className="text-xs text-[#4A4458] dark:text-[#C8C0DD] truncate">
              Artistic & Private Workspace
            </div>
          </div>
        </div>
        <button
          type="button"
          onClick={onCloseMobile}
          className="lg:hidden rounded-lg p-2 text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="Close navigation"
        >
          <X className="h-5 w-5" />
        </button>
      </div>

      <nav className="flex-1 overflow-y-auto px-3 py-4 space-y-1" aria-label="Main navigation">
        {primaryItems.map((item) => {
          const Icon = item.icon;
          const active =
            currentSection === item.id ||
            (item.id === 'NOTEBOOKS' && currentSection === 'MANAGE_NOTEBOOKS');
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              className={`w-full flex items-center justify-between px-3 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#EDE7F6] dark:bg-[#282046] text-[#311B92] dark:text-[#EDE7F6]'
                  : 'text-[#4A4458] dark:text-[#C8C0DD] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835] hover:text-[#1C1833] dark:hover:text-[#F0EBF9]'
              }`}
            >
              <span className="flex items-center gap-3 truncate">
                <span
                  className="shrink-0"
                  style={active ? { color: accent } : undefined}
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="truncate">{item.label}</span>
              </span>
              {typeof item.count === 'number' && item.count > 0 && (
                <span className="ml-2 text-xs tabular-nums text-[#4A4458]/80 dark:text-[#C8C0DD]/80">
                  {item.count}
                </span>
              )}
            </button>
          );
        })}

        <div className="my-3 border-t border-[#E0D7F4] dark:border-[#362F4A]" />

        {utilityItems.map((item) => {
          const Icon = item.icon;
          const active = currentSection === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => handleSelect(item.id)}
              className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                active
                  ? 'bg-[#EDE7F6] dark:bg-[#282046] text-[#311B92] dark:text-[#EDE7F6]'
                  : 'text-[#4A4458] dark:text-[#C8C0DD] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835] hover:text-[#1C1833] dark:hover:text-[#F0EBF9]'
              }`}
            >
              <span
                className="shrink-0"
                style={active ? { color: accent } : undefined}
              >
                <Icon className="h-4 w-4" />
              </span>
              <span className="truncate">{item.label}</span>
              {item.badgeDot && (
                <span
                  className="ml-auto h-2 w-2 rounded-full bg-emerald-500 shrink-0"
                  aria-label="Active"
                />
              )}
            </button>
          );
        })}
      </nav>

      {!isLanClient && vaultEncrypted && (
        <div className="border-t border-[#E0D7F4] dark:border-[#362F4A] p-3">
          <button
            type="button"
            onClick={() => {
              lockVaultNow();
              onCloseMobile();
            }}
            className="w-full flex items-center gap-2.5 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2.5 text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] hover:text-[#1C1833] dark:hover:text-white hover:bg-[#EDE7F6] dark:hover:bg-[#282046] transition-colors"
          >
            <Lock className="h-4 w-4 text-[#7C4DFF] shrink-0" />
            <span>Lock Local Vault</span>
          </button>
        </div>
      )}
    </div>
  );

  return (
    <>
      <aside className="hidden lg:block w-64 shrink-0 h-screen sticky top-0">
        {navContent}
      </aside>

      {mobileOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-[2px]"
            onClick={onCloseMobile}
            aria-hidden="true"
          />
          <div className="relative z-10 w-72 max-w-[85vw] h-full shadow-xl">
            {navContent}
          </div>
        </div>
      )}
    </>
  );
}
