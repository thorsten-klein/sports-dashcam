/**
 * HotkeyController - keyboard hotkeys (also from a remote) that tag
 */
class HotkeyController {
    constructor(app) {
        this.app = app;
        this.selectedTagForHotkey = null;
        this.currentDetectionTagLabel = null;
        this.pendingHotkey = null;
        this.hotkeyDetectionHandler = null;
        this.hotkeyPreventionHandler = null;
        this.tagChangeMenuCloseHandler = null;
        this.tagChangeMenuScrollHandler = null;
    }

    // ========== Hotkey Management ==========

    renderTagHotkeysList() {
        const container = document.getElementById('tagHotkeysList');
        container.innerHTML = '';

        // The letters switched on, as chosen in the dialog right now
        const enabledTags = this.app.settingsController.currentTags();

        // Remove duplicates by creating a unique key for each hotkey
        const uniqueHotkeys = [];
        const seen = new Set();

        this.app.settings.hotkeys.forEach(hotkey => {
            const key = `${hotkey.tagLabel}-${hotkey.type}-${hotkey.label}`;
            if (!seen.has(key)) {
                seen.add(key);
                uniqueHotkeys.push(hotkey);
            }
        });

        // Sort by tagLabel (A-J)
        uniqueHotkeys.sort((a, b) => {
            const tagA = a.tagLabel || 'A';
            const tagB = b.tagLabel || 'A';
            return tagA.localeCompare(tagB);
        });

        // Create list items
        if (uniqueHotkeys.length === 0) {
            const empty = document.createElement('div');
            empty.style.padding = '24px';
            empty.style.textAlign = 'center';
            empty.style.color = 'var(--on-surface-variant)';
            empty.style.fontSize = '14px';
            empty.textContent = 'No hotkeys configured. Use the buttons below to add hotkeys.';
            container.appendChild(empty);
        } else {
            uniqueHotkeys.forEach(hotkey => {
                const item = this.createHotkeyItem(hotkey, enabledTags);
                container.appendChild(item);
            });
        }
    }

    createHotkeyItem(hotkey, enabledTags = this.app.settings.enabledTags) {
        const hotkeyIndex = this.app.settings.hotkeys.indexOf(hotkey);

        const item = document.createElement('div');
        item.className = 'hotkey-item';

        // Column 1: Tag badge with optional disabled badge
        const tagColumn = document.createElement('div');
        tagColumn.className = 'tag-column';

        const tagBadge = document.createElement('div');
        tagBadge.className = 'tag-badge';
        tagBadge.textContent = hotkey.tagLabel || 'A';
        tagBadge.style.backgroundColor = this.getTagColor(hotkey.tagLabel || 'A');
        tagBadge.style.color = 'white';
        tagBadge.style.cursor = 'pointer';

        tagColumn.appendChild(tagBadge);

        // Its tag letter switched off: the hotkey does nothing
        const isEnabled = enabledTags.includes(hotkey.tagLabel);

        if (!isEnabled) {
            const disabledBadge = document.createElement('span');
            disabledBadge.className = 'disabled-badge';
            disabledBadge.textContent = 'DISABLED';
            tagColumn.appendChild(disabledBadge);
        }

        // Column 2: Hotkey info (type icon + label)
        const hotkeyInfo = document.createElement('div');
        hotkeyInfo.className = 'hotkey-info';

        const typeIcon = document.createElement('span');
        typeIcon.className = 'material-icons hotkey-type-icon';
        typeIcon.textContent = 'keyboard';

        const labelText = document.createElement('span');
        labelText.className = 'hotkey-label-text';
        // Saved before as "Shift+*": show the key
        const label = KeyNames.base(hotkey) ? HotkeyController.label(hotkey) : hotkey.label;
        labelText.textContent = label;

        hotkeyInfo.appendChild(typeIcon);
        hotkeyInfo.appendChild(labelText);
        hotkeyInfo.title = 'Change the key';
        hotkeyInfo.addEventListener('click', () => this.changeHotkey(hotkey, label));

        // Delete button
        const deleteBtn = document.createElement('button');
        deleteBtn.className = 'hotkey-delete';
        deleteBtn.innerHTML = '<span class="material-icons">delete</span>';
        deleteBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            this.removeHotkey(hotkeyIndex);
        });

        item.appendChild(tagColumn);
        item.appendChild(hotkeyInfo);
        item.appendChild(deleteBtn);

        // Add click handler to tag badge after item is constructed
        this.addTagChangeHandlers(tagBadge, hotkey, item);

        return item;
    }

    /** Another key for the same tag, in the small dialog. */
    async changeHotkey(hotkey, label) {
        const picked = await this.app.keyRecorder.open({
            name: `Scene ${hotkey.tagLabel}`,
            current: label,
            none: false, // the list has a delete button
            read: e => HotkeyController.fromEvent(e, hotkey.tagLabel),
            show: key => key.label,
            problem: key => {
                const other = this.findConflictingHotkey(key);
                return other ? `The key ${key.label} is used already: Tag ${other.tagLabel}` : null;
            }
        });
        if (!picked) return;
        const { hotkeys } = this.app.settings;
        this.app.settings.hotkeys = hotkeys.map(h => (h === hotkey ? picked.key : h));
        this.app.saveSettingsToStorage();
        this.renderHotkeysList();
    }

    addTagChangeHandlers(element, hotkey, hotkeyItem) {
        // Single click handler
        element.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.showTagChangeMenu(hotkeyItem, hotkey);
        });
    }

    showTagChangeMenu(hotkeyItem, hotkey) {
        const menu = document.getElementById('tagChangeMenu');
        const badgesContainer = document.getElementById('tagChangeBadges');
        badgesContainer.innerHTML = '';

        // The letters switched on, as chosen in the dialog right now
        const allTags = this.app.settingsController.currentTags();

        allTags.forEach(tag => {
            const badge = document.createElement('div');
            badge.className = 'tag-change-badge';
            badge.textContent = tag;
            badge.style.backgroundColor = this.getTagColor(tag);

            badge.addEventListener('click', () => {
                // Update the hotkey's tag
                hotkey.tagLabel = tag;
                this.app.saveSettingsToStorage();
                this.renderHotkeysList();
                this.hideTagChangeMenu();
            });

            badgesContainer.appendChild(badge);
        });

        // Position the menu below and aligned with the hotkey item.
        // Use viewport coordinates with position:fixed so the dialog's
        // overflow:auto cannot clip the menu.
        const itemRect = hotkeyItem.getBoundingClientRect();

        let left = itemRect.left;
        let top = itemRect.bottom;

        // Clamp so the menu doesn't overflow the right edge of the viewport
        const menuWidth = itemRect.width;
        if (left + menuWidth > window.innerWidth) {
            left = window.innerWidth - menuWidth - 8;
        }

        menu.style.left = `${left}px`;
        menu.style.top = `${top}px`;
        menu.style.width = `${menuWidth}px`;

        menu.classList.remove('hidden');

        // Close menu when clicking outside or scrolling
        const closeHandler = (e) => {
            if (!menu.contains(e.target)) {
                this.hideTagChangeMenu();
                this.removeTagChangeMenuListeners();
            }
        };

        const scrollHandler = () => {
            this.hideTagChangeMenu();
            this.removeTagChangeMenuListeners();
        };

        // Store handlers for cleanup
        this.tagChangeMenuCloseHandler = closeHandler;
        this.tagChangeMenuScrollHandler = scrollHandler;

        // Delay to avoid immediate close from the same click
        setTimeout(() => {
            document.addEventListener('click', closeHandler);
            document.addEventListener('mousedown', closeHandler);
            document.addEventListener('scroll', scrollHandler, true); // Use capture phase to catch all scroll events
        }, 100);
    }

    removeTagChangeMenuListeners() {
        if (this.tagChangeMenuCloseHandler) {
            document.removeEventListener('click', this.tagChangeMenuCloseHandler);
            document.removeEventListener('mousedown', this.tagChangeMenuCloseHandler);
            this.tagChangeMenuCloseHandler = null;
        }
        if (this.tagChangeMenuScrollHandler) {
            document.removeEventListener('scroll', this.tagChangeMenuScrollHandler, true);
            this.tagChangeMenuScrollHandler = null;
        }
    }

    hideTagChangeMenu() {
        const menu = document.getElementById('tagChangeMenu');
        menu.classList.add('hidden');
        this.removeTagChangeMenuListeners();
    }

    /** A hotkey fired: tag with its letter, if that letter is on. */
    tagWith(hotkey) {
        const label = hotkey.tagLabel || 'A';
        if (this.app.isTagEnabled(label)) this.app.tagAllRecordingCameras(label);
    }

    getTagColor(tagLabel) {
        return SportsDashcamApp.TAG_COLORS[tagLabel] || '#9E9E9E';
    }

    renderHotkeysList() {
        // Deprecated - redirect to new method
        this.renderTagHotkeysList();
    }

    populateTagSelector() {
        const tagSelector = document.getElementById('tagSelector');
        tagSelector.innerHTML = '';

        // The letters chosen in the dialog right now (not the saved settings)
        const allTags = this.app.settingsController.currentTags();

        // Track selected tag (default to first tag)
        if (!this.selectedTagForHotkey || !allTags.includes(this.selectedTagForHotkey)) {
            this.selectedTagForHotkey = allTags[0];
        }

        allTags.forEach(tag => {
            const badge = document.createElement('div');
            badge.className = 'tag-selector-badge';
            badge.textContent = tag;
            badge.style.backgroundColor = this.getTagColor(tag);

            // Mark as selected if this is the selected tag
            if (tag === this.selectedTagForHotkey) {
                badge.classList.add('selected');
            }

            // Click handler to select this tag
            badge.addEventListener('click', () => {
                // Remove selected class from all badges
                tagSelector.querySelectorAll('.tag-selector-badge').forEach(b => {
                    b.classList.remove('selected');
                });
                // Add selected class to this badge
                badge.classList.add('selected');
                this.selectedTagForHotkey = tag;
            });

            tagSelector.appendChild(badge);
        });
    }

    startHotkeyDetection(tagLabel = 'A') {
        const detector = document.getElementById('hotkeyDetector');
        const debugInfo = document.getElementById('hotkeyDebugInfo');
        const message = document.getElementById('hotkeyDetectorMessage');
        const cancelBtn = document.getElementById('cancelDetectHotkey');
        const confirmBtn = document.getElementById('confirmDetectHotkey');

        detector.classList.remove('hidden');
        debugInfo.style.display = 'none';
        message.textContent = 'Press any key combination...';
        confirmBtn.classList.add('hidden');

        // Store tagLabel for use in the handler
        this.currentDetectionTagLabel = tagLabel;
        this.pendingHotkey = null;

        // Prevent ALL key events during detection to avoid browser shortcuts
        const preventAllKeys = (e) => {
            e.preventDefault();
            e.stopPropagation();
        };

        const handleKeyPress = (e) => {
            e.preventDefault();
            e.stopPropagation();

            // Only proceed if a non-modifier key is pressed
            // This allows users to press Ctrl, Shift, Alt first, then the actual key
            if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) {
                // Just update the display, don't capture yet
                return;
            }

            const hotkey = HotkeyController.fromEvent(e, this.currentDetectionTagLabel);

            // Store the hotkey for confirmation
            this.pendingHotkey = hotkey;

            // Show confirmation UI (but keep listening for updates)
            const message = document.getElementById('hotkeyDetectorMessage');
            const confirmBtn = document.getElementById('confirmDetectHotkey');

            message.textContent = `Detected: ${hotkey.label}`;
            confirmBtn.classList.remove('hidden');
        };

        // Install prevention handlers first (capture phase)
        document.addEventListener('keydown', preventAllKeys, { capture: true });
        document.addEventListener('keyup', preventAllKeys, { capture: true });

        this.hotkeyDetectionHandler = handleKeyPress;
        this.hotkeyPreventionHandler = preventAllKeys;
        document.addEventListener('keydown', handleKeyPress, { capture: true });
    }

    cancelHotkeyDetection() {
        const detector = document.getElementById('hotkeyDetector');
        const debugInfo = document.getElementById('hotkeyDebugInfo');
        detector.classList.add('hidden');
        if (debugInfo) {
            debugInfo.style.display = 'none';
        }
        if (this.hotkeyDetectionHandler) {
            document.removeEventListener('keydown', this.hotkeyDetectionHandler, true);
            this.hotkeyDetectionHandler = null;
        }
        if (this.hotkeyPreventionHandler) {
            document.removeEventListener('keydown', this.hotkeyPreventionHandler, true);
            document.removeEventListener('keyup', this.hotkeyPreventionHandler, true);
            this.hotkeyPreventionHandler = null;
        }
        this.pendingHotkey = null;
    }

    async confirmHotkeyDetection() {
        if (this.pendingHotkey) {
            await this.addHotkeyWithConflictCheck(this.pendingHotkey);
            this.pendingHotkey = null;
        }
        this.cancelHotkeyDetection();
    }

    removeHotkey(index) {
        this.app.settings.hotkeys.splice(index, 1);
        this.app.saveSettingsToStorage();
        this.renderHotkeysList();
    }

    /**
     * Check if a hotkey conflicts with an existing one
     * Returns the conflicting hotkey info or null
     */
    findConflictingHotkey(newHotkey) {
        return this.app.settings.hotkeys.find(existing => {
            // Skip if same tag
            if (existing.tagLabel === newHotkey.tagLabel) {
                return false;
            }

            // The same key and modifiers
            return existing.key === newHotkey.key &&
                   existing.ctrlKey === newHotkey.ctrlKey &&
                   existing.altKey === newHotkey.altKey &&
                   existing.shiftKey === newHotkey.shiftKey &&
                   existing.metaKey === newHotkey.metaKey;
        });
    }

    /**
     * Add a hotkey with conflict detection
     */
    async addHotkeyWithConflictCheck(hotkey) {
        const conflict = this.findConflictingHotkey(hotkey);

        if (conflict) {
            // Show confirmation dialog
            const message = `The hotkey "<strong>${hotkey.label}</strong>" is already assigned to <strong>Tag ${conflict.tagLabel}</strong>.<br><br>Do you want to reassign it to <strong>Tag ${hotkey.tagLabel}</strong>?<br><br>(The hotkey will be removed from Tag ${conflict.tagLabel})`;

            const confirmed = await this.showHotkeyConflictDialog(message);

            if (!confirmed) {
                // User cancelled
                return false;
            }

            // Remove the conflicting hotkey
            const conflictIndex = this.app.settings.hotkeys.indexOf(conflict);
            if (conflictIndex !== -1) {
                this.app.settings.hotkeys.splice(conflictIndex, 1);
            }
        }

        // Add the new hotkey
        this.app.settings.hotkeys.push(hotkey);
        this.app.saveSettingsToStorage();
        this.renderHotkeysList();
        return true;
    }

    showHotkeyConflictDialog(message, confirmText = 'Reassign') {
        return new Promise((resolve) => {
            const dialog = document.getElementById('hotkeyConflictDialog');
            const messageEl = document.getElementById('hotkeyConflictMessage');
            const confirmBtn = document.getElementById('confirmHotkeyConflict');
            const cancelBtn = document.getElementById('cancelHotkeyConflict');
            const closeBtn = document.getElementById('closeHotkeyConflictDialog');

            messageEl.innerHTML = message;
            confirmBtn.textContent = confirmText;
            dialog.classList.add('active');

            const handleConfirm = () => {
                cleanup();
                resolve(true);
            };

            const handleCancel = () => {
                cleanup();
                resolve(false);
            };

            const cleanup = () => {
                dialog.classList.remove('active');
                confirmBtn.removeEventListener('click', handleConfirm);
                cancelBtn.removeEventListener('click', handleCancel);
                closeBtn.removeEventListener('click', handleCancel);
            };

            confirmBtn.addEventListener('click', handleConfirm);
            cancelBtn.addEventListener('click', handleCancel);
            closeBtn.addEventListener('click', handleCancel);
        });
    }

    async resetHotkeysToDefault() {
        const message = 'Reset all hotkeys to default settings?<br><br>This will remove all custom hotkeys.';
        const confirmed = await this.showHotkeyConflictDialog(message, 'Reset');

        if (!confirmed) {
            return;
        }

        this.app.settings.hotkeys = DEFAULT_HOTKEYS.map(h => ({ ...h }));
        this.app.saveSettingsToStorage();
        this.renderHotkeysList();
        this.app.showToast('Hotkeys reset to default');
    }

    setupGlobalHotkeyListeners() {
        document.addEventListener('keydown', (e) => {
            // A dialog is open: no hotkeys
            if (document.querySelector('.dialog-overlay.active')) return;
            // The Editor and Studio tabs have their own keys (tools, undo, events)
            if (['editor', 'studio'].includes(this.app.activeTab)) return;

            const player = !this.app.playerLayer.classList.contains('hidden');
            this.pressed(e).forEach(hotkey => {
                e.preventDefault();
                if (player && this.tagInPlayer(hotkey.tagLabel)) return;
                this.app.showToast(this.app.formatHotkeyDisplay(hotkey), 1500);
                this.tagWith(hotkey);
            });
        });
    }

    /** The hotkeys of tags for this key press. */
    pressed(e) {
        return this.app.settings.hotkeys.filter(hotkey => hotkey.type === 'keyboard'
            && hotkey.ctrlKey === e.ctrlKey && hotkey.altKey === e.altKey && hotkey.shiftKey === e.shiftKey && hotkey.metaKey === e.metaKey
            && HotkeyController.sameKey(hotkey, e));
    }

    /** The player of a full video: like a click on its tag button. False: it has none. */
    tagInPlayer(label) {
        const button = [...document.querySelectorAll('#playerTagButtons:not(.hidden) .timeshift-tag')].find(b => b.textContent === label);
        button?.click();
        return Boolean(button);
    }

    /**
     * QuickDraw and Studio: a tag key with Shift, Ctrl or Alt tags the scene
     * here. Not a plain key: it is a tool or an event there. True if used.
     */
    tagInEditor(e) {
        const hotkey = this.pressed(e).find(h => h.ctrlKey || h.altKey || h.shiftKey || h.metaKey);
        if (!hotkey || !this.app.isTagEnabled(hotkey.tagLabel)) return false;
        if (this.app.playerLayer.classList.contains('hidden')) this.app.editorUI.tagScene(hotkey.tagLabel);
        else this.tagInPlayer(hotkey.tagLabel);
        return true;
    }

    /** A key with its modifiers as shown: "Shift+A", "Shift + +". */
    static label(e) {
        const { key, ctrlKey, altKey, shiftKey, metaKey } = e;
        const name = key === ' ' ? 'Space' : /^[a-z]$/.test(key) ? key.toUpperCase() : KeyNames.base(e) || key;
        return KeyNames.join([ctrlKey && 'Ctrl', altKey && 'Alt', shiftKey && 'Shift', metaKey && 'Meta', name].filter(Boolean));
    }

    /** The hotkey of a key press, for a tag. */
    static fromEvent(e, tagLabel) {
        const { key, code, keyCode, ctrlKey, altKey, shiftKey, metaKey } = e;
        const label = HotkeyController.label(e);
        // code and keyCode: other ways to find the key again, as remotes differ
        return { type: 'keyboard', label, ctrlKey, altKey, shiftKey, metaKey, key, code, keyCode, tagLabel };
    }

    /**
     * The key of `hotkey` was pressed. Tried in turn, as remotes differ: the key,
     * its code (the physical key), the old keyCode, the key in any case.
     */
    static sameKey(hotkey, e) {
        if (hotkey.key === e.key) return true;
        if (hotkey.code && hotkey.code === e.code) return true;
        if (hotkey.keyCode && hotkey.keyCode === e.keyCode) return true;
        return Boolean(hotkey.key && e.key) && hotkey.key.toLowerCase() === e.key.toLowerCase();
    }
}
