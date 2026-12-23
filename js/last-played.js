/**
 * LastPlayed - the badge "Last played" in the Scenes and Full Videos lists:
 * on the video of each list that was in the player last. Kept on this device.
 */
class LastPlayed {
    static KEY = 'sportsDashcam_lastPlayed'; // { scene, fullVideo }: the ids of their rows

    static load() {
        return JSON.parse(localStorage.getItem(LastPlayed.KEY)) || {};
    }

    /** This one is in the player now (see openVideoPlayer). */
    static set(video) {
        const [kind, rowId] = video.isFullVideo ? ['fullVideo', `fullvideo-${video.fullVideoId}`] : ['scene', `scene-${video.id}`];
        const last = LastPlayed.load();
        document.getElementById(last[kind])?.querySelector('.last-played')?.remove();
        try {
            localStorage.setItem(LastPlayed.KEY, JSON.stringify({ ...last, [kind]: rowId }));
        } catch (error) {
            console.warn('Could not save the last played video:', error); // it plays anyway
        }
        const row = document.getElementById(rowId);
        if (row) LastPlayed.mark(row);
    }

    /** A row of a list: with the badge, if it was played last. */
    static mark(row) {
        if (!Object.values(LastPlayed.load()).includes(row.id)) return;
        const badge = document.createElement('span');
        badge.className = 'last-played';
        badge.textContent = 'Last played';
        row.querySelector('.scene-thumbnail').append(badge);
    }
}
