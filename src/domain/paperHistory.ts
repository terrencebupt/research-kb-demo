import report from '../../docs/research/regression-70.md?raw'
import { previousBad } from './paperBench'
// Read the archived postmortem, keeping historical observations out of current scores.
const cells = report.split('\n').map((line) => line.split('|').map((c) => c.trim()))
export const historyNotes = previousBad.flatMap((id) => {
  const row = cells.find((parts) => parts[1] === id)
  return row ? [{ id, cause: row[2], fix: row[3], outcome: row[4] }] : []
})
