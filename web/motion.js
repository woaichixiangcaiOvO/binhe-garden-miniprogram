// Wait for the page adapter to restore focus after a field update.
document.addEventListener('input', event => {
  if (event.isComposing || !event.target.matches('textarea, input:not([type=checkbox])')) return
  const field = event.target
  requestAnimationFrame(() => {
    const current = document.activeElement
    if (current !== field && (!field.dataset.nativeId || current?.dataset.nativeId !== field.dataset.nativeId)) return
    if (!current?.animate || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    current.getAnimations().find(animation => animation.id === 'typing')?.cancel()
    current.animate(
      [{ outlineColor: '#42a77d' }, { outlineColor: '#087052' }],
      { id: 'typing', duration: 280, easing: 'ease-out' }
    )
  })
})
