/**
 * HotkeyController - keyboard hotkeys (also from a remote) that save scenes
 */
class HotkeyController {
    constructor(app) {
        this.app = app;
        this.selectedSceneForHotkey = null;
        this.currentDetectionSceneLabel = null;
        this.pendingHotkey = null;
        this.hotkeyDetectionHandler = null;
        this.hotkeyPreventionHandler = null;
        this.sceneChangeMenuCloseHandler = null;
        this.sceneChangeMenuScrollHandler = null;
    }

    // ========== Hotkey Management ==========

    renderSceneHotkeysList() {
        const container = document.getElementById('sceneHotkeysList');
        container.innerHTML = '';

        // The letters switched on, as chosen in the dialog right now
        const enabledTags = this.app.settingsController.currentScenes();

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
            const sceneA = a.tagLabel || 'A';
            const sceneB = b.tagLabel || 'A';
            return sceneA.localeCompare(sceneB);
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

        // Column 1: Scene badge with optional disabled badge
        const sceneColumn = document.createElement('div');
        sceneColumn.className = 'scene-column';

        const sceneBadge = document.createElement('div');
        sceneBadge.className = 'scene-badge';
        sceneBadge.textContent = hotkey.tagLabel || 'A';
        sceneBadge.style.backgroundColor = this.getSceneColor(hotkey.tagLabel || 'A');
        sceneBadge.style.color = 'white';
        sceneBadge.style.cursor = 'pointer';

        sceneColumn.appendChild(sceneBadge);

        // Its scene letter switched off: the hotkey does nothing
        const isEnabled = enabledTags.includes(hotkey.tagLabel);

        if (!isEnabled) {
            const disabledBadge = document.createElement('span');
            disabledBadge.className = 'disabled-badge';
            disabledBadge.textContent = 'DISABLED';
            sceneColumn.appendChild(disabledBadge);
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

        item.appendChild(sceneColumn);
        item.appendChild(hotkeyInfo);
        item.appendChild(deleteBtn);

        // Add click handler to save scenes badge after item is constructed
        this.addSceneChangeHandlers(sceneBadge, hotkey, item);

        return item;
    }

    /** Another key for the same scene, in the small dialog. */
    async changeHotkey(hotkey, label) {
        const picked = await this.app.keyRecorder.open({
            name: `Scene ${hotkey.tagLabel}`,
            current: label,
            none: false, // the list has a delete button
            read: e => HotkeyController.fromEvent(e, hotkey.tagLabel),
            show: key => key.label,
            problem: key => {
                const other = this.findConflictingHotkey(key);
                return other ? `The key ${key.label} is used already: Scene ${other.tagLabel}` : null;
            }
        });
        if (!picked) return;
        const { hotkeys } = this.app.settings;
        this.app.settings.hotkeys = hotkeys.map(h => (h === hotkey ? picked.key : h));
        this.app.saveSettingsToStorage();
        this.renderHotkeysList();
    }

    addSceneChangeHandlers(element, hotkey, hotkeyItem) {
        // Single click handler
        element.addEventListener('click', (e) => {
            e.preventDefault();
            e.stopPropagation();
            this.showSceneChangeMenu(hotkeyItem, hotkey);
        });
    }

    showSceneChangeMenu(hotkeyItem, hotkey) {
        const menu = document.getElementById('sceneChangeMenu');
        const badgesContainer = document.getElementById('sceneChangeBadges');
        badgesContainer.innerHTML = '';

        // The letters switched on, as chosen in the dialog right now
        const allScenes = this.app.settingsController.currentScenes();

        allScenes.forEach(scene => {
            const badge = document.createElement('div');
            badge.className = 'scene-change-badge';
            badge.textContent = scene;
            badge.style.backgroundColor = this.getSceneColor(scene);

            badge.addEventListener('click', () => {
                // Update the hotkey's scene
                hotkey.tagLabel = scene;
                this.app.saveSettingsToStorage();
                this.renderHotkeysList();
                this.hideSceneChangeMenu();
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
                this.hideSceneChangeMenu();
                this.removeSceneChangeMenuListeners();
            }
        };

        const scrollHandler = () => {
            this.hideSceneChangeMenu();
            this.removeSceneChangeMenuListeners();
        };

        // Store handlers for cleanup
        this.sceneChangeMenuCloseHandler = closeHandler;
        this.sceneChangeMenuScrollHandler = scrollHandler;

        // Delay to avoid immediate close from the same click
        setTimeout(() => {
            document.addEventListener('click', closeHandler);
            document.addEventListener('mousedown', closeHandler);
            document.addEventListener('scroll', scrollHandler, true); // Use capture phase to catch all scroll events
        }, 100);
    }

    removeSceneChangeMenuListeners() {
        if (this.sceneChangeMenuCloseHandler) {
            document.removeEventListener('click', this.sceneChangeMenuCloseHandler);
            document.removeEventListener('mousedown', this.sceneChangeMenuCloseHandler);
            this.sceneChangeMenuCloseHandler = null;
        }
        if (this.sceneChangeMenuScrollHandler) {
            document.removeEventListener('scroll', this.sceneChangeMenuScrollHandler, true);
            this.sceneChangeMenuScrollHandler = null;
        }
    }

    hideSceneChangeMenu() {
        const menu = document.getElementById('sceneChangeMenu');
        menu.classList.add('hidden');
        this.removeSceneChangeMenuListeners();
    }

    /** A hotkey fired: scene with its letter, if that letter is on. */
    addSceneWith(hotkey) {
        const label = hotkey.tagLabel || 'A';
        if (this.app.isSceneEnabled(label)) this.app.addSceneToAllCameras(label);
    }

    getSceneColor(tagLabel) {
        return SportsDashcamApp.SCENE_COLORS[tagLabel] || '#9E9E9E';
    }

    renderHotkeysList() {
        // Deprecated - redirect to new method
        this.renderSceneHotkeysList();
    }

    populateSceneSelector() {
        const sceneSelector = document.getElementById('sceneSelector');
        sceneSelector.innerHTML = '';

        // The letters chosen in the dialog right now (not the saved settings)
        const allScenes = this.app.settingsController.currentScenes();

        // Track selected scene (default to first scene)
        if (!this.selectedSceneForHotkey || !allScenes.includes(this.selectedSceneForHotkey)) {
            this.selectedSceneForHotkey = allScenes[0];
        }

        allScenes.forEach(scene => {
            const badge = document.createElement('div');
            badge.className = 'scene-selector-badge';
            badge.textContent = scene;
            badge.style.backgroundColor = this.getSceneColor(scene);

            // Mark as selected if this is the selected scene
            if (scene === this.selectedSceneForHotkey) {
                badge.classList.add('selected');
            }

            // Click handler to select this scene
            badge.addEventListener('click', () => {
                // Remove selected class from all badges
                sceneSelector.querySelectorAll('.scene-selector-badge').forEach(b => {
                    b.classList.remove('selected');
                });
                // Add selected class to this badge
                badge.classList.add('selected');
                this.selectedSceneForHotkey = scene;
            });

            sceneSelector.appendChild(badge);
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
        this.currentDetectionSceneLabel = tagLabel;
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

            const hotkey = HotkeyController.fromEvent(e, this.currentDetectionSceneLabel);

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
            // Skip if same scene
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
            const message = `The hotkey "<strong>${hotkey.label}</strong>" is already assigned to <strong>Scene ${conflict.tagLabel}</strong>.<br><br>Do you want to reassign it to <strong>Scene ${hotkey.tagLabel}</strong>?<br><br>(The hotkey will be removed from Scene ${conflict.tagLabel})`;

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
                if (player && this.addSceneInPlayer(hotkey.tagLabel)) return;
                this.app.showToast(this.app.formatHotkeyDisplay(hotkey), 1500);
                this.addSceneWith(hotkey);
            });
        });
    }

    /** The hotkeys of scenes for this key press. */
    pressed(e) {
        return this.app.settings.hotkeys.filter(hotkey => hotkey.type === 'keyboard'
            && hotkey.ctrlKey === e.ctrlKey && hotkey.altKey === e.altKey && hotkey.shiftKey === e.shiftKey && hotkey.metaKey === e.metaKey
            && HotkeyController.sameKey(hotkey, e));
    }

    /** The player of a full video: like a click on its scene button. False: it has none. */
    addSceneInPlayer(label) {
        const button = [...document.querySelectorAll('#playerSceneButtons:not(.hidden) .timeshift-scene')].find(b => b.textContent === label);
        button?.click();
        return Boolean(button);
    }

    /**
     * QuickDraw and Studio: a scene key with Shift, Ctrl or Alt scenes the scene
     * here. Not a plain key: it is a tool or an event there. True if used.
     */
    addSceneInEditor(e) {
        const hotkey = this.pressed(e).find(h => h.ctrlKey || h.altKey || h.shiftKey || h.metaKey);
        if (!hotkey || !this.app.isSceneEnabled(hotkey.tagLabel)) return false;
        if (this.app.playerLayer.classList.contains('hidden')) this.app.editorUI.sceneScene(hotkey.tagLabel);
        else this.addSceneInPlayer(hotkey.tagLabel);
        return true;
    }

    /** A key with its modifiers as shown: "Shift+A", "Shift + +". */
    static label(e) {
        const { key, ctrlKey, altKey, shiftKey, metaKey } = e;
        const name = key === ' ' ? 'Space' : /^[a-z]$/.test(key) ? key.toUpperCase() : KeyNames.base(e) || key;
        return KeyNames.join([ctrlKey && 'Ctrl', altKey && 'Alt', shiftKey && 'Shift', metaKey && 'Meta', name].filter(Boolean));
    }

    /** The hotkey of a key press, for a scene. */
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
