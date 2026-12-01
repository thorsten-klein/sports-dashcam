/**
 * Worker for MediaJobs. Gets { id, job, args }, answers { id, result } or { id, error }.
 */
importScripts('webm-join.js', 'mp4-frag.js', 'media-jobs.js');

onmessage = async ({ data: { id, job, args } }) => {
    try {
        const result = await MediaJobs[job](args);
        postMessage({ id, result }, MediaJobs.transferables(result));
    } catch (error) {
        postMessage({ id, error: error.message, name: error.name });
    }
};
