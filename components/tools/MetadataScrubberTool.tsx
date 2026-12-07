'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ShieldCheck,
  ShieldAlert,
  Download,
  Loader2,
  XCircle,
  CheckCircle2,
  FileSearch,
  AlertTriangle,
} from 'lucide-react';
import { VideoDropzone } from '@/components/workspace/VideoDropzone';
import { MediaSpecsBar, MediaSpecs } from '@/components/workspace/MediaSpecsBar';
import {
  ContainerInspection,
  inspectContainerBuffer,
  zeroMp4Timestamps,
} from '@/lib/video/container-inspector';
import { demuxMp4VideoTrack } from '@/lib/video/mp4-demuxer';
import { formatBytes, toEvenDimension } from '@/lib/video/math';
import {
  probeMp4MetadataFallback,
  transcodeVideoToMp4,
  TranscodeProgress,
  TranscodeResult,
} from '@/lib/video/webcodecs-engine';
import { diagnoseVideoDecodeFailure } from '@/lib/video/capabilities';
import { generateSampleVideoFile } from '@/lib/video/sample-video';

export function MetadataScrubberTool() {
  const abortRef = useRef<AbortController | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [sourceUrl, setSourceUrl] = useState<string | null>(null);
  const [specs, setSpecs] = useState<MediaSpecs | null>(null);
  const [inspection, setInspection] = useState<ContainerInspection | null>(null);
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
    setProbeDone(false);
    setError(null);

    setFile(selected);
    setSpecs({
      fileName: selected.name,
      fileSizeBytes: selected.size,
      width: 0,
      height: 0,
      durationSeconds: 0,
    });

    // Inspect binary container headers safely before mounting the probe <video>
    try {
      const inspectSlice =
        selected.size <= 120 * 1024 * 1024 ? selected : selected.slice(0, 16 * 1024 * 1024);
      const buf = await inspectSlice.arrayBuffer();
      const report = inspectContainerBuffer(buf, selected.name);
      const mp4Track = demuxMp4VideoTrack(buf);
      const headerMeta = mp4Track ? null : await probeMp4MetadataFallback(selected);
      const width = mp4Track?.displayWidth || headerMeta?.width || 0;
      const height = mp4Track?.displayHeight || headerMeta?.height || 0;
      const durationSeconds = mp4Track?.durationSeconds || headerMeta?.durationSeconds || 0;

      setInspection(report);
      setSpecs({
        fileName: selected.name,
        fileSizeBytes: selected.size,
        width,
        height,
        durationSeconds,
        containerLabel: report.format,
      });
      if (width > 0 && durationSeconds > 0) {
        setProbeDone(true);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to read container header bytes.');
    }

    const url = URL.createObjectURL(selected);
    setSourceUrl(url);
  }, []);

  const handleLoadSampleWithGps = useCallback(async () => {
    const sample = await generateSampleVideoFile({
      durationSeconds: 2.0,
      withDemoMetadata: true,
    });
    await handleFileSelected(sample);
  }, [handleFileSelected]);

  const handleScrub = async () => {
    if (!file || !specs || specs.width === 0 || isProcessing) return;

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
        sourceWidth: specs.width,
        sourceHeight: specs.height,
        sourceDuration: specs.durationSeconds,
        outputWidth: toEvenDimension(specs.width),
        outputHeight: toEvenDimension(specs.height),
        videoBitrateBps: 4_000_000,
        fps: 30,
        includeAudio,
        onSuspendPreview: () => setProbeDone(true),
        signal: controller.signal,
        onProgress: setProgress,
      });

      // Zero freshly stamped mvhd/tkhd/mdhd creation timestamps when outputting MP4
      let finalBlob = output.blob;
      let cleanBuf = await output.blob.arrayBuffer();
      if (output.extension === 'mp4') {
        cleanBuf = zeroMp4Timestamps(cleanBuf);
        finalBlob = new Blob([cleanBuf], { type: output.mimeType });
      }

      // Independently verify the output container bytes!
      const verified = inspectContainerBuffer(cleanBuf, `clean.${output.extension}`);
      setAfterInspection(verified);
      setResult({ ...output, blob: finalBlob });
      setResultUrl(URL.createObjectURL(finalBlob));
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') {
        setError('Metadata scrubbing cancelled cleanly.');
      } else {
        setError(err instanceof Error ? err.message : 'Failed to rebuild clean video container.');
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
    a.download = `${base}_clean.${result.extension}`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
  };

  if (!file || !sourceUrl) {
    return (
      <VideoDropzone
        onFileSelected={handleFileSelected}
        onLoadSample={handleLoadSampleWithGps}
        sampleLabel="Load Sample Clip (with Demo GPS Tag)"
        helperNote="Inspect real MP4/MOV/WebM container boxes, GPS coordinates (©xyz), and device strings locally without uploading."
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

      {/* Hidden metadata probe video (uses sr-only instead of display:none so Chromium never throttles decoding) */}
      {!probeDone && (
        <video
          src={sourceUrl}
          muted
          playsInline
          preload="auto"
          onLoadedData={(e) => {
            const v = e.currentTarget;
            if (v.videoWidth <= 0) return;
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
            v.removeAttribute('src');
            v.load();
            setProbeDone(true);
          }}
          onLoadedMetadata={(e) => {
            const v = e.currentTarget;
            if (v.videoWidth <= 0) return;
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
            setError(diagnostic);
          }}
          className="sr-only w-px h-px opacity-0 pointer-events-none"
        />
      )}

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Honest Container Inspection Table */}
        <div className="lg:col-span-7 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-[#111827] flex items-center gap-2">
                <FileSearch className="w-4 h-4 text-[#2563EB]" />
                Detected Container & Metadata Atoms
              </h2>
              <p className="text-xs text-[#4B5563] mt-0.5">
                Parsed directly from your file header bytes—zero invented or placeholder tags.
              </p>
            </div>

            {inspection && (
              <span
                data-testid="metadata-sensitive-count"
                className={`text-xs font-mono font-medium tabular-nums ${
                  inspection.sensitiveTagCount > 0 ? 'text-[#D97706]' : 'text-[#16A34A]'
                }`}
              >
                {inspection.sensitiveTagCount > 0
                  ? `${inspection.sensitiveTagCount} privacy-sensitive tag${inspection.sensitiveTagCount === 1 ? '' : 's'} detected`
                  : '0 GPS / device tags detected'}
              </span>
            )}
          </div>

          {inspection ? (
            <div className="space-y-4">
              <div className="overflow-x-auto border border-[#E5E7EB] rounded-lg">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#F8F9FA] border-b border-[#E5E7EB] text-[#4B5563]">
                      <th className="py-2.5 px-3 font-medium">Field / Atom</th>
                      <th className="py-2.5 px-3 font-medium">Detected Value</th>
                      <th className="py-2.5 px-3 font-medium text-right">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#E5E7EB]">
                    <tr>
                      <td className="py-2.5 px-3 font-medium text-[#111827]">Container</td>
                      <td className="py-2.5 px-3 font-mono text-[#4B5563]">{inspection.format}</td>
                      <td className="py-2.5 px-3 text-right text-[#4B5563]">Structural</td>
                    </tr>
                    {inspection.codecHints.length > 0 && (
                      <tr>
                        <td className="py-2.5 px-3 font-medium text-[#111827]">Detected Codecs</td>
                        <td className="py-2.5 px-3 font-mono text-[#4B5563]">
                          {inspection.codecHints.join(', ')}
                        </td>
                        <td className="py-2.5 px-3 text-right text-[#4B5563]">Structural</td>
                      </tr>
                    )}
                    {inspection.tags.map((tag) => (
                      <tr key={tag.key}>
                        <td className="py-2.5 px-3 font-medium text-[#111827]">{tag.label}</td>
                        <td className="py-2.5 px-3 font-mono text-[#111827] break-all">
                          {tag.value}
                        </td>
                        <td className="py-2.5 px-3 text-right whitespace-nowrap">
                          {tag.sensitive ? (
                            <span className="inline-flex items-center gap-1 font-medium text-[#B45309]">
                              <ShieldAlert className="w-3.5 h-3.5" />
                              Scrubbable
                            </span>
                          ) : (
                            <span className="text-[#4B5563]">Standard</span>
                          )}
                        </td>
                      </tr>
                    ))}
                    {inspection.tags.length === 0 && (
                      <tr>
                        <td colSpan={3} className="py-4 px-3 text-[#4B5563]">
                          No readable GPS, camera, or user-data atoms were found in the scanned container headers.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>

              {inspection.topLevelBoxes.length > 0 && (
                <p className="text-xs text-[#4B5563]">
                  Top-level boxes:{' '}
                  <span className="font-mono text-[#111827]">
                    {inspection.topLevelBoxes.slice(0, 12).join(' → ')}
                  </span>
                </p>
              )}

              {inspection.warnings.length > 0 && (
                <div className="rounded-lg border border-[#D97706]/30 bg-[#D97706]/[0.06] px-3.5 py-2.5 text-xs text-[#92400E] space-y-1">
                  {inspection.warnings.map((w) => (
                    <p key={w}>{w}</p>
                  ))}
                </div>
              )}
            </div>
          ) : (
            <p className="text-xs text-[#4B5563]">Reading binary container headers...</p>
          )}
        </div>

        {/* Right: Scrubbing Action & Verified Before/After Report */}
        <div className="lg:col-span-5 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 space-y-5">
          <div>
            <h2 className="font-display text-sm font-semibold text-[#111827]">
              Clean Container Export
            </h2>
            <p className="text-xs text-[#4B5563] mt-0.5 leading-relaxed">
              Rebuilds a minimal Fast-Start MP4 omitting <span className="font-mono">udta</span>,{' '}
              <span className="font-mono">meta</span>, GPS <span className="font-mono">©xyz</span>,
              camera device strings, and original creation timestamps.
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
              onClick={handleScrub}
              disabled={!specs || specs.width === 0}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <ShieldCheck className="w-4 h-4" />
              Scrub Metadata & Export Clean MP4
            </button>
          ) : (
            <div className="space-y-3">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-xs font-mono tabular-nums">
                  <span className="text-[#111827] flex items-center gap-1.5 truncate">
                    <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563EB] shrink-0" />
                    {progress?.detail || 'Rebuilding clean MP4...'}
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
                Cancel Scrubbing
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

          {result && afterInspection && (
            <div
              data-testid="scrubber-result"
              className="rounded-lg border border-[#16A34A]/30 bg-[#16A34A]/[0.05] p-4 space-y-3"
            >
              <div className="flex items-start gap-2">
                <CheckCircle2 className="w-4 h-4 text-[#16A34A] shrink-0 mt-0.5" />
                <div className="text-xs space-y-1">
                  <p className="font-semibold text-[#166534]">Verified Clean Container</p>
                  <p className="text-[#4B5563]">
                    Before: <span className="font-mono text-[#111827]">{inspection?.sensitiveTagCount ?? 0}</span>{' '}
                    sensitive {(inspection?.sensitiveTagCount ?? 0) === 1 ? 'tag' : 'tags'} → After:{' '}
                    <span className="font-mono font-semibold text-[#166534]">
                      {afterInspection.sensitiveTagCount}
                    </span>{' '}
                    sensitive {afterInspection.sensitiveTagCount === 1 ? 'tag' : 'tags'}.
                  </p>
                  <p className="font-mono text-[#4B5563] tabular-nums">
                    Output: {formatBytes(result.blob.size)} · Boxes:{' '}
                    {afterInspection.topLevelBoxes.join(' → ')}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={handleDownload}
                className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#111827] rounded-lg hover:bg-[#1F2937]"
              >
                <Download className="w-4 h-4" />
                Download Cleaned {result.extension.toUpperCase()}
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
