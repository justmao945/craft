import assert from 'node:assert/strict'
import test from 'node:test'
import { compileAppIcon } from './appIcon.ts'

const wrap = (svg: string, background = '#123ABC'): Record<string, string> => ({
  'app.json': JSON.stringify({ icon: { source: 'icon.svg', background } }),
  'icon.svg': svg,
})

test('old projects without an icon declaration keep the fallback', () => {
  assert.deepEqual(compileAppIcon({}), { diagnostics: [] })
  assert.deepEqual(compileAppIcon({ 'app.json': JSON.stringify({ entry: 'main.tsx' }) }), { diagnostics: [] })
})

test('compiles static shapes into canonical web and native vector data', () => {
  const result = compileAppIcon(wrap(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108" fill="#fff">
    <g fill-opacity=".8" stroke-linecap="round"><rect x="20" y="20" width="68" height="68" rx="12"/></g>
    <circle cx="54" cy="54" r="12" fill="#123" fill-rule="evenodd"/>
    <path d="M20 80 L40 60 L54 74 L88 40" fill="none" stroke="#fff" stroke-width="7"/>
  </svg>`))
  assert.deepEqual(result.diagnostics, [])
  assert.equal(result.icon?.background, '#123ABC')
  assert.equal(result.icon?.paths.length, 3)
  assert.equal(result.icon?.paths[0].fill, '#FFFFFF')
  assert.equal(result.icon?.paths[0].fillOpacity, 0.8)
  assert.equal(result.icon?.paths[0].lineCap, 'round')
  assert.match(result.icon?.paths[0].data ?? '', /A12 12/)
  assert.equal(result.icon?.paths[1].fill, '#112233')
  assert.equal(result.icon?.paths[1].fillRule, 'evenodd')
  assert.ok(result.icon?.svg.startsWith('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 108 108"><path '))
  assert.ok(!result.icon?.svg.includes('<g'))
})

test('uses the host accent when background is omitted', () => {
  const files = wrap('<svg viewBox="0 0 108 108"><circle cx="54" cy="54" r="30"/></svg>')
  files['app.json'] = JSON.stringify({ icon: { source: 'icon.svg' } })
  assert.equal(compileAppIcon(files).icon?.background, '#7165E3')
})

test('rejects active, external and unsupported SVG content', () => {
  const invalid = [
    '<svg viewBox="0 0 108 108" onload="alert(1)"><path d="M0 0L1 1"/></svg>',
    '<svg viewBox="0 0 108 108"><script>alert(1)</script></svg>',
    '<svg viewBox="0 0 108 108"><image href="https://example.com/x.png"/></svg>',
    '<svg viewBox="0 0 108 108"><foreignObject/></svg>',
    '<svg viewBox="0 0 108 108"><animate attributeName="x"/></svg>',
    '<svg viewBox="0 0 108 108"><path d="M0 0L1 1" style="fill:red"/></svg>',
    '<svg viewBox="0 0 108 108"><path d="M0 0L1 1" fill="url(https://example.com)"/></svg>',
    '<svg viewBox="0 0 108 108"><g transform="scale(2)"><circle cx="10" cy="10" r="5"/></g></svg>',
    '<!DOCTYPE svg><svg viewBox="0 0 108 108"><circle cx="10" cy="10" r="5"/></svg>',
    '<svg viewBox="0 0 108 108"><circle cx="10" cy="10" r="5" fill="&red;"/></svg>',
    '<svg viewBox="0 0 108 108"><path d="M0 0L1 1"/><text>hello</text></svg>',
    '<svg viewBox="0 0 108 108"><path d="M0 0L1 1"/></svg><svg viewBox="0 0 108 108"/>',
  ]
  for (const svg of invalid) {
    assert.ok(compileAppIcon(wrap(svg)).diagnostics.length > 0, svg)
  }
})

test('rejects unsafe manifest paths, missing files and invalid colours', () => {
  for (const source of ['../icon.svg', '/icon.svg', 'assets/../icon.svg', 'icon.png']) {
    const files = wrap('<svg viewBox="0 0 108 108"><circle cx="10" cy="10" r="5"/></svg>')
    files['app.json'] = JSON.stringify({ icon: { source } })
    assert.ok(compileAppIcon(files).diagnostics.length > 0, source)
  }
  const missing = wrap('<svg viewBox="0 0 108 108"><circle cx="10" cy="10" r="5"/></svg>')
  delete missing['icon.svg']
  assert.match(compileAppIcon(missing).diagnostics[0], /not found/)
  assert.ok(compileAppIcon(wrap('<svg viewBox="0 0 108 108"><circle cx="10" cy="10" r="5"/></svg>', '#11223344')).diagnostics.length > 0)
})

test('rejects malformed paths before they reach Android', () => {
  for (const data of ['M0', 'M0 0L10', 'L0 0', 'M0 0X10 10', 'M0 0A-2 2 0 0 1 10 10', 'M0 0A2 2 0 2 1 10 10']) {
    const result = compileAppIcon(wrap(`<svg viewBox="0 0 108 108"><path d="${data}"/></svg>`))
    assert.ok(result.diagnostics.length > 0, data)
  }
})

test('rejects malformed manifests with a build diagnostic', () => {
  assert.deepEqual(compileAppIcon({ 'app.json': '{' }).diagnostics, ['app.json: invalid manifest or icon declaration'])
  assert.ok(compileAppIcon({ 'app.json': JSON.stringify({ icon: { source: 42 } }) }).diagnostics.length > 0)
})
