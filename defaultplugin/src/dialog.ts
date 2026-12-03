export type DialogCheck = { id: string, label: string, value: boolean };
export type DialogButton = { id: string, label: string, primary?: boolean };

export function askDialog(o: { text: string, checks?: DialogCheck[], buttons: DialogButton[], list?: string[], select?: { options: string[], value: string } }): Promise<{ button: string, checks: Record<string, boolean>, value?: string } | null> {
    return new Promise(resolve => {
        const veil = document.createElement("div");
        veil.dataset.vmrmDialog = "";
        Object.assign(veil.style, { position: "fixed", inset: "0", zIndex: "10000", backgroundColor: "rgba(0,0,0,.45)", display: "flex", alignItems: "center", justifyContent: "center" });
        const box = document.createElement("div");
        Object.assign(box.style, { minWidth: "320px", maxWidth: "520px", backgroundColor: "var(--subBackground)", outline: "1px solid var(--primaryBorder)", padding: "16px 18px", display: "flex", flexDirection: "column", gap: "12px", color: "var(--primaryText)", fontSize: "13px" });
        const text = document.createElement("div");
        text.textContent = o.text;
        box.appendChild(text);
        if (o.list?.length) {
            const list = document.createElement("div");
            Object.assign(list.style, { maxHeight: "160px", overflow: "auto", fontSize: "12px", color: "var(--subText)", fontFamily: "monospace", backgroundColor: "var(--subSubBackground)", padding: "6px 8px" });
            list.textContent = o.list.join("\n");
            list.style.whiteSpace = "pre";
            box.appendChild(list);
        }
        let picked = o.select?.value;
        if (o.select) {
            const sel = document.createElement("select");
            sel.dataset.dialogSelect = "";
            Object.assign(sel.style, { height: "24px", backgroundColor: "var(--subSubBackground)", color: "var(--primaryText)", border: "1px solid var(--primaryBorder)", font: "inherit" });
            for (const v of o.select.options) {
                const opt = document.createElement("option");
                opt.value = v;
                opt.textContent = v;
                sel.appendChild(opt);
            }
            sel.value = o.select.value;
            sel.onchange = () => { picked = sel.value; };
            box.appendChild(sel);
        }
        const state: Record<string, boolean> = {};
        for (const c of o.checks ?? []) {
            state[c.id] = c.value;
            const row = document.createElement("label");
            Object.assign(row.style, { display: "flex", alignItems: "center", gap: "8px", cursor: "pointer" });
            const box2 = document.createElement("input");
            box2.type = "checkbox";
            box2.checked = c.value;
            box2.dataset.check = c.id;
            box2.onchange = () => { state[c.id] = box2.checked; };
            row.append(box2, document.createTextNode(c.label));
            box.appendChild(row);
        }
        const buttons = document.createElement("div");
        Object.assign(buttons.style, { display: "flex", justifyContent: "flex-end", gap: "8px", marginTop: "4px" });
        const done = (v: { button: string, checks: Record<string, boolean>, value?: string } | null) => {
            window.removeEventListener("keydown", key, true);
            veil.remove();
            resolve(v);
        };
        for (const b of [...o.buttons, { id: "", label: "Cancel" }]) {
            const el = document.createElement("div");
            el.textContent = b.label;
            el.dataset.dialogButton = b.id || "cancel";
            Object.assign(el.style, { padding: "5px 14px", cursor: "pointer", outline: "1px solid var(--primaryBorder)", backgroundColor: (b as DialogButton).primary ? "var(--chosenWindowButtonBackground)" : "var(--subSubBackground)", color: (b as DialogButton).primary ? "var(--stressText)" : "var(--primaryText)" });
            el.onclick = () => done(b.id ? { button: b.id, checks: { ...state }, value: picked } : null);
            buttons.appendChild(el);
        }
        box.appendChild(buttons);
        veil.appendChild(box);
        veil.onclick = e => { if (e.target === veil) done(null); };
        const key = (e: KeyboardEvent) => {
            if (e.key === "Escape") { e.stopPropagation(); e.preventDefault(); done(null); }
            if (e.key === "Enter") {
                e.stopPropagation();
                e.preventDefault();
                const p = o.buttons.find(b => b.primary) ?? o.buttons[0];
                done({ button: p.id, checks: { ...state }, value: picked });
            }
        };
        window.addEventListener("keydown", key, true);
        document.body.appendChild(veil);
    });
}
