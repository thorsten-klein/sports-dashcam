/**
 * ToastController - manages the toast notification banner.
 * A toast can have one button (an action), e.g. "Open in Editor".
 */
class ToastController {
    constructor() {
        this.el = document.getElementById('toast');
        this.messageEl = document.getElementById('toastMessage');
        this.actionEl = document.getElementById('toastAction');
        this.action = null;
        this._timeout = null;
        this.actionEl.addEventListener('click', (e) => {
            e.stopPropagation();
            const action = this.action;
            this.hide();
            if (action) action.run();
        });
    }

    /** `action`: { label, run } for a button in the toast; null: none. */
    show(message, duration = 3000, action = null) {
        if (this._timeout) clearTimeout(this._timeout);
        this.messageEl.textContent = message;
        this.action = action;
        this.actionEl.textContent = action ? action.label : '';
        this.actionEl.classList.toggle('hidden', !action);
        this.el.classList.toggle('has-action', Boolean(action));
        this.el.classList.remove('toast-center'); // only for the toast that asked for it
        this.el.classList.add('show');
        this._timeout = setTimeout(() => this.hide(), duration);
    }

    hide() {
        clearTimeout(this._timeout);
        this._timeout = null;
        this.action = null;
        this.el.classList.remove('show', 'has-action');
    }
}
