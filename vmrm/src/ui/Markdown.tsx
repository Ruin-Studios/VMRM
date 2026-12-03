import type { ReactNode } from "react";
import { openUrl } from "@tauri-apps/plugin-opener";
import "./Markdown.css";

const SAFE_URL = /^https?:\/\/\S+$/i;

const INLINE = /(`+)([\s\S]*?[^`])\1(?!`)|!\[([^\]]*)\]\(((?:[^()\s]|\([^()\s]*\))*)[^)]*\)|\[([^\]]+)\]\(((?:[^()\s]|\([^()\s]*\))*)[^)]*\)|\*\*([\s\S]+?)\*\*|__([\s\S]+?)__|~~([\s\S]+?)~~|\*([^*\s][\s\S]*?)\*|(?<![\w])_([^_\s][\s\S]*?)_(?![\w])|<(https?:\/\/[^>\s]+)>/;

function link(url: string, children: ReactNode, key: number) {
    if (!SAFE_URL.test(url)) return <span key={key}>{children}</span>;
    return <span key={key} className="mdLink" title={url} role="link" onClick={() => { openUrl(url).catch(() => { }); }}>{children}</span>;
}

function inline(text: string): ReactNode[] {
    const out: ReactNode[] = [];
    let rest = text, k = 0;
    while (rest) {
        const m = INLINE.exec(rest);
        if (!m) { out.push(rest); break; }
        if (m.index) out.push(rest.slice(0, m.index));
        if (m[1]) out.push(<code key={k}>{m[2].trim()}</code>);
        else if (m[3] !== undefined) out.push(<span key={k} className="mdImage">{m[3] || m[4]}</span>);
        else if (m[5] !== undefined) out.push(link(m[6], inline(m[5]), k));
        else if (m[7] !== undefined || m[8] !== undefined) out.push(<strong key={k}>{inline(m[7] ?? m[8])}</strong>);
        else if (m[9] !== undefined) out.push(<s key={k}>{inline(m[9])}</s>);
        else if (m[10] !== undefined || m[11] !== undefined) out.push(<em key={k}>{inline(m[10] ?? m[11])}</em>);
        else if (m[12] !== undefined) out.push(link(m[12], m[12], k));
        k++;
        rest = rest.slice(m.index + m[0].length);
    }
    return out;
}

function cells(line: string) {
    return line.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim());
}

type Item = { text: string, children: string[] };

function list(lines: string[], ordered: boolean, key: number): ReactNode {
    const items: Item[] = [];
    for (const l of lines) {
        const m = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(l);
        if (m && m[1].length < 2) items.push({ text: m[3], children: [] });
        else if (items.length) items[items.length - 1].children.push(l.replace(/^\s{2,4}/, ""));
    }
    const body = items.map((it, i) => (
        <li key={i}>{inline(it.text)}{it.children.length > 0 && blocks(it.children)}</li>
    ));
    return ordered ? <ol key={key}>{body}</ol> : <ul key={key}>{body}</ul>;
}

const LIST = /^\s*([-*+]|\d+[.)])\s+/;

function blocks(lines: string[]): ReactNode[] {
    const out: ReactNode[] = [];
    let i = 0, k = 0;
    while (i < lines.length) {
        const line = lines[i];
        if (!line.trim()) { i++; continue; }
        const fence = /^\s*(```|~~~)/.exec(line);
        if (fence) {
            const body: string[] = [];
            i++;
            while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
            i++;
            out.push(<pre key={k++}><code>{body.join("\n")}</code></pre>);
            continue;
        }
        const h = /^(#{1,6})\s+(.*?)\s*#*$/.exec(line);
        if (h) {
            const level = h[1].length;
            const Tag = (level <= 3 ? "h" + level : "h4") as "h1" | "h2" | "h3" | "h4";
            out.push(<Tag key={k++}>{inline(h[2])}</Tag>);
            i++;
            continue;
        }
        if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) { out.push(<hr key={k++} />); i++; continue; }
        if (/^\s*>/.test(line)) {
            const body: string[] = [];
            while (i < lines.length && /^\s*>/.test(lines[i])) body.push(lines[i++].replace(/^\s*>\s?/, ""));
            out.push(<blockquote key={k++}>{blocks(body)}</blockquote>);
            continue;
        }
        if (line.includes("|") && i + 1 < lines.length && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(lines[i + 1])) {
            const head = cells(line);
            const align = cells(lines[i + 1]).map(c => c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "right" : "left") as ("left" | "center" | "right")[];
            i += 2;
            const rows: string[][] = [];
            while (i < lines.length && lines[i].includes("|") && lines[i].trim()) rows.push(cells(lines[i++]));
            out.push(
                <table key={k++}>
                    <thead><tr>{head.map((c, j) => <th key={j} style={{ textAlign: align[j] }}>{inline(c)}</th>)}</tr></thead>
                    <tbody>{rows.map((r, y) => <tr key={y}>{head.map((_, j) => <td key={j} style={{ textAlign: align[j] }}>{inline(r[j] ?? "")}</td>)}</tr>)}</tbody>
                </table>
            );
            continue;
        }
        if (LIST.test(line)) {
            const ordered = /^\s*\d/.test(line);
            const kind = (l: string) => /^\d/.test(l) === ordered;
            const body: string[] = [];
            while (i < lines.length && (!/^\S/.test(lines[i]) || !LIST.test(lines[i]) || kind(lines[i])) && (LIST.test(lines[i]) || /^\s{2,}\S/.test(lines[i]) || (!lines[i].trim() && i + 1 < lines.length && (LIST.test(lines[i + 1]) || /^\s{2,}\S/.test(lines[i + 1]))))) {
                if (lines[i].trim()) body.push(lines[i]);
                i++;
            }
            out.push(list(body, ordered, k++));
            continue;
        }
        const para: string[] = [];
        while (i < lines.length && lines[i].trim() && !/^\s*(#{1,6}\s|```|~~~|>)/.test(lines[i]) && !LIST.test(lines[i])) para.push(lines[i++].trim());
        if (!para.length) { para.push(lines[i++].trim()); }
        const parts: ReactNode[] = [];
        para.forEach((p, j) => {
            if (j) parts.push(/ {2}$|\\$/.test(para[j - 1]) ? <br key={"b" + j} /> : " ");
            parts.push(...inline(p.replace(/\\$/, "")));
        });
        out.push(<p key={k++}>{parts}</p>);
    }
    return out;
}

export function Markdown({ text }: { text: string }) {
    return <div className="markdown">{blocks(text.replace(/\r\n?/g, "\n").split("\n"))}</div>;
}
