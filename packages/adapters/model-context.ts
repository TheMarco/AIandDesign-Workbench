import {closeSync, openSync, readFileSync, readSync, statSync} from 'node:fs';
import path from 'node:path';

// Mirror the keys checked by the MLX worker, which independently tokenizes
// the formatted conversation before generation.
export function mlxContext(directory: string): number | undefined {
  try {
    const file = path.join(directory, 'config.json');
    if (statSync(file).size > 2 ** 20) return;
    const config = JSON.parse(readFileSync(file, 'utf8'));
    const text = config.text_config ?? config;
    return [text.max_position_embeddings, text.max_text_length, text.max_seq_len]
      .find(value => Number.isSafeInteger(value) && value > 0);
  } catch { return undefined; }
}

// Read only early GGUF v2/v3 metadata during discovery. Don't scan tensors
// or trust a context_length string embedded inside some other metadata value.
export function ggufContext(file: string) {
  return ggufNumber(file, '.context_length');
}

export function ggufMtp(file: string) {
  return (ggufNumber(file, '.nextn_predict_layers') ?? 0) > 0;
}

function ggufNumber(file: string, suffix: string): number | undefined {
  let fd: number | undefined;
  try {
    fd = openSync(file, 'r');
    const header = Buffer.allocUnsafe(65536);
    const data = header.subarray(0, readSync(fd, header, 0, header.length, 0));
    if (data.toString('ascii', 0, 4) !== 'GGUF' || ![2, 3].includes(data.readUInt32LE(4))) return;
    let offset = 16;
    function take(bytes: number) {
      const start = offset;
      offset += bytes;
      if (offset > data.length) throw new RangeError('End of metadata prefix');
      return start;
    }
    const u32 = () => data.readUInt32LE(take(4));
    const u64 = () => Number(data.readBigUInt64LE(take(8)));
    function string() {
      const start = take(u64());
      return data.toString('utf8', start, offset);
    }
    // Fixed-size value widths indexed by gguf_type. Strings and arrays vary.
    const widths = [1, 1, 2, 2, 4, 4, 4, 1, 0, 0, 8, 8, 8];
    const count = u64();
    let architecture: string | undefined;
    const values = new Map<string, number>();
    for (let i = 0; i < count; i++) {
      const key = string(), type = u32();
      if (key === 'general.architecture' && type === 8) architecture = string();
      else if (key.endsWith(suffix) && (type === 4 || type === 10)) {
        values.set(key, type === 4 ? u32() : u64());
      } else {
        const item = type === 9 ? u32() : type;
        const n = type === 9 ? u64() : 1;
        if (item === 8) {
          for (let j = 0; j < n; j++) take(u64());
        } else if (widths[item]) take(n * widths[item]);
        else return;
      }
      const limit = architecture && values.get(architecture + suffix);
      if (limit && limit <= 0x7fffffff) return limit;
    }
  } catch { return undefined; }
  finally { if (fd !== undefined) closeSync(fd); }
}
