import React, { useEffect, useState } from 'react';
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Laptop,
  Lock,
  Menu,
  Power,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Users,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useNotes } from '../context/NotesContext';

interface LocalNetworkScreenProps {
  onOpenDrawer: () => void;
}

export function LocalNetworkScreen({ onOpenDrawer }: LocalNetworkScreenProps) {
  const {
    rawNotes,
    allNotebooks,
    allTags,
    settings,
    isLanClient,
    lanStatus,
    lanAuthenticated,
    lanLastSyncedAt,
    lanSyncError,
    hasPendingLanChanges,
    refreshLanStatus,
    lockLanClient,
    unlockHostLanControls,
    startHostLanServer,
    stopHostLanServer,
    resetHostLanPassword,
    changeHostLanPassword,
    revokeAllLanClients,
    syncLanNow,
    emitToast,
  } = useNotes();

  const [passwordInput, setPasswordInput] = useState('');
  const [newPasswordInput, setNewPasswordInput] = useState('');
  const [unlockPasswordInput, setUnlockPasswordInput] = useState('');
  const [portInput, setPortInput] = useState(() => String(lanStatus?.port || 8765));
  const [showPassword, setShowPassword] = useState(false);
  const [confirmResetPassword, setConfirmResetPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  const [copiedFingerprint, setCopiedFingerprint] = useState(false);

  useEffect(() => {
    if (lanStatus?.port) {
      setPortInput(String(lanStatus.port));
    }
  }, [lanStatus?.port]);

  const accent = settings.accentColorHex || '#7C4DFF';
  const serverRunning = Boolean(lanStatus?.serverRunning);
  const needsHostUnlock =
    !isLanClient &&
    !lanAuthenticated &&
    (Boolean(lanStatus?.hasPassword) || Boolean(lanStatus?.envLocked));

  const handleCopyUrl = async (url: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedUrl(url);
      emitToast(`Copied ${url}`);
      window.setTimeout(() => setCopiedUrl(null), 2000);
    } catch {
      emitToast(url);
    }
  };

  const handleCopyFingerprint = async (fp: string) => {
    try {
      await navigator.clipboard.writeText(fp);
      setCopiedFingerprint(true);
      emitToast('Copied SHA-256 certificate fingerprint');
      window.setTimeout(() => setCopiedFingerprint(false), 2000);
    } catch {
      emitToast(fp);
    }
  };

  const handleUnlockControls = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unlockPasswordInput.trim()) {
      setErrorMsg('Please enter the current local network password.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await unlockHostLanControls(unlockPasswordInput);
      setUnlockPasswordInput('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unlock failed');
    } finally {
      setBusy(false);
    }
  };

  const handleStartServer = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedPort = Number(portInput);
    if (!Number.isInteger(parsedPort) || parsedPort < 1024 || parsedPort > 65535 || parsedPort === 3000) {
      setErrorMsg('Port must be a number between 1024 and 65535 (excluding 3000).');
      return;
    }
    if (!lanStatus?.hasPassword && passwordInput.trim().length < 4) {
      setErrorMsg('Set a password of at least 4 characters so unauthorized devices cannot enter.');
      return;
    }

    setBusy(true);
    setErrorMsg(null);
    try {
      await startHostLanServer(passwordInput.trim(), parsedPort);
      setPasswordInput('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not start local network server');
    } finally {
      setBusy(false);
    }
  };

  const handleStopServer = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await stopHostLanServer();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not stop server');
    } finally {
      setBusy(false);
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPasswordInput.trim().length < 4) {
      setErrorMsg('New password must be at least 4 characters.');
      return;
    }
    setBusy(true);
    setErrorMsg(null);
    try {
      await changeHostLanPassword(newPasswordInput.trim());
      setNewPasswordInput('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not update password');
    } finally {
      setBusy(false);
    }
  };

  const handleRevokeAll = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await revokeAllLanClients();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to disconnect clients');
    } finally {
      setBusy(false);
    }
  };

  const handleResetSavedPassword = async () => {
    setBusy(true);
    setErrorMsg(null);
    try {
      await resetHostLanPassword();
      setConfirmResetPassword(false);
      setUnlockPasswordInput('');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Could not reset LAN password');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex h-full flex-col">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] px-4 sm:px-6 py-3.5 sm:py-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={onOpenDrawer}
            className="lg:hidden rounded-xl p-2 hover:bg-black/5 dark:hover:bg-white/10 shrink-0"
            aria-label="Open menu"
          >
            <Menu className="h-5 w-5" />
          </button>
          <div className="flex items-center gap-2 min-w-0">
            <Wifi className="h-5 w-5 text-[#7C4DFF] shrink-0" />
            <h1 className="font-display text-lg sm:text-xl font-bold truncate">
              Local Network
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <span
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${
              isLanClient || serverRunning
                ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                : 'bg-black/5 dark:bg-white/10 text-[#4A4458] dark:text-[#C8C0DD]'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                isLanClient || serverRunning ? 'bg-emerald-500 animate-pulse' : 'bg-slate-400'
              }`}
            />
            <span>
              {isLanClient ? 'Connected via LAN' : serverRunning ? 'Active' : 'Offline'}
            </span>
          </span>

          <button
            type="button"
            onClick={() => void refreshLanStatus()}
            className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] p-2 text-[#4A4458] dark:text-[#C8C0DD] hover:bg-[#F3EEF9] dark:hover:bg-[#1E1835]"
            title="Refresh status"
            aria-label="Refresh status"
          >
            <RefreshCw className="h-4 w-4" />
          </button>
        </div>
      </header>

      <main className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="mx-auto max-w-3xl space-y-5">
          {errorMsg && (
            <div
              role="alert"
              className="flex items-start gap-2.5 rounded-2xl border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-3 text-sm text-red-700 dark:text-red-300"
            >
              <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Remote Client View */}
          {isLanClient ? (
            <section className="rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-300">
                  <ShieldCheck className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-base font-bold">
                    Connected to Host InkPad Workspace
                  </h2>
                  <p className="mt-1 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
                    Changes you make here are encrypted in your browser (AES-256-GCM) and synced over HTTPS on your local Wi-Fi network.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2 text-xs">
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300">
                  <Lock className="h-3.5 w-3.5" />
                  HTTPS (TLS) Active
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#EDE7F6] dark:bg-[#282046] px-2.5 py-1 font-semibold text-[#5E35B1] dark:text-[#D1C4E9]">
                  <ShieldCheck className="h-3.5 w-3.5" />
                  AES-256-GCM End-to-End Encrypted
                </span>
              </div>

              {lanStatus?.certFingerprint && (
                <div className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] p-3 text-xs space-y-1">
                  <div className="font-semibold text-[#4A4458] dark:text-[#C8C0DD]">
                    Host HTTPS SHA-256 Fingerprint
                  </div>
                  <div className="font-mono text-[11px] break-all text-[#1C1833] dark:text-[#F0EBF9]">
                    {lanStatus.certFingerprint}
                  </div>
                </div>
              )}

              <div className="flex flex-wrap items-center gap-3 rounded-xl bg-[#F8F6FC] dark:bg-[#1E1835] px-4 py-3 text-xs text-[#4A4458] dark:text-[#C8C0DD]">
                <span className="tabular-nums font-semibold">
                  {rawNotes.length} notes · {allNotebooks.length} notebooks · {allTags.length} tags
                </span>
                <span className="ml-auto tabular-nums">
                  {lanSyncError
                    ? 'Sync retrying...'
                    : hasPendingLanChanges
                    ? 'Syncing changes...'
                    : lanLastSyncedAt
                    ? `Last synced ${new Date(lanLastSyncedAt).toLocaleTimeString()}`
                    : ''}
                </span>
              </div>

              {lanSyncError && (
                <div
                  role="alert"
                  className="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 px-4 py-2.5 text-xs font-medium text-amber-800 dark:text-amber-200"
                >
                  {lanSyncError}
                </div>
              )}

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => void syncLanNow()}
                  style={{ backgroundColor: accent }}
                  className="flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold text-white hover:opacity-95"
                >
                  <RefreshCw className="h-4 w-4" />
                  <span>Sync Now</span>
                </button>
                <button
                  type="button"
                  onClick={() => void lockLanClient()}
                  className="flex items-center gap-2 rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-2.5 text-sm font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/70"
                >
                  <Lock className="h-4 w-4" />
                  <span>Disconnect & Lock</span>
                </button>
              </div>
            </section>
          ) : needsHostUnlock ? (
            /* Unlock Host Controls (if page refreshed while server already active, stopped with saved password, or env passcode set) */
            <section className="rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 space-y-4">
              <div className="flex items-start gap-3">
                <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#EDE7F6] dark:bg-[#282046] text-[#7C4DFF]">
                  <KeyRound className="h-5 w-5" />
                </div>
                <div>
                  <h2 className="font-display text-base font-bold">
                    Unlock Local Network Controls
                  </h2>
                  <p className="mt-1 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
                    {lanStatus?.envLocked
                      ? 'Enter the configured LAN admin passcode to manage local network sharing.'
                      : serverRunning
                      ? 'Local network sharing is active. Enter your password to manage connected devices or stop the server.'
                      : 'Local network sharing is currently stopped. Enter your saved password to unlock settings and start sharing, or reset it below if you forgot it.'}
                  </p>
                </div>
              </div>

              <form onSubmit={handleUnlockControls} className="flex flex-col sm:flex-row gap-2.5">
                <input
                  type="password"
                  value={unlockPasswordInput}
                  onChange={(e) => setUnlockPasswordInput(e.target.value)}
                  placeholder="Enter LAN password..."
                  className="flex-1 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5 text-sm focus:border-[#7C4DFF] focus:outline-none"
                />
                <button
                  type="submit"
                  disabled={busy}
                  style={{ backgroundColor: accent }}
                  className="flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white hover:opacity-95 disabled:opacity-60"
                >
                  <Lock className="h-4 w-4" />
                  <span>{busy ? 'Unlocking...' : 'Unlock Controls'}</span>
                </button>
              </form>

              {!serverRunning && !lanStatus?.envLocked && (
                <div className="pt-2 border-t border-[#E0D7F4] dark:border-[#362F4A]">
                  {!confirmResetPassword ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setConfirmResetPassword(true)}
                      className="text-xs font-semibold text-[#7C4DFF] hover:underline disabled:opacity-60"
                    >
                      Forgot saved LAN password? Reset saved password
                    </button>
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs">
                      <span className="text-amber-900 dark:text-amber-200">
                        Resetting clears the saved LAN password and cached LAN snapshot so you can set a new password. Your local notes stay safe.
                      </span>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => setConfirmResetPassword(false)}
                          className="rounded-lg border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#282046] px-3 py-1.5 font-semibold"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void handleResetSavedPassword()}
                          className="rounded-lg bg-red-600 px-3 py-1.5 font-semibold text-white hover:bg-red-700 disabled:opacity-60"
                        >
                          {busy ? 'Resetting...' : 'Reset Saved Password'}
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </section>
          ) : (
            <>
              {/* Host Status & Connection Addresses */}
              <section className="rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-5 sm:p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="flex items-start gap-3">
                    <div
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${
                        serverRunning
                          ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-300'
                          : 'bg-[#EDE7F6] dark:bg-[#282046] text-[#7C4DFF]'
                      }`}
                    >
                      {serverRunning ? (
                        <Wifi className="h-5 w-5" />
                      ) : (
                        <WifiOff className="h-5 w-5" />
                      )}
                    </div>
                    <div>
                      <h2 className="font-display text-base font-bold">
                        {serverRunning
                          ? 'Running Over HTTPS + End-to-End Encryption'
                          : 'Share InkPad Over Local Wi-Fi (HTTPS + E2EE)'}
                      </h2>
                      <p className="mt-1 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
                        {serverRunning
                          ? 'Other devices on the same Wi-Fi can open one of the HTTPS addresses below and decrypt notes with your password.'
                          : 'Start a TLS-encrypted local server with AES-256-GCM end-to-end encryption so your devices on the same Wi-Fi can sync securely.'}
                      </p>
                    </div>
                  </div>

                  {serverRunning && (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={handleStopServer}
                      className="flex items-center gap-1.5 rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-4 py-2 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/70 shrink-0"
                    >
                      <Power className="h-3.5 w-3.5" />
                      <span>Stop Server</span>
                    </button>
                  )}
                </div>

                {serverRunning && (
                  <div className="space-y-3 pt-1">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-500/15 px-2.5 py-1 font-semibold text-emerald-700 dark:text-emerald-300">
                        <Lock className="h-3.5 w-3.5" />
                        HTTPS (TLS) Active
                      </span>
                      <span className="inline-flex items-center gap-1.5 rounded-lg bg-[#EDE7F6] dark:bg-[#282046] px-2.5 py-1 font-semibold text-[#5E35B1] dark:text-[#D1C4E9]">
                        <ShieldCheck className="h-3.5 w-3.5" />
                        AES-256-GCM E2EE Active
                      </span>
                    </div>

                    <div className="text-xs font-semibold uppercase tracking-wider text-[#4A4458] dark:text-[#C8C0DD]">
                      Local Network HTTPS Addresses
                    </div>
                    {lanStatus?.urls && lanStatus.urls.length > 0 ? (
                      <div className="space-y-2">
                        {lanStatus.urls.map((url) => (
                          <div
                            key={url}
                            className="flex items-center justify-between gap-2 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5"
                          >
                            <a
                              href={url}
                              target="_blank"
                              rel="noreferrer"
                              className="font-mono text-xs sm:text-sm font-semibold text-[#5E35B1] dark:text-[#D1C4E9] truncate hover:underline"
                            >
                              {url}
                            </a>
                            <button
                              type="button"
                              onClick={() => void handleCopyUrl(url)}
                              className="flex items-center gap-1 rounded-lg border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#282046] px-2.5 py-1.5 text-xs font-semibold hover:opacity-90 shrink-0"
                            >
                              {copiedUrl === url ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                                  <span>Copied</span>
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" />
                                  <span>Copy</span>
                                </>
                              )}
                            </button>
                          </div>
                        ))}
                        <p className="text-[11px] text-[#4A4458] dark:text-[#C8C0DD]">
                          Open with <span className="font-mono font-semibold">https://</span> on devices connected to the same Wi-Fi. On first connection, verify the SHA-256 fingerprint below before accepting the local certificate warning.
                        </p>
                      </div>
                    ) : (
                      <div className="rounded-xl border border-amber-300/60 dark:border-amber-800/50 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-200">
                        No Wi-Fi/LAN IPv4 interface detected yet. Connect to a Wi-Fi network and press Refresh.
                      </div>
                    )}

                    {lanStatus?.certFingerprint && (
                      <div className="rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] p-3.5 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD]">
                            TLS Certificate SHA-256 Fingerprint (Anti-MITM Verification)
                          </span>
                          <button
                            type="button"
                            onClick={() => void handleCopyFingerprint(lanStatus.certFingerprint!)}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#282046] px-2 py-1 text-[11px] font-semibold hover:opacity-90 shrink-0"
                          >
                            {copiedFingerprint ? (
                              <>
                                <Check className="h-3 w-3 text-emerald-500" />
                                <span>Copied</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3 w-3" />
                                <span>Copy</span>
                              </>
                            )}
                          </button>
                        </div>
                        <div className="font-mono text-[11px] break-all text-[#1C1833] dark:text-[#F0EBF9]">
                          {lanStatus.certFingerprint}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-xs text-[#4A4458] dark:text-[#C8C0DD]">
                      <span className="tabular-nums">
                        Sharing {rawNotes.length} notes · {allNotebooks.length} notebooks
                        {lanSyncError
                          ? ' · Sync retrying...'
                          : lanLastSyncedAt
                          ? ` · Synced ${new Date(lanLastSyncedAt).toLocaleTimeString()}`
                          : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => void syncLanNow()}
                        className="inline-flex items-center gap-1.5 font-semibold text-[#7C4DFF] hover:underline"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        <span>Sync Now</span>
                      </button>
                    </div>
                    {lanSyncError && (
                      <div
                        role="alert"
                        className="rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 px-3 py-2 text-xs font-medium text-amber-800 dark:text-amber-200"
                      >
                        {lanSyncError}
                      </div>
                    )}
                  </div>
                )}
              </section>

              {/* Start / Password Protection Form */}
              {!serverRunning ? (
                <section className="rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-5 sm:p-6">
                  <h3 className="font-display text-base font-bold mb-1">
                    Access Password & Port
                  </h3>
                  <p className="text-xs text-[#4A4458] dark:text-[#C8C0DD] mb-4">
                    This password both authenticates remote devices over HTTPS and derives the AES-256-GCM end-to-end encryption key for synced notes.
                  </p>

                  <form onSubmit={handleStartServer} className="space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div className="sm:col-span-2">
                        <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1.5">
                          LAN Access Password
                        </label>
                        <div className="relative">
                          <input
                            type={showPassword ? 'text' : 'password'}
                            value={passwordInput}
                            onChange={(e) => setPasswordInput(e.target.value)}
                            placeholder="Set password (min. 4 chars)..."
                            className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] pl-3.5 pr-10 py-2.5 text-sm focus:border-[#7C4DFF] focus:outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setShowPassword((v) => !v)}
                            className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#4A4458] dark:text-[#C8C0DD]"
                            aria-label={showPassword ? 'Hide password' : 'Show password'}
                          >
                            {showPassword ? (
                              <EyeOff className="h-4 w-4" />
                            ) : (
                              <Eye className="h-4 w-4" />
                            )}
                          </button>
                        </div>
                      </div>

                      <div>
                        <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1.5">
                          Port
                        </label>
                        <input
                          type="number"
                          min={1024}
                          max={65535}
                          value={portInput}
                          onChange={(e) => setPortInput(e.target.value)}
                          className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5 text-sm font-mono focus:border-[#7C4DFF] focus:outline-none"
                        />
                      </div>
                    </div>

                    <button
                      type="submit"
                      disabled={busy}
                      style={{ backgroundColor: accent }}
                      className="flex w-full sm:w-auto items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-60"
                    >
                      <Wifi className="h-4 w-4" />
                      <span>{busy ? 'Starting...' : 'Start Local Network Server'}</span>
                    </button>
                  </form>
                </section>
              ) : (
                <>
                  {/* Rotate Password Card */}
                  {!lanStatus?.envLocked && (
                    <section className="rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-5 sm:p-6">
                      <h3 className="font-display text-base font-bold mb-1">
                        Change Password
                      </h3>
                      <p className="text-xs text-[#4A4458] dark:text-[#C8C0DD] mb-3.5">
                        Updating the password immediately disconnects all currently authorized remote devices.
                      </p>
                      <form onSubmit={handleChangePassword} className="flex flex-col sm:flex-row gap-2.5">
                        <input
                          type={showPassword ? 'text' : 'password'}
                          value={newPasswordInput}
                          onChange={(e) => setNewPasswordInput(e.target.value)}
                          placeholder="New LAN password (min. 4 chars)..."
                          className="flex-1 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5 text-sm focus:border-[#7C4DFF] focus:outline-none"
                        />
                        <button
                          type="submit"
                          disabled={busy}
                          style={{ backgroundColor: accent }}
                          className="flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-xs font-semibold text-white hover:opacity-95 disabled:opacity-60 shrink-0"
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                          <span>Update Password</span>
                        </button>
                      </form>
                    </section>
                  )}

                  {/* Connected Devices Card */}
                  <section className="rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-5 sm:p-6 space-y-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <Users className="h-4 w-4 text-[#7C4DFF]" />
                        <h3 className="font-display text-base font-bold">
                          Authorized Devices ({lanStatus?.activeClients ?? 0})
                        </h3>
                      </div>

                      {(lanStatus?.activeClients ?? 0) > 0 && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={handleRevokeAll}
                          className="rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3 py-1.5 text-xs font-semibold text-red-700 dark:text-red-300 hover:bg-red-100 dark:hover:bg-red-950/70"
                        >
                          Disconnect All Devices
                        </button>
                      )}
                    </div>

                    {lanStatus?.clients && lanStatus.clients.length > 0 ? (
                      <div className="space-y-2">
                        {lanStatus.clients.map((c, idx) => (
                          <div
                            key={`${c.ip}-${c.connectedAt}-${idx}`}
                            className="flex items-center justify-between gap-3 rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5 text-xs"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <Laptop className="h-4 w-4 text-[#7C4DFF] shrink-0" />
                              <div className="min-w-0">
                                <div className="font-mono font-semibold">{c.ip}</div>
                                <div className="text-[#4A4458] dark:text-[#C8C0DD] truncate">
                                  {c.userAgent}
                                </div>
                              </div>
                            </div>
                            <span className="shrink-0 text-[#4A4458] dark:text-[#C8C0DD] tabular-nums">
                              {new Date(c.connectedAt).toLocaleTimeString()}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : (
                      <p className="text-xs text-[#4A4458] dark:text-[#C8C0DD]">
                        No other devices are connected right now. Devices attempting to connect without the password are blocked automatically.
                      </p>
                    )}
                  </section>
                </>
              )}
            </>
          )}
        </div>
      </main>
    </div>
  );
}
