if (location.protocol === 'file:') {
  document.getElementById('file-help').hidden = false
} else {
  window.setTimeout(() => {
    if (document.getElementById('file-help')) {
      document.getElementById('message').textContent = 'AgriSmart could not start. Refresh the page or restart the portal.'
    }
  }, 12000)
}
