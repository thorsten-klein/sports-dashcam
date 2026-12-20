/**
 * TagUI - UI rendering and interaction for the tags sidebar
 * Depends on: TagManager, CacheManager (via app)
 */
class TagUI {
    constructor(app) {
        this.app = app;
        this.tagManager = app.tagManager;
        this.cacheManager = app.cacheManager;
        this.tagsList = document.getElementById('tagsList');
        this.tagsEmpty = document.getElementById('tagsEmpty');
        this.deleteDateDialog = document.getElementById('deleteDateDialog');
        this.deleteDateTitle = document.getElementById('deleteDateTitle');
        this.deleteDateType = null;
        this.deleteDateValue = null;
    }

    // ========== Tags Management ==========

    loadTags() {
        // Clear existing content
        this.tagsList.innerHTML = '';

        const tags = this.tagManager.getAllTags();

        // Group tags by date
        const tagsByDate = Utils.groupByDate(tags);

        // Render tags with date separators in a single DOM insert
        const fragment = document.createDocumentFragment();
        tagsByDate.forEach(group => {
            fragment.appendChild(Utils.createDateSeparator(group.date));
            group.items.forEach(tag => fragment.appendChild(this.createTagItem(tag)));
        });
        this.tagsList.appendChild(fragment);

        this.updateTagsEmptyState();
        this.updateTagFilterVisibility();
        this.applyTagFilters();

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
            const tag = this.tagManager.getAllTags().find(missing);
            const item = tag || this.app.fullVideoManager.getAllFullVideos().find(v => missing(v) && !v.isRecording && v.type !== 'lost' && !this.app.fullVideoUI.saving.has(v.id));
            if (!item) break;
            tried.add(item.id);
            await this.generateMissingThumbnail(item, tag ? 'tag' : 'fullvideo');
        }
        this.filling = false;
        await this.indexOldVideos();
    }

    /** Busy: then the old videos wait for their index (it reads and writes the whole video). */
    busy() {
        const { app } = this;
        return document.hidden || Boolean(app.playerControls) || Boolean(app.editorUI?.player)
            || [...app.videoRecorders.values()].some(r => r.isRecording);
    }

    /**
     * Old MP4 full videos (made before the index): saved with it, one at
     * a time, while nothing records or plays. Then they open fast.
     */
    async indexOldVideos() {
        if (this.indexing) return;
        this.indexing = true;
        this.indexDone = this.indexDone || new Set();
        try {
            for (const video of this.app.fullVideoManager.getAllFullVideos()) {
                if (this.busy()) break;
                const id = video.sessionId || video.id;
                if (video.isRecording || video.type === 'lost' || this.indexDone.has(id)) continue;
                this.indexDone.add(id);
                try {
                    if (await this.cacheManager.indexClip(id)) console.log(`Saved with the index: ${id}`);
                } catch (error) {
                    console.warn('The video index was not saved:', error);
                }
            }
        } finally {
            this.indexing = false;
        }
    }

    async generateMissingThumbnail(item, itemType) {
        try {
            // Determine the correct clip ID to use
            const clipIdToUse = itemType === 'tag' ? (item.clipId || item.id) : (item.sessionId || item.id);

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
                if (itemType === 'tag') {
                    this.tagManager.updateTag(item.id, { thumbnail });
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
                const element = document.getElementById(itemType === 'tag' ? `tag-${item.id}` : `fullvideo-${item.id}`);
                if (element) {
                    const imgElement = element.querySelector('.tag-thumbnail img');
                    if (imgElement) {
                        imgElement.src = thumbnail;
                        console.log(`Updated thumbnail in DOM for ${itemType} ${item.id}`);
                    }
                }
            } else if (!document.hidden) { // in the background: tried again later
                console.warn(`Failed to generate thumbnail for ${itemType} ${item.id}`);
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

    toggleTagFilter(filterButton) {
        filterButton.classList.toggle('active');
        this.applyTagFilters();
    }

    applyTagFilters() {
        const enabledCategories = new Set();
        document.querySelectorAll('.tag-filter').forEach(filter => {
            if (filter.classList.contains('active')) enabledCategories.add(filter.dataset.category);
        });
        const selectedLabels = Utils.selectedLabels(document.getElementById('tagLabelFilters'));
        const devices = Utils.selectedLabels(document.getElementById('tagDeviceFilters'));

        // Show a tag if its category is on, it has a selected label (if any)
        // and it was tagged by a selected device (if any)
        this.tagsList.querySelectorAll('.tag-item').forEach(tagItem => {
            const show = enabledCategories.has(tagItem.dataset.category) && Utils.matchesLabels(tagItem, selectedLabels)
                && (devices.size === 0 || devices.has(tagItem.dataset.device));
            tagItem.style.display = show ? '' : 'none';
        });

        Utils.updateSeparatorVisibility(this.tagsList);
    }

    /** Filter chips for all labels used by tags, and for the devices that tagged. */
    refreshLabelFilters() {
        Utils.renderLabelFilters(document.getElementById('tagLabelFilters'),
            Utils.allLabels(this.tagManager.getAllTags(), this.app.settings.labels), () => this.applyTagFilters());
        // Only when a remote control tagged: then "Here" are the tags made on this device
        const tags = this.tagManager.getAllTags();
        const devices = [...new Set(tags.map(TagUI.device))].sort();
        Utils.renderLabelFilters(document.getElementById('tagDeviceFilters'),
            tags.some(t => t.taggedBy) ? devices : [], () => this.applyTagFilters());
        document.querySelectorAll('#tagDeviceFilters .label-filter').forEach(chip => {
            chip.title = `Show only tags made by "${chip.dataset.label}"`;
        });
    }

    /** Who made a tag: its remote control, or "Here" (buttons, keys, gestures on this device). */
    static device(tag) {
        return tag.taggedBy || 'Here';
    }

    /** A filter button for each letter A to J, before the label filters. */
    renderCategoryFilters() {
        const labels = document.getElementById('tagLabelFilters');
        SportsDashcamApp.TAG_LETTERS.forEach(label => {
            const filter = document.createElement('button');
            filter.className = 'tag-filter active';
            filter.dataset.category = label;
            filter.innerHTML = `<span class="filter-indicator"></span><span class="filter-label">${label}</span>`;
            SportsDashcamApp.paintTag(filter, label);
            labels.before(filter);
        });
    }

    /** Only the filters of the tag letters switched on in Settings. */
    updateTagFilterVisibility() {
        document.querySelectorAll('.tag-filter').forEach(filter => {
            filter.style.display = this.app.isTagEnabled(filter.dataset.category) ? '' : 'none';
        });
    }

    renderTag(tag) {
        const tagDate = Utils.getDateString(new Date(tag.timestamp));
        Utils.renderItemIntoDateList(this.tagsList, tagDate, this.createTagItem(tag));
    }

    createTagItem(tag) {
        const item = document.createElement('div');
        item.className = 'tag-item';
        item.id = `tag-${tag.id}`;

        // Add category data attribute for filtering
        const category = tag.label || 'A';
        item.dataset.category = category;
        item.dataset.device = TagUI.device(tag);

        const date = new Date(tag.timestamp);
        const timeStr = Utils.formatTime(date);
        const dateStr = Utils.formatDate(date);

        const preTag = tag.preTagDuration || 0;
        const postTag = tag.postTagDuration || 0;
        const durationFormatted = typeof tag.duration === 'number' ? tag.duration.toFixed(1) : tag.duration;
        const durationText = preTag > 0 || postTag > 0
            ? `${durationFormatted}s (-${preTag}s / +${postTag}s)`
            : `${durationFormatted}s`;

        // Show both duration and frame count for MJPEG, duration and size for regular video
        const sizeStr = tag.isMjpeg
            ? (tag.frameCount ? `${durationFormatted}s (${tag.frameCount} frames)` : `${durationFormatted}s (Loading ...)`)
            : `${durationFormatted}s (${Utils.formatBytes(tag.size)})`;

        // Get color for this category
        const categoryColor = SportsDashcamApp.TAG_COLORS[category] || '#999';

        item.innerHTML = `
            <div class="tag-category-indicator" style="background-color: ${categoryColor};" title="Category ${category}">
                ${category}
            </div>
            <div class="tag-thumbnail">
                <img src="${tag.thumbnail || 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'120\' height=\'90\'%3E%3Crect width=\'120\' height=\'90\' fill=\'%23E7E0EC\'/%3E%3Ctext x=\'50%25\' y=\'50%25\' dominant-baseline=\'middle\' text-anchor=\'middle\' font-family=\'Arial\' font-size=\'14\' fill=\'%2349454F\'%3ELoading...%3C/text%3E%3C/svg%3E'}" alt="Thumbnail" />
            </div>
            <div class="tag-content">
                <div class="tag-header">
                    <div class="tag-title" title="${Utils.escapeHtml(tag.filename)}">${Utils.escapeHtml(tag.filename)}</div>
                    <button class="tag-settings" title="Settings: name, category, field, notes">
                        <span class="material-icons">settings</span>
                    </button>
                    <button class="tag-delete" data-tag-id="${tag.id}" title="Delete tag">
                        <span class="material-icons">delete</span>
                    </button>
                </div>
                <div class="tag-info">
                    <div class="tag-info-row">
                        <span class="material-icons">videocam</span>
                        <span>${Utils.escapeHtml(tag.cameraName)}</span>
                    </div>
                    <div class="tag-info-row">
                        <span class="material-icons">schedule</span>
                        <span>${timeStr} - ${dateStr}</span>
                    </div>
                    <div class="tag-info-row">
                        <span class="material-icons">timer</span>
                        <span>${sizeStr}</span>
                    </div>
                    ${tag.taggedBy ? `<div class="tag-info-row tag-by" title="Tagged by this remote control">
                        <span class="material-icons">sports_esports</span>
                        <span>${Utils.escapeHtml(tag.taggedBy)}</span>
                    </div>` : ''}
                    ${Utils.notesRow(tag.notes)}
                </div>
            </div>
            <div class="tag-item-actions">
                <button class="tag-open-in" title="Open in QuickEdit or Studio" aria-haspopup="menu">
                    <span class="material-icons">open_in_new</span>
                    <span>Open in ...</span>
                </button>
            </div>
        `;

        // The real duration is in the clip. Looked up once: loading a clip is slow.
        if (tag.clipId && !tag.durationKnown) {
            this.cacheManager.getClip(tag.clipId).then(clip => {
                if (clip && clip.metadata && clip.metadata.duration !== undefined) {
                    tag.durationKnown = true;
                    const actualDuration = clip.metadata.duration;
                    if (Math.abs(actualDuration - tag.duration) > 0.1) {
                        // Update tag with actual duration
                        tag.duration = actualDuration;
                        if (clip.metadata.frameCount) {
                            tag.frameCount = clip.metadata.frameCount;
                        }

                        // Update displayed duration
                        const sizeElement = item.querySelector('.tag-info-row:nth-child(3) span:nth-child(2)');
                        if (sizeElement) {
                            const newDurationFormatted = actualDuration.toFixed(1);
                            if (tag.isMjpeg && tag.frameCount) {
                                sizeElement.textContent = `${newDurationFormatted}s (${tag.frameCount} frames)`;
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
        item.querySelector('.tag-delete').addEventListener('click', async (e) => {
            e.stopPropagation();
            if (!(await Modal.confirm(`Delete "${tag.filename}"?`, { ok: 'Delete', danger: true }))) return;
            await this.removeTag(tag.id);
        });

        item.querySelector('.tag-settings').addEventListener('click', (e) => {
            e.stopPropagation();
            this.app.itemSettings.open(tag);
        });

        item.querySelector('.tag-open-in').addEventListener('click', (e) => {
            e.stopPropagation();
            this.app.openInMenu(tag, e.currentTarget);
        });

        this.app.watchItemClicks(item, () => this.app.openVideoPlayer(tag));

        Utils.appendItemLabels(item, tag.labels);
        return item;
    }

    /** Save the durations found, once for many tags. */
    saveDurations() {
        clearTimeout(this.durationTimer);
        this.durationTimer = setTimeout(() => this.tagManager.saveToStorage(), 200);
    }

    async removeTag(tagId) {
        const tags = this.tagManager.getAllTags();
        const tag = tags.find(t => t.id === tagId);

        // Delete clip from cache if it exists
        if (tag && tag.clipId) {
            try {
                await this.cacheManager.deleteClip(tag.clipId);
                console.log('Deleted clip from cache:', tag.clipId);
            } catch (error) {
                console.error('Error deleting clip from cache:', error);
            }
        }

        // Get the date of the tag being removed
        const tagDate = tag ? Utils.getDateString(new Date(tag.timestamp)) : null;

        this.tagManager.removeTag(tagId);
        document.getElementById(`tag-${tagId}`)?.remove();

        // Clean up empty date separator if needed
        if (tagDate) {
            Utils.cleanupEmptyDateSeparator(this.tagsList, tagDate);
        }

        this.updateTagsEmptyState();
        this.app.updateTagButtonVisibility();
    }

    async clearAllTags() {
        if (!(await Modal.confirm('Clear all saved video tags? This cannot be undone.', { ok: 'Clear all', danger: true }))) return;
        const tags = this.tagManager.getAllTags();

        this.tagManager.clearAll();

        // Delete all tag clips from cache
        for (const tag of tags) {
            if (tag.clipId) {
                try {
                    await this.cacheManager.deleteClip(tag.clipId);
                    console.log('Deleted clip from cache:', tag.clipId);
                } catch (error) {
                    console.error('Error deleting clip from cache:', error);
                }
            }
        }

        this.tagsList.innerHTML = '';
        this.updateTagsEmptyState();
        this.app.updateTagButtonVisibility();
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

    /** Import video files as tags under today's date. */
    async importVideos(files) {
        const taken = this.tagManager.getAllTags().map(t => t.filename);
        const imported = await Utils.importVideoFiles(files, taken, this.cacheManager, 'clip_imported');
        for (const video of imported) {
            const tag = this.tagManager.addTag('imported', 'Imported', {
                filename: video.filename,
                clipId: video.id,
                duration: video.duration,
                size: video.size,
                thumbnail: video.thumbnail,
                label: 'A'
            });
            this.renderTag(tag);
        }
        this.updateTagsEmptyState();
        this.app.showToast(Utils.importedText(imported.length));
    }

    /** Delete every tag listed under this date. */
    async deleteTagsByDate(dateString) {
        const items = Utils.itemsUnderDate(this.tagsList, dateString);

        for (const item of items) {
            const tag = this.tagManager.getTag(item.id.replace(/^tag-/, ''));
            if (tag && tag.clipId) {
                try {
                    await this.cacheManager.deleteClip(tag.clipId);
                } catch (error) {
                    console.error('Error deleting clip from cache:', error);
                }
            }
            if (tag) this.tagManager.removeTag(tag.id);
            item.remove();
        }

        // Clean up the date separator
        Utils.cleanupEmptyDateSeparator(this.tagsList, dateString);
        this.updateTagsEmptyState();
        this.app.updateTagButtonVisibility();

        this.app.showToast(`Deleted ${items.length} video${items.length !== 1 ? 's' : ''} from ${dateString}`);
    }

    setupDateDeleteHandlers() {
        this.tagsList.addEventListener('click', (e) => {
            const dateDeleteBtn = e.target.closest('.date-delete-btn');
            if (dateDeleteBtn) {
                e.stopPropagation();
                const date = dateDeleteBtn.getAttribute('data-date');
                this.openDeleteDateDialog(date, 'tags');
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

    updateTagsEmptyState() {
        this.refreshLabelFilters();
        const hasTags = this.tagManager.getCount() > 0;
        const clearAllContainer = document.getElementById('clearAllTagsContainer');

        if (hasTags) {
            this.tagsEmpty.classList.add('hidden');
            this.tagsList.classList.remove('hidden');
            clearAllContainer.classList.remove('hidden');
        } else {
            this.tagsEmpty.classList.remove('hidden');
            this.tagsList.classList.add('hidden');
            clearAllContainer.classList.add('hidden');
        }
    }
}
