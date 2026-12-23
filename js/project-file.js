/**
 * ProjectFile - export the whole project as a ZIP and open it again.
 *
 * The ZIP contains:
 *   project.json             settings, cameras, scenes, full videos, list of videos
 *   videos/<id>.webm         one file per video (.mp4 etc. for other types)
 *   videos/<id>/00001.jpg    MJPEG videos: one image per frame
 *   voices/<id>.webm         voice overlays of the Studio (.mp4 etc. for other types)
 * Not included: the short recording buffer, per-browser conveniences.
 */
const ProjectFile = {
    KEY_PREFIX: 'sportsDashcam_',
    SKIP_KEYS: ['sportsDashcam_activeTab', 'sportsDashcam_phoneSettings', 'sportsDashcam_devLog', 'sportsDashcam_devices'],
    VERSION: 1,

    projectKeys() {
        const keys = [];
        for (let i = 0; i < localStorage.length; i++) {
            const key = localStorage.key(i);
            if (key.startsWith(this.KEY_PREFIX) && !this.SKIP_KEYS.includes(key)) keys.push(key);
        }
        return keys;
    },

    /** File ending for a type, e.g. "video/webm;codecs=vp9" -> "webm". */
    extension(type) {
        const sub = (type || '').split(';')[0].split('/')[1];
        return { jpeg: 'jpg', 'x-matroska': 'mkv', quicktime: 'mov' }[sub] || sub || 'bin';
    },

    async export(cacheManager) {
        const storage = {};
        this.projectKeys().forEach(key => { storage[key] = localStorage.getItem(key); });

        const files = [];
        const all = await cacheManager.getAllClips();
        // Linked videos: their files, if they can be read now
        for (const clip of all) {
            if (clip.handle) clip.data = await CacheManager.linkedFile(clip.handle).catch(() => null);
        }
        const clips = all.filter(clip => clip.data).map(clip => {
            const frames = Array.isArray(clip.data);
            const blobs = frames ? clip.data : [clip.data];
            const names = blobs.map((blob, i) => {
                const name = frames
                    ? `videos/${clip.id}/${String(i + 1).padStart(5, '0')}.${this.extension(blob.type)}`
                    : `videos/${clip.id}.${this.extension(blob.type)}`;
                files.push({ name, blob });
                return { name, type: blob.type };
            });
            const { linked, ...metadata } = clip.metadata || {}; // in the project it is a copy
            return { id: clip.id, cameraId: clip.cameraId, metadata, timestamp: clip.timestamp, frames, files: names };
        });

        const voices = (await cacheManager.getAllVoices()).map(({ blob, ...voice }) => {
            const file = `voices/${voice.id}.${this.extension(blob.type)}`;
            files.push({ name: file, blob });
            return { ...voice, file, type: blob.type };
        });

        const project = { version: this.VERSION, exported: new Date().toISOString(), storage, clips, voices };
        const json = new Blob([JSON.stringify(project, null, 2)], { type: 'application/json' });
        const blob = await Zip.create([{ name: 'project.json', blob: json }, ...files]);
        return { blob, clips: clips.length };
    },

    /** Remove all videos and project data (the short recording buffer too). */
    async reset(cacheManager) {
        await cacheManager.clearClips();
        await cacheManager.clearRecordings();
        await cacheManager.clearThumbnails();
        this.projectKeys().forEach(key => localStorage.removeItem(key));
    },

    /** Replace the current project with the one in the ZIP `file`. */
    async open(file, cacheManager) {
        const files = await Zip.read(file);
        if (!files['project.json']) throw new Error('No project.json in this ZIP');
        const project = JSON.parse(await files['project.json'].text());

        await cacheManager.clearClips();
        await cacheManager.clearThumbnails();
        for (const clip of project.clips) {
            const blobs = clip.files.map(f => new Blob([files[f.name]], { type: f.type }));
            await cacheManager.putClip({
                id: clip.id,
                cameraId: clip.cameraId,
                metadata: clip.metadata,
                timestamp: clip.timestamp,
                data: clip.frames ? blobs : blobs[0]
            });
        }

        // Older projects have no voices
        for (const { file, type, ...voice } of project.voices || []) {
            if (files[file]) await cacheManager.putVoice({ ...voice, blob: new Blob([files[file]], { type }) });
        }

        this.projectKeys().forEach(key => localStorage.removeItem(key));
        Object.entries(project.storage).forEach(([key, value]) => localStorage.setItem(key, value));
        return { clips: project.clips.length };
    }
};
