import test from 'node:test';
import assert from 'node:assert/strict';
import { demuxMp4VideoTrack, probeMp4MoovMetadataFromFile } from './mp4-demuxer';

function makeBox(type: string, payload: Uint8Array): Uint8Array {
  const out = new Uint8Array(8 + payload.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, out.length, false);
  for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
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

function buildSyntheticMp4(options?: {
  rotate90?: boolean;
  useCo64?: boolean;
  codecType?: 'avc1' | 'hev1';
}): ArrayBuffer {
  const enc = new TextEncoder();
  const ftyp = makeBox('ftyp', enc.encode('isom\x00\x00\x02\x00isommp41'));
  const mdatPayload = new Uint8Array([
    0x00, 0x00, 0x00, 0x04, 0x65, 0x88, 0x84, 0x21,
    0x00, 0x00, 0x00, 0x04, 0x41, 0x9a, 0x00, 0x11,
  ]);
  const mdat = makeBox('mdat', mdatPayload);

  // hdlr (vide)
  const hdlrPayload = new Uint8Array(24);
  hdlrPayload[8] = 'v'.charCodeAt(0);
  hdlrPayload[9] = 'i'.charCodeAt(0);
  hdlrPayload[10] = 'd'.charCodeAt(0);
  hdlrPayload[11] = 'e'.charCodeAt(0);
  const hdlr = makeBox('hdlr', hdlrPayload);

  // mdhd v0: timescale 30000, duration 2000
  const mdhdPayload = new Uint8Array(24);
  const mdhdView = new DataView(mdhdPayload.buffer);
  mdhdView.setUint32(12, 30000, false);
  mdhdView.setUint32(16, 2000, false);
  const mdhd = makeBox('mdhd', mdhdPayload);

  // tkhd v0 with optional 90-degree rotation matrix
  const tkhdPayload = new Uint8Array(84);
  const tkhdView = new DataView(tkhdPayload.buffer);
  tkhdView.setUint32(12, 1, false); // track_ID = 1
  if (options?.rotate90) {
    // a=0, b=1, u=0, c=-1, d=0, v=0 (16.16 fixed point)
    tkhdView.setInt32(40, 0, false);
    tkhdView.setInt32(44, 65536, false);
    tkhdView.setInt32(52, -65536, false);
    tkhdView.setInt32(56, 0, false);
  } else {
    tkhdView.setInt32(40, 65536, false);
    tkhdView.setInt32(56, 65536, false);
  }
  const tkhd = makeBox('tkhd', tkhdPayload);

  let sampleEntry: Uint8Array;
  if (options?.codecType === 'hev1') {
    // hvcC: version=1, byte1=0x01 (Main profile 1, L-tier), compat=0x60000000, constraint=[0x90, 0, 0, 0, 0, 0], level=120
    const hvcC = makeBox(
      'hvcC',
      new Uint8Array([0x01, 0x01, 0x60, 0x00, 0x00, 0x00, 0x90, 0x00, 0x00, 0x00, 0x00, 0x00, 120])
    );
    const hev1Payload = new Uint8Array(78 + hvcC.length);
    const hev1View = new DataView(hev1Payload.buffer);
    hev1View.setUint16(24, 1920, false);
    hev1View.setUint16(26, 1080, false);
    hev1Payload.set(hvcC, 78);
    sampleEntry = makeBox('hev1', hev1Payload);
  } else {
    // avcC: version=1, profile=0x64 (High), compat=0x00, level=0x28 (4.0)
    const avcC = makeBox('avcC', new Uint8Array([0x01, 0x64, 0x00, 0x28, 0xff, 0xe1, 0x00, 0x01, 0x67]));
    const avc1Payload = new Uint8Array(78 + avcC.length);
    const avc1View = new DataView(avc1Payload.buffer);
    avc1View.setUint16(24, 1920, false);
    avc1View.setUint16(26, 1080, false);
    avc1Payload.set(avcC, 78);
    sampleEntry = makeBox('avc1', avc1Payload);
  }

  const stsdPayload = new Uint8Array(8 + sampleEntry.length);
  new DataView(stsdPayload.buffer).setUint32(4, 1, false);
  stsdPayload.set(sampleEntry, 8);
  const stsd = makeBox('stsd', stsdPayload);

  // stts: 2 samples * 1000 units each
  const sttsPayload = new Uint8Array(16);
  const sttsView = new DataView(sttsPayload.buffer);
  sttsView.setUint32(4, 1, false);
  sttsView.setUint32(8, 2, false);
  sttsView.setUint32(12, 1000, false);
  const stts = makeBox('stts', sttsPayload);

  // stsc: 1 chunk with 2 samples
  const stscPayload = new Uint8Array(20);
  const stscView = new DataView(stscPayload.buffer);
  stscView.setUint32(4, 1, false);
  stscView.setUint32(8, 1, false);
  stscView.setUint32(12, 2, false);
  stscView.setUint32(16, 1, false);
  const stsc = makeBox('stsc', stscPayload);

  // stsz: uniform 8 bytes, 2 samples
  const stszPayload = new Uint8Array(12);
  const stszView = new DataView(stszPayload.buffer);
  stszView.setUint32(4, 8, false);
  stszView.setUint32(8, 2, false);
  const stsz = makeBox('stsz', stszPayload);

  // stss: sample 1 is keyframe
  const stssPayload = new Uint8Array(12);
  const stssView = new DataView(stssPayload.buffer);
  stssView.setUint32(4, 1, false);
  stssView.setUint32(8, 1, false);
  const stss = makeBox('stss', stssPayload);

  const mdatPayloadOffset = ftyp.length + 8; // right after mdat header
  let chunkOffsetBox: Uint8Array;
  if (options?.useCo64) {
    const co64Payload = new Uint8Array(16);
    const co64View = new DataView(co64Payload.buffer);
    co64View.setUint32(4, 1, false);
    co64View.setUint32(8, 0, false);
    co64View.setUint32(12, mdatPayloadOffset, false);
    chunkOffsetBox = makeBox('co64', co64Payload);
  } else {
    const stcoPayload = new Uint8Array(12);
    const stcoView = new DataView(stcoPayload.buffer);
    stcoView.setUint32(4, 1, false);
    stcoView.setUint32(8, mdatPayloadOffset, false);
    chunkOffsetBox = makeBox('stco', stcoPayload);
  }

  const stbl = makeBox(
    'stbl',
    new Uint8Array(concatBytes([stsd, stts, stsc, stsz, stss, chunkOffsetBox]))
  );
  const minf = makeBox('minf', stbl);
  const mdia = makeBox('mdia', new Uint8Array(concatBytes([mdhd, hdlr, minf])));
  const trak = makeBox('trak', new Uint8Array(concatBytes([tkhd, mdia])));
  const moov = makeBox('moov', trak);

  return concatBytes([ftyp, mdat, moov]);
}

function buildFragmentedMp4(): ArrayBuffer {
  const enc = new TextEncoder();
  const ftyp = makeBox('ftyp', enc.encode('iso5\x00\x00\x02\x00isomiso5'));

  const hdlrPayload = new Uint8Array(24);
  hdlrPayload[8] = 'v'.charCodeAt(0);
  hdlrPayload[9] = 'i'.charCodeAt(0);
  hdlrPayload[10] = 'd'.charCodeAt(0);
  hdlrPayload[11] = 'e'.charCodeAt(0);
  const hdlr = makeBox('hdlr', hdlrPayload);

  const mdhdPayload = new Uint8Array(24);
  new DataView(mdhdPayload.buffer).setUint32(12, 30000, false);
  const mdhd = makeBox('mdhd', mdhdPayload);

  const tkhdPayload = new Uint8Array(84);
  const tkhdView = new DataView(tkhdPayload.buffer);
  tkhdView.setUint32(12, 1, false);
  tkhdView.setInt32(40, 65536, false);
  tkhdView.setInt32(56, 65536, false);
  const tkhd = makeBox('tkhd', tkhdPayload);

  const avcC = makeBox('avcC', new Uint8Array([0x01, 0x64, 0x00, 0x28]));
  const avc1Payload = new Uint8Array(78 + avcC.length);
  const avc1View = new DataView(avc1Payload.buffer);
  avc1View.setUint16(24, 1280, false);
  avc1View.setUint16(26, 720, false);
  avc1Payload.set(avcC, 78);
  const avc1 = makeBox('avc1', avc1Payload);

  const stsdPayload = new Uint8Array(8 + avc1.length);
  new DataView(stsdPayload.buffer).setUint32(4, 1, false);
  stsdPayload.set(avc1, 8);
  const stsd = makeBox('stsd', stsdPayload);
  const stsz = makeBox('stsz', new Uint8Array(12)); // 0 samples in init segment
  const stbl = makeBox('stbl', new Uint8Array(concatBytes([stsd, stsz])));
  const minf = makeBox('minf', stbl);
  const mdia = makeBox('mdia', new Uint8Array(concatBytes([mdhd, hdlr, minf])));
  const trak = makeBox('trak', new Uint8Array(concatBytes([tkhd, mdia])));

  const trexPayload = new Uint8Array(24);
  const trexView = new DataView(trexPayload.buffer);
  trexView.setUint32(4, 1, false); // trackId = 1
  trexView.setUint32(12, 1000, false); // default sample duration = 1000
  const trex = makeBox('trex', trexPayload);
  const mvex = makeBox('mvex', trex);

  const moov = makeBox('moov', new Uint8Array(concatBytes([trak, mvex])));

  // Fragment 1: moof + mdat
  const tfhdPayload = new Uint8Array(8);
  new DataView(tfhdPayload.buffer).setUint32(4, 1, false); // track_ID = 1
  const tfhd = makeBox('tfhd', tfhdPayload);

  const tfdtPayload = new Uint8Array(8);
  new DataView(tfdtPayload.buffer).setUint32(4, 0, false);
  const tfdt = makeBox('tfdt', tfdtPayload);

  // trun flags: data_offset(0x01) + sample_size(0x200) + sample_flags(0x400) = 0x601
  const trunPlaceholder = makeBox('trun', new Uint8Array(12 + 2 * 8));
  const trafPreview = makeBox('traf', new Uint8Array(concatBytes([tfhd, tfdt, trunPlaceholder])));
  const moofSize = 8 + trafPreview.length;
  const dataOffsetFromMoof = moofSize + 8;

  const trunPayload = new Uint8Array(12 + 2 * 8);
  const trunView = new DataView(trunPayload.buffer);
  trunView.setUint32(0, 0x000601, false);
  trunView.setUint32(4, 2, false); // 2 samples
  trunView.setInt32(8, dataOffsetFromMoof, false);
  // sample 0: size 8, sync (0x02000000)
  trunView.setUint32(12, 8, false);
  trunView.setUint32(16, 0x02000000, false);
  // sample 1: size 8, non-sync (0x01010000)
  trunView.setUint32(20, 8, false);
  trunView.setUint32(24, 0x01010000, false);
  const trun = makeBox('trun', trunPayload);

  const traf = makeBox('traf', new Uint8Array(concatBytes([tfhd, tfdt, trun])));
  const moof = makeBox('moof', traf);
  const mdat = makeBox('mdat', new Uint8Array(16));

  return concatBytes([ftyp, moov, moof, mdat]);
}

test('demuxMp4VideoTrack parses H.264 avcC codec, sample offsets, timestamps, and keyframes', () => {
  const buf = buildSyntheticMp4();
  const track = demuxMp4VideoTrack(buf);
  assert.ok(track);
  assert.equal(track.codec, 'avc1.640028');
  assert.equal(track.codecFamily, 'avc');
  assert.equal(track.codedWidth, 1920);
  assert.equal(track.codedHeight, 1080);
  assert.equal(track.displayWidth, 1920);
  assert.equal(track.displayHeight, 1080);
  assert.equal(track.rotationDegrees, 0);
  assert.equal(track.samples.length, 2);
  assert.equal(track.samples[0].isKeyFrame, true);
  assert.equal(track.samples[1].isKeyFrame, false);
  assert.equal(track.samples[0].size, 8);
  assert.equal(track.samples[1].offset, track.samples[0].offset + 8);
  assert.equal(track.samples[0].timestampUs, 0);
  assert.equal(track.samples[1].timestampUs, 33333);
});

test('demuxMp4VideoTrack parses hev1 codec prefix and constraint bytes accurately', () => {
  const buf = buildSyntheticMp4({ codecType: 'hev1' });
  const track = demuxMp4VideoTrack(buf);
  assert.ok(track);
  assert.equal(track.codecFamily, 'hevc');
  assert.equal(track.codec, 'hev1.1.6.L120.90');
});

test('demuxMp4VideoTrack swaps display dimensions for 90-degree rotated phone MP4 and supports co64', () => {
  const buf = buildSyntheticMp4({ rotate90: true, useCo64: true });
  const track = demuxMp4VideoTrack(buf);
  assert.ok(track);
  assert.equal(track.rotationDegrees, 90);
  assert.equal(track.codedWidth, 1920);
  assert.equal(track.codedHeight, 1080);
  assert.equal(track.displayWidth, 1080);
  assert.equal(track.displayHeight, 1920);
  assert.equal(track.samples.length, 2);
});

test('demuxMp4VideoTrack supports fragmented MP4s (moof/trun)', () => {
  const buf = buildFragmentedMp4();
  const track = demuxMp4VideoTrack(buf);
  assert.ok(track);
  assert.equal(track.codedWidth, 1280);
  assert.equal(track.codedHeight, 720);
  assert.equal(track.samples.length, 2);
  assert.equal(track.samples[0].isKeyFrame, true);
  assert.equal(track.samples[1].isKeyFrame, false);
  assert.equal(track.samples[1].timestampUs, 33333);
});

test('probeMp4MoovMetadataFromFile extracts metadata cleanly when moov is after mdat', async () => {
  const buf = buildSyntheticMp4({ rotate90: true });
  const file = new File([buf], 'phone-clip.mp4', { type: 'video/mp4' });
  const meta = await probeMp4MoovMetadataFromFile(file);
  assert.ok(meta);
  assert.equal(meta.codec, 'avc1.640028');
  assert.equal(meta.displayWidth, 1080);
  assert.equal(meta.displayHeight, 1920);
  assert.equal(meta.rotationDegrees, 90);
  assert.ok(Math.abs(meta.durationSeconds - 2000 / 30000) < 0.001);
});

test('demuxMp4VideoTrack returns null cleanly for malformed or non-MP4 buffers', () => {
  assert.equal(demuxMp4VideoTrack(new ArrayBuffer(8)), null);
  const corrupt = new Uint8Array(64);
  corrupt[0] = 0xff;
  corrupt[1] = 0xff;
  assert.equal(demuxMp4VideoTrack(corrupt.buffer), null);
});
