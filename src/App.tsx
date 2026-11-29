import {
  Bookmark,
  Camera,
  Download,
  Film,
  Flame,
  FolderSync,
  History,
  Link2,
  Moon,
  Plus,
  RefreshCw,
  Search,
  Share2,
  Sun,
  Trash2,
  Upload,
  User,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { OfflineBanner } from './components/OfflineBanner';
import { PostVideoModal } from './components/PostVideoModal';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ShareVideoModal } from './components/ShareVideoModal';
import { useToast } from './components/ToastProvider';
import { VideoCard } from './components/VideoCard';
import { VideoDownloadHub } from './components/VideoDownloadHub';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import {
  clearWatchHistory,
  formatFileSize,
  getAllLocalVaultEntries,
  getAllWatchProgressMap,
  getCreatorToken,
  getSavedVideoIds,
  getVoterId,
  getWatchHistoryEntries,
  recordWatchHistory,
  removeFromLocalVault,
  removeSavedVideoId,
  removeVideoWatchProgress,
  removeWatchHistoryItem,
  toggleSavedVideoId,
  WatchHistoryEntry,
} from './lib/vault';
import {
  LocalVaultEntry,
  VideoCategory,
  VideoComment,
  VideoPost,
  VideoSourceType,
} from './types';

type FeedView = 'all' | 'trending' | 'mine' | 'saved' | 'history' | 'download';
type SortOrder = 'newest' | 'views' | 'likes';

const CATEGORIES: VideoCategory[] = [
  'ទាំងអស់',
  'វីដេអូខ្លី',
  'តន្ត្រី',
  'អប់រំ',
  'កម្សាន្ត',
  'បច្ចេកវិទ្យា',
  'ទេសចរណ៍',
];

const VIEW_TITLES: Record<FeedView, string> = {
  all: 'បណ្ណាល័យវីដេអូ',
  trending: 'វីដេអូពេញនិយម',
  mine: 'វីដេអូរបស់ខ្ញុំ',
  saved: 'វីដេអូបានរក្សាទុក',
  history: 'ប្រវត្តិទស្សនា',
  download: 'យកវីដេអូ និងទាញយក',
};

function extractUrlFromShareParams(): string {
  if (typeof window === 'undefined') return '';
  const params = new URLSearchParams(window.location.search);
  const direct = params.get('url')?.trim();
  if (direct && /^https?:\/\//i.test(direct)) return direct;
  const text = params.get('text')?.trim() || '';
  const match = text.match(/https?:\/\/[^\s]+/i);
  return match?.[0] || '';
}

function getInitialFeedView(): FeedView {
  if (typeof window === 'undefined') return 'all';
  const pathname = window.location.pathname.replace(/\/+$/, '');
  const params = new URLSearchParams(window.location.search);
  if (
    pathname === '/download' ||
    params.get('view') === 'download' ||
    Boolean(extractUrlFromShareParams())
  ) {
    return 'download';
  }
  const viewParam = params.get('view') as FeedView | null;
  if (
    viewParam &&
    ['all', 'trending', 'mine', 'saved', 'history', 'download'].includes(viewParam)
  ) {
    return viewParam;
  }
  return 'all';
}

export default function App() {
  const [videos, setVideos] = useState<VideoPost[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');

  const [view, setView] = useState<FeedView>(() => getInitialFeedView());
  const [sharedDownloadUrl] = useState<string>(() => extractUrlFromShareParams());
  const [category, setCategory] = useState<VideoCategory>('ទាំងអស់');
  const [searchQuery, setSearchQuery] = useState('');
  const [sortOrder, setSortOrder] = useState<SortOrder>('newest');

  const [savedIds, setSavedIds] = useState<string[]>(() => getSavedVideoIds());
  const [watchHistory, setWatchHistory] = useState<WatchHistoryEntry[]>(() =>
    getWatchHistoryEntries()
  );
  const [watchProgressMap, setWatchProgressMap] = useState<Record<string, number>>(
    () => getAllWatchProgressMap()
  );
  const [voterId] = useState<string>(() => getVoterId());

  const [postModalOpen, setPostModalOpen] = useState(false);
  const [postInitialMode, setPostInitialMode] =
    useState<VideoSourceType>('upload');
  const [postInitialPlatform, setPostInitialPlatform] =
    useState<'default' | 'x'>('default');
  const [activeVideoId, setActiveVideoId] = useState<string | null>(null);
  const [isVideoPip, setIsVideoPip] = useState(false);
  const [shareVideo, setShareVideo] = useState<VideoPost | null>(null);

  const [restorableEntries, setRestorableEntries] = useState<LocalVaultEntry[]>(
    []
  );
  const [restoring, setRestoring] = useState(false);
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined'
      ? document.documentElement.classList.contains('dark')
      : false
  );
  const desktopSearchRef = useRef<HTMLInputElement | null>(null);
  const mobileSearchRef = useRef<HTMLInputElement | null>(null);
  const { showToast } = useToast();

  const toggleTheme = useCallback(() => {
    setIsDark((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle('dark', next);
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) {
        themeMeta.setAttribute('content', next ? '#09090B' : '#FAFAFA');
      }
      try {
        localStorage.setItem('mekongreel_theme', next ? 'dark' : 'light');
      } catch {
        // Ignore storage errors
      }
      showToast({
        type: 'info',
        message: next ? 'បានបើក Dark Mode' : 'បានប្តូរទៅ Light Mode',
      });
      return next;
    });
  }, [showToast]);

  const fetchVideos = useCallback(async () => {
    setLoading(true);
    setLoadError('');
    try {
      const res = await fetch('/api/videos', {
        headers: { 'x-creator-token': getCreatorToken() },
      });
      if (!res.ok) {
        throw new Error('មិនអាចទាញយកបញ្ជីវីដេអូបានទេ');
      }
      const data = await res.json();
      const serverVideos = Array.isArray(data.videos)
        ? (data.videos as VideoPost[])
        : [];
      setVideos(serverVideos);

      // Check local IndexedDB vault for any videos not currently on server
      const vaultEntries = await getAllLocalVaultEntries();
      const serverIds = new Set(serverVideos.map((v) => v.id));
      const missing = vaultEntries.filter((entry) => !serverIds.has(entry.id));
      setRestorableEntries(missing);

      // Deep-link support (?v=id)
      const params = new URLSearchParams(window.location.search);
      const targetId = params.get('v');
      if (targetId && serverIds.has(targetId)) {
        setActiveVideoId(targetId);
        setWatchHistory(recordWatchHistory(targetId));
      }
    } catch (err) {
      setLoadError(
        err instanceof Error ? err.message : 'មានបញ្ហាក្នុងការភ្ជាប់ម៉ាស៊ីនមេ'
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchVideos();
  }, [fetchVideos]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const base = window.location.origin;
    const canonicalHref = activeVideoId
      ? `${base}/?v=${encodeURIComponent(activeVideoId)}`
      : view === 'download'
        ? `${base}/download`
        : `${base}/`;
    const canonicalEl = document.querySelector('link[rel="canonical"]');
    if (canonicalEl) {
      canonicalEl.setAttribute('href', canonicalHref);
    }
    const ogUrlEl = document.querySelector('meta[property="og:url"]');
    if (ogUrlEl) {
      ogUrlEl.setAttribute('content', canonicalHref);
    }
  }, [view, activeVideoId]);

  async function handleRestoreVault() {
    if (restorableEntries.length === 0 || restoring) return;
    setRestoring(true);
    const restored: VideoPost[] = [];
    try {
      for (const entry of restorableEntries) {
        const formData = new FormData();
        formData.append('id', entry.id);
        formData.append('video', entry.videoBlob, `${entry.id}.webm`);
        if (entry.thumbnailBlob) {
          formData.append('thumbnail', entry.thumbnailBlob, 'poster.jpg');
        }
        formData.append('title', entry.title);
        formData.append('description', entry.description);
        formData.append('category', entry.category);
        formData.append('authorName', entry.authorName);
        formData.append('sourceType', entry.sourceType);
        formData.append('creatorToken', entry.creatorToken);
        if (typeof entry.durationSeconds === 'number') {
          formData.append('durationSeconds', String(entry.durationSeconds));
        }

        const res = await fetch('/api/videos/upload', {
          method: 'POST',
          headers: { 'x-creator-token': entry.creatorToken },
          body: formData,
        });
        if (res.ok) {
          const data = await res.json();
          restored.push(data.video as VideoPost);
        }
      }
      if (restored.length > 0) {
        setVideos((prev) => [...restored, ...prev]);
        setRestorableEntries([]);
        showToast({
          type: 'success',
          message: `បានស្ដារវីដេអូចំនួន ${restored.length} ឡើងវិញដោយជោគជ័យ`,
        });
      }
    } finally {
      setRestoring(false);
    }
  }

  function openPostModal(mode: VideoSourceType, platform: 'default' | 'x' = 'default') {
    setPostInitialMode(mode);
    setPostInitialPlatform(platform);
    setPostModalOpen(true);
  }

  async function handleOpenVideo(video: VideoPost) {
    setActiveVideoId(video.id);
    setIsVideoPip(false);
    setWatchHistory(recordWatchHistory(video.id));
    try {
      const res = await fetch(`/api/videos/${video.id}/view`, {
        method: 'POST',
      });
      if (res.ok) {
        const data = await res.json();
        setVideos((prev) =>
          prev.map((v) => (v.id === video.id ? { ...v, views: data.views } : v))
        );
      }
    } catch {
      // Non-blocking view increment
    }
  }

  async function handleToggleLike(videoId: string) {
    const target = videos.find((v) => v.id === videoId);
    const wasLiked = target ? target.likedBy.includes(voterId) : false;

    setVideos((prev) =>
      prev.map((v) => {
        if (v.id !== videoId) return v;
        const alreadyLiked = v.likedBy.includes(voterId);
        const nextLikedBy = alreadyLiked
          ? v.likedBy.filter((id) => id !== voterId)
          : [...v.likedBy, voterId];
        return {
          ...v,
          likedBy: nextLikedBy,
          likes: nextLikedBy.length,
        };
      })
    );

    showToast({
      type: wasLiked ? 'info' : 'success',
      message: wasLiked ? 'បានដកការចូលចិត្តវិញ' : 'បានចុចចូលចិត្តវីដេអូ',
    });

    try {
      const res = await fetch(`/api/videos/${videoId}/like`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ voterId }),
      });
      if (res.ok) {
        const data = await res.json();
        setVideos((prev) =>
          prev.map((v) =>
            v.id === videoId
              ? { ...v, likes: data.likes, likedBy: data.likedBy }
              : v
          )
        );
      }
    } catch {
      // Silent fallback
    }
  }

  function handleToggleSave(videoId: string) {
    const wasSaved = savedIds.includes(videoId);
    const next = toggleSavedVideoId(videoId);
    setSavedIds(next);
    showToast({
      type: wasSaved ? 'info' : 'success',
      message: wasSaved
        ? 'បានដកវីដេអូចេញពីបញ្ជីរក្សាទុក'
        : 'បានរក្សាទុកវីដេអូទៅក្នុងបញ្ជីរបស់អ្នក',
    });
  }

  function handleCommentAdded(videoId: string, comment: VideoComment) {
    setVideos((prev) =>
      prev.map((v) =>
        v.id === videoId ? { ...v, comments: [comment, ...v.comments] } : v
      )
    );
    showToast({
      type: 'success',
      message: 'បានបញ្ចេញមតិយោបល់ដោយជោគជ័យ',
    });
  }

  function handleVideoUpdated(updated: VideoPost) {
    setVideos((prev) => prev.map((v) => (v.id === updated.id ? updated : v)));
    showToast({
      type: 'success',
      message: 'បានកែប្រែព័ត៌មានវីដេអូដោយជោគជ័យ',
    });
  }

  function handleVideoDeleted(videoId: string) {
    setVideos((prev) => prev.filter((v) => v.id !== videoId));
    setSavedIds(removeSavedVideoId(videoId));
    setWatchHistory(removeWatchHistoryItem(videoId));
    removeVideoWatchProgress(videoId);
    setWatchProgressMap((prev) => {
      if (!(videoId in prev)) return prev;
      const next = { ...prev };
      delete next[videoId];
      return next;
    });
    setActiveVideoId((prev) => {
      if (prev === videoId) {
        setIsVideoPip(false);
        return null;
      }
      return prev;
    });
    showToast({
      type: 'success',
      message: 'បានលុបវីដេអូដោយជោគជ័យ',
    });
  }

  async function handleDeleteVideo(videoId: string) {
    try {
      const res = await fetch(`/api/videos/${videoId}`, {
        method: 'DELETE',
        headers: {
          'x-creator-token': getCreatorToken(),
        },
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'មិនអាចលុបវីដេអូបានទេ');
      }
      await removeFromLocalVault(videoId);
      handleVideoDeleted(videoId);
    } catch (err) {
      showToast({
        type: 'error',
        message: err instanceof Error ? err.message : 'មានបញ្ហាក្នុងការលុបវីដេអូ',
      });
    }
  }

  const handleWatchProgress = useCallback((videoId: string, progress: number) => {
    setWatchProgressMap((prev) =>
      prev[videoId] === progress ? prev : { ...prev, [videoId]: progress }
    );
  }, []);

  const activeVideo = useMemo(
    () => videos.find((v) => v.id === activeVideoId) || null,
    [videos, activeVideoId]
  );

  const focusSearchInput = useCallback(() => {
    const target =
      desktopSearchRef.current && desktopSearchRef.current.offsetParent !== null
        ? desktopSearchRef.current
        : mobileSearchRef.current;
    if (target) {
      target.focus();
      target.select();
    } else {
      setView('all');
      window.setTimeout(() => {
        desktopSearchRef.current?.focus();
      }, 0);
    }
  }, []);

  const switchViewByIndex = useCallback((idx: number) => {
    const order: FeedView[] = ['all', 'trending', 'mine', 'saved', 'history', 'download'];
    if (order[idx]) {
      setView(order[idx]);
    }
  }, []);

  useKeyboardShortcuts({
    hasActiveVideo: Boolean(activeVideo) && !isVideoPip,
    isPostModalOpen: postModalOpen,
    onCloseActiveVideo: () => {
      setActiveVideoId(null);
      setIsVideoPip(false);
    },
    onClosePostModal: () => setPostModalOpen(false),
    onToggleLikeActive: () => {
      if (activeVideo) {
        void handleToggleLike(activeVideo.id);
      }
    },
    onToggleSaveActive: () => {
      if (activeVideo) {
        handleToggleSave(activeVideo.id);
      }
    },
    onOpenPostModal: () => openPostModal('upload'),
    onToggleTheme: toggleTheme,
    onFocusSearch: focusSearchInput,
    onSwitchView: switchViewByIndex,
  });

  const watchHistoryMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of watchHistory) {
      map.set(entry.videoId, entry.watchedAt);
    }
    return map;
  }, [watchHistory]);

  const totalStats = useMemo(() => {
    let views = 0;
    let likes = 0;
    let bytes = 0;
    let mineCount = 0;
    let savedCount = 0;
    let historyCount = 0;
    for (const v of videos) {
      views += v.views;
      likes += v.likes;
      bytes += v.fileSize || 0;
      if (v.isOwner) mineCount += 1;
      if (savedIds.includes(v.id)) savedCount += 1;
      if (watchHistoryMap.has(v.id)) historyCount += 1;
    }
    return {
      count: videos.length,
      mineCount,
      savedCount,
      historyCount,
      views,
      likes,
      storageLabel: bytes > 0 ? formatFileSize(bytes) : '0 MB',
    };
  }, [videos, savedIds, watchHistoryMap]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = videos.filter((v) => {
      if (view === 'mine' && !v.isOwner) return false;
      if (view === 'saved' && !savedIds.includes(v.id)) return false;
      if (view === 'history' && !watchHistoryMap.has(v.id)) return false;
      if (category !== 'ទាំងអស់' && v.category !== category) return false;
      if (q) {
        const hay =
          `${v.title} ${v.description} ${v.authorName} ${v.category}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    if (view === 'history' && sortOrder === 'newest') {
      return [...list].sort(
        (a, b) => (watchHistoryMap.get(b.id) || 0) - (watchHistoryMap.get(a.id) || 0)
      );
    }

    const effectiveSort: SortOrder =
      view === 'trending' && sortOrder === 'newest' ? 'views' : sortOrder;

    return [...list].sort((a, b) => {
      if (effectiveSort === 'views') return b.views - a.views;
      if (effectiveSort === 'likes') return b.likes - a.likes;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [videos, view, savedIds, watchHistoryMap, category, searchQuery, sortOrder]);

  const navItems: Array<{
    key: FeedView;
    label: string;
    mobileLabel: string;
    icon: typeof Film;
    count?: number;
  }> = [
    {
      key: 'all',
      label: 'ទាំងអស់',
      mobileLabel: 'ទាំងអស់',
      icon: Film,
      count: totalStats.count,
    },
    {
      key: 'trending',
      label: 'ពេញនិយម',
      mobileLabel: 'ពេញនិយម',
      icon: Flame,
    },
    {
      key: 'mine',
      label: 'វីដេអូខ្ញុំ',
      mobileLabel: 'ខ្ញុំ',
      icon: User,
      count: totalStats.mineCount,
    },
    {
      key: 'saved',
      label: 'រក្សាទុក',
      mobileLabel: 'រក្សាទុក',
      icon: Bookmark,
      count: totalStats.savedCount,
    },
    {
      key: 'history',
      label: 'ប្រវត្តិទស្សនា',
      mobileLabel: 'ប្រវត្តិ',
      icon: History,
      count: totalStats.historyCount,
    },
    {
      key: 'download',
      label: 'យកវីដេអូ',
      mobileLabel: 'យកវីដេអូ',
      icon: Download,
    },
  ];

  return (
    <div className="min-h-screen flex flex-col bg-[#FAFAFA] dark:bg-[#09090B] text-[#09090B] dark:text-zinc-100 transition-colors duration-200">
      {/* Sticky App Header */}
      <header className="sticky top-0 z-40 h-14 sm:h-16 bg-white/95 dark:bg-zinc-950/90 backdrop-blur-md border-b border-[#E4E4E7] dark:border-zinc-800 transition-colors">
        <div className="h-full max-w-[1440px] mx-auto px-4 sm:px-6 flex items-center justify-between gap-4 sm:gap-8">
          {/* Zone 1: App Brand */}
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              setView('all');
              setCategory('ទាំងអស់');
            }}
            className="text-lg sm:text-xl font-bold tracking-tight text-[#09090B] dark:text-white whitespace-nowrap shrink-0"
            style={{ fontFamily: 'var(--font-display)' }}
          >
            MekongReel
          </a>

          {/* Zone 2: Inline App Search (Desktop) or Tablet View Switch */}
          <div className="hidden md:flex flex-1 max-w-md items-center">
            {view !== 'download' && (
              <div className="relative w-full">
                <Search className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={desktopSearchRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="ស្វែងរកវីដេអូក្នុងកម្មវិធី... (/)"
                  aria-label="ស្វែងរកវីដេអូ"
                  className="w-full min-h-[38px] pl-10 pr-4 py-1.5 text-sm bg-zinc-100/80 dark:bg-zinc-900 border border-transparent dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-500 rounded-xl focus:bg-white dark:focus:bg-zinc-950 focus:border-[#E4E4E7] dark:focus:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-[#E11D48] transition-colors"
                />
              </div>
            )}
          </div>

          {/* Zone 3: Install App + Dark Mode + Primary Post CTA */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? 'ប្តូរទៅ Light Mode' : 'បើក Dark Mode'}
              title={isDark ? 'ប្តូរទៅ Light Mode (D)' : 'បើក Dark Mode (D)'}
              className="w-10 h-10 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-900 text-[#52525B] dark:text-zinc-300 hover:text-[#09090B] dark:hover:text-white hover:bg-zinc-50 dark:hover:bg-zinc-800 inline-flex items-center justify-center transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
            >
              {isDark ? (
                <Sun className="w-4 h-4 text-amber-400" />
              ) : (
                <Moon className="w-4 h-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => openPostModal('upload')}
              title="បង្ហោះវីដេអូ (N)"
              className="min-h-[40px] px-3.5 sm:px-4 py-2 rounded-xl bg-[#E11D48] text-white text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 hover:bg-rose-700 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-950"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>បង្ហោះវីដេអូ</span>
            </button>
          </div>
        </div>
      </header>

      {/* Web App Body: Left App Sidebar (Desktop) + Main App Workspace */}
      <div className="flex-1 max-w-[1440px] w-full mx-auto flex">
        {/* Desktop App Sidebar */}
        <aside
          aria-label="ម៉ឺនុយកម្មវិធី"
          className="hidden lg:flex flex-col justify-between w-64 shrink-0 border-r border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-950/60 px-4 py-6 sticky top-16 h-[calc(100vh-4rem)] overflow-y-auto"
        >
          <div className="space-y-6">
            {/* Primary Views */}
            <nav className="space-y-1">
              <p className="px-3 pb-1.5 text-xs font-medium text-[#52525B] dark:text-zinc-500">
                បណ្ណាល័យ
              </p>
              {navItems.map((item) => {
                const Icon = item.icon;
                const active = view === item.key;
                return (
                  <button
                    key={item.key}
                    type="button"
                    onClick={() => setView(item.key)}
                    className={`w-full min-h-[42px] px-3 py-2 rounded-xl text-sm font-medium flex items-center justify-between gap-3 transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B]'
                        : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-900'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2.5">
                      <Icon className="w-4 h-4 shrink-0" />
                      <span>{item.label}</span>
                    </span>
                    {typeof item.count === 'number' && (
                      <span
                        className={`text-xs font-mono tabular-nums ${
                          active
                            ? 'text-white/80 dark:text-[#09090B]/70'
                            : 'text-zinc-400 dark:text-zinc-500'
                        }`}
                      >
                        {item.count}
                      </span>
                    )}
                  </button>
                );
              })}
            </nav>

            {/* Quick Create / Capture */}
            <div className="pt-4 border-t border-[#E4E4E7] dark:border-zinc-800 space-y-1">
              <p className="px-3 pb-1.5 text-xs font-medium text-[#52525B] dark:text-zinc-500">
                សកម្មភាពរហ័ស
              </p>
              <button
                type="button"
                onClick={() => openPostModal('upload')}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl text-sm font-medium text-[#09090B] dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900 flex items-center gap-2.5 transition-colors whitespace-nowrap"
              >
                <Upload className="w-4 h-4 text-[#E11D48] shrink-0" />
                <span>ជ្រើសវីដេអូបង្ហោះ</span>
              </button>
              <button
                type="button"
                onClick={() => openPostModal('record')}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl text-sm font-medium text-[#09090B] dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900 flex items-center gap-2.5 transition-colors whitespace-nowrap"
              >
                <Camera className="w-4 h-4 text-[#E11D48] shrink-0" />
                <span>ថតវីដេអូផ្ទាល់</span>
              </button>
              <button
                type="button"
                onClick={() => openPostModal('link', 'x')}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl text-sm font-medium text-[#09090B] dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900 flex items-center gap-2.5 transition-colors whitespace-nowrap"
              >
                <Share2 className="w-4 h-4 text-[#E11D48] shrink-0" />
                <span>ចែករំលែកពី X.com</span>
              </button>
              <button
                type="button"
                onClick={() => openPostModal('link')}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl text-sm font-medium text-[#09090B] dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900 flex items-center gap-2.5 transition-colors whitespace-nowrap"
              >
                <Link2 className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
                <span>ដាក់តំណភ្ជាប់</span>
              </button>
            </div>
          </div>

          {/* App Storage & Summary Strip */}
          <div className="pt-4 border-t border-[#E4E4E7] dark:border-zinc-800 space-y-2.5 px-2">
            <p className="text-xs font-medium text-[#52525B] dark:text-zinc-500">
              ស្ថិតិកម្មវិធី
            </p>
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#52525B] dark:text-zinc-400">វីដេអូសរុប</span>
                <span className="font-mono font-semibold tabular-nums text-[#09090B] dark:text-white">
                  {totalStats.count}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#52525B] dark:text-zinc-400">ទស្សនាសរុប</span>
                <span className="font-mono font-semibold tabular-nums text-[#09090B] dark:text-white">
                  {totalStats.views}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#52525B] dark:text-zinc-400">ចូលចិត្ត</span>
                <span className="font-mono font-semibold tabular-nums text-[#09090B] dark:text-white">
                  {totalStats.likes}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#52525B] dark:text-zinc-400">ទំហំផ្ទុក</span>
                <span className="font-mono font-semibold tabular-nums text-[#09090B] dark:text-white">
                  {totalStats.storageLabel}
                </span>
              </div>
            </div>
          </div>
        </aside>

        {/* Main Scrollable App Viewport */}
        <main className="flex-1 min-w-0 px-4 sm:px-6 lg:px-8 py-5 sm:py-7 pb-24 lg:pb-10 space-y-6">
          {/* App Workspace Header + Quick Actions */}
          <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-[#E4E4E7] dark:border-zinc-800">
            <div>
              <h1
                className="text-xl sm:text-2xl font-bold tracking-tight text-[#09090B] dark:text-white"
                style={{ fontFamily: 'var(--font-display)' }}
              >
                {VIEW_TITLES[view]}
              </h1>
              <p className="text-xs sm:text-sm text-[#52525B] dark:text-zinc-400 mt-0.5 tabular-nums">
                វីដេអូ {totalStats.count} · {totalStats.views} ទស្សនា ·{' '}
                {totalStats.storageLabel} បានរក្សាទុកអចិន្ត្រៃយ៍
              </p>
            </div>

            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => openPostModal('upload')}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>បង្ហោះឯកសារ</span>
              </button>
              <button
                type="button"
                onClick={() => openPostModal('record')}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Camera className="w-3.5 h-3.5 text-[#E11D48]" />
                <span>ថតផ្ទាល់</span>
              </button>
              <button
                type="button"
                onClick={() => openPostModal('link', 'x')}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Share2 className="w-3.5 h-3.5 text-[#E11D48]" />
                <span>ចែករំលែកពី X.com</span>
              </button>
              <button
                type="button"
                onClick={() => openPostModal('link')}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Link2 className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                <span>ដាក់តំណ</span>
              </button>
            </div>
          </section>

          {/* Local Vault Auto-Restore Notice */}
          {restorableEntries.length > 0 && (
            <div className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
              <div className="flex items-start gap-3">
                <FolderSync className="w-5 h-5 text-[#E11D48] shrink-0 mt-0.5" />
                <div>
                  <p className="text-sm font-semibold text-[#09090B] dark:text-white">
                    រកឃើញវីដេអូបម្រុងទុកចំនួន {restorableEntries.length} ក្នុងឃ្លាំងឧបករណ៍របស់អ្នក
                  </p>
                  <p className="text-xs text-[#52525B] dark:text-zinc-400 mt-0.5">
                    ចុចស្ដារឡើងវិញដើម្បីបញ្ជូនវីដេអូទាំងនេះទៅកាន់បញ្ជីមេវិញដោយមិនបាត់បង់។
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={restoring}
                onClick={handleRestoreVault}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#E11D48] text-white text-xs font-medium hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {restoring ? 'កំពុងស្ដារ...' : 'ស្ដារវីដេអូឡើងវិញ'}
              </button>
            </div>
          )}

          {view === 'download' ? (
            <VideoDownloadHub
              videos={videos}
              initialUrl={sharedDownloadUrl}
              onOpenVideo={handleOpenVideo}
              onVideoSaved={(newVideo) => setVideos((prev) => [newVideo, ...prev])}
            />
          ) : (
            <>
              {/* Workspace Filter Toolbar */}
              <section className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  {/* Mobile Search (visible below md when header search is hidden) */}
                  <div className="relative flex-1 md:hidden">
                    <Search className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      ref={mobileSearchRef}
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="ស្វែងរកតាមចំណងជើង ឬឈ្មោះ..."
                      className="w-full min-h-[44px] pl-10 pr-4 py-2 text-sm bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                    />
                  </div>

                  {/* Category Tabs */}
                  <div className="flex items-center gap-1.5 overflow-x-auto pb-1 flex-1">
                    {CATEGORIES.map((cat) => (
                      <button
                        key={cat}
                        type="button"
                        onClick={() => setCategory(cat)}
                        className={`min-h-[40px] px-3.5 py-1.5 rounded-xl text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          category === cat
                            ? 'bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B]'
                            : 'bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white hover:bg-zinc-50 dark:hover:bg-zinc-800'
                        }`}
                      >
                        {cat}
                      </button>
                    ))}
                  </div>

                  {/* Sort Select & Clear History */}
                  <div className="flex items-center gap-2.5 shrink-0">
                    {view === 'history' && totalStats.historyCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setWatchHistory(clearWatchHistory());
                          showToast({
                            type: 'info',
                            message: 'បានសម្អាតប្រវត្តិទស្សនាទាំងអស់',
                          });
                        }}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs font-medium text-rose-600 dark:text-rose-400 inline-flex items-center gap-1.5 hover:bg-rose-100 dark:hover:bg-rose-950/70 transition-colors whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>សម្អាតប្រវត្តិ</span>
                      </button>
                    )}
                    <label
                      htmlFor="sort-select"
                      className="text-xs text-[#52525B] dark:text-zinc-400 shrink-0"
                    >
                      តម្រៀប៖
                    </label>
                    <select
                      id="sort-select"
                      value={sortOrder}
                      onChange={(e) => setSortOrder(e.target.value as SortOrder)}
                      className="min-h-[40px] px-3 py-1.5 text-xs sm:text-sm bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                    >
                      <option value="newest">
                        {view === 'history' ? 'ទស្សនាថ្មីៗបំផុត' : 'ថ្មីបំផុត'}
                      </option>
                      <option value="views">ទស្សនាច្រើនបំផុត</option>
                      <option value="likes">ចូលចិត្តច្រើនបំផុត</option>
                    </select>
                  </div>
                </div>
              </section>

              {/* Video Feed */}
              <section aria-live="polite">
                {loading ? (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                    {[1, 2, 3].map((n) => (
                      <div
                        key={n}
                        className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl overflow-hidden animate-pulse"
                      >
                        <div className="aspect-video bg-zinc-200 dark:bg-zinc-800" />
                        <div className="p-5 space-y-3">
                          <div className="h-3 w-1/3 bg-zinc-200 dark:bg-zinc-800 rounded" />
                          <div className="h-5 w-4/5 bg-zinc-200 dark:bg-zinc-800 rounded" />
                          <div className="h-3 w-2/3 bg-zinc-200 dark:bg-zinc-800 rounded" />
                        </div>
                      </div>
                    ))}
                  </div>
                ) : loadError ? (
                  <div className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-10 text-center space-y-4">
                    <p className="text-sm font-medium text-rose-600 dark:text-rose-400">
                      {loadError}
                    </p>
                    <button
                      type="button"
                      onClick={fetchVideos}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] text-xs font-medium inline-flex items-center gap-2 hover:bg-zinc-800 dark:hover:bg-white"
                    >
                      <RefreshCw className="w-4 h-4" />
                      <span>ព្យាយាមម្តងទៀត</span>
                    </button>
                  </div>
                ) : filteredVideos.length === 0 ? (
                  <div className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12 items-stretch">
                    <div className="md:col-span-5 h-52 md:h-auto bg-zinc-100 dark:bg-zinc-800">
                      <img
                        src="/src/assets/images/empty_reel_showcase_1795877883380.jpg"
                        alt="មិនទាន់មានវីដេអូ"
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="md:col-span-7 p-6 sm:p-8 flex flex-col justify-center space-y-4">
                      <h2 className="text-lg sm:text-xl font-semibold text-[#09090B] dark:text-white">
                        {videos.length === 0
                          ? 'មិនទាន់មានវីដេអូត្រូវបានបង្ហោះនៅឡើយទេ'
                          : view === 'history'
                            ? 'មិនទាន់មានប្រវត្តិទស្សនានៅឡើយទេ'
                            : 'រកមិនឃើញវីដេអូតាមលក្ខខណ្ឌស្វែងរកនេះទេ'}
                      </h2>
                      <p className="text-sm text-[#52525B] dark:text-zinc-400 leading-relaxed max-w-lg">
                        {videos.length === 0
                          ? 'ចាប់ផ្តើមបង្ហោះវីដេអូដំបូងរបស់អ្នកឥឡូវនេះ។ រាល់វីដេអូដែលអ្នកបង្ហោះ នឹងត្រូវរក្សាទុកជាអចិន្ត្រៃយ៍ដោយមិនបាត់បង់ឡើយ។'
                          : view === 'history'
                            ? 'រាល់វីដេអូដែលអ្នកបានចុចទស្សនា នឹងត្រូវរក្សាទុកនៅទីនេះដោយស្វ័យប្រវត្តិ ដើម្បីងាយស្រួលបើកមើលឡើងវិញ។'
                            : 'សាកល្បងផ្លាស់ប្តូរពាក្យស្វែងរក ឬជ្រើសរើសប្រភេទ "ទាំងអស់" ដើម្បីមើលវីដេអូផ្សេងទៀត។'}
                      </p>
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() => openPostModal('upload')}
                          className="min-h-[40px] px-4 py-2 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-2 hover:bg-rose-700 transition-colors"
                        >
                          <Plus className="w-4 h-4" />
                          <span>បង្ហោះវីដេអូដំបូង</span>
                        </button>
                        {videos.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setView('all');
                              setCategory('ទាំងអស់');
                              setSearchQuery('');
                            }}
                            className="min-h-[40px] px-4 py-2 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 text-xs font-medium text-[#09090B] dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800"
                          >
                            បង្ហាញវីដេអូទាំងអស់
                          </button>
                        )}
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
                    {filteredVideos.map((video) => (
                      <VideoCard
                        key={video.id}
                        video={video}
                        isSaved={savedIds.includes(video.id)}
                        isLiked={video.likedBy.includes(voterId)}
                        watchProgress={watchProgressMap[video.id] ?? 0}
                        onOpen={handleOpenVideo}
                        onToggleLike={handleToggleLike}
                        onToggleSave={handleToggleSave}
                        onShare={setShareVideo}
                        onDelete={handleDeleteVideo}
                      />
                    ))}
                  </div>
                )}
              </section>
            </>
          )}
        </main>
      </div>

      {/* Mobile & Tablet Fixed Bottom App Tab Bar */}
      <nav
        aria-label="ម៉ឺនុយខាងក្រោម"
        className="fixed bottom-0 left-0 right-0 z-40 lg:hidden bg-white/95 dark:bg-zinc-950/95 backdrop-blur-md border-t border-[#E4E4E7] dark:border-zinc-800 pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-6 h-16 items-center px-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = view === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => setView(item.key)}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-xl transition-colors ${
                  active
                    ? 'text-[#E11D48]'
                    : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 sm:w-5 sm:h-5 shrink-0" />
                <span className="text-[10px] sm:text-[11px] font-medium whitespace-nowrap leading-none">
                  {item.mobileLabel}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      <OfflineBanner />

      <PostVideoModal
        isOpen={postModalOpen}
        initialMode={postInitialMode}
        initialLinkPlatform={postInitialPlatform}
        onClose={() => setPostModalOpen(false)}
        onSuccess={(newVideo) => {
          setVideos((prev) => [newVideo, ...prev]);
          setPostModalOpen(false);
          setView('all');
          setCategory('ទាំងអស់');
          showToast({
            type: 'success',
            message: 'បានបង្ហោះវីដេអូថ្មីដោយជោគជ័យ',
          });
        }}
      />

      <VideoPlayerModal
        video={activeVideo}
        isLiked={activeVideo ? activeVideo.likedBy.includes(voterId) : false}
        isSaved={activeVideo ? savedIds.includes(activeVideo.id) : false}
        isPip={isVideoPip}
        onTogglePip={() => setIsVideoPip((prev) => !prev)}
        onClose={() => {
          setActiveVideoId(null);
          setIsVideoPip(false);
        }}
        onToggleLike={handleToggleLike}
        onToggleSave={handleToggleSave}
        onCommentAdded={handleCommentAdded}
        onVideoUpdated={handleVideoUpdated}
        onVideoDeleted={handleVideoDeleted}
        onShare={setShareVideo}
        onWatchProgress={handleWatchProgress}
      />

      <ShareVideoModal
        video={shareVideo}
        onClose={() => setShareVideo(null)}
      />
    </div>
  );
}
