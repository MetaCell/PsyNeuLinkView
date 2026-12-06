import { PNLClasses, PNLLoggables } from '../../constants';

/**
 * The changes made in the app to a model, as the backend writes them into its script. saved and
 * current are the app's model (ModelSingleton.serializeModel) as it was when it last matched its
 * file, and as it is now.
 *
 * - changed parameters of what was there: {node, param, value}, written one argument at a time;
 * - added layers, compositions and links: {add: 'node', kind, node} and {add: 'link', link},
 *   written as new lines;
 * - layers moved to another composition (or out of one): {move: 'node', node, from, to}, and
 *   removed layers and links: {remove: 'node', node}, {remove: 'link', link}. These can't be
 *   written line by line: the backend rewrites the script (see needsRewrite).
 *
 * null when the backend can't work from the changes: something was renamed, changed type or had
 * its ports changed. Then the script can only be regenerated from the app's model.
 */
export function scriptEdits(saved: any, current: any): Array<any> | null {
    const portIds = (ports: any) => JSON.stringify((ports || []).map((p: any) => `${p.type}:${p.name ?? p.id}`).sort());
    const end = (port: any) => (port && typeof port === 'object' ? port.name ?? port.id : port);
    const linkKey = (link: any) => JSON.stringify([link.source, end(link.sourcePort), link.target, end(link.targetPort)]);
    const nodeKinds = (model: any) => Object.keys(model).filter((kind) => kind !== PNLClasses.PROJECTION);
    const parent = (node: any) => {
        const path = node.graphPath || [];
        return path.length > 1 ? path[path.length - 2] : null;
    };

    const savedNodes = new Map<string, [string, any]>();
    nodeKinds(saved).forEach((kind) => (saved[kind] || []).forEach((n: any) => savedNodes.set(n.id, [kind, n])));
    const currentIds = new Set<string>();
    nodeKinds(current).forEach((kind) => (current[kind] || []).forEach((n: any) => currentIds.add(n.id)));

    const edits: Array<any> = [];
    const additions: Array<any> = [];
    const structural: Array<any> = [];
    savedNodes.forEach(([, node], id) => {
        if (!currentIds.has(id)) structural.push({ remove: 'node', node });
    });
    for (const kind of nodeKinds(current)) {
        for (const node of current[kind] || []) {
            const [savedKind, before] = savedNodes.get(node.id) || [undefined, undefined];
            if (before === undefined) {
                additions.push({ add: 'node', kind, node });
                continue;
            }
            if (savedKind !== kind || before.name !== node.name || portIds(before.ports) !== portIds(node.ports)) {
                return null;                                                // renamed...
            }
            if ((before.graphPath || []).join('/') !== (node.graphPath || []).join('/')) {
                structural.push({ move: 'node', node, from: parent(before), to: parent(node) });
            }
            const now = node.class_inputs || {};
            const was = before.class_inputs || {};
            Object.keys(now).forEach((param) => {
                if (param === PNLLoggables || param === 'pnlClass') return;
                if (JSON.stringify(now[param]) !== JSON.stringify(was[param])) {
                    edits.push({ node: node.id, param, value: now[param] });
                }
            });
        }
    }
    // Links: those there were and still are; the others are new, or removed.
    const remaining = new Map<string, Array<any>>();
    (saved[PNLClasses.PROJECTION] || []).forEach((l: any) => remaining.set(linkKey(l), [...(remaining.get(linkKey(l)) || []), l]));
    for (const link of current[PNLClasses.PROJECTION] || []) {
        const left = remaining.get(linkKey(link)) || [];
        if (left.length > 0) {
            left.pop();
        } else {
            additions.push({ add: 'link', link });
        }
    }
    remaining.forEach((left) => left.forEach((link) => structural.push({ remove: 'link', link })));
    return [...edits, ...additions, ...structural];
}

/** Whether these changes mean rewriting the whole script (see scriptEdits). */
export function needsRewrite(edits: Array<any> | null): boolean {
    return edits === null || edits.some((e: any) => e.remove || e.move || e.rewrite);
}
