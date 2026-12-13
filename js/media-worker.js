/**
 * Worker for MediaJobs. Gets { id, job, args }, answers { id, result } or { id, error }.
 * Long jobs also send { id, progress } (0 to 1) now and then.
 */
importScripts('webm-join.js', 'mp4-frag.js', 'media-jobs.js');

onmessage = async ({ data: { id, job, args } }) => {
    try {
        let sent = 0;
        const result = await MediaJobs[job](args, (progress) => {
            if (progress - sent < 0.01) return; // each percent once
            sent = progress;
            postMessage({ id, progress });
        });
        postMessage({ id, result }, MediaJobs.transferables(result));
    } catch (error) {
        postMessage({ id, error: error.message, name: error.name });
    }
};
