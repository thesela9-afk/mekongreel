import {
  BookmarkPlus,
  Check,
  CheckCircle2,
  Copy,
  Download,
  ExternalLink,
  FileDown,
  Film,
  Globe,
  ImageDown,
  Link2,
  Loader2,
  Music,
  Play,
  Smartphone,
} from 'lucide-react';
import { FormEvent, useEffect, useState } from 'react';
import {
  copyTextToClipboard,
  downloadVideoWithProgress,
  formatDuration,
  formatFileSize,
  formatRelativeTimeKhmer,
  getCreatorToken,
  getSavedAuthorName,
  parseVideoLinkInfo,
  UniversalLinkInspectResponse,
  VideoDownloadError,
} from '../lib/vault';
import { VideoCategory, VideoPost } from '../types';
import { useToast } from './ToastProvider';

const CATEGORIES: Exclude<VideoCategory, 'ទាំងអស់'>[] = [
  'វីដេអូខ្លី',
  'តន្ត្រី',
  'អប់រំ',
  'កម្សាន្ត',
  'បច្ចេកវិទ្យា',
  'ទេសចរណ៍',
];

function getGoogleDriveDownloadUrl(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    const match = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]{10,80})/);
    const id = match?.[1] || parsed.searchParams.get('id');
    if (id && /^[a-zA-Z0-9_-]{10,80}$/.test(id)) {
      return `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
    }
  } catch {
    // Ignore
  }
  return null;
}

export function getVideoDownloadHref(video: VideoPost): {
  href: string;
  isExternal: boolean;
  label: string;
} {
  if (video.sourceType !== 'link') {
    return {
      href: `/api/videos/${encodeURIComponent(video.id)}/download`,
      isExternal: false,
      label: 'ទាញយកឯកសារ',
    };
  }
  if (video.embedProvider === 'google_drive') {
    return {
      href: getGoogleDriveDownloadUrl(video.videoUrl) || video.videoUrl,
      isExternal: true,
      label: 'ទាញយកពី Drive',
    };
  }
  if (video.embedProvider === 'direct' || video.embedProvider === 'x') {
    return {
      href: `/api/download?url=${encodeURIComponent(video.videoUrl)}&name=${encodeURIComponent(video.title.slice(0, 40) || 'video')}`,
      isExternal: false,
      label: 'ទាញយកវីដេអូ',
    };
  }
  return {
    href: video.videoUrl,
    isExternal: true,
    label: 'បើកប្រភពដើម',
  };
}

interface PublicAppInfo {
  publicUrl: string;
  downloadUrl: string;
  apkDownloadUrl: string;
  apkAvailable: boolean;
}

interface VideoDownloadHubProps {
  videos: VideoPost[];
  initialUrl?: string;
  onOpenVideo: (video: VideoPost) => void;
  onVideoSaved: (video: VideoPost) => void;
}

export function VideoDownloadHub({
  videos,
  initialUrl = '',
  onOpenVideo,
  onVideoSaved,
}: VideoDownloadHubProps) {
  const [urlInput, setUrlInput] = useState(initialUrl);
  const [customTitle, setCustomTitle] = useState('');
  const [category, setCategory] =
    useState<Exclude<VideoCategory, 'ទាំងអស់'>>('កម្សាន្ត');
  const [saving, setSaving] = useState(false);

  const [downloadingLink, setDownloadingLink] = useState(false);
  const [linkProgress, setLinkProgress] = useState(0);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [itemProgress, setItemProgress] = useState(0);

  const [statusMsg, setStatusMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [fallbackHref, setFallbackHref] = useState<string | null>(null);
  const [inspecting, setInspecting] = useState(false);
  const [inspected, setInspected] = useState<UniversalLinkInspectResponse | null>(null);
  const [selectedXIndex, setSelectedXIndex] = useState(0);

  const [publicInfo, setPublicInfo] = useState<PublicAppInfo | null>(null);
  const [copiedKey, setCopiedKey] = useState<'web' | 'apk' | null>(null);
  const { showToast } = useToast();

  useEffect(() => {
    if (initialUrl && initialUrl.trim()) {
      setUrlInput(initialUrl.trim());
    }
  }, [initialUrl]);

  useEffect(() => {
    let cancelled = false;
    fetch('/api/app/public-info')
      .then((res) => (res.ok ? res.json() : null))
      .then((data: PublicAppInfo | null) => {
        if (!cancelled && data) {
          setPublicInfo(data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const linkInfo = parseVideoLinkInfo(urlInput);

  useEffect(() => {
    if (!linkInfo.valid) {
      setInspected(null);
      setInspecting(false);
      setSelectedXIndex(0);
      return;
    }

    let cancelled = false;
    setInspecting(true);
    setSelectedXIndex(linkInfo.videoIndex ?? 0);

    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/links/inspect?url=${encodeURIComponent(urlInput.trim())}`
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as UniversalLinkInspectResponse;
        if (cancelled) return;
        setInspected(data);
        if (typeof linkInfo.videoIndex === 'number' && data.videos?.length) {
          setSelectedXIndex(
            Math.min(linkInfo.videoIndex, Math.max(0, data.videos.length - 1))
          );
        } else {
          setSelectedXIndex(0);
        }
        if (data.title || data.fileName) {
          setCustomTitle((prev) => prev || data.title || data.fileName || '');
        }
      } catch {
        // Fallback cleanly to basic client detection on download
      } finally {
        if (!cancelled) setInspecting(false);
      }
    }, 320);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [urlInput, linkInfo.valid, linkInfo.videoIndex]);

  const xVideos = inspected?.videos || [];
  const activeXVideo = xVideos[selectedXIndex] || xVideos[0];
  const resolvedDirectUrl = activeXVideo?.url || inspected?.directDownloadUrl;
  const resolvedThumbnailUrl =
    activeXVideo?.thumbnailUrl || inspected?.thumbnailUrl || linkInfo.thumbnailUrl;
  const resolvedEmbedUrl = inspected?.embedUrl || linkInfo.embedUrl;
  const mediaType = inspected?.mediaType || 'video';
  const sourceLabel = inspected?.providerLabel || linkInfo.label || 'តំណភ្ជាប់';

  async function handleCopyPublicLink(url: string, key: 'web' | 'apk', msg: string) {
    const ok = await copyTextToClipboard(url);
    if (ok) {
      setCopiedKey(key);
      showToast({ type: 'success', message: msg });
      window.setTimeout(() => setCopiedKey(null), 2000);
    } else {
      showToast({ type: 'error', message: 'មិនអាចចម្លងតំណបានទេ' });
    }
  }

  async function handleDownloadFromLink() {
    if (!linkInfo.valid || downloadingLink) return;
    setErrorMsg('');
    setStatusMsg('');
    setFallbackHref(null);
    setDownloadingLink(true);
    setLinkProgress(5);

    try {
      const targetUrl = resolvedDirectUrl || urlInput.trim();
      await downloadVideoWithProgress({
        sourceType: 'link',
        externalUrl: targetUrl,
        title:
          customTitle.trim() ||
          inspected?.fileName?.replace(/\.[^.]+$/, '') ||
          inspected?.title ||
          sourceLabel ||
          'download',
        mimeType: inspected?.contentType,
        onProgress: (pct) => setLinkProgress(pct),
      });
      setStatusMsg('ទាញយកឯកសារបានជោគជ័យ!');
      showToast({
        type: 'success',
        message: 'ទាញយកឯកសារបានជោគជ័យ',
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'មិនអាចទាញយកឯកសារបានទេ';
      if (err instanceof VideoDownloadError) {
        setErrorMsg(err.message);
        if (err.fallbackUrl) setFallbackHref(err.fallbackUrl);
      } else {
        setErrorMsg(msg);
      }
      showToast({ type: 'error', message: msg });
    } finally {
      setDownloadingLink(false);
    }
  }

  async function handleDownloadStoredVideo(video: VideoPost) {
    if (downloadingId) return;
    setErrorMsg('');
    setStatusMsg('');
    setFallbackHref(null);
    setDownloadingId(video.id);
    setItemProgress(5);

    try {
      await downloadVideoWithProgress({
        videoId: video.id,
        sourceType: video.sourceType,
        externalUrl: video.videoUrl,
        title: video.title,
        mimeType: video.mimeType,
        onProgress: (pct) => setItemProgress(pct),
      });
      setStatusMsg(`បានទាញយក «${video.title}» ដោយជោគជ័យ!`);
      showToast({
        type: 'success',
        message: `បានទាញយក «${video.title}» ដោយជោគជ័យ`,
      });
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'មិនអាចទាញយកវីដេអូបានទេ';
      if (err instanceof VideoDownloadError) {
        setErrorMsg(err.message);
        if (err.fallbackUrl) setFallbackHref(err.fallbackUrl);
      } else {
        setErrorMsg(msg);
      }
      showToast({ type: 'error', message: msg });
    } finally {
      setDownloadingId(null);
    }
  }

  async function handleSaveToSite(e: FormEvent) {
    e.preventDefault();
    setErrorMsg('');
    setStatusMsg('');
    setFallbackHref(null);
    if (!linkInfo.valid) {
      setErrorMsg('សូមបញ្ចូលតំណភ្ជាប់ត្រឹមត្រូវជាមុនសិន។');
      return;
    }

    setSaving(true);
    try {
      const creatorToken = getCreatorToken();
      const title =
        customTitle.trim() || `វីដេអូ ${sourceLabel || 'ថ្មី'}`;
      const videoUrlToSave =
        linkInfo.provider === 'x' || linkInfo.provider === 'youtube' || linkInfo.provider === 'vimeo' || linkInfo.provider === 'google_drive'
          ? urlInput.trim()
          : resolvedDirectUrl || urlInput.trim();
      const res = await fetch('/api/videos/link', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-creator-token': creatorToken,
        },
        body: JSON.stringify({
          title,
          description: '',
          category,
          authorName:
            inspected?.authorName || getSavedAuthorName() || 'អ្នកបង្កើតវីដេអូ',
          videoUrl: videoUrlToSave,
          thumbnailUrl: resolvedThumbnailUrl,
          videoIndex: linkInfo.provider === 'x' ? selectedXIndex : undefined,
          creatorToken,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'មិនអាចរក្សាទុកវីដេអូបានទេ');
      }
      onVideoSaved(data.video as VideoPost);
      setStatusMsg('បានរក្សាទុកចូលក្នុងគេហទំព័រដោយជោគជ័យ!');
      showToast({
        type: 'success',
        message: 'បានរក្សាទុកចូលក្នុងគេហទំព័រដោយជោគជ័យ',
      });
      setUrlInput('');
      setCustomTitle('');
      setInspected(null);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'មានបញ្ហាបច្ចេកទេស';
      setErrorMsg(msg);
      showToast({ type: 'error', message: msg });
    } finally {
      setSaving(false);
    }
  }

  const originFallback =
    typeof window !== 'undefined' ? window.location.origin : '';
  const publicDownloadPageUrl =
    publicInfo?.downloadUrl || `${originFallback}/?view=download`;
  const publicApkUrl =
    publicInfo?.apkDownloadUrl || `${originFallback}/download/mekongreel.apk`;

  return (
    <div className="space-y-8">
      {/* Public Google & Android APK Discovery Strip */}
      <section className="bg-zinc-900 dark:bg-zinc-950 text-white border border-zinc-800 rounded-2xl p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div className="space-y-1.5 max-w-2xl">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-rose-400">
            <Globe className="w-4 h-4 shrink-0" />
            <span>កម្មវិធីទាញយកសាធារណៈ (Google Web &amp; Android APK)</span>
          </div>
          <p className="text-xs sm:text-sm text-zinc-300 leading-relaxed">
            បើកប្រើប្រាស់ និងចែករំលែកតំណទាញយកសាធារណៈសម្រាប់ Google, Browser ឬទូរស័ព្ទ Android APK ដើម្បីឱ្យអ្នកគ្រប់គ្នាទាញយកតំណគ្រប់ប្រភេទដោយសេរី។
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() =>
              void handleCopyPublicLink(
                publicDownloadPageUrl,
                'web',
                'បានចម្លងតំណទាញយកសាធារណៈ (Google / Web)'
              )
            }
            className="min-h-[40px] px-3.5 py-2 rounded-xl bg-white text-[#09090B] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-100 transition-colors whitespace-nowrap"
          >
            {copiedKey === 'web' ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )}
            <span>ចម្លងតំណសាធារណៈ</span>
          </button>

          {publicInfo?.apkAvailable ? (
            <a
              href={publicApkUrl}
              download="MekongReel.apk"
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-700 transition-colors whitespace-nowrap"
            >
              <Smartphone className="w-3.5 h-3.5" />
              <span>ទាញយក APK សាធារណៈ</span>
            </a>
          ) : (
            <a
              href="/api/app/android-project.zip"
              download="MekongReel-Android-Project.zip"
              className="min-h-[40px] px-3.5 py-2 rounded-xl bg-zinc-800 border border-zinc-700 text-zinc-100 text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-700 transition-colors whitespace-nowrap"
            >
              <Smartphone className="w-3.5 h-3.5 text-rose-400" />
              <span>គម្រោង Android APK (.zip)</span>
            </a>
          )}
        </div>
      </section>

      {/* Top Section: Grab / Download Any Link */}
      <section className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="max-w-3xl space-y-2">
          <h2 className="text-xl sm:text-2xl font-bold text-[#09090B] dark:text-white">
            កន្លែងទាញយកតំណគ្រប់ប្រភេទ (វីដេអូ · សំឡេង · រូបភាព · ឯកសារ)
          </h2>
          <p className="text-sm text-[#52525B] dark:text-zinc-400 leading-relaxed">
            បិទភ្ជាប់តំណភ្ជាប់ពី Twitter / X, TikTok, Reddit, Streamable, Google Drive, Dropbox, MediaFire, GitHub ឬតំណផ្ទាល់ MP4, MP3, JPG/PNG, PDF, ZIP, APK ដើម្បីពិនិត្យ និងទាញយកទុកក្នុងឧបករណ៍។
          </p>
        </div>

        <form onSubmit={handleSaveToSite} className="space-y-4">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            <div className="lg:col-span-6">
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                តំណភ្ជាប់គ្រប់ប្រភេទ (URL)
              </label>
              <div className="relative">
                <Link2 className="w-4 h-4 text-zinc-400 dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="url"
                  value={urlInput}
                  onChange={(e) => {
                    setUrlInput(e.target.value);
                    setErrorMsg('');
                    setStatusMsg('');
                    setFallbackHref(null);
                  }}
                  placeholder="https://x.com/..., tiktok.com/..., drive.google.com/..., .mp4, .mp3, .pdf, .zip..."
                  className="w-full min-h-[44px] pl-10 pr-4 py-2 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
                />
              </div>
            </div>

            <div className="lg:col-span-4">
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                ឈ្មោះឯកសារ ឬចំណងជើង
              </label>
              <input
                type="text"
                maxLength={140}
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder="ដាក់ឈ្មោះឯកសារ..."
                className="w-full min-h-[44px] px-3.5 py-2 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
              />
            </div>

            <div className="lg:col-span-2">
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                ប្រភេទ
              </label>
              <select
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as Exclude<VideoCategory, 'ទាំងអស់'>)
                }
                className="w-full min-h-[44px] px-3 py-2 text-sm border border-zinc-300 dark:border-zinc-700 rounded-xl bg-white dark:bg-zinc-950 text-[#09090B] dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {cat}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="text-xs text-[#52525B] dark:text-zinc-400">
              {inspecting ? (
                <span className="font-medium text-amber-600 dark:text-amber-400 inline-flex items-center gap-1.5">
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  <span>កំពុងវិភាគតំណ និងស្វែងរកឯកសារទាញយក...</span>
                </span>
              ) : linkInfo.valid ? (
                <span className="font-medium text-emerald-700 dark:text-emerald-400">
                  រកឃើញប្រភព៖ {sourceLabel}
                  {xVideos.length > 1 ? ` · មាន ${xVideos.length} វីដេអូ` : ''}
                  {inspected?.authorName ? ` · ${inspected.authorName}` : ''}
                  {inspected?.fileName ? ` · ${inspected.fileName}` : ''}
                </span>
              ) : (
                <span>
                  គាំទ្រ៖ Twitter/X · TikTok · Reddit · Dropbox · Drive · MediaFire · MP4 · MP3 · PDF · ZIP · APK
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-3">
              {linkInfo.valid && (
                <button
                  type="button"
                  disabled={downloadingLink}
                  onClick={handleDownloadFromLink}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] text-xs sm:text-sm font-medium inline-flex items-center gap-2 hover:bg-zinc-800 dark:hover:bg-white disabled:opacity-60 transition-colors whitespace-nowrap"
                >
                  {downloadingLink ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" />
                      <span className="tabular-nums">
                        កំពុងទាញយក {linkProgress > 0 ? `${linkProgress}%` : ''}
                      </span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>
                        {mediaType === 'audio'
                          ? 'ទាញយកសំឡេង'
                          : mediaType === 'image'
                            ? 'ទាញយករូបភាព'
                            : mediaType === 'file'
                              ? 'ទាញយកឯកសារ'
                              : 'ទាញយកឥឡូវនេះ'}
                      </span>
                    </>
                  )}
                </button>
              )}

              {linkInfo.valid && resolvedThumbnailUrl && (
                <a
                  href={resolvedThumbnailUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-white dark:bg-zinc-800 border border-[#E4E4E7] dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 text-xs sm:text-sm font-medium inline-flex items-center gap-2 hover:bg-zinc-50 dark:hover:bg-zinc-700 transition-colors whitespace-nowrap"
                >
                  <ImageDown className="w-4 h-4" />
                  <span>យករូបគម្រប</span>
                </a>
              )}

              {(mediaType === 'video' || Boolean(resolvedEmbedUrl)) && (
                <button
                  type="submit"
                  disabled={saving || !linkInfo.valid}
                  className="min-h-[42px] px-4 py-2 rounded-xl bg-[#E11D48] text-white text-xs sm:text-sm font-medium inline-flex items-center gap-2 hover:bg-rose-700 disabled:opacity-50 transition-colors whitespace-nowrap"
                >
                  <BookmarkPlus className="w-4 h-4" />
                  <span>{saving ? 'កំពុងរក្សាទុក...' : 'រក្សាទុកចូលគេហទំព័រ'}</span>
                </button>
              )}
            </div>
          </div>
        </form>

        {linkInfo.valid && linkInfo.provider === 'x' && xVideos.length > 1 && (
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-xs font-medium text-[#52525B] dark:text-zinc-400">
              ជ្រើសរើសវីដេអូក្នុងបង្ហោះនេះ៖
            </span>
            {xVideos.map((v, idx) => (
              <button
                key={v.url}
                type="button"
                onClick={() => setSelectedXIndex(idx)}
                className={`min-h-[34px] px-3 py-1 rounded-lg text-xs font-medium transition-colors ${
                  selectedXIndex === idx
                    ? 'bg-[#09090B] dark:bg-white text-white dark:text-[#09090B]'
                    : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                }`}
              >
                វីដេអូ #{idx + 1}
              </button>
            ))}
          </div>
        )}

        {errorMsg && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 dark:border-rose-900 bg-rose-50 dark:bg-rose-950/50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
          >
            <p className="text-xs font-medium text-rose-700 dark:text-rose-300">{errorMsg}</p>
            {fallbackHref && (
              <a
                href={fallbackHref}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[36px] px-3 py-1.5 rounded-lg bg-white dark:bg-zinc-900 border border-rose-200 dark:border-rose-800 text-xs font-medium text-rose-700 dark:text-rose-300 inline-flex items-center gap-1.5 hover:bg-rose-100 dark:hover:bg-rose-900/50 whitespace-nowrap shrink-0"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>បើកតំណទាញយកផ្ទាល់</span>
              </a>
            )}
          </div>
        )}

        {statusMsg && (
          <div className="rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50 dark:bg-emerald-950/50 px-4 py-3 flex items-center gap-2 text-xs font-medium text-emerald-800 dark:text-emerald-300">
            <CheckCircle2 className="w-4 h-4 shrink-0" />
            <span>{statusMsg}</span>
          </div>
        )}

        {linkInfo.valid && (
          mediaType === 'audio' ? (
            <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 bg-zinc-50 dark:bg-zinc-950 max-w-3xl flex flex-col sm:flex-row sm:items-center gap-4">
              <div className="w-12 h-12 rounded-xl bg-rose-50 dark:bg-rose-950/50 text-[#E11D48] flex items-center justify-center shrink-0">
                <Music className="w-6 h-6" />
              </div>
              <div className="flex-1 min-w-0 space-y-2">
                <p className="text-sm font-semibold text-[#09090B] dark:text-white truncate">
                  {customTitle || inspected?.fileName || sourceLabel}
                </p>
                <audio
                  key={resolvedDirectUrl || urlInput.trim()}
                  src={resolvedDirectUrl || urlInput.trim()}
                  controls
                  className="w-full h-10"
                />
              </div>
            </div>
          ) : mediaType === 'image' ? (
            <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden bg-zinc-950 max-w-3xl max-h-[420px] flex items-center justify-center">
              <img
                src={resolvedDirectUrl || urlInput.trim()}
                alt={customTitle || 'មើលរូបភាពជាមុន'}
                referrerPolicy="no-referrer"
                className="max-h-[420px] w-auto object-contain"
              />
            </div>
          ) : mediaType === 'file' ? (
            <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl p-5 bg-zinc-50 dark:bg-zinc-950 max-w-3xl flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-11 h-11 rounded-xl bg-zinc-200 dark:bg-zinc-800 text-[#09090B] dark:text-white flex items-center justify-center shrink-0">
                  <FileDown className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-[#09090B] dark:text-white truncate">
                    {inspected?.fileName || customTitle || sourceLabel}
                  </p>
                  <p className="text-xs text-[#52525B] dark:text-zinc-400 truncate">
                    {inspected?.contentType || 'ឯកសារត្រៀមទាញយក'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={downloadingLink}
                onClick={handleDownloadFromLink}
                className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#E11D48] text-white text-xs font-medium inline-flex items-center gap-1.5 hover:bg-rose-700 disabled:opacity-60 shrink-0"
              >
                <Download className="w-3.5 h-3.5" />
                <span>ទាញយក</span>
              </button>
            </div>
          ) : (
            <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden bg-zinc-950 aspect-video max-w-3xl">
              {resolvedDirectUrl ? (
                <video
                  key={resolvedDirectUrl}
                  src={resolvedDirectUrl}
                  poster={resolvedThumbnailUrl || undefined}
                  controls
                  playsInline
                  preload="metadata"
                  className="w-full h-full object-contain bg-black"
                />
              ) : (linkInfo.provider === 'youtube' ||
                  linkInfo.provider === 'vimeo' ||
                  linkInfo.provider === 'google_drive' ||
                  linkInfo.provider === 'x') &&
                resolvedEmbedUrl ? (
                <iframe
                  src={resolvedEmbedUrl}
                  title="មើលវីដេអូជាមុន"
                  referrerPolicy="no-referrer"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                  allowFullScreen
                  className="w-full h-full border-0"
                />
              ) : (
                <video
                  key={urlInput.trim()}
                  src={urlInput.trim()}
                  poster={resolvedThumbnailUrl || undefined}
                  controls
                  playsInline
                  preload="metadata"
                  className="w-full h-full object-contain bg-black"
                />
              )}
            </div>
          )
        )}
      </section>

      {/* Bottom Section: All Stored Videos Ready to Download */}
      <section className="bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl overflow-hidden">
        <div className="px-6 py-4 border-b border-[#E4E4E7] dark:border-zinc-800 flex items-center justify-between gap-4">
          <h3 className="text-base font-semibold text-[#09090B] dark:text-white">
            បញ្ជីវីដេអូក្នុងឃ្លាំង ({videos.length})
          </h3>
          <span className="text-xs text-[#52525B] dark:text-zinc-400">
            ចុចទាញយកដើម្បីយកវីដេអូទុកក្នុងឧបករណ៍របស់អ្នក
          </span>
        </div>

        {videos.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <Film className="w-8 h-8 text-zinc-400 dark:text-zinc-500 mx-auto" strokeWidth={1.5} />
            <p className="text-sm text-[#52525B] dark:text-zinc-400">
              មិនទាន់មានវីដេអូនៅក្នុងឃ្លាំងនៅឡើយទេ។
            </p>
          </div>
        ) : (
          <div className="divide-y divide-zinc-100 dark:divide-zinc-800">
            {videos.map((video) => {
              const duration = formatDuration(video.durationSeconds);
              const size = formatFileSize(video.fileSize);
              const isBusy = downloadingId === video.id;
              return (
                <div
                  key={video.id}
                  className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4 hover:bg-zinc-50/70 dark:hover:bg-zinc-800/50 transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <button
                      type="button"
                      onClick={() => onOpenVideo(video)}
                      className="text-sm font-semibold text-[#09090B] dark:text-white hover:text-[#E11D48] text-left truncate block max-w-full transition-colors"
                    >
                      {video.title}
                    </button>
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#52525B] dark:text-zinc-400">
                      <span>{video.authorName}</span>
                      <span aria-hidden="true">·</span>
                      <span>{video.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatRelativeTimeKhmer(video.createdAt)}</span>
                      {duration && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{duration}</span>
                        </>
                      )}
                      {size && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">{size}</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => onOpenVideo(video)}
                      className="min-h-[38px] px-3 py-1.5 rounded-xl border border-[#E4E4E7] dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs font-medium text-[#09090B] dark:text-zinc-100 inline-flex items-center gap-1.5 hover:bg-zinc-100 dark:hover:bg-zinc-700 transition-colors whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5" />
                      <span>ទស្សនា</span>
                    </button>

                    <button
                      type="button"
                      disabled={Boolean(downloadingId)}
                      onClick={() => handleDownloadStoredVideo(video)}
                      className="min-h-[38px] px-3.5 py-1.5 rounded-xl bg-[#09090B] dark:bg-zinc-100 text-white dark:text-[#09090B] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-800 dark:hover:bg-white disabled:opacity-60 transition-colors whitespace-nowrap"
                    >
                      {isBusy ? (
                        <>
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          <span className="tabular-nums">
                            {itemProgress > 0 ? `${itemProgress}%` : 'កំពុងទាញយក...'}
                          </span>
                        </>
                      ) : (
                        <>
                          <Download className="w-3.5 h-3.5" />
                          <span>ទាញយកវីដេអូ</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
