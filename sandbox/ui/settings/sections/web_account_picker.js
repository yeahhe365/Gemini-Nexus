import { t } from '../../../core/i18n.js';

export function setWebAccounts(
    section,
    accountIndices,
    accountPointer = 0,
    discoveredAccounts = []
) {
    const { webAccountSelect } = section.elements;
    if (!webAccountSelect) return;

    const indices = String(accountIndices || '0')
        .split(',')
        .map((accountIndex) => accountIndex.trim())
        .filter((accountIndex) => /^\d+$/.test(accountIndex));
    const accounts = indices.length > 0 ? indices : ['0'];
    const pointer = Number.isInteger(accountPointer) ? accountPointer : 0;
    const selectedIndex = accounts[pointer] || accounts[0];
    const metadataByIndex = new Map(
        Array.isArray(discoveredAccounts)
            ? discoveredAccounts.map((account) => [String(account?.index), account])
            : []
    );

    webAccountSelect.replaceChildren();
    accounts.forEach((accountIndex) => {
        const account = metadataByIndex.get(accountIndex);
        const option = document.createElement('option');
        option.value = accountIndex;
        option.textContent = account?.email
            ? `${account.displayName || account.email} — ${account.email}${account.geminiAvailable === false ? ` (${t('webAccountUnavailable')})` : ''}`
            : `${t('webAccountOption')} ${accountIndex}`;
        webAccountSelect.appendChild(option);
    });
    webAccountSelect.value = selectedIndex;
}
