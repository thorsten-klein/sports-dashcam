/**
 * Parts of the app (tabs and dialogs of index.html) without a guide, and why.
 * A part that is neither here nor in a guide fails the build (help/build.js).
 */
const TODO = 'A guide could still be written.';

module.exports = {
    // No help needed
    helpDialog: 'The help itself.',
    infoDialog: 'About the app.',
    developerSettingsTab: 'Only for developers.',
    deleteDateDialog: 'A question that explains itself.',
    hotkeyConflictDialog: 'A question that explains itself.',
    keyDialog: 'A question that explains itself.',
    stopSyncDialog: 'A question that explains itself.',
    analysisHelpDialog: 'The list of keys. It is a help already.',

    // Need a second device
    qrScanDialog: 'Needs a second device.',
    phoneImportDialog: 'Needs a second device.',
    phoneSettingsDialog: 'Needs a second device.',
    phoneVideosDialog: 'Needs a second device.',
    phoneRemoteSettings: 'Needs a second device.',
    deviceImportDialog: 'Needs a second device.',
    syncDialog: 'Needs a second device.',

    // For later
    analysisFilterDialog: TODO,
    sceneDetailsDialog: TODO,
    analysisLineupDialog: TODO,
    analysisMatrixDialog: TODO,
    analysisSquadDialog: TODO,
    analysisPlayerDialog: TODO,
    analysisCollectDialog: TODO,
    analysisManageDialog: TODO,
    analysisCollectionEditDialog: TODO,
    analysisFullListDialog: TODO,
    analysisAdjustDialog: TODO,
    createEventDialog: TODO,
    editorJumpDialog: TODO,
    editorFieldDialog: TODO,
    metadataSourceDialog: TODO,
    importPickDialog: TODO,
    importOffsetDialog: TODO,
    editorSettingsTab: TODO,
    studioSettingsTab: TODO,
};
