/**
 * VideoMetadata - all that belongs to one video, in one file: its name and
 * notes, the Studio (events, teams, court, collections, ...), the drawings
 * and the field, the voice overlays, and the teams of the settings it uses.
 *
 * Download the video and this file, import the video on another device,
 * load the file there in Video Settings: the same Studio again.
 *
 *   { format, version, saved, video: { filename, notes, duration },
 *     analysis, editor, voices: [{ ...voice, type, data (base64) }], teams }
 */
class VideoMetadata {
    static FORMAT = 'sports-dashcam-video';
    static VERSION = 1;

    /** All metadata of the video `clipId`, as an object to save as JSON. */
    static async collect(app, record, clipId, duration = null) {
        const analysis = Analysis.readAll()[clipId] || null;
        const editor = EditorDrawing.readStored()[clipId] || null;
        const voices = await Promise.all((await app.cacheManager.getVoices(clipId)).map(async ({ blob, clipId: _, ...voice }) => ({
            ...voice, type: blob.type, data: await VideoMetadata.toBase64(blob)
        })));
        // The teams of the settings it uses: the other device may not have them
        const ids = new Set((analysis?.teams || []).map(t => t.library).filter(Boolean));
        const teams = TeamLibrary.load().filter(t => ids.has(t.id));
        return {
            format: VideoMetadata.FORMAT,
            version: VideoMetadata.VERSION,
            saved: new Date().toISOString(),
            video: { filename: record.filename || record.cameraName || '', notes: record.notes || '', duration },
            analysis, editor, voices, teams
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
    static async apply(app, data, clipId) {
        const analyses = Analysis.readAll();
        if (data.analysis) analyses[clipId] = new Analysis(data.analysis).toJSON();
        else delete analyses[clipId];
        localStorage.setItem(Analysis.STORAGE_KEY, JSON.stringify(analyses));

        const drawings = EditorDrawing.readStored();
        if (data.editor) drawings[clipId] = data.editor;
        else delete drawings[clipId];
        localStorage.setItem(EditorDrawing.STORAGE_KEY, JSON.stringify(drawings));

        await app.cacheManager.deleteVoices(clipId);
        for (const { type, data: base64, ...voice } of data.voices || []) {
            // A new id: the same file on another video of this device must not take its voices
            const id = `voice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
            await app.cacheManager.putVoice({ ...voice, id, clipId, blob: VideoMetadata.fromBase64(base64, type) });
        }

        const library = TeamLibrary.load();
        const missing = (data.teams || []).filter(t => !library.some(own => own.id === t.id));
        if (missing.length) TeamLibrary.save([...library, ...missing]);
        return { teamsAdded: missing.length };
    }

    static toBase64(blob) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
            reader.onerror = () => reject(reader.error);
            reader.readAsDataURL(blob);
        });
    }

    static fromBase64(base64, type) {
        const bytes = Uint8Array.from(atob(base64 || ''), c => c.charCodeAt(0));
        return new Blob([bytes], { type });
    }
}
