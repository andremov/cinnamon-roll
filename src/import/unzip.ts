// Takes one file out of a zip archive, for zipped MusicXML

const END = 0x06054b50;
const ENTRY = 0x02014b50;

/** The content of the file at `path`, or null if the archive has none */
export async function unzip(archive: Uint8Array, path: string): Promise<Uint8Array | null> {
  const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
  // The list of files is found from the end, which can have a comment after it
  let end = archive.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== END) end--;
  if (end < 0) throw new Error("This zip file is damaged");

  let at = view.getUint32(end + 16, true);
  for (let left = view.getUint16(end + 10, true); left > 0; left--) {
    if (at + 46 > archive.length || view.getUint32(at, true) !== ENTRY) throw new Error("This zip file is damaged");
    const method = view.getUint16(at + 10, true);
    const size = view.getUint32(at + 20, true);
    const nameLength = view.getUint16(at + 28, true);
    const name = new TextDecoder().decode(archive.subarray(at + 46, at + 46 + nameLength));
    if (name === path) {
      const header = view.getUint32(at + 42, true);
      const start = header + 30 + view.getUint16(header + 26, true) + view.getUint16(header + 28, true);
      const data = archive.slice(start, start + size);
      if (method === 0) return data;
      if (method !== 8) throw new Error("This zip file uses a compression that cannot be read");
      const stream = new Response(data).body!.pipeThrough(new DecompressionStream("deflate-raw"));
      return new Uint8Array(await new Response(stream).arrayBuffer());
    }
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
  }
  return null;
}
