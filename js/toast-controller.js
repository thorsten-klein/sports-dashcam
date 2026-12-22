/**
 * ToastController - manages the toast notification banner.
 * A toast can have buttons (actions), e.g. "Open in QuickDraw".
 */
class ToastController {
    constructor() {
        this.el = document.getElementById('toast');
        this.messageEl = document.getElementById('toastMessage');
        this.actionEl = document.getElementById('toastAction');
        this.secondEl = document.getElementById('toastAction2');
        this.action = null;
        this.second = null;
        this._timeout = null;
        const run = (which) => (e) => {
            e.stopPropagation();
            const action = this[which];
            this.hide();
            if (action) action.run();
        };
        this.actionEl.addEventListener('click', run('action'));
        this.secondEl.addEventListener('click', run('second'));
    }

    /** `action`: { label, run } for a button in the toast; null: none. `second`: one more button. */
    show(message, duration = 3000, action = null, second = null) {
        if (this._timeout) clearTimeout(this._timeout);
        this.messageEl.textContent = message;
        this.action = action;
        this.actionEl.textContent = action ? action.label : '';
        this.actionEl.classList.toggle('hidden', !action);
        this.second = second;
        this.secondEl.textContent = second ? second.label : '';
        this.secondEl.classList.toggle('hidden', !second);
        this.el.classList.toggle('has-action', Boolean(action));
        this.el.classList.remove('toast-center'); // only for the toast that asked for it
        this.el.classList.add('show');
        this._timeout = setTimeout(() => this.hide(), duration);
    }

    hide() {
        clearTimeout(this._timeout);
        this._timeout = null;
        this.action = null;
        this.second = null;
        this.el.classList.remove('show', 'has-action');
    }
}
