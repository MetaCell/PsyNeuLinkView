import { PNLClasses, PNLLoggables } from '../../constants';

/**
 * The changes made in the app to a model, as they can be written into its script without
 * regenerating it. saved and current are the app's model (ModelSingleton.serializeModel) as it
 * was when it last matched its file, and as it is now.
 *
 * - changed parameters of what was there: {node, param, value}, written one argument at a time;
 * - added layers, compositions and links: {add: 'node', kind, node} and {add: 'link', link},
 *   written as new lines.
 *
 * null when that isn't possible: something was removed, renamed, moved to another composition
 * or had its ports changed. Then the script can only be regenerated from the app's model.
 */
export function scriptEdits(saved: any, current: any): Array<any> | null {
    const portIds = (ports: any) => JSON.stringify((ports || []).map((p: any) => `${p.type}:${p.name ?? p.id}`).sort());
    const end = (port: any) => (port && typeof port === 'object' ? port.name ?? port.id : port);
    const linkKey = (link: any) => JSON.stringify([link.source, end(link.sourcePort), link.target, end(link.targetPort)]);
    const nodeKinds = (model: any) => Object.keys(model).filter((kind) => kind !== PNLClasses.PROJECTION);

    const savedNodes = new Map<string, [string, any]>();
    nodeKinds(saved).forEach((kind) => (saved[kind] || []).forEach((n: any) => savedNodes.set(n.id, [kind, n])));
    const currentIds = new Set<string>();
    nodeKinds(current).forEach((kind) => (current[kind] || []).forEach((n: any) => currentIds.add(n.id)));
    if (Array.from(savedNodes.keys()).some((id) => !currentIds.has(id))) return null;     // removed

    const edits: Array<any> = [];
    const additions: Array<any> = [];
    for (const kind of nodeKinds(current)) {
        for (const node of current[kind] || []) {
            const [savedKind, before] = savedNodes.get(node.id) || [undefined, undefined];
            if (before === undefined) {
                additions.push({ add: 'node', kind, node });
                continue;
            }
            if (savedKind !== kind || before.name !== node.name
                || (before.graphPath || []).join('/') !== (node.graphPath || []).join('/')
                || portIds(before.ports) !== portIds(node.ports)) {
                return null;                                                // renamed, moved...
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
    // Links: every one there was must still be there; the others are new.
    const remaining = new Map<string, number>();
    (saved[PNLClasses.PROJECTION] || []).forEach((l: any) => remaining.set(linkKey(l), (remaining.get(linkKey(l)) || 0) + 1));
    for (const link of current[PNLClasses.PROJECTION] || []) {
        const count = remaining.get(linkKey(link)) || 0;
        if (count > 0) {
            remaining.set(linkKey(link), count - 1);
        } else {
            additions.push({ add: 'link', link });
        }
    }
    if (Array.from(remaining.values()).some((count) => count > 0)) return null;     // a link removed
    return [...edits, ...additions];
}
