// Yuhm's colors for the shared mail layout (mail-layout.mjs, the same file as
// clients/_template/netlify/functions/lib/mail-layout.mjs; a test keeps them equal).
import { lookOf, renderMail } from './mail-layout.mjs'

const LOOK = lookOf({ page: '#fbf6ea', panel: '#2d6b50', panelInk: '#fffdf6', panelSoft: '#f1e7cb', button: '#2d6b50', buttonInk: '#fff8e8', link: '#2d6b50' })
export const APP_URL = 'https://yuhm.handprotocol.org/app/'

export const yuhmMail = (m) => renderMail({ look: LOOK, name: 'Yuhm', ...m })
