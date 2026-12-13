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
      [{ outlineColor: '#168bff' }, { outlineColor: '#006edb' }],
      { id: 'typing', duration: 280, easing: 'ease-out' }
    )
  })
})

// Feedback follows confirmed actions, never an optimistic success timer.
const buttonMotion = (() => {
  const reduced = matchMedia('(prefers-reduced-motion: reduce)')
  const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
  function burst(button) {
    if (!button || reduced.matches) return
    const heart = button.querySelector('.post-heart')
    if (!heart) return
    heart.animate([{scale: .65}, {scale: 1.48, offset: .42}, {scale: .94}, {scale: 1}], {duration: 420})
    const count = button.querySelector('.like-count')
    count?.animate([{translate:'0 75%',opacity:0},{translate:'0 -8%',opacity:1},{translate:'0 0'}], {duration:320,easing:'ease-out'})
    for (let i = 0; i < 12; i++) {
      const dot = document.createElement('i')
      dot.className = 'like-spark'
      dot.setAttribute('aria-hidden','true')
      dot.style.background = ['#ff2d55','#ff9f0a','#ec65a8','#168bff'][i%4]
      heart.append(dot)
      const angle = i * Math.PI / 6
      const radius = i%2 ? 23 : 32
      const end = 'translate(' + Math.cos(angle)*radius + 'px,' + Math.sin(angle)*radius + 'px)'
      const spark = dot.animate([{transform:'scale(.5)',opacity:0},{opacity:1,offset:.17},
        {transform:end+' scale(.25)',opacity:0}], {duration:540,delay:65,easing:'ease-out',fill:'both'})
      spark.onfinish = spark.oncancel = () => dot.remove()
    }
  }
  async function success(button) {
    if (!button || reduced.matches) return
    await wait(310)
    if (!button.isConnected) return
    button.classList.add('submit-done')
    await wait(390)
    button.classList.remove('submit-done')
  }
  return {burst,success}
})()
