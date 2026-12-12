// This function's source is emitted as a standalone, type-checked browser module.
export function networkGuardSource() {
  return String.raw`type Attempt = { kind: string; url: string }
declare global {
  interface Window {
    __PLAYABLE_HERO_NETWORK__?: Attempt[]
    __PLAYABLE_HERO_NETWORK_GUARD_INSTALLED__?: boolean
  }
}

function install() {
  if (typeof window === 'undefined' || window.__PLAYABLE_HERO_NETWORK_GUARD_INSTALLED__) return
  const attempts = window.__PLAYABLE_HERO_NETWORK__ ?? []
  window.__PLAYABLE_HERO_NETWORK__ = attempts
  const describe = (value: unknown) => {
    try {
      const url = new URL(String(value), window.location.href)
      return /^(https?|wss?):$/.test(url.protocol) ? url.origin + url.pathname : '[local resource]'
    } catch { return '[invalid address]' }
  }
  function block(kind: string, url: unknown) {
    const detail = { kind, url: describe(url) }
    attempts.push(detail)
    window.dispatchEvent(new CustomEvent('playable-hero:network-blocked', { detail }))
    return new Error('Demo blocked ' + kind + '. Use sample data or a local adapter.')
  }
  function localRead(url: unknown, method: string) {
    return method.toUpperCase() === 'GET' && /^(blob|data):/i.test(String(url))
  }
  if (window.fetch) {
    const fetchLocal = window.fetch.bind(window)
    window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
      const request = typeof Request !== 'undefined' && input instanceof Request ? input : undefined
      const url = request ? request.url : String(input)
      if (localRead(url, init?.method ?? request?.method ?? 'GET')) return fetchLocal(input, init)
      return Promise.reject(block('fetch', url))
    }
  }
  if (typeof XMLHttpRequest !== 'undefined') {
    const prototype = XMLHttpRequest.prototype
    const nativeOpen = prototype.open
    const nativeSend = prototype.send
    const blocked = new WeakMap<XMLHttpRequest, string>()
    prototype.open = function (this: XMLHttpRequest, method: string, url: string | URL, async: boolean = true, user?: string | null, password?: string | null) {
      nativeOpen.call(this, method, url, async, user, password)
      if (localRead(url, method)) blocked.delete(this)
      else blocked.set(this, describe(url))
    }
    prototype.send = function (this: XMLHttpRequest, body?: Document | XMLHttpRequestBodyInit | null) {
      if (!blocked.has(this)) return nativeSend.call(this, body)
      block('XMLHttpRequest', blocked.get(this))
      this.abort()
      queueMicrotask(() => {
        this.dispatchEvent(new ProgressEvent('error'))
        this.dispatchEvent(new ProgressEvent('loadend'))
      })
    }
  }
  if (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function') {
    navigator.sendBeacon = (url) => { block('sendBeacon', url); return false }
  }
  if (typeof window.WebSocket === 'function') {
    window.WebSocket = new Proxy(window.WebSocket, {
      construct(target, args, newTarget) {
        const url = new URL(String(args[0]), window.location.href)
        const isHmr = import.meta.env.DEV && args[1] === 'vite-hmr' && url.host === window.location.host
        if (!isHmr) throw block('WebSocket', url)
        return Reflect.construct(target, args, newTarget)
      },
    })
  }
  if (typeof window.EventSource === 'function') {
    window.EventSource = new Proxy(window.EventSource, {
      construct(_target, args) { throw block('EventSource', args[0]) },
    })
  }
  window.__PLAYABLE_HERO_NETWORK_GUARD_INSTALLED__ = true
}

install()
export {}
`
}
