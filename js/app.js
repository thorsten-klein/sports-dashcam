/**
 * SportsDashcamApp - Main application controller
 * Requires: CameraManager, VideoRecorder, TagManager
 */
class SportsDashcamApp {
    static get TAG_COLORS() {
        return {
            'A': '#F44336', // red
            'B': '#2196F3', // blue
            'C': '#4CAF50', // green
            'D': '#FF9800', // orange
            'E': '#9C27B0', // purple
            'F': '#00BCD4', // cyan
            'G': '#FFEB3B', // yellow
            'H': '#E91E63', // pink
            'I': '#795548', // brown
            'J': '#607D8B'  // blue-grey
        };
    }

    /** File ending of a recorded video: "mp4" or "webm". */
    static videoExtension(blob) {
        return String(blob && blob.type).includes('mp4') ? 'mp4' : 'webm';
    }

    /** All tag letters, A to J. */
    static get TAG_LETTERS() {
        return Object.keys(SportsDashcamApp.TAG_COLORS);
    }

    /** Yellow (G): dark text on it. */
    static tagTextColor(label) {
        return label === 'G' ? '#1a1a1a' : '#ffffff';
    }

    /** Give an element the colours of a tag letter (CSS: --tag-color, --tag-text). */
    static paintTag(element, label) {
        element.style.setProperty('--tag-color', SportsDashcamApp.TAG_COLORS[label]);
        element.style.setProperty('--tag-text', SportsDashcamApp.tagTextColor(label));
    }

    /** Is this tag letter switched on in Settings? */
    isTagEnabled(label) {
        return this.settings.enabledTags.includes(label);
    }

    constructor() {
        this.cameraManager = new CameraManager();
        this.tagManager = new TagManager();
        this.fullVideoManager = new FullVideoManager();
        this.cacheManager = new CacheManager();
        this.saveFolder = new SaveFolder(this.cacheManager);
        this.videoRecorders = new Map();
        this.recordingStartTimes = new Map();
        this.cameraConnections = new Map();
        this.cameraErrors = new Map();
        this.cameraReady = new Map();
        this.settingsController = new SettingsController(this);
        this.settings = this.settingsController.load();
        DevLog.show(this.settings.errorLogOnScreen);
        Utils.showDialogsInFullscreen();
        this.tagDetails = new TagDetails(); // long press on a tag button
        this.wakeLock = null;
        this.tagUI = new TagUI(this);
        this.fullVideoUI = new FullVideoUI(this);
        this.editorUI = new EditorUI(this);
        this.itemSettings = new ItemSettingsDialog(this);
        this.cameraController = new CameraController(this);
        this.hotkeyController = new HotkeyController(this);
        this.recordingController = new RecordingController(this);
        this.remoteHub = new RemoteHub(this);
        this.remoteControl = new RemoteControlSettings(this);
        this.gamepads = new GamepadController(this);
        this.playKey = new PlayKey(this);
        this.cameraWatch = new CameraWatch(this);
        this.downloadAbortController = null;

        // Store the initialization promise so tests can wait for it
        this.ready = this.init();
    }

    async init() {
        try {
            // Initialize cache
            const pageStart = Date.now();
            await this.cacheManager.init();
            await this.saveFolder.load().catch(error => console.warn('Could not load the save folder:', error));
            // Thumbnails live in IndexedDB: load them before the lists are shown
            await this.tagManager.useThumbnailStore(this.cacheManager);
            await this.fullVideoManager.useThumbnailStore(this.cacheManager);

            this.initializeElements();
            this.attachEventListeners();
            this.tagUI.setupDateDeleteHandlers();
            this.cameraController.loadCameras();
            this.tagUI.loadTags();
            this.fullVideoUI.loadFullVideos();
            // Chrome closed while recording: make those full videos now
            this.recordingController.recoverInterrupted(pageStart)
                .catch(error => console.error('Could not recover recordings:', error));
            // Known phone remotes: listen for them at once
            if (Object.keys(this.settings.remotes || {}).length > 0) this.remoteHub.start();
            this.gamepads.update(); // pads connected before the page loaded
            this.editorUI.init();
            this.itemSettings.init();
            this.restoreTab();
            this.requestWakeLock();
        } catch (error) {
            console.error('Error initializing app:', error);
        }
    }

    initializeElements() {
        // Main elements
        this.emptyState = document.getElementById('emptyState');
        this.cameraGrid = document.getElementById('cameraGrid');
        this.addCameraCard = document.getElementById('addCameraCard');

        // Tags sidebar — DOM refs owned by TagUI
        this.tagsList = this.tagUI.tagsList;
        this.tagsEmpty = this.tagUI.tagsEmpty;

        // Full videos sidebar — DOM refs owned by FullVideoUI
        this.fullVideosEmpty = this.fullVideoUI.fullVideosEmpty;
        this.fullVideosList = this.fullVideoUI.fullVideosList;

        // Add Camera Dialog
        this.addCameraDialog = document.getElementById('addCameraDialog');
        this.cameraNameInput = document.getElementById('cameraName');
        this.cameraUrlInput = document.getElementById('cameraUrl');

        // Settings Dialog — DOM refs now owned by SettingsController
        this.settingsDialog = document.getElementById('settingsDialog');
        this.preTagDurationInput = this.settingsController.preTagInput;
        this.postTagDurationInput = this.settingsController.postTagInput;

        // Camera Settings Dialog
        this.cameraSettingsDialog = document.getElementById('cameraSettingsDialog');

        // Video Player Dialog
        this.playerLayer = document.getElementById('videoPlayerFullscreen');
        this.playerContent = document.getElementById('playerContent');
        this.playerControls = null; // of the open video (FullscreenControls)
        this.playerItem = null; // the tag or full video in the player

        // Toast
        this.toastController = new ToastController();

        // Lock Screen
        this.lockScreenOverlay = document.getElementById('lockScreenOverlay');
        this.lockScreenGestureInfo = document.getElementById('lockScreenGestureInfo');
        this.isLocked = false;
    }

    attachEventListeners() {
        // Add Camera buttons
        document.getElementById('addFirstCamera').addEventListener('click', () => this.openAddCameraDialog());
        document.getElementById('addCameraCard').addEventListener('click', () => this.openAddCameraDialog());

        // Add Camera Dialog
        document.getElementById('closeAddDialog').addEventListener('click', () => this.closeAddCameraDialog());
        document.getElementById('cancelAddCamera').addEventListener('click', () => this.closeAddCameraDialog());
        document.getElementById('confirmAddCamera').addEventListener('click', () => this.cameraController.addCamera());
        document.getElementById('sourceUrlBtn').addEventListener('click', () => this.cameraController.setAddSource('url'));
        document.getElementById('sourcePhoneBtn').addEventListener('click', () => this.cameraController.setAddSource('phone'));
        document.getElementById('sourceDeviceBtn').addEventListener('click', () => this.cameraController.setAddSource('device'));
        document.getElementById('sourceDemoBtn').addEventListener('click', () => this.cameraController.setAddSource('demo'));
        document.getElementById('deviceAllowBtn').addEventListener('click', () => this.cameraController.allowDevices());

        // Settings Dialog
        document.getElementById('settingsBtn').addEventListener('click', () => this.openSettingsDialog());
        this.initInfoDialog();
        document.getElementById('cancelSettings').addEventListener('click', () => this.closeSettingsDialog());
        document.getElementById('saveSettings').addEventListener('click', () => this.saveSettings());

        // Settings Tabs
        document.getElementById('generalSettingsTab').addEventListener('click', () => this.switchSettingsTab('general'));
        document.getElementById('appSettingsTab').addEventListener('click', () => this.switchSettingsTab('app'));
        // The language: the app loads again in it
        document.querySelectorAll('.lang-choice').forEach(button => {
            button.classList.toggle('active', button.dataset.lang === I18n.lang);
            button.addEventListener('click', () => I18n.set(button.dataset.lang));
        });
        document.getElementById('hotkeySettingsTab').addEventListener('click', () => this.switchSettingsTab('hotkey'));
        document.getElementById('remoteSettingsTab').addEventListener('click', () => this.switchSettingsTab('remote'));
        document.getElementById('projectSettingsTab').addEventListener('click', () => this.switchSettingsTab('project'));
        document.getElementById('editorSettingsTab').addEventListener('click', () => this.switchSettingsTab('editor'));
        document.getElementById('developerSettingsTab').addEventListener('click', () => this.switchSettingsTab('developer'));
        Utils.makeScrollRow(document.querySelector('.settings-tabs'));

        // New, export and open the whole project
        document.getElementById('newProject').addEventListener('click', () => this.newProject());
        document.getElementById('exportProject').addEventListener('click', () => this.exportProject());
        const projectInput = document.getElementById('openProjectInput');
        document.getElementById('openProject').addEventListener('click', () => projectInput.click());
        projectInput.addEventListener('change', async () => {
            await this.openProject(projectInput.files[0]);
            projectInput.value = '';
        });

        // Backup and Restore
        document.getElementById('backupSettings').addEventListener('click', () => this.backupSettings());
        document.getElementById('restoreSettings').addEventListener('click', () => this.openRestoreDialog());
        document.getElementById('restoreFileInput').addEventListener('change', (e) => this.restoreSettingsFromFile(e));

        // Hotkey Management
        document.getElementById('detectHotkey').addEventListener('click', () => {
            const selectedTag = this.hotkeyController.selectedTagForHotkey || 'A';
            this.hotkeyController.startHotkeyDetection(selectedTag);
        });
        document.getElementById('detectGesture').addEventListener('click', () => {
            const selectedTag = this.hotkeyController.selectedTagForHotkey || 'A';
            this.hotkeyController.startGestureDetection(selectedTag);
        });
        document.getElementById('cancelDetectHotkey').addEventListener('click', () => this.hotkeyController.cancelHotkeyDetection());
        document.getElementById('confirmDetectHotkey').addEventListener('click', () => this.hotkeyController.confirmHotkeyDetection());
        document.getElementById('cancelDetectGesture').addEventListener('click', () => this.hotkeyController.cancelGestureDetection());
        document.getElementById('resetHotkeys').addEventListener('click', () => this.hotkeyController.resetHotkeysToDefault());

        // Global hotkey and gesture listeners
        this.hotkeyController.setupGlobalHotkeyListeners();

        // Fullscreen button
        document.getElementById('fullscreenBtn').addEventListener('click', () => this.toggleFullscreen());

        // Lock screen
        document.getElementById('lockScreenBtn').addEventListener('click', () => this.lockScreen());
        document.getElementById('unlockBtn').addEventListener('click', () => this.unlockScreen());

        // Camera Settings Dialog
        document.getElementById('closeCameraSettingsDialog').addEventListener('click', () => this.cameraController.closeCameraSettingsDialog());
        document.getElementById('cancelCameraSettings').addEventListener('click', () => this.cameraController.closeCameraSettingsDialog());
        document.getElementById('saveCameraSettings').addEventListener('click', () => this.cameraController.saveCameraSettings());
        document.getElementById('cameraFieldBtn').addEventListener('click', () => this.cameraController.placeCameraField());
        document.getElementById('rotateLeft').addEventListener('click', () => this.cameraController.rotateCamera(-90));
        document.getElementById('rotateRight').addEventListener('click', () => this.cameraController.rotateCamera(90));
        document.getElementById('mirrorButton').addEventListener('click', () => this.cameraController.toggleCameraMirror());

        // Close dialogs on overlay click
        this.addCameraDialog.addEventListener('click', (e) => {
            if (e.target === this.addCameraDialog) this.closeAddCameraDialog();
        });
        this.settingsDialog.addEventListener('click', (e) => {
            if (e.target === this.settingsDialog) this.closeSettingsDialog();
        });
        this.cameraSettingsDialog.addEventListener('click', (e) => {
            if (e.target === this.cameraSettingsDialog) this.cameraController.closeCameraSettingsDialog();
        });

        // Enter key handling
        this.cameraUrlInput.addEventListener('keypress', (e) => {
            if (e.key === 'Enter') this.cameraController.addCamera();
        });

        // Import videos as tags or full videos
        const bindImport = (buttonId, inputId, ui) => {
            const input = document.getElementById(inputId);
            document.getElementById(buttonId).addEventListener('click', () => input.click());
            input.addEventListener('change', async () => {
                await ui.importVideos(Array.from(input.files));
                input.value = ''; // allow importing the same file again
            });
        };
        bindImport('importTagsBtn', 'importTagsInput', this.tagUI);
        bindImport('importFullVideosBtn', 'importFullVideosInput', this.fullVideoUI);

        // Clear all tags
        document.getElementById('clearAllTags').addEventListener('click', async () => {
            await this.tagUI.clearAllTags();
        });

        // Clear all full videos
        document.getElementById('clearAllFullVideos').addEventListener('click', async () => {
            await this.fullVideoUI.clearAllFullVideos();
        });

        // Delete Date Dialog
        document.getElementById('closeDeleteDateDialog').addEventListener('click', () => this.tagUI.closeDeleteDateDialog());
        document.getElementById('cancelDeleteDate').addEventListener('click', () => this.tagUI.closeDeleteDateDialog());
        document.getElementById('confirmDeleteDate').addEventListener('click', () => this.confirmDeleteByDate());

        // Sidebar tabs
        document.getElementById('camerasTab').addEventListener('click', () => this.switchTab('cameras'));
        document.getElementById('tagsTab').addEventListener('click', () => this.switchTab('tags'));
        document.getElementById('fullVideosTab').addEventListener('click', () => this.switchTab('fullVideos'));
        document.getElementById('editorTab').addEventListener('click', () => this.switchTab('editor'));
        document.getElementById('studioTab').addEventListener('click', () => this.switchTab('studio'));
        this.stackMainTabsWhenNarrow();

        // Start/Stop Recording button
        document.getElementById('startRecordingBtn').addEventListener('click', () => this.recordingController.toggleRecordingAll());

        // Tag buttons
        this.recordingController.renderTagButtons();
        this.tagUI.renderCategoryFilters();

        // Tag category filters
        document.querySelectorAll('.tag-filter').forEach(filter => {
            filter.addEventListener('click', () => this.tagUI.toggleTagFilter(filter));
        });

        // Video player
        document.getElementById('closeVideoPlayer').addEventListener('click', () => this.closeVideoPlayer());
        document.getElementById('playerOpenIn').addEventListener('click', (e) => this.openInMenu(this.playerItem, e.currentTarget));

        // Back from the background: make the thumbnails that could not be made there
        document.addEventListener('visibilitychange', () => this.tagUI.fillThumbnails());

        // Listen for fullscreen changes (e.g., when user presses ESC)
        document.addEventListener('fullscreenchange', () => {
            this.handleFullscreenChange();
            this.cameraController.onVideoFullscreenChange();
        });
    }


    saveSettingsToStorage() { this.settingsController.saveToStorage(); }

    openAddCameraDialog() {
        // Ensure inputs are cleared before showing dialog
        this.cameraNameInput.value = '';
        this.cameraUrlInput.value = '';
        // Force a reflow to ensure the cleared values are committed
        void this.cameraNameInput.offsetHeight;
        void this.cameraUrlInput.offsetHeight;
        this.cameraController.setAddSource('phone');
        this.addCameraDialog.classList.add('active');
        // No focus on a touch screen: it would open the keyboard.
        // Synchronously, so it is set before any input starts (a late focus could steal it).
        if (!window.matchMedia('(pointer: coarse)').matches) this.cameraNameInput.focus();
    }

    closeAddCameraDialog() {
        this.addCameraDialog.classList.remove('active');
        this.cameraController.stopPendingPhone();
    }

    openSettingsDialog() { this.settingsController.open(); }

    /** The About dialog: support and imprint. ×, OK, Escape or a click beside it: close. */
    initInfoDialog() {
        const dialog = document.getElementById('infoDialog');
        const close = () => dialog.classList.remove('active');
        document.getElementById('infoBtn').addEventListener('click', () => dialog.classList.add('active'));
        ['infoClose', 'infoOk'].forEach(id => document.getElementById(id).addEventListener('click', close));
        dialog.addEventListener('click', (e) => { if (e.target === dialog) close(); });
        document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && dialog.classList.contains('active')) close(); });
    }
    closeSettingsDialog() { this.settingsController.close(); }

    toggleRecording(cameraId) { return this.recordingController.toggleRecording(cameraId); }
    updateTagButtonVisibility() { return this.recordingController.updateTagButtonVisibility(); }
    tagAllRecordingCameras(label, at, from) { return this.recordingController.tagAllRecordingCameras(label, at, from); }

    saveSettings() { this.settingsController.save(); }

    /**
     * Load the page again (after a new project, an opened project or restored
     * settings). Tests replace it: a real reload would throw away the coverage
     * measured in the page, so this one line cannot be measured.
     */
    /* c8 ignore next 3 */
    reloadPage() {
        window.location.reload();
    }

    /** Remove everything and start fresh. */
    async newProject() {
        if (!(await Modal.confirm('Start a new project? This removes all videos, tags, full videos, cameras and settings.', { ok: 'New project', danger: true }))) return;
        await ProjectFile.reset(this.cacheManager);
        this.showToast('New project. Reloading...');
        setTimeout(() => this.reloadPage(), 1000);
    }

    async exportProject() {
        this.showToast('Exporting project...');
        const { blob, clips } = await ProjectFile.export(this.cacheManager);
        const a = document.createElement('a');
        a.href = URL.createObjectURL(blob);
        a.download = `sports-dashcam-${Utils.formatTimestamp(new Date())}.zip`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 60000);
        this.showToast(`Exported ${clips} videos (${Utils.formatBytes(blob.size)})`);
        return a.download;
    }

    async openProject(file) {
        if (!(await Modal.confirm('Open this project? It replaces all current videos, tags, full videos, cameras and settings.', { ok: 'Open project', danger: true }))) return;
        try {
            const { clips } = await ProjectFile.open(file, this.cacheManager);
            this.showToast(`Opened project with ${clips} videos. Reloading...`);
            setTimeout(() => this.reloadPage(), 1000);
        } catch (error) {
            console.error('Could not open project:', error);
            this.showToast(`Could not open project: ${error.message}`);
        }
    }

    backupSettings() {
        // Collect all application data
        const backup = {
            version: '1.0',
            timestamp: new Date().toISOString(),
            cameras: this.cameraManager.getAllCameras(),
            settings: this.settings
        };

        // Create JSON file
        const dataStr = JSON.stringify(backup, null, 2);
        const dataBlob = new Blob([dataStr], { type: 'application/json' });

        // Generate filename with timestamp
        const date = new Date();
        const filename = `sports-dashcam-backup-${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}${String(date.getDate()).padStart(2, '0')}-${String(date.getHours()).padStart(2, '0')}${String(date.getMinutes()).padStart(2, '0')}.json`;

        // Download the file
        const url = URL.createObjectURL(dataBlob);
        const link = document.createElement('a');
        link.href = url;
        link.download = filename;
        link.click();
        URL.revokeObjectURL(url);

        this.showToast('Settings backed up successfully');
    }

    openRestoreDialog() {
        document.getElementById('restoreFileInput').click();
    }

    async restoreSettingsFromFile(event) {
        const file = event.target.files[0];
        if (!file) return;

        try {
            const text = await file.text();
            const backup = JSON.parse(text);

            // Validate backup structure
            if (!backup.version || !backup.cameras || !backup.settings) {
                throw new Error('Invalid backup file format');
            }

            // Confirm restore
            if (!(await Modal.confirm('This will overwrite all settings, e.g. cameras and hotkeys. Continue?', { ok: 'Restore', danger: true }))) {
                event.target.value = ''; // Reset file input
                return;
            }

            // Restore cameras
            this.cameraManager.cameras = backup.cameras;
            this.cameraManager.saveToStorage();

            // Restore settings
            this.settings = backup.settings;
            this.saveSettingsToStorage();

            // Restore tags
            if (backup.tags) {
                this.tagManager.tags = backup.tags;
                this.tagManager.saveToStorage();
            }

            // Restore full videos
            // (intentionally skipped — existing full videos are preserved)

            this.showToast('Settings restored successfully. Reloading page...');

            // Reload page to apply changes
            setTimeout(() => this.reloadPage(), 1500);
        } catch (error) {
            console.error('Error restoring settings:', error);
            this.showToast('Failed to restore settings: ' + error.message);
        }

        // Reset file input
        event.target.value = '';
    }

    // ========== Settings Tabs ==========

    // Main tabs: icon left of the text. When that does not fit, all tabs
    // show the icon above the text, then smaller. Still too wide: the row scrolls.
    stackMainTabsWhenNarrow() {
        const tabs = document.querySelector('.main-tabs');
        const updateScroll = Utils.makeScrollRow(tabs);
        let lastWidth = -1;
        const check = () => {
            if (tabs.clientWidth === lastWidth) return;
            lastWidth = tabs.clientWidth;
            tabs.classList.remove('stacked', 'compact');
            const tooWide = () => tabs.scrollWidth > tabs.clientWidth;
            tabs.classList.toggle('stacked', tooWide());
            tabs.classList.toggle('compact', tabs.classList.contains('stacked') && tooWide());
            updateScroll();
            Utils.showInScrollRow(tabs.querySelector('.main-tab.active'));
        };
        new ResizeObserver(check).observe(tabs);
        // The icon font may load late and change the width
        document.fonts?.ready.then(() => { lastWidth = -1; check(); });
    }

    switchSettingsTab(tab) { this.settingsController.switchTab(tab); }

    /** `action`: { label, run } for a button in the toast. */
    showToast(message, duration = 3000, action = null) {
        this.toastController.show(message, duration, action);
    }

    // ========== Tags Management ==========


    async confirmDeleteByDate() {
        if (!this.tagUI.deleteDateValue || !this.tagUI.deleteDateType) return;

        const date = this.tagUI.deleteDateValue;
        const type = this.tagUI.deleteDateType;

        this.tagUI.closeDeleteDateDialog();

        if (type === 'tags') {
            await this.tagUI.deleteTagsByDate(date);
        } else if (type === 'videos') {
            await this.fullVideoUI.deleteVideosByDate(date);
        }
    }

    // ========== Wake Lock & Fullscreen ==========

    /**
     * Request wake lock to prevent screen from sleeping
     */
    async requestWakeLock() {
        try {
            if ('wakeLock' in navigator) {
                this.wakeLock = await navigator.wakeLock.request('screen');

                // Re-request wake lock when page becomes visible again
                document.addEventListener('visibilitychange', async () => {
                    if (document.visibilityState === 'visible' && this.wakeLock !== null) {
                        try {
                            this.wakeLock = await navigator.wakeLock.request('screen');
                        } catch (err) {
                            console.error('Failed to re-acquire wake lock:', err);
                        }
                    }
                });
            } else {
                console.warn('Wake Lock API not supported');
            }
        } catch (err) {
            console.error('Wake Lock error:', err);
        }
    }

    /**
     * Toggle fullscreen mode
     */
    // Fullscreen calls ask for { navigationUI: 'hide' }: the browser keeps its bars
    // (e.g. the status bar on tablets) hidden as much as it can.
    async toggleFullscreen() {
        try {
            if (!document.fullscreenElement) {
                // Enter fullscreen
                await document.documentElement.requestFullscreen({ navigationUI: 'hide' });
            } else {
                // Exit fullscreen
                await document.exitFullscreen();
            }
        } catch (err) {
            console.error('Fullscreen error:', err);
        }
    }

    /**
     * Handle fullscreen state changes
     */
    handleFullscreenChange() {
        const fullscreenBtn = document.getElementById('fullscreenBtn');
        const icon = fullscreenBtn.querySelector('.material-icons');

        if (document.fullscreenElement) {
            icon.textContent = 'fullscreen_exit';
            fullscreenBtn.title = 'Exit Fullscreen';
        } else {
            icon.textContent = 'fullscreen';
            fullscreenBtn.title = 'Toggle Fullscreen';
        }
    }

    /**
     * Lock the screen - prevent all interactions except gestures and unlock button
     */
    lockScreen() {
        this.isLocked = true;
        this.lockScreenOverlay.classList.add('active');
        this.lockScreenGestureInfo.textContent = '';

        // Add gesture listeners when locked
        document.addEventListener('mousedown', this.hotkeyController.gestureHandlers.mousedown);
        document.addEventListener('mouseup', this.hotkeyController.gestureHandlers.mouseup);
        document.addEventListener('touchstart', this.hotkeyController.gestureHandlers.touchstart, { passive: false }); // Not passive so we can preventDefault
        document.addEventListener('touchend', this.hotkeyController.gestureHandlers.touchend, { passive: true });
        document.addEventListener('wheel', this.hotkeyController.gestureHandlers.wheel, { passive: false });

    }

    /**
     * Unlock the screen
     */
    unlockScreen() {
        this.isLocked = false;
        this.lockScreenOverlay.classList.remove('active');
        this.lockScreenGestureInfo.textContent = '';

        // Remove gesture listeners when unlocked
        document.removeEventListener('mousedown', this.hotkeyController.gestureHandlers.mousedown);
        document.removeEventListener('mouseup', this.hotkeyController.gestureHandlers.mouseup);
        document.removeEventListener('touchstart', this.hotkeyController.gestureHandlers.touchstart);
        document.removeEventListener('touchend', this.hotkeyController.gestureHandlers.touchend);
        document.removeEventListener('wheel', this.hotkeyController.gestureHandlers.wheel);

        console.log('🔓 Screen unlocked - gesture detection disabled');
    }

    /**
     * Show gesture detection info on lock screen
     */
    showLockScreenGestureInfo(message) {
        if (!this.isLocked) return;

        this.lockScreenGestureInfo.textContent = message;
        this.lockScreenGestureInfo.style.opacity = '1';

        // Fade out after 2 seconds
        setTimeout(() => {
            this.lockScreenGestureInfo.style.opacity = '0.6';
        }, 2000);
    }

    /**
     * Format hotkey for display
     */
    formatHotkeyDisplay(hotkey) {
        if (hotkey.type === 'keyboard') {
            const parts = [];
            if (hotkey.ctrlKey) parts.push('Ctrl');
            if (hotkey.altKey) parts.push('Alt');
            if (hotkey.shiftKey) parts.push('Shift');
            if (hotkey.metaKey) parts.push('Meta');
            parts.push(hotkey.key.toUpperCase());
            return parts.join('+');
        } else if (hotkey.type === 'gesture') {
            if (hotkey.gestureType === 'swipe') {
                return `Swipe ${hotkey.direction}`;
            } else if (hotkey.gestureType === 'multitap') {
                return `${hotkey.taps} Taps`;
            } else if (hotkey.gestureType === 'longpress') {
                return 'Long Press';
            }
        }
        return 'Unknown';
    }

    // ========== Video Player ==========

    /**
     * Full videos: show tag buttons A, B, ... to tag the scene at the
     * playback position, at the same place as in the camera fullscreen.
     * Works for every video the browser can play.
     */
    showPlayerTagButtons(tag, clip) {
        const container = document.getElementById('playerTagButtons');
        container.classList.toggle('hidden', !tag.isFullVideo);
        container.innerHTML = '';
        if (!tag.isFullVideo) return;

        this.settings.enabledTags.forEach(label => {
            const color = SportsDashcamApp.TAG_COLORS[label];
            const button = document.createElement('button');
            button.className = 'timeshift-tag';
            button.textContent = label;
            button.style.backgroundColor = color;
            button.title = `Tag this scene as ${label}. Long press: add details`;
            button.addEventListener('click', () => this.tagFullVideoScene(tag, clip, label));
            // Long press: pick event type, team and players first, at the moment of the press
            TagDetails.attach(this, button, label,
                (at, details) => this.tagFullVideoScene(tag, clip, label, { time: at, details }),
                () => this.playerControls.player.time);
            container.appendChild(button);
        });
    }

    /**
     * Cut the scene around the playback position into a new tag.
     * MJPEG, WebM and MP4 / MOV are cut at once. Other videos (like
     * fragmented MP4) are recorded again, which takes as long as the scene.
     */
    /** Cut [from, to] (s) out of a full-video clip (MJPEG, WebM, MP4). Returns { data, metadata, start, isMjpeg } or null. */
    async cutSceneClip(clip, from, to, label) {
        const isMjpeg = clip.metadata.type === 'mjpeg-full-video';
        if (isMjpeg) {
            const frames = clip.data;
            const fps = frames.length / clip.metadata.duration;
            const first = Math.max(0, Math.floor(from * fps));
            const last = Math.max(first + 1, Math.min(frames.length, Math.ceil(to * fps)));
            const data = frames.slice(first, last);
            const metadata = {
                type: 'mjpeg-sequence',
                frameCount: data.length,
                duration: data.length / fps,
                thumbnail: await this.tagUI.generateThumbnailFromFrame(data[0])
            };
            return { data, metadata, start: first / fps, isMjpeg };
        }
        const cut = String(clip.data.type).includes('webm')
            ? await WebmJoin.cut(clip.data, from, to)
            : await this.cutOrRecordScene(clip.data, from, to, label);
        if (!cut) return null;
        const metadata = {
            type: 'video',
            mimeType: cut.blob.type,
            duration: cut.duration,
            thumbnail: await Utils.thumbnailFromVideoBlob(cut.blob)
        };
        return { data: cut.blob, metadata, start: cut.start, isMjpeg };
    }

    /** Re-cut a tag's stored clip to [begin, end] (s) from its full-video clip. */
    async recutTagClip(tag, sourceClip, begin, end) {
        const result = await this.cutSceneClip(sourceClip, begin, end, tag.label);
        if (!result) return;
        const { data, metadata, isMjpeg } = result;
        await this.cacheManager.storeClip(tag.clipId, sourceClip.cameraId, data, metadata);
        const updated = this.tagManager.updateTag(tag.id, {
            duration: Math.round(metadata.duration * 10) / 10,
            size: isMjpeg ? data.reduce((sum, frame) => sum + frame.size, 0) : data.size,
            isMjpeg,
            frameCount: metadata.frameCount || 0,
            thumbnail: metadata.thumbnail
        });
        this.tagUI.refreshTag(updated);
    }

    async tagFullVideoScene(source, clip, label, { time, details } = {}) {
        const controls = this.playerControls; // the cut can take a while: is it still open after?
        if (time === undefined) time = controls.player.time;
        const pre = this.settings.preTagDuration || 10;
        const post = this.settings.postTagDuration || 2;
        const cut = await this.cutSceneClip(clip, Math.max(0, time - pre), time + post, label);
        if (!cut) return null;
        const { data, metadata, start, isMjpeg } = cut;
        const { thumbnail } = metadata;

        // Real time of the scene: start of the full video + position
        const sceneStart = new Date(new Date(source.timestamp).getTime() + start * 1000);
        const offset = Math.round(time - start);
        const taken = new Set(this.tagManager.getAllTags().map(t => t.filename));
        const base = `${source.cameraName}-${Utils.formatTimestamp(sceneStart)}-at-${offset}s`;
        let filename = base;
        for (let n = 2; taken.has(filename); n++) filename = `${base}-${n}`;

        const clipId = `clip_${clip.cameraId}_${Date.now()}`;
        await this.cacheManager.storeClip(clipId, clip.cameraId, data, metadata);
        // The scene has the field of its full video
        const field = EditorDrawing.calibrationOf(source.clipId);
        if (field) EditorDrawing.storeCalibration(clipId, field);
        const tag = this.tagManager.addTag(clip.cameraId, source.cameraName, {
            filename,
            clipId,
            duration: Math.round(metadata.duration * 10) / 10,
            size: isMjpeg ? data.reduce((sum, frame) => sum + frame.size, 0) : data.size,
            isMjpeg,
            frameCount: metadata.frameCount || 0,
            preTagDuration: offset,
            postTagDuration: Math.max(0, Math.round(metadata.duration - offset)),
            thumbnail,
            label,
            details
        });
        tag.timestamp = sceneStart.toISOString();
        this.tagManager.saveToStorage();
        this.tagUI.renderTag(tag);
        this.tagUI.updateTagsEmptyState();
        // Its mark on the bar at once, not only when the video opens again
        if (this.playerControls === controls) this.renderPlayerTagMarkers(clip, clip.metadata.duration || source.duration);
        this.showToast(`Tagged ${label}: ${filename}`);
        return tag;
    }

    /** Set the field of a video (by clip ID). The open Editor shows it at once. */
    setClipField(clipId, calibration) {
        if (this.editorUI.item && this.editorUI.item.clipId === clipId) {
            this.editorUI.board.setCalibration(calibration);
        } else {
            EditorDrawing.storeCalibration(clipId, calibration);
        }
    }

    /** A new tag or full video gets the field of its camera. */
    inheritField(cameraId, clipId) {
        const camera = this.cameraManager.getCamera(cameraId);
        if (camera && camera.field) EditorDrawing.storeCalibration(clipId, camera.field);
    }

    /** MP4 / MOV: cut at once. If that does not work: record the scene again. */
    async cutOrRecordScene(blob, from, to, label) {
        try {
            // Our own recordings (H.264 from the GPU) are fragmented MP4
            return await Mp4Frag.cut(blob, from, to);
        } catch (error) {
            // Not fragmented: try the normal MP4 cut
        }
        try {
            return await Mp4Cut.cut(blob, from, to);
        } catch (error) {
            console.log('No MP4 cut, recording the scene instead:', error.message);
            return this.recordScene(blob, from, to, label);
        }
    }

    /**
     * Record a scene with SceneRecorder. The tag buttons are off meanwhile,
     * and the pressed one shows the progress. null if it failed.
     */
    async recordScene(blob, from, to, label) {
        const buttons = [...document.querySelectorAll('#playerTagButtons .timeshift-tag')];
        const pressed = buttons.find(b => b.textContent === label);
        buttons.forEach(b => { b.disabled = true; });
        if (pressed) pressed.textContent = `${label} 0%`; // at once, before the first progress
        this.showToast(`Recording scene ${label}...`);
        try {
            return await SceneRecorder.record(blob, from, to, (part) => {
                if (pressed) pressed.textContent = `${label} ${Math.round(part * 100)}%`;
            });
        } catch (error) {
            console.error('Could not record the scene:', error);
            this.showToast('Could not tag this scene');
            return null;
        } finally {
            buttons.forEach(b => { b.disabled = false; });
            if (pressed) pressed.textContent = label;
        }
    }

    /**
     * A click on an item of a list (not on its buttons) plays it.
     */
    watchItemClicks(item, play) {
        item.addEventListener('click', (e) => {
            if (!e.target.closest('.tag-delete, .tag-settings, .tag-item-actions')) play();
        });
    }

    /** "Open in ...": a small menu below the button, QuickEdit or Studio, each also in fullscreen. */
    openInMenu(item, button) {
        const { left, bottom } = button.getBoundingClientRect();
        const entry = (icon, text, view, fullscreen) => ({ icon, text, run: () => this.openIn(item, view, fullscreen) });
        ContextMenu.open([
            entry('video_settings', 'QuickEdit', 'editor', false),
            entry('video_settings', 'QuickEdit (Fullscreen)', 'editor', true),
            entry('analytics', 'Studio', 'studio', false),
            entry('analytics', 'Studio (Fullscreen)', 'studio', true)
        ], left, bottom + 4, button);
    }

    /** `view`: 'editor' (QuickEdit) or 'studio'. Closing its fullscreen goes back to the list. */
    async openIn(item, view, fullscreen) {
        // Into the app's fullscreen again only without a fullscreen next: that would use up the click
        await this.closeVideoPlayer({ backToAppFullscreen: !fullscreen });
        if (fullscreen) await this.editorUI.openFrom(item, item.isFullVideo ? 'fullVideos' : 'tags', null, view);
        else await this.editorUI.open(item, { tab: view });
    }

    static OPENING_MS = 400; // the second click of a double click comes this soon: it does nothing

    /**
     * Play a tag or a full video in fullscreen, at once. It closes at the end
     * (not with "repeat"), with the close button, and when fullscreen ends.
     * No fullscreen (e.g. on an iPhone): the player fills the page.
     */
    /**
     * `at`: start there (s); `playing`: false, it stands still;
     * `onClose(time)`: called with the time when the player closes.
     */
    async openVideoPlayer(tag, { at = null, playing = true, onClose = null } = {}) {
        if (!tag.clipId) {
            console.warn('No clip ID available for this tag');
            return;
        }

        this.endPlayer();
        const { signal } = this.playerEnd = new AbortController();
        const layer = this.playerLayer;
        this.playerItem = tag;
        this.playerOnClose = onClose;
        this.playerContent.innerHTML = '<div class="player-loading"><div class="spinner"></div><span class="player-loading-text"></span></div>';
        document.getElementById('playerTagButtons').classList.add('hidden');
        layer.classList.remove('hidden');
        layer.classList.add('opening');
        setTimeout(() => layer.classList.remove('opening'), SportsDashcamApp.OPENING_MS);
        // Only what is inside of the layer can be seen in fullscreen
        layer.appendChild(document.getElementById('toast'));
        const footer = document.getElementById('appFooter');
        this.footerHome ??= { parent: footer.parentNode, next: footer.nextSibling };
        layer.appendChild(footer);

        // The app may be fullscreen already. It stays so after the video.
        this.playerInAppFullscreen = document.fullscreenElement === document.documentElement;
        this.playerEntered = document.fullscreenElement === layer;
        document.addEventListener('fullscreenchange', () => {
            // Left with Back or Escape: close
            if (document.fullscreenElement === layer) this.playerEntered = true;
            else if (this.playerEntered) this.closeVideoPlayer();
        }, { signal });
        this.enterPlayerFullscreen();

        try {
            // An old MP4 gets its index first: how far, in %
            const loadingText = this.playerContent.querySelector('.player-loading-text');
            const clip = await this.cacheManager.getPlayableClip(tag.clipId, (share) => {
                loadingText.textContent = `Preparing the video ${Math.round(share * 100)}%`;
            });
            if (signal.aborted) return; // closed, or another video opened
            if (!clip) {
                this.showPlayerMessage('Clip not found in cache');
                return;
            }

            this.showPlayerTagButtons(tag, clip);
            this.renderPlayer(clip);
            const { player } = this.playerControls;
            if (at !== null) player.seek(at);
            if (!playing) player.pause();
            if (tag.isFullVideo) this.renderPlayerTagMarkers(clip, clip.metadata.duration || tag.duration);
        } catch (error) {
            console.error('Error loading clip:', error);
            this.showPlayerMessage(`Error loading clip: ${error.message}`);
        }
    }

    async enterPlayerFullscreen() {
        const layer = this.playerLayer;
        try {
            await layer.requestFullscreen({ navigationUI: 'hide' });
            // Closed before fullscreen began
            if (layer.classList.contains('hidden')) await document.exitFullscreen();
            // In fullscreen now, also if its event comes late (Firefox: with the exit at once)
            else this.playerEntered = true;
        } catch (error) {
            console.warn('No fullscreen, the player fills the page:', error.message);
        }
    }

    showPlayerMessage(text) {
        const message = document.createElement('p');
        message.textContent = text;
        this.playerContent.replaceChildren(message);
    }

    /** The picture (a video, or an image for MJPEG) and its controls. It plays at once. */
    renderPlayer(clip) {
        const { signal } = this.playerEnd;
        this.playerContent.innerHTML = Array.isArray(clip.data)
            ? '<img id="playerImage" alt="" draggable="false">'
            : '<video id="videoPlayer" playsinline></video>';
        const media = this.playerContent.firstChild;
        const controls = new FullscreenControls(this.playerLayer, (onUpdate) => EditorUI.createPlayer(clip, media, media, onUpdate, this.cacheManager),
            () => this.closeVideoPlayer());
        // Not an endless wait: say it (the reason is in the console)
        if (media.tagName === 'VIDEO') media.addEventListener('error', () => {
            this.showPlayerMessage(`The video could not play: ${media.error?.message || 'error ' + media.error?.code}. Close it and open it again.`);
        }, { signal });
        this.playerControls = controls;
        signal.addEventListener('abort', () => {
            this.playerControls = null;
            controls.destroy();
        });
        controls.player.play();
    }

    /**
     * Full video player: a marker for each tag in the video, above its bar.
     * A tap jumps to the start of the tag.
     */
    renderPlayerTagMarkers(clip, fallbackDuration) {
        const { markers: holder, player } = this.playerControls;
        const start = Number(clip.metadata.startTime);
        const draw = () => {
            const duration = player.duration || fallbackDuration;
            if (!duration || !Number.isFinite(start)) return;
            const tags = this.tagManager.getAllTags()
                .filter(tag => tag.cameraId === clip.cameraId)
                .map(tag => ({ tag, time: (EditorUI.tagMoment(tag) - start) / 1000 }))
                .filter(({ time }) => time >= 0 && time <= duration);
            holder.innerHTML = '';
            holder.classList.toggle('hidden', tags.length === 0);
            tags.forEach(({ tag, time }) => {
                const label = tag.label || 'A';
                const mark = document.createElement('button');
                mark.className = 'player-tag-marker';
                mark.dataset.tagId = tag.id;
                mark.style.left = `${(time / duration) * 100}%`;
                mark.textContent = label;
                SportsDashcamApp.paintTag(mark, label);
                mark.title = `Tag ${label}: jump to its start. Long press: adjust it`;
                mark.addEventListener('click', (e) => {
                    e.stopPropagation();
                    player.seek(Math.max(0, time - (tag.preTagDuration ?? this.settings.preTagDuration)));
                    this.playerControls?.showTagMoment({ label, time }); // below the bar: before or after it
                });
                ContextMenu.attach(mark, () => this.adjustPlayerTag({ tag, time }, () => this.renderPlayerTagMarkers(clip, fallbackDuration), clip));
                holder.appendChild(mark);
            });
        };
        this.playerControls.onDuration = draw;
        draw();
    }

    /**
     * Long press on a tag marker of the player: the Adjust dialog. Move the
     * tag, delete it, or set its event. `redraw`: the markers again.
     */
    adjustPlayerTag(place, redraw, clip) {
        const controls = this.playerControls;
        const { player } = controls;
        player.pause();
        const done = () => {
            controls.showTagMoment(null); // its time may be another now
            redraw();
        };
        this.editorUI.analysis.adjust.open({ tag: place }, {
            player,
            media: () => this.playerContent.querySelector('video, img'),
            seek: (t) => {
                player.pause();
                player.seek(t);
            },
            saveTag: (tag, change) => {
                const saved = this.tagManager.adjustTag(tag.id, change);
                done();
                if (change.begin !== undefined) this.recutTagClip(saved, clip, change.begin, change.end);
            },
            deleteTag: async (tag) => {
                await this.tagUI.removeTag(tag.id);
                done();
            }
        });
    }

    /** The player closes or gets another video: stop it and free its memory. */
    endPlayer() {
        this.playerEnd?.abort();
    }

    /** Stop the video and leave its fullscreen. The app's own fullscreen stays. */
    async closeVideoPlayer({ backToAppFullscreen = true } = {}) {
        const layer = this.playerLayer;
        if (layer.classList.contains('hidden')) return;
        const time = this.playerControls?.player.time;
        const onClose = this.playerOnClose;
        this.playerOnClose = null;
        this.endPlayer();
        layer.classList.add('hidden');
        this.playerContent.innerHTML = '';
        this.playerItem = null;
        document.body.appendChild(document.getElementById('toast'));
        const { parent, next } = this.footerHome;
        parent.insertBefore(document.getElementById('appFooter'), next);
        if (document.fullscreenElement === layer) await document.exitFullscreen().catch(() => {});
        // The browser left all fullscreen at once (Back on Android): the app goes back in
        if (backToAppFullscreen && this.playerInAppFullscreen && !document.fullscreenElement) {
            document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
        }
        onClose?.(time);
    }

    abortDownload() {
        if (this.downloadAbortController) {
            this.downloadAbortController.abort();
            this.downloadAbortController = null;
        }

        // Hide progress
        const progressContainer = document.getElementById('downloadProgress');
        const downloadBtn = document.getElementById('downloadVideo');
        progressContainer.classList.add('hidden');
        downloadBtn.disabled = false;

        this.showToast('Download cancelled');
    }

    /** Download a tag or full video (from its settings). MJPEG is made into WebM. */
    async downloadVideo(tag) {
        const downloadBtn = document.getElementById('downloadVideo');
        const progressContainer = document.getElementById('downloadProgress');
        const progressBar = document.getElementById('progressBar');
        const progressText = document.getElementById('progressText');

        // Create abort controller for this download
        this.downloadAbortController = new AbortController();
        const signal = this.downloadAbortController.signal;

        try {
            // Disable download button and show progress
            downloadBtn.disabled = true;
            progressContainer.classList.remove('hidden');
            progressBar.style.width = '0%';
            progressText.textContent = 'Preparing download...';

            // Load clip from cache
            const clip = await this.cacheManager.getClip(tag.clipId);

            if (!clip) {
                this.showToast('Video clip not found in cache');
                return;
            }

            const a = document.createElement('a');

            if (tag.isMjpeg && (clip.metadata.type === 'mjpeg-sequence' || clip.metadata.type === 'mjpeg-full-video')) {
                // For MJPEG, create a video from frames
                if (clip.data && clip.data.length > 0) {
                    await this.createVideoFromFrames(clip.data, tag.filename, (progress) => {
                        progressBar.style.width = `${progress}%`;
                        progressText.textContent = `Processing frames: ${Math.round(progress)}%`;
                    }, signal);
                } else {
                    this.showToast('No frames available for download');
                }
            } else {
                // Regular video - download the blob
                progressBar.style.width = '50%';
                progressText.textContent = 'Creating download link...';

                const url = URL.createObjectURL(clip.data);
                const ext = SportsDashcamApp.videoExtension(clip.data);

                progressBar.style.width = '100%';
                progressText.textContent = 'Starting download...';

                a.href = url;
                a.download = `${tag.filename}.${ext}`;
                document.body.appendChild(a);
                a.click();
                document.body.removeChild(a);
                URL.revokeObjectURL(url);
            }

            // Hide progress after a short delay
            setTimeout(() => {
                progressContainer.classList.add('hidden');
                this.downloadAbortController = null;
            }, 1000);
        } catch (error) {
            console.error('Error downloading video:', error);
            // Don't show alert if download was aborted
            if (error.message !== 'Download aborted') {
                this.showToast('Failed to download video');
            }
            progressContainer.classList.add('hidden');
        } finally {
            downloadBtn.disabled = false;
            this.downloadAbortController = null;
        }
    }

    /**
     * Download the raw MJPEG frames exactly as they are stored in the cache,
     * concatenated into a single blob (no transcoding).
     */
    async downloadMjpeg(tag) {
        try {
            const clip = await this.cacheManager.getClip(tag.clipId);

            if (!clip || !clip.data || clip.data.length === 0) {
                this.showToast('No frames available for download');
                return;
            }

            const blob = new Blob(clip.data, { type: 'video/x-motion-jpeg' });
            const url = URL.createObjectURL(blob);

            const a = document.createElement('a');
            a.href = url;
            a.download = `${tag.filename}.mjpeg`;
            document.body.appendChild(a);
            a.click();
            document.body.removeChild(a);
            URL.revokeObjectURL(url);
        } catch (error) {
            console.error('Error downloading MJPEG:', error);
            this.showToast('Failed to download MJPEG');
        }
    }

    /**
     * Create a video file from MJPEG frames
     */
    async createVideoFromFrames(frames, filename, onProgress = null, signal = null) {
        return new Promise(async (resolve, reject) => {
            try {
                // Check if aborted
                if (signal && signal.aborted) {
                    reject(new Error('Download aborted'));
                    return;
                }
                // Create a canvas for rendering frames
                const canvas = document.createElement('canvas');
                const ctx = canvas.getContext('2d');

                // Load first frame to get dimensions
                const firstImg = await this.loadImage(frames[0]);
                canvas.width = firstImg.width;
                canvas.height = firstImg.height;

                // Create video stream from canvas
                const stream = canvas.captureStream(15); // 15 FPS
                const mediaRecorder = new MediaRecorder(stream, {
                    mimeType: 'video/webm;codecs=vp8', // fast, and every browser has it
                    videoBitsPerSecond: 2500000
                });

                const chunks = [];
                mediaRecorder.ondataavailable = (e) => {
                    if (e.data.size > 0) {
                        chunks.push(e.data);
                    }
                };

                mediaRecorder.onstop = () => {
                    stream.getTracks().forEach(t => t.stop());
                    if (signal && signal.aborted) return; // cancelled: no file
                    if (onProgress) onProgress(100);
                    const blob = new Blob(chunks, { type: 'video/webm' });
                    const url = URL.createObjectURL(blob);
                    const a = document.createElement('a');
                    a.href = url;
                    a.download = `${filename}.webm`;
                    document.body.appendChild(a);
                    a.click();
                    document.body.removeChild(a);
                    URL.revokeObjectURL(url);
                    resolve();
                };

                mediaRecorder.onerror = (e) => {
                    stream.getTracks().forEach(t => t.stop());
                    reject(e.error);
                };

                // Start recording
                mediaRecorder.start();

                // Draw frames at 15 FPS (67ms per frame)
                let frameIndex = 0;
                const totalFrames = frames.length;
                const drawFrame = async () => {
                    // Check if aborted
                    if (signal && signal.aborted) {
                        mediaRecorder.stop();
                        reject(new Error('Download aborted'));
                        return;
                    }

                    if (frameIndex < frames.length) {
                        const img = await this.loadImage(frames[frameIndex]);
                        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
                        frameIndex++;

                        // Report progress
                        if (onProgress) {
                            const progress = (frameIndex / totalFrames) * 90; // 0-90%, leave 10% for final processing
                            onProgress(progress);
                        }

                        setTimeout(drawFrame, 67);
                    } else {
                        // All frames drawn, stop recording
                        if (onProgress) onProgress(95);
                        setTimeout(() => {
                            mediaRecorder.stop();
                        }, 100);
                    }
                };

                drawFrame();
            } catch (error) {
                console.error('Error creating video from frames:', error);
                this.showToast('Failed to create video from frames');
                reject(error);
            }
        });
    }

    /**
     * Load an image from a blob
     */
    async loadImage(blob) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            const url = URL.createObjectURL(blob);
            img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
            img.onerror = (error) => { URL.revokeObjectURL(url); reject(error); };
            img.src = url;
        });
    }

    // ========== Sidebar Tabs ==========

    /** Open the tab that was open before the reload. */
    restoreTab() {
        let tab = null;
        try {
            tab = localStorage.getItem(SportsDashcamApp.TAB_KEY);
        } catch (error) {
            // No storage (e.g. private mode): start on Cameras
        }
        if (['cameras', 'tags', 'fullVideos', 'editor', 'studio'].includes(tab)) this.switchTab(tab);
    }

    static TAB_KEY = 'sportsDashcam_activeTab';

    switchTab(tab) {
        try {
            localStorage.setItem(SportsDashcamApp.TAB_KEY, tab);
        } catch (error) {
            // Not saved: fine, only a convenience
        }

        // Remove active class from all tabs
        document.getElementById('camerasTab').classList.remove('active');
        document.getElementById('tagsTab').classList.remove('active');
        document.getElementById('fullVideosTab').classList.remove('active');
        document.getElementById('editorTab').classList.remove('active');
        document.getElementById('studioTab').classList.remove('active');

        // Hide all tab contents
        document.getElementById('camerasTabContent').classList.add('hidden');
        document.getElementById('tagsTabContent').classList.add('hidden');
        document.getElementById('fullVideosTabContent').classList.add('hidden');
        document.getElementById('editorTabContent').classList.add('hidden');
        document.getElementById('studioTabContent').classList.add('hidden');
        if (tab !== 'editor' && tab !== 'studio') this.editorUI.pause();
        // Editor and Studio share the video, tools and controls: they move to the open one
        if (tab === 'editor' || tab === 'studio') this.editorUI.showIn(tab);
        this.activeTab = tab;
        // Tag buttons while recording: not in the Editor
        if (this.recordingController) this.updateTagButtonVisibility();

        // Activate the selected tab
        // Active tab: in full view, also when the tab row scrolls
        requestAnimationFrame(() => Utils.showInScrollRow(document.querySelector('.main-tab.active')));

        if (tab === 'cameras') {
            document.getElementById('camerasTab').classList.add('active');
            document.getElementById('camerasTabContent').classList.remove('hidden');
        } else if (tab === 'tags') {
            document.getElementById('tagsTab').classList.add('active');
            document.getElementById('tagsTabContent').classList.remove('hidden');
        } else if (tab === 'fullVideos') {
            document.getElementById('fullVideosTab').classList.add('active');
            document.getElementById('fullVideosTabContent').classList.remove('hidden');
        } else if (tab === 'editor') {
            document.getElementById('editorTab').classList.add('active');
            document.getElementById('editorTabContent').classList.remove('hidden');
        } else if (tab === 'studio') {
            document.getElementById('studioTab').classList.add('active');
            document.getElementById('studioTabContent').classList.remove('hidden');
        }
    }
}

// Initialize app when DOM is ready.
// "?send=<peerId>" means a phone scanned the QR code: show the sender page instead.
// "?remote=<peerId>": a phone remote (Settings → Remote control).
const startApp = async () => {
    I18n.init(); // the language: also for the phone pages
    const params = new URLSearchParams(location.search);
    const sendTo = params.get('send');
    if (sendTo) {
        window.phoneSenderPage = new PhoneSenderPage(sendTo);
        return;
    }
    const remoteOf = params.get('remote');
    if (remoteOf) {
        window.phoneRemotePage = new PhoneRemotePage(remoteOf);
        return;
    }
    const app = new SportsDashcamApp();
    window.sportsDashcamApp = app; // Make accessible immediately for debugging/tests
    await app.ready; // Wait for initialization to complete
    console.log('SportsDashcamApp ready');
};

// The scripts have "defer": they run before this event.
document.addEventListener('DOMContentLoaded', startApp);
