import type { IncomingMessage, ServerResponse } from 'node:http'
export function paperModel(
  req: IncomingMessage,
  res: ServerResponse,
  transport?: typeof fetch,
): Promise<void>
