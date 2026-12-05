import {
  Bookmark,
  Download,
  Film,
  Flame,
  FolderLock,
  FolderSync,
  HardDrive,
  HardDriveDownload,
  History,
  Languages,
  Link2,
  MessageCircle,
  Moon,
  PlayCircle,
  Plus,
  RefreshCw,
  Search,
  Share2,
  ShieldCheck,
  Sun,
  Trash2,
  Upload,
  User,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { ChangeEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { DirectPlayerHub } from './components/DirectPlayerHub';
import { OfflineBanner } from './components/OfflineBanner';
import { PostVideoModal } from './components/PostVideoModal';
import { PrivateFolderPickerModal } from './components/PrivateFolderPickerModal';
import { NetworkModeFilter, PrivateFolderView } from './components/PrivateFolderView';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ShareVideoModal } from './components/ShareVideoModal';
import { useToast } from './components/ToastProvider';
import { UserProfileModal } from './components/UserProfileModal';
import { VideoCard } from './components/VideoCard';
import { VideoDownloadHub } from './components/VideoDownloadHub';
import { VideoMessagesHub } from './components/VideoMessagesHub';
import { VideoPlayerModal } from './components/VideoPlayerModal';
import { useKeyboardShortcuts } from './hooks/useKeyboardShortcuts';
import { useOnlineStatus } from './hooks/useOnlineStatus';
import { useLanguage } from './lib/i18n';
import {
  assignVideoToPrivateFolder,
  getAllPrivateFolderMap,
  getPrivateFolderNamesMap,
  PRIVATE_FOLDER_IDS,
  PrivateFolderId,
  removePrivateVideoId,
  setPrivateFolderName,
} from './lib/privateFolder';
import {
  clearWatchHistory,
  ensurePersistentStorage,
  exportVaultBackupJson,
  formatFileSize,
  getAllLocalVaultEntries,
  getAllWatchProgressMap,
  getCachedVideosFeed,
  getCreatorToken,
  getPublicAppOrigin,
  getSavedVideoIds,
  getUserDeletedIds,
  getUserProfile,
  getVoterId,
  getWatchHistoryEntries,
  markUserDeletedId,
  parseVaultBackupJson,
  recordWatchHistory,
  removeFromLocalVault,
  removeSavedVideoId,
  removeVideoWatchProgress,
  removeWatchHistoryItem,
  saveVideoPostToVault,
  setCachedVideosFeed,
  toggleSavedVideoId,
  triggerBlobDownload,
  vaultEntryToVideoPost,
  WatchHistoryEntry,
} from './lib/vault';
import { uploadVideoResilient } from './lib/videoUpload';
import {
  LocalVaultEntry,
  UserProfile,
  VideoCategory,
  VideoComment,
  VideoMessage,
  VideoPost,
  VideoSourceType,
} from './types';

type FeedView =
  | 'all'
  | 'offline'
  | 'private'
  | 'trending'
  | 'mine'
  | 'saved'
  | 'messages'
  | 'player'
  | 'history'
  | 'download';
type SortOrder =
  | 'newest'
  | 'oldest'
  | 'size_desc'
  | 'size_asc'
  | 'views'
  | 'likes';
type DateFilter = 'all' | 'today' | 'week' | 'month';
type SizeFilter = 'all' | 'small' | 'medium' | 'large';

const CATEGORIES: VideoCategory[] = [
  'ទាំងអស់',
  'វីដេអូខ្លី',
  'តន្ត្រី',
  'អប់រំ',
  'កម្សាន្ត',
  'បច្ចេកវិទ្យា',
  'ទេសចរណ៍',
];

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
    [
      'all',
      'offline',
      'private',
      'trending',
      'mine',
      'saved',
      'messages',
      'player',
      'history',
      'download',
    ].includes(viewParam)
  ) {
    return viewParam;
  }
  return 'all';
}

export default function App() {
  const [videos, setVideos] = useState<VideoPost[]>(() => getCachedVideosFeed());
  const [loading, setLoading] = useState<boolean>(
    () => getCachedVideosFeed().length === 0
  );
  const [loadError, setLoadError] = useState('');

  const [view, setView] = useState<FeedView>(() => getInitialFeedView());
  const [sharedDownloadUrl] = useState<string>(() => extractUrlFromShareParams());
  const [category, setCategory] = useState<VideoCategory>('ទាំងអស់');
  const [searchQuery, setSearchQuery] = useState<string>(() => {
    if (typeof window === 'undefined') return '';
    return new URLSearchParams(window.location.search).get('q')?.trim() || '';
  });
  const [sortOrder, setSortOrder] = useState<SortOrder>('newest');
  const [dateFilter, setDateFilter] = useState<DateFilter>('all');
  const [sizeFilter, setSizeFilter] = useState<SizeFilter>('all');

  const isOnline = useOnlineStatus();
  const [savedIds, setSavedIds] = useState<string[]>(() => getSavedVideoIds());
  const [privateFolderMap, setPrivateFolderMap] = useState<
    Record<string, PrivateFolderId>
  >(() => getAllPrivateFolderMap());
  const [activePrivateFolderId, setActivePrivateFolderId] =
    useState<PrivateFolderId>('pf-1');
  const [unlockedPrivateFolders, setUnlockedPrivateFolders] = useState<
    Set<PrivateFolderId>
  >(() => new Set());
  const [privateFolderNames, setPrivateFolderNames] = useState<
    Record<PrivateFolderId, string>
  >(() => getPrivateFolderNamesMap());
  const [uploadToPrivateFolderId, setUploadToPrivateFolderId] =
    useState<PrivateFolderId | null>(null);
  const [privatePickerVideo, setPrivatePickerVideo] = useState<VideoPost | null>(
    null
  );
  const [networkFilter, setNetworkFilter] = useState<NetworkModeFilter>('all');
  const [offlineBlobIds, setOfflineBlobIds] = useState<Set<string>>(() => new Set());
  const [cachingAllOffline, setCachingAllOffline] = useState(false);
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
  const [ephemeralVideo, setEphemeralVideo] = useState<VideoPost | null>(null);
  const [isVideoPip, setIsVideoPip] = useState(false);
  const [shareVideo, setShareVideo] = useState<VideoPost | null>(null);
  const [prefillMessageVideo, setPrefillMessageVideo] = useState<VideoPost | null>(null);
  const [messages, setMessages] = useState<VideoMessage[]>([]);
  const [loadingMessages, setLoadingMessages] = useState<boolean>(true);
  const [messagesError, setMessagesError] = useState('');
  const [userProfile, setUserProfile] = useState<UserProfile>(() => getUserProfile());
  const [profileModalOpen, setProfileModalOpen] = useState(false);

  const [restorableEntries, setRestorableEntries] = useState<LocalVaultEntry[]>(
    []
  );
  const [restoring, setRestoring] = useState(false);
  const [vaultSummary, setVaultSummary] = useState({
    total: 0,
    offlineBlobs: 0,
    persistent: false,
  });
  const [savingAllVault, setSavingAllVault] = useState(false);
  const [importingBackup, setImportingBackup] = useState(false);
  const importBackupInputRef = useRef<HTMLInputElement | null>(null);
  const autoMirroredIdsRef = useRef<Set<string>>(new Set());
  const [isDark, setIsDark] = useState<boolean>(() =>
    typeof document !== 'undefined'
      ? document.documentElement.classList.contains('dark')
      : false
  );
  const desktopSearchRef = useRef<HTMLInputElement | null>(null);
  const mobileSearchRef = useRef<HTMLInputElement | null>(null);
  const { showToast } = useToast();
  const { lang, isEn, setLang, toggleLang, t, categoryLabel } = useLanguage();

  const viewTitles = useMemo<Record<FeedView, string>>(
    () => ({
      all: t('បណ្ណាល័យវីដេអូ', 'Video Library'),
      offline: t('កន្លែង Online & Offline', 'Online & Offline Vault'),
      private: t('Private Folders (ថតឯកជនទាំង ៦)', 'Private Folders (6 Vaults)'),
      trending: t('វីដេអូពេញនិយម', 'Trending Videos'),
      mine: t('វីដេអូរបស់ខ្ញុំ', 'My Videos'),
      saved: t('កន្លែងសេវវីដេអូ (រក្សាទុកអចិន្ត្រៃយ៍)', 'Saved Vault (Permanent Storage)'),
      messages: t('កន្លែងសារវីដេអូ', 'Video Messages'),
      player: t('កន្លែងចាក់វីដេអូដោយផ្ទាល់', 'Direct Video Player'),
      history: t('ប្រវត្តិទស្សនា', 'Watch History'),
      download: t('យកវីដេអូ និងទាញយក', 'Grab & Download'),
    }),
    [t]
  );

  const handleToggleLanguage = useCallback(() => {
    const next = lang === 'km' ? 'en' : 'km';
    toggleLang();
    showToast({
      type: 'info',
      message:
        next === 'en' ? 'Language switched to English' : 'បានប្តូរភាសាទៅ ខ្មែរ',
    });
  }, [lang, toggleLang, showToast]);

  const refreshVaultStats = useCallback(async () => {
    const [entries, persistent] = await Promise.all([
      getAllLocalVaultEntries(),
      ensurePersistentStorage(),
    ]);
    const deletedSet = new Set(getUserDeletedIds());
    const activeEntries = entries.filter((e) => !deletedSet.has(e.id));
    const offlineSet = new Set<string>();
    for (const entry of activeEntries) {
      if (entry.videoBlob && entry.videoBlob.size > 0) {
        offlineSet.add(entry.id);
      }
    }
    setOfflineBlobIds(offlineSet);
    setVaultSummary({
      total: activeEntries.length,
      offlineBlobs: offlineSet.size,
      persistent,
    });
  }, []);

  const toggleTheme = useCallback(() => {
    setIsDark((prev) => {
      const next = !prev;
      document.documentElement.classList.toggle('dark', next);
      const themeMeta = document.querySelector('meta[name="theme-color"]');
      if (themeMeta) {
        themeMeta.setAttribute('content', next ? '#09090B' : '#FAFAFA');
      }
      try {
        localStorage.setItem('cloudvideo2026_theme', next ? 'dark' : 'light');
      } catch {
        // Ignore storage errors
      }
      showToast({
        type: 'info',
        message: next
          ? t('បានបើក Dark Mode', 'Dark Mode enabled')
          : t('បានប្តូរទៅ Light Mode', 'Light Mode enabled'),
      });
      return next;
    });
  }, [showToast, t]);

  const restoreVaultEntries = useCallback(
    async (entries: LocalVaultEntry[], silent = false) => {
      if (entries.length === 0) return;
      setRestoring(true);
      const restored: VideoPost[] = [];
      const failed: LocalVaultEntry[] = [];
      const serverDeletedIds: string[] = [];
      try {
        for (const entry of entries) {
          try {
            let needsFileUpload = !entry.videoUrl || entry.videoUrl.startsWith('blob:');

            if (entry.videoUrl && !entry.videoUrl.startsWith('blob:')) {
              const syncRes = await fetch('/api/videos/sync-metadata', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-creator-token': entry.creatorToken,
                },
                body: JSON.stringify({
                  id: entry.id,
                  title: entry.title,
                  description: entry.description || '',
                  category: entry.category,
                  authorName: entry.authorName,
                  sourceType: entry.sourceType,
                  videoUrl: entry.videoUrl,
                  thumbnailUrl:
                    entry.thumbnailUrl && !entry.thumbnailUrl.startsWith('blob:')
                      ? entry.thumbnailUrl
                      : undefined,
                  embedUrl: entry.embedUrl,
                  embedProvider: entry.embedProvider,
                  mimeType: entry.mimeType,
                  fileSize: entry.fileSize,
                  durationSeconds: entry.durationSeconds,
                  views: entry.views,
                  likedBy: entry.likedBy,
                  createdAt: entry.createdAt,
                  creatorToken: entry.creatorToken,
                }),
              });

              if (syncRes.status === 410) {
                markUserDeletedId(entry.id);
                void removeFromLocalVault(entry.id);
                serverDeletedIds.push(entry.id);
                continue;
              }

              if (syncRes.ok) {
                const syncData = (await syncRes.json()) as {
                  video?: VideoPost;
                  needsFileRestore?: boolean;
                };
                if (syncData.video && !syncData.needsFileRestore) {
                  restored.push(syncData.video);
                  continue;
                }
                if (syncData.needsFileRestore) {
                  needsFileUpload = true;
                }
              } else if (syncRes.status === 409) {
                needsFileUpload = true;
              }
            }

            if (needsFileUpload && entry.videoBlob) {
              const ext = entry.mimeType?.includes('mp4')
                ? 'mp4'
                : entry.mimeType?.includes('quicktime')
                ? 'mov'
                : 'webm';
              try {
                const restoredPost = await uploadVideoResilient({
                  id: entry.id,
                  file: entry.videoBlob,
                  fileName: `${entry.id}.${ext}`,
                  thumbnailBlob: entry.thumbnailBlob,
                  title: entry.title,
                  description: entry.description || '',
                  category: entry.category,
                  authorName: entry.authorName,
                  sourceType: entry.sourceType === 'record' ? 'record' : 'upload',
                  creatorToken: entry.creatorToken,
                  durationSeconds: entry.durationSeconds,
                });
                restored.push(restoredPost);
                void saveVideoPostToVault(restoredPost);
              } catch {
                failed.push(entry);
              }
            } else if (
              entry.sourceType === 'link' &&
              entry.videoUrl &&
              !entry.videoUrl.startsWith('blob:')
            ) {
              const res = await fetch('/api/videos/link', {
                method: 'POST',
                headers: {
                  'Content-Type': 'application/json',
                  'x-creator-token': entry.creatorToken,
                },
                body: JSON.stringify({
                  id: entry.id,
                  title: entry.title,
                  description: entry.description || '',
                  category: entry.category,
                  authorName: entry.authorName,
                  videoUrl: entry.videoUrl,
                  thumbnailUrl:
                    entry.thumbnailUrl && !entry.thumbnailUrl.startsWith('blob:')
                      ? entry.thumbnailUrl
                      : undefined,
                  creatorToken: entry.creatorToken,
                }),
              });
              if (res.ok) {
                const data = await res.json();
                restored.push(data.video as VideoPost);
              } else {
                failed.push(entry);
              }
            } else if (needsFileUpload) {
              failed.push(entry);
            }
          } catch {
            failed.push(entry);
          }
        }
        if (restored.length > 0 || serverDeletedIds.length > 0) {
          const deletedLookup = new Set(serverDeletedIds);
          setVideos((prev) => {
            const byId = new Map(
              prev
                .filter((v) => !deletedLookup.has(v.id))
                .map((v) => [v.id, v])
            );
            for (const item of restored) {
              byId.set(item.id, item);
            }
            const nextList = Array.from(byId.values()).sort(
              (a, b) =>
                new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
            );
            setCachedVideosFeed(nextList);
            return nextList;
          });
          setRestorableEntries(failed);
          if (restored.length > 0 && !silent) {
            showToast({
              type: 'success',
              message: t(
                `បានរក្សាស្ដារវីដេអូចំនួន ${restored.length} ឡើងវិញដោយជោគជ័យ`,
                `Successfully restored ${restored.length} videos from vault`
              ),
            });
          }
        } else {
          setRestorableEntries(failed);
        }
      } finally {
        setRestoring(false);
      }
    },
    [showToast, t]
  );

  const fetchVideos = useCallback(async () => {
    if (getCachedVideosFeed().length === 0) {
      setLoading(true);
    }
    setLoadError('');
    try {
      const creatorToken = getCreatorToken();
      const [res, vaultEntries] = await Promise.all([
        fetch('/api/videos', {
          headers: { 'x-creator-token': creatorToken },
        }),
        getAllLocalVaultEntries(),
      ]);
      if (!res.ok) {
        throw new Error(
          t('មិនអាចទាញយកបញ្ជីវីដេអូបានទេ', 'Could not load video library')
        );
      }
      const data = await res.json();
      const serverVideos = Array.isArray(data.videos)
        ? (data.videos as VideoPost[])
        : [];
      const deletedIds = new Set(getUserDeletedIds());
      const savedSet = new Set(getSavedVideoIds());
      const vaultMap = new Map(vaultEntries.map((e) => [e.id, e]));

      // Merge server videos + IndexedDB Save Vault + cached feed so videos NEVER vanish
      const mergedMap = new Map<string, VideoPost>();
      const missingOnServer: LocalVaultEntry[] = [];
      const missingIds = new Set<string>();
      const toAutoMirror: VideoPost[] = [];

      for (const sv of serverVideos) {
        if (deletedIds.has(sv.id)) continue;
        const vaultEntry = vaultMap.get(sv.id);

        if (sv.needsFileRestore) {
          if (vaultEntry?.videoBlob) {
            const vaultPost = vaultEntryToVideoPost(vaultEntry, creatorToken);
            mergedMap.set(sv.id, {
              ...sv,
              videoUrl: vaultPost.videoUrl,
              thumbnailUrl: sv.thumbnailUrl || vaultPost.thumbnailUrl,
              needsFileRestore: false,
            });
            if (!missingIds.has(sv.id)) {
              missingOnServer.push(vaultEntry);
              missingIds.add(sv.id);
            }
          } else {
            mergedMap.set(sv.id, sv);
          }
          continue;
        }

        mergedMap.set(sv.id, sv);
        if (
          !autoMirroredIdsRef.current.has(sv.id) &&
          (!vaultEntry || !vaultEntry.videoBlob) &&
          (!sv.fileSize || sv.fileSize <= 110 * 1024 * 1024) &&
          (sv.isOwner || savedSet.has(sv.id) || sv.sourceType !== 'link')
        ) {
          toAutoMirror.push(sv);
        }
      }

      const vaultSavedIds: string[] = [];
      for (const entry of vaultEntries) {
        if (deletedIds.has(entry.id)) continue;
        if (entry.savedToVault) {
          vaultSavedIds.push(entry.id);
        }
        if (!mergedMap.has(entry.id)) {
          mergedMap.set(entry.id, vaultEntryToVideoPost(entry, creatorToken));
          if (
            !missingIds.has(entry.id) &&
            (entry.videoBlob || (entry.videoUrl && !entry.videoUrl.startsWith('blob:')))
          ) {
            missingOnServer.push(entry);
            missingIds.add(entry.id);
          }
        }
      }
      if (vaultSavedIds.length > 0) {
        setSavedIds((prev) => {
          const combined = Array.from(new Set([...vaultSavedIds, ...prev]));
          if (combined.length === prev.length) return prev;
          try {
            localStorage.setItem('cloudvideo2026_saved_ids', JSON.stringify(combined));
          } catch {
            // Ignore
          }
          return combined;
        });
      }

      const cachedFeed = getCachedVideosFeed();
      for (const cached of cachedFeed) {
        if (deletedIds.has(cached.id) || mergedMap.has(cached.id)) continue;
        if (cached.sourceType === 'link' || cached.isOwner || savedSet.has(cached.id)) {
          mergedMap.set(cached.id, cached);
          void saveVideoPostToVault(cached);
          if (
            cached.videoUrl &&
            !cached.videoUrl.startsWith('blob:') &&
            !missingIds.has(cached.id)
          ) {
            missingOnServer.push({
              id: cached.id,
              title: cached.title,
              description: cached.description || '',
              category: cached.category,
              authorName: cached.authorName,
              sourceType: cached.sourceType,
              videoUrl: cached.videoUrl,
              embedProvider: cached.embedProvider,
              embedUrl: cached.embedUrl,
              thumbnailUrl:
                cached.thumbnailUrl && !cached.thumbnailUrl.startsWith('blob:')
                  ? cached.thumbnailUrl
                  : undefined,
              mimeType: cached.mimeType,
              fileSize: cached.fileSize,
              durationSeconds: cached.durationSeconds,
              views: cached.views,
              likes: cached.likes,
              likedBy: cached.likedBy,
              createdAt: cached.createdAt,
              creatorToken: cached.isOwner ? creatorToken : 'saved-vault-copy',
            });
            missingIds.add(cached.id);
          }
        }
      }

      const mergedVideos = Array.from(mergedMap.values()).sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );
      setVideos(mergedVideos);
      setCachedVideosFeed(mergedVideos);

      // Deep-link support (?v=id) immediately (never expose locked private folders)
      const params = new URLSearchParams(window.location.search);
      const targetId = params.get('v');
      const currentPrivateMap = getAllPrivateFolderMap();
      if (targetId && mergedMap.has(targetId) && !currentPrivateMap[targetId]) {
        setActiveVideoId(targetId);
        setWatchHistory(recordWatchHistory(targetId));
      }

      if (missingOnServer.length > 0) {
        void restoreVaultEntries(missingOnServer, true);
      } else {
        setRestorableEntries([]);
      }

      if (toAutoMirror.length > 0) {
        void (async () => {
          for (const sv of toAutoMirror.slice(0, 2)) {
            autoMirroredIdsRef.current.add(sv.id);
            await saveVideoPostToVault(sv, { cacheMediaBlob: true });
          }
          void refreshVaultStats();
        })();
      }
      void refreshVaultStats();
    } catch (err) {
      if (getCachedVideosFeed().length === 0) {
        setLoadError(
          err instanceof Error
            ? err.message
            : t('មានបញ្ហាក្នុងការភ្ជាប់ម៉ាស៊ីនមេ', 'Failed to connect to server')
        );
      }
    } finally {
      setLoading(false);
    }
  }, [restoreVaultEntries, refreshVaultStats, t]);

  const fetchMessages = useCallback(async () => {
    setLoadingMessages(true);
    setMessagesError('');
    try {
      const res = await fetch('/api/messages', {
        headers: { 'x-creator-token': getCreatorToken() },
      });
      if (!res.ok) {
        throw new Error(
          t('មិនអាចទាញយកប្រអប់សារវីដេអូបានទេ', 'Could not load video messages')
        );
      }
      const data = await res.json();
      setMessages(Array.isArray(data.messages) ? (data.messages as VideoMessage[]) : []);
    } catch (err) {
      setMessagesError(
        err instanceof Error
          ? err.message
          : t('មានបញ្ហាក្នុងការទាញយកសារវីដេអូ', 'Error loading video messages')
      );
    } finally {
      setLoadingMessages(false);
    }
  }, [t]);

  useEffect(() => {
    fetchVideos();
    void fetchMessages();
  }, [fetchVideos, fetchMessages]);

  useEffect(() => {
    setCachedVideosFeed(videos);
  }, [videos]);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.title = `Cloud Video 2026 — ${viewTitles[view]}`;
    }
  }, [view, viewTitles]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const base = getPublicAppOrigin();
    const canonicalHref = activeVideoId
      ? `${base}/?v=${encodeURIComponent(activeVideoId)}`
      : view === 'download'
        ? `${base}/download`
        : view === 'messages'
          ? `${base}/?view=messages`
          : view === 'player'
            ? `${base}/?view=player`
            : view === 'offline'
              ? `${base}/?view=offline`
              : view === 'private'
                ? `${base}/?view=private`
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
    await restoreVaultEntries(restorableEntries, false);
  }

  function openPostModal(
    mode: VideoSourceType,
    platform: 'default' | 'x' = 'default',
    targetPrivateFolderId: PrivateFolderId | null = null
  ) {
    setUploadToPrivateFolderId(targetPrivateFolderId);
    setPostInitialMode(mode);
    setPostInitialPlatform(platform);
    setPostModalOpen(true);
  }

  async function handleOpenVideo(video: VideoPost) {
    const ownerFolder = privateFolderMap[video.id];
    if (ownerFolder && !unlockedPrivateFolders.has(ownerFolder)) {
      const folderLabel = privateFolderNames[ownerFolder] || ownerFolder;
      setActivePrivateFolderId(ownerFolder);
      setView('private');
      showToast({
        type: 'info',
        message: t(
          `សូមបញ្ចូលលេខ PIN របស់ ${folderLabel} ជាមុន ដើម្បីបើកមើលវីដេអូនេះ`,
          `Enter the PIN for ${folderLabel} first to open this video`
        ),
      });
      return;
    }
    const inLibrary = videos.some((v) => v.id === video.id);
    setEphemeralVideo(inLibrary ? null : video);
    setActiveVideoId(video.id);
    setIsVideoPip(false);
    setWatchHistory(recordWatchHistory(video.id));
    if (!inLibrary) return;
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
      message: wasLiked
        ? t('បានដកការចូលចិត្តវិញ', 'Removed like')
        : t('បានចុចចូលចិត្តវីដេអូ', 'Liked video'),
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
    const targetVideo = videos.find((v) => v.id === videoId);
    if (targetVideo) {
      void saveVideoPostToVault(targetVideo, {
        cacheMediaBlob: !wasSaved,
        markSaved: !wasSaved,
      }).then(() => void refreshVaultStats());
    }
    showToast({
      type: wasSaved ? 'info' : 'success',
      message: wasSaved
        ? t('បានដកវីដេអូចេញពីកន្លែងសេវវីដេអូ', 'Removed video from Saved')
        : t(
            'បានសេវវីដេអូចូលក្នុងកន្លែងរក្សាទុកអចិន្ត្រៃយ៍ (មិនរលុបបាត់)',
            'Saved video to permanent storage vault'
          ),
    });
  }

  function handleTogglePrivate(videoId: string) {
    const target =
      videos.find((v) => v.id === videoId) ||
      (ephemeralVideo && ephemeralVideo.id === videoId ? ephemeralVideo : null);
    if (!target) return;
    setPrivatePickerVideo(target);
  }

  function handleAssignToPrivateFolder(videoId: string, folderId: PrivateFolderId) {
    const nextMap = assignVideoToPrivateFolder(videoId, folderId);
    setPrivateFolderMap(nextMap);
    const targetVideo = videos.find((v) => v.id === videoId);
    if (targetVideo) {
      void saveVideoPostToVault(targetVideo, {
        cacheMediaBlob: true,
        markSaved: true,
      }).then(() => void refreshVaultStats());
    }
    if (activeVideoId === videoId && !unlockedPrivateFolders.has(folderId)) {
      setActiveVideoId(null);
      setIsVideoPip(false);
    }
    const folderLabel = privateFolderNames[folderId] || folderId;
    showToast({
      type: 'success',
      message: t(
        `បានដាក់វីដេអូចូល ${folderLabel} ដោយជោគជ័យ`,
        `Moved video to ${folderLabel}`
      ),
    });
  }

  function handleRemoveFromPrivateFolder(videoId: string) {
    const nextMap = removePrivateVideoId(videoId);
    setPrivateFolderMap(nextMap);
    showToast({
      type: 'info',
      message: t(
        'បានដកវីដេអូចេញពីថតឯកជន ត្រឡប់ទៅបញ្ជីទូទៅ',
        'Removed video from Private Folder back to public library'
      ),
    });
  }

  async function handleCacheOffline(video: VideoPost) {
    if (video.sourceType === 'link' && video.embedProvider !== 'direct') {
      showToast({
        type: 'info',
        message: t(
          'តំណគេហទំព័រខាងក្រៅនេះទស្សនាបានតែពេល Online ប៉ុណ្ណោះ',
          'External link embeds can only be watched online'
        ),
      });
      return;
    }
    const savedEntry = await saveVideoPostToVault(video, {
      cacheMediaBlob: true,
      markSaved: true,
    });
    await refreshVaultStats();
    if (savedEntry?.videoBlob) {
      showToast({
        type: 'success',
        message: t(
          'បានរក្សាទុកសម្រាប់ទស្សនា Offline រួចរាល់',
          'Saved for offline playback'
        ),
      });
    } else {
      showToast({
        type: 'error',
        message: t(
          'មិនអាចរក្សាទុក Offline បានទេ (ឯកសារធំពេក ឬប្រភពមិនអនុញ្ញាត)',
          'Unable to cache offline (file too large or source blocked)'
        ),
      });
    }
  }

  async function handleCacheAllOffline() {
    if (cachingAllOffline) return;
    setCachingAllOffline(true);
    let newlyCached = 0;
    try {
      for (const v of publicVideos) {
        if (offlineBlobIds.has(v.id)) continue;
        if (v.sourceType === 'link' && v.embedProvider !== 'direct') continue;
        const entry = await saveVideoPostToVault(v, {
          cacheMediaBlob: true,
          markSaved: true,
        });
        if (entry?.videoBlob) {
          newlyCached += 1;
        }
      }
      await refreshVaultStats();
      showToast({
        type: newlyCached > 0 ? 'success' : 'info',
        message:
          newlyCached > 0
            ? t(
                `បានរក្សាទុកវីដេអូចំនួន ${newlyCached} សម្រាប់មើល Offline`,
                `Cached ${newlyCached} video(s) for offline playback`
              )
            : t(
                'វីដេអូដែលអាចរក្សាទុកបានទាំងអស់ មានសម្រាប់ Offline រួចហើយ',
                'All cacheable videos are already available offline'
              ),
      });
    } finally {
      setCachingAllOffline(false);
    }
  }

  async function handleSaveAllToVault() {
    if (videos.length === 0 || savingAllVault) return;
    setSavingAllVault(true);
    try {
      const nextSaved = new Set(savedIds);
      for (const v of videos) {
        nextSaved.add(v.id);
        await saveVideoPostToVault(v, {
          cacheMediaBlob: true,
          markSaved: true,
        });
      }
      const nextList = Array.from(nextSaved);
      try {
        localStorage.setItem('cloudvideo2026_saved_ids', JSON.stringify(nextList));
      } catch {
        // Ignore storage errors
      }
      setSavedIds(nextList);
      await refreshVaultStats();
      showToast({
        type: 'success',
        message: t(
          `បានសេវវីដេអូទាំង ${videos.length} ចូលកន្លែងរក្សាទុកដោយសុវត្ថិភាព`,
          `Safely backed up all ${videos.length} video(s) to vault`
        ),
      });
    } finally {
      setSavingAllVault(false);
    }
  }

  function handleExportBackup() {
    const json = exportVaultBackupJson(videos, savedIds);
    const dateStamp = new Date().toISOString().slice(0, 10);
    triggerBlobDownload(
      new Blob([json], { type: 'application/json' }),
      `Cloud-Video-2026-Backup-${dateStamp}.json`
    );
    showToast({
      type: 'success',
      message: t(
        'បាននាំចេញឯកសារបម្រុងទុកវីដេអូ (.json) ដោយជោគជ័យ',
        'Exported video backup file (.json)'
      ),
    });
  }

  async function handleImportBackupFile(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportingBackup(true);
    try {
      const text = await file.text();
      const parsed = parseVaultBackupJson(text);
      if (!parsed || parsed.videos.length === 0) {
        showToast({
          type: 'error',
          message: t(
            'ឯកសារបម្រុងទុកមិនត្រឹមត្រូវ ឬមិនមានទិន្នន័យវីដេអូ',
            'Invalid backup file or no video data found'
          ),
        });
        return;
      }

      const nextSaved = Array.from(new Set([...savedIds, ...parsed.savedIds]));
      try {
        localStorage.setItem('cloudvideo2026_saved_ids', JSON.stringify(nextSaved));
      } catch {
        // Ignore
      }
      setSavedIds(nextSaved);

      const toSyncLinks: LocalVaultEntry[] = [];
      const creatorToken = getCreatorToken();
      for (const v of parsed.videos) {
        await saveVideoPostToVault(v, {
          cacheMediaBlob: v.embedProvider === 'direct',
          markSaved: true,
        });
        if (v.sourceType === 'link' && v.videoUrl) {
          toSyncLinks.push({
            id: v.id,
            title: v.title,
            description: v.description || '',
            category: v.category,
            authorName: v.authorName,
            sourceType: 'link',
            videoUrl: v.videoUrl,
            embedProvider: v.embedProvider,
            embedUrl: v.embedUrl,
            thumbnailUrl: v.thumbnailUrl,
            createdAt: v.createdAt,
            creatorToken,
          });
        }
      }

      setVideos((prev) => {
        const byId = new Map(prev.map((v) => [v.id, v]));
        for (const v of parsed.videos) {
          if (!byId.has(v.id)) {
            byId.set(v.id, v);
          }
        }
        return Array.from(byId.values()).sort(
          (a, b) =>
            new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
        );
      });

      if (toSyncLinks.length > 0) {
        await restoreVaultEntries(toSyncLinks, true);
      }
      await refreshVaultStats();
      showToast({
        type: 'success',
        message: t(
          `បាននាំចូលវីដេអូចំនួន ${parsed.videos.length} ត្រឡប់មកវិញដោយជោគជ័យ`,
          `Successfully imported ${parsed.videos.length} video(s)`
        ),
      });
    } finally {
      setImportingBackup(false);
    }
  }

  function handleCommentAdded(videoId: string, comment: VideoComment) {
    setVideos((prev) =>
      prev.map((v) =>
        v.id === videoId ? { ...v, comments: [comment, ...v.comments] } : v
      )
    );
    showToast({
      type: 'success',
      message: t('បានបញ្ចេញមតិយោបល់ដោយជោគជ័យ', 'Comment posted'),
    });
  }

  function handleVideoUpdated(updated: VideoPost) {
    setVideos((prev) => prev.map((v) => (v.id === updated.id ? updated : v)));
    showToast({
      type: 'success',
      message: t('បានកែប្រែព័ត៌មានវីដេអូដោយជោគជ័យ', 'Video details updated'),
    });
  }

  function handleVideoDeleted(videoId: string) {
    markUserDeletedId(videoId);
    setVideos((prev) => prev.filter((v) => v.id !== videoId));
    setSavedIds(removeSavedVideoId(videoId));
    setPrivateFolderMap(removePrivateVideoId(videoId));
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
    void refreshVaultStats();
    showToast({
      type: 'success',
      message: t('បានលុបវីដេអូដោយជោគជ័យ', 'Video deleted'),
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
        throw new Error(data.error || t('មិនអាចលុបវីដេអូបានទេ', 'Failed to delete video'));
      }
      await removeFromLocalVault(videoId);
      handleVideoDeleted(videoId);
    } catch (err) {
      showToast({
        type: 'error',
        message:
          err instanceof Error
            ? err.message
            : t('មានបញ្ហាក្នុងការលុបវីដេអូ', 'Error deleting video'),
      });
    }
  }

  const handleWatchProgress = useCallback((videoId: string, progress: number) => {
    setWatchProgressMap((prev) =>
      prev[videoId] === progress ? prev : { ...prev, [videoId]: progress }
    );
  }, []);

  const privateIdSet = useMemo(
    () => new Set(Object.keys(privateFolderMap)),
    [privateFolderMap]
  );

  const publicVideos = useMemo(
    () => videos.filter((v) => !privateIdSet.has(v.id)),
    [videos, privateIdSet]
  );

  const folderVideoCounts = useMemo(() => {
    const counts = {} as Record<PrivateFolderId, number>;
    for (const id of PRIVATE_FOLDER_IDS) {
      counts[id] = 0;
    }
    for (const v of videos) {
      const folderId = privateFolderMap[v.id];
      if (folderId) {
        counts[folderId] = (counts[folderId] || 0) + 1;
      }
    }
    return counts;
  }, [videos, privateFolderMap]);

  const activeFolderVideos = useMemo(
    () => videos.filter((v) => privateFolderMap[v.id] === activePrivateFolderId),
    [videos, privateFolderMap, activePrivateFolderId]
  );

  const totalPrivateCount = useMemo(
    () => videos.filter((v) => privateIdSet.has(v.id)).length,
    [videos, privateIdSet]
  );

  const activeVideo = useMemo(() => {
    const candidate =
      videos.find((v) => v.id === activeVideoId) ||
      (ephemeralVideo && ephemeralVideo.id === activeVideoId ? ephemeralVideo : null);
    if (!candidate) return null;
    const ownerFolder = privateFolderMap[candidate.id];
    if (ownerFolder && !unlockedPrivateFolders.has(ownerFolder)) {
      return null;
    }
    return candidate;
  }, [videos, activeVideoId, ephemeralVideo, privateFolderMap, unlockedPrivateFolders]);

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
    const order: FeedView[] = [
      'all',
      'offline',
      'private',
      'trending',
      'mine',
      'saved',
      'messages',
      'history',
      'download',
      'player',
    ];
    if (order[idx]) {
      setView(order[idx]);
    }
  }, []);

  useKeyboardShortcuts({
    hasActiveVideo: Boolean(activeVideo) && !isVideoPip,
    isPostModalOpen: postModalOpen || profileModalOpen || Boolean(privatePickerVideo),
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
    let offlineCount = 0;
    let onlineCount = 0;
    let offlineBytes = 0;
    for (const v of publicVideos) {
      views += v.views;
      likes += v.likes;
      bytes += v.fileSize || 0;
      if (v.isOwner) mineCount += 1;
      if (savedIds.includes(v.id)) savedCount += 1;
      if (watchHistoryMap.has(v.id)) historyCount += 1;
      if (offlineBlobIds.has(v.id)) {
        offlineCount += 1;
        offlineBytes += v.fileSize || 0;
      } else {
        onlineCount += 1;
      }
    }
    return {
      count: publicVideos.length,
      mineCount,
      savedCount,
      historyCount,
      offlineCount,
      onlineCount,
      privateCount: totalPrivateCount,
      views,
      likes,
      storageLabel: bytes > 0 ? formatFileSize(bytes) : '0 MB',
      offlineStorageLabel: offlineBytes > 0 ? formatFileSize(offlineBytes) : '0 MB',
    };
  }, [publicVideos, totalPrivateCount, savedIds, watchHistoryMap, offlineBlobIds]);

  const filteredVideos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const now = Date.now();
    const list = publicVideos.filter((v) => {
      if (view === 'mine' && !v.isOwner) return false;
      if (view === 'saved' && !savedIds.includes(v.id)) return false;
      if (view === 'history' && !watchHistoryMap.has(v.id)) return false;
      if (networkFilter === 'offline' && !offlineBlobIds.has(v.id)) return false;
      if (networkFilter === 'online' && offlineBlobIds.has(v.id)) return false;
      if (category !== 'ទាំងអស់' && v.category !== category) return false;

      if (dateFilter !== 'all') {
        const createdMs = new Date(v.createdAt).getTime();
        const ageMs = now - createdMs;
        if (dateFilter === 'today' && ageMs > 24 * 60 * 60 * 1000) return false;
        if (dateFilter === 'week' && ageMs > 7 * 24 * 60 * 60 * 1000) return false;
        if (dateFilter === 'month' && ageMs > 30 * 24 * 60 * 60 * 1000) return false;
      }

      if (sizeFilter !== 'all') {
        const bytes = v.fileSize || 0;
        if (sizeFilter === 'small' && (bytes <= 0 || bytes >= 10 * 1024 * 1024)) {
          return false;
        }
        if (
          sizeFilter === 'medium' &&
          (bytes < 10 * 1024 * 1024 || bytes > 50 * 1024 * 1024)
        ) {
          return false;
        }
        if (sizeFilter === 'large' && bytes <= 50 * 1024 * 1024) {
          return false;
        }
      }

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
      if (effectiveSort === 'oldest') {
        return new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime();
      }
      if (effectiveSort === 'size_desc') {
        return (b.fileSize || 0) - (a.fileSize || 0);
      }
      if (effectiveSort === 'size_asc') {
        const aSize = a.fileSize && a.fileSize > 0 ? a.fileSize : Number.MAX_SAFE_INTEGER;
        const bSize = b.fileSize && b.fileSize > 0 ? b.fileSize : Number.MAX_SAFE_INTEGER;
        return aSize - bSize;
      }
      if (effectiveSort === 'views') return b.views - a.views;
      if (effectiveSort === 'likes') return b.likes - a.likes;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
  }, [
    publicVideos,
    view,
    savedIds,
    watchHistoryMap,
    networkFilter,
    offlineBlobIds,
    category,
    dateFilter,
    sizeFilter,
    searchQuery,
    sortOrder,
  ]);

  const navItems: Array<{
    key: FeedView;
    label: string;
    mobileLabel: string;
    icon: typeof Film;
    count?: number;
  }> = [
    {
      key: 'all',
      label: t('ទាំងអស់', 'All Videos'),
      mobileLabel: t('ទាំងអស់', 'All'),
      icon: Film,
      count: totalStats.count,
    },
    {
      key: 'offline',
      label: 'Online & Offline',
      mobileLabel: 'Offline',
      icon: isOnline ? Wifi : WifiOff,
      count: totalStats.offlineCount,
    },
    {
      key: 'private',
      label: t('Private Folders (6)', 'Private Folders (6)'),
      mobileLabel: t('ឯកជន', 'Private'),
      icon: FolderLock,
      count: totalStats.privateCount,
    },
    {
      key: 'trending',
      label: t('ពេញនិយម', 'Trending'),
      mobileLabel: t('ពេញនិយម', 'Trending'),
      icon: Flame,
    },
    {
      key: 'mine',
      label: t('វីដេអូខ្ញុំ', 'My Videos'),
      mobileLabel: t('ខ្ញុំ', 'Mine'),
      icon: User,
      count: totalStats.mineCount,
    },
    {
      key: 'saved',
      label: t('សេវវីដេអូ', 'Saved'),
      mobileLabel: t('សេវទុក', 'Saved'),
      icon: Bookmark,
      count: totalStats.savedCount,
    },
    {
      key: 'messages',
      label: t('សារវីដេអូ', 'Messages'),
      mobileLabel: t('សារ', 'Messages'),
      icon: MessageCircle,
      count: messages.length,
    },
    {
      key: 'history',
      label: t('ប្រវត្តិទស្សនា', 'History'),
      mobileLabel: t('ប្រវត្តិ', 'History'),
      icon: History,
      count: totalStats.historyCount,
    },
    {
      key: 'download',
      label: t('យកវីដេអូ', 'Download'),
      mobileLabel: t('យកវីដេអូ', 'Download'),
      icon: Download,
    },
  ];

  const mobileBottomNavItems = navItems.filter((item) =>
    ['all', 'offline', 'private', 'saved', 'messages', 'download'].includes(item.key)
  );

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
            Cloud Video 2026
          </a>

          {/* Zone 2: Inline App Search (Desktop) or Tablet View Switch */}
          <div className="hidden md:flex flex-1 max-w-md items-center">
            {view !== 'download' && view !== 'messages' && view !== 'player' && (
              <div className="relative w-full">
                <Search className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  ref={desktopSearchRef}
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={t(
                    'ស្វែងរកវីដេអូក្នុងកម្មវិធី... (/)',
                    'Search videos... (/)'
                  )}
                  aria-label={t('ស្វែងរកវីដេអូ', 'Search videos')}
                  className="w-full min-h-[38px] pl-10 pr-4 py-1.5 text-sm bg-zinc-100/80 dark:bg-zinc-900 border border-transparent dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-500 rounded-xl focus:bg-white dark:focus:bg-zinc-950 focus:border-[#E4E4E7] dark:focus:border-zinc-700 focus:outline-none focus:ring-2 focus:ring-[#E11D48] transition-colors"
                />
              </div>
            )}
          </div>

          {/* Zone 3: Install App + User Profile + Language + Dark Mode + Primary Post CTA */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />

            <button
              type="button"
              onClick={() => setProfileModalOpen(true)}
              aria-label={t('ទម្រង់អ្នកប្រើប្រាស់', 'User profile')}
              title={
                userProfile.displayName || t('ទម្រង់អ្នកប្រើប្រាស់', 'User profile')
              }
              className="min-h-[40px] px-2.5 sm:px-3 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-900 text-[#09090B] dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 inline-flex items-center gap-2 text-xs font-medium transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
            >
              {userProfile.avatarUrl ? (
                <img
                  src={userProfile.avatarUrl}
                  alt={userProfile.displayName || t('ទម្រង់ខ្ញុំ', 'Profile')}
                  className="w-6 h-6 rounded-full object-cover border border-zinc-200 dark:border-zinc-700 shrink-0"
                />
              ) : (
                <User className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
              )}
              <span className="hidden sm:inline max-w-[96px] truncate">
                {userProfile.displayName || t('ទម្រង់ខ្ញុំ', 'Profile')}
              </span>
            </button>

            <button
              type="button"
              onClick={handleToggleLanguage}
              aria-label={t(
                'ប្តូរភាសា (ខ្មែរ / English)',
                'Switch Language (Khmer / English)'
              )}
              title={t(
                'ប្តូរភាសា (ខ្មែរ / English)',
                'Switch Language (Khmer / English)'
              )}
              className="min-h-[40px] px-2.5 sm:px-3 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-900 text-[#09090B] dark:text-zinc-200 hover:bg-zinc-50 dark:hover:bg-zinc-800 inline-flex items-center gap-1.5 text-xs font-medium whitespace-nowrap transition-colors shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
            >
              <Languages className="w-4 h-4 text-[#E11D48] shrink-0" />
              <span>{isEn ? 'ខ្មែរ' : 'EN'}</span>
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={
                isDark
                  ? t('ប្តូរទៅ Light Mode', 'Switch to Light Mode')
                  : t('បើក Dark Mode', 'Enable Dark Mode')
              }
              title={
                isDark
                  ? t('ប្តូរទៅ Light Mode (D)', 'Switch to Light Mode (D)')
                  : t('បើក Dark Mode (D)', 'Enable Dark Mode (D)')
              }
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
              title={t('បង្ហោះវីដេអូ (N)', 'Post Video (N)')}
              className="min-h-[40px] px-3.5 sm:px-4 py-2 rounded-xl bg-[#E11D48] text-white text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 hover:bg-rose-700 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48] focus-visible:ring-offset-2 dark:focus-visible:ring-offset-zinc-950"
            >
              <Plus className="w-4 h-4 shrink-0" />
              <span>{t('បង្ហោះវីដេអូ', 'Post Video')}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Web App Body: Left App Sidebar (Desktop) + Main App Workspace */}
      <div className="flex-1 max-w-[1440px] w-full mx-auto flex">
        {/* Desktop App Sidebar */}
        <aside
          aria-label={t('ម៉ឺនុយកម្មវិធី', 'App Navigation')}
          className="hidden lg:flex flex-col justify-between w-64 shrink-0 border-r border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-950/60 px-4 py-6 sticky top-16 h-[calc(100vh-4rem)] overflow-y-auto"
        >
          <div className="space-y-6">
            {/* Primary Views */}
            <nav className="space-y-1">
              <p className="px-3 pb-1.5 text-xs font-medium text-[#52525B] dark:text-zinc-500">
                {t('បណ្ណាល័យ', 'Library')}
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
                {t('សកម្មភាពរហ័ស', 'Quick Actions')}
              </p>
              <button
                type="button"
                onClick={() => setView('player')}
                className={`w-full min-h-[40px] px-3 py-2 rounded-xl text-sm font-medium flex items-center gap-2.5 transition-colors whitespace-nowrap ${
                  view === 'player'
                    ? 'bg-[#E11D48] text-white'
                    : 'text-[#09090B] dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900'
                }`}
              >
                <PlayCircle
                  className={`w-4 h-4 shrink-0 ${
                    view === 'player' ? 'text-white' : 'text-[#E11D48]'
                  }`}
                />
                <span>{t('ចាក់វីដេអូផ្ទាល់', 'Direct Player')}</span>
              </button>
              <button
                type="button"
                onClick={() => openPostModal('upload')}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl text-sm font-medium text-[#09090B] dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900 flex items-center gap-2.5 transition-colors whitespace-nowrap"
              >
                <Upload className="w-4 h-4 text-[#E11D48] shrink-0" />
                <span>{t('ជ្រើសវីដេអូបង្ហោះ', 'Upload Video')}</span>
              </button>
              <button
                type="button"
                onClick={() => openPostModal('link', 'x')}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl text-sm font-medium text-[#09090B] dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900 flex items-center gap-2.5 transition-colors whitespace-nowrap"
              >
                <Share2 className="w-4 h-4 text-[#E11D48] shrink-0" />
                <span>{t('ចែករំលែកពី X.com', 'Share from X.com')}</span>
              </button>
              <button
                type="button"
                onClick={() => openPostModal('link')}
                className="w-full min-h-[40px] px-3 py-2 rounded-xl text-sm font-medium text-[#09090B] dark:text-zinc-200 hover:bg-zinc-100 dark:hover:bg-zinc-900 flex items-center gap-2.5 transition-colors whitespace-nowrap"
              >
                <Link2 className="w-4 h-4 text-zinc-500 dark:text-zinc-400 shrink-0" />
                <span>{t('ដាក់តំណភ្ជាប់', 'Add Video Link')}</span>
              </button>
            </div>

            {/* Language Selector */}
            <div className="pt-4 border-t border-[#E4E4E7] dark:border-zinc-800 space-y-2">
              <p className="px-3 text-xs font-medium text-[#52525B] dark:text-zinc-500 flex items-center gap-1.5">
                <Languages className="w-3.5 h-3.5 text-[#E11D48]" />
                <span>{t('ភាសា / Language', 'Language / ភាសា')}</span>
              </p>
              <div className="grid grid-cols-2 p-1 rounded-xl bg-zinc-100 dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 gap-1">
                <button
                  type="button"
                  onClick={() => {
                    if (lang !== 'km') {
                      setLang('km');
                      showToast({
                        type: 'info',
                        message: 'បានប្តូរភាសាទៅ ខ្មែរ',
                      });
                    }
                  }}
                  className={`min-h-[34px] px-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    lang === 'km'
                      ? 'bg-white dark:bg-zinc-800 text-[#09090B] dark:text-white shadow-xs'
                      : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
                  }`}
                >
                  ខ្មែរ
                </button>
                <button
                  type="button"
                  onClick={() => {
                    if (lang !== 'en') {
                      setLang('en');
                      showToast({
                        type: 'info',
                        message: 'Language switched to English',
                      });
                    }
                  }}
                  className={`min-h-[34px] px-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                    lang === 'en'
                      ? 'bg-white dark:bg-zinc-800 text-[#09090B] dark:text-white shadow-xs'
                      : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
                  }`}
                >
                  English
                </button>
              </div>
            </div>
          </div>

          {/* App Storage & Summary Strip */}
          <div className="pt-4 border-t border-[#E4E4E7] dark:border-zinc-800 space-y-2.5 px-2">
            <p className="text-xs font-medium text-[#52525B] dark:text-zinc-500">
              {t('ស្ថិតិកម្មវិធី', 'Library Stats')}
            </p>
            <div className="space-y-1.5 text-xs">
              <div className="flex items-center justify-between">
                <span className="text-[#52525B] dark:text-zinc-400">
                  {t('វីដេអូសរុប', 'Total Videos')}
                </span>
                <span className="font-mono font-semibold tabular-nums text-[#09090B] dark:text-white">
                  {totalStats.count}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#52525B] dark:text-zinc-400">
                  {t('ទស្សនាសរុប', 'Total Views')}
                </span>
                <span className="font-mono font-semibold tabular-nums text-[#09090B] dark:text-white">
                  {totalStats.views}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#52525B] dark:text-zinc-400">
                  {t('ចូលចិត្ត', 'Likes')}
                </span>
                <span className="font-mono font-semibold tabular-nums text-[#09090B] dark:text-white">
                  {totalStats.likes}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="text-[#52525B] dark:text-zinc-400">
                  {t('ទំហំផ្ទុក', 'Storage')}
                </span>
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
                {viewTitles[view]}
              </h1>
              <p className="text-xs sm:text-sm text-[#52525B] dark:text-zinc-400 mt-0.5 tabular-nums">
                {t(
                  `វីដេអូ ${totalStats.count} · ${totalStats.views} ទស្សនា · ${totalStats.storageLabel} បានរក្សាទុកអចិន្ត្រៃយ៍`,
                  `${totalStats.count} videos · ${totalStats.views} views · ${totalStats.storageLabel} stored safely`
                )}
                {view !== 'download' &&
                  view !== 'messages' &&
                  view !== 'player' &&
                  (category !== 'ទាំងអស់' ||
                    dateFilter !== 'all' ||
                    sizeFilter !== 'all' ||
                    searchQuery.trim() !== '') &&
                  t(
                    ` · បង្ហាញ ${filteredVideos.length} លទ្ធផល`,
                    ` · Showing ${filteredVideos.length} result(s)`
                  )}
              </p>
            </div>

            <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setView('player')}
                className={`min-h-[40px] px-3.5 py-2 rounded-xl text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                  view === 'player'
                    ? 'bg-[#E11D48] text-white hover:bg-rose-700'
                    : 'bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800'
                }`}
              >
                <PlayCircle
                  className={`w-3.5 h-3.5 ${
                    view === 'player' ? 'text-white' : 'text-[#E11D48]'
                  }`}
                />
                <span>{t('ចាក់វីដេអូផ្ទាល់', 'Direct Player')}</span>
              </button>
              <button
                type="button"
                onClick={() => openPostModal('upload')}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-800 dark:hover:bg-white transition-colors whitespace-nowrap shrink-0"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>{t('បង្ហោះឯកសារ', 'Upload File')}</span>
              </button>
              <button
                type="button"
                onClick={() => openPostModal('link', 'x')}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Share2 className="w-3.5 h-3.5 text-[#E11D48]" />
                <span>{t('ចែករំលែកពី X.com', 'Share from X.com')}</span>
              </button>
              <button
                type="button"
                onClick={() => openPostModal('link')}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
              >
                <Link2 className="w-3.5 h-3.5 text-zinc-500 dark:text-zinc-400" />
                <span>{t('ដាក់តំណ', 'Add Link')}</span>
              </button>
              <button
                type="button"
                onClick={() => setView('messages')}
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap shrink-0"
              >
                <MessageCircle className="w-3.5 h-3.5 text-[#E11D48]" />
                <span>{t('កន្លែងសារវីដេអូ', 'Video Messages')}</span>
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
                    {t(
                      `រកឃើញវីដេអូបម្រុងទុកចំនួន ${restorableEntries.length} ក្នុងឃ្លាំងឧបករណ៍របស់អ្នក`,
                      `Found ${restorableEntries.length} backed-up video(s) in device vault`
                    )}
                  </p>
                  <p className="text-xs text-[#52525B] dark:text-zinc-400 mt-0.5">
                    {t(
                      'ចុចស្ដារឡើងវិញដើម្បីបញ្ជូនវីដេអូទាំងនេះទៅកាន់បញ្ជីមេវិញដោយមិនបាត់បង់។',
                      'Click restore to sync these videos back to your library.'
                    )}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={restoring}
                onClick={handleRestoreVault}
                className="min-h-[40px] px-4 py-2 rounded-xl bg-[#E11D48] text-white text-xs font-medium hover:bg-rose-700 disabled:opacity-60 whitespace-nowrap shrink-0"
              >
                {restoring
                  ? t('កំពុងស្ដារ...', 'Restoring...')
                  : t('ស្ដារវីដេអូឡើងវិញ', 'Restore Videos')}
              </button>
            </div>
          )}

          {/* Mobile Quick View Switcher */}
          <div className="flex lg:hidden items-center gap-1.5 overflow-x-auto pb-1">
            {[
              { key: 'all' as FeedView, label: t('ទាំងអស់', 'All') },
              {
                key: 'offline' as FeedView,
                label: `Online & Offline (${totalStats.offlineCount})`,
              },
              {
                key: 'private' as FeedView,
                label: `${t('Private Folders 6', 'Private 6')} (${totalStats.privateCount})`,
              },
              { key: 'trending' as FeedView, label: t('ពេញនិយម', 'Trending') },
              { key: 'mine' as FeedView, label: t('វីដេអូខ្ញុំ', 'My Videos') },
              { key: 'history' as FeedView, label: t('ប្រវត្តិ', 'History') },
              { key: 'player' as FeedView, label: t('ចាក់ផ្ទាល់', 'Player') },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => setView(tab.key)}
                className={`min-h-[38px] px-3 py-1.5 rounded-xl text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                  view === tab.key
                    ? 'bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B]'
                    : 'bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#52525B] dark:text-zinc-300'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {view === 'download' ? (
            <VideoDownloadHub
              videos={videos}
              initialUrl={sharedDownloadUrl}
              onOpenVideo={handleOpenVideo}
              onVideoSaved={(newVideo) => {
                setVideos((prev) => [newVideo, ...prev]);
                setSavedIds((prev) =>
                  prev.includes(newVideo.id)
                    ? prev
                    : toggleSavedVideoId(newVideo.id)
                );
                void refreshVaultStats();
              }}
            />
          ) : view === 'messages' ? (
            <VideoMessagesHub
              videos={videos}
              messages={messages}
              loadingMessages={loadingMessages}
              messagesError={messagesError}
              voterId={voterId}
              userProfile={userProfile}
              prefillVideo={prefillMessageVideo}
              onClearPrefillVideo={() => setPrefillMessageVideo(null)}
              onRefreshMessages={fetchMessages}
              onMessageCreated={(newMsg) =>
                setMessages((prev) => [newMsg, ...prev])
              }
              onMessageLiked={(msgId, likes, likedBy) =>
                setMessages((prev) =>
                  prev.map((m) =>
                    m.id === msgId ? { ...m, likes, likedBy } : m
                  )
                )
              }
              onMessageDeleted={(msgId) =>
                setMessages((prev) => prev.filter((m) => m.id !== msgId))
              }
              onOpenVideo={handleOpenVideo}
              onShareVideo={setShareVideo}
              onOpenProfile={() => setProfileModalOpen(true)}
              onOpenRecordOrUpload={(mode) => openPostModal(mode)}
            />
          ) : view === 'player' ? (
            <DirectPlayerHub
              videos={videos}
              onVideoSaved={(newVideo) => {
                setVideos((prev) => [newVideo, ...prev]);
                setSavedIds((prev) =>
                  prev.includes(newVideo.id)
                    ? prev
                    : toggleSavedVideoId(newVideo.id)
                );
                void refreshVaultStats();
              }}
              onOpenFullPlayer={handleOpenVideo}
            />
          ) : view === 'private' ? (
            <PrivateFolderView
              activeFolderId={activePrivateFolderId}
              onSelectFolder={setActivePrivateFolderId}
              folderNames={privateFolderNames}
              onRenameFolder={(folderId, newName) =>
                setPrivateFolderNames(setPrivateFolderName(folderId, newName))
              }
              folderVideoCounts={folderVideoCounts}
              activeFolderVideos={activeFolderVideos}
              offlineBlobIds={offlineBlobIds}
              savedIds={savedIds}
              voterId={voterId}
              watchProgressMap={watchProgressMap}
              isOnline={isOnline}
              unlockedFolderIds={unlockedPrivateFolders}
              onUnlockFolder={(folderId) =>
                setUnlockedPrivateFolders((prev) => {
                  const next = new Set(prev);
                  next.add(folderId);
                  return next;
                })
              }
              onLockFolder={(folderId) =>
                setUnlockedPrivateFolders((prev) => {
                  const next = new Set(prev);
                  next.delete(folderId);
                  return next;
                })
              }
              onLockAllFolders={() => setUnlockedPrivateFolders(new Set())}
              onResetPrivateFolder={(folderId) => {
                setPrivateFolderMap((prev) => {
                  const next: Record<string, PrivateFolderId> = {};
                  for (const [vid, fid] of Object.entries(prev)) {
                    if (fid !== folderId) next[vid] = fid;
                  }
                  return next;
                });
                setUnlockedPrivateFolders((prev) => {
                  const next = new Set(prev);
                  next.delete(folderId);
                  return next;
                });
              }}
              onOpenVideo={handleOpenVideo}
              onToggleLike={handleToggleLike}
              onToggleSave={handleToggleSave}
              onTogglePrivate={handleTogglePrivate}
              onCacheOffline={handleCacheOffline}
              onShare={setShareVideo}
              onDelete={handleDeleteVideo}
              onUploadToPrivate={(folderId) =>
                openPostModal('upload', 'default', folderId)
              }
            />
          ) : (
            <>
              {view === 'offline' && (
                <section className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-4 sm:p-5 space-y-4">
                  <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                    <div className="flex items-start gap-3">
                      <div className="w-10 h-10 rounded-xl bg-zinc-100 dark:bg-zinc-800 text-[#09090B] dark:text-white flex items-center justify-center shrink-0">
                        {isOnline ? (
                          <Wifi className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <WifiOff className="w-5 h-5 text-amber-600 dark:text-amber-400" />
                        )}
                      </div>
                      <div className="space-y-1">
                        <h2 className="text-sm sm:text-base font-semibold text-[#09090B] dark:text-white">
                          {isOnline
                            ? t(
                                'កំពុងភ្ជាប់អ៊ីនធឺណិត (Online & Offline)',
                                'Connected (Online & Offline)'
                              )
                            : t(
                                'គ្មានអ៊ីនធឺណិត — បើកមើលវីដេអូ Offline',
                                'Offline Mode — Playing Cached Videos'
                              )}
                        </h2>
                        <p className="text-xs text-[#52525B] dark:text-zinc-400 leading-relaxed tabular-nums">
                          {t(
                            `Offline ក្នុងឧបករណ៍ ${totalStats.offlineCount} (${totalStats.offlineStorageLabel}) · Online ${totalStats.onlineCount}`,
                            `Cached Offline ${totalStats.offlineCount} (${totalStats.offlineStorageLabel}) · Online ${totalStats.onlineCount}`
                          )}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={cachingAllOffline || publicVideos.length === 0}
                      onClick={() => void handleCacheAllOffline()}
                      className="min-h-[40px] px-4 py-2 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-700 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0"
                    >
                      <HardDriveDownload className="w-4 h-4" />
                      <span>
                        {cachingAllOffline
                          ? t('កំពុងរក្សាទុក Offline...', 'Caching Offline...')
                          : t('រក្សាទុកទាំងអស់សម្រាប់ Offline', 'Save All for Offline')}
                      </span>
                    </button>
                  </div>

                  <div className="pt-3 border-t border-zinc-100 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-3">
                    <div className="inline-flex items-center p-1 rounded-xl bg-zinc-100 dark:bg-zinc-950 border border-[#E4E4E7] dark:border-zinc-800">
                      <button
                        type="button"
                        onClick={() => setNetworkFilter('all')}
                        className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                          networkFilter === 'all'
                            ? 'bg-white dark:bg-zinc-800 text-[#09090B] dark:text-white shadow-xs'
                            : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
                        }`}
                      >
                        {t('ទាំងអស់', 'All')} ({totalStats.count})
                      </button>
                      <button
                        type="button"
                        onClick={() => setNetworkFilter('offline')}
                        className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                          networkFilter === 'offline'
                            ? 'bg-white dark:bg-zinc-800 text-[#09090B] dark:text-white shadow-xs'
                            : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
                        }`}
                      >
                        <HardDrive className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
                        <span>Offline ({totalStats.offlineCount})</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setNetworkFilter('online')}
                        className={`min-h-[36px] px-3 py-1.5 rounded-lg text-xs font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                          networkFilter === 'online'
                            ? 'bg-white dark:bg-zinc-800 text-[#09090B] dark:text-white shadow-xs'
                            : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
                        }`}
                      >
                        <Wifi className="w-3.5 h-3.5 text-[#E11D48]" />
                        <span>Online ({totalStats.onlineCount})</span>
                      </button>
                    </div>

                    <span className="text-xs text-[#52525B] dark:text-zinc-400">
                      {t(
                        'វីដេអូ Offline អាចចាក់បានភ្លាមៗដោយគ្មានអ៊ីនធឺណិត',
                        'Offline videos play instantly without internet'
                      )}
                    </span>
                  </div>
                </section>
              )}
              {view === 'saved' && (
                <section className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="flex items-start gap-3">
                    <div className="w-10 h-10 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-[#E11D48] flex items-center justify-center shrink-0">
                      <ShieldCheck className="w-5 h-5" />
                    </div>
                    <div className="space-y-1">
                      <h2 className="text-sm sm:text-base font-semibold text-[#09090B] dark:text-white">
                        {t(
                          'ឃ្លាំងសេវវីដេអូសុវត្ថិភាព (ការពារកុំឱ្យរលុបបាត់)',
                          'Protected Video Vault (Persistent Storage)'
                        )}
                      </h2>
                      <p className="text-xs text-[#52525B] dark:text-zinc-400 leading-relaxed tabular-nums">
                        {t(
                          `បានការពារវីដេអូ ${vaultSummary.total} · ឯកសារទុកក្នុងឧបករណ៍ ${vaultSummary.offlineBlobs} · `,
                          `Protected ${vaultSummary.total} · Cached on device ${vaultSummary.offlineBlobs} · `
                        )}
                        {vaultSummary.persistent
                          ? t(
                              'ប្រព័ន្ធការពារអចិន្ត្រៃយ៍កំពុងដំណើរការ',
                              'Persistent storage lock active'
                            )
                          : t(
                              'ស្ដារឡើងវិញដោយស្វ័យប្រវត្តិពេលបើកកម្មវិធី',
                              'Auto-restores on app launch'
                            )}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <button
                      type="button"
                      disabled={savingAllVault || videos.length === 0}
                      onClick={() => void handleSaveAllToVault()}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-700 disabled:opacity-60 transition-colors whitespace-nowrap"
                    >
                      <Bookmark className="w-3.5 h-3.5" />
                      <span>
                        {savingAllVault
                          ? t('កំពុងសេវ...', 'Saving...')
                          : t(
                              `សេវវីដេអូទាំងអស់ (${videos.length})`,
                              `Save All (${videos.length})`
                            )}
                      </span>
                    </button>

                    <button
                      type="button"
                      disabled={videos.length === 0}
                      onClick={handleExportBackup}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-[#E4E4E7] dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[#09090B] dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      <Download className="w-3.5 h-3.5" />
                      <span>{t('នាំចេញ (.json)', 'Export (.json)')}</span>
                    </button>

                    <input
                      ref={importBackupInputRef}
                      type="file"
                      accept=".json,application/json"
                      onChange={handleImportBackupFile}
                      className="hidden"
                    />
                    <button
                      type="button"
                      disabled={importingBackup}
                      onClick={() => importBackupInputRef.current?.click()}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl border border-[#E4E4E7] dark:border-zinc-700 bg-white dark:bg-zinc-900 text-[#09090B] dark:text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-50 dark:hover:bg-zinc-800 disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      <span>
                        {importingBackup
                          ? t('កំពុងនាំចូល...', 'Importing...')
                          : t('នាំចូល (.json)', 'Import (.json)')}
                      </span>
                    </button>
                  </div>
                </section>
              )}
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
                      placeholder={t(
                        'ស្វែងរកតាមចំណងជើង ឬឈ្មោះ...',
                        'Search by title or creator...'
                      )}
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
                        {categoryLabel(cat)}
                      </button>
                    ))}
                  </div>

                  {/* Date, File Size Filters & Sort Select */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {view === 'history' && totalStats.historyCount > 0 && (
                      <button
                        type="button"
                        onClick={() => {
                          setWatchHistory(clearWatchHistory());
                          showToast({
                            type: 'info',
                            message: t(
                              'បានសម្អាតប្រវត្តិទស្សនាទាំងអស់',
                              'Cleared watch history'
                            ),
                          });
                        }}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/40 text-xs font-medium text-rose-600 dark:text-rose-400 inline-flex items-center gap-1.5 hover:bg-rose-100 dark:hover:bg-rose-950/70 transition-colors whitespace-nowrap"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                        <span>{t('សម្អាតប្រវត្តិ', 'Clear History')}</span>
                      </button>
                    )}

                    <select
                      aria-label={t('តម្រងតាមកាលបរិច្ឆេទ', 'Filter by date')}
                      value={dateFilter}
                      onChange={(e) => setDateFilter(e.target.value as DateFilter)}
                      className="min-h-[40px] px-3 py-1.5 text-xs sm:text-sm bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                    >
                      <option value="all">{t('កាលបរិច្ឆេទ៖ ទាំងអស់', 'Date: All Time')}</option>
                      <option value="today">{t('ថ្ងៃនេះ (២៤ ម៉ោង)', 'Today (24h)')}</option>
                      <option value="week">{t('៧ ថ្ងៃចុងក្រោយ', 'Last 7 Days')}</option>
                      <option value="month">{t('៣០ ថ្ងៃចុងក្រោយ', 'Last 30 Days')}</option>
                    </select>

                    <select
                      aria-label={t('តម្រងតាមទំហំឯកសារ', 'Filter by file size')}
                      value={sizeFilter}
                      onChange={(e) => setSizeFilter(e.target.value as SizeFilter)}
                      className="min-h-[40px] px-3 py-1.5 text-xs sm:text-sm bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                    >
                      <option value="all">{t('ទំហំឯកសារ៖ ទាំងអស់', 'Size: Any')}</option>
                      <option value="small">{t('តូច (< 10 MB)', 'Small (< 10 MB)')}</option>
                      <option value="medium">{t('មធ្យម (10–50 MB)', 'Medium (10–50 MB)')}</option>
                      <option value="large">{t('ធំ (> 50 MB)', 'Large (> 50 MB)')}</option>
                    </select>

                    <select
                      id="sort-select"
                      aria-label={t('តម្រៀបវីដេអូ', 'Sort videos')}
                      value={sortOrder}
                      onChange={(e) => setSortOrder(e.target.value as SortOrder)}
                      className="min-h-[40px] px-3 py-1.5 text-xs sm:text-sm bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                    >
                      <option value="newest">
                        {view === 'history'
                          ? t('ទស្សនាថ្មីៗបំផុត', 'Recently Watched')
                          : t('កាលបរិច្ឆេទ៖ ថ្មី → ចាស់', 'Date: Newest First')}
                      </option>
                      <option value="oldest">
                        {t('កាលបរិច្ឆេទ៖ ចាស់ → ថ្មី', 'Date: Oldest First')}
                      </option>
                      <option value="size_desc">
                        {t('ទំហំឯកសារ៖ ធំ → តូច', 'Size: Largest First')}
                      </option>
                      <option value="size_asc">
                        {t('ទំហំឯកសារ៖ តូច → ធំ', 'Size: Smallest First')}
                      </option>
                      <option value="views">{t('ទស្សនាច្រើនបំផុត', 'Most Viewed')}</option>
                      <option value="likes">{t('ចូលចិត្តច្រើនបំផុត', 'Most Liked')}</option>
                    </select>

                    <select
                      aria-label={t('តម្រង Online ឬ Offline', 'Filter Online or Offline')}
                      value={networkFilter}
                      onChange={(e) => setNetworkFilter(e.target.value as NetworkModeFilter)}
                      className="min-h-[40px] px-3 py-1.5 text-xs sm:text-sm bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 text-[#09090B] dark:text-zinc-100 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                    >
                      <option value="all">{t('បណ្ដាញ៖ ទាំងអស់', 'Network: All')}</option>
                      <option value="offline">Offline ({totalStats.offlineCount})</option>
                      <option value="online">Online ({totalStats.onlineCount})</option>
                    </select>

                    {(category !== 'ទាំងអស់' ||
                      networkFilter !== 'all' ||
                      dateFilter !== 'all' ||
                      sizeFilter !== 'all' ||
                      sortOrder !== 'newest' ||
                      searchQuery.trim() !== '') && (
                      <button
                        type="button"
                        onClick={() => {
                          setCategory('ទាំងអស់');
                          setNetworkFilter('all');
                          setDateFilter('all');
                          setSizeFilter('all');
                          setSortOrder('newest');
                          setSearchQuery('');
                        }}
                        className="min-h-[40px] px-3 py-1.5 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 bg-white dark:bg-zinc-900 text-xs font-medium text-[#52525B] dark:text-zinc-300 hover:text-[#09090B] dark:hover:text-white hover:bg-zinc-50 dark:hover:bg-zinc-800 transition-colors whitespace-nowrap"
                      >
                        {t('សម្អាតតម្រង', 'Clear Filters')}
                      </button>
                    )}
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
                      <span>{t('ព្យាយាមម្តងទៀត', 'Try Again')}</span>
                    </button>
                  </div>
                ) : filteredVideos.length === 0 ? (
                  <div className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl overflow-hidden grid grid-cols-1 md:grid-cols-12 items-stretch">
                    <div className="md:col-span-5 h-52 md:h-auto bg-zinc-100 dark:bg-zinc-800">
                      <img
                        src="/src/assets/images/empty_reel_showcase_1795877883380.jpg"
                        alt={t('មិនទាន់មានវីដេអូ', 'No videos yet')}
                        referrerPolicy="no-referrer"
                        className="w-full h-full object-cover"
                      />
                    </div>
                    <div className="md:col-span-7 p-6 sm:p-8 flex flex-col justify-center space-y-4">
                      <h2 className="text-lg sm:text-xl font-semibold text-[#09090B] dark:text-white">
                        {publicVideos.length === 0
                          ? t(
                              'មិនទាន់មានវីដេអូសាធារណៈនៅឡើយទេ',
                              'No public videos yet'
                            )
                          : view === 'offline' && networkFilter === 'offline'
                            ? t(
                                'មិនទាន់មានវីដេអូ Offline ក្នុងឧបករណ៍នៅឡើយទេ',
                                'No offline videos cached on this device yet'
                              )
                            : view === 'history'
                              ? t(
                                  'មិនទាន់មានប្រវត្តិទស្សនានៅឡើយទេ',
                                  'No watch history yet'
                                )
                              : t(
                                  'រកមិនឃើញវីដេអូតាមលក្ខខណ្ឌស្វែងរកនេះទេ',
                                  'No videos match your filters'
                                )}
                      </h2>
                      <p className="text-sm text-[#52525B] dark:text-zinc-400 leading-relaxed max-w-lg">
                        {publicVideos.length === 0
                          ? t(
                              'ចាប់ផ្តើមបង្ហោះវីដេអូដំបូងរបស់អ្នកឥឡូវនេះ។ រាល់វីដេអូដែលអ្នកបង្ហោះ នឹងត្រូវរក្សាទុកជាអចិន្ត្រៃយ៍ដោយមិនបាត់បង់ឡើយ។',
                              'Upload your first video now. Every video you post is securely stored in your vault.'
                            )
                          : view === 'offline' && networkFilter === 'offline'
                            ? t(
                                'ចុច "រក្សាទុក Offline ទាំងអស់" ខាងលើ ឬចុចប៊ូតុងទាញយកលើវីដេអូនីមួយៗ ដើម្បីអាចចាក់មើលដោយគ្មានអ៊ីនធឺណិត។',
                                'Tap "Save All for Offline" above or cache individual videos to watch without internet.'
                              )
                            : view === 'history'
                              ? t(
                                  'រាល់វីដេអូដែលអ្នកបានចុចទស្សនា នឹងត្រូវរក្សាទុកនៅទីនេះដោយស្វ័យប្រវត្តិ ដើម្បីងាយស្រួលបើកមើលឡើងវិញ។',
                                  'Videos you watch are automatically logged here so you can resume anytime.'
                                )
                              : t(
                                  'សាកល្បងផ្លាស់ប្តូរពាក្យស្វែងរក ឬជ្រើសរើសប្រភេទ "ទាំងអស់" ដើម្បីមើលវីដេអូផ្សេងទៀត។',
                                  'Try clearing search terms or switching category to "All" to see more videos.'
                                )}
                      </p>
                      <div className="flex flex-wrap items-center gap-3 pt-1">
                        <button
                          type="button"
                          onClick={() => openPostModal('upload')}
                          className="min-h-[40px] px-4 py-2 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-2 hover:bg-rose-700 transition-colors"
                        >
                          <Plus className="w-4 h-4" />
                          <span>{t('បង្ហោះវីដេអូដំបូង', 'Upload First Video')}</span>
                        </button>
                        {publicVideos.length > 0 && (
                          <button
                            type="button"
                            onClick={() => {
                              setView('all');
                              setCategory('ទាំងអស់');
                              setNetworkFilter('all');
                              setDateFilter('all');
                              setSizeFilter('all');
                              setSortOrder('newest');
                              setSearchQuery('');
                            }}
                            className="min-h-[40px] px-4 py-2 rounded-xl border border-[#E4E4E7] dark:border-zinc-800 text-xs font-medium text-[#09090B] dark:text-zinc-100 hover:bg-zinc-50 dark:hover:bg-zinc-800"
                          >
                            {t('បង្ហាញវីដេអូទាំងអស់', 'Show All Videos')}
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
                        isOffline={offlineBlobIds.has(video.id)}
                        isPrivate={privateIdSet.has(video.id)}
                        watchProgress={watchProgressMap[video.id] ?? 0}
                        onOpen={handleOpenVideo}
                        onToggleLike={handleToggleLike}
                        onToggleSave={handleToggleSave}
                        onTogglePrivate={handleTogglePrivate}
                        onCacheOffline={handleCacheOffline}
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
        aria-label={t('ម៉ឺនុយខាងក្រោម', 'Bottom Navigation')}
        className="fixed bottom-0 left-0 right-0 z-40 lg:hidden bg-white/95 dark:bg-zinc-950/95 backdrop-blur-md border-t border-[#E4E4E7] dark:border-zinc-800 pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-6 h-16 items-center px-0.5">
          {mobileBottomNavItems.map((item) => {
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
        onClose={() => {
          setPostModalOpen(false);
          setUploadToPrivateFolderId(null);
        }}
        onSuccess={(newVideo) => {
          setVideos((prev) => [newVideo, ...prev]);
          setSavedIds((prev) =>
            prev.includes(newVideo.id) ? prev : toggleSavedVideoId(newVideo.id)
          );
          const targetFolder =
            uploadToPrivateFolderId ||
            (view === 'private' ? activePrivateFolderId : null);
          if (targetFolder) {
            setPrivateFolderMap(assignVideoToPrivateFolder(newVideo.id, targetFolder));
            setUploadToPrivateFolderId(null);
          }
          void refreshVaultStats();
          setPostModalOpen(false);
          if (view === 'messages') {
            setPrefillMessageVideo(newVideo);
          } else if (targetFolder) {
            setActivePrivateFolderId(targetFolder);
            setView('private');
          } else {
            setView('all');
            setCategory('ទាំងអស់');
          }
          const targetFolderLabel = targetFolder
            ? privateFolderNames[targetFolder] || targetFolder
            : '';
          showToast({
            type: 'success',
            message: targetFolder
              ? t(
                  `បានបង្ហោះវីដេអូចូល ${targetFolderLabel} ដោយសុវត្ថិភាព`,
                  `Posted video safely into ${targetFolderLabel}`
                )
              : t(
                  'បានបង្ហោះ និងសេវវីដេអូទុកដោយសុវត្ថិភាព',
                  'Posted and saved video to vault'
                ),
          });
        }}
      />

      <VideoPlayerModal
        video={activeVideo}
        isLiked={activeVideo ? activeVideo.likedBy.includes(voterId) : false}
        isSaved={activeVideo ? savedIds.includes(activeVideo.id) : false}
        isPrivate={activeVideo ? privateIdSet.has(activeVideo.id) : false}
        isPip={isVideoPip}
        userProfile={userProfile}
        onOpenProfile={() => setProfileModalOpen(true)}
        onTogglePip={() => setIsVideoPip((prev) => !prev)}
        onClose={() => {
          setActiveVideoId(null);
          setIsVideoPip(false);
        }}
        onToggleLike={handleToggleLike}
        onToggleSave={handleToggleSave}
        onTogglePrivate={handleTogglePrivate}
        onCommentAdded={handleCommentAdded}
        onVideoUpdated={handleVideoUpdated}
        onVideoDeleted={handleVideoDeleted}
        onShare={setShareVideo}
        onWatchProgress={handleWatchProgress}
      />

      <ShareVideoModal
        video={shareVideo}
        onClose={() => setShareVideo(null)}
        onSendToMessages={(video) => {
          setPrefillMessageVideo(video);
          setView('messages');
        }}
      />

      <PrivateFolderPickerModal
        isOpen={Boolean(privatePickerVideo)}
        videoTitle={privatePickerVideo?.title || ''}
        currentFolderId={
          privatePickerVideo ? privateFolderMap[privatePickerVideo.id] || null : null
        }
        folderNames={privateFolderNames}
        folderCounts={folderVideoCounts}
        unlockedFolderIds={unlockedPrivateFolders}
        onSelectFolder={(folderId) => {
          if (privatePickerVideo) {
            handleAssignToPrivateFolder(privatePickerVideo.id, folderId);
          }
        }}
        onRemoveFromPrivate={() => {
          if (privatePickerVideo) {
            handleRemoveFromPrivateFolder(privatePickerVideo.id);
          }
        }}
        onClose={() => setPrivatePickerVideo(null)}
      />

      <UserProfileModal
        isOpen={profileModalOpen}
        profile={userProfile}
        onClose={() => setProfileModalOpen(false)}
        onSave={setUserProfile}
      />
    </div>
  );
}
