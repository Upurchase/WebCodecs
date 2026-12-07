/**
 * Synthesizes a clean, deterministic 2.5-second 1280x720 30fps test clip directly in the browser
 * so users can test every FrameFlow Studio utility immediately without uploading private footage.
 *
 * Optionally embeds a synthetic ISO BMFF `udta` + `©xyz` GPS atom (when testing the Metadata Scrubber)
 * or outputs an unindexed WebM clip (when testing the Unseekable Video Fixer).
 */

import { resolveVideoEncoderConfig } from './capabilities';

export interface SampleClipOptions {
  /** Embed synthetic GPS/device MP4 metadata atoms for verifying Metadata Scrubber */
  withDemoMetadata?: boolean;
  /** Width & height (default 1280x720) */
  width?: number;
  height?: number;
  durationSeconds?: number;
}

function drawTestFrame(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  frameIdx: number,
  totalFrames: number,
  fps: number
) {
  const progress = frameIdx / Math.max(1, totalFrames - 1);
  const seconds = frameIdx / fps;

  // Clean Swiss technical studio backdrop
  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, width, height);

  // Subtle architectural reference grid
  ctx.strokeStyle = 'rgba(255, 255, 255, 0.08)';
  ctx.lineWidth = 1;
  const gridStep = 80;
  for (let x = gridStep; x < width; x += gridStep) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x, height);
    ctx.stroke();
  }
  for (let y = gridStep; y < height; y += gridStep) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(width, y);
    ctx.stroke();
  }

  // Rule-of-thirds crop guide box
  ctx.strokeStyle = 'rgba(37, 99, 235, 0.5)';
  ctx.lineWidth = 2;
  ctx.strokeRect(width * 0.28, height * 0.12, width * 0.44, height * 0.76);

  // Reference color calibration bar strip
  const swatchColors = ['#FFFFFF', '#E5E7EB', '#2563EB', '#16A34A', '#D97706', '#DC2626'];
  const swatchW = 54;
  const startX = 64;
  swatchColors.forEach((hex, idx) => {
    ctx.fillStyle = hex;
    ctx.fillRect(startX + idx * (swatchW + 8), 54, swatchW, 18);
  });

  // Animated precision motion pendulum / orb across center
  const trackLeft = 180;
  const trackRight = width - 180;
  const orbX = trackLeft + (trackRight - trackLeft) * (0.5 - 0.5 * Math.cos(progress * Math.PI * 2));
  const orbY = height * 0.5 + Math.sin(progress * Math.PI * 4) * 52;

  ctx.strokeStyle = 'rgba(255,255,255,0.22)';
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(trackLeft, height * 0.5);
  ctx.lineTo(trackRight, height * 0.5);
  ctx.stroke();

  // Moving motion marker
  ctx.fillStyle = '#2563EB';
  ctx.beginPath();
  ctx.arc(orbX, orbY, 44, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = '#FFFFFF';
  ctx.beginPath();
  ctx.arc(orbX, orbY, 14, 0, Math.PI * 2);
  ctx.fill();

  // Crisp frame & timecode typography (verifies exact frame stepping & reverse!)
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '600 44px ui-monospace, SFMono-Regular, Menlo, monospace';
  const tc = `${seconds.toFixed(2)}s  ·  FRAME ${String(frameIdx + 1).padStart(3, '0')}/${totalFrames}`;
  ctx.fillText(tc, 64, height - 110);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 22px system-ui, -apple-system, sans-serif';
  ctx.fillText('FrameFlow Studio · Local Calibration Clip (1280×720 · 30 fps)', 64, height - 64);

  // Progress bar along bottom edge
  ctx.fillStyle = 'rgba(255,255,255,0.14)';
  ctx.fillRect(64, height - 34, width - 128, 6);
  ctx.fillStyle = '#2563EB';
  ctx.fillRect(64, height - 34, (width - 128) * progress, 6);
}

/**
 * Append a valid top-level ISO BMFF `udta` box containing a synthetic `©xyz` GPS atom
 * and `©too` encoder tag so users can test real binary GPS inspection & verified scrubbing.
 */
function appendSyntheticMetadataAtoms(mp4Bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();

  // ©xyz box payload: "+37.7749-122.4194/"
  const gpsText = enc.encode('+37.7749-122.4194/');
  const xyzBox = new Uint8Array(8 + gpsText.length);
  const xyzView = new DataView(xyzBox.buffer);
  xyzView.setUint32(0, xyzBox.length, false);
  xyzBox[4] = 0xa9; // ©
  xyzBox[5] = 0x78; // x
  xyzBox[6] = 0x79; // y
  xyzBox[7] = 0x7a; // z
  xyzBox.set(gpsText, 8);

  // ©mod box payload: "Demo Camera 4K"
  const modText = enc.encode('Demo Camera 4K');
  const modBox = new Uint8Array(8 + modText.length);
  const modView = new DataView(modBox.buffer);
  modView.setUint32(0, modBox.length, false);
  modBox[4] = 0xa9;
  modBox[5] = 0x6d; // m
  modBox[6] = 0x6f; // o
  modBox[7] = 0x64; // d
  modBox.set(modText, 8);

  // ©too box payload: "SampleRecorder 1.0"
  const tooText = enc.encode('SampleRecorder 1.0');
  const tooBox = new Uint8Array(8 + tooText.length);
  const tooView = new DataView(tooBox.buffer);
  tooView.setUint32(0, tooBox.length, false);
  tooBox[4] = 0xa9;
  tooBox[5] = 0x74; // t
  tooBox[6] = 0x6f; // o
  tooBox[7] = 0x6f; // o
  tooBox.set(tooText, 8);

  // Wrap inside top-level `udta` box
  const udtaSize = 8 + xyzBox.length + modBox.length + tooBox.length;
  const udtaBox = new Uint8Array(udtaSize);
  const udtaView = new DataView(udtaBox.buffer);
  udtaView.setUint32(0, udtaSize, false);
  udtaBox[4] = 0x75; // u
  udtaBox[5] = 0x64; // d
  udtaBox[6] = 0x74; // t
  udtaBox[7] = 0x61; // a
  let cursor = 8;
  udtaBox.set(xyzBox, cursor);
  cursor += xyzBox.length;
  udtaBox.set(modBox, cursor);
  cursor += modBox.length;
  udtaBox.set(tooBox, cursor);

  const combined = new Uint8Array(mp4Bytes.length + udtaBox.length);
  combined.set(mp4Bytes, 0);
  combined.set(udtaBox, mp4Bytes.length);
  return combined;
}

export async function generateSampleVideoFile(options: SampleClipOptions = {}): Promise<File> {
  const width = options.width ?? 1280;
  const height = options.height ?? 720;
  const fps = 30;
  const durationSeconds = options.durationSeconds ?? 2.5;
  const totalFrames = Math.round(durationSeconds * fps);

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) {
    throw new Error('Unable to initialize canvas for sample clip generation.');
  }

  const encoderConfig = await resolveVideoEncoderConfig({
    width,
    height,
    bitrate: 2_800_000,
    framerate: fps,
  });

  if (encoderConfig) {
    const { Muxer, ArrayBufferTarget } = await import('mp4-muxer');
    const target = new ArrayBufferTarget();
    const muxer = new Muxer({
      target,
      video: {
        codec: 'avc',
        width,
        height,
      },
      fastStart: 'in-memory',
    });

    const encoder = new VideoEncoder({
      output: (chunk, meta) => muxer.addVideoChunk(chunk, meta),
      error: (e) => {
        throw e;
      },
    });
    encoder.configure(encoderConfig);

    const frameDurationUs = Math.round(1_000_000 / fps);
    try {
      for (let i = 0; i < totalFrames; i++) {
        drawTestFrame(ctx, width, height, i, totalFrames, fps);
        let frame: VideoFrame | null = null;
        try {
          frame = new VideoFrame(canvas, {
            timestamp: i * frameDurationUs,
            duration: frameDurationUs,
          });
          encoder.encode(frame, { keyFrame: i % 30 === 0 });
        } finally {
          frame?.close();
        }
        if (encoder.encodeQueueSize > 5) {
          await new Promise((r) => setTimeout(r, 0));
        }
      }
      await encoder.flush();
    } finally {
      if (encoder.state !== 'closed') encoder.close();
    }

    muxer.finalize();
    let finalBytes = new Uint8Array(target.buffer);
    if (options.withDemoMetadata) {
      finalBytes = appendSyntheticMetadataAtoms(finalBytes);
    }

    const fileName = options.withDemoMetadata
      ? 'frameflow-sample-with-gps.mp4'
      : 'frameflow-calibration-720p.mp4';
    return new File([finalBytes], fileName, { type: 'video/mp4' });
  }

  // Fallback for browsers without WebCodecs VideoEncoder: short WebM via MediaRecorder
  const stream = canvas.captureStream(fps);
  const mime = MediaRecorder.isTypeSupported('video/webm;codecs=vp8')
    ? 'video/webm;codecs=vp8'
    : 'video/webm';
  const recorder = new MediaRecorder(stream, { mimeType: mime, videoBitsPerSecond: 2_000_000 });
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  const stopped = new Promise<Blob>((resolve) => {
    recorder.onstop = () => resolve(new Blob(chunks, { type: mime }));
  });
  recorder.start();

  for (let i = 0; i < Math.min(totalFrames, 45); i++) {
    drawTestFrame(ctx, width, height, i, Math.min(totalFrames, 45), fps);
    await new Promise((r) => setTimeout(r, 33));
  }
  recorder.stop();
  const blob = await stopped;
  return new File([blob], 'frameflow-calibration-sample.webm', { type: mime });
}
