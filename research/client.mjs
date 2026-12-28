const labels = {
  unconfigured: '服务端未配置密钥或模型',
  auth: '模型认证失败，请检查密钥权限',
  balance: '模型服务余额不足',
  limit: '服务繁忙或达到调用上限',
  model: '服务地址或模型名称有误',
  config: '请检查服务端配置',
  provider: '模型服务未正常响应',
  network: '无法连接模型服务',
  format: '模型未返回约定的 JSON',
  timeout: '模型请求超时',
  evidence: '观点和证据未通过一致性检查',
  input: '输入无效',
  origin: '请通过本机科研入口访问',
}
export async function status() {
  if (location.protocol === 'file:')
    return { enabled: false, reason: '离线文件仅支持本地演示。请启动科研服务以使用模型。' }
  try {
    const r = await fetch('/api/status', { cache: 'no-store' })
    if (r.ok) return { ...(await r.json()), reason: labels.unconfigured }
    return { enabled: false, reason: labels[(await r.json()).error] || labels.network }
  } catch {
    return { enabled: false, reason: '科研服务不可用，本地演示仍然可用。' }
  }
}
export async function ask(input, signal) {
  const r = await fetch('/api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Research-Client': '1' },
    body: JSON.stringify(input),
    signal: AbortSignal.any([signal, AbortSignal.timeout(42500)]),
  }).catch(() => null)
  if (!r) throw new Error(labels.network)
  const data = await r.json().catch(() => null)
  if (!r.ok || data?.mode !== 'model')
    throw Object.assign(new Error(labels[data?.error] || labels.network), {
      code: data?.error,
      rawAction: data?.rawAction,
    })
  return data
}
