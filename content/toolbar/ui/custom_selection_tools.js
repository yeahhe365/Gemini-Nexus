(function () {
    function getToolButtonLabel(name) {
        const normalized = String(name || '').trim();
        if (!normalized) return '+';
        return normalized.slice(0, 2).toUpperCase();
    }

    class CustomSelectionToolsUI {
        constructor({ elements = {}, tools = [], onAction = () => {} } = {}) {
            this.elements = elements;
            this.onAction = onAction;
            this.tools = Array.isArray(tools) ? tools : [];
        }

        setTools(tools) {
            this.tools = Array.isArray(tools) ? tools : [];
            this.render();
        }

        getTools() {
            return this.tools;
        }

        getEnabledTools() {
            return this.tools.filter(
                (tool) => tool?.enabled !== false && tool?.name && tool?.prompt
            );
        }

        render() {
            const { customSelectionTools, customSelectionMore, customSelectionMoreMenu } =
                this.elements || {};
            if (!customSelectionTools || !customSelectionMore || !customSelectionMoreMenu) return;

            customSelectionTools.replaceChildren();
            customSelectionMoreMenu.replaceChildren();

            const enabledTools = this.getEnabledTools();
            enabledTools.forEach((tool, index) => {
                const direct = index < 2;
                const button = document.createElement('button');
                button.type = 'button';
                if (direct) {
                    button.className = 'btn custom-selection-tool-btn';
                    button.title = tool.name;
                    button.setAttribute('aria-label', tool.name);
                    button.textContent = getToolButtonLabel(tool.name);
                } else {
                    button.className = 'custom-selection-more-item';
                    button.textContent = tool.name;
                }
                button.addEventListener(direct ? 'mousedown' : 'click', (event) => {
                    event.preventDefault();
                    event.stopPropagation();
                    this.onAction('custom_selection_tool', tool);
                });
                const parent = direct ? customSelectionTools : customSelectionMoreMenu;
                parent.appendChild(button);
            });

            customSelectionMore.classList.toggle('hidden', enabledTools.length <= 2);
        }
    }

    window.GeminiCustomSelectionToolsUI = CustomSelectionToolsUI;
})();
