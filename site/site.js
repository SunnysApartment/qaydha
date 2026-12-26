// "Try it on your own month": the app's safe-to-spend sum. It lives on this page only: nothing is saved or sent.
const money = new Intl.NumberFormat(document.documentElement.lang === 'ar' ? 'ar-EG' : 'en-EG', { style: 'currency', currency: 'EGP', maximumFractionDigits: 0 })
const count = new Intl.NumberFormat(document.documentElement.lang === 'ar' ? 'ar-EG' : 'en-EG')
const form = document.querySelector('.try form')
const out = form.querySelector('output')
const now = new Date()
const days = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate() - now.getDate() + 1

function show() {
  const [have, coming, bills] = ['have', 'coming', 'bills'].map((id) => Math.max(0, Number(form[id].value) || 0))
  const free = have + coming - bills
  out.classList.toggle('short', free < 0)
  out.querySelector('b').textContent = money.format(free < 0 ? Math.ceil(-free) : Math.floor(free / days))
  out.querySelector('span').textContent = free < 0 ? out.dataset.short : out.dataset.ok
}
form.querySelector('.days b').textContent = count.format(days)
form.addEventListener('input', show)
form.addEventListener('submit', (e) => e.preventDefault())
show()
document.querySelector('.try').hidden = false
