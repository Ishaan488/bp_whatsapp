import { normalizePhone } from '../utils/phone.js';

/**
 * Pure contact classifier.
 * Priority: opted_out -> saved -> manual_excluded -> ready.
 */
export function classifyContacts(contacts, savedPhoneSet = new Set(), defaultCountryCode = '91') {
  const counts = {
    total: 0,
    ready: 0,
    saved: 0,
    opted_out: 0,
    manual_excluded: 0,
  };

  const annotated = contacts.map((contact) => {
    const normalizedPhone = contact.phone
      ? normalizePhone(contact.phone, defaultCountryCode) || contact.phone
      : null;
    const isBsuidOnly = !normalizedPhone && Boolean(contact.bsuid);

    let status;
    if (Number(contact.opted_out) === 1) {
      status = 'opted_out';
    } else if (normalizedPhone && savedPhoneSet.has(normalizedPhone)) {
      status = 'saved';
    } else if (Number(contact.manually_excluded) === 1) {
      status = 'manual_excluded';
    } else {
      status = 'ready';
    }

    counts.total += 1;
    counts[status] += 1;

    return {
      ...contact,
      phone: normalizedPhone,
      identifier: normalizedPhone || contact.bsuid || '',
      is_bsuid_only: isBsuidOnly,
      status,
    };
  });

  return { counts, contacts: annotated };
}

export function createRecipientDiffService({ repos, googleContacts, config }) {
  return {
    getDiff({ filter = 'all', q = '' } = {}) {
      const rawContacts = repos.contacts.listAll();
      const { savedSet, googleCount, mockCount, googleSyncedAt } = googleContacts.getSavedPhoneSet();
      const { counts, contacts } = classifyContacts(
        rawContacts,
        savedSet,
        config.DEFAULT_COUNTRY_CODE,
      );

      let filtered = contacts;
      const normalizedFilter = String(filter || 'all').trim().toLowerCase();
      if (['ready', 'saved', 'opted_out', 'manual_excluded'].includes(normalizedFilter)) {
        filtered = filtered.filter((c) => c.status === normalizedFilter);
      }

      const query = String(q || '').trim().toLowerCase();
      if (query) {
        filtered = filtered.filter((c) => {
          const haystack = [
            c.phone || '',
            c.bsuid || '',
            c.username || '',
            c.display_name || '',
            c.identifier || '',
          ]
            .join(' ')
            .toLowerCase();
          return haystack.includes(query);
        });
      }

      return {
        counts,
        contacts: filtered,
        savedMeta: {
          googleCount,
          mockCount,
          googleSyncedAt,
        },
      };
    },

    getReadyContacts() {
      const { contacts } = this.getDiff({ filter: 'ready' });
      return contacts.filter((c) => Boolean(c.phone || c.bsuid));
    },
  };
}
