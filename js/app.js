/**
 * SportsDashcamApp - Main application controller
 * Requires: CameraManager, VideoRecorder, TagManager
 */
class SportsDashcamApp {
    /** Height (px) of the browser's own control bar at the bottom of a video */
    static CONTROL_BAR = 48;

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
        this.videoPlayerDialog = document.getElementById('videoPlayerDialog');
        this.videoPlayer = document.getElementById('videoPlayer');
        this.currentVideoBlob = null;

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
        document.getElementById('cancelSettings').addEventListener('click', () => this.closeSettingsDialog());
        document.getElementById('saveSettings').addEventListener('click', () => this.saveSettings());

        // Settings Tabs
        document.getElementById('generalSettingsTab').addEventListener('click', () => this.switchSettingsTab('general'));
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

        // Video Player Dialog
        document.getElementById('closeVideoPlayer').addEventListener('click', () => this.closeVideoPlayer());
        document.getElementById('closeTagLabelDialog').addEventListener('click', () => this.closeTagLabelDialog());
        document.getElementById('openInEditor').addEventListener('click', () => {
            const item = this.currentVideoBlob; // cleared by closeVideoPlayer()
            this.closeVideoPlayer();
            this.editorUI.open(item);
        });
        document.getElementById('openInStudio').addEventListener('click', () => {
            const item = this.currentVideoBlob;
            this.closeVideoPlayer();
            this.editorUI.open(item, { tab: 'studio' });
        });
        document.getElementById('tagLabelDialog').addEventListener('click', (e) => {
            if (e.target.id === 'tagLabelDialog') this.closeTagLabelDialog();
        });
        document.getElementById('closeVideoPlayerBtn').addEventListener('click', () => this.closeVideoPlayer());
        document.getElementById('downloadVideo').addEventListener('click', () => this.downloadCurrentVideo());
        document.getElementById('downloadMjpeg').addEventListener('click', () => this.downloadCurrentMjpeg());
        document.getElementById('abortDownload').addEventListener('click', () => this.abortDownload());
        document.getElementById('deleteVideoPlayer').addEventListener('click', () => this.deleteCurrentVideo());
        this.videoPlayerDialog.addEventListener('click', (e) => {
            if (e.target === this.videoPlayerDialog) this.closeVideoPlayer();
        });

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
    // show the icon above the text. Still too wide: the row scrolls.
    stackMainTabsWhenNarrow() {
        const tabs = document.querySelector('.main-tabs');
        const updateScroll = Utils.makeScrollRow(tabs);
        let lastWidth = -1;
        const check = () => {
            if (tabs.clientWidth === lastWidth) return;
            lastWidth = tabs.clientWidth;
            tabs.classList.remove('stacked');
            const tooWide = tabs.scrollWidth > tabs.clientWidth;
            tabs.classList.toggle('stacked', tooWide);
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

    buildSpeedControlPanelHTML(prefix) {
        return `
            <div style="position: relative;">
                <button id="${prefix}SpeedBtn" class="mjpeg-control-btn" title="Playback speed" style="min-width: 60px; font-size: 12px; font-weight: bold;">
                    <span id="${prefix}SpeedLabel">1.0x</span>
                </button>
                <div class="speed-control-panel hidden" id="${prefix}SpeedPanel" style="position: absolute; bottom: 100%; left: 0; margin-bottom: 8px; background: rgba(0,0,0,0.95); border: 1px solid rgba(255,255,255,0.2); border-radius: 8px; padding: 16px; box-shadow: 0 4px 12px rgba(0,0,0,0.5); z-index: 1000; min-width: 300px;">
                    <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 12px;">
                        <span style="font-size: 14px; font-weight: 500; color: white;">Playback Speed</span>
                        <button id="${prefix}SpeedReset" style="background: rgba(255,255,255,0.1); border: 1px solid rgba(255,255,255,0.2); border-radius: 4px; color: white; font-size: 11px; padding: 4px 8px; cursor: pointer; transition: all 0.2s;">Reset</button>
                    </div>
                    <div style="display: flex; align-items: center; gap: 8px; margin-bottom: 8px;">
                        <button class="mjpeg-control-btn" id="${prefix}SpeedDecrease" style="width: 32px; height: 32px;">
                            <span class="material-icons" style="font-size: 18px;">remove</span>
                        </button>
                        <div style="flex: 1; position: relative;">
                            <div id="${prefix}SliderTrack" style="height: 6px; background: rgba(255,255,255,0.2); border-radius: 3px; position: relative; overflow: hidden;">
                                <div id="${prefix}SliderFill" style="height: 100%; background: #4CAF50; width: 44.4%; transition: width 0.1s;"></div>
                            </div>
                            <input type="range" id="${prefix}SpeedSlider" min="0.2" max="2" step="0.1" value="1" style="position: absolute; top: -3px; left: 0; width: 100%; height: 12px; opacity: 0; cursor: pointer;">
                            <div id="${prefix}SliderThumb" style="position: absolute; top: -3px; left: 44.4%; transform: translateX(-50%); width: 12px; height: 12px; background: white; border-radius: 50%; box-shadow: 0 2px 4px rgba(0,0,0,0.3); pointer-events: none; transition: left 0.1s;"></div>
                        </div>
                        <button class="mjpeg-control-btn" id="${prefix}SpeedIncrease" style="width: 32px; height: 32px;">
                            <span class="material-icons" style="font-size: 18px;">add</span>
                        </button>
                    </div>
                    <div style="display: flex; justify-content: space-between; font-size: 11px; color: rgba(255,255,255,0.6); margin-bottom: 8px;">
                        <span>0.2x</span>
                        <span>2.0x</span>
                    </div>
                    <div style="text-align: center; font-size: 16px; font-weight: 500; color: #4CAF50;" id="${prefix}SpeedValue">1.0x</div>
                </div>
            </div>`;
    }

    /**
     * Full videos: show tag buttons A, B, ... to tag the scene at the
     * playback position. Works for every video the browser can play.
     */
    showPlayerTagButtons(tag, clip) {
        const container = document.getElementById('playerTagButtons');
        container.classList.toggle('hidden', !tag.isFullVideo);
        container.innerHTML = '';
        if (!tag.isFullVideo) return;

        const legend = document.createElement('div');
        legend.className = 'player-tag-legend';
        legend.textContent = 'Press a tag button to tag the scene at this position of the video.';
        container.appendChild(legend);

        this.settings.enabledTags.forEach(label => {
            const color = SportsDashcamApp.TAG_COLORS[label];
            const button = document.createElement('button');
            button.className = 'player-tag-btn';
            button.textContent = label;
            button.style.backgroundColor = color;
            button.title = `Tag this scene as ${label}`;
            button.addEventListener('click', () => this.tagFullVideoScene(tag, clip, label));
            container.appendChild(button);
        });
    }

    /**
     * Cut the scene around the playback position into a new tag.
     * MJPEG, WebM and MP4 / MOV are cut at once. Other videos (like
     * fragmented MP4) are recorded again, which takes as long as the scene.
     */
    async tagFullVideoScene(source, clip, label) {
        const isMjpeg = clip.metadata.type === 'mjpeg-full-video';
        const time = isMjpeg ? this.mjpegTime() : this.videoPlayer.currentTime;
        const pre = this.settings.preTagDuration || 10;
        const post = this.settings.postTagDuration || 2;

        let data, metadata, start, thumbnail;
        if (isMjpeg) {
            const frames = clip.data;
            const fps = frames.length / clip.metadata.duration;
            const first = Math.max(0, Math.floor((time - pre) * fps));
            const last = Math.min(frames.length, Math.ceil((time + post) * fps));
            data = frames.slice(first, last);
            start = first / fps;
            metadata = { type: 'mjpeg-sequence', frameCount: data.length, duration: data.length / fps };
            thumbnail = await this.tagUI.generateThumbnailFromFrame(data[0]);
        } else {
            const cut = String(clip.data.type).includes('webm')
                ? await WebmJoin.cut(clip.data, Math.max(0, time - pre), time + post)
                : await this.cutOrRecordScene(clip.data, Math.max(0, time - pre), time + post, label);
            if (!cut) return null;
            data = cut.blob;
            start = cut.start;
            metadata = { type: 'video', mimeType: data.type, duration: cut.duration };
            thumbnail = await Utils.thumbnailFromVideoBlob(data);
        }
        metadata.thumbnail = thumbnail;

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
            label
        });
        tag.timestamp = sceneStart.toISOString();
        this.tagManager.saveToStorage();
        this.tagUI.renderTag(tag);
        this.tagUI.updateTagsEmptyState();
        this.showToast(`Tagged ${label}: ${filename}`);
        return tag;
    }

    /** Set the field of a video (by clip ID). The open Editor shows it at once. */
    setClipField(clipId, calibration) {
        if (this.editorUI.item && this.editorUI.item.clipId === clipId) {
            this.editorUI.drawing.setCalibration(calibration);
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
        const buttons = [...document.querySelectorAll('#playerTagButtons .player-tag-btn')];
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

    /** The tag or full video record behind the player. */
    playerRecord(item) {
        return item.isFullVideo
            ? this.fullVideoManager.getAllFullVideos().find(v => v.id === item.fullVideoId)
            : this.tagManager.getTag(item.id);
    }

    /** "Labels:" in the player info: show, add and remove free-text labels. */
    renderPlayerLabels(item) {
        const info = document.querySelector('.video-player-content .video-player-info');
        const record = this.playerRecord(item);
        const labels = record.labels || [];
        const known = Utils.allLabels([...this.tagManager.getAllTags(), ...this.fullVideoManager.getAllFullVideos()], this.settings.labels);

        const row = document.createElement('div');
        row.className = 'player-labels';
        row.innerHTML = `
            <strong>Labels:</strong>
            ${labels.map(l => `<span class="label-chip">${Utils.escapeHtml(l)}<button class="label-remove" data-label="${Utils.escapeHtml(l)}" title="Remove label">×</button></span>`).join('')}
            <input type="text" class="label-input" id="playerLabelInput" placeholder="Add label" list="playerLabelSuggestions">
            <datalist id="playerLabelSuggestions">${known.map(l => `<option value="${Utils.escapeHtml(l)}">`).join('')}</datalist>
        `;
        info.querySelector('.player-labels')?.remove();
        info.appendChild(row);

        row.querySelectorAll('.label-remove').forEach(button => {
            button.addEventListener('click', () => this.setLabels(item, labels.filter(l => l !== button.dataset.label)));
        });
        const input = row.querySelector('.label-input');
        input.addEventListener('keydown', (e) => {
            if (e.key !== 'Enter') return;
            const label = input.value.trim();
            const exists = labels.some(l => l.toLowerCase() === label.toLowerCase());
            if (label && !exists) this.setLabels(item, [...labels, label]);
            input.value = '';
        });
    }

    /**
     * Rename the video of the player (tag or full video): the list item, the
     * player title and the Editor (if it has this video open).
     * Its date stays: the lists and "delete this date" use the time, not the name.
     */
    async renameItem(item) {
        const name = await Modal.prompt('', { title: 'Rename video', value: item.filename, ok: 'Rename' });
        const filename = name === null ? '' : name.trim();
        if (!filename || filename === item.filename) return;
        if (item.isFullVideo) {
            const video = this.playerRecord(item);
            video.filename = filename;
            this.fullVideoManager.saveToStorage();
            const el = document.getElementById(`fullvideo-${video.id}`);
            if (el) el.replaceWith(this.fullVideoUI.createFullVideoItem(video));
            this.fullVideoUI.applyLabelFilters();
        } else {
            this.tagManager.updateTag(item.id, { filename });
            const el = document.getElementById(`tag-${item.id}`);
            if (el) el.replaceWith(this.tagUI.createTagItem(this.tagManager.getTag(item.id)));
            this.tagUI.applyTagFilters();
        }
        item.filename = filename;
        const title = document.querySelector('#videoPlayerTitle .player-title-name');
        if (title) title.textContent = filename;
        this.editorUI.renamed(item.clipId, filename);
        this.showToast(`Renamed to ${filename}`);
    }

    /** Save labels, then update the list item, the filters and the player. */
    setLabels(item, labels) {
        if (item.isFullVideo) {
            const video = this.playerRecord(item);
            video.labels = labels;
            this.fullVideoManager.saveToStorage();
            const el = document.getElementById(`fullvideo-${video.id}`);
            if (el) el.replaceWith(this.fullVideoUI.createFullVideoItem(video));
            this.fullVideoUI.refreshLabelFilters();
            this.fullVideoUI.applyLabelFilters();
        } else {
            this.tagManager.updateTag(item.id, { labels });
            const el = document.getElementById(`tag-${item.id}`);
            if (el) el.replaceWith(this.tagUI.createTagItem(this.tagManager.getTag(item.id)));
            this.tagUI.applyTagFilters();
        }
        this.renderPlayerLabels(item);
        document.getElementById('playerLabelInput').focus();
    }

    /** Dialog to change the category (A, B, ...) of a tag. */
    openTagLabelDialog(tag) {
        const options = document.getElementById('tagLabelOptions');
        const current = tag.label || 'A';
        options.innerHTML = '';
        Object.entries(SportsDashcamApp.TAG_COLORS).forEach(([label, color]) => {
            // Letters switched off are shown only if the tag uses one
            if (!this.isTagEnabled(label) && label !== current) return;
            const button = document.createElement('button');
            button.className = 'player-tag-btn' + (label === current ? ' current' : '');
            button.textContent = label;
            button.style.backgroundColor = color;
            button.title = `Label ${label}`;
            button.addEventListener('click', () => this.changeTagLabel(tag, label));
            options.appendChild(button);
        });
        document.getElementById('tagLabelDialog').classList.add('active');
    }

    closeTagLabelDialog() {
        document.getElementById('tagLabelDialog').classList.remove('active');
    }

    /** Save the new label. Update the player badge and the tag list. */
    changeTagLabel(tag, label) {
        this.tagManager.updateTag(tag.id, { label });
        tag.label = label;

        const badge = document.querySelector('#videoPlayerTitle .tag-category-indicator');
        badge.textContent = label;
        badge.style.backgroundColor = SportsDashcamApp.TAG_COLORS[label];
        badge.title = `Category ${label} (click to change)`;

        const item = document.getElementById(`tag-${tag.id}`);
        if (item) item.replaceWith(this.tagUI.createTagItem(this.tagManager.getTag(tag.id)));
        this.tagUI.applyTagFilters();

        this.closeTagLabelDialog();
        this.showToast(`Category changed to ${label}`);
    }

    /**
     * Full videos: the Download buttons go below the video info, so the
     * actions (with the tag buttons) take less room. Else: in the actions.
     */
    placeDownloadButtons(belowInfo) {
        const buttons = ['downloadVideo', 'downloadMjpeg'].map(id => document.getElementById(id));
        if (belowInfo) {
            const box = document.createElement('div');
            box.className = 'player-downloads';
            box.append(...buttons);
            document.querySelector('.video-player-content').appendChild(box);
        } else {
            const openInEditor = document.getElementById('openInEditor');
            buttons.forEach(button => openInEditor.before(button));
        }
    }

    static DOUBLE_MS = 350; // a second click this soon: a double click

    /**
     * An item of a list (not its buttons). Click: its details. Double click:
     * play it in fullscreen. So a click waits a moment for a second one:
     * that one would hit the details.
     */
    watchItemClicks(item, details, play) {
        let timer = null;
        item.addEventListener('click', (e) => {
            if (e.target.closest('.tag-delete, .tag-settings, .tag-item-actions')) return;
            if (timer) {
                clearTimeout(timer);
                timer = null;
                play();
                return;
            }
            timer = setTimeout(() => {
                timer = null;
                details();
            }, SportsDashcamApp.DOUBLE_MS);
        });
    }

    /**
     * Play a tag once in fullscreen, with the same controls as the player
     * (e.g. click on the video: pause). The player dialog opens hidden, its
     * video goes fullscreen and plays. At the end, or when the user leaves
     * fullscreen, the dialog closes again. Without fullscreen: the dialog shows.
     */
    async playInFullscreen(tag) {
        const dialog = this.videoPlayerDialog;
        dialog.classList.add('fullscreen-only');
        await this.openVideoPlayer(tag);
        const video = document.getElementById('videoPlayer');
        const mjpeg = document.getElementById('mjpegPlayerContainer');
        // A video gets our own bar (pin, stay open): the browser's bar cannot
        let wrapper = null;
        let controls = null;
        if (video) {
            wrapper = document.createElement('div');
            wrapper.className = 'fsc-wrapper';
            wrapper.id = 'videoPlayerFullscreen';
            video.parentNode.insertBefore(wrapper, video);
            wrapper.appendChild(video);
            video.controls = false;
            controls = new FullscreenControls(wrapper, video, () => document.exitFullscreen().catch(() => {}), async () => {
                // Close the player, then the same video in the Editor, in fullscreen.
                // Closing the Editor goes back to the list.
                await done();
                await this.editorUI.openFrom(tag, tag.isFullVideo ? 'fullVideos' : 'tags');
            });
        }
        const target = mjpeg || wrapper;
        // The app may be fullscreen already. It stays so after the tag.
        const appFullscreen = Boolean(document.fullscreenElement);
        const entered = new Promise(resolve => {
            // Slow devices: no event in time, but maybe fullscreen anyway
            const timer = setTimeout(() => resolve(Boolean(target) && document.fullscreenElement === target), 3000);
            document.addEventListener('fullscreenchange', () => {
                clearTimeout(timer);
                resolve(Boolean(target) && document.fullscreenElement === target);
            }, { once: true });
        });
        // Back to the normal player: its own bar again
        const unwrap = () => {
            if (!controls) return;
            controls.destroy();
            wrapper.replaceWith(video);
            video.controls = true;
            controls = null;
        };
        if (mjpeg) document.getElementById('mjpegFullscreenBtn').click(); // the player's own fullscreen
        else if (video) wrapper.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
        if (!(video || mjpeg) || !(await entered)) {
            unwrap();
            dialog.classList.remove('fullscreen-only');
            return;
        }

        // At the end: close. With "repeat" a video loops (no end); MJPEG starts again.
        const ended = () => {
            if (mjpeg && FullscreenControls.stored(FullscreenControls.REPEAT_KEY)) {
                document.getElementById('mjpegFirst').click();
                document.getElementById('mjpegPlayPause').click();
                return;
            }
            done();
        };
        const done = async () => {
            document.removeEventListener('fullscreenchange', onChange);
            if (video) video.removeEventListener('ended', ended);
            // Only the video leaves fullscreen: the app's fullscreen comes back.
            // First leave, then take the wrapper away: a removed fullscreen
            // element would end all fullscreen, also the app's.
            if (document.fullscreenElement === target) await document.exitFullscreen().catch(() => {});
            unwrap();
            this.closeVideoPlayer();
            dialog.classList.remove('fullscreen-only');
            // The browser left all fullscreen at once (Back on Android): the app goes back in
            if (appFullscreen && !document.fullscreenElement) {
                document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
            }
        };
        // The video left fullscreen (its exit button, Back, Escape)
        const onChange = () => { if (document.fullscreenElement !== target) done(); };
        document.addEventListener('fullscreenchange', onChange);
        if (video) {
            video.addEventListener('ended', ended);
            video.play().catch(() => {});
        } else {
            this.onPlayerEnded = ended;
            const playButton = document.getElementById('mjpegPlayPause');
            if (playButton.title === 'Play') playButton.click();
        }
    }

    /**
     * A tap (or click) anywhere on the video plays or pauses it, also on
     * phones: there a tap sends no click and only showed the controls.
     * The browser's own control bar at the bottom works as before.
     */
    tapToPlay(video) {
        let down = null;
        video.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY }; });
        video.addEventListener('pointerup', (e) => {
            const start = down;
            down = null;
            // In fullscreen our own bar counts the taps (double tap jumps)
            if (video.closest('.fsc-wrapper')) return;
            // Moved: scrolling, not a tap
            if (!start || Math.hypot(e.clientX - start.x, e.clientY - start.y) > 10) return;
            if (e.clientY > video.getBoundingClientRect().bottom - SportsDashcamApp.CONTROL_BAR) return;
            // A click is toggled by the browser itself (its click comes right after):
            // then do nothing, else both toggles would cancel out
            const wasPaused = video.paused;
            setTimeout(() => {
                if (video.paused === wasPaused) {
                    if (wasPaused) video.play().catch(() => {});
                    else video.pause();
                }
                // The browser's own ⋮ menu stayed open: build its controls again, that closes it
                video.controls = false;
                video.controls = true;
            }, 0);
        });
    }

    async openVideoPlayer(tag) {
        if (!tag.clipId) {
            console.warn('No clip ID available for this tag');
            return;
        }

        this.currentVideoBlob = tag;

        // Update title with category badge
        const titleElement = document.getElementById('videoPlayerTitle');
        const category = tag.label || 'A';
        const categoryColor = SportsDashcamApp.TAG_COLORS[category] || '#999';

        // Full videos have no tag category: no badge
        const badge = tag.isFullVideo ? '' : `
                <div class="tag-category-indicator" style="background-color: ${categoryColor};" title="Category ${category} (click to change)">
                    ${category}
                </div>`;
        titleElement.innerHTML = `
            <div style="display: flex; align-items: center; gap: 12px;">${badge}
                <span class="player-title-name" title="Click to rename">${Utils.escapeHtml(tag.filename)}</span>
            </div>
        `;
        const badgeEl = titleElement.querySelector('.tag-category-indicator');
        if (badgeEl) badgeEl.addEventListener('click', () => this.openTagLabelDialog(tag));
        titleElement.querySelector('.player-title-name').addEventListener('click', () => this.renameItem(tag));

        const date = new Date(tag.timestamp);
        const playerContent = document.querySelector('.video-player-content');
        this.placeDownloadButtons(false); // back in the actions before the content is replaced

        // Show loading
        playerContent.innerHTML = `
            <div style="text-align: center; padding: 40px;">
                <div class="spinner"></div>
                <p>Loading clip...</p>
            </div>
        `;
        this.videoPlayerDialog.classList.add('active');

        try {
            // Load clip from cache
            const clip = await this.cacheManager.getClip(tag.clipId);

            if (!clip) {
                playerContent.innerHTML = `
                    <div style="text-align: center; padding: 40px;">
                        <p>Clip not found in cache</p>
                    </div>
                `;
                return;
            }

            const isMjpegClip = tag.isMjpeg && (clip.metadata.type === 'mjpeg-sequence' || clip.metadata.type === 'mjpeg-full-video');
            document.getElementById('downloadMjpeg').classList.toggle('hidden', !isMjpegClip);
            // The real format: MP4 (H.264, most tablets) or WebM; MJPEG is made into WebM
            document.getElementById('downloadVideoType').textContent = isMjpegClip ? 'webm' : SportsDashcamApp.videoExtension(clip.data);
            this.showPlayerTagButtons(tag, clip);

            if (isMjpegClip) {
                // Show MJPEG sequence player
                this.renderMjpegPlayer(clip, tag, date, playerContent);
            } else {
                // Show regular video player
                const videoUrl = URL.createObjectURL(clip.data);
                playerContent.innerHTML = `
                    <div style="position: relative; background: #000; border-radius: 8px;">
                        <video id="videoPlayer" controls autoplay style="width: 100%; max-height: 70vh; background: #000; border-radius: 8px 8px 0 0;">
                            Your browser does not support video playback.
                        </video>
                        <div class="player-tag-markers player-tag-markers-video hidden" id="videoTagMarkers"></div>
                        <div style="background: rgba(0,0,0,0.8); padding: 12px; border-radius: 0 0 8px 8px; color: white; display: flex; align-items: center; gap: 12px;">
                            ${this.buildSpeedControlPanelHTML('video')}
                        </div>
                    </div>
                    <div class="video-player-info">
                        <p><strong>Camera:</strong> ${Utils.escapeHtml(tag.cameraName)}</p>
                        <p><strong>Time:</strong> ${Utils.formatTime(date)} - ${Utils.formatDate(date)}</p>
                        <p><strong>Duration:</strong> ${tag.duration}s${tag.preTagDuration !== undefined ? ` (-${tag.preTagDuration}s / +${tag.postTagDuration}s)` : ''}</p>
                    </div>
                `;
                this.videoPlayer = document.getElementById('videoPlayer');
                this.videoPlayer.src = videoUrl;
                this.tapToPlay(this.videoPlayer);

                // Setup speed control for regular video
                this.setupVideoSpeedControl();
            }
            if (tag.isFullVideo) {
                const player = this.videoPlayer;
                const seek = isMjpegClip ? this.mjpegSeek : (time) => { player.currentTime = time; };
                const duration = isMjpegClip ? clip.metadata.duration : (clip.metadata.duration || tag.duration);
                this.renderPlayerTagMarkers(clip, duration, seek, document.getElementById(isMjpegClip ? 'mjpegTagMarkers' : 'videoTagMarkers'));
            }
            this.renderPlayerLabels(tag);
            if (tag.isFullVideo) this.placeDownloadButtons(true);
        } catch (error) {
            console.error('Error loading clip:', error);
            playerContent.innerHTML = `
                <div style="text-align: center; padding: 40px;">
                    <p>Error loading clip: ${error.message}</p>
                </div>
            `;
        }
    }

    /**
     * Full video player: a marker for each tag in the video, above its bar.
     * A tap jumps to the start of the tag.
     */
    renderPlayerTagMarkers(clip, duration, seek, holder) {
        const start = Number(clip.metadata.startTime);
        if (!holder || !duration || !Number.isFinite(start)) return;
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
            mark.title = `Tag ${label}: jump to its start`;
            mark.textContent = label;
            SportsDashcamApp.paintTag(mark, label);
            mark.addEventListener('click', (e) => {
                e.stopPropagation();
                seek(Math.max(0, time - (tag.preTagDuration ?? this.settings.preTagDuration)));
            });
            holder.appendChild(mark);
        });
    }

    renderMjpegPlayer(clip, tag, date, playerContent) {
        const frames = clip.data;
        let currentFrame = 0;
        // Use actual duration from clip metadata (67ms per frame)
        const duration = clip.metadata.duration || (frames.length * 0.067);
        // Playback position in seconds, for tagging a scene
        this.mjpegTime = () => (currentFrame / frames.length) * duration;

        playerContent.innerHTML = `
            <div id="mjpegPlayerContainer" style="position: relative; background: #000;">
                <img id="mjpegPlayer" style="width: 100%; max-height: 70vh; object-fit: contain; background: #000; border-radius: 8px 8px 0 0; transition: transform 0.3s ease;">
                <button id="mjpegRotateBtn" style="position: absolute; top: 10px; right: 10px; background: rgba(0,0,0,0.6); border: none; border-radius: 50%; width: 48px; height: 48px; color: white; cursor: pointer; display: none; z-index: 10;">
                    <span class="material-icons">screen_rotation</span>
                </button>
                <div id="mjpegControls" style="background: rgba(0,0,0,0.8); padding: 12px; border-radius: 0 0 8px 8px; color: white;">
                    <div class="player-tag-markers hidden" id="mjpegTagMarkers"></div>
                    <div id="mjpegProgressContainer" style="width: 100%; height: 24px; background: rgba(255,255,255,0.2); border-radius: 4px; cursor: pointer; margin-bottom: 12px; position: relative; display: flex; align-items: center; user-select: none;">
                        <div id="mjpegProgressBar" style="width: 0%; height: 100%; background: #4CAF50; border-radius: 4px; position: absolute; left: 0; top: 0; pointer-events: none;"></div>
                        <div id="mjpegProgressThumb" style="position: absolute; top: 50%; transform: translate(-50%, -50%); width: 20px; height: 20px; background: white; border-radius: 50%; left: 0%; box-shadow: 0 2px 4px rgba(0,0,0,0.3); pointer-events: none;"></div>
                        <div id="mjpegProgressTime" style="position: absolute; left: 50%; transform: translateX(-50%); font-size: 11px; font-weight: bold; text-shadow: 0 1px 2px rgba(0,0,0,0.8); z-index: 1; white-space: nowrap; pointer-events: none;">0.0s (Frame 1/${frames.length})</div>
                        <div id="mjpegEndTime" style="position: absolute; right: 8px; font-size: 11px; font-weight: bold; text-shadow: 0 1px 2px rgba(0,0,0,0.8); z-index: 1; white-space: nowrap; pointer-events: none;">0:00 (Frame ${frames.length})</div>
                    </div>
                    <div style="display: flex; align-items: center; gap: 8px; justify-content: space-between;">
                        ${this.buildSpeedControlPanelHTML('mjpeg')}
                        <div style="display: flex; align-items: center; gap: 8px; flex: 1; justify-content: center;">
                            <button id="mjpegFirst" class="mjpeg-control-btn" title="Go to first frame">
                                <span class="material-icons">first_page</span>
                            </button>
                            <button id="mjpegPrev1s" class="mjpeg-control-btn" title="Previous 1 second">
                                <span style="font-size: 12px; font-weight: bold;">-1s</span>
                            </button>
                            <button id="mjpegPrev10" class="mjpeg-control-btn" title="Previous 10 frames">
                                <span class="material-icons">fast_rewind</span>
                            </button>
                            <button id="mjpegPrevFrame" class="mjpeg-control-btn" title="Previous frame">
                                <span class="material-icons">chevron_left</span>
                            </button>
                            <button id="mjpegPlayPause" class="mjpeg-control-btn mjpeg-play-btn" title="Play">
                                <span class="material-icons">play_arrow</span>
                            </button>
                            <button id="mjpegNextFrame" class="mjpeg-control-btn" title="Next frame">
                                <span class="material-icons">chevron_right</span>
                            </button>
                            <button id="mjpegNext10" class="mjpeg-control-btn" title="Next 10 frames">
                                <span class="material-icons">fast_forward</span>
                            </button>
                            <button id="mjpegNext1s" class="mjpeg-control-btn" title="Next 1 second">
                                <span style="font-size: 12px; font-weight: bold;">+1s</span>
                            </button>
                            <button id="mjpegLast" class="mjpeg-control-btn" title="Go to last frame">
                                <span class="material-icons">last_page</span>
                            </button>
                        </div>
                        <button id="mjpegRepeatBtn" class="mjpeg-control-btn" title="Repeat in fullscreen: play again at the end">
                            <span class="material-icons">repeat</span>
                        </button>
                        <button id="mjpegFullscreenBtn" class="mjpeg-control-btn" title="Fullscreen" style="margin-left: 8px;">
                            <span class="material-icons">fullscreen</span>
                        </button>
                    </div>
                </div>
            </div>
            <div class="video-player-info">
                <p><strong>Type:</strong> MJPEG Sequence</p>
                <p><strong>Camera:</strong> ${Utils.escapeHtml(tag.cameraName)}</p>
                <p><strong>Time:</strong> ${Utils.formatTime(date)} - ${Utils.formatDate(date)}</p>
                <p><strong>Frames:</strong> ${frames.length}</p>
                <p><strong>Duration:</strong> ${duration}s</p>
            </div>
        `;

        const imgElement = document.getElementById('mjpegPlayer');
        const playPauseBtn = document.getElementById('mjpegPlayPause');
        const playPauseIcon = playPauseBtn.querySelector('.material-icons');
        const progressBar = document.getElementById('mjpegProgressBar');
        const progressThumb = document.getElementById('mjpegProgressThumb');
        const progressContainer = document.getElementById('mjpegProgressContainer');
        const progressTime = document.getElementById('mjpegProgressTime');
        const endTime = document.getElementById('mjpegEndTime');
        const playerContainer = document.getElementById('mjpegPlayerContainer');
        const controlsPanel = document.getElementById('mjpegControls');
        const fullscreenBtn = document.getElementById('mjpegFullscreenBtn');
        // Repeat in "play in fullscreen" (kept, like in the video bar)
        const repeatBtn = document.getElementById('mjpegRepeatBtn');
        const showRepeat = () => repeatBtn.classList.toggle('active', FullscreenControls.stored(FullscreenControls.REPEAT_KEY));
        repeatBtn.addEventListener('click', () => {
            FullscreenControls.store(FullscreenControls.REPEAT_KEY, !FullscreenControls.stored(FullscreenControls.REPEAT_KEY));
            showRepeat();
        });
        showRepeat();
        const rotateBtn = document.getElementById('mjpegRotateBtn');
        const speedBtn = document.getElementById('mjpegSpeedBtn');
        const speedPanel = document.getElementById('mjpegSpeedPanel');
        const speedLabel = document.getElementById('mjpegSpeedLabel');
        const speedValue = document.getElementById('mjpegSpeedValue');
        const speedSlider = document.getElementById('mjpegSpeedSlider');
        const speedIncrease = document.getElementById('mjpegSpeedIncrease');
        const speedDecrease = document.getElementById('mjpegSpeedDecrease');
        const speedReset = document.getElementById('mjpegSpeedReset');
        let playing = false;
        let playInterval = null;
        let currentRotation = 0;
        let isFullscreen = false;
        let playbackSpeed = 1.0;
        const baseFrameInterval = 67; // Base interval: 67ms for 15 FPS

        const formatTime = (seconds) => {
            const mins = Math.floor(seconds / 60);
            const secs = (seconds % 60).toFixed(1);
            return mins > 0 ? `${mins}:${secs.padStart(4, '0')}` : `${secs}s`;
        };

        // Set end time display
        endTime.textContent = `${formatTime(duration)} (Frame ${frames.length})`;

        const showFrame = (index) => {
            // Clamp index to valid range
            currentFrame = Math.max(0, Math.min(index, frames.length - 1));

            if (frames[currentFrame]) {
                const url = URL.createObjectURL(frames[currentFrame]);
                imgElement.src = url;

                // Calculate current time based on frame position
                const currentTime = (currentFrame / frames.length) * duration;

                // Update progress bar
                const progress = (currentFrame / (frames.length - 1)) * 100;
                progressBar.style.width = `${progress}%`;
                progressThumb.style.left = `${progress}%`;

                // Update progress time display
                progressTime.textContent = `${formatTime(currentTime)} (Frame ${currentFrame + 1}/${frames.length})`;
            }
        };

        // Jump to a time (s), e.g. from a tag marker
        this.mjpegSeek = (seconds) => showFrame(Math.round((seconds / duration) * frames.length));

        // Adaptive controls positioning based on orientation
        const updateControlsPosition = () => {
            const isLandscape = window.innerWidth > window.innerHeight;

            if (isFullscreen && isLandscape) {
                // Overlay controls in fullscreen landscape
                controlsPanel.style.position = 'absolute';
                controlsPanel.style.bottom = '0';
                controlsPanel.style.left = '0';
                controlsPanel.style.right = '0';
                controlsPanel.style.borderRadius = '0';
                imgElement.style.maxHeight = '100vh';
                imgElement.style.height = '100vh';
                imgElement.style.borderRadius = '0';
            } else {
                // Normal positioning
                controlsPanel.style.position = 'relative';
                controlsPanel.style.bottom = 'auto';
                controlsPanel.style.left = 'auto';
                controlsPanel.style.right = 'auto';
                controlsPanel.style.borderRadius = isFullscreen ? '0' : '0 0 8px 8px';
                imgElement.style.maxHeight = isFullscreen ? '100vh' : '70vh';
                imgElement.style.height = 'auto';
                imgElement.style.borderRadius = isFullscreen ? '0' : '8px 8px 0 0';
            }
        };

        // Fullscreen functionality
        const toggleFullscreen = () => {
            if (document.fullscreenElement !== playerContainer) {
                playerContainer.requestFullscreen({ navigationUI: 'hide' }).then(() => {
                    isFullscreen = true;
                    fullscreenBtn.querySelector('.material-icons').textContent = 'fullscreen_exit';
                    rotateBtn.style.display = 'block';
                    updateControlsPosition();
                }).catch(err => {
                    console.error('Error entering fullscreen:', err);
                });
            } else {
                document.exitFullscreen().then(() => {
                    isFullscreen = false;
                    fullscreenBtn.querySelector('.material-icons').textContent = 'fullscreen';
                    rotateBtn.style.display = 'none';
                    updateControlsPosition();
                }).catch(err => {
                    console.error('Error exiting fullscreen:', err);
                });
            }
        };

        // Rotation functionality
        const rotateVideo = () => {
            currentRotation = (currentRotation + 90) % 360;
            imgElement.style.transform = `rotate(${currentRotation}deg)`;
        };

        // Listen for fullscreen changes
        document.addEventListener('fullscreenchange', () => {
            if (document.fullscreenElement !== playerContainer) {
                isFullscreen = false;
                fullscreenBtn.querySelector('.material-icons').textContent = 'fullscreen';
                rotateBtn.style.display = 'none';
                currentRotation = 0;
                imgElement.style.transform = 'rotate(0deg)';
                updateControlsPosition();
            }
        });

        // Listen for orientation changes
        window.addEventListener('orientationchange', () => {
            setTimeout(updateControlsPosition, 100);
        });

        // Listen for resize events (for desktop)
        window.addEventListener('resize', updateControlsPosition);

        // Fullscreen button
        fullscreenBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            toggleFullscreen();
        });

        // Rotation button
        rotateBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            rotateVideo();
        });

        // Speed control
        speedBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            speedPanel.classList.toggle('hidden');
        });

        speedSlider.addEventListener('input', (e) => {
            updateMjpegSpeed(parseFloat(e.target.value));
        });

        speedIncrease.addEventListener('click', () => {
            updateMjpegSpeed(playbackSpeed + 0.1);
        });

        speedDecrease.addEventListener('click', () => {
            updateMjpegSpeed(playbackSpeed - 0.1);
        });

        speedReset.addEventListener('click', () => {
            updateMjpegSpeed(1.0);
        });

        speedReset.addEventListener('mouseenter', () => {
            speedReset.style.background = 'rgba(255,255,255,0.2)';
        });

        speedReset.addEventListener('mouseleave', () => {
            speedReset.style.background = 'rgba(255,255,255,0.1)';
        });

        // Close speed panel when clicking outside
        document.addEventListener('click', (e) => {
            if (!speedPanel.contains(e.target) && !speedBtn.contains(e.target)) {
                speedPanel.classList.add('hidden');
            }
        });

        const togglePlayPause = () => {
            playing = !playing;

            if (playing) {
                // If at the end, restart from frame 0
                if (currentFrame >= frames.length - 1) {
                    currentFrame = 0;
                }

                playPauseIcon.textContent = 'pause';
                playPauseBtn.title = 'Pause';
                const interval = baseFrameInterval / playbackSpeed;
                playInterval = setInterval(() => {
                    currentFrame++;

                    // If we've reached the end, stay at last frame and pause
                    if (currentFrame >= frames.length) {
                        currentFrame = frames.length - 1;
                        showFrame(currentFrame);
                        togglePlayPause(); // This will pause playback
                        if (this.onPlayerEnded) this.onPlayerEnded();
                    } else {
                        showFrame(currentFrame);
                    }
                }, interval);
            } else {
                playPauseIcon.textContent = 'play_arrow';
                playPauseBtn.title = 'Play';
                if (playInterval) {
                    clearInterval(playInterval);
                    playInterval = null;
                }
            }
        };

        const updateMjpegSpeed = (speed) => {
            // Clamp speed between 0.2 and 2.0
            speed = Math.max(0.2, Math.min(2.0, speed));
            // Round to 1 decimal place
            speed = Math.round(speed * 10) / 10;

            playbackSpeed = speed;

            // Calculate percentage (0.2 = 0%, 2.0 = 100%)
            const percentage = ((speed - 0.2) / (2.0 - 0.2)) * 100;

            // Update UI
            speedLabel.textContent = `${speed.toFixed(1)}x`;
            speedValue.textContent = `${speed.toFixed(1)}x`;
            speedSlider.value = speed;

            const sliderFill = document.getElementById('mjpegSliderFill');
            const sliderThumb = document.getElementById('mjpegSliderThumb');
            if (sliderFill) sliderFill.style.width = `${percentage}%`;
            if (sliderThumb) sliderThumb.style.left = `${percentage}%`;

            // If currently playing, restart with new speed
            if (playing) {
                togglePlayPause(); // Pause
                togglePlayPause(); // Resume with new speed
            }
        };

        // Calculate frames per second for 1s jumps
        const framesPerSecond = Math.round(frames.length / duration);

        // Play/Pause button
        playPauseBtn.addEventListener('click', togglePlayPause);

        // Clicking the video image itself also toggles play/pause
        imgElement.addEventListener('click', (e) => {
            e.stopPropagation();
            togglePlayPause();
        });

        // Go to first frame
        document.getElementById('mjpegFirst').addEventListener('click', () => {
            if (playing) togglePlayPause();
            showFrame(0);
        });

        // Previous 1 second
        document.getElementById('mjpegPrev1s').addEventListener('click', () => {
            if (playing) togglePlayPause();
            showFrame(currentFrame - framesPerSecond);
        });

        // Previous 10 frames
        document.getElementById('mjpegPrev10').addEventListener('click', () => {
            if (playing) togglePlayPause();
            showFrame(currentFrame - 10);
        });

        // Previous frame
        document.getElementById('mjpegPrevFrame').addEventListener('click', () => {
            if (playing) togglePlayPause();
            showFrame(currentFrame - 1);
        });

        // Next frame
        document.getElementById('mjpegNextFrame').addEventListener('click', () => {
            if (playing) togglePlayPause();
            showFrame(currentFrame + 1);
        });

        // Next 10 frames
        document.getElementById('mjpegNext10').addEventListener('click', () => {
            if (playing) togglePlayPause();
            showFrame(currentFrame + 10);
        });

        // Next 1 second
        document.getElementById('mjpegNext1s').addEventListener('click', () => {
            if (playing) togglePlayPause();
            showFrame(currentFrame + framesPerSecond);
        });

        // Go to last frame
        document.getElementById('mjpegLast').addEventListener('click', () => {
            if (playing) togglePlayPause();
            showFrame(frames.length - 1);
        });

        // Progress bar drag and click to seek
        let isDragging = false;
        let dragJustEnded = false;
        let lastValidFrame = 0;

        const seekToPosition = (clientX) => {
            const rect = progressContainer.getBoundingClientRect();
            const x = clientX - rect.left;
            const percentage = Math.max(0, Math.min(1, x / rect.width));
            const targetFrame = Math.round(percentage * (frames.length - 1));
            lastValidFrame = targetFrame;
            showFrame(targetFrame);
        };

        progressContainer.addEventListener('mousedown', (e) => {
            isDragging = true;
            dragJustEnded = false;
            if (playing) togglePlayPause();
            seekToPosition(e.clientX);
            e.preventDefault();
            e.stopPropagation();
        });

        const handleMouseMove = (e) => {
            if (isDragging) {
                seekToPosition(e.clientX);
                e.preventDefault();
                e.stopPropagation();
            }
        };

        const handleMouseUp = (e) => {
            if (isDragging) {
                // Seek to final position
                seekToPosition(e.clientX);
                isDragging = false;
                dragJustEnded = true;
                // Clear the flag after a short delay
                setTimeout(() => {
                    dragJustEnded = false;
                }, 100);
                e.preventDefault();
                e.stopPropagation();
            }
        };

        document.addEventListener('mousemove', handleMouseMove);
        document.addEventListener('mouseup', handleMouseUp);

        // Prevent dialog from closing when drag just ended
        this.videoPlayerDialog.addEventListener('click', (e) => {
            if (dragJustEnded) {
                e.stopPropagation();
            }
        }, true);

        // Show first frame
        showFrame(0);
    }

    closeVideoPlayer() {
        this.onPlayerEnded = null;
        this.videoPlayerDialog.classList.remove('active');
        if (this.videoPlayer && this.videoPlayer.pause) {
            this.videoPlayer.pause();
            // Free the video and its sound. (src = '' would load the page itself as a video,
            // and Firefox then does not play the next video.)
            this.videoPlayer.removeAttribute('src');
            this.videoPlayer.load();
        }
        this.currentVideoBlob = null;

        // Hide speed panels if they exist
        const videoSpeedPanel = document.getElementById('videoSpeedPanel');
        const mjpegSpeedPanel = document.getElementById('mjpegSpeedPanel');
        if (videoSpeedPanel) videoSpeedPanel.classList.add('hidden');
        if (mjpegSpeedPanel) mjpegSpeedPanel.classList.add('hidden');
    }

    setupVideoSpeedControl() {
        const speedBtn = document.getElementById('videoSpeedBtn');
        const speedPanel = document.getElementById('videoSpeedPanel');
        const speedLabel = document.getElementById('videoSpeedLabel');
        const speedValue = document.getElementById('videoSpeedValue');
        const speedSlider = document.getElementById('videoSpeedSlider');
        const speedIncrease = document.getElementById('videoSpeedIncrease');
        const speedDecrease = document.getElementById('videoSpeedDecrease');
        const speedReset = document.getElementById('videoSpeedReset');
        const sliderFill = document.getElementById('videoSliderFill');
        const sliderThumb = document.getElementById('videoSliderThumb');

        if (!speedBtn || !speedPanel) return;

        const updateSpeed = (speed) => {
            // Clamp speed between 0.2 and 2.0
            speed = Math.max(0.2, Math.min(2.0, speed));
            // Round to 1 decimal place
            speed = Math.round(speed * 10) / 10;

            // Calculate percentage (0.2 = 0%, 2.0 = 100%)
            const percentage = ((speed - 0.2) / (2.0 - 0.2)) * 100;

            // Update video playback rate
            if (this.videoPlayer) {
                this.videoPlayer.playbackRate = speed;
            }

            // Update UI
            speedLabel.textContent = `${speed.toFixed(1)}x`;
            speedValue.textContent = `${speed.toFixed(1)}x`;
            speedSlider.value = speed;
            if (sliderFill) sliderFill.style.width = `${percentage}%`;
            if (sliderThumb) sliderThumb.style.left = `${percentage}%`;
        };

        speedBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            speedPanel.classList.toggle('hidden');
        });

        speedSlider.addEventListener('input', (e) => {
            updateSpeed(parseFloat(e.target.value));
        });

        speedIncrease.addEventListener('click', () => {
            updateSpeed(parseFloat(speedSlider.value) + 0.1);
        });

        speedDecrease.addEventListener('click', () => {
            updateSpeed(parseFloat(speedSlider.value) - 0.1);
        });

        speedReset.addEventListener('click', () => {
            updateSpeed(1.0);
        });

        speedReset.addEventListener('mouseenter', () => {
            speedReset.style.background = 'rgba(255,255,255,0.2)';
        });

        speedReset.addEventListener('mouseleave', () => {
            speedReset.style.background = 'rgba(255,255,255,0.1)';
        });

        // Close speed panel when clicking outside
        document.addEventListener('click', (e) => {
            if (!speedPanel.contains(e.target) && !speedBtn.contains(e.target)) {
                speedPanel.classList.add('hidden');
            }
        });

        // Initialize to 1.0x
        updateSpeed(1.0);
    }

    async deleteCurrentVideo() {
        if (!this.currentVideoBlob) {
            return;
        }

        const video = this.currentVideoBlob;

        // Confirm deletion
        if (!(await Modal.confirm(`Delete "${video.filename}"?`, { ok: 'Delete', danger: true }))) {
            return;
        }

        try {
            // Check if it's a tag or full video by looking for it in the tag manager
            const tags = this.tagManager.getAllTags();
            const tagMatch = tags.find(t => t.clipId === video.clipId);

            if (tagMatch) {
                // It's a tag
                await this.tagUI.removeTag(tagMatch.id);
                this.showToast('Tag deleted');
            } else {
                // It's a full video
                await this.fullVideoUI.removeFullVideo(video.clipId);
                this.showToast('Video deleted');
            }

            // Close the video player
            this.closeVideoPlayer();
        } catch (error) {
            console.error('Error deleting video:', error);
            this.showToast('Failed to delete video');
        }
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

    async downloadCurrentVideo() {
        if (!this.currentVideoBlob) {
            return;
        }

        const tag = this.currentVideoBlob;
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
    async downloadCurrentMjpeg() {
        if (!this.currentVideoBlob) {
            return;
        }

        const tag = this.currentVideoBlob;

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
            img.onload = () => resolve(img);
            img.onerror = reject;
            img.src = URL.createObjectURL(blob);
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

// The scripts are at the end of the page (not "defer"): the page is still loading here.
document.addEventListener('DOMContentLoaded', startApp);
