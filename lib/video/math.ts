/**
 * Pure math & planning utilities for FrameFlow Studio.
 * Zero DOM dependencies so every calculation can be unit-tested deterministically.
 */

export type QualityAssessment = 'optimal' | 'moderate' | 'heavy-degradation' | 'unrealistic';

export interface TargetBitrateInput {
  targetMB: number;
  durationSeconds: number;
  width: number;
  height: number;
  includeAudio: boolean;
  audioBitrateKbps?: number;
}

export interface TargetBitratePlan {
  targetBytes: number;
  containerOverheadBytes: number;
  audioBitrateBps: number;
  videoBitrateBps: number;
  estimatedTotalBytes: number;
  bitsPerPixelPerSecond: number;
  qualityAssessment: QualityAssessment;
  advisoryMessage: string;
}

export type AspectPreset = '9:16' | '1:1' | '4:5' | '16:9' | 'free';

export interface NormalizedCropRect {
  /** Normalized 0..1 */
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface PixelCropRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FileSizeAdvisory {
  level: 'ok' | 'caution' | 'heavy';
  message: string;
}

export type SpeedMode = 'speed' | 'reverse' | 'boomerang';

export interface SpeedPlan {
  mode: SpeedMode;
  speed: number;
  outputDurationSeconds: number;
  estimatedFrames: number;
  targetFps: number;
  preserveAudioRecommended: boolean;
  audioGuidance: string;
  memoryAdvisory: string | null;
}

/**
 * Hardware H.264 / WebCodecs encoders require even width and height (divisible by 2).
 */
export function toEvenDimension(value: number): number {
  if (!Number.isFinite(value) || value <= 2) return 2;
  return Math.max(2, Math.round(value / 2) * 2);
}

/**
 * Compute scaled output dimensions maintaining aspect ratio while strictly enforcing even pixels.
 */
export function calculateScaledDimensions(
  sourceWidth: number,
  sourceHeight: number,
  scaleFactor: number
): { width: number; height: number } {
  const safeScale = Math.max(0.1, Math.min(1, scaleFactor));
  return {
    width: toEvenDimension(sourceWidth * safeScale),
    height: toEvenDimension(sourceHeight * safeScale),
  };
}

/**
 * Calculate target video bitrate from desired output MB and clip duration.
 * Reserves a realistic container overhead (3%) and audio budget when audio is enabled,
 * and evaluates visual quality honestly rather than silently producing broken bitrates.
 */
export function calculateTargetBitrate(input: TargetBitrateInput): TargetBitratePlan {
  const safeDuration = Math.max(0.5, input.durationSeconds);
  const safeTargetMB = Math.max(0.2, input.targetMB);
  const targetBytes = Math.round(safeTargetMB * 1024 * 1024);

  // Reserve ~3.5% for MP4 moov/mdat framing & keyframe variance so exports stay under cap.
  const containerOverheadBytes = Math.round(targetBytes * 0.035);
  const usableBytes = Math.max(10_000, targetBytes - containerOverheadBytes);
  const totalAvailableBps = Math.floor((usableBytes * 8) / safeDuration);

  // Adaptive audio budget: avoid letting 128kbps audio starve a tight target size.
  let audioBitrateBps = 0;
  if (input.includeAudio) {
    const requestedAudioBps = (input.audioBitrateKbps ?? 128) * 1000;
    const maxAudioShare = Math.floor(totalAvailableBps * 0.3);
    audioBitrateBps = Math.max(32_000, Math.min(requestedAudioBps, maxAudioShare));
  }

  const rawVideoBitrateBps = totalAvailableBps - audioBitrateBps;
  const videoBitrateBps = Math.max(80_000, rawVideoBitrateBps);

  const pixels = Math.max(1, toEvenDimension(input.width) * toEvenDimension(input.height));
  // Reference metric: bits per pixel per second at 30fps baseline
  const bitsPerPixelPerSecond = videoBitrateBps / pixels;

  let qualityAssessment: QualityAssessment;
  let advisoryMessage: string;

  if (rawVideoBitrateBps < 120_000) {
    qualityAssessment = 'unrealistic';
    advisoryMessage =
      'Target size is extremely tight for this duration. Video will look heavily blocky unless you trim the clip, lower resolution, or increase the target MB.';
  } else if (bitsPerPixelPerSecond < 0.8) {
    qualityAssessment = 'heavy-degradation';
    advisoryMessage =
      'Bitrate is low for this resolution. Consider stepping down output scale (720p or 540p) or reducing frame rate to avoid compression artifacts.';
  } else if (bitsPerPixelPerSecond < 2.2) {
    qualityAssessment = 'moderate';
    advisoryMessage =
      'Balanced web compression. Minor softening may appear in fast motion, suitable for chat apps and email.';
  } else {
    qualityAssessment = 'optimal';
    advisoryMessage =
      'Comfortable bitrate budget for crisp playback at this resolution and duration.';
  }

  const estimatedTotalBytes = Math.round(
    ((videoBitrateBps + audioBitrateBps) * safeDuration) / 8 + containerOverheadBytes
  );

  return {
    targetBytes,
    containerOverheadBytes,
    audioBitrateBps,
    videoBitrateBps,
    estimatedTotalBytes,
    bitsPerPixelPerSecond,
    qualityAssessment,
    advisoryMessage,
  };
}

/**
 * Compute centered normalized crop rectangle for an aspect ratio preset.
 */
export function getCenteredPresetCrop(
  sourceWidth: number,
  sourceHeight: number,
  preset: AspectPreset
): NormalizedCropRect {
  if (preset === 'free' || sourceWidth <= 0 || sourceHeight <= 0) {
    return { x: 0, y: 0, width: 1, height: 1 };
  }

  const targetRatios: Record<Exclude<AspectPreset, 'free'>, number> = {
    '9:16': 9 / 16,
    '1:1': 1,
    '4:5': 4 / 5,
    '16:9': 16 / 9,
  };

  const targetRatio = targetRatios[preset];
  const sourceRatio = sourceWidth / sourceHeight;

  let normWidth = 1;
  let normHeight = 1;

  if (sourceRatio > targetRatio) {
    // Source is wider than target: crop left/right
    normWidth = targetRatio / sourceRatio;
    normHeight = 1;
  } else {
    // Source is taller than target: crop top/bottom
    normWidth = 1;
    normHeight = sourceRatio / targetRatio;
  }

  return {
    x: Math.max(0, (1 - normWidth) / 2),
    y: Math.max(0, (1 - normHeight) / 2),
    width: Math.min(1, normWidth),
    height: Math.min(1, normHeight),
  };
}

/**
 * Convert a normalized crop rectangle into clamped, even-aligned source pixel coordinates.
 */
export function normalizedCropToPixels(
  sourceWidth: number,
  sourceHeight: number,
  crop: NormalizedCropRect
): PixelCropRect {
  const safeW = Math.max(2, Math.floor(sourceWidth));
  const safeH = Math.max(2, Math.floor(sourceHeight));

  const clampedX = Math.max(0, Math.min(0.95, crop.x));
  const clampedY = Math.max(0, Math.min(0.95, crop.y));
  const clampedW = Math.max(0.05, Math.min(1 - clampedX, crop.width));
  const clampedH = Math.max(0.05, Math.min(1 - clampedY, crop.height));

  let width = toEvenDimension(clampedW * safeW);
  let height = toEvenDimension(clampedH * safeH);
  width = Math.min(width, toEvenDimension(safeW));
  height = Math.min(height, toEvenDimension(safeH));

  let x = Math.round(clampedX * safeW);
  let y = Math.round(clampedY * safeH);

  // Ensure crop box stays strictly inside source bounds
  if (x + width > safeW) x = Math.max(0, safeW - width);
  if (y + height > safeH) y = Math.max(0, safeH - height);

  return { x, y, width, height };
}

/**
 * Generate evenly spaced frame timestamps around currentTime for 5-frame smart burst capture.
 */
export function calculateBurstTimestamps(
  currentTime: number,
  duration: number,
  fps: number,
  count = 5
): number[] {
  const safeDuration = Math.max(0, duration);
  const safeFps = Math.max(1, Math.min(120, fps));
  const frameStep = 1 / safeFps;
  const half = Math.floor(count / 2);

  const results: number[] = [];
  for (let i = -half; i <= half; i++) {
    if (results.length >= count) break;
    const raw = currentTime + i * frameStep;
    const clamped = Math.max(0, Math.min(safeDuration, raw));
    results.push(Number(clamped.toFixed(4)));
  }

  return results;
}

/**
 * Calculate speed / reverse / boomerang plan including honest audio and memory guidance.
 */
export function calculateSpeedPlan(
  durationSeconds: number,
  speed: number,
  mode: SpeedMode,
  sourceFps = 30
): SpeedPlan {
  const safeDuration = Math.max(0.1, durationSeconds);
  const safeSpeed = Math.max(0.25, Math.min(4, speed));
  const cappedFps = Math.max(12, Math.min(60, Math.round(sourceFps)));

  let outputDurationSeconds: number;
  if (mode === 'boomerang') {
    outputDurationSeconds = (safeDuration * 2) / safeSpeed;
  } else {
    outputDurationSeconds = safeDuration / safeSpeed;
  }

  // Keep reverse/boomerang capture FPS reasonable so browser memory stays bounded
  const targetFps = mode === 'speed' ? cappedFps : Math.min(30, cappedFps);
  const estimatedFrames = Math.max(1, Math.round(outputDurationSeconds * targetFps));

  let preserveAudioRecommended = false;
  let audioGuidance = '';

  if (mode === 'reverse') {
    preserveAudioRecommended = false;
    audioGuidance =
      'Audio is muted by default in Reverse mode. Reversing compressed audio tracks in-browser requires full PCM reversal and typically produces unintelligible speech.';
  } else if (mode === 'boomerang') {
    preserveAudioRecommended = false;
    audioGuidance =
      'Audio is muted by default in Boomerang mode so the forward-and-back visual loop plays seamlessly without abrupt audio clicks at the turn point.';
  } else if (safeSpeed !== 1) {
    preserveAudioRecommended = false;
    audioGuidance =
      `Playback speed is ${safeSpeed}x. Resampling audio without pitch distortion varies across browsers; audio is muted by default for clean sync, or you can keep original timing only at 1x.`;
  } else {
    preserveAudioRecommended = true;
    audioGuidance = 'At 1.0x forward speed, the original audio track can be preserved cleanly when AAC encoding is supported.';
  }

  let memoryAdvisory: string | null = null;
  if (mode !== 'speed' && safeDuration > 15) {
    memoryAdvisory =
      `This clip is ${safeDuration.toFixed(1)}s long. Reverse and Boomerang buffer compressed frame snapshots in memory—for best reliability and speed, clips under 15 seconds are recommended.`;
  } else if (estimatedFrames > 900) {
    memoryAdvisory =
      `Output will encode approximately ${estimatedFrames.toLocaleString()} frames. Processing may take a minute on mobile or low-power laptops.`;
  }

  return {
    mode,
    speed: safeSpeed,
    outputDurationSeconds,
    estimatedFrames,
    targetFps,
    preserveAudioRecommended,
    audioGuidance,
    memoryAdvisory,
  };
}

/**
 * Evaluate file size and duration before heavy browser memory operations.
 */
export function getFileSizeAdvisory(bytes: number, durationSeconds?: number): FileSizeAdvisory {
  const mb = bytes / (1024 * 1024);
  if (mb > 500 || (durationSeconds !== undefined && durationSeconds > 600)) {
    return {
      level: 'heavy',
      message:
        'Large file detected (>500 MB or >10 min). Browser tabs have strict RAM limits—frame extraction works smoothly, while full re-encoding may be slow or run out of memory on mobile devices.',
    };
  }
  if (mb > 150 || (durationSeconds !== undefined && durationSeconds > 180)) {
    return {
      level: 'caution',
      message:
        'Medium-large video (>150 MB). Keep this tab active during encoding so your browser does not throttle hardware video encoding.',
    };
  }
  return {
    level: 'ok',
    message: 'Within ideal browser memory bounds for fast local WebCodecs processing.',
  };
}

export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex++;
  }
  return `${value.toFixed(value >= 100 ? 0 : value >= 10 ? 1 : 2)} ${units[unitIndex]}`;
}

export function formatTimecode(seconds: number, fps = 30): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '00:00.00';
  const totalSecs = Math.floor(seconds);
  const mins = Math.floor(totalSecs / 60);
  const secs = totalSecs % 60;
  const frac = seconds - totalSecs;
  const frame = Math.min(Math.max(0, Math.floor(frac * fps)), Math.max(0, Math.round(fps) - 1));
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  const ff = String(frame).padStart(2, '0');
  return `${mm}:${ss}:${ff}`;
}

export function formatBitrate(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return '0 kbps';
  if (bps >= 1_000_000) {
    return `${(bps / 1_000_000).toFixed(2)} Mbps`;
  }
  return `${Math.round(bps / 1000)} kbps`;
}
