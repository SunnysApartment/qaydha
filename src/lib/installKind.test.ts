import { test } from 'node:test'
import assert from 'node:assert/strict'
import { installKind, isIosSafari } from './installKind.ts'

const IPHONE_SAFARI = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1'
const IPAD_DESKTOP_MODE = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Safari/605.1.15'
const ANDROID_CHROME = 'Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Mobile Safari/537.36'
const IPHONE_CHROME = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/141.0.0.0 Mobile/15E148 Safari/604.1'

test('installKind: running installed (standalone) is always installed', () => {
  assert.equal(installKind({ standalone: true, ios: true, prompt: true }), 'installed')
  assert.equal(installKind({ standalone: true, ios: false, prompt: true }), 'installed')
})

test('installKind: a captured install prompt wins, otherwise iOS Safari shows the steps, otherwise the browser menu', () => {
  assert.equal(installKind({ standalone: false, ios: false, prompt: true }), 'prompt')
  assert.equal(installKind({ standalone: false, ios: true, prompt: false }), 'ios')
  assert.equal(installKind({ standalone: false, ios: false, prompt: false }), 'menu')
})

test('isIosSafari: iPhone Safari and iPadOS Safari (desktop UA with touch) are iOS; Mac and Android are not', () => {
  assert.equal(isIosSafari(IPHONE_SAFARI, 5), true)
  assert.equal(isIosSafari(IPAD_DESKTOP_MODE, 5), true)
  assert.equal(isIosSafari(IPAD_DESKTOP_MODE, 0), false)
  assert.equal(isIosSafari(ANDROID_CHROME, 5), false)
})

test('isIosSafari: other iOS browsers are not shown the Safari steps', () => {
  assert.equal(isIosSafari(IPHONE_CHROME, 5), false)
})
