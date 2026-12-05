import {
  CheckCircle2,
  Link2,
  Upload,
  Video,
  X,
} from 'lucide-react';
import { FormEvent, useEffect, useRef, useState } from 'react';
import {
  extractVideoMetadataAndThumbnail,
  formatDuration,
  formatFileSize,
  getCreatorToken,
  getSavedAuthorName,
  parseVideoLinkInfo,
  saveToLocalVault,
  saveVideoPostToVault,
  setSavedAuthorName,
  UniversalLinkInspectResponse,
  XResolvedVideoItem,
} from '../lib/vault';
import {
  isSupportedVideoFile,
  MAX_VIDEO_UPLOAD_BYTES,
  uploadVideoResilient,
} from '../lib/videoUpload';
import { useLanguage } from '../lib/i18n';
import { VideoCategory, VideoPost, VideoSourceType } from '../types';
import { isHlsMediaUrl, SmartVideoElement } from './SmartVideoElement';

const CATEGORIES: Exclude<VideoCategory, 'ទាំងអស់'>[] = [
  'វីដេអូខ្លី',
  'តន្ត្រី',
  'អប់រំ',
  'កម្សាន្ត',
  'បច្ចេកវិទ្យា',
  'ទេសចរណ៍',
];

interface PostVideoModalProps {
  isOpen: boolean;
  initialMode?: VideoSourceType;
  initialLinkPlatform?: 'default' | 'x';
  onClose: () => void;
  onSuccess: (video: VideoPost) => void;
}

export function PostVideoModal({
  isOpen,
  initialMode = 'upload',
  initialLinkPlatform = 'default',
  onClose,
  onSuccess,
}: PostVideoModalProps) {
  const [mode, setMode] = useState<'upload' | 'link'>(
    initialMode === 'link' ? 'link' : 'upload'
  );
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] =
    useState<Exclude<VideoCategory, 'ទាំងអស់'>>('កម្សាន្ត');
  const [authorName, setAuthorName] = useState(() => getSavedAuthorName());

  // File upload state
  const [selectedFile, setSelectedFile] = useState<Blob | null>(null);
  const [selectedFileName, setSelectedFileName] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [customThumb, setCustomThumb] = useState<File | null>(null);
  const [detectedDuration, setDetectedDuration] = useState<number | undefined>();

  // Link state
  const [videoUrl, setVideoUrl] = useState('');
  const [thumbnailUrl, setThumbnailUrl] = useState('');
  const [xResolvedVideoUrl, setXResolvedVideoUrl] = useState<string | null>(null);
  const [xResolvedEmbedUrl, setXResolvedEmbedUrl] = useState<string | null>(null);
  const [xResolvedVideos, setXResolvedVideos] = useState<XResolvedVideoItem[]>([]);
  const [selectedXIndex, setSelectedXIndex] = useState(0);
  const [xResolving, setXResolving] = useState(false);
  const [inspectedLabel, setInspectedLabel] = useState<string>('');

  // Submission state
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const { t, categoryLabel } = useLanguage();

  useEffect(() => {
    setMode(initialMode === 'link' ? 'link' : 'upload');
  }, [initialMode, isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && submitting) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [isOpen, submitting]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
    };
  }, [previewUrl]);

  useEffect(() => {
    const info = parseVideoLinkInfo(videoUrl);
    if (!isOpen || mode !== 'link' || !info.valid) {
      setXResolvedVideoUrl(null);
      setXResolvedEmbedUrl(null);
      setXResolvedVideos([]);
      setSelectedXIndex(0);
      setXResolving(false);
      setInspectedLabel('');
      return;
    }
    let cancelled = false;
    setXResolving(true);
    setInspectedLabel(info.label);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/links/inspect?url=${encodeURIComponent(videoUrl.trim())}`
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as UniversalLinkInspectResponse;
        if (cancelled) return;
        const list = data.videos || [];
        const initialIdx =
          typeof info.videoIndex === 'number' && list.length > 0
            ? Math.min(info.videoIndex, list.length - 1)
            : 0;
        setXResolvedVideos(list);
        setSelectedXIndex(initialIdx);
        setXResolvedVideoUrl(
          list[initialIdx]?.url || data.directDownloadUrl || null
        );
        setXResolvedEmbedUrl(data.embedUrl || info.embedUrl || null);
        if (data.providerLabel) {
          setInspectedLabel(data.providerLabel);
        }
        if (list[initialIdx]?.thumbnailUrl || data.thumbnailUrl) {
          setThumbnailUrl(
            (prev) => prev || list[initialIdx]?.thumbnailUrl || data.thumbnailUrl || ''
          );
        }
        if (data.title || data.fileName) {
          setTitle((prev) => prev || data.title || data.fileName || '');
        }
        if (data.authorName) {
          setAuthorName((prev) => prev || data.authorName || '');
        }
      } catch {
        // Fallback smoothly to client-detected embed / URL
      } finally {
        if (!cancelled) setXResolving(false);
      }
    }, 320);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [videoUrl, mode, isOpen]);


  async function handleFileSelect(file: File | undefined) {
    if (!file) return;
    setErrorMsg('');
    if (!isSupportedVideoFile(file)) {
      setErrorMsg(
        t(
          'សូមជ្រើសរើសឯកសារប្រភេទវីដេអូ (MP4, WebM, MOV, MKV, AVI, WMV, FLV, TS, 3GP, OGG)។',
          'Please choose a video file (MP4, WebM, MOV, MKV, AVI, WMV, FLV, TS, 3GP, OGG).'
        )
      );
      return;
    }
    if (file.size > MAX_VIDEO_UPLOAD_BYTES) {
      setErrorMsg(
        t(
          'ទំហំវីដេអូលើសពី 1000GB។ សូមជ្រើសរើសវីដេអូដែលតូចជាងនេះ។',
          'Video size exceeds 1000GB. Please pick a smaller file.'
        )
      );
      return;
    }
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const url = URL.createObjectURL(file);
    setPreviewUrl(url);
    setSelectedFile(file);
    setSelectedFileName(file.name);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^/.]+$/, '').slice(0, 100));
    }
    try {
      const meta = await extractVideoMetadataAndThumbnail(file);
      setDetectedDuration(meta.durationSeconds);
    } catch {
      setDetectedDuration(undefined);
    }
  }

  function resetMediaSelection() {
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    setPreviewUrl(null);
    setSelectedFile(null);
    setSelectedFileName('');
    setDetectedDuration(undefined);
    setCustomThumb(null);
  }

  function resetForm() {
    resetMediaSelection();
    setTitle('');
    setDescription('');
    setVideoUrl('');
    setThumbnailUrl('');
    setErrorMsg('');
    setUploadProgress(0);
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setErrorMsg('');

    const linkInfoForSubmit = parseVideoLinkInfo(videoUrl);
    const cleanTitle =
      title.trim() ||
      (mode === 'link' && linkInfoForSubmit.valid
        ? t(
            `វីដេអូ ${inspectedLabel || linkInfoForSubmit.label || 'ថ្មី'}`,
            `${inspectedLabel || linkInfoForSubmit.label || 'New'} Video`
          )
        : '');
    if (!cleanTitle) {
      setErrorMsg(t('សូមបញ្ចូលចំណងជើងវីដេអូ។', 'Please enter a video title.'));
      return;
    }

    const creatorToken = getCreatorToken();
    const finalAuthor = authorName.trim() || t('អ្នកបង្កើតវីដេអូ', 'Creator');
    if (authorName.trim()) {
      setSavedAuthorName(authorName.trim());
    }

    if (mode === 'link') {
      const cleanUrl = videoUrl.trim();
      if (!/^https?:\/\/.+/i.test(cleanUrl)) {
        setErrorMsg(
          t(
            'សូមបញ្ចូលតំណវីដេអូត្រឹមត្រូវ (ចាប់ផ្តើមដោយ https://)។',
            'Please enter a valid video URL (starting with https://).'
          )
        );
        return;
      }

      setSubmitting(true);
      try {
        const res = await fetch('/api/videos/link', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-creator-token': creatorToken,
          },
          body: JSON.stringify({
            title: cleanTitle,
            description: description.trim(),
            category,
            authorName: finalAuthor,
            videoUrl: cleanUrl,
            thumbnailUrl: thumbnailUrl.trim() || undefined,
            videoIndex: xResolvedVideos.length > 0 ? selectedXIndex : undefined,
            creatorToken,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || t('មិនអាចបង្ហោះតំណវីដេអូបានទេ', 'Could not post video link'));
        }
        const savedLinkVideo = data.video as VideoPost;
        await saveVideoPostToVault(savedLinkVideo, {
          cacheMediaBlob: savedLinkVideo.embedProvider === 'direct',
        });
        resetForm();
        onSuccess(savedLinkVideo);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : t('មានបញ្ហាបច្ចេកទេស', 'Technical error'));
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Upload mode
    if (!selectedFile) {
      setErrorMsg(t('សូមជ្រើសរើសឯកសារវីដេអូជាមុនសិន។', 'Please choose a video file first.'));
      return;
    }

    setSubmitting(true);
    setUploadProgress(5);

    try {
      let extracted: { durationSeconds?: number; thumbnailBlob?: Blob } = {};
      try {
        extracted = await extractVideoMetadataAndThumbnail(selectedFile);
      } catch {
        // Proceed even if browser cannot decode metadata for thumbnail
      }
      const thumbBlob = customThumb || extracted.thumbnailBlob;
      const finalDuration = detectedDuration ?? extracted.durationSeconds;
      const safeFileName = selectedFileName || 'video.mp4';

      const uploadedVideo = await uploadVideoResilient({
        file: selectedFile,
        fileName: safeFileName,
        thumbnailBlob: thumbBlob,
        title: cleanTitle,
        description: description.trim(),
        category,
        authorName: finalAuthor,
        sourceType: 'upload',
        creatorToken,
        durationSeconds: finalDuration,
        onProgress: (pct) => setUploadProgress(pct),
      });

      // Mirror metadata (and Blob for files <= 110MB) to IndexedDB Vault safely without failing large uploads
      try {
        const shouldMirrorBlob = selectedFile.size <= 110 * 1024 * 1024;
        await saveToLocalVault({
          id: uploadedVideo.id,
          title: uploadedVideo.title,
          description: uploadedVideo.description,
          category: uploadedVideo.category,
          authorName: uploadedVideo.authorName,
          sourceType: 'upload',
          videoUrl: uploadedVideo.videoUrl,
          thumbnailUrl: uploadedVideo.thumbnailUrl,
          durationSeconds: uploadedVideo.durationSeconds,
          mimeType: selectedFile.type || 'video/mp4',
          fileSize: selectedFile.size,
          videoBlob: shouldMirrorBlob ? selectedFile : undefined,
          thumbnailBlob: thumbBlob,
          createdAt: uploadedVideo.createdAt,
          updatedAt: uploadedVideo.updatedAt,
          creatorToken,
        });
      } catch {
        // Ignore IndexedDB quota errors on large videos; server already stored permanently
      }

      resetForm();
      onSuccess(uploadedVideo);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : t('មានបញ្ហាក្នុងការបង្ហោះ', 'Upload failed'));
    } finally {
      setSubmitting(false);
    }
  }

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-xs p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="post-video-heading"
    >
      <div className="w-full max-w-2xl bg-white dark:bg-zinc-900 border border-[#E4E4E7] dark:border-zinc-800 rounded-2xl shadow-2xl overflow-hidden my-auto">
        <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-200 dark:border-zinc-800">
          <h2
            id="post-video-heading"
            className="text-lg font-semibold text-[#09090B] dark:text-white"
          >
            {t('បង្ហោះវីដេអូថ្មី', 'Post New Video')}
          </h2>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label={t('បិទផ្ទាំងបង្ហោះវីដេអូ', 'Close post video dialog')}
            className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {/* Source Selector Tabs */}
          <div className="grid grid-cols-2 gap-1 p-1 bg-zinc-100 dark:bg-zinc-800 rounded-xl">
            <button
              type="button"
              disabled={submitting}
              onClick={() => setMode('upload')}
              className={`min-h-[42px] px-3 py-2 rounded-lg text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                mode === 'upload'
                  ? 'bg-white dark:bg-zinc-900 text-[#09090B] dark:text-white shadow-xs'
                  : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
              }`}
            >
              <Upload className="w-4 h-4 shrink-0" />
              <span>{t('ជ្រើសពីឧបករណ៍', 'Upload File')}</span>
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => setMode('link')}
              className={`min-h-[42px] px-3 py-2 rounded-lg text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                mode === 'link'
                  ? 'bg-white dark:bg-zinc-900 text-[#09090B] dark:text-white shadow-xs'
                  : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
              }`}
            >
              <Link2 className="w-4 h-4 shrink-0" />
              <span>{t('ដាក់តំណភ្ជាប់', 'Paste Link')}</span>
            </button>
          </div>

          {/* Mode 1: File Upload */}
          {mode === 'upload' && (
            <div>
              {!previewUrl ? (
                <div
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault();
                    handleFileSelect(e.dataTransfer.files?.[0]);
                  }}
                  onClick={() => fileInputRef.current?.click()}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      fileInputRef.current?.click();
                    }
                  }}
                  className="border border-dashed border-zinc-300 dark:border-zinc-700 hover:border-[#E11D48] bg-zinc-50/70 dark:bg-zinc-950/60 rounded-xl p-8 text-center cursor-pointer transition-colors"
                >
                  <Video className="w-9 h-9 text-zinc-400 dark:text-zinc-500 mx-auto mb-3" strokeWidth={1.5} />
                  <p className="text-sm font-medium text-[#09090B] dark:text-white">
                    {t('អូសទម្លាក់វីដេអូនៅទីនេះ ឬចុចដើម្បីជ្រើសរើសឯកសារ', 'Drag & drop a video here, or click to select')}
                  </p>
                  <p className="mt-1 text-xs text-[#52525B] dark:text-zinc-400">
                    {t(
                      'គាំទ្រ MP4, WebM, MOV, MKV, AVI, WMV, FLV, TS, 3GP, OGG, M4V, MPG, MPEG, VOB, DIVX (ទំហំអតិបរមា 1000GB · បង្ហោះជាផ្នែកសុវត្ថិភាព)',
                      'Supports MP4, WebM, MOV, MKV, AVI, WMV, FLV, TS, 3GP, OGG, M4V, MPG, MPEG, VOB, DIVX (up to 1000GB · resilient chunked upload)'
                    )}
                  </p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="video/*,.mp4,.mov,.webm,.mkv,.m4v,.avi,.3gp,.3g2,.ogv,.ts,.mts,.m2ts,.flv,.wmv,.mpg,.mpeg,.vob,.divx"
                    className="hidden"
                    onChange={(e) => {
                      const picked = e.target.files?.[0];
                      e.target.value = '';
                      void handleFileSelect(picked);
                    }}
                  />
                </div>
              ) : (
                <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden bg-zinc-950">
                  <video
                    src={previewUrl}
                    controls
                    playsInline
                    className="w-full max-h-64 object-contain bg-black"
                  />
                  <div className="bg-white dark:bg-zinc-900 px-4 py-3 flex items-center justify-between gap-3 border-t border-zinc-200 dark:border-zinc-800 text-xs">
                    <div className="flex items-center gap-2 text-[#52525B] dark:text-zinc-400 truncate">
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      <span className="truncate font-medium text-[#09090B] dark:text-white">
                        {selectedFileName}
                      </span>
                      {selectedFile && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatFileSize(selectedFile.size)}</span>
                        </>
                      )}
                      {detectedDuration && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="tabular-nums">{formatDuration(detectedDuration)}</span>
                        </>
                      )}
                    </div>
                    <button
                      type="button"
                      disabled={submitting}
                      onClick={resetMediaSelection}
                      className="text-xs font-medium text-[#E11D48] hover:underline whitespace-nowrap shrink-0"
                    >
                      {t('ប្តូរវីដេអូ', 'Change Video')}
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}


          {/* Mode 3: Video Link */}
          {mode === 'link' && (() => {
            const linkInfo = parseVideoLinkInfo(videoUrl);
            const isXMode = initialLinkPlatform === 'x' || linkInfo.provider === 'x';
            const effectiveEmbedUrl = xResolvedEmbedUrl || linkInfo.embedUrl;
            const activeItem = xResolvedVideos[selectedXIndex] || xResolvedVideos[0];
            const activeDirectVideoUrl =
              activeItem?.url || xResolvedVideoUrl;
            const isActiveHls =
              Boolean(activeItem?.isHls) ||
              Boolean(activeDirectVideoUrl && isHlsMediaUrl(activeDirectVideoUrl));
            return (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                    {isXMode
                      ? t('បិទភ្ជាប់តំណភ្ជាប់វីដេអូពី Twitter / X (twitter.com, x.com ឬ t.co)', 'Paste a Twitter / X video link (twitter.com, x.com, or t.co)')
                      : t('តំណភ្ជាប់វីដេអូ (18mh.net, Pornhub, SpankBang, TikTok, Facebook, Twitter / X, YouTube, Vimeo, Drive ឬ MP4)', 'Video link (18mh.net, Pornhub, SpankBang, TikTok, Facebook, X, YouTube, Vimeo, Drive, or MP4)')}
                  </label>
                  <input
                    type="url"
                    value={videoUrl}
                    onChange={(e) => setVideoUrl(e.target.value)}
                    placeholder={
                      isXMode
                        ? 'https://x.com/username/status/1234567890'
                        : 'https://18mh.net/..., pornhub.com/..., spankbang.com/..., tiktok.com/..., x.com/...'
                    }
                    className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48] focus:border-transparent"
                  />
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-[#52525B] dark:text-zinc-400">
                    <span>
                      {t(
                        'គាំទ្រ៖ 18mh.net · Pornhub · SpankBang · TikTok · Facebook · Instagram · Twitter/X · YouTube · Vimeo · Drive · MP4 · M3U8',
                        'Supports: 18mh.net · Pornhub · SpankBang · TikTok · Facebook · Instagram · Twitter/X · YouTube · Vimeo · Drive · MP4 · M3U8'
                      )}
                    </span>
                    {xResolving ? (
                      <span className="font-medium text-amber-600 dark:text-amber-400 shrink-0">
                        {t('កំពុងវិភាគតំណវីដេអូ...', 'Inspecting video link...')}
                      </span>
                    ) : (
                      linkInfo.valid && (
                        <span className="font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                          {t('រកឃើញ៖', 'Detected:')} {inspectedLabel || linkInfo.label}
                        </span>
                      )
                    )}
                  </div>
                </div>

                {xResolvedVideos.length > 1 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-[#52525B] dark:text-zinc-400">
                      {t('ជ្រើសរើសកម្រិតគុណភាព ឬវីដេអូ៖', 'Choose quality or stream:')}
                    </span>
                    {xResolvedVideos.map((v, idx) => (
                      <button
                        key={`${v.url}-${idx}`}
                        type="button"
                        onClick={() => {
                          setSelectedXIndex(idx);
                          setXResolvedVideoUrl(v.url);
                          if (v.thumbnailUrl) setThumbnailUrl(v.thumbnailUrl);
                        }}
                        className={`min-h-[32px] px-2.5 py-1 rounded-lg text-xs font-medium transition-colors ${
                          selectedXIndex === idx
                            ? 'bg-[#09090B] dark:bg-white text-white dark:text-[#09090B]'
                            : 'bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300 hover:bg-zinc-200 dark:hover:bg-zinc-700'
                        }`}
                      >
                        {v.label || v.quality || t(`វីដេអូ #${idx + 1}`, `Video #${idx + 1}`)}
                      </button>
                    ))}
                  </div>
                )}

                {linkInfo.valid && (
                  <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden bg-zinc-950 aspect-video">
                    {activeDirectVideoUrl ? (
                      <SmartVideoElement
                        key={activeDirectVideoUrl}
                        src={activeDirectVideoUrl}
                        refererUrl={activeItem?.refererUrl}
                        isHls={isActiveHls}
                        poster={thumbnailUrl || undefined}
                        controls
                        playsInline
                        preload="metadata"
                        className="w-full h-full object-contain bg-black"
                      />
                    ) : (linkInfo.provider === 'youtube' ||
                        linkInfo.provider === 'vimeo' ||
                        linkInfo.provider === 'google_drive' ||
                        linkInfo.provider === 'x' ||
                        linkInfo.provider === 'spankbang' ||
                        linkInfo.provider === 'pornhub') &&
                      effectiveEmbedUrl ? (
                      <iframe
                        src={effectiveEmbedUrl}
                        title={t('មើលវីដេអូជាមុន', 'Video Preview')}
                        referrerPolicy="strict-origin-when-cross-origin"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share; fullscreen"
                        allowFullScreen
                        className="w-full h-full border-0"
                      />
                    ) : (
                      <SmartVideoElement
                        key={videoUrl.trim()}
                        src={videoUrl.trim()}
                        isHls={isHlsMediaUrl(videoUrl.trim())}
                        poster={thumbnailUrl || undefined}
                        controls
                        playsInline
                        preload="metadata"
                        className="w-full h-full object-contain bg-black"
                      />
                    )}
                  </div>
                )}

                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                    {t('តំណរូបភាពគម្រប (ស្រេចចិត្ត)', 'Thumbnail URL (optional)')}
                  </label>
                  <input
                    type="url"
                    value={thumbnailUrl}
                    onChange={(e) => setThumbnailUrl(e.target.value)}
                    placeholder="https://..."
                    className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48] focus:border-transparent"
                  />
                </div>
              </div>
            );
          })()}

          {/* Video Metadata Form */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                {t('ចំណងជើងវីដេអូ', 'Video Title')} <span className="text-[#E11D48]">*</span>
              </label>
              <input
                type="text"
                required
                maxLength={140}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder={t('ឧ. ដំណើរកម្សាន្តពេលល្ងាចនៅមាត់ទន្លេ...', 'e.g. Evening walk by the river...')}
                className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48] focus:border-transparent"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                {t('ប្រភេទវីដេអូ', 'Category')}
              </label>
              <select
                value={category}
                onChange={(e) =>
                  setCategory(e.target.value as Exclude<VideoCategory, 'ទាំងអស់'>)
                }
                className="w-full px-3.5 py-2.5 text-sm border border-zinc-300 dark:border-zinc-700 rounded-xl bg-white dark:bg-zinc-950 text-[#09090B] dark:text-zinc-100 focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
              >
                {CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {categoryLabel(cat)}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                {t('ឈ្មោះអ្នកបង្ហោះ', 'Creator Name')}
              </label>
              <input
                type="text"
                maxLength={60}
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                placeholder={t('ឈ្មោះរបស់អ្នក', 'Your name')}
                className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                {t('ការពិពណ៌នា', 'Description')}
              </label>
              <textarea
                rows={3}
                maxLength={1200}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder={t('សរសេររៀបរាប់ខ្លីៗអំពីវីដេអូនេះ...', 'Write a short description about this video...')}
                className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl resize-none focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
              />
            </div>

            {mode !== 'link' && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                  {t(
                    'រូបភាពគម្របផ្ទាល់ខ្លួន (ស្រេចចិត្ត — ប្រព័ន្ធនឹងថតយករូបពីវីដេអូដោយស្វ័យប្រវត្តិ)',
                    'Custom thumbnail (optional — auto-captured from video by default)'
                  )}
                </label>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => setCustomThumb(e.target.files?.[0] || null)}
                  className="block w-full text-xs text-zinc-600 dark:text-zinc-400 file:mr-3 file:py-2 file:px-3 file:rounded-lg file:border-0 file:text-xs file:font-medium file:bg-zinc-100 dark:file:bg-zinc-800 file:text-zinc-800 dark:file:text-zinc-200 hover:file:bg-zinc-200 dark:hover:file:bg-zinc-700"
                />
              </div>
            )}
          </div>

          {errorMsg && (
            <div
              role="alert"
              className="px-4 py-3 rounded-xl bg-rose-50 dark:bg-rose-950/50 border border-rose-200 dark:border-rose-900 text-xs font-medium text-rose-700 dark:text-rose-300"
            >
              {errorMsg}
            </div>
          )}

          {submitting && mode !== 'link' && (
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs text-[#52525B] dark:text-zinc-400">
                <span>{t('កំពុងបង្ហោះ និងរក្សាទុកអចិន្ត្រៃយ៍...', 'Uploading and saving permanently...')}</span>
                <span className="font-mono tabular-nums">{uploadProgress}%</span>
              </div>
              <div className="w-full h-2 bg-zinc-100 dark:bg-zinc-800 rounded-full overflow-hidden">
                <div
                  className="h-full bg-[#E11D48] transition-all duration-150"
                  style={{ width: `${uploadProgress}%` }}
                />
              </div>
            </div>
          )}

          <div className="pt-2 flex items-center justify-end gap-3 border-t border-zinc-100 dark:border-zinc-800">
            <button
              type="button"
              disabled={submitting}
              onClick={onClose}
              className="min-h-[40px] px-4 py-2 rounded-xl text-sm font-medium text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors"
            >
              {t('បោះបង់', 'Cancel')}
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[40px] px-5 py-2 rounded-xl text-sm font-medium bg-[#E11D48] text-white hover:bg-rose-700 disabled:opacity-60 transition-colors"
            >
              {submitting ? t('កំពុងរក្សាទុក...', 'Saving...') : t('បង្ហោះវីដេអូ', 'Post Video')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
