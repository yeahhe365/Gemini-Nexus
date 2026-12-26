import { DEFAULT_SIDE_PANEL_SCOPE } from '../config/constants.js';

export function normalizeSidePanelScopeSetting(value) {
    return value === 'global' ? value : DEFAULT_SIDE_PANEL_SCOPE;
}
