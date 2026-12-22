/**
 * TagManager - Handles saved scenes (video tags/clips) management and localStorage persistence
 */
class TagManager extends LocalStorageRepository {
    constructor() {
        super('sportsDashcam_tags');
        this.tags = this.loadFromStorage();
    }

    _getItems() { return this.tags; }

    generateId() { return super.generateId('tag'); }

    /**
     * Add a new tag/clip
     */
    addTag(cameraId, cameraName, clipData) {
        const tag = {
            id: this.generateId(),
            cameraId,
            cameraName,
            filename: clipData.filename,
            duration: clipData.duration,
            segments: clipData.segments,
            size: clipData.size,
            recordingMode: clipData.recordingMode || 'simulation',
            timestamp: new Date().toISOString(),
            note: clipData.note,
            clipId: clipData.clipId,
            isMjpeg: clipData.isMjpeg || false,
            frameCount: clipData.frameCount || 0,
            preTagDuration: clipData.preTagDuration,
            postTagDuration: clipData.postTagDuration,
            tagTimestamp: clipData.tagTimestamp,
            thumbnail: clipData.thumbnail,
            label: clipData.label,
            taggedBy: clipData.taggedBy, // the remote control that tagged (none: tagged here)
            details: clipData.details // for the Studio: { typeId, teamId, players } (long press)
        };

        // Add to beginning of array (newest first)
        this.tags.unshift(tag);

        // Keep only last 100 tags to avoid localStorage overflow
        if (this.tags.length > 100) {
            this.tags = this.tags.slice(0, 100);
        }

        this.saveToStorage();
        return tag;
    }

    /**
     * Remove a tag by ID
     */
    removeTag(tagId) {
        this.tags = this.tags.filter(t => t.id !== tagId);
        this.saveToStorage();
    }

    /**
     * Get a tag by ID
     */
    getTag(tagId) {
        return this.tags.find(t => t.id === tagId);
    }

    /**
     * Update a tag by ID
     */
    updateTag(tagId, updates) {
        const index = this.tags.findIndex(t => t.id === tagId);
        if (index !== -1) {
            this.tags[index] = { ...this.tags[index], ...updates };
            this.saveToStorage();
            return this.tags[index];
        }
        return null;
    }

    /**
     * Save a tag from the Adjust dialog: moved by `seconds`, optional new `pre` / `post`
     * seconds around the moment, and `details`. In a full video (`keepScene`), the scene
     * moves along with the moment; in a tag's own clip, the moment moves inside the clip.
     */
    adjustTag(tagId, { seconds = 0, pre, post, keepScene = false, details }) {
        const tag = this.getTag(tagId);
        const changes = { details };
        if (seconds) {
            changes.tagTimestamp = EditorUI.tagMoment(tag) + seconds * 1000;
            if (!keepScene) {
                changes.preTagDuration = Math.max(0, (tag.preTagDuration ?? 0) + seconds);
                if (tag.postTagDuration != null) changes.postTagDuration = Math.max(0, tag.postTagDuration - seconds);
            }
        }
        if (pre !== undefined) changes.preTagDuration = Math.max(0, pre);
        if (post !== undefined) changes.postTagDuration = Math.max(0, post);
        return this.updateTag(tagId, changes);
    }

    /**
     * Get all tags
     */
    getAllTags() {
        return [...this.tags];
    }

    /**
     * Clear all tags - caller is responsible for user confirmation.
     */
    clearAll() {
        this.tags = [];
        this.saveToStorage();
    }

    /**
     * Get tags count
     */
    getCount() {
        return this.tags.length;
    }

}
