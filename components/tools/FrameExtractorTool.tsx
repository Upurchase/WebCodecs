'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Camera,
  Layers,
  Download,
  Archive,
  Trash2,
  SlidersHorizontal,
  Check,
  Loader2,
  AlertTriangle,
} from 'lucide-react';
import { VideoDropzone } from '@/components/workspace/VideoDropzone';
import { MediaSpecsBar, MediaSpecs } from '@/components/workspace/MediaSpecsBar';
import { WebCodecsCanvasPreview } from '@/components/workspace/WebCodecsCanvasPreview';
import {
  calculateBurstTimestamps,
  calculateScaledDimensions,
  formatBytes,
  formatTimecode,
} from '@/lib/video/math';
import {
  probeMp4MetadataFallback,
  renderFrameAtTimeViaWebCodecs,
  seekVideoSafely,
  yieldToMain,
} from '@/lib/video/webcodecs-engine';
import { diagnoseVideoDecodeFailure } from '@/lib/video/capabilities';
import { generateSampleVideoFile } from '@/lib/video/sample-video';

type ImageFormat = 'image/png' | 'image/jpeg' | 'image/webp';
type ScaleMode = 'native' | '0.75' | '0.5' | '1080p';

interface CapturedFrame {
  id: string;
  url: string;
  blob: Blob;
  timestamp: number;
  width: number;
  height: number;
  format: ImageFormat;
  fileName: string;
}

const FORMAT_EXT: Record<ImageFormat, string> = {
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/webp': 'webp',
};

function triggerBlobDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

interface FrameExtractorToolProps {
  initialFormat?: ImageFormat;
  initialScaleMode?: ScaleMode;
}

export function FrameExtractorTool({
  initialFormat = 'image/png',
  initialScaleMode = 'native',
}: FrameExtractorToolProps = {}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const fallbackCanvasRef = useRef<HTMLCanvasElement>(null);
  const capturesRef = useRef<CapturedFrame[]>([]);
  const selectionIdRef = useRef(0);

  const [file, setFile] = useState<File | null>(null);
  const [videoUrl, setVideoUrl] = useState<string | null>(null);
  const [specs, setSpecs] = useState<MediaSpecs | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [useCanvasPreview, setUseCanvasPreview] = useState(false);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);

  // Extraction settings
  const [format, setFormat] = useState<ImageFormat>(initialFormat);
  const [scaleMode, setScaleMode] = useState<ScaleMode>(initialScaleMode);
  const [quality, setQuality] = useState(0.92);
  const [fps, setFps] = useState(30);
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Capture gallery & feedback
  const [captures, setCaptures] = useState<CapturedFrame[]>([]);
  const [isCapturingBurst, setIsCapturingBurst] = useState(false);
  const [isZipping, setIsZipping] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    capturesRef.current = captures;
  }, [captures]);

  // Revoke object URLs on change/unmount cleanly to prevent memory leaks
  useEffect(() => {
    return () => {
      if (videoUrl) URL.revokeObjectURL(videoUrl);
    };
  }, [videoUrl]);

  useEffect(() => {
    return () => {
      capturesRef.current.forEach((c) => URL.revokeObjectURL(c.url));
    };
  }, []);

  const showToast = useCallback((msg: string) => {
    setFeedback(msg);
    setTimeout(() => {
      setFeedback((prev) => (prev === msg ? null : prev));
    }, 3000);
  }, []);

  const activateFallbackOrDiagnose = useCallback(
    async (targetFile: File, mediaErr?: MediaError | null) => {
      const probed = await probeMp4MetadataFallback(targetFile);
      if (probed && probed.decoderSupported && probed.width > 0 && probed.durationSeconds > 0) {
        setSpecs((prev) =>
          prev
            ? {
                ...prev,
                width: probed.width,
                height: probed.height,
                durationSeconds: probed.durationSeconds,
              }
            : prev
        );
        setUseCanvasPreview(true);
        setPreviewNotice(
          `Using hardware WebCodecs frame preview (${probed.width}×${probed.height}, ${probed.codec}). Stepping and bursts decode natively.`
        );
        setError(null);
        return;
      }
      const diagnostic = await diagnoseVideoDecodeFailure(targetFile, mediaErr);
      setError(diagnostic);
    },
    []
  );

  useEffect(() => {
    if (!file || useCanvasPreview || error) return;
    if (specs && specs.width > 0 && specs.durationSeconds > 0 && videoRef.current && videoRef.current.videoWidth > 0) {
      return;
    }

    const timer = setTimeout(() => {
      const v = videoRef.current;
      if (v && v.videoWidth === 0 && !useCanvasPreview) {
        void activateFallbackOrDiagnose(file, v.error);
      }
    }, 1600);

    return () => clearTimeout(timer);
  }, [file, specs, useCanvasPreview, error, activateFallbackOrDiagnose]);

  const handleReset = useCallback(() => {
    selectionIdRef.current += 1;
    capturesRef.current.forEach((c) => URL.revokeObjectURL(c.url));
    setCaptures([]);
    setFile(null);
    setVideoUrl(null);
    setSpecs(null);
    setIsPlaying(false);
    setUseCanvasPreview(false);
    setPreviewNotice(null);
    setCurrentTime(0);
    setError(null);
    setFeedback(null);
  }, []);

  const handleFileSelected = useCallback(
    (selected: File) => {
      const token = ++selectionIdRef.current;
      capturesRef.current.forEach((c) => URL.revokeObjectURL(c.url));
      setCaptures([]);
      setError(null);
      setFeedback(null);
      setUseCanvasPreview(false);
      setPreviewNotice(null);
      setIsPlaying(false);
      setCurrentTime(0);
      setFile(selected);
      const url = URL.createObjectURL(selected);
      setVideoUrl(url);
      setSpecs({
        fileName: selected.name,
        fileSizeBytes: selected.size,
        width: 0,
        height: 0,
        durationSeconds: 0,
        estimatedFps: fps,
      });

      void probeMp4MetadataFallback(selected).then((probed) => {
        if (selectionIdRef.current !== token || !probed) return;
        if (probed.width > 0 && probed.durationSeconds > 0) {
          setSpecs((prev) =>
            prev
              ? {
                  ...prev,
                  width: prev.width > 0 ? prev.width : probed.width,
                  height: prev.height > 0 ? prev.height : probed.height,
                  durationSeconds:
                    prev.durationSeconds > 0 ? prev.durationSeconds : probed.durationSeconds,
                }
              : prev
          );
        }
      });
    },
    [fps]
  );

  const handleLoadSample = useCallback(async () => {
    const sample = await generateSampleVideoFile({ durationSeconds: 2.5 });
    handleFileSelected(sample);
  }, [handleFileSelected]);

  const computeExportDimensions = useCallback(
    (srcW: number, srcH: number): { width: number; height: number } => {
      if (scaleMode === 'native') return { width: srcW, height: srcH };
      if (scaleMode === '0.75') return calculateScaledDimensions(srcW, srcH, 0.75);
      if (scaleMode === '0.5') return calculateScaledDimensions(srcW, srcH, 0.5);
      // 1080p max height
      if (srcH <= 1080) return { width: srcW, height: srcH };
      return calculateScaledDimensions(srcW, srcH, 1080 / srcH);
    },
    [scaleMode]
  );

  const captureFrameFromSource = useCallback(
    async (overrideTime?: number): Promise<CapturedFrame | null> => {
      let srcWidth = 0;
      let srcHeight = 0;
      let timestamp = currentTime;
      let drawSource: CanvasImageSource | null = null;
      let tempFullCanvas: HTMLCanvasElement | null = null;

      if (useCanvasPreview && file) {
        if (overrideTime !== undefined) {
          tempFullCanvas = document.createElement('canvas');
          const rendered = await renderFrameAtTimeViaWebCodecs(file, overrideTime, tempFullCanvas);
          if (!rendered) return null;
          srcWidth = rendered.width;
          srcHeight = rendered.height;
          timestamp = rendered.renderedTimeSec;
          drawSource = tempFullCanvas;
        } else if (fallbackCanvasRef.current && fallbackCanvasRef.current.width > 0) {
          srcWidth = fallbackCanvasRef.current.width;
          srcHeight = fallbackCanvasRef.current.height;
          timestamp = currentTime;
          drawSource = fallbackCanvasRef.current;
        }
      } else {
        const video = videoRef.current;
        if (!video || video.videoWidth === 0 || video.videoHeight === 0) return null;
        srcWidth = video.videoWidth;
        srcHeight = video.videoHeight;
        timestamp = video.currentTime;
        drawSource = video;
      }

      if (!drawSource || srcWidth <= 0 || srcHeight <= 0) return null;

      const { width, height } = computeExportDimensions(srcWidth, srcHeight);
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) throw new Error('Could not acquire 2D canvas for frame capture.');

      ctx.drawImage(drawSource, 0, 0, width, height);

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode frame image.'))),
          format,
          format === 'image/png' ? undefined : quality
        );
      });

      const baseName = (file?.name || 'frame').replace(/\.[^.]+$/, '');
      const tc = formatTimecode(timestamp, fps).replace(/:/g, '-');
      const ext = FORMAT_EXT[format];
      const fileName = `${baseName}_${tc}.${ext}`;
      const url = URL.createObjectURL(blob);

      return {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        url,
        blob,
        timestamp,
        width,
        height,
        format,
        fileName,
      };
    },
    [computeExportDimensions, format, quality, file, fps, useCanvasPreview, currentTime]
  );

  const handleCaptureSingle = useCallback(async () => {
    setError(null);
    try {
      const captured = await captureFrameFromSource();
      if (!captured) return;
      setCaptures((prev) => [captured, ...prev]);
      showToast(`Captured ${captured.width}×${captured.height} ${FORMAT_EXT[captured.format].toUpperCase()} frame`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Frame capture failed.');
    }
  }, [captureFrameFromSource, showToast]);

  const handleCaptureBurst = useCallback(async () => {
    if (!specs || isCapturingBurst) return;

    setError(null);
    setIsCapturingBurst(true);
    const originalTime = useCanvasPreview ? currentTime : (videoRef.current?.currentTime ?? currentTime);

    try {
      const timestamps = calculateBurstTimestamps(originalTime, specs.durationSeconds, fps, 5);
      const newFrames: CapturedFrame[] = [];

      if (useCanvasPreview) {
        for (const ts of timestamps) {
          await yieldToMain();
          const frame = await captureFrameFromSource(ts);
          if (frame) newFrames.push(frame);
        }
      } else {
        const video = videoRef.current;
        if (!video) return;
        if (!video.paused) video.pause();
        for (const ts of timestamps) {
          await seekVideoSafely(video, ts, 3000);
          await yieldToMain();
          const frame = await captureFrameFromSource();
          if (frame) newFrames.push(frame);
        }
        await seekVideoSafely(video, originalTime, 2000);
        setCurrentTime(video.currentTime);
      }

      setCaptures((prev) => [...newFrames.reverse(), ...prev]);
      showToast(`Captured 5-frame smart burst around ${formatTimecode(originalTime, fps)}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : '5-frame burst capture failed.');
    } finally {
      setIsCapturingBurst(false);
    }
  }, [specs, isCapturingBurst, fps, captureFrameFromSource, showToast, useCanvasPreview, currentTime]);

  const stepFrames = useCallback(
    (deltaFrames: number) => {
      if (!specs || specs.durationSeconds <= 0) return;
      const baseTime = useCanvasPreview ? currentTime : (videoRef.current?.currentTime ?? currentTime);
      const next = Math.max(0, Math.min(specs.durationSeconds, baseTime + deltaFrames / fps));
      if (!useCanvasPreview && videoRef.current) {
        if (!videoRef.current.paused) {
          videoRef.current.pause();
          setIsPlaying(false);
        }
        videoRef.current.currentTime = next;
      }
      setCurrentTime(next);
    },
    [specs, fps, useCanvasPreview, currentTime]
  );

  const togglePlay = useCallback(() => {
    if (useCanvasPreview) return;
    const video = videoRef.current;
    if (!video) return;
    if (video.paused) {
      video.play().catch(() => {});
      setIsPlaying(true);
    } else {
      video.pause();
      setIsPlaying(false);
    }
  }, [useCanvasPreview]);

  // Subtle keyboard shortcuts (Left/Right arrows, Space, S)
  useEffect(() => {
    if (!file) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)) return;

      if (e.key === 'ArrowLeft') {
        e.preventDefault();
        stepFrames(e.shiftKey ? -5 : -1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        stepFrames(e.shiftKey ? 5 : 1);
      } else if (e.key === ' ') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        void handleCaptureSingle();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [file, stepFrames, togglePlay, handleCaptureSingle]);

  const handleDownloadZip = useCallback(async () => {
    if (captures.length === 0 || isZipping) return;
    setIsZipping(true);
    setError(null);
    try {
      // Lazy-load fflate only when batch ZIP is requested
      const { zipSync } = await import('fflate');
      const entries: Record<string, Uint8Array> = {};
      const usedNames = new Map<string, number>();

      for (const item of captures) {
        const buf = new Uint8Array(await item.blob.arrayBuffer());
        const count = usedNames.get(item.fileName) ?? 0;
        usedNames.set(item.fileName, count + 1);
        const safeName =
          count === 0
            ? item.fileName
            : item.fileName.replace(/(\.[^.]+)$/, `_${count + 1}$1`);
        entries[safeName] = buf;
        await yieldToMain();
      }

      const zipped = zipSync(entries, { level: 1 });
      const zipBlob = new Blob([new Uint8Array(zipped)], { type: 'application/zip' });
      const baseName = (file?.name || 'frames').replace(/\.[^.]+$/, '');
      triggerBlobDownload(zipBlob, `${baseName}_frames_${captures.length}.zip`);
      showToast(`Downloaded ZIP with ${captures.length} frames`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ZIP creation failed.');
    } finally {
      setIsZipping(false);
    }
  }, [captures, isZipping, file, showToast]);

  const removeCapture = useCallback((id: string) => {
    setCaptures((prev) => {
      const target = prev.find((c) => c.id === id);
      if (target) URL.revokeObjectURL(target.url);
      return prev.filter((c) => c.id !== id);
    });
  }, []);

  if (!file || !videoUrl) {
    return (
      <VideoDropzone
        onFileSelected={handleFileSelected}
        onLoadSample={handleLoadSample}
        sampleLabel="Load 720p Calibration Clip"
        helperNote="Drop any MP4, MOV, or WebM video up to 4K resolution. Frames are extracted locally at native pixels."
      />
    );
  }

  return (
    <div className="space-y-5">
      {specs && <MediaSpecsBar specs={specs} onReset={handleReset} disabled={isCapturingBurst} />}

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-[#DC2626]/30 bg-[#DC2626]/[0.05] px-4 py-3 text-xs text-[#991B1B] flex items-start gap-2.5"
        >
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
          <span>{error}</span>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Video Player & Frame Stepping Controls */}
        <div className="lg:col-span-8 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden">
          <div className="bg-[#111827] aspect-video flex items-center justify-center relative overflow-hidden">
            {useCanvasPreview ? (
              <WebCodecsCanvasPreview
                file={file}
                targetTimeSec={currentTime}
                externalCanvasRef={fallbackCanvasRef}
                ariaLabel="Hardware WebCodecs frame preview for frame extraction"
                onError={(err) => setError(err.message)}
              />
            ) : error ? (
              <div className="text-center space-y-2 text-xs text-white/80 max-w-sm px-4 py-6">
                <AlertTriangle className="w-6 h-6 mx-auto text-[#F87171]" />
                <p className="font-medium text-white">Preview unavailable for this file codec</p>
                <p className="text-white/70">See codec details above. Choose a compatible H.264/VP9 MP4 to continue.</p>
              </div>
            ) : (
              <video
                ref={videoRef}
                src={videoUrl}
                preload="auto"
                playsInline
                muted
                onLoadedMetadata={(e) => {
                  const v = e.currentTarget;
                  if (v.videoWidth > 0 && v.videoHeight > 0) {
                    setSpecs((prev) =>
                      prev
                        ? {
                            ...prev,
                            width: v.videoWidth,
                            height: v.videoHeight,
                            durationSeconds:
                              Number.isFinite(v.duration) && v.duration > 0
                                ? v.duration
                                : prev.durationSeconds,
                          }
                        : prev
                    );
                    setPreviewNotice(null);
                  } else {
                    void activateFallbackOrDiagnose(file, v.error);
                  }
                }}
                onTimeUpdate={(e) => setCurrentTime(e.currentTarget.currentTime)}
                onPlay={() => setIsPlaying(true)}
                onPause={() => setIsPlaying(false)}
                onError={(e) => {
                  void activateFallbackOrDiagnose(file, e.currentTarget.error);
                }}
                className="w-full h-full object-contain"
                aria-label="Video preview for frame extraction"
              />
            )}
          </div>

          {previewNotice && (
            <div className="px-4 sm:px-5 py-2.5 border-t border-[#E5E7EB] bg-[#F8F9FA] text-xs text-[#4B5563]">
              {previewNotice}
            </div>
          )}

          {/* Timeline Scrubber */}
          <div className="p-4 sm:p-5 space-y-4 border-t border-[#E5E7EB]">
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-xs font-mono tabular-nums text-[#4B5563]">
                <span data-testid="extractor-timecode" className="text-[#111827] font-medium">
                  {formatTimecode(currentTime, fps)} ({currentTime.toFixed(3)}s)
                </span>
                <span>
                  {specs ? formatTimecode(specs.durationSeconds, fps) : '00:00:00'}
                </span>
              </div>
              <input
                type="range"
                min={0}
                max={specs?.durationSeconds || 1}
                step={1 / fps}
                value={currentTime}
                aria-label="Seek video timeline"
                onChange={(e) => {
                  const t = Number(e.target.value);
                  if (!useCanvasPreview && videoRef.current) videoRef.current.currentTime = t;
                  setCurrentTime(t);
                }}
                className="w-full accent-[#2563EB] cursor-pointer"
              />
            </div>

            {/* Primary Frame Stepping Transport */}
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => stepFrames(-5)}
                  className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-mono font-medium text-[#111827] bg-[#F8F9FA] border border-[#E5E7EB] rounded-lg hover:bg-[#E5E7EB]/60 transition-colors whitespace-nowrap"
                  aria-label="Step back 5 frames"
                >
                  <ChevronsLeft className="w-3.5 h-3.5" />
                  -5F
                </button>
                <button
                  type="button"
                  onClick={() => stepFrames(-1)}
                  className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-mono font-medium text-[#111827] bg-[#F8F9FA] border border-[#E5E7EB] rounded-lg hover:bg-[#E5E7EB]/60 transition-colors whitespace-nowrap"
                  aria-label="Step back 1 frame"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  -1F
                </button>
                <button
                  type="button"
                  disabled={useCanvasPreview || Boolean(error)}
                  onClick={togglePlay}
                  aria-label={isPlaying ? 'Pause video' : 'Play video'}
                  className="inline-flex items-center justify-center w-10 h-9 rounded-lg bg-[#111827] text-white hover:bg-[#1F2937] disabled:opacity-40 transition-colors"
                >
                  {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4" />}
                </button>
                <button
                  type="button"
                  onClick={() => stepFrames(1)}
                  className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-mono font-medium text-[#111827] bg-[#F8F9FA] border border-[#E5E7EB] rounded-lg hover:bg-[#E5E7EB]/60 transition-colors whitespace-nowrap"
                  aria-label="Step forward 1 frame"
                >
                  +1F
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => stepFrames(5)}
                  className="inline-flex items-center gap-1 px-2.5 py-2 text-xs font-mono font-medium text-[#111827] bg-[#F8F9FA] border border-[#E5E7EB] rounded-lg hover:bg-[#E5E7EB]/60 transition-colors whitespace-nowrap"
                  aria-label="Step forward 5 frames"
                >
                  +5F
                  <ChevronsRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <p className="text-xs text-[#4B5563]">
                Shortcuts: <span className="font-mono text-[#111827]">Space</span> Play ·{' '}
                <span className="font-mono text-[#111827]">←/→</span> ±1F ·{' '}
                <span className="font-mono text-[#111827]">S</span> Capture
              </p>
            </div>
          </div>
        </div>

        {/* Right: Capture Settings & Primary Export Actions */}
        <div className="lg:col-span-4 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 space-y-5">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#111827]">Capture Settings</h2>
            <p className="text-xs text-[#4B5563] mt-0.5">
              Native pixel output with zero screenshot compression.
            </p>
          </div>

          {/* Image Format Segmented Control */}
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#111827]">Image Format</label>
            <div className="grid grid-cols-3 gap-1 p-1 bg-[#F8F9FA] border border-[#E5E7EB] rounded-lg">
              {(['image/png', 'image/jpeg', 'image/webp'] as ImageFormat[]).map((fmt) => (
                <button
                  key={fmt}
                  type="button"
                  onClick={() => setFormat(fmt)}
                  className={`py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    format === fmt
                      ? 'bg-[#FFFFFF] text-[#111827] shadow-xs border border-[#E5E7EB]'
                      : 'text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  {FORMAT_EXT[fmt].toUpperCase()}
                </button>
              ))}
            </div>
          </div>

          {/* Resolution Scale */}
          <div className="space-y-1.5">
            <label htmlFor="extractor-scale" className="block text-xs font-medium text-[#111827]">
              Output Resolution
            </label>
            <select
              id="extractor-scale"
              value={scaleMode}
              onChange={(e) => setScaleMode(e.target.value as ScaleMode)}
              className="w-full px-3 py-2 text-sm bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg text-[#111827]"
            >
              <option value="native">
                Native Resolution{specs && specs.width > 0 ? ` (${specs.width}×${specs.height})` : ''}
              </option>
              <option value="1080p">Max 1080p Height</option>
              <option value="0.75">75% Scale</option>
              <option value="0.5">50% Scale</option>
            </select>
          </div>

          {/* Primary Actions */}
          <div className="space-y-2.5 pt-1">
            <button
              type="button"
              onClick={handleCaptureSingle}
              disabled={isCapturingBurst}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Camera className="w-4 h-4" />
              Capture Current Frame
            </button>

            <button
              type="button"
              onClick={handleCaptureBurst}
              disabled={isCapturingBurst}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-[#111827] bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg hover:bg-[#F8F9FA] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              {isCapturingBurst ? (
                <Loader2 className="w-4 h-4 animate-spin text-[#2563EB]" />
              ) : (
                <Layers className="w-4 h-4 text-[#4B5563]" />
              )}
              {isCapturingBurst ? 'Capturing 5 Frames...' : 'Capture 5-Frame Smart Burst'}
            </button>
          </div>

          {/* Progressive Disclosure: Advanced Controls */}
          <div className="pt-3 border-t border-[#E5E7EB]">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4B5563] hover:text-[#111827] transition-colors"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {showAdvanced ? 'Hide Advanced Controls' : 'Advanced Controls (FPS & Quality)'}
            </button>

            {showAdvanced && (
              <div className="mt-4 space-y-4">
                <div className="space-y-1.5">
                  <label htmlFor="extractor-fps" className="block text-xs font-medium text-[#111827]">
                    Frame Stepping Rate (FPS)
                  </label>
                  <select
                    id="extractor-fps"
                    value={fps}
                    onChange={(e) => {
                      const nextFps = Number(e.target.value);
                      setFps(nextFps);
                      setSpecs((prev) => (prev ? { ...prev, estimatedFps: nextFps } : prev));
                    }}
                    className="w-full px-3 py-2 text-sm bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg text-[#111827] font-mono"
                  >
                    <option value={24}>24 fps (Cinema)</option>
                    <option value={25}>25 fps (PAL)</option>
                    <option value={30}>30 fps (Standard)</option>
                    <option value={60}>60 fps (High Motion)</option>
                  </select>
                </div>

                {format !== 'image/png' && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs">
                      <label htmlFor="extractor-quality" className="font-medium text-[#111827]">
                        {FORMAT_EXT[format].toUpperCase()} Quality
                      </label>
                      <span className="font-mono tabular-nums text-[#4B5563]">
                        {Math.round(quality * 100)}%
                      </span>
                    </div>
                    <input
                      id="extractor-quality"
                      type="range"
                      min={0.5}
                      max={1}
                      step={0.02}
                      value={quality}
                      onChange={(e) => setQuality(Number(e.target.value))}
                      className="w-full accent-[#2563EB]"
                    />
                  </div>
                )}
              </div>
            )}
          </div>

          {feedback && (
            <div
              role="status"
              className="rounded-lg border border-[#16A34A]/30 bg-[#16A34A]/[0.06] px-3 py-2 text-xs text-[#166534] flex items-center gap-2"
            >
              <Check className="w-3.5 h-3.5 shrink-0" />
              <span>{feedback}</span>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/[0.05] px-3 py-2 text-xs text-[#991B1B]"
            >
              {error}
            </div>
          )}
        </div>
      </div>

      {/* Captured Frames Gallery & Lazy ZIP Download */}
      <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#111827]">
              Captured Frames ({captures.length})
            </h2>
            <p className="text-xs text-[#4B5563]">
              {captures.length === 0
                ? 'Capture individual frames or run a 5-frame smart burst to inspect and download stills.'
                : 'Download stills individually or bundle everything into one ZIP archive locally.'}
            </p>
          </div>

          {captures.length > 0 && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={handleDownloadZip}
                disabled={isZipping}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors whitespace-nowrap"
              >
                {isZipping ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Archive className="w-3.5 h-3.5" />
                )}
                {isZipping ? 'Building ZIP...' : `Download All as ZIP (${captures.length})`}
              </button>

              <button
                type="button"
                onClick={() => {
                  captures.forEach((c) => URL.revokeObjectURL(c.url));
                  setCaptures([]);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-[#4B5563] bg-[#F8F9FA] border border-[#E5E7EB] rounded-lg hover:text-[#DC2626] transition-colors whitespace-nowrap"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Clear All
              </button>
            </div>
          )}
        </div>

        {captures.length > 0 && (
          <div
            data-testid="captured-frames-grid"
            className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4"
          >
            {captures.map((item) => (
              <div
                key={item.id}
                className="border border-[#E5E7EB] rounded-lg overflow-hidden bg-[#F8F9FA]/40"
              >
                <div className="aspect-video bg-[#111827] flex items-center justify-center overflow-hidden">
                  {/* Blob object URL image — standard img tag for local in-memory blob */}
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.url}
                    alt={`Captured frame at ${formatTimecode(item.timestamp, fps)}`}
                    className="w-full h-full object-contain"
                  />
                </div>
                <div className="p-3 flex items-center justify-between gap-2 bg-[#FFFFFF]">
                  <div className="min-w-0 font-mono text-xs tabular-nums">
                    <p className="text-[#111827] font-medium truncate">
                      {formatTimecode(item.timestamp, fps)}
                    </p>
                    <p className="text-[#4B5563]">
                      {item.width}×{item.height} · {formatBytes(item.blob.size)}
                    </p>
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => triggerBlobDownload(item.blob, item.fileName)}
                      aria-label={`Download frame ${item.fileName}`}
                      className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-[#2563EB]/10 text-[#2563EB] hover:bg-[#2563EB] hover:text-white transition-colors"
                    >
                      <Download className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => removeCapture(item.id)}
                      aria-label={`Remove frame ${item.fileName}`}
                      className="inline-flex items-center justify-center w-8 h-8 rounded-md text-[#4B5563] hover:bg-[#DC2626]/10 hover:text-[#DC2626] transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
