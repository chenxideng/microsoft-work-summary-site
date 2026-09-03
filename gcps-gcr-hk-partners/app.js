const page = document.body.dataset.page || 'login';
const statusEl = document.getElementById('statusMsg');
const signedInPanelEl = document.getElementById('signedInPanel');
const signinPanelEl = document.getElementById('signinPanel');
const accountNameEl = document.getElementById('accountName');
const accountEmailEl = document.getElementById('accountEmail');
const entraCompanyEl = document.getElementById('entraCompany');

let msalApp;
let activeAccount = null;
let activeIdToken = '';
const pendingCompanyKey = 'gcps.pendingCompany';

function setStatus(message, isError = false) {
  statusEl.textContent = message;
  statusEl.classList.toggle('error', isError);
}

function setBusy(button, busy, busyLabel) {
  if (!button) return;
  if (busy) {
    button.dataset.label = button.textContent;
    button.textContent = busyLabel;
  } else if (button.dataset.label) {
    button.textContent = button.dataset.label;
    delete button.dataset.label;
  }
  button.disabled = busy;
}

function getClaim(claims, key) {
  return typeof claims?.[key] === 'string' ? claims[key].trim() : '';
}

async function refreshIdToken() {
  if (!msalApp || !activeAccount) return false;
  const tokenResult = await msalApp.acquireTokenSilent({
    account: activeAccount,
    scopes: ['openid', 'profile', 'email'],
    forceRefresh: true
  });
  activeIdToken = tokenResult.idToken;
  return Boolean(activeIdToken);
}

async function fetchJson(url, options, hasRetried = false) {
  const requestOptions = { ...options };
  requestOptions.headers = { ...options?.headers };
  if (activeIdToken && (url === '/api/registration' || url === '/api/register')) {
    requestOptions.headers.Authorization = `Bearer ${activeIdToken}`;
  }
  const response = await fetch(url, requestOptions);
  const payload = await response.json().catch(() => ({}));
  if (response.status === 401 && activeIdToken && !hasRetried && await refreshIdToken()) {
    return fetchJson(url, options, true);
  }
  if (!response.ok) {
    const error = new Error(payload.error || 'Request failed.');
    error.status = response.status;
    throw error;
  }
  return payload;
}

async function redirectIfLocalSessionExists() {
  try {
    await fetchJson('/api/local-session');
    window.location.replace('/home#sales-pitch');
    return true;
  } catch (error) {
    if (error.status !== 401 && error.status !== 403) throw error;
    if (error.status === 403) setStatus(error.message, true);
    return false;
  }
}

async function syncUiForEntraAccount(account) {
  activeAccount = account;
  if (!activeAccount) {
    signinPanelEl?.classList.add('on');
    signedInPanelEl?.classList.remove('on');
    setStatus(page === 'register'
      ? 'Register with your company email or Microsoft Entra ID.'
      : 'Sign in with your company email or Microsoft Entra ID.');
    return;
  }

  const claims = activeAccount.idTokenClaims || {};
  const oid = getClaim(claims, 'oid');
  const email = getClaim(claims, 'preferred_username') || getClaim(claims, 'email') || activeAccount.username;
  const name = activeAccount.name || email;

  if (accountNameEl) accountNameEl.textContent = name;
  if (accountEmailEl) accountEmailEl.textContent = email;
  signinPanelEl?.classList.remove('on');
  signedInPanelEl?.classList.add('on');

  if (!oid) {
    setStatus('Signed in, but the Microsoft account identity is incomplete.', true);
    return;
  }

  try {
    const registration = await fetchJson('/api/registration');
    if (registration.registered) {
      if (registration.registration.status === 'active' || registration.registration.role === 'superadmin') {
        window.location.replace('/home#sales-pitch');
      } else {
        setStatus(registration.registration.status === 'pending'
          ? 'Registration received. Your access is pending administrator approval.'
          : 'Authorization failed. Contact the administrator.', true);
      }
    }
  } catch (error) {
    if (error.status !== 404) throw error;
    if (page === 'login') {
      setStatus('Your Microsoft account needs registration. Opening the company form...');
      window.location.assign('/register');
    } else {
      setStatus('Microsoft account verified. Enter your company name to continue.');
    }
  }
}

async function initializeMsal() {
  if (!window.msal?.PublicClientApplication) {
    throw new Error('Microsoft sign-in library did not load. Please refresh the page.');
  }

  if (await redirectIfLocalSessionExists()) return;

  const authConfig = await fetchJson('/api/auth-config');
  if (!authConfig.clientId || authConfig.clientId === 'your-app-client-id') {
    throw new Error('Microsoft sign-in is not configured.');
  }

  const baseRedirectUri = new URL(authConfig.redirectUri, window.location.origin);
  const redirectUri = new URL(page === 'register' ? '/register' : '/login', baseRedirectUri.origin).toString();
  msalApp = new window.msal.PublicClientApplication({
    auth: {
      clientId: authConfig.clientId,
      authority: `https://login.microsoftonline.com/${authConfig.authorityTenantId || authConfig.tenantId}`,
      redirectUri
    },
    cache: {
      cacheLocation: 'sessionStorage'
    }
  });

  const redirectResult = await msalApp.handleRedirectPromise();
  activeAccount = redirectResult?.account || msalApp.getAllAccounts()[0] || null;
  if (activeAccount) {
    const tokenResult = await msalApp.acquireTokenSilent({
      account: activeAccount,
      scopes: ['openid', 'profile', 'email']
    });
    activeIdToken = tokenResult.idToken;
  }

  await syncUiForEntraAccount(activeAccount);

  const pendingCompany = sessionStorage.getItem(pendingCompanyKey);
  if (page === 'register' && activeAccount && pendingCompany) {
    entraCompanyEl.value = pendingCompany;
    await saveEntraRegistration(pendingCompany);
  }
}

async function signInWithEntra() {
  if (!msalApp) return;
  const button = document.getElementById('btnSignIn');
  try {
    setBusy(button, true, 'Redirecting to Microsoft...');
    setStatus('Redirecting to Microsoft sign in...');
    await msalApp.loginRedirect({
      scopes: ['openid', 'profile', 'email'],
      prompt: 'select_account'
    });
  } catch (error) {
    setStatus(error.message || 'Microsoft sign in failed.', true);
    setBusy(button, false);
  }
}

async function signOutFromEntra() {
  if (!msalApp || !activeAccount) return;
  try {
    await msalApp.logoutRedirect({
      account: activeAccount,
      postLogoutRedirectUri: `${window.location.origin}/${page === 'register' ? 'register' : 'login'}`
    });
  } catch (error) {
    setStatus(error.message || 'Sign out failed.', true);
  }
}

async function saveEntraRegistration(company) {
  setStatus('Saving company registration...');
  const result = await fetchJson('/api/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ company })
  });
  sessionStorage.removeItem(pendingCompanyKey);
  setStatus(result.status === 'pending'
    ? 'Registration submitted. Wait for administrator approval before signing in.'
    : `Registration status: ${result.status}.`, result.status !== 'active');
}

async function submitEntraRegistration(event) {
  event.preventDefault();
  const company = entraCompanyEl.value.trim();
  const button = document.getElementById('btnRegister');
  if (!company) {
    setStatus('Please enter your company name.', true);
    return;
  }

  try {
    setBusy(button, true, activeAccount ? 'Saving...' : 'Opening Microsoft...');
    if (!activeAccount) {
      sessionStorage.setItem(pendingCompanyKey, company);
      await msalApp.loginRedirect({
        scopes: ['openid', 'profile', 'email'],
        prompt: 'select_account'
      });
      return;
    }
    await saveEntraRegistration(company);
  } catch (error) {
    setStatus(error.message || 'Microsoft registration failed.', true);
    setBusy(button, false);
  }
}

async function submitLocalLogin(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.getElementById('btnLocalSignIn');
  try {
    setBusy(button, true, 'Signing in...');
    setStatus('Checking your company email account...');
    await fetchJson('/api/local-login', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form).entries()))
    });
    window.location.replace('/home#sales-pitch');
  } catch (error) {
    setStatus(error.message || 'Sign in failed.', true);
    setBusy(button, false);
  }
}

async function submitLocalRegistration(event) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = document.getElementById('btnLocalRegister');
  const data = Object.fromEntries(new FormData(form).entries());
  if (!data.name || !data.company || !data.email || !data.password) {
    setStatus('Name, company, company email, and password are required.', true);
    return;
  }

  try {
    setBusy(button, true, 'Creating account...');
    setStatus('Creating your company email account...');
    const result = await fetchJson('/api/local-register', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(data)
    });
    form.reset();
    setStatus(result.message || 'Registration submitted. Wait for administrator approval before signing in.');
    button.textContent = 'Submitted';
  } catch (error) {
    setStatus(error.message || 'Registration failed.', true);
    setBusy(button, false);
  }
}

document.getElementById('btnSignIn')?.addEventListener('click', signInWithEntra);
document.getElementById('btnSignOut')?.addEventListener('click', signOutFromEntra);
document.getElementById('localLoginForm')?.addEventListener('submit', submitLocalLogin);
document.getElementById('localRegisterForm')?.addEventListener('submit', submitLocalRegistration);
document.getElementById('entraRegisterForm')?.addEventListener('submit', submitEntraRegistration);

initializeMsal().catch((error) => setStatus(error.message || 'Initialization failed.', true));
