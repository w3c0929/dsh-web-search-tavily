window.__ModuleLoader__.load({
  id: '@w3c0929/dsh-web-search-tavily',
  factory(require) {
    const React = require('react')
    const h = React.createElement

    const NS = 'web-search-tavily'
    const REF = 'TAVILY_API_KEY'

    const en = {
      title: 'Tavily search',
      summary: 'Store the Tavily API key used by web search.',
      description: 'Searches go to api.tavily.com with this key and spend Tavily credits, not model tokens. The key is stored in the credential store as TAVILY_API_KEY and read at search time, so saving it here takes effect immediately.',
      keyLabel: 'API key',
      placeholder: 'tvly-…',
      save: 'Save',
      saving: 'Saving…',
      saved: 'Key saved.',
      saveFailed: 'The deployment did not accept this key.',
      configured: 'A key is configured.',
      notConfigured: 'No key is configured yet.',
      readOnly: 'This deployment stores credentials read-only.',
      checkFailed: 'Could not read the credential state.',
      where: 'Empty values keep the current key. The plugin also falls back to the environment and $DSH_HOME/.env when the store holds nothing.',
    }

    const zh = {
      title: 'Tavily 搜索',
      summary: '保存网页搜索使用的 Tavily 密钥。',
      description: '搜索会带着这个密钥发往 api.tavily.com，消耗 Tavily 额度而不是模型 token。密钥保存在凭据存储的 TAVILY_API_KEY 下，插件在每次搜索时读取，因此在这里保存后立即生效。',
      keyLabel: 'API Key',
      placeholder: 'tvly-…',
      save: '保存',
      saving: '保存中…',
      saved: '密钥已保存。',
      saveFailed: '本部署没有接受这个密钥。',
      configured: '已配置密钥。',
      notConfigured: '还没有配置密钥。',
      readOnly: '本部署的凭据为只读。',
      checkFailed: '无法读取凭据状态。',
      where: '留空不会覆盖现有密钥；凭据存储为空时，插件还会回退到环境变量和 $DSH_HOME/.env。',
    }

    const muted = { margin: 0, fontSize: '12px', lineHeight: 1.5, color: 'var(--dsw-alias-label-tertiary)' }
    const body = { margin: 0, fontSize: '13px', lineHeight: 1.5, color: 'var(--dsw-alias-label-primary)' }

    function makeCard(ctx) {
      return function TavilyCard(props) {
        const t = props.t
        const [status, setStatus] = React.useState({ loading: true, configured: false, writable: true })
        const [draft, setDraft] = React.useState('')
        const [saving, setSaving] = React.useState(false)
        const [message, setMessage] = React.useState('')
        const [failed, setFailed] = React.useState(false)

        const read = React.useCallback(async () => {
          try {
            const response = await ctx.remote.credentials.describe([REF])
            if (!response.ok) {
              setStatus({ loading: false, configured: false, writable: false })
              setFailed(true)
              return
            }
            const view = response.value?.[REF]
            setStatus({
              loading: false,
              configured: view?.configured === true,
              writable: view?.writable !== false,
            })
          } catch {
            setStatus({ loading: false, configured: false, writable: false })
            setFailed(true)
          }
        }, [])

        React.useEffect(() => {
          void read()
        }, [read])

        async function save() {
          const text = draft.trim()
          if (text === '' || saving) return
          setSaving(true)
          setMessage('')
          try {
            const response = await ctx.remote.credentials.set(REF, text)
            if (response.ok) {
              setDraft('')
              setMessage(t('saved'))
              setFailed(false)
              void read()
            } else {
              setMessage(t('saveFailed'))
            }
          } catch {
            setMessage(t('saveFailed'))
          } finally {
            setSaving(false)
          }
        }

        if (props.view === 'summary') return t('summary')

        const disabled = !status.writable || saving
        const field = h('input', {
          type: 'password',
          value: draft,
          placeholder: t('placeholder'),
          disabled,
          autocomplete: 'off',
          spellcheck: false,
          'aria-label': t('keyLabel'),
          onChange: event => setDraft(event.target.value),
          onKeyDown: event => {
            if (event.key === 'Enter') void save()
          },
          style: {
            flex: 1,
            minWidth: 0,
            height: '32px',
            padding: '0 10px',
            font: 'inherit',
            fontSize: '13px',
            color: 'var(--dsw-alias-label-primary)',
            background: 'var(--dsw-alias-bg-layer-3)',
            border: '0.5px solid var(--dsw-alias-border-l4)',
            borderRadius: 'var(--dsw-radius-md, 8px)',
          },
        })

        const button = h('button', {
          type: 'button',
          disabled: disabled || draft.trim() === '',
          onClick: () => {
            void save()
          },
          style: {
            height: '32px',
            padding: '0 14px',
            font: 'inherit',
            fontSize: '13px',
            color: '#fff',
            background: disabled || draft.trim() === ''
              ? 'var(--dsw-alias-label-tertiary)'
              : 'var(--dsw-alias-state-business-primary, #2f6fed)',
            border: 'none',
            borderRadius: 'var(--dsw-radius-md, 8px)',
            cursor: disabled || draft.trim() === '' ? 'default' : 'pointer',
          },
        }, saving ? t('saving') : t('save'))

        return h('div', { style: { display: 'flex', flexDirection: 'column', gap: '10px', maxWidth: '620px' } },
          h('p', { style: body }, t('description')),
          h('p', { style: muted }, status.loading ? '…' : status.configured ? t('configured') : t('notConfigured')),
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'flex-end' } },
            h('div', { style: { display: 'flex', flexDirection: 'column', gap: '4px', flex: 1, minWidth: 0 } },
              h('label', { style: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary, var(--dsw-alias-label-tertiary))' } }, t('keyLabel')),
              field),
            button),
          !status.writable && h('p', { style: muted }, t('readOnly')),
          failed && h('p', { style: muted }, t('checkFailed')),
          message !== '' && h('p', { style: muted }, message),
          h('p', { style: muted }, t('where')))
      }
    }

    return {
      inject: ['slots', 'locale', 'remote', 'remote.credentials'],
      apply(ctx) {
        const t = ctx.locale.bind(NS)
        ctx.effect(() => ctx.locale.register(NS, { en, zh }), 'web-search-tavily: dictionaries')
        const Card = makeCard(ctx)
        ctx.effect(
          () => ctx.slots.inject('plugins.item', () => ctx.slots.register({
            name: 'plugins.item',
            id: 'web-search-tavily',
            order: 25,
            label: () => t('title'),
            locale: NS,
          }, Card)),
          'web-search-tavily: settings page',
        )
      },
    }
  },
})
