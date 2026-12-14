export const AppearanceSettingsTemplate = `
<div class="setting-group">
    <div class="setting-panel">
        <div class="setting-panel-grid">
            <label class="setting-field">
                <span data-i18n="theme">Theme</span>
                <select id="theme-select" class="settings-input settings-select">
                    <option value="system" data-i18n="systemDefault">System</option>
                    <option value="light" data-i18n="light">Light</option>
                    <option value="dark" data-i18n="dark">Dark</option>
                </select>
            </label>

            <label class="setting-field">
                <span data-i18n="language">Language</span>
                <select id="language-select" class="settings-input settings-select">
                    <option value="system" data-i18n="systemDefault">System</option>
                    <option value="en">English</option>
                    <option value="zh">中文</option>
                </select>
            </label>
        </div>
    </div>
</div>`;
