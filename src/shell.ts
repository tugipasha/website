import { MeshoptDecoder } from 'meshoptimizer/decoder'

// Seven uint32s, then the meshopt vertex and triangle streams. The index
// order is shell, lining, rims, local crack, remaining gold ribbons.
export async function decodeShell(bytes: Uint8Array) {
  await MeshoptDecoder.ready
  const header = new Uint32Array(bytes.buffer, bytes.byteOffset, 7)
  const [n, count, outer, seams, size, walls, local] = header
  if (
    !n ||
    n > 3000000 ||
    !count ||
    count > 12000000 ||
    !outer ||
    outer + seams + walls > count ||
    local > seams ||
    !size ||
    header.byteLength + size >= bytes.byteLength
  )
    throw new Error('Model dosyası geçersiz.')
  const packed = new Int16Array(n * 12),
    index = new Uint32Array(count)
  const start = header.byteLength
  MeshoptDecoder.decodeVertexBuffer(
    new Uint8Array(packed.buffer),
    n,
    24,
    bytes.subarray(start, start + size),
  )
  MeshoptDecoder.decodeIndexBuffer(new Uint8Array(index.buffer), count, 4, bytes.subarray(start + size))
  return { packed, index, outer, seams, walls, local }
}
