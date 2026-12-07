import test from 'node:test';
import assert from 'node:assert/strict';
import {
  toEvenDimension,
  calculateScaledDimensions,
  calculateTargetBitrate,
  getCenteredPresetCrop,
  normalizedCropToPixels,
  calculateBurstTimestamps,
  calculateSpeedPlan,
  getFileSizeAdvisory,
  formatBytes,
  formatTimecode,
} from './math';

test('toEvenDimension always returns an even positive integer >= 2', () => {
  assert.equal(toEvenDimension(1920), 1920);
  assert.equal(toEvenDimension(1081), 1082);
  assert.equal(toEvenDimension(1), 2);
  assert.equal(toEvenDimension(0), 2);
  assert.equal(toEvenDimension(-100), 2);
  assert.equal(toEvenDimension(Number.NaN), 2);
});

test('calculateScaledDimensions preserves even pixel bounds', () => {
  const scaled = calculateScaledDimensions(1921, 1081, 0.5);
  assert.equal(scaled.width % 2, 0);
  assert.equal(scaled.height % 2, 0);
  assert.equal(scaled.width, 960);
  assert.equal(scaled.height, 540);
});

test('calculateTargetBitrate warns honestly when target size is unrealistic for long 4K clip', () => {
  const plan = calculateTargetBitrate({
    targetMB: 2,
    durationSeconds: 300,
    width: 3840,
    height: 2160,
    includeAudio: true,
  });
  assert.equal(plan.qualityAssessment, 'unrealistic');
  assert.ok(plan.advisoryMessage.includes('extremely tight'));
  assert.ok(plan.videoBitrateBps >= 80_000);
});

test('calculateTargetBitrate gives optimal assessment for 10MB 15s 720p Discord clip', () => {
  const plan = calculateTargetBitrate({
    targetMB: 10,
    durationSeconds: 15,
    width: 1280,
    height: 720,
    includeAudio: true,
  });
  assert.equal(plan.qualityAssessment, 'optimal');
  assert.ok(plan.estimatedTotalBytes <= 10 * 1024 * 1024 + 50_000);
  assert.equal(plan.audioBitrateBps, 128_000);
});

test('getCenteredPresetCrop centers 9:16 inside 16:9 landscape cleanly', () => {
  const norm = getCenteredPresetCrop(1920, 1080, '9:16');
  const px = normalizedCropToPixels(1920, 1080, norm);
  assert.equal(px.height, 1080);
  assert.equal(px.width % 2, 0);
  assert.ok(Math.abs(px.width / px.height - 9 / 16) < 0.01);
  assert.ok(px.x > 0);
  assert.ok(px.x + px.width <= 1920);
});

test('calculateBurstTimestamps returns 5 clamped timestamps around playhead', () => {
  const mid = calculateBurstTimestamps(2.0, 10.0, 30, 5);
  assert.equal(mid.length, 5);
  assert.equal(mid[2], 2.0);
  assert.ok(mid[0] < mid[1] && mid[1] < mid[2] && mid[2] < mid[3] && mid[3] < mid[4]);

  const startEdge = calculateBurstTimestamps(0.01, 5.0, 30, 5);
  assert.equal(startEdge[0], 0);
  assert.ok(startEdge.every((t) => t >= 0 && t <= 5.0));
});

test('calculateSpeedPlan handles boomerang duration and audio guidance honestly', () => {
  const plan = calculateSpeedPlan(6, 1, 'boomerang', 30);
  assert.equal(plan.outputDurationSeconds, 12);
  assert.equal(plan.preserveAudioRecommended, false);
  assert.ok(plan.audioGuidance.toLowerCase().includes('muted'));
  assert.equal(plan.memoryAdvisory, null);

  const longReverse = calculateSpeedPlan(25, 1, 'reverse', 30);
  assert.ok(longReverse.memoryAdvisory !== null);
});

test('formatters and file size advisories behave deterministically', () => {
  assert.equal(formatBytes(1024 * 1024 * 10), '10.0 MB');
  assert.equal(formatTimecode(65.5, 30), '01:05:15');
  assert.equal(getFileSizeAdvisory(20 * 1024 * 1024, 30).level, 'ok');
  assert.equal(getFileSizeAdvisory(600 * 1024 * 1024, 30).level, 'heavy');
});
