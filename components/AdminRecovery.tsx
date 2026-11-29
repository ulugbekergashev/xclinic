import React, { useEffect, useState } from 'react';
import { AlertCircle, ArrowLeft, Check, Copy, KeyRound, Lock } from 'lucide-react';
import { Button } from './Common';
import { api } from '../services/api';
import { useLanguage } from '../context/LanguageContext';

/* ADMIN PAROLINI TIKLASH — kirish oynasi ichida (2026-11-28).

   Oqim va himoya izohi — `backend/adminRecovery.ts`. Bu yerda faqat:
   kompyuter kodini ko'rsatish (nusxalash bilan), kalit va yangi parol.
   Tarmoqdagi boshqa kompyuterda server 403 qaytaradi — shunda kod o'rniga
   «faqat dastur o'rnatilgan kompyuterda» degan tushuntirish chiqadi. */

type Props = {
  /** Muvaffaqiyatli tiklangach — admin logini bilan kirish oynasiga qaytish */
  onDone: (username: string) => void;
  onBack: () => void;
};

const MIN_PASSWORD = 8;

const fieldClass =
  'block w-full rounded-lg border border-line bg-surface px-3 py-2.5 text-sm placeholder-faint focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-transparent transition-shadow';

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) { await navigator.clipboard.writeText(text); return true; }
  } catch { /* pastdagi usul */ }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
  document.body.appendChild(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { ok = false; }
  ta.remove();
  return ok;
}

export const AdminRecovery: React.FC<Props> = ({ onDone, onBack }) => {
  const { t } = useLanguage();
  const [machineId, setMachineId] = useState<string | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [key, setKey] = useState('');
  const [password, setPassword] = useState('');
  const [repeat, setRepeat] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    api.auth.recoveryInfo()
      .then((r) => {
        if (!alive) return;
        if (r.ok && r.machineId) setMachineId(r.machineId);
        else setBlocked(r.error || t('auth.recover.onlyHere'));
      })
      .catch(() => { if (alive) setBlocked(t('auth.errorSystem')); });
    return () => { alive = false; };
  }, [t]);

  const handleCopy = async () => {
    if (!machineId) return;
    const ok = await copyText(machineId);
    setCopied(ok);
    if (ok) setTimeout(() => setCopied(false), 2000);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (password.trim().length < MIN_PASSWORD) { setError(t('auth.recover.minLength')); return; }
    if (password !== repeat) { setError(t('auth.recover.mismatch')); return; }
    setBusy(true);
    try {
      const r = await api.auth.adminRecover(key.trim(), password);
      if (r.ok) onDone(r.username || '');
      else setError(r.error || t('auth.errorSystem'));
    } catch {
      setError(t('auth.errorSystem'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5" data-testid="admin-recovery">
      <div className="flex items-center gap-2">
        <KeyRound className="w-5 h-5 text-primary-600" />
        <h2 className="text-base font-semibold text-ink">{t('auth.recover.title')}</h2>
      </div>

      {blocked ? (
        <div className="p-4 bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800 rounded-lg flex items-start gap-3 text-amber-800 dark:text-amber-300 text-sm">
          <AlertCircle className="w-5 h-5 flex-shrink-0 mt-0.5" />
          <span>{blocked}</span>
        </div>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <p className="text-sm text-muted">{t('auth.recover.step1')}</p>
            <div className="flex gap-2">
              <code className="flex-1 min-w-0 truncate rounded-lg border border-line bg-canvas px-3 py-2.5 font-mono text-sm text-ink select-all" data-testid="recovery-machine-id">
                {machineId || '…'}
              </code>
              <button
                type="button"
                onClick={handleCopy}
                disabled={!machineId}
                className="inline-flex items-center gap-1.5 rounded-lg border border-line bg-surface px-3 text-sm font-medium text-ink hover:bg-canvas disabled:opacity-50"
              >
                {copied ? <Check className="w-4 h-4 text-emerald-600" /> : <Copy className="w-4 h-4" />}
                {copied ? t('auth.recover.copied') : t('auth.recover.copy')}
              </button>
            </div>
          </div>

          <p className="text-sm text-muted">{t('auth.recover.step2')}</p>

          {error && (
            <div role="alert" className="p-3 bg-red-50 dark:bg-red-900/20 border border-red-100 dark:border-red-800 rounded-lg flex items-center gap-3 text-red-600 dark:text-red-400 text-sm">
              <AlertCircle className="w-5 h-5 flex-shrink-0" />
              {error}
            </div>
          )}

          <label className="block space-y-1">
            <span className="block text-sm font-medium text-muted">{t('auth.recover.key')}</span>
            <input
              required
              name="recoveryKey"
              autoComplete="off"
              spellCheck={false}
              className={`${fieldClass} font-mono uppercase`}
              value={key}
              onChange={(e) => setKey(e.target.value)}
            />
          </label>

          <label className="block space-y-1">
            <span className="block text-sm font-medium text-muted">{t('auth.recover.newPassword')}</span>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-5 w-5 text-faint pointer-events-none" />
              <input
                required
                type="password"
                name="newPassword"
                autoComplete="new-password"
                className={`${fieldClass} pl-10`}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>
          </label>

          <label className="block space-y-1">
            <span className="block text-sm font-medium text-muted">{t('auth.recover.repeat')}</span>
            <input
              required
              type="password"
              name="repeatPassword"
              autoComplete="new-password"
              className={fieldClass}
              value={repeat}
              onChange={(e) => setRepeat(e.target.value)}
            />
          </label>

          <Button type="submit" className="w-full py-2.5 text-base" disabled={busy || !machineId}>
            {busy ? t('auth.checking') : t('auth.recover.submit')}
          </Button>
          <p className="text-xs text-faint">{t('auth.recover.staffNote')}</p>
        </form>
      )}

      <button type="button" onClick={onBack} className="inline-flex items-center gap-1.5 text-sm text-primary-600 hover:underline">
        <ArrowLeft className="w-4 h-4" />
        {t('auth.recover.back')}
      </button>
    </div>
  );
};
