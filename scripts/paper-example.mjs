// The CLI and the guided page use the same frozen examples. No SDK, database or API key.
import assert from 'node:assert/strict'
import { cases, faults, score, errors } from '../research/evaluation.mjs'
import { evidence, sourceFor } from '../research/data.mjs'

const run = (id) => score(cases.find((c) => c.id === id))
console.log('本地示例 · 固定公开证据 · 未调用模型')
for (const id of ['A01', 'B01', 'A10']) {
  const r = run(id)
  assert.equal(r.pass, true, id)
  console.log('\n' + id + '  ' + r.c.question + '\n' + r.output.message)
  for (const claim of r.output.claims) {
    const dest = claim.dest
    assert.equal(sourceFor(dest).doi.length > 0, true)
    assert.equal(claim.version, evidence[dest].version)
    console.log('  [' + dest + '] ' + claim.text)
    console.log(
      '       ' +
        sourceFor(dest).name +
        ' · ' +
        evidence[dest].loc +
        ' · ' +
        evidence[dest].detail +
        ' · DOI ' +
        sourceFor(dest).doi,
    )
  }
}
console.log('\n错引测试 · 仅修改回答副本')
for (const fault of faults) {
  const c = cases.find((c) => c.id === fault.base_case)
  assert.equal(score(c).pass, true)
  const mutated = score(c, fault)
  assert.deepEqual(mutated.errors, [fault.expected_error], fault.id)
  console.log(
    fault.id +
      '  ' +
      fault.source +
      ' → ' +
      (fault.replace_with || '移除') +
      '  ' +
      errors[mutated.errors[0]],
  )
}
console.log('已检出 ' + faults.length + ' / ' + faults.length + ' 种错误')
