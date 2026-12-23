/**
 * SceneUI - UI rendering and interaction for the scenes sidebar
 * Depends on: SceneManager, CacheManager (via app)
 */
class SceneUI {
    constructor(app) {
        this.app = app;
        this.sceneManager = app.sceneManager;
        this.cacheManager = app.cacheManager;
        this.scenesList = document.getElementById('scenesList');
        this.scenesEmpty = document.getElementById('scenesEmpty');
        this.deleteDateDialog = document.getElementById('deleteDateDialog');
        this.deleteDateTitle = document.getElementById('deleteDateTitle');
        this.deleteDateType = null;
        this.deleteDateValue = null;
    }

    // ========== Scenes Management ==========

    loadScenes() {
        // Clear existing content
        this.scenesList.innerHTML = '';

        const scenes = this.sceneManager.getAllScenes();

        // Group scenes by date
        const scenesByDate = Utils.groupByDate(scenes);

        // Render scenes with date separators in a single DOM insert
        const fragment = document.createDocumentFragment();
        scenesByDate.forEach(group => {
            fragment.appendChild(Utils.createDateSeparator(group.date));
            group.items.forEach(scene => fragment.appendChild(this.createSceneItem(scene)));
        });
        this.scenesList.appendChild(fragment);

        this.updateScenesEmptyState();
        this.updateSceneFilterVisibility();
        this.applySceneFilters();

        this.fillThumbnails();
    }

    /**
     * Make the thumbnails that are missing, one after the other. Not in the
     * background: no pictures there, it goes on when the app is back (app.js).
     * Also those that get missing meanwhile.
     */
    async fillThumbnails() {
        if (document.hidden || this.filling) return;
        this.filling = true;
        const tried = new Set();
        const missing = (item) => !item.thumbnail && !tried.has(item.id);
        while (!document.hidden) {
            const scene = this.sceneManager.getAllScenes().find(missing);
            const item = scene || this.app.fullVideoManager.getAllFullVideos().find(v => missing(v) && !v.isRecording && v.type !== 'lost' && !this.app.fullVideoUI.saving.has(v.id));
            if (!item) break;
            tried.add(item.id);
            await this.generateMissingThumbnail(item, scene ? 'scene' : 'fullvideo');
        }
        this.filling = false;
    }

    async generateMissingThumbnail(item, itemType) {
        try {
            // Determine the correct clip ID to use
            const clipIdToUse = itemType === 'scene' ? (item.clipId || item.id) : (item.sessionId || item.id);

            console.log(`Attempting to generate thumbnail for ${itemType} ${item.id} using clipId: ${clipIdToUse}`);

            // Get the video data from cache
            const clipRecord = await this.cacheManager.getClip(clipIdToUse);
            if (!clipRecord) {
                console.warn(`No video data found in cache for ${itemType} ${item.id} (clipId: ${clipIdToUse})`);
                return;
            }

            console.log(`Found clip data for ${clipIdToUse}, type: ${clipRecord.metadata?.type}, data:`, clipRecord.data);

            let thumbnail = null;

            // Generate thumbnail based on type (use clipRecord.data not clipRecord.blob)
            if (clipRecord.metadata?.type === 'mjpeg-sequence' || clipRecord.metadata?.type === 'mjpeg-full-video') {
                // For MJPEG, use the first frame
                if (Array.isArray(clipRecord.data) && clipRecord.data.length > 0) {
                    console.log(`Generating thumbnail from MJPEG first frame for ${item.id}, frames: ${clipRecord.data.length}`);
                    thumbnail = await this.generateThumbnailFromFrame(clipRecord.data[0]);
                } else {
                    console.warn(`MJPEG clip has no frames: ${clipIdToUse}`, clipRecord.data);
                }
            } else {
                // For regular video
                console.log(`Generating thumbnail from video for ${item.id}`);
                thumbnail = await this.generateThumbnailFromVideo(clipRecord.data);
            }

            if (thumbnail) {
                console.log(`Successfully generated thumbnail for ${itemType} ${item.id}`);

                // Update the item
                item.thumbnail = thumbnail;

                // Save to storage
                if (itemType === 'scene') {
                    this.sceneManager.updateScene(item.id, { thumbnail });
                } else if (itemType === 'fullvideo') {
                    // Update in fullVideoManager
                    const videos = this.app.fullVideoManager.getAllFullVideos();
                    const videoIndex = videos.findIndex(v => v.id === item.id);
                    if (videoIndex !== -1) {
                        videos[videoIndex].thumbnail = thumbnail;
                        this.app.fullVideoManager.saveToStorage();
                    }
                }

                // Update DOM element
                const element = document.getElementById(itemType === 'scene' ? `scene-${item.id}` : `fullvideo-${item.id}`);
                if (element) {
                    const imgElement = element.querySelector('.scene-thumbnail img');
                    if (imgElement) {
                        imgElement.src = thumbnail;
                        console.log(`Updated thumbnail in DOM for ${itemType} ${item.id}`);
                    }
                }
            } else if (!document.hidden) { // in the background: normal
                // Tried again later: when the app comes back to the front, after a recording
                console.info(`No thumbnail yet for "${item.filename || item.id}": tried again later`);
            }
        } catch (error) {
            console.error(`Error generating thumbnail for ${itemType} ${item.id}:`, error);
        }
    }

    generateThumbnailFromFrame(frameBlob) {
        return Utils.thumbnailFromImageBlob(frameBlob);
    }

    generateThumbnailFromVideo(videoBlob) {
        return Utils.thumbnailFromVideoBlob(videoBlob);
    }

    toggleSceneFilter(filterButton) {
        filterButton.classList.toggle('active');
        this.applySceneFilters();
    }

    applySceneFilters() {
        const enabledCategories = new Set();
        document.querySelectorAll('.scene-filter').forEach(filter => {
            if (filter.classList.contains('active')) enabledCategories.add(filter.dataset.category);
        });
        const devices = Utils.selectedLabels(document.getElementById('sceneDeviceFilters'));

        // Show a scene if its category is on and it was saved by a selected device (if any)
        this.scenesList.querySelectorAll('.scene-item').forEach(savedSceneItem => {
            const show = enabledCategories.has(savedSceneItem.dataset.category)
                && (devices.size === 0 || devices.has(savedSceneItem.dataset.device));
            savedSceneItem.style.display = show ? '' : 'none';
        });

        Utils.updateSeparatorVisibility(this.scenesList);
    }

    /** Filter chips for the devices that saved. */
    refreshDeviceFilters() {
        // Only when a remote control saved: then "Here" are the scenes made on this device
        const scenes = this.sceneManager.getAllScenes();
        const devices = [...new Set(scenes.map(SceneUI.device))].sort();
        Utils.renderLabelFilters(document.getElementById('sceneDeviceFilters'),
            scenes.some(t => t.taggedBy) ? devices : [], () => this.applySceneFilters());
        document.querySelectorAll('#sceneDeviceFilters .label-filter').forEach(chip => {
            chip.title = `Show only scenes made by "${chip.dataset.label}"`;
        });
    }

    /** Who made a scene: its remote control, or "Here" (buttons or keys on this device). */
    static device(scene) {
        return scene.taggedBy || 'Here';
    }

    /** A filter button for each letter A to J, before the device filters. */
    renderCategoryFilters() {
        const devices = document.getElementById('sceneDeviceFilters');
        SportsDashcamApp.SCENE_LETTERS.forEach(label => {
            const filter = document.createElement('button');
            filter.className = 'scene-filter active';
            filter.dataset.category = label;
            filter.innerHTML = `<span class="filter-indicator"></span><span class="filter-label" data-no-i18n>${label}</span>`;
            SportsDashcamApp.paintScene(filter, label);
            devices.before(filter);
        });
    }

    /** Only the filters of the scene letters switched on in Settings. */
    updateSceneFilterVisibility() {
        document.querySelectorAll('.scene-filter').forEach(filter => {
            const label = filter.dataset.category;
            const name = this.app.sceneName(label);
            filter.querySelector('.filter-label').textContent = name ? `${label} · ${name}` : label;
            filter.style.display = this.app.isSceneEnabled(filter.dataset.category) ? '' : 'none';
        });
    }

    renderScene(scene) {
        const sceneDate = Utils.getDateString(new Date(scene.timestamp));
        Utils.renderItemIntoDateList(this.scenesList, sceneDate, this.createSceneItem(scene));
    }

    /** Re-render an existing scene card in place (e.g. after adjusting its clip). */
    refreshScene(scene) {
        const existing = document.getElementById(`scene-${scene.id}`);
        if (existing) existing.replaceWith(this.createSceneItem(scene));
    }

    createSceneItem(scene) {
        const item = document.createElement('div');
        item.className = 'scene-item';
        item.id = `scene-${scene.id}`;

        // Add category data attribute for filtering
        const category = scene.label || 'A';
        item.dataset.category = category;
        item.dataset.device = SceneUI.device(scene);

        const date = new Date(scene.timestamp);
        const timeStr = Utils.formatTime(date);
        const dateStr = Utils.formatDate(date);

        const preScene = scene.preTagDuration || 0;
        const postScene = scene.postTagDuration || 0;
        const durationFormatted = typeof scene.duration === 'number' ? scene.duration.toFixed(1) : scene.duration;
        const durationText = preScene > 0 || postScene > 0
            ? `${durationFormatted}s (-${preScene}s / +${postScene}s)`
            : `${durationFormatted}s`;

        // Show both duration and frame count for MJPEG, duration and size for regular video
        const sizeStr = scene.isMjpeg
            ? (scene.frameCount ? `${durationFormatted}s (${scene.frameCount} frames)` : `${durationFormatted}s (Loading ...)`)
            : `${durationFormatted}s (${Utils.formatBytes(scene.size)})`;

        // Get color for this category
        const categoryColor = SportsDashcamApp.SCENE_COLORS[category] || '#999';

        item.innerHTML = `
            <div class="scene-category-indicator" style="background-color: ${categoryColor};" title="${Utils.escapeHtml(this.app.sceneTitle(category))}">
                ${category}
            </div>
            <div class="scene-thumbnail">
                <img src="${scene.thumbnail || 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'120\' height=\'90\'%3E%3Crect width=\'120\' height=\'90\' fill=\'%23E7E0EC\'/%3E%3Ctext x=\'50%25\' y=\'50%25\' dominant-baseline=\'middle\' text-anchor=\'middle\' font-family=\'Arial\' font-size=\'14\' fill=\'%2349454F\'%3ELoading...%3C/text%3E%3C/svg%3E'}" alt="Thumbnail" />
            </div>
            <div class="scene-content">
                <div class="scene-header">
                    <div class="scene-title" data-no-i18n title="${Utils.escapeHtml(scene.filename)}">${Utils.escapeHtml(scene.filename)}</div>
                    <button class="scene-settings" title="Settings: name, category, field, notes">
                        <span class="material-icons">settings</span>
                    </button>
                    <button class="scene-delete" data-scene-id="${scene.id}" title="Delete scene">
                        <span class="material-icons">delete</span>
                    </button>
                </div>
                <div class="scene-info">
                    <div class="scene-info-row">
                        <span class="material-icons">videocam</span>
                        <span>${Utils.escapeHtml(scene.cameraName)}</span>
                    </div>
                    <div class="scene-info-row">
                        <span class="material-icons">schedule</span>
                        <span>${timeStr} - ${dateStr}</span>
                    </div>
                    <div class="scene-info-row">
                        <span class="material-icons">timer</span>
                        <span>${sizeStr}</span>
                    </div>
                    ${scene.taggedBy ? `<div class="scene-info-row scene-by" title="Made by this remote control">
                        <span class="material-icons">sports_esports</span>
                        <span>${Utils.escapeHtml(scene.taggedBy)}</span>
                    </div>` : ''}
                    ${Utils.notesRow(scene.notes)}
                </div>
            </div>
            <div class="scene-item-actions">
                <button class="scene-open-in" title="Open in QuickDraw or Studio" aria-haspopup="menu">
                    <span class="material-icons">open_in_new</span>
                    <span>Open in ...</span>
                </button>
            </div>
        `;

        LastPlayed.mark(item);

        // The real duration is in the clip. Looked up once: loading a clip is slow.
        if (scene.clipId && !scene.durationKnown) {
            this.cacheManager.getClip(scene.clipId).then(clip => {
                if (clip && clip.metadata && clip.metadata.duration !== undefined) {
                    scene.durationKnown = true;
                    const actualDuration = clip.metadata.duration;
                    if (Math.abs(actualDuration - scene.duration) > 0.1) {
                        // Update scene with actual duration
                        scene.duration = actualDuration;
                        if (clip.metadata.frameCount) {
                            scene.frameCount = clip.metadata.frameCount;
                        }

                        // Update displayed duration
                        const sizeElement = item.querySelector('.scene-info-row:nth-child(3) span:nth-child(2)');
                        if (sizeElement) {
                            const newDurationFormatted = actualDuration.toFixed(1);
                            if (scene.isMjpeg && scene.frameCount) {
                                sizeElement.textContent = `${newDurationFormatted}s (${scene.frameCount} frames)`;
                            } else {
                                sizeElement.textContent = `${newDurationFormatted}s`;
                            }
                        }
                    }
                    this.saveDurations();
                }
            }).catch(err => {
                console.error('Error fetching clip metadata for duration:', err);
            });
        }

        // Attach delete event listener
        item.querySelector('.scene-delete').addEventListener('click', async (e) => {
            e.stopPropagation();
            if (!(await Modal.confirm(`Delete "${scene.filename}"?`, { ok: 'Delete', danger: true }))) return;
            await this.removeScene(scene.id);
        });

        item.querySelector('.scene-settings').addEventListener('click', (e) => {
            e.stopPropagation();
            this.app.itemSettings.open(scene);
        });

        item.querySelector('.scene-open-in').addEventListener('click', (e) => {
            e.stopPropagation();
            this.app.openInMenu(scene, e.currentTarget);
        });

        this.app.watchItemClicks(item, () => this.app.openVideoPlayer(scene));
        return item;
    }

    /** Save the durations found, once for many scenes. */
    saveDurations() {
        clearTimeout(this.durationTimer);
        this.durationTimer = setTimeout(() => this.sceneManager.saveToStorage(), 200);
    }

    async removeScene(sceneId) {
        const scenes = this.sceneManager.getAllScenes();
        const scene = scenes.find(t => t.id === sceneId);

        // Delete clip from cache if it exists
        if (scene && scene.clipId) {
            try {
                await this.cacheManager.deleteClip(scene.clipId);
                console.log('Deleted clip from cache:', scene.clipId);
            } catch (error) {
                console.error('Error deleting clip from cache:', error);
            }
        }

        // Get the date of the scene being removed
        const sceneDate = scene ? Utils.getDateString(new Date(scene.timestamp)) : null;

        this.sceneManager.removeScene(sceneId);
        document.getElementById(`scene-${sceneId}`)?.remove();

        // Clean up empty date separator if needed
        if (sceneDate) {
            Utils.cleanupEmptyDateSeparator(this.scenesList, sceneDate);
        }

        this.updateScenesEmptyState();
        this.app.updateSceneButtonVisibility();
    }

    async clearAllScenes() {
        if (!(await Modal.confirm('Clear all saved scenes? This cannot be undone.', { ok: 'Clear all', danger: true }))) return;
        const scenes = this.sceneManager.getAllScenes();

        this.sceneManager.clearAll();

        // Delete all scene clips from cache
        for (const scene of scenes) {
            if (scene.clipId) {
                try {
                    await this.cacheManager.deleteClip(scene.clipId);
                    console.log('Deleted clip from cache:', scene.clipId);
                } catch (error) {
                    console.error('Error deleting clip from cache:', error);
                }
            }
        }

        this.scenesList.innerHTML = '';
        this.updateScenesEmptyState();
        this.app.updateSceneButtonVisibility();
    }

    openDeleteDateDialog(date, type) {
        this.deleteDateType = type;
        this.deleteDateValue = date;
        document.getElementById('deleteDateText').textContent = date;
        document.getElementById('deleteDateDialog').classList.add('active');
    }

    closeDeleteDateDialog() {
        document.getElementById('deleteDateDialog').classList.remove('active');
        this.deleteDateType = null;
        this.deleteDateValue = null;
    }

    /** Import video files as scenes under today's date. */
    async importVideos(files) {
        const taken = this.sceneManager.getAllScenes().map(t => t.filename);
        const imported = await Utils.importVideoFiles(files, taken, this.cacheManager, 'clip_imported');
        for (const video of imported) {
            const scene = this.sceneManager.addScene('imported', 'Imported', {
                filename: video.filename,
                clipId: video.id,
                duration: video.duration,
                size: video.size,
                thumbnail: video.thumbnail,
                label: 'A'
            });
            this.renderScene(scene);
        }
        this.updateScenesEmptyState();
        this.app.showToast(Utils.importedText(imported.length));
    }

    /** Delete every scene listed under this date. */
    async deleteScenesByDate(dateString) {
        const items = Utils.itemsUnderDate(this.scenesList, dateString);

        for (const item of items) {
            const scene = this.sceneManager.getScene(item.id.replace(/^scene-/, ''));
            if (scene && scene.clipId) {
                try {
                    await this.cacheManager.deleteClip(scene.clipId);
                } catch (error) {
                    console.error('Error deleting clip from cache:', error);
                }
            }
            if (scene) this.sceneManager.removeScene(scene.id);
            item.remove();
        }

        // Clean up the date separator
        Utils.cleanupEmptyDateSeparator(this.scenesList, dateString);
        this.updateScenesEmptyState();
        this.app.updateSceneButtonVisibility();

        this.app.showToast(`Deleted ${items.length} video${items.length !== 1 ? 's' : ''} from ${dateString}`);
    }

    setupDateDeleteHandlers() {
        this.scenesList.addEventListener('click', (e) => {
            const dateDeleteBtn = e.target.closest('.date-delete-btn');
            if (dateDeleteBtn) {
                e.stopPropagation();
                const date = dateDeleteBtn.getAttribute('data-date');
                this.openDeleteDateDialog(date, 'scenes');
            }
        });

        document.getElementById('fullVideosList').addEventListener('click', (e) => {
            const dateDeleteBtn = e.target.closest('.date-delete-btn');
            if (dateDeleteBtn) {
                e.stopPropagation();
                const date = dateDeleteBtn.getAttribute('data-date');
                this.openDeleteDateDialog(date, 'videos');
            }
        });
    }

    updateScenesEmptyState() {
        this.refreshDeviceFilters();
        const hasScenes = this.sceneManager.getCount() > 0;
        const clearAllContainer = document.getElementById('clearAllScenesContainer');

        if (hasScenes) {
            this.scenesEmpty.classList.add('hidden');
            document.getElementById('sceneFilters').classList.remove('no-scenes');
            this.scenesList.classList.remove('hidden');
            clearAllContainer.classList.remove('hidden');
        } else {
            this.scenesEmpty.classList.remove('hidden');
            document.getElementById('sceneFilters').classList.add('no-scenes'); // nothing to filter
            this.scenesList.classList.add('hidden');
            clearAllContainer.classList.add('hidden');
        }
    }
}
