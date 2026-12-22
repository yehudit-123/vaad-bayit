/**
 * What an owner may see of a service call. The committee's internal notes (also those kept in
 * the status history) are never sent to any resident. For another resident's call: no email,
 * name, account or apartment, and of the me-too list only whether the viewer joined.
 */
export function serviceCallForOwner(call: any, viewerEmail: string): any {
  const email = String(viewerEmail || '').toLowerCase();
  const isMine = String(call.openedByEmail || '').toLowerCase() === email;
  const meToo: string[] = Array.isArray(call.meTooUserIds) ? call.meTooUserIds : [];
  const { internalNotes: _notes, statusHistory, ...rest } = call;
  const history = Array.isArray(statusHistory)
    ? statusHistory.map((h: any) => ({ status: h?.status, previousStatus: h?.previousStatus, changedAt: h?.changedAt }))
    : undefined;
  if (isMine) return { ...rest, ...(history ? { statusHistory: history } : {}) };
  return {
    ...rest,
    ...(history ? { statusHistory: history } : {}),
    openedByEmail: '',
    openedByName: 'דייר בבניין',
    ownerAccountId: '',
    // Another resident's apartment would identify them: only the entrance and location stay.
    apartmentNumber: null,
    apartmentLabel: undefined,
    meTooUserIds: meToo.filter((e) => String(e).toLowerCase() === email)
  };
}
