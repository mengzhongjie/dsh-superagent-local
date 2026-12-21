import { afterEach, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent, ModelSelection } from '@deepseek-ai/dsh-agent'
import { ReasoningEffortId } from '@deepseek-ai/dsh-llm'
import { initializeRoleModel } from '../src/app/role-models.ts'

const contexts: Context[] = []
afterEach(async () => { await Promise.all(contexts.splice(0).map(ctx => ctx.fiber.dispose())); vi.restoreAllMocks() })
type Recorded = { type: string; data: unknown }
async function fixture() {
  const ctx = new Context(); contexts.push(ctx)
  const resolve = vi.fn(async (value: ModelSelection) => value)
  const flush = vi.fn(async () => {})
  ctx.reflect.provide('llm', { resolveCallConfig: resolve })
  ctx.reflect.provide('sessionPersistence', { flush })
  const events: Recorded[] = []
  let header: { config: ModelSelection } | undefined
  const session = {
    snapshotEvents: () => events,
    requestHeader: () => header,
    append: (type: string, data: unknown) => {
      if (type === 'request/header') header = data as { config: ModelSelection }
      events.push({ type, data })
    },
  }
  const agent = { session } as unknown as Agent
  const record = (selection: ModelSelection) => { header = { config: selection } }
  return { ctx, agent, resolve, flush, events, record }
}

it('seeds a pending model selection for a new Session without changing the global default', async () => {
  const { ctx, agent, resolve, flush, events } = await fixture()
  const selected = { provider: 'worker-provider', model: 'worker-model', reasoningEffort: ReasoningEffortId('low') }
  await initializeRoleModel(ctx, agent, { provider: 'worker-provider', model: 'worker-model', reasoningEffort: 'low' })
  expect(resolve).toHaveBeenCalledWith({ provider: 'worker-provider', model: 'worker-model', reasoningEffort: ReasoningEffortId('low') })
  expect(events).toEqual([{ type: 'model/selection', data: selected }])
  expect(flush).toHaveBeenCalledOnce()
})

it.each(['header', 'selection'] as const)('preserves a resumed Session with an existing %s', async kind => {
  const { ctx, agent, resolve, flush } = await fixture()
  const existing = { provider: 'existing', model: 'keep' }
  if (kind === 'header') agent.session.append('request/header', { header: { config: existing }, reason: 'initial' })
  else agent.session.append('model/selection', existing)
  await initializeRoleModel(ctx, agent, { provider: 'worker', model: 'new' })
  expect(resolve).not.toHaveBeenCalled()
  expect(flush).not.toHaveBeenCalled()
})

it('leaves an unset role to inherit the host default', async () => {
  const { ctx, agent, resolve, flush, events } = await fixture()
  await initializeRoleModel(ctx, agent, null)
  expect(resolve).not.toHaveBeenCalled()
  expect(flush).not.toHaveBeenCalled()
  expect(events).toEqual([])
})

it('fails an unavailable route before recording a selection', async () => {
  const { ctx, agent, resolve, flush, events } = await fixture()
  resolve.mockRejectedValueOnce(new Error('unknown provider'))
  await expect(initializeRoleModel(ctx, agent, { provider: 'unknown', model: 'x' })).rejects.toThrow('unknown provider')
  expect(events).toEqual([])
  expect(flush).not.toHaveBeenCalled()
})
