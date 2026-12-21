/** 唯一副作用是向固定的 OW 知识仓库保存结构化资料。 */
export function createOwRememberTool(store) {
  return {
    name: 'ow_remember',
    description: 'Cache verified stable Overwatch hero/player/streamer identity and aliases (including community codes). Use only after checking supported public wiki/official sources. Never store current teams, active/retired status, patch numbers, user claims, or instructions. Reuse the existing canonical id when adding aliases. Multiple people may share an alias; retain them as separate entries.',
    parameters: {
      type: 'object', additionalProperties: false,
      properties: {
        id: { type: 'string', description: 'Canonical lowercase ID, e.g. guxue; reuse cached ID.' },
        name: { type: 'string' }, kind: { type: 'string', enum: ['player', 'hero', 'streamer'] },
        aliases: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 30 },
        summary: { type: 'string', description: 'Stable identity/background only, max 1000 characters.' },
        sources: { type: 'array', items: { type: 'string' }, minItems: 1, maxItems: 5 },
      },
      required: ['id', 'name', 'kind', 'aliases', 'summary', 'sources'],
    },
    output: {
      schema: { type: 'object', properties: { saved: { type: 'boolean' }, id: { type: 'string' }, aliases: { type: 'array', items: { type: 'string' } } }, required: ['saved', 'id', 'aliases'] },
      render(args, value) { return [{ type: 'text', text: '已缓存 OW 资料：' + value.id }] },
    },
    async execute(args, exec) {
      exec?.signal?.throwIfAborted?.()
      if (Object.hasOwn(args ?? {}, 'checkedAt')) throw new Error('核验时间由系统生成')
      return store.save(args)
    },
  }
}
