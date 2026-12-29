// Applies the saved theme before the interface draws, so it never flashes in the other one. A file
// and not an inline script, which the Content Security Policy does not allow.
try {
  const storedTheme = JSON.parse(localStorage.getItem('agentango.theme') ?? '"dark"');
  document.documentElement.dataset.theme = storedTheme === 'light' ? 'light' : 'dark';
} catch {
  document.documentElement.dataset.theme = 'dark';
}
