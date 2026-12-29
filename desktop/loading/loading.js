// The app opens this page with the problem in the fragment, when the backend cannot start or
// stops: #title=...&message=...&details=...&action=...
const elements = ['title', 'message', 'details', 'retry'].map((id) => document.getElementById(id));
const [title, message, details, retry] = elements;
const showProblem = () => {
  const problem = new URLSearchParams(location.hash.slice(1));
  if (!problem.has('message')) return;
  title.textContent = problem.get('title') || 'Agentango could not start';
  message.textContent = problem.get('message');
  details.textContent = problem.get('details') || '';
  details.hidden = !details.textContent;
  retry.textContent = problem.get('action') || 'Try again';
  title.hidden = message.hidden = retry.hidden = false;
};
window.addEventListener('hashchange', showProblem);
showProblem();
// Going back in history can bring this page back after the interface opened, with no start
// or problem to wait for, or with an old problem. The app opens the interface again if the
// backend answers.
window.addEventListener('pageshow', (event) => {
  const [navigation] = performance.getEntriesByType('navigation');
  const back = event.persisted || navigation?.type === 'back_forward';
  if (back || !location.hash) window.__TAURI_INTERNALS__.invoke('page_shown');
});
retry.addEventListener('click', () => {
  elements.forEach((element) => { element.hidden = true; });
  // Without the fragment, the same problem shows again if it happens again.
  history.replaceState(null, '', location.pathname);
  window.__TAURI_INTERNALS__.invoke('retry');
});
