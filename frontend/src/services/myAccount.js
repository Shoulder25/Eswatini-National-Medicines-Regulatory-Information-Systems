class MyAccountApiError extends Error {
  constructor(message, status, requestId) {
    super(message);
    this.name = 'MyAccountApiError';
    this.status = status;
    this.requestId = requestId;
  }
}

async function request(path, { method = 'GET', body } = {}) {
  let response;
  try {
    response = await fetch(`/api/v1/account${path}`, {
      method,
      credentials: 'include',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch {
    throw new MyAccountApiError('Could not reach eNMRIS. Check that the API is running and try again.', 0);
  }

  let payload;
  try {
    payload = response.status === 204 ? null : await response.json();
  } catch {
    throw new MyAccountApiError('The server returned an unexpected response.', response.status);
  }
  if (!response.ok) {
    throw new MyAccountApiError(
      payload?.error?.message || 'The request could not be completed.',
      response.status,
      payload?.requestId,
    );
  }
  return payload?.data;
}

export function getMyAccountProfile() {
  return request('/profile');
}

export function updateMyAccountProfile(profile) {
  return request('/profile', { method: 'PUT', body: profile });
}

export function changeMyAccountPassword({ currentPassword, newPassword, totpCode }) {
  return request('/password', { method: 'POST', body: { currentPassword, newPassword, totpCode } });
}

export function beginMyAccountMfaSetup(credentials) {
  return request('/mfa/setup', { method: 'POST', body: credentials });
}

export function completeMyAccountMfaSetup({ enrollmentToken, totpCode }) {
  return request('/mfa/complete', { method: 'POST', body: { enrollmentToken, totpCode } });
}

export function getMyAccountActivity() {
  return request('/activity');
}
