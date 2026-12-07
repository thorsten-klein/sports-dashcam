/**
 * FullVideoManager - Manages full video recordings metadata
 */
class FullVideoManager extends LocalStorageRepository {
    constructor() {
        super('sportsDashcam_fullVideos');
        this.fullVideos = this.loadFromStorage();
    }

    _getItems() { return this.fullVideos; }

    /**
     * Add an in-progress recording placeholder
     */
    addInProgressRecording(cameraId, cameraName, startTime) {
        const sessionId = `fullvideo_${cameraId}_${startTime}`;

        // Check if already exists
        const existingIndex = this.fullVideos.findIndex(v => v.id === sessionId);
        if (existingIndex !== -1) {
            return this.fullVideos[existingIndex];
        }

        // Format timestamp as YYYYMMDD-HHMMSS
        const formattedTime = Utils.formatTimestamp(new Date(startTime));

        const filename = `${cameraName}-${formattedTime}`;

        const inProgressVideo = {
            id: sessionId,
            cameraId,
            cameraName,
            filename: filename,
            timestamp: startTime,
            duration: 0,
            type: 'in-progress',
            isRecording: true,
            sessionId: sessionId
        };

        this.fullVideos.unshift(inProgressVideo);
        this.saveToStorage();
        return inProgressVideo;
    }

    /**
     * Update an in-progress recording to completed
     */
    updateInProgressToCompleted(sessionId, videoData) {
        const index = this.fullVideos.findIndex(v => v.id === sessionId);
        if (index === -1) return null;

        const existingVideo = this.fullVideos[index];

        // Update with actual data
        this.fullVideos[index] = {
            ...existingVideo,
            duration: videoData.duration,
            type: videoData.type,
            frameCount: videoData.frameCount,
            size: videoData.size || 0,
            mimeType: videoData.mimeType,
            isRecording: false,
            joinedUpTo: undefined, // done: nothing more to add
            thumbnail: videoData.thumbnail,
            ...FullVideoManager.videoInfo(videoData)
        };

        this.saveToStorage();
        return this.fullVideos[index];
    }

    /**
     * Add a full video
     */
    /** Size and frame rate of a recording, as far as known. */
    static videoInfo({ width, height, frameRate }) {
        return { width: width || null, height: height || null, frameRate: frameRate || null };
    }

    addFullVideo(cameraId, cameraName, videoData, startTime) {
        // Format timestamp as YYYYMMDD-HHMMSS
        const formattedTime = Utils.formatTimestamp(new Date(startTime));

        const filename = `${cameraName}-${formattedTime}`;

        const fullVideo = {
            id: videoData.sessionId,
            cameraId,
            cameraName,
            filename: filename,
            timestamp: startTime,
            duration: videoData.duration,
            type: videoData.type,
            frameCount: videoData.frameCount,
            size: videoData.size || 0,
            mimeType: videoData.mimeType,
            sessionId: videoData.sessionId,
            thumbnail: videoData.thumbnail,
            ...FullVideoManager.videoInfo(videoData)
        };

        this.fullVideos.unshift(fullVideo); // Add to beginning
        this.saveToStorage();
        return fullVideo;
    }

    /**
     * Remove a full video
     */
    removeFullVideo(videoId) {
        this.fullVideos = this.fullVideos.filter(v => v.id !== videoId);
        this.saveToStorage();
    }

    /**
     * Get all full videos
     */
    getAllFullVideos() {
        return [...this.fullVideos];
    }

    /**
     * Get full videos count
     */
    getCount() {
        return this.fullVideos.length;
    }

    /** Recordings still "in progress": at page start, the page closed while they ran. */
    getInterrupted() {
        return this.fullVideos.filter(v => v.isRecording || v.type === 'in-progress');
    }

    /** Joined and stored up to `upTo` (ms) while recording: later only the rest is added. */
    setJoined(videoId, upTo) {
        const video = this.fullVideos.find(v => v.id === videoId);
        if (!video) return;
        video.joinedUpTo = upTo;
        this.saveToStorage();
    }

    /** Its video could not be saved. Keep it, as lost, so it is clear what happened. */
    markLost(videoId) {
        const video = this.fullVideos.find(v => v.id === videoId);
        if (!video) return null;
        video.isRecording = false;
        video.type = 'lost';
        this.saveToStorage();
        return video;
    }

    /**
     * Clear all full videos - caller is responsible for user confirmation.
     */
    clearAll() {
        if (this.fullVideos.length === 0) return false;
        this.fullVideos = [];
        this.saveToStorage();
        return true;
    }
}
