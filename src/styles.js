// A phone can bring back an old copy of the page and run the new script in it.
// Adds every stylesheet that copy doesn't know, and tries again any that failed to load.
// Chrome gives a failed stylesheet an empty sheet, Safari may give none.
const loaded = link => { try { return link.sheet.cssRules.length > 0 } catch { return false } }
export function addMissingStyles(document, hrefs) {
  const links = [...document.querySelectorAll('link[rel=stylesheet]')]
  const missing = hrefs.filter(href => !links.some(l => l.getAttribute('href') === href && loaded(l)))
  for (const href of missing) document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href }))
  return missing
}
