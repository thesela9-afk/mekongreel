import {createRoot} from 'react-dom/client';
import {registerSW} from 'virtual:pwa-register';
import App from './App.tsx';
import {ToastProvider} from './components/ToastProvider.tsx';
import {LanguageProvider} from './lib/i18n.tsx';
import {initStandaloneFetch} from './lib/standaloneFetch.ts';
import {isRunningInAndroidApk} from './lib/vault.ts';
import './index.css';

if (typeof window !== 'undefined' && typeof crypto !== 'undefined' && typeof crypto.randomUUID !== 'function') {
  try {
    Object.defineProperty(crypto, 'randomUUID', {
      configurable: true,
      writable: true,
      value: function randomUUIDPolyfill(): `${string}-${string}-${string}-${string}-${string}` {
        const bytes = new Uint8Array(16);
        if (typeof crypto.getRandomValues === 'function') {
          crypto.getRandomValues(bytes);
        } else {
          for (let i = 0; i < 16; i += 1) {
            bytes[i] = Math.floor(Math.random() * 256);
          }
        }
        bytes[6] = (bytes[6] & 0x0f) | 0x40;
        bytes[8] = (bytes[8] & 0x3f) | 0x80;
        const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
        return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}` as `${string}-${string}-${string}-${string}-${string}`;
      },
    });
  } catch {
    // Ignore read-only crypto environments
  }
}

initStandaloneFetch();

try {
  const savedTheme = localStorage.getItem('cloudvideo2026_theme');
  const isDark = savedTheme === 'dark';
  document.documentElement.classList.toggle('dark', isDark);
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) {
    themeMeta.setAttribute('content', isDark ? '#09090B' : '#FAFAFA');
  }
} catch {
  // Ignore storage restrictions
}

if (typeof window !== 'undefined' && 'serviceWorker' in navigator && !isRunningInAndroidApk()) {
  registerSW({immediate: true});
}

createRoot(document.getElementById('root')!).render(
  <LanguageProvider>
    <ToastProvider>
      <App />
    </ToastProvider>
  </LanguageProvider>
);
