// Apply saved theme/language before first paint to avoid a flash. A file, not inline, so the CSP allows only 'self' scripts.
try {
  var th = localStorage.getItem('theme')
  if (th === 'dark' || ((!th || th === 'system') && matchMedia('(prefers-color-scheme: dark)').matches))
    document.documentElement.classList.add('dark')
  if (localStorage.getItem('lang') === 'ar') {
    document.documentElement.lang = 'ar'
    document.documentElement.dir = 'rtl'
  }
} catch (e) {}
