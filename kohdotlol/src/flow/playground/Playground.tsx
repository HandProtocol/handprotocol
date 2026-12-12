/**
 * /playground: the cinematic director. Development only (App.jsx routes it
 * behind import.meta.env.DEV), so none of this reaches the production bundle.
 *
 * One route, two faces: the director (the tool), and with ?frame=1 the preview
 * it embeds in an <iframe> at the simulated viewport's true size.
 */
import Director from './Director'
import { PREVIEW_QUERY } from './model'
import PreviewFrame from './PreviewFrame'

export default function Playground() {
  const frame = new URLSearchParams(window.location.search).get(PREVIEW_QUERY) === '1'
  return frame ? <PreviewFrame /> : <Director />
}
