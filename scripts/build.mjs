/**
 * Zero-dependency bundler for the browser half.
 *
 * DSH loads exactly one `client.js` per bundle, so the sources in `src/` are
 * plain fragments that share one factory scope; the builder concatenates them
 * in dependency order and writes the single-file artifact the Host serves.
 * There is no transpiler, no import statement and no runtime module registry:
 * a fragment is just a slice of one function body.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

const root = path.dirname(fileURLToPath(new URL('../package.json', import.meta.url)))

/** Concatenation order: later fragments may call earlier ones at render time. */
const ORDER = [
  '00-head.js',
  '10-i18n.js',
  '20-model.js',
  '30-layout.js',
  '40-sched.js',
  '45-queue.js',
  '50-styles.js',
  '60-row.js',
  '70-approval.js',
  '75-approval-ui.js',
  '78-question.js',
  '80-board.js',
  '81-feedback.js',
  '82-queue-ui.js',
  '83-command.js',
  '84-ask.js',
  '85-icon.js',
  '86-sound.js',
  '87-reminders.js',
  '90-plugin.js',
]

const chunks = []
for (const name of ORDER) {
  const file = path.join(root, 'src', name)
  let text
  try {
    text = await readFile(file, 'utf8')
  } catch (error) {
    process.stderr.write(`[build] missing fragment ${name}: ${error.message}\n`)
    process.exitCode = 1
    throw error
  }
  const trimmed = text.replace(/\s+$/, '')
  if (trimmed.includes('import ') || /\bexport\b/.test(trimmed)) {
    process.stderr.write(`[build] ${name} must not use import/export; fragments share one scope\n`)
    process.exitCode = 1
  }
  chunks.push(trimmed)
}

const pkg = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8'))
const output = `${chunks.join('\n\n')}\n`.replaceAll('__RADAR_VERSION__', pkg.version)
const target = path.join(root, 'client.js')
const previous = await readFile(target, 'utf8').catch(() => '')
if (previous !== output) {
  await writeFile(target, output)
  process.stdout.write(`[build] client.js updated (${output.length} bytes)\n`)
} else {
  process.stdout.write('[build] client.js already up to date\n')
}
