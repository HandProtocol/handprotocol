// Turn a resized image URL into the URL of its full-size original, for the site builders
// and image CDNs small businesses use. Each rule is a guess; the downloader tries the
// guesses first and falls back to the URL the page actually served.

const SIZE_PARAMS = new Set(['w', 'h', 'width', 'height', 'resize', 'fit', 'crop', 'quality', 'q', 'auto', 'dpr', 'size', 'ssl', 'strip', 'zoom', 'scale', 'sz'])

const rules = [
  // Wix: static.wixstatic.com/media/<id>~mv2.jpg/v1/fill/w_400,h_300,.../name.jpg
  {
    name: 'wix',
    test: (u) => u.hostname.endsWith('wixstatic.com') && u.pathname.startsWith('/media/'),
    original: (u) => `${u.origin}/media/${u.pathname.split('/')[2]}`,
  },
  // Squarespace: images.squarespace-cdn.com/...?format=500w
  {
    name: 'squarespace',
    test: (u) => /(^|\.)squarespace-cdn\.com$|static\d*\.squarespace\.com$/.test(u.hostname),
    original: (u) => `${u.origin}${u.pathname}?format=original`,
  },
  // Shopify: cdn.shopify.com/.../photo_400x.jpg?v=123&width=400
  {
    name: 'shopify',
    test: (u) => u.hostname === 'cdn.shopify.com' || u.pathname.includes('/cdn/shop/'),
    original: (u) => {
      const path = u.pathname.replace(/_(\d+x\d*|\d*x\d+|pico|icon|thumb|small|compact|medium|large|grande|original|master)(@\dx)?(_crop_\w+)?(\.\w+)$/i, '$4')
      const v = u.searchParams.get('v')
      return `${u.origin}${path}${v ? `?v=${v}` : ''}`
    },
  },
  // WordPress / Jetpack: i0.wp.com/example.com/wp-content/... and -300x200 / -scaled suffixes
  {
    name: 'jetpack',
    test: (u) => /^i\d\.wp\.com$/.test(u.hostname),
    original: (u) => stripWpSize(`https://${u.pathname.slice(1)}`),
  },
  {
    name: 'wordpress',
    test: (u) => u.pathname.includes('/wp-content/uploads/'),
    original: (u) => stripWpSize(`${u.origin}${u.pathname}`),
  },
  // Cloudinary: res.cloudinary.com/<cloud>/image/upload/<transforms>/v123/id.jpg
  {
    name: 'cloudinary',
    test: (u) => u.hostname.endsWith('cloudinary.com') && /\/(image|video)\/(upload|fetch)\//.test(u.pathname),
    original: (u) => {
      const parts = u.pathname.split('/')
      const i = parts.findIndex((p) => p === 'upload' || p === 'fetch')
      const rest = parts.slice(i + 1).filter((p) => !/^([a-z]{1,3}_[^/]+)(,[a-z]{1,3}_[^/]+)*$/.test(p))
      return `${u.origin}${parts.slice(0, i + 1).join('/')}/${rest.join('/')}`
    },
  },
  // Google (Blogger, Google Sites, Photos embeds): ...=w400-h300-c  or  /s400/
  {
    name: 'google',
    test: (u) => /(^|\.)googleusercontent\.com$|(^|\.)bp\.blogspot\.com$|(^|\.)ggpht\.com$/.test(u.hostname),
    original: (u) => {
      if (/=[\w-]+$/.test(u.pathname)) return `${u.origin}${u.pathname.replace(/=[\w-]+$/, '=s0')}`
      return `${u.origin}${u.pathname.replace(/\/(s|w|h)\d+(-[\w-]+)?\//, '/s0/')}`
    },
  },
  // Next.js image optimizer: /_next/image?url=%2Fphotos%2Fa.jpg&w=640&q=75
  {
    name: 'nextjs',
    test: (u) => u.pathname.endsWith('/_next/image') && u.searchParams.has('url'),
    original: (u) => new URL(u.searchParams.get('url'), u.origin).href,
  },
  // Netlify / Vercel image CDNs
  {
    name: 'netlify-image-cdn',
    test: (u) => u.pathname === '/.netlify/images' && u.searchParams.has('url'),
    original: (u) => new URL(u.searchParams.get('url'), u.origin).href,
  },
  {
    name: 'vercel-image',
    test: (u) => u.pathname === '/_vercel/image' && u.searchParams.has('url'),
    original: (u) => new URL(u.searchParams.get('url'), u.origin).href,
  },
  // GoDaddy Websites + Marketing: img1.wsimg.com/isteam/ip/<id>/photo.jpg/:/rs=w:400,h:300
  {
    name: 'godaddy',
    test: (u) => u.hostname.endsWith('wsimg.com') && u.pathname.includes('/:/'),
    original: (u) => `${u.origin}${u.pathname.split('/:/')[0]}`,
  },
]

function stripWpSize(href) {
  return href.replace(/-\d+x\d+(\.\w+)$/, '$1').replace(/-scaled(\.\w+)$/, '$1')
}

function withoutSizeParams(u) {
  const keys = [...u.searchParams.keys()]
  if (!keys.some((k) => SIZE_PARAMS.has(k.toLowerCase()))) return null
  const v = new URL(u.href)
  for (const k of keys) if (SIZE_PARAMS.has(k.toLowerCase())) v.searchParams.delete(k)
  return v.href
}

// Ordered best-first list of URLs worth trying for this image, ending with the URL itself.
export function originalCandidates(href) {
  let u
  try { u = new URL(href) } catch { return [href] }
  if (!/^https?:$/.test(u.protocol)) return []
  const out = []
  for (const r of rules) {
    if (!r.test(u)) continue
    try {
      const o = r.original(u)
      if (o && !out.includes(o)) out.push(o)
    } catch { /* bad guess, skip */ }
  }
  const stripped = withoutSizeParams(u)
  if (stripped && !out.includes(stripped)) out.push(stripped)
  if (!out.includes(u.href)) out.push(u.href)
  return out
}

// A key shared by every size of the same picture, so we download it once.
export function canonicalKey(href) {
  const best = originalCandidates(href)[0] || href
  try {
    const u = new URL(best)
    const keep = u.hostname.endsWith('squarespace-cdn.com') ? '' : u.search
    return `${u.hostname.replace(/^www\./, '')}${decodeURIComponent(u.pathname)}${keep}`.toLowerCase()
  } catch {
    return best
  }
}

export const IMAGE_EXT = /\.(jpe?g|png|webp|gif|avif|heic|heif|bmp|svg|tiff?)(\?|#|$)/i
export function looksLikeImageUrl(href) {
  try {
    const u = new URL(href)
    return IMAGE_EXT.test(u.pathname) || rules.some((r) => !['wordpress'].includes(r.name) && r.test(u))
  } catch {
    return false
  }
}
