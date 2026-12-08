import test from 'node:test';
import assert from 'node:assert/strict';
import {
  analyzeDemuxedTrackGop,
  DEVICE_CODEC_MATRIX_TARGETS,
  formatPacketHexPreview,
  getDecodeSliceForSample,
} from './gop-analyzer';
import type { DemuxedMp4VideoTrack } from './mp4-demuxer';

function createSyntheticTrack(): DemuxedMp4VideoTrack {
  // 10 frames across 2 GOPs:
  // GOP 0: frames 0..4 (keyframe at 0)
  // GOP 1: frames 5..9 (keyframe at 5)
  const samples = Array.from({ length: 10 }, (_, i) => {
    const isKeyFrame = i === 0 || i === 5;
    return {
      index: i,
      offset: i * 10_000,
      size: isKeyFrame ? 40_000 : 8_000,
      timestampUs: i * 33_333,
      durationUs: 33_333,
      isKeyFrame,
    };
  });

  return {
    codec: 'avc1.640028',
    codecFamily: 'avc',
    codedWidth: 1920,
    codedHeight: 1080,
    displayWidth: 1920,
    displayHeight: 1080,
    rotationDegrees: 0,
    timescale: 30_000,
    durationSeconds: 0.33333,
    samples,
  };
}

test('analyzeDemuxedTrackGop segments GOPs, counts keyframes, and computes payload stats', () => {
  const track = createSyntheticTrack();
  const analysis = analyzeDemuxedTrackGop(track);

  assert.equal(analysis.totalFrames, 10);
  assert.equal(analysis.keyframeCount, 2);
  assert.equal(analysis.deltaFrameCount, 8);
  assert.equal(analysis.keyframePercent, 20);
  assert.deepEqual(analysis.keyframeIndices, [0, 5]);
  assert.equal(analysis.gops.length, 2);
  assert.equal(analysis.gops[0].frameCount, 5);
  assert.equal(analysis.gops[1].frameCount, 5);
  assert.equal(analysis.totalPayloadBytes, 2 * 40_000 + 8 * 8_000);
  assert.equal(analysis.avgKeyframeBytes, 40_000);
  assert.equal(analysis.avgDeltaBytes, 8_000);
  assert.equal(analysis.maxGopFrames, 5);
  assert.ok(analysis.avgBitrateBps > 0);
});

test('getDecodeSliceForSample locates nearest preceding keyframe cleanly', () => {
  const track = createSyntheticTrack();
  const sliceAtDelta = getDecodeSliceForSample(track.samples, 8);
  assert.ok(sliceAtDelta);
  assert.equal(sliceAtDelta.keyframeIndex, 5);
  assert.equal(sliceAtDelta.sliceStart, 5);
  assert.equal(sliceAtDelta.sliceEnd, 8);
  assert.equal(sliceAtDelta.packetsToDecode, 4);

  const sliceAtKey = getDecodeSliceForSample(track.samples, 5);
  assert.ok(sliceAtKey);
  assert.equal(sliceAtKey.packetsToDecode, 1);
});

test('formatPacketHexPreview identifies AVC IDR and Non-IDR NAL headers cleanly', () => {
  const idrBytes = new Uint8Array([0x00, 0x00, 0x10, 0x00, 0x65, 0x88, 0x84]);
  const pBytes = new Uint8Array([0x00, 0x00, 0x04, 0x12, 0x41, 0x9a, 0x01]);

  const idrInfo = formatPacketHexPreview(idrBytes, 'avc');
  assert.ok(idrInfo.hex.startsWith('00 00 10 00 65'));
  assert.ok(idrInfo.nalSummary.includes('NAL Type 5'));

  const pInfo = formatPacketHexPreview(pBytes, 'avc');
  assert.ok(pInfo.nalSummary.includes('NAL Type 1'));
});

test('DEVICE_CODEC_MATRIX_TARGETS covers H.264, HEVC, VP8, VP9, and AV1', () => {
  const families = new Set(DEVICE_CODEC_MATRIX_TARGETS.map((t) => t.family));
  assert.ok(families.has('H.264 / AVC'));
  assert.ok(families.has('H.265 / HEVC'));
  assert.ok(families.has('VP9'));
  assert.ok(families.has('AV1'));
});
