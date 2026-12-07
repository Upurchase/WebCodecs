'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  SlidersHorizontal,
  AlertTriangle,
  CheckCircle2,
  XCircle,
  Loader2,
  Play,
} from 'lucide-react';
import { VideoDropzone } from '@/components/workspace/VideoDropzone';
import { MediaSpecsBar, MediaSpecs } from '@/components/workspace/MediaSpecsBar';
import { WebCodecsCanvasPreview } from '@/components/workspace/WebCodecsCanvasPreview';
import {
  calculateScaledDimensions,
  calculateTargetBitrate,
  formatBitrate,
  formatBytes,
} from '@/lib/video/math';
import {
  probeMp4MetadataFallback,
  transcodeVideoToMp4,
  TranscodeProgress,
  TranscodeResult,
} from '@/lib/video/webcodecs-engine';
import { diagnoseVideoDecodeFailure } from '@/lib/video/capabilities';
import { generateSampleVideoFile } from '@/lib/video/sample-video';

const SIZE_PRESETS = [
  { label: '10 MB · Discord', mb: 10 },
  { label: '16 MB · WhatsApp', mb: 16 },
  { label: '25 MB · Email', mb: 25 },
];

type ResolutionCap = 'original' | '1080' | '720' | '540';

interface VideoCompressorToolProps {
  initialTargetMb?: number;
  initialResCap?: ResolutionCap;
}

export function VideoCompressorTool({
  initialTargetMb = 10,
  initialResCap = 'original',
}: VideoCompressorToolProps = {}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const abortRef = useRef<AbortController | null>(null);
  const selectionIdRef = useRef(0);

  const [file, setFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [specs, setSpecs] = useState<MediaSpecs | null>(null);
  const [isPreviewSuspended, setIsPreviewSuspended] = useState(false);
  const [useCanvasPreview, setUseCanvasPreview] = useState(false);
  const [previewNotice, setPreviewNotice] = useState<string | null>(null);

  // Target compression controls
  const [targetMB, setTargetMB] = useState<number>(initialTargetMb);
  const [customMbInput, setCustomMbInput] = useState<string>(String(initialTargetMb));
  const [resCap, setResCap] = useState<ResolutionCap>(initialResCap);
  const [targetFps, setTargetFps] = useState<number>(30);
  const [includeAudio, setIncludeAudio] = useState<boolean>(true);
  const [audioKbps, setAudioKbps] = useState<number>(128);
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);

  // Processing state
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
          `Using hardware WebCodecs frame preview (${probed.width}×${probed.height}, ${probed.codec}). Compression runs directly via hardware WebCodecs.`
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
    setProgress(null);

    setFile(selected);
    const url = URL.createObjectURL(selected);
    setSourceUrl(url);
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
      }
    });
  }, []);

  const handleLoadSample = useCallback(async () => {
    const sample = await generateSampleVideoFile({ durationSeconds: 2.5 });
    handleFileSelected(sample);
    setTargetMB(1);
    setCustomMbInput('1');
  }, [handleFileSelected]);

  const outputDimensions = useMemo(() => {
    if (!specs || specs.width === 0 || specs.height === 0) {
      return { width: 0, height: 0 };
    }
    if (resCap === 'original') {
      return calculateScaledDimensions(specs.width, specs.height, 1);
    }
    const maxHeight = Number(resCap);
    if (specs.height <= maxHeight) {
      return calculateScaledDimensions(specs.width, specs.height, 1);
    }
    return calculateScaledDimensions(specs.width, specs.height, maxHeight / specs.height);
  }, [specs, resCap]);

  const bitratePlan = useMemo(() => {
    const duration = specs?.durationSeconds && specs.durationSeconds > 0 ? specs.durationSeconds : 10;
    const w = outputDimensions.width > 0 ? outputDimensions.width : 1280;
    const h = outputDimensions.height > 0 ? outputDimensions.height : 720;
    return calculateTargetBitrate({
      targetMB,
      durationSeconds: duration,
      width: w,
      height: h,
      includeAudio,
      audioBitrateKbps: audioKbps,
    });
  }, [targetMB, specs, outputDimensions, includeAudio, audioKbps]);

  const handleCompress = async () => {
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
        outputWidth: outputDimensions.width,
        outputHeight: outputDimensions.height,
        videoBitrateBps: bitratePlan.videoBitrateBps,
        fps: targetFps,
        includeAudio,
        audioBitrateBps: bitratePlan.audioBitrateBps || 96_000,
        onSuspendPreview: suspendPreviewDecoder,
        onResumePreview: resumePreviewDecoder,
        signal: controller.signal,
        onProgress: setProgress,
      });

      const outUrl = URL.createObjectURL(output.blob);
      setResult(output);
      setResultUrl(outUrl);
      setPreviewNotice(null);
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Compression cancelled cleanly.');
      } else {
        setError(err instanceof Error ? err.message : 'Compression failed in browser.');
      }
    } finally {
      resumePreviewDecoder();
      setIsProcessing(false);
      abortRef.current = null;
    }
  };

  const handleCancel = () => {
    abortRef.current?.abort();
  };

  const handleDownloadOutput = () => {
    if (!result || !resultUrl || !file) return;
    const base = file.name.replace(/\.[^.]+$/, '');
    const a = document.createElement('a');
    a.href = resultUrl;
    a.download = `${base}_${targetMB}mb.${result.extension}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  if (!file || !sourceUrl) {
    return (
      <VideoDropzone
        onFileSelected={handleFileSelected}
        onLoadSample={handleLoadSample}
        sampleLabel="Load 720p Sample Clip"
        helperNote="Drop an MP4, MOV, or WebM file. FrameFlow computes exact video bitrate from your clip duration locally."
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
        {/* Left: Preview / Output Comparison */}
        <div className="lg:col-span-7 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden">
          <div className="bg-[#111827] aspect-video flex items-center justify-center px-4 overflow-hidden">
            {isPreviewSuspended ? (
              <div className="text-center space-y-2 text-xs text-white/80">
                <Loader2 className="w-5 h-5 animate-spin mx-auto text-[#60A5FA]" />
                <p>Hardware video decoder handed off cleanly for compression...</p>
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
                aria-label={resultUrl ? 'Compressed output video preview' : 'Source video preview'}
              />
            )}
          </div>
          <div className="px-5 py-3.5 border-t border-[#E5E7EB] flex items-center justify-between text-xs text-[#4B5563]">
            <span className="font-medium text-[#111827]">
              {resultUrl ? 'Previewing Compressed Output' : 'Previewing Original Source'}
            </span>
            <span className="font-mono tabular-nums">
              {outputDimensions.width > 0
                ? `${outputDimensions.width}×${outputDimensions.height} · ${targetFps} fps`
                : 'Inspecting media header...'}
            </span>
          </div>
          {previewNotice && (
            <div className="px-5 py-2.5 border-t border-[#E5E7EB] bg-[#F8F9FA] text-xs text-[#4B5563]">
              {previewNotice}
            </div>
          )}
        </div>

        {/* Right: Target File-Size Planner & Encoder Controls */}
        <div className="lg:col-span-5 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 space-y-5">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#111827]">
              Target File Size Budget
            </h2>
            <p className="text-xs text-[#4B5563] mt-0.5">
              One-click platform limits or custom MB cap.
            </p>
          </div>

          {/* Preset Buttons */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            {SIZE_PRESETS.map((preset) => {
              const active = targetMB === preset.mb;
              return (
                <button
                  key={preset.mb}
                  type="button"
                  disabled={isProcessing}
                  onClick={() => {
                    setTargetMB(preset.mb);
                    setCustomMbInput(String(preset.mb));
                  }}
                  className={`px-3 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-[#2563EB] text-white border-[#2563EB]'
                      : 'bg-[#F8F9FA] text-[#111827] border-[#E5E7EB] hover:bg-[#E5E7EB]/60'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>

          {/* Custom MB Input */}
          <div className="space-y-1.5">
            <label htmlFor="custom-mb-input" className="block text-xs font-medium text-[#111827]">
              Custom Target Size (MB)
            </label>
            <div className="flex items-center gap-2">
              <input
                id="custom-mb-input"
                type="number"
                min={0.5}
                max={500}
                step={0.5}
                disabled={isProcessing}
                value={customMbInput}
                onChange={(e) => {
                  setCustomMbInput(e.target.value);
                  const parsed = Number.parseFloat(e.target.value);
                  if (Number.isFinite(parsed) && parsed >= 0.5 && parsed <= 500) {
                    setTargetMB(parsed);
                  }
                }}
                className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg text-[#111827]"
              />
              <span className="text-xs font-mono text-[#4B5563] shrink-0">MB</span>
            </div>
          </div>

          {/* Real-Time Bitrate Calculation Readout */}
          <div className="border-t border-b border-[#E5E7EB] py-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between">
              <span className="text-[#4B5563]">Calculated Video Bitrate</span>
              <span className="font-mono font-medium tabular-nums text-[#111827]">
                {formatBitrate(bitratePlan.videoBitrateBps)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#4B5563]">Audio Allocation</span>
              <span className="font-mono tabular-nums text-[#111827]">
                {includeAudio ? formatBitrate(bitratePlan.audioBitrateBps) : 'Muted (0 kbps)'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[#4B5563]">Estimated Output</span>
              <span className="font-mono tabular-nums text-[#111827]">
                ~{formatBytes(bitratePlan.estimatedTotalBytes)}
              </span>
            </div>
          </div>

          {/* Honest Quality Advisory */}
          <div
            role="status"
            data-testid="compressor-advisory"
            className={`rounded-lg border px-3.5 py-3 text-xs leading-relaxed flex items-start gap-2.5 ${
              bitratePlan.qualityAssessment === 'unrealistic'
                ? 'border-[#DC2626]/30 bg-[#DC2626]/[0.05] text-[#991B1B]'
                : bitratePlan.qualityAssessment === 'heavy-degradation'
                  ? 'border-[#D97706]/30 bg-[#D97706]/[0.06] text-[#92400E]'
                  : 'border-[#E5E7EB] bg-[#F8F9FA] text-[#4B5563]'
            }`}
          >
            {bitratePlan.qualityAssessment === 'unrealistic' ||
            bitratePlan.qualityAssessment === 'heavy-degradation' ? (
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
            )}
            <span>{bitratePlan.advisoryMessage}</span>
          </div>

          {/* Progressive Disclosure: Advanced Controls */}
          <div>
            <button
              type="button"
              onClick={() => setShowAdvanced((v) => !v)}
              aria-expanded={showAdvanced}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4B5563] hover:text-[#111827] transition-colors"
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
              {showAdvanced ? 'Hide Advanced Controls' : 'Advanced Controls (Scale, FPS, Audio)'}
            </button>

            {showAdvanced && (
              <div className="mt-3 pt-3 border-t border-[#E5E7EB] space-y-3.5">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="comp-res-cap" className="block text-xs font-medium text-[#111827]">
                      Max Resolution
                    </label>
                    <select
                      id="comp-res-cap"
                      value={resCap}
                      disabled={isProcessing}
                      onChange={(e) => setResCap(e.target.value as ResolutionCap)}
                      className="w-full px-2.5 py-1.5 text-xs bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg"
                    >
                      <option value="original">Original</option>
                      <option value="1080">1080p Max</option>
                      <option value="720">720p Max</option>
                      <option value="540">540p Max</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="comp-fps" className="block text-xs font-medium text-[#111827]">
                      Target FPS
                    </label>
                    <select
                      id="comp-fps"
                      value={targetFps}
                      disabled={isProcessing}
                      onChange={(e) => setTargetFps(Number(e.target.value))}
                      className="w-full px-2.5 py-1.5 text-xs font-mono bg-[#FFFFFF] border border-[#E5E7EB] rounded-lg"
                    >
                      <option value={30}>30 fps</option>
                      <option value={24}>24 fps</option>
                      <option value={20}>20 fps</option>
                    </select>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <label className="inline-flex items-center gap-2 text-xs text-[#111827] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={includeAudio}
                      disabled={isProcessing}
                      onChange={(e) => setIncludeAudio(e.target.checked)}
                      className="rounded accent-[#2563EB]"
                    />
                    Keep audio track (AAC)
                  </label>

                  {includeAudio && (
                    <select
                      aria-label="Audio bitrate"
                      value={audioKbps}
                      disabled={isProcessing}
                      onChange={(e) => setAudioKbps(Number(e.target.value))}
                      className="px-2 py-1 text-xs font-mono bg-[#FFFFFF] border border-[#E5E7EB] rounded-md"
                    >
                      <option value={64}>64 kbps</option>
                      <option value={96}>96 kbps</option>
                      <option value={128}>128 kbps</option>
                    </select>
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Primary Encode Action or Progress + Cancel */}
          {!isProcessing ? (
            <button
              type="button"
              onClick={handleCompress}
              disabled={!specs || specs.width <= 0 || specs.durationSeconds <= 0}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Play className="w-4 h-4" />
              Compress to ~{targetMB} MB
            </button>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                  <span className="text-[#111827] flex items-center gap-1.5">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB]" />
                    {progress?.detail || 'Encoding...'}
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
                onClick={handleCancel}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-medium text-[#DC2626] bg-[#FFFFFF] border border-[#DC2626]/30 rounded-lg hover:bg-[#DC2626]/[0.05] transition-colors"
              >
                <XCircle className="w-4 h-4" />
                Cancel Encoding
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

          {/* Export Output Card */}
          {result && (
            <div
              data-testid="compressor-result"
              className="rounded-lg border border-[#16A34A]/30 bg-[#16A34A]/[0.05] p-4 space-y-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div>
                  <p className="text-xs font-semibold text-[#166534]">Compression Complete</p>
                  <p className="text-xs font-mono tabular-nums text-[#111827] mt-0.5">
                    {formatBytes(file.size)} → <strong>{formatBytes(result.blob.size)}</strong>
                  </p>
                </div>
                <span className="font-mono text-xs tabular-nums text-[#166534]">
                  {result.extension.toUpperCase()}
                </span>
              </div>
              <p className="text-xs text-[#4B5563]">{result.audioNote}</p>
              <p className="text-[11px] font-mono text-[#4B5563]">Engine: {result.encoderUsed}</p>
              <button
                type="button"
                onClick={handleDownloadOutput}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#111827] rounded-lg hover:bg-[#1F2937] transition-colors"
              >
                <Download className="w-4 h-4" />
                Download Compressed {result.extension.toUpperCase()}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
