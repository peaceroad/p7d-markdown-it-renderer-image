/**
 * Test for set-img-attributes.js (DOM script)
 * 
 * Tests DOM image processing functionality including:
 * - Image attribute setting (width/height/loading/decoding)
 * - lid/lmd/url path transformations 
 * - Relative path normalization
 * - Error handling
 * 
 * Run with: npm run test:script
 */

import assert from 'assert'
import path from 'path'

let __dirname = path.dirname(new URL(import.meta.url).pathname)
const isWindows = (process.platform === 'win32')
if (isWindows) {
  __dirname = __dirname.replace(/^\/+/, '').replace(/\//g, '\\')
}
const scriptPath = path.resolve(__dirname, '../../script/set-img-attributes.js')
const scriptUrl = new URL(`file:///${scriptPath.replace(/\\/g, '/')}`).href
const loadDomModule = () => import(scriptUrl)

// Lightweight DOM element mock
class MockElement {
  constructor(tagName, attributes = {}) {
    this.tagName = tagName
    this.nodeType = 1
    this.attributes = new Map()
    this.complete = true
    this.naturalWidth = 800
    this.naturalHeight = 600
    this.onload = null
    this.onerror = null
    
    // Set initial attributes
    Object.entries(attributes).forEach(([key, value]) => {
      this.attributes.set(key, value)
    })
  }
  
  getAttribute(name) {
    return this.attributes.get(name) || ''
  }
  
  setAttribute(name, value) {
    this.attributes.set(name, String(value))
  }
  
  removeAttribute(name) {
    this.attributes.delete(name)
  }
  
  get src() { return this.getAttribute('src') }
  get alt() { return this.getAttribute('alt') }
  get title() { return this.getAttribute('title') }
}

// Lightweight document mock
const createMockDocument = (images, metaTag = null) => {
  const head = {
    nodeType: 1,
    querySelector: (selector) => {
      if (selector === 'meta[name="markdown-frontmatter"]') {
        return metaTag
      }
      return null
    },
    querySelectorAll: (selector) => {
      if (selector === 'meta[name="markdown-frontmatter"]' && metaTag) {
        return [metaTag]
      }
      return []
    }
  }
  const doc = {
    nodeType: 9,
    head,
    querySelectorAll: (selector) => {
      if (selector === 'img') {
        return images
      }
      return []
    },
    querySelector: (selector) => {
      if (selector === 'meta[name="markdown-frontmatter"]') {
        return metaTag
      }
      return null
    }
  }
  head.ownerDocument = doc
  if (metaTag) metaTag.parentNode = head
  images.forEach((img) => {
    if (img && typeof img === 'object') img.ownerDocument = doc
  })
  return doc
}
const createMockContainerRoot = (images, ownerDocument) => {
  return {
    nodeType: 1,
    ownerDocument,
    querySelector: () => null,
    querySelectorAll: (selector) => {
      if (selector === 'img') {
        return images
      }
      return []
    },
    getElementsByTagName: (tagName) => {
      if (String(tagName).toLowerCase() === 'img') {
        return images
      }
      return []
    }
  }
}

// Helper function to test setImageAttributes in mock environment
const testSetImageAttributes = async (images, options = {}, markdownContent = null, metaContent = null, captureLoadSrc = null, returnSummary = false) => {
  // Mock global document and Image
  const originalDocument = global.document
  const originalImage = global.Image
  const metaTag = metaContent
    ? new MockElement('meta', { name: 'markdown-frontmatter', content: metaContent })
    : null
  global.document = createMockDocument(images, metaTag)
  
  // Create dynamic MockImage that returns naturalWidth/Height from the image element
  global.Image = class DynamicMockImage extends MockElement {
    constructor() {
      super('img')
      this.complete = true
      // Default values
      this.naturalWidth = 800
      this.naturalHeight = 600
      this.onload = null
      this.onerror = null
    }
    
    setAttribute(name, value) {
      super.setAttribute(name, value)
      if (name === 'src') {
        if (typeof captureLoadSrc === 'function') captureLoadSrc(value)
        // Find the corresponding image element to get its dimensions
        const correspondingImg = images.find(img => img.getAttribute('src') === value)
        if (correspondingImg) {
          this.naturalWidth = correspondingImg.naturalWidth || 800
          this.naturalHeight = correspondingImg.naturalHeight || 600
        }
        
        // Set complete to true and trigger load event
        this.complete = true
        if (this.onload) {
          setTimeout(() => {
            this.onload()
          }, 0)
        }
      }
    }
    
    get src() {
      return this.getAttribute('src')
    }
    
    set src(value) {
      this.setAttribute('src', value)
    }
  }
  
  try {
    // Dynamic import setImageAttributes (after mocking)
    const mod = await loadDomModule()
    const context = await mod.createContext(markdownContent, { autoHideResizeTitle: false, ...options }, global.document)
    const summary = await mod.applyImageTransforms(global.document, context)
    
    return returnSummary ? { images, summary } : images
  } finally {
    // Restore globals
    global.document = originalDocument
    global.Image = originalImage
  }
}

// Test execution function
const runTest = async (testNumber, testName, testFn) => {
  console.log(`Test: ${testNumber} >>> ${testName}`)
  try {
    await testFn()
    // No output on success - silence is golden
  } catch (error) {
    console.error(`✗ Fail`)
    console.error(error.message)
    console.error(error.stack)
    process.exit(1)
  }
  console.log() // Add empty line after each test
}
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

// Test 1: Basic image attribute setting
console.log('===========================================================')
console.log('test-set-img-attributes.js - script test')
console.log('Starting tests...')
await runTest(1, 'Basic image attribute setting', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'Cat image', title: 'Cute cat' })
  ]
  
  await testSetImageAttributes(images, {
    scaleSuffix: false,
    resize: false,
    lazyLoad: true,
    asyncDecode: true
  })
  
  const img = images[0]
  assert.strictEqual(img.getAttribute('src'), 'cat.jpg')
  assert.strictEqual(img.getAttribute('alt'), 'Cat image')
  assert.strictEqual(img.getAttribute('title'), 'Cute cat')
  assert.strictEqual(img.getAttribute('loading'), 'lazy')
  assert.strictEqual(img.getAttribute('decoding'), 'async')
})

// Test 2: Invalid extension image (early return test)
await runTest(2, 'Invalid extension early return', async () => {
  const images = [
    new MockElement('img', { src: 'document.pdf', alt: 'PDF file' })
  ]
  
  await testSetImageAttributes(images, {
    lazyLoad: true,
    asyncDecode: true
  })
  
  const img = images[0]
  assert.strictEqual(img.getAttribute('src'), 'document.pdf')
  assert.strictEqual(img.getAttribute('alt'), 'PDF file')
  // Basic attributes are still set even for invalid extensions
  assert.strictEqual(img.getAttribute('loading'), 'lazy')
  assert.strictEqual(img.getAttribute('decoding'), 'async')
})

// Test 2.5: SVG participates in default browser sizing
await runTest(2.5, 'SVG is included in default sizing extensions', async () => {
  const images = [
    new MockElement('img', { src: 'diagram.svg', alt: 'diagram' })
  ]
  images[0].naturalWidth = 640
  images[0].naturalHeight = 360

  await testSetImageAttributes(images)

  assert.strictEqual(images[0].getAttribute('width'), '640')
  assert.strictEqual(images[0].getAttribute('height'), '360')
})

// Test 3: Multiple image processing
await runTest(3, 'Multiple image processing', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' }),
    new MockElement('img', { src: 'dog.png', alt: 'dog' }),
    new MockElement('img', { src: 'bird.gif', alt: 'bird' })
  ]
  
  await testSetImageAttributes(images, {
    lazyLoad: true,
    resize: true
  })
  
  images.forEach(img => {
    assert.strictEqual(img.getAttribute('loading'), 'lazy')
    assert.ok(img.getAttribute('width'))
    assert.ok(img.getAttribute('height'))
  })
})

// Test 5: metadata-based path processing
await runTest(5, 'Metadata-based path processing', async () => {
  const images = [
    new MockElement('img', { src: './test.jpg', alt: 'test' })
  ]
  
  const markdownWithYaml = `---
lmd: /assets/images
lid: blog/2023
url: https://example.com/
---

# Test Content
Some markdown content here.`
  
  console.log('YAML frontmatter test: lmd=/assets/images, lid=blog/2023, url=https://example.com/')
  
  await testSetImageAttributes(images, {}, markdownWithYaml)
  
  const img = images[0]
  const finalSrc = img.getAttribute('src')
  assert.strictEqual(finalSrc, 'https://example.com/test.jpg')
})

// Test 6: Image size (width/height) attribute setting test
await runTest(6, 'Image size attribute setting', async () => {
  const images = [
    new MockElement('img', { src: 'test1.jpg', alt: 'test1' }),
    new MockElement('img', { src: 'test2.png', alt: 'test2' }),
  ]
  
  // Set different mock sizes for each image
  images[0].naturalWidth = 1200
  images[0].naturalHeight = 800
  images[1].naturalWidth = 600
  images[1].naturalHeight = 400
  
  await testSetImageAttributes(images, {
    resize: true  // Enable resize to set width/height
  })
  
  // Check if width and height attributes are properly set
  assert.strictEqual(images[0].getAttribute('width'), '1200')
  assert.strictEqual(images[0].getAttribute('height'), '800')
  assert.strictEqual(images[1].getAttribute('width'), '600')
  assert.strictEqual(images[1].getAttribute('height'), '400')
})

// Test 7: getImageName function operation verification
await runTest(7, 'GetImageName function operation', async () => {
  const images = [
    new MockElement('img', { src: 'folder/test@2x.jpg', alt: 'test' })
  ]
  
  // Test with scaleSuffix enabled
  await testSetImageAttributes(images, {
    scaleSuffix: true
  })
  
  const img = images[0]
  // Check if width and height are set
  assert.strictEqual(img.getAttribute('data-img-scale-suffix'), '2x')
  assert.ok(img.getAttribute('width'))
  assert.ok(img.getAttribute('height'))
})

// Test 8: Error handling test
await runTest(8, 'Error handling', async () => {
  const images = [
    new MockElement('img', { src: 'broken.jpg', alt: 'broken' })
  ]
  
  // Mock global document and Image with error conditions
  const originalDocument = global.document
  const originalImage = global.Image
  global.document = createMockDocument(images)
  global.Image = class MockImageWithError extends MockElement {
    constructor() {
      super('img')
      this.complete = true
      this.naturalWidth = 0  // Simulate error - no natural dimensions
      this.naturalHeight = 0
    }
  }
  
  try {
    const mod = await loadDomModule()
    const context = await mod.createContext('', { autoHideResizeTitle: false, lazyLoad: true, asyncDecode: true }, global.document)
    await mod.applyImageTransforms(global.document, context)
    
    const img = images[0]
    // Even if an error occurs, lazyLoad and asyncDecode are still set
    assert.strictEqual(img.getAttribute('loading'), 'lazy')
    assert.strictEqual(img.getAttribute('decoding'), 'async')
    // width and height are not set due to naturalWidth/naturalHeight being 0
    assert.strictEqual(img.getAttribute('width'), '')
    assert.strictEqual(img.getAttribute('height'), '')
  } finally {
    // Restore global document and Image
    global.document = originalDocument
    global.Image = originalImage
  }
})

// Test 8.5: file:// auto suppresses local errors when not overridden
await runTest(8.5, 'file:// auto suppresses local errors', async () => {
  const images = [
    new MockElement('img', { src: 'broken.jpg', alt: 'broken' })
  ]
  const originalDocument = global.document
  const originalImage = global.Image
  const originalLocation = global.location
  const originalConsoleError = console.error
  let errorCount = 0
  global.location = { protocol: 'file:' }
  console.error = () => { errorCount += 1 }
  global.document = createMockDocument(images)
  global.Image = class MockImageWithError extends MockElement {
    constructor() {
      super('img')
      this.complete = false
      this.naturalWidth = 0
      this.naturalHeight = 0
    }
    setAttribute(name, value) {
      super.setAttribute(name, value)
      if (name === 'src') {
        setTimeout(() => {
          if (this.onerror) this.onerror()
        }, 0)
      }
    }
  }
  try {
    const mod = await loadDomModule()
    const context = await mod.createContext('', {}, global.document)
    await mod.applyImageTransforms(global.document, context)
    assert.strictEqual(errorCount, 0)
  } finally {
    if (originalLocation === undefined) {
      delete global.location
    } else {
      global.location = originalLocation
    }
    console.error = originalConsoleError
    global.document = originalDocument
    global.Image = originalImage
  }
})

// Test 9: Relative path normalization test
await runTest(9, 'Relative path normalization', async () => {
  const images = [
    new MockElement('img', { src: './folder/../test.jpg', alt: 'test' }),
    new MockElement('img', { src: '../images/./photo.png', alt: 'photo' }),
    new MockElement('img', { src: './nested/./file.gif', alt: 'file' })
  ]
  
  const markdownWithYaml = `---
lmd: ../assets/images/
lid: ../blog/content/
url: https://example.com/
---

# Test Content
Testing relative path normalization.`
  
  console.log('YAML frontmatter test: lmd=../assets/images/, lid=../blog/content/, url=https://example.com/ - testing relative path normalization')
  
  await testSetImageAttributes(images, {}, markdownWithYaml)
  
  // Check that ./ and ../ are removed from final src
  images.forEach(img => {
    const finalSrc = img.getAttribute('src')
    console.log('Final src:', finalSrc)
    // Should not contain ./ or ../
    assert.ok(!finalSrc.includes('./'), `Src contains ./: ${finalSrc}`)
    assert.ok(!finalSrc.includes('../'), `Src contains ../: ${finalSrc}`)
  })
})

// Test 10: lid starting with ../ test
await runTest(10, 'lid starting with ../ test', async () => {
  const images = [
    new MockElement('img', { src: '../content/image1.jpg', alt: 'image1' }),
    new MockElement('img', { src: './image2.png', alt: 'image2' })
  ]
  
  const markdownWithYaml = `---
lid: ../content/
url: https://example.com/
---

# Test Content
Testing lid starting with ../`
  
  console.log('YAML frontmatter test: lid=../content/, url=https://example.com/ - testing lid starting with ../')
  
  await testSetImageAttributes(images, {}, markdownWithYaml)
  
  images.forEach(img => {
    const finalSrc = img.getAttribute('src')
    console.log('Final src for lid ../ test:', finalSrc)
    // The final src should be properly processed and normalized
    assert.ok(!finalSrc.includes('./'), `Src contains ./: ${finalSrc}`)
    assert.ok(!finalSrc.includes('../'), `Src contains ../: ${finalSrc}`)
    assert.ok(finalSrc.includes('example.com'), `Src should contain URL: ${finalSrc}`)
  })
})

// Test 11: resize title removal preserves data attribute
await runTest(11, 'Resize title removal preserves data attribute', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', title: 'resize:50%' })
  ]
  images[0].naturalWidth = 800
  images[0].naturalHeight = 600

  await testSetImageAttributes(images, {
    resize: true,
    autoHideResizeTitle: true
  })

  const img = images[0]
  assert.strictEqual(img.getAttribute('title'), '')
  assert.strictEqual(img.getAttribute('data-img-resize'), '50%')
  assert.strictEqual(img.getAttribute('data-img-resize-origin'), '')
  assert.strictEqual(img.getAttribute('width'), '400')
  assert.strictEqual(img.getAttribute('height'), '300')
})

// Test 12: keep title preserves effective resize metadata
await runTest(12, 'Keep title preserves effective resize metadata', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', title: 'resize:50%', 'data-img-resize': '25%' })
  ]

  await testSetImageAttributes(images, {
    resize: true,
    autoHideResizeTitle: false
  })

  const img = images[0]
  assert.strictEqual(img.getAttribute('title'), 'resize:50%')
  assert.strictEqual(img.getAttribute('data-img-resize'), '50%')
  assert.strictEqual(img.getAttribute('data-img-resize-origin'), '')
})

// Test 13: non-resize title clears data attribute
await runTest(13, 'Non-resize title clears data attribute', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', title: 'A caption', 'data-img-resize': '50%' })
  ]

  await testSetImageAttributes(images, {
    resize: true,
    autoHideResizeTitle: true
  })

  const img = images[0]
  assert.strictEqual(img.getAttribute('title'), 'A caption')
  assert.strictEqual(img.getAttribute('data-img-resize'), '')
  assert.strictEqual(img.getAttribute('data-img-resize-origin'), '')
})

// Test 14: preserve query/hash when src is modified
await runTest(14, 'Preserve query/hash on modified src', async () => {
  const images = [
    new MockElement('img', { src: './images/cat.jpg?ver=1#top', alt: 'cat' })
  ]

  const markdownWithYaml = `---
lid: images/
url: https://example.com/
---`

  await testSetImageAttributes(images, {}, markdownWithYaml)

  const img = images[0]
  assert.strictEqual(img.getAttribute('src'), 'https://example.com/cat.jpg?ver=1#top')
})

// Test 15: protocol-relative src should not be normalized
await runTest(15, 'Protocol-relative src unchanged', async () => {
  const images = [
    new MockElement('img', { src: '//example.com/cat.jpg?x=1', alt: 'cat' })
  ]

  await testSetImageAttributes(images, {})

  const img = images[0]
  assert.strictEqual(img.getAttribute('src'), '//example.com/cat.jpg?x=1')
})

// Test 16: readMeta applies rendererImage options
await runTest(16, 'readMeta applies rendererImage options', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const metaContent = JSON.stringify({
    _extensionSettings: {
      rendererImage: {
        lazyLoad: true,
        asyncDecode: true
      }
    }
  })

  await testSetImageAttributes(images, { readMeta: true }, null, metaContent)

  const img = images[0]
  assert.strictEqual(img.getAttribute('loading'), 'lazy')
  assert.strictEqual(img.getAttribute('decoding'), 'async')
})

// Test 17: readMeta skip flags prevent processing
await runTest(17, 'readMeta skip flags prevent processing', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const metaContent = JSON.stringify({
    _extensionSettings: {
      notSetImageElementAttributes: true
    }
  })

  await testSetImageAttributes(images, { readMeta: true, lazyLoad: true }, null, metaContent)

  const img = images[0]
  assert.strictEqual(img.getAttribute('loading'), '')
  assert.strictEqual(img.getAttribute('width'), '')
  assert.strictEqual(img.getAttribute('height'), '')
})

// Test 18: webview URI lmd should not be prefixed with file://
await runTest(18, 'Webview URI lmd preserved', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
lmd: https://file+.vscode-resource.vscode-cdn.net/abc/123
---`

  const loadSrcs = []
  await testSetImageAttributes(images, {}, markdownWithYaml, null, (value) => loadSrcs.push(value))

  const loadSrc = loadSrcs.find(value => value.includes('vscode-resource'))
  assert.ok(loadSrc, 'Expected loadSrc for webview URI to be captured')
  assert.ok(loadSrc.startsWith('https://file+.vscode-resource.vscode-cdn.net/abc/123/'), `Unexpected loadSrc: ${loadSrc}`)
  assert.ok(!loadSrc.startsWith('file:///https://'), `Unexpected file URL prefix: ${loadSrc}`)
})

// Test 19: relative urlimage is ignored when urlimagebase is present
await runTest(19, 'relative urlimage is ignored with urlimagebase', async () => {
  const images = [
    new MockElement('img', { src: 'foo/bar/cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
url: https://example.com/page
urlimagebase: https://image.example.com/assets/
urlimage: 2025
---`

  await testSetImageAttributes(images, {}, markdownWithYaml)

  const img = images[0]
  assert.strictEqual(img.getAttribute('src'), 'https://image.example.com/assets/page/foo/bar/cat.jpg')
})

// Test 20: empty urlimage is ignored
await runTest(20, 'empty urlimage is ignored', async () => {
  const images = [
    new MockElement('img', { src: 'foo/bar/cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
url: https://example.com/page
urlimagebase: https://image.example.com/assets/
urlimage:
---`

  await testSetImageAttributes(images, {}, markdownWithYaml)

  const img = images[0]
  assert.strictEqual(img.getAttribute('src'), 'https://image.example.com/assets/page/foo/bar/cat.jpg')
})

// Test 21: relative urlimage is ignored
await runTest(21, 'relative urlimage is ignored', async () => {
  const images = [
    new MockElement('img', { src: 'foo/bar/cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
url: https://example.com/page
urlimage: 2025
---`

  await testSetImageAttributes(images, {}, markdownWithYaml)

  const img = images[0]
  assert.strictEqual(img.getAttribute('src'), 'https://example.com/page/foo/bar/cat.jpg')
})

// Test 21.5: nested frontmatter aliases resolve in DOM mode
await runTest(21.5, 'nested frontmatter aliases resolve in DOM mode', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
page:
  url: https://example.com/page
images:
  baseUrl: https://cdn.example.com/assets/
local:
  markdownDir: C:\\Users\\me\\Pictures
---`
  const originalLocation = global.location
  global.location = { protocol: 'file:' }

  try {
    await testSetImageAttributes(images, { previewMode: 'local', enableSizeProbe: false }, markdownWithYaml)
  } finally {
    if (originalLocation === undefined) delete global.location
    else global.location = originalLocation
  }

  const img = images[0]
  assert.ok(img.getAttribute('src').startsWith('file:///C:/Users/me/Pictures/'))
  assert.strictEqual(img.getAttribute('data-img-output-src'), 'https://cdn.example.com/assets/page/cat.jpg')
})

// Test 24: outputUrlMode protocol-relative
await runTest(24, 'outputUrlMode protocol-relative', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
url: https://example.com/page
urlimage: https://image.example.com/assets/
---`

  await testSetImageAttributes(images, { outputUrlMode: 'protocol-relative' }, markdownWithYaml)

  const img = images[0]
  assert.strictEqual(img.getAttribute('src'), '//image.example.com/assets/cat.jpg')
})

// Test 25: outputUrlMode path-only
await runTest(25, 'outputUrlMode path-only', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
url: https://example.com/page
urlimage: https://image.example.com/assets/
---`

  await testSetImageAttributes(images, { outputUrlMode: 'path-only' }, markdownWithYaml)

  const img = images[0]
  assert.strictEqual(img.getAttribute('src'), '/assets/cat.jpg')
})

await runTest(25.5, 'invalid outputUrlMode falls back to absolute', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
url: https://example.com/page
urlimage: https://image.example.com/assets/
---`

  await testSetImageAttributes(images, { outputUrlMode: 'invalid-mode' }, markdownWithYaml)

  const img = images[0]
  assert.strictEqual(img.getAttribute('src'), 'https://image.example.com/assets/cat.jpg')
})

// Test 26: option urlImageBase without frontmatter
await runTest(26, 'urlImageBase option without frontmatter', async () => {
  const images = [
    new MockElement('img', { src: 'foo/bar/cat.jpg', alt: 'cat' })
  ]

  await testSetImageAttributes(images, { urlImageBase: 'https://image.example.com/assets/' })

  const img = images[0]
  assert.strictEqual(img.getAttribute('src'), 'https://image.example.com/assets/foo/bar/cat.jpg')
})

// Test 27: imagescale applies global scaling
await runTest(27, 'imagescale applies global scaling', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
imagescale: 50%
---`

  await testSetImageAttributes(images, {}, markdownWithYaml)

  const img = images[0]
  assert.strictEqual(img.getAttribute('width'), '400')
  assert.strictEqual(img.getAttribute('height'), '300')
  assert.strictEqual(img.getAttribute('data-img-resize'), '50%')
  assert.strictEqual(img.getAttribute('data-img-resize-origin'), 'imagescale')
})

await runTest(27.5, 'title resize metadata wins over imagescale origin', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', title: 'resize:25%' })
  ]
  const markdownWithYaml = `---
imagescale: 50%
---`

  await testSetImageAttributes(images, { resize: true }, markdownWithYaml)

  const img = images[0]
  assert.strictEqual(img.getAttribute('width'), '200')
  assert.strictEqual(img.getAttribute('height'), '150')
  assert.strictEqual(img.getAttribute('data-img-resize'), '25%')
  assert.strictEqual(img.getAttribute('data-img-resize-origin'), '')
})

// Test 28: no-upscale caps global scaling
await runTest(28, 'no-upscale caps resize scaling and rejects removed option', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', title: 'resize:200%' })
  ]

  await testSetImageAttributes(images, { resize: true })

  const img = images[0]
  assert.strictEqual(img.getAttribute('width'), '800')
  assert.strictEqual(img.getAttribute('height'), '600')

  const mod = await loadDomModule()
  await assert.rejects(
    () => mod.createContext('', { noUpscale: false }, null),
    /noUpscale option was removed/
  )

  const metaTag = new MockElement('meta', {
    name: 'markdown-frontmatter',
    content: JSON.stringify({
      _extensionSettings: {
        rendererImage: {
          noUpscale: false,
        },
      },
    }),
  })
  const root = createMockDocument([], metaTag)
  await assert.rejects(
    () => mod.createContext('', { readMeta: true }, root),
    /noUpscale option was removed/
  )

  metaTag.setAttribute('content', JSON.stringify({
    _extensionSettings: {
      disableRendererImage: true,
      rendererImage: {
        noUpscale: false,
      },
    },
  }))
  await assert.rejects(
    () => mod.createContext('', { readMeta: true }, root),
    /noUpscale option was removed/
  )
})

// Test 29: imagescale clamps above 100%
await runTest(29, 'imagescale clamps above 100%', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
imagescale: 200%
---`

  await testSetImageAttributes(images, {}, markdownWithYaml)

  const img = images[0]
  assert.strictEqual(img.getAttribute('width'), '800')
  assert.strictEqual(img.getAttribute('height'), '600')
  assert.strictEqual(img.getAttribute('data-img-resize'), '100%')
  assert.strictEqual(img.getAttribute('data-img-resize-origin'), 'imagescale')
})

// Test 29.5: conditionalResize applies to portrait images without explicit resize
await runTest(29.5, 'conditionalResize shrinks portrait images', async () => {
  const images = [
    new MockElement('img', { src: 'portrait.jpg', alt: 'portrait' })
  ]
  images[0].naturalWidth = 600
  images[0].naturalHeight = 1200

  await testSetImageAttributes(images, {
    conditionalResize: {
      enabled: true,
      orientation: 'portrait',
      minHeight: 560,
      minWidth: 560,
      targetWidth: 300,
    },
  })

  const img = images[0]
  assert.strictEqual(img.getAttribute('width'), '300')
  assert.strictEqual(img.getAttribute('height'), '600')
  assert.strictEqual(img.getAttribute('data-img-resize'), '')
  assert.strictEqual(img.getAttribute('data-img-resize-origin'), '')
})

// Test 29.6: explicit resize paths win over conditionalResize
await runTest(29.6, 'conditionalResize does not override title resize or imagescale', async () => {
  const titleResizeImages = [
    new MockElement('img', { src: 'portrait.jpg', alt: 'portrait', title: 'resize:25%' })
  ]
  titleResizeImages[0].naturalWidth = 600
  titleResizeImages[0].naturalHeight = 1200

  await testSetImageAttributes(titleResizeImages, {
    resize: true,
    conditionalResize: {
      enabled: true,
      orientation: 'portrait',
      minHeight: 560,
      minWidth: 560,
      targetWidth: 250,
    },
  })

  assert.strictEqual(titleResizeImages[0].getAttribute('width'), '150')
  assert.strictEqual(titleResizeImages[0].getAttribute('height'), '300')
  assert.strictEqual(titleResizeImages[0].getAttribute('data-img-resize'), '25%')
  assert.strictEqual(titleResizeImages[0].getAttribute('data-img-resize-origin'), '')

  const imageScaleImages = [
    new MockElement('img', { src: 'portrait.jpg', alt: 'portrait' })
  ]
  imageScaleImages[0].naturalWidth = 600
  imageScaleImages[0].naturalHeight = 1200
  const markdownWithYaml = `---
imagescale: 50%
---`

  await testSetImageAttributes(imageScaleImages, {
    conditionalResize: {
      enabled: true,
      orientation: 'portrait',
      minHeight: 560,
      minWidth: 560,
      targetWidth: 250,
    },
  }, markdownWithYaml)

  assert.strictEqual(imageScaleImages[0].getAttribute('width'), '300')
  assert.strictEqual(imageScaleImages[0].getAttribute('height'), '600')
  assert.strictEqual(imageScaleImages[0].getAttribute('data-img-resize'), '50%')
  assert.strictEqual(imageScaleImages[0].getAttribute('data-img-resize-origin'), 'imagescale')
})

// Test 30: title without resize keyword does not resize
await runTest(30, 'Title-only value ignored', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', title: '50%' })
  ]

  await testSetImageAttributes(images, { resize: true })

  const img = images[0]
  assert.strictEqual(img.getAttribute('title'), '50%')
  assert.strictEqual(img.getAttribute('width'), '800')
  assert.strictEqual(img.getAttribute('height'), '600')
})

// Test 31: decimal resize value in title
await runTest(31, 'Decimal resize in title', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', title: 'resize:12.5%' })
  ]

  await testSetImageAttributes(images, { resize: true })

  const img = images[0]
  assert.strictEqual(img.getAttribute('width'), '100')
  assert.strictEqual(img.getAttribute('height'), '75')
})

// Test 32: data-img-resize accepts direct values
await runTest(32, 'data-img-resize direct value', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', 'data-img-resize': '50%' })
  ]

  await testSetImageAttributes(images, { resize: true })

  const img = images[0]
  assert.strictEqual(img.getAttribute('width'), '400')
  assert.strictEqual(img.getAttribute('height'), '300')
  assert.strictEqual(img.getAttribute('data-img-resize-origin'), '')
})

// Test 33: previewMode markdown keeps markdown src and stores final src
await runTest(33, 'previewMode markdown keeps markdown src', async () => {
  const images = [
    new MockElement('img', { src: 'cats/cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
lmd: /assets/images
url: https://example.com/page
urlimage: https://cdn.example.com/assets/
---`

  await testSetImageAttributes(images, { previewMode: 'markdown' }, markdownWithYaml)

  const img = images[0]
  assert.strictEqual(img.getAttribute('src'), 'cats/cat.jpg')
  assert.strictEqual(img.getAttribute('data-img-output-src'), 'https://cdn.example.com/assets/cats/cat.jpg')
})

// Test 34: loadSrcMap overrides measurement source
await runTest(34, 'loadSrcMap overrides loadSrc', async () => {
  const images = [
    new MockElement('img', { src: 'cats/cat.jpg', alt: 'cat' })
  ]
  const loadSrcs = []

  await testSetImageAttributes(
    images,
    { resize: true, loadSrcMap: { 'cats/cat.jpg': 'blob:cat' } },
    null,
    null,
    (value) => loadSrcs.push(value)
  )

  assert.ok(loadSrcs.includes('blob:cat'))
})

// Test 35: file:// previewMode local uses lmd display
await runTest(35, 'file:// previewMode local uses lmd for display', async () => {
  const images = [
    new MockElement('img', { src: 'cats/cat.jpg', alt: 'cat' })
  ]
  const originalLocation = global.location
  global.location = { protocol: 'file:' }
  const markdownWithYaml = `---
lmd: C:\\Users\\me\\Pictures
url: https://example.com/page
urlimage: https://cdn.example.com/assets/
---`

  try {
    await testSetImageAttributes(images, { previewMode: 'local' }, markdownWithYaml)
  } finally {
    if (originalLocation === undefined) {
      delete global.location
    } else {
      global.location = originalLocation
    }
  }

  const img = images[0]
  const src = img.getAttribute('src')
  assert.ok(src.startsWith('file:///C:/Users/me/Pictures/'), `Unexpected preview src: ${src}`)
  assert.strictEqual(img.getAttribute('data-img-output-src'), 'https://cdn.example.com/assets/cats/cat.jpg')
})

// Test 36: setDomSrc false keeps original src
await runTest(36, 'setDomSrc false keeps src', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
url: https://example.com/page
urlimage: https://cdn.example.com/assets/
---`

  const result = await testSetImageAttributes(
    images,
    { setDomSrc: false, resize: true, previewMode: 'markdown' },
    markdownWithYaml,
    null,
    null,
    true
  )

  const img = result.images[0]
  assert.strictEqual(img.getAttribute('src'), 'cat.jpg')
  assert.strictEqual(img.getAttribute('data-img-src-raw'), 'cat.jpg')
  assert.strictEqual(img.getAttribute('data-img-output-src'), 'https://cdn.example.com/assets/cat.jpg')
  assert.ok(img.getAttribute('width'))
  assert.ok(img.getAttribute('height'))
})

// Test 36.5: reused IMG nodes should track externally updated src values
await runTest(36.5, 'previewMode local follows src edits on reused IMG nodes', async () => {
  const images = [
    new MockElement('img', { src: 'cats/cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
lmd: C:\\Users\\me\\Pictures
url: https://example.com/page
urlimage: https://cdn.example.com/assets/
---`
  const originalDocument = global.document
  const originalLocation = global.location
  global.document = createMockDocument(images)
  global.location = { protocol: 'file:' }

  try {
    const mod = await loadDomModule()
    const context = await mod.createContext(markdownWithYaml, { previewMode: 'local' }, global.document)
    await mod.applyImageTransforms(global.document, context)

    const img = images[0]
    assert.ok(img.getAttribute('src').endsWith('/cats/cat.jpg'))
    assert.strictEqual(img.getAttribute('data-img-src-raw'), 'cats/cat.jpg')

    img.setAttribute('src', 'cats/updated.jpg')
    await mod.applyImageTransforms(global.document, context)

    assert.ok(img.getAttribute('src').endsWith('/cats/updated.jpg'))
    assert.strictEqual(img.getAttribute('data-img-src-raw'), 'cats/updated.jpg')
    assert.strictEqual(img.getAttribute('data-img-output-src'), 'https://cdn.example.com/assets/cats/updated.jpg')
  } finally {
    global.document = originalDocument
    if (originalLocation === undefined) delete global.location
    else global.location = originalLocation
  }
})

// Test 36.6: helper-owned src state survives preview mode switches in both directions
await runTest(36.6, 'previewMode switches preserve the markdown src', async () => {
  const images = [
    new MockElement('img', { src: 'cats/cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
lmd: https://preview.example/assets/
url: https://example.com/page
urlimage: https://cdn.example.com/assets/
---`
  const originalDocument = global.document
  global.document = createMockDocument(images)

  try {
    const mod = await loadDomModule()
    const outputContext = await mod.createContext(markdownWithYaml, {
      previewMode: 'output',
      enableSizeProbe: false,
    }, global.document)
    const localContext = await mod.createContext(markdownWithYaml, {
      previewMode: 'local',
      enableSizeProbe: false,
    }, global.document)
    const noWriteContext = await mod.createContext(markdownWithYaml, {
      previewMode: 'markdown',
      setDomSrc: false,
      enableSizeProbe: false,
    }, global.document)

    await mod.applyImageTransforms(global.document, outputContext)
    assert.strictEqual(images[0].getAttribute('src'), 'https://cdn.example.com/assets/cats/cat.jpg')
    assert.strictEqual(images[0].getAttribute('data-img-src-raw'), '')

    await mod.applyImageTransforms(global.document, localContext)
    assert.strictEqual(images[0].getAttribute('src'), 'https://preview.example/assets/cats/cat.jpg')
    assert.strictEqual(images[0].getAttribute('data-img-src-raw'), 'cats/cat.jpg')
    assert.strictEqual(images[0].getAttribute('data-img-output-src'), 'https://cdn.example.com/assets/cats/cat.jpg')

    await mod.applyImageTransforms(global.document, noWriteContext)
    assert.strictEqual(images[0].getAttribute('src'), 'https://preview.example/assets/cats/cat.jpg')
    assert.strictEqual(images[0].getAttribute('data-img-src-raw'), 'cats/cat.jpg')
    assert.strictEqual(images[0].getAttribute('data-img-output-src'), 'https://cdn.example.com/assets/cats/cat.jpg')

    await mod.applyImageTransforms(global.document, outputContext)
    assert.strictEqual(images[0].getAttribute('src'), 'https://cdn.example.com/assets/cats/cat.jpg')
    assert.strictEqual(images[0].getAttribute('data-img-src-raw'), '')
    assert.strictEqual(images[0].getAttribute('data-img-output-src'), '')
  } finally {
    global.document = originalDocument
  }
})

// Test 37: awaitSizeProbes false leaves pending tasks
await runTest(37, 'awaitSizeProbes false leaves pending', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const result = await testSetImageAttributes(
    images,
    { awaitSizeProbes: false, loadSrcMap: { 'cat.jpg': 'blob:cat' } },
    null,
    null,
    null,
    true
  )

  assert.ok(result.summary.pending >= 1)
})

// Test 38: enableSizeProbe false skips probing
await runTest(38, 'enableSizeProbe false skips size probing', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]

  const result = await testSetImageAttributes(
    images,
    { enableSizeProbe: false, resize: true },
    null,
    null,
    null,
    true
  )

  const img = result.images[0]
  assert.strictEqual(img.getAttribute('width'), '')
  assert.strictEqual(img.getAttribute('height'), '')
  assert.strictEqual(result.summary.sized, 0)
})

// Test 39: loadSrcStrategy raw uses raw src even when output is rewritten
await runTest(39, 'loadSrcStrategy raw uses raw src', async () => {
  const images = [
    new MockElement('img', { src: 'cats/cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
url: https://example.com/page
urlimage: https://cdn.example.com/assets/
---`
  const loadSrcs = []
  await testSetImageAttributes(
    images,
    { loadSrcStrategy: 'raw' },
    markdownWithYaml,
    null,
    (value) => loadSrcs.push(value)
  )

  assert.ok(loadSrcs.includes('cats/cat.jpg'))
})

// Test 40: loadSrcStrategy display uses display src in previewMode markdown
await runTest(40, 'loadSrcStrategy display uses preview display src', async () => {
  const images = [
    new MockElement('img', { src: 'cats/cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
url: https://example.com/page
urlimage: https://cdn.example.com/assets/
---`
  const loadSrcs = []
  await testSetImageAttributes(
    images,
    { previewMode: 'markdown', loadSrcStrategy: 'display' },
    markdownWithYaml,
    null,
    (value) => loadSrcs.push(value)
  )

  assert.ok(loadSrcs.includes('cats/cat.jpg'))
})

// Test 41: loadSrcPrefixMap rewrites loadSrc before probing
await runTest(41, 'loadSrcPrefixMap rewrites loadSrc', async () => {
  const images = [
    new MockElement('img', { src: 'cats/cat.jpg', alt: 'cat' })
  ]
  const loadSrcs = []
  await testSetImageAttributes(
    images,
    {
      loadSrcStrategy: 'raw',
      loadSrcPrefixMap: { 'cats/': 'blob:cats/' }
    },
    null,
    null,
    (value) => loadSrcs.push(value)
  )

  assert.ok(loadSrcs.includes('blob:cats/cat.jpg'))
})

// Test 42: default export no-op returns Promise for safe chaining
await runTest(42, 'Default export no-op returns Promise', async () => {
  const mod = await loadDomModule()
  const ret = mod.default(null, { suppressNoopWarning: true })
  assert.ok(ret && typeof ret.then === 'function')
  let catchCalled = false
  await ret.catch(() => { catchCalled = true })
  assert.strictEqual(catchCalled, false)
  assert.throws(
    () => mod.default(null, { noUpscale: false }),
    /noUpscale option was removed/
  )
})

// Test 43: runInPreview applies transforms and returns context/summary
await runTest(43, 'runInPreview applies transforms', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const originalDocument = global.document
  const originalImage = global.Image
  global.document = createMockDocument(images)
  global.Image = class DynamicMockImage extends MockElement {
    constructor() {
      super('img')
      this.complete = true
      this.naturalWidth = 800
      this.naturalHeight = 600
      this.onload = null
      this.onerror = null
    }
    setAttribute(name, value) {
      super.setAttribute(name, value)
      if (name === 'src') {
        this.complete = true
        if (this.onload) {
          setTimeout(() => this.onload(), 0)
        }
      }
    }
  }
  try {
    const mod = await loadDomModule()
    const result = await mod.runInPreview({
      root: global.document,
      markdownCont: '',
      resize: true,
    })
    assert.ok(result.context && result.context.opt)
    assert.strictEqual(result.summary.total, 1)
    assert.strictEqual(result.summary.processed, 1)
    assert.strictEqual(result.summary.sized, 1)
    assert.strictEqual(result.observer, null)
    assert.strictEqual(images[0].getAttribute('width'), '800')
    assert.strictEqual(images[0].getAttribute('height'), '600')
  } finally {
    global.document = originalDocument
    global.Image = originalImage
  }
})

// Test 44: runInPreview observe=true starts observer
await runTest(44, 'runInPreview observe starts MutationObserver', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const originalDocument = global.document
  const originalImage = global.Image
  const originalMutationObserver = global.MutationObserver
  let lastObserver = null

  global.document = createMockDocument(images)
  global.Image = class DynamicMockImage extends MockElement {
    constructor() {
      super('img')
      this.complete = true
      this.naturalWidth = 800
      this.naturalHeight = 600
      this.onload = null
      this.onerror = null
    }
    setAttribute(name, value) {
      super.setAttribute(name, value)
      if (name === 'src' && this.onload) setTimeout(() => this.onload(), 0)
    }
  }
  global.MutationObserver = class MockMutationObserver {
    constructor(callback) {
      this.callback = callback
      this.disconnected = false
      this.target = null
      this.options = null
      lastObserver = this
    }
    observe(target, options) {
      this.target = target
      this.options = options
    }
    disconnect() {
      this.disconnected = true
    }
  }

  try {
    const mod = await loadDomModule()
    const result = await mod.runInPreview({
      root: global.document,
      markdownCont: '',
      observe: true,
    })
    assert.ok(result.observer && typeof result.observer.disconnect === 'function')
    assert.ok(lastObserver && lastObserver.target)
    assert.ok(Array.isArray(lastObserver.options.attributeFilter))
    assert.ok(lastObserver.options.attributeFilter.includes('src'))
    result.observer.disconnect()
    assert.strictEqual(lastObserver.disconnected, true)
  } finally {
    global.document = originalDocument
    global.Image = originalImage
    if (originalMutationObserver === undefined) {
      delete global.MutationObserver
    } else {
      global.MutationObserver = originalMutationObserver
    }
  }
})

// Test 45: loadSrcResolver errors are handled without aborting transforms
await runTest(45, 'loadSrcResolver errors do not abort', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const originalConsoleError = console.error
  let hookErrorLogged = false
  console.error = (...args) => {
    if (String(args[0] || '').includes('loadSrcResolver hook failed')) {
      hookErrorLogged = true
    }
  }
  try {
    const result = await testSetImageAttributes(
      images,
      {
        resize: true,
        loadSrcResolver: () => {
          throw new Error('resolver failed')
        },
      },
      null,
      null,
      null,
      true
    )
    assert.strictEqual(result.summary.sized, 1)
    assert.ok(hookErrorLogged)
  } finally {
    console.error = originalConsoleError
  }
})

// Test 46: onImageProcessed errors are handled without aborting transforms
await runTest(46, 'onImageProcessed errors do not abort', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const originalConsoleError = console.error
  let hookErrorLogged = false
  console.error = (...args) => {
    if (String(args[0] || '').includes('onImageProcessed hook failed')) {
      hookErrorLogged = true
    }
  }
  try {
    const result = await testSetImageAttributes(
      images,
      {
        onImageProcessed: () => {
          throw new Error('onImageProcessed failed')
        },
      },
      null,
      null,
      null,
      true
    )
    assert.strictEqual(result.summary.processed, 1)
    assert.ok(hookErrorLogged)
  } finally {
    console.error = originalConsoleError
  }
})

// Test 47: startObserver fallback without MutationObserver
await runTest(47, 'startObserver fallback without MutationObserver', async () => {
  const mod = await loadDomModule()
  const originalMutationObserver = global.MutationObserver
  try {
    delete global.MutationObserver
    const controller = await mod.startObserver(createMockDocument([]), {})
    assert.ok(controller && typeof controller.disconnect === 'function')
    controller.disconnect()
  } finally {
    if (originalMutationObserver === undefined) {
      delete global.MutationObserver
    } else {
      global.MutationObserver = originalMutationObserver
    }
  }
})

// Test 48: runInPreview validates required root
await runTest(48, 'runInPreview validates root', async () => {
  const mod = await loadDomModule()
  await assert.rejects(() => mod.runInPreview({}), /runInPreview requires root/)
})

// Test 49: single IMG root is processed directly
await runTest(49, 'Single IMG root is processed', async () => {
  const img = new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  const originalImage = global.Image
  global.Image = class DynamicMockImage extends MockElement {
    constructor() {
      super('img')
      this.complete = true
      this.naturalWidth = 800
      this.naturalHeight = 600
      this.onload = null
      this.onerror = null
    }
    setAttribute(name, value) {
      super.setAttribute(name, value)
      if (name === 'src' && this.onload) {
        setTimeout(() => this.onload(), 0)
      }
    }
  }
  try {
    const mod = await loadDomModule()
    const context = await mod.createContext('', { resize: true }, null)
    const summary = await mod.applyImageTransforms(img, context)
    assert.strictEqual(summary.total, 1)
    assert.strictEqual(summary.processed, 1)
    assert.strictEqual(summary.sized, 1)
    assert.strictEqual(img.getAttribute('width'), '800')
    assert.strictEqual(img.getAttribute('height'), '600')
  } finally {
    global.Image = originalImage
  }
})

// Test 49.5: direct transforms also support detached IMG nodes
await runTest(49.5, 'Detached IMG root is processed directly', async () => {
  const image = new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  image.isConnected = false

  const mod = await loadDomModule()
  const summary = await mod.applyImageTransforms(image, {
    enableSizeProbe: false,
    lazyLoad: true,
  })

  assert.strictEqual(summary.total, 1)
  assert.strictEqual(summary.processed, 1)
  assert.strictEqual(summary.skipped, 1)
  assert.strictEqual(image.getAttribute('loading'), 'lazy')
})

// Test 50: observeAttributeFilter can skip selected img attributes
await runTest(50, 'observeAttributeFilter limits observed attributes', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', title: 'cat title' })
  ]
  const root = createMockDocument(images)
  const originalMutationObserver = global.MutationObserver
  const originalRequestAnimationFrame = global.requestAnimationFrame
  let processedCount = 0
  let lastObserver = null

  global.requestAnimationFrame = (fn) => setTimeout(fn, 0)
  global.MutationObserver = class MockMutationObserver {
    constructor(callback) {
      this.callback = callback
      this.target = null
      this.options = null
      lastObserver = this
    }
    observe(target, options) {
      this.target = target
      this.options = options
    }
    disconnect() {}
  }

  try {
    const mod = await loadDomModule()
    const controller = await mod.startObserver(root, {
      observeAttributeFilter: ['src', 'alt'],
      enableSizeProbe: false,
      onImageProcessed: () => { processedCount += 1 },
    })

    assert.ok(lastObserver)
    assert.deepStrictEqual(lastObserver.options.attributeFilter, ['src', 'alt'])

    lastObserver.callback([{
      type: 'attributes',
      target: images[0],
      attributeName: 'title',
    }])
    await sleep(30)
    assert.strictEqual(processedCount, 0)

    lastObserver.callback([{
      type: 'attributes',
      target: images[0],
      attributeName: 'src',
    }])
    await sleep(30)
    assert.strictEqual(processedCount, 1)

    controller.disconnect()
  } finally {
    if (originalRequestAnimationFrame === undefined) {
      delete global.requestAnimationFrame
    } else {
      global.requestAnimationFrame = originalRequestAnimationFrame
    }
    if (originalMutationObserver === undefined) {
      delete global.MutationObserver
    } else {
      global.MutationObserver = originalMutationObserver
    }
  }
})

// Test 51: readMeta observation keeps meta content in attributeFilter
await runTest(51, 'readMeta keeps content in attributeFilter', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const metaTag = new MockElement('meta', { name: 'markdown-frontmatter', content: '{}' })
  const root = createMockDocument(images, metaTag)
  const originalMutationObserver = global.MutationObserver
  let lastObserver = null

  global.MutationObserver = class MockMutationObserver {
    constructor(callback) {
      this.callback = callback
      this.target = null
      this.options = null
      lastObserver = this
    }
    observe(target, options) {
      this.target = target
      this.options = options
    }
    disconnect() {}
  }

  try {
    const mod = await loadDomModule()
    const controller = await mod.startObserver(root, {
      readMeta: true,
      observeAttributeFilter: ['src'],
    })
    assert.ok(lastObserver)
    assert.ok(lastObserver.options.attributeFilter.includes('src'))
    assert.ok(lastObserver.options.attributeFilter.includes('content'))
    controller.disconnect()
  } finally {
    if (originalMutationObserver === undefined) {
      delete global.MutationObserver
    } else {
      global.MutationObserver = originalMutationObserver
    }
  }
})

// Test 52: observeDebounceMs coalesces bursts into one apply run
await runTest(52, 'observeDebounceMs adds quiet-period debounce', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const root = createMockDocument(images)
  const originalMutationObserver = global.MutationObserver
  const originalRequestAnimationFrame = global.requestAnimationFrame
  let lastObserver = null
  let processedCount = 0

  global.requestAnimationFrame = (fn) => setTimeout(fn, 0)
  global.MutationObserver = class MockMutationObserver {
    constructor(callback) {
      this.callback = callback
      this.target = null
      this.options = null
      lastObserver = this
    }
    observe(target, options) {
      this.target = target
      this.options = options
    }
    disconnect() {}
  }

  try {
    const mod = await loadDomModule()
    const controller = await mod.startObserver(root, {
      observeAttributeFilter: ['src'],
      observeDebounceMs: 40,
      enableSizeProbe: false,
      onImageProcessed: () => { processedCount += 1 },
    })

    lastObserver.callback([{ type: 'attributes', target: images[0], attributeName: 'src' }])
    await sleep(10)
    lastObserver.callback([{ type: 'attributes', target: images[0], attributeName: 'src' }])
    await sleep(10)
    lastObserver.callback([{ type: 'attributes', target: images[0], attributeName: 'src' }])

    await sleep(20)
    assert.strictEqual(processedCount, 0)
    await sleep(80)
    assert.strictEqual(processedCount, 1)

    controller.disconnect()
  } finally {
    if (originalRequestAnimationFrame === undefined) {
      delete global.requestAnimationFrame
    } else {
      global.requestAnimationFrame = originalRequestAnimationFrame
    }
    if (originalMutationObserver === undefined) {
      delete global.MutationObserver
    } else {
      global.MutationObserver = originalMutationObserver
    }
  }
})

// Test 52.5: duplicate probes are de-duplicated within the same apply run
await runTest(52.5, 'in-flight probes are de-duplicated without persistent cache', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat1' }),
    new MockElement('img', { src: 'cat.jpg', alt: 'cat2' })
  ]
  const loadSrcs = []

  await testSetImageAttributes(
    images,
    {
      probeCacheMaxEntries: 0,
    },
    null,
    null,
    (value) => loadSrcs.push(value)
  )

  assert.strictEqual(loadSrcs.filter((value) => value === 'cat.jpg').length, 1)
  assert.strictEqual(images[0].getAttribute('width'), '800')
  assert.strictEqual(images[1].getAttribute('width'), '800')
})

// Test 53: probe cache reuses successful measurements across apply runs
await runTest(53, 'probe cache reuses successful probes', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const root = createMockDocument(images)
  const originalImage = global.Image
  let loadCount = 0

  global.Image = class CacheableImage extends MockElement {
    constructor() {
      super('img')
      this.complete = false
      this.naturalWidth = 800
      this.naturalHeight = 600
      this.onload = null
      this.onerror = null
    }
    setAttribute(name, value) {
      super.setAttribute(name, value)
      if (name === 'src') {
        loadCount += 1
        this.complete = true
        if (this.onload) setTimeout(() => this.onload(), 0)
      }
    }
  }

  try {
    const mod = await loadDomModule()
    const context = await mod.createContext('', {
      probeCacheMaxEntries: 8,
      probeCacheTtlMs: 3000,
      probeNegativeCacheTtlMs: 500,
    }, root)
    const summary1 = await mod.applyImageTransforms(root, context)
    const summary2 = await mod.applyImageTransforms(root, context)

    assert.strictEqual(summary1.sized, 1)
    assert.strictEqual(summary2.sized, 1)
    assert.strictEqual(loadCount, 1)
  } finally {
    global.Image = originalImage
  }
})

// Test 54: probe negative cache suppresses repeated failed probes
await runTest(54, 'probe cache reuses failed probe results', async () => {
  const images = [
    new MockElement('img', { src: 'broken.jpg', alt: 'broken' })
  ]
  const root = createMockDocument(images)
  const originalImage = global.Image
  let loadCount = 0

  global.Image = class FailingImage extends MockElement {
    constructor() {
      super('img')
      this.complete = false
      this.onload = null
      this.onerror = null
    }
    setAttribute(name, value) {
      super.setAttribute(name, value)
      if (name === 'src') {
        loadCount += 1
        if (this.onerror) setTimeout(() => this.onerror(), 0)
      }
    }
  }

  try {
    const mod = await loadDomModule()
    const context = await mod.createContext('', {
      suppressErrors: 'all',
      probeCacheMaxEntries: 8,
      probeCacheTtlMs: 3000,
      probeNegativeCacheTtlMs: 3000,
    }, root)
    const summary1 = await mod.applyImageTransforms(root, context)
    const summary2 = await mod.applyImageTransforms(root, context)

    assert.strictEqual(summary1.failed, 1)
    assert.strictEqual(summary2.failed, 1)
    assert.strictEqual(loadCount, 1)
  } finally {
    global.Image = originalImage
  }
})

// Test 54.5: timeout policy change should not reuse stale timeout cache
await runTest(54.5, 'timeout changes bypass stale negative cache', async () => {
  const images = [
    new MockElement('img', { src: 'slow.jpg', alt: 'slow' })
  ]
  const root = createMockDocument(images)
  const originalImage = global.Image
  let loadCount = 0

  global.Image = class SlowImage extends MockElement {
    constructor() {
      super('img')
      this.complete = false
      this.naturalWidth = 800
      this.naturalHeight = 600
      this.onload = null
      this.onerror = null
    }
    setAttribute(name, value) {
      super.setAttribute(name, value)
      if (name === 'src') {
        loadCount += 1
        setTimeout(() => {
          this.complete = true
          if (this.onload) this.onload()
        }, 30)
      }
    }
  }

  try {
    const mod = await loadDomModule()
    const withTimeout = (sizeProbeTimeoutMs) => mod.createContext('', {
      suppressErrors: 'all',
      probeCacheMaxEntries: 8,
      probeNegativeCacheTtlMs: 3000,
      sizeProbeTimeoutMs,
    }, root)
    for (const [short, relaxed] of [[5, 80], [0.5, 0]]) {
      const summary1 = await mod.applyImageTransforms(root, await withTimeout(short))
      const summary2 = await mod.applyImageTransforms(root, await withTimeout(relaxed))
      assert.strictEqual(summary1.timeout, 1)
      assert.strictEqual(summary2.sized, 1)
    }
    assert.strictEqual(loadCount, 4)
  } finally {
    global.Image = originalImage
  }
})

// Test 54.6: negative TTL changes should invalidate stale failed cache entries
await runTest(54.6, 'negative TTL changes invalidate stale failed cache', async () => {
  const images = [
    new MockElement('img', { src: 'flaky.jpg', alt: 'flaky' })
  ]
  const root = createMockDocument(images)
  const originalImage = global.Image
  let loadCount = 0

  global.Image = class FlakyImage extends MockElement {
    constructor() {
      super('img')
      this.complete = false
      this.naturalWidth = 800
      this.naturalHeight = 600
      this.onload = null
      this.onerror = null
    }
    setAttribute(name, value) {
      super.setAttribute(name, value)
      if (name === 'src') {
        loadCount += 1
        if (loadCount === 1) {
          if (this.onerror) setTimeout(() => this.onerror(), 0)
          return
        }
        this.complete = true
        if (this.onload) setTimeout(() => this.onload(), 0)
      }
    }
  }

  try {
    const mod = await loadDomModule()
    const cachedFailureContext = await mod.createContext('', {
      suppressErrors: 'all',
      probeCacheMaxEntries: 8,
      probeNegativeCacheTtlMs: 3000,
    }, root)
    const noNegativeCacheContext = await mod.createContext('', {
      suppressErrors: 'all',
      probeCacheMaxEntries: 8,
      probeNegativeCacheTtlMs: 0,
    }, root)

    const summary1 = await mod.applyImageTransforms(root, cachedFailureContext)
    const summary2 = await mod.applyImageTransforms(root, noNegativeCacheContext)

    assert.strictEqual(summary1.failed, 1)
    assert.strictEqual(summary2.sized, 1)
    assert.strictEqual(loadCount, 2)
  } finally {
    global.Image = originalImage
  }
})

// Test 55: probe cache TTL expiry re-probes after expiration
await runTest(55, 'probe cache TTL expiry triggers re-probe', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const root = createMockDocument(images)
  const originalImage = global.Image
  let loadCount = 0

  global.Image = class CacheableImage extends MockElement {
    constructor() {
      super('img')
      this.complete = false
      this.naturalWidth = 800
      this.naturalHeight = 600
      this.onload = null
      this.onerror = null
    }
    setAttribute(name, value) {
      super.setAttribute(name, value)
      if (name === 'src') {
        loadCount += 1
        this.complete = true
        if (this.onload) setTimeout(() => this.onload(), 0)
      }
    }
  }

  try {
    const mod = await loadDomModule()
    const context = await mod.createContext('', {
      probeCacheMaxEntries: 8,
      probeCacheTtlMs: 20,
      probeNegativeCacheTtlMs: 20,
    }, root)
    await mod.applyImageTransforms(root, context)
    await sleep(60)
    await mod.applyImageTransforms(root, context)

    assert.strictEqual(loadCount, 2)
  } finally {
    global.Image = originalImage
  }
})

// Test 56: readMeta option change refreshes observer attributeFilter
await runTest(56, 'readMeta refreshes observer attributeFilter', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', title: 'cat title' })
  ]
  const metaTag = new MockElement('meta', {
    name: 'markdown-frontmatter',
    content: JSON.stringify({
      _extensionSettings: {
        rendererImage: {
          observeAttributeFilter: ['src']
        }
      }
    })
  })
  const root = createMockDocument(images, metaTag)
  const originalMutationObserver = global.MutationObserver
  const originalRequestAnimationFrame = global.requestAnimationFrame
  let processedCount = 0
  let lastObserver = null

  global.requestAnimationFrame = (fn) => setTimeout(fn, 0)
  global.MutationObserver = class MockMutationObserver {
    constructor(callback) {
      this.callback = callback
      this.target = null
      this.options = null
      lastObserver = this
    }
    observe(target, options) {
      this.target = target
      this.options = options
    }
    disconnect() {}
  }

  try {
    const mod = await loadDomModule()
    const controller = await mod.startObserver(root, {
      readMeta: true,
      enableSizeProbe: false,
      onImageProcessed: () => { processedCount += 1 },
    })

    assert.ok(lastObserver.options.attributeFilter.includes('src'))
    assert.ok(lastObserver.options.attributeFilter.includes('content'))
    assert.ok(!lastObserver.options.attributeFilter.includes('title'))

    metaTag.setAttribute('content', JSON.stringify({
      _extensionSettings: {
        rendererImage: {
          observeAttributeFilter: ['title']
        }
      }
    }))
    lastObserver.callback([{
      type: 'attributes',
      target: metaTag,
      attributeName: 'content',
    }])
    await sleep(40)
    const processedAfterMeta = processedCount

    assert.ok(lastObserver.options.attributeFilter.includes('title'))
    assert.ok(lastObserver.options.attributeFilter.includes('content'))
    assert.ok(!lastObserver.options.attributeFilter.includes('src'))

    lastObserver.callback([{
      type: 'attributes',
      target: images[0],
      attributeName: 'title',
    }])
    await sleep(30)
    assert.strictEqual(processedCount, processedAfterMeta + 1)

    controller.disconnect()
  } finally {
    if (originalRequestAnimationFrame === undefined) {
      delete global.requestAnimationFrame
    } else {
      global.requestAnimationFrame = originalRequestAnimationFrame
    }
    if (originalMutationObserver === undefined) {
      delete global.MutationObserver
    } else {
      global.MutationObserver = originalMutationObserver
    }
  }
})

// Test 57: iterable roots (e.g., Set<img>) are supported
await runTest(57, 'Iterable IMG roots are processed', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' }),
    new MockElement('img', { src: 'dog.png', alt: 'dog' })
  ]
  const rootIterable = new Set(images)

  const mod = await loadDomModule()
  const context = await mod.createContext('', { enableSizeProbe: false }, null)
  const summary = await mod.applyImageTransforms(rootIterable, context)

  assert.strictEqual(summary.total, 2)
  assert.strictEqual(summary.processed, 2)
  assert.strictEqual(summary.skipped, 2)
})

// Test 58: one-shot iterable roots are not consumed during context setup
await runTest(58, 'One-shot iterable roots are processed', async () => {
  const image = new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  function* createRoot() {
    yield image
  }
  const root = createRoot()

  const mod = await loadDomModule()
  const summary = await mod.applyImageTransforms(root, {
    enableSizeProbe: false,
    probeCacheMaxEntries: 8,
    probeCacheTtlMs: 3000,
    probeNegativeCacheTtlMs: 3000,
  })

  assert.strictEqual(summary.total, 1)
  assert.strictEqual(summary.processed, 1)
  assert.strictEqual(summary.skipped, 1)
})

// Test 59: mixed-case IMG tag names are accepted
await runTest(59, 'Mixed-case IMG root is processed', async () => {
  const image = new MockElement('Img', { src: 'cat.jpg', alt: 'cat' })

  const mod = await loadDomModule()
  const summary = await mod.applyImageTransforms(image, {
    enableSizeProbe: false,
  })

  assert.strictEqual(summary.total, 1)
  assert.strictEqual(summary.processed, 1)
  assert.strictEqual(summary.skipped, 1)
})

// Test 60: observer processing recovers after an internal error
await runTest(60, 'Observer recovers after processing errors', async () => {
  const image = new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  const root = createMockDocument([image])
  const originalMutationObserver = global.MutationObserver
  const originalRequestAnimationFrame = global.requestAnimationFrame
  let processedCount = 0
  let lastObserver = null
  let throwOnce = true
  const originalSetAttribute = image.setAttribute.bind(image)
  image.setAttribute = (name, value) => {
    if (name === 'loading' && throwOnce) {
      throwOnce = false
      throw new Error('forced observer processing failure')
    }
    originalSetAttribute(name, value)
  }

  global.requestAnimationFrame = (fn) => setTimeout(fn, 0)
  global.MutationObserver = class MockMutationObserver {
    constructor(callback) {
      this.callback = callback
      this.target = null
      this.options = null
      lastObserver = this
    }
    observe(target, options) {
      this.target = target
      this.options = options
    }
    disconnect() {}
  }

  try {
    const mod = await loadDomModule()
    const controller = await mod.startObserver(root, {
      observeAttributeFilter: ['src'],
      enableSizeProbe: false,
      lazyLoad: true,
      suppressErrors: 'all',
      onImageProcessed: () => { processedCount += 1 },
    })

    lastObserver.callback([{
      type: 'attributes',
      target: image,
      attributeName: 'src',
    }])
    await sleep(40)
    assert.strictEqual(processedCount, 0)

    lastObserver.callback([{
      type: 'attributes',
      target: image,
      attributeName: 'src',
    }])
    await sleep(40)
    assert.strictEqual(processedCount, 1)

    controller.disconnect()
  } finally {
    if (originalRequestAnimationFrame === undefined) {
      delete global.requestAnimationFrame
    } else {
      global.requestAnimationFrame = originalRequestAnimationFrame
    }
    if (originalMutationObserver === undefined) {
      delete global.MutationObserver
    } else {
      global.MutationObserver = originalMutationObserver
    }
  }
})

// Test 61: mixed-case META tag names are detected for readMeta observation
await runTest(61, 'Mixed-case META updates refresh observer filters', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', title: 'cat title' })
  ]
  const metaTag = new MockElement('MeTa', {
    name: 'markdown-frontmatter',
    content: JSON.stringify({
      _extensionSettings: {
        rendererImage: {
          observeAttributeFilter: ['src']
        }
      }
    }),
  })
  const root = createMockDocument(images, metaTag)
  const originalMutationObserver = global.MutationObserver
  const originalRequestAnimationFrame = global.requestAnimationFrame
  let processedCount = 0
  let lastObserver = null

  global.requestAnimationFrame = (fn) => setTimeout(fn, 0)
  global.MutationObserver = class MockMutationObserver {
    constructor(callback) {
      this.callback = callback
      this.target = null
      this.options = null
      lastObserver = this
    }
    observe(target, options) {
      this.target = target
      this.options = options
    }
    disconnect() {}
  }

  try {
    const mod = await loadDomModule()
    const controller = await mod.startObserver(root, {
      readMeta: true,
      enableSizeProbe: false,
      onImageProcessed: () => { processedCount += 1 },
    })

    assert.ok(lastObserver.options.attributeFilter.includes('src'))
    assert.ok(lastObserver.options.attributeFilter.includes('content'))
    assert.ok(!lastObserver.options.attributeFilter.includes('title'))

    metaTag.setAttribute('content', JSON.stringify({
      _extensionSettings: {
        rendererImage: {
          observeAttributeFilter: ['title']
        }
      }
    }))
    lastObserver.callback([{
      type: 'attributes',
      target: metaTag,
      attributeName: 'content',
    }])
    await sleep(40)
    const processedAfterMeta = processedCount

    assert.ok(lastObserver.options.attributeFilter.includes('title'))
    assert.ok(lastObserver.options.attributeFilter.includes('content'))
    assert.ok(!lastObserver.options.attributeFilter.includes('src'))

    lastObserver.callback([{
      type: 'attributes',
      target: images[0],
      attributeName: 'title',
    }])
    await sleep(30)
    assert.strictEqual(processedCount, processedAfterMeta + 1)

    controller.disconnect()
  } finally {
    if (originalRequestAnimationFrame === undefined) {
      delete global.requestAnimationFrame
    } else {
      global.requestAnimationFrame = originalRequestAnimationFrame
    }
    if (originalMutationObserver === undefined) {
      delete global.MutationObserver
    } else {
      global.MutationObserver = originalMutationObserver
    }
  }
})

// Test 62: startObserver with provided context keeps readMeta behavior after refresh
await runTest(62, 'startObserver(context) preserves readMeta on re-create', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', title: 'cat title' })
  ]
  const metaTag = new MockElement('meta', {
    name: 'markdown-frontmatter',
    content: JSON.stringify({
      _extensionSettings: {
        rendererImage: {
          observeAttributeFilter: ['src']
        }
      }
    }),
  })
  const root = createMockDocument(images, metaTag)
  const originalMutationObserver = global.MutationObserver
  const originalRequestAnimationFrame = global.requestAnimationFrame
  let processedCount = 0
  let lastObserver = null

  global.requestAnimationFrame = (fn) => setTimeout(fn, 0)
  global.MutationObserver = class MockMutationObserver {
    constructor(callback) {
      this.callback = callback
      this.target = null
      this.options = null
      lastObserver = this
    }
    observe(target, options) {
      this.target = target
      this.options = options
    }
    disconnect() {}
  }

  try {
    const mod = await loadDomModule()
    const context = await mod.createContext('', {
      readMeta: true,
      enableSizeProbe: false,
      onImageProcessed: () => { processedCount += 1 },
    }, root)
    const controller = await mod.startObserver(root, context)

    assert.ok(lastObserver.options.attributeFilter.includes('src'))
    assert.ok(lastObserver.options.attributeFilter.includes('content'))
    assert.ok(!lastObserver.options.attributeFilter.includes('title'))

    metaTag.setAttribute('content', JSON.stringify({
      _extensionSettings: {
        rendererImage: {
          observeAttributeFilter: ['title']
        }
      }
    }))
    lastObserver.callback([{
      type: 'attributes',
      target: metaTag,
      attributeName: 'content',
    }])
    await sleep(40)
    const processedAfterMeta = processedCount

    assert.ok(lastObserver.options.attributeFilter.includes('title'))
    assert.ok(lastObserver.options.attributeFilter.includes('content'))
    assert.ok(!lastObserver.options.attributeFilter.includes('src'))

    lastObserver.callback([{
      type: 'attributes',
      target: images[0],
      attributeName: 'title',
    }])
    await sleep(30)
    assert.strictEqual(processedCount, processedAfterMeta + 1)

    controller.disconnect()
  } finally {
    if (originalRequestAnimationFrame === undefined) {
      delete global.requestAnimationFrame
    } else {
      global.requestAnimationFrame = originalRequestAnimationFrame
    }
    if (originalMutationObserver === undefined) {
      delete global.MutationObserver
    } else {
      global.MutationObserver = originalMutationObserver
    }
  }
})

// Test 62.5: a skipped prebuilt context must retain only its original option seed
await runTest(62.5, 'startObserver(skip context) preserves meta option updates', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const metaTag = new MockElement('meta', {
    name: 'markdown-frontmatter',
    content: JSON.stringify({
      _extensionSettings: {
        disableRendererImage: true,
      },
    }),
  })
  const root = createMockDocument(images, metaTag)
  const originalMutationObserver = global.MutationObserver
  const originalRequestAnimationFrame = global.requestAnimationFrame
  let processedCount = 0
  let lastObserver = null

  global.requestAnimationFrame = (fn) => setTimeout(fn, 0)
  global.MutationObserver = class MockMutationObserver {
    constructor(callback) {
      this.callback = callback
      this.options = null
      lastObserver = this
    }
    observe(_target, options) {
      this.options = options
    }
    disconnect() {}
  }

  try {
    const mod = await loadDomModule()
    const context = await mod.createContext('', {
      readMeta: true,
      enableSizeProbe: false,
      onImageProcessed: () => { processedCount += 1 },
    }, root)
    assert.strictEqual(context.skip, true)
    assert.ok(context.seedOption)

    const controller = await mod.startObserver(root, context)
    metaTag.setAttribute('content', JSON.stringify({
      _extensionSettings: {
        rendererImage: {
          lazyLoad: true,
          observeAttributeFilter: ['title'],
        },
      },
    }))
    lastObserver.callback([{
      type: 'attributes',
      target: metaTag,
      attributeName: 'content',
    }])
    await sleep(40)

    assert.strictEqual(images[0].getAttribute('loading'), 'lazy')
    assert.strictEqual(processedCount, 1)
    assert.ok(lastObserver.options.attributeFilter.includes('title'))
    assert.ok(lastObserver.options.attributeFilter.includes('content'))
    assert.ok(!lastObserver.options.attributeFilter.includes('src'))

    controller.disconnect()
  } finally {
    if (originalRequestAnimationFrame === undefined) {
      delete global.requestAnimationFrame
    } else {
      global.requestAnimationFrame = originalRequestAnimationFrame
    }
    if (originalMutationObserver === undefined) {
      delete global.MutationObserver
    } else {
      global.MutationObserver = originalMutationObserver
    }
  }
})

// Test 63: resolveSrc false keeps probe source on markdown src even with lmd
await runTest(63, 'resolveSrc false ignores lmd for probe source', async () => {
  const images = [
    new MockElement('img', { src: 'cats/cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
lmd: /assets/images
url: https://example.com/page
urlimage: https://cdn.example.com/assets/
---`
  const loadSrcs = []

  await testSetImageAttributes(
    images,
    { resolveSrc: false, previewMode: 'local' },
    markdownWithYaml,
    null,
    (value) => loadSrcs.push(value)
  )

  const img = images[0]
  assert.strictEqual(img.getAttribute('src'), 'cats/cat.jpg')
  assert.ok(loadSrcs.includes('cats/cat.jpg'))
  assert.ok(!loadSrcs.includes('/assets/images/cats/cat.jpg'))
})

// Test 64: keepPreviousDimensionsDuringResizeEdit keeps size while resize hint is pending
await runTest(64, 'keepPreviousDimensionsDuringResizeEdit keeps pending size', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', title: 'resize:50%' })
  ]
  images[0].naturalWidth = 800
  images[0].naturalHeight = 600
  const originalDocument = global.document
  const originalImage = global.Image
  global.document = createMockDocument(images)
  global.Image = class DynamicMockImage extends MockElement {
    constructor() {
      super('img')
      this.complete = false
      this.naturalWidth = 800
      this.naturalHeight = 600
      this.onload = null
      this.onerror = null
    }
    setAttribute(name, value) {
      super.setAttribute(name, value)
      if (name !== 'src') return
      const correspondingImg = images.find((img) => img.getAttribute('src') === value)
      if (correspondingImg) {
        this.naturalWidth = correspondingImg.naturalWidth || 800
        this.naturalHeight = correspondingImg.naturalHeight || 600
      }
      this.complete = true
      if (this.onload) setTimeout(() => this.onload(), 0)
    }
  }

  try {
    const mod = await loadDomModule()
    const context = await mod.createContext('', {
      resize: true,
      autoHideResizeTitle: false,
      keepPreviousDimensionsDuringResizeEdit: true,
    }, global.document)

    await mod.applyImageTransforms(global.document, context)
    assert.strictEqual(images[0].getAttribute('width'), '400')
    assert.strictEqual(images[0].getAttribute('height'), '300')

    images[0].setAttribute('title', 'res')
    await mod.applyImageTransforms(global.document, context)
    assert.strictEqual(images[0].getAttribute('width'), '400')
    assert.strictEqual(images[0].getAttribute('height'), '300')
  } finally {
    global.document = originalDocument
    global.Image = originalImage
  }
})

// Test 65: onResizeHintEditingStateChange fires only on state transition
await runTest(65, 'onResizeHintEditingStateChange reports transitions', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', title: '' })
  ]
  const originalDocument = global.document
  global.document = createMockDocument(images)
  const events = []

  try {
    const mod = await loadDomModule()
    const context = await mod.createContext('', {
      resize: true,
      enableSizeProbe: false,
      onResizeHintEditingStateChange: (_img, info) => {
        events.push({
          state: info.state,
          previousState: info.previousState,
          normalizedResizeValue: info.normalizedResizeValue,
          previousSize: info.previousSize,
        })
      },
    }, global.document)

    await mod.applyImageTransforms(global.document, context)
    images[0].setAttribute('title', 'res')
    await mod.applyImageTransforms(global.document, context)
    await mod.applyImageTransforms(global.document, context)
    images[0].setAttribute('title', 'resize:300px')
    await mod.applyImageTransforms(global.document, context)
    images[0].setAttribute('title', 'hello')
    await mod.applyImageTransforms(global.document, context)
    images[0].setAttribute('title', '')
    await mod.applyImageTransforms(global.document, context)

    assert.strictEqual(events.length, 5)
    assert.deepStrictEqual(events.map((event) => ({
      state: event.state,
      previousState: event.previousState,
      normalizedResizeValue: event.normalizedResizeValue,
    })), [
      { state: 'empty', previousState: null, normalizedResizeValue: '' },
      { state: 'pending', previousState: 'empty', normalizedResizeValue: '' },
      { state: 'valid', previousState: 'pending', normalizedResizeValue: '300px' },
      { state: 'invalid', previousState: 'valid', normalizedResizeValue: '' },
      { state: 'empty', previousState: 'invalid', normalizedResizeValue: '' },
    ])
    assert.strictEqual(events[0].previousSize, null)
  } finally {
    global.document = originalDocument
  }
})

// Test 66: CRLF frontmatter is parsed in DOM mode
await runTest(66, 'CRLF frontmatter resolves image base', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const markdownWithCrLfYaml = '---\r\nurlimage: https://img.example.com/base/\r\n---\r\n\r\n# Test'

  await testSetImageAttributes(images, {
    enableSizeProbe: false,
  }, markdownWithCrLfYaml)

  assert.strictEqual(images[0].getAttribute('src'), 'https://img.example.com/base/cat.jpg')
})

// Test 67: readMeta uses ownerDocument when root is a container element
await runTest(67, 'readMeta resolves meta from ownerDocument for container roots', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const metaTag = new MockElement('meta', {
    name: 'markdown-frontmatter',
    content: JSON.stringify({
      _extensionSettings: {
        rendererImage: {
          lazyLoad: true,
          asyncDecode: true,
        }
      }
    })
  })
  const ownerDocument = createMockDocument(images, metaTag)
  const root = createMockContainerRoot(images, ownerDocument)
  const originalDocument = global.document

  global.document = ownerDocument
  try {
    const mod = await loadDomModule()
    const context = await mod.createContext('', {
      readMeta: true,
      enableSizeProbe: false,
    }, root)
    await mod.applyImageTransforms(root, context)

    assert.strictEqual(images[0].getAttribute('loading'), 'lazy')
    assert.strictEqual(images[0].getAttribute('decoding'), 'async')
  } finally {
    global.document = originalDocument
  }
})

// Test 68: readMeta observer monitors meta scope for container roots
await runTest(68, 'startObserver watches head meta for container roots', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const metaTag = new MockElement('meta', {
    name: 'markdown-frontmatter',
    content: '{}',
  })
  const ownerDocument = createMockDocument(images, metaTag)
  const root = createMockContainerRoot(images, ownerDocument)
  const originalMutationObserver = global.MutationObserver
  let lastObserver = null

  global.MutationObserver = class MockMutationObserver {
    constructor(callback) {
      this.callback = callback
      this.observeCalls = []
      lastObserver = this
    }
    observe(target, options) {
      this.observeCalls.push({ target, options })
    }
    disconnect() {}
  }

  try {
    const mod = await loadDomModule()
    const controller = await mod.startObserver(root, {
      readMeta: true,
      enableSizeProbe: false,
    })

    assert.ok(lastObserver)
    assert.strictEqual(lastObserver.observeCalls.length, 2)
    assert.strictEqual(lastObserver.observeCalls[0].target, root)
    assert.strictEqual(lastObserver.observeCalls[1].target, ownerDocument.head)
    assert.ok(lastObserver.observeCalls[1].options.attributeFilter.includes('content'))
    controller.disconnect()
  } finally {
    if (originalMutationObserver === undefined) {
      delete global.MutationObserver
    } else {
      global.MutationObserver = originalMutationObserver
    }
  }
})

// Tests 69–70.5: track each supplemental attribute separately across updates.
for (const [id, title, attrs] of [
  [69, 'plugin-managed loading/decoding are rolled back on disable', {}],
  [70, 'author loading/decoding are preserved on disable', { loading: 'lazy', decoding: 'async' }],
  [70.5, 'empty author loading/decoding attributes are preserved', { loading: '', decoding: '' }],
  [70.6, 'author loading and managed decoding stay independent', { loading: 'eager' }],
]) {
  await runTest(id, title, async () => {
    const img = new MockElement('img', { src: 'cat.jpg', alt: 'cat', ...attrs })
    const doc = createMockDocument([img])
    const { applyImageTransforms } = await loadDomModule()
    const update = enabled => applyImageTransforms(doc, {
      enableSizeProbe: false, lazyLoad: enabled, asyncDecode: enabled,
    })
    await update(true)
    assert.strictEqual(img.attributes.get('loading'), attrs.loading ?? 'lazy')
    assert.strictEqual(img.attributes.get('decoding'), attrs.decoding ?? 'async')
    await update(false)
    assert.strictEqual(img.attributes.get('loading'), attrs.loading)
    assert.strictEqual(img.attributes.get('decoding'), attrs.decoding)
    await update(true)
    img.setAttribute('decoding', 'sync')
    await update(true)
    await update(false)
    assert.strictEqual(img.attributes.get('loading'), attrs.loading)
    assert.strictEqual(img.attributes.get('decoding'), 'sync')
  })
}

// Test 71: hidden resize titles are restored when auto-hide is disabled
await runTest(71, 'auto-hidden resize title is restored when autoHideResizeTitle turns off', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', title: 'resize:50%' })
  ]
  const originalDocument = global.document
  global.document = createMockDocument(images)

  try {
    const mod = await loadDomModule()
    await mod.applyImageTransforms(global.document, {
      enableSizeProbe: false,
      resize: true,
      autoHideResizeTitle: true,
    })
    assert.strictEqual(images[0].getAttribute('title'), '')
    assert.strictEqual(images[0].getAttribute('data-img-resize'), '50%')
    assert.strictEqual(images[0].getAttribute('data-img-resize-origin'), '')

    await mod.applyImageTransforms(global.document, {
      enableSizeProbe: false,
      resize: true,
      autoHideResizeTitle: false,
    })
    assert.strictEqual(images[0].getAttribute('title'), 'resize:50%')
    assert.strictEqual(images[0].getAttribute('data-img-resize'), '50%')
    assert.strictEqual(images[0].getAttribute('data-img-resize-origin'), '')
  } finally {
    global.document = originalDocument
  }
})

// Test 71.5: hidden title state keeps resizing when metadata attributes are disabled
await runTest(71.5, 'auto-hidden resize remains active without resizeDataAttr', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat', title: 'resize:50%' })
  ]
  images[0].naturalWidth = 800
  images[0].naturalHeight = 600
  const options = {
    resize: true,
    autoHideResizeTitle: true,
    resizeDataAttr: '',
  }

  for (let pass = 0; pass < 3; pass++) {
    await testSetImageAttributes(images, options)
    assert.strictEqual(images[0].getAttribute('title'), '')
    assert.strictEqual(images[0].getAttribute('data-img-resize'), '')
    assert.strictEqual(images[0].getAttribute('width'), '400')
    assert.strictEqual(images[0].getAttribute('height'), '300')
  }
  await testSetImageAttributes(images, { ...options, autoHideResizeTitle: false })
  assert.strictEqual(images[0].getAttribute('title'), 'resize:50%')
})

await runTest(71.6, 'auto-hidden title keeps precedence over imagescale across transforms', async () => {
  const img = new MockElement('img', { src: 'cat.jpg', title: 'resize:50%' })
  const options = { resize: true, autoHideResizeTitle: true }
  const markdown = '---\nimagescale: 30%\n---'
  for (let pass = 0; pass < 3; pass++) {
    await testSetImageAttributes([img], options, markdown)
    assert.strictEqual(img.getAttribute('width'), '400')
    assert.strictEqual(img.getAttribute('height'), '300')
    assert.strictEqual(img.getAttribute('data-img-resize'), '50%')
    assert.strictEqual(img.attributes.has('data-img-resize-origin'), false)
  }
  img.setAttribute('title', 'New caption')
  await testSetImageAttributes([img], options, markdown)
  assert.strictEqual(img.getAttribute('title'), 'New caption')
  assert.strictEqual(img.getAttribute('width'), '240')
  assert.strictEqual(img.getAttribute('data-img-resize-origin'), 'imagescale')
})

// Test 72: readMeta resolves ownerDocument for iterable roots
await runTest(72, 'readMeta resolves ownerDocument for iterable roots', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const metaTag = new MockElement('meta', {
    name: 'markdown-frontmatter',
    content: JSON.stringify({
      _extensionSettings: {
        rendererImage: {
          lazyLoad: true,
        }
      }
    })
  })
  createMockDocument(images, metaTag)
  const originalDocument = global.document
  global.document = createMockDocument([])

  try {
    const mod = await loadDomModule()
    const root = [images[0]]
    const context = await mod.createContext('', {
      readMeta: true,
      enableSizeProbe: false,
    }, root)
    await mod.applyImageTransforms(root, context)

    assert.strictEqual(images[0].getAttribute('loading'), 'lazy')
  } finally {
    global.document = originalDocument
  }
})

// Test 73: protocol-relative frontmatter image bases preserve both leading slashes
await runTest(73, 'Protocol-relative image base is preserved', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
images.dirUrl: //image.example.com/assets/
---`

  await testSetImageAttributes(images, { enableSizeProbe: false }, markdownWithYaml)

  assert.strictEqual(images[0].getAttribute('src'), '//image.example.com/assets/cat.jpg')
})

// Test 74: non-HTTP URL schemes are not rewritten as local paths
await runTest(74, 'External URL scheme is not rewritten', async () => {
  const images = [
    new MockElement('img', { src: 'ftp://files.example.com/cat.jpg', alt: 'cat' })
  ]
  const markdownWithYaml = `---
url: https://example.com/page/
---`

  await testSetImageAttributes(images, { enableSizeProbe: false }, markdownWithYaml)

  assert.strictEqual(images[0].getAttribute('src'), 'ftp://files.example.com/cat.jpg')

  images[0].setAttribute('src', 'cid:cat.jpg')
  await testSetImageAttributes(images, { enableSizeProbe: false }, markdownWithYaml)
  assert.strictEqual(images[0].getAttribute('src'), 'cid:cat.jpg')
})

// Test 75: string-valued DOM options flow through rendererImage meta settings
await runTest(75, 'Meta settings apply custom extension and output attribute options', async () => {
  const images = [
    new MockElement('img', { src: 'cat.jpg', alt: 'cat' })
  ]
  const metaContent = JSON.stringify({
    urlimage: 'https://cdn.example.com/assets/',
    _extensionSettings: {
      rendererImage: {
        previewMode: 'markdown',
        previewOutputSrcAttr: 'data-preview-final-src',
        checkImgExtensions: 'png',
      },
    },
  })

  const { summary } = await testSetImageAttributes(
    images,
    { readMeta: true },
    null,
    metaContent,
    null,
    true
  )

  assert.strictEqual(images[0].getAttribute('src'), 'cat.jpg')
  assert.strictEqual(images[0].getAttribute('data-preview-final-src'), 'https://cdn.example.com/assets/cat.jpg')
  assert.strictEqual(images[0].getAttribute('data-img-output-src'), '')
  assert.strictEqual(images[0].getAttribute('width'), '')
  assert.strictEqual(images[0].getAttribute('height'), '')
  assert.strictEqual(summary.skipped, 1)
})

await runTest(76, 'only the path extension enables size probes', async () => {
  const images = ['a.bmp?src=b.jpg', 'a.bmp#b.jpg', 'a.jpg?src=b.bmp'].map(src => new MockElement('img', { src }))
  const probes = []
  const { summary } = await testSetImageAttributes(images, {}, null, null, src => probes.push(src), true)
  assert.strictEqual(summary.skipped, 2)
  assert.deepStrictEqual(probes, ['a.jpg?src=b.bmp'])
})

await runTest(77, 'a reused image follows updated or removed imagescale immediately', async () => {
  const img = new MockElement('img', { src: 'cat.jpg' })
  const settings = { resize: true, resizeDataAttr: 'data-size', conditionalResize: { targetWidth: 300 } }
  const imported = new MockElement('img', { src: 'cat.jpg', 'data-size': '40%', 'data-size-origin': 'imagescale' })
  await testSetImageAttributes([imported], settings)
  assert.strictEqual(imported.getAttribute('width'), '320')
  assert.strictEqual(imported.getAttribute('data-size-origin'), 'imagescale')
  for (const [scale, width] of [['50%', '400'], ['25%', '200'], [null, '300']]) {
    const meta = JSON.stringify({ imagescale: scale, _extensionSettings: { rendererImage: settings } })
    await testSetImageAttributes([img], { readMeta: true }, null, meta)
    assert.strictEqual(img.getAttribute('width'), width)
    assert.strictEqual(img.getAttribute('data-size'), scale || '')
    assert.strictEqual(img.getAttribute('data-size-origin'), scale ? 'imagescale' : '')
  }
  img.setAttribute('data-size', '10%')
  await testSetImageAttributes([img], settings, '---\nimagescale: 25%\n---')
  assert.strictEqual(img.getAttribute('width'), '80')
  assert.strictEqual(img.getAttribute('data-size'), '10%')
  assert.strictEqual(img.attributes.has('data-size-origin'), false)
})

await runTest(78, 'file page defaults survive invalid meta and yield to explicit options', async () => {
  const { createContext } = await loadDomModule()
  const original = global.location
  const makeContext = (settings, direct = {}) => {
    const content = JSON.stringify({ _extensionSettings: { rendererImage: settings } })
    const root = createMockDocument([], new MockElement('meta', { content }))
    return createContext('', { readMeta: true, ...direct }, root)
  }
  try {
    global.location = { protocol: 'file:' }
    const invalid = await makeContext({ enableSizeProbe: 'false', suppressErrors: 1 })
    assert.strictEqual(invalid.opt.enableSizeProbe, false)
    assert.strictEqual(invalid.opt.suppressErrors, 'local')
    const settings = { enableSizeProbe: true, suppressErrors: 'none' }
    const fromMeta = await makeContext(settings)
    assert.strictEqual(fromMeta.opt.enableSizeProbe, true)
    assert.strictEqual(fromMeta.opt.suppressErrors, 'none')
    const explicit = await makeContext(settings, { enableSizeProbe: false, suppressErrors: 'all' })
    assert.strictEqual(explicit.opt.enableSizeProbe, false)
    assert.strictEqual(explicit.opt.suppressErrors, 'all')
  } finally {
    if (original === undefined) delete global.location
    else global.location = original
  }
})

await runTest(79, 'removed options fail before browser fallbacks and with a supplied context', async () => {
  const mod = await loadDomModule()
  const root = createMockDocument([])
  const context = await mod.createContext()
  const removed = { noUpscale: false }
  await assert.rejects(mod.startObserver(root, removed), /noUpscale option was removed/)
  await assert.rejects(mod.applyImageTransformsToString('', removed), /noUpscale option was removed/)
  await assert.rejects(mod.runInPreview({ root, context, ...removed }), /noUpscale option was removed/)
})

// Complete probes explicitly so overlapping transforms run in a deterministic order.
const withPendingProbes = async (test) => {
  const originalImage = global.Image
  const probes = []
  global.Image = class extends MockElement {
    constructor() {
      super('img')
      this.complete = false
      probes.push(this)
    }
  }
  try {
    await test(probes, await loadDomModule())
  } finally {
    global.Image = originalImage
  }
}

await runTest(80, 'only the latest resize applies when probes finish in reverse order', () =>
  withPendingProbes(async (probes, { createContext, applyImageTransforms }) => {
    const img = new MockElement('img', { src: 'cat.jpg' })
    const widths = []
    const options = { resize: true, onImageProcessed: (_, info) => widths.push(info.width) }
    const context = await createContext('', options)
    const jobs = [50, 25, 75, 40].map(percent => {
      img.setAttribute('title', `resize:${percent}%`)
      // A prebuilt context must not overtake the earlier calls with raw options.
      return applyImageTransforms(img, percent === 40 ? context : options)
    })
    assert.strictEqual(probes.length, 4)
    for (let i = probes.length - 1; i >= 0; i--) {
      probes[i].onload()
      const summary = await jobs[i]
      assert.strictEqual(img.getAttribute('data-img-resize'), '40%')
      assert.strictEqual(img.getAttribute('width'), '320')
      assert.strictEqual(img.getAttribute('height'), '240')
      assert.deepStrictEqual(widths, [320])
      assert.strictEqual(summary.pending, 0)
      assert.strictEqual(summary[i === 3 ? 'sized' : 'skipped'], 1)
    }
  }))

await runTest(81, 'changing src supersedes only that image in a shared background probe', () =>
  withPendingProbes(async (probes, { applyImageTransforms }) => {
    const img = new MockElement('img', { src: 'old.jpg' })
    const sibling = new MockElement('img', { src: 'old.jpg' })
    const events = []
    const options = { onImageProcessed: (el, info) => events.push([el.src, info.finalSrc]) }
    const first = await applyImageTransforms([img, sibling], { ...options, awaitSizeProbes: false })
    assert.strictEqual(first.pending, 2)
    assert.strictEqual(probes.length, 1)
    img.setAttribute('src', 'new.jpg')
    await applyImageTransforms(img, { ...options, awaitSizeProbes: false })
    probes[1].naturalWidth = 200
    probes[1].naturalHeight = 100
    probes[1].onload()
    probes[0].onload()
    await new Promise(resolve => setImmediate(resolve))
    assert.strictEqual(img.getAttribute('width'), '200')
    assert.strictEqual(img.getAttribute('height'), '100')
    assert.strictEqual(sibling.getAttribute('width'), '800')
    assert.deepStrictEqual(events, [['new.jpg', 'new.jpg'], ['old.jpg', 'old.jpg']])
  }))

await runTest(82, 'skipping sizing or disabling transforms invalidates pending work', () =>
  withPendingProbes(async (probes, { createContext, applyImageTransforms }) => {
    const img = new MockElement('img', { src: 'cat.jpg', width: '120', height: '90' })
    const disabled = new MockElement('img', { src: 'cat.jpg' })
    const meta = new MockElement('meta', { content: '{"_extensionSettings":{"disableRendererImage":true}}' })
    const root = createMockDocument([disabled], meta)
    const events = []
    const options = { onImageProcessed: (_, info) => events.push(info.status) }
    const first = applyImageTransforms([img, disabled], await createContext('', options))
    await applyImageTransforms(img, { ...options, enableSizeProbe: false })
    await applyImageTransforms(root, { readMeta: true })
    probes[0].onload()
    assert.strictEqual((await first).skipped, 2)
    assert.strictEqual(disabled.getAttribute('width'), '')
    assert.strictEqual(img.getAttribute('width'), '120')
    assert.strictEqual(img.getAttribute('height'), '90')
    assert.deepStrictEqual(events, ['skipped'])
  }))

await runTest(83, 'edits to src or resize before the observer runs invalidate pending dimensions', () =>
  withPendingProbes(async (probes, { applyImageTransforms }) => {
    const a = new MockElement('img', { src: 'cat.jpg' })
    const b = new MockElement('img', { src: 'cat.jpg', title: 'resize:50%' })
    const c = new MockElement('img', { src: 'cat.jpg', 'data-size': '50%' })
    const options = { resize: true, resizeDataAttr: 'data-size' }
    const first = applyImageTransforms([a, b, c], options)
    a.setAttribute('src', 'other.jpg')
    b.setAttribute('title', 'resize:25%')
    c.setAttribute('data-size', '25%')
    probes[0].onload()
    assert.strictEqual((await first).skipped, 3)
    for (const img of [a, b, c]) assert.strictEqual(img.getAttribute('width'), '')
    const next = applyImageTransforms([b, c], options)
    probes[1].onload()
    assert.strictEqual((await next).sized, 2)
    for (const img of [b, c]) assert.strictEqual(img.getAttribute('width'), '200')
  }))

await runTest(83.5, 'resize callbacks can edit the source or title before sizing', () =>
  withPendingProbes(async (probes, { applyImageTransforms }) => {
    const title = new MockElement('img', { src: 'cat.jpg', title: 'caption' })
    const hint = new MockElement('img', { src: 'cat.jpg', title: 'resize:50%' })
    const src = new MockElement('img', { src: 'cat.jpg', title: 'resize:50%' })
    const data = new MockElement('img', { src: 'cat.jpg', 'data-img-resize': '50%' })
    const first = applyImageTransforms(title, { resize: true })
    const edits = await applyImageTransforms([title, hint, src, data], {
      resize: true,
      onResizeHintEditingStateChange(img) {
        if (img === src) img.setAttribute('src', 'other.jpg')
        else if (img === data) img.setAttribute('data-img-resize', '25%')
        else img.setAttribute('title', 'resize:25%')
      },
    })
    assert.strictEqual(edits.skipped, 4)
    assert.strictEqual(data.getAttribute('data-img-resize'), '25%')
    assert.strictEqual(probes.length, 1)
    assert.strictEqual(title.getAttribute('title'), 'resize:25%')
    assert.strictEqual(hint.getAttribute('title'), 'resize:25%')
    assert.strictEqual(src.getAttribute('title'), 'resize:50%')
    assert.strictEqual(hint.getAttribute('data-img-resize'), '')
    probes[0].onload()
    assert.strictEqual((await first).skipped, 1)
    assert.strictEqual(title.getAttribute('width'), '')
    const next = applyImageTransforms(hint, { resize: true })
    probes[1].onload()
    assert.strictEqual((await next).sized, 1)
    assert.strictEqual(hint.getAttribute('width'), '200')
  }))

await runTest(84, 'reuse image attributes from a Markdown preview', async () => {
  const { default: mdit } = await import('markdown-it')
  const { applyImageTransforms } = await loadDomModule()
  for (const name of ['markdown-it-attrs', '@peaceroad/markdown-it-attrs']) {
    const { default: attrs } = await import(name)
    const md = mdit().use(attrs)
    const tokens = md.parseInline('![図](x.jpg){.pic #photo loading=eager decoding=sync title="a}b"} 次', {})
    md.renderer.renderInline(tokens[0].children, md.options, {})
    const img = new MockElement('img', Object.fromEntries(tokens[0].children[0].attrs))
    const original = new Map(img.attributes)
    assert.equal(img.getAttribute('title'), 'a}b')
    assert.equal(img.getAttribute('class'), 'pic')
    for (const enabled of [true, false, true]) {
      await applyImageTransforms(img, {
        lazyLoad: enabled, asyncDecode: enabled, enableSizeProbe: false, setDomSrc: false,
      })
      assert.deepEqual(img.attributes, original)
    }
  }
})

await runTest(85, 'resize edits and removal on the same image', async () => {
  for (const autoHideResizeTitle of [true, false]) {
    const img = new MockElement('img', { src: 'cat.jpg' })
    const states = []
    const options = {
      resize: true, autoHideResizeTitle, keepPreviousDimensionsDuringResizeEdit: true,
      onResizeHintEditingStateChange: (_, info) => states.push(info.state),
    }
    for (const [hint, width, height] of [['50%', 400, 300], ['25%', 200, 150], ['75%', 600, 450],
      ['', 600, 450], ['40%', 320, 240]]) {
      img.setAttribute('title', 'resize:' + hint)
      await testSetImageAttributes([img], options)
      await testSetImageAttributes([img], options)
      assert.strictEqual(img.getAttribute('width'), String(width))
      assert.strictEqual(img.getAttribute('height'), String(height))
      assert.strictEqual(img.getAttribute('data-img-resize'), hint)
    }
    img.removeAttribute(autoHideResizeTitle ? 'data-img-resize' : 'title')
    await testSetImageAttributes([img], options)
    assert.strictEqual(img.getAttribute('width'), '800')
    assert.strictEqual(img.getAttribute('height'), '600')
    assert.strictEqual(img.getAttribute('data-img-resize'), '')
    assert.deepStrictEqual(states, ['valid', 'pending', 'valid', 'empty'])
  }
})

console.log('All tests passed')
