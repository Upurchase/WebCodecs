'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Wrench,
  CheckCircle2,
  AlertTriangle,
  XOctagon,
  Download,
  Loader2,
  XCircle,
} from 'lucide-react';
import { VideoDropzone } from '@/components/workspace/VideoDropzone';
import { MediaSpecsBar, MediaSpecs } from '@/components/workspace/MediaSpecsBar';
import {
  ContainerInspection,
  inspectContainerBuffer,
} from '@/lib/video/container-inspector';
import { formatBytes, toEvenDimension } from '@/lib/video/math';
import {
  probeMp4MetadataFallback,
  transcodeVideoToMp4,
  TranscodeProgress,
  TranscodeResult,
} from '@/lib/video/webcodecs-engine';
import { diagnoseVideoDecodeFailure } from '@/lib/video/capabilities';
import { generateSampleVideoFile } from '@/lib/video/sample-video';

interface PlaybackDiagnostic {
  playable: boolean;
  reportedInfinityDuration: boolean;
  resolvedDuration: number | null;
  width: number;
  height: number;
  errorMessage: string | null;
}

export function UnseekableFixerTool() {
  const abortRef = useRef<AbortController | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [specs, setSpecs] = useState<MediaSpecs | null>(null);
  const [inspection, setInspection] = useState<ContainerInspection | null>(null);
  const [playbackDiag, setPlaybackDiag] = useState<PlaybackDiagnostic | null>(null);
  const [includeAudio, setIncludeAudio] = useState(true);
  const [probeDone, setProbeDone] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [progress, setProgress] = useState<TranscodeProgress | null>(null);
  const [result, setResult] = useState<TranscodeResult | null>(null);
  const [resultUrl, setResultUrl] = useState<string | null>(null);
  const [afterInspection, setAfterInspection] = useState<ContainerInspection | null>(null);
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

  const handleReset = useCallback(() => {
    abortRef.current?.abort();
    setFile(null);
    setSourceUrl(null);
    setSpecs(null);
    setInspection(null);
    setPlaybackDiag(null);
    setProbeDone(false);
    setResult(null);
    setResultUrl(null);
    setAfterInspection(null);
    setProgress(null);
    setIsProcessing(false);
    setError(null);
  }, []);

  const handleFileSelected = useCallback(async (selected: File) => {
    setResult(null);
    setResultUrl(null);
    setAfterInspection(null);
    setPlaybackDiag(null);
    setProbeDone(false);
    setError(null);

    setFile(selected);
    setSpecs({
      fileName: selected.name,
      fileSizeBytes: selected.size,
      width: 0,
      height: 0,
      durationSeconds: Number.NaN,
    });

    // 1. Inspect binary container structure before mounting probe <video>
    try {
      const slice =
        selected.size <= 120 * 1024 * 1024 ? selected : selected.slice(0, 16 * 1024 * 1024);
      const buf = await slice.arrayBuffer();
      const report = inspectContainerBuffer(buf, selected.name);
      const headerMeta =
        report.format === 'MP4 / ISO BMFF' ||
        report.format === 'QuickTime MOV' ||
        report.format === 'WebM / Matroska'
          ? await probeMp4MetadataFallback(selected)
          : null;
      setInspection(report);
      setSpecs({
        fileName: selected.name,
        fileSizeBytes: selected.size,
        width: headerMeta?.width ?? 0,
        height: headerMeta?.height ?? 0,
        durationSeconds: headerMeta?.durationSeconds ?? Number.NaN,
        containerLabel: report.format,
      });
      if (headerMeta && headerMeta.decoderSupported && headerMeta.width > 0 && headerMeta.durationSeconds > 0) {
        setPlaybackDiag({
          playable: true,
          reportedInfinityDuration: report.hasWebmDuration === false,
          resolvedDuration: headerMeta.durationSeconds,
          width: headerMeta.width,
          height: headerMeta.height,
          errorMessage: null,
        });
        setProbeDone(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to inspect binary container.');
    }

    const url = URL.createObjectURL(selected);
    setSourceUrl(url);
  }, []);

  // Synthesize an unindexed WebM MediaRecorder clip on demand so users can test real seekability repair
  const handleLoadSampleUnseekable = useCallback(async () => {
    if (typeof MediaRecorder !== 'undefined') {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 960;
        canvas.height = 540;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          const stream = canvas.captureStream(24);
          const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
            ? 'video/webm;codecs=vp8'
            : 'video/webm';
          const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 1_500_000 });
          const chunks: Blob[] = [];
          recorder.ondataavailable = (e) => {
            if (e.data.size > 0) chunks.push(e.data);
          };
          const finished = new Promise<Blob>((resolve) => {
            recorder.onstop = () => resolve(new Blob(chunks, { type: mime }));
          });
          recorder.start();

          for (let i = 0; i < 36; i++) {
            ctx.fillStyle = '#0F172A';
            ctx.fillRect(0, 0, 960, 540);
            ctx.fillStyle = '#2563EB';
            ctx.fillRect(80 + i * 20, 220, 80, 80);
            ctx.fillStyle = '#FFFFFF';
            ctx.font = '600 28px monospace';
            ctx.fillText(`Unindexed WebM Sample · Frame ${i + 1}/36`, 80, 120);
            await new Promise((r) => setTimeout(r, 42));
          }
          recorder.stop();
          const blob = await finished;
          const webmFile = new File([blob], 'unseekable-screen-recording.webm', { type: mime });
          await handleFileSelected(webmFile);
          return;
        }
      } catch {
        // fallback to standard MP4 sample below
      }
    }
    const fallback = await generateSampleVideoFile({ durationSeconds: 2.0 });
    await handleFileSelected(fallback);
  }, [handleFileSelected]);

  const handleRebuild = async () => {
    if (!file || !playbackDiag?.playable || isProcessing) return;

    setResultUrl(null);
    setResult(null);
    setAfterInspection(null);
    setError(null);
    setIsProcessing(true);

    const controller = new AbortController();
    abortRef.current = controller;

    try {
      const output = await transcodeVideoToMp4({
        file,
        sourceWidth: playbackDiag.width || 1280,
        sourceHeight: playbackDiag.height || 720,
        sourceDuration: playbackDiag.resolvedDuration || 2,
        outputWidth: toEvenDimension(playbackDiag.width || 1280),
        outputHeight: toEvenDimension(playbackDiag.height || 720),
        videoBitrateBps: 3_500_000,
        fps: 30,
        includeAudio,
        onSuspendPreview: () => setProbeDone(true),
        signal: controller.signal,
        onProgress: setProgress,
      });

      const rebuiltBuf = await output.blob.arrayBuffer();
      const verified = inspectContainerBuffer(rebuiltBuf, `fixed.${output.extension}`);
      setAfterInspection(verified);
      setResult(output);
      setResultUrl(URL.createObjectURL(output.blob));
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Rebuild cancelled cleanly.');
      } else {
        setError(err instanceof Error ? err.message : 'Unable to rebuild seekable MP4 in browser.');
      }
    } finally {
      setIsProcessing(false);
      abortRef.current = null;
    }
  };

  const handleDownload = () => {
    if (!result || !resultUrl || !file) return;
    const base = file.name.replace(/\.[^.]+$/, '');
    const a = document.createElement('a');
    a.href = resultUrl;
    a.download = `${base}_seekable_fixed.${result.extension}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  if (!file || !sourceUrl) {
    return (
      <VideoDropzone
        onFileSelected={handleFileSelected}
        onLoadSample={handleLoadSampleUnseekable}
        sampleLabel="Generate Sample Unseekable WebM"
        helperNote="Drop an unseekable WebM screen recording or broken-timeline MP4 to run local container & seekability diagnostics."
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

      {/* Probe browser decodability & Infinity duration — unmounts once settled to free mobile MediaCodec */}
      {!probeDone && (
        <video
          src={sourceUrl}
          muted
          playsInline
          preload="auto"
          onLoadedData={(e) => {
            const v = e.currentTarget;
            if (v.videoWidth <= 0) return;
            const isInf = !Number.isFinite(v.duration) || v.duration <= 0;
            setPlaybackDiag({
              playable: true,
              reportedInfinityDuration: isInf,
              resolvedDuration: isInf ? null : v.duration,
              width: v.videoWidth,
              height: v.videoHeight,
              errorMessage: null,
            });
            setSpecs((prev) =>
              prev
                ? {
                    ...prev,
                    width: v.videoWidth,
                    height: v.videoHeight,
                    durationSeconds: v.duration,
                  }
                : prev
            );
            v.removeAttribute('src');
            v.load();
            setProbeDone(true);
          }}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            if (v.videoWidth <= 0) return;
            const isInf = !Number.isFinite(v.duration) || v.duration <= 0;
            setPlaybackDiag({
              playable: true,
              reportedInfinityDuration: isInf,
              resolvedDuration: isInf ? null : v.duration,
              width: v.videoWidth,
              height: v.videoHeight,
              errorMessage: null,
            });
            setSpecs((prev) =>
              prev
                ? {
                    ...prev,
                    width: v.videoWidth,
                    height: v.videoHeight,
                    durationSeconds: v.duration,
                  }
                : prev
            );
            v.removeAttribute('src');
            v.load();
            setProbeDone(true);
          }}
          onError={async (e) => {
            const v = e.currentTarget;
            const mediaErr = v.error;
            v.removeAttribute('src');
            v.load();
            setProbeDone(true);

            const probed = await probeMp4MetadataFallback(file);
            if (probed && probed.decoderSupported && probed.width > 0 && probed.durationSeconds > 0) {
              setPlaybackDiag({
                playable: true,
                reportedInfinityDuration: false,
                resolvedDuration: probed.durationSeconds,
                width: probed.width,
                height: probed.height,
                errorMessage: null,
              });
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
              return;
            }

            const diagnostic = await diagnoseVideoDecodeFailure(file, mediaErr);
            setPlaybackDiag({
              playable: false,
              reportedInfinityDuration: false,
              resolvedDuration: null,
              width: 0,
              height: 0,
              errorMessage: diagnostic,
            });
          }}
          className="sr-only w-px h-px opacity-0 pointer-events-none"
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Diagnostic Report */}
        <div className="lg:col-span-7 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 space-y-5">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#111827]">
              Container & Seekability Diagnostics
            </h2>
            <p className="text-xs text-[#4B5563] mt-0.5">
              Honest check of header structure, seek index presence, and browser decodability.
            </p>
          </div>

          {inspection && (
            <div className="space-y-3">
              {/* Primary Diagnosis Callout */}
              <div
                data-testid="fixer-diagnosis"
                className={`rounded-lg border p-4 flex items-start gap-3 text-xs leading-relaxed ${
                  playbackDiag && !playbackDiag.playable
                    ? 'border-[#DC2626]/30 bg-[#DC2626]/[0.05] text-[#991B1B]'
                    : inspection.seekabilityDiagnosis.status === 'healthy' &&
                        !playbackDiag?.reportedInfinityDuration
                      ? 'border-[#16A34A]/30 bg-[#16A34A]/[0.05] text-[#166534]'
                      : 'border-[#D97706]/30 bg-[#D97706]/[0.06] text-[#92400E]'
                }`}
              >
                {playbackDiag && !playbackDiag.playable ? (
                  <XOctagon className="w-4 h-4 shrink-0 mt-0.5" />
                ) : inspection.seekabilityDiagnosis.status === 'healthy' &&
                  !playbackDiag?.reportedInfinityDuration ? (
                  <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <div className="space-y-1">
                  <p className="font-semibold">
                    {playbackDiag && !playbackDiag.playable
                      ? 'Cannot Repair in Browser Alone'
                      : playbackDiag?.reportedInfinityDuration
                        ? 'Missing Duration Header (Infinity Duration Detected)'
                        : inspection.seekabilityDiagnosis.status === 'healthy'
                          ? 'Container Index Looks Healthy'
                          : 'Seekability Issue Detected — Repairable Locally'}
                  </p>
                  <p>
                    {playbackDiag && !playbackDiag.playable
                      ? playbackDiag.errorMessage
                      : playbackDiag?.reportedInfinityDuration
                        ? 'Your browser reported an Infinity duration for this recording (missing EBML Duration header or Cues seek table). Rebuilding into a Fast-Start MP4 restores exact length and instant timeline scrubbing.'
                        : inspection.seekabilityDiagnosis.summary}
                  </p>
                </div>
              </div>

              {/* Technical Checklist Table */}
              <div className="border border-[#E5E7EB] rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <tbody className="divide-y divide-[#E5E7EB]">
                    <tr>
                      <td className="py-2.5 px-3 font-medium text-[#111827]">Container Format</td>
                      <td className="py-2.5 px-3 font-mono text-[#4B5563] text-right">
                        {inspection.format}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 font-medium text-[#111827]">
                        Browser Decoder Readable
                      </td>
                      <td className="py-2.5 px-3 font-mono text-right">
                        {playbackDiag === null ? (
                          <span className="text-[#4B5563]">Probing...</span>
                        ) : playbackDiag.playable ? (
                          <span className="text-[#16A34A]">Yes</span>
                        ) : (
                          <span className="text-[#DC2626]">No</span>
                        )}
                      </td>
                    </tr>
                    <tr>
                      <td className="py-2.5 px-3 font-medium text-[#111827]">
                        Duration Header
                      </td>
                      <td className="py-2.5 px-3 font-mono tabular-nums text-right">
                        {playbackDiag === null ? (
                          <span className="text-[#4B5563]">Checking...</span>
                        ) : playbackDiag.reportedInfinityDuration ? (
                          <span className="text-[#D97706]">Missing / Infinity</span>
                        ) : playbackDiag.resolvedDuration ? (
                          <span className="text-[#16A34A]">
                            {playbackDiag.resolvedDuration.toFixed(2)}s
                          </span>
                        ) : (
                          <span className="text-[#DC2626]">Unreadable</span>
                        )}
                      </td>
                    </tr>
                    {inspection.format === 'WebM / Matroska' ? (
                      <tr>
                        <td className="py-2.5 px-3 font-medium text-[#111827]">
                          WebM Cues Seek Table
                        </td>
                        <td className="py-2.5 px-3 font-mono text-right">
                          {inspection.hasWebmCues ? (
                            <span className="text-[#16A34A]">Present</span>
                          ) : (
                            <span className="text-[#D97706]">Missing (Unseekable)</span>
                          )}
                        </td>
                      </tr>
                    ) : (
                      <tr>
                        <td className="py-2.5 px-3 font-medium text-[#111827]">
                          MP4 Fast-Start (moov upfront)
                        </td>
                        <td className="py-2.5 px-3 font-mono text-right">
                          {inspection.isFastStart === true ? (
                            <span className="text-[#16A34A]">Yes (moov before mdat)</span>
                          ) : inspection.isFastStart === false ? (
                            <span className="text-[#D97706]">No (moov at end)</span>
                          ) : (
                            <span className="text-[#4B5563]">Unavailable</span>
                          )}
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {playbackDiag && !playbackDiag.playable && (
                <div className="rounded-lg border border-[#E5E7EB] bg-[#F8F9FA] p-3.5 text-xs text-[#4B5563] space-y-1.5">
                  <p className="font-semibold text-[#111827]">Why could this not be repaired in-browser?</p>
                  <p>
                    Browsers can only rebuild containers when the underlying frames are still readable.
                    If a camera crashed mid-recording leaving an MP4 with zero <span className="font-mono">moov</span>{' '}
                    atom, use a desktop bitstream recovery tool like <span className="font-mono">untrunc</span>{' '}
                    (with a healthy reference clip from the same camera) or <span className="font-mono">ffmpeg</span>.
                  </p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Right: Rebuild Action & Verified Output */}
        <div className="lg:col-span-5 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 space-y-5">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#111827]">
              Rebuild Fast-Start Seekable MP4
            </h2>
            <p className="text-xs text-[#4B5563] mt-0.5 leading-relaxed">
              Re-indexes every frame with crisp keyframes and places the{' '}
              <span className="font-mono">moov</span> table before{' '}
              <span className="font-mono">mdat</span> for instant timeline scrubbing.
            </p>
          </div>

          <label className="inline-flex items-center gap-2 text-xs text-[#111827] cursor-pointer">
            <input
              type="checkbox"
              checked={includeAudio}
              disabled={isProcessing}
              onChange={(e) => setIncludeAudio(e.target.checked)}
              className="rounded accent-[#2563EB]"
            />
            Preserve audio track (AAC when supported)
          </label>

          {!isProcessing ? (
            <button
              type="button"
              onClick={handleRebuild}
              disabled={!playbackDiag?.playable}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Wrench className="w-4 h-4" />
              Repair & Export Seekable MP4
            </button>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                  <span className="text-[#111827] flex items-center gap-1.5 truncate">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB] shrink-0" />
                    {progress?.detail || 'Rebuilding seekable MP4...'}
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
                Cancel Repair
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

          {result && resultUrl && afterInspection && (
            <div
              data-testid="fixer-result"
              className="rounded-lg border border-[#16A34A]/30 bg-[#16A34A]/[0.05] p-4 space-y-3"
            >
              <div className="flex items-start gap-2 text-xs">
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                <div className="space-y-0.5">
                  <p className="font-semibold text-[#166534]">Seekable Fast-Start MP4 Ready</p>
                  <p className="font-mono text-[#111827] tabular-nums">
                    {result.durationSeconds.toFixed(2)}s · {formatBytes(result.blob.size)} ·{' '}
                    {afterInspection.isFastStart ? 'moov upfront' : afterInspection.format}
                  </p>
                </div>
              </div>

              <video
                src={resultUrl}
                controls
                playsInline
                className="w-full max-h-48 rounded-md bg-[#111827] object-contain"
                aria-label="Repaired seekable MP4 preview"
              />

              <button
                type="button"
                onClick={handleDownload}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#111827] rounded-lg hover:bg-[#1F2937]"
              >
                <Download className="w-4 h-4" />
                Download Repaired {result.extension.toUpperCase()}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
