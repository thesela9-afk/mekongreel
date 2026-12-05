import Hls from 'hls.js';
import { VideoHTMLAttributes, useEffect, useRef } from 'react';

export function isHlsMediaUrl(url: string): boolean {
  if (!url) return false;
  return (
    /\.m3u8(?:[?#]|$)/i.test(url) ||
    /\/media\/m3u8(?:[/?#]|$)/i.test(url) ||
    /[?&](?:format|type|mime)=[^&]*m3u8/i.test(url)
  );
}

interface SmartVideoElementProps
  extends Omit<VideoHTMLAttributes<HTMLVideoElement>, 'src'> {
  src: string;
  refererUrl?: string;
  isHls?: boolean;
  useMediaProxy?: boolean;
  playbackRate?: number;
  videoRef?: (node: HTMLVideoElement | null) => void;
  onFatalPlaybackError?: () => void;
}

export function SmartVideoElement({
  src,
  refererUrl,
  isHls,
  useMediaProxy = false,
  playbackRate = 1,
  videoRef,
  onFatalPlaybackError,
  onError,
  ...videoProps
}: SmartVideoElementProps) {
  const internalRef = useRef<HTMLVideoElement | null>(null);
  const fatalCallbackRef = useRef(onFatalPlaybackError);
  fatalCallbackRef.current = onFatalPlaybackError;
  const playbackRateRef = useRef(playbackRate);
  playbackRateRef.current = playbackRate;
  const autoPlayRef = useRef(Boolean(videoProps.autoPlay));
  autoPlayRef.current = Boolean(videoProps.autoPlay);

  const hlsDetected = Boolean(isHls) || isHlsMediaUrl(src);
  const isRemoteHttp = /^https?:\/\//i.test(src);
  const canUseHlsJs = hlsDetected && typeof Hls !== 'undefined' && Hls.isSupported();

  const effectiveSrc = !src
    ? ''
    : hlsDetected
      ? isRemoteHttp
        ? `/api/hls-proxy?url=${encodeURIComponent(src)}${
            refererUrl ? `&referer=${encodeURIComponent(refererUrl)}` : ''
          }`
        : src
      : useMediaProxy && isRemoteHttp
        ? `/api/media-proxy?url=${encodeURIComponent(src)}${
            refererUrl ? `&referer=${encodeURIComponent(refererUrl)}` : ''
          }`
        : src;

  useEffect(() => {
    const el = internalRef.current;
    if (!el || !effectiveSrc) return;

    if (!canUseHlsJs) {
      if (hlsDetected && !el.canPlayType('application/vnd.apple.mpegurl')) {
        fatalCallbackRef.current?.();
      }
      return;
    }

    let hlsInstance: Hls | null = null;
    let cancelled = false;
    let networkRetried = false;
    let mediaRetried = false;

    el.removeAttribute('src');

    hlsInstance = new Hls({
      enableWorker: false,
      lowLatencyMode: false,
      backBufferLength: 60,
      manifestLoadingMaxRetry: 2,
      levelLoadingMaxRetry: 2,
      fragLoadingMaxRetry: 3,
    });

    hlsInstance.loadSource(effectiveSrc);
    hlsInstance.attachMedia(el);

    hlsInstance.on(Hls.Events.MANIFEST_PARSED, () => {
      if (cancelled) return;
      el.playbackRate = playbackRateRef.current;
      if (autoPlayRef.current) {
        void el.play().catch(() => {});
      }
    });

    hlsInstance.on(Hls.Events.ERROR, (_event, data) => {
      if (cancelled || !data.fatal) return;
      if (data.type === Hls.ErrorTypes.MEDIA_ERROR && !mediaRetried) {
        mediaRetried = true;
        hlsInstance?.recoverMediaError();
        return;
      }
      if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !networkRetried) {
        networkRetried = true;
        hlsInstance?.startLoad();
        return;
      }
      hlsInstance?.destroy();
      hlsInstance = null;
      fatalCallbackRef.current?.();
    });

    return () => {
      cancelled = true;
      if (hlsInstance) {
        hlsInstance.destroy();
        hlsInstance = null;
      }
    };
  }, [effectiveSrc, canUseHlsJs, hlsDetected]);

  useEffect(() => {
    if (internalRef.current) {
      internalRef.current.playbackRate = playbackRate;
    }
  }, [playbackRate]);

  return (
    <video
      ref={(node) => {
        internalRef.current = node;
        videoRef?.(node);
      }}
      src={!canUseHlsJs && effectiveSrc ? effectiveSrc : undefined}
      onError={(e) => {
        onError?.(e);
        if (!canUseHlsJs) {
          fatalCallbackRef.current?.();
        }
      }}
      {...videoProps}
    />
  );
}
