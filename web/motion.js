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
    heart.animate([{scale: .65}, {scale: 1.48, offset: .42}, {scale: .94}, {scale: 1}], {duration: 280})
    const count = button.querySelector('.like-count')
    count?.animate([{translate:'0 75%',opacity:0},{translate:'0 -8%',opacity:1},{translate:'0 0'}], {duration:230,easing:'ease-out'})
    for (let i = 0; i < 8; i++) {
      const dot = document.createElement('i')
      dot.className = 'like-spark'
      dot.setAttribute('aria-hidden','true')
      dot.style.background = ['#ff2d55','#ff9f0a','#ec65a8','#168bff'][i%4]
      heart.append(dot)
      const angle = i * Math.PI / 4
      const radius = i%2 ? 23 : 32
      const end = 'translate(' + Math.cos(angle)*radius + 'px,' + Math.sin(angle)*radius + 'px)'
      const spark = dot.animate([{transform:'scale(.5)',opacity:0},{opacity:1,offset:.17},
        {transform:end+' scale(.25)',opacity:0}], {duration:350,delay:25,easing:'ease-out',fill:'both'})
      spark.onfinish = spark.oncancel = () => dot.remove()
    }
  }
  async function success(button) {
    if (!button || reduced.matches) return
    await wait(180)
    if (!button.isConnected) return
    button.classList.add('submit-done')
    const tick=document.createElement('span')
    tick.className='tick-mark'
    tick.setAttribute('aria-hidden','true')
    button.append(tick)
    const animation=tick.getAnimations()[0]
    if(animation) await Promise.race([animation.finished.catch(()=>{}),wait(1200)])
    else await wait(240)
    tick.remove()
    button.classList.remove('submit-done')
  }
  return {burst,success}
})()

// Mobile forms share one inline alert, even when a credential pair is invalid.
function fieldAlert(root, controls, message, animate=true) {
  const fields=controls.filter(Boolean)
  if(!fields.length)return false
  const last=fields.at(-1)
  const alert=document.createElement('div')
  alert.id='mobile-field-error'
  alert.className='mobile-field-error'
  alert.setAttribute('role','alert')
  alert.textContent=message
  const target=el=>el.closest('.native-picker') || el
  for(const el of fields){
    el.setAttribute('aria-invalid','true')
    el.setAttribute('aria-errormessage',alert.id)
    const box=target(el)
    box.classList.add('field-error-ring')
    if(animate&&!matchMedia('(prefers-reduced-motion: reduce)').matches)
      box.animate([0,-5,5,-3,3,0].map(x=>({transform:'translateX('+x+'px)'})),280)
  }
  const anchor=last.closest('.date-pickers,.consent-row') || last.closest('label,.native-picker') || last
  anchor.after(alert)
  if(animate)alert.scrollIntoView({block:'nearest'})
  return true
}
function clearFieldAlert(root){
  root.querySelector('.mobile-field-error')?.remove()
  root.querySelectorAll('.field-error-ring').forEach(el=>el.classList.remove('field-error-ring'))
  root.querySelectorAll('[aria-errormessage="mobile-field-error"]').forEach(el=>{
    el.removeAttribute('aria-invalid')
    el.removeAttribute('aria-errormessage')
  })
}
