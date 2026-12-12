/**
 * FullVideoUI - UI controller for full video recordings sidebar
 * Requires: FullVideoManager, CacheManager
 */
class FullVideoUI {
    constructor(app) {
        this.app = app;
        this.fullVideoManager = app.fullVideoManager;
        this.cacheManager = app.cacheManager;
        this.fullVideosList = document.getElementById('fullVideosList');
        this.fullVideosEmpty = document.getElementById('fullVideosEmpty');
        this.recovering = new Set(); // ids of recordings being made from their pieces
    }

    loadFullVideos() {
        // Recordings cut off when the page closed: they are made again from their pieces
        this.fullVideoManager.getInterrupted().forEach(v => this.recovering.add(v.id));

        // Clear existing content
        this.fullVideosList.innerHTML = '';

        const fullVideos = this.fullVideoManager.getAllFullVideos();
        console.log('Loading full videos:', fullVideos.length);

        // Group videos by date
        const videosByDate = Utils.groupByDate(fullVideos);

        // Render videos with date separators
        videosByDate.forEach(group => {
            // Add date separator
            const separator = Utils.createDateSeparator(group.date);
            this.fullVideosList.appendChild(separator);

            // Add videos for this date
            group.items.forEach(video => {
                const videoItem = this.createFullVideoItem(video, false);
                this.fullVideosList.appendChild(videoItem);
            });
        });

        this.updateFullVideosEmptyState();
        this.markLostVideos(fullVideos.filter(v => !this.recovering.has(v.id)));

        // Generate missing thumbnails for full videos
        fullVideos.forEach(video => {
            if (!video.thumbnail && video.type !== 'lost') {
                this.app.tagUI.generateMissingThumbnail(video, 'fullvideo');
            }
        });
    }

    /** Show the videos whose file is missing as lost: they cannot play. */
    async markLostVideos(videos) {
        for (const video of videos) {
            try {
                if (await this.cacheManager.hasClip(video.sessionId || video.id)) continue;
            } catch (error) {
                console.warn('Could not check video:', error);
                continue;
            }
            const item = document.getElementById(`fullvideo-${video.id}`);
            if (item) FullVideoUI.showLost(item);
        }
    }

    /** Mark an item as lost: only Delete works. */
    static showLost(item) {
        if (item.classList.contains('video-lost')) return;
        item.classList.add('video-lost');
        item.querySelectorAll('.tag-details, .tag-settings, .tag-item-actions').forEach(el => el.remove());
        const note = document.createElement('div');
        note.className = 'tag-info-row video-lost-note';
        note.innerHTML = '<span class="material-icons">error_outline</span><span>Video lost: it was not saved</span>';
        // In place of the length and size, which are not right
        const sizeRow = [...item.querySelectorAll('.tag-info-row')].find(row => row.textContent.includes('timer'));
        if (sizeRow) sizeRow.replaceWith(note);
        else item.querySelector('.tag-info').prepend(note);
        // No playing: a click does nothing (except on Delete)
        item.addEventListener('click', (e) => {
            if (!e.target.closest('.tag-delete')) e.stopImmediatePropagation();
        }, true);
    }

    renderFullVideo(video, isInProgress = false) {
        const videoDate = Utils.getDateString(new Date(video.timestamp));
        Utils.renderItemIntoDateList(this.fullVideosList, videoDate, this.createFullVideoItem(video, isInProgress));
    }

    updateFullVideoItem(video) {
        const existingItem = document.getElementById(`fullvideo-${video.id}`);
        if (existingItem) {
            // Replace with updated version
            const updatedItem = this.createFullVideoItem(video, false);
            existingItem.replaceWith(updatedItem);
        }
    }

    createFullVideoItem(video, isInProgress = false) {
        const item = this.buildFullVideoItem(video, isInProgress);
        Utils.appendItemLabels(item, video.labels);
        return item;
    }

    buildFullVideoItem(video, isInProgress) {
        const item = document.createElement('div');
        item.className = 'tag-item';
        item.id = `fullvideo-${video.id}`;

        // Add special styling for in-progress recordings
        if (isInProgress || video.isRecording) {
            item.style.borderLeft = '4px solid #f44336';
            item.style.backgroundColor = 'rgba(244, 67, 54, 0.05)';
        }

        const date = new Date(video.timestamp);
        const timeStr = Utils.formatTime(date);
        const dateStr = Utils.formatDate(date);

        let durationText, typeText, sizeText;

        if (isInProgress || video.isRecording) {
            // In-progress recording
            const saving = this.recovering.has(video.id);
            durationText = saving ? 'Saving...' : 'Recording...';
            typeText = 'Recording';
            sizeText = saving ? 'Recovered' : 'In Progress';

            item.innerHTML = `
                <div class="tag-thumbnail">
                    <img src="${video.thumbnail || 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'120\' height=\'90\'%3E%3Crect width=\'120\' height=\'90\' fill=\'%23E7E0EC\'/%3E%3Ctext x=\'50%25\' y=\'50%25\' dominant-baseline=\'middle\' text-anchor=\'middle\' font-family=\'Arial\' font-size=\'14\' fill=\'%2349454F\'%3ELoading...%3C/text%3E%3C/svg%3E'}" alt="Thumbnail" />
                </div>
                <div class="tag-content">
                    <div class="tag-header">
                        <div class="tag-title" style="display: flex; align-items: center; gap: 8px;">
                            <span class="recording-dot-large" style="animation: pulse 1.5s infinite;"></span>
                            <span title="${Utils.escapeHtml(video.filename || video.cameraName)}">${Utils.escapeHtml(video.filename || video.cameraName)}</span>
                        </div>
                        <button class="tag-delete" data-video-id="${video.id}" title="Delete video" style="opacity: 0.5;" disabled>
                            <span class="material-icons">delete</span>
                        </button>
                    </div>
                    <div class="tag-info">
                        <div class="tag-info-row">
                            <span class="material-icons">schedule</span>
                            <span>${timeStr} - ${dateStr}</span>
                        </div>
                        ${FullVideoUI.videoInfoRow(video)}
                        <div class="tag-info-row">
                            <span class="material-icons">timer</span>
                            <span>${durationText}</span>
                            <span class="material-icons tag-info-next">storage</span>
                            <span>${sizeText}</span>
                        </div>
                        ${Utils.notesRow(video.notes)}
                    </div>
                </div>
            `;

            // Don't attach click event for in-progress videos
        return item;
        } else {
            // Completed recording
            const durationMin = Math.floor(video.duration / 60);
            const durationSec = Math.floor(video.duration % 60);
            durationText = `${durationMin}m ${durationSec}s`;

            typeText = video.type === 'mjpeg-full-video' ? 'MJPEG' : 'Video';
            sizeText = video.size ? Utils.formatBytes(video.size) : `${video.frameCount} frames`;

            item.innerHTML = `
                <div class="tag-thumbnail">
                    <img src="${video.thumbnail || 'data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'120\' height=\'90\'%3E%3Crect width=\'120\' height=\'90\' fill=\'%23E7E0EC\'/%3E%3Ctext x=\'50%25\' y=\'50%25\' dominant-baseline=\'middle\' text-anchor=\'middle\' font-family=\'Arial\' font-size=\'14\' fill=\'%2349454F\'%3ELoading...%3C/text%3E%3C/svg%3E'}" alt="Thumbnail" />
                </div>
                <div class="tag-content">
                    <div class="tag-header">
                        <div class="tag-title" title="${Utils.escapeHtml(video.filename || video.cameraName)}">${Utils.escapeHtml(video.filename || video.cameraName)}</div>
                        <button class="tag-details" title="Details: all about this video">
                            <span class="material-icons">info</span>
                            <span>Details</span>
                        </button>
                        <button class="tag-settings" title="Settings: name, field, notes">
                            <span class="material-icons">settings</span>
                        </button>
                        <button class="tag-delete" data-video-id="${video.id}" title="Delete video">
                            <span class="material-icons">delete</span>
                        </button>
                    </div>
                    <div class="tag-info">
                        <div class="tag-info-row">
                            <span class="material-icons">schedule</span>
                            <span>${timeStr} - ${dateStr}</span>
                        </div>
                        ${FullVideoUI.videoInfoRow(video)}
                        <div class="tag-info-row">
                            <span class="material-icons">timer</span>
                            <span>${durationText}</span>
                            <span class="material-icons tag-info-next">storage</span>
                            <span>${sizeText}</span>
                        </div>
                        ${Utils.notesRow(video.notes)}
                    </div>
                </div>
                <div class="tag-item-actions">
                    <button class="tag-open-editor" title="Open in the Editor">
                        <span class="material-icons">video_settings</span>
                        <span>Open in Editor (Fullscreen)</span>
                    </button>
                    <button class="tag-open-editor-full" title="Open in the Editor, in fullscreen. Closing it goes back to this list.">
                        <span class="material-icons">open_in_full</span>
                        <span>Fullscreen Editor</span>
                    </button>
                    <button class="tag-open-studio" title="Open in the Studio: events on a timeline">
                        <span class="material-icons">analytics</span>
                        <span>Open in Studio</span>
                    </button>
                </div>
            `;

            // Open in the Studio or the Editor (switches to that tab)
            item.querySelector('.tag-open-studio').addEventListener('click', async (e) => {
                e.stopPropagation();
                await this.app.editorUI.open(this.playerItem(video), { tab: 'studio' });
            });
            item.querySelector('.tag-open-editor').addEventListener('click', async (e) => {
                e.stopPropagation();
                await this.app.editorUI.open(this.playerItem(video));
            });
            // The Editor in fullscreen
            item.querySelector('.tag-open-editor-full').addEventListener('click', async (e) => {
                e.stopPropagation();
                await this.app.editorUI.openFrom(this.playerItem(video), 'fullVideos');
            });

            // Details: the player dialog with all the information
            item.querySelector('.tag-details').addEventListener('click', (e) => {
                e.stopPropagation();
                this.openFullVideoPlayer(video);
            });

            // Attach delete event listener
            item.querySelector('.tag-delete').addEventListener('click', async (e) => {
                e.stopPropagation();
                const name = video.filename || video.cameraName;
                if (!(await Modal.confirm(`Delete "${name}"?`, { ok: 'Delete', danger: true }))) return;
                await this.removeFullVideo(video.id);
            });

            item.querySelector('.tag-settings').addEventListener('click', (e) => {
                e.stopPropagation();
                this.app.itemSettings.open(video, true);
            });

            // A click on the item plays it in fullscreen (not on its buttons)
            item.addEventListener('click', (e) => {
                if (e.target.closest('.tag-delete, .tag-settings, .tag-details, .tag-item-actions')) return;
                this.app.playInFullscreen(this.playerItem(video));
            });
        }

        return item;
    }

    /** Row "1280×720 · 30 fps"; empty when not known (older videos, still recording). */
    static videoInfoRow(video) {
        if (!video.width || !video.height) return '';
        const frameRate = video.frameRate ? ` · ${video.frameRate} fps` : '';
        return `
                        <div class="tag-info-row tag-video-info">
                            <span class="material-icons">aspect_ratio</span>
                            <span>${video.width}×${video.height}${frameRate}</span>
                        </div>`;
    }

    async removeFullVideo(videoId) {
        // Get video info before deletion
        const videos = this.fullVideoManager.getAllFullVideos();
        const video = videos.find(v => v.id === videoId);
        const videoDate = video ? Utils.getDateString(new Date(video.timestamp)) : null;

        // Delete from cache
        try {
            await this.cacheManager.deleteClip(videoId);
            console.log('Deleted full video from cache:', videoId);
        } catch (error) {
            console.error('Error deleting full video from cache:', error);
        }

        // Remove from manager
        this.fullVideoManager.removeFullVideo(videoId);

        // Remove from DOM
        document.getElementById(`fullvideo-${videoId}`)?.remove();

        // Clean up empty date separator if needed
        if (videoDate) {
            Utils.cleanupEmptyDateSeparator(this.fullVideosList, videoDate);
        }

        this.updateFullVideosEmptyState();
    }

    async openFullVideoPlayer(video) {
        await this.app.openVideoPlayer(this.playerItem(video));
    }

    /** A full video as the player and the Editor want it (like a tag). */
    playerItem(video) {
        return {
            clipId: video.sessionId,
            filename: video.filename || `${video.cameraName} - Full Recording`,
            timestamp: video.timestamp,
            cameraName: video.cameraName,
            duration: video.duration,
            isMjpeg: video.type === 'mjpeg-full-video',
            isFullVideo: true, // no tag category
            fullVideoId: video.id,
            labels: video.labels || []
        };
    }

    updateFullVideosEmptyState() {
        this.refreshLabelFilters();
        const hasVideos = this.fullVideoManager.getCount() > 0;
        const clearAllContainer = document.getElementById('clearAllFullVideosContainer');

        if (hasVideos) {
            this.fullVideosEmpty.classList.add('hidden');
            this.fullVideosList.classList.remove('hidden');
            clearAllContainer.classList.remove('hidden');
        } else {
            this.fullVideosEmpty.classList.remove('hidden');
            this.fullVideosList.classList.add('hidden');
            clearAllContainer.classList.add('hidden');
        }
    }

    async clearAllFullVideos() {
        if (!(await Modal.confirm('Clear all full videos? This cannot be undone.', { ok: 'Clear all', danger: true }))) return;
        const videos = this.fullVideoManager.getAllFullVideos();

        this.fullVideoManager.clearAll();

        // Delete all clips from cache
        for (const video of videos) {
            try {
                await this.cacheManager.deleteClip(video.sessionId);
                console.log('Deleted full video from cache:', video.sessionId);
            } catch (error) {
                console.error('Error deleting full video from cache:', error);
            }
        }

        this.fullVideosList.innerHTML = '';
        this.updateFullVideosEmptyState();
    }

    /** Filter chips for all labels used by full videos. */
    refreshLabelFilters() {
        Utils.renderLabelFilters(document.getElementById('fullVideoLabelFilters'),
            Utils.allLabels(this.fullVideoManager.getAllFullVideos(), this.app.settings.labels), () => this.applyLabelFilters());
    }

    applyLabelFilters() {
        const selected = Utils.selectedLabels(document.getElementById('fullVideoLabelFilters'));
        this.fullVideosList.querySelectorAll('.tag-item').forEach(item => {
            item.style.display = Utils.matchesLabels(item, selected) ? '' : 'none';
        });
        Utils.updateSeparatorVisibility(this.fullVideosList);
    }

    /** Import video files as full videos under today's date. */
    async importVideos(files) {
        const taken = this.fullVideoManager.getAllFullVideos().map(v => v.filename);
        const imported = await Utils.importVideoFiles(files, taken, this.cacheManager, 'fullvideo_imported');
        for (const video of imported) {
            const fullVideo = this.fullVideoManager.addFullVideo('imported', 'Imported', {
                sessionId: video.id,
                duration: video.duration,
                type: 'imported',
                size: video.size,
                mimeType: video.mimeType,
                thumbnail: video.thumbnail
            }, Date.now());
            fullVideo.filename = video.filename;
            this.fullVideoManager.saveToStorage();
            this.renderFullVideo(fullVideo);
        }
        this.updateFullVideosEmptyState();
        this.app.showToast(Utils.importedText(imported.length));
    }

    /** Delete every full video listed under this date. */
    async deleteVideosByDate(dateString) {
        const items = Utils.itemsUnderDate(this.fullVideosList, dateString);

        for (const item of items) {
            const id = item.id.replace(/^fullvideo-/, '');
            const video = this.fullVideoManager.getAllFullVideos().find(v => v.id === id);
            try {
                await this.cacheManager.deleteClip(video ? (video.sessionId || video.id) : id);
            } catch (error) {
                console.error('Error deleting video from cache:', error);
            }
            this.fullVideoManager.removeFullVideo(id);
            item.remove();
        }

        // Clean up the date separator
        Utils.cleanupEmptyDateSeparator(this.fullVideosList, dateString);
        this.updateFullVideosEmptyState();

        this.app.showToast(`Deleted ${items.length} video${items.length !== 1 ? 's' : ''} from ${dateString}`);
    }
}
