// Writes docs/auth-email/*.html, the account mails Supabase sends, in Yuhm's mail look.
//   node scripts/auth-email.mjs
// Supabase fills {{ .ConfirmationURL }} and {{ .NewEmail }}. Writing the files changes
// nothing live: they are pasted into Supabase by hand (DEPLOY.md).
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { yuhmMail } from '../netlify/lib/yuhm-mail.mjs'

const FOLDER = join(dirname(fileURLToPath(import.meta.url)), '../docs/auth-email')
const LINK = 'https://link.invalid/confirm'
const WHY = 'Neighbors moving good food to each other in Austin, Texas.\nyuhm.handprotocol.org, by HAND'

const MAILS = {
  recovery: {
    status: 'Your account', hero: 'Choose a new password', under: 'The link works once, for an hour', preheader: 'One tap to set a new password for your Yuhm account.',
    text: 'Someone asked to reset the password for your Yuhm account. Tap the button and pick a new one.', button: 'Choose a new password',
    es: 'toca el botón para elegir una contraseña nueva para tu cuenta de Yuhm.', not: "Didn't ask for this? Ignore this email and your password stays the same.",
  },
  confirmation: {
    status: 'Welcome', hero: 'Confirm your email', preheader: 'One tap to confirm your email and finish your Yuhm account.',
    text: 'Welcome to Yuhm. Tap the button to confirm this email address and finish setting up your account.', button: 'Confirm my email',
    es: 'toca el botón para confirmar tu correo y terminar de crear tu cuenta de Yuhm.', not: "Didn't sign up for Yuhm? Ignore this email and nothing happens.",
  },
  magic_link: {
    status: 'Sign in', hero: 'Your sign-in link', under: 'It works once, for an hour', preheader: 'One tap to sign in to Yuhm.',
    text: 'Tap the button to sign in to Yuhm. No password needed.', button: 'Sign in to Yuhm',
    es: 'toca el botón para entrar a Yuhm. No necesitas contraseña.', not: "Didn't ask for this? Ignore this email.",
  },
  email_change: {
    status: 'Your account', hero: 'Confirm your new email', preheader: 'One tap to confirm the new email on your Yuhm account.',
    text: 'You asked to change the email on your Yuhm account to {{ .NewEmail }}. Tap the button to confirm it.', button: 'Confirm new email',
    es: 'toca el botón para confirmar el correo nuevo de tu cuenta de Yuhm.', not: "Didn't ask for this? Ignore this email and your account email stays the same.",
  },
  invite: {
    status: 'Invitation', hero: 'You are invited', preheader: 'One tap to accept your invitation to Yuhm.',
    text: "Someone invited you to Yuhm, Austin's neighbor-to-neighbor food network. Tap the button to accept and set up your account.", button: 'Accept the invitation',
    es: 'toca el botón para aceptar la invitación y crear tu cuenta de Yuhm.', not: 'Not expecting this? Ignore this email and nothing happens.',
  },
}

export function authEmails() {
  const subjects = JSON.parse(readFileSync(join(FOLDER, 'subjects.json'), 'utf8'))
  return Object.fromEntries(Object.entries(MAILS).map(([name, m]) => [name, `${yuhmMail({
    subject: subjects[name], status: m.status, hero: m.hero, under: m.under, preheader: m.preheader, paras: [m.text, `En español: ${m.es}`],
    button: { label: m.button, url: LINK }, note: [m.not], why: WHY,
  }).html.replaceAll(LINK, '{{ .ConfirmationURL }}')}\n`]))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const [name, html] of Object.entries(authEmails())) writeFileSync(join(FOLDER, `${name}.html`), html)
}
