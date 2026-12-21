(function () {
  // A visitor notice for the people who look after the site (HAND): which page opened, once per
  // page per browser session. No cookie, no ID. A browser that asks not to be tracked sends nothing.
  try {
    if (navigator.globalPrivacyControl || navigator.doNotTrack === '1') return;
    var path = location.pathname;
    if (path.charAt(path.length - 1) !== '/') path += '/';
    if (/^\/(?:todo|admin|booking|review)\//.test(path)) return;
    var key = 'hand_visit_' + path;
    try {
      if (sessionStorage.getItem(key)) return;
      sessionStorage.setItem(key, '1');
    } catch {
      // sessionStorage blocked: ping once for this page load
    }
    // plain text and no credentials, so the browser sends it without asking leave first
    fetch('https://handprotocol.org/.netlify/functions/visit', {
      method: 'POST',
      mode: 'cors',
      credentials: 'omit',
      keepalive: true,
      headers: { 'Content-Type': 'text/plain' },
      body: JSON.stringify({ site: 'mystichearts', path: path, title: document.title || '', ref: document.referrer || '' }),
    }).catch(function () {});
  } catch {
    // never let the notice break the page
  }
})();
