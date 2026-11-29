/**
 * Zip - write and read ZIP files without compression ("stored").
 *
 * Videos are compressed already, so storing them as they are is fast.
 * Always uses ZIP64, so files and archives may be larger than 4 GB.
 * Reading only needs to work for files this app wrote.
 */
const Zip = {
    CHUNK: 8 * 1024 * 1024, // read 8 MB at a time for the checksum
    MAX32: 0xFFFFFFFF,

    /**
     * Build a ZIP. `files`: [{ name, blob }]. Blobs are only referenced,
     * except one read each for the CRC-32 checksum.
     */
    async create(files) {
        const parts = [];
        const central = [];
        let offset = 0;
        const { time, date } = this.dosTime(new Date());

        for (const file of files) {
            const name = new TextEncoder().encode(file.name);
            const size = file.blob.size;
            const crc = await this.crc32(file.blob);

            const local = new DataView(new ArrayBuffer(30 + name.length + 20));
            local.setUint32(0, 0x04034b50, true); // local file header
            local.setUint16(4, 45, true); // version needed: ZIP64
            local.setUint16(6, 0x0800, true); // UTF-8 names
            local.setUint16(8, 0, true); // stored
            local.setUint16(10, time, true);
            local.setUint16(12, date, true);
            local.setUint32(14, crc, true);
            local.setUint32(18, this.MAX32, true); // sizes are in the ZIP64 field
            local.setUint32(22, this.MAX32, true);
            local.setUint16(26, name.length, true);
            local.setUint16(28, 20, true);
            new Uint8Array(local.buffer).set(name, 30);
            const extra = 30 + name.length;
            local.setUint16(extra, 0x0001, true); // ZIP64 extra field
            local.setUint16(extra + 2, 16, true);
            local.setBigUint64(extra + 4, BigInt(size), true);
            local.setBigUint64(extra + 12, BigInt(size), true);

            central.push({ name, size, crc, offset });
            parts.push(local.buffer, file.blob);
            offset += local.byteLength + size;
        }

        const centralStart = offset;
        for (const entry of central) {
            const header = new DataView(new ArrayBuffer(46 + entry.name.length + 28));
            header.setUint32(0, 0x02014b50, true); // central directory header
            header.setUint16(4, 45, true);
            header.setUint16(6, 45, true);
            header.setUint16(8, 0x0800, true);
            header.setUint16(10, 0, true);
            header.setUint16(12, time, true);
            header.setUint16(14, date, true);
            header.setUint32(16, entry.crc, true);
            header.setUint32(20, this.MAX32, true);
            header.setUint32(24, this.MAX32, true);
            header.setUint16(28, entry.name.length, true);
            header.setUint16(30, 28, true);
            header.setUint32(42, this.MAX32, true); // offset is in the ZIP64 field
            new Uint8Array(header.buffer).set(entry.name, 46);
            const extra = 46 + entry.name.length;
            header.setUint16(extra, 0x0001, true);
            header.setUint16(extra + 2, 24, true);
            header.setBigUint64(extra + 4, BigInt(entry.size), true);
            header.setBigUint64(extra + 12, BigInt(entry.size), true);
            header.setBigUint64(extra + 20, BigInt(entry.offset), true);
            parts.push(header.buffer);
            offset += header.byteLength;
        }
        const centralSize = offset - centralStart;

        const end = new DataView(new ArrayBuffer(56 + 20 + 22));
        end.setUint32(0, 0x06064b50, true); // ZIP64 end of central directory
        end.setBigUint64(4, 44n, true);
        end.setUint16(12, 45, true);
        end.setUint16(14, 45, true);
        end.setBigUint64(24, BigInt(central.length), true);
        end.setBigUint64(32, BigInt(central.length), true);
        end.setBigUint64(40, BigInt(centralSize), true);
        end.setBigUint64(48, BigInt(centralStart), true);
        end.setUint32(56, 0x07064b50, true); // ZIP64 locator
        end.setBigUint64(64, BigInt(offset), true);
        end.setUint32(72, 1, true);
        end.setUint32(76, 0x06054b50, true); // end of central directory
        end.setUint16(84, 0xFFFF, true);
        end.setUint16(86, 0xFFFF, true);
        end.setUint32(88, this.MAX32, true);
        end.setUint32(92, this.MAX32, true);
        parts.push(end.buffer);

        return new Blob(parts, { type: 'application/zip' });
    },

    /**
     * Read the list of files in a ZIP that this app wrote.
     * Returns { name: Blob } — the blobs are slices of `file`, nothing is copied.
     */
    async read(file) {
        const tail = new DataView(await file.slice(file.size - 98).arrayBuffer());
        if (tail.getUint32(0, true) !== 0x06064b50 || tail.getUint32(76, true) !== 0x06054b50) {
            throw new Error('Not a project ZIP of this app');
        }
        const count = Number(tail.getBigUint64(32, true));
        const centralSize = Number(tail.getBigUint64(40, true));
        const centralStart = Number(tail.getBigUint64(48, true));
        const central = new DataView(await file.slice(centralStart, centralStart + centralSize).arrayBuffer());

        const entries = {};
        let pos = 0;
        for (let i = 0; i < count; i++) {
            const nameLength = central.getUint16(pos + 28, true);
            const extraLength = central.getUint16(pos + 30, true);
            const commentLength = central.getUint16(pos + 32, true);
            const name = new TextDecoder().decode(new Uint8Array(central.buffer, pos + 46, nameLength));
            const extra = pos + 46 + nameLength;
            const size = Number(central.getBigUint64(extra + 4, true));
            const localOffset = Number(central.getBigUint64(extra + 20, true));
            entries[name] = { size, localOffset };
            pos += 46 + nameLength + extraLength + commentLength;
        }

        const files = {};
        for (const [name, entry] of Object.entries(entries)) {
            const local = new DataView(await file.slice(entry.localOffset, entry.localOffset + 30).arrayBuffer());
            const dataStart = entry.localOffset + 30 + local.getUint16(26, true) + local.getUint16(28, true);
            files[name] = file.slice(dataStart, dataStart + entry.size);
        }
        return files;
    },

    /** CRC-32 of a blob, read in pieces. */
    async crc32(blob) {
        const table = this.table || (this.table = this.makeTable());
        let crc = 0xFFFFFFFF;
        for (let start = 0; start < blob.size; start += this.CHUNK) {
            const bytes = new Uint8Array(await blob.slice(start, start + this.CHUNK).arrayBuffer());
            for (let i = 0; i < bytes.length; i++) crc = table[(crc ^ bytes[i]) & 0xFF] ^ (crc >>> 8);
        }
        return (crc ^ 0xFFFFFFFF) >>> 0;
    },

    makeTable() {
        const table = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1;
            table[n] = c >>> 0;
        }
        return table;
    },

    /** Date and time in the old MS-DOS format that ZIP uses. */
    dosTime(d) {
        return {
            time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
            date: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()
        };
    }
};
