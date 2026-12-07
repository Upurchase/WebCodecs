import test from 'node:test';
import assert from 'node:assert/strict';
import {
  inspectContainerBuffer,
  parseIso6709Location,
  zeroMp4Timestamps,
} from './container-inspector';

function makeBox(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length, false);
  for (let i = 0; i < 4; i++) {
    out[4 + i] = type.charCodeAt(i);
  }
  out.set(payload, 8);
  return out;
}

function concatBytes(chunks: Uint8Array[]): ArrayBuffer {
  const total = chunks.reduce((acc, c) => acc + c.length, 0);
  const out = new Uint8Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out.buffer;
}

test('parseIso6709Location parses standard iPhone/Android ISO 6709 coordinates', () => {
  assert.equal(parseIso6709Location('+37.7749-122.4194/'), '37.7749° N, 122.4194° W');
  assert.equal(parseIso6709Location('-33.8688+151.2093+012.0/'), '33.8688° S, 151.2093° E');
  assert.equal(parseIso6709Location('not-a-location'), null);
});

test('inspectContainerBuffer detects MP4 fast-start, brand, and ©xyz GPS metadata cleanly', () => {
  const enc = new TextEncoder();
  const ftyp = makeBox('ftyp', enc.encode('isom\x00\x00\x02\x00isommp41'));

  // Build ©xyz atom inside udta inside moov
  const gpsPayload = enc.encode('+40.7128-074.0060/');
  const xyzAtom = new Uint8Array(8 + gpsPayload.length);
  new DataView(xyzAtom.buffer).setUint32(0, xyzAtom.length, false);
  xyzAtom[4] = 0xa9;
  xyzAtom[5] = 'x'.charCodeAt(0);
  xyzAtom[6] = 'y'.charCodeAt(0);
  xyzAtom[7] = 'z'.charCodeAt(0);
  xyzAtom.set(gpsPayload, 8);

  const udta = makeBox('udta', xyzAtom);
  const moov = makeBox('moov', udta);
  const mdat = makeBox('mdat', new Uint8Array(32));

  const buf = concatBytes([ftyp, moov, mdat]);
  const report = inspectContainerBuffer(buf, 'clip.mp4');

  assert.equal(report.format, 'MP4 / ISO BMFF');
  assert.equal(report.majorBrand, 'isom');
  assert.equal(report.isFastStart, true);
  assert.equal(report.seekabilityDiagnosis.status, 'healthy');
  assert.equal(report.sensitiveTagCount, 1);
  assert.ok(report.tags.some((t) => t.category === 'location' && t.value.includes('40.7128° N')));
});

test('inspectContainerBuffer flags late moov atom (not fast-start)', () => {
  const enc = new TextEncoder();
  const ftyp = makeBox('ftyp', enc.encode('mp42\x00\x00\x00\x00'));
  const mdat = makeBox('mdat', new Uint8Array(24));
  const moov = makeBox('moov', new Uint8Array(16));

  const report = inspectContainerBuffer(concatBytes([ftyp, mdat, moov]), 'late.mp4');
  assert.equal(report.isFastStart, false);
  assert.equal(report.seekabilityDiagnosis.status, 'suboptimal');
});

test('inspectContainerBuffer identifies unseekable WebM missing Cues index', () => {
  // Minimal EBML header (0x1A45DFA3) without Cues (0x1C53BB6B)
  const webmBytes = new Uint8Array([
    0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x56, 0x5f, 0x56, 0x50, 0x39, 0x00, 0x00,
  ]);
  const report = inspectContainerBuffer(webmBytes.buffer, 'recording.webm');
  assert.equal(report.format, 'WebM / Matroska');
  assert.equal(report.hasWebmCues, false);
  assert.equal(report.seekabilityDiagnosis.status, 'unseekable-likely');
  assert.equal(report.seekabilityDiagnosis.canRebuildInBrowser, true);
});

test('inspectContainerBuffer never throws on malformed oversized box lengths', () => {
  const corrupt = new Uint8Array(20);
  const view = new DataView(corrupt.buffer);
  view.setUint32(0, 0x7fffffff, false); // wildly oversized box
  corrupt[4] = 'f'.charCodeAt(0);
  corrupt[5] = 't'.charCodeAt(0);
  corrupt[6] = 'y'.charCodeAt(0);
  corrupt[7] = 'p'.charCodeAt(0);

  const report = inspectContainerBuffer(corrupt.buffer, 'broken.mp4');
  assert.ok(report.warnings.length > 0);
});

test('zeroMp4Timestamps zeroes mvhd creation_time so post-scrub inspection finds 0 sensitive tags', () => {
  const enc = new TextEncoder();
  const ftyp = makeBox('ftyp', enc.encode('isom\x00\x00\x02\x00isommp41'));
  // mvhd version 0: 4 bytes version/flags, 4 bytes creation_time, 4 bytes modification_time, 12 bytes rest
  const mvhdPayload = new Uint8Array(24);
  const mvhdView = new DataView(mvhdPayload.buffer);
  mvhdView.setUint32(4, 3_800_000_000, false); // valid post-2020 MP4 creation timestamp
  mvhdView.setUint32(8, 3_800_000_000, false);
  const mvhd = makeBox('mvhd', mvhdPayload);
  const moov = makeBox('moov', mvhd);
  const mdat = makeBox('mdat', new Uint8Array(16));

  const originalBuf = concatBytes([ftyp, moov, mdat]);
  const before = inspectContainerBuffer(originalBuf, 'orig.mp4');
  assert.equal(before.sensitiveTagCount, 1);

  const scrubbedBuf = zeroMp4Timestamps(originalBuf);
  const after = inspectContainerBuffer(scrubbedBuf, 'clean.mp4');
  assert.equal(after.sensitiveTagCount, 0);
});

test('inspectContainerBuffer identifies RIFF AVI, FLV, MPEG-TS, and MKV H.264/AC3 hints', () => {
  const enc = new TextEncoder();

  // RIFF AVI header
  const avi = new Uint8Array(16);
  avi.set(enc.encode('RIFF'), 0);
  avi.set(enc.encode('AVI '), 8);
  const aviReport = inspectContainerBuffer(avi.buffer, 'movie.avi');
  assert.equal(aviReport.format, 'AVI (RIFF)');
  assert.equal(aviReport.seekabilityDiagnosis.canRebuildInBrowser, false);

  // FLV header
  const flv = new Uint8Array(16);
  flv.set(enc.encode('FLV\x01'), 0);
  const flvReport = inspectContainerBuffer(flv.buffer, 'stream.flv');
  assert.equal(flvReport.format, 'Flash Video (FLV)');

  // MPEG-TS sync bytes at 0, 188, 376
  const ts = new Uint8Array(400);
  ts[0] = 0x47;
  ts[188] = 0x47;
  ts[376] = 0x47;
  const tsReport = inspectContainerBuffer(ts.buffer, 'broadcast.ts');
  assert.equal(tsReport.format, 'MPEG-TS / PS');

  // MKV with H.264 + AC3 hints
  const mkvPayload = enc.encode('matroskaV_MPEG4/ISO/AVCA_AC3');
  const mkv = new Uint8Array(8 + mkvPayload.length);
  mkv.set([0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81], 0);
  mkv.set(mkvPayload, 8);
  const mkvReport = inspectContainerBuffer(mkv.buffer, 'clip.mkv');
  assert.equal(mkvReport.format, 'WebM / Matroska');
  assert.ok(mkvReport.codecHints.includes('H.264 (AVC)'));
  assert.ok(mkvReport.codecHints.includes('AC-3 / E-AC-3'));
});


