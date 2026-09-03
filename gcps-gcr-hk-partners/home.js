const loadingStateEl = document.getElementById('loadingState');
const loadingMessageEl = document.getElementById('loadingMessage');
const homeContentEl = document.getElementById('homeContent');
const accountPanelEl = document.getElementById('accountPanel');
const accountNameEl = document.getElementById('accountName');
const partnerNameEl = document.getElementById('partnerName');

let msalApp;
let activeAccount;
let activeIdToken = '';

function getClaim(claims, key) {
  return typeof claims?.[key] === 'string' ? claims[key].trim() : '';
}

async function fetchJson(url) {
  const headers = activeIdToken && url === '/api/registration'
    ? { Authorization: `Bearer ${activeIdToken}` }
    : undefined;
  const response = await fetch(url, { headers });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload.error || 'Request failed.');
    error.status = response.status;
    throw error;
  }
  return payload;
}

function redirectTo(path) {
  window.location.replace(path);
}

async function initializeHome() {
  if (!window.msal?.PublicClientApplication) {
    throw new Error('Microsoft sign-in library did not load.');
  }

  const authConfig = await fetchJson('/api/auth-config');
  msalApp = new window.msal.PublicClientApplication({
    auth: {
      clientId: authConfig.clientId,
      authority: `https://login.microsoftonline.com/${authConfig.authorityTenantId || authConfig.tenantId}`,
      redirectUri: `${window.location.origin}/login`
    },
    cache: {
      cacheLocation: 'sessionStorage'
    }
  });

  await msalApp.handleRedirectPromise();
  activeAccount = msalApp.getAllAccounts()[0];
  if (!activeAccount) {
    redirectTo('/login');
    return;
  }

  const tokenResult = await msalApp.acquireTokenSilent({
    account: activeAccount,
    scopes: ['openid', 'profile', 'email']
  });
  activeIdToken = tokenResult.idToken;

  const claims = activeAccount.idTokenClaims || {};
  const oid = getClaim(claims, 'oid');
  if (!oid) {
    throw new Error('Your Microsoft account does not contain an oid claim.');
  }

  try {
    const payload = await fetchJson('/api/registration');
    accountNameEl.textContent = activeAccount.name || activeAccount.username;
    partnerNameEl.textContent = payload.registration.partner;
    accountPanelEl.hidden = false;
    homeContentEl.hidden = false;
    loadingStateEl.hidden = true;
  } catch (error) {
    if (error.status === 404) {
      redirectTo('/register');
      return;
    }
    throw error;
  }
}

async function signOut() {
  await msalApp.logoutRedirect({
    account: activeAccount,
    postLogoutRedirectUri: `${window.location.origin}/login`
  }).catch(() => {});
  window.location.replace('/login');
}

document.getElementById('btnSignOut').addEventListener('click', signOut);

initializeHome().catch((error) => {
  loadingMessageEl.textContent = error.message || 'Unable to open the home page.';
});