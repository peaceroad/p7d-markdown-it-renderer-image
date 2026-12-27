# markdown-it-renderer-image - Workflow Notes

## index.js (markdown-it plugin, Node)
1. Initialize options (resolveSrc on by default, remote sizing on by default, cache, suppressErrors, outputUrlMode, urlImageBase, optional `conditionalResize`).
2. Prepare extension regex (query/hash ignored).
3. Use `md.core.ruler.after('replacements')` to walk inline tokens and process each `image` token (no renderer override).
   - Read `srcRaw`/`title`; split base + query/hash.
   - If `resolveSrc` and frontmatter (or `urlImageBase` option) exist: normalize frontmatter aliases (`page.url` / `images.baseUrl` / `images.stripLocalPrefix` / `local.markdownDir` / `images.scale`, plus legacy flat keys), strip `lid`, build image base (`images.dirUrl` or absolute `urlimage` > `urlimagebase` + url path > `url`), normalize; keep query/hash.
   - Node frontmatter precedence: `env.frontmatter` first; otherwise use `md.frontmatter` / `md.meta` only when the current source starts with YAML frontmatter. Do not rely on `md.env.frontmatter`.
   - Apply `outputUrlMode` to final URL.
   - Set final `src`/`alt`/`title`. Normalize a title resize hint once and reuse it for sizing and metadata. Emit effective resize metadata in `resizeDataAttr` (default `data-img-resize`); emit `${resizeDataAttr}-origin` only for `imagescale`-derived values. Title is removed only when `autoHideResizeTitle` + `resize` + resize-pattern match. Emit `data-img-scale-suffix` when filename scale suffix metadata is available. Add optional `decoding`/`loading` only when absent (case-insensitive, including empty author values). These defaults and suffix metadata are independent of the sizing extension allowlist.
   - If extension allowed: resolve path (remote vs local via mdPath, which can be a file path or a directory), warn once when mdPath missing, skip remote if `disableRemoteSize`. Runtime `env.mdPath` resolution and per-render sizing state are lazy and are not created for unsupported extensions or skipped remote/external sources.
   - Load raster dimensions synchronously via `image-dimensions` (local) or `sync-fetch` + `image-dimensions` (remote), with a bounded dedicated root-tag parser for `.svg`. Parse the first 64 KiB before retrying with more data. Local and SVG header reads are capped at 512 KiB. Check `remoteMaxBytes` against both the reported length and the downloaded buffer before parsing. Validate positive integer dimensions before use.
   - Cache intrinsic dimensions and failed loads (`null`) per render. Apply each token's resize policy separately, even on cache hits. `cacheMax: 0` disables caching. Global sets de-duplicate warnings and errors.
   - Apply `setImgSize` (scaleSuffix, resize via title, `imagescale`, optional `conditionalResize`, noUpscale always on) and set width/height.
4. Frontmatter resolution and base URL are cached per render to avoid recompute.
5. Repeated `.use(...)` calls on the same `md` instance are ignored after the first install to avoid duplicate core-rule execution; use a new `md` instance for different static options.

## script/set-img-attributes.js (browser)
1. Exports `classifyResizeHint`, `createContext`, `applyImageTransforms`, `applyImageTransformsToString`, `startObserver`, and `runInPreview`.
   - Also exports `defaultSharedOptions`, `defaultDomOptions`, `defaultNodeOptions` for shared defaults.
   - `runInPreview({ root, markdownCont, observe, ... })` is a high-level helper for preview usage (create context + apply + optional observer).
   - Default export is a no-op shim returning `Promise.resolve()`; `suppressNoopWarning` silences the browser warning.
2. `createContext(markdownCont, options, root)` parses options and YAML frontmatter (legacy flat keys plus dotted keys and simple nested object forms) and optionally reads `meta[name="markdown-frontmatter"]` when `readMeta: true` (merging `_extensionSettings.rendererImage` unless disabled). Contexts keep only render-effective data; module-fixed helpers/constants are used directly, and observer-only attribute sets are allocated lazily by `startObserver`.
   - Explicit options take precedence over type-checked `rendererImage` settings, then page defaults. On `file:` pages, omitted `suppressErrors` and `enableSizeProbe` default to `'local'` and `false`. Wrongly typed JSON values must preserve these defaults. Pass `readMeta` and callbacks directly.
3. `applyImageTransforms(root, contextOrOptions)`:
   - `root` accepts a document/container, a single `<img>`, or an iterable of `<img>` elements, including detached nodes for direct transforms.
   - Applies path rewriting when `resolveSrc: true`, using image base (`images.dirUrl` or absolute `urlimage` > `urlimagebase` + url path > `url`, with `urlImageBase` option as fallback). Non-absolute `images.dirUrl` / `urlimage` values are ignored with a warning.
   - `lmd` handling: keep existing URL schemes; if `lmd` is an absolute local path, convert to `file:///` with URL-encoded segments and a trailing slash; relative `lmd` stays relative.
   - `previewMode`: `output` | `markdown` | `local`. When not `output`, store final URL in `previewOutputSrcAttr` and cache original `src` in `data-img-src-raw`; when `setDomSrc: true`, reused `<img>` nodes retain helper-owned raw/display state across mode changes while accepting external `src` edits as the new raw value.
   - `setDomSrc: false` leaves `img.src` untouched but still permits probes. `enableSizeProbe: false` skips the separate probe but still permits display URL changes that can trigger browser loads. For metadata-only transforms, set both to `false`.
   - `keepPreviousDimensionsDuringResizeEdit: true` keeps existing width/height while title is in a `pending` resize state (`src` unchanged + size attrs present).
   - `loadSrcStrategy: 'output'` probes the resolved local `lmd` URL when available, otherwise the output URL. `'raw'` and `'display'` select the original and display URLs. Apply the longest matching `loadSrcPrefixMap` prefix, then call `loadSrcResolver` if present. Only in its absence, check `loadSrcMap` by raw then final URL.
   - Optional probe cache across apply runs: `probeCacheMaxEntries` (bounded cache size), `probeCacheTtlMs` (success TTL), `probeNegativeCacheTtlMs` (failed/timeout TTL). A result kind is stored only when its TTL is greater than zero. Success cache is keyed by effective `loadSrc`; failed/timeout cache and in-flight probe requests are keyed by `loadSrc` plus current `sizeProbeTimeoutMs`.
   - Returns a summary object `{ total, processed, pending, sized, failed, timeout, skipped }` and optionally calls `onImageProcessed(img, info)` per image.
   - `onResizeHintEditingStateChange(img, info)` fires on transitions. Invalidate any older probe before invoking the hook. If the hook changes `src`, `title` or the resize data attribute synchronously, skip stale work and leave the edit for the next pass. Hiding a title must not generate a second edit or an `empty` transition.
   - Author-provided `loading` / `decoding` attributes remain author-owned even when present with an empty value. Auto-hidden resize state remains active across repeated transforms when `resizeDataAttr` is disabled. A helper-written `imagescale` value must follow changes to the current frontmatter without becoming a title hint.
   - Uses `awaitSizeProbes` and `sizeProbeTimeoutMs` to control async sizing. Only the latest transform per `<img>` may commit a probe result. Discard superseded results as `skipped` without updating dimensions, resize state or `onImageProcessed`. Keep in-flight loads available to other images.
4. `applyImageTransformsToString(html, contextOrOptions)` uses `DOMParser` to transform an HTML string and returns the updated HTML.
5. `startObserver(root, contextOrOptions)` runs a MutationObserver and re-applies transforms; returns `{ disconnect }`.
   - `observeAttributeFilter` customizes which image attributes are observed (default `src/title/alt`).
   - `observeDebounceMs` adds quiet-period debounce in addition to existing rAF batching.
   - When `readMeta` changes observer-related options, observer registration is refreshed to keep attributeFilter behavior consistent. Observer batches discard disconnected stale nodes before invoking the reusable transform API.
   - If a prebuilt context is passed, observer re-creation uses the original option seed (`context.seedOption`) so runtime meta options are not accidentally frozen as explicit overrides. Contexts skipped by `_extensionSettings` must retain the same seed for later meta-driven re-enablement.

## Output Metadata (`data-*`)
- `data-img-resize` stores the effective resize value that contributed to sizing output. It may come from a title resize hint or from frontmatter `imagescale`.
- `data-img-resize-origin` is emitted only when `data-img-resize` came from `imagescale`; title-derived resize metadata omits the origin attribute by default.
- `data-img-scale-suffix` stores canonical filename scale suffix metadata such as `2x`, `300dpi`, or `300ppi`. Keep it separate from resize metadata because suffix scaling can combine with title resize or `imagescale`.
- `conditionalResize` changes final width/height only; it does not emit resize metadata attributes by itself.
- In DOM preview flows, `data-img-src-raw` keeps the original markdown `src` when `previewMode !== 'output'`, while `previewOutputSrcAttr` stores the rewritten output URL for inspection/use by preview integrations.

## Utilities (script/img-util.js)
- Frontmatter parsing, path normalization, resize classification (`classifyResizeHint`), resize/scaleSuffix regexes, image base resolution, and size adjustment (`setImgSize`).
- `conditionalResize` is a shared option-level size policy. It supports `orientation: 'portrait' | 'landscape'`, minimum width/height thresholds, and exactly one of `targetWidth` or `targetHeight`.
- Frontmatter alias normalization accepts dotted keys first, nested object keys second, and legacy flat keys third; conflicts warn and invalid non-absolute `images.dirUrl` / `urlimage` values are ignored. Relative or empty `urlimage` values are not treated as subdirectory hints.
- Frontmatter normalization removes only a leading `./` (not arbitrary single-character prefixes).
- Relative-path normalization preserves URL authorities and protocol-relative `//`, and clamps parent traversal at an absolute root.
- URL path extraction treats only `.html`, `.htm`, `.xhtml` as file names; other dotted segments are kept as directories.
- Shared URL helpers (scheme checks, basename, extension regex, `applyOutputUrlMode`) are centralized here and used by both Node and DOM.
- `safeDecodeUri` avoids decoding `%2F/%5C` to keep path segmentation stable while still handling non-ASCII filenames.
- URL/scheme helper regexes are module-level constants to avoid per-call re-allocation on hot paths.
- Utility helpers treat non-string inputs as empty values to avoid runtime TypeErrors.

## SVG dimensions (`script/svg-dimensions.js`)
- Parse only the root `<svg>` start tag from at most 512 KiB of UTF-8 or BOM-marked UTF-16 data; skip XML declarations, comments, and DOCTYPE text without resolving entities or external resources.
- Prefer positive absolute `width` and `height`; use `viewBox` to derive a missing dimension or supply both dimensions when explicit lengths are relative or omitted.
- Convert unitless values plus `px`, `in`, `cm`, `mm`, `Q`, `pt`, and `pc` to CSS pixels, then validate rounded positive safe integers. Unsupported/invalid lengths and SVG without a usable `viewBox` produce no dimensions.

## Testing
- Run `npm test` for Node rendering, attrs, YAML frontmatter and image dimensions. Use the loopback server in `test/test.js` for remote sizing with and without `content-length`. `test/attrs.js` uses local images and checks both attrs packages with the figure plugin.
- If an `image-dimensions` upgrade breaks a synthetic header in `test/test-image-dimensions.js`, compare with an encoded image before changing the expected dimensions. For WebP, check little-endian RIFF size (`byteLength - 8`) and VP8X payload size (`10`).
- Run `npm run test:script` separately. It uses DOM and image mocks in Node. Verify browser loading and layout in the target preview when those behaviors matter.
- markdown-it 15 coverage includes formatted/code/entity alt text, escaped reference-image alt text and label metadata, built-in presets, both figure-plugin installation orders, and frontmatter-adjacent renderer whitespace.

## Change checklist
- Options/API changes: update `script/default-options.js`, Node options, DOM `createContext` / `_extensionSettings.rendererImage` ingestion, README, AGENTS.md, and direct + meta-derived tests together. Removed options should fail fast at every public ingress path.
- URL/frontmatter changes: test dotted, nested, and legacy aliases; invalid relative `images.dirUrl` / `urlimage`; `lid`; `lmd`; query/hash preservation; protocol-relative URLs; file URLs; non-ASCII names; and encoded `%2F` / `%5C` paths.
  - In both runtimes, distinguish `./images/` from `../images/`. With the default extension list, probe `a.jpg?src=b.bmp` and skip `a.bmp?src=b.jpg` and `a.bmp#b.jpg`.
- Sizing changes: test local files, disabled remote sizing, protocol-relative remote fallback, `remoteMaxBytes`, SVG explicit dimensions/units/`viewBox`/delayed root/malformed or entity-based input, bounded reads for a large SVG with an early root tag, `scaleSuffix`, title `resize`, `imagescale`, `conditionalResize`, and no-upscale clamping.
- DOM observer/probe changes: test `readMeta` filter refresh, prebuilt contexts, `observeDebounceMs`, MutationObserver absence, `setDomSrc: false`, `previewMode` variants, probe cache TTLs, and `keepPreviousDimensionsDuringResizeEdit`.
  - Reuse one `<img>` across `imagescale` changes (`50%` → `25%` → unset). Check dimensions, value and origin at each step. Separately repeat an auto-hidden title transform three times with `resizeDataAttr: ''`.
  - Complete overlapping probes in reverse order. Mix raw options and prebuilt contexts. Before the next observer batch, change only `src`, only `title`, or only the configured resize attribute with the title hidden. Also skip sizing on a later pass. Confirm only the latest request updates each image and a sibling still receives its shared load.
- Metadata changes: keep `data-img-resize`, `${resizeDataAttr}-origin`, `data-img-scale-suffix`, `data-img-src-raw`, and `previewOutputSrcAttr` semantics synchronized between Node, DOM, README, and tests.
- Generated preview bundle: when files under `script/` change, run `node example/build-preview-bundle.mjs` and include the regenerated `example/preview-bundle.js` if the example bundle is meant to stay current.
- markdown-it development dependency changes: review the upstream migration notes for removed deep imports and browser artifact moves, then smoke-test the example's browser bundle path in addition to the Node plugin stack.

## Concerns / notes
- VS Code Webview blocks `file://`; pass `lmd` as a Webview URI from the extension (e.g., `asWebviewUri`) instead of a raw path.
- The DOM module imports `./img-util.js`; ensure the base URL is compatible or bundle it for Webview use.
- Remote sizing in `index.js` uses synchronous fetch; if enabled in an extension host, it can block UI. Prefer `disableRemoteSize: true` in VS Code.
- Treat any future default change for remote sizing as breaking unless corpus-wide output/performance diffs prove otherwise; for untrusted markdown and extension hosts, document `disableRemoteSize: true` as the safe preset.
- Protocol-relative remote sizing now falls back from `https:` to `http:` for measurement, but the emitted `src` is left unchanged.
- `sync-fetch` buffers the response before returning it, so `remoteMaxBytes` limits parsing after download. Round positive `remoteTimeout` values up to integer milliseconds and preserve zero to disable the timeout.
- `outputUrlMode: path-only` assumes same-origin and will drop the domain.
- `previewMode: 'markdown'` keeps the markdown `src` for display; in VS Code Webview, relative paths may not resolve, so use `previewMode: 'output'` there.
- For VS Code resize issues, check the helper bundled in the extension's `markdown.previewScripts`. Rebuilding `example/preview-bundle.js` only updates this repository's example. If the host hides resize titles, its observer should include the configured `resizeDataAttr` as well as `src` and `title`.
- Replay `50%` → `25%` → `75%` → `40%` on one image and include an incomplete `resize:` edit. Compare the last `onImageProcessed` result with `status: 'sized'`, resize metadata, DOM attributes and displayed size after the preview settles. Two valid values must update dimensions without an editing-state transition. Remove the visible title or the hidden title’s resize attribute, then check that sizing returns to the fallback policy. Check extension timers that restore previous dimensions and CSS (`height: auto`, `max-width: 100%`) separately.
