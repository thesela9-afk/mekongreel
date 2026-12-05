import { createContext, ReactNode, useCallback, useContext, useEffect, useState } from 'react';
import { VideoCategory } from '../types';
import { formatRelativeTimeKhmer } from './vault';

export type AppLanguage = 'km' | 'en';

const LANGUAGE_STORAGE_KEY = 'cloudvideo2026_lang';

export function getSavedLanguage(): AppLanguage {
  if (typeof window === 'undefined') return 'km';
  try {
    const raw = localStorage.getItem(LANGUAGE_STORAGE_KEY);
    if (raw === 'en' || raw === 'km') return raw;
  } catch {
    // Ignore storage access errors
  }
  return 'km';
}

const CATEGORY_EN_MAP: Record<VideoCategory, string> = {
  ទាំងអស់: 'All',
  វីដេអូខ្លី: 'Shorts',
  តន្ត្រី: 'Music',
  អប់រំ: 'Education',
  កម្សាន្ត: 'Entertainment',
  បច្ចេកវិទ្យា: 'Technology',
  ទេសចរណ៍: 'Travel',
};

interface LanguageContextValue {
  lang: AppLanguage;
  isEn: boolean;
  setLang: (next: AppLanguage) => void;
  toggleLang: () => AppLanguage;
  t: (km: string, en: string) => string;
  categoryLabel: (cat: VideoCategory) => string;
  formatTime: (isoDate: string) => string;
}

const LanguageContext = createContext<LanguageContextValue | null>(null);

export function LanguageProvider({ children }: { children: ReactNode }) {
  const [lang, setLangState] = useState<AppLanguage>(() => getSavedLanguage());

  useEffect(() => {
    document.documentElement.lang = lang;
    try {
      localStorage.setItem(LANGUAGE_STORAGE_KEY, lang);
    } catch {
      // Ignore storage access errors
    }
  }, [lang]);

  const setLang = useCallback((next: AppLanguage) => {
    setLangState(next);
  }, []);

  const toggleLang = useCallback((): AppLanguage => {
    const next: AppLanguage = lang === 'km' ? 'en' : 'km';
    setLangState(next);
    return next;
  }, [lang]);

  const t = useCallback(
    (km: string, en: string) => (lang === 'en' ? en : km),
    [lang]
  );

  const categoryLabel = useCallback(
    (cat: VideoCategory) => (lang === 'en' ? CATEGORY_EN_MAP[cat] || cat : cat),
    [lang]
  );

  const formatTime = useCallback(
    (isoDate: string) => formatRelativeTimeKhmer(isoDate, lang),
    [lang]
  );

  return (
    <LanguageContext.Provider
      value={{
        lang,
        isEn: lang === 'en',
        setLang,
        toggleLang,
        t,
        categoryLabel,
        formatTime,
      }}
    >
      {children}
    </LanguageContext.Provider>
  );
}

export function useLanguage(): LanguageContextValue {
  const ctx = useContext(LanguageContext);
  if (!ctx) {
    throw new Error('useLanguage must be used within a LanguageProvider');
  }
  return ctx;
}
