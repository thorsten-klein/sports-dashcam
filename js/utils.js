/**
 * Shared utility functions used across multiple modules.
 */
const Utils = {
    /**
     * A dialog that opens while an element is fullscreen, or the video player
     * is open, would stay behind it. So it moves into that element while open,
     * and back to its place when it closes.
     */
    showDialogsInFullscreen() {
        const moved = new Map(); // overlay -> { parent, next }
        const back = (overlay) => {
            const home = moved.get(overlay);
            if (!home) return;
            moved.delete(overlay);
            home.parent.insertBefore(overlay, home.next);
        };
        const update = (overlay) => {
            const full = document.fullscreenElement;
            const host = (full !== document.documentElement && full) || document.querySelector('.fsc-wrapper:not(.hidden)');
            const open = overlay.classList.contains('active');
            if (!open || !host || host.contains(overlay)) {
                if (!open || !host || !host.contains(overlay)) back(overlay);
                return;
            }
            if (overlay.contains(host)) return; // the dialog's own video is fullscreen
            if (!moved.has(overlay)) moved.set(overlay, { parent: overlay.parentNode, next: overlay.nextSibling });
            host.appendChild(overlay);
        };
        const observer = new MutationObserver(records => records.forEach(r => update(r.target)));
        document.querySelectorAll('.dialog-overlay').forEach(overlay => {
            observer.observe(overlay, { attributes: true, attributeFilter: ['class'] });
        });
        // Fullscreen ended (or began) while a dialog is open
        document.addEventListener('fullscreenchange', () => {
            document.querySelectorAll('.dialog-overlay').forEach(update);
        });
    },

    /**
     * Set a text only if it is another one. A new text between press and
     * release makes Safari lose the click (e.g. an icon set on each frame).
     */
    setText(element, text) {
        if (element.textContent !== text) element.textContent = text;
    },

    /**
     * In fullscreen: turn the screen like a picture of this size, as a video
     * in fullscreen does (tablets and phones). Wide: landscape, tall: portrait.
     * Size not known (0): landscape. Desktop browsers cannot lock: nothing happens.
     */
    lockOrientation(width, height) {
        const wide = !width || !height || width >= height;
        screen.orientation.lock?.(wide ? 'landscape' : 'portrait').catch(() => {}); // Safari has no lock()
    },

    unlockOrientation() {
        screen.orientation.unlock?.();
    },

    /**
     * Format a Date as YYYYMMDD{sep}HHMMSS.
     * Default separator '-' matches scene/video filenames in app.js and FullVideoManager.
     * Pass '_' for legacy VideoRecorder filenames.
     */
    formatTimestamp(date, sep = '-') {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        const hours = String(date.getHours()).padStart(2, '0');
        const minutes = String(date.getMinutes()).padStart(2, '0');
        const seconds = String(date.getSeconds()).padStart(2, '0');
        return `${year}${month}${day}${sep}${hours}${minutes}${seconds}`;
    },

    /**
     * Generate a JPEG thumbnail (at most 480×360) data-URL from a video Blob.
     * Returns null on failure.
     */
    /**
     * Store video files for import. Name: Imported-<date>-<time>-<original name>.
     * A name that is already taken gets -2, -3, ...
     * Returns one entry per file: { id, filename, duration, thumbnail, size, mimeType }.
     */
    /**
     * Pick videos to import. Where the browser can, they stay where they are
     * (a link, no copy): [{ file, handle }]. Else the files of `input` are copied.
     * Null: the file input is used instead.
     */
    async pickVideoFiles() {
        if (!CacheManager.canLink) return null;
        try {
            const handles = await window.showOpenFilePicker({
                multiple: true,
                id: 'import-videos',
                types: [{ description: 'Videos', accept: { 'video/*': ['.mp4', '.webm', '.mov', '.mkv', '.m4v', '.avi'] } }]
            });
            return Promise.all(handles.map(async handle => ({ file: await handle.getFile(), handle })));
        } catch (error) {
            if (error.name === 'AbortError') return [];
            throw error;
        }
    },

    /**
     * Import videos: a File is copied into the app, { file, handle } is a
     * link to the file where it is. Returns [{ id, filename, ... }].
     */
    async importVideoFiles(files, takenNames, cacheManager, idPrefix) {
        const stamp = Utils.formatTimestamp(new Date());
        const names = new Set(takenNames);
        const imported = [];
        const items = files.map(item => (item instanceof Blob ? { file: item, handle: null } : item));

        for (const { file, handle } of items) {
            const base = `Imported-${stamp}-${file.name.replace(/\.[^.]+$/, '')}`;
            let filename = base;
            for (let n = 2; names.has(filename); n++) filename = `${base}-${n}`;
            names.add(filename);

            const id = `${idPrefix}_${Date.now()}_${imported.length}`;
            const duration = await Utils.videoDuration(file);
            const thumbnail = await Utils.thumbnailFromVideoBlob(file);
            const metadata = { type: 'imported', mimeType: file.type, duration, originalName: file.name, ...(handle && { linked: true }) };
            if (handle) await cacheManager.putClip({ id, cameraId: 'imported', handle, data: null, metadata, timestamp: Date.now() });
            else await cacheManager.storeClip(id, 'imported', file, metadata);
            imported.push({ id, filename, duration, thumbnail, size: file.size, mimeType: file.type });
        }
        return imported;
    },

    importedText(count) {
        return `Imported ${count} video${count !== 1 ? 's' : ''}`;
    },

    /**
     * Length of a video file in seconds (one decimal), or 0 if unknown.
     * Some WebM files report no length until the end is read, so seek there.
     */
    videoDuration(blob) {
        return new Promise(resolve => {
            const video = document.createElement('video');
            const url = URL.createObjectURL(blob);
            const done = (seconds) => {
                clearTimeout(timer);
                video.onloadedmetadata = null;
                video.ondurationchange = null;
                video.onerror = null;
                video.removeAttribute('src');
                video.load();
                URL.revokeObjectURL(url);
                resolve(Number.isFinite(seconds) ? Math.round(seconds * 10) / 10 : 0);
            };
            const timer = setTimeout(() => done(0), 3000);
            video.muted = true;
            video.preload = 'metadata';
            video.onloadedmetadata = () => {
                if (Number.isFinite(video.duration)) return done(video.duration);
                video.ondurationchange = () => {
                    if (Number.isFinite(video.duration)) done(video.duration);
                };
                video.currentTime = 1e9;
            };
            video.onerror = () => done(0);
            video.src = url;
        });
    },

    THUMB_WAIT: 5000, // ms: the longest wait for the video
    THUMB_HEAD: 3, // s: of an MP4, only this start is loaded for its thumbnail
    THUMB_TIMES: [0, 0.1, 0.1, 0.5, 1, 2], // seconds: where to take the picture, one after the other (0: no seek, the quickest)

    /**
     * Generate a JPEG thumbnail (at most 480×360) data-URL from a video Blob.
     * Some browsers have no picture ready at once: then nothing is drawn, and
     * the thumbnail would be black. So look at the picture and try again.
     * Null: no picture. Also in the background, where browsers do not load
     * the video: SceneUI.fillThumbnails makes the thumbnail later.
     */
    async thumbnailFromVideoBlob(videoBlob) {
        if (document.hidden) return null;
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        video.preload = 'auto';
        if (videoBlob.type.includes('mp4')) {
            // Its start is enough: quick also for long old files (made before the index)
            videoBlob = await Mp4Frag.head(videoBlob, Utils.THUMB_HEAD).catch(() => videoBlob);
        }
        const url = URL.createObjectURL(videoBlob);
        // True when the event came, false after an error or a long wait
        const wait = (event) => new Promise(resolve => {
            const timer = setTimeout(() => resolve(false), Utils.THUMB_WAIT);
            const done = (ok) => { clearTimeout(timer); resolve(ok); };
            video.addEventListener(event, () => done(true), { once: true });
            video.addEventListener('error', () => done(false), { once: true });
        });
        let dark = null;
        try {
            let loaded = wait('loadeddata');
            video.src = url;
            if (!await loaded && !video.error && video.readyState < 2) {
                // Android: while cameras record, a video may get no decoder until it plays
                loaded = wait('loadeddata');
                video.play().then(() => video.pause(), () => {});
                await loaded;
                video.pause();
            }
            if (video.readyState < 2 || !video.videoWidth) {
                // In the background this is normal
                if (!document.hidden) console.info(`No thumbnail now: ${video.error ? `the browser cannot open the video (${video.error.message})` : 'the video did not load in time'}`);
                return null;
            }
            for (const time of Utils.THUMB_TIMES) {
                let ok = true;
                if (time > 0) {
                    const seeked = wait('seeked');
                    video.currentTime = time;
                    ok = await seeked;
                }
                const { canvas, light } = Utils.videoPicture(video);
                if (light > 24) return canvas.toDataURL('image/jpeg', 0.85);
                // Drawn, but dark: maybe the video is (at night). Keep the first one.
                if (light !== null) dark = dark || canvas.toDataURL('image/jpeg', 0.85);
                if (!ok) break;
                await new Promise(resolve => setTimeout(resolve, 100));
            }
            return dark;
        } finally {
            video.removeAttribute('src'); // frees the decoder: tablets have only a few
            video.load();
            URL.revokeObjectURL(url);
        }
    },

    /** The picture of a video on a canvas, and its brightest value (0 to 255). Null: nothing was drawn. */
    videoPicture(video) {
        const scale = Math.min(1, 480 / video.videoWidth, 360 / video.videoHeight); // twice the shown size: sharp on phones and tablets
        const canvas = document.createElement('canvas');
        canvas.width = Math.round(video.videoWidth * scale);
        canvas.height = Math.round(video.videoHeight * scale);
        canvas.getContext('2d').drawImage(video, 0, 0, canvas.width, canvas.height);
        const small = document.createElement('canvas');
        small.width = 32;
        small.height = 18;
        const ctx = small.getContext('2d');
        ctx.drawImage(canvas, 0, 0, 32, 18);
        const { data } = ctx.getImageData(0, 0, 32, 18);
        let light = null;
        for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] > 0) light = Math.max(light, data[i], data[i + 1], data[i + 2]);
        }
        return { canvas, light };
    },

    /**
     * Generate a JPEG thumbnail (at most 480×360) data-URL from an image Blob (e.g. MJPEG frame).
     * Returns null on failure.
     */
    thumbnailFromImageBlob(imageBlob) {
        return new Promise((resolve) => {
            const img = new Image();
            const canvas = document.createElement('canvas');
            const ctx = canvas.getContext('2d');
            const maxWidth = 480, maxHeight = 360; // twice the shown size: sharp on phones and tablets

            img.onload = () => {
                let w = img.width, h = img.height;
                if (w > maxWidth) { h = (h * maxWidth) / w; w = maxWidth; }
                if (h > maxHeight) { w = (w * maxHeight) / h; h = maxHeight; }
                canvas.width = w; canvas.height = h;
                ctx.drawImage(img, 0, 0, w, h);
                URL.revokeObjectURL(img.src);
                resolve(canvas.toDataURL('image/jpeg', 0.85));
            };
            img.onerror = () => {
                URL.revokeObjectURL(img.src);
                console.error('Error generating image thumbnail');
                resolve(null);
            };
            img.src = URL.createObjectURL(imageBlob);
        });
    },

    // ========== Shared UI helpers ==========

    /** Escape text for safe HTML insertion. */
    escapeHtml(text) {
        return String(text ?? '').replace(/[&<>]/g, c => (c === '&' ? '&amp;' : c === '<' ? '&lt;' : '&gt;'));
    },

    /** Format a Date as "HH:MM:SS AM/PM". */
    formatTime(date) {
        return date.toLocaleTimeString('en-US', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit'
        });
    },

    /** Format a Date as "Mon DD, YYYY". */
    formatDate(date) {
        return date.toLocaleDateString('en-US', {
            year: 'numeric',
            month: 'short',
            day: 'numeric'
        });
    },

    /**
     * Fill a dropdown with [{ id, name }] (names of the user, not translated).
     * What was picked stays, else `first`. Returns the id, or null if there is nothing.
     */
    fillPick(select, items, first = items[0]) {
        const before = select.value;
        select.replaceChildren(...items.map(({ id, name }) => {
            const option = new Option(name, id);
            option.dataset.noI18n = '';
            return option;
        }));
        const pick = items.find(item => item.id === before) || first;
        if (!pick) return null;
        select.value = pick.id;
        return pick.id;
    },

    /** Format a byte count as a human-readable string. */
    formatBytes(bytes) {
        if (bytes === 0) return '0 Bytes';
        const k = 1024;
        const sizes = ['Bytes', 'KB', 'MB', 'GB'];
        const i = Math.floor(Math.log(bytes) / Math.log(k));
        return Math.round(bytes / Math.pow(k, i) * 100) / 100 + ' ' + sizes[i];
    },

    /** Return 'YYYY-MM-DD' for a given Date. */
    getDateString(date) {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        return `${year}-${month}-${day}`;
    },

    /**
     * Group an array of objects (each with a .timestamp field) by date.
     * Returns [{date: 'YYYY-MM-DD', items: [...]}, ...] sorted newest-first.
     */
    groupByDate(items) {
        const groups = new Map();
        items.forEach(item => {
            const date = Utils.getDateString(new Date(item.timestamp));
            if (!groups.has(date)) groups.set(date, []);
            groups.get(date).push(item);
        });
        return Array.from(groups.entries())
            .sort((a, b) => b[0].localeCompare(a[0]))
            .map(([date, items]) => ({ date, items }));
    },

    /**
     * Create a date-separator DOM element for use in scene/fullvideo lists.
     */
    createDateSeparator(dateString) {
        const separator = document.createElement('div');
        separator.className = 'date-separator';
        separator.setAttribute('data-date', dateString);
        separator.innerHTML = `
            <div class="date-separator-line"></div>
            <div class="date-separator-text-wrapper">
                <div class="date-separator-text">${dateString}</div>
                <button class="date-delete-btn" data-date="${dateString}" title="Delete all from ${dateString}">
                    <span class="material-icons">delete</span>
                </button>
            </div>
            <div class="date-separator-line"></div>
        `;
        return separator;
    },

    /**
     * Remove the date-separator for dateString from containerElement if no
     * sibling scene-item / fullvideo-item remains under it.
     */
    /**
     * Filter chips (e.g. the devices that saved). Keeps the chips that were selected.
     * Nothing selected: show all.
     */
    renderLabelFilters(container, labels, onToggle) {
        const selected = Utils.selectedLabels(container);
        container.innerHTML = '';
        labels.forEach(label => {
            const chip = document.createElement('button');
            chip.className = 'label-filter' + (selected.has(label) ? ' active' : '');
            chip.dataset.label = label;
            chip.textContent = label;
            chip.addEventListener('click', () => {
                chip.classList.toggle('active');
                onToggle();
            });
            container.appendChild(chip);
        });
    },

    selectedLabels(container) {
        return new Set([...container.querySelectorAll('.label-filter.active')].map(c => c.dataset.label));
    },

    /** Hide date separators without visible items below them. */
    updateSeparatorVisibility(listEl) {
        listEl.querySelectorAll('.date-separator').forEach(separator => {
            let visible = false;
            for (let next = separator.nextElementSibling; next && !next.classList.contains('date-separator'); next = next.nextElementSibling) {
                if (next.classList.contains('scene-item') && next.style.display !== 'none') {
                    visible = true;
                    break;
                }
            }
            separator.style.display = visible ? '' : 'none';
        });
    },

    /**
     * All item elements listed under the date separator for dateString,
     * up to the next separator. Hidden (filtered) items are included.
     */
    itemsUnderDate(containerElement, dateString) {
        const separator = containerElement.querySelector(`.date-separator[data-date="${dateString}"]`);
        const items = [];
        let next = separator ? separator.nextElementSibling : null;
        while (next && !next.classList.contains('date-separator')) {
            items.push(next);
            next = next.nextElementSibling;
        }
        return items;
    },

    /** Info row with the notes of a scene or full video; empty without notes. */
    notesRow(notes) {
        if (!notes) return '';
        return `
                    <div class="scene-info-row scene-notes" title="${this.escapeHtml(notes)}">
                        <span class="material-icons">notes</span>
                        <span>${this.escapeHtml(notes)}</span>
                    </div>`;
    },

    cleanupEmptyDateSeparator(containerElement, dateString) {
        const separator = containerElement.querySelector(`[data-date="${dateString}"]`);
        if (!separator) return;
        let hasItems = false;
        let next = separator.nextElementSibling;
        while (next) {
            if (next.classList.contains('date-separator')) break;
            if (next.classList.contains('scene-item') || next.id?.startsWith('fullvideo-')) {
                hasItems = true;
                break;
            }
            next = next.nextElementSibling;
        }
        if (!hasItems) separator.remove();
    },

    /**
     * Insert itemEl into listEl under the date-separator for dateString.
     * Creates the separator if it doesn't exist yet (newest-first ordering).
     */
    renderItemIntoDateList(listEl, dateString, itemEl) {
        const existingSeparator = listEl.querySelector(`[data-date="${dateString}"]`);
        if (!existingSeparator) {
            const separator = Utils.createDateSeparator(dateString);
            const firstChild = listEl.firstChild;
            if (firstChild) {
                listEl.insertBefore(separator, firstChild);
                listEl.insertBefore(itemEl, firstChild);
            } else {
                listEl.appendChild(separator);
                listEl.appendChild(itemEl);
            }
        } else {
            listEl.insertBefore(itemEl, existingSeparator.nextSibling);
        }
    },
    /**
     * A row of tabs that scrolls sideways, without a scrollbar. Works with
     * touch, the mouse wheel and a mouse drag. Its wrapper holds two arrow
     * buttons (.scroll-row-arrow.left / .right). The row gets the classes
     * fade-left / fade-right where more tabs are hidden: CSS uses them for
     * the fade and to show the arrows. Returns a function that updates them.
     */
    makeScrollRow(row) {
        const update = () => {
            const max = row.scrollWidth - row.clientWidth;
            row.classList.toggle('fade-left', row.scrollLeft > 1);
            row.classList.toggle('fade-right', row.scrollLeft < max - 1);
        };
        row.addEventListener('scroll', update, { passive: true });
        new ResizeObserver(update).observe(row);

        for (const arrow of row.parentElement.querySelectorAll('.scroll-row-arrow')) {
            const dir = arrow.classList.contains('left') ? -1 : 1;
            arrow.addEventListener('click', () => {
                row.scrollBy({ left: dir * row.clientWidth * 0.6, behavior: 'smooth' });
            });
        }

        row.addEventListener('wheel', (e) => {
            if (row.scrollWidth <= row.clientWidth) return;
            const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
            if (!delta) return;
            e.preventDefault();
            row.scrollLeft += delta;
        }, { passive: false });

        // Touch already scrolls by itself, so drag only for the mouse
        let startX = 0;
        let startScroll = 0;
        let dragging = false;
        let moved = false;
        row.addEventListener('pointerdown', (e) => {
            if (e.pointerType !== 'mouse' || e.button !== 0) return;
            dragging = true;
            moved = false;
            startX = e.clientX;
            startScroll = row.scrollLeft;
        });
        row.addEventListener('pointermove', (e) => {
            if (!dragging) return;
            const dx = e.clientX - startX;
            if (!moved && Math.abs(dx) < 5) return;
            if (!moved) row.setPointerCapture(e.pointerId);
            moved = true;
            row.scrollLeft = startScroll - dx;
        });
        const stop = () => { dragging = false; };
        row.addEventListener('pointerup', stop);
        row.addEventListener('pointercancel', stop);
        // A drag is not a click: do not switch tabs after one
        row.addEventListener('click', (e) => {
            if (!moved) return;
            moved = false;
            e.stopPropagation();
            e.preventDefault();
        }, true);

        update();
        return update;
    },

    /** Scroll a tab into view inside its scroll row; the page does not move. */
    showInScrollRow(tab) {
        const row = tab.closest('.scroll-row');
        const pad = 36; // room for the arrow button
        const left = tab.offsetLeft - row.offsetLeft;
        if (left - pad < row.scrollLeft) {
            row.scrollLeft = left - pad;
        } else if (left + tab.offsetWidth + pad > row.scrollLeft + row.clientWidth) {
            row.scrollLeft = left + tab.offsetWidth + pad - row.clientWidth;
        }
    },
};
