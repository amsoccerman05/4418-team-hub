/* This is a token-only test landing. Only the operator can start a signup. */
(() => {
  const api = 'https://tuxwavmjvjfhmaddchtr.supabase.co/functions/v1/team-meals';
  const match = /^#(verify|manage)=(m1_[a-f0-9]{64})$/.exec(location.hash);
  const status = document.querySelector('#status');
  const button = document.querySelector('#action');
  if (!match || !status || !button) return;
  const [, purpose, token] = match;
  history.replaceState(null, '', location.pathname);
  let next = purpose === 'verify' ? 'verify' : 'inspect';
  let version;
  button.textContent = purpose === 'verify' ? 'Confirm test signup' : 'View test signup';
  button.hidden = false;
  button.addEventListener('click', async () => {
    button.disabled = true;
    status.textContent = 'Checking the private test signup…';
    try {
      const result = await fetch(api, {method:'POST',credentials:'omit',cache:'no-store',redirect:'error',
        headers:{'Content-Type':'application/json'},body:JSON.stringify({operation:next,token,...(next==='cancel'?{version}:{})})});
      if (!result.ok) throw new Error();
      const value = await result.json();
      if (next === 'verify') {
        status.textContent = 'Test signup confirmed. Check your inbox for the receipt.';
        button.hidden = true;
      } else if (next === 'inspect') {
        if (!Number.isInteger(value.version)) throw new Error();
        version = value.version;
        status.textContent = 'Test signup found. You can cancel it here.';
        next = 'cancel';
        button.textContent = 'Cancel test signup';
      } else {
        status.textContent = 'Test signup cancelled.';
        button.hidden = true;
      }
    } catch {
      status.textContent = 'The test link could not be used. It may have expired. No real lunch spot was changed.';
    } finally {
      button.disabled = false;
    }
  });
})();
