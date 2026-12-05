import { Check, Languages, Loader2, Trash2, Upload, User, X } from 'lucide-react';
import { ChangeEvent, FormEvent, useEffect, useRef, useState } from 'react';
import { useLanguage } from '../lib/i18n';
import { saveUserProfile } from '../lib/vault';
import { UserProfile } from '../types';
import { useToast } from './ToastProvider';

interface UserProfileModalProps {
  isOpen: boolean;
  profile: UserProfile;
  onClose: () => void;
  onSave: (updated: UserProfile) => void;
}

function cropImageSourceToSquareDataUrl(
  source: HTMLVideoElement | HTMLImageElement,
  srcWidth: number,
  srcHeight: number,
  mirrorHorizontal: boolean
): string {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('មិនអាចដំណើរការរូបភាពបានទេ');
  }

  const side = Math.min(srcWidth, srcHeight);
  const sx = Math.max(0, (srcWidth - side) / 2);
  const sy = Math.max(0, (srcHeight - side) / 2);

  ctx.save();
  if (mirrorHorizontal) {
    ctx.translate(size, 0);
    ctx.scale(-1, 1);
  }
  ctx.drawImage(source, sx, sy, side, side, 0, 0, size, size);
  ctx.restore();

  return canvas.toDataURL('image/jpeg', 0.88);
}

export function UserProfileModal({
  isOpen,
  profile,
  onClose,
  onSave,
}: UserProfileModalProps) {
  const [displayName, setDisplayName] = useState(profile.displayName);
  const [avatarDraft, setAvatarDraft] = useState(profile.avatarUrl);
  const [avatarError, setAvatarError] = useState('');
  const [saving, setSaving] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { showToast } = useToast();
  const { lang, setLang, t } = useLanguage();

  useEffect(() => {
    if (isOpen) {
      setDisplayName(profile.displayName);
      setAvatarDraft(profile.avatarUrl);
      setAvatarError('');
    }
  }, [isOpen, profile.displayName, profile.avatarUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, saving, onClose]);

  function handlePickImageFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      setAvatarError(t('សូមជ្រើសរើសឯកសាររូបភាព (JPG, PNG, WebP)។', 'Please select an image file (JPG, PNG, WebP).'));
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const dataUrl = cropImageSourceToSquareDataUrl(
          img,
          img.naturalWidth || 256,
          img.naturalHeight || 256,
          false
        );
        setAvatarDraft(dataUrl);
        setAvatarError('');
      } catch {
        setAvatarError(t('មិនអាចដំណើរការរូបភាពនេះបានទេ។', 'Could not process this image.'));
      } finally {
        URL.revokeObjectURL(objectUrl);
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      setAvatarError(t('មិនអាចអានឯកសាររូបភាពបានទេ។', 'Could not read image file.'));
    };
    img.src = objectUrl;
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (saving) return;

    const cleanName = displayName.trim();
    if (!cleanName) {
      setAvatarError(t('សូមបញ្ចូលឈ្មោះបង្ហាញរបស់អ្នក។', 'Please enter your display name.'));
      return;
    }

    setSaving(true);
    setAvatarError('');
    try {
      let finalAvatarUrl = avatarDraft;
      if (avatarDraft.startsWith('data:image/')) {
        const res = await fetch('/api/profile/avatar', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ imageDataUrl: avatarDraft }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || t('មិនអាចរក្សាទុករូបភាពទម្រង់បានទេ', 'Could not save avatar image'));
        }
        finalAvatarUrl = data.avatarUrl as string;
      }

      const saved = saveUserProfile({
        displayName: cleanName,
        avatarUrl: finalAvatarUrl,
      });
      onSave(saved);
      showToast({
        type: 'success',
        message: t('បានរក្សាទុកទម្រង់អ្នកប្រើប្រាស់ដោយជោគជ័យ', 'Profile saved successfully'),
      });
      onClose();
    } catch (err) {
      setAvatarError(
        err instanceof Error ? err.message : t('មានបញ្ហាក្នុងការរក្សាទុកទម្រង់', 'Error saving profile')
      );
    } finally {
      setSaving(false);
    }
  }

  if (!isOpen) return null;

  const initialLetter = (displayName.trim() || 'អ').slice(0, 1).toUpperCase();

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-xs p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="user-profile-heading"
    >
      <div className="w-full max-w-md bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl shadow-2xl overflow-hidden my-auto">
        <div className="px-6 py-4 border-b border-[#E4E4E7] dark:border-zinc-800 flex items-center justify-between">
          <div>
            <h2
              id="user-profile-heading"
              className="text-base font-bold text-[#09090B] dark:text-white"
            >
              {t('ទម្រង់អ្នកប្រើប្រាស់ និងភាសា', 'Profile & Language')}
            </h2>
            <p className="text-xs text-[#52525B] dark:text-zinc-400 mt-0.5">
              {t(
                'កំណត់ឈ្មោះ រូបភាព និងភាសាប្រើប្រាស់ក្នុងកម្មវិធី',
                'Set your display name, avatar, and app language'
              )}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label={t('បិទផ្ទាំងទម្រង់អ្នកប្រើប្រាស់', 'Close profile settings')}
            className="w-9 h-9 rounded-full text-zinc-500 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 inline-flex items-center justify-center transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5">
          {/* App Language Setting */}
          <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-950 border border-[#E4E4E7] dark:border-zinc-800 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-xs font-medium text-[#09090B] dark:text-zinc-100">
              <Languages className="w-4 h-4 text-[#E11D48] shrink-0" />
              <span>{t('ភាសាកម្មវិធី', 'App Language')}</span>
            </div>
            <div className="inline-flex items-center p-1 rounded-xl bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800">
              <button
                type="button"
                onClick={() => {
                  setLang('km');
                  showToast({ type: 'info', message: 'បានប្តូរទៅភាសាខ្មែរ' });
                }}
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  lang === 'km'
                    ? 'bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B]'
                    : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
                }`}
              >
                ខ្មែរ
              </button>
              <button
                type="button"
                onClick={() => {
                  setLang('en');
                  showToast({ type: 'info', message: 'Switched to English' });
                }}
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  lang === 'en'
                    ? 'bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B]'
                    : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
                }`}
              >
                English
              </button>
            </div>
          </div>

          {/* Avatar Selection Stage */}
          <div className="flex flex-col items-center gap-4">
            <div className="relative w-32 h-32 rounded-full overflow-hidden border-2 border-[#E4E4E7] dark:border-zinc-700 bg-zinc-100 dark:bg-zinc-950 flex items-center justify-center">
              {avatarDraft ? (
                <img
                  src={avatarDraft}
                  alt={displayName || t('រូបភាពអ្នកប្រើប្រាស់', 'User avatar')}
                  className="w-full h-full object-cover"
                />
              ) : (
                <div className="w-full h-full flex flex-col items-center justify-center text-zinc-400 dark:text-zinc-500">
                  <User className="w-10 h-10 mb-1" strokeWidth={1.5} />
                  <span className="text-xs font-semibold">{initialLetter}</span>
                </div>
              )}
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handlePickImageFile}
              className="hidden"
            />

            <div className="flex flex-wrap items-center justify-center gap-2">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-800 dark:hover:bg-white transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {avatarDraft
                    ? t('ប្តូររូបភាព', 'Change photo')
                    : t('ជ្រើសរូបភាព', 'Choose photo')}
                </span>
              </button>

              {avatarDraft && (
                <button
                  type="button"
                  onClick={() => setAvatarDraft('')}
                  aria-label={t('ដករូបភាពចេញ', 'Remove photo')}
                  title={t('ដករូបភាព', 'Remove photo')}
                  className="min-h-[40px] px-3 py-2 rounded-xl border border-rose-200 dark:border-rose-900 text-xs font-medium text-rose-600 dark:text-rose-400 inline-flex items-center gap-1 hover:bg-rose-50 dark:hover:bg-rose-950/40 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Display Name Input */}
          <div className="space-y-1.5">
            <label
              htmlFor="profile-display-name"
              className="block text-xs font-medium text-zinc-700 dark:text-zinc-300"
            >
              {t('ឈ្មោះបង្ហាញរបស់អ្នក', 'Display name')}
            </label>
            <input
              id="profile-display-name"
              type="text"
              required
              maxLength={60}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder={t('ឧទាហរណ៍៖ សុខា មេគង្គ', 'e.g. Sokha Mekong')}
              className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
            />
          </div>

          {avatarError && (
            <p role="alert" className="text-xs font-medium text-rose-600 dark:text-rose-400 leading-relaxed">
              {avatarError}
            </p>
          )}

          <div className="pt-2 border-t border-zinc-100 dark:border-zinc-800 flex items-center justify-end gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="min-h-[40px] px-4 py-2 rounded-xl text-xs font-medium text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              {t('បោះបង់', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={saving || !displayName.trim()}
              className="min-h-[40px] px-4 py-2 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-700 disabled:opacity-50 transition-colors"
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              <span>
                {saving
                  ? t('កំពុងរក្សាទុក...', 'Saving...')
                  : t('រក្សាទុកទម្រង់', 'Save Profile')}
              </span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
