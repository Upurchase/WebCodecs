import test from 'node:test';
import assert from 'node:assert/strict';
import { demuxEbmlVideoTrack, probeEbmlMetadataFromFile } from './ebml-demuxer';

function encodeVintSize(value: number): Uint8Array<ArrayBuffer> {
  if (value < 0x7f) {
    return new Uint8Array([0x80 | value]);
  }
  if (value < 0x3fff) {
    return new Uint8Array([0x40 | (value >> 8), value & 0xff]);
  }
  return new Uint8Array([
    0x20 | ((value >> 16) & 0x1f),
    (value >> 8) & 0xff,
    value & 0xff,
  ]);
}

function ebmlEl(idBytes: number[], payload: Uint8Array): Uint8Array<ArrayBuffer> {
  const sizeBytes = encodeVintSize(payload.length);
  const out = new Uint8Array(idBytes.length + sizeBytes.length + payload.length);
  out.set(idBytes, 0);
  out.set(sizeBytes, idBytes.length);
  out.set(payload, idBytes.length + sizeBytes.length);
  return out;
}

function concatArrays(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((acc, p) => acc + p.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.length;
  }
  return out;
}

function makeSimpleBlock(
  trackNum: number,
  relTimeMs: number,
  flags: number,
  frame: Uint8Array
): Uint8Array<ArrayBuffer> {
  const trackVint = encodeVintSize(trackNum);
  const payload = new Uint8Array(trackVint.length + 3 + frame.length);
  payload.set(trackVint, 0);
  const dv = new DataView(payload.buffer);
  dv.setInt16(trackVint.length, relTimeMs, false);
  payload[trackVint.length + 2] = flags;
  payload.set(frame, trackVint.length + 3);
  return ebmlEl([0xa3], payload);
}

function buildSyntheticMkv(options: {
  codecId: string;
  codecPrivate?: Uint8Array;
  width: number;
  height: number;
  durationMs: number;
}): Uint8Array<ArrayBuffer> {
  const enc = new TextEncoder();

  // EBML Header (0x1A45DFA3)
  const ebmlHeader = ebmlEl(
    [0x1a, 0x45, 0xdf, 0xa3],
    ebmlEl([0x42, 0x82], enc.encode('matroska'))
  );

  // Segment Info (0x1549A966)
  const scalePayload = new Uint8Array([0x0f, 0x42, 0x40]); // 1_000_000 ns
  const durPayload = new Uint8Array(8);
  new DataView(durPayload.buffer).setFloat64(0, options.durationMs, false);
  const infoEl = ebmlEl(
    [0x15, 0x49, 0xa9, 0x66],
    concatArrays([ebmlEl([0x2a, 0xd7, 0xb1], scalePayload), ebmlEl([0x44, 0x89], durPayload)])
  );

  // TrackEntry (0xAE) -> TrackNumber(0xD7)=1, TrackType(0x83)=1, CodecID(0x86), Video(0xE0)
  const wBytes = new Uint8Array(2);
  new DataView(wBytes.buffer).setUint16(0, options.width, false);
  const hBytes = new Uint8Array(2);
  new DataView(hBytes.buffer).setUint16(0, options.height, false);
  const videoEl = ebmlEl(
    [0xe0],
    concatArrays([ebmlEl([0xb0], wBytes), ebmlEl([0xba], hBytes)])
  );

  const trackParts = [
    ebmlEl([0xd7], new Uint8Array([0x01])),
    ebmlEl([0x83], new Uint8Array([0x01])),
    ebmlEl([0x86], enc.encode(options.codecId)),
    videoEl,
  ];
  if (options.codecPrivate) {
    trackParts.push(ebmlEl([0x63, 0xa2], options.codecPrivate));
  }
  const tracksEl = ebmlEl([0x16, 0x54, 0xae, 0x6b], ebmlEl([0xae], concatArrays(trackParts)));

  // Cluster (0x1F43B675) at Timecode 0 with 2 frames (keyframe at 0ms, delta at 33ms)
  const clusterEl = ebmlEl(
    [0x1f, 0x43, 0xb6, 0x75],
    concatArrays([
      ebmlEl([0xe7], new Uint8Array([0x00])),
      makeSimpleBlock(1, 0, 0x80, new Uint8Array([0xaa, 0xbb, 0xcc, 0xdd])),
      makeSimpleBlock(1, 33, 0x00, new Uint8Array([0x11, 0x22, 0x33])),
    ])
  );

  const segmentEl = ebmlEl(
    [0x18, 0x53, 0x80, 0x67],
    concatArrays([infoEl, tracksEl, clusterEl])
  );

  return concatArrays([ebmlHeader, segmentEl]);
}

test('demuxEbmlVideoTrack parses VP8 WebM/MKV clusters, keyframes, and timestamps cleanly', async () => {
  const bytes = buildSyntheticMkv({
    codecId: 'V_VP8',
    width: 1280,
    height: 720,
    durationMs: 250,
  });

  const file = new File([bytes], 'test.webm', { type: 'video/webm' });
  const probed = await probeEbmlMetadataFromFile(file);
  assert.ok(probed);
  assert.equal(probed.codec, 'vp8');
  assert.equal(probed.codecFamily, 'vp8');
  assert.equal(probed.displayWidth, 1280);
  assert.equal(probed.displayHeight, 720);
  assert.ok(Math.abs(probed.durationSeconds - 0.25) < 0.01);

  const track = demuxEbmlVideoTrack(bytes.buffer);
  assert.ok(track);
  assert.equal(track.samples.length, 2);
  assert.equal(track.samples[0].isKeyFrame, true);
  assert.equal(track.samples[0].timestampUs, 0);
  assert.equal(track.samples[1].isKeyFrame, false);
  assert.equal(track.samples[1].timestampUs, 33_000);
});

test('demuxEbmlVideoTrack parses Matroska H.264 (V_MPEG4/ISO/AVC) with avcC CodecPrivate', () => {
  const avcC = new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff]);
  const bytes = buildSyntheticMkv({
    codecId: 'V_MPEG4/ISO/AVC',
    codecPrivate: avcC,
    width: 1920,
    height: 1080,
    durationMs: 1000,
  });

  const track = demuxEbmlVideoTrack(bytes.buffer);
  assert.ok(track);
  assert.equal(track.codec, 'avc1.640028');
  assert.equal(track.codecFamily, 'avc');
  assert.equal(track.codedWidth, 1920);
  assert.equal(track.codedHeight, 1080);
  assert.ok(track.description && track.description.length === 5);
  assert.equal(track.samples.length, 2);
});

test('demuxEbmlVideoTrack returns null safely on truncated or non-EBML input', () => {
  assert.equal(demuxEbmlVideoTrack(new Uint8Array([1, 2, 3, 4]).buffer), null);
  assert.equal(demuxEbmlVideoTrack(new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 0x00]).buffer), null);
});
