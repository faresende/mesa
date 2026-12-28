// Shows notifications, and opens the item when one is tapped. It stores nothing and never touches the page's requests.
addEventListener('install', () => skipWaiting())
addEventListener('activate', e => e.waitUntil(clients.claim()))
addEventListener('push', e => {
  const { title = 'Mesa', body = 'Something needs you.', path = 'home', badge } = e.data?.json() ?? {}
  e.waitUntil(Promise.all([
    registration.showNotification(title, { body, icon: '/icon-192.png', data: { path } }),
    badge === undefined ? null : navigator.setAppBadge?.(badge).catch(() => {}),
  ]))
})
addEventListener('notificationclick', e => {
  e.notification.close()
  const { path } = e.notification.data
  e.waitUntil(clients.matchAll({ type: 'window' }).then(async ([open]) => {
    if (!open) return clients.openWindow('/#' + path)
    open.postMessage({ path })
    return open.focus()
  }))
})
