/**
 * Resolves `react` + `react/jsx-runtime` for the offline tests.
 *
 * Order of preference:
 *  1. this package's own `node_modules` (devDependency, works in CI and offline);
 *  2. `DSH_PROFILE_DIR` when set (a path to a DSH profile directory);
 *  3. any profile under `~/.dsh/profiles/*` that ships react (the desktop app's
 *     bundled modules), so the tests also run from a checkout with no install.
 */
import { createRequire } from 'node:module'
import fs from 'node:fs'
import path from 'node:path'

function pick(requireFn, label) {
  try {
    const React = requireFn('react')
    const jsxRuntime = requireFn('react/jsx-runtime')
    if (React === undefined || jsxRuntime === undefined) throw new Error('react resolved without jsx-runtime')
    return { React, jsxRuntime, source: label }
  } catch (error) {
    return { error: `${label}: ${error.message}` }
  }
}

function profileCandidates() {
  const dirs = []
  const explicit = process.env.DSH_PROFILE_DIR
  if (explicit !== undefined && explicit !== '') dirs.push(explicit)
  const home = process.env.HOME
  if (home === undefined || home === '') return dirs
  const profileRoot = path.join(home, '.dsh', 'profiles')
  let names = []
  try {
    names = fs.readdirSync(profileRoot).sort()
  } catch {
    return dirs
  }
  for (const name of names) dirs.push(path.join(profileRoot, name))
  return dirs
}

export function resolveReact() {
  const attempts = []
  const local = pick(createRequire(import.meta.url), 'package node_modules')
  if (local.React !== undefined) return local
  attempts.push(local.error)
  for (const dir of profileCandidates()) {
    const attempt = pick(createRequire(path.join(dir, 'node_modules', 'noop.js')), `profile ${path.basename(dir)}`)
    if (attempt.React !== undefined) return attempt
    attempts.push(attempt.error)
  }
  throw new Error(`cannot resolve react for tests:\n${attempts.join('\n')}\nRun "npm install" in the package, or install the plugin into a DSH profile.`)
}
