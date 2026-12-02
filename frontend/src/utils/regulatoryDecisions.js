function timestamp(value) {
  if (!value) return 0;
  const parsed = new Date(value).getTime();
  return Number.isNaN(parsed) ? 0 : parsed;
}

export function statusRequestLabel(status) {
  return {
    REGISTERED: 'Register medicine',
    SUSPENDED: 'Suspend registration',
    REVOKED: 'Revoke registration',
  }[status] || `Change to ${String(status || '').toLowerCase()}`;
}

export function buildRecentDecisions(applications, statusRequests) {
  const applicationDecisions = applications
    .filter((application) => ['APPROVED', 'REJECTED'].includes(application.status))
    .map((application) => ({
      id: `application-${application.id}`,
      date: application.decided_at,
      result: application.status === 'APPROVED' ? 'Approved registration' : 'Rejected registration',
      item: application.product_name,
      reference: application.application_number,
      requestedBy: application.submitted_by_name,
      decidedBy: application.decided_by_name,
    }));
  const statusDecisions = statusRequests
    .filter((request) => ['APPROVED', 'REJECTED'].includes(request.decision))
    .map((request) => ({
      id: `status-${request.id}`,
      date: request.decided_at,
      result: request.decision === 'APPROVED'
        ? `Approved: ${statusRequestLabel(request.requested_status).toLowerCase()}`
        : `Declined: ${statusRequestLabel(request.requested_status).toLowerCase()}`,
      item: request.product_name,
      reference: request.registration_number,
      requestedBy: request.requested_by_name,
      decidedBy: request.decided_by_name,
    }));

  return [...applicationDecisions, ...statusDecisions]
    .sort((left, right) => timestamp(right.date) - timestamp(left.date));
}
