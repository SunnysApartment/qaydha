// Writes public/third-party-licences.txt: the licence of every package the app ships with. Run it after changing
// dependencies: npm run licences
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'

const { packages } = JSON.parse(readFileSync('package-lock.json', 'utf8'))
const byText = new Map() // many packages share one text: print it once, under all their names
for (const [dir, p] of Object.entries(packages)) {
  if (!dir || p.dev || p.devOptional || !existsSync(dir)) continue
  const files = readdirSync(dir).filter((f) => /^(licen[cs]e|notice)/i.test(f)).sort()
  const text = files.map((f) => readFileSync(`${dir}/${f}`, 'utf8').replace(/\r\n/g, '\n').trim()).join('\n\n')
    || `(The package has no licence file. Its package.json says: ${p.license}.)`
  byText.set(text, [...(byText.get(text) ?? []), `${dir.split('node_modules/').pop()} ${p.version} (${p.license})`])
}
const line = '-'.repeat(80)
writeFileSync('public/third-party-licences.txt', [
  'Qaydha is built with the open source packages below. Thank you to everyone who made them.',
  ...[...byText].map(([text, names]) => `${line}\n${[...new Set(names)].sort().join('\n')}\n\n${text}`),
].join('\n\n') + '\n')
