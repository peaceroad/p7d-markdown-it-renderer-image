import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'
import fetch from 'sync-fetch'
import { imageDimensionsFromData } from 'image-dimensions'
import { defaultNodeOptions } from './script/default-options.js'
import { getSvgDimensionsFromData } from './script/svg-dimensions.js'
import {
  setImgSize,
  getFrontmatter,
  normalizeRelativePath,
  resolveImageBase,
  normalizeResizeValue,
  normalizeConditionalResize,
  normalizeOutputUrlMode,
  buildImageExtensionRegExp,
  getImageName,
  getScaleSuffixInfo,
  isHttpUrl,
  isProtocolRelativeUrl,
  isFileUrl,
  hasUriScheme,
  stripQueryHash,
  applyOutputUrlMode,
  safeDecodeUri,
} from './script/img-util.js'

export { defaultSharedOptions, defaultDomOptions, defaultNodeOptions } from './script/default-options.js'
export { classifyResizeHint } from './script/img-util.js'

const globalFailedImgLoads = new Set()
const globalMissingMdPathWarnings = new Set()
const globalLogSetMaxEntries = 2048
const yamlFrontmatterFence = '---\n'
const defaultScaleSuffixDataAttr = 'data-img-scale-suffix'
const rendererImageInstalledKey = Symbol.for('@peaceroad/markdown-it-renderer-image/installed')
const initialImageHeaderBytes = 64 * 1024
const localImageHeaderMaxBytes = 512 * 1024
const svgExtensionReg = /\.svg$/i

const parseImageDimensions = (data) => {
  const dimensions = imageDimensionsFromData(data)
  if (!dimensions) return null
  if (
    !Number.isSafeInteger(dimensions.width)
    || !Number.isSafeInteger(dimensions.height)
    || dimensions.width <= 0
    || dimensions.height <= 0
  ) {
    throw new TypeError('Unsupported or invalid image data')
  }
  return dimensions
}
const getImageDimensionParser = (src) => (
  svgExtensionReg.test(stripQueryHash(src))
    ? getSvgDimensionsFromData
    : parseImageDimensions
)
const getImageDimensions = (data, parseDimensions) => {
  const initialData = data.byteLength > initialImageHeaderBytes
    ? data.subarray(0, initialImageHeaderBytes)
    : data
  const dimensions = parseDimensions(initialData)
    || (initialData === data ? null : parseDimensions(data))
  if (!dimensions) throw new TypeError('Unsupported or invalid image data')
  return dimensions
}
const readImageBytes = (file, bytes, offset, targetLength) => {
  while (offset < targetLength) {
    const bytesRead = fs.readSync(file, bytes, offset, targetLength - offset, offset)
    if (bytesRead === 0) break
    offset += bytesRead
  }
  return offset
}
const getLocalImageDimensions = (src) => {
  const parseDimensions = getImageDimensionParser(src)
  const file = fs.openSync(src, 'r')
  try {
    const fileSize = fs.fstatSync(file).size
    const maxByteLength = Math.min(fileSize, localImageHeaderMaxBytes)
    if (maxByteLength <= 0) throw new TypeError('Empty image data')

    const initialLength = Math.min(maxByteLength, initialImageHeaderBytes)
    let bytes = Buffer.allocUnsafe(initialLength)
    let offset = readImageBytes(file, bytes, 0, initialLength)
    let dimensions = parseDimensions(bytes.subarray(0, offset))
    if (!dimensions && offset === initialLength && initialLength < maxByteLength) {
      const expandedBytes = Buffer.allocUnsafe(maxByteLength)
      bytes.copy(expandedBytes, 0, 0, offset)
      bytes = expandedBytes
      offset = readImageBytes(file, bytes, offset, maxByteLength)
      dimensions = parseDimensions(bytes.subarray(0, offset))
    }
    if (!dimensions) throw new TypeError('Unsupported or invalid image data')
    return dimensions
  } finally {
    fs.closeSync(file)
  }
}

const getRemoteFetchTargets = (value) => {
  if (!isProtocolRelativeUrl(value)) return [value]
  return [`https:${value}`, `http:${value}`]
}
const getRemoteFailureMessage = (src, failure) => {
  if (failure.type === 'too-large') {
    return `[renderer-image] Skip image (too large: ${failure.contentLength} bytes): ${src}`
  }
  if (isProtocolRelativeUrl(src)) {
    return `[renderer-image] Can't load image: ${src} (tried https and http)`
  }
  if (failure.type === 'status') {
    return `[renderer-image] Can't load image (HTTP ${failure.status}): ${src}`
  }
  return `[renderer-image] Can't load image: ${src}`
}
const getRemoteImgData = (src, timeout, remoteMaxBytes) => {
  const targets = getRemoteFetchTargets(src)
  const parseDimensions = getImageDimensionParser(src)
  let lastFailure = null
  for (const target of targets) {
    try {
      const response = fetch(target, timeout ? { timeout } : undefined)
      const responseStatus = typeof response?.status === 'number' ? response.status : 200
      if (responseStatus < 200 || responseStatus >= 300) {
        lastFailure = { type: 'status', status: responseStatus }
        continue
      }
      const contentLength = Number(response?.headers?.get?.('content-length'))
      if (Number.isFinite(contentLength) && remoteMaxBytes && contentLength > remoteMaxBytes) {
        return { type: 'too-large', contentLength }
      }
      const buffer = response.buffer()
      if (remoteMaxBytes && buffer.length > remoteMaxBytes) {
        return { type: 'too-large', contentLength: buffer.length }
      }
      return { type: 'success', data: getImageDimensions(buffer, parseDimensions) }
    } catch {
      lastFailure = { type: 'fetch' }
    }
  }
  return lastFailure || { type: 'fetch' }
}
const shouldLogOnce = (context, globalSet, key) => {
  if (globalSet.has(key) || context.logged?.has(key)) return false
  // Keep this render deduplicated even if the global set evicts an entry.
  context.logged ??= new Set()
  context.logged.add(key)
  globalSet.add(key)
  if (globalSet.size > globalLogSetMaxEntries) globalSet.delete(globalSet.values().next().value)
  return true
}
const normalizeNonNegativeNumberOption = (value, fallback, name, integer = false) => {
  if (Number.isFinite(value) && value >= 0) {
    return integer ? Math.floor(value) : value
  }
  console.warn(`[renderer-image] Invalid ${name} value: ${value}. Using ${fallback}.`)
  return fallback
}
const nonEmptyFrontmatter = (value) => {
  if (!value || typeof value !== 'object') return null
  for (const key in value) {
    if (Object.prototype.hasOwnProperty.call(value, key)) return value
  }
  return null
}
const sourceStartsWithFrontmatter = (value) => {
  return typeof value === 'string' && (value === '---' || value.startsWith(yamlFrontmatterFence))
}
const resolveRenderFrontmatter = (state, md) => {
  const env = state?.env
  if (env && Object.prototype.hasOwnProperty.call(env, 'frontmatter')) {
    return nonEmptyFrontmatter(env.frontmatter)
  }
  // Fall back to md-scoped metadata only for documents that actually look like
  // they carry YAML frontmatter in this render, to avoid cross-render leakage.
  if (!sourceStartsWithFrontmatter(state?.src)) return null
  return nonEmptyFrontmatter(md?.frontmatter) ?? nonEmptyFrontmatter(md?.meta)
}

const localPathFromFileUrl = (url) => {
  try {
    return fileURLToPath(url)
  } catch {
    return ''
  }
}
const resolveMdDir = (value) => {
  if (!value) return ''
  const input = String(value)
  const text = isFileUrl(input) ? localPathFromFileUrl(input) : input
  if (!text) return ''
  try {
    const stat = fs.statSync(text, { throwIfNoEntry: false })
    if (stat) return stat.isDirectory() ? text : path.dirname(text)
  } catch {
    // fall back to heuristics when the path does not exist
  }
  if (/[\\/]$/.test(text)) return text.replace(/[\\/]+$/, '')
  if (path.extname(text)) return path.dirname(text)
  return text
}

const resolveLocalImagePath = (context, srcBase, cacheMax) => {
  if (srcBase === context.lastLocalSrc) return context.lastLocalPath
  const resolved = path.resolve(context.mdDir, safeDecodeUri(srcBase).replace(/\\/g, '/'))
  // Reuse only the last resolution. Relative directories can depend on process.cwd().
  if (cacheMax > 0 && path.isAbsolute(context.mdDir)) {
    context.lastLocalSrc = srcBase
    context.lastLocalPath = resolved
  }
  return resolved
}

const getImgData = (src, isRemote, context, opt) => {
  const cacheKey = `${isRemote ? 'remote' : 'local'}:${src}`
  const cached = context.imgDataCache?.get(cacheKey)
  if (cached !== undefined) return cached

  // Cache failed loads as null so a miss (undefined) stays distinguishable.
  let data
  let remoteResult
  if (isRemote) {
    remoteResult = getRemoteImgData(src, opt.remoteTimeout, opt.remoteMaxBytes)
    data = remoteResult.type === 'success' ? remoteResult.data : null
  } else {
    try {
      data = getLocalImageDimensions(src)
    } catch {
      data = null
    }
  }
  if (!data && opt.suppressErrors !== 'all' && opt.suppressErrors !== (isRemote ? 'remote' : 'local')) {
    if (shouldLogOnce(context, globalFailedImgLoads, cacheKey)) {
      console.error(isRemote ? getRemoteFailureMessage(src, remoteResult) : `[renderer-image] Can't load image: ${src}`)
    }
  }
  if (opt.cacheMax > 0) {
    context.imgDataCache ??= new Map()
    const { imgDataCache } = context
    imgDataCache.set(cacheKey, data)
    if (imgDataCache.size > opt.cacheMax) imgDataCache.delete(imgDataCache.keys().next().value)
  }
  return data
}

const mditRendererImage = (md, option) => {
  const opt = { ...defaultNodeOptions, ...(option && typeof option === 'object' ? option : null) }
  if (Object.prototype.hasOwnProperty.call(opt, 'noUpscale')) {
    throw new Error('[renderer-image] noUpscale option was removed. Image sizes are always capped to intrinsic dimensions.')
  }
  if (md?.[rendererImageInstalledKey]) {
    console.warn('[renderer-image] Plugin already installed on this markdown-it instance. Create a new instance to use different options.')
    return
  }

  if (!['none', 'all', 'local', 'remote'].includes(opt.suppressErrors)) {
    console.warn(`[renderer-image] Invalid suppressErrors value: ${opt.suppressErrors}. Using 'none'.`)
    opt.suppressErrors = 'none'
  }
  opt.outputUrlMode = normalizeOutputUrlMode(opt.outputUrlMode, (message) => {
    console.warn(`[renderer-image] ${message}`)
  })
  opt.cacheMax = normalizeNonNegativeNumberOption(opt.cacheMax, defaultNodeOptions.cacheMax, 'cacheMax', true)
  // sync-fetch accepts integer milliseconds. Only an explicit zero disables the timeout.
  opt.remoteTimeout = Math.ceil(normalizeNonNegativeNumberOption(opt.remoteTimeout, defaultNodeOptions.remoteTimeout, 'remoteTimeout'))
  opt.remoteMaxBytes = normalizeNonNegativeNumberOption(opt.remoteMaxBytes, defaultNodeOptions.remoteMaxBytes, 'remoteMaxBytes')

  const imgExtReg = buildImageExtensionRegExp(opt.checkImgExtensions)
  const remoteSizeEnabled = !opt.disableRemoteSize
  const resolvedOptMdDir = opt.mdPath ? resolveMdDir(opt.mdPath) : undefined
  const resolveSrcEnabled = opt.resolveSrc
  const outputUrlMode = opt.outputUrlMode
  const hasOptUrlImageBase = !!opt.urlImageBase
  const resizeEnabled = opt.resize
  const autoHideResizeTitle = opt.autoHideResizeTitle
  const asyncDecodeEnabled = opt.asyncDecode
  const lazyLoadEnabled = opt.lazyLoad
  const scaleSuffixEnabled = opt.scaleSuffix
  const conditionalResize = normalizeConditionalResize(opt.conditionalResize, (message) => {
    console.warn(`[renderer-image] ${message}`)
  })
  const resizeDataAttr = typeof opt.resizeDataAttr === 'string' && opt.resizeDataAttr.trim()
    ? opt.resizeDataAttr
    : ''
  const resizeOriginDataAttr = resizeDataAttr ? `${resizeDataAttr}-origin` : ''

  const removeTokenAttr = (token, name) => {
    const index = token.attrIndex(name)
    if (index >= 0) token.attrs.splice(index, 1)
  }

  Object.defineProperty(md, rendererImageInstalledKey, {
    configurable: false,
    enumerable: false,
    value: true,
    writable: false,
  })

  const createRenderContext = (state) => {
    const frontmatter = resolveRenderFrontmatter(state, md)
    const parsed = frontmatter ? getFrontmatter(frontmatter, {
      onWarning: (message) => console.warn(`[renderer-image] ${message}`),
    }) : null
    const rewriteSrc = resolveSrcEnabled && (!!frontmatter || hasOptUrlImageBase)
    return {
      rewriteSrc,
      lid: parsed?.lid,
      imageScale: parsed?.imageScale,
      imageScaleResizeValue: parsed?.imageScaleResizeValue,
      imageBase: rewriteSrc ? resolveImageBase({
        url: parsed?.url,
        urlimage: parsed?.urlimage,
        urlimagebase: parsed?.urlimagebase || opt.urlImageBase,
      }) : '',
      mdDir: resolvedOptMdDir,
      imgDataCache: null,
      logged: null,
    }
  }

  const processImageToken = (token, context, state) => {
    const originalSrc = token.attrGet('src')
    const srcRaw = originalSrc || ''
    const srcBase = stripQueryHash(srcRaw)
    const titleRaw = resizeEnabled ? token.attrGet('title') : null
    const isProtocolRelative = isProtocolRelativeUrl(srcBase)
    const isLocal = !isProtocolRelative && !hasUriScheme(srcBase)
    const { imageScale, imageScaleResizeValue, imageBase, lid } = context

    let resolvedSrc = srcRaw
    if (context.rewriteSrc && isLocal && srcBase) {
      let src = srcBase
      if (lid) {
        if (src.startsWith(lid)) {
          src = src.substring(lid.length)
        } else if (src.startsWith('./') && src.startsWith(lid, 2)) {
          src = src.slice(2 + lid.length)
        }
      }
      if (imageBase && !src.startsWith('/')) src = imageBase + src
      resolvedSrc = normalizeRelativePath(src) + srcRaw.slice(srcBase.length)
    }

    const finalSrc = applyOutputUrlMode(safeDecodeUri(resolvedSrc), outputUrlMode)
    const titleResizeValue = titleRaw ? normalizeResizeValue(titleRaw) : ''

    const imgName = scaleSuffixEnabled ? getImageName(srcBase) : ''
    const scaleSuffixInfo = scaleSuffixEnabled ? getScaleSuffixInfo(imgName) : null
    const scaleSuffixValue = scaleSuffixInfo?.value || ''
    if (scaleSuffixValue) token.attrSet(defaultScaleSuffixDataAttr, scaleSuffixValue)
    else removeTokenAttr(token, defaultScaleSuffixDataAttr)

    if (imgExtReg.test(srcBase)) {
      const isRemote = isProtocolRelative || (!isLocal && isHttpUrl(srcBase))
      let srcPath = ''
      if (isRemote) {
        if (remoteSizeEnabled) srcPath = srcRaw
      } else if (isLocal) {
        context.mdDir ??= resolveMdDir(state.env?.mdPath)
        if (context.mdDir) {
          srcPath = resolveLocalImagePath(context, srcBase, opt.cacheMax)
        } else if (shouldLogOnce(context, globalMissingMdPathWarnings, `missing:${srcBase}`)) {
          console.warn(`[renderer-image] Set mdPath in options or env to read local image dimensions: ${srcRaw}`)
        }
      } else if (isFileUrl(srcBase)) {
        srcPath = localPathFromFileUrl(srcBase)
      }

      const imgData = srcPath && getImgData(srcPath, isRemote, context, opt)
      if (imgData) {
        const { width, height } = setImgSize(
          imgName,
          imgData,
          scaleSuffixEnabled,
          resizeEnabled,
          titleRaw,
          imageScale,
          conditionalResize,
          scaleSuffixInfo,
          titleResizeValue
        )
        token.attrSet('width', width)
        token.attrSet('height', height)
      }
    }

    if (finalSrc !== originalSrc) token.attrSet('src', finalSrc)
    token.attrSet('alt', token.content || '')

    if (autoHideResizeTitle && titleResizeValue) removeTokenAttr(token, 'title')
    if (resizeDataAttr) {
      const effectiveResizeValue = titleResizeValue || imageScaleResizeValue
      if (effectiveResizeValue) token.attrSet(resizeDataAttr, effectiveResizeValue)
      else removeTokenAttr(token, resizeDataAttr)
      if (!titleResizeValue && imageScaleResizeValue) token.attrSet(resizeOriginDataAttr, 'imagescale')
      else removeTokenAttr(token, resizeOriginDataAttr)
    }
    // As in the DOM helper, even an empty author attribute takes priority.
    if (asyncDecodeEnabled || lazyLoadEnabled) {
      let addDecoding = asyncDecodeEnabled
      let addLoading = lazyLoadEnabled
      for (let i = 0; i < token.attrs.length && (addDecoding || addLoading); i++) {
        const name = token.attrs[i][0]
        if (addDecoding && name.length === 8 && name.toLowerCase() === 'decoding') addDecoding = false
        if (addLoading && name.length === 7 && name.toLowerCase() === 'loading') addLoading = false
      }
      if (addDecoding) token.attrPush(['decoding', 'async'])
      if (addLoading) token.attrPush(['loading', 'lazy'])
    }
  }

  md.core.ruler.after('replacements', 'renderer_image', (state) => {
    const tokens = state.tokens || []
    let context

    for (let tokenIndex = 0; tokenIndex < tokens.length; tokenIndex += 1) {
      const token = tokens[tokenIndex]
      if (token.type !== 'inline') continue
      const children = token.children
      if (!children) continue
      for (let childIndex = 0; childIndex < children.length; childIndex += 1) {
        const child = children[childIndex]
        if (child.type === 'image') {
          context ??= createRenderContext(state)
          processImageToken(child, context, state)
        }
      }
    }
  })
}

export default mditRendererImage

const browserOnlyApi = (name) => {
  throw new Error(`[renderer-image] ${name} is a browser-only API. Import it from ./script/set-img-attributes.js and call it in the browser.`)
}

export const createContext = async () => browserOnlyApi('createContext')
export const applyImageTransforms = async () => browserOnlyApi('applyImageTransforms')
export const startObserver = async () => browserOnlyApi('startObserver')
export const applyImageTransformsToString = async () => browserOnlyApi('applyImageTransformsToString')
export const runInPreview = async () => browserOnlyApi('runInPreview')
