import { infer, config } from './model.mjs'
import { papers } from './data.mjs'
try {
  const result = await infer({ question: papers.A.questions[0], work: 'A' }, config(), {
    variant: 'guided',
  })
  if (!['A1', 'A2', 'A3'].every((id) => result.claims.some((c) => c.id === id)))
    throw Error('missing_sources')
  console.log(
    '成功',
    result.model,
    result.elapsed + 'ms',
    result.claims.map((c) => c.id),
  )
} catch (e) {
  console.error('真实推理检查未通过', e.message)
  process.exitCode = 1
}
