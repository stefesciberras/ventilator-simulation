import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const suites = JSON.parse(readFileSync(new URL('./regression-suites.json', import.meta.url)))
const suite = process.argv[2]
if (!Object.hasOwn(suites, suite)) throw new Error('Expected core, session-v2 or geometry')

const groups = suite === 'core' ? ['core', 'session-v2'] : [suite]
const tests = groups.flatMap(group => {
  const files = suites[group]
  if (!Array.isArray(files) || !files.length) throw new Error(`Missing regression scripts: ${group}`)
  return files
})
if (new Set(tests).size !== tests.length) throw new Error('Duplicate regression script')

const elapsed = start => `${((performance.now() - start) / 1000).toFixed(3)}s`
const start = performance.now()
for (const [index, file] of tests.entries()) {
  const label = `[regression ${index + 1}/${tests.length}] scripts/${file}`
  console.log(`${label} START`)
  const testStart = performance.now()
  const { status, signal, error } = spawnSync(process.execPath, [
    fileURLToPath(new URL(file, import.meta.url)),
  ], { stdio: 'inherit' })
  if (status !== 0 || error || signal) {
    console.error(`${label} FAIL ${elapsed(testStart)} (${error?.message ?? signal ?? `exit ${status}`})`)
    process.exitCode = status || 1
    break
  }
  console.log(`${label} PASS ${elapsed(testStart)}`)
}
console.log(`[regression] ${suite} ${process.exitCode ? 'FAIL' : 'PASS'} ${elapsed(start)}`)
