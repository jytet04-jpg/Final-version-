import React, { useState } from 'react';
import { Shield, X } from 'lucide-react';

interface PrivateSafeAuthDialogProps {
  isSetPasscodeMode?: boolean;
  title?: string;
  subtitle?: string;
  confirmLabel?: string;
  onConfirm: (passcode: string) => boolean | void;
  onDismiss: () => void;
}

export function PrivateSafeAuthDialog({
  isSetPasscodeMode = false,
  title,
  subtitle,
  confirmLabel,
  onConfirm,
  onDismiss,
}: PrivateSafeAuthDialogProps) {
  const [passcode, setPasscode] = useState('');
  const [confirmPasscode, setConfirmPasscode] = useState('');
  const [errorText, setErrorText] = useState('');

  React.useEffect(() => {
    setPasscode('');
    setConfirmPasscode('');
    setErrorText('');
  }, [isSetPasscodeMode, title]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!passcode.trim()) {
      setErrorText('Passcode cannot be empty');
      return;
    }
    if (isSetPasscodeMode && !/^\d{4,6}$/.test(passcode)) {
      setErrorText('Passcode must be 4 to 6 digits');
      return;
    }
    if (isSetPasscodeMode && passcode !== confirmPasscode) {
      setErrorText('Passcodes do not match');
      return;
    }
    const result = onConfirm(passcode);
    if (result === false) {
      setErrorText('Incorrect PIN passcode');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/55 p-4"
      onClick={onDismiss}
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl border border-[#E0D7F4] dark:border-[#362F4A] bg-white dark:bg-[#18132B] p-6 shadow-xl text-[#1C1833] dark:text-[#F0EBF9]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-3">
          <div className="flex items-center gap-2.5">
            <Shield className="h-5 w-5 text-[#7C4DFF]" />
            <h3 className="font-display text-lg font-bold">
              {title || (isSetPasscodeMode ? 'Set PrivateSafe Passcode' : 'Unlock PrivateSafe')}
            </h3>
          </div>
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-lg p-1 hover:bg-black/5 dark:hover:bg-white/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-sm text-[#4A4458] dark:text-[#C8C0DD] mb-4">
          {subtitle ||
            (isSetPasscodeMode
              ? 'Create a local numeric PIN (4–6 digits) to protect your private notes.'
              : 'Enter your local PIN passcode to access PrivateSafe.')}
        </p>

        <div className="space-y-3">
          <div>
            <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1">
              Enter Passcode
            </label>
            <input
              type="password"
              inputMode="numeric"
              maxLength={6}
              autoFocus
              value={passcode}
              onChange={(e) => {
                setErrorText('');
                setPasscode(e.target.value.replace(/\D/g, ''));
              }}
              placeholder="••••"
              className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5 text-center text-lg tracking-[0.35em] font-mono focus:border-[#7C4DFF] focus:outline-none"
            />
          </div>

          {isSetPasscodeMode && (
            <div>
              <label className="block text-xs font-semibold text-[#4A4458] dark:text-[#C8C0DD] mb-1">
                Confirm Passcode
              </label>
              <input
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={confirmPasscode}
                onChange={(e) => {
                  setErrorText('');
                  setConfirmPasscode(e.target.value.replace(/\D/g, ''));
                }}
                placeholder="••••"
                className="w-full rounded-xl border border-[#E0D7F4] dark:border-[#362F4A] bg-[#F8F6FC] dark:bg-[#1E1835] px-3.5 py-2.5 text-center text-lg tracking-[0.35em] font-mono focus:border-[#7C4DFF] focus:outline-none"
              />
            </div>
          )}

          {errorText && (
            <p className="text-xs font-medium text-red-600 dark:text-red-400">{errorText}</p>
          )}
        </div>

        <div className="mt-5 flex justify-end gap-2">
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-xl px-4 py-2 text-sm font-medium text-[#4A4458] dark:text-[#C8C0DD] hover:bg-black/5 dark:hover:bg-white/10"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="rounded-xl bg-[#673AB7] hover:bg-[#5E35B1] px-4 py-2 text-sm font-semibold text-white"
          >
            {confirmLabel || (isSetPasscodeMode ? 'Save Passcode' : 'Unlock')}
          </button>
        </div>
      </form>
    </div>
  );
}
