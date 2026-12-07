'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Crop,
  Download,
  Loader2,
  Play,
  Pause,
  SlidersHorizontal,
  XCircle,
  AlertTriangle,
} from 'lucide-react';
import { VideoDropzone } from '@/components/workspace/VideoDropzone';
import { MediaSpecsBar, MediaSpecs } from '@/components/workspace/MediaSpecsBar';
import { WebCodecsCanvasPreview } from '@/components/workspace/WebCodecsCanvasPreview';
import {
  AspectPreset,
  formatBytes,
  getCenteredPresetCrop,
  NormalizedCropRect,
  normalizedCropToPixels,
} from '@/lib/video/math';
import {
  probeMp4MetadataFallback,
  transcodeVideoToMp4,
  TranscodeProgress,
  TranscodeResult,
} from '@/lib/video/webcodecs-engine';
import { diagnoseVideoDecodeFailure } from '@/lib/video/capabilities';
import { generateSampleVideoFile } from '@/lib/video/sample-video';

const ASPECT_PRESETS: { id: AspectPreset; label: string; hint: string }[] = [
  { id: '9:16', label: '9:16', hint: 'Reels / Shorts' },
  { id: '1:1', label: '1:1', hint: 'Square' },
  { id: '4:5', label: '4:5', hint: 'Portrait' },
  { id: '16:9', label: '16:9', hint: 'Landscape' },
  { id: 'free', label: 'Free', hint: 'Custom' },
];

interface AspectRatioCropperToolProps {
  initialPreset?: AspectPreset;
}

export function AspectRatioCropperTool({
  initialPreset = '9:16',
}: AspectRatioCropperToolProps = {}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const selectionIdRef = useRef(0);

  const [file, setFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [specs, setSpecs] = useState<MediaSpecs | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isPreviewSuspended, setIsPreviewSuspended] = useState(false);
  const [useCanvasPreview, setUseCanvasPreview] = useState(false);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);

  // Crop state (normalized 0..1 relative to video frame)
  const [preset, setPreset] = useState<AspectPreset>(initialPreset);
  const [cropRect, setCropRect] = useState<NormalizedCropRect>(() =>
    getCenteredPresetCrop(1280, 720, initialPreset)
  );

  // Advanced export settings
  const [bitrateMbps, setBitrateMbps] = useState(4);
  const [includeAudio, setIncludeAudio] = useState(true);
  const [showAdvanced, setShowAdvanced] = useState(false);

  // Processing state
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState<TranscodeProgress | null>(null);
  const [result, setResult] = useState<TranscodeResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Drag state
  const dragStateRef = useRef<{
    mode: 'move' | 'resize-se';
    startClientX: number;
    startClientY: number;
    startCrop: NormalizedCropRect;
  } | null>(null);

  useEffect(() => {
    return () => {
      if (sourceUrl) URL.revokeObjectURL(sourceUrl);
    };
  }, [sourceUrl]);

  useEffect(() => {
    return () => {
      if (resultUrl) URL.revokeObjectURL(resultUrl);
    };
  }, [resultUrl]);

  useEffect(() => {
    return () => {
      abortRef.current?.abort();
    };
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
        setCropRect(getCenteredPresetCrop(probed.width, probed.height, preset));
        setUseCanvasPreview(true);
        setPreviewNotice(
          `Using hardware WebCodecs frame preview (${probed.width}×${probed.height}, ${probed.codec}). Crop coordinates map directly to native pixels.`
        );
        setError(null);
        return;
      }
      const diagnostic = await diagnoseVideoDecodeFailure(targetFile, mediaErr);
      setError(diagnostic);
    },
    [preset]
  );

  useEffect(() => {
    if (!file || isPreviewSuspended || useCanvasPreview || error) return;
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
  }, [file, specs, isPreviewSuspended, useCanvasPreview, error, activateFallbackOrDiagnose]);

  const suspendPreviewDecoder = useCallback(() => {
    const v = videoRef.current;
    if (v) {
      try {
        v.pause();
        v.removeAttribute('src');
        v.load();
      } catch {
        // ignore cleanup error
      }
    }
    setIsPlaying(false);
    setIsPreviewSuspended(true);
  }, []);

  const resumePreviewDecoder = useCallback(() => {
    setIsPreviewSuspended(false);
  }, []);

  const applyPreset = useCallback(
    (nextPreset: AspectPreset, width?: number, height?: number) => {
      setPreset(nextPreset);
      const w = width ?? specs?.width ?? 1280;
      const h = height ?? specs?.height ?? 720;
      setCropRect(getCenteredPresetCrop(w, h, nextPreset));
    },
    [specs]
  );

  const handleReset = useCallback(() => {
    selectionIdRef.current += 1;
    abortRef.current?.abort();
    setFile(null);
    setSourceUrl(null);
    setSpecs(null);
    setResult(null);
    setResultUrl(null);
    setProgress(null);
    setIsProcessing(false);
    setIsPreviewSuspended(false);
    setUseCanvasPreview(false);
    setPreviewNotice(null);
    setError(null);
  }, []);

  const handleFileSelected = useCallback(
    (selected: File) => {
      const token = ++selectionIdRef.current;
      setResult(null);
      setResultUrl(null);
      setPreviewNotice(null);
      setIsPreviewSuspended(false);
      setUseCanvasPreview(false);
      setError(null);
      setFile(selected);
      setSourceUrl(URL.createObjectURL(selected));
      setSpecs({
        fileName: selected.name,
        fileSizeBytes: selected.size,
        width: 0,
        height: 0,
        durationSeconds: 0,
        estimatedFps: 30,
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
          setCropRect(getCenteredPresetCrop(probed.width, probed.height, preset));
        }
      });
    },
    [preset]
  );

  const handleLoadSample = useCallback(async () => {
    const sample = await generateSampleVideoFile({ durationSeconds: 2.5 });
    handleFileSelected(sample);
  }, [handleFileSelected]);

  const pixelCrop = useMemo(() => {
    const w = specs?.width || 1280;
    const h = specs?.height || 720;
    return normalizedCropToPixels(w, h, cropRect);
  }, [specs, cropRect]);

  const handlePointerDown = (
    e: React.PointerEvent,
    mode: 'move' | 'resize-se'
  ) => {
    e.stopPropagation();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      mode,
      startClientX: e.clientX,
      startClientY: e.clientY,
      startCrop: { ...cropRect },
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const drag = dragStateRef.current;
    const stage = stageRef.current;
    if (!drag || !stage) return;

    const rect = stage.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dx = (e.clientX - drag.startClientX) / rect.width;
    const dy = (e.clientY - drag.startClientY) / rect.height;

    if (drag.mode === 'move') {
      const nextX = Math.max(0, Math.min(1 - drag.startCrop.width, drag.startCrop.x + dx));
      const nextY = Math.max(0, Math.min(1 - drag.startCrop.height, drag.startCrop.y + dy));
      setCropRect({
        ...drag.startCrop,
        x: nextX,
        y: nextY,
      });
    } else {
      const srcW = specs?.width || 1280;
      const srcH = specs?.height || 720;
      const maxW = 1 - drag.startCrop.x;
      const maxH = 1 - drag.startCrop.y;

      let nextW = Math.max(0.15, Math.min(maxW, drag.startCrop.width + dx));
      let nextH = Math.max(0.15, Math.min(maxH, drag.startCrop.height + dy));

      if (preset !== 'free') {
        const ratios: Record<Exclude<AspectPreset, 'free'>, number> = {
          '9:16': 9 / 16,
          '1:1': 1,
          '4:5': 4 / 5,
          '16:9': 16 / 9,
        };
        const targetRatio = ratios[preset];
        const sourceRatio = srcW / srcH;
        // Maintain exact locked aspect ratio in normalized space: (w * srcW) / (h * srcH) = targetRatio
        nextH = (nextW * sourceRatio) / targetRatio;
        if (nextH > maxH) {
          nextH = maxH;
          nextW = (nextH * targetRatio) / sourceRatio;
        }
      }

      setCropRect({
        x: drag.startCrop.x,
        y: drag.startCrop.y,
        width: nextW,
        height: nextH,
      });
    }
  };

  const handlePointerUp = () => {
    dragStateRef.current = null;
  };

  const handleExport = async () => {
    if (!file || !specs || specs.width === 0 || isProcessing) return;

    suspendPreviewDecoder();
    setResultUrl(null);
    setResult(null);
    setError(null);
    setIsProcessing(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const output = await transcodeVideoToMp4({
        file,
        sourceWidth: specs.width,
        sourceHeight: specs.height,
        sourceDuration: specs.durationSeconds,
        crop: pixelCrop,
        outputWidth: pixelCrop.width,
        outputHeight: pixelCrop.height,
        videoBitrateBps: bitrateMbps * 1_000_000,
        fps: 30,
        includeAudio,
        onSuspendPreview: suspendPreviewDecoder,
        onResumePreview: resumePreviewDecoder,
        signal: controller.signal,
        onProgress: setProgress,
      });

      setResult(output);
      setResultUrl(URL.createObjectURL(output.blob));
      setPreviewNotice(null);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Crop export cancelled cleanly.');
      } else {
        setError(err instanceof Error ? err.message : 'Crop export failed.');
      }
    } finally {
      resumePreviewDecoder();
      setIsProcessing(false);
      abortRef.current = null;
    }
  };

  const handleDownload = () => {
    if (!result || !resultUrl || !file) return;
    const base = file.name.replace(/\.[^.]+$/, '');
    const safePreset = preset.replace(':', 'x');
    const a = document.createElement('a');
    a.href = resultUrl;
    a.download = `${base}_crop_${safePreset}.${result.extension}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  if (!file || !sourceUrl) {
    return (
      <VideoDropzone
        onFileSelected={handleFileSelected}
        onLoadSample={handleLoadSample}
        sampleLabel="Load 16:9 Sample Clip"
        helperNote="Reframe horizontal videos into 9:16 Reels/Shorts, 1:1 Square, or 4:5 Portrait directly in your browser."
      />
    );
  }

  return (
    <div className="space-y-5">
      {specs && <MediaSpecsBar specs={specs} onReset={handleReset} disabled={isProcessing} />}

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
        {/* Left: Interactive Live Video Crop Stage */}
        <div className="lg:col-span-8 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden">
          <div className="bg-[#111827] p-4 flex items-center justify-center">
            <div
              ref={stageRef}
              className="relative inline-block max-w-full max-h-[460px] select-none touch-none overflow-hidden"
              style={{
                aspectRatio:
                  specs && specs.width > 0 ? `${specs.width} / ${specs.height}` : '16 / 9',
                width: '100%',
              }}
            >
              {isPreviewSuspended ? (
                <div className="w-full h-full flex items-center justify-center bg-[#111827] text-xs text-white/80">
                  <span className="inline-flex items-center gap-2">
                    <Loader2 className="w-4 h-4 animate-spin text-[#60A5FA]" />
                    Handing off hardware decoder for crop export...
                  </span>
                </div>
              ) : useCanvasPreview ? (
                <WebCodecsCanvasPreview
                  file={file}
                  suspended={isPreviewSuspended}
                  className="w-full h-full object-fill block"
                  ariaLabel="Hardware-decoded crop frame preview"
                  onError={(err) => setError(err.message)}
                />
              ) : error ? (
                <div className="w-full h-full flex flex-col items-center justify-center bg-[#111827] text-xs text-white/80 px-4 text-center space-y-1.5">
                  <AlertTriangle className="w-5 h-5 text-[#F87171]" />
                  <span>Preview unavailable for this file codec</span>
                </div>
              ) : (
                <video
                  ref={videoRef}
                  src={sourceUrl}
                  preload="auto"
                  playsInline
                  muted
                  loop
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
                      setCropRect(getCenteredPresetCrop(v.videoWidth, v.videoHeight, preset));
                      setPreviewNotice(null);
                    } else {
                      void activateFallbackOrDiagnose(file, v.error);
                    }
                  }}
                  onError={(e) => {
                    void activateFallbackOrDiagnose(file, e.currentTarget.error);
                  }}
                  onPlay={() => setIsPlaying(true)}
                  onPause={() => setIsPlaying(false)}
                  className="w-full h-full object-fill block"
                  aria-label="Live video crop preview"
                />
              )}

              {/* Dimmed exterior masks */}
              <div
                aria-hidden="true"
                className="absolute inset-0 pointer-events-none"
                style={{
                  background: 'rgba(17, 24, 39, 0.58)',
                  clipPath: `polygon(
                    0% 0%, 100% 0%, 100% 100%, 0% 100%, 0% 0%,
                    ${cropRect.x * 100}% ${cropRect.y * 100}%,
                    ${cropRect.x * 100}% ${(cropRect.y + cropRect.height) * 100}%,
                    ${(cropRect.x + cropRect.width) * 100}% ${(cropRect.y + cropRect.height) * 100}%,
                    ${(cropRect.x + cropRect.width) * 100}% ${cropRect.y * 100}%,
                    ${cropRect.x * 100}% ${cropRect.y * 100}%
                  )`,
                }}
              />

              {/* Draggable Crop Box */}
              <div
                role="region"
                aria-label="Draggable crop frame"
                onPointerDown={(e) => handlePointerDown(e, 'move')}
                onPointerMove={handlePointerMove}
                onPointerUp={handlePointerUp}
                className="absolute border-2 border-[#FFFFFF] cursor-move shadow-[0_0_0_1px_rgba(37,99,235,0.9)]"
                style={{
                  left: `${cropRect.x * 100}%`,
                  top: `${cropRect.y * 100}%`,
                  width: `${cropRect.width * 100}%`,
                  height: `${cropRect.height * 100}%`,
                }}
              >
                {/* Rule-of-thirds subtle grid lines */}
                <div className="absolute inset-0 pointer-events-none grid grid-cols-3 grid-rows-3">
                  <div className="border-r border-b border-white/25" />
                  <div className="border-r border-b border-white/25" />
                  <div className="border-b border-white/25" />
                  <div className="border-r border-b border-white/25" />
                  <div className="border-r border-b border-white/25" />
                  <div className="border-b border-white/25" />
                  <div className="border-r border-white/25" />
                  <div className="border-r border-white/25" />
                  <div />
                </div>

                {/* Bottom-Right Resize Handle (kept inside frame so it never clips at 100% bounds) */}
                <div
                  role="slider"
                  aria-label="Resize crop frame"
                  aria-valuenow={Math.round(cropRect.width * 100)}
                  tabIndex={0}
                  onPointerDown={(e) => handlePointerDown(e, 'resize-se')}
                  onPointerMove={handlePointerMove}
                  onPointerUp={handlePointerUp}
                  className="absolute right-1 bottom-1 w-5 h-5 rounded-sm bg-[#2563EB] border-2 border-white shadow-sm cursor-nwse-resize"
                />
              </div>
            </div>
          </div>

          <div className="px-4 sm:px-5 py-3.5 border-t border-[#E5E7EB] flex flex-wrap items-center justify-between gap-3">
            <button
              type="button"
              disabled={useCanvasPreview || Boolean(error)}
              onClick={() => {
                const v = videoRef.current;
                if (!v) return;
                if (v.paused) v.play().catch(() => {});
                else v.pause();
              }}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#111827] bg-[#F8F9FA] border border-[#E5E7EB] rounded-lg hover:bg-[#E5E7EB]/60 disabled:opacity-50 transition-colors"
            >
              {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
              {useCanvasPreview ? 'Static Frame Preview' : isPlaying ? 'Pause Preview' : 'Play Preview'}
            </button>

            <p className="text-xs text-[#4B5563] font-mono tabular-nums" data-testid="crop-dimensions-readout">
              {specs && specs.width > 0 ? (
                <>
                  Output: <strong className="text-[#111827]">{pixelCrop.width}×{pixelCrop.height}</strong> · Offset ({pixelCrop.x}, {pixelCrop.y})
                </>
              ) : (
                'Inspecting source frame...'
              )}
            </p>
          </div>
          {previewNotice && (
            <div className="px-4 sm:px-5 py-2.5 border-t border-[#E5E7EB] bg-[#F8F9FA] text-xs text-[#4B5563]">
              {previewNotice}
            </div>
          )}
        </div>

        {/* Right: Aspect Ratio Presets & Export */}
        <div className="lg:col-span-4 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 space-y-5">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#111827]">Aspect Ratio Preset</h2>
            <p className="text-xs text-[#4B5563] mt-0.5">
              Drag the crop box on the preview to position your subject.
            </p>
          </div>

          <div className="grid grid-cols-2 gap-2">
            {ASPECT_PRESETS.map((item) => {
              const active = preset === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  disabled={isProcessing}
                  onClick={() => applyPreset(item.id)}
                  className={`px-3 py-2.5 text-left rounded-lg border transition-colors ${
                    active
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-[#F8F9FA] text-[#111827] border-[#E5E7EB] hover:bg-[#E5E7EB]/60'
                  }`}
                >
                  <div className="font-mono text-xs font-semibold">{item.label}</div>
                  <div className={`text-[11px] ${active ? 'text-white/85' : 'text-[#4B5563]'}`}>
                    {item.hint}
                  </div>
                </button>
              );
            })}
          </div>

          {/* Fine Centering Actions */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={isProcessing}
              onClick={() => applyPreset(preset)}
              className="flex-1 px-3 py-2 text-xs font-medium text-[#111827] bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg hover:bg-[#F8F9FA] transition-colors"
            >
              Center Crop Box
            </button>
          </div>

          {/* Progressive Disclosure */}
          <div className="pt-3 border-t border-[#E5E7EB]">
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4B5563] hover:text-[#111827]"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {showAdvanced ? 'Hide Export Options' : 'Export Options (Bitrate & Audio)'}
            </button>

            {showAdvanced && (
              <div className="mt-3 space-y-3">
                <div className="space-y-1">
                  <div className="flex justify-between text-xs">
                    <label htmlFor="crop-bitrate" className="font-medium text-[#111827]">
                      Video Bitrate
                    </label>
                    <span className="font-mono tabular-nums text-[#4B5563]">{bitrateMbps} Mbps</span>
                  </div>
                  <input
                    id="crop-bitrate"
                    type="range"
                    min={1}
                    max={12}
                    step={0.5}
                    value={bitrateMbps}
                    disabled={isProcessing}
                    onChange={(e) => setBitrateMbps(Number(e.target.value))}
                    className="w-full accent-[#2563EB]"
                  />
                </div>

                <label className="inline-flex items-center gap-2 text-xs text-[#111827] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeAudio}
                    disabled={isProcessing}
                    onChange={(e) => setIncludeAudio(e.target.checked)}
                    className="rounded accent-[#2563EB]"
                  />
                  Preserve audio track (AAC)
                </label>
              </div>
            )}
          </div>

          {!isProcessing ? (
            <button
              type="button"
              onClick={handleExport}
              disabled={!specs || specs.width === 0}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Crop className="w-4 h-4" />
              Export Cropped MP4
            </button>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                  <span className="text-[#111827] flex items-center gap-1.5 truncate">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB] shrink-0" />
                    {progress?.detail || 'Cropping...'}
                  </span>
                  <span className="font-semibold text-[#2563EB]">{progress?.percent ?? 0}%</span>
                </div>
                <div className="h-2 rounded-full bg-[#E5E7EB] overflow-hidden">
                  <div
                    className="h-full bg-[#2563EB] transition-all duration-150"
                    style={{ width: `${progress?.percent ?? 0}%` }}
                  />
                </div>
              </div>
              <button
                type="button"
                onClick={() => abortRef.current?.abort()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-[#DC2626] bg-[#FFFFFF] border border-[#DC2626]/30 rounded-lg hover:bg-[#DC2626]/[0.05]"
              >
                <XCircle className="w-4 h-4" />
                Cancel Export
              </button>
            </div>
          )}

          {error && (
            <div
              role="alert"
              className="rounded-lg border border-[#DC2626]/30 bg-[#DC2626]/[0.05] px-3.5 py-2.5 text-xs text-[#991B1B]"
            >
              {error}
            </div>
          )}

          {result && resultUrl && (
            <div
              data-testid="cropper-result"
              className="rounded-lg border border-[#16A34A]/30 bg-[#16A34A]/[0.05] p-4 space-y-3"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#166534]">Cropped Clip Ready</span>
                <span className="font-mono tabular-nums text-[#111827]">
                  {result.width}×{result.height} · {formatBytes(result.blob.size)}
                </span>
              </div>
              <video
                src={resultUrl}
                controls
                playsInline
                className="w-full max-h-48 rounded-md bg-[#111827] object-contain"
                aria-label="Exported cropped video preview"
              />
              <button
                type="button"
                onClick={handleDownload}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-[#111827] rounded-lg hover:bg-[#1F2937]"
              >
                <Download className="w-4 h-4" />
                Download Cropped {result.extension.toUpperCase()}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
