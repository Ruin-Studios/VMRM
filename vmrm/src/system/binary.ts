const encoder = new TextEncoder();

export function packBody(meta: unknown, chunks: Uint8Array[] = []) {
    const head = encoder.encode(JSON.stringify(meta));
    const total = 4 + head.length + chunks.reduce((n, c) => n + c.length, 0);
    const out = new Uint8Array(total);
    new DataView(out.buffer).setUint32(0, head.length, true);
    out.set(head, 4);
    let at = 4 + head.length;
    for (const c of chunks) {
        out.set(c, at);
        at += c.length;
    }
    return out;
}

export function toBytes(data: Uint8Array | string) {
    return typeof data === "string" ? encoder.encode(data) : data;
}
