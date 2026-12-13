// Dry run of the link checks against a saved raw email source (.eml or the
// pasted source from an ESP test send). Nothing is written to Supabase and the
// Anthropic API is not called.
//
// Usage (from the repo root):
//   ANTHROPIC_API_KEY=unused npx tsx scripts/qa-link-check.ts path/to/email.txt
import * as fs from 'node:fs'
import {
  checkEmailLinks,
  buildLinkIssues,
  decodeQP,
  extractCtasFromHtml,
  extractUrlsFromText,
  findEmptyHrefs,
  findUnlinkedMenuItems,
} from '../lib/qaEngine'

function mimePart(raw: string, boundary: string, type: string): string {
  for (const part of raw.split('--' + boundary)) {
    const split = part.search(/\r?\n\r?\n/)
    if (split === -1) continue
    const head = part.substring(0, split).toLowerCase()
    if (head.includes('content-type: ' + type)) return part.substring(split).trim()
  }
  return ''
}

async function main() {
  const file = process.argv[2]
  if (!file) {
    console.error('Usage: npx tsx scripts/qa-link-check.ts path/to/email.txt')
    process.exit(1)
  }

  const raw = fs.readFileSync(file, 'utf8')
  const boundary = raw.match(/boundary="?([^"\r\n;]+)"?/i)?.[1]
  const html = decodeQP(boundary ? mimePart(raw, boundary, 'text/html') : raw)
  const plain = decodeQP(boundary ? mimePart(raw, boundary, 'text/plain') : '')

  const rawCtas = extractCtasFromHtml(html)
  const plainUrls = extractUrlsFromText(plain)
  console.log(`HTML links: ${rawCtas.length}   plain-text URLs: ${plainUrls.length}\n`)

  const { ctas, report } = await checkEmailLinks(rawCtas, plainUrls)
  const issues = buildLinkIssues(report, {
    unlinkedMenuItems: findUnlinkedMenuItems(html),
    emptyHrefs: findEmptyHrefs(html),
  })

  console.log('Links & tracking findings:')
  for (const i of issues) console.log(`  [${i.severity.toUpperCase()}] ${i.text}`)
  if (issues.length === 0) console.log('  (nothing to report)')

  console.log('\nPer-link results:')
  for (const c of ctas) {
    const status = c.status ?? '-'
    const problem = c.linkProblem ? `  <-- ${c.linkProblem}` : ''
    console.log(`  ${String(status).padEnd(4)} ${c.label.substring(0, 28).padEnd(28)} ${c.url.substring(0, 90)}${problem}`)
  }
}

main()
