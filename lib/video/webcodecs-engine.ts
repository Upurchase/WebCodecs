/**
 * Production-grade client-side WebCodecs Video Processing & MP4 Muxing Engine.
 *
 * Reliability guardrails enforced throughout:
 * 1. Lazy dynamic import of `mp4-muxer` (only loaded when encoding starts).
 * 2. Even-dimension rounding on all outputs via `toEvenDimension`.
 * 3. Dynamic `VideoEncoder.isConfigSupported` probe (prefer-hardware -> no-preference -> prefer-software).
 * 4. Queue backpressure monitoring (`encodeQueueSize`) with main-thread event loop yields
 *    so the UI and Cancel button always stay responsive.
 * 5. Immediate `.close()` on every `VideoFrame`, `ImageBitmap`, and `AudioData` inside
 *    `finally` blocks—never accumulating open GPU decoder frames in an array.
 * 6. Bounded `flushWithTimeout` so encoders never deadlock indefinitely.
 * 7. Graceful audio track preservation via `AudioContext.decodeAudioData` + `AudioEncoder` (AAC),
 *    with transparent status reporting if a file has no audio or browser lacks AAC encoding.
 * 8. Clean `MediaRecorder` fallback if `VideoEncoder` is completely absent in a browser.
 */

import { toEvenDimension, PixelCropRect, SpeedMode } from './math';
import {
  diagnoseVideoDecodeFailure,
  resolveBestAudioEncoderPlan,
  resolveBestVideoEncoderPlan,
  ResolvedAudioEncoderPlan,
  ResolvedVideoEncoderPlan,
  resolveVideoDecoderConfig,
} from './capabilities';
import {
  demuxMp4VideoTrack,
  DemuxedMp4VideoTrack,
  probeMp4MoovMetadataFromFile,
} from './mp4-demuxer';
import { demuxEbmlVideoTrack, probeEbmlMetadataFromFile } from './ebml-demuxer';

export interface TranscodeOptions {
  file: File;
  sourceWidth: number;
  sourceHeight: number;
  sourceDuration: number;
  /** Optional source pixel crop rectangle */
  crop?: PixelCropRect;
  /** Desired output width/height (will be forced even) */
  outputWidth: number;
  outputHeight: number;
  /** Target video bitrate in bits per second */
  videoBitrateBps: number;
  /** Output frame rate */
  fps: number;
  /** Preserve audio track if present and supported (automatically disabled for reverse/boomerang/non-1x speed) */
  includeAudio: boolean;
  audioBitrateBps?: number;
  /** Speed / Reverse / Boomerang mode (defaults to 1x forward) */
  mode?: SpeedMode;
  speed?: number;
  /** Optional hooks to release active preview <video> MediaCodec decoder on mobile during export */
  onSuspendPreview?: () => void;
  onResumePreview?: () => void;
  signal?: AbortSignal;
  onProgress?: (progress: TranscodeProgress) => void;
}

export interface TranscodeProgress {
  stage: 'preparing' | 'capturing' | 'encoding' | 'audio' | 'finalizing';
  percent: number;
  framesProcessed: number;
  totalFrames: number;
  detail: string;
}

export interface TranscodeResult {
  blob: Blob;
  mimeType: string;
  extension: 'mp4' | 'webm';
  width: number;
  height: number;
  durationSeconds: number;
  framesEncoded: number;
  audioPreserved: boolean;
  audioNote: string;
  encoderUsed: string;
}

export function yieldToMain(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

function checkAborted(signal?: AbortSignal) {
  if (signal?.aborted) {
    throw new DOMException('Processing cancelled by user.', 'AbortError');
  }
}

async function flushWithTimeout(
  encoder: { flush: () => Promise<void> },
  timeoutMs = 30_000,
  label = 'Encoder'
): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | null = null;
  try {
    await Promise.race([
      encoder.flush(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          reject(
            new Error(
              `${label} flush timed out after ${Math.round(timeoutMs / 1000)}s. Try lowering output resolution or clip length.`
            )
          );
        }, timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function createProcessingCanvas(width: number, height: number): {
  canvas: OffscreenCanvas | HTMLCanvasElement;
  ctx: OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D;
} {
  if (typeof OffscreenCanvas !== 'undefined') {
    const oc = new OffscreenCanvas(width, height);
    const octx = oc.getContext('2d', { alpha: false });
    if (octx) {
      octx.imageSmoothingEnabled = true;
      octx.imageSmoothingQuality = 'medium';
      return { canvas: oc, ctx: octx };
    }
  }
  const el = document.createElement('canvas');
  el.width = width;
  el.height = height;
  const ctx = el.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Could not initialize 2D canvas context for video frame processing.');
  }
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'medium';
  return { canvas: el, ctx };
}

async function canvasToJpegBlob(
  canvas: OffscreenCanvas | HTMLCanvasElement,
  quality = 0.85
): Promise<Blob> {
  if ('convertToBlob' in canvas && typeof canvas.convertToBlob === 'function') {
    return await canvas.convertToBlob({ type: 'image/jpeg', quality });
  }
  return await new Promise<Blob>((resolve, reject) => {
    (canvas as HTMLCanvasElement).toBlob(
      (b) => (b ? resolve(b) : reject(new Error('Failed to capture intermediate frame snapshot.'))),
      'image/jpeg',
      quality
    );
  });
}

class VideoElementLoadError extends Error {
  mediaError: MediaError | null;
  constructor(message: string, mediaError: MediaError | null = null) {
    super(message);
    this.name = 'VideoElementLoadError';
    this.mediaError = mediaError;
  }
}

/**
 * Wait for a hidden HTMLVideoElement to load metadata/first frame and resolve true duration
 * (including probing Infinity-duration WebM screen recordings cleanly).
 */
export async function loadPlayableVideo(
  file: File,
  signal?: AbortSignal
): Promise<{ video: HTMLVideoElement; url: string; duration: number; width: number; height: number }> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  try {
    await new Promise<void>((resolve, reject) => {
      let metadataFallbackTimer: ReturnType<typeof setTimeout> | null = null;

      const timeout = setTimeout(() => {
        cleanup();
        reject(
          new VideoElementLoadError(
            'Timed out while loading video frames. The codec or file size may exceed this device decoder limit.',
            video.error
          )
        );
      }, 15_000);

      const onReady = () => {
        if (video.videoWidth <= 0) return;
        cleanup();
        resolve();
      };

      const onLoadedMetadata = () => {
        if (video.readyState >= 2 && video.videoWidth > 0) {
          onReady();
          return;
        }
        if (!metadataFallbackTimer) {
          metadataFallbackTimer = setTimeout(() => {
            if (video.videoWidth > 0 && !video.error) {
              onReady();
            }
          }, 1200);
        }
      };

      const onError = () => {
        const err = video.error;
        cleanup();
        reject(
          new VideoElementLoadError(
            err?.message || 'Browser video element could not decode this file.',
            err
          )
        );
      };

      const onAbort = () => {
        cleanup();
        reject(new DOMException('Cancelled.', 'AbortError'));
      };

      const cleanup = () => {
        clearTimeout(timeout);
        if (metadataFallbackTimer) clearTimeout(metadataFallbackTimer);
        video.removeEventListener('loadeddata', onReady);
        video.removeEventListener('canplay', onReady);
        video.removeEventListener('loadedmetadata', onLoadedMetadata);
        video.removeEventListener('error', onError);
        signal?.removeEventListener('abort', onAbort);
      };

      video.addEventListener('loadeddata', onReady);
      video.addEventListener('canplay', onReady);
      video.addEventListener('loadedmetadata', onLoadedMetadata);
      video.addEventListener('error', onError, { once: true });
      signal?.addEventListener('abort', onAbort, { once: true });
      video.load();
    });

    // Resolve Infinity duration on unseekable WebM MediaRecorder clips by seeking near the end
    let duration = video.duration;
    if (!Number.isFinite(duration) || duration <= 0) {
      await seekVideoSafely(video, 1e6, 5000);
      if (Number.isFinite(video.duration) && video.duration > 0) {
        duration = video.duration;
      } else if (video.buffered.length > 0) {
        duration = video.buffered.end(video.buffered.length - 1);
      }
      await seekVideoSafely(video, 0, 3000);
    }

    if (!Number.isFinite(duration) || duration <= 0) {
      throw new VideoElementLoadError('Could not determine video duration from this file.');
    }

    return {
      video,
      url,
      duration,
      width: video.videoWidth || 1280,
      height: video.videoHeight || 720,
    };
  } catch (err) {
    URL.revokeObjectURL(url);
    video.src = '';
    throw err;
  }
}

/**
 * Seek a video element with a bounded timeout so broken files never hang forever.
 */
export function seekVideoSafely(
  video: HTMLVideoElement,
  targetTime: number,
  timeoutMs = 4000
): Promise<void> {
  return new Promise((resolve) => {
    const clamped = Math.max(0, targetTime);
    if (Math.abs(video.currentTime - clamped) < 0.002 && video.readyState >= 2) {
      resolve();
      return;
    }

    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      video.removeEventListener('seeked', finish);
      resolve();
    };

    const timer = setTimeout(finish, timeoutMs);
    video.addEventListener('seeked', finish, { once: true });
    try {
      video.currentTime = clamped;
    } catch {
      finish();
    }
  });
}

/**
 * Demux either ISO BMFF (MP4/MOV/M4V/3GP) or EBML (WebM/MKV) containers seamlessly.
 */
function demuxVideoTrackFromBuffer(buffer: ArrayBuffer): DemuxedMp4VideoTrack | null {
  return demuxMp4VideoTrack(buffer) ?? demuxEbmlVideoTrack(buffer);
}

/**
 * Decode audio from the input File using Web Audio API for clean AAC/Opus encoding.
 */
async function tryDecodeAudioBuffer(file: File): Promise<AudioBuffer | null> {
  if (typeof AudioContext === 'undefined') return null;
  // Guard mobile RAM on very large clips (> 150 MB) where full-file audio decode can OOM
  if (file.size > 150 * 1024 * 1024) return null;
  let audioCtx: AudioContext | null = null;
  try {
    const arrayBuffer = await file.arrayBuffer();
    audioCtx = new AudioContext();
    const decoded = await audioCtx.decodeAudioData(arrayBuffer.slice(0));
    return decoded;
  } catch {
    return null;
  } finally {
    if (audioCtx) {
      try {
        await audioCtx.close();
      } catch {
        // ignore close error
      }
    }
  }
}

async function resampleAudioBufferIfNeeded(
  buffer: AudioBuffer,
  targetRate: number,
  channels: number
): Promise<AudioBuffer | null> {
  if (buffer.sampleRate === targetRate) return buffer;
  if (typeof OfflineAudioContext === 'undefined') return null;
  try {
    const targetLength = Math.max(1, Math.round(buffer.duration * targetRate));
    const offline = new OfflineAudioContext(channels, targetLength, targetRate);
    const src = offline.createBufferSource();
    src.buffer = buffer;
    src.connect(offline.destination);
    src.start(0);
    return await offline.startRendering();
  } catch {
    return null;
  }
}

async function prepareAudioPlan(params: {
  file: File;
  includeAudio: boolean;
  mode: SpeedMode;
  speed: number;
  audioBitrateBps: number;
  onProgress?: (progress: TranscodeProgress) => void;
}): Promise<{
  decodedAudio: AudioBuffer | null;
  audioPlan: ResolvedAudioEncoderPlan | null;
  audioNote: string;
}> {
  const { file, includeAudio, mode, speed, audioBitrateBps, onProgress } = params;
  const audioEligible = includeAudio && mode === 'speed' && Math.abs(speed - 1) < 0.01;
  let decodedAudio: AudioBuffer | null = null;
  let audioPlan: ResolvedAudioEncoderPlan | null = null;
  let audioNote = 'Audio muted by user setting.';

  if (audioEligible) {
    onProgress?.({
      stage: 'preparing',
      percent: 5,
      framesProcessed: 0,
      totalFrames: 1,
      detail: 'Inspecting audio track for clean AAC/Opus preservation...',
    });
    decodedAudio = await tryDecodeAudioBuffer(file);
    if (decodedAudio) {
      const targetChannels = Math.min(2, Math.max(1, decodedAudio.numberOfChannels));
      audioPlan = await resolveBestAudioEncoderPlan({
        sampleRate: decodedAudio.sampleRate,
        numberOfChannels: targetChannels,
        bitrate: audioBitrateBps,
      });
      if (audioPlan && decodedAudio.sampleRate !== audioPlan.config.sampleRate) {
        const resampled = await resampleAudioBufferIfNeeded(
          decodedAudio,
          audioPlan.config.sampleRate,
          audioPlan.config.numberOfChannels
        );
        if (resampled) {
          decodedAudio = resampled;
        } else {
          audioPlan = null;
        }
      }
      if (!audioPlan) {
        audioNote =
          'Source audio detected, but this browser does not support WebCodecs AAC/Opus audio encoding. Exported clean video-only MP4.';
      } else {
        const codecLabel = audioPlan.muxerCodec === 'opus' ? 'Opus' : 'AAC';
        audioNote = `Original audio track preserved cleanly with aligned ${codecLabel} timestamps.`;
      }
    } else if (file.size > 150 * 1024 * 1024) {
      audioNote = 'Skipped audio decode for large file (>150 MB) to keep device memory safe.';
    } else {
      audioNote = 'No decodable audio track found in source video.';
    }
  } else if (includeAudio) {
    audioNote =
      mode === 'reverse' || mode === 'boomerang'
        ? `Audio omitted cleanly for ${mode} playback to prevent garbled playback and turnaround clicks.`
        : `Audio omitted cleanly at ${speed}x playback speed to maintain smooth frame sync.`;
  }

  return { decodedAudio, audioPlan, audioNote };
}

async function encodeDecodedAudioIntoMuxer(params: {
  decodedAudio: AudioBuffer;
  audioEncoderConfig: AudioEncoderConfig;
  muxer: { addAudioChunk: (chunk: EncodedAudioChunk, meta?: EncodedAudioChunkMetadata) => void };
  signal?: AbortSignal;
}): Promise<boolean> {
  const { decodedAudio, audioEncoderConfig, muxer, signal } = params;
  let audioErr: Error | null = null;
  const audioEncoder = new AudioEncoder({
    output: (chunk, meta) => {
      muxer.addAudioChunk(chunk, meta);
    },
    error: (err) => {
      audioErr = err instanceof Error ? err : new Error(String(err));
    },
  });

  try {
    audioEncoder.configure(audioEncoderConfig);
    const channels = audioEncoderConfig.numberOfChannels;
    const sampleRate = decodedAudio.sampleRate;
    const totalSamples = decodedAudio.length;
    const chunkFrames = audioEncoderConfig.codec === 'opus' ? 960 : 1024;

    for (let offset = 0; offset < totalSamples; offset += chunkFrames) {
      checkAborted(signal);
      if (audioErr) throw audioErr;

      const framesThisChunk = Math.min(chunkFrames, totalSamples - offset);
      const planarBuffer = new Float32Array(framesThisChunk * channels);
      for (let ch = 0; ch < channels; ch++) {
        const channelData = decodedAudio.getChannelData(
          Math.min(ch, decodedAudio.numberOfChannels - 1)
        );
        planarBuffer.set(
          channelData.subarray(offset, offset + framesThisChunk),
          ch * framesThisChunk
        );
      }

      let audioData: AudioData | null = null;
      try {
        audioData = new AudioData({
          format: 'f32-planar',
          sampleRate,
          numberOfFrames: framesThisChunk,
          numberOfChannels: channels,
          timestamp: Math.round((offset / sampleRate) * 1_000_000),
          data: planarBuffer,
        });
        audioEncoder.encode(audioData);
      } finally {
        audioData?.close();
      }

      if (audioEncoder.encodeQueueSize > 8) {
        await yieldToMain();
      }
    }

    await flushWithTimeout(audioEncoder, 15_000, 'AudioEncoder');
    return !audioErr;
  } catch {
    return false;
  } finally {
    try {
      if (audioEncoder.state !== 'closed') audioEncoder.close();
    } catch {
      // ignore
    }
  }
}

async function isLikelyDemuxableContainer(file: File): Promise<boolean> {
  if (
    file.type === 'video/mp4' ||
    file.type === 'video/quicktime' ||
    file.type === 'video/webm' ||
    file.type === 'video/x-matroska' ||
    /\.(mp4|mov|m4v|3gp|3g2|webm|mkv)$/i.test(file.name)
  ) {
    return true;
  }
  // Check ISO BMFF (`ftyp`/`moov`) or EBML (`0x1A45DFA3`) magic bytes for extensionless mobile clips
  if (file.size >= 12) {
    try {
      const head = await file.slice(0, 12).arrayBuffer();
      const bytes = new Uint8Array(head);
      if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) {
        return true;
      }
      const fourcc = String.fromCharCode(bytes[4], bytes[5], bytes[6], bytes[7]);
      if (['ftyp', 'moov', 'free', 'wide', 'skip', 'mdat'].includes(fourcc)) {
        return true;
      }
    } catch {
      // ignore slice read failure
    }
  }
  return false;
}

/**
 * Main WebCodecs transcode pipeline outputting a clean, fast-start MP4 via mp4-muxer.
 *
 * Strategy:
 * 1. For ISO BMFF (MP4/MOV/M4V/3GP) and EBML (MKV/WebM) files (<= 350 MB), prioritize direct
 *    Demuxer + WebCodecs `VideoDecoder` (preferring hardware with automatic software retry).
 * 2. Fall back automatically to `loadPlayableVideo` (`<video>` element) for any other container
 *    (AVI, OGV, etc.) or >350 MB files, supporting H.264/VP9/AV1 video and AAC/Opus audio encoding.
 * 3. Fall back to `MediaRecorder` only if `VideoEncoder` itself is completely unavailable.
 */
export async function transcodeVideoToMp4(options: TranscodeOptions): Promise<TranscodeResult> {
  const {
    file,
    crop,
    videoBitrateBps,
    fps,
    includeAudio,
    audioBitrateBps = 128_000,
    mode = 'speed',
    speed = 1,
    signal,
    onProgress,
  } = options;

  checkAborted(signal);

  const outWidth = toEvenDimension(options.outputWidth);
  const outHeight = toEvenDimension(options.outputHeight);
  const targetFps = Math.max(10, Math.min(60, Math.round(fps)));
  const safeSpeed = Math.max(0.25, Math.min(4, speed));

  onProgress?.({
    stage: 'preparing',
    percent: 2,
    framesProcessed: 0,
    totalFrames: 1,
    detail: 'Probing hardware WebCodecs encoder & decoder...',
  });

  // 1. Dynamically probe multi-codec WebCodecs encoder support (H.264 -> VP9 -> AV1)
  const encoderPlan = await resolveBestVideoEncoderPlan({
    width: outWidth,
    height: outHeight,
    bitrate: videoBitrateBps,
    framerate: targetFps,
  });

  if (!encoderPlan) {
    return await fallbackMediaRecorderTranscode(options, outWidth, outHeight, targetFps);
  }

  // Suspend active preview decoder BEFORE opening hardware VideoDecoder/VideoEncoder
  options.onSuspendPreview?.();
  await yieldToMain();

  // 2. PRIMARY FAST PATH: Direct MP4/MOV/MKV/WebM Hardware WebCodecs Demuxer -> VideoDecoder -> VideoEncoder
  if ((await isLikelyDemuxableContainer(file)) && typeof VideoDecoder !== 'undefined' && file.size <= 350 * 1024 * 1024) {
    try {
      const hardwareResult = await tryTranscodeViaDemuxer(
        options,
        encoderPlan,
        outWidth,
        outHeight,
        targetFps
      );
      if (hardwareResult) {
        options.onResumePreview?.();
        return hardwareResult;
      }
    } catch (demuxErr) {
      if (demuxErr instanceof DOMException && demuxErr.name === 'AbortError') {
        options.onResumePreview?.();
        throw demuxErr;
      }
      // Fall through cleanly to HTMLVideoElement path if demuxer pipeline declined
    }
  }

  // 3. FALLBACK PATH: HTMLVideoElement decode (handles AVI, OGV, >350MB, or proprietary demuxers)
  let loaded: { video: HTMLVideoElement; url: string; duration: number; width: number; height: number } | null = null;
  try {
    loaded = await loadPlayableVideo(file, signal);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      options.onResumePreview?.();
      throw err;
    }

    // One last attempt via binary demuxer even if MIME/extension looked generic
    try {
      const demuxResult = await tryTranscodeViaDemuxer(
        options,
        encoderPlan,
        outWidth,
        outHeight,
        targetFps
      );
      if (demuxResult) {
        options.onResumePreview?.();
        return demuxResult;
      }
    } catch (demuxErr) {
      if (demuxErr instanceof DOMException && demuxErr.name === 'AbortError') {
        options.onResumePreview?.();
        throw demuxErr;
      }
    }

    const mediaErr = err instanceof VideoElementLoadError ? err.mediaError : null;
    const diagnostic = await diagnoseVideoDecodeFailure(file, mediaErr);
    options.onResumePreview?.();
    throw new Error(diagnostic);
  }

  const { video, url, duration } = loaded;
  const srcWidth = loaded.width;
  const srcHeight = loaded.height;

  const cropX = crop ? Math.max(0, Math.min(srcWidth - 2, crop.x)) : 0;
  const cropY = crop ? Math.max(0, Math.min(srcHeight - 2, crop.y)) : 0;
  const cropW = crop ? Math.max(2, Math.min(srcWidth - cropX, crop.width)) : srcWidth;
  const cropH = crop ? Math.max(2, Math.min(srcHeight - cropY, crop.height)) : srcHeight;

  const audioPrep = await prepareAudioPlan({
    file,
    includeAudio,
    mode,
    speed: safeSpeed,
    audioBitrateBps,
    onProgress,
  });

  const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: {
      codec: encoderPlan.muxerCodec,
      width: outWidth,
      height: outHeight,
    },
    audio: audioPrep.audioPlan
      ? {
          codec: audioPrep.audioPlan.muxerCodec,
          numberOfChannels: audioPrep.audioPlan.config.numberOfChannels,
          sampleRate: audioPrep.audioPlan.config.sampleRate,
        }
      : undefined,
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  let encoderError: Error | null = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => {
      muxer.addVideoChunk(chunk, meta);
    },
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  videoEncoder.configure(encoderPlan.config);

  const { canvas, ctx } = createProcessingCanvas(outWidth, outHeight);
  const frameDurationUs = Math.round(1_000_000 / targetFps);
  const keyFrameInterval = Math.max(15, targetFps * 2);

  try {
    let encodedCount = 0;

    if (mode === 'speed') {
      const outputDuration = duration / safeSpeed;
      const totalFrames = Math.max(1, Math.round(outputDuration * targetFps));

      for (let i = 0; i < totalFrames; i++) {
        checkAborted(signal);
        if (encoderError) throw encoderError;

        const sourceTime = Math.min(duration - 0.001, (i / targetFps) * safeSpeed);
        await seekVideoSafely(video, Math.max(0, sourceTime), 4000);

        ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, outWidth, outHeight);

        const timestampUs = i * frameDurationUs;
        let frame: VideoFrame | null = null;
        try {
          frame = new VideoFrame(canvas, {
            timestamp: timestampUs,
            duration: frameDurationUs,
          });
          videoEncoder.encode(frame, { keyFrame: i % keyFrameInterval === 0 });
        } finally {
          frame?.close();
        }

        encodedCount++;

        while (videoEncoder.encodeQueueSize > 4) {
          checkAborted(signal);
          if (encoderError) throw encoderError;
          await yieldToMain();
        }
        if (i % 3 === 0) {
          onProgress?.({
            stage: 'encoding',
            percent: Math.min(86, 8 + Math.round((i / totalFrames) * 78)),
            framesProcessed: encodedCount,
            totalFrames,
            detail: `Encoding frame ${encodedCount} of ${totalFrames} (${outWidth}×${outHeight})...`,
          });
          await yieldToMain();
        }
      }
    } else {
      const effectiveForwardDuration = duration / safeSpeed;
      const forwardFrameCount = Math.max(2, Math.min(450, Math.round(effectiveForwardDuration * targetFps)));
      const snapshots: Blob[] = [];

      for (let i = 0; i < forwardFrameCount; i++) {
        checkAborted(signal);
        const sourceTime = Math.min(duration - 0.001, (i / Math.max(1, forwardFrameCount - 1)) * duration);
        await seekVideoSafely(video, Math.max(0, sourceTime), 4000);
        ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, outWidth, outHeight);
        snapshots.push(await canvasToJpegBlob(canvas, 0.85));

        if (i % 3 === 0) {
          onProgress?.({
            stage: 'capturing',
            percent: Math.min(45, 8 + Math.round((i / forwardFrameCount) * 37)),
            framesProcessed: i + 1,
            totalFrames: forwardFrameCount,
            detail: `Buffering frame ${i + 1} of ${forwardFrameCount} for ${mode}...`,
          });
          await yieldToMain();
        }
      }

      const sequenceIndices: number[] = [];
      if (mode === 'reverse') {
        for (let i = snapshots.length - 1; i >= 0; i--) sequenceIndices.push(i);
      } else {
        for (let i = 0; i < snapshots.length; i++) sequenceIndices.push(i);
        for (let i = snapshots.length - 2; i >= 1; i--) sequenceIndices.push(i);
      }

      const totalOutputFrames = sequenceIndices.length;

      for (let outIdx = 0; outIdx < totalOutputFrames; outIdx++) {
        checkAborted(signal);
        if (encoderError) throw encoderError;

        const blob = snapshots[sequenceIndices[outIdx]];
        let bitmap: ImageBitmap | null = null;
        let frame: VideoFrame | null = null;

        try {
          bitmap = await createImageBitmap(blob);
          const timestampUs = outIdx * frameDurationUs;
          frame = new VideoFrame(bitmap, {
            timestamp: timestampUs,
            duration: frameDurationUs,
          });
          videoEncoder.encode(frame, { keyFrame: outIdx % keyFrameInterval === 0 });
        } finally {
          frame?.close();
          bitmap?.close();
        }

        encodedCount++;

        while (videoEncoder.encodeQueueSize > 4) {
          checkAborted(signal);
          if (encoderError) throw encoderError;
          await yieldToMain();
        }
        if (outIdx % 3 === 0) {
          onProgress?.({
            stage: 'encoding',
            percent: Math.min(88, 46 + Math.round((outIdx / totalOutputFrames) * 42)),
            framesProcessed: encodedCount,
            totalFrames: totalOutputFrames,
            detail: `Encoding ${mode} frame ${encodedCount} of ${totalOutputFrames}...`,
          });
          await yieldToMain();
        }
      }

      snapshots.length = 0;
    }

    onProgress?.({
      stage: 'finalizing',
      percent: 90,
      framesProcessed: encodedCount,
      totalFrames: encodedCount,
      detail: 'Flushing video encoder...',
    });

    await flushWithTimeout(videoEncoder, 30_000, 'VideoEncoder');
    if (encoderError) throw encoderError;

    let audioPreserved = false;
    let finalAudioNote = audioPrep.audioNote;
    if (audioPrep.decodedAudio && audioPrep.audioPlan) {
      checkAborted(signal);
      onProgress?.({
        stage: 'audio',
        percent: 93,
        framesProcessed: encodedCount,
        totalFrames: encodedCount,
        detail: `Encoding synchronized ${audioPrep.audioPlan.muxerCodec.toUpperCase()} audio track...`,
      });
      audioPreserved = await encodeDecodedAudioIntoMuxer({
        decodedAudio: audioPrep.decodedAudio,
        audioEncoderConfig: audioPrep.audioPlan.config,
        muxer,
        signal,
      });
      if (!audioPreserved) {
        finalAudioNote =
          'Video encoded cleanly; audio track could not be encoded on this device and was omitted.';
      }
    }

    onProgress?.({
      stage: 'finalizing',
      percent: 98,
      framesProcessed: encodedCount,
      totalFrames: encodedCount,
      detail: 'Writing Fast-Start MP4 index...',
    });

    muxer.finalize();
    const mp4Blob = new Blob([target.buffer], { type: 'video/mp4' });

    onProgress?.({
      stage: 'finalizing',
      percent: 100,
      framesProcessed: encodedCount,
      totalFrames: encodedCount,
      detail: 'Complete.',
    });

    return {
      blob: mp4Blob,
      mimeType: 'video/mp4',
      extension: 'mp4',
      width: outWidth,
      height: outHeight,
      durationSeconds: encodedCount / targetFps,
      framesEncoded: encodedCount,
      audioPreserved,
      audioNote: finalAudioNote,
      encoderUsed: `WebCodecs (${encoderPlan.config.codec}, ${encoderPlan.config.hardwareAcceleration || 'auto'})`,
    };
  } finally {
    try {
      if (videoEncoder.state !== 'closed') videoEncoder.close();
    } catch {
      // ignore
    }
    video.pause();
    video.src = '';
    URL.revokeObjectURL(url);
    options.onResumePreview?.();
  }
}

/**
 * Draw a decoded VideoFrame onto a 2D canvas applying ISO BMFF `tkhd` rotation (0/90/180/270)
 * and crop/scale mapping so rotated Android/iPhone camera MP4s render upright.
 */
function drawRotatedFrameToCanvas(
  ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D,
  frame: VideoFrame,
  rotation: 0 | 90 | 180 | 270,
  displayW: number,
  displayH: number,
  cropX: number,
  cropY: number,
  cropW: number,
  cropH: number,
  outW: number,
  outH: number
) {
  ctx.save();
  if (rotation === 0 && cropX === 0 && cropY === 0 && cropW === displayW && cropH === displayH) {
    ctx.drawImage(frame, 0, 0, outW, outH);
    ctx.restore();
    return;
  }

  if (rotation === 0) {
    ctx.drawImage(frame, cropX, cropY, cropW, cropH, 0, 0, outW, outH);
    ctx.restore();
    return;
  }

  const scaleX = outW / cropW;
  const scaleY = outH / cropH;
  ctx.scale(scaleX, scaleY);
  ctx.translate(-cropX, -cropY);

  if (rotation === 90) {
    ctx.translate(displayW, 0);
    ctx.rotate(Math.PI / 2);
  } else if (rotation === 180) {
    ctx.translate(displayW, displayH);
    ctx.rotate(Math.PI);
  } else if (rotation === 270) {
    ctx.translate(0, displayH);
    ctx.rotate(-Math.PI / 2);
  }

  ctx.drawImage(frame, 0, 0);
  ctx.restore();
}

/**
 * Primary Demuxer + WebCodecs `VideoDecoder` pipeline (handles ISO BMFF MP4/MOV and EBML MKV/WebM).
 * Runs hardware-first and automatically retries with software `VideoDecoder` if a hardware driver fails mid-stream.
 */
async function tryTranscodeViaDemuxer(
  options: TranscodeOptions,
  encoderPlan: ResolvedVideoEncoderPlan,
  outWidth: number,
  outHeight: number,
  targetFps: number
): Promise<TranscodeResult | null> {
  if (typeof VideoDecoder === 'undefined') return null;
  if (options.file.size > 350 * 1024 * 1024) return null;

  options.onProgress?.({
    stage: 'preparing',
    percent: 4,
    framesProcessed: 0,
    totalFrames: 1,
    detail: 'Demuxing video track for WebCodecs pipeline...',
  });

  const buffer = await options.file.arrayBuffer();
  const track = demuxVideoTrackFromBuffer(buffer);
  if (!track || track.samples.length === 0) return null;

  try {
    return await runDemuxedWebCodecsPass(
      buffer,
      track,
      options,
      encoderPlan,
      outWidth,
      outHeight,
      targetFps,
      false
    );
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    // Retry once using software VideoDecoder in case hardware MediaCodec rejected this stream
    return await runDemuxedWebCodecsPass(
      buffer,
      track,
      options,
      encoderPlan,
      outWidth,
      outHeight,
      targetFps,
      true
    );
  }
}

async function runDemuxedWebCodecsPass(
  buffer: ArrayBuffer,
  track: DemuxedMp4VideoTrack,
  options: TranscodeOptions,
  encoderPlan: ResolvedVideoEncoderPlan,
  outWidth: number,
  outHeight: number,
  targetFps: number,
  preferSoftware: boolean
): Promise<TranscodeResult | null> {
  const decoderConfig = await resolveVideoDecoderConfig({
    codec: track.codec,
    codedWidth: track.codedWidth,
    codedHeight: track.codedHeight,
    description: track.description,
    preferSoftware,
  });
  if (!decoderConfig) return null;

  const mode = options.mode ?? 'speed';
  const safeSpeed = Math.max(0.25, Math.min(4, options.speed ?? 1));
  const crop = options.crop;
  const dispW = track.displayWidth;
  const dispH = track.displayHeight;
  const cropX = crop ? Math.max(0, Math.min(dispW - 2, crop.x)) : 0;
  const cropY = crop ? Math.max(0, Math.min(dispH - 2, crop.y)) : 0;
  const cropW = crop ? Math.max(2, Math.min(dispW - cropX, crop.width)) : dispW;
  const cropH = crop ? Math.max(2, Math.min(dispH - cropY, crop.height)) : dispH;

  // Prepare optional AAC/Opus audio preservation cleanly
  const audioPrep = await prepareAudioPlan({
    file: options.file,
    includeAudio: options.includeAudio,
    mode,
    speed: safeSpeed,
    audioBitrateBps: options.audioBitrateBps ?? 128_000,
    onProgress: options.onProgress,
  });

  const canZeroCopyVideoFrame =
    mode === 'speed' &&
    track.rotationDegrees === 0 &&
    !crop &&
    outWidth === dispW &&
    outHeight === dispH;

  const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
  const target = new ArrayBufferTarget();
  const muxer = new Muxer({
    target,
    video: { codec: encoderPlan.muxerCodec, width: outWidth, height: outHeight },
    audio: audioPrep.audioPlan
      ? {
          codec: audioPrep.audioPlan.muxerCodec,
          numberOfChannels: audioPrep.audioPlan.config.numberOfChannels,
          sampleRate: audioPrep.audioPlan.config.sampleRate,
        }
      : undefined,
    fastStart: 'in-memory',
    firstTimestampBehavior: 'offset',
  });

  const { canvas, ctx } = createProcessingCanvas(outWidth, outHeight);

  let encoderError: Error | null = null;
  const videoEncoder = new VideoEncoder({
    output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
    error: (err) => {
      encoderError = err instanceof Error ? err : new Error(String(err));
    },
  });
  videoEncoder.configure(encoderPlan.config);

  const frameDurationUs = Math.round(1_000_000 / targetFps);
  const keyFrameInterval = Math.max(15, targetFps * 2);

  const durationSec = Math.max(0.1, track.durationSeconds);
  let encodedCount = 0;
  let firstPtsUs: number | null = null;

  // Store compressed JPEG snapshots ONLY for reverse/boomerang (never holding open VideoFrames!)
  const reverseSnapshots: Blob[] = [];
  let nextSpeedFrameIndex = 0;
  const totalSpeedFrames =
    mode === 'speed' ? Math.max(1, Math.round((durationSec / safeSpeed) * targetFps)) : 0;
  const maxBoomerangSamples = Math.max(
    2,
    Math.min(450, Math.round((durationSec / safeSpeed) * targetFps))
  );
  const boomerangStepUs = (durationSec * 1_000_000) / Math.max(1, maxBoomerangSamples - 1);
  let nextCaptureTimestampUs = 0;

  let decoderError: Error | null = null;
  let pendingDraw = Promise.resolve();
  let inFlightFrames = 0;

  const videoDecoder = new VideoDecoder({
    output: (decodedFrame) => {
      inFlightFrames++;
      pendingDraw = pendingDraw
        .then(async () => {
          try {
            checkAborted(options.signal);
            if (encoderError) throw encoderError;

            if (firstPtsUs === null) {
              firstPtsUs = decodedFrame.timestamp;
            }
            const ptsUs = Math.max(0, decodedFrame.timestamp - firstPtsUs);

            if (mode === 'speed') {
              let drewToCanvas = false;
              while (nextSpeedFrameIndex < totalSpeedFrames) {
                const targetSrcUs = (nextSpeedFrameIndex / targetFps) * safeSpeed * 1_000_000;
                if (ptsUs + 16_000 < targetSrcUs) break;

                let encodedDirectly = false;
                if (canZeroCopyVideoFrame) {
                  let wrappedFrame: VideoFrame | null = null;
                  try {
                    wrappedFrame = new VideoFrame(decodedFrame, {
                      timestamp: nextSpeedFrameIndex * frameDurationUs,
                      duration: frameDurationUs,
                    });
                    videoEncoder.encode(wrappedFrame, {
                      keyFrame: nextSpeedFrameIndex % keyFrameInterval === 0,
                    });
                    encodedDirectly = true;
                  } catch {
                    encodedDirectly = false;
                  } finally {
                    wrappedFrame?.close();
                  }
                }

                if (!encodedDirectly) {
                  if (!drewToCanvas) {
                    drawRotatedFrameToCanvas(
                      ctx,
                      decodedFrame,
                      track.rotationDegrees,
                      dispW,
                      dispH,
                      cropX,
                      cropY,
                      cropW,
                      cropH,
                      outWidth,
                      outHeight
                    );
                    drewToCanvas = true;
                  }

                  let outFrame: VideoFrame | null = null;
                  try {
                    outFrame = new VideoFrame(canvas, {
                      timestamp: nextSpeedFrameIndex * frameDurationUs,
                      duration: frameDurationUs,
                    });
                    videoEncoder.encode(outFrame, {
                      keyFrame: nextSpeedFrameIndex % keyFrameInterval === 0,
                    });
                  } finally {
                    outFrame?.close();
                  }
                }

                encodedCount++;
                nextSpeedFrameIndex++;
              }
            } else {
              // Reverse / Boomerang snapshot capture (with direct forward encoding for Boomerang)
              if (
                reverseSnapshots.length < maxBoomerangSamples &&
                ptsUs + 16_000 >= nextCaptureTimestampUs
              ) {
                drawRotatedFrameToCanvas(
                  ctx,
                  decodedFrame,
                  track.rotationDegrees,
                  dispW,
                  dispH,
                  cropX,
                  cropY,
                  cropW,
                  cropH,
                  outWidth,
                  outHeight
                );

                // In Boomerang mode, encode forward pass directly from live canvas without extra JPEG decode!
                if (mode === 'boomerang') {
                  let fwdFrame: VideoFrame | null = null;
                  try {
                    fwdFrame = new VideoFrame(canvas, {
                      timestamp: encodedCount * frameDurationUs,
                      duration: frameDurationUs,
                    });
                    videoEncoder.encode(fwdFrame, {
                      keyFrame: encodedCount % keyFrameInterval === 0,
                    });
                    encodedCount++;
                  } finally {
                    fwdFrame?.close();
                  }
                }

                reverseSnapshots.push(await canvasToJpegBlob(canvas, 0.80));
                nextCaptureTimestampUs = reverseSnapshots.length * boomerangStepUs;
              }
            }
          } finally {
            decodedFrame.close();
            inFlightFrames = Math.max(0, inFlightFrames - 1);
          }
        })
        .catch((e) => {
          decoderError = e instanceof Error ? e : new Error(String(e));
        });
    },
    error: (err) => {
      decoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  try {
    videoDecoder.configure(decoderConfig);
    const bytes = new Uint8Array(buffer);

    for (let i = 0; i < track.samples.length; i++) {
      checkAborted(options.signal);
      if (decoderError) throw decoderError;
      if (encoderError) throw encoderError;

      const s = track.samples[i];
      const chunkData = bytes.subarray(s.offset, s.offset + s.size);
      videoDecoder.decode(
        new EncodedVideoChunk({
          type: s.isKeyFrame ? 'key' : 'delta',
          timestamp: s.timestampUs,
          duration: s.durationUs,
          data: chunkData,
        })
      );

      while (
        inFlightFrames >= 2 ||
        videoDecoder.decodeQueueSize > 4 ||
        videoEncoder.encodeQueueSize > 4
      ) {
        checkAborted(options.signal);
        if (decoderError) throw decoderError;
        if (encoderError) throw encoderError;
        await yieldToMain();
      }

      if (i % 8 === 0) {
        options.onProgress?.({
          stage: mode === 'speed' ? 'encoding' : 'capturing',
          percent: Math.min(
            mode === 'speed' ? 88 : 55,
            8 + Math.round((i / track.samples.length) * (mode === 'speed' ? 80 : 47))
          ),
          framesProcessed: i + 1,
          totalFrames: track.samples.length,
          detail: `${preferSoftware ? 'Software' : 'Hardware'} decoding frame ${i + 1} of ${track.samples.length}...`,
        });
        await yieldToMain();
      }
    }

    await flushWithTimeout(videoDecoder, 30_000, 'VideoDecoder');
    await pendingDraw;
    if (decoderError) throw decoderError;

    // Encode reversed / boomerang tail sequence if applicable
    if (mode !== 'speed' && reverseSnapshots.length > 0) {
      const sequenceIndices: number[] = [];
      if (mode === 'reverse') {
        for (let i = reverseSnapshots.length - 1; i >= 0; i--) sequenceIndices.push(i);
      } else {
        // Forward frames (0..length-1) were already encoded live; only encode reverse turnaround tail!
        for (let i = reverseSnapshots.length - 2; i >= 1; i--) sequenceIndices.push(i);
      }

      const startOutIdx = encodedCount;
      const totalPlanned = startOutIdx + sequenceIndices.length;

      for (let seqIdx = 0; seqIdx < sequenceIndices.length; seqIdx++) {
        checkAborted(options.signal);
        if (encoderError) throw encoderError;

        let bitmap: ImageBitmap | null = null;
        let outFrame: VideoFrame | null = null;
        try {
          bitmap = await createImageBitmap(reverseSnapshots[sequenceIndices[seqIdx]]);
          outFrame = new VideoFrame(bitmap, {
            timestamp: encodedCount * frameDurationUs,
            duration: frameDurationUs,
          });
          videoEncoder.encode(outFrame, { keyFrame: encodedCount % keyFrameInterval === 0 });
        } finally {
          outFrame?.close();
          bitmap?.close();
        }

        encodedCount++;
        while (videoEncoder.encodeQueueSize > 4) {
          checkAborted(options.signal);
          await yieldToMain();
        }
        if (seqIdx % 3 === 0) {
          options.onProgress?.({
            stage: 'encoding',
            percent: Math.min(90, 56 + Math.round((seqIdx / Math.max(1, sequenceIndices.length)) * 34)),
            framesProcessed: encodedCount,
            totalFrames: totalPlanned,
            detail: `Encoding ${mode} frame ${encodedCount} of ${totalPlanned}...`,
          });
          await yieldToMain();
        }
      }
      reverseSnapshots.length = 0;
    }

    if (encodedCount === 0) return null;

    options.onProgress?.({
      stage: 'finalizing',
      percent: 91,
      framesProcessed: encodedCount,
      totalFrames: encodedCount,
      detail: 'Flushing video encoder...',
    });

    await flushWithTimeout(videoEncoder, 30_000, 'VideoEncoder');
    if (encoderError) throw encoderError;

    // Encode synchronized AAC/Opus audio when eligible
    let audioPreserved = false;
    let finalAudioNote = audioPrep.audioNote;
    if (audioPrep.decodedAudio && audioPrep.audioPlan) {
      checkAborted(options.signal);
      options.onProgress?.({
        stage: 'audio',
        percent: 94,
        framesProcessed: encodedCount,
        totalFrames: encodedCount,
        detail: `Encoding synchronized ${audioPrep.audioPlan.muxerCodec.toUpperCase()} audio track...`,
      });
      audioPreserved = await encodeDecodedAudioIntoMuxer({
        decodedAudio: audioPrep.decodedAudio,
        audioEncoderConfig: audioPrep.audioPlan.config,
        muxer,
        signal: options.signal,
      });
      if (!audioPreserved) {
        finalAudioNote =
          'Video encoded cleanly via WebCodecs; audio track could not be encoded on this device and was omitted.';
      }
    }

    options.onProgress?.({
      stage: 'finalizing',
      percent: 98,
      framesProcessed: encodedCount,
      totalFrames: encodedCount,
      detail: 'Writing Fast-Start MP4 index...',
    });

    muxer.finalize();
    const mp4Blob = new Blob([target.buffer], { type: 'video/mp4' });

    options.onProgress?.({
      stage: 'finalizing',
      percent: 100,
      framesProcessed: encodedCount,
      totalFrames: encodedCount,
      detail: 'Complete.',
    });

    const decAccel = decoderConfig.hardwareAcceleration || 'auto';
    const encAccel = encoderPlan.config.hardwareAcceleration || 'auto';

    return {
      blob: mp4Blob,
      mimeType: 'video/mp4',
      extension: 'mp4',
      width: outWidth,
      height: outHeight,
      durationSeconds: encodedCount / targetFps,
      framesEncoded: encodedCount,
      audioPreserved,
      audioNote: finalAudioNote,
      encoderUsed: `WebCodecs (${track.codec} [${decAccel}] → ${encoderPlan.config.codec} [${encAccel}])`,
    };
  } finally {
    try {
      if (videoDecoder.state !== 'closed') videoDecoder.close();
    } catch {
      // ignore
    }
    try {
      if (videoEncoder.state !== 'closed') videoEncoder.close();
    } catch {
      // ignore
    }
  }
}

/**
 * Instant, low-memory MP4/MOV/MKV/WebM metadata + codec probe from file headers.
 * Resolves dimensions, duration, rotation, and WebCodecs decoder support in milliseconds
 * without loading large media payloads into memory when headers contain duration.
 */
export async function probeMp4MetadataFallback(file: File): Promise<{
  width: number;
  height: number;
  durationSeconds: number;
  codec: string;
  rotationDegrees: 0 | 90 | 180 | 270;
  decoderSupported: boolean;
  hardwareAccelerated: boolean;
} | null> {
  try {
    const headerMeta =
      (await probeMp4MoovMetadataFromFile(file)) ?? (await probeEbmlMetadataFromFile(file));

    if (headerMeta && headerMeta.displayWidth > 0 && (headerMeta.durationSeconds > 0 || file.size > 48 * 1024 * 1024)) {
      const decoderCfg = await resolveVideoDecoderConfig({
        codec: headerMeta.codec,
        codedWidth: headerMeta.codedWidth,
        codedHeight: headerMeta.codedHeight,
        description: headerMeta.description,
      });
      return {
        width: headerMeta.displayWidth,
        height: headerMeta.displayHeight,
        durationSeconds: headerMeta.durationSeconds,
        codec: headerMeta.codec,
        rotationDegrees: headerMeta.rotationDegrees,
        decoderSupported: decoderCfg !== null,
        hardwareAccelerated: decoderCfg?.hardwareAcceleration === 'prefer-hardware',
      };
    }

    if (file.size <= 48 * 1024 * 1024) {
      const buf = await file.arrayBuffer();
      const track = demuxVideoTrackFromBuffer(buf);
      if (track) {
        const decoderCfg = await resolveVideoDecoderConfig({
          codec: track.codec,
          codedWidth: track.codedWidth,
          codedHeight: track.codedHeight,
          description: track.description,
        });
        return {
          width: track.displayWidth,
          height: track.displayHeight,
          durationSeconds: track.durationSeconds,
          codec: track.codec,
          rotationDegrees: track.rotationDegrees,
          decoderSupported: decoderCfg !== null,
          hardwareAccelerated: decoderCfg?.hardwareAcceleration === 'prefer-hardware',
        };
      }
    }

    if (headerMeta && headerMeta.displayWidth > 0) {
      const decoderCfg = await resolveVideoDecoderConfig({
        codec: headerMeta.codec,
        codedWidth: headerMeta.codedWidth,
        codedHeight: headerMeta.codedHeight,
        description: headerMeta.description,
      });
      return {
        width: headerMeta.displayWidth,
        height: headerMeta.displayHeight,
        durationSeconds: headerMeta.durationSeconds,
        codec: headerMeta.codec,
        rotationDegrees: headerMeta.rotationDegrees,
        decoderSupported: decoderCfg !== null,
        hardwareAccelerated: decoderCfg?.hardwareAcceleration === 'prefer-hardware',
      };
    }

    return null;
  } catch {
    return null;
  }
}

/**
 * WebCodecs Frame Preview / Still Capture helper (supports MP4/MOV/MKV/WebM).
 * Decodes from the nearest preceding keyframe cleanly onto a `<canvas>` whenever `<video>` fails
 * or shows 0x0 dimensions, retrying with software VideoDecoder if needed.
 */
export async function renderFrameAtTimeViaWebCodecs(
  file: File,
  targetTimeSec: number,
  canvas: HTMLCanvasElement,
  signal?: AbortSignal
): Promise<{ width: number; height: number; durationSeconds: number; renderedTimeSec: number } | null> {
  if (typeof VideoDecoder === 'undefined' || file.size > 350 * 1024 * 1024) return null;

  const buffer = await file.arrayBuffer();
  const track = demuxVideoTrackFromBuffer(buffer);
  if (!track || track.samples.length === 0) return null;

  const tryRenderWithPref = async (preferSoftware: boolean) => {
    const decoderConfig = await resolveVideoDecoderConfig({
      codec: track.codec,
      codedWidth: track.codedWidth,
      codedHeight: track.codedHeight,
      description: track.description,
      preferSoftware,
    });
    if (!decoderConfig) return null;

  const targetUs = Math.max(0, Math.round(targetTimeSec * 1_000_000));
  const firstSamplePtsUs = track.samples[0].timestampUs;
  const absTargetUs = firstSamplePtsUs + targetUs;

  // Find nearest preceding keyframe and stop sample index
  let startKeyIdx = 0;
  let stopIdx = 0;
  for (let i = 0; i < track.samples.length; i++) {
    const s = track.samples[i];
    if (s.isKeyFrame && s.timestampUs <= absTargetUs) {
      startKeyIdx = i;
    }
    if (s.timestampUs <= absTargetUs + 16_000) {
      stopIdx = i;
    } else if (i > startKeyIdx) {
      break;
    }
  }
  stopIdx = Math.max(startKeyIdx, stopIdx);

  canvas.width = track.displayWidth;
  canvas.height = track.displayHeight;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) return null;

  const frameSlot: { chosen: VideoFrame | null; last: VideoFrame | null } = {
    chosen: null,
    last: null,
  };
  let decoderError: Error | null = null;

  const decoder = new VideoDecoder({
    output: (frame) => {
      if (frameSlot.last) frameSlot.last.close();
      frameSlot.last = frame;
      if (frame.timestamp >= absTargetUs - 20_000 && !frameSlot.chosen) {
        frameSlot.chosen = frame;
        frameSlot.last = null;
      }
    },
    error: (err) => {
      decoderError = err instanceof Error ? err : new Error(String(err));
    },
  });

  try {
    decoder.configure(decoderConfig);
    const bytes = new Uint8Array(buffer);

    for (let i = startKeyIdx; i <= stopIdx; i++) {
      checkAborted(signal);
      if (decoderError) throw decoderError;
      const s = track.samples[i];
      decoder.decode(
        new EncodedVideoChunk({
          type: s.isKeyFrame ? 'key' : 'delta',
          timestamp: s.timestampUs,
          duration: s.durationUs,
          data: bytes.subarray(s.offset, s.offset + s.size),
        })
      );
    }

    await flushWithTimeout(decoder, 10_000, 'VideoDecoder Preview');
    if (decoderError) throw decoderError;

    const frameToDraw = frameSlot.chosen ?? frameSlot.last;
    if (!frameToDraw) return null;

    drawRotatedFrameToCanvas(
      ctx,
      frameToDraw,
      track.rotationDegrees,
      track.displayWidth,
      track.displayHeight,
      0,
      0,
      track.displayWidth,
      track.displayHeight,
      track.displayWidth,
      track.displayHeight
    );

    const renderedTimeSec = Math.max(0, (frameToDraw.timestamp - firstSamplePtsUs) / 1_000_000);
    return {
      width: track.displayWidth,
      height: track.displayHeight,
      durationSeconds: track.durationSeconds,
      renderedTimeSec,
    };
  } finally {
    frameSlot.chosen?.close();
    frameSlot.last?.close();
    try {
      if (decoder.state !== 'closed') decoder.close();
    } catch {
      // ignore
    }
  }
  };

  try {
    return await tryRenderWithPref(false);
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') throw err;
    try {
      return await tryRenderWithPref(true);
    } catch {
      return null;
    }
  }
}

/**
 * Fallback MediaRecorder path for browsers lacking WebCodecs VideoEncoder (e.g., older Firefox).
 * Supports speed, reverse, and boomerang modes.
 */
async function fallbackMediaRecorderTranscode(
  options: TranscodeOptions,
  outWidth: number,
  outHeight: number,
  targetFps: number
): Promise<TranscodeResult> {
  if (typeof MediaRecorder === 'undefined') {
    throw new Error(
      'Neither WebCodecs VideoEncoder nor MediaRecorder is supported in this browser. Please use Chrome, Edge, or Safari 16.4+.'
    );
  }

  options.onSuspendPreview?.();
  await yieldToMain();

  let loaded: { video: HTMLVideoElement; url: string; duration: number; width: number; height: number };
  try {
    loaded = await loadPlayableVideo(options.file, options.signal);
  } catch (err) {
    options.onResumePreview?.();
    throw err;
  }
  const { video, url, duration } = loaded;
  const mode = options.mode ?? 'speed';
  const safeSpeed = Math.max(0.25, Math.min(4, options.speed ?? 1));
  const crop = options.crop;
  const cropX = crop ? crop.x : 0;
  const cropY = crop ? crop.y : 0;
  const cropW = crop ? crop.width : loaded.width;
  const cropH = crop ? crop.height : loaded.height;

  const canvas = document.createElement('canvas');
  canvas.width = outWidth;
  canvas.height = outHeight;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    URL.revokeObjectURL(url);
    throw new Error('Could not initialize canvas for fallback encoding.');
  }

  const mimeCandidates = ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];
  const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';

  const stream = canvas.captureStream(targetFps);
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: options.videoBitrateBps,
  });

  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };

  try {
    const donePromise = new Promise<Blob>((resolve, reject) => {
      recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType }));
      recorder.onerror = () => reject(new Error('Fallback MediaRecorder encountered an error.'));
    });

    let frames = 0;

    if (mode === 'speed') {
      recorder.start();
      video.playbackRate = safeSpeed;
      await video.play();

      while (!video.ended) {
        checkAborted(options.signal);
        ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, outWidth, outHeight);
        frames++;
        const pct = Math.min(95, Math.round((video.currentTime / Math.max(0.1, duration)) * 95));
        options.onProgress?.({
          stage: 'encoding',
          percent: pct,
          framesProcessed: frames,
          totalFrames: Math.max(frames, Math.round(duration * targetFps)),
          detail: 'Encoding via browser MediaRecorder fallback (WebM)...',
        });
        await new Promise((r) => setTimeout(r, Math.round(1000 / targetFps)));
      }
    } else {
      const effectiveForwardDuration = duration / safeSpeed;
      const forwardFrameCount = Math.max(2, Math.min(300, Math.round(effectiveForwardDuration * targetFps)));
      const snapshots: Blob[] = [];

      for (let i = 0; i < forwardFrameCount; i++) {
        checkAborted(options.signal);
        const sourceTime = Math.min(duration - 0.001, (i / Math.max(1, forwardFrameCount - 1)) * duration);
        await seekVideoSafely(video, Math.max(0, sourceTime), 4000);
        ctx.drawImage(video, cropX, cropY, cropW, cropH, 0, 0, outWidth, outHeight);
        snapshots.push(await canvasToJpegBlob(canvas, 0.82));
        if (i % 3 === 0) {
          options.onProgress?.({
            stage: 'capturing',
            percent: Math.min(45, 5 + Math.round((i / forwardFrameCount) * 40)),
            framesProcessed: i + 1,
            totalFrames: forwardFrameCount,
            detail: `Buffering frame ${i + 1} of ${forwardFrameCount} for ${mode}...`,
          });
          await yieldToMain();
        }
      }

      const sequenceIndices: number[] = [];
      if (mode === 'reverse') {
        for (let i = snapshots.length - 1; i >= 0; i--) sequenceIndices.push(i);
      } else {
        for (let i = 0; i < snapshots.length; i++) sequenceIndices.push(i);
        for (let i = snapshots.length - 2; i >= 1; i--) sequenceIndices.push(i);
      }

      recorder.start();
      const frameDelayMs = Math.max(16, Math.round(1000 / targetFps));
      for (let i = 0; i < sequenceIndices.length; i++) {
        checkAborted(options.signal);
        let bitmap: ImageBitmap | null = null;
        try {
          bitmap = await createImageBitmap(snapshots[sequenceIndices[i]]);
          ctx.drawImage(bitmap, 0, 0, outWidth, outHeight);
        } finally {
          bitmap?.close();
        }
        frames++;
        if (i % 3 === 0) {
          options.onProgress?.({
            stage: 'encoding',
            percent: Math.min(95, 46 + Math.round((i / sequenceIndices.length) * 49)),
            framesProcessed: frames,
            totalFrames: sequenceIndices.length,
            detail: `Recording ${mode} frame ${frames} of ${sequenceIndices.length} (WebM)...`,
          });
        }
        await new Promise((r) => setTimeout(r, frameDelayMs));
      }
      snapshots.length = 0;
    }

    recorder.stop();
    const blob = await donePromise;

    return {
      blob,
      mimeType,
      extension: 'webm',
      width: outWidth,
      height: outHeight,
      durationSeconds: frames / targetFps,
      framesEncoded: frames,
      audioPreserved: false,
      audioNote: 'Fallback MediaRecorder export (video-only WebM) because WebCodecs VideoEncoder is unavailable.',
      encoderUsed: `MediaRecorder Fallback (${mimeType})`,
    };
  } finally {
    try {
      if (recorder.state !== 'inactive') recorder.stop();
    } catch {
      // ignore
    }
    video.pause();
    video.src = '';
    URL.revokeObjectURL(url);
    options.onResumePreview?.();
  }
}
