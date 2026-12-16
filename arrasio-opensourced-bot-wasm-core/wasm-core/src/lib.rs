//! Collision broadphase for Open Source Arras, compiled to WebAssembly.
//!
//! This is a drop-in replacement for `server/lib/hashgrid.js`. It keeps the exact
//! same semantics so gameplay is unchanged:
//!   * cells are keyed by `x + y * 65536` (same key collisions as the JS version),
//!   * entities covering more than 256 cells go to a separate "large" list,
//!   * a query returns candidates in the same order as the JS `Set` did
//!     (x outer, y inner, cell insertion order, first occurrence wins, then the
//!     large list; or every inserted entity in insertion order for huge queries),
//!   * bonded entities are never returned and only strict AABB overlaps count.
//!
//! On top of that every candidate gets a 2-bit mode so JS can skip pairs whose
//! `collide()` call is provably a no-op:
//!   0 = call collide()
//!   1 = no-op unless one of the two is dead/ghost (JS checks that live)
//!   2 = always a no-op (same feed-bot owner, or noclip)
#![cfg_attr(target_arch = "wasm32", no_std)]

#[cfg(target_arch = "wasm32")]
extern crate alloc;
#[cfg(target_arch = "wasm32")]
use alloc::vec::Vec;

// ---------------------------------------------------------------------------
// Minimal runtime for wasm32 (no std available): bump allocator + panic handler.
// The grid reuses its buffers every tick, so freed memory is negligible.
#[cfg(target_arch = "wasm32")]
mod rt {
    use core::alloc::{GlobalAlloc, Layout};
    use core::arch::wasm32;

    struct Bump;
    static mut TOP: usize = 0;
    static mut END: usize = 0;

    unsafe impl GlobalAlloc for Bump {
        unsafe fn alloc(&self, layout: Layout) -> *mut u8 {
            unsafe {
                if TOP == 0 {
                    let pages = wasm32::memory_size(0);
                    TOP = pages * 65536;
                    END = TOP;
                }
                let start = (TOP + layout.align() - 1) & !(layout.align() - 1);
                let new_top = start + layout.size();
                if new_top > END {
                    let need = (new_top - END + 65535) / 65536;
                    if wasm32::memory_grow(0, need) == usize::MAX {
                        return core::ptr::null_mut();
                    }
                    END += need * 65536;
                }
                TOP = new_top;
                start as *mut u8
            }
        }
        unsafe fn dealloc(&self, _ptr: *mut u8, _layout: Layout) {}
    }

    #[global_allocator]
    static ALLOC: Bump = Bump;

    #[panic_handler]
    fn panic(_: &core::panic::PanicInfo) -> ! {
        wasm32::unreachable()
    }
}

// ---------------------------------------------------------------------------
pub const STRIDE: i64 = 1 << 16;
pub const MAX_CELLS_PER_ENTITY: i64 = 256;

// Entity flags (computed in JS, see server/lib/wasmGrid.js)
pub const F_NOCLIP: u32 = 1;
pub const F_BOND: u32 = 2;
pub const F_SAFE: u32 = 4; // no listeners / tickHandler / portal / wall / healer
pub const F_NEVER: u32 = 8; // hitsOwnType === "never"
pub const F_CRASHER: u32 = 16;
pub const F_FOOD: u32 = 32;

const NIL: u32 = u32::MAX;

#[derive(Clone, Copy)]
struct Slot {
    min_x: f64,
    min_y: f64,
    max_x: f64,
    max_y: f64,
    team: f64,
    owner: f64,
    flags: u32,
}

#[derive(Clone, Copy)]
struct Cell {
    key: i64,
    gen: u32,
    head: u32,
    tail: u32,
}

#[derive(Clone, Copy)]
struct Node {
    slot: u32,
    next: u32,
}

pub struct Grid {
    shift: u32,
    gen: u32,
    cells: Vec<Cell>, // open addressing, power-of-two capacity
    used: usize,
    nodes: Vec<Node>,
    slots: Vec<Slot>,
    large: Vec<u32>,
    stamp: Vec<u32>,
    query_id: u32,
    pub out: Vec<i32>,
}

#[inline]
fn to_i32(v: f64) -> i32 {
    // JS ToInt32 for the coordinate range the game uses (NaN -> 0, truncate).
    if v.is_nan() { 0 } else { v as i64 as i32 }
}

#[inline]
fn hash(key: i64) -> usize {
    let mut h = key as u64;
    h ^= h >> 33;
    h = h.wrapping_mul(0xff51afd7ed558ccd);
    h ^= h >> 33;
    h as usize
}

impl Grid {
    pub fn new(shift: u32) -> Grid {
        let mut g = Grid {
            shift,
            gen: 1,
            cells: Vec::new(),
            used: 0,
            nodes: Vec::new(),
            slots: Vec::new(),
            large: Vec::new(),
            stamp: Vec::new(),
            query_id: 0,
            out: Vec::new(),
        };
        g.cells.resize(1024, Cell { key: 0, gen: 0, head: NIL, tail: NIL });
        g
    }

    pub fn clear(&mut self) {
        self.gen = self.gen.wrapping_add(1);
        if self.gen == 0 {
            for c in self.cells.iter_mut() { c.gen = 0; }
            self.gen = 1;
        }
        self.used = 0;
        self.nodes.clear();
        self.slots.clear();
        self.large.clear();
    }

    fn find(&self, key: i64) -> Option<usize> {
        let mask = self.cells.len() - 1;
        let mut i = hash(key) & mask;
        loop {
            let c = &self.cells[i];
            if c.gen != self.gen { return None; }
            if c.key == key { return Some(i); }
            i = (i + 1) & mask;
        }
    }

    fn grow(&mut self) {
        let old = core::mem::take(&mut self.cells);
        let cap = old.len() * 2;
        self.cells.resize(cap, Cell { key: 0, gen: 0, head: NIL, tail: NIL });
        let mask = cap - 1;
        for c in old.into_iter() {
            if c.gen != self.gen { continue; }
            let mut i = hash(c.key) & mask;
            while self.cells[i].gen == self.gen { i = (i + 1) & mask; }
            self.cells[i] = c;
        }
    }

    fn push_to_cell(&mut self, key: i64, slot: u32) {
        if (self.used + 1) * 2 > self.cells.len() { self.grow(); }
        let node = self.nodes.len() as u32;
        self.nodes.push(Node { slot, next: NIL });
        let mask = self.cells.len() - 1;
        let mut i = hash(key) & mask;
        loop {
            let c = &mut self.cells[i];
            if c.gen != self.gen {
                *c = Cell { key, gen: self.gen, head: node, tail: node };
                self.used += 1;
                return;
            }
            if c.key == key {
                let tail = c.tail;
                c.tail = node;
                self.nodes[tail as usize].next = node;
                return;
            }
            i = (i + 1) & mask;
        }
    }

    #[allow(clippy::too_many_arguments)]
    pub fn insert(&mut self, min_x: f64, min_y: f64, max_x: f64, max_y: f64, team: f64, owner: f64, flags: u32) -> u32 {
        let slot = self.slots.len() as u32;
        self.slots.push(Slot { min_x, min_y, max_x, max_y, team, owner, flags });
        if self.stamp.len() < self.slots.len() { self.stamp.push(0); }
        let s = self.shift;
        let (sx, sy) = ((to_i32(min_x) >> s) as i64, (to_i32(min_y) >> s) as i64);
        let (ex, ey) = ((to_i32(max_x) >> s) as i64, (to_i32(max_y) >> s) as i64);
        let count = (ex - sx + 1) * (ey - sy + 1);
        if count > MAX_CELLS_PER_ENTITY {
            self.large.push(slot);
            return slot;
        }
        let mut x = sx;
        while x <= ex {
            let mut y = sy;
            while y <= ey {
                self.push_to_cell(x + y * STRIDE, slot);
                y += 1;
            }
            x += 1;
        }
        slot
    }

    #[inline]
    fn consider(&mut self, slot: u32, q: &Slot) {
        let e = self.slots[slot as usize];
        if e.flags & F_BOND != 0 { return; }
        if !(e.min_x < q.max_x && e.max_x > q.min_x && e.min_y < q.max_y && e.max_y > q.min_y) { return; }
        let st = &mut self.stamp[slot as usize];
        if *st == self.query_id { return; }
        *st = self.query_id;
        self.out.push(((slot as i32) << 2) | pair_mode(q, &e) as i32);
    }

    #[allow(clippy::too_many_arguments)]
    pub fn query(&mut self, min_x: f64, min_y: f64, max_x: f64, max_y: f64, team: f64, owner: f64, flags: u32) -> usize {
        self.out.clear();
        self.query_id = self.query_id.wrapping_add(1);
        if self.query_id == 0 {
            for s in self.stamp.iter_mut() { *s = 0; }
            self.query_id = 1;
        }
        let q = Slot { min_x, min_y, max_x, max_y, team, owner, flags };
        let s = self.shift;
        let (sx, sy) = ((to_i32(min_x) >> s) as i64, (to_i32(min_y) >> s) as i64);
        let (ex, ey) = ((to_i32(max_x) >> s) as i64, (to_i32(max_y) >> s) as i64);
        let count = (ex - sx + 1) * (ey - sy + 1);
        if count > MAX_CELLS_PER_ENTITY {
            for slot in 0..self.slots.len() as u32 { self.consider(slot, &q); }
            return self.out.len();
        }
        let mut x = sx;
        while x <= ex {
            let mut y = sy;
            while y <= ey {
                if let Some(ci) = self.find(x + y * STRIDE) {
                    let mut n = self.cells[ci].head;
                    while n != NIL {
                        let node = self.nodes[n as usize];
                        self.consider(node.slot, &q);
                        n = node.next;
                    }
                }
                y += 1;
            }
            x += 1;
        }
        for i in 0..self.large.len() {
            let slot = self.large[i];
            self.consider(slot, &q);
        }
        self.out.len()
    }
}

/// Mirrors the early-outs of gameHandler.collide() in server/game/index.js.
#[inline]
pub fn pair_mode(a: &Slot, b: &Slot) -> u32 {
    // `instanceOwner && instanceOwner === otherOwner` and the noclip fast exit
    // both return before anything else happens.
    if (a.owner >= 0.0 && a.owner == b.owner) || (a.flags | b.flags) & F_NOCLIP != 0 {
        return 2;
    }
    // Same team, nothing listening, and at least one side never hits its own
    // team: collide() falls through to the `hitsOwnType == "never"` break.
    // Crasher+food on the same team is special-cased before that, so exclude it.
    let crasher_food = (a.flags & F_CRASHER != 0 && b.flags & F_FOOD != 0)
        || (a.flags & F_FOOD != 0 && b.flags & F_CRASHER != 0);
    if a.team == b.team
        && a.flags & b.flags & F_SAFE != 0
        && (a.flags | b.flags) & F_NEVER != 0
        && !crasher_food
    {
        return 1;
    }
    0
}

// ---------------------------------------------------------------------------
// C ABI used from JS. One grid per WASM instance (one per game worker).
static mut GRID: Option<Grid> = None;

#[allow(static_mut_refs)]
fn grid() -> &'static mut Grid {
    unsafe { GRID.as_mut().expect("init first") }
}

#[no_mangle]
pub extern "C" fn init(shift: u32) {
    unsafe { GRID = Some(Grid::new(shift)); }
}

#[no_mangle]
pub extern "C" fn clear() { grid().clear(); }

#[no_mangle]
pub extern "C" fn insert(min_x: f64, min_y: f64, max_x: f64, max_y: f64, team: f64, owner: f64, flags: u32) -> u32 {
    grid().insert(min_x, min_y, max_x, max_y, team, owner, flags)
}

#[no_mangle]
pub extern "C" fn query(min_x: f64, min_y: f64, max_x: f64, max_y: f64, team: f64, owner: f64, flags: u32) -> u32 {
    grid().query(min_x, min_y, max_x, max_y, team, owner, flags) as u32
}

/// Pointer to the i32 results of the last query: (slot << 2) | mode.
#[no_mangle]
pub extern "C" fn out_ptr() -> *const i32 { grid().out.as_ptr() }

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn order_and_dedupe_match_js() {
        let mut g = Grid::new(7);
        // a spans 2x2 cells, b one cell, c far away
        g.insert(-10.0, -10.0, 10.0, 10.0, 1.0, -1.0, 0);
        g.insert(0.0, 0.0, 5.0, 5.0, 1.0, -1.0, 0);
        g.insert(1000.0, 1000.0, 1010.0, 1010.0, 1.0, -1.0, 0);
        let n = g.query(-1.0, -1.0, 1.0, 1.0, 2.0, -1.0, 0);
        let got: Vec<i32> = g.out[..n].iter().map(|v| v >> 2).collect();
        assert_eq!(got, vec![0, 1]); // a first (cell -1,-1), b from cell 0,0, a deduped
    }

    #[test]
    fn modes() {
        let bullet = Slot { min_x: 0.0, min_y: 0.0, max_x: 1.0, max_y: 1.0, team: -1.0, owner: 5.0, flags: F_SAFE | F_NEVER };
        let mut other = bullet;
        assert_eq!(pair_mode(&bullet, &other), 2); // same feed-bot owner
        other.owner = 6.0;
        assert_eq!(pair_mode(&bullet, &other), 1); // same team, never
        other.team = -2.0;
        assert_eq!(pair_mode(&bullet, &other), 0); // enemies collide
        other.team = -1.0;
        other.flags = F_NEVER; // has listeners
        assert_eq!(pair_mode(&bullet, &other), 0);
    }

    #[test]
    fn bond_excluded_and_large_list() {
        let mut g = Grid::new(7);
        g.insert(0.0, 0.0, 10.0, 10.0, 1.0, -1.0, F_BOND);
        g.insert(-5000.0, -5000.0, 5000.0, 5000.0, 1.0, -1.0, 0); // > 256 cells
        let n = g.query(1.0, 1.0, 2.0, 2.0, 1.0, -1.0, 0);
        let got: Vec<i32> = g.out[..n].iter().map(|v| v >> 2).collect();
        assert_eq!(got, vec![1]);
    }
}
