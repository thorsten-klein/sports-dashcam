/**
 * VideoMetadata - all that belongs to one video, in one file: its name and
 * notes, the Studio (events, teams, court, collections, ...), the drawings
 * and the field, the voice overlays, the teams of the settings it uses, and
 * the scenes set live in it (a full video).
 *
 * Download the video and this file, import the video on another device,
 * load the file there in Video Settings: the same Studio again. The live
 * scenes are cut out of the imported video again.
 *
 *   { format, version, saved,
 *     video: { filename, notes, duration, cameraId, cameraName, start (ms) },
 *     analysis, editor, voices: [{ ...voice, type, data (base64) }], teams,
 *     scenes: [the live scenes, without their video; `own`: their own analysis,
 *            editor and voices, like those of the video] }
 */
class VideoMetadata {
    static FORMAT = 'sports-dashcam-video';
    static VERSION = 1;

    // What a live scene keeps in the file (its video is cut again when loaded)
    static SCENE_FIELDS = ['id', 'filename', 'label', 'details', 'taggedBy', 'note', 'notes', 'timestamp', 'tagTimestamp', 'preTagDuration', 'postTagDuration', 'duration'];

    /** The start of a full video (ms), or null for other videos. */
    static startOf(clip, record) {
        if (!/full-video$/.test(clip?.metadata?.type || '')) return null;
        const start = clip.metadata.startTime ?? record.timestamp;
        return typeof start === 'number' ? start : Date.parse(start);
    }

    /** The scenes set live in a full video (same camera, in its time). */
    static liveScenes(app, cameraId, start, duration) {
        if (start === null || !duration) return [];
        return app.sceneManager.getAllScenes().filter(scene => {
            const moment = EditorUI.sceneMoment(scene);
            return scene.cameraId === cameraId && moment >= start && moment <= start + duration * 1000;
        });
    }

    /** What one video has itself: its Studio, its drawings and field, its voice overlays. */
    static async own(app, clipId) {
        const analysis = Analysis.readAll()[clipId] || null;
        const editor = EditorDrawing.readStored()[clipId] || null;
        const voices = await Promise.all((await app.cacheManager.getVoices(clipId)).map(async ({ blob, clipId: _, ...voice }) => ({
            ...voice, type: blob.type, data: await VideoMetadata.toBase64(blob)
        })));
        return { analysis, editor, voices };
    }

    /**
     * Put `own` (see own()) on the video `clipId`, `by` seconds later (a scene
     * cut again may start a bit earlier; another video of the game). It
     * replaces what the video has. `duration` (s): what is later is left out.
     */
    static async putOwn(app, { analysis, editor, voices }, clipId, by = 0, duration = null) {
        const later = (time) => Math.max(0, Number(time) + by);
        const inside = (item) => Number(item.time) + by >= 0 && (!duration || Number(item.time) + by <= duration);
        const analyses = Analysis.readAll();
        if (analysis) analyses[clipId] = VideoMetadata.shiftAnalysis(new Analysis(analysis), by, duration).toJSON();
        else delete analyses[clipId];
        localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify(analyses));

        const drawings = EditorDrawing.readStored();
        if (editor) {
            // Shapes and drawings at their time; the ways of the players go with their shape
            drawings[clipId] = {
                ...editor,
                freezes: (editor.freezes || []).filter(inside).map(f => ({ ...f, time: later(f.time) })),
                drawings: (editor.drawings || []).filter(inside).map(d => ({ ...d, time: later(d.time) }))
            };
        } else {
            delete drawings[clipId];
        }
        localStorage.setItem(EditorDrawing.STORAGE_KEY, JSON.stringify(drawings));

        await app.cacheManager.deleteVoices(clipId);
        for (const { type, data: base64, ...voice } of (voices || []).filter(inside)) {
            // A new id: the same file on another video of this device must not take its voices
            const id = `voice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            await app.cacheManager.putVoice({ ...voice, id, clipId, time: later(voice.time), blob: VideoMetadata.fromBase64(base64, type) });
        }
    }

    /**
     * The analysis `by` seconds later, in a video of `duration` s (null: not known).
     * Moments outside are left out. A phase or the players on the court from
     * before the start: the last one of each begins at 0:00.
     */
    static shiftAnalysis(analysis, by, duration = null) {
        if (!by) return analysis;
        const moved = Analysis.merge([{ analysis, offset: by }]);
        const atStart = (list, keyOf) => {
            const last = new Map();
            list.filter(item => item.time < 0).forEach(item => last.set(keyOf(item), item));
            last.forEach(item => { item.time = 0; });
            return list.filter(item => (item.time > 0 || [...last.values()].includes(item) || item.time === 0) && (!duration || item.time <= duration));
        };
        const phase = (e) => (e.typeId === Analysis.END ? moved.group(e.groupId) : moved.group(moved.type(e.typeId)?.groupId))?.kind === 'phase';
        const phases = atStart(moved.events.filter(phase), e => e.typeId === Analysis.END ? e.groupId : moved.type(e.typeId).groupId);
        const moments = moved.events.filter(e => !phase(e) && e.time >= 0 && (!duration || e.time <= duration));
        moved.events = [...phases, ...moments];
        moved.lineups = atStart(moved.lineups, l => l.teamId);
        moved.sort();
        return moved;
    }

    /** "+157" or "-12:52" (minutes:seconds) → seconds; null if it is not a time. */
    static parseOffset(text) {
        const value = String(text || '').trim().replace(',', '.');
        if (!value) return 0;
        const match = value.match(/^([+-]?)(?:(\d+):)?(\d+(?:\.\d+)?)$/);
        if (!match) return null;
        const seconds = Number(match[2] || 0) * 60 + Number(match[3]);
        return match[1] === '-' ? -seconds : seconds;
    }

    /** 72.23 → "+01:12.23", -772 → "-12:52.00", 0 → "00:00.00". */
    static clock(seconds) {
        const sign = seconds > 0 ? '+' : seconds < 0 ? '-' : '';
        const cs = Math.round(Math.abs(seconds) * 100);
        const min = Math.floor(cs / 6000);
        const sec = (cs % 6000) / 100;
        return `${sign}${String(min).padStart(2, '0')}:${sec.toFixed(2).padStart(5, '0')}`;
    }

    /** 157 → "+2 min 37 s", -772 → "−12 min 52 s". */
    static offsetText(seconds) {
        const sign = seconds < 0 ? '−' : '+';
        const abs = Math.abs(Math.round(seconds * 10) / 10);
        const min = Math.floor(abs / 60);
        const sec = Math.round((abs - min * 60) * 10) / 10;
        return `${sign}${min ? `${min} min ` : ''}${sec} s`;
    }

    /** All metadata of the video `clipId`, as an object to save as JSON. */
    static async collect(app, record, clipId, duration = null) {
        const { analysis, editor, voices } = await VideoMetadata.own(app, clipId);
        // The teams of the settings it uses: the other device may not have them
        const ids = new Set((analysis?.teams || []).map(t => t.library).filter(Boolean));
        const teams = TeamLibrary.load().filter(t => ids.has(t.id));
        const clip = await app.cacheManager.getClip(clipId);
        const start = VideoMetadata.startOf(clip, record);
        const scenes = await Promise.all(VideoMetadata.liveScenes(app, clip?.cameraId, start, duration).map(async scene => {
            const saved = Object.fromEntries(VideoMetadata.SCENE_FIELDS.filter(k => scene[k] !== undefined).map(k => [k, scene[k]]));
            // Its own drawings, voice overlays and Studio (as a scene of its own)
            const own = await VideoMetadata.own(app, scene.clipId);
            if (own.analysis || own.editor || own.voices.length) saved.own = own;
            return saved;
        }));
        return {
            format: VideoMetadata.FORMAT,
            version: VideoMetadata.VERSION,
            saved: new Date().toISOString(),
            video: {
                filename: record.filename || record.cameraName || '', notes: record.notes || '', duration,
                ...(record.label && { label: record.label }), // a scene: its category
                cameraId: clip?.cameraId || null, cameraName: record.cameraName || '', start
            },
            analysis, editor, voices, teams, tags: scenes
        };
    }

    /** Read a metadata file. Throws with a clear message if it is not one. */
    static read(text) {
        let data;
        try {
            data = JSON.parse(text);
        } catch (error) {
            throw new Error('This is not a metadata file (no JSON).');
        }
        if (!data || data.format !== VideoMetadata.FORMAT) throw new Error('This is not a metadata file of a video.');
        if (data.version > VideoMetadata.VERSION) throw new Error('This metadata file is from a newer version of the app.');
        return data;
    }

    /**
     * Put the metadata on the video `clipId`: it replaces what the video has.
     * Teams of the settings that are missing here are added.
     */
    static async apply(app, data, clipId, offset = 0, duration = null) {
        await VideoMetadata.putOwn(app, data, clipId, offset, offset ? duration : null);

        const library = TeamLibrary.load();
        const missing = (data.teams || []).filter(t => !library.some(own => own.id === t.id));
        if (missing.length) TeamLibrary.save([...library, ...missing]);
        return { teamsAdded: missing.length };
    }

    /**
     * The live scenes of the file, for the video `clipId` (its list entry: `record`).
     * Each is cut out of the video again, at its place in it (`offset` s:
     * this video began that much earlier in the game). An imported video
     * becomes a full video of the file's camera, from that time, so its scenes
     * are found in it. Returns { video: changes for the record, made, failed, outside }.
     */
    static async restoreScenes(app, data, clipId, onProgress, offset = 0, record = {}) {
        const none = { video: null, made: 0, failed: 0, outside: 0 };
        const fileStart = data.video?.start;
        if (!data.tags?.length || !data.video?.cameraId || !Number.isFinite(fileStart)) return none;
        const stored = await app.cacheManager.getClip(clipId);
        if (!stored) return none;
        // A full video keeps its camera and start; another one gets those of the file
        let start = VideoMetadata.startOf(stored, record);
        let { cameraId } = stored;
        let cameraName = record.cameraName || data.video.cameraName;
        let video = null;
        if (start === null) {
            ({ cameraId, cameraName } = data.video);
            start = fileStart - offset * 1000;
            const duration = Number(stored.metadata.duration) || Number(data.video.duration) || 0;
            stored.cameraId = cameraId;
            stored.metadata = { ...stored.metadata, type: 'full-video', startTime: start, endTime: start + duration * 1000 };
            await app.cacheManager.putClip(stored);
            video = { cameraId, cameraName, timestamp: start, type: 'full-video' };
        }
        // Times of the file -> times of this video
        const delta = start + offset * 1000 - fileStart;
        const clip = await app.cacheManager.getPlayableClip(clipId);
        const length = Number(clip?.metadata?.duration) || 0;
        const inside = (moment) => moment >= start && (!length || moment <= start + length * 1000);
        const field = EditorDrawing.calibrationOf(clipId);
        const result = { video, made: 0, failed: 0, outside: 0 };
        for (const [i, original] of data.tags.entries()) {
            onProgress(i, data.tags.length);
            const moment = EditorUI.sceneMoment(original) + delta;
            const saved = { ...original, timestamp: new Date(Date.parse(original.timestamp) + delta).toISOString(), tagTimestamp: moment };
            // Not in this video (another video of the game, with an offset)
            if (!inside(moment)) {
                result.outside++;
                continue;
            }
            // Here already (loaded before): nothing new
            const same = app.sceneManager.getScene(saved.id);
            if (same && same.cameraId === cameraId && Math.abs(EditorUI.sceneMoment(same) - moment) < 1000) continue;
            try {
                await VideoMetadata.cutScene(app, { clip, clipId, saved, start, cameraId, cameraName, field, nr: i, newId: Boolean(same) });
                result.made++;
            } catch (error) {
                console.warn('A live scene could not be cut again:', error);
                result.failed++;
            }
        }
        app.sceneUI.updateScenesEmptyState();
        return result;
    }

    /**
     * Cut one live scene out of the full video `clip` (starts at `start` ms) and
     * add it. `newId`: its id is taken here already (another video of the game).
     */
    static async cutScene(app, { clip, clipId, saved, start, cameraId, cameraName, field, nr, newId }) {
        const from = (Date.parse(saved.timestamp) - start) / 1000;
        const cut = await app.cutSceneClip(clip, Math.max(0, from), from + Number(saved.duration || 0), saved.label);
        if (!cut) throw new Error('no cut');
        const sceneClipId = `clip_${cameraId}_${Date.now()}_${nr}`;
        await app.cacheManager.storeClip(sceneClipId, cameraId, cut.data, cut.metadata);
        // Its own overlays: at the same moments of the scene, also if the new cut starts a bit earlier
        const by = (Date.parse(saved.timestamp) - (start + cut.start * 1000)) / 1000;
        if (saved.own) await VideoMetadata.putOwn(app, saved.own, sceneClipId, by);
        if (field && !saved.own?.editor?.calibration) EditorDrawing.storeCalibration(sceneClipId, field);
        const scene = app.sceneManager.addScene(cameraId, cameraName, {
            ...saved,
            clipId: sceneClipId,
            size: cut.isMjpeg ? cut.data.reduce((sum, frame) => sum + frame.size, 0) : cut.data.size,
            isMjpeg: cut.isMjpeg,
            frameCount: cut.metadata.frameCount || 0,
            duration: Math.round(cut.metadata.duration * 10) / 10,
            thumbnail: cut.metadata.thumbnail
        });
        const id = newId ? scene.id : saved.id;
        Object.assign(scene, { id, timestamp: new Date(start + cut.start * 1000).toISOString() });
        if (saved.notes !== undefined) scene.notes = saved.notes;
        scene.preTagDuration = Math.max(0, Math.round((scene.tagTimestamp - Date.parse(scene.timestamp)) / 1000));
        scene.postTagDuration = Math.max(0, Math.round(cut.metadata.duration - scene.preTagDuration));
        app.sceneManager.saveToStorage();
        // The Studio knows its details are events already (a new id: told here)
        if (newId) {
            const all = Analysis.readAll();
            if (all[clipId]) {
                all[clipId].imported = [...(all[clipId].imported || []), id];
                localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify(all));
            }
        }
        app.sceneUI.renderScene(scene);
        return scene;
    }

    static async toBase64(blob) {
        const bytes = new Uint8Array(await blob.arrayBuffer());
        let text = '';
        // In pieces: a long voice is too big for one call
        for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return btoa(text);
    }

    static fromBase64(base64, type) {
        const bytes = Uint8Array.from(atob(base64 || ''), c => c.charCodeAt(0));
        return new Blob([bytes], { type });
    }
}
