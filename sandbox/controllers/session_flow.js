import { renderSessionHistory } from './session_history_renderer.js';
import { copyToClipboard } from '../render/clipboard.js';
import {
    downloadTextFile,
    sendToBackground,
    saveGroupsToStorage,
    saveSessionsToStorage,
} from '../../shared/messaging/index.js';
import { t } from '../core/i18n.js';
import {
    buildSessionExportFilename,
    buildSessionTextExport,
    serializeSessionForExport,
} from '../core/session_export.js';

export class SessionFlowController {
    constructor(sessionManager, uiController, appController) {
        this.sessionManager = sessionManager;
        this.ui = uiController;
        this.app = appController;
        // Unsent text and file data stay in this panel only, never in history.
        this.drafts = new Map();
        this.draftTabId = null;
    }

    draftKey(sessionId, tabId) {
        return sessionId || `draft:${tabId ?? 'global'}`;
    }

    interruptCapture() {
        const capture = this.app.imageManager?.draft?.capture;
        if (!capture || capture.interrupted) return;
        capture.interrupted = true;
        if (!this.app.isGenerating) this.ui.updateStatus('');
    }

    changeComposer(sessionId, { discardCurrent = false } = {}) {
        const previousId = this.sessionManager.currentSessionId;
        const previousKey = this.draftKey(previousId, this.draftTabId);
        const nextTabId = this.app.sidePanelScope === 'global' ? null : this.app.currentTabId;
        const nextKey = this.draftKey(sessionId, nextTabId);
        if (!discardCurrent && previousKey === nextKey) return;

        const input = this.ui.inputFn;
        const images = this.app.imageManager;
        const attachments = images?.draft;
        // A capture that outlives a tab or conversation switch becomes a draft attachment.
        this.interruptCapture();
        if (
            !discardCurrent &&
            (input?.value ||
                attachments?.files.length ||
                attachments?.capture ||
                attachments?.selectionId)
        ) {
            this.drafts.set(previousKey, { text: input?.value || '', attachments });
        }
        this.draftTabId = nextTabId;
        const next = this.drafts.get(nextKey);
        this.drafts.delete(nextKey);
        this.ui.resetInput();
        images?.restoreDraft?.(next?.attachments);
        if (input && next?.text) {
            input.value = next.text;
            input.dispatchEvent(new Event('input', { bubbles: true }));
        }
    }

    pruneDrafts() {
        for (const key of this.drafts.keys()) {
            if (!key.startsWith('draft:') && !this.sessionManager.getSessionById(key)) {
                this.drafts.delete(key);
            }
        }
    }

    findRequestDraft(id) {
        if (!id) return null;
        const active = this.app.imageManager?.draft;
        const contains = (draft) =>
            draft?.capture?.requestId === id ||
            draft?.selectionId === id ||
            draft?.files.some((file) => file.requestId === id);
        if (contains(active)) return { attachments: active };
        for (const draft of this.drafts.values()) {
            if (contains(draft.attachments)) return draft;
        }
        return null;
    }

    handleNewChat() {
        this.enterDraft({ discardCurrent: !this.sessionManager.currentSessionId });
    }

    enterDraft(options = {}) {
        this.changeComposer(null, options);
        this.app.messageHandler.resetStream();
        this.sessionManager.enterDraft();
        this.app.boundSessionId = null;
        this.app.saveCurrentTabSessionBinding(null);
        sendToBackground({ action: 'RESET_CONTEXT' });
        this.ui.clearChatHistory();
        this.refreshHistoryUI();
    }

    switchToSession(sessionId, options = {}) {
        const session = this.sessionManager.getSessionById(sessionId);
        if (!session) return;
        const isSameSession =
            this.sessionManager.currentSessionId === sessionId && !options.discardCurrent;
        this.changeComposer(sessionId, options);

        this.app.messageHandler.resetStream();
        this.sessionManager.setCurrentId(sessionId);

        this.ui.clearChatHistory();
        renderSessionHistory(this.ui.historyDiv, session, this.app.prompt);
        this.app.messageHandler.restoreStreamForSession(sessionId);
        if (options.restoreScrollState && this.ui.restoreChatScrollState) {
            this.ui.restoreChatScrollState(options.restoreScrollState);
        } else {
            this.ui.scrollToBottom(options.scrollOptions);
        }

        this.app.boundSessionId = sessionId;
        this.app.saveCurrentTabSessionBinding(sessionId);

        // Reselecting the open session must preserve the background context.
        if (!isSameSession || options.forceContextSync === true) {
            if (session.context) {
                sendToBackground({
                    action: 'SET_CONTEXT',
                    context: session.context,
                    model: this.app.getSelectedModel(),
                });
            } else {
                sendToBackground({ action: 'RESET_CONTEXT' });
            }
        }

        this.refreshHistoryUI();
    }

    refreshHistoryUI() {
        this.ui.renderHistoryList(
            this.sessionManager.getSortedSessions(),
            this.sessionManager.getSortedGroups(),
            this.sessionManager.currentSessionId,
            {
                onSwitch: (id) => this.switchToSession(id),
                onDelete: (id) => this.handleDeleteSession(id),
                onRename: (id, title) => this.handleRenameSession(id, title),
                onTogglePin: (id) => this.handleTogglePinSession(id),
                onDuplicate: (id) => this.handleDuplicateSession(id),
                onShare: (id) => this.handleShareSession(id),
                onExport: (id, format) => this.handleExportSession(id, format),
                onAddGroup: () => this.handleAddNewGroup(),
                onDeleteGroup: (id) => this.handleDeleteGroup(id),
                onRenameGroup: (id, title) => this.handleRenameGroup(id, title),
                onMoveSessionToGroup: (sessionId, groupId) =>
                    this.handleMoveSessionToGroup(sessionId, groupId),
                onToggleGroupExpansion: (id) => this.handleToggleGroupExpansion(id),
            },
            {
                isGenerating: this.app.isGenerating,
                generatingSessionId: this.app.generatingSessionId,
            }
        );
    }

    handleDeleteSession(sessionId) {
        if (this.app.generatingSessionId === sessionId) this.app.prompt.cancel();
        this.drafts.delete(sessionId);
        const switchNeeded = this.sessionManager.deleteSession(sessionId);
        saveSessionsToStorage([], {
            type: 'deleteSession',
            sessionId,
        });

        if (switchNeeded) {
            if (this.sessionManager.sessions.length > 0) {
                this.switchToSession(this.sessionManager.currentSessionId, {
                    discardCurrent: true,
                });
            } else {
                this.enterDraft({ discardCurrent: true });
            }
        } else {
            this.refreshHistoryUI();
        }
    }

    saveSessionField(sessionId, field) {
        const session = this.sessionManager.getSessionById(sessionId);
        saveSessionsToStorage([{ id: sessionId, [field]: session[field] }], {
            type: 'updateSessionMetadata',
            sessionId,
            fields: [field],
        });
        this.refreshHistoryUI();
    }

    handleRenameSession(sessionId, title) {
        if (!this.sessionManager.updateSessionTitle(sessionId, title)) return;
        this.saveSessionField(sessionId, 'title');
    }

    handleTogglePinSession(sessionId) {
        if (!this.sessionManager.toggleSessionPinned(sessionId)) return;
        this.saveSessionField(sessionId, 'isPinned');
    }

    handleDuplicateSession(sessionId) {
        const duplicated = this.sessionManager.duplicateSession(sessionId, (title) => {
            const template = t('duplicateChatTitle');
            return template.includes('{title}')
                ? template.replace('{title}', title)
                : `${title} copy`;
        });
        if (!duplicated) return;

        saveSessionsToStorage([duplicated], {
            type: 'upsertSession',
            sessionId: duplicated.id,
        });
        this.refreshHistoryUI();
    }

    async handleShareSession(sessionId) {
        const session = this.sessionManager.getSessionById(sessionId);
        if (!session) return;

        try {
            await copyToClipboard(
                buildSessionTextExport(session, {
                    labels: this.getExportTextLabels(),
                    exportedAt: new Date().toISOString(),
                })
            );
            this.ui.updateStatus?.(t('shareChatCopied'));
            setTimeout(() => this.ui.updateStatus?.(''), 2000);
        } catch (error) {
            console.error('Failed to copy share text', error);
            this.ui.updateStatus?.(t('shareChatFailed'));
            setTimeout(() => this.ui.updateStatus?.(''), 3000);
        }
    }

    handleExportSession(sessionId, format) {
        const session = this.sessionManager.getSessionById(sessionId);
        if (!session) return;

        const exportFormat = format === 'json' ? 'json' : 'txt';
        const exportDate = new Date();
        const filename = buildSessionExportFilename(session, exportFormat, exportDate);
        if (exportFormat === 'json') {
            downloadTextFile(
                JSON.stringify(
                    serializeSessionForExport(session, exportDate.toISOString()),
                    null,
                    2
                ),
                filename,
                'application/json'
            );
            return;
        }

        downloadTextFile(
            buildSessionTextExport(session, {
                labels: this.getExportTextLabels(),
                exportedAt: exportDate.toISOString(),
            }),
            filename,
            'text/plain'
        );
    }

    getExportTextLabels() {
        return {
            userRole: t('exportRoleUser'),
            assistantRole: t('exportRoleAssistant'),
            title: t('exportTitle'),
            exportedAt: t('exportedAt'),
            messages: t('exportMessages'),
            attachments: t('exportAttachments'),
            generatedImages: t('exportGeneratedImages'),
            sources: t('exportSources'),
            thoughts: t('exportThoughts'),
        };
    }

    handleAddNewGroup() {
        const group = this.sessionManager.createGroup(t('newGroupTitle'));
        saveGroupsToStorage({ type: 'createGroup', group });
        this.refreshHistoryUI();
    }

    handleDeleteGroup(groupId) {
        if (!this.sessionManager.deleteGroup(groupId)) return;

        saveGroupsToStorage({ type: 'deleteGroup', groupId });
        this.refreshHistoryUI();
    }

    saveGroupField(groupId, field) {
        const group = this.sessionManager.groups.find((item) => item.id === groupId);
        saveGroupsToStorage({ type: 'updateGroup', groupId, field, value: group[field] });
        this.refreshHistoryUI();
    }

    handleRenameGroup(groupId, title) {
        if (!this.sessionManager.updateGroupTitle(groupId, title)) return;
        this.saveGroupField(groupId, 'title');
    }

    handleMoveSessionToGroup(sessionId, groupId) {
        if (!this.sessionManager.moveSessionToGroup(sessionId, groupId)) return;

        const session = this.sessionManager.getSessionById(sessionId);
        saveSessionsToStorage([{ id: sessionId, groupId: session.groupId }], {
            type: 'updateSessionGroups',
            sessionId,
        });
        this.refreshHistoryUI();
    }

    handleToggleGroupExpansion(groupId) {
        if (!this.sessionManager.toggleGroupExpansion(groupId)) return;
        this.saveGroupField(groupId, 'isExpanded');
    }
}
