import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { crc32 } from 'node:zlib'

// Нейтральный формат для сравнения клиентов. Каталоги профилей не читаются.
const dir = process.argv[2]
if (!dir) throw new Error('Укажите новый каталог для тестовых данных')
mkdirSync(dir)

const checksums = []
function save(name, bytes) {
  writeFileSync(join(dir, name), bytes, { flag: 'wx' })
  checksums.push(createHash('sha256').update(bytes).digest('hex') + '  ' + name)
}

// Пишем несжатый блок DEFLATE, чтобы байты PNG не зависели от версии zlib.
function uint(value) {
  const bytes = Buffer.alloc(4)
  bytes.writeUInt32BE(value)
  return bytes
}
function chunk(name, data) {
  const body = Buffer.concat([Buffer.from(name), data])
  return Buffer.concat([uint(data.length), body, uint(crc32(body))])
}
const pixels = Buffer.alloc(321 * 180)
let a = 1, b = 0
for (let i = 0; i < pixels.length; i++) {
  const x = i % 321
  const y = Math.floor(i / 321)
  pixels[i] = x === 0 ? 0 : (x + y) % 256
  a = (a + pixels[i]) % 65521
  b = (b + a) % 65521
}
const header = Buffer.from([0x78, 1, 1, 0, 0, 0, 0])
header.writeUInt16LE(pixels.length, 3)
header.writeUInt16LE(65535 - pixels.length, 5)
save('gradient.png', Buffer.concat([
  Buffer.from('89504e470d0a1a0a', 'hex'),
  chunk('IHDR', Buffer.concat([uint(320), uint(180), Buffer.from([8, 0, 0, 0, 0])])),
  chunk('IDAT', Buffer.concat([header, pixels, uint(b * 65536 + a)])),
  chunk('IEND', Buffer.alloc(0)),
]))
const answers = [
  'Пример вычисления\n\n```go\nfmt.Println(2 + 2)\n```',
  '| Город | Число |\n| --- | ---: |\n| Казань | 4 |',
  '![Тестовое изображение](gradient.png)',
  '## Длинный ответ\n\n' + 'Перенос строки в узком окне. '.repeat(64),
  'Готово.',
]
for (const count of [1, 2, 10]) {
  const profiles = Array.from({ length: count }, (_, i) => ({
    id: 'test-' + (i + 1),
    name: 'Профиль ' + (i + 1),
    chats: [100, 10000].map(size => ({
      id: 'p' + (i + 1) + '-' + size,
      source: 'messages-' + size + '.json',
    })),
  }))
  assert.equal(new Set(profiles.map(p => p.id)).size, count)
  save('profiles-' + count + '.json', JSON.stringify(profiles) + '\n')
}
for (const size of [100, 10000]) {
  const messages = Array.from({ length: size }, (_, i) => ({
    id: i + 1,
    role: i % 2 ? 'assistant' : 'user',
    text: i % 2 ? answers[Math.floor(i / 2) % answers.length] : 'Задание ' + (i / 2 + 1),
    attachments: i % 10 === 5 ? ['gradient.png'] : [],
  }))
  assert.equal(messages.filter(m => m.attachments.length).length, size / 10)
  save('messages-' + size + '.json', JSON.stringify(messages) + '\n')
}
save('SHA256SUMS', checksums.join('\n') + '\n')
