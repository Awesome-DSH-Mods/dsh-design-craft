import { test } from 'node:test'
import assert from 'node:assert/strict'
import path from 'node:path'
import { parseOptions, widthList, intOption, UsageError } from '../../scripts/lib/cli.mjs'
import {
  slugify, labelFromInput, sanitizeFilename, sniffContent, isInside, safeJoin,
  toNavigableUrl, basenameNoExt,
} from '../../scripts/lib/files.mjs'
import { TINY_PNG } from '../helpers.mjs'

test('parseOptions handles flags, values, repeats, equals, and positionals', () => {
  const { options, positionals } = parseOptions(
    ['input', '--full', '--out', 'dir', '--widths=1440,390', '--widths', '768', '--no-sandbox', 'tail'],
    { flags: ['full', 'no-sandbox'], values: ['out', 'widths'], multi: ['widths'] },
  )
  assert.equal(options.full, true)
  assert.equal(options.noSandbox, true)
  assert.equal(options.out, 'dir')
  assert.deepEqual(options.widths, ['1440,390', '768'])
  assert.deepEqual(positionals, ['input', 'tail'])
})

test('parseOptions rejects unknown options, missing values, and flag values', () => {
  assert.throws(() => parseOptions(['--wat'], {}), UsageError)
  assert.throws(() => parseOptions(['--out'], { values: ['out'] }), UsageError)
  assert.throws(() => parseOptions(['--full=yes'], { flags: ['full'] }), UsageError)
})

test('widthList validates ranges, duplicates, and count', () => {
  assert.deepEqual(widthList(undefined), [1440, 390])
  assert.deepEqual(widthList('1440,390,1440'), [1440, 390])
  assert.throws(() => widthList('100'), UsageError)
  assert.throws(() => widthList('1440,390,768,1024,1280,1920,2560'), UsageError)
  assert.throws(() => widthList('abc'), UsageError)
  assert.deepEqual(widthList('1440, 768'), [1440, 768])
})

test('intOption bounds and types', () => {
  assert.equal(intOption(undefined, 'x', { fallback: 5, min: 1, max: 10 }), 5)
  assert.equal(intOption('7', 'x', { fallback: 5, min: 1, max: 10 }), 7)
  assert.throws(() => intOption('11', 'x', { fallback: 5, min: 1, max: 10 }), UsageError)
  assert.throws(() => intOption('1.5', 'x', { fallback: 5, min: 1, max: 10 }), UsageError)
  assert.equal(intOption('1.5', 'x', { fallback: 1, min: 1, max: 10, integer: false }), 1.5)
})

test('slugify and labels are safe and readable', () => {
  assert.equal(slugify('https://Example.COM/Some Page!'), 'example-com-some-page')
  assert.equal(slugify('Hello World'), 'hello-world')
  assert.equal(slugify('***'), 'site')
  assert.equal(labelFromInput('https://example.com/pricing.html'), 'example-com-pricing')
  assert.equal(labelFromInput('https://example.com/'), 'example-com')
  assert.equal(labelFromInput('/tmp/my file.html'), 'my-file')
  const unicode = slugify('Café 東京')
  assert.match(unicode, /^[a-z0-9-]+$/)
  assert.ok(unicode.length > 0)
})

test('sanitizeFilename removes paths, unsafe characters, and Windows reserved names', () => {
  assert.equal(sanitizeFilename('../../etc/passwd'), 'etc-passwd')
  assert.equal(sanitizeFilename('a:b*c?.png'), 'a-b-c-.png')
  assert.equal(sanitizeFilename('CON'), '_CON')
  assert.equal(sanitizeFilename('  .hidden. '), 'hidden')
  assert.equal(sanitizeFilename('', 'fallback'), 'fallback')
  const long = sanitizeFilename(`${'x'.repeat(200)}.png`)
  assert.ok(long.length <= 80)
  assert.ok(long.endsWith('.png'))
})

test('sniffContent identifies image and font bytes by magic number', () => {
  assert.deepEqual(sniffContent(TINY_PNG), { kind: 'image', mime: 'image/png', ext: '.png' })
  assert.deepEqual(sniffContent(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"></svg>')), { kind: 'image', mime: 'image/svg+xml', ext: '.svg' })
  assert.deepEqual(sniffContent(Buffer.from('wOF2' + '00000000', 'latin1')), { kind: 'font', mime: 'font/woff2', ext: '.woff2' })
  assert.deepEqual(sniffContent(Buffer.from('-----BEGIN'), 'latin1'), null)
  assert.deepEqual(sniffContent(Buffer.from('<html>404</html>')), null)
})

test('path containment guards output locations', () => {
  assert.equal(isInside('/tmp/root', '/tmp/root/a/b'), true)
  assert.equal(isInside('/tmp/root', '/tmp/root'), false)
  assert.equal(isInside('/tmp/root', '/tmp/root', { allowEqual: true }), true)
  assert.equal(isInside('/tmp/root', '/tmp/root-two/a'), false)
  assert.equal(isInside('/tmp/root', '/tmp/root/../evil'), false)
  assert.equal(safeJoin('/tmp/root', 'a/b.png'), path.resolve('/tmp/root', 'a/b.png'))
  assert.throws(() => safeJoin('/tmp/root', '../outside'), /outside/)
  assert.throws(() => safeJoin('/tmp/root', '/etc/passwd'), /outside/)
})

test('toNavigableUrl handles local paths with spaces and rejects other schemes', () => {
  const file = toNavigableUrl('/tmp/a b/c.html')
  assert.match(file, /^file:\/\/.*a%20b\/c\.html$/)
  assert.equal(toNavigableUrl('https://example.com/x'), 'https://example.com/x')
  assert.throws(() => toNavigableUrl('javascript:alert(1)'), /Unsupported URL scheme/)
  assert.equal(basenameNoExt('report.tar.gz'), 'report.tar')
})
