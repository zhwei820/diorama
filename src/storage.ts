import { type Item } from './items'
import { type LightState } from './lighting'
import { type Settings } from './tools'

const KEY = 'diorama.garden.v1'

export interface SavedGarden {
  islandSeed: number
  ground: Uint8Array
  items: Item[]
  light: LightState
  settings: Settings
}

async function pipe(data: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream) {
  const body = new Blob([data]).stream().pipeThrough(stream)
  return new Uint8Array(await new Response(body).arrayBuffer())
}

function toBase64(bytes: Uint8Array) {
  const parts: string[] = []
  // 分块：一次性展开大数组会撑爆调用栈
  for (let i = 0; i < bytes.length; i += 8192) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + 8192)))
  }
  return btoa(parts.join(''))
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0))

/** 地表原始数据 1MB，localStorage 上限约 5MB 字符，所以压缩后再存。 */
export async function saveGarden(garden: SavedGarden) {
  const packed = await pipe(new Uint8Array(garden.ground), new CompressionStream('gzip'))
  localStorage.setItem(KEY, JSON.stringify({ ...garden, ground: toBase64(packed) }))
}

/** 没有存档返回 null；存档损坏则抛错，由调用方决定怎么告知玩家。 */
export async function loadGarden(): Promise<SavedGarden | null> {
  const text = localStorage.getItem(KEY)
  if (!text) return null
  const raw = JSON.parse(text)
  return { ...raw, ground: await pipe(fromBase64(raw.ground), new DecompressionStream('gzip')) }
}
