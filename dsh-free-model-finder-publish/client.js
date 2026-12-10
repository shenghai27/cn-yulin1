/**
 * Client half of dsh-free-model-finder.
 *
 * A floating ball in shell.overlay. Clicking it probes all configured free
 * models through the Host API, skips dead ones, and switches the session to
 * the best working free model. Uses only the shell React runtime and theme
 * tokens; no external packages or duplicate React.
 */
window.__ModuleLoader__.load({
  id: 'dsh-free-model-finder',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'freeModelFinder'
    const API = '/api/free-model-finder'

    const DICT = {
      zh: {
        'float.label': '找免费模型',
        'float.title': '一键探测并切换到可用的免费模型',
        'float.idle': '点击探测免费模型',
        'float.probing': '正在探测 {n} 个模型…',
        'float.result': '已切换到 {name}',
        'float.none': '未找到可用的免费模型',
        'float.error': '探测失败：{msg}',
      },
      en: {
        'float.label': 'Find free model',
        'float.title': 'Probe and switch to a working free model',
        'float.idle': 'Click to probe free models',
        'float.probing': 'Probing {n} models…',
        'float.result': 'Switched to {name}',
        'float.none': 'No working free model found',
        'float.error': 'Probe failed: {msg}',
      },
    }

    const CSS = `
.fmf-ball{position:fixed;right:24px;bottom:112px;z-index:60;display:flex;align-items:center;gap:8px;
  padding:9px 14px 9px 10px;border-radius:999px;cursor:pointer;user-select:none;
  background:var(--dsw-alias-bg-elevated,#fff);color:var(--dsw-alias-fg-default,#222);
  border:1px solid var(--dsw-alias-border-default,#ddd);
  box-shadow:0 6px 22px rgba(0,0,0,.18);font-size:13px;line-height:1;transition:transform .12s ease,box-shadow .12s ease}
.fmf-ball:hover{transform:translateY(-2px);box-shadow:0 10px 26px rgba(0,0,0,.24)}
.fmf-ball:disabled{cursor:default;opacity:.85}
.fmf-dot{width:26px;height:26px;border-radius:50%;display:flex;align-items:center;justify-content:center;
  background:linear-gradient(135deg,#009273,#00b37e);color:#fff;flex:none}
.fmf-dot svg{display:block}
.fmf-ball[data-busy="1"] .fmf-dot{animation:fmf-spin 1.4s linear infinite}
@keyframes fmf-spin{to{transform:rotate(360deg)}}
.fmf-text{max-width:230px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fmf-ball[data-tone="error"] .fmf-text{color:#d4380d}
.fmf-ball[data-tone="success"] .fmf-text{color:#009273}
`

    function FreeBall(props) {
      const t = props.t
      const [busy, setBusy] = React.useState(false)
      const [text, setText] = React.useState(t('float.idle'))
      const [tone, setTone] = React.useState('neutral')
      const aliveRef = React.useRef(true)
      React.useEffect(() => () => { aliveRef.current = false }, [])

      const run = async () => {
        if (busy) return
        setBusy(true)
        setTone('neutral')
        setText(t('float.probing', { n: '…' }))
        try {
          const before = await fetch(`${API}/status`, { cache: 'no-store' }).then(r => r.json()).catch(() => ({}))
          setText(t('float.probing', { n: String(before?.checked ?? '…') }))
          const report = await fetch(`${API}/run`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: '{}',
          }).then(async r => {
            const data = await r.json().catch(() => ({}))
            if (!r.ok) throw new Error(data.error || `HTTP ${r.status}`)
            return data
          })
          if (!aliveRef.current) return
          if (report?.selected?.name || report?.selected?.model) {
            setText(t('float.result', { name: report.selected.name || report.selected.model }))
            setTone('success')
          } else if (report?.checked === 0 || (report?.available || []).length === 0) {
            setText(t('float.none'))
            setTone('error')
          } else {
            setText(t('float.none'))
            setTone('error')
          }
        } catch (err) {
          if (!aliveRef.current) return
          setText(t('float.error', { msg: String(err?.message || err) }))
          setTone('error')
        } finally {
          if (aliveRef.current) setBusy(false)
        }
      }

      return h('button', {
        type: 'button',
        className: 'fmf-ball',
        'data-busy': busy ? '1' : '0',
        'data-tone': tone,
        title: t('float.title'),
        'aria-label': t('float.label'),
        disabled: busy,
        onClick: run,
      },
        h('span', { className: 'fmf-dot', 'aria-hidden': 'true' },
          h('svg', { width: 15, height: 15, viewBox: '0 0 24 24', fill: 'none' },
            h('circle', { cx: 10.5, cy: 10.5, r: 6.5, stroke: 'currentColor', strokeWidth: 2 }),
            h('line', { x1: 15.5, y1: 15.5, x2: 21, y2: 21, stroke: 'currentColor', strokeWidth: 2.4, strokeLinecap: 'round' }),
          ),
        ),
        h('span', { className: 'fmf-text' }, text),
      )
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        let t0
        try { t0 = ctx.locale.bind ? ctx.locale.bind(NS) : undefined } catch { t0 = undefined }
        const t = (key, vars) => {
          let s
          if (t0) { try { s = t0(key) } catch { s = undefined } }
          if (!s) s = DICT.zh[key] || key
          if (vars) for (const [k, v] of Object.entries(vars)) s = s.replace(`{${k}}`, v)
          return s
        }
        ctx.effect(() => ctx.locale.register(NS, { zh: DICT.zh, en: DICT.en }), 'free-model-finder: locale')
        ctx.effect(() => {
          const style = document.createElement('style')
          style.setAttribute('data-plugin', 'free-model-finder')
          style.textContent = CSS
          document.head.appendChild(style)
          return () => style.remove()
        }, 'free-model-finder: styles')
        ctx.slots.inject('shell.overlay', () => ctx.slots.register({
          name: 'shell.overlay',
          id: 'free-model-finder-ball',
          order: 60,
          label: () => t('float.label'),
        }, () => h(FreeBall, { t })))
      },
    }
  },
})
