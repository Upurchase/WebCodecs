import { demuxMp4VideoTrack, DemuxedMp4VideoTrack, DemuxedSample } from './mp4-demuxer';
import { demuxEbmlVideoTrack } from './ebml-demuxer';
import { resolveVideoDecoderConfig } from './capabilities';
import {
  analyzeDemuxedTrackGop,
  CodecMatrixTarget,
  DEVICE_CODEC_MATRIX_TARGETS,
  formatPacketHexPreview,
  getDecodeSliceForSample,
  TrackGopAnalysis,
} from './gop-analyzer';

export interface XRayDemuxResult {
  track: DemuxedMp4VideoTrack;
  analysis: TrackGopAnalysis;
  containerLabel: 'ISO BMFF (MP4 / MOV)' | 'EBML (WebM / MKV)';
}

export interface DecodedSampleInspectionResult {
  decoded: boolean;
  reason?: string;
  targetSample: DemuxedSample;
  keyframeIndex: number;
  packetsDecoded: number;
  decodeLatencyMs: number | null;
  decoderAcceleration: string | null;
  hexPreview: string;
  nalSummary: string;
}

export interface CodecMatrixRow {
  target: CodecMatrixTarget;
  decodeHardware: boolean;
  decodeSoftware: boolean;
  encodeHardware: boolean;
  encodeSoftware: boolean;
}

export async function demuxVideoForXRay(file: File): Promise<XRayDemuxResult> {
  if (file.size > 300 * 1024 * 1024) {
    throw new Error(
      'File exceeds 300 MB browser X-Ray RAM limit. Inspect clips under 300 MB for safe in-memory packet demuxing.'
    );
  }

  const head = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  const isEbml =
    head.length >= 4 &&
    head[0] === 0x1a &&
    head[1] === 0x45 &&
    head[2] === 0xdf &&
    head[3] === 0xa3;

  const buffer = await file.arrayBuffer();
  const track = isEbml ? demuxEbmlVideoTrack(buffer) : demuxMp4VideoTrack(buffer);

  if (!track || track.samples.length === 0) {
    const fallbackTrack = isEbml ? demuxMp4VideoTrack(buffer) : demuxEbmlVideoTrack(buffer);
    if (!fallbackTrack || fallbackTrack.samples.length === 0) {
      throw new Error(
        'Could not parse video frame packet index from this container. Supported containers for packet X-Ray are MP4, MOV, M4V, WebM, and MKV.'
      );
    }
    return {
      track: fallbackTrack,
      analysis: analyzeDemuxedTrackGop(fallbackTrack),
      containerLabel: isEbml ? 'ISO BMFF (MP4 / MOV)' : 'EBML (WebM / MKV)',
    };
  }

  return {
    track,
    analysis: analyzeDemuxedTrackGop(track),
    containerLabel: isEbml ? 'EBML (WebM / MKV)' : 'ISO BMFF (MP4 / MOV)',
  };
}

export async function decodeExactSampleViaWebCodecs(params: {
  file: File;
  track: DemuxedMp4VideoTrack;
  targetIndex: number;
  canvas: HTMLCanvasElement;
  signal?: AbortSignal;
}): Promise<DecodedSampleInspectionResult> {
  const { file, track, targetIndex, canvas, signal } = params;
  const plan = getDecodeSliceForSample(track.samples, targetIndex);
  if (!plan) {
    throw new Error('No video packets available to inspect.');
  }

  const targetSample = track.samples[plan.targetIndex];
  const headerSlice = new Uint8Array(
    await file
      .slice(targetSample.offset, targetSample.offset + Math.min(32, targetSample.size))
      .arrayBuffer()
  );
  const { hex: hexPreview, nalSummary } = formatPacketHexPreview(headerSlice, track.codecFamily);

  if (typeof VideoDecoder === 'undefined' || typeof EncodedVideoChunk === 'undefined') {
    return {
      decoded: false,
      reason: 'WebCodecs VideoDecoder API is not available in this browser.',
      targetSample,
      keyframeIndex: plan.keyframeIndex,
      packetsDecoded: 0,
      decodeLatencyMs: null,
      decoderAcceleration: null,
      hexPreview,
      nalSummary,
    };
  }

  const decoderConfig = await resolveVideoDecoderConfig({
    codec: track.codec,
    codedWidth: track.codedWidth,
    codedHeight: track.codedHeight,
    description: track.description,
  });

  if (!decoderConfig) {
    return {
      decoded: false,
      reason: `Browser VideoDecoder reported codec "${track.codec}" as unsupported on this device.`,
      targetSample,
      keyframeIndex: plan.keyframeIndex,
      packetsDecoded: 0,
      decodeLatencyMs: null,
      decoderAcceleration: null,
      hexPreview,
      nalSummary,
    };
  }

  const targetTimestamp = targetSample.timestampUs;
  let rendered = false;
  let decodeError: Error | null = null;
  let matchedFrame: VideoFrame | null = null;
  let lastDecodedFrame: VideoFrame | null = null;

  const t0 = performance.now();

  const decoder = new VideoDecoder({
    output: (frame) => {
      if (Math.abs(frame.timestamp - targetTimestamp) <= 1000) {
        if (matchedFrame) matchedFrame.close();
        matchedFrame = frame;
        return;
      }
      if (lastDecodedFrame) lastDecodedFrame.close();
      lastDecodedFrame = frame;
    },
    error: (err) => {
      decodeError = err instanceof Error ? err : new Error(String(err));
    },
  });

  try {
    decoder.configure(decoderConfig);

    for (let i = plan.sliceStart; i <= plan.sliceEnd; i++) {
      if (signal?.aborted) {
        throw new DOMException('Cancelled', 'AbortError');
      }
      if (decodeError) break;

      const sample = track.samples[i];
      const data = await file.slice(sample.offset, sample.offset + sample.size).arrayBuffer();
      const chunk = new EncodedVideoChunk({
        type: sample.isKeyFrame || i === plan.sliceStart ? 'key' : 'delta',
        timestamp: sample.timestampUs,
        duration: Math.max(1, sample.durationUs),
        data,
      });
      decoder.decode(chunk);
    }

    if (!decodeError && !signal?.aborted) {
      await decoder.flush();
    }

    const frameToDraw = matchedFrame ?? lastDecodedFrame;
    if (frameToDraw && !signal?.aborted) {
      drawRotatedFrameToCanvas(frameToDraw, canvas, track.rotationDegrees);
      rendered = true;
    }
  } finally {
    try {
      if (matchedFrame) (matchedFrame as VideoFrame).close();
      if (lastDecodedFrame && lastDecodedFrame !== matchedFrame) {
        (lastDecodedFrame as VideoFrame).close();
      }
    } catch {
      // ignore close errors
    }
    try {
      if (decoder.state !== 'closed') decoder.close();
    } catch {
      // ignore close errors
    }
  }

  const latency = Math.round((performance.now() - t0) * 10) / 10;

  if (decodeError) {
    return {
      decoded: false,
      reason: (decodeError as Error).message,
      targetSample,
      keyframeIndex: plan.keyframeIndex,
      packetsDecoded: plan.packetsToDecode,
      decodeLatencyMs: latency,
      decoderAcceleration: decoderConfig.hardwareAcceleration ?? 'no-preference',
      hexPreview,
      nalSummary,
    };
  }

  return {
    decoded: rendered,
    reason: rendered ? undefined : 'Decoder produced no output frame for this timestamp.',
    targetSample,
    keyframeIndex: plan.keyframeIndex,
    packetsDecoded: plan.packetsToDecode,
    decodeLatencyMs: latency,
    decoderAcceleration: decoderConfig.hardwareAcceleration ?? 'no-preference',
    hexPreview,
    nalSummary,
  };
}

function drawRotatedFrameToCanvas(
  frame: VideoFrame,
  canvas: HTMLCanvasElement,
  rotation: 0 | 90 | 180 | 270
) {
  const fw = frame.displayWidth || frame.codedWidth;
  const fh = frame.displayHeight || frame.codedHeight;
  const rotated = rotation === 90 || rotation === 270;
  const outW = rotated ? fh : fw;
  const outH = rotated ? fw : fh;

  if (canvas.width !== outW) canvas.width = outW;
  if (canvas.height !== outH) canvas.height = outH;

  const ctx = canvas.getContext('2d');
  if (!ctx) return;

  ctx.save();
  ctx.clearRect(0, 0, outW, outH);
  if (rotation === 90) {
    ctx.translate(outW, 0);
    ctx.rotate(Math.PI / 2);
  } else if (rotation === 180) {
    ctx.translate(outW, outH);
    ctx.rotate(Math.PI);
  } else if (rotation === 270) {
    ctx.translate(0, outH);
    ctx.rotate(-Math.PI / 2);
  }
  ctx.drawImage(frame, 0, 0, fw, fh);
  ctx.restore();
}

export async function probeFullDeviceCodecMatrix(): Promise<CodecMatrixRow[]> {
  const hasDecoder =
    typeof VideoDecoder !== 'undefined' && typeof VideoDecoder.isConfigSupported === 'function';
  const hasEncoder =
    typeof VideoEncoder !== 'undefined' && typeof VideoEncoder.isConfigSupported === 'function';

  const checkDecoder = async (
    t: CodecMatrixTarget,
    hardwareAcceleration: HardwareAcceleration
  ): Promise<boolean> => {
    if (!hasDecoder) return false;
    try {
      const res = await VideoDecoder.isConfigSupported({
        codec: t.codec,
        codedWidth: t.width,
        codedHeight: t.height,
        hardwareAcceleration,
      });
      return res.supported === true;
    } catch {
      return false;
    }
  };

  const checkEncoder = async (
    t: CodecMatrixTarget,
    hardwareAcceleration: HardwareAcceleration
  ): Promise<boolean> => {
    if (!hasEncoder) return false;
    try {
      const res = await VideoEncoder.isConfigSupported({
        codec: t.codec,
        width: t.width,
        height: t.height,
        bitrate: t.bitrate,
        framerate: t.framerate,
        hardwareAcceleration,
        ...(t.avcFormat ? { avc: { format: t.avcFormat } } : {}),
      });
      return res.supported === true;
    } catch {
      return false;
    }
  };

  return await Promise.all(
    DEVICE_CODEC_MATRIX_TARGETS.map(async (target) => {
      const [decodeHardware, decodeSoftware, encodeHardware, encodeSoftware] = await Promise.all([
        checkDecoder(target, 'prefer-hardware'),
        checkDecoder(target, 'prefer-software'),
        checkEncoder(target, 'prefer-hardware'),
        checkEncoder(target, 'prefer-software'),
      ]);
      return {
        target,
        decodeHardware,
        decodeSoftware,
        encodeHardware,
        encodeSoftware,
      };
    })
  );
}
