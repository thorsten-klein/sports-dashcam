/**
 * SceneManager - Handles the saved scenes and localStorage persistence
 */
class SceneManager extends LocalStorageRepository {
    constructor() {
        super('sportsDashcam_tags');
        this.scenes = this.loadFromStorage();
    }

    _getItems() { return this.scenes; }

    generateId() { return super.generateId('tag'); }

    /**
     * Add a new scene/clip
     */
    addScene(cameraId, cameraName, clipData) {
        const scene = {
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
            taggedBy: clipData.taggedBy, // the remote control that saved (none: saved here)
            details: clipData.details // for the Studio: { typeId, teamId, players } (long press)
        };

        // Add to beginning of array (newest first)
        this.scenes.unshift(scene);

        // Keep only last 100 scenes to avoid localStorage overflow
        if (this.scenes.length > 100) {
            this.scenes = this.scenes.slice(0, 100);
        }

        this.saveToStorage();
        return scene;
    }

    /**
     * Remove a scene by ID
     */
    removeScene(sceneId) {
        this.scenes = this.scenes.filter(t => t.id !== sceneId);
        this.saveToStorage();
    }

    /**
     * Get a scene by ID
     */
    getScene(sceneId) {
        return this.scenes.find(t => t.id === sceneId);
    }

    /**
     * Update a scene by ID
     */
    updateScene(sceneId, updates) {
        const index = this.scenes.findIndex(t => t.id === sceneId);
        if (index !== -1) {
            this.scenes[index] = { ...this.scenes[index], ...updates };
            this.saveToStorage();
            return this.scenes[index];
        }
        return null;
    }

    /**
     * Save a scene from the Adjust dialog: moved by `seconds`, optional new `pre` / `post`
     * seconds around the moment, and `details`. In a full video (`keepScene`), the scene
     * moves along with the moment; in a scene's own clip, the moment moves inside the clip.
     */
    adjustScene(sceneId, { seconds = 0, pre, post, keepScene = false, details }) {
        const scene = this.getScene(sceneId);
        const changes = { details };
        if (seconds) {
            changes.tagTimestamp = EditorUI.sceneMoment(scene) + seconds * 1000;
            if (!keepScene) {
                changes.preTagDuration = Math.max(0, (scene.preTagDuration ?? 0) + seconds);
                if (scene.postTagDuration != null) changes.postTagDuration = Math.max(0, scene.postTagDuration - seconds);
            }
        }
        if (pre !== undefined) changes.preTagDuration = Math.max(0, pre);
        if (post !== undefined) changes.postTagDuration = Math.max(0, post);
        return this.updateScene(sceneId, changes);
    }

    /**
     * Get all scenes
     */
    getAllScenes() {
        return [...this.scenes];
    }

    /**
     * Clear all scenes - caller is responsible for user confirmation.
     */
    clearAll() {
        this.scenes = [];
        this.saveToStorage();
    }

    /**
     * Get scenes count
     */
    getCount() {
        return this.scenes.length;
    }

}
