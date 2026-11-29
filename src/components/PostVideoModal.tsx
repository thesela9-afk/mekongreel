import {
  Camera,
  CheckCircle2,
  Link2,
  RotateCcw,
  Square,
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
  setSavedAuthorName,
  XResolvedVideoItem,
  XResolveResponse,
} from '../lib/vault';
import { VideoCategory, VideoPost, VideoSourceType } from '../types';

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
  const [mode, setMode] = useState<VideoSourceType>(initialMode);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] =
    useState<Exclude<VideoCategory, 'ទាំងអស់'>>('កម្សាន្ត');
  const [authorName, setAuthorName] = useState(() => getSavedAuthorName());

  // File upload / Record state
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

  // Camera recording state
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [cameraReady, setCameraReady] = useState(false);
  const [cameraError, setCameraError] = useState('');

  // Submission state
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [errorMsg, setErrorMsg] = useState('');

  const liveVideoRef = useRef<HTMLVideoElement | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setMode(initialMode);
  }, [initialMode, isOpen]);

  useEffect(() => {
    if (!isOpen) {
      stopCameraStream();
      return;
    }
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
    if (mode !== 'record' || !isOpen) {
      stopCameraStream();
    }
  }, [mode, isOpen]);

  useEffect(() => {
    return () => {
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      stopCameraStream();
    };
  }, [previewUrl]);

  useEffect(() => {
    const info = parseVideoLinkInfo(videoUrl);
    if (!isOpen || mode !== 'link' || info.provider !== 'x' || !info.valid) {
      setXResolvedVideoUrl(null);
      setXResolvedEmbedUrl(null);
      setXResolvedVideos([]);
      setSelectedXIndex(0);
      setXResolving(false);
      return;
    }
    let cancelled = false;
    setXResolving(true);
    const timer = window.setTimeout(async () => {
      try {
        const res = await fetch(
          `/api/videos/resolve-x?url=${encodeURIComponent(videoUrl.trim())}`
        );
        if (!res.ok || cancelled) return;
        const data = (await res.json()) as XResolveResponse;
        if (cancelled) return;
        const list = data.videos || [];
        const initialIdx =
          typeof info.videoIndex === 'number' && list.length > 0
            ? Math.min(info.videoIndex, list.length - 1)
            : 0;
        setXResolvedVideos(list);
        setSelectedXIndex(initialIdx);
        setXResolvedVideoUrl(
          list[initialIdx]?.url || data.directVideoUrl || null
        );
        setXResolvedEmbedUrl(data.embedUrl || info.embedUrl || null);
        if (list[initialIdx]?.thumbnailUrl || data.thumbnailUrl) {
          setThumbnailUrl(
            (prev) => prev || list[initialIdx]?.thumbnailUrl || data.thumbnailUrl || ''
          );
        }
        if (data.title) {
          setTitle((prev) => prev || data.title || '');
        }
        if (data.authorName) {
          setAuthorName((prev) => prev || data.authorName || '');
        }
      } catch {
        // Fallback smoothly to official X embed iframe
      } finally {
        if (!cancelled) setXResolving(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [videoUrl, mode, isOpen]);

  function stopCameraStream() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    setCameraReady(false);
    setIsRecording(false);
  }

  async function startCamera() {
    setCameraError('');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 } },
        audio: true,
      });
      mediaStreamRef.current = stream;
      setCameraReady(true);
      if (liveVideoRef.current) {
        liveVideoRef.current.srcObject = stream;
      }
    } catch {
      setCameraError(
        'មិនអាចបើកកាមេរ៉ា ឬមីក្រូហ្វូនបានទេ។ សូមអនុញ្ញាតសិទ្ធិប្រើប្រាស់កាមេរ៉ាក្នុង Browser។'
      );
    }
  }

  function beginRecording() {
    if (!mediaStreamRef.current) return;
    setErrorMsg('');
    chunksRef.current = [];
    setRecordSeconds(0);

    const preferredTypes = [
      'video/webm;codecs=vp9,opus',
      'video/webm;codecs=vp8,opus',
      'video/webm',
      'video/mp4',
    ];
    const mimeType =
      preferredTypes.find((type) => MediaRecorder.isTypeSupported(type)) || '';

    const recorder = mimeType
      ? new MediaRecorder(mediaStreamRef.current, { mimeType })
      : new MediaRecorder(mediaStreamRef.current);

    recorder.ondataavailable = (ev) => {
      if (ev.data && ev.data.size > 0) {
        chunksRef.current.push(ev.data);
      }
    };

    recorder.onstop = async () => {
      const finalMime = recorder.mimeType || 'video/webm';
      const blob = new Blob(chunksRef.current, { type: finalMime });
      const url = URL.createObjectURL(blob);
      if (previewUrl) URL.revokeObjectURL(previewUrl);
      setPreviewUrl(url);
      setSelectedFile(blob);
      setSelectedFileName(`recorded-${Date.now()}.webm`);
      const meta = await extractVideoMetadataAndThumbnail(blob);
      setDetectedDuration(meta.durationSeconds || recordSeconds);
      stopCameraStream();
    };

    recorderRef.current = recorder;
    recorder.start(250);
    setIsRecording(true);
    timerRef.current = window.setInterval(() => {
      setRecordSeconds((prev) => prev + 1);
    }, 1000);
  }

  function stopRecording() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setIsRecording(false);
  }

  async function handleFileSelect(file: File | undefined) {
    if (!file) return;
    setErrorMsg('');
    if (!file.type.startsWith('video/')) {
      setErrorMsg('សូមជ្រើសរើសឯកសារប្រភេទវីដេអូ (MP4, WebM, MOV)។');
      return;
    }
    if (file.size > 150 * 1024 * 1024) {
      setErrorMsg('ទំហំវីដេអូលើសពី 150MB។ សូមជ្រើសរើសវីដេអូដែលតូចជាងនេះ។');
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
    const meta = await extractVideoMetadataAndThumbnail(file);
    setDetectedDuration(meta.durationSeconds);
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

    const cleanTitle = title.trim();
    if (!cleanTitle) {
      setErrorMsg('សូមបញ្ចូលចំណងជើងវីដេអូ។');
      return;
    }

    const creatorToken = getCreatorToken();
    const finalAuthor = authorName.trim() || 'អ្នកបង្កើតវីដេអូ';
    if (authorName.trim()) {
      setSavedAuthorName(authorName.trim());
    }

    if (mode === 'link') {
      const cleanUrl = videoUrl.trim();
      if (!/^https?:\/\/.+/i.test(cleanUrl)) {
        setErrorMsg('សូមបញ្ចូលតំណវីដេអូត្រឹមត្រូវ (ចាប់ផ្តើមដោយ https://)។');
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
            videoIndex:
              parseVideoLinkInfo(cleanUrl).provider === 'x'
                ? selectedXIndex
                : undefined,
            creatorToken,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'មិនអាចបង្ហោះតំណវីដេអូបានទេ');
        }
        resetForm();
        onSuccess(data.video);
      } catch (err) {
        setErrorMsg(err instanceof Error ? err.message : 'មានបញ្ហាបច្ចេកទេស');
      } finally {
        setSubmitting(false);
      }
      return;
    }

    // Upload or Record mode
    if (!selectedFile) {
      setErrorMsg(
        mode === 'record'
          ? 'សូមថតវីដេអូជាមុនសិន។'
          : 'សូមជ្រើសរើសឯកសារវីដេអូជាមុនសិន។'
      );
      return;
    }

    setSubmitting(true);
    setUploadProgress(5);

    try {
      const extracted = await extractVideoMetadataAndThumbnail(selectedFile);
      const thumbBlob = customThumb || extracted.thumbnailBlob;
      const finalDuration = detectedDuration ?? extracted.durationSeconds;

      const formData = new FormData();
      const safeFileName =
        selectedFileName || (mode === 'record' ? 'recording.webm' : 'video.mp4');
      formData.append('video', selectedFile, safeFileName);
      if (thumbBlob) {
        formData.append('thumbnail', thumbBlob, 'poster.jpg');
      }
      formData.append('title', cleanTitle);
      formData.append('description', description.trim());
      formData.append('category', category);
      formData.append('authorName', finalAuthor);
      formData.append('sourceType', mode === 'record' ? 'record' : 'upload');
      formData.append('creatorToken', creatorToken);
      if (typeof finalDuration === 'number') {
        formData.append('durationSeconds', String(finalDuration));
      }

      const uploadedVideo = await new Promise<VideoPost>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', '/api/videos/upload');
        xhr.setRequestHeader('x-creator-token', creatorToken);

        xhr.upload.onprogress = (event) => {
          if (event.lengthComputable) {
            const pct = Math.min(96, Math.round((event.loaded / event.total) * 100));
            setUploadProgress(pct);
          }
        };

        xhr.onload = () => {
          try {
            const parsed = JSON.parse(xhr.responseText);
            if (xhr.status >= 200 && xhr.status < 300) {
              setUploadProgress(100);
              resolve(parsed.video as VideoPost);
            } else {
              reject(new Error(parsed.error || 'ការបង្ហោះបានបរាជ័យ'));
            }
          } catch {
            reject(new Error('ការបង្ហោះបានបរាជ័យ'));
          }
        };

        xhr.onerror = () => reject(new Error('មិនអាចភ្ជាប់ទៅម៉ាស៊ីនមេបានទេ'));
        xhr.send(formData);
      });

      // Mirror video Blob to IndexedDB Vault for double-layer permanence
      await saveToLocalVault({
        id: uploadedVideo.id,
        title: uploadedVideo.title,
        description: uploadedVideo.description,
        category: uploadedVideo.category,
        authorName: uploadedVideo.authorName,
        sourceType: mode === 'record' ? 'record' : 'upload',
        durationSeconds: uploadedVideo.durationSeconds,
        mimeType: selectedFile.type || 'video/mp4',
        fileSize: selectedFile.size,
        videoBlob: selectedFile,
        thumbnailBlob: thumbBlob,
        createdAt: uploadedVideo.createdAt,
        creatorToken,
      });

      resetForm();
      onSuccess(uploadedVideo);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'មានបញ្ហាក្នុងការបង្ហោះ');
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
            បង្ហោះវីដេអូថ្មី
          </h2>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="បិទផ្ទាំងបង្ហោះវីដេអូ"
            className="w-10 h-10 inline-flex items-center justify-center rounded-lg text-zinc-500 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white hover:bg-zinc-100 dark:hover:bg-zinc-800 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E11D48]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
          {/* Source Selector Tabs */}
          <div className="grid grid-cols-3 gap-1 p-1 bg-zinc-100 dark:bg-zinc-800 rounded-xl">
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
              <span>ជ្រើសពីឧបករណ៍</span>
            </button>
            <button
              type="button"
              disabled={submitting}
              onClick={() => setMode('record')}
              className={`min-h-[42px] px-3 py-2 rounded-lg text-xs sm:text-sm font-medium inline-flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
                mode === 'record'
                  ? 'bg-white dark:bg-zinc-900 text-[#09090B] dark:text-white shadow-xs'
                  : 'text-[#52525B] dark:text-zinc-400 hover:text-[#09090B] dark:hover:text-white'
              }`}
            >
              <Camera className="w-4 h-4 shrink-0" />
              <span>ថតផ្ទាល់</span>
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
              <span>ដាក់តំណភ្ជាប់</span>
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
                    អូសទម្លាក់វីដេអូនៅទីនេះ ឬចុចដើម្បីជ្រើសរើសឯកសារ
                  </p>
                  <p className="mt-1 text-xs text-[#52525B] dark:text-zinc-400">
                    គាំទ្រ MP4, WebM, MOV, OGG (ទំហំអតិបរមា 150MB · រក្សាទុកអចិន្ត្រៃយ៍)
                  </p>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="video/*"
                    className="hidden"
                    onChange={(e) => handleFileSelect(e.target.files?.[0])}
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
                      ប្តូរវីដេអូ
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Mode 2: Live Camera Record */}
          {mode === 'record' && (
            <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden bg-zinc-950">
              {previewUrl ? (
                <>
                  <video
                    src={previewUrl}
                    controls
                    playsInline
                    className="w-full max-h-64 object-contain bg-black"
                  />
                  <div className="bg-white dark:bg-zinc-900 px-4 py-3 flex items-center justify-between border-t border-zinc-200 dark:border-zinc-800">
                    <span className="text-xs text-[#52525B] dark:text-zinc-400 tabular-nums">
                      បានថតរួចរាល់ · {formatDuration(detectedDuration || recordSeconds)} ·{' '}
                      {selectedFile ? formatFileSize(selectedFile.size) : ''}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        resetMediaSelection();
                        startCamera();
                      }}
                      className="inline-flex items-center gap-1.5 text-xs font-medium text-[#E11D48] hover:underline"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>ថតម្តងទៀត</span>
                    </button>
                  </div>
                </>
              ) : (
                <div className="relative">
                  <video
                    ref={liveVideoRef}
                    autoPlay
                    muted
                    playsInline
                    className="w-full h-64 object-cover bg-zinc-900"
                  />
                  {!cameraReady && (
                    <div className="absolute inset-0 flex flex-col items-center justify-center p-6 text-center bg-zinc-900/95">
                      <Camera className="w-9 h-9 text-zinc-400 mb-3" strokeWidth={1.5} />
                      {cameraError ? (
                        <p className="text-xs text-rose-300 max-w-sm mb-4">{cameraError}</p>
                      ) : (
                        <p className="text-sm text-zinc-200 mb-4">
                          ថតវីដេអូផ្ទាល់ពីកាមេរ៉ា និងរក្សាទុកភ្លាមៗ
                        </p>
                      )}
                      <button
                        type="button"
                        onClick={startCamera}
                        className="px-4 py-2 rounded-lg bg-white text-[#09090B] text-xs font-semibold hover:bg-zinc-200 transition-colors"
                      >
                        បើកកាមេរ៉ា
                      </button>
                    </div>
                  )}
                  {cameraReady && (
                    <div className="bg-white dark:bg-zinc-900 px-4 py-3 flex items-center justify-between border-t border-zinc-200 dark:border-zinc-800">
                      <span className="text-xs font-mono tabular-nums text-[#52525B] dark:text-zinc-400">
                        {isRecording
                          ? `កំពុងថត · ${formatDuration(recordSeconds)}`
                          : 'រួចរាល់សម្រាប់ថត'}
                      </span>
                      {!isRecording ? (
                        <button
                          type="button"
                          onClick={beginRecording}
                          className="px-4 py-2 rounded-lg bg-[#E11D48] text-white text-xs font-medium hover:bg-rose-700 transition-colors"
                        >
                          ចាប់ផ្តើមថត
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={stopRecording}
                          className="px-4 py-2 rounded-lg bg-zinc-900 dark:bg-zinc-100 text-white dark:text-[#09090B] text-xs font-medium inline-flex items-center gap-1.5 hover:bg-zinc-800 dark:hover:bg-white transition-colors"
                        >
                          <Square className="w-3.5 h-3.5 fill-current" />
                          <span>បញ្ឈប់ការថត</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {/* Mode 3: Video Link */}
          {mode === 'link' && (() => {
            const linkInfo = parseVideoLinkInfo(videoUrl);
            const isXMode = initialLinkPlatform === 'x' || linkInfo.provider === 'x';
            const effectiveEmbedUrl = xResolvedEmbedUrl || linkInfo.embedUrl;
            const activeDirectVideoUrl =
              xResolvedVideos[selectedXIndex]?.url || xResolvedVideoUrl;
            return (
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                    {isXMode
                      ? 'បិទភ្ជាប់តំណភ្ជាប់វីដេអូពី Twitter / X (twitter.com, x.com ឬ t.co)'
                      : 'តំណភ្ជាប់វីដេអូ (Twitter / X, YouTube, Vimeo, Google Drive ឬ MP4, MOV, WebM)'}
                  </label>
                  <input
                    type="url"
                    value={videoUrl}
                    onChange={(e) => setVideoUrl(e.target.value)}
                    placeholder={
                      isXMode
                        ? 'https://x.com/username/status/1234567890 ឬ https://twitter.com/...'
                        : 'https://x.com/.../status/..., https://twitter.com/..., https://youtube.com/..., ឬ .mp4'
                    }
                    className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48] focus:border-transparent"
                  />
                  <div className="mt-1.5 flex items-center justify-between gap-2 text-xs text-[#52525B] dark:text-zinc-400">
                    <span>
                      គាំទ្រ៖ Twitter / X (twitter.com, x.com, t.co) · YouTube · Vimeo · Google Drive · MP4
                    </span>
                    {xResolving ? (
                      <span className="font-medium text-amber-600 dark:text-amber-400 shrink-0">
                        កំពុងទាញយកវីដេអូពី Twitter / X...
                      </span>
                    ) : (
                      linkInfo.valid && (
                        <span className="font-medium text-emerald-700 dark:text-emerald-400 shrink-0">
                          រកឃើញ៖ {linkInfo.label}
                        </span>
                      )
                    )}
                  </div>
                </div>

                {linkInfo.provider === 'x' && xResolvedVideos.length > 1 && (
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-medium text-[#52525B] dark:text-zinc-400">
                      ជ្រើសរើសវីដេអូក្នុងបង្ហោះនេះ៖
                    </span>
                    {xResolvedVideos.map((v, idx) => (
                      <button
                        key={v.url}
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
                        វីដេអូ #{idx + 1}
                      </button>
                    ))}
                  </div>
                )}

                {linkInfo.valid && (
                  <div className="border border-zinc-200 dark:border-zinc-800 rounded-xl overflow-hidden bg-zinc-950 aspect-video">
                    {activeDirectVideoUrl ? (
                      <video
                        key={activeDirectVideoUrl}
                        src={activeDirectVideoUrl}
                        poster={thumbnailUrl || undefined}
                        controls
                        playsInline
                        preload="metadata"
                        className="w-full h-full object-contain bg-black"
                      />
                    ) : (linkInfo.provider === 'youtube' ||
                        linkInfo.provider === 'vimeo' ||
                        linkInfo.provider === 'google_drive' ||
                        linkInfo.provider === 'x') &&
                      effectiveEmbedUrl ? (
                      <iframe
                        src={effectiveEmbedUrl}
                        title="មើលវីដេអូជាមុន"
                        referrerPolicy="no-referrer"
                        allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
                        allowFullScreen
                        className="w-full h-full border-0"
                      />
                    ) : (
                      <video
                        key={videoUrl.trim()}
                        src={videoUrl.trim()}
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
                    តំណរូបភាពគម្រប (ស្រេចចិត្ត)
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
                ចំណងជើងវីដេអូ <span className="text-[#E11D48]">*</span>
              </label>
              <input
                type="text"
                required
                maxLength={140}
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="ឧ. ដំណើរកម្សាន្តពេលល្ងាចនៅមាត់ទន្លេ..."
                className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48] focus:border-transparent"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                ប្រភេទវីដេអូ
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
                    {cat}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                ឈ្មោះអ្នកបង្ហោះ
              </label>
              <input
                type="text"
                maxLength={60}
                value={authorName}
                onChange={(e) => setAuthorName(e.target.value)}
                placeholder="ឈ្មោះរបស់អ្នក"
                className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
              />
            </div>

            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                ការពិពណ៌នា
              </label>
              <textarea
                rows={3}
                maxLength={1200}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="សរសេររៀបរាប់ខ្លីៗអំពីវីដេអូនេះ..."
                className="w-full px-3.5 py-2.5 text-sm bg-white dark:bg-zinc-950 border border-zinc-300 dark:border-zinc-700 text-[#09090B] dark:text-zinc-100 placeholder:text-zinc-400 dark:placeholder:text-zinc-500 rounded-xl resize-none focus:outline-none focus:ring-2 focus:ring-[#E11D48]"
              />
            </div>

            {mode !== 'link' && (
              <div className="sm:col-span-2">
                <label className="block text-xs font-medium text-zinc-700 dark:text-zinc-300 mb-1.5">
                  រូបភាពគម្របផ្ទាល់ខ្លួន (ស្រេចចិត្ត — ប្រព័ន្ធនឹងថតយករូបពីវីដេអូដោយស្វ័យប្រវត្តិ)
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
                <span>កំពុងបង្ហោះ និងរក្សាទុកអចិន្ត្រៃយ៍...</span>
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
              បោះបង់
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="min-h-[40px] px-5 py-2 rounded-xl text-sm font-medium bg-[#E11D48] text-white hover:bg-rose-700 disabled:opacity-60 transition-colors"
            >
              {submitting ? 'កំពុងរក្សាទុក...' : 'បង្ហោះវីដេអូ'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
