/**
 * Modal - our own confirm and message dialogs, instead of the browser's
 * confirm() and alert(). One dialog in the page, used for all of them.
 *
 *   if (!(await Modal.confirm('Delete "x"?', { ok: 'Delete', danger: true }))) return;
 *   await Modal.alert('Done', { title: 'Thumbnails' });
 *   const name = await Modal.prompt('', { title: 'Rename', value: 'old' }); // text, or null
 *
 * Enter: OK. Escape, ×, Cancel or a click beside the dialog: Cancel.
 */
const Modal = {
    resolve: null,

    /** Ask a yes/no question. Resolves true (OK) or false (Cancel). */
    confirm(message, { title = 'Please confirm', ok = 'OK', cancel = 'Cancel', danger = false } = {}) {
        return this.open({ title, message, ok, cancel, danger });
    },

    /** Show a message with one OK button. Resolves when closed. */
    alert(message, { title = 'Note', ok = 'OK' } = {}) {
        return this.open({ title, message, ok, cancel: null, danger: false }).then(() => undefined);
    },

    /** Ask for a text, filled with `value`. Resolves the text (OK, Enter) or null (Cancel). */
    /** `maxLength`: at most that many characters in the field (0: no limit). */
    prompt(message, { title = 'Please enter', value = '', ok = 'OK', cancel = 'Cancel', maxLength = 0 } = {}) {
        return this.open({ title, message, ok, cancel, danger: false, input: maxLength ? value.slice(0, maxLength) : value, maxLength })
            .then(yes => (yes ? this.input.value : null));
    },

    open({ title, message, ok, cancel, danger, input = null, maxLength = 0 }) {
        this.init();
        this.close(false); // an open one counts as cancelled
        this.title.textContent = title;
        this.message.textContent = message.trim();
        this.message.classList.toggle('hidden', !message.trim());
        this.input.classList.toggle('hidden', input === null);
        if (maxLength) this.input.maxLength = maxLength;
        else this.input.removeAttribute('maxlength');
        if (input !== null) this.input.value = input;
        this.okButton.textContent = ok;
        this.okButton.className = `btn ${danger ? 'btn-danger' : 'btn-primary'}`;
        this.cancelButton.textContent = cancel || '';
        this.cancelButton.classList.toggle('hidden', !cancel);
        this.overlay.classList.add('active');
        if (input !== null) {
            this.input.focus();
            this.input.select();
        } else {
            this.okButton.focus();
        }
        return new Promise(resolve => { this.resolve = resolve; });
    },

    close(result) {
        if (!this.resolve) return;
        const resolve = this.resolve;
        this.resolve = null;
        this.overlay.classList.remove('active');
        resolve(result);
    },

    init() {
        if (this.overlay) return;
        this.overlay = document.getElementById('modalDialog');
        this.title = document.getElementById('modalTitle');
        this.message = document.getElementById('modalMessage');
        this.input = document.getElementById('modalInput');
        this.okButton = document.getElementById('modalOk');
        this.cancelButton = document.getElementById('modalCancel');
        this.okButton.addEventListener('click', () => this.close(true));
        this.cancelButton.addEventListener('click', () => this.close(false));
        document.getElementById('modalClose').addEventListener('click', () => this.close(false));
        this.overlay.addEventListener('click', (e) => { if (e.target === this.overlay) this.close(false); });
        // On window, so it runs before the other key handlers (on document)
        window.addEventListener('keydown', (e) => {
            if (!this.resolve || (e.key !== 'Enter' && e.key !== 'Escape')) return;
            e.preventDefault();
            e.stopImmediatePropagation();
            this.close(e.key === 'Enter');
        }, { capture: true });
    }
};
