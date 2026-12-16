// Reference tracking for fast destroy().
//
// destroy() used to scan EVERY entity to find the ones whose source/master/parent
// (or parentID) point at the dying entity. With thousands of bullets dying per
// tick that is O(dead x entities) and dominated the tick time with 1k+ bots.
//
// Here `master`, `source`, `parent` and `parentID` become accessors that keep a
// count on the referenced object of how many OTHER objects point at it. destroy()
// only needs the full scan when that count is > 0; otherwise the only entity the
// scan could touch is the dying entity itself, which is handled directly.
// The count can over-count (references from entities that left the map) but never
// under-counts, so behaviour is identical to the original full scan.

const parentIdRefs = new Map();

function trackObjectRef(proto, field) {
    const slot = "_ref_" + field;
    Object.defineProperty(proto, field, {
        configurable: true,
        enumerable: true,
        get() { return this[slot]; },
        set(value) {
            const old = this[slot];
            if (old === value) return;
            if (old != null && old !== this && typeof old === "object") old.__refs--;
            this[slot] = value;
            if (value != null && value !== this && typeof value === "object") value.__refs = (value.__refs | 0) + 1;
        }
    });
}

function trackIdRef(proto, field) {
    const slot = "_ref_" + field;
    Object.defineProperty(proto, field, {
        configurable: true,
        enumerable: true,
        get() { return this[slot]; },
        set(value) {
            const old = this[slot];
            if (old === value) return;
            if (old != null) {
                const n = parentIdRefs.get(old) - 1;
                if (n > 0) parentIdRefs.set(old, n); else parentIdRefs.delete(old);
            }
            this[slot] = value;
            if (value != null) parentIdRefs.set(value, (parentIdRefs.get(value) | 0) + 1);
        }
    });
}

function installRefTracking(...classes) {
    for (const cls of classes) {
        for (const field of ["master", "source", "parent"]) trackObjectRef(cls.prototype, field);
        trackIdRef(cls.prototype, "parentID");
    }
}

// Run `visit` over every entity that destroy() of `self` could affect, in the same
// order the original full scan would have visited them.
function forEachDestroyCandidate(self, visit) {
    if ((self.__refs | 0) > 0 || parentIdRefs.has(self.id) || (self.id != null && parentIdRefs.has(String(self.id)))) {
        for (const instance of entities.values()) visit(instance);
    } else if (entities.get(self.id) === self) {
        visit(self);
    }
}

module.exports = { installRefTracking, forEachDestroyCandidate };
