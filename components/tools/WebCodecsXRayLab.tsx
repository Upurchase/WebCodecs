'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  ChevronLeft,
  ChevronRight,
  Copy,
  Check,
  Cpu,
  Download,
  Loader2,
  SkipBack,
  SkipForward,
  AlertTriangle,
  RefreshCw,
} from 'lucide-react';
import { VideoDropzone } from '@/components/workspace/VideoDropzone';
import { MediaSpecsBar, MediaSpecs } from '@/components/workspace/MediaSpecsBar';
import { formatBitrate, formatBytes, toEvenDimension } from '@/lib/video/math';
import { generateSampleVideoFile } from '@/lib/video/sample-video';
import {
  transcodeVideoToMp4,
  TranscodeProgress,
  TranscodeResult,
} from '@/lib/video/webcodecs-engine';
import {
  CodecMatrixRow,
  DecodedSampleInspectionResult,
  decodeExactSampleViaWebCodecs,
  demuxVideoForXRay,
  probeFullDeviceCodecMatrix,
  XRayDemuxResult,
} from '@/lib/video/xray-decoder';

interface WebCodecsXRayLabProps {
  initialFocus?: 'gop-xray' | 'codec-matrix';
}

export function WebCodecsXRayLab({ initialFocus = 'gop-xray' }: WebCodecsXRayLabProps = {}) {
  const chartCanvasRef = useRef<HTMLCanvasElement>(null);
  const frameCanvasRef = useRef<HTMLCanvasElement>(null);
  const decodeAbortRef = useRef<AbortController | null>(null);
  const transcodeAbortRef = useRef<AbortController | null>(null);

  const [file, setFile] = useState<File | null>(null);
  const [specs, setSpecs] = useState<MediaSpecs | null>(null);
  const [isDemuxing, setIsDemuxing] = useState(false);
  const [xray, setXray] = useState<XRayDemuxResult | null>(null);
  const [selectedSampleIdx, setSelectedSampleIdx] = useState(0);
  const [decodedFrameState, setDecodedFrameState] = useState<{
    sampleIdx: number;
    report: DecodedSampleInspectionResult;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Live Hardware Codec Matrix for the user's actual device/browser
  const [matrixRows, setMatrixRows] = useState<CodecMatrixRow[] | null>(null);
  const [matrixLoading, setMatrixLoading] = useState(false);
  const [copiedMatrix, setCopiedMatrix] = useState(false);

  // Optional 1-click Tight-Keyframe Seekability Rebuild
  const [isRebuilding, setIsRebuilding] = useState(false);
  const [rebuildProgress, setRebuildProgress] = useState<TranscodeProgress | null>(null);
  const [rebuildResult, setRebuildResult] = useState<TranscodeResult | null>(null);
  const [rebuildUrl, setRebuildUrl] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      if (rebuildUrl) URL.revokeObjectURL(rebuildUrl);
    };
  }, [rebuildUrl]);

  useEffect(() => {
    return () => {
      decodeAbortRef.current?.abort();
      transcodeAbortRef.current?.abort();
    };
  }, []);

  const runCodecMatrixProbe = useCallback(async () => {
    setMatrixLoading(true);
    try {
      const rows = await probeFullDeviceCodecMatrix();
      setMatrixRows(rows);
    } finally {
      setMatrixLoading(false);
    }
  }, []);

  useEffect(() => {
    let active = true;
    probeFullDeviceCodecMatrix()
      .then((rows) => {
        if (active) setMatrixRows(rows);
      })
      .catch(() => {
        // Ignore unexpected capability probe failure
      });
    return () => {
      active = false;
    };
  }, []);

  const handleReset = useCallback(() => {
    decodeAbortRef.current?.abort();
    transcodeAbortRef.current?.abort();
    setFile(null);
    setSpecs(null);
    setXray(null);
    setSelectedSampleIdx(0);
    setDecodedFrameState(null);
    setError(null);
    setRebuildResult(null);
    setRebuildUrl(null);
    setRebuildProgress(null);
    setIsRebuilding(false);
  }, []);

  const handleFileSelected = useCallback(async (selected: File) => {
    decodeAbortRef.current?.abort();
    transcodeAbortRef.current?.abort();
    setError(null);
    setFile(selected);
    setXray(null);
    setDecodedFrameState(null);
    setRebuildResult(null);
    setRebuildUrl(null);
    setSelectedSampleIdx(0);
    setSpecs({
      fileName: selected.name,
      fileSizeBytes: selected.size,
      width: 0,
      height: 0,
      durationSeconds: 0,
      estimatedFps: 30,
    });

    setIsDemuxing(true);
    try {
      const parsed = await demuxVideoForXRay(selected);
      setXray(parsed);
      setSpecs({
        fileName: selected.name,
        fileSizeBytes: selected.size,
        width: parsed.track.displayWidth,
        height: parsed.track.displayHeight,
        durationSeconds: parsed.track.durationSeconds,
        estimatedFps: Math.round(parsed.analysis.estimatedFps),
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to parse container packet index.');
    } finally {
      setIsDemuxing(false);
    }
  }, []);

  const handleLoadSample = useCallback(async () => {
    const sample = await generateSampleVideoFile({ durationSeconds: 3.0 });
    await handleFileSelected(sample);
  }, [handleFileSelected]);

  // Decode selected frame via real WebCodecs VideoDecoder whenever selection changes
  useEffect(() => {
    if (!file || !xray || !frameCanvasRef.current) return;
    if (selectedSampleIdx < 0 || selectedSampleIdx >= xray.track.samples.length) return;

    decodeAbortRef.current?.abort();
    const controller = new AbortController();
    decodeAbortRef.current = controller;

    decodeExactSampleViaWebCodecs({
      file,
      track: xray.track,
      targetIndex: selectedSampleIdx,
      canvas: frameCanvasRef.current,
      signal: controller.signal,
    })
      .then((res) => {
        if (!controller.signal.aborted) {
          setDecodedFrameState({ sampleIdx: selectedSampleIdx, report: res });
        }
      })
      .catch((err) => {
        if (!controller.signal.aborted) {
          if (!(err instanceof DOMException && err.name === 'AbortError')) {
            setError(err instanceof Error ? err.message : 'Frame decode failed.');
          }
        }
      });

    return () => {
      controller.abort();
    };
  }, [file, xray, selectedSampleIdx]);

  const frameReport =
    decodedFrameState && decodedFrameState.sampleIdx === selectedSampleIdx
      ? decodedFrameState.report
      : null;
  const isDecodingFrame = Boolean(
    file && xray && !error && (!decodedFrameState || decodedFrameState.sampleIdx !== selectedSampleIdx)
  );

  // Render interactive packet-size / I-frame vs Delta-frame EKG chart onto <canvas>
  useEffect(() => {
    const canvas = chartCanvasRef.current;
    if (!canvas || !xray) return;

    const samples = xray.track.samples;
    if (samples.length === 0) return;

    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const cssWidth = canvas.clientWidth || 720;
    const cssHeight = 180;
    canvas.width = Math.round(cssWidth * dpr);
    canvas.height = Math.round(cssHeight * dpr);

    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.scale(dpr, dpr);

    // Clean chart canvas background
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, cssWidth, cssHeight);

    const padL = 12;
    const padR = 12;
    const padT = 16;
    const padB = 22;
    const plotW = Math.max(40, cssWidth - padL - padR);
    const plotH = cssHeight - padT - padB;
    const maxBytes = Math.max(1, xray.analysis.maxPacketBytes);

    // Subtle horizontal reference lines
    ctx.strokeStyle = 'rgba(255,255,255,0.08)';
    ctx.lineWidth = 1;
    for (let r = 0.25; r < 1; r += 0.25) {
      const y = padT + plotH * r;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(cssWidth - padR, y);
      ctx.stroke();
    }

    // Group into columns if > plotW samples so every single keyframe peak remains visible
    const step = samples.length > plotW ? samples.length / plotW : 1;
    const barCount = Math.min(samples.length, Math.floor(plotW));
    const barW = Math.max(1.5, plotW / barCount);

    for (let b = 0; b < barCount; b++) {
      const sStart = Math.floor(b * step);
      const sEnd = Math.min(samples.length - 1, Math.floor((b + 1) * step - 0.001));
      let peakSize = 0;
      let hasKey = false;
      let containsSelected = false;

      for (let i = Math.max(0, sStart); i <= Math.max(sStart, sEnd); i++) {
        if (samples[i].size > peakSize) peakSize = samples[i].size;
        if (samples[i].isKeyFrame) hasKey = true;
        if (i === selectedSampleIdx) containsSelected = true;
      }

      const h = Math.max(3, (peakSize / maxBytes) * plotH);
      const x = padL + b * (plotW / barCount);
      const y = padT + plotH - h;

      if (containsSelected) {
        ctx.fillStyle = '#F59E0B';
      } else if (hasKey) {
        ctx.fillStyle = '#3B82F6';
      } else {
        ctx.fillStyle = 'rgba(148, 163, 184, 0.55)';
      }

      ctx.fillRect(x, y, Math.max(1, barW - 0.5), h);
    }

    // Selected frame vertical crosshair marker
    const selX =
      padL +
      ((selectedSampleIdx + 0.5) / Math.max(1, samples.length)) * plotW;
    ctx.strokeStyle = '#F59E0B';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(selX, padT - 4);
    ctx.lineTo(selX, padT + plotH + 4);
    ctx.stroke();

    // Axis labels
    ctx.fillStyle = '#94A3B8';
    ctx.font = '11px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(`0.00s`, padL, cssHeight - 6);
    const durLabel = `${xray.track.durationSeconds.toFixed(2)}s`;
    ctx.fillText(durLabel, cssWidth - padR - durLabel.length * 6.8, cssHeight - 6);
  }, [xray, selectedSampleIdx]);

  const handleChartClick = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!xray || !chartCanvasRef.current) return;
    const rect = chartCanvasRef.current.getBoundingClientRect();
    const padL = 12;
    const padR = 12;
    const plotW = Math.max(1, rect.width - padL - padR);
    const relX = Math.max(0, Math.min(1, (e.clientX - rect.left - padL) / plotW));
    const idx = Math.min(
      xray.track.samples.length - 1,
      Math.max(0, Math.round(relX * (xray.track.samples.length - 1)))
    );
    setSelectedSampleIdx(idx);
  };

  const jumpKeyframe = (dir: -1 | 1) => {
    if (!xray) return;
    const keys = xray.analysis.keyframeIndices;
    if (keys.length === 0) return;
    if (dir === -1) {
      for (let i = keys.length - 1; i >= 0; i--) {
        if (keys[i] < selectedSampleIdx) {
          setSelectedSampleIdx(keys[i]);
          return;
        }
      }
      setSelectedSampleIdx(keys[0]);
    } else {
      for (let i = 0; i < keys.length; i++) {
        if (keys[i] > selectedSampleIdx) {
          setSelectedSampleIdx(keys[i]);
          return;
        }
      }
      setSelectedSampleIdx(keys[keys.length - 1]);
    }
  };

  const handleCopyCodecMatrix = async () => {
    if (!matrixRows) return;
    const payload = {
      userAgent: typeof navigator !== 'undefined' ? navigator.userAgent : 'unknown',
      probedAt: new Date().toISOString(),
      codecs: matrixRows.map((r) => ({
        family: r.target.family,
        codec: r.target.codec,
        resolution: r.target.resolutionLabel,
        decodeHardware: r.decodeHardware,
        decodeSoftware: r.decodeSoftware,
        encodeHardware: r.encodeHardware,
        encodeSoftware: r.encodeSoftware,
      })),
    };
    await navigator.clipboard.writeText(JSON.stringify(payload, null, 2));
    setCopiedMatrix(true);
    setTimeout(() => setCopiedMatrix(false), 1800);
  };

  const handleRebuildTightKeyframes = async () => {
    if (!file || !xray || isRebuilding) return;
    setError(null);
    setIsRebuilding(true);
    setRebuildResult(null);
    setRebuildUrl(null);
    const controller = new AbortController();
    transcodeAbortRef.current = controller;

    try {
      const output = await transcodeVideoToMp4({
        file,
        sourceWidth: xray.track.displayWidth,
        sourceHeight: xray.track.displayHeight,
        sourceDuration: xray.track.durationSeconds,
        outputWidth: toEvenDimension(xray.track.displayWidth),
        outputHeight: toEvenDimension(xray.track.displayHeight),
        videoBitrateBps: Math.max(1_200_000, Math.min(8_000_000, xray.analysis.avgBitrateBps || 3_500_000)),
        fps: Math.max(15, Math.min(60, Math.round(xray.analysis.estimatedFps))),
        includeAudio: true,
        signal: controller.signal,
        onProgress: setRebuildProgress,
      });
      setRebuildResult(output);
      setRebuildUrl(URL.createObjectURL(output.blob));
    } catch (err) {
      if (!(err instanceof DOMException && err.name === 'AbortError')) {
        setError(err instanceof Error ? err.message : 'Tight-keyframe rebuild failed.');
      }
    } finally {
      setIsRebuilding(false);
      transcodeAbortRef.current = null;
    }
  };

  const currentSample = useMemo(() => {
    if (!xray) return null;
    return xray.track.samples[selectedSampleIdx] ?? null;
  }, [xray, selectedSampleIdx]);

  return (
    <div className="space-y-8">
      {/* Section A: Interactive Frame & GOP Bitstream X-Ray */}
      {!file ? (
        <VideoDropzone
          onFileSelected={handleFileSelected}
          onLoadSample={handleLoadSample}
          sampleLabel="Load Multi-GOP Sample MP4"
          helperNote="Demuxes compressed H.264/HEVC/VP9/AV1 packets locally—click any bar on the bitrate timeline to hardware-decode that exact frame and inspect NAL bytes."
        />
      ) : (
        <div className="space-y-5">
          {specs && <MediaSpecsBar specs={specs} onReset={handleReset} disabled={isDemuxing || isRebuilding} />}

          {error && (
            <div
              role="alert"
              className="rounded-xl border border-[#DC2626]/30 bg-[#DC2626]/[0.05] px-4 py-3 text-xs text-[#991B1B] flex items-start gap-2.5"
            >
              <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5 text-[#DC2626]" />
              <span>{error}</span>
            </div>
          )}

          {isDemuxing && (
            <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-8 flex items-center justify-center gap-3 text-sm text-[#4B5563]">
              <Loader2 className="w-5 h-5 animate-spin text-[#2563EB]" />
              <span>Parsing ISO BMFF / EBML container packet index locally...</span>
            </div>
          )}

          {xray && (
            <div className="space-y-5">
              {/* Top 4 Real Measured Bitstream Metrics */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
                <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-4 space-y-1">
                  <p className="text-xs text-[#4B5563]">Container &amp; Codec</p>
                  <p className="font-mono text-sm font-semibold text-[#111827] truncate">
                    {xray.track.codec}
                  </p>
                  <p className="text-xs text-[#4B5563] tabular-nums">
                    {xray.containerLabel} · Rot {xray.track.rotationDegrees}°
                  </p>
                </div>

                <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-4 space-y-1">
                  <p className="text-xs text-[#4B5563]">GOP &amp; Keyframes</p>
                  <p className="font-mono text-sm font-semibold text-[#111827] tabular-nums">
                    {xray.analysis.keyframeCount} I-Frames / {xray.analysis.totalFrames} Total
                  </p>
                  <p className="text-xs text-[#4B5563] tabular-nums">
                    Max gap {xray.analysis.maxGopFrames}f ({xray.analysis.maxGopDurationSec.toFixed(2)}s)
                  </p>
                </div>

                <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-4 space-y-1">
                  <p className="text-xs text-[#4B5563]">Measured Video Bitrate</p>
                  <p className="font-mono text-sm font-semibold text-[#111827] tabular-nums">
                    {formatBitrate(xray.analysis.avgBitrateBps)} avg
                  </p>
                  <p className="text-xs text-[#4B5563] tabular-nums">
                    Peak GOP {formatBitrate(xray.analysis.peakGopBitrateBps)}
                  </p>
                </div>

                <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-4 space-y-1">
                  <p className="text-xs text-[#4B5563]">I-Frame vs Delta Size</p>
                  <p className="font-mono text-sm font-semibold text-[#111827] tabular-nums">
                    {formatBytes(xray.analysis.avgKeyframeBytes)} I-Frame
                  </p>
                  <p className="text-xs text-[#4B5563] tabular-nums">
                    {formatBytes(xray.analysis.avgDeltaBytes)} avg P/B delta
                  </p>
                </div>
              </div>

              {/* Interactive Packet Size & GOP EKG Canvas */}
              <div className="bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden">
                <div className="px-5 py-3.5 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2">
                    <Activity className="w-4 h-4 text-[#2563EB]" />
                    <h2 className="font-display text-sm font-semibold text-[#111827]">
                      Packet Bitstream &amp; Keyframe Timeline (Click any frame to decode)
                    </h2>
                  </div>
                  <div className="flex items-center gap-4 text-xs text-[#4B5563]">
                    <span>Blue = I-Frame (Keyframe)</span>
                    <span>Slate = P/B Delta</span>
                    <span>Amber = Selected</span>
                  </div>
                </div>

                <div className="p-3 bg-[#0F172A]">
                  <canvas
                    ref={chartCanvasRef}
                    onClick={handleChartClick}
                    aria-label="Interactive video packet size and keyframe timeline chart"
                    className="w-full h-[180px] cursor-crosshair block rounded"
                  />
                </div>

                <div className="px-5 py-3 border-t border-[#E5E7EB] bg-[#F8F9FA] flex flex-wrap items-center justify-between gap-3 text-xs text-[#4B5563]">
                  <span>{xray.analysis.seekEfficiencyNote}</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => jumpKeyframe(-1)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#FFFFFF] border border-[#E5E7EB] rounded-md text-[#111827] font-medium hover:border-[#2563EB] transition-colors whitespace-nowrap shrink-0"
                    >
                      <SkipBack className="w-3.5 h-3.5" />
                      Prev Keyframe
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedSampleIdx((p) => Math.max(0, p - 1))}
                      disabled={selectedSampleIdx <= 0}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#FFFFFF] border border-[#E5E7EB] rounded-md text-[#111827] font-medium hover:border-[#2563EB] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
                    >
                      <ChevronLeft className="w-3.5 h-3.5" />
                      -1 Frame
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedSampleIdx((p) =>
                          Math.min(xray.track.samples.length - 1, p + 1)
                        )
                      }
                      disabled={selectedSampleIdx >= xray.track.samples.length - 1}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#FFFFFF] border border-[#E5E7EB] rounded-md text-[#111827] font-medium hover:border-[#2563EB] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
                    >
                      +1 Frame
                      <ChevronRight className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => jumpKeyframe(1)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-[#FFFFFF] border border-[#E5E7EB] rounded-md text-[#111827] font-medium hover:border-[#2563EB] transition-colors whitespace-nowrap shrink-0"
                    >
                      Next Keyframe
                      <SkipForward className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>
              </div>

              {/* Decoded Frame Viewport + Live NAL / Bitstream Inspector */}
              <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
                <div className="lg:col-span-7 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden">
                  <div className="relative bg-[#111827] aspect-video flex items-center justify-center overflow-hidden">
                    <canvas
                      ref={frameCanvasRef}
                      aria-label="Decoded VideoFrame inspector viewport"
                      className="w-full h-full object-contain"
                    />
                    {isDecodingFrame && (
                      <div className="absolute inset-0 flex items-center justify-center bg-[#111827]/65 text-xs text-white/90 pointer-events-none">
                        <span className="inline-flex items-center gap-2">
                          <Loader2 className="w-4 h-4 animate-spin text-[#60A5FA]" />
                          Decoding packet slice via WebCodecs...
                        </span>
                      </div>
                    )}
                    {frameReport && !frameReport.decoded && !isDecodingFrame && (
                      <div className="absolute inset-0 flex items-center justify-center bg-[#111827]/85 px-6 text-center text-xs text-white/85">
                        <p className="max-w-sm leading-relaxed">
                          {frameReport.reason || 'Hardware decoder could not render this frame.'}
                        </p>
                      </div>
                    )}
                  </div>
                  <div className="px-5 py-3 border-t border-[#E5E7EB] flex flex-wrap items-center justify-between gap-2 text-xs text-[#4B5563]">
                    <span className="font-medium text-[#111827]">
                      Frame #{selectedSampleIdx + 1} of {xray.track.samples.length}
                    </span>
                    <span className="font-mono tabular-nums">
                      {currentSample
                        ? `${(currentSample.timestampUs / 1_000_000).toFixed(3)}s · ${
                            currentSample.isKeyFrame ? 'I-Frame (Keyframe)' : 'Delta (P/B Frame)'
                          }`
                        : ''}
                    </span>
                  </div>
                </div>

                <div className="lg:col-span-5 bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl p-5 space-y-4">
                  <h3 className="font-display text-sm font-semibold text-[#111827]">
                    Packet &amp; Decode Telemetry
                  </h3>

                  {frameReport ? (
                    <dl className="divide-y divide-[#E5E7EB] border-t border-b border-[#E5E7EB] text-xs">
                      <div className="py-2.5 flex justify-between gap-3">
                        <dt className="text-[#4B5563]">Packet Type</dt>
                        <dd className="font-mono font-medium text-[#111827] text-right">
                          {frameReport.targetSample.isKeyFrame
                            ? 'IDR Keyframe (Self-contained)'
                            : `Delta (Anchored at Keyframe #${frameReport.keyframeIndex + 1})`}
                        </dd>
                      </div>
                      <div className="py-2.5 flex justify-between gap-3">
                        <dt className="text-[#4B5563]">Compressed Packet Size</dt>
                        <dd className="font-mono font-medium text-[#111827] tabular-nums">
                          {formatBytes(frameReport.targetSample.size)} ({frameReport.targetSample.size.toLocaleString()} B)
                        </dd>
                      </div>
                      <div className="py-2.5 flex justify-between gap-3">
                        <dt className="text-[#4B5563]">Packets Decoded to Reach Frame</dt>
                        <dd className="font-mono font-medium text-[#111827] tabular-nums">
                          {frameReport.packetsDecoded} chunk(s)
                        </dd>
                      </div>
                      <div className="py-2.5 flex justify-between gap-3">
                        <dt className="text-[#4B5563]">WebCodecs Latency</dt>
                        <dd className="font-mono font-medium text-[#111827] tabular-nums">
                          {frameReport.decodeLatencyMs !== null
                            ? `${frameReport.decodeLatencyMs.toFixed(1)} ms (${frameReport.decoderAcceleration})`
                            : 'N/A'}
                        </dd>
                      </div>
                      <div className="py-2.5 space-y-1">
                        <dt className="text-[#4B5563]">Detected Bitstream / NAL Unit</dt>
                        <dd className="font-mono text-[#111827] break-words">
                          {frameReport.nalSummary}
                        </dd>
                      </div>
                      <div className="py-2.5 space-y-1">
                        <dt className="text-[#4B5563]">Leading Packet Bytes (Hex)</dt>
                        <dd className="font-mono text-[11px] bg-[#F8F9FA] border border-[#E5E7EB] rounded-md p-2 text-[#111827] break-all">
                          {frameReport.hexPreview}
                        </dd>
                      </div>
                    </dl>
                  ) : (
                    <p className="text-xs text-[#4B5563]">Select a packet on the chart to inspect.</p>
                  )}

                  {/* Real Actionable Fix: Rebuild Tight 1-Second Keyframe Seekable MP4 */}
                  <div className="pt-1 space-y-2.5">
                    <button
                      type="button"
                      onClick={handleRebuildTightKeyframes}
                      disabled={isRebuilding}
                      className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-[#2563EB] rounded-lg hover:bg-[#1D4ED8] disabled:opacity-50 transition-colors whitespace-nowrap"
                    >
                      {isRebuilding ? (
                        <>
                          <Loader2 className="w-4 h-4 animate-spin" />
                          Rebuilding 1s Keyframes ({rebuildProgress?.percent ?? 0}%)...
                        </>
                      ) : (
                        'Export Tight 1s-Keyframe MP4'
                      )}
                    </button>

                    {rebuildResult && rebuildUrl && (
                      <div className="p-3 rounded-lg border border-[#16A34A]/30 bg-[#16A34A]/[0.05] flex items-center justify-between gap-3 text-xs">
                        <span className="text-[#166534] font-medium tabular-nums">
                          Ready: {formatBytes(rebuildResult.blob.size)} · {rebuildResult.framesEncoded} frames
                        </span>
                        <a
                          href={rebuildUrl}
                          download={`${file.name.replace(/\.[^.]+$/, '')}_1s_keyframe.mp4`}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-[#16A34A] text-white rounded-md font-medium hover:bg-[#15803D] whitespace-nowrap shrink-0"
                        >
                          <Download className="w-3.5 h-3.5" />
                          Download MP4
                        </a>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Section B: Real Hardware Codec Stress Matrix (Always Accessible Live Browser Benchmark) */}
      <section
        aria-labelledby="codec-matrix-heading"
        className={`bg-[#FFFFFF] border border-[#E5E7EB] rounded-xl overflow-hidden ${
          initialFocus === 'codec-matrix' ? 'ring-1 ring-[#2563EB]/25' : ''
        }`}
      >
        <div className="px-5 py-4 border-b border-[#E5E7EB] flex flex-wrap items-center justify-between gap-3">
          <div className="space-y-0.5">
            <div className="flex items-center gap-2">
              <Cpu className="w-4 h-4 text-[#2563EB]" />
              <h2 id="codec-matrix-heading" className="font-display text-base font-semibold text-[#111827]">
                Live Device WebCodecs Hardware &amp; Software Matrix
              </h2>
            </div>
            <p className="text-xs text-[#4B5563]">
              Real-time browser probe querying <span className="font-mono">VideoDecoder.isConfigSupported</span> and{' '}
              <span className="font-mono">VideoEncoder.isConfigSupported</span> on your current GPU and CPU.
            </p>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={runCodecMatrixProbe}
              disabled={matrixLoading}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#111827] bg-[#F8F9FA] border border-[#E5E7EB] rounded-lg hover:border-[#2563EB] transition-colors whitespace-nowrap shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${matrixLoading ? 'animate-spin' : ''}`} />
              Re-Probe Device
            </button>
            <button
              type="button"
              onClick={handleCopyCodecMatrix}
              disabled={!matrixRows}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-[#111827] bg-[#F8F9FA] border border-[#E5E7EB] rounded-lg hover:border-[#2563EB] disabled:opacity-40 transition-colors whitespace-nowrap shrink-0"
            >
              {copiedMatrix ? (
                <>
                  <Check className="w-3.5 h-3.5 text-[#16A34A]" />
                  Copied JSON
                </>
              ) : (
                <>
                  <Copy className="w-3.5 h-3.5" />
                  Copy JSON Report
                </>
              )}
            </button>
          </div>
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs sm:text-sm">
            <thead>
              <tr className="border-b border-[#E5E7EB] bg-[#F8F9FA] text-xs font-semibold text-[#111827]">
                <th scope="col" className="px-4 py-3">Codec &amp; Profile</th>
                <th scope="col" className="px-4 py-3">Target Stream</th>
                <th scope="col" className="px-4 py-3">Decode (Hardware)</th>
                <th scope="col" className="px-4 py-3">Decode (Software)</th>
                <th scope="col" className="px-4 py-3">Encode (Hardware)</th>
                <th scope="col" className="px-4 py-3">Encode (Software)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#E5E7EB] text-[#4B5563]">
              {matrixRows ? (
                matrixRows.map((row) => (
                  <tr key={row.target.id} className="hover:bg-[#F8F9FA]/60 transition-colors">
                    <td className="px-4 py-3">
                      <span className="font-medium text-[#111827] block">{row.target.family}</span>
                      <span className="font-mono text-xs text-[#4B5563]">
                        {row.target.codec} · {row.target.profileLabel}
                      </span>
                    </td>
                    <td className="px-4 py-3 tabular-nums">{row.target.resolutionLabel}</td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {row.decodeHardware ? 'Supported' : 'No'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {row.decodeSoftware ? 'Supported' : 'No'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {row.encodeHardware ? 'Supported' : 'No'}
                    </td>
                    <td className="px-4 py-3 font-mono text-xs">
                      {row.encodeSoftware ? 'Supported' : 'No'}
                    </td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="px-4 py-6 text-center text-xs text-[#4B5563]">
                    Probing WebCodecs hardware codec profiles...
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
