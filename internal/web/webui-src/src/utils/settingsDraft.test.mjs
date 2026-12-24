import assert from 'node:assert/strict'
import {
  buildActiveModelTestPayload,
  cloneSettingsDraft,
  createSettingsDraft,
  diffSettingsDraft,
  modelReferencesInDraft,
  removeModelWithReplacement,
  resolveDraftModelName,
  switchActiveProvider,
  validateSettingsDraft,
} from './settingsDraft.ts'

const baseSettings = {
  language: 'vi',
  bookLanguage: 'en',
  globalLanguage: 'vi',
  style: 'default',
  styles: ['default', 'fantasy', 'romance', 'suspense'],
  contextWindow: 0,
  reasoningEffort: 'medium',
  roles: {
    writer: { provider: 'deepseek', model: 'deepseek-v4-flash', reasoning_effort: 'high' },
    editor: {
      provider: 'deepseek',
      model: 'model-b',
      fallbacks: [{ provider: 'deepseek', model: 'deepseek-v4-flash' }],
    },
  },
  budget: { book_usd: 10, warn_ratio: 0.8, hard_stop: false },
  notify: { enabled: true, command: '', events: [] },
  disableUpdateCheck: false,
}

const baseConfig = {
  DefaultProvider: 'deepseek',
  DefaultModel: 'deepseek-v4-flash',
  ConfigPath: '/tmp/config.json',
  References: {},
  Providers: [
    {
      Name: 'deepseek',
      Type: 'openai',
      API: 'chat',
      BaseURL: 'https://api.deepseek.invalid/v1',
      Models: [
        { name: 'deepseek-v4-flash', context_window: 128000 },
        { name: 'model-b', context_window: 64000 },
      ],
      HasAPIKey: true,
      APIKeyHint: 'sk-1******5678',
      RequiresAPIKey: true,
    },
    {
      Name: 'backup',
      Type: 'openai',
      API: 'chat',
      BaseURL: 'https://backup.invalid/v1',
      Models: [{ name: 'backup-model' }],
      HasAPIKey: true,
      APIKeyHint: 'sk-b******9999',
      RequiresAPIKey: true,
    },
  ],
}

// 1. Clean draft has zero changes.
const origin = createSettingsDraft(baseSettings, baseConfig, 'auto', true)
assert.equal(diffSettingsDraft(origin, cloneSettingsDraft(origin)).isDirty, false)
assert.equal(diffSettingsDraft(origin, cloneSettingsDraft(origin)).dirtyCount, 0)

// 2. S4: edit then revert returns clean draft.
{
  const d = cloneSettingsDraft(origin)
  d.bookLanguage = 'ja'
  d.providers.deepseek.models[0].name = 'deepseek-flash'
  assert.equal(diffSettingsDraft(origin, d).isDirty, true)
  assert.equal(diffSettingsDraft(origin, d).dirtyCount, 2)
  d.bookLanguage = 'en'
  d.providers.deepseek.models[0].name = 'deepseek-v4-flash'
  assert.equal(diffSettingsDraft(origin, d).isDirty, false)
  assert.equal(diffSettingsDraft(origin, d).dirtyCount, 0)
}

// 3. L1 / S5: rename emits Renames without polluting untouched roles/defaultSelection.
{
  const d = cloneSettingsDraft(origin)
  d.providers.deepseek.models[0].name = 'deepseek-flash'
  const diff = diffSettingsDraft(origin, d)
  assert.deepEqual(diff.dirtySections, ['providers'])
  assert.equal(diff.payload.defaultSelection, undefined)
  assert.equal(diff.payload.roles, undefined)
  assert.deepEqual(diff.payload.providers?.[0].renames, [
    { from: 'deepseek-v4-flash', to: 'deepseek-flash' },
  ])
  assert.equal(resolveDraftModelName(d, 'deepseek', 'deepseek-v4-flash'), 'deepseek-flash')
}

// 4. L2 & L6: switching active provider keeps unsaved provider edits & clears activeModel.
{
  let d = cloneSettingsDraft(origin)
  d.providers.deepseek.baseURL = 'https://edited.invalid/v1'
  d.providers.deepseek.apiKeyAction = 'replace'
  d.providers.deepseek.apiKey = 'sk-new-draft-key'
  d = switchActiveProvider(d, 'backup')
  assert.equal(d.activeProvider, 'backup')
  assert.equal(d.activeModel, '')
  assert.equal(d.providers.deepseek.baseURL, 'https://edited.invalid/v1')
  assert.equal(d.providers.deepseek.apiKey, 'sk-new-draft-key')
  const issues = validateSettingsDraft(origin, d, { isRunning: false })
  assert.equal(issues[0].code, 'model_required')
  assert.equal(issues[0].section, 'models')
  assert.equal(issues[0].field, 'activeModel')
}

// 5. L3 / Rule 5: changing only budget sends only budget.
{
  const d = cloneSettingsDraft(origin)
  d.budget.book_usd = 25
  const diff = diffSettingsDraft(origin, d)
  assert.deepEqual(Object.keys(diff.payload), ['budget'])
  assert.deepEqual(diff.dirtySections, ['budget'])
}

// 6. L5: active connection test uses activeModel (model-b), not models[0], with draft URL & rename.
{
  const d = cloneSettingsDraft(origin)
  d.activeModel = 'model-b'
  d.providers.deepseek.baseURL = 'https://draft-probe.invalid/v1'
  const testPayload = buildActiveModelTestPayload(d)
  assert.equal(testPayload?.testModel, 'model-b')
  assert.equal(testPayload?.baseURL, 'https://draft-probe.invalid/v1')
}

// 7. L7: running allows only advanceMode & stopAfterRevision.
{
  const d = cloneSettingsDraft(origin)
  d.advanceMode = 'review'
  d.stopAfterRevision = false
  assert.equal(validateSettingsDraft(origin, d, { isRunning: true }).length, 0)
  d.bookLanguage = 'vi'
  const issues = validateSettingsDraft(origin, d, { isRunning: true })
  assert.equal(issues[0].code, 'engine_running')
}

// 8. Rule 6: model references & replacement migration.
{
  const refs = modelReferencesInDraft(origin, 'deepseek', 'deepseek-v4-flash')
  assert.deepEqual(refs, ['default', 'editor fallback[0]', 'writer'])

  const deletedNoReplace = removeModelWithReplacement(origin, 'deepseek', origin.providers.deepseek.models[0].id)
  const issues = validateSettingsDraft(origin, deletedNoReplace, { isRunning: false })
  assert.equal(issues.some((i) => i.code === 'model_in_use'), true)

  const deletedWithReplace = removeModelWithReplacement(origin, 'deepseek', origin.providers.deepseek.models[0].id, {
    provider: 'deepseek',
    model: 'model-b',
  })
  assert.equal(deletedWithReplace.activeModel, 'model-b')
  assert.equal(deletedWithReplace.roles.writer.model, 'model-b')
  assert.equal(deletedWithReplace.roles.editor.fallbacks[0].model, 'model-b')
  assert.equal(validateSettingsDraft(origin, deletedWithReplace, { isRunning: false }).length, 0)
  const diff = diffSettingsDraft(origin, deletedWithReplace)
  assert.equal(diff.payload.reassignments?.length, 1)
}

// 9. R1: rename model-b -> model-b2 + select as default / role / fallback / edit another role -> ALWAYS emit final name.
{
  // (a) rename + default
  const d1 = cloneSettingsDraft(origin)
  d1.providers.deepseek.models[1].name = 'model-b2'
  d1.activeModel = 'model-b' // dropdown option value = originName
  const diff1 = diffSettingsDraft(origin, d1)
  assert.equal(diff1.payload.defaultSelection?.model, 'model-b2')
  assert.deepEqual(diff1.payload.providers?.[0].renames, [{ from: 'model-b', to: 'model-b2' }])

  // (b) rename + role
  const d2 = cloneSettingsDraft(origin)
  d2.providers.deepseek.models[1].name = 'model-b2'
  d2.roles.editor.model = 'model-b'
  d2.roles.editor.reasoning_effort = 'low'
  const diff2 = diffSettingsDraft(origin, d2)
  assert.equal(diff2.payload.roles?.editor.model, 'model-b2')

  // (c) rename + fallback
  const d3 = cloneSettingsDraft(origin)
  d3.providers.deepseek.models[1].name = 'model-b2'
  d3.roles.writer.fallbacks = [{ provider: 'deepseek', model: 'model-b' }]
  const diff3 = diffSettingsDraft(origin, d3)
  assert.equal(diff3.payload.roles?.writer.fallbacks?.[0].model, 'model-b2')

  // (d) rename deepseek-v4-flash (used by writer) + edit OTHER role (editor)
  const d4 = cloneSettingsDraft(origin)
  d4.providers.deepseek.models[0].name = 'deepseek-flash'
  d4.roles.editor.reasoning_effort = 'high'
  const diff4 = diffSettingsDraft(origin, d4)
  assert.equal(diff4.payload.roles?.writer.model, 'deepseek-flash')
  assert.equal(diff4.payload.roles?.editor.fallbacks?.[0].model, 'deepseek-flash')

  // (e) swap two names deepseek-v4-flash <-> model-b
  const d5 = cloneSettingsDraft(origin)
  d5.providers.deepseek.models[0].name = 'model-b'
  d5.providers.deepseek.models[1].name = 'deepseek-v4-flash'
  const diff5 = diffSettingsDraft(origin, d5)
  assert.deepEqual(diff5.payload.providers?.[0].renames, [
    { from: 'deepseek-v4-flash', to: 'model-b' },
    { from: 'model-b', to: 'deepseek-v4-flash' },
  ])
  assert.equal(resolveDraftModelName(d5, 'deepseek', 'deepseek-v4-flash'), 'model-b')
  assert.equal(resolveDraftModelName(d5, 'deepseek', 'model-b'), 'deepseek-v4-flash')
  // Picking row 1 (now named deepseek-v4-flash) as active model emits FINAL name deepseek-v4-flash.
  d5.activeModel = 'model-b'
  assert.equal(diffSettingsDraft(origin, d5).payload.defaultSelection?.model, 'deepseek-v4-flash')
}

// 10. R4: empty model name highlights exact row via modelIndex field.
{
  const d = cloneSettingsDraft(origin)
  d.providers.deepseek.models[1].name = '   '
  const issues = validateSettingsDraft(origin, d, { isRunning: false })
  assert.equal(issues[0].code, 'model_name_required')
  assert.equal(issues[0].field, 'provider:deepseek:modelIndex:1')
}

console.log('settingsDraft.test.mjs: all 10 assertion groups (incl. R1 & R4) passed')
