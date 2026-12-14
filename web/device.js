/* Classify the device once, independently of desktop window width. */
window.desktopDevice = !(navigator.userAgentData?.mobile ||
  /Android|iPhone|iPad|iPod|Mobile|IEMobile/i.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1))
window.desktopPanel = false
if (location.pathname === '/panel' && window.desktopDevice && parent !== window) {
  try { window.desktopPanel = window.frameElement?.id === 'desk-content' } catch {}
}
window.shellLocation = window.desktopPanel ? parent.location : location
if (window.desktopDevice) {
  document.documentElement.classList.add('computer')
  if (location.pathname === '/' || (location.pathname === '/panel' && !window.desktopPanel)) {
    location.replace('/workbench' + (location.search.includes('experience=') ? '' : location.hash))
  }
} else if (['/workbench','/panel'].includes(location.pathname)) {
  location.replace('/' + location.hash)
}
