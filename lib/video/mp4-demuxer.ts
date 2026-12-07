/**
 * Lightweight, zero-dependency ISO BMFF (MP4 / MOV) Video Track Sample Demuxer.
 *
 * Used as a reliable WebCodecs `VideoDecoder` fallback whenever HTMLVideoElement
 * fails to decode a phone/camera MP4 (e.g. Android MediaCodec exhaustion,
 * unsupported audio track alongside H.264/HEVC video, or container quirks).
 *
 * Strict safety guarantees:
 * - Every box size and table count is bounds-checked against buffer length.
 * - Never assumes UMD globals or `DataStream.BIG_ENDIAN`.
 * - Reads `tkhd` rotation matrix (0 / 90 / 180 / 270 deg) for vertical phone clips.
 */

export interface DemuxedSample {
  index: number;
  offset: number;
  size: number;
  timestampUs: number;
  durationUs: number;
  isKeyFrame: boolean;
}

export interface DemuxedMp4VideoTrack {
  codec: string;
  codecFamily: 'avc' | 'hevc' | 'vp9' | 'av1' | 'vp8';
  description?: Uint8Array;
  codedWidth: number;
  codedHeight: number;
  displayWidth: number;
  displayHeight: number;
  rotationDegrees: 0 | 90 | 180 | 270;
  timescale: number;
  durationSeconds: number;
  samples: DemuxedSample[];
}

interface BoxHeader {
  type: string;
  start: number;
  headerSize: number;
  size: number;
  payloadStart: number;
  payloadEnd: number;
}

function readFourCC(view: DataView, offset: number): string {
  if (offset < 0 || offset + 4 > view.byteLength) return '';
  return (
    String.fromCharCode(view.getUint8(offset)) +
    String.fromCharCode(view.getUint8(offset + 1)) +
    String.fromCharCode(view.getUint8(offset + 2)) +
    String.fromCharCode(view.getUint8(offset + 3))
  );
}

function readBoxHeader(view: DataView, offset: number, limit: number): BoxHeader | null {
  if (offset < 0 || offset + 8 > limit) return null;
  const size32 = view.getUint32(offset, false);
  const type = readFourCC(view, offset + 4);
  let size = size32;
  let headerSize = 8;

  if (size32 === 1) {
    if (offset + 16 > limit) return null;
    const hi = view.getUint32(offset + 8, false);
    const lo = view.getUint32(offset + 12, false);
    size = hi * 4294967296 + lo;
    headerSize = 16;
  } else if (size32 === 0) {
    size = limit - offset;
  }

  if (!Number.isFinite(size) || size < headerSize || offset + size > limit) {
    return null;
  }

  return {
    type,
    start: offset,
    headerSize,
    size,
    payloadStart: offset + headerSize,
    payloadEnd: offset + size,
  };
}

function findDirectChildBox(
  view: DataView,
  parentStart: number,
  parentEnd: number,
  targetType: string
): BoxHeader | null {
  let cursor = parentStart;
  let guard = 0;
  while (cursor + 8 <= parentEnd && guard < 1024) {
    guard++;
    const box = readBoxHeader(view, cursor, parentEnd);
    if (!box) break;
    if (box.type === targetType) return box;
    cursor += box.size;
  }
  return null;
}

function findAllDirectChildBoxes(
  view: DataView,
  parentStart: number,
  parentEnd: number,
  targetType: string
): BoxHeader[] {
  const results: BoxHeader[] = [];
  let cursor = parentStart;
  let guard = 0;
  while (cursor + 8 <= parentEnd && guard < 1024) {
    guard++;
    const box = readBoxHeader(view, cursor, parentEnd);
    if (!box) break;
    if (box.type === targetType) results.push(box);
    cursor += box.size;
  }
  return results;
}

/**
 * Extract 0 / 90 / 180 / 270 degree clockwise rotation from `tkhd` 3x3 fixed-point matrix.
 */
function parseTkhdRotation(view: DataView, box: BoxHeader): 0 | 90 | 180 | 270 {
  if (box.payloadStart + 4 > box.payloadEnd) return 0;
  const version = view.getUint8(box.payloadStart);
  // Matrix offset inside tkhd payload:
  // v0: 4 (ver/flags) + 4 (create) + 4 (mod) + 4 (trackId) + 4 (reserved) + 4 (dur) + 8 (reserved) + 2 (layer) + 2 (altGroup) + 2 (vol) + 2 (reserved) = 40
  // v1: +8+8+4+4+8+8+2+2+2+2 = 52
  const matrixOffset = box.payloadStart + (version === 1 ? 52 : 40);
  if (matrixOffset + 24 > box.payloadEnd) return 0;

  // 16.16 fixed point values: a, b, u, c, d, v
  const a = view.getInt32(matrixOffset, false) / 65536;
  const b = view.getInt32(matrixOffset + 4, false) / 65536;
  const c = view.getInt32(matrixOffset + 12, false) / 65536;
  const d = view.getInt32(matrixOffset + 16, false) / 65536;

  const angleRad = Math.atan2(b, a);
  let deg = Math.round((angleRad * 180) / Math.PI);
  if (deg < 0) deg += 360;

  // Handle flipped/standard matrices cleanly
  if (Math.abs(a) < 0.1 && Math.abs(d) < 0.1) {
    if (b > 0.5 && c < -0.5) return 90;
    if (b < -0.5 && c > 0.5) return 270;
  }
  if (deg >= 45 && deg < 135) return 90;
  if (deg >= 135 && deg < 225) return 180;
  if (deg >= 225 && deg < 315) return 270;
  return 0;
}

function buildAvcCodecString(avcCBytes: Uint8Array): string {
  // avcC layout: [0]=version(1), [1]=AVCProfileIndication, [2]=profile_compatibility, [3]=AVCLevelIndication
  if (avcCBytes.length >= 4) {
    const p = avcCBytes[1].toString(16).padStart(2, '0');
    const c = avcCBytes[2].toString(16).padStart(2, '0');
    const l = avcCBytes[3].toString(16).padStart(2, '0');
    return `avc1.${p}${c}${l}`;
  }
  return 'avc1.4d002a';
}

function buildHevcCodecString(hvcCBytes: Uint8Array, boxType: string): string {
  const prefix = boxType === 'hev1' ? 'hev1' : 'hvc1';
  // hvcC layout:
  // [0]=configurationVersion(1), [1]=(2b space, 1b tierFlag, 5b profile_idc),
  // [2..5]=general_profile_compatibility_flags (32-bit), [6..11]=constraint flags, [12]=general_level_idc
  if (hvcCBytes.length >= 13) {
    const byte1 = hvcCBytes[1];
    const space = (byte1 >> 6) & 0x03;
    const tierFlag = (byte1 >> 5) & 0x01;
    const profileIdc = byte1 & 0x1f;
    const spacePrefix = ['', 'A', 'B', 'C'][space] || '';
    const compat =
      ((hvcCBytes[2] << 24) | (hvcCBytes[3] << 16) | (hvcCBytes[4] << 8) | hvcCBytes[5]) >>> 0;
    // Reverse bits for MP4RA compatibility hex representation
    let reversedCompat = 0;
    for (let i = 0; i < 32; i++) {
      if ((compat >>> i) & 1) reversedCompat |= 1 << (31 - i);
    }

    // Read 6 constraint indicator bytes (drop trailing zero bytes, keep at least 1 byte)
    let lastNonZero = 6;
    for (let i = 11; i >= 6; i--) {
      if (hvcCBytes[i] !== 0) {
        lastNonZero = i;
        break;
      }
    }
    const constraintParts: string[] = [];
    for (let i = 6; i <= lastNonZero; i++) {
      constraintParts.push(hvcCBytes[i].toString(16).toUpperCase());
    }

    const levelIdc = hvcCBytes[12];
    const tierChar = tierFlag === 1 ? 'H' : 'L';
    return `${prefix}.${spacePrefix}${profileIdc}.${(reversedCompat >>> 0).toString(16)}.${tierChar}${levelIdc}.${constraintParts.join('.')}`;
  }
  return `${prefix}.1.6.L120.90`;
}

/**
 * Lightweight browser File header jumper: walks top-level ISO BMFF boxes reading only
 * 16 bytes per box so `moov` at the end of a 300MB phone MP4 can be extracted in milliseconds
 * without loading `mdat` into RAM.
 */
export async function probeMp4MoovMetadataFromFile(file: File): Promise<{
  codec: string;
  codecFamily: DemuxedMp4VideoTrack['codecFamily'] | 'other';
  codedWidth: number;
  codedHeight: number;
  displayWidth: number;
  displayHeight: number;
  rotationDegrees: 0 | 90 | 180 | 270;
  durationSeconds: number;
  description?: Uint8Array;
} | null> {
  if (file.size < 32) return null;

  let cursor = 0;
  let guard = 0;
  let sawFtyp = false;

  while (cursor + 8 <= file.size && guard < 512) {
    guard++;
    const headerBuf = await file.slice(cursor, Math.min(file.size, cursor + 16)).arrayBuffer();
    if (headerBuf.byteLength < 8) break;
    const hv = new DataView(headerBuf);
    const size32 = hv.getUint32(0, false);
    const type = readFourCC(hv, 4);
    if (!type || !/^[\x20-\x7e]{4}$/.test(type)) break;

    if (type === 'ftyp') sawFtyp = true;

    let size = size32;
    let headerSize = 8;
    if (size32 === 1) {
      if (headerBuf.byteLength < 16) break;
      const hi = hv.getUint32(8, false);
      const lo = hv.getUint32(12, false);
      size = hi * 4294967296 + lo;
      headerSize = 16;
    } else if (size32 === 0) {
      size = file.size - cursor;
    }

    if (!Number.isFinite(size) || size < headerSize || cursor + size > file.size) break;

    if (type === 'moov') {
      if (size > 64 * 1024 * 1024) return null; // safety cap on malformed moov
      const moovBuf = await file.slice(cursor, cursor + size).arrayBuffer();
      const info = parseMp4TrackHeaderFromMoov(moovBuf);
      return info;
    }

    // If first box isn't a recognized ISO BMFF box (e.g. WebM/MKV), stop fast
    if (guard === 1 && !sawFtyp && !['free', 'wide', 'skip', 'mdat', 'moov'].includes(type)) {
      return null;
    }

    cursor += size;
  }

  return null;
}

function parseMp4TrackHeaderFromMoov(moovBuf: ArrayBuffer) {
  const bytes = new Uint8Array(moovBuf);
  const view = new DataView(moovBuf);
  const moov = readBoxHeader(view, 0, bytes.byteLength);
  if (!moov || moov.type !== 'moov') return null;

  let mvhdDurationSec = 0;
  const mvhd = findDirectChildBox(view, moov.payloadStart, moov.payloadEnd, 'mvhd');
  if (mvhd && mvhd.payloadStart + 20 <= mvhd.payloadEnd) {
    const ver = view.getUint8(mvhd.payloadStart);
    if (ver === 0 && mvhd.payloadStart + 20 <= mvhd.payloadEnd) {
      const ts = view.getUint32(mvhd.payloadStart + 12, false);
      const dur = view.getUint32(mvhd.payloadStart + 16, false);
      if (ts > 0 && dur > 0) mvhdDurationSec = dur / ts;
    } else if (ver === 1 && mvhd.payloadStart + 32 <= mvhd.payloadEnd) {
      const ts = view.getUint32(mvhd.payloadStart + 20, false);
      const hi = view.getUint32(mvhd.payloadStart + 24, false);
      const lo = view.getUint32(mvhd.payloadStart + 28, false);
      const dur = hi * 4294967296 + lo;
      if (ts > 0 && dur > 0) mvhdDurationSec = dur / ts;
    }
  }

  const traks = findAllDirectChildBoxes(view, moov.payloadStart, moov.payloadEnd, 'trak');
  for (const trak of traks) {
    const mdia = findDirectChildBox(view, trak.payloadStart, trak.payloadEnd, 'mdia');
    if (!mdia) continue;

    const hdlr = findDirectChildBox(view, mdia.payloadStart, mdia.payloadEnd, 'hdlr');
    if (!hdlr || hdlr.payloadStart + 12 > hdlr.payloadEnd) continue;
    if (readFourCC(view, hdlr.payloadStart + 8) !== 'vide') continue;

    const mdhd = findDirectChildBox(view, mdia.payloadStart, mdia.payloadEnd, 'mdhd');
    let timescale = 90_000;
    let mdhdDurationUnits = 0;
    if (mdhd && mdhd.payloadStart + 20 <= mdhd.payloadEnd) {
      const ver = view.getUint8(mdhd.payloadStart);
      if (ver === 0 && mdhd.payloadStart + 20 <= mdhd.payloadEnd) {
        timescale = view.getUint32(mdhd.payloadStart + 12, false) || 90_000;
        mdhdDurationUnits = view.getUint32(mdhd.payloadStart + 16, false);
      } else if (ver === 1 && mdhd.payloadStart + 32 <= mdhd.payloadEnd) {
        timescale = view.getUint32(mdhd.payloadStart + 20, false) || 90_000;
        const hi = view.getUint32(mdhd.payloadStart + 24, false);
        const lo = view.getUint32(mdhd.payloadStart + 28, false);
        mdhdDurationUnits = hi * 4294967296 + lo;
      }
    }

    const tkhd = findDirectChildBox(view, trak.payloadStart, trak.payloadEnd, 'tkhd');
    const rotationDegrees = tkhd ? parseTkhdRotation(view, tkhd) : 0;

    const minf = findDirectChildBox(view, mdia.payloadStart, mdia.payloadEnd, 'minf');
    if (!minf) continue;
    const stbl = findDirectChildBox(view, minf.payloadStart, minf.payloadEnd, 'stbl');
    if (!stbl) continue;
    const stsd = findDirectChildBox(view, stbl.payloadStart, stbl.payloadEnd, 'stsd');
    if (!stsd || stsd.payloadStart + 8 > stsd.payloadEnd) continue;

    const entryCount = Math.min(16, view.getUint32(stsd.payloadStart + 4, false));
    let entryCursor = stsd.payloadStart + 8;
    let matchedWidth = 0;
    let matchedHeight = 0;
    let matchedCodec: ReturnType<typeof parseVisualEntryCodec> = null;
    for (let eIdx = 0; eIdx < Math.max(1, entryCount); eIdx++) {
      const entryBox = readBoxHeader(view, entryCursor, stsd.payloadEnd);
      if (!entryBox) break;
      entryCursor += entryBox.size;
      if (entryBox.payloadStart + 78 > entryBox.payloadEnd) continue;
      const w = view.getUint16(entryBox.payloadStart + 24, false);
      const h = view.getUint16(entryBox.payloadStart + 26, false);
      if (w === 0 || h === 0) continue;
      const parsed = parseVisualEntryCodec(view, bytes, entryBox);
      if (parsed) {
        matchedWidth = w;
        matchedHeight = h;
        matchedCodec = parsed;
        break;
      }
    }
    if (!matchedCodec || matchedWidth === 0 || matchedHeight === 0) continue;
    const codedWidth = matchedWidth;
    const codedHeight = matchedHeight;
    const parsedCodec = matchedCodec;

    const durationSeconds =
      mdhdDurationUnits > 0 ? mdhdDurationUnits / timescale : mvhdDurationSec;
    const isQuarterTurn = rotationDegrees === 90 || rotationDegrees === 270;

    return {
      codec: parsedCodec.codec,
      codecFamily: parsedCodec.codecFamily,
      description: parsedCodec.description,
      codedWidth,
      codedHeight,
      displayWidth: isQuarterTurn ? codedHeight : codedWidth,
      displayHeight: isQuarterTurn ? codedWidth : codedHeight,
      rotationDegrees,
      durationSeconds,
    };
  }
  return null;
}

function parseVisualEntryCodec(
  view: DataView,
  bytes: Uint8Array,
  entryBox: BoxHeader
): {
  codec: string;
  codecFamily: DemuxedMp4VideoTrack['codecFamily'] | 'other';
  description?: Uint8Array;
} | null {
  const childStart = entryBox.payloadStart + 78;
  if (entryBox.type === 'avc1' || entryBox.type === 'avc3') {
    const avcC = findDirectChildBox(view, childStart, entryBox.payloadEnd, 'avcC');
    const description =
      avcC && avcC.payloadEnd > avcC.payloadStart
        ? bytes.slice(avcC.payloadStart, avcC.payloadEnd)
        : undefined;
    return {
      codec: description ? buildAvcCodecString(description) : 'avc1.4d002a',
      codecFamily: 'avc',
      description,
    };
  }
  if (entryBox.type === 'hvc1' || entryBox.type === 'hev1') {
    const hvcC = findDirectChildBox(view, childStart, entryBox.payloadEnd, 'hvcC');
    const description =
      hvcC && hvcC.payloadEnd > hvcC.payloadStart
        ? bytes.slice(hvcC.payloadStart, hvcC.payloadEnd)
        : undefined;
    return {
      codec: description
        ? buildHevcCodecString(description, entryBox.type)
        : `${entryBox.type}.1.6.L120.90`,
      codecFamily: 'hevc',
      description,
    };
  }
  if (entryBox.type === 'vp09') {
    const vpcC = findDirectChildBox(view, childStart, entryBox.payloadEnd, 'vpcC');
    let codec = 'vp09.00.41.08';
    if (vpcC && vpcC.payloadStart + 6 <= vpcC.payloadEnd) {
      const profile = view.getUint8(vpcC.payloadStart + 4);
      const level = view.getUint8(vpcC.payloadStart + 5);
      const bitDepth = (view.getUint8(vpcC.payloadStart + 6) >> 4) & 0x0f;
      codec = `vp09.${String(profile).padStart(2, '0')}.${String(level).padStart(2, '0')}.${String(bitDepth || 8).padStart(2, '0')}`;
    }
    return { codec, codecFamily: 'vp9' };
  }
  if (entryBox.type === 'av01') {
    const av1C = findDirectChildBox(view, childStart, entryBox.payloadEnd, 'av1C');
    let codec = 'av01.0.04M.08';
    if (av1C && av1C.payloadStart + 4 <= av1C.payloadEnd) {
      const seqProfile = (view.getUint8(av1C.payloadStart + 1) >> 5) & 0x07;
      const seqLevel = view.getUint8(av1C.payloadStart + 1) & 0x1f;
      const tier = (view.getUint8(av1C.payloadStart + 2) >> 7) & 0x01;
      const highBitDepth = (view.getUint8(av1C.payloadStart + 2) >> 6) & 0x01;
      const bitDepth = highBitDepth ? 10 : 8;
      codec = `av01.${seqProfile}.${String(seqLevel).padStart(2, '0')}${tier ? 'H' : 'M'}.${String(bitDepth).padStart(2, '0')}`;
    }
    return { codec, codecFamily: 'av1' };
  }
  if (/^[a-zA-Z0-9 _]{4}$/.test(entryBox.type)) {
    return { codec: entryBox.type.trim(), codecFamily: 'other' };
  }
  return null;
}

/**
 * Demux the primary video track sample table from an MP4/MOV ArrayBuffer.
 * Supports standard `stbl` MP4s as well as fragmented MP4s (`moof` / `trun`).
 * Returns null if the file is not an ISO BMFF container with a decodable `moov` video track.
 */
export function demuxMp4VideoTrack(buffer: ArrayBuffer): DemuxedMp4VideoTrack | null {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);
  const limit = bytes.byteLength;

  if (limit < 32) return null;

  const moov = findDirectChildBox(view, 0, limit, 'moov');
  if (!moov) return null;

  const traks = findAllDirectChildBoxes(view, moov.payloadStart, moov.payloadEnd, 'trak');
  for (const trak of traks) {
    const mdia = findDirectChildBox(view, trak.payloadStart, trak.payloadEnd, 'mdia');
    if (!mdia) continue;

    const hdlr = findDirectChildBox(view, mdia.payloadStart, mdia.payloadEnd, 'hdlr');
    if (!hdlr || hdlr.payloadStart + 12 > hdlr.payloadEnd) continue;
    const handlerType = readFourCC(view, hdlr.payloadStart + 8);
    if (handlerType !== 'vide') continue;

    const mdhd = findDirectChildBox(view, mdia.payloadStart, mdia.payloadEnd, 'mdhd');
    let timescale = 90_000;
    let mdhdDurationUnits = 0;
    if (mdhd && mdhd.payloadStart + 20 <= mdhd.payloadEnd) {
      const ver = view.getUint8(mdhd.payloadStart);
      if (ver === 0 && mdhd.payloadStart + 20 <= mdhd.payloadEnd) {
        timescale = view.getUint32(mdhd.payloadStart + 12, false) || 90_000;
        mdhdDurationUnits = view.getUint32(mdhd.payloadStart + 16, false);
      } else if (ver === 1 && mdhd.payloadStart + 32 <= mdhd.payloadEnd) {
        timescale = view.getUint32(mdhd.payloadStart + 20, false) || 90_000;
        const hi = view.getUint32(mdhd.payloadStart + 24, false);
        const lo = view.getUint32(mdhd.payloadStart + 28, false);
        mdhdDurationUnits = hi * 4294967296 + lo;
      }
    }

    const tkhd = findDirectChildBox(view, trak.payloadStart, trak.payloadEnd, 'tkhd');
    const rotationDegrees = tkhd ? parseTkhdRotation(view, tkhd) : 0;
    let trackId = 1;
    if (tkhd && tkhd.payloadStart + 16 <= tkhd.payloadEnd) {
      const tkhdVer = view.getUint8(tkhd.payloadStart);
      trackId =
        tkhdVer === 1 && tkhd.payloadStart + 24 <= tkhd.payloadEnd
          ? view.getUint32(tkhd.payloadStart + 20, false)
          : view.getUint32(tkhd.payloadStart + 12, false);
    }

    const minf = findDirectChildBox(view, mdia.payloadStart, mdia.payloadEnd, 'minf');
    if (!minf) continue;

    const stbl = findDirectChildBox(view, minf.payloadStart, minf.payloadEnd, 'stbl');
    if (!stbl) continue;

    // 1. Parse stsd for codec + decoder description
    const stsd = findDirectChildBox(view, stbl.payloadStart, stbl.payloadEnd, 'stsd');
    if (!stsd || stsd.payloadStart + 8 > stsd.payloadEnd) continue;

    const entryCount = Math.min(16, view.getUint32(stsd.payloadStart + 4, false));
    let entryCursor = stsd.payloadStart + 8;
    let codedWidth = 0;
    let codedHeight = 0;
    let parsedCodec: ReturnType<typeof parseVisualEntryCodec> = null;
    for (let eIdx = 0; eIdx < Math.max(1, entryCount); eIdx++) {
      const entryBox = readBoxHeader(view, entryCursor, stsd.payloadEnd);
      if (!entryBox) break;
      entryCursor += entryBox.size;
      if (entryBox.payloadStart + 78 > entryBox.payloadEnd) continue;
      // VisualSampleEntry: 6 reserved + 2 data_ref_index + 16 predef/reserved + width(u16 at +24) + height(u16 at +26)
      const w = view.getUint16(entryBox.payloadStart + 24, false);
      const h = view.getUint16(entryBox.payloadStart + 26, false);
      if (w === 0 || h === 0) continue;
      const parsed = parseVisualEntryCodec(view, bytes, entryBox);
      if (parsed && parsed.codecFamily !== 'other') {
        codedWidth = w;
        codedHeight = h;
        parsedCodec = parsed;
        break;
      }
    }
    if (!parsedCodec || parsedCodec.codecFamily === 'other' || codedWidth === 0 || codedHeight === 0) continue;
    const { codec, codecFamily, description } = parsedCodec;

    // 2. Parse stsz (sample sizes)
    const stsz = findDirectChildBox(view, stbl.payloadStart, stbl.payloadEnd, 'stsz');
    if (!stsz || stsz.payloadStart + 12 > stsz.payloadEnd) continue;
    const uniformSampleSize = view.getUint32(stsz.payloadStart + 4, false);
    const sampleCount = view.getUint32(stsz.payloadStart + 8, false);
    if (sampleCount > 500_000) continue;

    // Fragmented MP4 fallback (`moof` / `trun` boxes) when `stsz` has 0 samples
    if (sampleCount === 0) {
      const fragSamples = parseFragmentedMp4Samples(
        view,
        moov,
        limit,
        trackId,
        timescale
      );
      if (fragSamples.length > 0) {
        const last = fragSamples[fragSamples.length - 1];
        const fragDurationSec = Math.max(
          mdhdDurationUnits > 0 ? mdhdDurationUnits / timescale : 0,
          (last.timestampUs + last.durationUs) / 1_000_000
        );
        const isQuarterTurn = rotationDegrees === 90 || rotationDegrees === 270;
        return {
          codec,
          codecFamily,
          description,
          codedWidth,
          codedHeight,
          displayWidth: isQuarterTurn ? codedHeight : codedWidth,
          displayHeight: isQuarterTurn ? codedWidth : codedHeight,
          rotationDegrees,
          timescale,
          durationSeconds: fragDurationSec,
          samples: fragSamples,
        };
      }
      continue;
    }

    const sampleSizes = new Uint32Array(sampleCount);
    if (uniformSampleSize > 0) {
      sampleSizes.fill(uniformSampleSize);
    } else {
      if (stsz.payloadStart + 12 + sampleCount * 4 > stsz.payloadEnd) continue;
      for (let i = 0; i < sampleCount; i++) {
        sampleSizes[i] = view.getUint32(stsz.payloadStart + 12 + i * 4, false);
      }
    }

    // 3. Parse stco / co64 (chunk offsets)
    const stco = findDirectChildBox(view, stbl.payloadStart, stbl.payloadEnd, 'stco');
    const co64 = findDirectChildBox(view, stbl.payloadStart, stbl.payloadEnd, 'co64');
    let chunkOffsets: number[] = [];

    if (stco && stco.payloadStart + 8 <= stco.payloadEnd) {
      const chunkCount = view.getUint32(stco.payloadStart + 4, false);
      if (stco.payloadStart + 8 + chunkCount * 4 > stco.payloadEnd) continue;
      chunkOffsets = new Array(chunkCount);
      for (let i = 0; i < chunkCount; i++) {
        chunkOffsets[i] = view.getUint32(stco.payloadStart + 8 + i * 4, false);
      }
    } else if (co64 && co64.payloadStart + 8 <= co64.payloadEnd) {
      const chunkCount = view.getUint32(co64.payloadStart + 4, false);
      if (co64.payloadStart + 8 + chunkCount * 8 > co64.payloadEnd) continue;
      chunkOffsets = new Array(chunkCount);
      for (let i = 0; i < chunkCount; i++) {
        const hi = view.getUint32(co64.payloadStart + 8 + i * 8, false);
        const lo = view.getUint32(co64.payloadStart + 12 + i * 8, false);
        chunkOffsets[i] = hi * 4294967296 + lo;
      }
    } else {
      continue;
    }

    // 4. Parse stsc (sample-to-chunk)
    const stsc = findDirectChildBox(view, stbl.payloadStart, stbl.payloadEnd, 'stsc');
    if (!stsc || stsc.payloadStart + 8 > stsc.payloadEnd) continue;
    const stscCount = view.getUint32(stsc.payloadStart + 4, false);
    if (stsc.payloadStart + 8 + stscCount * 12 > stsc.payloadEnd) continue;

    const stscEntries: { firstChunk: number; samplesPerChunk: number }[] = [];
    for (let i = 0; i < stscCount; i++) {
      const base = stsc.payloadStart + 8 + i * 12;
      stscEntries.push({
        firstChunk: view.getUint32(base, false),
        samplesPerChunk: view.getUint32(base + 4, false),
      });
    }

    // Compute exact file offset for every sample
    const sampleOffsets = new Float64Array(sampleCount);
    let sIdx = 0;
    for (let cIdx = 0; cIdx < chunkOffsets.length && sIdx < sampleCount; cIdx++) {
      const chunkNumber = cIdx + 1;
      let samplesInChunk = stscEntries[0]?.samplesPerChunk ?? 1;
      for (let e = stscEntries.length - 1; e >= 0; e--) {
        if (chunkNumber >= stscEntries[e].firstChunk) {
          samplesInChunk = stscEntries[e].samplesPerChunk;
          break;
        }
      }

      let bytePos = chunkOffsets[cIdx];
      for (let k = 0; k < samplesInChunk && sIdx < sampleCount; k++) {
        sampleOffsets[sIdx] = bytePos;
        bytePos += sampleSizes[sIdx];
        sIdx++;
      }
    }

    if (sIdx < sampleCount) continue;

    // 5. Parse stts (decoding time to sample)
    const stts = findDirectChildBox(view, stbl.payloadStart, stbl.payloadEnd, 'stts');
    if (!stts || stts.payloadStart + 8 > stts.payloadEnd) continue;
    const sttsCount = view.getUint32(stts.payloadStart + 4, false);
    if (stts.payloadStart + 8 + sttsCount * 8 > stts.payloadEnd) continue;

    const sampleDtsUnits = new Float64Array(sampleCount);
    const sampleDurUnits = new Float64Array(sampleCount);
    let dtsCursor = 0;
    let tIdx = 0;
    for (let i = 0; i < sttsCount && tIdx < sampleCount; i++) {
      const count = view.getUint32(stts.payloadStart + 8 + i * 8, false);
      const delta = view.getUint32(stts.payloadStart + 12 + i * 8, false);
      for (let k = 0; k < count && tIdx < sampleCount; k++) {
        sampleDtsUnits[tIdx] = dtsCursor;
        sampleDurUnits[tIdx] = delta;
        dtsCursor += delta;
        tIdx++;
      }
    }

    // 6. Optional ctts (composition time offset for B-frame presentation ordering)
    const ctts = findDirectChildBox(view, stbl.payloadStart, stbl.payloadEnd, 'ctts');
    const sampleCtsOffsets = new Float64Array(sampleCount);
    if (ctts && ctts.payloadStart + 8 <= ctts.payloadEnd) {
      const cttsVer = view.getUint8(ctts.payloadStart);
      const cttsCount = view.getUint32(ctts.payloadStart + 4, false);
      if (ctts.payloadStart + 8 + cttsCount * 8 <= ctts.payloadEnd) {
        let cIdx = 0;
        for (let i = 0; i < cttsCount && cIdx < sampleCount; i++) {
          const count = view.getUint32(ctts.payloadStart + 8 + i * 8, false);
          const off =
            cttsVer === 1
              ? view.getInt32(ctts.payloadStart + 12 + i * 8, false)
              : view.getUint32(ctts.payloadStart + 12 + i * 8, false);
          for (let k = 0; k < count && cIdx < sampleCount; k++) {
            sampleCtsOffsets[cIdx] = off;
            cIdx++;
          }
        }
      }
    }

    // 7. Parse stss (keyframe indices, 1-based)
    const stss = findDirectChildBox(view, stbl.payloadStart, stbl.payloadEnd, 'stss');
    const keyFrames = new Set<number>();
    if (stss && stss.payloadStart + 8 <= stss.payloadEnd) {
      const syncCount = view.getUint32(stss.payloadStart + 4, false);
      if (stss.payloadStart + 8 + syncCount * 4 <= stss.payloadEnd) {
        for (let i = 0; i < syncCount; i++) {
          keyFrames.add(view.getUint32(stss.payloadStart + 8 + i * 4, false) - 1);
        }
      }
    } else {
      // No stss means all frames are sync frames (intra-only)
      for (let i = 0; i < sampleCount; i++) keyFrames.add(i);
    }

    const samples: DemuxedSample[] = [];
    for (let i = 0; i < sampleCount; i++) {
      const off = sampleOffsets[i];
      const sz = sampleSizes[i];
      if (off + sz > limit) break;
      const ptsUnits = Math.max(0, sampleDtsUnits[i] + sampleCtsOffsets[i]);
      const timestampUs = Math.round((ptsUnits / timescale) * 1_000_000);
      const durationUs = Math.max(1000, Math.round((sampleDurUnits[i] / timescale) * 1_000_000));
      samples.push({
        index: i,
        offset: off,
        size: sz,
        timestampUs,
        durationUs,
        isKeyFrame: keyFrames.has(i) || i === 0,
      });
    }

    if (samples.length === 0) continue;

    const totalUnits = Math.max(mdhdDurationUnits, dtsCursor);
    const durationSeconds = totalUnits > 0 ? totalUnits / timescale : samples.length / 30;
    const isQuarterTurn = rotationDegrees === 90 || rotationDegrees === 270;

    return {
      codec,
      codecFamily,
      description,
      codedWidth,
      codedHeight,
      displayWidth: isQuarterTurn ? codedHeight : codedWidth,
      displayHeight: isQuarterTurn ? codedWidth : codedHeight,
      rotationDegrees,
      timescale,
      durationSeconds,
      samples,
    };
  }

  return null;
}

function parseFragmentedMp4Samples(
  view: DataView,
  moov: BoxHeader,
  limit: number,
  targetTrackId: number,
  timescale: number
): DemuxedSample[] {
  let defaultSampleDuration = Math.round(timescale / 30);
  let defaultSampleSize = 0;

  const mvex = findDirectChildBox(view, moov.payloadStart, moov.payloadEnd, 'mvex');
  if (mvex) {
    const trexs = findAllDirectChildBoxes(view, mvex.payloadStart, mvex.payloadEnd, 'trex');
    for (const trex of trexs) {
      if (trex.payloadStart + 24 <= trex.payloadEnd) {
        const tid = view.getUint32(trex.payloadStart + 4, false);
        if (tid === targetTrackId) {
          defaultSampleDuration = view.getUint32(trex.payloadStart + 12, false) || defaultSampleDuration;
          defaultSampleSize = view.getUint32(trex.payloadStart + 16, false);
        }
      }
    }
  }

  const samples: DemuxedSample[] = [];
  const moofs = findAllDirectChildBoxes(view, 0, limit, 'moof');
  let dtsCursorUnits = 0;

  for (const moof of moofs) {
    const trafs = findAllDirectChildBoxes(view, moof.payloadStart, moof.payloadEnd, 'traf');
    for (const traf of trafs) {
      const tfhd = findDirectChildBox(view, traf.payloadStart, traf.payloadEnd, 'tfhd');
      if (!tfhd || tfhd.payloadStart + 8 > tfhd.payloadEnd) continue;

      const tfhdFlags =
        (view.getUint8(tfhd.payloadStart + 1) << 16) |
        (view.getUint8(tfhd.payloadStart + 2) << 8) |
        view.getUint8(tfhd.payloadStart + 3);
      const tfhdTrackId = view.getUint32(tfhd.payloadStart + 4, false);
      if (tfhdTrackId !== targetTrackId) continue;

      let cursor = tfhd.payloadStart + 8;
      let baseDataOffset = moof.start;
      if (tfhdFlags & 0x000001) {
        if (cursor + 8 > tfhd.payloadEnd) continue;
        baseDataOffset =
          view.getUint32(cursor, false) * 4294967296 + view.getUint32(cursor + 4, false);
        cursor += 8;
      }
      if (tfhdFlags & 0x000002) cursor += 4; // sample-description-index
      let fragDefaultDur = defaultSampleDuration;
      if (tfhdFlags & 0x000008) {
        if (cursor + 4 <= tfhd.payloadEnd) fragDefaultDur = view.getUint32(cursor, false);
        cursor += 4;
      }
      let fragDefaultSize = defaultSampleSize;
      if (tfhdFlags & 0x000010) {
        if (cursor + 4 <= tfhd.payloadEnd) fragDefaultSize = view.getUint32(cursor, false);
        cursor += 4;
      }
      if (tfhdFlags & 0x000020) cursor += 4;

      const tfdt = findDirectChildBox(view, traf.payloadStart, traf.payloadEnd, 'tfdt');
      if (tfdt && tfdt.payloadStart + 8 <= tfdt.payloadEnd) {
        const tfdtVer = view.getUint8(tfdt.payloadStart);
        if (tfdtVer === 0) {
          dtsCursorUnits = view.getUint32(tfdt.payloadStart + 4, false);
        } else if (tfdtVer === 1 && tfdt.payloadStart + 12 <= tfdt.payloadEnd) {
          dtsCursorUnits =
            view.getUint32(tfdt.payloadStart + 4, false) * 4294967296 +
            view.getUint32(tfdt.payloadStart + 8, false);
        }
      }

      const truns = findAllDirectChildBoxes(view, traf.payloadStart, traf.payloadEnd, 'trun');
      for (const trun of truns) {
        if (trun.payloadStart + 8 > trun.payloadEnd) continue;
        const trunVer = view.getUint8(trun.payloadStart);
        const trunFlags =
          (view.getUint8(trun.payloadStart + 1) << 16) |
          (view.getUint8(trun.payloadStart + 2) << 8) |
          view.getUint8(trun.payloadStart + 3);
        const count = view.getUint32(trun.payloadStart + 4, false);
        if (count === 0 || count > 100_000) continue;

        let tCur = trun.payloadStart + 8;
        let dataOffset = baseDataOffset;
        if (trunFlags & 0x000001) {
          if (tCur + 4 > trun.payloadEnd) continue;
          dataOffset = baseDataOffset + view.getInt32(tCur, false);
          tCur += 4;
        }
        let firstSampleFlags: number | null = null;
        if (trunFlags & 0x000004) {
          if (tCur + 4 > trun.payloadEnd) continue;
          firstSampleFlags = view.getUint32(tCur, false);
          tCur += 4;
        }

        let bytePos = dataOffset;
        for (let i = 0; i < count; i++) {
          let dur = fragDefaultDur;
          let size = fragDefaultSize;
          let flags = i === 0 && firstSampleFlags !== null ? firstSampleFlags : 0;
          let cto = 0;

          if (trunFlags & 0x000100) {
            if (tCur + 4 > trun.payloadEnd) break;
            dur = view.getUint32(tCur, false);
            tCur += 4;
          }
          if (trunFlags & 0x000200) {
            if (tCur + 4 > trun.payloadEnd) break;
            size = view.getUint32(tCur, false);
            tCur += 4;
          }
          if (trunFlags & 0x000400) {
            if (tCur + 4 > trun.payloadEnd) break;
            flags = view.getUint32(tCur, false);
            tCur += 4;
          }
          if (trunFlags & 0x000800) {
            if (tCur + 4 > trun.payloadEnd) break;
            cto = trunVer === 0 ? view.getUint32(tCur, false) : view.getInt32(tCur, false);
            tCur += 4;
          }

          if (size > 0 && bytePos >= 0 && bytePos + size <= limit) {
            const ptsUnits = Math.max(0, dtsCursorUnits + cto);
            const isSync =
              i === 0 && (trunFlags & 0x000004)
                ? ((flags >> 16) & 0x01) === 0
                : (trunFlags & 0x000400)
                  ? ((flags >> 16) & 0x01) === 0
                  : samples.length === 0;
            samples.push({
              index: samples.length,
              offset: bytePos,
              size,
              timestampUs: Math.round((ptsUnits / timescale) * 1_000_000),
              durationUs: Math.max(1000, Math.round((dur / timescale) * 1_000_000)),
              isKeyFrame: isSync || samples.length === 0,
            });
          }
          bytePos += size;
          dtsCursorUnits += dur;
        }
      }
    }
  }

  return samples;
}
