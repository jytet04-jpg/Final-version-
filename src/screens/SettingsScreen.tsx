import React, { useState } from 'react';
import {
  Check,
  Eye,
  EyeOff,
  KeyRound,
  Lock,
  Menu,
  Palette,
  Settings,
  ShieldCheck,
  Sliders,
  Type,
  X,
} from 'lucide-react';
import { useNotes } from '../context/NotesContext';
import {
  ACCENT_SWATCHES,
  AVAILABLE_FONTS,
  NOTE_COLORS_LIGHT,
} from '../constants/theme';
import {
  EditorMode,
  NoteColorMode,
  NoteViewMode,
  ThemeMode,
  TimeDisplayMode,
} from '../types/models';
import { PrivateSafeAuthDialog } from '../components/PrivateSafeAuthDialog';

interface SettingsScreenProps {
  onOpenDrawer: () => void;
}

export function SettingsScreen({ onOpenDrawer }: SettingsScreenProps) {
  const {
    settings,
    updateSettings,
    setPrivateSafePasscode,
    verifyPrivateSafePasscode,
    vaultEncrypted,
    isLanClient,
    changeVaultPassword,
    lockVaultNow,
    emitToast,
  } = useNotes();
  const [passcodeDialogStep, setPasscodeDialogStep] = useState<'verify' | 'set' | null>(null);
  const [showVaultPasswordModal, setShowVaultPasswordModal] = useState(false);
  const [currentVaultPass, setCurrentVaultPass] = useState('');
  const [newVaultPass, setNewVaultPass] = useState('');
  const [confirmVaultPass, setConfirmVaultPass] = useState('');
  const [showVaultPassInput, setShowVaultPassInput] = useState(false);
  const [vaultBusy, setVaultBusy] = useState(false);
  const [vaultError, setVaultError] = useState<string | null>(null);

  const openVaultPasswordModal = () => {
    setCurrentVaultPass('');
    setNewVaultPass('');
    setConfirmVaultPass('');
    setShowVaultPassInput(false);
    setVaultError(null);
    setShowVaultPasswordModal(true);
  };

  const handleVaultPasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (vaultEncrypted && !currentVaultPass) {
      setVaultError('Please enter your current master password.');
      return;
    }
    if (newVaultPass.length < 6) {
      setVaultError('New master password must be at least 6 characters.');
      return;
    }
    if (newVaultPass !== confirmVaultPass) {
      setVaultError('Passwords do not match.');
      return;
    }
    setVaultBusy(true);
    setVaultError(null);
    try {
      await changeVaultPassword(currentVaultPass, newVaultPass);
      setShowVaultPasswordModal(false);
    } catch (err) {
      setVaultError(err instanceof Error ? err.message : 'Unable to update master password.');
    } finally {
      setVaultBusy(false);
    }
  };

  const patchSettings = (partial: Partial<typeof settings>) => {
    updateSettings({ ...settings, ...partial });
  };

  const themeOptions: { value: ThemeMode; label: string }[] = [
    { value: 'LIGHT', label: 'Light' },
    { value: 'DARK', label: 'Dark' },
    { value: 'SYSTEM', label: 'System' },
  ];

  const colorModeOptions: { value: NoteColorMode; label: string }[] = [
    { value: 'RANDOM', label: 'Random Pastel' },
    { value: 'THEME', label: 'Match Theme' },
    { value: 'CHOOSE_COLOR', label: 'Custom Color' },
  ];

  const timeOptions: { value: TimeDisplayMode; label: string }[] = [
    { value: 'SHOW_CREATED', label: 'Created Date' },
    { value: 'SHOW_EDITED', label: 'Edited Date' },
    { value: 'SHOW_BOTH', label: 'Both Dates' },
    { value: 'HIDE', label: 'Hide Timestamps' },
  ];

  const viewOptions: { value: NoteViewMode; label: string }[] = [
    { value: 'GRID', label: 'Grid Cards' },
    { value: 'LIST', label: 'List Rows' },
  ];

  const editorOptions: { value: EditorMode; label: string }[] = [
    { value: 'BASIC', label: 'Basic Toolbar' },
    { value: 'ADVANCED', label: 'Advanced Toolbar' },
  ];

  return (
    <div className="flex h-full flex-col">
      <header className="flex items-center gap-3 border-b border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-4 sm:px-6 py-4">
        <button
          type="button"
          onClick={onOpenDrawer}
          className="lg:hidden rounded-xl p-2 hover:bg-black/5 dark:hover:bg-white/10"
          aria-label="Open menu"
        >
          <Menu className="h-5 w-5" />
        </button>
        <div className="flex items-center gap-2">
          <Settings className="h-5 w-5 text-[#7C4DFF]" />
          <h1 className="font-display text-xl font-bold">Settings</h1>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-3xl space-y-5">
          {/* Appearance & Theme */}
          <section className="rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 space-y-5">
            <div className="flex items-center gap-2.5">
              <Palette className="h-5 w-5 text-[#7C4DFF]" />
              <h2 className="font-display text-base font-bold">Appearance & Theme</h2>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-2">
                App Theme Mode
              </label>
              <div className="grid grid-cols-3 gap-2">
                {themeOptions.map((opt) => {
                  const active = settings.themeMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => patchSettings({ themeMode: opt.value })}
                      className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-[#7C4DFF] bg-[#EDE7F6] dark:bg-[#282046] text-[#311B92] dark:text-[#EDE7F6]'
                          : 'border-[#E0D7F4] dark:border-[#362F4A] text-[#4A4458] dark:text-[#C8C0DD] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-2">
                Accent Color
              </label>
              <div className="flex flex-wrap gap-2.5">
                {ACCENT_SWATCHES.map((swatch) => {
                  const selected =
                    settings.accentColorHex.toUpperCase() === swatch.hex.toUpperCase();
                  return (
                    <button
                      key={swatch.hex}
                      type="button"
                      onClick={() => patchSettings({ accentColorHex: swatch.hex })}
                      title={swatch.name}
                      style={{ backgroundColor: swatch.hex }}
                      className={`flex h-9 w-9 items-center justify-center rounded-full border-2 transition-transform ${
                        selected
                          ? 'scale-110 border-[#1C1833] dark:border-white'
                          : 'border-transparent hover:scale-105'
                      }`}
                      aria-label={swatch.name}
                    >
                      {selected && <Check className="h-4 w-4 text-white" />}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-2">
                Default New Note Color
              </label>
              <div className="grid grid-cols-3 gap-2">
                {colorModeOptions.map((opt) => {
                  const active = settings.defaultNoteColorMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => patchSettings({ defaultNoteColorMode: opt.value })}
                      className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-[#7C4DFF] bg-[#EDE7F6] dark:bg-[#282046] text-[#311B92] dark:text-[#EDE7F6]'
                          : 'border-[#E0D7F4] dark:border-[#362F4A] text-[#4A4458] dark:text-[#C8C0DD] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {settings.defaultNoteColorMode === 'CHOOSE_COLOR' && (
                <div className="mt-3 flex flex-wrap gap-2">
                  {NOTE_COLORS_LIGHT.map((swatch) => {
                    const selected =
                      settings.chosenDefaultColorHex.toUpperCase() === swatch.hex.toUpperCase();
                    return (
                      <button
                        key={swatch.hex}
                        type="button"
                        onClick={() => patchSettings({ chosenDefaultColorHex: swatch.hex })}
                        title={swatch.name}
                        style={{ backgroundColor: swatch.hex }}
                        className={`flex h-8 w-8 items-center justify-center rounded-full border ${
                          selected
                            ? 'ring-2 ring-[#7C4DFF] border-[#7C4DFF]'
                            : 'border-[#D1C4E9]'
                        }`}
                        aria-label={swatch.name}
                      >
                        {selected && <Check className="h-3.5 w-3.5 text-[#1C1833]" />}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>
          </section>

          {/* Note Display & Layout */}
          <section className="rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 space-y-5">
            <div className="flex items-center gap-2.5">
              <Sliders className="h-5 w-5 text-[#7C4DFF]" />
              <h2 className="font-display text-base font-bold">Note Display & Layout</h2>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-2">
                Card Timestamp Display
              </label>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {timeOptions.map((opt) => {
                  const active = settings.timeDisplayMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => patchSettings({ timeDisplayMode: opt.value })}
                      className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-[#7C4DFF] bg-[#EDE7F6] dark:bg-[#282046] text-[#311B92] dark:text-[#EDE7F6]'
                          : 'border-[#E0D7F4] dark:border-[#362F4A] text-[#4A4458] dark:text-[#C8C0DD] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-2">
                Default View Mode
              </label>
              <div className="grid grid-cols-2 gap-2">
                {viewOptions.map((opt) => {
                  const active = settings.defaultNoteViewMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => patchSettings({ defaultNoteViewMode: opt.value })}
                      className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-[#7C4DFF] bg-[#EDE7F6] dark:bg-[#282046] text-[#311B92] dark:text-[#EDE7F6]'
                          : 'border-[#E0D7F4] dark:border-[#362F4A] text-[#4A4458] dark:text-[#C8C0DD] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </section>

          {/* Typography & Editor Defaults */}
          <section className="rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 space-y-5">
            <div className="flex items-center gap-2.5">
              <Type className="h-5 w-5 text-[#7C4DFF]" />
              <h2 className="font-display text-base font-bold">
                Typography & Editor Defaults
              </h2>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-2">
                Default Formatting Toolbar
              </label>
              <div className="grid grid-cols-2 gap-2">
                {editorOptions.map((opt) => {
                  const active = settings.defaultEditorMode === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => patchSettings({ defaultEditorMode: opt.value })}
                      className={`rounded-xl border px-3 py-2 text-xs font-semibold transition-colors ${
                        active
                          ? 'border-[#7C4DFF] bg-[#EDE7F6] dark:bg-[#282046] text-[#311B92] dark:text-[#EDE7F6]'
                          : 'border-[#E0D7F4] dark:border-[#362F4A] text-[#4A4458] dark:text-[#C8C0DD] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1.5">
                  Default Editor Font
                </label>
                <select
                  value={settings.editorFontFamily}
                  onChange={(e) => patchSettings({ editorFontFamily: e.target.value })}
                  className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2 text-sm focus:border-[#7C4DFF] focus:outline-none"
                >
                  {AVAILABLE_FONTS.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label className="text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD]">
                    Default Font Size
                  </label>
                  <span className="text-xs font-bold tabular-nums text-[#7C4DFF]">
                    {settings.editorFontSizeSp} sp
                  </span>
                </div>
                <input
                  type="range"
                  min={12}
                  max={28}
                  value={settings.editorFontSizeSp}
                  onChange={(e) =>
                    patchSettings({ editorFontSizeSp: Number(e.target.value) })
                  }
                  className="w-full accent-[#7C4DFF]"
                />
              </div>
            </div>

            <label className="flex items-center justify-between gap-3 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] px-4 py-3 cursor-pointer">
              <div>
                <div className="text-sm font-semibold">Spell Check in Editor</div>
                <div className="text-xs text-[#4A4458] dark:text-[#C8C0DD]">
                  Enable native browser spellcheck while writing notes
                </div>
              </div>
              <input
                type="checkbox"
                checked={settings.spellCheckEnabled}
                onChange={(e) => patchSettings({ spellCheckEnabled: e.target.checked })}
                className="h-4 w-4 rounded accent-[#7C4DFF]"
              />
            </label>
          </section>

          {/* Security & PrivateSafe */}
          <section className="rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 space-y-4">
            <div className="flex items-center gap-2.5">
              <Lock className="h-5 w-5 text-[#7C4DFF]" />
              <h2 className="font-display text-base font-bold">Security & PrivateSafe</h2>
            </div>

            {!isLanClient && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] p-4">
                <div>
                  <div className="text-sm font-semibold">Local Vault Encryption (AES-256-GCM)</div>
                  <div className="text-xs text-[#4A4458] dark:text-[#C8C0DD]">
                    {vaultEncrypted
                      ? 'Active — all notes, notebooks, and history are encrypted on this device'
                      : 'Off — notes are stored unencrypted locally'}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2 shrink-0">
                  {vaultEncrypted && (
                    <button
                      type="button"
                      onClick={lockVaultNow}
                      className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2 text-xs font-semibold text-[#1C1833] dark:text-[#F0EBF9] hover:opacity-90"
                    >
                      Lock Now
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={openVaultPasswordModal}
                    className="rounded-xl border border-[#7C4DFF] bg-[#EDE7F6] dark:bg-[#282046] px-4 py-2 text-xs font-semibold text-[#311B92] dark:text-[#EDE7F6] hover:opacity-90"
                  >
                    {vaultEncrypted ? 'Change Master Password' : 'Enable Local Encryption'}
                  </button>
                </div>
              </div>
            )}

            {!isLanClient && vaultEncrypted && (
              <div>
                <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1.5">
                  Auto-Lock Local Vault After Inactivity
                </label>
                <select
                  value={settings.vaultAutoLockMinutes ?? 15}
                  onChange={(e) =>
                    patchSettings({ vaultAutoLockMinutes: Number(e.target.value) })
                  }
                  className="w-full sm:w-56 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2 text-sm focus:border-[#7C4DFF] focus:outline-none"
                >
                  <option value={0}>Off (Manual lock only)</option>
                  <option value={1}>1 minute</option>
                  <option value={5}>5 minutes</option>
                  <option value={15}>15 minutes</option>
                  <option value={30}>30 minutes</option>
                  <option value={60}>60 minutes</option>
                </select>
              </div>
            )}

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] p-4">
              <div>
                <div className="text-sm font-semibold">Vault PIN Passcode</div>
                <div className="text-xs text-[#4A4458] dark:text-[#C8C0DD]">
                  {settings.privateSafePasscode
                    ? 'Configured (4–6 digit local PIN active)'
                    : isLanClient
                    ? 'Must be configured on the host device'
                    : 'Not configured yet'}
                </div>
              </div>
              <button
                type="button"
                disabled={isLanClient && !settings.privateSafePasscode}
                onClick={() => {
                  if (isLanClient && !settings.privateSafePasscode) {
                    emitToast('PrivateSafe passcode must be set on the host device');
                    return;
                  }
                  setPasscodeDialogStep(settings.privateSafePasscode ? 'verify' : 'set');
                }}
                className="rounded-xl border border-[#7C4DFF] bg-[#EDE7F6] dark:bg-[#282046] px-4 py-2 text-xs font-semibold text-[#311B92] dark:text-[#EDE7F6] hover:opacity-90 disabled:opacity-50"
              >
                {settings.privateSafePasscode
                  ? 'Change Passcode'
                  : isLanClient
                  ? 'Set PIN on Host'
                  : 'Set Passcode'}
              </button>
            </div>

            <div>
              <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1.5">
                Auto-Lock PrivateSafe After Inactivity
              </label>
              <select
                value={settings.autoLockMinutes}
                onChange={(e) =>
                  patchSettings({ autoLockMinutes: Number(e.target.value) })
                }
                className="w-full sm:w-56 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3 py-2 text-sm focus:border-[#7C4DFF] focus:outline-none"
              >
                <option value={1}>1 minute</option>
                <option value={2}>2 minutes</option>
                <option value={5}>5 minutes</option>
                <option value={15}>15 minutes</option>
                <option value={30}>30 minutes</option>
              </select>
            </div>
          </section>

          {/* Privacy Guarantee */}
          <section className="rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#EDE7F6]/60 dark:bg-[#231D3A]/60 p-5">
            <div className="flex items-start gap-3">
              <ShieldCheck className="h-5 w-5 text-[#7C4DFF] shrink-0 mt-0.5" />
              <div>
                <h3 className="font-display text-sm font-bold">
                  InkPad Local Privacy Guarantee
                </h3>
                <p className="mt-1 text-xs leading-relaxed text-[#4A4458] dark:text-[#C8C0DD]">
                  All notes, sketches, attachments, and history stay on your device encrypted with AES-256-GCM when Local Vault Encryption is enabled. Local Wi-Fi sync uses HTTPS and AES-256-GCM end-to-end encryption without cloud servers or trackers.
                </p>
              </div>
            </div>
          </section>
        </div>
      </main>

      {passcodeDialogStep && (
        <PrivateSafeAuthDialog
          isSetPasscodeMode={passcodeDialogStep === 'set'}
          title={
            passcodeDialogStep === 'verify'
              ? 'Verify Current Passcode'
              : settings.privateSafePasscode
              ? 'Set New PrivateSafe Passcode'
              : undefined
          }
          subtitle={
            passcodeDialogStep === 'verify'
              ? 'Enter your current PrivateSafe PIN before setting a new passcode.'
              : undefined
          }
          confirmLabel={passcodeDialogStep === 'verify' ? 'Verify' : undefined}
          onConfirm={(pin) => {
            if (passcodeDialogStep === 'verify') {
              const ok = verifyPrivateSafePasscode(pin);
              if (ok) {
                setPasscodeDialogStep('set');
              }
              return ok;
            }
            const hadExisting = Boolean(settings.privateSafePasscode);
            if (isLanClient && !hadExisting) {
              emitToast('PrivateSafe passcode must be set on the host device');
              return false;
            }
            setPrivateSafePasscode(pin, { keepLockState: hadExisting });
            setPasscodeDialogStep(null);
            return true;
          }}
          onDismiss={() => setPasscodeDialogStep(null)}
        />
      )}

      {showVaultPasswordModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 backdrop-blur-[2px] p-4"
          onClick={() => !vaultBusy && setShowVaultPasswordModal(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between mb-4">
              <div className="flex items-center gap-2">
                <KeyRound className="h-5 w-5 text-[#7C4DFF]" />
                <h3 className="font-display text-base font-bold">
                  {vaultEncrypted ? 'Change Master Password' : 'Enable Local Encryption'}
                </h3>
              </div>
              <button
                type="button"
                disabled={vaultBusy}
                onClick={() => setShowVaultPasswordModal(false)}
                className="rounded-lg p-1.5 text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10"
                aria-label="Close"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="text-xs text-[#4A4458] dark:text-[#C8C0DD] mb-4">
              Your master password derives an AES-256-GCM key locally in memory and is never saved or transmitted. If forgotten, encrypted local notes cannot be recovered.
            </p>

            <form onSubmit={handleVaultPasswordSubmit} className="space-y-3.5">
              {vaultEncrypted && (
                <div>
                  <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1">
                    Current Master Password
                  </label>
                  <input
                    type={showVaultPassInput ? 'text' : 'password'}
                    value={currentVaultPass}
                    onChange={(e) => {
                      setCurrentVaultPass(e.target.value);
                      if (vaultError) setVaultError(null);
                    }}
                    autoFocus
                    className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5 text-sm focus:border-[#7C4DFF] focus:outline-none"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1">
                  {vaultEncrypted ? 'New Master Password' : 'Master Password'}
                </label>
                <div className="relative">
                  <input
                    type={showVaultPassInput ? 'text' : 'password'}
                    value={newVaultPass}
                    onChange={(e) => {
                      setNewVaultPass(e.target.value);
                      if (vaultError) setVaultError(null);
                    }}
                    autoFocus={!vaultEncrypted}
                    placeholder="At least 6 characters..."
                    className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] pl-3.5 pr-10 py-2.5 text-sm focus:border-[#7C4DFF] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowVaultPassInput((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#4A4458] dark:text-[#C8C0DD]"
                    aria-label={showVaultPassInput ? 'Hide password' : 'Show password'}
                  >
                    {showVaultPassInput ? (
                      <EyeOff className="h-4 w-4" />
                    ) : (
                      <Eye className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1">
                  Confirm Master Password
                </label>
                <input
                  type={showVaultPassInput ? 'text' : 'password'}
                  value={confirmVaultPass}
                  onChange={(e) => {
                    setConfirmVaultPass(e.target.value);
                    if (vaultError) setVaultError(null);
                  }}
                  placeholder="Re-enter master password..."
                  className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5 text-sm focus:border-[#7C4DFF] focus:outline-none"
                />
              </div>

              {vaultError && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-2 text-xs font-medium text-red-700 dark:text-red-300"
                >
                  {vaultError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  disabled={vaultBusy}
                  onClick={() => setShowVaultPasswordModal(false)}
                  className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] px-4 py-2 text-xs font-semibold hover:bg-black/5 dark:hover:bg-white/5"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={vaultBusy}
                  style={{ backgroundColor: settings.accentColorHex || '#7C4DFF' }}
                  className="rounded-xl px-4 py-2 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-60"
                >
                  {vaultBusy ? 'Encrypting...' : 'Save & Encrypt'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
