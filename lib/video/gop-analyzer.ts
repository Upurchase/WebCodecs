import type { DemuxedMp4VideoTrack, DemuxedSample } from './mp4-demuxer';

export interface GopSegment {
  gopIndex: number;
  startSampleIndex: number;
  endSampleIndex: number;
  frameCount: number;
  startTimeSec: number;
  durationSec: number;
  totalBytes: number;
  keyframeBytes: number;
  deltaBytes: number;
  avgBitrateBps: number;
}

export interface TrackGopAnalysis {
  totalFrames: number;
  keyframeCount: number;
  deltaFrameCount: number;
  keyframePercent: number;
  keyframeIndices: number[];
  gops: GopSegment[];
  avgGopFrames: number;
  maxGopFrames: number;
  maxGopDurationSec: number;
  totalPayloadBytes: number;
  avgBitrateBps: number;
  peakGopBitrateBps: number;
  maxPacketBytes: number;
  minPacketBytes: number;
  avgFrameBytes: number;
  avgKeyframeBytes: number;
  avgDeltaBytes: number;
  estimatedFps: number;
  seekEfficiencyNote: string;
}

export interface DecodeSlicePlan {
  targetIndex: number;
  keyframeIndex: number;
  sliceStart: number;
  sliceEnd: number;
  packetsToDecode: number;
}

export interface CodecMatrixTarget {
  id: string;
  family: string;
  profileLabel: string;
  resolutionLabel: string;
  codec: string;
  width: number;
  height: number;
  bitrate: number;
  framerate: number;
  avcFormat?: 'avc';
}

export const DEVICE_CODEC_MATRIX_TARGETS: CodecMatrixTarget[] = [
  {
    id: 'avc-high-1080',
    family: 'H.264 / AVC',
    profileLabel: 'High L4.0',
    resolutionLabel: '1080p @ 30fps',
    codec: 'avc1.640028',
    width: 1920,
    height: 1080,
    bitrate: 5_000_000,
    framerate: 30,
    avcFormat: 'avc',
  },
  {
    id: 'avc-high-4k',
    family: 'H.264 / AVC',
    profileLabel: 'High L5.1',
    resolutionLabel: '4K UHD @ 30fps',
    codec: 'avc1.640033',
    width: 3840,
    height: 2160,
    bitrate: 18_000_000,
    framerate: 30,
    avcFormat: 'avc',
  },
  {
    id: 'hevc-main-1080',
    family: 'H.265 / HEVC',
    profileLabel: 'Main L4.0',
    resolutionLabel: '1080p @ 30fps',
    codec: 'hvc1.1.6.L120.90',
    width: 1920,
    height: 1080,
    bitrate: 4_000_000,
    framerate: 30,
  },
  {
    id: 'hevc-main10-4k',
    family: 'H.265 / HEVC',
    profileLabel: 'Main 10-bit',
    resolutionLabel: '4K HDR @ 30fps',
    codec: 'hvc1.2.4.L150.B0',
    width: 3840,
    height: 2160,
    bitrate: 16_000_000,
    framerate: 30,
  },
  {
    id: 'vp8-720',
    family: 'VP8',
    profileLabel: 'Standard',
    resolutionLabel: '720p @ 30fps',
    codec: 'vp8',
    width: 1280,
    height: 720,
    bitrate: 2_500_000,
    framerate: 30,
  },
  {
    id: 'vp9-p0-1080',
    family: 'VP9',
    profileLabel: 'Profile 0 (8-bit)',
    resolutionLabel: '1080p @ 30fps',
    codec: 'vp09.00.41.08',
    width: 1920,
    height: 1080,
    bitrate: 4_000_000,
    framerate: 30,
  },
  {
    id: 'av1-main-1080',
    family: 'AV1',
    profileLabel: 'Main L4.0 (8-bit)',
    resolutionLabel: '1080p @ 30fps',
    codec: 'av01.0.08M.08',
    width: 1920,
    height: 1080,
    bitrate: 3_000_000,
    framerate: 30,
  },
  {
    id: 'av1-main-4k',
    family: 'AV1',
    profileLabel: 'Main L5.0 (8-bit)',
    resolutionLabel: '4K UHD @ 30fps',
    codec: 'av01.0.12M.08',
    width: 3840,
    height: 2160,
    bitrate: 12_000_000,
    framerate: 30,
  },
];

export function analyzeDemuxedTrackGop(track: DemuxedMp4VideoTrack): TrackGopAnalysis {
  const samples = track.samples;
  const totalFrames = samples.length;

  if (totalFrames === 0) {
    return {
      totalFrames: 0,
      keyframeCount: 0,
      deltaFrameCount: 0,
      keyframePercent: 0,
      keyframeIndices: [],
      gops: [],
      avgGopFrames: 0,
      maxGopFrames: 0,
      maxGopDurationSec: 0,
      totalPayloadBytes: 0,
      avgBitrateBps: 0,
      peakGopBitrateBps: 0,
      maxPacketBytes: 0,
      minPacketBytes: 0,
      avgFrameBytes: 0,
      avgKeyframeBytes: 0,
      avgDeltaBytes: 0,
      estimatedFps: 30,
      seekEfficiencyNote: 'No video packets found in container.',
    };
  }

  const keyframeIndices: number[] = [];
  let totalPayloadBytes = 0;
  let maxPacketBytes = 0;
  let minPacketBytes = Number.POSITIVE_INFINITY;
  let keyBytesSum = 0;
  let deltaBytesSum = 0;
  let deltaCount = 0;

  for (let i = 0; i < totalFrames; i++) {
    const s = samples[i];
    totalPayloadBytes += s.size;
    if (s.size > maxPacketBytes) maxPacketBytes = s.size;
    if (s.size < minPacketBytes) minPacketBytes = s.size;
    if (s.isKeyFrame) {
      keyframeIndices.push(i);
      keyBytesSum += s.size;
    } else {
      deltaCount++;
      deltaBytesSum += s.size;
    }
  }

  if (minPacketBytes === Number.POSITIVE_INFINITY) minPacketBytes = 0;

  // Build GOP segments anchored at keyframes (if frame 0 isn't marked keyframe, start first segment at 0)
  const gops: GopSegment[] = [];
  let segStart = 0;

  for (let i = 1; i < totalFrames; i++) {
    if (samples[i].isKeyFrame) {
      gops.push(buildGopSegment(gops.length, samples, segStart, i - 1));
      segStart = i;
    }
  }
  gops.push(buildGopSegment(gops.length, samples, segStart, totalFrames - 1));

  let maxGopFrames = 0;
  let maxGopDurationSec = 0;
  let peakGopBitrateBps = 0;

  for (const g of gops) {
    if (g.frameCount > maxGopFrames) maxGopFrames = g.frameCount;
    if (g.durationSec > maxGopDurationSec) maxGopDurationSec = g.durationSec;
    if (g.avgBitrateBps > peakGopBitrateBps) peakGopBitrateBps = g.avgBitrateBps;
  }

  const durationSec =
    track.durationSeconds > 0
      ? track.durationSeconds
      : Math.max(
          0.033,
          (samples[totalFrames - 1].timestampUs +
            Math.max(1_000, samples[totalFrames - 1].durationUs) -
            samples[0].timestampUs) /
            1_000_000
        );

  const estimatedFps = Math.max(1, Math.round((totalFrames / durationSec) * 100) / 100);
  const avgBitrateBps = Math.round((totalPayloadBytes * 8) / durationSec);
  const avgGopFrames = gops.length > 0 ? Math.round((totalFrames / gops.length) * 10) / 10 : totalFrames;
  const keyframeCount = keyframeIndices.length;

  let seekEfficiencyNote = '';
  if (maxGopDurationSec <= 1.5) {
    seekEfficiencyNote =
      'Tight keyframe cadence (<= 1.5s GOP). Random timeline scrubbing and WebCodecs frame stepping respond very quickly.';
  } else if (maxGopDurationSec <= 3.5) {
    seekEfficiencyNote =
      'Balanced streaming GOP cadence (1.5s–3.5s). Smooth scrubbing across modern browsers and editors.';
  } else {
    seekEfficiencyNote = `Long GOP gap detected (up to ${maxGopDurationSec.toFixed(1)}s / ${maxGopFrames} frames between keyframes). Exporting a 1s-Keyframe MP4 improves scrubbing speed.`;
  }

  return {
    totalFrames,
    keyframeCount,
    deltaFrameCount: deltaCount,
    keyframePercent: Math.round((keyframeCount / totalFrames) * 1000) / 10,
    keyframeIndices,
    gops,
    avgGopFrames,
    maxGopFrames,
    maxGopDurationSec: Math.round(maxGopDurationSec * 100) / 100,
    totalPayloadBytes,
    avgBitrateBps,
    peakGopBitrateBps,
    maxPacketBytes,
    minPacketBytes,
    avgFrameBytes: Math.round(totalPayloadBytes / totalFrames),
    avgKeyframeBytes: keyframeCount > 0 ? Math.round(keyBytesSum / keyframeCount) : 0,
    avgDeltaBytes: deltaCount > 0 ? Math.round(deltaBytesSum / deltaCount) : 0,
    estimatedFps,
    seekEfficiencyNote,
  };
}

function buildGopSegment(
  gopIndex: number,
  samples: DemuxedSample[],
  startIdx: number,
  endIdx: number
): GopSegment {
  let totalBytes = 0;
  for (let i = startIdx; i <= endIdx; i++) {
    totalBytes += samples[i].size;
  }
  const keyframeBytes = samples[startIdx].isKeyFrame ? samples[startIdx].size : 0;
  const deltaBytes = totalBytes - keyframeBytes;
  const startUs = samples[startIdx].timestampUs;
  const endUs =
    samples[endIdx].timestampUs + Math.max(16_667, samples[endIdx].durationUs || 33_333);
  const durationSec = Math.max(0.016, (endUs - startUs) / 1_000_000);

  return {
    gopIndex,
    startSampleIndex: startIdx,
    endSampleIndex: endIdx,
    frameCount: endIdx - startIdx + 1,
    startTimeSec: startUs / 1_000_000,
    durationSec,
    totalBytes,
    keyframeBytes,
    deltaBytes,
    avgBitrateBps: Math.round((totalBytes * 8) / durationSec),
  };
}

export function getDecodeSliceForSample(
  samples: DemuxedSample[],
  targetIndex: number
): DecodeSlicePlan | null {
  if (samples.length === 0) return null;
  const clampedTarget = Math.max(0, Math.min(samples.length - 1, Math.floor(targetIndex)));

  let keyframeIndex = 0;
  for (let i = clampedTarget; i >= 0; i--) {
    if (samples[i].isKeyFrame) {
      keyframeIndex = i;
      break;
    }
  }

  return {
    targetIndex: clampedTarget,
    keyframeIndex,
    sliceStart: keyframeIndex,
    sliceEnd: clampedTarget,
    packetsToDecode: clampedTarget - keyframeIndex + 1,
  };
}

export function formatPacketHexPreview(
  bytes: Uint8Array,
  codecFamily: DemuxedMp4VideoTrack['codecFamily'],
  maxBytes = 20
): { hex: string; nalSummary: string } {
  const count = Math.min(bytes.length, maxBytes);
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    parts.push(bytes[i].toString(16).padStart(2, '0').toUpperCase());
  }
  const hex = count < bytes.length ? `${parts.join(' ')} ...` : parts.join(' ');

  let nalSummary = 'Encoded bitstream packet';
  if (codecFamily === 'avc' && bytes.length >= 5) {
    const nalHeader = bytes[4];
    const nalType = nalHeader & 0x1f;
    const refIdc = (nalHeader >> 5) & 0x03;
    const typeMap: Record<number, string> = {
      1: 'Non-IDR Slice (Delta P/B)',
      5: 'IDR Picture Slice (Keyframe)',
      6: 'SEI Supplemental Metadata',
      7: 'SPS Sequence Parameter Set',
      8: 'PPS Picture Parameter Set',
      9: 'Access Unit Delimiter',
    };
    nalSummary = `AVC NAL Type ${nalType} (${typeMap[nalType] || 'Coded Unit'}, nal_ref_idc=${refIdc})`;
  } else if (codecFamily === 'hevc' && bytes.length >= 5) {
    const nalType = (bytes[4] >> 1) & 0x3f;
    const isIdr = nalType === 19 || nalType === 20 || nalType === 21;
    nalSummary = `HEVC NAL Type ${nalType} (${isIdr ? 'IRAP Keyframe' : 'VCL / Coded Slice'})`;
  } else if (codecFamily === 'vp9') {
    nalSummary = 'VP9 superframe / compressed frame chunk';
  } else if (codecFamily === 'vp8') {
    const isKey = bytes.length > 0 && (bytes[0] & 0x01) === 0;
    nalSummary = isKey ? 'VP8 Intra Keyframe' : 'VP8 Interframe';
  } else if (codecFamily === 'av1') {
    nalSummary = 'AV1 Open Bitstream Unit (OBU) temporal unit';
  }

  return { hex, nalSummary };
}
