import React, { useState } from 'react';
import { Eye, EyeOff, Lock, ShieldCheck, Wifi } from 'lucide-react';
import { useNotes } from '../context/NotesContext';

export function LanAuthGate() {
  const { unlockLanClient, settings } = useNotes();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const accent = settings.accentColorHex || '#7C4DFF';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) {
      setError('Please enter the local network password.');
      return;
    }
    setSubmitting(true);
    setError(null);
    try {
      await unlockLanClient(password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to connect');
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
              <Lock className="h-3.5 w-3.5" />
            </span>
          </div>

          <div className="inline-flex items-center gap-1.5 rounded-full bg-[#EDE7F6] dark:bg-[#282046] px-3 py-1 text-xs font-semibold text-[#5E35B1] dark:text-[#D1C4E9] mb-3">
            <Wifi className="h-3.5 w-3.5" />
            <span>HTTPS · End-to-End Encrypted</span>
          </div>

          <h1 className="font-display text-xl font-bold tracking-tight">
            Password Required
          </h1>
          <p className="mt-1.5 text-sm text-[#4A4458] dark:text-[#C8C0DD]">
            This InkPad workspace is protected over HTTPS with AES-256-GCM end-to-end encryption. Enter the access password set on the host device to unlock and decrypt notes.
          </p>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1.5">
              Access Password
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
                placeholder="Enter LAN password..."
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
            style={{ backgroundColor: accent }}
            className="flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold text-white shadow-sm hover:opacity-95 disabled:opacity-60 transition-opacity"
          >
            <ShieldCheck className="h-4 w-4" />
            <span>{submitting ? 'Verifying...' : 'Unlock & Connect'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
