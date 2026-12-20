/**
 * Minimal CDP page driver: navigation, bounded waiting, evaluation,
 * screenshots, real pointer/keyboard input for action steps, and diagnostics.
 * One Page owns one target and one attached CDP session.
 */

const DEFAULT_NAV_TIMEOUT_MS = 30_000
const DEFAULT_NETWORK_IDLE_MS = 10_000
const DEFAULT_FONT_WAIT_MS = 4_000
const MAX_LIST = 40

const KEY_CODES = {
  Enter: { key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13 },
  Escape: { key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 },
  Tab: { key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9 },
  Space: { key: ' ', code: 'Space', windowsVirtualKeyCode: 32, text: ' ' },
  ArrowDown: { key: 'ArrowDown', code: 'ArrowDown', windowsVirtualKeyCode: 40 },
  ArrowUp: { key: 'ArrowUp', code: 'ArrowUp', windowsVirtualKeyCode: 38 },
  ArrowLeft: { key: 'ArrowLeft', code: 'ArrowLeft', windowsVirtualKeyCode: 37 },
  ArrowRight: { key: 'ArrowRight', code: 'ArrowRight', windowsVirtualKeyCode: 39 },
  Home: { key: 'Home', code: 'Home', windowsVirtualKeyCode: 36 },
  End: { key: 'End', code: 'End', windowsVirtualKeyCode: 35 },
  PageDown: { key: 'PageDown', code: 'PageDown', windowsVirtualKeyCode: 34 },
  PageUp: { key: 'PageUp', code: 'PageUp', windowsVirtualKeyCode: 33 },
}

export function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)))
}

function timeout(promise, ms, message) {
  let timer
  const guard = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), Math.max(1, ms))
  })
  return Promise.race([promise, guard]).finally(() => clearTimeout(timer))
}

function shortText(value, max = 240) {
  const text = String(value ?? '').replace(/[\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim()
  return text.length > max ? `${text.slice(0, max - 1)}…` : text
}

function strippedUrl(raw) {
  try {
    const url = new URL(raw)
    return `${url.origin}${url.pathname}`
  } catch {
    return shortText(raw, 160)
  }
}

export class Page {
  constructor(browser, targetId, sessionId) {
    this.browser = browser
    this.targetId = targetId
    this.sessionId = sessionId
    this.events = new Set()
    this.cdpListeners = new Set()
    this.inflight = new Set()
    this.requests = new Map()
    this.responses = new Map()
    this.lastNetworkActivity = Date.now()
    this.consoleErrors = []
    this.pageErrors = []
    this.failedRequests = []
    this.httpErrors = []
    this.consoleErrorCount = 0
    this.pageErrorCount = 0
    this.failedRequestCount = 0
    this.httpErrorCount = 0
    this.dialogCount = 0
    this.warnings = []
    this.viewport = { width: 1440, height: 900, scale: 1, mobile: false }
    this.loadWaiters = new Set()
    this.loadEpoch = 0
    this.crashed = false
    this.closed = false
    this.mainFrameId = null
    this.offEvent = browser.onEvent((message) => this.handleEvent(message))
  }

  static async open(browser) {
    const { targetId } = await browser.call('Target.createTarget', { url: 'about:blank' })
    const { sessionId } = await browser.call('Target.attachToTarget', { targetId, flatten: true })
    const page = new Page(browser, targetId, sessionId)
    try {
      await page.init()
      return page
    } catch (error) {
      await page.close().catch(() => {})
      throw error
    }
  }

  async init() {
    await Promise.all([
      this.call('Page.enable'),
      this.call('Runtime.enable'),
      this.call('Network.enable', { maxTotalBufferSize: 64 * 1024 * 1024, maxResourceBufferSize: 16 * 1024 * 1024 }),
      this.call('Network.setCacheDisabled', { cacheDisabled: true }),
      this.call('Log.enable').catch(() => {}),
    ])
  }

  call(method, params = {}, timeoutMs = 30_000) {
    if (this.crashed) return Promise.reject(new Error(`${method}: the page crashed`))
    return this.browser.call(method, params, this.sessionId, timeoutMs)
  }

  /** Subscribe to raw CDP events for this page's session (used by harvest). */
  onCdp(listener) {
    this.cdpListeners.add(listener)
    return () => this.cdpListeners.delete(listener)
  }

  handleEvent(message) {
    if (message.sessionId && message.sessionId !== this.sessionId) return
    const { method, params } = message
    if (method === 'Inspector.targetCrashed') {
      this.crashed = true
      this.warnings.push('The page crashed while capturing.')
      return
    }
    if (method === 'Page.loadEventFired') {
      this.loadEpoch += 1
      for (const resolve of [...this.loadWaiters]) resolve(true)
      this.loadWaiters.clear()
      return
    }
    if (method === 'Page.javascriptDialogOpening') {
      this.dialogCount += 1
      this.call('Page.handleJavaScriptDialog', { accept: false }).catch(() => {})
      return
    }
    if (method === 'Runtime.consoleAPICalled') {
      if (params?.type === 'error' || params?.type === 'assert') {
        this.consoleErrorCount += 1
        if (this.consoleErrors.length < MAX_LIST) {
          const text = (params.args || []).map((arg) => arg.value ?? arg.description ?? '').join(' ')
          this.consoleErrors.push(shortText(text || 'console error'))
        }
      }
    } else if (method === 'Runtime.exceptionThrown') {
      this.pageErrorCount += 1
      if (this.pageErrors.length < MAX_LIST) {
        const details = params?.exceptionDetails
        this.pageErrors.push(shortText(details?.exception?.description || details?.text || 'page error'))
      }
    } else if (method === 'Log.entryAdded') {
      if (params?.entry?.level === 'error') {
        this.consoleErrorCount += 1
        if (this.consoleErrors.length < MAX_LIST) {
          this.consoleErrors.push(shortText(params.entry.text || 'log error'))
        }
      }
    } else if (method === 'Network.requestWillBeSent') {
      const request = params?.request || {}
      const id = params?.requestId
      const url = request.url || ''
      if (id) {
        this.requests.set(id, { url, method: request.method || 'GET', type: params?.type || 'Other' })
        if (!url.startsWith('data:') && !url.startsWith('blob:')) this.inflight.add(id)
      }
      this.lastNetworkActivity = Date.now()
    } else if (method === 'Network.responseReceived') {
      const response = params?.response || {}
      if (params?.requestId) {
        this.responses.set(params.requestId, {
          url: response.url || '',
          status: response.status || 0,
          mimeType: response.mimeType || '',
          type: params?.type || 'Other',
        })
      }
      if ((response.status || 0) >= 400) {
        this.httpErrorCount += 1
        if (this.httpErrors.length < MAX_LIST) {
          this.httpErrors.push({ url: strippedUrl(response.url || ''), status: response.status, type: params?.type || 'Other' })
        }
      }
    } else if (method === 'Network.loadingFinished') {
      this.inflight.delete(params?.requestId)
      this.lastNetworkActivity = Date.now()
    } else if (method === 'Network.loadingFailed') {
      this.inflight.delete(params?.requestId)
      this.lastNetworkActivity = Date.now()
      if (!params?.canceled) {
        this.failedRequestCount += 1
        if (this.failedRequests.length < MAX_LIST) {
          const request = this.requests.get(params?.requestId)
          this.failedRequests.push({
            url: strippedUrl(request?.url || ''),
            type: request?.type || 'Other',
            error: shortText(params?.errorText || 'failed', 120),
          })
        }
      }
    }
    if (method) {
      for (const listener of [...this.cdpListeners]) {
        try { listener(method, params) } catch { /* observer fault */ }
      }
    }
  }

  async setViewport({ width, height = 900, scale = 1, mobile = width <= 600, reducedMotion = 'no-preference' }) {
    this.viewport = { width, height, scale, mobile }
    await this.call('Emulation.setDeviceMetricsOverride', {
      width,
      height,
      deviceScaleFactor: scale,
      mobile,
      screenWidth: width,
      screenHeight: height,
    })
    await this.call('Emulation.setEmulatedMedia', {
      features: [{ name: 'prefers-reduced-motion', value: reducedMotion === 'reduce' ? 'reduce' : 'no-preference' }],
    })
    if (mobile) await this.call('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 }).catch(() => {})
  }

  async waitForLoad(epoch, timeoutMs) {
    if (this.loadEpoch > epoch) return true
    let resolveWaiter
    const loaded = new Promise((resolve) => {
      resolveWaiter = resolve
      this.loadWaiters.add(resolve)
    })
    try {
      await timeout(loaded, timeoutMs, `The page did not finish loading within ${Math.round(timeoutMs / 1000)}s.`)
      return true
    } finally {
      this.loadWaiters.delete(resolveWaiter)
    }
  }

  async waitForNetworkIdle({ timeoutMs = DEFAULT_NETWORK_IDLE_MS, quietMs = 500 } = {}) {
    const started = Date.now()
    while (Date.now() - started < timeoutMs) {
      if (this.crashed) return false
      if (this.inflight.size === 0 && Date.now() - this.lastNetworkActivity >= quietMs) return true
      await sleep(50)
    }
    return false
  }

  async waitForFonts(timeoutMs = DEFAULT_FONT_WAIT_MS) {
    try {
      await timeout(
        this.evaluate(async () => {
          if (document.fonts?.ready) await document.fonts.ready
          return true
        }),
        timeoutMs,
        'fonts timed out',
      )
      return true
    } catch {
      return false
    }
  }

  /**
   * Navigate and wait: load event, bounded network idle, fonts, settle delay.
   */
  async navigate(url, options = {}) {
    const navTimeout = options.timeoutMs ?? DEFAULT_NAV_TIMEOUT_MS
    const idleTimeout = options.idleTimeoutMs ?? DEFAULT_NETWORK_IDLE_MS
    const waitMs = options.waitMs ?? 800
    this.loadEpoch = 0
    this.inflight.clear()
    this.lastNetworkActivity = Date.now()
    const navigation = await this.call('Page.navigate', { url }, navTimeout)
    if (navigation?.errorText) throw new Error(`Navigation failed: ${navigation.errorText}`)
    if (navigation?.frameId) this.mainFrameId = navigation.frameId
    await this.waitForLoad(0, navTimeout)
    const idle = await this.waitForNetworkIdle({ timeoutMs: idleTimeout })
    if (!idle) this.warnings.push('Network did not become idle before the timeout; late content may be missing.')
    const fonts = await this.waitForFonts()
    if (!fonts) this.warnings.push('Web fonts did not report ready before the timeout.')
    if (waitMs > 0) await sleep(waitMs)
  }

  async evaluate(fn, ...args) {
    const serialized = args.map((arg) => (arg === undefined ? 'undefined' : JSON.stringify(arg))).join(', ')
    const expression = `(${fn.toString()})(${serialized})`
    const result = await this.call('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: false,
    })
    if (result.exceptionDetails) {
      const description = result.exceptionDetails.exception?.description || result.exceptionDetails.text || 'evaluation failed'
      throw new Error(description.split('\n')[0])
    }
    return result.result?.value
  }

  /**
   * Capture a PNG screenshot. Full-page shots are capped at `maxHeight`.
   */
  async screenshot({ fullPage = false, maxHeight = 16_000 } = {}) {
    let width = this.viewport.width
    let height = this.viewport.height
    let truncated = false
    let pageHeight = null
    let params
    if (fullPage) {
      const metrics = await this.call('Page.getLayoutMetrics')
      const content = metrics.cssContentSize || metrics.contentSize
      pageHeight = Math.ceil(content?.height ?? this.viewport.height)
      width = Math.max(1, Math.min(Math.ceil(content?.width ?? this.viewport.width), 4000))
      height = Math.max(1, Math.min(pageHeight, maxHeight))
      truncated = pageHeight > maxHeight
      params = {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: true,
        clip: { x: 0, y: 0, width, height, scale: 1 },
      }
    } else {
      params = {
        format: 'png',
        fromSurface: true,
        captureBeyondViewport: false,
        clip: { x: 0, y: 0, width, height, scale: 1 },
      }
    }
    const shot = await this.call('Page.captureScreenshot', params, 60_000)
    const buffer = Buffer.from(shot.data, 'base64')
    return { buffer, width, height, truncated, pageHeight }
  }

  /** Scroll through the page to trigger lazy content, then return to the top. */
  async scrollThrough({ maxSteps = 40, maxScroll = 15_000, pauseMs = 90 } = {}) {
    return this.evaluate(async (steps, limit, pause) => {
      const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
      const height = () => Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight || 0)
      let y = 0
      let count = 0
      while (count < steps && y < limit) {
        const step = Math.max(200, Math.floor(window.innerHeight * 0.85))
        y = Math.min(y + step, limit, Math.max(0, height() - window.innerHeight))
        window.scrollTo(0, y)
        count += 1
        await wait(pause)
        if (y + window.innerHeight >= height() - 2 || y >= limit) break
      }
      window.scrollTo(0, 0)
      await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return { steps: count, scrollHeight: height() }
    }, maxSteps, maxScroll, pauseMs)
  }

  async state() {
    return this.evaluate(() => {
      const active = document.activeElement
      const describe = (el) => {
        if (!el) return ''
        const tag = el.tagName?.toLowerCase() || ''
        const id = el.id ? `#${el.id}` : ''
        const cls = typeof el.className === 'string' && el.className.trim()
          ? `.${el.className.trim().split(/\s+/).slice(0, 2).join('.')}`
          : ''
        return `${tag}${id}${cls}`.slice(0, 80)
      }
      return {
        url: location.href,
        title: document.title,
        scrollX: Math.round(window.scrollX),
        scrollY: Math.round(window.scrollY),
        innerWidth: window.innerWidth,
        innerHeight: window.innerHeight,
        scrollWidth: document.documentElement.scrollWidth,
        scrollHeight: document.documentElement.scrollHeight,
        activeElement: describe(active),
        bodyTextLength: (document.body?.innerText || '').length,
      }
    })
  }

  async elementRect(selector) {
    const rect = await this.evaluate((value) => {
      let element
      try { element = document.querySelector(value) } catch { return { error: 'invalid selector' } }
      if (!element) return { error: 'not found' }
      element.scrollIntoView({ block: 'center', inline: 'center', behavior: 'instant' })
      const box = element.getBoundingClientRect()
      if (box.width <= 0 || box.height <= 0) return { error: 'not visible' }
      return { x: box.x + box.width / 2, y: box.y + box.height / 2 }
    }, selector)
    if (rect?.error) throw new Error(`${selector}: ${rect.error}`)
    return rect
  }

  async mouseMove(x, y) {
    await this.call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y })
  }

  async click(selector) {
    const { x, y } = await this.elementRect(selector)
    await this.mouseMove(x, y)
    await this.call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 })
    await this.call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 })
  }

  async hover(selector) {
    const { x, y } = await this.elementRect(selector)
    await this.mouseMove(x, y)
    await sleep(250)
  }

  async focus(selector) {
    const ok = await this.evaluate((value) => {
      let element
      try { element = document.querySelector(value) } catch { return false }
      if (!element) return false
      element.scrollIntoView({ block: 'center', inline: 'center' })
      element.focus({ preventScroll: true })
      return document.activeElement === element
    }, selector)
    if (!ok) throw new Error(`${selector}: not found or not focusable`)
  }

  async pressKey(key) {
    const spec = KEY_CODES[key]
    if (!spec) throw new Error(`Unsupported key "${key}". Allowed: ${Object.keys(KEY_CODES).join(', ')}`)
    const base = { key: spec.key, code: spec.code, windowsVirtualKeyCode: spec.windowsVirtualKeyCode, nativeVirtualKeyCode: spec.windowsVirtualKeyCode }
    await this.call('Input.dispatchKeyEvent', { type: 'keyDown', ...base, ...(spec.text ? { text: spec.text } : {}) })
    await this.call('Input.dispatchKeyEvent', { type: 'keyUp', ...base })
  }

  async scrollTo(target) {
    const result = await this.evaluate((value) => {
      if (value === 'top') { window.scrollTo({ top: 0, behavior: 'instant' }); return true }
      if (value === 'bottom') { window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }); return true }
      let element
      try { element = document.querySelector(value) } catch { return false }
      if (!element) return false
      element.scrollIntoView({ block: 'start', behavior: 'instant' })
      return true
    }, target)
    if (!result) throw new Error(`scroll target not found: ${target}`)
  }

  diagnostics() {
    return {
      consoleErrors: [...this.consoleErrors],
      consoleErrorCount: this.consoleErrorCount,
      pageErrors: [...this.pageErrors],
      pageErrorCount: this.pageErrorCount,
      failedRequests: [...this.failedRequests],
      failedRequestCount: this.failedRequestCount,
      httpErrors: [...this.httpErrors],
      httpErrorCount: this.httpErrorCount,
      dialogsDismissed: this.dialogCount,
      warnings: [...this.warnings],
    }
  }

  async close() {
    if (this.closed) return
    this.closed = true
    try { this.offEvent?.() } catch { /* closed */ }
    try { await this.browser.call('Target.closeTarget', { targetId: this.targetId }, undefined, 3000) } catch { /* gone */ }
  }
}
