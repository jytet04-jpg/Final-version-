import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, Lock, ShieldAlert, ShieldCheck } from 'lucide-react';

interface VaultLockScreenProps {
  mode: 'setup' | 'unlock';
  existingPlaintextCount: number;
  accentColor?: string;
  onUnlock: (password: string) => Promise<void>;
  onSetup: (password: string) => Promise<void>;
  onSkipSetup: () => void;
}

export function VaultLockScreen({
  mode,
  existingPlaintextCount,
  accentColor = '#7C4DFF',
  onUnlock,
  onSetup,
  onSkipSetup,
}: VaultLockScreenProps) {
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (mode === 'unlock') {
      if (!password) {
        setError('Please enter your master password.');
        return;
      }
      setSubmitting(true);
      setError(null);
      try {
        await onUnlock(password);
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Incorrect master password.');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    if (password.length < 6) {
      setError('Master password must be at least 6 characters.');
      return;
    }
    if (password !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await onSetup(password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not encrypt local vault.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen min-h-dvh items-center justify-center bg-[#F8F6FC] dark:bg-[#0F0C1B] px-4 py-8 text-[#1C1833] dark:text-[#F0EBF9]">
      <div className="w-full max-w-md rounded-3xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 sm:p-8 shadow-xl">
        <div className="flex flex-col items-center text-center">
          <div className="relative mb-4">
            <img
              src="/app-icon.png"
              alt="InkPad"
              className="h-16 w-16 rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#18132B] object-cover shadow-md"
            />
            <span className="absolute -bottom-1.5 -right-1.5 flex h-7 w-7 items-center justify-center rounded-full border-2 border-white dark:border-[#18132B] bg-[#7C4DFF] text-white shadow-sm">
              {mode === 'unlock' ? (
                <Lock className="h-3.5 w-3.5" />
              ) : (
                <KeyRound className="h-3.5 w-3.5" />
              )}
            </span>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#EDE7F6] dark:bg-[#282046] px-3 py-1 text-xs font-semibold text-[#5E35B1] dark:text-[#D1C4E9] mb-3">
            <ShieldCheck className="h-3.5 w-3.5" />
            <span>AES-256-GCM Local Vault</span>
          </div>

          <h1 className="font-display text-xl font-bold tracking-tight">
            {mode === 'unlock' ? 'Unlock Local Notes' : 'Protect Your Local Notes'}
          </h1>
          <p className="mt-1.5 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
            {mode === 'unlock'
              ? 'Your notes, notebooks, and history are encrypted on this device. Enter your master password to decrypt them in memory.'
              : existingPlaintextCount > 0
              ? `Set a master password to encrypt all ${existingPlaintextCount} existing notes and future edits on this device with AES-256-GCM.`
              : 'Set a master password so all notes, sketches, and history stored on this device stay encrypted at rest.'}
          </p>
        </div>

        {mode === 'setup' && (
          <div className="mt-4 flex items-start gap-2 rounded-2xl border border-amber-300/70 dark:border-amber-800/50 bg-amber-50 dark:bg-amber-950/30 px-3.5 py-2.5 text-xs text-amber-900 dark:text-amber-200">
            <ShieldAlert className="h-4 w-4 shrink-0 mt-0.5" />
            <span>
              Your password never leaves this device. If forgotten, encrypted local notes cannot be recovered.
            </span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1.5">
              Master Password
            </label>
            <div className="relative">
              <input
                type={showPassword ? 'text' : 'password'}
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                autoFocus
                placeholder={
                  mode === 'unlock'
                    ? 'Enter master password...'
                    : 'Choose strong password (min. 6 chars)...'
                }
                className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] pl-4 pr-11 py-3 text-sm focus:border-[#7C4DFF] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-lg p-1 text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {mode === 'setup' && (
            <div>
              <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1.5">
                Confirm Master Password
              </label>
              <input
                type={showPassword ? 'text' : 'password'}
                value={confirmPassword}
                onChange={(e) => {
                  setConfirmPassword(e.target.value);
                  if (error) setError(null);
                }}
                placeholder="Re-enter master password..."
                className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-4 py-3 text-sm focus:border-[#7C4DFF] focus:outline-none"
              />
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-red-300 dark:border-red-900/60 bg-red-50 dark:bg-red-950/40 px-3.5 py-2.5 text-xs font-medium text-red-700 dark:text-red-300"
            >
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={submitting}
            style={{ backgroundColor: accentColor }}
            className="flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-60 transition-opacity"
          >
            <ShieldCheck className="h-4 w-4" />
            <span>
              {submitting
                ? mode === 'unlock'
                  ? 'Decrypting...'
                  : 'Encrypting...'
                : mode === 'unlock'
                ? 'Unlock & Open Notes'
                : 'Encrypt & Open Notes'}
            </span>
          </button>

          {mode === 'setup' && (
            <button
              type="button"
              disabled={submitting}
              onClick={onSkipSetup}
              className="w-full rounded-xl px-4 py-2 text-xs font-medium text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/5 transition-colors"
            >
              Continue without local encryption (can enable later in Settings)
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
