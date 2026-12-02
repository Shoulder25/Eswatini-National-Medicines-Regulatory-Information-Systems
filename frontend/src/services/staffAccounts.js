class StaffAccountsApiError extends Error {
  constructor(message, status, requestId) {
    super(message);
    this.name = 'StaffAccountsApiError';
    this.status = status;
    this.requestId = requestId;
  }
}

async function request(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`/api/v1/staff-accounts${path}`, {
      method,
      credentials: 'include',
      cache: 'no-store',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new StaffAccountsApiError('Could not reach eNMRIS. Check that the API is running and try again.', 0);
  }

  let payload;
  try {
    payload = await response.json();
  } catch {
    throw new StaffAccountsApiError('The server returned an unexpected response.', response.status);
  }

  if (!response.ok) {
    throw new StaffAccountsApiError(
      payload?.error?.message || 'The request could not be completed.',
      response.status,
      payload?.requestId,
    );
  }
  return payload?.data;
}

export function getStaffAccounts() {
  return request('/');
}

export function createStaffAccount({ name, email, roleCode, onboardingMethod, temporaryPassword }) {
  return request('/', { method: 'POST', body: { name, email, roleCode, onboardingMethod, temporaryPassword } });
}

export function updateStaffAccount(id, changes) {
  return request(`/${encodeURIComponent(id)}`, { method: 'PATCH', body: changes });
}

export function deleteStaffAccount(id, credentials) {
  return request(`/${encodeURIComponent(id)}`, { method: 'DELETE', body: credentials });
}

export function resetStaffCredentials(id) {
  return request(`/${encodeURIComponent(id)}/reset-credentials`, { method: 'POST', body: {} });
}

export function issueTemporaryPassword(id) {
  return request(`/${encodeURIComponent(id)}/temporary-password`, { method: 'POST', body: {} });
}

export function inspectStaffSetupToken(token) {
  return request('/setup/inspect', { method: 'POST', body: { token } });
}

export function completeStaffSetup({ token, password, totpCode }) {
  return request('/setup/complete', { method: 'POST', body: { token, password, totpCode } });
}
