import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { alertMail } from '../netlify/functions/food-alert.mjs'
import { authEmails } from '../scripts/auth-email.mjs'

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8')

describe('mail look', () => {
  it('is the same layout file as the client site template', () => {
    expect(read('../netlify/lib/mail-layout.mjs')).toBe(read('../../clients/_template/netlify/functions/lib/mail-layout.mjs'))
  })

  it('the account mails in docs/auth-email are what the script writes, with the Supabase fields in place', () => {
    const mails = authEmails()
    expect(Object.keys(mails).sort()).toEqual(Object.keys(JSON.parse(read('../docs/auth-email/subjects.json'))).sort())
    for (const [name, html] of Object.entries(mails)) {
      expect(read(`../docs/auth-email/${name}.html`)).toBe(html)
      expect(html.match(/href="\{\{ \.ConfirmationURL \}\}"/g)).toHaveLength(1)
      expect(html).toContain('En español:')
      expect(html).not.toContain('link.invalid')
    }
    expect(mails.email_change).toContain('{{ .NewEmail }}')
  })

  it('a food alert says what, where and until when in Austin time, with a way in, in both parts', () => {
    const mail = alertMail({ title: 'Tacos <b>', message: 'Twenty plates\nby the swings', neighborhood: 'Dove Springs', expires_at: '2026-12-15T23:40:00Z' })
    expect(mail.subject).toBe('FOOD IS HERE · Dove Springs')
    for (const part of [mail.html, mail.text]) {
      expect(part).toContain('On the map until Tue, Dec 15, 5:40 PM')
      expect(part).toContain('https://yuhm.handprotocol.org/app/')
    }
    expect(mail.html).not.toContain('<b>')
    expect(alertMail({ title: 'x', message: 'y', neighborhood: 'z', expires_at: 'nope' }).text).not.toContain('until')
  })
})
