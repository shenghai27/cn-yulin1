/**
 * Client half of dsh-free-model-finder.
 *
 * A Doubao-style floating assistant ball in shell.overlay:
 *   - Left click: probe all configured free models through the Host API, skip
 *     dead ones, and switch the session to the best working free model.
 *   - Right click (or long press on touch): open a catalog menu listing every
 *     configured model with its probe status; click any one to switch to it.
 *   - Drag to the left / right screen edge to dock it there. A docked ball
 *     auto-hides (only a small sliver of the icon stays visible) and slides
 *     out on hover / pointer approach, then hides again when you leave.
 * Uses only the shell React runtime and theme tokens; no external packages or
 * duplicate React.
 */
window.__ModuleLoader__.load({
  id: 'dsh-free-model-finder',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const NS = 'freeModelFinder'
    const API = '/api/free-model-finder'

    // Always re-enumerate the catalog on menu open so config changes made
    // after the last probe are reflected. Merge in probe state from /status.
    const fetchStatus = async () => {
      const report = await fetch(`${API}/status`, { cache: 'no-store' }).then(r => r.json()).catch(() => ({}))
      const candidates = await fetch(`${API}/candidates`, { cache: 'no-store' })
        .then(r => r.json()).catch(() => ({}))
      const catalog = Array.isArray(candidates?.candidates) && candidates.candidates.length
        ? candidates.candidates
        : (Array.isArray(report?.catalog) ? report.catalog : [])
      return { ...report, catalog }
    }

    const DICT = {
      zh: {
        'float.label': '找免费模型',
        'float.title': '左键：一键探测并切换到可用的免费模型；右键：列出所有模型；拖到屏幕边缘自动隐藏，悬停展开',
        'float.idle': '点击探测免费模型',
        'float.reset': '悬浮球已复位',
        'float.docked': '已靠边隐藏，悬停即可展开',
        'float.undocked': '已取消停靠',
        'float.probing': '正在探测 {n} 个模型…',
        'float.result': '已切换到 {name}',
        'float.none': '未找到可用的免费模型',
        'float.error': '探测失败：{msg}',
        'menu.title': '所有可用模型',
        'menu.hint': '左键重新探测 · 右键打开此菜单 · 拖到屏幕边缘可自动隐藏',
        'menu.loading': '正在加载模型目录…',
        'menu.empty': '未配置任何模型',
        'menu.free': '免费',
        'menu.probed': '可用',
        'menu.failed': '失效',
        'menu.unprobed': '未探测',
        'menu.selected': '当前',
        'menu.refresh': '重新探测全部',
        'menu.selecting': '正在切换…',
        'menu.switchError': '切换失败：{msg}',
        'menu.dock': '靠边隐藏',
        'menu.undock': '取消停靠',
        'menu.resetPos': '悬浮球复位',
        'menu.close': '关闭',
      },
      en: {
        'float.label': 'Find free model',
        'float.title': 'Left click: probe & switch to a working free model; Right click: list all models; drag to a screen edge to auto-hide, hover to expand',
        'float.idle': 'Click to probe free models',
        'float.reset': 'Floating ball reset',
        'float.docked': 'Docked to edge, hover to expand',
        'float.undocked': 'Undocked',
        'float.probing': 'Probing {n} models…',
        'float.result': 'Switched to {name}',
        'float.none': 'No working free model found',
        'float.error': 'Probe failed: {msg}',
        'menu.title': 'All available models',
        'menu.hint': 'Left click to re-probe · Right click to open this menu · drag to a screen edge to auto-hide',
        'menu.loading': 'Loading model catalog…',
        'menu.empty': 'No models configured',
        'menu.free': 'Free',
        'menu.probed': 'Working',
        'menu.failed': 'Failed',
        'menu.unprobed': 'Unprobed',
        'menu.selected': 'Current',
        'menu.refresh': 'Re-probe all',
        'menu.selecting': 'Switching…',
        'menu.switchError': 'Switch failed: {msg}',
        'menu.dock': 'Dock to edge',
        'menu.undock': 'Undock',
        'menu.resetPos': 'Reset ball position',
        'menu.close': 'Close',
      },
    }

    // ---- floating ball position & edge docking ----
    const POS_KEY = 'free-model-finder:ball-pos'
    const DOCK_KEY = 'free-model-finder:ball-dock'
    const EDGE = 6
    const DRAG_TRIGGER = 4
    const DOCK_THRESHOLD = 56       // release within 56px of an edge to dock
    const PEEK_HIDE_DELAY = 900     // hide this long after the pointer leaves
    const RESULT_PEEK_DELAY = 3200  // stay open this long to show a probe result

    const clampToViewport = (left, top, w, h) => {
      const maxLeft = Math.max(EDGE, window.innerWidth - w - EDGE)
      const maxTop = Math.max(EDGE, window.innerHeight - h - EDGE)
      return {
        left: Math.min(Math.max(EDGE, left), maxLeft),
        top: Math.min(Math.max(EDGE, top), maxTop),
      }
    }

    const readStoredPos = () => {
      try {
        const raw = window.localStorage.getItem(POS_KEY)
        if (!raw) return null
        const p = JSON.parse(raw)
        if (typeof p?.left !== 'number' || typeof p?.top !== 'number') return null
        return { left: p.left, top: p.top }
      } catch { return null }
    }

    const saveStoredPos = (pos) => {
      try {
        if (pos) window.localStorage.setItem(POS_KEY, JSON.stringify({ left: Math.round(pos.left), top: Math.round(pos.top) }))
        else window.localStorage.removeItem(POS_KEY)
      } catch { /* storage unavailable: position stays for this session only */ }
    }

    const readStoredDock = () => {
      try {
        const raw = window.localStorage.getItem(DOCK_KEY)
        if (!raw) return null
        const d = JSON.parse(raw)
        if (d?.side !== 'left' && d?.side !== 'right') return null
        if (typeof d?.top !== 'number') return null
        return { side: d.side, top: d.top }
      } catch { return null }
    }

    const saveStoredDock = (d) => {
      try {
        if (d) window.localStorage.setItem(DOCK_KEY, JSON.stringify({ side: d.side, top: Math.round(d.top) }))
        else window.localStorage.removeItem(DOCK_KEY)
      } catch { /* storage unavailable: dock stays for this session only */ }
    }

    const initialDock = () => {
      const stored = readStoredDock()
      if (stored) return stored
      // Fresh install with no remembered position: start docked like Doubao.
      if (!readStoredPos()) return { side: 'right', top: Math.round(window.innerHeight * 0.35) }
      return null
    }

    const CSS = `
.fmf-ball{position:fixed;right:24px;bottom:112px;z-index:60;display:flex;align-items:center;gap:8px;
  padding:9px 14px 9px 10px;border-radius:999px;cursor:grab;user-select:none;touch-action:none;
  background:var(--dsw-alias-bg-elevated,#fff);color:var(--dsw-alias-fg-default,#222);
  border:1px solid var(--dsw-alias-border-default,#ddd);
  box-shadow:0 6px 22px rgba(0,0,0,.18);font-size:13px;line-height:1;
  transition:transform .22s ease,box-shadow .12s ease,width .18s ease,padding .18s ease}
.fmf-ball[data-pos="free"],.fmf-ball[data-pos="dock"]{right:auto;bottom:auto}
.fmf-ball[data-dock="none"]:hover{transform:translateY(-2px);box-shadow:0 10px 26px rgba(0,0,0,.24)}
.fmf-ball[aria-disabled="true"]{cursor:grab;opacity:.85}
.fmf-ball[data-dragging="1"]{cursor:grabbing;transition:none;transform:none;z-index:82;box-shadow:0 16px 38px rgba(0,0,0,.30)}
.fmf-ball[data-dragging="1"]:hover{transform:none}
/* edge-docked: slide mostly off-screen, reveal on hover/peek */
.fmf-ball[data-dock="left"]{left:0;right:auto}
.fmf-ball[data-dock="right"]{right:0;left:auto}
.fmf-ball[data-dock="left"][data-peek="0"]{transform:translateX(calc(-100% + 16px))}
.fmf-ball[data-dock="right"][data-peek="0"]{transform:translateX(calc(100% - 16px))}
.fmf-ball[data-dock][data-peek="0"]{width:44px;height:44px;padding:0;justify-content:center;
  border-radius:50%;overflow:hidden}
.fmf-ball[data-dock][data-peek="0"] .fmf-text,
.fmf-ball[data-dock][data-peek="0"] .fmf-more{display:none}
.fmf-ball[data-dock][data-peek="1"]{box-shadow:0 12px 30px rgba(0,0,0,.28)}
.fmf-dot{width:26px;height:26px;display:flex;align-items:center;justify-content:center;flex:none;background:transparent}
.fmf-dot svg{display:block}
.fmf-ball[data-busy="1"] .fmf-dot{animation:fmf-pulse 1.1s ease-in-out infinite}
@keyframes fmf-pulse{50%{transform:scale(1.12)}}
.fmf-text{max-width:230px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fmf-more{flex:none;font-size:15px;line-height:1;opacity:.6;padding-left:2px;letter-spacing:1px}
.fmf-ball[data-tone="error"] .fmf-text{color:#d4380d}
.fmf-ball[data-tone="success"] .fmf-text{color:#009273}
.fmf-backdrop{position:fixed;inset:0;z-index:80;background:transparent}
.fmf-menu{position:fixed;z-index:81;width:360px;max-width:calc(100vw - 32px);max-height:min(70vh,560px);
  display:flex;flex-direction:column;border-radius:14px;overflow:hidden;
  background:var(--dsw-alias-bg-elevated,#fff);color:var(--dsw-alias-fg-default,#222);
  border:1px solid var(--dsw-alias-border-default,#ddd);
  box-shadow:0 18px 48px rgba(0,0,0,.30);font-size:13px}
.fmf-menu-head{padding:14px 16px 10px;border-bottom:1px solid var(--dsw-alias-border-default,#eee)}
.fmf-menu-title{font-weight:600;font-size:15px;margin:0 0 2px}
.fmf-menu-hint{font-size:12px;opacity:.65;line-height:1.4}
.fmf-menu-list{overflow:auto;padding:6px;flex:1}
.fmf-menu-group{padding:8px 8px 4px;font-size:11px;font-weight:600;opacity:.55;text-transform:uppercase;letter-spacing:.04em}
.fmf-item{display:flex;align-items:center;gap:10px;width:100%;padding:9px 10px;margin:1px 0;border-radius:9px;
  cursor:pointer;text-align:left;background:transparent;color:inherit;border:1px solid transparent;font:inherit}
.fmf-item:hover{background:var(--dsw-alias-bg-hover,rgba(0,0,0,.05))}
.fmf-item[disabled]{cursor:default;opacity:.6}
.fmf-item[data-selected="1"]{border-color:#00b37e;background:rgba(0,179,126,.10)}
.fmf-item-main{flex:1;min-width:0}
.fmf-item-name{font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.fmf-item-sub{font-size:11px;opacity:.6;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;margin-top:2px}
.fmf-tag{flex:none;font-size:10px;line-height:1;padding:4px 6px;border-radius:6px;font-weight:600}
.fmf-tag[data-kind="free"]{background:rgba(0,179,126,.15);color:#009273}
.fmf-tag[data-kind="ok"]{background:rgba(0,120,212,.13);color:#0b6ab0}
.fmf-tag[data-kind="bad"]{background:rgba(212,56,13,.12);color:#d4380d}
.fmf-tag[data-kind="idle"]{background:rgba(120,120,120,.14);opacity:.75}
.fmf-tag[data-kind="selected"]{background:#00b37e;color:#fff}
.fmf-menu-foot{display:flex;flex-wrap:wrap;gap:8px;padding:10px 12px;border-top:1px solid var(--dsw-alias-border-default,#eee)}
.fmf-btn{flex:1 1 auto;padding:8px 10px;border-radius:9px;cursor:pointer;font:inherit;font-weight:500;
  background:var(--dsw-alias-bg-active,rgba(0,0,0,.06));color:inherit;border:1px solid var(--dsw-alias-border-default,#ddd)}
.fmf-btn:hover{filter:brightness(.97)}
.fmf-btn-slim{flex:0 0 auto;padding:8px 11px;opacity:.8}
.fmf-btn:disabled{cursor:default;opacity:.6}
.fmf-status{padding:8px 16px;font-size:12px;min-height:16px;opacity:.8}
.fmf-status[data-tone="error"]{color:#d4380d;opacity:1}
.fmf-status[data-tone="success"]{color:#009273;opacity:1}
`

    // Doubao-inspired mascot: a green gradient circle with a friendly face.
    const Mascot = () => h('span', { className: 'fmf-dot', 'aria-hidden': 'true' },
      h('svg', { width: 26, height: 26, viewBox: '0 0 32 32', fill: 'none' },
        h('defs', null,
          h('linearGradient', { id: 'fmf-face-g', x1: '0', y1: '0', x2: '1', y2: '1' },
            h('stop', { offset: '0%', 'stop-color': '#43e0a0' }),
            h('stop', { offset: '100%', 'stop-color': '#05ab83' }),
          ),
        ),
        h('circle', { cx: 16, cy: 16, r: 16, fill: 'url(#fmf-face-g)' }),
        h('ellipse', { cx: 12, cy: 14.6, rx: 2.3, ry: 3.1, fill: '#fff' }),
        h('ellipse', { cx: 20, cy: 14.6, rx: 2.3, ry: 3.1, fill: '#fff' }),
        h('path', { d: 'M12.8 21 Q16 23.6 19.2 21', stroke: '#fff', 'stroke-width': 1.7, 'stroke-linecap': 'round', fill: 'none' }),
      ),
    )

    function FreeBall(props) {
      const t = props.t
      const [busy, setBusy] = React.useState(false)
      const [text, setText] = React.useState(t('float.idle'))
      const [tone, setTone] = React.useState('neutral')
      const [menuOpen, setMenuOpen] = React.useState(false)
      const [pos, setPos] = React.useState(readStoredPos)
      const [dock, setDockState] = React.useState(initialDock)
      const [peek, setPeek] = React.useState(false)
      const [dragging, setDragging] = React.useState(false)
      const aliveRef = React.useRef(true)
      const suppressClickRef = React.useRef(false)
      const ballRef = React.useRef(null)
      const dragRef = React.useRef(null)
      const posRef = React.useRef(pos)
      const dockRef = React.useRef(dock)
      const menuOpenRef = React.useRef(menuOpen)
      const hideTimerRef = React.useRef(null)
      posRef.current = pos
      dockRef.current = dock
      menuOpenRef.current = menuOpen
      React.useEffect(() => () => {
        aliveRef.current = false
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
      }, [])

      const setDock = (next) => {
        dockRef.current = next
        setDockState(next)
        saveStoredDock(next)
        if (hideTimerRef.current) { clearTimeout(hideTimerRef.current); hideTimerRef.current = null }
        setPeek(false)
      }
      const peekFor = (ms) => {
        if (!dockRef.current) return
        setPeek(true)
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
        hideTimerRef.current = setTimeout(() => {
          hideTimerRef.current = null
          if (aliveRef.current && dockRef.current && !menuOpenRef.current) setPeek(false)
        }, ms || PEEK_HIDE_DELAY)
      }
      const scheduleHide = () => {
        if (!dockRef.current || menuOpenRef.current) return
        if (hideTimerRef.current) clearTimeout(hideTimerRef.current)
        hideTimerRef.current = setTimeout(() => {
          hideTimerRef.current = null
          if (aliveRef.current && dockRef.current && !menuOpenRef.current) setPeek(false)
        }, PEEK_HIDE_DELAY)
      }
      const expandAndHold = () => {
        if (!dockRef.current) return
        // While the pointer is over the ball, keep it open: cancel any pending
        // auto-hide instead of starting a new one.
        if (hideTimerRef.current) { clearTimeout(hideTimerRef.current); hideTimerRef.current = null }
        setPeek(true)
      }

      // Keep a remembered position / dock height inside the current window.
      const keepInView = React.useCallback(() => {
        const el = ballRef.current
        const h = el ? (el.offsetHeight || 44) : 44
        if (dockRef.current) {
          const d = dockRef.current
          const maxTop = Math.max(EDGE, window.innerHeight - h - EDGE)
          const top = Math.min(Math.max(EDGE, d.top), maxTop)
          if (Math.round(top) !== Math.round(d.top)) setDock({ ...d, top })
          return
        }
        const cur = posRef.current
        if (!cur) return
        const w = el ? (el.offsetWidth || 180) : 180
        const next = clampToViewport(cur.left, cur.top, w, h)
        if (Math.round(next.left) !== Math.round(cur.left) || Math.round(next.top) !== Math.round(cur.top)) {
          setPos(next)
          saveStoredPos(next)
        }
      }, [])
      React.useEffect(() => { keepInView() }, [])
      React.useEffect(() => {
        window.addEventListener('resize', keepInView)
        return () => window.removeEventListener('resize', keepInView)
      }, [keepInView])

      const onPointerDown = (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return
        const el = ballRef.current || e.currentTarget
        const rect = el.getBoundingClientRect()
        let left = rect.left
        let top = rect.top
        let width = rect.width
        const wasDocked = !!dockRef.current
        if (wasDocked) {
          // Convert the docked logical position into a free position to drag.
          left = dockRef.current.side === 'left' ? 0 : window.innerWidth - rect.width
          top = dockRef.current.top
          width = Math.max(rect.width, 160)
          dockRef.current = null
          setDockState(null)
          saveStoredDock(null)
        }
        dragRef.current = {
          pointerId: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          left, top, width, height: rect.height,
          moved: false,
        }
        try { el.setPointerCapture(e.pointerId) } catch { /* ignore */ }
      }

      const onPointerMove = (e) => {
        const d = dragRef.current
        if (!d || d.pointerId !== e.pointerId) return
        const dx = e.clientX - d.startX
        const dy = e.clientY - d.startY
        if (!d.moved) {
          if (Math.hypot(dx, dy) < DRAG_TRIGGER) return
          d.moved = true
          setDragging(true)
        }
        if (e.cancelable) e.preventDefault()
        const next = clampToViewport(d.left + dx, d.top + dy, d.width, d.height)
        d.last = next
        setPos(next)
      }

      const finishDrag = (e) => {
        const d = dragRef.current
        if (!d) return
        dragRef.current = null
        const el = e?.currentTarget
        try {
          if (el && el.hasPointerCapture && el.hasPointerCapture(d.pointerId)) el.releasePointerCapture(d.pointerId)
        } catch { /* ignore */ }
        if (!d.moved) return
        // A drag must not be mistaken for a click that starts a new probe.
        suppressClickRef.current = true
        setTimeout(() => { suppressClickRef.current = false }, 400)
        setDragging(false)
        const next = d.last || { left: d.left, top: d.top }
        const centerX = next.left + d.width / 2
        const threshold = Math.min(DOCK_THRESHOLD, window.innerWidth / 4)
        if (centerX <= threshold) {
          setPos(null); saveStoredPos(null)
          setDock({ side: 'left', top: next.top })
        } else if (centerX >= window.innerWidth - threshold) {
          setPos(null); saveStoredPos(null)
          setDock({ side: 'right', top: next.top })
        } else {
          setPos(next); saveStoredPos(next)
        }
      }

      const resetPos = () => {
        setDock(null)
        setPos(null)
        saveStoredPos(null)
        setText(t('float.reset'))
        setTone('neutral')
      }

      const toggleDock = () => {
        const d = dockRef.current
        if (d) {
          setDock(null)
          setText(t('float.undocked'))
        } else {
          const cur = posRef.current
          const side = cur && cur.left < window.innerWidth / 2 ? 'left' : 'right'
          setDock({ side, top: cur ? cur.top : Math.round(window.innerHeight * 0.35) })
          setPos(null); saveStoredPos(null)
          setText(t('float.docked'))
        }
        setTone('neutral')
        setMenuOpen(false)
      }

      const openMenu = () => {
        if (dockRef.current) peekFor(60000)
        setMenuOpen(true)
      }

      const run = async () => {
        // A synthesized click after a long-press (or on the backdrop) must not
        // start a fresh probe; consume the flag once.
        if (suppressClickRef.current) { suppressClickRef.current = false; return }
        if (busy) return
        peekFor(RESULT_PEEK_DELAY)
        setBusy(true)
        setTone('neutral')
        setText(t('float.probing', { n: '…' }))
        try {
          const before = await fetchStatus()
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
          const sel = report?.selected
          if (sel && sel.ok && (sel.name || sel.model)) {
            setText(t('float.result', { name: sel.name || sel.model }))
            setTone('success')
          } else if (sel && sel.ok === false) {
            setText(t('float.error', { msg: sel.reason || 'switch failed' }))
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
          peekFor(RESULT_PEEK_DELAY)
        }
      }

      const ballStyle = dock
        ? {
          top: `${Math.round(dock.top)}px`,
          left: dock.side === 'left' ? '0px' : 'auto',
          right: dock.side === 'right' ? '0px' : 'auto',
        }
        : (pos ? { left: `${Math.round(pos.left)}px`, top: `${Math.round(pos.top)}px` } : undefined)

      return h(React.Fragment, null,
        h('button', {
          type: 'button',
          className: 'fmf-ball',
          ref: ballRef,
          'data-pos': dock ? 'dock' : (pos ? 'free' : 'anchored'),
          'data-dock': dock ? dock.side : 'none',
          'data-peek': peek ? '1' : '0',
          'data-busy': busy ? '1' : '0',
          'data-dragging': dragging ? '1' : '0',
          'data-tone': tone,
          style: ballStyle,
          title: t('float.title'),
          'aria-label': t('float.label'),
          'aria-disabled': busy ? 'true' : 'false',
          onClick: run,
          onPointerDown,
          onPointerMove,
          onPointerUp: finishDrag,
          onPointerCancel: finishDrag,
          onPointerEnter: expandAndHold,
          onPointerLeave: () => { if (dockRef.current) scheduleHide() },
          onContextMenu: e => { e.preventDefault(); openMenu() },
          onKeyDown: e => {
            if (e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10')) {
              e.preventDefault(); openMenu()
            }
          },
          'aria-haspopup': 'menu',
          onTouchStart: (e) => {
            const node = e.currentTarget
            const timer = setTimeout(() => {
              suppressClickRef.current = true
              openMenu()
              // Swallow the synthesized click that follows this touch; it may
              // land on the button or on the menu backdrop.
              const swallow = ev => { ev.stopPropagation(); ev.preventDefault() }
              window.addEventListener('click', swallow, { capture: true, once: true })
              setTimeout(() => window.removeEventListener('click', swallow, { capture: true }), 400)
            }, 550)
            const clear = () => {
              clearTimeout(timer)
              node.removeEventListener('touchend', clear)
              node.removeEventListener('touchmove', clear)
              node.removeEventListener('touchcancel', clear)
            }
            node.addEventListener('touchend', clear, { once: true })
            node.addEventListener('touchmove', clear, { once: true })
            node.addEventListener('touchcancel', clear, { once: true })
          },
        },
          h(Mascot, null),
          h('span', { className: 'fmf-text' }, text),
          h('span', { className: 'fmf-more', 'aria-hidden': 'true', title: t('menu.hint') }, '⋯'),
        ),
        menuOpen ? h(CatalogMenu, {
          t, getStatus: fetchStatus, run, onResetPos: resetPos,
          docked: !!dock, onToggleDock: toggleDock,
          onClose: () => { setMenuOpen(false); if (dockRef.current) scheduleHide() },
          onSelected: name => {
            setText(t('float.result', { name }))
            setTone('success')
          },
        }) : null,
      )
    }

    function CatalogMenu(props) {
      const { t, getStatus, run, onClose, onSelected, onResetPos, docked, onToggleDock } = props
      const [status, setStatus] = React.useState(null)
      const [statusTone, setStatusTone] = React.useState('neutral')
      const [loading, setLoading] = React.useState(true)
      const [selecting, setSelecting] = React.useState(null)
      const [catalog, setCatalog] = React.useState([])
      const [available, setAvailable] = React.useState([])
      const [failed, setFailed] = React.useState([])
      const [selected, setSelected] = React.useState(null)
      const menuRef = React.useRef(null)
      const aliveRef = React.useRef(true)
      const openedAtRef = React.useRef(Date.now())
      React.useEffect(() => () => { aliveRef.current = false }, [])

      // Ignore a backdrop click that arrives within 350ms — this is the
      // synthesized click from the touch long-press that opened the menu.
      const onBackdropClick = () => {
        if (Date.now() - openedAtRef.current < 350) return
        onClose()
      }

      const load = React.useCallback(async () => {
        setLoading(true)
        try {
          const report = await getStatus()
          if (!aliveRef.current) return
          setCatalog(Array.isArray(report?.catalog) ? report.catalog : [])
          setAvailable(report?.available || [])
          setFailed(report?.failed || [])
          setSelected(report?.selected || null)
        } catch {
          if (aliveRef.current) setCatalog([])
        } finally {
          if (aliveRef.current) setLoading(false)
        }
      }, [])
      React.useEffect(() => { load() }, [load])

      const groups = React.useMemo(() => {
        const map = new Map()
        for (const c of catalog) {
          const key = c.providerName || c.provider || ''
          if (!map.has(key)) map.set(key, [])
          map.get(key).push(c)
        }
        return Array.from(map.entries())
      }, [catalog])

      const statusOf = (c) => {
        if (selected && selected.provider === c.provider && selected.model === c.model) return { tag: t('menu.selected'), kind: 'selected' }
        if (available.some(a => a.provider === c.provider && a.model === c.model)) return { tag: t('menu.probed'), kind: 'ok' }
        if (failed.some(f => f.provider === c.provider && f.model === c.model)) return { tag: t('menu.failed'), kind: 'bad' }
        return { tag: t('menu.unprobed'), kind: 'idle' }
      }

      const choose = async (c) => {
        if (selecting) return
        const key = c.provider + '::' + c.model
        const name = c.name || c.model
        setSelecting(key)
        setStatus(t('menu.selecting'))
        setStatusTone('neutral')
        try {
          const res = await fetch(`${API}/select`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ provider: c.provider, model: c.model }),
          })
          const data = await res.json().catch(() => ({}))
          if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`)
          if (!aliveRef.current) return
          if (data.ok) {
            setStatus(t('float.result', { name }))
            setStatusTone('success')
            onSelected(name)
          } else {
            // The request succeeded but neither the session nor the default
            // could actually be changed — surface the real reason.
            setStatus(t('menu.switchError', { msg: data.reason || 'unknown' }))
            setStatusTone('error')
          }
          await load()
        } catch (err) {
          if (!aliveRef.current) return
          setStatus(t('menu.switchError', { msg: String(err?.message || err) }))
          setStatusTone('error')
        } finally {
          if (aliveRef.current) setSelecting(null)
        }
      }

      const refresh = async () => {
        if (selecting) return
        setStatus('')
        setStatusTone('neutral')
        await run()
        await load()
      }

      return h('div', { className: 'fmf-backdrop', onClick: onBackdropClick, onContextMenu: e => { e.preventDefault(); onBackdropClick() } },
        h('div', {
          className: 'fmf-menu',
          ref: menuRef,
          onClick: e => e.stopPropagation(),
          onContextMenu: e => e.preventDefault(),
          style: (() => {
            const width = Math.min(360, window.innerWidth - 32)
            const height = Math.min(window.innerHeight * 0.7, 560)
            const ball = document.querySelector('.fmf-ball')
            let left = (window.innerWidth - width) / 2
            let top = (window.innerHeight - height) / 2
            if (ball) {
              const r = ball.getBoundingClientRect()
              left = Math.min(Math.max(12, r.left), window.innerWidth - width - 12)
              top = r.top - 8 - height
              if (top < 12) top = Math.min(r.bottom + 8, window.innerHeight - height - 12)
            }
            return {
              left: `${Math.max(12, left)}px`,
              top: `${Math.max(12, Math.min(top, window.innerHeight - height - 12))}px`,
            }
          })(),
        },
          h('div', { className: 'fmf-menu-head' },
            h('div', { className: 'fmf-menu-title' }, t('menu.title')),
            h('div', { className: 'fmf-menu-hint' }, t('menu.hint')),
          ),
          h('div', { className: 'fmf-menu-list' },
            loading
              ? h('div', { className: 'fmf-menu-group' }, t('menu.loading'))
              : catalog.length === 0
                ? h('div', { className: 'fmf-menu-group' }, t('menu.empty'))
                : groups.map(([providerName, items]) => h(React.Fragment, { key: 'g-' + providerName },
                    h('div', { className: 'fmf-menu-group' }, providerName),
                    items.map(c => {
                      const s = statusOf(c)
                      const key = c.provider + '::' + c.model
                      return h('button', {
                        type: 'button',
                        key: key,
                        className: 'fmf-item',
                        'data-selected': s.kind === 'selected' ? '1' : '0',
                        disabled: !!selecting,
                        title: `${c.provider} / ${c.model}`,
                        onClick: () => choose(c),
                      },
                        h('span', { className: 'fmf-item-main' },
                          h('div', { className: 'fmf-item-name' }, c.name || c.model),
                          h('div', { className: 'fmf-item-sub' }, `${c.providerName || c.provider} · ${c.model}`),
                        ),
                        c.freeHint ? h('span', { className: 'fmf-tag', 'data-kind': 'free' }, t('menu.free')) : null,
                        h('span', { className: 'fmf-tag', 'data-kind': s.kind }, s.tag),
                      )
                    }),
                  )),
          ),
          status ? h('div', { className: 'fmf-status', 'data-tone': statusTone }, status) : null,
          h('div', { className: 'fmf-menu-foot' },
            h('button', { type: 'button', className: 'fmf-btn', disabled: !!selecting, onClick: refresh }, t('menu.refresh')),
            h('button', { type: 'button', className: 'fmf-btn', disabled: !!selecting, onClick: onToggleDock }, docked ? t('menu.undock') : t('menu.dock')),
            h('button', { type: 'button', className: 'fmf-btn fmf-btn-slim', title: t('menu.resetPos'), onClick: onResetPos }, '⤢'),
            h('button', { type: 'button', className: 'fmf-btn', onClick: onClose }, t('menu.close')),
          ),
        ),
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
