import { promises as fs } from 'node:fs';
import path from 'node:path';
import { hlsAttributes } from './download-hls';

const localFile = (folder: string, name: string) => {
  if (!/^[a-zA-Z0-9.-]+$/.test(name) || name === '.' || name === '..') throw new Error('Invalid saved playlist path');
  return path.join(folder, name);
};
type Piece = { file: string; key?: Buffer; iv?: Buffer };
/** Interpret a saved VOD playlist using only local resources and identity keys. */
export async function localHlsPieces(folder: string, entry: string): Promise<Piece[]> {
  const text = await fs.readFile(localFile(folder, entry), 'utf8');
  if (!text.startsWith('#EXTM3U') || !text.includes('#EXT-X-ENDLIST')) throw new Error('Invalid saved VOD playlist');
  const pieces: Piece[] = [];
  let key: Buffer | undefined, explicitIv: Buffer | undefined, sequence = 0n;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) sequence = BigInt(line.slice(22));
    if (line.startsWith('#EXT-X-KEY:')) {
      const attributes = hlsAttributes(line);
      if (attributes.get('METHOD') === 'NONE') { key = undefined; explicitIv = undefined; continue; }
      if (attributes.get('METHOD') !== 'AES-128' || (attributes.get('KEYFORMAT') ?? 'identity') !== 'identity') throw new Error('Unsupported saved encryption');
      key = await fs.readFile(localFile(folder, attributes.get('URI') ?? ''));
      if (key.length !== 16) throw new Error('Invalid saved identity key');
      const value = attributes.get('IV');
      if (value && !/^0x[0-9a-fA-F]{1,32}$/.test(value)) throw new Error('Invalid saved initialization vector');
      explicitIv = value ? Buffer.from(value.slice(2).padStart(32, '0'), 'hex') : undefined;
    } else if (line.startsWith('#EXT-X-MAP:')) {
      const attributes = hlsAttributes(line);
      if (key && !explicitIv) throw new Error('Encrypted initialization map requires an explicit IV');
      pieces.push({ file: localFile(folder, attributes.get('URI') ?? ''), key, iv: explicitIv });
    } else if (line && !line.startsWith('#')) {
      const encoded = sequence.toString(16);
      if (sequence < 0n || encoded.length > 32) throw new Error('Invalid saved media sequence');
      pieces.push({ file: localFile(folder, line), key, iv: key ? explicitIv ?? Buffer.from(encoded.padStart(32, '0'), 'hex') : undefined });
      sequence++;
    }
  }
  return pieces;
}
