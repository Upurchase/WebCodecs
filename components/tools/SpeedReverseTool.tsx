'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FastForward,
  Rewind,
  Repeat,
  VolumeX,
  Volume2,
  AlertTriangle,
  Download,
  Loader2,
  XCircle,
} from 'lucide-react';
import { VideoDropzone } from '@/components/workspace/VideoDropzone';
import { MediaSpecsBar, MediaSpecs } from '@/components/workspace/MediaSpecsBar';
import { WebCodecsCanvasPreview } from '@/components/workspace/WebCodecsCanvasPreview';
import {
  calculateScaledDimensions,
  calculateSpeedPlan,
  formatBytes,
  SpeedMode,
  toEvenDimension,
} from '@/lib/video/math';
import {
  probeMp4MetadataFallback,
  transcodeVideoToMp4,
  TranscodeProgress,
  TranscodeResult,
} from '@/lib/video/webcodecs-engine';
import { diagnoseVideoDecodeFailure } from '@/lib/video/capabilities';
import { generateSampleVideoFile } from '@/lib/video/sample-video';

const SPEED_PRESETS = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 2, 4];
type ProcessingResolutionCap = 'auto' | '720' | '1080' | 'original';

interface SpeedReverseToolProps {
  initialMode?: SpeedMode;
  initialSpeed?: number;
}

export function SpeedReverseTool({
  initialMode = 'boomerang',
  initialSpeed = 1,
}: SpeedReverseToolProps = {}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const selectionIdRef = useRef(0);

  const [file, setFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [specs, setSpecs] = useState<MediaSpecs | null>(null);

  const [mode, setMode] = useState<SpeedMode>(initialMode);
  const [speed, setSpeed] = useState<number>(initialSpeed);
  const [keepAudioAt1x, setKeepAudioAt1x] = useState<boolean>(true);
  const [resCap, setResCap] = useState<ProcessingResolutionCap>('auto');

  const [isPreviewSuspended, setIsPreviewSuspended] = useState(false);
  const [useCanvasPreview, setUseCanvasPreview] = useState(false);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);
  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState<TranscodeProgress | null>(null);
  const [result, setResult] = useState<TranscodeResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  // Keep live HTML5 preview playback rate synced in Speed mode
  useEffect(() => {
    if (videoRef.current && !resultUrl && !isPreviewSuspended && !useCanvasPreview) {
      try {
        videoRef.current.playbackRate = mode === 'speed' ? speed : 1;
      } catch {
        // ignore unsupported browser playbackRate bounds
      }
    }
  }, [speed, mode, resultUrl, isPreviewSuspended, useCanvasPreview]);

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
          `Using hardware WebCodecs frame preview (${probed.width}×${probed.height}, ${probed.codec}). Export runs directly via hardware WebCodecs.`
        );
        setError(null);
        return;
      }
      const diagnostic = await diagnoseVideoDecodeFailure(targetFile, mediaErr);
      setError(diagnostic);
    },
    []
  );

  // Guard against mobile browsers stalling silently with videoWidth === 0
  useEffect(() => {
    if (!file || resultUrl || isPreviewSuspended || useCanvasPreview || error) return;
    if (specs && specs.width > 0 && specs.durationSeconds > 0 && videoRef.current && videoRef.current.videoWidth > 0) {
      return;
    }

    const timer = setTimeout(() => {
      const v = videoRef.current;
      if (v && v.videoWidth === 0 && !resultUrl && !useCanvasPreview) {
        void activateFallbackOrDiagnose(file, v.error);
      }
    }, 1600);

    return () => clearTimeout(timer);
  }, [file, specs, resultUrl, isPreviewSuspended, useCanvasPreview, error, activateFallbackOrDiagnose]);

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
    setIsPreviewSuspended(true);
  }, []);

  const resumePreviewDecoder = useCallback(() => {
    setIsPreviewSuspended(false);
  }, []);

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

  const handleFileSelected = useCallback((selected: File) => {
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

    // Immediately probe MP4 moov header in <10ms so dimensions/duration populate right away on mobile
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
  }, []);

  const handleLoadSample = useCallback(async () => {
    const sample = await generateSampleVideoFile({ durationSeconds: 2.0 });
    handleFileSelected(sample);
  }, [handleFileSelected]);

  const plan = useMemo(() => {
    const dur = specs?.durationSeconds && specs.durationSeconds > 0 ? specs.durationSeconds : 0;
    return calculateSpeedPlan(dur, speed, mode, 30);
  }, [specs, speed, mode]);

  const outputDimensions = useMemo(() => {
    if (!specs || specs.width <= 0 || specs.height <= 0) {
      return { width: 0, height: 0 };
    }
    const shortEdge = Math.min(specs.width, specs.height);
    if (resCap === 'original') {
      return { width: toEvenDimension(specs.width), height: toEvenDimension(specs.height) };
    }
    const targetShortMax =
      resCap === '720'
        ? 720
        : resCap === '1080'
          ? 1080
          : mode === 'speed'
            ? 1080
            : 720;

    if (shortEdge <= targetShortMax) {
      return { width: toEvenDimension(specs.width), height: toEvenDimension(specs.height) };
    }
    return calculateScaledDimensions(specs.width, specs.height, targetShortMax / shortEdge);
  }, [specs, resCap, mode]);

  const handleExport = async () => {
    if (!file || !specs || specs.durationSeconds <= 0 || specs.width <= 0 || isProcessing) return;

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
        outputWidth: outputDimensions.width > 0 ? outputDimensions.width : toEvenDimension(specs.width),
        outputHeight:
          outputDimensions.height > 0 ? outputDimensions.height : toEvenDimension(specs.height),
        videoBitrateBps: 3_500_000,
        fps: plan.targetFps,
        includeAudio: plan.preserveAudioRecommended && keepAudioAt1x,
        mode,
        speed,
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
        setError('Export cancelled cleanly.');
      } else {
        setError(err instanceof Error ? err.message : 'Speed/reverse processing failed.');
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
    const suffix = mode === 'speed' ? `${speed}x` : `${mode}_${speed}x`;
    const a = document.createElement('a');
    a.href = resultUrl;
    a.download = `${base}_${suffix}.${result.extension}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  if (!file || !sourceUrl) {
    return (
      <VideoDropzone
        onFileSelected={handleFileSelected}
        onLoadSample={handleLoadSample}
        sampleLabel="Load 2s Motion Sample Clip"
        helperNote="Adjust speed from 0.25x to 4x, play clips backwards, or build smooth boomerang loops locally."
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
        {/* Left: Source or Exported Video Preview */}
        <div className="lg:col-span-7 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden">
          <div className="bg-[#111827] aspect-video flex items-center justify-center px-4 overflow-hidden">
            {isPreviewSuspended ? (
              <div className="text-center space-y-2 text-xs text-white/80">
                <Loader2 className="w-5 h-5 animate-spin mx-auto text-[#60A5FA]" />
                <p>Hardware video decoder handed off cleanly for export...</p>
              </div>
            ) : !resultUrl && useCanvasPreview ? (
              <WebCodecsCanvasPreview
                file={file}
                suspended={isPreviewSuspended}
                ariaLabel="Hardware-decoded source frame preview"
                onError={(err) => setError(err.message)}
              />
            ) : !resultUrl && error ? (
              <div className="text-center space-y-2 text-xs text-white/80 max-w-sm py-6">
                <AlertTriangle className="w-6 h-6 mx-auto text-[#F87171]" />
                <p className="font-medium text-white">Preview unavailable for this file codec</p>
                <p className="text-white/70">See codec details above. Choose a compatible H.264/VP9 MP4 to continue.</p>
              </div>
            ) : (
              <video
                ref={videoRef}
                key={resultUrl || sourceUrl}
                src={resultUrl || sourceUrl}
                controls
                preload="auto"
                loop={Boolean(resultUrl && mode === 'boomerang')}
                playsInline
                onLoadedMetadata={(e) => {
                  if (resultUrl) return;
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
                onError={(e) => {
                  if (resultUrl) return;
                  void activateFallbackOrDiagnose(file, e.currentTarget.error);
                }}
                className="w-full h-full object-contain"
                aria-label={resultUrl ? 'Exported retimed video preview' : 'Original video preview'}
              />
            )}
          </div>
          <div className="px-5 py-3.5 border-t border-[#E5E7EB] flex flex-wrap items-center justify-between gap-2 text-xs text-[#4B5563]">
            <span className="font-medium text-[#111827]">
              {resultUrl
                ? `Previewing Exported ${mode.charAt(0).toUpperCase() + mode.slice(1)} Clip`
                : mode === 'speed'
                  ? `Live Preview (${speed}x Playback)`
                  : 'Original Clip (Export to preview reverse/boomerang)'}
            </span>
            <span className="font-mono tabular-nums">
              {outputDimensions.width > 0
                ? `${outputDimensions.width}×${outputDimensions.height} · Est. ${plan.outputDurationSeconds.toFixed(2)}s`
                : 'Inspecting media header...'}
            </span>
          </div>
          {previewNotice && (
            <div className="px-5 py-2.5 border-t border-[#E5E7EB] bg-[#F8F9FA] text-xs text-[#4B5563]">
              {previewNotice}
            </div>
          )}
        </div>

        {/* Right: Mode, Speed & Audio Guidance */}
        <div className="lg:col-span-5 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 space-y-5">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#111827]">Playback Mode</h2>
            <p className="text-xs text-[#4B5563] mt-0.5">
              Choose speed change, full reverse, or forward-and-back boomerang.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-1.5 p-1 bg-[#F8F9FA] border border-[#E5E7EB] rounded-lg">
            {(
              [
                { id: 'speed', label: 'Speed', Icon: FastForward },
                { id: 'reverse', label: 'Reverse', Icon: Rewind },
                { id: 'boomerang', label: 'Boomerang', Icon: Repeat },
              ] as const
            ).map(({ id, label, Icon }) => {
              const active = mode === id;
              return (
                <button
                  key={id}
                  type="button"
                  disabled={isProcessing}
                  onClick={() => setMode(id)}
                  className={`inline-flex items-center justify-center gap-1.5 py-2 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#FFFFFF] text-[#111827] shadow-xs border border-[#E5E7EB]'
                      : 'text-[#4B5563] hover:text-[#111827]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {label}
                </button>
              );
            })}
          </div>

          {/* Speed Presets */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="speed-slider" className="font-medium text-[#111827]">
                Speed Multiplier
              </label>
              <span className="font-mono font-semibold tabular-nums text-[#2563EB]">{speed}x</span>
            </div>

            <div className="grid grid-cols-4 gap-1.5">
              {SPEED_PRESETS.map((val) => (
                <button
                  key={val}
                  type="button"
                  disabled={isProcessing}
                  onClick={() => setSpeed(val)}
                  className={`py-1.5 text-xs font-mono tabular-nums rounded-md border transition-colors ${
                    speed === val
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-[#F8F9FA] text-[#111827] border-[#E5E7EB] hover:bg-[#E5E7EB]/60'
                  }`}
                >
                  {val}x
                </button>
              ))}
            </div>

            <input
              id="speed-slider"
              type="range"
              min={0.25}
              max={4}
              step={0.05}
              value={speed}
              disabled={isProcessing}
              onChange={(e) => setSpeed(Number(e.target.value))}
              className="w-full accent-[#2563EB] mt-1"
            />
          </div>

          {/* Processing Resolution (Protects Android/Mobile RAM & MediaCodec) */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <label htmlFor="speed-res-cap" className="font-medium text-[#111827]">
                Processing Resolution
              </label>
              <span className="font-mono tabular-nums text-[#4B5563]">
                {outputDimensions.width > 0
                  ? `${outputDimensions.width}×${outputDimensions.height}`
                  : 'Pending...'}
              </span>
            </div>
            <select
              id="speed-res-cap"
              value={resCap}
              disabled={isProcessing}
              onChange={(e) => setResCap(e.target.value as ProcessingResolutionCap)}
              className="w-full px-3 py-2 text-xs bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg text-[#111827]"
            >
              <option value="auto">Auto (720p max Reverse/Boomerang · 1080p Speed)</option>
              <option value="720">720p Max (Fastest & Mobile-Safe)</option>
              <option value="1080">1080p Max (HD)</option>
              <option value="original">Original Resolution</option>
            </select>
          </div>

          {/* Timing Readout */}
          <div className="border-t border-b border-[#E5E7EB] py-3 space-y-1.5 text-xs">
            <div className="flex justify-between">
              <span className="text-[#4B5563]">Output Duration</span>
              <span className="font-mono font-medium tabular-nums text-[#111827]">
                {plan.outputDurationSeconds.toFixed(2)}s
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-[#4B5563]">Frames to Encode</span>
              <span className="font-mono tabular-nums text-[#111827]">
                ~{plan.estimatedFrames.toLocaleString()} ({plan.targetFps} fps)
              </span>
            </div>
          </div>

          {/* Honest Audio Behavior Guidance */}
          <div className="rounded-lg border border-[#E5E7EB] bg-[#F8F9FA] p-3.5 space-y-2">
            <div className="flex items-start gap-2.5 text-xs text-[#4B5563] leading-relaxed">
              {plan.preserveAudioRecommended ? (
                <Volume2 className="w-4 h-4 text-[#2563EB] shrink-0 mt-0.5" />
              ) : (
                <VolumeX className="w-4 h-4 text-[#4B5563] shrink-0 mt-0.5" />
              )}
              <span>{plan.audioGuidance}</span>
            </div>

            {plan.preserveAudioRecommended && (
              <label className="inline-flex items-center gap-2 text-xs text-[#111827] pl-6 cursor-pointer">
                <input
                  type="checkbox"
                  checked={keepAudioAt1x}
                  disabled={isProcessing}
                  onChange={(e) => setKeepAudioAt1x(e.target.checked)}
                  className="rounded accent-[#2563EB]"
                />
                Keep original AAC audio
              </label>
            )}
          </div>

          {/* Memory Advisory if Reverse/Boomerang clip is long */}
          {plan.memoryAdvisory && (
            <div
              role="status"
              className="rounded-lg border border-[#D97706]/30 bg-[#D97706]/[0.06] px-3.5 py-2.5 text-xs text-[#92400E] flex items-start gap-2"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
              <span>{plan.memoryAdvisory}</span>
            </div>
          )}

          {!isProcessing ? (
            <button
              type="button"
              onClick={handleExport}
              disabled={!specs || specs.width <= 0 || specs.durationSeconds <= 0}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              Export {mode === 'speed' ? `${speed}x Video` : mode === 'reverse' ? 'Reversed Video' : 'Boomerang MP4'}
            </button>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                  <span className="text-[#111827] flex items-center gap-1.5 truncate">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB] shrink-0" />
                    {progress?.detail || 'Processing...'}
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
                Cancel Processing
              </button>
            </div>
          )}

          {result && (
            <div
              data-testid="speed-result"
              className="rounded-lg border border-[#16A34A]/30 bg-[#16A34A]/[0.05] p-4 space-y-2.5"
            >
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[#166534]">Export Complete</span>
                <span className="font-mono tabular-nums text-[#111827]">
                  {result.durationSeconds.toFixed(2)}s · {formatBytes(result.blob.size)}
                </span>
              </div>
              <p className="text-xs text-[#4B5563]">{result.audioNote}</p>
              <button
                type="button"
                onClick={handleDownload}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#111827] rounded-lg hover:bg-[#1F2937]"
              >
                <Download className="w-4 h-4" />
                Download {result.extension.toUpperCase()}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
