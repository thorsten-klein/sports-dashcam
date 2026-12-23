// Merge all coverage files of a folder into one file:
//   node scripts/merge-coverage.js <folder> <file> [--list]
// --list: also print the functions that never ran (the nyc report shows only a percentage).
//
// Like "nyc merge", but functions are counted exactly. nyc gives a function
// that a file does not list the count of the code around it. Then a function
// no test ran can look covered, and the result depends on the order of the
// files. Here the counts are only added up.
const fs = require('fs');
const path = require('path');
const { createCoverageMap } = require('istanbul-lib-coverage');

const [folder, target, list] = process.argv.slice(2);
const files = fs.readdirSync(folder).filter(name => name.endsWith('.json')).sort();
if (files.length === 0) throw new Error(`No coverage files in ${folder}`);

const map = createCoverageMap({});
const functions = {}; // source file -> place in it -> { fn, hits }
for (const name of files) {
    const data = JSON.parse(fs.readFileSync(path.join(folder, name), 'utf8'));
    for (const [source, { fnMap, f }] of Object.entries(data)) {
        const known = (functions[source] ??= {});
        for (const [id, fn] of Object.entries(fnMap)) {
            const { start, end } = fn.loc;
            const place = [start.line, start.column, end.line, end.column].join();
            (known[place] ??= { fn, hits: 0 }).hits += f[id];
        }
        // Not merged by the library: slow, and not exact
        data[source].fnMap = {};
        data[source].f = {};
    }
    map.merge(data);
}

const merged = map.toJSON();
for (const [source, known] of Object.entries(functions)) {
    const all = Object.values(known);
    const file = merged[source].toJSON();
    file.fnMap = Object.fromEntries(all.map(({ fn }, i) => [i, fn]));
    file.f = Object.fromEntries(all.map(({ hits }, i) => [i, hits]));
    merged[source] = file;
    if (list !== '--list') continue;
    for (const { fn, hits } of all) if (!hits) console.log(`Never ran: ${path.relative('.', source)}:${fn.loc.start.line} ${fn.name}`);
}
fs.mkdirSync(path.dirname(target), { recursive: true });
fs.writeFileSync(target, JSON.stringify(merged));
console.log(`${files.length} coverage files merged into ${target}`);
