class RecordingController {
    static CHECK_MS = 10000; // how often the length of a full video is checked
    static DOUBLE_MS = 1000; // the same tag again within this time: a double press

    constructor(app) {
        this.app = app;
        this.pendingClips = new Set(); // tags whose clip is still being cut
        this.splits = new Map(); // cameraId -> the split being saved
        this.joins = new Map(); // cameraId -> the join of the video so far, while recording
        this.kept = new Map(); // cameraId -> keep its pieces up to here: a video could not be saved
    }

    /** Check now and then if a recording is long enough to split, or to join what is recorded so far. */
    watchPartLength() {
        if (this.partCheck) return;
        this.partCheck = setInterval(() => {
            // A full video is at most this long (Settings; 0: no limit). Then
            // a new one starts, with no gap. A long recording is then never
            // in one big file that can get lost.
            const partMs = (this.app.settings.fullVideoMinutes || 0) * 60000;
            // Join the video so far this often (Settings; 0: only at Stop)
            const joinMs = (this.app.settings.joinEveryMinutes || 0) * 60000;
            this.app.recordingStartTimes.forEach((start, cameraId) => {
                if (partMs > 0 && Date.now() - start >= partMs) {
                    this.splitRecording(cameraId);
                    return;
                }
                if (joinMs <= 0) return;
                const video = this.app.fullVideoManager.getAllFullVideos().find(v => v.id === `fullvideo_${cameraId}_${start}`);
                const last = Math.max(start, (video && video.joinedUpTo) || 0);
                if (Date.now() - last >= joinMs) this.joinSoFar(cameraId);
            });
        }, RecordingController.CHECK_MS);
    }

    /**
     * Join and store the full video recorded so far, while it records.
     * It ends just before the newest key frame: the next join starts there.
     * At Stop (or when the page died) only the rest is added.
     */
    joinSoFar(cameraId) {
        if (this.joins.has(cameraId)) return this.joins.get(cameraId);
        if (this.splits.has(cameraId)) return Promise.resolve();
        const work = this._joinSoFar(cameraId)
            .catch(error => console.error('Could not join the full video so far:', error))
            .finally(() => this.joins.delete(cameraId));
        this.joins.set(cameraId, work);
        return work;
    }

    async _joinSoFar(cameraId) {
        const start = this.app.recordingStartTimes.get(cameraId);
        const recorder = this.app.videoRecorders.get(cameraId);
        const manager = this.app.fullVideoManager;
        const video = manager.getAllFullVideos().find(v => v.id === `fullvideo_${cameraId}_${start}`);
        if (!recorder || !recorder.isRecording || !video) return;
        const from = video.joinedUpTo ? video.joinedUpTo + 1 : start;
        const key = await this.app.cacheManager.getRecordingStart(cameraId, Date.now(), from + 1);
        if (!key) return; // no new key frame yet
        const upTo = key.timestamp - 1;
        if (await this.buildFullVideo(video, upTo)) manager.setJoined(video.id, upTo);
    }

    /**
     * End this part of the recording and start the next one. The recorder
     * runs on. The new part starts at the newest key frame; the old part
     * ends just before it. So no frame is lost and none is in both.
     */
    splitRecording(cameraId) {
        if (this.splits.has(cameraId)) return this.splits.get(cameraId);
        const work = this._split(cameraId)
            .catch(error => console.error('Could not split the recording:', error))
            .finally(() => this.splits.delete(cameraId));
        this.splits.set(cameraId, work);
        return work;
    }

    async _split(cameraId) {
        const recorder = this.app.videoRecorders.get(cameraId);
        const camera = this.app.cameraManager.getCamera(cameraId);
        const startTime = this.app.recordingStartTimes.get(cameraId);
        if (!recorder || !recorder.isRecording || !camera || !startTime) return;
        const key = await this.app.cacheManager.getRecordingStart(cameraId, Date.now(), startTime + 1);
        // Stopped meanwhile: Stop saves it
        if (!key || !recorder.isRecording || this.app.recordingStartTimes.get(cameraId) !== startTime) return;
        const splitAt = key.timestamp;
        const old = this.app.fullVideoManager.getAllFullVideos().find(v => v.id === `fullvideo_${cameraId}_${startTime}`);

        // The next part
        this.app.recordingStartTimes.set(cameraId, splitAt);
        const next = this.app.fullVideoManager.addInProgressRecording(cameraId, camera.name, splitAt);
        this.app.inheritField(cameraId, next.sessionId);
        this.app.fullVideoUI.renderFullVideo(next, true);
        this.app.fullVideoUI.updateFullVideosEmptyState();

        // Save the old part. Its pieces stay as far back as rewinding goes.
        if (!old) return;
        await this.joins.get(cameraId); // a join of the old part still running
        await recorder.written;
        await this.finishFullVideo(old, splitAt - 1, recorder);
        const rewindMs = this.app.settings.timeshiftMinutes * 60000;
        if (rewindMs > 0) await this.dropPieces(cameraId, Math.min(splitAt - 1, Date.now() - rewindMs));
    }

    /**
     * Make the full video of `video` from its pieces up to `upTo`, store it
     * and show it, with its progress. Without pieces it shows as lost.
     * An error: the pieces are kept, the next start tries again.
     */
    async finishFullVideo(video, upTo, recorder = null) {
        const manager = this.app.fullVideoManager;
        const ui = this.app.fullVideoUI;
        let result = null;
        ui.showProgress(video, 0);
        try {
            result = await this.buildFullVideo(video, upTo, (done) => ui.showProgress(video, done));
        } catch (error) {
            this.keepForLater(video, upTo, error);
            return;
        }
        ui.saving.delete(video.id);
        if (result) {
            const info = recorder && recorder.videoInfo ? recorder.videoInfo() : {};
            const saved = manager.updateInProgressToCompleted(video.id, { ...info, ...result });
            ui.updateFullVideoItem(saved);
            // Try missing thumbnails again: the app may be back from the background,
            // and after the recording the device has video decoders free (earlier parts)
            if (!saved.thumbnail || !recorder?.isRecording) this.app.tagUI.fillThumbnails();
            await this.saveToFolder(saved);
        } else {
            console.error(`"${video.filename}" is lost: no video was stored`);
            ui.updateFullVideoItem(manager.markLost(video.id));
            await ui.markLostVideos([video]);
        }
    }

    /** A full video could not be saved: keep its pieces, so the next start can try again. */
    keepForLater(video, upTo, error) {
        console.error(`Could not save "${video.filename}". The next start tries again:`, error);
        this.kept.set(video.cameraId, Math.max(upTo, this.kept.get(video.cameraId) || 0));
        const ui = this.app.fullVideoUI;
        ui.saving.delete(video.id);
        ui.failed.add(video.id);
        ui.updateFullVideoItem(video);
    }

    /** Keep track of a tag's clip until it is cut. */
    trackClip(work) {
        this.pendingClips.add(work);
        work.finally(() => this.pendingClips.delete(work));
    }

    /**
     * The recording is saved (or failed): delete its pieces. Tags still
     * being cut need them, so wait for those first.
     */
    async dropPieces(cameraId, upTo) {
        await Promise.allSettled([...this.pendingClips]);
        const from = this.kept.has(cameraId) ? this.kept.get(cameraId) + 1 : 0;
        await this.app.cacheManager.deleteRecordings(cameraId, upTo, from)
            .catch(error => console.error('Could not delete recording pieces:', error));
    }

    /**
     * Chrome closed (or the tablet killed the page) while recording. The
     * pieces are still stored: make the full videos from them, like Stop does.
     * Then delete all pieces older than `pageStart`, the start of this page.
     */
    async recoverInterrupted(pageStart) {
        const manager = this.app.fullVideoManager;
        const all = manager.getAllFullVideos();
        for (const video of manager.getInterrupted()) {
            // A part ends where the next part of this camera starts
            const later = all.filter(v => v.cameraId === video.cameraId && v.timestamp > video.timestamp).map(v => v.timestamp);
            console.warn(`"${video.filename}" was cut off: the page closed while it recorded or saved. Saving it now.`);
            await this.finishFullVideo(video, Math.min(pageStart, ...later) - 1);
        }
        if (this.kept.size === 0) await this.app.cacheManager.deleteRecordingsBefore(pageStart);
    }

    /**
     * Make and store the full video of `video` from its pieces up to `upTo`.
     * Joined while recording already: only the pieces after that are added.
     * Null: no pieces (and nothing joined before).
     * `onProgress` gets how much is done: 0 to 1.
     */
    async buildFullVideo(video, upTo, onProgress) {
        const cache = this.app.cacheManager;
        const sessionId = video.sessionId || video.id;
        const joined = video.joinedUpTo ? await cache.getClip(sessionId) : null;
        const from = joined ? video.joinedUpTo + 1 : video.timestamp;
        let chunks = await cache.getRecordingChunks(video.cameraId, from, upTo);
        if (chunks.every(c => c.key === false)) chunks = []; // no key frame: nothing can play
        if (chunks.length === 0 && !joined) return null;
        const startTime = video.timestamp;
        const endTime = chunks.reduce((end, c) => Math.max(end, c.end ?? c.timestamp), joined ? joined.metadata.endTime : startTime);
        const duration = (endTime - startTime) / 1000;
        const mjpeg = joined ? joined.metadata.type === 'mjpeg-full-video' : chunks[0].type === 'mjpeg-frame';
        if (mjpeg) {
            const frames = [...(joined ? joined.data : []), ...chunks.map(c => c.data)];
            const thumbnail = joined ? joined.metadata.thumbnail : await Utils.thumbnailFromImageBlob(frames[0]);
            if (chunks.length > 0) {
                await cache.storeClip(sessionId, video.cameraId, frames, {
                    type: 'mjpeg-full-video', frameCount: frames.length, duration, startTime, endTime, thumbnail
                });
            }
            const frameRate = duration > 0 ? Math.round(frames.length / duration) : null;
            return { type: 'mjpeg-full-video', duration, frameCount: frames.length, thumbnail, frameRate };
        }
        let blob = joined ? joined.data : null;
        if (chunks.length > 0) {
            // The new pieces are read once, then again with what was joined before.
            // Joining is most of the work; the thumbnail and storing are the last 10%.
            const size = chunks.reduce((sum, c) => sum + c.data.size, 0);
            const first = 0.9 * (blob ? size / (2 * size + blob.size) : 1);
            const rest = await VideoRecorder.buildVideo(chunks, (done) => onProgress?.(done * first));
            blob = blob ? await MediaWorkers.run('join', { blobs: [blob, rest], type: blob.type },
                { onProgress: (done) => onProgress?.(Math.min(0.9, first + done * (0.9 - first))) }) : rest;
            onProgress?.(0.9);
        }
        const thumbnail = joined ? joined.metadata.thumbnail : await Utils.thumbnailFromVideoBlob(blob);
        if (chunks.length > 0) {
            await cache.storeClip(sessionId, video.cameraId, blob, {
                type: 'full-video', duration, mimeType: blob.type, startTime, endTime, thumbnail
            });
        }
        return { type: 'full-video', duration, size: blob.size, mimeType: blob.type, thumbnail };
    }

    /** Also save a full video as a file in the folder the user picked. */
    async saveToFolder(video) {
        const folder = this.app.saveFolder;
        if (!folder.handle || video.type !== 'full-video') return;
        try {
            const clip = await this.app.cacheManager.getClip(video.sessionId || video.id);
            if (!clip) return;
            const name = `${video.filename}.${ProjectFile.extension(clip.data.type)}`;
            if (await folder.save(name, clip.data)) this.app.showToast(`Saved in ${folder.name}: ${name}`);
        } catch (error) {
            console.error('Could not save the video in the folder:', error);
        }
    }

    /**
     * Ask once for storage the browser does not delete when space gets low.
     * Firefox asks the user, and its prompt ends fullscreen: in fullscreen,
     * ask when it ends.
     */
    askForPersistentStorage() {
        if (this.askedToPersist) return;
        this.askedToPersist = true;
        if (document.fullscreenElement) {
            const ask = () => {
                if (document.fullscreenElement) return;
                document.removeEventListener('fullscreenchange', ask);
                this.persistNow();
            };
            document.addEventListener('fullscreenchange', ask);
            return;
        }
        this.persistNow();
    }

    persistNow() {
        this.app.cacheManager.persist()
            .then(kept => { if (!kept) console.warn('The browser may delete saved videos when space gets low'); })
            .catch(error => console.warn('Could not ask for persistent storage:', error));
    }

    /** Start or stop. `lost`: stop because the camera sends nothing any more. */
    async toggleRecording(cameraId, { lost = false } = {}) {
        // Started or stopped by hand: no recording waits to start after a reload
        this.app.cameraController.recordAfterReload.delete(cameraId);
        const recorder = this.app.videoRecorders.get(cameraId);
        const camera = this.app.cameraManager.getCamera(cameraId);
        if (!recorder || !camera) return;

        const recordingIndicator = document.getElementById(`recording-indicator-${cameraId}`);
        const streamStatus = document.getElementById(`stream-status-${cameraId}`);

        // With a start time, but no running recorder: the camera's link broke
        if (recorder.isRecording || this.app.recordingStartTimes.has(cameraId)) {
            // Stop recording and save full video
            const startTime = this.app.recordingStartTimes.get(cameraId);

            recordingIndicator.classList.add('hidden');

            // Update stream status back to connected
            const isMjpeg = recorder.isMjpeg;
            if (!lost) streamStatus.textContent = isMjpeg ? 'Connected (MJPEG)' : 'Connected';

            // Save recording status
            this.app.cameraManager.updateCamera(cameraId, { isRecording: false });

            // Create full video after a short delay to ensure last chunks are saved
            if (startTime) {
                const sessionId = `fullvideo_${cameraId}_${startTime}`;

                // Stop recording
                const stoppedAt = Date.now();
                recorder.stop();
                const ui = this.app.fullVideoUI;
                const video = this.app.fullVideoManager.getAllFullVideos().find(v => v.id === sessionId);
                if (video) ui.showProgress(video, 0); // "Saving...", no more "Recording..."

                // Wait a bit for final chunks to be processed
                setTimeout(async () => {
                    await this.joins.get(cameraId);
                    const pieces = this.app.fullVideoManager.getAllFullVideos().find(v => v.id === sessionId && (v.joinedUpTo || lost));
                    if (pieces) {
                        // Joined while recording: add the rest. Lost: it ends with its last piece.
                        await BaseRecorder.flushed(recorder);
                        await this.finishFullVideo(pieces, Date.now(), recorder);
                    } else {
                        try {
                            const result = await recorder.createFullVideo(sessionId, startTime, (done) => video && ui.showProgress(video, done * 0.9));

                            ui.saving.delete(sessionId);
                            if (result.success) {
                                // Update the in-progress video to completed
                                const updatedVideo = this.app.fullVideoManager.updateInProgressToCompleted(sessionId, result);
                                if (updatedVideo) {
                                    // Update the rendered item
                                    this.app.fullVideoUI.updateFullVideoItem(updatedVideo);
                                    await this.saveToFolder(updatedVideo);
                                } else {
                                    // Fallback: add as new if update failed
                                    const fullVideo = this.app.fullVideoManager.addFullVideo(cameraId, camera.name, result, startTime);
                                    this.app.fullVideoUI.renderFullVideo(fullVideo);
                                }
                                this.app.fullVideoUI.updateFullVideosEmptyState();
                            } else if (video && result.error !== BaseRecorder.NO_DATA) {
                                this.keepForLater(video, stoppedAt, result.error);
                            } else {
                                console.error('Failed to create full video:', result.error);
                                // Remove the in-progress item on failure
                                this.app.fullVideoManager.removeFullVideo(sessionId);
                                document.getElementById(`fullvideo-${sessionId}`)?.remove();
                                this.app.fullVideoUI.updateFullVideosEmptyState();
                            }
                        } catch (error) {
                            this.keepForLater(video || { id: sessionId, cameraId, filename: camera.name }, stoppedAt, error);
                        }
                    }
                    await this.splits.get(cameraId); // the part before still needs its pieces
                    await this.dropPieces(cameraId, stoppedAt);
                }, 500);

                this.app.recordingStartTimes.delete(cameraId);
            } else {
                console.warn('No start time recorded for camera', cameraId);
                recorder.stop();
            }
        } else {
            // Start recording
            this.askForPersistentStorage();
            this.watchPartLength();
            // Access to the save folder must be asked right after a click
            this.app.saveFolder.allowed(true).catch(error => console.warn('No access to the save folder:', error));
            const startTime = Date.now();
            this.app.recordingStartTimes.set(cameraId, startTime);
            await recorder.start();
            this.app.cameraController.showCodec(cameraId); // the type really used
            recordingIndicator.classList.remove('hidden');

            // Update stream status to show recording
            const isMjpeg = recorder.isMjpeg;
            streamStatus.textContent = isMjpeg ? 'Recording (MJPEG)' : 'Recording';

            // Save recording status
            this.app.cameraManager.updateCamera(cameraId, { isRecording: true });

            // Add in-progress item to full videos list
            const inProgressVideo = this.app.fullVideoManager.addInProgressRecording(cameraId, camera.name, startTime);
            this.app.inheritField(cameraId, inProgressVideo.sessionId);
            this.app.fullVideoUI.renderFullVideo(inProgressVideo, true);
            this.app.fullVideoUI.updateFullVideosEmptyState();
        }

        // Update tag button visibility
        this.updateTagButtonVisibility();
    }

    /** The tag bar: a button for each letter A to J (Settings shows only the ones on). */
    renderTagButtons() {
        const bar = document.getElementById('tagButtonsContainer');
        bar.innerHTML = '';
        SportsDashcamApp.TAG_LETTERS.forEach(label => {
            const button = document.createElement('button');
            button.className = 'tag-button';
            button.id = `tagButton${label}`;
            button.dataset.tagLabel = label;
            button.title = `Tag all recording cameras with ${label}. Long press: add details`;
            button.innerHTML = '<span class="material-icons">bookmark</span><span class="tag-label"></span>';
            SportsDashcamApp.paintTag(button, label);
            button.addEventListener('click', () => this.tagAllRecordingCameras(label));
            // Long press: pick event type, phase, team and players first
            TagDetails.attach(this.app, button, label, (at, details) => this.tagAllRecordingCameras(label, at, { details }));
            bar.appendChild(button);
        });
    }

    /** The names of the letters on the tag buttons (Settings → Recording). */
    nameTagButtons() {
        document.querySelectorAll('#tagButtonsContainer .tag-label').forEach(el => {
            const text = this.app.tagTitle(el.parentElement.dataset.tagLabel);
            el.toggleAttribute('data-no-i18n', !text.startsWith('Tag '));
            if (el.dataset.text === text) return; // "Tag A" may be shown in German
            el.dataset.text = text;
            el.textContent = text;
        });
    }

    updateTagButtonVisibility() {
        this.nameTagButtons();
        const startRecordingBtn = document.getElementById('startRecordingBtn');
        const tagButtonsContainer = document.getElementById('tagButtonsContainer');
        let recordingCount = 0;
        let totalCameras = 0;
        let allReady = true;

        // Count cameras and check if all are ready
        this.app.videoRecorders.forEach((recorder, cameraId) => {
            const camera = this.app.cameraManager.getCamera(cameraId);
            const isConnected = this.app.cameraConnections.get(cameraId) !== false;
            const isReady = this.app.cameraReady.get(cameraId) === true;

            if (camera && isConnected) {
                totalCameras++;
                if (!isReady) {
                    allReady = false;
                }
                if (recorder.isRecording) {
                    recordingCount++;
                }
            }
        });

        // Only the tag letters switched on in Settings
        SportsDashcamApp.TAG_LETTERS.forEach(label => {
            const button = document.getElementById(`tagButton${label}`);
            if (button) button.classList.toggle('hidden', !this.app.isTagEnabled(label));
        });

        if (recordingCount > 0) {
            // Recording in progress
            // Update record button to stop mode (red)
            startRecordingBtn.disabled = false;
            startRecordingBtn.classList.add('recording');
            startRecordingBtn.title = 'Stop Recording';
            const icon = startRecordingBtn.querySelector('.material-icons');
            if (icon) icon.textContent = 'stop';
            startRecordingBtn.querySelector('.record-btn-label').textContent = 'Stop';

            // Show tag buttons container (not in the Editor or Studio: they would cover it)
            tagButtonsContainer.classList.toggle('hidden', ['editor', 'studio'].includes(this.app.activeTab));
        } else if (totalCameras > 0) {
            // Hide tag buttons container
            tagButtonsContainer.classList.add('hidden');

            // Update record button to record mode
            startRecordingBtn.classList.remove('recording');
            startRecordingBtn.title = 'Start Recording';
            const icon = startRecordingBtn.querySelector('.material-icons');
            if (icon) icon.textContent = 'fiber_manual_record';
            startRecordingBtn.querySelector('.record-btn-label').textContent = 'Record';

            // Check if all cameras are ready
            if (!allReady) {
                // Disable start recording button - cameras not ready yet
                startRecordingBtn.disabled = true;
            } else {
                // Enable start recording button
                startRecordingBtn.disabled = false;
            }
        } else {
            // No cameras, disable record button and hide tag buttons
            startRecordingBtn.disabled = true;
            startRecordingBtn.classList.remove('recording');
            startRecordingBtn.title = 'Start Recording';
            const icon = startRecordingBtn.querySelector('.material-icons');
            if (icon) icon.textContent = 'fiber_manual_record';
            startRecordingBtn.querySelector('.record-btn-label').textContent = 'Record';
            tagButtonsContainer.classList.add('hidden');
        }

        this.keepRoomForTagBar(tagButtonsContainer);

        // Update filter visibility
        this.app.tagUI.updateTagFilterVisibility();
    }

    /**
     * The tag buttons float over the bottom of the page. While they show, the
     * camera list gets that much room at its end, so each camera can be
     * scrolled up above them (e.g. to reach its fullscreen button).
     */
    keepRoomForTagBar(bar) {
        const update = () => {
            const height = bar.classList.contains('hidden') ? 0 : bar.offsetHeight;
            document.documentElement.style.setProperty('--tag-bar-height', `${height}px`);
        };
        if (!this.tagBarObserver) {
            // Its height changes when the buttons wrap (narrow screen, more labels)
            this.tagBarObserver = new ResizeObserver(update);
            this.tagBarObserver.observe(bar);
        }
        update();
    }

    /** Tag the scene at `at` (ms): now, or an earlier moment (rewound in the timeshift). */
    async saveVideoClip(cameraId, label = 'A', at = Date.now(), by = null, details = null) {
        const recorder = this.app.videoRecorders.get(cameraId);
        const camera = this.app.cameraManager.getCamera(cameraId);

        if (!recorder || !camera) return;

        // Compute tag timing up front so the catch path can reuse the same values.
        const tagTimestamp = at;
        // The recorder's start: also before a split, the pieces are still there
        const recordingStartTime = recorder.startedAt;
        const requestedPreTagDuration = this.app.settings.preTagDuration * 1000;
        const actualPreTagDuration = Math.min(requestedPreTagDuration, tagTimestamp - recordingStartTime);
        const videoStartTime = tagTimestamp - actualPreTagDuration;
        const tagOffsetSeconds = Math.round(actualPreTagDuration / 1000);
        const baseName = `${camera.name}-${Utils.formatTimestamp(new Date(videoStartTime))}-at-${tagOffsetSeconds}s`;
        const totalDuration = this.app.settings.preTagDuration + this.app.settings.postTagDuration;
        const clipId = `clip_${cameraId}_${tagTimestamp}`;

        // The same letter from the same source less than 1 s apart: a double
        // press, ignored. Any other tag with the same name gets a number.
        const others = this.app.tagManager.getAllTags().filter(t => t.cameraId === cameraId);
        if (others.some(t => t.label === label && (t.taggedBy || null) === (by || null)
            && Math.abs(t.tagTimestamp - tagTimestamp) < RecordingController.DOUBLE_MS)) {
            return { success: false, cameraName: camera.name, duplicate: true };
        }
        const names = new Set(others.map(t => t.filename));
        let filename = baseName;
        for (let n = 2; names.has(filename); n++) filename = `${baseName}-${n}`;

        try {

            // Create tag with metadata first
            const tagData = {
                filename,
                // Until the clip is made: the video there can be (less right after the start)
                duration: actualPreTagDuration / 1000 + this.app.settings.postTagDuration,
                segments: recorder.segments.length,
                size: 0,
                // The real time before the tag: where it is in the clip
                preTagDuration: Math.round(actualPreTagDuration / 100) / 10,
                postTagDuration: this.app.settings.postTagDuration,
                clipId,
                tagTimestamp,
                isMjpeg: recorder.isMjpeg,
                frameCount: 0,
                label,
                taggedBy: by || undefined, // a remote control: its name
                details: details || undefined // picked after a long press: for the Studio
            };

            const tag = this.app.tagManager.addTag(cameraId, camera.name, tagData);
            this.app.inheritField(cameraId, clipId);
            this.app.tagUI.renderTag(tag);
            this.app.tagUI.updateTagsEmptyState();
            this.updateTagButtonVisibility();

            // Wait for postTag duration before creating clip
            // Wait until the time after the tag is recorded (not at all for an earlier moment)
            const wait = Math.max(0, tagTimestamp + this.app.settings.postTagDuration * 1000 - Date.now());
            const made = new Promise(resolve => setTimeout(resolve, wait)).then(async () => {
                try {
                    const result = await recorder.createClipFromCache(tagTimestamp, clipId);

                    // Update tag with actual duration, frame count, and thumbnail if available
                    if (result.success) {
                        if (result.duration !== undefined) {
                            tag.duration = result.duration;
                        }
                        if (result.frameCount) {
                            tag.frameCount = result.frameCount;
                        }
                        if (result.thumbnail) {
                            tag.thumbnail = result.thumbnail;
                        }
                        this.app.tagManager.saveToStorage();

                        // Update the rendered tag
                        const tagElement = document.getElementById(`tag-${tag.id}`);
                        if (tagElement) {
                            const sizeElement = tagElement.querySelector('.tag-info-row:nth-child(3) span:nth-child(2)');
                            if (sizeElement) {
                                if (recorder.isMjpeg && result.frameCount) {
                                    sizeElement.textContent = `${tag.duration.toFixed(1)}s (${result.frameCount} frames)`;
                                } else {
                                    sizeElement.textContent = `${tag.duration.toFixed(1)}s`;
                                }
                            }

                            // Update thumbnail if available
                            if (result.thumbnail) {
                                const thumbnailElement = tagElement.querySelector('.tag-thumbnail img');
                                if (thumbnailElement) {
                                    thumbnailElement.src = result.thumbnail;
                                }
                            }
                        }
                    }
                } catch (err) {
                    console.error('Error creating delayed clip:', err);
                }
            });
            this.trackClip(made);

            return { success: true, cameraName: camera.name, filename, tag, made };
        } catch (error) {
            console.error('Error saving clip:', error);

            // Still create a minimal tag entry even when video save fails.
            const tagData = {
                filename,
                duration: totalDuration,
                segments: 0,
                size: 0,
                preTagDuration: this.app.settings.preTagDuration,
                postTagDuration: this.app.settings.postTagDuration,
                videoUrl: null
            };

            const tag = this.app.tagManager.addTag(cameraId, camera.name, tagData);
            this.app.tagUI.renderTag(tag);
            this.app.tagUI.updateTagsEmptyState();
            this.updateTagButtonVisibility();

            return { success: true, cameraName: camera.name, error: error.message };
        }
    }

    async toggleRecordingAll() {
        // Check if any cameras are currently recording
        let anyRecording = false;
        this.app.videoRecorders.forEach((recorder) => {
            if (recorder.isRecording) {
                anyRecording = true;
            }
        });

        if (anyRecording) {
            // Stop all recording cameras
            await this.stopRecordingAllCameras();
        } else {
            // Start recording on all cameras
            await this.startRecordingAllCameras();
        }
    }

    async stopRecordingAllCameras() {
        const startRecordingBtn = document.getElementById('startRecordingBtn');
        startRecordingBtn.disabled = true;

        // Find all cameras that are currently recording
        const camerasToStop = [];
        this.app.videoRecorders.forEach((recorder, cameraId) => {
            if (recorder.isRecording || this.app.recordingStartTimes.has(cameraId)) {
                camerasToStop.push(cameraId);
            }
        });

        // Stop recording on all cameras
        for (const cameraId of camerasToStop) {
            await this.toggleRecording(cameraId);
        }

        startRecordingBtn.disabled = false;
    }

    async startRecordingAllCameras() {
        const startRecordingBtn = document.getElementById('startRecordingBtn');
        startRecordingBtn.disabled = true;

        // Find all connected cameras that are not recording
        const camerasToRecord = [];
        let notReady = false;

        this.app.videoRecorders.forEach((recorder, cameraId) => {
            const isConnected = this.app.cameraConnections.get(cameraId) !== false;
            const isReady = this.app.cameraReady.get(cameraId) === true;

            if (isConnected && !recorder.isRecording) {
                if (!isReady) {
                    notReady = true;
                } else {
                    camerasToRecord.push(cameraId);
                }
            }
        });

        if (camerasToRecord.length === 0) {
            startRecordingBtn.disabled = false;

            // If cameras are not ready, button will already be in disabled state from updateTagButtonVisibility
            if (notReady) {
                this.app.showToast('Cannot start recording: One or more cameras are not ready');
            }
            return;
        }

        // If any camera is not ready, don't start recording
        if (notReady) {
            startRecordingBtn.disabled = false;
            this.app.showToast('Cannot start recording: One or more cameras are not ready');
            return;
        }

        // Start recording on all cameras
        for (const cameraId of camerasToRecord) {
            await this.toggleRecording(cameraId);
        }

        startRecordingBtn.disabled = false;
    }

    /**
     * Tag all recording cameras. `at`: the moment (ms); default now.
     * `from`: a remote control: `by` (its name, kept on the tag) and
     * `cameraId` (it tags only this camera; null: all). `details`: event
     * type, phase, team and players for the Studio (see TagDetails).
     * Returns how many cameras were tagged.
     */
    async tagAllRecordingCameras(label = 'A', at = Date.now(), { by = null, cameraId: only = null, details = null } = {}) {
        // Find all cameras that are currently recording
        const recordingCameras = [];
        this.app.videoRecorders.forEach((recorder, cameraId) => {
            if (recorder.isRecording && (!only || cameraId === only)) {
                recordingCameras.push(cameraId);
            }
        });

        if (recordingCameras.length === 0) {
            return 0;
        }

        // Save clips from all recording cameras with the specified label
        const results = await Promise.all(
            recordingCameras.map(cameraId => this.saveVideoClip(cameraId, label, at, by, details))
        );
        // A toast with a button: open the new tag in the Editor. The camera in
        // fullscreen first, if it was tagged.
        const fullscreenId = this.app.cameraController.videoFullscreenId;
        const done = results.filter(r => r && r.tag);
        const shown = done.find(r => r.tag.cameraId === fullscreenId) || done[0];
        if (shown) {
            const open = { label: 'Open in QuickDraw', run: () => this.openTagInEditor(shown.tag, shown.made) };
            const add = { label: 'Add details', run: () => this.addDetails(label, done.map(r => r.tag)) };
            this.app.showToast(`Tagged ${this.app.tagName(label) || label}${by ? ` by ${by}` : ''}`, 6000, open, details ? null : add);
        }
        return done.length;
    }

    /** "Add details" in the toast: event, team and players for tags just made. */
    async addDetails(label, tags) {
        const details = await this.app.tagDetails.open(label, { ok: 'Save' });
        if (!details) return;
        const { tagManager } = this.app;
        // Changed in place: the clip may still be in the making, it writes into the same tag
        tags.forEach(({ id }) => {
            const tag = tagManager.getTag(id);
            if (tag) tag.details = details;
        });
        tagManager.saveToStorage();
    }

    /**
     * Open a new tag in the Editor (once its clip is cut). Closing the Editor
     * goes back: to the camera in fullscreen at the tag's start, or to the tab.
     * `view`: 'editor' (QuickDraw) or 'studio'.
     */
    async openTagInEditor(tag, made = null, view = 'editor') {
        const cameras = this.app.cameraController;
        const back = { tab: this.app.activeTab || 'cameras', cameraId: cameras.videoFullscreenId, time: TimeshiftPlayer.tagStart(tag, this.app.settings) };
        // The Editor cannot show over the camera view
        if (back.cameraId) cameras.leaveVideoFullscreen();
        await this.app.editorUI.openFrom(tag, back.tab, () => {
            if (!back.cameraId || !this.app.videoRecorders.has(back.cameraId)) return;
            cameras.enterVideoFullscreen(back.cameraId);
            cameras.timeshift.seekTo(back.time);
        }, view, made); // fullscreen at once, the video when its clip is cut
    }
}
