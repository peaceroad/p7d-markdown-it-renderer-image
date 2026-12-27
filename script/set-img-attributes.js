import {
  setImgSize,
  parseFrontmatter,
  getFrontmatter,
  normalizeRelativePath,
  resolveImageBase,
  classifyResizeHint,
  normalizeConditionalResize,
  normalizeOutputUrlMode,
  resizeValueReg,
  buildImageExtensionRegExp,
  getScaleSuffixInfo,
  isHttpUrl,
  isProtocolRelativeUrl,
  isFileUrl,
  hasUriScheme,
  isAbsolutePath,
  toFileUrl,
  escapeForRegExp,
  stripQueryHash,
  getImageName,
  applyOutputUrlMode,
} from './img-util.js'
import { defaultDomOptions } from './default-options.js'

export { defaultSharedOptions, defaultDomOptions, defaultNodeOptions } from './default-options.js'
export { classifyResizeHint }

const getAttr = (element, name) => {
  if (!element) return ''
  const value = element.getAttribute ? element.getAttribute(name) : null
  return value == null ? '' : value
}
const hasAttr = (element, name) => {
  if (!element) return false
  if (typeof element.hasAttribute === 'function') return element.hasAttribute(name)
  if (element.attributes && typeof element.attributes.has === 'function') return element.attributes.has(name)
  return element.getAttribute && element.getAttribute(name) != null
}
const setAttrIfChanged = (element, name, value) => {
  if (!element || typeof element.setAttribute !== 'function') return
  const nextValue = String(value)
  if (getAttr(element, name) === nextValue) return
  element.setAttribute(name, nextValue)
}
const removeAttrIfPresent = (element, name) => {
  if (!element || typeof element.removeAttribute !== 'function') return
  if (!hasAttr(element, name)) return
  element.removeAttribute(name)
}
const syncManagedAttr = (img, managed, name, enabled, value) => {
  if (managed.has(img)) {
    if (getAttr(img, name) === value) {
      if (enabled) return
      if (typeof img.removeAttribute === 'function') img.removeAttribute(name)
    }
    managed.delete(img)
  }
  if (enabled && !hasAttr(img, name) && typeof img.setAttribute === 'function') {
    img.setAttribute(name, value)
    managed.add(img)
  }
}
const parseJsonSafe = (value) => {
  try {
    return JSON.parse(value)
  } catch {
    return null
  }
}
const hasOption = (source, key) => source && Object.prototype.hasOwnProperty.call(source, key)
const rejectRemovedOptions = (option) => {
  if (hasOption(option, 'noUpscale')) {
    throw new Error('[renderer-image(dom)] noUpscale option was removed. Image sizes are always capped to intrinsic dimensions.')
  }
}
const originalSrcAttr = 'data-img-src-raw'
const defaultScaleSuffixDataAttr = 'data-img-scale-suffix'
const defaultObservedImgAttributes = defaultDomOptions.observeAttributeFilter
const defaultImgExtReg = buildImageExtensionRegExp(defaultDomOptions.checkImgExtensions)
const emptyResizeHintInfo = Object.freeze({ state: 'empty', normalizedResizeValue: '' })
const allowedPreviewModes = new Set(['output', 'markdown', 'local'])
const allowedLoadSrcStrategies = new Set(['output', 'raw', 'display'])
const probeCacheByOwner = new WeakMap()
const pendingProbeByImage = new WeakMap()
const resizeHintStateByImage = new WeakMap()
const managedDecoding = new WeakSet()
const managedLoading = new WeakSet()
const managedResizeTitleByImage = new WeakMap()
const managedImageScaleByImage = new WeakMap()
const managedSrcByImage = new WeakMap()
const createSummary = (total = 0) => ({
  total,
  processed: 0,
  pending: 0,
  sized: 0,
  failed: 0,
  timeout: 0,
  skipped: 0,
})
const emptyProbeResult = Object.freeze({
  status: 'failed',
  naturalWidth: 0,
  naturalHeight: 0,
})
const readPositiveIntAttr = (element, name) => {
  const value = Number(getAttr(element, name))
  if (!Number.isFinite(value) || value <= 0) return 0
  return Math.round(value)
}
const safeInvokeHook = (handler, img, info, errorLabel, suppressErrors = false) => {
  if (!handler) return
  try {
    handler(img, info)
  } catch (error) {
    if (!suppressErrors && typeof console !== 'undefined' && console && typeof console.error === 'function') {
      console.error(`[renderer-image(dom)] ${errorLabel} hook failed.`, error)
    }
  }
}
const normalizePrefixMap = (value) => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return []
  const entries = []
  for (const [from, to] of Object.entries(value)) {
    if (!from || typeof from !== 'string') continue
    if (typeof to !== 'string') continue
    entries.push([from, to])
  }
  return entries.sort((a, b) => b[0].length - a[0].length)
}
const applyPrefixMap = (value, entries) => {
  const text = String(value || '')
  if (!text || !entries || entries.length === 0) return text
  for (const [from, to] of entries) {
    if (text.startsWith(from)) return to + text.slice(from.length)
  }
  return text
}
const normalizeObserveAttributeFilter = (value) => {
  if (value === defaultObservedImgAttributes || !Array.isArray(value)) return [...defaultObservedImgAttributes]
  const normalized = []
  const seen = new Set()
  for (const entry of value) {
    if (typeof entry !== 'string') continue
    const attr = entry.trim().toLowerCase()
    if (!attr || seen.has(attr)) continue
    seen.add(attr)
    normalized.push(attr)
  }
  if (normalized.length === 0) return [...defaultObservedImgAttributes]
  return normalized
}
const normalizeNonNegativeNumber = (value) => Number.isFinite(value) && value >= 0 ? value : 0
const hasTagName = (node, lowerName, upperName) => {
  const tag = node && node.tagName
  if (tag === lowerName || tag === upperName) return true
  if (typeof tag !== 'string' || tag.length !== lowerName.length) return false
  return tag.toLowerCase() === lowerName
}
const isImgTag = (node) => {
  return hasTagName(node, 'img', 'IMG')
}
const collectImgFromIterable = (iterable) => {
  const images = []
  for (const node of iterable) {
    if (isImgTag(node)) images.push(node)
  }
  return images
}
const collectImages = (root) => {
  if (!root) return []
  if (Array.isArray(root)) return collectImgFromIterable(root)
  if (isImgTag(root)) return [root]
  if (typeof root.getElementsByTagName === 'function') return Array.from(root.getElementsByTagName('img'))
  if (typeof root.querySelectorAll === 'function') return Array.from(root.querySelectorAll('img'))
  if (typeof root !== 'string' && typeof root[Symbol.iterator] === 'function') return collectImgFromIterable(root)
  return []
}
const resolveOwnerFromItem = (item) => {
  if (!item || (typeof item !== 'object' && typeof item !== 'function')) return null
  if (item.nodeType === 9) return item
  if (item.ownerDocument && typeof item.ownerDocument === 'object') return item.ownerDocument
  if (item.documentElement || item.body) return item
  return null
}
const resolveOwnerFromIterable = (value) => {
  if (!value || typeof value === 'string') return null
  if (Array.isArray(value) || typeof value.length === 'number') {
    for (let index = 0; index < value.length; index += 1) {
      const owner = resolveOwnerFromItem(value[index])
      if (owner) return owner
    }
    return null
  }
  if (typeof value.size === 'number' && value.size > 0 && typeof value.values === 'function') {
    const iterator = value.values()
    if (!iterator || typeof iterator.next !== 'function') return null
    return resolveOwnerFromItem(iterator.next().value)
  }
  return null
}
const resolveCacheOwner = (root) => {
  if (!root || (typeof root !== 'object' && typeof root !== 'function')) return null
  return resolveOwnerFromIterable(root) || resolveOwnerFromItem(root) || root
}
const resolveMetaDocument = (root) => {
  const owner = resolveOwnerFromItem(root) || resolveOwnerFromIterable(root)
  if (owner && typeof owner.querySelector === 'function') return owner
  if (typeof document !== 'undefined' && document && typeof document.querySelector === 'function') {
    return document
  }
  return null
}
const resolveMetaObserverTarget = (root) => {
  const doc = resolveMetaDocument(root)
  if (!doc) return null
  const rootNode = root?.documentElement || root?.body || root
  if (doc === rootNode || doc.documentElement === rootNode) return null
  if (doc.head && doc.head !== rootNode) return doc.head
  const metaTag = typeof doc.querySelector === 'function'
    ? doc.querySelector('meta[name="markdown-frontmatter"]')
    : null
  if (metaTag?.parentNode && metaTag.parentNode !== rootNode) return metaTag.parentNode
  return null
}
const createProbeCacheState = () => ({
  entries: new Map(),
  inFlight: new Map(),
})
const getProbeCacheState = (context, root, images, maxEntries) => {
  if (maxEntries <= 0) {
    if (!context.probeRuntimeState) context.probeRuntimeState = { inFlight: new Map() }
    return context.probeRuntimeState
  }
  let owner = context.probeCacheOwner
  if (!owner) {
    owner = resolveOwnerFromIterable(images)
    if (!owner) owner = resolveCacheOwner(root)
    if (owner) context.probeCacheOwner = owner
  }
  if (owner && (typeof owner === 'object' || typeof owner === 'function')) {
    let state = probeCacheByOwner.get(owner)
    if (!state) {
      state = createProbeCacheState()
      probeCacheByOwner.set(owner, state)
    }
    return state
  }
  if (!context.probeCacheState) context.probeCacheState = createProbeCacheState()
  return context.probeCacheState
}
const readCachedProbeResult = (state, key, ttlMs, now) => {
  const cached = state.entries.get(key)
  if (!cached) return null
  state.entries.delete(key)
  if (cached.createdAt + ttlMs <= now) return null
  state.entries.set(key, cached)
  return cached.result
}
const setCachedProbeResult = (state, key, result, maxEntries) => {
  state.entries.delete(key)
  state.entries.set(key, { createdAt: Date.now(), result })
  while (state.entries.size > maxEntries) {
    state.entries.delete(state.entries.keys().next().value)
  }
}
const rendererBooleanOptionKeys = Object.freeze([
  'scaleSuffix',
  'resize',
  'lazyLoad',
  'asyncDecode',
  'resolveSrc',
  'setDomSrc',
  'enableSizeProbe',
  'awaitSizeProbes',
  'suppressNoopWarning',
  'autoHideResizeTitle',
  'keepPreviousDimensionsDuringResizeEdit',
])
const rendererStringOptionKeys = Object.freeze([
  'previewMode',
  'loadSrcStrategy',
  'urlImageBase',
  'outputUrlMode',
  'checkImgExtensions',
  'resizeDataAttr',
  'previewOutputSrcAttr',
  'suppressErrors',
])
const rendererNumberOptionKeys = Object.freeze([
  'sizeProbeTimeoutMs',
  'observeDebounceMs',
  'probeCacheMaxEntries',
  'probeCacheTtlMs',
  'probeNegativeCacheTtlMs',
])
const rendererObjectOptionKeys = Object.freeze([
  'loadSrcMap',
  'loadSrcPrefixMap',
  'conditionalResize',
])
// Meta settings come from JSON. Callbacks can only come from direct options.
const rendererOptionSpecs = Object.freeze([
  [rendererBooleanOptionKeys, (value) => typeof value === 'boolean'],
  [rendererStringOptionKeys, (value) => typeof value === 'string'],
  [rendererNumberOptionKeys, Number.isFinite],
  [rendererObjectOptionKeys, (value) => value && typeof value === 'object' && !Array.isArray(value)],
  [['observeAttributeFilter'], Array.isArray],
])
const applyRendererOptions = (targetOpt, rendererSettings, seedOption) => {
  if (!rendererSettings || typeof rendererSettings !== 'object') return
  for (const [keys, isValidValue] of rendererOptionSpecs) {
    for (const key of keys) {
      if (hasOption(seedOption, key)) continue
      const value = rendererSettings[key]
      if (isValidValue(value)) targetOpt[key] = value
    }
  }
}

const readMetaFrontmatter = (root) => {
  const metaTag = resolveMetaDocument(root)?.querySelector('meta[name="markdown-frontmatter"]')
  const content = metaTag?.getAttribute('content')
  if (!content) return null
  let parsed = parseJsonSafe(content)
  if (!parsed && content.includes('&quot;')) {
    parsed = parseJsonSafe(content.replace(/&quot;/g, '"'))
  }
  return parsed && typeof parsed === 'object' ? parsed : null
}

const buildContext = (markdownCont, option, root) => {
  const seedOption = option && typeof option === 'object' ? { ...option } : {}
  rejectRemovedOptions(seedOption)
  const currentOpt = { ...defaultDomOptions, ...seedOption }

  let frontmatter = markdownCont ? parseFrontmatter(markdownCont) : null
  const meta = currentOpt.readMeta ? readMetaFrontmatter(root) : null
  let extensionSettings = null
  if (meta) {
    const { _extensionSettings, ...frontmatterFromMeta } = meta
    if (typeof _extensionSettings === 'object') extensionSettings = _extensionSettings
    frontmatter = { ...frontmatter, ...frontmatterFromMeta }
  }

  const rendererSettings = extensionSettings?.rendererImage
  if (extensionSettings) {
    rejectRemovedOptions(rendererSettings)
    if (extensionSettings.notSetImageElementAttributes || extensionSettings.disableRendererImage) {
      return { skip: true, opt: currentOpt, seedOption }
    }
  }
  const isFilePage = typeof location !== 'undefined' && location?.protocol === 'file:'
  if (isFilePage) {
    if (!hasOption(seedOption, 'suppressErrors')) currentOpt.suppressErrors = 'local'
    if (!hasOption(seedOption, 'enableSizeProbe')) currentOpt.enableSizeProbe = false
  }
  if (rendererSettings) applyRendererOptions(currentOpt, rendererSettings, seedOption)
  if (!['none', 'all', 'local', 'remote'].includes(currentOpt.suppressErrors)) {
    const fallback = isFilePage ? 'local' : 'none'
    console.warn(`[renderer-image(dom)] Invalid suppressErrors value: ${currentOpt.suppressErrors}. Using '${fallback}'.`)
    currentOpt.suppressErrors = fallback
  }
  currentOpt.outputUrlMode = normalizeOutputUrlMode(currentOpt.outputUrlMode, (message) => {
    console.warn(`[renderer-image(dom)] ${message}`)
  })
  if (!allowedPreviewModes.has(currentOpt.previewMode)) {
    console.warn(`[renderer-image(dom)] Invalid previewMode: ${currentOpt.previewMode}. Using 'output'.`)
    currentOpt.previewMode = 'output'
  }
  if (currentOpt.loadSrcStrategy === 'final') currentOpt.loadSrcStrategy = 'output'
  if (!allowedLoadSrcStrategies.has(currentOpt.loadSrcStrategy)) {
    console.warn(`[renderer-image(dom)] Invalid loadSrcStrategy: ${currentOpt.loadSrcStrategy}. Using 'output'.`)
    currentOpt.loadSrcStrategy = 'output'
  }
  currentOpt.sizeProbeTimeoutMs = normalizeNonNegativeNumber(currentOpt.sizeProbeTimeoutMs)
  currentOpt.observeDebounceMs = normalizeNonNegativeNumber(currentOpt.observeDebounceMs)
  currentOpt.probeCacheMaxEntries = Math.floor(normalizeNonNegativeNumber(currentOpt.probeCacheMaxEntries))
  currentOpt.probeCacheTtlMs = normalizeNonNegativeNumber(currentOpt.probeCacheTtlMs)
  currentOpt.probeNegativeCacheTtlMs = normalizeNonNegativeNumber(currentOpt.probeNegativeCacheTtlMs)
  currentOpt.observeAttributeFilter = normalizeObserveAttributeFilter(currentOpt.observeAttributeFilter)
  if (typeof currentOpt.enableSizeProbe !== 'boolean') {
    currentOpt.enableSizeProbe = !isFilePage
  }
  const resolveSrcEnabled = currentOpt.resolveSrc

  const resolvedFrontmatter = frontmatter && getFrontmatter(frontmatter, {
    onWarning: (message) => console.warn(`[renderer-image(dom)] ${message}`),
  })
  const { url, urlimage, urlimagebase, lid, lmd, imageScale = null, imageScaleResizeValue = '' } = resolvedFrontmatter || {}
  const imageBase = resolveSrcEnabled
    ? resolveImageBase({
      url,
      urlimage,
      urlimagebase: urlimagebase || currentOpt.urlImageBase,
    })
    : ''
  const lidPattern = resolveSrcEnabled && lid
    ? new RegExp('^(?:\\./)?' + escapeForRegExp(lid))
    : null
  // getFrontmatter already normalized separators and added the trailing slash.
  const localDir = resolveSrcEnabled && lmd ? lmd : ''
  const adjustedLmd = isAbsolutePath(localDir) && !isProtocolRelativeUrl(localDir)
    ? toFileUrl(localDir)
    : localDir
  const resizeDataAttr = typeof currentOpt.resizeDataAttr === 'string' && currentOpt.resizeDataAttr.trim()
    ? currentOpt.resizeDataAttr
    : ''
  const conditionalResize = normalizeConditionalResize(currentOpt.conditionalResize, (message) => {
    console.warn(`[renderer-image(dom)] ${message}`)
  })
  const resizeOriginDataAttr = resizeDataAttr ? `${resizeDataAttr}-origin` : ''
  const outputSrcAttr = typeof currentOpt.previewOutputSrcAttr === 'string' && currentOpt.previewOutputSrcAttr.trim()
    ? currentOpt.previewOutputSrcAttr
    : ''
  const imgExtReg = currentOpt.checkImgExtensions === defaultDomOptions.checkImgExtensions
    ? new RegExp(defaultImgExtReg)
    : buildImageExtensionRegExp(currentOpt.checkImgExtensions)
  const loadSrcResolver = typeof currentOpt.loadSrcResolver === 'function' ? currentOpt.loadSrcResolver : null
  const loadSrcMap = currentOpt.loadSrcMap && typeof currentOpt.loadSrcMap === 'object'
    ? currentOpt.loadSrcMap
    : null
  const loadSrcPrefixEntries = normalizePrefixMap(currentOpt.loadSrcPrefixMap)
  const onImageProcessed = typeof currentOpt.onImageProcessed === 'function' ? currentOpt.onImageProcessed : null

  return {
    opt: currentOpt,
    seedOption,
    probeCacheOwner: null,
    imageBase,
    lidPattern,
    adjustedLmd,
    imgExtReg,
    resizeDataAttr,
    resizeOriginDataAttr,
    conditionalResize,
    outputSrcAttr,
    loadSrcResolver,
    loadSrcMap,
    loadSrcPrefixEntries,
    imageScale,
    imageScaleResizeValue,
    onImageProcessed,
  }
}

export const createContext = async (markdownCont = '', option = {}, root = null) =>
  buildContext(markdownCont, option, root)

export const applyImageTransforms = async (root, contextOrOptions = {}, markdownCont = '') => {
  if (!root) throw new Error('[renderer-image(dom)] root element is required')
  // Start in call order even when callers mix raw options and prebuilt contexts.
  const context = contextOrOptions && contextOrOptions.opt
    ? contextOrOptions
    : buildContext(markdownCont, contextOrOptions, root)
  const images = collectImages(root)
  if (context.skip) {
    for (const img of images) pendingProbeByImage.delete(img)
    return createSummary()
  }

  const {
    opt: currentOpt,
    imageBase,
    lidPattern,
    adjustedLmd,
    imgExtReg,
    resizeDataAttr,
    resizeOriginDataAttr,
    conditionalResize,
    outputSrcAttr,
    loadSrcResolver,
    loadSrcMap,
    loadSrcPrefixEntries,
    imageScale,
    imageScaleResizeValue,
    onImageProcessed,
  } = context

  const summary = createSummary(images.length)
  if (images.length === 0) return summary
  const probeCacheMaxEntries = currentOpt.probeCacheMaxEntries
  const probeCacheTtlMs = currentOpt.probeCacheTtlMs
  const probeNegativeCacheTtlMs = currentOpt.probeNegativeCacheTtlMs
  const suppressErrorMode = currentOpt.suppressErrors
  const suppressAllErrors = suppressErrorMode === 'all'
  const resolveSrcEnabled = currentOpt.resolveSrc
  const outputUrlMode = currentOpt.outputUrlMode
  const previewMode = currentOpt.previewMode
  const loadSrcStrategy = currentOpt.loadSrcStrategy
  const hasLoadSrcPrefixMap = loadSrcPrefixEntries.length > 0
  const setDomSrc = currentOpt.setDomSrc
  const resizeEnabled = currentOpt.resize
  const scaleSuffixEnabled = currentOpt.scaleSuffix
  const autoHideResizeTitle = currentOpt.autoHideResizeTitle
  const asyncDecodeEnabled = currentOpt.asyncDecode
  const lazyLoadEnabled = currentOpt.lazyLoad
  const keepPreviousDimensionsDuringResizeEdit = !!(resizeEnabled && currentOpt.keepPreviousDimensionsDuringResizeEdit)
  const enableSizeProbe = currentOpt.enableSizeProbe
  const awaitSizeProbes = currentOpt.awaitSizeProbes
  const onResizeHintEditingStateChange = typeof currentOpt.onResizeHintEditingStateChange === 'function'
    ? currentOpt.onResizeHintEditingStateChange
    : null
  const hasResizeHintEditingStateHook = !!(resizeEnabled && onResizeHintEditingStateChange)
  const tracksResizeHintState = keepPreviousDimensionsDuringResizeEdit || hasResizeHintEditingStateHook
  const successProbeCacheEnabled = probeCacheMaxEntries > 0 && probeCacheTtlMs > 0
  const negativeProbeCacheEnabled = probeCacheMaxEntries > 0 && probeNegativeCacheTtlMs > 0
  const probeCacheEnabled = successProbeCacheEnabled || negativeProbeCacheEnabled
  const timeoutMs = currentOpt.sizeProbeTimeoutMs
  let probeCacheState = null

  const emitImageProcessed = (img, status, width, height, loadSrc, finalSrc, displaySrc) => {
    if (!onImageProcessed) return
    safeInvokeHook(onImageProcessed, img, {
      status,
      width,
      height,
      loadSrc,
      finalSrc,
      displaySrc,
    }, 'onImageProcessed', suppressAllErrors)
  }
  const rememberResizeHintState = (img, state, sizeSrc) => {
    if (!tracksResizeHintState || !img) return
    resizeHintStateByImage.set(img, {
      state,
      sizeSrc: sizeSrc || '',
      width: readPositiveIntAttr(img, 'width'),
      height: readPositiveIntAttr(img, 'height'),
    })
  }
  const loadImageProbeResult = (loadSrc) => {
    let suppressLoadErrors = suppressAllErrors
    if (suppressErrorMode === 'local' || suppressErrorMode === 'remote') {
      const isRemote = isProtocolRelativeUrl(loadSrc) || (hasUriScheme(loadSrc) && !isFileUrl(loadSrc))
      suppressLoadErrors = suppressErrorMode === (isRemote ? 'remote' : 'local')
    }
    return new Promise((resolve) => {
      let settled = false
      let timeoutId = null
      const originalImage = new Image()
      const done = (status, naturalWidth = 0, naturalHeight = 0) => {
        if (settled) return
        settled = true
        if (timeoutId != null) clearTimeout(timeoutId)
        resolve({
          status,
          naturalWidth,
          naturalHeight,
        })
      }
      originalImage.onload = () => {
        if (settled) return
        const { naturalWidth, naturalHeight } = originalImage
        if (!naturalWidth || !naturalHeight) {
          done('failed')
          return
        }
        done('sized', naturalWidth, naturalHeight)
      }
      originalImage.onerror = () => {
        if (settled) return
        if (!suppressLoadErrors) {
          console.error(`[renderer-image(dom)] Can't load image: ${loadSrc}`)
        }
        done('failed')
      }

      if (timeoutMs > 0) {
        timeoutId = setTimeout(() => {
          done('timeout')
        }, timeoutMs)
      }

      try {
        originalImage.setAttribute('src', loadSrc)
        if (originalImage.complete) {
          originalImage.onload()
        }
      } catch (error) {
        if (!suppressLoadErrors) console.error(`[renderer-image(dom)] ${loadSrc}`, error)
        done('failed')
      }
    })
  }
  const resolveProbeResult = (loadSrc) => {
    if (!loadSrc) return Promise.resolve(emptyProbeResult)
    probeCacheState ??= getProbeCacheState(context, root, images, probeCacheMaxEntries)
    // Only failures and in-flight loads depend on the timeout policy.
    const successKey = successProbeCacheEnabled ? `success:${loadSrc}` : ''
    let negativeKey = ''
    if (probeCacheEnabled) {
      const now = Date.now()
      if (successKey) {
        const cached = readCachedProbeResult(probeCacheState, successKey, probeCacheTtlMs, now)
        if (cached) return Promise.resolve(cached)
      }
      if (negativeProbeCacheEnabled) {
        negativeKey = `negative:${timeoutMs}:${loadSrc}`
        const cached = readCachedProbeResult(probeCacheState, negativeKey, probeNegativeCacheTtlMs, now)
        if (cached) return Promise.resolve(cached)
      }
    }
    const { inFlight } = probeCacheState
    const flightKey = `${timeoutMs}:${loadSrc}`
    const pending = inFlight.get(flightKey)
    if (pending) return pending

    const promise = loadImageProbeResult(loadSrc)
      .then((result) => {
        const key = result.status === 'sized' ? successKey : negativeKey
        if (key) setCachedProbeResult(probeCacheState, key, result, probeCacheMaxEntries)
        return result
      })
      .finally(() => {
        inFlight.delete(flightKey)
      })
    inFlight.set(flightKey, promise)
    return promise
  }
  const tasks = enableSizeProbe && awaitSizeProbes ? [] : null

  for (const img of images) {
    if (!img) continue
    summary.processed += 1

    const currentSrcAttr = getAttr(img, 'src')
    const managedSrc = managedSrcByImage.get(img)
    const srcRaw = managedSrc?.displaySrc === currentSrcAttr ? managedSrc.srcRaw : currentSrcAttr
    const isLocalSrc = !isProtocolRelativeUrl(srcRaw)
      && !hasUriScheme(srcRaw)

    let resolvedSrc = srcRaw
    let localDisplaySrc = ''
    if (resolveSrcEnabled && isLocalSrc) {
      const srcBase = stripQueryHash(srcRaw)
      const srcSuffix = srcRaw.slice(srcBase.length)
      const localPath = normalizeRelativePath(lidPattern ? srcBase.replace(lidPattern, '') : srcBase)
      if (adjustedLmd) localDisplaySrc = adjustedLmd + localPath + srcSuffix
      const outputPath = imageBase && !localPath.startsWith('/')
        ? normalizeRelativePath(imageBase + localPath)
        : localPath
      resolvedSrc = outputPath + srcSuffix
    }
    const finalSrc = applyOutputUrlMode(resolvedSrc, outputUrlMode)
    let loadSrc = localDisplaySrc || finalSrc
    let displaySrc = finalSrc
    if (previewMode === 'markdown' && isLocalSrc) {
      displaySrc = srcRaw
    }
    if (previewMode === 'local' && isLocalSrc) {
      displaySrc = localDisplaySrc || srcRaw
    }

    if (loadSrcStrategy === 'raw') {
      loadSrc = srcRaw
    } else if (loadSrcStrategy === 'display') {
      loadSrc = displaySrc
    }
    if (hasLoadSrcPrefixMap) {
      loadSrc = applyPrefixMap(loadSrc, loadSrcPrefixEntries)
    }
    if (loadSrcResolver) {
      try {
        const resolved = loadSrcResolver(srcRaw, {
          finalSrc,
          loadSrc,
          isLocalSrc,
          isRemote: isHttpUrl(loadSrc) || isProtocolRelativeUrl(loadSrc),
        })
        if (typeof resolved === 'string' && resolved) {
          loadSrc = resolved
        }
      } catch (error) {
        if (!suppressAllErrors) {
          console.error('[renderer-image(dom)] loadSrcResolver hook failed.', error)
        }
      }
    } else if (loadSrcMap) {
      const mapped = loadSrcMap[srcRaw] || loadSrcMap[finalSrc]
      if (typeof mapped === 'string' && mapped) {
        loadSrc = mapped
      }
    }

    if (previewMode !== 'output') {
      if (srcRaw) setAttrIfChanged(img, originalSrcAttr, srcRaw)
      if (outputSrcAttr && finalSrc) setAttrIfChanged(img, outputSrcAttr, finalSrc)
    } else {
      removeAttrIfPresent(img, originalSrcAttr)
      if (outputSrcAttr) removeAttrIfPresent(img, outputSrcAttr)
    }

    if (setDomSrc) {
      setAttrIfChanged(img, 'src', displaySrc)
      // Only a rewritten display URL needs a separate copy of its raw source.
      if (srcRaw === displaySrc) {
        if (managedSrc) managedSrcByImage.delete(img)
      } else if (!managedSrc || managedSrc.srcRaw !== srcRaw || managedSrc.displaySrc !== displaySrc) {
        managedSrcByImage.set(img, { srcRaw, displaySrc })
      }
    }

    const expectedSrc = setDomSrc ? displaySrc : currentSrcAttr
    const previousResizeHintStateInfo = tracksResizeHintState
      ? (resizeHintStateByImage.get(img) || null)
      : null
    if (!resizeEnabled) {
      resizeHintStateByImage.delete(img)
    }

    const currentTitle = getAttr(img, 'title')
    const previousTitle = managedResizeTitleByImage.get(img)
    const storedTitle = resizeDataAttr ? getAttr(img, resizeDataAttr) : ''
    let storedResizeValue = ''
    if (storedTitle) {
      const normalizedStored = String(storedTitle).trim().replace('％', '%').toLowerCase()
      if (resizeValueReg.test(normalizedStored)) storedResizeValue = normalizedStored
    }
    // An earlier transform's scale is output, not a new title hint.
    const storedFromScale = storedResizeValue && getAttr(img, resizeOriginDataAttr) === 'imagescale'
    const previousScale = storedFromScale ? managedImageScaleByImage.get(img) : null
    const managedScale = previousScale && previousScale.attr === resizeDataAttr && previousScale.value === storedResizeValue
    if (storedFromScale && (imageScale || managedScale)) {
      storedResizeValue = ''
    }
    // A hidden title survives our own removal. Clearing a visible title or
    // its only remaining metadata must also clear the old resize hint.
    let titleAttr = currentTitle
    if (previousTitle && !currentTitle) {
      const sameAttr = resizeDataAttr && previousTitle.attr === resizeDataAttr
      const matches = storedResizeValue === previousTitle.normalizedResizeValue
      if (previousTitle.hidden && !hasAttr(img, 'title') && (matches || (!sameAttr && !storedTitle))) {
        titleAttr = previousTitle.title
      } else if (sameAttr && matches) {
        storedResizeValue = ''
      }
    }
    let resizeHintInfo = emptyResizeHintInfo
    if (resizeEnabled && titleAttr) {
      resizeHintInfo = previousTitle?.title === titleAttr ? previousTitle : classifyResizeHint(titleAttr)
    }
    const { state: resizeHintState, normalizedResizeValue: titleResizeValue } = resizeHintInfo
    if (hasResizeHintEditingStateHook) {
      const previousState = previousResizeHintStateInfo ? previousResizeHintStateInfo.state : null
      if (previousState !== resizeHintState) {
        const previousSize = previousResizeHintStateInfo
          && previousResizeHintStateInfo.width > 0
          && previousResizeHintStateInfo.height > 0
          ? {
            width: previousResizeHintStateInfo.width,
            height: previousResizeHintStateInfo.height,
          }
          : null
        // Retire the old probe before a hook can start a new transform.
        pendingProbeByImage.delete(img)
        safeInvokeHook(onResizeHintEditingStateChange, img, {
          state: resizeHintState,
          previousState,
          title: titleAttr,
          normalizedResizeValue: titleResizeValue,
          previousSize,
        }, 'onResizeHintEditingStateChange', suppressAllErrors)
        if (getAttr(img, 'title') !== currentTitle || getAttr(img, 'src') !== expectedSrc
          || (resizeDataAttr && getAttr(img, resizeDataAttr) !== storedTitle)) {
          summary.skipped += 1
          continue
        }
      }
    }
    const dataResize = titleAttr ? '' : storedResizeValue
    const resizeValue = titleResizeValue || dataResize
    const removeTitle = autoHideResizeTitle && !!titleResizeValue
    if (titleResizeValue && (removeTitle || resizeDataAttr)) {
      if (previousTitle !== resizeHintInfo || previousTitle.hidden !== removeTitle || previousTitle.attr !== resizeDataAttr) {
        managedResizeTitleByImage.set(img, {
          title: titleAttr, hidden: removeTitle, attr: resizeDataAttr,
          state: resizeHintState, normalizedResizeValue: titleResizeValue,
        })
      }
    } else if (previousTitle) {
      managedResizeTitleByImage.delete(img)
    }
    if (removeTitle) {
      if (currentTitle) removeAttrIfPresent(img, 'title')
    } else if (titleAttr !== currentTitle) {
      setAttrIfChanged(img, 'title', titleAttr)
    }
    const useImageScale = imageScaleResizeValue && !(resizeEnabled && resizeValue)
    const effectiveResizeValue = useImageScale ? imageScaleResizeValue : resizeValue
    if (resizeDataAttr) {
      const fromImageScale = useImageScale || (dataResize && storedFromScale)
      if (useImageScale) {
        if (!managedScale || previousScale.value !== imageScaleResizeValue) {
          managedImageScaleByImage.set(img, { attr: resizeDataAttr, value: imageScaleResizeValue })
        }
      } else if (previousScale) {
        managedImageScaleByImage.delete(img)
      }
      if (effectiveResizeValue) setAttrIfChanged(img, resizeDataAttr, effectiveResizeValue)
      else removeAttrIfPresent(img, resizeDataAttr)
      if (fromImageScale) setAttrIfChanged(img, resizeOriginDataAttr, 'imagescale')
      else removeAttrIfPresent(img, resizeOriginDataAttr)
    }
    syncManagedAttr(img, managedDecoding, 'decoding', asyncDecodeEnabled, 'async')
    syncManagedAttr(img, managedLoading, 'loading', lazyLoadEnabled, 'lazy')

    const sizeSrc = finalSrc || srcRaw || loadSrc
    const imgName = scaleSuffixEnabled ? getImageName(sizeSrc) : ''
    const scaleSuffixInfo = scaleSuffixEnabled ? getScaleSuffixInfo(imgName) : null
    const scaleSuffixValue = scaleSuffixInfo?.value || ''
    if (scaleSuffixValue) setAttrIfChanged(img, defaultScaleSuffixDataAttr, scaleSuffixValue)
    else removeAttrIfPresent(img, defaultScaleSuffixDataAttr)
    const shouldKeepPendingDimensions = keepPreviousDimensionsDuringResizeEdit
      && resizeHintState === 'pending'
      && previousResizeHintStateInfo?.sizeSrc === sizeSrc
      && readPositiveIntAttr(img, 'width') > 0
      && readPositiveIntAttr(img, 'height') > 0
    if (!enableSizeProbe || shouldKeepPendingDimensions || !sizeSrc || !imgExtReg.test(stripQueryHash(sizeSrc))) {
      pendingProbeByImage.delete(img)
      summary.skipped += 1
      rememberResizeHintState(img, resizeHintState, sizeSrc)
      emitImageProcessed(img, 'skipped', 0, 0, loadSrc, finalSrc, displaySrc)
      continue
    }

    // Loads can be shared. Each transform has its own promise, even for the same URL.
    const promise = resolveProbeResult(loadSrc).then(({ status, naturalWidth, naturalHeight }) => {
      const current = pendingProbeByImage.get(img) === promise
      if (current) pendingProbeByImage.delete(img)
      // The editor can change the element before the observer's next batch.
      if (!current || getAttr(img, 'src') !== expectedSrc
        || (resizeEnabled && getAttr(img, 'title') !== (removeTitle ? '' : titleAttr))
        || (resizeEnabled && resizeDataAttr && getAttr(img, resizeDataAttr) !== effectiveResizeValue)) {
        summary.skipped += 1
        return
      }
      let width = 0
      let height = 0
      if (status === 'sized') {
        const sized = setImgSize(
          imgName,
          { width: naturalWidth, height: naturalHeight },
          scaleSuffixEnabled,
          resizeEnabled,
          resizeValue,
          imageScale,
          conditionalResize,
          scaleSuffixInfo,
          resizeValue
        )
        width = sized.width
        height = sized.height
        setAttrIfChanged(img, 'width', width)
        setAttrIfChanged(img, 'height', height)
      }
      summary[status] += 1
      rememberResizeHintState(img, resizeHintState, sizeSrc)
      emitImageProcessed(img, status, width, height, loadSrc, finalSrc, displaySrc)
    })
    pendingProbeByImage.set(img, promise)
    summary.pending += 1
    if (tasks) tasks.push(promise)
    else promise.catch(() => {})
  }

  if (tasks?.length) {
    await Promise.allSettled(tasks)
    summary.pending = 0
  }

  return summary
}

export const startObserver = async (root, contextOrOptions = {}, markdownCont = '') => {
  if (!root) throw new Error('[renderer-image(dom)] root element is required')
  if (typeof MutationObserver !== 'function') {
    rejectRemovedOptions(contextOrOptions)
    return { disconnect: () => {} }
  }
  const contextSeedOptions = contextOrOptions && contextOrOptions.opt
    ? (contextOrOptions.seedOption || contextOrOptions.opt)
    : contextOrOptions

  let context = contextOrOptions && contextOrOptions.opt
    ? contextOrOptions
    : await createContext(markdownCont, contextSeedOptions, root)

  let disposed = false
  let frameScheduled = false
  let frameHandle = null
  let frameUsesTimeout = false
  let debounceHandle = null
  let running = false
  let pending = false
  let pendingAll = false
  const pendingImages = new Set()
  const rootNode = root.documentElement || root.body || root
  const metaObserverTarget = context.opt.readMeta ? resolveMetaObserverTarget(root) : null
  const isWithinObservedRoot = (img) => {
    if (rootNode && typeof rootNode.contains === 'function') {
      return rootNode === img || rootNode.contains(img)
    }
    return typeof img?.isConnected !== 'boolean' || img.isConnected
  }
  const observerOptionsBase = {
    childList: true,
    subtree: true,
    attributes: true,
  }
  let observer = null
  let observerAttributeFilter = []
  let observedImgAttributes = new Set(normalizeObserveAttributeFilter(context?.opt?.observeAttributeFilter))
  let observeDebounceMs = normalizeNonNegativeNumber(context?.opt?.observeDebounceMs)
  const hasSameObserverFilter = (current, next) => {
    if (current.length !== next.length) return false
    for (const item of next) {
      if (!current.includes(item)) return false
    }
    return true
  }
  const getObserverAttributeFilter = () => {
    const filter = Array.from(observedImgAttributes)
    if (context?.opt?.readMeta && !filter.includes('content')) filter.push('content')
    return filter
  }
  const observeTarget = (target) => {
    if (!target) return
    observer.observe(target, {
      ...observerOptionsBase,
      attributeFilter: observerAttributeFilter,
    })
  }
  const observeTargets = () => {
    observeTarget(rootNode)
    if (context?.opt?.readMeta && metaObserverTarget && metaObserverTarget !== rootNode) {
      observeTarget(metaObserverTarget)
    }
  }
  const reconnectObserverIfNeeded = () => {
    if (!observer) return
    const nextFilter = getObserverAttributeFilter()
    if (hasSameObserverFilter(observerAttributeFilter, nextFilter)) return
    observerAttributeFilter = nextFilter
    observer.disconnect()
    observeTargets()
  }
  const refreshObserverConfig = () => {
    observedImgAttributes = new Set(normalizeObserveAttributeFilter(context?.opt?.observeAttributeFilter))
    observeDebounceMs = normalizeNonNegativeNumber(context?.opt?.observeDebounceMs)
  }

  const runProcess = async () => {
    if (disposed) return
    if (running) {
      pending = true
      return
    }
    running = true
    try {
      do {
        if (disposed) break
        pending = false
        const useAll = pendingAll
        const targets = useAll
          ? root
          : Array.from(pendingImages).filter(isWithinObservedRoot)
        pendingAll = false
        pendingImages.clear()
        if (!useAll && targets.length === 0) continue
        if (!context || !context.opt) {
          context = await createContext(markdownCont, contextSeedOptions, root)
          refreshObserverConfig()
          reconnectObserverIfNeeded()
        }
        await applyImageTransforms(targets, context)
      } while (pending)
    } finally {
      running = false
    }
  }

  const scheduleFrameProcess = () => {
    if (disposed || frameScheduled) return
    frameScheduled = true
    const run = () => {
      frameScheduled = false
      frameHandle = null
      if (disposed) return
      runProcess().catch((error) => {
        if (context?.opt?.suppressErrors !== 'all') {
          console.error('[renderer-image(dom)] MutationObserver processing failed.', error)
        }
      })
    }
    if (typeof requestAnimationFrame === 'function') {
      frameUsesTimeout = false
      frameHandle = requestAnimationFrame(run)
    } else {
      frameUsesTimeout = true
      frameHandle = setTimeout(run, 50)
    }
  }
  const scheduleProcess = () => {
    if (disposed) return
    if (observeDebounceMs > 0) {
      if (debounceHandle != null) clearTimeout(debounceHandle)
      debounceHandle = setTimeout(() => {
        debounceHandle = null
        scheduleFrameProcess()
      }, observeDebounceMs)
      return
    }
    scheduleFrameProcess()
  }

  const isElementNode = (node) => node && node.nodeType === 1
  const isMetaNode = (node) => {
    if (!context?.opt?.readMeta || !isElementNode(node)) return false
    return hasTagName(node, 'meta', 'META') && node.getAttribute('name') === 'markdown-frontmatter'
  }
  const isImageNode = (node) => isElementNode(node) && isImgTag(node)

  const collectImagesFromNodes = (nodes) => {
    if (!nodes) return
    for (const node of nodes) {
      if (!isElementNode(node)) continue
      if (isImageNode(node)) {
        pendingImages.add(node)
        continue
      }
      let images = null
      if (typeof node.getElementsByTagName === 'function') {
        images = node.getElementsByTagName('img')
      } else if (typeof node.querySelectorAll === 'function') {
        images = node.querySelectorAll('img')
      }
      if (images) {
        for (const image of images) pendingImages.add(image)
      }
    }
  }

  const hasMetaInNodes = (nodes) => {
    if (!context?.opt?.readMeta || !nodes) return false
    for (const node of nodes) {
      if (!isElementNode(node)) continue
      if (isMetaNode(node)) return true
      if (node.querySelector && node.querySelector('meta[name="markdown-frontmatter"]')) return true
    }
    return false
  }

  observer = new MutationObserver((mutations) => {
    if (disposed) return
    let shouldSchedule = false
    let metaChanged = false
    for (const mutation of mutations) {
      if (!mutation) continue
      if (mutation.type === 'attributes') {
        const target = mutation.target
        const attributeName = typeof mutation.attributeName === 'string'
          ? mutation.attributeName.toLowerCase()
          : ''
        if (isImageNode(target) && observedImgAttributes.has(attributeName)) {
          // Hiding a resize hint is not another edit.
          if (attributeName === 'title' && managedResizeTitleByImage.get(target)?.hidden && !hasAttr(target, 'title')) continue
          pendingImages.add(target)
          shouldSchedule = true
          continue
        }
        if (isMetaNode(target) && attributeName === 'content') {
          metaChanged = true
          shouldSchedule = true
          continue
        }
        continue
      }
      if (mutation.type !== 'childList') continue
      if (mutation.addedNodes && mutation.addedNodes.length > 0) {
        collectImagesFromNodes(mutation.addedNodes)
        if (pendingImages.size > 0) shouldSchedule = true
        if (hasMetaInNodes(mutation.addedNodes)) {
          metaChanged = true
          shouldSchedule = true
        }
      }
      if (mutation.removedNodes && mutation.removedNodes.length > 0) {
        if (hasMetaInNodes(mutation.removedNodes)) {
          metaChanged = true
          shouldSchedule = true
        }
      }
    }
    if (metaChanged) {
      pendingAll = true
      pendingImages.clear()
      context = null
    }
    if (shouldSchedule) scheduleProcess()
  })

  observerAttributeFilter = getObserverAttributeFilter()
  observeTargets()

  return {
    disconnect: () => {
      disposed = true
      observer.disconnect()
      if (debounceHandle != null) {
        clearTimeout(debounceHandle)
        debounceHandle = null
      }
      if (frameHandle != null) {
        if (frameUsesTimeout) {
          clearTimeout(frameHandle)
        } else if (typeof cancelAnimationFrame === 'function') {
          cancelAnimationFrame(frameHandle)
        }
        frameHandle = null
      }
      pendingImages.clear()
    },
  }
}

/**
 * High-level helper for live previews.
 * Creates context, applies transforms once, and optionally starts observation.
 */
export const runInPreview = async (setup = {}) => {
  const safeSetup = setup && typeof setup === 'object' ? setup : {}
  const {
    root,
    markdownCont: markdownValue,
    observe: observeValue,
    context: contextValue,
    ...option
  } = safeSetup
  if (!root) throw new Error('[renderer-image(dom)] runInPreview requires root.')

  const markdownCont = typeof markdownValue === 'string' ? markdownValue : ''
  const observe = !!observeValue
  const providedContext = contextValue && contextValue.opt ? contextValue : null
  if (providedContext) rejectRemovedOptions(option)

  const context = providedContext || buildContext(markdownCont, option, root)
  const summary = await applyImageTransforms(root, context)
  const observer = observe ? await startObserver(root, context, markdownCont) : null
  return { context, summary, observer }
}

/**
 * Applies image transforms to an HTML string using DOMParser.
 * Useful for source views or processing HTML without mounting it to the main DOM.
 */
export const applyImageTransformsToString = async (htmlString, contextOrOptions = {}, markdownCont = '') => {
  if (typeof DOMParser === 'undefined') {
    rejectRemovedOptions(contextOrOptions)
    throw new Error('[renderer-image(dom)] DOMParser is not available.')
  }
  const parser = new DOMParser()
  const doc = parser.parseFromString(String(htmlString || ''), 'text/html')
  await applyImageTransforms(doc.body, contextOrOptions, markdownCont)
  return doc.body.innerHTML
}

let warnedDefaultExport = false
const shouldSuppressNoopWarning = (option) => {
  if (option && option.suppressNoopWarning) return true
  if (typeof process !== 'undefined' && process?.env?.NODE_ENV === 'production') return true
  return false
}
const mditRendererImageBrowser = (_md, _option) => {
  rejectRemovedOptions(_option)
  if (warnedDefaultExport || shouldSuppressNoopWarning(_option)) return Promise.resolve()
  if (typeof console !== 'undefined' && console && typeof console.warn === 'function') {
    console.warn('[renderer-image(dom)] Default export is a no-op in the browser. Use createContext/applyImageTransforms/startObserver/runInPreview instead.')
  }
  warnedDefaultExport = true
  return Promise.resolve()
}

export default mditRendererImageBrowser
