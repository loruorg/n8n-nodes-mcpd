const IDS_KEPT = 500;

/** The static data of the trigger node, which n8n saves in its database. */
export interface SavedHistory {
	ids?: string[];
}

// n8n saves the static data after the answer to a delivery, so a repeat can come first.
const recent = new Map<string, string[]>();

/** Records a notification, and tells if it is new. mcpd repeats one when it did not get the answer. */
export function isNew(nodeId: string, saved: SavedHistory, id: string): boolean {
	const ids = [...new Set([...(saved.ids ?? []), ...(recent.get(nodeId) ?? [])])];
	if (ids.includes(id)) return false;
	const kept = [...ids, id].slice(-IDS_KEPT);
	recent.set(nodeId, kept);
	saved.ids = kept;
	return true;
}
