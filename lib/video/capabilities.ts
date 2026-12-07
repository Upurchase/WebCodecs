/**
 * Client-side WebCodecs capability detection with honest hardware/software fallback checks.
 */

export interface CodecCapabilityReport {
  hasVideoEncoder: boolean;
  hasVideoDecoder: boolean;
  hasAudioEncoder: boolean;
  hasVideoFrame: boolean;
  h264HardwareSupported: boolean;
  h264SoftwareSupported: boolean;
  aacAudioSupported: boolean;
  recommendedVideoCodec: string | null;
  recommendedAcceleration: HardwareAcceleration;
  summary: string;
}

function getH264ProfilesForResolution(width: number, height: number): string[] {
  const pixels = width * height;
  if (pixels > 2_073_600) {
    // >1080p (e.g., 4K / 1440p): Level 5.1 / 5.2 hardware profiles first
    return [
      'avc1.640033',
      'avc1.4d0033',
      'avc1.420033',
      'avc1.640034',
      'avc1.64002a',
      'avc1.4d002a',
    ];
  }
  if (pixels > 921_600) {
    // >720p up to 1080p: Level 4.0 / 4.2 profiles first
    return [
      'avc1.64002a',
      'avc1.4d002a',
      'avc1.640028',
      'avc1.4d0028',
      'avc1.42E028',
      'avc1.420028',
    ];
  }
  // <=720p (mobile-friendly): try Main/High L3.1 & L4.0/4.2 hardware profiles first
  return [
    'avc1.4d001f',
    'avc1.64001f',
    'avc1.4d002a',
    'avc1.640028',
    'avc1.42E01f',
    'avc1.42001f',
    'avc1.42E01E',
    'avc1.420028',
  ];
}

const DEFAULT_H264_PROBE_PROFILES = [
  'avc1.4d001f',
  'avc1.4d002a',
  'avc1.640028',
  'avc1.42E01f',
  'avc1.42001f',
];

export interface ResolvedVideoEncoderPlan {
  config: VideoEncoderConfig;
  muxerCodec: 'avc' | 'vp9' | 'av1';
}

export interface ResolvedAudioEncoderPlan {
  config: AudioEncoderConfig;
  muxerCodec: 'aac' | 'opus';
}

const encoderSupportCache = new Map<
  string,
  { codec: string; hardwareAcceleration: HardwareAcceleration; muxerCodec: 'avc' | 'vp9' | 'av1' }
>();

/**
 * Find the best supported WebCodecs VideoEncoder config + mp4-muxer codec for any browser/device.
 * Probing priority:
 * 1. H.264 (`avc1.*`) — universal playback across all phones, browsers, and messaging apps.
 * 2. VP9 (`vp09.*`) — supported by browsers lacking proprietary H.264 encoders (muxes cleanly into MP4).
 * 3. AV1 (`av01.*`) — modern royalty-free fallback (muxes cleanly into MP4).
 */
export async function resolveBestVideoEncoderPlan(params: {
  width: number;
  height: number;
  bitrate: number;
  framerate: number;
}): Promise<ResolvedVideoEncoderPlan | null> {
  if (typeof VideoEncoder === 'undefined' || typeof VideoEncoder.isConfigSupported !== 'function') {
    return null;
  }

  const accelerations: HardwareAcceleration[] = [
    'prefer-hardware',
    'no-preference',
    'prefer-software',
  ];

  // Ensure strictly even dimensions
  const width = Math.max(2, Math.round(params.width / 2) * 2);
  const height = Math.max(2, Math.round(params.height / 2) * 2);
  const framerate = Math.max(1, Math.min(60, Math.round(params.framerate)));
  const bitrate = Math.max(80_000, Math.round(params.bitrate));
  const cacheKey = `${width}x${height}@${framerate}`;

  const cached = encoderSupportCache.get(cacheKey);
  if (cached) {
    const fastCandidate: VideoEncoderConfig = {
      codec: cached.codec,
      width,
      height,
      bitrate,
      framerate,
      hardwareAcceleration: cached.hardwareAcceleration,
      ...(cached.muxerCodec === 'avc' ? { avc: { format: 'avc' } } : {}),
    };
    try {
      const support = await VideoEncoder.isConfigSupported(fastCandidate);
      if (support.supported) {
        return {
          config: support.config ?? fastCandidate,
          muxerCodec: cached.muxerCodec,
        };
      }
    } catch {
      encoderSupportCache.delete(cacheKey);
    }
  }

  const avcProfiles = getH264ProfilesForResolution(width, height);
  const codecGroups: Array<{ muxerCodec: 'avc' | 'vp9' | 'av1'; codecs: string[] }> = [
    { muxerCodec: 'avc', codecs: avcProfiles },
    { muxerCodec: 'vp9', codecs: ['vp09.00.41.08', 'vp09.00.31.08', 'vp09.00.10.08'] },
    { muxerCodec: 'av1', codecs: ['av01.0.08M.08', 'av01.0.04M.08'] },
  ];

  for (const group of codecGroups) {
    for (const hardwareAcceleration of accelerations) {
      for (const codec of group.codecs) {
        const candidate: VideoEncoderConfig = {
          codec,
          width,
          height,
          bitrate,
          framerate,
          hardwareAcceleration,
          ...(group.muxerCodec === 'avc' ? { avc: { format: 'avc' } } : {}),
        };
        try {
          const support = await VideoEncoder.isConfigSupported(candidate);
          if (support.supported) {
            encoderSupportCache.set(cacheKey, {
              codec,
              hardwareAcceleration,
              muxerCodec: group.muxerCodec,
            });
            return {
              config: support.config ?? candidate,
              muxerCodec: group.muxerCodec,
            };
          }
        } catch {
          // Ignore unsupported profile and continue probing
        }
      }
    }
  }

  return null;
}

/**
 * Backward-compatible H.264 encoder helper (used by sample clip generator).
 */
export async function resolveVideoEncoderConfig(params: {
  width: number;
  height: number;
  bitrate: number;
  framerate: number;
}): Promise<VideoEncoderConfig | null> {
  const plan = await resolveBestVideoEncoderPlan(params);
  if (!plan || plan.muxerCodec !== 'avc') return null;
  return plan.config;
}

/**
 * Probe AAC (`mp4a.40.2`) then Opus (`opus`) AudioEncoder support cleanly for MP4 muxing.
 */
export async function resolveBestAudioEncoderPlan(params: {
  sampleRate: number;
  numberOfChannels: number;
  bitrate: number;
}): Promise<ResolvedAudioEncoderPlan | null> {
  if (typeof AudioEncoder === 'undefined' || typeof AudioEncoder.isConfigSupported !== 'function') {
    return null;
  }

  const numberOfChannels = Math.min(2, Math.max(1, params.numberOfChannels));
  const bitrate = Math.max(32_000, Math.min(256_000, Math.round(params.bitrate)));

  const aacCandidate: AudioEncoderConfig = {
    codec: 'mp4a.40.2',
    sampleRate: params.sampleRate,
    numberOfChannels,
    bitrate,
  };
  try {
    const aacSupport = await AudioEncoder.isConfigSupported(aacCandidate);
    if (aacSupport.supported) {
      return { config: aacSupport.config ?? aacCandidate, muxerCodec: 'aac' };
    }
  } catch {
    // continue to Opus
  }

  const opusCandidate: AudioEncoderConfig = {
    codec: 'opus',
    sampleRate: 48_000,
    numberOfChannels,
    bitrate,
  };
  try {
    const opusSupport = await AudioEncoder.isConfigSupported(opusCandidate);
    if (opusSupport.supported) {
      return { config: opusSupport.config ?? opusCandidate, muxerCodec: 'opus' };
    }
  } catch {
    // ignore
  }

  return null;
}

/**
 * Probe AAC AudioEncoder support cleanly.
 */
export async function resolveAudioEncoderConfig(params: {
  sampleRate: number;
  numberOfChannels: number;
  bitrate: number;
}): Promise<AudioEncoderConfig | null> {
  const plan = await resolveBestAudioEncoderPlan(params);
  if (!plan || plan.muxerCodec !== 'aac') return null;
  return plan.config;
}

/**
 * Probe overall browser WebCodecs readiness for transparent UI capability display.
 */
export async function probeWebCodecsCapabilities(): Promise<CodecCapabilityReport> {
  const hasVideoEncoder = typeof VideoEncoder !== 'undefined';
  const hasVideoDecoder = typeof VideoDecoder !== 'undefined';
  const hasAudioEncoder = typeof AudioEncoder !== 'undefined';
  const hasVideoFrame = typeof VideoFrame !== 'undefined';

  let h264HardwareSupported = false;
  let h264SoftwareSupported = false;
  let recommendedVideoCodec: string | null = null;
  let recommendedAcceleration: HardwareAcceleration = 'no-preference';

  if (hasVideoEncoder && typeof VideoEncoder.isConfigSupported === 'function') {
    for (const codec of DEFAULT_H264_PROBE_PROFILES) {
      try {
        const hw = await VideoEncoder.isConfigSupported({
          codec,
          width: 1280,
          height: 720,
          bitrate: 2_000_000,
          framerate: 30,
          hardwareAcceleration: 'prefer-hardware',
        });
        if (hw.supported) {
          h264HardwareSupported = true;
          recommendedVideoCodec = codec;
          recommendedAcceleration = 'prefer-hardware';
          break;
        }
      } catch {
        // continue
      }
    }

    if (!h264HardwareSupported) {
      for (const codec of DEFAULT_H264_PROBE_PROFILES) {
        try {
          const sw = await VideoEncoder.isConfigSupported({
            codec,
            width: 1280,
            height: 720,
            bitrate: 2_000_000,
            framerate: 30,
            hardwareAcceleration: 'no-preference',
          });
          if (sw.supported) {
            h264SoftwareSupported = true;
            recommendedVideoCodec = codec;
            recommendedAcceleration = 'no-preference';
            break;
          }
        } catch {
          // continue
        }
      }
    }
  }

  const aacConfig = await resolveAudioEncoderConfig({
    sampleRate: 48000,
    numberOfChannels: 2,
    bitrate: 128_000,
  });
  const aacAudioSupported = aacConfig !== null;

  let summary = '';
  if (h264HardwareSupported) {
    summary = aacAudioSupported
      ? 'WebCodecs H.264 hardware encoding and AAC audio encoding are supported in this browser.'
      : 'WebCodecs H.264 hardware encoding is supported. AAC audio encoding is unavailable in this browser (exports will be clean video-only MP4).';
  } else if (h264SoftwareSupported) {
    summary =
      'WebCodecs H.264 encoding is supported via software/default acceleration. Encoding works locally and may run slightly slower on 4K clips.';
  } else {
    summary =
      'WebCodecs H.264 VideoEncoder is unavailable in this browser. Frame extraction and container inspection work fully; video exports will fall back to browser MediaRecorder where supported.';
  }

  return {
    hasVideoEncoder,
    hasVideoDecoder,
    hasAudioEncoder,
    hasVideoFrame,
    h264HardwareSupported,
    h264SoftwareSupported,
    aacAudioSupported,
    recommendedVideoCodec,
    recommendedAcceleration,
    summary,
  };
}

/**
 * Probe WebCodecs VideoDecoder support for a demuxed MP4 track.
 * Prioritizes `prefer-hardware` across exact and fallback codec strings (including HEVC/hev1/hvc1 variants),
 * then falls back to `no-preference`, and omits `description` only if the driver rejects raw box bytes.
 */
export async function resolveVideoDecoderConfig(params: {
  codec: string;
  codedWidth: number;
  codedHeight: number;
  description?: Uint8Array;
  preferSoftware?: boolean;
}): Promise<VideoDecoderConfig | null> {
  if (typeof VideoDecoder === 'undefined' || typeof VideoDecoder.isConfigSupported !== 'function') {
    return null;
  }

  const codecCandidates: string[] = [params.codec];
  if (params.codec.startsWith('hvc1') || params.codec.startsWith('hev1')) {
    for (const alt of [
      'hev1.1.6.L120.90',
      'hvc1.1.6.L120.90',
      'hev1.1.6.L150.90',
      'hvc1.1.6.L150.90',
      'hvc1.2.4.L120.B0',
      'hev1.2.4.L120.B0',
      'hvc1.2.4.L150.B0',
      'hev1.2.4.L150.B0',
      'hvc1.2.4.L153.B0',
      'hev1.2.4.L153.B0',
    ]) {
      if (!codecCandidates.includes(alt)) codecCandidates.push(alt);
    }
  } else if (params.codec.startsWith('avc1') || params.codec.startsWith('avc3')) {
    for (const alt of [
      'avc1.640028',
      'avc1.640033',
      'avc1.4d002a',
      'avc1.4d001f',
      'avc1.42E01E',
    ]) {
      if (!codecCandidates.includes(alt)) codecCandidates.push(alt);
    }
  } else if (params.codec.startsWith('vp09')) {
    for (const alt of ['vp09.00.31.08', 'vp09.00.10.08', 'vp09.00.41.08']) {
      if (!codecCandidates.includes(alt)) codecCandidates.push(alt);
    }
  } else if (params.codec.startsWith('av01')) {
    for (const alt of ['av01.0.04M.08', 'av01.0.08M.08']) {
      if (!codecCandidates.includes(alt)) codecCandidates.push(alt);
    }
  }

  const accelerations: HardwareAcceleration[] = params.preferSoftware
    ? ['prefer-software', 'no-preference']
    : ['prefer-hardware', 'no-preference', 'prefer-software'];
  const descVariants: Array<Uint8Array | undefined> = params.description
    ? [params.description, undefined]
    : [undefined];

  for (const hardwareAcceleration of accelerations) {
    for (const codec of codecCandidates) {
      for (const description of descVariants) {
        const candidate: VideoDecoderConfig = {
          codec,
          codedWidth: params.codedWidth,
          codedHeight: params.codedHeight,
          hardwareAcceleration,
          ...(description ? { description } : {}),
        };
        try {
          const res = await VideoDecoder.isConfigSupported(candidate);
          if (res.supported) {
            return res.config ?? candidate;
          }
        } catch {
          // Continue trying fallback variants
        }
      }
    }
  }

  return null;
}

/**
 * Inspect container header bytes and HTMLMediaError code to return an accurate,
 * helpful error explanation instead of a generic failure message.
 */
export async function diagnoseVideoDecodeFailure(
  file: File,
  mediaError?: MediaError | null
): Promise<string> {
  let codecHintText = '';
  let containerFormat = 'Unknown';
  let isHevc = false;
  let isFragmented = false;

  try {
    const { inspectContainerBuffer } = await import('./container-inspector');
    const slice = file.size <= 16 * 1024 * 1024 ? file : file.slice(0, 4 * 1024 * 1024);
    const buf = await slice.arrayBuffer();
    const report = inspectContainerBuffer(buf, file.name);
    containerFormat = report.format;
    if (report.codecHints.length > 0) {
      codecHintText = `Detected tracks: ${report.codecHints.join(', ')}. `;
    }
    isHevc = report.codecHints.some((c) => c.includes('HEVC') || c.includes('H.265'));
    isFragmented = report.isFragmented;
  } catch {
    // ignore header inspection failures
  }

  if (
    containerFormat === 'AVI (RIFF)' ||
    containerFormat === 'Flash Video (FLV)' ||
    containerFormat === 'MPEG-TS / PS'
  ) {
    return (
      `${codecHintText}Detected a ${containerFormat} container, which is not natively decodable inside standard browser WebCodecs pipelines. ` +
      'Remux or convert it to MP4 (H.264/VP9/AV1) or WebM/MKV to edit locally in your browser.'
    );
  }

  if (isHevc) {
    return (
      `${codecHintText}This clip uses H.265 (HEVC), which is only playable in browsers with hardware HEVC support on this device. ` +
      'Switch your camera format to H.264 ("Most Compatible") or convert to H.264/VP9 MP4 before editing.'
    );
  }

  if (mediaError?.code === 3) {
    return (
      `${codecHintText}The browser hardware decoder failed mid-stream (MEDIA_ERR_DECODE). ` +
      'On mobile devices this often happens with 4K/10-bit camera clips or busy hardware decoders—try closing other video tabs or lowering processing resolution.'
    );
  }

  if (mediaError?.code === 4) {
    return (
      `${codecHintText}This browser could not open the video format or codec (MEDIA_ERR_SRC_NOT_SUPPORTED). ` +
      (isFragmented
        ? 'The MP4 is fragmented; try the Unseekable Video Fixer first or re-save as standard H.264 MP4.'
        : 'Confirm the clip uses standard 8-bit H.264, VP8, VP9, or AV1 video in MP4, MOV, WebM, or MKV.')
    );
  }

  return (
    `${codecHintText}Browser could not decode this video file. ` +
    'On camera recordings, check if the clip uses 10-bit HDR/HEVC or try closing background video tabs to free hardware decoder memory.'
  );
}

