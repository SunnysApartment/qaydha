import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fillServiceWorker, versionOf } from './fill.ts'

const TEMPLATE = "const VERSION = '__VERSION__'\nconst FILES = __FILES__\n"

test('fillServiceWorker: __FILES__ becomes the JSON array of files, in the order given', () => {
  const out = fillServiceWorker(TEMPLATE, ['index.html', 'assets/a.js'], '1a2b3c4d')
  assert.ok(out.includes(JSON.stringify(['index.html', 'assets/a.js'])))
})

test('fillServiceWorker: __VERSION__ becomes the given version and no placeholder is left', () => {
  const out = fillServiceWorker(TEMPLATE, ['index.html'], '1a2b3c4d')
  assert.ok(out.includes("'1a2b3c4d'"))
  assert.equal(/__\w+__/.test(out), false)
})

test('fillServiceWorker: file names are inserted literally, even with $& in them', () => {
  const out = fillServiceWorker(TEMPLATE, ['a$&b.js'], '1a2b3c4d')
  assert.ok(out.includes('["a$&b.js"]'))
})

test('versionOf: the same names and contents give the same 8-hex version', () => {
  const v = versionOf(['index.html', '<html>', 'icon.png', new Uint8Array([1, 2, 3])])
  assert.match(v, /^[0-9a-f]{8}$/)
  assert.equal(versionOf(['index.html', '<html>', 'icon.png', new Uint8Array([1, 2, 3])]), v)
})

test("versionOf: changing only a file's content changes the version", () => {
  assert.notEqual(versionOf(['icon.png', new Uint8Array([1, 2, 3])]), versionOf(['icon.png', new Uint8Array([1, 2, 4])]))
  assert.notEqual(versionOf(['index.html', '<html lang="en">']), versionOf(['index.html', '<html lang="ar">']))
  // Part boundaries count: moving text from one file to the next is a different build.
  assert.notEqual(versionOf(['ab', 'c']), versionOf(['a', 'bc']))
})
