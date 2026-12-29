export function errorMessage(error, online = globalThis.navigator?.onLine) {
  const message = error?.message || 'Something went wrong. Please try again.'
  if (!/failed to fetch|fetch failed|networkerror|network request failed|load failed|internet connection appears to be offline/i.test(message)) {
    return message
  }
  return online === false
    ? 'No internet connection. Reconnect and try again.'
    : 'Cannot reach AgriSmart. Check your internet connection and try again.'
}
