import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import mdit from 'markdown-it'
import upstreamAttrs from 'markdown-it-attrs'
import peaceroadAttrs from '@peaceroad/markdown-it-attrs'
import figure from '@peaceroad/markdown-it-figure-with-p-caption'
import image from '../index.js'

const quoted = '![図](./x.jpg){title="a}b"} 次'
const options = { disableRemoteSize: true, checkImgExtensions: 'png' }
assert.equal(mdit().use(image, options).render(quoted),
  '<p><img src="./x.jpg" alt="図">{title=&quot;a}b&quot;} 次</p>\n')

for (const attrs of [upstreamAttrs, peaceroadAttrs]) {
  const tail = attrs === peaceroadAttrs ? ' 次' : 'b"} 次'
  const baseline = mdit().use(attrs)
  const expected = '<img src="./x.jpg" alt="図" title="a}b">' + baseline.utils.escapeHtml(tail)
  assert.equal(baseline.renderInline(quoted), expected)
  for (const attrsFirst of [true, false]) {
    const make = (opts, filters) => attrsFirst
      ? mdit().use(attrs, filters).use(image, opts)
      : mdit().use(image, opts).use(attrs, filters)
    const parser = make(options)
    const env = {}
    const tokens = parser.parse(quoted, env)
    const [img, text] = tokens[1].children
    assert.equal(img.attrGet('title'), 'a}b')
    assert.equal(text.content, tail)
    assert.equal(parser.renderer.render(tokens, parser.options, env), '<p>' + expected + '</p>\n')
    assert.equal(parser.renderInline(quoted), expected)
    assert.equal(parser.render('次', env), '<p>次</p>\n')
    assert.equal(parser.render(quoted, env), baseline.render(quoted))

    const filtered = make(options, { allowedAttributes: ['class', 'title'], allowedAttributeValues: ['keep'] })
    assert.equal(filtered.renderInline('![図](x.jpg){.keep #keep title=drop} 次'),
      '<img src="x.jpg" alt="図" class="keep"> 次')
    const defaults = make({ ...options, lazyLoad: true, asyncDecode: true })
    for (const group of ['loading=eager decoding=sync', 'loading="" decoding=""', 'LOADING=eager Decoding=sync']) {
      const src = '![図](x.jpg){' + group + '}'
      assert.equal(defaults.render(src), baseline.render(src))
    }
    assert.equal(defaults.renderInline('![図](x.jpg){loading=eager}'),
      '<img src="x.jpg" alt="図" loading="eager" decoding="async">')
    assert.equal(defaults.renderInline('![図](x.jpg){decoding=sync}'),
      '<img src="x.jpg" alt="図" decoding="sync" loading="lazy">')
    assert.equal(defaults.renderInline('![図](x.jpg){.pic}'),
      '<img src="x.jpg" alt="図" class="pic" decoding="async" loading="lazy">')
  }

  // Test the real local sizing path with all registration orders.
  for (const order of ['afi', 'aif', 'fai', 'fia', 'iaf', 'ifa']) {
    const parser = mdit()
    for (const key of order) {
      if (key === 'a') parser.use(attrs)
      if (key === 'f') parser.use(figure, { imageOnlyParagraphWithoutCaption: true })
      if (key === 'i') parser.use(image, {
        mdPath: fileURLToPath(new URL('.', import.meta.url)),
        disableRemoteSize: true, lazyLoad: true, asyncDecode: true, resize: true,
      })
    }
    const src = '![**図**](cat.jpg "resize:50%"){#photo .pic loading=eager decoding=sync data-x=1}\n{#panel .wide}'
    const tokens = parser.parse(src, {})
    const wrapper = tokens.find(t => t.type === 'figure_open')
    const img = tokens.find(t => t.type === 'inline').children.find(t => t.type === 'image')
    assert.equal(wrapper.attrGet('id'), 'panel')
    assert.equal(wrapper.attrGet('class'), 'f-img wide')
    assert.equal(img.attrGet('id'), 'photo')
    assert.equal(img.attrGet('class'), 'pic')
    assert.equal(img.attrGet('title'), null)
    const html = '<figure class="f-img wide" id="panel">\n'
      + '<img src="cat.jpg" alt="図" id="photo" class="pic" loading="eager" decoding="sync" data-x="1" width="200" height="150" data-img-resize="50%">\n'
      + '</figure>\n'
    assert.equal(parser.renderer.render(tokens, parser.options, {}), html, order)
    assert.equal(parser.render(src), html, order)
  }
}
console.log('Image attrs integration passed')
