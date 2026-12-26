import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

test('every package the app ships with is in the licence list', () => {
  const list = readFileSync('public/third-party-licences.txt', 'utf8')
  const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8')) as
    { packages: Record<string, { dev?: boolean; devOptional?: boolean; optional?: boolean }> }
  const missing = Object.entries(packages)
    .filter(([dir, p]) => dir && !p.dev && !p.devOptional && !p.optional)
    .map(([dir]) => dir.split('node_modules/').pop()!)
    .filter((name) => !list.includes(`\n${name} `))
  assert.deepEqual(missing, [], 'run: npm run licences')
})
